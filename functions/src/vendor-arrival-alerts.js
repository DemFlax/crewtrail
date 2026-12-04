const { onSchedule } = require('firebase-functions/v2/scheduler');
const { logger } = require('firebase-functions');
const { defineSecret } = require('firebase-functions/params');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');

const vendorCosts = require('./vendor-costs');
const { sanitizeSecret } = require('./shared');
const sendEmail = vendorCosts.sendEmail;

const appsScriptUrl = defineSecret('APPS_SCRIPT_URL');
const appsScriptKey = defineSecret('APPS_SCRIPT_API_KEY');

const TIME_ZONE = 'Europe/Madrid';
const VENDOR_NAME = 'Mesa de Nube';
const MANAGER_EMAIL = 'manager@example.com';
const SLOT_MANANA = 'MA\u00d1ANA';
const ARRIVAL_BY_SLOT = {
  [SLOT_MANANA]: '14:15',
  T1: '19:00',
  T2: '20:10',
  T3: '21:00'
};
const WINDOW_HOURS = 2;

exports.sendVendorArrivalAlerts = onSchedule({
  schedule: '5 * * * *',
  timeZone: TIME_ZONE,
  secrets: [appsScriptUrl, appsScriptKey]
}, async () => {
  await runVendorArrivalAlerts();
});

async function runVendorArrivalAlerts() {
  const db = getFirestore();

  logger.info('>>> START sendVendorArrivalAlerts');

  try {
    const vendorInfo = await resolveVendorEmail(db);
    if (!vendorInfo || !vendorInfo.email) {
      logger.warn('Vendor email not found, skipping alerts', { vendorName: VENDOR_NAME });
      return;
    }

    const today = getDateInTimeZone(new Date(), TIME_ZONE);
    const endDate = addDaysToDateString(today, 2);

    const APPS_SCRIPT_URL = sanitizeSecret(appsScriptUrl.value());
    if (!APPS_SCRIPT_URL) throw new Error('APPS_SCRIPT_URL not configured');
    const APPS_SCRIPT_API_KEY = sanitizeSecret(appsScriptKey.value());

    const assignedResponse = await fetch(
      `${APPS_SCRIPT_URL}?endpoint=getAssignedTours&startDate=${today}&endDate=${endDate}&apiKey=${APPS_SCRIPT_API_KEY}`
    );
    if (!assignedResponse.ok) {
      throw new Error(`Apps Script Error (assigned): ${assignedResponse.statusText}`);
    }
    const assignedData = await assignedResponse.json();

    const assignments = Array.isArray(assignedData.assignments) ? assignedData.assignments : [];
    const seenEvents = new Set();
    let evaluated = 0;
    let sentCount = 0;
    let skipped = 0;

    for (const tour of assignments) {
      if (!tour || !tour.eventId) {
        skipped++;
        continue;
      }
      if (seenEvents.has(tour.eventId)) {
        continue;
      }
      seenEvents.add(tour.eventId);

      const slot = resolveSlot(tour.slot, tour.startTime);
      if (!slot) {
        skipped++;
        logger.warn('Skipping tour: slot not allowed', {
          eventId: tour.eventId,
          slot: tour.slot,
          startTime: tour.startTime
        });
        continue;
      }

      if (String(tour.status || '').toLowerCase() === 'cancelled') {
        skipped++;
        continue;
      }

      const start = resolveStartDateTime(tour.startDateTime, tour.fecha, tour.startTime);
      if (!start) {
        skipped++;
        logger.warn('Skipping tour: startDateTime unavailable', {
          eventId: tour.eventId,
          startDateTime: tour.startDateTime || null,
          fecha: tour.fecha || null,
          startTime: tour.startTime || null
        });
        continue;
      }

      const created = tour.created ? new Date(tour.created) : null;
      const createdValid = created && !Number.isNaN(created.getTime()) ? created : null;
      const lastMinute = createdValid ? isLastMinute(start, createdValid) : false;
      const targetHours = lastMinute ? 4 : 24;
      const diffHours = hoursDiff(start, new Date());

      if (!shouldSend(diffHours, targetHours)) {
        continue;
      }

      evaluated++;

      const fecha = tour.fecha || getDateInTimeZone(start, TIME_ZONE);
      const arrivalTime = ARRIVAL_BY_SLOT[slot] || '';
      const paxValue = normalizePax(tour);

      const docId = `${tour.eventId}_${targetHours}`;
      const alertRef = db.collection('vendor_arrival_alerts').doc(docId);

      const baseAlert = {
        eventId: tour.eventId,
        fecha,
        slot,
        startDateTime: start.toISOString(),
        created: createdValid ? createdValid.toISOString() : null,
        lastMinute,
        targetHours,
        totalPax: paxValue,
        vendorEmail: vendorInfo.email,
        arrivalTime,
        status: 'pending',
        createdAt: FieldValue.serverTimestamp()
      };

      const createdDoc = await createAlertDoc(alertRef, baseAlert);
      if (!createdDoc) {
        continue;
      }

      const subject = `Booking notice - ${fecha}`;
      const paxDisplay = paxValue ? `${paxValue} + guide` : 'to be confirmed + guide';
      const html = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color:#333;">Booking notice</h2>
          <p>Tour details:</p>
          <div style="background:#f3f4f6;border-radius:6px;padding:12px;">
            <strong>Date:</strong> ${fecha}<br>
            <strong>Approximate arrival:</strong> ${arrivalTime}<br>
            <strong>Pax:</strong> ${paxDisplay}
          </div>
        </div>
      `;

      let sent = false;
      let errorMessage = null;
      try {
        sent = await sendEmail({
          to: vendorInfo.email,
          subject,
          html
        });
      } catch (error) {
        errorMessage = error.message;
        logger.error('Error sending vendor arrival email', {
          eventId: tour.eventId,
          error: error.message
        });
      }

      if (!sent && !errorMessage) {
        errorMessage = 'Demo inbox write returned false';
      }

      await alertRef.update({
        status: sent ? 'sent' : 'failed',
        sentAt: sent ? FieldValue.serverTimestamp() : null,
        error: errorMessage || null
      });

      if (!sent) {
        try {
          await sendEmail({
            to: MANAGER_EMAIL,
            subject: `⚠️ Failed restaurant booking notice - ${fecha}`,
            html: `
              <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;">
                <h2 style="color:#dc2626;">⚠️ Booking notice failed</h2>
                <p>The restaurant booking notice could not be recorded.</p>
                <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:6px;padding:12px;">
                  <strong>Restaurant:</strong> ${vendorInfo.name} (${vendorInfo.email})<br>
                  <strong>Tour date:</strong> ${fecha}<br>
                  <strong>Slot:</strong> ${slot}<br>
                  <strong>Approximate arrival:</strong> ${arrivalTime}<br>
                  <strong>Pax:</strong> ${paxValue || 'to be confirmed'} + guide<br>
                  <strong>Error:</strong> ${errorMessage || 'Unknown'}
                </div>
                <p style="margin-top:16px;color:#dc2626;font-weight:bold;">
                  Action required: send the booking details to the restaurant manually.
                </p>
              </div>
            `
          });
        } catch (notifyError) {
          logger.error('Failed to notify manager about vendor alert failure', {
            error: notifyError.message
          });
        }
      }

      if (sent) sentCount++;
    }

    logger.info('<<< END sendVendorArrivalAlerts', {
      totalAssignments: assignments.length,
      evaluated,
      sentCount,
      skipped
    });
  } catch (error) {
    logger.error('Error in sendVendorArrivalAlerts', { error: error.message });
  }
}

async function resolveVendorEmail(db) {
  // shift.vendorId is intentionally not used: that field is not populated in shift data.
  // Keep vendor resolution by configured vendor name as the only reliable lookup path.
  const snapshot = await db.collection('vendors')
    .where('estado', '==', 'activo')
    .get();

  if (snapshot.empty) return null;

  const target = normalizeName(VENDOR_NAME);
  let found = null;

  snapshot.forEach(doc => {
    const data = doc.data() || {};
    if (!data.nombre) return;
    const nameNorm = normalizeName(data.nombre);
    if (nameNorm === target && data.email && !found) {
      found = {
        id: doc.id,
        name: data.nombre,
        email: data.email
      };
    }
  });

  return found;
}

function normalizeName(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function getDateInTimeZone(date, timeZone) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date);
}

function addDaysToDateString(dateStr, days) {
  const parts = String(dateStr).split('-').map(Number);
  if (parts.length !== 3) return dateStr;
  const [year, month, day] = parts;
  const base = new Date(Date.UTC(year, month - 1, day));
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().split('T')[0];
}

function isAllowedSlot(slot) {
  return slot === SLOT_MANANA || slot === 'T1' || slot === 'T2' || slot === 'T3';
}

function resolveSlot(rawSlot, startTime) {
  if (isAllowedSlot(rawSlot)) return rawSlot;
  const resolved = mapStartTimeToSlot(startTime);
  return isAllowedSlot(resolved) ? resolved : null;
}

function mapStartTimeToSlot(startTime) {
  if (!startTime) return null;
  const normalized = String(startTime).trim();
  if (normalized === '12:00') return SLOT_MANANA;
  if (normalized === '17:15') return 'T1';
  if (normalized === '18:15') return 'T2';
  if (normalized === '19:15') return 'T3';
  return null;
}

function resolveStartDateTime(startDateTime, fecha, startTime) {
  if (startDateTime) {
    const parsed = new Date(startDateTime);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  if (fecha && startTime) {
    const timePart = String(startTime).length === 5 ? `${startTime}:00` : String(startTime);
    const fallback = new Date(`${fecha}T${timePart}`);
    if (!Number.isNaN(fallback.getTime())) return fallback;
  }
  return null;
}

function normalizePax(tour) {
  const pax = tour.totalPax ?? tour.pax ?? tour.numPax ?? tour.paxCount ?? 0;
  const value = Number(pax);
  return Number.isFinite(value) ? value : 0;
}

function hoursDiff(start, now) {
  return (start.getTime() - now.getTime()) / 3600000;
}

function isLastMinute(start, created) {
  return (start.getTime() - created.getTime()) <= 24 * 3600000;
}

function shouldSend(diffHours, targetHours) {
  return diffHours >= 0 && Math.abs(diffHours - targetHours) <= WINDOW_HOURS;
}

async function createAlertDoc(ref, data) {
  try {
    await ref.create(data);
    return true;
  } catch (error) {
    if (String(error.code) === '6' || String(error.code) === 'already-exists') {
      return false;
    }
    if (String(error.message || '').includes('ALREADY_EXISTS')) {
      return false;
    }
    throw error;
  }
}

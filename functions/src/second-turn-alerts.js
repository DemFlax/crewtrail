const { onSchedule } = require('firebase-functions/v2/scheduler');
const { logger } = require('firebase-functions');
const { defineSecret } = require('firebase-functions/params');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { randomUUID } = require('node:crypto');

const vendorCosts = require('./vendor-costs');
const sendEmail = vendorCosts.sendEmail;
const { getAfternoonGuideAvailability } = require('./afternoon-guide-availability');
const {
  normalizePax,
  groupToursByDateSlot,
  decideSlotsForDate,
  formatDateForSubject,
  formatDateForBody
} = require('./second-turn-alerts-logic');

const appsScriptUrl = defineSecret('APPS_SCRIPT_URL');
const appsScriptKey = defineSecret('APPS_SCRIPT_API_KEY');

const APP_URL = process.env.APP_URL || 'http://127.0.0.1:5000';

exports.checkSecondTurnAlerts = onSchedule({
  schedule: '0 9 * * *',
  timeZone: 'Europe/Madrid',
  secrets: [appsScriptUrl, appsScriptKey]
}, async () => {
  const DRY_RUN = false;
  const db = getFirestore();

  const PAX_THRESHOLD = Number(process.env.SECOND_TURN_PAX_THRESHOLD || 8);
  const LOOKAHEAD_DAYS = Number(process.env.SECOND_TURN_LOOKAHEAD_DAYS || 45);
  const ALERT_EMAIL = process.env.SECOND_TURN_ALERT_EMAIL || 'alerts@example.com';

  logger.info('>>> START checkSecondTurnAlerts', {
    dryRun: DRY_RUN,
    paxThreshold: PAX_THRESHOLD,
    lookaheadDays: LOOKAHEAD_DAYS
  });

  try {
    const today = new Date();
    const startDate = today.toISOString().split('T')[0];
    const endDateObj = new Date(today);
    endDateObj.setDate(today.getDate() + LOOKAHEAD_DAYS);
    const endDate = endDateObj.toISOString().split('T')[0];

    const APPS_SCRIPT_URL = appsScriptUrl.value();
    if (!APPS_SCRIPT_URL) throw new Error('APPS_SCRIPT_URL not configured');

    const assignedResponse = await fetch(
      `${APPS_SCRIPT_URL}?endpoint=getAssignedTours&startDate=${startDate}&endDate=${endDate}&apiKey=${appsScriptKey.value()}`
    );
    if (!assignedResponse.ok) {
      throw new Error(`Apps Script Error (assigned): ${assignedResponse.statusText}`);
    }
    const assignedData = await assignedResponse.json();

    const unassignedResponse = await fetch(
      `${APPS_SCRIPT_URL}?endpoint=getUnassignedTours&startDate=${startDate}&endDate=${endDate}&apiKey=${appsScriptKey.value()}`
    );
    if (!unassignedResponse.ok) {
      throw new Error(`Apps Script Error (unassigned): ${unassignedResponse.statusText}`);
    }
    const unassignedData = await unassignedResponse.json();

    const tours = [
      ...(assignedData.assignments || []),
      ...(unassignedData.tours || [])
    ];

    const toursByDateSlot = groupToursByDateSlot(tours);

    // Una reserva nueva no retira la advertencia: permanece hasta la asignación.
    // Las propuestas canceladas o cuyo grupo base deja de cumplir el umbral sí caducan.
    const existingAlerts = await db.collection('second_turn_alerts')
      .where('fecha', '>=', startDate).where('fecha', '<=', endDate).get();
    for (const snapshot of existingAlerts.docs) {
      const data = snapshot.data();
      if (!data.guideOpportunityActive) continue;
      const assigned = (assignedData.assignments || []).some(tour =>
        (tour.fecha || tour.date) === data.fecha && tour.slot === data.slotB);
      if ((toursByDateSlot.get(`${data.fecha}_${data.slotA}`) || 0) < PAX_THRESHOLD || assigned) {
        await db.runTransaction(async transaction => {
          const latest = await transaction.get(snapshot.ref);
          if (latest.exists && latest.data().opportunityEmailSentAt?.toMillis?.() === data.opportunityEmailSentAt?.toMillis?.()) {
            transaction.set(snapshot.ref, { guideOpportunityActive: false }, { merge: true });
          }
        });
      }
    }

    const slotTimes = { T1: '17:15', T2: '18:15', T3: '19:15' };
    const dates = new Set();
    for (const key of toursByDateSlot.keys()) {
      const [fecha] = key.split('_');
      if (fecha) dates.add(fecha);
    }

    for (const fecha of dates) {
      const decision = decideSlotsForDate(fecha, toursByDateSlot, PAX_THRESHOLD);
      if (!decision) continue;
      const { slotA, slotB, paxA } = decision;

      const availability = await getAfternoonGuideAvailability(db, fecha);
      const hasAvailableGuides = availability.availableCount > 0;
      if (!hasAvailableGuides) continue;

      const attemptId = await claimSecondTurnAlert(
        db,
        fecha,
        slotA,
        slotB,
        paxA,
        hasAvailableGuides
      );
      if (!attemptId) continue;

      if (DRY_RUN) {
        logger.info('[DRY RUN] Would send T-B alert', {
          fecha,
          slotA,
          slotB,
          paxA,
          hasAvailableGuides
        });
        continue;
      }

      const timeA = slotTimes[slotA] || '';
      const timeB = slotTimes[slotB] || '';
      const subjectDate = formatDateForSubject(fecha);
      const displayDate = formatDateForBody(fecha);

      logger.info('Sending T-B alert email', { fecha, slotA, slotB, paxA, hasAvailableGuides });

      try {
        const sent = await sendEmail({
          to: ALERT_EMAIL,
          subject: `Review possible second slot (${subjectDate}): ${paxA} guests in slot A`,
          html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
              <h2 style="color: #333;">Review possible second slot</h2>
              <p><strong>Slot A on ${displayDate} (${timeA})</strong> has <strong>${paxA} guests</strong>. Consider reviewing slot B at <strong>${timeB}</strong>.</p>
              <div style="background:#fef3c7;border-left:4px solid #f59e0b;padding:12px;margin:16px 0;border-radius:6px;">
                <strong>Date:</strong> ${displayDate}<br>
                <strong>Slot A:</strong> ${slotA} (${timeA})<br>
                <strong>Suggested slot B:</strong> ${slotB} (${timeB})<br>
                <strong>Guides available for another afternoon tour:</strong> ${availability.availableCount}
              </div>
              <p>This notice reflects availability at the time of the check. Each guide can lead only one tour per afternoon.</p>
              <p><strong>The manager must check current availability and coverage of pending tours before opening the slot manually in Bookeo.</strong> This notice does not open the slot or reserve a guide.</p>
              <p><a href="${APP_URL}/manager-unassigned-tours.html" style="background:#0ea5e9;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none;display:inline-block;">Open Manager</a></p>
            </div>
          `
        });
        if (!sent) throw new Error('Could not write the proposed slot message to the demo inbox');
        await updateAlertDelivery(db, fecha, slotB, attemptId, true);

        logger.info('T-B alert sent', { fecha, slotA, slotB, paxA, hasAvailableGuides });
      } catch (error) {
        await updateAlertDelivery(db, fecha, slotB, attemptId, false);
        logger.error('Second-turn email failed', { fecha, slotB, error: error.message });
      }
    }

    logger.info('<<< END checkSecondTurnAlerts');
  } catch (error) {
    logger.error('Error in checkSecondTurnAlerts', { error: error.message });
  }
});

async function claimSecondTurnAlert(db, fecha, slotA, slotB, pax, hasAvailableGuides) {
  const ref = db.collection('second_turn_alerts').doc(`${fecha}_${slotB}`);
  const hash = `${slotA}|${slotB}|${pax}|${hasAvailableGuides}`;
  const attemptId = randomUUID();

  return db.runTransaction(async (t) => {
    const snap = await t.get(ref);
    const existing = snap.exists ? snap.data() : {};
    const age = Date.now() - (existing.lastSentAt?.toMillis?.() || 0);
    if (existing.emailStatus === 'sending' && age < 10 * 60 * 1000) return null;
    if (existing.lastHash === hash && existing.emailStatus !== 'failed' && existing.emailStatus !== 'sending') return null;
    t.set(ref, {
      lastHash: hash,
      fecha,
      slotA,
      slotB,
      pax,
      hasAvailableGuides,
      emailAttemptId: attemptId,
      emailStatus: 'sending',
      lastSentAt: FieldValue.serverTimestamp()
    }, { merge: true });
    return attemptId;
  });
}

async function updateAlertDelivery(db, fecha, slotB, attemptId, sent) {
  const ref = db.collection('second_turn_alerts').doc(`${fecha}_${slotB}`);
  await db.runTransaction(async transaction => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists || snapshot.data().emailAttemptId !== attemptId) return;
    transaction.set(ref, sent ? {
      emailStatus: 'sent', guideOpportunityActive: true,
      opportunityEmailSentAt: FieldValue.serverTimestamp()
    } : { emailStatus: 'failed' }, { merge: true });
  });
}


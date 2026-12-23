const functions = require('firebase-functions/v1');
const { HttpsError } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const axios = require('axios');
const crypto = require('crypto');
const { callAppsScript, leerConAxios, sanitizeSecret } = require('./shared');

// =========================================
// PROXY 1: Validate Tour
// =========================================
exports.proxyValidateTour = functions.runWith({
  secrets: ['APPS_SCRIPT_URL', 'APPS_SCRIPT_API_KEY']
}).https.onCall(async (data, context) => {
  const auth = context.auth;

  // Validar autenticación
  if (!auth) {
    throw new HttpsError('unauthenticated', 'Authentication required');
  }

  // Validar role (manager o guide)
  const role = auth.token.role;
  if (role !== 'manager' && role !== 'guide') {
    throw new HttpsError('permission-denied', 'Invalid role');
  }

  // Validar parámetros
  if (!data.fecha || !data.slot) {
    throw new HttpsError('invalid-argument', 'fecha and slot required');
  }

  try {
    const appsScriptUrl = sanitizeSecret(process.env.APPS_SCRIPT_URL);
    const appsScriptApiKey = sanitizeSecret(process.env.APPS_SCRIPT_API_KEY);
    const url = `${appsScriptUrl}?fecha=${encodeURIComponent(data.fecha)}&slot=${encodeURIComponent(data.slot)}&apiKey=${appsScriptApiKey}`;

    logger.info('Proxying validateTour', { fecha: data.fecha, slot: data.slot });

    const response = await leerConAxios(url, { headers: { 'Content-Type': 'application/json' } });

    const result = response.data;

    if (result.error) {
      throw new Error(result.message || 'Apps Script error');
    }

    logger.info('validateTour success', { exists: result.exists });

    return result;

  } catch (error) {
    logger.error('Error in proxyValidateTour', { error: error.message });
    throw new HttpsError('internal', error.message);
  }
});

// =========================================
// PROXY 2: Add Guide to Calendar Event
// =========================================
exports.proxyAddGuideToEvent = functions.runWith({
  secrets: ['APPS_SCRIPT_URL', 'APPS_SCRIPT_API_KEY']
}).https.onCall(async (data, context) => {
  const auth = context.auth;

  if (!auth || auth.token.role !== 'manager') {
    throw new HttpsError('permission-denied', 'Manager only');
  }

  if (!data.eventId || !data.guideEmail) {
    throw new HttpsError('invalid-argument', 'eventId and guideEmail required');
  }

  try {
    logger.info('Proxying addGuideToEvent', { eventId: data.eventId, guideEmail: data.guideEmail });
    const result = await callAppsScript('addGuideToEvent', {
      eventId: data.eventId,
      guideEmail: data.guideEmail
    });

    logger.info('addGuideToEvent success', { success: result.success });

    return result;

  } catch (error) {
    logger.error('Error in proxyAddGuideToEvent', { error: error.message });
    throw new HttpsError('internal', error.message);
  }
});

// =========================================
// PROXY 3: Remove Guide from Calendar Event
// =========================================
exports.proxyRemoveGuideFromEvent = functions.runWith({
  secrets: ['APPS_SCRIPT_URL', 'APPS_SCRIPT_API_KEY']
}).https.onCall(async (data, context) => {
  const auth = context.auth;

  if (!auth || auth.token.role !== 'manager') {
    throw new HttpsError('permission-denied', 'Manager only');
  }

  if (!data.eventId || !data.guideEmail) {
    throw new HttpsError('invalid-argument', 'eventId and guideEmail required');
  }

  try {
    logger.info('Proxying removeGuideFromEvent', { eventId: data.eventId, guideEmail: data.guideEmail });
    const result = await callAppsScript('removeGuideFromEvent', {
      eventId: data.eventId,
      guideEmail: data.guideEmail
    });

    logger.info('removeGuideFromEvent success', { success: result.success });

    return result;

  } catch (error) {
    logger.error('Error in proxyRemoveGuideFromEvent', { error: error.message });
    throw new HttpsError('internal', error.message);
  }
});

// =========================================
// PROXY 4: Get Event Details
// =========================================
exports.proxyGetEventDetails = functions.runWith({
  secrets: ['APPS_SCRIPT_URL', 'APPS_SCRIPT_API_KEY']
}).https.onCall(async (data, context) => {
  const auth = context.auth;

  if (!auth) {
    throw new HttpsError('unauthenticated', 'Authentication required');
  }

  const role = auth.token.role;
  if (role !== 'manager' && role !== 'guide') {
    throw new HttpsError('permission-denied', 'Invalid role');
  }

  if (!data.eventId) {
    throw new HttpsError('invalid-argument', 'eventId required');
  }

  try {
    const url = `${process.env.APPS_SCRIPT_URL}?endpoint=getEventDetails&eventId=${encodeURIComponent(data.eventId)}&apiKey=${process.env.APPS_SCRIPT_API_KEY}`;

    logger.info('Proxying getEventDetails', { eventId: data.eventId });

    const response = await leerConAxios(url, { headers: { 'Content-Type': 'application/json' } });

    const result = response.data;

    if (result.error) {
      const error = new Error(result.message);
      error.code = result.code;
      throw error;
    }

    logger.info('getEventDetails success', { eventId: data.eventId });

    return result;

  } catch (error) {
    logger.error('Error in proxyGetEventDetails', { error: error.message, code: error.code });

    if (error.code === 'NOT_FOUND') {
      throw new HttpsError('not-found', 'Event not found');
    }

    throw new HttpsError('internal', error.message);
  }
});

// =========================================
// PROXY 5: Get Assigned Tours
// =========================================
exports.proxyGetAssignedTours = functions.runWith({
  secrets: ['APPS_SCRIPT_URL', 'APPS_SCRIPT_API_KEY']
}).https.onCall(async (data, context) => {
  const auth = context.auth;

  if (!auth || auth.token.role !== 'manager') {
    throw new HttpsError('permission-denied', 'Manager only');
  }

  if (!data.startDate || !data.endDate) {
    throw new HttpsError('invalid-argument', 'startDate and endDate required');
  }

  try {
    const url = `${process.env.APPS_SCRIPT_URL}?endpoint=getAssignedTours&startDate=${encodeURIComponent(data.startDate)}&endDate=${encodeURIComponent(data.endDate)}&apiKey=${process.env.APPS_SCRIPT_API_KEY}`;

    logger.info('Proxying getAssignedTours', { startDate: data.startDate, endDate: data.endDate });

    const response = await leerConAxios(url, { headers: { 'Accept': 'application/json' } });

    const result = response.data;

    if (result.error) {
      throw new Error(result.message || 'Error fetching assignments');
    }

    logger.info('getAssignedTours success', { count: result.assignments?.length || 0 });

    return result;

  } catch (error) {
    logger.error('Error in proxyGetAssignedTours', { error: error.message });
    throw new HttpsError('internal', error.message);
  }
});

// =========================================
// PROXY 6: Get Unassigned Tours
// =========================================
exports.proxyGetUnassignedTours = functions.runWith({
  secrets: ['APPS_SCRIPT_URL', 'APPS_SCRIPT_API_KEY']
}).https.onCall(async (data, context) => {
  const auth = context.auth;

  if (!auth || auth.token.role !== 'manager') {
    throw new HttpsError('permission-denied', 'Manager only');
  }

  if (!data.startDate || !data.endDate) {
    throw new HttpsError('invalid-argument', 'startDate and endDate required');
  }

  try {
    const debugFlag = data.debug ? '1' : '0';
    const url = `${process.env.APPS_SCRIPT_URL}?endpoint=getUnassignedTours&startDate=${encodeURIComponent(data.startDate)}&endDate=${encodeURIComponent(data.endDate)}&apiKey=${process.env.APPS_SCRIPT_API_KEY}&debug=${debugFlag}`;

    logger.info('Proxying getUnassignedTours', {
      startDate: data.startDate,
      endDate: data.endDate
    });

    const response = await leerConAxios(url);

    const result = response.data;

    if (result.error) {
      throw new HttpsError('internal', result.message || 'Unknown error');
    }

    logger.info('getUnassignedTours success', {
      count: result.tours?.length || 0
    });

    return result;
  } catch (error) {
    logger.error('Error in proxyGetUnassignedTours', { error: error.message });
    throw new HttpsError('internal', error.message);
  }
});

// =========================================
// PROXY 7: Get Guide Assignment Count
// =========================================
exports.proxyGetGuideAssignmentCount = functions.runWith({
  secrets: ['APPS_SCRIPT_URL', 'APPS_SCRIPT_API_KEY']
}).https.onCall(async (data, context) => {
  const auth = context.auth;

  if (!auth || auth.token.role !== 'manager') {
    throw new HttpsError('permission-denied', 'Manager only');
  }

  if (!data.startDate || !data.endDate) {
    throw new HttpsError('invalid-argument', 'startDate and endDate required');
  }

  try {
    const url = `${process.env.APPS_SCRIPT_URL}?endpoint=getGuideAssignmentCount&startDate=${encodeURIComponent(data.startDate)}&endDate=${encodeURIComponent(data.endDate)}&apiKey=${process.env.APPS_SCRIPT_API_KEY}`;

    logger.info('Proxying getGuideAssignmentCount', {
      startDate: data.startDate,
      endDate: data.endDate
    });

    const response = await leerConAxios(url);

    const result = response.data;

    if (result.error) {
      throw new HttpsError('internal', result.message || 'Unknown error');
    }

    logger.info('getGuideAssignmentCount success', {
      count: Object.keys(result.counts || {}).length
    });

    return result;
  } catch (error) {
    logger.error('Error in proxyGetGuideAssignmentCount', { error: error.message });
    throw new HttpsError('internal', error.message);
  }
});

// =========================================
// PROXY 8: Get Assigned Tours (Guide/Manager scoped)
// =========================================
exports.proxyGetAssignedToursForGuide = functions.runWith({
  secrets: ['APPS_SCRIPT_URL', 'APPS_SCRIPT_API_KEY']
}).https.onCall(async (data, context) => {
  const auth = context.auth;

  if (!auth) {
    throw new HttpsError('unauthenticated', 'Authentication required');
  }

  const role = auth.token.role;
  if (role !== 'manager' && role !== 'guide') {
    throw new HttpsError('permission-denied', 'Invalid role');
  }

  if (!data.startDate || !data.endDate) {
    throw new HttpsError('invalid-argument', 'startDate and endDate required');
  }

  let guideEmail = data.guideEmail;
  if (role === 'guide') {
    const guideId = auth.token.guideId;
    if (!guideId) {
      throw new HttpsError('permission-denied', 'Missing guideId');
    }
    const db = getFirestore();
    const guideSnap = await db.collection('guides').doc(guideId).get();
    const guideData = guideSnap.exists ? guideSnap.data() : null;
    guideEmail = guideData && guideData.email ? guideData.email : null;
    if (!guideEmail) {
      throw new HttpsError('failed-precondition', 'Guide email not found');
    }
  } else if (!guideEmail) {
    throw new HttpsError('invalid-argument', 'guideEmail required for manager');
  }

  try {
    const url = `${process.env.APPS_SCRIPT_URL}?endpoint=getAssignedTours&startDate=${encodeURIComponent(data.startDate)}&endDate=${encodeURIComponent(data.endDate)}&guideEmail=${encodeURIComponent(guideEmail)}&apiKey=${process.env.APPS_SCRIPT_API_KEY}`;

    logger.info('Proxying getAssignedTours (scoped)', {
      startDate: data.startDate,
      endDate: data.endDate,
      role
    });

    const response = await leerConAxios(url, { headers: { 'Accept': 'application/json' } });

    const result = response.data;

    if (result.error) {
      throw new Error(result.message || 'Error fetching assignments');
    }

    logger.info('getAssignedTours (scoped) success', {
      count: result.assignments?.length || 0
    });

    return result;
  } catch (error) {
    logger.error('Error in proxyGetAssignedToursForGuide', { error: error.message });
    throw new HttpsError('internal', error.message);
  }
});

// =========================================
// PROXY 9: Get Vendor Costs
// =========================================
exports.proxyGetVendorCosts = functions.runWith({
  secrets: ['APPS_SCRIPT_URL', 'APPS_SCRIPT_API_KEY']
}).https.onCall(async (data, context) => {
  const auth = context.auth;

  if (!auth || auth.token.role !== 'manager') {
    throw new HttpsError('permission-denied', 'Manager only');
  }

  try {
    let url = `${process.env.APPS_SCRIPT_URL}?endpoint=getVendorCosts&apiKey=${process.env.APPS_SCRIPT_API_KEY}`;
    if (data.vendorName) {
      url += `&vendorName=${encodeURIComponent(data.vendorName)}`;
    }
    if (data.startDate) {
      url += `&startDate=${encodeURIComponent(data.startDate)}`;
    }
    if (data.endDate) {
      url += `&endDate=${encodeURIComponent(data.endDate)}`;
    }

    logger.info('Proxying getVendorCosts', {
      hasVendor: !!data.vendorName,
      hasStart: !!data.startDate,
      hasEnd: !!data.endDate
    });

    const response = await leerConAxios(url, { headers: { 'Accept': 'application/json' } });

    const result = response.data;

    if (result.error) {
      throw new Error(result.message || 'Error fetching vendor costs');
    }

    logger.info('getVendorCosts success', { count: result.costs?.length || 0 });

    return result;
  } catch (error) {
    logger.error('Error in proxyGetVendorCosts', { error: error.message });
    throw new HttpsError('internal', error.message);
  }
});

// =========================================
// HELPERS: Ticket duplicate control
// =========================================
const TICKET_HASH_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

function normalizeBase64Payload(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const commaIndex = raw.indexOf(',');
  return commaIndex >= 0 ? raw.slice(commaIndex + 1) : raw;
}

function getTicketHash(ticketBase64) {
  const payload = normalizeBase64Payload(ticketBase64);
  if (!payload) return null;
  const bytes = Buffer.from(payload, 'base64');
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function getLegacyTicketHash(ticketBase64) {
  const payload = normalizeBase64Payload(ticketBase64);
  if (!payload) return null;
  return crypto.createHash('sha256').update(payload).digest('hex');
}

function parseShiftId(shiftId) {
  const value = String(shiftId || '').trim();
  const parts = value.split('_');
  return {
    fecha: parts[0] || null,
    slot: parts.slice(1).join('_') || null
  };
}

function extractCallableErrorCode(error) {
  if (!error) return '';
  if (typeof error.code === 'string') return error.code;
  if (typeof error.code === 'number') return String(error.code);
  return '';
}

function getLastSeenMs(raw) {
  if (!raw) return null;
  if (typeof raw.toMillis === 'function') return raw.toMillis();
  if (raw instanceof Date) return raw.getTime();
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) return parsed.getTime();
  return null;
}

// =========================================
// PROXY 10-A: Check ticket hashes before upload
// =========================================
exports.proxyCheckTicketHashes = functions.runWith({}).https.onCall(async (data, context) => {
  const auth = context.auth;

  if (!auth) {
    throw new HttpsError('unauthenticated', 'Authentication required');
  }

  const role = auth.token.role;
  if (role !== 'guide' && role !== 'manager') {
    throw new HttpsError('permission-denied', 'Invalid role');
  }

  if (!data.shiftId || !Array.isArray(data.items)) {
    throw new HttpsError('invalid-argument', 'shiftId and items are required');
  }

  const db = getFirestore();
  let guideId = auth.token.guideId || null;

  if (!guideId && role === 'manager') {
    const managerGuideId = String(data.guideId || '').trim();
    if (managerGuideId) {
      const guideSnap = await db.collection('guides').doc(managerGuideId).get();
      if (!guideSnap.exists) {
        throw new HttpsError('not-found', `Guide not found for guideId: ${managerGuideId}`);
      }
      guideId = managerGuideId;
    }
  }

  if (!guideId) {
    throw new HttpsError('failed-precondition', 'Guide context is required');
  }

  try {
    const existingCostSnap = await db
      .collection('vendor_costs')
      .where('shiftId', '==', data.shiftId)
      .where('guideId', '==', guideId)
      .limit(1)
      .get();

    if (!existingCostSnap.empty) {
      const existingDoc = existingCostSnap.docs[0];
      const existingData = existingDoc.data() || {};
      const existingVendorIds = Array.isArray(existingData.vendors)
        ? existingData.vendors
          .map((vendor) => vendor?.vendorId || null)
          .filter((vendorId) => !!vendorId)
        : [];

      return {
        existingDocId: existingDoc.id,
        existingVendorIds,
        duplicates: []
      };
    }

    const nowMs = Date.now();
    const duplicates = [];
    const itemByHash = new Map();
    const completedCostChecks = new Map();

    const hasCompletedVendorCost = async (shiftIdToCheck, guideIdToCheck) => {
      const safeShiftId = shiftIdToCheck || data.shiftId;
      const safeGuideId = guideIdToCheck || guideId;
      const cacheKey = `${safeShiftId}__${safeGuideId}`;

      if (!completedCostChecks.has(cacheKey)) {
        completedCostChecks.set(
          cacheKey,
          db
            .collection('vendor_costs')
            .where('shiftId', '==', safeShiftId)
            .where('guideId', '==', safeGuideId)
            .limit(1)
            .get()
            .then((snap) => !snap.empty)
        );
      }

      return completedCostChecks.get(cacheKey);
    };

    for (const item of data.items) {
      const hash = String(item?.hash || '').trim();
      if (!hash || itemByHash.has(hash)) continue;
      itemByHash.set(hash, item);
    }

    const checks = await Promise.all(
      Array.from(itemByHash.entries()).map(async ([hash, item]) => {
        const docId = `${guideId}_${hash}`;
        const hashSnap = await db.collection('vendor_ticket_hashes').doc(docId).get();
        if (!hashSnap.exists) return null;

        const prev = hashSnap.data() || {};
        const lastSeenMs = getLastSeenMs(prev.lastSeenAt || prev.lastSeenAtClientMs);
        if (!lastSeenMs || (nowMs - lastSeenMs) > TICKET_HASH_WINDOW_MS) return null;

        const previousShiftId = prev.shiftId || data.shiftId;
        const previousGuideId = prev.guideId || guideId;
        const completedCostExists = await hasCompletedVendorCost(previousShiftId, previousGuideId);

        if (!completedCostExists) {
          try {
            await db.collection('vendor_ticket_hashes').doc(docId).delete();
          } catch (cleanupError) {
            logger.warn('Failed to delete orphaned vendor ticket hash', {
              docId,
              error: cleanupError.message
            });
          }
          return null;
        }

        return {
          attemptedVendorName: item.vendorName || null,
          previousVendorName: prev.vendorName || null,
          previousShiftId: previousShiftId || null,
          previousFecha: prev.fecha || null,
          previousSlot: prev.slot || null
        };
      })
    );

    for (const found of checks) {
      if (found) duplicates.push(found);
    }

    return {
      existingDocId: null,
      existingVendorIds: [],
      duplicates
    };
  } catch (error) {
    logger.error('Error in proxyCheckTicketHashes', { error: error.message });
    if (error instanceof HttpsError) throw error;
    throw new HttpsError('internal', 'Failed to validate ticket duplicates');
  }
});

// =========================================
// PROXY 10: Upload Single Vendor Ticket
// =========================================
exports.proxyUploadSingleVendorTicket = functions.runWith({
  secrets: ['APPS_SCRIPT_URL', 'APPS_SCRIPT_API_KEY']
}).https.onCall(async (data, context) => {
  const auth = context.auth;

  if (!auth) {
    throw new HttpsError('unauthenticated', 'Authentication required');
  }

  const role = auth.token.role;
  if (role !== 'guide' && role !== 'manager') {
    throw new HttpsError('permission-denied', 'Invalid role');
  }

  if (!data.shiftId || !data.monthFolder || !data.vendorData) {
    throw new HttpsError('invalid-argument', 'shiftId, monthFolder, vendorData required');
  }

  try {
    const db = getFirestore();
    let guideId = auth.token.guideId || null;

    if (!guideId && role === 'manager') {
      const managerGuideId = String(data.guideId || '').trim();
      if (managerGuideId) {
        const guideSnap = await db.collection('guides').doc(managerGuideId).get();
        if (!guideSnap.exists) {
          throw new HttpsError('not-found', `Guide not found for guideId: ${managerGuideId}`);
        }
        guideId = managerGuideId;
      }
    }

    if (!guideId) {
      throw new HttpsError('failed-precondition', 'Guide context is required');
    }

    const hasExistingDocId = data.existingDocId !== null && data.existingDocId !== undefined;
    const parsedVendor = typeof data.vendorData === 'string'
      ? JSON.parse(data.vendorData)
      : data.vendorData;
    const ticketHash = getTicketHash(parsedVendor?.ticketBase64);
    const legacyTicketHash = getLegacyTicketHash(parsedVendor?.ticketBase64);
    const { fecha, slot } = parseShiftId(data.shiftId);

    if (guideId && !hasExistingDocId) {
      const existingCostSnap = await db
        .collection('vendor_costs')
        .where('shiftId', '==', data.shiftId)
        .where('guideId', '==', guideId)
        .limit(1)
        .get();

      if (!existingCostSnap.empty) {
        throw new HttpsError(
          'failed-precondition',
          'TOUR_ALREADY_CLOSED: costs already submitted for this shift'
        );
      }
    }

    if (guideId && ticketHash) {
      const hashCandidates = [ticketHash];
      if (legacyTicketHash && legacyTicketHash !== ticketHash) {
        hashCandidates.push(legacyTicketHash);
      }

      const hashSnaps = await Promise.all(
        hashCandidates.map((hash) =>
          db.collection('vendor_ticket_hashes').doc(`${guideId}_${hash}`).get()
        )
      );

      const duplicateSnap = hashSnaps.find((snap) => {
        if (!snap.exists) return false;
        const prev = snap.data() || {};
        const lastSeenMs = getLastSeenMs(prev.lastSeenAt || prev.lastSeenAtClientMs);
        return !!lastSeenMs && (Date.now() - lastSeenMs) <= TICKET_HASH_WINDOW_MS;
      });

      if (duplicateSnap) {
        const prev = duplicateSnap.data() || {};
        const previousShiftId = prev.shiftId || data.shiftId;
        const previousGuideId = prev.guideId || guideId;
        const currentVendorId = String(parsedVendor?.vendorId || '').trim();
        const completedCostSnap = await db
          .collection('vendor_costs')
          .where('shiftId', '==', previousShiftId)
          .where('guideId', '==', previousGuideId)
          .limit(1)
          .get();

        const cleanupDuplicateHash = async () => {
          try {
            await duplicateSnap.ref.delete();
          } catch (cleanupError) {
            logger.warn('Failed to delete orphaned vendor ticket hash during upload', {
              docId: duplicateSnap.id,
              error: cleanupError.message
            });
          }
        };

        if (completedCostSnap.empty) {
          await cleanupDuplicateHash();
        } else if (hasExistingDocId) {
          const completedCostData = completedCostSnap.docs[0].data() || {};
          const completedVendorIds = Array.isArray(completedCostData.vendors)
            ? completedCostData.vendors
              .map((vendor) => String(vendor?.vendorId || '').trim())
              .filter(Boolean)
            : [];

          if (!completedVendorIds.includes(currentVendorId)) {
            if (previousShiftId === data.shiftId) {
              throw new HttpsError(
                'failed-precondition',
                'DUPLICATE_TICKET_IMAGE: already used for another vendor in this shift'
              );
            }
            await cleanupDuplicateHash();
          } else {
            const detail = prev.shiftId || `${prev.fecha || ''}_${prev.slot || ''}`.replace(/_$/, '');
            throw new HttpsError(
              'failed-precondition',
              `DUPLICATE_TICKET_IMAGE: already used in ${detail || 'previous shift'}`
            );
          }
        } else {
          const detail = prev.shiftId || `${prev.fecha || ''}_${prev.slot || ''}`.replace(/_$/, '');
          throw new HttpsError(
            'failed-precondition',
            `DUPLICATE_TICKET_IMAGE: already used in ${detail || 'previous shift'}`
          );
        }
      }
    }

    const appsScriptUrl = sanitizeSecret(process.env.APPS_SCRIPT_URL);
    const appsScriptApiKey = sanitizeSecret(process.env.APPS_SCRIPT_API_KEY);

    const payload = {
      endpoint: 'uploadSingleVendorTicket',
      apiKey: appsScriptApiKey,
      shiftId: data.shiftId,
      monthFolder: data.monthFolder,
      vendorData: typeof data.vendorData === 'string'
        ? data.vendorData
        : JSON.stringify(data.vendorData)
    };

    const response = await axios.post(appsScriptUrl, payload, {
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }
    });

    const result = response.data;

    if (result.error) {
      throw new Error(result.message || 'Upload failed');
    }

    if (guideId && ticketHash) {
      const hashRef = db.collection('vendor_ticket_hashes').doc(`${guideId}_${ticketHash}`);
      await hashRef.set({
        guideId,
        hash: ticketHash,
        shiftId: data.shiftId,
        fecha: fecha,
        slot: slot,
        vendorId: parsedVendor?.vendorId || null,
        vendorName: parsedVendor?.vendorName || null,
        driveFileId: result.driveFileId || null,
        driveUrl: result.driveUrl || null,
        lastSeenAt: FieldValue.serverTimestamp(),
        lastSeenAtClientMs: Date.now(),
        updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });
    }

    return result;
  } catch (error) {
    logger.error('Error in proxyUploadSingleVendorTicket', { error: error.message });
    if (error instanceof HttpsError) throw error;
    const code = extractCallableErrorCode(error);
    if (code === 'failed-precondition') {
      throw new HttpsError('failed-precondition', error.message || 'Failed precondition');
    }
    throw new HttpsError('internal', error.message);
  }
});

// =========================================
// PROXY 11: Write Vendor Costs To Sheet
// =========================================
exports.proxyWriteVendorCostsToSheet = functions.runWith({
  secrets: ['APPS_SCRIPT_URL', 'APPS_SCRIPT_API_KEY']
}).https.onCall(async (data, context) => {
  const auth = context.auth;

  if (!auth) {
    throw new HttpsError('unauthenticated', 'Authentication required');
  }

  const role = auth.token.role;
  if (role !== 'guide' && role !== 'manager') {
    throw new HttpsError('permission-denied', 'Invalid role');
  }

  if (!data.fecha || !data.slot || !data.guideName || !data.vendorsData) {
    throw new HttpsError('invalid-argument', 'fecha, slot, guideName, vendorsData required');
  }

  try {
    const appsScriptUrl = sanitizeSecret(process.env.APPS_SCRIPT_URL);
    const appsScriptApiKey = sanitizeSecret(process.env.APPS_SCRIPT_API_KEY);

    const payload = {
      endpoint: 'writeVendorCostsToSheet',
      apiKey: appsScriptApiKey,
      fecha: data.fecha,
      slot: data.slot,
      guideName: data.guideName,
      numPax: data.numPax || 0,
      postTourFeedback: data.postTourFeedback || '',
      vendorsData: typeof data.vendorsData === 'string'
        ? data.vendorsData
        : JSON.stringify(data.vendorsData)
    };

    const response = await axios.post(appsScriptUrl, payload, {
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }
    });

    const result = response.data;

    if (result.error) {
      throw new Error(result.message || 'Sheet write failed');
    }

    return result;
  } catch (error) {
    logger.error('Error in proxyWriteVendorCostsToSheet', { error: error.message });
    throw new HttpsError('internal', error.message);
  }
});

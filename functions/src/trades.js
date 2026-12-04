// Trade System — Cloud Functions
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { logger } = require('firebase-functions');
const { defineSecret } = require('firebase-functions/params');
const { getFirestore, FieldValue, Timestamp } = require('firebase-admin/firestore');
const { createCallAppsScript } = require('./shared');

const appsScriptUrl = defineSecret('APPS_SCRIPT_URL');
const appsScriptKey = defineSecret('APPS_SCRIPT_API_KEY');
const callAppsScript = createCallAppsScript({
  getUrl: () => appsScriptUrl.value(),
  getApiKey: () => appsScriptKey.value(),
  requestConfig: {
    headers: { 'Content-Type': 'application/json' },
    timeout: 15000
  }
});

const MADRID_TIMEZONE = 'Europe/Madrid';
const TRADE_TYPES = new Set(['GIVEAWAY', 'SWITCH']);
const SHIFT_SLOTS = new Set(['MAÑANA', 'T1', 'T2', 'T3']);
const MONTH_LABELS_ES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic'];

function getAuthenticatedGuideId(request) {
  if (!request.auth || request.auth.token.role !== 'guide') {
    throw new HttpsError('permission-denied', 'Solo los guías pueden usar el Trade System.');
  }

  const guideId = request.auth.token.guideId || request.auth.uid;
  if (!guideId) {
    throw new HttpsError('failed-precondition', 'No se pudo identificar al guía autenticado.');
  }

  return guideId;
}

function assertValidTradeType(type) {
  if (!TRADE_TYPES.has(type)) {
    throw new HttpsError('invalid-argument', 'El tipo de intercambio no es válido.');
  }
}

function assertValidShiftSlot(slot, fieldName = 'shiftSlot') {
  if (!SHIFT_SLOTS.has(slot)) {
    throw new HttpsError(
      'invalid-argument',
      fieldName === 'claimShiftSlot'
        ? 'El turno que quieres ofrecer no es válido.'
        : 'El turno seleccionado no es válido.'
    );
  }
}

function assertValidShiftDate(dateString, fieldName = 'shiftDate') {
  if (typeof dateString !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateString)) {
    throw new HttpsError(
      'invalid-argument',
      fieldName === 'claimShiftDate'
        ? 'La fecha del tour que quieres ofrecer no es válida.'
        : 'La fecha seleccionada no es válida.'
    );
  }

  const [year, month, day] = dateString.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  const normalized = parsed.toISOString().slice(0, 10);

  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day ||
    normalized !== dateString
  ) {
    throw new HttpsError(
      'invalid-argument',
      fieldName === 'claimShiftDate'
        ? 'La fecha del tour que quieres ofrecer no es válida.'
        : 'La fecha seleccionada no es válida.'
    );
  }
}

function getShiftDocId(fecha, slot) {
  return `${fecha}_${slot}`;
}

function getShiftRef(db, guideId, fecha, slot) {
  return db.collection('guides').doc(guideId).collection('shifts').doc(getShiftDocId(fecha, slot));
}

function formatShiftLabel(fecha, slot) {
  const [year, month, day] = String(fecha || '').split('-').map(Number);
  const monthLabel = MONTH_LABELS_ES[month - 1];
  const slotLabel = {
    'MAÑANA': 'Mañana',
    T1: 'T1',
    T2: 'T2',
    T3: 'T3'
  }[slot] || String(slot || '').trim();

  if (!year || !monthLabel || !day) {
    return slotLabel || 'turno';
  }

  return `${slotLabel} del ${day} ${monthLabel} ${year}`;
}

function buildShiftUnavailableMessage(fecha, slot) {
  return `El turno de ${formatShiftLabel(fecha, slot)} no está disponible.`;
}

function buildBlockConflictMessage(isOwnShiftBlock = true) {
  return isOwnShiftBlock
    ? 'Ya tienes un tour asignado en ese bloque horario.'
    : 'Ese bloque horario ya no está disponible para el intercambio.';
}

function getBloqueSlots(slot) {
  return slot === 'MAÑANA' ? ['MAÑANA'] : ['T1', 'T2', 'T3'];
}

function subtractDays(dateString, days) {
  const [year, month, day] = dateString.split('-').map(Number);
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  utcDate.setUTCDate(utcDate.getUTCDate() - days);
  return utcDate.toISOString().slice(0, 10);
}

function getTimeZoneOffsetMilliseconds(date, timeZone) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  });

  const parts = formatter.formatToParts(date).reduce((acc, part) => {
    if (part.type !== 'literal') {
      acc[part.type] = part.value;
    }
    return acc;
  }, {});

  const utcEquivalent = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second)
  );

  return utcEquivalent - date.getTime();
}

function getMadridMidnightDate(dateString) {
  const [year, month, day] = dateString.split('-').map(Number);
  let guess = Date.UTC(year, month - 1, day, 0, 0, 0);

  for (let i = 0; i < 3; i++) {
    const offset = getTimeZoneOffsetMilliseconds(new Date(guess), MADRID_TIMEZONE);
    const adjusted = Date.UTC(year, month - 1, day, 0, 0, 0) - offset;

    if (Math.abs(adjusted - guess) < 1000) {
      guess = adjusted;
      break;
    }

    guess = adjusted;
  }

  return new Date(guess);
}

function calculateTradeExpiryTimestamp(shiftDate) {
  const expiryDateString = subtractDays(shiftDate, 2);
  return Timestamp.fromDate(getMadridMidnightDate(expiryDateString));
}

async function getGuideProfile(db, guideId) {
  const guideSnap = await db.collection('guides').doc(guideId).get();
  if (!guideSnap.exists) {
    throw new HttpsError('not-found', 'Guía no encontrado');
  }

  const guide = guideSnap.data() || {};
  if (guide.estado !== 'activo') {
    throw new HttpsError('permission-denied', 'Tu cuenta de guía no está activa.');
  }
  if (!guide.email) {
    throw new HttpsError(
      'failed-precondition',
      'Tu cuenta de guía no está bien configurada. Contacta con tu manager.'
    );
  }

  return {
    id: guideId,
    name: guide.nombre || '',
    email: guide.email
  };
}

async function assertActiveGuideAccount(db, guideId) {
  const guideSnap = await db.collection('guides').doc(guideId).get();
  if (!guideSnap.exists) {
    throw new HttpsError('not-found', 'Guía no encontrado');
  }

  const guide = guideSnap.data() || {};
  if (guide.estado !== 'activo') {
    throw new HttpsError('permission-denied', 'Tu cuenta de guía no está activa.');
  }
}

async function getShiftOrThrow(db, guideId, fecha, slot, expectedState, errorLabel) {
  const shiftRef = getShiftRef(db, guideId, fecha, slot);
  const shiftSnap = await shiftRef.get();

  if (!shiftSnap.exists) {
    throw new HttpsError('not-found', `No se encontró ${errorLabel}`);
  }

  const shift = shiftSnap.data() || {};
  if (shift.estado !== expectedState) {
    throw new HttpsError(
      'failed-precondition',
      expectedState === 'ASIGNADO'
        ? `${errorLabel.charAt(0).toUpperCase()}${errorLabel.slice(1)} ya no está asignado.`
        : `${errorLabel.charAt(0).toUpperCase()}${errorLabel.slice(1)} no está disponible.`
    );
  }

  return {
    ref: shiftRef,
    data: shift
  };
}

function assertTradeableAssignedShift(shift, label) {
  if (shift.groupTour) {
    throw new HttpsError('failed-precondition', 'Este tour tiene un reparto de subgrupos. Contacta con el manager para cambiar de guía.');
  }
  if (!shift.eventId) {
    throw new HttpsError(
      'failed-precondition',
      `No se pudieron cargar correctamente los datos de ${label}.`
    );
  }
}

function sanitizeOptionalTourName(value) {
  if (typeof value !== 'string') {
    return '';
  }

  return value.trim().slice(0, 200);
}

function getDefinedFirestoreValue(value, fallback) {
  return value === undefined ? fallback : value;
}

function resolveTradeTourName(primaryTourName, fallbackTourName = '') {
  return sanitizeOptionalTourName(primaryTourName) || sanitizeOptionalTourName(fallbackTourName) || '';
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function validateClaimBlockOutsideTransaction(db, guideId, fecha, targetSlot, options = {}) {
  const { isOwnShiftBlock = true } = options;
  const slots = getBloqueSlots(targetSlot);

  for (const slot of slots) {
    const shiftSnap = await getShiftRef(db, guideId, fecha, slot).get();
    if (!shiftSnap.exists) {
      throw new HttpsError('not-found', buildShiftUnavailableMessage(fecha, slot));
    }

    const shift = shiftSnap.data() || {};
    if (slot === targetSlot) {
      if (shift.estado !== 'LIBRE') {
        throw new HttpsError(
          'failed-precondition',
          buildShiftUnavailableMessage(fecha, slot)
        );
      }
      continue;
    }

    if (shift.estado === 'ASIGNADO') {
      throw new HttpsError(
        'failed-precondition',
        buildBlockConflictMessage(isOwnShiftBlock)
      );
    }
  }
}

async function addGuideToEvent(eventId, guideEmail) {
  return callAppsScript('addGuideToEvent', { eventId, guideEmail });
}

async function removeGuideFromEvent(eventId, guideEmail) {
  return callAppsScript('removeGuideFromEvent', { eventId, guideEmail });
}

function buildAssignedShiftUpdate(sourceShift, fallbackTourName = '') {
  return {
    estado: 'ASIGNADO',
    eventId: getDefinedFirestoreValue(sourceShift.eventId, ''),
    tourName: resolveTradeTourName(sourceShift.tourName, fallbackTourName),
    startTime: getDefinedFirestoreValue(sourceShift.startTime, FieldValue.delete()),
    updatedAt: FieldValue.serverTimestamp()
  };
}

function buildFreedShiftUpdate() {
  return {
    estado: 'LIBRE',
    eventId: FieldValue.delete(),
    tourName: FieldValue.delete(),
    startTime: FieldValue.delete(),
    groupTour: FieldValue.delete(),
    groupPax: FieldValue.delete(),
    groupTotalPax: FieldValue.delete(),
    updatedAt: FieldValue.serverTimestamp()
  };
}

async function validateBlockAvailability(transaction, guideId, fecha, targetSlot, options = {}) {
  const { isOwnShiftBlock = true } = options;
  const db = getFirestore();
  const slots = getBloqueSlots(targetSlot);

  for (const slot of slots) {
    const shiftSnap = await transaction.get(getShiftRef(db, guideId, fecha, slot));
    if (!shiftSnap.exists) {
      return {
        valid: false,
        reason: buildShiftUnavailableMessage(fecha, slot)
      };
    }

    const shift = shiftSnap.data() || {};
    if (slot === targetSlot) {
      if (shift.estado !== 'LIBRE') {
        return {
          valid: false,
          reason: buildShiftUnavailableMessage(fecha, slot)
        };
      }
      continue;
    }

    if (shift.estado === 'ASIGNADO') {
      return {
        valid: false,
        reason: buildBlockConflictMessage(isOwnShiftBlock)
      };
    }
  }

  return { valid: true };
}

async function _executeTradeTransaction(tradeData) {
  const db = getFirestore();
  const offerRef = db.collection('trade_offers').doc(tradeData.offerId);

  const calendarActions = await db.runTransaction(async (transaction) => {
    const offerSnap = await transaction.get(offerRef);

    if (!offerSnap.exists) {
      throw new HttpsError('not-found', 'Oferta no encontrada');
    }

    const offer = offerSnap.data() || {};
    if (offer.status !== 'OPEN') {
      throw new HttpsError('failed-precondition', 'La oferta ya no está disponible');
    }

    if (offer.type !== tradeData.type) {
      throw new HttpsError('failed-precondition', 'El tipo de oferta no coincide');
    }

    const offerShiftRef = getShiftRef(
      db,
      offer.offerGuideId,
      offer.offerShiftDate,
      offer.offerShiftSlot
    );
    const offerShiftSnap = await transaction.get(offerShiftRef);

    if (!offerShiftSnap.exists) {
      throw new HttpsError('not-found', 'El tour publicado ya no está disponible.');
    }

    const offerShift = offerShiftSnap.data() || {};
    if (offerShift.estado !== 'ASIGNADO') {
      throw new HttpsError('failed-precondition', 'El tour publicado ya no está asignado.');
    }

    assertTradeableAssignedShift(offerShift, 'el tour publicado');

    const claimantTargetValidation = await validateBlockAvailability(
      transaction,
      tradeData.claimGuideId,
      offer.offerShiftDate,
      offer.offerShiftSlot,
      { isOwnShiftBlock: true }
    );

    if (!claimantTargetValidation.valid) {
      throw new HttpsError('failed-precondition', claimantTargetValidation.reason);
    }

    const claimantTargetShiftRef = getShiftRef(
      db,
      tradeData.claimGuideId,
      offer.offerShiftDate,
      offer.offerShiftSlot
    );

    const offerUpdate = {
      status: 'COMPLETED',
      claimGuideId: tradeData.claimGuideId,
      claimGuideName: tradeData.claimGuideName,
      claimGuideEmail: tradeData.claimGuideEmail,
      updatedAt: FieldValue.serverTimestamp(),
      completedAt: FieldValue.serverTimestamp()
    };

    if (tradeData.type === 'GIVEAWAY') {
      offerUpdate.claimShiftDate = null;
      offerUpdate.claimShiftSlot = null;
      offerUpdate.claimEventId = null;
      offerUpdate.claimTourName = null;

      transaction.update(offerShiftRef, buildFreedShiftUpdate());
      transaction.update(
        claimantTargetShiftRef,
        buildAssignedShiftUpdate(offerShift, offer.offerTourName)
      );
      transaction.update(offerRef, offerUpdate);

      return [
        {
          action: 'removeGuideFromEvent',
          eventId: offer.offerEventId,
          guideEmail: offer.offerGuideEmail
        },
        {
          action: 'addGuideToEvent',
          eventId: offer.offerEventId,
          guideEmail: tradeData.claimGuideEmail
        }
      ];
    }

    const offerGuideTargetValidation = await validateBlockAvailability(
      transaction,
      offer.offerGuideId,
      tradeData.claimShiftDate,
      tradeData.claimShiftSlot,
      { isOwnShiftBlock: false }
    );

    if (!offerGuideTargetValidation.valid) {
      throw new HttpsError('failed-precondition', offerGuideTargetValidation.reason);
    }

    const claimantShiftRef = getShiftRef(
      db,
      tradeData.claimGuideId,
      tradeData.claimShiftDate,
      tradeData.claimShiftSlot
    );
    const claimantShiftSnap = await transaction.get(claimantShiftRef);

    if (!claimantShiftSnap.exists) {
      throw new HttpsError('not-found', 'El tour que quieres ofrecer ya no está disponible.');
    }

    const claimantShift = claimantShiftSnap.data() || {};
    if (claimantShift.estado !== 'ASIGNADO') {
      throw new HttpsError('failed-precondition', 'El tour que quieres ofrecer ya no está asignado.');
    }

    assertTradeableAssignedShift(claimantShift, 'el tour que quieres ofrecer');

    const offerGuideTargetShiftRef = getShiftRef(
      db,
      offer.offerGuideId,
      tradeData.claimShiftDate,
      tradeData.claimShiftSlot
    );

    transaction.update(offerShiftRef, buildFreedShiftUpdate());
    transaction.update(
      claimantTargetShiftRef,
      buildAssignedShiftUpdate(offerShift, offer.offerTourName)
    );
    transaction.update(claimantShiftRef, buildFreedShiftUpdate());
    transaction.update(
      offerGuideTargetShiftRef,
      buildAssignedShiftUpdate(claimantShift, offer.claimTourName)
    );

    offerUpdate.claimShiftDate = tradeData.claimShiftDate;
    offerUpdate.claimShiftSlot = tradeData.claimShiftSlot;
    offerUpdate.claimEventId = getDefinedFirestoreValue(claimantShift.eventId, null);
    offerUpdate.claimTourName = resolveTradeTourName(claimantShift.tourName, offer.claimTourName);

    transaction.update(offerRef, offerUpdate);

    return [
      {
        action: 'removeGuideFromEvent',
        eventId: offer.offerEventId,
        guideEmail: offer.offerGuideEmail
      },
      {
        action: 'addGuideToEvent',
        eventId: offer.offerEventId,
        guideEmail: tradeData.claimGuideEmail
      },
      {
        action: 'removeGuideFromEvent',
        eventId: claimantShift.eventId,
        guideEmail: tradeData.claimGuideEmail
      },
      {
        action: 'addGuideToEvent',
        eventId: claimantShift.eventId,
        guideEmail: offer.offerGuideEmail
      }
    ];
  });

  for (const [index, action] of calendarActions.entries()) {
    try {
      if (action.action === 'removeGuideFromEvent') {
        await removeGuideFromEvent(action.eventId, action.guideEmail);
      } else {
        await addGuideToEvent(action.eventId, action.guideEmail);
      }
    } catch (error) {
      logger.warn('Trade calendar sync failed', {
        offerId: tradeData.offerId,
        action: action.action,
        eventId: action.eventId,
        guideEmail: action.guideEmail,
        error: error.message
      });
    }

    if (index < calendarActions.length - 1) {
      await delay(1000);
    }
  }
}

exports.createTradeOffer = onCall({
  cors: true,
  secrets: [appsScriptUrl, appsScriptKey]
}, async (request) => {
  const guideId = getAuthenticatedGuideId(request);
  const { type, shiftDate, shiftSlot, tourName } = request.data || {};

  assertValidTradeType(type);
  assertValidShiftDate(shiftDate);
  assertValidShiftSlot(shiftSlot);

  const db = getFirestore();
  const shiftDocId = getShiftDocId(shiftDate, shiftSlot);

  const shiftSnap = await getShiftRef(db, guideId, shiftDate, shiftSlot).get();
  if (!shiftSnap.exists) {
    throw new HttpsError('not-found', 'No se encontró el tour que quieres publicar.');
  }

  const shift = shiftSnap.data() || {};
  if (shift.estado !== 'ASIGNADO') {
    throw new HttpsError('failed-precondition', 'Solo puedes publicar tours asignados.');
  }

  assertTradeableAssignedShift(shift, 'el tour seleccionado');
  const resolvedOfferTourName = shift.tourName || sanitizeOptionalTourName(tourName) || 'Tour sin nombre';

  const expiresAt = calculateTradeExpiryTimestamp(shiftDate);
  if (expiresAt.toMillis() <= Date.now()) {
    throw new HttpsError(
      'failed-precondition',
      'No se puede publicar un tour a menos de 2 días. Contacta con tu manager.'
    );
  }

  const existingOfferSnap = await db.collection('trade_offers')
    .where('offerGuideId', '==', guideId)
    .where('offerShiftDate', '==', shiftDate)
    .where('offerShiftSlot', '==', shiftSlot)
    .where('status', '==', 'OPEN')
    .limit(1)
    .get();

  if (!existingOfferSnap.empty) {
    throw new HttpsError(
      'already-exists',
      'Ya tienes una oferta activa para este tour.'
    );
  }

  const guide = await getGuideProfile(db, guideId);
  const offerRef = db.collection('trade_offers').doc();

  await offerRef.set({
    type,
    status: 'OPEN',
    offerGuideId: guide.id,
    offerGuideName: guide.name,
    offerGuideEmail: guide.email,
    offerShiftDate: shiftDate,
    offerShiftSlot: shiftSlot,
    offerEventId: getDefinedFirestoreValue(shift.eventId, ''),
    offerTourName: resolvedOfferTourName,
    claimGuideId: null,
    claimGuideName: null,
    claimGuideEmail: null,
    claimShiftDate: null,
    claimShiftSlot: null,
    claimEventId: null,
    claimTourName: null,
    expiresAt,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    completedAt: null
  });

  logger.info('Trade offer created', {
    offerId: offerRef.id,
    type,
    guideId,
    shiftDocId
  });

  return { offerId: offerRef.id };
});

exports.claimTradeOffer = onCall({
  cors: true,
  secrets: [appsScriptUrl, appsScriptKey]
}, async (request) => {
  const claimGuideId = getAuthenticatedGuideId(request);
  const { offerId, claimShiftDate, claimShiftSlot } = request.data || {};

  if (!offerId) {
    throw new HttpsError('invalid-argument', 'Debes indicar la oferta que quieres reclamar.');
  }

  const db = getFirestore();
  const offerRef = db.collection('trade_offers').doc(offerId);
  const offerSnap = await offerRef.get();

  if (!offerSnap.exists) {
    throw new HttpsError('not-found', 'Oferta no encontrada');
  }

  const offer = offerSnap.data() || {};
  if (offer.status !== 'OPEN') {
    throw new HttpsError('failed-precondition', 'La oferta ya no está disponible');
  }

  if (offer.offerGuideId === claimGuideId) {
    throw new HttpsError('failed-precondition', 'No puedes reclamar tu propia oferta');
  }

  await validateClaimBlockOutsideTransaction(
    db,
    claimGuideId,
    offer.offerShiftDate,
    offer.offerShiftSlot,
    { isOwnShiftBlock: true }
  );

  const claimGuide = await getGuideProfile(db, claimGuideId);
  const tradeData = {
    offerId,
    type: offer.type,
    claimGuideId,
    claimGuideName: claimGuide.name,
    claimGuideEmail: claimGuide.email,
    claimShiftDate: null,
    claimShiftSlot: null
  };

  if (offer.type === 'SWITCH') {
    assertValidShiftDate(claimShiftDate, 'claimShiftDate');
    assertValidShiftSlot(claimShiftSlot, 'claimShiftSlot');

    const claimantAssignedShift = await getShiftOrThrow(
      db,
      claimGuideId,
      claimShiftDate,
      claimShiftSlot,
      'ASIGNADO',
      'el tour que quieres ofrecer'
    );
    assertTradeableAssignedShift(claimantAssignedShift.data, 'el tour que quieres ofrecer');

    await validateClaimBlockOutsideTransaction(
      db,
      offer.offerGuideId,
      claimShiftDate,
      claimShiftSlot,
      { isOwnShiftBlock: false }
    );

    tradeData.claimShiftDate = claimShiftDate;
    tradeData.claimShiftSlot = claimShiftSlot;
  }

  await _executeTradeTransaction(tradeData);

  logger.info('Trade offer claimed', {
    offerId,
    type: offer.type,
    claimGuideId
  });

  return { success: true };
});

exports.cancelTradeOffer = onCall({
  cors: true,
  secrets: [appsScriptUrl, appsScriptKey]
}, async (request) => {
  const guideId = getAuthenticatedGuideId(request);
  const { offerId } = request.data || {};

  if (!offerId) {
    throw new HttpsError('invalid-argument', 'Debes indicar la oferta que quieres cancelar.');
  }

  const db = getFirestore();
  await assertActiveGuideAccount(db, guideId);
  const offerRef = db.collection('trade_offers').doc(offerId);

  await db.runTransaction(async (transaction) => {
    const offerSnap = await transaction.get(offerRef);

    if (!offerSnap.exists) {
      throw new HttpsError('not-found', 'Oferta no encontrada');
    }

    const offer = offerSnap.data() || {};
    if (offer.status !== 'OPEN') {
      throw new HttpsError('failed-precondition', 'Solo puedes cancelar ofertas abiertas');
    }

    if (offer.offerGuideId !== guideId) {
      throw new HttpsError('permission-denied', 'Solo puedes cancelar tus propias ofertas');
    }

    transaction.update(offerRef, {
      status: 'CANCELLED',
      updatedAt: FieldValue.serverTimestamp()
    });
  });

  logger.info('Trade offer cancelled', { offerId, guideId });
  return { success: true };
});

exports.expireTradeOffers = onSchedule({
  schedule: '0 * * * *',
  timeZone: MADRID_TIMEZONE,
  secrets: [appsScriptUrl, appsScriptKey]
}, async () => {
  const db = getFirestore();
  let expiredCount = 0;

  while (true) {
    const expiredSnap = await db.collection('trade_offers')
      .where('status', '==', 'OPEN')
      .where('expiresAt', '<=', Timestamp.now())
      .limit(500)
      .get();

    if (expiredSnap.empty) {
      break;
    }

    const batch = db.batch();
    expiredSnap.docs.forEach((offerDoc) => {
      batch.update(offerDoc.ref, {
        status: 'EXPIRED',
        updatedAt: FieldValue.serverTimestamp()
      });
    });

    await batch.commit();
    expiredCount += expiredSnap.size;

    if (expiredSnap.size < 500) {
      break;
    }
  }

  logger.info('Trade offers expired', { expiredCount });
});

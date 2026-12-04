// =========================================
// BOOKEO RATE LIMITING — CONTRATO MAKE 02/10/2026 Y CALLBACK LEGACY
// =========================================
// Flujo completo:
// 1) Firestore (guides/{guideId}/shifts/{shiftId}) -> enqueueBookeoWebhook
// 2) enqueueBookeoWebhook -> encola tarea -> bookeoWebhookWorker
// 3) bookeoWebhookWorker -> Make (BLOQUEAR / DESBLOQUEAR)
// 4) Make/Bookeo -> callback HTTP a:
//      - saveBookeoBlockId (operador)
//      - o receiveBlockIdFromMake (tú si quieres)
//    con resultado/mensaje, blockId/blockIds, horarios y detalle de desbloqueo.
//    También se admiten JSON legacy con ID explícito o desbloqueo: success.
// 5) Callback actualiza/crea bookeo_blocks/{shiftId}
//      - MAÑANA -> shiftId = YYYY-MM-DD_MAÑANA
//      - TARDE  -> shiftId = YYYY-MM-DD_T1|T2|T3
// =========================================

const { onTaskDispatched } = require("firebase-functions/v2/tasks");
const { onDocumentUpdated } = require("firebase-functions/v2/firestore");
const { onRequest, onCall, HttpsError } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { logger } = require("firebase-functions/v2");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { getFunctions } = require("firebase-admin/functions");
const { defineSecret } = require("firebase-functions/params");
const axios = require("axios");
const crypto = require("crypto");
const vendorCosts = require("./vendor-costs");
const { getAfternoonGuideAvailability } = require('./afternoon-guide-availability');
const { storedBlockIds, responseAction, parseMakeResult, makeResultUpdate, REVIEW_STATUSES } = require('./bookeo-make-results');
const { sanitizeSecret } = require('./shared');

// =========================================
// CONFIGURACIÓN
// =========================================
const sendEmail = vendorCosts.sendEmail;

// URL Webhook Make (Secret Manager)
const makeWebhookUrl = defineSecret("MAKE_WEBHOOK_URL");

const MANAGER_EMAIL =
  process.env.MANAGER_EMAIL || "manager@example.com";
const ALERT_EMAIL =
  process.env.SECOND_TURN_ALERT_EMAIL || "alerts@example.com";
const APP_URL =
  process.env.APP_URL || "http://127.0.0.1:5000";

// Horarios fijos (para Bookeo)
const SLOT_TIMES = {
  MAÑANA: "12:00",
  T1: "17:15",
  T2: "18:15",
  T3: "19:15",
};
exports.SLOT_TIMES = SLOT_TIMES;

const DEBOUNCE_SECONDS = 30;
const BLOCK_REQUEST_TTL_SECONDS = DEBOUNCE_SECONDS;
const MAX_CONCURRENT_REQUESTS = 6;
const MAX_REQUESTS_PER_SECOND = 1.5;
const TARDE_SLOTS = ["T1", "T2", "T3"];
const PENDING_BLOCK_ALERT_THRESHOLD_HOURS = 2;

// El ID de operación vive en la app/Cloud Tasks. Make antiguo no lo devuelve:
// en callbacks sin él se comprueban acción y fecha cuando están disponibles.
async function applyMakeResponse(db, shiftId, response, { action, source, operationId, transportError = false }) {
  const parsed = parseMakeResult(response, action);
  if ((parsed.body.shiftId || parsed.body.date || parsed.body.startTime) && resolveShiftIdFromBody(parsed.body) !== shiftId) {
    parsed.kind = 'error'; parsed.ids = []; parsed.horarios = [];
    parsed.resolvedIds = []; parsed.failedIds = [];
    parsed.body = { ...parsed.body, desbloqueados: [], noExistian: [] };
    parsed.warning = 'La referencia de Make no coincide con la operación solicitada.';
  }
  const ref = db.collection('bookeo_blocks').doc(shiftId);
  return db.runTransaction(async transaction => {
    const snapshot = await transaction.get(ref);
    const previous = snapshot.exists ? snapshot.data() : {};
    const vendorTime = Date.parse(parsed.body.fecha);
    const requestedTime = previous.operationRequestedAt?.toMillis?.();
    const callbackOperationId = parsed.body.operationId;
    const differentOperation = operationId && previous.operationId !== operationId;
    const staleCallback = source === 'callback' && (
      (callbackOperationId && previous.operationId && callbackOperationId !== previous.operationId) ||
      (previous.operationAction && previous.operationAction !== action) ||
      (Number.isFinite(vendorTime) && requestedTime && vendorTime < requestedTime - 1000) ||
      (Number.isFinite(vendorTime) && previous.lastMakeResultTime && vendorTime < previous.lastMakeResultTime)
    );
    // Un Accepted tardío o el catch del worker nunca pisan un callback final.
    const alreadyConfirmed = source === 'worker' && previous.operationCompleted &&
      (previous.lastCallbackOperationId === operationId || parsed.kind === 'pending' || transportError);
    const pendingAfterFinal = parsed.kind === 'pending' && previous.status &&
      !['BLOCK_REQUESTED', 'BLOCKED_PENDING_ID', 'BLOCKED_EXTERNAL_PENDING_ID', 'UNBLOCK_PENDING_CONFIRM'].includes(previous.status);
    const weakerLegacyResult = previous.makeStructured && previous.operationCompleted && !parsed.structured;
    const resolvedUnlock = ['UNBLOCKED', 'UNBLOCKED_EXTERNAL'].includes(previous.status) && previous.operationCompleted &&
      action === 'DESBLOQUEAR' && parsed.kind !== 'unblocked';
    if (differentOperation || staleCallback || alreadyConfirmed || pendingAfterFinal || weakerLegacyResult || resolvedUnlock) {
      return { ignored: true, status: previous.status, previous, parsed };
    }
    const update = makeResultUpdate(parsed, previous, { external: !snapshot.exists });
    const [fecha, slot] = shiftId.split('_');
    Object.assign(update, { fecha, slot, createdAt: previous.createdAt || FieldValue.serverTimestamp(),
      operationCompleted: parsed.kind !== 'pending' && !transportError,
      resultUpdatedAt: FieldValue.serverTimestamp(),
      ...(source === 'callback' ? { rawCallback: response, lastCallbackAt: FieldValue.serverTimestamp(),
        lastCallbackOperationId: previous.operationId || null } : { webhookResponse: response }) });
    if (Number.isFinite(vendorTime)) update.lastMakeResultTime = vendorTime;
    if (parsed.body.date) update.dateFromVendor = parsed.body.date;
    if (parsed.body.startTime) update.startTimeFromVendor = parsed.body.startTime;
    if (!update.reviewRequired) { update.warning = FieldValue.delete(); update.lastAlertSentAt = FieldValue.delete(); }
    if (parsed.kind === 'blocked') update.lockedAt = parsed.body.fecha || FieldValue.serverTimestamp();
    if (update.status === 'UNBLOCKED' || update.status === 'UNBLOCKED_EXTERNAL') update.unlockedAt = parsed.body.fecha || FieldValue.serverTimestamp();
    transaction.set(ref, update, { merge: true });
    return { ignored: false, status: update.status, previous, parsed, update };
  });
}

async function canExecuteBookeoAction(db, shiftId, action) {
  const [fecha, slot] = shiftId.split('_');
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
  if (fecha < today) return false;
  if (slot === 'MAÑANA') {
    const availability = await calcularDisponibilidadSlot(db, fecha, slot);
    return action === 'BLOQUEAR' ? availability.debeBloquear : availability.debeDesbloquear;
  }
  const availability = await getAfternoonGuideAvailability(db, fecha);
  if (action === 'BLOQUEAR') return availability.totalGuides > 0 && availability.availableCount === 0;
  const records = await getAfternoonBlockRecords(db, fecha);
  if (records.length > 1) throw new Error('Varios registros antiguos de bloqueo requieren reconciliación manual.');
  // Quitar un bloqueo puede reabrir todo el bloque por virtual rostering.
  return availability.availableCount > 0 && availability.assignedCount === 0 && !(await resolveTurnoBSlot(db, fecha));
}

async function getAfternoonBlockRecords(db, fecha) {
  const snapshots = await db.getAll(...TARDE_SLOTS.map(slot => db.collection('bookeo_blocks').doc(`${fecha}_${slot}`)));
  return snapshots.filter(snapshot => snapshot.exists &&
    ['BLOCK_REQUESTED', 'BLOCKED', ...REVIEW_STATUSES].includes(snapshot.data()?.status));
}

async function releaseLateBlockIfNeeded(db, shiftId, result) {
  if (result.ignored || result.parsed.kind !== 'blocked' || !result.previous.operationId && !['BLOCKED_PENDING_ID', 'BLOCK_REQUESTED'].includes(result.previous.status)) return;
  if (await canExecuteBookeoAction(db, shiftId, 'DESBLOQUEAR')) {
    await enqueueWebhook({ action: 'DESBLOQUEAR', shiftId,
      payload: { accion: 'desbloquear', blockId: result.update.bookeoId, shiftId }, emailData: null });
  }
}

function waitingForCallbackWithinThreshold(data) {
  const createdAt = data.createdAt?.toMillis?.();
  return data.status === 'BLOCKED_PENDING_ID' && createdAt &&
    Date.now() - createdAt < PENDING_BLOCK_ALERT_THRESHOLD_HOURS * 3600000;
}

async function recordAlertSentIfCurrent(db, ref, alertedData) {
  await db.runTransaction(async transaction => {
    const snapshot = await transaction.get(ref);
    const current = snapshot.data();
    if (!current || current.status !== alertedData.status || current.operationId !== alertedData.operationId) return;
    transaction.set(ref, { lastAlertSentAt: Date.now() }, { merge: true });
  });
}

// =========================================
// WORKER FUNCTION
// =========================================
exports.bookeoWebhookWorker = onTaskDispatched(
  {
    retryConfig: {
      maxAttempts: 5,
      minBackoffSeconds: 60,
      maxBackoffSeconds: 3600,
      maxDoublings: 3,
    },
    rateLimits: {
      maxConcurrentDispatches: MAX_CONCURRENT_REQUESTS,
      maxDispatchesPerSecond: MAX_REQUESTS_PER_SECOND,
    },
    memory: "512MB",
    timeoutSeconds: 180,
    region: "us-central1",
    secrets: [makeWebhookUrl],
  },
  async (req) => {
    const { action, payload, shiftId, emailData, operationId: taskOperationId } = req.data;
    if (!['BLOQUEAR', 'DESBLOQUEAR'].includes(action) || !resolveShiftIdFromBody({ shiftId })) throw new Error('Operación Bookeo inválida.');
    const db = getFirestore();
    const ref = db.collection('bookeo_blocks').doc(shiftId);
    const workerLeaseId = crypto.randomUUID();
    const operationId = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(ref);
      const previous = snapshot.exists ? snapshot.data() : {};
      if ((taskOperationId && previous.operationId !== taskOperationId) ||
          (!taskOperationId && previous.operationId) || previous.operationCompleted) return null;
      if (previous.workerLeaseExpiresAt > Date.now()) throw new Error('La operación Bookeo ya está en ejecución; reintentar más tarde.');
      const id = taskOperationId || crypto.randomUUID();
      transaction.set(ref, { operationId: id, operationAction: action,
        workerLeaseId, workerLeaseExpiresAt: Date.now() + 210000,
        operationRequestedAt: previous.operationRequestedAt || previous.lastBlockRequestAt || FieldValue.serverTimestamp(),
        createdAt: previous.createdAt || FieldValue.serverTimestamp() }, { merge: true });
      return id;
    });
    if (!operationId) return { success: true, ignored: true };

    try {
      if (!(await canExecuteBookeoAction(db, shiftId, action))) {
        await db.runTransaction(async transaction => {
          const snapshot = await transaction.get(ref);
          const current = snapshot.data() || {};
          if (current.operationId !== operationId || current.operationCompleted) return;
          if (current.makeRequestSent) {
            transaction.set(ref, { status: action === 'BLOQUEAR' ? 'BLOCK_ERROR' : 'UNBLOCK_ERROR', reviewRequired: true,
              warning: 'Cambió la cobertura tras una petición sin confirmación. Esperar el callback o revisar en Make.' }, { merge: true });
          } else {
            transaction.set(ref, { status: storedBlockIds(current).length ? 'BLOCKED' : 'BLOCK_REQUEST_CANCELLED',
              operationCompleted: true, reviewRequired: false,
              warning: FieldValue.delete(), makeMessage: 'Petición cancelada antes de enviarla: cambió la cobertura o requiere decisión manual.' }, { merge: true });
          }
        });
        return { success: true, cancelled: true };
      }
      const makeUrl = sanitizeSecret(makeWebhookUrl.value());
      if (!makeUrl) throw new Error('MAKE_WEBHOOK_URL not configured');
      const sendGranted = await db.runTransaction(async transaction => {
        const snapshot = await transaction.get(ref);
        const current = snapshot.data() || {};
        if (current.operationId !== operationId || current.operationCompleted) return false;
        transaction.set(ref, { makeRequestSent: true }, { merge: true });
        return true;
      });
      if (!sendGranted) return { success: true, ignored: true };
      const response = await axios.post(makeUrl, payload, {
        headers: { 'Content-Type': 'application/json' }, timeout: 30000
      });
      const responseData = response.data ?? null;
      const result = await applyMakeResponse(db, shiftId, responseData, { action, source: 'worker', operationId });
      await db.collection('webhookLogs').add({ shiftId, action, operationId, payload,
        responseStatus: response.status, responseData, ignored: result.ignored,
        emailStatus: emailData ? 'pending' : 'not_requested', timestamp: FieldValue.serverTimestamp() });
      await releaseLateBlockIfNeeded(db, shiftId, result);
      return { success: true, status: result.status, ignored: result.ignored };
    } catch (error) {
      await applyMakeResponse(db, shiftId, {
        accion: action === 'BLOQUEAR' ? 'bloquear' : 'desbloquear', resultado: 'error',
        mensaje: 'No se ha recibido una confirmación completa de Make. Revisar la ejecución antes de descartar IDs.'
      }, { action, source: 'worker', operationId, transportError: true });
      logger.error('Error de transporte o procesamiento Bookeo', { action, shiftId, code: error.code || null });
      throw error;
    } finally {
      await db.runTransaction(async transaction => {
        const snapshot = await transaction.get(ref);
        if (snapshot.data()?.workerLeaseId === workerLeaseId) transaction.set(ref, {
          workerLeaseId: FieldValue.delete(), workerLeaseExpiresAt: FieldValue.delete()
        }, { merge: true });
      });
    }
  }
);

// =========================================
// CALLBACK MAKE (OPERADOR) – COMPATIBLE CON SU JSON
// =========================================

/**
 * Mapea startTime (string) al slot interno.
 * MAÑANA -> "MAÑANA"
 * Conserva el slot lógico del callback; el horario realmente bloqueado está
 * en horarios y puede ser distinto cuando Make actúa sobre el bloque entero.
 */
function mapStartTimeToSlot(startTime) {
  if (!startTime) return null;
  const t = String(startTime).trim();

  if (t === SLOT_TIMES["MAÑANA"]) return "MAÑANA";

  if (t === SLOT_TIMES["T1"]) return "T1";
  if (t === SLOT_TIMES["T2"]) return "T2";
  if (t === SLOT_TIMES["T3"]) return "T3";

  return null;
}

/**
 * Resuelve shiftId a partir del body:
 *  - Si viene shiftId: normaliza la fecha (YYYY/MM/DD -> YYYY-MM-DD).
 *  - Si NO viene shiftId: usa date + startTime para construirlo.
 */
function resolveShiftIdFromBody(body) {
  const { shiftId, date, startTime } = body || {};
  const normalizeDate = value => typeof value === 'string' ? value.trim().replace(/[/.]/g, '-') : '';
  let normDate, slot;
  if (typeof shiftId === 'string') {
    const parts = shiftId.trim().split('_');
    if (parts.length !== 2) return null;
    normDate = normalizeDate(parts[0]);
    slot = parts[1];
  } else {
    normDate = normalizeDate(date);
    slot = mapStartTimeToSlot(startTime);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normDate) || !Object.hasOwn(SLOT_TIMES, slot)) return null;
  const dateValue = new Date(normDate + 'T00:00:00.000Z');
  if (!Number.isFinite(dateValue.getTime()) || dateValue.toISOString().slice(0, 10) !== normDate) return null;
  if (date && normalizeDate(date) !== normDate) return null;
  if (startTime && mapStartTimeToSlot(startTime) !== slot) return null;
  return normDate + '_' + slot;
}

/**
 * Handler común para callbacks de Make/Bookeo.
 */
async function handleMakeCallback(req, res) {
  if (req.method !== "POST") {
    return res
      .status(405)
      .json({ success: false, reason: "Método no permitido" });
  }

  let body = req.body || {};
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { return res.status(400).json({ success: false, reason: 'Se requiere un callback JSON válido.' }); }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return res.status(400).json({ success: false, reason: 'Se requiere un objeto JSON.' });
  logger.info("Callback Make recibido", { body });

  // Callbacks realmente vacíos → se ignoran pero responden 200
  const hasShiftId = !!body.shiftId;
  const hasDate = !!body.date;
  const hasStartTime = !!body.startTime;

  if (!hasShiftId && !hasDate && !hasStartTime) {
    logger.warn(
      "Callback Make vacío sin shiftId/date/startTime. Se ignora pero se responde 200.",
      { body }
    );
    return res.status(200).json({
      success: true,
      ignored: true,
      reason: "Empty callback without shiftId/date/startTime",
    });
  }

  const db = getFirestore();

  try {
    const shiftId = resolveShiftIdFromBody(body);
    if (!shiftId) {
      logger.error(
        "Callback Make: no se pudo resolver shiftId (faltan date/startTime o formato desconocido)",
        { body }
      );
      return res.status(400).json({
        success: false,
        reason:
          "No se pudo resolver shiftId (faltan date/startTime o formato desconocido)",
      });
    }

    const action = responseAction(body);
    const result = await applyMakeResponse(db, shiftId, body, { action, source: 'callback' });
    await releaseLateBlockIfNeeded(db, shiftId, result);
    logger.info('Callback Make procesado', { shiftId, status: result.status, ignored: result.ignored });
    return res.json({ success: true, status: result.status, shiftId, ignored: result.ignored });

  } catch (e) {
    logger.error("Error callback Make", e);
    return res.status(500).json({ success: false, error: e.message });
  }
}

// Endpoint oficial que usa operador (URL fija en Make/Postman)
exports.saveBookeoBlockId = onRequest(
  { cors: true, region: "us-central1" },
  handleMakeCallback
);

// Endpoint alternativo (por si quieres otra URL en el futuro)
exports.receiveBlockIdFromMake = onRequest(
  { cors: true, region: "us-central1" },
  handleMakeCallback
);

// =========================================
// TRIGGER (Monitor de Cambios)
// =========================================
exports.enqueueBookeoWebhook = onDocumentUpdated(
  {
    document: "guides/{guideId}/shifts/{shiftId}",
    region: "us-central1",
  },
  async (event) => {
    const before = event.data.before.data();
    const after = event.data.after.data();
    const shiftId = event.params.shiftId;
    const [fechaRaw] = shiftId.split("_");
    const slot = after.slot;

    const relevantChange =
      before.estado !== after.estado ||
      before.eventId !== after.eventId ||
      before.slot !== after.slot;

    if (!relevantChange) return;

    const db = getFirestore();

    try {
      const guidesSnapshot = await db
        .collection("guides")
        .where("estado", "==", "activo")
        .get();
      const totalGuides = guidesSnapshot.size;
      if (totalGuides === 0) return;

      const dateForMake = fechaRaw.replace(/-/g, "/");

      // --- LÓGICA MAÑANA ---
      if (slot === "MAÑANA") {
        const resultado = await calcularDisponibilidadSlot(
          db,
          fechaRaw,
          "MAÑANA"
        );
        const stateHash = calculateStateHash({
          total: totalGuides,
          unavailable: resultado.unavailableCount,
        });

        if (
          await checkAndSetState(
            db,
            `${fechaRaw}_MAÑANA_STATE`,
            stateHash,
            resultado
          )
        ) {
          const blockDoc = await db
            .collection("bookeo_blocks")
            .doc(`${fechaRaw}_MAÑANA`)
            .get();
          const existingData = blockDoc.exists ? blockDoc.data() : {};
          const realBookeoId = storedBlockIds(existingData).join(',');
          const isBlocked =
            blockDoc.exists &&
            (existingData.status === "BLOCKED" ||
              existingData.status === "BLOCKED_PENDING_ID");

          if (resultado.debeBloquear && !isBlocked) {
            // FIX: Verificar si existe tour antes de bloquear
            const tieneTourMañana = await slotTieneTour(db, fechaRaw, "MAÑANA");
            if (!tieneTourMañana) {
              const requestGranted = await claimBlockRequest(
                db,
                `${fechaRaw}_MAÑANA`
              );
              if (!requestGranted) {
                logger.info(
                  "⏩ Bloqueo MAÑANA omitido - solicitud en curso o reciente",
                  { fecha: fechaRaw }
                );
                return;
              }
              await enqueueWebhook({
                action: "BLOQUEAR",
                shiftId: `${fechaRaw}_MAÑANA`,
                payload: {
                  date: dateForMake,
                  startTime: SLOT_TIMES["MAÑANA"],
                  accion: "bloquear",
                  shiftId: `${fechaRaw}_MAÑANA`,
                },
                emailData: null,
              });
            } else {
              logger.info("⏩ Bloqueo MAÑANA omitido - tour existente", { fecha: fechaRaw });
            }
          } else if (resultado.debeDesbloquear && isBlocked) {
            if (realBookeoId && realBookeoId !== "Accepted") {
              await enqueueWebhook({
                action: "DESBLOQUEAR",
                shiftId: `${fechaRaw}_MAÑANA`,
                payload: {
                  accion: "desbloquear",
                  blockId: realBookeoId,
                  shiftId: `${fechaRaw}_MAÑANA`,
                },
                emailData: null,
              });
              await db
                .collection("bookeo_blocks")
                .doc(`${fechaRaw}_MAÑANA_EMAIL_STATE`)
                .delete()
                .catch(() => { });
            } else {
              if (waitingForCallbackWithinThreshold(existingData)) return;
              logger.error(
                "⚠️ No se puede desbloquear MAÑANA: ID inválido o pendiente",
                { fecha: fechaRaw, id: realBookeoId }
              );
              const alertCooldownMs = 24 * 60 * 60 * 1000;
              const lastAlertSentAt = existingData.lastAlertSentAt;
              const skipAlert =
                lastAlertSentAt &&
                typeof lastAlertSentAt === "number" &&
                Date.now() - lastAlertSentAt < alertCooldownMs;

              if (!skipAlert) {
                const sent = await sendBookeoPendingIdAlert({
                  shiftId: `${fechaRaw}_MAÑANA`,
                  fecha: fechaRaw,
                  slot: "MAÑANA",
                  createdAt: existingData.createdAt || null,
                  reason:
                    "El desbloqueo del turno MAÑANA es imposible porque falta el blockId de Bookeo. " +
                    "Requiere intervenci&oacute;n manual en Bookeo v&iacute;a Make.com.",
                });
                if (sent) {
                  try {
                    await recordAlertSentIfCurrent(db, blockDoc.ref, existingData);
                  } catch (updateError) {
                    logger.warn("Error actualizando lastAlertSentAt", {
                      shiftId: `${fechaRaw}_MAÑANA`,
                      error: updateError.message,
                    });
                  }
                }
              }
            }
          } else if (resultado.debeBloquear && isBlocked) {
            // FIX: Auto-desbloquear si está bloqueado pero tiene tour existente
            const tieneTourMañana = await slotTieneTour(db, fechaRaw, "MAÑANA");
            if (tieneTourMañana && realBookeoId && realBookeoId !== "Accepted") {
              logger.info("🔓 Auto-desbloqueando MAÑANA - tour existente detectado", { fecha: fechaRaw });
              await enqueueWebhook({
                action: "DESBLOQUEAR",
                shiftId: `${fechaRaw}_MAÑANA`,
                payload: {
                  accion: "desbloquear",
                  blockId: realBookeoId,
                  shiftId: `${fechaRaw}_MAÑANA`,
                },
                emailData: null,
              });
            }
          }
        }
      }

      // --- TARDE: una petición para el bloque completo ---
      else if (TARDE_SLOTS.includes(slot)) {
        const availability = await getAfternoonGuideAvailability(db, fechaRaw);
        const turnoB = await resolveTurnoBSlot(db, fechaRaw);
        const records = await getAfternoonBlockRecords(db, fechaRaw);
        // Reutilizar el registro propio antiguo; las peticiones nuevas usan T2
        // como identidad del bloque, aunque Make bloquee otro horario real.
        const targetSlot = records[0]?.id.split('_')[1] || 'T2';
        if (records.length > 1) {
          await db.runTransaction(async transaction => {
            const ref = db.collection('bookeo_blocks').doc(`${fechaRaw}_${targetSlot}`);
            const snapshot = await transaction.get(ref);
            if (snapshot.data()?.status !== 'BLOCKED') return;
            transaction.set(ref, { status: 'BLOCK_ERROR', reviewRequired: true,
              createdAt: FieldValue.serverTimestamp(), lastAlertSentAt: FieldValue.delete(),
              warning: 'Varios registros propios de la misma tarde. Conservar todos los IDs y reconciliar antes de actuar.' }, { merge: true });
          });
          logger.warn('Bloqueos antiguos de tarde requieren reconciliación', { fecha: fechaRaw, registros: records.length });
          return;
        }
        const stateHash = calculateStateHash({ ...availability, turnoB });
        if (await checkAndSetState(db, fechaRaw + '_TARDE_STATE', stateHash, availability)) {
          if (availability.availableCount === 0) {
            await processSlotBlocking(db, fechaRaw, targetSlot, dateForMake, true);
          } else if (availability.assignedCount === 0 && !turnoB) {
            await processSlotBlocking(db, fechaRaw, targetSlot, dateForMake, false);
          } else {
            logger.info('La apertura adicional de tarde requiere decisión manual', { fecha: fechaRaw });
          }
        }
      }
    } catch (error) {
      logger.error("Error Trigger enqueueBookeoWebhook", error);
    }
  }
);

async function processSlotBlocking(db, fechaRaw, slotName, dateForMake, shouldBlock) {
  const shiftId = `${fechaRaw}_${slotName}`;
  const blockDoc = await db.collection("bookeo_blocks").doc(shiftId).get();
  const existingData = blockDoc.exists ? blockDoc.data() : {};
  const realBookeoId = storedBlockIds(existingData).join(',');

  // Estado actual
  const isBlocked =
    blockDoc.exists &&
    (existingData.status === "BLOCKED" ||
      existingData.status === "BLOCKED_PENDING_ID");

  if (shouldBlock && !isBlocked) {
    // Mañana conserva su protección. Por la tarde Make consulta las reservas
    // reales y cierra solo los horarios vacíos del bloque completo.
    const tieneTour = await slotTieneTour(db, fechaRaw, slotName);
    if (!tieneTour || TARDE_SLOTS.includes(slotName)) {
      const requestGranted = await claimBlockRequest(db, shiftId);
      if (!requestGranted) {
        logger.info("⏩ Bloqueo omitido - solicitud en curso o reciente", {
          shiftId,
        });
        return;
      }
      // BLOQUEAR
      await enqueueWebhook({
        action: "BLOQUEAR",
        shiftId: shiftId,
        payload: {
          date: dateForMake,
          startTime: SLOT_TIMES[slotName],
          accion: "bloquear",
          shiftId: shiftId,
        },
        emailData: null,
      });
    } else {
      logger.info(`⏩ Bloqueo ${slotName} omitido - tour existente`, { fecha: fechaRaw, slot: slotName });
    }
  } else if (!shouldBlock && isBlocked) {
    if (!(await canExecuteBookeoAction(db, shiftId, 'DESBLOQUEAR'))) return;
    // DESBLOQUEAR
    if (realBookeoId && realBookeoId !== "Accepted") {
      await enqueueWebhook({
        action: "DESBLOQUEAR",
        shiftId: shiftId,
        payload: {
          accion: "desbloquear",
          blockId: realBookeoId,
          shiftId: shiftId,
        },
        emailData: null,
      });
      // Limpiar estado email si existiera (aunque usamos el hash general)
      await db
        .collection("bookeo_blocks")
        .doc(`${fechaRaw}_${slotName}_EMAIL_STATE`)
        .delete()
        .catch(() => { });
    } else {
      if (waitingForCallbackWithinThreshold(existingData)) return;
      logger.error(
        `⚠️ No se puede desbloquear ${slotName}: ID inválido o pendiente`,
        { fecha: fechaRaw, id: realBookeoId }
      );
      const alertCooldownMs = 24 * 60 * 60 * 1000;
      const lastAlertSentAt = existingData.lastAlertSentAt;
      const skipAlert =
        lastAlertSentAt &&
        typeof lastAlertSentAt === "number" &&
        Date.now() - lastAlertSentAt < alertCooldownMs;

      if (!skipAlert) {
        const sent = await sendBookeoPendingIdAlert({
          shiftId,
          fecha: fechaRaw,
          slot: slotName,
          createdAt: existingData.createdAt || null,
          reason:
            `El desbloqueo del slot ${slotName} es imposible porque falta el blockId de Bookeo. ` +
            "Requiere intervención manual en Bookeo vía Make.com.",
        });
        if (sent) {
          try {
            await recordAlertSentIfCurrent(db, blockDoc.ref, existingData);
          } catch (updateError) {
            logger.warn("Error actualizando lastAlertSentAt", {
              shiftId,
              error: updateError.message,
            });
          }
        }
      }
    }

  }
}

async function claimBlockRequest(db, shiftId) {
  const ref = db.collection("bookeo_blocks").doc(shiftId);
  const now = Date.now();

  return db.runTransaction(async (t) => {
    const snap = await t.get(ref);
    if (snap.exists) {
      const data = snap.data() || {};
      const status = String(data.status || "");
      const lastRequested = data.lastBlockRequestAt?.toMillis
        ? data.lastBlockRequestAt.toMillis()
        : null;

      const recentlyRequested =
        lastRequested && now - lastRequested < BLOCK_REQUEST_TTL_SECONDS * 1000;

      if (
        (recentlyRequested && !data.operationCompleted && !['BLOCK_NOT_NEEDED', 'BLOCK_REQUEST_CANCELLED', 'UNBLOCKED'].includes(status)) ||
        REVIEW_STATUSES.includes(status) ||
        status === "BLOCK_REQUESTED" ||
        status === "BLOCKED" ||
        status === "BLOCKED_PENDING_ID" ||
        status === "UNBLOCK_PENDING_CONFIRM" ||
        storedBlockIds(data).length > 0
      ) {
        return false;
      }
    }

    t.set(
      ref,
      {
        status: 'BLOCK_REQUESTED', operationId: crypto.randomUUID(), operationAction: 'BLOQUEAR',
        operationRequestedAt: FieldValue.serverTimestamp(), createdAt: FieldValue.serverTimestamp(),
        operationCompleted: false, makeRequestSent: false, lastMakeResultTime: FieldValue.delete(),
        workerLeaseId: FieldValue.delete(), workerLeaseExpiresAt: FieldValue.delete(),
        unblockRequestIds: FieldValue.delete(), failedBlockIds: FieldValue.delete(), unknownFailures: FieldValue.delete(),
        lastCallbackOperationId: FieldValue.delete(), lastAlertSentAt: FieldValue.delete(),
        lastBlockRequestAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    return true;
  });
}

// =========================================
// HELPERS
// =========================================
function calculateStateHash(obj) {
  return crypto
    .createHash("md5")
    .update(JSON.stringify(obj))
    .digest("hex");
}

async function checkAndSetState(db, docId, hash, data) {
  return db.runTransaction(async (t) => {
    const ref = db.collection("bookeo_blocks").doc(docId);
    const doc = await t.get(ref);
    if (doc.exists && doc.data().lastHash === hash) return false;
    t.set(ref, {
      lastHash: hash,
      lastProcessed: FieldValue.serverTimestamp(),
      ...data,
    });
    return true;
  });
}

async function checkAndSetEmailState(db, docId, valueToCheck) {
  return db.runTransaction(async (transaction) => {
    const ref = db.collection("bookeo_blocks").doc(docId);
    const doc = await transaction.get(ref);
    if (doc.exists) return false;
    transaction.set(ref, {
      sentAt: FieldValue.serverTimestamp(),
      value: valueToCheck,
    });
    return true;
  });
}

function getHoursPending(createdAt) {
  if (!createdAt || typeof createdAt.toMillis !== "function") return null;
  const diffMs = Date.now() - createdAt.toMillis();
  if (diffMs <= 0) return 0;
  return Math.floor(diffMs / (1000 * 60 * 60));
}

async function sendBookeoPendingIdAlert({
  shiftId,
  fecha,
  slot,
  createdAt,
  reason,
  status = 'BLOCKED_PENDING_ID',
}) {
  const hoursPending = getHoursPending(createdAt);
  const hoursText =
    hoursPending === null
      ? "unknown"
      : `${Math.max(hoursPending, 0)} hour${hoursPending === 1 ? "" : "s"}`;

  try {
    const sent = await sendEmail({
      to: MANAGER_EMAIL,
      subject: status === 'BLOCKED_PENDING_ID' ? `⚠️ Bookeo block pending ID - ${shiftId}` : `⚠️ Bookeo review pending - ${shiftId}`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color: #dc2626;">⚠️ Bookeo review pending</h2>
          <p>${status === 'BLOCKED_PENDING_ID' ? 'Block confirmation and IDs are pending.' : 'A Bookeo operation needs review; its completion has not been confirmed.'}</p>
          <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:6px;padding:12px;">
            <strong>Shift ID:</strong> ${shiftId}<br>
            <strong>Date:</strong> ${fecha || "unknown"}<br>
            <strong>Slot:</strong> ${slot || "unknown"}<br>
            <strong>Hours pending:</strong> ${hoursText}
          </div>
          <p style="margin-top:16px;">${reason}</p>
          <p style="margin-top:16px;color:#b91c1c;font-weight:bold;">
            Action required: review the block manually in Bookeo through Make.com.
          </p>
        </div>
      `,
      });

      if (!sent) {
        logger.warn("No se pudo enviar alerta de Bookeo pendiente", {
          shiftId,
          fecha,
          slot,
          hoursPending,
        });
      }
      return Boolean(sent);
    } catch (error) {
      logger.warn("Error enviando alerta de Bookeo pendiente", {
        shiftId,
        fecha,
        slot,
        error: error.message,
      });
      return false;
    }
  }

async function resolveTurnoBSlot(db, fecha) {
  const snapshot = await db
    .collection("second_turn_alerts")
    .where("fecha", "==", fecha)
    .get();

  if (snapshot.empty) return null;

  let selectedSlot = null;
  let selectedTs = 0;

  snapshot.forEach((doc) => {
    const data = doc.data() || {};
    if (data.guideOpportunityActive === false) return;
    const slotB = data.slotB || doc.id.split("_")[1];
    if (!slotB || !TARDE_SLOTS.includes(slotB)) return;
    const ts = data.lastSentAt?.toMillis ? data.lastSentAt.toMillis() : 0;
    if (!selectedSlot || ts > selectedTs) {
      selectedSlot = slotB;
      selectedTs = ts;
    }
  });

  return selectedSlot;
}

/**
 * Verifica si algún guía tiene un tour asignado en un slot específico.
 * La asignación es operativa de la app. Make consulta las reservas reales y
 * protege los horarios con clientes al crear bloqueos selectivos.
 */
async function slotTieneTour(db, fecha, slot) {
  const guides = await db.collection("guides").where("estado", "==", "activo").get();
  if (guides.empty) return false;

  const shiftRefs = guides.docs.map(doc =>
    db.collection("guides").doc(doc.id).collection("shifts").doc(`${fecha}_${slot}`)
  );

  const shiftSnaps = await db.getAll(...shiftRefs);

  for (const shift of shiftSnaps) {
    if (shift.exists && shift.data().estado === "ASIGNADO") {
      logger.info("Tour asignado detectado en la app", { fecha, slot, shiftId: shift.id });
      return true;
    }
  }
  return false;
}

async function calcularDisponibilidadSlot(db, fecha, slot) {
  const snapshot = await db
    .collection("guides")
    .where("estado", "==", "activo")
    .get();

  if (snapshot.empty) {
    return {
      unavailableCount: 0,
      assignedCount: 0,
      availableCount: 0,
      debeBloquear: false,
      debeDesbloquear: false,
    };
  }

  const shiftRefs = snapshot.docs.map(doc =>
    db.collection("guides").doc(doc.id).collection("shifts").doc(`${fecha}_${slot}`)
  );

  const shiftSnaps = await db.getAll(...shiftRefs);
  let unavailableCount = 0;
  let assignedCount = 0;
  let availableCount = 0;

  for (const shift of shiftSnaps) {
    if (!shift.exists) {
      availableCount++;
      continue;
    }
    const estado = shift.data().estado;
    if (estado === "ASIGNADO") {
      assignedCount++;
    } else if (estado === "NO_DISPONIBLE") {
      unavailableCount++;
    } else if (estado === "LIBRE") {
      availableCount++;
    } else {
      availableCount++;
    }
  }

  const total = snapshot.size;
  const debeBloquear =
    unavailableCount === total && assignedCount === 0 && availableCount === 0;

  return {
    unavailableCount,
    assignedCount,
    availableCount,
    debeBloquear,
    debeDesbloquear: availableCount > 0 || assignedCount > 0,
  };
}

async function calcularDisponibilidadTarde(db, fecha) {
  const availability = await getAfternoonGuideAvailability(db, fecha);
  return {
    guidesDisponiblesTarde: availability.availableCount,
    guidesAsignadosTarde: availability.assignedCount,
    guidesNoDisponiblesTarde: availability.unavailableCount,
    guidesSinDatosTarde: availability.unknownCount,
    debeBloquear: availability.totalGuides > 0 && availability.availableCount === 0,
    debeDesbloquear: availability.availableCount > 0 && availability.assignedCount === 0,
  };
}

async function enqueueWebhook({ action, shiftId, payload, emailData }) {
  const db = getFirestore();
  const ref = db.collection('bookeo_blocks').doc(shiftId);
  let operationId;
  if (action === 'BLOQUEAR') {
    operationId = (await ref.get()).data()?.operationId;
    if (!operationId) throw new Error('Falta el claim de la operación Bookeo.');
  } else {
    operationId = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(ref);
      const previous = snapshot.exists ? snapshot.data() : {};
      const ids = storedBlockIds(previous);
      if (!ids.length || !['BLOCKED', 'BLOCKED_PENDING_ID'].includes(previous.status)) return null;
      const id = crypto.randomUUID();
      transaction.set(ref, { status: 'UNBLOCK_PENDING_CONFIRM', operationId: id, operationAction: action,
        unblockRequestIds: ids, operationRequestedAt: FieldValue.serverTimestamp(),
        unblockRequestedAt: FieldValue.serverTimestamp(), createdAt: FieldValue.serverTimestamp(),
        operationCompleted: false, makeRequestSent: false, lastMakeResultTime: FieldValue.delete(),
        workerLeaseId: FieldValue.delete(), workerLeaseExpiresAt: FieldValue.delete(),
        lastCallbackOperationId: FieldValue.delete(), lastAlertSentAt: FieldValue.delete() }, { merge: true });
      return id;
    });
    if (!operationId) return false;
  }
  try {
    const queue = getFunctions().taskQueue(
      "locations/us-central1/functions/bookeoWebhookWorker"
    );
    await queue.enqueue(
      { action, payload, shiftId, emailData, operationId },
      { scheduleDelaySeconds: DEBOUNCE_SECONDS }
    );
    return true;
  } catch (e) {
    await applyMakeResponse(db, shiftId, { accion: action === 'BLOQUEAR' ? 'bloquear' : 'desbloquear',
      resultado: 'error', mensaje: 'No se pudo encolar la operación Bookeo; revisar antes de reintentar.' },
      { action, source: 'worker', operationId });
    throw e;
  }
}

exports.checkPendingBookeoBlockIds = onSchedule(
  {
    schedule: "every 2 hours",
    timeZone: "Europe/Madrid",
  },
  async () => {
    const db = getFirestore();
    const thresholdMs = PENDING_BLOCK_ALERT_THRESHOLD_HOURS * 60 * 60 * 1000;
    const alertCooldownMs = 24 * 60 * 60 * 1000;

    try {
      const snapshot = await db
        .collection("bookeo_blocks")
        .where('status', 'in', REVIEW_STATUSES)
        .get();

      for (const doc of snapshot.docs) {
        const current = await doc.ref.get();
        if (!current.exists || !REVIEW_STATUSES.includes(current.data()?.status)) continue;
        const data = current.data() || {};
        const createdAt = data.createdAt || null;
        const createdAtMs =
          createdAt && typeof createdAt.toMillis === "function"
            ? createdAt.toMillis()
            : null;
        const todayMadrid = new Date().toLocaleDateString("sv-SE", {
          timeZone: "Europe/Madrid",
        });

        if (!createdAtMs || Date.now() - createdAtMs < thresholdMs) continue;

        if (data.fecha && data.fecha < todayMadrid) continue;

        if (
          data.lastAlertSentAt &&
          typeof data.lastAlertSentAt === "number" &&
          Date.now() - data.lastAlertSentAt < alertCooldownMs
        ) {
          continue;
        }

        const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
        const sent = await sendBookeoPendingIdAlert({
          shiftId: doc.id,
          fecha: data.fecha || doc.id.split("_")[0] || null,
          slot: data.slot || doc.id.split("_").slice(1).join("_") || null,
          createdAt,
          status: data.status,
          reason: escapeHtml(data.makeMessage || data.warning || 'At least two hours have passed without complete confirmation. Review Make execution and Bookeo blocks.'),
        });

        if (!sent) continue;
        try {
          await recordAlertSentIfCurrent(db, doc.ref, data);
        } catch (updateError) {
          logger.warn("Error actualizando lastAlertSentAt", {
            shiftId: doc.id,
            error: updateError.message,
          });
        }
      }
    } catch (error) {
      logger.error("Error revisando bloqueos Bookeo pendientes de ID", {
        error: error.message,
      });
    }
  }
);

exports.backfillAlertTimestamps = onCall(async (request) => {
  const role = request.auth?.token?.role || null;
  if (role !== "manager") {
    throw new HttpsError("unauthenticated", "Solo managers pueden ejecutar este backfill.");
  }

  const db = getFirestore();
  const snapshot = await db
    .collection("bookeo_blocks")
    .where("status", "==", "BLOCKED_PENDING_ID")
    .get();

  let updated = 0;
  let skipped = 0;

  for (const doc of snapshot.docs) {
    const data = doc.data() || {};
    if (data.lastAlertSentAt) {
      skipped++;
      continue;
    }

    await doc.ref.update({ lastAlertSentAt: Date.now() });
    updated++;
  }

  return { updated, skipped };
});

// index.js reexporta este módulo de forma selectiva; exponemos la nueva
// scheduled function sin ampliar el cambio a otros archivos.
if (module.parent && module.parent.exports) {
  module.parent.exports.checkPendingBookeoBlockIds =
    exports.checkPendingBookeoBlockIds;
  module.parent.exports.backfillAlertTimestamps =
    exports.backfillAlertTimestamps;
}

// Healthcheck sencillo
exports.freshStartBookeo = onRequest((req, res) =>
  res.json({ msg: "Ok" })
);

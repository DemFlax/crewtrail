const { randomUUID, createHash } = require('node:crypto');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { onDocumentCreated } = require('firebase-functions/v2/firestore');
const { getFirestore, FieldValue, Timestamp } = require('firebase-admin/firestore');
const { logger } = require('firebase-functions');
const vendorCosts = require('./vendor-costs');
const { APP_URL } = require('./shared');
const { classifyAfternoonStates } = require('./afternoon-guide-availability');

const SLOTS = ['T1', 'T2', 'T3'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const tokenHash = value => createHash('sha256').update(value).digest('hex');
const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const millis = value => value?.toMillis?.() || 0;

function createGuideAvailabilityModule(overrides = {}) {
  const deps = { onCall, HttpsError, onDocumentCreated, getFirestore, FieldValue, Timestamp,
    logger, sendEmail: vendorCosts.sendEmail,
    alertEmail: process.env.SECOND_TURN_ALERT_EMAIL || 'alerts@example.com',
    appUrl: APP_URL, now: () => Date.now(), ...overrides };

  const changeGuideAfternoonAvailability = deps.onCall({ region: 'us-central1' }, async request => {
    const role = request.auth?.token?.role;
    if (!request.auth || !['guide', 'manager'].includes(role)) {
      throw new deps.HttpsError('permission-denied', 'Debes iniciar sesión como guía o manager.');
    }
    const { fecha, estado, requestId, confirmationToken } = request.data || {};
    const guideId = role === 'manager' ? request.data?.guideId : request.auth.token.guideId;
    if (typeof guideId !== 'string' || !guideId || guideId.includes('/') || guideId.length > 128 ||
        (role === 'guide' && request.data?.guideId && request.data.guideId !== guideId)) {
      throw new deps.HttpsError('permission-denied', 'No puedes modificar la disponibilidad de otro guía.');
    }
    if (typeof fecha !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(fecha) ||
        !Number.isFinite(Date.parse(fecha)) || new Date(fecha).toISOString().slice(0, 10) !== fecha ||
        !['LIBRE', 'NO_DISPONIBLE'].includes(estado) || typeof requestId !== 'string' || !UUID.test(requestId) ||
        (confirmationToken !== undefined && (typeof confirmationToken !== 'string' || !UUID.test(confirmationToken)))) {
      throw new deps.HttpsError('invalid-argument', 'La solicitud de disponibilidad no es válida.');
    }
    const db = deps.getFirestore();
    const changeRef = db.collection('guide_availability_requests').doc(requestId);
    const nonce = randomUUID();
    const currentTime = deps.now();
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(currentTime));

    return db.runTransaction(async transaction => {
      const changeSnap = await transaction.get(changeRef);
      const previous = changeSnap.exists ? changeSnap.data() : null;
      if (previous && (previous.authUid !== request.auth.uid || previous.guideId !== guideId || previous.fecha !== fecha || previous.estado !== estado)) {
        throw new deps.HttpsError('permission-denied', 'La solicitud pertenece a otra operación.');
      }
      if (previous?.status === 'applied') return previous.result;

      // Leer todos los guías y sus tardes dentro de la transacción evita que dos
      // cierres simultáneos consideren al otro guía disponible después del cierre.
      const guides = await transaction.get(db.collection('guides').where('estado', '==', 'activo'));
      const currentGuide = guides.docs.find(guide => guide.id === guideId);
      if (!currentGuide) throw new deps.HttpsError('permission-denied', 'La cuenta del guía no está activa.');
      const refs = guides.docs.flatMap(guide => SLOTS.map(slot =>
        db.collection('guides').doc(guide.id).collection('shifts').doc(`${fecha}_${slot}`)));
      const shiftSnaps = await transaction.getAll(...refs);
      const byPath = new Map(shiftSnaps.map(snapshot => [snapshot.ref.path, snapshot]));
      const statesFor = id => SLOTS.map(slot => {
        const snap = byPath.get(`guides/${id}/shifts/${fecha}_${slot}`);
        return snap?.exists ? snap.data().estado : undefined;
      });
      const ownStates = statesFor(guideId);
      if (ownStates.includes('ASIGNADO')) throw new deps.HttpsError('failed-precondition', 'No se puede modificar: tienes un tour asignado en esta tarde.');
      if (ownStates.some(state => !['LIBRE', 'NO_DISPONIBLE'].includes(state))) {
        throw new deps.HttpsError('failed-precondition', 'Faltan datos de esta tarde. Contacta con el manager.');
      }
      const availableCount = guides.docs.filter(guide => classifyAfternoonStates(statesFor(guide.id)) === 'availableCount').length;
      const alertRefs = SLOTS.map(slot => db.collection('second_turn_alerts').doc(`${fecha}_${slot}`));
      const alertSnaps = await transaction.getAll(...alertRefs);
      const opportunities = alertSnaps.filter(snapshot => {
        if (!snapshot.exists || fecha < today) return false;
        const data = snapshot.data();
        return data.guideOpportunityActive === true && millis(data.opportunityEmailSentAt) > 0 &&
          SLOTS.includes(data.slotB) && !guides.docs.some(guide =>
            statesFor(guide.id)[SLOTS.indexOf(data.slotB)] === 'ASIGNADO');
      }).sort((a, b) => millis(b.data().opportunityEmailSentAt) - millis(a.data().opportunityEmailSentAt));
      const opportunity = opportunities[0];
      const warningRequired = estado === 'NO_DISPONIBLE' && availableCount === 1 &&
        classifyAfternoonStates(ownStates) === 'availableCount' && Boolean(opportunity);
      const proposalVersion = opportunity ? `${opportunity.id}:${millis(opportunity.data().opportunityEmailSentAt)}` : null;
      const confirmed = previous?.status === 'pending_confirmation' && confirmationToken &&
        previous.tokenHash === tokenHash(confirmationToken) && millis(previous.expiresAt) > currentTime &&
        previous.proposalVersion === proposalVersion;
      const identity = { authUid: request.auth.uid, guideId, fecha, estado };

      if (warningRequired && !confirmed) {
        transaction.set(changeRef, { ...identity, status: 'pending_confirmation', tokenHash: tokenHash(nonce),
          proposalVersion, expiresAt: deps.Timestamp.fromMillis(currentTime + 5 * 60 * 1000),
          updatedAt: deps.FieldValue.serverTimestamp() });
        return { requiresConfirmation: true, confirmationToken: nonce };
      }

      const changed = ownStates.some(state => state !== estado);
      if (changed) SLOTS.forEach(slot => transaction.update(
        byPath.get(`guides/${guideId}/shifts/${fecha}_${slot}`).ref,
        { estado, updatedAt: deps.FieldValue.serverTimestamp() }
      ));
      const result = { requiresConfirmation: false, changed, estado, managerNotified: false };
      if (changed && warningRequired && confirmed) {
        transaction.create(db.collection('guide_availability_notifications').doc(requestId), {
          status: 'pending', guideId, guideName: currentGuide.data().nombre || 'Guía', fecha,
          slotB: opportunity.data().slotB, createdAt: deps.FieldValue.serverTimestamp(), attempts: 0
        });
        result.managerNotificationQueued = true;
      }
      transaction.set(changeRef, { ...identity, status: 'applied', result,
        expiresAt: deps.Timestamp.fromMillis(currentTime + 30 * 24 * 60 * 60 * 1000),
        updatedAt: deps.FieldValue.serverTimestamp() });
      return result;
    });
  });

  const notifyGuideAvailabilityLost = deps.onDocumentCreated({
    document: 'guide_availability_notifications/{notificationId}', region: 'us-central1',
    retry: true
  }, async event => {
    const ref = event.data?.ref;
    if (!ref) return;
    const db = deps.getFirestore();
    const lease = randomUUID();
    const notification = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists || snapshot.data().status === 'sent') return null;
      const data = snapshot.data();
      if (data.status === 'sending' && millis(data.leaseUntil) > deps.now()) {
        throw new Error('Notification delivery is already in progress');
      }
      transaction.update(ref, { status: 'sending', lease,
        leaseUntil: deps.Timestamp.fromMillis(deps.now() + 2 * 60 * 1000), attempts: (data.attempts || 0) + 1 });
      return data;
    });
    if (!notification) return;
    const displayDate = notification.fecha.split('-').reverse().join('/');
    try {
      const sent = await deps.sendEmail({ to: deps.alertEmail,
        subject: `No guide available for the second slot · ${displayDate}`,
        html: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto">
          <h2>The last available guide has blocked the afternoon</h2>
          <p><strong>${escapeHtml(notification.guideName)}</strong> confirmed an afternoon block for <strong>${displayDate}</strong>, after receiving the warning about the possible tour.</p>
          <p>The proposed second slot <strong>${escapeHtml(notification.slotB)}</strong> has no available guide at the time of closure.</p>
          <p>Check whether that second slot is open in Bookeo and manage availability to prevent new bookings without affecting the existing tour.</p>
          <p><a href="${deps.appUrl}/manager-unassigned-tours.html">Review pending tours</a></p>
        </div>` });
      if (!sent) throw new Error('Demo inbox write failed');
      await ref.update({ status: 'sent', sentAt: deps.FieldValue.serverTimestamp() });
      deps.logger.info('Second-turn availability notification sent', { notificationId: event.params.notificationId });
    } catch (error) {
      await db.runTransaction(async transaction => {
        const snapshot = await transaction.get(ref);
        if (snapshot.exists && snapshot.data().lease === lease && snapshot.data().status !== 'sent') {
          transaction.update(ref, { status: 'pending', lastAttemptAt: deps.FieldValue.serverTimestamp() });
        }
      });
      throw error;
    }
  });
  return { changeGuideAfternoonAvailability, notifyGuideAvailabilityLost };
}

module.exports = { createGuideAvailabilityModule, ...createGuideAvailabilityModule() };

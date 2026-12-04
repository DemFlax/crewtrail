const { createHash, randomUUID } = require('node:crypto');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { createCallAppsScript } = require('./shared');
const { findSalaryRange } = require('./salary-range');

const SLOTS = ['MAÑANA', 'T1', 'T2', 'T3'];
const hash = value => createHash('sha256').update(value).digest('hex');
const shiftRef = (db, id, fecha, slot) => db.collection('guides').doc(id)
  .collection('shifts').doc(`${fecha}_${slot}`);
const groupRef = (db, eventId) => db.collection('tour_guide_groups').doc(hash(eventId));

function createTourGuideGroupsModule(overrides = {}) {
  const deps = { onCall, HttpsError, getFirestore, FieldValue, now: () => Date.now(),
    callAppsScript: createCallAppsScript({ requestConfig: { timeout: 15000 } }), ...overrides };
  const options = { region: 'us-central1', timeoutSeconds: 180,
    secrets: ['APPS_SCRIPT_URL', 'APPS_SCRIPT_API_KEY'] };

  function identity(request) {
    if (request.auth?.token?.role !== 'manager') {
      throw new deps.HttpsError('permission-denied', 'Solo el manager puede gestionar los guías del tour.');
    }
    const { eventId, fecha, slot } = request.data || {};
    if (typeof eventId !== 'string' || !eventId || eventId.length > 1024 || eventId.includes('/') ||
        typeof fecha !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(fecha) ||
        !Number.isFinite(Date.parse(fecha)) || new Date(fecha).toISOString().slice(0, 10) !== fecha ||
        !SLOTS.includes(slot)) {
      throw new deps.HttpsError('invalid-argument', 'El evento, la fecha o el turno no son válidos.');
    }
    return { eventId, fecha, slot };
  }

  async function loadTour(target) {
    let assigned, unassigned;
    try {
      [assigned, unassigned] = await Promise.all([
        deps.callAppsScript('getAssignedTours', { startDate: target.fecha, endDate: target.fecha }),
        deps.callAppsScript('getUnassignedTours', { startDate: target.fecha, endDate: target.fecha })
      ]);
    } catch {
      throw new deps.HttpsError('unavailable', 'No se pudo comprobar el evento en Calendar. Inténtalo de nuevo.');
    }
    const matches = [...(assigned.assignments || []), ...(unassigned.tours || [])]
      .filter(tour => tour.eventId === target.eventId);
    const tour = matches[0];
    if (!tour || tour.status === 'cancelled') {
      throw new deps.HttpsError('not-found', 'El evento ya no existe o está cancelado.');
    }
    if (tour.fecha !== target.fecha || tour.slot !== target.slot) {
      throw new deps.HttpsError('failed-precondition', 'La fecha o la hora del evento han cambiado. Recarga los tours.');
    }
    return { ...tour, totalPax: Number(tour.totalPax ?? tour.pax) || 0,
      invitedEmails: matches.map(item => item.guideEmail).filter(Boolean) };
  }

  async function readState(db, transaction, target, tour) {
    const guidesSnap = await transaction.get(db.collection('guides'));
    const guides = guidesSnap.docs.slice().sort((a, b) => a.id.localeCompare(b.id));
    const slots = target.slot === 'MAÑANA' ? ['MAÑANA'] : ['T1', 'T2', 'T3'];
    const refs = guides.flatMap(guide => slots.map(slot => shiftRef(db, guide.id, target.fecha, slot)));
    const snaps = refs.length ? await transaction.getAll(...refs) : [];
    const byPath = new Map(snaps.map(snap => [snap.ref.path, snap]));
    const groupSnap = await transaction.get(groupRef(db, target.eventId));
    const group = groupSnap.exists ? groupSnap.data() : {};
    const salarySnap = await transaction.get(db.collection('config').doc('salary_table'));
    const salaryRanges = salarySnap.exists && Array.isArray(salarySnap.data().ranges) ? salarySnap.data().ranges : [];
    const rows = guides.map(guide => {
      const profile = guide.data();
      const snap = byPath.get(shiftRef(db, guide.id, target.fecha, target.slot).path);
      const shift = snap?.exists ? snap.data() : {};
      const assigned = shift.estado === 'ASIGNADO' && shift.eventId === target.eventId;
      const busyElsewhere = slots.some(slot => {
        const other = byPath.get(shiftRef(db, guide.id, target.fecha, slot).path);
        return other?.exists && other.data().estado === 'ASIGNADO' &&
          (slot !== target.slot || other.data().eventId !== target.eventId);
      });
      const available = profile.estado === 'activo' && !busyElsewhere &&
        (assigned || slots.every(slot => {
          const other = byPath.get(shiftRef(db, guide.id, target.fecha, slot).path);
          return other?.exists && other.data().estado === 'LIBRE';
        }));
      const invited = tour.invitedEmails.includes(profile.email);
      return { guideId: guide.id, name: profile.nombre || 'Guía', email: profile.email || '',
        active: profile.estado === 'activo', assigned, invited, available,
        selected: assigned || (invited && !(group.calendarPending || []).some(action => action.email === profile.email && action.action === 'remove')),
        pax: assigned ? shift.groupPax ?? null : null,
        reason: available ? '' : busyElsewhere ? 'busy' : profile.estado !== 'activo' ? 'inactive' : 'unavailable' };
    });
    const revision = hash(JSON.stringify([group.revision || 0, tour.totalPax,
      rows.map(row => [row.guideId, row.email, row.active, row.assigned, row.invited, row.available, row.pax]),
      snaps.map(snap => [snap.ref.path, snap.exists ? snap.data().estado : null,
        snap.exists ? snap.data().eventId || null : null]) ]));
    return { rows, snaps, group, revision, salaryRanges };
  }

  const getTourGuideGroup = deps.onCall(options, async request => {
    const target = identity(request);
    const tour = await loadTour(target);
    const db = deps.getFirestore();
    const state = await db.runTransaction(tx => readState(db, tx, target, tour));
    return { ...target, tourName: tour.tourName, totalPax: tour.totalPax,
      revision: state.revision, guides: state.rows,
      calendarPending: (state.group.calendarPending || []).length,
      syncing: (state.group.leaseUntil || 0) > deps.now() };
  });

  // Calendar no participa en la transacción Firestore. Conservar las acciones
  // pendientes permite reintentar sin perder asignaciones ni repetir salarios.
  async function syncCalendar(db, ref, lease) {
    const deadline = deps.now() + 140000;
    while (deps.now() < deadline) {
      const snap = await ref.get();
      const group = snap.data();
      if (!group || group.lease !== lease) return { calendarPending: true };
      const action = group.calendarPending?.[0];
      if (!action) break;
      try {
        const result = await deps.callAppsScript(
          action.action === 'add' ? 'addGuideToEvent' : 'removeGuideFromEvent',
          { eventId: group.eventId, guideEmail: action.email });
        if (!result?.success) break;
      } catch { break; }
      await db.runTransaction(async tx => {
        const current = await tx.get(ref);
        if (current.data()?.lease === lease) {
          tx.update(ref, { calendarPending: current.data().calendarPending.slice(1) });
        }
      });
    }
    return db.runTransaction(async tx => {
      const current = await tx.get(ref);
      if (current.data()?.lease !== lease) return { calendarPending: true };
      const pending = current.data().calendarPending || [];
      tx.update(ref, { lease: deps.FieldValue.delete(), leaseUntil: deps.FieldValue.delete(),
        updatedAt: deps.FieldValue.serverTimestamp() });
      return { calendarPending: pending.length > 0 };
    });
  }

  const saveTourGuideGroup = deps.onCall(options, async request => {
    const target = identity(request);
    const { assignments, revision } = request.data || {};
    if (!Array.isArray(assignments) || assignments.length > 20 || typeof revision !== 'string' ||
        assignments.some(item => !item || typeof item.guideId !== 'string' || !item.guideId ||
          item.guideId.length > 128 || item.guideId.includes('/') || !Number.isInteger(item.pax) || item.pax < 1 || item.pax > 99) ||
        new Set(assignments.map(item => item.guideId)).size !== assignments.length) {
      throw new deps.HttpsError('invalid-argument', 'Selecciona guías distintos y pax enteros entre 1 y 99.');
    }
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid',
      year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(deps.now()));
    if (target.fecha < today) throw new deps.HttpsError('failed-precondition', 'No se pueden reasignar tours de días anteriores.');
    const tour = await loadTour(target);
    if (assignments.length && (!Number.isInteger(tour.totalPax) || tour.totalPax < 1 ||
        assignments.reduce((sum, item) => sum + item.pax, 0) !== tour.totalPax)) {
      throw new deps.HttpsError('invalid-argument', 'Los pax de los subgrupos deben sumar el total del evento en Calendar.');
    }
    const db = deps.getFirestore();
    const ref = groupRef(db, target.eventId);
    const lease = randomUUID();
    await db.runTransaction(async tx => {
      const state = await readState(db, tx, target, tour);
      if ((state.group.leaseUntil || 0) > deps.now()) {
        throw new deps.HttpsError('aborted', 'Se está sincronizando este tour. Espera y recarga el reparto.');
      }
      if (revision !== state.revision) {
        throw new deps.HttpsError('aborted', 'La disponibilidad o el reparto han cambiado. Recarga antes de guardar.');
      }
      const selected = new Map(assignments.map(item => [item.guideId, item.pax]));
      for (const item of assignments) {
        const row = state.rows.find(guide => guide.guideId === item.guideId);
        if (!row?.available || !row.email) {
          throw new deps.HttpsError('failed-precondition', `${row?.name || 'El guía'} no está disponible para este tour.`);
        }
        const salaryRange = findSalaryRange(state.salaryRanges, item.pax);
        if (!salaryRange || !Number.isFinite(salaryRange.pagoNeto)) {
          throw new deps.HttpsError('failed-precondition', 'Falta una tarifa salarial para este reparto (el salario está limitado a 12 pax). Revisa la tabla salarial.');
        }
      }
      // Conservar también el bloqueo habitual ante otro evento en el mismo T.
      if (assignments.length && state.snaps.some(snap => snap.exists &&
          snap.data().slot === target.slot && snap.data().estado === 'ASIGNADO' && snap.data().eventId !== target.eventId)) {
        throw new deps.HttpsError('failed-precondition', 'Ya hay otro evento asignado en este turno.');
      }
      const costs = await tx.get(db.collection('vendor_costs').where('shiftId', '==', `${target.fecha}_${target.slot}`));
      for (const costSnap of costs.docs) {
        const cost = costSnap.data();
        if (state.rows.some(row => row.guideId === cost.guideId && row.assigned) || selected.has(cost.guideId)) {
          if (selected.get(cost.guideId) !== cost.numPax) {
            throw new deps.HttpsError('failed-precondition', 'Hay gastos registrados: conserva ese guía y sus pax o revisa primero sus gastos.');
          }
        }
      }
      const offers = await tx.get(db.collection('trade_offers').where('status', '==', 'OPEN'));
      if (offers.docs.some(snap => snap.data().offerEventId === target.eventId)) {
        throw new deps.HttpsError('failed-precondition', 'Cancela primero las ofertas de intercambio abiertas de este evento.');
      }
      for (const row of state.rows) {
        const pax = selected.get(row.guideId);
        const targetRef = shiftRef(db, row.guideId, target.fecha, target.slot);
        if (pax !== undefined) {
          tx.update(targetRef, { estado: 'ASIGNADO', eventId: target.eventId,
            tourName: tour.tourName || 'Tour', startTime: tour.startTime,
            groupTour: true, groupPax: pax, groupTotalPax: tour.totalPax,
            updatedAt: deps.FieldValue.serverTimestamp() });
        } else if (row.assigned) {
          tx.update(targetRef, { estado: 'LIBRE', eventId: deps.FieldValue.delete(),
            tourName: deps.FieldValue.delete(), startTime: deps.FieldValue.delete(),
            groupTour: deps.FieldValue.delete(), groupPax: deps.FieldValue.delete(),
            groupTotalPax: deps.FieldValue.delete(), updatedAt: deps.FieldValue.serverTimestamp() });
        }
      }
      const desiredEmails = new Set(state.rows.filter(row => selected.has(row.guideId)).map(row => row.email));
      const knownEmails = new Set([
        ...state.rows.filter(row => row.assigned || row.invited).map(row => row.email),
        ...(state.group.roster || []).map(row => row.email),
        ...(state.group.calendarPending || []).map(action => action.email), ...desiredEmails
      ].filter(Boolean));
      const calendarPending = [...knownEmails].map(email => ({ email,
        action: desiredEmails.has(email) ? 'add' : 'remove' }));
      tx.set(ref, { ...target, totalPax: tour.totalPax, revision: (state.group.revision || 0) + 1,
        roster: assignments.map(item => ({ guideId: item.guideId, pax: item.pax,
          email: state.rows.find(row => row.guideId === item.guideId).email })),
        calendarPending, lease, leaseUntil: deps.now() + 300000,
        updatedAt: deps.FieldValue.serverTimestamp(), updatedBy: request.auth.uid });
    });
    return { saved: true, ...await syncCalendar(db, ref, lease) };
  });

  const retryTourGuideGroupCalendar = deps.onCall(options, async request => {
    const target = identity(request);
    await loadTour(target);
    const db = deps.getFirestore();
    const ref = groupRef(db, target.eventId);
    const lease = randomUUID();
    await db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists || snap.data().fecha !== target.fecha || snap.data().slot !== target.slot) {
        throw new deps.HttpsError('not-found', 'No hay un reparto guardado para este evento.');
      }
      if ((snap.data().leaseUntil || 0) > deps.now()) {
        throw new deps.HttpsError('aborted', 'Este tour ya se está sincronizando.');
      }
      tx.update(ref, { lease, leaseUntil: deps.now() + 300000 });
    });
    return syncCalendar(db, ref, lease);
  });
  return { getTourGuideGroup, saveTourGuideGroup, retryTourGuideGroupCalendar };
}

module.exports = { createTourGuideGroupsModule, ...createTourGuideGroupsModule() };

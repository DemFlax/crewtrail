const { createTourGuideGroupsModule } = require('../src/tour-guide-groups');
const { HttpsError } = require('firebase-functions/v2/https');
const { createHash } = require('node:crypto');

const target = { eventId: 'big-tour', fecha: '2026-11-12', slot: 'T1' };
const groupPath = `tour_guide_groups/${createHash('sha256').update(target.eventId).digest('hex')}`;
const DELETE = Symbol('delete');
function memoryDb() {
  const store = new Map();
  const snapshot = ref => ({ ref, id: ref.path.split('/').pop(), exists: store.has(ref.path),
    data: () => store.get(ref.path) });
  const query = (path, filters = []) => ({ path, filters,
    doc: id => ref(`${path}/${id}`),
    where: (field, op, value) => query(path, [...filters, [field, op, value]]),
    get: async () => readQuery(path, filters) });
  const ref = path => ({ path, collection: name => query(`${path}/${name}`),
    get: async () => snapshot(ref(path)) });
  function readQuery(path, filters) {
    const docs = [...store].filter(([key, data]) => key.startsWith(`${path}/`) &&
      key.slice(path.length + 1).indexOf('/') === -1 && filters.every(([field, , value]) => data[field] === value))
      .map(([key]) => snapshot(ref(key)));
    return { docs, size: docs.length, empty: !docs.length };
  }
  const db = { collection: path => query(path), runTransaction: async handler => {
    const writes = [];
    const tx = { get: async item => item.filters ? readQuery(item.path, item.filters) : snapshot(item),
      getAll: async (...refs) => refs.map(snapshot),
      update: (ref, value) => writes.push([ref, value, true]),
      set: (ref, value) => writes.push([ref, value, false]) };
    const result = await handler(tx);
    for (const [ref, value, merge] of writes) {
      const next = merge ? { ...store.get(ref.path) } : {};
      for (const [key, field] of Object.entries(value)) {
        if (field === DELETE) delete next[key]; else next[key] = field;
      }
      store.set(ref.path, next);
    }
    return result;
  } };
  return { db, store };
}

function setup() {
  const { db, store } = memoryDb();
  store.set('config/salary_table', { ranges: [{ minPax: 1, maxPax: 99, pagoNeto: 50 }] });
  for (const id of ['g1', 'g2', 'g3', 'g4']) {
    store.set(`guides/${id}`, { nombre: id, email: `${id}@example.com`, estado: 'activo' });
    for (const slot of ['T1', 'T2', 'T3']) {
      store.set(`guides/${id}/shifts/${target.fecha}_${slot}`, { fecha: target.fecha, slot, estado: 'LIBRE' });
    }
  }
  const invited = new Set();
  const calls = [];
  let failCalendar = false;
  const tour = { ...target, tourName: 'Grupo grande [53]', startTime: '17:15', totalPax: 53 };
  const callAppsScript = vi.fn(async (endpoint, payload) => {
    calls.push({ endpoint, payload });
    if (endpoint === 'getAssignedTours') return { assignments: [...invited].map(guideEmail => ({ ...tour, guideEmail })) };
    if (endpoint === 'getUnassignedTours') return { tours: invited.size ? [] : [tour] };
    if (failCalendar) throw new Error('Calendar unavailable');
    if (endpoint === 'addGuideToEvent') invited.add(payload.guideEmail);
    if (endpoint === 'removeGuideFromEvent') invited.delete(payload.guideEmail);
    return { success: true };
  });
  const api = createTourGuideGroupsModule({ onCall: (_options, handler) => handler,
    getFirestore: () => db, HttpsError, callAppsScript,
    FieldValue: { delete: () => DELETE, serverTimestamp: () => 'timestamp' },
    now: () => Date.parse('2026-10-06T10:00:00Z') });
  const request = data => ({ auth: { uid: 'manager', token: { role: 'manager' } }, data: { ...target, ...data } });
  const state = () => api.getTourGuideGroup(request());
  const save = async assignments => api.saveTourGuideGroup(request({ assignments, revision: (await state()).revision }));
  return { api, store, request, state, save, calls, invited, tour, fail: value => { failCalendar = value; } };
}

describe('tour guide groups', () => {
  test('solo manager y validación estricta de IDs y fechas, sin llamadas externas', async () => {
    const ctx = setup();
    await expect(ctx.api.getTourGuideGroup({ auth: { token: { role: 'guide' } }, data: target })).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(ctx.api.getTourGuideGroup(ctx.request({ fecha: '2026-02-30' }))).rejects.toMatchObject({ code: 'invalid-argument' });
    await expect(ctx.api.saveTourGuideGroup(ctx.request({ assignments: [{ guideId: '../g', pax: 53 }], revision: '' }))).rejects.toMatchObject({ code: 'invalid-argument' });
    expect(ctx.calls).toHaveLength(0);
  });
  test('asigna 53 pax a tres guías, con el mismo evento y turnos independientes', async () => {
    const ctx = setup();
    await expect(ctx.save([{ guideId: 'g1', pax: 18 }, { guideId: 'g2', pax: 18 }, { guideId: 'g3', pax: 17 }]))
      .resolves.toEqual({ saved: true, calendarPending: false });
    expect(ctx.invited.size).toBe(3);
    expect(ctx.store.get(`guides/g1/shifts/${target.fecha}_T1`)).toMatchObject({ estado: 'ASIGNADO', eventId: target.eventId, groupPax: 18, groupTotalPax: 53 });
    expect(ctx.store.get(`guides/g1/shifts/${target.fecha}_T2`).estado).toBe('LIBRE');
    expect(ctx.store.get(groupPath).roster).toHaveLength(3);
  });
  test('permite pasar de tres a cuatro y retirar un guía sin afectar a los demás', async () => {
    const ctx = setup();
    await ctx.save([{ guideId: 'g1', pax: 18 }, { guideId: 'g2', pax: 18 }, { guideId: 'g3', pax: 17 }]);
    await ctx.save([{ guideId: 'g1', pax: 14 }, { guideId: 'g2', pax: 13 }, { guideId: 'g3', pax: 13 }, { guideId: 'g4', pax: 13 }]);
    expect(ctx.invited.size).toBe(4);
    await ctx.save([{ guideId: 'g1', pax: 18 }, { guideId: 'g2', pax: 18 }, { guideId: 'g4', pax: 17 }]);
    expect(ctx.store.get(`guides/g3/shifts/${target.fecha}_T1`)).toMatchObject({ estado: 'LIBRE' });
    expect(ctx.store.get(`guides/g3/shifts/${target.fecha}_T1`).groupPax).toBeUndefined();
    expect(ctx.invited.has('g3@example.com')).toBe(false);
  });
  test.each(['NO_DISPONIBLE', 'ASIGNADO'])('rechaza guía con otro slot de tarde %s sin guardar parcialmente', async estado => {
    const ctx = setup();
    Object.assign(ctx.store.get(`guides/g2/shifts/${target.fecha}_T2`), { estado, eventId: 'other-tour' });
    await expect(ctx.save([{ guideId: 'g1', pax: 27 }, { guideId: 'g2', pax: 26 }])).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(ctx.store.get(`guides/g1/shifts/${target.fecha}_T1`).estado).toBe('LIBRE');
  });
  test('rechaza totales incorrectos y guías duplicados', async () => {
    const ctx = setup();
    await expect(ctx.save([{ guideId: 'g1', pax: 53 }, { guideId: 'g2', pax: 53 }])).rejects.toMatchObject({ code: 'invalid-argument' });
    await expect(ctx.save([{ guideId: 'g1', pax: 27 }, { guideId: 'g1', pax: 26 }])).rejects.toMatchObject({ code: 'invalid-argument' });
    expect(ctx.invited.size).toBe(0);
  });
  test('rechaza subgrupos sin tarifa salarial para evitar informes con salario cero', async () => {
    const ctx = setup();
    ctx.store.set('config/salary_table', { ranges: [{ minPax: 1, maxPax: 11, pagoNeto: 50 }] });
    await expect(ctx.save([{ guideId: 'g1', pax: 27 }, { guideId: 'g2', pax: 26 }])).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(ctx.invited.size).toBe(0);
  });
  test('admite subgrupos mayores de 12 con una tabla cuyo máximo es 12', async () => {
    const ctx = setup();
    ctx.store.set('config/salary_table', { ranges: [{ minPax: 1, maxPax: 12, pagoNeto: 50 }] });
    await expect(ctx.save([{ guideId: 'g1', pax: 18 }, { guideId: 'g2', pax: 18 }, { guideId: 'g3', pax: 17 }]))
      .resolves.toEqual({ saved: true, calendarPending: false });
    expect(ctx.store.get(`guides/g1/shifts/${target.fecha}_T1`).groupPax).toBe(18);
  });
  test('otra asignación en el mismo T conserva el bloqueo habitual', async () => {
    const ctx = setup();
    Object.assign(ctx.store.get(`guides/g4/shifts/${target.fecha}_T1`), { estado: 'ASIGNADO', eventId: 'other-tour' });
    await expect(ctx.save([{ guideId: 'g1', pax: 27 }, { guideId: 'g2', pax: 26 }])).rejects.toMatchObject({ code: 'failed-precondition' });
  });
  test('una disponibilidad cambiada invalida un formulario antiguo', async () => {
    const ctx = setup();
    const initial = await ctx.state();
    ctx.store.get(`guides/g4/shifts/${target.fecha}_T2`).estado = 'NO_DISPONIBLE';
    await expect(ctx.api.saveTourGuideGroup(ctx.request({ assignments: [{ guideId: 'g1', pax: 53 }], revision: initial.revision })))
      .rejects.toMatchObject({ code: 'aborted' });
  });
  test('conserva la asignación si Calendar falla y permite reintento durable', async () => {
    const ctx = setup();
    ctx.fail(true);
    await expect(ctx.save([{ guideId: 'g1', pax: 27 }, { guideId: 'g2', pax: 26 }])).resolves.toEqual({ saved: true, calendarPending: true });
    expect(ctx.store.get(`guides/g1/shifts/${target.fecha}_T1`).estado).toBe('ASIGNADO');
    expect((await ctx.state()).calendarPending).toBe(2);
    ctx.fail(false);
    await expect(ctx.api.retryTourGuideGroupCalendar(ctx.request())).resolves.toEqual({ calendarPending: false });
    expect(ctx.invited.size).toBe(2);
  });
  test('una retirada fallida no vuelve a seleccionar al guía retirado y se puede reintentar', async () => {
    const ctx = setup();
    await ctx.save([{ guideId: 'g1', pax: 27 }, { guideId: 'g2', pax: 26 }]);
    ctx.fail(true);
    await ctx.save([]);
    const state = await ctx.state();
    expect(state.guides.find(guide => guide.guideId === 'g1')).toMatchObject({ assigned: false, selected: false, invited: true });
    ctx.fail(false);
    await ctx.api.retryTourGuideGroupCalendar(ctx.request());
    expect(ctx.invited.size).toBe(0);
  });
  test('no modifica pax ni retira un guía con gastos registrados', async () => {
    const ctx = setup();
    await ctx.save([{ guideId: 'g1', pax: 27 }, { guideId: 'g2', pax: 26 }]);
    ctx.store.set('vendor_costs/cost', { shiftId: `${target.fecha}_T1`, guideId: 'g1', numPax: 27 });
    await expect(ctx.save([{ guideId: 'g1', pax: 26 }, { guideId: 'g2', pax: 27 }])).rejects.toMatchObject({ code: 'failed-precondition' });
    await expect(ctx.save([])).rejects.toMatchObject({ code: 'failed-precondition' });
  });
  test('no convierte tours con intercambios abiertos', async () => {
    const ctx = setup();
    ctx.store.set('trade_offers/open', { status: 'OPEN', offerEventId: target.eventId });
    await expect(ctx.save([{ guideId: 'g1', pax: 53 }])).rejects.toMatchObject({ code: 'failed-precondition' });
  });
  test('comprueba identidad real del evento y rechaza cancelados o movidos', async () => {
    const ctx = setup();
    ctx.tour.slot = 'T2';
    await expect(ctx.state()).rejects.toMatchObject({ code: 'failed-precondition' });
    ctx.tour.slot = 'T1'; ctx.tour.status = 'cancelled';
    await expect(ctx.state()).rejects.toMatchObject({ code: 'not-found' });
  });
});

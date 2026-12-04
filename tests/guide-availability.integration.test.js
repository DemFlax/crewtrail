/** @jest-environment node */
const { randomUUID } = require('node:crypto');
const { initializeApp, deleteApp } = require('../functions/node_modules/firebase-admin/lib/app');
const { getFirestore, Timestamp, FieldValue } = require('../functions/node_modules/firebase-admin/lib/firestore');
const { createGuideAvailabilityModule } = require('../functions/src/guide-availability');

// Este proyecto solo existe en el emulador; ninguna prueba usa Firestore real.
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8082';
const FECHA = '2026-10-10';
const collections = ['guides', 'second_turn_alerts', 'guide_availability_requests', 'guide_availability_notifications'];
let app, db, api, sendEmail, moduleDeps;
function request(id = 'guide-1', estado = 'NO_DISPONIBLE', requestId = randomUUID(), confirmationToken) {
  return { auth: { uid: `${id}-auth`, token: { role: 'guide', guideId: id } },
    data: { guideId: id, fecha: FECHA, estado, requestId, ...(confirmationToken ? { confirmationToken } : {}) } };
}
async function guide(id, states = ['LIBRE', 'LIBRE', 'LIBRE'], activo = true) {
  await db.doc(`guides/${id}`).set({ nombre: 'Guía de prueba', estado: activo ? 'activo' : 'inactivo' });
  await Promise.all(['T1', 'T2', 'T3'].map((slot, index) => states[index] === undefined ? Promise.resolve() :
    db.doc(`guides/${id}/shifts/${FECHA}_${slot}`).set({ fecha: FECHA, slot, estado: states[index] })));
}
async function opportunity(extra = {}) {
  await db.doc(`second_turn_alerts/${FECHA}_T2`).set({ fecha: FECHA, slotA: 'T1', slotB: 'T2',
    guideOpportunityActive: true, opportunityEmailSentAt: Timestamp.fromMillis(1000), ...extra });
}
async function states(id) {
  const snapshots = await db.getAll(...['T1', 'T2', 'T3'].map(slot => db.doc(`guides/${id}/shifts/${FECHA}_${slot}`)));
  return snapshots.map(snapshot => snapshot.data().estado);
}

beforeAll(() => {
  app = initializeApp({ projectId: 'demo-availability-warning' }, 'guide-availability-tests');
  db = getFirestore(app);
});
afterAll(async () => { await db.terminate(); await deleteApp(app); });
beforeEach(async () => {
  await Promise.all(collections.map(name => db.recursiveDelete(db.collection(name))));
  sendEmail = jest.fn(async () => true);
  moduleDeps = { onCall: (_, handler) => handler, onDocumentCreated: (_, handler) => handler,
    getFirestore: () => db, FieldValue, Timestamp, sendEmail, brevoKey: { value: () => 'test' },
    now: () => Date.UTC(2026, 9, 7, 12), appUrl: 'https://app.example.test',
    logger: { info: jest.fn() } };
  api = createGuideAvailabilityModule({ ...moduleDeps, alertEmail: 'second-turn@example.com' });
});

test('last free guide gets a warning without changing availability; confirmation closes all three shifts', async () => {
  await guide('guide-1'); await guide('assigned', ['ASIGNADO', 'LIBRE', 'LIBRE']); await opportunity();
  const operation = request();
  const warning = await api.changeGuideAfternoonAvailability(operation);
  expect(warning.requiresConfirmation).toBe(true);
  expect(await states('guide-1')).toEqual(['LIBRE', 'LIBRE', 'LIBRE']);
  expect((await db.collection('guide_availability_notifications').get()).size).toBe(0);
  operation.data.confirmationToken = warning.confirmationToken;
  const result = await api.changeGuideAfternoonAvailability(operation);
  expect(result.managerNotificationQueued).toBe(true);
  expect(await states('guide-1')).toEqual(['NO_DISPONIBLE', 'NO_DISPONIBLE', 'NO_DISPONIBLE']);
  await api.changeGuideAfternoonAvailability(operation);
  expect((await db.collection('guide_availability_notifications').get()).size).toBe(1);
});

test('multiple free guides close normally, but the last one is warned', async () => {
  await guide('guide-1'); await guide('guide-2'); await opportunity();
  expect((await api.changeGuideAfternoonAvailability(request('guide-1'))).requiresConfirmation).toBe(false);
  expect((await api.changeGuideAfternoonAvailability(request('guide-2'))).requiresConfirmation).toBe(true);
  expect((await db.collection('guide_availability_notifications').get()).size).toBe(0);
});

test('two simultaneous closures leave one guide free awaiting confirmation', async () => {
  await guide('guide-1'); await guide('guide-2'); await opportunity();
  const results = await Promise.all([api.changeGuideAfternoonAvailability(request('guide-1')),
    api.changeGuideAfternoonAvailability(request('guide-2'))]);
  expect(results.filter(result => result.requiresConfirmation)).toHaveLength(1);
  expect(results.filter(result => result.changed)).toHaveLength(1);
  expect([await states('guide-1'), await states('guide-2')].filter(values => values.every(value => value === 'LIBRE'))).toHaveLength(1);
});

test.each([{ guideOpportunityActive: false }, { opportunityEmailSentAt: null }, { fecha: FECHA, emailStatus: 'failed', guideOpportunityActive: false }])
('does not warn without a successfully sent active proposal (%j)', async extra => {
  await guide('guide-1'); await opportunity(extra);
  expect((await api.changeGuideAfternoonAvailability(request())).requiresConfirmation).toBe(false);
});

test('ordinary dates without a proposal and reopening an afternoon require no warning', async () => {
  await guide('guide-1');
  expect((await api.changeGuideAfternoonAvailability(request())).requiresConfirmation).toBe(false);
  expect((await api.changeGuideAfternoonAvailability(request('guide-1', 'LIBRE'))).requiresConfirmation).toBe(false);
  expect(await states('guide-1')).toEqual(['LIBRE', 'LIBRE', 'LIBRE']);
});

test('inactive and incomplete guides do not count as another available guide', async () => {
  await guide('guide-1'); await guide('inactive', ['LIBRE', 'LIBRE', 'LIBRE'], false);
  await guide('incomplete', ['LIBRE', undefined, 'LIBRE']); await opportunity();
  expect((await api.changeGuideAfternoonAvailability(request())).requiresConfirmation).toBe(true);
});

test('an already assigned second tour retires the warning', async () => {
  await guide('guide-1'); await guide('assigned', ['LIBRE', 'ASIGNADO', 'LIBRE']); await opportunity();
  expect((await api.changeGuideAfternoonAvailability(request())).requiresConfirmation).toBe(false);
});

test('assignment arriving while the dialog is open prevents confirmation from closing the guide', async () => {
  await guide('guide-1'); await opportunity();
  const operation = request();
  const warning = await api.changeGuideAfternoonAvailability(operation);
  await db.doc(`guides/guide-1/shifts/${FECHA}_T2`).update({ estado: 'ASIGNADO' });
  operation.data.confirmationToken = warning.confirmationToken;
  await expect(api.changeGuideAfternoonAvailability(operation)).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(await states('guide-1')).toEqual(['LIBRE', 'ASIGNADO', 'LIBRE']);
});

test('a forged confirmation cannot bypass the warning', async () => {
  await guide('guide-1'); await opportunity();
  const operation = request(); operation.data.confirmationToken = randomUUID();
  expect((await api.changeGuideAfternoonAvailability(operation)).requiresConfirmation).toBe(true);
  expect(await states('guide-1')).toEqual(['LIBRE', 'LIBRE', 'LIBRE']);
});

test('a changed proposal requires renewed confirmation', async () => {
  await guide('guide-1'); await opportunity();
  const operation = request(); const first = await api.changeGuideAfternoonAvailability(operation);
  await opportunity({ opportunityEmailSentAt: Timestamp.fromMillis(2000) });
  operation.data.confirmationToken = first.confirmationToken;
  const second = await api.changeGuideAfternoonAvailability(operation);
  expect(second.requiresConfirmation).toBe(true);
  expect(second.confirmationToken).not.toBe(first.confirmationToken);
});

test('replaying an applied request after reopening does not close the afternoon again', async () => {
  await guide('guide-1'); const operation = request();
  await api.changeGuideAfternoonAvailability(operation);
  await api.changeGuideAfternoonAvailability(request('guide-1', 'LIBRE'));
  await api.changeGuideAfternoonAvailability(operation);
  expect(await states('guide-1')).toEqual(['LIBRE', 'LIBRE', 'LIBRE']);
});

test('requires authentication, own guide identity and valid dates', async () => {
  await guide('guide-1');
  await expect(api.changeGuideAfternoonAvailability({ data: request().data })).rejects.toMatchObject({ code: 'permission-denied' });
  const foreign = request(); foreign.data.guideId = 'other';
  await expect(api.changeGuideAfternoonAvailability(foreign)).rejects.toMatchObject({ code: 'permission-denied' });
  const invalid = request(); invalid.data.fecha = '2026-02-30';
  await expect(api.changeGuideAfternoonAvailability(invalid)).rejects.toMatchObject({ code: 'invalid-argument' });
});

test('the manager can use the same protected flow when viewing a guide', async () => {
  await guide('guide-1'); await opportunity();
  const operation = request(); operation.auth = { uid: 'manager-auth', token: { role: 'manager' } };
  expect((await api.changeGuideAfternoonAvailability(operation)).requiresConfirmation).toBe(true);
});

async function confirmedClosure() {
  await guide('guide-1'); await opportunity();
  const operation = request(); const warning = await api.changeGuideAfternoonAvailability(operation);
  operation.data.confirmationToken = warning.confirmationToken;
  await api.changeGuideAfternoonAvailability(operation);
  const ref = db.doc(`guide_availability_notifications/${operation.data.requestId}`);
  return { data: { ref }, params: { notificationId: operation.data.requestId } };
}

test('confirmed closure sends one email to the second-turn recipient and duplicate events are ignored', async () => {
  const event = await confirmedClosure();
  await api.notifyGuideAvailabilityLost(event); await api.notifyGuideAvailabilityLost(event);
  expect(sendEmail).toHaveBeenCalledTimes(1);
  expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'second-turn@example.com' }));
  expect((await event.data.ref.get()).data().status).toBe('sent');
});

test.each([
  ['planner@example.com', 'planner@example.com'],
  [undefined, 'alerts@example.com']
])('uses the second-turn route %s instead of the Madrid manager route', async (configuredEmail, expectedEmail) => {
  const previousAlert = process.env.SECOND_TURN_ALERT_EMAIL;
  const previousManager = process.env.MANAGER_EMAIL;
  try {
    if (configuredEmail === undefined) delete process.env.SECOND_TURN_ALERT_EMAIL;
    else process.env.SECOND_TURN_ALERT_EMAIL = configuredEmail;
    process.env.MANAGER_EMAIL = 'manager@example.com';
    api = createGuideAvailabilityModule(moduleDeps);
    const event = await confirmedClosure();
    await api.notifyGuideAvailabilityLost(event);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: expectedEmail }));
    expect((await event.data.ref.get()).data().status).toBe('sent');
  } finally {
    if (previousAlert === undefined) delete process.env.SECOND_TURN_ALERT_EMAIL;
    else process.env.SECOND_TURN_ALERT_EMAIL = previousAlert;
    if (previousManager === undefined) delete process.env.MANAGER_EMAIL;
    else process.env.MANAGER_EMAIL = previousManager;
  }
});

test('failed notification remains queued and a retry can send it', async () => {
  const event = await confirmedClosure(); sendEmail.mockResolvedValueOnce(false);
  await expect(api.notifyGuideAvailabilityLost(event)).rejects.toThrow('Demo inbox write');
  expect((await event.data.ref.get()).data().status).toBe('pending');
  await api.notifyGuideAvailabilityLost(event);
  expect((await event.data.ref.get()).data()).toMatchObject({ status: 'sent', attempts: 2 });
});

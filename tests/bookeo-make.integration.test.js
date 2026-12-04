/** @jest-environment node */
const { initializeApp, deleteApp } = require('../functions/node_modules/firebase-admin/lib/app');
const { getFirestore, FieldValue } = require('../functions/node_modules/firebase-admin/lib/firestore');
const path = require('node:path');

// Únicamente Firestore local; HTTP, Cloud Tasks y emails quedan sustituidos.
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8082';
const FECHA = new Date(Date.now() + 2 * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const SHIFT = `${FECHA}_T2`;
const post = jest.fn(), enqueue = jest.fn(), sendEmail = jest.fn();
let db, app, api;

function loadBookeo() {
  const handler = (options, callback) => callback || options;
  const mockAdapter = (name, factory) => jest.doMock(require.resolve(name, {
    paths: [path.resolve(__dirname, '../functions/src')]
  }), factory);
  // Cargar el código real mediante Jest mantiene el mismo realm de Promise
  // que el SDK. Solo se sustituyen adaptadores externos, nunca transacciones.
  jest.doMock('../functions/src/vendor-costs', () => ({ sendEmail, brevoKey: { value: () => 'synthetic-key' } }));
  mockAdapter('axios', () => ({ post }));
  mockAdapter('firebase-functions/v2/tasks', () => ({ onTaskDispatched: handler }));
  mockAdapter('firebase-functions/v2/firestore', () => ({ onDocumentUpdated: handler }));
  mockAdapter('firebase-functions/v2/https', () => ({ onRequest: handler, onCall: handler, HttpsError: Error }));
  mockAdapter('firebase-functions/v2/scheduler', () => ({ onSchedule: handler }));
  mockAdapter('firebase-functions/v2', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
  mockAdapter('firebase-functions/params', () => ({ defineSecret: () => ({ value: () => 'synthetic-key' }) }));
  mockAdapter('firebase-admin/firestore', () => ({ getFirestore: () => db, FieldValue }));
  mockAdapter('firebase-admin/functions', () => ({ getFunctions: () => ({ taskQueue: () => ({ enqueue }) }) }));
  return require('../functions/src/bookeo-rate-limiting');
}

function response() { return { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() }; }
async function guide(estado) {
  await db.doc('guides/synthetic-guide').set({ estado: 'activo' });
  await Promise.all(['T1', 'T2', 'T3'].map(slot => db.doc(`guides/synthetic-guide/shifts/${FECHA}_${slot}`).set({ estado, slot, fecha: FECHA })));
}
function shiftChange(estado) { return { params: { guideId: 'synthetic-guide', shiftId: SHIFT }, data: {
  before: { data: () => ({ slot: 'T2', estado: estado === 'LIBRE' ? 'NO_DISPONIBLE' : 'LIBRE' }) },
  after: { data: () => ({ slot: 'T2', estado }) }
} }; }
beforeAll(() => {
  app = initializeApp({ projectId: 'demo-bookeo-make-contract' }, 'bookeo-local-tests');
  db = getFirestore(app);
  api = loadBookeo();
  if (api.enqueueBookeoWebhook.__endpoint || api.bookeoWebhookWorker.__endpoint) throw new Error('Los adaptadores externos no están aislados.');
});
beforeEach(async () => {
  await Promise.all(['guides', 'bookeo_blocks', 'webhookLogs', 'second_turn_alerts'].map(name => db.recursiveDelete(db.collection(name))));
  post.mockReset(); enqueue.mockReset(); sendEmail.mockReset();
  enqueue.mockResolvedValue(undefined); sendEmail.mockResolvedValue(true);
});
afterAll(async () => { await db.terminate(); await deleteApp(app); });

test('real transactions coalesce concurrent guide events into one claimed block operation', async () => {
  await guide('NO_DISPONIBLE');
  await Promise.all(Array.from({ length: 6 }, () => api.enqueueBookeoWebhook(shiftChange('NO_DISPONIBLE'))));
  expect(enqueue).toHaveBeenCalledTimes(1);
  expect((await db.doc(`bookeo_blocks/${SHIFT}`).get()).data()).toMatchObject({ status: 'BLOCK_REQUESTED', operationAction: 'BLOQUEAR' });
}, 30000);

test('the worker cannot overwrite a final callback stored in real Firestore', async () => {
  await guide('NO_DISPONIBLE');
  await api.enqueueBookeoWebhook(shiftChange('NO_DISPONIBLE'));
  const operationId = (await db.doc(`bookeo_blocks/${SHIFT}`).get()).data().operationId;
  post.mockImplementation(async () => {
    await api.saveBookeoBlockId({ method: 'POST', body: { accion: 'bloquear', resultado: 'ya_cerrado', shiftId: SHIFT } }, response());
    return { status: 200, data: 'Accepted' };
  });
  await api.bookeoWebhookWorker({ data: { action: 'BLOQUEAR', shiftId: SHIFT, operationId,
    payload: { accion: 'bloquear', date: FECHA.replace(/-/g, '/'), startTime: '18:15', shiftId: SHIFT } } });
  const stored = (await db.doc(`bookeo_blocks/${SHIFT}`).get()).data();
  expect(stored).toMatchObject({ status: 'BLOCK_NOT_NEEDED', bookeoIds: [], bookeoId: null, operationCompleted: true });
  expect(stored.warning).toBeUndefined();
  expect(stored.workerLeaseId).toBeUndefined();
});

test('concurrent unlock evaluations enqueue one request containing all IDs', async () => {
  await guide('LIBRE');
  await db.doc(`bookeo_blocks/${SHIFT}`).set({ status: 'BLOCKED', bookeoId: 'id1,id2', bookeoIds: ['id1', 'id2'] });
  await Promise.all(Array.from({ length: 6 }, () => api.enqueueBookeoWebhook(shiftChange('LIBRE'))));
  expect(enqueue).toHaveBeenCalledTimes(1);
  expect(enqueue.mock.calls[0][0].payload.blockId).toBe('id1,id2');
  expect((await db.doc(`bookeo_blocks/${SHIFT}`).get()).data().status).toBe('UNBLOCK_PENDING_CONFIRM');
}, 30000);

test('a partial result with unknown failure structure retains unresolved IDs in real Firestore', async () => {
  await db.doc(`bookeo_blocks/${SHIFT}`).set({ status: 'UNBLOCK_PENDING_CONFIRM', bookeoId: 'id1,id2', operationAction: 'DESBLOQUEAR' });
  await api.receiveBlockIdFromMake({ method: 'POST', body: { accion: 'desbloquear', resultado: 'parcial', desbloqueo: 'success',
    shiftId: SHIFT, blockIds: ['id1', 'id2'], desbloqueados: ['id1'], fallidos: [{ detail: 'synthetic failure' }] } }, response());
  expect((await db.doc(`bookeo_blocks/${SHIFT}`).get()).data()).toMatchObject({ status: 'UNBLOCK_PARTIAL', bookeoIds: ['id2'], bookeoId: 'id2', reviewRequired: true });
  expect(post).not.toHaveBeenCalled();
  expect(enqueue).not.toHaveBeenCalled();
});

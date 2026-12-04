const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

function loadBookeoHelpers(db, queue = { enqueue: async () => {} }) {
  const filename = path.resolve(__dirname, '../src/bookeo-rate-limiting.js');
  const source = `${fs.readFileSync(filename, 'utf8')}\nmodule.exports.__characterization = { SLOT_TIMES, checkAndSetState, claimBlockRequest, enqueueBookeoWebhook: exports.enqueueBookeoWebhook };`;
  const testModule = new Module(filename, module);
  const baseRequire = Module.createRequire(filename);
  testModule.filename = filename;
  testModule.paths = Module._nodeModulePaths(path.dirname(filename));
  testModule.require = (request) => {
    if (request === 'firebase-admin/firestore') return {
      getFirestore: () => db,
      FieldValue: { serverTimestamp: () => 'timestamp', delete: () => 'deleted' }
    };
    if (request === 'firebase-admin/functions') return { getFunctions: () => ({ taskQueue: () => queue }) };
    if (request === 'firebase-functions/v2/tasks') return { onTaskDispatched: (_options, handler) => handler };
    if (request === 'firebase-functions/v2/firestore') return { onDocumentUpdated: (_options, handler) => handler };
    if (request === 'firebase-functions/v2/https') return { onRequest: (_options, handler) => handler, onCall: (_options, handler) => handler, HttpsError: Error };
    if (request === 'firebase-functions/v2/scheduler') return { onSchedule: (_options, handler) => handler };
    if (request === 'firebase-functions/v2') return { logger: { info() {}, warn() {}, error() {} } };
    if (request === 'firebase-functions/params') return { defineSecret: () => ({ value: () => '' }) };
    if (request === './vendor-costs') return { sendEmail: async () => true };
    if (request === './afternoon-guide-availability') return { getAfternoonGuideAvailability: async () => ({}) };
    if (request === './bookeo-make-results') return { storedBlockIds: () => [], responseAction: () => '', parseMakeResult: () => ({}), makeResultUpdate: () => ({}), REVIEW_STATUSES: [] };
    if (request === './shared') return { sanitizeSecret: value => value };
    return baseRequire(request);
  };
  testModule._compile(source, filename);
  return testModule.exports.__characterization;
}

describe('booking constants and state deduplication', () => {
  it('keeps the four Madrid tour times', () => {
    const helper = loadBookeoHelpers({});
    expect(helper.SLOT_TIMES).toEqual({ MAÑANA: '12:00', T1: '17:15', T2: '18:15', T3: '19:15' });
  });

  it('preserves the valid shift states set defined in backend availability', () => {
    const availabilityFile = path.resolve(__dirname, '../src/afternoon-guide-availability.js');
    const content = fs.readFileSync(availabilityFile, 'utf8');
    const match = content.match(/const VALID_STATES = new Set\((\[[^\]]+\])\);/);
    expect(match).toBeTruthy();
    const validStates = JSON.parse(match[1].replace(/'/g, '"'));
    expect(validStates.sort()).toEqual(['ASIGNADO', 'LIBRE', 'NO_DISPONIBLE']);

    const { classifyAfternoonStates } = require('../src/afternoon-guide-availability');
    expect(classifyAfternoonStates(['LIBRE', 'LIBRE', 'LIBRE'])).toBe('availableCount');
    expect(classifyAfternoonStates(['ASIGNADO', 'LIBRE', 'LIBRE'])).toBe('assignedCount');
    expect(classifyAfternoonStates(['NO_DISPONIBLE', 'NO_DISPONIBLE', 'NO_DISPONIBLE'])).toBe('unavailableCount');
    expect(classifyAfternoonStates(['OTRO', 'LIBRE', 'LIBRE'])).toBe('unknownCount');

    const shiftsFile = path.resolve(__dirname, '../src/shifts.js');
    const shiftsContent = fs.readFileSync(shiftsFile, 'utf8');
    expect(shiftsContent).toContain("defaultEstado = 'LIBRE'");
    expect(shiftsContent).toContain("v === 'NO_DISPONIBLE' ? 'NO_DISPONIBLE' : 'LIBRE'");
    expect(shiftsContent).toContain("estado: 'LIBRE'");
  });

  it('claims a repeated state hash only once', async () => {
    const rows = new Map();
    const db = {
      collection: () => ({ doc: id => ({ id }) }),
      runTransaction: handler => handler({
        get: async ref => ({ exists: rows.has(ref.id), data: () => rows.get(ref.id) }),
        set: (ref, value) => rows.set(ref.id, value)
      })
    };
    const { checkAndSetState } = loadBookeoHelpers(db);
    expect(await checkAndSetState(db, 'invented-state', 'same-booking', { processed: true })).toBe(true);
    expect(await checkAndSetState(db, 'invented-state', 'same-booking', { processed: true })).toBe(false);
    expect(rows.size).toBe(1);
  });

  it('claims the same booking block request only once', async () => {
    const rows = new Map();
    const db = {
      collection: () => ({ doc: id => ({ id }) }),
      runTransaction: handler => handler({
        get: async ref => ({ exists: rows.has(ref.id), data: () => rows.get(ref.id) }),
        set: (ref, value) => rows.set(ref.id, { ...rows.get(ref.id), ...value })
      })
    };
    const { claimBlockRequest } = loadBookeoHelpers(db);
    expect(await claimBlockRequest(db, 'invented-booking')).toBe(true);
    expect(await claimBlockRequest(db, 'invented-booking')).toBe(false);
    expect(rows.get('invented-booking')).toMatchObject({ status: 'BLOCK_REQUESTED' });
  });

  it('enqueues one operation when the same shift update is delivered twice', async () => {
    const rows = new Map();
    const enqueued = [];
    const db = {
      collection(name) {
        return {
          where() { return this; },
          async get() { return { size: 1, empty: false, docs: [{ id: 'guide-one' }] }; },
          doc(id) { return {
            id, path: `${name}/${id}`,
            collection: child => db.collection(child),
            async get() { return { exists: rows.has(id), data: () => rows.get(id) }; }
          }; }
        };
      },
      getAll: async () => [{ exists: true, data: () => ({ estado: 'NO_DISPONIBLE' }) }],
      runTransaction: handler => handler({
        get: async ref => ({ exists: rows.has(ref.id), data: () => rows.get(ref.id) }),
        set: (ref, value) => rows.set(ref.id, { ...rows.get(ref.id), ...value })
      })
    };
    const queue = { enqueue: async value => enqueued.push(value) };
    const { enqueueBookeoWebhook } = loadBookeoHelpers(db, queue);
    const event = { params: { shiftId: '2026-10-12_MAÑANA' }, data: {
      before: { data: () => ({ estado: 'LIBRE' }) },
      after: { data: () => ({ estado: 'NO_DISPONIBLE', slot: 'MAÑANA' }) }
    } };
    await enqueueBookeoWebhook(event);
    await enqueueBookeoWebhook(event);
    expect(enqueued).toHaveLength(1);
    expect(enqueued[0]).toMatchObject({ shiftId: '2026-10-12_MAÑANA', action: 'BLOQUEAR' });
  });
});

const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

describe('second turn alert claim characterization', () => {
  it('allows one in-flight claim for the same date and suggested slot', async () => {
    const rows = new Map();
    const db = {
      collection: name => ({ doc: id => ({ id, path: `${name}/${id}` }), where() { return this; }, get: async () => ({ docs: [], empty: true }) }),
      runTransaction: handler => handler({
        get: async ref => ({ exists: rows.has(ref.path), data: () => rows.get(ref.path) }),
        set: (ref, value, options) => rows.set(ref.path, options?.merge ? { ...rows.get(ref.path), ...value } : value)
      })
    };
    const filename = path.resolve(__dirname, '../src/second-turn-alerts.js');
    const source = `${fs.readFileSync(filename, 'utf8')}\nmodule.exports.__claim = claimSecondTurnAlert;`;
    const testModule = new Module(filename, module);
    const baseRequire = Module.createRequire(filename);
    testModule.filename = filename;
    testModule.paths = Module._nodeModulePaths(path.dirname(filename));
    testModule.require = request => {
      if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: { serverTimestamp: () => ({ toMillis: () => Date.now() }) } };
      if (request === 'firebase-functions/v2/scheduler') return { onSchedule: (_options, handler) => handler };
      if (request === 'firebase-functions') return { logger: { info() {}, warn() {}, error() {} } };
      if (request === 'firebase-functions/params') return { defineSecret: () => ({ value: () => '' }) };
      if (request === './vendor-costs') return { brevoKey: {}, sendEmail: async () => true };
      if (request === './afternoon-guide-availability') return { getAfternoonGuideAvailability: async () => ({ availableCount: 1 }) };
      if (request === './second-turn-alerts-logic') return baseRequire(request);
      return baseRequire(request);
    };
    testModule._compile(source, filename);
    const claim = testModule.exports.__claim;
    const first = await claim(db, '2026-11-11', 'T1', 'T2', 9, true);
    const duplicate = await claim(db, '2026-11-11', 'T1', 'T2', 9, true);
    expect(first).toEqual(expect.any(String));
    expect(duplicate).toBeNull();
    expect(rows.get('second_turn_alerts/2026-11-11_T2')).toMatchObject({
      fecha: '2026-11-11', slotA: 'T1', slotB: 'T2', pax: 9, hasAvailableGuides: true, emailStatus: 'sending'
    });
  });
});

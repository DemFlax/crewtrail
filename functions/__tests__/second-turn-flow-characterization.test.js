const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

function buildFlow({ assigned = [], unassigned = [], availableCount = 1, prior = {} } = {}) {
  const rows = new Map(Object.entries(prior));
  const emails = [];
  const requests = [];
  const db = {
    collection(name) {
      return {
        doc(id) { return { path: `${name}/${id}` }; },
        where() { return this; },
        async get() { return { docs: [...rows.entries()].filter(([key]) => key.startsWith(`${name}/`)).map(([path, value]) => ({
          ref: { path }, data: () => value
        })) }; }
      };
    },
    runTransaction: async action => action({
      get: async ref => ({ exists: rows.has(ref.path), data: () => rows.get(ref.path) }),
      set: (ref, data, options) => rows.set(ref.path, options?.merge ? { ...rows.get(ref.path), ...data } : data)
    })
  };
  const filename = path.resolve(__dirname, '../src/second-turn-alerts.js');
  const loaded = new Module(filename, module);
  const original = Module.createRequire(filename);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  loaded.require = name => {
    if (name === 'firebase-functions/v2/scheduler') return { onSchedule: (_config, handler) => handler };
    if (name === 'firebase-functions') return { logger: { info() {}, error() {}, warn() {} } };
    if (name === 'firebase-functions/params') return { defineSecret: () => ({ value: () => 'https://example.com/script' }) };
    if (name === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: { serverTimestamp: () => ({ toMillis: () => Date.now() }) } };
    if (name === './vendor-costs') return { brevoKey: {}, sendEmail: async message => { emails.push(message); return true; } };
    if (name === './afternoon-guide-availability') return { getAfternoonGuideAvailability: async () => ({ availableCount }) };
    return original(name);
  };
  loaded._compile(fs.readFileSync(filename, 'utf8'), filename);
  const fetchBefore = global.fetch;
  global.fetch = async url => { requests.push(String(url)); return { ok: true, json: async () => String(url).includes('getAssignedTours')
    ? { assignments: assigned } : { tours: unassigned } }; };
  return { check: loaded.exports.checkSecondTurnAlerts, rows, emails, requests, restore: () => { global.fetch = fetchBefore; } };
}

const tour = (pax = 8) => ({ fecha: '2026-11-20', slot: 'T1', numPax: pax });

it('sends once for 8 or more people within the 45 day window and marks delivery sent', async () => {
  const flow = buildFlow({ unassigned: [tour(8)] });
  try {
    await flow.check();
    await flow.check();
    expect(flow.emails).toHaveLength(1);
    expect(flow.rows.get('second_turn_alerts/2026-11-20_T2')).toMatchObject({
      fecha: '2026-11-20', pax: 8, emailStatus: 'sent', guideOpportunityActive: true
    });
    const today = new Date();
    const end = new Date(today);
    end.setDate(today.getDate() + 45);
    for (const request of flow.requests) {
      const query = new URL(request).searchParams;
      expect(query.get('startDate')).toBe(today.toISOString().split('T')[0]);
      expect(query.get('endDate')).toBe(end.toISOString().split('T')[0]);
    }
  } finally { flow.restore(); }
});

it.each([
  { unassigned: [tour(7)], availableCount: 1 },
  { unassigned: [tour(8)], availableCount: 0 }
])('does not send when the threshold, availability or date window is unmet', async options => {
  const flow = buildFlow(options);
  try { await flow.check(); expect(flow.emails).toHaveLength(0); }
  finally { flow.restore(); }
});

it.each([
  { assigned: [{ fecha: '2026-11-20', slot: 'T2' }], unassigned: [tour(8)] },
  { unassigned: [tour(7)] }
])('expires a previously sent opportunity when assigned or below threshold', async scenario => {
  const key = 'second_turn_alerts/2026-11-20_T2';
  const prior = { [key]: { fecha: '2026-11-20', slotA: 'T1', slotB: 'T2',
    guideOpportunityActive: true, opportunityEmailSentAt: { toMillis: () => 123 },
    emailStatus: 'sent', lastHash: 'T1|T2|8|true' } };
  const flow = buildFlow({ ...scenario, prior });
  try {
    await flow.check();
    expect(flow.rows.get(key).guideOpportunityActive).toBe(false);
    expect(flow.emails).toHaveLength(0);
  } finally { flow.restore(); }
});

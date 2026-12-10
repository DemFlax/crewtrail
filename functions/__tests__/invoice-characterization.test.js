const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

function loadInvoices(db, sentEmails) {
  const filename = path.resolve(__dirname, '../src/guide-invoices.js');
  const testModule = new Module(filename, module);
  const baseRequire = Module.createRequire(filename);
  let schedule;
  testModule.filename = filename;
  testModule.paths = Module._nodeModulePaths(path.dirname(filename));
  testModule.require = (request) => {
    if (request === 'firebase-admin/firestore') return {
      getFirestore: () => db,
      FieldValue: { serverTimestamp: () => 'timestamp' }
    };
    if (request === 'firebase-functions/v2/https') return {
      onCall: (_options, handler) => handler,
      HttpsError: Error
    };
    if (request === 'firebase-functions/v2/scheduler') return { onSchedule: (options, handler) => { schedule = options; return handler; } };
    if (request === 'firebase-functions') return { logger: { info() {}, warn() {}, error() {} } };
    if (request === 'firebase-functions/params') return { defineSecret: () => ({ value: () => '' }) };
    if (request === './shared') return { APP_URL: '', MANAGER_EMAIL: '' };
    if (request === './vendor-costs') return {
      sendEmail: async (message) => sentEmails.push(message),
      getEmailTemplate: (html) => html,
      calculateSalary: async (pax) => pax * 10
    };
    if (request === './push-notifications') return { sendPushToGuide: async () => {} };
    return baseRequire(request);
  };
  testModule._compile(fs.readFileSync(filename, 'utf8'), filename);
  const generate = testModule.exports.__private.generateGuideInvoicesForMonth;
  generate.schedule = schedule;
  generate.scheduled = testModule.exports.generateGuideInvoices;
  return generate;
}

function query(rows) {
  const filters = [];
  const result = {
    where(field, op, value) { filters.push([field, op, value]); return result; },
    async get() {
      const docs = rows.filter(row => filters.every(([key, op, value]) =>
        op === '==' ? row[key] === value : op === '>=' ? row[key] >= value : row[key] <= value
      )).map(row => ({ id: row.id, data: () => row }));
      return { docs, empty: docs.length === 0, size: docs.length };
    }
  };
  return result;
}

describe('monthly invoice characterization', () => {
  it('groups costs by guide and month, totals salaries, and ignores repeated shift costs', async () => {
    const saved = new Map();
    const guides = [
      { id: 'guide-one', estado: 'activo', nombre: 'Ariadna Sol', email: 'ariadna@example.com' },
      { id: 'guide-two', estado: 'activo', nombre: 'Bruno Mar', email: 'bruno@example.com' }
    ];
    const costs = [
      { id: 'cost-a', guideId: 'guide-one', fecha: '2026-10-02', shiftId: 'shift-a', slot: 'T1', numPax: 3 },
      { id: 'cost-a-duplicate', guideId: 'guide-one', fecha: '2026-10-02', shiftId: 'shift-a', slot: 'T1', numPax: 3 },
      { id: 'cost-b', guideId: 'guide-one', fecha: '2026-10-03', shiftId: 'shift-b', slot: 'T2', numPax: 2 },
      { id: 'cost-c', guideId: 'guide-two', fecha: '2026-10-04', shiftId: 'shift-c', slot: 'T3', numPax: 1 }
    ];
    const db = { collection(name) {
      if (name === 'guides') return query(guides);
      if (name === 'vendor_costs') return query(costs);
      if (name === 'guide_invoices') return { doc(id) { return {
        async get() { return { exists: saved.has(id) }; },
        async create(value) {
          if (saved.has(id)) throw Object.assign(new Error('6 ALREADY_EXISTS'), { code: 6 });
          saved.set(id, value);
        },
        async set(value) { saved.set(id, value); }
      }; } };
      throw new Error(`Unexpected collection ${name}`);
    } };
    const emails = [];
    const generate = loadInvoices(db, emails);
    expect(generate.schedule).toMatchObject({ schedule: '1 0 1 * *', timeZone: 'UTC' });
    expect(generate.scheduled).toEqual(expect.any(Function));
    const result = await generate(new Date('2026-10-01T00:00:00Z'), { notifyManager: false });
    expect(result).toMatchObject({ invoiceMonth: '2026-10', generated: 2, errors: [] });
    expect(saved.get('REPORT_guide-one_2026-10')).toMatchObject({
      guideId: 'guide-one', month: '2026-10', totalSalary: 50,
      tours: [{ shiftId: 'shift-a', salario: 30 }, { shiftId: 'shift-b', salario: 20 }]
    });
    expect(saved.get('REPORT_guide-two_2026-10')).toMatchObject({ guideId: 'guide-two', totalSalary: 10 });
    expect(emails).toHaveLength(0);
  });
});

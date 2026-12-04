const fs = require('fs');
const path = require('path');
const Module = require('module');

const adminMock = require('../__mocks__/firebase-admin');
const functionsMock = require('../__mocks__/firebase-functions');
const axiosMock = require('../__mocks__/axios');
const { findSalaryRange } = require('../src/salary-range');

function loadCommonJsModule(moduleRelativePath, { appendCode = '', overrides = {} } = {}) {
  const filename = path.resolve(__dirname, moduleRelativePath);
  const source = fs.readFileSync(filename, 'utf8') + (appendCode ? `\n${appendCode}\n` : '');
  const testModule = new Module(filename, module);
  const baseRequire = Module.createRequire(filename);

  testModule.filename = filename;
  testModule.paths = Module._nodeModulePaths(path.dirname(filename));
  testModule.require = (request) => {
    if (Object.prototype.hasOwnProperty.call(overrides, request)) {
      return overrides[request];
    }
    return baseRequire(request);
  };

  testModule._compile(source, filename);
  return testModule.exports;
}

function wrapHandler(configOrHandler, maybeHandler) {
  return typeof configOrHandler === 'function' ? configOrHandler : maybeHandler;
}

function createSnapshot({ id, data, exists = true, ref = null }) {
  return {
    id,
    exists,
    ref,
    data: () => data
  };
}

function matchesFilters(doc, filters) {
  return filters.every(({ field, op, value }) => {
    const current = doc[field];
    if (op === '==') return current === value;
    if (op === '>=') return current >= value;
    if (op === '<=') return current <= value;
    return true;
  });
}

function createQuery(docs) {
  const filters = [];

  const query = {
    where(field, op, value) {
      filters.push({ field, op, value });
      return query;
    },
    async get() {
      const filtered = docs.filter((doc) => matchesFilters(doc, filters));
      const snapshots = filtered.map((doc) =>
        createSnapshot({
          id: doc.id,
          data: doc
        })
      );
      return {
        empty: snapshots.length === 0,
        size: snapshots.length,
        docs: snapshots,
        forEach: (callback) => snapshots.forEach(callback)
      };
    }
  };

  return query;
}

function createInvoicesDb({
  guides = [],
  vendorCosts = [],
  salaryRanges = [],
  existingInvoices = {}
} = {}) {
  const savedInvoices = new Map(Object.entries(existingInvoices));
  const setCalls = [];

  const db = {
    collection: vi.fn((name) => {
      if (name === 'guides') {
        return createQuery(guides);
      }

      if (name === 'vendor_costs') {
        return createQuery(vendorCosts);
      }

      if (name === 'config') {
        return {
          doc: vi.fn((id) => ({
            get: vi.fn(async () =>
              createSnapshot({
                id,
                exists: id === 'salary_table',
                data: {
                  ranges: salaryRanges
                }
              })
            )
          }))
        };
      }

      if (name === 'guide_invoices') {
        return {
          doc: vi.fn((invoiceId) => ({
            get: vi.fn(async () =>
              createSnapshot({
                id: invoiceId,
                exists: savedInvoices.has(invoiceId),
                data: savedInvoices.get(invoiceId) || {}
              })
            ),
            set: vi.fn(async (data) => {
              savedInvoices.set(invoiceId, data);
              setCalls.push({ invoiceId, data });
            })
          }))
        };
      }

      throw new Error(`Unexpected collection requested in test: ${name}`);
    })
  };

  return { db, savedInvoices, setCalls };
}

const invoiceVendorCostsStub = {
  sendEmail: vi.fn(async () => true),
  getEmailTemplate: (html) => html,
  calculateSalary: vi.fn(async (numPax) => {
    const db = adminMock.getFirestore();
    const tableSnap = await db.collection('config').doc('salary_table').get();
    const table = tableSnap.data();
    const range = findSalaryRange(table.ranges, numPax);

    if (!range) {
      throw new Error(`No salary range found for ${numPax} pax`);
    }

    return range.pagoNeto;
  })
};

const guideInvoicesModule = loadCommonJsModule('../src/guide-invoices.js', {
  overrides: {
    axios: axiosMock,
    './vendor-costs': invoiceVendorCostsStub,
    'firebase-functions': {
      logger: functionsMock.logger
    },
    'firebase-functions/v2/https': {
      onCall: functionsMock.onCall,
      onRequest: functionsMock.onRequest,
      HttpsError: functionsMock.HttpsError
    },
    'firebase-functions/v2/scheduler': {
      onSchedule: functionsMock.onSchedule
    },
    'firebase-functions/params': {
      defineSecret: () => ({
        value: () => 'test-secret'
      })
    },
    'firebase-admin/firestore': {
      getFirestore: adminMock.getFirestore,
      FieldValue: adminMock.FieldValue
    }
  }
});

const generateGuideInvoicesForMonth = guideInvoicesModule.__private.generateGuideInvoicesForMonth;

describe('generateGuideInvoicesForMonth', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    adminMock.resetFirebaseAdminMock();
    functionsMock.logger.info.mockClear();
    functionsMock.logger.warn.mockClear();
    functionsMock.logger.error.mockClear();
    invoiceVendorCostsStub.sendEmail.mockClear();
    invoiceVendorCostsStub.calculateSalary.mockClear();
    axiosMock.post.mockImplementation(async () => ({
      data: {},
      status: 200,
      statusText: 'OK'
    }));
  });

  it('generates invoices for a month with two distinct shifts and calculates totalSalary from salary_table', async () => {
    const { db, savedInvoices, setCalls } = createInvoicesDb({
      guides: [
        { id: 'guide-1', estado: 'activo', nombre: 'Ana', email: 'ana@example.com' }
      ],
      vendorCosts: [
        { id: 'cost-1', guideId: 'guide-1', shiftId: '2026-02-03_T1', fecha: '2026-02-03', slot: 'T1', tourDescription: 'Tour 1', numPax: 5 },
        { id: 'cost-2', guideId: 'guide-1', shiftId: '2026-02-08_T2', fecha: '2026-02-08', slot: 'T2', tourDescription: 'Tour 2', numPax: 12 }
      ],
      salaryRanges: [
        { minPax: 0, maxPax: 10, pagoNeto: 50 },
        { minPax: 11, maxPax: 20, pagoNeto: 70 }
      ]
    });
    adminMock.getFirestore.mockImplementation(() => db);

    const result = await generateGuideInvoicesForMonth(new Date(Date.UTC(2026, 1, 1)), {
      notifyManager: false
    });

    const invoice = savedInvoices.get('REPORT_guide-1_2026-02');
    expect(result).toMatchObject({
      invoiceMonth: '2026-02',
      generated: 1,
      errors: [],
      generatedGuides: [{ name: 'Ana', email: 'ana@example.com' }]
    });
    expect(setCalls).toHaveLength(1);
    expect(invoice).toMatchObject({
      guideId: 'guide-1',
      guideName: 'Ana',
      guideEmail: 'ana@example.com',
      month: '2026-02',
      totalSalary: 120,
      status: 'MANAGER_REVIEW',
      editedByManager: false
    });
    expect(invoice.tours).toHaveLength(2);
    expect(invoice.tours.map((tour) => tour.salario)).toEqual([50, 70]);
  });

  it('un grupo de 53 pax con tres guías genera un tour y un salario por subgrupo', async () => {
    const ids = ['guide-1', 'guide-2', 'guide-3'];
    const { db, savedInvoices } = createInvoicesDb({
      guides: ids.map(id => ({ id, estado: 'activo', nombre: id, email: `${id}@example.test` })),
      vendorCosts: ids.map((guideId, index) => ({ id: `cost-${index}`, guideId,
        shiftId: '2026-11-12_T1', fecha: '2026-11-12', slot: 'T1',
        tourDescription: 'Grupo grande [53]', numPax: [18, 18, 17][index] })),
      salaryRanges: [{ minPax: 1, maxPax: 12, pagoNeto: 70 }]
    });
    adminMock.getFirestore.mockImplementation(() => db);
    const result = await generateGuideInvoicesForMonth(new Date(Date.UTC(2026, 10, 1)), { notifyManager: false });
    expect(result.generated).toBe(3);
    ids.forEach((id, index) => {
      const invoice = savedInvoices.get(`REPORT_${id}_2026-11`);
      expect(invoice.tours).toHaveLength(1);
      expect(invoice.tours[0]).toMatchObject({ numPax: [18, 18, 17][index], salario: 70 });
      expect(invoice.totalSalary).toBe(70);
    });
    expect(invoiceVendorCostsStub.calculateSalary.mock.calls.map(([pax]) => pax)).toEqual([18, 18, 17]);
  });

  it('deduplicates vendor_costs by shiftId and counts the shift only once', async () => {
    const { db, savedInvoices } = createInvoicesDb({
      guides: [
        { id: 'guide-1', estado: 'activo', nombre: 'Ana', email: 'ana@example.com' }
      ],
      vendorCosts: [
        { id: 'cost-1', guideId: 'guide-1', shiftId: '2026-02-03_T1', fecha: '2026-02-03', slot: 'T1', tourDescription: 'Tour 1', numPax: 5 },
        { id: 'cost-2', guideId: 'guide-1', shiftId: '2026-02-03_T1', fecha: '2026-02-03', slot: 'T1', tourDescription: 'Duplicado', numPax: 5 }
      ],
      salaryRanges: [
        { minPax: 0, maxPax: 10, pagoNeto: 50 }
      ]
    });
    adminMock.getFirestore.mockImplementation(() => db);

    const result = await generateGuideInvoicesForMonth(new Date(Date.UTC(2026, 1, 1)), {
      notifyManager: false
    });

    const invoice = savedInvoices.get('REPORT_guide-1_2026-02');
    expect(result.generated).toBe(1);
    expect(invoice.tours).toHaveLength(1);
    expect(invoice.totalSalary).toBe(50);
  });

  it('does not create guide_invoices when the month has no vendor_costs', async () => {
    const { db, setCalls } = createInvoicesDb({
      guides: [
        { id: 'guide-1', estado: 'activo', nombre: 'Ana', email: 'ana@example.com' }
      ],
      vendorCosts: [],
      salaryRanges: [
        { minPax: 0, maxPax: 10, pagoNeto: 50 }
      ]
    });
    adminMock.getFirestore.mockImplementation(() => db);

    const result = await generateGuideInvoicesForMonth(new Date(Date.UTC(2026, 1, 1)), {
      notifyManager: false
    });

    expect(result).toMatchObject({
      invoiceMonth: '2026-02',
      generated: 0,
      errors: []
    });
    expect(setCalls).toHaveLength(0);
  });

  it('keeps the invoice creation even when demo inbox summary fails', async () => {
    const { db, savedInvoices, setCalls } = createInvoicesDb({
      guides: [
        { id: 'guide-1', estado: 'activo', nombre: 'Ana', email: 'ana@example.com' }
      ],
      vendorCosts: [
        { id: 'cost-1', guideId: 'guide-1', shiftId: '2026-02-03_T1', fecha: '2026-02-03', slot: 'T1', tourDescription: 'Tour 1', numPax: 6 }
      ],
      salaryRanges: [
        { minPax: 0, maxPax: 10, pagoNeto: 50 }
      ]
    });
    adminMock.getFirestore.mockImplementation(() => db);
    axiosMock.post.mockImplementation(async () => {
      throw new Error('Demo inbox unavailable');
    });

    const result = await generateGuideInvoicesForMonth(new Date(Date.UTC(2026, 1, 1)), {
      notifyManager: true
    });

    expect(result.generated).toBe(1);
    expect(setCalls).toHaveLength(1);
    expect(savedInvoices.get('REPORT_guide-1_2026-02')).toMatchObject({
      totalSalary: 50
    });
  });

  it('rounds totalSalary to two decimals before saving the invoice', async () => {
    const { db, savedInvoices } = createInvoicesDb({
      guides: [
        { id: 'guide-1', estado: 'activo', nombre: 'Ana', email: 'ana@example.com' }
      ],
      vendorCosts: [
        { id: 'cost-1', guideId: 'guide-1', shiftId: '2026-02-03_T1', fecha: '2026-02-03', slot: 'T1', tourDescription: 'Tour 1', numPax: 5 },
        { id: 'cost-2', guideId: 'guide-1', shiftId: '2026-02-08_T2', fecha: '2026-02-08', slot: 'T2', tourDescription: 'Tour 2', numPax: 8 }
      ],
      salaryRanges: [
        { minPax: 0, maxPax: 10, pagoNeto: 50.555 }
      ]
    });
    adminMock.getFirestore.mockImplementation(() => db);

    await generateGuideInvoicesForMonth(new Date(Date.UTC(2026, 1, 1)), {
      notifyManager: false
    });

    expect(savedInvoices.get('REPORT_guide-1_2026-02')).toMatchObject({
      totalSalary: 101.11
    });
  });
});

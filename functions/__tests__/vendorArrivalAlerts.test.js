const fs = require('fs');
const path = require('path');
const Module = require('module');

const adminMock = require('../__mocks__/firebase-admin');
const functionsMock = require('../__mocks__/firebase-functions');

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

function makeQuerySnapshot(docs) {
  const snapshots = docs.map((doc) => ({
    id: doc.id,
    data: () => doc.data
  }));

  return {
    empty: snapshots.length === 0,
    size: snapshots.length,
    docs: snapshots,
    forEach(callback) {
      snapshots.forEach(callback);
    }
  };
}

function createVendorAlertsDb({ vendors = [], duplicateDocIds = new Set() } = {}) {
  const alertCreates = [];
  const alertUpdates = [];

  const db = {
    collection: vi.fn((name) => {
      if (name === 'vendors') {
        return {
          where: vi.fn(() => ({
            get: vi.fn(async () => makeQuerySnapshot(vendors))
          }))
        };
      }

      if (name === 'vendor_arrival_alerts') {
        return {
          doc: vi.fn((docId) => ({
            id: docId,
            async create(data) {
              if (duplicateDocIds.has(docId)) {
                const error = new Error('already exists');
                error.code = 'already-exists';
                throw error;
              }
              alertCreates.push({ docId, data });
            },
            async update(data) {
              alertUpdates.push({ docId, data });
            }
          }))
        };
      }

      throw new Error(`Unexpected collection in vendor alerts test: ${name}`);
    })
  };

  return { db, alertCreates, alertUpdates };
}

const sendEmailMock = vi.fn(async () => true);
const originalAppsScriptUrl = process.env.APPS_SCRIPT_URL;
const originalAppsScriptApiKey = process.env.APPS_SCRIPT_API_KEY;

function restoreEnvVar(name, value) {
  if (typeof value === 'undefined') {
    delete process.env[name];
    return;
  }
  process.env[name] = value;
}

const vendorCostsStub = {

  sendEmail: sendEmailMock
};

const vendorArrivalModule = loadCommonJsModule('../src/vendor-arrival-alerts.js', {
  appendCode: 'module.exports.__test_runVendorArrivalAlerts = runVendorArrivalAlerts;',
  overrides: {
    './vendor-costs': vendorCostsStub,
    'firebase-functions': {
      logger: functionsMock.logger
    },
    'firebase-functions/v2/scheduler': {
      onSchedule: (configOrHandler, maybeHandler) =>
        typeof configOrHandler === 'function' ? configOrHandler : maybeHandler
    },
    'firebase-functions/params': {
      defineSecret: (name) => ({
        value: () => {
          if (name === 'APPS_SCRIPT_URL') {
            return process.env.APPS_SCRIPT_URL || 'https://apps-script.test/webapp';
          }
          if (name === 'APPS_SCRIPT_API_KEY') {
            return process.env.APPS_SCRIPT_API_KEY || 'apps-script-key';
          }
          return 'test-secret';
        }
      })
    },
    'firebase-admin/firestore': {
      getFirestore: adminMock.getFirestore,
      FieldValue: adminMock.FieldValue
    }
  }
});

const runVendorArrivalAlerts = vendorArrivalModule.__test_runVendorArrivalAlerts;

describe('vendor-arrival-alerts', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-30T12:00:00.000Z'));
    vi.clearAllMocks();
    adminMock.resetFirebaseAdminMock();
    sendEmailMock.mockReset();
    sendEmailMock.mockResolvedValue(true);
    functionsMock.logger.info.mockClear();
    functionsMock.logger.warn.mockClear();
    functionsMock.logger.error.mockClear();
    process.env.APPS_SCRIPT_URL = originalAppsScriptUrl || 'https://apps-script.test/webapp';
    process.env.APPS_SCRIPT_API_KEY = originalAppsScriptApiKey || 'apps-script-key';
    global.fetch = vi.fn();
  });

  afterEach(() => {
    vi.useRealTimers();
    delete global.fetch;
  });

  afterAll(() => {
    restoreEnvVar('APPS_SCRIPT_URL', originalAppsScriptUrl);
    restoreEnvVar('APPS_SCRIPT_API_KEY', originalAppsScriptApiKey);
  });

  it('sanitizes APPS_SCRIPT_URL and APPS_SCRIPT_API_KEY before calling fetch', async () => {
    process.env.APPS_SCRIPT_URL = 'https://apps-script.test/webapp\r\n';
    process.env.APPS_SCRIPT_API_KEY = 'api-key-with-crlf\r\n';

    const { db } = createVendorAlertsDb({
      vendors: [
        {
          id: 'vendor-1',
          data: {
            estado: 'activo',
            nombre: 'Mesa de Nube',
            email: 'mesa@example.com'
          }
        }
      ]
    });
    adminMock.getFirestore.mockImplementation(() => db);
    global.fetch.mockResolvedValue({
      ok: true,
      json: async () => ({ assignments: [] })
    });

    await runVendorArrivalAlerts();

    const [calledUrl] = global.fetch.mock.calls[0];
    expect(calledUrl).not.toContain('\r');
    expect(calledUrl).not.toContain('\n');
    const parsed = new URL(calledUrl);
    expect(`${parsed.origin}${parsed.pathname}`).toBe('https://apps-script.test/webapp');
    expect(parsed.searchParams.get('apiKey')).toBe('api-key-with-crlf');
  });

  it('sends the 24h vendor alert with the correct vendor and tour data', async () => {
    const { db, alertCreates, alertUpdates } = createVendorAlertsDb({
      vendors: [
        {
          id: 'vendor-1',
          data: {
            estado: 'activo',
            nombre: 'Mesa de Nube',
            email: 'mesa@example.com'
          }
        }
      ]
    });
    adminMock.getFirestore.mockImplementation(() => db);
    global.fetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        assignments: [
          {
            eventId: 'event-24h',
            slot: 'T1',
            status: 'confirmed',
            startDateTime: '2026-03-31T11:30:00.000Z',
            fecha: '2026-03-31',
            created: '2026-03-28T09:00:00.000Z',
            totalPax: 6
          }
        ]
      })
    });

    await runVendorArrivalAlerts();

    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(sendEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'mesa@example.com',
        subject: 'Booking notice - 2026-03-31',
        html: expect.stringContaining('Pax:</strong> 6 + guide')
      })
    );
    expect(sendEmailMock.mock.calls[0][0].html).toContain('Approximate arrival:</strong> 19:00');
    expect(alertCreates).toHaveLength(1);
    expect(alertCreates[0]).toMatchObject({
      docId: 'event-24h_24'
    });
    expect(alertCreates[0].data).toMatchObject({
      eventId: 'event-24h',
      fecha: '2026-03-31',
      slot: 'T1',
      lastMinute: false,
      targetHours: 24,
      totalPax: 6,
      vendorEmail: 'mesa@example.com',
      arrivalTime: '19:00',
      status: 'pending'
    });
    expect(alertUpdates).toEqual([
      {
        docId: 'event-24h_24',
        data: {
          status: 'sent',
          sentAt: expect.any(Object),
          error: null
        }
      }
    ]);
  });

  it('sends the 4h last-minute alert and stores lastMinute=true', async () => {
    const { db, alertCreates, alertUpdates } = createVendorAlertsDb({
      vendors: [
        {
          id: 'vendor-1',
          data: {
            estado: 'activo',
            nombre: 'Mesa de Nube',
            email: 'mesa@example.com'
          }
        }
      ]
    });
    adminMock.getFirestore.mockImplementation(() => db);
    vi.setSystemTime(new Date('2026-03-30T13:15:00.000Z'));
    global.fetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        assignments: [
          {
            eventId: 'event-last-minute',
            slot: 'T1',
            status: 'confirmed',
            startDateTime: '2026-03-30T17:15:00.000Z',
            fecha: '2026-03-30',
            created: '2026-03-29T20:00:00.000Z',
            totalPax: 3
          }
        ]
      })
    });

    await runVendorArrivalAlerts();

    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(alertCreates).toHaveLength(1);
    expect(alertCreates[0]).toMatchObject({
      docId: 'event-last-minute_4'
    });
    expect(alertCreates[0].data).toMatchObject({
      lastMinute: true,
      targetHours: 4,
      totalPax: 3
    });
    expect(alertUpdates[0].data.status).toBe('sent');
  });

  it('skips cancelled tours without sending email', async () => {
    const { db, alertCreates, alertUpdates } = createVendorAlertsDb({
      vendors: [
        {
          id: 'vendor-1',
          data: {
            estado: 'activo',
            nombre: 'Mesa de Nube',
            email: 'mesa@example.com'
          }
        }
      ]
    });
    adminMock.getFirestore.mockImplementation(() => db);
    global.fetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        assignments: [
          {
            eventId: 'event-cancelled',
            slot: 'T2',
            status: 'cancelled',
            startDateTime: '2026-03-31T18:15:00.000Z',
            fecha: '2026-03-31',
            created: '2026-03-28T09:00:00.000Z',
            totalPax: 5
          }
        ]
      })
    });

    await runVendorArrivalAlerts();

    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(alertCreates).toHaveLength(0);
    expect(alertUpdates).toHaveLength(0);
  });

  it('does not send anything when the vendor cannot be resolved in Firestore', async () => {
    const { db } = createVendorAlertsDb({
      vendors: [
        {
          id: 'vendor-2',
          data: {
            estado: 'activo',
            nombre: 'Otro restaurante',
            email: 'otro@example.com'
          }
        }
      ]
    });
    adminMock.getFirestore.mockImplementation(() => db);

    await expect(runVendorArrivalAlerts()).resolves.toBeUndefined();

    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
    expect(functionsMock.logger.warn.mock.calls).toContainEqual([
      'Vendor email not found, skipping alerts',
      { vendorName: 'Mesa de Nube' }
    ]);
  });

  it('does not send duplicate alerts when the alert document already exists', async () => {
    const { db, alertCreates, alertUpdates } = createVendorAlertsDb({
      vendors: [
        {
          id: 'vendor-1',
          data: {
            estado: 'activo',
            nombre: 'Mesa de Nube',
            email: 'mesa@example.com'
          }
        }
      ],
      duplicateDocIds: new Set(['event-dup_24'])
    });
    adminMock.getFirestore.mockImplementation(() => db);
    global.fetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        assignments: [
          {
            eventId: 'event-dup',
            slot: 'T3',
            status: 'confirmed',
            startDateTime: '2026-03-31T12:00:00.000Z',
            fecha: '2026-03-31',
            created: '2026-03-28T09:00:00.000Z',
            totalPax: 9
          }
        ]
      })
    });

    await runVendorArrivalAlerts();

    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(alertCreates).toHaveLength(0);
    expect(alertUpdates).toHaveLength(0);
  });

  it('marks the alert as failed when demo inbox write returns false and does not throw', async () => {
    const { db, alertCreates, alertUpdates } = createVendorAlertsDb({
      vendors: [
        {
          id: 'vendor-1',
          data: {
            estado: 'activo',
            nombre: 'Mesa de Nube',
            email: 'mesa@example.com'
          }
        }
      ]
    });
    adminMock.getFirestore.mockImplementation(() => db);
    global.fetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        assignments: [
          {
            eventId: 'event-fail',
            slot: 'T1',
            status: 'confirmed',
            startDateTime: '2026-03-31T11:00:00.000Z',
            fecha: '2026-03-31',
            created: '2026-03-28T09:00:00.000Z',
            totalPax: 4
          }
        ]
      })
    });
    sendEmailMock
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);

    await expect(runVendorArrivalAlerts()).resolves.toBeUndefined();

    expect(alertCreates).toHaveLength(1);
    expect(sendEmailMock).toHaveBeenCalledTimes(2);
    expect(sendEmailMock.mock.calls[1][0].to).toBe('manager@example.com');
    expect(alertUpdates).toEqual([
      {
        docId: 'event-fail_24',
        data: {
          status: 'failed',
          sentAt: null,
          error: 'Demo inbox write returned false'
        }
      }
    ]);
  });
});

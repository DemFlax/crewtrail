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

function createSnapshot({ id, data, exists = true, ref }) {
  return {
    id,
    exists,
    ref,
    data: () => data
  };
}

function createSecondTurnDb({ guides = [], shiftsByPath = {}, alertDocs = {} } = {}) {
  const alertsStore = new Map(Object.entries(alertDocs));

  const db = {
    collection: vi.fn((name) => {
      if (name === 'guides') {
        return {
          where: vi.fn(() => ({
            get: vi.fn(async () => ({
              empty: guides.length === 0,
              size: guides.length,
              docs: guides.map((guide) => ({
                id: guide.id,
                data: () => guide.data,
                ref: { path: `guides/${guide.id}` }
              })),
              forEach(callback) {
                guides.forEach((guide) =>
                  callback({
                    id: guide.id,
                    data: () => guide.data,
                    ref: { path: `guides/${guide.id}` }
                  })
                );
              }
            }))
          })),
          doc: vi.fn((guideId) => ({
            collection: vi.fn((subName) => {
              if (subName !== 'shifts') {
                throw new Error(`Unexpected subcollection in secondTurnAlerts test: ${subName}`);
              }
              return {
                doc: vi.fn((shiftId) => ({
                  id: shiftId,
                  path: `guides/${guideId}/shifts/${shiftId}`
                }))
              };
            })
          }))
        };
      }

      if (name === 'second_turn_alerts') {
        const alertQuery = { where: () => alertQuery, get: async () => ({ docs: [...alertsStore].map(([id, data]) =>
          createSnapshot({ id, data, ref: { id, path: `second_turn_alerts/${id}` } })) }) };
        return {
          where: () => alertQuery,
          doc: vi.fn((docId) => ({
            id: docId,
            path: `second_turn_alerts/${docId}`
          }))
        };
      }

      throw new Error(`Unexpected collection in secondTurnAlerts test: ${name}`);
    }),
    getAll: vi.fn(async (...refs) =>
      refs.map((ref) => {
        const data = shiftsByPath[ref.path];
        return createSnapshot({
          id: ref.id,
          data: data || {},
          exists: Boolean(data),
          ref
        });
      })
    ),
    runTransaction: vi.fn(async (handler) => {
      const transaction = {
        get: vi.fn(async (ref) => {
          const current = alertsStore.get(ref.id);
          return createSnapshot({
            id: ref.id,
            data: current || {},
            exists: current !== undefined,
            ref
          });
        }),
        set: vi.fn((ref, data, options = {}) => {
          const previous = alertsStore.get(ref.id) || {};
          alertsStore.set(ref.id, options.merge ? { ...previous, ...data } : data);
        })
      };

      return handler(transaction);
    })
  };

  return { db, alertsStore };
}

const sendEmailMock = vi.fn(async () => true);
const vendorCostsStub = {

  sendEmail: sendEmailMock
};

const secondTurnModule = loadCommonJsModule('../src/second-turn-alerts.js', {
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
      defineSecret: () => ({
        value: () => 'https://apps-script.test/webapp'
      })
    },
    'firebase-admin/firestore': {
      getFirestore: adminMock.getFirestore,
      FieldValue: adminMock.FieldValue
    }
  }
});

const checkSecondTurnAlerts = secondTurnModule.checkSecondTurnAlerts;
const freeAfternoon = (guideId = 'guide-1') => Object.fromEntries(['T1', 'T2', 'T3'].map(slot =>
  [`guides/${guideId}/shifts/2026-03-31_${slot}`, { estado: 'LIBRE' }]
));

describe('second-turn-alerts', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-30T09:00:00.000Z'));
    vi.clearAllMocks();
    adminMock.resetFirebaseAdminMock();
    sendEmailMock.mockReset();
    sendEmailMock.mockResolvedValue(true);
    functionsMock.logger.info.mockClear();
    functionsMock.logger.warn.mockClear();
    functionsMock.logger.error.mockClear();
    global.fetch = vi.fn();
  });

  afterEach(() => {
    vi.useRealTimers();
    delete global.fetch;
  });

  it('sends an alert when slot A reaches the pax threshold and there are free guides in the afternoon', async () => {
    const { db } = createSecondTurnDb({
      guides: [
        { id: 'guide-1', data: { estado: 'activo', nombre: 'Ana' } }
      ],
      shiftsByPath: freeAfternoon()
    });
    adminMock.getFirestore.mockImplementation(() => db);
    global.fetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          assignments: [
            { fecha: '2026-03-31', slot: 'T1', totalPax: 8 }
          ]
        })
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          tours: []
        })
      });

    await checkSecondTurnAlerts();

    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(sendEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'alerts@example.com',
        subject: 'Review possible second slot (31-03): 8 guests in slot A'
      })
    );
    expect(sendEmailMock.mock.calls[0][0].html).toContain('Suggested slot B:</strong> T2');
    expect(sendEmailMock.mock.calls[0][0].html).toContain('The manager must check');
    expect(sendEmailMock.mock.calls[0][0].html).toContain('This notice does not open the slot or reserve');
    expect(sendEmailMock.mock.calls[0][0].html).not.toContain('Se puede habilitar');
  });

  it('does not send an alert when there are no free guides in the afternoon', async () => {
    const { db } = createSecondTurnDb({
      guides: [
        { id: 'guide-1', data: { estado: 'activo', nombre: 'Ana' } }
      ],
      shiftsByPath: {
        'guides/guide-1/shifts/2026-03-31_T1': { estado: 'NO_DISPONIBLE' },
        'guides/guide-1/shifts/2026-03-31_T2': { estado: 'NO_DISPONIBLE' },
        'guides/guide-1/shifts/2026-03-31_T3': { estado: 'NO_DISPONIBLE' }
      }
    });
    adminMock.getFirestore.mockImplementation(() => db);
    global.fetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          assignments: [
            { fecha: '2026-03-31', slot: 'T1', totalPax: 9 }
          ]
        })
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          tours: []
        })
      });

    await checkSecondTurnAlerts();

    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it('does not send an alert when pax is below the threshold', async () => {
    const { db } = createSecondTurnDb({
      guides: [
        { id: 'guide-1', data: { estado: 'activo', nombre: 'Ana' } }
      ],
      shiftsByPath: {}
    });
    adminMock.getFirestore.mockImplementation(() => db);
    global.fetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          assignments: [
            { fecha: '2026-03-31', slot: 'T1', totalPax: 7 }
          ]
        })
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          tours: []
        })
      });

    await checkSecondTurnAlerts();

    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it('does not send a duplicated alert when the hash is already stored', async () => {
    const { db } = createSecondTurnDb({
      guides: [
        { id: 'guide-1', data: { estado: 'activo', nombre: 'Ana' } }
      ],
      shiftsByPath: freeAfternoon(),
      alertDocs: {
        '2026-03-31_T2': {
          lastHash: 'T1|T2|8|true'
        }
      }
    });
    adminMock.getFirestore.mockImplementation(() => db);
    global.fetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          assignments: [
            { fecha: '2026-03-31', slot: 'T1', totalPax: 8 }
          ]
        })
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          tours: []
        })
      });

    await checkSecondTurnAlerts();

    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it('logs the error and does not throw when Apps Script fails', async () => {
    const { db } = createSecondTurnDb({
      guides: [
        { id: 'guide-1', data: { estado: 'activo', nombre: 'Ana' } }
      ],
      shiftsByPath: {}
    });
    adminMock.getFirestore.mockImplementation(() => db);
    global.fetch.mockRejectedValue(new Error('Apps Script down'));

    const run = expect(checkSecondTurnAlerts()).resolves.toBeUndefined();
    await vi.runAllTimersAsync();
    await run;

    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(functionsMock.logger.error.mock.calls).toContainEqual([
      'Error in checkSecondTurnAlerts',
      { error: 'Apps Script down' }
    ]);
  });

  it.each([
    ...['T1', 'T2', 'T3'].map(slot => [slot, { ...freeAfternoon(),
      [`guides/guide-1/shifts/2026-03-31_${slot}`]: { estado: 'ASIGNADO' } }]),
    ['missing shifts', {}],
    ['incomplete afternoon', { 'guides/guide-1/shifts/2026-03-31_T2': { estado: 'LIBRE' } }],
    ['invalid state', { ...freeAfternoon(), 'guides/guide-1/shifts/2026-03-31_T3': { estado: 'OTHER' } }],
    ['partially unavailable', { ...freeAfternoon(), 'guides/guide-1/shifts/2026-03-31_T1': { estado: 'NO_DISPONIBLE' } }]
  ])('does not recommend another tour when the only guide has %s', async (scenario, shiftsByPath) => {
    const { db, alertsStore } = createSecondTurnDb({
      guides: [{ id: 'guide-1', data: { estado: 'activo', defaultDisponibilidad: 'LIBRE' } }], shiftsByPath
    });
    adminMock.getFirestore.mockImplementation(() => db);
    global.fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ assignments: [
      { fecha: '2026-03-31', slot: 'T1', totalPax: 8 }
    ] }) }).mockResolvedValueOnce({ ok: true, json: async () => ({ tours: [] }) });
    await checkSecondTurnAlerts();
    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(alertsStore.size).toBe(0);
  });

  it('counts only the additional free guide and supports the T2-to-T1 proposal', async () => {
    const { db } = createSecondTurnDb({ guides: [
      { id: 'guide-1', data: { estado: 'activo' } }, { id: 'guide-2', data: { estado: 'activo' } }
    ], shiftsByPath: { ...freeAfternoon(), ...freeAfternoon('guide-2'),
      'guides/guide-1/shifts/2026-03-31_T2': { estado: 'ASIGNADO' } } });
    adminMock.getFirestore.mockImplementation(() => db);
    global.fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ assignments: [
      { fecha: '2026-03-31', slot: 'T2', totalPax: 10 }
    ] }) }).mockResolvedValueOnce({ ok: true, json: async () => ({ tours: [] }) });
    await checkSecondTurnAlerts();
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    const email = sendEmailMock.mock.calls[0][0];
    expect(email.subject).toContain('10 guests');
    expect(email.html).toContain('Suggested slot B:</strong> T1');
    expect(email.html).toContain('Guides available for another afternoon tour:</strong> 1');
  });

  it.each([false, 'throw'])('does not activate a guide warning when the proposal email fails (%s), and retries later', async failure => {
    const { db, alertsStore } = createSecondTurnDb({ guides: [{ id: 'guide-1', data: { estado: 'activo' } }], shiftsByPath: freeAfternoon() });
    adminMock.getFirestore.mockImplementation(() => db);
    const setupFetch = () => global.fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ assignments: [
      { fecha: '2026-03-31', slot: 'T1', totalPax: 8 }
    ] }) }).mockResolvedValueOnce({ ok: true, json: async () => ({ tours: [] }) });
    if (failure === 'throw') sendEmailMock.mockRejectedValueOnce(new Error('Provider unavailable'));
    else sendEmailMock.mockResolvedValueOnce(false);
    setupFetch();
    await checkSecondTurnAlerts();
    expect(alertsStore.get('2026-03-31_T2')).toMatchObject({ emailStatus: 'failed' });
    expect(alertsStore.get('2026-03-31_T2').guideOpportunityActive).not.toBe(true);
    setupFetch();
    await checkSecondTurnAlerts();
    expect(sendEmailMock).toHaveBeenCalledTimes(2);
    expect(alertsStore.get('2026-03-31_T2')).toMatchObject({ emailStatus: 'sent', guideOpportunityActive: true });
    expect(alertsStore.get('2026-03-31_T2').opportunityEmailSentAt).toBeDefined();
  });

  it.each([['cancelled base tour', [], []], ['base below threshold', [{ fecha: '2026-03-31', slot: 'T1', totalPax: 7 }], []],
    ['second tour assigned', [{ fecha: '2026-03-31', slot: 'T1', totalPax: 8 }, { fecha: '2026-03-31', slot: 'T2', totalPax: 2 }], []]])
  ('retires the opportunity when %s', async (name, assignments, tours) => {
    const { db, alertsStore } = createSecondTurnDb({ alertDocs: { '2026-03-31_T2': {
      fecha: '2026-03-31', slotA: 'T1', slotB: 'T2', guideOpportunityActive: true, opportunityEmailSentAt: { toMillis: () => 123 }
    } } });
    adminMock.getFirestore.mockImplementation(() => db);
    global.fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ assignments }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ tours }) });
    await checkSecondTurnAlerts();
    expect(alertsStore.get('2026-03-31_T2').guideOpportunityActive).toBe(false);
  });

  it('keeps the same opportunity when reservations arrive before assigning the second tour', async () => {
    const { db, alertsStore } = createSecondTurnDb({ alertDocs: { '2026-03-31_T2': {
      fecha: '2026-03-31', slotA: 'T1', slotB: 'T2', guideOpportunityActive: true, opportunityEmailSentAt: { toMillis: () => 123 }
    } } });
    adminMock.getFirestore.mockImplementation(() => db);
    global.fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ assignments: [{ fecha: '2026-03-31', slot: 'T1', totalPax: 8 }] }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ tours: [{ fecha: '2026-03-31', slot: 'T2', totalPax: 2 }] }) });
    await checkSecondTurnAlerts();
    expect(alertsStore.get('2026-03-31_T2').guideOpportunityActive).toBe(true);
  });
});

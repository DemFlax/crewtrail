const fs = require('fs');
const path = require('path');
const Module = require('module');

const adminMock = require('../__mocks__/firebase-admin');
const functionsMock = require('../__mocks__/firebase-functions');
const axiosMock = { post: vi.fn(), get: vi.fn() };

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

function createTimestampLike(dateLike) {
  const value = new Date(dateLike).getTime();
  return {
    toMillis: () => value
  };
}

function createSnapshot({ id, data, exists = true, ref = null }) {
  return {
    id,
    exists,
    ref,
    data: () => data
  };
}

function createBookeoDb({ blocks = {}, blockQueryDocs = [], guides = [], shiftsByPath = {}, secondTurnAlerts = [] } = {}) {
  const blockStore = new Map([...blockQueryDocs.map(item => [item.id, item.data]), ...Object.entries(blocks)]);
  const webhookLogs = [];
  const transactionSets = [];
  let transactionChain = Promise.resolve();
  function mergeFields(previous, data) {
    const result = { ...previous };
    for (const [key, value] of Object.entries(data)) {
      if (value?.__type === 'delete') delete result[key];
      else result[key] = value?.__type === 'serverTimestamp' ? createTimestampLike(new Date()) : value;
    }
    return result;
  }

  function createBlockRef(shiftId) {
    return {
      id: shiftId,
      async get() {
        if (!blockStore.has(shiftId)) {
          return createSnapshot({ id: shiftId, data: {}, exists: false, ref: this });
        }
        return createSnapshot({
          id: shiftId,
          data: blockStore.get(shiftId),
          exists: true,
          ref: this
        });
      },
      async set(data, options = {}) {
        const previous = blockStore.get(shiftId) || {};
        blockStore.set(shiftId, mergeFields(options.merge ? previous : {}, data));
      },
      async update(data) {
        const previous = blockStore.get(shiftId) || {};
        blockStore.set(shiftId, mergeFields(previous, data));
      },
      async delete() { blockStore.delete(shiftId); }
    };
  }

  const db = {
    collection: vi.fn((name) => {
      if (name === 'bookeo_blocks') {
        return {
          doc: vi.fn((shiftId) => createBlockRef(shiftId)),
          where: vi.fn((field, op, value) => ({
            async get() {
              const filteredDocs = [...blockStore.entries()].map(([id, data]) => ({ id, data }))
                .filter((doc) => {
                  if (field === 'status' && op === '==' ) {
                    return doc.data.status === value;
                  }
                  if (field === 'status' && op === 'in') return value.includes(doc.data.status);
                  return true;
                })
                .map((doc) =>
                  createSnapshot({
                    id: doc.id,
                    data: doc.data,
                    exists: true,
                    ref: createBlockRef(doc.id)
                  })
                );
              return {
                empty: filteredDocs.length === 0,
                size: filteredDocs.length,
                docs: filteredDocs,
                forEach(callback) {
                  filteredDocs.forEach(callback);
                }
              };
            }
          }))
        };
      }

      if (name === 'webhookLogs') {
        return {
          add: vi.fn(async (data) => {
            webhookLogs.push(data);
          })
        };
      }

      if (name === 'guides') {
        return {
          doc: vi.fn((guideId) => ({ collection: () => ({ doc: shiftId => ({
            id: shiftId, path: `guides/${guideId}/shifts/${shiftId}`
          }) }) })),
          where: vi.fn(() => ({
            async get() {
              const guideDocs = guides.map((guide) => ({
                id: guide.id,
                data: () => guide.data || {},
                ref: {
                  path: `guides/${guide.id}`
                }
              }));
              return {
                empty: guideDocs.length === 0,
                size: guideDocs.length,
                docs: guideDocs,
                forEach(callback) {
                  guideDocs.forEach(callback);
                }
              };
            }
          }))
        };
      }

      if (name === 'second_turn_alerts') {
        return { where: () => ({ get: async () => ({ empty: secondTurnAlerts.length === 0,
          forEach: callback => secondTurnAlerts.forEach(item => callback(createSnapshot(item))) }) }) };
      }

      throw new Error(`Unexpected collection in bookeo test: ${name}`);
    }),
    async runTransaction(handler) {
      const transaction = {
        async get(ref) {
          return ref.get();
        },
        set(ref, data, options) {
          transactionSets.push({ ref, data, options });
          const previous = blockStore.get(ref.id) || {};
          blockStore.set(ref.id, mergeFields(options?.merge ? previous : {}, data));
        }
      };
      const result = transactionChain.then(() => handler(transaction));
      transactionChain = result.catch(() => {});
      return result;
    },
    async getAll(...refs) {
      return Promise.all(refs.map(ref => ref.get ? ref.get() : createSnapshot({ ref, id: ref.id,
        data: shiftsByPath[ref.path] || {}, exists: Boolean(shiftsByPath[ref.path]) })));
    }
  };

  const getBlockData = (shiftId) => blockStore.get(shiftId);
  return { db, blockStore, webhookLogs, transactionSets, getBlockData };
}

function createMockResponse() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };
  return res;
}

const sendEmailMock = vi.fn(async () => true);
const secretValues = {};
const taskQueueEnqueueMock = vi.fn(async () => undefined);
const vendorCostsStub = {

  sendEmail: sendEmailMock
};

const bookeoModule = loadCommonJsModule('../src/bookeo-rate-limiting.js', {
  appendCode: `
    module.exports.__test_handleMakeCallback = handleMakeCallback;
    module.exports.__test_claimBlockRequest = claimBlockRequest;
    module.exports.__test_processSlotBlocking = processSlotBlocking;
    module.exports.__test_calcularDisponibilidadTarde = calcularDisponibilidadTarde;
  `,
  overrides: {
    './vendor-costs': vendorCostsStub,
    axios: axiosMock,
    'firebase-functions/v2/tasks': {
      onTaskDispatched: (configOrHandler, maybeHandler) =>
        typeof configOrHandler === 'function' ? configOrHandler : maybeHandler
    },
    'firebase-functions/v2/firestore': {
      onDocumentUpdated: (configOrHandler, maybeHandler) =>
        typeof configOrHandler === 'function' ? configOrHandler : maybeHandler
    },
    'firebase-functions/v2/https': {
      onRequest: (configOrHandler, maybeHandler) =>
        typeof configOrHandler === 'function' ? configOrHandler : maybeHandler,
      onCall: (configOrHandler, maybeHandler) =>
        typeof configOrHandler === 'function' ? configOrHandler : maybeHandler,
      HttpsError: functionsMock.HttpsError
    },
    'firebase-functions/v2/scheduler': {
      onSchedule: (configOrHandler, maybeHandler) =>
        typeof configOrHandler === 'function' ? configOrHandler : maybeHandler
    },
    'firebase-functions/v2': {
      logger: functionsMock.logger
    },
    'firebase-functions/params': {
      defineSecret: (name) => ({
        value: () => (name in secretValues ? secretValues[name] : 'test-secret')
      })
    },
    'firebase-admin/firestore': {
      getFirestore: adminMock.getFirestore,
      FieldValue: adminMock.FieldValue
    },
    'firebase-admin/functions': {
      getFunctions: () => ({
        taskQueue: () => ({
          enqueue: taskQueueEnqueueMock
        })
      })
    }
  }
});

const saveBookeoBlockId = bookeoModule.saveBookeoBlockId;
const checkPendingBookeoBlockIds = bookeoModule.checkPendingBookeoBlockIds;
const claimBlockRequest = bookeoModule.__test_claimBlockRequest;
const processSlotBlocking = bookeoModule.__test_processSlotBlocking;
const calcularDisponibilidadTarde = bookeoModule.__test_calcularDisponibilidadTarde;
const freeAfternoon = (guideId = 'guide-1') => Object.fromEntries(['T1', 'T2', 'T3'].map(slot =>
  [`guides/${guideId}/shifts/2026-03-31_${slot}`, { estado: 'LIBRE' }]
));
const shiftChange = (slot = 'T2') => ({ params: { shiftId: `2026-03-31_${slot}` }, data: {
  before: { data: () => ({ slot, estado: 'NO_DISPONIBLE' }) },
  after: { data: () => ({ slot, estado: 'LIBRE' }) }
} });

describe('bookeo-rate-limiting', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-30T12:00:00.000Z'));
    vi.clearAllMocks();
    adminMock.resetFirebaseAdminMock();
    sendEmailMock.mockReset();
    sendEmailMock.mockResolvedValue(true);
    taskQueueEnqueueMock.mockReset();
    taskQueueEnqueueMock.mockResolvedValue(undefined);
    axiosMock.post.mockResolvedValue({ status: 200, data: 'Accepted' });
    secretValues.MAKE_WEBHOOK_URL = 'https://make-webhook.test/scenario\r\n';
    functionsMock.logger.info.mockClear();
    functionsMock.logger.warn.mockClear();
    functionsMock.logger.error.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('counts an assigned guide as occupied despite other free afternoon shifts', async () => {
    const { db } = createBookeoDb({ guides: [{ id: 'guide-1', data: { estado: 'activo' } }],
      shiftsByPath: { ...freeAfternoon(), 'guides/guide-1/shifts/2026-03-31_T1': { estado: 'ASIGNADO' } } });
    expect(await calcularDisponibilidadTarde(db, '2026-03-31')).toMatchObject({
      guidesDisponiblesTarde: 0, guidesAsignadosTarde: 1, debeBloquear: true, debeDesbloquear: false
    });
  });

  it('does not treat missing shifts as an instruction to unblock Bookeo', async () => {
    const { db } = createBookeoDb({ guides: [{ id: 'guide-1', data: { estado: 'activo' } }] });
    expect(await calcularDisponibilidadTarde(db, '2026-03-31')).toMatchObject({
      guidesDisponiblesTarde: 0, guidesSinDatosTarde: 1, debeDesbloquear: false
    });
  });

  it('does not automatically unblock a proposed second tour even when an extra guide is free', async () => {
    const { db, getBlockData } = createBookeoDb({ guides: [{ id: 'guide-1', data: { estado: 'activo' } }],
      shiftsByPath: freeAfternoon(), secondTurnAlerts: [{ id: '2026-03-31_T2', data: { slotB: 'T2' } }],
      blocks: { '2026-03-31_T2': { status: 'BLOCKED', bookeoId: 'bookeo-block' } } });
    adminMock.getFirestore.mockImplementation(() => db);
    await bookeoModule.enqueueBookeoWebhook(shiftChange());
    expect(functionsMock.logger.error.mock.calls).toHaveLength(0);
    expect(taskQueueEnqueueMock).not.toHaveBeenCalled();
    expect(getBlockData('2026-03-31_T2').status).toBe('BLOCKED');
  });

  it('requests the selective Make close when there is no additional guide despite an assigned tour', async () => {
    const { db } = createBookeoDb({ guides: [{ id: 'guide-1', data: { estado: 'activo' } }],
      shiftsByPath: { ...freeAfternoon(), 'guides/guide-1/shifts/2026-03-31_T1': { estado: 'ASIGNADO' } },
      secondTurnAlerts: [{ id: '2026-03-31_T2', data: { slotB: 'T2' } }] });
    adminMock.getFirestore.mockImplementation(() => db);
    await bookeoModule.enqueueBookeoWebhook(shiftChange());
    expect(functionsMock.logger.error.mock.calls).toHaveLength(0);
    expect(taskQueueEnqueueMock).toHaveBeenCalledWith(expect.objectContaining({ action: 'BLOQUEAR' }), expect.anything());
  });

  it('does not remove afternoon blocks merely because the proposed tour is now assigned', async () => {
    const { db } = createBookeoDb({ guides: [{ id: 'guide-1', data: { estado: 'activo' } }],
      shiftsByPath: { ...freeAfternoon(), 'guides/guide-1/shifts/2026-03-31_T2': { estado: 'ASIGNADO' } },
      secondTurnAlerts: [{ id: '2026-03-31_T2', data: { slotB: 'T2' } }],
      blocks: { '2026-03-31_T2': { status: 'BLOCKED', bookeoId: 'bookeo-block' } } });
    adminMock.getFirestore.mockImplementation(() => db);
    await bookeoModule.enqueueBookeoWebhook(shiftChange());
    expect(functionsMock.logger.error.mock.calls).toHaveLength(0);
    expect(taskQueueEnqueueMock).not.toHaveBeenCalled();
  });

  it.each(['saveBookeoBlockId', 'receiveBlockIdFromMake'].flatMap(endpoint => [
    [endpoint, 'missing shifts', {}, false, false],
    [endpoint, 'assigned elsewhere', { ...freeAfternoon(),
      'guides/guide-1/shifts/2026-03-31_T1': { estado: 'ASIGNADO' } }, false, false],
    [endpoint, 'proposed second tour with free guide', freeAfternoon(), true, false],
    [endpoint, 'proposed second tour already assigned', { ...freeAfternoon(),
      'guides/guide-1/shifts/2026-03-31_T2': { estado: 'ASIGNADO' } }, true, false],
    [endpoint, 'ordinary afternoon with free guide', freeAfternoon(), false, true]
  ]))('%s applies the afternoon rule to a late callback: %s', async (endpoint, name, shiftsByPath, proposed, shouldUnblock) => {
    const shiftId = '2026-03-31_T2';
    const { db } = createBookeoDb({
      blocks: { [shiftId]: { status: 'BLOCKED_PENDING_ID', bookeoId: null } },
      guides: [{ id: 'guide-1', data: { estado: 'activo' } }],
      shiftsByPath,
      secondTurnAlerts: proposed ? [{ id: shiftId, data: { slotB: 'T2' } }] : []
    });
    adminMock.getFirestore.mockImplementation(() => db);
    const res = createMockResponse();
    await bookeoModule[endpoint]({ method: 'POST', body: {
      shiftId, blockId: 'bookeo-late-block', date: '2026/03/31', startTime: '18:15'
    } }, res);
    expect(res.statusCode).toBe(200);
    expect(functionsMock.logger.error.mock.calls).toHaveLength(0);
    if (shouldUnblock) {
      expect(taskQueueEnqueueMock).toHaveBeenCalledWith(expect.objectContaining({
        action: 'DESBLOQUEAR', shiftId, payload: expect.objectContaining({ blockId: 'bookeo-late-block' })
      }), expect.anything());
    } else {
      expect(taskQueueEnqueueMock).not.toHaveBeenCalled();
    }
  });

  it('saveBookeoBlockId stores a valid blockId as BLOCKED', async () => {
    const { db, blockStore } = createBookeoDb({
      blocks: {
        '2026-03-31_MAÑANA': {
          status: 'BLOCKED_PENDING_ID',
          bookeoId: null
        }
      },
      guides: []
    });
    adminMock.getFirestore.mockImplementation(() => db);
    const req = {
      method: 'POST',
      body: {
        shiftId: '2026-03-31_MAÑANA',
        blockId: 'bookeo-123',
        date: '2026/03/31',
        startTime: '12:00'
      }
    };
    const res = createMockResponse();

    await saveBookeoBlockId(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      success: true,
      status: 'BLOCKED',
      shiftId: '2026-03-31_MAÑANA'
    });
    expect(blockStore.get('2026-03-31_MAÑANA')).toMatchObject({
      status: 'BLOCKED',
      bookeoId: 'bookeo-123'
    });
  });

  it('saveBookeoBlockId keeps BLOCKED_PENDING_ID when callback has no blockId', async () => {
    const { db, blockStore } = createBookeoDb({
      blocks: {
        '2026-03-31_T1': {
          status: 'BLOCKED_PENDING_ID',
          bookeoId: null
        }
      }
    });
    adminMock.getFirestore.mockImplementation(() => db);
    const req = {
      method: 'POST',
      body: {
        shiftId: '2026-03-31_T1',
        date: '2026/03/31',
        startTime: '17:15',
        response: 'Accepted'
      }
    };
    const res = createMockResponse();

    await saveBookeoBlockId(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      success: true,
      status: 'BLOCKED_PENDING_ID',
      shiftId: '2026-03-31_T1'
    });
    expect(blockStore.get('2026-03-31_T1')).toMatchObject({
      status: 'BLOCKED_PENDING_ID',
      bookeoId: null
    });
  });

  it('claimBlockRequest returns false when the slot is already BLOCKED_PENDING_ID', async () => {
    const { db, transactionSets } = createBookeoDb({
      blocks: {
        '2026-03-31_T2': {
          status: 'BLOCKED_PENDING_ID',
          lastBlockRequestAt: createTimestampLike('2026-03-30T11:55:00.000Z')
        }
      }
    });

    const granted = await claimBlockRequest(db, '2026-03-31_T2');

    expect(granted).toBe(false);
    expect(transactionSets).toHaveLength(0);
    expect(taskQueueEnqueueMock).not.toHaveBeenCalled();
  });

  it('enqueues a new blocking task when the slot is free and should be blocked', async () => {
    const { db, transactionSets } = createBookeoDb({
      blocks: {},
      guides: []
    });
    adminMock.getFirestore.mockImplementation(() => db);

    await processSlotBlocking(db, '2026-03-31', 'T2', '2026/03/31', true);

    expect(transactionSets).toHaveLength(1);
    expect(taskQueueEnqueueMock).toHaveBeenCalledTimes(1);
    expect(taskQueueEnqueueMock).toHaveBeenCalledWith(
      {
        action: 'BLOQUEAR',
        operationId: expect.any(String),
        payload: {
          date: '2026/03/31',
          startTime: '18:15',
          accion: 'bloquear',
          shiftId: '2026-03-31_T2'
        },
        shiftId: '2026-03-31_T2',
        emailData: null
      },
      { scheduleDelaySeconds: 30 }
    );
  });

  it('checkPendingBookeoBlockIds sends an alert for documents pending more than 2 hours', async () => {
    const { db } = createBookeoDb({
      blockQueryDocs: [
        {
          id: '2026-03-31_T1',
          data: {
            status: 'BLOCKED_PENDING_ID',
            fecha: '2026-03-31',
            slot: 'T1',
            createdAt: createTimestampLike('2026-03-30T08:00:00.000Z')
          }
        }
      ]
    });
    adminMock.getFirestore.mockImplementation(() => db);

    await checkPendingBookeoBlockIds();

    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(sendEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'manager@example.com',
        subject: '⚠️ Bookeo block pending ID - 2026-03-31_T1'
      })
    );
    expect(sendEmailMock.mock.calls[0][0].html).toContain('Hours pending:</strong> 4 hours');
  });

  it('checkPendingBookeoBlockIds does not send an alert before the 2-hour threshold', async () => {
    const { db } = createBookeoDb({
      blockQueryDocs: [
        {
          id: '2026-03-31_T3',
          data: {
            status: 'BLOCKED_PENDING_ID',
            fecha: '2026-03-31',
            slot: 'T3',
            createdAt: createTimestampLike('2026-03-30T10:45:00.000Z')
          }
        }
      ]
    });
    adminMock.getFirestore.mockImplementation(() => db);

    await checkPendingBookeoBlockIds();

    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it('checkPendingBookeoBlockIds skips alert when lastAlertSentAt is within 24h cooldown', async () => {
    const { db } = createBookeoDb({
      blockQueryDocs: [
        {
          id: '2026-03-30_MAÑANA',
          data: {
            status: 'BLOCKED_PENDING_ID',
            fecha: '2026-03-30',
            slot: 'MAÑANA',
            createdAt: createTimestampLike('2026-03-29T06:00:00.000Z'),
            lastAlertSentAt: Date.now() - (2 * 60 * 60 * 1000)
          }
        }
      ]
    });
    adminMock.getFirestore.mockImplementation(() => db);

    await checkPendingBookeoBlockIds();

    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it('checkPendingBookeoBlockIds sends alert when lastAlertSentAt is older than 24h', async () => {
    const todayMadrid = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
    const { db } = createBookeoDb({
      blockQueryDocs: [
        {
          id: `${todayMadrid}_T2`,
          data: {
            status: 'BLOCKED_PENDING_ID',
            fecha: todayMadrid,
            slot: 'T2',
            createdAt: createTimestampLike('2026-03-27T06:00:00.000Z'),
            lastAlertSentAt: Date.now() - (25 * 60 * 60 * 1000)
          }
        }
      ]
    });
    adminMock.getFirestore.mockImplementation(() => db);

    await checkPendingBookeoBlockIds();

    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(sendEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'manager@example.com',
        subject: `⚠️ Bookeo block pending ID - ${todayMadrid}_T2`
      })
    );
  });

  it('checkPendingBookeoBlockIds skips alert when fecha is before today in Madrid', async () => {
    const { db } = createBookeoDb({
      blockQueryDocs: [
        {
          id: '2026-01-15_T1',
          data: {
            status: 'BLOCKED_PENDING_ID',
            fecha: '2026-01-15',
            slot: 'T1',
            createdAt: createTimestampLike('2026-01-15T08:00:00.000Z')
          }
        }
      ]
    });
    adminMock.getFirestore.mockImplementation(() => db);

    await checkPendingBookeoBlockIds();

    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it('checkPendingBookeoBlockIds sends alert when fecha is today in Madrid', async () => {
    const todayMadrid = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
    const { db } = createBookeoDb({
      blockQueryDocs: [
        {
          id: `${todayMadrid}_T2`,
          data: {
            status: 'BLOCKED_PENDING_ID',
            fecha: todayMadrid,
            slot: 'T2',
            createdAt: createTimestampLike('2026-03-30T08:00:00.000Z')
          }
        }
      ]
    });
    adminMock.getFirestore.mockImplementation(() => db);

    await checkPendingBookeoBlockIds();

    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(sendEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'manager@example.com',
        subject: `⚠️ Bookeo block pending ID - ${todayMadrid}_T2`
      })
    );
  });

  it('checkPendingBookeoBlockIds writes lastAlertSentAt after sending alert', async () => {
    const todayMadrid = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
    const { db, getBlockData } = createBookeoDb({
      blockQueryDocs: [
        {
          id: `${todayMadrid}_T1`,
          data: {
            status: 'BLOCKED_PENDING_ID',
            fecha: todayMadrid,
            slot: 'T1',
            createdAt: createTimestampLike('2026-03-28T06:00:00.000Z')
          }
        }
      ],
      blocks: {
        [`${todayMadrid}_T1`]: {
          status: 'BLOCKED_PENDING_ID',
          fecha: todayMadrid,
          slot: 'T1',
          createdAt: createTimestampLike('2026-03-28T06:00:00.000Z')
        }
      }
    });
    adminMock.getFirestore.mockImplementation(() => db);

    await checkPendingBookeoBlockIds();

    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    const storedData = getBlockData(`${todayMadrid}_T1`);
    expect(storedData).toBeDefined();
    expect(typeof storedData.lastAlertSentAt).toBe('number');
  });

  it('backfillAlertTimestamps sets lastAlertSentAt on docs without it', async () => {
    const backfillAlertTimestamps = bookeoModule.backfillAlertTimestamps;
    const { db, getBlockData } = createBookeoDb({
      blockQueryDocs: [
        {
          id: '2026-03-25_T1',
          data: { status: 'BLOCKED_PENDING_ID', fecha: '2026-03-25', slot: 'T1' }
        },
        {
          id: '2026-03-26_MAÑANA',
          data: { status: 'BLOCKED_PENDING_ID', fecha: '2026-03-26', slot: 'MAÑANA', lastAlertSentAt: 1000 }
        }
      ],
      blocks: {
        '2026-03-25_T1': { status: 'BLOCKED_PENDING_ID', fecha: '2026-03-25', slot: 'T1' },
        '2026-03-26_MAÑANA': { status: 'BLOCKED_PENDING_ID', fecha: '2026-03-26', slot: 'MAÑANA', lastAlertSentAt: 1000 }
      }
    });
    adminMock.getFirestore.mockImplementation(() => db);

    const result = await backfillAlertTimestamps({
      auth: { token: { role: 'manager' } }
    });

    expect(result.updated).toBe(1);
    expect(result.skipped).toBe(1);
    const updatedData = getBlockData('2026-03-25_T1');
    expect(typeof updatedData.lastAlertSentAt).toBe('number');
  });

  it('backfillAlertTimestamps rejects non-manager callers', async () => {
    const backfillAlertTimestamps = bookeoModule.backfillAlertTimestamps;

    await expect(
      backfillAlertTimestamps({ auth: { token: { role: 'guide' } } })
    ).rejects.toThrow('Solo managers pueden ejecutar este backfill.');
  });

  const makeShiftId = '2026-03-31_T2';
  const blockedAfternoon = () => Object.fromEntries(['T1', 'T2', 'T3'].map(slot =>
    [`guides/guide-1/shifts/${makeShiftId.split('_')[0]}_${slot}`, { estado: 'NO_DISPONIBLE' }]));
  const workerRequest = (action = 'BLOQUEAR', extra = {}) => ({ data: {
    action, shiftId: makeShiftId, payload: action === 'BLOQUEAR'
      ? { accion: 'bloquear', date: '2026/03/31', startTime: '18:15', shiftId: makeShiftId }
      : { accion: 'desbloquear', blockId: 'id1,id2', shiftId: makeShiftId }, emailData: null, ...extra
  } });

  function setupWorkerDb({ available = false, blocks = {}, ...rest } = {}) {
    const fixture = createBookeoDb({ guides: [{ id: 'guide-1', data: { estado: 'activo' } }],
      shiftsByPath: available ? freeAfternoon() : blockedAfternoon(), blocks, ...rest });
    adminMock.getFirestore.mockImplementation(() => fixture.db);
    return fixture;
  }

  it.each(['saveBookeoBlockId', 'receiveBlockIdFromMake'].flatMap(endpoint =>
    ['con_reservas', 'ya_cerrado'].map(result => [endpoint, result])))('%s closes %s without sending a false pending-ID alert', async (endpoint, resultado) => {
    const { getBlockData } = setupWorkerDb({ blocks: { [makeShiftId]: {
      status: 'BLOCKED_PENDING_ID', bookeoId: null, createdAt: createTimestampLike('2026-03-30T08:00:00Z'), warning: 'old warning'
    } } });
    const res = createMockResponse();
    await bookeoModule[endpoint]({ method: 'POST', body: { accion: 'bloquear', resultado, blockId: '', blockIds: [],
      shiftId: makeShiftId, date: '2026/03/31', startTime: '18:15' } }, res);
    expect(res.body.status).toBe('BLOCK_NOT_NEEDED');
    expect(getBlockData(makeShiftId)).toMatchObject({ makeResult: resultado, bookeoIds: [], bookeoId: null });
    expect(getBlockData(makeShiftId).warning).toBeUndefined();
    await checkPendingBookeoBlockIds();
    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(taskQueueEnqueueMock).not.toHaveBeenCalled();
  });

  it.each(['saveBookeoBlockId', 'receiveBlockIdFromMake'])('%s stores multiple existing IDs and the actual times', async endpoint => {
    const { getBlockData } = setupWorkerDb({ blocks: { [makeShiftId]: { status: 'BLOCKED_PENDING_ID' } } });
    const res = createMockResponse();
    await bookeoModule[endpoint]({ method: 'POST', body: { accion: 'bloquear', resultado: 'ya_bloqueado',
      blockId: 'id1,id2', blockIds: ['id1', 'id2'], shiftId: makeShiftId,
      horarios: [{ hora: '17:15', estado: 'ya_bloqueado', blockId: 'id1' }, { hora: '19:15', estado: 'ya_bloqueado', blockId: 'id2' }] } }, res);
    expect(getBlockData(makeShiftId)).toMatchObject({ status: 'BLOCKED', bookeoId: 'id1,id2', bookeoIds: ['id1', 'id2'],
      bookeoHorarios: [{ hora: '17:15', estado: 'ya_bloqueado', blockId: 'id1' }, { hora: '19:15', estado: 'ya_bloqueado', blockId: 'id2' }] });
  });

  it.each(['saveBookeoBlockId', 'receiveBlockIdFromMake'])('%s preserves a partial unlock despite the legacy success flag', async endpoint => {
    const { getBlockData } = setupWorkerDb({ blocks: { [makeShiftId]: {
      status: 'UNBLOCK_PENDING_CONFIRM', bookeoId: 'id1,id2', operationAction: 'DESBLOQUEAR'
    } } });
    await bookeoModule[endpoint]({ method: 'POST', body: { accion: 'desbloquear', resultado: 'parcial', desbloqueo: 'success',
      blockId: 'id1,id2', desbloqueados: ['id1'], fallidos: [{ unspecifiedError: 'failed' }], shiftId: makeShiftId } }, createMockResponse());
    expect(getBlockData(makeShiftId)).toMatchObject({ status: 'UNBLOCK_PARTIAL', bookeoId: 'id2', bookeoIds: ['id2'], unknownFailures: true });
  });

  it.each(['con_reservas', 'ya_cerrado'])('worker handles the synchronous result %s as final', async resultado => {
    const { getBlockData } = setupWorkerDb();
    axiosMock.post.mockResolvedValue({ status: 200, data: { accion: 'bloquear', resultado, blockId: '', blockIds: [], shiftId: makeShiftId } });
    await bookeoModule.bookeoWebhookWorker(workerRequest());
    expect(getBlockData(makeShiftId)).toMatchObject({ status: 'BLOCK_NOT_NEEDED', operationCompleted: true, makeResult: resultado });
  });

  it('sends the worker request to the sanitized MAKE_WEBHOOK_URL secret', async () => {
    setupWorkerDb();
    await bookeoModule.bookeoWebhookWorker(workerRequest());
    expect(axiosMock.post).toHaveBeenCalledTimes(1);
    expect(axiosMock.post).toHaveBeenCalledWith('https://make-webhook.test/scenario',
      workerRequest().data.payload, expect.objectContaining({ timeout: 30000 }));
  });

  it('does not call Make and leaves the operation for review when MAKE_WEBHOOK_URL is missing', async () => {
    const { getBlockData } = setupWorkerDb();
    secretValues.MAKE_WEBHOOK_URL = '';
    await expect(bookeoModule.bookeoWebhookWorker(workerRequest())).rejects.toThrow('MAKE_WEBHOOK_URL not configured');
    expect(axiosMock.post.mock.calls).toHaveLength(0);
    expect(getBlockData(makeShiftId)).toMatchObject({ status: 'BLOCK_ERROR', operationCompleted: false });
    expect(getBlockData(makeShiftId).makeRequestSent).toBeUndefined();
  });

  it('does not overwrite an early final callback with a later Accepted from the worker', async () => {
    const { getBlockData } = setupWorkerDb();
    axiosMock.post.mockImplementation(async () => {
      await saveBookeoBlockId({ method: 'POST', body: { accion: 'bloquear', resultado: 'ya_cerrado', shiftId: makeShiftId } }, createMockResponse());
      return { status: 200, data: 'Accepted' };
    });
    expect(await bookeoModule.bookeoWebhookWorker(workerRequest())).toMatchObject({ ignored: true });
    expect(getBlockData(makeShiftId).status).toBe('BLOCK_NOT_NEEDED');
  });

  it('does not regress an early unlock callback to pending when the worker returns Accepted', async () => {
    const { getBlockData } = setupWorkerDb({ available: true, blocks: { [makeShiftId]: { status: 'UNBLOCK_PENDING_CONFIRM',
      operationId: 'op1', operationAction: 'DESBLOQUEAR', bookeoId: 'id1,id2' } } });
    axiosMock.post.mockImplementation(async () => {
      await saveBookeoBlockId({ method: 'POST', body: { accion: 'desbloquear', resultado: 'desbloqueado',
        blockIds: ['id1', 'id2'], desbloqueados: ['id1'], noExistian: ['id2'], fallidos: [], shiftId: makeShiftId } }, createMockResponse());
      return { status: 200, data: 'Accepted' };
    });
    await bookeoModule.bookeoWebhookWorker(workerRequest('DESBLOQUEAR', { operationId: 'op1' }));
    expect(getBlockData(makeShiftId)).toMatchObject({ status: 'UNBLOCKED', bookeoIds: [], bookeoId: null });
  });

  it('does not let a legacy success callback clear a structured partial result', async () => {
    const { getBlockData } = setupWorkerDb({ blocks: { [makeShiftId]: { status: 'UNBLOCK_PARTIAL', makeStructured: true,
      operationCompleted: true, operationAction: 'DESBLOQUEAR', bookeoId: 'id2', unblockRequestIds: ['id1', 'id2'] } } });
    const res = createMockResponse();
    await saveBookeoBlockId({ method: 'POST', body: { desbloqueo: 'success', blockId: 'id1,id2', shiftId: makeShiftId } }, res);
    expect(res.body.ignored).toBe(true);
    expect(getBlockData(makeShiftId)).toMatchObject({ status: 'UNBLOCK_PARTIAL', bookeoId: 'id2' });
  });

  it('does not resurrect failures from a duplicate partial callback after a complete unlock', async () => {
    const { getBlockData } = setupWorkerDb({ blocks: { [makeShiftId]: { status: 'UNBLOCKED', makeStructured: true,
      operationCompleted: true, operationAction: 'DESBLOQUEAR', bookeoId: null, bookeoIds: [] } } });
    await saveBookeoBlockId({ method: 'POST', body: { accion: 'desbloquear', resultado: 'parcial',
      blockId: 'id1,id2', desbloqueados: ['id1'], fallidos: ['id2'], shiftId: makeShiftId } }, createMockResponse());
    expect(getBlockData(makeShiftId)).toMatchObject({ status: 'UNBLOCKED', bookeoIds: [] });
  });

  it('cancels a queued block if availability changed during debounce', async () => {
    const { getBlockData } = setupWorkerDb({ available: true });
    await bookeoModule.bookeoWebhookWorker(workerRequest());
    expect(axiosMock.post.mock.calls).toHaveLength(0);
    expect(getBlockData(makeShiftId).status).toBe('BLOCK_REQUEST_CANCELLED');
  });

  it('keeps an uncertain previous request visible if coverage changes before its retry', async () => {
    const { getBlockData } = setupWorkerDb({ available: true, blocks: { [makeShiftId]: { status: 'BLOCK_ERROR',
      operationId: 'op1', operationAction: 'BLOQUEAR', makeRequestSent: true, operationCompleted: false } } });
    await bookeoModule.bookeoWebhookWorker(workerRequest('BLOQUEAR', { operationId: 'op1' }));
    expect(axiosMock.post.mock.calls).toHaveLength(0);
    expect(getBlockData(makeShiftId)).toMatchObject({ status: 'BLOCK_ERROR', reviewRequired: true });
  });

  it('does not send an obsolete task for an older operation', async () => {
    const { getBlockData } = setupWorkerDb({ blocks: { [makeShiftId]: { status: 'BLOCK_REQUESTED', operationId: 'new-op' } } });
    expect(await bookeoModule.bookeoWebhookWorker(workerRequest('BLOQUEAR', { operationId: 'old-op' }))).toMatchObject({ ignored: true });
    expect(axiosMock.post.mock.calls).toHaveLength(0);
    expect(getBlockData(makeShiftId).operationId).toBe('new-op');
  });

  it('rejects a callback older than the current request', async () => {
    const { getBlockData } = setupWorkerDb({ blocks: { [makeShiftId]: { status: 'BLOCK_REQUESTED', operationId: 'new-op',
      operationAction: 'BLOQUEAR', operationRequestedAt: createTimestampLike('2026-03-30T12:00:00Z') } } });
    const res = createMockResponse();
    await saveBookeoBlockId({ method: 'POST', body: { accion: 'bloquear', resultado: 'bloqueado', blockId: 'old-id',
      shiftId: makeShiftId, fecha: '2026-03-30T11:58:00.000Z' } }, res);
    expect(res.body.ignored).toBe(true);
    expect(getBlockData(makeShiftId).status).toBe('BLOCK_REQUESTED');
    expect(getBlockData(makeShiftId).bookeoId).toBeUndefined();
  });

  it('does not attribute an ID to the wrong requested shift', async () => {
    const { getBlockData } = setupWorkerDb();
    axiosMock.post.mockResolvedValue({ status: 200, data: { accion: 'bloquear', resultado: 'bloqueado', blockId: 'other-id', shiftId: '2026-04-01_T2' } });
    await bookeoModule.bookeoWebhookWorker(workerRequest());
    expect(getBlockData(makeShiftId)).toMatchObject({ status: 'BLOCK_ERROR', bookeoIds: [] });
  });

  it('preserves known IDs when an unlock response belongs to another shift', async () => {
    const { getBlockData } = setupWorkerDb({ available: true, blocks: { [makeShiftId]: {
      status: 'UNBLOCK_PENDING_CONFIRM', operationId: 'op1', bookeoId: 'id1,id2'
    } } });
    axiosMock.post.mockResolvedValue({ status: 200, data: { accion: 'desbloquear', resultado: 'desbloqueado',
      shiftId: '2026-04-01_T2', blockIds: ['id1', 'id2'], desbloqueados: ['id1', 'id2'] } });
    await bookeoModule.bookeoWebhookWorker(workerRequest('DESBLOQUEAR', { operationId: 'op1' }));
    expect(getBlockData(makeShiftId)).toMatchObject({ status: 'UNBLOCK_ERROR', bookeoIds: ['id1', 'id2'] });
  });

  it('waits two hours before alerting about an ID while an unlock is requested', async () => {
    const { db, getBlockData } = setupWorkerDb({ available: true, blocks: { [makeShiftId]: {
      status: 'BLOCKED_PENDING_ID', createdAt: createTimestampLike('2026-03-30T11:00:00Z')
    } } });
    await processSlotBlocking(db, '2026-03-31', 'T2', '2026/03/31', false);
    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(taskQueueEnqueueMock).not.toHaveBeenCalled();
    expect(getBlockData(makeShiftId).lastAlertSentAt).toBeUndefined();
    vi.setSystemTime(new Date('2026-03-30T13:00:00Z'));
    await processSlotBlocking(db, '2026-03-31', 'T2', '2026/03/31', false);
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
  });

  it('waits for the morning callback rather than immediately sending a missing-ID alert', async () => {
    const shiftId = '2026-03-31_MAÑANA';
    const { db } = createBookeoDb({ guides: [{ id: 'guide-1', data: { estado: 'activo' } }],
      shiftsByPath: { ['guides/guide-1/shifts/' + shiftId]: { estado: 'LIBRE' } },
      blocks: { [shiftId]: { status: 'BLOCKED_PENDING_ID', createdAt: createTimestampLike('2026-03-30T11:00:00Z') } } });
    adminMock.getFirestore.mockImplementation(() => db);
    await bookeoModule.enqueueBookeoWebhook(shiftChange('MAÑANA'));
    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(taskQueueEnqueueMock).not.toHaveBeenCalled();
  });

  it('queues all remaining IDs in one unlock request and claims it only once', async () => {
    const { db } = setupWorkerDb({ available: true, blocks: { [makeShiftId]: { status: 'BLOCKED', bookeoId: 'id1, id2' } } });
    await Promise.all([processSlotBlocking(db, '2026-03-31', 'T2', '2026/03/31', false),
      processSlotBlocking(db, '2026-03-31', 'T2', '2026/03/31', false)]);
    expect(taskQueueEnqueueMock).toHaveBeenCalledTimes(1);
    expect(taskQueueEnqueueMock).toHaveBeenCalledWith(expect.objectContaining({ action: 'DESBLOQUEAR',
      payload: { accion: 'desbloquear', blockId: 'id1,id2', shiftId: makeShiftId }, operationId: expect.any(String) }), expect.anything());
  });

  it('reuses a legacy T1 block rather than creating a second owner in T2', async () => {
    const { getBlockData } = setupWorkerDb({ available: true, blocks: {
      '2026-03-31_T1': { status: 'BLOCKED', bookeoId: 'id1' }
    } });
    await bookeoModule.enqueueBookeoWebhook(shiftChange());
    expect(taskQueueEnqueueMock).toHaveBeenCalledWith(expect.objectContaining({ action: 'DESBLOQUEAR', shiftId: '2026-03-31_T1' }), expect.anything());
    expect(getBlockData(makeShiftId)).toBeUndefined();
  });

  it('does not automatically unlock multiple legacy owning records', async () => {
    const { getBlockData } = setupWorkerDb({ available: true, blocks: {
      '2026-03-31_T1': { status: 'BLOCKED', bookeoId: 'id1' },
      [makeShiftId]: { status: 'UNBLOCK_PENDING_CONFIRM', bookeoId: 'id2', operationId: 'op1' }
    } });
    await expect(bookeoModule.bookeoWebhookWorker(workerRequest('DESBLOQUEAR', { operationId: 'op1' }))).rejects.toThrow('reconciliación manual');
    expect(axiosMock.post.mock.calls).toHaveLength(0);
    expect(getBlockData(makeShiftId)).toMatchObject({ status: 'UNBLOCK_ERROR', bookeoId: 'id2', reviewRequired: true });
  });

  it('allows a fresh claim after a cancelled unsent request, even inside the debounce window', async () => {
    const { db } = setupWorkerDb({ blocks: { [makeShiftId]: { status: 'BLOCK_REQUEST_CANCELLED', operationCompleted: true,
      lastBlockRequestAt: createTimestampLike('2026-03-30T12:00:00Z') } } });
    expect(await claimBlockRequest(db, makeShiftId)).toBe(true);
  });

  it('prevents parallel deliveries from sending the same operation twice', async () => {
    setupWorkerDb({ blocks: { [makeShiftId]: { status: 'BLOCK_REQUESTED', operationId: 'op1', operationAction: 'BLOQUEAR' } } });
    let releasePost, notifyStarted;
    const started = new Promise(resolve => { notifyStarted = resolve; });
    axiosMock.post.mockImplementation(() => { notifyStarted(); return new Promise(resolve => { releasePost = resolve; }); });
    const req = workerRequest('BLOQUEAR', { operationId: 'op1' });
    const first = bookeoModule.bookeoWebhookWorker(req);
    await started;
    await expect(bookeoModule.bookeoWebhookWorker(req)).rejects.toThrow('ya está en ejecución');
    expect(axiosMock.post.mock.calls).toHaveLength(1);
    releasePost({ status: 200, data: { resultado: 'ya_cerrado' } });
    await first;
  });

  it.each(['BLOCK_ERROR', 'UNBLOCK_PARTIAL', 'UNBLOCK_ERROR', 'UNBLOCK_PENDING_CONFIRM'])('notifies a real unresolved %s after two hours', async status => {
    setupWorkerDb({ blocks: { [makeShiftId]: { status, fecha: '2026-03-31', createdAt: createTimestampLike('2026-03-30T08:00:00Z'),
      makeMessage: '<script>unsafe</script>', bookeoId: 'id1' } } });
    await checkPendingBookeoBlockIds();
    expect(sendEmailMock).toHaveBeenCalledWith(expect.objectContaining({ subject: '⚠️ Bookeo review pending - ' + makeShiftId }));
    expect(sendEmailMock.mock.calls[0][0].html).toContain('&lt;script&gt;unsafe&lt;/script&gt;');
  });

  it('does not consume the alert cooldown when the provider rejects the email', async () => {
    const { getBlockData } = setupWorkerDb({ blocks: { [makeShiftId]: { status: 'BLOCK_ERROR', fecha: '2026-03-31',
      createdAt: createTimestampLike('2026-03-30T08:00:00Z') } } });
    sendEmailMock.mockResolvedValue(false);
    await checkPendingBookeoBlockIds();
    expect(getBlockData(makeShiftId).lastAlertSentAt).toBeUndefined();
    sendEmailMock.mockResolvedValue(true);
    await checkPendingBookeoBlockIds();
    expect(sendEmailMock).toHaveBeenCalledTimes(2);
    expect(typeof getBlockData(makeShiftId).lastAlertSentAt).toBe('number');
  });

  it('does not add an old alert cooldown after the operation resolves during email sending', async () => {
    const { getBlockData } = setupWorkerDb({ blocks: { [makeShiftId]: { status: 'BLOCKED_PENDING_ID',
      operationId: 'op1', fecha: '2026-03-31', createdAt: createTimestampLike('2026-03-30T08:00:00Z') } } });
    sendEmailMock.mockImplementation(async () => {
      await saveBookeoBlockId({ method: 'POST', body: { accion: 'bloquear', resultado: 'ya_cerrado', shiftId: makeShiftId } }, createMockResponse());
      return true;
    });
    await checkPendingBookeoBlockIds();
    expect(getBlockData(makeShiftId)).toMatchObject({ status: 'BLOCK_NOT_NEEDED' });
    expect(getBlockData(makeShiftId).lastAlertSentAt).toBeUndefined();
  });

  it('parses an encoded JSON callback while rejecting invalid dates and slot references', async () => {
    setupWorkerDb({ blocks: { [makeShiftId]: { status: 'BLOCKED_PENDING_ID' } } });
    const valid = createMockResponse();
    await saveBookeoBlockId({ method: 'POST', body: JSON.stringify({ resultado: 'ya_cerrado', shiftId: makeShiftId }) }, valid);
    expect(valid.body.status).toBe('BLOCK_NOT_NEEDED');
    for (const body of [{ shiftId: '2026-02-31_T2' }, { shiftId: '2026-03-31_BAD' }, { shiftId: makeShiftId, date: '2026/04/01' }]) {
      const res = createMockResponse();
      await saveBookeoBlockId({ method: 'POST', body }, res);
      expect(res.statusCode).toBe(400);
    }
  });
});

const fs = require('fs');
const path = require('path');
const Module = require('module');

const adminMock = require('../__mocks__/firebase-admin');
const functionsMock = require('../__mocks__/firebase-functions');
const axiosMock = require('../__mocks__/axios');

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

function createGuideSnapshot(ref, data) {
  return {
    exists: true,
    ref,
    data: () => data
  };
}

function createOnCreateGuideDb({ guideId = 'guide-1', initialGuideDoc = {} } = {}) {
  const storedGuideDoc = { ...initialGuideDoc };
  const notifications = [];
  const batchCommits = [];
  const batchSets = [];

  const guideRef = {
    update: vi.fn(async (data) => {
      Object.assign(storedGuideDoc, data);
    }),
    get: vi.fn(async () => ({
      exists: true,
      data: () => storedGuideDoc
    })),
    delete: vi.fn(async () => undefined)
  };

  const db = {
    collection: vi.fn((name) => {
      if (name === 'notifications') {
        return {
          add: vi.fn(async (data) => {
            notifications.push(data);
          })
        };
      }

      if (name === 'guides') {
        return {
          doc: vi.fn((id) => ({
            collection: vi.fn((subName) => {
              if (subName !== 'shifts') {
                throw new Error(`Unexpected subcollection in onCreateGuide test: ${subName}`);
              }

              return {
                doc: vi.fn((shiftId) => ({
                  id: shiftId,
                  path: `guides/${id}/shifts/${shiftId}`
                }))
              };
            })
          }))
        };
      }

      throw new Error(`Unexpected collection in onCreateGuide test: ${name}`);
    }),
    batch: vi.fn(() => {
      const currentSetOps = [];
      const batch = {
        set: vi.fn((ref, data) => {
          currentSetOps.push({ ref, data });
          batchSets.push({ ref, data });
        }),
        commit: vi.fn(async () => {
          batchCommits.push(currentSetOps.slice());
        })
      };

      return batch;
    })
  };

  const event = {
    data: createGuideSnapshot(guideRef, {
      email: 'guide@example.com',
      nombre: 'Guide Test',
      defaultDisponibilidad: 'LIBRE'
    }),
    params: {
      guideId
    }
  };

  return {
    db,
    guideRef,
    event,
    notifications,
    batchCommits,
    batchSets,
    storedGuideDoc
  };
}

const taskQueueEnqueueMock = vi.fn(async () => undefined);
const vendorCostsStub = {

  sendEmail: vi.fn(async () => true),
  registerVendorCost: vi.fn(),
  calculateSalaryPreview: vi.fn(),
  generateGuideInvoices: vi.fn(),
  managerSendToGuide: vi.fn(),
  guideApproveReport: vi.fn(),
  guideRejectReport: vi.fn(),
  uploadOfficialInvoice: vi.fn(),
  checkUploadDeadlines: vi.fn(),
  manualGenerateGuideInvoices: vi.fn(),
  refreshGuideInvoice: vi.fn(),
  migrateVendorCostsToNet: vi.fn(),
  managerApproveInvoice: vi.fn(),
  managerRejectInvoice: vi.fn(),
  checkMissingCosts: vi.fn()
};

const indexModule = loadCommonJsModule('../index.js', {
  overrides: {
    dotenv: { config: () => ({}) },
    axios: axiosMock,
    'firebase-admin/app': {
      initializeApp: adminMock.initializeApp
    },
    'firebase-admin/auth': {
      getAuth: adminMock.getAuth
    },
    'firebase-admin/firestore': {
      getFirestore: adminMock.getFirestore,
      FieldValue: adminMock.FieldValue,
      Timestamp: adminMock.Timestamp
    },
    'firebase-admin/functions': {
      getFunctions: () => ({
        taskQueue: () => ({
          enqueue: taskQueueEnqueueMock
        })
      })
    },
    'firebase-functions': {
      logger: functionsMock.logger
    },
    'firebase-functions/v1': {
      runWith: () => ({
        https: {
          onCall: (handler) => handler
        }
      })
    },
    'firebase-functions/v2/https': {
      onCall: functionsMock.onCall,
      onRequest: functionsMock.onRequest,
      HttpsError: functionsMock.HttpsError
    },
    'firebase-functions/v2/firestore': {
      onDocumentCreated: functionsMock.onDocumentCreated,
      onDocumentUpdated: functionsMock.onDocumentUpdated
    },
    'firebase-functions/v2/scheduler': {
      onSchedule: functionsMock.onSchedule
    },
    'firebase-functions/v2/tasks': {
      onTaskDispatched: functionsMock.onTaskDispatched
    },
    'firebase-functions/params': {
      defineSecret: () => ({
        value: () => 'test-secret'
      })
    },
    './src/validateCalendar': {
      validateTourExists: vi.fn(async () => true)
    },
    './src/vendor-costs': vendorCostsStub,
    './src/sync-cancellations': {
      syncCancellationsParams: {},
      syncCancellationsJob: vi.fn(async () => undefined),
      manualSyncCancellations: vi.fn()
    },
    './src/second-turn-alerts': {
      checkSecondTurnAlerts: vi.fn()
    },
    './src/vendor-arrival-alerts': {
      sendVendorArrivalAlerts: vi.fn()
    },
    './src/bookeo-rate-limiting': {
      bookeoWebhookWorker: vi.fn(),
      enqueueBookeoWebhook: vi.fn(),
      freshStartBookeo: vi.fn(),
      saveBookeoBlockId: vi.fn(),
      receiveBlockIdFromMake: vi.fn(),
      checkPendingBookeoBlockIds: vi.fn()
    }
  }
});

const onCreateGuide = indexModule.onCreateGuide;

describe('onCreateGuide', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-30T12:00:00.000Z'));
    vi.clearAllMocks();
    adminMock.resetFirebaseAdminMock();
    vendorCostsStub.sendEmail.mockReset();
    vendorCostsStub.sendEmail.mockResolvedValue(true);
    taskQueueEnqueueMock.mockReset();
    taskQueueEnqueueMock.mockResolvedValue(undefined);
    functionsMock.logger.info.mockClear();
    functionsMock.logger.warn.mockClear();
    functionsMock.logger.error.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('creates the guide auth user, assigns claims, updates Firestore and sends the invitation email', async () => {
    const { db, guideRef, event } = createOnCreateGuideDb();
    const auth = {
      createUser: vi.fn(async () => ({ uid: 'uid-123', email: 'guide@example.com' })),
      deleteUser: vi.fn(async () => undefined),
      setCustomUserClaims: vi.fn(async () => undefined),
      generatePasswordResetLink: vi.fn(async () => 'https://firebase.test/reset?oobCode=abc123')
    };
    adminMock.getFirestore.mockImplementation(() => db);
    adminMock.getAuth.mockImplementation(() => auth);

    await onCreateGuide(event);

    expect(auth.createUser).toHaveBeenCalledWith({
      email: 'guide@example.com',
      emailVerified: false,
      disabled: false
    });
    expect(auth.setCustomUserClaims).toHaveBeenCalledWith('uid-123', {
      role: 'guide',
      guideId: 'guide-1'
    });
    expect(guideRef.update).toHaveBeenCalledWith({
      uid: 'uid-123',
      updatedAt: expect.any(Object)
    });
    expect(auth.generatePasswordResetLink).toHaveBeenCalledWith('guide@example.com');
    expect(vendorCostsStub.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'guide@example.com',
        subject: `Invitation - ${require('../src/brand').getBrand().name}`
      })
    );
  });

  it('deletes the guide document and alerts the manager when createUser fails before any uid exists', async () => {
    const { db, guideRef, event, batchCommits, notifications } = createOnCreateGuideDb();
    const auth = {
      createUser: vi.fn(async () => {
        throw new Error('auth/email-already-exists');
      }),
      deleteUser: vi.fn(async () => undefined),
      setCustomUserClaims: vi.fn(async () => undefined),
      generatePasswordResetLink: vi.fn(async () => 'https://firebase.test/reset?oobCode=abc123')
    };
    adminMock.getFirestore.mockImplementation(() => db);
    adminMock.getAuth.mockImplementation(() => auth);

    await onCreateGuide(event);

    expect(auth.deleteUser).not.toHaveBeenCalled();
    expect(guideRef.delete).toHaveBeenCalledTimes(1);
    expect(batchCommits).toHaveLength(0);
    expect(vendorCostsStub.sendEmail).toHaveBeenCalledTimes(1);
    expect(vendorCostsStub.sendEmail.mock.calls[0][0]).toMatchObject({
      to: 'manager@example.com',
      subject: '⚠️ Error creating guide - guide@example.com'
    });
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({
      guiaId: 'guide-1',
      status: 'failed',
      errorMessage: 'auth/email-already-exists'
    });
  });

  it('deletes the Auth user and the guide document when a later step fails with a uid already created', async () => {
    const { db, guideRef, event, batchCommits } = createOnCreateGuideDb();
    const auth = {
      createUser: vi.fn(async () => ({ uid: 'uid-late-fail', email: 'guide@example.com' })),
      deleteUser: vi.fn(async () => undefined),
      setCustomUserClaims: vi.fn(async () => undefined),
      generatePasswordResetLink: vi.fn(async () => {
        throw new Error('link generation failed');
      })
    };
    adminMock.getFirestore.mockImplementation(() => db);
    adminMock.getAuth.mockImplementation(() => auth);

    await onCreateGuide(event);

    expect(guideRef.update).toHaveBeenCalledWith({
      uid: 'uid-late-fail',
      updatedAt: expect.any(Object)
    });
    expect(auth.deleteUser).toHaveBeenCalledWith('uid-late-fail');
    expect(guideRef.delete).toHaveBeenCalledTimes(1);
    expect(vendorCostsStub.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'manager@example.com'
      })
    );
    expect(batchCommits).toHaveLength(0);
  });

  it('enqueues a retry task when demo inbox write returns false without deleting the guide or Auth user', async () => {
    const { db, guideRef, event, batchCommits } = createOnCreateGuideDb();
    const auth = {
      createUser: vi.fn(async () => ({ uid: 'uid-email-false', email: 'guide@example.com' })),
      deleteUser: vi.fn(async () => undefined),
      setCustomUserClaims: vi.fn(async () => undefined),
      generatePasswordResetLink: vi.fn(async () => 'https://firebase.test/reset?oobCode=retry123')
    };
    vendorCostsStub.sendEmail.mockResolvedValue(false);
    adminMock.getFirestore.mockImplementation(() => db);
    adminMock.getAuth.mockImplementation(() => auth);

    await onCreateGuide(event);

    expect(taskQueueEnqueueMock).toHaveBeenCalledTimes(1);
    expect(taskQueueEnqueueMock).toHaveBeenCalledWith(
      {
        guideId: 'guide-1',
        email: 'guide@example.com',
        nombre: 'Guide Test'
      },
      {
        scheduleDelaySeconds: 300,
        dispatchDeadlineSeconds: 600
      }
    );
    expect(guideRef.delete).not.toHaveBeenCalled();
    expect(auth.deleteUser).not.toHaveBeenCalled();
    expect(guideRef.update).toHaveBeenNthCalledWith(2, {
      emailPending: true,
      emailFailed: expect.any(Object),
      updatedAt: expect.any(Object)
    });
    expect(batchCommits).toHaveLength(3);
  });

  it('generates shifts for 3 months on the happy path', async () => {
    const { db, event, batchCommits } = createOnCreateGuideDb();
    const auth = {
      createUser: vi.fn(async () => ({ uid: 'uid-shifts', email: 'guide@example.com' })),
      deleteUser: vi.fn(async () => undefined),
      setCustomUserClaims: vi.fn(async () => undefined),
      generatePasswordResetLink: vi.fn(async () => 'https://firebase.test/reset?oobCode=abc123')
    };
    adminMock.getFirestore.mockImplementation(() => db);
    adminMock.getAuth.mockImplementation(() => auth);

    await onCreateGuide(event);

    expect(db.batch).toHaveBeenCalledTimes(3);
    expect(batchCommits).toHaveLength(3);
  });

  it('does nothing for a guide seeded by the nightly demo reset (guides/{id}.seedDemo === true)', async () => {
    const { db, guideRef } = createOnCreateGuideDb();
    const auth = {
      createUser: vi.fn(async () => ({ uid: 'uid-should-not-be-created' })),
      deleteUser: vi.fn(async () => undefined),
      setCustomUserClaims: vi.fn(async () => undefined),
      generatePasswordResetLink: vi.fn(async () => 'https://firebase.test/reset?oobCode=abc123')
    };
    adminMock.getFirestore.mockImplementation(() => db);
    adminMock.getAuth.mockImplementation(() => auth);

    const seedEvent = {
      data: createGuideSnapshot(guideRef, {
        email: 'demo-guide-1@example.com',
        nombre: 'Demo Guide',
        defaultDisponibilidad: 'LIBRE',
        seedDemo: true
      }),
      params: { guideId: 'demo-guide-1' }
    };

    await onCreateGuide(seedEvent);

    expect(auth.createUser).not.toHaveBeenCalled();
    expect(auth.generatePasswordResetLink).not.toHaveBeenCalled();
    expect(guideRef.update).not.toHaveBeenCalled();
    expect(db.batch).not.toHaveBeenCalled();
    expect(vendorCostsStub.sendEmail).not.toHaveBeenCalled();
    expect(functionsMock.logger.info.mock.calls).toContainEqual(
      ['onCreateGuide: seeded demo guide, nothing to do', { guideId: 'demo-guide-1' }]
    );
  });
});

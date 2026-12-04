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

const resendInvitation = indexModule.resendInvitation;

describe('resendInvitation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    adminMock.resetFirebaseAdminMock();
    vendorCostsStub.sendEmail.mockReset();
    vendorCostsStub.sendEmail.mockResolvedValue(true);
    functionsMock.logger.info.mockClear();
    functionsMock.logger.warn.mockClear();
    functionsMock.logger.error.mockClear();
    adminMock.getFirestore.mockImplementation(() => ({
      collection: vi.fn(() => ({
        add: vi.fn(async () => undefined)
      }))
    }));
  });

  it('resends the invitation for a manager when the guide exists in Firebase Auth', async () => {
    const auth = {
      getUserByEmail: vi.fn(async (email) => ({ uid: 'uid-1', email })),
      generatePasswordResetLink: vi.fn(async () => 'https://firebase.test/reset?oobCode=resend123')
    };
    adminMock.getAuth.mockImplementation(() => auth);

    const result = await resendInvitation({
      data: { email: 'guide@example.com' },
      auth: {
        token: {
          role: 'manager'
        }
      }
    });

    expect(result).toEqual({
      success: true,
      message: 'Invitación reenviada correctamente'
    });
    expect(auth.getUserByEmail).toHaveBeenCalledWith('guide@example.com');
    expect(auth.generatePasswordResetLink).toHaveBeenCalledWith('guide@example.com');
    expect(vendorCostsStub.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'guide@example.com',
        subject: `New invitation - ${require('../src/brand').getBrand().name}`
      })
    );
    expect(vendorCostsStub.sendEmail.mock.calls[0][0].html).toContain('/set-password.html?mode=resetPassword&oobCode=resend123');
  });

  it('throws permission-denied when the caller is not a manager', async () => {
    await expect(
      resendInvitation({
        data: { email: 'guide@example.com' },
        auth: {
          token: {
            role: 'guide'
          }
        }
      })
    ).rejects.toMatchObject({
      code: 'permission-denied',
      message: 'Solo los managers pueden reenviar invitaciones.'
    });
  });

  it('wraps a missing Firebase Auth user as an internal error in the current implementation', async () => {
    const auth = {
      getUserByEmail: vi.fn(async () => {
        throw new Error('auth/user-not-found');
      }),
      generatePasswordResetLink: vi.fn(async () => 'https://firebase.test/reset?oobCode=unused')
    };
    adminMock.getAuth.mockImplementation(() => auth);

    await expect(
      resendInvitation({
        data: { email: 'missing@example.com' },
        auth: {
          token: {
            role: 'manager'
          }
        }
      })
    ).rejects.toMatchObject({
      code: 'internal',
      message: 'Error: Usuario no encontrado'
    });
  });

  it('throws an internal HttpsError when sendEmail rejects', async () => {
    const auth = {
      getUserByEmail: vi.fn(async (email) => ({ uid: 'uid-2', email })),
      generatePasswordResetLink: vi.fn(async () => 'https://firebase.test/reset?oobCode=brokenmail')
    };
    adminMock.getAuth.mockImplementation(() => auth);
    vendorCostsStub.sendEmail.mockRejectedValueOnce(new Error('Demo inbox unavailable'));

    await expect(
      resendInvitation({
        data: { email: 'guide@example.com' },
        auth: {
          token: {
            role: 'manager'
          }
        }
      })
    ).rejects.toMatchObject({
      code: 'internal',
      message: 'Error: Demo inbox unavailable'
    });
  });
});

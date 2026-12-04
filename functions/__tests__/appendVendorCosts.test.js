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

function wrapHandler(configOrHandler, maybeHandler) {
  return typeof configOrHandler === 'function' ? configOrHandler : maybeHandler;
}

function createSnapshot({ id = 'mock-doc', data = {}, exists = true, ref = null } = {}) {
  return {
    id,
    exists,
    ref,
    data: () => data
  };
}

function createAppendDb({
  existingDocId = 'doc-1',
  existingDocData = {},
  managerGuideExists = true
} = {}) {
  const vendorCostRef = {
    get: vi.fn(async () =>
      createSnapshot({
        id: existingDocId,
        exists: true,
        data: existingDocData
      })
    ),
    update: vi.fn(async () => undefined)
  };

  const managerGuideRef = {
    get: vi.fn(async () =>
      createSnapshot({
        id: existingDocData.guideId || 'guide-1',
        exists: managerGuideExists,
        data: { estado: 'activo' }
      })
    )
  };

  const db = {
    collection: vi.fn((name) => {
      if (name === 'vendor_costs') {
        return {
          doc: vi.fn((id) => {
            if (id !== existingDocId) {
              return {
                get: vi.fn(async () => createSnapshot({ id, exists: false, data: {} })),
                update: vi.fn(async () => undefined)
              };
            }
            return vendorCostRef;
          })
        };
      }

      if (name === 'guides') {
        return {
          doc: vi.fn(() => managerGuideRef)
        };
      }

      return {
        doc: vi.fn(() => ({
          get: vi.fn(async () => createSnapshot({ exists: false, data: {} })),
          update: vi.fn(async () => undefined)
        }))
      };
    })
  };

  return { db, vendorCostRef, managerGuideRef };
}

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
          enqueue: async () => undefined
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
      receiveBlockIdFromMake: vi.fn()
    }
  }
});

const appendVendorCosts = indexModule.appendVendorCosts;

describe('appendVendorCosts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    adminMock.resetFirebaseAdminMock();
    vendorCostsStub.sendEmail.mockClear();
    functionsMock.logger.info.mockClear();
    functionsMock.logger.warn.mockClear();
    functionsMock.logger.error.mockClear();
  });

  it('appends vendors for an authenticated guide and recalculates totalVendors', async () => {
    const existingDocData = {
      guideId: 'guide-1',
      editedByManager: false,
      editHistory: [],
      vendors: [
        { vendorId: 'v-1', vendorName: 'A', importe: 10.1, ticketUrl: 'u1', driveFileId: 'd1' }
      ]
    };
    const { db, vendorCostRef } = createAppendDb({ existingDocData });
    adminMock.getFirestore.mockImplementation(() => db);

    const result = await appendVendorCosts(
      {
        existingDocId: 'doc-1',
        vendors: [
          { vendorId: 'v-2', vendorName: 'B', importe: 12.34, ticketUrl: 'u2', driveFileId: 'd2' }
        ]
      },
      {
        auth: {
          token: {
            role: 'guide',
            guideId: 'guide-1'
          }
        }
      }
    );

    expect(result).toMatchObject({
      success: true,
      existingDocId: 'doc-1',
      totalVendors: 22.44,
      vendorsCount: 2
    });
    expect(vendorCostRef.update).toHaveBeenCalledTimes(1);
    expect(vendorCostRef.update).toHaveBeenCalledWith({
      vendors: [
        { vendorId: 'v-1', vendorName: 'A', importe: 10.1, ticketUrl: 'u1', driveFileId: 'd1' },
        { vendorId: 'v-2', vendorName: 'B', importe: 12.34, ticketUrl: 'u2', driveFileId: 'd2' }
      ],
      totalVendors: 22.44,
      updatedAt: expect.any(Object)
    });
  });

  it('allows a manager with a valid data.guideId to append vendors', async () => {
    const existingDocData = {
      guideId: 'guide-9',
      editedByManager: false,
      editHistory: [],
      vendors: [
        { vendorId: 'v-10', vendorName: 'Old', importe: 15, ticketUrl: 'u10', driveFileId: 'd10' }
      ]
    };
    const { db, vendorCostRef, managerGuideRef } = createAppendDb({
      existingDocId: 'existing-9',
      existingDocData,
      managerGuideExists: true
    });
    adminMock.getFirestore.mockImplementation(() => db);

    const result = await appendVendorCosts(
      {
        guideId: 'guide-9',
        existingDocId: 'existing-9',
        vendors: [
          { vendorId: 'v-11', vendorName: 'New', importe: 25.5, ticketUrl: 'u11', driveFileId: 'd11' }
        ]
      },
      {
        auth: {
          token: {
            role: 'manager'
          }
        }
      }
    );

    expect(result.totalVendors).toBe(40.5);
    expect(managerGuideRef.get).toHaveBeenCalledTimes(1);
    expect(vendorCostRef.update).toHaveBeenCalledWith({
      vendors: [
        { vendorId: 'v-10', vendorName: 'Old', importe: 15, ticketUrl: 'u10', driveFileId: 'd10' },
        { vendorId: 'v-11', vendorName: 'New', importe: 25.5, ticketUrl: 'u11', driveFileId: 'd11' }
      ],
      totalVendors: 40.5,
      updatedAt: expect.any(Object)
    });
  });

  it('throws unauthenticated when the user is not authenticated', async () => {
    await expect(
      appendVendorCosts(
        { existingDocId: 'doc-1', vendors: [] },
        { auth: null }
      )
    ).rejects.toMatchObject({
      code: 'unauthenticated',
      message: 'Must be authenticated'
    });
  });

  it('throws unauthenticated when the role is not guide or manager', async () => {
    await expect(
      appendVendorCosts(
        { existingDocId: 'doc-1', vendors: [] },
        {
          auth: {
            token: {
              role: 'auditor',
              guideId: 'guide-1'
            }
          }
        }
      )
    ).rejects.toMatchObject({
      code: 'unauthenticated',
      message: 'Must be authenticated'
    });
  });

  it('throws not-found when a manager passes a non-existent guideId', async () => {
    const existingDocData = {
      guideId: 'guide-404',
      editedByManager: false,
      editHistory: [],
      vendors: []
    };
    const { db, vendorCostRef } = createAppendDb({
      existingDocId: 'doc-404',
      existingDocData,
      managerGuideExists: false
    });
    adminMock.getFirestore.mockImplementation(() => db);

    await expect(
      appendVendorCosts(
        {
          guideId: 'guide-404',
          existingDocId: 'doc-404',
          vendors: [
            { vendorId: 'v-1', vendorName: 'X', importe: 8, ticketUrl: 'ux', driveFileId: 'dx' }
          ]
        },
        {
          auth: {
            token: {
              role: 'manager'
            }
          }
        }
      )
    ).rejects.toMatchObject({
      code: 'not-found',
      message: 'Guide not found for guideId: guide-404'
    });

    expect(vendorCostRef.update).not.toHaveBeenCalled();
  });

  it('throws invalid-argument before any write when importe is less than or equal to zero', async () => {
    const collectionSpy = vi.fn();
    adminMock.getFirestore.mockImplementation(() => ({
      collection: collectionSpy
    }));

    await expect(
      appendVendorCosts(
        {
          existingDocId: 'doc-1',
          vendors: [
            { vendorId: 'v-1', vendorName: 'Bad', importe: 0, ticketUrl: 'u', driveFileId: 'd' }
          ]
        },
        {
          auth: {
            token: {
              role: 'guide',
              guideId: 'guide-1'
            }
          }
        }
      )
    ).rejects.toMatchObject({
      code: 'invalid-argument',
      message: 'vendors[0].importe must be a number greater than 0'
    });

    expect(collectionSpy).not.toHaveBeenCalled();
  });

  it('throws invalid-argument before any write when required vendor fields are missing', async () => {
    const collectionSpy = vi.fn();
    adminMock.getFirestore.mockImplementation(() => ({
      collection: collectionSpy
    }));

    await expect(
      appendVendorCosts(
        {
          existingDocId: 'doc-1',
          vendors: [
            { vendorId: 'v-1', importe: 12.5, ticketUrl: '', driveFileId: 'd' }
          ]
        },
        {
          auth: {
            token: {
              role: 'guide',
              guideId: 'guide-1'
            }
          }
        }
      )
    ).rejects.toMatchObject({
      code: 'invalid-argument',
      message: 'vendors[0].vendorName is required'
    });

    expect(collectionSpy).not.toHaveBeenCalled();
  });
});

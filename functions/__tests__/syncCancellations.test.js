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

function createSnapshot({ id, data, exists = true, ref = null }) {
  return {
    id,
    exists,
    ref,
    data: () => data
  };
}

function createShiftQuery(shifts) {
  const filters = [];
  return {
    where(field, op, value) {
      filters.push({ field, op, value });
      return this;
    },
    async get() {
      const filtered = shifts.filter((shift) =>
        filters.every(({ field, op, value }) => {
          if (op === '>=') return shift.data[field] >= value;
          if (op === '==') return shift.data[field] === value;
          return true;
        })
      );

      const docs = filtered.map((shift) =>
        createSnapshot({
          id: shift.id,
          data: shift.data,
          ref: shift.ref
        })
      );

      return {
        empty: docs.length === 0,
        size: docs.length,
        docs,
        forEach(callback) {
          docs.forEach(callback);
        }
      };
    }
  };
}

function createSyncDb({ guides = [], shiftsByGuide = {} } = {}) {
  const batchCommits = [];

  const guideDocs = guides.map((guide) => ({
    id: guide.id,
    data: guide.data,
    ref: {
      id: guide.id,
      path: `guides/${guide.id}`
    }
  }));

  const guideShiftStore = new Map();
  Object.entries(shiftsByGuide).forEach(([guideId, shifts]) => {
    guideShiftStore.set(
      guideId,
      shifts.map((shift) => {
        const ref = {
          id: shift.id,
          path: `guides/${guideId}/shifts/${shift.id}`
        };
        return {
          id: shift.id,
          data: { ...shift.data },
          ref
        };
      })
    );
  });

  const db = {
    collection: vi.fn((name) => {
      if (name !== 'guides') {
        throw new Error(`Unexpected collection in sync cancellations test: ${name}`);
      }

      return {
        where: vi.fn(() => ({
          async get() {
            return {
              empty: guideDocs.length === 0,
              size: guideDocs.length,
              docs: guideDocs.map((guide) => ({
                id: guide.id,
                data: () => guide.data,
                ref: guide.ref
              })),
              forEach(callback) {
                guideDocs.forEach((guide) =>
                  callback({
                    id: guide.id,
                    data: () => guide.data,
                    ref: guide.ref
                  })
                );
              }
            };
          }
        })),
        doc: vi.fn((guideId) => ({
          collection: vi.fn((subName) => {
            if (subName !== 'shifts') {
              throw new Error(`Unexpected subcollection: ${subName}`);
            }
            return createShiftQuery(guideShiftStore.get(guideId) || []);
          })
        }))
      };
    }),
    batch: vi.fn(() => {
      const updates = [];
      return {
        update(ref, data) {
          updates.push({ ref, data });
        },
        async commit() {
          batchCommits.push(updates.slice());
        }
      };
    })
  };

  return { db, batchCommits };
}

const fetchMock = vi.fn();

const syncModule = loadCommonJsModule('../src/sync-cancellations.js', {
  appendCode: 'module.exports.__test_runSyncCancellations = runSyncCancellations;',
  overrides: {
    'firebase-functions': {
      logger: functionsMock.logger
    },
    'firebase-functions/v2/scheduler': {
      onSchedule: (configOrHandler, maybeHandler) =>
        typeof configOrHandler === 'function' ? configOrHandler : maybeHandler
    },
    'firebase-functions/v2/https': {
      onCall: (configOrHandler, maybeHandler) =>
        typeof configOrHandler === 'function' ? configOrHandler : maybeHandler,
      HttpsError: functionsMock.HttpsError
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

const runSyncCancellations = syncModule.__test_runSyncCancellations;

describe('sync-cancellations', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-30T09:00:00.000Z'));
    vi.clearAllMocks();
    adminMock.resetFirebaseAdminMock();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    functionsMock.logger.info.mockClear();
    functionsMock.logger.warn.mockClear();
    functionsMock.logger.error.mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('releases an assigned shift when Apps Script reports the event as cancelled', async () => {
    const { db, batchCommits } = createSyncDb({
      guides: [
        { id: 'guide-1', data: { estado: 'activo', nombre: 'Ana' } }
      ],
      shiftsByGuide: {
        'guide-1': [
          {
            id: '2026-03-31_T1',
            data: {
              fecha: '2026-03-31',
              estado: 'ASIGNADO',
              eventId: 'evt-1',
              slot: 'T1',
              tourName: 'Tapas Tour',
              startTime: '17:15'
            }
          }
        ]
      }
    });
    adminMock.getFirestore.mockImplementation(() => db);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        results: {
          'evt-1': 'cancelled'
        }
      })
    });

    const result = await runSyncCancellations();

    expect(result).toMatchObject({
      processed: 1,
      cancelled: 1,
      backfilled: 0
    });
    expect(batchCommits).toHaveLength(1);
    expect(batchCommits[0][0]).toMatchObject({
      ref: expect.objectContaining({ id: '2026-03-31_T1' }),
      data: expect.objectContaining({
        estado: 'LIBRE',
        cancellationReason: 'Sync: Event is cancelled'
      })
    });
    expect(batchCommits[0][0].data.eventId).toEqual(expect.objectContaining({ __type: 'delete' }));
  });

  it('releases the shift when Apps Script returns NOT_FOUND for the event', async () => {
    const { db, batchCommits } = createSyncDb({
      guides: [
        { id: 'guide-1', data: { estado: 'activo', nombre: 'Ana' } }
      ],
      shiftsByGuide: {
        'guide-1': [
          {
            id: '2026-03-31_T2',
            data: {
              fecha: '2026-03-31',
              estado: 'ASIGNADO',
              eventId: 'evt-missing',
              slot: 'T2',
              tourName: 'Wine Tour',
              startTime: '18:15'
            }
          }
        ]
      }
    });
    adminMock.getFirestore.mockImplementation(() => db);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        results: {
          'evt-missing': 'NOT_FOUND'
        }
      })
    });

    const result = await runSyncCancellations();

    expect(result.cancelled).toBe(1);
    expect(batchCommits).toHaveLength(1);
    expect(batchCommits[0][0].data.cancellationReason).toBe('Sync: Event is NOT_FOUND');
    expect(batchCommits[0][0].data.estado).toBe('LIBRE');
  });

  it('does not modify the shift when the remote event is still active', async () => {
    const { db, batchCommits } = createSyncDb({
      guides: [
        { id: 'guide-1', data: { estado: 'activo', nombre: 'Ana' } }
      ],
      shiftsByGuide: {
        'guide-1': [
          {
            id: '2026-03-31_T3',
            data: {
              fecha: '2026-03-31',
              estado: 'ASIGNADO',
              eventId: 'evt-active',
              slot: 'T3',
              tourName: 'Evening Tour',
              startTime: '19:15'
            }
          }
        ]
      }
    });
    adminMock.getFirestore.mockImplementation(() => db);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        results: {
          'evt-active': 'confirmed'
        }
      })
    });

    const result = await runSyncCancellations();

    expect(result).toMatchObject({
      processed: 1,
      cancelled: 0,
      backfilled: 0
    });
    expect(batchCommits).toHaveLength(0);
  });

  it('continues with the next batch when Apps Script times out on a previous batch', async () => {
    const manyShifts = Array.from({ length: 41 }, (_, index) => ({
      id: `2026-03-31_T${index + 1}`,
      data: {
        fecha: '2026-03-31',
        estado: 'ASIGNADO',
        eventId: `evt-${index}`,
        slot: 'T1',
        tourName: `Tour ${index}`,
        startTime: '17:15'
      }
    }));
    const { db, batchCommits } = createSyncDb({
      guides: [
        { id: 'guide-1', data: { estado: 'activo', nombre: 'Ana' } }
      ],
      shiftsByGuide: {
        'guide-1': manyShifts
      }
    });
    adminMock.getFirestore.mockImplementation(() => db);
    fetchMock
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          success: true,
          results: {
            'evt-40': 'cancelled'
          }
        })
      });

    const result = await runSyncCancellations();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      processed: 41,
      cancelled: 1,
      backfilled: 0
    });
    expect(batchCommits).toHaveLength(1);
    expect(batchCommits[0][0].ref.id).toBe('2026-03-31_T41');
    expect(functionsMock.logger.error.mock.calls).toContainEqual([
      'Error processing batch',
      { error: 'timeout' }
    ]);
  });

  it('does not call Apps Script when there are no assigned shifts to check', async () => {
    const { db, batchCommits } = createSyncDb({
      guides: [
        { id: 'guide-1', data: { estado: 'activo', nombre: 'Ana' } }
      ],
      shiftsByGuide: {
        'guide-1': []
      }
    });
    adminMock.getFirestore.mockImplementation(() => db);

    const result = await runSyncCancellations();

    expect(result).toMatchObject({
      processed: 0,
      cancelled: 0
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(batchCommits).toHaveLength(0);
  });
});

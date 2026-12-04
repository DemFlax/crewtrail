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

function createTimestampLike(dateLike) {
  const ms = new Date(dateLike).getTime();
  return {
    toMillis: () => ms,
    toDate: () => new Date(ms)
  };
}

function normalizeFirestoreValue(value) {
  if (value && typeof value.toMillis === 'function') {
    return value.toMillis();
  }

  return value;
}

function applyFirestorePatch(existing, patch) {
  const next = { ...(existing || {}) };

  Object.entries(patch).forEach(([key, value]) => {
    if (value && value.__type === 'delete') {
      delete next[key];
      return;
    }

    if (value && value.__type === 'serverTimestamp') {
      next[key] = createTimestampLike(Date.now());
      return;
    }

    next[key] = value;
  });

  return next;
}

function createSnapshot(ref, data) {
  return {
    id: ref.id,
    ref,
    exists: data !== undefined,
    data: () => data || {}
  };
}

function createQuerySnapshot(docs) {
  return {
    empty: docs.length === 0,
    size: docs.length,
    docs,
    forEach(callback) {
      docs.forEach(callback);
    }
  };
}

function createMemoryFirestore(seedDocs = {}) {
  const store = new Map(
    Object.entries(seedDocs).map(([docPath, data]) => [docPath, { ...data }])
  );
  let autoIdCounter = 1;

  function listCollectionDocs(collectionPath) {
    const prefix = `${collectionPath}/`;

    return Array.from(store.entries())
      .filter(([docPath]) => {
        if (!docPath.startsWith(prefix)) return false;
        return docPath.slice(prefix.length).split('/').length === 1;
      })
      .map(([docPath, data]) => ({ path: docPath, data }));
  }

  function setDoc(docPath, data, options = {}) {
    const previous = options.merge ? store.get(docPath) || {} : {};
    store.set(docPath, applyFirestorePatch(previous, data));
  }

  function updateDoc(docPath, data) {
    const previous = store.get(docPath) || {};
    store.set(docPath, applyFirestorePatch(previous, data));
  }

  function deleteDoc(docPath) {
    store.delete(docPath);
  }

  function makeDocRef(docPath) {
    const ref = {
      id: docPath.split('/').pop(),
      path: docPath,
      collection: vi.fn((name) => makeCollectionRef(`${docPath}/${name}`)),
      get: vi.fn(async () => createSnapshot(ref, store.get(docPath))),
      set: vi.fn(async (data, options = {}) => {
        setDoc(docPath, data, options);
      }),
      update: vi.fn(async (data) => {
        updateDoc(docPath, data);
      }),
      delete: vi.fn(async () => {
        deleteDoc(docPath);
      })
    };

    return ref;
  }

  function matchesFilters(docData, filters) {
    return filters.every(({ field, op, value }) => {
      const current = normalizeFirestoreValue(docData[field]);
      const expected = normalizeFirestoreValue(value);

      if (op === '==') return current === expected;
      if (op === '<=') return current <= expected;
      if (op === '>=') return current >= expected;

      throw new Error(`Unsupported operator in test query: ${op}`);
    });
  }

  function makeQuery(collectionPath, filters = [], limitValue = null) {
    const queryApi = {
      where: vi.fn((field, op, value) =>
        makeQuery(collectionPath, [...filters, { field, op, value }], limitValue)
      ),
      limit: vi.fn((nextLimit) => makeQuery(collectionPath, filters, nextLimit)),
      orderBy: vi.fn(() => queryApi),
      get: vi.fn(async () => {
        let docs = listCollectionDocs(collectionPath)
          .filter(({ data }) => matchesFilters(data, filters))
          .map(({ path: docPath, data }) => createSnapshot(makeDocRef(docPath), data));

        if (limitValue !== null) {
          docs = docs.slice(0, limitValue);
        }

        return createQuerySnapshot(docs);
      })
    };

    return queryApi;
  }

  function makeCollectionRef(collectionPath) {
    const queryApi = makeQuery(collectionPath);

    return {
      path: collectionPath,
      doc: vi.fn((id) => makeDocRef(`${collectionPath}/${id || `auto-${autoIdCounter++}`}`)),
      add: vi.fn(async (data) => {
        const ref = makeDocRef(`${collectionPath}/auto-${autoIdCounter++}`);
        await ref.set(data);
        return ref;
      }),
      where: queryApi.where,
      limit: queryApi.limit,
      orderBy: queryApi.orderBy,
      get: queryApi.get
    };
  }

  function applyOperation(operation) {
    if (operation.type === 'update') {
      updateDoc(operation.ref.path, operation.data);
      return;
    }

    if (operation.type === 'set') {
      setDoc(operation.ref.path, operation.data, operation.options);
      return;
    }

    if (operation.type === 'delete') {
      deleteDoc(operation.ref.path);
    }
  }

  const db = {
    collection: vi.fn((name) => makeCollectionRef(name)),
    batch: vi.fn(() => {
      const operations = [];
      const batch = {
        update: vi.fn((ref, data) => {
          operations.push({ type: 'update', ref, data });
          return batch;
        }),
        commit: vi.fn(async () => {
          operations.forEach(applyOperation);
        })
      };

      return batch;
    }),
    runTransaction: vi.fn(async (handler) => {
      const operations = [];
      const transaction = {
        get: vi.fn(async (ref) => ref.get()),
        update: vi.fn((ref, data) => {
          operations.push({ type: 'update', ref, data });
        }),
        set: vi.fn((ref, data, options = {}) => {
          operations.push({ type: 'set', ref, data, options });
        }),
        delete: vi.fn((ref) => {
          operations.push({ type: 'delete', ref });
        })
      };

      const result = await handler(transaction);
      operations.forEach(applyOperation);
      return result;
    }),
    __getDoc(docPath) {
      return store.get(docPath);
    },
    __setDoc(docPath, data) {
      store.set(docPath, { ...data });
    }
  };

  return db;
}

function guidePath(guideId) {
  return `guides/${guideId}`;
}

function shiftPath(guideId, fecha, slot) {
  return `guides/${guideId}/shifts/${fecha}_${slot}`;
}

function offerPath(offerId) {
  return `trade_offers/${offerId}`;
}

function createGuideDoc({ nombre, email, estado = 'activo' }) {
  return { nombre, email, estado };
}

function createShiftDoc({
  fecha,
  slot,
  estado,
  eventId = null,
  tourName = null,
  startTime = null,
  updatedAt = createTimestampLike('2026-02-01T10:00:00.000Z')
}) {
  const shift = {
    fecha,
    slot,
    estado,
    updatedAt
  };

  if (eventId !== null) shift.eventId = eventId;
  if (tourName !== null) shift.tourName = tourName;
  if (startTime !== null) shift.startTime = startTime;

  return shift;
}

function createOfferDoc({
  type = 'GIVEAWAY',
  status = 'OPEN',
  offerGuideId = 'guide-a',
  offerGuideName = 'Guide A',
  offerGuideEmail = 'guide-a@example.com',
  offerShiftDate = '2026-02-10',
  offerShiftSlot = 'MAÑANA',
  offerEventId = 'event-a',
  offerTourName = 'Tour A',
  claimGuideId = null,
  claimGuideName = null,
  claimGuideEmail = null,
  claimShiftDate = null,
  claimShiftSlot = null,
  claimEventId = null,
  claimTourName = null,
  expiresAt = createTimestampLike('2026-02-07T23:00:00.000Z'),
  createdAt = createTimestampLike('2026-02-01T10:00:00.000Z'),
  updatedAt = createTimestampLike('2026-02-01T10:00:00.000Z'),
  completedAt = null
} = {}) {
  return {
    type,
    status,
    offerGuideId,
    offerGuideName,
    offerGuideEmail,
    offerShiftDate,
    offerShiftSlot,
    offerEventId,
    offerTourName,
    claimGuideId,
    claimGuideName,
    claimGuideEmail,
    claimShiftDate,
    claimShiftSlot,
    claimEventId,
    claimTourName,
    expiresAt,
    createdAt,
    updatedAt,
    completedAt
  };
}

function makeGuideRequest({ guideId = 'guide-a', role = 'guide', uid = guideId, data = {} } = {}) {
  return {
    auth: {
      uid,
      token: {
        role,
        guideId
      }
    },
    data
  };
}

function resetAxiosMock() {
  axiosMock.get.mock.calls = [];
  axiosMock.get.mockImplementation(async () => ({
    data: {},
    status: 200,
    statusText: 'OK'
  }));
}

const TimestampMock = {
  now: vi.fn(() => createTimestampLike(Date.now())),
  fromDate: vi.fn((date) => createTimestampLike(date))
};

const sharedModule = loadCommonJsModule('../src/shared.js', {
  overrides: {
    axios: axiosMock
  }
});

const tradesModule = loadCommonJsModule('../src/trades.js', {
  appendCode: `
    module.exports.__private = {
      getBloqueSlots,
      validateBlockAvailability,
      _executeTradeTransaction
    };
  `,
  overrides: {
    './shared': sharedModule,
    'firebase-functions': {
      logger: functionsMock.logger
    },
    'firebase-functions/v2/https': {
      onCall: functionsMock.onCall,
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
      FieldValue: adminMock.FieldValue,
      Timestamp: TimestampMock
    }
  }
});

const createTradeOffer = tradesModule.createTradeOffer;
const claimTradeOffer = tradesModule.claimTradeOffer;
const cancelTradeOffer = tradesModule.cancelTradeOffer;
const expireTradeOffers = tradesModule.expireTradeOffers;
const { getBloqueSlots } = tradesModule.__private;

describe('trades', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-02-01T10:00:00.000Z'));
    vi.clearAllMocks();
    adminMock.resetFirebaseAdminMock();
    resetAxiosMock();
    functionsMock.logger.info.mockClear();
    functionsMock.logger.warn.mockClear();
    functionsMock.logger.error.mockClear();
    TimestampMock.now.mockClear();
    TimestampMock.fromDate.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('createTradeOffer', () => {
    it('creates a GIVEAWAY offer with valid data, OPEN status, correct expiresAt, and returns offerId', async () => {
      const db = createMemoryFirestore({
        [guidePath('guide-a')]: createGuideDoc({
          nombre: 'Guide A',
          email: 'guide-a@example.com'
        }),
        [shiftPath('guide-a', '2026-02-10', 'MAÑANA')]: createShiftDoc({
          fecha: '2026-02-10',
          slot: 'MAÑANA',
          estado: 'ASIGNADO',
          eventId: 'event-a',
          tourName: 'Tour A',
          startTime: '09:00'
        })
      });
      adminMock.getFirestore.mockImplementation(() => db);

      const result = await createTradeOffer(
        makeGuideRequest({
          guideId: 'guide-a',
          data: {
            type: 'GIVEAWAY',
            shiftDate: '2026-02-10',
            shiftSlot: 'MAÑANA'
          }
        })
      );

      const savedOffer = db.__getDoc(offerPath(result.offerId));
      expect(result.offerId).toBe('auto-1');
      expect(savedOffer).toMatchObject({
        type: 'GIVEAWAY',
        status: 'OPEN',
        offerGuideId: 'guide-a',
        offerGuideName: 'Guide A',
        offerGuideEmail: 'guide-a@example.com',
        offerShiftDate: '2026-02-10',
        offerShiftSlot: 'MAÑANA',
        offerEventId: 'event-a',
        offerTourName: 'Tour A',
        claimGuideId: null,
        claimShiftDate: null,
        claimShiftSlot: null,
        completedAt: null
      });
      expect(savedOffer.expiresAt.toMillis()).toBe(new Date('2026-02-07T23:00:00.000Z').getTime());
    });

    it('un subgrupo solo puede cambiar de guía desde la gestión del manager', async () => {
      const db = createMemoryFirestore({
        [shiftPath('guide-a', '2026-02-12', 'T2')]: {
          ...createShiftDoc({ fecha: '2026-02-12', slot: 'T2', estado: 'ASIGNADO', eventId: 'group-event' }),
          groupTour: true, groupPax: 18, groupTotalPax: 53
        }
      });
      adminMock.getFirestore.mockImplementation(() => db);
      await expect(createTradeOffer(makeGuideRequest({ guideId: 'guide-a',
        data: { type: 'GIVEAWAY', shiftDate: '2026-02-12', shiftSlot: 'T2' } })))
        .rejects.toMatchObject({ code: 'failed-precondition' });
    });

    it('creates a SWITCH offer with valid data and type SWITCH', async () => {
      const db = createMemoryFirestore({
        [guidePath('guide-a')]: createGuideDoc({
          nombre: 'Guide A',
          email: 'guide-a@example.com'
        }),
        [shiftPath('guide-a', '2026-02-12', 'T2')]: createShiftDoc({
          fecha: '2026-02-12',
          slot: 'T2',
          estado: 'ASIGNADO',
          eventId: 'event-switch',
          tourName: 'Switch Tour'
        })
      });
      adminMock.getFirestore.mockImplementation(() => db);

      const result = await createTradeOffer(
        makeGuideRequest({
          guideId: 'guide-a',
          data: {
            type: 'SWITCH',
            shiftDate: '2026-02-12',
            shiftSlot: 'T2'
          }
        })
      );

      expect(db.__getDoc(offerPath(result.offerId))).toMatchObject({
        type: 'SWITCH',
        status: 'OPEN',
        offerShiftSlot: 'T2'
      });
    });

    it('creates an offer for a legacy assigned shift without tourName using the frontend tourName', async () => {
      const db = createMemoryFirestore({
        [guidePath('guide-a')]: createGuideDoc({
          nombre: 'Guide A',
          email: 'guide-a@example.com'
        }),
        [shiftPath('guide-a', '2026-02-13', 'T1')]: createShiftDoc({
          fecha: '2026-02-13',
          slot: 'T1',
          estado: 'ASIGNADO',
          eventId: 'event-legacy'
        })
      });
      adminMock.getFirestore.mockImplementation(() => db);

      const result = await createTradeOffer(
        makeGuideRequest({
          guideId: 'guide-a',
          data: {
            type: 'GIVEAWAY',
            shiftDate: '2026-02-13',
            shiftSlot: 'T1',
            tourName: '  Legacy Tour Name  '
          }
        })
      );

      expect(db.__getDoc(offerPath(result.offerId))).toMatchObject({
        type: 'GIVEAWAY',
        status: 'OPEN',
        offerEventId: 'event-legacy',
        offerTourName: 'Legacy Tour Name'
      });
    });

    it('rejects when the shift does not exist', async () => {
      const db = createMemoryFirestore({});
      adminMock.getFirestore.mockImplementation(() => db);

      await expect(
        createTradeOffer(
          makeGuideRequest({
            guideId: 'guide-a',
            data: {
              type: 'GIVEAWAY',
              shiftDate: '2026-02-10',
              shiftSlot: 'MAÑANA'
            }
          })
        )
      ).rejects.toMatchObject({
        code: 'not-found',
        message: 'No se encontró el tour que quieres publicar.'
      });
    });

    it('rejects when the shift is not ASIGNADO', async () => {
      const db = createMemoryFirestore({
        [shiftPath('guide-a', '2026-02-10', 'MAÑANA')]: createShiftDoc({
          fecha: '2026-02-10',
          slot: 'MAÑANA',
          estado: 'LIBRE'
        })
      });
      adminMock.getFirestore.mockImplementation(() => db);

      await expect(
        createTradeOffer(
          makeGuideRequest({
            guideId: 'guide-a',
            data: {
              type: 'GIVEAWAY',
              shiftDate: '2026-02-10',
              shiftSlot: 'MAÑANA'
            }
          })
        )
      ).rejects.toMatchObject({
        code: 'failed-precondition',
        message: 'Solo puedes publicar tours asignados.'
      });
    });

    it('rejects when type is neither GIVEAWAY nor SWITCH', async () => {
      const db = createMemoryFirestore({});
      adminMock.getFirestore.mockImplementation(() => db);

      await expect(
        createTradeOffer(
          makeGuideRequest({
            guideId: 'guide-a',
            data: {
              type: 'INVALID',
              shiftDate: '2026-02-10',
              shiftSlot: 'MAÑANA'
            }
          })
        )
      ).rejects.toMatchObject({
        code: 'invalid-argument',
        message: 'El tipo de intercambio no es válido.'
      });
    });

    it('rejects when the tour is within two days or less', async () => {
      vi.setSystemTime(new Date('2026-02-08T10:00:00.000Z'));
      const db = createMemoryFirestore({
        [guidePath('guide-a')]: createGuideDoc({
          nombre: 'Guide A',
          email: 'guide-a@example.com'
        }),
        [shiftPath('guide-a', '2026-02-10', 'MAÑANA')]: createShiftDoc({
          fecha: '2026-02-10',
          slot: 'MAÑANA',
          estado: 'ASIGNADO',
          eventId: 'event-a',
          tourName: 'Tour A'
        })
      });
      adminMock.getFirestore.mockImplementation(() => db);

      await expect(
        createTradeOffer(
          makeGuideRequest({
            guideId: 'guide-a',
            data: {
              type: 'GIVEAWAY',
              shiftDate: '2026-02-10',
              shiftSlot: 'MAÑANA'
            }
          })
        )
      ).rejects.toMatchObject({
        code: 'failed-precondition',
        message: 'No se puede publicar un tour a menos de 2 días. Contacta con tu manager.'
      });
    });

    it('rejects when there is already an OPEN offer for the same guide, date, and slot', async () => {
      const db = createMemoryFirestore({
        [guidePath('guide-a')]: createGuideDoc({
          nombre: 'Guide A',
          email: 'guide-a@example.com'
        }),
        [shiftPath('guide-a', '2026-02-10', 'MAÑANA')]: createShiftDoc({
          fecha: '2026-02-10',
          slot: 'MAÑANA',
          estado: 'ASIGNADO',
          eventId: 'event-a',
          tourName: 'Tour A'
        }),
        [offerPath('offer-1')]: createOfferDoc({
          offerGuideId: 'guide-a',
          offerGuideName: 'Guide A',
          offerGuideEmail: 'guide-a@example.com',
          offerShiftDate: '2026-02-10',
          offerShiftSlot: 'MAÑANA',
          status: 'OPEN'
        })
      });
      adminMock.getFirestore.mockImplementation(() => db);

      await expect(
        createTradeOffer(
          makeGuideRequest({
            guideId: 'guide-a',
            data: {
              type: 'GIVEAWAY',
              shiftDate: '2026-02-10',
              shiftSlot: 'MAÑANA'
            }
          })
        )
      ).rejects.toMatchObject({
        code: 'already-exists',
        message: 'Ya tienes una oferta activa para este tour.'
      });
    });

    it('rejects when auth is missing or role is not guide', async () => {
      const db = createMemoryFirestore({});
      adminMock.getFirestore.mockImplementation(() => db);

      await expect(
        createTradeOffer({
          data: {
            type: 'GIVEAWAY',
            shiftDate: '2026-02-10',
            shiftSlot: 'MAÑANA'
          }
        })
      ).rejects.toMatchObject({
        code: 'permission-denied'
      });

      await expect(
        createTradeOffer(
          makeGuideRequest({
            guideId: 'guide-a',
            role: 'manager',
            data: {
              type: 'GIVEAWAY',
              shiftDate: '2026-02-10',
              shiftSlot: 'MAÑANA'
            }
          })
        )
      ).rejects.toMatchObject({
        code: 'permission-denied'
      });
    });
  });

  describe('claimTradeOffer', () => {
    it('completes a GIVEAWAY claim successfully and swaps the shifts', async () => {
      const db = createMemoryFirestore({
        [guidePath('guide-b')]: createGuideDoc({
          nombre: 'Guide B',
          email: 'guide-b@example.com'
        }),
        [shiftPath('guide-a', '2026-02-10', 'MAÑANA')]: createShiftDoc({
          fecha: '2026-02-10',
          slot: 'MAÑANA',
          estado: 'ASIGNADO',
          eventId: 'event-a',
          tourName: 'Tour A',
          startTime: '09:30'
        }),
        [shiftPath('guide-b', '2026-02-10', 'MAÑANA')]: createShiftDoc({
          fecha: '2026-02-10',
          slot: 'MAÑANA',
          estado: 'LIBRE'
        }),
        [offerPath('offer-1')]: createOfferDoc({
          type: 'GIVEAWAY',
          offerGuideId: 'guide-a',
          offerGuideName: 'Guide A',
          offerGuideEmail: 'guide-a@example.com',
          offerShiftDate: '2026-02-10',
          offerShiftSlot: 'MAÑANA',
          offerEventId: 'event-a',
          offerTourName: 'Tour A'
        })
      });
      adminMock.getFirestore.mockImplementation(() => db);

      const resultPromise = claimTradeOffer(
        makeGuideRequest({
          guideId: 'guide-b',
          data: { offerId: 'offer-1' }
        })
      );
      await vi.runAllTimersAsync();
      const result = await resultPromise;

      expect(result).toEqual({ success: true });
      expect(db.__getDoc(shiftPath('guide-a', '2026-02-10', 'MAÑANA'))).toMatchObject({
        fecha: '2026-02-10',
        slot: 'MAÑANA',
        estado: 'LIBRE'
      });
      expect(db.__getDoc(shiftPath('guide-a', '2026-02-10', 'MAÑANA')).eventId).toBeUndefined();
      expect(db.__getDoc(shiftPath('guide-b', '2026-02-10', 'MAÑANA'))).toMatchObject({
        fecha: '2026-02-10',
        slot: 'MAÑANA',
        estado: 'ASIGNADO',
        eventId: 'event-a',
        tourName: 'Tour A',
        startTime: '09:30'
      });
      expect(db.__getDoc(offerPath('offer-1'))).toMatchObject({
        status: 'COMPLETED',
        claimGuideId: 'guide-b',
        claimGuideName: 'Guide B',
        claimGuideEmail: 'guide-b@example.com',
        claimShiftDate: null,
        claimShiftSlot: null
      });
      expect(axiosMock.get.mock.calls).toHaveLength(2);
    });

    it('completes a SWITCH claim successfully and updates the four shifts plus offer claim data', async () => {
      const db = createMemoryFirestore({
        [guidePath('guide-b')]: createGuideDoc({
          nombre: 'Guide B',
          email: 'guide-b@example.com'
        }),
        [shiftPath('guide-a', '2026-02-10', 'MAÑANA')]: createShiftDoc({
          fecha: '2026-02-10',
          slot: 'MAÑANA',
          estado: 'ASIGNADO',
          eventId: 'event-a',
          tourName: 'Tour A',
          startTime: '09:30'
        }),
        [shiftPath('guide-b', '2026-02-10', 'MAÑANA')]: createShiftDoc({
          fecha: '2026-02-10',
          slot: 'MAÑANA',
          estado: 'LIBRE'
        }),
        [shiftPath('guide-b', '2026-02-15', 'MAÑANA')]: createShiftDoc({
          fecha: '2026-02-15',
          slot: 'MAÑANA',
          estado: 'ASIGNADO',
          eventId: 'event-b',
          tourName: 'Tour B',
          startTime: '15:00'
        }),
        [shiftPath('guide-a', '2026-02-15', 'MAÑANA')]: createShiftDoc({
          fecha: '2026-02-15',
          slot: 'MAÑANA',
          estado: 'LIBRE'
        }),
        [offerPath('offer-1')]: createOfferDoc({
          type: 'SWITCH',
          offerGuideId: 'guide-a',
          offerGuideName: 'Guide A',
          offerGuideEmail: 'guide-a@example.com',
          offerShiftDate: '2026-02-10',
          offerShiftSlot: 'MAÑANA',
          offerEventId: 'event-a',
          offerTourName: 'Tour A'
        })
      });
      adminMock.getFirestore.mockImplementation(() => db);

      const resultPromise = claimTradeOffer(
        makeGuideRequest({
          guideId: 'guide-b',
          data: {
            offerId: 'offer-1',
            claimShiftDate: '2026-02-15',
            claimShiftSlot: 'MAÑANA'
          }
        })
      );
      await vi.runAllTimersAsync();
      const result = await resultPromise;

      expect(result).toEqual({ success: true });
      expect(db.__getDoc(shiftPath('guide-a', '2026-02-10', 'MAÑANA')).estado).toBe('LIBRE');
      expect(db.__getDoc(shiftPath('guide-b', '2026-02-10', 'MAÑANA'))).toMatchObject({
        estado: 'ASIGNADO',
        eventId: 'event-a',
        tourName: 'Tour A'
      });
      expect(db.__getDoc(shiftPath('guide-b', '2026-02-15', 'MAÑANA')).estado).toBe('LIBRE');
      expect(db.__getDoc(shiftPath('guide-a', '2026-02-15', 'MAÑANA'))).toMatchObject({
        estado: 'ASIGNADO',
        eventId: 'event-b',
        tourName: 'Tour B',
        startTime: '15:00'
      });
      expect(db.__getDoc(offerPath('offer-1'))).toMatchObject({
        status: 'COMPLETED',
        claimGuideId: 'guide-b',
        claimGuideName: 'Guide B',
        claimGuideEmail: 'guide-b@example.com',
        claimShiftDate: '2026-02-15',
        claimShiftSlot: 'MAÑANA',
        claimEventId: 'event-b',
        claimTourName: 'Tour B'
      });
      expect(axiosMock.get.mock.calls).toHaveLength(4);
    });

    it('rejects when the offer does not exist', async () => {
      const db = createMemoryFirestore({});
      adminMock.getFirestore.mockImplementation(() => db);

      await expect(
        claimTradeOffer(
          makeGuideRequest({
            guideId: 'guide-b',
            data: { offerId: 'missing-offer' }
          })
        )
      ).rejects.toMatchObject({
        code: 'not-found',
        message: 'Oferta no encontrada'
      });
    });

    it('rejects when the offer is not OPEN', async () => {
      const db = createMemoryFirestore({
        [offerPath('offer-1')]: createOfferDoc({
          status: 'COMPLETED'
        })
      });
      adminMock.getFirestore.mockImplementation(() => db);

      await expect(
        claimTradeOffer(
          makeGuideRequest({
            guideId: 'guide-b',
            data: { offerId: 'offer-1' }
          })
        )
      ).rejects.toMatchObject({
        code: 'failed-precondition',
        message: 'La oferta ya no está disponible'
      });
    });

    it('rejects when the claimant is the same guide as the offer guide', async () => {
      const db = createMemoryFirestore({
        [offerPath('offer-1')]: createOfferDoc({
          offerGuideId: 'guide-a'
        })
      });
      adminMock.getFirestore.mockImplementation(() => db);

      await expect(
        claimTradeOffer(
          makeGuideRequest({
            guideId: 'guide-a',
            data: { offerId: 'offer-1' }
          })
        )
      ).rejects.toMatchObject({
        code: 'failed-precondition',
        message: 'No puedes reclamar tu propia oferta'
      });
    });

    it('rejects when the claimant target shift is not LIBRE', async () => {
      const db = createMemoryFirestore({
        [guidePath('guide-b')]: createGuideDoc({
          nombre: 'Guide B',
          email: 'guide-b@example.com'
        }),
        [shiftPath('guide-b', '2026-02-10', 'MAÑANA')]: createShiftDoc({
          fecha: '2026-02-10',
          slot: 'MAÑANA',
          estado: 'NO_DISPONIBLE'
        }),
        [offerPath('offer-1')]: createOfferDoc({
          type: 'GIVEAWAY',
          offerShiftDate: '2026-02-10',
          offerShiftSlot: 'MAÑANA'
        })
      });
      adminMock.getFirestore.mockImplementation(() => db);

      await expect(
        claimTradeOffer(
          makeGuideRequest({
            guideId: 'guide-b',
            data: { offerId: 'offer-1' }
          })
        )
      ).rejects.toMatchObject({
        code: 'failed-precondition',
        message: 'El turno de Mañana del 10 feb 2026 no está disponible.'
      });
    });

    it('rejects when there is a block conflict for the claimant', async () => {
      const db = createMemoryFirestore({
        [guidePath('guide-b')]: createGuideDoc({
          nombre: 'Guide B',
          email: 'guide-b@example.com'
        }),
        [shiftPath('guide-b', '2026-02-10', 'T1')]: createShiftDoc({
          fecha: '2026-02-10',
          slot: 'T1',
          estado: 'ASIGNADO',
          eventId: 'other-event',
          tourName: 'Other Tour'
        }),
        [shiftPath('guide-b', '2026-02-10', 'T2')]: createShiftDoc({
          fecha: '2026-02-10',
          slot: 'T2',
          estado: 'LIBRE'
        }),
        [shiftPath('guide-b', '2026-02-10', 'T3')]: createShiftDoc({
          fecha: '2026-02-10',
          slot: 'T3',
          estado: 'LIBRE'
        }),
        [offerPath('offer-1')]: createOfferDoc({
          type: 'GIVEAWAY',
          offerShiftDate: '2026-02-10',
          offerShiftSlot: 'T2'
        })
      });
      adminMock.getFirestore.mockImplementation(() => db);

      await expect(
        claimTradeOffer(
          makeGuideRequest({
            guideId: 'guide-b',
            data: { offerId: 'offer-1' }
          })
        )
      ).rejects.toMatchObject({
        code: 'failed-precondition',
        message: 'Ya tienes un tour asignado en ese bloque horario.'
      });
    });

    it('rejects SWITCH claims when the shift that guide B offers is not ASIGNADO', async () => {
      const db = createMemoryFirestore({
        [guidePath('guide-b')]: createGuideDoc({
          nombre: 'Guide B',
          email: 'guide-b@example.com'
        }),
        [shiftPath('guide-b', '2026-02-10', 'MAÑANA')]: createShiftDoc({
          fecha: '2026-02-10',
          slot: 'MAÑANA',
          estado: 'LIBRE'
        }),
        [shiftPath('guide-b', '2026-02-15', 'MAÑANA')]: createShiftDoc({
          fecha: '2026-02-15',
          slot: 'MAÑANA',
          estado: 'LIBRE'
        }),
        [offerPath('offer-1')]: createOfferDoc({
          type: 'SWITCH',
          offerShiftDate: '2026-02-10',
          offerShiftSlot: 'MAÑANA'
        })
      });
      adminMock.getFirestore.mockImplementation(() => db);

      await expect(
        claimTradeOffer(
          makeGuideRequest({
            guideId: 'guide-b',
            data: {
              offerId: 'offer-1',
              claimShiftDate: '2026-02-15',
              claimShiftSlot: 'MAÑANA'
            }
          })
        )
      ).rejects.toMatchObject({
        code: 'failed-precondition',
        message: 'El tour que quieres ofrecer ya no está asignado.'
      });
    });

    it('rejects SWITCH claims when guide A target shift is not LIBRE', async () => {
      const db = createMemoryFirestore({
        [guidePath('guide-b')]: createGuideDoc({
          nombre: 'Guide B',
          email: 'guide-b@example.com'
        }),
        [shiftPath('guide-b', '2026-02-10', 'MAÑANA')]: createShiftDoc({
          fecha: '2026-02-10',
          slot: 'MAÑANA',
          estado: 'LIBRE'
        }),
        [shiftPath('guide-b', '2026-02-15', 'MAÑANA')]: createShiftDoc({
          fecha: '2026-02-15',
          slot: 'MAÑANA',
          estado: 'ASIGNADO',
          eventId: 'event-b',
          tourName: 'Tour B'
        }),
        [shiftPath('guide-a', '2026-02-15', 'MAÑANA')]: createShiftDoc({
          fecha: '2026-02-15',
          slot: 'MAÑANA',
          estado: 'NO_DISPONIBLE'
        }),
        [offerPath('offer-1')]: createOfferDoc({
          type: 'SWITCH',
          offerShiftDate: '2026-02-10',
          offerShiftSlot: 'MAÑANA'
        })
      });
      adminMock.getFirestore.mockImplementation(() => db);

      await expect(
        claimTradeOffer(
          makeGuideRequest({
            guideId: 'guide-b',
            data: {
              offerId: 'offer-1',
              claimShiftDate: '2026-02-15',
              claimShiftSlot: 'MAÑANA'
            }
          })
        )
      ).rejects.toMatchObject({
        code: 'failed-precondition',
        message: 'El turno de Mañana del 15 feb 2026 no está disponible.'
      });
    });

    it('rejects SWITCH claims when guide A target block has another ASIGNADO shift', async () => {
      const db = createMemoryFirestore({
        [guidePath('guide-b')]: createGuideDoc({
          nombre: 'Guide B',
          email: 'guide-b@example.com'
        }),
        [shiftPath('guide-b', '2026-02-10', 'MAÑANA')]: createShiftDoc({
          fecha: '2026-02-10',
          slot: 'MAÑANA',
          estado: 'LIBRE'
        }),
        [shiftPath('guide-b', '2026-02-15', 'T2')]: createShiftDoc({
          fecha: '2026-02-15',
          slot: 'T2',
          estado: 'ASIGNADO',
          eventId: 'event-b',
          tourName: 'Tour B'
        }),
        [shiftPath('guide-a', '2026-02-15', 'T1')]: createShiftDoc({
          fecha: '2026-02-15',
          slot: 'T1',
          estado: 'ASIGNADO',
          eventId: 'blocker',
          tourName: 'Blocker Tour'
        }),
        [shiftPath('guide-a', '2026-02-15', 'T2')]: createShiftDoc({
          fecha: '2026-02-15',
          slot: 'T2',
          estado: 'LIBRE'
        }),
        [shiftPath('guide-a', '2026-02-15', 'T3')]: createShiftDoc({
          fecha: '2026-02-15',
          slot: 'T3',
          estado: 'LIBRE'
        }),
        [offerPath('offer-1')]: createOfferDoc({
          type: 'SWITCH',
          offerShiftDate: '2026-02-10',
          offerShiftSlot: 'MAÑANA'
        })
      });
      adminMock.getFirestore.mockImplementation(() => db);

      await expect(
        claimTradeOffer(
          makeGuideRequest({
            guideId: 'guide-b',
            data: {
              offerId: 'offer-1',
              claimShiftDate: '2026-02-15',
              claimShiftSlot: 'T2'
            }
          })
        )
      ).rejects.toMatchObject({
        code: 'failed-precondition',
        message: 'Ese bloque horario ya no está disponible para el intercambio.'
      });
    });
  });

  describe('cancelTradeOffer', () => {
    it('cancels an OPEN offer owned by the authenticated guide', async () => {
      const db = createMemoryFirestore({
        [guidePath('guide-a')]: createGuideDoc({
          nombre: 'Guide A',
          email: 'guide-a@example.com'
        }),
        [offerPath('offer-1')]: createOfferDoc({
          status: 'OPEN',
          offerGuideId: 'guide-a'
        })
      });
      adminMock.getFirestore.mockImplementation(() => db);

      const result = await cancelTradeOffer(
        makeGuideRequest({
          guideId: 'guide-a',
          data: { offerId: 'offer-1' }
        })
      );

      expect(result).toEqual({ success: true });
      expect(db.__getDoc(offerPath('offer-1')).status).toBe('CANCELLED');
    });

    it('rejects when the offer is not OPEN', async () => {
      const db = createMemoryFirestore({
        [guidePath('guide-a')]: createGuideDoc({
          nombre: 'Guide A',
          email: 'guide-a@example.com'
        }),
        [offerPath('offer-1')]: createOfferDoc({
          status: 'COMPLETED',
          offerGuideId: 'guide-a'
        })
      });
      adminMock.getFirestore.mockImplementation(() => db);

      await expect(
        cancelTradeOffer(
          makeGuideRequest({
            guideId: 'guide-a',
            data: { offerId: 'offer-1' }
          })
        )
      ).rejects.toMatchObject({
        code: 'failed-precondition',
        message: 'Solo puedes cancelar ofertas abiertas'
      });
    });

    it('rejects when the authenticated guide tries to cancel another guide offer', async () => {
      const db = createMemoryFirestore({
        [guidePath('guide-b')]: createGuideDoc({
          nombre: 'Guide B',
          email: 'guide-b@example.com'
        }),
        [offerPath('offer-1')]: createOfferDoc({
          status: 'OPEN',
          offerGuideId: 'guide-a'
        })
      });
      adminMock.getFirestore.mockImplementation(() => db);

      await expect(
        cancelTradeOffer(
          makeGuideRequest({
            guideId: 'guide-b',
            data: { offerId: 'offer-1' }
          })
        )
      ).rejects.toMatchObject({
        code: 'permission-denied',
        message: 'Solo puedes cancelar tus propias ofertas'
      });
    });
  });

  describe('expireTradeOffers', () => {
    it('expires OPEN offers whose expiresAt has already passed', async () => {
      vi.setSystemTime(new Date('2026-02-10T10:00:00.000Z'));
      const db = createMemoryFirestore({
        [offerPath('offer-1')]: createOfferDoc({
          status: 'OPEN',
          expiresAt: createTimestampLike('2026-02-09T00:00:00.000Z')
        })
      });
      adminMock.getFirestore.mockImplementation(() => db);

      await expireTradeOffers();

      expect(db.__getDoc(offerPath('offer-1')).status).toBe('EXPIRED');
      expect(functionsMock.logger.info.mock.calls.at(-1)).toEqual([
        'Trade offers expired',
        { expiredCount: 1 }
      ]);
    });

    it('does not touch OPEN offers whose expiresAt has not passed yet', async () => {
      vi.setSystemTime(new Date('2026-02-10T10:00:00.000Z'));
      const db = createMemoryFirestore({
        [offerPath('offer-1')]: createOfferDoc({
          status: 'OPEN',
          expiresAt: createTimestampLike('2026-02-12T00:00:00.000Z')
        })
      });
      adminMock.getFirestore.mockImplementation(() => db);

      await expireTradeOffers();

      expect(db.__getDoc(offerPath('offer-1')).status).toBe('OPEN');
    });

    it('does not touch offers with status different from OPEN even if expiresAt has passed', async () => {
      vi.setSystemTime(new Date('2026-02-10T10:00:00.000Z'));
      const db = createMemoryFirestore({
        [offerPath('offer-1')]: createOfferDoc({
          status: 'COMPLETED',
          expiresAt: createTimestampLike('2026-02-09T00:00:00.000Z')
        })
      });
      adminMock.getFirestore.mockImplementation(() => db);

      await expireTradeOffers();

      expect(db.__getDoc(offerPath('offer-1')).status).toBe('COMPLETED');
    });
  });

  describe('helpers', () => {
    it('getBloqueSlots("MAÑANA") returns only MAÑANA', () => {
      expect(getBloqueSlots('MAÑANA')).toEqual(['MAÑANA']);
    });

    it('getBloqueSlots("T1") returns the full afternoon block', () => {
      expect(getBloqueSlots('T1')).toEqual(['T1', 'T2', 'T3']);
    });

    it('getBloqueSlots("T2") returns the full afternoon block', () => {
      expect(getBloqueSlots('T2')).toEqual(['T1', 'T2', 'T3']);
    });

    it('getBloqueSlots("T3") returns the full afternoon block', () => {
      expect(getBloqueSlots('T3')).toEqual(['T1', 'T2', 'T3']);
    });
  });
});

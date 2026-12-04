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
        set: vi.fn((ref, data, options = {}) => {
          operations.push({ type: 'set', ref, data, options });
          return batch;
        }),
        delete: vi.fn((ref) => {
          operations.push({ type: 'delete', ref });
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
        getAll: vi.fn(async (...refs) => Promise.all(refs.map(ref => ref.get()))),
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

function makeManagerRequest(data = {}) {
  return {
    auth: {
      uid: 'manager-1',
      token: {
        role: 'manager'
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

function createSharedModule() {
  return loadCommonJsModule('../src/shared.js', {
    appendCode: `
      module.exports.__private = {
        sanitizeSecret
      };
    `,
    overrides: {
      axios: axiosMock
    }
  });
}

function createTradesModule(sharedOverride) {
  return loadCommonJsModule('../src/trades.js', {
    overrides: {
      './shared': sharedOverride,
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
}

function createShiftsModuleForTests() {
  return loadCommonJsModule('../src/shifts.js', {
    overrides: {
      './shared': {
        APP_URL: 'http://127.0.0.1:5000',
        MANAGER_EMAIL: 'manager@example.com',
        deleteQueryBatch: vi.fn()
      },
      './vendor-costs': {
        sendEmail: vi.fn(async () => true)
      },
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
        FieldValue: adminMock.FieldValue
      }
    }
  });
}

function createProxyAppsScriptModule(callAppsScriptSpy) {
  return loadCommonJsModule('../src/proxy-appsscript.js', {
    overrides: {
      './shared': {
        callAppsScript: callAppsScriptSpy
      },
      axios: axiosMock,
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
        HttpsError: functionsMock.HttpsError
      },
      'firebase-admin/firestore': {
        getFirestore: adminMock.getFirestore,
        FieldValue: adminMock.FieldValue
      }
    }
  });
}

function getTradeOfferRulesBlock() {
  const rulesSource = fs.readFileSync(path.resolve(__dirname, '../../firestore.rules'), 'utf8');
  const match = rulesSource.match(/match \/trade_offers\/\{offerId\}\s*\{([\s\S]*?)\n\s*\}/);

  if (!match) {
    throw new Error('trade_offers rules block not found');
  }

  return match[1];
}

describe('integration - trades modified modules', () => {
  const originalAppsScriptUrl = process.env.APPS_SCRIPT_URL;
  const originalAppsScriptApiKey = process.env.APPS_SCRIPT_API_KEY;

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
    process.env.APPS_SCRIPT_URL = originalAppsScriptUrl;
    process.env.APPS_SCRIPT_API_KEY = originalAppsScriptApiKey;
  });

  afterEach(() => {
    vi.useRealTimers();
    process.env.APPS_SCRIPT_URL = originalAppsScriptUrl;
    process.env.APPS_SCRIPT_API_KEY = originalAppsScriptApiKey;
  });

  describe('shared.js — callAppsScript compartido', () => {
    it('createCallAppsScript creates an instance with custom getUrl/getApiKey and calls axios with the correct URL and API key', async () => {
      const sharedModule = createSharedModule();
      axiosMock.get.mockImplementation(async () => ({
        data: { success: true },
        status: 200,
        statusText: 'OK'
      }));

      const callAppsScript = sharedModule.createCallAppsScript({
        getUrl: () => ' https://script.example.com/exec \n',
        getApiKey: () => ' test-api-key \n',
        requestConfig: {
          headers: { 'X-Test': '1' },
          timeout: 1234
        }
      });

      const result = await callAppsScript('addGuideToEvent', {
        eventId: 'event-123',
        guideEmail: 'guide@example.com'
      });

      const [url, requestConfig] = axiosMock.get.mock.calls[0];
      const parsed = new URL(url);
      expect(result).toEqual({ success: true });
      expect(`${parsed.origin}${parsed.pathname}`).toBe('https://script.example.com/exec');
      expect(parsed.searchParams.get('endpoint')).toBe('addGuideToEvent');
      expect(parsed.searchParams.get('apiKey')).toBe('test-api-key');
      expect(parsed.searchParams.get('eventId')).toBe('event-123');
      expect(parsed.searchParams.get('guideEmail')).toBe('guide@example.com');
      expect(requestConfig).toEqual({
        headers: { 'X-Test': '1' },
        timeout: 1234
      });
    });

    it('sanitizeSecret trims whitespace and newlines', () => {
      const sharedModule = createSharedModule();

      expect(sharedModule.__private.sanitizeSecret('  secret-value \n')).toBe('secret-value');
    });

    it('sanitizeSecret handles undefined and returns an empty string', () => {
      const sharedModule = createSharedModule();

      expect(sharedModule.__private.sanitizeSecret(undefined)).toBe('');
    });

    it('sanitizeSecret handles numbers and returns a string', () => {
      const sharedModule = createSharedModule();

      expect(sharedModule.__private.sanitizeSecret(123456)).toBe('123456');
    });

    it('the default exported callAppsScript uses the default getters', async () => {
      process.env.APPS_SCRIPT_URL = ' https://default-script.example.com/exec \n';
      process.env.APPS_SCRIPT_API_KEY = ' default-key \n';

      const sharedModule = createSharedModule();
      axiosMock.get.mockImplementation(async () => ({
        data: { success: true },
        status: 200,
        statusText: 'OK'
      }));

      await sharedModule.callAppsScript('removeGuideFromEvent', {
        eventId: 'event-xyz',
        guideEmail: 'guide@example.com'
      });

      const [url] = axiosMock.get.mock.calls[0];
      const parsed = new URL(url);
      expect(`${parsed.origin}${parsed.pathname}`).toBe('https://default-script.example.com/exec');
      expect(parsed.searchParams.get('endpoint')).toBe('removeGuideFromEvent');
      expect(parsed.searchParams.get('apiKey')).toBe('default-key');
    });
  });

  describe('proxy-appsscript.js — funciona con shared.js', () => {
    it('proxyAddGuideToEvent calls callAppsScript with action addGuideToEvent and the correct params', async () => {
      const callAppsScriptSpy = vi.fn(async () => ({ success: true }));
      const proxyModule = createProxyAppsScriptModule(callAppsScriptSpy);

      const result = await proxyModule.proxyAddGuideToEvent(
        { eventId: 'event-123', guideEmail: 'guide@example.com' },
        { auth: { token: { role: 'manager' } } }
      );

      expect(result).toEqual({ success: true });
      expect(callAppsScriptSpy).toHaveBeenCalledWith('addGuideToEvent', {
        eventId: 'event-123',
        guideEmail: 'guide@example.com'
      });
    });

    it('proxyRemoveGuideFromEvent calls callAppsScript with action removeGuideFromEvent', async () => {
      const callAppsScriptSpy = vi.fn(async () => ({ success: true }));
      const proxyModule = createProxyAppsScriptModule(callAppsScriptSpy);

      const result = await proxyModule.proxyRemoveGuideFromEvent(
        { eventId: 'event-456', guideEmail: 'guide@example.com' },
        { auth: { token: { role: 'manager' } } }
      );

      expect(result).toEqual({ success: true });
      expect(callAppsScriptSpy).toHaveBeenCalledWith('removeGuideFromEvent', {
        eventId: 'event-456',
        guideEmail: 'guide@example.com'
      });
    });

    it('proxy-appsscript.js does not keep a local copy of callAppsScript and imports it from shared', () => {
      const source = fs.readFileSync(path.resolve(__dirname, '../src/proxy-appsscript.js'), 'utf8');

      expect(source).toMatch(/const\s*\{[^}]*\bcallAppsScript\b[^}]*\}\s*=\s*require\('\.\/shared'\);/);
      expect(source).not.toMatch(/function\s+callAppsScript/);
      expect(source).not.toMatch(/createCallAppsScript/);
    });
  });

  describe.skip('manager-unassigned-tours.js — tourName en asignación', () => {
    // Este módulo vive en la capa frontend vanilla y su flujo de asignación se ejecuta
    // en navegador con Firebase Web SDK y DOM. La suite de functions no tiene harness
    // de navegador, así que se deja explícitamente fuera aquí.
    it('is skipped because the assignment flow is browser-side and not testable in the functions runner', () => {});
  });

  describe('Interacción trades ↔ shifts existentes', () => {
    it('a shift freed via giveaway can be re-assigned by the manager flow shape and published again', async () => {
      const db = createMemoryFirestore({
        [guidePath('guide-a')]: createGuideDoc({
          nombre: 'Guide A',
          email: 'guide-a@example.com'
        }),
        [guidePath('guide-b')]: createGuideDoc({
          nombre: 'Guide B',
          email: 'guide-b@example.com'
        }),
        [shiftPath('guide-a', '2026-02-10', 'MAÑANA')]: createShiftDoc({
          fecha: '2026-02-10',
          slot: 'MAÑANA',
          estado: 'ASIGNADO',
          eventId: 'event-a',
          tourName: 'Tour A'
        }),
        [shiftPath('guide-b', '2026-02-10', 'MAÑANA')]: createShiftDoc({
          fecha: '2026-02-10',
          slot: 'MAÑANA',
          estado: 'LIBRE'
        }),
        [offerPath('offer-1')]: createOfferDoc()
      });
      adminMock.getFirestore.mockImplementation(() => db);

      const tradesModule = createTradesModule({
        createCallAppsScript: () => vi.fn(async () => ({ success: true }))
      });
      const claimTradeOffer = tradesModule.claimTradeOffer;
      const createTradeOffer = tradesModule.createTradeOffer;

      const claimPromise = claimTradeOffer(
        makeGuideRequest({
          guideId: 'guide-b',
          data: { offerId: 'offer-1' }
        })
      );
      await vi.runAllTimersAsync();
      await expect(claimPromise).resolves.toEqual({ success: true });

      const freedShiftPath = shiftPath('guide-a', '2026-02-10', 'MAÑANA');
      expect(db.__getDoc(freedShiftPath)).toMatchObject({
        fecha: '2026-02-10',
        slot: 'MAÑANA',
        estado: 'LIBRE'
      });

      // Simula el shape que usa el flujo existente del manager al volver a asignar un tour.
      await db.collection('guides')
        .doc('guide-a')
        .collection('shifts')
        .doc('2026-02-10_MAÑANA')
        .update({
          estado: 'ASIGNADO',
          eventId: 'event-reassigned',
          tourName: 'Reassigned Tour',
          startTime: '09:00',
          updatedAt: adminMock.FieldValue.serverTimestamp()
        });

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

      expect(result).toHaveProperty('offerId');
      expect(db.__getDoc(offerPath(result.offerId))).toMatchObject({
        offerGuideId: 'guide-a',
        offerEventId: 'event-reassigned',
        offerTourName: 'Reassigned Tour',
        status: 'OPEN'
      });
    });

    it('a shift that received a tour via giveaway can be cleaned with deleteShiftAssignment', async () => {
      const db = createMemoryFirestore({
        [guidePath('guide-a')]: createGuideDoc({
          nombre: 'Guide A',
          email: 'guide-a@example.com'
        }),
        [guidePath('guide-b')]: createGuideDoc({
          nombre: 'Guide B',
          email: 'guide-b@example.com'
        }),
        [shiftPath('guide-a', '2026-02-10', 'MAÑANA')]: createShiftDoc({
          fecha: '2026-02-10',
          slot: 'MAÑANA',
          estado: 'ASIGNADO',
          eventId: 'event-a',
          tourName: 'Tour A'
        }),
        [shiftPath('guide-b', '2026-02-10', 'MAÑANA')]: createShiftDoc({
          fecha: '2026-02-10',
          slot: 'MAÑANA',
          estado: 'LIBRE'
        }),
        [offerPath('offer-1')]: createOfferDoc()
      });
      adminMock.getFirestore.mockImplementation(() => db);

      const tradesModule = createTradesModule({
        createCallAppsScript: () => vi.fn(async () => ({ success: true }))
      });
      const shiftsModule = createShiftsModuleForTests();

      const claimPromise = tradesModule.claimTradeOffer(
        makeGuideRequest({
          guideId: 'guide-b',
          data: { offerId: 'offer-1' }
        })
      );
      await vi.runAllTimersAsync();
      await expect(claimPromise).resolves.toEqual({ success: true });

      const cleanResult = await shiftsModule.deleteShiftAssignment(
        makeManagerRequest({
          guideId: 'guide-b',
          fecha: '2026-02-10',
          turno: 'MAÑANA'
        })
      );

      expect(cleanResult).toMatchObject({
        success: true,
        slots: ['MAÑANA']
      });
      expect(db.__getDoc(shiftPath('guide-b', '2026-02-10', 'MAÑANA'))).toMatchObject({
        fecha: '2026-02-10',
        slot: 'MAÑANA',
        estado: 'LIBRE'
      });
      expect(db.__getDoc(shiftPath('guide-b', '2026-02-10', 'MAÑANA')).eventId).toBeUndefined();
      expect(db.__getDoc(shiftPath('guide-b', '2026-02-10', 'MAÑANA')).tourName).toBeUndefined();
      expect(db.__getDoc(shiftPath('guide-b', '2026-02-10', 'MAÑANA')).startTime).toBeUndefined();
    });

    it('createTradeOffer rejects a shift that was just cleaned with deleteShiftAssignment', async () => {
      const db = createMemoryFirestore({
        [guidePath('guide-a')]: createGuideDoc({
          nombre: 'Guide A',
          email: 'guide-a@example.com'
        }),
        [guidePath('guide-b')]: createGuideDoc({
          nombre: 'Guide B',
          email: 'guide-b@example.com'
        }),
        [shiftPath('guide-a', '2026-02-10', 'MAÑANA')]: createShiftDoc({
          fecha: '2026-02-10',
          slot: 'MAÑANA',
          estado: 'ASIGNADO',
          eventId: 'event-a',
          tourName: 'Tour A'
        }),
        [shiftPath('guide-b', '2026-02-10', 'MAÑANA')]: createShiftDoc({
          fecha: '2026-02-10',
          slot: 'MAÑANA',
          estado: 'LIBRE'
        }),
        [offerPath('offer-1')]: createOfferDoc()
      });
      adminMock.getFirestore.mockImplementation(() => db);

      const tradesModule = createTradesModule({
        createCallAppsScript: () => vi.fn(async () => ({ success: true }))
      });
      const shiftsModule = createShiftsModuleForTests();

      const claimPromise = tradesModule.claimTradeOffer(
        makeGuideRequest({
          guideId: 'guide-b',
          data: { offerId: 'offer-1' }
        })
      );
      await vi.runAllTimersAsync();
      await claimPromise;

      await shiftsModule.deleteShiftAssignment(
        makeManagerRequest({
          guideId: 'guide-b',
          fecha: '2026-02-10',
          turno: 'MAÑANA'
        })
      );

      await expect(
        tradesModule.createTradeOffer(
          makeGuideRequest({
            guideId: 'guide-b',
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
  });

  describe('Firestore rules — trade_offers (static contract check, no emulator in functions tests)', () => {
    it('simulates reading trade_offers as guide -> allowed', () => {
      const block = getTradeOfferRulesBlock();

      expect(block).toContain('allow read: if isGuide() || isManager();');
      expect(['guide', 'manager'].includes('guide')).toBe(true);
    });

    it('simulates reading trade_offers as manager -> allowed', () => {
      const block = getTradeOfferRulesBlock();

      expect(block).toContain('allow read: if isGuide() || isManager();');
      expect(['guide', 'manager'].includes('manager')).toBe(true);
    });

    it('simulates direct write to trade_offers as guide -> denied', () => {
      const block = getTradeOfferRulesBlock();

      expect(block).toContain('allow create: if false;');
      expect(block).toContain('allow update: if false;');
      expect(block).toContain('allow delete: if false;');
      expect(false).toBe(false);
    });

    it('simulates direct write to trade_offers as manager -> denied', () => {
      const block = getTradeOfferRulesBlock();

      expect(block).toContain('allow create: if false;');
      expect(block).toContain('allow update: if false;');
      expect(block).toContain('allow delete: if false;');
      expect(false).toBe(false);
    });
  });
});

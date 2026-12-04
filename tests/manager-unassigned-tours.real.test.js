const { loadRealModule } = require('./helpers/load-real-module');

function buildManagerDom() {
  document.body.innerHTML = '<button id="logout-btn"></button>';
}

function createManagerUnassignedModule() {
  const firestoreMocks = {
    collection: jest.fn((...args) => ({ type: 'collection', args })),
    doc: jest.fn((...args) => ({ type: 'doc', args })),
    getDoc: jest.fn(),
    getDocs: jest.fn(),
    query: jest.fn((...args) => ({ type: 'query', args })),
    where: jest.fn((...args) => ({ type: 'where', args })),
    serverTimestamp: jest.fn(() => 'server-ts'),
    runTransaction: jest.fn()
  };

  const authMocks = {
    onAuthStateChanged: jest.fn(() => jest.fn()),
    signOut: jest.fn(async () => undefined)
  };

  const functionsMocks = {
    getFunctions: jest.fn(() => ({ app: 'functions' })),
    httpsCallable: jest.fn()
  };

  const module = loadRealModule('public/js/manager-unassigned-tours.js', {
    overrides: {
      './firebase-config.js': {
        auth: { app: 'mock-auth' },
        db: { app: 'mock-db' }
      },
      './manager-i18n.js': {
        initManagerI18n: jest.fn(),
        t: (key) => key
      },
      './calendar-api.js': {
        addGuideToCalendarEvent: jest.fn(async () => undefined)
      },
      './manager-menu.js': {
        initMenu: jest.fn()
      },
      './tour-guide-group-manager.js': {
        createTourGuideGroupButton: jest.fn(() => document.createElement('button'))
      },
      'firebase/firestore': firestoreMocks,
      'firebase/auth': authMocks,
      'firebase/functions': functionsMocks
    }
  });

  return { module, firestoreMocks, authMocks, functionsMocks };
}

describe('manager-unassigned-tours real module', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    buildManagerDom();
    global.window = window;
    global.document = document;
    global.localStorage = window.localStorage;
    localStorage.clear();
  });

  test('isGuideAvailableForTour devuelve true con slot LIBRE y bloque sin ASIGNADO', () => {
    const { module } = createManagerUnassignedModule();

    const available = module.isGuideAvailableForTour('guide-1', {
      fecha: '2026-03-30',
      slot: 'T1'
    }, {
      'guide-1': {
        '2026-03-30_T1': 'LIBRE',
        '2026-03-30_T2': 'LIBRE',
        '2026-03-30_T3': 'LIBRE'
      }
    });

    expect(available).toBe(true);
  });

  test('isGuideAvailableForTour devuelve false si otro slot del mismo bloque está ASIGNADO', () => {
    const { module } = createManagerUnassignedModule();

    const available = module.isGuideAvailableForTour('guide-1', {
      fecha: '2026-03-30',
      slot: 'T1'
    }, {
      'guide-1': {
        '2026-03-30_T1': 'LIBRE',
        '2026-03-30_T2': 'ASIGNADO',
        '2026-03-30_T3': 'LIBRE'
      }
    });

    expect(available).toBe(false);
  });

  test('isGuideAvailableForTour devuelve false si el slot exacto está NO_DISPONIBLE', () => {
    const { module } = createManagerUnassignedModule();

    const available = module.isGuideAvailableForTour('guide-1', {
      fecha: '2026-03-30',
      slot: 'MAÑANA'
    }, {
      'guide-1': {
        '2026-03-30_MAÑANA': 'NO_DISPONIBLE'
      }
    });

    expect(available).toBe(false);
  });

  test('getBloqueSlots devuelve los slots correctos para mañana y tarde', () => {
    const { module } = createManagerUnassignedModule();

    expect(module.getBloqueSlots('MAÑANA')).toEqual(['MAÑANA']);
    expect(module.getBloqueSlots('T1')).toEqual(['T1', 'T2', 'T3']);
    expect(module.getBloqueSlots('T2')).toEqual(['T1', 'T2', 'T3']);
    expect(module.getBloqueSlots('T3')).toEqual(['T1', 'T2', 'T3']);
  });
});

const { loadRealModule } = require('./helpers/load-real-module');

function buildDashboardDom() {
  document.body.innerHTML = `
    <nav></nav>
    <div id="impersonated-guide-name"></div>
    <h1 id="page-title"></h1>
    <h2 id="upcoming-title"></h2>
    <h2 id="calendar-title"></h2>
    <button id="lang-toggle"></button>
    <button id="logout-btn"></button>
    <button id="assignments-toggle"></button>
    <div id="next-assignments" class="hidden"></div>
    <div id="assignments-chevron"></div>
    <select id="month-select"><option value="3">Marzo</option></select>
    <select id="estado-filter">
      <option>Todos</option>
      <option>Libres</option>
      <option>Asignados</option>
      <option>Bloqueados</option>
    </select>
    <div id="toast" class="hidden"></div>
    <div id="toast-message"></div>
  `;
}

function createGuideDashboardModule() {
  const changeAfternoon = jest.fn(async () => ({ data: { requiresConfirmation: false } }));
  const confirmAfternoonBlock = jest.fn(async () => true);
  const firestoreMocks = {
    collection: jest.fn((...args) => ({ type: 'collection', args })),
    updateDoc: jest.fn(async () => undefined),
    doc: jest.fn((...args) => ({ type: 'doc', args, path: args.slice(1).join('/') })),
    getDoc: jest.fn(async () => ({
      exists: () => true,
      data: () => ({ estado: 'LIBRE' })
    })),
    getDocs: jest.fn(async () => ({ docs: [] })),
    query: jest.fn((...args) => ({ type: 'query', args })),
    where: jest.fn((...args) => ({ type: 'where', args })),
    onSnapshot: jest.fn(),
    serverTimestamp: jest.fn(() => 'server-ts'),
    writeBatch: jest.fn(() => ({
      update: jest.fn(),
      commit: jest.fn(async () => undefined)
    }))
  };

  const authMocks = {
    onAuthStateChanged: jest.fn(() => jest.fn()),
    signOut: jest.fn(async () => undefined)
  };

  const pushNotificationsMock = {
    initPushNotifications: jest.fn(async () => undefined)
  };

  const module = loadRealModule('public/js/guide-dashboard.js', {
    appendCode: `
      export const __test = {
        lockShift,
        unlockShift,
        lockAfternoon,
        unlockAfternoon,
        setCurrentGuideId: (value) => { currentGuideId = value; },
        setLang: (value) => { lang = value; }
      };
    `,
    overrides: {
      'firebase/functions': { getFunctions: jest.fn(() => ({})), httpsCallable: jest.fn(() => changeAfternoon) },
      './guide-availability-warning.js': { confirmAfternoonBlock },
      './firebase-config.js': {
        auth: { app: 'mock-auth' },
        db: { app: 'mock-db' }
      },
      'firebase/firestore': firestoreMocks,
      'firebase/auth': authMocks,
      './push-notifications.js': pushNotificationsMock
    },
    browserGlobals: { crypto: { randomUUID: () => 'a0000000-0000-4000-8000-000000000001' } }
  });

  return {
    module,
    firestoreMocks,
    authMocks,
    pushNotificationsMock,
    changeAfternoon,
    confirmAfternoonBlock
  };
}

describe('guide-dashboard real module', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    buildDashboardDom();
    global.window = window;
    global.document = document;
    global.localStorage = window.localStorage;
    jest.spyOn(console, 'log').mockImplementation(() => {});
    localStorage.clear();
    window.history.replaceState({}, '', '/guide.html');
  });

  afterEach(() => {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test('lockShift actualiza Firestore con NO_DISPONIBLE', async () => {
    const { module, firestoreMocks } = createGuideDashboardModule();
    module.__test.setCurrentGuideId('guide-1');

    await module.__test.lockShift('2026-03-30_MAÑANA');

    expect(firestoreMocks.updateDoc).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'guides/guide-1/shifts/2026-03-30_MAÑANA' }),
      { estado: 'NO_DISPONIBLE', updatedAt: 'server-ts' }
    );
  });

  test('unlockShift actualiza Firestore con LIBRE', async () => {
    const { module, firestoreMocks } = createGuideDashboardModule();
    module.__test.setCurrentGuideId('guide-1');

    await module.__test.unlockShift('2026-03-30_MAÑANA');

    expect(firestoreMocks.updateDoc).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'guides/guide-1/shifts/2026-03-30_MAÑANA' }),
      { estado: 'LIBRE', updatedAt: 'server-ts' }
    );
  });

  test('lockAfternoon closes through the protected callable, without direct Firestore writes', async () => {
    const { module, changeAfternoon, firestoreMocks } = createGuideDashboardModule();
    module.__test.setCurrentGuideId('guide-1');
    await module.__test.lockAfternoon('2026-03-30');
    expect(changeAfternoon).toHaveBeenCalledWith(expect.objectContaining({ guideId: 'guide-1', fecha: '2026-03-30', estado: 'NO_DISPONIBLE' }));
    expect(firestoreMocks.updateDoc).not.toHaveBeenCalled();
    expect(firestoreMocks.writeBatch).not.toHaveBeenCalled();
  });

  test('unlockAfternoon uses the same callable without displaying a warning', async () => {
    const { module, changeAfternoon, confirmAfternoonBlock } = createGuideDashboardModule();
    module.__test.setCurrentGuideId('guide-1');
    await module.__test.unlockAfternoon('2026-03-30');
    expect(changeAfternoon).toHaveBeenCalledWith(expect.objectContaining({ estado: 'LIBRE' }));
    expect(confirmAfternoonBlock).not.toHaveBeenCalled();
  });

  test('keeping availability makes no second call', async () => {
    const { module, changeAfternoon, confirmAfternoonBlock } = createGuideDashboardModule();
    module.__test.setCurrentGuideId('guide-1');
    changeAfternoon.mockResolvedValueOnce({ data: { requiresConfirmation: true, confirmationToken: 'server-token' } });
    confirmAfternoonBlock.mockResolvedValueOnce(false);
    await module.__test.lockAfternoon('2026-03-30');
    expect(confirmAfternoonBlock).toHaveBeenCalledWith('2026-03-30', 'en');
    expect(changeAfternoon).toHaveBeenCalledTimes(1);
    expect(document.getElementById('toast-message').textContent).toBe('');
  });

  test('confirmation sends the server token and retains the same operation id', async () => {
    const { module, changeAfternoon } = createGuideDashboardModule();
    module.__test.setCurrentGuideId('guide-1');
    changeAfternoon.mockResolvedValueOnce({ data: { requiresConfirmation: true, confirmationToken: 'server-token' } });
    await module.__test.lockAfternoon('2026-03-30');
    expect(changeAfternoon).toHaveBeenCalledTimes(2);
    expect(changeAfternoon.mock.calls[1][0]).toMatchObject({ confirmationToken: 'server-token', requestId: 'a0000000-0000-4000-8000-000000000001' });
    expect(document.getElementById('toast-message').textContent).toBe('Afternoon blocked');
  });

  test('revalidates an expired warning and prevents duplicate clicks during the operation', async () => {
    const { module, changeAfternoon, confirmAfternoonBlock } = createGuideDashboardModule();
    module.__test.setCurrentGuideId('guide-1');
    changeAfternoon.mockResolvedValueOnce({ data: { requiresConfirmation: true, confirmationToken: 'old' } })
      .mockResolvedValueOnce({ data: { requiresConfirmation: true, confirmationToken: 'renewed' } });
    await Promise.all([module.__test.lockAfternoon('2026-03-30'), module.__test.lockAfternoon('2026-03-30')]);
    expect(changeAfternoon).toHaveBeenCalledTimes(3);
    expect(confirmAfternoonBlock).toHaveBeenCalledTimes(2);
    expect(changeAfternoon.mock.calls[2][0].confirmationToken).toBe('renewed');
  });

  test('assigned shift rejection is displayed without direct writes', async () => {
    const { module, changeAfternoon, firestoreMocks } = createGuideDashboardModule();
    module.__test.setCurrentGuideId('guide-1');
    changeAfternoon.mockRejectedValueOnce({ code: 'functions/failed-precondition', message: 'No se puede modificar: tienes un tour asignado en esta tarde.' });
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await module.__test.lockAfternoon('2026-03-30');
    expect(firestoreMocks.updateDoc).not.toHaveBeenCalled();
    expect(document.getElementById('toast-message').textContent).toContain('tienes un tour asignado');
  });
});

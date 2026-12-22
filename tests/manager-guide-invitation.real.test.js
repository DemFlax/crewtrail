const { loadRealModule } = require('./helpers/load-real-module');
const { createFakeFirestore } = require('./helpers/fake-firestore');

// Assigning a guide has two steps: save the shift, then invite the guide in Google Calendar.
// The manager must never see a shift as fully assigned while the second step has not finished.
const FECHA = '2027-03-13';
const SHIFT = `guides/guide-1/shifts/${FECHA}_T2`;
const TOUR = { eventId: 'event-1', startTime: '18:15', tourName: 'Tour de prueba', slot: 'T2' };
const flush = async () => { for (let i = 0; i < 500; i += 1) await Promise.resolve(); };

function setup({ invite, shift = {} }) {
  const shifts = Object.fromEntries(['MAÑANA', 'T1', 'T2', 'T3'].map((slot) => [
    `guides/guide-1/shifts/${FECHA}_${slot}`, { fecha: FECHA, slot, estado: 'LIBRE' }
  ]));
  Object.assign(shifts[SHIFT], shift);
  const firestore = createFakeFirestore({
    'guides/guide-1': { nombre: 'Guía Uno', email: 'guia1@example.com', estado: 'activo' },
    ...shifts
  });
  const callables = {
    proxyValidateTour: jest.fn(async () => ({ data: { exists: true, eventId: TOUR.eventId, summary: TOUR.tourName } })),
    proxyAddGuideToEvent: jest.fn(invite),
    proxyRemoveGuideFromEvent: jest.fn(async () => ({ data: { success: true } })),
    proxyGetUnassignedTours: jest.fn(async () => ({ data: { tours: [{ ...TOUR, fecha: FECHA, pax: 3 }] } })),
    proxyGetGuideAssignmentCount: jest.fn(async () => ({ data: { counts: {} } }))
  };
  const overrides = {
    './firebase-config.js': { auth: {}, db: firestore.db },
    './manager-menu.js': { initMenu: jest.fn() },
    './tour-guide-group-manager.js': {
      openTourGuideGroup: jest.fn(),
      createTourGuideGroupButton: () => document.createElement('button')
    },
    'firebase/firestore': firestore.sdk,
    'firebase/auth': { onAuthStateChanged: (_auth, callback) => callback({ uid: 'manager' }), signOut: jest.fn() },
    'firebase/functions': { getFunctions: () => ({}), httpsCallable: (_functions, name) => callables[name] }
  };
  overrides['./manager-i18n.js'] = loadRealModule('public/js/manager-i18n.js');
  overrides['./calendar-api.js'] = loadRealModule('public/js/calendar-api.js', { overrides });
  return { firestore, callables, overrides };
}

const DASHBOARD_IDS = ['menu-toggle', 'logout-btn', 'mobile-menu', 'close-menu', 'logout-btn-mobile',
  'toggle-filters', 'calendar-grid', 'toast', 'toast-message'];

async function openDashboard(options) {
  const context = setup(options);
  document.body.innerHTML = `<h2></h2>${DASHBOARD_IDS.map((id) => `<div id="${id}"></div>`).join('')}
    <div id="filters-section"><select id="month-select"></select><select id="year-select"></select>
    <select id="guide-filter"></select><select id="estado-filter"></select></div>`;
  loadRealModule('public/js/manager-dashboard.js', { overrides: context.overrides });
  await flush();
  return {
    ...context,
    afternoon: () => document.querySelectorAll('#calendar-grid select')[1],
    toast: () => document.getElementById('toast-message').textContent,
    choose: async (matcher) => {
      const select = document.querySelectorAll('#calendar-grid select')[1];
      const option = [...select.options].find((item) => matcher.test(item.textContent));
      if (!option) throw new Error(`Option not found in: ${select.textContent}`);
      select.value = option.value;
      select.dispatchEvent(new Event('change'));
      await flush();
    }
  };
}

const assigned = { estado: 'ASIGNADO', eventId: 'event-1', tourName: 'Tour de prueba' };
const succeed = async () => ({ data: { success: true, invited: true } });
const fail = async () => { throw new Error('Calendar unavailable'); };
const neverAnswers = () => new Promise(() => {});

describe('guide invitation after an assignment', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2027-03-10T10:00:00Z'), doNotFake: ['nextTick', 'queueMicrotask'] });
    localStorage.setItem('lang', 'es');
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  describe.each([['desktop', 1200], ['mobile', 390]])('main panel, %s', (_layout, width) => {
    beforeEach(() => { window.innerWidth = width; });

    test('a page closed before the invitation leaves the shift marked as not invited', async () => {
      const panel = await openDashboard({ invite: neverAnswers });
      await panel.choose(/T2/);

      expect(panel.firestore.read(SHIFT).estado).toBe('ASIGNADO');
      const reopened = await openDashboard({ invite: neverAnswers, shift: panel.firestore.read(SHIFT) });
      expect(reopened.afternoon().options[0].textContent).toMatch(/SIN INVITAR T2/);
      expect(reopened.afternoon().className).toMatch(/amber/);
    });

    test('a failed invitation keeps the shift marked as not invited and says so', async () => {
      const panel = await openDashboard({ invite: fail });
      await panel.choose(/T2/);

      expect(panel.afternoon().options[0].textContent).toMatch(/SIN INVITAR T2/);
      expect(panel.toast()).toMatch(/NO se envió/);
    });

    test('an answer without confirmation does not count as an invitation', async () => {
      const panel = await openDashboard({ invite: async () => ({ data: '<html>error</html>' }) });
      await panel.choose(/T2/);

      expect(panel.afternoon().options[0].textContent).toMatch(/SIN INVITAR T2/);
    });

    test('a confirmed invitation shows the shift as assigned', async () => {
      const panel = await openDashboard({ invite: succeed });
      await panel.choose(/T2/);

      expect(panel.firestore.read(SHIFT)).toEqual({ fecha: FECHA, slot: 'T2', updatedAt: 'server-ts', ...assigned });
      expect(panel.afternoon().options[0].textContent).toMatch(/ASIG T2/);
      expect(panel.afternoon().className).not.toMatch(/amber/);
    });

    test('the invitation can be sent again from the shift', async () => {
      const answers = [fail, succeed];
      const panel = await openDashboard({ invite: () => answers.shift()() });
      await panel.choose(/T2/);
      await panel.choose(/Enviar invitación/i);

      expect(panel.callables.proxyAddGuideToEvent).toHaveBeenLastCalledWith(
        { eventId: 'event-1', guideEmail: 'guia1@example.com' });
      expect(panel.callables.proxyAddGuideToEvent).toHaveBeenCalledTimes(2);
      expect(panel.afternoon().options[0].textContent).toMatch(/ASIG T2/);
    });

    test('a failed resend keeps the not invited label selected', async () => {
      const panel = await openDashboard({ invite: fail });
      await panel.choose(/T2/);
      await panel.choose(/Enviar invitación/i);

      expect(panel.afternoon().selectedOptions[0]?.textContent).toMatch(/SIN INVITAR T2/);
    });

    test('releasing a shift that was not invited leaves it clean', async () => {
      const panel = await openDashboard({ invite: fail });
      await panel.choose(/T2/);
      await panel.choose(/Liberar/i);

      expect(panel.firestore.read(SHIFT)).toEqual({ fecha: FECHA, slot: 'T2', estado: 'LIBRE', updatedAt: 'server-ts' });
    });

    test('shifts assigned before this change still show as assigned', async () => {
      const panel = await openDashboard({ invite: succeed, shift: assigned });
      expect(panel.afternoon().options[0].textContent).toMatch(/ASIG T2/);
    });
  });

  describe('pending tours screen', () => {
    async function assignFromPending(invite) {
      const context = setup({ invite });
      document.body.innerHTML = `<div id="loading-state"></div><div id="tours-container"></div>
        <div id="empty-state"></div><span id="total-unassigned"></span><button id="logout-btn"></button>`;
      loadRealModule('public/js/manager-unassigned-tours.js', { overrides: context.overrides });
      await flush();
      const select = document.querySelector('[data-event-id] select');
      window.assignGuide('event-1', FECHA, 'T2', 'guide-1', select);
      await flush();
      return context.firestore.read(SHIFT);
    }

    test.each([['a page closed before the invitation', neverAnswers], ['a failed invitation', fail]])(
      '%s shows in the main panel as not invited', async (_name, invite) => {
        const shift = await assignFromPending(invite);
        expect(shift.estado).toBe('ASIGNADO');
        window.innerWidth = 1200;
        const panel = await openDashboard({ invite, shift });
        expect(panel.afternoon().options[0].textContent).toMatch(/SIN INVITAR T2/);
      });

    test('a confirmed invitation leaves no mark', async () => {
      expect(await assignFromPending(succeed)).toEqual({ fecha: FECHA, slot: 'T2', updatedAt: 'server-ts', ...assigned });
    });
  });
});

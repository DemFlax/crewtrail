const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { loadRealModule } = require('./helpers/load-real-module');

function setup(shiftState = 'LIBRE', tour = { exists: true, eventId: 'event-example', summary: 'Invented walk' }, conflict = false) {
  document.body.innerHTML = '<button id="logout-btn"></button><button id="menu-toggle"></button><button id="close-menu"></button><div id="mobile-menu"></div><button id="logout-btn-mobile"></button><button id="toggle-filters"></button><div id="filters-section"></div><div id="toast"></div><div id="toast-message"></div>';
  const shift = { estado: shiftState, fecha: '2026-10-12', slot: 'T1' };
  const firestore = {
    doc: jest.fn((...parts) => ({ parts })),
    getDoc: jest.fn(async ref => ({ data: () => ref.parts.length === 2 ? shift : { email: 'guide@example.com' } })),
    updateDoc: jest.fn(async () => {}),
    collection: jest.fn((...parts) => ({ parts })),
    where: jest.fn((...parts) => ({ parts })),
    query: jest.fn((...parts) => ({ parts })),
    getDocs: jest.fn(async ref => ref.parts?.[0]?.parts?.length === 2
      ? { docs: conflict ? [{ id: 'other-guide', data: () => ({ nombre: 'Bruno Mar' }) }] : [] }
      : { empty: !conflict, docs: conflict ? [{}] : [] }),
    onSnapshot: jest.fn(), serverTimestamp: jest.fn(() => 'timestamp'), deleteField: jest.fn()
  };
  const calendar = {
    validateTour: jest.fn(async () => tour),
    addGuideToCalendarEvent: jest.fn(async () => {}),
    removeGuideFromCalendarEvent: jest.fn()
  };
  const loaded = loadRealModule('public/js/manager-dashboard.js', {
    appendCode: 'module.exports.handleShiftAction = handleShiftAction;',
    overrides: {
      './firebase-config.js': { db: {}, auth: {} },
      './manager-i18n.js': { initManagerI18n: jest.fn(), syncLang: jest.fn(), t: key => key },
      './calendar-api.js': calendar,
      './tour-guide-group-manager.js': { openTourGuideGroup: jest.fn() },
      'firebase/firestore': firestore,
      'firebase/auth': { onAuthStateChanged: jest.fn(), signOut: jest.fn() }
    }
  });
  return { loaded, firestore, calendar };
}

const event = () => ({ target: { value: 'ASIGNAR', disabled: false } });

test('a shift outside LIBRE is rejected before tour validation', async () => {
  const { loaded, firestore, calendar } = setup('NO_DISPONIBLE');
  await loaded.handleShiftAction(event(), 'guides/guide-one/shifts/shift-one', 'guide-one');
  expect(calendar.validateTour).not.toHaveBeenCalled();
  expect(firestore.updateDoc).not.toHaveBeenCalled();
});

test('a missing tour does not assign the shift', async () => {
  const { loaded, firestore } = setup('LIBRE', { exists: false });
  await loaded.handleShiftAction(event(), 'guides/guide-one/shifts/shift-one', 'guide-one');
  expect(firestore.updateDoc).not.toHaveBeenCalled();
});

test('an already assigned guide blocks a second assignment', async () => {
  const { loaded, firestore } = setup('LIBRE', undefined, true);
  await loaded.handleShiftAction(event(), 'guides/guide-one/shifts/shift-one', 'guide-one');
  expect(firestore.updateDoc).not.toHaveBeenCalled();
});

test.each([false, true])('assignment persists and invites by email; invitation failure=%s', async fail => {
  const { loaded, firestore, calendar } = setup();
  if (fail) calendar.addGuideToCalendarEvent.mockRejectedValueOnce(new Error('calendar unavailable'));
  const errorLog = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await loaded.handleShiftAction(event(), 'guides/guide-one/shifts/shift-one', 'guide-one');
  } finally { errorLog.mockRestore(); }
  expect(firestore.updateDoc).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
    estado: 'ASIGNADO', eventId: 'event-example', tourName: 'Invented walk'
  }));
  expect(calendar.addGuideToCalendarEvent).toHaveBeenCalledWith('event-example', 'guide@example.com');
  expect(firestore.updateDoc.mock.invocationCallOrder[0]).toBeLessThan(calendar.addGuideToCalendarEvent.mock.invocationCallOrder[0]);
});

test('preserves SLOT_TIMES and shifts states defined in frontend and backend', () => {
  const content = fs.readFileSync(path.resolve(__dirname, '../public/js/tour-details.js'), 'utf8');
  const match = content.match(/const SLOT_TIMES = ({[\s\S]*?});/);
  expect(match).toBeTruthy();
  const slotTimes = vm.runInNewContext(`(${match[1]})`);
  expect(slotTimes).toEqual({ MAÑANA: '12:00', T1: '17:15', T2: '18:15', T3: '19:15' });

  const backendContent = fs.readFileSync(path.resolve(__dirname, '../functions/src/afternoon-guide-availability.js'), 'utf8');
  const stateMatch = backendContent.match(/const VALID_STATES = new Set\((\[[^\]]+\])\);/);
  expect(stateMatch).toBeTruthy();
  const validStates = vm.runInNewContext(stateMatch[1]);
  expect(validStates.sort()).toEqual(['ASIGNADO', 'LIBRE', 'NO_DISPONIBLE']);

  const managerContent = fs.readFileSync(path.resolve(__dirname, '../public/js/manager-dashboard.js'), 'utf8');
  expect(managerContent).toContain("shiftData.estado !== 'LIBRE'");
  expect(managerContent).toContain("where('estado', '==', 'ASIGNADO')");
  expect(managerContent).toContain("estado: 'ASIGNADO'");
  expect(managerContent).toContain("estado: 'LIBRE'");

  const guideContent = fs.readFileSync(path.resolve(__dirname, '../public/js/guide-dashboard.js'), 'utf8');
  expect(guideContent).toContain("shift.estado === 'ASIGNADO'");
  expect(guideContent).toContain("shift.estado === 'NO_DISPONIBLE'");
  expect(guideContent).toContain("estado: 'NO_DISPONIBLE'");
  expect(guideContent).toContain("estado: 'LIBRE'");
});

test('releasing an assigned shift transitions its estado to LIBRE', async () => {
  const { loaded, firestore } = setup('ASIGNADO', { exists: true, eventId: 'event-example' });
  const releaseEvent = { target: { value: 'LIBERAR', disabled: false } };
  await loaded.handleShiftAction(releaseEvent, 'guides/guide-one/shifts/shift-one', 'guide-one');
  expect(firestore.updateDoc).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
    estado: 'LIBRE'
  }));
});

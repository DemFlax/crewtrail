const { loadRealModule } = require('./helpers/load-real-module');

const tour = { eventId: 'big-tour', fecha: '2026-11-12', slot: 'T1', tourName: 'Grupo grande [53]' };
function setup() {
  const state = { totalPax: 53, revision: 'revision-1', calendarPending: 0, syncing: false,
    guides: ['g1', 'g2', 'g3', 'g4'].map(guideId => ({ guideId, name: guideId,
      active: true, available: true, selected: false, pax: null })) };
  const calls = {
    getTourGuideGroup: jest.fn(async () => ({ data: state })),
    saveTourGuideGroup: jest.fn(async () => ({ data: { saved: true, calendarPending: false } })),
    retryTourGuideGroupCalendar: jest.fn(async () => ({ data: { calendarPending: false } }))
  };
  const module = loadRealModule('public/js/tour-guide-group-manager.js', { overrides: {
    'firebase/functions': { getFunctions: () => ({}), httpsCallable: (_functions, name) => calls[name] }
  } });
  return { module, state, calls };
}
const tick = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };

describe('gestión permanente de varios guías', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    localStorage.clear();
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new Event('close')); };
    window.confirm = jest.fn(() => true);
  });
  test('la validación impide repetir 53 pax para cada guía y acepta 18/18/17', () => {
    const { module } = setup();
    expect(module.validateGroupAllocation([{ pax: 53 }, { pax: 53 }], 53)).toBe(false);
    expect(module.validateGroupAllocation([{ pax: 18 }, { pax: 18 }, { pax: 17 }], 53)).toBe(true);
    expect(module.validateGroupAllocation([{ pax: 18.5 }, { pax: 34.5 }], 53)).toBe(false);
  });
  test('reparte 53 pax entre tres o cuatro guías y envía la selección al backend', async () => {
    const { module, calls } = setup();
    await module.openTourGuideGroup(tour);
    const checkboxes = [...document.querySelectorAll('input[type=checkbox]')];
    checkboxes.slice(0, 3).forEach(box => { box.checked = true; box.dispatchEvent(new Event('change')); });
    document.querySelector('[data-split]').click();
    expect([...document.querySelectorAll('input[type=number]')].slice(0, 3).map(input => input.value)).toEqual(['18', '18', '17']);
    checkboxes[3].checked = true; checkboxes[3].dispatchEvent(new Event('change'));
    document.querySelector('[data-split]').click();
    document.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
    await tick();
    expect(calls.saveTourGuideGroup).toHaveBeenCalledWith({ eventId: tour.eventId, fecha: tour.fecha, slot: tour.slot,
      assignments: [{ guideId: 'g1', pax: 14 }, { guideId: 'g2', pax: 13 }, { guideId: 'g3', pax: 13 }, { guideId: 'g4', pax: 13 }],
      revision: 'revision-1' });
  });
  test('guías no disponibles no pueden seleccionarse', async () => {
    const { module, state } = setup();
    state.guides[0].available = false; state.guides[0].reason = 'busy';
    await module.openTourGuideGroup(tour);
    expect(document.querySelector('input[type=checkbox]').disabled).toBe(true);
    expect(document.body.textContent).toContain('Has another tour');
  });
  test('un reparto inválido no invoca el guardado', async () => {
    const { module, calls } = setup();
    await module.openTourGuideGroup(tour);
    const checkbox = document.querySelector('input[type=checkbox]');
    checkbox.checked = true; checkbox.dispatchEvent(new Event('change'));
    document.querySelector('input[type=number]').value = '53.5';
    document.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
    await tick();
    expect(calls.saveTourGuideGroup).not.toHaveBeenCalled();
    expect(document.querySelector('[data-status]').textContent).toContain('Enter whole pax numbers');
  });
  test('muestra reintento si Calendar está pendiente y conserva el aviso', async () => {
    const { module, state, calls } = setup();
    state.calendarPending = 1;
    await module.openTourGuideGroup(tour);
    expect(document.querySelector('[data-retry]').classList.contains('hidden')).toBe(false);
    expect(document.querySelector('[data-status]').textContent).toContain('saved in the app');
    document.querySelector('[data-retry]').click();
    await tick();
    expect(calls.retryTourGuideGroupCalendar).toHaveBeenCalledWith({ eventId: tour.eventId, fecha: tour.fecha, slot: tour.slot });
  });
  test('los títulos externos se muestran como texto sin insertar HTML', async () => {
    const { module, state } = setup();
    state.guides[0].name = '<img src=x onerror=alert(1)>';
    await module.openTourGuideGroup({ ...tour, tourName: '<script>bad()</script>' });
    expect(document.querySelector('img, script')).toBeNull();
    expect(document.querySelector('[data-tour]').textContent).toBe('<script>bad()</script>');
  });
});

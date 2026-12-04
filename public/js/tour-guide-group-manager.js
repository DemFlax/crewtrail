import { getFunctions, httpsCallable } from 'firebase/functions';

const functions = getFunctions(undefined, 'us-central1');
const translations = {
  es: { button: 'Gestionar varios guías', title: 'Guías y subgrupos', loading: 'Cargando disponibilidad…',
    help: 'Selecciona los guías y los pax de cada subgrupo. La suma debe coincidir con el total del evento.',
    total: 'Pax del evento', split: 'Repartir pax por igual', save: 'Guardar reparto', close: 'Cerrar',
    retry: 'Reintentar Calendar', reload: 'Recargar disponibilidad', pax: 'Pax del subgrupo',
    busy: 'Tiene otro tour', inactive: 'Guía inactivo', unavailable: 'No disponible o sin turnos',
    saved: 'Reparto guardado e invitaciones sincronizadas.', empty: 'No hay guías disponibles.',
    pending: 'El reparto está guardado en la app. Quedan invitaciones o retiradas pendientes en Calendar; puedes reintentarlas.',
    syncing: 'Se está sincronizando este evento. Espera y recarga el reparto.',
    invalid: 'Introduce pax enteros entre 1 y 99 para cada guía. La suma debe coincidir con el evento.',
    removeAll: 'Vas a retirar todas las asignaciones de este evento. ¿Continuar?',
    sum: 'Pax repartidos', missing: 'Calendar no indica un total de pax válido. Corrige los pax del evento antes de guardar.',
    noApp: 'Invitado en Calendar; aún sin turno en la app', error: 'No se pudo completar la operación.' },
  en: { button: 'Manage multiple guides', title: 'Guides and subgroups', loading: 'Loading availability…',
    help: 'Select the guides and the pax for each subgroup. Their sum must match the event total.',
    total: 'Event pax', split: 'Split pax equally', save: 'Save allocation', close: 'Close',
    retry: 'Retry Calendar', reload: 'Reload availability', pax: 'Subgroup pax',
    busy: 'Has another tour', inactive: 'Inactive guide', unavailable: 'Unavailable or missing shifts',
    saved: 'Allocation saved and invitations synchronized.', empty: 'No guides available.',
    pending: 'The allocation is saved in the app. Some Calendar invitations or removals are pending; you can retry them.',
    syncing: 'This event is being synchronized. Wait and reload the allocation.',
    invalid: 'Enter whole pax numbers between 1 and 99 for each guide. Their sum must match the event total.',
    removeAll: 'This will remove every assignment for this event. Continue?',
    sum: 'Allocated pax', missing: 'Calendar has no valid pax total. Correct the event pax before saving.',
    noApp: 'Invited in Calendar; not yet assigned in the app', error: 'The operation could not be completed.' }
};

const strings = () => translations[localStorage.getItem('lang') === 'es' ? 'es' : 'en'];
const targetFor = tour => ({ eventId: tour.eventId, fecha: tour.fecha, slot: tour.slot });

export function validateGroupAllocation(assignments, totalPax) {
  return assignments.length === 0 || (Number.isInteger(totalPax) && totalPax > 0 &&
    assignments.every(item => Number.isInteger(item.pax) && item.pax >= 1 && item.pax <= 99) &&
    assignments.reduce((sum, item) => sum + item.pax, 0) === totalPax);
}

export function createTourGuideGroupButton(tour, onSaved) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = strings().button;
  button.className = 'w-full sm:w-auto px-4 py-3 mt-3 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold';
  button.addEventListener('click', event => {
    event.stopPropagation();
    openTourGuideGroup(tour, onSaved);
  });
  return button;
}

export async function openTourGuideGroup(tour, onSaved = async () => {}) {
  const text = strings();
  const previousFocus = document.activeElement;
  const dialog = document.createElement('dialog');
  dialog.className = 'w-full max-w-xl rounded-xl p-0 bg-white dark:bg-gray-800 text-gray-900 dark:text-white shadow-xl';
  dialog.setAttribute('aria-label', text.title);
  dialog.innerHTML = `
    <form class="p-4 sm:p-6 space-y-4">
      <h2 class="text-xl font-bold"></h2>
      <p data-tour class="font-semibold break-words"></p>
      <p data-help class="text-sm text-gray-600 dark:text-gray-300"></p>
      <p data-total class="font-semibold"></p>
      <div data-guides class="space-y-3 max-h-80 overflow-y-auto"></div>
      <p data-sum class="font-semibold" aria-live="polite"></p>
      <p data-status class="text-sm whitespace-pre-line" role="status" aria-live="polite"></p>
      <div class="flex flex-wrap gap-2">
        <button data-split type="button" class="px-3 py-2 rounded-lg bg-gray-100 dark:bg-gray-700 text-sm"></button>
        <button data-reload type="button" class="px-3 py-2 rounded-lg bg-gray-100 dark:bg-gray-700 text-sm"></button>
        <button data-retry type="button" class="hidden px-3 py-2 rounded-lg bg-amber-100 text-amber-900 text-sm"></button>
      </div>
      <div class="flex justify-end gap-3">
        <button data-close type="button" class="px-4 py-2 rounded-lg border border-gray-300 dark:border-gray-600"></button>
        <button data-save type="submit" class="px-4 py-2 rounded-lg bg-sky-600 text-white disabled:opacity-50"></button>
      </div>
    </form>`;
  dialog.querySelector('h2').textContent = text.title;
  dialog.querySelector('[data-tour]').textContent = tour.tourName || tour.summary || '';
  dialog.querySelector('[data-help]').textContent = text.help;
  for (const name of ['split', 'reload', 'retry', 'close', 'save']) {
    dialog.querySelector(`[data-${name}]`).textContent = text[name];
  }
  document.body.appendChild(dialog);
  dialog.showModal();
  const form = dialog.querySelector('form');
  const status = dialog.querySelector('[data-status]');
  const saveButton = dialog.querySelector('[data-save]');
  const retryButton = dialog.querySelector('[data-retry]');
  let state = null;
  let busy = false;
  let rows = [];
  let changed = false;

  const message = (value, error = false) => {
    status.textContent = value;
    status.className = `text-sm whitespace-pre-line ${error ? 'text-red-600 dark:text-red-400' : 'text-sky-700 dark:text-sky-300'}`;
  };
  const allocation = () => rows.filter(row => row.checkbox.checked)
    .map(row => ({ guideId: row.guide.guideId, pax: Number(row.pax.value) }));
  function updateSum() {
    const items = allocation();
    const sum = items.reduce((total, item) => total + (Number.isFinite(item.pax) ? item.pax : 0), 0);
    dialog.querySelector('[data-sum]').textContent = `${text.sum}: ${sum} / ${state?.totalPax || 0}`;
    saveButton.disabled = busy || !state || state.syncing || !validateGroupAllocation(items, state.totalPax);
  }
  function setBusy(value) {
    busy = value;
    dialog.querySelectorAll('button, input').forEach(element => { element.disabled = value; });
    rows.forEach(row => {
      row.checkbox.disabled = value || (!row.guide.available && !row.checkbox.checked);
      row.pax.disabled = value || !row.checkbox.checked;
    });
    updateSum();
  }
  async function load() {
    state = null;
    setBusy(true);
    message(text.loading);
    try {
      const result = await httpsCallable(functions, 'getTourGuideGroup')(targetFor(tour));
      if (!dialog.isConnected) return;
      state = result.data;
      dialog.querySelector('[data-total]').textContent = `${text.total}: ${state.totalPax}`;
      const container = dialog.querySelector('[data-guides]');
      container.replaceChildren();
      rows = [];
      for (const guide of state.guides.filter(guide => guide.active || guide.selected)) {
        const label = document.createElement('div');
        label.className = 'flex items-center gap-3 border border-gray-200 dark:border-gray-600 rounded-lg p-3';
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = guide.selected;
        checkbox.setAttribute('aria-label', guide.name);
        const description = document.createElement('span');
        description.className = 'flex-1 text-sm';
        description.textContent = guide.name;
        const detail = document.createElement('span');
        detail.className = 'block text-xs text-gray-500 dark:text-gray-400';
        detail.textContent = guide.reason ? text[guide.reason] : guide.invited && !guide.assigned ? text.noApp : '';
        description.appendChild(detail);
        const pax = document.createElement('input');
        pax.type = 'number';
        pax.min = '1'; pax.max = '99'; pax.step = '1';
        pax.value = guide.pax ?? '';
        pax.placeholder = 'Pax';
        pax.setAttribute('aria-label', `${guide.name} — ${text.pax}`);
        pax.className = 'w-20 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 p-2 text-sm';
        label.append(checkbox, description, pax);
        container.appendChild(label);
        rows.push({ guide, checkbox, pax });
        checkbox.addEventListener('change', () => { pax.disabled = !checkbox.checked; updateSum(); });
        pax.addEventListener('input', updateSum);
      }
      if (!rows.length) container.textContent = text.empty;
      retryButton.classList.toggle('hidden', !state.calendarPending);
      message(state.syncing ? text.syncing : state.calendarPending ? text.pending : state.totalPax < 1 ? text.missing : '');
    } catch (error) { message(error.message || text.error, true); }
    finally { if (dialog.isConnected) setBusy(false); }
  }
  dialog.querySelector('[data-split]').onclick = () => {
    const selected = rows.filter(row => row.checkbox.checked);
    if (!selected.length || !Number.isInteger(state?.totalPax)) return;
    selected.forEach((row, index) => {
      row.pax.value = Math.floor(state.totalPax / selected.length) + (index < state.totalPax % selected.length ? 1 : 0);
    });
    updateSum();
  };
  dialog.querySelector('[data-reload]').onclick = load;
  dialog.querySelector('[data-close]').onclick = () => { if (!busy) dialog.close(); };
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    dialog.remove();
    previousFocus?.focus();
    if (changed) Promise.resolve(onSaved()).catch(error => console.error('Error recargando los tours:', error.message));
  });
  retryButton.onclick = async () => {
    setBusy(true);
    try {
      const result = await httpsCallable(functions, 'retryTourGuideGroupCalendar')(targetFor(tour));
      await load();
      message(result.data.calendarPending ? text.pending : text.saved);
      changed = true;
    } catch (error) { message(error.message || text.error, true); }
    finally { setBusy(false); }
  };
  form.onsubmit = async event => {
    event.preventDefault();
    const assignments = allocation();
    if (busy || !state || !validateGroupAllocation(assignments, state.totalPax)) { message(text.invalid, true); return; }
    if (!assignments.length && !window.confirm(text.removeAll)) return;
    setBusy(true);
    try {
      const result = await httpsCallable(functions, 'saveTourGuideGroup')({ ...targetFor(tour), assignments, revision: state.revision });
      changed = true;
      await load();
      message(result.data.calendarPending ? text.pending : text.saved);
    } catch (error) { message(error.message || text.error, true); }
    finally { setBusy(false); }
  };
  await load();
}

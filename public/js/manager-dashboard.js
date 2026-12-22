import { auth, db } from './firebase-config.js';
import { initManagerI18n, syncLang, t } from './manager-i18n.js';
import { validateTour, addGuideToCalendarEvent, confirmGuideInvitation, isInvitationPending, removeGuideFromCalendarEvent } from './calendar-api.js';
import { openTourGuideGroup } from './tour-guide-group-manager.js';
import {
  collection,
  updateDoc,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  onSnapshot,
  serverTimestamp,
  deleteField
} from 'firebase/firestore';
import { onAuthStateChanged, signOut } from 'firebase/auth';



const i18n = {
  es: {
    'calendar.title': 'Calendario de Turnos',
    'calendar.date': 'Fecha',
    'dashboard.morning': 'MAÑANA',
    'dashboard.afternoon': 'TARDE',
    'dashboard.assigned': '✅ ASIG',
    'dashboard.release': '↩ Liberar',
    'dashboard.notInvited': '⏳ SIN INVITAR',
    'dashboard.sendInvitation': '✉ Enviar invitación',
    'dashboard.unavailableShort': '🚫 NO DISP',
    'dashboard.free': '🟢 LIBRE',
    'dashboard.assignedFull': 'ASIGNADO',
    'dashboard.releaseFull': 'LIBERAR',
    'dashboard.freeFull': 'LIBRE',
    'dashboard.assignShort': 'Asig',
    'dashboard.partial': 'PARC',
    'filters.month': 'Mes',
    'filters.guide': 'Guía',
    'filters.status': 'Estado',
    'filters.allGuides': 'Todos los guías',
    'filters.allStates': 'Todos los estados',
    'filters.onlyFree': 'Solo Libres',
    'filters.assigned': 'Asignados',
    'filters.unavailable': 'No Disponibles',
    'empty.noGuides': 'No hay guías que coincidan con el filtro.',
    'empty.noShifts': 'No hay turnos en este periodo',
    'loading.calendar': 'Cargando calendario...',
    'actions.assign': 'Asignar',
    'toast.shiftReleased': 'Turno liberado correctamente',
    'toast.shiftUnavailable': 'ERROR: Turno no disponible',
    'toast.noTour': 'ERROR: NO EXISTE TOUR EN ESE HORARIO',
    'toast.shiftAssignedTo': 'ERROR: Turno ya asignado a',
    'toast.shiftAssigned': 'Turno asignado e invitación enviada',
    'toast.shiftAssignedCalendarError': 'Turno guardado, pero la invitación NO se envió. Ábrelo y pulsa «Enviar invitación».',
    'toast.validatingTour': 'Validando tour en calendario...',
    'toast.addingGuideToCalendar': 'Añadiendo guía al evento Calendar...',
    'toast.errorPrefix': 'Error:'
  },
  en: {
    'calendar.title': 'Shifts Calendar',
    'calendar.date': 'Date',
    'dashboard.morning': 'MORNING',
    'dashboard.afternoon': 'AFTERNOON',
    'dashboard.assigned': '✅ ASGD',
    'dashboard.release': '↩ Release',
    'dashboard.notInvited': '⏳ NOT INVITED',
    'dashboard.sendInvitation': '✉ Send invitation',
    'dashboard.unavailableShort': '🚫 N/A',
    'dashboard.free': '🟢 FREE',
    'dashboard.assignedFull': 'ASSIGNED',
    'dashboard.releaseFull': 'RELEASE',
    'dashboard.freeFull': 'FREE',
    'dashboard.assignShort': 'ASGN',
    'dashboard.partial': 'PART',
    'filters.month': 'Month',
    'filters.guide': 'Guide',
    'filters.status': 'Status',
    'filters.allGuides': 'All guides',
    'filters.allStates': 'All statuses',
    'filters.onlyFree': 'Only free',
    'filters.assigned': 'Assigned',
    'filters.unavailable': 'Unavailable',
    'empty.noGuides': 'No guides match the filter.',
    'empty.noShifts': 'No shifts in this period',
    'loading.calendar': 'Loading calendar...',
    'actions.assign': 'Assign',
    'toast.shiftReleased': 'Shift released successfully',
    'toast.shiftUnavailable': 'ERROR: Shift not available',
    'toast.noTour': 'ERROR: No tour exists at that time',
    'toast.shiftAssignedTo': 'ERROR: Shift already assigned to',
    'toast.shiftAssigned': 'Shift assigned and invite sent',
    'toast.shiftAssignedCalendarError': 'Shift saved, but the invitation was NOT sent. Open it and choose "Send invitation".',
    'toast.validatingTour': 'Validating tour in Calendar...',
    'toast.addingGuideToCalendar': 'Adding guide to the Calendar event...',
    'toast.errorPrefix': 'Error:'
  }
};

const monthNames = {
  es: ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
};

const getLang = () => (localStorage.getItem('lang') === 'es' ? 'es' : 'en');
const getLocale = () => (getLang() === 'en' ? 'en-US' : 'es-ES');

let currentUser = null;
let guidesUnsubscribe = null;
let shiftsUnsubscribes = [];
let allGuides = [];
let openDate = null;
const MOBILE_ASSIGNED_COLORS = 'bg-sky-500 dark:bg-sky-600 text-white border-sky-400 dark:border-sky-500';
const DESKTOP_ASSIGNED_COLORS = 'bg-sky-600 dark:bg-sky-700 text-white';

function isMobile() {
  return window.innerWidth < 768;
}

onAuthStateChanged(auth, (user) => {
  if (user) {
    currentUser = user;
    initManagerI18n(i18n);
    updateFilterLabels();
    loadGuides();
    initFilters();
  } else {
    window.location.href = '/login.html';
  }
});

window.addEventListener('languagechange', (event) => {
  syncLang(event?.detail?.lang || localStorage.getItem('lang'));
  updateFilterLabels();
  loadCalendar();
});

function loadGuides() {
  const guidesQuery = query(collection(db, 'guides'), where('estado', '==', 'activo'));
  if (guidesUnsubscribe) guidesUnsubscribe();
  guidesUnsubscribe = onSnapshot(guidesQuery, (snapshot) => {
    allGuides = [];
    snapshot.forEach((docSnap) => {
      const guideId = docSnap.id;
      const guide = docSnap.data();
      allGuides.push({ ...guide, id: guideId });
    });
    updateGuideFilter();
  });
}

function updateGuideFilter() {
  const guideFilter = document.getElementById('guide-filter');
  if (!guideFilter) return;
  guideFilter.innerHTML = `<option value="">${t('filters.allGuides')}</option>`;
  allGuides.forEach(guide => {
    guideFilter.innerHTML += `<option value="${guide.id}">${guide.nombre}</option>`;
  });
}

function updateFilterLabels() {
  const calendarTitle = document.querySelector('h2');
  if (calendarTitle) calendarTitle.textContent = t('calendar.title');

  const filtersSection = document.getElementById('filters-section');
  if (!filtersSection) return;

  const labels = filtersSection.querySelectorAll('label');
  if (labels[0]) labels[0].childNodes[labels[0].childNodes.length - 1].textContent = ` ${t('filters.month')}`;
  if (labels[1]) labels[1].childNodes[labels[1].childNodes.length - 1].textContent = ` ${t('filters.guide')}`;
  if (labels[2]) labels[2].childNodes[labels[2].childNodes.length - 1].textContent = ` ${t('filters.status')}`;

  const monthSelect = document.getElementById('month-select');
  if (monthSelect) {
    const selected = monthSelect.value || '01';
    monthSelect.innerHTML = monthNames[getLang()]
      .map((name, idx) => `<option value="${String(idx + 1).padStart(2, '0')}">${name}</option>`)
      .join('');
    monthSelect.value = selected;
  }

  const estadoFilter = document.getElementById('estado-filter');
  if (estadoFilter) {
    const selected = estadoFilter.value;
    estadoFilter.innerHTML = `
      <option value="">${t('filters.allStates')}</option>
      <option value="LIBRE">${t('filters.onlyFree')}</option>
      <option value="ASIGNADO">${t('filters.assigned')}</option>
      <option value="NO_DISPONIBLE">${t('filters.unavailable')}</option>
    `;
    estadoFilter.value = selected;
  }

  const loadingText = document.querySelector('#calendar-grid p');
  if (loadingText) loadingText.textContent = t('loading.calendar');
}
function initFilters() {
  const monthSelect = document.getElementById('month-select');
  const yearSelect = document.getElementById('year-select');
  const estadoFilter = document.getElementById('estado-filter');
  const guideFilter = document.getElementById('guide-filter');

  const currentYear = new Date().getFullYear();
  for (let y = currentYear - 1; y <= currentYear + 1; y++) {
    yearSelect.innerHTML += `<option value="${y}">${y}</option>`;
  }

  const today = new Date();
  monthSelect.value = String(today.getMonth() + 1).padStart(2, '0');
  yearSelect.value = currentYear;

  monthSelect.addEventListener('change', () => {
    openDate = null;
    loadCalendar();
  });
  yearSelect.addEventListener('change', () => {
    openDate = null;
    loadCalendar();
  });
  estadoFilter.addEventListener('change', loadCalendar);
  if (guideFilter) guideFilter.addEventListener('change', loadCalendar);

  loadCalendar();
}

async function loadCalendar() {
  const monthSelect = document.getElementById('month-select');
  const yearSelect = document.getElementById('year-select');
  const estadoFilter = document.getElementById('estado-filter').value;
  const guideFilter = document.getElementById('guide-filter');
  const selectedGuideId = guideFilter ? guideFilter.value : '';

  const month = monthSelect.value;
  const year = yearSelect.value;

  if (!month || !year) return;

  const startDate = `${year}-${month}-01`;
  const endDate = `${year}-${month}-${String(new Date(year, month, 0).getDate()).padStart(2, '0')}`;

  shiftsUnsubscribes.forEach(unsub => unsub());
  shiftsUnsubscribes = [];

  const guidesSnapshot = await getDocs(query(collection(db, 'guides'), where('estado', '==', 'activo')));
  let guides = [];
  guidesSnapshot.forEach((guideDoc) => {
    const guideId = guideDoc.id;
    const guide = guideDoc.data();
    guides.push({ ...guide, id: guideId });
  });

  if (selectedGuideId) {
    guides = guides.filter(g => g.id === selectedGuideId);
  }

  const allShifts = new Map();

  for (const guide of guides) {
    const shiftsQuery = query(
      collection(db, 'guides', guide.id, 'shifts'),
      where('fecha', '>=', startDate),
      where('fecha', '<=', endDate)
    );

    const unsub = onSnapshot(shiftsQuery, (snapshot) => {
      snapshot.forEach(docSnap => {
        const data = docSnap.data();
        const key = `${guide.id}_${data.fecha}_${data.slot}`;
        allShifts.set(key, {
          id: docSnap.id,
          guideId: guide.id,
          docPath: `guides/${guide.id}/shifts/${docSnap.id}`,
          ...data
        });
      });
      renderCalendar(allShifts, guides, estadoFilter);
    });

    shiftsUnsubscribes.push(unsub);
  }

  if (guides.length === 0) {
    renderCalendar(new Map(), guides, estadoFilter);
  }
}

function renderCalendar(shiftsMap, guides, estadoFilter) {
  const shiftsByDate = {};
  Array.from(shiftsMap.values()).forEach(shift => {
    if (estadoFilter && shift.estado !== estadoFilter) return;
    if (!shiftsByDate[shift.fecha]) shiftsByDate[shift.fecha] = [];
    shiftsByDate[shift.fecha].push(shift);
  });

  if (isMobile()) {
    renderMobileAccordion(shiftsByDate, guides);
  } else {
    renderDesktopCalendar(shiftsByDate, guides);
  }
}

function renderMobileAccordion(shiftsByDate, guides) {
  const calendarGrid = document.getElementById('calendar-grid');
  calendarGrid.innerHTML = '';
  const dates = Object.keys(shiftsByDate).sort();

  if (guides.length === 0) {
    calendarGrid.innerHTML = `<p class="text-center text-gray-500 dark:text-gray-400 py-4 text-sm">${t('empty.noGuides')}</p>`;
    return;
  }

  if (dates.length === 0) {
    calendarGrid.innerHTML = `<p class="text-center text-gray-500 dark:text-gray-400 py-4 text-sm">${t('empty.noShifts')}</p>`;
    return;
  }

  const accordion = document.createElement('div');
  accordion.className = 'space-y-2';

  dates.forEach(fecha => {
    const shifts = shiftsByDate[fecha];
    const dateObj = new Date(fecha + 'T12:00:00');
    const dayName = dateObj.toLocaleDateString(getLocale(), { weekday: 'short' });
    const day = dateObj.getDate();
    const month = dateObj.getMonth() + 1;
    const isOpen = openDate === fecha;

    const dateCard = document.createElement('div');
    dateCard.className = 'bg-white dark:bg-gray-800 rounded-xl shadow overflow-hidden';

    const header = document.createElement('div');
    header.className = 'flex items-center justify-between p-3 cursor-pointer bg-gradient-to-r from-sky-500 to-cyan-600 dark:from-sky-700 dark:to-cyan-800 text-white';
    header.onclick = () => toggleDate(fecha);
    header.innerHTML = `
      <span class="font-semibold">${dayName.charAt(0).toUpperCase() + dayName.slice(1)} ${day}/${month}</span>
      <span class="text-xl transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}">▼</span>
    `;

    const content = document.createElement('div');
    content.className = `overflow-hidden transition-all duration-300 ${isOpen ? 'max-h-[2000px]' : 'max-h-0'}`;
    content.id = `date-${fecha}`;

    const guidesList = document.createElement('div');
    guidesList.className = 'divide-y divide-gray-200 dark:divide-gray-700';

    guides.forEach(guide => {
      const morningShift = shifts.find(s => s.slot === 'MAÑANA' && s.guideId === guide.id);
      const afternoonShifts = shifts.filter(s => ['T1', 'T2', 'T3'].includes(s.slot) && s.guideId === guide.id);

      const guideRow = document.createElement('div');
      guideRow.className = 'p-3';
      guideRow.innerHTML = `
        <div class="font-medium text-sm mb-2 text-gray-800 dark:text-gray-200 flex items-center gap-2">
          <span class="w-2 h-2 rounded-full bg-sky-500"></span>
          ${guide.nombre}
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div>
            <div class="text-base font-bold text-gray-900 dark:text-white mb-1.5">${t('dashboard.morning')}</div>
            ${createMobileShiftBadge(morningShift, guide.id)}
          </div>
          <div>
            <div class="text-base font-bold text-gray-900 dark:text-white mb-1.5">${t('dashboard.afternoon')}</div>
            ${createMobileAfternoonBadge(afternoonShifts, guide.id)}
          </div>
        </div>
      `;

      guidesList.appendChild(guideRow);
    });

    content.appendChild(guidesList);
    dateCard.appendChild(header);
    dateCard.appendChild(content);
    accordion.appendChild(dateCard);
  });

  calendarGrid.appendChild(accordion);
}

function toggleDate(fecha) {
  if (openDate === fecha) {
    openDate = null;
  } else {
    openDate = fecha;
  }
  loadCalendar();
}

// A shift is only shown as assigned once Calendar has confirmed the guide's invitation.
function assignedView(shifts, assignedText, colors) {
  const pending = shifts.find(isInvitationPending);
  if (!pending) return { text: assignedText, colors, inviteOption: '' };
  return {
    text: t('dashboard.notInvited'),
    colors: 'bg-amber-600 dark:bg-amber-700 text-white border-amber-500 dark:border-amber-600',
    inviteOption: `<option value="INVITAR_${pending.docPath}">${t('dashboard.sendInvitation')}</option>`
  };
}

function createMobileShiftBadge(shift, guideId) {
  if (!shift) return '<div class="text-center text-gray-400 dark:text-gray-600 text-xs">-</div>';

  if (shift.estado === 'ASIGNADO') {
    const view = assignedView([shift], t('dashboard.assigned'), MOBILE_ASSIGNED_COLORS);
    return `
      <select onchange="handleShiftActionGlobal(event, '${shift.docPath}', '${guideId}')" class="w-full text-xs font-bold rounded-lg px-2 py-1.5 border-2 ${view.colors}">
        <option value="">${view.text}</option>
        ${view.inviteOption}
        <option value="LIBERAR">${t('dashboard.release')}</option>
      </select>
    `;
  } else if (shift.estado === 'NO_DISPONIBLE') {
    return `<div class="bg-red-500 dark:bg-red-600 text-white rounded-lg px-2 py-1.5 text-center text-xs font-bold">${t('dashboard.unavailableShort')}</div>`;
  } else if (shift.estado === 'LIBRE') {
    return `
      <select onchange="handleShiftActionGlobal(event, '${shift.docPath}', '${guideId}')" class="w-full text-xs rounded-lg px-2 py-1.5 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 border border-gray-300 dark:border-gray-600">
        <option>${t('dashboard.free')}</option>
        <option value="ASIGNAR">↪ ${t('actions.assign')}</option>
      </select>
    `;
  }
  return '<div class="text-center text-gray-500 text-xs">-</div>';
}

function createMobileAfternoonBadge(afternoonShifts, guideId) {
  const assignedShifts = afternoonShifts.filter(s => s.estado === 'ASIGNADO');
  const blockedShifts = afternoonShifts.filter(s => s.estado === 'NO_DISPONIBLE');
  const freeShifts = afternoonShifts.filter(s => s.estado === 'LIBRE');

  if (assignedShifts.length > 0) {
    const slotNames = assignedShifts.map(s => s.slot).join('+');
    const view = assignedView(assignedShifts, t('dashboard.assigned'), MOBILE_ASSIGNED_COLORS);
    return `
      <select onchange="handleShiftActionGlobal(event, '${assignedShifts[0].docPath}', '${guideId}')" class="w-full text-xs font-bold rounded-lg px-2 py-1.5 border-2 ${view.colors}">
        <option value="">${view.text} ${slotNames}</option>
        ${view.inviteOption}
        <option value="LIBERAR">${t('dashboard.release')}</option>
      </select>
    `;
  } else if (blockedShifts.length === 3) {
    return `<div class="bg-red-500 dark:bg-red-600 text-white rounded-lg px-2 py-1.5 text-center text-xs font-bold">${t('dashboard.unavailableShort')}</div>`;
  } else if (freeShifts.length > 0) {
    const options = freeShifts.map(shift =>
      `<option value="ASIGNAR_${shift.docPath}">↪ ${t('dashboard.assignShort')} ${shift.slot}</option>`
    ).join('');
    return `
      <select onchange="handleShiftActionGlobal(event, null, '${guideId}', event.target.value)" class="w-full text-xs rounded-lg px-2 py-1.5 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 border border-gray-300 dark:border-gray-600">
        <option>${t('dashboard.free')}</option>
        ${options}
      </select>
    `;
  } else if (blockedShifts.length > 0) {
    return `<div class="bg-gray-400 dark:bg-gray-600 text-white rounded-lg px-2 py-1.5 text-center text-xs font-bold">${t('dashboard.partial')}</div>`;
  }
  return '<div class="text-center text-gray-400 dark:text-gray-600 text-xs">-</div>';
}

window.handleShiftActionGlobal = (event, docPath, guideId, actionValue = null) => {
  handleShiftAction(event, docPath, guideId, actionValue);
};

function renderDesktopCalendar(shiftsByDate, guides) {
  const calendarGrid = document.getElementById('calendar-grid');
  calendarGrid.innerHTML = '';
  const dates = Object.keys(shiftsByDate).sort();

  if (guides.length === 0) {
    calendarGrid.innerHTML = `<p class="text-center text-gray-500 dark:text-gray-400 py-4 text-sm">${t('empty.noGuides')}</p>`;
    return;
  }

  if (dates.length === 0) {
    calendarGrid.innerHTML = `<p class="text-center text-gray-500 dark:text-gray-400 py-4 text-sm">${t('empty.noShifts')}</p>`;
    return;
  }

  const table = document.createElement('table');
  table.className = 'calendar-table w-full border-collapse text-sm';
  const thead = document.createElement('thead');
  const headerRow = document.createElement('tr');
  headerRow.className = 'bg-gradient-to-r from-gray-100 to-gray-50 dark:from-gray-700 dark:to-gray-750';
  headerRow.innerHTML = `<th class="border px-2 py-2 font-semibold text-xs sm:text-base text-gray-700 dark:text-gray-200">${t('calendar.date')}</th>`;
  guides.forEach(guide => {
    headerRow.innerHTML += `<th class="border px-2 py-1 font-semibold text-xs sm:text-sm text-gray-700 dark:text-gray-200" colspan="2">${guide.nombre}</th>`;
  });
  thead.appendChild(headerRow);
  const subHeaderRow = document.createElement('tr');
  subHeaderRow.className = 'bg-gray-50 dark:bg-gray-700';
  subHeaderRow.innerHTML = '<th class="border px-2 py-1"></th>';
  guides.forEach(() => {
    subHeaderRow.innerHTML += `<th class="border px-2 py-1 text-xs font-semibold text-gray-700 dark:text-gray-200">${t('dashboard.morning')}</th><th class="border px-2 py-1 text-xs font-semibold text-gray-700 dark:text-gray-200">${t('dashboard.afternoon')}</th>`;
  });
  thead.appendChild(subHeaderRow);
  table.appendChild(thead);
  const tbody = document.createElement('tbody');
  const todayISO = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
  dates.forEach(fecha => {
    const shifts = shiftsByDate[fecha];
    const dateObj = new Date(fecha + 'T12:00:00');
    const dayName = dateObj.toLocaleDateString(getLocale(), { weekday: 'short' });
    const day = dateObj.getDate();
    const monthName = dateObj.toLocaleDateString(getLocale(), { month: 'short' });
    const row = document.createElement('tr');
    row.className = 'transition';
    if (fecha === todayISO) row.classList.add('row-selected');
    const dateCell = document.createElement('td');
    dateCell.className = 'border px-2 py-2 font-semibold text-xs sm:text-sm text-gray-800 dark:text-gray-200 cursor-pointer';
    dateCell.textContent = `${dayName}, ${day} ${monthName}`;
    dateCell.addEventListener('click', () => {
      const prev = tbody.querySelector('tr.row-selected');
      if (prev && prev !== row) {
        prev.classList.remove('row-selected');
      }
      row.classList.toggle('row-selected');
    });
    row.appendChild(dateCell);
    guides.forEach(guide => {
      const morningShift = shifts.find(s => s.slot === 'MAÑANA' && s.guideId === guide.id);
      const morningCell = document.createElement('td');
      morningCell.className = 'border px-2 py-1';
      if (morningShift?.estado === 'ASIGNADO') {
        const view = assignedView([morningShift], t('dashboard.assignedFull'), DESKTOP_ASSIGNED_COLORS);
        const select = document.createElement('select');
        select.className = `w-full text-xs border rounded px-1 py-1 font-semibold ${view.colors}`;
        select.innerHTML = `<option value="">${view.text}</option>${view.inviteOption}<option value="LIBERAR">${t('dashboard.releaseFull')}</option>`;
        select.addEventListener('change', (e) => handleShiftAction(e, morningShift.docPath, guide.id));
        morningCell.appendChild(select);
      } else if (morningShift?.estado === 'NO_DISPONIBLE') {
        morningCell.innerHTML = `<div class="bg-red-500 dark:bg-red-600 text-white px-2 py-1 rounded text-xs text-center font-semibold">${t('dashboard.unavailableShort')}</div>`;
      } else if (morningShift?.estado === 'LIBRE') {
        const select = document.createElement('select');
        select.className = 'w-full text-xs border border-gray-300 dark:border-gray-600 rounded px-1 py-1 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100';
        select.innerHTML = `<option value="">${t('dashboard.freeFull')}</option><option value="ASIGNAR">${t('actions.assign').toUpperCase()}</option>`;
        select.addEventListener('change', (e) => handleShiftAction(e, morningShift.docPath, guide.id));
        morningCell.appendChild(select);
      } else {
        morningCell.innerHTML = '-';
      }
      row.appendChild(morningCell);
      const tardeCell = document.createElement('td');
      tardeCell.className = 'border px-2 py-1';
      const afternoonShifts = shifts.filter(s => ['T1', 'T2', 'T3'].includes(s.slot) && s.guideId === guide.id);
      const assignedToGuide = afternoonShifts.filter(s => s.estado === 'ASIGNADO');
      const blockedByGuide = afternoonShifts.filter(s => s.estado === 'NO_DISPONIBLE');
      const freeShifts = afternoonShifts.filter(s => s.estado === 'LIBRE');
      if (assignedToGuide.length > 0) {
        const view = assignedView(assignedToGuide, t('dashboard.assigned').replace(/^✅\s*/, ''), DESKTOP_ASSIGNED_COLORS);
        const select = document.createElement('select');
        select.className = `w-full text-xs border rounded px-1 py-1 font-semibold ${view.colors}`;
        const slotNames = assignedToGuide.map(s => s.slot).join('+');
        select.innerHTML = `<option value="">${view.text} ${slotNames}</option>${view.inviteOption}<option value="LIBERAR">${t('dashboard.releaseFull')}</option>`;
        select.addEventListener('change', (e) => handleShiftAction(e, assignedToGuide[0].docPath, guide.id));
        tardeCell.appendChild(select);
      } else if (blockedByGuide.length === 3) {
        tardeCell.innerHTML = `<div class="bg-red-500 dark:bg-red-600 text-white px-2 py-1 rounded text-xs text-center font-semibold">${t('dashboard.unavailableShort')}</div>`;
      } else if (freeShifts.length > 0) {
        const select = document.createElement('select');
        select.className = 'w-full text-xs border border-gray-300 dark:border-gray-600 rounded px-1 py-1 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100';
        select.innerHTML = `<option value="">${t('dashboard.freeFull')}</option>`;
        const addedSlots = new Set();
        freeShifts.forEach(shift => {
          if (!addedSlots.has(shift.slot)) {
            select.innerHTML += `<option value="ASIGNAR_${shift.docPath}">${t('dashboard.assignShort')} ${shift.slot}</option>`;
            addedSlots.add(shift.slot);
          }
        });
        select.addEventListener('change', (e) => handleShiftAction(e, null, guide.id, e.target.value));
        tardeCell.appendChild(select);
      } else if (blockedByGuide.length > 0 && blockedByGuide.length < 3) {
        tardeCell.innerHTML = `<div class="bg-gray-400 dark:bg-gray-600 text-white px-2 py-1 rounded text-xs text-center font-semibold">${t('dashboard.partial')}</div>`;
      } else {
        tardeCell.innerHTML = '-';
      }
      row.appendChild(tardeCell);
    });
    tbody.appendChild(row);
  });
  table.appendChild(tbody);
  calendarGrid.appendChild(table);
}

async function sendInvitation(shiftRef, guideId, eventId) {
  try {
    const guideDoc = await getDoc(doc(db, 'guides', guideId));
    showToast(t('toast.addingGuideToCalendar'), 'info');
    const result = await addGuideToCalendarEvent(eventId, guideDoc.data().email);
    await confirmGuideInvitation(shiftRef, eventId, result);
    showToast(t('toast.shiftAssigned'), 'success');
  } catch (calendarError) {
    console.error('Error calendar invitation:', calendarError);
    showToast(t('toast.shiftAssignedCalendarError'), 'warning');
  }
}

async function handleShiftAction(event, docPath, guideId, actionValue = null) {
  const action = actionValue || event.target.value;
  if (!action) return;
  event.target.disabled = true;
  try {
    if (action === 'LIBERAR') {
      const shiftRef = doc(db, docPath);
      const shiftDoc = await getDoc(shiftRef);
      const shiftData = shiftDoc.data();
      if (shiftData.groupTour && shiftData.eventId) {
        await openTourGuideGroup({ ...shiftData, tourName: shiftData.tourName });
        return;
      }
      try {
        const tourExists = shiftData.eventId ? { exists: true, eventId: shiftData.eventId }
          : await validateTour(shiftData.fecha, shiftData.slot);
        if (tourExists.exists) {
          const guideDoc = await getDoc(doc(db, 'guides', guideId));
          const guideEmail = guideDoc.data().email;
          await removeGuideFromCalendarEvent(tourExists.eventId, guideEmail);
        }
      } catch (calendarError) {
        console.error('Error removing from calendar:', calendarError);
      }
      await updateDoc(shiftRef, {
        estado: 'LIBRE',
        eventId: deleteField(),
        tourName: deleteField(),
        startTime: deleteField(),
        groupTour: deleteField(),
        groupPax: deleteField(),
        groupTotalPax: deleteField(),
        calendarPendingEventId: deleteField(),
        updatedAt: serverTimestamp()
      });
      showToast(t('toast.shiftReleased'), 'success');
    } else if (action.startsWith('INVITAR_')) {
      const shiftRef = doc(db, action.replace('INVITAR_', ''));
      const shiftData = (await getDoc(shiftRef)).data();
      if (isInvitationPending(shiftData)) await sendInvitation(shiftRef, guideId, shiftData.eventId);
    } else if (action.startsWith('ASIGNAR')) {
      const targetDocPath = action === 'ASIGNAR' ? docPath : action.replace('ASIGNAR_', '');
      const shiftRef = doc(db, targetDocPath);
      const shiftDoc = await getDoc(shiftRef);
      const shiftData = shiftDoc.data();
      if (shiftData.estado !== 'LIBRE') {
        showToast(t('toast.shiftUnavailable'), 'error');
        event.target.value = '';
        event.target.disabled = false;
        return;
      }
      showToast(t('toast.validatingTour'), 'info');
      const tourExists = await validateTour(shiftData.fecha, shiftData.slot);
      if (!tourExists.exists) {
        showToast(t('toast.noTour'), 'error');
        event.target.value = '';
        event.target.disabled = false;
        return;
      }

      const guidesSnapshot = await getDocs(query(collection(db, 'guides'), where('estado', '==', 'activo')));
      for (const guideDoc of guidesSnapshot.docs) {
        const conflictQuery = query(
          collection(db, 'guides', guideDoc.id, 'shifts'),
          where('fecha', '==', shiftData.fecha),
          where('slot', '==', shiftData.slot),
          where('estado', '==', 'ASIGNADO')
        );
        const conflictDocs = await getDocs(conflictQuery);
        if (!conflictDocs.empty) {
          const conflictGuide = guideDoc.data();
          showToast(`${t('toast.shiftAssignedTo')} ${conflictGuide.nombre}`, 'error');
          event.target.value = '';
          event.target.disabled = false;
          return;
        }
      }

      await updateDoc(shiftRef, {
        estado: 'ASIGNADO',
        eventId: tourExists.eventId,
        tourName: tourExists.summary,
        calendarPendingEventId: tourExists.eventId,
        updatedAt: serverTimestamp()
      });

      await sendInvitation(shiftRef, guideId, tourExists.eventId);
    }
    event.target.value = '';
    event.target.disabled = false;
  } catch (error) {
    console.error('Error updating shift:', error);
    showToast(`${t('toast.errorPrefix')} ${error.message}`, 'error');
    event.target.value = '';
    event.target.disabled = false;
  } finally {
    event.target.value = '';
    event.target.disabled = false;
  }
}

function showToast(message, type = 'info') {
  const toast = document.getElementById('toast');
  const toastMessage = document.getElementById('toast-message');
  toastMessage.textContent = message;
  toast.className = `fixed bottom-4 right-4 px-4 py-2 sm:px-6 sm:py-3 rounded-xl shadow-lg ${type === 'success' ? 'bg-emerald-500 dark:bg-emerald-600' :
      type === 'error' ? 'bg-red-500 dark:bg-red-600' :
        type === 'warning' ? 'bg-yellow-500 dark:bg-yellow-600' : 'bg-sky-500 dark:bg-sky-600'
    } text-white max-w-xs sm:max-w-md z-50`;
  toast.classList.remove('hidden');
  setTimeout(() => toast.classList.add('hidden'), 3000);
}

document.getElementById('logout-btn').addEventListener('click', async () => {
  try {
    await signOut(auth);
    window.location.href = '/login.html';
  } catch (error) {
    console.error('Error signing out:', error);
  }
});

let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => loadCalendar(), 250);
});
document.getElementById('menu-toggle').addEventListener('click', () => {
  document.getElementById('mobile-menu').classList.remove('hidden');
});

document.getElementById('close-menu').addEventListener('click', () => {
  document.getElementById('mobile-menu').classList.add('hidden');
});

document.getElementById('mobile-menu').addEventListener('click', (e) => {
  if (e.target.id === 'mobile-menu') {
    document.getElementById('mobile-menu').classList.add('hidden');
  }
});

document.getElementById('logout-btn-mobile').addEventListener('click', async () => {
  await signOut(auth);
  window.location.href = '/login.html';
});

document.getElementById('toggle-filters').addEventListener('click', () => {
  const filtersSection = document.getElementById('filters-section');
  filtersSection.classList.toggle('hidden');
});

import { auth, db } from './firebase-config.js';
import {
  collection,
  updateDoc,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  onSnapshot,
  serverTimestamp
} from 'firebase/firestore';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { confirmAfternoonBlock } from './guide-availability-warning.js';



const i18n = {
  es: {
    guideAccessDenied: 'No tienes permisos de guía',
    pageTitle: 'Operaciones de tours',
    upcomingAssignments: 'Mis Próximas Asignaciones',
    calendarTitle: 'Calendario de Turnos',
    allStates: '📋 Todos',
    freeState: '✅ Libres',
    assignedState: '⭐ Asignados',
    blockedState: '🚫 Bloqueados',
    morning: 'Mañana',
    afternoon: 'Tarde',
    assigned: 'ASIGNADO',
    blocked: 'BLOQUEADO',
    block: 'BLOQUEAR',
    blockAfternoon: 'BLOQUEAR TARDE',
    mixed: 'MIXTO',
    noAssignments: 'No tienes asignaciones próximas',
    noShifts: 'No hay turnos en este periodo',
    dateHeader: 'Fecha',
    morningHeader: 'MAÑANA',
    afternoonHeader: 'TARDE',
    toastBlocked: 'Turno bloqueado',
    toastUnblocked: 'Turno desbloqueado',
    toastAfternoonBlocked: 'Tarde bloqueada',
    toastAfternoonUnblocked: 'Tarde desbloqueada',
    toastError: 'Error',
    invoices: 'Facturas',
    assignmentsLink: 'Asignaciones',
    subgroup: 'Tu subgrupo',
    inactiveAccount: 'Cuenta inactiva',
    impersonating: 'Viendo como:',
    backToManager: 'Volver al Manager',
    assignedTourCannotChange: 'No se puede modificar: tienes un tour asignado'
  },
  en: {
    guideAccessDenied: 'You do not have guide permissions',
    pageTitle: 'Tour operations',
    upcomingAssignments: 'My Upcoming Assignments',
    calendarTitle: 'Shifts Calendar',
    allStates: '📋 All',
    freeState: '✅ Free',
    assignedState: '⭐ Assigned',
    blockedState: '🚫 Blocked',
    morning: 'Morning',
    afternoon: 'Afternoon',
    assigned: 'ASSIGNED',
    blocked: 'BLOCKED',
    block: 'BLOCK',
    blockAfternoon: 'BLOCK AFTERNOON',
    mixed: 'MIXED',
    noAssignments: 'No upcoming assignments',
    noShifts: 'No shifts in this period',
    dateHeader: 'Date',
    morningHeader: 'MORNING',
    afternoonHeader: 'AFTERNOON',
    toastBlocked: 'Shift blocked',
    toastUnblocked: 'Shift unblocked',
    toastAfternoonBlocked: 'Afternoon blocked',
    toastAfternoonUnblocked: 'Afternoon unblocked',
    toastError: 'Error',
    invoices: 'Invoices',
    assignmentsLink: 'Assignments',
    subgroup: 'Your subgroup',
    inactiveAccount: 'Inactive account',
    impersonating: 'Viewing as:',
    backToManager: 'Back to Manager',
    assignedTourCannotChange: 'Cannot change: you have an assigned tour'
  }
};

const monthNames = {
  es: ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
};

let lang = (localStorage.getItem('lang') === 'es' ? 'es' : 'en');
function t(key) { return i18n[lang][key] || key; }

let currentUser = null;
let currentGuideId = null;
let shiftsUnsubscribe = null;
let guideName = '';
const pendingAfternoons = new Set();
const changeAfternoon = httpsCallable(getFunctions(auth.app, 'us-central1'), 'changeGuideAfternoonAvailability');

// ✅ CAPTURAR IMPERSONACIÓN INMEDIATAMENTE
const IMPERSONATE_ID = new URLSearchParams(window.location.search).get('impersonate');
console.log('🔍 IMPERSONATE_ID capturado:', IMPERSONATE_ID);

onAuthStateChanged(auth, async (user) => {
  if (user) {
    currentUser = user;
    const token = await user.getIdTokenResult(true);

    if (IMPERSONATE_ID && token.claims.role === 'manager') {
      currentGuideId = IMPERSONATE_ID;
      showImpersonationBanner();
    } else {
      currentGuideId = token.claims.guideId;
      if (!currentGuideId) {
        alert(t('guideAccessDenied'));
        await signOut(auth);
        window.location.href = '/login.html';
        return;
      }
    }

    const guideDoc = await getDoc(doc(db, 'guides', currentGuideId));
    if (!guideDoc.exists() || guideDoc.data().estado !== 'activo') {
      alert(t('inactiveAccount'));
      await signOut(auth);
      window.location.href = '/login.html';
      return;
    }

    guideName = guideDoc.data().nombre;


    const bannerName = document.getElementById('impersonated-guide-name');
    if (bannerName) bannerName.textContent = guideName;

    updateUILanguage();
    initLanguageToggle();
    initAssignmentsDropdown();
    loadUpcomingAssignments();
    initCalendar();
  } else {
    window.location.href = '/login.html';
  }
});

function showImpersonationBanner() {
  const nav = document.querySelector('nav');
  const banner = document.createElement('div');
  banner.id = 'impersonation-banner';
  banner.className = 'bg-yellow-500 text-gray-900 px-4 py-3 flex items-center justify-between shadow-lg';
  banner.innerHTML = `
    <div class="flex items-center gap-2">
      <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/>
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/>
      </svg>
      <span class="font-semibold text-sm sm:text-base"><span id="impersonation-title">${t('impersonating')}</span> <span id="impersonated-guide-name">...</span></span>
    </div>
    <button onclick="window.location.href='/manager.html'" class="bg-gray-900 hover:bg-gray-800 text-white px-3 py-1.5 rounded-lg text-sm font-medium transition-colors">
      <span id="back-to-manager-label">${t('backToManager')}</span>
    </button>
  `;
  nav.insertAdjacentElement('afterend', banner);
}

function updateUILanguage() {
  const impersonationTitle = document.getElementById('impersonation-title');
  if (impersonationTitle) impersonationTitle.textContent = t('impersonating');
  const backToManagerLabel = document.getElementById('back-to-manager-label');
  if (backToManagerLabel) backToManagerLabel.textContent = t('backToManager');
  document.getElementById('page-title').textContent = `${document.querySelector('meta[name="app-brand-name"]')?.content || t('pageTitle')} - ${guideName}`;
  document.getElementById('upcoming-title').textContent = t('upcomingAssignments');
  document.getElementById('calendar-title').textContent = t('calendarTitle');

  const updateLinkLabel = (link, label) => {
    const spanElement = link.querySelector('span');
    if (spanElement) {
      spanElement.textContent = label;
      return;
    }
    const textNode = Array.from(link.childNodes)
      .find((node) => node.nodeType === 3 && node.textContent.trim().length > 0);
    if (textNode) {
      textNode.textContent = ` ${label}`;
    }
  };

  const invoiceLinks = document.querySelectorAll('a[href="/my-invoices.html"]');
  invoiceLinks.forEach((link) => {
    updateLinkLabel(link, t('invoices'));
    link.href = IMPERSONATE_ID
      ? `/my-invoices.html?impersonate=${IMPERSONATE_ID}`
      : '/my-invoices.html';
  });

  const assignmentsLinks = document.querySelectorAll('a[href="/tour-details.html"]');
  assignmentsLinks.forEach((link) => {
    updateLinkLabel(link, t('assignmentsLink'));
    link.href = IMPERSONATE_ID
      ? `/tour-details.html?impersonate=${IMPERSONATE_ID}`
      : '/tour-details.html';
  });

  const calendarLinks = document.querySelectorAll('a[href="/guide.html"]');
  calendarLinks.forEach((link) => {
    updateLinkLabel(link, t('calendarTitle'));
    link.href = IMPERSONATE_ID
      ? `/guide.html?impersonate=${IMPERSONATE_ID}`
      : '/guide.html';
  });

  // Also update Profile link if it exists
  const profileLink = document.querySelector('a[href="/profile.html"]');
  if (profileLink && IMPERSONATE_ID) {
    profileLink.href = `/profile.html?impersonate=${IMPERSONATE_ID}`;
  }

  const monthSelect = document.getElementById('month-select');
  const currentMonth = monthSelect.value;
  monthSelect.innerHTML = monthNames[lang].map((name, idx) =>
    `<option value="${idx + 1}" ${parseInt(currentMonth) === idx + 1 ? 'selected' : ''}>${name}</option>`
  ).join('');

  const estadoFilter = document.getElementById('estado-filter');
  estadoFilter.options[0].text = t('allStates');
  estadoFilter.options[1].text = t('freeState');
  estadoFilter.options[2].text = t('assignedState');
  estadoFilter.options[3].text = t('blockedState');
}

function initLanguageToggle() {
  const langToggle = document.getElementById('lang-toggle');
  langToggle.textContent = lang === 'es' ? 'EN' : 'ES';
  langToggle.addEventListener('click', () => {
    lang = lang === 'es' ? 'en' : 'es';
    localStorage.setItem('lang', lang);
    langToggle.textContent = lang === 'es' ? 'EN' : 'ES';
    updateUILanguage();
    loadUpcomingAssignments();
    loadCalendar();
  });
}

function initAssignmentsDropdown() {
  const toggle = document.getElementById('assignments-toggle');
  const content = document.getElementById('next-assignments');
  const chevron = document.getElementById('assignments-chevron');

  toggle.addEventListener('click', () => {
    const isHidden = content.classList.contains('hidden');
    content.classList.toggle('hidden');
    chevron.style.transform = isHidden ? 'rotate(180deg)' : 'rotate(0deg)';
  });
}

async function loadUpcomingAssignments() {
  const today = new Date().toISOString().split('T')[0];
  const assignmentsQuery = query(
    collection(db, 'guides', currentGuideId, 'shifts'),
    where('estado', '==', 'ASIGNADO'),
    where('fecha', '>=', today)
  );

  const snapshot = await getDocs(assignmentsQuery);
  const assignmentsList = document.getElementById('next-assignments');

  if (snapshot.empty) {
    assignmentsList.innerHTML = `<p class="text-gray-500 dark:text-gray-400 text-sm sm:text-base">${t('noAssignments')}</p>`;
    return;
  }

  const assignments = [];
  snapshot.forEach(doc => assignments.push({ id: doc.id, ...doc.data() }));
  assignments.sort((a, b) => a.fecha.localeCompare(b.fecha));

  const limitedAssignments = assignments.slice(0, 3);
  const dateOptions = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
  const locale = lang === 'es' ? 'es-ES' : 'en-US';

  assignmentsList.innerHTML = '';

  limitedAssignments.forEach(a => {
    const dateStr = new Date(a.fecha + 'T12:00:00').toLocaleDateString(locale, dateOptions);
    const slotStr = a.slot === 'MAÑANA' ? t('morning') : `${t('afternoon')} ${a.slot}`;

    const card = document.createElement('div');
    card.className = 'assignment-card bg-blue-50 dark:bg-blue-900 p-2 sm:p-3 rounded mb-2 cursor-pointer hover:bg-blue-100 dark:hover:bg-blue-800 transition-colors';

    card.innerHTML = `
      <p class="font-semibold text-sm sm:text-base dark:text-white">${dateStr}</p>
      <p class="text-xs sm:text-sm text-gray-600 dark:text-gray-300">${slotStr}</p>
      ${a.tourName ? `<p class="text-xs text-gray-500 dark:text-gray-400 mt-1">${a.tourName}</p>` : ''}
      ${a.groupTour && Number.isInteger(a.groupPax) ? `<p class="text-xs text-sky-700 dark:text-sky-300 mt-1">${t('subgroup')}: ${a.groupPax} / ${a.groupTotalPax} pax</p>` : ''}
    `;

    // ✅ EVENT LISTENER CON IMPERSONACIÓN
    card.addEventListener('click', () => {
      if (!a.eventId) return;

      let url = `/tour-details.html?eventId=${a.eventId}&title=${encodeURIComponent(a.tourName || 'Tour')}&date=${a.fecha}&time=${a.slot}`;

      if (IMPERSONATE_ID) {
        url += `&impersonate=${IMPERSONATE_ID}`;
      }

      console.log('🚀 Navegando a:', url);
      window.location.href = url;
    });

    assignmentsList.appendChild(card);
  });
}

function initCalendar() {
  const monthSelect = document.getElementById('month-select');
  const yearSelect = document.getElementById('year-select');
  const estadoFilter = document.getElementById('estado-filter');

  const currentYear = new Date().getFullYear();
  for (let y = currentYear - 1; y <= currentYear + 1; y++) {
    yearSelect.innerHTML += `<option value="${y}">${y}</option>`;
  }

  const today = new Date();
  monthSelect.value = today.getMonth() + 1;
  yearSelect.value = currentYear;

  monthSelect.addEventListener('change', loadCalendar);
  yearSelect.addEventListener('change', loadCalendar);
  estadoFilter.addEventListener('change', loadCalendar);

  loadCalendar();
}

async function loadCalendar() {
  const monthSelect = document.getElementById('month-select');
  const yearSelect = document.getElementById('year-select');
  const estadoFilter = document.getElementById('estado-filter').value;

  const month = String(monthSelect.value).padStart(2, '0');
  const year = yearSelect.value;

  const startDate = `${year}-${month}-01`;
  const endDate = `${year}-${month}-${String(new Date(year, month, 0).getDate()).padStart(2, '0')}`;

  if (shiftsUnsubscribe) shiftsUnsubscribe();

  const shiftsQuery = query(
    collection(db, 'guides', currentGuideId, 'shifts'),
    where('fecha', '>=', startDate),
    where('fecha', '<=', endDate)
  );

  shiftsUnsubscribe = onSnapshot(shiftsQuery, (snapshot) => {
    const shiftsMap = new Map();
    snapshot.forEach(docSnap => {
      const data = docSnap.data();
      const key = `${data.fecha}_${data.slot}`;
      shiftsMap.set(key, { id: docSnap.id, ...data });
    });
    renderCalendar(shiftsMap);
  }, (error) => {
    console.error('Error listener shifts:', error);
    showToast(t('toastError'), 'error');
  });
}

function renderCalendar(shiftsMap) {
  const calendarGrid = document.getElementById('calendar-grid');
  const estadoFilter = document.getElementById('estado-filter').value;

  calendarGrid.innerHTML = '';

  const shiftsByDate = {};
  Array.from(shiftsMap.values()).forEach(shift => {
    if (estadoFilter && estadoFilter !== 'todos' && shift.estado !== estadoFilter) return;
    if (!shiftsByDate[shift.fecha]) shiftsByDate[shift.fecha] = [];
    shiftsByDate[shift.fecha].push(shift);
  });

  const dates = Object.keys(shiftsByDate).sort();
  if (dates.length === 0) {
    calendarGrid.innerHTML = `<p class="text-center text-gray-500 dark:text-gray-400 py-4 text-sm sm:text-base">${t('noShifts')}</p>`;
    return;
  }

  const table = document.createElement('table');
  table.className = 'guide-calendar-table w-full border-collapse';
  table.innerHTML = `
    <thead>
      <tr class="bg-gray-100 dark:bg-gray-700">
        <th class="border dark:border-gray-600 px-2 sm:px-4 py-2 sm:py-3 font-semibold text-left text-xs sm:text-base dark:text-white">${t('dateHeader')}</th>
        <th class="border dark:border-gray-600 px-2 sm:px-4 py-2 sm:py-3 font-semibold text-xs sm:text-base dark:text-white">${t('morningHeader')}</th>
        <th class="border dark:border-gray-600 px-2 sm:px-4 py-2 sm:py-3 font-semibold text-xs sm:text-base dark:text-white">${t('afternoonHeader')}</th>
      </tr>
    </thead>
  `;

  const tbody = document.createElement('tbody');
  const locale = lang === 'es' ? 'es-ES' : 'en-US';

  dates.forEach(fecha => {
    const shifts = shiftsByDate[fecha];
    const dateObj = new Date(fecha + 'T12:00:00');
    const dayName = dateObj.toLocaleDateString(locale, { weekday: 'long' });
    const day = dateObj.getDate();
    const monthName = dateObj.toLocaleDateString(locale, { month: 'short' });

    const row = document.createElement('tr');
    row.className = 'hover:bg-blue-50 dark:hover:bg-blue-900/30 transition-colors cursor-pointer';
    const rowIndex = dates.indexOf(fecha);
    if (rowIndex % 2 === 0) {
      row.className += ' bg-gray-50 dark:bg-gray-800/50';
    } else {
      row.className += ' bg-white dark:bg-gray-800';
    }
    const dateCell = document.createElement('td');
    dateCell.className = 'border dark:border-gray-600 px-2 sm:px-4 py-2 sm:py-3 font-semibold text-xs sm:text-base dark:text-white';
    dateCell.textContent = `${dayName}, ${day} ${monthName}`;
    row.appendChild(dateCell);

    const morningShift = shifts.find(s => s.slot === 'MAÑANA');
    const morningCell = document.createElement('td');
    morningCell.className = 'border dark:border-gray-600 px-1 sm:px-3 py-2 sm:py-3 text-center';
    if (morningShift) {
      morningCell.appendChild(createShiftButton(morningShift));
    } else {
      morningCell.innerHTML = '<span class="text-gray-400 dark:text-gray-500 text-xs sm:text-base">-</span>';
    }
    row.appendChild(morningCell);

    const afternoonShifts = shifts.filter(s => ['T1', 'T2', 'T3'].includes(s.slot));
    const afternoonCell = document.createElement('td');
    afternoonCell.className = 'border dark:border-gray-600 px-1 sm:px-3 py-2 sm:py-3 text-center';
    if (afternoonShifts.length > 0) {
      afternoonCell.appendChild(createAfternoonButton(afternoonShifts, fecha));
    } else {
      afternoonCell.innerHTML = '<span class="text-gray-400 dark:text-gray-500 text-xs sm:text-base">-</span>';
    }
    row.appendChild(afternoonCell);
    tbody.appendChild(row);
  });

  table.appendChild(tbody);
  calendarGrid.appendChild(table);
}

function createShiftButton(shift) {
  const button = document.createElement('button');
  button.className = 'w-full px-2 sm:px-3 py-2 rounded text-xs sm:text-sm font-semibold transition-colors duration-150';

  if (shift.estado === 'ASIGNADO') {
    button.className += ' bg-blue-600 dark:bg-blue-700 text-white cursor-not-allowed';
    button.textContent = t('assigned');
    button.disabled = true;
  } else if (shift.estado === 'NO_DISPONIBLE') {
    button.className += ' bg-gray-500 dark:bg-gray-600 text-white hover:bg-gray-600 dark:hover:bg-gray-700';
    button.textContent = t('blocked');
    button.onclick = () => unlockShift(shift.id);
  } else {
    button.className += ' bg-green-500 dark:bg-green-600 text-white hover:bg-green-600 dark:hover:bg-green-700';
    button.textContent = t('block');
    button.onclick = () => lockShift(shift.id);
  }
  return button;
}

function createAfternoonButton(afternoonShifts, fecha) {
  const button = document.createElement('button');
  button.className = 'w-full px-2 sm:px-3 py-2 rounded text-xs sm:text-sm font-semibold transition-colors duration-150';

  const hasAssigned = afternoonShifts.some(s => s.estado === 'ASIGNADO');
  const allBlocked = afternoonShifts.every(s => s.estado === 'NO_DISPONIBLE');
  const allFree = afternoonShifts.every(s => s.estado === 'LIBRE');

  if (hasAssigned) {
    button.className += ' bg-blue-600 dark:bg-blue-700 text-white cursor-not-allowed';
    button.textContent = t('assigned');
    button.disabled = true;
  } else if (allBlocked) {
    button.className += ' bg-gray-500 dark:bg-gray-600 text-white hover:bg-gray-600 dark:hover:bg-gray-700';
    button.textContent = t('blocked');
    button.onclick = () => unlockAfternoon(fecha);
  } else if (allFree) {
    button.className += ' bg-green-500 dark:bg-green-600 text-white hover:bg-green-600 dark:hover:bg-green-700';
    button.textContent = t('blockAfternoon');
    button.onclick = () => lockAfternoon(fecha);
  } else {
    button.className += ' bg-gray-300 dark:bg-gray-700 text-gray-600 dark:text-gray-300 cursor-not-allowed';
    button.textContent = t('mixed');
    button.disabled = true;
  }
  return button;
}

async function lockShift(shiftId) {
  if (!shiftId.endsWith('_MAÑANA')) return lockAfternoon(shiftId.split('_')[0]);
  try {
    const shiftRef = doc(db, 'guides', currentGuideId, 'shifts', shiftId);
    const shiftSnap = await getDoc(shiftRef);

    if (shiftSnap.exists() && shiftSnap.data().estado === 'ASIGNADO') {
      showToast(t('assignedTourCannotChange'), 'error');
      return;
    }

    await updateDoc(shiftRef, {
      estado: 'NO_DISPONIBLE',
      updatedAt: serverTimestamp()
    });
    showToast(t('toastBlocked'), 'success');
  } catch (error) {
    console.error('Error locking shift:', error);
    showToast(t('toastError'), 'error');
  }
}

async function unlockShift(shiftId) {
  if (!shiftId.endsWith('_MAÑANA')) return unlockAfternoon(shiftId.split('_')[0]);
  try {
    const shiftRef = doc(db, 'guides', currentGuideId, 'shifts', shiftId);
    const shiftSnap = await getDoc(shiftRef);

    if (shiftSnap.exists() && shiftSnap.data().estado === 'ASIGNADO') {
      showToast(t('assignedTourCannotChange'), 'error');
      return;
    }

    await updateDoc(shiftRef, {
      estado: 'LIBRE',
      updatedAt: serverTimestamp()
    });
    showToast(t('toastUnblocked'), 'success');
  } catch (error) {
    console.error('Error unlocking shift:', error);
    showToast(t('toastError'), 'error');
  }
}

async function lockAfternoon(fecha) {
  return setAfternoonAvailability(fecha, 'NO_DISPONIBLE');
}

async function unlockAfternoon(fecha) {
  return setAfternoonAvailability(fecha, 'LIBRE');
}

async function setAfternoonAvailability(fecha, estado) {
  if (pendingAfternoons.has(fecha)) return;
  pendingAfternoons.add(fecha);
  try {
    const payload = { guideId: currentGuideId, fecha, estado, requestId: crypto.randomUUID() };
    let response = await changeAfternoon(payload);
    while (response.data.requiresConfirmation) {
      if (!await confirmAfternoonBlock(fecha, lang)) return;
      payload.confirmationToken = response.data.confirmationToken;
      response = await changeAfternoon(payload);
    }
    showToast(t(estado === 'LIBRE' ? 'toastAfternoonUnblocked' : 'toastAfternoonBlocked'), 'success');
  } catch (error) {
    console.error('Error changing afternoon availability:', error);
    showToast(error.code === 'functions/failed-precondition' ? error.message : t('toastError'), 'error');
  } finally {
    pendingAfternoons.delete(fecha);
  }
}

function showToast(message, type = 'info') {
  const toast = document.getElementById('toast');
  const toastMessage = document.getElementById('toast-message');
  toastMessage.textContent = message;
  toast.className = `fixed bottom-4 right-4 px-4 py-2 sm:px-6 sm:py-3 rounded-lg shadow-lg ${type === 'success' ? 'bg-green-500' : type === 'error' ? 'bg-red-500' : 'bg-blue-500'
    } text-white text-sm sm:text-base`;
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

window.addEventListener('beforeunload', () => {
  if (shiftsUnsubscribe) shiftsUnsubscribe();
});

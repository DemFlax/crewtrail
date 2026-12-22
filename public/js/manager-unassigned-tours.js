import { auth, db } from './firebase-config.js';
import { initManagerI18n, t } from './manager-i18n.js';
import { addGuideToCalendarEvent, confirmGuideInvitation } from './calendar-api.js';
import { createTourGuideGroupButton } from './tour-guide-group-manager.js';
import { initMenu } from './manager-menu.js';
import {
    collection,
    doc,
    getDoc,
    getDocs,
    query,
    where,
    serverTimestamp,
    runTransaction
} from 'firebase/firestore';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { getFunctions, httpsCallable } from 'firebase/functions';

const i18n = {
    es: {
        'pending.title': 'Tours Pendientes de Asignación',
        'pending.subtitle': 'tours sin guía asignado',
        'pending.loading': 'Cargando tours...',
        'pending.emptyTitle': '¡Todo asignado!',
        'pending.emptyDesc': 'No hay tours pendientes de asignación',
        'pending.backDashboard': 'Volver al Dashboard',
        'pending.loadError': 'Error cargando datos',
        'pending.noDate': 'Sin Fecha',
        'pending.people': 'personas',
        'pending.assignGuide': 'ASIGNAR GUÍA',
        'pending.assigning': 'Asignando...',
        'pending.guideNotFound': 'Guía no encontrado',
        'pending.shiftMissing': 'El turno no existe para este guía',
        'pending.notAvailable': 'no está disponible ese día',
        'pending.alreadyAssigned': 'ya tiene un tour asignado en ese horario',
        'pending.conflictAssigned': 'Este turno ya está asignado a',
        'pending.assignSuccess': '¡Tour asignado correctamente!',
        'pending.assignCalendarWarning': 'Tour asignado en el sistema, pero NO se pudo añadir al Google Calendar del guía. En el calendario del panel principal, abre su turno y pulsa «Enviar invitación».',
        'pending.guideLabel': 'Guía',
        'pending.tourLabel': 'Tour',
        'toast.success': 'Éxito',
        'toast.warning': 'Aviso',
        'toast.error': 'Error',
        'toast.loading': 'Procesando...',
        'toast.info': 'Info',
        'toast.confirm': 'ENTENDIDO'
    },
    en: {
        'pending.title': 'Unassigned Tours',
        'pending.subtitle': 'tours without a guide',
        'pending.loading': 'Loading tours...',
        'pending.emptyTitle': 'All assigned!',
        'pending.emptyDesc': 'No unassigned tours',
        'pending.backDashboard': 'Back to Dashboard',
        'pending.loadError': 'Error loading data',
        'pending.noDate': 'No Date',
        'pending.people': 'people',
        'pending.assignGuide': 'ASSIGN GUIDE',
        'pending.assigning': 'Assigning...',
        'pending.guideNotFound': 'Guide not found',
        'pending.shiftMissing': 'Shift does not exist for this guide',
        'pending.notAvailable': 'is not available that day',
        'pending.alreadyAssigned': 'already has a tour assigned in that slot',
        'pending.conflictAssigned': 'This shift is already assigned to',
        'pending.assignSuccess': 'Tour assigned successfully!',
        'pending.assignCalendarWarning': 'Tour assigned in the system, but it could NOT be added to the guide Google Calendar. In the main panel calendar, open the shift and choose "Send invitation".',
        'pending.guideLabel': 'Guide',
        'pending.tourLabel': 'Tour',
        'toast.success': 'Success',
        'toast.warning': 'Warning',
        'toast.error': 'Error',
        'toast.loading': 'Processing...',
        'toast.info': 'Info',
        'toast.confirm': 'GOT IT'
    }
};

const getLang = () => (localStorage.getItem('lang') === 'es' ? 'es' : 'en');
const getLocale = () => (getLang() === 'en' ? 'en-US' : 'es-ES');

const functions = getFunctions(undefined, 'us-central1');

initMenu();

let currentUser = null;
let allGuides = [];
let guideCountsByMonth = {};
let guideAvailability = {}; // { guideId: { 'YYYY-MM-DD_SLOT': status } }
let allTours = [];
let isLoadingTours = true;
const AGENT_LOG_URL = 'http://127.0.0.1:7242/ingest/de4abdf9-1c15-4fba-af98-ef3d04ac0923';
export const TARDE_SLOTS = ['T1', 'T2', 'T3'];

export function getBloqueSlots(slot) {
    return TARDE_SLOTS.includes(slot) ? TARDE_SLOTS : ['MAÑANA'];
}

export function isGuideAvailableForTour(guideId, tour, availabilityByGuide) {
    const tourKey = `${tour.fecha}_${tour.slot}`;
    const availability = availabilityByGuide[guideId] || {};

    // El slot exacto del tour debe estar LIBRE
    if (availability[tourKey] !== 'LIBRE') return false;

    const bloqueSlots = getBloqueSlots(tour.slot);

    // Ningún otro slot del mismo bloque puede estar ASIGNADO
    return !bloqueSlots.some((s) => {
        if (s === tour.slot) return false;
        return availability[`${tour.fecha}_${s}`] === 'ASIGNADO';
    });
}

export function getAvailableGuides(allGuidesList, tour, availabilityByGuide) {
    return allGuidesList.filter((guide) => isGuideAvailableForTour(guide.id, tour, availabilityByGuide));
}

export function hasAssignedInSameBlock(shiftDocs, slot) {
    return shiftDocs.some((docSnap) => {
        const data = typeof docSnap.data === 'function' ? docSnap.data() : docSnap;
        return data.slot !== slot && data.estado === 'ASIGNADO';
    });
}

function sendAgentLog(payload) {
    if (window.__ENABLE_AGENT_LOG !== true) return;
    try {
        fetch(AGENT_LOG_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        }).catch(() => { });
    } catch (e) { }
}

onAuthStateChanged(auth, async (user) => {
    if (user) {
        currentUser = user;
        initManagerI18n(i18n);
        await init();
    } else {
        window.location.href = '/login.html';
    }
});

window.addEventListener('languagechange', () => {
    renderTours();
});

async function init() {
    try {
        // Load guides from Firestore
        await loadGuides();

        // Load tours first so counts can be scoped per tour month
        await loadUnassignedTours();
        await Promise.all([
            loadGuideCounts(),
            loadAvailability()
        ]);

        renderTours();
    } catch (error) {
        console.error('Error initializing:', error);
        showToast(t('pending.loadError'), 'error');
    }
}

async function loadGuides() {
    const guidesQuery = query(collection(db, 'guides'), where('estado', '==', 'activo'));
    const snapshot = await getDocs(guidesQuery);

    allGuides = [];
    snapshot.forEach((docSnap) => {
        const guide = docSnap.data();
        allGuides.push({ id: docSnap.id, ...guide });
    });

    allGuides.sort((a, b) => a.nombre.localeCompare(b.nombre));
}

async function loadUnassignedTours() {
    isLoadingTours = true;
    const today = new Date().toISOString().split('T')[0];

    // Calcular fecha fin: fin del mes actual + 2 meses completos
    const now = new Date();
    // month + 3 con día 0 nos da el último día del mes (mes actual + 2)
    const targetDate = new Date(now.getFullYear(), now.getMonth() + 3, 0);
    const endDate = targetDate.toISOString().split('T')[0];

    // #region agent log
    sendAgentLog({
        sessionId: 'debug-session',
        runId: 'unassigned-tours-pre',
        hypothesisId: 'H1',
        location: 'manager-unassigned-tours.js:loadUnassignedTours:dateRange',
        message: 'Computed unassigned tours date range',
        data: { startDate: today, endDate },
        timestamp: Date.now()
    });
    // #endregion

    const getUnassigned = httpsCallable(functions, 'proxyGetUnassignedTours');
    const result = await getUnassigned({ startDate: today, endDate, debug: true });

    allTours = result.data.tours || [];
    // #region agent log
    try {
        const slotCounts = allTours.reduce((acc, tour) => {
            const key = tour.slot || 'NO_SLOT';
            acc[key] = (acc[key] || 0) + 1;
            return acc;
        }, {});
        const startTimes = Array.from(new Set(allTours.map(t => t.startTime).filter(Boolean))).slice(0, 10);
        const sample = allTours.slice(0, 5).map(t => ({
            fecha: t.fecha,
            startTime: t.startTime,
            slot: t.slot,
            tourName: t.tourName
        }));
        sendAgentLog({
            sessionId: 'debug-session',
            runId: 'unassigned-tours-pre',
            hypothesisId: 'H2',
            location: 'manager-unassigned-tours.js:loadUnassignedTours:proxyResult',
            message: 'Unassigned tours payload summary',
            data: {
                total: allTours.length,
                slotCounts,
                startTimes,
                sample
            },
            timestamp: Date.now()
        });
    } catch (e) { }
    // #endregion

    // #region agent log
    try {
        const debugData = result.data.debug || null;
        sendAgentLog({
            sessionId: 'debug-session',
            runId: 'unassigned-tours-pre',
            hypothesisId: 'H4',
            location: 'manager-unassigned-tours.js:loadUnassignedTours:debugInfo',
            message: 'Apps Script debug summary',
            data: debugData,
            timestamp: Date.now()
        });
    } catch (e) { }
    // #endregion
    allTours.sort((a, b) => {
        const dateCompare = a.fecha.localeCompare(b.fecha);
        if (dateCompare !== 0) return dateCompare;
        return a.startTime.localeCompare(b.startTime);
    });
    isLoadingTours = false;

    // #region agent log
    sendAgentLog({
        sessionId: 'debug-session',
        runId: 'unassigned-tours-pre',
        hypothesisId: 'H3',
        location: 'manager-unassigned-tours.js:loadUnassignedTours:sorted',
        message: 'Sorted tours range',
        data: {
            total: allTours.length,
            first: allTours[0] ? { fecha: allTours[0].fecha, startTime: allTours[0].startTime, slot: allTours[0].slot } : null,
            last: allTours[allTours.length - 1] ? { fecha: allTours[allTours.length - 1].fecha, startTime: allTours[allTours.length - 1].startTime, slot: allTours[allTours.length - 1].slot } : null
        },
        timestamp: Date.now()
    });
    // #endregion
}

async function loadGuideCounts() {
    guideCountsByMonth = {};
    const monthKeys = getTourMonthKeys();

    if (monthKeys.length === 0) {
        return;
    }

    const getCounts = httpsCallable(functions, 'proxyGetGuideAssignmentCount');
    const requests = monthKeys.map(async (monthKey) => {
        const range = getMonthRangeFromKey(monthKey);
        if (!range) {
            return;
        }

        const result = await getCounts({
            startDate: range.startDate,
            endDate: range.endDate
        });

        const counts = result.data.counts || {};

        // Ensure all guides have a count (even if 0)
        allGuides.forEach(guide => {
            if (!counts[guide.email]) {
                counts[guide.email] = { email: guide.email, name: guide.nombre, count: 0 };
            }
        });

        guideCountsByMonth[monthKey] = counts;
    });

    await Promise.all(requests);
}

function getTourMonthKeys() {
    const keys = new Set();
    allTours.forEach(tour => {
        if (tour.fecha && tour.fecha.length >= 7) {
            keys.add(tour.fecha.slice(0, 7));
        }
    });
    return Array.from(keys).sort();
}

function getMonthRangeFromKey(monthKey) {
    const parts = String(monthKey).split('-');
    if (parts.length !== 2) return null;
    const year = Number(parts[0]);
    const monthIndex = Number(parts[1]) - 1;
    if (!Number.isFinite(year) || !Number.isFinite(monthIndex)) return null;

    const start = new Date(year, monthIndex, 1);
    const end = new Date(year, monthIndex + 1, 0);
    return {
        startDate: formatDateLocal(start),
        endDate: formatDateLocal(end)
    };
}

function formatDateLocal(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

async function loadAvailability() {
    const today = new Date().toISOString().split('T')[0];

    // Misma lógica de fecha fin que en loadUnassignedTours
    const now = new Date();
    const targetDate = new Date(now.getFullYear(), now.getMonth() + 3, 0);
    const endDate = targetDate.toISOString().split('T')[0];

    guideAvailability = {};

    // Iteramos por guías para leer sus shifts (evita problemas de permisos de collectionGroup)
    const promises = allGuides.map(async (guide) => {
        const shiftsQuery = query(
            collection(db, 'guides', guide.id, 'shifts'),
            where('fecha', '>=', today),
            where('fecha', '<=', endDate)
        );

        const snapshot = await getDocs(shiftsQuery);
        guideAvailability[guide.id] = {};

        snapshot.forEach(docSnap => {
            const data = docSnap.data();
            const key = `${data.fecha}_${data.slot}`;
            guideAvailability[guide.id][key] = data.estado;
        });
    });

    await Promise.all(promises);
}

function renderTours() {
    const loadingState = document.getElementById('loading-state');
    const toursContainer = document.getElementById('tours-container');
    const emptyState = document.getElementById('empty-state');
    const totalSpan = document.getElementById('total-unassigned');

    if (isLoadingTours) {
        loadingState.classList.remove('hidden');
        toursContainer.classList.add('hidden');
        emptyState.classList.add('hidden');
        totalSpan.textContent = '0';
        return;
    }

    loadingState.classList.add('hidden');

    if (allTours.length === 0) {
        emptyState.classList.remove('hidden');
        toursContainer.classList.add('hidden');
        totalSpan.textContent = '0';
        return;
    }

    emptyState.classList.add('hidden');
    toursContainer.classList.remove('hidden');
    totalSpan.textContent = allTours.length;

    toursContainer.innerHTML = '';

    // Agrupar tours por mes
    const toursByMonth = {};
    allTours.forEach(tour => {
        // Asegurar que tenemos fecha válida YYYY-MM
        const monthKey = (tour.fecha && tour.fecha.length >= 7) ? tour.fecha.slice(0, 7) : t('pending.noDate');
        if (!toursByMonth[monthKey]) {
            toursByMonth[monthKey] = [];
        }
        toursByMonth[monthKey].push(tour);
    });

    // Ordenar claves de mes
    const sortedMonths = Object.keys(toursByMonth).sort();

    sortedMonths.forEach(monthKey => {
        const monthTours = toursByMonth[monthKey];

        let monthLabel = monthKey;
        if (monthKey !== t('pending.noDate')) {
            const [year, month] = monthKey.split('-').map(Number);
            // Crear fecha localmente segura para obtener nombre
            const dateObj = new Date(year, month - 1, 1);
            const monthName = dateObj.toLocaleDateString(getLocale(), { month: 'long', year: 'numeric' });
            monthLabel = monthName.charAt(0).toUpperCase() + monthName.slice(1);
        }

        const details = document.createElement('details');
        details.className = 'group mb-6 bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 overflow-hidden';
        details.open = true; // Por defecto abierto

        const summary = document.createElement('summary');
        summary.className = 'flex items-center justify-between p-4 cursor-pointer bg-gray-50 dark:bg-gray-900/50 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors list-none select-none';
        summary.innerHTML = `
            <div class="flex items-center gap-3">
                <svg class="w-5 h-5 text-gray-500 transform group-open:rotate-90 transition-transform duration-200" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"/>
                </svg>
                <h3 class="text-lg font-bold text-gray-900 dark:text-white uppercase tracking-wide">${monthLabel}</h3>
                <span class="px-2.5 py-0.5 rounded-full text-xs font-medium bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200">
                    ${monthTours.length}
                </span>
            </div>
        `;

        const content = document.createElement('div');
        content.className = 'p-4 space-y-4 border-t border-gray-200 dark:border-gray-700';

        monthTours.forEach(tour => {
            content.appendChild(createTourCard(tour));
        });

        details.appendChild(summary);
        details.appendChild(content);
        toursContainer.appendChild(details);
    });
}

function createTourCard(tour) {
    const dateObj = new Date(tour.fecha + 'T12:00:00');
    const dateLabel = dateObj.toLocaleDateString(getLocale(), {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric'
    });

    const card = document.createElement('div');
    card.className = 'bg-white dark:bg-gray-800 rounded-xl shadow-lg p-4 sm:p-6 border border-gray-200 dark:border-gray-700';
    card.dataset.eventId = tour.eventId;

    // Create dropdown options with guide tour count for the tour month - FILTERED BY AVAILABILITY
    const tourMonthKey = (tour.fecha || '').slice(0, 7);
    const availableGuides = getAvailableGuides(allGuides, tour, guideAvailability);

    const guidesOptions = availableGuides.map(guide => {
        const count = guideCountsByMonth[tourMonthKey]?.[guide.email]?.count || 0;
        return `<option value="${guide.id}">${guide.nombre} [${count}]</option>`;
    }).join('');

    card.innerHTML = `
    <div class="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
      <div class="flex-1">
        <h3 class="font-bold text-lg sm:text-xl text-gray-900 dark:text-white mb-3">${tour.tourName}</h3>
        <div class="space-y-2 text-sm text-gray-600 dark:text-gray-400">
          <div class="flex items-center gap-2">
            <svg class="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"/>
            </svg>
            <span class="font-medium">${dateLabel.charAt(0).toUpperCase() + dateLabel.slice(1)} - ${tour.startTime}</span>
          </div>
          <div class="flex items-center gap-2">
            <svg class="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z"/>
            </svg>
            <span class="font-medium">${tour.pax} ${t('pending.people')}</span>
          </div>
        </div>
      </div>
      <div class="flex-shrink-0 w-full sm:w-auto">
        <select
          onchange="window.assignGuide('${tour.eventId}', '${tour.fecha}', '${tour.slot}', this.value, this)"
          data-month="${tourMonthKey}"
          class="w-full px-4 py-3 bg-red-600 dark:bg-red-700 text-white rounded-lg font-semibold text-sm hover:bg-red-700 dark:hover:bg-red-800 transition-colors cursor-pointer focus:outline-none focus:ring-2 focus:ring-red-500">
          <option value="">${t('pending.assignGuide')}</option>
          ${guidesOptions}
        </select>
      </div>
    </div>
  `;

    card.appendChild(createTourGuideGroupButton(tour, init));
    return card;
}

function refreshTourCardsForDate(fecha) {
    const toursForDate = allTours.filter(tour => tour.fecha === fecha);

    toursForDate.forEach(tour => {
        const existingCard = document.querySelector(`[data-event-id="${tour.eventId}"]`);
        if (!existingCard) return;

        existingCard.replaceWith(createTourCard(tour));
    });
}

window.assignGuide = async function (eventId, fecha, slot, guideId, selectElement) {
    if (!guideId) return;

    const targetEventId = eventId;
    const getTourCardByEventId = () => document.querySelector(
        `[data-event-id="${targetEventId}"]`
    );
    const getTourSelectByEventId = () => {
        const tourCard = getTourCardByEventId();
        return tourCard ? tourCard.querySelector('select') : null;
    };

    selectElement.disabled = true;
    const originalHTML = selectElement.innerHTML;
    selectElement.innerHTML = `<option>${t('pending.assigning')}</option>`;

    try {
        // 1. Get guide info
        const guide = allGuides.find(g => g.id === guideId);
        const tour = allTours.find(t => t.eventId === eventId);
        if (!guide) {
            throw new Error(t('pending.guideNotFound'));
        }

        // 2. Check for conflicts with other guides
        const allGuidesSnapshot = await getDocs(collection(db, 'guides'));
        for (const guideDoc of allGuidesSnapshot.docs) {
            const conflictQuery = query(
                collection(db, 'guides', guideDoc.id, 'shifts'),
                where('fecha', '==', fecha),
                where('slot', '==', slot),
                where('estado', '==', 'ASIGNADO')
            );
            const conflicts = await getDocs(conflictQuery);
            if (!conflicts.empty) {
                const conflictGuide = guideDoc.data();
                showToast(`${t('pending.conflictAssigned')} ${conflictGuide.nombre}`, 'error');
                selectElement.disabled = false;
                selectElement.innerHTML = originalHTML;
                selectElement.value = '';
                return;
            }
        }

        // 3. Query A + Query B + write protegidos en transacción
        await runTransaction(db, async (transaction) => {
            const makeUiError = (message) => {
                const err = new Error(message);
                err.showRawMessage = true;
                return err;
            };

            const shiftRef = doc(db, 'guides', guideId, 'shifts', `${fecha}_${slot}`);
            const shiftSnap = await transaction.get(shiftRef);

            if (!shiftSnap.exists()) {
                throw makeUiError(t('pending.shiftMissing'));
            }

            const shiftData = shiftSnap.data();

            if (shiftData.estado === 'NO_DISPONIBLE') {
                throw makeUiError(`${guide.nombre} ${t('pending.notAvailable')}`);
            }

            if (shiftData.estado === 'ASIGNADO') {
                throw makeUiError(`${guide.nombre} ${t('pending.alreadyAssigned')}`);
            }

            const bloqueSlots = getBloqueSlots(slot);
            const otherBloqueSlots = bloqueSlots.filter(s => s !== slot);

            for (const otherSlot of otherBloqueSlots) {
                const otherShiftRef = doc(db, 'guides', guideId, 'shifts', `${fecha}_${otherSlot}`);
                const otherShiftSnap = await transaction.get(otherShiftRef);
                if (!otherShiftSnap.exists()) continue;

                const otherShiftData = otherShiftSnap.data();
                if (otherShiftData.estado === 'ASIGNADO') {
                    throw makeUiError(`${guide.nombre} ${t('pending.alreadyAssigned')}`);
                }
            }

            transaction.update(shiftRef, {
                estado: 'ASIGNADO',
                eventId: eventId,
                tourName: tour?.tourName || null,
                calendarPendingEventId: eventId,
                updatedAt: serverTimestamp()
            });
        });

        if (!guideAvailability[guideId]) {
            guideAvailability[guideId] = {};
        }
        guideAvailability[guideId][`${fecha}_${slot}`] = 'ASIGNADO';

        // 4. Add guide to Google Calendar
        let feedbackType = 'success';
        let feedbackMessage = t('pending.assignSuccess');
        try {
            const result = await addGuideToCalendarEvent(eventId, guide.email);
            await confirmGuideInvitation(doc(db, 'guides', guideId, 'shifts', `${fecha}_${slot}`), eventId, result);
        } catch (calendarError) {
            console.error('Error adding to calendar:', calendarError);
            const tourLabel = tour?.tourName || `${fecha} ${slot}`;
            feedbackType = 'warning';
            feedbackMessage = `${t('pending.assignCalendarWarning')} ${t('pending.guideLabel')}: ${guide.nombre}. ${t('pending.tourLabel')}: ${tourLabel}.`;
        }

        // 6. Update UI locally without reloading the page
        // 6a. Remove tour from in-memory list
        allTours = allTours.filter(t => t.eventId !== eventId);

        // 6b. Increment guide count for this month in memory
        const tourMonth = fecha.slice(0, 7);
        if (!guideCountsByMonth[tourMonth]) guideCountsByMonth[tourMonth] = {};
        if (!guideCountsByMonth[tourMonth][guide.email]) guideCountsByMonth[tourMonth][guide.email] = { count: 0 };
        guideCountsByMonth[tourMonth][guide.email].count++;

        refreshTourCardsForDate(fecha);

        // 6c. Update [N] label in all remaining dropdowns for this guide+month
        const newCount = guideCountsByMonth[tourMonth][guide.email].count;
        document.querySelectorAll(`select[data-month="${tourMonth}"]`).forEach(sel => {
            const opt = Array.from(sel.options).find(o => o.value === guideId);
            if (opt) opt.textContent = `${guide.nombre} [${newCount}]`;
        });

        // 6d. Remove assigned tour card from DOM
        const tourCard = getTourCardByEventId();
        if (tourCard) {
            const content = tourCard.parentElement;
            tourCard.remove();
            // Update month badge count or remove month section if empty
            const remaining = content.querySelectorAll('[data-event-id]').length;
            const details = content.parentElement;
            if (remaining === 0) {
                details.remove();
            } else {
                const badge = details.querySelector('span.rounded-full');
                if (badge) badge.textContent = remaining;
            }
        }

        // 6e. Update total counter and show empty state if needed
        const totalSpan = document.getElementById('total-unassigned');
        if (totalSpan) totalSpan.textContent = allTours.length;
        if (allTours.length === 0) {
            document.getElementById('tours-container').classList.add('hidden');
            document.getElementById('empty-state').classList.remove('hidden');
        }

        showToast(feedbackMessage, feedbackType);
	
    } catch (error) {
        console.error('Error assigning tour:', error);
        const errorMessage = error.showRawMessage ? error.message : `${t('toast.error')}: ${error.message}`;
        showToast(errorMessage, 'error');
        const currentSelect = getTourSelectByEventId();
        if (currentSelect) {
            currentSelect.disabled = false;
            currentSelect.innerHTML = originalHTML;
            currentSelect.value = '';
        }
    }
};

function showToast(message, type = 'info') {
    const existingModal = document.getElementById('toast-modal');
    if (existingModal) existingModal.remove();

    const modal = document.createElement('div');
    modal.id = 'toast-modal';
    modal.className = 'fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-fadeIn';

    const isSuccess = type === 'success';
    const isWarning = type === 'warning';
    const isError = type === 'error';
    const isLoading = type === 'loading';

    let icon, btnClass, title;

    if (isSuccess) {
        title = t('toast.success');
        icon = `<div class="w-16 h-16 sm:w-20 sm:h-20 bg-green-100 dark:bg-green-900/30 rounded-full flex items-center justify-center mx-auto mb-4 sm:mb-5">
      <svg class="w-8 h-8 sm:w-10 sm:h-10 text-green-600 dark:text-green-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"/>
      </svg>
    </div>`;
        btnClass = 'bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 focus:ring-emerald-500';
    } else if (isWarning) {
        title = t('toast.warning');
        icon = `<div class="w-16 h-16 sm:w-20 sm:h-20 bg-amber-100 dark:bg-amber-900/30 rounded-full flex items-center justify-center mx-auto mb-4 sm:mb-5">
      <svg class="w-8 h-8 sm:w-10 sm:h-10 text-amber-600 dark:text-amber-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M12 9v4m0 4h.01M10.29 3.86l-8 14A2 2 0 004.03 21h15.94a2 2 0 001.74-3.14l-8-14a2 2 0 00-3.48 0z"/>
      </svg>
    </div>`;
        btnClass = 'bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-600 hover:to-orange-700 focus:ring-amber-500';
    } else if (isError) {
        title = t('toast.error');
        icon = `<div class="w-16 h-16 sm:w-20 sm:h-20 bg-red-100 dark:bg-red-900/30 rounded-full flex items-center justify-center mx-auto mb-4 sm:mb-5">
      <svg class="w-8 h-8 sm:w-10 sm:h-10 text-red-600 dark:text-red-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M6 18L18 6M6 6l12 12"/>
      </svg>
    </div>`;
        btnClass = 'bg-gradient-to-r from-red-500 to-red-600 hover:from-red-600 hover:to-red-700 focus:ring-red-500';
    } else if (isLoading) {
        title = t('toast.loading');
        icon = `<div class="w-16 h-16 sm:w-20 sm:h-20 bg-blue-50 dark:bg-blue-900/10 rounded-full flex items-center justify-center mx-auto mb-4 sm:mb-5">
      <svg class="w-8 h-8 sm:w-10 sm:h-10 text-blue-500 animate-spin" fill="none" viewBox="0 0 24 24">
        <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
        <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
      </svg>
    </div>`;
    } else {
        title = t('toast.info');
        icon = `<div class="w-16 h-16 sm:w-20 sm:h-20 bg-blue-100 dark:bg-blue-900/30 rounded-full flex items-center justify-center mx-auto mb-4 sm:mb-5">
      <svg class="w-8 h-8 sm:w-10 sm:h-10 text-blue-600 dark:text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/>
      </svg>
    </div>`;
        btnClass = 'bg-gradient-to-r from-blue-500 to-blue-600 hover:from-blue-600 hover:to-blue-700 focus:ring-blue-500';
    }

    const buttonHtml = isLoading ? '' : `
    <button onclick="document.getElementById('toast-modal').remove()" 
      class="w-full py-3 sm:py-3.5 px-6 rounded-xl sm:rounded-2xl text-white font-bold text-base sm:text-lg shadow-lg hover:shadow-xl transform transition-all active:scale-95 focus:outline-none focus:ring-4 focus:ring-opacity-50 ${btnClass}">
      ${t('toast.confirm')}
    </button>
  `;

    modal.innerHTML = `
    <div class="bg-white dark:bg-gray-800 rounded-2xl sm:rounded-3xl shadow-2xl max-w-sm w-full p-6 sm:p-8 text-center border border-gray-100 dark:border-gray-700 transform transition-all scale-100">
      ${icon}
      <h3 class="text-xl sm:text-2xl font-extrabold text-gray-900 dark:text-white mb-2 tracking-tight">${title}</h3>
      <p class="text-gray-500 dark:text-gray-300 ${isLoading ? 'mb-0' : 'mb-6 sm:mb-8'} text-base sm:text-lg leading-relaxed">${message}</p>
      ${buttonHtml}
    </div>
  `;

    document.body.appendChild(modal);

    if (isSuccess) {
        setTimeout(() => {
            const m = document.getElementById('toast-modal');
            if (m) m.remove();
        }, 2000);
    }
}

document.getElementById('logout-btn').addEventListener('click', async () => {
    try {
        await signOut(auth);
        window.location.href = '/login.html';
    } catch (error) {
        console.error('Error signing out:', error);
    }
});

import { auth, db } from './firebase-config.js';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  where
} from 'firebase/firestore';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { getFunctions, httpsCallable } from 'firebase/functions';

const i18n = {
  es: {
    pageTitle: 'Intercambios',
    heroTitle: 'Marketplace de Intercambios',
    heroDescription: 'Publica tours asignados, reclama giveaways y propon intercambios con otros guias.',
    readOnlyNote: 'Estas viendo esta pagina en modo manager. Las acciones estan desactivadas.',
    myOffersTitle: 'Mis publicaciones',
    myOffersSubtitle: 'Tus ultimas ofertas y su estado',
    marketplaceTitle: 'Marketplace',
    marketplaceSubtitle: 'Ofertas abiertas de otros guias en tiempo real',
    publishOffer: 'Publicar tour',
    publishSuccess: 'Oferta publicada correctamente',
    publishing: 'Publicando...',
    myOffersLoading: 'Cargando publicaciones...',
    marketplaceLoading: 'Cargando marketplace...',
    shiftsLoading: 'Cargando tours...',
    myOffersEmpty: 'No tienes publicaciones activas',
    marketplaceEmpty: 'No hay tours disponibles en el marketplace',
    filteredEmpty: 'No hay ofertas para esos filtros',
    filtersTitle: 'Filtrar por tipo',
    rangeLabel: 'Rango de fechas',
    allTypes: 'Todos',
    giveawayOnly: 'Solo Giveaway',
    switchOnly: 'Solo Switch',
    next30: 'Proximos 30 dias',
    next60: 'Proximos 60 dias',
    next90: 'Proximos 90 dias',
    marketSummary: '{count} ofertas visibles',
    typeLabel: 'Tipo',
    statusLabel: 'Estado',
    guideLabel: 'Guia',
    claimedByLabel: 'Reclamado por',
    createdLabel: 'Publicado',
    remainingLabel: 'Expira en',
    claimBtn: 'Reclamar',
    switchBtn: 'Proponer intercambio',
    cancelBtn: 'Cancelar',
    closeBtn: 'Cerrar',
    canceling: 'Cancelando...',
    claiming: 'Reclamando...',
    processing: 'Procesando...',
    cancelSuccess: 'Oferta cancelada',
    claimSuccess: 'Intercambio completado correctamente',
    tradeResultSuccessTitle: 'Intercambio realizado',
    tradeResultErrorTitle: 'No se pudo completar el intercambio',
    tradeResultDismiss: 'Entendido',
    tradeResultGiveawayDetail: 'Has reclamado {tourName}',
    tradeResultSwitchDetail: 'Has intercambiado {claimedTour} por {offeredTour}',
    createModalTitle: 'Publicar tour',
    createModalDescription: 'Marca cada tour como Giveaway o Switch. Puedes publicar varios a la vez.',
    createTypeLabel: 'Tipo de oferta',
    createShiftLabel: 'Tus tours asignados',
    createNoAssigned: 'No tienes tours asignados disponibles para publicar',
    createSelectedNone: 'Ningun tour seleccionado',
    createSelectedOne: '1 tour seleccionado',
    createSelectedMany: '{count} tours seleccionados',
    createButtonNone: 'Selecciona al menos un tour',
    createButtonSingle: 'Publicar 1 tour',
    createButtonMany: 'Publicar {count} tours',
    publishManySuccess: '{count} tours publicados',
    confirmCreateBtn: 'Publicar tour',
    claimModalTitle: 'Reclamar tour',
    claimModalMessage: 'Seguro que quieres tomar este tour?',
    confirmClaimBtn: 'Confirmar',
    switchModalTitle: 'Proponer intercambio',
    switchModalDescription: 'Elige cual de tus tours quieres intercambiar.',
    switchShiftLabel: 'Selecciona tu tour',
    switchNoAssigned: 'No tienes tours asignados disponibles para intercambiar',
    switchSelectPrompt: 'Selecciona un tour',
    switchSelectedNone: 'Ningun tour seleccionado',
    switchSelectedOne: '1 tour seleccionado',
    confirmSwitchBtn: 'Proponer intercambio',
    selectShiftRequired: 'Selecciona un tour antes de continuar',
    alreadyPublished: 'Ya publicada',
    missingTradeData: 'Sin datos de tour',
    giveawayType: 'Giveaway',
    switchType: 'Switch',
    openStatus: 'Abierta',
    completedStatus: 'Completada',
    expiredStatus: 'Expirada',
    cancelledStatus: 'Cancelada',
    morning: 'Mañana',
    calendar: 'Calendario',
    assignments: 'Asignaciones',
    invoices: 'Facturas',
    tradesNav: 'Intercambios',
    logout: 'Salir',
    menu: 'Menu',
    loadError: 'No se pudieron cargar los intercambios',
    genericError: 'Error',
    noTourName: 'Tour sin nombre',
    expiredNow: 'expirada',
    expiresToday: 'hoy',
    daysShort: 'd',
    hoursShort: 'h',
    minutesShort: 'min',
    impersonationTitle: 'Viendo intercambios de:',
    impersonationMode: '(Modo Manager)',
    backToManager: 'Volver al Manager',
    readOnlyAction: 'El modo manager es solo lectura',
    selectAssignedShift: 'Selecciona uno de tus tours asignados',
    noGuideName: 'Guia sin nombre',
    selected: 'Seleccionado',
    noGuideAccess: 'No tienes permisos de guia',
    inactiveAccount: 'Cuenta inactiva'
  },
  en: {
    pageTitle: 'Trades',
    heroTitle: 'Trade Marketplace',
    heroDescription: 'Publish assigned tours, claim giveaways, and propose swaps with other guides.',
    readOnlyNote: 'You are viewing this page in manager mode. Actions are disabled.',
    myOffersTitle: 'My Listings',
    myOffersSubtitle: 'Your latest offers and their status',
    marketplaceTitle: 'Marketplace',
    marketplaceSubtitle: 'Open offers from other guides in real time',
    publishOffer: 'Publish tour',
    publishSuccess: 'Offer published successfully',
    publishing: 'Publishing...',
    myOffersLoading: 'Loading listings...',
    marketplaceLoading: 'Loading marketplace...',
    shiftsLoading: 'Loading tours...',
    myOffersEmpty: 'You have no active listings',
    marketplaceEmpty: 'No tours available in the marketplace',
    filteredEmpty: 'No offers match these filters',
    filtersTitle: 'Filter by type',
    rangeLabel: 'Date range',
    allTypes: 'All',
    giveawayOnly: 'Giveaway only',
    switchOnly: 'Switch only',
    next30: 'Next 30 days',
    next60: 'Next 60 days',
    next90: 'Next 90 days',
    marketSummary: '{count} visible offers',
    typeLabel: 'Type',
    statusLabel: 'Status',
    guideLabel: 'Guide',
    claimedByLabel: 'Claimed by',
    createdLabel: 'Published',
    remainingLabel: 'Expires in',
    claimBtn: 'Claim',
    switchBtn: 'Propose swap',
    cancelBtn: 'Cancel',
    closeBtn: 'Close',
    canceling: 'Cancelling...',
    claiming: 'Claiming...',
    processing: 'Processing...',
    cancelSuccess: 'Offer cancelled',
    claimSuccess: 'Trade completed successfully',
    tradeResultSuccessTitle: 'Trade completed',
    tradeResultErrorTitle: 'The trade could not be completed',
    tradeResultDismiss: 'Got it',
    tradeResultGiveawayDetail: 'You claimed {tourName}',
    tradeResultSwitchDetail: 'You swapped {claimedTour} for {offeredTour}',
    createModalTitle: 'Publish tour',
    createModalDescription: 'Choose Giveaway or Switch for each tour. You can publish several at once.',
    createTypeLabel: 'Offer type',
    createShiftLabel: 'Your assigned tours',
    createNoAssigned: 'You have no assigned tours available to publish',
    createSelectedNone: 'No tour selected',
    createSelectedOne: '1 tour selected',
    createSelectedMany: '{count} tours selected',
    createButtonNone: 'Select at least one tour',
    createButtonSingle: 'Publish 1 tour',
    createButtonMany: 'Publish {count} tours',
    publishManySuccess: '{count} tours published',
    confirmCreateBtn: 'Publish tour',
    claimModalTitle: 'Claim tour',
    claimModalMessage: 'Are you sure you want to take this tour?',
    confirmClaimBtn: 'Confirm',
    switchModalTitle: 'Propose swap',
    switchModalDescription: 'Choose which of your tours you want to swap.',
    switchShiftLabel: 'Select your tour',
    switchNoAssigned: 'You have no assigned tours available to swap',
    switchSelectPrompt: 'Select a tour',
    switchSelectedNone: 'No tour selected',
    switchSelectedOne: '1 tour selected',
    confirmSwitchBtn: 'Propose swap',
    selectShiftRequired: 'Select a tour before continuing',
    alreadyPublished: 'Already published',
    missingTradeData: 'Missing tour data',
    giveawayType: 'Giveaway',
    switchType: 'Switch',
    openStatus: 'Open',
    completedStatus: 'Completed',
    expiredStatus: 'Expired',
    cancelledStatus: 'Cancelled',
    morning: 'Morning',
    calendar: 'Calendar',
    assignments: 'Assignments',
    invoices: 'Invoices',
    tradesNav: 'Trades',
    logout: 'Logout',
    menu: 'Menu',
    loadError: 'Trades could not be loaded',
    genericError: 'Error',
    noTourName: 'Untitled tour',
    expiredNow: 'expired',
    expiresToday: 'today',
    daysShort: 'd',
    hoursShort: 'h',
    minutesShort: 'min',
    impersonationTitle: 'Viewing trades for:',
    impersonationMode: '(Manager Mode)',
    backToManager: 'Back to Manager',
    readOnlyAction: 'Manager mode is read-only',
    selectAssignedShift: 'Select one of your assigned tours',
    noGuideName: 'Unnamed guide',
    selected: 'Selected',
    noGuideAccess: 'You do not have guide permissions',
    inactiveAccount: 'Inactive account'
  }
};

const SLOT_ORDER = {
  MANANA: 0,
  'MAÑANA': 0,
  T1: 1,
  T2: 2,
  T3: 3
};

const DISPLAYABLE_MY_STATUSES = new Set(['OPEN']);
const IMPERSONATE_ID = new URLSearchParams(window.location.search).get('impersonate');

let lang = (localStorage.getItem('lang') === 'es' ? 'es' : 'en');
let currentUser = null;
let currentGuideId = null;
let guideName = '';
let currentGuideEmail = '';
let isManagerReadOnlyView = false;

let myOffers = [];
let marketplaceOffers = [];
let assignedShifts = [];

let myOffersUnsubscribe = null;
let marketplaceUnsubscribe = null;
let assignedShiftsUnsubscribe = null;

let isMyOffersLoading = true;
let isMarketplaceLoading = true;
let isAssignedShiftsLoading = true;

let typeFilter = 'ALL';
let rangeFilterDays = 30;

let selectedCreateSelections = new Map();
let selectedClaimOfferId = null;
let selectedSwitchOfferId = null;
let selectedSwitchShiftKey = '';

const functionsInstance = getFunctions(undefined, 'us-central1');
const createTradeOfferCallable = httpsCallable(functionsInstance, 'createTradeOffer');
const claimTradeOfferCallable = httpsCallable(functionsInstance, 'claimTradeOffer');
const cancelTradeOfferCallable = httpsCallable(functionsInstance, 'cancelTradeOffer');
const getAssignedToursForGuideCallable = httpsCallable(functionsInstance, 'proxyGetAssignedToursForGuide');

let assignedShiftsEnrichmentRequest = 0;

function t(key) {
  return i18n[lang][key] || key;
}

function getLocale() {
  return lang === 'en' ? 'en-US' : 'es-ES';
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function getTodayString() {
  return new Date().toISOString().split('T')[0];
}

function getOfferKey(fecha, slot) {
  return `${fecha}_${slot}`;
}

function normalizeShiftSlot(slot) {
  const raw = String(slot || '').trim().toUpperCase();
  return raw === 'MANANA' ? 'MAÑANA' : raw;
}

function buildPageUrl(path) {
  return IMPERSONATE_ID ? `${path}?impersonate=${encodeURIComponent(IMPERSONATE_ID)}` : path;
}

function getDateValue(value) {
  if (!value) return null;
  if (typeof value.toDate === 'function') return value.toDate();
  if (value.seconds) return new Date(value.seconds * 1000);
  if (value instanceof Date) return value;
  return new Date(value);
}

function formatDate(dateString) {
  if (!dateString) return '-';
  const date = new Date(`${dateString}T12:00:00`);
  return date.toLocaleDateString(getLocale(), {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });
}

function formatDateTime(value) {
  const date = getDateValue(value);
  if (!date || Number.isNaN(date.getTime())) return '-';
  return date.toLocaleDateString(getLocale(), {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function formatSlot(slot) {
  const normalizedSlot = normalizeShiftSlot(slot);
  const slotDisplayMap = {
    'MAÑANA': t('morning'),
    T1: 'T1',
    T2: 'T2',
    T3: 'T3'
  };

  return slotDisplayMap[normalizedSlot] || normalizedSlot || '-';
}

function getTradeTypeLabel(type) {
  return type === 'SWITCH' ? t('switchType') : t('giveawayType');
}

function getShiftDisplayName(shift) {
  return shift.tourName || shift.resolvedTourName || shift.tour || shift.eventId || t('noTourName');
}

function getTradeStatusLabel(status) {
  if (status === 'COMPLETED') return t('completedStatus');
  if (status === 'EXPIRED') return t('expiredStatus');
  if (status === 'CANCELLED') return t('cancelledStatus');
  return t('openStatus');
}

function getStatusBadgeClasses(status) {
  if (status === 'COMPLETED') {
    return 'bg-blue-600 text-white px-2 py-0.5 rounded-full text-xs font-medium';
  }
  if (status === 'EXPIRED') {
    return 'bg-gray-600 text-white px-2 py-0.5 rounded-full text-xs font-medium';
  }
  if (status === 'CANCELLED') {
    return 'bg-red-600 text-white px-2 py-0.5 rounded-full text-xs font-medium';
  }
  return 'bg-green-600 text-white px-2 py-0.5 rounded-full text-xs font-medium';
}

function getTypeBadgeClasses(type) {
  return 'bg-gray-700 text-gray-200 px-2 py-0.5 rounded text-xs font-medium';
}

function formatRemainingTime(expiresAt) {
  const expiryDate = getDateValue(expiresAt);
  if (!expiryDate || Number.isNaN(expiryDate.getTime())) return '-';

  const diff = expiryDate.getTime() - Date.now();
  if (diff <= 0) return t('expiredNow');

  const minutes = Math.ceil(diff / 60000);
  if (minutes < 60) return `${minutes} ${t('minutesShort')}`;

  const hours = Math.ceil(minutes / 60);
  if (hours < 24) return `${hours} ${t('hoursShort')}`;

  const days = Math.ceil(hours / 24);
  if (days <= 1) return t('expiresToday');
  return `${days} ${t('daysShort')}`;
}

function compareShiftItems(a, b) {
  if (a.fecha !== b.fecha) {
    return a.fecha.localeCompare(b.fecha);
  }
  return (SLOT_ORDER[a.slot] ?? 99) - (SLOT_ORDER[b.slot] ?? 99);
}

function compareOffersByCreatedAtDesc(a, b) {
  const aDate = getDateValue(a.createdAt)?.getTime() || 0;
  const bDate = getDateValue(b.createdAt)?.getTime() || 0;
  return bDate - aDate;
}

function compareOffersByShiftDate(a, b) {
  if (a.offerShiftDate !== b.offerShiftDate) {
    return a.offerShiftDate.localeCompare(b.offerShiftDate);
  }
  return (SLOT_ORDER[a.offerShiftSlot] ?? 99) - (SLOT_ORDER[b.offerShiftSlot] ?? 99);
}

function updateLinkLabel(link, label) {
  const spanElement = link.querySelector('span, [data-guide-trades-label]');
  if (spanElement) {
    spanElement.textContent = label;
    return;
  }

  const textNode = Array.from(link.childNodes)
    .find((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim().length > 0);

  if (textNode) {
    textNode.textContent = ` ${label}`;
  }
}

function findLinksByPath(path) {
  return Array.from(document.querySelectorAll('a[href]')).filter((link) => {
    try {
      return new URL(link.href, window.location.origin).pathname === path;
    } catch (error) {
      return false;
    }
  });
}

function showImpersonationBanner() {
  if (document.getElementById('impersonation-banner')) return;

  const nav = document.querySelector('nav');
  const banner = document.createElement('div');
  banner.id = 'impersonation-banner';
  banner.className = 'bg-yellow-500 text-gray-900 px-4 py-3 flex items-center justify-between shadow-lg gap-4';
  banner.innerHTML = `
    <div class="flex items-center gap-2">
      <svg class="w-5 h-5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
          d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"></path>
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
          d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"></path>
      </svg>
      <span class="font-semibold text-sm sm:text-base">
        <span id="impersonation-label"></span>
        <span id="impersonation-guide-name" class="font-bold"></span>
        <span id="impersonation-mode"></span>
      </span>
    </div>
    <button id="impersonation-back-btn"
      class="bg-gray-900 hover:bg-gray-800 text-white px-3 py-1.5 rounded-lg text-sm font-medium transition-colors">
    </button>
  `;

  if (nav) {
    nav.insertAdjacentElement('afterend', banner);
  } else {
    document.body.prepend(banner);
  }

  document.getElementById('impersonation-back-btn').addEventListener('click', () => {
    window.location.href = '/manager.html';
  });
}

function updateImpersonationBanner() {
  const label = document.getElementById('impersonation-label');
  const guideNameNode = document.getElementById('impersonation-guide-name');
  const mode = document.getElementById('impersonation-mode');
  const backBtn = document.getElementById('impersonation-back-btn');

  if (!label || !guideNameNode || !mode || !backBtn) return;

  label.textContent = `${t('impersonationTitle')} `;
  guideNameNode.textContent = guideName || t('noGuideName');
  mode.textContent = ` ${t('impersonationMode')}`;
  backBtn.textContent = t('backToManager');
}

function getActionErrorMessage(error) {
  return error?.message || error?.details || t('genericError');
}

function fillTemplate(template, values) {
  return Object.entries(values).reduce(
    (text, [key, value]) => text.replaceAll(`{${key}}`, value ?? ''),
    template
  );
}

function showToast(message, type = 'info') {
  const toast = document.getElementById('toast');
  const toastMessage = document.getElementById('toast-message');

  toastMessage.textContent = message;
  toast.className = `fixed bottom-4 right-4 px-5 py-3 rounded-xl shadow-2xl text-white font-medium text-sm sm:text-base max-w-xs sm:max-w-md z-[60] backdrop-blur-sm ${
    type === 'success'
      ? 'bg-green-600'
      : type === 'warning'
        ? 'bg-orange-600'
      : type === 'error'
        ? 'bg-red-600'
        : 'bg-sky-600'
  }`;
  toast.classList.remove('hidden');

  window.clearTimeout(showToast.timeoutId);
  showToast.timeoutId = window.setTimeout(() => {
    toast.classList.add('hidden');
  }, 3200);
}

function closeTradeResultOverlay() {
  const overlay = document.getElementById('trade-result-overlay');
  if (overlay) {
    overlay.remove();
  }
}

function ensureTradeResultOverlayStyles() {
  if (document.getElementById('trade-result-overlay-styles')) {
    return;
  }

  const styleSheet = document.createElement('style');
  styleSheet.id = 'trade-result-overlay-styles';
  styleSheet.textContent = `
    @keyframes fadeIn {
      from { opacity: 0; }
      to { opacity: 1; }
    }
    @keyframes scaleIn {
      from { opacity: 0; transform: scale(0.9); }
      to { opacity: 1; transform: scale(1); }
    }
  `;
  document.head.appendChild(styleSheet);
}

function showTradeResultOverlay({ type = 'success', title, message }) {
  closeTradeResultOverlay();
  ensureTradeResultOverlayStyles();

  const overlay = document.createElement('div');
  overlay.id = 'trade-result-overlay';
  overlay.className = 'fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4';
  overlay.style.animation = 'fadeIn 0.2s ease-out';

  const isSuccess = type === 'success';
  const iconHtml = isSuccess
    ? `
      <div class="w-20 h-20 bg-green-900/30 rounded-full flex items-center justify-center mx-auto mb-5">
        <svg class="w-10 h-10 text-green-400" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"></path>
        </svg>
      </div>
    `
    : `
      <div class="w-20 h-20 bg-red-900/30 rounded-full flex items-center justify-center mx-auto mb-5">
        <svg class="w-10 h-10 text-red-400" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M6 18L18 6M6 6l12 12"></path>
        </svg>
      </div>
    `;
  const buttonClass = isSuccess
    ? 'bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 focus:ring-emerald-500'
    : 'bg-gradient-to-r from-red-500 to-red-600 hover:from-red-600 hover:to-red-700 focus:ring-red-500';

  overlay.innerHTML = `
    <div class="bg-gray-800 rounded-3xl shadow-2xl max-w-sm w-full p-8 text-center border border-gray-700"
      style="animation: scaleIn 0.3s cubic-bezier(0.34, 1.56, 0.64, 1)">
      ${iconHtml}
      <h3 class="text-2xl font-extrabold text-white mb-2 tracking-tight">${escapeHtml(title)}</h3>
      <p class="text-lg leading-relaxed text-gray-300 mb-8">${escapeHtml(message)}</p>
      <button type="button" id="trade-result-dismiss-btn"
        class="w-full py-3.5 px-6 rounded-2xl text-white font-bold text-lg shadow-lg hover:shadow-xl transform transition-all active:scale-95 focus:outline-none focus:ring-4 focus:ring-opacity-50 ${buttonClass}">
        ENTENDIDO
      </button>
    </div>
  `;

  document.body.appendChild(overlay);

  const dismissButton = document.getElementById('trade-result-dismiss-btn');
  if (dismissButton) {
    dismissButton.addEventListener('click', closeTradeResultOverlay);
  }
}

function getOpenOfferKeys() {
  return new Set(
    myOffers
      .filter((offer) => offer.status === 'OPEN')
      .map((offer) => getOfferKey(offer.offerShiftDate, offer.offerShiftSlot))
  );
}

function getTradeableAssignedShifts() {
  return assignedShifts.filter((shift) => shift.eventId);
}

async function enrichAssignedShiftsTourNames() {
  const shiftsNeedingNames = assignedShifts.filter(
    (shift) => shift.eventId && !shift.tourName && !shift.resolvedTourName
  );

  if (!shiftsNeedingNames.length) {
    return;
  }

  const sortedShifts = [...shiftsNeedingNames].sort(compareShiftItems);
  const payload = {
    startDate: sortedShifts[0].fecha,
    endDate: sortedShifts[sortedShifts.length - 1].fecha
  };

  if (isManagerReadOnlyView) {
    if (!currentGuideEmail) {
      return;
    }
    payload.guideEmail = currentGuideEmail;
  }

  const requestId = ++assignedShiftsEnrichmentRequest;

  try {
    const result = await getAssignedToursForGuideCallable(payload);
    if (requestId !== assignedShiftsEnrichmentRequest) {
      return;
    }

    const assignments = Array.isArray(result?.data?.assignments) ? result.data.assignments : [];
    if (!assignments.length) {
      return;
    }

    const namesByKey = new Map();
    const namesByEventId = new Map();

    assignments.forEach((assignment) => {
      const resolvedName = assignment.tourName || assignment.summary || assignment.tour || '';
      if (!resolvedName) {
        return;
      }

      const normalizedSlot = normalizeShiftSlot(assignment.slot);
      if (assignment.fecha && normalizedSlot) {
        namesByKey.set(getOfferKey(assignment.fecha, normalizedSlot), resolvedName);
      }

      if (assignment.eventId) {
        namesByEventId.set(assignment.eventId, resolvedName);
      }
    });

    let hasChanges = false;
    assignedShifts = assignedShifts.map((shift) => {
      if (shift.tourName || shift.resolvedTourName || !shift.eventId) {
        return shift;
      }

      const resolvedName =
        namesByKey.get(getOfferKey(shift.fecha, normalizeShiftSlot(shift.slot))) ||
        namesByEventId.get(shift.eventId);

      if (!resolvedName) {
        return shift;
      }

      hasChanges = true;
      return { ...shift, resolvedTourName: resolvedName };
    });

    if (hasChanges) {
      renderCreateShiftList();
      renderSwitchShiftList();
    }
  } catch (error) {
    console.warn('Could not enrich assigned shifts with assigned tours proxy', error);
  }
}

function getVisibleMarketplaceOffers() {
  const maxDate = new Date();
  maxDate.setDate(maxDate.getDate() + rangeFilterDays);

  return marketplaceOffers
    .filter((offer) => offer.offerGuideId !== currentGuideId)
    .filter((offer) => (typeFilter === 'ALL' ? true : offer.type === typeFilter))
    .filter((offer) => {
      const shiftDate = new Date(`${offer.offerShiftDate}T12:00:00`);
      return shiftDate.getTime() <= maxDate.getTime();
    })
    .sort(compareOffersByShiftDate);
}

function getOfferById(offerId) {
  return [...myOffers, ...marketplaceOffers].find((offer) => offer.id === offerId) || null;
}

function getAssignedShiftByKey(shiftKey) {
  return assignedShifts.find((shift) => getOfferKey(shift.fecha, shift.slot) === shiftKey) || null;
}

function renderOfferSummary(offer) {
  return `
    <div class="space-y-3">
      <p class="font-medium text-base text-white">${escapeHtml(offer.offerTourName || t('noTourName'))}</p>
      <div class="flex flex-wrap gap-2 text-xs sm:text-sm">
        <span class="px-2 py-0.5 rounded text-xs bg-gray-700 text-gray-200">${escapeHtml(formatDate(offer.offerShiftDate))}</span>
        <span class="px-2 py-0.5 rounded text-xs bg-gray-700 text-gray-200">${escapeHtml(formatSlot(offer.offerShiftSlot))}</span>
        <span class="px-2 py-0.5 rounded text-xs ${getTypeBadgeClasses(offer.type)}">${escapeHtml(getTradeTypeLabel(offer.type))}</span>
      </div>
    </div>
  `;
}

function syncCreateSelectionsWithAvailableShifts() {
  const availableShiftKeys = new Set(
    getTradeableAssignedShifts().map((shift) => getOfferKey(shift.fecha, shift.slot))
  );
  const disabledKeys = getOpenOfferKeys();

  [...selectedCreateSelections.keys()].forEach((shiftKey) => {
    if (!availableShiftKeys.has(shiftKey) || disabledKeys.has(shiftKey)) {
      selectedCreateSelections.delete(shiftKey);
    }
  });
}

function getSelectedCreateEntries() {
  syncCreateSelectionsWithAvailableShifts();

  return getTradeableAssignedShifts()
    .sort(compareShiftItems)
    .map((shift) => {
      const shiftKey = getOfferKey(shift.fecha, shift.slot);
      return {
        shift,
        shiftKey,
        type: selectedCreateSelections.get(shiftKey) || null
      };
    })
    .filter((entry) => entry.type);
}

function getCreateConfirmButtonLabel(count) {
  if (count <= 0) {
    return t('createButtonNone');
  }

  if (count === 1) {
    return t('createButtonSingle');
  }

  return t('createButtonMany').replace('{count}', count);
}

function updateCreateSelectionSummary() {
  const count = getSelectedCreateEntries().length;
  document.getElementById('create-selected-summary').textContent = count <= 0
    ? t('createSelectedNone')
    : count === 1
      ? t('createSelectedOne')
      : t('createSelectedMany').replace('{count}', count);
}

function updateCreateConfirmButtonState() {
  const button = document.getElementById('confirm-create-btn');
  if (!button) return;

  if (button.dataset.loading === 'true') {
    button.disabled = true;
    button.setAttribute('aria-disabled', 'true');
    button.textContent = t('publishing');
    button.className = 'w-full sm:w-auto px-4 py-2 rounded-lg bg-sky-600 text-white font-semibold transition-colors opacity-90 cursor-wait';
    return;
  }

  const count = getSelectedCreateEntries().length;
  const isEnabled = count > 0;

  button.disabled = !isEnabled;
  button.setAttribute('aria-disabled', String(!isEnabled));
  button.textContent = getCreateConfirmButtonLabel(count);
  button.className = `w-full sm:w-auto px-4 py-2 rounded-lg font-semibold transition-colors ${
    isEnabled
      ? 'bg-sky-600 hover:bg-sky-700 text-white'
      : 'bg-red-800 text-red-200 cursor-not-allowed'
  }`;
}

function applyCreateModalLayout() {
  const modal = document.getElementById('create-offer-modal');
  const dialog = modal?.firstElementChild;
  const header = dialog?.firstElementChild;
  const body = header?.nextElementSibling;
  const footer = body?.nextElementSibling;
  const createTypeSection = document.getElementById('create-type-label')?.parentElement;
  const shiftSection = document.getElementById('create-shift-list')?.parentElement;
  const shiftList = document.getElementById('create-shift-list');
  const cancelButton = document.getElementById('cancel-create-btn');

  if (!dialog || !header || !body || !footer || !shiftSection || !shiftList || !cancelButton) return;

  dialog.className = 'bg-gray-800 rounded-2xl shadow-2xl max-w-3xl w-full max-h-[90vh] overflow-hidden flex flex-col';
  header.className = 'flex items-center justify-between gap-4 p-5 border-b border-gray-700 shrink-0';
  body.className = 'p-5 overflow-hidden flex-1 min-h-0';
  footer.className = 'flex flex-col sm:flex-row sm:items-center sm:justify-end gap-3 p-5 border-t border-gray-700 bg-gray-800 shrink-0';
  cancelButton.className = 'w-full sm:w-auto px-4 py-2 rounded-lg border border-gray-700 text-gray-200 font-medium';
  shiftSection.className = 'flex flex-col min-h-0 h-full';
  shiftList.className = 'space-y-3 overflow-y-auto max-h-[50vh] pr-1 pb-2';

  if (createTypeSection) {
    createTypeSection.classList.add('hidden');
  }
}

function updateSwitchSelectionSummary() {
  document.getElementById('switch-selected-summary').textContent = getAssignedShiftByKey(selectedSwitchShiftKey)
    ? t('switchSelectedOne')
    : t('switchSelectedNone');
}

function updateSwitchConfirmButtonState() {
  const button = document.getElementById('confirm-switch-btn');
  if (!button || button.dataset.loading === 'true') return;

  const hasSelectableShifts = getTradeableAssignedShifts().length > 0;
  const hasValidSelection = Boolean(getAssignedShiftByKey(selectedSwitchShiftKey));
  const isEnabled = hasSelectableShifts && hasValidSelection;

  button.disabled = !isEnabled;
  button.setAttribute('aria-disabled', String(!isEnabled));

  if (!hasSelectableShifts) {
    button.textContent = t('switchNoAssigned');
    button.className = 'px-4 py-2 rounded-lg font-semibold transition-colors bg-red-800 text-red-200 cursor-not-allowed';
    return;
  }

  if (!hasValidSelection) {
    button.textContent = t('switchSelectPrompt');
    button.className = 'px-4 py-2 rounded-lg font-semibold transition-colors bg-gray-700 text-gray-300 cursor-not-allowed';
    return;
  }

  button.textContent = t('confirmSwitchBtn');
  button.className = 'px-4 py-2 rounded-lg font-semibold transition-colors bg-emerald-600 hover:bg-emerald-700 text-white';
}

function updateTypeFilterButtons() {
  document.querySelectorAll('.type-filter-btn').forEach((button) => {
    const isActive = button.dataset.typeFilter === typeFilter;
    button.className = `type-filter-btn px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
      isActive
        ? 'bg-sky-600 text-white'
        : 'bg-gray-700 text-gray-200 hover:bg-gray-600'
    }`;
  });
}

function renderCreateShiftList() {
  applyCreateModalLayout();
  syncCreateSelectionsWithAvailableShifts();

  const container = document.getElementById('create-shift-list');
  const shifts = getTradeableAssignedShifts().sort(compareShiftItems);
  const disabledKeys = getOpenOfferKeys();

  if (isAssignedShiftsLoading) {
    container.innerHTML = `<p class="text-sm text-gray-400">${escapeHtml(t('shiftsLoading'))}</p>`;
    updateCreateSelectionSummary();
    updateCreateConfirmButtonState();
    return;
  }

  if (!shifts.length) {
    container.innerHTML = `<p class="text-sm text-gray-400">${escapeHtml(t('createNoAssigned'))}</p>`;
    updateCreateSelectionSummary();
    updateCreateConfirmButtonState();
    return;
  }

  container.innerHTML = shifts.map((shift) => {
    const shiftKey = getOfferKey(shift.fecha, shift.slot);
    const selectedType = selectedCreateSelections.get(shiftKey) || null;
    const isDisabled = disabledKeys.has(shiftKey);
    const giveawayActive = selectedType === 'GIVEAWAY';
    const switchActive = selectedType === 'SWITCH';
    const isSelected = giveawayActive || switchActive;

    return `
      <article class="rounded-lg border-2 p-3 transition-colors ${
        isDisabled
          ? 'border-gray-700 bg-gray-800 opacity-70'
          : isSelected
            ? 'border-sky-500 bg-gray-800'
            : 'border-gray-700 bg-gray-800/50'
      }">
        <div class="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div class="min-w-0">
            <p class="font-medium text-white break-words">${escapeHtml(getShiftDisplayName(shift))}</p>
            <div class="mt-2 flex flex-wrap gap-2">
              <span class="bg-gray-700 text-gray-200 rounded text-xs px-2 py-0.5">${escapeHtml(formatDate(shift.fecha))}</span>
              <span class="bg-gray-700 text-gray-200 rounded text-xs px-2 py-0.5">${escapeHtml(formatSlot(shift.slot))}</span>
              ${isDisabled ? `<span class="bg-gray-700 text-gray-200 rounded text-xs px-2 py-0.5">${escapeHtml(t('alreadyPublished'))}</span>` : ''}
            </div>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <button type="button"
              data-create-toggle="true"
              data-create-shift-key="${escapeHtml(shiftKey)}"
              data-trade-type="GIVEAWAY"
              class="px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                giveawayActive
                  ? 'bg-sky-600 text-white'
                  : 'bg-gray-700 text-gray-300 hover:bg-gray-600'
              } ${isDisabled ? 'cursor-not-allowed opacity-60' : ''}"
              ${isDisabled ? 'disabled' : ''}>
              ${escapeHtml(t('giveawayType'))}
            </button>
            <button type="button"
              data-create-toggle="true"
              data-create-shift-key="${escapeHtml(shiftKey)}"
              data-trade-type="SWITCH"
              class="px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                switchActive
                  ? 'bg-violet-600 text-white'
                  : 'bg-gray-700 text-gray-300 hover:bg-gray-600'
              } ${isDisabled ? 'cursor-not-allowed opacity-60' : ''}"
              ${isDisabled ? 'disabled' : ''}>
              ${escapeHtml(t('switchType'))}
            </button>
          </div>
        </div>
      </article>
    `;
  }).join('');

  updateCreateSelectionSummary();
  updateCreateConfirmButtonState();
}

function renderSwitchShiftList() {
  const container = document.getElementById('switch-shift-list');
  const shifts = getTradeableAssignedShifts().sort(compareShiftItems);

  if (isAssignedShiftsLoading) {
    container.innerHTML = `<p class="text-sm text-gray-500 dark:text-gray-400">${escapeHtml(t('shiftsLoading'))}</p>`;
    updateSwitchSelectionSummary();
    updateSwitchConfirmButtonState();
    return;
  }

  if (!shifts.length) {
    container.innerHTML = `<p class="text-sm text-gray-500 dark:text-gray-400">${escapeHtml(t('switchNoAssigned'))}</p>`;
    updateSwitchSelectionSummary();
    updateSwitchConfirmButtonState();
    return;
  }

  container.innerHTML = shifts.map((shift) => {
    const shiftKey = getOfferKey(shift.fecha, shift.slot);
    const isSelected = shiftKey === selectedSwitchShiftKey;
    const statusClasses = isSelected
      ? 'bg-emerald-600 text-white dark:bg-emerald-500'
      : 'bg-violet-600 text-white dark:bg-violet-500';

    return `
      <button type="button"
        data-switch-shift-key="${escapeHtml(shiftKey)}"
        class="switch-shift-option-btn w-full text-left rounded-xl border px-4 py-3 transition-all ${
          isSelected
            ? 'border-emerald-500 bg-emerald-900/40'
            : 'border-gray-700 bg-gray-800 hover:border-emerald-500 hover:bg-gray-700'
        }">
        <div class="flex items-start justify-between gap-4">
          <div>
            <p class="font-semibold text-gray-900 dark:text-white break-words">${escapeHtml(getShiftDisplayName(shift))}</p>
            <p class="mt-1 text-sm text-gray-600 dark:text-gray-300">${escapeHtml(formatDate(shift.fecha))} · ${escapeHtml(formatSlot(shift.slot))}</p>
          </div>
          <span class="text-xs font-semibold px-2.5 py-1 rounded-full ${statusClasses}">${escapeHtml(isSelected ? t('selected') : t('switchType'))}</span>
        </div>
      </button>
    `;
  }).join('');

  updateSwitchSelectionSummary();
  updateSwitchConfirmButtonState();
}

function renderMyOffers() {
  const container = document.getElementById('my-offers-list');
  const count = document.getElementById('my-offers-count');

  if (isMyOffersLoading) {
    container.innerHTML = `
      <div class="bg-gray-800 rounded-xl shadow-md p-5">
        <p class="text-sm text-gray-500 dark:text-gray-400">${escapeHtml(t('myOffersLoading'))}</p>
      </div>
    `;
    count.textContent = '...';
    return;
  }

  const visibleOffers = myOffers
    .filter((offer) => DISPLAYABLE_MY_STATUSES.has(offer.status))
    .sort(compareOffersByCreatedAtDesc)
    .slice(0, 20);

  count.textContent = String(visibleOffers.length);

  if (!visibleOffers.length) {
    container.innerHTML = `
      <div class="bg-gray-800 rounded-xl shadow-md p-5">
        <p class="text-sm text-gray-500 dark:text-gray-400">${escapeHtml(t('myOffersEmpty'))}</p>
      </div>
    `;
    return;
  }

  container.innerHTML = visibleOffers.map((offer) => `
    <article class="bg-gray-800 rounded-xl shadow-md p-5 space-y-4">
      <div class="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div class="space-y-2">
          <h4 class="text-lg font-bold text-gray-900 dark:text-white">${escapeHtml(offer.offerTourName || t('noTourName'))}</h4>
          <div class="flex flex-wrap gap-2 text-xs sm:text-sm">
            <span class="px-2.5 py-1 rounded-full bg-gray-700 text-gray-200">${escapeHtml(formatDate(offer.offerShiftDate))}</span>
            <span class="px-2.5 py-1 rounded-full bg-gray-700 text-gray-200">${escapeHtml(formatSlot(offer.offerShiftSlot))}</span>
            <span class="px-2.5 py-1 rounded-full ${getTypeBadgeClasses(offer.type)}">${escapeHtml(getTradeTypeLabel(offer.type))}</span>
            <span class="px-2.5 py-1 rounded-full ${getStatusBadgeClasses(offer.status)}">${escapeHtml(getTradeStatusLabel(offer.status))}</span>
          </div>
        </div>
        ${offer.status === 'OPEN' && !isManagerReadOnlyView ? `
          <button
            type="button"
            data-action="cancel-offer"
            data-offer-id="${escapeHtml(offer.id)}"
            class="self-start px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold text-sm transition-colors">
            ${escapeHtml(t('cancelBtn'))}
          </button>
        ` : ''}
      </div>

      <div class="grid gap-3 sm:grid-cols-2 text-sm text-gray-600 dark:text-gray-300">
        <p><span class="font-semibold text-gray-900 dark:text-white">${escapeHtml(t('statusLabel'))}:</span> ${escapeHtml(getTradeStatusLabel(offer.status))}</p>
        <p><span class="font-semibold text-gray-900 dark:text-white">${escapeHtml(t('createdLabel'))}:</span> ${escapeHtml(formatDateTime(offer.createdAt))}</p>
        ${offer.status === 'COMPLETED' && offer.claimGuideName ? `
          <p class="sm:col-span-2"><span class="font-semibold text-gray-900 dark:text-white">${escapeHtml(t('claimedByLabel'))}:</span> ${escapeHtml(offer.claimGuideName)}</p>
        ` : ''}
      </div>
    </article>
  `).join('');
}

function renderMarketplace() {
  const container = document.getElementById('marketplace-list');
  const summary = document.getElementById('market-summary');

  if (isMarketplaceLoading) {
    container.innerHTML = `
      <div class="bg-gray-800 rounded-xl shadow-md p-5">
        <p class="text-sm text-gray-500 dark:text-gray-400">${escapeHtml(t('marketplaceLoading'))}</p>
      </div>
    `;
    summary.textContent = t('marketplaceLoading');
    return;
  }

  const visibleOffers = getVisibleMarketplaceOffers();
  summary.textContent = t('marketSummary').replace('{count}', String(visibleOffers.length));

  if (!marketplaceOffers.length) {
    container.innerHTML = `
      <div class="bg-gray-800 rounded-xl shadow-md p-5">
        <p class="text-sm text-gray-500 dark:text-gray-400">${escapeHtml(t('marketplaceEmpty'))}</p>
      </div>
    `;
    return;
  }

  if (!visibleOffers.length) {
    container.innerHTML = `
      <div class="bg-gray-800 rounded-xl shadow-md p-5">
        <p class="text-sm text-gray-500 dark:text-gray-400">${escapeHtml(t('filteredEmpty'))}</p>
      </div>
    `;
    return;
  }

  container.innerHTML = visibleOffers.map((offer) => `
    <article class="bg-gray-800 rounded-xl shadow-md p-5 space-y-4">
      <div class="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
        <div class="space-y-2">
          <h4 class="text-lg font-bold text-gray-900 dark:text-white">${escapeHtml(offer.offerTourName || t('noTourName'))}</h4>
          <div class="flex flex-wrap gap-2 text-xs sm:text-sm">
            <span class="px-2.5 py-1 rounded-full bg-gray-700 text-gray-200">${escapeHtml(formatDate(offer.offerShiftDate))}</span>
            <span class="px-2.5 py-1 rounded-full bg-gray-700 text-gray-200">${escapeHtml(formatSlot(offer.offerShiftSlot))}</span>
            <span class="px-2.5 py-1 rounded-full ${getTypeBadgeClasses(offer.type)}">${escapeHtml(getTradeTypeLabel(offer.type))}</span>
            <span class="px-2.5 py-1 rounded-full ${getStatusBadgeClasses(offer.status)}">${escapeHtml(getTradeStatusLabel(offer.status))}</span>
          </div>
        </div>

        ${!isManagerReadOnlyView ? `
          <button
            type="button"
            data-action="${offer.type === 'SWITCH' ? 'open-switch' : 'open-claim'}"
            data-offer-id="${escapeHtml(offer.id)}"
            class="self-start px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm transition-colors">
            ${escapeHtml(offer.type === 'SWITCH' ? t('switchBtn') : t('claimBtn'))}
          </button>
        ` : ''}
      </div>

      <div class="grid gap-3 sm:grid-cols-2 text-sm text-gray-600 dark:text-gray-300">
        <p><span class="font-semibold text-gray-900 dark:text-white">${escapeHtml(t('guideLabel'))}:</span> ${escapeHtml(offer.offerGuideName || t('noGuideName'))}</p>
        <p><span class="font-semibold text-gray-900 dark:text-white">${escapeHtml(t('remainingLabel'))}:</span> ${escapeHtml(formatRemainingTime(offer.expiresAt))}</p>
      </div>
    </article>
  `).join('');
}

function updateUILanguage() {
  document.documentElement.lang = lang;
  document.title = `${t('pageTitle')} - ${document.querySelector('meta[name="app-brand-name"]')?.content || 'Tour operations'}`;

  document.getElementById('page-title').textContent = guideName
    ? `${t('pageTitle')} - ${guideName}`
    : t('pageTitle');
  document.getElementById('hero-title').textContent = t('heroTitle');
  document.getElementById('hero-description').textContent = t('heroDescription');
  document.getElementById('read-only-note').textContent = t('readOnlyNote');
  document.getElementById('publish-offer-label').textContent = t('publishOffer');
  document.getElementById('my-offers-title').textContent = t('myOffersTitle');
  document.getElementById('my-offers-subtitle').textContent = t('myOffersSubtitle');
  document.getElementById('marketplace-title').textContent = t('marketplaceTitle');
  document.getElementById('marketplace-subtitle').textContent = t('marketplaceSubtitle');
  document.getElementById('market-filters-title').textContent = t('filtersTitle');
  document.getElementById('range-filter-label').textContent = t('rangeLabel');
  document.getElementById('mobile-menu-title').textContent = t('menu');
  document.getElementById('logout-btn').textContent = t('logout');
  document.getElementById('mobile-logout-label').textContent = t('logout');

  document.getElementById('create-modal-title').textContent = t('createModalTitle');
  document.getElementById('create-modal-description').textContent = t('createModalDescription');
  document.getElementById('create-type-label').textContent = t('createTypeLabel');
  document.getElementById('create-shift-label').textContent = t('createShiftLabel');
  document.getElementById('cancel-create-btn').textContent = t('cancelBtn');

  document.getElementById('claim-modal-title').textContent = t('claimModalTitle');
  document.getElementById('claim-modal-message').textContent = t('claimModalMessage');
  document.getElementById('cancel-claim-btn').textContent = t('cancelBtn');
  document.getElementById('confirm-claim-btn').textContent = t('confirmClaimBtn');

  document.getElementById('switch-modal-title').textContent = t('switchModalTitle');
  document.getElementById('switch-modal-description').textContent = t('switchModalDescription');
  document.getElementById('switch-shift-label').textContent = t('switchShiftLabel');
  document.getElementById('cancel-switch-btn').textContent = t('cancelBtn');
  document.getElementById('confirm-switch-btn').textContent = t('confirmSwitchBtn');

  const rangeFilter = document.getElementById('range-filter');
  rangeFilter.options[0].text = t('next30');
  rangeFilter.options[1].text = t('next60');
  rangeFilter.options[2].text = t('next90');
  rangeFilter.value = String(rangeFilterDays);

  document.querySelector('[data-type-filter="ALL"]').textContent = t('allTypes');
  document.querySelector('[data-type-filter="GIVEAWAY"]').textContent = t('giveawayOnly');
  document.querySelector('[data-type-filter="SWITCH"]').textContent = t('switchOnly');

  document.querySelector('[data-trade-type="GIVEAWAY"]').textContent = t('giveawayType');
  document.querySelector('[data-trade-type="SWITCH"]').textContent = t('switchType');

  const langToggle = document.getElementById('lang-toggle');
  langToggle.textContent = lang === 'es' ? 'EN' : 'ES';

  const publishButton = document.getElementById('open-create-modal-btn');
  publishButton.disabled = isManagerReadOnlyView;
  publishButton.classList.toggle('opacity-60', isManagerReadOnlyView);
  publishButton.classList.toggle('cursor-not-allowed', isManagerReadOnlyView);
  document.getElementById('read-only-note').classList.toggle('hidden', !isManagerReadOnlyView);

  findLinksByPath('/guide.html').forEach((link) => {
    updateLinkLabel(link, t('calendar'));
    link.href = buildPageUrl('/guide.html');
  });

  findLinksByPath('/tour-details.html').forEach((link) => {
    updateLinkLabel(link, t('assignments'));
    link.href = buildPageUrl('/tour-details.html');
  });

  findLinksByPath('/my-invoices.html').forEach((link) => {
    updateLinkLabel(link, t('invoices'));
    link.href = buildPageUrl('/my-invoices.html');
  });

  document.querySelectorAll('[data-guide-trades-link]').forEach((link) => {
    updateLinkLabel(link, t('tradesNav'));
    link.href = buildPageUrl('/guide-trades.html');
  });

  if (selectedClaimOfferId) {
    const claimOffer = getOfferById(selectedClaimOfferId);
    if (claimOffer) {
      document.getElementById('claim-offer-summary').innerHTML = renderOfferSummary(claimOffer);
    }
  }

  if (selectedSwitchOfferId) {
    const switchOffer = getOfferById(selectedSwitchOfferId);
    if (switchOffer) {
      document.getElementById('switch-offer-summary').innerHTML = renderOfferSummary(switchOffer);
    }
  }

  updateImpersonationBanner();
  applyCreateModalLayout();
  updateTypeFilterButtons();
  renderMyOffers();
  renderMarketplace();
  renderCreateShiftList();
  renderSwitchShiftList();
}

function initLanguageToggle() {
  const langToggle = document.getElementById('lang-toggle');

  langToggle.addEventListener('click', () => {
    lang = lang === 'es' ? 'en' : 'es';
    localStorage.setItem('lang', lang);
    updateUILanguage();
    window.dispatchEvent(new CustomEvent('languagechange', { detail: { lang } }));
  });
}

function subscribeToTradeData() {
  if (myOffersUnsubscribe) myOffersUnsubscribe();
  if (marketplaceUnsubscribe) marketplaceUnsubscribe();
  if (assignedShiftsUnsubscribe) assignedShiftsUnsubscribe();

  isMyOffersLoading = true;
  isMarketplaceLoading = true;
  isAssignedShiftsLoading = true;
  renderMyOffers();
  renderMarketplace();
  renderCreateShiftList();
  renderSwitchShiftList();

  const myOffersQuery = query(
    collection(db, 'trade_offers'),
    where('offerGuideId', '==', currentGuideId)
  );

  myOffersUnsubscribe = onSnapshot(myOffersQuery, (snapshot) => {
    myOffers = snapshot.docs
      .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }))
      .filter((offer) => DISPLAYABLE_MY_STATUSES.has(offer.status));
    isMyOffersLoading = false;
    renderMyOffers();
    renderCreateShiftList();
  }, (error) => {
    console.error('Error loading my trade offers:', error);
    isMyOffersLoading = false;
    myOffers = [];
    renderMyOffers();
    showToast(`${t('loadError')}: ${getActionErrorMessage(error)}`, 'error');
  });

  const marketplaceQuery = query(
    collection(db, 'trade_offers'),
    where('status', '==', 'OPEN')
  );

  marketplaceUnsubscribe = onSnapshot(marketplaceQuery, (snapshot) => {
    marketplaceOffers = snapshot.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }));
    isMarketplaceLoading = false;
    renderMarketplace();
  }, (error) => {
    console.error('Error loading marketplace offers:', error);
    isMarketplaceLoading = false;
    marketplaceOffers = [];
    renderMarketplace();
    showToast(`${t('loadError')}: ${getActionErrorMessage(error)}`, 'error');
  });

  const assignedShiftsQuery = query(
    collection(db, 'guides', currentGuideId, 'shifts'),
    where('estado', '==', 'ASIGNADO')
  );

  assignedShiftsUnsubscribe = onSnapshot(assignedShiftsQuery, (snapshot) => {
    assignedShifts = snapshot.docs
      .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }))
      .filter((shift) => typeof shift.fecha === 'string' && shift.fecha >= getTodayString())
      .sort(compareShiftItems);
    isAssignedShiftsLoading = false;
    renderCreateShiftList();
    renderSwitchShiftList();
    enrichAssignedShiftsTourNames();
  }, (error) => {
    console.error('Error loading assigned shifts:', error);
    isAssignedShiftsLoading = false;
    assignedShifts = [];
    renderCreateShiftList();
    renderSwitchShiftList();
    showToast(`${t('loadError')}: ${getActionErrorMessage(error)}`, 'error');
  });
}

function openModal(modalId) {
  document.getElementById(modalId).classList.remove('hidden');
}

function closeModal(modalId) {
  document.getElementById(modalId).classList.add('hidden');
}

function resetCreateModalState() {
  selectedCreateSelections = new Map();
  renderCreateShiftList();
}

function resetClaimModalState() {
  selectedClaimOfferId = null;
  document.getElementById('claim-offer-summary').innerHTML = '';
}

function resetSwitchModalState() {
  selectedSwitchOfferId = null;
  selectedSwitchShiftKey = '';
  document.getElementById('switch-offer-summary').innerHTML = '';
  renderSwitchShiftList();
}

function openCreateModal() {
  if (isManagerReadOnlyView) {
    showToast(t('readOnlyAction'), 'info');
    return;
  }

  resetCreateModalState();
  applyCreateModalLayout();
  openModal('create-offer-modal');
}

function openClaimModal(offerId) {
  const offer = getOfferById(offerId);
  if (!offer) return;

  selectedClaimOfferId = offerId;
  document.getElementById('claim-offer-summary').innerHTML = renderOfferSummary(offer);
  openModal('claim-modal');
}

function openSwitchModal(offerId) {
  const offer = getOfferById(offerId);
  if (!offer) return;

  selectedSwitchOfferId = offerId;
  selectedSwitchShiftKey = '';
  document.getElementById('switch-offer-summary').innerHTML = renderOfferSummary(offer);
  renderSwitchShiftList();
  openModal('switch-modal');
}

async function handleCreateOffer() {
  const selectedEntries = getSelectedCreateEntries();

  if (!selectedEntries.length) {
    showToast(t('createButtonNone'), 'error');
    return;
  }

  const confirmButton = document.getElementById('confirm-create-btn');
  confirmButton.dataset.loading = 'true';
  confirmButton.disabled = true;
  updateCreateConfirmButtonState();

  let publishedCount = 0;

  try {
    for (const entry of selectedEntries) {
      await createTradeOfferCallable({
        type: entry.type,
        shiftDate: entry.shift.fecha,
        shiftSlot: entry.shift.slot,
        tourName: entry.shift.tourName || entry.shift.resolvedTourName || undefined
      });
      selectedCreateSelections.delete(entry.shiftKey);
      publishedCount += 1;
    }

    closeModal('create-offer-modal');
    resetCreateModalState();
    showToast(
      publishedCount === 1
        ? t('publishSuccess')
        : t('publishManySuccess').replace('{count}', publishedCount),
      'success'
    );
  } catch (error) {
    console.error('Error creating trade offer:', error);
    renderCreateShiftList();
    showToast(getActionErrorMessage(error), 'error');
  } finally {
    confirmButton.dataset.loading = 'false';
    updateCreateConfirmButtonState();
  }
}

async function handleCancelOffer(offerId, button) {
  if (isManagerReadOnlyView) {
    showToast(t('readOnlyAction'), 'info');
    return;
  }

  const originalText = button.textContent;
  button.disabled = true;
  button.textContent = t('canceling');

  try {
    await cancelTradeOfferCallable({ offerId });
    showToast(t('cancelSuccess'), 'warning');
  } catch (error) {
    console.error('Error cancelling trade offer:', error);
    showToast(getActionErrorMessage(error), 'error');
  } finally {
    button.disabled = false;
    button.textContent = originalText;
  }
}

async function handleClaimGiveaway() {
  if (!selectedClaimOfferId) return;

  const offer = getOfferById(selectedClaimOfferId);
  const confirmButton = document.getElementById('confirm-claim-btn');
  const originalText = confirmButton.textContent;
  confirmButton.disabled = true;
  confirmButton.textContent = t('claiming');

  try {
    await claimTradeOfferCallable({ offerId: selectedClaimOfferId });
    closeModal('claim-modal');
    resetClaimModalState();
    showTradeResultOverlay({
      type: 'success',
      title: t('tradeResultSuccessTitle'),
      message: fillTemplate(t('tradeResultGiveawayDetail'), {
        tourName: offer?.offerTourName || t('noTourName')
      })
    });
  } catch (error) {
    console.error('Error claiming giveaway trade:', error);
    showTradeResultOverlay({
      type: 'error',
      title: t('tradeResultErrorTitle'),
      message: getActionErrorMessage(error)
    });
  } finally {
    confirmButton.disabled = false;
    confirmButton.textContent = originalText;
  }
}

async function handleClaimSwitch() {
  if (!selectedSwitchOfferId || !selectedSwitchShiftKey) {
    showToast(t('selectShiftRequired'), 'error');
    return;
  }

  const offer = getOfferById(selectedSwitchOfferId);
  const selectedShift = getAssignedShiftByKey(selectedSwitchShiftKey);
  if (!selectedShift) {
    showToast(t('selectShiftRequired'), 'error');
    return;
  }

  const confirmButton = document.getElementById('confirm-switch-btn');
  const originalText = confirmButton.textContent;
  confirmButton.dataset.loading = 'true';
  confirmButton.disabled = true;
  confirmButton.textContent = t('processing');

  try {
    await claimTradeOfferCallable({
      offerId: selectedSwitchOfferId,
      claimShiftDate: selectedShift.fecha,
      claimShiftSlot: selectedShift.slot
    });
    closeModal('switch-modal');
    resetSwitchModalState();
    showTradeResultOverlay({
      type: 'success',
      title: t('tradeResultSuccessTitle'),
      message: fillTemplate(t('tradeResultSwitchDetail'), {
        claimedTour: offer?.offerTourName || t('noTourName'),
        offeredTour: getShiftDisplayName(selectedShift)
      })
    });
  } catch (error) {
    console.error('Error claiming switch trade:', error);
    showTradeResultOverlay({
      type: 'error',
      title: t('tradeResultErrorTitle'),
      message: getActionErrorMessage(error)
    });
  } finally {
    confirmButton.dataset.loading = 'false';
    confirmButton.disabled = false;
    confirmButton.textContent = originalText;
    updateSwitchConfirmButtonState();
  }
}

function initEventHandlers() {
  document.getElementById('logout-btn').addEventListener('click', async () => {
    try {
      await signOut(auth);
      window.location.href = '/login.html';
    } catch (error) {
      console.error('Error signing out:', error);
    }
  });

  document.getElementById('open-create-modal-btn').addEventListener('click', openCreateModal);
  document.getElementById('close-create-modal').addEventListener('click', () => closeModal('create-offer-modal'));
  document.getElementById('cancel-create-btn').addEventListener('click', () => closeModal('create-offer-modal'));
  document.getElementById('confirm-create-btn').addEventListener('click', handleCreateOffer);

  document.getElementById('close-claim-modal').addEventListener('click', () => {
    closeModal('claim-modal');
    resetClaimModalState();
  });
  document.getElementById('cancel-claim-btn').addEventListener('click', () => {
    closeModal('claim-modal');
    resetClaimModalState();
  });
  document.getElementById('confirm-claim-btn').addEventListener('click', handleClaimGiveaway);

  document.getElementById('close-switch-modal').addEventListener('click', () => {
    closeModal('switch-modal');
    resetSwitchModalState();
  });
  document.getElementById('cancel-switch-btn').addEventListener('click', () => {
    closeModal('switch-modal');
    resetSwitchModalState();
  });
  document.getElementById('confirm-switch-btn').addEventListener('click', handleClaimSwitch);

  document.querySelectorAll('.type-filter-btn').forEach((button) => {
    button.addEventListener('click', () => {
      typeFilter = button.dataset.typeFilter;
      updateTypeFilterButtons();
      renderMarketplace();
    });
  });

  document.getElementById('range-filter').addEventListener('change', (event) => {
    rangeFilterDays = Number(event.target.value);
    renderMarketplace();
  });

  document.getElementById('my-offers-list').addEventListener('click', (event) => {
    const button = event.target.closest('[data-action="cancel-offer"]');
    if (!button) return;
    handleCancelOffer(button.dataset.offerId, button);
  });

  document.getElementById('marketplace-list').addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]');
    if (!button) return;

    if (button.dataset.action === 'open-claim') {
      openClaimModal(button.dataset.offerId);
      return;
    }

    if (button.dataset.action === 'open-switch') {
      openSwitchModal(button.dataset.offerId);
    }
  });

  document.getElementById('create-shift-list').addEventListener('click', (event) => {
    const button = event.target.closest('[data-create-toggle]');
    if (!button || button.disabled) return;

    const shiftKey = button.dataset.createShiftKey;
    const selectedType = button.dataset.tradeType;

    if (!shiftKey || !selectedType) return;

    if (selectedCreateSelections.get(shiftKey) === selectedType) {
      selectedCreateSelections.delete(shiftKey);
    } else {
      selectedCreateSelections.set(shiftKey, selectedType);
    }

    renderCreateShiftList();
  });

  document.getElementById('switch-shift-list').addEventListener('click', (event) => {
    const button = event.target.closest('[data-switch-shift-key]');
    if (!button) return;

    selectedSwitchShiftKey = button.dataset.switchShiftKey;
    renderSwitchShiftList();
  });

  ['create-offer-modal', 'claim-modal', 'switch-modal'].forEach((modalId) => {
    document.getElementById(modalId).addEventListener('click', (event) => {
      if (event.target.id !== modalId) return;

      closeModal(modalId);
      if (modalId === 'claim-modal') resetClaimModalState();
      if (modalId === 'switch-modal') resetSwitchModalState();
    });
  });
}

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    window.location.href = '/login.html';
    return;
  }

  currentUser = user;

  try {
    const token = await user.getIdTokenResult(true);

    if (IMPERSONATE_ID && token.claims.role === 'manager') {
      currentGuideId = IMPERSONATE_ID;
      isManagerReadOnlyView = true;
    } else {
      currentGuideId = token.claims.guideId;
      if (!currentGuideId) {
        alert(t('noGuideAccess'));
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

    guideName = guideDoc.data().nombre || '';
    currentGuideEmail = guideDoc.data().email || '';

    if (isManagerReadOnlyView) {
      showImpersonationBanner();
    }

    updateUILanguage();
    subscribeToTradeData();
  } catch (error) {
    console.error('Error bootstrapping trade marketplace:', error);
    showToast(getActionErrorMessage(error), 'error');
  }
});

initLanguageToggle();
initEventHandlers();
updateUILanguage();

window.addEventListener('beforeunload', () => {
  if (myOffersUnsubscribe) myOffersUnsubscribe();
  if (marketplaceUnsubscribe) marketplaceUnsubscribe();
  if (assignedShiftsUnsubscribe) assignedShiftsUnsubscribe();
});

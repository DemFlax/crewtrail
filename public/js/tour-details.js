import { auth, db } from './firebase-config.js';
import { onAuthStateChanged } from 'firebase/auth';
import { collection, addDoc, serverTimestamp, getDocs, query, where, doc, getDoc } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { withRetry } from './retry-utils.js';

const functionsInstance = getFunctions(undefined, 'us-central1');
const validateTourFn = httpsCallable(functionsInstance, 'proxyValidateTour');
const getAssignedToursFn = httpsCallable(functionsInstance, 'proxyGetAssignedToursForGuide');
const getEventDetailsFn = httpsCallable(functionsInstance, 'proxyGetEventDetails');
const uploadSingleVendorTicketFn = httpsCallable(functionsInstance, 'proxyUploadSingleVendorTicket');
const checkTicketHashesFn = httpsCallable(functionsInstance, 'proxyCheckTicketHashes');
const writeVendorCostsToSheetFn = httpsCallable(functionsInstance, 'proxyWriteVendorCostsToSheet');
const appendVendorCostsFn = httpsCallable(functionsInstance, 'appendVendorCosts');

// ============================================
// I18N TRANSLATIONS
// ============================================

const i18n = {
  es: {
    backBtn: 'Volver',
    logoutBtn: 'Salir',
    tourLabel: 'Tour',
    loadingDetails: 'Cargando detalles...',
    errorTitle: 'Error',
    successTitle: 'Éxito',
    retryBtn: 'Reintentar',
    retryingBtn: 'Reintentando...',
    retryingNetwork: 'Sin red, reintentando...',
    guestListTitle: 'Lista de Invitados',
    persons: 'personas',
    person: 'persona',
    notes: 'Notas',
    copyPhone: 'Copiar teléfono',
    phoneCopied: 'Teléfono copiado',
    viewEvent: 'Ver evento',
    vendorCostsTitle: 'Registro de Costes',
    vendorCostsSubtitle: 'Click para registrar tickets',
    numPaxLabel: 'Número de PAX',
    numPaxPlaceholder: 'Ej:',
    totalGuestsLabel: 'Total Invitados',
    vendorsLabel: 'Vendors',
    feedbackLabel: 'Post-Tour Feedback (opcional)',
    feedbackPlaceholder: 'Comentarios sobre el tour, incidencias...',
    saveCostsBtn: 'Guardar Costes',
    processingBtn: 'Procesando...',
    compressingBtn: 'Comprimiendo imágenes...',
    checkingDuplicatesBtn: 'Validando duplicados...',
    uploadingBtn: 'Subiendo a Drive',
    uploadingVendorBtn: 'Subiendo',
    savingBtn: 'Guardando...',
    writingSheetBtn: 'Registrando en Sheet...',
    amountLabel: 'Importe (€)',
    amountPlaceholder: '0.00',
    photoLabel: 'Foto Ticket',
    complete: '✓ Completo',
    incomplete: '⚠ Incompleto',
    costsSaved: '✅ Costes guardados correctamente',
    errorSavingCosts: 'Error al guardar costes',
    errorLogout: 'Error al cerrar sesión',
    slotUnknown: '⚠️ Horario no estándar detectado. Verifica con el manager.',
    emptyStateTitle: 'Sin información de guests',
    emptyStateMessage: 'No hay detalles de reservas para este tour.',
    errorSessionExpired: 'Sesión expirada',
    errorSessionExpiredMsg: 'Tu sesión ha expirado. Redirigiendo...',
    errorNotFound: 'Tour no encontrado',
    errorNotFoundMsg: 'El evento no existe o fue eliminado.',
    errorTimeout: 'Conexión lenta',
    errorTimeoutMsg: 'La conexión está tardando más de lo normal.',
    errorLoadingDetails: 'Error al cargar detalles',
    errorLoadingDetailsMsg: 'No pudimos conectar. Intenta de nuevo.',
    errorNoAssignments: 'Sin asignaciones',
    errorNoAssignmentsMsg: 'No tienes tours asignados en los últimos 35 días / mes actual',
    errorConnection: 'Error de conexión',
    errorConnectionMsg: 'No se pudo cargar la lista de tours',
    errorPaxRequired: 'El número de PAX es obligatorio (1-99)',
    errorPhotoRequired: 'falta foto del ticket',
    errorMinVendors: 'Debes registrar al menos un vendor con importe y foto',
    errorDuplicateFile: 'Ya existe un ticket con ese nombre. Renombra el archivo.',
    errorTourClosed: 'Este tour ya tiene costes registrados. Si necesitas corregir, contacta con el manager.',
    errorDuplicateTicketImage: 'Se detectaron tickets duplicados recientes. Revisa las imágenes antes de guardar.',
    errorSubmissionBlocked: 'Este envío fue bloqueado para evitar duplicados. Revisa los tickets o contacta con el manager.',
    infoAllVendorsAlreadyRegistered: 'Todos los vendors seleccionados ya estaban registrados. No hay nuevos vendors para guardar.',
    infoSomeVendorsAlreadyRegistered: 'Algunos vendors seleccionados ya estaban registrados y se omitirán en este envío.',
    calendarLink: 'Calendario',
    invoices: 'Facturas',
    assignmentsLink: 'Asignaciones',
    errorTimeRestriction: 'Solo puedes registrar costes 2.5 horas después del tour. Quedan',
    hoursLabel: 'h.',
    pastToursLabel: 'Tours pasados',
    upcomingToursLabel: 'Próximos tours',
    selectPastTour: 'Selecciona un tour pasado',
    selectUpcomingTour: 'Selecciona un tour próximo',
    errorCompressing: 'Error comprimiendo imagen',
    errorLoadingImage: 'Error cargando imagen',
    errorReadingFile: 'Error leyendo archivo',
    errorUploadingVendor: 'Error subiendo',
    copiedAlert: 'Copiado:',
    inactiveGuide: 'Guía inactivo o no existe',
    noGuideId: 'No hay ID de guía disponible',
    duplicateFileToast: 'Archivo duplicado'
  },
  en: {
    backBtn: 'Back',
    logoutBtn: 'Logout',
    tourLabel: 'Tour',
    loadingDetails: 'Loading details...',
    errorTitle: 'Error',
    successTitle: 'Success',
    retryBtn: 'Retry',
    retryingBtn: 'Retrying...',
    retryingNetwork: 'No network, retrying...',
    guestListTitle: 'Guest List',
    persons: 'persons',
    person: 'person',
    notes: 'Notes',
    copyPhone: 'Copy phone',
    phoneCopied: 'Phone copied',
    viewEvent: 'View event',
    vendorCostsTitle: 'Cost Registration',
    vendorCostsSubtitle: 'Click to register tickets',
    numPaxLabel: 'Number of PAX',
    numPaxPlaceholder: 'Ex:',
    totalGuestsLabel: 'Total Guests',
    vendorsLabel: 'Vendors',
    feedbackLabel: 'Post-Tour Feedback (optional)',
    feedbackPlaceholder: 'Comments about the tour, incidents...',
    saveCostsBtn: 'Save Costs',
    processingBtn: 'Processing...',
    compressingBtn: 'Compressing images...',
    checkingDuplicatesBtn: 'Checking duplicates...',
    uploadingBtn: 'Uploading to Drive',
    uploadingVendorBtn: 'Uploading',
    savingBtn: 'Saving...',
    writingSheetBtn: 'Writing to Sheet...',
    amountLabel: 'Amount (€)',
    amountPlaceholder: '0.00',
    photoLabel: 'Ticket Photo',
    complete: '✓ Complete',
    incomplete: '⚠ Incomplete',
    costsSaved: '✅ Costs saved successfully',
    errorSavingCosts: 'Error saving costs',
    errorLogout: 'Error logging out',
    slotUnknown: '⚠️ Non-standard schedule detected. Verify with manager.',
    emptyStateTitle: 'No guest information',
    emptyStateMessage: 'No booking details available for this tour.',
    errorSessionExpired: 'Session expired',
    errorSessionExpiredMsg: 'Your session has expired. Redirecting...',
    errorNotFound: 'Tour not found',
    errorNotFoundMsg: 'The event does not exist or was deleted.',
    errorTimeout: 'Slow connection',
    errorTimeoutMsg: 'Connection is taking longer than normal.',
    errorLoadingDetails: 'Error loading details',
    errorLoadingDetailsMsg: 'Could not connect. Try again.',
    errorNoAssignments: 'No assignments',
    errorNoAssignmentsMsg: 'You have no tours assigned in the last 35 days / current month',
    errorConnection: 'Connection error',
    errorConnectionMsg: 'Could not load tour list',
    errorPaxRequired: 'Number of PAX is required (1-99)',
    errorPhotoRequired: 'ticket photo missing',
    errorMinVendors: 'You must register at least one vendor with amount and photo',
    errorDuplicateFile: 'A ticket with that name already exists. Rename the file.',
    errorTourClosed: 'This tour already has submitted costs. If you need a correction, contact the manager.',
    errorDuplicateTicketImage: 'Recent duplicate ticket images were detected. Please review images before saving.',
    errorSubmissionBlocked: 'This submission was blocked to prevent duplicates. Review tickets or contact the manager.',
    infoAllVendorsAlreadyRegistered: 'All selected vendors were already registered. There are no new vendors to save.',
    infoSomeVendorsAlreadyRegistered: 'Some selected vendors were already registered and will be skipped in this submission.',
    calendarLink: 'Calendar',
    invoices: 'Invoices',
    assignmentsLink: 'Assignments',
    errorTimeRestriction: 'You can only register costs 2.5 hours after the tour.',
    hoursLabel: 'h left.',
    pastToursLabel: 'Past tours',
    upcomingToursLabel: 'Upcoming tours',
    selectPastTour: 'Select a past tour',
    selectUpcomingTour: 'Select an upcoming tour',
    errorCompressing: 'Error compressing image',
    errorLoadingImage: 'Error loading image',
    errorReadingFile: 'Error reading file',
    errorUploadingVendor: 'Error uploading',
    copiedAlert: 'Copied:',
    inactiveGuide: 'Inactive guide or guide not found',
    noGuideId: 'No guide ID available',
    duplicateFileToast: 'Duplicate file'
  }
};

let lang = (localStorage.getItem('lang') === 'es' ? 'es' : 'en');
function t(key) { return i18n[lang][key] || key; }

// Auto dark mode
if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
  document.documentElement.classList.add('dark');
}

window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
  if (e.matches) {
    document.documentElement.classList.add('dark');
  } else {
    document.documentElement.classList.remove('dark');
  }
});

let eventData = null;
let currentUser = null;
let userRole = null;
let guideId = null;
let guideName = '';
let vendorsList = [];
let allTours = [];
let currentTourIndex = 0;
let tourSelectorsInitialized = false;
const eventDetailsCache = new Map();
let vendorsLoaded = false;
let vendorsLoadingPromise = null;
const AGENT_LOG_URL = 'http://127.0.0.1:7242/ingest/de4abdf9-1c15-4fba-af98-ef3d04ac0923';

const SLOT_TIMES = {
  MAÑANA: '12:00',
  T1: '17:15',
  T2: '18:15',
  T3: '19:15'
};

function formatDateYMD(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function sendAgentLog(payload) {
  if (window.__ENABLE_AGENT_LOG !== true) return;
  try {
    fetch(AGENT_LOG_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).catch(() => {});
  } catch (e) {}
}

// VENDOR COSTS STATE
let vendorCards = {};
let uploadedFileNames = new Set();
let currentOpenCard = null;

function normalizeSlot(slotOrTime) {
  if (!slotOrTime) return null;
  const raw = String(slotOrTime).trim();
  const upper = raw.toUpperCase();
  if (SLOT_TIMES[upper]) return upper;
  const match = Object.entries(SLOT_TIMES).find(([, time]) => time === raw);
  return match ? match[0] : raw;
}

function resolveStartTime(slotOrTime) {
  if (!slotOrTime) return '';
  const raw = String(slotOrTime).trim();
  if (raw.includes(':')) return raw;
  const slot = normalizeSlot(raw);
  return SLOT_TIMES[slot] || raw;
}

function extractPaxFromSummary(summary) {
  if (!summary) return null;
  const matches = String(summary).match(/\[(\d+)\]/g);
  if (!matches || matches.length === 0) return null;
  let maxPax = 0;
  matches.forEach((match) => {
    const value = parseInt(match.replace(/\[|\]/g, ''), 10);
    if (!Number.isNaN(value) && value > maxPax) {
      maxPax = value;
    }
  });
  return maxPax > 0 ? maxPax : null;
}

function applyPaxToTitle(title, pax) {
  if (!title || !pax || pax <= 0) return title;
  if (/\[\d+\]/.test(title)) {
    return title.replace(/\[\d+\]/g, `[${pax}]`);
  }
  return `${title} [${pax}]`;
}

function getTourDateTime(tour) {
  if (!tour || !tour.fecha) return null;
  const timeCandidate = resolveStartTime(tour.startTime || tour.slot || '');
  const safeTime = timeCandidate && timeCandidate.includes(':') ? timeCandidate : '12:00';
  return new Date(`${tour.fecha}T${safeTime}:00`);
}

function isNotFoundError(error) {
  const message = (error && error.message) ? String(error.message).toLowerCase() : '';
  return error?.code === 'NOT_FOUND' || message.includes('not found');
}

async function validateTourByDateSlot(fecha, slot) {
  const result = await validateTourFn({ fecha, slot });
  const data = result.data || {};
  if (data.error) {
    const error = new Error(data.message || 'Error');
    error.code = data.code;
    throw error;
  }
  return data;
}

async function tryRecoverEventForTour(tour) {
  const slot = normalizeSlot(tour.slot || tour.startTime);
  if (!tour.fecha || !slot) return false;

  try {
    const result = await validateTourByDateSlot(tour.fecha, slot);
    if (result && result.exists && result.eventId) {
      tour.eventId = result.eventId;
      if (!tour.tourName && result.summary) tour.tourName = result.summary;
      if ((!tour.startTime || tour.startTime === 'N/A') && result.startTime) {
        tour.startTime = result.startTime;
      }
      if (!tour.slot && result.startTime) {
        tour.slot = normalizeSlot(result.startTime);
      }
      return true;
    }
  } catch (error) {
    console.warn('validateTour recovery failed', error);
  }

  return false;
}

async function init() {
  onAuthStateChanged(auth, async (user) => {
    if (!user) {
      window.location.href = '/login.html';
      return;
    }
    currentUser = user;

    const token = await user.getIdTokenResult();
    userRole = token.claims.role;

    // ✅ DETECTAR IMPERSONACIÓN
    const urlParams = new URLSearchParams(window.location.search);
    const impersonateGuideId = urlParams.get('impersonate');

    if (impersonateGuideId && token.claims.role === 'manager') {
      guideId = impersonateGuideId;
      console.log('✅ Impersonando guía:', guideId);
    } else {
      guideId = token.claims.guideId;
    }

    if (!guideId) {
      showError(t('errorTitle'), t('noGuideId'), false);
      return;
    }

    // Verificar guía activo
    const guideDoc = await getDoc(doc(db, 'guides', guideId));
    if (!guideDoc.exists() || guideDoc.data().estado !== 'activo') {
      showError(t('errorTitle'), t('inactiveGuide'), false);
      return;
    }

    guideName = guideDoc.data().nombre || '';

    updateUILanguage();
    initLanguageToggle();

    await loadAllTours();

    const prevBtn = document.getElementById('prevTourBtn');
    if (prevBtn) prevBtn.addEventListener('click', () => navigateTour(-1));
    const nextBtn = document.getElementById('nextTourBtn');
    if (nextBtn) nextBtn.addEventListener('click', () => navigateTour(1));
    const backBtn = document.getElementById('backButton');
    if (backBtn) backBtn.addEventListener('click', goBack);
    const logoutBtn = document.getElementById('logout-btn');
    if (logoutBtn) logoutBtn.addEventListener('click', handleLogout);
  });
}

function updateUILanguage() {
  const pageTitle = document.getElementById('page-title');
  if (pageTitle) {
    const brandName = document.querySelector('meta[name="app-brand-name"]')?.content || 'Operaciones de tours';
    pageTitle.textContent = guideName ? `${brandName} - ${guideName}` : brandName;
  }

  const pastLabel = document.getElementById('pastToursLabel');
  const upcomingLabel = document.getElementById('upcomingToursLabel');
  if (pastLabel) pastLabel.textContent = t('pastToursLabel');
  if (upcomingLabel) upcomingLabel.textContent = t('upcomingToursLabel');

  const langToggle = document.getElementById('lang-toggle');
  if (langToggle) langToggle.textContent = lang === 'es' ? 'EN' : 'ES';

  const urlParams = new URLSearchParams(window.location.search);
  const impersonateGuideId = urlParams.get('impersonate');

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
    link.href = impersonateGuideId
      ? `/my-invoices.html?impersonate=${impersonateGuideId}`
      : '/my-invoices.html';
  });

  const calendarLinks = document.querySelectorAll('a[href="/guide.html"]');
  calendarLinks.forEach((link) => {
    updateLinkLabel(link, t('calendarLink'));
    link.href = impersonateGuideId
      ? `/guide.html?impersonate=${impersonateGuideId}`
      : '/guide.html';
  });

  const assignmentsLinks = document.querySelectorAll('a[href="/tour-details.html"]');
  assignmentsLinks.forEach((link) => {
    updateLinkLabel(link, t('assignmentsLink'));
    link.href = impersonateGuideId
      ? `/tour-details.html?impersonate=${impersonateGuideId}`
      : '/tour-details.html';
  });
}

function initLanguageToggle() {
  const langToggle = document.getElementById('lang-toggle');
  if (!langToggle) return;

  langToggle.textContent = lang === 'es' ? 'EN' : 'ES';
  langToggle.addEventListener('click', () => {
    lang = lang === 'es' ? 'en' : 'es';
    localStorage.setItem('lang', lang);
    updateUILanguage();
    buildTourSelectors();
    loadCurrentTour();
  });
}

async function handleLogout() {
  try {
    await auth.signOut();
    window.location.href = '/login.html';
  } catch (error) {
    console.error('Error al cerrar sesión:', error);
    showVendorToast(t('errorLogout'), 'error');
  }
}

async function loadAllTours() {
  showLoading();

  try {
    // Obtener email del guía
    const guideDoc = await getDoc(doc(db, 'guides', guideId));
    const guideEmail = guideDoc.data().email;
    console.log('✅ Email del guía:', guideEmail);

    const today = new Date();
    const startDate = new Date(today);
    startDate.setDate(startDate.getDate() - 35);
    const year = today.getFullYear();
    const month = today.getMonth();
    const endDate = new Date(year, month + 1, 0);
    const startDateStr = formatDateYMD(startDate);
    const endDateStr = formatDateYMD(endDate);
    const params = new URLSearchParams(window.location.search);
    const urlEventId = params.get('eventId');
    const urlTitle = params.get('title');
    const urlDate = params.get('date');
    const urlTime = params.get('time');

    // #region agent log
    try {
      sendAgentLog({
        sessionId: 'debug-session',
        runId: 'tour-details-pre',
        hypothesisId: 'H1',
        location: 'tour-details.js:loadAllTours:proxy',
        message: 'Proxy call for assigned tours',
        data: { startDate: startDateStr, endDate: endDateStr, urlHost: 'cloudfunctions.net' },
        timestamp: Date.now()
      });
    } catch (e) {}
    // #endregion

    let assignments = [];
    try {
      const payload = {
        startDate: startDateStr,
        endDate: endDateStr
      };
      if (userRole === 'manager') {
        if (!guideEmail) throw new Error('guideEmail required for manager');
        payload.guideEmail = guideEmail;
      }
      const result = await getAssignedToursFn(payload);
      const data = result.data || {};
      if (data.error) throw new Error(data.message || t('errorLoadingDetails'));
      assignments = data.assignments || [];
    } catch (appsScriptError) {
      console.warn('Apps Script getAssignedTours failed, fallback to Firestore', appsScriptError);
    }

    if (assignments.length === 0) {
      try {
        assignments = await loadAssignedToursFromFirestore(startDateStr, endDateStr);
      } catch (firestoreError) {
        console.warn('Firestore fallback failed', firestoreError);
      }
    }

    if (assignments.length === 0 && urlEventId) {
      const slot = normalizeSlot(urlTime);
      assignments = [{
        eventId: urlEventId,
        fecha: urlDate || today.toISOString().split('T')[0],
        slot: slot,
        startTime: resolveStartTime(urlTime || slot),
        tourName: urlTitle || 'Tour',
        isUrlFallback: true
      }];
    }

    allTours = assignments;
    allTours.sort((a, b) => {
      const dateCompare = a.fecha.localeCompare(b.fecha);
      if (dateCompare !== 0) return dateCompare;
      return (a.startTime || '').localeCompare(b.startTime || '');
    });

    if (allTours.length === 0) {
      showError(t('errorNoAssignments'), t('errorNoAssignmentsMsg'), false);
      return;
    }

    if (urlEventId) {
      const index = allTours.findIndex(t => t.eventId === urlEventId);
      currentTourIndex = index >= 0 ? index : 0;
    } else {
      currentTourIndex = 0;
    }

    buildTourSelectors();
    await loadCurrentTour();

  } catch (error) {
    console.error('Error loading tours:', error);
    showError(t('errorConnection'), t('errorConnectionMsg'), true);
  }
}

async function loadAssignedToursFromFirestore(startDateStr, endDateStr) {
  const shiftsRef = collection(db, 'guides', guideId, 'shifts');
  const assignmentsQuery = query(
    shiftsRef,
    where('estado', '==', 'ASIGNADO'),
    where('fecha', '>=', startDateStr)
  );

  const snapshot = await getDocs(assignmentsQuery);
  if (snapshot.empty) return [];

  const tours = [];
  snapshot.forEach(docSnap => {
    const data = docSnap.data();
    if (!data || !data.eventId) return;
    if (data.fecha > endDateStr) return;

    const slot = normalizeSlot(data.slot);
    tours.push({
      eventId: data.eventId,
      fecha: data.fecha,
      slot: slot,
      startTime: data.startTime || resolveStartTime(slot),
      tourName: data.tourName || data.tour || ''
    });
  });

  return tours;
}

function buildTourSelectors() {
  const pastSelect = document.getElementById('pastToursSelect');
  const upcomingSelect = document.getElementById('upcomingToursSelect');
  if (!pastSelect || !upcomingSelect) return;

  const now = new Date();
  const pastOptions = [];
  const upcomingOptions = [];

  allTours.forEach((tour, index) => {
    const tourDate = getTourDateTime(tour);
    if (!tourDate || Number.isNaN(tourDate.getTime())) return;
    if (tourDate < now) {
      pastOptions.push({ tour, index });
    } else {
      upcomingOptions.push({ tour, index });
    }
  });

  const buildLabel = (tour) => {
    const dateLabel = tour.fecha ? formatDate(tour.fecha) : '';
    const timeRaw = resolveStartTime(tour.startTime || tour.slot || '');
    const timeLabel = timeRaw && timeRaw.includes(':') ? timeRaw : '';
    const name = tour.tourName || 'Tour';
    return `${dateLabel}${timeLabel ? ` · ${timeLabel}` : ''} · ${name}`;
  };

  pastSelect.innerHTML = `<option value="">${t('selectPastTour')}</option>` +
    pastOptions.map(({ tour, index }) =>
      `<option value="${index}">${buildLabel(tour)}</option>`
    ).join('');

  upcomingSelect.innerHTML = `<option value="">${t('selectUpcomingTour')}</option>` +
    upcomingOptions.map(({ tour, index }) =>
      `<option value="${index}">${buildLabel(tour)}</option>`
    ).join('');

  pastSelect.disabled = pastOptions.length === 0;
  upcomingSelect.disabled = upcomingOptions.length === 0;

  if (!tourSelectorsInitialized) {
    pastSelect.addEventListener('change', () => {
      const value = pastSelect.value;
      if (!value) return;
      currentTourIndex = Number(value);
      upcomingSelect.value = '';
      loadCurrentTour();
    });

    upcomingSelect.addEventListener('change', () => {
      const value = upcomingSelect.value;
      if (!value) return;
      currentTourIndex = Number(value);
      pastSelect.value = '';
      loadCurrentTour();
    });

    tourSelectorsInitialized = true;
  }

  syncTourSelectors();
}

function syncTourSelectors() {
  const pastSelect = document.getElementById('pastToursSelect');
  const upcomingSelect = document.getElementById('upcomingToursSelect');
  if (!pastSelect || !upcomingSelect || allTours.length === 0) return;

  pastSelect.value = '';
  upcomingSelect.value = '';

  const tour = allTours[currentTourIndex];
  const tourDate = getTourDateTime(tour);
  if (!tourDate || Number.isNaN(tourDate.getTime())) return;

  if (tourDate < new Date()) {
    pastSelect.value = String(currentTourIndex);
  } else {
    upcomingSelect.value = String(currentTourIndex);
  }
}

async function handleMissingEvent(tour) {
  const isUrlFallback = !!tour.isUrlFallback;

  allTours.splice(currentTourIndex, 1);

  if (allTours.length === 0 || isUrlFallback) {
    showError(t('errorNotFound'), t('errorNotFoundMsg'), false);
    return;
  }

  if (currentTourIndex >= allTours.length) {
    currentTourIndex = allTours.length - 1;
  }

  buildTourSelectors();
  await loadCurrentTour();
}

function navigateTour(direction) {
  const newIndex = currentTourIndex + direction;
  if (newIndex < 0 || newIndex >= allTours.length) return;
  currentTourIndex = newIndex;
  loadCurrentTour();
}

async function loadCurrentTour() {
  if (allTours.length === 0) return;

  const tour = allTours[currentTourIndex];

  const currentTourIndexEl = document.getElementById('currentTourIndex');
  if (currentTourIndexEl) currentTourIndexEl.textContent = currentTourIndex + 1;
  const totalToursEl = document.getElementById('totalTours');
  if (totalToursEl) totalToursEl.textContent = allTours.length;
  const prevBtn = document.getElementById('prevTourBtn');
  if (prevBtn) prevBtn.disabled = currentTourIndex === 0;
  const nextBtn = document.getElementById('nextTourBtn');
  if (nextBtn) nextBtn.disabled = currentTourIndex === allTours.length - 1;
  document.getElementById('tourTitle').textContent = tour.tourName;
  document.getElementById('tourDate').textContent = formatDate(tour.fecha);
  document.getElementById('tourTime').textContent = tour.startTime;

  syncTourSelectors();

  showLoading();

  try {
    if (Array.isArray(tour.guests)) {
      if (tour.guests.length === 0) {
        showEmptyState();
      } else {
        hideLoading();
      }

      if (userRole === 'guide' || userRole === 'manager') {
        const slotFallback = tour.slot || normalizeSlot(tour.startTime) || 'DESCONOCIDO';
        await renderVendorCostsForm(tour.fecha, slotFallback, tour.guests);
      }
      return;
    }

    console.log('Loading tour details for eventId:', tour.eventId);
    // #region agent log
    try {
      sendAgentLog({
        sessionId: 'debug-session',
        runId: 'tour-details-pre',
        hypothesisId: 'H2',
        location: 'tour-details.js:loadCurrentTour:beforeDetails',
        message: 'Fetching tour details',
        data: { eventIdPrefix: String(tour.eventId || '').slice(0, 8) },
        timestamp: Date.now()
      });
    } catch (e) {}
    // #endregion

    try {
      if (eventDetailsCache.has(tour.eventId)) {
        eventData = eventDetailsCache.get(tour.eventId);
      } else {
        eventData = await getTourGuestDetails(tour.eventId);
        eventDetailsCache.set(tour.eventId, eventData);
      }
    } catch (error) {
      if (isNotFoundError(error) && !tour.recoveryAttempted) {
        tour.recoveryAttempted = true;
        const recovered = await tryRecoverEventForTour(tour);
        if (recovered) {
          try {
            eventData = await getTourGuestDetails(tour.eventId);
            eventDetailsCache.set(tour.eventId, eventData);
          } catch (retryError) {
            if (isNotFoundError(retryError)) {
              eventData = null;
            } else {
              throw retryError;
            }
          }
        } else {
          eventData = null;
        }
      } else {
        throw error;
      }
    }

    if (!eventData) {
      showEmptyState();
      if (userRole === 'guide' || userRole === 'manager') {
        const slotFallback = normalizeSlot(tour.slot || tour.startTime) || 'DESCONOCIDO';
        await renderVendorCostsForm(tour.fecha, slotFallback, []);
      }
      return;
    }

    console.log('Event data received:', eventData);

    const summaryPax = extractPaxFromSummary(eventData.summary);
    const rawTotalPax = eventData.totalPax ?? tour.totalPax ?? 0;
    const totalPax = Number.isFinite(rawTotalPax) ? rawTotalPax : 0;
    const displayPax = summaryPax == null
      ? totalPax
      : Math.max(summaryPax, totalPax);
    const baseTitle = eventData.summary || tour.tourName || 'Tour';
    const resolvedTitle = applyPaxToTitle(baseTitle, displayPax);

    if (resolvedTitle && resolvedTitle !== tour.tourName) {
      tour.tourName = resolvedTitle;
      document.getElementById('tourTitle').textContent = tour.tourName;
      buildTourSelectors();
    }

    if (eventData.startTime && eventData.startTime !== 'N/A' && tour.startTime !== eventData.startTime) {
      tour.startTime = eventData.startTime;
      document.getElementById('tourTime').textContent = tour.startTime;
      buildTourSelectors();
    }

    if (!tour.slot && eventData.startTime) {
      tour.slot = normalizeSlot(eventData.startTime);
    }

    const guests = eventData.guests || [];
    tour.guests = guests;

    if (guests.length === 0) {
      showEmptyState();
    } else {
      hideLoading();
    }

    if (userRole === 'guide' || userRole === 'manager') {
      await renderVendorCostsForm(tour.fecha, tour.slot || normalizeSlot(tour.startTime), guests);
    }

  } catch (error) {
    console.error('Error loading tour details:', error);
    if (isNotFoundError(error)) {
      showEmptyState();
      if (userRole === 'guide' || userRole === 'manager') {
        const slotFallback = normalizeSlot(tour.slot || tour.startTime) || 'DESCONOCIDO';
        await renderVendorCostsForm(tour.fecha, slotFallback, []);
      }
      return;
    }
    handleError(error);
  }
}

async function getTourGuestDetails(eventId) {
  // #region agent log
  try {
    sendAgentLog({
      sessionId: 'debug-session',
      runId: 'tour-details-pre',
      hypothesisId: 'H3',
      location: 'tour-details.js:getTourGuestDetails:proxy',
      message: 'Proxy call for event details',
      data: { eventIdPrefix: String(eventId || '').slice(0, 8), urlHost: 'cloudfunctions.net' },
      timestamp: Date.now()
    });
  } catch (e) {}
  // #endregion

  let timeoutId = null;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      const timeoutError = new Error('Timeout');
      timeoutError.code = 'TIMEOUT';
      reject(timeoutError);
    }, 60000); // The function tries up to three times before giving up.
  });

  try {
    const result = await Promise.race([
      getEventDetailsFn({ eventId }),
      timeoutPromise
    ]);
    if (timeoutId) clearTimeout(timeoutId);

    const data = result.data || {};
    if (data.error) {
      const error = new Error(data.message || 'Error');
      error.code = data.code;
      throw error;
    }

    return data;

  } catch (error) {
    if (timeoutId) clearTimeout(timeoutId);
    if (error && !error.code && error.message && String(error.message).toLowerCase().includes('not found')) {
      error.code = 'NOT_FOUND';
    }
    throw error;
  }
}

function renderGuests() {}

// ============================================
// VENDOR COSTS - ACCORDION
// ============================================

async function renderVendorCostsForm(fecha, slot, guests) {
  const section = document.getElementById('vendorCostsSection');
  section.classList.remove('hidden');

  if (slot === 'DESCONOCIDO') {
    showVendorToast(t('slotUnknown'), 'warning');
  }

  await loadVendorsList();

  const totalPax = guests.reduce((sum, guest) => sum + (guest.pax || 0), 0);
  const paxInput = document.getElementById('numPaxInput');
  paxInput.value = '';
  paxInput.readOnly = false;
  document.getElementById('group-pax-notice')?.remove();
  const shiftSnap = await getDoc(doc(db, 'guides', guideId, 'shifts', `${fecha}_${slot}`));
  const shift = shiftSnap.exists() ? shiftSnap.data() : null;
  const tour = allTours[currentTourIndex];
  const isGroup = shift?.estado === 'ASIGNADO' && shift.eventId === tour?.eventId && shift.groupTour === true;
  if (isGroup && (!Number.isInteger(shift.groupPax) || shift.groupPax < 1 || shift.groupPax > 99)) {
    throw new Error(lang === 'en' ? 'Ask the manager to complete your subgroup allocation.' : 'Pide al manager que complete el reparto de tu subgrupo.');
  }
  paxInput.value = isGroup ? shift.groupPax : totalPax;
  paxInput.readOnly = isGroup;
  if (isGroup) {
    const notice = document.createElement('p');
    notice.id = 'group-pax-notice';
    notice.className = 'text-sm text-sky-700 dark:text-sky-300 mt-2';
    notice.textContent = lang === 'en'
      ? `Your subgroup: ${shift.groupPax} pax · event total: ${shift.groupTotalPax}. Record only your subgroup costs. Ask the manager to change the allocation.`
      : `Tu subgrupo: ${shift.groupPax} pax · evento: ${shift.groupTotalPax} pax. Registra solo los gastos de tu subgrupo. Para cambiar el reparto, contacta con el manager.`;
    paxInput.after(notice);
  }
  paxInput.placeholder = `${t('numPaxPlaceholder')} ${totalPax}`;

  // Update labels
  const paxLabel = document.querySelector('label[for="numPaxInput"]');
  if (paxLabel) {
    paxLabel.innerHTML = `${t('numPaxLabel')} <span class="text-red-600">*</span>`;
  }

  const totalGuestsLabel = document.getElementById('totalGuestsLabel');
  if (totalGuestsLabel) totalGuestsLabel.textContent = t('totalGuestsLabel');

  const feedbackLabel = document.querySelector('label[for="postTourFeedback"]');
  if (feedbackLabel) feedbackLabel.textContent = t('feedbackLabel');

  const feedbackTextarea = document.getElementById('postTourFeedback');
  if (feedbackTextarea) feedbackTextarea.placeholder = t('feedbackPlaceholder');

  const submitBtn = document.querySelector('#vendorCostsForm button[type="submit"]');
  if (submitBtn) submitBtn.textContent = t('saveCostsBtn');

  const header = document.getElementById('vendorCostsHeader');
  const body = document.getElementById('vendorCostsBody');
  const chevron = document.getElementById('vendorCostsChevron');

  header.onclick = () => {
    const isHidden = body.classList.contains('hidden');
    body.classList.toggle('hidden');
    chevron.style.transform = isHidden ? 'rotate(180deg)' : 'rotate(0deg)';

    if (isHidden) {
      setTimeout(() => {
        section.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 200);
    }
  };

  renderVendorAccordion();

  const form = document.getElementById('vendorCostsForm');
  form.onsubmit = (e) => handleVendorCostsSubmit(e, fecha, slot);
}

async function loadVendorsList() {
  if (vendorsLoaded) return;
  if (vendorsLoadingPromise) return vendorsLoadingPromise;

  vendorsLoadingPromise = (async () => {
    try {
      const vendorsQuery = query(
        collection(db, 'vendors'),
        where('estado', '==', 'activo')
      );
      const snapshot = await getDocs(vendorsQuery);

      vendorsList = [];
      snapshot.forEach(doc => {
        vendorsList.push({
          id: doc.id,
          ...doc.data()
        });
      });

      vendorsList.sort((a, b) => (a.orden || 0) - (b.orden || 0));
      vendorsLoaded = true;
    } catch (error) {
      console.error('Error loading vendors:', error);
      vendorsList = [];
      vendorsLoaded = false;
    } finally {
      vendorsLoadingPromise = null;
    }
  })();

  return vendorsLoadingPromise;
}

function renderVendorAccordion() {
  const container = document.getElementById('vendorsAccordion');
  container.innerHTML = '';

  if (Object.keys(vendorCards).length === 0) {
    vendorsList.forEach(vendor => {
      vendorCards[vendor.id] = {
        amount: '',
        photo: null,
        compressedBase64: null,
        photoPreview: '',
        photoName: ''
      };
    });
  }

  vendorsList.forEach(vendor => {
    const card = document.createElement('div');
    card.dataset.vendorId = vendor.id;
    card.className = 'border border-gray-300 dark:border-gray-600 rounded-lg';

    const isOpen = currentOpenCard === vendor.id;
    const cardData = vendorCards[vendor.id];
    const hasPhoto = Boolean(cardData.compressedBase64 || cardData.photoPreview);

    card.innerHTML = `
      <div 
        class="vendor-card-header flex items-center justify-between p-4 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700/50 transition"
        onclick="toggleVendorCard('${vendor.id}')"
      >
        <div class="flex items-center gap-3">
          <span class="text-base font-bold text-gray-900 dark:text-white">${vendor.nombre}</span>
          ${cardData.amount && hasPhoto ? `
            <span class="text-xs bg-green-100 dark:bg-green-900/30 text-green-800 dark:text-green-400 px-2 py-1 rounded font-semibold">
              ${t('complete')}
            </span>
          ` : cardData.amount || hasPhoto ? `
            <span class="text-xs bg-yellow-100 dark:bg-yellow-900/30 text-yellow-800 dark:text-yellow-400 px-2 py-1 rounded font-semibold">
              ${t('incomplete')}
            </span>
          ` : ''}
        </div>
        <svg class="w-5 h-5 text-gray-400 transition-transform duration-300 ${isOpen ? 'rotate-180' : ''}" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"/>
        </svg>
      </div>
      
      <div class="vendor-card-body ${isOpen ? '' : 'hidden'} border-t border-gray-300 dark:border-gray-600 p-4 space-y-3 bg-gray-50 dark:bg-gray-800">
        <div>
          <label class="block text-sm font-semibold text-gray-800 dark:text-gray-200 mb-1">${t('amountLabel')}</label>
          <input 
            type="number" 
            step="0.01" 
            min="0" 
            max="999.99"
            value="${cardData.amount}"
            placeholder="${t('amountPlaceholder')}"
            class="w-full px-3 py-2 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg text-gray-900 dark:text-white text-sm font-medium"
            oninput="updateVendorAmount('${vendor.id}', this.value)"
          />
        </div>
        
        <div>
          <label class="block text-sm font-semibold text-gray-800 dark:text-gray-200 mb-1">${t('photoLabel')}</label>
          <input 
            type="file" 
            accept="image/*"
            class="w-full text-sm text-gray-800 dark:text-gray-200 file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-sm file:font-semibold file:bg-emerald-600 file:text-white hover:file:bg-emerald-700"
            onchange="handleVendorPhotoChange('${vendor.id}', this)"
          />
          ${cardData.photoPreview ? `
            <div class="mt-2 relative inline-block">
              <img src="${cardData.photoPreview}" class="w-32 h-32 object-cover rounded border-2 border-emerald-500" />
              <button 
                type="button"
                onclick="removeVendorPhoto('${vendor.id}')"
                class="absolute -top-2 -right-2 bg-red-600 text-white rounded-full w-6 h-6 flex items-center justify-center hover:bg-red-700 font-bold"
              >×</button>
            </div>
          ` : ''}
        </div>
      </div>
    `;

    container.appendChild(card);
  });
}

window.toggleVendorCard = function (vendorId) {
  const openCard = (id) => {
    const card = document.querySelector(`[data-vendor-id="${id}"]`);
    if (!card) return null;
    const body = card.querySelector('.vendor-card-body');
    const chevron = card.querySelector('svg');
    if (body) body.classList.remove('hidden');
    if (chevron) chevron.classList.add('rotate-180');
    return card;
  };

  const closeCard = (id) => {
    const card = document.querySelector(`[data-vendor-id="${id}"]`);
    if (!card) return;
    const body = card.querySelector('.vendor-card-body');
    const chevron = card.querySelector('svg');
    if (body) body.classList.add('hidden');
    if (chevron) chevron.classList.remove('rotate-180');
  };

  if (currentOpenCard === vendorId) {
    closeCard(vendorId);
    currentOpenCard = null;
    return;
  }

  if (currentOpenCard) {
    closeCard(currentOpenCard);
  }

  const card = openCard(vendorId);
  currentOpenCard = card ? vendorId : null;

  if (!card) return;

  setTimeout(() => {
    card.scrollIntoView({
      behavior: 'smooth',
      block: 'nearest'
    });
  }, 100);
};

window.updateVendorAmount = function (vendorId, value) {
  vendorCards[vendorId].amount = value;
};

window.handleVendorPhotoChange = async function (vendorId, input) {
  if (input.files.length === 0) return;

  const file = input.files[0];
  const fileName = file.name;

  if (file.size > 20 * 1024 * 1024) {
    showVendorToast('Archivo demasiado grande (max 20MB)', 'error');
    input.value = '';
    return;
  }

  if (uploadedFileNames.has(fileName)) {
    showVendorToast(t('duplicateFileToast'), 'error');
    input.value = '';
    return;
  }

  const prevName = vendorCards[vendorId].photoName;
  if (prevName) uploadedFileNames.delete(prevName);

  try {
    const compressedBase64 = await compressImage(file, 1280, 0.65);
    vendorCards[vendorId].photo = null;
    vendorCards[vendorId].compressedBase64 = compressedBase64;
    vendorCards[vendorId].photoPreview = compressedBase64;
    vendorCards[vendorId].photoName = fileName;
    uploadedFileNames.add(fileName);
    renderVendorAccordion();
  } catch (err) {
    showVendorToast(t('errorReadingFile'), 'error');
    input.value = '';
  }
};

window.removeVendorPhoto = function (vendorId) {
  const fileName = vendorCards[vendorId].photoName;
  if (fileName) {
    uploadedFileNames.delete(fileName);
  }

  vendorCards[vendorId].photo = null;
  vendorCards[vendorId].compressedBase64 = null;
  vendorCards[vendorId].photoPreview = '';
  vendorCards[vendorId].photoName = '';

  renderVendorAccordion();
};

function buildVendorCostsErrorFingerprint(error) {
  const parts = [
    error?.code,
    error?.message,
    error?.details,
    error?.customData?.code,
    error?.customData?.message,
    error?.customData?.details
  ];
  return parts
    .filter(Boolean)
    .map((part) => String(part).toUpperCase())
    .join(' | ');
}

function mapVendorCostsErrorToI18nKey(error) {
  const fingerprint = buildVendorCostsErrorFingerprint(error);

  if (fingerprint.includes('TOUR_ALREADY_CLOSED')) {
    return 'errorTourClosed';
  }

  if (fingerprint.includes('DUPLICATE_TICKET_IMAGE')) {
    return 'errorDuplicateTicketImage';
  }

  if (fingerprint.includes('FAILED-PRECONDITION') || fingerprint.includes('FAILED PRECONDITION')) {
    return 'errorSubmissionBlocked';
  }

  return null;
}

// ============================================
// SUBMIT VENDOR COSTS (ESTRATEGIA HÍBRIDA: 1 SECUENCIAL + N PARALELOS)
// ============================================

async function handleVendorCostsSubmit(e, fecha, slot) {
  e.preventDefault();

  const shiftId = `${fecha}_${slot}`;

  // Validar 2.5 horas
  const tour = allTours[currentTourIndex];
  if (tour && tour.fecha && tour.startTime) {
    const [hours, minutes] = tour.startTime.split(':');
    const eventDateTime = new Date(`${tour.fecha}T${hours}:${minutes}:00`);
    const now = new Date();
    const minTime = new Date(eventDateTime.getTime() + (2.5 * 60 * 60 * 1000));

    if (now < minTime) {
      const hoursLeft = Math.ceil((minTime - now) / (1000 * 60 * 60));
      showResultModal(t('errorTitle'), `${t('errorTimeRestriction')} ${hoursLeft}${t('hoursLabel')}`, 'error');
      return;
    }
  }

  // Validar PAX
  const numPax = parseInt(document.getElementById('numPaxInput').value);
  if (!numPax || numPax < 1 || numPax > 99) {
    showResultModal(t('errorTitle'), t('errorPaxRequired'), 'error');
    return;
  }

  // Recolectar vendors válidos
  const validVendors = [];
  let hasError = false;
  let errorMsg = '';

  for (const vendorId in vendorCards) {
    const cardData = vendorCards[vendorId];
    const amount = parseFloat(cardData.amount);

    if (!amount || amount === 0) continue;

    if (!cardData.compressedBase64) {
      const vendor = vendorsList.find(v => v.id === vendorId);
      errorMsg = `${vendor.nombre}: ${t('errorPhotoRequired')}`;
      hasError = true;
      break;
    }

    validVendors.push({ vendorId, cardData });
  }

  if (hasError) {
    showResultModal(t('errorTitle'), errorMsg, 'error');
    return;
  }

  if (validVendors.length === 0) {
    showResultModal(t('errorTitle'), t('errorMinVendors'), 'error');
    return;
  }

  const submitBtn = e.target.querySelector('[type="submit"]');
  submitBtn.disabled = true;
  submitBtn.textContent = t('compressingBtn');

  try {
    const vendorsDataForUpload = validVendors.map(({ vendorId, cardData }) => {
      const vendor = vendorsList.find(v => v.id === vendorId);
      const ticketBase64 = cardData.compressedBase64 || null;
      return {
        vendorId: vendor.id,
        vendorName: vendor.nombre,
        importe: parseFloat(cardData.amount),
        ticketBase64
      };
    });
    const vendorsDataWithHash = await Promise.all(
      vendorsDataForUpload.map(async (vendor) => ({
        ...vendor,
        ticketHash: await computeTicketHash(vendor.ticketBase64)
      }))
    );

    submitBtn.textContent = t('checkingDuplicatesBtn');

    const precheckResponse = await withRetry(
      () => checkTicketHashesFn({
        shiftId,
        guideId,
        items: vendorsDataWithHash.map(v => ({
          vendorId: v.vendorId,
          vendorName: v.vendorName,
          hash: v.ticketHash
        }))
      }),
      {
        phase: '1',
        auth,
        onRetrying: () => {
          submitBtn.textContent = t('retryingBtn');
        }
      }
    );

    const precheck = precheckResponse.data || {};
    const existingDocId = typeof precheck.existingDocId === 'string' && precheck.existingDocId.trim()
      ? precheck.existingDocId.trim()
      : null;
    const existingVendorIds = Array.isArray(precheck.existingVendorIds) ? precheck.existingVendorIds : [];

    let vendorsToUploadWithHash = vendorsDataWithHash;
    let duplicates = Array.isArray(precheck.duplicates) ? precheck.duplicates : [];

    if (existingDocId) {
      const existingVendorIdSet = new Set(
        existingVendorIds
          .map((vendorId) => String(vendorId || '').trim())
          .filter(Boolean)
      );

      vendorsToUploadWithHash = vendorsDataWithHash.filter(
        (vendor) => !existingVendorIdSet.has(String(vendor.vendorId || '').trim())
      );

      const skippedCount = vendorsDataWithHash.length - vendorsToUploadWithHash.length;

      if (vendorsToUploadWithHash.length === 0) {
        showVendorToast(t('infoAllVendorsAlreadyRegistered'), 'info');
        return;
      }

      if (skippedCount > 0) {
        showVendorToast(t('infoSomeVendorsAlreadyRegistered'), 'info');

        const filteredPrecheckResponse = await withRetry(
          () => checkTicketHashesFn({
            shiftId,
            guideId,
            items: vendorsToUploadWithHash.map(v => ({
              vendorId: v.vendorId,
              vendorName: v.vendorName,
              hash: v.ticketHash
            }))
          }),
          {
            phase: '1',
            auth,
            onRetrying: () => {
              submitBtn.textContent = t('retryingBtn');
            }
          }
        );

        const filteredPrecheck = filteredPrecheckResponse.data || {};
        duplicates = Array.isArray(filteredPrecheck.duplicates) ? filteredPrecheck.duplicates : [];
      }
    }

    if (duplicates.length > 0) {
      const duplicateSummary = duplicates
        .slice(0, 2)
        .map((dup) => {
          const vendor = dup.attemptedVendorName || dup.previousVendorName || 'Vendor';
          const shift = dup.previousShiftId || [dup.previousFecha, dup.previousSlot].filter(Boolean).join('_');
          return shift ? `${vendor} (${shift})` : vendor;
        })
        .join(', ');
      const message = duplicateSummary
        ? `${t('errorDuplicateTicketImage')} ${duplicateSummary}`
        : t('errorDuplicateTicketImage');
      showResultModal(t('errorTitle'), message, 'error');
      return;
    }

    // ============================================
    // FASE 2: UPLOAD HÍBRIDO (1 Secuencial + Resto Paralelo)
    // Evita duplicar carpetas sin perder velocidad
    // ============================================

    const guideName = currentUser.displayName || currentUser.email;
    const monthFolder = getMonthFolderName(fecha);
    let uploadedCount = 0;
    const uploadResults = [];
    const totalUploads = vendorsToUploadWithHash.length;

    // Helper para reutilizar lógica de subida
    const uploadVendorFn = async (vendor) => {
      const payload = {
        shiftId,
        monthFolder,
        guideId,
        vendorData: JSON.stringify(vendor)
      };

      if (existingDocId) {
        payload.existingDocId = existingDocId;
      }

      const response = await withRetry(
        () => uploadSingleVendorTicketFn(payload),
        {
          phase: '2',
          auth,
          onRetrying: () => {
            submitBtn.textContent = t('retryingBtn');
          }
        }
      );

      const result = response.data || {};
      if (result.error) throw new Error(`${vendor.vendorName}: ${result.message}`);

      uploadedCount++;
      submitBtn.textContent = `${t('uploadingBtn')} (${uploadedCount}/${totalUploads})`;

      return result;
    };

    if (vendorsToUploadWithHash.length > 0) {
      // 1. SUBIR EL PRIMERO (Secuencial para crear carpeta)
      submitBtn.textContent = `${t('uploadingBtn')} (1/${totalUploads})`;
      const firstResult = await uploadVendorFn(vendorsToUploadWithHash[0]);
      uploadResults.push(firstResult);

      // 2. SUBIR EL RESTO (Paralelo para velocidad)
      if (vendorsToUploadWithHash.length > 1) {
        const restVendors = vendorsToUploadWithHash.slice(1);
        const restPromises = restVendors.map(v => uploadVendorFn(v));
        const restResults = await Promise.all(restPromises);
        uploadResults.push(...restResults);
      }
    }

    // ============================================
    // FASE 3: WRITE BATCH A SHEET
    // ============================================
    submitBtn.textContent = t('writingSheetBtn');

    const feedback = document.getElementById('postTourFeedback').value.trim() || null;

    const sheetResponse = await withRetry(
      () => writeVendorCostsToSheetFn({
        fecha,
        slot,
        guideName,
        numPax,
        postTourFeedback: feedback,
        vendorsData: uploadResults
      }),
      {
        phase: '3',
        auth,
        onRetrying: () => {
          submitBtn.textContent = t('retryingBtn');
        }
      }
    );

    const sheetResult = sheetResponse.data || {};
    if (sheetResult.error) throw new Error(`Error Sheet: ${sheetResult.message}`);

    // ============================================
    // FASE 4: SAVE A FIRESTORE
    // ============================================
    submitBtn.textContent = t('savingBtn');

    const finalVendors = uploadResults.map(uploaded => ({
      vendorId: uploaded.vendorId,
      vendorName: uploaded.vendorName,
      importe: uploaded.importe,
      ticketUrl: uploaded.driveUrl,
      driveFileId: uploaded.driveFileId
    }));

    const totalVendors = finalVendors.reduce((sum, v) => sum + v.importe, 0);

    if (existingDocId) {
      await withRetry(
        () => appendVendorCostsFn({
          existingDocId,
          vendors: finalVendors
        }),
        {
          phase: '4',
          auth,
          onRetrying: () => {
            submitBtn.textContent = t('retryingBtn');
          }
        }
      );
    } else {
      const vendorCostDoc = {
        shiftId,
        guideId,
        guideName: currentUser.displayName || currentUser.email,
        fecha,
        slot,
        tourDescription: tour.tourName,
        numPax,
        vendors: finalVendors,
        totalVendors: parseFloat(totalVendors.toFixed(2)),
        postTourFeedback: feedback,
        salarioCalculado: 0,
        editedByManager: false,
        editHistory: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      };

      await withRetry(
        () => addDoc(collection(db, 'vendor_costs'), vendorCostDoc),
        {
          phase: '4',
          auth,
          onRetrying: () => {
            submitBtn.textContent = t('retryingBtn');
          }
        }
      );
    }

    showResultModal(t('successTitle'), t('costsSaved'), 'success');

    // Reset form
    vendorCards = {};
    uploadedFileNames.clear();
    currentOpenCard = null;
    document.getElementById('vendorCostsForm').reset();
    renderVendorAccordion();
    document.getElementById('vendorCostsBody').classList.add('hidden');
    document.getElementById('vendorCostsChevron').style.transform = 'rotate(0deg)';

  } catch (error) {
    console.error('Error saving vendor costs:', error);

    const mappedKey = mapVendorCostsErrorToI18nKey(error);
    if (mappedKey) {
      showResultModal(t('errorTitle'), t(mappedKey), 'error');
      return;
    }

    showResultModal(t('errorTitle'), `${t('errorSavingCosts')}: ${error.message}`, 'error');
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = t('saveCostsBtn');
  }
}

// ============================================
// IMAGE COMPRESSION
// ============================================

async function compressImage(file, maxWidth = 1280, quality = 0.65) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = (e) => {
      const img = new Image();

      img.onload = () => {
        const canvas = document.createElement('canvas');
        let width = img.width;
        let height = img.height;

        if (width > maxWidth) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        }

        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);

        canvas.toBlob(
          (blob) => {
            if (!blob) {
              reject(new Error(t('errorCompressing')));
              return;
            }

            const blobReader = new FileReader();
            blobReader.onload = () => resolve(blobReader.result);
            blobReader.onerror = reject;
            blobReader.readAsDataURL(blob);
          },
          'image/jpeg',
          quality
        );
      };

      img.onerror = () => reject(new Error(t('errorLoadingImage')));
      img.src = e.target.result;
    };

    reader.onerror = () => reject(new Error(t('errorReadingFile')));
    reader.readAsDataURL(file);
  });
}

async function computeTicketHash(dataUrl) {
  const payload = String(dataUrl || '');
  const commaIndex = payload.indexOf(',');
  const base64 = commaIndex >= 0 ? payload.slice(commaIndex + 1) : payload;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

function getMonthFolderName(fecha) {
  const date = new Date(fecha + 'T12:00:00');
  const months = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];
  const month = months[date.getMonth()];
  const year = date.getFullYear().toString().slice(-2);
  return `Tickets-${month}_${year}`;
}

// ============================================
// UI HELPERS
// ============================================

function handleError(error) {
  hideLoading();

  const errorTitle = document.getElementById('errorTitle');
  const errorMessage = document.getElementById('errorMessage');
  const retryBtn = document.getElementById('retryButton');

  switch (error.code) {
    case 'UNAUTHORIZED':
      errorTitle.textContent = t('errorSessionExpired');
      errorMessage.textContent = t('errorSessionExpiredMsg');
      retryBtn.classList.add('hidden');
      setTimeout(() => window.location.href = '/login.html', 3000);
      break;
    case 'NOT_FOUND':
      errorTitle.textContent = t('errorNotFound');
      errorMessage.textContent = t('errorNotFoundMsg');
      retryBtn.classList.add('hidden');
      break;
    case 'TIMEOUT':
      errorTitle.textContent = t('errorTimeout');
      errorMessage.textContent = t('errorTimeoutMsg');
      retryBtn.classList.remove('hidden');
      break;
    default:
      errorTitle.textContent = t('errorLoadingDetails');
      errorMessage.textContent = t('errorLoadingDetailsMsg');
      retryBtn.classList.remove('hidden');
  }

  retryBtn.textContent = t('retryBtn');
  retryBtn.onclick = () => loadCurrentTour();
  showErrorState();
}

function showLoading() {
  document.getElementById('loadingState').classList.remove('hidden');
  document.getElementById('errorState').classList.add('hidden');
  const guestsList = document.getElementById('guestsList');
  if (guestsList) guestsList.classList.add('hidden');

  const loadingSpan = document.querySelector('#loadingState span');
  if (loadingSpan) loadingSpan.textContent = t('loadingDetails');
}

function hideLoading() {
  document.getElementById('loadingState').classList.add('hidden');
  const guestsList = document.getElementById('guestsList');
  if (guestsList) guestsList.classList.remove('hidden');
}

function showErrorState() {
  document.getElementById('loadingState').classList.add('hidden');
  const guestsList = document.getElementById('guestsList');
  if (guestsList) guestsList.classList.add('hidden');
  document.getElementById('errorState').classList.remove('hidden');
}

function showEmptyState() {
  hideLoading();
}

function showError(title, message, showRetry = true) {
  hideLoading();

  const errorTitle = document.getElementById('errorTitle');
  const errorMessage = document.getElementById('errorMessage');
  const retryBtn = document.getElementById('retryButton');

  errorTitle.textContent = title;
  errorMessage.textContent = message;

  if (showRetry) {
    retryBtn.classList.remove('hidden');
    retryBtn.textContent = t('retryBtn');
    retryBtn.onclick = () => loadAllTours();
  } else {
    retryBtn.classList.add('hidden');
  }

  showErrorState();
}

function formatDate(dateStr) {
  const date = new Date(dateStr + 'T12:00:00');
  return date.toLocaleDateString(lang === 'es' ? 'es-ES' : 'en-US', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  });
}

function goBack() {
  window.history.back();
}

function showVendorToast(message, type = 'info') {
  const toast = document.createElement('div');

  let bgColor, icon;
  if (type === 'success') {
    bgColor = 'bg-emerald-600';
    icon = `<svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"/></svg>`;
  } else if (type === 'error') {
    bgColor = 'bg-red-600';
    icon = `<svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg>`;
  } else if (type === 'warning') {
    bgColor = 'bg-yellow-600';
    icon = `<svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"/></svg>`;
  } else {
    bgColor = 'bg-blue-600';
    icon = `<svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>`;
  }

  toast.className = `fixed bottom-6 right-6 ${bgColor} text-white px-5 py-4 rounded-xl shadow-2xl z-50 max-w-md flex items-center gap-3`;
  toast.style.animation = 'slideIn 0.3s ease-out';
  toast.innerHTML = `<div class="flex-shrink-0">${icon}</div><p class="font-semibold text-sm">${message}</p>`;

  document.body.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(100%)';
    setTimeout(() => toast.remove(), 300);
  }, 3500);
}

function showResultModal(title, message, type = 'success') {
  const modalId = 'resultModal';
  let modal = document.getElementById(modalId);

  if (modal) modal.remove();

  modal = document.createElement('div');
  modal.id = modalId;
  // Fondo oscuro con blur
  modal.className = 'fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4';
  modal.style.animation = 'fadeIn 0.2s ease-out';

  const isSuccess = type === 'success';

  // Iconos SVG grandes
  const icon = isSuccess
    ? `<div class="w-20 h-20 bg-green-100 dark:bg-green-900/30 rounded-full flex items-center justify-center mx-auto mb-5">
         <svg class="w-10 h-10 text-green-600 dark:text-green-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
           <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"/>
         </svg>
       </div>`
    : `<div class="w-20 h-20 bg-red-100 dark:bg-red-900/30 rounded-full flex items-center justify-center mx-auto mb-5">
         <svg class="w-10 h-10 text-red-600 dark:text-red-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
           <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M6 18L18 6M6 6l12 12"/>
         </svg>
       </div>`;

  const btnClass = isSuccess
    ? 'bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 focus:ring-emerald-500'
    : 'bg-gradient-to-r from-red-500 to-red-600 hover:from-red-600 hover:to-red-700 focus:ring-red-500';

  modal.innerHTML = `
    <div class="bg-white dark:bg-gray-800 rounded-3xl shadow-2xl max-w-sm w-full p-8 text-center border border-gray-100 dark:border-gray-700" style="animation: scaleIn 0.3s cubic-bezier(0.34, 1.56, 0.64, 1)">
      ${icon}
      <h3 class="text-2xl font-extrabold text-gray-900 dark:text-white mb-2 tracking-tight">${title}</h3>
      <p class="text-gray-500 dark:text-gray-300 mb-8 text-lg leading-relaxed">${message}</p>
      <button onclick="document.getElementById('${modalId}').remove()" 
        class="w-full py-3.5 px-6 rounded-2xl text-white font-bold text-lg shadow-lg hover:shadow-xl transform transition-all active:scale-95 focus:outline-none focus:ring-4 focus:ring-opacity-50 ${btnClass}">
        ENTENDIDO
      </button>
    </div>
  `;

  document.body.appendChild(modal);
}

const styleSheet = document.createElement('style');
styleSheet.textContent = `
  @keyframes slideIn {
    from { opacity: 0; transform: translateX(100%); }
    to { opacity: 1; transform: translateX(0); }
  }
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

window.copyPhoneNumber = (phone) => {
  const cleanPhone = phone.replace(/[^\d+]/g, '');
  const button = event.target.closest('button');
  const icon = button.querySelector('svg');
  const originalIcon = icon.innerHTML;

  icon.innerHTML = `<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"/>`;
  icon.classList.add('text-green-600');
  button.classList.add('scale-110', 'bg-green-100');

  navigator.clipboard.writeText(cleanPhone).then(() => {
    showVendorToast(t('phoneCopied'), 'success');
    setTimeout(() => {
      icon.innerHTML = originalIcon;
      icon.classList.remove('text-green-600');
      button.classList.remove('scale-110', 'bg-green-100');
    }, 1500);
  }).catch(() => {
    icon.innerHTML = originalIcon;
    alert(`${t('copiedAlert')} ${cleanPhone}`);
  });
};

document.addEventListener('DOMContentLoaded', init);

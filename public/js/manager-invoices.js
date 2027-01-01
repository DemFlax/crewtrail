import { auth, db } from './firebase-config.js';
import { initMenu } from './manager-menu.js';
import { initManagerI18n, t, syncLang } from './manager-i18n.js';

initMenu();
import {
  collection,
  query,
  where,
  orderBy,
  onSnapshot,
  doc,
  updateDoc,
  getDocs,
  serverTimestamp,
  deleteField
} from 'firebase/firestore';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { downloadOfficialInvoice } from './official-invoice-pdf.js';

// Dark mode
const darkModeToggle = document.getElementById('dark-mode-toggle');
const isDark = localStorage.getItem('darkMode') !== 'false';
if (isDark) {
  document.documentElement.classList.add('dark');
}

darkModeToggle?.addEventListener('click', () => {
  document.documentElement.classList.toggle('dark');
  localStorage.setItem(
    'darkMode',
    document.documentElement.classList.contains('dark') ? 'true' : 'false'
  );
});

// i18n
const i18n = {
  es: {
    logout: 'Salir',
    statusLabel: 'Estado',
    guideLabel: 'Guía',
    monthLabel: 'Mes',
    allGuides: 'Todos',
    statusAll: 'Todas',
    statusManagerReview: '⏳ Pendiente Revisión',
    statusPendingGuideApproval: '📨 Enviada a Guía',
    statusWaitingUpload: '⏱️ Esperando Factura',
    statusUploadOverdue: '⚠️ Plazo Vencido',
    statusApproved: '✓ Aprobada',
    statusRejected: '✗ Rechazada',
    loading: 'Cargando facturas...',
    noInvoices: 'No hay facturas con estos filtros',
    viewEdit: 'Ver / Editar',
    tours: 'tours',
    overdueLabel: 'Vencido:',
    modalTitle: 'Revisar Reporte',
    toursMonth: 'Tours del Mes',
    dateCol: 'Fecha',
    slotCol: 'Turno',
    tourCol: 'Tour',
    paxCol: 'PAX',
    salaryCol: 'Salario',
    addExtraLine: 'Añadir línea extra',
    totalLabel: 'TOTAL',
    rejectionTitle: '⚠️ Motivo del Rechazo',
    saveBtn: 'Guardar Cambios',
    sendToGuideBtn: '✓ Enviar a Guía para Aprobación',
    alreadySent: '✓ Ya enviada',
    morning: 'Mañana',
    extraConcept: 'Concepto Extra',
    saving: 'Guardando...',
    sending: 'Enviando...',
    toastSaved: 'Cambios guardados correctamente',
    toastSent: 'Reporte enviado al guía correctamente',
    toastError: 'Error al procesar',
    confirmSend:
      '¿Enviar este reporte al guía? Se le notificará por email para revisión y aprobación.',
    confirmDelete: '¿Eliminar esta línea?',
    // Nuevos textos generación manual
    generatePrevMonthBtn: 'Generar reportes mes anterior',
    generatingPrevMonth: 'Generando reportes...',
    confirmGeneratePrevMonth:
      'Se generarán los reportes del mes anterior a partir de los costes de vendor. ¿Continuar?',
    toastGenerateSuccess:
      'Se han generado {count} reportes para el mes {month}.',
    toastGenerateNone: 'No se han generado nuevos reportes para {month}.',
    accessDenied: 'Acceso denegado',
    refreshError: 'Error al actualizar',
    approveError: 'Error al aprobar factura',
    rejectError: 'Error al rechazar factura',
    verificationTitle: 'Verificación de Factura Pendiente',
    reportTotalLabel: 'Total del reporte:',
    invoicePdfLabel: 'Factura PDF:',
    viewPdf: '📄 Descargar PDF',
    downloadingPdf: 'Descargando factura...',
    rejectionRequired: 'Motivo del rechazo (obligatorio)',
    rejectionPlaceholder: 'Ej: El total del PDF (325.00€) no coincide con el reporte (320.00€)',
    rejectBtn: 'Rechazar Factura',
    approveBtn: 'Aprobar y Enviar a Contabilidad',
    refreshBtn: 'Actualizar',
    approveWithoutInvoiceBtn: 'Aprobar directamente',
    approveWithoutInvoiceConfirm:
      'Esta acción aprueba la factura sin firma del guía ni PDF. Escribe APROBAR para continuar.',
    approveWithoutInvoiceSuccess: 'Factura aprobada directamente',
    approvingWithoutInvoice: 'Aprobando directamente...',
    approvedAccountingFailed: 'Factura aprobada, pero no se pudo enviar a contabilidad. Ábrela y pulsa «Reenviar a contabilidad».',
    resendAccountingBtn: 'Reenviar a contabilidad',
    resendAccountingConfirm: 'Reenviar el email a contabilidad con el PDF adjunto. ¿Continuar?',
    resendAccountingSuccess: 'Email a contabilidad reenviado correctamente',
    resendAccountingError: 'Error al reenviar a contabilidad',
    resendingAccounting: 'Reenviando...',
    accountingEmailPendingBadge: 'Email contabilidad pendiente',
    'invoices.resendReport': '↻ Actualizar Reporte Enviado',
    'invoices.lineDeleted': 'Línea eliminada',
    'invoices.refreshing': 'Actualizando...',
    'invoices.refreshingReport': 'Actualizando reporte...',
    'invoices.refreshSuccess': '✓ Reporte actualizado: {count} tours detectados',
    'invoices.noNewData': 'No se encontraron nuevos datos',
    'invoices.approving': 'Aprobando...',
    'invoices.approvingInvoice': 'Aprobando factura...',
    'invoices.approveSuccess': '✓ Factura aprobada y enviada a contabilidad',
    'invoices.rejectReasonRequired': 'Debes proporcionar un motivo del rechazo (mínimo 10 caracteres)',
    'invoices.rejecting': 'Rechazando...',
    'invoices.rejectingInvoice': 'Rechazando factura...',
    'invoices.rejectSuccess': '✓ Factura rechazada. El guía recibirá un email.'
  },
  en: {
    logout: 'Logout',
    statusLabel: 'Status',
    guideLabel: 'Guide',
    monthLabel: 'Month',
    allGuides: 'All',
    statusAll: 'All',
    statusManagerReview: '⏳ Pending Review',
    statusPendingGuideApproval: '📨 Sent to Guide',
    statusWaitingUpload: '⏱️ Waiting Invoice',
    statusUploadOverdue: '⚠️ Overdue',
    statusApproved: '✓ Approved',
    statusRejected: '✗ Rejected',
    loading: 'Loading invoices...',
    noInvoices: 'No invoices with these filters',
    viewEdit: 'View / Edit',
    tours: 'tours',
    overdueLabel: 'Overdue:',
    modalTitle: 'Review Report',
    toursMonth: 'Tours of the Month',
    dateCol: 'Date',
    slotCol: 'Shift',
    tourCol: 'Tour',
    paxCol: 'PAX',
    salaryCol: 'Salary',
    addExtraLine: 'Add extra line',
    totalLabel: 'TOTAL',
    rejectionTitle: '⚠️ Rejection Reason',
    saveBtn: 'Save Changes',
    sendToGuideBtn: '✓ Send to Guide for Approval',
    alreadySent: '✓ Already sent',
    morning: 'Morning',
    extraConcept: 'Extra Concept',
    saving: 'Saving...',
    sending: 'Sending...',
    toastSaved: 'Changes saved successfully',
    toastSent: 'Report sent to guide successfully',
    toastError: 'Error processing',
    confirmSend:
      'Send this report to guide? They will be notified by email for review and approval.',
    confirmDelete: 'Delete this line?',
    // New texts manual generation
    generatePrevMonthBtn: 'Generate previous month reports',
    generatingPrevMonth: 'Generating reports...',
    confirmGeneratePrevMonth:
      'This will generate reports for the previous month from vendor costs. Continue?',
    toastGenerateSuccess:
      '{count} report(s) generated for month {month}.',
    toastGenerateNone: 'No new reports were generated for {month}.',
    accessDenied: 'Access denied',
    refreshError: 'Error updating',
    approveError: 'Error approving invoice',
    rejectError: 'Error rejecting invoice',
    verificationTitle: 'Invoice Verification Pending',
    reportTotalLabel: 'Report total:',
    invoicePdfLabel: 'Invoice PDF:',
    viewPdf: '📄 Download PDF',
    downloadingPdf: 'Downloading invoice...',
    rejectionRequired: 'Rejection reason (required)',
    rejectionPlaceholder: 'e.g. PDF total (325.00€) does not match report (320.00€)',
    rejectBtn: 'Reject Invoice',
    approveBtn: 'Approve and Send to Accounting',
    refreshBtn: 'Refresh',
    approveWithoutInvoiceBtn: 'Approve directly',
    approveWithoutInvoiceConfirm:
      'This action approves the invoice without guide signoff or PDF. Type APROBAR to continue.',
    approveWithoutInvoiceSuccess: 'Invoice approved directly',
    approvingWithoutInvoice: 'Approving directly...',
    approvedAccountingFailed: 'Invoice approved, but it could not be sent to accounting. Open it and press "Resend to accounting".',
    resendAccountingBtn: 'Resend to accounting',
    resendAccountingConfirm: 'Resend the email to accounting with the PDF attached. Continue?',
    resendAccountingSuccess: 'Accounting email resent successfully',
    resendAccountingError: 'Error resending to accounting',
    resendingAccounting: 'Resending...',
    accountingEmailPendingBadge: 'Accounting email pending',
    'invoices.resendReport': '↻ Update Sent Report',
    'invoices.lineDeleted': 'Line deleted',
    'invoices.refreshing': 'Refreshing...',
    'invoices.refreshingReport': 'Refreshing report...',
    'invoices.refreshSuccess': '✓ Report updated: {count} tours detected',
    'invoices.noNewData': 'No new data found',
    'invoices.approving': 'Approving...',
    'invoices.approvingInvoice': 'Approving invoice...',
    'invoices.approveSuccess': '✓ Invoice approved and sent to accounting',
    'invoices.rejectReasonRequired': 'You must provide a rejection reason (minimum 10 characters)',
    'invoices.rejecting': 'Rejecting...',
    'invoices.rejectingInvoice': 'Rejecting invoice...',
    'invoices.rejectSuccess': '✓ Invoice rejected. The guide will receive an email.'
  }
};
const getLocale = () => (localStorage.getItem('lang') === 'es' ? 'es-ES' : 'en-US');

window.addEventListener('languagechange', (event) => {
  syncLang(event?.detail?.lang || localStorage.getItem('lang'));
  updateUILanguage();
  renderInvoices();
});

let currentUser = null;
let invoicesUnsubscribe = null;
let allInvoices = [];
let currentInvoice = null;
let allGuides = [];

function ensureApproveWithoutInvoiceButton() {
  let btn = document.getElementById('approve-without-invoice-btn');
  if (btn) {
    return btn;
  }

  const buttonsRow = document.getElementById('approve-invoice-btn')?.parentElement;
  if (!buttonsRow) {
    return null;
  }

  btn = document.createElement('button');
  btn.id = 'approve-without-invoice-btn';
  btn.type = 'button';
  btn.className =
    'hidden flex-1 border-2 border-amber-500 text-amber-700 dark:text-amber-300 ' +
    'hover:bg-amber-50 dark:hover:bg-amber-900/30 px-4 py-3 rounded-lg font-semibold ' +
    'transition flex items-center justify-center gap-2';
  btn.innerHTML = `
    <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
        d="M5 13l4 4L19 7" />
    </svg>
    <span></span>
  `;

  buttonsRow.appendChild(btn);
  return btn;
}

function ensureResendAccountingButton() {
  let btn = document.getElementById('resend-accounting-btn');
  if (btn) {
    return btn;
  }

  // En la fila de acciones: la sección de verificación está oculta en las facturas aprobadas.
  const buttonsRow = document.getElementById('save-btn')?.parentElement;
  if (!buttonsRow) {
    return null;
  }

  btn = document.createElement('button');
  btn.id = 'resend-accounting-btn';
  btn.type = 'button';
  btn.className =
    'hidden flex-1 border-2 px-4 py-3 rounded-lg font-semibold transition flex items-center justify-center gap-2';
  btn.innerHTML = `
    <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
        d="M3 8l9 6 9-6M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
    </svg>
    <span></span>
  `;

  buttonsRow.appendChild(btn);
  return btn;
}

async function approveCurrentInvoice({
  button,
  loadingText,
  loadingToast,
  successToast
}) {
  if (!currentInvoice || !button) return;

  button.disabled = true;
  const labelSpan = button.querySelector('span');
  const originalText = labelSpan ? labelSpan.textContent : button.textContent;

  if (labelSpan) {
    labelSpan.textContent = loadingText;
  } else {
    button.textContent = loadingText;
  }

  showToast(loadingToast, 'info');

  try {
    const managerApproveInvoice = httpsCallable(functions, 'managerApproveInvoice');

    const { data } = await managerApproveInvoice({
      invoiceId: currentInvoice.id
    });

    if (data?.accountingEmailSent === false) {
      showToast(t('approvedAccountingFailed'), 'error');
    } else {
      showToast(successToast, 'success');
    }
    document.getElementById('edit-modal').classList.add('hidden');
    currentInvoice = null;
  } catch (error) {
    console.error('Error approving invoice:', error);
    showToast(`${t('approveError')}: ${error.message}`, 'error');
  } finally {
    button.disabled = false;
    if (labelSpan) {
      labelSpan.textContent = originalText;
    } else {
      button.textContent = originalText;
    }
  }
}

// Functions (Cloud Functions)
const functions = getFunctions(undefined, 'us-central1');

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    window.location.href = '/login.html';
    return;
  }

  currentUser = user;
  initManagerI18n(i18n);
  const token = await user.getIdTokenResult(true);

  if (token.claims.role !== 'manager') {
    alert(t('accessDenied'));
    window.location.href = '/login.html';
    return;
  }

  await loadGuides();
  updateUILanguage();
  initFilters();
  initGenerateInvoicesButton();
  loadInvoices();
});

function updateUILanguage() {
  applyStaticTranslations();
  const statusFilter = document.getElementById('status-filter');
  statusFilter.innerHTML = `
    <option value="ALL">${t('statusAll')}</option>
    <option value="MANAGER_REVIEW">${t('statusManagerReview')}</option>
    <option value="PENDING_GUIDE_APPROVAL">${t('statusPendingGuideApproval')}</option>
    <option value="WAITING_INVOICE_UPLOAD">${t('statusWaitingUpload')}</option>
    <option value="UPLOAD_OVERDUE">${t('statusUploadOverdue')}</option>
    <option value="APPROVED">${t('statusApproved')}</option>
    <option value="REJECTED">${t('statusRejected')}</option>
  `;

  document.getElementById('logout-btn').textContent = t('logout');

  const guideFilter = document.getElementById('guide-filter');
  if (guideFilter?.options?.length > 0 && guideFilter.options[0].value === '') {
    guideFilter.options[0].textContent = t('allGuides');
  }

  const generateBtn = document.getElementById('generate-invoices-btn');
  if (generateBtn) {
    generateBtn.textContent = t('generatePrevMonthBtn');
  }
}

function applyStaticTranslations() {
  document.querySelectorAll('[data-i18n-invoices]').forEach((el) => {
    const key = el.dataset.i18nInvoices;
    if (key) el.textContent = t(key);
  });
  document.querySelectorAll('[data-i18n-invoices-placeholder]').forEach((el) => {
    const key = el.dataset.i18nInvoicesPlaceholder;
    if (key) el.setAttribute('placeholder', t(key));
  });
}

async function loadGuides() {
  const guidesQuery = query(
    collection(db, 'guides'),
    where('estado', '==', 'activo')
  );
  const snapshot = await getDocs(guidesQuery);

  allGuides = [];
  snapshot.forEach(docSnap => {
    allGuides.push({ id: docSnap.id, ...docSnap.data() });
  });

  const guideFilter = document.getElementById('guide-filter');
  guideFilter.innerHTML = `<option value="">${t('allGuides')}</option>`;
  allGuides.forEach(guide => {
    guideFilter.innerHTML += `<option value="${guide.id}">${guide.nombre}</option>`;
  });
}

function initFilters() {
  document.getElementById('status-filter').addEventListener('change', renderInvoices);
  document.getElementById('guide-filter').addEventListener('change', renderInvoices);
  document.getElementById('month-filter').addEventListener('change', renderInvoices);
}

function loadInvoices() {
  if (invoicesUnsubscribe) invoicesUnsubscribe();

  const invoicesQuery = query(
    collection(db, 'guide_invoices'),
    orderBy('createdAt', 'desc')
  );

  invoicesUnsubscribe = onSnapshot(invoicesQuery, (snapshot) => {
    allInvoices = [];
    snapshot.forEach(docSnap => {
      allInvoices.push({ id: docSnap.id, ...docSnap.data() });
    });
    renderInvoices();
  });
}

function renderInvoices() {
  const container = document.getElementById('invoices-list');
  const statusFilter = document.getElementById('status-filter').value;
  const guideFilter = document.getElementById('guide-filter').value;
  const monthFilter = document.getElementById('month-filter').value;

  let filtered = allInvoices;

  if (statusFilter !== 'ALL') {
    filtered = filtered.filter(inv => inv.status === statusFilter);
  }

  if (guideFilter) {
    filtered = filtered.filter(inv => inv.guideId === guideFilter);
  }

  if (monthFilter) {
    filtered = filtered.filter(inv => inv.month === monthFilter);
  }

  if (filtered.length === 0) {
    container.innerHTML = `<p class="text-gray-500 dark:text-gray-400">${t('noInvoices')}</p>`;
    return;
  }

  container.innerHTML = filtered.map(inv => {
    const statusConfig = {
      MANAGER_REVIEW: {
        class: 'bg-amber-100 dark:bg-amber-900 text-amber-800 dark:text-amber-200',
        text: t('statusManagerReview')
      },
      PENDING_GUIDE_APPROVAL: {
        class: 'bg-blue-100 dark:bg-blue-900 text-blue-800 dark:text-blue-200',
        text: t('statusPendingGuideApproval')
      },
      WAITING_INVOICE_UPLOAD: {
        class: 'bg-purple-100 dark:bg-purple-900 text-purple-800 dark:text-purple-200',
        text: t('statusWaitingUpload')
      },
      UPLOAD_OVERDUE: {
        class: 'bg-orange-100 dark:bg-orange-900 text-orange-800 dark:text-orange-200',
        text: t('statusUploadOverdue')
      },
      APPROVED: {
        class: 'bg-green-100 dark:bg-green-900 text-green-800 dark:text-green-200',
        text: t('statusApproved')
      },
      REJECTED: {
        class: 'bg-red-100 dark:bg-red-900 text-red-800 dark:text-red-200',
        text: t('statusRejected')
      }
    };

    const status = statusConfig[inv.status] || {
      class: 'bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-200',
      text: inv.status
    };

    const totalNet = inv.totalSalary || 0;

    return `
      <div class="bg-white dark:bg-gray-800 rounded-lg shadow p-4 sm:p-6 hover:shadow-md transition-shadow">
        <div class="flex flex-col sm:flex-row sm:justify-between sm:items-start gap-3">
          <div class="flex-1">
            <div class="flex items-center gap-3 mb-2">
              <h3 class="text-lg font-semibold dark:text-white">${inv.guideName}</h3>
              <span class="px-3 py-1 rounded-full text-xs font-semibold ${status.class}">${status.text}</span>
              ${inv.accountingEmailSent === false ? `<span class="ml-2 inline-flex items-center px-2 py-1 rounded text-xs font-semibold bg-red-100 dark:bg-red-900 text-red-800 dark:text-red-200">⚠ ${t('accountingEmailPendingBadge')}</span>` : ''}
            </div>
            <p class="text-sm text-gray-600 dark:text-gray-400">${inv.month} · ${inv.tours.length} ${t('tours')}</p>
            <p class="text-2xl font-bold text-sky-600 dark:text-sky-400 mt-2">${totalNet.toFixed(2)}€</p>
            ${inv.status === 'UPLOAD_OVERDUE' && inv.uploadDeadline ? `
              <p class="text-xs text-orange-600 dark:text-orange-400 mt-1">
                ${t('overdueLabel')} ${new Date(inv.uploadDeadline.toDate()).toLocaleString(getLocale())}
              </p>
            ` : ''}
          </div>
          <button onclick="openEditModal('${inv.id}')" class="bg-sky-600 hover:bg-sky-700 text-white px-4 py-2 rounded font-semibold text-sm">
            ${t('viewEdit')}
          </button>
        </div>
      </div>
    `;
  }).join('');
}

window.openEditModal = async function (invoiceId) {
  const invoice = allInvoices.find(i => i.id === invoiceId);
  if (!invoice) return;

  currentInvoice = invoice;

  document.getElementById('modal-title').textContent = t('modalTitle');
  document.getElementById('modal-subtitle').textContent = `${invoice.guideName} - ${invoice.month}`;

  renderToursTable();
  updateModalTotal();

  // Comentarios rechazo si REJECTED
  const commentsSection = document.getElementById('guide-comments-section');
  const commentsTitle = commentsSection.querySelector('h4');
  if (commentsTitle) {
    commentsTitle.textContent = t('rejectionTitle');
  }

  if (invoice.status === 'REJECTED' && invoice.rejectionComments) {
    commentsSection.classList.remove('hidden');
    document.getElementById('guide-comments').textContent = invoice.rejectionComments;
  } else {
    commentsSection.classList.add('hidden');
  }

  // Sección de Verificación Manager si PENDING_MANAGER_VERIFICATION
  const verificationSection = document.getElementById('manager-verification-section');
  const rejectionField = document.getElementById('rejection-field');
  const rejectionComments = document.getElementById('rejection-comments');
  const approveBtn = document.getElementById('approve-invoice-btn');
  const rejectBtn = document.getElementById('reject-invoice-btn');
  const approveWithoutInvoiceBtn = ensureApproveWithoutInvoiceButton();
  const isPendingManagerVerification = invoice.status === 'PENDING_MANAGER_VERIFICATION';
  const canApproveWithoutInvoice =
    invoice.status === 'WAITING_INVOICE_UPLOAD' ||
    invoice.status === 'UPLOAD_OVERDUE' ||
    invoice.status === 'MANAGER_REVIEW' ||
    invoice.status === 'PENDING_GUIDE_APPROVAL';

  rejectionField.classList.add('hidden');
  rejectionComments.value = '';
  if (approveWithoutInvoiceBtn) {
    const approveWithoutInvoiceLabel = approveWithoutInvoiceBtn.querySelector('span');
    if (approveWithoutInvoiceLabel) {
      approveWithoutInvoiceLabel.textContent = t('approveWithoutInvoiceBtn');
    }
  }
  console.log('Invoice status:', invoice.status);

  if (isPendingManagerVerification || canApproveWithoutInvoice) {
    console.log('Showing verification section');
    verificationSection.classList.remove('hidden');
    verificationSection.style.display = 'block'; // Force display
    // En MANAGER_REVIEW y PENDING_GUIDE_APPROVAL la factura sigue siendo editable:
    // mantener tabla de tours visible y boton de enviar/actualizar a guia.
    const isEditableModeWithGodApprove =
      invoice.status === 'MANAGER_REVIEW' || invoice.status === 'PENDING_GUIDE_APPROVAL';

    // Mostrar total
    document.getElementById('verification-total').textContent = `${invoice.totalSalary.toFixed(2)}€`;

    const pdfButton = document.getElementById('verification-pdf-link');
    pdfButton.style.display = invoice.officialInvoicePdfUrl ? 'inline' : 'none';

    // Ocultar tabla de tours y botones de edición
    const toursContainer = document.getElementById('tours-table-container');
    if (toursContainer) toursContainer.style.display = isEditableModeWithGodApprove ? 'block' : 'none';

    document.getElementById('save-btn').style.display = isEditableModeWithGodApprove ? 'block' : 'none';
    document.getElementById('send-to-guide-btn').style.display = isEditableModeWithGodApprove ? 'block' : 'none';

    if (isPendingManagerVerification) {
      rejectBtn.style.display = 'flex';
      approveBtn.style.display = 'flex';
      if (approveWithoutInvoiceBtn) approveWithoutInvoiceBtn.style.display = 'none';
    } else {
      rejectBtn.style.display = 'none';
      approveBtn.style.display = 'none';
      if (approveWithoutInvoiceBtn) approveWithoutInvoiceBtn.style.display = 'flex';
    }
  } else {
    verificationSection.classList.add('hidden');

    // Mostrar tabla de tours y botones de edición
    const toursContainer = document.getElementById('tours-table-container');
    if (toursContainer) toursContainer.style.display = 'block';

    document.getElementById('save-btn').style.display = 'block';
    document.getElementById('send-to-guide-btn').style.display = 'block';
    rejectBtn.style.display = 'flex';
    approveBtn.style.display = 'flex';
    if (approveWithoutInvoiceBtn) approveWithoutInvoiceBtn.style.display = 'none';
  }

  // Botones
  const saveBtn = document.getElementById('save-btn');
  saveBtn.textContent = t('saveBtn');

  const refreshBtn = document.getElementById('refresh-report-btn');
  if (invoice.status === 'MANAGER_REVIEW' || invoice.status === 'REJECTED') {
    refreshBtn.style.display = 'block';
  } else {
    refreshBtn.style.display = 'none';
  }

  const sendBtn = document.getElementById('send-to-guide-btn');
  // Permitir editar si está en MANAGER_REVIEW, REJECTED o PENDING_GUIDE_APPROVAL
  if (
    invoice.status !== 'MANAGER_REVIEW' &&
    invoice.status !== 'REJECTED' &&
    invoice.status !== 'PENDING_GUIDE_APPROVAL'
  ) {
    sendBtn.disabled = true;
    sendBtn.classList.add('opacity-50', 'cursor-not-allowed');
    sendBtn.textContent = t('alreadySent');
  } else {
    sendBtn.disabled = false;
    sendBtn.classList.remove('opacity-50', 'cursor-not-allowed');

    // Si ya está enviada, cambiar texto a "Actualizar"
    if (invoice.status === 'PENDING_GUIDE_APPROVAL') {
      sendBtn.textContent = t('invoices.resendReport');
    } else {
      sendBtn.textContent = t('sendToGuideBtn');
    }
  }

  // Botón "Reenviar a contabilidad": visible en facturas APPROVED con PDF
  // (no aplica a aprobaciones en modo dios sin factura).
  // Estilo rojo si el último envío automático falló; azul si fue OK o legacy.
  const resendAccountingBtn = ensureResendAccountingButton();
  if (resendAccountingBtn) {
    const hasInvoicePdf = !!(invoice.officialInvoicePdfUrl || invoice.invoiceFileUrl || invoice.pdfDriveId);
    const isApprovedWithInvoice = invoice.status === 'APPROVED' && !invoice.approvedWithoutInvoice;
    const accountingFailed = invoice.accountingEmailSent === false;

    if (isApprovedWithInvoice && hasInvoicePdf) {
      const label = resendAccountingBtn.querySelector('span');
      if (label) label.textContent = t('resendAccountingBtn');

      resendAccountingBtn.className =
        'flex-1 border-2 px-4 py-3 rounded-lg font-semibold transition flex items-center justify-center gap-2 ' +
        (accountingFailed
          ? 'border-red-500 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-900/30'
          : 'border-blue-500 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-900/30');
      resendAccountingBtn.style.display = 'flex';
    } else {
      resendAccountingBtn.style.display = 'none';
    }
  }

  document.getElementById('edit-modal').classList.remove('hidden');
};

function renderToursTable() {
  const tbody = document.getElementById('tours-table-body');

  tbody.innerHTML = currentInvoice.tours.map((tour, index) => {
    const salary = tour.salario || tour.salarioCalculado || 0;

    return `
      <tr class="border-b dark:border-gray-700">
        <td class="px-3 py-2">
          <input type="date" value="${tour.fecha}" onchange="updateTourField(${index}, 'fecha', this.value)"
            class="w-full bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded px-2 py-1 text-sm dark:text-gray-300" />
        </td>
        <td class="px-3 py-2">
          <select onchange="updateTourField(${index}, 'slot', this.value)"
            class="w-full bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded px-2 py-1 text-sm dark:text-gray-300">
            <option value="MAÑANA"${tour.slot === 'MAÑANA' ? ' selected' : ''}>${t('morning')}</option>
            <option value="T1"${tour.slot === 'T1' ? ' selected' : ''}>T1</option>
            <option value="T2"${tour.slot === 'T2' ? ' selected' : ''}>T2</option>
            <option value="T3"${tour.slot === 'T3' ? ' selected' : ''}>T3</option>
            <option value="EXTRA"${tour.slot === 'EXTRA' ? ' selected' : ''}>EXTRA</option>
          </select>
        </td>
        <td class="px-3 py-2">
          <input type="text" value="${tour.tourDescription || tour.description || ''}"
            onchange="updateTourField(${index}, 'tourDescription', this.value)"
            class="w-full bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded px-2 py-1 text-sm dark:text-gray-300 ${tour.isExtra ? 'font-semibold text-emerald-600 dark:text-emerald-400' : ''}" />
        </td>
        <td class="px-3 py-2">
          <input type="number" min="0" value="${tour.numPax || 0}"
            onchange="updateTourField(${index}, 'numPax', parseInt(this.value))"
            class="w-20 text-center bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded px-2 py-1 text-sm dark:text-gray-300" />
        </td>
        <td class="px-3 py-2">
          <input type="number" step="0.01" min="0" value="${salary}"
            onchange="updateTourField(${index}, 'salario', parseFloat(this.value))"
            class="w-24 text-right bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded px-2 py-1 font-semibold text-sm dark:text-gray-300" />
        </td>
        <td class="px-3 py-2 text-center">
          ${tour.isExtra ? `
            <button onclick="deleteTour(${index})" class="text-red-600 hover:text-red-700 dark:text-red-400">
              <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/>
              </svg>
            </button>
          ` : ''}
        </td>
      </tr>
    `;
  }).join('');
}

window.updateTourField = function (index, field, value) {
  currentInvoice.tours[index][field] = value;
  if (field === 'salario') {
    updateModalTotal();
  }
};

window.deleteTour = function (index) {
  currentInvoice.tours.splice(index, 1);
  updateModalTotal();
  renderToursTable();
  showToast(t('invoices.lineDeleted'), 'success');
};

document.getElementById('add-extra-line').addEventListener('click', () => {
  currentInvoice.tours.push({
    fecha: currentInvoice.month + '-01',
    slot: 'EXTRA',
    tourDescription: t('extraConcept'),
    numPax: 0,
    salario: 0,
    isExtra: true
  });
  updateModalTotal();
  renderToursTable();
});

function updateModalTotal() {
  const total = currentInvoice.tours.reduce((sum, tour) => {
    return sum + (tour.salario || tour.salarioCalculado || 0);
  }, 0);

  currentInvoice.totalSalary = total;
  document.getElementById('modal-total').textContent = total.toFixed(2) + '€';
}

document.getElementById('save-btn').addEventListener('click', async () => {
  const saveBtn = document.getElementById('save-btn');
  saveBtn.disabled = true;
  saveBtn.textContent = t('saving');

  try {
    // Recalcular total neto antes de guardar
    currentInvoice.totalSalary = currentInvoice.tours.reduce((sum, tour) => {
      return sum + (tour.salario || tour.salarioCalculado || 0);
    }, 0);

    await updateDoc(doc(db, 'guide_invoices', currentInvoice.id), {
      tours: currentInvoice.tours,
      totalSalary: currentInvoice.totalSalary,
      baseImponible: deleteField(),
      iva: deleteField(),
      editedByManager: true,
      managerEditedAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    showToast(t('toastSaved'), 'success');
  } catch (error) {
    console.error('Error saving:', error);
    showToast(t('toastError'), 'error');
  } finally {
    saveBtn.disabled = false;
    saveBtn.textContent = t('saveBtn');
  }
});

document.getElementById('refresh-report-btn').addEventListener('click', async () => {
  if (!currentInvoice) return;

  const refreshBtn = document.getElementById('refresh-report-btn');
  refreshBtn.disabled = true;
  const originalText = refreshBtn.innerHTML;
  refreshBtn.textContent = t('invoices.refreshing');

  showToast(t('invoices.refreshingReport'), 'info');

  try {
    const refreshGuideInvoice = httpsCallable(functions, 'refreshGuideInvoice');
    const result = await refreshGuideInvoice({
      invoiceId: currentInvoice.id
    });

    if (result.data.success) {
      showToast(
        t('invoices.refreshSuccess').replace('{count}', result.data.count),
        'success'
      );
      // No cerramos el modal, sino que dejamos que onSnapshot de Firebase (o una recarga manual) 
      // actualice allInvoices y re-abrimos para ver los nuevos datos. 
      // En este caso, como allInvoices se actualiza vía onSnapshot, buscamos la nueva versión.
      setTimeout(() => {
        const updated = allInvoices.find(i => i.id === currentInvoice.id);
        if (updated) {
          currentInvoice = updated;
          renderToursTable();
          updateModalTotal();
        }
      }, 500);
    } else {
      showToast(result.data.message || t('invoices.noNewData'), 'info');
    }
  } catch (error) {
    console.error('Error refreshing report:', error);
    showToast(`${t('refreshError')}: ${error.message}`, 'error');
  } finally {
    refreshBtn.disabled = false;
    refreshBtn.innerHTML = originalText;
  }
});

document.getElementById('send-to-guide-btn').addEventListener('click', async () => {
  const sendBtn = document.getElementById('send-to-guide-btn');
  sendBtn.disabled = true;
  sendBtn.textContent = t('sending');

  showToast(t('sending'), 'info');

  try {
    const managerSendToGuide = httpsCallable(functions, 'managerSendToGuide');

    await managerSendToGuide({
      invoiceId: currentInvoice.id,
      tours: currentInvoice.tours,
      totalSalary: currentInvoice.totalSalary
    });

    showToast(t('toastSent'), 'success');
    document.getElementById('edit-modal').classList.add('hidden');
    currentInvoice = null;
  } catch (error) {
    console.error('Error sending to guide:', error);
    showToast(t('toastError') + ': ' + error.message, 'error');
  } finally {
    sendBtn.disabled = false;
    sendBtn.textContent = t('sendToGuideBtn');
  }
});

document.getElementById('close-modal').addEventListener('click', () => {
  document.getElementById('edit-modal').classList.add('hidden');
  currentInvoice = null;
});

// ================================
// Generación manual reportes mes anterior
// ================================
function getPreviousMonthString() {
  const now = new Date();
  let year = now.getUTCFullYear();
  let monthIndex = now.getUTCMonth() - 1; // mes anterior

  if (monthIndex < 0) {
    monthIndex = 11;
    year -= 1;
  }

  const month = String(monthIndex + 1).padStart(2, '0');
  return `${year}-${month}`;
}

function initGenerateInvoicesButton() {
  const generateBtn = document.getElementById('generate-invoices-btn');
  if (!generateBtn) return;

  generateBtn.addEventListener('click', async () => {
    generateBtn.disabled = true;
    const originalText = generateBtn.textContent;
    generateBtn.textContent = t('generatingPrevMonth');

    showToast(t('generatingPrevMonth'), 'info');

    try {
      const targetMonth = getPreviousMonthString();
      const manualGenerate = httpsCallable(functions, 'manualGenerateGuideInvoices');
      const result = await manualGenerate({ month: targetMonth });
      const data = result.data || {};

      const invoiceMonth = data.invoiceMonth || targetMonth;
      const generated = data.generated || 0;

      if (generated > 0) {
        const msg = t('toastGenerateSuccess')
          .replace('{month}', invoiceMonth)
          .replace('{count}', generated);
        showToast(msg, 'success');

        const monthFilter = document.getElementById('month-filter');
        if (monthFilter) {
          monthFilter.value = invoiceMonth;
        }
        renderInvoices();
      } else {
        const msg = t('toastGenerateNone').replace('{month}', invoiceMonth);
        showToast(msg, 'info');
      }
    } catch (error) {
      console.error('Error generating invoices:', error);
      showToast(t('toastError') + ': ' + (error.message || ''), 'error');
    } finally {
      generateBtn.disabled = false;
      generateBtn.textContent = t('generatePrevMonthBtn');
    }
  });
}

// ==========================================
// Aprobar Factura (Manager Verification)
// ==========================================
document.getElementById('verification-pdf-link').addEventListener('click', async (event) => {
  if (!currentInvoice) return;

  const pdfButton = event.currentTarget;
  pdfButton.disabled = true;
  showToast(t('downloadingPdf'), 'info');
  try {
    await downloadOfficialInvoice(currentInvoice.id);
  } catch (error) {
    console.error('Error downloading invoice:', error);
    showToast(t('toastError') + ': ' + error.message, 'error');
  } finally {
    pdfButton.disabled = false;
  }
});

document.getElementById('approve-invoice-btn').addEventListener('click', async () => {
  await approveCurrentInvoice({
    button: document.getElementById('approve-invoice-btn'),
    loadingText: t('invoices.approving'),
    loadingToast: t('invoices.approvingInvoice'),
    successToast: t('invoices.approveSuccess')
  });
});

ensureApproveWithoutInvoiceButton()?.addEventListener('click', async () => {
  if (!currentInvoice) return;

  const input = window.prompt(t('approveWithoutInvoiceConfirm'));
  if (input !== 'APROBAR') {
    return;
  }

  await approveCurrentInvoice({
    button: document.getElementById('approve-without-invoice-btn'),
    loadingText: t('approvingWithoutInvoice'),
    loadingToast: t('approvingWithoutInvoice'),
    successToast: t('approveWithoutInvoiceSuccess')
  });
});

// ==========================================
// Reenviar email a contabilidad (post-aprobación)
// ==========================================
ensureResendAccountingButton()?.addEventListener('click', async () => {
  if (!currentInvoice) return;
  const confirmed = window.confirm(t('resendAccountingConfirm'));
  if (!confirmed) return;

  const btn = document.getElementById('resend-accounting-btn');
  btn.disabled = true;
  const labelSpan = btn.querySelector('span');
  const originalText = labelSpan ? labelSpan.textContent : btn.textContent;
  if (labelSpan) labelSpan.textContent = t('resendingAccounting');

  try {
    const resendAccountingEmail = httpsCallable(functions, 'resendAccountingEmail');
    await resendAccountingEmail({ invoiceId: currentInvoice.id });
    showToast(t('resendAccountingSuccess'), 'success');
    document.getElementById('edit-modal').classList.add('hidden');
    currentInvoice = null;
  } catch (error) {
    console.error('Error resending accounting email:', error);
    showToast(`${t('resendAccountingError')}: ${error.message}`, 'error');
  } finally {
    btn.disabled = false;
    if (labelSpan) labelSpan.textContent = originalText;
  }
});

// ==========================================
// Rechazar Factura (Manager Verification)
// ==========================================
document.getElementById('reject-invoice-btn').addEventListener('click', async () => {
  if (!currentInvoice) return;

  // Mostrar campo de comentarios si está oculto
  const rejectionField = document.getElementById('rejection-field');
  if (rejectionField.classList.contains('hidden')) {
    rejectionField.classList.remove('hidden');
    document.getElementById('rejection-comments').focus();
    return;
  }

  // Validar comentarios
  const comments = document.getElementById('rejection-comments').value.trim();
  if (!comments || comments.length < 10) {
    showToast(t('invoices.rejectReasonRequired'), 'error');
    return;
  }

  const rejectBtn = document.getElementById('reject-invoice-btn');
  rejectBtn.disabled = true;
  const originalText = rejectBtn.textContent;
  rejectBtn.textContent = t('invoices.rejecting');

  showToast(t('invoices.rejectingInvoice'), 'info');

  try {
    const managerRejectInvoice = httpsCallable(functions, 'managerRejectInvoice');

    await managerRejectInvoice({
      invoiceId: currentInvoice.id,
      comments: comments
    });

    showToast(t('invoices.rejectSuccess'), 'success');
    document.getElementById('edit-modal').classList.add('hidden');
    currentInvoice = null;
  } catch (error) {
    console.error('Error rejecting invoice:', error);
    showToast(`${t('rejectError')}: ${error.message}`, 'error');
  } finally {
    rejectBtn.disabled = false;
    rejectBtn.textContent = originalText;
  }
});

function showToast(message, type) {
  const toast = document.getElementById('toast');
  toast.textContent = message;
  const typeClass =
    type === 'success'
      ? 'bg-green-600'
      : type === 'error'
        ? 'bg-red-600'
        : 'bg-blue-600';
  toast.className = `fixed bottom-4 right-4 px-6 py-3 rounded-lg shadow-lg text-white z-50 ${typeClass}`;
  toast.classList.remove('hidden');
  setTimeout(() => toast.classList.add('hidden'), 3000);
}

document.getElementById('logout-btn').addEventListener('click', async () => {
  await signOut(auth);
  window.location.href = '/login.html';
});

window.addEventListener('beforeunload', () => {
  if (invoicesUnsubscribe) invoicesUnsubscribe();
});

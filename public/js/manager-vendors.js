import { auth, db } from './firebase-config.js';
import { initManagerI18n, t } from './manager-i18n.js';
import { initMenu } from './manager-menu.js';

initMenu();
import {
  collection,
  addDoc,
  updateDoc,
  doc,
  getDocs,
  query,
  where,
  onSnapshot,
  serverTimestamp,
  writeBatch
} from 'firebase/firestore';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { getFunctions, httpsCallable } from 'firebase/functions';

const i18n = {
  es: {
    'vendors.createButton': 'Crear Vendor',
    'vendors.form.name': 'Nombre *',
    'vendors.form.cif': 'CIF',
    'vendors.form.address': 'Dirección',
    'vendors.form.email': 'Email',
    'vendors.form.cancel': 'Cancelar',
    'vendors.form.save': 'Guardar',
    'vendors.filters.month': 'Mes',
    'vendors.filters.all': 'Todos',
    'vendors.filters.year': 'Año',
    'vendors.filters.export': 'Exportar CSV',
    'vendors.loading': 'Cargando costes...',
    'vendors.costsEmptyTitle': 'No hay costes registrados para este vendedor',
    'vendors.costsEmptyDesc': 'Los costes aparecerán cuando los guías los registren',
    'vendors.table.date': 'Fecha',
    'vendors.table.slot': 'Slot',
    'vendors.table.guide': 'Guía',
    'vendors.table.pax': 'PAX',
    'vendors.table.amount': 'Importe',
    'vendors.table.ticket': 'Ticket',
    'vendors.emptyVendorsTitle': 'No hay vendors registrados',
    'vendors.emptyVendorsAction': 'Crear primer vendor',
    'vendors.costs': 'Costes',
    'vendors.edit': 'Editar',
    'vendors.delete': 'Eliminar',
    'vendors.order': 'Orden',
    'vendors.createTitle': 'Crear Vendor',
    'vendors.editTitle': 'Editar Vendor',
    'vendors.errorReorder': 'Error al reordenar vendors',
    'vendors.errorDeactivate': 'Error al desactivar vendor',
    'vendors.errorSave': 'Error al guardar vendor',
    'vendors.errorLoadingCosts': 'Error al cargar costes',
    'vendors.viewTicket': 'Ver ticket',
    'vendors.noTicket': 'Sin ticket',
    'vendors.noExportData': 'No hay datos para exportar',
    'vendors.csvExported': 'CSV exportado correctamente',
    'vendors.exportHeaders': 'Fecha,Slot,Guía,PAX,Importe,Ticket URL',
    'vendors.confirmTitle': 'Confirmar desactivación',
    'vendors.confirmAction': 'Desactivar',
    'vendors.confirmDeactivate': '¿Desactivar vendor "{name}"?',
    'vendors.deactivated': 'Vendor desactivado correctamente',
    'vendors.nameRequired': 'Nombre requerido',
    'vendors.updated': 'Vendor actualizado correctamente',
    'vendors.created': 'Vendor creado correctamente'
  },
  en: {
    'vendors.createButton': 'Create Vendor',
    'vendors.form.name': 'Name *',
    'vendors.form.cif': 'CIF',
    'vendors.form.address': 'Address',
    'vendors.form.email': 'Email',
    'vendors.form.cancel': 'Cancel',
    'vendors.form.save': 'Save',
    'vendors.filters.month': 'Month',
    'vendors.filters.all': 'All',
    'vendors.filters.year': 'Year',
    'vendors.filters.export': 'Export CSV',
    'vendors.loading': 'Loading costs...',
    'vendors.costsEmptyTitle': 'No costs registered for this vendor',
    'vendors.costsEmptyDesc': 'Costs will appear when guides register them',
    'vendors.table.date': 'Date',
    'vendors.table.slot': 'Slot',
    'vendors.table.guide': 'Guide',
    'vendors.table.pax': 'PAX',
    'vendors.table.amount': 'Amount',
    'vendors.table.ticket': 'Ticket',
    'vendors.emptyVendorsTitle': 'No vendors registered',
    'vendors.emptyVendorsAction': 'Create first vendor',
    'vendors.costs': 'Costs',
    'vendors.edit': 'Edit',
    'vendors.delete': 'Delete',
    'vendors.order': 'Order',
    'vendors.createTitle': 'Create Vendor',
    'vendors.editTitle': 'Edit Vendor',
    'vendors.errorReorder': 'Error reordering vendors',
    'vendors.errorDeactivate': 'Error deactivating vendor',
    'vendors.errorSave': 'Error saving vendor',
    'vendors.errorLoadingCosts': 'Error loading costs',
    'vendors.viewTicket': 'View ticket',
    'vendors.noTicket': 'No ticket',
    'vendors.noExportData': 'No data to export',
    'vendors.csvExported': 'CSV exported successfully',
    'vendors.exportHeaders': 'Date,Slot,Guide,PAX,Amount,Ticket URL',
    'vendors.confirmTitle': 'Confirm deactivation',
    'vendors.confirmAction': 'Deactivate',
    'vendors.confirmDeactivate': 'Deactivate vendor "{name}"?',
    'vendors.deactivated': 'Vendor deactivated successfully',
    'vendors.nameRequired': 'Name required',
    'vendors.updated': 'Vendor updated successfully',
    'vendors.created': 'Vendor created successfully'
  }
};

const monthNames = {
  es: ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
};

const getLang = () => (localStorage.getItem('lang') === 'es' ? 'es' : 'en');

// Usar configuración centralizada
const functionsInstance = getFunctions(undefined, 'us-central1');
const getVendorCostsFn = httpsCallable(functionsInstance, 'proxyGetVendorCosts');

let currentUser = null;
let vendorsUnsubscribe = null;
let editingVendorId = null;
let draggedVendor = null;
let currentVendorCosts = [];
let allVendorCosts = [];
let selectedVendorId = null;
let pendingDeactivateVendor = null;

onAuthStateChanged(auth, (user) => {
  if (user) {
    currentUser = user;
    initManagerI18n(i18n);
    loadVendors();
  } else {
    window.location.href = '/login.html';
  }
});

window.addEventListener('languagechange', () => {
  loadVendors();
  updateMonthFilterOptions();
  updateYearFilterOptions();
});

function updateMonthFilterOptions() {
  const monthSelect = document.getElementById('filter-month');
  if (!monthSelect) return;
  const selected = monthSelect.value || '';
  const options = monthNames[getLang()]
    .map((name, idx) => `<option value="${String(idx + 1).padStart(2, '0')}">${name}</option>`)
    .join('');
  const allLabel = t('vendors.filters.all');
  monthSelect.innerHTML = `<option value="">${allLabel}</option>${options}`;
  monthSelect.value = selected;
}

function updateYearFilterOptions() {
  const yearSelect = document.getElementById('filter-year');
  if (!yearSelect) return;

  const currentYear = new Date().getFullYear();
  const selected = yearSelect.value || '';
  let options = '';

  for (let year = 2025; year <= currentYear; year++) {
    const yearValue = year.toString();
    options += `<option value="${yearValue}">${yearValue}</option>`;
  }

  yearSelect.innerHTML = options;
  yearSelect.value = selected && Number(selected) >= 2025 && Number(selected) <= currentYear
    ? selected
    : currentYear.toString();
}

function setCurrentVendorCostFilters() {
  const now = new Date();
  const currentMonth = String(now.getMonth() + 1).padStart(2, '0');
  const currentYear = now.getFullYear().toString();
  const monthSelect = document.getElementById('filter-month');
  const yearSelect = document.getElementById('filter-year');

  if (monthSelect) {
    monthSelect.value = currentMonth;
  }

  if (yearSelect) {
    yearSelect.value = currentYear;
  }
}

document.getElementById('logout-btn').addEventListener('click', async () => {
  await signOut(auth);
});

function loadVendors() {
  const vendorsQuery = query(collection(db, 'vendors'), where('estado', '==', 'activo'));
  if (vendorsUnsubscribe) vendorsUnsubscribe();

  vendorsUnsubscribe = onSnapshot(vendorsQuery, (snapshot) => {
    const vendorsList = document.getElementById('vendors-list');
    vendorsList.innerHTML = '';

    if (snapshot.empty) {
      vendorsList.innerHTML = `<div class="col-span-full text-center py-12"><p class="text-gray-500 dark:text-gray-400">${t('vendors.emptyVendorsTitle')}</p><button onclick="showCreateVendorModal()" class="mt-4 bg-emerald-600 text-white px-4 py-2 rounded-lg">${t('vendors.emptyVendorsAction')}</button></div>`;
      updateVendorCount();
      return;
    }

    const vendors = snapshot.docs
      .map(doc => ({ id: doc.id, ...doc.data() }))
      .sort((a, b) => a.orden - b.orden);

    vendors.forEach(vendor => {
      vendorsList.appendChild(createVendorCard(vendor));
    });

    updateVendorCount();
  });
}

function createVendorCard(vendor) {
  const card = document.createElement('div');
  card.className = 'bg-white dark:bg-gray-800 p-5 rounded-2xl shadow-lg hover:shadow-xl transition-all border border-gray-200 dark:border-gray-700';
  card.draggable = true;
  card.dataset.vendorId = vendor.id;

  card.addEventListener('dragstart', handleDragStart);
  card.addEventListener('dragover', handleDragOver);
  card.addEventListener('drop', handleDrop);
  card.addEventListener('dragend', handleDragEnd);

  card.innerHTML = `
    <div class="flex items-start gap-3 mb-3">
      <svg class="w-6 h-6 text-gray-400 cursor-move flex-shrink-0 mt-1" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 12h16M4 18h16"></path>
      </svg>
      <h3 class="font-bold text-lg text-gray-900 dark:text-white flex-1">${vendor.nombre}</h3>
    </div>
    
    <div class="space-y-2 text-sm text-gray-600 dark:text-gray-400 mb-4">
      ${vendor.cif ? `<p class="flex items-center gap-2"><span>🆔</span>${vendor.cif}</p>` : ''}
      ${vendor.direccion ? `<p class="flex items-center gap-2"><span>📍</span>${vendor.direccion}</p>` : ''}
      ${vendor.email ? `<p class="flex items-center gap-2"><span>📧</span>${vendor.email}</p>` : ''}
      <p class="text-xs text-gray-500 dark:text-gray-500 mt-2">${t('vendors.order')}: ${vendor.orden}</p>
    </div>
    
    <div class="flex gap-2 pt-3 border-t border-gray-200 dark:border-gray-700">
      <button onclick="viewVendorCosts('${vendor.id}', '${vendor.nombre.replace(/'/g, "\\'")}', '${vendor.cif || ''}', '${vendor.direccion || ''}', '${vendor.email || ''}')" class="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-900/20 dark:hover:bg-emerald-900/40 rounded-lg text-emerald-600 dark:text-emerald-400 font-medium transition-colors">
        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 14l6-6m-5.5.5h.01m4.99 5h.01M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16l3.5-2 3.5 2 3.5-2 3.5 2zM10 8.5a.5.5 0 11-1 0 .5.5 0 011 0zm5 5a.5.5 0 11-1 0 .5.5 0 011 0z"></path>
        </svg>
        <span class="hidden sm:inline">${t('vendors.costs')}</span>
      </button>
      <button onclick="editVendor('${vendor.id}')" class="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-50 hover:bg-blue-100 dark:bg-blue-900/20 dark:hover:bg-blue-900/40 rounded-lg text-blue-600 dark:text-blue-400 font-medium transition-colors">
        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"></path>
        </svg>
        <span class="hidden sm:inline">${t('vendors.edit')}</span>
      </button>
      <button onclick="deactivateVendor('${vendor.id}', '${vendor.nombre.replace(/'/g, "\\'")}') " class="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-red-50 hover:bg-red-100 dark:bg-red-900/20 dark:hover:bg-red-900/40 rounded-lg text-red-600 dark:text-red-400 font-medium transition-colors">
        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"></path>
        </svg>
        <span class="hidden sm:inline">${t('vendors.delete')}</span>
      </button>
    </div>
  `;

  return card;
}

// DRAG & DROP
function handleDragStart(e) {
  draggedVendor = this.dataset.vendorId;
  this.style.opacity = '0.4';
}

function handleDragOver(e) {
  if (e.preventDefault) e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  return false;
}

function handleDrop(e) {
  if (e.stopPropagation) e.stopPropagation();

  const targetVendorId = this.dataset.vendorId;
  if (draggedVendor !== targetVendorId) {
    reorderVendors(draggedVendor, targetVendorId);
  }

  return false;
}

function handleDragEnd() {
  this.style.opacity = '1';
}

async function reorderVendors(draggedId, targetId) {
  try {
    const vendorsSnapshot = await getDocs(query(collection(db, 'vendors'), where('estado', '==', 'activo')));
    const vendors = vendorsSnapshot.docs
      .map(doc => ({ id: doc.id, ...doc.data() }))
      .sort((a, b) => a.orden - b.orden);

    const draggedIndex = vendors.findIndex(v => v.id === draggedId);
    const targetIndex = vendors.findIndex(v => v.id === targetId);

    const [removed] = vendors.splice(draggedIndex, 1);
    vendors.splice(targetIndex, 0, removed);

    const batch = writeBatch(db);
    vendors.forEach((vendor, index) => {
      batch.update(doc(db, 'vendors', vendor.id), { orden: index });
    });

    await batch.commit();
  } catch (error) {
    console.error('Error reordering:', error);
    alert(t('vendors.errorReorder'));
  }
}

// MODAL VENDOR
window.showCreateVendorModal = function () {
  editingVendorId = null;
  document.getElementById('modal-title').textContent = t('vendors.createTitle');
  document.getElementById('vendor-form').reset();
  document.getElementById('vendor-modal').classList.remove('hidden');
};

window.closeVendorModal = function () {
  document.getElementById('vendor-modal').classList.add('hidden');
  editingVendorId = null;
};

window.editVendor = async function (vendorId) {
  editingVendorId = vendorId;
  const vendorDoc = await getDocs(query(collection(db, 'vendors'), where('__name__', '==', vendorId)));
  const vendor = vendorDoc.docs[0].data();

  document.getElementById('modal-title').textContent = t('vendors.editTitle');
  document.getElementById('nombre').value = vendor.nombre;
  document.getElementById('cif').value = vendor.cif || '';
  document.getElementById('direccion').value = vendor.direccion || '';
  document.getElementById('email').value = vendor.email || '';

  document.getElementById('vendor-modal').classList.remove('hidden');
};

window.deactivateVendor = function (vendorId, nombre) {
  pendingDeactivateVendor = { id: vendorId, nombre };
  document.getElementById('confirm-message').textContent = t('vendors.confirmDeactivate').replace('{name}', nombre);
  document.getElementById('confirm-modal').classList.remove('hidden');

  document.getElementById('confirm-action-btn').onclick = async () => {
    try {
      await updateDoc(doc(db, 'vendors', pendingDeactivateVendor.id), {
        estado: 'inactivo',
        updatedAt: serverTimestamp()
      });
      showToast(t('vendors.deactivated'));
      closeConfirmModal();
    } catch (error) {
      console.error('Error:', error);
      showToast(t('vendors.errorDeactivate'), 'error');
    }
  };
};

window.closeConfirmModal = function () {
  document.getElementById('confirm-modal').classList.add('hidden');
  pendingDeactivateVendor = null;
};

// FORM SUBMIT
document.getElementById('vendor-form').addEventListener('submit', async (e) => {
  e.preventDefault();

  const nombre = document.getElementById('nombre').value.trim();
  const cif = document.getElementById('cif').value.trim() || null;
  const direccion = document.getElementById('direccion').value.trim() || null;
  const email = document.getElementById('email').value.trim() || null;

  if (!nombre) {
    showToast(t('vendors.nameRequired'), 'error');
    return;
  }

  try {
    if (editingVendorId) {
      await updateDoc(doc(db, 'vendors', editingVendorId), {
        nombre,
        cif,
        direccion,
        email,
        updatedAt: serverTimestamp()
      });
      showToast(t('vendors.updated'));
    } else {
      const vendorsSnapshot = await getDocs(query(collection(db, 'vendors'), where('estado', '==', 'activo')));
      const maxOrden = vendorsSnapshot.empty ? -1 : Math.max(...vendorsSnapshot.docs.map(doc => doc.data().orden));

      await addDoc(collection(db, 'vendors'), {
        nombre,
        cif,
        direccion,
        email,
        orden: maxOrden + 1,
        estado: 'activo',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      showToast(t('vendors.created'));
    }

    closeVendorModal();
  } catch (error) {
    console.error('Error:', error);
    showToast(t('vendors.errorSave'), 'error');
  }
});

// VENDOR COSTS
window.viewVendorCosts = async function (vendorId, nombre, cif, direccion, email) {
  selectedVendorId = vendorId;
  updateMonthFilterOptions();
  updateYearFilterOptions();
  setCurrentVendorCostFilters();

  document.getElementById('costs-vendor-name').textContent = nombre;
  document.getElementById('costs-vendor-cif').textContent = cif ? `CIF: ${cif}` : '';
  document.getElementById('costs-vendor-direccion').textContent = direccion ? `📍 ${direccion}` : '';
  document.getElementById('costs-vendor-email').textContent = email ? `📧 ${email}` : '';

  document.getElementById('costs-modal').classList.remove('hidden');
  loadVendorCosts();
};

window.closeCostsModal = function () {
  document.getElementById('costs-modal').classList.add('hidden');
  selectedVendorId = null;
  allVendorCosts = [];
  currentVendorCosts = [];
};

async function loadVendorCosts() {
  document.getElementById('costs-loading').classList.remove('hidden');
  document.getElementById('costs-table-container').classList.add('hidden');
  document.getElementById('costs-cards-container').classList.add('hidden');
  document.getElementById('costs-empty').classList.add('hidden');

  try {
    const vendorName = document.getElementById('costs-vendor-name').textContent;
    const result = await getVendorCostsFn({ vendorName });
    const data = result.data || {};
    allVendorCosts = data.costs || [];
    filterCosts();

  } catch (error) {
    console.error('Error loading costs:', error);
    showToast(`${t('vendors.errorLoadingCosts')}: ${error.message}`, 'error');
    document.getElementById('costs-loading').classList.add('hidden');
    document.getElementById('costs-empty').classList.remove('hidden');
  }
}

window.filterCosts = function () {
  const month = document.getElementById('filter-month').value;
  const year = document.getElementById('filter-year').value;

  currentVendorCosts = allVendorCosts.filter(cost => {
    if (month && !cost.fecha.includes(`-${month}-`)) return false;
    if (year && !cost.fecha.startsWith(year)) return false;
    return true;
  });

  renderCosts();
};

function renderCosts() {
  document.getElementById('costs-loading').classList.add('hidden');

  if (currentVendorCosts.length === 0) {
    document.getElementById('costs-table-container').classList.add('hidden');
    document.getElementById('costs-cards-container').classList.add('hidden');
    document.getElementById('costs-empty').classList.remove('hidden');
    document.getElementById('costs-total').textContent = '0.00 €';
    return;
  }

  document.getElementById('costs-empty').classList.add('hidden');
  document.getElementById('costs-table-container').classList.remove('hidden');
  document.getElementById('costs-cards-container').classList.remove('hidden');

  // Table desktop
  const tbody = document.getElementById('costs-table-body');
  tbody.innerHTML = '';

  currentVendorCosts.forEach(cost => {
    const row = document.createElement('tr');
    row.className = 'hover:bg-gray-50 dark:hover:bg-gray-700/50';
    row.innerHTML = `
      <td class="px-4 py-3 text-sm text-gray-900 dark:text-white">${formatDate(cost.fecha)}</td>
      <td class="px-4 py-3 text-sm text-gray-900 dark:text-white">${cost.slot}</td>
      <td class="px-4 py-3 text-sm text-gray-900 dark:text-white">${cost.guideName}</td>
      <td class="px-4 py-3 text-sm text-gray-900 dark:text-white">${cost.numPax}</td>
      <td class="px-4 py-3 text-sm font-semibold text-gray-900 dark:text-white">${parseFloat(cost.importe).toFixed(2)} €</td>
      <td class="px-4 py-3 text-sm">
        ${cost.ticketUrl ? `<a href="${cost.ticketUrl}" target="_blank" class="text-blue-600 hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300 underline">${t('vendors.viewTicket')}</a>` : `<span class="text-gray-400">${t('vendors.noTicket')}</span>`}
      </td>
    `;
    tbody.appendChild(row);
  });

  // Cards mobile
  const cardsContainer = document.getElementById('costs-cards-container');
  cardsContainer.innerHTML = '';

  currentVendorCosts.forEach(cost => {
    const card = document.createElement('div');
    card.className = 'bg-gray-50 dark:bg-gray-700/50 rounded-lg p-4 space-y-2';
    card.innerHTML = `
      <div class="flex justify-between items-start">
        <div>
          <p class="font-semibold text-gray-900 dark:text-white">${formatDate(cost.fecha)}</p>
          <p class="text-sm text-gray-600 dark:text-gray-400">${cost.slot} • ${cost.guideName}</p>
        </div>
        <span class="text-lg font-bold text-gray-900 dark:text-white">${parseFloat(cost.importe).toFixed(2)} €</span>
      </div>
      <div class="flex justify-between items-center pt-2 border-t border-gray-200 dark:border-gray-600">
        <span class="text-sm text-gray-600 dark:text-gray-400">${cost.numPax} PAX</span>
        ${cost.ticketUrl ? `<a href="${cost.ticketUrl}" target="_blank" class="text-sm text-blue-600 hover:text-blue-800 dark:text-blue-400 underline">${t('vendors.viewTicket')}</a>` : `<span class="text-sm text-gray-400">${t('vendors.noTicket')}</span>`}
      </div>
    `;
    cardsContainer.appendChild(card);
  });

  // Calculate total
  const total = currentVendorCosts.reduce((sum, cost) => sum + parseFloat(cost.importe || 0), 0);
  document.getElementById('costs-total').textContent = total.toFixed(2) + ' €';
}

window.exportCostsCSV = function () {
  if (currentVendorCosts.length === 0) {
    showToast(t('vendors.noExportData'), 'error');
    return;
  }

  const vendorName = document.getElementById('costs-vendor-name').textContent;
  const csvRows = [];

  csvRows.push(t('vendors.exportHeaders'));

  currentVendorCosts.forEach(cost => {
    csvRows.push([
      cost.fecha,
      cost.slot,
      cost.guideName,
      cost.numPax,
      parseFloat(cost.importe).toFixed(2),
      cost.ticketUrl || ''
    ].join(','));
  });

  const total = currentVendorCosts.reduce((sum, cost) => sum + parseFloat(cost.importe || 0), 0);
  csvRows.push('');
  csvRows.push(`TOTAL,,,,${total.toFixed(2)},`);

  const csvContent = csvRows.join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `costes_${vendorName.replace(/\s+/g, '_')}_${new Date().toISOString().split('T')[0]}.csv`;
  link.click();

  showToast(t('vendors.csvExported'));
};

function formatDate(dateStr) {
  const [year, month, day] = dateStr.split('-');
  return `${day}/${month}/${year}`;
}

function showToast(message, type = 'success') {
  const toast = document.createElement('div');
  toast.className = `fixed bottom-4 right-4 px-6 py-3 rounded-lg shadow-lg text-white font-medium z-50 ${type === 'error' ? 'bg-red-600' : 'bg-emerald-600'
    }`;
  toast.textContent = message;
  document.body.appendChild(toast);

  setTimeout(() => {
    toast.remove();
  }, 3000);
}

// Dark mode toggle
document.getElementById('theme-toggle')?.addEventListener('click', () => {
  document.documentElement.classList.toggle('dark');
  localStorage.setItem('darkMode', document.documentElement.classList.contains('dark'));
});

// Load dark mode preference
if (localStorage.getItem('darkMode') === 'true') {
  document.documentElement.classList.add('dark');
}

// Update vendor count
function updateVendorCount() {
  const vendorsList = document.getElementById('vendors-list');
  if (!vendorsList) return;

  const count = vendorsList.children.length;
  const countElement = document.getElementById('vendor-count');
  if (countElement) {
    countElement.textContent = count;
  }
}

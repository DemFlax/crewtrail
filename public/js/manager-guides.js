import { auth, db } from './firebase-config.js';
import { initManagerI18n, t } from './manager-i18n.js';
import { initMenu } from './manager-menu.js';

initMenu();
import {
  collection,
  addDoc,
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

const i18n = {
  es: {
    'guides.title': 'Lista de Guías',
    'guides.countLabel': 'guías',
    'guides.createButton': 'Crear Guía',
    'guides.form.name': 'Nombre *',
    'guides.form.email': 'Email *',
    'guides.form.phone': 'Teléfono *',
    'guides.form.dni': 'DNI *',
    'guides.form.address': 'Dirección',
    'guides.form.bank': 'Cuenta Bancaria',
    'guides.form.defaultDisponibilidadLabel': 'Calendario cerrado por defecto (el guía abre sus propios slots)',
    'guides.form.defaultDisponibilidadHelp': 'Si está activado, los nuevos turnos se crean como NO_DISPONIBLE.',
    'guides.form.cancel': 'Cancelar',
    'guides.form.save': 'Guardar',
    'guides.emptyTitle': 'No hay guías registrados',
    'guides.emptyAction': 'Crear primer guía',
    'guides.viewAs': 'Ver como',
    'guides.edit': 'Editar',
    'guides.delete': 'Eliminar',
    'guides.noPhone': 'Sin teléfono',
    'guides.createTitle': 'Crear Guía',
    'guides.saveTitle': 'Guardar Cambios',
    'guides.saving': 'Guardando...',
    'guides.deleting': 'Eliminando guía...',
    'guides.notFound': 'Guía no encontrado',
    'guides.loadError': 'Error al cargar guía',
    'guides.existsError': 'Error: Ya existe un guía con ese email (activo)',
    'guides.reactivated': 'Guía reactivado correctamente',
    'guides.created': 'Guía creado correctamente',
    'guides.updated': 'Guía actualizado correctamente',
    'guides.saveError': 'Error al guardar guía',
    'guides.deleted': 'Guía eliminado correctamente',
    'guides.deleteError': 'Error al eliminar guía'
  },
  en: {
    'guides.title': 'Guides List',
    'guides.countLabel': 'guides',
    'guides.createButton': 'Create Guide',
    'guides.form.name': 'Name *',
    'guides.form.email': 'Email *',
    'guides.form.phone': 'Phone *',
    'guides.form.dni': 'ID *',
    'guides.form.address': 'Address',
    'guides.form.bank': 'Bank Account',
    'guides.form.defaultDisponibilidadLabel': 'Calendar closed by default (the guide opens their own slots)',
    'guides.form.defaultDisponibilidadHelp': 'If enabled, new shifts are created as NO_DISPONIBLE.',
    'guides.form.cancel': 'Cancel',
    'guides.form.save': 'Save',
    'guides.emptyTitle': 'No guides registered',
    'guides.emptyAction': 'Create first guide',
    'guides.viewAs': 'View as',
    'guides.edit': 'Edit',
    'guides.delete': 'Delete',
    'guides.noPhone': 'No phone',
    'guides.createTitle': 'Create Guide',
    'guides.saveTitle': 'Save Changes',
    'guides.saving': 'Saving...',
    'guides.deleting': 'Deleting guide...',
    'guides.notFound': 'Guide not found',
    'guides.loadError': 'Error loading guide',
    'guides.existsError': 'Error: A guide with that email already exists (active)',
    'guides.reactivated': 'Guide reactivated successfully',
    'guides.created': 'Guide created successfully',
    'guides.updated': 'Guide updated successfully',
    'guides.saveError': 'Error saving guide',
    'guides.deleted': 'Guide deleted successfully',
    'guides.deleteError': 'Error deleting guide'
  }
};

// Auto dark mode detection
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

let currentUser = null;
let guidesUnsubscribe = null;

onAuthStateChanged(auth, (user) => {
  if (user) {
    currentUser = user;
    initManagerI18n(i18n);
    loadGuides();
  } else {
    window.location.href = '/login.html';
  }
});

window.addEventListener('languagechange', () => {
  loadGuides();
});

function loadGuides() {
  const guidesQuery = query(collection(db, 'guides'), where('estado', '==', 'activo'));
  if (guidesUnsubscribe) guidesUnsubscribe();

  guidesUnsubscribe = onSnapshot(guidesQuery, (snapshot) => {
    const guidesList = document.getElementById('guides-list');
    guidesList.innerHTML = '';

    if (snapshot.empty) {
      guidesList.innerHTML = `
        <div class="col-span-full text-center py-12">
          <svg class="w-16 h-16 text-gray-400 dark:text-gray-600 mx-auto mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z"/>
          </svg>
          <p class="text-gray-500 dark:text-gray-400 text-sm">${t('guides.emptyTitle')}</p>
          <button onclick="showCreateGuideModal()" class="mt-4 bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-lg text-sm font-medium transition">
            ${t('guides.emptyAction')}
          </button>
        </div>
      `;
      updateGuidesCount();
      return;
    }

    snapshot.forEach((docSnap) => {
      const guide = docSnap.data();
      guidesList.appendChild(createGuideCard(docSnap.id, guide));
    });

    updateGuidesCount();
  });
}

function createGuideCard(id, guide) {
  const card = document.createElement('div');
  card.className = 'guide-card bg-white dark:bg-gray-800 p-5 rounded-2xl shadow-lg hover:shadow-xl transition-all border border-gray-200 dark:border-gray-700 flex flex-col gap-4';
  card.innerHTML = `
    <div class="flex items-start gap-3">
      <svg class="w-6 h-6 text-gray-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5.121 17.804A10.97 10.97 0 0112 15c2.5 0 4.847.82 6.879 2.196M15 11a3 3 0 10-6 0 3 3 0 006 0z" />
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4a9 9 0 100 18 9 9 0 000-18z" />
      </svg>
      <div class="flex-1 min-w-0">
        <h3 class="font-bold text-lg sm:text-xl truncate text-gray-900 dark:text-white mb-2">${guide.nombre}</h3>
        <div class="space-y-1 text-sm text-gray-600 dark:text-gray-400">
          ${guide.email ? `<p class="flex items-center gap-2 truncate"><svg class="w-4 h-4 text-sky-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M16 12H8m8 0l-3-3m3 3l-3 3m3-10H8m8 0l-3-3m3 3l-3 3m-5 8h10a2 2 0 002-2V7a2 2 0 00-2-2H7a2 2 0 00-2 2v11a2 2 0 002 2z"/></svg>${guide.email}</p>` : ''}
          ${guide.dni ? `<p class="flex items-center gap-2"><svg class="w-4 h-4 text-purple-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"/></svg>${guide.dni}</p>` : ''}
          <p class="flex items-center gap-2"><svg class="w-4 h-4 text-emerald-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 5h2l1 5h10l1-5h2M5 21h14M10 9V7h4v2"/></svg>${guide.telefono || t('guides.noPhone')}</p>
          ${guide.cuenta_bancaria ? `<p class="flex items-center gap-2 truncate"><svg class="w-4 h-4 text-amber-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17 9V7a2 2 0 00-2-2H9a2 2 0 00-2 2v2m10 0H7m10 0v6a2 2 0 01-2 2H9a2 2 0 01-2-2V9m10 0H7"/></svg>${guide.cuenta_bancaria}</p>` : ''}
        </div>
      </div>
    </div>

    <div class="flex flex-col sm:flex-row gap-2 border-t border-gray-200 dark:border-gray-700 pt-3">
      <button onclick="window.impersonateGuide('${id}')" class="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-purple-50 hover:bg-purple-100 dark:bg-purple-900/20 dark:hover:bg-purple-900/40 rounded-lg text-purple-600 dark:text-purple-400 font-medium transition-colors">
        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/>
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/>
        </svg>
        <span class="hidden sm:inline">${t('guides.viewAs')}</span>
      </button>
      <button onclick="window.editGuide('${id}')" class="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-sky-50 hover:bg-sky-100 dark:bg-sky-900/20 dark:hover:bg-sky-900/40 rounded-lg text-sky-600 dark:text-sky-400 font-medium transition-colors">
        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"></path>
        </svg>
        <span class="hidden sm:inline">${t('guides.edit')}</span>
      </button>
      <button onclick="window.deleteGuide('${id}')" class="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-red-50 hover:bg-red-100 dark:bg-red-900/20 dark:hover:bg-red-900/40 rounded-lg text-red-600 dark:text-red-400 font-medium transition-colors">
        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"></path>
        </svg>
        <span class="hidden sm:inline">${t('guides.delete')}</span>
      </button>
    </div>
  `;
  return card;
}

// ✅ NUEVA FUNCIÓN: Impersonar guía
window.impersonateGuide = (guideId) => {
  window.location.href = `/guide.html?impersonate=${guideId}`;
};

function ensureDefaultDisponibilidadField() {
  const form = document.getElementById('guide-form');
  if (!form) return null;

  let fieldContainer = document.getElementById('default-disponibilidad-field');

  if (!fieldContainer) {
    fieldContainer = document.createElement('div');
    fieldContainer.id = 'default-disponibilidad-field';
    fieldContainer.className = 'rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40 p-3';
    fieldContainer.innerHTML = `
      <label for="default-disponibilidad-closed" class="flex items-start gap-3 cursor-pointer">
        <input
          id="default-disponibilidad-closed"
          type="checkbox"
          class="mt-1 h-4 w-4 rounded border-gray-300 text-emerald-600 focus:ring-emerald-500 dark:border-gray-600 dark:bg-gray-700"
        >
        <span data-default-disponibilidad-label class="text-sm font-medium text-gray-800 dark:text-gray-200"></span>
      </label>
      <p data-default-disponibilidad-help class="mt-2 text-xs text-gray-600 dark:text-gray-400"></p>
    `;

    const submitButton = form.querySelector('button[type="submit"]');
    const actionsContainer = submitButton ? submitButton.closest('div') : null;
    if (actionsContainer && actionsContainer.parentElement === form) {
      form.insertBefore(fieldContainer, actionsContainer);
    } else {
      form.appendChild(fieldContainer);
    }
  }

  const labelEl = fieldContainer.querySelector('[data-default-disponibilidad-label]');
  const helpEl = fieldContainer.querySelector('[data-default-disponibilidad-help]');
  if (labelEl) labelEl.textContent = t('guides.form.defaultDisponibilidadLabel');
  if (helpEl) helpEl.textContent = t('guides.form.defaultDisponibilidadHelp');

  return fieldContainer.querySelector('#default-disponibilidad-closed');
}

window.showCreateGuideModal = () => {
  const modal = document.getElementById('guide-modal');
  const form = document.getElementById('guide-form');

  modal.classList.remove('hidden');
  form.reset();

  document.getElementById('modal-title').textContent = t('guides.createTitle');
  document.getElementById('email').disabled = false;
  document.getElementById('dni').disabled = false;
  form.dataset.mode = 'create';
  delete form.dataset.guideId;

  const defaultDisponibilidadCheckbox = ensureDefaultDisponibilidadField();
  if (defaultDisponibilidadCheckbox) defaultDisponibilidadCheckbox.checked = false;

  const submitBtn = form.querySelector('button[type="submit"]');
  submitBtn.textContent = t('guides.createTitle');
};

window.editGuide = async (guideId) => {
  const modal = document.getElementById('guide-modal');
  modal.classList.remove('hidden');

  await new Promise(resolve => setTimeout(resolve, 0));

  try {
    const guideDoc = await getDoc(doc(db, 'guides', guideId));
    if (!guideDoc.exists()) {
      showToast(t('guides.notFound'), 'error');
      return;
    }

    const guide = guideDoc.data();
    const form = document.getElementById('guide-form');
    const defaultDisponibilidadCheckbox = ensureDefaultDisponibilidadField();

    document.getElementById('modal-title').textContent = t('guides.saveTitle');
    document.getElementById('nombre').value = guide.nombre || '';
    document.getElementById('email').value = guide.email || '';
    document.getElementById('telefono').value = guide.telefono || '';
    document.getElementById('direccion').value = guide.direccion || '';
    document.getElementById('dni').value = guide.dni || '';
    document.getElementById('cuenta_bancaria').value = guide.cuenta_bancaria || '';

    document.getElementById('email').disabled = true;
    document.getElementById('dni').disabled = true;
    if (defaultDisponibilidadCheckbox) {
      defaultDisponibilidadCheckbox.checked = guide.defaultDisponibilidad === 'NO_DISPONIBLE';
    }

    form.dataset.mode = 'edit';
    form.dataset.guideId = guideId;

    const submitBtn = form.querySelector('button[type="submit"]');
    submitBtn.textContent = t('guides.saveTitle');
  } catch (error) {
    console.error('Error loading guide:', error);
    showToast(t('guides.loadError'), 'error');
  }
};

window.closeGuideModal = () => {
  document.getElementById('guide-modal').classList.add('hidden');
  document.getElementById('guide-form').reset();
};

document.getElementById('guide-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const submitBtn = e.target.querySelector('button[type="submit"]');
  const originalText = submitBtn.textContent;
  submitBtn.disabled = true;
  submitBtn.textContent = t('guides.saving');

  try {
    const defaultDisponibilidadClosed = document.getElementById('default-disponibilidad-closed')?.checked === true;
    const formData = {
      nombre: document.getElementById('nombre').value.trim(),
      email: document.getElementById('email').value.trim().toLowerCase(),
      telefono: document.getElementById('telefono').value.trim(),
      direccion: document.getElementById('direccion').value.trim(),
      dni: document.getElementById('dni').value.trim().toUpperCase(),
      cuenta_bancaria: document.getElementById('cuenta_bancaria').value.trim(),
      defaultDisponibilidad: defaultDisponibilidadClosed ? 'NO_DISPONIBLE' : 'LIBRE',
      estado: 'activo',
      updatedAt: serverTimestamp()
    };

    const mode = e.target.dataset.mode;

    if (mode === 'create') {
      const existingQuery = query(collection(db, 'guides'), where('email', '==', formData.email));
      const existingDocs = await getDocs(existingQuery);

      if (!existingDocs.empty) {
        const existingDoc = existingDocs.docs[0];
        const existingGuide = existingDoc.data();

        if (existingGuide.estado === 'activo') {
          showToast(t('guides.existsError'), 'error');
          submitBtn.disabled = false;
          submitBtn.textContent = originalText;
          return;
        } else {
          formData.reactivatedAt = serverTimestamp();
          await updateDoc(doc(db, 'guides', existingDoc.id), formData);
          showToast(t('guides.reactivated'), 'success');
          window.closeGuideModal();
          submitBtn.disabled = false;
          submitBtn.textContent = originalText;
          return;
        }
      }

      formData.createdAt = serverTimestamp();
      await addDoc(collection(db, 'guides'), formData);
      showToast(t('guides.created'), 'success');

    } else if (mode === 'edit') {
      const guideId = e.target.dataset.guideId;
      await updateDoc(doc(db, 'guides', guideId), formData);
      showToast(t('guides.updated'), 'success');
    }

    window.closeGuideModal();

  } catch (error) {
    console.error('Error saving guide:', error);
    showToast(error.message || t('guides.saveError'), 'error');
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = originalText;
  }
});

window.deleteGuide = async (guideId) => {
  showToast(t('guides.deleting'), 'info');
  try {
    await updateDoc(doc(db, 'guides', guideId), {
      estado: 'inactivo',
      updatedAt: serverTimestamp()
    });
  showToast(t('guides.deleted'), 'success');
  } catch (error) {
    console.error('Error deleting guide:', error);
    showToast(t('guides.deleteError'), 'error');
  }
};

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

function updateGuidesCount() {
  const count = document.getElementById('guides-list').children.length;
  const countEl = document.getElementById('guides-count');
  if (countEl) countEl.textContent = count;
}

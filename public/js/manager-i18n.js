const COMMON = {
  es: {
    'nav.title': 'Gestión de Tours',
    'nav.subtitle': 'Tour operations',
    'nav.calendar': 'Calendario',
    'nav.assignments': 'Asignaciones',
    'nav.pending': 'Pendientes',
    'nav.guides': 'Guías',
    'nav.vendors': 'Vendors',
    'nav.invoices': 'Facturas',
    'nav.inbox': 'Bandeja de la demo',
    'nav.menu': 'Menú',
    'nav.logout': 'Salir'
  },
  en: {
    'nav.title': 'Tour Management',
    'nav.subtitle': 'Tour operations',
    'nav.calendar': 'Calendar',
    'nav.assignments': 'Assignments',
    'nav.pending': 'Pending',
    'nav.guides': 'Guides',
    'nav.vendors': 'Vendors',
    'nav.invoices': 'Invoices',
    'nav.inbox': 'Demo inbox',
    'nav.menu': 'Menu',
    'nav.logout': 'Log out'
  }
};

const normalizeLang = (lang) => (lang === 'es' ? 'es' : 'en');
const NAV_LABELS = {
  '/manager.html': 'nav.calendar',
  '/manager-assignments.html': 'nav.assignments',
  '/manager-unassigned-tours.html': 'nav.pending',
  '/manager-guides.html': 'nav.guides',
  '/manager-vendors.html': 'nav.vendors',
  '/manager-invoices.html': 'nav.invoices',
  '/manager-inbox.html': 'nav.inbox'
};

let currentLang = normalizeLang(localStorage.getItem('lang'));
let currentDict = { es: { ...COMMON.es }, en: { ...COMMON.en } };

export const syncLang = (lang) => {
  currentLang = normalizeLang(lang ?? localStorage.getItem('lang'));
};

const applyAttributes = (dict) => {
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.dataset.i18n;
    if (dict[key]) el.textContent = dict[key];
  });

  document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const key = el.dataset.i18nPlaceholder;
    if (dict[key]) el.setAttribute('placeholder', dict[key]);
  });

  document.querySelectorAll('[data-i18n-title]').forEach((el) => {
    const key = el.dataset.i18nTitle;
    if (dict[key]) el.setAttribute('title', dict[key]);
  });
};

const applyNav = (dict) => {
  const navTitle = document.querySelector('nav h1');
  if (navTitle && dict['nav.title']) navTitle.textContent = dict['nav.title'];
  const navSubtitle = document.querySelector('nav p');
  if (navSubtitle && dict['nav.subtitle']) navSubtitle.textContent = document.querySelector('meta[name="app-brand-name"]')?.content || dict['nav.subtitle'];

  const mobileTitle = document.querySelector('#mobile-menu h3');
  if (mobileTitle && dict['nav.menu']) mobileTitle.textContent = dict['nav.menu'];

  const logoutBtn = document.getElementById('logout-btn');
  if (logoutBtn && dict['nav.logout']) logoutBtn.textContent = dict['nav.logout'];
  const logoutBtnMobile = document.getElementById('logout-btn-mobile');
  if (logoutBtnMobile && dict['nav.logout']) logoutBtnMobile.textContent = dict['nav.logout'];

  document.querySelectorAll('nav a[href], #mobile-menu a[href]').forEach((link) => {
    const key = NAV_LABELS[link.getAttribute('href')];
    if (!key || !dict[key]) return;

    let label = link.querySelector('[data-nav-label], [data-i18n="nav.inbox"]');
    if (!label) {
      const textNode = Array.from(link.childNodes).find(
        (node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim()
      );
      label = document.createElement('span');
      label.dataset.navLabel = 'true';
      if (textNode) {
        textNode.replaceWith(label);
      } else {
        link.appendChild(label);
      }
    }
    label.textContent = dict[key];
  });
};

export const t = (key) => {
  return currentDict[currentLang]?.[key] || key;
};

export const setPageTranslations = (pageTranslations) => {
  currentDict = {
    es: { ...COMMON.es, ...(pageTranslations?.es || {}) },
    en: { ...COMMON.en, ...(pageTranslations?.en || {}) }
  };
};

export const applyTranslations = () => {
  const dict = currentDict[currentLang] || {};
  applyAttributes(dict);
  applyNav(dict);
};

export const initManagerI18n = (pageTranslations) => {
  setPageTranslations(pageTranslations);
  syncLang(localStorage.getItem('lang'));
  applyTranslations();

  window.addEventListener('languagechange', (event) => {
    if (!event?.detail?.lang) return;
    syncLang(event.detail.lang);
    applyTranslations();
  });
};

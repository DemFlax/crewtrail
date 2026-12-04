const LANG_KEY = 'lang';
const normalizeLang = (lang) => (lang === 'es' ? 'es' : 'en');

const setLabel = (lang) => {
  const toggle = document.getElementById('lang-toggle');
  if (!toggle) return;
  toggle.textContent = lang === 'es' ? 'EN' : 'ES';
};

const applyLanguage = (lang, { reload } = { reload: false }) => {
  const normalized = normalizeLang(lang);
  localStorage.setItem(LANG_KEY, normalized);
  setLabel(normalized);
  window.dispatchEvent(new CustomEvent('languagechange', { detail: { lang: normalized } }));
  if (reload) window.location.reload();
};

document.addEventListener('DOMContentLoaded', () => {
  const toggle = document.getElementById('lang-toggle');
  if (!toggle) return;
  applyLanguage(normalizeLang(localStorage.getItem(LANG_KEY)), { reload: false });

  toggle.addEventListener('click', () => {
    const current = normalizeLang(localStorage.getItem(LANG_KEY));
    const next = current === 'es' ? 'en' : 'es';
    applyLanguage(next, { reload: false });
  });
});

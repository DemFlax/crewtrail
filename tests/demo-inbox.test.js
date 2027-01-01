const { loadRealModule } = require('./helpers/load-real-module');
const { renderInbox } = loadRealModule('public/js/demo-inbox.js');

test.each([
  ['en', 'loading', 'Loading messages…'],
  ['en', 'empty', 'No messages yet. Emails sent by the demo appear here.'],
  ['en', 'error', 'Could not load the inbox. Reload the page to try again.'],
  ['es', 'loading', 'Cargando mensajes…'],
  ['es', 'empty', 'Aún no hay mensajes. Los correos que envía la demo aparecen aquí.'],
  ['es', 'error', 'No se ha podido cargar la bandeja. Recarga la página para intentarlo de nuevo.']
])('%s %s state', (lang, state, expected) => {
  const container = document.createElement('div');
  renderInbox(container, state, [], lang);
  expect(container.textContent).toBe(expected);
});

test('shows due messages newest first and opens the body from a nested click', () => {
  const now = Date.now();
  const container = document.createElement('div');
  renderInbox(container, 'ready', [
    { to: 'old@example.com', subject: 'Old', text: 'Old body', sendAt: { seconds: Math.floor((now - 3600000) / 1000) } },
    { to: 'future@example.com', subject: 'Future', text: 'Future body', sendAt: new Date(now + 3600000) },
    { to: 'new@example.com', subject: 'New', html: '<p>New body</p>', sendAt: { toMillis: () => now - 1000 } }
  ], 'en');
  const rows = [...container.querySelectorAll('.inbox-row')];
  expect(rows).toHaveLength(2);
  expect(rows[0].textContent).toContain('New');
  expect(rows[1].textContent).toContain('Old');
  expect(rows[0].textContent).toContain('new@example.com');
  expect(rows[0].querySelector('.inbox-body').hidden).toBe(true);
  rows[0].querySelector('.inbox-subject').click();
  expect(rows[0].querySelector('.inbox-body').hidden).toBe(false);
  expect(rows[0].querySelector('.inbox-body').textContent).toBe('New body');
});

test('the manager menu shows one translated inbox link', () => {
  localStorage.clear();
  document.body.innerHTML = '<nav><a href="/manager-inbox.html"><span data-i18n="nav.inbox">Demo inbox</span></a></nav>';
  const { initManagerI18n } = loadRealModule('public/js/manager-i18n.js');
  initManagerI18n();
  expect(document.querySelector('nav a').textContent).toBe('Demo inbox');
  localStorage.setItem('lang', 'es');
  window.dispatchEvent(new CustomEvent('languagechange', { detail: { lang: 'es' } }));
  expect(document.querySelector('nav a').textContent).toBe('Bandeja de la demo');
});

test('names the files attached to a message', () => {
  const container = document.createElement('div');
  const sendAt = new Date(Date.now() - 1000);
  renderInbox(container, 'ready', [
    { to: 'a@example.com', subject: 'Invoice', html: '<p>Hello</p>', attachments: ['invoice.pdf'], sendAt }
  ], 'en');
  expect(container.querySelector('.inbox-body').textContent).toBe('Hello\nAttached: invoice.pdf');
});

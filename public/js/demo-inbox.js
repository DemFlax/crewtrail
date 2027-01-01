const COPY = {
  en: {
    loading: 'Loading messages…',
    empty: 'No messages yet. Emails sent by the demo appear here.',
    attachments: 'Attached',
    error: 'Could not load the inbox. Reload the page to try again.'
  },
  es: {
    loading: 'Cargando mensajes…',
    empty: 'Aún no hay mensajes. Los correos que envía la demo aparecen aquí.',
    attachments: 'Adjunto',
    error: 'No se ha podido cargar la bandeja. Recarga la página para intentarlo de nuevo.'
  }
};

function millis(value) {
  if (typeof value === 'number') return value;
  if (value instanceof Date) return value.getTime();
  if (typeof value?.toMillis === 'function') return value.toMillis();
  if (typeof value?.toDate === 'function') return value.toDate().getTime();
  if (typeof value?.getTime === 'function') return value.getTime();
  if (typeof value?.seconds === 'number') return value.seconds * 1000 + Math.floor((value.nanoseconds || 0) / 1e6);
  return NaN;
}

export function renderInbox(container, state, messages = [], lang = 'en') {
  const language = lang === 'es' ? 'es' : 'en';
  const copy = COPY[language];
  const previousState = container.dataset.inboxState;
  container.replaceChildren();
  const showState = (name) => {
    container.dataset.inboxState = name;
    const notice = document.createElement('p');
    notice.className = 'inbox-state';
    if (name === 'error') notice.setAttribute('role', 'alert');
    notice.tabIndex = -1;
    notice.textContent = copy[name];
    container.appendChild(notice);
    if (name !== 'loading' && previousState !== name) notice.focus();
  };
  if (state !== 'ready') {
    showState(copy[state] ? state : 'error');
    return;
  }
  const now = Date.now();
  const visible = messages.filter(message => Number.isFinite(millis(message.sendAt)) && millis(message.sendAt) <= now)
    .sort((a, b) => millis(b.sendAt) - millis(a.sendAt));
  if (!visible.length) {
    showState('empty');
    return;
  }
  container.dataset.inboxState = 'ready';
  const list = document.createElement('div');
  list.className = 'inbox-list';
  for (const message of visible) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'inbox-row';
    row.setAttribute('aria-expanded', 'false');
    const summary = document.createElement('span');
    summary.className = 'inbox-summary';
    const to = document.createElement('span');
    to.className = 'inbox-to';
    to.textContent = message.to || '';
    const subject = document.createElement('span');
    subject.className = 'inbox-subject';
    subject.textContent = message.subject || '';
    const date = document.createElement('time');
    date.className = 'inbox-date';
    date.dateTime = new Date(millis(message.sendAt)).toISOString();
    date.textContent = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Madrid' }).format(new Date(millis(message.sendAt)));
    summary.append(to, subject, date);
    const body = document.createElement('span');
    body.className = 'inbox-body';
    body.hidden = true;
    body.textContent = message.text || (message.html ? new DOMParser().parseFromString(message.html, 'text/html').body.textContent : '');
    if (message.attachments?.length) body.textContent += `\n${copy.attachments}: ${message.attachments.join(', ')}`;
    row.append(summary, body);
    row.addEventListener('click', () => {
      body.hidden = !body.hidden;
      row.setAttribute('aria-expanded', String(!body.hidden));
    });
    list.appendChild(row);
  }
  container.appendChild(list);
}

export async function startDemoInbox() {
  const [{ auth, db }, { onAuthStateChanged, signOut }, { collection, onSnapshot }, { initMenu }, { initManagerI18n }] = await Promise.all([
    import('./firebase-config.js'),
    import('firebase/auth'),
    import('firebase/firestore'),
    import('./manager-menu.js'),
    import('./manager-i18n.js')
  ]);
  const container = document.getElementById('inbox');
  const language = () => localStorage.getItem('lang') === 'es' ? 'es' : 'en';
  let state = 'loading';
  let messages = [];
  let stopListening;
  let authGeneration = 0;
  const paint = () => {
    document.documentElement.lang = language();
    renderInbox(container, state, messages, language());
    document.getElementById('inbox-title').textContent = language() === 'es' ? 'Bandeja de la demo' : 'Demo inbox';
  };
  paint();
  initMenu();
  initManagerI18n();
  window.addEventListener('languagechange', paint);
  window.setInterval(() => { if (state === 'ready') paint(); }, 30000);
  document.getElementById('logout-btn')?.addEventListener('click', () => signOut(auth).then(() => { location.href = '/login.html'; }));
  onAuthStateChanged(auth, async user => {
    const generation = ++authGeneration;
    if (stopListening) { stopListening(); stopListening = undefined; }
    messages = [];
    state = 'loading';
    paint();
    if (!user) { location.href = '/login.html'; return; }
    try {
      const token = await user.getIdTokenResult();
      if (generation !== authGeneration || auth.currentUser !== user) return;
      if (token.claims.role !== 'manager') { location.href = '/login.html'; return; }
      state = 'loading';
      paint();
      stopListening = onSnapshot(collection(db, 'demo_inbox'), snapshot => {
        if (generation !== authGeneration) return;
        messages = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        state = messages.length ? 'ready' : 'empty';
        paint();
      }, () => { if (generation === authGeneration) { state = 'error'; paint(); } });
    } catch (_) {
      if (generation !== authGeneration) return;
      state = 'error';
      paint();
    }
  });
}

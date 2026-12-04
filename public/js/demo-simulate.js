const COPY = {
  en: {
    loading: 'Creating booking…',
    error: 'Could not create the booking. Try again.',
    limit: 'Booking limit reached (20 per hour). Try again later.',
    ready: data => `Booking created: ${data.tour} on ${data.date} at ${data.time}.`
  },
  es: {
    loading: 'Creando reserva…',
    error: 'No se ha podido crear la reserva. Inténtalo de nuevo.',
    limit: 'Límite de reservas alcanzado (20 por hora). Inténtalo más tarde.',
    ready: data => `Reserva creada: ${data.tour} el ${data.date} a las ${data.time}.`
  }
};

export function renderSimulateStatus(el, state, data, lang = 'en') {
  const button = document.getElementById('simulate-booking');
  if (button) button.disabled = state === 'loading';
  const copy = COPY[lang === 'es' ? 'es' : 'en'];
  el.textContent = state === 'ready' ? copy.ready(data) : copy[state] || copy.error;
  el.style.color = state === 'ready' ? 'var(--t-exito)' :
    state === 'error' || state === 'limit' ? 'var(--t-error)' : 'var(--t-texto)';
  el.setAttribute('role', state === 'error' || state === 'limit' ? 'alert' : 'status');
  el.hidden = false;
  el.focus();
  el.scrollIntoView?.({ block: 'nearest' });
}

export async function startSimulateBooking() {
  const button = document.getElementById('simulate-booking');
  const status = document.getElementById('simulate-status');
  if (!button || !status) return;
  const [{ getFunctions, httpsCallable }, { auth }, { onAuthStateChanged }] = await Promise.all([
    import('firebase/functions'), import('./firebase-config.js'), import('firebase/auth')
  ]);
  const call = httpsCallable(getFunctions(), 'simulateBooking');
  const language = () => localStorage.getItem('lang') === 'es' ? 'es' : 'en';
  let state;
  let data;
  onAuthStateChanged(auth, async user => {
    if (!user) { button.hidden = true; return; }
    const token = await user.getIdTokenResult();
    button.hidden = token.claims.role !== 'manager';
  });
  button.addEventListener('click', async () => {
    if (button.disabled) return;
    state = 'loading';
    renderSimulateStatus(status, state, undefined, language());
    try {
      if (!auth.currentUser) throw new Error('Sign in required');
      const result = await call({});
      data = result.data;
      state = 'ready';
    } catch (error) {
      state = error.code === 'functions/resource-exhausted' || error.code === 'resource-exhausted' ? 'limit' : 'error';
    }
    renderSimulateStatus(status, state, data, language());
  });
  window.addEventListener('languagechange', () => {
    button.textContent = language() === 'es' ? 'Simular reserva' : 'Simulate booking';
    if (state) renderSimulateStatus(status, state, data, language());
  });
  button.textContent = language() === 'es' ? 'Simular reserva' : 'Simulate booking';
}

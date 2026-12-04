import { initializeApp } from 'firebase/app';
import { getAuth, connectAuthEmulator } from 'firebase/auth';
import { getFirestore, connectFirestoreEmulator } from 'firebase/firestore';
import { getFunctions, connectFunctionsEmulator } from 'firebase/functions';

export async function loadFirebaseConfig(fetchFn = fetch) {
  for (const url of ['/__/firebase/init.json', '/firebase-config.local.json']) {
    try {
      const response = await fetchFn(url);
      if (response.ok) return await response.json();
    } catch (_) {
      // Try the next source.
    }
  }
  throw new Error('firebase config unavailable');
}

function showConfigError() {
  let lang = 'en';
  try {
    if (localStorage.getItem('lang') === 'es') lang = 'es';
  } catch (_) {
    // English is the default language.
  }
  const message = lang === 'es'
    ? 'No se ha podido cargar la configuración de la app. Recarga la página para intentarlo de nuevo.'
    : 'Could not load the app configuration. Reload the page to try again.';
  const notice = document.createElement('p');
  notice.setAttribute('role', 'alert');
  notice.setAttribute('tabindex', '-1');
  notice.textContent = message;
  document.body.replaceChildren(notice);
  notice.focus();
}

let firebaseConfig;
export let app;
export let auth;
export let db;
export { firebaseConfig as default };

export const firebaseReady = loadFirebaseConfig().then((config) => {
  firebaseConfig = config;
  app = initializeApp(config);
  auth = getAuth(app);
  db = getFirestore(app);

  const isWebLocalhost = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  if (import.meta.env.DEV && isWebLocalhost) {
    connectAuthEmulator(auth, 'http://localhost:9099');
    connectFirestoreEmulator(db, 'localhost', 8082);
    connectFunctionsEmulator(getFunctions(app, 'us-central1'), 'localhost', 5001);
  }
}).catch((error) => {
  showConfigError();
  throw error;
});

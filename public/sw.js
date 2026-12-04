(() => {
const CACHE_VERSION = '__CACHE_VERSION__';
const CACHE_NAME = 'tour-operations-' + CACHE_VERSION;
const OFFLINE_PAGE = '/login.html';

// Solo URLs que existen como archivos servibles tras el build (sin hash Vite).
// Los assets hasheados (/assets/*-<hash>.<ext>) se cachean en runtime via cacheFirst,
// no aqui — sus URLs cambian en cada build y no tiene sentido pre-cachearlas.
const CORE_ASSETS = [
  '/',
  '/login.html',
  '/manager.html',
  '/guide.html',
  '/manifest.json',
  '/favicon.ico',
  '/__BRAND_LOGO__'
];

const EXTERNAL_APIS = [
  'script.google.com',
  'script.googleusercontent.com',
  'firestore.googleapis.com',
  'identitytoolkit.googleapis.com',
  'securetoken.googleapis.com',
  'cloudfunctions.net',
  'api.brevo.com',
  'hooks.make.com'
];

const NETWORK_TIMEOUT_MS = 3000;

self.addEventListener('install', (event) => {
  // Resiliente: si un asset 404ea no rompemos la instalacion entera.
  // Antes con cache.addAll() un solo 404 rechazaba la promise y el SW
  // nuevo nunca llegaba a activarse, dejando a los usuarios con el viejo.
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => Promise.allSettled(
        CORE_ASSETS.map((url) => cache.add(url).catch((err) => {
          console.warn('[sw] precache skip', url, err && err.message);
        }))
      ))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames
          .filter((name) => name !== CACHE_NAME)
          .map((name) => caches.delete(name))
      );
    }).then(() => self.clients.claim())
  );
});

function isHashedAsset(url) {
  // Vite emite /assets/<name>-<hash>.<ext> con hash de 8+ chars alfanumericos
  return /\/assets\/[^/]+-[A-Za-z0-9_-]{8,}\.(js|css|woff2?|ttf|otf|png|jpg|jpeg|svg|webp|gif)$/i.test(url.pathname);
}

function isStaticImage(url) {
  return /\.(png|jpg|jpeg|svg|webp|gif|ico)$/i.test(url.pathname);
}

function networkFirst(request) {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      caches.match(request).then((cached) => resolve(cached || fetchAndFallback(request)));
    }, NETWORK_TIMEOUT_MS);

    fetch(request).then((response) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (request.method === 'GET' && response && response.status === 200) {
        const clone = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
      }
      resolve(response);
    }).catch(() => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      caches.match(request).then((cached) => resolve(cached || fetchAndFallback(request)));
    });
  });
}

function fetchAndFallback(request) {
  if (request.destination === 'document') {
    return caches.match(OFFLINE_PAGE).then((m) => m || new Response('Offline', { status: 503 }));
  }
  return new Response('Offline', { status: 503, statusText: 'Service Unavailable' });
}

function cacheFirst(request) {
  return caches.match(request).then((cached) => {
    if (cached) return cached;
    return fetch(request).then((response) => {
      if (request.method === 'GET' && response && response.status === 200) {
        const clone = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
      }
      return response;
    }).catch(() => fetchAndFallback(request));
  });
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (EXTERNAL_APIS.some((api) => url.hostname.includes(api))) return;
  if (url.origin !== self.location.origin) return;
  if (request.method !== 'GET') return;
  if (url.pathname.startsWith('/__/')) return;

  // Cache-First para assets hasheados por Vite (inmutables) + imagenes estaticas
  if (isHashedAsset(url) || isStaticImage(url)) {
    event.respondWith(cacheFirst(request));
    return;
  }

  // Network-First (con timeout y fallback a cache) para todo lo demas:
  // HTMLs, /js/*, /css/*, /manifest.json, etc.
  event.respondWith(networkFirst(request));
});
})();

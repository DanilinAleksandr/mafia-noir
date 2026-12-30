/*
 * Service worker «Мафии»: оболочка приложения работает из кэша, игра — только по сети.
 *  - /api/* никогда не кэшируется (комнаты, WebSocket);
 *  - навигация: сначала сеть, без сети — сохранённый index.html;
 *  - статика с хешем в имени (/assets/*): cache-first;
 *  - /manifest.webmanifest и /icons/*: stale-while-revalidate.
 */
const CACHE = 'mafia-shell-v6';
const SHELL = [
  '/',
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
];

function isSpaRoute(pathname) {
  return (
    pathname === '/' ||
    pathname === '/guide' ||
    pathname === '/roles' ||
    pathname === '/create' ||
    pathname === '/join' ||
    pathname.startsWith('/r/')
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (request.headers.has('range') || url.pathname.endsWith('.mp4')) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request, { cache: 'no-cache' })
        .then((response) => {
          const contentType = response.headers.get('content-type') || '';
          if (response.ok && !response.redirected && contentType.includes('text/html') && isSpaRoute(url.pathname)) {
            const copy = response.clone();
            event.waitUntil(caches.open(CACHE).then((cache) => cache.put('/', copy)));
          }
          return response;
        })
        .catch(() => caches.match('/').then((cached) => cached || Response.error())),
    );
    return;
  }

  if (url.pathname === '/manifest.webmanifest' || url.pathname.startsWith('/icons/')) {
    event.respondWith(
      caches.open(CACHE).then((cache) =>
        cache.match(request).then((cached) => {
          const network = fetch(request)
            .then((response) => {
              const contentType = response.headers.get('content-type') || '';
              if (response.ok && !contentType.includes('text/html')) {
                const copy = response.clone();
                event.waitUntil(cache.put(request, copy));
              }
              return response;
            })
            .catch(() => cached || Response.error());
          return cached || network;
        }),
      ),
    );
    return;
  }

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request)
            .then((response) => {
              const contentType = response.headers.get('content-type') || '';
              if (response.ok && !contentType.includes('text/html')) {
                const copy = response.clone();
                event.waitUntil(caches.open(CACHE).then((cache) => cache.put(request, copy)));
              }
              return response;
            })
            .catch(() => new Response('', { status: 504 })),
      ),
    );
  }
});

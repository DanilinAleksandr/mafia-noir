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
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return (
    p === '/' ||
    p === '/guide' ||
    p === '/roles' ||
    p === '/create' ||
    p === '/join' ||
    p.startsWith('/r/')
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
    let cacheUpdate = Promise.resolve();
    const responsePromise = fetch(request, { cache: 'no-cache' })
      .then((response) => {
        const contentType = response.headers.get('content-type') || '';
        if (response.ok && !response.redirected && contentType.includes('text/html') && isSpaRoute(url.pathname)) {
          const copy = response.clone();
          cacheUpdate = caches
            .open(CACHE)
            .then((cache) => cache.put('/', copy))
            .catch(() => undefined);
        }
        return response;
      })
      .catch(() => caches.match('/').then((cached) => cached || Response.error()));
    event.respondWith(responsePromise);
    event.waitUntil(responsePromise.then(() => cacheUpdate));
    return;
  }

  if (url.pathname === '/manifest.webmanifest' || url.pathname.startsWith('/icons/')) {
    const updatePromise = fetch(request)
      .then((response) => {
        const contentType = response.headers.get('content-type') || '';
        if (response.ok && !contentType.includes('text/html')) {
          const copy = response.clone();
          return caches
            .open(CACHE)
            .then((cache) => cache.put(request, copy))
            .catch(() => undefined)
            .then(() => response);
        }
        return response;
      })
      .catch(() => null);
    event.waitUntil(updatePromise);
    event.respondWith(
      caches.open(CACHE).then((cache) =>
        cache.match(request).then((cached) => cached || updatePromise.then((res) => res || Response.error())),
      ),
    );
    return;
  }

  if (url.pathname.startsWith('/assets/')) {
    let cacheUpdate = Promise.resolve();
    const responsePromise = caches.match(request).then(
      (cached) =>
        cached ||
        fetch(request)
          .then((response) => {
            const contentType = response.headers.get('content-type') || '';
            if (response.ok && !contentType.includes('text/html')) {
              const copy = response.clone();
              cacheUpdate = caches
                .open(CACHE)
                .then((cache) => cache.put(request, copy))
                .catch(() => undefined);
            }
            return response;
          })
          .catch(() => new Response('', { status: 504 })),
    );
    event.respondWith(responsePromise);
    event.waitUntil(responsePromise.then(() => cacheUpdate));
  }
});

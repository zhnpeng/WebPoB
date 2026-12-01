const CACHE_NAME = 'webpob-offline-v5';

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE_NAME));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
    ),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Content-hashed build assets (/assets/*) are immutable: cache-first.
  // Never cache SPA text/html fallbacks returned when a stale asset hash is requested after deploy.
  if (url.pathname.includes('/assets/')) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached && !/text\/html/i.test(cached.headers.get('content-type') || '')) {
          return cached;
        }
        return fetch(req).then((res) => {
          const contentType = res.headers.get('content-type') || '';
          if (res.ok && !/text\/html/i.test(contentType)) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        });
      }),
    );
    return;
  }

  // Unhashed static game/localization data (/data/*): network-first with offline cache fallback
  // so updated tree/gem/translation JSON deploys take effect immediately for returning users.
  if (url.pathname.includes('/data/')) {
    event.respondWith(
      fetch(req, { cache: 'no-cache' })
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req)),
    );
  }
});

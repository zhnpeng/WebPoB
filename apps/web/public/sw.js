const CACHE_NAME = 'webpob-offline-v9';

/**
 * Optional allowed CDN origin injected dynamically via `/sw.js?cdnOrigin=<encodeURIComponent(origin)>`
 * when built with `VITE_DATA_CDN_BASE`. Never hardcodes any domain in source control.
 */
const ALLOWED_CDN_ORIGIN = (() => {
  try {
    const raw = new URL(self.location.href).searchParams.get('cdnOrigin');
    if (!raw) return null;
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
})();

/**
 * Coalesces concurrent identical GET requests (e.g. Main Thread + Calc Web Worker
 * requesting `/data/manifest.json` or `/data/poe1-tree-3_30.json?v=...` within milliseconds)
 * so only a single network round-trip occurs and every consumer receives a fresh clone.
 */
const inflightRequests = new Map();

function isHtmlResponse(res) {
  return /text\/html/i.test((res && res.headers && res.headers.get && res.headers.get('content-type')) || '');
}

function isCacheableResponse(res) {
  return Boolean(res && res.ok && res.type !== 'opaque' && !isHtmlResponse(res));
}

function isVersionedDataUrl(url) {
  if (!url.pathname.startsWith('/data/') && !url.pathname.includes('/data/')) return false;
  if (url.pathname.endsWith('/data/manifest.json') || url.pathname === '/data/manifest.json') {
    return false;
  }
  const v = url.searchParams.get('v');
  return Boolean(v && v.trim().length > 0);
}

const FETCH_TIMEOUT_MS = 20_000;
const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);

function createTimeoutAbortError() {
  const err = new Error(`Service Worker fetch timed out after ${FETCH_TIMEOUT_MS}ms`);
  err.name = 'AbortError';
  return err;
}

async function readResponseBody(res, signal) {
  if (!res.body || typeof res.body.getReader !== 'function') {
    return res.arrayBuffer();
  }
  const reader = res.body.getReader();
  const onAbort = () => {
    try {
      Promise.resolve(reader.cancel()).catch(() => {});
    } catch {
      // ignore cancel errors
    }
  };
  if (signal) {
    if (signal.aborted) {
      onAbort();
      throw createTimeoutAbortError();
    }
    signal.addEventListener('abort', onAbort, { once: true });
  }
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        chunks.push(value);
        total += value.byteLength;
      }
    }
    if (signal && signal.aborted) {
      throw createTimeoutAbortError();
    }
  } finally {
    if (signal) signal.removeEventListener('abort', onAbort);
    try {
      reader.releaseLock();
    } catch {
      // ignore release errors
    }
  }
  if (chunks.length === 1 && chunks[0].byteOffset === 0 && chunks[0].byteLength === chunks[0].buffer.byteLength) {
    return chunks[0].buffer;
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged.buffer;
}

function bufferResponse(res, signal) {
  if (!res || res.type === 'opaque') {
    return Promise.resolve({ opaque: true, res });
  }
  if (NULL_BODY_STATUSES.has(res.status)) {
    return Promise.resolve({
      opaque: false,
      body: null,
      status: res.status,
      statusText: res.statusText,
      headers: new Headers(res.headers),
    });
  }
  return readResponseBody(res, signal).then((body) => ({
    opaque: false,
    body,
    status: res.status,
    statusText: res.statusText,
    headers: new Headers(res.headers),
  }));
}

function materializeResponse(entry) {
  if (entry.opaque) return entry.res.clone();
  return new Response(entry.body, {
    status: entry.status,
    statusText: entry.statusText,
    headers: new Headers(entry.headers),
  });
}

function dedupedFetch(cacheKey, fetcher) {
  const existing = inflightRequests.get(cacheKey);
  if (existing) {
    return existing.then(materializeResponse);
  }
  const controller = new AbortController();
  let timer = null;
  let aborted = false;
  const promise = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      aborted = true;
      controller.abort();
      reject(createTimeoutAbortError());
    }, FETCH_TIMEOUT_MS);

    Promise.resolve()
      .then(() => fetcher(controller.signal))
      .then((res) => {
        if (aborted) {
          try {
            if (res && res.body && typeof res.body.cancel === 'function') {
              Promise.resolve(res.body.cancel()).catch(() => {});
            }
          } catch {
            // ignore cancel error
          }
          throw createTimeoutAbortError();
        }
        return bufferResponse(res, controller.signal);
      })
      .then(resolve, reject);
  }).finally(() => {
    clearTimeout(timer);
    inflightRequests.delete(cacheKey);
  });
  inflightRequests.set(cacheKey, promise);
  return promise.then(materializeResponse);
}

async function evictStaleDataVersions(cache, targetUrl) {
  const keys = await cache.keys();
  const removals = [];
  for (const keyReq of keys) {
    try {
      const parsed = new URL(keyReq.url);
      if (
        parsed.origin === targetUrl.origin &&
        parsed.pathname === targetUrl.pathname &&
        keyReq.url !== targetUrl.href
      ) {
        removals.push(cache.delete(keyReq));
      }
    } catch {
      // ignore malformed keys
    }
  }
  if (removals.length > 0) {
    await Promise.all(removals);
  }
}

async function handleCacheFirstAsset(req, url, evictSamePathname) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(req);
  if (isCacheableResponse(cached)) {
    return cached;
  }
  const res = await dedupedFetch(url.href, signal => fetch(req, { signal }));
  if (isCacheableResponse(res)) {
    const copy = res.clone();
    if (evictSamePathname) {
      void evictStaleDataVersions(cache, url).then(() => cache.put(req, copy));
    } else {
      void cache.put(req, copy);
    }
  }
  return res;
}

async function handleNetworkFirstData(req, url) {
  try {
    const res = await dedupedFetch(`nf:${url.href}`, signal => fetch(req, { cache: 'no-cache', signal }));
    if (isCacheableResponse(res)) {
      const copy = res.clone();
      void caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
    }
    return res;
  } catch (err) {
    const cached = await caches.match(req);
    if (cached) return cached;
    throw err;
  }
}

// P0 session-stability invariant:
// NEVER call self.skipWaiting() or self.clients.claim() here.
// A newly deployed Service Worker must wait until all existing editing tabs are closed
// so it never hijacks an in-progress session or evicts the active tab's cache mid-session.
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('webpob-offline-') && k !== CACHE_NAME)
            .map((k) => caches.delete(k)),
        ),
      ),
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== 'WARM_CACHE_URLS' || !Array.isArray(data.urls)) return;
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      for (const rawUrl of data.urls) {
        if (typeof rawUrl !== 'string') continue;
        try {
          const parsed = new URL(rawUrl, self.location.origin);
          const isSameOrigin = parsed.origin === self.location.origin;
          const isAllowedCdnData = Boolean(
            ALLOWED_CDN_ORIGIN && parsed.origin === ALLOWED_CDN_ORIGIN && isVersionedDataUrl(parsed),
          );
          if (!isSameOrigin && !isAllowedCdnData) continue;
          const isImmutableAsset = isSameOrigin && parsed.pathname.includes('/assets/');
          const isVersionedData = isVersionedDataUrl(parsed);
          if (!isImmutableAsset && !isVersionedData) continue;
          const existing = await cache.match(parsed.href);
          if (isCacheableResponse(existing)) continue;
          // Read from browser HTTP memory/disk cache populated during Visit 1 (0 extra origin requests when cached)
          const res = await fetch(
            parsed.href,
            isAllowedCdnData ? { mode: 'cors', cache: 'force-cache' } : { cache: 'force-cache' },
          );
          if (isCacheableResponse(res)) {
            if (isVersionedData) await evictStaleDataVersions(cache, parsed);
            await cache.put(parsed.href, res);
          }
        } catch {
          // ignore warm errors
        }
      }
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Allowed CDN origin: strictly intercept ONLY versioned `/data/*?v=<hash>` GET requests (never manifest.json).
  if (ALLOWED_CDN_ORIGIN && url.origin === ALLOWED_CDN_ORIGIN) {
    if (isVersionedDataUrl(url)) {
      event.respondWith(handleCacheFirstAsset(req, url, true));
    }
    return;
  }

  if (url.origin !== self.location.origin) return;

  // 1. Content-hashed build assets (/assets/*) are immutable: Cache-First.
  if (url.pathname.includes('/assets/')) {
    event.respondWith(handleCacheFirstAsset(req, url, false));
    return;
  }

  // 2. Same-origin static game/localization data (/data/*):
  //    - Versioned `/data/*?v=<hash>` (except manifest.json): Cache-First + stale `?v=` cleanup.
  //    - `/data/manifest.json` & unversioned `/data/*`: Network-First with offline fallback.
  if (url.pathname.includes('/data/')) {
    if (isVersionedDataUrl(url)) {
      event.respondWith(handleCacheFirstAsset(req, url, true));
    } else {
      event.respondWith(handleNetworkFirstData(req, url));
    }
  }
});

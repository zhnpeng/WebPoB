/**
 * Optional lightweight Cloudflare Worker CORS Proxy for WebPoB.
 * Strictly allowlists Path of Building share hosts over HTTPS with non-executable response headers.
 *
 * Deploy with: `wrangler deploy`
 */

const ALLOWED_HOSTS = new Set([
  'pobb.in',
  'www.pobb.in',
  'poe2db.tw',
  'www.poe2db.tw',
  'pastebin.com',
  'www.pastebin.com',
  'poe.ninja',
  'www.poe.ninja',
  'maxroll.gg',
  'www.maxroll.gg',
  'planners.maxroll.gg',
  'www.pathofexile.com',
  'pathofexile.com',
  'poe.game.qq.com',
]);

const MAX_REDIRECT_HOPS = 5;
const MAX_UPSTREAM_BYTES = 10 * 1024 * 1024;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'Referrer-Policy': 'no-referrer',
};

const BASE_HEADERS: Record<string, string> = {
  ...CORS_HEADERS,
  ...SECURITY_HEADERS,
};

function isAllowedTarget(url: URL): boolean {
  if (
    url.protocol !== 'https:' ||
    url.port !== '' ||
    url.username !== '' ||
    url.password !== '' ||
    !ALLOWED_HOSTS.has(url.hostname)
  ) {
    return false;
  }
  if (url.hostname === 'planners.maxroll.gg') {
    return url.pathname.startsWith('/profiles/');
  }
  return true;
}

function resolveSafeContentType(raw: string | null): string {
  const mime = (raw ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (mime === 'application/json') return 'application/json; charset=utf-8';
  return 'text/plain; charset=utf-8';
}

function jsonError(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { ...BASE_HEADERS, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

async function readBoundedText(
  res: Response,
  deadlineMs = Date.now() + 15_000,
  controller?: AbortController | null,
): Promise<{ ok: true; text: string } | { ok: false; reason: 'too_large' | 'timeout' }> {
  const declaredLength = Number(res.headers?.get?.('content-length') ?? '');
  if (Number.isFinite(declaredLength) && declaredLength > MAX_UPSTREAM_BYTES) {
    controller?.abort();
    await res.body?.cancel?.().catch(() => undefined);
    return { ok: false, reason: 'too_large' };
  }
  if (!res.body || typeof res.body.getReader !== 'function') {
    const text = await res.text();
    if (new TextEncoder().encode(text).byteLength > MAX_UPSTREAM_BYTES) return { ok: false, reason: 'too_large' };
    return { ok: true, text };
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const remaining = deadlineMs - Date.now();
      if (remaining <= 0) {
        controller?.abort();
        await reader.cancel().catch(() => undefined);
        return { ok: false, reason: 'timeout' };
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const step = await Promise.race([
        reader.read(),
        new Promise<'timeout'>((resolve) => {
          timer = setTimeout(() => resolve('timeout'), remaining);
        }),
      ]).finally(() => {
        if (timer !== undefined) clearTimeout(timer);
      });
      if (step === 'timeout') {
        controller?.abort();
        await reader.cancel().catch(() => undefined);
        return { ok: false, reason: 'timeout' };
      }
      const { done, value } = step;
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > MAX_UPSTREAM_BYTES) {
          controller?.abort();
          await reader.cancel().catch(() => undefined);
          return { ok: false, reason: 'too_large' };
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder('utf-8').decode(merged) };
}

export default {
  async fetch(
    request: Request,
    _env?: unknown,
    ctx?: { waitUntil?: (promise: Promise<unknown>) => void },
  ): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: BASE_HEADERS });
    }
    if (request.method !== 'GET') {
      return jsonError(405, `Method not allowed: ${request.method}`);
    }

    const reqUrl = new URL(request.url);
    const targetParam = reqUrl.searchParams.get('url');
    if (!targetParam) {
      return jsonError(400, 'Missing ?url= parameter');
    }

    let targetUrl: URL;
    try {
      targetUrl = new URL(targetParam);
    } catch {
      return jsonError(400, 'Invalid URL');
    }

    if (targetUrl.protocol !== 'https:' || targetUrl.port !== '' || targetUrl.username !== '' || targetUrl.password !== '') {
      return jsonError(403, 'Target URL must use standard HTTPS without port or credentials');
    }

    if (!isAllowedTarget(targetUrl)) {
      return jsonError(
        403,
        ALLOWED_HOSTS.has(targetUrl.hostname)
          ? `Path not allowed for host: ${targetUrl.hostname}${targetUrl.pathname}`
          : `Host not allowed: ${targetUrl.hostname}`,
      );
    }

    const edgeCache =
      typeof caches !== 'undefined'
        ? (caches as unknown as { default?: Cache }).default
        : undefined;
    const cacheKey = new Request(reqUrl.toString(), { method: 'GET' });
    if (edgeCache) {
      const cached = await edgeCache.match(cacheKey);
      if (cached) {
        const hitHeaders = new Headers(cached.headers);
        for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
          hitHeaders.set(k, v);
        }
        hitHeaders.set('X-WebPoB-Cache', 'HIT');
        return new Response(cached.body, { status: cached.status, headers: hitHeaders });
      }
    }

    const deadlineMs = Date.now() + 15_000;
    const sharedController = typeof AbortController === 'function' ? new AbortController() : null;
    const sharedTimer = sharedController ? setTimeout(() => sharedController.abort(), 15_000) : null;
    try {
      let currentUrl = targetUrl;
      let upstream: Response | null = null;
      for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
        const remaining = deadlineMs - Date.now();
        if (remaining <= 0) {
          return jsonError(504, 'Upstream request timed out');
        }
        let candidate: Response;
        try {
          candidate = await fetch(currentUrl.toString(), {
            method: 'GET',
            redirect: 'manual',
            ...(sharedController ? { signal: sharedController.signal } : {}),
            headers: {
              'User-Agent': 'WebPoB-CORS-Proxy/0.2 (+https://github.com/zhnpeng/WebPoB)',
            },
            ...({ cf: { cacheTtl: 3600, cacheEverything: true } } as Record<string, unknown>),
          });
        } catch {
          return jsonError(504, 'Upstream request timed out');
        }
        if (!REDIRECT_STATUSES.has(candidate.status)) {
          upstream = candidate;
          break;
        }
        const location = candidate.headers.get('location');
        await candidate.body?.cancel?.().catch(() => undefined);
        if (!location) {
          return jsonError(502, 'Upstream redirect missing Location header');
        }
        let nextUrl: URL;
        try {
          nextUrl = new URL(location, currentUrl);
        } catch {
          return jsonError(502, 'Invalid upstream redirect URL');
        }
        if (!isAllowedTarget(nextUrl)) {
          return jsonError(403, `Redirect target not allowed: ${nextUrl.protocol}//${nextUrl.host}`);
        }
        currentUrl = nextUrl;
      }

      if (!upstream) {
        return jsonError(502, 'Too many upstream redirects');
      }

      const bounded = await readBoundedText(upstream, deadlineMs, sharedController);
      if (!bounded.ok) {
        return bounded.reason === 'timeout'
          ? jsonError(504, 'Upstream response timed out')
          : jsonError(413, 'Upstream response too large');
      }
      const body = bounded.text;
      const isCacheable = upstream.status === 200 && body.length > 0;
      const response = new Response(body, {
        status: upstream.status,
        headers: {
          ...BASE_HEADERS,
          'Content-Type': resolveSafeContentType(upstream.headers.get('Content-Type')),
          'Cache-Control': isCacheable
            ? 'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400'
            : 'no-store',
          'X-WebPoB-Cache': 'MISS',
        },
      });

      if (isCacheable && edgeCache) {
        const putPromise = edgeCache.put(cacheKey, response.clone()).catch(() => undefined);
        if (ctx?.waitUntil) ctx.waitUntil(putPromise);
        else await putPromise;
      }

      return response;
    } finally {
      if (sharedTimer !== null) clearTimeout(sharedTimer);
    }
  },
};

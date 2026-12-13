const ALLOWED_GET_HOSTS = new Set([
  'pob.codes',
  'www.pob.codes',
  'api.pob.codes',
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

const ALLOWED_WEGAME_POE2_ENDPOINTS = new Set([
  '/api/v1/wegame.pallas.poe2.Profile/GetRoleInfo',
  '/api/v1/wegame.pallas.poe2.Profile/GetRoleProfile',
  '/api/v1/wegame.pallas.poe2.Profile/GetTalentTree',
  '/api/v1/wegame.pallas.poe2.Profile/GetEquipments',
  '/api/v1/wegame.pallas.poe2.Profile/GetSkills',
  '/api/v1/wegame.pallas.poe2.Profile/GetJewels',
]);

const ALLOWED_GITHUB_REPO_PATH = '/repos/zhnpeng/WebPoB';
const MAX_REDIRECT_HOPS = 5;
const MAX_UPSTREAM_BYTES = 10 * 1024 * 1024; // 10 MiB ceiling for Worker isolate safety
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

let inMemoryGitHubStarsCache: { body: string; expiresAt: number } | null = null;

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Expose-Headers': 'X-WebPoB-Upstream-Challenge, Retry-After',
};

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'Referrer-Policy': 'no-referrer',
};

const BASE_RESPONSE_HEADERS: Record<string, string> = {
  ...CORS_HEADERS,
  ...SECURITY_HEADERS,
};

function hasSafeHttpsAuthority(url: URL): boolean {
  return (
    url.protocol === 'https:' &&
    url.port === '' &&
    url.username === '' &&
    url.password === ''
  );
}

function isAllowedGitHubRepoGet(url: URL): boolean {
  return (
    hasSafeHttpsAuthority(url) &&
    url.hostname === 'api.github.com' &&
    url.pathname === ALLOWED_GITHUB_REPO_PATH
  );
}

function isAllowedWeGamePost(url: URL): boolean {
  return (
    hasSafeHttpsAuthority(url) &&
    url.hostname === 'www.wegame.com.cn' &&
    ALLOWED_WEGAME_POE2_ENDPOINTS.has(url.pathname)
  );
}

function isAllowedGetTarget(url: URL): boolean {
  if (!hasSafeHttpsAuthority(url) || !ALLOWED_GET_HOSTS.has(url.hostname)) {
    return false;
  }
  if (url.hostname === 'planners.maxroll.gg') {
    return url.pathname.startsWith('/profiles/');
  }
  return true;
}

function isCharacterWindow(url: URL): boolean {
  return url.pathname.startsWith('/character-window/');
}

function retryAfterHeaders(upstream: Response): Record<string, string> {
  if (upstream.status !== 429 && upstream.status !== 503) return {};
  const value = upstream.headers.get('Retry-After');
  if (!value || value.length > 64) return {};
  if (/^\d+$/.test(value)) return { 'Retry-After': value };
  const formats = [
    /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/,
    /^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), \d{2}-(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-\d{2} \d{2}:\d{2}:\d{2} GMT$/,
    /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (?: \d|\d{2}) \d{2}:\d{2}:\d{2} \d{4}$/,
  ];
  return formats.some((format) => format.test(value)) && Number.isFinite(Date.parse(value))
    ? { 'Retry-After': value }
    : {};
}

/**
 * Never echo renderable/executable MIME types (such as text/html or image/svg+xml)
 * under WebPoB's origin; importers read raw text/JSON via fetch().
 */
export function resolveSafeProxyContentType(
  upstreamContentType: string | null,
  fallback: 'text/plain; charset=utf-8' | 'application/json; charset=utf-8' = 'text/plain; charset=utf-8',
): string {
  const mime = (upstreamContentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (mime === 'application/json') return 'application/json; charset=utf-8';
  if (mime === 'text/plain') return 'text/plain; charset=utf-8';
  return fallback;
}

const UPSTREAM_TIMEOUT_MS = 15_000;
const POST_REQUEST_MAX_BYTES = 4096;
const GITHUB_STARS_MAX_BYTES = 256 * 1024;

async function fetchWithDeadline(
  url: string,
  init: RequestInit,
  deadlineMs: number,
): Promise<Response> {
  const remaining = deadlineMs - Date.now();
  if (remaining <= 0) {
    throw new Error('Upstream request timed out');
  }
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), remaining) : null;
  try {
    return await fetch(url, controller ? { ...init, signal: controller.signal } : init);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

async function readBoundedText(
  res: Request | Response,
  maxBytes = MAX_UPSTREAM_BYTES,
  deadlineMs = Date.now() + UPSTREAM_TIMEOUT_MS,
): Promise<{ ok: true; text: string } | { ok: false; reason: 'too_large' | 'timeout' }> {
  const declaredLength = Number(res.headers?.get?.('content-length') ?? '');
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    await res.body?.cancel?.().catch(() => undefined);
    return { ok: false, reason: 'too_large' };
  }
  if (!res.body || typeof res.body.getReader !== 'function') {
    const text = await res.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) return { ok: false, reason: 'too_large' };
    return { ok: true, text };
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const remaining = deadlineMs - Date.now();
      if (remaining <= 0) {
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
        await reader.cancel().catch(() => undefined);
        return { ok: false, reason: 'timeout' };
      }
      const { done, value } = step;
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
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

async function fetchAllowlistedGetUpstream(
  initialUrl: URL,
  deadlineMs = Date.now() + UPSTREAM_TIMEOUT_MS,
): Promise<{ ok: true; response: Response } | { ok: false; status: number; error: string }> {
  let currentUrl = initialUrl;
  let bypassUpstreamCache = isCharacterWindow(initialUrl);
  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
    let upstream: Response;
    try {
      upstream = await fetchWithDeadline(
        currentUrl.toString(),
        {
          method: 'GET',
          redirect: 'manual',
          headers: {
            'User-Agent': 'WebPoB-Proxy/1.0 (+https://webpob.pages.dev)',
          },
          // Cloudflare-specific upstream caching hint (ignored outside Workers runtime)
          ...({ cf: bypassUpstreamCache ? { cacheTtl: 0 } : { cacheTtl: 3600, cacheEverything: true } } as Record<string, unknown>),
        },
        deadlineMs,
      );
    } catch {
      return { ok: false, status: 504, error: 'Upstream request timed out' };
    }

    if (!REDIRECT_STATUSES.has(upstream.status)) {
      return { ok: true, response: upstream };
    }

    const location = upstream.headers.get('location');
    await upstream.body?.cancel?.().catch(() => undefined);
    if (!location) {
      return { ok: false, status: 502, error: 'Upstream redirect missing Location header' };
    }

    let nextUrl: URL;
    try {
      nextUrl = new URL(location, currentUrl);
    } catch {
      return { ok: false, status: 502, error: 'Invalid upstream redirect URL' };
    }

    if (!isAllowedGetTarget(nextUrl)) {
      return {
        ok: false,
        status: 403,
        error: `Redirect target not allowed: ${nextUrl.protocol}//${nextUrl.host}`,
      };
    }
    currentUrl = nextUrl;
    bypassUpstreamCache ||= isCharacterWindow(currentUrl);
  }

  return { ok: false, status: 502, error: 'Too many upstream redirects' };
}

function jsonError(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { ...BASE_RESPONSE_HEADERS, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function withFreshCacheHitHeaders(cached: Response): Response {
  const hitHeaders = new Headers(cached.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    hitHeaders.set(k, v);
  }
  hitHeaders.set('Access-Control-Expose-Headers', CORS_HEADERS['Access-Control-Expose-Headers']!);
  hitHeaders.set('X-WebPoB-Cache', 'HIT');
  return new Response(cached.body, { status: cached.status, headers: hitHeaders });
}

function isCacheableCharacterWindowBody(body: string, contentType: string | null): boolean {
  if (/^text\/html\b/i.test(contentType ?? '')) return false;
  const trimmed = body.trim();
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return false;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (parsed === null || typeof parsed !== 'object') return false;
    if (!Array.isArray(parsed) && Boolean((parsed as Record<string, unknown>).error)) return false;
    return true;
  } catch {
    return false;
  }
}

export const onRequest = async (context: {
  request: Request;
  waitUntil?: (promise: Promise<unknown>) => void;
}): Promise<Response> => {
  const { request } = context;
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: BASE_RESPONSE_HEADERS });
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

  const edgeCache =
    typeof caches !== 'undefined'
      ? (caches as unknown as { default?: Cache }).default
      : undefined;

  // Dedicated read-only POST allowlist for public WeGame PoE 2 Helper share links
  if (request.method === 'POST') {
    if (!isAllowedWeGamePost(targetUrl)) {
      return jsonError(403, `POST target not allowed: ${targetUrl.hostname}${targetUrl.pathname}`);
    }

    const postDeadline = Date.now() + UPSTREAM_TIMEOUT_MS;
    const boundedReq = await readBoundedText(request, POST_REQUEST_MAX_BYTES, postDeadline);
    if (!boundedReq.ok) {
      return boundedReq.reason === 'timeout'
        ? jsonError(408, 'Request body read timed out')
        : jsonError(413, 'Request body too large');
    }
    const rawBody = boundedReq.text;

    const cacheUrl = new URL(reqUrl.origin + reqUrl.pathname);
    cacheUrl.searchParams.set('url', targetUrl.toString());
    cacheUrl.searchParams.set('body', rawBody);
    const cacheKey = new Request(cacheUrl.toString(), { method: 'GET' });
    if (edgeCache) {
      const cached = await edgeCache.match(cacheKey);
      if (cached) {
        return withFreshCacheHitHeaders(cached);
      }
    }

    let upstream: Response;
    try {
      upstream = await fetchWithDeadline(
        targetUrl.toString(),
        {
          method: 'POST',
          redirect: 'manual',
          headers: {
            'Content-Type': 'application/json',
            'Origin': 'https://www.wegame.com.cn',
            'Referer': 'https://www.wegame.com.cn/helper/poe2/',
            'User-Agent': 'Mozilla/5.0 (compatible; WebPoB-Proxy/1.0; +https://webpob.pages.dev)',
          },
          body: rawBody,
        },
        postDeadline,
      );
    } catch {
      return jsonError(504, 'Upstream POST request timed out');
    }

    if (REDIRECT_STATUSES.has(upstream.status)) {
      await upstream.body?.cancel?.().catch(() => undefined);
      return jsonError(403, 'Upstream redirect not allowed for POST target');
    }

    const bounded = await readBoundedText(upstream, MAX_UPSTREAM_BYTES, postDeadline);
    if (!bounded.ok) {
      return bounded.reason === 'timeout'
        ? jsonError(504, 'Upstream response timed out')
        : jsonError(413, 'Upstream response too large');
    }
    const body = bounded.text;
    const isCacheable = upstream.status === 200 && body.includes('"error_code":0');
    const response = new Response(body, {
      status: upstream.status,
      headers: {
        ...BASE_RESPONSE_HEADERS,
        ...retryAfterHeaders(upstream),
        'Content-Type': resolveSafeProxyContentType(
          upstream.headers.get('Content-Type'),
          'application/json; charset=utf-8',
        ),
        'Cache-Control': isCacheable
          ? 'public, max-age=600, s-maxage=600, stale-while-revalidate=3600'
          : 'no-store',
        'X-WebPoB-Cache': 'MISS',
      },
    });

    if (isCacheable && edgeCache) {
      const putPromise = edgeCache.put(cacheKey, response.clone()).catch(() => undefined);
      if (context.waitUntil) context.waitUntil(putPromise);
      else await putPromise;
    }

    return response;
  }

  if (request.method !== 'GET') {
    return jsonError(405, `Method not allowed: ${request.method}`);
  }

  // Dedicated read-only GitHub repository stargazer count endpoint (edge + memory cached, always HTTP 200)
  if (isAllowedGitHubRepoGet(targetUrl)) {
    const cacheKey = new Request(reqUrl.toString(), { method: 'GET' });
    if (edgeCache) {
      const cached = await edgeCache.match(cacheKey);
      if (cached) {
        return withFreshCacheHitHeaders(cached);
      }
    }
    const now = Date.now();
    if (inMemoryGitHubStarsCache && now < inMemoryGitHubStarsCache.expiresAt) {
      return new Response(inMemoryGitHubStarsCache.body, {
        status: 200,
        headers: {
          ...BASE_RESPONSE_HEADERS,
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400',
          'X-WebPoB-Cache': 'MEM-HIT',
        },
      });
    }
    try {
      const ghDeadline = Date.now() + 8_000;
      const ghRes = await fetchWithDeadline(
        targetUrl.toString(),
        {
          redirect: 'manual',
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': 'WebPoB-Proxy/1.0 (+https://webpob.pages.dev)',
          },
          ...({ cf: { cacheTtl: 3600, cacheEverything: true } } as Record<string, unknown>),
        },
        ghDeadline,
      );
      if (ghRes.ok) {
        const ghBounded = await readBoundedText(ghRes, GITHUB_STARS_MAX_BYTES, ghDeadline);
        if (!ghBounded.ok) {
          throw new Error('GitHub stars response exceeded bounds');
        }
        const ghJson = JSON.parse(ghBounded.text) as { stargazers_count?: unknown };
        const count =
          typeof ghJson?.stargazers_count === 'number' && Number.isFinite(ghJson.stargazers_count)
            ? Math.max(0, Math.floor(ghJson.stargazers_count))
            : null;
        const body = JSON.stringify({ stargazers_count: count });
        inMemoryGitHubStarsCache = { body, expiresAt: now + 3_600_000 };
        const response = new Response(body, {
          status: 200,
          headers: {
            ...BASE_RESPONSE_HEADERS,
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400',
            'X-WebPoB-Cache': 'MISS',
          },
        });
        if (edgeCache) {
          const putPromise = edgeCache.put(cacheKey, response.clone()).catch(() => undefined);
          if (context.waitUntil) context.waitUntil(putPromise);
          else await putPromise;
        }
        return response;
      }
    } catch {
      // Fall through to graceful HTTP 200 null response
    }
    const fallbackBody = JSON.stringify({ stargazers_count: null, unavailable: true });
    inMemoryGitHubStarsCache = { body: fallbackBody, expiresAt: now + 300_000 };
    return new Response(fallbackBody, {
      status: 200,
      headers: {
        ...BASE_RESPONSE_HEADERS,
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=300, s-maxage=300',
        'X-WebPoB-Cache': 'FALLBACK',
      },
    });
  }

  if (!hasSafeHttpsAuthority(targetUrl)) {
    return jsonError(403, 'Target URL must use standard HTTPS without port or credentials');
  }

  if (!isAllowedGetTarget(targetUrl)) {
    return jsonError(
      403,
      ALLOWED_GET_HOSTS.has(targetUrl.hostname)
        ? `Path not allowed for host: ${targetUrl.hostname}${targetUrl.pathname}`
        : `Host not allowed: ${targetUrl.hostname}`,
    );
  }

  // Check Cloudflare Edge Cache first so popular share links return in <50ms without hitting upstream
  const cacheUrl = new URL(reqUrl);
  const characterWindow = isCharacterWindow(targetUrl);
  // Rotate namespace and validate cached hits so legacy HTML/challenge entries are never replayed.
  if (characterWindow) cacheUrl.pathname += '/character-json-v2';
  const cacheKey = new Request(cacheUrl.toString(), { method: 'GET' });
  if (edgeCache) {
    const cached = await edgeCache.match(cacheKey);
    if (cached) {
      if (!characterWindow) {
        return withFreshCacheHitHeaders(cached);
      }
      const cachedText = await cached.clone().text();
      if (
        cached.status === 200 &&
        !cached.headers.get('X-WebPoB-Upstream-Challenge') &&
        isCacheableCharacterWindowBody(cachedText, cached.headers.get('Content-Type'))
      ) {
        return withFreshCacheHitHeaders(cached);
      }
      await cached.body?.cancel?.().catch(() => undefined);
    }
  }

  const getDeadline = Date.now() + UPSTREAM_TIMEOUT_MS;
  const fetched = await fetchAllowlistedGetUpstream(targetUrl, getDeadline);
  if (!fetched.ok) {
    return jsonError(fetched.status, fetched.error);
  }
  const upstream = fetched.response;

  const bounded = await readBoundedText(upstream, MAX_UPSTREAM_BYTES, getDeadline);
  if (!bounded.ok) {
    return bounded.reason === 'timeout'
      ? jsonError(504, 'Upstream response timed out')
      : jsonError(413, 'Upstream response too large');
  }
  const body = bounded.text;
  const contentType = upstream.headers.get('Content-Type');
  const upstreamChallenge = upstream.headers.get('cf-mitigated')?.trim()
    ? 'cloudflare'
    : undefined;
  const characterValidJson = !characterWindow || isCacheableCharacterWindowBody(body, contentType);
  const isCacheable = upstream.status === 200 && body.length > 0 && characterValidJson && !upstreamChallenge;
  const response = new Response(body, {
    status: upstream.status,
    headers: {
      ...BASE_RESPONSE_HEADERS,
      ...retryAfterHeaders(upstream),
      'Content-Type': resolveSafeProxyContentType(contentType),
      'Cache-Control': isCacheable
        ? 'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400'
        : 'no-store',
      'X-WebPoB-Cache': 'MISS',
      ...(upstreamChallenge ? { 'X-WebPoB-Upstream-Challenge': upstreamChallenge } : {}),
    },
  });

  if (isCacheable && edgeCache) {
    const putPromise = edgeCache.put(cacheKey, response.clone()).catch(() => undefined);
    if (context.waitUntil) context.waitUntil(putPromise);
    else await putPromise;
  }

  return response;
};

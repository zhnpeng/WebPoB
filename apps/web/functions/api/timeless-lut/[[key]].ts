interface GatewayContext {
  request: Request;
  params: { key?: string | string[] };
  env: { TIMELESS_LUTS?: { get(key: string): Promise<{ body: ReadableStream; httpEtag?: string } | null> } };
  waitUntil(promise: Promise<unknown>): void;
}
const allowedKey = /^(gv|abyss-(?:tecrod|ulaman|kurgal|amanamu|zorath))\/[a-z0-9-]+\.bin$/;
const baseHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'Referrer-Policy': 'no-referrer',
};

export async function onRequest(context: GatewayContext): Promise<Response> {
  const { request } = context;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: baseHeaders });
  const key = Array.isArray(context.params.key) ? context.params.key.join('/') : context.params.key ?? '';
  if (!allowedKey.test(key)) return new Response('Invalid key', { status: 400, headers: baseHeaders });
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method not allowed', {
      status: 405,
      headers: { ...baseHeaders, Allow: 'GET, HEAD, OPTIONS' },
    });
  }
  const url = new URL(request.url);
  url.search = '';
  const cacheKey = new Request(url.toString(), { method: 'GET' });
  const cache = typeof caches !== 'undefined' ? (caches as unknown as { default?: Cache }).default : undefined;
  const hit = await cache?.match(cacheKey);
  if (hit) {
    const hitHeaders = new Headers(hit.headers);
    for (const [k, v] of Object.entries(baseHeaders)) {
      hitHeaders.set(k, v);
    }
    return request.method === 'HEAD'
      ? new Response(null, { status: hit.status, headers: hitHeaders })
      : new Response(hit.body, { status: hit.status, headers: hitHeaders });
  }
  if (!context.env.TIMELESS_LUTS) return new Response('Storage unavailable', { status: 503, headers: baseHeaders });
  const object = await context.env.TIMELESS_LUTS.get(key);
  if (!object) return new Response('Not found', { status: 404, headers: baseHeaders });
  const headers = new Headers({
    ...baseHeaders,
    'Content-Type': 'application/octet-stream',
    'Cache-Control': 'public, max-age=31536000, immutable',
  });
  if (object.httpEtag) headers.set('ETag', object.httpEtag);
  if (request.method === 'HEAD') {
    if (cache) context.waitUntil(cache.put(cacheKey, new Response(object.body, { headers })));
    else void object.body.cancel?.().catch(() => undefined);
    return new Response(null, { headers });
  }
  const response = new Response(object.body, { headers });
  if (cache) context.waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}

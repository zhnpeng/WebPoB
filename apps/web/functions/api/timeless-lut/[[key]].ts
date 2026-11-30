interface GatewayContext {
  request: Request;
  params: { key?: string | string[] };
  env: { TIMELESS_LUTS?: { get(key: string): Promise<{ body: ReadableStream; httpEtag?: string } | null> } };
  waitUntil(promise: Promise<unknown>): void;
}
const allowedKey = /^(gv|abyss-(?:tecrod|ulaman|kurgal|amanamu|zorath))\/[a-z0-9-]+\.bin$/;
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS' };

export async function onRequest(context: GatewayContext): Promise<Response> {
  const { request } = context;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  const key = Array.isArray(context.params.key) ? context.params.key.join('/') : context.params.key ?? '';
  if (!allowedKey.test(key)) return new Response('Invalid key', { status: 400, headers: cors });
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { ...cors, Allow: 'GET, HEAD, OPTIONS' } });
  const url = new URL(request.url);
  url.search = '';
  const cacheKey = new Request(url.toString(), { method: 'GET' });
  const cache = (caches as unknown as { default?: Cache }).default;
  const hit = await cache?.match(cacheKey);
  if (hit) return request.method === 'HEAD' ? new Response(null, { status: hit.status, headers: hit.headers }) : hit;
  if (!context.env.TIMELESS_LUTS) return new Response('Storage unavailable', { status: 503, headers: cors });
  const object = await context.env.TIMELESS_LUTS.get(key);
  if (!object) return new Response('Not found', { status: 404, headers: cors });
  const headers = new Headers({ ...cors, 'Content-Type': 'application/octet-stream', 'Cache-Control': 'public, max-age=31536000, immutable' });
  if (object.httpEtag) headers.set('ETag', object.httpEtag);
  const response = new Response(object.body, { headers });
  if (cache) context.waitUntil(cache.put(cacheKey, response.clone()));
  return request.method === 'HEAD' ? new Response(null, { headers }) : response;
}

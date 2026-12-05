import {
  FEEDBACK_MEDIA_KEY_RE,
  hmacSha256Hex,
  timingSafeEqualHex,
  type R2BucketLike,
} from '../_feedbackCrypto';

export interface FeedbackMediaContext {
  request: Request;
  params: { key?: string | string[] };
  env: {
    FEEDBACK_ASSETS?: R2BucketLike;
    FEEDBACK_MEDIA_SECRET?: string;
  };
}

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'Referrer-Policy': 'no-referrer',
};

function resolveContentType(key: string, fallback?: string): string {
  if (key.endsWith('.png')) return 'image/png';
  if (key.endsWith('.jpg')) return 'image/jpeg';
  if (key.endsWith('.webp')) return 'image/webp';
  if (key.endsWith('.txt')) return 'text/plain; charset=utf-8';
  return fallback || 'application/octet-stream';
}

export async function onRequest(context: FeedbackMediaContext): Promise<Response> {
  const { request, env } = context;
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: SECURITY_HEADERS });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method not allowed', {
      status: 405,
      headers: { ...SECURITY_HEADERS, Allow: 'GET, HEAD, OPTIONS' },
    });
  }

  const key = Array.isArray(context.params.key)
    ? context.params.key.join('/')
    : context.params.key ?? '';
  if (!FEEDBACK_MEDIA_KEY_RE.test(key)) {
    return new Response('Invalid media key', { status: 400, headers: SECURITY_HEADERS });
  }

  const secret = (env.FEEDBACK_MEDIA_SECRET ?? '').trim();
  if (!secret || !env.FEEDBACK_ASSETS) {
    return new Response('Media storage unavailable', { status: 503, headers: SECURITY_HEADERS });
  }

  const url = new URL(request.url);
  const sig = (url.searchParams.get('sig') ?? '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sig)) {
    return new Response('Forbidden', { status: 403, headers: SECURITY_HEADERS });
  }
  const expected = await hmacSha256Hex(secret, key);
  if (!timingSafeEqualHex(sig, expected)) {
    return new Response('Forbidden', { status: 403, headers: SECURITY_HEADERS });
  }

  const object = await env.FEEDBACK_ASSETS.get(key);
  if (!object) {
    return new Response('Not found', { status: 404, headers: SECURITY_HEADERS });
  }

  const headers = new Headers({
    ...SECURITY_HEADERS,
    'Content-Type': resolveContentType(key, object.httpMetadata?.contentType),
    'Cache-Control': 'private, max-age=86400',
  });
  if (object.httpEtag) {
    headers.set('ETag', object.httpEtag);
  }
  if (request.method === 'HEAD') {
    void object.body.cancel?.().catch(() => undefined);
    return new Response(null, { status: 200, headers });
  }
  return new Response(object.body, { status: 200, headers });
}

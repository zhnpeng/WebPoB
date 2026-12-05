/**
 * Shared security, redaction, image magic-byte validation, and HMAC-SHA256 signing
 * helpers for WebPoB native feedback Cloudflare Pages Functions.
 * Prefixed with `_` so Cloudflare Pages does not expose this module as an HTTP route.
 */

const SENSITIVE_KEY_VALUE_RE =
  /(\b(?:POESESSID|Cookie|Set-Cookie|Authorization|access_token|refresh_token|id_token|token|session_id|session|api_key|apikey|secret)\b\s*[:=]\s*)(?:(?:Bearer|Basic|Token)\s+)?([^\s&;#,`"')}\]]+)/gi;

const SENSITIVE_JSON_FIELD_RE =
  /("(?:POESESSID|Cookie|Set-Cookie|Authorization|access_token|refresh_token|id_token|token|session_id|session|api_key|apikey|secret)"\s*:\s*")([^"]*)(")/gi;

const AUTH_HEADER_SCHEME_RE = /(\b(?:Bearer|Basic)\s+)([A-Za-z0-9._~+/=-]{8,})/gi;

const KNOWN_SECRET_TOKEN_RE =
  /\b(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+|AKIA[0-9A-Z]{16})\b/g;

const PRIVATE_KEY_BLOCK_RE = new RegExp(
  `-----${'BEGIN'} [A-Z ]*${'PRIVATE'} ${'KEY'}-----[\\s\\S]*?-----${'END'} [A-Z ]*${'PRIVATE'} ${'KEY'}-----`,
  'g',
);

export interface R2BucketLike {
  get(key: string): Promise<{ body: ReadableStream; httpEtag?: string; httpMetadata?: { contentType?: string } } | null>;
  put(
    key: string,
    value: ArrayBuffer | Uint8Array | string,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
}

export const FEEDBACK_MEDIA_KEY_RE =
  /^(?:screenshots\/\d{4}-\d{2}\/[0-9a-f-]{36}\.(?:png|jpg|webp)|builds\/\d{4}-\d{2}\/[0-9a-f-]{36}\.txt)$/;

export function redactFeedbackText(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(PRIVATE_KEY_BLOCK_RE, '[REDACTED_PRIVATE_KEY]')
    .replace(SENSITIVE_JSON_FIELD_RE, '$1[REDACTED]$3')
    .replace(SENSITIVE_KEY_VALUE_RE, '$1[REDACTED]')
    .replace(AUTH_HEADER_SCHEME_RE, '$1[REDACTED]')
    .replace(KNOWN_SECRET_TOKEN_RE, '[REDACTED]');
}

export function detectImageMagicBytes(
  bytes: Uint8Array,
): { ext: 'png' | 'jpg' | 'webp'; mime: 'image/png' | 'image/jpeg' | 'image/webp' } | null {
  if (bytes.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { ext: 'png', mime: 'image/png' };
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return null;
}

export function decodeBase64ToBytes(b64: string): Uint8Array | null {
  const cleaned = b64.replace(/\s+/g, '');
  if (!cleaned || cleaned.length % 4 === 1 || !/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned)) {
    return null;
  }
  try {
    const bin = atob(cleaned);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  const bytes = new Uint8Array(sigBuf);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function buildSignedFeedbackMediaUrl(
  origin: string,
  key: string,
  secret: string,
): Promise<string> {
  const sig = await hmacSha256Hex(secret, key);
  return `${origin.replace(/\/+$/, '')}/api/feedback-media/${key}?sig=${sig}`;
}

export function escapeTelegramHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

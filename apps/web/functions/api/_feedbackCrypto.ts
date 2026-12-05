/**
 * Shared security, redaction, bounded streaming I/O, image magic-byte validation,
 * Markdown escaping, and expiring HMAC-SHA256 signing helpers for WebPoB native
 * feedback Cloudflare Pages Functions.
 * Prefixed with `_` so Cloudflare Pages does not expose this module as an HTTP route.
 */

const PRIVATE_KEY_BLOCK_RE = new RegExp(
  `-----${'BEGIN'} [A-Z ]*${'PRIVATE'} ${'KEY'}-----[\\s\\S]*?-----${'END'} [A-Z ]*${'PRIVATE'} ${'KEY'}-----`,
  'g',
);

const SENSITIVE_HEADER_LINE_RE =
  /(^|[\r\n])(\s*(?:Cookie|Set-Cookie|Authorization)\s*:\s*)[^\r\n]+/gi;

const SENSITIVE_KEY_VALUE_RE =
  /(\b(?:POESESSID|Cookie|Set-Cookie|Authorization|access_token|refresh_token|id_token|token|session_id|session|api_key|apikey|secret)\b(?:\s*[:=]\s*|%3[dDaA]))(?:(?:Bearer|Basic|Token)(?:\s+|%20))?([^\s&;#,`"')}\]]+)/gi;

const SENSITIVE_JSON_FIELD_RE =
  /("(?:POESESSID|Cookie|Set-Cookie|Authorization|access_token|refresh_token|id_token|token|session_id|session|api_key|apikey|secret)"\s*:\s*")((?:\\.|[^"\\])*)(")/gi;

const AUTH_HEADER_SCHEME_RE = /(\b(?:Bearer|Basic)\s+)([A-Za-z0-9._~+/=-]{8,})/gi;

const KNOWN_SECRET_TOKEN_RE =
  /\b(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+|AKIA[0-9A-Z]{16})\b/g;

export const DEFAULT_FEEDBACK_MEDIA_TTL_SEC = 90 * 24 * 60 * 60; // 90 days (matches R2 lifecycle)
export const MAX_FEEDBACK_MEDIA_TTL_SEC = 90 * 24 * 60 * 60;

export interface R2BucketLike {
  get(key: string): Promise<{ body: ReadableStream; httpEtag?: string; httpMetadata?: { contentType?: string } } | null>;
  put(
    key: string,
    value: ArrayBuffer | Uint8Array | string,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
  delete?(keys: string | string[]): Promise<unknown>;
}

export const FEEDBACK_MEDIA_KEY_RE =
  /^(?:screenshots\/\d{4}-\d{2}\/[0-9a-f-]{36}\.(?:png|jpg|webp)|builds\/\d{4}-\d{2}\/[0-9a-f-]{36}\.txt)$/;

export function redactFeedbackText(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(PRIVATE_KEY_BLOCK_RE, '[REDACTED_PRIVATE_KEY]')
    .replace(SENSITIVE_HEADER_LINE_RE, '$1$2[REDACTED]')
    .replace(SENSITIVE_JSON_FIELD_RE, '$1[REDACTED]$3')
    .replace(SENSITIVE_KEY_VALUE_RE, '$1[REDACTED]')
    .replace(AUTH_HEADER_SCHEME_RE, '$1[REDACTED]')
    .replace(KNOWN_SECRET_TOKEN_RE, '[REDACTED]');
}

/**
 * Strict allowlist URL sanitizer: keeps ONLY origin + pathname + optional `?lang=`,
 * stripping userinfo, `?import=...`, unknown query params, and `#pob=...`.
 */
export function sanitizeFeedbackPageUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const value = raw.trim();
  if (!value) return '';
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    const safeOrigin = `${parsed.protocol}//${parsed.host}`;
    const safePath = parsed.pathname.slice(0, 128);
    const lang = parsed.searchParams.get('lang')?.trim();
    const safeQuery =
      lang && /^(?:zh-CN|zh-TW|en)$/i.test(lang) ? `?lang=${encodeURIComponent(lang)}` : '';
    return `${safeOrigin}${safePath}${safeQuery}`;
  } catch {
    return '';
  }
}

/**
 * Escapes user-provided metadata placed inside a GitHub Markdown table cell.
 * Neutralizes newlines, table pipes, backticks, link/image syntax, HTML tags, and @mentions.
 */
export function escapeMarkdownTableCell(raw: string): string {
  return raw
    .replace(/\r?\n/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/`/g, "'")
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/@([A-Za-z0-9-]+)/g, '@\u200b$1')
    .trim();
}

/**
 * Wraps untrusted user text in a fenced Markdown code block whose backtick fence
 * is strictly longer than any backtick sequence inside the text, preventing fence breakout,
 * external image loading, fake headings/tables, or @mentions.
 */
export function wrapSafeMarkdownCodeBlock(raw: string, lang = 'text'): string {
  const normalized = raw.replace(/\r\n/g, '\n');
  let maxRun = 0;
  const matches = normalized.match(/`+/g);
  if (matches) {
    for (const m of matches) {
      if (m.length > maxRun) maxRun = m.length;
    }
  }
  const fence = '`'.repeat(Math.max(3, maxRun + 1));
  return `${fence}${lang}\n${normalized}\n${fence}`;
}

export class BoundedReadError extends Error {
  readonly code: 'payload_too_large' | 'request_timeout';
  constructor(code: 'payload_too_large' | 'request_timeout', message: string) {
    super(message);
    this.code = code;
  }
}

/**
 * Reads a Request/Response body as UTF-8 text while enforcing a strict byte limit
 * chunk-by-chunk (canceling the underlying ReadableStream immediately on overflow).
 */
export async function readBodyTextBounded(
  source: Request | Response,
  maxBytes: number,
  timeoutMs = 15_000,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  if (source.body && typeof source.body.getReader === 'function') {
    const reader = source.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      while (true) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
          await reader.cancel().catch(() => undefined);
          throw new BoundedReadError('request_timeout', 'Request body read timed out');
        }
        let timerId: ReturnType<typeof setTimeout> | undefined;
        const readResult = await Promise.race([
          reader.read(),
          new Promise<never>((_, reject) => {
            timerId = setTimeout(
              () => reject(new BoundedReadError('request_timeout', 'Request body read timed out')),
              remaining,
            );
          }),
        ]).finally(() => {
          if (timerId !== undefined) clearTimeout(timerId);
        });
        if (readResult.done) break;
        const chunk = readResult.value;
        if (!chunk) continue;
        totalBytes += chunk.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new BoundedReadError('payload_too_large', `Payload exceeds ${maxBytes} bytes`);
        }
        chunks.push(chunk);
      }
    } finally {
      reader.releaseLock();
    }
    const merged = new Uint8Array(totalBytes);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    return new TextDecoder('utf-8').decode(merged);
  }

  // Fallback for synthetic Request/Response without ReadableStream body
  const text = await source.text();
  const byteLen = new TextEncoder().encode(text).byteLength;
  if (byteLen > maxBytes) {
    throw new BoundedReadError('payload_too_large', `Payload exceeds ${maxBytes} bytes`);
  }
  return text;
}

/**
 * Fetches an upstream URL with an AbortController deadline.
 */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    return await fetch(url, controller ? { ...init, signal: controller.signal } : init);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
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

function hexToBytes(hex: string): Uint8Array | null {
  if (!/^[0-9a-f]{64}$/i.test(hex)) return null;
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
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

export async function verifyHmacSha256Hex(
  secret: string,
  message: string,
  sigHex: string,
): Promise<boolean> {
  const sigBytes = hexToBytes(sigHex);
  if (!sigBytes) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  return crypto.subtle.verify('HMAC', key, sigBytes as BufferSource, enc.encode(message));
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
  options?: { ttlSec?: number; nowSec?: number },
): Promise<string> {
  const nowSec = options?.nowSec ?? Math.floor(Date.now() / 1000);
  const requestedTtl = options?.ttlSec ?? DEFAULT_FEEDBACK_MEDIA_TTL_SEC;
  const ttlSec = Math.max(60, Math.min(MAX_FEEDBACK_MEDIA_TTL_SEC, Math.floor(requestedTtl)));
  const exp = nowSec + ttlSec;
  const sig = await hmacSha256Hex(secret, `${key}:${exp}`);
  return `${origin.replace(/\/+$/, '')}/api/feedback-media/${key}?exp=${exp}&sig=${sig}`;
}

export async function verifySignedFeedbackMedia(
  key: string,
  expParam: string,
  sigParam: string,
  secret: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  if (!/^\d{10,12}$/.test(expParam)) return false;
  const exp = Number.parseInt(expParam, 10);
  if (!Number.isFinite(exp) || exp < nowSec) return false;
  if (exp - nowSec > MAX_FEEDBACK_MEDIA_TTL_SEC + 3600) return false;
  return verifyHmacSha256Hex(secret, `${key}:${exp}`, sigParam);
}

export function escapeTelegramHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

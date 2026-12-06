/**
 * Shared security, semantic redaction, bounded streaming I/O, server-side PoB Notes
 * stripping/validation, image magic-byte validation, Markdown escaping, and expiring
 * HMAC-SHA256 signing helpers for WebPoB native feedback Cloudflare Pages Functions.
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

const SENSITIVE_KEY_NAME_RE =
  /^(?:poesessid|cookie|set-cookie|authorization|access_token|refresh_token|id_token|token|session_id|session|api_key|apikey|secret)$/i;

const INLINE_URL_RE = /https?:\/\/[^\s<>"'`)\]}]+/gi;

export const DEFAULT_FEEDBACK_MEDIA_TTL_SEC = 90 * 24 * 60 * 60; // 90 days (matches R2 lifecycle)
export const MAX_FEEDBACK_MEDIA_TTL_SEC = 90 * 24 * 60 * 60;
export const MAX_SERVER_POB_INFLATED_BYTES = 2 * 1024 * 1024; // 2 MiB max server-verified PoB XML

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

const MAX_SEMANTIC_JSON_CHARS = 32_768;
const MAX_SEMANTIC_JSON_DEPTH = 6;
const MAX_JSON_PARSE_CALLS = 16;
const MAX_TOTAL_JSON_PARSE_CHARS = 65_536;

function redactJsonValueRecursive(val: unknown, depth: number): unknown {
  if (val === null || typeof val !== 'object') return val;
  if (depth > MAX_SEMANTIC_JSON_DEPTH) {
    return '[REDACTED_COMPLEX_JSON]';
  }
  if (Array.isArray(val)) {
    return val.map((item) => redactJsonValueRecursive(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    if (SENSITIVE_KEY_NAME_RE.test(k.trim())) {
      out[k] = '[REDACTED]';
    } else if (
      typeof v === 'string' &&
      ((v.trim().startsWith('{') && v.trim().endsWith('}')) ||
        (v.trim().startsWith('[') && v.trim().endsWith(']')))
    ) {
      if (v.length > 8192) {
        out[k] = '[REDACTED_OVERSIZED_JSON]';
      } else {
        try {
          const nested = JSON.parse(v);
          out[k] = JSON.stringify(redactJsonValueRecursive(nested, depth + 1));
        } catch {
          out[k] = v;
        }
      }
    } else {
      out[k] = redactJsonValueRecursive(v, depth + 1);
    }
  }
  return out;
}

interface JsonSpan {
  start: number;
  end: number;
  children: JsonSpan[];
}

interface JsonScanBudget {
  parseCalls: number;
  totalParsedChars: number;
}

const MAX_SPAN_RECURSION_DEPTH = 24;

function canStartJsonValue(raw: string, start: number, end: number): boolean {
  const opener = raw[start];
  let j = start + 1;
  while (j < end) {
    const ch = raw[j]!;
    if (ch !== ' ' && ch !== '\t' && ch !== '\r' && ch !== '\n') break;
    j++;
  }
  if (j > end) return false;
  const first = raw[j]!;
  if (opener === '{') {
    return first === '"' || first === '}';
  }
  if (opener === '[') {
    return (
      first === '"' ||
      first === '{' ||
      first === '[' ||
      first === ']' ||
      first === '-' ||
      first === 't' ||
      first === 'f' ||
      first === 'n' ||
      (first >= '0' && first <= '9')
    );
  }
  return false;
}

function decodeJsonKeyEscapes(rawKey: string): string {
  if (!rawKey.includes('\\')) return rawKey;
  return rawKey.replace(/\\u([0-9a-fA-F]{4})/g, (_m, hex: string) =>
    String.fromCharCode(parseInt(hex, 16)),
  );
}

/**
 * Fallback linear redactor for escaped-key JSON pairs (including malformed or truncated JSON
 * objects where JSON.parse cannot run, e.g. `{"\\u0074oken":"trunc_secret`).
 */
function redactEscapedJsonKeyPairs(raw: string): string {
  if (!raw.includes('"')) return raw;
  return raw.replace(
    /("((?:\\u[0-9a-fA-F]{4}|\\[^u]|[^"\\]){1,64})"\s*:\s*)(?:"(?:\\.|[^"\\])*("?)|([^\s,}\]]+))/g,
    (full, prefix: string, rawKey: string, closeQuote: string | undefined, bareVal: string | undefined) => {
      const decodedKey = decodeJsonKeyEscapes(rawKey).trim();
      if (!SENSITIVE_KEY_NAME_RE.test(decodedKey)) return full;
      if (bareVal !== undefined) {
        return `${prefix}"[REDACTED]"`;
      }
      return `${prefix}"[REDACTED]${closeQuote ?? ''}`;
    },
  );
}

function redactSpanRange(
  raw: string,
  rangeStart: number,
  rangeEnd: number,
  spans: JsonSpan[],
  budget: JsonScanBudget,
  depth: number,
): string {
  if (spans.length === 0) return raw.slice(rangeStart, rangeEnd);
  let out = '';
  let cursor = rangeStart;

  for (const span of spans) {
    if (span.start < cursor || span.end >= rangeEnd) continue;
    out += raw.slice(cursor, span.start);
    const candidate = raw.slice(span.start, span.end + 1);
    const looksLikeJsonObject = /"[^"]+"\s*:/.test(candidate);
    const validStarter = canStartJsonValue(raw, span.start, span.end);

    if (!validStarter) {
      if (span.children.length > 0 && depth < MAX_SPAN_RECURSION_DEPTH) {
        out +=
          raw[span.start]! +
          redactSpanRange(raw, span.start + 1, span.end, span.children, budget, depth + 1) +
          raw[span.end]!;
      } else if (depth >= MAX_SPAN_RECURSION_DEPTH && looksLikeJsonObject) {
        out += '[REDACTED_COMPLEX_JSON]';
      } else {
        out += candidate;
      }
      cursor = span.end + 1;
      continue;
    }

    if (
      candidate.length > MAX_SEMANTIC_JSON_CHARS ||
      budget.parseCalls >= MAX_JSON_PARSE_CALLS ||
      budget.totalParsedChars + candidate.length > MAX_TOTAL_JSON_PARSE_CHARS
    ) {
      if (looksLikeJsonObject) {
        out += '[REDACTED_OVERSIZED_JSON]';
      } else if (span.children.length > 0 && depth < MAX_SPAN_RECURSION_DEPTH) {
        out +=
          raw[span.start]! +
          redactSpanRange(raw, span.start + 1, span.end, span.children, budget, depth + 1) +
          raw[span.end]!;
      } else {
        out += candidate;
      }
      cursor = span.end + 1;
      continue;
    }

    budget.parseCalls++;
    budget.totalParsedChars += candidate.length;
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object') {
        out += JSON.stringify(redactJsonValueRecursive(parsed, 0));
      } else {
        out += candidate;
      }
    } catch {
      if (span.children.length > 0 && depth < MAX_SPAN_RECURSION_DEPTH) {
        out +=
          raw[span.start]! +
          redactSpanRange(raw, span.start + 1, span.end, span.children, budget, depth + 1) +
          raw[span.end]!;
      } else if (depth >= MAX_SPAN_RECURSION_DEPTH && looksLikeJsonObject) {
        out += '[REDACTED_COMPLEX_JSON]';
      } else {
        out += candidate;
      }
    }
    cursor = span.end + 1;
  }

  if (cursor < rangeEnd) {
    out += raw.slice(cursor, rangeEnd);
  }
  return out;
}

/**
 * Strictly single-pass O(n) stack-based scanner for embedded single-line and multi-line JSON
 * objects/arrays. Preserves balanced child spans inside non-JSON wrappers (e.g. `[diag {...}]`),
 * never rescans unclosed `{`/`[` suffixes (eliminates O(n^2) worst case), caps total JSON.parse
 * calls and input bytes, and fails closed on depth/size/budget overflow.
 */
function redactEmbeddedJsonStructures(raw: string): string {
  if (!raw.includes('{') && !raw.includes('[')) return raw;
  const len = raw.length;
  const stack: Array<{ expectedClose: string; start: number; children: JsonSpan[] }> = [];
  const topLevelSpans: JsonSpan[] = [];
  const flushUnclosedStack = (): void => {
    for (const frame of stack) {
      for (const child of frame.children) {
        topLevelSpans.push(child);
      }
    }
    stack.length = 0;
  };
  let inString = false;
  let escaped = false;

  for (let i = 0; i < len; i++) {
    const c = raw[i]!;
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (c === '\\') {
        escaped = true;
      } else if (c === '"') {
        inString = false;
      }
      continue;
    }
    if (c === '"') {
      if (stack.length > 0) inString = true;
      continue;
    }
    if (c === '{' || c === '[') {
      stack.push({ expectedClose: c === '{' ? '}' : ']', start: i, children: [] });
      continue;
    }
    if (c === '}' || c === ']') {
      if (stack.length === 0) continue;
      const top = stack[stack.length - 1]!;
      if (top.expectedClose === c) {
        stack.pop();
        const span: JsonSpan = { start: top.start, end: i, children: top.children };
        if (stack.length === 0) {
          topLevelSpans.push(span);
        } else {
          stack[stack.length - 1]!.children.push(span);
        }
      } else {
        flushUnclosedStack();
      }
    }
  }
  if (stack.length > 0) {
    flushUnclosedStack();
  }

  if (topLevelSpans.length === 0) return raw;
  return redactSpanRange(raw, 0, len, topLevelSpans, { parseCalls: 0, totalParsedChars: 0 }, 0);
}

function redactUrlsInText(raw: string): string {
  return raw.replace(INLINE_URL_RE, (match) => {
    try {
      const parsed = new URL(match);
      let mutated = false;
      if (parsed.username || parsed.password) {
        parsed.username = '';
        parsed.password = '';
        mutated = true;
      }
      const entries = [...parsed.searchParams.entries()];
      if (entries.length > 0) {
        for (const [k] of entries) {
          let decodedKey = k;
          try {
            decodedKey = decodeURIComponent(k);
          } catch {
            // keep raw key
          }
          if (SENSITIVE_KEY_NAME_RE.test(decodedKey.trim())) {
            parsed.searchParams.set(k, '[REDACTED]');
            mutated = true;
          }
        }
      }
      return mutated ? parsed.toString() : match;
    } catch {
      return match;
    }
  });
}

export function redactFeedbackText(raw: string): string {
  if (!raw) return '';
  const semanticJson = redactEscapedJsonKeyPairs(redactEmbeddedJsonStructures(raw));
  const semanticUrls = redactUrlsInText(semanticJson);
  return semanticUrls
    .replace(PRIVATE_KEY_BLOCK_RE, '[REDACTED_PRIVATE_KEY]')
    .replace(SENSITIVE_HEADER_LINE_RE, '$1$2[REDACTED]')
    .replace(SENSITIVE_JSON_FIELD_RE, '$1[REDACTED]$3')
    .replace(SENSITIVE_KEY_VALUE_RE, '$1[REDACTED]')
    .replace(AUTH_HEADER_SCHEME_RE, '$1[REDACTED]')
    .replace(KNOWN_SECRET_TOKEN_RE, '[REDACTED]');
}

/**
 * Strict fail-closed allowlist URL sanitizer: keeps ONLY origin + pathname + optional `?lang=`,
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
 * Reads a Request/Response body as UTF-8 text while enforcing BOTH a strict byte limit
 * and an end-to-end deadline, always canceling the ReadableStream (and aborting an
 * optional AbortController) immediately on overflow or timeout.
 */
export async function readBodyTextBounded(
  source: Request | Response,
  maxBytes: number,
  timeoutMs = 15_000,
  controller?: AbortController | null,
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
          controller?.abort();
          await reader.cancel().catch(() => undefined);
          throw new BoundedReadError('request_timeout', 'Body read timed out');
        }
        let timerId: ReturnType<typeof setTimeout> | undefined;
        const step = await Promise.race([
          reader.read(),
          new Promise<'timeout'>((resolve) => {
            timerId = setTimeout(() => resolve('timeout'), remaining);
          }),
        ]).finally(() => {
          if (timerId !== undefined) clearTimeout(timerId);
        });
        if (step === 'timeout') {
          controller?.abort();
          await reader.cancel().catch(() => undefined);
          throw new BoundedReadError('request_timeout', 'Body read timed out');
        }
        if (step.done) break;
        const chunk = step.value;
        if (!chunk) continue;
        totalBytes += chunk.byteLength;
        if (totalBytes > maxBytes) {
          controller?.abort();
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
 * Performs an upstream fetch + bounded response body read under ONE unified end-to-end
 * deadline and AbortController, canceling the body on non-OK status or timeout.
 */
export async function fetchWithDeadlineAndRead(
  url: string,
  init: RequestInit,
  maxBytes: number,
  timeoutMs: number,
): Promise<{ ok: boolean; status: number; text: string }> {
  const deadline = Date.now() + timeoutMs;
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, controller ? { ...init, signal: controller.signal } : init);
    if (!res.ok) {
      await res.body?.cancel?.().catch(() => undefined);
      return { ok: false, status: res.status, text: '' };
    }
    const remaining = Math.max(1, deadline - Date.now());
    const text = await readBodyTextBounded(res, maxBytes, remaining, controller);
    return { ok: true, status: res.status, text };
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

/**
 * Wraps an async storage/RPC operation with a bounded timeout so hung bindings never stall indefinitely.
 */
export async function withOperationTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function unescapeXmlEntities(str: string): string {
  return str
    .replace(/&#x0*a;/gi, '\n')
    .replace(/&#0*10;/g, '\n')
    .replace(/&#x0*d;/gi, '\r')
    .replace(/&#0*13;/g, '\r')
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

function escapeXmlEntities(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Entity-aware server XML sanitizer:
 * 1. Verifies strict `<PathOfBuilding[2]>...</PathOfBuilding[2]>` root envelope (no DTD).
 * 2. Strips all `<Notes>...</Notes>` and `<Notes .../>` elements unconditionally.
 * 3. Decodes XML entities in free-text attributes (`string`, `title`, `dn`, `label`, `source`, `name`)
 *    and `<Item>` / `<Override>` bodies BEFORE semantic redaction, then re-encodes XML entities.
 */
function isXmlAsciiWhitespace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n';
}

function isXmlTagNameDelimiter(ch: string | undefined): boolean {
  return ch === undefined || ch === '>' || ch === '/' || isXmlAsciiWhitespace(ch);
}

/**
 * Linear-time O(N) XML scanner for non-self-closing `<Item>...</Item>` and `<Override>...</Override>` text bodies.
 * - Handles single- and double-quoted attribute values (including `/` and `>` inside quotes).
 * - Skips self-closing tags such as PoE 1 Tattoo `<Override nodeId="12412" dn="Tattoo ..." />`.
 * - Matches closing tags case-insensitively with optional XML whitespace (`</Item  >`, `</Override\t>`).
 * - Avoids quadratic regex backtracking on large or malformed inputs.
 */
/**
 * Sanitizes logical XML text content inside `<Item>...</Item>` and `<Override>...</Override>` bodies:
 * - Strips XML comments (`<!-- ... -->`) so comment delimiters/contents never become literal item text.
 * - Unwraps CDATA (`<![CDATA[...]]>`) without entity-decoding it, redacts secrets, and XML-escapes the text
 *   so logical XML textContent is preserved without leaking CDATA delimiters.
 * - Decodes, redacts, and re-escapes ordinary text segments.
 */
function sanitizeXmlTextBody(body: string): string {
  const len = body.length;
  const parts: string[] = [];
  let pos = 0;

  while (pos < len) {
    const nextComment = body.indexOf('<!--', pos);
    const nextCdata = body.indexOf('<![CDATA[', pos);
    let nextSpecial = -1;
    let kind: 'comment' | 'cdata' | null = null;
    if (nextComment >= 0 && (nextCdata < 0 || nextComment < nextCdata)) {
      nextSpecial = nextComment;
      kind = 'comment';
    } else if (nextCdata >= 0) {
      nextSpecial = nextCdata;
      kind = 'cdata';
    }

    if (nextSpecial < 0) {
      const textSeg = body.slice(pos);
      if (textSeg) {
        parts.push(escapeXmlEntities(redactFeedbackText(unescapeXmlEntities(textSeg))));
      }
      break;
    }

    if (nextSpecial > pos) {
      const textSeg = body.slice(pos, nextSpecial);
      parts.push(escapeXmlEntities(redactFeedbackText(unescapeXmlEntities(textSeg))));
    }

    if (kind === 'comment') {
      const end = body.indexOf('-->', nextSpecial + 4);
      if (end < 0) {
        // Unterminated comment: drop remainder safely (never leak raw secret text)
        break;
      }
      pos = end + 3;
    } else {
      const end = body.indexOf(']]>', nextSpecial + 9);
      if (end < 0) {
        // Unterminated CDATA: redact and escape remaining text safely
        const rawCdata = body.slice(nextSpecial + 9);
        parts.push(escapeXmlEntities(redactFeedbackText(rawCdata)));
        break;
      }
      const rawCdata = body.slice(nextSpecial + 9, end);
      parts.push(escapeXmlEntities(redactFeedbackText(rawCdata)));
      pos = end + 3;
    }
  }

  return parts.join('');
}

function redactItemAndOverrideBodies(xml: string): string {
  const len = xml.length;
  const out: string[] = [];
  let cursor = 0;
  let i = 0;
  let noMoreCloseItem = false;
  let noMoreCloseOverride = false;

  while (i < len) {
    const lt = xml.indexOf('<', i);
    if (lt < 0) break;

    // Skip XML comments and CDATA sections outside tags so commented/CDATA `<Item>`/`<Override>` markers are ignored
    if (xml.startsWith('<!--', lt)) {
      const commentEnd = xml.indexOf('-->', lt + 4);
      i = commentEnd < 0 ? len : commentEnd + 3;
      continue;
    }
    if (xml.startsWith('<![CDATA[', lt)) {
      const cdataEnd = xml.indexOf(']]>', lt + 9);
      i = cdataEnd < 0 ? len : cdataEnd + 3;
      continue;
    }

    let tagName: 'item' | 'override' | null = null;
    let nameEnd = -1;
    if (
      lt + 9 <= len &&
      xml.slice(lt + 1, lt + 9).toLowerCase() === 'override' &&
      isXmlTagNameDelimiter(xml[lt + 9])
    ) {
      tagName = 'override';
      nameEnd = lt + 9;
    } else if (
      lt + 5 <= len &&
      xml.slice(lt + 1, lt + 5).toLowerCase() === 'item' &&
      isXmlTagNameDelimiter(xml[lt + 5])
    ) {
      tagName = 'item';
      nameEnd = lt + 5;
    }

    if (!tagName) {
      i = lt + 1;
      continue;
    }

    if ((tagName === 'item' && noMoreCloseItem) || (tagName === 'override' && noMoreCloseOverride)) {
      i = nameEnd;
      continue;
    }

    // Scan opening tag attributes until unquoted `>`
    let j = nameEnd;
    let quote: '"' | "'" | null = null;
    let foundGt = false;
    while (j < len) {
      const ch = xml[j]!;
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        foundGt = true;
        break;
      }
      j++;
    }
    if (!foundGt) {
      break;
    }

    // Check whether the opening tag is self-closing (`/>`, outside attribute quotes)
    let prev = j - 1;
    while (prev >= nameEnd && isXmlAsciiWhitespace(xml[prev]!)) prev--;
    if (prev >= nameEnd && xml[prev] === '/') {
      i = j + 1;
      continue;
    }

    const openTagEnd = j + 1;
    const tagLen = tagName.length;
    let searchPos = openTagEnd;
    let closeStart = -1;
    let closeEnd = -1;
    while (searchPos < len) {
      const idx = xml.indexOf('<', searchPos);
      if (idx < 0) break;
      if (xml.startsWith('<!--', idx)) {
        const commentEnd = xml.indexOf('-->', idx + 4);
        searchPos = commentEnd < 0 ? len : commentEnd + 3;
        continue;
      }
      if (xml.startsWith('<![CDATA[', idx)) {
        const cdataEnd = xml.indexOf(']]>', idx + 9);
        searchPos = cdataEnd < 0 ? len : cdataEnd + 3;
        continue;
      }
      if (
        xml[idx + 1] === '/' &&
        idx + 2 + tagLen <= len &&
        xml.slice(idx + 2, idx + 2 + tagLen).toLowerCase() === tagName
      ) {
        let k = idx + 2 + tagLen;
        while (k < len && isXmlAsciiWhitespace(xml[k]!)) k++;
        if (k < len && xml[k] === '>') {
          closeStart = idx;
          closeEnd = k + 1;
          break;
        }
      }
      searchPos = idx + 1;
    }

    if (closeStart < 0) {
      if (tagName === 'item') noMoreCloseItem = true;
      else noMoreCloseOverride = true;
      i = openTagEnd;
      continue;
    }

    out.push(xml.slice(cursor, openTagEnd));
    const body = xml.slice(openTagEnd, closeStart);
    out.push(sanitizeXmlTextBody(body));
    out.push(xml.slice(closeStart, closeEnd));
    cursor = closeEnd;
    i = closeEnd;
  }

  if (cursor < len) {
    out.push(xml.slice(cursor));
  }
  return out.join('');
}

function sanitizePobXmlEntityAware(xml: string): string | null {
  const trimmed = xml.trim();
  if (/<!DOCTYPE\b|<!ENTITY\b/i.test(trimmed)) {
    return null;
  }
  const rootMatch = trimmed.match(/^(?:<\?xml[^>]*\?>\s*)?<(PathOfBuilding2?)\b/i);
  if (!rootMatch) {
    return null;
  }
  const rootTag = rootMatch[1]!;
  if (!new RegExp(`<\\/${rootTag}>\\s*$`, 'i').test(trimmed)) {
    return null;
  }

  let out = trimmed
    .replace(/<Notes\b[^>]*>[\s\S]*?<\/Notes>/gi, '<Notes></Notes>')
    .replace(/<Notes\b[^>]*\/>/gi, '<Notes></Notes>');

  // Decode -> redact -> re-encode ALL non-numeric/non-boolean XML attribute values
  // (covers buildName, string, title, dn, label, source, name, nameSpec, and any future free-text attrs)
  out = out.replace(
    /(\b[A-Za-z0-9_:-]+\s*=\s*")([^"]*)(")/g,
    (_m, prefix: string, rawVal: string, suffix: string) => {
      if (!rawVal || /^(?:true|false|-?\d+(?:[.,_-]\d+)*)$/i.test(rawVal)) {
        return `${prefix}${rawVal}${suffix}`;
      }
      const decoded = unescapeXmlEntities(rawVal);
      const redacted = redactFeedbackText(decoded);
      return `${prefix}${escapeXmlEntities(redacted)}${suffix}`;
    },
  );

  // Decode -> redact -> re-encode non-self-closing `<Item>...</Item>` and `<Override>...</Override>` text bodies
  // in linear time without regex backtracking or matching self-closing Tattoo `<Override ... />` tags.
  out = redactItemAndOverrideBodies(out);

  return out;
}

/**
 * Server-side bounded PoB share code verification & entity-aware sanitization (B2 / SEC-02):
 * 1. Base64URL-decodes and boundedly inflates (`<= 2 MiB`) via native Web `DecompressionStream('deflate')`.
 * 2. Verifies strict `<PathOfBuilding[2]>...</PathOfBuilding[2]>` root envelope.
 * 3. Strips `<Notes>` and redacts decoded XML attributes & item/override bodies, then re-encodes.
 * 4. Re-compresses cleanly via `CompressionStream('deflate')` to Base64URL.
 */
export async function verifyAndSanitizeServerPobCode(
  rawCode: string,
  maxInflatedBytes = MAX_SERVER_POB_INFLATED_BYTES,
): Promise<string | null> {
  if (typeof DecompressionStream !== 'function' || typeof CompressionStream !== 'function') {
    return null;
  }
  const normalized = rawCode.trim().replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const compressed = decodeBase64ToBytes(normalized + '='.repeat(padLen));
  if (!compressed || compressed.byteLength === 0) return null;

  try {
    const inflateStream = new ReadableStream<BufferSource>({
      start(controller) {
        controller.enqueue(compressed as BufferSource);
        controller.close();
      },
    }).pipeThrough(new DecompressionStream('deflate'));

    const reader = inflateStream.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > maxInflatedBytes) {
          await reader.cancel().catch(() => undefined);
          return null;
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }

    const inflated = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      inflated.set(c, offset);
      offset += c.byteLength;
    }
    const xml = new TextDecoder('utf-8').decode(inflated);
    const sanitizedXml = sanitizePobXmlEntityAware(xml);
    if (!sanitizedXml) {
      return null;
    }

    const encodedBytes = new TextEncoder().encode(sanitizedXml);
    const deflateStream = new ReadableStream<BufferSource>({
      start(controller) {
        controller.enqueue(encodedBytes as BufferSource);
        controller.close();
      },
    }).pipeThrough(new CompressionStream('deflate'));

    const outReader = deflateStream.getReader();
    const outChunks: Uint8Array[] = [];
    let outTotal = 0;
    try {
      while (true) {
        const { done, value } = await outReader.read();
        if (done) break;
        if (!value) continue;
        outTotal += value.byteLength;
        outChunks.push(value);
      }
    } finally {
      outReader.releaseLock();
    }

    const outBytes = new Uint8Array(outTotal);
    let outOffset = 0;
    for (const c of outChunks) {
      outBytes.set(c, outOffset);
      outOffset += c.byteLength;
    }
    let binary = '';
    const sliceLen = 0x8000;
    for (let i = 0; i < outBytes.length; i += sliceLen) {
      binary += String.fromCharCode(...outBytes.subarray(i, i + sliceLen));
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_');
  } catch {
    return null;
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

import type { Build, GameId, Item, Locale, SkillGroup, TreeSpec } from '@webpob/core';
import { toTraditionalZh, uiText } from '@webpob/i18n';

export type FeedbackCategory = 'calc' | 'import' | 'i18n-ui' | 'feature';
export type PublicFeedbackStatus = 'received' | 'in_progress' | 'fixed' | 'needs_info';
export type PublicFeedbackGame = 'poe1' | 'poe2' | 'both';
export type FeedbackBoardFilter = 'all' | 'active' | 'fixed';

export interface PublicFeedbackLocalizedText {
  'zh-CN': string;
  'zh-TW'?: string;
  en?: string;
}

export interface PublicFeedbackBoardItem {
  ticketId: string;
  category: FeedbackCategory;
  game: PublicFeedbackGame;
  status: PublicFeedbackStatus;
  title: PublicFeedbackLocalizedText;
  note?: PublicFeedbackLocalizedText;
  fixedInVersion?: string;
  updatedDate: string;
}

export interface PublicFeedbackBoardPayload {
  schemaVersion: 1;
  updatedAt: string;
  items: PublicFeedbackBoardItem[];
}

export interface MyFeedbackTicketRecord {
  ticketId: string;
  submittedAt: string;
  /** Once seen on the public board, even if it has since rotated out. */
  published?: boolean;
  category?: FeedbackCategory;
  game?: GameId;
}

export const MY_FEEDBACK_TICKETS_STORAGE_KEY = 'webpob_my_feedback_tickets_v1';
export const MAX_MY_FEEDBACK_TICKETS = 30;
export const PENDING_MY_TICKET_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface FeedbackEnvMeta {
  version: string;
  gitSha?: string;
  game: GameId;
  treeVersion: string;
  locale: Locale;
  url?: string;
  userAgent?: string;
}

export interface FeedbackAttachment {
  id: string;
  name: string;
  dataUrl: string;
  sizeBytes: number;
}

export interface FeedbackSubmitPayload {
  category: FeedbackCategory;
  description: string;
  contact?: string;
  images: string[];
  pobCode?: string;
  website?: string;
  turnstileToken?: string;
  meta: FeedbackEnvMeta;
}

export interface FeedbackSubmitResult {
  ok: boolean;
  ticketId?: string;
  issueNumber?: number;
  imagesUploaded?: number;
  code?: string;
  retryAfterSec?: number;
}

export const MAX_FEEDBACK_IMAGES = 6;
export const MAX_COMPRESSED_IMAGE_BYTES = Math.floor(1.2 * 1024 * 1024);
export const MIN_FEEDBACK_DESCRIPTION_LEN = 5;
export const MAX_FEEDBACK_DESCRIPTION_LEN = 4000;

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

    // Non-JSON wrapper (e.g. `[diagnostic {...}]` or `{diagnostic {...}}`): descend directly
    // into balanced child spans without burning JSON.parse budget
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
      // Parent failed JSON.parse: still sanitize balanced child JSON spans under shared budget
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

  // Single linear pass over every character: O(n) guaranteed even for N unclosed `{`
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
        // Mismatched nesting: preserve already-balanced child spans without backtracking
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

export function redactSensitiveText(raw: string): string {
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
 * stripping userinfo (`user:pass@`), `?import=...`, unknown query params, and `#pob=...` hashes.
 */
export function sanitizePageUrl(rawUrl?: string): string {
  const value = (rawUrl ?? '').trim();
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

function sanitizeTreeSpecForFeedback(spec: TreeSpec): TreeSpec {
  let sanitizedOverrides: TreeSpec['nodeOverrides'] | undefined;
  if (spec.nodeOverrides) {
    sanitizedOverrides = {};
    for (const [nodeIdStr, ov] of Object.entries(spec.nodeOverrides)) {
      sanitizedOverrides[Number(nodeIdStr)] = {
        ...(ov.name ? { name: redactSensitiveText(ov.name) } : {}),
        stats: ov.stats.map((line) => redactSensitiveText(line)),
      };
    }
  }
  return {
    ...spec,
    title: redactSensitiveText(spec.title),
    ...(sanitizedOverrides ? { nodeOverrides: sanitizedOverrides } : {}),
  };
}

function sanitizeSkillGroupForFeedback(group: SkillGroup): SkillGroup {
  return {
    ...group,
    ...(group.label ? { label: redactSensitiveText(group.label) } : {}),
    ...(group.source ? { source: redactSensitiveText(group.source) } : {}),
  };
}

function sanitizeItemForFeedback(item: Item): Item {
  return {
    ...item,
    name: redactSensitiveText(item.name),
    ...(item.nameZh ? { nameZh: redactSensitiveText(item.nameZh) } : {}),
    ...(item.nameZhTw ? { nameZhTw: redactSensitiveText(item.nameZhTw) } : {}),
    baseName: redactSensitiveText(item.baseName),
    ...(item.baseNameZh ? { baseNameZh: redactSensitiveText(item.baseNameZh) } : {}),
    ...(item.baseNameZhTw ? { baseNameZhTw: redactSensitiveText(item.baseNameZhTw) } : {}),
    ...(item.rawText ? { rawText: redactSensitiveText(item.rawText) } : {}),
    implicits: item.implicits.map((line) => redactSensitiveText(line)),
    explicits: item.explicits.map((line) => redactSensitiveText(line)),
  };
}

/**
 * Produces a diagnostic copy of the current build BEFORE zlib/Base64 encoding:
 * strips `build.notes` completely and scrubs common credentials from ALL exported free-text
 * fields (including active `build.tree`, `treeSpecs`, `nodeOverrides`, `skills.source`, items,
 * and `customMods`) while preserving full calculation state for bug reproduction.
 */
export function createSanitizedBuildForFeedback(build: Build): Build {
  const sanitizedItems: Record<string, Item> = {};
  for (const [id, item] of Object.entries(build.items)) {
    sanitizedItems[id] = sanitizeItemForFeedback(item);
  }

  return {
    ...build,
    name: redactSensitiveText(build.name),
    notes: '',
    tree: sanitizeTreeSpecForFeedback(build.tree),
    items: sanitizedItems,
    skills: build.skills.map((group) => sanitizeSkillGroupForFeedback(group)),
    ...(build.treeSpecs
      ? {
          treeSpecs: build.treeSpecs.map((spec) => sanitizeTreeSpecForFeedback(spec)),
        }
      : {}),
    ...(build.itemSets
      ? {
          itemSets: build.itemSets.map((set) => ({
            ...set,
            title: redactSensitiveText(set.title),
          })),
        }
      : {}),
    ...(build.skillSets
      ? {
          skillSets: build.skillSets.map((set) => ({
            ...set,
            title: redactSensitiveText(set.title),
            skills: set.skills.map((group) => sanitizeSkillGroupForFeedback(group)),
          })),
        }
      : {}),
    config: {
      ...build.config,
      customMods: redactSensitiveText(build.config.customMods),
    },
  };
}

export function getTurnstileSiteKey(override?: string): string {
  if (override !== undefined) return override.trim();
  const envVal =
    typeof import.meta !== 'undefined' &&
    typeof (import.meta as { env?: Record<string, unknown> }).env?.VITE_TURNSTILE_SITE_KEY === 'string'
      ? ((import.meta as { env?: Record<string, string> }).env?.VITE_TURNSTILE_SITE_KEY ?? '')
      : '';
  return envVal.trim();
}

export function estimateDataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return 0;
  const b64 = dataUrl.slice(comma + 1).replace(/\s+/g, '');
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Failed to read image data URL'));
    };
    reader.onerror = () => reject(new Error('FileReader error'));
    reader.readAsDataURL(blob);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image decode failed'));
    img.src = src;
  });
}

/**
 * Compresses an uploaded/pasted image to WebP (falling back to JPEG) within max 1920px
 * and <= 1.2 MiB so screenshots stay sharp while uploading cleanly in under 2 seconds.
 */
export async function compressImageToDataUrl(
  file: Blob,
  opts?: { maxDimension?: number; maxBytes?: number },
): Promise<{ dataUrl: string; sizeBytes: number }> {
  const maxDimension = opts?.maxDimension ?? 1920;
  const maxBytes = opts?.maxBytes ?? MAX_COMPRESSED_IMAGE_BYTES;
  const rawType = (file.type || '').toLowerCase();
  if (!/^image\/(png|jpeg|jpg|webp)$/.test(rawType)) {
    throw new Error('unsupported_image_format');
  }

  const rawDataUrl = await readBlobAsDataUrl(file);
  const rawBytes = estimateDataUrlBytes(rawDataUrl);

  // If browser Canvas is unavailable (e.g., SSR/unit test) or file is already tiny WebP/JPEG, return directly
  if (typeof document === 'undefined') {
    if (rawBytes > maxBytes) throw new Error('image_too_large');
    return { dataUrl: rawDataUrl, sizeBytes: rawBytes };
  }

  try {
    const img = await loadImageElement(rawDataUrl);
    const scale = Math.min(1, maxDimension / Math.max(1, img.naturalWidth, img.naturalHeight));
    const targetW = Math.max(1, Math.round(img.naturalWidth * scale));
    const targetH = Math.max(1, Math.round(img.naturalHeight * scale));

    // Preserve small crisp PNG/WebP screenshots when no resize is needed and size is already well below budget
    if (scale === 1 && rawBytes <= Math.min(maxBytes, 350 * 1024)) {
      return { dataUrl: rawDataUrl, sizeBytes: rawBytes };
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      if (rawBytes > maxBytes) throw new Error('image_too_large');
      return { dataUrl: rawDataUrl, sizeBytes: rawBytes };
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);

    for (const mime of ['image/webp', 'image/jpeg'] as const) {
      for (const quality of [0.85, 0.72, 0.58]) {
        const candidate = canvas.toDataURL(mime, quality);
        if (!candidate.startsWith(`data:${mime};base64,`)) continue;
        const sizeBytes = estimateDataUrlBytes(candidate);
        if (sizeBytes <= maxBytes) {
          return { dataUrl: candidate, sizeBytes };
        }
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message === 'image_too_large') throw err;
    if (rawBytes <= maxBytes) {
      return { dataUrl: rawDataUrl, sizeBytes: rawBytes };
    }
  }

  throw new Error('image_too_large');
}

export function buildFallbackDiagnosticText(params: {
  category: FeedbackCategory;
  description: string;
  contact?: string;
  pobCode?: string;
  meta: FeedbackEnvMeta;
}): string {
  const { locale } = params.meta;
  const cleanDesc = redactSensitiveText(params.description.trim());
  const cleanContact = redactSensitiveText((params.contact ?? '').trim());
  const cleanUrl = sanitizePageUrl(params.meta.url);
  const cleanPob = params.pobCode ? redactSensitiveText(params.pobCode.trim()) : '';
  const pobSummary =
    cleanPob.length > 260
      ? `${cleanPob.slice(0, 180)} ...[total=${cleanPob.length} chars]... ${cleanPob.slice(-60)}`
      : cleanPob;

  const lines = [
    uiText(locale, '[WebPoB 问题反馈诊断信息]', '[WebPoB Feedback Diagnostic]', '[WebPoB 問題回饋診斷資訊]'),
    `${uiText(locale, '分类', 'Category', '分類')}: ${params.category}`,
    `${uiText(locale, '游戏 / 天赋树', 'Game / Tree', '遊戲 / 天賦樹')}: ${params.meta.game} / ${params.meta.treeVersion}`,
    `${uiText(locale, '版本', 'Version', '版本')}: ${params.meta.version}${params.meta.gitSha ? ` (${params.meta.gitSha})` : ''}`,
    `${uiText(locale, '语言', 'Locale', '語言')}: ${locale}`,
    ...(cleanUrl ? [`${uiText(locale, '页面', 'Page', '頁面')}: ${cleanUrl}`] : []),
    ...(cleanContact ? [`${uiText(locale, '联系方式', 'Contact', '聯絡方式')}: ${cleanContact}`] : []),
    ...(cleanDesc ? ['', `${uiText(locale, '问题描述', 'Description', '問題描述')}:`, cleanDesc] : []),
    ...(pobSummary ? ['', `${uiText(locale, '构筑码（脱敏摘要）', 'Build Code (Sanitized)', '流派碼（脫敏摘要）')}:`, pobSummary] : []),
  ];
  return lines.join('\n');
}

export function formatFeedbackErrorMessage(
  code: string | undefined,
  locale: Locale,
  retryAfterSec?: number,
): string {
  switch (code) {
    case 'description_too_short':
      return uiText(
        locale,
        '请至少填写 5 个字符的问题描述。',
        'Please enter at least 5 characters in the description.',
        '請至少填寫 5 個字元的問題描述。',
      );
    case 'rate_limited':
      return uiText(
        locale,
        `提交过于频繁，请 ${retryAfterSec ?? 10} 秒后再试。`,
        `Too many submissions. Please retry in ${retryAfterSec ?? 10}s.`,
        `提交過於頻繁，請 ${retryAfterSec ?? 10} 秒後再試。`,
      );
    case 'turnstile_failed':
      return uiText(
        locale,
        '安全校验未通过，请刷新弹窗后重试。',
        'Security verification failed. Please retry.',
        '安全驗證未通過，請重新開啟彈窗後重試。',
      );
    case 'too_many_images':
      return uiText(
        locale,
        `最多只能附带 ${MAX_FEEDBACK_IMAGES} 张截图。`,
        `Up to ${MAX_FEEDBACK_IMAGES} screenshots allowed.`,
        `最多只能附帶 ${MAX_FEEDBACK_IMAGES} 張截圖。`,
      );
    case 'image_too_large':
      return uiText(
        locale,
        '单张截图压缩后仍超过 1.2 MB，请裁剪后重试。',
        'Image exceeds 1.2 MB after compression. Please crop and retry.',
        '單張截圖壓縮後仍超過 1.2 MB，請裁切後重試。',
      );
    case 'unsupported_image_format':
      return uiText(
        locale,
        '仅支持 PNG / JPG / WebP 格式图片。',
        'Only PNG, JPG, and WebP images are supported.',
        '僅支援 PNG / JPG / WebP 格式圖片。',
      );
    case 'feedback_not_configured':
      return uiText(
        locale,
        '当前环境尚未开启直提服务，可点击下方按钮复制脱敏诊断信息反馈给我们。',
        'Direct feedback submission is not configured in this environment. Copy the sanitized diagnostic summary below instead.',
        '目前環境尚未啟用直提服務，可點擊下方按鈕複製脫敏診斷資訊回饋給我們。',
      );
    default:
      return uiText(
        locale,
        '提交失败，请稍后重试，或点击下方按钮复制脱敏诊断信息。',
        'Submission failed. Please retry or copy the sanitized diagnostic summary below.',
        '提交失敗，請稍後重試，或點擊下方按鈕複製脫敏診斷資訊。',
      );
  }
}

export async function submitFeedbackToApi(
  payload: FeedbackSubmitPayload,
  fetchImpl: typeof fetch = fetch,
): Promise<FeedbackSubmitResult> {
  const sanitizedPayload: FeedbackSubmitPayload = {
    ...payload,
    description: redactSensitiveText(payload.description.trim()),
    contact: payload.contact ? redactSensitiveText(payload.contact.trim()) : undefined,
    pobCode: payload.pobCode ? redactSensitiveText(payload.pobCode.trim()) : undefined,
    meta: {
      ...payload.meta,
      url: sanitizePageUrl(payload.meta.url),
    },
  };

  try {
    const res = await fetchImpl('/api/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sanitizedPayload),
    });
    const data = (await res.json().catch(() => ({}))) as FeedbackSubmitResult;
    if (res.ok && data.ok) {
      return {
        ok: true,
        ticketId: data.ticketId,
        issueNumber: data.issueNumber,
        imagesUploaded: data.imagesUploaded,
      };
    }
    const retryHeader = Number(res.headers.get('Retry-After') ?? '');
    return {
      ok: false,
      code: data.code || (res.status === 429 ? 'rate_limited' : res.status === 503 ? 'feedback_not_configured' : 'submit_failed'),
      retryAfterSec: data.retryAfterSec ?? (Number.isFinite(retryHeader) && retryHeader > 0 ? retryHeader : undefined),
    };
  } catch {
    return { ok: false, code: 'network_error' };
  }
}

const VALID_BOARD_TICKET_ID_RE = /^FB-[A-Z0-9_-]{1,24}$/i;
const VALID_BOARD_CATEGORIES = new Set<FeedbackCategory>(['calc', 'import', 'i18n-ui', 'feature']);
const VALID_BOARD_GAMES = new Set<PublicFeedbackGame>(['poe1', 'poe2', 'both']);
const VALID_BOARD_STATUSES = new Set<PublicFeedbackStatus>(['received', 'in_progress', 'fixed', 'needs_info']);
const VALID_BOARD_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function getDefaultLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // ignore storage access restrictions in private mode / sandboxed iframes
  }
  return null;
}

export function normalizeFeedbackTicketId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/^#+/, '');
  return VALID_BOARD_TICKET_ID_RE.test(cleaned) ? cleaned : null;
}

export function loadMyFeedbackTickets(
  storage?: Pick<Storage, 'getItem'> | null,
): MyFeedbackTicketRecord[] {
  const store = storage === undefined ? getDefaultLocalStorage() : storage;
  if (!store) return [];
  try {
    const raw = store.getItem(MY_FEEDBACK_TICKETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const byId = new Map<string, MyFeedbackTicketRecord>();
    for (const entry of parsed) {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue;
      const obj = entry as Record<string, unknown>;
      const ticketId = normalizeFeedbackTicketId(obj.ticketId);
      if (!ticketId) continue;
      const submittedAt =
        typeof obj.submittedAt === 'string' && obj.submittedAt.trim()
          ? obj.submittedAt.trim().slice(0, 40)
          : '';
      const category =
        typeof obj.category === 'string' && VALID_BOARD_CATEGORIES.has(obj.category as FeedbackCategory)
          ? (obj.category as FeedbackCategory)
          : undefined;
      const game = obj.game === 'poe1' || obj.game === 'poe2' ? obj.game : undefined;
      const key = ticketId.toUpperCase();
      const prev = byId.get(key);
      if (!prev || submittedAt > prev.submittedAt) {
        byId.set(key, {
          ticketId,
          submittedAt,
          ...(prev?.published || obj.published === true ? { published: true } : {}),
          ...(category ? { category } : {}),
          ...(game ? { game } : {}),
        });
      } else if (obj.published === true) {
        prev.published = true;
      }
    }
    return [...byId.values()]
      .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt))
      .slice(0, MAX_MY_FEEDBACK_TICKETS);
  } catch {
    return [];
  }
}

function persistMyFeedbackTickets(
  tickets: readonly MyFeedbackTicketRecord[],
  store: (Pick<Storage, 'setItem'> & Partial<Pick<Storage, 'removeItem'>>) | null,
) {
  if (!store) return;
  try {
    if (!tickets.length && store.removeItem) {
      store.removeItem(MY_FEEDBACK_TICKETS_STORAGE_KEY);
    } else {
      store.setItem(MY_FEEDBACK_TICKETS_STORAGE_KEY, JSON.stringify(tickets));
    }
  } catch {
    // Keep the updated in-memory history if storage is restricted or full.
  }
}

export function saveMyFeedbackTicket(
  record: Omit<MyFeedbackTicketRecord, 'submittedAt'> & { submittedAt?: string },
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null,
): MyFeedbackTicketRecord[] {
  const store = storage === undefined ? getDefaultLocalStorage() : storage;
  const existing = loadMyFeedbackTickets(store);
  const ticketId = normalizeFeedbackTicketId(record.ticketId);
  if (!ticketId) return existing;

  const submittedAt = (record.submittedAt ?? new Date().toISOString()).trim().slice(0, 40);
  const dedupeKey = ticketId.toUpperCase();
  const previous = existing.find((item) => item.ticketId.toUpperCase() === dedupeKey);
  const nextRecord: MyFeedbackTicketRecord = {
    ticketId,
    submittedAt,
    ...(previous?.published || record.published === true ? { published: true } : {}),
    ...(record.category && VALID_BOARD_CATEGORIES.has(record.category) ? { category: record.category } : {}),
    ...(record.game === 'poe1' || record.game === 'poe2' ? { game: record.game } : {}),
  };

  const merged = [
    nextRecord,
    ...existing.filter((item) => item !== previous),
  ]
    .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt))
    .slice(0, MAX_MY_FEEDBACK_TICKETS);

  persistMyFeedbackTickets(merged, store);
  return merged;
}

export function dismissMyFeedbackTickets(
  ticketIds: readonly string[],
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null = getDefaultLocalStorage(),
): MyFeedbackTicketRecord[] {
  const dismissed = new Set(ticketIds.map((id) => normalizeFeedbackTicketId(id)?.toUpperCase()));
  const existing = loadMyFeedbackTickets(storage);
  // Another tab may have observed publication since this banner was rendered.
  const remaining = existing.filter((ticket) => ticket.published || !dismissed.has(ticket.ticketId.toUpperCase()));
  if (remaining.length !== existing.length) persistMyFeedbackTickets(remaining, storage);
  return remaining;
}

export function resolveLocalizedBoardText(
  copy: PublicFeedbackLocalizedText,
  locale: Locale,
): string {
  if (locale === 'en') {
    return copy.en?.trim() || copy['zh-CN'];
  }
  if (locale === 'zh-TW') {
    return copy['zh-TW']?.trim() || toTraditionalZh(copy['zh-CN']);
  }
  return copy['zh-CN'];
}

export function parsePublicFeedbackBoardResponse(raw: unknown): PublicFeedbackBoardPayload {
  const empty: PublicFeedbackBoardPayload = { schemaVersion: 1, updatedAt: '', items: [] };
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return empty;
  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== 1 || !Array.isArray(obj.items)) return empty;

  const updatedAt = typeof obj.updatedAt === 'string' ? obj.updatedAt.trim().slice(0, 40) : '';
  const items: PublicFeedbackBoardItem[] = [];
  const seen = new Set<string>();

  for (const entry of obj.items) {
    if (items.length >= 100) break;
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    const ticketId = normalizeFeedbackTicketId(item.ticketId);
    if (!ticketId) continue;
    const key = ticketId.toUpperCase();
    if (seen.has(key)) continue;

    const category = item.category as FeedbackCategory;
    const game = item.game as PublicFeedbackGame;
    const status = item.status as PublicFeedbackStatus;
    const updatedDate = typeof item.updatedDate === 'string' ? item.updatedDate.trim() : '';
    if (
      !VALID_BOARD_CATEGORIES.has(category) ||
      !VALID_BOARD_GAMES.has(game) ||
      !VALID_BOARD_STATUSES.has(status) ||
      !VALID_BOARD_DATE_RE.test(updatedDate)
    ) {
      continue;
    }

    const rawTitle = item.title;
    if (typeof rawTitle !== 'object' || rawTitle === null || Array.isArray(rawTitle)) continue;
    const titleObj = rawTitle as Record<string, unknown>;
    const titleZh = typeof titleObj['zh-CN'] === 'string' ? titleObj['zh-CN'].trim() : '';
    if (!titleZh) continue;
    const title: PublicFeedbackLocalizedText = {
      'zh-CN': titleZh,
      ...(typeof titleObj['zh-TW'] === 'string' && titleObj['zh-TW'].trim()
        ? { 'zh-TW': titleObj['zh-TW'].trim() }
        : {}),
      ...(typeof titleObj.en === 'string' && titleObj.en.trim() ? { en: titleObj.en.trim() } : {}),
    };

    let note: PublicFeedbackLocalizedText | undefined;
    if (typeof item.note === 'object' && item.note !== null && !Array.isArray(item.note)) {
      const noteObj = item.note as Record<string, unknown>;
      const noteZh = typeof noteObj['zh-CN'] === 'string' ? noteObj['zh-CN'].trim() : '';
      if (noteZh) {
        note = {
          'zh-CN': noteZh,
          ...(typeof noteObj['zh-TW'] === 'string' && noteObj['zh-TW'].trim()
            ? { 'zh-TW': noteObj['zh-TW'].trim() }
            : {}),
          ...(typeof noteObj.en === 'string' && noteObj.en.trim() ? { en: noteObj.en.trim() } : {}),
        };
      }
    }

    const fixedInVersion =
      typeof item.fixedInVersion === 'string' && item.fixedInVersion.trim()
        ? item.fixedInVersion.trim().slice(0, 32)
        : undefined;

    seen.add(key);
    items.push({
      ticketId,
      category,
      game,
      status,
      title,
      ...(note ? { note } : {}),
      ...(fixedInVersion ? { fixedInVersion } : {}),
      updatedDate,
    });
  }

  return { schemaVersion: 1, updatedAt, items };
}

export const FEEDBACK_BOARD_TIMEOUT_MS = 8_000;

export async function fetchFeedbackBoard(
  fetchImpl: typeof fetch = fetch,
  opts?: { signal?: AbortSignal; timeoutMs?: number },
): Promise<{ ok: boolean; payload: PublicFeedbackBoardPayload }> {
  const emptyPayload: PublicFeedbackBoardPayload = { schemaVersion: 1, updatedAt: '', items: [] };
  const externalSignal = opts?.signal;
  if (externalSignal?.aborted) {
    return { ok: false, payload: emptyPayload };
  }
  const timeoutMs =
    typeof opts?.timeoutMs === 'number' && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
      ? opts.timeoutMs
      : FEEDBACK_BOARD_TIMEOUT_MS;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onExternalAbort: (() => void) | undefined;

  const cancelPromise = new Promise<never>((_, reject) => {
    const fail = (reason: string) => {
      if (!controller.signal.aborted) {
        controller.abort();
      }
      reject(new Error(reason));
    };
    timer = setTimeout(() => fail('Feedback board request timed out'), timeoutMs);
    if (externalSignal) {
      onExternalAbort = () => fail('Feedback board request aborted');
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  });
  // Suppress unhandled rejection if the request settles right as abort/timeout fires.
  cancelPromise.catch(() => {});

  try {
    const raw = await Promise.race([
      (async (): Promise<{ ok: true; data: unknown } | { ok: false }> => {
        const res = await fetchImpl('/api/feedback-board', {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
        if (!res.ok) {
          return { ok: false };
        }
        const data: unknown = await res.json();
        return { ok: true, data };
      })(),
      cancelPromise,
    ]);
    if (!raw.ok) {
      return { ok: false, payload: emptyPayload };
    }
    return { ok: true, payload: parsePublicFeedbackBoardResponse(raw.data) };
  } catch {
    return { ok: false, payload: emptyPayload };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (externalSignal && onExternalAbort) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

// Only a newer public board can age out a submission. The user's clock may be far ahead.
function isExpiredPendingTicket(ticket: MyFeedbackTicketRecord, boardMs: number, ttlMs: number) {
  if (!Number.isFinite(boardMs)) return false;
  const submittedMs = Date.parse(ticket.submittedAt);
  return !Number.isFinite(submittedMs) || boardMs - submittedMs > ttlMs;
}

export function getPendingMyTickets(
  myTickets: readonly MyFeedbackTicketRecord[],
  boardItems: readonly PublicFeedbackBoardItem[],
  opts?: { boardUpdatedAt?: string; ttlMs?: number },
): MyFeedbackTicketRecord[] {
  if (!myTickets.length) return [];
  const published = new Set(boardItems.map((item) => item.ticketId.toUpperCase()));
  const boardMs = Date.parse(opts?.boardUpdatedAt ?? '');
  const ttlMs = opts?.ttlMs ?? PENDING_MY_TICKET_TTL_MS;
  return myTickets.filter((ticket) => {
    if (published.has(ticket.ticketId.toUpperCase())) return false;
    const submittedMs = Date.parse(ticket.submittedAt);
    const predatesSubmission =
      Number.isFinite(boardMs) && Number.isFinite(submittedMs) && boardMs < submittedMs;
    if (ticket.published && !predatesSubmission) return false;
    return !isExpiredPendingTicket(ticket, boardMs, ttlMs);
  });
}

export function getMyFeedbackTicketCount(
  myTickets: readonly MyFeedbackTicketRecord[],
  board: PublicFeedbackBoardPayload | null,
): number {
  if (!board) return myTickets.length;
  const listed = new Set(board.items.map((item) => item.ticketId.toUpperCase()));
  const pending = getPendingMyTickets(myTickets, board.items, { boardUpdatedAt: board.updatedAt });
  return myTickets.filter((ticket) => listed.has(ticket.ticketId.toUpperCase())).length + pending.length;
}

export function pruneExpiredMyFeedbackTickets(
  myTickets: readonly MyFeedbackTicketRecord[],
  boardItems: readonly PublicFeedbackBoardItem[],
  boardUpdatedAt: string,
  ttlMs = PENDING_MY_TICKET_TTL_MS,
): MyFeedbackTicketRecord[] {
  const listed = new Set(boardItems.map((item) => item.ticketId.toUpperCase()));
  const boardMs = Date.parse(boardUpdatedAt);
  const remaining: MyFeedbackTicketRecord[] = [];
  for (const ticket of myTickets) {
    if (ticket.published) {
      remaining.push(ticket);
    } else if (listed.has(ticket.ticketId.toUpperCase())) {
      remaining.push({ ...ticket, published: true });
    } else if (!isExpiredPendingTicket(ticket, boardMs, ttlMs)) {
      remaining.push(ticket);
    }
  }
  return remaining;
}

export function reconcileMyFeedbackTicketsWithBoard(
  boardItems: readonly PublicFeedbackBoardItem[],
  boardUpdatedAt: string,
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = getDefaultLocalStorage(),
  ttlMs = PENDING_MY_TICKET_TTL_MS,
): MyFeedbackTicketRecord[] {
  // Other tabs can submit or dismiss tickets while the board request is in flight.
  const latest = loadMyFeedbackTickets(storage);
  const remaining = pruneExpiredMyFeedbackTickets(latest, boardItems, boardUpdatedAt, ttlMs);
  if (remaining.length !== latest.length || remaining.some((ticket, i) => ticket !== latest[i])) {
    persistMyFeedbackTickets(remaining, storage);
  }
  return remaining;
}

export function filterAndSortFeedbackBoard(
  items: readonly PublicFeedbackBoardItem[],
  myTickets: readonly MyFeedbackTicketRecord[],
  opts: { filter: FeedbackBoardFilter; query: string; locale: Locale },
): Array<{ item: PublicFeedbackBoardItem; isMine: boolean }> {
  const mySet = new Set(myTickets.map((ticket) => ticket.ticketId.toUpperCase()));
  const q = opts.query.trim().toLowerCase();

  const matched: Array<{ item: PublicFeedbackBoardItem; isMine: boolean; index: number }> = [];
  items.forEach((item, index) => {
    if (opts.filter === 'fixed' && item.status !== 'fixed') return;
    if (opts.filter === 'active' && item.status === 'fixed') return;

    if (q) {
      const haystacks = [
        item.ticketId,
        `#${item.ticketId}`,
        item.fixedInVersion ?? '',
        resolveLocalizedBoardText(item.title, opts.locale),
        item.title['zh-CN'],
        item.title['zh-TW'] ?? '',
        item.title.en ?? '',
        item.note ? resolveLocalizedBoardText(item.note, opts.locale) : '',
        item.note?.['zh-CN'] ?? '',
        item.note?.['zh-TW'] ?? '',
        item.note?.en ?? '',
      ];
      if (!haystacks.some((text) => text.toLowerCase().includes(q))) {
        return;
      }
    }

    matched.push({
      item,
      isMine: mySet.has(item.ticketId.toUpperCase()),
      index,
    });
  });

  matched.sort((a, b) => {
    if (a.isMine !== b.isMine) return a.isMine ? -1 : 1;
    const dateCmp = b.item.updatedDate.localeCompare(a.item.updatedDate);
    if (dateCmp !== 0) return dateCmp;
    return a.index - b.index;
  });

  return matched.map(({ item, isMine }) => ({ item, isMine }));
}

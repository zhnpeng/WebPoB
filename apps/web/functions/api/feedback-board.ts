import {
  readBodyTextBounded,
  redactFeedbackText,
  withOperationTimeout,
  type R2BucketLike,
} from './_feedbackCrypto';

export type PublicFeedbackStatus = 'received' | 'in_progress' | 'fixed' | 'needs_info';
export type PublicFeedbackCategory = 'calc' | 'import' | 'i18n-ui' | 'feature';
export type PublicFeedbackGame = 'poe1' | 'poe2' | 'both';

export interface PublicFeedbackLocalizedText {
  'zh-CN': string;
  'zh-TW'?: string;
  en?: string;
}

export interface PublicFeedbackBoardItem {
  ticketId: string;
  category: PublicFeedbackCategory;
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

export interface PublicFeedbackBoardResponse extends PublicFeedbackBoardPayload {
  ok: true;
}

export interface FeedbackBoardFunctionEnv {
  FEEDBACK_ASSETS?: R2BucketLike;
}

export interface FeedbackBoardFunctionContext {
  request: Request;
  env: FeedbackBoardFunctionEnv;
}

/**
 * Strictly hardcoded read-only R2 object key. Never derived from request params,
 * isolating the public sanitized board from private screenshots/ and builds/ objects.
 */
export const PUBLIC_FEEDBACK_BOARD_KEY = 'public/feedback-board.json';

const MAX_BOARD_BYTES = 512 * 1024; // 512 KiB hard memory ceiling
const R2_GET_TIMEOUT_MS = 6_000;
const R2_READ_TIMEOUT_MS = 6_000;
const MAX_BOARD_ITEMS = 100;
const MAX_SCAN_ITEMS = 500;
const MAX_TITLE_LEN = 160;
const MAX_NOTE_LEN = 400;

const VALID_CATEGORIES = new Set<PublicFeedbackCategory>(['calc', 'import', 'i18n-ui', 'feature']);
const VALID_GAMES = new Set<PublicFeedbackGame>(['poe1', 'poe2', 'both']);
const VALID_STATUSES = new Set<PublicFeedbackStatus>(['received', 'in_progress', 'fixed', 'needs_info']);

const VALID_TICKET_ID_RE = /^FB-[A-Za-z0-9_-]{1,24}$/;
const VALID_UPDATED_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_UPDATED_AT_RE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2}))?$/;
const VALID_VERSION_RE = /^v?\d+\.\d+\.\d+(?:-[A-Za-z0-9._-]{1,20})?$/;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]+/g;

const PUBLIC_BOARD_CACHE_CONTROL = 'public, max-age=60, stale-while-revalidate=300';

const SECURITY_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; sandbox",
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeDisplayString(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  const collapsed = raw.replace(CONTROL_CHARS_RE, ' ').replace(/\s+/g, ' ').trim();
  if (!collapsed) return '';
  const redacted = redactFeedbackText(collapsed).trim();
  return redacted.length > maxLen ? redacted.slice(0, maxLen).trimEnd() : redacted;
}

function sanitizeLocalizedText(raw: unknown, maxLen: number): PublicFeedbackLocalizedText | undefined {
  if (!isPlainObject(raw)) return undefined;
  const zhCn = sanitizeDisplayString(raw['zh-CN'], maxLen);
  if (!zhCn) return undefined;
  const zhTw = sanitizeDisplayString(raw['zh-TW'], maxLen);
  const en = sanitizeDisplayString(raw.en, maxLen);
  const out: PublicFeedbackLocalizedText = { 'zh-CN': zhCn };
  if (zhTw) out['zh-TW'] = zhTw;
  if (en) out.en = en;
  return out;
}

function sanitizeBoardItem(raw: unknown): PublicFeedbackBoardItem | null {
  if (!isPlainObject(raw)) return null;

  const ticketId = typeof raw.ticketId === 'string' ? raw.ticketId.trim() : '';
  if (!VALID_TICKET_ID_RE.test(ticketId)) return null;

  const category = raw.category as PublicFeedbackCategory;
  if (typeof category !== 'string' || !VALID_CATEGORIES.has(category)) return null;

  const game = raw.game as PublicFeedbackGame;
  if (typeof game !== 'string' || !VALID_GAMES.has(game)) return null;

  const status = raw.status as PublicFeedbackStatus;
  if (typeof status !== 'string' || !VALID_STATUSES.has(status)) return null;

  const updatedDate = typeof raw.updatedDate === 'string' ? raw.updatedDate.trim() : '';
  if (!VALID_UPDATED_DATE_RE.test(updatedDate)) return null;

  const title = sanitizeLocalizedText(raw.title, MAX_TITLE_LEN);
  if (!title) return null;

  const note = sanitizeLocalizedText(raw.note, MAX_NOTE_LEN);

  const rawVersion = typeof raw.fixedInVersion === 'string' ? raw.fixedInVersion.trim() : '';
  const fixedInVersion = rawVersion && VALID_VERSION_RE.test(rawVersion) ? rawVersion : undefined;

  const item: PublicFeedbackBoardItem = {
    ticketId,
    category,
    game,
    status,
    title,
    updatedDate,
  };
  if (note) item.note = note;
  if (fixedInVersion) item.fixedInVersion = fixedInVersion;
  return item;
}

export function emptyFeedbackBoardPayload(): PublicFeedbackBoardPayload {
  return {
    schemaVersion: 1,
    updatedAt: '',
    items: [],
  };
}

/**
 * Defense-in-depth outbound allowlist sanitizer: validates schemaVersion, enums,
 * field lengths, and date precision, and reconstructs every object from scratch
 * so zero unknown/private fields can ever be leaked.
 */
export function sanitizePublicFeedbackBoardPayload(raw: unknown): {
  valid: boolean;
  payload: PublicFeedbackBoardPayload;
} {
  if (!isPlainObject(raw) || raw.schemaVersion !== 1 || !Array.isArray(raw.items)) {
    return { valid: false, payload: emptyFeedbackBoardPayload() };
  }

  const rawUpdatedAt = typeof raw.updatedAt === 'string' ? raw.updatedAt.trim() : '';
  const updatedAt = VALID_UPDATED_AT_RE.test(rawUpdatedAt) ? rawUpdatedAt : '';

  const items: PublicFeedbackBoardItem[] = [];
  const seenTickets = new Set<string>();
  const scanLimit = Math.min(raw.items.length, MAX_SCAN_ITEMS);

  for (let i = 0; i < scanLimit && items.length < MAX_BOARD_ITEMS; i += 1) {
    const clean = sanitizeBoardItem(raw.items[i]);
    if (!clean) continue;
    const dedupeKey = clean.ticketId.toUpperCase();
    if (seenTickets.has(dedupeKey)) continue;
    seenTickets.add(dedupeKey);
    items.push(clean);
  }

  return {
    valid: true,
    payload: {
      schemaVersion: 1,
      updatedAt,
      items,
    },
  };
}

function buildBoardResponse(
  payload: PublicFeedbackBoardPayload,
  method: string,
  cacheControl: string,
): Response {
  const headers: Record<string, string> = {
    ...SECURITY_HEADERS,
    'Cache-Control': cacheControl,
  };
  if (method === 'HEAD') {
    return new Response(null, { status: 200, headers });
  }
  const body: PublicFeedbackBoardResponse = {
    ok: true,
    schemaVersion: payload.schemaVersion,
    updatedAt: payload.updatedAt,
    items: payload.items,
  };
  return new Response(JSON.stringify(body), { status: 200, headers });
}

export const onRequest = async (context: FeedbackBoardFunctionContext): Promise<Response> => {
  const method = context.request.method.toUpperCase();

  if (method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        Allow: 'GET, HEAD, OPTIONS',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cache-Control': 'no-store',
      },
    });
  }

  if (method !== 'GET' && method !== 'HEAD') {
    return new Response(JSON.stringify({ ok: false, code: 'method_not_allowed' }), {
      status: 405,
      headers: {
        ...SECURITY_HEADERS,
        Allow: 'GET, HEAD, OPTIONS',
        'Cache-Control': 'no-store',
      },
    });
  }

  const bucket = context.env?.FEEDBACK_ASSETS;
  if (!bucket || typeof bucket.get !== 'function') {
    return buildBoardResponse(emptyFeedbackBoardPayload(), method, PUBLIC_BOARD_CACHE_CONTROL);
  }

  try {
    const object = await withOperationTimeout(
      bucket.get(PUBLIC_FEEDBACK_BOARD_KEY),
      R2_GET_TIMEOUT_MS,
      'R2 feedback board get',
    );
    if (!object) {
      return buildBoardResponse(emptyFeedbackBoardPayload(), method, PUBLIC_BOARD_CACHE_CONTROL);
    }

    const rawText = await readBodyTextBounded(
      new Response(object.body),
      MAX_BOARD_BYTES,
      R2_READ_TIMEOUT_MS,
    );
    const parsed: unknown = JSON.parse(rawText);
    const { valid, payload } = sanitizePublicFeedbackBoardPayload(parsed);
    return buildBoardResponse(
      payload,
      method,
      valid ? PUBLIC_BOARD_CACHE_CONTROL : 'no-store',
    );
  } catch {
    // Graceful degradation: never expose bucket details, stack traces, or malformed JSON errors
    return buildBoardResponse(emptyFeedbackBoardPayload(), method, 'no-store');
  }
};

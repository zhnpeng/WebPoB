import {
  BoundedReadError,
  buildSignedFeedbackMediaUrl,
  decodeBase64ToBytes,
  DEFAULT_FEEDBACK_MEDIA_TTL_SEC,
  detectImageMagicBytes,
  escapeMarkdownTableCell,
  escapeTelegramHtml,
  fetchWithTimeout,
  readBodyTextBounded,
  redactFeedbackText,
  sanitizeFeedbackPageUrl,
  wrapSafeMarkdownCodeBlock,
  type R2BucketLike,
} from './_feedbackCrypto';

export interface FeedbackFunctionEnv {
  FEEDBACK_ASSETS?: R2BucketLike;
  FEEDBACK_MEDIA_SECRET?: string;
  FEEDBACK_MEDIA_TTL_SEC?: string;
  FEEDBACK_GITHUB_TOKEN?: string;
  FEEDBACK_GITHUB_REPO?: string;
  FEEDBACK_TELEGRAM_BOT_TOKEN?: string;
  FEEDBACK_TELEGRAM_CHAT_ID?: string;
  TURNSTILE_SECRET_KEY?: string;
  FEEDBACK_RATE_LIMIT_MAX?: string;
  FEEDBACK_COOLDOWN_SEC?: string;
  FEEDBACK_ALLOWED_ORIGINS?: string;
  FEEDBACK_PUBLIC_ORIGIN?: string;
}

export interface FeedbackFunctionContext {
  request: Request;
  env: FeedbackFunctionEnv;
  waitUntil(promise: Promise<unknown>): void;
}

const VALID_CATEGORIES = new Set(['calc', 'import', 'i18n-ui', 'feature'] as const);
type FeedbackCategory = 'calc' | 'import' | 'i18n-ui' | 'feature';

const VALID_GAMES = new Set(['poe1', 'poe2'] as const);
const VALID_LOCALES = new Set(['en', 'zh-CN', 'zh-TW'] as const);
const VALID_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const DATA_URL_RE = /^data:image\/(?:png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\s]+)$/i;

const MAX_BODY_BYTES = 6 * 1024 * 1024; // 6 MiB total JSON payload
const BODY_READ_TIMEOUT_MS = 12_000;
const TURNSTILE_TIMEOUT_MS = 8_000;
const GITHUB_TIMEOUT_MS = 12_000;
const TELEGRAM_TIMEOUT_MS = 8_000;
const MAX_IMAGES = 3;
const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024; // 1.5 MiB per decoded screenshot
const MAX_IMAGE_BASE64_CHARS = Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 64;
const MAX_DESCRIPTION_LEN = 4000;
const MIN_DESCRIPTION_LEN = 5;
const MAX_CONTACT_LEN = 120;
const MAX_POB_CODE_LEN = 120_000;
const INLINE_POB_LINK_MAX_LEN = 2400;
const VALID_POB_CODE_RE = /^[A-Za-z0-9+/_=-]+$/;

const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const DEFAULT_RATE_LIMIT_MAX = 10; // 10 submissions per 10 minutes per IP
const DEFAULT_COOLDOWN_SEC = 5; // 5s anti-double-click cooldown
const MAX_RATE_BUCKETS = 2000;

interface RateBucket {
  timestamps: number[];
  lastAt: number;
}

const rateBuckets = new Map<string, RateBucket>();

export function __resetFeedbackRateLimitForTests(): void {
  rateBuckets.clear();
}

export function __getFeedbackRateBucketCountForTests(): number {
  return rateBuckets.size;
}

const BASE_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
};

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...BASE_HEADERS, ...(extraHeaders ?? {}) },
  });
}

function isOriginAllowed(request: Request, env: FeedbackFunctionEnv): boolean {
  const originHeader = request.headers.get('Origin');
  if (!originHeader) return true; // same-origin / non-browser or server-to-server check
  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(originHeader);
  } catch {
    return false;
  }
  const reqUrl = new URL(request.url);
  if (parsedOrigin.origin === reqUrl.origin) return true;

  const host = parsedOrigin.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === 'webpob.pages.dev' ||
    host.endsWith('.webpob.pages.dev') ||
    host === 'webpob-staging.pages.dev' ||
    host.endsWith('.webpob-staging.pages.dev')
  ) {
    return true;
  }

  const configured = (env.FEEDBACK_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return configured.some((allowed) => allowed === parsedOrigin.origin || allowed === host);
}

function extractClientIp(request: Request): string {
  const cfIp = request.headers.get('CF-Connecting-IP')?.trim();
  if (cfIp) return cfIp;
  const xff = request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim();
  if (xff) return xff;
  return 'unknown';
}

function resolveRateLimitConfig(env: FeedbackFunctionEnv): { maxPerWindow: number; cooldownMs: number } {
  const parsedMax = Number(env.FEEDBACK_RATE_LIMIT_MAX ?? DEFAULT_RATE_LIMIT_MAX);
  const maxPerWindow =
    Number.isFinite(parsedMax) && parsedMax >= 1 ? Math.min(100, Math.floor(parsedMax)) : DEFAULT_RATE_LIMIT_MAX;
  const parsedCooldown = Number(env.FEEDBACK_COOLDOWN_SEC ?? DEFAULT_COOLDOWN_SEC);
  const cooldownMs =
    (Number.isFinite(parsedCooldown) && parsedCooldown >= 0 ? Math.min(60, parsedCooldown) : DEFAULT_COOLDOWN_SEC) *
    1000;
  return { maxPerWindow, cooldownMs };
}

function peekRateLimit(
  ip: string,
  now: number,
  env: FeedbackFunctionEnv,
): { allowed: true } | { allowed: false; retryAfterSec: number; reason: 'cooldown' | 'window' } {
  const bucket = rateBuckets.get(ip);
  if (!bucket) return { allowed: true };
  const { maxPerWindow, cooldownMs } = resolveRateLimitConfig(env);
  const active = bucket.timestamps.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
  if (cooldownMs > 0 && bucket.lastAt > 0 && now - bucket.lastAt < cooldownMs) {
    const retryAfterSec = Math.max(1, Math.ceil((cooldownMs - (now - bucket.lastAt)) / 1000));
    return { allowed: false, retryAfterSec, reason: 'cooldown' };
  }
  if (active.length >= maxPerWindow) {
    const oldest = active[0]!;
    const retryAfterSec = Math.max(1, Math.ceil((RATE_LIMIT_WINDOW_MS - (now - oldest)) / 1000));
    return { allowed: false, retryAfterSec, reason: 'window' };
  }
  return { allowed: true };
}

function consumeRateLimit(
  ip: string,
  now: number,
  env: FeedbackFunctionEnv,
): { allowed: true } | { allowed: false; retryAfterSec: number; reason: 'cooldown' | 'window' } {
  const { maxPerWindow, cooldownMs } = resolveRateLimitConfig(env);
  const existing = rateBuckets.get(ip);
  const bucket: RateBucket = existing ?? { timestamps: [], lastAt: 0 };
  bucket.timestamps = bucket.timestamps.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);

  if (cooldownMs > 0 && bucket.lastAt > 0 && now - bucket.lastAt < cooldownMs) {
    const retryAfterSec = Math.max(1, Math.ceil((cooldownMs - (now - bucket.lastAt)) / 1000));
    // Refresh LRU position without growing map
    rateBuckets.delete(ip);
    rateBuckets.set(ip, bucket);
    return { allowed: false, retryAfterSec, reason: 'cooldown' };
  }

  if (bucket.timestamps.length >= maxPerWindow) {
    const oldest = bucket.timestamps[0]!;
    const retryAfterSec = Math.max(1, Math.ceil((RATE_LIMIT_WINDOW_MS - (now - oldest)) / 1000));
    rateBuckets.delete(ip);
    rateBuckets.set(ip, bucket);
    return { allowed: false, retryAfterSec, reason: 'window' };
  }

  // Enforce strict LRU hard cap so Map size can never grow unbounded under multi-IP floods
  if (!existing && rateBuckets.size >= MAX_RATE_BUCKETS) {
    for (const [k, b] of rateBuckets.entries()) {
      if (now - b.lastAt > RATE_LIMIT_WINDOW_MS) {
        rateBuckets.delete(k);
        if (rateBuckets.size < MAX_RATE_BUCKETS) break;
      } else {
        // Because JS Map preserves insertion/refresh order, the first non-expired key is the LRU oldest
        rateBuckets.delete(k);
        break;
      }
    }
  }

  bucket.timestamps.push(now);
  bucket.lastAt = now;
  if (existing) rateBuckets.delete(ip);
  rateBuckets.set(ip, bucket);
  return { allowed: true };
}

function sanitizeShortText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return redactFeedbackText(raw).trim().slice(0, maxLen);
}

const CATEGORY_LABELS: Record<FeedbackCategory, string> = {
  calc: '数值计算 / Calc',
  import: '构筑导入 / Import',
  'i18n-ui': '翻译显示 / i18n & UI',
  feature: '功能建议 / Feature',
};

function buildIssueTitle(category: FeedbackCategory, game: string, description: string): string {
  const firstLine =
    description
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean) ?? 'User feedback';
  const compact = firstLine.replace(/\s+/g, ' ').slice(0, 72);
  return `[${category.toUpperCase()}][${game.toUpperCase()}] ${compact}`;
}

async function verifyTurnstile(
  secret: string,
  token: string,
  remoteIp: string,
): Promise<boolean> {
  if (!token) return false;
  try {
    const body = new URLSearchParams({
      secret,
      response: token,
      ...(remoteIp && remoteIp !== 'unknown' ? { remoteip: remoteIp } : {}),
    });
    const res = await fetchWithTimeout(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      },
      TURNSTILE_TIMEOUT_MS,
    );
    if (!res.ok) return false;
    const raw = await readBodyTextBounded(res, 16 * 1024, TURNSTILE_TIMEOUT_MS);
    const data = JSON.parse(raw) as { success?: boolean };
    return data.success === true;
  } catch {
    return false;
  }
}

async function sendTelegramNotification(
  env: FeedbackFunctionEnv,
  info: {
    ticketId: string;
    category: FeedbackCategory;
    game: string;
    version: string;
    locale: string;
    description: string;
    issueUrl: string;
    imagesCount: number;
    hasBuild: boolean;
  },
): Promise<void> {
  const token = (env.FEEDBACK_TELEGRAM_BOT_TOKEN ?? '').trim();
  const chatId = (env.FEEDBACK_TELEGRAM_CHAT_ID ?? '').trim();
  if (!token || !chatId) return;

  const snippet = info.description.replace(/\s+/g, ' ').slice(0, 240);
  const lines = [
    `<b>📬 WebPoB 新反馈 #${escapeTelegramHtml(info.ticketId)}</b>`,
    `• <b>分类</b>: ${escapeTelegramHtml(CATEGORY_LABELS[info.category])}`,
    `• <b>环境</b>: ${escapeTelegramHtml(info.game.toUpperCase())} · ${escapeTelegramHtml(info.version)} · ${escapeTelegramHtml(info.locale)}`,
    `• <b>附件</b>: 截图 ${info.imagesCount} 张 · 构筑码 ${info.hasBuild ? '已附带' : '无'}`,
    '',
    escapeTelegramHtml(snippet),
    '',
    `<a href="${escapeTelegramHtml(info.issueUrl)}">👉 打开私有 GitHub Issue</a>`,
  ];

  try {
    await fetchWithTimeout(
      `https://api.telegram.org/bot${token}/sendMessage`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: lines.join('\n'),
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        }),
      },
      TELEGRAM_TIMEOUT_MS,
    );
  } catch {
    // Notification failure must never impact user feedback submission
  }
}

export async function onRequest(context: FeedbackFunctionContext): Promise<Response> {
  const { request, env } = context;

  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        ...BASE_HEADERS,
        Allow: 'GET, POST, OPTIONS',
      },
    });
  }

  // Lightweight capability probe (never exposes repo names, tokens, or secrets)
  if (request.method === 'GET') {
    const githubConfigured = Boolean(
      (env.FEEDBACK_GITHUB_TOKEN ?? '').trim() &&
        VALID_REPO_RE.test((env.FEEDBACK_GITHUB_REPO ?? '').trim()),
    );
    return jsonResponse(
      {
        ok: true,
        enabled: githubConfigured,
        turnstileEnabled: Boolean((env.TURNSTILE_SECRET_KEY ?? '').trim()),
        mediaEnabled: Boolean(env.FEEDBACK_ASSETS && (env.FEEDBACK_MEDIA_SECRET ?? '').trim()),
        maxImages: MAX_IMAGES,
      },
      200,
    );
  }

  if (request.method !== 'POST') {
    return jsonResponse(
      { ok: false, code: 'method_not_allowed' },
      405,
      { Allow: 'GET, POST, OPTIONS' },
    );
  }

  if (!isOriginAllowed(request, env)) {
    return jsonResponse({ ok: false, code: 'forbidden_origin' }, 403);
  }

  // Cheap pre-read rate check so rate-limited IPs are rejected before reading a 6 MiB body
  const clientIp = extractClientIp(request);
  const preRl = peekRateLimit(clientIp, Date.now(), env);
  if (!preRl.allowed) {
    return jsonResponse(
      { ok: false, code: 'rate_limited', retryAfterSec: preRl.retryAfterSec },
      429,
      { 'Retry-After': String(preRl.retryAfterSec) },
    );
  }

  const contentLength = Number(request.headers.get('Content-Length') ?? '0');
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return jsonResponse({ ok: false, code: 'payload_too_large' }, 413);
  }

  let rawText: string;
  try {
    rawText = await readBodyTextBounded(request, MAX_BODY_BYTES, BODY_READ_TIMEOUT_MS);
  } catch (err) {
    if (err instanceof BoundedReadError) {
      if (err.code === 'payload_too_large') {
        return jsonResponse({ ok: false, code: 'payload_too_large' }, 413);
      }
      return jsonResponse({ ok: false, code: 'request_timeout' }, 408);
    }
    return jsonResponse({ ok: false, code: 'invalid_body' }, 400);
  }

  let payload: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(rawText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return jsonResponse({ ok: false, code: 'invalid_json' }, 400);
    }
    payload = parsed as Record<string, unknown>;
  } catch {
    return jsonResponse({ ok: false, code: 'invalid_json' }, 400);
  }

  // 1. Silent honeypot trap (normal users never fill hidden `website` input)
  if (typeof payload.website === 'string' && payload.website.trim().length > 0) {
    return jsonResponse({ ok: true, issueNumber: 0, ticketId: 'FB-0', imagesUploaded: 0 }, 200);
  }

  // 2. Check backend configuration before consuming rate limit
  const ghToken = (env.FEEDBACK_GITHUB_TOKEN ?? '').trim();
  const ghRepo = (env.FEEDBACK_GITHUB_REPO ?? '').trim();
  if (!ghToken || !VALID_REPO_RE.test(ghRepo)) {
    return jsonResponse({ ok: false, code: 'feedback_not_configured' }, 503);
  }

  // 3. Validate core payload fields
  const rawCategory = typeof payload.category === 'string' ? payload.category.trim() : '';
  if (!VALID_CATEGORIES.has(rawCategory as FeedbackCategory)) {
    return jsonResponse({ ok: false, code: 'invalid_category' }, 400);
  }
  const category = rawCategory as FeedbackCategory;

  const description = sanitizeShortText(payload.description, MAX_DESCRIPTION_LEN);
  if (description.length < MIN_DESCRIPTION_LEN) {
    return jsonResponse({ ok: false, code: 'description_too_short' }, 400);
  }
  const contact = sanitizeShortText(payload.contact, MAX_CONTACT_LEN);

  // 4. Optional Cloudflare Turnstile verification (active only when TURNSTILE_SECRET_KEY is configured)
  const turnstileSecret = (env.TURNSTILE_SECRET_KEY ?? '').trim();
  if (turnstileSecret) {
    const turnstileToken = typeof payload.turnstileToken === 'string' ? payload.turnstileToken.trim() : '';
    const passed = await verifyTurnstile(turnstileSecret, turnstileToken, clientIp);
    if (!passed) {
      return jsonResponse({ ok: false, code: 'turnstile_failed' }, 403);
    }
  }

  // 5. Friendly per-IP rate limiting (default 10 / 10 min + 5s cooldown, LRU hard-capped)
  const rl = consumeRateLimit(clientIp, Date.now(), env);
  if (!rl.allowed) {
    return jsonResponse(
      { ok: false, code: 'rate_limited', retryAfterSec: rl.retryAfterSec },
      429,
      { 'Retry-After': String(rl.retryAfterSec) },
    );
  }

  // 6. Validate and decode screenshots via Magic Bytes (strictly PNG / JPEG / WebP)
  const rawImages = Array.isArray(payload.images) ? payload.images : [];
  if (rawImages.length > MAX_IMAGES) {
    return jsonResponse({ ok: false, code: 'too_many_images' }, 400);
  }
  const decodedImages: Array<{ bytes: Uint8Array; ext: 'png' | 'jpg' | 'webp'; mime: string }> = [];
  for (const item of rawImages) {
    if (typeof item !== 'string') {
      return jsonResponse({ ok: false, code: 'invalid_image' }, 400);
    }
    const trimmedItem = item.trim();
    if (trimmedItem.length > MAX_IMAGE_BASE64_CHARS + 64) {
      return jsonResponse({ ok: false, code: 'image_too_large' }, 413);
    }
    const m = trimmedItem.match(DATA_URL_RE);
    if (!m) {
      return jsonResponse({ ok: false, code: 'invalid_image' }, 400);
    }
    const bytes = decodeBase64ToBytes(m[1]!);
    if (!bytes || bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_BYTES) {
      return jsonResponse({ ok: false, code: 'image_too_large' }, 413);
    }
    const detected = detectImageMagicBytes(bytes);
    if (!detected) {
      return jsonResponse({ ok: false, code: 'unsupported_image_format' }, 400);
    }
    decodedImages.push({ bytes, ext: detected.ext, mime: detected.mime });
  }

  // 7. Sanitize metadata and optional PoB code
  const metaObj =
    payload.meta && typeof payload.meta === 'object' && !Array.isArray(payload.meta)
      ? (payload.meta as Record<string, unknown>)
      : {};
  const game =
    typeof metaObj.game === 'string' && VALID_GAMES.has(metaObj.game as 'poe1' | 'poe2')
      ? metaObj.game
      : 'poe2';
  const locale =
    typeof metaObj.locale === 'string' && VALID_LOCALES.has(metaObj.locale as 'en' | 'zh-CN' | 'zh-TW')
      ? metaObj.locale
      : 'zh-CN';
  const version = sanitizeShortText(metaObj.version, 40) || 'unknown';
  const gitSha = sanitizeShortText(metaObj.gitSha, 20);
  const treeVersion = sanitizeShortText(metaObj.treeVersion, 24) || 'unknown';
  const pageUrl = sanitizeFeedbackPageUrl(metaObj.url);
  const userAgent = sanitizeShortText(metaObj.userAgent || request.headers.get('User-Agent') || '', 200);

  const rawPobCode = typeof payload.pobCode === 'string' ? payload.pobCode.trim() : '';
  const pobCode =
    rawPobCode && rawPobCode.length <= MAX_POB_CODE_LEN && VALID_POB_CODE_RE.test(rawPobCode)
      ? rawPobCode
      : '';

  // 8. Persist screenshots & optional PoB payload to private R2 with expiring HMAC-signed URLs
  const nowMonth = new Date().toISOString().slice(0, 7);
  const publicOrigin = (env.FEEDBACK_PUBLIC_ORIGIN ?? '').trim() || new URL(request.url).origin;
  const mediaSecret = (env.FEEDBACK_MEDIA_SECRET ?? '').trim();
  const parsedTtl = Number(env.FEEDBACK_MEDIA_TTL_SEC ?? DEFAULT_FEEDBACK_MEDIA_TTL_SEC);
  const mediaTtlSec = Number.isFinite(parsedTtl) && parsedTtl >= 60 ? parsedTtl : DEFAULT_FEEDBACK_MEDIA_TTL_SEC;
  const uploadedKeys: string[] = [];
  const screenshotUrls: string[] = [];
  let buildCodeUrl = '';

  const cleanupUploadedObjects = async () => {
    if (!env.FEEDBACK_ASSETS?.delete || uploadedKeys.length === 0) return;
    try {
      await env.FEEDBACK_ASSETS.delete(uploadedKeys);
    } catch {
      // Best-effort cleanup; R2 lifecycle rule remains as safety net
    }
  };

  if (env.FEEDBACK_ASSETS && mediaSecret) {
    try {
      for (const img of decodedImages) {
        const key = `screenshots/${nowMonth}/${crypto.randomUUID()}.${img.ext}`;
        await env.FEEDBACK_ASSETS.put(key, img.bytes, { httpMetadata: { contentType: img.mime } });
        uploadedKeys.push(key);
        screenshotUrls.push(
          await buildSignedFeedbackMediaUrl(publicOrigin, key, mediaSecret, { ttlSec: mediaTtlSec }),
        );
      }
      if (pobCode) {
        const buildKey = `builds/${nowMonth}/${crypto.randomUUID()}.txt`;
        await env.FEEDBACK_ASSETS.put(buildKey, pobCode, {
          httpMetadata: { contentType: 'text/plain; charset=utf-8' },
        });
        uploadedKeys.push(buildKey);
        buildCodeUrl = await buildSignedFeedbackMediaUrl(publicOrigin, buildKey, mediaSecret, {
          ttlSec: mediaTtlSec,
        });
      }
    } catch {
      await cleanupUploadedObjects();
      return jsonResponse({ ok: false, code: 'storage_upload_failed' }, 502);
    }
  }

  // 9. Build structured Private GitHub Issue Markdown body (all user content safely fenced/escaped)
  const safeVersion = escapeMarkdownTableCell(version);
  const safeGitSha = escapeMarkdownTableCell(gitSha);
  const safeTreeVersion = escapeMarkdownTableCell(treeVersion);
  const safePageUrl = pageUrl ? escapeMarkdownTableCell(pageUrl) : '';
  const safeContact = contact ? escapeMarkdownTableCell(contact) : '';
  const safeUserAgent = userAgent ? escapeMarkdownTableCell(userAgent) : '';

  const envRows = [
    `| 分类 | ${CATEGORY_LABELS[category]} |`,
    `| 游戏 / 天赋树 | \`${game}\` / \`${safeTreeVersion}\` |`,
    `| WebPoB 版本 | \`${safeVersion}\`${safeGitSha ? ` (\`${safeGitSha}\`)` : ''} |`,
    `| 界面语言 | \`${locale}\` |`,
    ...(safePageUrl ? [`| 来源页面 | \`${safePageUrl}\` |`] : []),
    ...(safeContact ? [`| 玩家联系方式 | ${safeContact} |`] : []),
    ...(safeUserAgent ? [`| 客户端 | \`${safeUserAgent}\` |`] : []),
  ];

  const bodySections: string[] = [
    '### 玩家反馈内容（原文）',
    '',
    wrapSafeMarkdownCodeBlock(description, 'text'),
    '',
    '### 运行环境',
    '',
    '| 项目 | 值 |',
    '| :--- | :--- |',
    ...envRows,
  ];

  if (screenshotUrls.length > 0) {
    bodySections.push('', '### 玩家截图', '');
    screenshotUrls.forEach((url, idx) => {
      bodySections.push(`![screenshot-${idx + 1}](${url})`);
    });
  } else if (decodedImages.length > 0) {
    bodySections.push(
      '',
      `> 提示：玩家附带了 ${decodedImages.length} 张截图，但当前环境未配置 \`FEEDBACK_ASSETS\` / \`FEEDBACK_MEDIA_SECRET\`，未能转存。`,
    );
  }

  if (pobCode) {
    bodySections.push('', '### 附带构筑（客户端已剥离笔记）', '');
    if (pobCode.length <= INLINE_POB_LINK_MAX_LEN) {
      bodySections.push(
        `- [一键在 WebPoB 打开复现](${publicOrigin.replace(/\/+$/, '')}/?lang=${encodeURIComponent(locale)}#pob=${pobCode})`,
      );
    }
    if (buildCodeUrl) {
      bodySections.push(`- [下载完整诊断 PoB 码 (${pobCode.length} 字符)](${buildCodeUrl})`);
    } else {
      const sample =
        pobCode.length > 800
          ? `${pobCode.slice(0, 400)}\n...[total=${pobCode.length} chars]...\n${pobCode.slice(-200)}`
          : pobCode;
      bodySections.push(
        '<details><summary>展开 PoB 码</summary>',
        '',
        wrapSafeMarkdownCodeBlock(sample, 'text'),
        '</details>',
      );
    }
  }

  const issueTitle = buildIssueTitle(category, game, description);
  const issueBody = bodySections.join('\n');

  // 10. Create Issue in Private GitHub Repository (cleanup R2 attachments on failure)
  let issueNumber = 0;
  let issueHtmlUrl = '';
  try {
    const ghRes = await fetchWithTimeout(
      `https://api.github.com/repos/${ghRepo}/issues`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ghToken}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'WebPoB-Feedback-Function/1.0',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: issueTitle,
          body: issueBody,
          labels: ['user-feedback', category, game, locale],
        }),
      },
      GITHUB_TIMEOUT_MS,
    );
    if (!ghRes.ok) {
      await cleanupUploadedObjects();
      return jsonResponse({ ok: false, code: 'upstream_issue_failed' }, 502);
    }
    const ghRaw = await readBodyTextBounded(ghRes, 256 * 1024, GITHUB_TIMEOUT_MS);
    const ghData = JSON.parse(ghRaw) as { number?: number; html_url?: string };
    issueNumber = Number(ghData.number ?? 0);
    issueHtmlUrl = typeof ghData.html_url === 'string' ? ghData.html_url : '';
  } catch {
    await cleanupUploadedObjects();
    return jsonResponse({ ok: false, code: 'upstream_issue_failed' }, 502);
  }

  const ticketId = `FB-${issueNumber}`;

  // 11. Fire-and-forget Telegram notification (never blocks or fails player submission)
  if (issueHtmlUrl && env.FEEDBACK_TELEGRAM_BOT_TOKEN && env.FEEDBACK_TELEGRAM_CHAT_ID) {
    context.waitUntil(
      sendTelegramNotification(env, {
        ticketId,
        category,
        game,
        version,
        locale,
        description,
        issueUrl: issueHtmlUrl,
        imagesCount: screenshotUrls.length,
        hasBuild: Boolean(pobCode),
      }),
    );
  }

  // Return ONLY safe public ticket metadata (never leak private GitHub repo/URL)
  return jsonResponse(
    {
      ok: true,
      issueNumber,
      ticketId,
      imagesUploaded: screenshotUrls.length,
    },
    201,
  );
}

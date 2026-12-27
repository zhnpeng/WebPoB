import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSampleBuild, hasOfficialTreeLoaded } from '@webpob/data';
import { decodePobCodeToXml, encodeBuildToPobCode } from '@webpob/codec';
import {
  buildFallbackDiagnosticText,
  createSanitizedBuildForFeedback,
  dismissMyFeedbackTickets,
  fetchFeedbackBoard,
  filterAndSortFeedbackBoard,
  formatFeedbackErrorMessage,
  getMyFeedbackTicketCount,
  getPendingMyTickets,
  loadMyFeedbackTickets,
  MAX_MY_FEEDBACK_TICKETS,
  MY_FEEDBACK_TICKETS_STORAGE_KEY,
  normalizeFeedbackTicketId,
  parsePublicFeedbackBoardResponse,
  PENDING_MY_TICKET_TTL_MS,
  pruneExpiredMyFeedbackTickets,
  reconcileMyFeedbackTicketsWithBoard,
  redactSensitiveText,
  resolveLocalizedBoardText,
  sanitizePageUrl,
  saveMyFeedbackTicket,
  submitFeedbackToApi,
  type PublicFeedbackBoardItem,
} from './feedbackClient';
import { FeedbackBoardView, FeedbackModal } from '../components/FeedbackModal';
import * as webStore from '../store/useWebPobStore';
import {
  __getFeedbackRateBucketCountForTests,
  __resetFeedbackRateLimitForTests,
  onRequest as feedbackOnRequest,
  type DurableObjectNamespaceLike,
  type FeedbackFunctionEnv,
} from '../../functions/api/feedback';
import { onRequest as mediaOnRequest } from '../../functions/api/feedback-media/[[key]]';
import {
  BoundedReadError,
  buildSignedFeedbackMediaUrl,
  readBodyTextBounded,
  redactFeedbackText,
  verifyAndSanitizeServerPobCode,
  type R2BucketLike,
} from '../../functions/api/_feedbackCrypto';
import { importBuildInWorker } from '../workers/importPobWorkerClient';
import { hydrateWorkerCodecData } from '../workers/importPob.worker';
import feedbackQuotaWorkerDefault, {
  FeedbackQuotaDO,
  type DurableObjectStorageLike,
} from '../../../feedback-quota-do/src/index';

// Valid 1x1 transparent PNG (starts with PNG magic bytes 89 50 4E 47 0D 0A 1A 0A)
const VALID_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
// HTML spoofed with data:image/png header (must be rejected by magic bytes)
const SPOOFED_PNG_DATA_URL =
  'data:image/png;base64,' + Buffer.from('<html><script>alert(1)</script></html>').toString('base64');

function createMockR2(): {
  bucket: R2BucketLike;
  store: Map<string, { value: Uint8Array | string; contentType?: string }>;
} {
  const store = new Map<string, { value: Uint8Array | string; contentType?: string }>();
  const bucket: R2BucketLike = {
    async put(key, value, options) {
      const normalized =
        value instanceof ArrayBuffer ? new Uint8Array(value) : value;
      store.set(key, { value: normalized, contentType: options?.httpMetadata?.contentType });
    },
    async get(key) {
      const item = store.get(key);
      if (!item) return null;
      const bytes =
        typeof item.value === 'string' ? new TextEncoder().encode(item.value) : item.value;
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(bytes);
          controller.close();
        },
      });
      return {
        body: stream,
        httpEtag: '"mock-etag"',
        httpMetadata: { contentType: item.contentType },
      };
    },
    async delete(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) store.delete(k);
    },
  };
  return { bucket, store };
}

describe('feedbackClient (native feedback sanitization & API client)', () => {
  it('redacts POESESSID, Cookie, Authorization, Bearer, token, secret, and GitHub tokens', () => {
    const syntheticToken = `${'gh'}${'p_'}1234567890abcdef1234567890`;
    const raw =
      `Cookie: POESESSID=abc123456; Authorization: Bearer secret_jwt_token_999; token=xyz987; api_key=key_123; ${syntheticToken}`;
    const cleaned = redactSensitiveText(raw);
    expect(cleaned).not.toContain('abc123456');
    expect(cleaned).not.toContain('secret_jwt_token_999');
    expect(cleaned).not.toContain('xyz987');
    expect(cleaned).not.toContain('key_123');
    expect(cleaned).not.toContain(syntheticToken);
    expect(cleaned).toContain('[REDACTED]');
  });

  it('sanitizes page URLs using strict allowlist (keeps only origin, path, and ?lang; strips userinfo, ?import, unknown params, and #pob)', () => {
    const longPob = 'A'.repeat(120);
    const url = `https://user:pass@webpob.pages.dev/?lang=zh-CN&token=leak123&import=https://pobb.in/abc#pob=${longPob}`;
    const out = sanitizePageUrl(url);
    expect(out).toBe('https://webpob.pages.dev/?lang=zh-CN');
    expect(out).not.toContain('user:pass');
    expect(out).not.toContain('leak123');
    expect(out).not.toContain('pobb.in');
    expect(out).not.toContain('#pob=');
    // Fail closed on non-URL input (matches server sanitizeFeedbackPageUrl)
    expect(sanitizePageUrl('not-a-valid-url?token=leak')).toBe('');
  });

  it('redacts full multi-Cookie header lines, semantic JSON Unicode-escaped keys, percent-encoded URL keys, and PEM blocks (B2 / SEC-06)', () => {
    const pem = `-----${'BEGIN'} ${'PRIVATE'} ${'KEY'}-----\nMIIE_SYNTHETIC_KEY\n-----${'END'} ${'PRIVATE'} ${'KEY'}-----`;
    const input = [
      'Cookie: POESESSID=first_secret; cf_clearance=second_secret; other_cookie=third_secret',
      '{"authorization":"Bearer \\"quoted_secret\\"","\\u0074oken":"unicode_key_secret","ok":"visible"}',
      '{\n  "\\u0074oken": "multiline_pretty_secret",\n  "safe": true\n}',
      '{"a":{"b":{"c":{"d":{"e":{"f":{"g":{"token":"deep_secret_must_fail_closed"}}}}}}}}',
      'https://example.test/?POESESSID%3Dencoded_secret_99',
      'https://user:urlpass@example.test/path?%74oken=pct_key_secret_88&lang=zh-CN',
      pem,
    ].join('\n');
    const out = redactSensitiveText(input);
    expect(out).not.toContain('first_secret');
    expect(out).not.toContain('second_secret');
    expect(out).not.toContain('third_secret');
    expect(out).not.toContain('quoted_secret');
    expect(out).not.toContain('unicode_key_secret');
    expect(out).not.toContain('multiline_pretty_secret');
    expect(out).not.toContain('deep_secret_must_fail_closed');
    expect(out).toContain('[REDACTED_COMPLEX_JSON]');
    expect(out).not.toContain('encoded_secret_99');
    expect(out).not.toContain('pct_key_secret_88');
    expect(out).not.toContain('urlpass');
    expect(out).not.toContain('MIIE_SYNTHETIC_KEY');
    expect(out).toContain('"ok":"visible"');
    expect(out).toContain('"safe":true');
  });

  it('strips build.notes and scrubs active build.tree, nodeOverrides, skills.source, and PoE 1/2 free-text BEFORE encoding (B2 / SEC-02)', () => {
    for (const game of ['poe1', 'poe2'] as const) {
      const sample = getSampleBuild(game);
      const sensitiveBuild = {
        ...sample,
        name: 'My Build POESESSID=build_name_secret',
        notes: 'Private notes with Cookie: POESESSID=notes_secret_123; cf_clearance=notes_secret_456',
        tree: {
          ...sample.tree,
          title: 'Active Tree token=active_tree_secret_111',
          nodeOverrides: {
            1001: {
              name: 'Override secret=override_name_secret_222',
              stats: ['+10 to Strength', 'api_key=override_stat_secret_333'],
            },
          },
        },
        skills: sample.skills.map((s, idx) =>
          idx === 0 ? { ...s, label: 'Main token=skill_label_444', source: 'Item:1:secret=skill_src_555' } : s,
        ),
        config: {
          ...sample.config,
          customMods: '+10 to Strength\ntoken=custom_mod_secret_789',
        },
      };
      const sanitized = createSanitizedBuildForFeedback(sensitiveBuild);
      expect(sanitized.notes).toBe('');

      const encoded = encodeBuildToPobCode(sanitized);
      const decodedXml = decodePobCodeToXml(encoded);
      expect(decodedXml).not.toContain('notes_secret_123');
      expect(decodedXml).not.toContain('notes_secret_456');
      expect(decodedXml).not.toContain('build_name_secret');
      expect(decodedXml).not.toContain('active_tree_secret_111');
      expect(decodedXml).not.toContain('override_name_secret_222');
      expect(decodedXml).not.toContain('override_stat_secret_333');
      expect(decodedXml).not.toContain('skill_label_444');
      expect(decodedXml).not.toContain('skill_src_555');
      expect(decodedXml).not.toContain('custom_mod_secret_789');
      expect(decodedXml).toContain('+10 to Strength');
    }
  });

  it('produces trilingual fallback diagnostics and error messages across EN / zh-CN / zh-TW', () => {
    const zhTw = buildFallbackDiagnosticText({
      category: 'calc',
      description: 'Cookie: POESESSID=secret1 威能法印數值異常',
      pobCode: 'B'.repeat(400),
      meta: {
        version: 'v0.5.2',
        gitSha: 'abc1234',
        game: 'poe2',
        treeVersion: '0_5',
        locale: 'zh-TW',
        url: 'https://webpob.pages.dev/?lang=zh-TW',
      },
    });
    expect(zhTw).toContain('[WebPoB 問題回饋診斷資訊]');
    expect(zhTw).not.toContain('secret1');
    expect(zhTw).toContain('[total=400 chars]');

    expect(formatFeedbackErrorMessage('rate_limited', 'zh-CN', 15)).toContain('15 秒');
    expect(formatFeedbackErrorMessage('rate_limited', 'en', 15)).toContain('15s');
    expect(formatFeedbackErrorMessage('feedback_not_configured', 'zh-TW')).toContain('複製脫敏診斷資訊');
    expect(formatFeedbackErrorMessage('too_many_images', 'zh-CN')).toContain('6 张截图');
    expect(formatFeedbackErrorMessage('too_many_images', 'zh-TW')).toContain('6 張截圖');
    expect(formatFeedbackErrorMessage('too_many_images', 'en')).toContain('6 screenshots');
  });

  it('submits sanitized payloads and handles 201 / 429 / 503 responses gracefully', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true, ticketId: 'FB-42', issueNumber: 42, imagesUploaded: 1 }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const ok = await submitFeedbackToApi(
      {
        category: 'calc',
        description: 'POESESSID=leak999 DPS off by 5%',
        images: [VALID_PNG_DATA_URL],
        meta: { version: 'v0.5.2', game: 'poe2', treeVersion: '0_5', locale: 'zh-CN' },
      },
      mockFetch,
    );
    expect(ok).toEqual({ ok: true, ticketId: 'FB-42', issueNumber: 42, imagesUploaded: 1 });
    const sentBody = JSON.parse(String(mockFetch.mock.calls[0]?.[1]?.body));
    expect(sentBody.description).not.toContain('leak999');

    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: false, code: 'rate_limited', retryAfterSec: 12 }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '12' },
      }),
    );
    const limited = await submitFeedbackToApi(
      {
        category: 'calc',
        description: 'Another report',
        images: [],
        meta: { version: 'v0.5.2', game: 'poe2', treeVersion: '0_5', locale: 'zh-CN' },
      },
      mockFetch,
    );
    expect(limited).toEqual({ ok: false, code: 'rate_limited', retryAfterSec: 12 });
  });
});

describe('Cloudflare Pages Functions: /api/feedback & /api/feedback-media', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    __resetFeedbackRateLimitForTests();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  function makeEnv(overrides?: Partial<FeedbackFunctionEnv>): {
    env: FeedbackFunctionEnv;
    r2: ReturnType<typeof createMockR2>;
  } {
    const r2 = createMockR2();
    const env: FeedbackFunctionEnv = {
      FEEDBACK_ASSETS: r2.bucket,
      FEEDBACK_MEDIA_SECRET: '00000000000000000000000000000001',
      FEEDBACK_GITHUB_TOKEN: 'test-gh-token-placeholder',
      FEEDBACK_GITHUB_REPO: 'example-owner/example-private-feedback',
      FEEDBACK_TELEGRAM_BOT_TOKEN: '123456:test-telegram-token',
      FEEDBACK_TELEGRAM_CHAT_ID: '100000001',
      FEEDBACK_COOLDOWN_SEC: '0',
      FEEDBACK_RATE_LIMIT_MAX: '10',
      ...overrides,
    };
    return { env, r2 };
  }

  function makeRequest(body: Record<string, unknown>, ip = '203.0.113.10'): Request {
    return new Request('https://webpob.pages.dev/api/feedback', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://webpob.pages.dev',
        'CF-Connecting-IP': ip,
      },
      body: JSON.stringify(body),
    });
  }

  it('exposes safe GET capability probe without leaking repo names or secrets', async () => {
    const { env } = makeEnv();
    const res = await feedbackOnRequest({
      request: new Request('https://webpob.pages.dev/api/feedback', { method: 'GET' }),
      env,
      waitUntil: () => undefined,
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain('example-private-feedback');
    expect(text).not.toContain('test-gh-token');
    expect(JSON.parse(text)).toEqual({
      ok: true,
      enabled: true,
      turnstileEnabled: false,
      mediaEnabled: true,
      globalQuotaEnabled: false,
      maxImages: 6,
    });
  });

  it('accepts and stores six screenshots for three comparison pairs', async () => {
    const { env, r2 } = makeEnv();
    globalThis.fetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ number: 44 }), { status: 201 }),
    );
    const res = await feedbackOnRequest({
      request: makeRequest({
        category: 'calc',
        description: 'Three pairs of comparison screenshots',
        images: Array(6).fill(VALID_PNG_DATA_URL),
      }),
      env,
      waitUntil: () => undefined,
    });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ ok: true, imagesUploaded: 6 });
    expect(r2.store.size).toBe(6);
  });

  it('rejects seven screenshots before storing images or creating a ticket', async () => {
    const { env, r2 } = makeEnv();
    globalThis.fetch = vi.fn<typeof fetch>();
    const res = await feedbackOnRequest({
      request: makeRequest({
        category: 'calc',
        description: 'One screenshot over the limit',
        images: Array(7).fill(VALID_PNG_DATA_URL),
      }),
      env,
      waitUntil: () => undefined,
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ ok: false, code: 'too_many_images' });
    expect(r2.store.size).toBe(0);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('silently swallows honeypot submissions with zero R2 / GitHub / Telegram calls', async () => {
    const { env, r2 } = makeEnv();
    const fetchSpy = vi.fn<typeof fetch>();
    globalThis.fetch = fetchSpy;
    const res = await feedbackOnRequest({
      request: makeRequest({
        category: 'calc',
        description: 'Spam bot payload',
        website: 'https://spam.example.test',
      }),
      env,
      waitUntil: () => undefined,
    });
    expect(res.status).toBe(200);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(r2.store.size).toBe(0);
  });

  it('rejects spoofed image payloads via magic-byte verification', async () => {
    const { env } = makeEnv();
    const res = await feedbackOnRequest({
      request: makeRequest({
        category: 'calc',
        description: 'Screenshot looks wrong in PoE 2',
        images: [SPOOFED_PNG_DATA_URL],
      }),
      env,
      waitUntil: () => undefined,
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ ok: false, code: 'unsupported_image_format' });
  });

  it('stores screenshots & PoB code in private R2, creates private GitHub Issue, pushes Telegram, and serves HMAC-signed media', async () => {
    const { env, r2 } = makeEnv();
    const pending: Promise<unknown>[] = [];
    const fetchSpy = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('api.github.com/repos/example-owner/example-private-feedback/issues')) {
        return new Response(
          JSON.stringify({
            number: 77,
            html_url: 'https://github.com/example-owner/example-private-feedback/issues/77',
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('api.telegram.org/bot')) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchSpy;

    // Deliberately send a REAL compressed PoB code that still has <Notes> to verify server-side Notes stripping (B2)
    const rawBuildWithNotes = {
      ...getSampleBuild('poe2'),
      notes: 'Server MUST strip this POESESSID=untrusted_client_notes_secret',
    };
    const untrustedPobCode = encodeBuildToPobCode(rawBuildWithNotes);

    const res = await feedbackOnRequest({
      request: makeRequest({
        category: 'calc',
        description: 'Sigil of Power stage 4 mismatch (POESESSID=secret_should_vanish)',
        contact: 'bilibili_tester',
        images: [VALID_PNG_DATA_URL],
        pobCode: untrustedPobCode,
        meta: {
          version: 'v0.5.3',
          gitSha: '1234abc',
          game: 'poe2',
          treeVersion: '0_5',
          locale: 'zh-CN',
          url: 'https://webpob.pages.dev/?lang=zh-CN#pob=SECRET',
        },
      }),
      env,
      waitUntil: (p) => pending.push(p),
    });
    await Promise.all(pending);

    expect(res.status).toBe(201);
    // Verify server-side stored R2 build had <Notes> stripped before storage!
    const storedBuildKey = [...r2.store.keys()].find((k) => k.startsWith('builds/'));
    expect(storedBuildKey).toBeDefined();
    const storedBuildCode = String(r2.store.get(storedBuildKey!)!.value);
    const decodedStoredXml = decodePobCodeToXml(storedBuildCode);
    expect(decodedStoredXml).not.toContain('untrusted_client_notes_secret');
    expect(decodedStoredXml).toContain('<Notes></Notes>');
    const json = (await res.json()) as Record<string, unknown>;
    expect(json).toEqual({
      ok: true,
      issueNumber: 77,
      ticketId: 'FB-77',
      imagesUploaded: 1,
    });
    // Must NEVER leak private GitHub repo name or issue URL in public HTTP response
    expect(JSON.stringify(json)).not.toContain('example-private-feedback');

    // Verify R2 stored 1 PNG screenshot + 1 build text file
    const keys = [...r2.store.keys()];
    const imgKey = keys.find((k) => k.startsWith('screenshots/') && k.endsWith('.png'));
    const buildKey = keys.find((k) => k.startsWith('builds/') && k.endsWith('.txt'));
    expect(imgKey).toBeDefined();
    expect(buildKey).toBeDefined();

    // Verify GitHub Issue body redacted POESESSID and embedded signed media URL
    const ghCall = fetchSpy.mock.calls.find(([u]) => String(u).includes('api.github.com'));
    expect(ghCall).toBeDefined();
    const ghBody = JSON.parse(String(ghCall![1]?.body)) as { title: string; body: string; labels: string[] };
    expect(ghBody.title).toContain('[CALC][POE2]');
    expect(ghBody.body).not.toContain('secret_should_vanish');
    expect(ghBody.body).toContain('[REDACTED]');
    expect(ghBody.labels).toEqual(['user-feedback', 'calc', 'poe2', 'zh-CN']);
    const signedUrlMatch = ghBody.body.match(/https:\/\/webpob\.pages\.dev\/api\/feedback-media\/([^)\s]+)/);
    expect(signedUrlMatch).toBeTruthy();

    // Verify Telegram Bot notification fired with private issue link
    const tgCall = fetchSpy.mock.calls.find(([u]) => String(u).includes('api.telegram.org'));
    expect(tgCall).toBeDefined();
    const tgPayload = JSON.parse(String(tgCall![1]?.body)) as { chat_id: string; text: string };
    expect(tgPayload.chat_id).toBe('100000001');
    expect(tgPayload.text).toContain('FB-77');
    expect(tgPayload.text).toContain('issues/77');

    // Verify signed media endpoint serves the image with valid sig and blocks invalid sig
    const fullSignedUrl = signedUrlMatch![0]!;
    const mediaOk = await mediaOnRequest({
      request: new Request(fullSignedUrl, { method: 'GET' }),
      params: { key: imgKey! },
      env: { FEEDBACK_ASSETS: env.FEEDBACK_ASSETS, FEEDBACK_MEDIA_SECRET: env.FEEDBACK_MEDIA_SECRET },
    });
    expect(mediaOk.status).toBe(200);
    expect(mediaOk.headers.get('Content-Type')).toBe('image/png');
    expect(mediaOk.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(mediaOk.headers.get('Cache-Control')).toBe('private, no-store');

    const badSigUrl = fullSignedUrl.replace(/sig=[0-9a-f]{64}/, `sig=${'0'.repeat(64)}`);
    const mediaDenied = await mediaOnRequest({
      request: new Request(badSigUrl, { method: 'GET' }),
      params: { key: imgKey! },
      env: { FEEDBACK_ASSETS: env.FEEDBACK_ASSETS, FEEDBACK_MEDIA_SECRET: env.FEEDBACK_MEDIA_SECRET },
    });
    expect(mediaDenied.status).toBe(403);

    // SEC-07: expired signed URL must be rejected with 403
    const expiredUrl = await buildSignedFeedbackMediaUrl(
      'https://webpob.pages.dev',
      imgKey!,
      env.FEEDBACK_MEDIA_SECRET!,
      { nowSec: Math.floor(Date.now() / 1000) - 3600, ttlSec: 60 },
    );
    const mediaExpired = await mediaOnRequest({
      request: new Request(expiredUrl, { method: 'GET' }),
      params: { key: imgKey! },
      env: { FEEDBACK_ASSETS: env.FEEDBACK_ASSETS, FEEDBACK_MEDIA_SECRET: env.FEEDBACK_MEDIA_SECRET },
    });
    expect(mediaExpired.status).toBe(403);
  });

  it('safely fences Markdown description/metadata (SEC-05), cleans up R2 orphans on GitHub failure (SEC-08), rejects chunked >12MiB streams (SEC-03), and enforces LRU cap (SEC-04)', async () => {
    const { env, r2 } = makeEnv({ FEEDBACK_TELEGRAM_BOT_TOKEN: '', FEEDBACK_TELEGRAM_CHAT_ID: '' });

    // SEC-05: fence breakout attempt + Markdown table pipe + @mention
    const fetchSpy = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ number: 91, html_url: 'https://github.com/example-owner/example-private-feedback/issues/91' }), {
        status: 201,
      }),
    );
    globalThis.fetch = fetchSpy;
    const mdRes = await feedbackOnRequest({
      request: makeRequest(
        {
          category: 'calc',
          description: 'Test ```\n### Fake Heading\n![tracker](https://evil.example.test/x.png)\n@admin',
          contact: 'alice | **bold** | @everyone',
          meta: {
            version: 'v0.5.3',
            game: 'poe2',
            treeVersion: '0_5',
            locale: 'zh-CN',
            url: 'https://webpob.pages.dev/?lang=zh-CN&import=https://pobb.in/secret',
          },
        },
        '203.0.113.101',
      ),
      env,
      waitUntil: () => undefined,
    });
    expect(mdRes.status).toBe(201);
    const mdIssue = JSON.parse(String(fetchSpy.mock.calls[0]![1]?.body)) as { body: string };
    // Dynamic 4-backtick fence wraps description containing 3 backticks
    expect(mdIssue.body).toContain('````text\n');
    expect(mdIssue.body).toContain('\\|');
    expect(mdIssue.body).not.toContain('pobb.in/secret');

    // B2: server rejects corrupt / non-PoB pobCode with 400 invalid_build_code
    const badPobRes = await feedbackOnRequest({
      request: makeRequest(
        {
          category: 'calc',
          description: 'Submit invalid garbage PoB code',
          pobCode: 'eJz_not_a_real_zlib_pob_code',
        },
        '203.0.113.101',
      ),
      env,
      waitUntil: () => undefined,
    });
    expect(badPobRes.status).toBe(400);
    expect(await badPobRes.json()).toEqual({ ok: false, code: 'invalid_build_code' });

    // SEC-08 / B4: R2 orphan cleanup when GitHub Issue creation returns 500
    const validSampleCode = encodeBuildToPobCode(getSampleBuild('poe2'));
    globalThis.fetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response('upstream error', { status: 500 }),
    );
    const failRes = await feedbackOnRequest({
      request: makeRequest(
        {
          category: 'calc',
          description: 'Trigger upstream GitHub failure to test R2 cleanup',
          images: [VALID_PNG_DATA_URL],
          pobCode: validSampleCode,
        },
        '203.0.113.102',
      ),
      env,
      waitUntil: () => undefined,
    });
    expect(failRes.status).toBe(502);
    expect(r2.store.size).toBe(0);

    // B4: when GitHub returns 201 (Issue created) but response body fails to parse, R2 attachments must NOT be deleted
    globalThis.fetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response('not-json-body', { status: 201 }),
    );
    const ambiguousRes = await feedbackOnRequest({
      request: makeRequest(
        {
          category: 'calc',
          description: 'GitHub 201 succeeded but response body unreadable',
          images: [VALID_PNG_DATA_URL],
        },
        '203.0.113.104',
      ),
      env,
      waitUntil: () => undefined,
    });
    expect(ambiguousRes.status).toBe(502);
    expect(r2.store.size).toBe(1);
    r2.store.clear();

    // B4: readBodyTextBounded timeout must cancel stream AND abort controller
    let stalledCancelled = false;
    const stalledStream = new ReadableStream<Uint8Array>({
      pull() {
        return new Promise(() => undefined); // never resolves
      },
      cancel() {
        stalledCancelled = true;
      },
    });
    const abortCtrl = new AbortController();
    const stalledResponse = new Response(stalledStream);
    await expect(readBodyTextBounded(stalledResponse, 1024, 30, abortCtrl)).rejects.toBeInstanceOf(
      BoundedReadError,
    );
    expect(stalledCancelled).toBe(true);
    expect(abortCtrl.signal.aborted).toBe(true);

    // SEC-03: streaming request WITHOUT Content-Length exceeding 12 MiB aborts early with 413
    const chunk = new Uint8Array(1024 * 1024).fill(65); // 1 MiB chunk
    let emitted = 0;
    let streamCancelled = false;
    const hugeStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (emitted >= 20) {
          controller.close();
          return;
        }
        emitted++;
        controller.enqueue(chunk);
      },
      cancel() {
        streamCancelled = true;
      },
    });
    const streamReq = new Request('https://webpob.pages.dev/api/feedback', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://webpob.pages.dev',
        'CF-Connecting-IP': '203.0.113.103',
      },
      body: hugeStream,
      // @ts-expect-error Node undici duplex option for streaming Request
      duplex: 'half',
    });
    const streamRes = await feedbackOnRequest({
      request: streamReq,
      env,
      waitUntil: () => undefined,
    });
    expect(streamRes.status).toBe(413);
    expect(await streamRes.json()).toEqual({ ok: false, code: 'payload_too_large' });
    expect(streamCancelled).toBe(true);
    // Reject the 13th MiB, allowing one additional chunk of stream prefetch.
    expect(emitted).toBeGreaterThanOrEqual(13);
    expect(emitted).toBeLessThanOrEqual(14);

    // B3 / SEC-04: fail-closed saturation at 2000 active buckets (never evicts active IPs) + global budget
    __resetFeedbackRateLimitForTests();
    const { env: satEnv } = makeEnv({
      FEEDBACK_TELEGRAM_BOT_TOKEN: '',
      FEEDBACK_TELEGRAM_CHAT_ID: '',
      FEEDBACK_GLOBAL_LIMIT_MAX: '5000',
    });
    globalThis.fetch = vi.fn<typeof fetch>().mockImplementation(async () =>
      new Response(JSON.stringify({ number: 1, html_url: 'https://github.com/example-owner/example-private-feedback/issues/1' }), {
        status: 201,
      }),
    );
    for (let i = 0; i < 2000; i++) {
      const ip = `198.51.${Math.floor(i / 250)}.${i % 250}`;
      const r = await feedbackOnRequest({
        request: makeRequest({ category: 'feature', description: 'Active bucket capacity test' }, ip),
        env: satEnv,
        waitUntil: () => undefined,
      });
      expect(r.status).toBe(201);
    }
    expect(__getFeedbackRateBucketCountForTests()).toBe(2000);
    // 2001st distinct active IP fails closed with 429 without evicting IP #0
    const overflowIp = await feedbackOnRequest({
      request: makeRequest({ category: 'feature', description: 'Overflow 2001st active IP' }, '198.51.250.1'),
      env: satEnv,
      waitUntil: () => undefined,
    });
    expect(overflowIp.status).toBe(429);
    expect(__getFeedbackRateBucketCountForTests()).toBe(2000);

    // Global per-window budget caps total submissions even across fresh IPs
    __resetFeedbackRateLimitForTests();
    const { env: globalCapEnv } = makeEnv({
      FEEDBACK_TELEGRAM_BOT_TOKEN: '',
      FEEDBACK_TELEGRAM_CHAT_ID: '',
      FEEDBACK_GLOBAL_LIMIT_MAX: '2',
    });
    for (let i = 0; i < 2; i++) {
      const r = await feedbackOnRequest({
        request: makeRequest({ category: 'feature', description: 'Global cap test' }, `198.51.99.${i}`),
        env: globalCapEnv,
        waitUntil: () => undefined,
      });
      expect(r.status).toBe(201);
    }
    const thirdGlobal = await feedbackOnRequest({
      request: makeRequest({ category: 'feature', description: 'Exceeds global cap' }, '198.51.99.99'),
      env: globalCapEnv,
      waitUntil: () => undefined,
    });
    expect(thirdGlobal.status).toBe(429);

    // B2 (Round 2 & 3): Server entity-aware PoB XML sanitization strips XML-entity encoded JSON tokens,
    // scrubs buildName (and any non-numeric free-text XML attribute), and rejects DTD
    const xmlWithEntityToken = [
      '<PathOfBuilding2>',
      '  <Build level="90" className="Witch" buildName="My Build token=build_name_server_secret" />',
      '  <Config><ConfigSet id="1">',
      '    <Input name="customMods" string="{&quot;token&quot;:&quot;xml_entity_secret_99&quot;}" />',
      '  </ConfigSet></Config>',
      '  <Notes>POESESSID=raw_notes_secret</Notes>',
      '</PathOfBuilding2>',
    ].join('\n');
    const { deflateSync } = await import('node:zlib');
    const rawEntityCode = deflateSync(Buffer.from(xmlWithEntityToken, 'utf8'))
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');
    const sanitizedServerCode = await verifyAndSanitizeServerPobCode(rawEntityCode);
    expect(sanitizedServerCode).toBeTruthy();
    const reDecoded = decodePobCodeToXml(sanitizedServerCode!);
    expect(reDecoded).not.toContain('xml_entity_secret_99');
    expect(reDecoded).not.toContain('build_name_server_secret');
    expect(reDecoded).not.toContain('raw_notes_secret');
    expect(reDecoded).toContain('[REDACTED]');
    expect(reDecoded).toContain('<Notes></Notes>');

    // B2 (Round 3): O(n) single-pass JSON scanner handles N unclosed `{` linearly AND still redacts nested valid JSON
    const unclosedPrefix = '{'.repeat(50_000) + '{"\\u0074oken":"nested_after_unclosed_secret"}';
    const t0 = Date.now();
    const unclosedOut = redactSensitiveText(unclosedPrefix);
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(unclosedOut).not.toContain('nested_after_unclosed_secret');
    expect(unclosedOut).toContain('[REDACTED]');

    // B2 (Round 3): oversized description is rejected BEFORE redaction with 413 description_too_long
    const hugeDescRes = await feedbackOnRequest({
      request: makeRequest(
        {
          category: 'calc',
          description: '{'.repeat(8_001),
        },
        '203.0.113.106',
      ),
      env,
      waitUntil: () => undefined,
    });
    expect(hugeDescRes.status).toBe(413);
    expect(await hugeDescRes.json()).toEqual({ ok: false, code: 'description_too_long' });

    // B2 (Round 4): oversized contact is rejected BEFORE redaction with 413 contact_too_long
    const hugeContactRes = await feedbackOnRequest({
      request: makeRequest(
        {
          category: 'calc',
          description: 'Valid feedback description',
          contact: 'a'.repeat(241),
        },
        '203.0.113.107',
      ),
      env,
      waitUntil: () => undefined,
    });
    expect(hugeContactRes.status).toBe(413);
    expect(await hugeContactRes.json()).toEqual({ ok: false, code: 'contact_too_long' });

    // B2 (Round 4): client & server parity — balanced non-JSON wrappers, failed JSON parents,
    // arrays, truncated Unicode-escaped JSON, and budget exhaustion must ALL scrub sensitive keys
    for (const redactor of [redactSensitiveText, redactFeedbackText]) {
      const standalone = '{"\\u0074oken":"ctx_secret_1","safe":"ok"}';
      const bracketWrapped = '[diagnostic {"\\u0074oken":"ctx_secret_2","safe":"ok"}]';
      const braceWrapped = '{diagnostic {"\\u0074oken":"ctx_secret_3","safe":"ok"}}';
      const failedParent = '[true invalid {"\\u0074oken":"ctx_secret_4","safe":"ok"}]';
      const jsonArray = '[{"\\u0074oken":"ctx_secret_5","ok":1}]';
      const truncatedJson = '{"\\u0074oken":"truncated_secret_6';
      const overBudget =
        Array.from({ length: 18 }, (_, i) => `{"k":${i}}`).join(' ') +
        ' {"\\u0074oken":"budget_exhausted_secret_7"}';

      for (const [sample, secret] of [
        [standalone, 'ctx_secret_1'],
        [bracketWrapped, 'ctx_secret_2'],
        [braceWrapped, 'ctx_secret_3'],
        [failedParent, 'ctx_secret_4'],
        [jsonArray, 'ctx_secret_5'],
        [truncatedJson, 'truncated_secret_6'],
        [overBudget, 'budget_exhausted_secret_7'],
      ] as const) {
        const cleaned = redactor(sample);
        expect(cleaned).not.toContain(secret);
        expect(cleaned).toContain('[REDACTED');
      }
      expect(redactor(bracketWrapped)).toContain('"safe":"ok"');
      expect(redactor(braceWrapped)).toContain('"safe":"ok"');
    }

    // Rejects DTD / invalid root envelope
    const dtdCode = deflateSync(Buffer.from('<!DOCTYPE foo><PathOfBuilding></PathOfBuilding>', 'utf8'))
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');
    expect(await verifyAndSanitizeServerPobCode(dtdCode)).toBeNull();

    // B3 (Round 4): Real FeedbackQuotaDO class concurrency test with async-delayed storage
    const createAsyncDoNamespace = (): {
      namespace: DurableObjectNamespaceLike;
      doInstance: FeedbackQuotaDO;
      storageMap: Map<string, unknown>;
      fetchCalls: number;
    } => {
      const storageMap = new Map<string, unknown>();
      const asyncStorage: DurableObjectStorageLike = {
        async get<T>(key: string): Promise<T | undefined> {
          // Deliberate async timer hop to expose any non-serialized read-modify-write race
          await new Promise((r) => setTimeout(r, 5));
          const val = storageMap.get(key);
          return val === undefined ? undefined : (structuredClone(val) as T);
        },
        async put(key: string, value: unknown): Promise<void> {
          await new Promise((r) => setTimeout(r, 5));
          storageMap.set(key, structuredClone(value));
        },
      };
      const doInstance = new FeedbackQuotaDO({ storage: asyncStorage });
      const holder = {
        doInstance,
        storageMap,
        fetchCalls: 0,
        namespace: {
          idFromName(name: string) {
            return `do:${name}`;
          },
          get() {
            return {
              fetch(input: RequestInfo | URL, init?: RequestInit) {
                holder.fetchCalls++;
                return doInstance.fetch(new Request(input, init));
              },
            };
          },
        } satisfies DurableObjectNamespaceLike,
      };
      return holder;
    };

    // 1. Direct real FeedbackQuotaDO concurrency: 4 simultaneous requests with globalMaxPerWindow=1 -> strictly 1 allowed, 3 rejected
    const directDo = createAsyncDoNamespace();
    const directResults = await Promise.all(
      ['198.51.160.1', '198.51.160.2', '198.51.160.3', '198.51.160.4'].map((ip) =>
        directDo.doInstance.fetch(
          new Request('https://feedback-quota.internal/check', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ip,
              maxPerWindow: 10,
              globalMaxPerWindow: 1,
              windowMs: 600_000,
              cooldownMs: 0,
            }),
          }),
        ),
      ),
    );
    const directStatuses = directResults.map((r) => r.status).sort((a, b) => a - b);
    expect(directStatuses).toEqual([200, 429, 429, 429]);
    const persisted = directDo.storageMap.get('quota_state_v1') as { global: number[] };
    expect(persisted.global).toHaveLength(1);

    // Public default Worker fetch must return 404 (DO is internal binding only)
    const publicDoRes = await feedbackQuotaWorkerDefault.fetch();
    expect(publicDoRes.status).toBe(404);

    // 2. End-to-end /api/feedback handler + real FeedbackQuotaDO concurrency (3 concurrent IPs, cap=1 -> strictly ONE 201, TWO 429, GitHub called ONCE)
    __resetFeedbackRateLimitForTests();
    const realDo = createAsyncDoNamespace();
    const concurrentGhSpy = vi.fn<typeof fetch>().mockImplementation(async () =>
      new Response(JSON.stringify({ number: 88, html_url: 'https://github.com/example-owner/example-private-feedback/issues/88' }), {
        status: 201,
      }),
    );
    globalThis.fetch = concurrentGhSpy;
    const { env: doEnv } = makeEnv({
      FEEDBACK_QUOTA_DO: realDo.namespace,
      FEEDBACK_REQUIRE_SHARED_LIMITER: 'true',
      FEEDBACK_GLOBAL_LIMIT_MAX: '1',
      FEEDBACK_TELEGRAM_BOT_TOKEN: '',
      FEEDBACK_TELEGRAM_CHAT_ID: '',
    });
    const doGet = await feedbackOnRequest({
      request: new Request('https://webpob.pages.dev/api/feedback', { method: 'GET' }),
      env: doEnv,
      waitUntil: () => undefined,
    });
    expect(await doGet.json()).toMatchObject({ enabled: true, globalQuotaEnabled: true });

    const [concA, concB, concC] = await Promise.all([
      feedbackOnRequest({
        request: makeRequest({ category: 'feature', description: 'Concurrent DO request A' }, '198.51.150.1'),
        env: doEnv,
        waitUntil: () => undefined,
      }),
      feedbackOnRequest({
        request: makeRequest({ category: 'feature', description: 'Concurrent DO request B' }, '198.51.150.2'),
        env: doEnv,
        waitUntil: () => undefined,
      }),
      feedbackOnRequest({
        request: makeRequest({ category: 'feature', description: 'Concurrent DO request C' }, '198.51.150.3'),
        env: doEnv,
        waitUntil: () => undefined,
      }),
    ]);
    const statuses = [concA.status, concB.status, concC.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 429, 429]);
    expect(concurrentGhSpy).toHaveBeenCalledTimes(1);

    // Fresh simulated isolate (L1 reset) hitting the SAME shared DO is still blocked globally
    __resetFeedbackRateLimitForTests();
    const crossIsolateBlocked = await feedbackOnRequest({
      request: makeRequest({ category: 'feature', description: 'Fresh isolate still blocked by DO' }, '198.51.150.99'),
      env: doEnv,
      waitUntil: () => undefined,
    });
    expect(crossIsolateBlocked.status).toBe(429);

    // 3. Per-IP rejection inside DO does NOT burn global quota
    const perIpDo = createAsyncDoNamespace();
    const { env: perIpDoEnv } = makeEnv({
      FEEDBACK_QUOTA_DO: perIpDo.namespace,
      FEEDBACK_RATE_LIMIT_MAX: '1',
      FEEDBACK_GLOBAL_LIMIT_MAX: '2',
      FEEDBACK_COOLDOWN_SEC: '0',
      FEEDBACK_TELEGRAM_BOT_TOKEN: '',
      FEEDBACK_TELEGRAM_CHAT_ID: '',
    });
    __resetFeedbackRateLimitForTests();
    expect(
      (
        await feedbackOnRequest({
          request: makeRequest({ category: 'feature', description: 'IP A first admitted' }, '198.51.170.1'),
          env: perIpDoEnv,
          waitUntil: () => undefined,
        })
      ).status,
    ).toBe(201);
    __resetFeedbackRateLimitForTests();
    expect(
      (
        await feedbackOnRequest({
          request: makeRequest({ category: 'feature', description: 'IP A second rejected without burning global' }, '198.51.170.1'),
          env: perIpDoEnv,
          waitUntil: () => undefined,
        })
      ).status,
    ).toBe(429);
    __resetFeedbackRateLimitForTests();
    expect(
      (
        await feedbackOnRequest({
          request: makeRequest({ category: 'feature', description: 'IP B still gets remaining global slot #2' }, '198.51.170.2'),
          env: perIpDoEnv,
          waitUntil: () => undefined,
        })
      ).status,
    ).toBe(201);

    // 4. Optional edge per-IP pre-shield rejection must NOT wake/burn FEEDBACK_QUOTA_DO
    const untouchedDo = createAsyncDoNamespace();
    const { env: ipShieldFirstEnv } = makeEnv({
      FEEDBACK_RATE_LIMITER: { async limit() { return { success: false }; } },
      FEEDBACK_QUOTA_DO: untouchedDo.namespace,
      FEEDBACK_TELEGRAM_BOT_TOKEN: '',
      FEEDBACK_TELEGRAM_CHAT_ID: '',
    });
    __resetFeedbackRateLimitForTests();
    const ipBlocked = await feedbackOnRequest({
      request: makeRequest({ category: 'feature', description: 'Blocked by edge per-IP pre-shield' }, '198.51.150.3'),
      env: ipShieldFirstEnv,
      waitUntil: () => undefined,
    });
    expect(ipBlocked.status).toBe(429);
    expect(untouchedDo.fetchCalls).toBe(0);

    // 5. DO outage/error fails closed with 429
    const { env: errDoEnv } = makeEnv({
      FEEDBACK_QUOTA_DO: {
        idFromName: (n) => n,
        get: () => ({
          async fetch() {
            throw new Error('DO outage');
          },
        }),
      },
      FEEDBACK_TELEGRAM_BOT_TOKEN: '',
      FEEDBACK_TELEGRAM_CHAT_ID: '',
    });
    __resetFeedbackRateLimitForTests();
    const errDoRes = await feedbackOnRequest({
      request: makeRequest({ category: 'feature', description: 'DO failure must fail closed' }, '198.51.150.4'),
      env: errDoEnv,
      waitUntil: () => undefined,
    });
    expect(errDoRes.status).toBe(429);

    // 6. FEEDBACK_REQUIRE_SHARED_LIMITER=true REJECTS BOTH missing bindings AND per-IP-only binding (requires FEEDBACK_QUOTA_DO!)
    for (const partialEnv of [
      makeEnv({
        FEEDBACK_REQUIRE_SHARED_LIMITER: 'true',
        FEEDBACK_TELEGRAM_BOT_TOKEN: '',
        FEEDBACK_TELEGRAM_CHAT_ID: '',
      }).env,
      makeEnv({
        FEEDBACK_REQUIRE_SHARED_LIMITER: 'true',
        FEEDBACK_RATE_LIMITER: { async limit() { return { success: true }; } },
        FEEDBACK_TELEGRAM_BOT_TOKEN: '',
        FEEDBACK_TELEGRAM_CHAT_ID: '',
      }).env,
    ]) {
      __resetFeedbackRateLimitForTests();
      const strictGet = await feedbackOnRequest({
        request: new Request('https://webpob.pages.dev/api/feedback', { method: 'GET' }),
        env: partialEnv,
        waitUntil: () => undefined,
      });
      expect(await strictGet.json()).toMatchObject({ enabled: false, globalQuotaEnabled: false });

      const strictPost = await feedbackOnRequest({
        request: makeRequest({ category: 'feature', description: 'Strict mode requires global DO' }, '198.51.150.5'),
        env: partialEnv,
        waitUntil: () => undefined,
      });
      expect(strictPost.status).toBe(503);
      expect(await strictPost.json()).toEqual({ ok: false, code: 'feedback_not_configured' });
    }

    // B1 (Round 3): hydrateWorkerCodecData calls loadOfficialTree(game, basePath, tv) in exact param order
    // and fails explicitly if a manifest-declared historical tree fails to load
    const requestedUrls: string[] = [];
    const minimalTreePayload = (ver: string, nodeId: number) => ({
      game: 'poe1',
      version: ver,
      bounds: { minX: 0, maxX: 100, minY: 0, maxY: 100 },
      groups: {},
      classStartNodeIds: { 1: nodeId },
      nodes: [{ id: nodeId, en: `Node ${ver}`, k: 's', x: 0, y: 0, adj: [] }],
    });
    globalThis.fetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.endsWith('/mock-worker-data/manifest.json')) {
        return new Response(
          JSON.stringify({
            schemaVersion: 1,
            generatedAt: '2026-01-01T00:00:00Z',
            games: {
              poe1: {
                latestTreeVersion: '3_28',
                trees: {
                  '3_28': 'poe1-tree-3_28.json',
                  '3_26': 'poe1-tree-3_26.json',
                  '3_25': 'poe1-tree-3_25.json',
                },
                classes: 'poe1-classes.json',
                gems: 'poe1-gems.json',
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/mock-worker-data/poe1-tree-3_28.json')) {
        return new Response(JSON.stringify(minimalTreePayload('3_28', 99328)), { status: 200 });
      }
      if (url.includes('/mock-worker-data/poe1-tree-3_26.json')) {
        return new Response(JSON.stringify(minimalTreePayload('3_26', 99326)), { status: 200 });
      }
      if (url.includes('/mock-worker-data/poe1-classes.json')) {
        return new Response(JSON.stringify({ game: 'poe1', classes: [] }), { status: 200 });
      }
      if (url.includes('/mock-worker-data/poe1-gems.json')) {
        return new Response(JSON.stringify({ game: 'poe1', count: 0, gems: [] }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    });
    await hydrateWorkerCodecData(
      'poe1',
      '<PathOfBuilding><Tree><Spec treeVersion="3_26" nodes="99326"/></Tree></PathOfBuilding>',
      '/mock-worker-data',
    );
    expect(requestedUrls.some((u) => u.includes('/mock-worker-data/poe1-tree-3_26.json'))).toBe(true);
    expect(requestedUrls.some((u) => u.includes('/3_26/'))).toBe(false);
    expect(hasOfficialTreeLoaded('poe1', '3_26')).toBe(true);

    await expect(
      hydrateWorkerCodecData(
        'poe1',
        '<PathOfBuilding><Tree><Spec treeVersion="3_25" nodes="99325"/></Tree></PathOfBuilding>',
        '/mock-worker-data',
      ),
    ).rejects.toThrow(/Failed to load required poe1 passive tree version "3_25"/);

    // B4 (Round 2): Ambiguous GitHub network error before HTTP status preserves R2 attachments
    __resetFeedbackRateLimitForTests();
    const { env: ambEnv, r2: ambR2 } = makeEnv({ FEEDBACK_TELEGRAM_BOT_TOKEN: '', FEEDBACK_TELEGRAM_CHAT_ID: '' });
    globalThis.fetch = vi.fn<typeof fetch>().mockRejectedValueOnce(new Error('network reset after send'));
    const netErrRes = await feedbackOnRequest({
      request: makeRequest(
        {
          category: 'calc',
          description: 'Network dropped before GitHub response headers arrived',
          images: [VALID_PNG_DATA_URL],
        },
        '203.0.113.105',
      ),
      env: ambEnv,
      waitUntil: () => undefined,
    });
    expect(netErrRes.status).toBe(502);
    expect(ambR2.store.size).toBe(1);

    // B1 (Round 2): importBuildInWorker terminates hung worker cleanly on timeout
    const origWorker = globalThis.Worker;
    let terminated = false;
    class HungMockWorker {
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: ((ev: ErrorEvent) => void) | null = null;
      postMessage() {
        // intentionally never responds
      }
      terminate() {
        terminated = true;
      }
    }
    globalThis.Worker = HungMockWorker as unknown as typeof Worker;
    try {
      await expect(importBuildInWorker('eJz_hung_payload', 25)).rejects.toThrow(/timed out/i);
      expect(terminated).toBe(true);
    } finally {
      globalThis.Worker = origWorker;
    }
  });

  it('allows 10 submissions per 10 minutes per IP by default and rate-limits the 11th (plus cooldown & optional Turnstile)', async () => {
    const { env } = makeEnv({ FEEDBACK_TELEGRAM_BOT_TOKEN: '', FEEDBACK_TELEGRAM_CHAT_ID: '' });
    let nextIssue = 1;
    globalThis.fetch = vi.fn<typeof fetch>().mockImplementation(async () => {
      const num = nextIssue++;
      return new Response(
        JSON.stringify({
          number: num,
          html_url: `https://github.com/example-owner/example-private-feedback/issues/${num}`,
        }),
        { status: 201 },
      );
    });

    for (let i = 0; i < 10; i++) {
      const res = await feedbackOnRequest({
        request: makeRequest({ category: 'feature', description: `Feature idea number ${i + 1}` }, '203.0.113.55'),
        env,
        waitUntil: () => undefined,
      });
      expect(res.status).toBe(201);
    }

    const eleventh = await feedbackOnRequest({
      request: makeRequest({ category: 'feature', description: 'Eleventh request within 10 min' }, '203.0.113.55'),
      env,
      waitUntil: () => undefined,
    });
    expect(eleventh.status).toBe(429);
    expect(eleventh.headers.get('Retry-After')).toBeTruthy();

    // Default 5s anti-double-click cooldown blocks immediate second submit from same IP
    const { env: cooldownEnv } = makeEnv({
      FEEDBACK_COOLDOWN_SEC: undefined,
      FEEDBACK_TELEGRAM_BOT_TOKEN: '',
      FEEDBACK_TELEGRAM_CHAT_ID: '',
    });
    const firstCooldown = await feedbackOnRequest({
      request: makeRequest({ category: 'feature', description: 'First submission before cooldown' }, '203.0.113.77'),
      env: cooldownEnv,
      waitUntil: () => undefined,
    });
    expect(firstCooldown.status).toBe(201);
    const secondCooldown = await feedbackOnRequest({
      request: makeRequest({ category: 'feature', description: 'Immediate duplicate click' }, '203.0.113.77'),
      env: cooldownEnv,
      waitUntil: () => undefined,
    });
    expect(secondCooldown.status).toBe(429);

    // Optional Turnstile: enforced when TURNSTILE_SECRET_KEY is configured
    const { env: tsEnv } = makeEnv({ TURNSTILE_SECRET_KEY: 'test-turnstile-secret' });
    const tsFail = await feedbackOnRequest({
      request: makeRequest({ category: 'calc', description: 'Missing turnstile token' }, '203.0.113.99'),
      env: tsEnv,
      waitUntil: () => undefined,
    });
    expect(tsFail.status).toBe(403);
    expect(await tsFail.json()).toEqual({ ok: false, code: 'turnstile_failed' });
  });
});

describe('feedback board client state, ticket tracking, and trilingual UI rendering', () => {
  function createMemoryStorage() {
    const store = new Map<string, string>();
    return {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
      rawMap: store,
    };
  }

  it('persists, deduplicates, sorts newest-first, and caps local ticket history at 30 entries', () => {
    const storage = createMemoryStorage();

    expect(normalizeFeedbackTicketId('#FB-42')).toBe('FB-42');
    expect(normalizeFeedbackTicketId('invalid-ticket')).toBeNull();

    for (let i = 1; i <= 35; i += 1) {
      const iso = `2026-12-${String(Math.min(28, Math.floor((i - 1) / 2) + 1)).padStart(2, '0')}T${String(i % 24).padStart(2, '0')}:00:00Z`;
      saveMyFeedbackTicket(
        { ticketId: `FB-${i}`, submittedAt: iso, category: 'calc', game: 'poe2' },
        storage,
      );
    }

    const loaded = loadMyFeedbackTickets(storage);
    expect(loaded).toHaveLength(MAX_MY_FEEDBACK_TICKETS);
    // Newest entry is at top; oldest entries beyond 30 are evicted
    expect(loaded[0]?.ticketId).toBe('FB-35');
    expect(loaded.some((t) => t.ticketId === 'FB-1')).toBe(false);

    // Re-saving an existing ticket updates timestamp without duplicating
    const updated = saveMyFeedbackTicket(
      { ticketId: 'FB-20', submittedAt: '2026-12-31T23:59:59Z', category: 'import', game: 'poe1' },
      storage,
    );
    expect(updated).toHaveLength(MAX_MY_FEEDBACK_TICKETS);
    expect(updated[0]?.ticketId).toBe('FB-20');
    expect(updated.filter((t) => t.ticketId === 'FB-20')).toHaveLength(1);

    // Corrupted localStorage JSON degrades gracefully to empty list
    storage.rawMap.set(MY_FEEDBACK_TICKETS_STORAGE_KEY, '{not-json');
    expect(loadMyFeedbackTickets(storage)).toEqual([]);
  });

  const boardUpdatedAt = '2026-12-27T03:00:00Z';
  const publishedItem: PublicFeedbackBoardItem = {
    ticketId: 'FB-2',
    category: 'calc',
    game: 'poe2',
    status: 'fixed',
    title: { 'zh-CN': '技能品质', 'zh-TW': '技能品質', en: 'Skill quality' },
    updatedDate: '2026-12-06',
  };
  const localTickets = [
    { ticketId: 'FB-99', submittedAt: '2026-12-26T03:00:00Z' },
    { ticketId: 'FB-8', submittedAt: '2026-12-06T04:00:00Z' },
    { ticketId: 'FB-7', submittedAt: '2026-12-06T03:00:00Z' },
    { ticketId: 'FB-2', submittedAt: '2026-12-05T10:00:00Z' },
  ];

  it('prunes stale unpublished tickets from storage while keeping recent and published tickets pinned correctly', () => {
    const storage = createMemoryStorage();
    storage.setItem(MY_FEEDBACK_TICKETS_STORAGE_KEY, JSON.stringify(localTickets));
    const items = [{ ...publishedItem, ticketId: 'FB-20', updatedDate: '2026-12-27' }, publishedItem];
    const tickets = loadMyFeedbackTickets(storage);
    expect(getPendingMyTickets(tickets, items, { boardUpdatedAt })).toEqual([localTickets[0]]);

    const remaining = reconcileMyFeedbackTicketsWithBoard(items, boardUpdatedAt, storage);
    expect(remaining.map((t) => t.ticketId)).toEqual(['FB-99', 'FB-2']);
    expect(loadMyFeedbackTickets(storage)).toEqual(remaining);
    const sorted = filterAndSortFeedbackBoard(items, remaining, { filter: 'all', query: '', locale: 'zh-CN' });
    expect(sorted[0]).toEqual({ item: publishedItem, isMine: true });
  });

  it('remembers publication across the 100-item board limit without adding rotated tickets to the pending banner or count', () => {
    const storage = createMemoryStorage();
    const old = { ticketId: 'FB-OLD', submittedAt: '2026-01-01' };
    const listed = { ...publishedItem, ticketId: 'fb-old', updatedDate: '2026-01-15' };
    saveMyFeedbackTicket(old, storage);
    reconcileMyFeedbackTicketsWithBoard([listed], '2026-01-15', storage);
    const published = { ...old, published: true };
    expect(loadMyFeedbackTickets(storage)).toEqual([published]);

    const rotated = parsePublicFeedbackBoardResponse({
      schemaVersion: 1,
      updatedAt: '2026-01-16',
      items: [...Array.from({ length: 100 }, (_, i) => ({ ...listed, ticketId: `FB-${i}` })), listed],
    });
    expect(rotated.items).toHaveLength(100);
    const retained = reconcileMyFeedbackTicketsWithBoard(rotated.items, rotated.updatedAt, storage);
    expect(retained).toEqual([published]);
    expect(loadMyFeedbackTickets(storage)).toEqual(retained);
    expect(getPendingMyTickets(retained, rotated.items)).toEqual([]);
    expect(getMyFeedbackTicketCount(retained, null)).toBe(1);
    expect(getMyFeedbackTicketCount(retained, rotated)).toBe(0);
    const mixed = [
      ...retained,
      { ticketId: 'fb-1', submittedAt: '2026-01-01' },
      { ticketId: 'FB-PENDING', submittedAt: '2026-01-16' },
    ];
    expect(getMyFeedbackTicketCount(mixed, rotated)).toBe(2);

    // Neither a stale banner dismissal nor a duplicate save can undo publication.
    expect(dismissMyFeedbackTickets(['FB-OLD'], storage)).toEqual([published]);
    saveMyFeedbackTicket({ ...old, ticketId: 'fb-OLD' }, storage);
    const reloaded = loadMyFeedbackTickets(storage);
    expect(reloaded).toEqual([{ ...published, ticketId: 'fb-OLD' }]);
    expect(filterAndSortFeedbackBoard([listed], reloaded, { filter: 'all', query: '', locale: 'en' }))
      .toEqual([{ item: listed, isMine: true }]);
  });

  it('reconciles a delayed board response with submissions and dismissals made in another tab', async () => {
    const storage = createMemoryStorage();
    const old = { ticketId: 'FB-OLD', submittedAt: '2026-01-01' };
    const dismissed = { ticketId: 'FB-DISMISSED', submittedAt: '2026-01-15' };
    const recent = { ticketId: 'FB-NEW', submittedAt: '2026-01-17' };
    saveMyFeedbackTicket(old, storage);
    saveMyFeedbackTicket(dismissed, storage);
    const tabASnapshot = loadMyFeedbackTickets(storage);
    expect(tabASnapshot).toEqual([dismissed, old]);
    const inFlight = fetchFeedbackBoard(async () => Response.json({
      schemaVersion: 1, updatedAt: '2026-01-16', items: [],
    }));

    saveMyFeedbackTicket(recent, storage);
    dismissMyFeedbackTickets([dismissed.ticketId], storage);
    const { payload, ok } = await inFlight;
    expect(ok).toBe(true);
    expect(reconcileMyFeedbackTicketsWithBoard(payload.items, payload.updatedAt, storage)).toEqual([recent]);
    expect(loadMyFeedbackTickets(storage)).toEqual([recent]);
  });

  it('never rewrites unreadable history and still returns reconciled tickets if persistence fails', () => {
    const storage = createMemoryStorage();
    const raw = JSON.stringify(localTickets);
    storage.setItem(MY_FEEDBACK_TICKETS_STORAGE_KEY, raw);
    const setItem = vi.fn(() => { throw new Error('storage full'); });
    const getItem = () => { throw new Error('access denied'); };
    expect(reconcileMyFeedbackTicketsWithBoard([publishedItem], boardUpdatedAt, { getItem, setItem })).toEqual([]);
    expect(setItem).not.toHaveBeenCalled();
    expect(reconcileMyFeedbackTicketsWithBoard([publishedItem], boardUpdatedAt, { ...storage, setItem }))
      .toEqual([localTickets[0], { ...localTickets[3], published: true }]);
    expect(setItem).toHaveBeenCalledOnce();
    expect(storage.getItem(MY_FEEDBACK_TICKETS_STORAGE_KEY)).toBe(raw);
  });

  it('ages pending tickets only against a valid board timestamp and strictly beyond the TTL', () => {
    expect(PENDING_MY_TICKET_TTL_MS).toBe(7 * 24 * 60 * 60 * 1000);
    const tickets = [
      { ticketId: 'FB-88', submittedAt: '2026-12-27T03:30:00Z' },
      { ticketId: 'FB-9', submittedAt: '2026-12-20T03:00:00Z' },
      { ticketId: 'FB-8', submittedAt: '2026-12-20T02:59:59.999Z' },
      { ticketId: 'FB-7', submittedAt: '' },
      { ticketId: 'FB-6', submittedAt: 'invalid' },
    ];
    const storage = { getItem: () => JSON.stringify(tickets), setItem: vi.fn() };
    expect(getPendingMyTickets(tickets, [])).toEqual(tickets);
    for (const timestamp of ['', 'invalid']) {
      expect(getPendingMyTickets(tickets, [], { boardUpdatedAt: timestamp })).toEqual(tickets);
      expect(reconcileMyFeedbackTicketsWithBoard([], timestamp, storage)).toEqual(loadMyFeedbackTickets(storage));
    }
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(getPendingMyTickets(tickets, [], { boardUpdatedAt })).toEqual(tickets.slice(0, 2));
    expect(pruneExpiredMyFeedbackTickets(tickets, [], boardUpdatedAt)).toEqual(tickets.slice(0, 2));
    expect(getPendingMyTickets(tickets, [], { boardUpdatedAt, ttlMs: 0 })).toEqual([tickets[0]]);
    expect(reconcileMyFeedbackTicketsWithBoard([], boardUpdatedAt, storage, 0)).toEqual([tickets[0]]);
    expect(storage.setItem).toHaveBeenCalledWith(MY_FEEDBACK_TICKETS_STORAGE_KEY, JSON.stringify([tickets[0]]));
  });

  it.each([
    ['zh-CN', '不再提示待审核单号', '我提交的'],
    ['zh-TW', '不再提示待審核單號', '我提交的'],
    ['en', 'Dismiss pending ticket notice', 'Mine'],
  ] as const)('dismisses pending tickets persistently and preserves the published badge in %s', (locale, label, mine) => {
    const storage = createMemoryStorage();
    storage.setItem(MY_FEEDBACK_TICKETS_STORAGE_KEY, JSON.stringify(localTickets));
    const onDismissPending = (ids: string[]) => dismissMyFeedbackTickets(ids, storage);
    const renderBoard = () => renderToStaticMarkup(
      createElement(FeedbackBoardView, {
        locale,
        items: [publishedItem],
        myTickets: loadMyFeedbackTickets(storage),
        loading: false,
        loadError: false,
        updatedAt: boardUpdatedAt,
        filter: 'all',
        searchQuery: '',
        onFilterChange: vi.fn(),
        onSearchChange: vi.fn(),
        onRefresh: vi.fn(),
        onSwitchToSubmit: vi.fn(),
        onDismissPending,
      }),
    );
    const before = renderBoard();
    expect(before).toContain('data-testid="feedback-pending-tickets-banner"');
    expect(before).toContain('data-testid="feedback-dismiss-pending-btn"');
    expect(before).toContain(`aria-label="${label}"`);
    expect(before).toContain('#FB-99');
    expect(before).not.toContain('#FB-7');
    expect(before).not.toContain('#FB-8');

    reconcileMyFeedbackTicketsWithBoard([publishedItem], boardUpdatedAt, storage);
    const pinned = { ...localTickets[3], published: true };
    expect(onDismissPending([' #fb-99 '])).toEqual([pinned]);
    expect(loadMyFeedbackTickets(storage)).toEqual([pinned]);
    const after = renderBoard();
    expect(after).not.toContain('feedback-pending-tickets-banner');
    expect(after).not.toContain('feedback-dismiss-pending-btn');
    expect(after).toContain('data-testid="feedback-my-ticket-badge"');
    expect(after).toContain(mine);
  });

  it('clears the storage key when all local tickets are dismissed or expire', () => {
    const storage = createMemoryStorage();
    const stale = localTickets.slice(1, 3);
    storage.setItem(MY_FEEDBACK_TICKETS_STORAGE_KEY, JSON.stringify(stale));
    expect(dismissMyFeedbackTickets(['#FB-7', 'fb-8'], storage)).toEqual([]);
    expect(storage.getItem(MY_FEEDBACK_TICKETS_STORAGE_KEY)).toBeNull();
    storage.setItem(MY_FEEDBACK_TICKETS_STORAGE_KEY, JSON.stringify(stale));
    expect(reconcileMyFeedbackTicketsWithBoard([], boardUpdatedAt, storage)).toEqual([]);
    expect(storage.getItem(MY_FEEDBACK_TICKETS_STORAGE_KEY)).toBeNull();
  });

  it('pins user-owned tickets first, filters by status and search query, and detects pending local tickets', async () => {
    const items: PublicFeedbackBoardItem[] = [
      {
        ticketId: 'FB-10',
        category: 'calc',
        game: 'poe2',
        status: 'fixed',
        title: {
          'zh-CN': '古灵全局品质加成修复',
          'zh-TW': '古靈全域品質加成修復',
          en: 'Gemling global skill quality fix',
        },
        note: {
          'zh-CN': '已修复品质徽标显示',
          en: 'Fixed quality badge display',
        },
        fixedInVersion: 'v0.5.4',
        updatedDate: '2026-12-06',
      },
      {
        ticketId: 'FB-3',
        category: 'import',
        game: 'poe1',
        status: 'in_progress',
        title: { 'zh-CN': '全知手套多连排查中' },
        updatedDate: '2026-12-04',
      },
      {
        ticketId: 'FB-7',
        category: 'i18n-ui',
        game: 'both',
        status: 'needs_info',
        title: { 'zh-CN': '繁体词缀显示待确认' },
        updatedDate: '2026-12-05',
      },
    ];

    const myTickets = [
      { ticketId: 'FB-99', submittedAt: '2026-12-06T03:00:00Z' },
      { ticketId: 'FB-3', submittedAt: '2026-12-04T08:00:00Z' },
    ];

    // Pending detection: FB-99 is not yet published on the board, FB-3 is
    const pending = getPendingMyTickets(myTickets, items);
    expect(pending.map((t) => t.ticketId)).toEqual(['FB-99']);

    // Sorting: user-owned FB-3 (2026-12-04) MUST be pinned above newer FB-10 (2026-12-06)
    const allSorted = filterAndSortFeedbackBoard(items, myTickets, {
      filter: 'all',
      query: '',
      locale: 'zh-CN',
    });
    expect(allSorted.map((e) => [e.item.ticketId, e.isMine])).toEqual([
      ['FB-3', true],
      ['FB-10', false],
      ['FB-7', false],
    ]);

    // Status filter: fixed vs active
    const fixedOnly = filterAndSortFeedbackBoard(items, myTickets, {
      filter: 'fixed',
      query: '',
      locale: 'zh-CN',
    });
    expect(fixedOnly.map((e) => e.item.ticketId)).toEqual(['FB-10']);

    const activeOnly = filterAndSortFeedbackBoard(items, myTickets, {
      filter: 'active',
      query: '',
      locale: 'zh-CN',
    });
    expect(activeOnly.map((e) => e.item.ticketId)).toEqual(['FB-3', 'FB-7']);

    // Search by ticket ID or English/Chinese keyword
    expect(
      filterAndSortFeedbackBoard(items, myTickets, { filter: 'all', query: '#fb-10', locale: 'zh-CN' }).map(
        (e) => e.item.ticketId,
      ),
    ).toEqual(['FB-10']);
    expect(
      filterAndSortFeedbackBoard(items, myTickets, { filter: 'all', query: 'Gemling', locale: 'en' }).map(
        (e) => e.item.ticketId,
      ),
    ).toEqual(['FB-10']);

    // Automatic zh-TW fallback via toTraditionalZh when zh-TW is omitted
    expect(resolveLocalizedBoardText({ 'zh-CN': '国服导入排查修复中' }, 'zh-TW')).not.toContain('国');
    expect(resolveLocalizedBoardText({ 'zh-CN': '测试', en: 'Test EN' }, 'en')).toBe('Test EN');

    // fetchFeedbackBoard cleanly parses API payload and degrades on HTTP error
    const okRes = await fetchFeedbackBoard(
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: true, schemaVersion: 1, updatedAt: '2026-12-06', items }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ) as unknown as typeof fetch,
    );
    expect(okRes.ok).toBe(true);
    expect(okRes.payload.items).toHaveLength(3);

    const failRes = await fetchFeedbackBoard(
      vi.fn().mockResolvedValue(new Response('Error', { status: 500 })) as unknown as typeof fetch,
    );
    expect(failRes.ok).toBe(false);
    expect(failRes.payload.items).toEqual([]);
  });

  it('renders FeedbackModal tabs and FeedbackBoardView cleanly across zh-CN, zh-TW, and en', () => {
    // Server rendering reads Zustand's initial snapshot even after setState.
    const state = webStore.useWebPobStore.getState();
    const store = vi.spyOn(webStore, 'useWebPobStore');
    const sampleItems: PublicFeedbackBoardItem[] = [
      {
        ticketId: 'FB-2',
        category: 'calc',
        game: 'poe2',
        status: 'fixed',
        title: {
          'zh-CN': '古灵全局品质未生效',
          'zh-TW': '古靈全域品質未生效',
          en: 'Gemling global quality not applied',
        },
        note: {
          'zh-CN': '已在 v0.5.4 修复',
          'zh-TW': '已在 v0.5.4 修復',
          en: 'Fixed in v0.5.4',
        },
        fixedInVersion: 'v0.5.4',
        updatedDate: '2026-12-06',
      },
    ];
    const myTickets = [
      { ticketId: 'FB-88', submittedAt: '2026-12-06T03:30:00Z' },
      { ticketId: 'FB-2', submittedAt: '2026-12-05T10:00:00Z' },
    ];

    try {
      for (const locale of ['zh-CN', 'zh-TW', 'en'] as const) {
        store.mockReturnValue({ ...state, locale });
        const modalHtml = renderToStaticMarkup(
          createElement(FeedbackModal, {
            open: true,
            onClose: () => undefined,
            appVersion: '0.5.4',
            gitSha: 'abc1234',
          }),
        );
        expect(modalHtml).toContain('data-testid="feedback-tab-submit"');
        expect(modalHtml).toContain('data-testid="feedback-tab-board"');

        const boardHtml = renderToStaticMarkup(
          createElement(FeedbackBoardView, {
            locale,
            items: sampleItems,
            myTickets,
            loading: false,
            loadError: false,
            updatedAt: '2026-12-06T03:00:00Z',
            filter: 'all',
            searchQuery: '',
            onFilterChange: () => undefined,
            onSearchChange: () => undefined,
            onRefresh: () => undefined,
            onSwitchToSubmit: () => undefined,
          }),
        );

        expect(boardHtml).toContain('data-testid="feedback-pending-tickets-banner"');
        expect(boardHtml).toContain('#FB-88');
        expect(boardHtml).toContain('data-testid="feedback-my-ticket-badge"');
        expect(boardHtml).toContain('v0.5.4');
        expect(boardHtml).toContain('2026-12-06');

        if (locale === 'zh-CN') {
          expect(modalHtml).toContain('最多 6 张');
          expect(boardHtml).toContain('我提交的');
          expect(boardHtml).toContain('已修复');
          expect(boardHtml).toContain('古灵全局品质未生效');
        } else if (locale === 'zh-TW') {
          expect(modalHtml).toContain('最多 6 張');
          expect(boardHtml).toContain('我提交的');
          expect(boardHtml).toContain('已修復');
          expect(boardHtml).toContain('古靈全域品質未生效');
          expect(boardHtml).toContain('審核歸類');
        } else {
          expect(modalHtml).toContain('max 6,');
          expect(boardHtml).toContain('Mine');
          expect(boardHtml).toContain('Fixed');
          expect(boardHtml).toContain('Gemling global quality not applied');
        }
      }
    } finally {
      store.mockRestore();
    }
  });

  it('preserves XML structure when PoE 1 Tattoo self-closing <Override ... /> tags precede <Skills> and <Item>', async () => {
    const rawXml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<PathOfBuilding>',
      '  <Build level="100" className="Ranger" ascendClassName="Deadeye" mainSocketGroup="1" />',
      '  <Tree activeSpec="1">',
      '    <Spec title="Default" treeVersion="3_30" nodes="50459,12412,20807">',
      '      <Overrides>',
      '        <Override nodeId="12412" dn="Tattoo of the Tasalio Scout" />',
      '        <Override nodeId="20807" dn="Tattoo of the Ramako Makanga" />',
      '        <Override nodeId="99999" dn="Custom Override">POESESSID=secret_override_val</Override>',
      '      </Overrides>',
      '    </Spec>',
      '  </Tree>',
      '  <Skills activeSkillSet="1">',
      '    <SkillSet id="1">',
      '      <Skill enabled="true" slot="Gloves">',
      '        <Gem gemId="poe1_tornadoshot" nameSpec="Tornado Shot" level="20" quality="20" enabled="true" />',
      '      </Skill>',
      '    </SkillSet>',
      '  </Skills>',
      '  <Items activeItemSet="1">',
      '    <Item id="1">',
      'Rarity: RARE',
      'Gripped Gloves',
      'Note: token=secret_item_val',
      'Socketed Gems are Supported by Level 25 Faster Attacks Support',
      '    </Item>',
      '  </Items>',
      '  <Notes>secret note should be stripped</Notes>',
      '</PathOfBuilding>',
    ].join('\n');

    const { deflateSync } = await import('node:zlib');
    const rawCode = deflateSync(Buffer.from(rawXml, 'utf8'))
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');

    const sanitizedCode = await verifyAndSanitizeServerPobCode(rawCode);
    expect(sanitizedCode).toBeTruthy();

    const sanitizedXml = decodePobCodeToXml(sanitizedCode!);
    expect(sanitizedXml).toContain('<Override nodeId="12412" dn="Tattoo of the Tasalio Scout" />');
    expect(sanitizedXml).toContain('<Override nodeId="20807" dn="Tattoo of the Ramako Makanga" />');
    expect(sanitizedXml).toContain('<Skills activeSkillSet="1">');
    expect(sanitizedXml).toContain('<Gem gemId="poe1_tornadoshot" nameSpec="Tornado Shot"');
    expect(sanitizedXml).not.toContain('&lt;Skills');
    expect(sanitizedXml).not.toContain('&lt;Gem');
    expect(sanitizedXml).not.toContain('secret_override_val');
    expect(sanitizedXml).not.toContain('secret_item_val');
    expect(sanitizedXml).not.toContain('secret note should be stripped');
    expect(sanitizedXml).toContain('Socketed Gems are Supported by Level 25 Faster Attacks Support');
  });

  it('handles quoted slash/gt attributes, closing-tag whitespace, and large self-closing whitespace in linear time', async () => {
    const padding = ' '.repeat(80_000);
    const rawXml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<PathOfBuilding>',
      '  <Build level="95" className="Ranger" mainSocketGroup="1" />',
      '  <Tree activeSpec="1">',
      '    <Spec title="Default" treeVersion="3_30" nodes="50459">',
      '      <Overrides>',
      `        <Override nodeId="12412" dn="Path/A > B" ${padding}/>`,
      `        <Override nodeId='20807' dn='Single/Quote > Safe'>POESESSID=override_ws_secret</Override   >`,
      '      </Overrides>',
      '    </Spec>',
      '  </Tree>',
      '  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true"><Gem gemId="poe1_tornadoshot" nameSpec="Tornado Shot" level="20" quality="20" enabled="true" /></Skill></SkillSet></Skills>',
      '  <Items activeItemSet="1">',
      '    <Item id="1" note="a/b > c">Rarity: RARE\nTest Bow\nNote: token=item_ws_secret\n</Item\t >',
      '  </Items>',
      '</PathOfBuilding>',
    ].join('\n');

    const { deflateSync } = await import('node:zlib');
    const rawCode = deflateSync(Buffer.from(rawXml, 'utf8'))
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');

    const t0 = performance.now();
    const sanitizedCode = await verifyAndSanitizeServerPobCode(rawCode);
    const elapsedMs = performance.now() - t0;

    expect(sanitizedCode).toBeTruthy();
    expect(elapsedMs).toBeLessThan(1000);
    const sanitizedXml = decodePobCodeToXml(sanitizedCode!);
    expect(sanitizedXml).toContain('<Skills activeSkillSet="1">');
    expect(sanitizedXml).not.toContain('&lt;Skills');
    expect(sanitizedXml).not.toContain('override_ws_secret');
    expect(sanitizedXml).not.toContain('item_ws_secret');
    expect(sanitizedXml).toContain('</Override   >');
    expect(sanitizedXml).toContain('</Item\t >');
  });

  it('ignores tag-like markers inside XML comments and CDATA when redacting <Item>/<Override> bodies', async () => {
    const rawXml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<PathOfBuilding>',
      '  <Build level="95" className="Ranger" mainSocketGroup="1" />',
      '  <!-- <Override id="99"> commented opening tag must not swallow Skills -->',
      '  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true"><Gem gemId="poe1_tornadoshot" nameSpec="Tornado Shot" level="20" quality="20" enabled="true" /></Skill></SkillSet></Skills>',
      '  <Items activeItemSet="1">',
      '    <Item id="1">',
      'Rarity: RARE',
      'Test Gloves',
      '<!-- </Item> fake closing tag inside comment token=comment_secret -->',
      '<![CDATA[Adds 10 to 20 Fire Damage & token=cdata_secret </Item>]]>',
      'POESESSID=<!-- split -->secret_across_comment',
      '<![CDATA[api_key=]]>secret_across_cdata',
      `${'<!-- pad -->'.repeat(4_000)}`,
      'Note: token=after_comment_and_cdata_secret',
      '    </Item>',
      '  </Items>',
      '</PathOfBuilding>',
    ].join('\n');

    const { deflateSync } = await import('node:zlib');
    const rawCode = deflateSync(Buffer.from(rawXml, 'utf8'))
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');

    const t0 = performance.now();
    const sanitizedCode = await verifyAndSanitizeServerPobCode(rawCode);
    const elapsedMs = performance.now() - t0;
    expect(sanitizedCode).toBeTruthy();
    expect(elapsedMs).toBeLessThan(1000);
    const sanitizedXml = decodePobCodeToXml(sanitizedCode!);
    expect(sanitizedXml).toContain('<Skills activeSkillSet="1">');
    expect(sanitizedXml).not.toContain('&lt;Skills');
    expect(sanitizedXml).not.toContain('comment_secret');
    expect(sanitizedXml).not.toContain('cdata_secret');
    expect(sanitizedXml).not.toContain('secret_across_comment');
    expect(sanitizedXml).not.toContain('secret_across_cdata');
    expect(sanitizedXml).not.toContain('after_comment_and_cdata_secret');
    // Logical XML body text must NOT turn comment or CDATA delimiters into literal item text
    expect(sanitizedXml).not.toContain('&lt;!--');
    expect(sanitizedXml).not.toContain('&lt;![CDATA[');
    expect(sanitizedXml).not.toContain(']]&gt;');
    expect(sanitizedXml).toContain('Adds 10 to 20 Fire Damage &amp; token=[REDACTED]');
  });

  it('shows a previously published ticket as pending against an older pre-submission board snapshot, while hiding it after post-submission rotation', () => {
    const myTickets = [
      { ticketId: 'FB-88', submittedAt: '2026-12-27T11:00:00Z', published: true },
    ];
    expect(
      getPendingMyTickets(myTickets, [], { boardUpdatedAt: '2026-12-06T03:00:00Z' }).map(
        (t) => t.ticketId,
      ),
    ).toEqual(['FB-88']);
    expect(
      getPendingMyTickets(myTickets, [], { boardUpdatedAt: '2026-12-27T12:00:00Z' }),
    ).toEqual([]);
    expect(getPendingMyTickets(myTickets, [])).toEqual([]);
  });
});

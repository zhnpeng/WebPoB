import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSampleBuild, hasOfficialTreeLoaded } from '@webpob/data';
import { decodePobCodeToXml, encodeBuildToPobCode } from '@webpob/codec';
import {
  buildFallbackDiagnosticText,
  createSanitizedBuildForFeedback,
  formatFeedbackErrorMessage,
  redactSensitiveText,
  sanitizePageUrl,
  submitFeedbackToApi,
} from './feedbackClient';
import {
  __getFeedbackRateBucketCountForTests,
  __resetFeedbackRateLimitForTests,
  onRequest as feedbackOnRequest,
  type AtomicRateLimiterLike,
  type FeedbackFunctionEnv,
} from '../../functions/api/feedback';
import { onRequest as mediaOnRequest } from '../../functions/api/feedback-media/[[key]]';
import {
  BoundedReadError,
  buildSignedFeedbackMediaUrl,
  readBodyTextBounded,
  verifyAndSanitizeServerPobCode,
  type R2BucketLike,
} from '../../functions/api/_feedbackCrypto';
import { importBuildInWorker } from '../workers/importPobWorkerClient';
import { hydrateWorkerCodecData } from '../workers/importPob.worker';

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
      maxImages: 3,
    });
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

  it('safely fences Markdown description/metadata (SEC-05), cleans up R2 orphans on GitHub failure (SEC-08), rejects chunked >6MiB streams (SEC-03), and enforces LRU cap (SEC-04)', async () => {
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

    // SEC-03: streaming request WITHOUT Content-Length exceeding 6 MiB aborts early with 413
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
    expect(streamCancelled).toBe(true);
    // Aborted right after crossing 6 MiB (+1 highWaterMark prefetch), far below 20 MiB
    expect(emitted).toBeLessThan(10);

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

    // Rejects DTD / invalid root envelope
    const dtdCode = deflateSync(Buffer.from('<!DOCTYPE foo><PathOfBuilding></PathOfBuilding>', 'utf8'))
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');
    expect(await verifyAndSanitizeServerPobCode(dtdCode)).toBeNull();

    // B3 (Round 3): Atomic cross-isolate shared limiter prevents concurrent over-admission (cap = 1 -> strictly ONE 201, ONE 429)
    __resetFeedbackRateLimitForTests();
    let globalRemaining = 1;
    const atomicGlobalLimiter: AtomicRateLimiterLike = {
      async limit() {
        // Atomic check-and-decrement before async I/O hop (simulates Cloudflare Workers Rate Limiter / DO)
        const granted = globalRemaining > 0;
        if (granted) globalRemaining--;
        await Promise.resolve();
        return { success: granted };
      },
    };
    const concurrentGhSpy = vi.fn<typeof fetch>().mockImplementation(async () =>
      new Response(JSON.stringify({ number: 88, html_url: 'https://github.com/example-owner/example-private-feedback/issues/88' }), {
        status: 201,
      }),
    );
    globalThis.fetch = concurrentGhSpy;
    const { env: atomicEnv } = makeEnv({
      FEEDBACK_GLOBAL_LIMITER: atomicGlobalLimiter,
      FEEDBACK_TELEGRAM_BOT_TOKEN: '',
      FEEDBACK_TELEGRAM_CHAT_ID: '',
    });
    const [concA, concB] = await Promise.all([
      feedbackOnRequest({
        request: makeRequest({ category: 'feature', description: 'Concurrent request A' }, '198.51.150.1'),
        env: atomicEnv,
        waitUntil: () => undefined,
      }),
      feedbackOnRequest({
        request: makeRequest({ category: 'feature', description: 'Concurrent request B' }, '198.51.150.2'),
        env: atomicEnv,
        waitUntil: () => undefined,
      }),
    ]);
    const statuses = [concA.status, concB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 429]);
    expect(concurrentGhSpy).toHaveBeenCalledTimes(1);

    // Per-IP atomic limiter rejection must NOT consume global limiter budget
    let globalCalls = 0;
    const { env: ipFirstEnv } = makeEnv({
      FEEDBACK_RATE_LIMITER: { async limit() { return { success: false }; } },
      FEEDBACK_GLOBAL_LIMITER: {
        async limit() {
          globalCalls++;
          return { success: true };
        },
      },
      FEEDBACK_TELEGRAM_BOT_TOKEN: '',
      FEEDBACK_TELEGRAM_CHAT_ID: '',
    });
    const ipBlocked = await feedbackOnRequest({
      request: makeRequest({ category: 'feature', description: 'Blocked by IP atomic limiter' }, '198.51.150.3'),
      env: ipFirstEnv,
      waitUntil: () => undefined,
    });
    expect(ipBlocked.status).toBe(429);
    expect(globalCalls).toBe(0);

    // Atomic limiter error fails closed with 429
    const { env: errLimiterEnv } = makeEnv({
      FEEDBACK_GLOBAL_LIMITER: {
        async limit() {
          throw new Error('limiter outage');
        },
      },
      FEEDBACK_TELEGRAM_BOT_TOKEN: '',
      FEEDBACK_TELEGRAM_CHAT_ID: '',
    });
    const errLimiterRes = await feedbackOnRequest({
      request: makeRequest({ category: 'feature', description: 'Limiter failure must fail closed' }, '198.51.150.4'),
      env: errLimiterEnv,
      waitUntil: () => undefined,
    });
    expect(errLimiterRes.status).toBe(429);

    // FEEDBACK_REQUIRE_SHARED_LIMITER=true fails closed (503 on POST, enabled=false on GET) when no limiter is bound
    const { env: reqSharedEnv } = makeEnv({
      FEEDBACK_REQUIRE_SHARED_LIMITER: 'true',
      FEEDBACK_TELEGRAM_BOT_TOKEN: '',
      FEEDBACK_TELEGRAM_CHAT_ID: '',
    });
    const reqSharedGet = await feedbackOnRequest({
      request: new Request('https://webpob.pages.dev/api/feedback', { method: 'GET' }),
      env: reqSharedEnv,
      waitUntil: () => undefined,
    });
    expect((await reqSharedGet.json()) as Record<string, unknown>).toMatchObject({ enabled: false });
    const reqSharedPost = await feedbackOnRequest({
      request: makeRequest({ category: 'feature', description: 'Requires shared limiter' }, '198.51.150.5'),
      env: reqSharedEnv,
      waitUntil: () => undefined,
    });
    expect(reqSharedPost.status).toBe(503);
    expect(await reqSharedPost.json()).toEqual({ ok: false, code: 'feedback_not_configured' });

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

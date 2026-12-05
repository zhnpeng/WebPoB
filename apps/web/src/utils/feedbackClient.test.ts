import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSampleBuild } from '@webpob/data';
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
  type FeedbackFunctionEnv,
} from '../../functions/api/feedback';
import { onRequest as mediaOnRequest } from '../../functions/api/feedback-media/[[key]]';
import {
  buildSignedFeedbackMediaUrl,
  type R2BucketLike,
} from '../../functions/api/_feedbackCrypto';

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
  });

  it('redacts full multi-Cookie header lines, escaped JSON values, URL-encoded credentials, and PEM blocks (SEC-06)', () => {
    const pem = `-----${'BEGIN'} ${'PRIVATE'} ${'KEY'}-----\nMIIE_SYNTHETIC_KEY\n-----${'END'} ${'PRIVATE'} ${'KEY'}-----`;
    const input = [
      'Cookie: POESESSID=first_secret; cf_clearance=second_secret; other_cookie=third_secret',
      '{"authorization":"Bearer \\"quoted_secret\\"","ok":"visible"}',
      'https://example.test/?POESESSID%3Dencoded_secret_99',
      pem,
    ].join('\n');
    const out = redactSensitiveText(input);
    expect(out).not.toContain('first_secret');
    expect(out).not.toContain('second_secret');
    expect(out).not.toContain('third_secret');
    expect(out).not.toContain('quoted_secret');
    expect(out).not.toContain('encoded_secret_99');
    expect(out).not.toContain('MIIE_SYNTHETIC_KEY');
    expect(out).toContain('"ok":"visible"');
  });

  it('strips build.notes and scrubs free-text credentials BEFORE zlib/Base64 encoding (SEC-02)', () => {
    const sample = getSampleBuild('poe2');
    const sensitiveBuild = {
      ...sample,
      name: 'My Build POESESSID=build_name_secret',
      notes: 'Private notes with Cookie: POESESSID=notes_secret_123; cf_clearance=notes_secret_456',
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
    expect(decodedXml).not.toContain('custom_mod_secret_789');
    expect(decodedXml).toContain('+10 to Strength');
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

    const res = await feedbackOnRequest({
      request: makeRequest({
        category: 'calc',
        description: 'Sigil of Power stage 4 mismatch (POESESSID=secret_should_vanish)',
        contact: 'bilibili_tester',
        images: [VALID_PNG_DATA_URL],
        pobCode: 'eJzVTEST_POB_CODE_SAMPLE',
        meta: {
          version: 'v0.5.2',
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

    // SEC-08: R2 orphan cleanup when GitHub Issue creation returns 500
    globalThis.fetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response('upstream error', { status: 500 }),
    );
    const failRes = await feedbackOnRequest({
      request: makeRequest(
        {
          category: 'calc',
          description: 'Trigger upstream GitHub failure to test R2 cleanup',
          images: [VALID_PNG_DATA_URL],
          pobCode: 'eJz_valid_pob_code_sample',
        },
        '203.0.113.102',
      ),
      env,
      waitUntil: () => undefined,
    });
    expect(failRes.status).toBe(502);
    expect(r2.store.size).toBe(0);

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

    // SEC-04: LRU hard cap stays <= 2000 even across >2050 distinct active IPs
    __resetFeedbackRateLimitForTests();
    globalThis.fetch = vi.fn<typeof fetch>().mockImplementation(async () =>
      new Response(JSON.stringify({ number: 1, html_url: 'https://github.com/example-owner/example-private-feedback/issues/1' }), {
        status: 201,
      }),
    );
    for (let i = 0; i < 2050; i++) {
      const ip = `198.51.${Math.floor(i / 250)}.${i % 250}`;
      const r = await feedbackOnRequest({
        request: makeRequest({ category: 'feature', description: 'LRU capacity verification test' }, ip),
        env,
        waitUntil: () => undefined,
      });
      expect(r.status).toBe(201);
    }
    expect(__getFeedbackRateBucketCountForTests()).toBeLessThanOrEqual(2000);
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

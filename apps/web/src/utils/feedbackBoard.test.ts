import { describe, expect, it, vi } from 'vitest';
import { fetchFeedbackBoard } from './feedbackClient';
import {
  onRequest as feedbackBoardOnRequest,
  PUBLIC_FEEDBACK_BOARD_KEY,
  sanitizePublicFeedbackBoardPayload,
} from '../../functions/api/feedback-board';
import type { R2BucketLike } from '../../functions/api/_feedbackCrypto';

function makeMockBucket(rawBody: string | null, opts?: { throwError?: boolean }): {
  bucket: R2BucketLike;
  requestedKeys: string[];
} {
  const requestedKeys: string[] = [];
  const bucket: R2BucketLike = {
    async get(key: string) {
      requestedKeys.push(key);
      if (opts?.throwError) {
        throw new Error('Simulated R2 outage');
      }
      if (rawBody === null) return null;
      return {
        body: new Response(rawBody).body!,
        httpMetadata: { contentType: 'application/json; charset=utf-8' },
      };
    },
    async put() {
      return undefined;
    },
  };
  return { bucket, requestedKeys };
}

describe('/api/feedback-board Pages Function', () => {
  it('returns sanitized board items from hardcoded R2 key with required cache and security headers', async () => {
    const { bucket, requestedKeys } = makeMockBucket(
      JSON.stringify({
        schemaVersion: 1,
        updatedAt: '2026-12-06T03:00:00Z',
        internalRepo: 'should-be-stripped',
        items: [
          {
            ticketId: 'FB-2',
            category: 'calc',
            game: 'poe2',
            status: 'fixed',
            title: {
              'zh-CN': '古灵升华与狐狸雕像全局技能品质未生效',
              'zh-TW': '古靈昇華與狐狸神像全域技能品質未生效',
              en: 'Gemling + Fox Idol global skill quality not applied',
              leakedExtra: 'strip-me',
            },
            note: {
              'zh-CN': '已统一按主技能解析链路计算并在技能页显示最终品质徽标。',
              en: 'Unified active skill quality resolution and badge display.',
              extraNoteField: 'strip-me',
            },
            fixedInVersion: 'v0.5.4',
            updatedDate: '2026-12-06',
            contact: 'private-user@example.test',
            pobCode: 'eNqSecretBuild',
            screenshotUrl: 'https://example.test/screenshots/private.png',
          },
          {
            ticketId: 'FB-5',
            category: 'import',
            game: 'both',
            status: 'in_progress',
            title: { 'zh-CN': '排查分享链接异常提示' },
            updatedDate: '2026-12-05',
          },
        ],
      }),
    );

    // Even if a caller passes suspicious query params, the handler MUST only read PUBLIC_FEEDBACK_BOARD_KEY
    const res = await feedbackBoardOnRequest({
      request: new Request('https://example.test/api/feedback-board?key=screenshots/2026-12/secret.png'),
      env: { FEEDBACK_ASSETS: bucket },
    });

    expect(requestedKeys).toEqual([PUBLIC_FEEDBACK_BOARD_KEY]);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=60, stale-while-revalidate=300');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(res.headers.get('Content-Security-Policy')).toBe("default-src 'none'; sandbox");

    const json = (await res.json()) as Record<string, unknown>;
    expect(Object.keys(json).sort()).toEqual(['items', 'ok', 'schemaVersion', 'updatedAt']);
    expect(json).toEqual({
      ok: true,
      schemaVersion: 1,
      updatedAt: '2026-12-06T03:00:00Z',
      items: [
        {
          ticketId: 'FB-2',
          category: 'calc',
          game: 'poe2',
          status: 'fixed',
          title: {
            'zh-CN': '古灵升华与狐狸雕像全局技能品质未生效',
            'zh-TW': '古靈昇華與狐狸神像全域技能品質未生效',
            en: 'Gemling + Fox Idol global skill quality not applied',
          },
          note: {
            'zh-CN': '已统一按主技能解析链路计算并在技能页显示最终品质徽标。',
            en: 'Unified active skill quality resolution and badge display.',
          },
          fixedInVersion: 'v0.5.4',
          updatedDate: '2026-12-06',
        },
        {
          ticketId: 'FB-5',
          category: 'import',
          game: 'both',
          status: 'in_progress',
          title: { 'zh-CN': '排查分享链接异常提示' },
          updatedDate: '2026-12-05',
        },
      ],
    });
  });

  it('supports HEAD and OPTIONS, and rejects non-read methods with 405', async () => {
    const { bucket } = makeMockBucket(
      JSON.stringify({ schemaVersion: 1, updatedAt: '2026-12-06', items: [] }),
    );

    const headRes = await feedbackBoardOnRequest({
      request: new Request('https://example.test/api/feedback-board', { method: 'HEAD' }),
      env: { FEEDBACK_ASSETS: bucket },
    });
    expect(headRes.status).toBe(200);
    expect(await headRes.text()).toBe('');
    expect(headRes.headers.get('Cache-Control')).toBe('public, max-age=60, stale-while-revalidate=300');

    const optRes = await feedbackBoardOnRequest({
      request: new Request('https://example.test/api/feedback-board', { method: 'OPTIONS' }),
      env: { FEEDBACK_ASSETS: bucket },
    });
    expect(optRes.status).toBe(204);
    expect(optRes.headers.get('Allow')).toBe('GET, HEAD, OPTIONS');

    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      const res = await feedbackBoardOnRequest({
        request: new Request('https://example.test/api/feedback-board', { method }),
        env: { FEEDBACK_ASSETS: bucket },
      });
      expect(res.status).toBe(405);
      expect(res.headers.get('Allow')).toBe('GET, HEAD, OPTIONS');
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      expect(await res.json()).toEqual({ ok: false, code: 'method_not_allowed' });
    }
  });

  it('gracefully degrades to empty schemaVersion 1 payload when R2 is unbound or object is missing', async () => {
    const unboundRes = await feedbackBoardOnRequest({
      request: new Request('https://example.test/api/feedback-board'),
      env: {},
    });
    expect(unboundRes.status).toBe(200);
    expect(await unboundRes.json()).toEqual({
      ok: true,
      schemaVersion: 1,
      updatedAt: '',
      items: [],
    });

    const { bucket } = makeMockBucket(null);
    const missingRes = await feedbackBoardOnRequest({
      request: new Request('https://example.test/api/feedback-board'),
      env: { FEEDBACK_ASSETS: bucket },
    });
    expect(missingRes.status).toBe(200);
    expect(await missingRes.json()).toEqual({
      ok: true,
      schemaVersion: 1,
      updatedAt: '',
      items: [],
    });
  });

  it('gracefully degrades with no-store on invalid JSON, wrong schemaVersion, or R2 read failure', async () => {
    const { bucket: badJsonBucket } = makeMockBucket('{broken-json');
    const badJsonRes = await feedbackBoardOnRequest({
      request: new Request('https://example.test/api/feedback-board'),
      env: { FEEDBACK_ASSETS: badJsonBucket },
    });
    expect(badJsonRes.status).toBe(200);
    expect(badJsonRes.headers.get('Cache-Control')).toBe('no-store');
    expect(await badJsonRes.json()).toEqual({
      ok: true,
      schemaVersion: 1,
      updatedAt: '',
      items: [],
    });

    const { bucket: wrongSchemaBucket } = makeMockBucket(
      JSON.stringify({ schemaVersion: 2, updatedAt: '2026-12-06', items: [] }),
    );
    const wrongSchemaRes = await feedbackBoardOnRequest({
      request: new Request('https://example.test/api/feedback-board'),
      env: { FEEDBACK_ASSETS: wrongSchemaBucket },
    });
    expect(wrongSchemaRes.status).toBe(200);
    expect(wrongSchemaRes.headers.get('Cache-Control')).toBe('no-store');
    expect(await wrongSchemaRes.json()).toEqual({
      ok: true,
      schemaVersion: 1,
      updatedAt: '',
      items: [],
    });

    const { bucket: failingBucket } = makeMockBucket(null, { throwError: true });
    const failingRes = await feedbackBoardOnRequest({
      request: new Request('https://example.test/api/feedback-board'),
      env: { FEEDBACK_ASSETS: failingBucket },
    });
    expect(failingRes.status).toBe(200);
    expect(failingRes.headers.get('Cache-Control')).toBe('no-store');
    expect(await failingRes.json()).toEqual({
      ok: true,
      schemaVersion: 1,
      updatedAt: '',
      items: [],
    });
  });

  it('enforces 100-item cap, enum/date validation, deduplication, length caps, and redacts accidental secrets', () => {
    const rawItems: Array<Record<string, unknown>> = [
      // Invalid enum -> dropped
      {
        ticketId: 'FB-BAD1',
        category: 'unknown',
        game: 'poe1',
        status: 'fixed',
        title: { 'zh-CN': '无效分类' },
        updatedDate: '2026-12-06',
      },
      // Timestamp instead of date-only -> dropped
      {
        ticketId: 'FB-BAD2',
        category: 'calc',
        game: 'poe1',
        status: 'fixed',
        title: { 'zh-CN': '精确到秒的时间戳' },
        updatedDate: '2026-12-06T12:00:00Z',
      },
      // Invalid ticketId -> dropped
      {
        ticketId: '../secret',
        category: 'calc',
        game: 'poe1',
        status: 'fixed',
        title: { 'zh-CN': '非法单号' },
        updatedDate: '2026-12-06',
      },
      // Valid item with accidental secret + invalid version + duplicate next
      {
        ticketId: 'FB-1a',
        category: 'calc',
        game: 'poe1',
        status: 'received',
        title: { 'zh-CN': '修复包含 POESESSID=abc123456 的异常 ' + '字'.repeat(200) },
        note: { 'zh-CN': '排查说明 ' + '注'.repeat(500) },
        fixedInVersion: 'javascript:alert(1)',
        updatedDate: '2026-12-06',
      },
      // Same ticketId with different casing -> deduplicated
      {
        ticketId: 'FB-1A',
        category: 'calc',
        game: 'poe1',
        status: 'fixed',
        title: { 'zh-CN': '重复单号应跳过' },
        updatedDate: '2026-12-06',
      },
      // Lowercase prefix -> dropped by strict ticketId regex
      {
        ticketId: 'fb-999',
        category: 'calc',
        game: 'poe1',
        status: 'fixed',
        title: { 'zh-CN': '小写前缀应丢弃' },
        updatedDate: '2026-12-06',
      },
    ];

    for (let i = 2; i <= 130; i += 1) {
      rawItems.push({
        ticketId: `FB-${i}`,
        category: 'feature',
        game: 'both',
        status: 'needs_info',
        title: { 'zh-CN': `条目 ${i}` },
        updatedDate: '2026-12-06',
      });
    }

    const result = sanitizePublicFeedbackBoardPayload({
      schemaVersion: 1,
      updatedAt: '2026-12-06T03:00:00Z',
      items: rawItems,
    });

    expect(result.valid).toBe(true);
    expect(result.payload.items).toHaveLength(100);
    const first = result.payload.items[0]!;
    expect(first.ticketId).toBe('FB-1a');
    expect(first.title['zh-CN']).not.toContain('abc123456');
    expect(first.title['zh-CN'].length).toBeLessThanOrEqual(160);
    expect(first.note?.['zh-CN'].length).toBeLessThanOrEqual(400);
    expect(first.fixedInVersion).toBeUndefined();
    // Duplicate FB-1A and invalid fb-999 were skipped, so item[1] is FB-2
    expect(result.payload.items[1]?.ticketId).toBe('FB-2');
    expect(vi.isMockFunction(sanitizePublicFeedbackBoardPayload)).toBe(false);
  });

  it('gracefully degrades with no-store when R2 board payload exceeds 512 KiB limit', async () => {
    const oversized = JSON.stringify({
      schemaVersion: 1,
      updatedAt: '2026-12-06T03:00:00Z',
      items: [{ ticketId: 'FB-1', padding: 'x'.repeat(600 * 1024) }],
    });
    const { bucket } = makeMockBucket(oversized);
    const res = await feedbackBoardOnRequest({
      request: new Request('https://example.test/api/feedback-board'),
      env: { FEEDBACK_ASSETS: bucket },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.json()).toEqual({
      ok: true,
      schemaVersion: 1,
      updatedAt: '',
      items: [],
    });
  });

  it('degrades in finite time when fetch or response.json() hangs or is aborted via AbortSignal', async () => {
    // 1. Never-resolving fetch() times out cleanly and triggers internal AbortController signal
    let capturedSignal: AbortSignal | undefined;
    const hangingFetch: typeof fetch = (_input, init) => {
      capturedSignal = init?.signal ?? undefined;
      return new Promise<Response>(() => {});
    };
    const fetchTimedOut = await fetchFeedbackBoard(hangingFetch, { timeoutMs: 25 });
    expect(fetchTimedOut.ok).toBe(false);
    expect(fetchTimedOut.payload.items).toEqual([]);
    expect(capturedSignal?.aborted).toBe(true);

    // 2. Never-resolving response.json() body stream also degrades cleanly within timeoutMs
    const hangingBodyFetch: typeof fetch = async () =>
      ({
        ok: true,
        json: () => new Promise<unknown>(() => {}),
      }) as unknown as Response;
    const bodyTimedOut = await fetchFeedbackBoard(hangingBodyFetch, { timeoutMs: 25 });
    expect(bodyTimedOut.ok).toBe(false);
    expect(bodyTimedOut.payload.items).toEqual([]);

    // 3. External AbortSignal cancels in-flight fetch immediately (e.g. modal close / tab switch)
    const external = new AbortController();
    let abortedForwardSignal: AbortSignal | undefined;
    const slowFetch: typeof fetch = (_input, init) => {
      abortedForwardSignal = init?.signal ?? undefined;
      return new Promise<Response>(() => {});
    };
    const pending = fetchFeedbackBoard(slowFetch, { signal: external.signal, timeoutMs: 5_000 });
    external.abort();
    const cancelled = await pending;
    expect(cancelled.ok).toBe(false);
    expect(cancelled.payload.items).toEqual([]);
    expect(abortedForwardSignal?.aborted).toBe(true);
  });
});

import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { getSlotLabel } from '@webpob/i18n';
import {
  CHUNK_RELOAD_STORAGE_KEY,
  formatCompactCrashSummary,
  installVitePreloadErrorHandler,
  isChunkLoadError,
  retryDynamicImport,
  triggerSingleReloadForStaleAssets,
} from './lazyWithRetry';
import { ErrorBoundary } from '../components/ErrorBoundary';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe('Tab black-screen resilience: lazyWithRetry, vite:preloadError, ErrorBoundary, getSlotLabel & headers', () => {
  it('retries transient dynamic import failures with backoff and succeeds on later attempt', async () => {
    let calls = 0;
    const delays: number[] = [];
    const result = await retryDynamicImport(
      async () => {
        calls++;
        if (calls < 3) throw new TypeError('Failed to fetch dynamically imported module');
        return { default: () => null };
      },
      {
        retries: 2,
        baseDelayMs: 250,
        sleep: async (ms) => {
          delays.push(ms);
        },
        onExhaustedChunkError: () => false,
      },
    );

    expect(calls).toBe(3);
    expect(delays).toEqual([250, 500]);
    expect(result.default).toBeTypeOf('function');
  });

  it('guards stale-chunk auto-reload with sessionStorage cooldown to prevent reload loops', async () => {
    const storage = createMemoryStorage();
    const reload = vi.fn();

    expect(triggerSingleReloadForStaleAssets({ now: 100_000, cooldownMs: 30_000, storage, reload })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(storage.getItem(CHUNK_RELOAD_STORAGE_KEY)).toBe('100000');

    // Second failure within 30s cooldown must NOT trigger another reload
    expect(triggerSingleReloadForStaleAssets({ now: 110_000, cooldownMs: 30_000, storage, reload })).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);

    // After cooldown expires, a fresh reload is permitted
    expect(triggerSingleReloadForStaleAssets({ now: 135_000, cooldownMs: 30_000, storage, reload })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('invokes chunk reload hook only for chunk errors and rethrows non-chunk errors immediately after retries', async () => {
    expect(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: https://example.test/assets/ItemsTab.js'))).toBe(true);
    expect(isChunkLoadError(new SyntaxError("Unexpected token '<'"))).toBe(true);
    expect(isChunkLoadError(new Error('Normal rendering bug'))).toBe(false);

    const onChunk = vi.fn(() => false);
    await expect(
      retryDynamicImport(
        async () => {
          throw new Error('Normal rendering bug');
        },
        { retries: 1, sleep: async () => {}, onExhaustedChunkError: onChunk },
      ),
    ).rejects.toThrow('Normal rendering bug');
    expect(onChunk).not.toHaveBeenCalled();

    await expect(
      retryDynamicImport(
        async () => {
          throw new TypeError('Importing a module script failed.');
        },
        { retries: 1, sleep: async () => {}, onExhaustedChunkError: onChunk },
      ),
    ).rejects.toThrow('Importing a module script failed.');
    expect(onChunk).toHaveBeenCalledTimes(1);
  });

  it('handles vite:preloadError by preventing default and triggering a single guarded reload', () => {
    const listeners = new Map<string, EventListener>();
    const fakeTarget = {
      addEventListener: (type: string, cb: EventListener) => listeners.set(type, cb),
      removeEventListener: (type: string) => listeners.delete(type),
    };
    const storage = createMemoryStorage();
    const reload = vi.fn();

    const cleanup = installVitePreloadErrorHandler(fakeTarget, { now: 50_000, cooldownMs: 30_000, storage, reload });
    const handler = listeners.get('vite:preloadError');
    expect(handler).toBeDefined();

    const ev1 = { preventDefault: vi.fn() } as unknown as Event;
    handler!(ev1);
    expect(ev1.preventDefault).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);

    const ev2 = { preventDefault: vi.fn() } as unknown as Event;
    handler!(ev2);
    expect(ev2.preventDefault).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(1);

    cleanup();
    expect(listeners.size).toBe(0);
  });

  it('formats a privacy-safe crash summary strictly within 300 characters', () => {
    const summary = formatCompactCrashSummary({
      error: new TypeError(
        `Failed to fetch dynamically imported module: https://example.test/assets/ItemsTab-abc.js at /tmp/example ${'x'.repeat(400)}`,
      ),
      scope: 'panel',
      tab: 'items',
      game: 'poe1',
      version: '0.3.7',
      gitSha: '1c2b101',
      userAgent: 'Mozilla/5.0 AppleWebKit/537.36 Chrome/126.0.0.0 QQBrowser/13.2.0',
    });

    expect(summary.length).toBeLessThanOrEqual(300);
    expect(summary).toContain('WebPoB v0.3.7(1c2b101)');
    expect(summary).toContain('tab=items');
    expect(summary).toContain('QQBrowser/13.2.0');
    expect(summary).not.toContain('https://example.test');
    expect(summary).toContain('<url>');
  });

  it.each([
    ['zh-CN', '重试加载当前面板', '强制刷新获取最新版本', '重置为默认示例 BD', '复制精简报错摘要'],
    ['zh-TW', '重試載入目前面板', '強制重新整理取得最新版本', '重設為預設範例 BD', '複製精簡報錯摘要'],
    ['en', 'Retry panel', 'Hard refresh latest version', 'Reset to sample build', 'Copy crash summary'],
  ] as const)('renders trilingual ErrorBoundary self-rescue controls in %s without leaking raw keys', (locale, retryLabel, refreshLabel, resetLabel, copyLabel) => {
    // Render ErrorBoundary with simulated caught state via subclass so SSR produces exact fallback markup
    class PreFailedBoundary extends ErrorBoundary {
      constructor(props: ConstructorParameters<typeof ErrorBoundary>[0]) {
        super(props);
        this.state = {
          error: new TypeError('Failed to fetch dynamically imported module'),
          retryEpoch: 0,
          copied: false,
        };
      }
    }

    const html = renderToStaticMarkup(
      createElement(PreFailedBoundary, {
        scope: 'panel',
        locale,
        activeTab: 'items',
        game: 'poe1',
        children: createElement('div', null, 'ok'),
      }),
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain('data-testid="error-boundary-panel"');
    expect(html).toContain(retryLabel);
    expect(html).toContain(refreshLabel);
    expect(html).toContain(resetLabel);
    expect(html).toContain(copyLabel);
    expect(html).not.toMatch(/\bundefined\b|\bNaN\b/);
  });

  it('auto-resets ErrorBoundary state when resetKeys change (e.g. tab or build switch)', () => {
    const boundary = new ErrorBoundary({
      scope: 'panel',
      locale: 'zh-CN',
      resetKeys: ['items', 'build-1'],
      children: null,
    });
    const setStateSpy = vi.fn();
    boundary.setState = setStateSpy;
    boundary.state = { error: new Error('boom'), retryEpoch: 0, copied: false };

    // Same keys -> no reset
    boundary.componentDidUpdate({
      scope: 'panel',
      locale: 'zh-CN',
      resetKeys: ['items', 'build-1'],
      children: null,
    });
    expect(setStateSpy).not.toHaveBeenCalled();

    // Tab switched -> resets error automatically
    boundary.componentDidUpdate({
      scope: 'panel',
      locale: 'zh-CN',
      resetKeys: ['skills', 'build-1'],
      children: null,
    });
    expect(setStateSpy).toHaveBeenCalledWith({ error: null, copied: false });
  });

  it('guards getSlotLabel for Abyssal sockets, Jewel sockets, aliases, and arbitrary unknown slots across all 3 locales', () => {
    expect(getSlotLabel('zh-CN', 'Belt Abyssal Socket 1')).toBe('腰带 深渊插槽 1');
    expect(getSlotLabel('zh-TW', 'Belt Abyssal Socket 2')).toBe('腰帶 深淵插槽 2');
    expect(getSlotLabel('en', 'Body Armour Abyssal Socket 3')).toBe('Body Armour Abyssal Socket 3');

    expect(getSlotLabel('zh-CN', 'Gloves Jewel Socket 1')).toBe('手套 珠宝插槽 1');
    expect(getSlotLabel('zh-TW', 'Gloves Jewel Socket 2')).toBe('手套 珠寶插槽 2');
    expect(getSlotLabel('zh-CN', 'Jewel 1')).toBe('珠宝插槽 1');

    expect(getSlotLabel('zh-CN', 'Head')).toBe('柳条人 · 头部');
    expect(getSlotLabel('zh-TW', 'Body')).toBe('柳條人 · 軀幹');
    expect(getSlotLabel('zh-CN', 'Arm')).toBe('柳条人 · 上肢');
    expect(getSlotLabel('zh-CN', 'Leg')).toBe('柳条人 · 下肢');
    expect(getSlotLabel('zh-CN', 'Hands')).toBe('手套');
    expect(getSlotLabel('zh-CN', 'Feet')).toBe('鞋子');

    // Unknown and malformed inputs must NEVER throw
    expect(getSlotLabel('zh-CN', 'Future Mystery Slot 9')).toBe('Future Mystery Slot 9');
    expect(getSlotLabel('en', '')).toBe('');
    expect(getSlotLabel('zh-CN', undefined as unknown as string)).toBe('');
  });

  it('enforces no-cache HTML/manifest headers, notranslate meta, and SW v7 Cache-First / Network-First / cdnOrigin routing', async () => {
    const vm = await import('node:vm');
    const webDir = path.resolve(import.meta.dirname, '../..');
    const headers = fs.readFileSync(path.join(webDir, 'public/_headers'), 'utf8');
    expect(headers).toMatch(/^\/\r?\n\s+Cache-Control:.*no-cache.*no-store/m);
    expect(headers).toMatch(/^\/index\.html\r?\n\s+Cache-Control:.*no-cache.*no-store/m);
    expect(headers).toMatch(
      /^\/data\/manifest\.json\r?\n\s+!\s*Cache-Control\r?\n\s+Cache-Control:.*no-cache.*must-revalidate/m,
    );

    const html = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');
    expect(html).toContain('translate="no"');
    expect(html).toContain('<meta name="google" content="notranslate"');

    const sw = fs.readFileSync(path.join(webDir, 'public/sw.js'), 'utf8');
    expect(sw).toContain('webpob-offline-v8');
    expect(sw).toMatch(/text\\\/html/i);

    // Execute sw.js inside an isolated Service Worker VM with dynamic ?cdnOrigin=https%3A%2F%2Fcdn.example.test
    const stores = new Map<string, Map<string, Response>>();
    const openCache = async (name: string) => {
      if (!stores.has(name)) stores.set(name, new Map());
      const map = stores.get(name)!;
      return {
        match: async (req: Request | string) => {
          const key = typeof req === 'string' ? req : req.url;
          return map.get(key)?.clone();
        },
        put: async (req: Request | string, res: Response) => {
          const key = typeof req === 'string' ? req : req.url;
          map.set(key, res.clone());
        },
        keys: async () => [...map.keys()].map((u) => new Request(u)),
        delete: async (req: Request | string) => {
          const key = typeof req === 'string' ? req : req.url;
          return map.delete(key);
        },
      };
    };

    const listeners: Record<string, Array<(ev: unknown) => void>> = {};
    const fetchCalls: Array<{ url: string; cache?: string }> = [];
    let nextResponseOpaque = false;
    const mockFetch = async (input: Request | string, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.url;
      fetchCalls.push({ url, cache: init?.cache });
      const res = new Response(JSON.stringify({ url, seq: fetchCalls.length }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
      if (nextResponseOpaque) {
        nextResponseOpaque = false;
        const makeOpaque = (): Response => {
          const r = new Response(null, { status: 200 });
          Object.defineProperty(r, 'type', { value: 'opaque' });
          Object.defineProperty(r, 'clone', { value: makeOpaque });
          return r;
        };
        return makeOpaque();
      }
      return res;
    };

    const sandbox = {
      AbortController, setTimeout, clearTimeout,
      URL,
      Request,
      Response,
      Headers,
      Promise,
      Map,
      Set,
      fetch: mockFetch,
      caches: {
        open: openCache,
        keys: async () => [...stores.keys()],
        delete: async (k: string) => stores.delete(k),
        match: async (req: Request | string) => {
          for (const m of stores.values()) {
            const key = typeof req === 'string' ? req : req.url;
            const hit = m.get(key);
            if (hit) return hit.clone();
          }
          return undefined;
        },
      },
      self: {
        location: {
          origin: 'https://example.test',
          href: 'https://example.test/sw.js?cdnOrigin=https%3A%2F%2Fcdn.example.test',
        },
        skipWaiting: () => {},
        clients: { claim: () => {} },
        addEventListener: (type: string, fn: (ev: unknown) => void) => {
          (listeners[type] ??= []).push(fn);
        },
      },
    };
    vm.runInNewContext(sw, sandbox);

    const dispatchFetchOptional = (url: string): Promise<Response> | null => {
      let responded: Promise<Response> | null = null;
      const req = new Request(url, { method: 'GET' });
      for (const fn of listeners.fetch ?? []) {
        fn({
          request: req,
          respondWith: (p: Promise<Response>) => {
            responded = p;
          },
        });
      }
      return responded;
    };

    const dispatchFetch = async (url: string): Promise<Response> => {
      const responded = dispatchFetchOptional(url);
      if (!responded) throw new Error(`SW did not respond to ${url}`);
      return responded;
    };

    // 1. /data/manifest.json stays Network-First (cache: 'no-cache') on same-origin
    await dispatchFetch('https://example.test/data/manifest.json');
    await dispatchFetch('https://example.test/data/manifest.json');
    expect(fetchCalls.filter((c) => c.url.endsWith('/data/manifest.json'))).toHaveLength(2);
    expect(fetchCalls[0]?.cache).toBe('no-cache');

    // 2. Versioned same-origin /data/*?v=<hash> uses Cache-First + coalesces concurrent calls
    const beforeVersioned = fetchCalls.length;
    const [r1, r2] = await Promise.all([
      dispatchFetch('https://example.test/data/poe1-tree-3_30.json?v=1111111111'),
      dispatchFetch('https://example.test/data/poe1-tree-3_30.json?v=1111111111'),
    ]);
    expect((await r1.json()).url).toContain('?v=1111111111');
    expect((await r2.json()).url).toContain('?v=1111111111');
    expect(fetchCalls.length - beforeVersioned).toBe(1);

    await new Promise((r) => setTimeout(r, 10));
    const r3 = await dispatchFetch('https://example.test/data/poe1-tree-3_30.json?v=1111111111');
    expect((await r3.json()).url).toContain('?v=1111111111');
    expect(fetchCalls.length - beforeVersioned).toBe(1);

    // 3. Updating ?v=2222222222 fetches new version AND evicts stale ?v=1111111111 entry
    await dispatchFetch('https://example.test/data/poe1-tree-3_30.json?v=2222222222');
    await new Promise((r) => setTimeout(r, 15));
    const v8Map = stores.get('webpob-offline-v8')!;
    expect(v8Map.has('https://example.test/data/poe1-tree-3_30.json?v=2222222222')).toBe(true);
    expect(v8Map.has('https://example.test/data/poe1-tree-3_30.json?v=1111111111')).toBe(false);

    // 4. Allowed CDN origin: ONLY versioned /data/*?v=<hash> is intercepted Cache-First;
    //    manifest.json, unversioned /data/*, and unknown origins are NOT intercepted;
    //    opaque responses are NEVER cached.
    expect(dispatchFetchOptional('https://cdn.example.test/data/manifest.json')).toBeNull();
    expect(dispatchFetchOptional('https://cdn.example.test/data/poe1-gems.json')).toBeNull();
    expect(
      dispatchFetchOptional('https://untrusted.example.test/data/poe1-gems.json?v=1111111111'),
    ).toBeNull();

    // Opaque CDN response is NOT cached
    nextResponseOpaque = true;
    await dispatchFetch('https://cdn.example.test/data/poe1-gems.json?v=aaaa111111');
    await new Promise((r) => setTimeout(r, 10));
    expect(v8Map.has('https://cdn.example.test/data/poe1-gems.json?v=aaaa111111')).toBe(false);

    // Valid CORS CDN response IS cached (2nd hit = 0 network fetches) & stale ?v= evicted
    const beforeCdn = fetchCalls.length;
    await dispatchFetch('https://cdn.example.test/data/poe1-gems.json?v=aaaa111111');
    await new Promise((r) => setTimeout(r, 10));
    await dispatchFetch('https://cdn.example.test/data/poe1-gems.json?v=aaaa111111');
    expect(fetchCalls.length - beforeCdn).toBe(1);
    expect(v8Map.has('https://cdn.example.test/data/poe1-gems.json?v=aaaa111111')).toBe(true);

    await dispatchFetch('https://cdn.example.test/data/poe1-gems.json?v=bbbb222222');
    await new Promise((r) => setTimeout(r, 15));
    expect(v8Map.has('https://cdn.example.test/data/poe1-gems.json?v=bbbb222222')).toBe(true);
    expect(v8Map.has('https://cdn.example.test/data/poe1-gems.json?v=aaaa111111')).toBe(false);
  });

  it('aborts stalled response bodies inside SW dedupedFetch and evicts inflight entries for retry', async () => {
    const vm = await import('node:vm');
    const webDir = path.resolve(import.meta.dirname, '../..');
    const sw = fs.readFileSync(path.join(webDir, 'public/sw.js'), 'utf8');

    const stores = new Map<string, Map<string, Response>>();
    const openCache = async (name: string) => {
      if (!stores.has(name)) stores.set(name, new Map());
      const map = stores.get(name)!;
      return {
        match: async (req: Request | string) => map.get(typeof req === 'string' ? req : req.url)?.clone(),
        put: async (req: Request | string, res: Response) => {
          map.set(typeof req === 'string' ? req : req.url, res.clone());
        },
        keys: async () => [...map.keys()].map((u) => new Request(u)),
        delete: async (req: Request | string) => map.delete(typeof req === 'string' ? req : req.url),
      };
    };

    const listeners: Record<string, Array<(ev: unknown) => void>> = {};
    const recordedTimeouts: number[] = [];
    let attempt = 0;
    let streamCancelled = false;
    let firstSignalAborted = false;

    const mockFetch = async (_input: Request | string, init?: RequestInit) => {
      attempt += 1;
      if (attempt === 1) {
        init?.signal?.addEventListener('abort', () => {
          firstSignalAborted = true;
        });
        const stalledBody = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array([1, 2, 3]));
            // Never close: simulate stalled TCP body after 200 OK headers
          },
          cancel() {
            streamCancelled = true;
          },
        });
        return new Response(stalledBody, {
          status: 200,
          headers: { 'content-type': 'application/octet-stream' },
        });
      }
      return new Response(JSON.stringify({ ok: true, attempt }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const fastSetTimeout = (fn: () => void, ms?: number) => {
      recordedTimeouts.push(ms ?? 0);
      return setTimeout(fn, ms && ms >= 1000 ? 25 : ms);
    };

    const sandbox = {
      AbortController,
      setTimeout: fastSetTimeout,
      clearTimeout,
      URL,
      Request,
      Response,
      Headers,
      Promise,
      Map,
      Set,
      fetch: mockFetch,
      caches: {
        open: openCache,
        keys: async () => [...stores.keys()],
        delete: async (k: string) => stores.delete(k),
        match: async () => undefined,
      },
      self: {
        location: { origin: 'https://example.test', href: 'https://example.test/sw.js' },
        skipWaiting: () => {},
        clients: { claim: () => {} },
        addEventListener: (type: string, fn: (ev: unknown) => void) => {
          (listeners[type] ??= []).push(fn);
        },
      },
    };
    vm.runInNewContext(sw, sandbox);

    const dispatchFetch = (url: string): Promise<Response> => {
      let responded: Promise<Response> | null = null;
      const req = new Request(url, { method: 'GET' });
      for (const fn of listeners.fetch ?? []) {
        fn({
          request: req,
          respondWith: (p: Promise<Response>) => {
            responded = p;
          },
        });
      }
      if (!responded) throw new Error(`SW did not respond to ${url}`);
      return responded;
    };

    const targetUrl = 'https://example.test/data/timeless/poe1-glorious.bin?v=deadbeef';
    const [first, second] = await Promise.allSettled([
      dispatchFetch(targetUrl),
      dispatchFetch(targetUrl),
    ]);
    expect(recordedTimeouts.some((ms) => ms >= 20_000)).toBe(true);
    expect(first.status).toBe('rejected');
    expect(second.status).toBe('rejected');
    expect((first as PromiseRejectedResult).reason?.name).toBe('AbortError');
    expect(firstSignalAborted).toBe(true);
    expect(streamCancelled).toBe(true);
    expect(attempt).toBe(1);

    // Next request must NOT inherit the timed-out promise — it retries and succeeds.
    const retryRes = await dispatchFetch(targetUrl);
    expect(attempt).toBe(2);
    expect(await retryRes.json()).toEqual({ ok: true, attempt: 2 });

    // Regression: when the underlying stream errors with AbortError on signal abort,
    // reader.cancel() and late res.body.cancel() must NOT produce unhandled rejections.
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      attempt = 0;
      const errMockFetch = async (_input: Request | string, init?: RequestInit) => {
        attempt += 1;
        if (attempt === 1) {
          const erroringBody = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new Uint8Array([4, 5, 6]));
              init?.signal?.addEventListener('abort', () => {
                const err = new Error('Fetch body aborted');
                err.name = 'AbortError';
                controller.error(err);
              }, { once: true });
            },
          });
          return new Response(erroringBody, {
            status: 200,
            headers: { 'content-type': 'application/octet-stream' },
          });
        }
        // Attempt 2: headers arrive AFTER timeout already fired, with a rejecting body.cancel()
        await new Promise((r) => setTimeout(r, 40));
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          type: 'basic',
          headers: new Headers({ 'content-type': 'application/octet-stream' }),
          body: {
            cancel: () => Promise.reject(new Error('late cancel failed')),
          },
        } as unknown as Response;
      };
      const errListeners: Record<string, Array<(ev: unknown) => void>> = {};
      const errSandbox = {
        AbortController,
        setTimeout: fastSetTimeout,
        clearTimeout,
        URL,
        Request,
        Response,
        Headers,
        Promise,
        Map,
        Set,
        fetch: errMockFetch,
        caches: {
          open: openCache,
          keys: async () => [...stores.keys()],
          delete: async (k: string) => stores.delete(k),
          match: async () => undefined,
        },
        self: {
          location: { origin: 'https://example.test', href: 'https://example.test/sw.js' },
          skipWaiting: () => {},
          clients: { claim: () => {} },
          addEventListener: (type: string, fn: (ev: unknown) => void) => {
            (errListeners[type] ??= []).push(fn);
          },
        },
      };
      vm.runInNewContext(sw, errSandbox);
      const dispatchErrFetch = (url: string): Promise<Response> => {
        let responded: Promise<Response> | null = null;
        const req = new Request(url, { method: 'GET' });
        for (const fn of errListeners.fetch ?? []) {
          fn({ request: req, respondWith: (p: Promise<Response>) => { responded = p; } });
        }
        if (!responded) throw new Error(`SW did not respond to ${url}`);
        return responded;
      };

      const errUrl = 'https://example.test/data/timeless/poe1-errored-abort.bin?v=cafe0001';
      await expect(dispatchErrFetch(errUrl)).rejects.toMatchObject({ name: 'AbortError' });
      const lateUrl = 'https://example.test/data/timeless/poe1-late-headers.bin?v=cafe0002';
      await expect(dispatchErrFetch(lateUrl)).rejects.toMatchObject({ name: 'AbortError' });
      // Allow late headers + cancel rejection microtasks/timers to flush
      await new Promise((r) => setTimeout(r, 60));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});

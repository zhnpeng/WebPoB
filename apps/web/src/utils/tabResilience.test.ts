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

    expect(getSlotLabel('zh-CN', 'Head')).toBe('头盔');
    expect(getSlotLabel('zh-TW', 'Body')).toBe('胸甲');
    expect(getSlotLabel('zh-CN', 'Arm')).toBe('手套');
    expect(getSlotLabel('zh-CN', 'Leg')).toBe('鞋子');

    // Unknown and malformed inputs must NEVER throw
    expect(getSlotLabel('zh-CN', 'Future Mystery Slot 9')).toBe('Future Mystery Slot 9');
    expect(getSlotLabel('en', '')).toBe('');
    expect(getSlotLabel('zh-CN', undefined as unknown as string)).toBe('');
  });

  it('enforces no-cache HTML headers, notranslate meta, and SW text/html cache guard', () => {
    const webDir = path.resolve(import.meta.dirname, '../..');
    const headers = fs.readFileSync(path.join(webDir, 'public/_headers'), 'utf8');
    expect(headers).toMatch(/^\/\r?\n\s+Cache-Control:.*no-cache.*no-store/m);
    expect(headers).toMatch(/^\/index\.html\r?\n\s+Cache-Control:.*no-cache.*no-store/m);

    const html = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');
    expect(html).toContain('translate="no"');
    expect(html).toContain('<meta name="google" content="notranslate"');

    const sw = fs.readFileSync(path.join(webDir, 'public/sw.js'), 'utf8');
    expect(sw).toContain("webpob-offline-v5");
    expect(sw).toMatch(/text\\\/html/i);
  });
});

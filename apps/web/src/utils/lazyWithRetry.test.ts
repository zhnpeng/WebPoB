import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PRESERVE_DRAFT_RELOAD_STORAGE_KEY,
  clearImportedUrlSignature,
  consumePreserveDraftAcrossReload,
} from '../storage/draftAutosave';
import { ErrorBoundary } from '../components/ErrorBoundary';
import {
  StaleAssetChunkError,
  flushRegisteredDrafts,
  forceHardRefreshApp,
  getStaleAssetDetected,
  installVitePreloadErrorHandler,
  isChunkLoadError,
  isStaleAssetChunkError,
  notifyStaleAssetDetected,
  registerDraftFlushHook,
  resetStaleAssetRecoveryForTest,
  retryDynamicImport,
  subscribeStaleAssetRecovery,
} from './lazyWithRetry';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    clear: () => {
      map.clear();
    },
    key: (index: number) => [...map.keys()][index] ?? null,
    get length() {
      return map.size;
    },
  } as Storage;
}

describe('lazyWithRetry — non-destructive stale-asset detection & recovery', () => {
  afterEach(() => {
    resetStaleAssetRecoveryForTest();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('handles vite:preloadError by preventing default, flushing drafts, marking stale detected, and NEVER reloading', () => {
    const reloadSpy = vi.fn();
    vi.stubGlobal('window', {
      location: {
        href: 'https://example.test/?lang=zh-CN',
        reload: reloadSpy,
        replace: vi.fn(),
      },
      sessionStorage: createMemoryStorage(),
      localStorage: createMemoryStorage(),
    });

    const listeners = new Map<string, EventListener>();
    const fakeTarget = {
      addEventListener: (type: string, cb: EventListener) => listeners.set(type, cb),
      removeEventListener: (type: string) => listeners.delete(type),
    };

    const callOrder: string[] = [];
    const flushHook = vi.fn(() => {
      callOrder.push('flush');
    });
    const recoveryListener = vi.fn((detected: boolean) => {
      callOrder.push(`notify:${detected}`);
    });

    const unregFlush = registerDraftFlushHook(flushHook);
    const unsubRecovery = subscribeStaleAssetRecovery(recoveryListener);
    const cleanup = installVitePreloadErrorHandler(fakeTarget);

    expect(getStaleAssetDetected()).toBe(false);
    const handler = listeners.get('vite:preloadError');
    expect(handler).toBeDefined();

    const preventDefault = vi.fn();
    handler!({ preventDefault } as unknown as Event);

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(flushHook).toHaveBeenCalledTimes(1);
    expect(getStaleAssetDetected()).toBe(true);
    expect(recoveryListener).toHaveBeenCalledWith(true);
    expect(callOrder).toEqual(['flush', 'notify:true']);
    expect(reloadSpy).not.toHaveBeenCalled();

    cleanup();
    unregFlush();
    unsubRecovery();
    expect(listeners.size).toBe(0);
  });

  it('retries transient dynamic import failures (300ms + 600ms) and resolves when retry succeeds', async () => {
    let attempts = 0;
    const delays: number[] = [];

    const result = await retryDynamicImport(
      async () => {
        attempts += 1;
        if (attempts < 3) {
          throw new TypeError('Failed to fetch dynamically imported module: https://example.test/assets/ItemsTab.js');
        }
        return { default: () => 'ok' };
      },
      {
        sleep: async (ms) => {
          delays.push(ms);
        },
      },
    );

    expect(attempts).toBe(3);
    expect(delays).toEqual([300, 600]);
    expect(result.default()).toBe('ok');
    expect(getStaleAssetDetected()).toBe(false);
  });

  it('throws StaleAssetChunkError on exhausted chunk error, flushes drafts, notifies listeners, and NEVER reloads', async () => {
    const reloadSpy = vi.fn();
    vi.stubGlobal('window', {
      location: {
        href: 'https://example.test/?lang=zh-CN',
        reload: reloadSpy,
        replace: vi.fn(),
      },
      sessionStorage: createMemoryStorage(),
      localStorage: createMemoryStorage(),
    });

    const flushHook = vi.fn();
    const recoveryListener = vi.fn();
    registerDraftFlushHook(flushHook);
    subscribeStaleAssetRecovery(recoveryListener);

    const delays: number[] = [];
    const rootCause = new TypeError('Failed to fetch dynamically imported module: https://example.test/assets/CalcsTab-old.js');

    let caught: unknown;
    try {
      await retryDynamicImport(
        async () => {
          throw rootCause;
        },
        {
          sleep: async (ms) => {
            delays.push(ms);
          },
        },
      );
    } catch (err) {
      caught = err;
    }

    expect(delays).toEqual([300, 600]);
    expect(caught).toBeInstanceOf(StaleAssetChunkError);
    expect(isStaleAssetChunkError(caught)).toBe(true);
    expect(isChunkLoadError(caught)).toBe(true);
    expect((caught as StaleAssetChunkError).causeError).toBe(rootCause);
    expect(flushHook).toHaveBeenCalledTimes(1);
    expect(getStaleAssetDetected()).toBe(true);
    expect(recoveryListener).toHaveBeenCalledWith(true);
    expect(reloadSpy).not.toHaveBeenCalled();
  });

  it('rethrows non-chunk errors directly without triggering stale-asset detection', async () => {
    const flushHook = vi.fn();
    const recoveryListener = vi.fn();
    registerDraftFlushHook(flushHook);
    subscribeStaleAssetRecovery(recoveryListener);

    await expect(
      retryDynamicImport(
        async () => {
          throw new Error('Syntax/runtime bug inside module');
        },
        { retries: 1, sleep: async () => {} },
      ),
    ).rejects.toThrow('Syntax/runtime bug inside module');

    expect(flushHook).not.toHaveBeenCalled();
    expect(recoveryListener).not.toHaveBeenCalled();
    expect(getStaleAssetDetected()).toBe(false);
  });

  it('isolates errors inside registered draft flush hooks so all remaining hooks execute', () => {
    const secondHook = vi.fn();
    registerDraftFlushHook(() => {
      throw new Error('storage quota exceeded');
    });
    registerDraftFlushHook(secondHook);

    expect(() => flushRegisteredDrafts()).not.toThrow();
    expect(secondHook).toHaveBeenCalledTimes(1);

    notifyStaleAssetDetected();
    expect(secondHook).toHaveBeenCalledTimes(2);
    expect(getStaleAssetDetected()).toBe(true);
  });

  it('forceHardRefreshApp flushes drafts, marks preserve-reload, and strips ?import= and #pob= while keeping ?lang= and ?exp=', async () => {
    const sessionStorage = createMemoryStorage();
    const localStorage = createMemoryStorage();
    const replaceSpy = vi.fn();

    vi.stubGlobal('window', {
      location: {
        href: 'https://example.test/?import=https%3A%2F%2Fpobb.in%2Fold&lang=zh-TW&exp=1#pob=STALE_HASH',
        replace: replaceSpy,
        reload: vi.fn(),
      },
      sessionStorage,
      localStorage,
    });
    vi.stubGlobal('navigator', {});

    const flushHook = vi.fn();
    registerDraftFlushHook(flushHook);

    await forceHardRefreshApp();

    expect(flushHook).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(PRESERVE_DRAFT_RELOAD_STORAGE_KEY)).not.toBeNull();
    expect(consumePreserveDraftAcrossReload()).toBe(true);
    expect(replaceSpy).toHaveBeenCalledTimes(1);

    const nextUrl = new URL(replaceSpy.mock.calls[0]![0] as string);
    expect(nextUrl.searchParams.has('import')).toBe(false);
    expect(nextUrl.searchParams.get('lang')).toBe('zh-TW');
    expect(nextUrl.searchParams.get('exp')).toBe('1');
    expect(nextUrl.searchParams.has('_refresh')).toBe(true);
    expect(nextUrl.hash).toBe('');

    clearImportedUrlSignature();
  });

  it('forceHardRefreshApp preserves immutable /assets/* and ?v= data for sibling tabs and aborts navigation if flush fails', async () => {
    const deletedUrls: string[] = [];
    const cacheEntries = [
      new Request('https://example.test/assets/ItemsTab-old.js'),
      new Request('https://example.test/data/poe2-tree-1_0.json?v=abc123'),
      new Request('https://example.test/data/manifest.json'),
    ];
    const replaceSpy = vi.fn();
    vi.stubGlobal('window', {
      location: {
        href: 'https://example.test/?lang=zh-CN#/share/stale-wegame',
        replace: replaceSpy,
        reload: vi.fn(),
      },
      sessionStorage: createMemoryStorage(),
      localStorage: createMemoryStorage(),
      caches: {
        keys: async () => ['webpob-offline-v9', 'third-party-cache'],
        open: async (name: string) => {
          if (name !== 'webpob-offline-v9') throw new Error('should not touch non-webpob cache');
          return {
            keys: async () => cacheEntries,
            delete: async (req: Request) => {
              deletedUrls.push(req.url);
              return true;
            },
          };
        },
      },
    });
    vi.stubGlobal('navigator', {});

    // 1. Failed persistence hook -> MUST NOT navigate or delete caches
    const unregFail = registerDraftFlushHook(async () => false);
    const failed = await forceHardRefreshApp();
    unregFail();
    expect(failed).toBe(false);
    expect(replaceSpy).not.toHaveBeenCalled();
    expect(deletedUrls).toEqual([]);

    // 2. Confirmed persistence hook -> deletes ONLY unversioned manifest, preserves /assets/* and ?v= data, strips #/share/
    const unregOk = registerDraftFlushHook(async () => true);
    const ok = await forceHardRefreshApp();
    unregOk();
    expect(ok).toBe(true);
    expect(deletedUrls).toEqual(['https://example.test/data/manifest.json']);
    expect(replaceSpy).toHaveBeenCalledTimes(1);
    const nextUrl = new URL(replaceSpy.mock.calls[0]![0] as string);
    expect(nextUrl.hash).toBe('');
  });

  it.each([
    ['zh-CN', '检测到 WebPoB 新版本', '安全刷新更新', '返回继续编辑'],
    ['zh-TW', '偵測到 WebPoB 新版本', '安全重新整理更新', '返回繼續編輯'],
    ['en', 'WebPoB Update Available', 'Safe Refresh &amp; Update', 'Dismiss'],
  ] as const)(
    'renders calm trilingual ErrorBoundary update card in %s for StaleAssetChunkError without reset-build button',
    (locale, expectedTitle, expectedPrimaryBtn, expectedSecondaryBtn) => {
      class PreFailedBoundary extends ErrorBoundary {
        constructor(props: ConstructorParameters<typeof ErrorBoundary>[0]) {
          super(props);
          this.state = {
            error: new StaleAssetChunkError(),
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

      expect(html).toContain('data-testid="error-boundary-stale-update"');
      expect(html).toContain(expectedTitle);
      expect(html).toContain(expectedPrimaryBtn);
      expect(html).toContain(expectedSecondaryBtn);
      expect(html).toContain('data-testid="error-boundary-safe-refresh-btn"');
      expect(html).toContain('data-testid="error-boundary-dismiss-btn"');
      expect(html).not.toContain('data-testid="error-boundary-reset-build-btn"');
      expect(html).not.toContain('data-testid="error-boundary-summary"');
    },
  );

  it('flushes drafts before ErrorBoundary handleResetBuild clears persisted state on non-chunk crashes', () => {
    const callOrder: string[] = [];
    registerDraftFlushHook(() => {
      callOrder.push('flush');
    });

    const onResetBuild = vi.fn(() => {
      callOrder.push('reset');
    });

    const boundary = new ErrorBoundary({
      scope: 'panel',
      locale: 'zh-CN',
      onResetBuild,
      children: null,
    });
    boundary.setState = vi.fn();

    // Invoke private reset handler to confirm flush runs before reset
    (boundary as unknown as { handleResetBuild: () => void }).handleResetBuild();

    expect(onResetBuild).toHaveBeenCalledTimes(1);
    expect(callOrder).toEqual(['flush', 'reset']);
  });
});

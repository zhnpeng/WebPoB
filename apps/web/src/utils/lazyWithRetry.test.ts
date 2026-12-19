import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EXPLICIT_RESET_STORAGE_KEY,
  PRESERVE_DRAFT_RELOAD_STORAGE_KEY,
  clearBeforeReplaceRescue,
  clearImportedUrlSignature,
  consumePreserveDraftAcrossReload,
  listDraftSnapshots,
} from '../storage/draftAutosave';
import { ErrorBoundary } from '../components/ErrorBoundary';
import {
  StaleAssetChunkError,
  flushRegisteredDrafts,
  forceHardRefreshApp,
  getStaleAssetDetected,
  getStaleAssetFlushState,
  installVitePreloadErrorHandler,
  isChunkLoadError,
  isStaleAssetChunkError,
  notifyStaleAssetDetected,
  registerDraftFlushHook,
  resetStaleAssetRecoveryForTest,
  retryDynamicImport,
  subscribeStaleAssetFlushState,
  subscribeStaleAssetRecovery,
  type StaleAssetFlushState,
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

    const flushHook = vi.fn(() => true);
    registerDraftFlushHook(flushHook);

    const refreshed = await forceHardRefreshApp();

    expect(refreshed).toBe(true);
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

  it('forceHardRefreshApp strictly rejects unverified flush results (no hooks or void hook) without navigating (H8)', async () => {
    const replaceSpy = vi.fn();
    vi.stubGlobal('window', {
      location: {
        href: 'https://example.test/?lang=zh-CN',
        replace: replaceSpy,
        reload: vi.fn(),
      },
      sessionStorage: createMemoryStorage(),
      localStorage: createMemoryStorage(),
    });

    // 1. No flush hooks registered -> 'unverified' -> MUST abort navigation
    expect(await forceHardRefreshApp()).toBe(false);
    expect(replaceSpy).not.toHaveBeenCalled();

    // 2. Void-returning flush hook -> 'unverified' -> MUST abort navigation
    const voidHook = vi.fn(() => undefined);
    const unreg = registerDraftFlushHook(voidHook);
    expect(await forceHardRefreshApp()).toBe(false);
    unreg();
    expect(voidHook).toHaveBeenCalledTimes(1);
    expect(replaceSpy).not.toHaveBeenCalled();
  });

  it('tracks honest stale-asset flush state transitions (idle -> flushing -> confirmed / failed) (M7)', async () => {
    expect(getStaleAssetFlushState()).toBe('idle');

    // Case 1: idle -> flushing -> confirmed
    let resolveHook!: (ok: boolean) => void;
    const unregOk = registerDraftFlushHook(
      () =>
        new Promise<boolean>((resolve) => {
          resolveHook = resolve;
        }),
    );
    const transitionsOk: StaleAssetFlushState[] = [];
    const unsubOk = subscribeStaleAssetFlushState((s) => transitionsOk.push(s));

    notifyStaleAssetDetected();
    expect(getStaleAssetFlushState()).toBe('flushing');
    expect(transitionsOk).toEqual(['flushing']);

    resolveHook(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(getStaleAssetFlushState()).toBe('confirmed');
    expect(transitionsOk).toEqual(['flushing', 'confirmed']);
    unsubOk();
    unregOk();

    // Case 2: idle -> flushing -> failed (when flush returns false or unverified)
    resetStaleAssetRecoveryForTest();
    expect(getStaleAssetFlushState()).toBe('idle');

    const transitionsFail: StaleAssetFlushState[] = [];
    const unsubFail = subscribeStaleAssetFlushState((s) => transitionsFail.push(s));
    const unregFail = registerDraftFlushHook(async () => false);

    notifyStaleAssetDetected();
    expect(getStaleAssetFlushState()).toBe('flushing');
    await new Promise((r) => setTimeout(r, 0));
    expect(getStaleAssetFlushState()).toBe('failed');
    expect(transitionsFail).toEqual(['flushing', 'failed']);
    unsubFail();
    unregFail();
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

  it('awaits async onResetBuild without racing flushRegisteredDrafts and keeps crash UI open if reset backup fails', async () => {
    const flushSpy = vi.fn();
    registerDraftFlushHook(flushSpy);

    let resolveReset!: (ok: boolean) => void;
    const onResetBuild = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          resolveReset = resolve;
        }),
    );

    const boundary = new ErrorBoundary({
      scope: 'panel',
      locale: 'zh-CN',
      onResetBuild,
      children: null,
    });
    const setStateSpy = vi.fn();
    boundary.setState = setStateSpy;

    const resetPromise = (boundary as unknown as { handleResetBuild: () => Promise<void> }).handleResetBuild();

    expect(onResetBuild).toHaveBeenCalledTimes(1);
    expect(flushSpy).not.toHaveBeenCalled();
    // Panel must NOT clear error state before async onResetBuild settles
    expect(setStateSpy).toHaveBeenCalledTimes(1);
    expect(setStateSpy).toHaveBeenCalledWith({
      busyAction: 'reset',
      saveFailedBeforeRefresh: false,
      resetFailed: false,
    });

    resolveReset(false);
    await resetPromise;

    expect(setStateSpy).toHaveBeenLastCalledWith({
      resetFailed: true,
      saveFailedBeforeRefresh: false,
      busyAction: null,
    });
  });

  it('renders saveFailedBeforeRefresh alert banner on non-stale crash view when hard refresh is cancelled (H8)', () => {
    class NonStaleSaveFailedBoundary extends ErrorBoundary {
      constructor(props: ConstructorParameters<typeof ErrorBoundary>[0]) {
        super(props);
        this.state = {
          error: new Error('Unexpected panel crash'),
          retryEpoch: 0,
          copied: false,
          saveFailedBeforeRefresh: true,
        };
      }
    }

    const html = renderToStaticMarkup(
      createElement(NonStaleSaveFailedBoundary, {
        scope: 'root',
        locale: 'en',
        children: createElement('div', null, 'ok'),
      }),
    );

    expect(html).toContain('data-testid="error-boundary-root"');
    expect(html).toContain('data-testid="error-boundary-refresh-save-failed"');
    expect(html).toContain('Refresh cancelled');
  });

  it('forceHardRefreshApp runs a final confirmation flush AFTER CacheStorage cleanup to capture edits made mid-cleanup (Finding #9)', async () => {
    let activeDraft = 'Build A';
    const flushedBuilds: string[] = [];
    const callOrder: string[] = [];

    let releaseCacheDelete!: () => void;
    let enteredCacheDelete!: () => void;
    const cacheDeleteEntered = new Promise<void>((r) => {
      enteredCacheDelete = r;
    });
    const cacheDeleteGate = new Promise<void>((r) => {
      releaseCacheDelete = r;
    });

    const replaceSpy = vi.fn(() => {
      callOrder.push(`replace:${activeDraft}`);
    });

    vi.stubGlobal('window', {
      location: {
        href: 'https://example.test/?lang=zh-CN',
        replace: replaceSpy,
        reload: vi.fn(),
      },
      sessionStorage: createMemoryStorage(),
      localStorage: createMemoryStorage(),
      caches: {
        keys: async () => ['webpob-offline-v10'],
        open: async () => ({
          keys: async () => [new Request('https://example.test/data/manifest.json')],
          delete: async () => {
            callOrder.push('cache-delete-start');
            enteredCacheDelete();
            await cacheDeleteGate;
            callOrder.push('cache-delete-done');
            return true;
          },
        }),
      },
    });
    vi.stubGlobal('navigator', {});

    let failFinalFlush = false;
    registerDraftFlushHook(async () => {
      flushedBuilds.push(activeDraft);
      callOrder.push(`flush:${activeDraft}`);
      if (failFinalFlush && flushedBuilds.length > 1) return false;
      return true;
    });

    // 1. User edits draft to Build B while CacheStorage delete is suspended -> final flush captures Build B before replace
    const pendingRefresh = forceHardRefreshApp();
    await cacheDeleteEntered;
    activeDraft = 'Build B';
    releaseCacheDelete();

    const ok = await pendingRefresh;
    expect(ok).toBe(true);
    expect(flushedBuilds).toEqual(['Build A', 'Build B']);
    expect(callOrder).toEqual([
      'flush:Build A',
      'cache-delete-start',
      'cache-delete-done',
      'flush:Build B',
      'replace:Build B',
    ]);
    expect(replaceSpy).toHaveBeenCalledTimes(1);

    // 2. If the final post-cleanup confirmation flush fails -> MUST abort without calling location.replace
    flushedBuilds.length = 0;
    replaceSpy.mockClear();
    failFinalFlush = true;
    activeDraft = 'Build C';
    vi.stubGlobal('window', {
      location: {
        href: 'https://example.test/?lang=zh-CN',
        replace: replaceSpy,
        reload: vi.fn(),
      },
      sessionStorage: createMemoryStorage(),
      localStorage: createMemoryStorage(),
      caches: {
        keys: async () => ['webpob-offline-v10'],
        open: async () => ({
          keys: async () => [new Request('https://example.test/data/manifest.json')],
          delete: async () => true,
        }),
      },
    });

    const aborted = await forceHardRefreshApp();
    expect(aborted).toBe(false);
    expect(flushedBuilds).toEqual(['Build C', 'Build C']);
    expect(replaceSpy).not.toHaveBeenCalled();
  });

  it('root ErrorBoundary handleResetBuild saves a reset-surviving rescue snapshot before deleting state & reloading, and aborts when both LS and IDB fail (Finding #2 & R2-H2)', async () => {
    const localStorage = createMemoryStorage();
    const sessionStorage = createMemoryStorage();
    const reloadSpy = vi.fn();

    vi.stubGlobal('localStorage', localStorage);
    vi.stubGlobal('sessionStorage', sessionStorage);
    vi.stubGlobal('indexedDB', undefined);
    vi.stubGlobal('window', {
      location: {
        href: 'https://example.test/?lang=zh-CN',
        reload: reloadSpy,
        replace: vi.fn(),
      },
      localStorage,
      sessionStorage,
    });

    // Put an edited non-starter build in the live store
    const { useWebPobStore } = await import('../store/useWebPobStore');
    const prevState = useWebPobStore.getState();
    const editedBuild = {
      ...prevState.build,
      id: 'draft-poe2-edited-99',
      name: 'Edited Live Draft',
      level: 94,
    };
    useWebPobStore.setState({
      build: editedBuild,
      past: [prevState.build],
    });
    localStorage.setItem('webpob_state_v1', JSON.stringify({ build: editedBuild, locale: 'zh-CN' }));

    try {
      const setStateSpy = vi.fn();
      const boundary = new ErrorBoundary({
        scope: 'root',
        locale: 'zh-CN',
        children: null,
      });
      boundary.setState = setStateSpy;

      // Case 1: localStorage works + IDB fails (undefined) -> writes reset-surviving LS rescue BEFORE deleting webpob_state_v1 & reloading
      await (
        boundary as unknown as { handleResetBuild: () => Promise<void> }
      ).handleResetBuild();

      expect(localStorage.getItem('webpob_state_v1')).toBeNull();
      expect(sessionStorage.getItem(EXPLICIT_RESET_STORAGE_KEY)).toBe('1');
      expect(reloadSpy).toHaveBeenCalledTimes(1);
      expect(setStateSpy).not.toHaveBeenCalledWith({ saveFailedBeforeRefresh: true });

      const snapsAfterReset = await listDraftSnapshots();
      expect(
        snapsAfterReset.some(
          (s) =>
            s.buildName === 'Edited Live Draft' &&
            s.level === 94 &&
            s.reason === 'before-replace' &&
            s.durable === true,
        ),
      ).toBe(true);

      // Case 2: BOTH localStorage and IDB fail -> MUST ABORT reload, keep webpob_state_v1 intact, and NOT mark explicit reset
      clearBeforeReplaceRescue();
      reloadSpy.mockClear();
      setStateSpy.mockClear();
      sessionStorage.clear();

      const removeItemSpy = vi.fn();
      const brokenLs: Storage = {
        ...createMemoryStorage(),
        getItem: (key: string) =>
          key === 'webpob_state_v1'
            ? JSON.stringify({ build: editedBuild, locale: 'zh-CN' })
            : null,
        setItem: () => {
          throw new DOMException('QuotaExceededError', 'QuotaExceededError');
        },
        removeItem: removeItemSpy,
      };
      vi.stubGlobal('localStorage', brokenLs);
      vi.stubGlobal('window', {
        location: {
          href: 'https://example.test/?lang=zh-CN',
          reload: reloadSpy,
          replace: vi.fn(),
        },
        localStorage: brokenLs,
        sessionStorage,
      });

      await (
        boundary as unknown as { handleResetBuild: () => Promise<void> }
      ).handleResetBuild();

      expect(reloadSpy).not.toHaveBeenCalled();
      expect(removeItemSpy).not.toHaveBeenCalledWith('webpob_state_v1');
      expect(sessionStorage.getItem(EXPLICIT_RESET_STORAGE_KEY)).toBeNull();
      expect(setStateSpy).toHaveBeenLastCalledWith({
        resetFailed: true,
        saveFailedBeforeRefresh: false,
        busyAction: null,
      });
    } finally {
      clearBeforeReplaceRescue();
      useWebPobStore.setState({ build: prevState.build, past: prevState.past });
    }
  });

  it('ErrorBoundary renders honest trilingual copy for flushing, confirmed, and failed states without false save promises (Finding #13)', async () => {
    const { useWebPobStore } = await import('../store/useWebPobStore');
    const prevAutosaveStatus = useWebPobStore.getState().autosaveStatus;

    try {
      // 1. Stale-asset view across locales & flush states
      const staleCases = [
        ['zh-CN', 'flushing', '正在保存当前构筑草稿', '已安全保存'],
        ['zh-CN', 'confirmed', '已安全保存在本地', '未能确认草稿已保存'],
        ['zh-CN', 'failed', '未能确认草稿已保存', '已安全保存'],
        ['zh-TW', 'flushing', '正在儲存目前構築草稿', '已安全儲存'],
        ['zh-TW', 'confirmed', '已安全儲存在本地', '未能確認草稿已儲存'],
        ['zh-TW', 'failed', '未能確認草稿已儲存', '已安全儲存'],
        ['en', 'flushing', 'Saving your current build draft', 'is safely saved locally'],
        ['en', 'confirmed', 'is safely saved locally', 'could not be confirmed saved'],
        ['en', 'failed', 'could not be confirmed saved', 'is safely saved locally'],
      ] as const;

      for (const [locale, flushState, mustInclude, mustNotInclude] of staleCases) {
        class StaleStateBoundary extends ErrorBoundary {
          constructor(props: ConstructorParameters<typeof ErrorBoundary>[0]) {
            super(props);
            this.state = {
              error: new StaleAssetChunkError(),
              retryEpoch: 0,
              copied: false,
              staleFlushState: flushState,
            };
          }
        }
        const html = renderToStaticMarkup(
          createElement(StaleStateBoundary, {
            scope: 'panel',
            locale,
            children: createElement('div', null, 'ok'),
          }),
        );
        expect(html).toContain(mustInclude);
        expect(html).not.toContain(mustNotInclude);
      }

      // 2. Non-stale crash view when autosaveStatus === 'error' MUST warn honestly in all 3 locales
      useWebPobStore.setState({ autosaveStatus: 'error' });
      const nonStaleErrorCases = [
        ['zh-CN', '未能确认构筑草稿已保存', '已自动备份在本地'],
        ['zh-TW', '未能確認流派草稿已儲存', '已自動備份在本地'],
        ['en', 'could not be confirmed saved', 'automatically backed up locally'],
      ] as const;

      for (const [locale, mustInclude, mustNotInclude] of nonStaleErrorCases) {
        class CrashErrorBoundary extends ErrorBoundary {
          constructor(props: ConstructorParameters<typeof ErrorBoundary>[0]) {
            super(props);
            this.state = {
              error: new Error('Boom'),
              retryEpoch: 0,
              copied: false,
              staleFlushState: 'idle',
            };
          }
        }
        const html = renderToStaticMarkup(
          createElement(CrashErrorBoundary, {
            scope: 'panel',
            locale,
            children: createElement('div', null, 'ok'),
          }),
        );
        expect(html).toContain(mustInclude);
        expect(html).not.toContain(mustNotInclude);
      }

      // 3. Non-stale crash view when autosaveStatus === 'idle' shows neutral copy
      useWebPobStore.setState({ autosaveStatus: 'idle' });
      class IdleCrashBoundary extends ErrorBoundary {
        constructor(props: ConstructorParameters<typeof ErrorBoundary>[0]) {
          super(props);
          this.state = {
            error: new Error('Boom'),
            retryEpoch: 0,
            copied: false,
            staleFlushState: 'idle',
          };
        }
      }
      const idleHtmlZh = renderToStaticMarkup(
        createElement(IdleCrashBoundary, {
          scope: 'panel',
          locale: 'zh-CN',
          children: createElement('div', null, 'ok'),
        }),
      );
      expect(idleHtmlZh).toContain('当前构筑尚未产生新修改');
      expect(idleHtmlZh).not.toContain('已自动备份在本地');
    } finally {
      useWebPobStore.setState({ autosaveStatus: prevAutosaveStatus });
    }
  });
});

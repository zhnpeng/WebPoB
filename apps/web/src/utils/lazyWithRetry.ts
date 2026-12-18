import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import type { Locale } from '@webpob/core';
import { uiText } from '@webpob/i18n';
import {
  clearImportedUrlSignature,
  markPreserveDraftAcrossReload,
} from '../storage/draftAutosave';

const STALE_ASSET_DEFAULT_MESSAGE =
  'A new version of WebPoB is available. Your build draft has been saved; refresh to load the update.';

export class StaleAssetChunkError extends Error {
  readonly isStaleAssetChunkError = true;
  readonly causeError?: unknown;

  constructor(message = STALE_ASSET_DEFAULT_MESSAGE, causeError?: unknown) {
    super(message);
    this.name = 'StaleAssetChunkError';
    this.causeError = causeError;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export function isStaleAssetChunkError(error: unknown): error is StaleAssetChunkError {
  return (
    error instanceof StaleAssetChunkError ||
    (typeof error === 'object' &&
      error !== null &&
      'isStaleAssetChunkError' in error &&
      (error as { isStaleAssetChunkError?: unknown }).isStaleAssetChunkError === true)
  );
}

export type DraftFlushHook = () => boolean | Promise<boolean> | void;
export type StaleAssetFlushState = 'idle' | 'flushing' | 'confirmed' | 'failed';

export function formatStaleAssetBannerMessage(
  state: StaleAssetFlushState,
  locale: Locale,
): string {
  switch (state) {
    case 'flushing':
      return uiText(
        locale,
        '检测到 WebPoB 已发布新版本，正在保存当前构筑草稿，请稍候再点击刷新…',
        'A new version of WebPoB is available. Saving your current build draft — please wait a moment before refreshing…',
        '偵測到 WebPoB 已發布新版本，正在儲存目前構築草稿，請稍候再點擊重新整理…',
      );
    case 'confirmed':
      return uiText(
        locale,
        '检测到 WebPoB 已发布新版本，当前构筑草稿已安全保存在本地，点击刷新即可加载新版本（不会丢失进度）。',
        'A new version of WebPoB is available. Your current build draft is safely saved locally — click refresh to load the update without losing progress.',
        '偵測到 WebPoB 已發布新版本，目前構築草稿已安全儲存在本地，點擊重新整理即可載入新版本（不會遺失進度）。',
      );
    case 'failed':
      return uiText(
        locale,
        '检测到 WebPoB 已发布新版本，但浏览器本地存储受限，未能确认草稿已保存；请先导出 PoB 分享码备份，再手动刷新。',
        'A new version of WebPoB is available, but browser storage is restricted and your draft could not be confirmed saved. Please export your PoB code first, then refresh manually.',
        '偵測到 WebPoB 已發布新版本，但瀏覽器本地儲存受限，未能確認草稿已儲存；請先匯出 PoB 分享碼備份，再手動重新整理。',
      );
    case 'idle':
    default:
      return uiText(
        locale,
        '检测到 WebPoB 已发布新版本，点击下方按钮将先保存当前草稿再安全刷新加载新版本。',
        'A new version of WebPoB is available. Click below to save your current draft and safely refresh to load the update.',
        '偵測到 WebPoB 已發布新版本，點擊下方按鈕將先儲存目前草稿再安全重新整理載入新版本。',
      );
  }
}

const draftFlushHooks = new Set<DraftFlushHook>();
const staleAssetListeners = new Set<(detected: boolean) => void>();
const staleAssetFlushListeners = new Set<(state: StaleAssetFlushState) => void>();
let staleAssetDetected = false;
let staleAssetFlushState: StaleAssetFlushState = 'idle';
let staleAssetFlushToken = 0;

function setStaleAssetFlushState(next: StaleAssetFlushState): void {
  staleAssetFlushState = next;
  for (const listener of [...staleAssetFlushListeners]) {
    try {
      listener(next);
    } catch {
      // ignore listener errors
    }
  }
}

/**
 * Registers a draft flush callback invoked whenever a stale asset is detected
 * or before any user-initiated safe/hard refresh.
 * May return `boolean | Promise<boolean>` to confirm whether durable persistence succeeded.
 */
export function registerDraftFlushHook(hook: DraftFlushHook): () => void {
  draftFlushHooks.add(hook);
  return () => {
    draftFlushHooks.delete(hook);
  };
}

/**
 * Synchronously invokes all registered draft flush hooks inside try/catch guards.
 */
export function flushRegisteredDrafts(): void {
  for (const hook of [...draftFlushHooks]) {
    try {
      const result = hook();
      if (result && typeof (result as Promise<unknown>).catch === 'function') {
        void (result as Promise<unknown>).catch(() => {});
      }
    } catch {
      // Never allow one flush hook failure to block other hooks or recovery
    }
  }
}

export type AsyncDraftFlushResult = 'confirmed' | 'failed' | 'unverified';

/**
 * Invokes and awaits all registered draft flush hooks (including asynchronous IndexedDB commits).
 * Returns:
 * - `'confirmed'` if at least one hook explicitly resolved to `true`,
 * - `'failed'` if hooks reported explicit `false` and none confirmed,
 * - `'unverified'` if no hooks registered or hooks returned `void`.
 */
export async function flushRegisteredDraftsAsync(): Promise<AsyncDraftFlushResult> {
  const hooks = [...draftFlushHooks];
  if (hooks.length === 0) return 'unverified';
  let sawConfirmed = false;
  let sawFailed = false;
  await Promise.all(
    hooks.map(async (hook) => {
      try {
        const res = await Promise.resolve(hook());
        if (res === true) sawConfirmed = true;
        else if (res === false) sawFailed = true;
      } catch {
        sawFailed = true;
      }
    }),
  );
  if (sawConfirmed) return 'confirmed';
  if (sawFailed) return 'failed';
  return 'unverified';
}

export function getStaleAssetDetected(): boolean {
  return staleAssetDetected;
}

export function getStaleAssetFlushState(): StaleAssetFlushState {
  return staleAssetFlushState;
}

export function subscribeStaleAssetRecovery(listener: (detected: boolean) => void): () => void {
  staleAssetListeners.add(listener);
  return () => {
    staleAssetListeners.delete(listener);
  };
}

export function subscribeStaleAssetFlushState(
  listener: (state: StaleAssetFlushState) => void,
): () => void {
  staleAssetFlushListeners.add(listener);
  return () => {
    staleAssetFlushListeners.delete(listener);
  };
}

/**
 * Synchronously invokes all registered draft flush hooks, marks stale-asset recovery as active,
 * tracks honest async flush state (`flushing` -> `confirmed` | `failed`), and notifies all
 * subscribed UI banners/listeners without auto-reloading the page.
 */
export function notifyStaleAssetDetected(): void {
  const token = ++staleAssetFlushToken;
  staleAssetDetected = true;
  setStaleAssetFlushState('flushing');
  const flushPromise = flushRegisteredDraftsAsync();
  for (const listener of [...staleAssetListeners]) {
    try {
      listener(true);
    } catch {
      // ignore listener errors
    }
  }
  void flushPromise.then((result) => {
    if (token !== staleAssetFlushToken) return;
    setStaleAssetFlushState(result === 'confirmed' ? 'confirmed' : 'failed');
  });
}

export function resetStaleAssetRecoveryForTest(): void {
  staleAssetFlushToken += 1;
  staleAssetDetected = false;
  staleAssetFlushState = 'idle';
  staleAssetListeners.clear();
  staleAssetFlushListeners.clear();
  draftFlushHooks.clear();
}

const CHUNK_ERROR_PATTERNS = [
  /failed to fetch dynamically imported module/i,
  /importing a module script failed/i,
  /error loading dynamically imported module/i,
  /loading (?:css )?chunk [\w-]+ failed/i,
  /unable to preload css/i,
  /unexpected token ['"`]?<['"`]?/i,
  /failed to load module script/i,
  /dynamically imported module/i,
];

export function isChunkLoadError(error: unknown): boolean {
  if (isStaleAssetChunkError(error)) return true;
  const message =
    error instanceof Error
      ? `${error.name}: ${error.message}`
      : typeof error === 'string'
        ? error
        : '';
  if (!message) return false;
  return CHUNK_ERROR_PATTERNS.some((re) => re.test(message));
}

export interface RetryDynamicImportOptions {
  retries?: number;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  onExhaustedChunkError?: (error: unknown) => boolean | void;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Executes a dynamic `import()` factory with backoff retries (300ms + 600ms by default).
 * If retries exhaust on a stale/chunk load error, flushes drafts, notifies stale-asset recovery
 * subscribers, and throws `StaleAssetChunkError` WITHOUT ever auto-reloading the page.
 */
export async function retryDynamicImport<T>(
  importer: () => Promise<T>,
  options: RetryDynamicImportOptions = {},
): Promise<T> {
  const retries = Math.max(0, options.retries ?? 2);
  const baseDelayMs = Math.max(0, options.baseDelayMs ?? 300);
  const sleep = options.sleep ?? defaultSleep;

  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await importer();
    } catch (error) {
      lastError = error;
      if (attempt < retries) {
        await sleep(baseDelayMs * (attempt + 1));
      }
    }
  }

  if (isChunkLoadError(lastError)) {
    notifyStaleAssetDetected();
    options.onExhaustedChunkError?.(lastError);
    if (isStaleAssetChunkError(lastError)) {
      throw lastError;
    }
    throw new StaleAssetChunkError(STALE_ASSET_DEFAULT_MESSAGE, lastError);
  }

  throw lastError;
}

/**
 * Drop-in resilient wrapper around `React.lazy()` with transient retry and non-destructive
 * stale-asset detection (never triggers silent auto-reloads).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
  options?: RetryDynamicImportOptions,
): LazyExoticComponent<T> {
  return lazy(() => retryDynamicImport(importer, options));
}

/**
 * Registers Vite's `vite:preloadError` listener so stale CSS/JS preloads after a deploy
 * prevent default browser reload/throw, flush drafts, and surface non-destructive update UI
 * instead of silently reloading the page.
 */
export function installVitePreloadErrorHandler(
  target: Pick<Window, 'addEventListener' | 'removeEventListener'> | undefined =
    typeof window !== 'undefined' ? window : undefined,
): () => void {
  if (!target) return () => {};
  const handler = (event: Event) => {
    if (typeof event.preventDefault === 'function') {
      event.preventDefault();
    }
    notifyStaleAssetDetected();
  };
  target.addEventListener('vite:preloadError', handler);
  return () => target.removeEventListener('vite:preloadError', handler);
}

/**
 * Awaits durable draft preservation, strips stale `?import=` / `#pob=` / `#/share/` URL params,
 * clears only non-immutable manifest entries inside WebPoB caches (preserving hashed `/assets/*`
 * for any other open editing tabs), and navigates to the fresh app shell.
 * Returns `false` WITHOUT navigating unless at least one registered flush hook explicitly confirms
 * durable persistence (`'confirmed'`).
 */
export async function forceHardRefreshApp(): Promise<boolean> {
  const preFlush = await flushRegisteredDraftsAsync();
  if (preFlush !== 'confirmed') {
    return false;
  }

  if (typeof window === 'undefined') return true;

  let awaitedCacheCleanup = false;
  try {
    if ('caches' in window && typeof window.caches?.keys === 'function') {
      awaitedCacheCleanup = true;
      const keys = await window.caches.keys();
      const webpobKeys = keys.filter((key) => key.startsWith('webpob-'));
      await Promise.all(
        webpobKeys.map(async (key) => {
          try {
            const cache = await window.caches.open(key);
            const requests = await cache.keys();
            await Promise.all(
              requests
                .filter((req) => {
                  try {
                    const parsed = new URL(req.url);
                    // Preserve immutable hashed /assets/* and versioned ?v= data so sibling tabs stay intact.
                    if (parsed.pathname.includes('/assets/')) return false;
                    if (parsed.pathname.includes('/data/') && parsed.searchParams.get('v')) return false;
                    return true;
                  } catch {
                    return false;
                  }
                })
                .map((req) => cache.delete(req).catch(() => false)),
            );
          } catch {
            // ignore individual cache cleanup errors
          }
        }),
      );
    }
  } catch {
    // ignore CacheStorage cleanup errors
  }

  if (awaitedCacheCleanup) {
    const finalFlush = await flushRegisteredDraftsAsync();
    if (finalFlush !== 'confirmed') {
      return false;
    }
  }

  markPreserveDraftAcrossReload();
  clearImportedUrlSignature();

  const url = new URL(window.location.href);
  for (const key of [...url.searchParams.keys()]) {
    if (key.toLowerCase() === 'import') {
      url.searchParams.delete(key);
    }
  }
  if (url.hash.toLowerCase().startsWith('#pob=') || url.hash.startsWith('#/share/')) {
    url.hash = '';
  }
  url.searchParams.set('_refresh', String(Date.now()));
  window.location.replace(url.toString());
  return true;
}

export interface CompactCrashSummaryInput {
  error: unknown;
  scope?: 'panel' | 'root' | 'workspace';
  tab?: string;
  game?: string;
  buildName?: string;
  version?: string;
  gitSha?: string;
  userAgent?: string;
  maxLength?: number;
}

/**
 * Builds a privacy-safe diagnostic summary strictly capped at <= 300 chars
 * so players can paste it directly into Bilibili comments/DMs (500-char limit).
 */
export function formatCompactCrashSummary(input: CompactCrashSummaryInput): string {
  const maxLength = Math.max(80, Math.min(300, input.maxLength ?? 300));
  const version = input.version || (typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev');
  const sha = input.gitSha || (typeof __GIT_SHA__ !== 'undefined' ? __GIT_SHA__ : 'local');
  const scope = input.scope ?? 'panel';
  const tab = input.tab ? `tab=${input.tab}` : '';
  const game = input.game ? `game=${input.game}` : '';

  const ua = (input.userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '')).trim();
  const browserTag = /QQBrowser\/([\d.]+)/i.test(ua)
    ? `QQBrowser/${ua.match(/QQBrowser\/([\d.]+)/i)?.[1] ?? ''}`
    : /Edg\/([\d.]+)/i.test(ua)
      ? `Edge/${ua.match(/Edg\/([\d.]+)/i)?.[1] ?? ''}`
      : /Chrome\/([\d.]+)/i.test(ua)
        ? `Chrome/${ua.match(/Chrome\/([\d.]+)/i)?.[1] ?? ''}`
        : /Firefox\/([\d.]+)/i.test(ua)
          ? `Firefox/${ua.match(/Firefox\/([\d.]+)/i)?.[1] ?? ''}`
          : /Safari\/([\d.]+)/i.test(ua)
            ? 'Safari'
            : 'Browser';

  const rawErr =
    input.error instanceof Error
      ? `${input.error.name}: ${input.error.message}`
      : typeof input.error === 'string'
        ? input.error
        : 'UnknownError';
  // Strip URLs, file paths, and base64 codes from error text for compactness & privacy
  const cleanErr = rawErr
    .replace(/https?:\/\/\S+/g, '<url>')
    .replace(/(?:\/Users\/|\/home\/|[A-Z]:\\Users\\)\S+/gi, '<path>')
    .replace(/\s+/g, ' ')
    .trim();

  const headerParts = [`WebPoB v${version}(${sha})`, scope, tab, game, browserTag].filter(Boolean);
  const prefix = `[${headerParts.join(' | ')}] `;
  const avail = Math.max(20, maxLength - prefix.length);
  const body = cleanErr.length > avail ? `${cleanErr.slice(0, avail - 1)}…` : cleanErr;
  const result = `${prefix}${body}`;
  return result.length <= maxLength ? result : `${result.slice(0, maxLength - 1)}…`;
}

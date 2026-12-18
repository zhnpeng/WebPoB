import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import {
  clearImportedUrlSignature,
  markPreserveDraftAcrossReload,
} from '../storage/draftAutosave';

export const CHUNK_RELOAD_STORAGE_KEY = 'webpob_chunk_reload_at';
export const CHUNK_RELOAD_COOLDOWN_MS = 30_000;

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

const draftFlushHooks = new Set<() => void>();
const staleAssetListeners = new Set<(detected: boolean) => void>();
let staleAssetDetected = false;

/**
 * Registers a synchronous draft flush callback invoked whenever a stale asset is detected
 * or before any user-initiated safe/hard refresh.
 */
export function registerDraftFlushHook(hook: () => void): () => void {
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
      hook();
    } catch {
      // Never allow one flush hook failure to block other hooks or recovery
    }
  }
}

export function getStaleAssetDetected(): boolean {
  return staleAssetDetected;
}

export function subscribeStaleAssetRecovery(listener: (detected: boolean) => void): () => void {
  staleAssetListeners.add(listener);
  return () => {
    staleAssetListeners.delete(listener);
  };
}

/**
 * Synchronously flushes all registered drafts, marks stale-asset recovery as active,
 * and notifies all subscribed UI banners/listeners without auto-reloading the page.
 */
export function notifyStaleAssetDetected(): void {
  flushRegisteredDrafts();
  staleAssetDetected = true;
  for (const listener of [...staleAssetListeners]) {
    try {
      listener(true);
    } catch {
      // ignore listener errors
    }
  }
}

export function resetStaleAssetRecoveryForTest(): void {
  staleAssetDetected = false;
  staleAssetListeners.clear();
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

export interface StaleAssetReloadOptions {
  now?: number;
  cooldownMs?: number;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  reload?: () => void;
}

/**
 * Legacy cooldown-guarded reload helper kept for backward-compatible exports.
 * Not called automatically by `retryDynamicImport`, `lazyWithRetry`, or `installVitePreloadErrorHandler`.
 */
export function triggerSingleReloadForStaleAssets(options: StaleAssetReloadOptions = {}): boolean {
  const now = options.now ?? Date.now();
  const cooldownMs = options.cooldownMs ?? CHUNK_RELOAD_COOLDOWN_MS;
  const storage =
    options.storage !== undefined
      ? options.storage
      : typeof window !== 'undefined'
        ? (() => {
            try {
              return window.sessionStorage;
            } catch {
              return null;
            }
          })()
        : null;
  const reload =
    options.reload ??
    (typeof window !== 'undefined' ? () => window.location.reload() : undefined);

  if (!reload) return false;

  if (storage) {
    try {
      const prevRaw = storage.getItem(CHUNK_RELOAD_STORAGE_KEY);
      const prevAt = prevRaw ? Number(prevRaw) : 0;
      if (Number.isFinite(prevAt) && prevAt > 0 && now - prevAt < cooldownMs) {
        return false;
      }
      storage.setItem(CHUNK_RELOAD_STORAGE_KEY, String(now));
    } catch {
      // sessionStorage blocked (e.g. strict privacy mode) — do not risk an infinite reload loop
      return false;
    }
  }

  reload();
  return true;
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
  _options?: StaleAssetReloadOptions,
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
 * Flushes and preserves the user's current draft, strips stale `?import=` / `#pob=` URL params,
 * unregisters active Service Workers, purges WebPoB offline caches, and reloads the latest app shell.
 */
export async function forceHardRefreshApp(): Promise<void> {
  flushRegisteredDrafts();
  markPreserveDraftAcrossReload();
  clearImportedUrlSignature();

  if (typeof window === 'undefined') return;
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((reg) => reg.unregister().catch(() => false)));
    }
  } catch {
    // ignore SW cleanup errors
  }
  try {
    if ('caches' in window) {
      const keys = await window.caches.keys();
      await Promise.all(keys.map((key) => window.caches.delete(key).catch(() => false)));
    }
  } catch {
    // ignore CacheStorage cleanup errors
  }
  try {
    window.sessionStorage.removeItem(CHUNK_RELOAD_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
  const url = new URL(window.location.href);
  for (const key of [...url.searchParams.keys()]) {
    if (key.toLowerCase() === 'import') {
      url.searchParams.delete(key);
    }
  }
  if (url.hash.toLowerCase().startsWith('#pob=')) {
    url.hash = '';
  }
  url.searchParams.set('_refresh', String(Date.now()));
  window.location.replace(url.toString());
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

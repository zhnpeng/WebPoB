import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

export const CHUNK_RELOAD_STORAGE_KEY = 'webpob_chunk_reload_at';
export const CHUNK_RELOAD_COOLDOWN_MS = 30_000;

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
 * Triggers at most one automatic page reload per cooldown window (default 30s)
 * when a stale deployment asset hash causes a dynamic import or Vite preload failure.
 * Returns true if a reload was initiated, or false if guarded by the cooldown lock.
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
  onExhaustedChunkError?: (error: unknown) => boolean;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Executes a dynamic `import()` factory with exponential backoff retries.
 * If all attempts fail with a stale/network chunk load error, invokes `onExhaustedChunkError`
 * (defaults to a single sessionStorage-guarded page reload) before rethrowing so ErrorBoundary can recover.
 */
export async function retryDynamicImport<T>(
  importer: () => Promise<T>,
  options: RetryDynamicImportOptions = {},
): Promise<T> {
  const retries = Math.max(0, options.retries ?? 2);
  const baseDelayMs = Math.max(0, options.baseDelayMs ?? 300);
  const sleep = options.sleep ?? defaultSleep;
  const onExhaustedChunkError =
    options.onExhaustedChunkError ?? (() => triggerSingleReloadForStaleAssets());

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
    const reloaded = onExhaustedChunkError(lastError);
    if (reloaded) {
      // Hold briefly while the browser navigates so React does not flash an error frame before reload.
      await sleep(5_000);
    }
  }

  throw lastError;
}

/**
 * Drop-in resilient wrapper around `React.lazy()` with automatic retry and stale-chunk reload protection.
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
 * trigger a guarded single reload instead of crashing the React tree.
 */
export function installVitePreloadErrorHandler(
  target: Pick<Window, 'addEventListener' | 'removeEventListener'> | undefined =
    typeof window !== 'undefined' ? window : undefined,
  options?: StaleAssetReloadOptions,
): () => void {
  if (!target) return () => {};
  const handler = (event: Event) => {
    const reloaded = triggerSingleReloadForStaleAssets(options);
    if (reloaded && typeof event.preventDefault === 'function') {
      event.preventDefault();
    }
  };
  target.addEventListener('vite:preloadError', handler);
  return () => target.removeEventListener('vite:preloadError', handler);
}

/**
 * Unregisters active Service Workers, purges WebPoB offline caches, and reloads the latest app shell.
 */
export async function forceHardRefreshApp(): Promise<void> {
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

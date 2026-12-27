import type { GameId, Locale } from '@webpob/core';

/**
 * Display-layer data contract published in `apps/web/public/data/manifest.json`.
 * Lets the frontend & worker discover tree versions, classes, datasets, and
 * content hashes (`?v=<hash>`) for zero-latency Cache-First Service Worker hits
 * and optional CDN acceleration (`VITE_DATA_CDN_BASE`) with automatic same-origin fallback.
 */
export interface DataManifestGame {
  latestTreeVersion: string;
  trees: Record<string, string>;
  classes: string;
  gems: string;
  bases: string;
  uniques: string;
  clusters?: string;
  ascendancyArt?: string;
  timelessJewels?: string;
  runes?: string;
  /** Optional PoE 2 Spectre & Tameable Beast catalog (`poe2-spectres.json`). */
  spectres?: string;
  statMatcher?: string;
  passiveMods?: string;
  craftMods?: string;
  itemMods?: string;
  craftMeta?: string;
  /** Optional externalized balance and runtime constants. */
  constants?: string;
  /** Optional on-demand locale overlay files (e.g. `{ "zh-TW": "poe1-i18n-zh-TW.json" }`). */
  i18n?: Partial<Record<Locale, string>>;
}

export interface DataManifest {
  schemaVersion: number;
  generatedAt: string;
  source: string;
  games: Record<GameId, DataManifestGame>;
  /** Optional relative-path -> short SHA-256 content hash map for immutable Cache-First `/data/*?v=<hash>` URLs. */
  hashes?: Record<string, string>;
}

export interface DataCdnOptions {
  /** Per-request AbortController timeout in milliseconds before falling back to same-origin (default: 4800). */
  timeoutMs?: number;
  /** Consecutive CDN failures required to trip session-level circuit breaker (default: 2). */
  maxConsecutiveFailures?: number;
  /** Force-disable CDN for this session (e.g. via `?nocdn=1`). */
  forceDisable?: boolean;
  /** Optional location.search string to inspect for `?nocdn=1` / `?cdn=0`. */
  search?: string | null;
}

export interface DataCdnState {
  cdnBase: string | null;
  cdnOrigin: string | null;
  disabled: boolean;
  tripped: boolean;
  consecutiveFailures: number;
  timeoutMs: number;
  maxConsecutiveFailures: number;
}

export class DataFetchHttpError extends Error {
  readonly status: number;
  readonly url: string;
  constructor(status: number, url: string) {
    super(`HTTP ${status} fetching ${url}`);
    this.name = 'DataFetchHttpError';
    this.status = status;
    this.url = url;
  }
}

export const DEFAULT_DATA_CDN_TIMEOUT_MS = 4800;
export const DEFAULT_DATA_CDN_MAX_FAILURES = 2;

let cachedManifest: DataManifest | null = null;
let manifestLoadPromise: Promise<DataManifest | null> | null = null;

let configuredCdnBase: string | null = null;
let configuredCdnOrigin: string | null = null;
let cdnTimeoutMs = DEFAULT_DATA_CDN_TIMEOUT_MS;
let cdnMaxConsecutiveFailures = DEFAULT_DATA_CDN_MAX_FAILURES;
let cdnForceDisabled = false;
let cdnConsecutiveFailures = 0;
let cdnTripped = false;
let cdnBreakerController: AbortController | null = null;

const normalizeVersionKey = (version?: string): string =>
  String(version ?? '').trim().toLowerCase().replace(/^v/, '').replace(/[.-]/g, '_');

/**
 * Normalizes a configured CDN base URL (e.g. `https://cdn.example.test/` or `https://cdn.example.test/data/`)
 * into `{ base, origin }`, or `null` when unset/invalid so requests stay 100% same-origin.
 */
export function normalizeDataCdnBase(raw?: string | null): { base: string; origin: string } | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/\/+$/, '').replace(/\/data$/i, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return {
      base: `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`,
      origin: parsed.origin,
    };
  } catch {
    return null;
  }
}

/**
 * Builds the Service Worker registration URL, appending `?cdnOrigin=<origin>` only when
 * a valid `cdnBaseUrl` is configured so `sw.js` never hardcodes any CDN domain.
 */
export function buildServiceWorkerUrl(cdnBaseUrl?: string | null, swPath = '/sw.js'): string {
  const normalized = normalizeDataCdnBase(cdnBaseUrl);
  if (!normalized) return swPath;
  const sep = swPath.includes('?') ? '&' : '?';
  return `${swPath}${sep}cdnOrigin=${encodeURIComponent(normalized.origin)}`;
}

/**
 * Inspects a URL query string (or `globalThis.location.search`) for debug switches
 * `?nocdn=1`, `?nocdn=true`, or `?cdn=0` to force same-origin `/data/*` loading.
 */
export function isDataCdnDisabledBySearch(search?: string | null): boolean {
  const rawSearch =
    typeof search === 'string'
      ? search
      : typeof globalThis !== 'undefined' &&
          'location' in globalThis &&
          typeof (globalThis as { location?: { search?: string } }).location?.search === 'string'
        ? (globalThis as { location: { search: string } }).location.search
        : '';
  if (!rawSearch) return false;
  try {
    const params = new URLSearchParams(rawSearch);
    const nocdn = (params.get('nocdn') ?? '').trim().toLowerCase();
    if (nocdn === '1' || nocdn === 'true' || nocdn === 'yes') return true;
    const cdn = (params.get('cdn') ?? '').trim().toLowerCase();
    if (cdn === '0' || cdn === 'false' || cdn === 'off') return true;
    return false;
  } catch {
    return false;
  }
}

/** Configures the optional static `/data/*?v=<hash>` CDN base URL and circuit-breaker policy. */
export function configureDataCdnBase(
  cdnBaseUrl?: string | null,
  options: DataCdnOptions = {},
): DataCdnState {
  const normalized = normalizeDataCdnBase(cdnBaseUrl);
  configuredCdnBase = normalized?.base ?? null;
  configuredCdnOrigin = normalized?.origin ?? null;
  cdnTimeoutMs =
    typeof options.timeoutMs === 'number' && options.timeoutMs > 0
      ? options.timeoutMs
      : DEFAULT_DATA_CDN_TIMEOUT_MS;
  cdnMaxConsecutiveFailures =
    typeof options.maxConsecutiveFailures === 'number' && options.maxConsecutiveFailures >= 1
      ? Math.floor(options.maxConsecutiveFailures)
      : DEFAULT_DATA_CDN_MAX_FAILURES;
  cdnForceDisabled = Boolean(options.forceDisable) || isDataCdnDisabledBySearch(options.search);
  cdnConsecutiveFailures = 0;
  cdnTripped = false;
  cdnBreakerController = null;
  return getDataCdnState();
}

/** Resets CDN configuration and circuit-breaker state back to pure same-origin defaults. */
export function resetDataCdnState(): void {
  configuredCdnBase = null;
  configuredCdnOrigin = null;
  cdnTimeoutMs = DEFAULT_DATA_CDN_TIMEOUT_MS;
  cdnMaxConsecutiveFailures = DEFAULT_DATA_CDN_MAX_FAILURES;
  cdnForceDisabled = false;
  cdnConsecutiveFailures = 0;
  cdnTripped = false;
  cdnBreakerController?.abort();
  cdnBreakerController = null;
}

/** Returns a snapshot of the current CDN configuration and circuit-breaker state. */
export function getDataCdnState(): DataCdnState {
  return {
    cdnBase: configuredCdnBase,
    cdnOrigin: configuredCdnOrigin,
    disabled: cdnForceDisabled,
    tripped: cdnTripped,
    consecutiveFailures: cdnConsecutiveFailures,
    timeoutMs: cdnTimeoutMs,
    maxConsecutiveFailures: cdnMaxConsecutiveFailures,
  };
}

/** Records a successful CDN response, resetting the consecutive-failure counter if not tripped. */
export function recordDataCdnSuccess(): void {
  if (!cdnTripped) {
    cdnConsecutiveFailures = 0;
  }
}

/**
 * Records a CDN failure and trips the session-level circuit breaker once
 * `consecutiveFailures >= maxConsecutiveFailures`, aborting any other hanging CDN requests
 * so they immediately fall back to same-origin.
 */
export function recordDataCdnFailure(): void {
  cdnConsecutiveFailures += 1;
  if (!cdnTripped && cdnConsecutiveFailures >= cdnMaxConsecutiveFailures) {
    cdnTripped = true;
    if (cdnBreakerController) {
      cdnBreakerController.abort();
      cdnBreakerController = null;
    }
  }
}

function isSameOriginAsCurrentLocation(cdnOrigin: string): boolean {
  try {
    const locOrigin = (globalThis as { location?: { origin?: string } }).location?.origin;
    return Boolean(locOrigin && locOrigin === cdnOrigin);
  } catch {
    return false;
  }
}

function canUseCdnForBasePath(cleanBase: string): boolean {
  if (!configuredCdnBase || !configuredCdnOrigin) return false;
  if (cdnForceDisabled || cdnTripped) return false;
  if (cleanBase !== '/data' && cleanBase !== 'data') return false;
  if (isSameOriginAsCurrentLocation(configuredCdnOrigin)) return false;
  return true;
}

/** Registers a manifest in memory (e.g. from `fetch` or unit tests). */
export function registerDataManifest(manifest: DataManifest | null): void {
  cachedManifest = manifest;
  manifestLoadPromise = null;
}

/** Returns the currently cached manifest, if one has been loaded. */
export function getDataManifest(): DataManifest | null {
  return cachedManifest;
}

/**
 * Resolves the strictly same-origin `/data/*` URL (with `?v=<hash>` when available,
 * never using `VITE_DATA_CDN_BASE`). Used both as default and as transparent fallback target.
 */
export function resolveSameOriginDataUrl(
  basePath: string,
  file: string,
  manifest: DataManifest | null | undefined = cachedManifest,
): string {
  const cleanBase = basePath.replace(/\/+$/, '');
  const cleanFile = file.trim().replace(/^\/+/, '').replace(/^data\/+/i, '');
  if (!cleanFile) return cleanBase;
  if (cleanFile === 'manifest.json' || cleanFile.includes('?')) {
    return `${cleanBase}/${cleanFile}`;
  }
  const hash = manifest?.hashes?.[cleanFile];
  if (typeof hash === 'string' && hash.trim().length > 0) {
    return `${cleanBase}/${cleanFile}?v=${encodeURIComponent(hash.trim())}`;
  }
  return `${cleanBase}/${cleanFile}`;
}

/**
 * Resolves a `/data/*` URL:
 * - `/data/manifest.json` and unhashed files ALWAYS stay same-origin (never routed to CDN).
 * - Hashed `/data/<file>?v=<hash>` files route to `<VITE_DATA_CDN_BASE>/data/<file>?v=<hash>`
 *   when CDN is configured, enabled, and its session circuit breaker has not tripped;
 *   otherwise resolves to same-origin `/data/<file>?v=<hash>`.
 */
export function resolveVersionedDataUrl(
  basePath: string,
  file: string,
  manifest: DataManifest | null | undefined = cachedManifest,
): string {
  const cleanBase = basePath.replace(/\/+$/, '');
  const cleanFile = file.trim().replace(/^\/+/, '').replace(/^data\/+/i, '');
  if (!cleanFile) return cleanBase;
  if (cleanFile === 'manifest.json' || cleanFile.includes('?')) {
    return `${cleanBase}/${cleanFile}`;
  }
  const hash = manifest?.hashes?.[cleanFile];
  if (typeof hash === 'string' && hash.trim().length > 0) {
    const encodedHash = encodeURIComponent(hash.trim());
    if (canUseCdnForBasePath(cleanBase)) {
      return `${configuredCdnBase}/data/${cleanFile}?v=${encodedHash}`;
    }
    return `${cleanBase}/${cleanFile}?v=${encodedHash}`;
  }
  return `${cleanBase}/${cleanFile}`;
}

function isHtmlResponse(res: Response): boolean {
  return /^text\/html\b/i.test(res?.headers?.get?.('content-type') ?? '');
}

async function fetchCdnWithTimeout(url: string, timeoutMs: number): Promise<Response> {
  if (!cdnBreakerController) {
    cdnBreakerController = new AbortController();
  }
  const breakerSignal = cdnBreakerController.signal;
  const reqController = new AbortController();
  const onBreakerAbort = () => reqController.abort();
  if (breakerSignal.aborted) {
    reqController.abort();
  } else {
    breakerSignal.addEventListener('abort', onBreakerAbort, { once: true });
  }
  const timer = setTimeout(() => reqController.abort(), timeoutMs);
  try {
    return await fetch(url, { mode: 'cors', signal: reqController.signal });
  } finally {
    clearTimeout(timer);
    breakerSignal.removeEventListener('abort', onBreakerAbort);
  }
}

/**
 * Fetches and parses a versioned `/data/*.json` payload:
 * - Tries `<VITE_DATA_CDN_BASE>/data/<file>?v=<hash>` first when configured & healthy.
 * - On network/CORS error, non-2xx status, HTML response, JSON parse error, or timeout,
 *   records a CDN failure (tripping the session circuit breaker after 2 consecutive failures)
 *   and transparently retries same-origin `/data/<file>?v=<hash>`.
 */
export async function fetchVersionedDataJson<T>(
  basePath: string,
  file: string,
  manifest: DataManifest | null | undefined = cachedManifest,
): Promise<T> {
  const sameOriginUrl = resolveSameOriginDataUrl(basePath, file, manifest);
  const primaryUrl = resolveVersionedDataUrl(basePath, file, manifest);
  const usingCdn = primaryUrl !== sameOriginUrl;

  if (usingCdn) {
    const wasTrippedBefore = cdnTripped;
    try {
      const cdnRes = await fetchCdnWithTimeout(primaryUrl, cdnTimeoutMs);
      if (!cdnRes.ok || isHtmlResponse(cdnRes)) {
        throw new DataFetchHttpError(cdnRes.status, primaryUrl);
      }
      const parsed = (await cdnRes.json()) as T;
      recordDataCdnSuccess();
      return parsed;
    } catch {
      if (!wasTrippedBefore && !cdnTripped) {
        recordDataCdnFailure();
      }
    }
  }

  const res = await fetch(sameOriginUrl);
  if (!res.ok || isHtmlResponse(res)) {
    throw new DataFetchHttpError(res.status, sameOriginUrl);
  }
  return (await res.json()) as T;
}

/**
 * Fetches raw binary bytes for a versioned `/data/*` asset (e.g. `timeless/poe1-*.bin`)
 * with automatic CDN timeout, circuit-breaker accounting, and same-origin fallback.
 */
export class TimelessTimeoutError extends Error {
  constructor() {
    super("Timeless jewel lookup timed out");
    this.name = "TimelessTimeoutError";
  }
}

/** Bound both response headers and consumption of the response body. */
export async function withTimelessTimeout<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  timeoutMs = 20_000,
  parentSignal?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort(parentSignal?.reason);
  const timer = setTimeout(() => controller.abort(new TimelessTimeoutError()), timeoutMs);
  parentSignal?.addEventListener("abort", abort, { once: true });
  if (parentSignal?.aborted) abort();
  try {
    controller.signal.throwIfAborted();
    const aborted = new Promise<never>((_, reject) => {
      controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true });
    });
    return await Promise.race([aborted, operation(controller.signal)]);
  } finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener("abort", abort);
  }
}

export async function fetchVersionedDataBytes(
  basePath: string,
  file: string,
  manifest: DataManifest | null | undefined = cachedManifest,
  timeoutMs = 20_000,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  const sameOriginUrl = resolveSameOriginDataUrl(basePath, file, manifest);
  const primaryUrl = resolveVersionedDataUrl(basePath, file, manifest);
  const usingCdn = primaryUrl !== sameOriginUrl;
  const download = async (url: string, requestSignal: AbortSignal, mode?: RequestMode) => {
    const res = await fetch(url, { signal: requestSignal, mode });
    if (!res.ok || isHtmlResponse(res)) throw new DataFetchHttpError(res.status, url);
    return await res.arrayBuffer();
  };

  if (usingCdn) {
    const wasTrippedBefore = cdnTripped;
    try {
      cdnBreakerController ??= new AbortController();
      const breakerSignal = cdnBreakerController.signal;
      const cdnSignal = signal ? AbortSignal.any([signal, breakerSignal]) : breakerSignal;
      const bytes = await withTimelessTimeout(requestSignal => download(primaryUrl, requestSignal, "cors"), cdnTimeoutMs, cdnSignal);
      recordDataCdnSuccess();
      return bytes;
    } catch {
      signal?.throwIfAborted();
      if (!wasTrippedBefore && !cdnTripped) recordDataCdnFailure();
    }
  }

  return withTimelessTimeout(requestSignal => download(sameOriginUrl, requestSignal), timeoutMs, signal);
}

/**
 * Fetches and caches `manifest.json` strictly from same-origin (never via CDN).
 * Returns `null` (without throwing) when unavailable so unit tests / offline builds fall back cleanly.
 */
export async function loadDataManifest(basePath = '/data'): Promise<DataManifest | null> {
  if (cachedManifest) return cachedManifest;
  if (manifestLoadPromise) return manifestLoadPromise;
  const url = `${basePath.replace(/\/+$/, '')}/manifest.json`;
  manifestLoadPromise = (async () => {
    try {
      if (typeof fetch !== 'function') return null;
      const res = await fetch(url, { cache: 'no-cache' });
      if (!res.ok) return null;
      const manifest = (await res.json()) as DataManifest;
      if (!manifest || !manifest.games) return null;
      cachedManifest = manifest;
      return manifest;
    } catch {
      return null;
    }
  })().finally(() => {
    if (!cachedManifest) manifestLoadPromise = null;
  });
  return manifestLoadPromise;
}

/** Resolves the tree filename for `game`/`treeVersion` from the manifest, if available. */
export function resolveTreeFileFromManifest(
  manifest: DataManifest | null,
  game: GameId,
  treeVersion?: string,
): string | undefined {
  const entry = manifest?.games?.[game];
  if (!entry?.trees) return undefined;
  const key = normalizeVersionKey(treeVersion);
  if (key && entry.trees[key]) return entry.trees[key];
  if (key) {
    const match = Object.keys(entry.trees).find((k) => normalizeVersionKey(k) === key);
    if (match) return entry.trees[match];
    // Alternate/Phrecia historical trees (e.g. `3_27_alternate`) fall back to the latest `*_alternate` tree.
    if (key.endsWith('_alternate')) {
      const altKeys = Object.keys(entry.trees)
        .filter((k) => normalizeVersionKey(k).endsWith('_alternate'))
        .sort();
      const latestAlt = altKeys[altKeys.length - 1];
      if (latestAlt && entry.trees[latestAlt]) return entry.trees[latestAlt];
    }
  }
  const latest = entry.latestTreeVersion;
  if (latest && entry.trees[latest]) return entry.trees[latest];
  const latestKey = Object.keys(entry.trees).find((k) => normalizeVersionKey(k) === normalizeVersionKey(latest));
  if (latestKey) return entry.trees[latestKey];
  const first = Object.values(entry.trees)[0];
  return first;
}

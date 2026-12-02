import type { GameId, Locale } from '@webpob/core';

/**
 * Display-layer data contract published in `apps/web/public/data/manifest.json`.
 * Lets the frontend & worker discover tree versions, classes, datasets, and
 * content hashes (`?v=<hash>`) for zero-latency Cache-First Service Worker hits.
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
  statMatcher?: string;
  passiveMods?: string;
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

let cachedManifest: DataManifest | null = null;
let manifestLoadPromise: Promise<DataManifest | null> | null = null;

const normalizeVersionKey = (version?: string): string =>
  String(version ?? '').trim().toLowerCase().replace(/^v/, '').replace(/[.-]/g, '_');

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
 * Resolves a `/data/*` URL, appending `?v=<hash>` when `manifest.hashes[file]` is present.
 * - Never appends `?v=` to `manifest.json` itself (which must stay Network-First).
 * - Preserves backward compatibility by returning the unversioned path when `manifest` or `hashes[file]` is absent.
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
    return `${cleanBase}/${cleanFile}?v=${encodeURIComponent(hash.trim())}`;
  }
  return `${cleanBase}/${cleanFile}`;
}

/**
 * Fetches and caches `manifest.json`. Returns `null` (without throwing) when the
 * manifest is unavailable so unit tests / offline builds fall back cleanly.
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
  })();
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

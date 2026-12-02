import {
  fetchVersionedDataJson,
  getDataManifest,
  loadDataManifest,
  recordDataCdnFailure,
  recordDataCdnSuccess,
  resolveSameOriginDataUrl,
  resolveVersionedDataUrl,
} from '@webpob/data';

export interface Poe1SpriteRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Poe2AscBgMeta {
  x: number;
  y: number;
  width: number;
  height: number;
  file: string;
}

export interface AscendancyArtManifest {
  poe1: {
    sheet: string;
    sprites: Record<string, Poe1SpriteRect>;
  };
  poe2: {
    ring: string;
    portraits: Record<string, string>;
    ascendancies: Record<string, Poe2AscBgMeta>;
  };
}

let manifestPromise: Promise<AscendancyArtManifest | null> | null = null;
let cachedManifest: AscendancyArtManifest | null = null;

export function loadAscendancyArtManifest(): Promise<AscendancyArtManifest | null> {
  if (cachedManifest) return Promise.resolve(cachedManifest);
  if (!manifestPromise) {
    manifestPromise = loadDataManifest('/data')
      .then((manifest) =>
        fetchVersionedDataJson<AscendancyArtManifest>('/data', 'ascendancy-art.json', manifest),
      )
      .then((data) => {
        cachedManifest = data;
        return data;
      })
      .catch(() => null);
  }
  return manifestPromise;
}

const imageCache = new Map<string, HTMLImageElement>();
const imageCallbacks = new Map<string, Set<() => void>>();

/**
 * Returns a ready-to-draw `HTMLImageElement` if already loaded, or starts lazy-loading it
 * and invokes `onLoad` once complete so the Canvas can repaint cleanly.
 */
export function getCachedArtImage(rawUrl: string, onLoad?: () => void): HTMLImageElement | null {
  const isDataAsset = rawUrl.startsWith('/data/');
  const relFile = isDataAsset ? rawUrl.slice('/data/'.length) : '';
  const manifest = isDataAsset ? getDataManifest() : null;
  const cacheKey = isDataAsset ? resolveSameOriginDataUrl('/data', relFile, manifest) : rawUrl;
  const primaryUrl = isDataAsset ? resolveVersionedDataUrl('/data', relFile, manifest) : rawUrl;

  const existing = imageCache.get(cacheKey);
  if (existing) {
    if (existing.complete && existing.naturalWidth > 0) return existing;
    if (onLoad) {
      let cbs = imageCallbacks.get(cacheKey);
      if (!cbs) {
        cbs = new Set();
        imageCallbacks.set(cacheKey, cbs);
      }
      cbs.add(onLoad);
    }
    return null;
  }

  const img = new Image();
  img.crossOrigin = 'anonymous';
  imageCache.set(cacheKey, img);
  const cbs = new Set<() => void>();
  if (onLoad) cbs.add(onLoad);
  imageCallbacks.set(cacheKey, cbs);

  let retriedSameOrigin = false;
  const usingCdn = primaryUrl !== cacheKey;

  img.onload = () => {
    if (usingCdn && !retriedSameOrigin) {
      recordDataCdnSuccess();
    }
    const waiting = imageCallbacks.get(cacheKey);
    if (waiting) {
      for (const fn of waiting) fn();
      waiting.clear();
    }
  };
  img.onerror = () => {
    if (usingCdn && !retriedSameOrigin) {
      retriedSameOrigin = true;
      recordDataCdnFailure();
      img.src = cacheKey;
      return;
    }
    imageCache.delete(cacheKey);
    imageCallbacks.delete(cacheKey);
  };
  img.src = primaryUrl;
  return null;
}

export function resolvePoe1SpriteRect(
  manifest: AscendancyArtManifest | null,
  ascendancyId?: string,
): Poe1SpriteRect | null {
  if (!manifest || !ascendancyId) return null;
  const sprites = manifest.poe1.sprites;
  const trimmed = ascendancyId.trim();
  if (sprites[trimmed]) return sprites[trimmed]!;
  // PoE 1 3.30 Warden uses ClassesRaider in sprites.lua
  if (trimmed.toLowerCase() === 'warden' && sprites['Raider']) return sprites['Raider']!;
  const lower = trimmed.toLowerCase();
  for (const [k, v] of Object.entries(sprites)) {
    if (k.toLowerCase() === lower) return v;
  }
  return null;
}

export function resolvePoe2PortraitFile(
  manifest: AscendancyArtManifest | null,
  ascendancyId?: string,
  classId?: string,
): string | null {
  if (!manifest) return null;
  const portraits = manifest.poe2.portraits;
  const candidates = [ascendancyId, classId].filter((s): s is string => Boolean(s && s.trim() && s !== 'None'));
  for (const raw of candidates) {
    const t = raw.trim();
    if (portraits[t]) return portraits[t]!;
    const lower = t.toLowerCase();
    for (const [k, v] of Object.entries(portraits)) {
      if (k.toLowerCase() === lower) return v;
    }
  }
  return null;
}

export function resolvePoe2AscBgMeta(
  manifest: AscendancyArtManifest | null,
  ascendancyId?: string,
): Poe2AscBgMeta | null {
  if (!manifest || !ascendancyId) return null;
  const map = manifest.poe2.ascendancies;
  const trimmed = ascendancyId.trim();
  if (map[trimmed]) return map[trimmed]!;
  const lower = trimmed.toLowerCase();
  for (const [k, v] of Object.entries(map)) {
    if (k.toLowerCase() === lower) return v;
  }
  return null;
}

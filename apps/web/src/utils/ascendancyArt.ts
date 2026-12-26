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
const readyRawUrlCache = new Map<string, HTMLImageElement>();
let lastManifestRef = getDataManifest();
let imageRevision = 0;
let medallionCanvases = new WeakMap<HTMLImageElement, Map<string, HTMLCanvasElement>>();

/** Sprite plans may bypass image lookup entirely, so they check the same revision. */
export function getArtImageCacheRevision(): number {
  const currentManifest = getDataManifest();
  if (currentManifest !== lastManifestRef) {
    readyRawUrlCache.clear();
    lastManifestRef = currentManifest;
    imageRevision++;
  }
  return imageRevision;
}

export function clearArtImageCache(): void {
  imageCache.clear();
  imageCallbacks.clear();
  readyRawUrlCache.clear();
  medallionCanvases = new WeakMap();
  imageRevision++;
}

/** Cache the circular center crop and rim together so camera changes only scale the result. */
export function getCachedCircularMedallionCanvas(
  img: HTMLImageElement,
  sizePx = 512,
  sprite?: Poe1SpriteRect,
): HTMLCanvasElement | null {
  if (typeof document === 'undefined' || !img.complete || !img.naturalWidth || !img.naturalHeight ||
      !Number.isInteger(sizePx) || sizePx <= 0) return null;
  let sizes = medallionCanvases.get(img);
  const key = sprite ? `${sizePx}:${sprite.x},${sprite.y},${sprite.w},${sprite.h}` : String(sizePx);
  const cached = sizes?.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = sizePx;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const r = sizePx / 2;
  const crop = Math.min(img.naturalWidth, img.naturalHeight);
  ctx.save();
  ctx.beginPath();
  ctx.arc(r, r, r, 0, Math.PI * 2);
  ctx.clip();
  if (sprite) ctx.drawImage(img, sprite.x, sprite.y, sprite.w, sprite.h, 0, 0, sizePx, sizePx);
  else ctx.drawImage(img, (img.naturalWidth - crop) / 2, (img.naturalHeight - crop) / 2, crop, crop, 0, 0, sizePx, sizePx);
  const rim = ctx.createRadialGradient(r, r, r * 0.55, r, r, r);
  rim.addColorStop(0, 'rgba(10,13,22,0)');
  rim.addColorStop(1, 'rgba(10,13,22,0.55)');
  ctx.fillStyle = rim;
  ctx.fillRect(0, 0, sizePx, sizePx);
  ctx.restore();
  if (!sizes) medallionCanvases.set(img, sizes = new Map());
  sizes.set(key, canvas);
  return canvas;
}

/**
 * Returns a ready-to-draw `HTMLImageElement` if already loaded, or starts lazy-loading it
 * and invokes `onLoad` once complete so the Canvas can repaint cleanly.
 */
export function getCachedArtImage(rawUrl: string, onLoad?: () => void): HTMLImageElement | null {
  const isDataAsset = rawUrl.startsWith('/data/');
  if (isDataAsset) getArtImageCacheRevision();
  const ready = readyRawUrlCache.get(rawUrl);
  if (ready) {
    if (ready.complete && ready.naturalWidth > 0) return ready;
    readyRawUrlCache.delete(rawUrl);
    imageRevision++;
  }
  const relFile = isDataAsset ? rawUrl.slice('/data/'.length) : '';
  const manifest = isDataAsset ? lastManifestRef : null;
  const cacheKey = isDataAsset ? resolveSameOriginDataUrl('/data', relFile, manifest) : rawUrl;

  const existing = imageCache.get(cacheKey);
  if (existing) {
    if (existing.complete && existing.naturalWidth > 0) {
      readyRawUrlCache.set(rawUrl, existing);
      return existing;
    }
    if (existing.complete && existing.naturalWidth === 0) {
      imageCache.delete(cacheKey);
    } else {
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
  }

  const primaryUrl = isDataAsset ? resolveVersionedDataUrl('/data', relFile, manifest) : rawUrl;
  const img = new Image();
  img.crossOrigin = 'anonymous';
  imageCache.set(cacheKey, img);
  const cbs = imageCallbacks.get(cacheKey) ?? new Set<() => void>();
  if (onLoad) cbs.add(onLoad);
  imageCallbacks.set(cacheKey, cbs);

  let retriedSameOrigin = false;
  const usingCdn = primaryUrl !== cacheKey;

  img.onload = () => {
    if (imageCache.get(cacheKey) !== img) return;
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
    if (imageCache.get(cacheKey) !== img) return;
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

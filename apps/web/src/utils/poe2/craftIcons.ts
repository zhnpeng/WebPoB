export type CraftIconTuple = [x: number, y: number, w: number, h: number];

export interface CraftIconCatalog {
  schemaVersion: 1;
  game: 'poe2';
  iconSize: number;
  sheet: {
    url: string;
    w: number;
    h: number;
    sha256: string;
  };
  icons: Record<string, CraftIconTuple>;
}

export type CraftSheetStatus = 'idle' | 'loading' | 'loaded' | 'error';

let cachedCatalog: CraftIconCatalog | null = null;
let catalogPromise: Promise<CraftIconCatalog | null> | null = null;
let sheetStatus: CraftSheetStatus = 'idle';
const listeners = new Set<() => void>();

function emit(): void {
  for (const fn of listeners) fn();
}

export function subscribeCraftIcons(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getCachedCraftIconCatalog(): CraftIconCatalog | null {
  return cachedCatalog;
}

export function getCraftIconSheetStatus(): CraftSheetStatus {
  return sheetStatus;
}

export function getVersionedCraftSheetUrl(catalog: CraftIconCatalog): string {
  const tag = catalog.sheet.sha256 ? `?v=${catalog.sheet.sha256.slice(0, 8)}` : '';
  return `${catalog.sheet.url}${tag}`;
}

export function preloadCraftIconSheet(catalog: CraftIconCatalog): void {
  if (typeof window === 'undefined' || typeof Image === 'undefined') return;
  if (sheetStatus === 'loaded' || sheetStatus === 'loading') return;
  sheetStatus = 'loading';
  emit();
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => {
    sheetStatus = 'loaded';
    emit();
  };
  img.onerror = () => {
    sheetStatus = 'error';
    emit();
  };
  img.src = getVersionedCraftSheetUrl(catalog);
}

export function loadCraftIconCatalog(): Promise<CraftIconCatalog | null> {
  if (cachedCatalog) {
    preloadCraftIconSheet(cachedCatalog);
    return Promise.resolve(cachedCatalog);
  }
  if (catalogPromise) return catalogPromise;
  if (typeof fetch !== 'function') return Promise.resolve(null);

  catalogPromise = fetch('/data/craft-icons/poe2.json')
    .then(async (res) => {
      if (!res.ok) return null;
      const data = (await res.json()) as CraftIconCatalog;
      if (!data || data.schemaVersion !== 1 || !data.sheet?.url || !data.icons) return null;
      cachedCatalog = data;
      preloadCraftIconSheet(data);
      emit();
      return data;
    })
    .catch(() => null)
    .finally(() => {
      if (!cachedCatalog) catalogPromise = null;
    });
  return catalogPromise;
}

export interface CraftIconTierVisual {
  tier: 'greater' | 'perfect';
  badge: 'II' | 'III';
}

const SHARED_ART_GREATER_RE = /^Greater(?:OrbofTransmutation|OrbofAugmentation|RegalOrb|ExaltedOrb|ChaosOrb)$/;
const SHARED_ART_PERFECT_RE = /^Perfect(?:OrbofTransmutation|OrbofAugmentation|RegalOrb|ExaltedOrb|ChaosOrb)$/;

/**
 * In PoE 2, Greater and Perfect core currency orbs share the base orb DDS art and distinguish
 * tier via an in-game glow/pip overlay. Return a subtle visual tier cue for those 10 orbs.
 */
export function getCraftIconTierVisual(materialId: string): CraftIconTierVisual | null {
  if (SHARED_ART_GREATER_RE.test(materialId)) return { tier: 'greater', badge: 'II' };
  if (SHARED_ART_PERFECT_RE.test(materialId)) return { tier: 'perfect', badge: 'III' };
  return null;
}

export function resolveCraftIconSprite(
  catalog: CraftIconCatalog | null,
  materialId: string | undefined,
): { sheetUrl: string; sheetW: number; sheetH: number; tuple: CraftIconTuple } | null {
  if (!catalog || !materialId) return null;
  const tuple = catalog.icons[materialId];
  if (!tuple) return null;
  return {
    sheetUrl: getVersionedCraftSheetUrl(catalog),
    sheetW: catalog.sheet.w,
    sheetH: catalog.sheet.h,
    tuple,
  };
}

import type { GameId } from '@webpob/core';
import { fetchVersionedDataJson, loadDataManifest } from './manifestResolver.js';

export type ItemModPoolId =
  | 'item'
  | 'corrupted'
  | 'desecrated'
  | 'bloodforged'
  | 'jewel'
  | 'flask'
  | 'charm'
  | 'essence'
  | 'alloy'
  | 'cultivated'
  | 'limb'
  | 'influence'
  | 'crafted'
  | 'veiled'
  | 'delve'
  | 'eldritch_exarch'
  | 'eldritch_eater'
  | 'synthesised'
  | 'abyss_jewel'
  | 'cluster_jewel'
  | 'tincture';

export type EssenceTierId = 'lesser' | 'normal' | 'greater' | 'perfect' | 'corrupted';

export interface CompactItemModEntry {
  id: string;
  p: ItemModPoolId;
  /** Optional multi-pool memberships when a modifier ID is shared across pools (e.g. `['flask', 'charm']`). */
  pools?: ItemModPoolId[];
  /** P = Prefix, S = Suffix, C = Corrupted Implicit, E = Exclusive / Essence */
  t: 'P' | 'S' | 'C' | 'E';
  /** Affix name (e.g. "of the Titan") */
  a?: string;
  /** Required item level */
  lv: number;
  /** Mutually exclusive mod group */
  g: string;
  /** Additional exclusion families shared across mod groups. */
  families?: string[];
  /** English stat lines with exact (min-max) roll ranges */
  s: string[];
  /** Simplified Chinese stat lines */
  sz?: string[];
  /** Traditional Chinese stat lines */
  stw?: string[];
  /** Non-zero item tag spawn weights */
  w: Record<string, number>;
  /**
   * Ordered `[tag, weight]` spawn table preserving `0`-weight exclusion tags
   * (first-match-wins against the item's active tags).
   */
  wk?: Array<[string, number]>;
  /** Dynamic runtime tags added to the item when this modifier is present (e.g. `no_cold_spell_mods`). */
  at?: string[];
  /** Mod tags (attribute, life, attack, caster, etc.) */
  tags?: string[];
  /** Official Trade2 stat IDs (e.g. "stat_4080418644") */
  th?: string[];
}

export interface CompactEssenceEntry {
  id: string;
  en: string;
  zh?: string;
  zhTw?: string;
  type: string;
  tier?: EssenceTierId;
  lv: number;
  /** Item class / slot -> mod ID in `mods` */
  mods: Record<string, string>;
}

export interface CompactItemModsPayload {
  game: GameId;
  schemaVersion: number;
  source: string;
  generatedAt: string;
  counts: Record<string, number>;
  mods: CompactItemModEntry[];
  essences: CompactEssenceEntry[];
}

export const OFFICIAL_ITEM_MODS_FILES: Partial<Record<GameId, string>> = {
  poe2: 'poe2-item-mods.json',
};

const registeredItemModsByGame: Record<GameId, CompactItemModEntry[]> = { poe1: [], poe2: [] };
const registeredEssencesByGame: Record<GameId, CompactEssenceEntry[]> = { poe1: [], poe2: [] };
const modByIdByGame: Record<GameId, Map<string, CompactItemModEntry>> = {
  poe1: new Map(),
  poe2: new Map(),
};
const loadedItemModsFlagByGame: Record<GameId, boolean> = { poe1: false, poe2: false };
const itemModsLoadPromiseByGame: Partial<Record<GameId, Promise<number>>> = {};

export function registerItemMods(payload: CompactItemModsPayload): number {
  const game: GameId = payload.game === 'poe1' ? 'poe1' : 'poe2';
  const mods = Array.isArray(payload.mods) ? payload.mods : [];
  const essences = Array.isArray(payload.essences) ? payload.essences : [];
  registeredItemModsByGame[game] = mods;
  registeredEssencesByGame[game] = essences;
  modByIdByGame[game] = new Map(mods.map((m) => [m.id, m]));
  loadedItemModsFlagByGame[game] = true;
  return mods.length;
}

export async function loadOfficialItemMods(game: GameId = 'poe2', basePath = '/data'): Promise<number> {
  if (loadedItemModsFlagByGame[game]) return registeredItemModsByGame[game].length;
  if (itemModsLoadPromiseByGame[game]) return itemModsLoadPromiseByGame[game]!;
  const promise = (async () => {
    const manifest = await loadDataManifest(basePath);
    const file = manifest?.games?.[game]?.itemMods ?? OFFICIAL_ITEM_MODS_FILES[game];
    if (!file) return 0;
    try {
      const payload = await fetchVersionedDataJson<CompactItemModsPayload>(basePath, file, manifest);
      return registerItemMods({ ...payload, game: payload.game ?? game });
    } catch {
      return 0;
    }
  })().finally(() => {
    itemModsLoadPromiseByGame[game] = undefined;
  });
  itemModsLoadPromiseByGame[game] = promise;
  return promise;
}

export function getItemModsForGame(game: GameId = 'poe2'): CompactItemModEntry[] {
  return registeredItemModsByGame[game];
}

export function getEssencesForGame(game: GameId = 'poe2'): CompactEssenceEntry[] {
  return registeredEssencesByGame[game];
}

export function getItemModById(id: string, game: GameId = 'poe2'): CompactItemModEntry | undefined {
  return modByIdByGame[game].get(id);
}

export interface ItemModFilterOptions {
  game?: GameId;
  pool?: ItemModPoolId | ItemModPoolId[];
  type?: 'P' | 'S' | 'C' | 'E';
  weightTags?: string[];
  maxLevel?: number;
}

/**
 * Evaluates GGG's ordered first-match-wins `weightKey` / `weightVal` table against
 * an item's active tag set (base tags + dynamic `addsTags` + `"default"`).
 * Falls back to unordered `mod.w` when `mod.wk` is absent.
 */
export function evaluateModSpawnTag(
  mod: CompactItemModEntry,
  activeItemTags: ReadonlySet<string> | readonly string[],
): { canSpawn: boolean; matchedTag?: string; rawWeight: number } {
  const tagSet = activeItemTags instanceof Set ? activeItemTags : new Set(activeItemTags);
  if (Array.isArray(mod.wk) && mod.wk.length > 0) {
    for (const [tag, weight] of mod.wk) {
      if (tag === 'default' || tagSet.has(tag)) {
        return { canSpawn: weight > 0, matchedTag: tag, rawWeight: weight };
      }
    }
    return { canSpawn: false, rawWeight: 0 };
  }
  for (const tag of tagSet) {
    const w = mod.w[tag];
    if (typeof w === 'number' && w > 0) {
      return { canSpawn: true, matchedTag: tag, rawWeight: w };
    }
  }
  return { canSpawn: false, rawWeight: 0 };
}

export function modBelongsToPool(
  mod: Pick<CompactItemModEntry, 'p' | 'pools'>,
  pool: ItemModPoolId | ReadonlySet<ItemModPoolId>,
): boolean {
  if (typeof pool === 'string') {
    return mod.p === pool || (Array.isArray(mod.pools) && mod.pools.includes(pool));
  }
  if (pool.has(mod.p)) return true;
  return Array.isArray(mod.pools) && mod.pools.some((member) => pool.has(member));
}

/** Group IDs and family IDs are separate namespaces in the upstream tables. */
export function addModExclusions(exclusions: Set<string>, group: string, families?: readonly string[]): void {
  if (group) exclusions.add(`group:${group}`);
  for (const family of families ?? []) exclusions.add(`family:${family}`);
}

export function hasModExclusion(exclusions: ReadonlySet<string>, group: string, families?: readonly string[]): boolean {
  return exclusions.size > 0 &&
    (exclusions.has(`group:${group}`) || Boolean(families?.some(family => exclusions.has(`family:${family}`))));
}

/**
 * Filters registered PoE 2 item mods by pool, affix kind (Prefix/Suffix/Corrupted),
 * spawn weight tags (evaluated first-match-wins via `wk` so 0-weight exclusions apply!), and item level.
 */
export function filterItemMods(opts: ItemModFilterOptions = {}): CompactItemModEntry[] {
  const game: GameId = opts.game ?? 'poe2';
  const pools = opts.pool ? (Array.isArray(opts.pool) ? new Set(opts.pool) : new Set([opts.pool])) : null;
  const tagSet = opts.weightTags && opts.weightTags.length > 0 ? new Set(opts.weightTags) : null;
  const maxLv = typeof opts.maxLevel === 'number' ? opts.maxLevel : Infinity;

  return registeredItemModsByGame[game].filter((m) => {
    if (pools && !modBelongsToPool(m, pools)) return false;
    if (opts.type && m.t !== opts.type) return false;
    if (m.lv > maxLv) return false;
    if (tagSet && !evaluateModSpawnTag(m, tagSet).canSpawn) return false;
    return true;
  });
}

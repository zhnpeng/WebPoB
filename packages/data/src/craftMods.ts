import type { EquipmentSlotId, GameId } from '@webpob/core';
import type { BaseItemStatsEntry } from './baseItems.js';
import { fetchVersionedDataJson, loadDataManifest } from './manifestResolver.js';

export type CraftModPoolId =
  | 'base'
  | 'abyss'
  | 'breach'
  | 'essence'
  | 'crafted'
  | 'influence'
  | 'corrupted';

export type CraftModKind = 'prefix' | 'suffix' | 'corrupted';

export interface CraftModTier {
  /** Upstream mod ID (e.g. "Strength8"). */
  id: string;
  /** 1 = strongest/highest-level tier (T1), 2 = T2, ... */
  tier: number;
  /** Required item level from upstream data. */
  ilvl: number;
  /** Stat template lines joined by '\n' if multi-line. */
  template: string;
  /** Optional affix name (e.g. "of the Titan", "Tyrannical"). */
  affix?: string;
  /** Optional tier-specific positive weight keys when narrower than the family's weight keys. */
  wk?: readonly string[];
  /** Optional tier-specific excluded weight keys (weightVal === 0 before a positive match). */
  ek?: readonly string[];
}

export interface CraftModFamily {
  /** Unique family id within this dataset: `${pool}:${kind}:${group}`. */
  id: string;
  pool: CraftModPoolId;
  kind: CraftModKind;
  /** Upstream mod group name (mutually exclusive group). */
  group: string;
  /** Allowed item weight tags (excluding "default"). */
  weightKeys: readonly string[];
  /** Optional excluded item weight tags (weightVal === 0 before a positive match). */
  excludeKeys?: readonly string[];
  /** Catalyst / semantic tags (e.g. ["life"], ["elemental", "fire", "resistance"]). */
  modTags: readonly string[];
  /** Ordered T1 (strongest / highest ilvl) -> Tn (weakest / lowest ilvl). */
  tiers: readonly CraftModTier[];
}

export interface CompactCraftModsPayload {
  game: GameId;
  version: string;
  families: CraftModFamily[];
}

export interface MatchedCraftAffix {
  family: CraftModFamily;
  tier: CraftModTier;
  /** Inferred 0..100 roll percentage along the matched tier's numeric range. */
  roll: number;
  crafted: boolean;
}

export const OFFICIAL_CRAFT_MODS_FILES: Record<GameId, string> = {
  poe1: 'poe1-craft-mods.json',
  poe2: 'poe2-craft-mods.json',
};

const POE2_POOLS: readonly CraftModPoolId[] = ['base', 'abyss', 'breach', 'essence', 'corrupted'];
const POE1_POOLS: readonly CraftModPoolId[] = ['base', 'crafted', 'essence', 'influence', 'corrupted'];

export function getAvailablePoolsForGame(game: GameId): readonly CraftModPoolId[] {
  return game === 'poe2' ? POE2_POOLS : POE1_POOLS;
}

const dynamicCraftMods: Record<GameId, CraftModFamily[]> = {
  poe1: [],
  poe2: [],
};
const loadedCraftModsFlag: Partial<Record<GameId, boolean>> = {};
const craftModsLoadPromises: Partial<Record<GameId, Promise<number>>> = {};

export function registerCraftMods(payload: CompactCraftModsPayload): number {
  dynamicCraftMods[payload.game] = Array.isArray(payload.families) ? payload.families : [];
  loadedCraftModsFlag[payload.game] = true;
  return dynamicCraftMods[payload.game].length;
}

export function hasOfficialCraftModsLoaded(game: GameId): boolean {
  return Boolean(loadedCraftModsFlag[game]);
}

export function getCraftModsForGame(game: GameId): readonly CraftModFamily[] {
  return dynamicCraftMods[game];
}

export async function loadOfficialCraftMods(game: GameId, basePath = '/data'): Promise<number> {
  if (loadedCraftModsFlag[game]) return dynamicCraftMods[game].length;
  if (craftModsLoadPromises[game]) return craftModsLoadPromises[game]!;
  const promise = (async () => {
    const manifest = await loadDataManifest(basePath);
    const file = manifest?.games?.[game]?.craftMods ?? OFFICIAL_CRAFT_MODS_FILES[game];
    try {
      const payload = await fetchVersionedDataJson<CompactCraftModsPayload>(basePath, file, manifest);
      return registerCraftMods(payload);
    } catch {
      return 0;
    }
  })().finally(() => {
    delete craftModsLoadPromises[game];
  });
  craftModsLoadPromises[game] = promise;
  return promise;
}

export function queryCraftModFamilies(opts: {
  game: GameId;
  slot: EquipmentSlotId;
  baseEntry?: BaseItemStatsEntry;
  kind: CraftModKind;
  pool?: CraftModPoolId | 'all';
}): CraftModFamily[] {
  const { game, kind, pool = 'all' } = opts;
  return dynamicCraftMods[game].filter(
    (f) => f.kind === kind && (pool === 'all' || f.pool === pool),
  );
}

export function matchItemModLineToCraftFamily(
  _line: string,
  _opts: {
    game: GameId;
    slot: EquipmentSlotId;
    baseEntry?: BaseItemStatsEntry;
    kind?: CraftModKind;
  },
): MatchedCraftAffix | null {
  return null;
}

import type { EquipmentSlotId, GameId } from '@webpob/core';
import type { BaseItemStatsEntry } from './baseItems.js';
import { getFallbackCraftTagsForSlot } from './baseItems.js';
import { fetchVersionedDataJson, loadDataManifest } from './manifestResolver.js';

export type CraftModPoolId =
  | 'base'
  | 'abyss'
  | 'bloodmarked'
  | 'breach'
  | 'essence'
  | 'alloy'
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
  fractured?: boolean;
  /** Zero-based template lines that continue the preceding stat sentence. */
  softWraps?: readonly number[];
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
  implicitMods?: Record<string, { template: string; tags: string[] }>;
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

const POE2_POOLS: readonly CraftModPoolId[] = ['base', 'abyss', 'breach', 'essence', 'alloy', 'bloodmarked', 'corrupted'];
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
const implicitMods: Partial<Record<GameId, CompactCraftModsPayload['implicitMods']>> = {};

export function getImplicitModById(game: GameId, id: string) {
  const entries = implicitMods[game];
  return entries && Object.hasOwn(entries, id) ? entries[id] : undefined;
}

const craftModTemplates: Partial<Record<GameId, Map<string, string>>> = {};

export function registerCraftMods(payload: CompactCraftModsPayload): number {
  dynamicCraftMods[payload.game] = Array.isArray(payload.families) ? payload.families : [];
  implicitMods[payload.game] = payload.implicitMods;
  delete craftModTemplates[payload.game];
  loadedCraftModsFlag[payload.game] = true;
  return dynamicCraftMods[payload.game].length;
}

/** Looks up an upstream mod ID in the currently registered game dataset. */
export function getCraftModTemplateById(game: GameId, modId: string): string | undefined {
  const templates = craftModTemplates[game] ??= new Map(dynamicCraftMods[game]
    .flatMap(family => family.tiers.map(tier => [tier.id, tier.template] as const)));
  return templates.get(modId);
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

function resolveActiveCraftTags(opts: {
  game: GameId;
  slot: EquipmentSlotId;
  baseEntry?: BaseItemStatsEntry;
}): Set<string> {
  const isPoe2TrapType = opts.game === 'poe2' &&
    (opts.baseEntry?.itemType === 'Trap' || opts.baseEntry?.itemType === 'TrapTool');
  const isPoe2BowOrCrossbowType = opts.game === 'poe2' &&
    (opts.baseEntry?.itemType === 'Bow' || opts.baseEntry?.itemType === 'Crossbow');
  const active = new Set(
    opts.baseEntry?.craftTags?.length
      ? opts.baseEntry.craftTags
      : isPoe2TrapType
        ? ['trap', 'trap_tool', 'weapon', 'two_hand_weapon', 'twohand', 'ranged']
        : isPoe2BowOrCrossbowType
          ? [opts.baseEntry!.itemType!.toLowerCase()]
          : getFallbackCraftTagsForSlot(opts.slot, opts.game),
  );
  // Official PoE 2 1.0.0.1 Traps (ItemClass=TrapTool, AbstractTrapTool) are
  // two-handed ranged martial weapons. Normalize legacy one_hand_weapon tags
  // when present so Trap bases match their official 1.0 TwoHand/ranged/trap
  // affix & Essence pools without leaking melee or 1H-only modifiers.
  if (opts.game === 'poe2' && (isPoe2TrapType || active.has('trap') || active.has('trap_tool'))) {
    active.delete('one_hand_weapon');
    active.delete('onehand');
    active.add('trap');
    active.add('weapon');
    active.add('two_hand_weapon');
    active.add('twohand');
    active.add('ranged');
  }
  // Bows and Crossbows share the ranged two-handed weights even when an
  // incomplete base contract omits them or carries stale one-handed tags.
  // Broad slot fallback tags include both classes; only infer a ranged class
  // from tags supplied by an actual base, preserving generic weapon queries.
  if (opts.game === 'poe2' && (isPoe2BowOrCrossbowType ||
      (opts.baseEntry?.craftTags?.length && (active.has('bow') || active.has('crossbow'))))) {
    active.delete('one_hand_weapon');
    active.delete('onehand');
    active.add('weapon');
    active.add('two_hand_weapon');
    active.add('twohand');
    active.add('ranged');
  }
  return active;
}

export function queryCraftModFamilies(opts: {
  game: GameId;
  slot: EquipmentSlotId;
  baseEntry?: BaseItemStatsEntry;
  kind: CraftModKind;
  pool?: CraftModPoolId | 'all';
}): CraftModFamily[] {
  const { game, kind, pool = 'all' } = opts;
  const active = resolveActiveCraftTags(opts);
  const eligible = (wk: readonly string[], ek: readonly string[] = []) =>
    wk.some(k => active.has(k)) && !ek.some(k => active.has(k));
  return dynamicCraftMods[game].filter(f => f.kind === kind && (pool === 'all' || f.pool === pool))
    .flatMap(f => {
      // Family exclusions are the intersection across tiers; overrides carry
      // each tier's exact restrictions (including an explicit empty array).
      if (!eligible(f.weightKeys, f.excludeKeys)) return [];
      const seen = new Set<string>();
      const tiers = f.tiers.filter(t => {
        if (!eligible(t.wk ?? f.weightKeys, t.ek ?? f.excludeKeys) || seen.has(t.template)) return false;
        seen.add(t.template);
        return true;
      })
        .map((t, i) => ({ ...t, tier: i + 1 }));
      return tiers.length ? [{ ...f, tiers }] : [];
    }).sort((a, b) => a.group.localeCompare(b.group) || a.id.localeCompare(b.id));
}

const NUMERIC_TOKEN = /\(([+-]?\d*\.?\d+)\s*-\s*([+-]?\d*\.?\d+)\)|([+-]?\d*\.?\d+)/g;
function numericPattern(text: string): { skeleton: string; lineCount: number; ranges: [number, number][] } {
  const ranges: [number, number][] = [];
  const statLines = text
    .replace(/<[a-z_]+>\{([^}]+)\}/gi, '$1')
    .replace(/\[(?:[^\]|]+\|)?([^\]]+)\]/g, '$1')
    .split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const skeleton = statLines.map(line => line
    .replace(NUMERIC_TOKEN, (_all, low: string | undefined, high: string | undefined, fixed: string | undefined) => {
      ranges.push(low !== undefined ? [Number(low), Number(high)] : [Number(fixed), Number(fixed)]);
      return '#';
    }).replace(/[+-](?=#)/g, '').replace(/\s+/g, ' ').toLowerCase()).join('\n');
  return { skeleton, lineCount: statLines.length, ranges };
}

export function matchItemModLineToCraftFamily(
  line: string,
  opts: {
    game: GameId;
    slot: EquipmentSlotId;
    baseEntry?: BaseItemStatsEntry;
    kind?: CraftModKind;
  },
): MatchedCraftAffix | null {
  const crafted = /\{crafted\}/i.test(line);
  const desecrated = /\{desecrated\}/i.test(line);
  const parsed = numericPattern(line.replace(/\{[^}]*\}/g, '').trim());
  const kinds: CraftModKind[] = opts.kind ? [opts.kind] : ['prefix', 'suffix'];
  let best: { result: MatchedCraftAffix; distance: number; preference: number } | undefined;
  for (const kind of kinds) {
    for (const family of queryCraftModFamilies({ ...opts, kind })) {
      const preference = crafted ? (family.pool === 'crafted' ? 0 : 1)
        : desecrated ? (family.pool === 'abyss' || family.pool === 'breach' ? 0 : 1)
        : kind === 'corrupted' ? (family.pool === 'corrupted' ? 0 : 1)
        : family.pool === 'base' ? 0 : 1;
      for (const tier of family.tiers) {
        let candidate = numericPattern(tier.template);
        const { softWraps } = tier;
        if (softWraps?.length && parsed.lineCount < candidate.lineCount) {
          const [first, ...rest] = tier.template.split('\n');
          const unwrapped = rest.reduce((text, stat, index) =>
            text + (softWraps.includes(index + 1) ? ' ' : '\n') + stat.trim(), first!);
          candidate = numericPattern(unwrapped);
        }
        if (candidate.lineCount !== parsed.lineCount ||
            candidate.skeleton !== parsed.skeleton || candidate.ranges.length !== parsed.ranges.length) continue;
        let distance = 0;
        const positions: number[] = [];
        for (let i = 0; i < candidate.ranges.length; i++) {
          const [a, b] = candidate.ranges[i]!;
          const min = Math.min(a, b), max = Math.max(a, b);
          const [actualLow, actualHigh] = parsed.ranges[i]!;
          const actual = (actualLow + actualHigh) / 2;
          distance += Math.max(0, min - actualLow, actualHigh - max) / Math.max(1, max - min);
          if (a !== b) positions.push((actual - a) / (b - a));
        }
        if (!best || preference < best.preference || (preference === best.preference && distance < best.distance)) {
          const roll = positions.length ? Math.max(0, Math.min(100, positions.reduce((a, b) => a + b, 0) / positions.length * 100)) : 50;
          best = { result: { family, tier, roll, crafted }, distance, preference };
        }
      }
    }
  }
  return best?.result ?? null;
}

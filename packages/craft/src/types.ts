import type { EquipmentSlotId } from '@webpob/core';
import type {
  BaseItemStatsEntry,
  CompactEssenceEntry,
  CompactItemModEntry,
  CraftMetaPayload,
  ItemModPoolId,
  ModWeightConfidence,
} from '@webpob/data';

/** Uniform `[0, 1)` pseudo-random generator function. */
export type CraftRng = () => number;

/** Deterministic Mulberry32 PRNG for reproducible crafting unit tests & batch simulations. */
export function createSeededRng(seed: number): CraftRng {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface CraftDataContext {
  bases: Record<string, BaseItemStatsEntry>;
  mods: CompactItemModEntry[];
  modById: ReadonlyMap<string, CompactItemModEntry>;
  essences: CompactEssenceEntry[];
  essenceById: ReadonlyMap<string, CompactEssenceEntry>;
  meta: CraftMetaPayload;
}

export interface CraftedAffixInstance {
  uid: string;
  modId: string;
  pool: ItemModPoolId;
  side: 'P' | 'S';
  group: string;
  level: number;
  /** 1 = T1 (best tier for this base), 2 = T2, etc. */
  tierRank?: number;
  affixName?: string;
  /** Rolled numeric values corresponding to `(min-max)` tokens in `mod.s`. */
  rolls: number[];
  enLines: string[];
  zhLines: string[];
  zhTwLines: string[];
  isFractured?: boolean;
  isDesecrated?: boolean;
  isCrafted?: boolean;
  isBloodforged?: boolean;
  isMarkOfAbyssalLord?: boolean;
  /** Applied Forgemark / Upgrading Forgemark / Bloodmark waiting for Reforging Bench reveal. */
  forgemark?: {
    markId: string;
    kind: 'forgemark' | 'upgrading_forgemark' | 'bloodmark';
    minLevel: number;
    bloodforgedFaction?: 'karui' | 'ezomyte' | 'maraketh' | 'vampire';
  };
  /** Per-modifier Sanctification multiplier in `[0.78, 1.22]` when item is Sanctified. */
  sanctifiedMultiplier?: number;
  addsTags?: string[];
  modTags?: string[];
}

export interface PendingDesecrationState {
  boneId: string;
  side: 'P' | 'S';
  minLevel: number;
  desecrationTag?: string;
  /** True when replacing Mark of the Abyssal Lord (guarantees higher-tier reveal). */
  upgradedFromMark?: boolean;
  /** Populated once the user triggers Well of Souls Reveal (up to 3 distinct-family options). */
  revealedChoices?: CraftedAffixInstance[];
  rerollsRemaining: number;
}

export interface CraftingItemState {
  id: string;
  name: string;
  baseName: string;
  itemClass: string;
  subType?: string;
  slotType: EquipmentSlotId | 'Any';
  itemLevel: number;
  rarity: 'NORMAL' | 'MAGIC' | 'RARE';
  quality: number;
  catalystId?: string;
  catalystTag?: string;
  catalystQuality: number;
  socketLimit: number;
  socketCount: number;
  runes: string[];
  implicits: string[];
  prefixes: CraftedAffixInstance[];
  suffixes: CraftedAffixInstance[];
  prefixLimitBonus: number;
  suffixLimitBonus: number;
  craftedLimitBonus: number;
  pendingDesecration?: PendingDesecrationState;
  /** Additional unrevealed desecrated modifiers (e.g. from Omen of Putrefaction). */
  pendingDesecrations?: PendingDesecrationState[];
  corrupted?: boolean;
  corruptedImplicits?: string[];
  sanctified?: boolean;
  /** Number of times a Jewel has undergone Unstable Desecration (escalating destruction risk). */
  unstableDesecrationCount?: number;
  /** True if the item was destroyed (e.g. Unstable Desecration failure). */
  destroyed?: boolean;
}

export interface CandidateTierProbability {
  mod: CompactItemModEntry;
  side: 'P' | 'S';
  /** 1 = T1 (highest required level on this base), 2 = T2, ... */
  tierRank: number;
  baseWeight: number;
  effectiveWeight: number;
  /** Probability within the entire eligible pool `[0..1]`. */
  probability: number;
  /** Conditional probability within this modifier family `[0..1]`. */
  subProbability: number;
  confidence: ModWeightConfidence;
}

export interface MotherAffixGroup {
  group: string;
  side: 'P' | 'S';
  totalWeight: number;
  /** Probability of rolling ANY tier in this modifier family `[0..1]`. */
  motherProbability: number;
  confidence: ModWeightConfidence;
  /** Tiers ordered from T1 (best) down to lowest tier. */
  tiers: CandidateTierProbability[];
}

export interface PoolProbabilityReport {
  pool: ItemModPoolId;
  totalWeight: number;
  prefixWeight: number;
  suffixWeight: number;
  prefixProbability: number;
  suffixProbability: number;
  prefixGroups: MotherAffixGroup[];
  suffixGroups: MotherAffixGroup[];
}

export type CraftActionPayload =
  | { kind: 'currency'; id: string }
  | { kind: 'essence'; id: string }
  | { kind: 'bone'; id: string }
  | { kind: 'reveal' }
  | { kind: 'reroll_reveal' }
  | { kind: 'pick_reveal'; choiceIndex: number }
  | { kind: 'catalyst'; id: string; amount?: number }
  | { kind: 'flux'; id: string }
  | { kind: 'mark'; id: string; targetUid: string }
  | { kind: 'reforge_marks' }
  | { kind: 'alloy'; modId: string }
  | { kind: 'verisium'; targetBaseName: string };

export interface CraftValidationResult {
  valid: boolean;
  reasonCode?: string;
  reasonEn?: string;
  reasonZh?: string;
  reasonZhTw?: string;
  consumedOmenIds: string[];
}

export interface CraftExecutionResult {
  ok: boolean;
  nextState: CraftingItemState;
  validation: CraftValidationResult;
  /** Remaining active omen IDs after consuming used omens. */
  remainingOmenIds: string[];
  /** Human-readable trilingual log summary of what happened. */
  logEn: string;
  logZh: string;
  logZhTw: string;
  addedAffixes: CraftedAffixInstance[];
  removedAffixes: CraftedAffixInstance[];
  consumedMaterials: Record<string, number>;
}

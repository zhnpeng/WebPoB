import type { EquipmentSlotId, Item } from '@webpob/core';
import type {
  BaseItemStatsEntry,
  CompactEssenceEntry,
  CompactItemModEntry,
  CraftMetaPayload,
  ItemModPoolId,
} from '@webpob/data';
import type { CraftRng, PoolProbabilityReport } from '../types.js';

export type Poe1InfluenceType =
  | 'shaper'
  | 'elder'
  | 'crusader'
  | 'warlord'
  | 'hunter'
  | 'redeemer';

export type Poe1ConquerorInfluence = 'crusader' | 'warlord' | 'hunter' | 'redeemer';

export type Poe1EldritchTier = 1 | 2 | 3 | 4 | 5 | 6;

export type Poe1HarvestTag =
  | 'life'
  | 'defences'
  | 'physical'
  | 'fire'
  | 'cold'
  | 'lightning'
  | 'chaos'
  | 'attack'
  | 'caster'
  | 'speed'
  | 'critical';

export type Poe1CurrencyId =
  | 'transmute'
  | 'augment'
  | 'alteration'
  | 'regal'
  | 'alchemy'
  | 'scour'
  | 'chaos'
  | 'exalt'
  | 'annul'
  | 'divine'
  | 'blessed'
  | 'fracture'
  | 'vaal'
  | 'veiled_orb';

export type Poe1EldritchCurrencyId =
  | 'eldritch_chaos'
  | 'eldritch_exalt'
  | 'eldritch_annul'
  | 'orb_of_conflict';

export interface Poe1FossilDef {
  id: string;
  en: string;
  zh: string;
  zhTw: string;
  moreTags: string[];
  noTags: string[];
  moreMultiplier: number;
  descEn: string;
  descZh: string;
  descZhTw: string;
}

export interface Poe1EldritchImplicit {
  modId: string;
  kind: 'exarch' | 'eater';
  tier: Poe1EldritchTier;
  /** True when imported from untagged text whose roll matches multiple Eldritch tiers. */
  tierAmbiguous?: boolean;
  /** Distinct candidate tiers matched when `tierAmbiguous` is true. */
  candidateTiers?: Poe1EldritchTier[];
  group: string;
  enLines: string[];
  zhLines: string[];
  zhTwLines: string[];
  rolls: number[];
}

export interface Poe1CraftAffix {
  uid: string;
  modId: string;
  pool: ItemModPoolId;
  side: 'P' | 'S';
  group: string;
  level: number;
  tierRank?: number;
  affixName?: string;
  rolls: number[];
  enLines: string[];
  zhLines: string[];
  zhTwLines: string[];
  isFractured?: boolean;
  isCrafted?: boolean;
  isVeiled?: boolean;
  isEssence?: boolean;
  isInfluence?: Poe1InfluenceType;
  addsTags?: string[];
  modTags?: string[];
}

export interface Poe1CraftingItemState {
  id: string;
  name: string;
  baseName: string;
  itemClass: string;
  subType?: string;
  slotType: EquipmentSlotId | 'Any';
  itemLevel: number;
  rarity: 'NORMAL' | 'MAGIC' | 'RARE';
  quality: number;
  influences: Poe1InfluenceType[];
  implicits: string[];
  corruptedImplicits?: string[];
  exarchImplicit?: Poe1EldritchImplicit;
  eaterImplicit?: Poe1EldritchImplicit;
  prefixes: Poe1CraftAffix[];
  suffixes: Poe1CraftAffix[];
  pendingVeiled?: {
    side: 'P' | 'S';
    choices: Poe1CraftAffix[];
  };
  corrupted?: boolean;
  mirrored?: boolean;
  synthesised?: boolean;
  fracturedItem?: boolean;
}

export interface Poe1CraftDataContext {
  bases: Record<string, BaseItemStatsEntry>;
  mods: CompactItemModEntry[];
  modById: ReadonlyMap<string, CompactItemModEntry>;
  essences: CompactEssenceEntry[];
  essenceById: ReadonlyMap<string, CompactEssenceEntry>;
  meta: CraftMetaPayload;
}

export type Poe1CraftActionPayload =
  | { kind: 'currency'; id: Poe1CurrencyId }
  | { kind: 'essence'; id: string }
  | { kind: 'fossil'; fossilIds: string[] }
  | { kind: 'harvest'; mode: 'reforge' | 'reforge_more_likely' | 'augment'; tag: Poe1HarvestTag }
  | { kind: 'bench_craft'; modId: string }
  | { kind: 'remove_crafted' }
  | { kind: 'eldritch_implicit'; kindType: 'exarch' | 'eater'; tier: 1 | 2 | 3 | 4 }
  | { kind: 'eldritch_currency'; id: Poe1EldritchCurrencyId }
  | { kind: 'pick_veiled'; choiceIndex: number }
  | { kind: 'conqueror_exalt'; influence: Poe1ConquerorInfluence }
  | { kind: 'set_influences'; influences: Poe1InfluenceType[] }
  | { kind: 'sandbox_add_mod'; modId: string; side: 'P' | 'S'; tierRank?: number }
  | { kind: 'sandbox_remove_mod'; uid: string }
  | { kind: 'sandbox_toggle_fracture'; uid: string };

export interface Poe1CraftValidationResult {
  valid: boolean;
  reasonCode?: string;
  reasonEn?: string;
  reasonZh?: string;
  reasonZhTw?: string;
}

export interface Poe1CraftExecutionResult {
  ok: boolean;
  nextState: Poe1CraftingItemState;
  validation: Poe1CraftValidationResult;
  logEn: string;
  logZh: string;
  logZhTw: string;
  addedAffixes: Poe1CraftAffix[];
  removedAffixes: Poe1CraftAffix[];
  consumedMaterials: Record<string, number>;
}

export interface Poe1PoolQueryOptions {
  pool?: ItemModPoolId;
  allowedSides?: Array<'P' | 'S'>;
  ignoreSlotCapacity?: boolean;
  fossilIds?: readonly string[];
  requiredTag?: string;
  /** Respect active bench metamods (`Cannot roll Attack/Caster`). Defaults to true. */
  respectMetamods?: boolean;
}

export interface Poe1BlankItemOptions {
  itemLevel?: number;
  rarity?: 'NORMAL' | 'MAGIC' | 'RARE';
  slotType?: EquipmentSlotId | 'Any';
  influences?: Poe1InfluenceType[];
}

export type Poe1CraftEngineFn = {
  buildPoe1CraftDataContext: () => Poe1CraftDataContext | null;
  createBlankPoe1CraftingItem: (
    baseName: string,
    ctx: Poe1CraftDataContext,
    opts?: Poe1BlankItemOptions,
  ) => Poe1CraftingItemState;
  importCoreItemToPoe1Crafting: (item: Item, ctx: Poe1CraftDataContext) => Poe1CraftingItemState;
  exportPoe1CraftingItemToCore: (state: Poe1CraftingItemState) => Item;
  computePoe1PoolProbabilities: (
    state: Poe1CraftingItemState,
    ctx: Poe1CraftDataContext,
    opts?: Poe1PoolQueryOptions,
  ) => PoolProbabilityReport;
  listPoe1BenchCrafts: (state: Poe1CraftingItemState, ctx: Poe1CraftDataContext) => CompactItemModEntry[];
  validatePoe1CraftAction: (
    state: Poe1CraftingItemState,
    action: Poe1CraftActionPayload,
    ctx: Poe1CraftDataContext,
  ) => Poe1CraftValidationResult;
  applyPoe1CraftAction: (
    state: Poe1CraftingItemState,
    action: Poe1CraftActionPayload,
    ctx: Poe1CraftDataContext,
    rng?: CraftRng,
  ) => Poe1CraftExecutionResult;
};

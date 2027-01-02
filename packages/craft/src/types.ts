import type { EquipmentSlotId, Item } from '@webpob/core';
import type {
  BaseItemStatsEntry,
  CompactEssenceEntry,
  CompactItemModEntry,
  CompactUniqueEntry,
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
  /** Optional pre-indexed modifier lists by pool (`poolResolver` also lazily caches by `mods` array). */
  modsByPool?: ReadonlyMap<ItemModPoolId, readonly CompactItemModEntry[]>;
  /** Optional snapshot for standalone simulations. Otherwise use the loaded PoE 2 catalog. */
  uniques?: readonly CompactUniqueEntry[];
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
  isEssence?: boolean;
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
  beforeSanctification?: Pick<CraftedAffixInstance, 'rolls' | 'enLines' | 'zhLines' | 'zhTwLines'>;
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

export interface UniqueCraftModLine {
  template: string;
  line: string;
  range?: number;
  /** Independent ratios when an imported modifier has multiple numeric ranges. */
  ranges?: number[];
  corruptedMultiplier?: number;
  sanctifiedMultiplier?: number;
  modTags?: string[];
  isMutated?: boolean;
  unmutatable?: boolean;
  cultivatedModId?: string;
  /** Index in the selected variant's original explicit modifiers, before multi-line replacements. */
  baselineIndex?: number;
  unscalable?: boolean;
}

/** Optional editor metadata alongside the codec's original PoB roll. */
export interface UniqueModProvenance {
  cultivatedModId?: string;
  baselineIndex?: number;
  corruptionSource?: {
    body: string;
    range?: number | number[];
    resolved: string;
    catalyst?: string;
    catalystQuality?: number;
  };
}

export interface CraftingItemState {
  id: string;
  name: string;
  baseName: string;
  itemClass: string;
  subType?: string;
  slotType: EquipmentSlotId | 'Any';
  itemLevel: number;
  rarity: 'NORMAL' | 'MAGIC' | 'RARE' | 'UNIQUE';
  uniqueName?: string;
  variantId?: string;
  uniqueNameZh?: string;
  uniqueNameZhTw?: string;
  uniqueImplicits?: UniqueCraftModLine[];
  uniqueExplicits?: UniqueCraftModLine[];
  uniqueProperties?: Pick<Item, 'variant' | 'selectedVariant' | 'variantAlts' | 'league' | 'spiritBase'
    | 'charmSlots' | 'grantedSkills' | 'levelReq' | 'baseNameZh' | 'baseNameZhTw'>;
  baseSocketMax?: number;
  corruptedBonusSockets?: number;
  doubleCorrupted?: boolean;
  corruptedImplicitGroups?: string[];
  corruptedImplicitFamilies?: string[];
  quality: number;
  catalystId?: string;
  catalystTag?: string;
  catalystQuality: number;
  socketLimit: number;
  socketCount: number;
  /** Open augment sockets to restore when the jewel conversion is removed. */
  socketsBeforeConversion?: number;
  jewelSocketLimit?: number;
  jewelSocketCount?: number;
  baseTypeId?: string;
  runes: string[];
  /** Irreversible runes (e.g. Aldur elemental conversion runes) that cannot be removed once socketed. */
  lockedRunes?: string[];
  /** Optional Amulet Anoint notable allocation (`Allocates <Notable>`). */
  anoint?: {
    passiveId: string;
    en: string;
    zh: string;
    zhTw: string;
    oils?: string[];
  };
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
  | { kind: 'verisium'; targetBaseName: string }
  | { kind: 'double_corrupt' }
  | { kind: 'sanctify' }
  | { kind: 'uncorrupt' }
  | { kind: 'artificer_max' }
  | { kind: 'replace_rune'; index: number; runeName: string }
  | { kind: 'socket_rune'; runeName: string; fillAll?: boolean }
  | { kind: 'unsocket_rune'; index: number }
  | { kind: 'anoint'; passiveId: string; en: string; zh: string; zhTw: string; oils?: string[] }
  | { kind: 'vaal_infuser' };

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

/* ========================= Phase 1 & Phase 2 Shared Contracts ========================= */

export type CraftRuneSlotCategory = 'weapon' | 'caster' | 'armour' | 'one_hand_mace';

export interface CraftRuneDef {
  id: string;
  en: string;
  zh: string;
  zhTw: string;
  classes: CraftRuneSlotCategory[];
  effectEn: string;
  effectZh: string;
  effectZhTw: string;
  irreversible?: boolean;
  limit?: number;
  kind?: string;
  category: 'craft_rule' | 'elemental_convert' | 'combat';
}

export type HinekoraPreviewActionId =
  | 'fracture'
  | 'vaal'
  | 'double_corrupt'
  | 'sanctify'
  | 'vaal_cultivate'
  | 'vaal_infuser'
  | 'chaos'
  | 'greater_chaos'
  | 'perfect_chaos'
  | 'annul'
  | 'exalt'
  | 'greater_exalt'
  | 'perfect_exalt'
  | 'divine';

export interface HinekoraPreviewOutcome {
  actionId: HinekoraPreviewActionId;
  labelEn: string;
  labelZh: string;
  labelZhTw: string;
  valid: boolean;
  risk: 'safe' | 'medium' | 'high' | 'brick';
  summaryEn: string;
  summaryZh: string;
  summaryZhTw: string;
  nextState?: CraftingItemState;
  actionPayload: CraftActionPayload;
}

export interface RecombineInput {
  itemA: CraftingItemState;
  itemB: CraftingItemState;
  selectedAUids: string[];
  selectedBUids: string[];
  chosenBase?: 'A' | 'B';
  /** When true, applies Omen of Recombination (Lucky roll: 1 - (1 - p)^2). */
  useLuckyOmen?: boolean;
  /** When true, picks base A or B uniformly at random (50/50) instead of fixing chosenBase. */
  randomBase?: boolean;
}

export interface RecombinePreview {
  valid: boolean;
  reasonEn?: string;
  reasonZh?: string;
  reasonZhTw?: string;
  successProbability: number;
  baseSuccessProbability?: number;
  luckyApplied?: boolean;
  expectedCostNoteEn: string;
  expectedCostNoteZh: string;
  expectedCostNoteZhTw: string;
  selectedCount: number;
  prefixCount: number;
  suffixCount: number;
}

export interface RecombineExecutionResult {
  ok: boolean;
  succeeded: boolean;
  successProbability: number;
  chosenBase?: 'A' | 'B';
  consumedMaterials?: Record<string, number>;
  resultItem?: CraftingItemState;
  logEn: string;
  logZh: string;
  logZhTw: string;
}

export interface CraftFlexibleTargetGroup {
  id: string;
  side: 'P' | 'S';
  groups: string[];
  minCount: number;
  maxTierRank: number;
  labelEn: string;
  labelZh: string;
  labelZhTw: string;
}

export interface IlvlBreakpointAnalysis {
  itemLevel: number;
  feasible: boolean;
  usesUpgradingForgemark: boolean;
  targetWeightPct: number;
  relativeEfficiencyVs82: number;
  excludedPollutantCount: number;
  excludedHighlightsEn: string[];
  excludedHighlightsZh: string[];
  excludedHighlightsZhTw: string[];
  unlockedCheapToolsEn: string[];
  unlockedCheapToolsZh: string[];
  unlockedCheapToolsZhTw: string[];
  isRecommended: boolean;
  /** True when this item level corresponds to a target-affix tier unlock cutoff. */
  isUnlockedTierCutoff?: boolean;
  /** Optional MDP expected route cost (in Ex) when cost-ranked across top feasible breakpoints. */
  expectedCostEx?: number;
  noteEn: string;
  noteZh: string;
  noteZhTw: string;
}

export interface CraftMonteCarloBin {
  minEx: number;
  maxEx: number;
  count: number;
  pct: number;
}

export interface CraftMonteCarloOptions {
  trials?: number;
  seed?: number;
  mode?: 'compressed' | 'concrete';
  maxStepsPerTrial?: number;
}

export interface CraftMonteCarloReport {
  strategyId: string;
  mode: 'compressed' | 'concrete';
  trials: number;
  completedTrials: number;
  truncatedTrials: number;
  meanCostEx: number;
  p10CostEx: number;
  p25CostEx: number;
  p50CostEx: number;
  p75CostEx: number;
  p90CostEx: number;
  p95CostEx: number;
  p99CostEx: number;
  minCostEx: number;
  maxCostEx: number;
  avgActions: number;
  avgResets: number;
  brickRate: number;
  histogram: CraftMonteCarloBin[];
}

export type CraftEconomyPresetId = 'mid_league' | 'league_start' | 'cn_server' | 'ssf';

export interface CraftEconomyPreset {
  id: CraftEconomyPresetId;
  labelEn: string;
  labelZh: string;
  labelZhTw: string;
  descEn: string;
  descZh: string;
  descZhTw: string;
  divineToExalt: number;
  whiteBaseCost: number;
  fracturedBaseCost: number;
  materialMultipliers: Record<string, number>;
  materialOverrides: Record<string, number>;
}

export interface IlvlOptimizationReport {
  baseName: string;
  currentIlvl: number;
  recommendedIlvl: number;
  summaryEn: string;
  summaryZh: string;
  summaryZhTw: string;
  breakpoints: IlvlBreakpointAnalysis[];
}

export interface CraftDecisionTreeBranch {
  id: string;
  outcome: 'hit' | 'partial' | 'miss' | 'stop_loss';
  probability: number;
  labelEn: string;
  labelZh: string;
  labelZhTw: string;
  nextNode?: CraftDecisionTreeNode;
}

export interface CraftDecisionTreeNode {
  id: string;
  stateKey: string;
  depth: number;
  titleEn: string;
  titleZh: string;
  titleZhTw: string;
  actionLabelEn: string;
  actionLabelZh: string;
  actionLabelZhTw: string;
  actionKind?: string;
  materialIds: string[];
  attemptCostEx: number;
  expectedRemainingCostEx: number;
  isGoal?: boolean;
  stopLossWarningEn?: string;
  stopLossWarningZh?: string;
  stopLossWarningZhTw?: string;
  branches: CraftDecisionTreeBranch[];
}

export type CraftFormulaSlot =
  | 'Amulet'
  | 'Ring'
  | 'Weapon'
  | 'Boots'
  | 'Helmet'
  | 'BodyArmour'
  | 'Gloves'
  | 'Belt'
  | 'Shield'
  | 'Quiver'
  | 'Jewel';
export type CraftFormulaArchetype = 'all' | 'caster' | 'melee' | 'bow_crossbow' | 'minion' | 'es_defense';
export type CraftFormulaBudgetTier = 'starter' | 'midgame' | 'endgame';

export interface CraftFormulaStep {
  stepNo: number;
  phase: 'base' | 'prefix' | 'suffix' | 'desecrate' | 'mark' | 'finish';
  titleEn: string;
  titleZh: string;
  titleZhTw: string;
  detailEn: string;
  detailZh: string;
  detailZhTw: string;
  branchNoteEn?: string;
  branchNoteZh?: string;
  branchNoteZhTw?: string;
  materialIds?: string[];
}

export interface CraftFormulaStarterModSpec {
  modId: string;
  side: 'P' | 'S';
  isFractured?: boolean;
  isCrafted?: boolean;
  isDesecrated?: boolean;
}

export interface CraftFormulaRecipe {
  id: string;
  slot: CraftFormulaSlot;
  baseName: string;
  recommendedIlvl: number;
  ilvlRange: [number, number];
  starterRarity: 'NORMAL' | 'MAGIC' | 'RARE';
  starterMods: CraftFormulaStarterModSpec[];
  starterSockets?: number;
  starterRunes?: string[];
  budgetTier: CraftFormulaBudgetTier;
  estimatedCostEn: string;
  estimatedCostZh: string;
  estimatedCostZhTw: string;
  applicableArchetypes: CraftFormulaArchetype[];
  applicableBuildsEn: string;
  applicableBuildsZh: string;
  applicableBuildsZhTw: string;
  titleEn: string;
  titleZh: string;
  titleZhTw: string;
  summaryEn: string;
  summaryZh: string;
  summaryZhTw: string;
  startingBaseGuideEn: string;
  startingBaseGuideZh: string;
  startingBaseGuideZhTw: string;
  steps: CraftFormulaStep[];
  stopLossWarningsEn: string[];
  stopLossWarningsZh: string[];
  stopLossWarningsZhTw: string[];
  plannerTargets: Array<{
    side: 'P' | 'S';
    group: string;
    maxTierRank: number;
    sourcePool?: ItemModPoolId;
  }>;
  promoteSkillPlusOneViaBreach?: boolean;
  tags: string[];
}

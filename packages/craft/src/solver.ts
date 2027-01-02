import {
  addModExclusions,
  evaluateModSpawnTag,
  hasModExclusion,
  modBelongsToPool,
  type CompactEssenceEntry,
  type CompactItemModEntry,
  type ItemModPoolId,
} from '@webpob/data';
import { localizeStatLine, toTraditionalZh } from '@webpob/i18n';
import { createBlankCraftingItem } from './itemBridge.js';
import { CRAFT_RUNE_CATALOG, previewRecombine, convertElementalAffixesForAldurRune } from './endgameOps.js';
import { applyCraftAction, upgradedAbyssReport, getCatalystMaxQuality, resolveAllEssenceConcreteMods, validateCraftAction } from './operations.js';
import {
  computePoolProbabilities,
  getAffixCapacities,
  getActiveItemTags,
  resolveAffixFamilies,
  resolveDesecrationTargetGroup,
  resolvePrimaryModPool,
} from './poolResolver.js';
import { instantiateRolledMod, stripPoe2Markup } from './rolls.js';
import {
  createSeededRng,
  type CraftDecisionTreeNode,
  type CraftFlexibleTargetGroup,
  type CraftActionPayload,
  type CraftDataContext,
  type CraftMonteCarloOptions,
  type CraftMonteCarloReport,
  type CraftedAffixInstance,
  type CraftingItemState,
  type MotherAffixGroup,
} from './types.js';

/* ========================= Price Table & Target Goal Types ========================= */

export interface CraftPriceTable {
  /** Exchange rate: 1 Divine Orb = N Exalted Orbs (for dual Ex / Div display). */
  divineToExalt: number;
  /** Cost of a clean Normal/White crafting base at target Item Level (in Ex). */
  whiteBaseCost: number;
  /** Market cost of buying a pre-fractured base with the hardest target affix locked (in Ex). */
  fracturedBaseCost: number;
  /** Per-unit prices in Exalted Orbs keyed by Currency / Omen / Bone / Catalyst / Flux / Essence ID or tier fallback. */
  materials: Record<string, number>;
}

export const DEFAULT_CRAFT_PRICES: CraftPriceTable = {
  divineToExalt: 120,
  whiteBaseCost: 1,
  fracturedBaseCost: 160,
  materials: {
    // Standard & Tiered Currencies
    OrbofTransmutation: 0.02,
    GreaterOrbofTransmutation: 0.5,
    PerfectOrbofTransmutation: 4,
    OrbofAugmentation: 0.02,
    GreaterOrbofAugmentation: 0.5,
    PerfectOrbofAugmentation: 4,
    RegalOrb: 0.1,
    GreaterRegalOrb: 1,
    PerfectRegalOrb: 8,
    ExaltedOrb: 1,
    GreaterExaltedOrb: 5,
    PerfectExaltedOrb: 35,
    ChaosOrb: 2,
    GreaterChaosOrb: 10,
    PerfectChaosOrb: 45,
    OrbofAlchemy: 0.3,
    OrbofAnnulment: 6,
    DivineOrb: 120,
    VaalInfuser: 25,
    ArchitectsOrb: 120,
    VaalCultivationOrb: 85,
    HinekorasLock: 350,
    OmenofRecombination: 180,
    OrbofChance: 2,
    FracturingOrb: 180,
    ArtificersOrb: 0.5,
    CurrencyWeaponQuality: 0.25,
    CurrencyArmourQuality: 0.25,
    CurrencyMagicQuality: 0.25,
    CurrencyFlaskQuality: 0.25,
    CurrencyCorrupt: 3,

    // Conqueror Marks
    ConquerorsReforgeWeaponLow: 8,
    ConquerorsReforgeArmourLow: 8,
    ConquerorsReforgeJewelleryLow: 10,
    ConquerorsReforgeJewel: 12,
    ConquerorsReforgeWeapon: 45,
    ConquerorsReforgeArmour: 45,
    ConquerorsReforgeJewellery: 80,
    ConquerorsReforgeWeaponHigh: 180,
    ConquerorsReforgeArmourHigh: 180,
    ConquerorsReforgeJewelleryHigh: 220,
    ConquerorsReforgeWeaponModTier: 12,
    ConquerorsReforgeArmourModTier: 12,
    ConquerorsReforgeJewelleryModTier: 15,
    ConquerorsReforgeKarui: 35,
    ConquerorsReforgeEzomyte: 35,
    ConquerorsReforgeMaraketh: 45,
    ConquerorsReforgeVampireJewellery: 50,
    ConquerorsReforgeVampireJewel: 40,
    'alloy:default': 40,

    // Omens
    OmenofSinistralAlchemy: 8,
    OmenofDextralAlchemy: 8,
    OmenofSinistralCoronation: 18,
    OmenofDextralCoronation: 18,
    OmenofGreaterAnnulment: 45,
    OmenoftheBlessed: 20,
    OmenofSanctification: 160,
    OmenofPutrefaction: 90,
    OmenofCorruption: 30,
    OmenofSinistralExaltation: 18,
    OmenofDextralExaltation: 18,
    OmenofGreaterExaltation: 25,
    OmenofCatalysingExaltation: 35,
    OmenofWhittling: 140,
    OmenofSinistralErasure: 95,
    OmenofDextralErasure: 95,
    OmenofSinistralAnnulment: 85,
    OmenofDextralAnnulment: 85,
    OmenofLight: 75,
    OmenofSinistralCrystallisation: 60,
    OmenofDextralCrystallisation: 60,
    OmenofSinistralNecromancy: 30,
    OmenofDextralNecromancy: 30,
    OmenofAbyssalEchoes: 40,
    OmenoftheLiege: 80,
    OmenoftheSovereign: 80,
    OmenoftheBlackblooded: 80,
    OmenofHomogenisingExaltation: 250,
    OmenofHomogenisingCoronation: 180,

    // Abyssal Desecration Bones
    GnawedJawbone: 1,
    PreservedJawbone: 6,
    AncientJawbone: 35,
    GnawedRib: 1,
    PreservedRib: 6,
    AncientRib: 35,
    GnawedCollarbone: 1,
    PreservedCollarbone: 8,
    AncientCollarbone: 40,
    PreservedCranium: 12,

    // Fluxes
    BlazingFlux: 15,
    ChillingFlux: 15,
    CracklingFlux: 15,
    VoidFlux: 22,

    // Per-unit Catalyst price fallback (4 units = +20% quality = 8 Ex)
    'catalyst:default': 2,

    CurrencyConquerorsSanguarEssence: 95,
    CurrencyConquerorsBloodboundEssence: 95,

    // Essence tier fallbacks
    'essence:lesser': 0.5,
    'essence:normal': 1.5,
    'essence:greater': 6,
    'essence:perfect': 65,
    'essence:corrupted': 95,
  },
};

export function getMaterialPriceEx(
  materialId: string,
  prices: CraftPriceTable,
  ctx?: CraftDataContext,
): number {
  const direct = prices.materials[materialId];
  if (materialId === 'DivineOrb' && (direct === undefined || !Number.isFinite(direct) || prices.materials === DEFAULT_CRAFT_PRICES.materials)) {
    return Math.max(0, prices.divineToExalt);
  }
  if (typeof direct === 'number' && Number.isFinite(direct)) return Math.max(0, direct);
  if (materialId.startsWith('alloy:') || ctx?.modById.get(materialId)?.p === 'alloy') {
    return Math.max(0, prices.materials['alloy:default'] ?? 40);
  }
  if (materialId === '__white_base__') return Math.max(0, prices.whiteBaseCost);
  if (materialId === '__fractured_base__') return Math.max(0, prices.fracturedBaseCost);
  if (ctx) {
    const ess = ctx.essenceById.get(materialId);
    if (ess) {
      return Math.max(0, prices.materials[`essence:${ess.tier}`] ?? 5);
    }
    if (ctx.meta.catalysts.some((c) => c.id === materialId)) {
      return Math.max(0, prices.materials['catalyst:default'] ?? 2);
    }
  }
  return 1;
}

export interface CraftTargetAffix {
  side: 'P' | 'S';
  group: string;
  /** Maximum acceptable tier rank on this base (1 = T1 only, 2 = T1..T2, 99 = Any tier). */
  maxTierRank: number;
  /** Origin pool hint when extracted from an item. */
  sourcePool?: ItemModPoolId;
  /** Sample localized text lines for UI display. */
  sampleEn?: string;
  sampleZh?: string;
  sampleZhTw?: string;
}

export interface CraftRouteGoal {
  baseName: string;
  itemLevel: number;
  targets: CraftTargetAffix[];
  /** Compare a particular eligible fracture on both routes. Defaults to the scarcest natural target. */
  fractureTargetIndex?: number;
  allowLegacyOmens?: boolean;
  startingItem?: CraftingItemState;
  flexibleGroups?: CraftFlexibleTargetGroup[];
  marketFinishedPriceEx?: number;
  promoteSkillPlusOneViaBreach?: boolean;
}

export interface AvailableGoalGroupOption {
  side: 'P' | 'S';
  group: string;
  origin: 'normal' | 'desecrated' | 'essence' | 'alloy';
  bestTierRank?: number;
  totalTiers: number;
  bestModId: string;
  bestModLevel: number;
  bestWeight: number;
  sampleEn: string;
  sampleZh: string;
  sampleZhTw: string;
}

export interface CraftSolverActionSpec {
  kind: 'craft_action' | 'reset_base' | 'flux_convert' | 'desecrate_block' | 'recombine';
  action?: CraftActionPayload;
  omenIds: string[];
  /** Desired family for the Well of Souls picker when blocking an Exalt roll. */
  blockerGroup?: string;
  /** Optional prerequisite catalyst ID (maximum quality) before firing Catalysing Exaltation. */
  catalystId?: string;
  /** Catalyst preparation cost included in `attemptCostEx` for a full stack. */
  catalystPrepCostEx?: number;
  /** Bounded bench macro: mark these sides in order, then reforge; restart on a miss. */
  markPlan?: Array<{ markId: string; side: 'P' | 'S'; targetIndex: number }>;
  /** Cost per single execution in Exalted Orbs. */
  attemptCostEx: number;
  /** Raw material counts consumed per single execution. */
  materialsPerAttempt: Record<string, number>;
  labelEn: string;
  labelZh: string;
  labelZhTw: string;
}

export interface SolvedRouteStep {
  stepNumber: number;
  phaseEn: string;
  phaseZh: string;
  phaseZhTw: string;
  actionSpec: CraftSolverActionSpec;
  titleEn: string;
  titleZh: string;
  titleZhTw: string;
  rationaleEn: string;
  rationaleZh: string;
  rationaleZhTw: string;
  recoveryEn: string;
  recoveryZh: string;
  recoveryZhTw: string;
  /** Probability `[0..1]` that a single execution advances closer to the goal state. */
  stepProgressProb: number;
  /** Expected attempts spent at this stage before advancing (1 / progressProb when staying in place). */
  expectedAttempts: number;
  attemptCostEx: number;
}

export interface ShoppingListEntry {
  materialId: string;
  expectedCount: number;
  unitCostEx: number;
  totalCostEx: number;
}

export type RouteStrategyId = 'optimal_mdp' | 'budget_progressive' | 'pre_fractured' | 'current_item_start' | 'recombinator';

export interface BreachSkillPromotionSpec {
  skillTargetGroup: string;
  skillTags: string[];
  catalystId: string;
  catalystEn: string;
  catalystZh: string;
  catalystZhTw: string;
  targetQuality: number;
}

/** Internal MDP policy lookup handle stored on a SolvedCraftRoute for live workbench guidance. */
export interface RoutePolicyHandle {
  prices?: CraftPriceTable;
  startKey?: string;
  blockerGroups?: Partial<Record<'P' | 'S', string>>;
  breachPromotion?: BreachSkillPromotionSpec;
  /** Reachable visit counts and conditional costs for repeated Monte Carlo runs. */
  rolloutByKey?: ReadonlyMap<string, { visits: number; extras?: Record<string, number> }>;
  transitionsByKey?: ReadonlyMap<string, readonly { key: string; prob: number }[]>;
  fracturedTargetIdx: number;
  stateActionByKey: ReadonlyMap<string, CraftSolverActionSpec>;
  stateValueByKey: ReadonlyMap<string, number>;
  stateProgressProbByKey: ReadonlyMap<string, number>;
  targetMeta: ReadonlyArray<AnalyzedTargetMeta>;
}

export interface SolvedCraftRoute {
  strategyId: RouteStrategyId;
  recommended: boolean;
  titleEn: string;
  titleZh: string;
  titleZhTw: string;
  subtitleEn: string;
  subtitleZh: string;
  subtitleZhTw: string;
  /** Exact Bellman expected total cost in Exalted Orbs (including initial base cost). */
  expectedCostEx: number;
  /** Median (50th percentile) cost from Monte-Carlo rollout of the optimal MDP policy. */
  p50CostEx: number;
  /** Unlucky (90th percentile) budget from Monte-Carlo rollout of the optimal MDP policy. */
  p90CostEx: number;
  expectedTotalActions: number;
  /** Index into `targets` if this route assumes a pre-fractured starting base. */
  fracturedTargetIndex?: number;
  /** Market price threshold (in Ex) below which buying the pre-fractured base beats crafting from white. */
  fracturedBreakEvenEx?: number;
  steps: SolvedRouteStep[];
  shoppingList: ShoppingListEntry[];
  insights: Array<{ en: string; zh: string; zhTw: string }>;
  policy: RoutePolicyHandle;
}

export type CraftRouteSolution = SolvedCraftRoute;

export interface CraftSolverReport {
  goal: CraftRouteGoal;
  feasible: boolean;
  infeasibleReasonEn?: string;
  infeasibleReasonZh?: string;
  infeasibleReasonZhTw?: string;
  routes: SolvedCraftRoute[];
  semiFinishedBreakEvenEx?: number;
  buyVsCraftAlert?: { shouldBuy: boolean; lightWipeWarning: boolean; en: string; zh: string; zhTw: string };
  computeTimeMs: number;
}

export type CraftingRouteReport = CraftSolverReport;

export interface LiveNextStepAdvice {
  goalCompleted: boolean;
  matchedTargetIndices: number[];
  missingTargetIndices: number[];
  expectedRemainingCostEx: number;
  stepProgressProb: number;
  recommendedSpec: CraftSolverActionSpec | null;
  /** If `pendingDesecration.revealedChoices` is open, index `0..2` of the best matching reveal option. */
  recommendedRevealChoiceIndex?: number;
  headlineEn: string;
  headlineZh: string;
  headlineZhTw: string;
  detailEn: string;
  detailZh: string;
  detailZhTw: string;
}

/* ========================= Goal Extraction & Available Group Discovery ========================= */

export function cleanModPreview(mod: CompactItemModEntry): { en: string; zh: string; zhTw: string } {
  const enLines = mod.s.map(stripPoe2Markup);
  const en = enLines.join(' / ');
  const zhLines =
    mod.sz && mod.sz.length > 0
      ? mod.sz.map(stripPoe2Markup)
      : enLines.map((line) => stripPoe2Markup(localizeStatLine(line, 'zh-CN', 'poe2')));
  const zh = zhLines.join(' / ');
  const zhTwLines =
    mod.stw && mod.stw.length > 0
      ? mod.stw.map(stripPoe2Markup)
      : mod.sz && mod.sz.length > 0
        ? mod.sz.map((line) => toTraditionalZh(stripPoe2Markup(line)))
        : enLines.map((line) => stripPoe2Markup(localizeStatLine(line, 'zh-TW', 'poe2')));
  const zhTw = zhTwLines.join(' / ');
  return { en, zh, zhTw };
}

/**
 * Reverse-extracts `CraftTargetAffix[]` from an existing `CraftingItemState`
 * (e.g. an item pasted from PoE 2 trade or cloned from an equipped build slot).
 */
export function extractTargetsFromItemState(
  state: CraftingItemState,
  _ctx: CraftDataContext,
): CraftTargetAffix[] {
  const out: CraftTargetAffix[] = [];
  const seen = new Set<string>();
  for (const aff of [...state.prefixes, ...state.suffixes]) {
    const key = `${aff.side}:${aff.group}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      side: aff.side,
      group: aff.group,
      maxTierRank: aff.tierRank && aff.tierRank > 0 ? aff.tierRank : 1,
      sourcePool: aff.isCrafted && aff.pool !== 'alloy' ? 'essence' : aff.pool,
      sampleEn: aff.enLines.join(' / '),
      sampleZh: aff.zhLines.join(' / '),
      sampleZhTw: aff.zhTwLines.join(' / '),
    });
  }
  return out.slice(0, 6);
}

/**
 * Lists all Prefix & Suffix modifier families obtainable on `(baseName, itemLevel)` across
 * the Normal pool, Abyssal Desecrated pool, Alloys and Perfect/Corrupted Essences.
 */
export function listAvailableGoalGroups(
  baseName: string,
  itemLevel: number,
  ctx: CraftDataContext,
): AvailableGoalGroupOption[] {
  if (!ctx.bases[baseName]) return [];
  const ref = createBlankCraftingItem(baseName, ctx, { itemLevel, rarity: 'RARE' });
  const baseTagList = ctx.bases[baseName]?.tags ?? ctx.bases[baseName]?.craftTags ?? [];
  const primaryPool = resolvePrimaryModPool(ref.itemClass, baseTagList);
  const normalReport = computePoolProbabilities(ref, ctx, {
    pool: primaryPool,
    minLevel: 0,
    ignoreSlotCapacity: true,
  });

  const out: AvailableGoalGroupOption[] = [];
  const seen = new Set<string>();

  for (const grp of [...normalReport.prefixGroups, ...normalReport.suffixGroups]) {
    const top = grp.tiers[0];
    if (!top) continue;
    const key = `${grp.side}:${grp.group}`;
    seen.add(key);
    const lines = cleanModPreview(top.mod);
    out.push({
      side: grp.side,
      group: grp.group,
      origin: 'normal',
      totalTiers: grp.tiers.length,
      bestModId: top.mod.id,
      bestModLevel: top.mod.lv,
      bestWeight: top.baseWeight,
      sampleEn: lines.en,
      sampleZh: lines.zh,
      sampleZhTw: lines.zhTw,
    });
  }

  // Keep Alloy sources distinct even when the same family can roll naturally.
  const alloyReport = computePoolProbabilities(ref, ctx, { pool: 'alloy', ignoreSlotCapacity: true });
  for (const grp of [...alloyReport.prefixGroups, ...alloyReport.suffixGroups]) {
    const top = grp.tiers[0];
    if (!top) continue;
    const lines = cleanModPreview(top.mod);
    out.push({
      side: grp.side, group: grp.group, origin: 'alloy', totalTiers: grp.tiers.length,
      bestModId: top.mod.id, bestModLevel: top.mod.lv, bestWeight: top.baseWeight, bestTierRank: top.tierRank,
      sampleEn: lines.en, sampleZh: lines.zh, sampleZhTw: lines.zhTw,
    });
  }

  // Perfect & Corrupted Essences compatible with this item class
  for (const ess of ctx.essences) {
    if (ess.tier !== 'perfect' && ess.tier !== 'corrupted') continue;
    for (const resolved of resolveAllEssenceConcreteMods(ess, ref, ctx)) {
      const key = `${resolved.side}:${resolved.mod.g}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const lines = cleanModPreview(resolved.mod);
      out.push({
        side: resolved.side,
        group: resolved.mod.g,
        origin: 'essence',
        totalTiers: 1,
        bestModId: resolved.mod.id,
        bestModLevel: resolved.mod.lv,
        bestWeight: 0,
        sampleEn: lines.en,
        sampleZh: lines.zh,
        sampleZhTw: lines.zhTw,
      });
    }
  }

  // Abyssal Desecrated groups compatible with this item class
  if (resolveDesecrationTargetGroup(ref.itemClass)) {
    const desReport = computePoolProbabilities(ref, ctx, {
      pool: 'desecrated',
      desecratedExclusiveOnly: true,
      minLevel: 0,
      ignoreSlotCapacity: true,
    });
    for (const grp of [...desReport.prefixGroups, ...desReport.suffixGroups]) {
      const top = grp.tiers[0];
      if (!top) continue;
      const key = `${grp.side}:${grp.group}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const lines = cleanModPreview(top.mod);
      out.push({
        side: grp.side,
        group: grp.group,
        origin: 'desecrated',
        totalTiers: grp.tiers.length,
        bestModId: top.mod.id,
        bestModLevel: top.mod.lv,
        bestWeight: top.baseWeight,
        sampleEn: lines.en,
        sampleZh: lines.zh,
        sampleZhTw: lines.zhTw,
      });
    }
  }

  return out;
}

export const listAvailableTargetGroups = listAvailableGoalGroups;

/* ========================= Pool & Synergy Pre-Analysis ========================= */

const CUTOFF_LEVELS = [0, 35, 40, 44, 50, 70] as const;
type CutoffLevel = (typeof CUTOFF_LEVELS)[number];

interface AnalyzedEssenceOption {
  essence: CompactEssenceEntry;
  mod: CompactItemModEntry;
  modId: string;
  side: 'P' | 'S';
  isUpgrade: boolean;
  grantedTierRank: number;
  satisfiesGoal: boolean;
  costEx: number;
  /** Probability of rolling this specific target group when the Essence chooses among several outcomes (e.g. 1/3 for Attributes). */
  hitProbability: number;
  /** All distinct `(side, group)` outcomes this Essence can roll on the base. */
  outcomes: readonly { side: 'P' | 'S'; group: string }[];
  /** All distinct modifier groups this Essence can roll on the base (used to adjust odds if sibling groups are already held). */
  outcomeGroups: readonly string[];
  modPreviewEn: string;
  modPreviewZh: string;
  modPreviewZhTw: string;
}

interface AnalyzedDesecrateOption {
  boneId: string;
  boneEn: string;
  boneZh: string;
  boneZhTw: string;
  bossOmenId?: string;
  sideOmenId?: string;
  useEchoes: boolean;
  upgraded?: boolean;
  reveal: Record<'P' | 'S', RevealSide>;
  attemptCostEx: number;
  materials: Record<string, number>;
}

interface AnalyzedTargetMeta {
  index: number;
  target: SolverTarget;
  labelEn: string;
  labelZh: string;
  labelZhTw: string;
  /** Accepted natural weight at each cutoff `minLevel`. */
  naturalAcceptWeight: Record<CutoffLevel, number>;
  /** Total family weight (all tiers >= minLevel) at each cutoff `minLevel`. */
  naturalFamilyWeight: Record<CutoffLevel, number>;
  naturalTiers: Record<CutoffLevel, Array<{ mod: CompactItemModEntry; weight: number; rank: number }>>;
  addsTags: string[];
  /** Minimum `mod.lv` among acceptable natural tiers (used for Whittling safety). */
  minAcceptedLevel: number;
  /** Semantic modifier tags on this target's acceptable natural tiers (for Catalyst matching). */
  modTags: string[];
  /** Matching Catalyst ID (Rings/Amulets/Jewels) if any tag boosts this target's natural weight. */
  bestCatalystId?: string;
  /** The natural roll is one tier short until the bench fractures it. */
  upgradingForgemark?: boolean;
  upgradingMarkId?: string;
  upgradeEssences: AnalyzedEssenceOption[];
  swapEssences: AnalyzedEssenceOption[];
  alloyOptions: Array<{
    mod: CompactItemModEntry;
    costEx: number;
    previewEn: string;
    previewZh: string;
    previewZhTw: string;
  }>;
  relaxedEssenceHint?: AnalyzedEssenceOption;
  canRollNaturally: boolean;
  canRollBloodforged: boolean;
  canRollDesecrated: boolean;
  aldur?: { rune: typeof CRAFT_RUNE_CATALOG[number]; sourceIds: Set<string>; materials: Record<string, number> };
  /** Flux ID if this single resistance target can be obtained by converting any elemental resist. */
  fluxShortcut?: {
    fluxId: string;
    fluxEn: string;
    fluxZh: string;
    fluxZhTw: string;
    costEx: number;
    extraWeightByCutoff: Record<CutoffLevel, number>;
  };
}

interface PrecomputedSideCutoffStats {
  totalWeight: number;
  nonTargetTotalWeight: number;
  topBlocker?: { group: string; weight: number; shareOfNonTarget: number; en: string; zh: string; zhTw: string };
  nonTargetMods: Array<{ lv: number; weight: number; tags: string[]; mod: CompactItemModEntry }>;
}

interface GoalAnalysisBundle {
  refState: CraftingItemState;
  maxPrefixes: number;
  maxSuffixes: number;
  targets: AnalyzedTargetMeta[];
  sideStats: Record<'P' | 'S', Record<CutoffLevel, PrecomputedSideCutoffStats>>;
  desecrateOptions: AnalyzedDesecrateOption[];
  blockers?: Partial<Record<'P' | 'S', { spec: CraftSolverActionSpec; reveal: RevealSide }>>;
  breachPromotion?: BreachSkillPromotionSpec;
  feasible: boolean;
  infeasibleReason?: { en: string; zh: string; zhTw: string };
  globalInsights: Array<{ en: string; zh: string; zhTw: string }>;
  activeTagsByMask?: ReadonlyArray<ReadonlySet<string>>;
  markMacros?: Map<number, { spec: CraftSolverActionSpec; hitProbability: number; pCount: number; sCount: number } | undefined>;
}

interface RevealDistribution {
  weight: number;
  hits: Array<{ index: number; prob: number }>;
  block: number;
  miss: number;
}

interface RevealFamily {
  occupiedBy: number;
  weight: number;
  hits: Array<{ index: number; weight: number }>;
  missWeight: number;
  blocker: boolean;
}

interface RevealSide {
  hasTarget: boolean;
  hasBlocker: boolean;
  distribution: (mask: number, echoes: boolean, blocking?: boolean) => RevealDistribution;
}

function computeThreeChoiceReveal(pool: RevealFamily[], targetCount: number, blocking: boolean): RevealDistribution {
  const weight = pool.reduce((sum, f) => sum + f.weight, 0);
  const wanted = pool.filter((f) => f.hits.length);
  const blockerFamily = blocking ? pool.find((f) => f.blocker) : undefined;
  const hits = new Float64Array(targetCount);
  let block = 0;
  let miss = 0;

  // Live advice takes the first matching choice in draw order. Only expand
  // misses on draws 1 and 2. On the final draw all other misses can be
  // summed at once, keeping the work quadratic in the number of families.
  function draw(prob: number, remaining: number, first?: RevealFamily, second?: RevealFamily) {
    const scale = prob / remaining;
    let missWeight = remaining;
    for (const family of wanted) {
      if (family === first || family === second) continue;
      for (const hit of family.hits) {
        hits[hit.index]! += scale * hit.weight;
        missWeight -= hit.weight;
      }
    }
    if (!missWeight) return;
    if (second || pool.length === 1 || (first && pool.length === 2)) {
      // A blocker is only picked if every choice missed the targets.
      const blockWeight = !blockerFamily ? 0 : blockerFamily === first || blockerFamily === second
        ? missWeight : blockerFamily.missWeight;
      block += scale * blockWeight;
      miss += scale * (missWeight - blockWeight);
      return;
    }
    for (const family of pool) {
      if (family === first || !family.missWeight) continue;
      // Even a rejected tier removes its whole family from later draws.
      draw(scale * family.missWeight, remaining - family.weight, first ?? family, first ? family : undefined);
    }
  }
  if (weight && (wanted.length || blockerFamily)) draw(1, weight);
  else miss = 1;
  const result: RevealDistribution = { weight, hits: [], block, miss };
  hits.forEach((prob, index) => {
    if (prob > 0) result.hits.push({ index, prob });
  });
  return result;
}

/** Each side is drawn separately, after choosing the side or removing a victim.
 * Bones and omens with identical pools share the same per-mask distributions. */
function analyzeRevealSide(groups: MotherAffixGroup[], targets: AnalyzedTargetMeta[], blocker?: string): RevealSide {
  const families: RevealFamily[] = groups.map((group) => {
    let occupiedBy = 0;
    const hits: RevealFamily['hits'] = [];
    let unclaimed = group.tiers;
    let missWeight = group.totalWeight;
    for (const tm of targets) {
      if (tm.target.group !== group.group || tm.target.groups) continue;
      occupiedBy |= 1 << tm.index;
      if (tm.upgradingForgemark || tm.target.side !== group.side) continue;
      // A tier matching overlapping requests can fill only the first one.
      const tiers = unclaimed.filter((tier) => tier.tierRank <= tm.target.maxTierRank &&
        (!tm.target.sourcePool || tier.mod.p === tm.target.sourcePool));
      if (!tiers.length) continue;
      tm.canRollDesecrated = true;
      if (!tm.target.sampleZh && tm.naturalAcceptWeight[0] === 0) {
        const lines = cleanModPreview(tiers[0]!.mod);
        tm.labelEn = lines.en;
        tm.labelZh = lines.zh;
        tm.labelZhTw = lines.zhTw;
      }
      const weight = tiers.reduce((sum, tier) => sum + tier.effectiveWeight, 0);
      hits.push({ index: tm.index, weight });
      missWeight -= weight;
      unclaimed = missWeight ? unclaimed.filter((tier) => !tiers.includes(tier)) : [];
    }
    return { occupiedBy, weight: group.totalWeight, hits, missWeight, blocker: group.group === blocker };
  });
  const relevantMask = families.reduce((mask, f) => mask | f.occupiedBy, 0);
  const cache = new Map<number, RevealDistribution>();
  const distribution = (mask: number, echoes: boolean, blocking = false): RevealDistribution => {
    const key = (mask & relevantMask) * 4 + Number(echoes) * 2 + Number(blocking);
    const cached = cache.get(key);
    if (cached) return cached;
    if (echoes) {
      const first = distribution(mask, false, blocking);
      const scale = 1 + first.miss;
      const result = {
        weight: first.weight,
        hits: first.hits.map(({ index, prob }) => ({ index, prob: prob * scale })),
        block: first.block * scale, miss: first.miss ** 2,
      };
      cache.set(key, result);
      return result;
    }

    const pool = families.filter((f) => !(f.occupiedBy & mask));
    const result = computeThreeChoiceReveal(pool, targets.length, blocking);
    cache.set(key, result);
    return result;
  };
  return {
    hasTarget: families.some((f) => f.hits.length),
    hasBlocker: families.some((f) => f.blocker && f.missWeight),
    distribution,
  };
}

function extractFirstMinMaxNumbers(line: string): { min: number; max: number } | undefined {
  const range = line.match(/\((\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)\)/);
  if (range) return { min: Number(range[1]), max: Number(range[2]) };
  const single = line.match(/[+-]?(\d+(?:\.\d+)?)/);
  if (single) {
    const v = Number(single[1]);
    return { min: v, max: v };
  }
  return undefined;
}

function extractFirstMaxNumber(line: string): number {
  return extractFirstMinMaxNumbers(line)?.max ?? 0;
}

function inferNaturalEquivalentRank(
  statLine: string,
  naturalTiers: ReadonlyArray<{ mod: CompactItemModEntry; rank: number }>,
  isConcreteRoll = false,
): number {
  const numericTiers = naturalTiers
    .map((nt) => ({ rank: nt.rank, bounds: extractFirstMinMaxNumbers(nt.mod.s[0] ?? '') }))
    .filter((nt): nt is { rank: number; bounds: { min: number; max: number } } =>
      nt.bounds !== undefined && nt.bounds.max > 0,
    );
  if (numericTiers.length === 0) return 1;
  const val = extractFirstMinMaxNumbers(statLine)?.max ?? 0;
  if (val > 0) {
    for (const nt of numericTiers) {
      if (isConcreteRoll ? val >= nt.bounds.min : val >= nt.bounds.max * 0.92) {
        return nt.rank;
      }
    }
  }
  const worstRank = naturalTiers[naturalTiers.length - 1]?.rank ?? 1;
  return Math.min(98, worstRank + 1);
}

// Keep exclusive (non-P/S) mod inference aligned with workbench replacement rules.
function inferSide(mod: CompactItemModEntry): 'P' | 'S' {
  if (mod.t === 'P' || mod.t === 'S') return mod.t;
  if (/^of /i.test(mod.a ?? '')) return 'S';
  return /level of all|onslaught|recouped as|strength|dexterity|intelligence|critical|mana cost efficiency|mana regeneration|gold dropped|stun threshold/i
    .test(mod.s[0] ?? '') ? 'S' : 'P';
}

type SolverTarget = CraftTargetAffix & { groups?: readonly string[] };

export function eligibleItemMarks({ itemClass, itemLevel }: CraftingItemState, ctx: CraftDataContext) {
  const targetGroup = resolveDesecrationTargetGroup(itemClass);
  return (ctx.meta.marks ?? []).filter((mark) => {
    if (mark.minLevel > itemLevel || (mark.maxItemLevel != null && itemLevel > mark.maxItemLevel)) return false;
    return mark.targetGroup === 'weapon' ? targetGroup === 'weapon'
        : mark.targetGroup === 'armour' ? (targetGroup === 'armour' || (mark.kind !== 'bloodmark' && itemClass === 'Belt'))
        : mark.targetGroup === 'jewellery' ? (itemClass === 'Ring' || itemClass === 'Amulet')
        : mark.targetGroup === 'amulet_belt' ? (itemClass === 'Amulet' || itemClass === 'Belt')
        : mark.targetGroup === 'jewel' ? itemClass === 'Jewel'
        : false;
  });
}

/**
 * Data-driven Breach +3 -> +4 skill promotion check:
 * Requires an Amulet with an actual +3 skill modifier (iLvl >= 75, maxTierRank allows T1 +3)
 * whose real mod tags overlap at least one shipped Catalyst's matchTags.
 */
export function resolveBreachSkillPromotion(
  baseName: string,
  itemLevel: number,
  targets: readonly CraftTargetAffix[],
  ctx: CraftDataContext,
  prices: CraftPriceTable = DEFAULT_CRAFT_PRICES,
): BreachSkillPromotionSpec | null {
  const baseDef = ctx.bases[baseName];
  const itemClass = baseDef?.itemClass ?? baseDef?.itemType ?? '';
  if (itemClass !== 'Amulet') return null;
  const minBaseIlvl = baseDef?.req?.level ?? 1;
  if (itemLevel < minBaseIlvl) return null;
  const probe = createBlankCraftingItem(baseName, ctx, { itemLevel, rarity: 'RARE' });
  probe.itemLevel = itemLevel;
  const pool = computePoolProbabilities(probe, ctx, {
    pool: resolvePrimaryModPool(probe.itemClass, baseDef?.tags ?? baseDef?.craftTags),
    minLevel: 0,
    ignoreSlotCapacity: true,
  });
  const allGroups = [...pool.prefixGroups, ...pool.suffixGroups];
  for (const target of targets) {
    if (target.sourcePool && target.sourcePool !== 'item') continue;
    const grp = allGroups.find((g) => g.side === target.side && g.group === target.group);
    if (!grp) continue;
    const plusThreeTier = grp.tiers.find(
      (tier) =>
        tier.tierRank <= target.maxTierRank &&
        /\+3\s+to\s+Level\s+of/i.test(tier.mod.s[0] ?? ''),
    );
    if (!plusThreeTier) continue;
    const skillTags = (plusThreeTier.mod.tags ?? []).filter(Boolean);
    if (skillTags.length === 0) continue;
    const matchingCats = ctx.meta.catalysts
      .filter((c) => c.targetCategory !== 'jewel' && c.matchTags.some((tag) => skillTags.includes(tag)))
      .sort((a, b) => getMaterialPriceEx(a.id, prices, ctx) - getMaterialPriceEx(b.id, prices, ctx));
    const cat = matchingCats[0];
    if (!cat) continue;
    return {
      skillTargetGroup: target.group,
      skillTags,
      catalystId: cat.id,
      catalystEn: cat.en,
      catalystZh: cat.zh,
      catalystZhTw: cat.zhTw,
      targetQuality: 40,
    };
  }
  return null;
}

export function getMatchingCatalystQuality(
  state: CraftingItemState,
  skillTags: readonly string[],
  ctx: CraftDataContext,
): number {
  if (state.catalystQuality <= 0) return 0;
  const isJewel = state.itemClass === 'Jewel';
  const isJewellery = state.itemClass === 'Amulet' || state.itemClass === 'Ring';
  if (!isJewel && !isJewellery) return 0;
  if (state.catalystId) {
    const activeCat = ctx.meta.catalysts.find(
      (c) => c.id === state.catalystId && (c.targetCategory === 'jewel') === isJewel,
    );
    if (!activeCat) return 0;
    return activeCat.matchTags.some((tag) => skillTags.includes(tag)) ? state.catalystQuality : 0;
  }
  if (!state.catalystTag || /^refined\b/i.test(state.catalystTag.trim())) return 0;
  const byTag = ctx.meta.catalysts.find(
    (c) =>
      (c.targetCategory === 'jewel') === isJewel &&
      c.qualityTag.toLowerCase() === state.catalystTag!.toLowerCase(),
  );
  const activeTags = byTag ? byTag.matchTags : [state.catalystTag];
  return activeTags.some((tag) => skillTags.includes(tag)) ? state.catalystQuality : 0;
}

export function isBreachSkillPromotionComplete(
  state: CraftingItemState,
  promotion: BreachSkillPromotionSpec,
  ctx: CraftDataContext,
): boolean {
  const allAffixes = [...state.prefixes, ...state.suffixes];
  const hasPlusThree = allAffixes.some(
    (a) =>
      a.group === promotion.skillTargetGroup &&
      /\+3\s+to\s+Level\s+of/i.test(a.enLines.join(' ')),
  );
  if (!hasPlusThree) return false;
  return getMatchingCatalystQuality(state, promotion.skillTags, ctx) >= 34;
}

export function expandGoalTargets(
  goal: {
    targets: readonly CraftTargetAffix[];
    flexibleGroups?: readonly CraftFlexibleTargetGroup[];
    promoteSkillPlusOneViaBreach?: boolean;
  },
  breachPromotion?: BreachSkillPromotionSpec | null,
): SolverTarget[] {
  const targets: SolverTarget[] = goal.targets.map((t) =>
    breachPromotion && t.group === breachPromotion.skillTargetGroup
      ? { ...t, maxTierRank: 1 }
      : { ...t },
  );
  for (const flex of goal.flexibleGroups ?? []) {
    const groups = [...new Set(flex.groups)].filter((group) =>
      !goal.targets.some((t) => t.side === flex.side && t.group === group));
    // Shared group identity denotes interchangeable slots in the compressed mask.
    const count = Math.min(groups.length, Math.max(1, Math.floor(flex.minCount || 1)));
    for (let slot = 0; slot < count; slot++) targets.push({
      side: flex.side, group: flex.id, groups, maxTierRank: flex.maxTierRank,
      sampleEn: stripPoe2Markup(flex.labelEn), sampleZh: stripPoe2Markup(flex.labelZh),
      sampleZhTw: stripPoe2Markup(flex.labelZhTw),
    });
  }
  if (goal.promoteSkillPlusOneViaBreach && !targets.some((t) => t.group === 'LocalMaximumQuality')) {
    targets.push({ side: 'P', group: 'LocalMaximumQuality', maxTierRank: 1, sourcePool: 'essence' });
  }
  return targets;
}

function fractureTarget(bundle: GoalAnalysisBundle, goal: CraftRouteGoal) {
  const requested = goal.fractureTargetIndex === undefined ? undefined : bundle.targets[goal.fractureTargetIndex];
  if (requested?.canRollNaturally && !requested.upgradingForgemark) return requested;
  return bundle.targets.filter((tm) => tm.canRollNaturally)
    .sort((a, b) => a.naturalAcceptWeight[0] - b.naturalAcceptWeight[0])[0];
}

export function createRouteBase(goal: CraftRouteGoal, ctx: CraftDataContext, rarity: CraftingItemState['rarity']) {
  const state = createBlankCraftingItem(goal.baseName, ctx, { itemLevel: goal.itemLevel, rarity });
  const item = goal.startingItem;
  if (item?.baseName === goal.baseName) {
    const { prefixLimitBonus, suffixLimitBonus, craftedLimitBonus, socketLimit, socketCount,
      baseSocketMax, corruptedBonusSockets, jewelSocketLimit, jewelSocketCount, socketsBeforeConversion } = item;
    const runeLen = item.runes.length;
    Object.assign(state, {
      prefixLimitBonus, suffixLimitBonus, craftedLimitBonus,
      socketLimit: Math.max(state.socketLimit, socketLimit, runeLen),
      socketCount: Math.max(socketCount, runeLen),
      baseSocketMax, corruptedBonusSockets, jewelSocketLimit, jewelSocketCount, socketsBeforeConversion,
      runes: [...item.runes], lockedRunes: item.lockedRunes?.slice(),
    });
  }
  return state;
}

function analyzeGoalPool(
  goal: CraftRouteGoal,
  prices: CraftPriceTable,
  ctx: CraftDataContext,
): GoalAnalysisBundle {
  const refState = createRouteBase(goal, ctx, 'RARE');
  const caps = getAffixCapacities(refState);
  const minimum = ctx.bases[goal.baseName]?.req?.level ?? 1;
  if (goal.itemLevel < minimum) {
    return {
      refState, maxPrefixes: caps.maxPrefixes, maxSuffixes: caps.maxSuffixes,
      targets: [], sideStats: { P: {} as never, S: {} as never }, desecrateOptions: [],
      feasible: false, globalInsights: [],
      infeasibleReason: {
        en: `Base requires item level ≥ ${minimum}.`,
        zh: `该底材最低掉落物等为 ${minimum}。`, zhTw: `該基底最低掉落物等為 ${minimum}。`,
      },
    };
  }
  const breachPromotion = goal.promoteSkillPlusOneViaBreach
    ? resolveBreachSkillPromotion(goal.baseName, goal.itemLevel, goal.targets, ctx, prices)
    : undefined;
  if (goal.promoteSkillPlusOneViaBreach && !breachPromotion) {
    return {
      refState, maxPrefixes: caps.maxPrefixes, maxSuffixes: caps.maxSuffixes,
      targets: [], sideStats: { P: {} as never, S: {} as never }, desecrateOptions: [],
      feasible: false, globalInsights: [],
      infeasibleReason: {
        en: 'Breach +4 promotion requires an Amulet (iLvl ≥ 75) with a +3 skill modifier that has a matching Catalyst.',
        zh: '裂隙品质进位 +4 需要项链物等 ≥ 75、勾选含 +3 技能词缀，且存在对应标签的催化剂（如施法/召唤/近战）。',
        zhTw: '裂隙品質進位 +4 需要項鍊物等 ≥ 75、勾選含 +3 技能詞綴，且存在對應標籤的催化劑（如施法/召喚/近戰）。',
      },
    };
  }
  const seenFixedGroups = new Set<string>();
  for (const t of goal.targets) {
    if (!t.group) continue;
    if (seenFixedGroups.has(t.group)) {
      return {
        refState,
        maxPrefixes: caps.maxPrefixes,
        maxSuffixes: caps.maxSuffixes,
        targets: [],
        sideStats: { P: {} as never, S: {} as never },
        desecrateOptions: [],
        feasible: false,
        infeasibleReason: {
          en: `Duplicate target modifier family (${t.group}) cannot appear twice on the same item.`,
          zh: `目标包含重复词缀族（${t.group}），同一件装备无法同时拥有两条相同词缀族。`,
          zhTw: `目標包含重複詞綴族（${t.group}），同一件裝備無法同時擁有兩條相同詞綴族。`,
        },
        globalInsights: [],
      };
    }
    seenFixedGroups.add(t.group);
  }
  for (const flex of goal.flexibleGroups ?? []) {
    const requested = Math.max(1, Math.floor(flex.minCount || 1));
    const uniq = [...new Set(flex.groups)];
    if (requested > uniq.length) {
      return {
        refState,
        maxPrefixes: caps.maxPrefixes,
        maxSuffixes: caps.maxSuffixes,
        targets: [],
        sideStats: { P: {} as never, S: {} as never },
        desecrateOptions: [],
        feasible: false,
        infeasibleReason: {
          en: `Flexible target group requires ${requested} distinct modifiers, but only ${uniq.length} unique family(s) were provided.`,
          zh: `灵活目标词缀组要求至少 ${requested} 条互不重复词缀，但仅提供了 ${uniq.length} 个词缀族。`,
          zhTw: `靈活目標詞綴組要求至少 ${requested} 條互不重複詞綴，但僅提供了 ${uniq.length} 個詞綴族。`,
        },
        globalInsights: [],
      };
    }
  }
  const declaredSlotFamilies: string[][] = [
    ...goal.targets.map((t) => [t.group]),
    ...(goal.flexibleGroups ?? []).flatMap((flex) => {
      const uniq = [...new Set(flex.groups)];
      const count = Math.max(1, Math.floor(flex.minCount || 1));
      return Array.from({ length: count }, () => uniq);
    }),
  ];
  const targets = expandGoalTargets(goal, breachPromotion);
  // Every expanded target slot (fixed or flexible) must map to a distinct modifier family.
  // Use Kuhn's maximum bipartite matching across all slots (<= 6 slots, O(1) cost).
  const hasDistinctFamilyAssignment = (slotFamilies: readonly (readonly string[])[]): boolean => {
    const matchedByFamily = new Map<string, number>();
    const tryMatch = (slotIdx: number, visited: Set<string>): boolean => {
      for (const fam of slotFamilies[slotIdx] ?? []) {
        if (visited.has(fam)) continue;
        visited.add(fam);
        const occupant = matchedByFamily.get(fam);
        if (occupant === undefined || tryMatch(occupant, visited)) {
          matchedByFamily.set(fam, slotIdx);
          return true;
        }
      }
      return false;
    };
    for (let i = 0; i < slotFamilies.length; i++) {
      if (!tryMatch(i, new Set())) return false;
    }
    return true;
  };
  if (
    (declaredSlotFamilies.length > 1 && !hasDistinctFamilyAssignment(declaredSlotFamilies)) ||
    (targets.length > 1 &&
      !hasDistinctFamilyAssignment(targets.map((t) => (t.groups?.length ? [...new Set(t.groups)] : [t.group]))))
  ) {
    return {
      refState,
      maxPrefixes: caps.maxPrefixes,
      maxSuffixes: caps.maxSuffixes,
      targets: [],
      sideStats: { P: {} as never, S: {} as never },
      desecrateOptions: [],
      feasible: false,
      infeasibleReason: {
        en: 'Target modifier groups do not contain enough distinct modifier families to fill all requested slots.',
        zh: '所选目标词缀组中互不重复的词缀族数量不足，无法同时填满全部槽位。',
        zhTw: '所選目標詞綴組中互不重複的詞綴族數量不足，無法同時填滿全部槽位。',
      },
      globalInsights: [],
    };
  }
  const pTargets = targets.filter((t) => t.side === 'P');
  const sTargets = targets.filter((t) => t.side === 'S');
  if (targets.length === 0) {
    return {
      refState,
      maxPrefixes: caps.maxPrefixes,
      maxSuffixes: caps.maxSuffixes,
      targets: [],
      sideStats: { P: {} as never, S: {} as never },
      desecrateOptions: [],
      feasible: false,
      infeasibleReason: {
        en: 'Select at least 1 target modifier to compute a crafting route.',
        zh: '请至少选择 1 条目标词缀后再计算最佳做装路线。',
        zhTw: '請至少選擇 1 條目標詞綴後再計算最佳做裝路線。',
      },
      globalInsights: [],
    };
  }

  if (pTargets.length > caps.maxPrefixes || sTargets.length > caps.maxSuffixes) {
    return {
      refState,
      maxPrefixes: caps.maxPrefixes,
      maxSuffixes: caps.maxSuffixes,
      targets: [],
      sideStats: { P: {} as never, S: {} as never },
      desecrateOptions: [],
      feasible: false,
      infeasibleReason: {
        en: `Target affix count (${pTargets.length}P/${sTargets.length}S) exceeds base capacity (${caps.maxPrefixes}P/${caps.maxSuffixes}S).`,
        zh: `所选目标词缀数量（${pTargets.length} 前 / ${sTargets.length} 后）超出当前底材容量上限（${caps.maxPrefixes} 前 / ${caps.maxSuffixes} 后）。`,
        zhTw: `所選目標詞綴數量（${pTargets.length} 前 / ${sTargets.length} 後）超出目前基底容量上限（${caps.maxPrefixes} 前 / ${caps.maxSuffixes} 後）。`,
      },
      globalInsights: [],
    };
  }

  const baseTagList = ctx.bases[goal.baseName]?.tags ?? ctx.bases[goal.baseName]?.craftTags ?? [];
  const primaryPool = resolvePrimaryModPool(refState.itemClass, baseTagList);
  const primaryCtx: CraftDataContext = {
    ...ctx,
    mods: ctx.mods.filter((m) => modBelongsToPool(m, primaryPool)),
  };
  const reportsByCutoff = {} as Record<CutoffLevel, ReturnType<typeof computePoolProbabilities>>;
  for (const lv of CUTOFF_LEVELS) {
    reportsByCutoff[lv] = computePoolProbabilities(refState, primaryCtx, {
      pool: primaryPool,
      minLevel: lv,
      ignoreSlotCapacity: true,
    });
  }

  const baseTags = getActiveItemTags(refState, ctx);
  const alloys = ctx.mods.filter((m) => modBelongsToPool(m, 'alloy') && m.lv <= goal.itemLevel &&
    evaluateModSpawnTag(m, baseTags).canSpawn);
  const naturalSource = (t: CraftTargetAffix) => t.sourcePool !== 'bloodforged' &&
    t.sourcePool !== 'desecrated' && t.sourcePool !== 'essence' && t.sourcePool !== 'alloy';
  const targetGroupSetP = new Set(pTargets.filter(naturalSource).flatMap((t) => t.groups ?? [t.group]));
  const targetGroupSetS = new Set(sTargets.filter(naturalSource).flatMap((t) => t.groups ?? [t.group]));

  const sideStats: GoalAnalysisBundle['sideStats'] = {
    P: {} as Record<CutoffLevel, PrecomputedSideCutoffStats>,
    S: {} as Record<CutoffLevel, PrecomputedSideCutoffStats>,
  };

  for (const lv of CUTOFF_LEVELS) {
    const rep = reportsByCutoff[lv];
    for (const side of ['P', 'S'] as const) {
      const groups = side === 'P' ? rep.prefixGroups : rep.suffixGroups;
      const targetGroups = side === 'P' ? targetGroupSetP : targetGroupSetS;
      const nonTargetMods: Array<{ lv: number; weight: number; tags: string[]; mod: CompactItemModEntry }> = [];
      let nonTargetTotalWeight = 0;
      // Keep the same family at every cutoff, using its actual remaining tier weights.
      let top: (typeof groups)[number] | undefined;
      for (const g of groups) {
        if (targetGroups.has(g.group)) continue;
        if (lv === 0 ? g.totalWeight > (top?.totalWeight ?? 0) : g.group === sideStats[side][0].topBlocker?.group) top = g;
        for (const tier of g.tiers) {
          nonTargetTotalWeight += tier.effectiveWeight;
          nonTargetMods.push({
            lv: tier.mod.lv,
            mod: tier.mod,
            weight: tier.effectiveWeight,
            tags: tier.mod.tags ?? [],
          });
        }
      }
      sideStats[side][lv] = {
        totalWeight: side === 'P' ? rep.prefixWeight : rep.suffixWeight,
        nonTargetTotalWeight,
        topBlocker: top?.tiers[0] && nonTargetTotalWeight ? {
          group: top.group, weight: top.totalWeight, shareOfNonTarget: top.totalWeight / nonTargetTotalWeight,
          ...cleanModPreview(top.tiers[0].mod),
        } : undefined,
        nonTargetMods,
      };
    }
  }

  const resistGroups = new Set([
    'FireResistance',
    'ColdResistance',
    'LightningResistance',
    'ChaosResistance',
  ]);
  const elemResistGroups = ['FireResistance', 'ColdResistance', 'LightningResistance'] as const;
  const targetResistCount = targets.filter((t) => (t.groups ?? [t.group]).some((g) => resistGroups.has(g))).length;

  const globalInsights: Array<{ en: string; zh: string; zhTw: string }> = [];
  if (goal.promoteSkillPlusOneViaBreach) globalInsights.push({
    en: 'Use Essence of the Breach to raise maximum quality. At 34% matching catalyst quality, +3 to skill level becomes +4.',
    zh: '用裂隙精髓提高品质上限，匹配的催化剂品质达到 34% 时，技能等级可由 +3 提升至 +4。',
    zhTw: '用裂隙精髓提高品質上限，對應的催化劑品質達到 34% 時，技能等級可由 +3 提升至 +4。',
  });
  const analyzedTargets: AnalyzedTargetMeta[] = [];

  // Map normal tierRank by modId at cutoff 0
  const baseRankById = new Map<string, number>();
  for (const grp of [...reportsByCutoff[0].prefixGroups, ...reportsByCutoff[0].suffixGroups]) {
    for (const tier of grp.tiers) {
      baseRankById.set(tier.mod.id, tier.tierRank);
    }
  }

  const isJewellery = refState.itemClass === 'Ring' || refState.itemClass === 'Amulet';

  const upgrades = goal.itemLevel <= 35
    ? eligibleItemMarks(refState, ctx).filter((m) => m.kind === 'upgrading_forgemark') : [];
  for (let idx = 0; idx < targets.length; idx++) {
    const t = targets[idx]!;
    const naturalAcceptWeight = {} as Record<CutoffLevel, number>;
    const naturalFamilyWeight = {} as Record<CutoffLevel, number>;
    const naturalTiers: AnalyzedTargetMeta['naturalTiers'] = {} as AnalyzedTargetMeta['naturalTiers'];
    let minAcceptedLevel = goal.itemLevel;
    let upgradingMarkId: string | undefined;
    const modTagCounts = new Map<string, number>();

    let sampleEn = t.sampleEn ?? t.group;
    let sampleZh = t.sampleZh ?? t.group;
    let sampleZhTw = t.sampleZhTw ?? t.group;

    for (const lv of CUTOFF_LEVELS) {
      const rep = reportsByCutoff[lv];
      const groups = t.side === 'P' ? rep.prefixGroups : rep.suffixGroups;
      const matches = t.groups && groups.filter((g) => t.groups!.includes(g.group));
      const hitGrp = matches ? {
        totalWeight: matches.reduce((sum, g) => sum + g.totalWeight, 0),
        tiers: matches.flatMap((g) => g.tiers),
      } : groups.find((g) => g.group === t.group);
      naturalFamilyWeight[lv] = hitGrp?.totalWeight ?? 0;
      let accW = 0;
      if (hitGrp) {
        const bestTier = hitGrp.tiers[0];
        if (lv === 0 && bestTier && !t.sampleZh) {
          const lines = cleanModPreview(bestTier.mod);
          sampleEn = lines.en;
          sampleZh = lines.zh;
          sampleZhTw = lines.zhTw;
        }
        if (!lv && naturalSource(t) && !t.groups && bestTier?.tierRank === t.maxTierRank + 1) {
          upgradingMarkId = upgrades.find((m) => !m.sideRestriction || m.sideRestriction === t.side)?.id;
          if (upgradingMarkId) {
            const fullProbe = { ...refState, itemLevel: 100 };
            const fullPool = computePoolProbabilities(fullProbe, primaryCtx, {
              pool: primaryPool,
              minLevel: 0,
              ignoreSlotCapacity: true,
            });
            const fullGrps = t.side === 'P' ? fullPool.prefixGroups : fullPool.suffixGroups;
            const upgradedTier = fullGrps
              .find((g) => g.group === t.group)
              ?.tiers.find((tier) => tier.tierRank === t.maxTierRank);
            if (upgradedTier) {
              const upgradedLines = cleanModPreview(upgradedTier.mod);
              sampleEn = upgradedLines.en;
              sampleZh = upgradedLines.zh;
              sampleZhTw = upgradedLines.zhTw;
            }
          }
        }
        for (const tier of hitGrp.tiers) {
          if (tier.tierRank <= t.maxTierRank + Number(!!upgradingMarkId)) {
            accW += tier.effectiveWeight;
            if (lv === 0) {
              minAcceptedLevel = Math.min(minAcceptedLevel, tier.mod.lv);
              for (const tg of tier.mod.tags ?? []) {
                modTagCounts.set(tg, (modTagCounts.get(tg) ?? 0) + 1);
              }
            }
          }
        }
      }
      const explicitSpecialPool = !naturalSource(t);
      naturalAcceptWeight[lv] = explicitSpecialPool ? 0 : accW;
      if (explicitSpecialPool) naturalFamilyWeight[lv] = 0;
      naturalTiers[lv] = explicitSpecialPool ? [] : (hitGrp?.tiers.map((tier) => ({ mod: tier.mod, weight: tier.effectiveWeight, rank: tier.tierRank })) ?? []);
    }

    let bestCatalystId: string | undefined;
    if ((isJewellery || refState.itemClass === 'Jewel') && modTagCounts.size > 0) {
      for (const cat of ctx.meta.catalysts) {
        if ((cat.targetCategory === 'jewel') !== (refState.itemClass === 'Jewel')) continue;
        if (cat.matchTags.some((mt) => modTagCounts.has(mt))) {
          bestCatalystId = cat.id;
          break;
        }
      }
    }

    const hasNaturalFamily =
      naturalFamilyWeight[0] > 0 ||
      ctx.mods.some(
        (m) =>
          modBelongsToPool(m, primaryPool) &&
          m.t === t.side &&
          m.g === t.group &&
          evaluateModSpawnTag(m, baseTags).canSpawn,
      );
    const alloyOptions: AnalyzedTargetMeta['alloyOptions'] = [];
    if (!t.groups && (t.sourcePool === 'alloy' || (!t.sourcePool && !hasNaturalFamily))) {
      for (const mod of alloys) {
        if (mod.g !== t.group || inferSide(mod) !== t.side) continue;
        const lines = cleanModPreview(mod);
        alloyOptions.push({
          mod, costEx: getMaterialPriceEx(`alloy:${mod.id}`, prices, ctx),
          previewEn: lines.en, previewZh: lines.zh, previewZhTw: lines.zhTw,
        });
      }
      alloyOptions.sort((a, b) => a.costEx - b.costEx);
      const best = alloyOptions[0];
      if (best && !t.sampleZh && !naturalAcceptWeight[0]) {
        sampleEn = best.previewEn;
        sampleZh = best.previewZh;
        sampleZhTw = best.previewZhTw;
      }
    }

    // Essence analysis
    const upgradeEssences: AnalyzedEssenceOption[] = [];
    const swapEssences: AnalyzedEssenceOption[] = [];
    let relaxedEssenceHint: AnalyzedEssenceOption | undefined;
    const essenceTierScore: Record<string, number> = {
      lesser: 1,
      normal: 2,
      greater: 3,
      perfect: 4,
      corrupted: 5,
    };
    const matchedEssences: Array<{
      ess: (typeof ctx.essences)[number];
      resolved: { mod: CompactItemModEntry; side: 'P' | 'S'; probability: number };
      outcomes: Array<{ side: 'P' | 'S'; group: string }>;
      outcomeGroups: string[];
    }> = [];

    for (const ess of ctx.essences) {
      if (upgradingMarkId || t.groups || t.sourcePool === 'bloodforged' || t.sourcePool === 'desecrated' || t.sourcePool === 'alloy') continue;
      const allOutcomes = resolveAllEssenceConcreteMods(ess, refState, ctx);
      if (!allOutcomes.length) continue;
      const outcomes = allOutcomes.map((o) => ({ side: o.side, group: o.mod.g }));
      const outcomeGroups = [...new Set(outcomes.map((o) => o.group))];
      for (const resolved of allOutcomes) {
        if (resolved.side !== t.side || resolved.mod.g !== t.group) continue;
        matchedEssences.push({ ess, resolved, outcomes, outcomeGroups });
      }
    }

    const essenceRankByModId = new Map<string, number>();
    if (matchedEssences.length > 0) {
      const bestByModId = new Map<string, { lv: number; tierScore: number; maxVal: number }>();
      for (const { ess, resolved } of matchedEssences) {
        const tierScore = essenceTierScore[ess.tier ?? ''] ?? 0;
        const maxVal = extractFirstMaxNumber(resolved.mod.s[0] ?? '');
        const prev = bestByModId.get(resolved.mod.id);
        if (!prev || resolved.mod.lv > prev.lv || tierScore > prev.tierScore || maxVal > prev.maxVal) {
          bestByModId.set(resolved.mod.id, { lv: resolved.mod.lv, tierScore, maxVal });
        }
      }
      [...bestByModId.entries()]
        .sort(([, a], [, b]) => (b.lv - a.lv) || (b.tierScore - a.tierScore) || (b.maxVal - a.maxVal))
        .forEach(([modId], idx) => essenceRankByModId.set(modId, idx + 1));
    }

    for (const { ess, resolved, outcomes, outcomeGroups } of matchedEssences) {
      const isUpgrade = ess.tier !== 'perfect' && ess.tier !== 'corrupted';
      const mappedRank = baseRankById.get(resolved.mod.id);
      let grantedTierRank: number;
      if (t.sourcePool === 'essence' || !hasNaturalFamily) {
        grantedTierRank = essenceRankByModId.get(resolved.mod.id) ?? 1;
      } else if (mappedRank !== undefined) {
        grantedTierRank = mappedRank;
      } else if (naturalTiers[0].length > 0) {
        grantedTierRank = inferNaturalEquivalentRank(resolved.mod.s[0] ?? '', naturalTiers[0]);
      } else {
        grantedTierRank = 1;
      }

      const satisfiesGoal = grantedTierRank <= t.maxTierRank;
      const lines = cleanModPreview(resolved.mod);
      const opt: AnalyzedEssenceOption = {
        essence: ess,
        mod: resolved.mod,
        modId: resolved.mod.id,
        side: resolved.side,
        isUpgrade,
        grantedTierRank,
        satisfiesGoal,
        costEx: getMaterialPriceEx(ess.id, prices, ctx),
        hitProbability: resolved.probability,
        outcomes,
        outcomeGroups,
        modPreviewEn: lines.en,
        modPreviewZh: lines.zh,
        modPreviewZhTw: lines.zhTw,
      };
      if (satisfiesGoal) {
        if (isUpgrade) upgradeEssences.push(opt);
        else swapEssences.push(opt);
        if (!t.sampleZh && naturalAcceptWeight[0] === 0) {
          sampleEn = lines.en;
          sampleZh = lines.zh;
          sampleZhTw = lines.zhTw;
        }
      } else if (isUpgrade && ess.tier === 'greater') {
        relaxedEssenceHint = opt;
      }
    }

    upgradeEssences.sort((a, b) => (a.costEx / a.hitProbability) - (b.costEx / b.hitProbability));
    swapEssences.sort((a, b) => (a.costEx / a.hitProbability) - (b.costEx / b.hitProbability));

    if (relaxedEssenceHint && upgradeEssences.length === 0 && relaxedEssenceHint.hitProbability >= 0.999) {
      const essZh = relaxedEssenceHint.essence.zh ?? relaxedEssenceHint.essence.en;
      const essTw = relaxedEssenceHint.essence.zhTw ?? essZh;
      globalInsights.push({
        en: `Tier Relaxation Tip: Relaxing "${sampleEn}" to T${relaxedEssenceHint.grantedTierRank} unlocks 100% deterministic Magic→Rare upgrade via ${relaxedEssenceHint.essence.en} (${relaxedEssenceHint.costEx} Ex).`,
        zh: `降阶省钱提示：若将「${sampleZh}」放宽至 T${relaxedEssenceHint.grantedTierRank}（${relaxedEssenceHint.modPreviewZh}），可在蓝升黄时用【${essZh}】（仅 ${relaxedEssenceHint.costEx} Ex）100% 必出！`,
        zhTw: `降階省錢提示：若將「${sampleZhTw}」放寬至 T${relaxedEssenceHint.grantedTierRank}（${relaxedEssenceHint.modPreviewZhTw}），可在藍升黃時用【${essTw}】（僅 ${relaxedEssenceHint.costEx} Ex）100% 必出！`,
      });
    }

    // Resistance Flux shortcut check (when this is the ONLY resistance target in `targets`)
    let fluxShortcut: AnalyzedTargetMeta['fluxShortcut'];
    if (naturalSource(t) && t.side === 'S' && targetResistCount === 1 && resistGroups.has(t.group)) {
      const fluxMap = {
        FireResistance: 'BlazingFlux',
        ColdResistance: 'ChillingFlux',
        LightningResistance: 'CracklingFlux',
        ChaosResistance: 'VoidFlux',
      } as const;
      const fluxId = fluxMap[t.group as keyof typeof fluxMap];
      const fluxDef = ctx.meta.fluxes.find((f) => f.id === fluxId);
      if (fluxDef) {
        const extraWeightByCutoff = {} as Record<CutoffLevel, number>;
        for (const lv of CUTOFF_LEVELS) {
          let extraW = 0;
          for (const srcGrp of elemResistGroups) {
            if (srcGrp === t.group) continue;
            const grpObj = reportsByCutoff[lv].suffixGroups.find((g) => g.group === srcGrp);
            if (!grpObj) continue;
            for (const tier of grpObj.tiers) {
              if (tier.tierRank <= t.maxTierRank) extraW += tier.effectiveWeight;
            }
          }
          extraWeightByCutoff[lv] = extraW;
        }
        if (extraWeightByCutoff[0] > 0) {
          fluxShortcut = {
            fluxId: fluxDef.id,
            fluxEn: fluxDef.en,
            fluxZh: fluxDef.zh,
            fluxZhTw: fluxDef.zhTw,
            costEx: getMaterialPriceEx(fluxDef.id, prices, ctx),
            extraWeightByCutoff,
          };
          if (t.group === 'ChaosResistance') {
            globalInsights.push({
              en: `Resistance Flux Shortcut: Chaos Resistance has base weight 250, whereas Fire/Cold/Lightning Resistance total weight 3000 (12x higher!). Rolling any equivalent-tier Elemental Resistance and applying ${fluxDef.en} (${fluxShortcut.costEx} Ex) dramatically slashes suffix cost.`,
              zh: `抗性溶剂捷径：混沌抗性原始权重仅 250，而三元素抗性合计权重达 3000（出货率高 12 倍）！求解器已自动纳入「出任意同阶元素抗性 → 用【${fluxDef.zh}】无损保阶转混沌抗」捷径。`,
              zhTw: `抗性溶劑捷徑：混沌抗性原始權重僅 250，而三元素抗性合計權重達 3000（出貨率高 12 倍）！求解器已自動納入「出任意同階元素抗性 → 用【${fluxDef.zhTw}】無損保階轉混沌抗」捷徑。`,
            });
          }
        }
      }
    }

    let aldur: AnalyzedTargetMeta['aldur'];
    const element = /Fire|Cold|Lightning/.exec(t.group)?.[0];
    // Aldur is irreversible and converts the entire item. Reserve it for the
    // finishing roll and reject goals where it could overwrite another hit.
    if (element && !t.groups && naturalAcceptWeight[0] && !fluxShortcut && !upgradingMarkId &&
        resolveDesecrationTargetGroup(refState.itemClass) === 'weapon' &&
        !targets.some(other => other !== t && /Fire|Cold|Lightning/.test(other.group))) {
      const rune = CRAFT_RUNE_CATALOG.find(r => r.id ===
        (element === 'Fire' ? 'PassionOfAldur' : element === 'Cold' ? 'BreathOfAldur' : 'IreOfAldur'))!;
      const socket = refState.socketCount <= refState.runes.length;
      const probe = { ...refState, socketCount: refState.socketCount + Number(socket) };
      if ((!socket || validateCraftAction(refState, { kind: 'currency', id: 'ArtificersOrb' }, [], ctx).valid) &&
          validateCraftAction(probe, { kind: 'socket_rune', runeName: rune.en }, [], ctx).valid) {
        const sourceIds = new Set<string>();
        const groups = t.side === 'P' ? reportsByCutoff[0].prefixGroups : reportsByCutoff[0].suffixGroups;
        for (const source of ['Fire', 'Cold', 'Lightning']) {
          if (source === element) continue;
          const group = groups.find(g => g.group === t.group.replaceAll(element, source));
          for (const tier of group?.tiers ?? []) {
            const id = tier.mod.id.replaceAll(source, element).replace(/_$/, '');
            const dest = naturalTiers[0].find(x => x.mod.id.replace(/_$/, '') === id)
              ?? naturalTiers[0].find(x => x.rank === tier.tierRank);
            if (dest && dest.rank <= t.maxTierRank) sourceIds.add(tier.mod.id);
          }
        }
        if (sourceIds.size) aldur = { rune, sourceIds,
          materials: { [rune.id]: 1, ...(socket ? { ArtificersOrb: 1 } : {}) } };
      }
    }
    analyzedTargets.push({
      aldur,
      index: idx,
      target: t,
      labelEn: sampleEn,
      labelZh: sampleZh,
      labelZhTw: sampleZhTw,
      naturalAcceptWeight,
      naturalFamilyWeight,
      naturalTiers,
      upgradingForgemark: !!upgradingMarkId, upgradingMarkId,
      addsTags: naturalTiers[0].find((tier) => tier.rank <= t.maxTierRank + Number(!!upgradingMarkId))?.mod.at ?? [],
      minAcceptedLevel,
      modTags: Array.from(modTagCounts.keys()),
      bestCatalystId,
      upgradeEssences,
      swapEssences,
      alloyOptions,
      relaxedEssenceHint,
      canRollNaturally: naturalAcceptWeight[0] > 0,
      canRollBloodforged: false,
      canRollDesecrated: false,
      fluxShortcut,
    });
  }

  // A flexible slot draws from a union of families. Reject impossible counts
  // before planning (including families unavailable at this item level).
  for (const tm of analyzedTargets) {
    const groups = tm.target.groups;
    if (!groups) continue;
    const available = new Set(tm.naturalTiers[0].filter((tier) => tier.rank <= tm.target.maxTierRank)
      .map((tier) => tier.mod.g));
    if (available.size < analyzedTargets.filter((slot) => slot.target.groups === groups).length) {
      tm.canRollNaturally = false;
    }
  }

  // Analyze Abyssal Desecration options for this base (fast pre-check first)
  const desecrateOptions: AnalyzedDesecrateOption[] = [];
  const desGroup = resolveDesecrationTargetGroup(refState.itemClass);
  // Side omens select from the same conditional pools. Only the cutoff and
  // boss tag change the underlying family and tier weights.
  const revealReports = new Map<string, AnalyzedDesecrateOption['reveal']>();
  const revealFor = (minLevel: number, requiredDesecrationTag?: string, upgraded = false) => {
    const key = `${minLevel}:${requiredDesecrationTag ?? ''}:${upgraded}`;
    let reveal = revealReports.get(key);
    if (!reveal) {
      let report = computePoolProbabilities(refState, ctx, {
        pool: 'desecrated', minLevel, requiredDesecrationTag, ignoreSlotCapacity: true,
      });
      if (upgraded) report = upgradedAbyssReport(report);
      reveal = {
        P: analyzeRevealSide(report.prefixGroups, analyzedTargets, sideStats.P[0].topBlocker?.group),
        S: analyzeRevealSide(report.suffixGroups, analyzedTargets, sideStats.S[0].topBlocker?.group),
      };
      revealReports.set(key, reveal);
    }
    return reveal;
  };
  const blockers: GoalAnalysisBundle['blockers'] = {};
  for (const side of ['P', 'S'] as const) {
    const top = sideStats[side][0].topBlocker;
    if (!desGroup || !top || top.shareOfNonTarget < 0.12 ||
        !analyzedTargets.some((t) => t.target.side === side && t.canRollNaturally)) continue;
    const bone = ctx.meta.bones.filter((b) => b.targetGroup === desGroup && b.minLevel <= goal.itemLevel &&
      goal.itemLevel <= (b.maxItemLevel ?? Infinity))
      .sort((a, b) => getMaterialPriceEx(a.id, prices, ctx) - getMaterialPriceEx(b.id, prices, ctx))[0];
    const omen = ctx.meta.omens.find((o) => o.id === (side === 'P' ? 'OmenofSinistralNecromancy' : 'OmenofDextralNecromancy'));
    if (!bone || !omen) continue;
    const spec: CraftSolverActionSpec = {
      kind: 'desecrate_block', action: { kind: 'bone', id: bone.id }, blockerGroup: top.group,
      omenIds: [omen.id], materialsPerAttempt: { [bone.id]: 1, [omen.id]: 1 },
      attemptCostEx: getMaterialPriceEx(bone.id, prices, ctx) + getMaterialPriceEx(omen.id, prices, ctx),
      labelEn: `${omen.en} + ${bone.en} · Desecrate to block ${top.en}`,
      labelZh: `${omen.zh} + ${bone.zh} · 主动渎灵屏蔽「${top.zh}」`,
      labelZhTw: `${omen.zhTw} + ${bone.zhTw} · 主動褻瀆屏蔽「${top.zhTw}」`,
    };
    const reveal = revealFor(bone.minLevel)[side];
    if (reveal.hasBlocker) blockers[side] = { spec, reveal };
  }
  if (desGroup) {
    const validBones = ctx.meta.bones.filter(
      (b) =>
        b.targetGroup === desGroup &&
        b.minLevel <= goal.itemLevel &&
        (!b.maxItemLevel || goal.itemLevel <= b.maxItemLevel),
    );
    const bossOmens: Array<{ id?: string; tag?: string }> = [{ id: undefined, tag: undefined }];
    const targetNeedsBossMod = analyzedTargets.some((tm) =>
      ctx.mods.some(
        (m) =>
          m.p === 'desecrated' &&
          m.t === tm.target.side &&
          m.g === tm.target.group &&
          (m.wk?.some(([k, v]) => v > 0 && k.endsWith('_mod')) ||
            m.tags?.some((tg) => tg.endsWith('_mod'))),
      ),
    );
    if ((desGroup === 'weapon' || desGroup === 'accessory') && targetNeedsBossMod) {
      bossOmens.push(
        { id: 'OmenoftheLiege', tag: 'amanamu_mod' },
        { id: 'OmenoftheSovereign', tag: 'ulaman_mod' },
        { id: 'OmenoftheBlackblooded', tag: 'kurgal_mod' },
      );
    }
    const sideOmens: Array<{ id?: string; side?: 'P' | 'S' }> = [
      { id: undefined, side: undefined },
      { id: 'OmenofSinistralNecromancy', side: 'P' },
      { id: 'OmenofDextralNecromancy', side: 'S' },
    ];

    for (const bone of validBones) {
      for (const boss of bossOmens) {
        const canMark = !boss.tag && refState.itemClass !== 'Jewel' &&
          ctx.essenceById.has('CurrencyCorruptedEssenceAbyss') &&
          analyzedTargets.some(t => t.target.sourcePool === 'desecrated' || t.target.maxTierRank <= 2);
        for (const sideOpt of [...sideOmens.map(o => ({ ...o, upgraded: false })),
          ...(canMark ? [{ id: undefined, side: undefined, upgraded: true }] : [])]) {
          const reveal = revealFor(bone.minLevel, boss.tag, sideOpt.upgraded);
          if (sideOpt.side ? !reveal[sideOpt.side].hasTarget : !reveal.P.hasTarget && !reveal.S.hasTarget) continue;
          for (const useEchoes of [false, true]) {
            const mats: Record<string, number> = { [bone.id]: 1 };
            let cost = getMaterialPriceEx(bone.id, prices, ctx);
            if (boss.id) {
              mats[boss.id] = 1;
              cost += getMaterialPriceEx(boss.id, prices, ctx);
            }
            if (sideOpt.id) {
              mats[sideOpt.id] = 1;
              cost += getMaterialPriceEx(sideOpt.id, prices, ctx);
            }
            if (useEchoes) {
              mats['OmenofAbyssalEchoes'] = 1;
              cost += getMaterialPriceEx('OmenofAbyssalEchoes', prices, ctx);
            }
            desecrateOptions.push({
              upgraded: sideOpt.upgraded,
              boneId: bone.id,
              boneEn: bone.en,
              boneZh: bone.zh,
              boneZhTw: bone.zhTw,
              reveal,
              bossOmenId: boss.id,
              sideOmenId: sideOpt.id,
              useEchoes,
              attemptCostEx: cost,
              materials: mats,
            });
          }
        }
      }
    }
  }

  const bloodReport = computePoolProbabilities(refState, ctx, { pool: 'bloodforged', ignoreSlotCapacity: true });
  for (const tm of analyzedTargets) {
    tm.canRollBloodforged = Boolean(!tm.upgradingForgemark && !tm.target.groups && (!tm.target.sourcePool || tm.target.sourcePool === 'bloodforged') && ctx.meta.marks?.some((m) => m.kind === 'bloodmark') &&
      [...bloodReport.prefixGroups, ...bloodReport.suffixGroups].some((g) =>
        g.side === tm.target.side && g.group === tm.target.group &&
        g.tiers.some((t) => t.tierRank <= tm.target.maxTierRank)));
  }

  // Feasibility check: every target must be obtainable via at least 1 mechanism,
  // and at most 1 target can be strictly Desecrated-only (max 1 Desecrated mod per item!).
  if (analyzedTargets.filter((tm) => tm.upgradingForgemark).length > 1) {
    return {
      refState, maxPrefixes: caps.maxPrefixes, maxSuffixes: caps.maxSuffixes,
      targets: analyzedTargets, sideStats, desecrateOptions, feasible: false, globalInsights,
      infeasibleReason: {
        en: 'Only one target can use an Upgrading Forgemark before the item fractures.',
        zh: '升阶印记会使物品分裂，只能升阶一条目标词缀。',
        zhTw: '升階印記會使物品分裂，只能升階一條目標詞綴。',
      },
    };
  }
  const requiredCrafts = analyzedTargets.filter((tm) =>
    !tm.canRollNaturally && !tm.canRollBloodforged && !tm.canRollDesecrated && !tm.upgradeEssences.length &&
    (tm.swapEssences.length || tm.alloyOptions.length));
  if (requiredCrafts.length > caps.maxCrafted) {
    return {
      refState, maxPrefixes: caps.maxPrefixes, maxSuffixes: caps.maxSuffixes,
      targets: analyzedTargets, sideStats, desecrateOptions, feasible: false, globalInsights,
      infeasibleReason: {
        en: `Only ${caps.maxCrafted} crafted modifier(s) from Alloys or Perfect/Corrupted Essences can fit on this base.`,
        zh: `该底材最多只能拥有 ${caps.maxCrafted} 条合金或完美、腐化精髓工艺词缀。`,
        zhTw: `該基底最多只能擁有 ${caps.maxCrafted} 條合金或完美、腐化精髓工藝詞綴。`,
      },
    };
  }
  let desecratedOnlyCount = 0;
  for (const tm of analyzedTargets) {
    const hasAlloy = tm.alloyOptions.length > 0;
    const hasEssence = tm.upgradeEssences.length > 0 || tm.swapEssences.length > 0;
    if (!tm.canRollNaturally && !tm.canRollBloodforged && !hasEssence && !hasAlloy && !tm.canRollDesecrated) {
      return {
        refState,
        maxPrefixes: caps.maxPrefixes,
        maxSuffixes: caps.maxSuffixes,
        targets: analyzedTargets,
        sideStats,
        desecrateOptions,
        feasible: false,
        infeasibleReason: {
          en: `Modifier "${tm.labelEn}" (≤T${tm.target.maxTierRank}) cannot spawn on ${goal.baseName} at Item Level ${goal.itemLevel}. Try raising Item Level or relaxing the Tier.`,
          zh: `目标词缀「${tm.labelZh}」（≤T${tm.target.maxTierRank}）在当前底材与物品等级（iLvl ${goal.itemLevel}）下无法生成，请提高物等或放宽 T 阶。`,
          zhTw: `目標詞綴「${tm.labelZhTw}」（≤T${tm.target.maxTierRank}）在目前基底與物品等級（iLvl ${goal.itemLevel}）下無法生成，請提高物等或放寬 T 階。`,
        },
        globalInsights,
      };
    }
    if (!tm.canRollNaturally && !tm.canRollBloodforged && !hasEssence && !hasAlloy && tm.canRollDesecrated) {
      desecratedOnlyCount += 1;
    }
  }

  if (desecratedOnlyCount > 1) {
    return {
      refState,
      maxPrefixes: caps.maxPrefixes,
      maxSuffixes: caps.maxSuffixes,
      targets: analyzedTargets,
      sideStats,
      desecrateOptions,
      feasible: false,
      infeasibleReason: {
        en: 'PoE 2 allows at most 1 Abyssal Desecrated modifier per item, but multiple Desecrated-only modifiers were selected.',
        zh: '流放之路 2 每件装备最多只能拥有 1 条深渊亵渎专属词缀，当前勾选了多条深渊专属词缀。',
        zhTw: '流亡黯道 2 每件裝備最多只能擁有 1 條深淵褻瀆專屬詞綴，目前勾選了多條深淵專屬詞綴。',
      },
      globalInsights,
    };
  }

  // Re-verify unique family assignment using only families actually achievable at this item level & tier.
  const achievableModsBySlot = analyzedTargets.map((tm) => {
    const options = new Map<string, { group: string; families?: readonly string[] }>();
    const add = (group: string, mod?: CompactItemModEntry) => {
      const families = mod && (resolveAffixFamilies(ctx, mod.id, group) ?? mod.families);
      options.set(JSON.stringify([group, families]), { group, families });
    };
    const effectiveMaxRank = tm.target.maxTierRank + Number(!!tm.upgradingForgemark);
    for (const tier of tm.naturalTiers[0]) {
      if (tier.rank <= effectiveMaxRank) add(tier.mod.g, tier.mod);
    }
    for (const opt of [...tm.upgradeEssences, ...tm.swapEssences, ...tm.alloyOptions]) {
      add(opt.mod.g, opt.mod);
    }
    if (tm.canRollBloodforged || tm.canRollDesecrated) {
      for (const mod of ctx.mods) {
        if (mod.g !== tm.target.group || mod.t !== tm.target.side || mod.lv > goal.itemLevel) continue;
        if ((tm.canRollBloodforged && mod.p === 'bloodforged') || (tm.canRollDesecrated && mod.p === 'desecrated')) {
          add(mod.g, mod);
        }
      }
    }
    if (tm.fluxShortcut && !options.size) add(tm.target.group);
    return [...options.values()];
  });
  // A modifier can exclude several families. Try the most constrained slots first.
  const orderedSlots = [...achievableModsBySlot].sort((a, b) => a.length - b.length);
  const canAssignMods = (index: number, exclusions: ReadonlySet<string>): boolean => {
    const options = orderedSlots[index];
    return !options || options.some(({ group, families }) => {
      if (hasModExclusion(exclusions, group, families)) return false;
      const next = new Set(exclusions);
      addModExclusions(next, group, families);
      return canAssignMods(index + 1, next);
    });
  };
  if (analyzedTargets.length > 1 &&
    (!hasDistinctFamilyAssignment(achievableModsBySlot.map(slot => slot.map(opt => opt.group))) ||
      !canAssignMods(0, new Set()))) {
    return {
      refState,
      maxPrefixes: caps.maxPrefixes,
      maxSuffixes: caps.maxSuffixes,
      targets: analyzedTargets,
      sideStats,
      desecrateOptions,
      feasible: false,
      infeasibleReason: {
        en: 'Available modifier families at this item level and tier cannot assign a distinct family to every target slot.',
        zh: '当前物等与 T 阶下可生成的互异词缀族数量不足，无法为每个目标槽位分配不同词缀族。',
        zhTw: '目前物等與 T 階下可生成的互異詞綴族數量不足，無法為每個目標槽位分配不同詞綴族。',
      },
      globalInsights,
    };
  }

  // Dynamic `addsTags` mutual-exclusion check (e.g. Fire % + Lightning % spell prefixes on Wand/Focus)
  const representativeNaturalMods: Array<{ tm: AnalyzedTargetMeta; mod: CompactItemModEntry }> = [];
  for (const tm of analyzedTargets) {
    if (!tm.canRollNaturally) continue;
    const grpList =
      tm.target.side === 'P' ? reportsByCutoff[0].prefixGroups : reportsByCutoff[0].suffixGroups;
    const bestMod = grpList.find((g) => g.group === tm.target.group)?.tiers[0]?.mod;
    if (bestMod) representativeNaturalMods.push({ tm, mod: bestMod });
  }
  for (let i = 0; i < representativeNaturalMods.length; i++) {
    for (let j = i + 1; j < representativeNaturalMods.length; j++) {
      const a = representativeNaturalMods[i]!;
      const b = representativeNaturalMods[j]!;
      const tagsWithA = new Set(baseTags);
      for (const at of a.mod.at ?? []) tagsWithA.add(at);
      const tagsWithB = new Set(baseTags);
      for (const at of b.mod.at ?? []) tagsWithB.add(at);
      if (
        !evaluateModSpawnTag(b.mod, tagsWithA).canSpawn &&
        !evaluateModSpawnTag(a.mod, tagsWithB).canSpawn
      ) {
        return {
          refState,
          maxPrefixes: caps.maxPrefixes,
          maxSuffixes: caps.maxSuffixes,
          targets: analyzedTargets,
          sideStats,
          desecrateOptions,
          feasible: false,
          infeasibleReason: {
            en: `"${a.tm.labelEn}" and "${b.tm.labelEn}" are mutually exclusive on ${goal.baseName} (rolling one adds a tag blocking the other).`,
            zh: `「${a.tm.labelZh}」与「${b.tm.labelZh}」在该底材上存在动态互斥标签（出一系元素法术词缀后会自动屏蔽另一系），无法同时自然骰出。`,
            zhTw: `「${a.tm.labelZhTw}」與「${b.tm.labelZhTw}」在該基底上存在動態互斥標籤（出一系元素法術詞綴後會自動屏蔽另一系），無法同時自然骰出。`,
          },
          globalInsights,
        };
      }
    }
  }

  const baseActiveTags = getActiveItemTags(refState, ctx);
  const activeTagsByMask = analyzedTargets.some((target) => target.addsTags.length)
    ? Array.from({ length: 1 << analyzedTargets.length }, (_, mask) => {
        const tags = new Set(baseActiveTags);
        for (const target of analyzedTargets) if (mask & (1 << target.index)) {
          for (const tag of target.addsTags) tags.add(tag);
        }
        return tags;
      }) : undefined;
  return {
    refState,
    maxPrefixes: caps.maxPrefixes,
    maxSuffixes: caps.maxSuffixes,
    targets: analyzedTargets,
    sideStats,
    desecrateOptions,
    feasible: true,
    blockers,
    ...(breachPromotion ? { breachPromotion } : {}),
    globalInsights,
    activeTagsByMask,
  };
}

/* ========================= Compressed-State Bellman MDP Engine ========================= */

interface AbstractMdpState {
  idx: number;
  key: string;
  rarity: 'N' | 'M' | 'R';
  mask: number;
  complete: boolean;
  jp: number;
  js: number;
  lockedMask: number;
  crafted: number;
  blockSide?: 'P' | 'S';
  abyssSide?: 'P' | 'S';
  des: 0 | 1 | 2; // 0 = none, 1 = junk desecrated mod present, 2 = target desecrated mod present
}

interface MdpTransition {
  toIdx: number;
  prob: number;
}

interface MdpCandidateAction {
  spec: CraftSolverActionSpec;
  /** Extra expected material cost embedded inside sub-transitions (e.g. Flux conversion on hit, reset base on miss). */
  expectedExtraCostEx: number;
  /** Expected conditional materials corresponding to `expectedExtraCostEx` (per action attempt). */
  expectedExtraMaterials?: Record<string, number>;
  transitions: MdpTransition[];
}

function encodeStateKey(
  rarity: 'N' | 'M' | 'R',
  mask: number,
  jp: number,
  js: number,
  des: 0 | 1 | 2,
  crafted = 0,
): string {
  const key = `${rarity}:${mask}:${jp}:${js}:${des}`;
  return crafted > 0 ? `${key}:c${crafted}` : key;
}

function countSideTargetsInMask(
  mask: number,
  targets: readonly AnalyzedTargetMeta[],
  side: 'P' | 'S',
): number {
  let c = 0;
  for (let i = 0; i < targets.length; i++) {
    if ((mask & (1 << i)) !== 0 && targets[i]!.target.side === side) c += 1;
  }
  return c;
}

/**
 * Computes exact single-add roll outcome probabilities from `(mask, jp, js)` at `cutoff`
 * on allowed side(s) `allowedSides` (`['P', 'S']` or `['P']` or `['S']`), with optional Catalyst boost.
 */
function computeSingleRollOutcomesUncached(
  bundle: GoalAnalysisBundle,
  mask: number,
  jp: number,
  js: number,
  cutoff: CutoffLevel,
  allowedSides: readonly ('P' | 'S')[],
  opts?: {
    catalystMatchTags?: readonly string[];
    catalystMultiplier?: number;
    allowFluxShortcut?: boolean;
    blockTopJunkSide?: 'P' | 'S';
    homogenising?: boolean;
  },
): {
  targetHits: Array<{ targetIdx: number; prob: number; fluxCost?: number; fluxId?: string; fluxProb?: number }>;
  aldurProb?: number;
  junkPProb: number;
  junkSProb: number;
  valid: boolean;
} {
  const hitP = countSideTargetsInMask(mask, bundle.targets, 'P');
  const hitS = countSideTargetsInMask(mask, bundle.targets, 'S');
  const openP = allowedSides.includes('P') && hitP + jp < bundle.maxPrefixes;
  const openS = allowedSides.includes('S') && hitS + js < bundle.maxSuffixes;
  if (!openP && !openS) {
    return { targetHits: [], junkPProb: 0, junkSProb: 0, valid: false };
  }

  const catSet =
    opts?.catalystMatchTags && opts.catalystMatchTags.length > 0
      ? new Set(opts.catalystMatchTags)
      : null;
  const catMult = opts?.catalystMultiplier && opts.catalystMultiplier > 1 ? opts.catalystMultiplier : 1;

  const activeTags = bundle.activeTagsByMask?.[mask];
  const sharedTags = opts?.homogenising
    ? new Set(bundle.targets.flatMap((tm) => mask & (1 << tm.index) ? tm.modTags : []))
    : undefined;
  const eligibleMod = (mod: CompactItemModEntry) =>
    (!sharedTags || mod.tags?.some((tag) => sharedTags.has(tag))) &&
    (!activeTags || evaluateModSpawnTag(mod, activeTags).canSpawn);
  const computeSideAvailWeight = (side: 'P' | 'S') => {
    const baseStats = bundle.sideStats[side][cutoff];
    const blocked = opts?.blockTopJunkSide === side ? baseStats.topBlocker : undefined;
    let nonTargetW = 0;
    if (!catSet && !activeTags && !sharedTags) {
      nonTargetW = baseStats.nonTargetTotalWeight - (blocked?.weight ?? 0);
    } else {
      for (const m of baseStats.nonTargetMods) {
        if (blocked?.group === m.mod.g || !eligibleMod(m.mod)) continue;
        const mult = catSet && m.tags.some((t) => catSet.has(t)) ? catMult : 1;
        nonTargetW += m.weight * mult;
      }
    }
    // Rough finite-pool correction as junk fills slots (average junk group ~3500 weight)
    const junkCount = (side === 'P' ? jp : js) - Number(opts?.blockTopJunkSide === side);
    const shrink = nonTargetW > 0 ? Math.max(0.4, 1 - junkCount * 0.06) : 1;
    let availW = nonTargetW * shrink;

    const sideTargetWeights: Array<{
      idx: number;
      hitW: number;
      lowTierJunkW: number;
      fluxExtraW: number;
      fluxRef?: AnalyzedTargetMeta['fluxShortcut'];
    }> = [];

    for (const tm of bundle.targets) {
      if (tm.target.side !== side) continue;
      if ((mask & (1 << tm.index)) !== 0) continue; // Already on item -> blocked by mod group!
      const boost =
        catSet && catMult > 1 && tm.modTags.some((tag) => catSet.has(tag)) ? catMult : 1;
      const eligible = activeTags || sharedTags ? tm.naturalTiers[cutoff].filter((tier) => eligibleMod(tier.mod)) : undefined;
      let hitW = (eligible ? eligible.filter((tier) => tier.rank <= tm.target.maxTierRank + Number(!!tm.upgradingForgemark)).reduce((sum, tier) => sum + tier.weight, 0) : tm.naturalAcceptWeight[cutoff]) * boost;
      let famW = (eligible ? eligible.reduce((sum, tier) => sum + tier.weight, 0) : tm.naturalFamilyWeight[cutoff]) * boost;
      if (tm.target.groups) {
        // Only the first open slot owns the union. The mask stores the number
        // of occupied families, so average their excluded weight without replacement.
        const slots = bundle.targets.filter((slot) => slot.target.groups === tm.target.groups);
        if (slots.find((slot) => !(mask & (1 << slot.index))) !== tm) continue;
        const taken = slots.filter((slot) => mask & (1 << slot.index)).length;
        if (taken) {
          const families = new Set(tm.naturalTiers[0].filter((tier) => tier.rank <= tm.target.maxTierRank)
            .map((tier) => tier.mod.g));
          const fraction = Math.max(0, 1 - taken / families.size);
          const unrollable = (eligible ?? tm.naturalTiers[cutoff]).reduce((sum, tier) =>
            sum + (families.has(tier.mod.g) ? 0 : tier.weight * boost), 0);
          hitW *= fraction;
          famW = unrollable + (famW - unrollable) * fraction;
        }
      }
      const lowTierJunkW = Math.max(0, famW - hitW);
      availW += famW;

      let fluxExtraW = 0;
      if (opts?.allowFluxShortcut && !sharedTags && tm.fluxShortcut && side === 'S') {
        // Valid when no other elemental resistance conflicts on suffix
        const noConflictProb = Math.pow(0.84, js);
        fluxExtraW = tm.fluxShortcut.extraWeightByCutoff[cutoff] * noConflictProb;
      }
      sideTargetWeights.push({
        idx: tm.index,
        hitW,
        lowTierJunkW,
        fluxExtraW,
        fluxRef: fluxExtraW > 0 ? tm.fluxShortcut : undefined,
      });
    }

    return { availW, sideTargetWeights };
  };

  const pData = openP ? computeSideAvailWeight('P') : { availW: 0, sideTargetWeights: [] };
  const sData = openS ? computeSideAvailWeight('S') : { availW: 0, sideTargetWeights: [] };
  const totalW = pData.availW + sData.availW;

  if (totalW <= 0) {
    return { targetHits: [], junkPProb: 0, junkSProb: 0, valid: false };
  }

  const targetHits: Array<{ targetIdx: number; prob: number; fluxCost?: number; fluxId?: string; fluxProb?: number }> = [];
  let sumTargetP = 0;
  for (const tw of pData.sideTargetWeights) {
    if (tw.hitW > 0) {
      const prob = tw.hitW / totalW;
      targetHits.push({ targetIdx: tw.idx, prob });
      sumTargetP += prob;
    }
  }

  let sumTargetS = 0;
  for (const tw of sData.sideTargetWeights) {
    const directProb = tw.hitW / totalW;
    const fluxProb = Math.min(Math.max(0, sData.availW - tw.hitW) / totalW, tw.fluxExtraW / totalW);
    if (directProb + fluxProb > 0) {
      targetHits.push({
        targetIdx: tw.idx,
        prob: directProb + fluxProb,
        fluxCost: fluxProb * (tw.fluxRef?.costEx ?? 0),
        ...(fluxProb > 0 && tw.fluxRef ? { fluxId: tw.fluxRef.fluxId, fluxProb } : {}),
      });
      sumTargetS += directProb + fluxProb;
    }
  }

  const junkPProb = Math.max(0, pData.availW / totalW - sumTargetP);
  const junkSProb = Math.max(0, sData.availW / totalW - sumTargetS);

  let aldurProb = 0;
  if (opts?.allowFluxShortcut && !sharedTags && targetHits.length === 1 && popcount(mask) === bundle.targets.length - 1) {
    const tm = bundle.targets[targetHits[0]!.targetIdx]!;
    if (tm.aldur) {
      const side = tm.target.side;
      const stats = bundle.sideStats[side][cutoff];
      const blocked = opts.blockTopJunkSide === side ? stats.topBlocker?.group : undefined;
      const junk = (side === 'P' ? jp : js) - Number(!!blocked);
      for (const m of stats.nonTargetMods) {
        if (m.mod.g !== blocked && tm.aldur.sourceIds.has(m.mod.id) && eligibleMod(m.mod))
          aldurProb += m.weight * Math.max(0.4, 1 - junk * 0.06) / totalW;
      }
    }
  }
  return { targetHits, junkPProb, junkSProb, aldurProb, valid: true };
}

const rollOutcomeCaches = new WeakMap<GoalAnalysisBundle, Map<string, ReturnType<typeof computeSingleRollOutcomesUncached>>>();

function computeSingleRollOutcomes(
  ...args: Parameters<typeof computeSingleRollOutcomesUncached>
): ReturnType<typeof computeSingleRollOutcomesUncached> {
  const [bundle, mask, jp, js, cutoff, sides, options] = args;
  let cache = rollOutcomeCaches.get(bundle);
  if (!cache) { cache = new Map(); rollOutcomeCaches.set(bundle, cache); }
  const key = `${mask}:${jp}:${js}:${cutoff}:${sides.join('')}:${options?.catalystMatchTags?.join(',') ?? ''}:${options?.catalystMultiplier ?? 1}:${options?.allowFluxShortcut ? 1 : 0}${options?.blockTopJunkSide ?? ''}:${Number(!!options?.homogenising)}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const result = computeSingleRollOutcomesUncached(...args);
  cache.set(key, result);
  return result;
}

function mergeTransitions(raw: MdpTransition[]): MdpTransition[] {
  const map = new Map<number, number>();
  let sum = 0;
  for (const t of raw) {
    if (t.prob <= 1e-9) continue;
    map.set(t.toIdx, (map.get(t.toIdx) ?? 0) + t.prob);
    sum += t.prob;
  }
  if (sum <= 0) return [];
  const norm = 1 / sum;
  return Array.from(map.entries()).map(([toIdx, p]) => ({ toIdx, prob: p * norm }));
}

/**
 * Weighted subsets of distinct junk families, conditional on side occupancy.
 * The coefficient at k counts draws containing no lower roll and k ties.
 * Removing each family after one draw avoids treating filled slots as independent.
 */
function whittlingTies(pool: Array<{ group: string; level: number; weight: number }>, slots: number, level: number) {
  if (!slots) return [1];
  const groups = new Map<string, { total: number; equal: number; above: number }>();
  for (const m of pool) {
    const g = groups.get(m.group) ?? { total: 0, equal: 0, above: 0 };
    g.total += m.weight;
    if (m.level === level) g.equal += m.weight;
    if (m.level > level) g.above += m.weight;
    groups.set(m.group, g);
  }
  if (!groups.size) return [1];
  slots = Math.min(groups.size, slots);
  const total = new Float64Array(slots + 1);
  const ties = Array.from(total, () => new Float64Array(slots + 1));
  total[0] = ties[0]![0] = 1;
  for (const g of groups.values()) {
    for (let n = slots; n > 0; n--) {
      total[n] = total[n]! + total[n - 1]! * g.total;
      const row = ties[n]!, prev = ties[n - 1]!;
      for (let k = 0; k <= n; k++) {
        row[k] = row[k]! + prev[k]! * g.above + (k ? prev[k - 1]! * g.equal : 0);
      }
    }
  }
  return Array.from(ties[slots]!, w => w / total[slots]!);
}

interface StrategyConfig {
  strategyId: RouteStrategyId;
  allowHighEndOmens: boolean;
  fracturedTargetIdx: number; // -1 if starting from white base
}

function solveMdpForStrategy(
  bundle: GoalAnalysisBundle,
  goal: CraftRouteGoal,
  prices: CraftPriceTable,
  ctx: CraftDataContext,
  cfg: StrategyConfig,
): {
  actionsByState: MdpCandidateAction[][];
  startIdx: number;
  goalMask: number;
  states: AbstractMdpState[];
  stateByKey: Map<string, AbstractMdpState>;
  bestActionByIdx: Array<MdpCandidateAction | null>;
  V: Float64Array;
  converged: boolean;
} {
  const maxCrafted = bundle.targets.some((tm) => tm.swapEssences.length || tm.alloyOptions.length)
    ? getAffixCapacities(bundle.refState).maxCrafted : 0;
  const craftedOnlyMask = bundle.targets.reduce((mask, tm) =>
    !tm.canRollNaturally && !tm.canRollBloodforged && !tm.canRollDesecrated && !tm.upgradeEssences.length
      ? mask | (1 << tm.index) : mask, 0);
  const swapMask = bundle.targets.reduce((mask, tm) =>
    tm.swapEssences.length ? mask | (1 << tm.index) : mask, 0);
  // Reserve known crafts first (including permanent Breach), then assign
  // remaining crafts to swappable natural hits before attributing any to junk.
  const craftedHits = (st: AbstractMdpState) => {
    const required = st.mask & craftedOnlyMask;
    const optional = st.mask & swapMask & ~required & ~st.lockedMask;
    return popcount(required) + Math.min(popcount(optional), Math.max(0, st.crafted - popcount(required)));
  };
  const craftedAfterRemoval = (st: AbstractMdpState, mask: number, jp: number, js: number) => {
    const lost = st.mask & ~mask;
    const removedCraft = (lost & craftedOnlyMask) ||
      (lost & swapMask && st.crafted > popcount(st.mask & craftedOnlyMask));
    return Math.min(popcount(mask) + jp + js, Math.max(0, st.crafted - Number(!!removedCraft)));
  };
  const K = bundle.targets.length;
  const goalMask = (1 << K) - 1;
  const baseLockedMask = cfg.fracturedTargetIdx >= 0 ? 1 << cfg.fracturedTargetIdx : 0;
  const upgrade = bundle.targets.find((tm) => tm.upgradingForgemark);
  const upgradeBit = upgrade ? 1 << upgrade.index : 0;
  const upgradeMark = upgrade && ctx.meta.marks?.find((m) => m.id === upgrade.upgradingMarkId);
  const markTargets = bundle.targets.filter((tm) => tm.canRollNaturally || tm.canRollBloodforged)
    .sort((a, b) => a.target.side.localeCompare(b.target.side) || a.index - b.index);
  const mayMark = !upgrade && !baseLockedMask && Boolean(ctx.meta.marks?.length) &&
    (markTargets.filter((tm) => tm.canRollNaturally).length >= 2 || markTargets.some((tm) => tm.canRollBloodforged));
  const markLockedMask = mayMark ? markTargets.reduce((mask, tm) => mask | (1 << tm.index), 0) : 0;
  const isBreachSwap = (tm: AnalyzedTargetMeta) => tm.swapEssences[0]?.essence.id === 'CurrencyCorruptedEssenceBreach';
  const breachTargetMask = bundle.targets.reduce((mask, tm) => isBreachSwap(tm) ? mask | (1 << tm.index) : mask, 0);
  const primary = !upgrade && !baseLockedMask && K > 1 && ctx.meta.currencies.some((c) => c.id === 'FracturingOrb')
    ? fractureTarget(bundle, goal) : undefined;
  const primaryMask = primary ? 1 << primary.index : 0;
  const minPhaseCrafted = (lockedMask: number) => Math.min(maxCrafted, popcount(lockedMask & breachTargetMask));
  let activeLockedMask = baseLockedMask;
  const phaseKey = (key: string, lockedMask: number) => lockedMask === baseLockedMask ? key : `${key}:f${lockedMask}`;
  const states: AbstractMdpState[] = [];
  const stateByKey = new Map<string, AbstractMdpState>();

  const addState = (rarity: 'N' | 'M' | 'R', mask: number, jp: number, js: number, des: 0 | 1 | 2, lockedMask = baseLockedMask, crafted = 0, blockSide?: 'P' | 'S') => {
    const key = phaseKey(encodeStateKey(rarity, mask, jp, js, des, crafted) + (blockSide ? ':b' + blockSide : ''), lockedMask);
    let st = stateByKey.get(key);
    if (!st) {
      const complete = !bundle.breachPromotion && mask === goalMask && (lockedMask & upgradeBit) === upgradeBit;
      st = { idx: states.length, key, rarity, mask, complete, jp, js, des, lockedMask, crafted, blockSide };
      states.push(st);
      stateByKey.set(key, st);
    }
    return st;
  };

  const desTargetMask = bundle.targets.reduce((mask, tm) => tm.canRollDesecrated ? mask | (1 << tm.index) : mask, 0);
  const desOnlyMask = bundle.targets.reduce((mask, tm) =>
    tm.canRollDesecrated && !tm.canRollNaturally && !tm.canRollBloodforged && !tm.upgradeEssences.length &&
      !tm.swapEssences.length && !tm.alloyOptions.length ? mask | (1 << tm.index) : mask, 0);
  // The mask omits the source of mixed-pool hits. Split a removal over
  // possible carriers, except when a dedicated Desecrated target pins it.
  const afterRemoval = (st: AbstractMdpState, mask: number, jp: number, js: number,
    visit: (des: AbstractMdpState['des'], crafted: number, probability: number) => void) => {
    const crafted = craftedAfterRemoval(st, mask, jp, js);
    if (st.des !== 2 || mask === st.mask) {
      visit(st.des === 1 && !jp && !js ? 0 : st.des, crafted, 1);
      return;
    }
    const carriers = (st.mask & desOnlyMask) || (st.mask & desTargetMask & ~st.lockedMask) || (st.mask & desTargetMask);
    const removed = popcount(carriers & ~mask) / popcount(carriers);
    if (removed > 0) visit(0, crafted, removed);
    if (removed < 1) visit(2, crafted, 1 - removed);
  };
  // The states array doubles as a FIFO queue. Intern a destination only when
  // an action discovers it, instead of enumerating every mask × slots × phase.
  const startState = baseLockedMask
    ? addState('R', baseLockedMask, 0, 0, 0)
    : addState('N', 0, 0, 0, 0);
  const findState = (key: string, lockedMask = activeLockedMask) => {
    const known = stateByKey.get(phaseKey(key, lockedMask));
    if (known) return known;
    const [rarity, m, p, s, d, ...flags] = key.split(':');
    if (rarity !== 'R' && rarity !== 'M') return;
    const mask = Number(m), jp = Number(p), js = Number(s), des = Number(d);
    const crafted = Number(flags.find(f => f.startsWith('c'))?.slice(1) ?? 0);
    const block = flags.find(f => f.startsWith('b'))?.slice(1);
    if (flags.some(f => f.startsWith('f')) || (mask & lockedMask) !== lockedMask ||
        jp < 0 || js < 0 || crafted > maxCrafted || crafted < minPhaseCrafted(lockedMask) ||
        crafted > popcount(mask) + jp + js || (des === 2 && !(mask & desTargetMask)) ||
        (des === 1 && !jp && !js) || (block === 'P' && !jp) || (block === 'S' && !js) ||
        countSideTargetsInMask(mask, bundle.targets, 'P') + jp > (rarity === 'M' ? 1 : bundle.maxPrefixes) ||
        countSideTargetsInMask(mask, bundle.targets, 'S') + js > (rarity === 'M' ? 1 : bundle.maxSuffixes)) return;
    return addState(rarity, mask, jp, js, des as 0 | 1 | 2, lockedMask, crafted,
      block === 'P' || block === 'S' ? block : undefined);
  };
  // A partially crafted workbench can be a second entry point, including
  // states that a fresh-base policy never visits (e.g. a carried desecration).
  if (goal.startingItem?.baseName === goal.baseName) {
    const live = matchWorkbench(goal.startingItem, bundle.targets, {
      P: bundle.blockers?.P?.spec.blockerGroup, S: bundle.blockers?.S?.spec.blockerGroup,
    });
    if ((live.locked & baseLockedMask) === baseLockedMask) {
      const liveKey = live.stateKey(stateByKey, live.locked, live.jp, live.js, undefined, true);
      if (!findState(liveKey, live.locked)) findState(live.stateKey(stateByKey, live.locked), live.locked);
    }
  }

  // Imported Alloy carriers are legal live entry points even for an Alloy-only goal.
  if (!baseLockedMask && bundle.targets.some(t => t.alloyOptions.length)) {
    for (const side of ['P', 'S'] as const) {
      if (ctx.mods.some(m => modBelongsToPool(m, 'alloy') && m.t === side))
        findState(encodeStateKey('R', 0, Number(side === 'P'), Number(side === 'S'), 0, 1));
    }
  }
  let promotedGoalState: AbstractMdpState | undefined;
  if (bundle.breachPromotion) {
    promotedGoalState = {
      idx: states.length,
      key: 'PROMOTED_GOAL',
      rarity: 'R',
      mask: goalMask,
      complete: true,
      jp: 0,
      js: 0,
      des: 0,
      lockedMask: ~0,
      crafted: maxCrafted,
    };
    states.push(promotedGoalState);
    stateByKey.set(promotedGoalState.key, promotedGoalState);
  }

  const resetBaseCost =
    cfg.fracturedTargetIdx >= 0
      ? getMaterialPriceEx('OrbofAnnulment', prices, ctx) * 2
      : getMaterialPriceEx('__white_base__', prices, ctx);

  const actionsByState: MdpCandidateAction[][] = [];

  const currencyById = new Map(ctx.meta.currencies.map((c) => [c.id, c]));
  const omenById = new Map(ctx.meta.omens.map((o) => [o.id, o]));
  const curName = (id: string) => {
    const c = currencyById.get(id);
    return {
      en: c?.en ?? id,
      zh: c?.zh ?? id,
      zhTw: c?.zhTw ?? id,
      minLv: (c?.minLevel ?? 0) as CutoffLevel,
    };
  };

  const omenName = (id: string) => {
    const o = omenById.get(id);
    return { en: o?.en ?? id, zh: o?.zh ?? id, zhTw: o?.zhTw ?? id };
  };

  // The outcome cache already keys rolls by mask, junk counts and all roll options.
  // Chaos variants and second Exalt rolls often visit the same intermediate state.
  type RollTransitions = {
    transitions: MdpTransition[];
    extraFluxCost: number;
    extraFluxMaterials?: Record<string, number>;
  };
  const conversions = new WeakMap<MdpTransition[], { target: AnalyzedTargetMeta; prob: number }>();
  const rollTransitions = new Map<string, WeakMap<ReturnType<typeof computeSingleRollOutcomes>, RollTransitions>>();
  const makeRollTransitions = (
    nextRarity: 'M' | 'R',
    st: AbstractMdpState,
    outcomes: ReturnType<typeof computeSingleRollOutcomes>,
    desOverride?: 0 | 1 | 2,
  ): RollTransitions => {
    const desVal = desOverride ?? st.des;
    const phase = `${st.blockSide ?? ''}:${nextRarity}:${activeLockedMask}:${desVal}:${st.crafted}`;
    let cache = rollTransitions.get(phase);
    if (!cache) {
      cache = new WeakMap();
      rollTransitions.set(phase, cache);
    }
    const cached = cache.get(outcomes);
    if (cached) return cached;
    const raw: MdpTransition[] = [];
    let extraFluxCost = 0;
    let extraFluxMaterials: Record<string, number> | undefined;
    const rollState = (mask: number, p: number, s: number) => findState(
      encodeStateKey(nextRarity, mask, p, s, desVal, st.crafted) + (st.blockSide && desVal === 1 ? ':b' + st.blockSide : ''));
    for (const hit of outcomes.targetHits) {
      const nextSt = rollState(st.mask | (1 << hit.targetIdx), st.jp, st.js);
      if (nextSt) {
        raw.push({ toIdx: nextSt.idx, prob: hit.prob });
        extraFluxCost += hit.fluxCost ?? 0;
        if (hit.fluxId && hit.fluxProb && hit.fluxProb > 0) {
          extraFluxMaterials ??= {};
          extraFluxMaterials[hit.fluxId] = (extraFluxMaterials[hit.fluxId] ?? 0) + hit.fluxProb;
        }
      }
    }
    if (outcomes.junkPProb > 0) {
      const nextSt = rollState(st.mask, st.jp + 1, st.js);
      if (nextSt) raw.push({ toIdx: nextSt.idx, prob: outcomes.junkPProb });
    }
    if (outcomes.junkSProb > 0) {
      const nextSt = rollState(st.mask, st.jp, st.js + 1);
      if (nextSt) raw.push({ toIdx: nextSt.idx, prob: outcomes.junkSProb });
    }
    const result: RollTransitions = {
      transitions: mergeTransitions(raw),
      extraFluxCost,
      ...(extraFluxMaterials ? { extraFluxMaterials } : {}),
    };
    if (outcomes.aldurProb) conversions.set(result.transitions, {
      target: bundle.targets[outcomes.targetHits[0]!.targetIdx]!, prob: outcomes.aldurProb,
    });
    cache.set(outcomes, result);
    return result;
  };

  // A bounded restart policy for simultaneous marks avoids adding 2^K fracture masks.
  // All carriers are marked before the bench is used (marks are forbidden after the first fracture).
  const eligibleMarks = eligibleItemMarks(bundle.refState, ctx).sort((a, b) => getMaterialPriceEx(a.id, prices, ctx) - getMaterialPriceEx(b.id, prices, ctx));
  const wipeMark = eligibleMarks.find((mark) => mark.kind === 'forgemark');
  const buildMarkMacro = (mask: number) => {
    const missing = markTargets.filter((tm) => !(mask & (1 << tm.index)));
    if (!missing.length || (mask && (missing.length > 3 || missing.length !== K - popcount(mask)))) return;
    const probe: CraftingItemState = { ...bundle.refState, prefixes: [], suffixes: [] };
    // Probe in bench order, blocking the groups and dynamic tags of preserved hits.
    for (const tm of bundle.targets) {
      if (!(mask & (1 << tm.index))) continue;
      const list = tm.target.side === 'P' ? probe.prefixes : probe.suffixes;
      const group = tm.target.groups ? tm.naturalTiers[0].find((tier) =>
        tier.rank <= tm.target.maxTierRank && !list.some((aff) => aff.group === tier.mod.g))?.mod.g : tm.target.group;
      if (!group) return;
      list.push({
        uid: `kept-${tm.index}`, modId: '', pool: tm.target.sourcePool ?? 'item',
        side: tm.target.side, group, level: tm.minAcceptedLevel,
        rolls: [], enLines: [], zhLines: [], zhTwLines: [], addsTags: tm.addsTags,
      });
    }
    const plan: NonNullable<CraftSolverActionSpec['markPlan']> = [];
    const materials: Record<string, number> = {};
    let hitProbability = 1;
    let cost = Math.max(0, prices.materials.ReforgingBench ?? 0);
    let bloodUsed = false;
    let blockedMask = mask;
    for (const tm of missing) {
      const blood = tm.canRollBloodforged && !tm.canRollNaturally;
      if (blood && bloodUsed) return;
      bloodUsed ||= blood;
      const candidates = eligibleMarks.filter((m) =>
        m.kind === (blood ? 'bloodmark' : 'forgemark') &&
        (!m.sideRestriction || m.sideRestriction === tm.target.side));
      let best: { id: string; probability: number; cost: number; tier: CompactItemModEntry; rank: number } | undefined;
      for (const mark of candidates) {
        const cutoff = mark.minLevel as CutoffLevel;
        let probability: number;
        let tier: CompactItemModEntry;
        let rank: number;
        // With static tags only the weights of already occupied groups change.
        // Reuse the cutoff report instead of rescanning every mod for every mask.
        if (!blood && tm.naturalTiers[cutoff] &&
            !bundle.targets.some((hit) => (blockedMask & (1 << hit.index)) && (!hit.canRollNaturally || hit.target.groups)) &&
            ![...probe.prefixes, ...probe.suffixes].some((a) => a.addsTags?.length)) {
          const first = tm.naturalTiers[cutoff].find((t) => t.rank <= tm.target.maxTierRank);
          if (!first) continue;
          let total = bundle.sideStats[tm.target.side][cutoff].totalWeight;
          for (const hit of bundle.targets) {
            if (!(blockedMask & (1 << hit.index)) || hit.target.side !== tm.target.side) continue;
            total -= hit.naturalFamilyWeight[cutoff];
          }
          if (total <= 0) continue;
          probability = tm.naturalAcceptWeight[cutoff] / total;
          tier = first.mod;
          rank = first.rank;
        } else {
          const report = computePoolProbabilities(probe, ctx, {
            pool: blood ? 'bloodforged' : undefined, allowedSides: [tm.target.side],
            minLevel: mark.minLevel, bloodforgedFaction: mark.bloodforgedFaction,
          });
          const tiers = [...report.prefixGroups, ...report.suffixGroups]
            .filter((g) => tm.target.groups?.includes(g.group) ?? (g.group === tm.target.group))
            .flatMap((g) => g.tiers.filter((t) => t.tierRank <= tm.target.maxTierRank));
          probability = tiers.reduce((sum, t) => sum + t.probability, 0);
          if (!probability || !tiers[0]) continue;
          tier = tiers[0].mod;
          rank = tiers[0].tierRank;
        }
        const markCost = getMaterialPriceEx(mark.id, prices, ctx);
        if (!best || markCost / probability < best.cost / best.probability) {
          best = { id: mark.id, probability, cost: markCost, tier, rank };
        }
      }
      if (!best) return;
      blockedMask |= 1 << tm.index;
      hitProbability *= best.probability;
      cost += best.cost;
      materials[best.id] = (materials[best.id] ?? 0) + 1;
      plan.push({ markId: best.id, side: tm.target.side, targetIndex: tm.index });
      const affix: CraftedAffixInstance = {
        uid: `bench-target-${tm.index}`, modId: best.tier.id, pool: best.tier.p,
        side: tm.target.side, group: best.tier.g, level: best.tier.lv, tierRank: best.rank,
        rolls: [], enLines: [], zhLines: [], zhTwLines: [], addsTags: best.tier.at,
      };
      (tm.target.side === 'P' ? probe.prefixes : probe.suffixes).push(affix);
    }
    const spec: CraftSolverActionSpec = {
      kind: 'craft_action', action: { kind: 'reforge_marks' }, omenIds: [], markPlan: plan,
      attemptCostEx: cost, materialsPerAttempt: materials,
      labelEn: 'Mark unwanted modifiers → Reforging Bench (restart on any miss)',
      labelZh: '仅铭刻非目标词缀 → 重铸台（未全中则换底重来）',
      labelZhTw: '僅銘刻非目標詞綴 → 重鑄台（未全中則換底重來）',
    };
    return {
      spec, hitProbability, pCount: plan.filter((p) => p.side === 'P').length,
      sCount: plan.filter((p) => p.side === 'S').length,
    };
  };
  // The bench probabilities depend on preserved targets only, across both strategies.
  const markMacros = (bundle.markMacros ??= new Map<number, ReturnType<typeof buildMarkMacro>>());
  if (mayMark && !markMacros.has(0)) markMacros.set(0, buildMarkMacro(0));

  const baseMaxQ = getCatalystMaxQuality(bundle.refState);
  const qualityBoostMask = bundle.targets.reduce((mask, tm) =>
    tm.target.group === 'LocalMaximumQuality' ? mask | (1 << tm.index) : mask, 0);
  const hasGreaterExaltation = ctx.meta.omens.some((o) => o.id === 'OmenofGreaterExaltation');
  const revealSpecs = new Map<AnalyzedDesecrateOption, CraftSolverActionSpec>();
  const abyss = ctx.essenceById.get('CurrencyCorruptedEssenceAbyss');
  const abyssOptions = bundle.desecrateOptions.filter(o => o.upgraded);
  const normalOptions = bundle.desecrateOptions.filter(o => !o.upgraded);
  const abyssCap = getAffixCapacities(bundle.refState).maxCrafted;
  const tieCache = new Map<string, number[]>();
  const junkTies = (st: AbstractMdpState, side: 'P' | 'S', slots: number, level: number) => {
    if (!slots) return [1];
    const key = [side, st.mask, slots, level, st.blockSide].join(':');
    const cached = tieCache.get(key);
    if (cached) return cached;
    const stats = bundle.sideStats[side][0];
    const tags = bundle.activeTagsByMask?.[st.mask];
    const junk = stats.nonTargetMods.filter(m => !tags || evaluateModSpawnTag(m.mod, tags).canSpawn)
      .map(m => ({ group: m.mod.g, level: m.lv, weight: m.weight }));
    for (const tm of bundle.targets) {
      if (tm.target.side !== side || (st.mask & (1 << tm.index))) continue;
      for (const tier of tm.naturalTiers[0]) {
        if (tier.rank > tm.target.maxTierRank && (!tags || evaluateModSpawnTag(tier.mod, tags).canSpawn))
          junk.push({ group: tier.mod.g, level: tier.mod.lv, weight: tier.weight });
      }
    }
    const blocker = st.blockSide === side && stats.topBlocker?.group;
    let ties = whittlingTies(junk.filter(m => m.group !== blocker), slots - Number(!!blocker), level);
    if (blocker) {
      const fixed = whittlingTies(junk.filter(m => m.group === blocker), 1, level);
      ties = Array.from({ length: ties.length + 1 }, (_, i) =>
        (ties[i] ?? 0) * fixed[0]! + (ties[i - 1] ?? 0) * (fixed[1] ?? 0));
    }
    tieCache.set(key, ties);
    return ties;
  };
  const chaosSpecs = new Map<string, CraftSolverActionSpec>();
  const alchemyDistributions = new Map<string, MdpTransition[]>();
  const alchemyOmens = ctx.meta.omens.filter(o => o.alchemyMaxSide &&
    countSideTargetsInMask(goalMask, bundle.targets, o.alchemyMaxSide) >= 3);

  // Build candidate actions for every non-goal state
  for (const st of states) {
    const candList: MdpCandidateAction[] = [];
    actionsByState.push(candList);
    if (st.complete) continue;
    activeLockedMask = st.lockedMask;
    if (st.abyssSide) {
      // The Bone consumes the temporary craft on its own side, even if other slots are open.
      const side = st.abyssSide;
      for (const option of abyssOptions) {
        const dist = option.reveal[side].distribution(st.mask, option.useEchoes);
        if (!dist.weight) continue;
        const raw: MdpTransition[] = [];
        for (const hit of dist.hits) {
          const next = findState(encodeStateKey('R', st.mask | (1 << hit.index), st.jp, st.js, 2, st.crafted));
          if (next) raw.push({ toIdx: next.idx, prob: hit.prob });
        }
        const miss = findState(encodeStateKey('R', st.mask, st.jp + Number(side === 'P'), st.js + Number(side === 'S'), 1, st.crafted));
        if (miss && dist.miss) raw.push({ toIdx: miss.idx, prob: dist.miss });
        if (raw.length) candList.push({
          spec: {
            kind: 'craft_action', action: { kind: 'bone', id: option.boneId },
            omenIds: option.useEchoes ? ['OmenofAbyssalEchoes'] : [],
            attemptCostEx: option.attemptCostEx, materialsPerAttempt: option.materials,
            labelEn: option.boneEn + ' → Replace Mark and reveal upper-half tiers',
            labelZh: option.boneZh + ' → 替换深渊领主印记，揭露上半档阶级',
            labelZhTw: option.boneZhTw + ' → 替換深淵領主印記，揭露上半檔階級',
          }, expectedExtraCostEx: 0, transitions: mergeTransitions(raw),
        });
      }
      continue;
    }
    // The mask reserves a slot for the one-tier-short roll. Only the locked phase
    // counts as a finished target, even when this is the last missing modifier.
    if (upgradeMark && (st.mask & upgradeBit) && !(st.lockedMask & upgradeBit)) {
      const promoted = findState(st.key, upgradeBit);
      if (!st.lockedMask && promoted) {
        const bench = Math.max(0, prices.materials.ReforgingBench ?? 0);
        candList.push({
          spec: {
            kind: 'craft_action', action: { kind: 'reforge_marks' }, omenIds: [],
            attemptCostEx: getMaterialPriceEx(upgradeMark.id, prices, ctx) + bench,
            materialsPerAttempt: { [upgradeMark.id]: 1, ...(bench ? { ReforgingBench: 1 } : {}) },
            labelEn: `${upgradeMark.en} → Reforging Bench · upgrade one tier and fracture`,
            labelZh: `${upgradeMark.zh} → 重铸台升一阶并分裂`,
            labelZhTw: `${upgradeMark.zhTw} → 重鑄臺升一階並分裂`,
          },
          expectedExtraCostEx: 0, transitions: [{ toIdx: promoted.idx, prob: 1 }],
        });
        continue;
      }
    }
    if (promotedGoalState && bundle.breachPromotion && st.mask === goalMask && (st.lockedMask & upgradeBit) === upgradeBit) {
      const promo = bundle.breachPromotion;
      const targetQ = Math.max(34, baseMaxQ + 20 * popcount(st.mask & qualityBoostMask));
      const units = Math.ceil(targetQ / 5);
      const cost = units * getMaterialPriceEx(promo.catalystId, prices, ctx);
      candList.push({
        spec: {
          kind: 'craft_action',
          action: { kind: 'catalyst', id: promo.catalystId, amount: targetQ },
          omenIds: [],
          attemptCostEx: cost,
          materialsPerAttempt: { [promo.catalystId]: units },
          labelEn: `Apply ${promo.catalystEn} to reach ${targetQ}% quality (+3 → +4 Skills)`,
          labelZh: `使用${promo.catalystZh}将品质提升至 ${targetQ}%（+3 技能进位 +4）`,
          labelZhTw: `使用${promo.catalystZhTw}將品質提升至 ${targetQ}%（+3 技能進位 +4）`,
        },
        expectedExtraCostEx: 0,
        transitions: [{ toIdx: promotedGoalState.idx, prob: 1 }],
      });
      continue;
    }
    const phaseStart = st.lockedMask
      ? findState(encodeStateKey('R', st.lockedMask, 0, 0, 0, minPhaseCrafted(st.lockedMask))) ?? startState
      : startState;
    const resetCount = st.lockedMask ? popcount(st.mask & ~st.lockedMask) + st.jp + st.js : 0;
    if (st.rarity === 'R' && st.lockedMask && st.idx !== phaseStart.idx && resetCount > 0) {
      candList.push({
        spec: {
          kind: 'reset_base', omenIds: [],
          attemptCostEx: resetCount * getMaterialPriceEx('OrbofAnnulment', prices, ctx),
          materialsPerAttempt: { OrbofAnnulment: resetCount },
          labelEn: 'Remove all non-fractured modifiers via Annulment',
          labelZh: '剥离清空非分裂词缀重新起手',
          labelZhTw: '剝離清空非分裂詞綴重新起手',
        },
        expectedExtraCostEx: 0,
        transitions: [{ toIdx: phaseStart.idx, prob: 1 }],
      });
    }
    if (!baseLockedMask && st.idx !== startState.idx) {
      candList.push({
        spec: {
          kind: 'reset_base', omenIds: [], attemptCostEx: resetBaseCost,
          materialsPerAttempt: { __white_base__: 1 },
          labelEn: 'Restart on fresh White Base',
          labelZh: '换新白装底材重新起手',
          labelZhTw: '換新白裝基底重新起手',
        },
        expectedExtraCostEx: 0,
        transitions: [{ toIdx: startState.idx, prob: 1 }],
      });
    }

    // Alchemy discards Magic affixes and creates four fresh Rare affixes.
    if (!st.lockedMask && (st.rarity === 'N' || st.rarity === 'M') && cfg.fracturedTargetIdx < 0 &&
        ctx.meta.currencies.some((c) => c.id === 'OrbofAlchemy')) {
      const blank = findState(encodeStateKey('R', 0, 0, 0, 0));
      if (blank) for (const omen of [undefined, ...alchemyOmens]) {
        const side = omen?.alchemyMaxSide;
        const alchemyDistribution = alchemyDistributions.get(side ?? '');
        let distribution: MdpTransition[] = alchemyDistribution ?? [{ toIdx: blank.idx, prob: 1 }];
        for (let roll = 0; !alchemyDistribution && roll < 4; roll++) {
          const raw: MdpTransition[] = [];
          for (const tr of distribution) {
            const cur = states[tr.toIdx]!;
            const out = computeSingleRollOutcomes(bundle, cur.mask, cur.jp, cur.js, 0,
              !side ? ['P', 'S'] : roll < 3 ? [side] : [side === 'P' ? 'S' : 'P']);
            const next = makeRollTransitions('R', cur, out, 0).transitions;
            if (!next.length) raw.push(tr);
            else for (const dst of next) raw.push({ toIdx: dst.toIdx, prob: tr.prob * dst.prob });
          }
          distribution = mergeTransitions(raw);
        }
        alchemyDistributions.set(side ?? '', distribution);
        const materials = { OrbofAlchemy: 1, ...(omen ? { [omen.id]: 1 } : {}) };
        candList.push({
          spec: {
            kind: 'craft_action', action: { kind: 'currency', id: 'OrbofAlchemy' }, omenIds: omen ? [omen.id] : [],
            attemptCostEx: materialCost(materials, prices, ctx), materialsPerAttempt: materials,
            labelEn: omen ? omen.en + ' → Orb of Alchemy' : 'Orb of Alchemy (four fresh modifiers)',
            labelZh: omen ? omen.zh + ' → 点金石' : '点金石（重掷四条全新词缀）',
            labelZhTw: omen ? omen.zhTw + ' → 點金石' : '點金石（重擲四條全新詞綴）',
          }, expectedExtraCostEx: 0, transitions: distribution,
        });
      }
    }

    // 1. NORMAL state actions: Transmute (Normal / Greater / Perfect) or Alchemy
    if (st.rarity === 'N') {
      for (const orbId of [
        'OrbofTransmutation',
        'GreaterOrbofTransmutation',
        'PerfectOrbofTransmutation',
      ]) {
        const info = curName(orbId);
        if (info.minLv > goal.itemLevel) continue;
        const out = computeSingleRollOutcomes(bundle, 0, 0, 0, info.minLv, ['P', 'S'], {
          allowFluxShortcut: true,
        });
        if (!out.valid) continue;
        const { transitions, extraFluxCost, extraFluxMaterials } = makeRollTransitions('M', st, out, 0);
        if (transitions.length === 0) continue;
        const cost = getMaterialPriceEx(orbId, prices, ctx);
        candList.push({
          spec: {
            kind: 'craft_action',
            action: { kind: 'currency', id: orbId },
            omenIds: [],
            attemptCostEx: cost,
            materialsPerAttempt: { [orbId]: 1 },
            labelEn: info.en,
            labelZh: info.zh,
            labelZhTw: info.zhTw,
          },
          expectedExtraCostEx: extraFluxCost,
          ...(extraFluxMaterials ? { expectedExtraMaterials: extraFluxMaterials } : {}),
          transitions,
        });
      }
      continue;
    }

    // 2. MAGIC state actions: Augment, Upgrade Essences (100% deterministic!), Regal, Annul
    if (st.rarity === 'M') {
      const hp = countSideTargetsInMask(st.mask, bundle.targets, 'P');
      const hs = countSideTargetsInMask(st.mask, bundle.targets, 'S');
      if (hp + st.jp < 1 || hs + st.js < 1) {
        const openSides: Array<'P' | 'S'> = [];
        if (hp + st.jp < 1) openSides.push('P');
        if (hs + st.js < 1) openSides.push('S');
        for (const orbId of [
          'OrbofAugmentation',
          'GreaterOrbofAugmentation',
          'PerfectOrbofAugmentation',
        ]) {
          const info = curName(orbId);
          if (info.minLv > goal.itemLevel) continue;
          const out = computeSingleRollOutcomes(bundle, st.mask, st.jp, st.js, info.minLv, openSides, {
            allowFluxShortcut: true,
          });
          if (!out.valid) continue;
          const { transitions, extraFluxCost, extraFluxMaterials } = makeRollTransitions('M', st, out, 0);
          if (transitions.length === 0) continue;
          const cost = getMaterialPriceEx(orbId, prices, ctx);
          candList.push({
            spec: {
              kind: 'craft_action',
              action: { kind: 'currency', id: orbId },
              omenIds: [],
              attemptCostEx: cost,
              materialsPerAttempt: { [orbId]: 1 },
              labelEn: info.en,
              labelZh: info.zh,
              labelZhTw: info.zhTw,
            },
            expectedExtraCostEx: extraFluxCost,
            ...(extraFluxMaterials ? { expectedExtraMaterials: extraFluxMaterials } : {}),
            transitions,
          });
        }
      }

      // Upgrade Essences (Lesser / Normal / Greater): Magic -> Rare, supporting both deterministic
      // single-outcome Essences (100%) and multi-outcome Essences (e.g. Attribute Essences at 1/3 each).
      const triedUpgradeEssences = new Set<string>();
      for (const tm of bundle.targets) {
        if ((st.mask & (1 << tm.index)) !== 0) continue;
        const bestEss = tm.upgradeEssences[0];
        if (!bestEss || triedUpgradeEssences.has(bestEss.essence.id)) continue;
        triedUpgradeEssences.add(bestEss.essence.id);
        const sideCount = tm.target.side === 'P' ? hp + st.jp : hs + st.js;
        const sideCap = tm.target.side === 'P' ? bundle.maxPrefixes : bundle.maxSuffixes;
        if (sideCount >= sideCap) continue;
        const outcomeGroups = bestEss.outcomeGroups;
        const heldSiblings = outcomeGroups.length > 1
          ? bundle.targets.filter((t) => (st.mask & (1 << t.index)) !== 0 && outcomeGroups.includes(t.target.group)).length
          : 0;
        const availOutcomes = Math.max(1, outcomeGroups.length - heldSiblings);
        const hitTargets = outcomeGroups.length > 1
          ? bundle.targets.filter((t) =>
              (st.mask & (1 << t.index)) === 0
              && t.target.side === tm.target.side
              && t.upgradeEssences.some((opt) => opt.essence.id === bestEss.essence.id),
            )
          : [tm];
        const raw: MdpTransition[] = [];
        let totalHitProb = 0;
        for (const hitTm of hitTargets) {
          const hitProb = 1 / availOutcomes;
          const nextSt = findState(encodeStateKey('R', st.mask | (1 << hitTm.index), st.jp, st.js, 0));
          if (nextSt) {
            raw.push({ toIdx: nextSt.idx, prob: hitProb });
            totalHitProb += hitProb;
          }
        }
        const missProb = Math.max(0, 1 - totalHitProb);
        if (missProb > 1e-9) {
          const missSt = findState(
            encodeStateKey('R', st.mask, st.jp + Number(tm.target.side === 'P'), st.js + Number(tm.target.side === 'S'), 0),
          );
          if (missSt) raw.push({ toIdx: missSt.idx, prob: missProb });
        }
        const transitions = mergeTransitions(raw);
        if (!transitions.length) continue;
        const pct = Math.round(totalHitProb * 100);
        const isDeterministic = totalHitProb >= 0.999;
        candList.push({
          spec: {
            kind: 'craft_action',
            action: { kind: 'essence', id: bestEss.essence.id },
            omenIds: [],
            attemptCostEx: bestEss.costEx,
            materialsPerAttempt: { [bestEss.essence.id]: 1 },
            labelEn: isDeterministic
              ? `${bestEss.essence.en} (Magic→Rare 100% lock)`
              : `${bestEss.essence.en} (Magic→Rare ${pct}% hit)`,
            labelZh: isDeterministic
              ? `${bestEss.essence.zh ?? bestEss.essence.en}（蓝升黄 100% 必出）`
              : `${bestEss.essence.zh ?? bestEss.essence.en}（蓝升黄约 ${pct}% 命中）`,
            labelZhTw: isDeterministic
              ? `${bestEss.essence.zhTw ?? (bestEss.essence.zh ? toTraditionalZh(bestEss.essence.zh) : bestEss.essence.en)}（藍升黃 100% 必出）`
              : `${bestEss.essence.zhTw ?? (bestEss.essence.zh ? toTraditionalZh(bestEss.essence.zh) : bestEss.essence.en)}（藍升黃約 ${pct}% 命中）`,
          },
          expectedExtraCostEx: 0,
          transitions,
        });
      }

      // Directed Coronation is evaluated with the same minimum-level pool as Regal.
      const regalModes: Array<{ side?: 'P' | 'S'; omenId?: string }> = [{}];
      for (const side of ['P', 'S'] as const) {
        const omenId = side === 'P' ? 'OmenofSinistralCoronation' : 'OmenofDextralCoronation';
        if (ctx.meta.omens.some((o) => o.id === omenId)) regalModes.push({ side, omenId });
      }
      if (goal.allowLegacyOmens && st.mask && omenById.has('OmenofHomogenisingCoronation')) {
        regalModes.push({ omenId: 'OmenofHomogenisingCoronation' });
      }
      for (const orbId of ['RegalOrb', 'GreaterRegalOrb', 'PerfectRegalOrb']) {
        const info = curName(orbId);
        if (info.minLv > goal.itemLevel) continue;
        for (const mode of regalModes) {
          const out = computeSingleRollOutcomes(bundle, st.mask, st.jp, st.js, info.minLv,
            mode.side ? [mode.side] : ['P', 'S'], {
              allowFluxShortcut: true, homogenising: mode.omenId === 'OmenofHomogenisingCoronation',
            });
          if (!out.valid) continue;
          const { transitions, extraFluxCost, extraFluxMaterials } = makeRollTransitions('R', st, out, 0);
          if (!transitions.length) continue;
          const cost = getMaterialPriceEx(orbId, prices, ctx) +
            (mode.omenId ? getMaterialPriceEx(mode.omenId, prices, ctx) : 0);
          const omen = mode.omenId ? omenName(mode.omenId) : undefined;
          candList.push({
            spec: {
              kind: 'craft_action', action: { kind: 'currency', id: orbId },
              omenIds: mode.omenId ? [mode.omenId] : [], attemptCostEx: cost,
              materialsPerAttempt: { [orbId]: 1, ...(mode.omenId ? { [mode.omenId]: 1 } : {}) },
              labelEn: omen ? `${omen.en} → ${info.en}` : info.en,
              labelZh: omen ? `${omen.zh} → ${info.zh}` : info.zh,
              labelZhTw: omen ? `${omen.zhTw} → ${info.zhTw}` : info.zhTw,
            },
            expectedExtraCostEx: extraFluxCost,
            ...(extraFluxMaterials ? { expectedExtraMaterials: extraFluxMaterials } : {}),
            transitions,
          });
        }
      }
      continue;
    }

    // 3. RARE state actions
    const hp = countSideTargetsInMask(st.mask, bundle.targets, 'P');
    const hs = countSideTargetsInMask(st.mask, bundle.targets, 'S');
    const openP = bundle.maxPrefixes - (hp + st.jp);
    const openS = bundle.maxSuffixes - (hs + st.js);

    if (primary && (st.mask & primaryMask) && !st.lockedMask && !st.des && hp + hs + st.jp + st.js === 4) {
      const success = findState(encodeStateKey('R', st.mask, st.jp, st.js, 0, st.crafted), primaryMask);
      if (success) candList.push({
        spec: {
          kind: 'craft_action', action: { kind: 'currency', id: 'FracturingOrb' }, omenIds: [],
          attemptCostEx: getMaterialPriceEx('FracturingOrb', prices, ctx),
          materialsPerAttempt: { FracturingOrb: 1 },
          labelEn: `Fracturing Orb · 25% to lock ${primary.labelEn}`,
          labelZh: `破溃宝珠 · 25% 概率锁定「${primary.labelZh}」`,
          labelZhTw: `破潰寶珠 · 25% 機率鎖定「${primary.labelZhTw}」`,
        },
        expectedExtraCostEx: 0.75 * resetBaseCost,
        expectedExtraMaterials: { __white_base__: 0.75 },
        transitions: [{ toIdx: success.idx, prob: 0.25 }, { toIdx: startState.idx, prob: 0.75 }],
      });
    }

    // Partial hits can go straight to the goal, so no additional fracture phase is needed.
    if (mayMark && !st.lockedMask && !st.des && st.mask && eligibleMarks.length && !markMacros.has(st.mask) &&
        st.jp >= countSideTargetsInMask(goalMask ^ st.mask, bundle.targets, 'P') &&
        st.js >= countSideTargetsInMask(goalMask ^ st.mask, bundle.targets, 'S')) {
      markMacros.set(st.mask, buildMarkMacro(st.mask));
    }
    const markMacro = !st.lockedMask && !st.des && markMacros.get(st.mask);
    if (markMacro && st.jp >= markMacro.pCount && st.js >= markMacro.sCount) {
      const success = findState(encodeStateKey('R', st.mask ? goalMask : markLockedMask,
        st.jp - markMacro.pCount, st.js - markMacro.sCount, 0, st.crafted), st.mask ? 0 : markLockedMask);
      const missProb = 1 - markMacro.hitProbability;
      if (success) candList.push({
        spec: markMacro.spec,
        expectedExtraCostEx: missProb * resetBaseCost,
        ...(missProb > 0
          ? { expectedExtraMaterials: cfg.fracturedTargetIdx >= 0 ? { OrbofAnnulment: 2 * missProb } : { __white_base__: missProb } }
          : {}),
        transitions: [
          { toIdx: success.idx, prob: markMacro.hitProbability },
          { toIdx: startState.idx, prob: missProb },
        ].filter((t) => t.prob > 0),
      });
    }

    // 3a. Exalted Orbs (+ Optional Sinistral / Dextral + Optional Catalysing on Rings/Amulets)
    if (openP + openS > 0) {
      const sideModes: Array<{ sides: ('P' | 'S')[]; omenId?: string }> = [
        { sides: ['P', 'S'] },
      ];
      if (openP > 0 && openS > 0) {
        sideModes.push({ sides: ['P'], omenId: 'OmenofSinistralExaltation' });
        sideModes.push({ sides: ['S'], omenId: 'OmenofDextralExaltation' });
      }

      if (goal.allowLegacyOmens && st.mask && omenById.has('OmenofHomogenisingExaltation')) {
        sideModes.push({ sides: ['P', 'S'], omenId: 'OmenofHomogenisingExaltation' });
      }

      // Detect if any missing target has a matching Catalyst on Ring/Amulet
      const activeCatalystIds = new Set<string>();
      for (const tm of bundle.targets) {
        if ((st.mask & (1 << tm.index)) === 0 && tm.bestCatalystId) {
          activeCatalystIds.add(tm.bestCatalystId);
        }
      }

      const stateMaxQ = baseMaxQ + 20 * popcount(st.mask & qualityBoostMask);
      const catMult = 1 + stateMaxQ / 10;
      const catUnits = stateMaxQ / 5;
      for (const orbId of ['ExaltedOrb', 'GreaterExaltedOrb', 'PerfectExaltedOrb']) {
        const info = curName(orbId);
        if (info.minLv > goal.itemLevel) continue;
        for (const sm of sideModes) {
          const homogenising = sm.omenId === 'OmenofHomogenisingExaltation';
          const variants: Array<{ catId?: string; double?: boolean }> = [{}];
          if (!homogenising && cfg.allowHighEndOmens && omenById.has('OmenofCatalysingExaltation')) {
            for (const catId of activeCatalystIds) variants.push({ catId });
          }
          const slots = (sm.sides.includes('P') ? openP : 0) + (sm.sides.includes('S') ? openS : 0);
          if (!homogenising && hasGreaterExaltation && slots >= 2)
            variants.push(...variants.map(v => ({ ...v, double: true })));

          for (const { catId, double } of variants) {
            const catDef = catId ? ctx.meta.catalysts.find((c) => c.id === catId) : undefined;
            const out = computeSingleRollOutcomes(bundle, st.mask, st.jp, st.js, info.minLv, sm.sides, {
              blockTopJunkSide: st.blockSide,
              homogenising,
              catalystMatchTags: catDef?.matchTags,
              catalystMultiplier: catDef ? catMult : 1,
              allowFluxShortcut: true,
            });
            if (!out.valid) continue;
            let { transitions, extraFluxCost, extraFluxMaterials } = makeRollTransitions('R', st, out);
            if (transitions.length === 0) continue;
            if (double) {
              const raw: MdpTransition[] = [];
              let combinedExtraMats = extraFluxMaterials ? { ...extraFluxMaterials } : undefined;
              for (const first of transitions) {
                const mid = states[first.toIdx]!;
                const second = computeSingleRollOutcomes(bundle, mid.mask, mid.jp, mid.js, info.minLv, sm.sides,
                  { allowFluxShortcut: true, blockTopJunkSide: mid.blockSide,
                    catalystMatchTags: catDef?.matchTags, catalystMultiplier: catDef ? catMult : 1 });
                if (!second.valid) {
                  raw.push(first);
                  continue;
                }
                const next = makeRollTransitions('R', mid, second);
                extraFluxCost += first.prob * next.extraFluxCost;
                if (next.extraFluxMaterials) {
                  combinedExtraMats ??= {};
                  for (const [mId, cnt] of Object.entries(next.extraFluxMaterials)) {
                    combinedExtraMats[mId] = (combinedExtraMats[mId] ?? 0) + first.prob * cnt;
                  }
                }
                for (const tr of next.transitions) raw.push({ toIdx: tr.toIdx, prob: first.prob * tr.prob });
              }
              extraFluxMaterials = combinedExtraMats;
              transitions = mergeTransitions(raw);
            }

            const omenIds: string[] = [];
            const mats: Record<string, number> = { [orbId]: 1 };
            let cost = getMaterialPriceEx(orbId, prices, ctx);
            if (double) {
              omenIds.push('OmenofGreaterExaltation');
              mats.OmenofGreaterExaltation = 1;
              cost += getMaterialPriceEx('OmenofGreaterExaltation', prices, ctx);
            }
            if (sm.omenId) {
              omenIds.push(sm.omenId);
              mats[sm.omenId] = 1;
              cost += getMaterialPriceEx(sm.omenId, prices, ctx);
            }
            let catalystPrepCostEx: number | undefined;
            if (catDef) {
              catalystPrepCostEx = getMaterialPriceEx(catDef.id, prices, ctx) * catUnits;
              omenIds.push('OmenofCatalysingExaltation');
              mats['OmenofCatalysingExaltation'] = 1;
              mats[catDef.id] = catUnits;
              cost +=
                getMaterialPriceEx('OmenofCatalysingExaltation', prices, ctx) +
                catalystPrepCostEx;
            }

            const omenLabelsEn = omenIds.map((id) => omenName(id).en);
            const omenLabelsZh = omenIds.map((id) => omenName(id).zh);
            const omenLabelsTw = omenIds.map((id) => omenName(id).zhTw);

            candList.push({
              spec: {
                kind: 'craft_action',
                action: { kind: 'currency', id: orbId },
                omenIds,
                ...(catDef ? { catalystId: catDef.id, catalystPrepCostEx } : {}),
                attemptCostEx: cost,
                materialsPerAttempt: mats,
                labelEn:
                  omenLabelsEn.length > 0
                    ? `${omenLabelsEn.join(' + ')} → ${info.en}`
                    : info.en,
                labelZh:
                  omenLabelsZh.length > 0
                    ? `${omenLabelsZh.join(' + ')} → ${info.zh}`
                    : info.zh,
                labelZhTw:
                  omenLabelsTw.length > 0
                    ? `${omenLabelsTw.join(' + ')} → ${info.zhTw}`
                    : info.zhTw,
              },
              expectedExtraCostEx: extraFluxCost,
              ...(extraFluxMaterials ? { expectedExtraMaterials: extraFluxMaterials } : {}),
              transitions,
            });
          }
        }
      }
    }

    // 3b. Alloys and Perfect / Corrupted Swap Essences (+ Optional Sinistral / Dextral Crystallisation)
    const totalRemovableP =
      hp -
      countSideTargetsInMask(st.lockedMask, bundle.targets, 'P') +
      st.jp;
    const totalRemovableS =
      hs -
      countSideTargetsInMask(st.lockedMask, bundle.targets, 'S') +
      st.js;

    if (maxCrafted > 0) {
      const atCap = st.crafted === maxCrafted;
      // The state knows how many junk crafts remain, but not which side holds them.
      const junkCount = st.jp + st.js;
      const craftedJunk = Math.min(junkCount, Math.max(0, st.crafted - craftedHits(st)));
      const junkWeight = atCap ? (junkCount ? craftedJunk / junkCount : 0) : 1;
      const crystModes: Array<{ side?: 'P' | 'S'; omenId?: string }> = [{}];
      if (cfg.allowHighEndOmens) {
        if (totalRemovableP > 0) crystModes.push({ side: 'P', omenId: 'OmenofSinistralCrystallisation' });
        if (totalRemovableS > 0) crystModes.push({ side: 'S', omenId: 'OmenofDextralCrystallisation' });
      }
      const triedSwapEssences = new Set<string>();
      for (const tm of bundle.targets) {
        if (st.mask & (1 << tm.index)) continue;
        const swap = tm.swapEssences[0];
        const alloy = tm.alloyOptions[0];
        if (!swap && !alloy) continue;
        const replacements = [];
        if (swap && !atCap && !triedSwapEssences.has(swap.essence.id)) {
          triedSwapEssences.add(swap.essence.id);
          const { essence } = swap;
          replacements.push({
            action: { kind: 'essence' as const, id: essence.id }, material: essence.id, cost: swap.costEx,
            isBreachFracture: isBreachSwap(tm),
            essenceId: essence.id,
            outcomes: swap.outcomes,
            en: essence.en, zh: essence.zh ?? essence.en,
            zhTw: essence.zhTw ?? (essence.zh ? toTraditionalZh(essence.zh) : essence.en),
          });
        }
        if (alloy) replacements.push({
          action: { kind: 'alloy' as const, modId: alloy.mod.id }, material: `alloy:${alloy.mod.id}`, cost: alloy.costEx,
          isBreachFracture: false,
          essenceId: undefined as string | undefined,
          outcomes: [{ side: tm.target.side, group: tm.target.group }] as readonly { side: 'P' | 'S'; group: string }[],
          en: `Alloy • ${alloy.previewEn}`, zh: `合金 · ${alloy.previewZh}`, zhTw: `合金 · ${alloy.previewZhTw}`,
        });

        for (const cm of crystModes) {
          // A cross-side removal is legal only if the destination already has room
          // (or, for multi-side Essences like Abyss, at least one outcome side has room after removal).
          const hasSpace = tm.target.side === 'P' ? openP > 0 : openS > 0;
          const omen = cm.omenId && omenName(cm.omenId);
          for (const rep of replacements) {
            if (rep.isBreachFracture && upgradeBit && !(st.lockedMask & upgradeBit)) continue;
            const isMultiSideSwap = Boolean(
              rep.essenceId
              && rep.outcomes.some((o) => o.side === 'P')
              && rep.outcomes.some((o) => o.side === 'S'),
            );
            const canRemove = (side: 'P' | 'S') =>
              (!cm.side || cm.side === side) && (isMultiSideSwap || hasSpace || tm.target.side === side);
            const nextLockedMask = rep.isBreachFracture ? st.lockedMask | (1 << tm.index) : st.lockedMask;
            const raw: MdpTransition[] = [];
            const add = (mask: number, jp: number, js: number, count: number) => {
              afterRemoval(st, mask, jp, js, (des, remaining, probability) => {
                const crafted = atCap ? maxCrafted : Math.min(maxCrafted, remaining + 1);
                if (rep.essenceId && rep.outcomes.length > 1) {
                  const postP = countSideTargetsInMask(mask, bundle.targets, 'P') + jp;
                  const postS = countSideTargetsInMask(mask, bundle.targets, 'S') + js;
                  const heldGroups = new Set(
                    bundle.targets.filter((t) => (mask & (1 << t.index)) !== 0).map((t) => t.target.group),
                  );
                  const legalOutcomes = rep.outcomes.filter((o) => {
                    const hasRoom = o.side === 'P' ? postP < bundle.maxPrefixes : postS < bundle.maxSuffixes;
                    return hasRoom && !heldGroups.has(o.group);
                  });
                  const avail = legalOutcomes.length;
                  if (avail === 0) return;
                  for (const outcome of legalOutcomes) {
                    const hitTm = bundle.targets.find((t) =>
                      (mask & (1 << t.index)) === 0
                      && t.target.side === outcome.side
                      && t.target.group === outcome.group
                      && t.swapEssences.some((opt) => opt.essence.id === rep.essenceId),
                    );
                    if (hitTm) {
                      const next = findState(encodeStateKey('R', mask | (1 << hitTm.index), jp, js, des, crafted), nextLockedMask);
                      if (next) raw.push({ toIdx: next.idx, prob: (count * probability) / avail });
                    } else {
                      const miss = findState(
                        encodeStateKey('R', mask, jp + Number(outcome.side === 'P'), js + Number(outcome.side === 'S'), des, crafted),
                        nextLockedMask,
                      );
                      if (miss) raw.push({ toIdx: miss.idx, prob: (count * probability) / avail });
                    }
                  }
                  return;
                }
                const next = findState(encodeStateKey('R', mask | (1 << tm.index), jp, js, des, crafted), nextLockedMask);
                if (next) raw.push({ toIdx: next.idx, prob: count * probability });
              });
            };
            if (junkWeight && canRemove('P') && st.jp) add(st.mask, st.jp - 1, st.js, st.jp * junkWeight);
            if (junkWeight && canRemove('S') && st.js) add(st.mask, st.jp, st.js - 1, st.js * junkWeight);
            for (const lost of bundle.targets) {
              const bit = 1 << lost.index;
              if (atCap && !(craftedOnlyMask & bit)) continue;
              if ((st.mask & bit) && !(st.lockedMask & bit) && canRemove(lost.target.side)) {
                add(st.mask & ~bit, st.jp, st.js, 1);
              }
            }
            const transitions = mergeTransitions(raw);
            if (!transitions.length) continue;
            const mats = { [rep.material]: 1 };
            if (cm.omenId) mats[cm.omenId] = 1;
            candList.push({
              spec: {
                kind: 'craft_action', action: rep.action, omenIds: cm.omenId ? [cm.omenId] : [],
                attemptCostEx: rep.cost + (cm.omenId ? getMaterialPriceEx(cm.omenId, prices, ctx) : 0),
                materialsPerAttempt: mats,
                labelEn: omen ? `${omen.en} → ${rep.en}` : rep.en,
                labelZh: omen ? `${omen.zh} → ${rep.zh}` : rep.zh,
                labelZhTw: omen ? `${omen.zhTw} → ${rep.zhTw}` : rep.zhTw,
              },
              expectedExtraCostEx: 0, transitions,
            });
          }
        }
      }
    }

    // Full items can desecrate by first removing an eligible ordinary affix.
    if (st.des === 0) {
      // Keep deliberate blockers distinct from random missed reveals.
      if (cfg.allowHighEndOmens) for (const side of ['P', 'S'] as const) {
        const blocker = bundle.blockers?.[side];
        if (!blocker || !(side === 'P' ? openP : openS) ||
            !bundle.targets.some((tm) => tm.canRollNaturally && tm.target.side === side && !(st.mask & (1 << tm.index)))) continue;
        const { spec, reveal } = blocker;
        const result = reveal.distribution(st.mask, false, true);
        if (!result.block) continue;
        const key = encodeStateKey('R', st.mask, st.jp + Number(side === 'P'), st.js + Number(side === 'S'), 1, st.crafted);
        const next = findState(key + ':b' + side);
        const miss = findState(key);
        if (!next || !miss) continue;
        const transitions = [{ toIdx: next.idx, prob: result.block }];
        if (result.miss) transitions.push({ toIdx: miss.idx, prob: result.miss });
        for (const hit of result.hits) {
          const dst = findState(encodeStateKey('R', st.mask | (1 << hit.index), st.jp, st.js, 2, st.crafted));
          if (dst) transitions.push({ toIdx: dst.idx, prob: hit.prob });
        }
        candList.push({ spec, expectedExtraCostEx: 0, transitions });
      }
      if (abyss && abyssOptions.length && st.crafted < abyssCap && st.jp + st.js > 0 &&
          bundle.targets.some(t => !(st.mask & (1 << t.index)) && t.canRollDesecrated)) {
        // The Essence first removes a random unfractured modifier. The Mark then
        // chooses uniformly between the sides with room after that removal.
        const raw: MdpTransition[] = [];
        let legal = true;
        const replace = (mask: number, jp: number, js: number, count: number) => {
          if (!count) return;
          const sides = (['P', 'S'] as const).filter(side => {
            const capacity = side === 'P' ? bundle.maxPrefixes - jp : bundle.maxSuffixes - js;
            return countSideTargetsInMask(mask, bundle.targets, side) < capacity &&
              (side === 'S' || ctx.modById.has('EssenceAbyssPrefix'));
          });
          const crafted = craftedAfterRemoval(st, mask, jp, js);
          for (const side of sides) {
            if (!abyssOptions.some(o => o.reveal[side].distribution(mask, false).weight)) { legal = false; continue; }
            const key = phaseKey(encodeStateKey('R', mask, jp, js, 0, crafted) + ':abyss' + side, activeLockedMask);
            let dst = stateByKey.get(key);
            if (!dst) {
              dst = { idx: states.length, key, rarity: 'R', mask, jp, js, des: 0, crafted,
                complete: false, lockedMask: activeLockedMask, abyssSide: side };
              stateByKey.set(key, dst);
              states.push(dst);
            }
            raw.push({ toIdx: dst.idx, prob: count / sides.length });
          }
        };
        replace(st.mask, st.jp - 1, st.js, st.jp);
        replace(st.mask, st.jp, st.js - 1, st.js);
        for (const tm of bundle.targets) {
          const bit = 1 << tm.index;
          if (st.mask & ~st.lockedMask & bit) replace(st.mask ^ bit, st.jp, st.js, 1);
        }
        if (legal && raw.length) candList.push({
          spec: {
            kind: 'craft_action', action: { kind: 'essence', id: abyss.id }, omenIds: [],
            attemptCostEx: getMaterialPriceEx(abyss.id, prices, ctx), materialsPerAttempt: { [abyss.id]: 1 },
            labelEn: 'Essence of the Abyss → Mark of the Abyssal Lord',
            labelZh: '深渊精髓 → 深渊领主印记', labelZhTw: '深淵精髓 → 深淵領主印記',
          }, expectedExtraCostEx: 0, transitions: mergeTransitions(raw),
        });
      }
      for (const desOpt of normalOptions) {
        if (!cfg.allowHighEndOmens && (desOpt.bossOmenId || desOpt.useEchoes)) continue;
        const forcedSide = desOpt.sideOmenId === 'OmenofSinistralNecromancy' ? 'P'
          : desOpt.sideOmenId === 'OmenofDextralNecromancy' ? 'S' : undefined;
        const preparation: Array<{ state: AbstractMdpState; side: 'P' | 'S'; result: RevealDistribution; weight: number }> = [];
        const prepare = (state: AbstractMdpState, side: 'P' | 'S', victims?: number) => {
          if (forcedSide && forcedSide !== side) return;
          const result = desOpt.reveal[side].distribution(state.mask, desOpt.useEchoes);
          if (result.weight) preparation.push({ state, side, result, weight: victims ?? result.weight });
        };
        if (openP) prepare(st, 'P');
        if (openS) prepare(st, 'S');
        if (!preparation.length) {
          // The workbench chooses uniformly among victims that leave a nonempty
          // pool. Removing a target makes its family eligible again.
          const remove = (mask: number, jp: number, js: number, side: 'P' | 'S', count: number) => {
            const next = findState(encodeStateKey('R', mask, jp, js, 0, craftedAfterRemoval(st, mask, jp, js)));
            if (next) prepare(next, side, count);
          };
          if (st.jp) remove(st.mask, st.jp - 1, st.js, 'P', st.jp);
          if (st.js) remove(st.mask, st.jp, st.js - 1, 'S', st.js);
          for (const tm of bundle.targets) {
            const bit = 1 << tm.index;
            if ((st.mask & bit) && !(st.lockedMask & bit)) remove(st.mask & ~bit, st.jp, st.js, tm.target.side, 1);
          }
        }
        const raw: MdpTransition[] = [];
        let anyMissingHit = false;
        const total = preparation.reduce((sum, prep) => sum + prep.weight, 0);
        for (const { state, side, result, weight } of preparation) {
          const prob = weight / total;
          for (const hit of result.hits) {
            const next = findState(encodeStateKey('R', state.mask | (1 << hit.index), state.jp, state.js, 2, state.crafted));
            if (next) {
              anyMissingHit = true;
              raw.push({ toIdx: next.idx, prob: prob * hit.prob });
            }
          }
          // A live workbench can carry a miss even if the current reveal is guaranteed.
          if (result.miss || wipeMark) {
            const miss = findState(encodeStateKey('R', state.mask,
              state.jp + Number(side === 'P'), state.js + Number(side === 'S'), 1, state.crafted));
            if (miss && result.miss) raw.push({ toIdx: miss.idx, prob: prob * result.miss });
          }
        }
        if (!anyMissingHit) continue;
        const transitions = mergeTransitions(raw);
        if (!transitions.length) continue;

        let spec = revealSpecs.get(desOpt);
        if (!spec) {
          const omenIds = [
            ...(desOpt.sideOmenId ? [desOpt.sideOmenId] : []),
            ...(desOpt.bossOmenId ? [desOpt.bossOmenId] : []),
            ...(desOpt.useEchoes ? ['OmenofAbyssalEchoes'] : []),
          ];
          const label = (lang: 'en' | 'zh' | 'zhTw') =>
            omenIds.length ? omenIds.map((id) => omenName(id)[lang]).join(' + ') + ' → ' : '';
          spec = {
            kind: 'craft_action',
            action: { kind: 'bone', id: desOpt.boneId },
            omenIds,
            attemptCostEx: desOpt.attemptCostEx,
            materialsPerAttempt: desOpt.materials,
            labelEn: label('en') + desOpt.boneEn + (omenIds.length ? ' + Reveal' : ' + Well of Souls Reveal'),
            labelZh: label('zh') + desOpt.boneZh + ' + 灵魂之井揭露',
            labelZhTw: label('zhTw') + desOpt.boneZhTw + ' + 靈魂之井揭露',
          };
          revealSpecs.set(desOpt, spec);
        }
        candList.push({ spec, expectedExtraCostEx: 0, transitions });
      }
    }

    // Applying the mark clears desecration immediately. Leave it unrevealed as junk.
    if (!st.lockedMask && st.des === 1 && st.jp + st.js > 0 && wipeMark) {
      const next = findState(encodeStateKey('R', st.mask, st.jp, st.js, 0, st.crafted))!;
      candList.push({
        spec: {
          kind: 'craft_action', action: { kind: 'mark', id: wipeMark.id, targetUid: '__desecrated__' },
          omenIds: [], materialsPerAttempt: { [wipeMark.id]: 1 },
          attemptCostEx: getMaterialPriceEx(wipeMark.id, prices, ctx),
          labelEn: `${wipeMark.en} → Clear missed Desecration without reforging and save an Omen of Light`,
          labelZh: `${wipeMark.zh} → 清除未命中的亵渎标记，无需重铸，省下光明之兆`,
          labelZhTw: `${wipeMark.zhTw} → 清除未命中的褻瀆標記，無需重鑄，省下光明之兆`,
        },
        expectedExtraCostEx: 0, transitions: [{ toIdx: next.idx, prob: 1 }],
      });
    }

    // 3d. Omen of Light + Orb of Annulment: 100% deterministic wipe of a missed Desecrated mod (`st.des === 1`)!
    if (cfg.allowHighEndOmens && st.des === 1 && st.jp + st.js > 0) {
      const raw: MdpTransition[] = [];
      const jTotal = st.jp + st.js;
      if (st.jp > 0 && st.blockSide !== 'S') {
        const nextP = findState(encodeStateKey('R', st.mask, st.jp - 1, st.js, 0, st.crafted));
        if (nextP) raw.push({ toIdx: nextP.idx, prob: st.jp / jTotal });
      }
      if (st.js > 0 && st.blockSide !== 'P') {
        const nextS = findState(encodeStateKey('R', st.mask, st.jp, st.js - 1, 0, st.crafted));
        if (nextS) raw.push({ toIdx: nextS.idx, prob: st.js / jTotal });
      }
      const transitions = mergeTransitions(raw);
      if (transitions.length > 0) {
        const cost =
          getMaterialPriceEx('OmenofLight', prices, ctx) +
          getMaterialPriceEx('OrbofAnnulment', prices, ctx);
        candList.push({
          spec: {
            kind: 'craft_action',
            action: { kind: 'currency', id: 'OrbofAnnulment' },
            omenIds: ['OmenofLight'],
            attemptCostEx: cost,
            materialsPerAttempt: { OmenofLight: 1, OrbofAnnulment: 1 },
            labelEn: 'Omen of Light → Orb of Annulment (Safe Desecration Wipe)',
            labelZh: '光明之兆 → 剥离石（100% 无损擦除失败深渊词缀）',
            labelZhTw: '光明之兆 → 剝離石（100% 無損擦除失敗深淵詞綴）',
          },
          expectedExtraCostEx: 0,
          transitions,
        });
      }
    }

    // 3e. Annulment (+ Optional Sinistral / Dextral Annulment) when junk exists
    if (st.jp + st.js > 0) {
      const annulModes: Array<{ side?: 'P' | 'S'; omenId?: string }> = [{ side: undefined }];
      if (cfg.allowHighEndOmens) {
        if (st.jp > 0) annulModes.push({ side: 'P', omenId: 'OmenofSinistralAnnulment' });
        if (st.js > 0) annulModes.push({ side: 'S', omenId: 'OmenofDextralAnnulment' });
      }

      for (const am of annulModes) {
        const remP = am.side === 'S' ? 0 : totalRemovableP;
        const remS = am.side === 'P' ? 0 : totalRemovableS;
        const totalRem = remP + remS;
        if (totalRem <= 0) continue;

        const raw: MdpTransition[] = [];
        if (am.side !== 'S' && st.jp > 0) {
          const nextSt = findState(
            encodeStateKey('R', st.mask, st.jp - 1, st.js, st.des === 1 && st.jp + st.js === 1 ? 0 : st.des,
              craftedAfterRemoval(st, st.mask, st.jp - 1, st.js)),
          );
          if (nextSt) raw.push({ toIdx: nextSt.idx, prob: st.jp / totalRem });
        }
        if (am.side !== 'P' && st.js > 0) {
          const nextSt = findState(
            encodeStateKey('R', st.mask, st.jp, st.js - 1, st.des === 1 && st.jp + st.js === 1 ? 0 : st.des,
              craftedAfterRemoval(st, st.mask, st.jp, st.js - 1)),
          );
          if (nextSt) raw.push({ toIdx: nextSt.idx, prob: st.js / totalRem });
        }
        for (const tm of bundle.targets) {
          if ((st.mask & (1 << tm.index)) === 0 || (st.lockedMask & (1 << tm.index)) !== 0) continue;
          if (am.side && tm.target.side !== am.side) continue;
          const mask = st.mask & ~(1 << tm.index);
          afterRemoval(st, mask, st.jp, st.js, (des, crafted, probability) => {
            const nextSt = findState(encodeStateKey('R', mask, st.jp, st.js, des, crafted));
            if (nextSt) raw.push({ toIdx: nextSt.idx, prob: probability / totalRem });
          });
        }
        const transitions = mergeTransitions(raw);
        if (transitions.length === 0) continue;

        const omenIds = am.omenId ? [am.omenId] : [];
        const mats: Record<string, number> = { OrbofAnnulment: 1 };
        let cost = getMaterialPriceEx('OrbofAnnulment', prices, ctx);
        if (am.omenId) {
          mats[am.omenId] = 1;
          cost += getMaterialPriceEx(am.omenId, prices, ctx);
        }
        candList.push({
          spec: {
            kind: 'craft_action',
            action: { kind: 'currency', id: 'OrbofAnnulment' },
            omenIds,
            attemptCostEx: cost,
            materialsPerAttempt: mats,
            labelEn: am.omenId
              ? `${omenName(am.omenId).en} → Orb of Annulment`
              : 'Orb of Annulment',
            labelZh: am.omenId ? `${omenName(am.omenId).zh} → 剥离石` : '剥离石',
            labelZhTw: am.omenId ? `${omenName(am.omenId).zhTw} → 剝離石` : '剝離石',
          },
          expectedExtraCostEx: 0,
          transitions,
        });
      }
    }

    // Greater Annulment removes sequentially, recomputing eligibility after the first draw.
    // Restrict this bounded variant to ordinary items; Omen of Light has a single eligible desecration.
    if (st.des === 0 && st.jp + st.js >= 2 && ctx.meta.omens.some((o) => o.id === 'OmenofGreaterAnnulment')) {
      const modes: Array<{ side?: 'P' | 'S'; omenId?: string }> = [{}];
      if (cfg.allowHighEndOmens) {
        if (st.jp >= 2) modes.push({ side: 'P', omenId: 'OmenofSinistralAnnulment' });
        if (st.js >= 2) modes.push({ side: 'S', omenId: 'OmenofDextralAnnulment' });
      }
      for (const mode of modes) {
        const removeOne = (cur: AbstractMdpState): MdpTransition[] => {
          const targets = bundle.targets.filter((tm) => (cur.mask & (1 << tm.index)) !== 0 &&
            (st.lockedMask & (1 << tm.index)) === 0 && (!mode.side || tm.target.side === mode.side));
          const jp = mode.side === 'S' ? 0 : cur.jp;
          const js = mode.side === 'P' ? 0 : cur.js;
          const total = jp + js + targets.length;
          if (!total) return [{ toIdx: cur.idx, prob: 1 }];
          const result: MdpTransition[] = [];
          const push = (mask: number, p: number, s: number, count: number) => {
            const dst = findState(encodeStateKey('R', mask, p, s, 0, craftedAfterRemoval(cur, mask, p, s)));
            if (dst && count) result.push({ toIdx: dst.idx, prob: count / total });
          };
          if (jp) push(cur.mask, cur.jp - 1, cur.js, jp);
          if (js) push(cur.mask, cur.jp, cur.js - 1, js);
          for (const tm of targets) push(cur.mask & ~(1 << tm.index), cur.jp, cur.js, 1);
          return result;
        };
        const raw = removeOne(st).flatMap((first) => removeOne(states[first.toIdx]!).map((second) => ({
          toIdx: second.toIdx, prob: first.prob * second.prob,
        })));
        const omenIds = ['OmenofGreaterAnnulment', ...(mode.omenId ? [mode.omenId] : [])];
        const materials = Object.fromEntries(['OrbofAnnulment', ...omenIds].map((id) => [id, 1]));
        const cost = Object.keys(materials).reduce((sum, id) => sum + getMaterialPriceEx(id, prices, ctx), 0);
        candList.push({
          spec: {
            kind: 'craft_action', action: { kind: 'currency', id: 'OrbofAnnulment' }, omenIds,
            attemptCostEx: cost, materialsPerAttempt: materials,
            labelEn: 'Greater Annulment → remove two modifiers', labelZh: '强效剥离预兆 → 连续移除两条词缀',
            labelZhTw: '強效剝離預兆 → 連續移除兩條詞綴',
          }, expectedExtraCostEx: 0, transitions: mergeTransitions(raw),
        });
      }
    }

    // 3f. Chaos Orbs (Normal / Greater / Perfect) — plain spam (especially strong on Fractured bases!) + Omen of Whittling / Erasure
    if (st.jp + st.js > 0) {
      const chaosModes: Array<{ side?: 'P' | 'S'; sideOmenId?: string; whittling: boolean }> = [
        { side: undefined, whittling: false },
      ];
      if (cfg.allowHighEndOmens) {
        chaosModes.push({ side: undefined, whittling: true });
        if (st.jp > 0) {
          chaosModes.push({ side: 'P', sideOmenId: 'OmenofSinistralErasure', whittling: false });
          chaosModes.push({ side: 'P', sideOmenId: 'OmenofSinistralErasure', whittling: true });
        }
        if (st.js > 0) {
          chaosModes.push({ side: 'S', sideOmenId: 'OmenofDextralErasure', whittling: false });
          chaosModes.push({ side: 'S', sideOmenId: 'OmenofDextralErasure', whittling: true });
        }
      }

      for (const orbId of ['ChaosOrb', 'GreaterChaosOrb', 'PerfectChaosOrb']) {
        const info = curName(orbId);
        if (info.minLv > goal.itemLevel) continue;
        for (const cm of chaosModes) {
          // Skip pairing 140 Ex Whittling with 2 Ex normal Chaos when Greater Chaos is strictly better
          if (orbId === 'ChaosOrb' && (cm.whittling || cm.sideOmenId)) continue;
          const checkSides: Array<'P' | 'S'> = cm.side ? [cm.side] : ['P', 'S'];
          let nonFracHitOnChecked = bundle.targets.filter(
            (x) =>
              checkSides.includes(x.target.side) &&
              (st.mask & (1 << x.index)) !== 0 &&
              (st.lockedMask & (1 << x.index)) === 0,
          );
          const junkPCount = cm.side === 'S' ? 0 : st.jp;
          const junkSCount = cm.side === 'P' ? 0 : st.js;
          const junkChecked = junkPCount + junkSCount;
          if (junkChecked <= 0) continue;

          // Probability that removal hits a junk affix vs a non-fractured target affix
          let pRemoveJunk = 1;
          if (nonFracHitOnChecked.length > 0) {
            if (!cm.whittling) {
              pRemoveJunk = junkChecked / (junkChecked + nonFracHitOnChecked.length);
            } else {
              const minHitLv = Math.min(...nonFracHitOnChecked.map(x => x.minAcceptedLevel));
              const lowest = nonFracHitOnChecked.filter(x => x.minAcceptedLevel === minHitLv);
              const p = junkTies(st, 'P', junkPCount, minHitLv);
              const s = junkTies(st, 'S', junkSCount, minHitLv);
              // Any lower junk wins. At equal level choose uniformly among tied victims.
              let risk = 0;
              p.forEach((pp, i) => s.forEach((ps, j) => {
                risk += pp * ps * lowest.length / (lowest.length + i + j);
              }));
              pRemoveJunk = Math.max(0, 1 - risk);
              if (pRemoveJunk <= junkChecked / (junkChecked + nonFracHitOnChecked.length)) continue;
              nonFracHitOnChecked = lowest;
            }
          }

          // Whittling cannot improve a guaranteed junk removal.
          if (cm.whittling && !nonFracHitOnChecked.length) continue;
          const raw: MdpTransition[] = [];
          let chaosExtraFluxCost = 0;
          let chaosExtraFluxMats: Record<string, number> | undefined;
          // Case 1: Junk removed (split across junkP / junkS), followed by 1 new roll at `info.minLv`
          if (pRemoveJunk > 0) {
            for (const remSide of ['P', 'S'] as const) {
              const jCnt = remSide === 'P' ? junkPCount : junkSCount;
              if (jCnt <= 0) continue;
              const branchProb = pRemoveJunk * (jCnt / junkChecked);
              const midJp = remSide === 'P' ? st.jp - 1 : st.jp;
              const midJs = remSide === 'S' ? st.js - 1 : st.js;
              const midDes: 0 | 1 | 2 = st.des === 1 && midJp + midJs === 0 ? 0 : st.des;
              const rollOut = computeSingleRollOutcomes(
                bundle,
                st.mask,
                midJp,
                midJs,
                info.minLv,
                ['P', 'S'],
                { allowFluxShortcut: true },
              );
              if (!rollOut.valid) continue;
              const { transitions: subTrans, extraFluxCost: subFluxCost, extraFluxMaterials: subFluxMats } = makeRollTransitions(
                'R',
                { ...st, jp: midJp, js: midJs, des: midDes, crafted: craftedAfterRemoval(st, st.mask, midJp, midJs) },
                rollOut,
                midDes,
              );
              chaosExtraFluxCost += branchProb * subFluxCost;
              if (subFluxMats) {
                chaosExtraFluxMats ??= {};
                for (const [mId, cnt] of Object.entries(subFluxMats)) {
                  chaosExtraFluxMats[mId] = (chaosExtraFluxMats[mId] ?? 0) + branchProb * cnt;
                }
              }
              for (const sub of subTrans) {
                raw.push({ toIdx: sub.toIdx, prob: branchProb * sub.prob });
              }
            }
          }

          // Case 2: Non-fractured hit target accidentally removed
          const pRemoveHit = Math.max(0, 1 - pRemoveJunk);
          if (pRemoveHit > 0 && nonFracHitOnChecked.length > 0) {
            const perHit = pRemoveHit / nonFracHitOnChecked.length;
            for (const lost of nonFracHitOnChecked) {
              const midMask = st.mask & ~(1 << lost.index);
              const rollOut = computeSingleRollOutcomes(
                bundle,
                midMask,
                st.jp,
                st.js,
                info.minLv,
                ['P', 'S'],
              );
              if (!rollOut.valid) continue;
              afterRemoval(st, midMask, st.jp, st.js, (des, crafted, probability) => {
                const roll = makeRollTransitions('R', { ...st, mask: midMask, des, crafted }, rollOut);
                for (const sub of roll.transitions) {
                  raw.push({ toIdx: sub.toIdx, prob: perHit * probability * sub.prob });
                }
              });
            }
          }

          const transitions = mergeTransitions(raw);
          if (transitions.length === 0) continue;

          const specKey = orbId + (cm.side ?? '') + Number(cm.whittling);
          let spec = chaosSpecs.get(specKey);
          if (!spec) {
            const omenIds = [
              ...(cm.sideOmenId ? [cm.sideOmenId] : []),
              ...(cm.whittling ? ['OmenofWhittling'] : []),
            ];
            const ids = [...omenIds, orbId];
            const label = (lang: 'en' | 'zh' | 'zhTw') =>
              [...omenIds.map((id) => omenName(id)[lang]), info[lang]].join(' → ');
            spec = {
              kind: 'craft_action', action: { kind: 'currency', id: orbId }, omenIds,
              attemptCostEx: ids.reduce((sum, id) => sum + getMaterialPriceEx(id, prices, ctx), 0),
              materialsPerAttempt: Object.fromEntries(ids.map((id) => [id, 1])),
              labelEn: label('en'), labelZh: label('zh'), labelZhTw: label('zhTw'),
            };
            chaosSpecs.set(specKey, spec);
          }
          candList.push({
            spec,
            expectedExtraCostEx: chaosExtraFluxCost,
            ...(chaosExtraFluxMats ? { expectedExtraMaterials: chaosExtraFluxMats } : {}),
            transitions,
          });
        }
      }
    }
  }

  // Keep the direct roll alongside the conversion so a costly rune can never
  // force a more expensive route. Charge socket and rune only on sibling hits.
  if (bundle.targets.some(tm => tm.aldur)) for (const actions of actionsByState) {
    for (const action of actions.slice()) {
      const branch = conversions.get(action.transitions);
      if (!branch) continue;
      const { target, prob } = branch;
      const { rune, materials } = target.aldur!;
      const hit = action.transitions.find(tr => states[tr.toIdx]!.complete);
      if (!hit) continue;
      const dest = states[hit.toIdx]!;
      const miss = action.transitions.find(tr => {
        const next = states[tr.toIdx]!;
        return next.jp === dest.jp + Number(target.target.side === 'P') &&
          next.js === dest.js + Number(target.target.side === 'S');
      });
      if (!miss || prob > miss.prob + 1e-9) continue;
      const spec = action.spec;
      actions.push({
        spec: { ...spec,
          labelEn: spec.labelEn + ' → ' + rune.en + ' on an equivalent elemental roll',
          labelZh: spec.labelZh + ' → 命中同阶元素词缀后镶嵌' + rune.zh,
          labelZhTw: spec.labelZhTw + ' → 命中同階元素詞綴後鑲嵌' + rune.zhTw,
        },
        transitions: mergeTransitions(action.transitions.map(tr => ({
          toIdx: tr.toIdx, prob: tr.prob + (tr === hit ? prob : tr === miss ? -prob : 0),
        }))),
        expectedExtraCostEx: materialCost(materials, prices, ctx) * prob,
        expectedExtraMaterials: Object.fromEntries(Object.keys(materials).map(id => [id, prob])),
      });
    }
  }
  return evaluatePolicy(states, stateByKey, actionsByState, startState, goalMask);
}

/** Solves A * X = B in place for n x n row-major A and k right-hand side columns via partial-pivot Gaussian elimination. */
function solveDenseLinearSystem(A: Float64Array, rhsCols: Float64Array[], n: number): boolean {
  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(A[col * n + col]!);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(A[r * n + col]!);
      if (v > maxAbs) {
        maxAbs = v;
        pivotRow = r;
      }
    }
    if (!Number.isFinite(maxAbs) || maxAbs < 1e-14) return false;
    if (pivotRow !== col) {
      for (let c = col; c < n; c++) {
        const tmp = A[col * n + c]!;
        A[col * n + c] = A[pivotRow * n + c]!;
        A[pivotRow * n + c] = tmp;
      }
      for (const b of rhsCols) {
        const tmp = b[col]!;
        b[col] = b[pivotRow]!;
        b[pivotRow] = tmp;
      }
    }
    const diag = A[col * n + col]!;
    for (let r = col + 1; r < n; r++) {
      const factor = A[r * n + col]! / diag;
      if (factor === 0) continue;
      A[r * n + col] = 0;
      const rowOff = r * n;
      const colOff = col * n;
      for (let c = col + 1; c < n; c++) {
        A[rowOff + c] = A[rowOff + c]! - factor * A[colOff + c]!;
      }
      for (const b of rhsCols) {
        b[r] = b[r]! - factor * b[col]!;
      }
    }
  }
  for (let r = n - 1; r >= 0; r--) {
    const diag = A[r * n + r]!;
    const rowOff = r * n;
    for (const b of rhsCols) {
      let sum = b[r]!;
      for (let c = r + 1; c < n; c++) {
        sum -= A[rowOff + c]! * b[c]!;
      }
      b[r] = sum / diag;
    }
  }
  return true;
}

/**
 * Mixed reveals add a Desecrated state for every ordinary target. Tarjan's
 * algorithm returns mutually dependent policy states in dependency order.
 * Exclude the restart state so independent phases stay in separate systems.
 */
function policyComponents(
  actions: Array<MdpCandidateAction | null>, active: Uint8Array, start: number,
): number[][] {
  const index = new Int32Array(actions.length);
  const low = new Int32Array(actions.length);
  const stack: number[] = [];
  const components: number[][] = [];
  let serial = 0;
  const visit = (i: number) => {
    index[i] = low[i] = ++serial;
    stack.push(i);
    for (const { toIdx: j } of actions[i]!.transitions) {
      if (j === start || !active[j] || !actions[j]) continue;
      if (!index[j]) {
        visit(j);
        low[i] = Math.min(low[i]!, low[j]!);
      } else if (index[j]! > 0) {
        low[i] = Math.min(low[i]!, index[j]!);
      }
    }
    if (low[i] !== index[i]) return;
    const component: number[] = [];
    do {
      const node = stack.pop()!;
      index[node] = -1;
      component.push(node);
    } while (index[i] !== -1);
    components.push(component);
  };
  for (let i = 0; i < actions.length; i++) {
    if (!index[i] && i !== start && active[i] && actions[i]) visit(i);
  }
  return components;
}

/** Computes exact expected visits per reachable non-complete state via (I - P_inner^T) u = p_start. */
function solveExactExpectedVisits(
  states: AbstractMdpState[],
  bestActionByIdx: Array<MdpCandidateAction | null>,
  startIdx: number,
): Float64Array | null {
  if (states[startIdx]?.complete) return new Float64Array(states.length);
  const visited = new Uint8Array(states.length);
  const queue: number[] = [startIdx];
  visited[startIdx] = 1;
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head]!;
    const act = bestActionByIdx[cur];
    if (!act) continue;
    for (const tr of act.transitions) {
      if (!states[tr.toIdx]!.complete && !visited[tr.toIdx]) {
        visited[tr.toIdx] = 1;
        queue.push(tr.toIdx);
      }
    }
  }
  // Propagate expected visits forward through each component until completion
  // or restart. Normalizing by completion probability includes all retries.
  const visits = new Float64Array(states.length);
  const pos = new Int32Array(states.length).fill(-1);
  let completion = 0;
  const propagate = (i: number) => {
    for (const { toIdx, prob } of bestActionByIdx[i]!.transitions) {
      if (states[toIdx]!.complete) completion += visits[i]! * prob;
      else if (toIdx !== startIdx && pos[toIdx] === -1) visits[toIdx]! += visits[i]! * prob;
    }
  };
  if (!bestActionByIdx[startIdx]) return null;
  visits[startIdx] = 1;
  propagate(startIdx);
  for (const component of policyComponents(bestActionByIdx, visited, startIdx).reverse()) {
    const m = component.length;
    if (m > 500) return null;
    const matrix = new Float64Array(m * m);
    const rhs = new Float64Array(m);
    component.forEach((i, col) => {
      pos[i] = col;
      matrix[col * m + col] = 1;
      rhs[col] = visits[i]!;
    });
    component.forEach((i, col) => {
      for (const { toIdx, prob } of bestActionByIdx[i]!.transitions) {
        const row = pos[toIdx]!;
        if (row >= 0) matrix[row * m + col]! -= prob;
      }
    });
    if (!solveDenseLinearSystem(matrix, [rhs], m)) return null;
    for (const i of component) {
      const count = rhs[pos[i]!]!;
      if (!Number.isFinite(count) || count < -1e-6) return null;
      visits[i] = Math.max(0, count);
      propagate(i);
    }
    for (const i of component) pos[i] = -1;
  }
  if (!Number.isFinite(completion) || completion <= 0) return null;
  for (const i of queue) visits[i]! /= completion;
  return visits;
}

function evaluatePolicy(
  states: AbstractMdpState[], stateByKey: Map<string, AbstractMdpState>,
  actionsByState: MdpCandidateAction[][], startState: AbstractMdpState, goalMask: number,
) {
  // Exact Renewal-Accelerated Howard Policy Iteration using complementary goal-absorption
  // probability G[i] = P(complete before returning to start) to eliminate cancellation in 1 - R,
  // solving each strongly connected component directly where its size permits.
  const N = states.length;
  const V = new Float64Array(N);
  const C = new Float64Array(N);
  const G = new Float64Array(N);
  const bestActionByIdx: Array<MdpCandidateAction | null> = new Array(N).fill(null);
  const INF = 1e15;

  // Initial admissible policy bootstrap: progress cleanly when 0 junk, reset when bricked
  for (let i = N - 1; i >= 0; i--) {
    const st = states[i]!;
    if (st.complete) {
      V[i] = 0;
      continue;
    }
    const cands = actionsByState[i]!;
    if (i === startState.idx || st.jp + st.js === 0) {
      bestActionByIdx[i] =
        cands.find((a) => a.spec.kind !== 'reset_base') ?? cands[0] ?? null;
    } else {
      bestActionByIdx[i] =
        cands.find((a) => a.spec.kind === 'reset_base') ?? cands[0] ?? null;
    }
    V[i] = 1e7;
  }

  let converged = false;
  const revAdj: number[][] = Array.from({ length: N }, () => []);
  const canExit = new Uint8Array(N);
  const canReachComplete = new Uint8Array(N);
  const canReachStart = new Uint8Array(N);
  const bfsQueue = new Int32Array(N);

  const solveSubsetExact = (subset: number[]): boolean => {
    const m = subset.length;
    if (m === 0) return true;
    if (m > 500) return false;
    const posOf = new Int32Array(N).fill(-1);
    for (let r = 0; r < m; r++) posOf[subset[r]!] = r;
    const A = new Float64Array(m * m);
    const rhsC = new Float64Array(m);
    const rhsG = new Float64Array(m);
    for (let r = 0; r < m; r++) {
      const i = subset[r]!;
      const act = bestActionByIdx[i];
      if (!act) return false;
      A[r * m + r] = 1;
      rhsC[r] = act.spec.attemptCostEx + act.expectedExtraCostEx;
      for (const tr of act.transitions) {
        if (states[tr.toIdx]!.complete) {
          rhsG[r] = rhsG[r]! + tr.prob;
        } else if (tr.toIdx !== startState.idx) {
          const c = posOf[tr.toIdx]!;
          if (c >= 0) {
            A[r * m + c] = A[r * m + c]! - tr.prob;
          } else {
            rhsC[r] = rhsC[r]! + tr.prob * C[tr.toIdx]!;
            rhsG[r] = rhsG[r]! + tr.prob * G[tr.toIdx]!;
          }
        }
      }
    }
    if (!solveDenseLinearSystem(A, [rhsC, rhsG], m)) return false;
    for (let r = 0; r < m; r++) {
      const i = subset[r]!;
      if (!Number.isFinite(rhsC[r]!) || !Number.isFinite(rhsG[r]!)) return false;
      C[i] = Math.max(0, rhsC[r]!);
      G[i] = Math.min(1, Math.max(0, rhsG[r]!));
    }
    return true;
  };

  const solveComponents = (): boolean => {
    for (const component of policyComponents(bestActionByIdx, canExit, startState.idx)) {
      if (component.length > 1) {
        if (!solveSubsetExact(component)) return false;
        continue;
      }
      const i = component[0]!;
      const act = bestActionByIdx[i]!;
      let cost = act.spec.attemptCostEx + act.expectedExtraCostEx;
      let goal = 0;
      let denom = 1;
      for (const { toIdx: j, prob } of act.transitions) {
        if (j === i) denom -= prob;
        else if (j !== startState.idx) {
          cost += prob * C[j]!;
          goal += prob * G[j]!;
        }
      }
      if (denom <= 0) return false;
      C[i] = Math.min(INF, cost / denom);
      G[i] = Math.min(1, goal / denom);
    }
    return true;
  };

  const recomputeReachability = () => {
    for (let i = 0; i < N; i++) revAdj[i]!.length = 0;
    for (let i = 0; i < N; i++) {
      if (states[i]!.complete) continue;
      const act = bestActionByIdx[i];
      if (!act) continue;
      for (const tr of act.transitions) {
        if (tr.prob > 0) revAdj[tr.toIdx]!.push(i);
      }
    }
    const markBackward = (out: Uint8Array, seeds: number[], stopAtStart: boolean) => {
      out.fill(0);
      let head = 0;
      let tail = 0;
      for (const s of seeds) {
        if (!out[s]) {
          out[s] = 1;
          bfsQueue[tail++] = s;
        }
      }
      while (head < tail) {
        const cur = bfsQueue[head++]!;
        for (const prev of revAdj[cur]!) {
          if (stopAtStart && prev === startState.idx) continue;
          if (!out[prev]) {
            out[prev] = 1;
            bfsQueue[tail++] = prev;
          }
        }
      }
    };
    const completeSeeds: number[] = [];
    for (let i = 0; i < N; i++) {
      if (states[i]!.complete) completeSeeds.push(i);
    }
    markBackward(canReachComplete, completeSeeds, true);
    markBackward(canReachStart, [startState.idx], true);
    for (let i = 0; i < N; i++) {
      canExit[i] = canReachComplete[i] || canReachStart[i] ? 1 : 0;
    }
  };

  for (let outer = 0; outer < 24; outer++) {
    // 0. Backward reachability under current policy to isolate trapped cycles immediately
    recomputeReachability();

    // 1. Policy Evaluation via Renewal Decomposition `V[i] = C[i] + (1 - G[i]) * V[startIdx]`
    // Reset C and G cleanly on each policy change so stale costs from expensive earlier policies never linger.
    for (let i = 0; i < N; i++) {
      if (states[i]!.complete) {
        C[i] = 0;
        G[i] = 1;
      } else if (i === startState.idx) {
        C[i] = 0;
        G[i] = 0;
      } else if (!canExit[i]) {
        C[i] = INF;
        G[i] = 0;
      } else {
        C[i] = 0;
        G[i] = 0;
      }
    }

    let maxDiff = 0;
    let exactSolved = solveComponents();
    for (let evalIter = 0; !exactSolved && evalIter < 320; evalIter++) {
      maxDiff = 0;
      for (let i = N - 1; i >= 0; i--) {
        if (i === startState.idx || states[i]!.complete || !canExit[i]) continue;
        const act = bestActionByIdx[i];
        if (!act) continue;
        let cRhs = act.spec.attemptCostEx + act.expectedExtraCostEx;
        let gRhs = 0;
        let selfP = 0;
        for (const tr of act.transitions) {
          if (tr.toIdx === i) {
            selfP += tr.prob;
          } else if (tr.toIdx !== startState.idx) {
            cRhs += tr.prob * C[tr.toIdx]!;
            gRhs += tr.prob * G[tr.toIdx]!;
          }
        }
        if (selfP < 0.999999) {
          const denom = 1 - selfP;
          const nextC = Math.min(INF, cRhs / denom);
          const nextG = Math.min(1, Math.max(0, gRhs / denom));
          const cRel = Math.abs(nextC - C[i]!) / Math.max(1, Math.abs(nextC));
          const gRel = Math.abs(nextG - G[i]!) / Math.max(1e-12, Math.abs(nextG));
          const diff = Math.max(cRel, gRel);
          if (diff > maxDiff) maxDiff = diff;
          C[i] = nextC;
          G[i] = nextG;
        } else {
          C[i] = INF;
          G[i] = 0;
        }
      }
      if (maxDiff < 1e-9) break;
    }

    // Closed-form exact solution at `startState.idx` (zero cancellation via g0)
    const applyRenewalValues = () => {
      const sAct = bestActionByIdx[startState.idx];
      let v0 = INF;
      if (states[startState.idx]!.complete) {
        v0 = 0;
      } else if (sAct) {
        let c0 = sAct.spec.attemptCostEx + sAct.expectedExtraCostEx;
        let g0 = 0;
        let hitsDeadEnd = false;
        for (const tr of sAct.transitions) {
          if (states[tr.toIdx]!.complete) {
            g0 += tr.prob;
          } else if (tr.toIdx !== startState.idx) {
            if (!canExit[tr.toIdx]) {
              hitsDeadEnd = true;
              break;
            }
            c0 += tr.prob * C[tr.toIdx]!;
            g0 += tr.prob * G[tr.toIdx]!;
          }
        }
        if (!hitsDeadEnd && g0 > 0 && Number.isFinite(c0) && c0 < INF) {
          v0 = Math.min(INF, c0 / g0);
        }
      }
      V[startState.idx] = v0;
      for (let i = 0; i < N; i++) {
        if (i === startState.idx) continue;
        if (states[i]!.complete) {
          V[i] = 0;
        } else if (!canExit[i]) {
          V[i] = INF;
        } else if (!canReachStart[i]) {
          V[i] = canReachComplete[i] ? Math.min(INF, C[i]!) : INF;
        } else {
          V[i] = v0 < INF ? Math.min(INF, C[i]! + Math.max(0, 1 - G[i]!) * v0) : INF;
        }
      }
    };
    applyRenewalValues();

    // 2. Policy Improvement across all states (tolerance strictly looser than evaluation tolerance to prevent jitter)
    let policyChanged = false;
    for (let i = N - 1; i >= 0; i--) {
      const st = states[i]!;
      if (st.complete) continue;
      const cands = actionsByState[i]!;
      let bestVal = V[i]!;
      let bestAct: MdpCandidateAction | null = bestActionByIdx[i] ?? null;
      const tol = Math.max(1e-5, Math.abs(bestVal) * 1e-7);
      for (const act of cands) {
        let rhs = act.spec.attemptCostEx + act.expectedExtraCostEx;
        let selfP = 0;
        for (const tr of act.transitions) {
          if (tr.toIdx === i) selfP += tr.prob;
          else rhs += tr.prob * V[tr.toIdx]!;
        }
        const q = selfP < 0.999999 ? Math.min(INF, rhs / (1 - selfP)) : INF;
        if (q + tol < bestVal) {
          bestVal = q;
          bestAct = act;
        }
      }
      if (bestAct !== bestActionByIdx[i]) {
        policyChanged = true;
        bestActionByIdx[i] = bestAct;
        V[i] = bestVal;
      }
    }
    if ((!policyChanged && outer >= 1) || outer === 23) {
      // Re-evaluate only when the final improvement changed the policy.
      if (policyChanged) {
        recomputeReachability();
        exactSolved = solveComponents();
        if (exactSolved) applyRenewalValues();
      }
      converged = exactSolved || (!policyChanged && maxDiff < 1e-6);
      break;
    }
  }

  return {
    actionsByState,
    startIdx: startState.idx,
    goalMask,
    states,
    stateByKey,
    bestActionByIdx,
    V,
    converged,
  };
}

/* ========================= Step Reconstruction & Monte-Carlo Cost Rollout ========================= */

function popcount(x: number): number {
  let n = x;
  let c = 0;
  while (n) {
    c += n & 1;
    n >>>= 1;
  }
  return c;
}

function buildGoldenPathSteps(
  solved: ReturnType<typeof solveMdpForStrategy>,
  bundle: GoalAnalysisBundle,
): {
  steps: SolvedRouteStep[];
  progressProbByKey: Map<string, number>;
} {
  const { startIdx, states, bestActionByIdx, V } = solved;
  const steps: SolvedRouteStep[] = [];
  const progressProbByKey = new Map<string, number>();

  // Precompute progress probability for every state (transitions that improve `V[to] < V[cur]` or increase hit count)
  for (let i = 0; i < states.length; i++) {
    const st = states[i]!;
    const act = bestActionByIdx[i];
    if (!act || st.complete) continue;
    const curHits = popcount(st.mask);
    let progP = 0;
    for (const tr of act.transitions) {
      const dst = states[tr.toIdx]!;
      if (act.spec.blockerGroup ? dst.blockSide || popcount(dst.mask) > curHits : dst.complete || popcount(dst.mask) > curHits || V[tr.toIdx]! < V[i]! - 1e-3) {
        progP += tr.prob;
      }
    }
    progressProbByKey.set(st.key, Math.min(1, Math.max(0.0001, progP)));
  }

  // A likely hit can lead straight back to a reset. Work backwards through
  // the *chosen policy* so every printed step has a path to absorption.
  const distanceToGoal = (allowResets: boolean) => {
    const predecessors: number[][] = states.map(() => []);
    const distance = new Int32Array(states.length).fill(-1);
    const queue: number[] = [];
    for (const st of states) {
      if (st.complete) {
        distance[st.idx] = 0;
        queue.push(st.idx);
        continue;
      }
      const act = bestActionByIdx[st.idx];
      if (!act || (!allowResets && act.spec.kind === 'reset_base' && st.idx !== startIdx)) continue;
      for (const { toIdx, prob } of act.transitions) {
        if (prob <= 0 || toIdx === st.idx) continue;
        const dst = states[toIdx]!;
        if (!allowResets && !dst.complete && V[toIdx]! >= V[st.idx]! &&
            popcount(dst.mask) <= popcount(st.mask) && !(dst.lockedMask & ~st.lockedMask) &&
            !(dst.blockSide && !st.blockSide) && dst.rarity === st.rarity && st.idx !== startIdx) continue;
        predecessors[toIdx]!.push(st.idx);
      }
    }
    for (const idx of queue) {
      for (const prev of predecessors[idx]!) {
        if (distance[prev]! >= 0) continue;
        distance[prev] = distance[idx]! + 1;
        queue.push(prev);
      }
    }
    return distance;
  };
  let distance = distanceToGoal(false);
  if (distance[startIdx]! < 0) distance = distanceToGoal(true);

  let curIdx = startIdx;
  while (distance[curIdx]! > 0) {
    const st = states[curIdx]!;
    const act = bestActionByIdx[curIdx]!;
    let bestNextIdx = -1;
    let bestScore = -1;
    let bestNextProb = -1;
    let progProb = 0;
    let worstFailIdx = -1;
    let worstFailProb = -1;
    for (const tr of act.transitions) {
      const dst = states[tr.toIdx]!;
      const improves = V[dst.idx]! < V[curIdx]!;
      const hits = popcount(dst.mask) > popcount(st.mask);
      const advances = dst.complete || hits || (dst.rarity !== st.rarity && dst.rarity !== 'N') || !!(dst.lockedMask & ~st.lockedMask) ||
        (!!dst.blockSide && !st.blockSide);
      const forward = distance[dst.idx]! >= 0 && distance[dst.idx]! < distance[curIdx]!;
      if (forward) {
        const score = Number(dst.complete) * 8 + Number(improves) * 4 + Number(advances) * 2 + Number(hits);
        if (score > bestScore || (score === bestScore && tr.prob > bestNextProb)) {
          bestScore = score;
          bestNextProb = tr.prob;
          bestNextIdx = dst.idx;
        }
      }
      if (forward || (distance[dst.idx]! >= 0 && (advances || improves))) {
        progProb += tr.prob;
      } else if (tr.prob > worstFailProb) {
        worstFailProb = tr.prob;
        worstFailIdx = tr.toIdx;
      }
    }
    const dstState = states[bestNextIdx]!;
    const newlyHitTargets = bundle.targets.filter(
      (t) => (st.mask & (1 << t.index)) === 0 && (dstState.mask & (1 << t.index)) !== 0,
    );

    const targetDescEn = newlyHitTargets.map((t) => `"${t.labelEn}"`).join(' or ');
    const targetDescZh = newlyHitTargets.map((t) => `「${t.labelZh}」`).join(' 或 ');
    const targetDescTw = newlyHitTargets.map((t) => `「${t.labelZhTw}」`).join(' 或 ');

    const phase =
      st.rarity === 'N'
        ? { en: 'Base Opener', zh: '白装起手', zhTw: '白裝起手' }
        : st.rarity === 'M'
          ? { en: 'Magic Progression', zh: '蓝装塑形 / 升黄', zhTw: '藍裝塑形 / 升黃' }
          : act.spec.action?.kind === 'bone'
            ? { en: 'Abyssal Reveal', zh: '深渊亵渎揭露', zhTw: '深淵褻瀆揭露' }
            : { en: 'Rare Endgame Finish', zh: '黄装预兆精修', zhTw: '黃裝預兆精修' };

    const failAct = worstFailIdx >= 0 ? bestActionByIdx[worstFailIdx] : null;
    const recovery =
      progProb >= 0.999
        ? {
            en: '100% deterministic step — guaranteed to succeed.',
            zh: '本步为 100% 确定性保底步骤，不会失败。',
            zhTw: '本步為 100% 確定性保底步驟，不會失敗。',
          }
        : failAct
          ? {
              en: `If missed: ${failAct.spec.labelEn}.`,
              zh: `若未命中，最优抢救动作：${failAct.spec.labelZh}。`,
              zhTw: `若未命中，最優搶救動作：${failAct.spec.labelZhTw}。`,
            }
          : {
              en: 'If missed, follow live workbench recovery prompt.',
              zh: '若未命中，按工作台实时跟练提示执行回退。',
              zhTw: '若未命中，按工作台即時跟練提示執行回退。',
            };

    const isBlockingPrep =
      newlyHitTargets.length === 0 &&
      act.spec.action?.kind === 'currency' &&
      act.spec.action.id.includes('Exalted');

    const clampedProg = Math.min(1, progProb);
    steps.push({
      stepNumber: steps.length + 1,
      phaseEn: phase.en,
      phaseZh: phase.zh,
      phaseZhTw: phase.zhTw,
      actionSpec: act.spec,
      titleEn: act.spec.labelEn,
      titleZh: act.spec.labelZh,
      titleZhTw: act.spec.labelZhTw,
      rationaleEn:
        newlyHitTargets.length > 0
          ? `Targets ${targetDescEn} (≤T${newlyHitTargets[0]!.target.maxTierRank}) at lowest expected recovery cost.`
          : isBlockingPrep
            ? `Fills open non-target side slot cheaply (Prefix/Suffix blocking) so subsequent Perfect Exalts are 100% forced onto the target side without needing directional Omens!`
            : `Advances item rarity or clears a junk slot to prepare for the next target affix.`,
      rationaleZh:
        newlyHitTargets.length > 0
          ? `瞄准出货 ${targetDescZh}（≤T${newlyHitTargets[0]!.target.maxTierRank}），兼顾单步概率与歪词抢救成本最优。`
          : isBlockingPrep
            ? `高阶封词技巧：先用低成本崇高石填满非目标侧空位，使后续【完美崇高石】免开左右旋预兆也能 100% 落入目标侧！`
            : `推进装备稀有度或清理废词空位，为下一条核心词铺路。`,
      rationaleZhTw:
        newlyHitTargets.length > 0
          ? `瞄準出貨 ${targetDescTw}（≤T${newlyHitTargets[0]!.target.maxTierRank}），兼顧單步機率與歪詞搶救成本最優。`
          : isBlockingPrep
            ? `高階封詞技巧：先用低成本崇高石填滿非目標側空位，使後續【完美崇高石】免開左右旋預兆也能 100% 落入目標側！`
            : `推進裝備稀有度或清理廢詞空位，為下一條核心詞鋪路。`,
      recoveryEn: recovery.en,
      recoveryZh: recovery.zh,
      recoveryZhTw: recovery.zhTw,
      stepProgressProb: clampedProg,
      expectedAttempts: 1 / clampedProg,
      attemptCostEx: act.spec.attemptCostEx,
    });

    curIdx = bestNextIdx;
  }

  return { steps, progressProbByKey };
}

interface TrialResult {
  cost: number;
  actions: number;
  resets: number;
  completed: boolean;
  bricked: boolean;
}

interface RolloutEdge {
  to: number;
  prob: number;
  cost: number;
  actions: number;
  resets: number;
}

function materialCost(materials: Record<string, number>, prices: CraftPriceTable, ctx: CraftDataContext) {
  let cost = 0;
  for (const [id, count] of Object.entries(materials)) {
    cost += count * (id === 'ReforgingBench' ? prices.materials[id] ?? 0 : getMaterialPriceEx(id, prices, ctx));
  }
  return cost;
}

// Some budget policies revisit a whole cluster hundreds of millions of times.
// Eliminate transient states until the remaining chain is cheap to sample.
// Preserve exit probabilities and conditional mean rewards for folded paths.
// Ordinary policies retain individual outcomes, including all self-loop costs.
function foldLongCycles(rows: Map<number, RolloutEdge>[], visits: number[]) {
  const traffic = (i: number) => visits[i]! * (1 - (rows[i]!.get(i)?.prob ?? 0));
  let jumps = visits.reduce((n, _, i) => n + traffic(i), 0);
  if (jumps < 20_000) return;
  const incoming = rows.map(() => new Set<number>());
  rows.forEach((row, i) => {
    for (const j of row.keys()) if (j !== i) incoming[j]!.add(i);
  });
  // Retain the entry and frequently visited renewal states as long as possible.
  const order = visits.map((_, i) => i).filter((i) => i && rows[i]!.size)
    .sort((a, b) => visits[a]! - visits[b]!);
  for (const i of order) {
    if (jumps < 2_000) break;
    const row = rows[i]!;
    const loop = row.get(i);
    let exit = 0;
    for (const edge of row.values()) if (edge.to !== i) exit += edge.prob;
    if (!exit) continue;
    jumps -= traffic(i);
    row.delete(i);
    for (const j of row.keys()) incoming[j]!.delete(i);
    const repeats = (loop?.prob ?? 0) / exit;
    for (const from of incoming[i]!) {
      const prev = rows[from]!;
      const entry = prev.get(i)!;
      prev.delete(i);
      const cost = entry.cost + repeats * (loop?.cost ?? 0);
      const actions = entry.actions + repeats * (loop?.actions ?? 0);
      const resets = entry.resets + repeats * (loop?.resets ?? 0);
      for (const edge of row.values()) {
        const { to } = edge;
        const prob = entry.prob * (edge.prob / exit);
        if (!prob) continue;
        if (to === from) jumps -= visits[from]! * prob;
        const old = prev.get(to);
        if (old) {
          old.prob += prob;
          const weight = prob / old.prob;
          old.cost += weight * (cost + edge.cost - old.cost);
          old.actions += weight * (actions + edge.actions - old.actions);
          old.resets += weight * (resets + edge.resets - old.resets);
        } else {
          if (to !== from) incoming[to]!.add(from);
          prev.set(to, { to, prob, cost: cost + edge.cost, actions: actions + edge.actions, resets: resets + edge.resets });
        }
      }
    }
    row.clear();
  }
}

function compressedSampler(
  policy: RoutePolicyHandle, initialCost: number, prices: CraftPriceTable, ctx: CraftDataContext,
  rng: () => number, cap = Infinity, observed?: Map<string, number>,
) {
  const keys = [policy.startKey!];
  const index = new Map([[keys[0]!, 0]]);
  const rows: Map<number, RolloutEdge>[] = [];
  const visits: number[] = [];
  // Compile only states reachable from this route's actual entry point.
  for (const key of keys) {
    const row = new Map<number, RolloutEdge>();
    rows.push(row);
    const spec = policy.stateActionByKey.get(key);
    const meta = policy.rolloutByKey?.get(key);
    visits.push(meta?.visits ?? 0);
    if (!spec) continue;
    const base = Object.keys(spec.materialsPerAttempt).length
      ? materialCost(spec.materialsPerAttempt, prices, ctx) : spec.attemptCostEx;
    const extra = meta?.extras;
    const conditionalReset = !!extra?.__white_base__;
    const cost = base + (extra && !conditionalReset ? materialCost(extra, prices, ctx) : 0);
    for (const tr of policy.transitionsByKey?.get(key) ?? []) {
      if (tr.prob <= 0) continue;
      let to = index.get(tr.key);
      if (to === undefined) {
        to = keys.length;
        index.set(tr.key, to);
        keys.push(tr.key);
      }
      const restart = conditionalReset && tr.key.startsWith('N:');
      const edgeCost = cost + (restart ? getMaterialPriceEx('__white_base__', prices, ctx) : 0);
      const edgeResets = Number(restart || spec.kind === 'reset_base');
      const prev = row.get(to);
      if (prev) {
        const totalProb = prev.prob + tr.prob;
        prev.cost = (prev.cost * prev.prob + edgeCost * tr.prob) / totalProb;
        prev.resets = (prev.resets * prev.prob + edgeResets * tr.prob) / totalProb;
        prev.prob = totalProb;
      } else {
        row.set(to, { to, prob: tr.prob, actions: 1, resets: edgeResets, cost: edgeCost });
      }
    }
  }
  if (!observed && !Number.isFinite(cap)) foldLongCycles(rows, visits);
  const nodes = rows.map((row, i) => {
    const loop = row.get(i);
    row.delete(i);
    const edges = [...row.values()];
    let exit = 0;
    for (const edge of edges) edge.prob = exit += edge.prob;
    for (const edge of edges) edge.prob /= exit;
    const logStay = loop && exit ? -Math.log1p(exit / loop.prob) : 0;
    return { loop, logStay, edges, complete: !policy.stateActionByKey.has(keys[i]!) && policy.stateValueByKey.get(keys[i]!) === 0 };
  });
  return (): TrialResult => {
    let cur = 0;
    let cost = initialCost;
    let actions = 0;
    let resets = 0;
    for (let jump = 0; jump < 200_000 && actions < cap; jump++) {
      const { loop, logStay, edges } = nodes[cur]!;
      if (!edges.length) break;
      const repeats = loop ? Math.min(cap - actions, Math.floor(Math.log1p(-rng()) / logStay)) : 0;
      if (loop && repeats) {
        cost += repeats * loop.cost;
        actions += repeats * loop.actions;
        resets += repeats * loop.resets;
      }
      if (observed) {
        const key = keys[cur]!;
        observed.set(key, (observed.get(key) ?? 0) + repeats + Number(actions < cap));
      }
      if (actions >= cap) break;
      let e = 0;
      if (edges.length > 1) {
        const r = rng();
        while (e < edges.length - 1 && r >= edges[e]!.prob) e++;
      }
      const edge = edges[e]!;
      cost += edge.cost;
      actions += edge.actions;
      resets += edge.resets;
      cur = edge.to;
    }
    const node = nodes[cur]!;
    return { cost, actions, resets, completed: node.complete, bricked: !node.complete && !node.edges.length };
  };
}

function simulatePolicyDistribution(
  solved: ReturnType<typeof solveMdpForStrategy>,
  policy: RoutePolicyHandle,
  initialBaseCostEx: number,
  initialMatId: string,
  prices: CraftPriceTable,
  ctx: CraftDataContext,
  trials = 500,
) {
  const { startIdx, states, bestActionByIdx } = solved;
  const exact = solveExactExpectedVisits(states, bestActionByIdx, startIdx);
  const metadata = new Map<string, { visits: number; extras?: Record<string, number> }>();
  for (const st of states) {
    const visits = exact?.[st.idx] ?? 0;
    const extras = bestActionByIdx[st.idx]?.expectedExtraMaterials;
    if (visits || extras) metadata.set(st.key, { visits, extras });
  }
  policy.rolloutByKey = metadata;
  const observed = exact ? undefined : new Map<string, number>();
  const sample = compressedSampler(policy, initialBaseCostEx, prices, ctx, createSeededRng(20260412), Infinity, observed);
  const costs: number[] = [];
  for (let t = 0; t < trials; t++) costs.push(sample().cost);
  costs.sort((a, b) => a - b);

  const mats = new Map<string, number>();
  if (initialMatId) mats.set(initialMatId, 1);
  let avgActions = 0;
  for (const st of states) {
    const act = bestActionByIdx[st.idx];
    const count = exact?.[st.idx] ?? (observed?.get(st.key) ?? 0) / trials;
    if (!count || !act) continue;
    avgActions += count;
    for (const materials of [act.spec.materialsPerAttempt, act.expectedExtraMaterials]) {
      if (!materials) continue;
      for (const [id, amount] of Object.entries(materials)) {
        mats.set(id, (mats.get(id) ?? 0) + amount * count);
      }
    }
  }
  const shoppingList = Array.from(mats, ([materialId, expectedCount]) => {
    const unitCostEx = getMaterialPriceEx(materialId, prices, ctx);
    return { materialId, expectedCount, unitCostEx, totalCostEx: unitCostEx * expectedCount };
  }).filter((x) => x.expectedCount >= 0.05 || x.totalCostEx >= 0.05)
    .sort((a, b) => b.totalCostEx - a.totalCostEx);
  return { p50CostEx: costs[Math.floor(trials * 0.5)]!, p90CostEx: costs[Math.floor(trials * 0.9)]!,
    avgActions, shoppingList };
}

function concreteSampler(
  route: SolvedCraftRoute, goal: CraftRouteGoal, initialCost: number, prices: CraftPriceTable,
  ctx: CraftDataContext, rng: () => number, cap: number,
) {
  const freshBase = (fractured: boolean) => {
    const state = createRouteBase(goal, ctx, fractured ? 'RARE' : 'NORMAL');
    if (fractured) {
      const tm = route.policy.targetMeta[route.policy.fracturedTargetIdx]!;
      const tier = tm.naturalTiers[0].find((t) => t.rank <= tm.target.maxTierRank)!;
      const list = tm.target.side === 'P' ? state.prefixes : state.suffixes;
      list.push(instantiateRolledMod(tier.mod, tm.target.side, rng, { isFractured: true, tierRank: tier.rank }));
    }
    return state;
  };
  return (): TrialResult => {
    let state = route.strategyId === 'current_item_start' && goal.startingItem
      ? goal.startingItem : freshBase(route.strategyId === 'pre_fractured');
    const trial = { cost: initialCost, actions: 0, resets: 0, completed: false, bricked: false };
    while (true) {
      const advice = adviseLiveNextStep(state, route, goal, ctx);
      if (advice.goalCompleted) return { ...trial, completed: true };
      if (trial.actions >= cap) return trial;
      const spec = advice.recommendedSpec;
      if (spec?.kind === 'reset_base') {
        trial.resets++;
        trial.actions++;
        trial.cost += materialCost(spec.materialsPerAttempt, prices, ctx);
        state = freshBase(!!spec.materialsPerAttempt.__fractured_base__);
        continue;
      }
      if (!spec?.action) return { ...trial, bricked: true };
      const result = applyCraftAction(state, spec.action, spec.omenIds, ctx, rng);
      if (!result.ok) return { ...trial, bricked: true };
      trial.actions++;
      trial.cost += materialCost(result.consumedMaterials, prices, ctx);
      if (spec.action.kind === 'reforge_marks') trial.cost += prices.materials.ReforgingBench ?? 0;
      state = result.nextState;
    }
  };
}

/**
 * Seeded cost and action samples. A capped trial contributes its actual spend
 * through the cap. brickRate is the fraction of trials with no legal continuation,
 * separate from recoverable resets. Histogram pct is expressed on a 0–100 scale.
 */
export function simulateCraftRouteTrials(
  route: CraftRouteSolution,
  goal: CraftRouteGoal,
  prices: CraftPriceTable,
  ctx: CraftDataContext,
  opts: CraftMonteCarloOptions = {},
): CraftMonteCarloReport {
  // Two donor inventories cannot be represented by the single-item concrete sampler.
  const mode = route.strategyId === 'recombinator' ? 'compressed' : opts.mode ?? 'compressed';
  const trials = Math.max(1, Math.min(10_000, Math.floor(opts.trials ?? (mode === 'concrete' ? 200 : 2000)) || 1));
  const cap = Number.isFinite(opts.maxStepsPerTrial)
    ? Math.max(1, Math.floor(opts.maxStepsPerTrial!)) : mode === 'concrete' ? 100 : Infinity;
  const rng = createSeededRng(opts.seed ?? 20260412);
  const initialCost = route.strategyId === 'current_item_start' || route.strategyId === 'recombinator' ? 0 :
    getMaterialPriceEx(route.strategyId === 'pre_fractured' ? '__fractured_base__' : '__white_base__', prices, ctx);
  const sample = mode === 'concrete'
    ? concreteSampler(route, goal, initialCost, prices, ctx, rng, cap)
    : compressedSampler(route.policy, initialCost, prices, ctx, rng, cap);
  const costs: number[] = [];
  let totalCost = 0, actions = 0, resets = 0, bricks = 0, completedTrials = 0;
  for (let i = 0; i < trials; i++) {
    const result = sample();
    costs.push(result.cost);
    totalCost += result.cost;
    actions += result.actions;
    resets += result.resets;
    completedTrials += Number(result.completed);
    bricks += Number(result.bricked);
  }
  costs.sort((a, b) => a - b);
  const quantile = (p: number) => costs[Math.floor(trials * p)]!;
  const minCostEx = costs[0]!, maxCostEx = costs[trials - 1]!;
  const width = (maxCostEx - minCostEx) / 10 || 1;
  const histogram = Array.from({ length: 10 }, (_, i) => ({
    minEx: minCostEx + width * i, maxEx: minCostEx + width * (i + 1), count: 0, pct: 0,
  }));
  for (const cost of costs) histogram[Math.min(9, Math.floor((cost - minCostEx) / width))]!.count++;
  for (const bin of histogram) bin.pct = 100 * bin.count / trials;
  return {
    strategyId: route.strategyId, mode, trials, completedTrials, truncatedTrials: trials - completedTrials,
    meanCostEx: totalCost / trials, minCostEx, maxCostEx, avgActions: actions / trials,
    avgResets: resets / trials, brickRate: bricks / trials, histogram,
    p10CostEx: quantile(0.1), p25CostEx: quantile(0.25), p50CostEx: quantile(0.5), p75CostEx: quantile(0.75),
    p90CostEx: quantile(0.9), p95CostEx: quantile(0.95), p99CostEx: quantile(0.99),
  };
}

// A purchased fracture can only transition within its permanent phase (or add Breach).
// Reuse the candidate graph but remove white-base restarts and re-evaluate its own policy.
function reuseFracturedPhase(solved: ReturnType<typeof solveMdpForStrategy>, index: number) {
  const bit = 1 << index;
  const start = encodeStateKey('R', bit, 0, 0, 0);
  if (!solved.stateByKey.has(`${start}:f${bit}`)) return;
  const retained = solved.states.filter((s) => s.key === 'PROMOTED_GOAL' || (s.lockedMask & bit));
  const remap = new Map<number, number>();
  const states = retained.map((s, idx) => {
    remap.set(s.idx, idx);
    return { ...s, idx, key: s.key === 'PROMOTED_GOAL' ? s.key : (s.lockedMask === bit ? s.key.replace(/:f\d+$/, '') : s.key) };
  });
  const stateByKey = new Map(states.map((s) => [s.key, s]));
  const actions = retained.map((s) => solved.actionsByState[s.idx]!
    .filter((a) => a.transitions.every((tr) => remap.has(tr.toIdx)))
    .map((a) => ({ ...a, transitions: a.transitions.map((tr) => ({ prob: tr.prob, toIdx: remap.get(tr.toIdx)! })) })));
  return evaluatePolicy(states, stateByKey, actions, stateByKey.get(start)!, solved.goalMask);
}

/**
 * Stitch two independent donor policies into one renewal graph. A failed
 * recombination restarts at the purchase of A, so costs, shopping quantities
 * and sample quantiles all include both replacement donors and repeated Omens.
 */
function recombinationStrategy(bundle: GoalAnalysisBundle, goal: CraftRouteGoal, ctx: CraftDataContext, prices: CraftPriceTable) {
  const { targets, refState } = bundle;
  if (targets.length < 2 || goal.startingItem?.rarity === 'UNIQUE' ||
      /Flask|Charm/.test(refState.itemClass) || bundle.breachPromotion ||
      targets.some(t => t.upgradingForgemark || t.target.groups)) return;
  const split = Math.ceil(targets.length / 2);
  const makeDonor = (name: 'A' | 'B', part: AnalyzedTargetMeta[]) => {
    const subGoal = { baseName: goal.baseName, itemLevel: goal.itemLevel, targets: part.map(t => t.target),
      allowLegacyOmens: goal.allowLegacyOmens };
    const item = createRouteBase(subGoal, ctx, 'RARE');
    item.id = name;
    const uids: string[] = [];
    const reveal = part.some(t => !t.canRollNaturally && t.canRollDesecrated)
      ? computePoolProbabilities(item, ctx, { pool: 'desecrated', ignoreSlotCapacity: true }) : undefined;
    for (const t of part) {
      // Price survival at the requested minimum tier, never at a fabricated weight.
      const natural = t.naturalTiers[0].filter(x => x.rank <= t.target.maxTierRank).sort((a, b) => b.rank - a.rank)[0];
      const essence = t.upgradeEssences[0] ?? t.swapEssences[0];
      const group = (t.target.side === 'P' ? reveal?.prefixGroups : reveal?.suffixGroups)?.find(g => g.group === t.target.group);
      const tier = group?.tiers.filter(x => x.mod.p === 'desecrated' && x.tierRank <= t.target.maxTierRank).at(-1);
      const mod = natural?.mod ?? essence?.mod ?? t.alloyOptions[0]?.mod ?? tier?.mod;
      if (!mod) return;
      const aff = instantiateRolledMod(mod, t.target.side, () => 0.5, {
        tierRank: natural?.rank ?? essence?.grantedTierRank ?? tier?.tierRank ?? 1, isDesecrated: mod.p === 'desecrated',
        isEssence: !natural && Boolean(essence),
        isCrafted: !natural && !t.upgradeEssences.length && (!!t.swapEssences.length || !!t.alloyOptions.length),
        isFractured: essence?.essence.id === 'CurrencyCorruptedEssenceBreach' && !natural,
      });
      (t.target.side === 'P' ? item.prefixes : item.suffixes).push(aff);
      uids.push(aff.uid);
    }
    return { item, uids, subGoal };
  };
  const a = makeDonor('A', targets.slice(0, split)), b = makeDonor('B', targets.slice(split));
  if (!a || !b) return;
  const input = { itemA: a.item, itemB: b.item, selectedAUids: a.uids, selectedBUids: b.uids, randomBase: true };
  const preview = previewRecombine(input, ctx);
  if (!preview.valid || !preview.successProbability) return;
  // Independent donors must not both rely on permanent fractures.
  const donorCtx = { ...ctx, meta: { ...ctx.meta, marks: [],
    currencies: ctx.meta.currencies.filter(c => c.operation !== 'fracture') } };
  const donors: ReturnType<typeof solveMdpForStrategy>[] = [];
  for (const { subGoal } of [a, b]) {
    const analysis = analyzeGoalPool(subGoal, prices, donorCtx);
    if (!analysis.feasible) return;
    const solved = solveMdpForStrategy(analysis, subGoal, prices, donorCtx,
      { strategyId: 'optimal_mdp', fracturedTargetIdx: -1, allowHighEndOmens: true });
    if (!solved.converged || solved.V[solved.startIdx]! >= 1e15) return;
    donors.push(solved);
  }
  const baseCost = getMaterialPriceEx('__white_base__', prices, ctx);
  const attempt = donors.reduce((cost, d) => cost + d.V[d.startIdx]!, 2 * baseCost);
  const omen = ctx.meta.omens.find(o => o.luckyRecombine);
  const luckyP = previewRecombine({ ...input, useLuckyOmen: true }, ctx).successProbability;
  const lucky = omen && (attempt + getMaterialPriceEx(omen.id, prices, ctx)) / luckyP < attempt / preview.successProbability;
  const probability = lucky ? luckyP : preview.successProbability;
  const goalMask = (1 << targets.length) - 1;
  const states: AbstractMdpState[] = [];
  const actions: MdpCandidateAction[][] = [];
  const node = (key: string, mask = 0, complete = false) => {
    const idx = states.length;
    states.push({ idx, key, mask, complete, rarity: complete ? 'R' : 'N', jp: 0, js: 0, des: 0, lockedMask: 0, crafted: 0 });
    actions.push([]);
    return idx;
  };
  const first = node('BUY_A'), second = node('BUY_B', (1 << split) - 1), combine = node('COMBINE', goalMask);
  const done = node(encodeStateKey('R', goalMask, 0, 0, 0), goalMask, true);
  const combineMaterials: Record<string, number> = lucky ? { OmenofRecombination: 1 } : {};
  actions[combine]!.push({
    spec: { kind: 'recombine', omenIds: Object.keys(combineMaterials), materialsPerAttempt: combineMaterials,
      attemptCostEx: materialCost(combineMaterials, prices, ctx),
      labelEn: lucky ? 'Omen of Recombination → Recombine A and B' : 'Recombine A and B',
      labelZh: lucky ? '重组预兆 → 重组 A 和 B' : '重组 A 和 B',
      labelZhTw: lucky ? '重組之兆 → 重組 A 和 B' : '重組 A 和 B' },
    expectedExtraCostEx: 0, transitions: [{ toIdx: done, prob: probability }, { toIdx: first, prob: 1 - probability }],
  });
  donors.forEach((donor, i) => {
    const id = i ? 'B' : 'A';
    const map = new Map<number, number>();
    const queue: number[] = [];
    const destination = (old: number) => {
      const st = donor.states[old]!;
      if (st.complete) return i ? combine : second;
      if (map.has(old)) return map.get(old)!;
      const idx = node(st.key + ':' + id);
      states[idx] = { ...st, idx, key: states[idx]!.key,
        mask: i ? (st.mask << split) | ((1 << split) - 1) : st.mask };
      queue.push(old);
      map.set(old, idx);
      return idx;
    };
    actions[i ? second : first]!.push({
      spec: { kind: 'reset_base', omenIds: [], materialsPerAttempt: { __white_base__: 1 }, attemptCostEx: baseCost,
        labelEn: i ? 'Save A and start donor B' : 'Start donor A',
        labelZh: i ? '保存 A，开始制作底材 B' : '开始制作底材 A',
        labelZhTw: i ? '儲存 A，開始製作基底 B' : '開始製作基底 A' },
      expectedExtraCostEx: 0, transitions: [{ toIdx: destination(donor.startIdx), prob: 1 }],
    });
    for (const old of queue) {
      const act = donor.bestActionByIdx[old]!;
      if (!act) continue;
      const spec = act.spec;
      actions[map.get(old)!]!.push({ ...act, spec: { ...spec, labelEn: id + ' · ' + spec.labelEn,
        labelZh: id + ' · ' + spec.labelZh, labelZhTw: id + ' · ' + spec.labelZhTw },
        transitions: mergeTransitions(act.transitions.map(tr => ({ ...tr, toIdx: destination(tr.toIdx) }))) });
    }
  });
  return evaluatePolicy(states, new Map(states.map(st => [st.key, st])), actions, states[first]!, goalMask);
}

/* ========================= Top-Level Multi-Route Solver Entry ========================= */

export function solveCraftingRoutes(
  goal: CraftRouteGoal,
  ctx: CraftDataContext,
  prices: CraftPriceTable = DEFAULT_CRAFT_PRICES,
): CraftSolverReport {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const bundle = analyzeGoalPool(goal, prices, ctx);

  if (!bundle.feasible) {
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      goal,
      feasible: false,
      infeasibleReasonEn: bundle.infeasibleReason?.en,
      infeasibleReasonZh: bundle.infeasibleReason?.zh,
      infeasibleReasonZhTw: bundle.infeasibleReason?.zhTw,
      routes: [],
      computeTimeMs: Math.max(1, Math.round(t1 - t0)),
    };
  }

  const buildRouteFromSolved = (
    strategyId: RouteStrategyId,
    solved: ReturnType<typeof solveMdpForStrategy>,
    baseStartupCost: number,
    baseMatId: string,
    meta: {
      titleEn: string;
      titleZh: string;
      titleZhTw: string;
      subtitleEn: string;
      subtitleZh: string;
      subtitleZhTw: string;
      fracturedTargetIndex?: number;
      fracturedBreakEvenEx?: number;
      extraInsights?: Array<{ en: string; zh: string; zhTw: string }>;
    },
  ): SolvedCraftRoute | null => {
    const rawExpected = solved.V[solved.startIdx]!;
    if (!solved.converged || !Number.isFinite(rawExpected) || rawExpected >= 1e15) return null;
    const expectedCostEx = baseStartupCost + rawExpected;
    const { steps, progressProbByKey } = buildGoldenPathSteps(solved, bundle);
    if (steps.length === 0 && !solved.states[solved.startIdx]?.complete) return null;

    const stateActionByKey = new Map<string, CraftSolverActionSpec>();
    const stateValueByKey = new Map<string, number>();
    const transitionsByKey = new Map<string, { key: string; prob: number }[]>();
    for (let i = 0; i < solved.states.length; i++) {
      const st = solved.states[i]!;
      stateValueByKey.set(st.key, solved.V[i]!);
      const act = solved.bestActionByIdx[i];
      if (act) {
        stateActionByKey.set(st.key, act.spec);
        transitionsByKey.set(st.key, act.transitions.map((tr) => ({ key: solved.states[tr.toIdx]!.key, prob: tr.prob })));
      }
    }

    const policy: RoutePolicyHandle = {
      prices,
      blockerGroups: { P: bundle.blockers?.P?.spec.blockerGroup, S: bundle.blockers?.S?.spec.blockerGroup },
      ...(bundle.breachPromotion ? { breachPromotion: bundle.breachPromotion } : {}),
      startKey: solved.states[solved.startIdx]!.key,
      transitionsByKey,
      fracturedTargetIdx: meta.fracturedTargetIndex ?? -1,
      stateActionByKey,
      stateValueByKey,
      stateProgressProbByKey: progressProbByKey,
      targetMeta: bundle.targets,
    };
    const sim = simulatePolicyDistribution(solved, policy, baseStartupCost, baseMatId, prices, ctx);
    return {
      strategyId,
      recommended: false,
      titleEn: meta.titleEn,
      titleZh: meta.titleZh,
      titleZhTw: meta.titleZhTw,
      subtitleEn: meta.subtitleEn,
      subtitleZh: meta.subtitleZh,
      subtitleZhTw: meta.subtitleZhTw,
      expectedCostEx,
      p50CostEx: sim.p50CostEx,
      p90CostEx: sim.p90CostEx,
      expectedTotalActions: sim.avgActions,
      fracturedTargetIndex: meta.fracturedTargetIndex,
      fracturedBreakEvenEx: meta.fracturedBreakEvenEx,
      steps,
      shoppingList: sim.shoppingList,
      insights: [...(meta.extraInsights ?? []), ...bundle.globalInsights],
      policy,
    };
  };

  const routes: SolvedCraftRoute[] = [];

  // Route 1: Full-Arsenal Optimal MDP Route
  const optimalSolved = solveMdpForStrategy(bundle, goal, prices, ctx, {
    strategyId: 'optimal_mdp',
    allowHighEndOmens: true,
    fracturedTargetIdx: -1,
  });
  const optimalRoute = buildRouteFromSolved(
    'optimal_mdp',
    optimalSolved,
    getMaterialPriceEx('__white_base__', prices, ctx),
    '__white_base__',
    {
      titleEn: 'Global Optimal MDP Route (Full Omen Recovery)',
      titleZh: '全局数学最优路线（全预兆动态抢救）',
      titleZhTw: '全域數學最優路線（全預兆動態搶救）',
      subtitleEn: 'Bellman optimal policy balancing Essences, Tiered Orbs, Whittling, Light & Abyssal Reveals',
      subtitleZh: '贝尔曼方程精确求解：自动权衡高阶通货、精髓、消减/光明抢救与重置底材临界点',
      subtitleZhTw: '貝爾曼方程精確求解：自動權衡高階通貨、精髓、削切/光明搶救與重置基底臨界點',
    },
  );
  if (optimalRoute) routes.push(optimalRoute);

  // Route 2: Budget / Progressive No-Expensive-Omen Route
  // The budget policy has the same transition graph, excluding premium omen actions.
  const premium = new Set([
    'OmenofHomogenisingCoronation', 'OmenofHomogenisingExaltation',
    'OmenofCatalysingExaltation', 'OmenofSinistralCrystallisation', 'OmenofDextralCrystallisation',
    'OmenofLight', 'OmenofWhittling', 'OmenofSinistralErasure', 'OmenofDextralErasure',
    'OmenofSinistralAnnulment', 'OmenofDextralAnnulment', 'OmenofAbyssalEchoes',
    'OmenoftheLiege', 'OmenoftheSovereign', 'OmenoftheBlackblooded',
  ]);
  const budgetSolved = evaluatePolicy(
    optimalSolved.states, optimalSolved.stateByKey,
    optimalSolved.actionsByState.map((actions) => actions.filter(({ spec }) =>
      !spec.blockerGroup && !spec.omenIds.some((id) => premium.has(id)))),
    optimalSolved.states[optimalSolved.startIdx]!, optimalSolved.goalMask,
  );
  const budgetRoute = buildRouteFromSolved(
    'budget_progressive',
    budgetSolved,
    getMaterialPriceEx('__white_base__', prices, ctx),
    '__white_base__',
    {
      titleEn: 'Budget Progressive Route (Low Single-Step Cost)',
      titleZh: '平民渐进路线（免昂贵消减/结晶预兆）',
      titleZhTw: '平民漸進路線（免昂貴削切/結晶預兆）',
      subtitleEn: 'Uses Tiered Magic/Regal, Upgrade Essences, basic Desecration & Base Resets',
      subtitleZh: '仅用蜕变/增幅/蓝升黄精髓/基础亵渎与崇高石，适合前中期过渡或白底便宜时搏上限',
      subtitleZhTw: '僅用蛻變/增幅/藍升黃精髓/基礎褻瀆與崇高石，適合前中期過渡或白底便宜時搏上限',
    },
  );
  if (
    budgetRoute &&
    (!optimalRoute ||
      Math.abs(budgetRoute.expectedCostEx - optimalRoute.expectedCostEx) > 1 ||
      budgetRoute.steps.map((s) => s.titleEn).join('|') !==
        optimalRoute.steps.map((s) => s.titleEn).join('|'))
  ) {
    routes.push(budgetRoute);
  }

  let fracturedPolicy: ReturnType<typeof solveMdpForStrategy> | undefined;
  // Route 3: Pre-Fractured Base Route (locks the scarcest natural target affix)
  if (bundle.targets.length >= 2 && !bundle.targets.some((tm) => tm.upgradingForgemark)) {
    const hardest = fractureTarget(bundle, goal);
    if (hardest) {
      const fracSolved = fracturedPolicy = reuseFracturedPhase(optimalSolved, hardest.index) ?? solveMdpForStrategy(bundle, goal, prices, ctx, {
        strategyId: 'pre_fractured',
        allowHighEndOmens: true,
        fracturedTargetIdx: hardest.index,
      });
      const craftRemCost = fracSolved.V[fracSolved.startIdx]!;
      const whiteBestCost = optimalRoute?.expectedCostEx ?? budgetRoute?.expectedCostEx;
      const breakEven =
        whiteBestCost !== undefined && Number.isFinite(craftRemCost)
          ? Math.max(0, Math.round(whiteBestCost - craftRemCost))
          : undefined;

      const fracInsights: Array<{ en: string; zh: string; zhTw: string }> = [];
      if (breakEven !== undefined) {
        fracInsights.push({
          en: `Fractured Base Break-Even Price: Buying a base with fractured "${hardest.labelEn}" is cheaper than crafting from white whenever trade listings are below ${breakEven.toLocaleString()} Ex.`,
          zh: `分裂底材划算临界价：若市集带分裂锁「${hardest.labelZh}」的底材售价低于 ${breakEven.toLocaleString()} Ex，直接买分裂底材做比白底硬洗更省钱！`,
          zhTw: `分裂基底划算臨界價：若市集帶分裂鎖「${hardest.labelZhTw}」的基底售價低於 ${breakEven.toLocaleString()} Ex，直接買分裂基底做比白底硬洗更省錢！`,
        });
      }

      const fracBaseCost = getMaterialPriceEx('__fractured_base__', prices, ctx);
      const fracRoute = buildRouteFromSolved(
        'pre_fractured',
        fracSolved,
        fracBaseCost,
        '__fractured_base__',
        {
          titleEn: `Pre-Fractured Base Route (Lock "${hardest.labelEn}")`,
          titleZh: `市集单分裂底材路线（预锁最难词缀）`,
          titleZhTw: `市集單分裂基底路線（預鎖最難詞綴）`,
          subtitleEn: `Starts from a bought base with fractured ${hardest.labelEn} (${fracBaseCost} Ex)`,
          subtitleZh: `直接购入锁死「${hardest.labelZh}」的分裂底材（按 ${fracBaseCost} Ex 计价），大幅降低脸黑方差`,
          subtitleZhTw: `直接購入鎖死「${hardest.labelZhTw}」的分裂基底（按 ${fracBaseCost} Ex 計價），大幅降低臉黑變異`,
          fracturedTargetIndex: hardest.index,
          fracturedBreakEvenEx: breakEven,
          extraInsights: fracInsights,
        },
      );
      if (fracRoute) routes.push(fracRoute);
    }
  }

  let semiFinishedBreakEvenEx: number | undefined;
  const item = goal.startingItem;
  if (item?.baseName === goal.baseName && item.prefixes.length + item.suffixes.length &&
      !item.destroyed && !item.sanctified && !item.corrupted) {
    const live = matchWorkbench(item, bundle.targets, optimalRoute?.policy.blockerGroups);
    const primary = fractureTarget(bundle, goal);
    const lockedTarget = bundle.targets.find((tm) => tm.canRollNaturally && (live.locked & (1 << tm.index)));
    let solved = optimalSolved;
    let baseLock = 0;
    if (lockedTarget) {
      baseLock = 1 << lockedTarget.index;
      solved = primary === lockedTarget && fracturedPolicy ? fracturedPolicy : solveMdpForStrategy(bundle, goal, prices, ctx, {
        strategyId: 'pre_fractured', allowHighEndOmens: true, fracturedTargetIdx: lockedTarget.index,
      });
    }
    let start = solved.stateByKey.get(live.stateKey(solved.stateByKey, baseLock));
    let currentSolved = solved;
    if (start && bundle.breachPromotion && start.mask === solved.goalMask && !live.pendingUpgrade) {
      if (isBreachSkillPromotionComplete(item, bundle.breachPromotion, ctx)) {
        start = solved.stateByKey.get('PROMOTED_GOAL') ?? start;
      } else {
        const promo = bundle.breachPromotion;
        const matchedQ = getMatchingCatalystQuality(item, promo.skillTags, ctx);
        const targetQ = Math.max(34, getCatalystMaxQuality(item));
        const remUnits = Math.max(1, Math.ceil((targetQ - matchedQ) / 5));
        const origAct = solved.bestActionByIdx[start.idx];
        const origUnits = origAct?.spec.materialsPerAttempt[promo.catalystId] ?? 0;
        if (origAct && remUnits !== origUnits) {
          const remCost = remUnits * getMaterialPriceEx(promo.catalystId, prices, ctx);
          const patchedAct: MdpCandidateAction = {
            ...origAct,
            spec: {
              ...origAct.spec,
              attemptCostEx: remCost,
              materialsPerAttempt: { [promo.catalystId]: remUnits },
            },
          };
          const bestActionByIdx = [...solved.bestActionByIdx];
          bestActionByIdx[start.idx] = patchedAct;
          const V = Float64Array.from(solved.V);
          V[start.idx] = remCost;
          currentSolved = { ...solved, bestActionByIdx, V };
        }
      }
    }
    if (start && !start.complete && item.rarity === 'MAGIC') {
      const nonTargetGroups = new Set(
        live.allAffixes.filter((a) => !live.matchesAnyTarget(a)).map((a) => a.group),
      );
      const affectsMagicEssence = bundle.targets.some((tm) =>
        !(start!.mask & (1 << tm.index))
        && tm.upgradeEssences.some((opt) => opt.outcomeGroups.some((g) => nonTargetGroups.has(g))),
      );
      if (affectsMagicEssence) {
        const states = [...currentSolved.states];
        const stateByKey = new Map(currentSolved.stateByKey);
        const actionsByState = [...currentSolved.actionsByState];
        const bestActionByIdx = [...currentSolved.bestActionByIdx];
        const vArr = [...currentSolved.V];
        const lookupState = (k: string) => stateByKey.get(k);
        const buildConcreteMagicCandidates = (
          baseSt: AbstractMdpState,
          concreteItem: CraftingItemState,
          augNodeByBaseIdx?: ReadonlyMap<number, number>,
        ): MdpCandidateAction[] => {
          const out: MdpCandidateAction[] = [];
          for (const cand of currentSolved.actionsByState[baseSt.idx] ?? []) {
            if (cand.spec.action?.kind === 'essence') {
              const ess = ctx.essenceById.get(cand.spec.action.id);
              if (!ess) continue;
              if (!validateCraftAction(concreteItem, { kind: 'essence', id: ess.id }, [], ctx).valid) continue;
              const outcomes = resolveAllEssenceConcreteMods(ess, concreteItem, ctx);
              const raw: MdpTransition[] = [];
              let totalHitProb = 0;
              for (const outcome of outcomes) {
                const hitTm = bundle.targets.find((t) =>
                  (baseSt.mask & (1 << t.index)) === 0
                  && t.target.side === outcome.side
                  && t.target.group === outcome.mod.g
                  && t.upgradeEssences.some((opt) => opt.essence.id === ess.id && opt.modId === outcome.mod.id),
                );
                if (hitTm) {
                  const dst = lookupState(encodeStateKey('R', baseSt.mask | (1 << hitTm.index), baseSt.jp, baseSt.js, 0));
                  if (dst) {
                    raw.push({ toIdx: dst.idx, prob: outcome.probability });
                    totalHitProb += outcome.probability;
                  }
                } else {
                  const miss = lookupState(encodeStateKey(
                    'R', baseSt.mask, baseSt.jp + Number(outcome.side === 'P'), baseSt.js + Number(outcome.side === 'S'), 0,
                  ));
                  if (miss) raw.push({ toIdx: miss.idx, prob: outcome.probability });
                }
              }
              const transitions = mergeTransitions(raw);
              if (!transitions.length) continue;
              const pct = Math.round(totalHitProb * 100);
              const isDet = totalHitProb >= 0.999;
              out.push({
                ...cand,
                spec: {
                  ...cand.spec,
                  labelEn: isDet
                    ? `${ess.en} (Magic→Rare 100% lock)`
                    : `${ess.en} (Magic→Rare ${pct}% hit)`,
                  labelZh: isDet
                    ? `${ess.zh ?? ess.en}（蓝升黄 100% 必出）`
                    : `${ess.zh ?? ess.en}（蓝升黄约 ${pct}% 命中）`,
                  labelZhTw: isDet
                    ? `${ess.zhTw ?? (ess.zh ? toTraditionalZh(ess.zh) : ess.en)}（藍升黃 100% 必出）`
                    : `${ess.zhTw ?? (ess.zh ? toTraditionalZh(ess.zh) : ess.en)}（藍升黃約 ${pct}% 命中）`,
                },
                transitions,
              });
              continue;
            }
            if (augNodeByBaseIdx?.size && cand.spec.action?.kind === 'currency' && /Augmentation$/i.test(cand.spec.action.id)) {
              // Augmenting from a 1-mod Magic start preserves its existing non-target sibling/conflict affix
              // across BOTH missed Augmentations and Augmentations that hit another target on the open side.
              const remapped = mergeTransitions(cand.transitions.map((tr) => {
                const mapped = augNodeByBaseIdx.get(tr.toIdx);
                return mapped !== undefined ? { toIdx: mapped, prob: tr.prob } : tr;
              }));
              out.push({ ...cand, transitions: remapped });
              continue;
            }
            out.push(cand);
          }
          return out;
        };
        const evalBest = (cands: MdpCandidateAction[]) => {
          let best: MdpCandidateAction | null = null;
          let bestQ = Infinity;
          for (const cand of cands) {
            const q = cand.spec.attemptCostEx + cand.expectedExtraCostEx
              + cand.transitions.reduce((acc, tr) => acc + tr.prob * (vArr[tr.toIdx] ?? Infinity), 0);
            if (q < bestQ) {
              bestQ = q;
              best = cand;
            }
          }
          return { best, bestQ };
        };

        // Create concrete 2-mod companion nodes for EVERY Magic state reachable via 1 Augmentation
        // from `start` (both miss AND target-hit masks) so neither branch leaks into generic Magic odds.
        const augNodeByBaseIdx = new Map<number, number>();
        for (const cand of currentSolved.actionsByState[start.idx] ?? []) {
          if (cand.spec.action?.kind !== 'currency' || !/Augmentation$/i.test(cand.spec.action.id)) continue;
          for (const tr of cand.transitions) {
            if (augNodeByBaseIdx.has(tr.toIdx)) continue;
            const augBase = currentSolved.states[tr.toIdx];
            if (!augBase || augBase.rarity !== 'M' || augBase.complete) continue;
            const augIdx = states.length;
            const augState: AbstractMdpState = { ...augBase, idx: augIdx, key: `${augBase.key}:start_aug` };
            const augCands = buildConcreteMagicCandidates(augBase, item);
            const { best: augBest, bestQ: augQ } = evalBest(augCands);
            states.push(augState);
            stateByKey.set(augState.key, augState);
            actionsByState.push(augCands);
            bestActionByIdx.push(augBest);
            vArr.push(augQ);
            augNodeByBaseIdx.set(tr.toIdx, augIdx);
          }
        }

        const startNodeIdx = states.length;
        const concreteStart: AbstractMdpState = { ...start, idx: startNodeIdx, key: `${start.key}:start` };
        const startCands = buildConcreteMagicCandidates(start, item, augNodeByBaseIdx);
        const { best: startBest, bestQ: startQ } = evalBest(startCands);
        if (startBest && Number.isFinite(startQ)) {
          states.push(concreteStart);
          stateByKey.set(concreteStart.key, concreteStart);
          actionsByState.push(startCands);
          bestActionByIdx.push(startBest);
          vArr.push(startQ);
          start = concreteStart;
          currentSolved = {
            ...currentSolved,
            states,
            stateByKey,
            actionsByState,
            bestActionByIdx,
            V: Float64Array.from(vArr),
          };
        }
      }
    }
    if (start) {
      const current = buildRouteFromSolved('current_item_start', { ...currentSolved, startIdx: start.idx }, 0, '', {
        titleEn: 'Continue from the current item', titleZh: '从当前半成品继续制作', titleZhTw: '從目前半成品繼續製作',
        subtitleEn: 'Remaining cost excluding the purchase price',
        subtitleZh: '仅计算后续制作成本，不含底材买价', subtitleZhTw: '僅計算後續製作成本，不含基底買價',
        fracturedTargetIndex: lockedTarget?.index,
      });
      if (current) {
        routes.push(current);
        if (optimalRoute) semiFinishedBreakEvenEx = Math.max(0, optimalRoute.expectedCostEx - current.expectedCostEx);
      }
    }
  }

  const combined = recombinationStrategy(bundle, goal, ctx, prices);
  if (combined) {
    const comparison = buildRouteFromSolved('recombinator', combined, 0, '', {
      titleEn: 'Two-donor Recombinator', titleZh: '双底材重组', titleZhTw: '雙基底重組',
      subtitleEn: 'Craft each half separately. Estimated odds use the requested tiers. Failure consumes both items.',
      subtitleZh: '分别制作两组词缀，按目标阶级估算成功率。失败时两件物品均会被摧毁。',
      subtitleZhTw: '分別製作兩組詞綴，按目標階級估算成功率。失敗時兩件物品均會被摧毀。',
    });
    if (comparison) {
      const last = comparison.steps.at(-1)!;
      last.phaseEn = 'Recombination';
      last.phaseZh = '重组';
      last.phaseZhTw = '重組';
      last.rationaleEn = comparison.subtitleEn;
      last.rationaleZh = comparison.subtitleZh;
      last.rationaleZhTw = comparison.subtitleZhTw;
      routes.push(comparison);
    }
  }

  const market = goal.marketFinishedPriceEx ?? 0;
  const lightWipeWarning = (optimalRoute?.shoppingList.find((m) => m.materialId === 'OmenofLight')?.expectedCount ?? 0) > 3;
  let buyVsCraftAlert: CraftSolverReport['buyVsCraftAlert'];
  if (optimalRoute && (market > 0 || lightWipeWarning)) {
    const cost = optimalRoute.expectedCostEx;
    const shouldBuy = market > 0 && market < cost;
    const comparison = market > 0 ? ` (${market} Ex)` : '';
    buyVsCraftAlert = {
      shouldBuy, lightWipeWarning,
      en: `Crafting from white costs ${cost.toFixed(2)} Ex on average. ${shouldBuy ? 'Buying is cheaper' : 'Compare finished items'}${comparison}.` +
        (lightWipeWarning ? ' Expect more than 3 Omens of Light. Stop after 3 wipes and reassess.' : ''),
      zh: `白底制作期望花费 ${cost.toFixed(2)} Ex，${shouldBuy ? '直接购买更划算' : '可对比成品价格'}${comparison}。` +
        (lightWipeWarning ? '预计消耗超过 3 个光明之兆，建议清除 3 次后止损。' : ''),
      zhTw: `白底製作期望花費 ${cost.toFixed(2)} Ex，${shouldBuy ? '直接購買更划算' : '可比較成品價格'}${comparison}。` +
        (lightWipeWarning ? '預計消耗超過 3 個光明之兆，建議清除 3 次後停損。' : ''),
    };
  }

  // Sort ascending by expectedCostEx and mark the cheapest one as `recommended = true`
  routes.sort((a, b) => a.expectedCostEx - b.expectedCostEx);
  if (routes[0]) routes[0].recommended = true;

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    goal,
    feasible: routes.length > 0,
    semiFinishedBreakEvenEx,
    buyVsCraftAlert,
    ...(!routes.length
      ? {
          infeasibleReasonEn: 'No valid crafting route could reach all target modifiers simultaneously.',
          infeasibleReasonZh: '当前目标组合不存在合法可达的做装路径，请检查互斥标签或词缀容量。',
          infeasibleReasonZhTw: '目前目標組合不存在合法可達的做裝路徑，請檢查互斥標籤或詞綴容量。',
        }
      : {}),
    routes,
    computeTimeMs: Math.max(1, Math.round(t1 - t0)),
  };
}

/* ========================= Live Workbench Next-Step Advisor ========================= */

function doesAffixMatchTarget(
  aff: CraftedAffixInstance,
  target: CraftTargetAffix,
  tm?: AnalyzedTargetMeta,
): boolean {
  if (aff.side !== target.side || !(tm?.target.groups?.includes(aff.group) ?? (aff.group === target.group))) return false;
  if (aff.forgemark && aff.forgemark.kind !== 'upgrading_forgemark') return false;
  if (target.sourcePool === 'bloodforged' && !aff.isBloodforged && aff.pool !== 'bloodforged') return false;
  if (target.sourcePool === 'desecrated' && aff.pool !== 'desecrated') return false;
  if ((target.sourcePool === 'item' || target.sourcePool === 'jewel') && aff.pool === 'desecrated') return false;
  if (target.sourcePool === 'alloy') {
    if (aff.pool !== 'alloy') return false;
  } else if (aff.pool === 'alloy') {
    if (target.sourcePool || !tm || tm.canRollNaturally || tm.alloyOptions.length === 0) return false;
  }
  // Crafted flags also occur on special pools such as Alloy.
  const fromEssence = aff.pool !== 'alloy' && aff.pool !== 'desecrated' && aff.pool !== 'bloodforged' &&
    (aff.pool === 'essence' || aff.isEssence || aff.isCrafted);
  const essenceGoal = target.sourcePool === 'essence';
  if (essenceGoal && !fromEssence) return false;
  if (fromEssence) {
    if (!tm) return false;
    if (!essenceGoal) {
      const natural = tm.naturalTiers[0].find((tier) => tier.mod.id === aff.modId);
      if (natural) return natural.rank <= target.maxTierRank;
    }
    // An Essence-exclusive ID can be Essence T1 yet fall short of a natural T1 goal.
    const matchesMod = (opt: AnalyzedEssenceOption) => opt.satisfiesGoal && opt.modId === aff.modId;
    if (
      tm.upgradeEssences.some(matchesMod) ||
      ((!essenceGoal || !!aff.isCrafted) && tm.swapEssences.some(matchesMod))
    ) {
      return true;
    }
    if (!essenceGoal && (tm.upgradingMarkId || tm.target.groups)) {
      const groupTiers = tm.naturalTiers[0].filter((tier) => tier.mod.g === aff.group);
      if (groupTiers.length > 0) {
        return inferNaturalEquivalentRank(aff.enLines[0] ?? '', groupTiers, true) <= target.maxTierRank;
      }
    }
    return false;
  }
  return (aff.tierRank || 1) <= target.maxTierRank;
}

/** Use the same assignment and state key for a bought base and live advice. */
function matchWorkbench(state: CraftingItemState, meta: readonly AnalyzedTargetMeta[], blockers?: RoutePolicyHandle['blockerGroups']) {
  const allAffixes = [...state.prefixes, ...state.suffixes];
  const assigned = new Set<CraftedAffixInstance>();
  const assignedFamilies = new Set<string>();
  const matchesTarget = (aff: CraftedAffixInstance, idx: number) =>
    doesAffixMatchTarget(aff, meta[idx]!.target, meta[idx]);
  const matchedTargetIndices: number[] = [];
  const missingTargetIndices: number[] = [];
  let mask = 0;
  let locked = 0;
  let pendingUpgrade: { affix: CraftedAffixInstance; markId: string; bit: number } | undefined;
  for (const tm of meta) {
    const match = allAffixes.find((a) => !assigned.has(a) && (!tm.target.groups || !assignedFamilies.has(a.group)) &&
      matchesTarget(a, tm.index));
    if (!match) {
      if (tm.upgradingMarkId) {
        const affix = allAffixes.find((a) => !a.isFractured && !a.isCrafted && !assigned.has(a) &&
          a.side === tm.target.side && a.group === tm.target.group && a.tierRank === tm.target.maxTierRank + 1 &&
          (!a.forgemark || a.forgemark.markId === tm.upgradingMarkId));
        if (affix) {
          assigned.add(affix);
          pendingUpgrade = { affix, markId: tm.upgradingMarkId, bit: 1 << tm.index };
        }
      }
      missingTargetIndices.push(tm.index);
      continue;
    }
    assigned.add(match);
    assignedFamilies.add(match.group);
    matchedTargetIndices.push(tm.index);
    mask |= 1 << tm.index;
    if (match.isFractured) locked |= 1 << tm.index;
  }
  const matchesAnyTarget = (aff: CraftedAffixInstance) => assigned.has(aff);
  const jp = state.prefixes.length - state.prefixes.filter(matchesAnyTarget).length;
  const js = state.suffixes.length - state.suffixes.filter(matchesAnyTarget).length;
  const desAff = allAffixes.find((a) => a.isDesecrated);
  const desFlag = !desAff ? 0 : assigned.has(desAff) ? 2 : 1;
  const crafted = Math.min(getAffixCapacities(state).maxCrafted, allAffixes.filter((a) => a.isCrafted).length);
  const rarity = state.rarity === 'NORMAL' ? 'N' : state.rarity === 'MAGIC' ? 'M' : 'R';
  const stateKey = (keys: ReadonlyMap<string, unknown>, baseLock: number, p = jp, s = js, des: 0 | 1 | 2 = desFlag, discovering = false) => {
    const block = des === 1 && desAff && blockers?.[desAff.side] === desAff.group ? ':b' + desAff.side : '';
    const phase = block + (locked === baseLock ? '' : `:f${locked}`);
    const reserved = mask | (pendingUpgrade?.bit ?? 0);
    const key = encodeStateKey(rarity, reserved, p, s, des, crafted) + phase;
    return crafted && !discovering && !keys.has(key) ? encodeStateKey(rarity, reserved, p, s, des) + phase : key;
  };
  return { mask, locked, jp, js, desAff, allAffixes, matchedTargetIndices, missingTargetIndices,
    matchesAnyTarget, matchesTarget, stateKey, pendingUpgrade };
}

function effectiveWhittlingLevel(aff: CraftedAffixInstance): number {
  return aff.forgemark && aff.forgemark.kind !== 'upgrading_forgemark' ? 0 : aff.level;
}

/** Keep the live price, materials and localized labels in sync when changing omens. */
function withLiveOmens(
  spec: CraftSolverActionSpec, omenIds: string[], prices: CraftPriceTable, ctx: CraftDataContext,
): CraftSolverActionSpec {
  const materialsPerAttempt = { ...spec.materialsPerAttempt };
  let attemptCostEx = spec.attemptCostEx;
  for (const id of spec.omenIds) {
    delete materialsPerAttempt[id];
    attemptCostEx -= getMaterialPriceEx(id, prices, ctx);
  }
  for (const id of omenIds) {
    materialsPerAttempt[id] = 1;
    attemptCostEx += getMaterialPriceEx(id, prices, ctx);
  }
  const action = spec.action;
  const currency = action?.kind === 'currency' ? ctx.meta.currencies.find((c) => c.id === action.id) : undefined;
  const label = (locale: 'en' | 'zh' | 'zhTw', previous: string) => {
    const base = currency?.[locale] ?? previous.split(' → ').at(-1)!;
    const names = omenIds.map((id) => ctx.meta.omens.find((o) => o.id === id)?.[locale]).filter(Boolean);
    return names.length ? `${names.join(' + ')} → ${base}` : base;
  };
  return {
    ...spec, omenIds, materialsPerAttempt, attemptCostEx: Math.max(0, attemptCostEx),
    labelEn: label('en', spec.labelEn), labelZh: label('zh', spec.labelZh), labelZhTw: label('zhTw', spec.labelZhTw),
  };
}

/**
 * Evaluates the live `CraftingItemState` on the workbench against a `SolvedCraftRoute`
 * and returns the mathematically optimal next action (including automatic recovery when a roll misses!).
 */
export function adviseLiveNextStep(
  state: CraftingItemState,
  route: SolvedCraftRoute,
  _goal: CraftRouteGoal,
  _ctx: CraftDataContext,
): LiveNextStepAdvice {
  const targets = route.policy.targetMeta.map((tm) => tm.target);
  const { mask, jp, js, desAff, allAffixes, matchedTargetIndices, missingTargetIndices,
    matchesAnyTarget, matchesTarget, stateKey, pendingUpgrade } = matchWorkbench(state, route.policy.targetMeta, route.policy.blockerGroups);
  const goalMask = (1 << targets.length) - 1;
  const prices = route.policy.prices ?? DEFAULT_CRAFT_PRICES;
  if (mask === goalMask && !state.pendingDesecration && !state.destroyed) {
    const promo = route.policy.breachPromotion ??
      (_goal.promoteSkillPlusOneViaBreach ? resolveBreachSkillPromotion(_goal.baseName, _goal.itemLevel, _goal.targets, _ctx, prices) : null);
    if (_goal.promoteSkillPlusOneViaBreach || promo) {
      if (!promo) {
        return {
          goalCompleted: false, matchedTargetIndices, missingTargetIndices, recommendedSpec: null,
          expectedRemainingCostEx: 0, stepProgressProb: 0,
          headlineEn: 'Breach +4 promotion requires a +3 skill modifier with a matching Catalyst.',
          headlineZh: '裂隙进位 +4 需要含 +3 技能词缀且存在对应标签的催化剂。',
          headlineZhTw: '裂隙進位 +4 需要含 +3 技能詞綴且存在對應標籤的催化劑。',
          detailEn: 'A +2 skill roll or untagged skill modifier cannot promote to +4.',
          detailZh: '+2 技能或无匹配催化标签的技能词缀无法靠品质进位到 +4。',
          detailZhTw: '+2 技能或無對應催化標籤的技能詞綴無法靠品質進位到 +4。',
        };
      }
      if (!isBreachSkillPromotionComplete(state, promo, _ctx)) {
        const hasPlusThree = allAffixes.some(
          (a) => a.group === promo.skillTargetGroup && /\+3\s+to\s+Level\s+of/i.test(a.enLines.join(' ')),
        );
        const targetQ = getCatalystMaxQuality(state);
        const action = { kind: 'catalyst' as const, id: promo.catalystId, amount: targetQ };
        if (!hasPlusThree || targetQ < 34 || !validateCraftAction(state, action, [], _ctx).valid) {
          return {
            goalCompleted: false, matchedTargetIndices, missingTargetIndices, recommendedSpec: null,
            expectedRemainingCostEx: 0, stepProgressProb: 0,
            headlineEn: hasPlusThree
              ? 'Skill promotion requires at least 34% matching quality.'
              : 'Skill promotion requires an actual +3 skill roll (not +2).',
            headlineZh: hasPlusThree
              ? '技能升至 +4 需要至少 34% 对应标签品质。'
              : '技能进位 +4 需要实际骰出 +3 技能词缀（+2 无法进位）。',
            headlineZhTw: hasPlusThree
              ? '技能升至 +4 需要至少 34% 對應標籤品質。'
              : '技能進位 +4 需要實際骰出 +3 技能詞綴（+2 無法進位）。',
            detailEn: 'Check the +3 skill tier, Breach Essence quality cap and matching Catalyst.',
            detailZh: '请检查 +3 技能词缀、裂隙精髓品质上限与对应标签催化剂。',
            detailZhTw: '請檢查 +3 技能詞綴、裂隙精髓品質上限與對應標籤催化劑。',
          };
        }
        const matchedQ = getMatchingCatalystQuality(state, promo.skillTags, _ctx);
        const units = Math.max(1, Math.ceil((targetQ - matchedQ) / 5));
        const cost = units * getMaterialPriceEx(promo.catalystId, prices, _ctx);
        const labelEn = `Apply ${promo.catalystEn} to reach ${targetQ}% quality`;
        const labelZh = `使用${promo.catalystZh}将品质提升至 ${targetQ}%`;
        const labelZhTw = `使用${promo.catalystZhTw}將品質提升至 ${targetQ}%`;
        return {
          goalCompleted: false, matchedTargetIndices, missingTargetIndices, expectedRemainingCostEx: cost, stepProgressProb: 1,
          recommendedSpec: { kind: 'craft_action', action, omenIds: [], attemptCostEx: cost,
            materialsPerAttempt: { [promo.catalystId]: units }, labelEn, labelZh, labelZhTw },
          headlineEn: labelEn, headlineZh: labelZh, headlineZhTw: labelZhTw,
          detailEn: 'At 34% matching catalyst quality, +3 to skill level becomes +4.',
          detailZh: '对应标签品质达到 34% 时，技能等级由 +3 提升至 +4。',
          detailZhTw: '對應標籤品質達到 34% 時，技能等級由 +3 提升至 +4。',
        };
      }
    }
    return {
      goalCompleted: true,
      matchedTargetIndices,
      missingTargetIndices: [],
      expectedRemainingCostEx: 0,
      stepProgressProb: 1,
      recommendedSpec: null,
      headlineEn: '🎉 All target modifiers achieved! Ready to Divine or Equip.',
      headlineZh: '🎉 已达成全部目标词缀！可用神圣石微调数值或一键穿戴至当前配装。',
      headlineZhTw: '🎉 已達成全部目標詞綴！可用神聖石微調數值或一鍵穿戴至目前配裝。',
      detailEn: `${matchedTargetIndices.length}/${targets.length} target affixes matched.`,
      detailZh: `已命中 ${matchedTargetIndices.length}/${targets.length} 条目标词缀。`,
      detailZhTw: `已命中 ${matchedTargetIndices.length}/${targets.length} 條目標詞綴。`,
    };
  }

  if (state.destroyed || state.sanctified || (state.corrupted && !state.pendingDesecration)) {
    return {
      goalCompleted: false, matchedTargetIndices, missingTargetIndices,
      expectedRemainingCostEx: 0, stepProgressProb: 0, recommendedSpec: null,
      headlineEn: 'This item cannot be crafted further.', headlineZh: '此物品无法继续制作。', headlineZhTw: '此物品無法繼續製作。',
      detailEn: 'Use a new base to continue the route.', detailZh: '请使用新底材继续路线。', detailZhTw: '請使用新基底繼續路線。',
    };
  }

  if (route.strategyId === 'recombinator') {
    return {
      goalCompleted: false, matchedTargetIndices, missingTargetIndices, expectedRemainingCostEx: route.expectedCostEx,
      stepProgressProb: route.steps.at(-1)!.stepProgressProb, recommendedSpec: null,
      headlineEn: 'Save both donors in the Recombinator', headlineZh: '在重组器中保存两件底材', headlineZhTw: '在重組器中儲存兩件基底',
      detailEn: route.subtitleEn, detailZh: route.subtitleZh, detailZhTw: route.subtitleZhTw,
    };
  }
  const baseLock = route.policy.fracturedTargetIdx >= 0 ? 1 << route.policy.fracturedTargetIdx : 0;
  const itemMatchesStart = (a: CraftingItemState, b?: CraftingItemState): boolean => {
    if (!b || a.rarity !== b.rarity || a.baseName !== b.baseName || a.prefixes.length !== b.prefixes.length || a.suffixes.length !== b.suffixes.length) return false;
    const sig = (list: readonly CraftedAffixInstance[]) =>
      list.map((x) => `${x.side}:${x.group}:${x.modId}:${Number(!!x.isFractured)}:${Number(!!x.isCrafted)}:${Number(!!x.isDesecrated)}:${Number(!!x.isEssence)}`).sort().join('|');
    return sig(a.prefixes) === sig(b.prefixes) && sig(a.suffixes) === sig(b.suffixes);
  };
  const genericKey = stateKey(route.policy.stateValueByKey, baseLock);
  const preservesStartNonTargetAffixes = (a: CraftingItemState, b?: CraftingItemState): boolean => {
    if (!b || a.rarity !== 'MAGIC' || b.rarity !== 'MAGIC' || a.baseName !== b.baseName) return false;
    const startAffixes = [...b.prefixes, ...b.suffixes];
    if (!startAffixes.length) return false;
    const curGroups = new Set([...a.prefixes, ...a.suffixes].map((x) => `${x.side}:${x.group}:${x.modId}`));
    return startAffixes.every((x) => curGroups.has(`${x.side}:${x.group}:${x.modId}`));
  };
  let key = route.policy.startKey?.endsWith(':start') && itemMatchesStart(state, _goal.startingItem)
    ? route.policy.startKey
    : route.policy.stateActionByKey.has(`${genericKey}:start_aug`) && preservesStartNonTargetAffixes(state, _goal.startingItem)
      ? `${genericKey}:start_aug`
      : genericKey;
  const mark = allAffixes.find(a => a.isMarkOfAbyssalLord && !a.isFractured);
  if (mark) {
    const stripped = { ...state, prefixes: state.prefixes.filter(a => a !== mark), suffixes: state.suffixes.filter(a => a !== mark) };
    const cleanKey = matchWorkbench(stripped, route.policy.targetMeta).stateKey(route.policy.stateValueByKey, baseLock);
    const markedKey = cleanKey.replace(/(:f\d+)?$/, ':abyss' + mark.side + '$1');
    if (route.policy.stateActionByKey.has(markedKey)) key = markedKey;
  }

  // Handle pending Well of Souls Desecration Reveal / 3-Choice Picker immediately
  if (state.pendingDesecration) {
    if (!state.pendingDesecration.revealedChoices) {
      const echoesWanted = route.steps.some((s) =>
        s.actionSpec.omenIds.includes('OmenofAbyssalEchoes'),
      );
      return {
        goalCompleted: false,
        matchedTargetIndices,
        missingTargetIndices,
        expectedRemainingCostEx: 0,
        stepProgressProb: 1,
        recommendedSpec: {
          kind: 'craft_action',
          action: { kind: 'reveal' },
          omenIds: echoesWanted ? ['OmenofAbyssalEchoes'] : [],
          attemptCostEx: 0,
          materialsPerAttempt: {},
          labelEn: 'Reveal at Well of Souls',
          labelZh: '点击中间【灵魂之井揭露】打开三选一',
          labelZhTw: '點擊中間【靈魂之井揭露】打開三選一',
        },
        headlineEn: 'Next Step: Reveal the pending Abyssal modifier at the Well of Souls',
        headlineZh: '下一步：在装备卡点击【灵魂之井揭露】抽取三选一深渊词缀',
        headlineZhTw: '下一步：在裝備卡點擊【靈魂之井揭露】抽取三選一深淵詞綴',
        detailEn: 'Unrevealed Desecrated modifier is ready to reveal.',
        detailZh: '装备上已有待揭露的亵渎词缀，请先完成揭露。',
        detailZhTw: '裝備上已有待揭露的褻瀆詞綴，請先完成揭露。',
      };
    }

    const choices = state.pendingDesecration.revealedChoices;
    let hitIdx = -1;
    for (let cIdx = 0; cIdx < choices.length; cIdx++) {
      const ch = choices[cIdx]!;
      if (missingTargetIndices.some((mIdx) => matchesTarget(ch, mIdx))) {
        hitIdx = cIdx;
        break;
      }
    }
    const blocker = route.policy.stateActionByKey.get(key)?.blockerGroup;
    const pick = blocker && choices.findIndex((aff) => aff.group === blocker);
    if (hitIdx < 0 && typeof pick === 'number' && pick >= 0) hitIdx = pick;
    if (hitIdx >= 0) {
      return {
        goalCompleted: false,
        matchedTargetIndices,
        missingTargetIndices,
        expectedRemainingCostEx: 0,
        stepProgressProb: 1,
        recommendedRevealChoiceIndex: hitIdx,
        recommendedSpec: {
          kind: 'craft_action',
          action: { kind: 'pick_reveal', choiceIndex: hitIdx },
          omenIds: [],
          attemptCostEx: 0,
          materialsPerAttempt: {},
          labelEn: `Select Reveal Option #${hitIdx + 1}`,
          labelZh: `命中目标！选择灵魂之井第 ${hitIdx + 1} 项`,
          labelZhTw: `命中目標！選擇靈魂之井第 ${hitIdx + 1} 項`,
        },
        headlineEn: `🎯 Target hit! Pick Well of Souls Option #${hitIdx + 1}`,
        headlineZh: `🎯 三选一已命中目标词缀！请直接选择第 ${hitIdx + 1} 项`,
        headlineZhTw: `🎯 三選一已命中目標詞綴！請直接選擇第 ${hitIdx + 1} 項`,
        detailEn: choices[hitIdx]!.enLines.join(' / '),
        detailZh: choices[hitIdx]!.zhLines.join(' / '),
        detailZhTw: choices[hitIdx]!.zhTwLines.join(' / '),
      };
    }
    if (state.pendingDesecration.rerollsRemaining > 0) {
      return {
        goalCompleted: false,
        matchedTargetIndices,
        missingTargetIndices,
        expectedRemainingCostEx: 0,
        stepProgressProb: 0.5,
        recommendedSpec: {
          kind: 'craft_action',
          action: { kind: 'reroll_reveal' },
          omenIds: [],
          attemptCostEx: 0,
          materialsPerAttempt: {},
          labelEn: 'Use Abyssal Echoes Reroll',
          labelZh: '使用【回响重抽】刷新三选一',
          labelZhTw: '使用【迴響重抽】刷新三選一',
        },
        headlineEn: 'Missed on first 3 choices — click Reroll (Abyssal Echoes)',
        headlineZh: '首轮三选一未出目标 — 点击【回响重抽】再抽 3 项',
        headlineZhTw: '首輪三選一未出目標 — 點擊【迴響重抽】再抽 3 項',
        detailEn: 'You have 1 free Abyssal Echoes reroll remaining.',
        detailZh: '当前拥有深渊回响重抽次数，请优先重抽。',
        detailZhTw: '目前擁有深淵迴響重抽次數，請優先重抽。',
      };
    }
    const side = state.pendingDesecration.side;
    const postKey = stateKey(route.policy.stateValueByKey, baseLock, jp + Number(side === 'P'), js + Number(side === 'S'), 1);
    const followUp = route.policy.stateActionByKey.get(postKey);
    let labelEn = 'Pick any option to proceed to the next recovery step';
    let labelZh = '任选一项落地，随后按路线继续补救';
    let labelZhTw = '任選一項落地，隨後按路線繼續補救';
    if (followUp?.action?.kind === 'mark') {
      labelEn = 'Pick any option, then clear missed Desecration with a Forgemark';
      labelZh = '任选一项落地，随后用印记清除未命中的亵渎标记';
      labelZhTw = '任選一項落地，隨後用印記清除未命中的褻瀆標記';
    } else if (followUp?.kind === 'reset_base') {
      if ((followUp.materialsPerAttempt.OrbofAnnulment ?? 0) > 0) {
        labelEn = 'Pick any option, then remove non-fractured modifiers with Orb of Annulment';
        labelZh = '任选一项落地，随后用剥离石清空非分裂词缀';
        labelZhTw = '任選一項落地，隨後用剝離石清空非分裂詞綴';
      } else {
        labelEn = 'Pick any option, then restart as directed by the route';
        labelZh = '任选一项落地，随后按路线重新起手';
        labelZhTw = '任選一項落地，隨後按路線重新起手';
      }
    } else if (followUp?.omenIds.includes('OmenofLight')) {
      labelEn = 'Pick any option, then wipe with Omen of Light + Annul';
      labelZh = '任选一项落地，随后用【光明之兆+剥离】擦除重做';
      labelZhTw = '任選一項落地，隨後用【光明之兆+剝離】擦除重做';
    } else if (followUp) {
      labelEn = `Pick any option, then continue with ${followUp.labelEn}`;
      labelZh = `任选一项落地，随后执行【${followUp.labelZh}】`;
      labelZhTw = `任選一項落地，隨後執行【${followUp.labelZhTw}】`;
    }
    return {
      goalCompleted: false,
      matchedTargetIndices,
      missingTargetIndices,
      expectedRemainingCostEx: 0,
      stepProgressProb: 1,
      recommendedRevealChoiceIndex: 0,
      recommendedSpec: {
        kind: 'craft_action',
        action: { kind: 'pick_reveal', choiceIndex: 0 },
        omenIds: [],
        attemptCostEx: 0,
        materialsPerAttempt: {},
        labelEn, labelZh, labelZhTw,
      },
      headlineEn: `Reveal missed — ${labelEn}`,
      headlineZh: `三选一未命中 — ${labelZh}`,
      headlineZhTw: `三選一未命中 — ${labelZhTw}`,
      detailEn: 'MDP recovery policy will guide the next cleanup step.',
      detailZh: '落地后领航条会自动切换至最优清理或重置步骤。',
      detailZhTw: '落地後領航條會自動切換至最優清理或重置步驟。',
    };
  }

  if (!route.policy.stateValueByKey.has(key) && route.policy.fracturedTargetIdx < 0 && allAffixes.some((aff) => aff.isFractured) &&
      [...route.policy.stateActionByKey.values()].some((action) => action.markPlan) &&
      ![...route.policy.stateActionByKey.values()].some((action) => action.markPlan?.every((entry) =>
        allAffixes.some((aff) => aff.isFractured && matchesTarget(aff, entry.targetIndex))))) {
    return {
      goalCompleted: false, matchedTargetIndices, missingTargetIndices,
      expectedRemainingCostEx: route.expectedCostEx, stepProgressProb: 1,
      recommendedSpec: {
        kind: 'reset_base',
        omenIds: [],
        attemptCostEx: getMaterialPriceEx('__white_base__', prices, _ctx),
        materialsPerAttempt: { __white_base__: 1 },
        labelEn: 'Restart after a missed bench reveal', labelZh: '重铸台未全中，换新底材重来', labelZhTw: '重鑄台未全中，換新基底重來',
      },
      headlineEn: 'Restart the bounded mark route', headlineZh: '重启铭刻路线', headlineZhTw: '重啟銘刻路線',
      detailEn: 'This route discards partial fractures after a miss.', detailZh: '此路线在未全中时放弃部分分裂结果。', detailZhTw: '此路線在未全中時放棄部分分裂結果。',
    };
  }

  if (missingTargetIndices.length === 1) {
    const tm = route.policy.targetMeta[missingTargetIndices[0]!]!;
    const shortcut = tm.aldur;
    if (shortcut && allAffixes.some(a => shortcut.sourceIds.has(a.modId))) {
      const { rune } = shortcut;
      const socket = state.socketCount <= state.runes.length;
      const probe = { ...state, socketCount: state.socketCount + Number(socket) };
      const converted = convertElementalAffixesForAldurRune(probe, rune.en, _ctx, () => 0.5);
      const cost = getMaterialPriceEx(rune.id, prices, _ctx) + (socket ? getMaterialPriceEx('ArtificersOrb', prices, _ctx) : 0);
      const action: CraftActionPayload = socket ? { kind: 'currency', id: 'ArtificersOrb' } : { kind: 'socket_rune', runeName: rune.en };
      if (matchWorkbench(converted, route.policy.targetMeta).mask === goalMask &&
          cost <= (route.policy.stateValueByKey.get(key) ?? route.expectedCostEx) &&
          validateCraftAction(state, action, [], _ctx).valid &&
          validateCraftAction(probe, { kind: 'socket_rune', runeName: rune.en }, [], _ctx).valid) {
        const id = socket ? 'ArtificersOrb' : rune.id;
        const label = socket ? _ctx.meta.currencies.find(c => c.id === id)! : rune;
        return {
          goalCompleted: false, matchedTargetIndices, missingTargetIndices, expectedRemainingCostEx: cost, stepProgressProb: 1,
          recommendedSpec: { kind: 'craft_action', action, omenIds: [], attemptCostEx: getMaterialPriceEx(id, prices, _ctx),
            materialsPerAttempt: { [id]: 1 }, labelEn: label.en, labelZh: label.zh, labelZhTw: label.zhTw },
          headlineEn: label.en, headlineZh: label.zh, headlineZhTw: label.zhTw,
          detailEn: rune.en + ' converts this tier permanently.', detailZh: rune.zh + '可永久转换此阶词缀。',
          detailZhTw: rune.zhTw + '可永久轉換此階詞綴。',
        };
      }
    }
  }

  // Check if a single Resistance Flux can immediately complete a missing resistance target right now!
  const elemGroups = new Set(['FireResistance', 'ColdResistance', 'LightningResistance']);
  for (const mIdx of missingTargetIndices) {
    const tm = route.policy.targetMeta[mIdx];
    if (!tm?.fluxShortcut) continue;
    const convertible = allAffixes.filter(
      (a) =>
        !a.isFractured &&
        !a.forgemark &&
        elemGroups.has(a.group) &&
        a.group !== tm.target.group &&
        (a.tierRank ?? 1) <= tm.target.maxTierRank &&
        !targets.some((gt) => gt.groups?.includes(a.group) ?? (gt.group === a.group)),
    );
    const allConvertible = allAffixes.filter((a) => !a.isFractured && !a.forgemark && elemGroups.has(a.group));
    if (convertible.length >= 1 && convertible.length === allConvertible.length &&
        !allAffixes.some((a) => a.group === tm.target.group)) {
      const fl = tm.fluxShortcut;
      return {
        goalCompleted: false,
        matchedTargetIndices,
        missingTargetIndices,
        expectedRemainingCostEx: fl.costEx,
        stepProgressProb: 1,
        recommendedSpec: {
          kind: 'craft_action',
          action: { kind: 'flux', id: fl.fluxId },
          omenIds: [],
          attemptCostEx: fl.costEx,
          materialsPerAttempt: { [fl.fluxId]: 1 },
          labelEn: `${fl.fluxEn} (100% Tier-Preserving Resist Swap)`,
          labelZh: `${fl.fluxZh}（100% 保阶转出目标抗性！）`,
          labelZhTw: `${fl.fluxZhTw}（100% 保階轉出目標抗性！）`,
        },
        headlineEn: `✦ Flux Shortcut Ready: Apply ${fl.fluxEn} to convert resistance!`,
        headlineZh: `✦ 触发转抗捷径：使用【${fl.fluxZh}】直接保阶转出「${tm.labelZh}」！`,
        headlineZhTw: `✦ 觸發轉抗捷徑：使用【${fl.fluxZhTw}】直接保階轉出「${tm.labelZhTw}」！`,
        detailEn: `100% deterministic tier-preserving conversion (${fl.costEx} Ex).`,
        detailZh: `当前盘面已掷出同阶元素抗性，100% 保底转抗立省盲洗成本。`,
        detailZhTw: `目前盤面已擲出同階元素抗性，100% 保底轉抗立省盲洗成本。`,
      };
    }
  }

  let spec = route.policy.stateActionByKey.get(key) ?? null;
  let remCost = route.policy.stateValueByKey.get(key) ?? route.expectedCostEx;
  let progProb = route.policy.stateProgressProbByKey.get(key) ?? 0.25;

  // Adjust live Magic upgrade Essence hit odds (or switch to reset_base when illegal / 0%) if the concrete item
  // holds a non-target sibling/conflicting affix group such as natural Strength or natural Fire Resistance.
  if (state.rarity === 'MAGIC' && spec?.action?.kind === 'essence') {
    const ess = _ctx.essenceById.get(spec.action.id);
    if (ess && ess.tier !== 'perfect' && ess.tier !== 'corrupted') {
      const legal = validateCraftAction(state, spec.action, spec.omenIds, _ctx).valid;
      const outcomes = legal ? resolveAllEssenceConcreteMods(ess, state, _ctx) : [];
      let liveHitProb = 0;
      let missSide: 'P' | 'S' | undefined;
      for (const outcome of outcomes) {
        const hitsMissing = missingTargetIndices.some((mIdx) => {
          const tm = route.policy.targetMeta[mIdx]!;
          return tm.target.side === outcome.side
            && tm.target.group === outcome.mod.g
            && tm.upgradeEssences.some((opt) => opt.essence.id === ess.id && opt.modId === outcome.mod.id);
        });
        if (hitsMissing) liveHitProb += outcome.probability;
        else missSide ??= outcome.side;
      }
      if (!legal || liveHitProb <= 0) {
        const whiteBaseCost = getMaterialPriceEx('__white_base__', prices, _ctx);
        const normalVal = route.policy.stateValueByKey.get('N:0:0:0:0') ?? route.expectedCostEx;
        progProb = 0;
        remCost = whiteBaseCost + normalVal;
        spec = {
          kind: 'reset_base',
          omenIds: [],
          attemptCostEx: whiteBaseCost,
          materialsPerAttempt: { __white_base__: 1 },
          labelEn: 'Reset Base to Normal (existing affix blocks this Essence)',
          labelZh: '更换新白底重来（已有同类词缀导致该精髓不可用或 0% 命中）',
          labelZhTw: '更換新普通基底重來（已有同類詞綴導致該精髓不可用或 0% 命中）',
        };
      } else if (Math.abs(liveHitProb - progProb) > 1e-3) {
        const pct = Math.round(liveHitProb * 100);
        const isDet = liveHitProb >= 0.999;
        progProb = liveHitProb;
        spec = {
          ...spec,
          labelEn: isDet ? `${ess.en} (Magic→Rare 100% lock)` : `${ess.en} (Magic→Rare ${pct}% hit)`,
          labelZh: isDet
            ? `${ess.zh ?? ess.en}（蓝升黄 100% 必出）`
            : `${ess.zh ?? ess.en}（蓝升黄约 ${pct}% 命中）`,
          labelZhTw: isDet
            ? `${ess.zhTw ?? (ess.zh ? toTraditionalZh(ess.zh) : ess.en)}（藍升黃 100% 必出）`
            : `${ess.zhTw ?? (ess.zh ? toTraditionalZh(ess.zh) : ess.en)}（藍升黃約 ${pct}% 命中）`,
        };
        if (missSide && missingTargetIndices.length === 1) {
          const missKey = encodeStateKey('R', mask, jp + Number(missSide === 'P'), js + Number(missSide === 'S'), 0);
          const missVal = route.policy.stateValueByKey.get(missKey);
          if (missVal !== undefined) {
            remCost = spec.attemptCostEx + (1 - liveHitProb) * missVal;
          }
        }
      }
    }
  }

  const junkFracture = allAffixes.some((a) => a.isFractured && !matchesAnyTarget(a));
  const illegalFracture = spec?.action?.kind === 'currency' && spec.action.id === 'FracturingOrb' &&
    !validateCraftAction(state, spec.action, spec.omenIds, _ctx).valid;
  if (illegalFracture || (junkFracture && (spec?.markPlan || spec?.action?.kind === 'mark' || pendingUpgrade))) {
    const labelEn = 'Restart after a missed Fracture';
    const labelZh = '破溃歪中废词，换新底材重来';
    const labelZhTw = '破潰歪中廢詞，換新基底重來';
    return {
      goalCompleted: false, matchedTargetIndices, missingTargetIndices,
      expectedRemainingCostEx: route.expectedCostEx, stepProgressProb: 1,
      recommendedSpec: { kind: 'reset_base', omenIds: [], attemptCostEx: getMaterialPriceEx('__white_base__', prices, _ctx),
        materialsPerAttempt: { __white_base__: 1 }, labelEn, labelZh, labelZhTw },
      headlineEn: labelEn, headlineZh: labelZh, headlineZhTw: labelZhTw,
      detailEn: 'This item cannot take the planned fracture. Start again on a fresh base.',
      detailZh: '当前物品无法按路线分裂，请更换新底材。', detailZhTw: '目前物品無法按路線分裂，請更換新基底。',
    };
  }
  if (pendingUpgrade && spec?.action?.kind === 'reforge_marks' && !spec.markPlan) {
    const { affix, markId } = pendingUpgrade;
    if (affix.forgemark) {
      const bench = Math.max(0, prices.materials.ReforgingBench ?? 0);
      remCost = Math.max(0, remCost - getMaterialPriceEx(markId, prices, _ctx));
      spec = { ...spec, attemptCostEx: bench, materialsPerAttempt: bench ? { ReforgingBench: 1 } : {},
        labelEn: 'Reforge to upgrade one tier and fracture', labelZh: '重铸升一阶并分裂', labelZhTw: '重鑄升一階並分裂' };
    } else {
      spec = { ...spec, action: { kind: 'mark', id: markId, targetUid: affix.uid },
        materialsPerAttempt: { [markId]: 1 }, attemptCostEx: getMaterialPriceEx(markId, prices, _ctx) };
    }
    progProb = 1;
  }
  // Scouring back down to fractured modifiers on an existing item must execute real Annulments
  // instead of `reset_base` (which rebuilds a fresh base and would wipe Breach / multi-fractures).
  if (spec?.kind === 'reset_base' && (spec.materialsPerAttempt.OrbofAnnulment ?? 0) > 0) {
    const removableCount = allAffixes.filter((a) => !a.isFractured).length;
    const annul: CraftActionPayload = { kind: 'currency', id: 'OrbofAnnulment' };
    if (removableCount > 0 && validateCraftAction(state, annul, [], _ctx).valid) {
      spec = {
        kind: 'craft_action',
        action: annul,
        omenIds: [],
        attemptCostEx: getMaterialPriceEx('OrbofAnnulment', prices, _ctx),
        materialsPerAttempt: { OrbofAnnulment: 1 },
        labelEn:
          removableCount > 1
            ? `Orb of Annulment (remove ${removableCount} non-fractured modifiers)`
            : 'Orb of Annulment (remove non-fractured modifier)',
        labelZh:
          removableCount > 1
            ? `剥离石（逐条清空 ${removableCount} 条非分裂词缀，保留已分裂词缀）`
            : '剥离石（清空非分裂词缀，保留已分裂词缀）',
        labelZhTw:
          removableCount > 1
            ? `剝離石（逐條清空 ${removableCount} 條非分裂詞綴，保留已分裂詞綴）`
            : '剝離石（清空非分裂詞綴，保留已分裂詞綴）',
      };
      progProb = 1;
    } else {
      return {
        goalCompleted: false,
        matchedTargetIndices,
        missingTargetIndices,
        expectedRemainingCostEx: 0,
        stepProgressProb: 0,
        recommendedSpec: null,
        headlineEn: 'Cannot clean up this item — no removable modifiers remain',
        headlineZh: '当前装备无法继续剥离清理：没有可移除的非分裂词缀',
        headlineZhTw: '目前裝備無法繼續剝離清理：沒有可移除的非分裂詞綴',
        detailEn: 'Orb of Annulment cannot remove fractured modifiers. Use a new base to continue.',
        detailZh: '剥离石无法移除已分裂词缀，请更换新底材继续制作。',
        detailZhTw: '剝離石無法移除已分裂詞綴，請更換新基底繼續製作。',
      };
    }
  }
  // Safety guard on live `aff.level`: if `spec` recommends `OmenofWhittling`, verify that the actual lowest-level
  // removable affix on `state` is indeed a non-target junk affix!
  if (spec && spec.omenIds.includes('OmenofWhittling')) {
    const sideLock = spec.omenIds.includes('OmenofSinistralErasure')
      ? 'P'
      : spec.omenIds.includes('OmenofDextralErasure')
        ? 'S'
        : undefined;
    const pool = allAffixes.filter(
      (a) => !a.isFractured && (!sideLock || a.side === sideLock),
    );
    if (pool.length > 0) {
      const minLv = Math.min(...pool.map(effectiveWhittlingLevel));
      const lowestAreAllTargets = pool
        .filter((a) => effectiveWhittlingLevel(a) === minLv)
        .every((a) => matchesAnyTarget(a));
      if (lowestAreAllTargets) {
        // Strip Whittling so we never snipe our own low-lv target affix on this exact roll
        spec = withLiveOmens(spec, spec.omenIds.filter((id) => id !== 'OmenofWhittling'), prices, _ctx);
        remCost = Math.max(0, remCost - getMaterialPriceEx('OmenofWhittling', prices, _ctx));
      }
    }
  }

  // Live replacement probabilities must drop the removed affix's dynamic tags (P2-1).
  // Compressed junk counts cannot retain those tags, so recompute against concrete removable UIDs.
  if (spec?.action?.kind === 'currency') {
    const currencyId = spec.action.id;
    const currency = _ctx.meta.currencies.find((c) => c.id === currencyId);
    if (currency?.operation === 'chaos') {
      const omens = _ctx.meta.omens.filter((o) => spec!.omenIds.includes(o.id) && o.operation === 'chaos');
      const side = omens.find((o) => o.removeSide)?.removeSide;
      let victims = allAffixes.filter((aff) => !aff.isFractured && (!side || aff.side === side));
      if (omens.some((o) => o.removeLowestLevel) && victims.length) {
        const lowest = Math.min(...victims.map(effectiveWhittlingLevel));
        victims = victims.filter((aff) => effectiveWhittlingLevel(aff) === lowest);
      }
      progProb = 0;
      for (const victim of victims) {
        if (matchesAnyTarget(victim)) continue;
        const report = computePoolProbabilities(state, _ctx, { excludeUid: victim.uid, minLevel: currency.minLevel });
        for (const family of [...report.prefixGroups, ...report.suffixGroups]) {
          const target = missingTargetIndices.map((i) => targets[i]!).find((t) =>
            t.side === family.side && (t.groups?.includes(family.group) ?? (t.group === family.group)) &&
            (!t.sourcePool || t.sourcePool === report.pool));
          if (!target) continue;
          progProb += family.tiers.filter((tier) => tier.tierRank <= target.maxTierRank)
            .reduce((sum, tier) => sum + tier.probability, 0) / victims.length;
        }
      }
    }
  }

  if (spec?.action?.kind === 'mark' && spec.action.targetUid === '__desecrated__') {
    spec = desAff && !allAffixes.some((aff) => aff.isFractured)
      ? { ...spec, action: { ...spec.action, targetUid: desAff.uid } } : null;
  }

  if (spec?.markPlan) {
    const used = new Set<string>();
    const carriers = spec.markPlan.map((entry) => ({ entry, affix: undefined as CraftedAffixInstance | undefined }));
    // Reserve every existing match before spending any new marks.
    for (const reuse of [true, false]) {
      for (const slot of carriers) {
        if (slot.affix) continue;
        const { entry } = slot;
        slot.affix = allAffixes.find((aff) => aff.side === entry.side && !used.has(aff.uid) &&
          !aff.isFractured && !aff.isDesecrated && !aff.isBloodforged && aff.pool !== 'bloodforged' &&
          (reuse ? aff.forgemark?.markId === entry.markId : !aff.forgemark) &&
          !matchesAnyTarget(aff));
        if (slot.affix) used.add(slot.affix.uid);
      }
    }
    let nextMark: CraftActionPayload | undefined;
    let preview = { ...state, prefixes: state.prefixes.map((a) => ({ ...a })), suffixes: state.suffixes.map((a) => ({ ...a })) };
    for (const { affix, entry } of carriers) {
      if (!affix) { spec = null; break; }
      if (affix.forgemark) continue;
      const action = { kind: 'mark', id: entry.markId, targetUid: affix.uid } as const;
      // applyCraftAction validates each successive mark against the updated preview.
      const result = applyCraftAction(preview, action, [], _ctx, () => 0);
      if (!result.ok) { spec = null; break; }
      nextMark ??= action;
      preview = result.nextState;
    }
    if (spec) {
      // Validate the fixed successful assignment against concrete groups and tags before spending marks.
      for (const { affix, entry } of carriers) {
        const def = _ctx.meta.marks?.find((mark) => mark.id === entry.markId);
        if (!affix || !def) { spec = null; break; }
        const target = targets[entry.targetIndex]!;
        const report = computePoolProbabilities(preview, _ctx, {
          pool: def.kind === 'bloodmark' ? 'bloodforged' : undefined, excludeUid: affix.uid,
          allowedSides: [entry.side], minLevel: def.minLevel, bloodforgedFaction: def.bloodforgedFaction,
        });
        const tier = [...report.prefixGroups, ...report.suffixGroups].find((group) => (target.groups?.includes(group.group) ?? (group.group === target.group)))?.tiers
          .find((candidate) => candidate.tierRank <= target.maxTierRank);
        if (!tier) { spec = null; break; }
        const replacement = { ...affix, modId: tier.mod.id, group: tier.mod.g, pool: tier.mod.p,
          level: tier.mod.lv, tierRank: tier.tierRank, addsTags: tier.mod.at, forgemark: undefined, isFractured: true };
        const list = entry.side === 'P' ? preview.prefixes : preview.suffixes;
        list.splice(list.findIndex((aff) => aff.uid === affix.uid), 1, replacement);
      }
    }
    if (spec) {
      let paidMarkCost = 0;
      let reusedMarkCount = 0;
      const nextMaterials = { ...spec.materialsPerAttempt };
      for (const { affix, entry } of carriers) {
        if (!affix?.forgemark) continue;
        reusedMarkCount += 1;
        paidMarkCost += getMaterialPriceEx(entry.markId, prices, _ctx);
        const remainingCount = (nextMaterials[entry.markId] ?? 0) - 1;
        if (remainingCount > 0) nextMaterials[entry.markId] = remainingCount;
        else delete nextMaterials[entry.markId];
      }
      if (paidMarkCost > 0) {
        remCost = Math.max(0, remCost - paidMarkCost);
      }
      spec = {
        ...spec,
        action: nextMark ?? { kind: 'reforge_marks' },
        ...(reusedMarkCount > 0
          ? {
              attemptCostEx: Math.max(0, spec.attemptCostEx - paidMarkCost),
              materialsPerAttempt: nextMaterials,
            }
          : {}),
      };
    }
  }
  if (spec?.action && (spec.action.kind === 'mark' || spec.action.kind === 'reforge_marks') &&
      !validateCraftAction(state, spec.action, spec.omenIds, _ctx).valid) {
    spec = null;
  }

  if (spec?.action && (spec.action.kind === 'alloy' || spec.action.kind === 'essence') &&
      !validateCraftAction(state, spec.action, spec.omenIds, _ctx).valid) {
    const action = spec.action;
    const tm = route.policy.targetMeta.find((tm) => action.kind === 'alloy'
      ? tm.alloyOptions.some((opt) => opt.mod.id === action.modId)
      : tm.swapEssences.some((opt) => opt.essence.id === action.id));
    const conflict = allAffixes.find((a) => !a.isFractured && a.group === tm?.target.group);
    const left = ['OmenofSinistralCrystallisation'];
    const right = ['OmenofDextralCrystallisation'];
    const variants = conflict ? (conflict.side === 'P' ? [left, [], right] : [right, [], left]) : [[], left, right];
    const valid = variants.find((ids) => ids.every((id) => _ctx.meta.omens.some((o) => o.id === id)) &&
      validateCraftAction(state, action, ids, _ctx).valid);
    if (valid) {
      const revised = withLiveOmens(spec, valid, prices, _ctx);
      remCost = Math.max(0, remCost + revised.attemptCostEx - spec.attemptCostEx);
      spec = revised;
    } else {
      // Clean up only when every possible Annulment victim is expendable.
      spec = null;
      const annul = { kind: 'currency', id: 'OrbofAnnulment' } as const;
      const candidates = allAffixes.filter((a) => !a.isFractured);
      for (const side of [undefined, 'P', 'S'] as const) {
        const victims = candidates.filter((a) => !side || a.side === side);
        if (!victims.length || victims.some((a) => matchesAnyTarget(a))) continue;
        const omen = side && _ctx.meta.omens.find((o) => o.operation === 'annul' && o.removeSide === side);
        if (side && !omen) continue;
        const ids = omen ? [omen.id] : [];
        if (!validateCraftAction(state, annul, ids, _ctx).valid) continue;
        spec = withLiveOmens({
          kind: 'craft_action', action: annul, omenIds: [], materialsPerAttempt: { OrbofAnnulment: 1 },
          attemptCostEx: getMaterialPriceEx(annul.id, prices, _ctx),
          labelEn: 'Orb of Annulment', labelZh: '剥离石', labelZhTw: '剝離石',
        }, ids, prices, _ctx);
        remCost += spec.attemptCostEx;
        progProb = 0;
        break;
      }
    }
  }

  // If prerequisite Catalyst isn't applied yet on Ring/Amulet/Jewel, prompt applying the Catalyst first;
  // if already partially/fully applied, credit the already-paid catalyst preparation so remaining cost
  // and next-action materials match execution cleanly.
  if (spec?.catalystId) {
    const catDef = _ctx.meta.catalysts.find((c) => c.id === spec!.catalystId);
    const existingQ = state.catalystId === spec.catalystId ? state.catalystQuality : 0;
    const maxQ = getCatalystMaxQuality(state);
    const multiplier = 1 + maxQ / 10;
    const missingQ = Math.max(0, maxQ - existingQ);
    const neededUnits = missingQ > 0 ? Math.max(1, Math.ceil(missingQ / 5)) : 0;
    const prepStackCost = spec.catalystPrepCostEx ?? 0;
    const units = spec.materialsPerAttempt[spec.catalystId] ?? maxQ / 5;
    const unitCatCost = prepStackCost / units;
    const paidUnits = Math.max(0, units - neededUnits);
    const paidCost = paidUnits * unitCatCost;
    if (paidCost > 0) {
      remCost = Math.max(0, remCost - paidCost);
    }
    if (catDef && missingQ > 0) {
      const omenZhTw = _ctx.meta.omens.find((o) => o.id === 'OmenofCatalysingExaltation')?.zhTw ?? '催化喜悅之兆';
      return {
        goalCompleted: false,
        matchedTargetIndices,
        missingTargetIndices,
        expectedRemainingCostEx: remCost,
        stepProgressProb: 1,
        recommendedSpec: {
          kind: 'craft_action',
          action: { kind: 'catalyst', id: catDef.id, amount: missingQ },
          omenIds: [],
          attemptCostEx: neededUnits * unitCatCost,
          materialsPerAttempt: { [catDef.id]: neededUnits },
          labelEn: `Apply ${catDef.en} (×${neededUnits} → +${maxQ}% Quality) first`,
          labelZh: `先打满 +${maxQ}%【${catDef.zh}】（×${neededUnits}，为催化崇高 ${multiplier} 倍权重蓄力）`,
          labelZhTw: `先打滿 +${maxQ}%【${catDef.zhTw}】（×${neededUnits}，為${omenZhTw} ${multiplier} 倍權重蓄力）`,
        },
        headlineEn: `Prep Step: Apply ${catDef.en} (×${neededUnits} → +${maxQ}% Quality) before Exalting`,
        headlineZh: `前置准备：先打满 +${maxQ}%【${catDef.zh}】（×${neededUnits}），再触发催化崇高预兆`,
        headlineZhTw: `前置準備：先打滿 +${maxQ}%【${catDef.zhTw}】（×${neededUnits}），再觸發${omenZhTw}`,
        detailEn: `Catalysing Exaltation consumes +${maxQ}% Catalyst Quality for ${multiplier}× matching tag weight.`,
        detailZh: `满 ${maxQ}% 催化剂品质可令下一步崇高石的目标词缀权重提升至 ${multiplier} 倍。`,
        detailZhTw: `滿 ${maxQ}% 催化劑品質可令下一步崇高石的目標詞綴權重提升至 ${multiplier} 倍。`,
      };
    }
    if (missingQ === 0 && spec.materialsPerAttempt[spec.catalystId]) {
      const nextMaterials = { ...spec.materialsPerAttempt };
      delete nextMaterials[spec.catalystId];
      spec = {
        ...spec,
        attemptCostEx: Math.max(0, spec.attemptCostEx - prepStackCost),
        materialsPerAttempt: nextMaterials,
      };
    }
  }

  if (!spec) {
    const fracMeta =
      route.policy.fracturedTargetIdx >= 0
        ? route.policy.targetMeta[route.policy.fracturedTargetIdx]
        : undefined;
    const resetMatId = fracMeta ? '__fractured_base__' : '__white_base__';
    return {
      goalCompleted: false,
      matchedTargetIndices,
      missingTargetIndices,
      expectedRemainingCostEx: route.expectedCostEx,
      stepProgressProb: 1,
      recommendedSpec: {
        kind: 'reset_base',
        omenIds: [],
        attemptCostEx: getMaterialPriceEx(resetMatId, prices, _ctx),
        materialsPerAttempt: { [resetMatId]: 1 },
        labelEn: fracMeta
          ? `Use a base with fractured "${fracMeta.labelEn}" to start route`
          : 'Reset Base to Normal to start route',
        labelZh: fracMeta
          ? `换用带分裂锁「${fracMeta.labelZh}」的底材开始跟练`
          : '点击顶部【重置白装】从路线第 1 步开始跟练',
        labelZhTw: fracMeta
          ? `換用帶分裂鎖「${fracMeta.labelZhTw}」的基底開始跟練`
          : '點擊頂部【重置白裝】從路線第 1 步開始跟練',
      },
      headlineEn: fracMeta
        ? `Start from a base with fractured "${fracMeta.labelEn}" to follow this route`
        : 'Reset item to a clean Normal base to begin this route',
      headlineZh: fracMeta
        ? `当前底材缺少此路线要求的预分裂词缀「${fracMeta.labelZh}」，请换用对应分裂底材起手`
        : '当前盘面不在该路线状态图中，建议重置白装底材重新起手',
      headlineZhTw: fracMeta
        ? `目前基底缺少此路線要求的預分裂詞綴「${fracMeta.labelZhTw}」，請換用對應分裂基底起手`
        : '目前盤面不在該路線狀態圖中，建議重置普通基底重新起手',
      detailEn: `Matched ${matchedTargetIndices.length}/${targets.length} targets.`,
      detailZh: `当前已命中 ${matchedTargetIndices.length}/${targets.length} 条目标词缀。`,
      detailZhTw: `目前已命中 ${matchedTargetIndices.length}/${targets.length} 條目標詞綴。`,
    };
  }

  return {
    goalCompleted: false,
    matchedTargetIndices,
    missingTargetIndices,
    expectedRemainingCostEx: remCost,
    stepProgressProb: progProb,
    recommendedSpec: spec,
    headlineEn: `Recommended Next Move: ${spec.labelEn}`,
    headlineZh: `最优下一步：${spec.labelZh}`,
    headlineZhTw: `最優下一步：${spec.labelZhTw}`,
    detailEn: `Progress: ${matchedTargetIndices.length}/${targets.length} targets · Est. remaining cost: ${Math.round(remCost).toLocaleString()} Ex`,
    detailZh: `当前进度：${matchedTargetIndices.length}/${targets.length} 条目标词缀 · 预计剩余期望花费：${Math.round(remCost).toLocaleString()} Ex`,
    detailZhTw: `目前進度：${matchedTargetIndices.length}/${targets.length} 條目標詞綴 · 預計剩餘期望花費：${Math.round(remCost).toLocaleString()} Ex`,
  };
}

/** Expand actual policy edges, including resets and the permanent fracture phases. */
export function buildRouteDecisionTree(
  route: SolvedCraftRoute, goal: CraftRouteGoal, ctx: CraftDataContext, maxDepth = 5,
): CraftDecisionTreeNode {
  const policy = route.policy;
  const total = policy.targetMeta.length;
  const goalMask = (1 << total) - 1;
  const startKey = policy.startKey ?? (policy.fracturedTargetIdx < 0 ? 'N:0:0:0:0'
    : encodeStateKey('R', 1 << policy.fracturedTargetIdx, 0, 0, 0));
  const lightCost = getMaterialPriceEx('OmenofLight', policy.prices ?? DEFAULT_CRAFT_PRICES, ctx);
  const heavy = (route.shoppingList.find((m) => m.materialId === 'OmenofLight')?.expectedCount ?? 0) > 3;
  const stopLoss = (key: string) => {
    const remaining = policy.stateValueByKey.get(key) ?? 0;
    return policy.stateActionByKey.get(key)?.omenIds.includes('OmenofLight') &&
      (heavy || remaining >= 3 * lightCost || remaining > (goal.marketFinishedPriceEx || Infinity));
  };
  const nodes = new Map<string, CraftDecisionTreeNode>();
  const expand = (key: string, depth: number): CraftDecisionTreeNode => {
    const id = `${depth}:${key}`;
    const known = nodes.get(id);
    if (known) return known;
    const spec = policy.stateActionByKey.get(key);
    const mask = key === 'PROMOTED_GOAL' ? goalMask : Number(key.split(':')[1]);
    const isGoal = key === 'PROMOTED_GOAL' || (mask === goalMask && !spec);
    const pendingUpgrade = spec?.action?.kind === 'reforge_marks' && !spec.markPlan;
    const progress = `${popcount(mask) - Number(pendingUpgrade)}/${total}`;
    const remaining = policy.stateValueByKey.get(key) ?? 0;
    const node: CraftDecisionTreeNode = {
      id, stateKey: key, depth, isGoal,
      titleEn: isGoal ? 'All targets achieved' : `Step ${depth + 1} · ${progress} targets`,
      titleZh: isGoal ? '全部目标已达成' : `第 ${depth + 1} 步 · 已达成 ${progress}`,
      titleZhTw: isGoal ? '全部目標已達成' : `第 ${depth + 1} 步 · 已達成 ${progress}`,
      actionLabelEn: stripPoe2Markup(spec?.labelEn ?? 'Done'),
      actionLabelZh: stripPoe2Markup(spec?.labelZh ?? '完成'),
      actionLabelZhTw: stripPoe2Markup(spec?.labelZhTw ?? '完成'),
      actionKind: spec?.kind === 'craft_action' ? spec.action?.kind : spec?.kind,
      materialIds: Object.keys(spec?.materialsPerAttempt ?? {}),
      attemptCostEx: spec?.attemptCostEx ?? 0, expectedRemainingCostEx: remaining, branches: [],
    };
    nodes.set(id, node);
    if (stopLoss(key)) {
      node.stopLossWarningEn = 'Stop after 3 Omen of Light wipes and compare the price of a finished item.';
      node.stopLossWarningZh = '光明之兆清除 3 次后建议止损，先比较成品价格。';
      node.stopLossWarningZhTw = '光明之兆清除 3 次後建議停損，先比較成品價格。';
    }
    if (!spec || isGoal || depth >= maxDepth) return node;
    for (const edge of policy.transitionsByKey?.get(key) ?? []) {
      const nextMask = edge.key === 'PROMOTED_GOAL' ? goalMask : Number(edge.key.split(':')[1]);
      const hits = policy.targetMeta.filter((tm) => (nextMask & ~mask) & (1 << tm.index));
      const locked = spec.action?.kind === 'currency' && spec.action.id === 'FracturingOrb' && edge.key.includes(':f');
      const improved = (policy.stateProgressProbByKey.get(key) ?? 0) > 0 &&
        (policy.stateValueByKey.get(edge.key) ?? Infinity) < remaining;
      const outcome = stopLoss(edge.key) ? 'stop_loss' : edge.key === 'PROMOTED_GOAL' || (nextMask === goalMask && !policy.stateActionByKey.has(edge.key)) || locked ? 'hit'
        : spec.blockerGroup ? (hits.length || edge.key.includes(':b') ? 'partial' : 'miss')
        : hits.length || (improved && nextMask === mask && spec.kind !== 'reset_base') ? 'partial' : 'miss';
      const labels = outcome === 'stop_loss' ? ['Review stop-loss', '评估止损', '評估停損']
        : locked ? ['Fractured target', '目标已锁定', '目標已鎖定']
        : outcome === 'hit' ? ['Goal reached', '达成目标', '達成目標']
        : outcome === 'partial' ? ['Progress', '继续制作', '繼續製作']
        : ['Miss', '未命中', '未命中'];
      const label = (index: number, field: 'labelEn' | 'labelZh' | 'labelZhTw') =>
        stripPoe2Markup([labels[index], ...hits.map((t) => t[field])].join(' · '));
      node.branches.push({
        id: `${id}>${edge.key}`, outcome, probability: edge.prob,
        labelEn: label(0, 'labelEn'), labelZh: label(1, 'labelZh'), labelZhTw: label(2, 'labelZhTw'),
        nextNode: expand(edge.key, depth + 1),
      });
    }
    return node;
  };
  return expand(startKey, 0);
}

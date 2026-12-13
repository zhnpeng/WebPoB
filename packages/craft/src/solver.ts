import {
  evaluateModSpawnTag,
  type CompactEssenceEntry,
  type CompactItemModEntry,
  type ItemModPoolId,
} from '@webpob/data';
import { createBlankCraftingItem } from './itemBridge.js';
import { resolveEssenceConcreteMod } from './operations.js';
import {
  computePoolProbabilities,
  getAffixCapacities,
  resolveDesecrationTargetGroup,
  resolvePrimaryModPool,
} from './poolResolver.js';
import { stripPoe2Markup } from './rolls.js';
import {
  createSeededRng,
  type CraftActionPayload,
  type CraftDataContext,
  type CraftedAffixInstance,
  type CraftingItemState,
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
    FracturingOrb: 180,
    ArtificersOrb: 0.5,
    QualityCurrency: 0.5,

    // Omens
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

    // Catalyst stack (+20% quality) fallback
    'catalyst:default': 8,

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
  if (typeof direct === 'number' && Number.isFinite(direct)) return Math.max(0, direct);
  if (materialId === '__white_base__') return Math.max(0, prices.whiteBaseCost);
  if (materialId === '__fractured_base__') return Math.max(0, prices.fracturedBaseCost);
  if (ctx) {
    const ess = ctx.essenceById.get(materialId);
    if (ess) {
      return Math.max(0, prices.materials[`essence:${ess.tier}`] ?? 5);
    }
    if (ctx.meta.catalysts.some((c) => c.id === materialId)) {
      return Math.max(0, prices.materials['catalyst:default'] ?? 8);
    }
  }
  return 1;
}

export interface CraftTargetAffix {
  side: 'P' | 'S';
  group: string;
  /** Maximum acceptable tier rank on this base (1 = T1 only, 2 = T1..T2, 99 = Any tier). */
  maxTierRank: number;
  /** Origin pool hint when extracted from an item ('item' | 'desecrated' | 'essence'). */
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
  allowLegacyOmens?: boolean;
}

export interface AvailableGoalGroupOption {
  side: 'P' | 'S';
  group: string;
  origin: 'normal' | 'desecrated' | 'essence';
  totalTiers: number;
  bestModId: string;
  bestModLevel: number;
  bestWeight: number;
  sampleEn: string;
  sampleZh: string;
  sampleZhTw: string;
}

export interface CraftSolverActionSpec {
  kind: 'craft_action' | 'reset_base' | 'flux_convert';
  action?: CraftActionPayload;
  omenIds: string[];
  /** Optional prerequisite catalyst ID (+20% quality) before firing Catalysing Exaltation. */
  catalystId?: string;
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

export type RouteStrategyId = 'optimal_mdp' | 'budget_progressive' | 'pre_fractured';

/** Internal MDP policy lookup handle stored on a SolvedCraftRoute for live workbench guidance. */
export interface RoutePolicyHandle {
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
  /** Index into `goal.targets` if this route assumes a pre-fractured starting base. */
  fracturedTargetIndex?: number;
  /** Market price threshold (in Ex) below which buying the pre-fractured base beats crafting from white. */
  fracturedBreakEvenEx?: number;
  steps: SolvedRouteStep[];
  shoppingList: ShoppingListEntry[];
  insights: Array<{ en: string; zh: string; zhTw: string }>;
  policy: RoutePolicyHandle;
}

export interface CraftSolverReport {
  goal: CraftRouteGoal;
  feasible: boolean;
  infeasibleReasonEn?: string;
  infeasibleReasonZh?: string;
  infeasibleReasonZhTw?: string;
  routes: SolvedCraftRoute[];
  computeTimeMs: number;
}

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

function cleanModPreview(mod: CompactItemModEntry): { en: string; zh: string; zhTw: string } {
  const en = mod.s.join(' / ');
  const zh = (mod.sz && mod.sz.length > 0 ? mod.sz : mod.s).map(stripPoe2Markup).join(' / ');
  const zhTw = (mod.stw && mod.stw.length > 0 ? mod.stw : mod.sz ?? mod.s).map(stripPoe2Markup).join(' / ');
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
      sourcePool: aff.isDesecrated ? 'desecrated' : aff.isCrafted ? 'essence' : aff.pool,
      sampleEn: aff.enLines.join(' / '),
      sampleZh: aff.zhLines.join(' / '),
      sampleZhTw: aff.zhTwLines.join(' / '),
    });
  }
  return out.slice(0, 6);
}

/**
 * Lists all Prefix & Suffix modifier families obtainable on `(baseName, itemLevel)` across
 * the Normal pool, Abyssal Desecrated pool, and Perfect/Corrupted Essences.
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

  // Perfect & Corrupted Essences compatible with this item class
  for (const ess of ctx.essences) {
    if (ess.tier !== 'perfect' && ess.tier !== 'corrupted') continue;
    const resolved = resolveEssenceConcreteMod(ess, ref, ctx);
    if (!resolved) continue;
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

  // Abyssal Desecrated groups compatible with this item class
  if (resolveDesecrationTargetGroup(ref.itemClass)) {
    const desReport = computePoolProbabilities(ref, ctx, {
      pool: 'desecrated',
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

/* ========================= Pool & Synergy Pre-Analysis ========================= */

const CUTOFF_LEVELS = [0, 35, 40, 44, 50, 70] as const;
type CutoffLevel = (typeof CUTOFF_LEVELS)[number];

interface AnalyzedEssenceOption {
  essence: CompactEssenceEntry;
  side: 'P' | 'S';
  isUpgrade: boolean;
  grantedTierRank: number;
  satisfiesGoal: boolean;
  costEx: number;
  modPreviewEn: string;
  modPreviewZh: string;
  modPreviewZhTw: string;
}

interface AnalyzedDesecrateOption {
  boneId: string;
  boneEn: string;
  boneZh: string;
  boneZhTw: string;
  minLevel: number;
  bossOmenId?: string;
  sideOmenId?: string;
  useEchoes: boolean;
  hitProbByTarget: Map<number, number>;
  sideProbP: number;
  sideProbS: number;
  attemptCostEx: number;
  materials: Record<string, number>;
}

interface AnalyzedTargetMeta {
  index: number;
  target: CraftTargetAffix;
  labelEn: string;
  labelZh: string;
  labelZhTw: string;
  /** Accepted natural weight at each cutoff `minLevel`. */
  naturalAcceptWeight: Record<CutoffLevel, number>;
  /** Total family weight (all tiers >= minLevel) at each cutoff `minLevel`. */
  naturalFamilyWeight: Record<CutoffLevel, number>;
  /** Minimum `mod.lv` among acceptable natural tiers (used for Whittling safety). */
  minAcceptedLevel: number;
  /** Matching Catalyst ID (Rings/Amulets) if any tag boosts this target's natural weight. */
  bestCatalystId?: string;
  upgradeEssences: AnalyzedEssenceOption[];
  swapEssences: AnalyzedEssenceOption[];
  relaxedEssenceHint?: AnalyzedEssenceOption;
  canRollNaturally: boolean;
  canRollDesecrated: boolean;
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
  /** `lowWeightBelowLv[lv]` = sum of non-target mod weights with `mod.lv < lv` (`lv` in `0..105`). */
  lowWeightBelowLv: Float64Array;
  nonTargetMods: Array<{ lv: number; weight: number; tags: string[] }>;
}

interface GoalAnalysisBundle {
  refState: CraftingItemState;
  maxPrefixes: number;
  maxSuffixes: number;
  targets: AnalyzedTargetMeta[];
  sideStats: Record<'P' | 'S', Record<CutoffLevel, PrecomputedSideCutoffStats>>;
  desecrateOptions: AnalyzedDesecrateOption[];
  feasible: boolean;
  infeasibleReason?: { en: string; zh: string; zhTw: string };
  globalInsights: Array<{ en: string; zh: string; zhTw: string }>;
}

/**
 * Exact 3-choice weighted draw probability without replacement across distinct MotherAffixGroups:
 * Probability that target group `G` (group weight `Wg`, total pool weight `W`) is among the 3 revealed groups,
 * multiplied by `Whit / Wg` (conditional probability that the rolled tier inside `G` meets `maxTierRank`).
 */
function computeThreeChoiceRevealHitProb(
  wHit: number,
  wGroup: number,
  otherGroupWeights: readonly number[],
): number {
  if (wHit <= 0 || wGroup <= 0) return 0;
  const tierCond = Math.min(1, wHit / wGroup);
  const totalW = wGroup + otherGroupWeights.reduce((acc, v) => acc + v, 0);
  if (totalW <= 0) return 0;
  if (otherGroupWeights.length < 2) return tierCond;

  // Choice 1 hits G directly:
  let pGroup = wGroup / totalW;

  // Choice 1 hits A != G, Choice 2 hits G, or Choice 1 hits A, Choice 2 hits B, Choice 3 hits G:
  // Exact 2nd + 3rd draw summation (fast O(M^2) where M <= ~35 desecrated groups -> < 1,200 iterations):
  const m = otherGroupWeights.length;
  for (let i = 0; i < m; i++) {
    const wi = otherGroupWeights[i]!;
    const p1 = wi / totalW;
    const rem1 = totalW - wi;
    if (rem1 <= 0) continue;
    // Hit G on 2nd draw
    pGroup += p1 * (wGroup / rem1);
    // Miss G on 2nd draw (pick j != i), hit G on 3rd draw
    for (let j = 0; j < m; j++) {
      if (j === i) continue;
      const wj = otherGroupWeights[j]!;
      const rem2 = rem1 - wj;
      if (rem2 <= 0) continue;
      pGroup += p1 * (wj / rem1) * (wGroup / rem2);
    }
  }
  return Math.min(1, Math.max(0, pGroup * tierCond));
}

function extractFirstMaxNumber(line: string): number {
  const range = line.match(/\((\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)\)/);
  if (range) return Number(range[2]);
  const single = line.match(/[+-]?(\d+(?:\.\d+)?)/);
  return single ? Number(single[1]) : 0;
}

function analyzeGoalPool(
  goal: CraftRouteGoal,
  prices: CraftPriceTable,
  ctx: CraftDataContext,
): GoalAnalysisBundle {
  const refState = createBlankCraftingItem(goal.baseName, ctx, {
    itemLevel: goal.itemLevel,
    rarity: 'RARE',
  });
  const caps = getAffixCapacities(refState);
  const pTargets = goal.targets.filter((t) => t.side === 'P');
  const sTargets = goal.targets.filter((t) => t.side === 'S');

  if (goal.targets.length === 0) {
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
    mods: ctx.mods.filter((m) => m.p === primaryPool),
  };
  const reportsByCutoff = {} as Record<CutoffLevel, ReturnType<typeof computePoolProbabilities>>;
  for (const lv of CUTOFF_LEVELS) {
    reportsByCutoff[lv] = computePoolProbabilities(refState, primaryCtx, {
      pool: primaryPool,
      minLevel: lv,
      ignoreSlotCapacity: true,
    });
  }

  const targetGroupSetP = new Set(pTargets.map((t) => t.group));
  const targetGroupSetS = new Set(sTargets.map((t) => t.group));

  const sideStats: GoalAnalysisBundle['sideStats'] = {
    P: {} as Record<CutoffLevel, PrecomputedSideCutoffStats>,
    S: {} as Record<CutoffLevel, PrecomputedSideCutoffStats>,
  };

  for (const lv of CUTOFF_LEVELS) {
    const rep = reportsByCutoff[lv];
    for (const side of ['P', 'S'] as const) {
      const groups = side === 'P' ? rep.prefixGroups : rep.suffixGroups;
      const targetGroups = side === 'P' ? targetGroupSetP : targetGroupSetS;
      const nonTargetMods: Array<{ lv: number; weight: number; tags: string[] }> = [];
      let nonTargetTotalWeight = 0;
      const byExactLv = new Float64Array(106);
      for (const g of groups) {
        if (targetGroups.has(g.group)) continue;
        for (const tier of g.tiers) {
          const clampedLv = Math.max(0, Math.min(105, tier.mod.lv));
          nonTargetTotalWeight += tier.effectiveWeight;
          byExactLv[clampedLv] = (byExactLv[clampedLv] ?? 0) + tier.effectiveWeight;
          nonTargetMods.push({
            lv: tier.mod.lv,
            weight: tier.effectiveWeight,
            tags: tier.mod.tags ?? [],
          });
        }
      }
      const lowWeightBelowLv = new Float64Array(106);
      let running = 0;
      for (let l = 0; l < 106; l++) {
        lowWeightBelowLv[l] = running;
        running += byExactLv[l]!;
      }
      sideStats[side][lv] = {
        totalWeight: side === 'P' ? rep.prefixWeight : rep.suffixWeight,
        nonTargetTotalWeight,
        lowWeightBelowLv,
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
  const targetResistCount = goal.targets.filter((t) => resistGroups.has(t.group)).length;

  const globalInsights: Array<{ en: string; zh: string; zhTw: string }> = [];
  const analyzedTargets: AnalyzedTargetMeta[] = [];

  // Map normal tierRank by modId at cutoff 0
  const baseRankById = new Map<string, number>();
  for (const grp of [...reportsByCutoff[0].prefixGroups, ...reportsByCutoff[0].suffixGroups]) {
    for (const tier of grp.tiers) {
      baseRankById.set(tier.mod.id, tier.tierRank);
    }
  }

  const isJewellery = refState.itemClass === 'Ring' || refState.itemClass === 'Amulet';

  for (let idx = 0; idx < goal.targets.length; idx++) {
    const t = goal.targets[idx]!;
    const naturalAcceptWeight = {} as Record<CutoffLevel, number>;
    const naturalFamilyWeight = {} as Record<CutoffLevel, number>;
    let minAcceptedLevel = goal.itemLevel;
    let bestAcceptedNumeric = 0;
    const modTagCounts = new Map<string, number>();

    let sampleEn = t.sampleEn ?? t.group;
    let sampleZh = t.sampleZh ?? t.group;
    let sampleZhTw = t.sampleZhTw ?? t.group;

    for (const lv of CUTOFF_LEVELS) {
      const rep = reportsByCutoff[lv];
      const groups = t.side === 'P' ? rep.prefixGroups : rep.suffixGroups;
      const hitGrp = groups.find((g) => g.group === t.group);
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
        for (const tier of hitGrp.tiers) {
          if (tier.tierRank <= t.maxTierRank) {
            accW += tier.effectiveWeight;
            if (lv === 0) {
              minAcceptedLevel = Math.min(minAcceptedLevel, tier.mod.lv);
              if (bestAcceptedNumeric === 0) {
                bestAcceptedNumeric = extractFirstMaxNumber(tier.mod.s[0] ?? '');
              }
              for (const tg of tier.mod.tags ?? []) {
                modTagCounts.set(tg, (modTagCounts.get(tg) ?? 0) + 1);
              }
            }
          }
        }
      }
      naturalAcceptWeight[lv] = accW;
    }

    let bestCatalystId: string | undefined;
    if (isJewellery && modTagCounts.size > 0) {
      for (const cat of ctx.meta.catalysts) {
        if (cat.matchTags.some((mt) => modTagCounts.has(mt))) {
          bestCatalystId = cat.id;
          break;
        }
      }
    }

    // Essence analysis
    const upgradeEssences: AnalyzedEssenceOption[] = [];
    const swapEssences: AnalyzedEssenceOption[] = [];
    let relaxedEssenceHint: AnalyzedEssenceOption | undefined;

    for (const ess of ctx.essences) {
      const resolved = resolveEssenceConcreteMod(ess, refState, ctx);
      if (!resolved) continue;
      if (resolved.side !== t.side || resolved.mod.g !== t.group) continue;

      const isUpgrade = ess.tier !== 'perfect' && ess.tier !== 'corrupted';
      const mappedRank = baseRankById.get(resolved.mod.id);
      let grantedTierRank = mappedRank ?? 1;
      if (mappedRank === undefined && isUpgrade && bestAcceptedNumeric > 0) {
        const essVal = extractFirstMaxNumber(resolved.mod.s[0] ?? '');
        grantedTierRank = essVal >= bestAcceptedNumeric * 0.92 ? t.maxTierRank : t.maxTierRank + 2;
      }

      const satisfiesGoal = !isUpgrade || grantedTierRank <= t.maxTierRank;
      const lines = cleanModPreview(resolved.mod);
      const opt: AnalyzedEssenceOption = {
        essence: ess,
        side: resolved.side,
        isUpgrade,
        grantedTierRank,
        satisfiesGoal,
        costEx: getMaterialPriceEx(ess.id, prices, ctx),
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

    upgradeEssences.sort((a, b) => a.costEx - b.costEx);
    swapEssences.sort((a, b) => a.costEx - b.costEx);

    if (relaxedEssenceHint && upgradeEssences.length === 0) {
      const essZh = relaxedEssenceHint.essence.zh ?? relaxedEssenceHint.essence.en;
      const essTw = relaxedEssenceHint.essence.zhTw ?? essZh;
      globalInsights.push({
        en: `Tier Relaxation Tip: Relaxing "${sampleEn}" to T${relaxedEssenceHint.grantedTierRank} unlocks 100% deterministic Magic→Rare upgrade via ${relaxedEssenceHint.essence.en} (${relaxedEssenceHint.costEx} Ex).`,
        zh: `降阶省钱提示：若将「${sampleZh}」放宽至 T${relaxedEssenceHint.grantedTierRank}（${relaxedEssenceHint.modPreviewZh}），可在蓝升黄时用【${essZh}】（仅 ${relaxedEssenceHint.costEx} Ex）100% 必出！`,
        zhTw: `降階省錢提示：若將「${sampleZhTw}」放寬至 T${relaxedEssenceHint.grantedTierRank}（${relaxedEssenceHint.modPreviewZhTw}），可在藍升黃時用【${essTw}】（僅 ${relaxedEssenceHint.costEx} Ex）100% 必出！`,
      });
    }

    // Resistance Flux shortcut check (when this is the ONLY resistance target in `goal.targets`)
    let fluxShortcut: AnalyzedTargetMeta['fluxShortcut'];
    if (t.side === 'S' && targetResistCount === 1 && resistGroups.has(t.group)) {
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

    analyzedTargets.push({
      index: idx,
      target: t,
      labelEn: sampleEn,
      labelZh: sampleZh,
      labelZhTw: sampleZhTw,
      naturalAcceptWeight,
      naturalFamilyWeight,
      minAcceptedLevel,
      bestCatalystId,
      upgradeEssences,
      swapEssences,
      relaxedEssenceHint,
      canRollNaturally: naturalAcceptWeight[0] > 0,
      canRollDesecrated: false,
      fluxShortcut,
    });
  }

  // Analyze Abyssal Desecration options for this base (fast pre-check first)
  const desecrateOptions: AnalyzedDesecrateOption[] = [];
  const desGroup = resolveDesecrationTargetGroup(refState.itemClass);
  const desCtx: CraftDataContext = {
    ...ctx,
    mods: ctx.mods.filter((m) => m.p === 'desecrated'),
  };
  const baseDesecrateProbe = desGroup
    ? computePoolProbabilities(refState, desCtx, {
        pool: 'desecrated',
        minLevel: 0,
        ignoreSlotCapacity: true,
      })
    : null;
  const hasAnyDesecrateTarget = Boolean(
    baseDesecrateProbe &&
      analyzedTargets.some((tm) =>
        [...baseDesecrateProbe.prefixGroups, ...baseDesecrateProbe.suffixGroups].some(
          (g) => g.side === tm.target.side && g.group === tm.target.group,
        ),
      ),
  );
  if (desGroup && hasAnyDesecrateTarget) {
    const validBones = ctx.meta.bones.filter(
      (b) =>
        b.targetGroup === desGroup &&
        (!b.maxItemLevel || goal.itemLevel <= b.maxItemLevel),
    );
    const bossOmens: Array<{ id?: string; tag?: string }> = [{ id: undefined, tag: undefined }];
    const targetNeedsBossMod = analyzedTargets.some((tm) =>
      desCtx.mods.some(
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
        for (const sideOpt of sideOmens) {
          const rep = computePoolProbabilities(refState, desCtx, {
            pool: 'desecrated',
            minLevel: bone.minLevel,
            allowedSides: sideOpt.side ? [sideOpt.side] : ['P', 'S'],
            requiredDesecrationTag: boss.tag,
            ignoreSlotCapacity: true,
          });
          if (rep.totalWeight <= 0) continue;

          const allDesGroups = [...rep.prefixGroups, ...rep.suffixGroups];
          const hitProbSingle = new Map<number, number>();
          for (const tm of analyzedTargets) {
            const matchGrp = allDesGroups.find(
              (g) => g.side === tm.target.side && g.group === tm.target.group,
            );
            if (!matchGrp) continue;
            let wHit = 0;
            for (const tier of matchGrp.tiers) {
              if (tier.tierRank <= tm.target.maxTierRank) wHit += tier.effectiveWeight;
            }
            if (wHit <= 0) continue;
            tm.canRollDesecrated = true;
            if (!tm.target.sampleZh && tm.naturalAcceptWeight[0] === 0 && matchGrp.tiers[0]) {
              const lines = cleanModPreview(matchGrp.tiers[0].mod);
              tm.labelEn = lines.en;
              tm.labelZh = lines.zh;
              tm.labelZhTw = lines.zhTw;
            }
            const otherWeights = allDesGroups
              .filter((g) => !(g.side === matchGrp.side && g.group === matchGrp.group))
              .map((g) => g.totalWeight);
            const p3 = computeThreeChoiceRevealHitProb(wHit, matchGrp.totalWeight, otherWeights);
            if (p3 > 0) hitProbSingle.set(tm.index, p3);
          }

          if (hitProbSingle.size === 0) continue;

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
            const hitMap = new Map<number, number>();
            for (const [tIdx, p] of hitProbSingle.entries()) {
              hitMap.set(tIdx, useEchoes ? 1 - (1 - p) * (1 - p) : p);
            }
            desecrateOptions.push({
              boneId: bone.id,
              boneEn: bone.en,
              boneZh: bone.zh,
              boneZhTw: bone.zhTw,
              minLevel: bone.minLevel,
              bossOmenId: boss.id,
              sideOmenId: sideOpt.id,
              useEchoes,
              hitProbByTarget: hitMap,
              sideProbP: rep.prefixProbability,
              sideProbS: rep.suffixProbability,
              attemptCostEx: cost,
              materials: mats,
            });
          }
        }
      }
    }
  }

  // Feasibility check: every target must be obtainable via at least 1 mechanism,
  // and at most 1 target can be strictly Desecrated-only (max 1 Desecrated mod per item!).
  let desecratedOnlyCount = 0;
  for (const tm of analyzedTargets) {
    const hasEssence = tm.upgradeEssences.length > 0 || tm.swapEssences.length > 0;
    if (!tm.canRollNaturally && !hasEssence && !tm.canRollDesecrated) {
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
    if (!tm.canRollNaturally && !hasEssence && tm.canRollDesecrated) {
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

  // Dynamic `addsTags` mutual-exclusion check (e.g. Fire % + Lightning % spell prefixes on Wand/Focus)
  const baseTags = new Set<string>(baseTagList);
  baseTags.add('default');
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

  return {
    refState,
    maxPrefixes: caps.maxPrefixes,
    maxSuffixes: caps.maxSuffixes,
    targets: analyzedTargets,
    sideStats,
    desecrateOptions,
    feasible: true,
    globalInsights,
  };
}

/* ========================= Compressed-State Bellman MDP Engine ========================= */

interface AbstractMdpState {
  idx: number;
  key: string;
  rarity: 'N' | 'M' | 'R';
  mask: number;
  jp: number;
  js: number;
  des: 0 | 1 | 2; // 0 = none, 1 = junk desecrated mod present, 2 = target desecrated mod present
}

interface MdpTransition {
  toIdx: number;
  prob: number;
}

interface MdpCandidateAction {
  spec: CraftSolverActionSpec;
  /** Extra expected material cost embedded inside sub-transitions (e.g. Flux conversion on hit). */
  expectedExtraCostEx: number;
  transitions: MdpTransition[];
}

function encodeStateKey(
  rarity: 'N' | 'M' | 'R',
  mask: number,
  jp: number,
  js: number,
  des: 0 | 1 | 2,
): string {
  return `${rarity}:${mask}:${jp}:${js}:${des}`;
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
function computeSingleRollOutcomes(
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
  },
): {
  targetHits: Array<{ targetIdx: number; prob: number; viaFlux?: AnalyzedTargetMeta['fluxShortcut'] }>;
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

  const computeSideAvailWeight = (side: 'P' | 'S') => {
    const baseStats = bundle.sideStats[side][cutoff];
    let nonTargetW = 0;
    if (!catSet) {
      nonTargetW = baseStats.nonTargetTotalWeight;
    } else {
      for (const m of baseStats.nonTargetMods) {
        const mult = m.tags.some((t) => catSet.has(t)) ? catMult : 1;
        nonTargetW += m.weight * mult;
      }
    }
    // Rough finite-pool correction as junk fills slots (average junk group ~3500 weight)
    const junkCount = side === 'P' ? jp : js;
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
        catSet && tm.bestCatalystId && catMult > 1 ? catMult : 1;
      const hitW = tm.naturalAcceptWeight[cutoff] * boost;
      const famW = tm.naturalFamilyWeight[cutoff] * boost;
      const lowTierJunkW = Math.max(0, famW - hitW);
      availW += famW;

      let fluxExtraW = 0;
      if (opts?.allowFluxShortcut && tm.fluxShortcut && side === 'S') {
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

  const targetHits: Array<{ targetIdx: number; prob: number; viaFlux?: AnalyzedTargetMeta['fluxShortcut'] }> = [];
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
        ...(fluxProb > directProb * 0.5 && tw.fluxRef ? { viaFlux: tw.fluxRef } : {}),
      });
      sumTargetS += directProb + fluxProb;
    }
  }

  const junkPProb = Math.max(0, pData.availW / totalW - sumTargetP);
  const junkSProb = Math.max(0, sData.availW / totalW - sumTargetS);

  return { targetHits, junkPProb, junkSProb, valid: true };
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
  startIdx: number;
  goalMask: number;
  states: AbstractMdpState[];
  stateByKey: Map<string, AbstractMdpState>;
  bestActionByIdx: Array<MdpCandidateAction | null>;
  V: Float64Array;
} {
  const K = bundle.targets.length;
  const goalMask = (1 << K) - 1;
  const states: AbstractMdpState[] = [];
  const stateByKey = new Map<string, AbstractMdpState>();

  const addState = (rarity: 'N' | 'M' | 'R', mask: number, jp: number, js: number, des: 0 | 1 | 2) => {
    const key = encodeStateKey(rarity, mask, jp, js, des);
    let st = stateByKey.get(key);
    if (!st) {
      st = { idx: states.length, key, rarity, mask, jp, js, des };
      states.push(st);
      stateByKey.set(key, st);
    }
    return st;
  };

  // Enumerate all reachable compressed states
  if (cfg.fracturedTargetIdx < 0) {
    addState('N', 0, 0, 0, 0);
    for (let mask = 0; mask <= goalMask; mask++) {
      const hp = countSideTargetsInMask(mask, bundle.targets, 'P');
      const hs = countSideTargetsInMask(mask, bundle.targets, 'S');
      if (hp > 1 || hs > 1) continue;
      for (let jp = 0; jp <= 1 - hp; jp++) {
        for (let js = 0; js <= 1 - hs; js++) {
          if (hp + jp + hs + js === 0) continue;
          addState('M', mask, jp, js, 0);
        }
      }
    }
  }

  for (let mask = 0; mask <= goalMask; mask++) {
    if (cfg.fracturedTargetIdx >= 0 && (mask & (1 << cfg.fracturedTargetIdx)) === 0) {
      continue; // Pre-fractured target can NEVER be lost!
    }
    const hp = countSideTargetsInMask(mask, bundle.targets, 'P');
    const hs = countSideTargetsInMask(mask, bundle.targets, 'S');
    if (hp > bundle.maxPrefixes || hs > bundle.maxSuffixes) continue;
    for (let jp = 0; jp <= bundle.maxPrefixes - hp; jp++) {
      for (let js = 0; js <= bundle.maxSuffixes - hs; js++) {
        for (const des of [0, 1, 2] as const) {
          if (des === 1 && jp + js === 0) continue; // Junk desecrated mod occupies at least 1 junk slot
          addState('R', mask, jp, js, des);
        }
      }
    }
  }

  const startState =
    cfg.fracturedTargetIdx >= 0
      ? stateByKey.get(encodeStateKey('R', 1 << cfg.fracturedTargetIdx, 0, 0, 0))!
      : stateByKey.get(encodeStateKey('N', 0, 0, 0, 0))!;

  const resetBaseCost =
    cfg.fracturedTargetIdx >= 0
      ? getMaterialPriceEx('OrbofAnnulment', prices, ctx) * 2
      : Math.max(0.05, prices.whiteBaseCost);

  const actionsByState: MdpCandidateAction[][] = states.map(() => []);

  const curName = (id: string) => {
    const c = ctx.meta.currencies.find((x) => x.id === id);
    return {
      en: c?.en ?? id,
      zh: c?.zh ?? id,
      zhTw: c?.zhTw ?? id,
      minLv: (c?.minLevel ?? 0) as CutoffLevel,
    };
  };

  const omenName = (id: string) => {
    const o = ctx.meta.omens.find((x) => x.id === id);
    return { en: o?.en ?? id, zh: o?.zh ?? id, zhTw: o?.zhTw ?? id };
  };

  const makeRollTransitions = (
    nextRarity: 'M' | 'R',
    st: AbstractMdpState,
    outcomes: ReturnType<typeof computeSingleRollOutcomes>,
    desOverride?: 0 | 1 | 2,
  ): { transitions: MdpTransition[]; extraFluxCost: number } => {
    const raw: MdpTransition[] = [];
    let extraFluxCost = 0;
    const desVal = desOverride ?? st.des;
    for (const hit of outcomes.targetHits) {
      const nextSt = stateByKey.get(
        encodeStateKey(nextRarity, st.mask | (1 << hit.targetIdx), st.jp, st.js, desVal),
      );
      if (nextSt) {
        raw.push({ toIdx: nextSt.idx, prob: hit.prob });
        if (hit.viaFlux) extraFluxCost += hit.prob * hit.viaFlux.costEx;
      }
    }
    if (outcomes.junkPProb > 0) {
      const nextSt = stateByKey.get(encodeStateKey(nextRarity, st.mask, st.jp + 1, st.js, desVal));
      if (nextSt) raw.push({ toIdx: nextSt.idx, prob: outcomes.junkPProb });
    }
    if (outcomes.junkSProb > 0) {
      const nextSt = stateByKey.get(encodeStateKey(nextRarity, st.mask, st.jp, st.js + 1, desVal));
      if (nextSt) raw.push({ toIdx: nextSt.idx, prob: outcomes.junkSProb });
    }
    return { transitions: mergeTransitions(raw), extraFluxCost };
  };

  // Build candidate actions for every non-goal state
  for (const st of states) {
    if (st.mask === goalMask) continue;
    const candList = actionsByState[st.idx]!;

    // Always allow resetting to the starting state (except at startState itself)
    if (st.idx !== startState.idx) {
      candList.push({
        spec: {
          kind: 'reset_base',
          omenIds: [],
          attemptCostEx: resetBaseCost,
          materialsPerAttempt:
            cfg.fracturedTargetIdx >= 0
              ? { OrbofAnnulment: 2 }
              : { __white_base__: 1 },
          labelEn:
            cfg.fracturedTargetIdx >= 0
              ? 'Scour back down to Fractured mod via Annulment'
              : 'Restart on fresh White Base',
          labelZh:
            cfg.fracturedTargetIdx >= 0
              ? '剥离清空非分裂词缀重新起手'
              : '换新白装底材重新起手',
          labelZhTw:
            cfg.fracturedTargetIdx >= 0
              ? '剝離清空非分裂詞綴重新起手'
              : '換新白裝基底重新起手',
        },
        expectedExtraCostEx: 0,
        transitions: [{ toIdx: startState.idx, prob: 1 }],
      });
    }

    // 1. NORMAL state actions: Transmute (Normal / Greater / Perfect) or Alchemy
    if (st.rarity === 'N') {
      for (const orbId of [
        'OrbofTransmutation',
        'GreaterOrbofTransmutation',
        'PerfectOrbofTransmutation',
      ]) {
        const info = curName(orbId);
        const out = computeSingleRollOutcomes(bundle, 0, 0, 0, info.minLv, ['P', 'S'], {
          allowFluxShortcut: true,
        });
        if (!out.valid) continue;
        const { transitions, extraFluxCost } = makeRollTransitions('M', st, out, 0);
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
          const out = computeSingleRollOutcomes(bundle, st.mask, st.jp, st.js, info.minLv, openSides, {
            allowFluxShortcut: true,
          });
          if (!out.valid) continue;
          const { transitions, extraFluxCost } = makeRollTransitions('M', st, out, 0);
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
            transitions,
          });
        }
      }

      // Upgrade Essences (Lesser / Normal / Greater): 100% deterministic Magic -> Rare!
      for (const tm of bundle.targets) {
        if ((st.mask & (1 << tm.index)) !== 0) continue;
        const bestEss = tm.upgradeEssences[0];
        if (!bestEss) continue;
        const sideCount = tm.target.side === 'P' ? hp + st.jp : hs + st.js;
        const sideCap = tm.target.side === 'P' ? bundle.maxPrefixes : bundle.maxSuffixes;
        if (sideCount >= sideCap) continue;
        const nextSt = stateByKey.get(
          encodeStateKey('R', st.mask | (1 << tm.index), st.jp, st.js, 0),
        );
        if (!nextSt) continue;
        candList.push({
          spec: {
            kind: 'craft_action',
            action: { kind: 'essence', id: bestEss.essence.id },
            omenIds: [],
            attemptCostEx: bestEss.costEx,
            materialsPerAttempt: { [bestEss.essence.id]: 1 },
            labelEn: `${bestEss.essence.en} (Magic→Rare 100% lock)`,
            labelZh: `${bestEss.essence.zh ?? bestEss.essence.en}（蓝升黄 100% 必出）`,
            labelZhTw: `${bestEss.essence.zhTw ?? bestEss.essence.zh ?? bestEss.essence.en}（藍升黃 100% 必出）`,
          },
          expectedExtraCostEx: 0,
          transitions: [{ toIdx: nextSt.idx, prob: 1 }],
        });
      }

      // Regal Orbs (Normal / Greater / Perfect)
      for (const orbId of ['RegalOrb', 'GreaterRegalOrb', 'PerfectRegalOrb']) {
        const info = curName(orbId);
        const out = computeSingleRollOutcomes(bundle, st.mask, st.jp, st.js, info.minLv, ['P', 'S'], {
          allowFluxShortcut: true,
        });
        if (!out.valid) continue;
        const { transitions, extraFluxCost } = makeRollTransitions('R', st, out, 0);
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
          transitions,
        });
      }
      continue;
    }

    // 3. RARE state actions
    const hp = countSideTargetsInMask(st.mask, bundle.targets, 'P');
    const hs = countSideTargetsInMask(st.mask, bundle.targets, 'S');
    const openP = bundle.maxPrefixes - (hp + st.jp);
    const openS = bundle.maxSuffixes - (hs + st.js);

    // 3a. Exalted Orbs (+ Optional Sinistral / Dextral + Optional Catalysing on Rings/Amulets)
    if (openP + openS > 0) {
      const sideModes: Array<{ sides: ('P' | 'S')[]; omenId?: string }> = [
        { sides: ['P', 'S'] },
      ];
      if (openP > 0 && openS > 0) {
        sideModes.push({ sides: ['P'], omenId: 'OmenofSinistralExaltation' });
        sideModes.push({ sides: ['S'], omenId: 'OmenofDextralExaltation' });
      }

      // Detect if any missing target has a matching Catalyst on Ring/Amulet
      const activeCatalystIds = new Set<string>();
      for (const tm of bundle.targets) {
        if ((st.mask & (1 << tm.index)) === 0 && tm.bestCatalystId) {
          activeCatalystIds.add(tm.bestCatalystId);
        }
      }

      for (const orbId of ['ExaltedOrb', 'GreaterExaltedOrb', 'PerfectExaltedOrb']) {
        const info = curName(orbId);
        for (const sm of sideModes) {
          if (sm.omenId && !cfg.allowHighEndOmens && orbId === 'PerfectExaltedOrb') {
            // Budget route still allows directional Exalt with Greater Exalt, skips ultra-pricy stacks
          }
          const catVariants: Array<string | undefined> = [undefined];
          if (cfg.allowHighEndOmens && orbId === 'PerfectExaltedOrb') {
            for (const cid of activeCatalystIds) catVariants.push(cid);
          }

          for (const catId of catVariants) {
            const catDef = catId ? ctx.meta.catalysts.find((c) => c.id === catId) : undefined;
            const out = computeSingleRollOutcomes(bundle, st.mask, st.jp, st.js, info.minLv, sm.sides, {
              catalystMatchTags: catDef?.matchTags,
              catalystMultiplier: catDef ? 3.0 : 1,
              allowFluxShortcut: true,
            });
            if (!out.valid) continue;
            const { transitions, extraFluxCost } = makeRollTransitions('R', st, out);
            if (transitions.length === 0) continue;

            const omenIds: string[] = [];
            const mats: Record<string, number> = { [orbId]: 1 };
            let cost = getMaterialPriceEx(orbId, prices, ctx);
            if (sm.omenId) {
              omenIds.push(sm.omenId);
              mats[sm.omenId] = 1;
              cost += getMaterialPriceEx(sm.omenId, prices, ctx);
            }
            if (catDef) {
              omenIds.push('OmenofCatalysingExaltation');
              mats['OmenofCatalysingExaltation'] = 1;
              mats[catDef.id] = 1;
              cost +=
                getMaterialPriceEx('OmenofCatalysingExaltation', prices, ctx) +
                getMaterialPriceEx(catDef.id, prices, ctx);
            }

            const omenLabelsEn = omenIds.map((id) => omenName(id).en);
            const omenLabelsZh = omenIds.map((id) => omenName(id).zh);
            const omenLabelsTw = omenIds.map((id) => omenName(id).zhTw);

            candList.push({
              spec: {
                kind: 'craft_action',
                action: { kind: 'currency', id: orbId },
                omenIds,
                ...(catDef ? { catalystId: catDef.id } : {}),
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
              transitions,
            });
          }
        }
      }
    }

    // 3b. Perfect / Corrupted Swap Essences (+ Optional Sinistral / Dextral Crystallisation)
    const totalRemovableP =
      hp -
      (cfg.fracturedTargetIdx >= 0 && bundle.targets[cfg.fracturedTargetIdx]?.target.side === 'P' ? 1 : 0) +
      st.jp;
    const totalRemovableS =
      hs -
      (cfg.fracturedTargetIdx >= 0 && bundle.targets[cfg.fracturedTargetIdx]?.target.side === 'S' ? 1 : 0) +
      st.js;

    for (const tm of bundle.targets) {
      if ((st.mask & (1 << tm.index)) !== 0) continue;
      const swapEss = tm.swapEssences[0];
      if (!swapEss) continue;

      const crystModes: Array<{ side?: 'P' | 'S'; omenId?: string }> = [{ side: undefined }];
      if (cfg.allowHighEndOmens) {
        if (totalRemovableP > 0) crystModes.push({ side: 'P', omenId: 'OmenofSinistralCrystallisation' });
        if (totalRemovableS > 0) crystModes.push({ side: 'S', omenId: 'OmenofDextralCrystallisation' });
      }

      for (const cm of crystModes) {
        // Must have room on `tm.target.side` AFTER removing 1 affix from `cm.side` (or either side)
        const raw: MdpTransition[] = [];
        const remP = cm.side === 'S' ? 0 : totalRemovableP;
        const remS = cm.side === 'P' ? 0 : totalRemovableS;
        const totalRem = remP + remS;
        if (totalRem <= 0) continue;

        const nonFracTargetsP = bundle.targets.filter(
          (x) =>
            x.target.side === 'P' &&
            (st.mask & (1 << x.index)) !== 0 &&
            x.index !== cfg.fracturedTargetIdx,
        );
        const nonFracTargetsS = bundle.targets.filter(
          (x) =>
            x.target.side === 'S' &&
            (st.mask & (1 << x.index)) !== 0 &&
            x.index !== cfg.fracturedTargetIdx,
        );

        // Removing junk P
        if (cm.side !== 'S' && st.jp > 0) {
          const pAfter = hp + (st.jp - 1);
          if (tm.target.side !== 'P' || pAfter < bundle.maxPrefixes) {
            if (tm.target.side === 'P' || hs + st.js < bundle.maxSuffixes) {
              const nextSt = stateByKey.get(
                encodeStateKey('R', st.mask | (1 << tm.index), st.jp - 1, st.js, st.des === 1 ? 0 : st.des),
              );
              if (nextSt) raw.push({ toIdx: nextSt.idx, prob: st.jp / totalRem });
            }
          }
        }
        // Removing junk S
        if (cm.side !== 'P' && st.js > 0) {
          const sAfter = hs + (st.js - 1);
          if (tm.target.side !== 'S' || sAfter < bundle.maxSuffixes) {
            if (tm.target.side === 'S' || hp + st.jp < bundle.maxPrefixes) {
              const nextSt = stateByKey.get(
                encodeStateKey('R', st.mask | (1 << tm.index), st.jp, st.js - 1, st.des === 1 ? 0 : st.des),
              );
              if (nextSt) raw.push({ toIdx: nextSt.idx, prob: st.js / totalRem });
            }
          }
        }
        // Accidentally removing a non-fractured hit target P
        if (cm.side !== 'S') {
          for (const lost of nonFracTargetsP) {
            const nextMask = (st.mask & ~(1 << lost.index)) | (1 << tm.index);
            const nextSt = stateByKey.get(encodeStateKey('R', nextMask, st.jp, st.js, st.des));
            if (nextSt) raw.push({ toIdx: nextSt.idx, prob: 1 / totalRem });
          }
        }
        // Accidentally removing a non-fractured hit target S
        if (cm.side !== 'P') {
          for (const lost of nonFracTargetsS) {
            const nextMask = (st.mask & ~(1 << lost.index)) | (1 << tm.index);
            const nextSt = stateByKey.get(encodeStateKey('R', nextMask, st.jp, st.js, st.des));
            if (nextSt) raw.push({ toIdx: nextSt.idx, prob: 1 / totalRem });
          }
        }

        const transitions = mergeTransitions(raw);
        if (transitions.length === 0) continue;

        const omenIds = cm.omenId ? [cm.omenId] : [];
        const mats: Record<string, number> = { [swapEss.essence.id]: 1 };
        let cost = swapEss.costEx;
        if (cm.omenId) {
          mats[cm.omenId] = 1;
          cost += getMaterialPriceEx(cm.omenId, prices, ctx);
        }
        const essZh = swapEss.essence.zh ?? swapEss.essence.en;
        const essTw = swapEss.essence.zhTw ?? essZh;
        candList.push({
          spec: {
            kind: 'craft_action',
            action: { kind: 'essence', id: swapEss.essence.id },
            omenIds,
            attemptCostEx: cost,
            materialsPerAttempt: mats,
            labelEn: cm.omenId
              ? `${omenName(cm.omenId).en} → ${swapEss.essence.en}`
              : swapEss.essence.en,
            labelZh: cm.omenId ? `${omenName(cm.omenId).zh} → ${essZh}` : essZh,
            labelZhTw: cm.omenId ? `${omenName(cm.omenId).zhTw} → ${essTw}` : essTw,
          },
          expectedExtraCostEx: 0,
          transitions,
        });
      }
    }

    // 3c. Abyssal Desecration + Well of Souls 3-Choice Reveal (when `st.des === 0` and open slot exists)
    if (st.des === 0 && openP + openS > 0) {
      for (const desOpt of bundle.desecrateOptions) {
        if (!cfg.allowHighEndOmens && (desOpt.bossOmenId || desOpt.useEchoes)) continue;
        if (desOpt.sideOmenId === 'OmenofSinistralNecromancy' && openP <= 0) continue;
        if (desOpt.sideOmenId === 'OmenofDextralNecromancy' && openS <= 0) continue;

        let anyMissingHit = false;
        const raw: MdpTransition[] = [];
        let totalHitProb = 0;

        for (const [tIdx, pHit] of desOpt.hitProbByTarget.entries()) {
          if ((st.mask & (1 << tIdx)) !== 0) continue;
          const tSide = bundle.targets[tIdx]!.target.side;
          if (tSide === 'P' && openP <= 0) continue;
          if (tSide === 'S' && openS <= 0) continue;
          anyMissingHit = true;
          const nextSt = stateByKey.get(encodeStateKey('R', st.mask | (1 << tIdx), st.jp, st.js, 2));
          if (nextSt) {
            raw.push({ toIdx: nextSt.idx, prob: pHit });
            totalHitProb += pHit;
          }
        }

        if (!anyMissingHit || totalHitProb <= 0) continue;
        const missProb = Math.max(0, 1 - Math.min(0.999, totalHitProb));
        if (missProb > 0) {
          const pWeight = openP > 0 ? desOpt.sideProbP : 0;
          const sWeight = openS > 0 ? desOpt.sideProbS : 0;
          const wSum = pWeight + sWeight || 1;
          if (openP > 0 && pWeight > 0) {
            const missP = stateByKey.get(encodeStateKey('R', st.mask, st.jp + 1, st.js, 1));
            if (missP) raw.push({ toIdx: missP.idx, prob: missProb * (pWeight / wSum) });
          }
          if (openS > 0 && sWeight > 0) {
            const missS = stateByKey.get(encodeStateKey('R', st.mask, st.jp, st.js + 1, 1));
            if (missS) raw.push({ toIdx: missS.idx, prob: missProb * (sWeight / wSum) });
          }
        }

        const transitions = mergeTransitions(raw);
        if (transitions.length === 0) continue;

        const omenIds = [
          ...(desOpt.sideOmenId ? [desOpt.sideOmenId] : []),
          ...(desOpt.bossOmenId ? [desOpt.bossOmenId] : []),
          ...(desOpt.useEchoes ? ['OmenofAbyssalEchoes'] : []),
        ];
        const oZh = omenIds.map((id) => omenName(id).zh);
        const oEn = omenIds.map((id) => omenName(id).en);
        const oTw = omenIds.map((id) => omenName(id).zhTw);

        candList.push({
          spec: {
            kind: 'craft_action',
            action: { kind: 'bone', id: desOpt.boneId },
            omenIds,
            attemptCostEx: desOpt.attemptCostEx,
            materialsPerAttempt: desOpt.materials,
            labelEn:
              oEn.length > 0
                ? `${oEn.join(' + ')} → ${desOpt.boneEn} + Reveal`
                : `${desOpt.boneEn} + Well of Souls Reveal`,
            labelZh:
              oZh.length > 0
                ? `${oZh.join(' + ')} → ${desOpt.boneZh} + 灵魂之井揭露`
                : `${desOpt.boneZh} + 灵魂之井揭露`,
            labelZhTw:
              oTw.length > 0
                ? `${oTw.join(' + ')} → ${desOpt.boneZhTw} + 靈魂之井揭露`
                : `${desOpt.boneZhTw} + 靈魂之井揭露`,
          },
          expectedExtraCostEx: 0,
          transitions,
        });
      }
    }

    // 3d. Omen of Light + Orb of Annulment: 100% deterministic wipe of a missed Desecrated mod (`st.des === 1`)!
    if (cfg.allowHighEndOmens && st.des === 1 && st.jp + st.js > 0) {
      const raw: MdpTransition[] = [];
      const jTotal = st.jp + st.js;
      if (st.jp > 0) {
        const nextP = stateByKey.get(encodeStateKey('R', st.mask, st.jp - 1, st.js, 0));
        if (nextP) raw.push({ toIdx: nextP.idx, prob: st.jp / jTotal });
      }
      if (st.js > 0) {
        const nextS = stateByKey.get(encodeStateKey('R', st.mask, st.jp, st.js - 1, 0));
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
          const nextSt = stateByKey.get(
            encodeStateKey('R', st.mask, st.jp - 1, st.js, st.des === 1 && st.js === 0 ? 0 : st.des),
          );
          if (nextSt) raw.push({ toIdx: nextSt.idx, prob: st.jp / totalRem });
        }
        if (am.side !== 'P' && st.js > 0) {
          const nextSt = stateByKey.get(
            encodeStateKey('R', st.mask, st.jp, st.js - 1, st.des === 1 && st.jp === 0 ? 0 : st.des),
          );
          if (nextSt) raw.push({ toIdx: nextSt.idx, prob: st.js / totalRem });
        }
        for (const tm of bundle.targets) {
          if ((st.mask & (1 << tm.index)) === 0 || tm.index === cfg.fracturedTargetIdx) continue;
          if (am.side && tm.target.side !== am.side) continue;
          const nextSt = stateByKey.get(
            encodeStateKey('R', st.mask & ~(1 << tm.index), st.jp, st.js, st.des),
          );
          if (nextSt) raw.push({ toIdx: nextSt.idx, prob: 1 / totalRem });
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
        for (const cm of chaosModes) {
          // Skip pairing 140 Ex Whittling with 2 Ex normal Chaos when Greater Chaos is strictly better
          if (orbId === 'ChaosOrb' && (cm.whittling || cm.sideOmenId)) continue;
          const checkSides: Array<'P' | 'S'> = cm.side ? [cm.side] : ['P', 'S'];
          const nonFracHitOnChecked = bundle.targets.filter(
            (x) =>
              checkSides.includes(x.target.side) &&
              (st.mask & (1 << x.index)) !== 0 &&
              x.index !== cfg.fracturedTargetIdx,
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
              const minHitLv = Math.max(
                0,
                Math.min(105, Math.min(...nonFracHitOnChecked.map((x) => x.minAcceptedLevel))),
              );
              // O(1) lookup of fraction of non-target pool with `lv < minHitLv`
              let lowW = 0;
              let totW = 0;
              for (const sd of checkSides) {
                const st0 = bundle.sideStats[sd][0];
                totW += st0.nonTargetTotalWeight;
                lowW += st0.lowWeightBelowLv[minHitLv]!;
              }
              const qLow = totW > 0 ? lowW / totW : 0.5;
              pRemoveJunk = Math.max(
                junkChecked / (junkChecked + nonFracHitOnChecked.length),
                1 - Math.pow(1 - qLow, junkChecked),
              );
            }
          }

          const raw: MdpTransition[] = [];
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
              const { transitions: subTrans } = makeRollTransitions(
                'R',
                { ...st, jp: midJp, js: midJs, des: midDes },
                rollOut,
                midDes,
              );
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
              const { transitions: subTrans } = makeRollTransitions(
                'R',
                { ...st, mask: midMask },
                rollOut,
              );
              for (const sub of subTrans) {
                raw.push({ toIdx: sub.toIdx, prob: perHit * sub.prob });
              }
            }
          }

          const transitions = mergeTransitions(raw);
          if (transitions.length === 0) continue;

          const omenIds = [
            ...(cm.sideOmenId ? [cm.sideOmenId] : []),
            ...(cm.whittling ? ['OmenofWhittling'] : []),
          ];
          const mats: Record<string, number> = { [orbId]: 1 };
          let cost = getMaterialPriceEx(orbId, prices, ctx);
          for (const oid of omenIds) {
            mats[oid] = 1;
            cost += getMaterialPriceEx(oid, prices, ctx);
          }
          const oEn = omenIds.map((id) => omenName(id).en).join(' + ');
          const oZh = omenIds.map((id) => omenName(id).zh).join(' + ');
          const oTw = omenIds.map((id) => omenName(id).zhTw).join(' + ');
          candList.push({
            spec: {
              kind: 'craft_action',
              action: { kind: 'currency', id: orbId },
              omenIds,
              attemptCostEx: cost,
              materialsPerAttempt: mats,
              labelEn: omenIds.length > 0 ? `${oEn} → ${info.en}` : info.en,
              labelZh: omenIds.length > 0 ? `${oZh} → ${info.zh}` : info.zh,
              labelZhTw: omenIds.length > 0 ? `${oTw} → ${info.zhTw}` : info.zhTw,
            },
            expectedExtraCostEx: 0,
            transitions,
          });
        }
      }
    }
  }

  // Exact Renewal-Accelerated Howard Policy Iteration:
  // Cutting transitions into `startState.idx` expresses every state as `V[i] = C[i] + R[i] * V[startIdx]`,
  // eliminating slow `reset_base` cycles completely and solving `V[startIdx] = c0 / (1 - r0)` in closed form!
  const N = states.length;
  const V = new Float64Array(N);
  const C = new Float64Array(N);
  const R = new Float64Array(N);
  const bestActionByIdx: Array<MdpCandidateAction | null> = new Array(N).fill(null);
  const INF = 1e13;

  // Initial admissible policy bootstrap: progress cleanly when 0 junk, reset when bricked
  for (let i = N - 1; i >= 0; i--) {
    const st = states[i]!;
    if (st.mask === goalMask) {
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

  for (let outer = 0; outer < 14; outer++) {
    // 1. Policy Evaluation via Renewal Decomposition `V[i] = C[i] + R[i] * V[startIdx]`
    // Initialize `C` from above (pessimistic) so high-self-loop recovery cycles never look artificially cheap!
    for (let i = 0; i < N; i++) {
      if (i === startState.idx || states[i]!.mask === goalMask) {
        C[i] = 0;
        R[i] = i === startState.idx ? 1 : 0;
      } else {
        C[i] = outer === 0 ? 1e6 : Math.min(1e7, C[i]!);
      }
    }

    for (let evalIter = 0; evalIter < 260; evalIter++) {
      let maxDiff = 0;
      for (let i = N - 1; i >= 0; i--) {
        if (i === startState.idx || states[i]!.mask === goalMask) continue;
        const act = bestActionByIdx[i];
        if (!act) continue;
        let cRhs = act.spec.attemptCostEx + act.expectedExtraCostEx;
        let rRhs = 0;
        let selfP = 0;
        for (const tr of act.transitions) {
          if (tr.toIdx === i) {
            selfP += tr.prob;
          } else if (tr.toIdx === startState.idx) {
            rRhs += tr.prob;
          } else {
            cRhs += tr.prob * C[tr.toIdx]!;
            rRhs += tr.prob * R[tr.toIdx]!;
          }
        }
        if (selfP < 0.999999) {
          const denom = 1 - selfP;
          const nextC = cRhs / denom;
          const nextR = Math.min(1, rRhs / denom);
          const diff = Math.abs(nextC - C[i]!) + Math.abs(nextR - R[i]!) * 1000;
          if (diff > maxDiff) maxDiff = diff;
          C[i] = nextC;
          R[i] = nextR;
        } else {
          C[i] = INF;
          R[i] = 0;
        }
      }
      if (maxDiff < 1e-5) break;
    }

    // Closed-form solution at `startState.idx`
    const startAct = bestActionByIdx[startState.idx];
    let V0 = INF;
    if (startAct) {
      let c0 = startAct.spec.attemptCostEx + startAct.expectedExtraCostEx;
      let r0 = 0;
      for (const tr of startAct.transitions) {
        if (tr.toIdx === startState.idx) {
          r0 += tr.prob;
        } else {
          c0 += tr.prob * C[tr.toIdx]!;
          r0 += tr.prob * R[tr.toIdx]!;
        }
      }
      if (r0 < 0.99999999) {
        V0 = c0 / (1 - r0);
      }
    }
    V[startState.idx] = V0;
    for (let i = 0; i < N; i++) {
      if (i === startState.idx) continue;
      if (states[i]!.mask === goalMask) {
        V[i] = 0;
      } else {
        V[i] = Math.min(INF, C[i]! + R[i]! * V0);
      }
    }

    // 2. Policy Improvement across all states
    let policyChanged = false;
    for (let i = N - 1; i >= 0; i--) {
      const st = states[i]!;
      if (st.mask === goalMask) continue;
      const cands = actionsByState[i]!;
      let bestVal = V[i]!;
      let bestAct: MdpCandidateAction | null = bestActionByIdx[i] ?? null;
      for (const act of cands) {
        let rhs = act.spec.attemptCostEx + act.expectedExtraCostEx;
        let selfP = 0;
        for (const tr of act.transitions) {
          if (tr.toIdx === i) selfP += tr.prob;
          else rhs += tr.prob * V[tr.toIdx]!;
        }
        const q = selfP < 0.999999 ? rhs / (1 - selfP) : INF;
        if (q + 1e-5 < bestVal) {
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
    if (!policyChanged && outer >= 1) break;
  }

  return {
    startIdx: startState.idx,
    goalMask,
    states,
    stateByKey,
    bestActionByIdx,
    V,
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
  const { startIdx, goalMask, states, bestActionByIdx, V } = solved;
  const steps: SolvedRouteStep[] = [];
  const progressProbByKey = new Map<string, number>();

  // Precompute progress probability for every state (transitions that improve `V[to] < V[cur]` or increase hit count)
  for (let i = 0; i < states.length; i++) {
    const st = states[i]!;
    const act = bestActionByIdx[i];
    if (!act || st.mask === goalMask) continue;
    const curHits = popcount(st.mask);
    let progP = 0;
    for (const tr of act.transitions) {
      const dst = states[tr.toIdx]!;
      if (popcount(dst.mask) > curHits || V[tr.toIdx]! < V[i]! - 1e-3) {
        progP += tr.prob;
      }
    }
    progressProbByKey.set(st.key, Math.min(1, Math.max(0.0001, progP)));
  }

  let curIdx = startIdx;
  const visited = new Set<number>();

  while (curIdx >= 0 && !visited.has(curIdx) && steps.length < 12) {
    visited.add(curIdx);
    const st = states[curIdx]!;
    if (st.mask === goalMask) break;
    const act = bestActionByIdx[curIdx];
    if (!act) break;

    const curHits = popcount(st.mask);
    const hasTargetAdvance = act.transitions.some(
      (tr) => popcount(states[tr.toIdx]!.mask) > curHits,
    );

    let bestNextIdx = -1;
    let bestNextProb = -1;
    let progProb = 0;
    let worstFailIdx = -1;
    let worstFailProb = -1;

    for (const tr of act.transitions) {
      const dst = states[tr.toIdx]!;
      const dstHits = popcount(dst.mask);
      const improves = hasTargetAdvance
        ? dstHits > curHits
        : V[tr.toIdx]! < V[curIdx]! - 1e-3 && dst.idx !== startIdx;
      if (improves) {
        progProb += tr.prob;
        if (tr.prob > bestNextProb) {
          bestNextProb = tr.prob;
          bestNextIdx = tr.toIdx;
        }
      } else if (tr.prob > worstFailProb) {
        worstFailProb = tr.prob;
        worstFailIdx = tr.toIdx;
      }
    }

    if (bestNextIdx < 0) break;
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

    const clampedProg = Math.min(1, Math.max(0.0005, progProb));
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

function simulatePolicyDistribution(
  solved: ReturnType<typeof solveMdpForStrategy>,
  initialBaseCostEx: number,
  initialMatId: string,
  prices: CraftPriceTable,
  ctx: CraftDataContext,
  trials = 240,
): {
  p50CostEx: number;
  p90CostEx: number;
  avgActions: number;
  shoppingList: ShoppingListEntry[];
} {
  const { startIdx, goalMask, states, bestActionByIdx } = solved;
  const rng = createSeededRng(20260412);
  const costs: number[] = [];
  let totalActions = 0;
  const stateVisits = new Float64Array(states.length);

  for (let t = 0; t < trials; t++) {
    let cur = startIdx;
    let cost = initialBaseCostEx;
    let steps = 0;

    while (steps < 6000 && states[cur]!.mask !== goalMask) {
      const act = bestActionByIdx[cur];
      if (!act) break;
      stateVisits[cur] = (stateVisits[cur] ?? 0) + 1;
      steps += 1;
      cost += act.spec.attemptCostEx + act.expectedExtraCostEx;
      const r = rng();
      let acc = 0;
      const trs = act.transitions;
      let picked = trs[trs.length - 1]!.toIdx;
      for (let k = 0; k < trs.length; k++) {
        const tr = trs[k]!;
        acc += tr.prob;
        if (r <= acc) {
          picked = tr.toIdx;
          break;
        }
      }
      cur = picked;
    }
    costs.push(cost);
    totalActions += steps;
  }

  const aggMats = new Map<string, number>();
  aggMats.set(initialMatId, trials);
  for (let i = 0; i < states.length; i++) {
    const visits = stateVisits[i] ?? 0;
    if (visits <= 0) continue;
    const act = bestActionByIdx[i];
    if (!act) continue;
    for (const [mId, cnt] of Object.entries(act.spec.materialsPerAttempt)) {
      aggMats.set(mId, (aggMats.get(mId) ?? 0) + cnt * visits);
    }
  }

  costs.sort((a, b) => a - b);
  const analyticalExpected = initialBaseCostEx + (solved.V[startIdx] ?? 0);
  const truncatedFraction =
    costs.filter((c, i) => i >= costs.length * 0.8 && c <= 0).length;
  let p50 = costs[Math.floor(costs.length * 0.5)] ?? initialBaseCostEx;
  let p90 = costs[Math.floor(costs.length * 0.9)] ?? p50;
  // If ultra-low-probability budget route hit the 25k step cap on tail trials, calibrate P50/P90 via geometric law
  if (analyticalExpected > p90 * 1.35 || truncatedFraction > 0) {
    p50 = Math.max(p50, analyticalExpected * Math.LN2);
    p90 = Math.max(p90, analyticalExpected * Math.LN10);
  }

  const shoppingList: ShoppingListEntry[] = Array.from(aggMats.entries())
    .map(([materialId, sumCnt]) => {
      const expectedCount = sumCnt / trials;
      const unitCostEx = getMaterialPriceEx(materialId, prices, ctx);
      return {
        materialId,
        expectedCount,
        unitCostEx,
        totalCostEx: expectedCount * unitCostEx,
      };
    })
    .filter((x) => x.expectedCount >= 0.05)
    .sort((a, b) => b.totalCostEx - a.totalCostEx);

  return {
    p50CostEx: p50,
    p90CostEx: p90,
    avgActions: totalActions / trials,
    shoppingList,
  };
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
    if (!Number.isFinite(rawExpected) || rawExpected >= 1e9) return null;
    const expectedCostEx = baseStartupCost + rawExpected;
    const { steps, progressProbByKey } = buildGoldenPathSteps(solved, bundle);
    if (steps.length === 0) return null;

    const sim = simulatePolicyDistribution(solved, baseStartupCost, baseMatId, prices, ctx);
    const stateActionByKey = new Map<string, CraftSolverActionSpec>();
    const stateValueByKey = new Map<string, number>();
    for (let i = 0; i < solved.states.length; i++) {
      const st = solved.states[i]!;
      stateValueByKey.set(st.key, solved.V[i]!);
      const act = solved.bestActionByIdx[i];
      if (act) stateActionByKey.set(st.key, act.spec);
    }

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
      policy: {
        fracturedTargetIdx: meta.fracturedTargetIndex ?? -1,
        stateActionByKey,
        stateValueByKey,
        stateProgressProbByKey: progressProbByKey,
        targetMeta: bundle.targets,
      },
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
    prices.whiteBaseCost,
    '__white_base__',
    {
      titleEn: 'Global Optimal MDP Route (Full Omen Recovery)',
      titleZh: '全局数学最优路线（全预兆动态抢救）',
      titleZhTw: '全域數學最優路線（全預兆動態搶救）',
      subtitleEn: 'Bellman optimal policy balancing Essences, Tiered Orbs, Whittling, Light & Abyssal Reveals',
      subtitleZh: '贝尔曼方程精确求解：自动权衡高阶通货、精髓、削切/光明抢救与重置底材临界点',
      subtitleZhTw: '貝爾曼方程精確求解：自動權衡高階通貨、精髓、削切/光明搶救與重置基底臨界點',
    },
  );
  if (optimalRoute) routes.push(optimalRoute);

  // Route 2: Budget / Progressive No-Expensive-Omen Route
  const budgetSolved = solveMdpForStrategy(bundle, goal, prices, ctx, {
    strategyId: 'budget_progressive',
    allowHighEndOmens: false,
    fracturedTargetIdx: -1,
  });
  const budgetRoute = buildRouteFromSolved(
    'budget_progressive',
    budgetSolved,
    prices.whiteBaseCost,
    '__white_base__',
    {
      titleEn: 'Budget Progressive Route (Low Single-Step Cost)',
      titleZh: '平民渐进路线（免昂贵削切/结晶预兆）',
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

  // Route 3: Pre-Fractured Base Route (locks the scarcest natural target affix)
  if (bundle.targets.length >= 2) {
    const fracturableTargets = bundle.targets
      .filter((t) => t.canRollNaturally)
      .sort((a, b) => a.naturalAcceptWeight[0] - b.naturalAcceptWeight[0]);
    const hardest = fracturableTargets[0];
    if (hardest) {
      const fracSolved = solveMdpForStrategy(bundle, goal, prices, ctx, {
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

      const fracRoute = buildRouteFromSolved(
        'pre_fractured',
        fracSolved,
        prices.fracturedBaseCost,
        '__fractured_base__',
        {
          titleEn: `Pre-Fractured Base Route (Lock "${hardest.labelEn}")`,
          titleZh: `市集单分裂底材路线（预锁最难词缀）`,
          titleZhTw: `市集單分裂基底路線（預鎖最難詞綴）`,
          subtitleEn: `Starts from a bought base with fractured ${hardest.labelEn} (${prices.fracturedBaseCost} Ex)`,
          subtitleZh: `直接购入锁死「${hardest.labelZh}」的分裂底材（按 ${prices.fracturedBaseCost} Ex 计价），大幅降低脸黑方差`,
          subtitleZhTw: `直接購入鎖死「${hardest.labelZhTw}」的分裂基底（按 ${prices.fracturedBaseCost} Ex 計價），大幅降低臉黑變異`,
          fracturedTargetIndex: hardest.index,
          fracturedBreakEvenEx: breakEven,
          extraInsights: fracInsights,
        },
      );
      if (fracRoute) routes.push(fracRoute);
    }
  }

  // Sort ascending by expectedCostEx and mark the cheapest one as `recommended = true`
  routes.sort((a, b) => a.expectedCostEx - b.expectedCostEx);
  if (routes[0]) routes[0].recommended = true;

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    goal,
    feasible: routes.length > 0,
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

function doesAffixMatchTarget(aff: CraftedAffixInstance, target: CraftTargetAffix): boolean {
  if (aff.side !== target.side || aff.group !== target.group) return false;
  const rank = aff.tierRank && aff.tierRank > 0 ? aff.tierRank : 1;
  return rank <= target.maxTierRank;
}

/**
 * Evaluates the live `CraftingItemState` on the workbench against a `SolvedCraftRoute`
 * and returns the mathematically optimal next action (including automatic recovery when a roll misses!).
 */
export function adviseLiveNextStep(
  state: CraftingItemState,
  route: SolvedCraftRoute,
  goal: CraftRouteGoal,
  _ctx: CraftDataContext,
): LiveNextStepAdvice {
  const matchedTargetIndices: number[] = [];
  const missingTargetIndices: number[] = [];
  let mask = 0;

  const allAffixes = [...state.prefixes, ...state.suffixes];
  for (let i = 0; i < goal.targets.length; i++) {
    const t = goal.targets[i]!;
    const hit = allAffixes.some((a) => doesAffixMatchTarget(a, t));
    if (hit) {
      matchedTargetIndices.push(i);
      mask |= 1 << i;
    } else {
      missingTargetIndices.push(i);
    }
  }

  const goalMask = (1 << goal.targets.length) - 1;
  if (mask === goalMask && !state.pendingDesecration) {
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
      detailEn: `${matchedTargetIndices.length}/${goal.targets.length} target affixes matched.`,
      detailZh: `已命中 ${matchedTargetIndices.length}/${goal.targets.length} 条目标词缀。`,
      detailZhTw: `已命中 ${matchedTargetIndices.length}/${goal.targets.length} 條目標詞綴。`,
    };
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
      if (missingTargetIndices.some((mIdx) => doesAffixMatchTarget(ch, goal.targets[mIdx]!))) {
        hitIdx = cIdx;
        break;
      }
    }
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
        labelEn: 'Pick any option, then wipe with Omen of Light + Annul',
        labelZh: '任选一项落地，随后按领航用【光明之兆+剥离】擦除重做',
        labelZhTw: '任選一項落地，隨後按領航用【光明之兆+剝離】擦除重做',
      },
      headlineEn: 'Reveal missed — pick any option, then safely wipe with Omen of Light',
      headlineZh: '三选一未命中 — 先任选一项落地，下一步即可用光明之兆无损擦除',
      headlineZhTw: '三選一未命中 — 先任選一項落地，下一步即可用光明之兆無損擦除',
      detailEn: 'MDP recovery policy will guide the next cleanup step.',
      detailZh: '落地后领航条会自动切换至最优清理或重置步骤。',
      detailZhTw: '落地後領航條會自動切換至最優清理或重置步驟。',
    };
  }

  // Check if a single Resistance Flux can immediately complete a missing resistance target right now!
  const elemGroups = new Set(['FireResistance', 'ColdResistance', 'LightningResistance']);
  for (const mIdx of missingTargetIndices) {
    const tm = route.policy.targetMeta[mIdx];
    if (!tm?.fluxShortcut) continue;
    const convertible = allAffixes.filter(
      (a) =>
        !a.isFractured &&
        elemGroups.has(a.group) &&
        a.group !== tm.target.group &&
        (a.tierRank ?? 1) <= tm.target.maxTierRank &&
        !goal.targets.some((gt) => gt.group === a.group),
    );
    if (convertible.length === 1 && !allAffixes.some((a) => a.group === tm.target.group)) {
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

  // Map live `state` to compressed MDP state key
  const rarityChar: 'N' | 'M' | 'R' =
    state.rarity === 'NORMAL' ? 'N' : state.rarity === 'MAGIC' ? 'M' : 'R';
  const hitP = state.prefixes.filter((a) =>
    goal.targets.some((t) => doesAffixMatchTarget(a, t)),
  ).length;
  const hitS = state.suffixes.filter((a) =>
    goal.targets.some((t) => doesAffixMatchTarget(a, t)),
  ).length;
  const jp = Math.max(0, state.prefixes.length - hitP);
  const js = Math.max(0, state.suffixes.length - hitS);

  const desAff = allAffixes.find((a) => a.isDesecrated);
  const desFlag: 0 | 1 | 2 = !desAff
    ? 0
    : goal.targets.some((t) => doesAffixMatchTarget(desAff, t))
      ? 2
      : 1;

  const key = encodeStateKey(rarityChar, mask, jp, js, desFlag);
  let spec = route.policy.stateActionByKey.get(key) ?? null;
  const remCost = route.policy.stateValueByKey.get(key) ?? route.expectedCostEx;
  const progProb = route.policy.stateProgressProbByKey.get(key) ?? 0.25;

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
      const minLv = Math.min(...pool.map((a) => a.level));
      const lowestAreAllTargets = pool
        .filter((a) => a.level === minLv)
        .every((a) => goal.targets.some((t) => doesAffixMatchTarget(a, t)));
      if (lowestAreAllTargets) {
        // Strip Whittling so we never snipe our own low-lv target affix on this exact roll
        spec = {
          ...spec,
          omenIds: spec.omenIds.filter((id) => id !== 'OmenofWhittling'),
        };
      }
    }
  }

  // If prerequisite Catalyst isn't applied yet on Ring/Amulet, prompt applying the Catalyst first!
  if (
    spec?.catalystId &&
    (state.catalystId !== spec.catalystId || state.catalystQuality < 20)
  ) {
    const catDef = _ctx.meta.catalysts.find((c) => c.id === spec!.catalystId);
    if (catDef) {
      return {
        goalCompleted: false,
        matchedTargetIndices,
        missingTargetIndices,
        expectedRemainingCostEx: remCost,
        stepProgressProb: 1,
        recommendedSpec: {
          kind: 'craft_action',
          action: { kind: 'catalyst', id: catDef.id, amount: 20 },
          omenIds: [],
          attemptCostEx: 0,
          materialsPerAttempt: { [catDef.id]: 1 },
          labelEn: `Apply ${catDef.en} (+20% Quality) first`,
          labelZh: `先打满 +20%【${catDef.zh}】（为催化崇高 3 倍权重蓄力）`,
          labelZhTw: `先打滿 +20%【${catDef.zhTw}】（為催化崇高 3 倍權重蓄力）`,
        },
        headlineEn: `Prep Step: Apply ${catDef.en} (+20% Quality) before Exalting`,
        headlineZh: `前置准备：先打满 +20%【${catDef.zh}】，再触发催化崇高之兆`,
        headlineZhTw: `前置準備：先打滿 +20%【${catDef.zhTw}】，再觸發催化崇高之兆`,
        detailEn: 'Catalysing Exaltation consumes +20% Catalyst Quality for 3.0x matching tag weight.',
        detailZh: '满 20% 催化剂品质可令下一步完美崇高石的目标词缀权重提升至 3.0 倍。',
        detailZhTw: '滿 20% 催化劑品質可令下一步完美崇高石的目標詞綴權重提升至 3.0 倍。',
      };
    }
  }

  if (!spec) {
    return {
      goalCompleted: false,
      matchedTargetIndices,
      missingTargetIndices,
      expectedRemainingCostEx: route.expectedCostEx,
      stepProgressProb: 1,
      recommendedSpec: {
        kind: 'reset_base',
        omenIds: [],
        attemptCostEx: 1,
        materialsPerAttempt: {},
        labelEn: 'Reset Base to Normal to start route',
        labelZh: '点击顶部【重置白装】从路线第 1 步开始跟练',
        labelZhTw: '點擊頂部【重置白裝】從路線第 1 步開始跟練',
      },
      headlineEn: 'Reset item to a clean Normal base to begin this route',
      headlineZh: '当前盘面不在该路线状态图中（例如缺少预分裂词缀），建议重置底材重新起手',
      headlineZhTw: '目前盤面不在該路線狀態圖中（例如缺少預分裂詞綴），建議重置基底重新起手',
      detailEn: `Matched ${matchedTargetIndices.length}/${goal.targets.length} targets.`,
      detailZh: `当前已命中 ${matchedTargetIndices.length}/${goal.targets.length} 条目标词缀。`,
      detailZhTw: `目前已命中 ${matchedTargetIndices.length}/${goal.targets.length} 條目標詞綴。`,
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
    detailEn: `Progress: ${matchedTargetIndices.length}/${goal.targets.length} targets · Est. remaining cost: ${Math.round(remCost).toLocaleString()} Ex`,
    detailZh: `当前进度：${matchedTargetIndices.length}/${goal.targets.length} 条目标词缀 · 预计剩余期望花费：${Math.round(remCost).toLocaleString()} Ex`,
    detailZhTw: `目前進度：${matchedTargetIndices.length}/${goal.targets.length} 條目標詞綴 · 預計剩餘期望花費：${Math.round(remCost).toLocaleString()} Ex`,
  };
}

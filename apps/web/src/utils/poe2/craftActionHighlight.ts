import {
  applyCraftAction, buildBaseTierRankMap, buildEssenceTierRankMap, buildPoolReport, computePoolProbabilities, getAffixCapacities,
  getEligibleMarkTargets, getExistingModCategoryTags, resolveEssenceConcreteMod, resolvePrimaryModPool,
  validateCraftAction, type CraftActionPayload, type CraftDataContext, type CraftedAffixInstance,
  type CraftingItemState, type PoolProbabilityReport, type PoolQueryOptions,
} from '@webpob/craft';
import type { InspectableMaterialRef } from './craftingGuide';

type HoveredAction = CraftActionPayload | InspectableMaterialRef | null | undefined;
type Omen = CraftDataContext['meta']['omens'][number];
type Side = 'P' | 'S';

export interface AffixHoverHighlight {
  kind: 'target_remove' | 'maybe_remove' | 'protected' | 'flux_convert' | 'fracture_candidate' | 'mark_eligible';
  labelEn: string;
  labelZh: string;
  labelZhTw: string;
}

export interface PinnedModTarget {
  side: Side;
  group: string;
  modId?: string;
  maxTierRank?: number;
}

function explicit(state: CraftingItemState) {
  return [...state.prefixes, ...state.suffixes];
}

function activeOmens(ids: readonly string[], ctx: CraftDataContext, operation: Omen['operation']) {
  return ids.flatMap(id => ctx.meta.omens.filter(o => o.id === id && o.operation === operation));
}

function removable(state: CraftingItemState, omens: Omen[]) {
  const side = omens.find(o => o.removeSide)?.removeSide;
  const light = omens.some(o => o.desecratedOnly);
  const candidates = explicit(state).filter(a => !a.isFractured && (!side || a.side === side) && (!light || a.isDesecrated));
  if (!omens.some(o => o.removeLowestLevel)) return candidates;
  const level = (a: CraftedAffixInstance) => a.forgemark && a.forgemark.kind !== 'upgrading_forgemark' ? 0 : a.level;
  const lowest = Math.min(...candidates.map(level));
  return candidates.filter(a => level(a) === lowest);
}

function chaosPlans(state: CraftingItemState, ctx: CraftDataContext, omens: Omen[], minLevel: number) {
  return removable(state, omens).map(victim => ({
    victim, report: computePoolProbabilities(state, ctx, { minLevel, excludeUid: victim.uid }),
  })).filter(plan => plan.report.totalWeight > 0);
}

// Restrict the engine's replacement validator to one victim at a time. Fracture locks
// do not alter family, spawn tag, crafted count or slot checks for these two actions.
function replacementVictims(state: CraftingItemState, action: Extract<CraftActionPayload, { kind: 'essence' | 'alloy' }>,
  ids: readonly string[], ctx: CraftDataContext) {
  return removable(state, activeOmens(ids, ctx, 'perfect_essence')).filter(candidate => {
    const lockOthers = (a: CraftedAffixInstance) => a === candidate ? a : { ...a, isFractured: true };
    return validateCraftAction({ ...state, prefixes: state.prefixes.map(lockOthers), suffixes: state.suffixes.map(lockOthers) },
      action, ids, ctx).valid;
  });
}

function label(kind: AffixHoverHighlight['kind'], labelEn: string, labelZh: string, labelZhTw: string): AffixHoverHighlight {
  return { kind, labelEn, labelZh, labelZhTw };
}

export function computeHoveredAffixHighlights(
  state: CraftingItemState, hoveredAction: HoveredAction, activeOmenIds: readonly string[], ctx: CraftDataContext,
): Record<string, AffixHoverHighlight> {
  const action = hoveredAction;
  if (!action) return {};
  const all = explicit(state);
  const highlights: Record<string, AffixHoverHighlight> = {};
  function mark(affixes: CraftedAffixInstance[], detail: AffixHoverHighlight) {
    for (const a of affixes) highlights[a.uid] = detail;
  }
  function removal(victims: CraftedAffixInstance[], target?: AffixHoverHighlight) {
    mark(all, label('protected', 'Protected', '受保护', '受保護'));
    mark(victims, target ?? label('maybe_remove', 'May be removed', '可能移除', '可能移除'));
  }
  if (action.kind === 'currency') {
    const currency = ctx.meta.currencies.find(c => c.id === action.id);
    if (!currency) return {};
    const { operation, minLevel } = currency;
    if (operation === 'chaos' || operation === 'annul') {
      if (!validateCraftAction(state, { kind: 'currency', id: action.id }, activeOmenIds, ctx).valid) return {};
      const omens = activeOmens(activeOmenIds, ctx, operation);
      const victims = operation === 'chaos' ? chaosPlans(state, ctx, omens, minLevel).map(p => p.victim) : removable(state, omens);
      removal(victims, omens.some(o => o.removeLowestLevel)
        ? label('target_remove', 'Whittling target', '消减目标', '消減目標')
        : omens.some(o => o.desecratedOnly) ? label('target_remove', 'Light target', '光明目标', '光明目標') : undefined);
    } else if (operation === 'fracture') {
      if (!validateCraftAction(state, { kind: 'currency', id: action.id }, activeOmenIds, ctx).valid) return {};
      const candidates = all.filter(a => !a.isFractured && !a.isDesecrated && !a.forgemark);
      if (!candidates.length) return {};
      const odds = `1/${candidates.length}`;
      mark(candidates, label('fracture_candidate', `${odds} fracture candidate`, `${odds} 分裂候选`, `${odds} 分裂候選`));
    }
  } else if (action.kind === 'essence' || action.kind === 'alloy') {
    if (action.kind === 'essence') {
      const tier = ctx.essenceById.get(action.id)?.tier;
      if (tier !== 'perfect' && tier !== 'corrupted') return {};
    }
    removal(replacementVictims(state, action, activeOmenIds, ctx));
  } else if (action.kind === 'flux' && validateCraftAction(state, action, activeOmenIds, ctx).valid) {
    mark(all.filter(a => !a.isFractured && !a.forgemark && ['FireResistance', 'ColdResistance', 'LightningResistance'].includes(a.group)),
      label('flux_convert', 'Convert resistance', '转换抗性', '轉換抗性'));
  } else if (action.kind === 'mark') {
    const def = ctx.meta.marks?.find(m => m.id === action.id);
    if (def) mark(getEligibleMarkTargets(state, def, ctx), label('mark_eligible', 'Can be marked', '可标记', '可標記'));
  }
  return highlights;
}

type Targets = readonly PinnedModTarget[];

function matches(targets: Targets, side: Side, group: string, rank?: number, modId?: string) {
  return targets.some(t => t.side === side && t.group === group && (
    t.modId ? modId === t.modId
      : (t.maxTierRank == null || (rank != null && rank <= t.maxTierRank))
  ));
}

function singleDraw(report: PoolProbabilityReport, targets: Targets) {
  if (!report.totalWeight) return 0;
  let weight = 0;
  for (const family of [...report.prefixGroups, ...report.suffixGroups]) {
    for (const tier of family.tiers) {
      if (matches(targets, family.side, family.group, tier.tierRank, tier.mod.id)) weight += tier.effectiveWeight;
    }
  }
  return weight / report.totalWeight;
}

interface DrawBranch {
  group: string;
  copies: number;
  side: Side;
  tags: string[];
  categoryTags: string[];
  weight: number;
  hit: number;
}

/**
 * Sum first-hit probabilities without replacement. Only spawn/category tags change the
 * underlying weights, so cache those pools and subtract selected families separately.
 * Well choices consume families but do not yet apply their tags or fill the slot.
 */
function distinctDraws(
  targets: Targets, draws: number, getPool: (tags: string[], categories: string[]) => PoolProbabilityReport,
  slots?: { P: number; S: number }, directedAlchemy?: Side, homogenising = false,
) {
  const pools = new Map<string, { branches: DrawBranch[]; total: number; hit: number; byGroup: Map<string, DrawBranch[]> }>();
  function poolFor(tags: string[], categories: string[], allowP: boolean, allowS: boolean) {
    const key = (!tags.length && !categories.length ? '' : JSON.stringify([tags, categories])) + Number(allowP) + Number(allowS);
    const cached = pools.get(key);
    if (cached) return cached;
    const report = getPool(tags, categories);
    const branches: DrawBranch[] = [];
    const byGroup = new Map<string, DrawBranch[]>();
    let total = 0, hit = 0;
    for (const family of [...report.prefixGroups, ...report.suffixGroups]) {
      const { side, group } = family;
      if (side === 'P' ? !allowP : !allowS) continue;
      const variants = new Map<string, DrawBranch>();
      for (const tier of family.tiers) {
        const added = slots ? tier.mod.at ?? [] : [];
        const categoryTags = homogenising ? tier.mod.tags ?? [] : [];
        const variant = JSON.stringify([added, categoryTags]);
        let branch = variants.get(variant);
        if (!branch) {
          branch = { side, group, tags: added, categoryTags, weight: 0, hit: 0, copies: 1 };
          variants.set(variant, branch);
          branches.push(branch);
          const entries = byGroup.get(group) ?? [];
          entries.push(branch);
          byGroup.set(group, entries);
        }
        branch.weight += tier.effectiveWeight;
        total += tier.effectiveWeight;
        if (matches(targets, side, group, tier.tierRank, tier.mod.id)) {
          branch.hit += tier.effectiveWeight;
          hit += tier.effectiveWeight;
        }
      }
    }
    // Equal-weight families with the same hit weight are interchangeable only
    // if future rolls cannot change tags or exclude a family on the other side.
    const families = [...report.prefixGroups, ...report.suffixGroups];
    const fixed = !slots || (!tags.length && !homogenising && !families.some(f => f.tiers.some(t => t.mod.at?.length)));
    if (fixed && new Set(families.map(f => f.group)).size === families.length) {
      const buckets = new Map<string, DrawBranch>();
      for (const b of branches) {
        const bucket = `${b.side}:${b.weight}:${b.hit}`;
        const previous = buckets.get(bucket);
        if (previous) previous.copies++;
        else buckets.set(bucket, b);
      }
      branches.splice(0, branches.length, ...buckets.values());
    }
    const pool = { branches, total, hit, byGroup };
    pools.set(key, pool);
    return pool;
  }

  const used = new Map<string, number>();
  function visit(left: number, p: number, s: number, tags: string[], categories: string[]): number {
    const side = directedAlchemy && (left > 1 ? directedAlchemy : directedAlchemy === 'P' ? 'S' : 'P');
    const pool = poolFor(tags, categories, p > 0 && side !== 'S', s > 0 && side !== 'P');
    let { total, hit } = pool;
    for (const [group, count] of used) {
      for (const previous of pool.byGroup.get(group) ?? []) {
        total -= previous.weight * count;
        hit -= previous.hit * count;
      }
    }
    if (total <= 0) return 0;
    if (left === 1 || hit === total) return hit / total;
    for (const b of pool.branches) {
      const count = used.get(b.group) ?? 0;
      if (count >= b.copies || b.weight === b.hit) continue;
      used.set(b.group, count + 1);
      hit += (b.copies - count) * (b.weight - b.hit) * visit(left - 1, p - Number(b.side === 'P'), s - Number(b.side === 'S'),
        b.tags.length ? [...new Set([...tags, ...b.tags])].sort() : tags,
        b.categoryTags.length ? [...new Set([...categories, ...b.categoryTags])].sort() : categories);
      if (count) used.set(b.group, count);
      else used.delete(b.group);
    }
    return hit / total;
  }
  return visit(draws, slots?.P ?? draws, slots?.S ?? draws, [], []);
}

function currencyOdds(state: CraftingItemState, id: string, ids: readonly string[], ctx: CraftDataContext) {
  const { operation, minLevel } = ctx.meta.currencies.find(c => c.id === id)!;
  if (operation === 'chaos') {
    const plans = chaosPlans(state, ctx, activeOmens(ids, ctx, 'chaos'), minLevel);
    return { draws: 1, chance: (targets: Targets) =>
      plans.reduce((p, plan) => p + singleDraw(plan.report, targets), 0) / plans.length };
  }
  if (operation !== 'transmute' && operation !== 'augment' && operation !== 'regal' &&
      operation !== 'exalt' && operation !== 'alchemy') return;
  const omens = operation === 'transmute' || operation === 'augment' ? [] : activeOmens(ids, ctx, operation);
  const item: CraftingItemState = operation === 'alchemy' ? { ...state, rarity: 'RARE', prefixes: [], suffixes: [] }
    : { ...state, rarity: operation === 'transmute' || operation === 'augment' ? 'MAGIC' : 'RARE' };
  const side = omens.find(o => o.addSide)?.addSide;
  const cat = omens.find(o => o.catalystWeightPerPct);
  const def = ctx.meta.catalysts.find(c => c.id === state.catalystId);
  const options: PoolQueryOptions = {
    minLevel, allowedSides: side ? [side] : undefined,
    catalystMatchTags: cat && def?.matchTags,
    catalystMultiplier: cat ? 1 + state.catalystQuality * (cat.catalystWeightPerPct ?? 0.1) : undefined,
    homogenisingTags: omens.some(o => o.homogenising) ? getExistingModCategoryTags(state) : undefined,
  };
  const draws = operation === 'alchemy' ? 4 : omens.find(o => o.addCount)?.addCount ?? 1;
  const report = computePoolProbabilities(item, ctx, options);
  if (draws === 1) return { draws, chance: (targets: Targets) => singleDraw(report, targets) };
  const caps = getAffixCapacities(item);
  const slots = { P: caps.maxPrefixes - item.prefixes.length, S: caps.maxSuffixes - item.suffixes.length };
  const directed = omens.find(o => o.alchemyMaxSide)?.alchemyMaxSide;

  function getPool(tags: string[], categories: string[]) {
    if (!tags.length && !categories.length) return report;
    // Capacity and used families are tracked by distinctDraws. Supply only the
    // cumulative spawn tags to the resolver, without rolling a synthetic item.
    const tagSource: CraftedAffixInstance = {
      uid: 'preview', side: 'P', group: '', modId: '', pool: report.pool, level: 0, addsTags: tags,
      enLines: [], zhLines: [], zhTwLines: [], rolls: [],
    };
    const dynamic = { ...item, prefixes: [...item.prefixes, tagSource], prefixLimitBonus: item.prefixLimitBonus + 1 };
    return computePoolProbabilities(dynamic, ctx, { ...options,
      homogenisingTags: options.homogenisingTags && new Set([...options.homogenisingTags, ...categories]) });
  }
  return { draws, chance: (targets: Targets) => distinctDraws(targets, draws, getPool, slots, directed, !!options.homogenisingTags) };
}

function essenceOdds(state: CraftingItemState, action: Extract<CraftActionPayload, { kind: 'essence' }>,
  ids: readonly string[], ctx: CraftDataContext) {
  const essence = ctx.essenceById.get(action.id)!;
  const replace = essence.tier === 'perfect' || essence.tier === 'corrupted';
  const victims = replace ? replacementVictims(state, action, ids, ctx) : [undefined];
  const base = ctx.bases[state.baseName];
  const tags = base?.tags ?? base?.craftTags ?? [];
  const ranks = buildBaseTierRankMap(resolvePrimaryModPool(state.itemClass, tags), new Set(tags).add('default'), ctx);
  let essenceRanks: Map<string, number> | undefined;
  const options = victims.map(victim => {
    // Concrete essences have one outcome, Abyss has up to two sides and
    // attribute essences have up to three uniformly chosen attributes.
    const distinct = new Map<string, { side: Side; group: string; rank: number; modId: string }>();
    for (const roll of [0, 0.5, 0.99]) {
      const resolved = resolveEssenceConcreteMod(essence, { ...state, rarity: 'RARE' }, ctx, () => roll, victim?.uid);
      if (!resolved) continue;
      const { side, mod } = resolved;
      const naturalRank = ranks.get(mod.id);
      const rank = naturalRank ?? (essenceRanks ??= buildEssenceTierRankMap(state, ctx)).get(`${side}:${mod.g}:${mod.id}`) ?? 1;
      distinct.set(`${side}:${mod.g}:${mod.id}`, { side, group: mod.g, rank, modId: mod.id });
    }
    return [...distinct.values()];
  });
  return { draws: 1, chance: (targets: Targets) => options.reduce((sum, choices) =>
    sum + choices.filter(c => matches(targets, c.side, c.group, c.rank, c.modId)).length / choices.length, 0) / options.length };
}

function upgradedPool(report: PoolProbabilityReport) {
  return buildPoolReport(report.pool, [...report.prefixGroups, ...report.suffixGroups].flatMap(group => {
    const levels = [...new Set(group.tiers.map(t => t.mod.lv))].sort((a, b) => b - a);
    const cutoff = levels[Math.ceil(levels.length / 2) - 1] ?? 0;
    return group.tiers.filter(t => t.mod.lv >= cutoff);
  }));
}

function revealOdds(state: CraftingItemState, action: Extract<CraftActionPayload, { kind: 'bone' | 'reveal' | 'reroll_reveal' }>,
  ids: readonly string[], ctx: CraftDataContext) {
  const echo = action.kind !== 'reroll_reveal' && ids.includes('OmenofAbyssalEchoes');
  let survival = 1;
  let item = state;
  let plans: PoolProbabilityReport[] = [];
  if (action.kind === 'bone') {
    const bone = ctx.meta.bones.find(b => b.id === action.id)!;
    const omens = activeOmens(ids, ctx, 'desecrate');
    const forcedSide = omens.find(o => o.addSide)?.addSide;
    const boss = omens.find(o => o.desecrationTag)?.desecrationTag;
    if (state.itemClass === 'Jewel') survival -= Math.min(0.75, 0.25 * (state.unstableDesecrationCount ?? 0));
    if (omens.some(o => o.putrefyCorrupt)) {
      // Putrefaction reserves multiple slots. Evaluate the first pending reveal.
      item = applyCraftAction(state, action, ids, ctx, () => 0.99).nextState;
    } else {
      const report = (victim?: CraftedAffixInstance) => computePoolProbabilities(state, ctx, {
        pool: 'desecrated', minLevel: bone.minLevel, requiredDesecrationTag: boss, excludeUid: victim?.uid,
        allowedSides: victim ? [victim.side] : forcedSide ? [forcedSide] : undefined,
      });
      const mark = explicit(state).find(a => a.isMarkOfAbyssalLord && !a.isFractured);
      if (mark) plans = [upgradedPool(report(mark))];
      else {
        const open = report();
        plans = open.totalWeight ? [open] : explicit(state)
          .filter(a => !a.isFractured && (!a.isDesecrated || state.itemClass === 'Jewel') && (!forcedSide || a.side === forcedSide))
          .map(report).filter(r => r.totalWeight > 0);
      }
    }
  }
  const pending = item.pendingDesecration;
  if (pending) {
    const pool = computePoolProbabilities({ ...item, pendingDesecration: undefined }, ctx, {
      pool: 'desecrated', allowedSides: [pending.side], minLevel: pending.minLevel, requiredDesecrationTag: pending.desecrationTag,
    });
    plans = [pending.upgradedFromMark ? upgradedPool(pool) : pool];
  }
  // The bone chooses its side once. Echoes redraws three distinct families
  // from that same side, even when the first reveal missed.
  const outcomes = plans.flatMap(plan => [plan.prefixGroups, plan.suffixGroups].filter(groups => groups.length).map(groups => {
    const pool = buildPoolReport(plan.pool, groups.flatMap(g => g.tiers));
    return { pool, probability: survival * pool.totalWeight / plan.totalWeight / plans.length };
  }));
  return { draws: echo ? 6 : 3, chance: (targets: Targets) => outcomes.reduce((sum, { pool, probability }) => {
    const p = distinctDraws(targets, 3, () => pool);
    return sum + probability * (echo ? p * (2 - p) : p);
  }, 0) };
}

/** Hit means at least one newly rolled modifier (or offered reveal choice) matches a pin. */
export function computePinnedTargetHitOdds(
  state: CraftingItemState, hoveredAction: HoveredAction, activeOmenIds: readonly string[], pinnedTargets: Targets,
  ctx: CraftDataContext,
) {
  const action = hoveredAction;
  let odds: { draws: number; chance: (targets: Targets) => number } | undefined;
  if (action && (action.kind === 'currency' || action.kind === 'bone' || action.kind === 'essence' ||
      action.kind === 'reveal' || action.kind === 'reroll_reveal') && validateCraftAction(state, action, activeOmenIds, ctx).valid) {
    if (action.kind === 'currency') odds = currencyOdds(state, action.id, activeOmenIds, ctx);
    else if (action.kind === 'essence') odds = essenceOdds(state, action, activeOmenIds, ctx);
    else odds = revealOdds(state, action, activeOmenIds, ctx);
  }
  function probability(targets: Targets) {
    return targets.length && odds ? Math.min(1, Math.max(0, odds.chance(targets))) : 0;
  }
  const perTarget = pinnedTargets.map(target => {
    const hitProbability = probability([target]);
    const alreadyPresent = explicit(state).some(a => (!a.forgemark || a.forgemark.kind === 'upgrading_forgemark')
      && matches([target], a.side, a.group, a.tierRank, a.modId));
    return { ...target, alreadyPresent, blocked: hitProbability === 0, hitProbability };
  });
  const hitProbability = perTarget.length === 1 ? perTarget[0]!.hitProbability : probability(pinnedTargets);
  return {
    hitProbability, avgAttempts: hitProbability > 0 ? 1 / hitProbability : null, draws: odds?.draws ?? 0, perTarget,
    blocked: perTarget.some(t => t.blocked), alreadyPresent: perTarget.some(t => t.alreadyPresent),
  };
}

import type { Locale } from '@webpob/core';
import {
  computePoolProbabilities, createBlankCraftingItem, createRouteBase, eligibleItemMarks, getAffixCapacities,
  resolveAllEssenceConcreteMods, resolveDesecrationTargetGroup,
  type CraftDataContext, type CraftFlexibleTargetGroup, type CraftingItemState, type CraftTargetAffix,
} from '@webpob/craft';
import { uiText } from '@webpob/i18n';

interface RouteTargets {
  baseName: string;
  itemLevel: number;
  targets: readonly CraftTargetAffix[];
  flexibleGroups?: readonly CraftFlexibleTargetGroup[];
  startingItem?: CraftingItemState;
  promoteSkillPlusOneViaBreach?: boolean;
  ctx: CraftDataContext;
}

export type RepairStrategy = 'auto' | 'remove_uncraftable' | 'raise_ilvl' | 'relax_tiers';

export type TargetIssue =
  | { kind: 'uncraftable' | 'duplicate' | 'over_capacity' }
  | { kind: 'ilvl_too_low' | 'tier_unavailable'; minRequiredIlvl?: number;
      bestReachableTierAtCurrentIlvl?: number; bestReachableTierAtMaxIlvl: number };

export interface RouteGoalDiagnostic {
  issuesByTargetIndex: Map<number, TargetIssue>;
  hasUncraftable: boolean;
  hasIlvlConflict: boolean;
  hasTierConflict: boolean;
  hasCapacityOrDuplicateConflict: boolean;
  suggestedMinIlvl?: number;
  canAutoRepair: boolean;
  removalCount: number;
  canRelaxTiers: boolean;
  requiresStartingCapacity: boolean;
}

export function describeTargetIssue(issue: TargetIssue, locale: Locale): string {
  switch (issue.kind) {
    case 'uncraftable': return uiText(locale, '当前底材不可生成', 'Unavailable on this base', '目前基底無法生成');
    case 'duplicate': return uiText(locale, '重复词缀', 'Duplicate modifier', '重複詞綴');
    case 'over_capacity': return uiText(locale, '超出词缀上限', 'No free affix slot', '超出詞綴上限');
    case 'ilvl_too_low': return uiText(locale, `需物等 ${issue.minRequiredIlvl}`, `Requires iLvl ${issue.minRequiredIlvl}`, `需物等 ${issue.minRequiredIlvl}`);
    case 'tier_unavailable': return uiText(locale, '目标阶级不可用', 'Tier unavailable', '目標階級無法取得');
  }
}

const MAX_ILVL = 100;
const AUTO_ILVL_LIMIT = 86;
type Slot = 'crafted' | 'desecrated' | 'bloodforged';
interface Family {
  tiers: { rank: number; level: number }[];
  slot?: Slot;
  natural?: boolean;
}

function canAssignDistinctFlexibleFamilies(
  flexibleGroups: readonly CraftFlexibleTargetGroup[] | undefined,
  takenFamilies: ReadonlySet<string>,
): boolean {
  if (!flexibleGroups?.length) return true;
  for (const side of ['P', 'S'] as const) {
    const slots: string[][] = [];
    for (const flex of flexibleGroups) {
      if (flex.side !== side) continue;
      const count = Math.max(1, Math.floor(flex.minCount || 1));
      const candidates = [...new Set(flex.groups)].filter(g => !takenFamilies.has(g));
      if (candidates.length < count) return false;
      for (let i = 0; i < count; i++) slots.push(candidates);
    }
    if (!slots.length) continue;
    const owner = new Map<string, number>();
    const tryMatch = (slotIdx: number, visited: Set<string>): boolean => {
      for (const fam of slots[slotIdx]!) {
        if (visited.has(fam)) continue;
        visited.add(fam);
        const prev = owner.get(fam);
        if (prev === undefined || tryMatch(prev, visited)) {
          owner.set(fam, slotIdx);
          return true;
        }
      }
      return false;
    };
    for (let i = 0; i < slots.length; i++) {
      if (!tryMatch(i, new Set())) return false;
    }
  }
  return true;
}

// Like the iLvl optimizer, probe once at the cap and filter by unlock level.
// Counting tiers in the low-level picker would incorrectly call its best tier T1.
function lookupFamilies(base: CraftingItemState, ctx: CraftDataContext) {
  const normal = computePoolProbabilities(base, ctx, { ignoreSlotCapacity: true });
  const special = new Map<Slot, typeof normal>();
  const minimum = Math.max(1, ctx.bases[base.baseName]?.req?.level ?? 1);
  return (target: CraftTargetAffix): Family | undefined => {
    const { side, group, sourcePool } = target;
    const match = (report: typeof normal) =>
      (side === 'P' ? report.prefixGroups : report.suffixGroups).find(g => g.group === group);
    const natural = match(normal);
    if (natural && (!sourcePool || sourcePool === normal.pool)) {
      return { natural: true, tiers: natural.tiers.map(t => ({ rank: t.tierRank, level: Math.max(minimum, t.mod.lv) })) };
    }
    if (!sourcePool || sourcePool === 'essence') {
      const matched = ctx.essences.filter(essence =>
        resolveAllEssenceConcreteMods(essence, base, ctx).some(
          resolved => resolved.side === side && resolved.mod.g === group,
        ),
      );
      if (matched.length > 0) {
        const craftedOnly = matched.every(e => e.tier === 'perfect' || e.tier === 'corrupted');
        return { tiers: [{ rank: 1, level: minimum }], slot: craftedOnly ? 'crafted' : undefined };
      }
    }
    for (const pool of ['desecrated', 'bloodforged', 'alloy'] as const) {
      if (sourcePool && sourcePool !== pool) continue;
      const slot = pool === 'alloy' ? 'crafted' : pool;
      let report = special.get(slot);
      if (!report) {
        report = computePoolProbabilities(base, ctx, { pool, ignoreSlotCapacity: true, desecratedExclusiveOnly: true });
        special.set(slot, report);
      }
      const family = match(report);
      if (!family) continue;
      const tools = pool === 'desecrated'
        ? ctx.meta.bones.filter(b => b.targetGroup === resolveDesecrationTargetGroup(base.itemClass))
        : pool === 'bloodforged' ? eligibleItemMarks(base, ctx).filter(m => m.kind === 'bloodmark') : undefined;
      const unlock = tools ? Math.min(...tools.map(t => t.minLevel)) : minimum;
      if (unlock > MAX_ILVL) continue;
      return { slot, tiers: family.tiers.map(t => ({ rank: t.tierRank, level: Math.max(minimum, unlock, t.mod.lv) })) };
    }
  };
}

export function eligibleRouteStartingItem(baseName: string, itemLevel: number, item?: CraftingItemState) {
  return item?.baseName === baseName && item.itemLevel === itemLevel && !item.corrupted && !item.sanctified
    ? item : undefined;
}

export function diagnoseRouteTargets(params: RouteTargets): RouteGoalDiagnostic {
  const { baseName, itemLevel, targets, flexibleGroups, promoteSkillPlusOneViaBreach, ctx } = params;
  const startingItem = eligibleRouteStartingItem(baseName, itemLevel, params.startingItem);
  const base = createRouteBase({ baseName, itemLevel: MAX_ILVL, targets: [], startingItem }, ctx, 'RARE');
  const currentBase = createRouteBase({ baseName, itemLevel, targets: [], startingItem }, ctx, 'RARE');
  const caps = getAffixCapacities(base);
  const remaining = { P: caps.maxPrefixes, S: caps.maxSuffixes, crafted: caps.maxCrafted, desecrated: 1, bloodforged: 1 };
  const seen = new Set<string>();
  const implicitBreach = Boolean(
    promoteSkillPlusOneViaBreach && !targets.some(t => t.side === 'P' && t.group === 'LocalMaximumQuality'),
  );
  if (implicitBreach) {
    remaining.P--;
    remaining.crafted--;
    seen.add('LocalMaximumQuality');
  }
  for (const flex of flexibleGroups ?? []) remaining[flex.side] -= Math.max(1, Math.floor(flex.minCount || 1));
  const flexOverflow = remaining.P < 0 || remaining.S < 0 || remaining.crafted < 0
    || !canAssignDistinctFlexibleFamilies(flexibleGroups, seen);
  const hasFracturedStart = Boolean(startingItem && [...startingItem.prefixes, ...startingItem.suffixes].some(a => a.isFractured));
  const upgradingMarks = !hasFracturedStart && itemLevel <= 35
    ? eligibleItemMarks(currentBase, ctx).filter(m => m.kind === 'upgrading_forgemark')
    : [];
  let upgradingUsed = false;
  let upgradedMarkMaxIlvl: number | undefined;
  let upgradedTargetMinIlvl: number | undefined;
  const findFamily = targets.length && ctx.bases[baseName] ? lookupFamilies(base, ctx) : () => undefined;
  const issuesByTargetIndex = new Map<number, TargetIssue>();
  let suggestedMinIlvl: number | undefined;
  let removalCount = 0;
  let canRelaxTiers = false;
  targets.forEach((target, index) => {
    const { side, group, maxTierRank } = target;
    const family = findFamily(target);
    // Never let an unmatched import consume a slot or shadow a later valid target.
    if (!family || !family.tiers.length) {
      issuesByTargetIndex.set(index, { kind: 'uncraftable' });
      removalCount++;
      return;
    }
    const nextSeen = new Set(seen);
    nextSeen.add(group);
    const flexConflict = !seen.has(group) && !flexOverflow && !canAssignDistinctFlexibleFamilies(flexibleGroups, nextSeen);
    if (seen.has(group) || flexConflict || remaining[side] <= 0 || (family.slot && remaining[family.slot] <= 0)) {
      issuesByTargetIndex.set(index, { kind: seen.has(group) || flexConflict ? 'duplicate' : 'over_capacity' });
      removalCount++;
      return;
    }
    seen.add(group);
    remaining[side]--;
    if (family.slot) remaining[family.slot]--;
    const bestReachableTierAtCurrentIlvl = family.tiers.find(t => t.level <= itemLevel)?.rank;
    if (bestReachableTierAtCurrentIlvl !== undefined && bestReachableTierAtCurrentIlvl <= maxTierRank) return;
    const bestReachableTierAtMaxIlvl = family.tiers[0]!.rank;
    // Mirror solver.ts Upgrading Forgemark allowance (iLvl <= 35 upgrades +1 tier at Reforging Bench).
    const upgradingMark = !upgradingUsed && family.natural && bestReachableTierAtCurrentIlvl === maxTierRank + 1 &&
      maxTierRank >= bestReachableTierAtMaxIlvl
      ? upgradingMarks.find(m => !m.sideRestriction || m.sideRestriction === side)
      : undefined;
    if (upgradingMark) {
      upgradingUsed = true;
      upgradedMarkMaxIlvl = upgradingMark.maxItemLevel ?? 35;
      upgradedTargetMinIlvl = Math.min(...family.tiers.filter(t => t.rank <= maxTierRank).map(t => t.level));
      return;
    }
    const details = { bestReachableTierAtCurrentIlvl, bestReachableTierAtMaxIlvl };
    canRelaxTiers ||= bestReachableTierAtCurrentIlvl !== undefined;
    if (maxTierRank < bestReachableTierAtMaxIlvl) {
      issuesByTargetIndex.set(index, { kind: 'tier_unavailable', ...details });
    } else {
      const minRequiredIlvl = Math.min(...family.tiers.filter(t => t.rank <= maxTierRank).map(t => t.level));
      suggestedMinIlvl = Math.max(suggestedMinIlvl ?? 0, minRequiredIlvl);
      issuesByTargetIndex.set(index, { kind: 'ilvl_too_low', minRequiredIlvl, ...details });
    }
  });
  // Raising item level above the Upgrading Forgemark cap (35) drops that +1 tier
  // boost, so the suggested target level must also cover the boosted target naturally.
  if (
    upgradedTargetMinIlvl !== undefined &&
    upgradedMarkMaxIlvl !== undefined &&
    suggestedMinIlvl !== undefined &&
    suggestedMinIlvl > upgradedMarkMaxIlvl
  ) {
    suggestedMinIlvl = Math.max(suggestedMinIlvl, upgradedTargetMinIlvl);
  }
  const kinds = new Set([...issuesByTargetIndex.values()].map(issue => issue.kind));
  // Count only reserved slots, including flexible groups and the implicit Breach craft.
  const blank = startingItem && getAffixCapacities(createBlankCraftingItem(baseName, ctx, { itemLevel, rarity: 'RARE' }));
  const requiresStartingCapacity = Boolean(blank && (
    caps.maxPrefixes - remaining.P > blank.maxPrefixes ||
    caps.maxSuffixes - remaining.S > blank.maxSuffixes ||
    caps.maxCrafted - remaining.crafted > blank.maxCrafted
  ));
  return {
    issuesByTargetIndex, suggestedMinIlvl, removalCount, canRelaxTiers, requiresStartingCapacity,
    hasUncraftable: kinds.has('uncraftable'),
    hasIlvlConflict: kinds.has('ilvl_too_low'),
    hasTierConflict: kinds.has('tier_unavailable'),
    hasCapacityOrDuplicateConflict: flexOverflow || kinds.has('duplicate') || kinds.has('over_capacity'),
    canAutoRepair: !flexOverflow && issuesByTargetIndex.size > 0,
  };
}

export function buildRepairedRouteGoal(params: RouteTargets & { strategy: RepairStrategy }) {
  const { strategy, baseName, itemLevel: original, ctx } = params;
  const originalItem = eligibleRouteStartingItem(baseName, original, params.startingItem);
  const firstDiag = diagnoseRouteTargets(params);
  const preferRelaxing = firstDiag.requiresStartingCapacity && [...firstDiag.issuesByTargetIndex.values()].every(
    issue => (issue.kind !== 'ilvl_too_low' && issue.kind !== 'tier_unavailable')
      || issue.bestReachableTierAtCurrentIlvl !== undefined,
  );
  let itemLevel = original;
  let startingItem = originalItem;
  let targets: CraftTargetAffix[] = [...params.targets];
  let relaxedCount = 0;

  // Raising iLvl past the iLvl <= 35 Upgrading Forgemark cap can newly expose the
  // previously-boosted target's natural iLvl requirement; run up to 2 passes so
  // `auto` resolves the cascading iLvl jump cleanly in one click.
  const passes = strategy === 'auto' ? 2 : 1;
  for (let pass = 0; pass < passes; pass++) {
    const diag = pass === 0 ? firstDiag : diagnoseRouteTargets({ ...params, itemLevel, targets, startingItem });
    if (pass > 0 && diag.issuesByTargetIndex.size === 0) break;
    const prevLevel = itemLevel;
    if (strategy === 'raise_ilvl') itemLevel = diag.suggestedMinIlvl ?? original;
    const nextTargets: CraftTargetAffix[] = [];
    targets.forEach((target, index) => {
      const issue = diag.issuesByTargetIndex.get(index);
      if (!issue) {
        nextTargets.push(target);
        return;
      }
      if (issue.kind !== 'ilvl_too_low' && issue.kind !== 'tier_unavailable') {
        if (strategy === 'auto' || strategy === 'remove_uncraftable') return;
        nextTargets.push(target);
        return;
      }
      if (strategy === 'auto' && !preferRelaxing && issue.minRequiredIlvl && issue.minRequiredIlvl <= AUTO_ILVL_LIMIT) {
        itemLevel = Math.max(itemLevel, issue.minRequiredIlvl);
      } else if (strategy === 'auto' || strategy === 'relax_tiers') {
        const rank = issue.bestReachableTierAtCurrentIlvl;
        if (rank !== undefined) {
          nextTargets.push({ ...target, maxTierRank: rank });
          relaxedCount++;
          return;
        }
        // No tier at this level and no realistic upgrade. Keep other goals solvable.
        if (strategy === 'auto') return;
      }
      nextTargets.push(target);
    });
    targets = nextTargets;
    if (itemLevel === prevLevel) break;
    // A level change needs a new base. Carry socket and limit requirements, never the old rolls.
    startingItem = firstDiag.requiresStartingCapacity && originalItem
      ? createRouteBase({ baseName, itemLevel, targets, startingItem: originalItem }, ctx, 'RARE')
      : undefined;
  }

  return {
    itemLevel, targets, removedCount: params.targets.length - targets.length, relaxedCount,
    ...(startingItem ? { startingItem } : {}),
    ...(itemLevel > original ? { raisedIlvlFrom: original } : {}),
  };
}

import { createBlankCraftingItem } from './itemBridge.js';
import { resolveAllEssenceConcreteMods } from './operations.js';
import { computePoolProbabilities, getAffixCapacities, resolveDesecrationTargetGroup } from './poolResolver.js';
import {
  cleanModPreview, createRouteBase, eligibleItemMarks, expandGoalTargets, resolveBreachSkillPromotion, type CraftTargetAffix,
} from './solver.js';
import type { CraftDataContext, CraftFlexibleTargetGroup, CraftingItemState, IlvlBreakpointAnalysis, IlvlOptimizationReport, MotherAffixGroup } from './types.js';

const SPECIAL_POOLS = ['desecrated', 'bloodforged', 'alloy'] as const;
type SpecialPool = typeof SPECIAL_POOLS[number];

export function analyzeOptimalItemLevels(
  baseName: string,
  currentIlvl: number,
  targets: readonly CraftTargetAffix[],
  ctx: CraftDataContext,
  opts?: {
    flexibleGroups?: readonly CraftFlexibleTargetGroup[];
    promoteSkillPlusOneViaBreach?: boolean;
    startingItem?: CraftingItemState;
  },
): IlvlOptimizationReport {
  const minBaseIlvl = Math.max(1, ctx.bases[baseName]?.req?.level ?? 1);
  // Probe at the item level cap once. Preserve craft-rule runes / limit bonuses from startingItem when present.
  const base = opts?.startingItem
    ? createRouteBase({ baseName, itemLevel: 100, targets: [], startingItem: opts.startingItem }, ctx, 'RARE')
    : createBlankCraftingItem(baseName, ctx, { rarity: 'RARE', itemLevel: 100 });
  const baseline = computePoolProbabilities(base, ctx);
  const families = [...baseline.prefixGroups, ...baseline.suffixGroups];
  const maxEligibleBaseLv = Math.max(82, minBaseIlvl, ...families.flatMap(g => g.tiers.map(t => t.mod.lv)));
  const breachRef = opts?.promoteSkillPlusOneViaBreach
    ? resolveBreachSkillPromotion(baseName, maxEligibleBaseLv, targets, ctx)
    : null;
  const expanded = expandGoalTargets({ targets, ...opts }, breachRef);
  const caps = getAffixCapacities(base);
  const boneGroup = resolveDesecrationTargetGroup(base.itemClass);
  const sides = new Set(expanded.map((t) => t.side));
  const prefixes = expanded.filter((t) => t.side === 'P').length;
  const nonFlexTargets = expanded.filter((t) => !t.groups);
  const flexCounts = new Map<string, { count: number; groups: Set<string> }>();
  for (const t of expanded) {
    if (!t.groups) continue;
    const key = `${t.side}:${t.group}:${t.groups.join(',')}:${t.maxTierRank}`;
    const entry = flexCounts.get(key) ?? { count: 0, groups: new Set(t.groups) };
    entry.count += 1;
    flexCounts.set(key, entry);
  }
  const flexValid = [...flexCounts.values()].every((f) => f.count <= f.groups.size);
  const valid = !!ctx.bases[baseName] && expanded.length > 0 && prefixes <= caps.maxPrefixes &&
    expanded.length - prefixes <= caps.maxSuffixes &&
    new Set(nonFlexTargets.map((t) => t.group)).size === nonFlexTargets.length &&
    flexValid;
  const matches = (g: MotherAffixGroup, t: typeof expanded[number]) =>
    g.side === t.side && (t.groups?.includes(g.group) ?? (g.group === t.group));
  const pollutants = families
    .filter((g) => sides.has(g.side) && !expanded.some((t) => matches(g, t)))
    .flatMap((g) => g.tiers).sort((a, b) => b.effectiveWeight - a.effectiveWeight);

  // A blank base's spawn tags are constant, so special pools can also be filtered by unlock level.
  const specialFamilies = new Map<SpecialPool, MotherAffixGroup[]>();
  function getSpecialFamilies(pool: SpecialPool) {
    let groups = specialFamilies.get(pool);
    if (!groups) {
      const report = computePoolProbabilities(base, ctx, { pool });
      groups = [...report.prefixGroups, ...report.suffixGroups];
      specialFamilies.set(pool, groups);
    }
    return groups;
  }
  const cutoffs = new Set<number>();
  let firstNaturalLevel = minBaseIlvl;
  for (const target of expanded) {
    let candidates = families.filter(g => matches(g, target));
    if (target.sourcePool ? target.sourcePool !== baseline.pool : !candidates.length) {
      candidates = SPECIAL_POOLS.filter(pool => !target.sourcePool || pool === target.sourcePool)
        .flatMap(getSpecialFamilies).filter(g => matches(g, target));
    }
    const unlocks = candidates.flatMap(g => g.tiers)
      .filter(t => t.tierRank <= target.maxTierRank).map(t => t.mod.lv);
    if (!unlocks.length) continue;
    firstNaturalLevel = Math.max(firstNaturalLevel, Math.min(...unlocks));
    for (const level of unlocks) cutoffs.add(level);
  }
  // Compare the last level before each large influx of unwanted weight.
  const unwantedWeight = new Map<number, number>();
  for (const { mod, effectiveWeight } of pollutants) {
    const level = mod.lv - 1;
    if (level >= firstNaturalLevel) unwantedWeight.set(level, (unwantedWeight.get(level) ?? 0) + effectiveWeight);
  }
  const beforePollutants = [...unwantedWeight].sort(([a, wa], [b, wb]) => wb - wa || b - a).map(([lv]) => lv);
  // Keep just the closest locked tier below the base requirement for comparison.
  const tierLevels = [...cutoffs].sort((a, b) => b - a);
  const firstLocked = tierLevels.find(lv => lv < minBaseIlvl);
  const priority = [minBaseIlvl, currentIlvl, maxEligibleBaseLv, 35, 64, firstNaturalLevel,
    ...tierLevels.filter(lv => lv >= minBaseIlvl || lv === firstLocked), ...beforePollutants];
  const levels = [...new Set(priority)].filter(lv => Number.isInteger(lv) && lv >= 1 && lv <= maxEligibleBaseLv)
    .slice(0, 12).sort((a, b) => a - b);

  const breakpoints = levels.map((itemLevel): IlvlBreakpointAnalysis => {
    if (itemLevel < minBaseIlvl) return {
      isUnlockedTierCutoff: cutoffs.has(itemLevel),
      itemLevel, feasible: false, usesUpgradingForgemark: false, targetWeightPct: 0,
      relativeEfficiencyVs82: 0, isRecommended: false, excludedPollutantCount: 0,
      excludedHighlightsEn: [], excludedHighlightsZh: [], excludedHighlightsZhTw: [],
      unlockedCheapToolsEn: [], unlockedCheapToolsZh: [], unlockedCheapToolsZhTw: [],
      noteEn: `Base requires item level ≥ ${minBaseIlvl}.`,
      noteZh: `该底材最低掉落物等为 ${minBaseIlvl}。`, noteZhTw: `該基底最低掉落物等為 ${minBaseIlvl}。`,
    };
    const state = { ...base, itemLevel };
    const report = itemLevel === maxEligibleBaseLv ? baseline : computePoolProbabilities(state, ctx);
    const groups = [...report.prefixGroups, ...report.suffixGroups];
    const marks = eligibleItemMarks(state, ctx);
    const bones = ctx.meta.bones.filter((b) => b.targetGroup === boneGroup && b.minLevel <= itemLevel &&
      itemLevel <= (b.maxItemLevel ?? Infinity));
    const upgrade = itemLevel <= 35 && marks.find((m) => m.kind === 'upgrading_forgemark');
    const cheapMark = itemLevel <= 64 && marks.find((m) => m.kind === 'forgemark' && !m.minLevel);
    const gnawed = itemLevel <= 64 && bones.find((b) => b.maxItemLevel === 64);
    const tools = [];
    if (upgrade) tools.push({
      en: `${upgrade.en} · upgrade and lock one tier above the item level limit`,
      zh: `${upgrade.zh} · 跨物等升阶锁定`, zhTw: `${upgrade.zhTw} · 跨物等升階鎖定`,
    });
    if (cheapMark) tools.push({
      en: `${cheapMark.en} · inexpensive multi-mod reforge`,
      zh: `${cheapMark.zh} · 低造价多词重铸`, zhTw: `${cheapMark.zhTw} · 低造價多詞重鑄`,
    });
    if (gnawed) tools.push({ en: gnawed.en, zh: `${gnawed.zh} · 渎灵`, zhTw: `${gnawed.zhTw} · 褻瀆` });

    let feasible = valid && (!opts?.promoteSkillPlusOneViaBreach ||
      Boolean(resolveBreachSkillPromotion(baseName, itemLevel, targets, ctx)));
    let upgradingCount = 0;
    let accepted = 0;
    const countedTierIds = new Set<string>();
    const addTierWeight = (tier: MotherAffixGroup['tiers'][number]) => {
      if (countedTierIds.has(tier.mod.id)) return;
      countedTierIds.add(tier.mod.id);
      accepted += tier.effectiveWeight;
    };
    const flexSlotNeeds = new Map<string, { need: number; target: typeof expanded[number] }>();
    let desecrated = 0;
    let crafted = 0;
    let blood = 0;
    let essence = false;
    for (const target of expanded) {
      if (target.groups) {
        const key = `${target.side}:${target.group}:${target.groups.join(',')}:${target.maxTierRank}`;
        const existing = flexSlotNeeds.get(key);
        if (existing) {
          existing.need += 1;
        } else {
          flexSlotNeeds.set(key, { need: 1, target });
        }
        continue;
      }
      const pool = target.sourcePool;
      if (!pool || pool === report.pool) {
        const family = groups.find((g) => matches(g, target));
        const best = family?.tiers[0];
        if (best && best.tierRank <= target.maxTierRank) {
          for (const tier of family!.tiers) if (tier.tierRank <= target.maxTierRank) addTierWeight(tier);
          continue;
        }
        if (upgrade && best?.tierRank === target.maxTierRank + 1 &&
            marks.some((m) => m.kind === 'upgrading_forgemark' && (!m.sideRestriction || m.sideRestriction === target.side))) {
          upgradingCount++;
          continue;
        }
        // A lower-tier essence of the same family cannot satisfy a natural tier requirement.
        if (pool || families.some(g => matches(g, target))) { feasible = false; continue; }
      }
      if (!pool || pool === 'essence') {
        const match = ctx.essences.find((e) =>
          resolveAllEssenceConcreteMods(e, state, ctx).some(
            (resolved) => resolved.side === target.side && resolved.mod.g === target.group,
          ),
        );
        if (match) {
          essence = true;
          if (match.tier === 'perfect' || match.tier === 'corrupted') crafted++;
          continue;
        }
      }
      const source = SPECIAL_POOLS.find((special) => {
        if (pool && pool !== special) return false;
        if (special === 'desecrated' && !bones.length) return false;
        if (special === 'bloodforged' && !marks.some((m) => m.kind === 'bloodmark')) return false;
        return getSpecialFamilies(special).some((g) => matches(g, target) &&
          g.tiers.some((t) => t.mod.lv <= itemLevel && t.tierRank <= target.maxTierRank));
      });
      if (source === 'desecrated') desecrated++;
      else if (source === 'bloodforged') blood++;
      else if (source === 'alloy') crafted++;
      else feasible = false;
    }
    const nonFlexGroupSet = new Set(nonFlexTargets.map((t) => `${t.side}:${t.group}`));
    for (const { need, target } of flexSlotNeeds.values()) {
      const eligibleFamilies = groups.filter((g) =>
        matches(g, target) && !nonFlexGroupSet.has(`${g.side}:${g.group}`) &&
        g.tiers.some((tier) => tier.tierRank <= target.maxTierRank),
      );
      if (eligibleFamilies.length < need) {
        feasible = false;
      } else {
        for (const family of eligibleFamilies) {
          for (const tier of family.tiers) {
            if (tier.tierRank <= target.maxTierRank) addTierWeight(tier);
          }
        }
      }
    }
    const usesUpgradingForgemark = upgradingCount === 1;
    feasible &&= upgradingCount <= 1 && desecrated <= 1 && blood <= 1 && crafted <= caps.maxCrafted;
    const total = (sides.has('P') ? report.prefixWeight : 0) + (sides.has('S') ? report.suffixWeight : 0);
    const targetWeightPct = total ? 100 * accepted / total : 0;
    const excluded = pollutants.filter((t) => t.mod.lv > itemLevel);
    const highlights = excluded.slice(0, 3).map(({ mod }) => ({ ...cleanModPreview(mod), lv: mod.lv }));
    const count = excluded.length;
    const pct = targetWeightPct.toFixed(2);
    return {
      isUnlockedTierCutoff: cutoffs.has(itemLevel),
      itemLevel, feasible, usesUpgradingForgemark, targetWeightPct, relativeEfficiencyVs82: 0,
      excludedPollutantCount: count,
      excludedHighlightsEn: highlights.map((h) => `Lv ${h.lv} · ${h.en}`),
      excludedHighlightsZh: highlights.map((h) => `${h.lv} 级 · ${h.zh}`),
      excludedHighlightsZhTw: highlights.map((h) => `${h.lv} 級 · ${h.zhTw}`),
      unlockedCheapToolsEn: tools.map((t) => t.en), unlockedCheapToolsZh: tools.map((t) => t.zh),
      unlockedCheapToolsZhTw: tools.map((t) => t.zhTw), isRecommended: false,
      noteEn: feasible ? `Natural hit weight ${pct}%. Excludes ${count} unwanted tiers vs. ilvl ${maxEligibleBaseLv}.` +
        (usesUpgradingForgemark ? ' Requires an Upgrading Forgemark.' : '') + (essence ? ' Requires an Essence.' : '')
        : 'Cannot reach all selected tiers at this item level.',
      noteZh: feasible ? `自然命中权重 ${pct}%，比物等 ${maxEligibleBaseLv} 少 ${count} 条干扰词缀。` +
        (usesUpgradingForgemark ? '需用印记跨物等升阶锁定。' : '') + (essence ? '需使用精髓。' : '')
        : '该物等无法达成全部目标阶级。',
      noteZhTw: feasible ? `自然命中權重 ${pct}%，比物等 ${maxEligibleBaseLv} 少 ${count} 條干擾詞綴。` +
        (usesUpgradingForgemark ? '需用印記跨物等升階鎖定。' : '') + (essence ? '需使用精髓。' : '')
        : '此物等無法達成全部目標階級。',
    };
  });
  // Keep the public field name while comparing against the full eligible pool.
  const reference = breakpoints.at(-1)!.targetWeightPct;
  for (const b of breakpoints) b.relativeEfficiencyVs82 = reference ? b.targetWeightPct / reference : 0;
  // On equal efficiency prefer a cheap tool's level cap, otherwise the lower level.
  const atToolCap = (b: IlvlBreakpointAnalysis) => b.unlockedCheapToolsEn.length > 0 && [35, 64].includes(b.itemLevel);
  const best = breakpoints.filter((b) => b.feasible).sort((a, b) =>
    Number(!!b.unlockedCheapToolsEn.length) - Number(!!a.unlockedCheapToolsEn.length) ||
    b.targetWeightPct - a.targetWeightPct || Number(atToolCap(b)) - Number(atToolCap(a)) || a.itemLevel - b.itemLevel)[0];
  if (best) best.isRecommended = true;
  const recommendedIlvl = best?.itemLevel ?? Math.max(currentIlvl, minBaseIlvl);
  return {
    baseName, currentIlvl, recommendedIlvl, breakpoints,
    summaryEn: best ? `Recommended item level ${recommendedIlvl}. ${best.noteEn}` : 'No tested item level meets all targets.',
    summaryZh: best ? `推荐物等 ${recommendedIlvl}。${best.noteZh}` : '所测物等均无法达成全部目标。',
    summaryZhTw: best ? `推薦物等 ${recommendedIlvl}。${best.noteZhTw}` : '所測物等均無法達成全部目標。',
  };
}

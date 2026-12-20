import { createBlankCraftingItem } from './itemBridge.js';
import { resolveEssenceConcreteMod } from './operations.js';
import { computePoolProbabilities, getAffixCapacities, resolveDesecrationTargetGroup } from './poolResolver.js';
import {
  cleanModPreview, eligibleItemMarks, expandGoalTargets, resolveBreachSkillPromotion, type CraftTargetAffix,
} from './solver.js';
import type { CraftDataContext, CraftFlexibleTargetGroup, IlvlBreakpointAnalysis, IlvlOptimizationReport, MotherAffixGroup } from './types.js';

export function analyzeOptimalItemLevels(
  baseName: string,
  currentIlvl: number,
  targets: readonly CraftTargetAffix[],
  ctx: CraftDataContext,
  opts?: {
    flexibleGroups?: readonly CraftFlexibleTargetGroup[];
    promoteSkillPlusOneViaBreach?: boolean;
  },
): IlvlOptimizationReport {
  const breachRef = opts?.promoteSkillPlusOneViaBreach
    ? resolveBreachSkillPromotion(baseName, Math.max(82, currentIlvl), targets, ctx)
    : null;
  const expanded = expandGoalTargets({ targets, ...opts }, breachRef);
  const minBaseIlvl = ctx.bases[baseName]?.req?.level ?? 1;
  const levels = [...new Set([35, 64, 72, 75, 78, 80, 82, currentIlvl, ...(minBaseIlvl > 35 && minBaseIlvl < 82 ? [minBaseIlvl] : [])])].sort((a, b) => a - b);
  const base = createBlankCraftingItem(baseName, ctx, { rarity: 'RARE' });
  const caps = getAffixCapacities(base);
  const boneGroup = resolveDesecrationTargetGroup(base.itemClass);
  const sides = new Set(expanded.map((t) => t.side));
  const prefixes = expanded.filter((t) => t.side === 'P').length;
  const valid = !!ctx.bases[baseName] && expanded.length > 0 && prefixes <= caps.maxPrefixes &&
    expanded.length - prefixes <= caps.maxSuffixes &&
    new Set(expanded.map((t) => t.group)).size === expanded.length;
  const matches = (g: MotherAffixGroup, t: typeof expanded[number]) =>
    g.side === t.side && (t.groups?.includes(g.group) ?? (g.group === t.group));
  // Explicitly probe the requested ilvl, independent of the blank item's equip-level default.
  const baseline = computePoolProbabilities({ ...base, itemLevel: 82 }, ctx);
  const pollutants = [...baseline.prefixGroups, ...baseline.suffixGroups]
    .filter((g) => sides.has(g.side) && !expanded.some((t) => matches(g, t)))
    .flatMap((g) => g.tiers).sort((a, b) => b.effectiveWeight - a.effectiveWeight);

  const breakpoints = levels.map((itemLevel): IlvlBreakpointAnalysis => {
    if (itemLevel < minBaseIlvl) return {
      itemLevel, feasible: false, usesUpgradingForgemark: false, targetWeightPct: 0,
      relativeEfficiencyVs82: 0, isRecommended: false, excludedPollutantCount: 0,
      excludedHighlightsEn: [], excludedHighlightsZh: [], excludedHighlightsZhTw: [],
      unlockedCheapToolsEn: [], unlockedCheapToolsZh: [], unlockedCheapToolsZhTw: [],
      noteEn: `Base requires item level ≥ ${minBaseIlvl}.`,
      noteZh: `该底材最低掉落物等为 ${minBaseIlvl}。`, noteZhTw: `該基底最低掉落物等為 ${minBaseIlvl}。`,
    };
    const state = { ...base, itemLevel };
    const report = itemLevel === 82 ? baseline : computePoolProbabilities(state, ctx);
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
    let desecrated = 0;
    let crafted = 0;
    let blood = 0;
    let essence = false;
    for (const target of expanded) {
      if (target.groups) {
        const weight = groups.filter((g) => matches(g, target)).flatMap((g) => g.tiers)
          .reduce((sum, tier) => sum + (tier.tierRank <= target.maxTierRank ? tier.effectiveWeight : 0), 0);
        feasible &&= weight > 0;
        accepted += weight;
        continue;
      }
      const pool = target.sourcePool;
      if (!pool || pool === report.pool) {
        const family = groups.find((g) => matches(g, target));
        const best = family?.tiers[0];
        if (best && best.tierRank <= target.maxTierRank) {
          for (const tier of family!.tiers) if (tier.tierRank <= target.maxTierRank) accepted += tier.effectiveWeight;
          continue;
        }
        if (upgrade && best?.tierRank === target.maxTierRank + 1 &&
            marks.some((m) => m.kind === 'upgrading_forgemark' && (!m.sideRestriction || m.sideRestriction === target.side))) {
          upgradingCount++;
          continue;
        }
        // A lower-tier essence of the same family cannot satisfy a natural tier requirement.
        if (family || pool) { feasible = false; continue; }
      }
      if (!pool || pool === 'essence') {
        const match = ctx.essences.find((e) => {
          const resolved = resolveEssenceConcreteMod(e, state, ctx);
          return resolved?.side === target.side && resolved.mod.g === target.group;
        });
        if (match) {
          essence = true;
          if (match.tier === 'perfect' || match.tier === 'corrupted') crafted++;
          continue;
        }
      }
      const source = (['desecrated', 'bloodforged', 'alloy'] as const).find((special) => {
        if (pool && pool !== special) return false;
        if (special === 'desecrated' && !bones.length) return false;
        if (special === 'bloodforged' && !marks.some((m) => m.kind === 'bloodmark')) return false;
        const extra = computePoolProbabilities(state, ctx, { pool: special });
        return [...extra.prefixGroups, ...extra.suffixGroups].some((g) =>
          matches(g, target) && g.tiers.some((t) => t.tierRank <= target.maxTierRank));
      });
      if (source === 'desecrated') desecrated++;
      else if (source === 'bloodforged') blood++;
      else if (source === 'alloy') crafted++;
      else feasible = false;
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
      itemLevel, feasible, usesUpgradingForgemark, targetWeightPct, relativeEfficiencyVs82: 0,
      excludedPollutantCount: count,
      excludedHighlightsEn: highlights.map((h) => `Lv ${h.lv} · ${h.en}`),
      excludedHighlightsZh: highlights.map((h) => `${h.lv} 级 · ${h.zh}`),
      excludedHighlightsZhTw: highlights.map((h) => `${h.lv} 級 · ${h.zhTw}`),
      unlockedCheapToolsEn: tools.map((t) => t.en), unlockedCheapToolsZh: tools.map((t) => t.zh),
      unlockedCheapToolsZhTw: tools.map((t) => t.zhTw), isRecommended: false,
      noteEn: feasible ? `Natural hit weight ${pct}%. Excludes ${count} unwanted tiers vs. ilvl 82.` +
        (usesUpgradingForgemark ? ' Requires an Upgrading Forgemark.' : '') + (essence ? ' Requires an Essence.' : '')
        : 'Cannot reach all selected tiers at this item level.',
      noteZh: feasible ? `自然命中权重 ${pct}%，比物等 82 少 ${count} 条干扰词缀。` +
        (usesUpgradingForgemark ? '需用印记跨物等升阶锁定。' : '') + (essence ? '需使用精髓。' : '')
        : '该物等无法达成全部目标阶级。',
      noteZhTw: feasible ? `自然命中權重 ${pct}%，比物等 82 少 ${count} 條干擾詞綴。` +
        (usesUpgradingForgemark ? '需用印記跨物等升階鎖定。' : '') + (essence ? '需使用精髓。' : '')
        : '此物等無法達成全部目標階級。',
    };
  });
  const reference = breakpoints.find((b) => b.itemLevel === 82)!.targetWeightPct;
  for (const b of breakpoints) b.relativeEfficiencyVs82 = reference ? b.targetWeightPct / reference : 0;
  // Compare low-cost tool access first, then roll efficiency. Equal scores prefer the lower level.
  const best = breakpoints.filter((b) => b.feasible).sort((a, b) =>
    Number(!!b.unlockedCheapToolsEn.length) - Number(!!a.unlockedCheapToolsEn.length) ||
    b.targetWeightPct - a.targetWeightPct || a.itemLevel - b.itemLevel)[0];
  if (best) best.isRecommended = true;
  const recommendedIlvl = best?.itemLevel ?? Math.max(currentIlvl, minBaseIlvl);
  return {
    baseName, currentIlvl, recommendedIlvl, breakpoints,
    summaryEn: best ? `Recommended item level ${recommendedIlvl}. ${best.noteEn}` : 'No tested item level meets all targets.',
    summaryZh: best ? `推荐物等 ${recommendedIlvl}。${best.noteZh}` : '所测物等均无法达成全部目标。',
    summaryZhTw: best ? `推薦物等 ${recommendedIlvl}。${best.noteZhTw}` : '所測物等均無法達成全部目標。',
  };
}

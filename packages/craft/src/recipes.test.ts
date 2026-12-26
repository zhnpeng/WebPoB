import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  registerBaseItems, registerCraftMeta, registerItemMods,
  type CompactBaseItemsPayload, type CompactItemModsPayload, type CraftMetaPayload,
} from '@webpob/data';
import {
  applyCraftAction, buildCraftDataContext, computePoolProbabilities, createBlankCraftingItem,
  getAffixCapacities, resolveEssenceConcreteMod, solveCraftingRoutes, type CraftDataContext, type CraftFormulaSlot,
} from './index.js';
import {
  POE2_CRAFT_FORMULA_RECIPES as recipes, createFormulaStarterItem, filterFormulaRecipes,
} from './recipes.js';

const read = <T>(name: string): T =>
  JSON.parse(readFileSync(new URL(`../../../apps/web/public/data/poe2-${name}.json`, import.meta.url), 'utf8'));
const bases = read<CompactBaseItemsPayload>('bases');
let ctx: CraftDataContext;
let materials: Set<string>;

beforeAll(() => {
  registerBaseItems(bases);
  registerItemMods(read<CompactItemModsPayload>('item-mods'));
  registerCraftMeta(read<CraftMetaPayload>('craft-meta'));
  const data = buildCraftDataContext();
  if (!data) throw new Error('Craft data unavailable');
  ctx = data;
  const { currencies, omens, bones, catalysts, fluxes, marks } = ctx.meta;
  materials = new Set([...currencies, ...omens, ...bones, ...catalysts, ...fluxes, ...(marks ?? [])].map(m => m.id));
});

it('covers every formula slot with distinct recipe identifiers', () => {
  const classes: Record<CraftFormulaSlot, string> = {
    Amulet: 'Amulet', Ring: 'Ring', Weapon: '', Boots: 'Boots', Helmet: 'Helmet',
    BodyArmour: 'Body Armour', Gloves: 'Gloves', Belt: 'Belt', Shield: 'Shield', Quiver: 'Quiver', Jewel: 'Jewel',
  };
  expect(recipes.length).toBeGreaterThanOrEqual(22);
  expect(new Set(recipes.map(r => r.id)).size).toBe(recipes.length);
  for (const [slot, itemClass] of Object.entries(classes)) {
    const matches = recipes.filter(r => r.slot === slot);
    expect(matches.length, slot).toBeGreaterThan(0);
    if (itemClass) expect(matches.every(r => ctx.bases[r.baseName]?.itemClass === itemClass), slot).toBe(true);
  }
});

it.each(['gloves-physical-speed-life', 'belt-life-dual-res', 'shield-block-life'])(
  'upgrades %s with its specified essence and meets every target', id => {
    const r = recipes.find(recipe => recipe.id === id)!;
    const essence = r.steps.flatMap(s => s.materialIds ?? []).find(m => m.startsWith('CurrencyGreaterEssence'))!;
    const result = applyCraftAction(createFormulaStarterItem(r, ctx), { kind: 'essence', id: essence }, [], ctx, () => 0.5);
    expect(result.ok).toBe(true);
    const { prefixes, suffixes } = result.nextState;
    for (const t of r.plannerTargets) {
      expect([...prefixes, ...suffixes].some(a => a.side === t.side && a.group === t.group && (a.tierRank ?? Infinity) <= t.maxTierRank)).toBe(true);
    }
  },
);

describe.each(recipes)('$id', r => {
  const { baseName, recommendedIlvl: itemLevel } = r;

  it('creates a legal starter at the requested ilvl with base-relative tier ranks', () => {
    expect(bases.bases[baseName]).toBeDefined();
    expect(ctx.bases[baseName]).toBeDefined();
    expect(bases.bases[baseName]?.rq?.[0] ?? 0).toBeLessThanOrEqual(itemLevel);
    expect(itemLevel).toBeGreaterThanOrEqual(r.ilvlRange[0]);
    expect(itemLevel).toBeLessThanOrEqual(r.ilvlRange[1]);
    const item = createFormulaStarterItem(r, ctx);
    expect(item).toMatchObject({
      baseName, itemLevel, rarity: r.starterRarity, socketCount: r.starterSockets ?? 0, runes: r.starterRunes ?? [],
    });
    const caps = getAffixCapacities(item);
    expect(item.prefixes.length).toBeLessThanOrEqual(caps.maxPrefixes);
    expect(item.suffixes.length).toBeLessThanOrEqual(caps.maxSuffixes);
    const affixes = [...item.prefixes, ...item.suffixes];
    expect(affixes).toHaveLength(r.starterMods.length);
    expect(new Set(affixes.map(a => a.group)).size).toBe(affixes.length);
    for (const spec of r.starterMods) {
      const mod = ctx.modById.get(spec.modId);
      expect(mod?.t).toBe(spec.side);
      expect(mod?.lv).toBeLessThanOrEqual(itemLevel);
      const affix = affixes.find(a => a.modId === spec.modId);
      expect(affix).toMatchObject(spec);
      const pool = computePoolProbabilities(item, ctx, { excludeUid: affix?.uid });
      const group = [...pool.prefixGroups, ...pool.suffixGroups].find(g => g.group === mod?.g && g.side === spec.side);
      expect(group?.tiers.find(t => t.mod.id === spec.modId)?.tierRank).toEqual(affix?.tierRank);
      expect(affix?.tierRank).toBeGreaterThan(0);
    }
  });

  it('has reachable affix groups and a feasible route', () => {
    const blank = createBlankCraftingItem(baseName, ctx, { rarity: 'RARE', itemLevel });
    const pool = computePoolProbabilities({ ...blank, itemLevel }, ctx);
    expect(r.plannerTargets.length).toBeGreaterThan(0);
    for (const t of r.plannerTargets) {
      if (t.sourcePool === 'essence') {
        const available = ctx.essences.some(essence => {
          const resolved = resolveEssenceConcreteMod(essence, blank, ctx);
          return resolved?.side === t.side && resolved.mod.g === t.group;
        });
        expect(available, t.group).toBe(true);
        continue;
      }
      expect(ctx.mods.some(m => m.t === t.side && m.g === t.group)).toBe(true);
      const group = [...pool.prefixGroups, ...pool.suffixGroups].find(g => g.group === t.group && g.side === t.side);
      const upgradeAllowance = itemLevel <= 35 ? 1 : 0;
      expect(group?.tiers.some(tier => tier.tierRank <= t.maxTierRank + upgradeAllowance), t.group).toBe(true);
    }
    const result = solveCraftingRoutes({
      baseName,
      itemLevel,
      targets: r.plannerTargets,
      ...(r.promoteSkillPlusOneViaBreach ? { promoteSkillPlusOneViaBreach: true } : {}),
    }, ctx);
    expect(result.feasible, result.infeasibleReasonEn).toBe(true);
    if (r.promoteSkillPlusOneViaBreach) {
      expect(result.routes[0]?.policy.targetMeta.some(tm => tm.target.group === 'LocalMaximumQuality')).toBe(true);
    }
  });

  it('resolves materials and supplies complete, clean translations', () => {
    expect(r.steps.length).toBeGreaterThan(0);
    for (const [i, step] of r.steps.entries()) {
      expect(step.stepNo).toBe(i + 1);
      for (const id of step.materialIds ?? []) {
        if (id.startsWith('alloy:')) expect(ctx.modById.get(id.slice(6))?.p).toBe('alloy');
        else expect(materials.has(id) || ctx.essenceById.has(id), id).toBe(true);
      }
    }
    for (const lang of ['En', 'Zh', 'ZhTw'] as const) {
      const warnings = r[`stopLossWarnings${lang}`];
      expect(warnings.length).toBeGreaterThan(0);
      expect(warnings).toHaveLength(r.stopLossWarningsEn.length);
      const copy = [r[`title${lang}`], r[`summary${lang}`], r[`applicableBuilds${lang}`],
        r[`startingBaseGuide${lang}`], r[`estimatedCost${lang}`], ...warnings];
      for (const s of r.steps) {
        copy.push(s[`title${lang}`], s[`detail${lang}`]);
        if (s.branchNoteEn || s.branchNoteZh || s.branchNoteZhTw) copy.push(s[`branchNote${lang}`] ?? '');
      }
      for (const line of copy) expect(line.trim()).toMatch(lang === 'En' ? /[a-z]/i : /\p{Script=Han}/u);
      if (lang === 'Zh') expect(copy.join(' ')).not.toMatch(/亵渎|破裂石|分裂石|纯黄之金|里斯瓦血瓶|埃德拉血瓶/);
      if (lang === 'ZhTw') expect(copy.join(' ')).not.toContain('三选一');
    }
    expect(JSON.stringify(r)).not.toMatch(/\[[^\]]*\|[^\]]*\]|BV[1][a-z0-9]+|https?:|@|视频|作者|up主|creator|频道|頻道/i);
  });
});

it('uses Traditional Chinese for the immunity choice on energy shield boots', () => {
  const boots = recipes.find(r => r.id === 'boots-es-35ms-bloodmark')!;
  expect(boots.steps.find(step => step.phase === 'mark')?.detailZhTw).toContain('重鑄台三選一');
});

it('converts the Aldur crossbow starter from T1 cold to T1 fire and locks the rune', () => {
  const recipe = recipes.find(r => r.id === 'weapon-crossbow-aldur-fire')!;
  const starter = createFormulaStarterItem(recipe, ctx);
  const result = applyCraftAction(starter, { kind: 'socket_rune', runeName: 'Passion of Aldur' }, [], ctx, () => 0.5);
  expect(result.ok).toBe(true);
  expect(result.removedAffixes).toMatchObject([{ group: 'LocalColdDamage', tierRank: 1 }]);
  expect(result.addedAffixes).toMatchObject([{ group: 'LocalFireDamage', tierRank: 1 }]);
  expect(result.nextState.lockedRunes).toContain('Passion of Aldur');
  expect(recipe.plannerTargets.map(t => t.group)).toEqual([
    'LocalFireDamage', 'IncreasedWeaponElementalDamagePercent', 'LocalCriticalStrikeMultiplier',
  ]);
});

it('plans the 60% Breach Ring with an essence quality prefix and two resistances', () => {
  const recipe = recipes.find(r => r.id === 'ring-breach-60q-ward-alloy')!;
  const { baseName, recommendedIlvl: itemLevel, plannerTargets: targets } = recipe;
  expect(targets).toContainEqual({ side: 'P', group: 'LocalMaximumQuality', maxTierRank: 1, sourcePool: 'essence' });
  expect(targets.filter(t => t.side === 'S').map(t => t.group)).toEqual(['ColdResistance', 'FireResistance']);
  const result = solveCraftingRoutes({ baseName, itemLevel, targets }, ctx);
  expect(result.feasible, result.infeasibleReasonEn).toBe(true);
});

it('copies socketed starter runes without mutating the recipe', () => {
  const r = recipes.find(r => r.baseName === 'Claymore')!;
  const starterRunes = ["Astrid's Creativity"];
  const item = createFormulaStarterItem({ ...r, starterRunes }, ctx);
  expect(item.runes).toEqual(starterRunes);
  expect(item.runes).not.toBe(starterRunes);
});

it('combines slot, budget and build filters and distinguishes universal builds from no filter', () => {
  expect(filterFormulaRecipes(recipes, { slot: 'ALL', archetype: 'ALL', budget: 'ALL', query: '  ' })).toEqual(recipes);
  expect(filterFormulaRecipes(recipes, { archetype: 'all' })).toHaveLength(5);
  expect(filterFormulaRecipes(recipes, { slot: 'Weapon', archetype: 'melee' })).toHaveLength(2);
  expect(filterFormulaRecipes(recipes, { slot: 'Weapon', archetype: 'melee', budget: 'endgame' }).map(r => r.baseName)).toEqual(['Claymore']);
  expect(filterFormulaRecipes(recipes, { slot: 'Helmet', budget: 'endgame' })).toHaveLength(0);
});

it.each(['  WARMONGER   poison ', '追猎者', '追獵者', '尋戰之弓'])('searches across locales for %s', query => {
  expect(filterFormulaRecipes(recipes, { query }).map(r => r.id)).toEqual(['weapon-bow-poison-fire-endgame']);
});

import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  registerBaseItems, registerCraftMeta, registerItemMods,
  type CompactBaseItemsPayload, type CompactItemModsPayload, type CraftMetaPayload, type LocaleOverlayPack,
} from '@webpob/data';
import {
  adviseLiveNextStep, applyCraftAction, buildCraftDataContext, computePoolProbabilities, createBlankCraftingItem,
  exportCraftingItemToCore, extractTargetsFromItemState, getAffixCapacities, resolveEssenceConcreteMod, solveCraftingRoutes, validateCraftAction,
  type CraftActionPayload, type CraftDataContext, type CraftFormulaSlot, type CraftingItemState,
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
  expect(recipes).toHaveLength(33);
  expect(new Set(recipes.map(r => r.id)).size).toBe(recipes.length);
  for (const [slot, itemClass] of Object.entries(classes)) {
    const matches = recipes.filter(r => r.slot === slot);
    expect(matches.length, slot).toBeGreaterThan(0);
    if (itemClass) {
      const allowed = slot === 'Shield' ? ['Shield', 'Focus'] : [itemClass];
      for (const r of matches) expect(allowed, r.id).toContain(ctx.bases[r.baseName]?.itemClass);
    }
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
      const source = t.sourcePool ? computePoolProbabilities(blank, ctx, { pool: t.sourcePool }) : pool;
      const group = [...source.prefixGroups, ...source.suffixGroups].find(g => g.group === t.group && g.side === t.side);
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

function perform(item: CraftingItemState, action: CraftActionPayload, omens: string[] = []) {
  const result = applyCraftAction(item, action, omens, ctx, () => 0);
  expect(result.ok, result.validation.reasonEn).toBe(true);
  return result.nextState;
}

it.each([
  ['weapon-trap-phys-cooldown-10', 'GlobalTrapSkillGemLevelWeapon5', 'LocalAddedPhysicalDamageTwoHand7', 'TrapAdditionalCooldown'],
  ['weapon-bow-budget-phys-liege', 'LocalIncreasedPhysicalDamagePercent7', 'LocalAddedPhysicalDamage7', 'CompanionAndLocalAttackSpeed'],
] as const)('executes the physical upgrade and three-choice reveal for %s', (id, starter, flat, reveal) => {
  const r = recipes.find(recipe => recipe.id === id)!;
  const item = createFormulaStarterItem(r, ctx);
  expect([...item.prefixes, ...item.suffixes].some(a => a.modId === starter)).toBe(true);
  let state = perform(item, { kind: 'essence', id: r.steps[0]!.materialIds![0]! });
  expect(state.prefixes[1]).toMatchObject({ modId: flat, tierRank: 3 });
  if (item.itemClass === 'Bow') {
    state = perform(state, { kind: 'currency', id: 'ExaltedOrb' }, ['OmenofDextralExaltation']);
    state = perform(state, { kind: 'currency', id: 'PerfectExaltedOrb' }, ['OmenofSinistralExaltation']);
    state = perform(state, { kind: 'essence', id: 'CurrencyPerfectEssenceAttack' }, ['OmenofDextralCrystallisation']);
    expect(state.suffixes[0]?.enLines).toContain('+2 to Level of all Attack Skills');
  } else {
    expect(r.plannerTargets).toContainEqual({ side: 'S', group: 'TrapCooldownRecoveryWeapon', maxTierRank: 1 });
  }
  const ids = r.steps.find(s => s.phase === 'desecrate')!.materialIds!;
  state = perform(state, { kind: 'bone', id: 'PreservedJawbone' }, ids.filter(m => m.startsWith('Omen')));
  const choices = perform(state, { kind: 'reveal' }).pendingDesecration!.revealedChoices!;
  expect(choices).toHaveLength(3);
  expect(choices.map(a => a.group)).toContain(reveal);
  expect(r.plannerTargets).toContainEqual(expect.objectContaining({ group: reveal, sourcePool: 'desecrated' }));
});

it.each([
  ['focus-es-spell-eldra-10', 'GlobalSpellGemsLevelFociPrefix1', 'FocusMoreSpellDamage'],
  ['body-es-spirit-eldra-endgame', 'LocalIncreasedEnergyShield11', 'BaseSpirit'],
])('resolves the defence essence and keeps the last prefix available on %s', (id, first, group) => {
  const r = recipes.find(recipe => recipe.id === id)!;
  const starter = createFormulaStarterItem(r, ctx);
  const essence = ctx.essenceById.get(r.steps[0]!.materialIds![0]!)!;
  const item = perform(starter, { kind: 'essence', id: essence.id });
  expect(item.prefixes).toMatchObject([{ modId: first, tierRank: 1 }, { group: 'LocalIncreasedEnergyShieldPercent' }]);
  const es = resolveEssenceConcreteMod(essence, starter, ctx)!.mod;
  expect(r.plannerTargets.find(t => t.sourcePool === 'essence')).toMatchObject({
    group: es.g, sampleEn: es.s[0], sampleZh: es.sz?.[0], sampleZhTw: es.stw?.[0],
  });
  const pool = computePoolProbabilities(item, ctx, { pool: 'desecrated', minLevel: 40 });
  expect(pool.prefixGroups.map(g => g.group)).toContain(group);
  expect(r.plannerTargets.map(t => t.group)).toContain(group);
});

it.each([
  ['belt-sevira-bloodmark-endgame', 'ConquerorsReforgeVampireJewellery', 'ConquerorsBeltMagebloodLegacy1'],
  ['amulet-sevira-skill-endgame', 'ConquerorsReforgeVampireJewellery', 'ConquerorsAmuletUnleash1'],
  ['gloves-melee-plus2-eldra-endgame', 'ConquerorsReforgeEzomyte', 'ConquerorsGlovesCriticalCullingStrike1'],
])('tests the weakest suffix before prefix investment on %s', (id, mark, modId) => {
  const r = recipes.find(recipe => recipe.id === id)!;
  expect(r.steps[0]).toMatchObject({ phase: 'mark', materialIds: [mark] });
  const starter = createFormulaStarterItem(r, ctx);
  const targetUid = starter.suffixes.find(a => a.modId === 'FireResist1')!.uid;
  const marked = perform(starter, { kind: 'mark', id: mark, targetUid });
  expect(r.plannerTargets).toContainEqual({ side: 'S', group: ctx.modById.get(modId)!.g, sourcePool: 'bloodforged', maxTierRank: 1 });
  const done = perform(marked, { kind: 'reforge_marks' });
  expect(done.suffixes.some(a => a.isBloodforged && a.isFractured)).toBe(true);
  if (r.slot === 'Gloves') {
    expect(done.suffixes.map(a => a.modId)).toEqual(expect.arrayContaining(['GlobalMeleeSkillGemLevel2', 'IncreasedAttackSpeed4']));
  }
});

it('keeps two T1 shield prefixes on the tiara and opens its socket before corruption', () => {
  const r = recipes.find(recipe => recipe.id === 'helmet-es-corrupt-endgame')!;
  const item = createFormulaStarterItem(r, ctx);
  expect(item.prefixes.map(a => a.tierRank)).toEqual([1, 1]);
  expect(r.steps.at(-1)?.materialIds).toEqual(['ArtificersOrb', 'CurrencyCorrupt', 'ArchitectsOrb']);
  expect(perform(item, { kind: 'currency', id: 'ArtificersOrb' }).socketCount).toBe(item.socketLimit);
});

it('separates a +4 minion fracture from the Iron branch on the sceptre', () => {
  const r = recipes.find(recipe => recipe.id === 'weapon-sceptre-endgame-plus4-minion')!;
  const item = createFormulaStarterItem(r, ctx);
  const mark = { kind: 'mark', id: 'ConquerorsReforgeWeapon', targetUid: item.suffixes[0]!.uid } as const;
  expect(validateCraftAction(item, mark, [], ctx).valid).toBe(true);
  const locked = perform(item, { kind: 'currency', id: 'FracturingOrb' });
  expect(locked.prefixes[0]).toMatchObject({ modId: 'GlobalMinionSpellSkillGemLevelWeaponPrefix4', isFractured: true });
  expect(validateCraftAction(locked, mark, [], ctx).reasonCode).toBe('already_fractured');
});

it('batch-reforges the quiver without sacrificing +1 projectile skills or T1 critical chance', () => {
  const r = recipes.find(recipe => recipe.id === 'quiver-proj-crit-forgemark-endgame')!;
  const item = createFormulaStarterItem(r, ctx);
  expect(r.plannerTargets.filter(t => t.side === 'S').map(t => t.group)).toEqual([
    'GlobalIncreaseProjectileSkillGemLevel', 'AttackCriticalStrikeChance', 'AttackCriticalStrikeMultiplier',
  ]);
  const first = perform(item, { kind: 'mark', id: 'ConquerorsReforgeWeapon', targetUid: item.prefixes[1]!.uid });
  const second = perform(first, { kind: 'mark', id: 'ConquerorsReforgeWeaponHigh', targetUid: item.suffixes[2]!.uid });
  const done = perform(second, { kind: 'reforge_marks' });
  expect(done.suffixes.map(a => a.modId)).toEqual(expect.arrayContaining(['GlobalProjectileSkillGemLevel1', 'AttackCriticalStrikeChance6']));
});

it('finishes the four-mod Sapphire with Raw Bloodstone when Sevira has no jewel pool', () => {
  const r = recipes.find(recipe => recipe.id === 'jewel-sevira-bloodstone-endgame')!;
  let item = perform(createFormulaStarterItem(r, ctx), { kind: 'currency', id: 'RegalOrb' });
  item = perform(item, { kind: 'catalyst', id: 'CurrencyJewelQualityCaster' });
  item = perform(item, { kind: 'currency', id: 'ExaltedOrb' }, ['OmenofCatalysingExaltation']);
  expect(item.catalystQuality).toBe(0);
  expect(item.prefixes).toHaveLength(2);
  expect(item.suffixes).toHaveLength(2);
  const targetUid = item.suffixes[1]!.uid;
  const [raw, sevira] = r.steps.at(-1)!.materialIds!;
  expect(validateCraftAction(item, { kind: 'mark', id: sevira!, targetUid }, [], ctx).reasonCode).toBe('no_mark_pool');
  const marked = perform(item, { kind: 'mark', id: raw!, targetUid });
  expect(perform(marked, { kind: 'reforge_marks' }).suffixes.some(a => a.isFractured)).toBe(true);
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
  expect(filterFormulaRecipes(recipes, { archetype: 'all' })).toHaveLength(6);
  expect(filterFormulaRecipes(recipes, { slot: 'Weapon', archetype: 'melee' })).toHaveLength(3);
  expect(filterFormulaRecipes(recipes, { slot: 'Weapon', archetype: 'melee', budget: 'endgame' }).map(r => r.baseName)).toEqual(['Claymore', 'Heavy Trap']);
  expect(filterFormulaRecipes(recipes, { slot: 'Helmet', budget: 'endgame' }).map(r => r.baseName)).toEqual(['Ancestral Tiara']);
});

it('finds every recipe by its English and shipped Chinese base names', () => {
  const tw = read<LocaleOverlayPack>('i18n-zh-TW');
  for (const recipe of recipes) {
    const { baseName, id } = recipe;
    const localized = [bases.bases[baseName]?.zh, tw.bases[baseName]];
    for (const query of [baseName, ...localized]) {
      expect(query, id).toBeTruthy();
      expect(filterFormulaRecipes(recipes, { query }), `${id} / ${query}`).toContain(recipe);
    }
    expect(recipe.tags, id).toEqual(expect.arrayContaining(localized));
  }
});

it.each(['  WARMONGER   poison ', '追猎者', '追獵者', '尋戰之弓'])('searches across locales for %s', query => {
  expect(filterFormulaRecipes(recipes, { query }).map(r => r.id)).toEqual(['weapon-bow-poison-fire-endgame']);
});

it('solves Eldra Focus and Vile Robe ES targets with Greater Enhancement rather than Lesser and advances live advice cleanly', () => {
  for (const id of ['focus-es-spell-eldra-10', 'body-es-spirit-eldra-endgame']) {
    const r = recipes.find(recipe => recipe.id === id)!;
    const goal = {
      baseName: r.baseName,
      itemLevel: r.recommendedIlvl,
      targets: r.plannerTargets,
    };
    const report = solveCraftingRoutes(goal, ctx);
    expect(report.feasible, `${id}: ${report.infeasibleReasonEn}`).toBe(true);
    const materialsUsed = report.routes.flatMap(route =>
      route.steps.flatMap(step => Object.keys(step.actionSpec.materialsPerAttempt)),
    );
    expect(materialsUsed, id).toContain('CurrencyGreaterEssenceDefences');
    expect(materialsUsed, id).not.toContain('CurrencyLesserEssenceDefences');

    // Applying Greater Enhancement on the Magic starter must match target 1 (ES essence)
    // in live guided advice and continue the route instead of recommending reset_base.
    const starter = createFormulaStarterItem(r, ctx);
    const afterGreater = perform(starter, { kind: 'essence', id: 'CurrencyGreaterEssenceDefences' });
    const greaterEs = afterGreater.prefixes.find(a => a.group === 'LocalIncreasedEnergyShieldPercent')!;
    expect(greaterEs.tierRank, id).toBe(1);
    const advice = adviseLiveNextStep(afterGreater, report.routes[0]!, goal, ctx);
    expect(advice.matchedTargetIndices, id).toContain(1);
    expect(advice.recommendedSpec?.kind, id).not.toBe('reset_base');

    // Negative controls: Lesser (T3) and Normal (T2) Enhancement must NOT satisfy T1 essence ES,
    // and must carry T3 / T2 ranks in both the item affix and reverse-extracted goals.
    const afterNormal = perform(starter, { kind: 'essence', id: 'CurrencyEssenceDefences' });
    const normalEs = afterNormal.prefixes.find(a => a.group === 'LocalIncreasedEnergyShieldPercent')!;
    expect(normalEs.tierRank, `${id} normal`).toBe(2);
    expect(adviseLiveNextStep(afterNormal, report.routes[0]!, goal, ctx).matchedTargetIndices, `${id} normal`).not.toContain(1);
    expect(extractTargetsFromItemState(afterNormal, ctx).find(t => t.group === 'LocalIncreasedEnergyShieldPercent')).toMatchObject({
      maxTierRank: 2,
      sourcePool: 'essence',
    });

    const afterLesser = perform(starter, { kind: 'essence', id: 'CurrencyLesserEssenceDefences' });
    const lesserEs = afterLesser.prefixes.find(a => a.group === 'LocalIncreasedEnergyShieldPercent')!;
    expect(lesserEs.tierRank, `${id} lesser`).toBe(3);
    expect(adviseLiveNextStep(afterLesser, report.routes[0]!, goal, ctx).matchedTargetIndices, `${id} lesser`).not.toContain(1);
    expect(extractTargetsFromItemState(afterLesser, ctx).find(t => t.group === 'LocalIncreasedEnergyShieldPercent')).toMatchObject({
      maxTierRank: 3,
      sourcePool: 'essence',
    });
  }
});

it('keeps Sevira amulet outcomes vampire-only and bow Perfect Essence of Battle at +2', () => {
  const sevira = recipes.find(r => r.id === 'amulet-sevira-skill-endgame')!;
  expect(sevira.steps[0]?.detailEn).toContain('Unleash');
  expect(sevira.steps[0]?.detailEn).toContain('Impurity');
  expect(sevira.steps[0]?.detailEn).not.toMatch(/Spellslinger|Sigil of Power|Warcry/);
  expect(sevira.steps[0]?.branchNoteEn).toContain('Rithva');
  const warmonger = recipes.find(r => r.id === 'weapon-bow-poison-fire-endgame')!;
  const battleStep = warmonger.steps.find(s => s.materialIds?.includes('CurrencyPerfectEssenceAttack'))!;
  expect(battleStep.titleEn).toContain('+2');
  expect(battleStep.detailEn).toContain('+2');
  expect(battleStep.detailEn).not.toContain('+3');
});

it('exports base weaponStats on non-Unique Obliterator Bow and Heavy Trap starters', () => {
  for (const id of ['weapon-bow-budget-phys-liege', 'weapon-trap-phys-cooldown-10']) {
    const r = recipes.find(recipe => recipe.id === id)!;
    const core = exportCraftingItemToCore(createFormulaStarterItem(r, ctx));
    expect(core.localStatsPrecomputed).toBe(false);
    expect(core.weaponStats?.physicalMax).toBeGreaterThan(0);
    expect(core.weaponStats?.attacksPerSecond).toBeGreaterThan(0);
  }
});

import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { registerBaseItems, registerCraftMeta, registerItemMods, registerUniques, type CompactItemModEntry } from '@webpob/data';
import {
  adviseLiveNextStep, applyCraftAction, buildCraftDataContext, computePoolProbabilities, createBlankCraftingItem,
  createUniqueCraftingItem, DEFAULT_CRAFT_PRICES, executeHinekoraOutcome, executeRecombine, instantiateRolledMod,
  previewHinekoraOutcomes, previewRecombine, resolveCalibratedWeight, simulateCraftRouteTrials, solveCraftingRoutes,
  validateCraftAction, type CraftDataContext, type CraftRouteGoal, type RecombineInput,
} from '../index.js';

let ctx: CraftDataContext;
const base = { baseName: 'Crimson Amulet', itemLevel: 82 };
const currency = (id: string) => ({ kind: 'currency', id } as const);
const target = (group: string, side: 'P' | 'S' = 'P') => ({ group, side, maxTierRank: 1 });
const mod = (id: string, t: 'P' | 'S' = 'P', lv = 70, weight = 1000): CompactItemModEntry =>
  ({ id, p: 'item', t, lv, g: id, w: { default: weight }, s: ['+(5-10) to maximum Life'] });
const read = (name: string) => JSON.parse(readFileSync(
  new URL('../../../../apps/web/public/data/poe2-' + name + '.json', import.meta.url), 'utf8'));
beforeAll(() => {
  registerBaseItems(read('bases'));
  registerCraftMeta(read('craft-meta'));
  registerItemMods(read('item-mods'));
  registerUniques(read('uniques'));
  ctx = buildCraftDataContext()!;
});
function tiny(mods: CompactItemModEntry[]): CraftDataContext {
  return { ...ctx, mods, modById: new Map(mods.map(m => [m.id, m])), modsByPool: undefined,
    essences: [], essenceById: new Map(), meta: { ...ctx.meta, familyWeights: {}, modWeights: {},
      marks: [], bones: [], catalysts: [], fluxes: [] } };
}
const prices = (materials: Record<string, number>) => ({ ...DEFAULT_CRAFT_PRICES,
  whiteBaseCost: 200, materials: { ...DEFAULT_CRAFT_PRICES.materials, ...materials } });
const rare = (baseName = base.baseName) => createBlankCraftingItem(baseName, ctx, { itemLevel: 82, rarity: 'RARE' });
const rolled = (m: CompactItemModEntry) => instantiateRolledMod(m, m.t === 'S' ? 'S' : 'P', () => 0.5, { tierRank: 1 });

describe('1.0.1 spawn data', () => {
  it('uses only active IDs and the corresponding legacy or sibling weight in all 57 mappings', () => {
    const pairs: Array<[string, string]> = [];
    const series = (dest: string, source: string, n: number) => {
      for (let i = 1; i <= n; i++) pairs.push([dest + i, source + i]);
    };
    series('LocalIncreasedCriticalStrikeChance', 'LocalCriticalStrikeChance', 6);
    series('MoreSpellDamageOnWeapon', 'SpellDamageOnWeapon', 7);
    pairs.push(['MoreSpellDamageOnWeapon8', 'SpellDamageOnWeapon8_']);
    series('MoreSpellDamageOnTwoHandWeapon', 'SpellDamageOnTwoHandWeapon', 8);
    for (const suffix of ['Weapon', 'TwoHandWeapon'])
      series('MoreSpellDamageAndManaOn' + suffix, 'SpellDamageAndManaOn' + suffix, 7);
    series('MoreSpellDamageOnFocus', 'SpellDamageOnWeapon', 5);
    series('MinionLifeRing', 'MinionLife', 6);
    series('MarksmanInfluenceChanceToPierce', 'ArrowPierceChance', 2);
    for (const id of ['ProjectileSpeed1', 'ProjectileSpeed2', ...[1, 2, 3].map(i => 'MarksmanInfluenceProjectileSpeed' + i)])
      pairs.push([id, 'ProjectileSpeed3']);
    pairs.push(['AdditionalAmmo1', 'AdditionalAmmo2'], ['AdditionalArrowChanceQuiver1', 'AdditionalArrowChance1'],
      ['AdditionalArrowChanceQuiver2', 'AdditionalArrowChance4']);
    expect(new Set(pairs.map(([id]) => id)).size).toBe(57);
    for (const [id, source] of pairs) {
      const entry = ctx.modById.get(id)!;
      expect(entry.p).toBe('item');
      expect(entry.wk?.some(([, value]) => value > 0), id).toBe(true);
      expect(ctx.meta.modWeights![source]).toBeGreaterThan(0);
      expect(ctx.meta.modWeights![id], id).toBeUndefined();
      expect(ctx.meta.inferredModWeights![id], id).toEqual(ctx.meta.modWeights![source]);
      expect(resolveCalibratedWeight(entry, 1, ctx).confidence).toBe('trade_estimated');
    }
    for (const tag of ['destruction', 'trap', 'cannon', 'genesis_tree_minion']) {
      const fresh = ctx.mods.filter(m => m.p === 'item' && m.w[tag] && !ctx.meta.modWeights![m.id] &&
        !ctx.meta.inferredModWeights?.[m.id] && Object.keys(m.w).length === 1);
      expect(fresh.length, tag).toBeGreaterThan(0);
      for (const m of fresh) expect(resolveCalibratedWeight(m, 1, ctx).confidence, m.id).toBe('unverified_1_0');
    }
  });

  it('keeps only baseline groups present in the regular item catalog', () => {
    const source = readFileSync(new URL('../poolResolver.ts', import.meta.url), 'utf8');
    const baseline = source.split('VERIFIED_BASELINE_1000_GROUPS = new Set([')[1]!.split(']);')[0]!;
    const groups = Array.from(baseline.matchAll(/'([^']+)'/g), m => m[1]!);
    expect(groups).toHaveLength(26);
    for (const group of groups) expect(ctx.mods.some(m => m.g === group && m.p === 'item'), group).toBe(true);
  });

  it.each([['poe2', 87], ['poe1', 1]] as const)('prioritizes ordered raw weights in %s', (game, value) => {
    const data = tiny([{ ...mod('A'), wk: [['amulet', value], ['default', 0]] }]);
    data.meta.game = game;
    data.meta.modWeights = { A: 900 };
    expect(computePoolProbabilities(rare(), data).prefixGroups[0]!.tiers[0])
      .toMatchObject({ baseWeight: value, confidence: 'ggg_exact' });
  });

  it('preserves accessory exclusions and finds all 36 Breach mods through either query', () => {
    const expected = ctx.mods.filter(m => m.w.breach_desecration).map(m => m.id);
    expect(expected).toHaveLength(36);
    for (const options of [{ includeBreachDesecration: true }, { requiredDesecrationTag: 'breach_desecration' }]) {
      const found = ['Gold Ring', 'Crimson Amulet', 'Heavy Belt'].flatMap(name => {
        const report = computePoolProbabilities(rare(name), ctx, { pool: 'desecrated', ...options });
        return [...report.prefixGroups, ...report.suffixGroups].flatMap(g => g.tiers.map(t => t.mod.id))
          .filter(id => expected.includes(id));
      });
      expect(found.sort()).toEqual([...expected].sort());
    }
  });
});

describe('endgame materials', () => {
  const unique = { en: 'Test Bow', b: 'Warmonger Bow', s: 'Weapon 1', e: ['+10 to Strength'], er: ['+(5-15) to Strength'] };
  it('only chances eligible Normal bases, rolls the Unique, preserves investment and destroys on failure', () => {
    const data = { ...ctx, uniques: [unique] };
    const item = { ...rare(unique.b), rarity: 'NORMAL' as const, quality: 19, socketCount: 1, runes: ['Perfect Iron Rune'] };
    const action = currency('OrbofChance');
    const hit = applyCraftAction(item, action, [], data, () => 0);
    expect(hit.nextState).toMatchObject({ rarity: 'UNIQUE', uniqueName: unique.en, quality: 19, itemLevel: 82,
      socketCount: 1, runes: item.runes });
    expect(hit.logEn).toContain('25%');
    const miss = applyCraftAction(item, action, [], data, () => 0.25);
    expect(miss.nextState.destroyed).toBe(true);
    for (const result of [hit, miss]) expect(result.consumedMaterials).toEqual({ OrbofChance: 1 });
    for (const state of [rare(unique.b), { ...item, rarity: 'MAGIC' as const }, hit.nextState, miss.nextState,
      { ...item, baseName: 'Gold Ring' }, { ...item, sanctified: true }, { ...item, corrupted: true }])
      expect(validateCraftAction(state, action, [], data).valid).toBe(false);
    for (const flag of [{ bossOnly: true }, { questOnly: true }, { chanceable: false }])
      expect(validateCraftAction(item, action, [], { ...ctx, uniques: [{ ...unique, ...flag }] }).valid).toBe(false);
    for (const entry of [ctx.meta.currencies.find(c => c.id === 'OrbofChance')!, ctx.meta.omens.find(o => o.luckyRecombine)!])
      for (const str of [entry.zh, entry.zhTw, entry.descZh, entry.descZhTw]) expect(str).toMatch(/\p{Script=Han}/u);
  });

  it('replays both corruptions, sanctification and cultivation and charges one Lock only on execution', () => {
    const entry = { ...unique, cultivated: { mods: ['UniqueMutatedMana'] } };
    const data = { ...tiny([{ ...mod('UniqueMutatedMana'), p: 'cultivated', t: 'E' }]), uniques: [entry] };
    const item = rare(unique.b);
    item.prefixes.push(rolled(mod('A')));
    const vaal = { ...createUniqueCraftingItem(entry, data), corrupted: true };
    const paths = previewHinekoraOutcomes(item, data, 81);
    expect(paths).toHaveLength(14);
    expect(paths.find(o => o.actionId === 'vaal_cultivate')!.valid).toBe(false);
    for (const [id, original, materials] of [
      ['double_corrupt', item, { ArchitectsOrb: 1 }], ['sanctify', item, { OmenofSanctification: 1, DivineOrb: 1 }],
      ['vaal_cultivate', vaal, { VaalCultivationOrb: 1 }],
    ] as const) {
      const path = previewHinekoraOutcomes(original, data, 81).find(o => o.actionId === id)!;
      expect(path.valid, path.summaryEn).toBe(true);
      expect(path.actionPayload).toEqual(id === 'vaal_cultivate' ? currency('VaalCultivationOrb') : { kind: id });
      expect(path.labelZh + path.labelZhTw).toMatch(/\p{Script=Han}/u);
      const result = executeHinekoraOutcome(original, data, path, 81);
      expect(result.consumedMaterials).toEqual({ ...materials, HinekorasLock: 1 });
      expect(result.nextState).toEqual(path.nextState);
      expect(executeHinekoraOutcome({ ...original, destroyed: true }, data, path, 81).consumedMaterials).toEqual({});
    }
    const plain = { ...ctx, uniques: [unique] };
    const other = createUniqueCraftingItem(unique, plain);
    const invalid = previewHinekoraOutcomes(other, plain, 81).find(o => o.actionId === 'vaal_cultivate')!;
    expect(invalid.valid).toBe(false);
    expect(executeHinekoraOutcome(other, plain, invalid, 81)).toMatchObject({ ok: false, consumedMaterials: {} });
  });

  it('applies Lucky once, charges even on loss, samples either base and validates both capacities', () => {
    const itemA = rare('Gold Ring'), itemB = rare('Breach Ring');
    itemA.prefixes.push(rolled(mod('A')));
    itemB.suffixes.push(rolled(mod('B', 'S')));
    const input: RecombineInput = { itemA, itemB, selectedAUids: [itemA.prefixes[0]!.uid],
      selectedBUids: [itemB.suffixes[0]!.uid], chosenBase: 'B' };
    const p = previewRecombine(input, ctx).successProbability;
    expect(executeRecombine(input, ctx, () => 0).chosenBase).toBe('B');
    itemB.itemLevel = 50;
    expect(previewRecombine(input, ctx).successProbability).toBeGreaterThan(p);
    itemB.itemLevel = 82;
    input.randomBase = input.useLuckyOmen = true;
    const lucky = 1 - (1 - p) ** 2;
    expect(previewRecombine(input, ctx)).toMatchObject({ baseSuccessProbability: p, luckyApplied: true, successProbability: lucky });
    for (const [roll, chosenBase] of [[0.499, 'A'], [0.5, 'B']] as const) {
      const draws = [roll, lucky - 0.001];
      const result = executeRecombine(input, ctx, () => draws.shift()!);
      expect(result).toMatchObject({ succeeded: true, chosenBase, consumedMaterials: { OmenofRecombination: 1 } });
      expect(result.resultItem!.baseName).toBe(chosenBase === 'A' ? itemA.baseName : itemB.baseName);
    }
    expect(executeRecombine(input, ctx, () => lucky)).toMatchObject({ succeeded: false, consumedMaterials: { OmenofRecombination: 1 } });
    itemA.suffixLimitBonus = -3;
    expect(previewRecombine(input, ctx).valid).toBe(false);
    expect(previewRecombine({ ...input, randomBase: false }, ctx).valid).toBe(true);
  });
});

describe('Wave 3 policy choices', () => {
  it('prices a normal Exalt with Catalysing alone and stacked with Greater on two open slots', () => {
    const data = tiny([{ ...mod('Life', 'P', 70, 100), tags: ['life'] }, mod('Junk'), mod('Other', 'S')]);
    data.meta.catalysts = ctx.meta.catalysts.filter(c => c.id === 'FleshCatalyst');
    const table = prices({ OmenofCatalysingExaltation: 0.001, FleshCatalyst: 0.001,
      OmenofGreaterExaltation: 0.001, ExaltedOrb: 0.1, GreaterExaltedOrb: 500, PerfectExaltedOrb: 500 });
    const goal = { ...base, targets: [target('Life')] };
    const route = solveCraftingRoutes(goal, data, table).routes.find(r => r.strategyId === 'optimal_mdp')!;
    for (const [key, stacked] of [['R:0:1:3:0', true], ['R:0:2:3:0', false]] as const) {
      const spec = route.policy.stateActionByKey.get(key)!;
      expect(spec.action).toEqual(currency('ExaltedOrb'));
      expect(spec.omenIds).toContain('OmenofCatalysingExaltation');
      expect(spec.omenIds.includes('OmenofGreaterExaltation')).toBe(stacked);
      expect(spec.materialsPerAttempt.FleshCatalyst).toBe(4);
    }
    const state = { ...rare(), catalystQuality: 20, catalystId: 'FleshCatalyst' };
    const result = applyCraftAction(state, currency('ExaltedOrb'), ['OmenofGreaterExaltation', 'OmenofCatalysingExaltation'], data, () => 0);
    expect(result.addedAffixes).toHaveLength(2);
    expect(result.nextState.catalystQuality).toBe(0);
  });

  it('follows an Abyss Essence through the Mark to a Bone revealing only the top half', () => {
    const data = tiny([mod('Junk', 'S'), ...[1, 20, 40, 60].map(lv =>
      ({ ...mod('Abyss' + lv, 'S', lv, 1), g: 'Abyss', p: 'desecrated' as const }))]);
    const essence = ctx.essenceById.get('CurrencyCorruptedEssenceAbyss')!;
    data.essences = [essence];
    data.essenceById = new Map([[essence.id, essence]]);
    data.meta.bones = ctx.meta.bones.filter(b => b.id === 'PreservedCollarbone');
    const goal: CraftRouteGoal = { ...base, targets: [{ ...target('Abyss', 'S'), sourcePool: 'desecrated', maxTierRank: 2 }] };
    const route = solveCraftingRoutes(goal, data, prices({ [essence.id]: 0.001, PreservedCollarbone: 1 }))
      .routes.find(r => r.strategyId === 'optimal_mdp')!;
    const start = rare();
    start.suffixes.push(rolled(mod('Junk', 'S')));
    const spec = adviseLiveNextStep(start, route, goal, data).recommendedSpec!;
    expect(spec.action).toEqual({ kind: 'essence', id: essence.id });
    const marked = applyCraftAction(start, spec.action!, [], data, () => 0).nextState;
    expect(marked.suffixes[0]!.isMarkOfAbyssalLord).toBe(true);
    const next = adviseLiveNextStep(marked, route, goal, data).recommendedSpec!;
    expect(next.action).toEqual({ kind: 'bone', id: 'PreservedCollarbone' });
    const pending = applyCraftAction(marked, next.action!, [], data, () => 0).nextState;
    expect(pending.pendingDesecration?.upgradedFromMark).toBe(true);
    const choices = applyCraftAction(pending, { kind: 'reveal' }, [], data, () => 0.999).nextState.pendingDesecration!.revealedChoices!;
    expect(choices.find(c => c.group === 'Abyss')!.level).toBeGreaterThanOrEqual(40);
  });

  it.each([['Fire', 'Passion'], ['Cold', 'Breath'], ['Lightning', 'Ire']])(
    'prices a three-element %s finish, checks sockets and rejects overpriced Aldur', (element, name) => {
      const data = tiny([...['Fire', 'Cold', 'Lightning'].map(e => mod('Local' + e + 'Damage')), mod('Junk')]);
      const goal = { baseName: 'Warmonger Bow', itemLevel: 82, targets: [target('Local' + element + 'Damage')] };
      const id = name + 'OfAldur';
      const solve = (cost: number) => solveCraftingRoutes(goal, data, {
        ...prices({ [id]: cost, ArtificersOrb: 0.001, OrbofAlchemy: 1000 }), whiteBaseCost: 2,
      }).routes.find(r => r.strategyId === 'optimal_mdp')!;
      const cheap = solve(0.001);
      const hit = (route: typeof cheap) => route.policy.transitionsByKey!.get(route.policy.startKey!)!
        .find(e => e.key.startsWith('M:1:'))?.prob;
      expect(hit(cheap)).toBeCloseTo(0.75);
      expect(hit(solve(10000))).toBeCloseTo(0.25);
      const item = rare(goal.baseName);
      item.prefixes.push(rolled(data.mods.find(m => m.g !== goal.targets[0]!.group)!));
      const prep = adviseLiveNextStep(item, cheap, goal, data).recommendedSpec!;
      expect(prep.action).toEqual(currency('ArtificersOrb'));
      const open = applyCraftAction(item, prep.action!, [], data).nextState;
      const convert = adviseLiveNextStep(open, cheap, goal, data).recommendedSpec!;
      expect(convert.action).toEqual({ kind: 'socket_rune', runeName: name + ' of Aldur' });
      const done = applyCraftAction(open, convert.action!, [], data).nextState;
      expect(adviseLiveNextStep(done, cheap, goal, data).goalCompleted).toBe(true);
    });

  it.each([['P', 'Sinistral'], ['S', 'Dextral']] as const)('opens on the %s side with directional Alchemy', (side, name) => {
    const data = tiny([mod('A', side), mod('B', side), mod('C', side), mod('Junk', side === 'P' ? 'S' : 'P', 70, 9000)]);
    const id = 'Omenof' + name + 'Alchemy';
    const goal = { ...base, targets: ['A', 'B', 'C'].map(g => target(g, side)) };
    const route = solveCraftingRoutes(goal, data, prices({ OrbofAlchemy: 0.001, [id]: 0.001 }))
      .routes.find(r => r.strategyId === 'optimal_mdp')!;
    expect(route.steps[0]!.actionSpec).toMatchObject({ action: currency('OrbofAlchemy'), omenIds: [id] });
    expect(route.steps[0]!.stepProgressProb).toBeCloseTo(1);
  });

  it('compares a chosen nonzero fracture with purchasing the same target pre-fractured', () => {
    const data = tiny([mod('A', 'P', 70, 10), mod('B', 'S', 70, 5), mod('JunkP'), mod('JunkS', 'S')]);
    const goal = { ...base, targets: [target('A'), target('B', 'S')], fractureTargetIndex: 1 };
    const table = { ...prices({ FracturingOrb: 0.001, OrbofAnnulment: 0.001, ExaltedOrb: 1, OrbofAlchemy: 5 }), whiteBaseCost: 0.01 };
    const routes = solveCraftingRoutes(goal, data, table).routes;
    expect(routes.find(r => r.strategyId === 'pre_fractured')!.fracturedTargetIndex).toBe(1);
    const policy = routes.find(r => r.strategyId === 'optimal_mdp')!.policy;
    const hits = [...policy.stateActionByKey].filter(([, s]) => s.materialsPerAttempt.FracturingOrb);
    expect(hits.length).toBeGreaterThan(0);
    for (const [key] of hits) {
      const [, , p, s] = key.split(':');
      expect(policy.transitionsByKey!.get(key)![0]).toEqual({ key: key + ':f2', prob: 1 / (Number(p) + Number(s) + 1) });
    }
    expect(solveCraftingRoutes({ ...goal, fractureTargetIndex: 0 }, data, table).routes
      .find(r => r.strategyId === 'pre_fractured')!.fracturedTargetIndex).toBe(0);
  });

  it('prices both donor policies and retries, buying a Lucky roll only when cheaper', () => {
    const data = tiny([mod('A'), mod('B', 'S'), mod('Junk'), mod('Other', 'S')]);
    const goal = { ...base, targets: [target('A'), target('B', 'S')] };
    const route = (cost: number) => solveCraftingRoutes(goal, data, prices({ OmenofRecombination: cost }))
      .routes.find(r => r.strategyId === 'recombinator')!;
    const normal = route(1e6), lucky = route(1);
    const p = normal.steps.at(-1)!.stepProgressProb;
    expect(normal.shoppingList.some(m => m.materialId === 'OmenofRecombination')).toBe(false);
    expect(lucky.steps.at(-1)!.stepProgressProb).toBeCloseTo(1 - (1 - p) ** 2);
    expect(lucky.expectedCostEx).toBeLessThan(normal.expectedCostEx);
    expect(lucky.shoppingList.find(m => m.materialId === 'OmenofRecombination')!.expectedCount)
      .toBeCloseTo(1 / lucky.steps.at(-1)!.stepProgressProb);
    expect(lucky.shoppingList.reduce((sum, m) => sum + m.totalCostEx, 0)).toBeCloseTo(lucky.expectedCostEx, 1);
    expect(simulateCraftRouteTrials(lucky, goal, prices({ OmenofRecombination: 1 }), data, { trials: 200, seed: 1 }).completedTrials).toBe(200);
    const item = { ...rare(), rarity: 'UNIQUE' as const };
    expect(solveCraftingRoutes({ ...goal, startingItem: item }, data).routes.some(r => r.strategyId === 'recombinator')).toBe(false);
  });

  it('Whittling considers occupied sides and draws distinct families below the weakest target', () => {
    const data = tiny([mod('Keep', 'P', 70), mod('Low', 'P', 5), mod('High', 'P', 80),
      mod('Need', 'S', 70), mod('Other', 'S', 80, 9000)]);
    const goal = { ...base, targets: [target('Keep'), target('Need', 'S')] };
    const policy = solveCraftingRoutes(goal, data, prices({ OmenofWhittling: 0.001, GreaterChaosOrb: 0.01,
      ExaltedOrb: 300, GreaterExaltedOrb: 300, PerfectExaltedOrb: 300, OrbofAnnulment: 300 }))
      .routes.find(r => r.strategyId === 'optimal_mdp')!.policy;
    const key = 'R:1:2:0:0';
    expect(policy.stateActionByKey.get(key)!.omenIds).toContain('OmenofWhittling');
    expect(policy.transitionsByKey!.get(key)!.every(edge => (Number(edge.key.split(':')[1]) & 1) === 1)).toBe(true);
    expect(policy.stateActionByKey.get('R:1:1:0:0')!.omenIds).not.toContain('OmenofWhittling');
  });

  it('discovers only reachable six-target phases within the solver timing budget', () => {
    const mods = ['A', 'B', 'C', 'D', 'E', 'F'].map((id, i) => mod(id, i < 3 ? 'P' : 'S'));
    const data = tiny(mods);
    const goal = { ...base, targets: mods.map(m => target(m.g, m.t === 'P' ? 'P' : 'S')) };
    const report = solveCraftingRoutes(goal, data);
    const keys = [...report.routes.find(r => r.strategyId === 'optimal_mdp')!.policy.stateValueByKey.keys()];
    expect(keys.length).toBeLessThan(200);
    expect(keys).not.toContain('R:0:3:3:0');
    expect(report.computeTimeMs).toBeLessThan(500);
  });

  it('matches Recombinator DP and 10,000-trial Monte Carlo after merging donor victory transitions', () => {
    const goal: CraftRouteGoal = {
      baseName: 'Crimson Amulet', itemLevel: 82,
      targets: [target('IncreasedLife', 'P'), target('FireResistance', 'S')],
    };
    const report = solveCraftingRoutes(goal, ctx, DEFAULT_CRAFT_PRICES);
    const recomb = report.routes.find(r => r.strategyId === 'recombinator')!;
    expect(recomb).toBeDefined();
    const mc = simulateCraftRouteTrials(recomb, goal, DEFAULT_CRAFT_PRICES, ctx, { trials: 10_000, seed: 1, mode: 'compressed' });
    expect(mc.completedTrials).toBe(10_000);
    expect(Math.abs(mc.meanCostEx - recomb.expectedCostEx) / recomb.expectedCostEx).toBeLessThan(0.02);
  });

  it('rejects duplicate fixed target modifier families and overlapping flexible slots with insufficient distinct families', () => {
    const dupGoal: CraftRouteGoal = {
      baseName: 'Crimson Amulet', itemLevel: 82,
      targets: [target('IncreasedLife', 'P'), target('IncreasedLife', 'P')],
    };
    const report = solveCraftingRoutes(dupGoal, ctx, DEFAULT_CRAFT_PRICES);
    expect(report.feasible).toBe(false);
    expect(report.routes).toEqual([]);
    expect(report.infeasibleReasonEn).toContain('IncreasedLife');

    // Two distinct flexible group IDs both requiring ColdResistance S T1 cannot simultaneously exist on one item.
    const overlappingFlexGoal: CraftRouteGoal = {
      baseName: 'Crimson Amulet', itemLevel: 82, targets: [],
      flexibleGroups: [
        { id: 'flex-cold-a', side: 'S', groups: ['ColdResistance'], minCount: 1, maxTierRank: 1, labelEn: 'Cold A', labelZh: '冰抗 A', labelZhTw: '冰抗 A' },
        { id: 'flex-cold-b', side: 'S', groups: ['ColdResistance'], minCount: 1, maxTierRank: 1, labelEn: 'Cold B', labelZh: '冰抗 B', labelZhTw: '冰抗 B' },
      ],
    };
    const flexReport = solveCraftingRoutes(overlappingFlexGoal, ctx, DEFAULT_CRAFT_PRICES);
    expect(flexReport.feasible).toBe(false);
    expect(flexReport.routes).toEqual([]);

    // Single flexible group requesting minCount > unique families must be rejected instead of silently clamped.
    const excessFlexGoal: CraftRouteGoal = {
      baseName: 'Crimson Amulet', itemLevel: 82, targets: [],
      flexibleGroups: [
        { id: 'flex-excess', side: 'S', groups: ['ColdResistance', 'FireResistance'], minCount: 3, maxTierRank: 1, labelEn: 'Res 3/2', labelZh: '抗性 3/2', labelZhTw: '抗性 3/2' },
      ],
    };
    const excessReport = solveCraftingRoutes(excessFlexGoal, ctx, DEFAULT_CRAFT_PRICES);
    expect(excessReport.feasible).toBe(false);
    expect(excessReport.routes).toEqual([]);

    // Negative control: overlapping pools that DO admit a distinct 2-family matching remain feasible.
    const validFlexGoal: CraftRouteGoal = {
      baseName: 'Crimson Amulet', itemLevel: 82, targets: [],
      flexibleGroups: [
        { id: 'flex-a', side: 'S', groups: ['ColdResistance', 'FireResistance'], minCount: 1, maxTierRank: 1, labelEn: 'Res A', labelZh: '抗性 A', labelZhTw: '抗性 A' },
        { id: 'flex-b', side: 'S', groups: ['ColdResistance', 'LightningResistance'], minCount: 1, maxTierRank: 1, labelEn: 'Res B', labelZh: '抗性 B', labelZhTw: '抗性 B' },
      ],
    };
    expect(solveCraftingRoutes(validFlexGoal, ctx, DEFAULT_CRAFT_PRICES).feasible).toBe(true);
  });

  it('blocks boss-only/jewel uniques on Orb of Chance and enforces non-jewel Recombinator desecration cap', () => {
    const diamond = createBlankCraftingItem('Time-Lost Diamond', ctx, { itemLevel: 82, rarity: 'NORMAL' });
    expect(validateCraftAction(diamond, currency('OrbofChance'), [], ctx).valid).toBe(false);

    const ringA = rare('Gold Ring');
    const ringB = rare('Gold Ring');
    const desPool = computePoolProbabilities(ringA, ctx, { pool: 'desecrated' });
    const desP = instantiateRolledMod(desPool.prefixGroups[0]!.tiers[0]!.mod, 'P', () => 0, { isDesecrated: true });
    const desS = instantiateRolledMod(desPool.suffixGroups[0]!.tiers[0]!.mod, 'S', () => 0, { isDesecrated: true });
    ringA.prefixes.push(desP);
    ringB.suffixes.push(desS);
    const preview = previewRecombine({
      itemA: ringA, itemB: ringB, selectedAUids: [desP.uid], selectedBUids: [desS.uid],
    }, ctx);
    expect(preview.valid).toBe(false);
    expect(preview.reasonEn).toContain('desecrated');
  });
});

import fs from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createEmptyBuild, registerBaseItems, registerCraftMeta, registerItemMods } from '@webpob/data';
import type { CalcOutput, PassiveTreeData } from '@webpob/core';
import {
  buildCraftDataContext, buildPoolReport, createBlankCraftingItem, createFormulaStarterItem,
  DEFAULT_CRAFT_PRICES, executeRecombine, exportCraftingItemToCore, instantiateRolledMod,
  POE2_CRAFT_FORMULA_RECIPES, type CraftDataContext,
} from '@webpob/craft';
import { calculateBatchInWorker } from '../../workers/calcWorkerClient';
import {
  buildCraftComparisonBuild, buildSingleAddDraftState, calculateCraftBuildDeltas,
  computeSingleAddStepCostEx, computeSingleAddStepPoolReport, computeSingleStepExpectedValue,
  listAllocatedPoe2JewelSockets, synthesizeRecombinePreviewItem,
} from './craftBuildEval';

vi.mock('../../workers/calcWorkerClient', () => ({ calculateBatchInWorker: vi.fn() }));

const ctx: CraftDataContext = {
  bases: {}, mods: [], modById: new Map(), essences: [], essenceById: new Map(),
  meta: {
    game: 'poe2', schemaVersion: 1, patchTarget: '1.0', source: 'test', generatedAt: '',
    defaultNormalWeight: 1000, familyWeights: {}, omens: [], catalysts: [], bones: [], fluxes: [], currencies: [],
  },
};
const blank = createBlankCraftingItem('Plate', ctx, { rarity: 'RARE' });
const jewel = exportCraftingItemToCore({ ...blank, itemClass: 'Jewel', name: 'Rare Ruby', baseName: 'Ruby', slotType: 'Any' });
const tree: PassiveTreeData = {
  game: 'poe2', version: '1_0', classStartNodeIds: { Sorceress: 1 },
  nodes: Object.fromEntries([1, 2, 3, 4, 17788].map(id => [id, {
    id, name: { en: 'Socket', zh: '插槽' }, kind: id === 1 ? 'small' : 'jewel',
    adjacent: id === 1 ? [2, 3, 4, 17788] : [1], x: id, y: 0, stats: [],
  }])),
};

function baselineBuild() {
  const build = createEmptyBuild('poe2');
  build.tree = { ...build.tree, allocatedNodeIds: [1, 2, 17788], weaponSet1NodeIds: [3], weaponSet2NodeIds: [4],
    socketedJewels: { 2: jewel.id, 4: jewel.id } };
  build.items[jewel.id] = jewel;
  build.treeSpecs = [build.tree, build.tree];
  build.activeTreeSpecIndex = 1;
  return build;
}

describe('Craft comparison builds', () => {
  it('lists only allocated sockets on the active set and replaces one jewel without editing other specs', () => {
    const build = baselineBuild();
    const sockets = listAllocatedPoe2JewelSockets(build, tree);
    expect(sockets.map(s => s.nodeId)).toEqual([2, 3, 17788]);
    expect(sockets[0]).toMatchObject({ label: 'Socket #2', currentItemName: 'Rare Ruby' });
    expect(listAllocatedPoe2JewelSockets(build, tree, 'zh-CN')[0]?.label).toBe('插槽 #2');
    const next = buildCraftComparisonBuild(build, 'Body Armour', jewel, 2, tree);
    const id = next.tree.socketedJewels![2]!;
    expect(id).not.toBe(jewel.id);
    expect(next.items[id]?.baseName).toBe('Ruby');
    expect(next.treeSpecs![1]).toBe(next.tree);
    expect(next.treeSpecs![0]?.socketedJewels?.[2]).toBe(jewel.id);
    expect(next.tree.socketedJewels?.[4]).toBe(jewel.id);
    expect(next.equipped).toEqual({});
    expect(build.tree.socketedJewels?.[2]).toBe(jewel.id);
    expect(buildCraftComparisonBuild(build, 'Body Armour', jewel, 4, tree)).toBe(build);
    expect(buildCraftComparisonBuild(build, 'Body Armour', { ...jewel, rarity: 'UNIQUE' }, 17788, tree)).toBe(build);
    expect(buildCraftComparisonBuild(build, 'Body Armour', jewel)).toBe(build);
  });

  it('preserves inventory and equips the preview in the active item set', () => {
    const build = baselineBuild();
    build.itemSets = [{ id: '1', title: 'Gear', equipped: {} }];
    const next = buildCraftComparisonBuild(build, 'Body Armour', exportCraftingItemToCore(blank));
    expect(next.items[jewel.id]).toBe(jewel);
    expect(next.items[next.equipped['Body Armour']!]?.baseName).toBe('Plate');
    expect(next.itemSets![0]?.equipped).toBe(next.equipped);
    expect(build.equipped).toEqual({});
  });

  it('batches equipped and socketed candidates, omits destroyed items and uses full DPS when available', async () => {
    const output = (totalDps: number, effectiveHitPool: number, fullDps?: number) =>
      ({ offence: { totalDps, fullDps }, defence: { effectiveHitPool } } as CalcOutput);
    const worker = vi.mocked(calculateBatchInWorker);
    worker.mockResolvedValueOnce({ baseline: output(5, 200, 100), a: output(120, 100), b: output(50, 220) });
    const baseline = baselineBuild();
    const context = { baseline, slot: 'Body Armour' as const, isSlotCompatible: true, tree, jewelSocketNodeId: 2 };
    const deltas = await calculateCraftBuildDeltas(context, [
      { key: 'a', item: blank }, { key: 'b', item: jewel.craftState! }, { key: 'c', item: { ...blank, destroyed: true } },
    ], 'zh-TW');
    expect(worker).toHaveBeenCalledOnce();
    expect(worker.mock.calls[0]![0].map(row => row.key)).toEqual(['baseline', 'a', 'b']);
    expect(worker.mock.calls[0]![1]).toBe('zh-TW');
    expect(deltas).toEqual({
      a: { dpsDelta: 20, dpsDeltaPct: 20, ehpDelta: -100, ehpDeltaPct: -50 },
      b: { dpsDelta: -50, dpsDeltaPct: -50, ehpDelta: 20, ehpDeltaPct: 10 },
    });
    expect(await calculateCraftBuildDeltas({ ...context, isSlotCompatible: false }, [{ key: 'a', item: blank }], 'en')).toEqual({});
    expect(worker).toHaveBeenCalledOnce();
  });
});

function tier(group: string, side: 'P' | 'S', weight: number) {
  return { mod: { id: group, p: 'item' as const, g: group, t: side, lv: 1, s: ['+5 to Strength'], w: {} },
    side, baseWeight: weight, effectiveWeight: weight, tierRank: 1, confidence: 'recomb_verified' as const };
}

it('uses total pool probability for gains, losses, coverage and value per Ex', () => {
  const report = buildPoolReport('item', [tier('A', 'P', 2), tier('B', 'S', 1), tier('C', 'P', 1)]);
  const deltas = {
    'P:A': { dpsDelta: 50, dpsDeltaPct: 10, ehpDelta: -8, ehpDeltaPct: -4 },
    'S:B': { dpsDelta: -20, dpsDeltaPct: -4, ehpDelta: 8, ehpDeltaPct: 4 },
  };
  expect(computeSingleStepExpectedValue(report, deltas, 2)).toEqual({
    expectedDpsDelta: 20, expectedDpsDeltaPct: 4, expectedEhpDelta: -2, expectedEhpDeltaPct: -1,
    dpsUpgradeChance: 0.5, ehpUpgradeChance: 0.25, dpsPctPerEx: 2, ehpPctPerEx: -0.5, evaluatedWeightPct: 75,
  });
  expect(computeSingleStepExpectedValue(report, deltas, 0)).toMatchObject({ dpsPctPerEx: 0, ehpPctPerEx: 0 });
  expect(computeSingleStepExpectedValue(buildPoolReport('item', []), {}, 1).evaluatedWeightPct).toBe(0);
});

it('weights per-tier deltas accurately and restricts single-step EV pools to 1-draw additions (including Regal on Magic starters)', () => {
  const t1 = { ...tier('Life', 'P', 1), mod: { id: 'Life1', p: 'item' as const, g: 'Life', t: 'P' as const, lv: 70, s: ['+100 Life'], w: {} }, tierRank: 1 };
  const t2 = { ...tier('Life', 'P', 1), mod: { id: 'Life2', p: 'item' as const, g: 'Life', t: 'P' as const, lv: 10, s: ['+20 Life'], w: {} }, tierRank: 2 };
  const fullPool = buildPoolReport('item', [t1, t2]);
  const perfectPool = buildPoolReport('item', [t1]);
  const tierDeltas = {
    'P:Life:Life1': { dpsDelta: 0, dpsDeltaPct: 0, ehpDelta: 100, ehpDeltaPct: 10 },
    'P:Life:Life2': { dpsDelta: 0, dpsDeltaPct: 0, ehpDelta: 20, ehpDeltaPct: 2 },
  };
  expect(computeSingleStepExpectedValue(fullPool, {}, 1, tierDeltas).expectedEhpDeltaPct).toBeCloseTo(6, 12);
  expect(computeSingleStepExpectedValue(perfectPool, {}, 1, tierDeltas).expectedEhpDeltaPct).toBeCloseTo(10, 12);

  const read = (name: string) => JSON.parse(fs.readFileSync(new URL(`../../../public/data/poe2-${name}.json`, import.meta.url), 'utf8'));
  registerBaseItems(read('bases'));
  registerItemMods(read('item-mods'));
  registerCraftMeta(read('craft-meta'));
  const realCtx = buildCraftDataContext()!;
  const rareGloves = createBlankCraftingItem('Vaal Gloves', realCtx, { itemLevel: 82, rarity: 'RARE' });
  expect(computeSingleAddStepPoolReport(rareGloves, 'ExaltedOrb', [], realCtx)?.report.totalWeight).toBeGreaterThan(0);
  expect(computeSingleAddStepPoolReport(rareGloves, 'PerfectExaltedOrb', [], realCtx)?.report.totalWeight).toBeGreaterThan(0);
  // Multi-draw & remove+add actions must NOT produce single-add step EV pools.
  expect(computeSingleAddStepPoolReport(rareGloves, 'ExaltedOrb', ['OmenofGreaterExaltation'], realCtx)).toBeNull();
  expect(computeSingleAddStepPoolReport(rareGloves, 'ChaosOrb', [], realCtx)).toBeNull();
  const normalGloves = createBlankCraftingItem('Vaal Gloves', realCtx, { itemLevel: 82, rarity: 'NORMAL' });
  expect(computeSingleAddStepPoolReport(normalGloves, 'OrbofAlchemy', [], realCtx)).toBeNull();
  expect(computeSingleAddStepPoolReport(normalGloves, 'OrbofTransmutation', [], realCtx)?.targetRarity).toBe('MAGIC');
  // All Magic starters (even full 1P+1S) must resolve a positive Rare Regal pool.
  const magicStarters = POE2_CRAFT_FORMULA_RECIPES.filter(r => r.starterRarity === 'MAGIC');
  expect(magicStarters.length).toBeGreaterThanOrEqual(6);
  for (const recipe of magicStarters) {
    const starter = createFormulaStarterItem(recipe, realCtx);
    const regal = computeSingleAddStepPoolReport(starter, 'RegalOrb', [], realCtx);
    expect(regal, recipe.id).not.toBeNull();
    expect(regal!.targetRarity).toBe('RARE');
    expect(regal!.report.totalWeight).toBeGreaterThan(0);
  }
});

it('strips catalyst quality and prices active Omens when evaluating Catalysing Exaltation step EV', () => {
  const read = (name: string) => JSON.parse(fs.readFileSync(new URL(`../../../public/data/poe2-${name}.json`, import.meta.url), 'utf8'));
  registerBaseItems(read('bases'));
  registerItemMods(read('item-mods'));
  registerCraftMeta(read('craft-meta'));
  const realCtx = buildCraftDataContext()!;
  const ring = createBlankCraftingItem('Gold Ring', realCtx, { itemLevel: 82, rarity: 'RARE' });
  const lifeMod = realCtx.mods.find(m => m.p === 'item' && m.g === 'IncreasedLife' && m.lv <= 82 && m.s[0]?.includes('130'))
    ?? realCtx.mods.find(m => m.p === 'item' && m.g === 'IncreasedLife' && m.lv <= 82)!;
  const lifeAffix = instantiateRolledMod(lifeMod, 'P', () => 1, { tierRank: 1 });
  ring.prefixes = [lifeAffix];
  ring.catalystId = 'FleshCatalyst';
  ring.catalystTag = 'Life';
  ring.catalystQuality = 20;

  const baseExport = exportCraftingItemToCore(ring);
  expect(baseExport.catalystQuality).toBe(20);
  const baseLifeNum = Number(baseExport.explicits[0]!.match(/\+(\d+)/)?.[1]);

  const step = computeSingleAddStepPoolReport(ring, 'ExaltedOrb', ['OmenofCatalysingExaltation'], realCtx)!;
  expect(step).not.toBeNull();
  expect(step.consumesCatalyst).toBe(true);
  expect(step.consumedOmenIds).toEqual(['OmenofCatalysingExaltation']);
  expect(computeSingleAddStepCostEx('ExaltedOrb', step.consumedOmenIds, DEFAULT_CRAFT_PRICES, realCtx)).toBe(
    DEFAULT_CRAFT_PRICES.materials.ExaltedOrb! + DEFAULT_CRAFT_PRICES.materials.OmenofCatalysingExaltation!,
  );

  const fireRes = realCtx.mods.find(m => m.p === 'item' && m.g === 'FireResistance' && m.lv <= 82)!;
  const added = instantiateRolledMod(fireRes, 'S', () => 0.5, { tierRank: 1 });
  const postCatalysing = exportCraftingItemToCore(buildSingleAddDraftState(ring, added, 'Ring 1', 'RARE', true));
  expect(postCatalysing.catalystQuality).toBeUndefined();
  const postLifeNum = Number(postCatalysing.explicits[0]!.match(/\+(\d+)/)?.[1]);
  expect(postLifeNum).toBeLessThan(baseLifeNum);

  // Without Catalysing Omen, catalyst quality and boosted life remain intact and cost is 1 Ex.
  const plainStep = computeSingleAddStepPoolReport(ring, 'ExaltedOrb', [], realCtx)!;
  expect(plainStep.consumesCatalyst).toBe(false);
  expect(plainStep.consumedOmenIds).toEqual([]);
  expect(computeSingleAddStepCostEx('ExaltedOrb', plainStep.consumedOmenIds, DEFAULT_CRAFT_PRICES, realCtx)).toBe(
    DEFAULT_CRAFT_PRICES.materials.ExaltedOrb!,
  );
  const postPlain = exportCraftingItemToCore(buildSingleAddDraftState(ring, added, 'Ring 1', 'RARE', false));
  expect(postPlain.catalystQuality).toBe(20);
  expect(Number(postPlain.explicits[0]!.match(/\+(\d+)/)?.[1])).toBe(baseLifeNum);
});

it('matches a successful engine recombination and isolates all retained rolls and sockets', () => {
  const a = instantiateRolledMod(tier('A', 'P', 1).mod, 'P', () => 0);
  const b = instantiateRolledMod(tier('B', 'S', 1).mod, 'S', () => 0);
  const input = {
    itemA: { ...blank, id: 'a', itemLevel: 71, prefixes: [a] },
    itemB: { ...blank, id: 'b', suffixes: [b], socketCount: 1, runes: ['Test'], catalystQuality: 12, quality: 17 },
    chosenBase: 'B' as const, selectedAUids: [a.uid], selectedBUids: [b.uid],
  };
  const result = synthesizeRecombinePreviewItem(input);
  expect(result).toEqual(executeRecombine(input, ctx, () => 0).resultItem);
  expect(result.itemLevel).toBe(76);
  expect(result.prefixes[0]).not.toBe(a);
  expect(result.runes).not.toBe(input.itemB.runes);
});

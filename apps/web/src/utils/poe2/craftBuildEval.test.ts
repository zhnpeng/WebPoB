import { describe, expect, it, vi } from 'vitest';
import { createEmptyBuild } from '@webpob/data';
import type { CalcOutput, PassiveTreeData } from '@webpob/core';
import {
  buildPoolReport, createBlankCraftingItem, executeRecombine, exportCraftingItemToCore, instantiateRolledMod,
  type CraftDataContext,
} from '@webpob/craft';
import { calculateBatchInWorker } from '../../workers/calcWorkerClient';
import {
  buildCraftComparisonBuild, calculateCraftBuildDeltas, computeSingleStepExpectedValue,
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

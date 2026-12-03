import { describe, expect, it, vi } from 'vitest';
import type { PassiveNode } from '@webpob/core';
import { createEmptyBuild, getTreeForGame } from '@webpob/data';
import { encodeBuildToPobCode, importBuildFromCode } from '@webpob/codec';
import { eligibleTattooNodes, overrideLabel, overrideStatLabel, tattooNodeTarget, tattooOptions, withPassiveNodeOverride } from './tattooEditor';

vi.mock('../../workers/calcWorkerClient', async () => {
  const { createEmptyCalcOutput } = await import('../emptyCalcOutput');
  return { calculateBuildInWorker: vi.fn(async build => createEmptyCalcOutput(build)) };
});

describe('Tattoo / Runegraft editor', () => {
  it('localizes every supported replacement name and stat in both Chinese locales', () => {
    for (const locale of ['zh-CN', 'zh-TW'] as const) for (const option of tattooOptions) {
      expect(overrideLabel(option, locale)).toMatch(/[\u4e00-\u9fff]/);
      for (const stat of option.stats) {
        expect(overrideStatLabel(stat, locale)).toMatch(/[\u4e00-\u9fff]/);
        expect(overrideStatLabel(stat, locale)).not.toMatch(/[a-z]{3}/i);
      }
    }
  });

  it('rejects duplicate limited Runegrafts on another allocated mastery', () => {
    const build = createEmptyBuild('poe1');
    build.tree.allocatedNodeIds = [1, 2];
    const rune = tattooOptions.find(option => option.target === 'mastery')!;
    const next = withPassiveNodeOverride(build, 1, rune);
    expect(withPassiveNodeOverride(next, 2, rune)).toBe(next);
    expect(withPassiveNodeOverride(next, 1, null).tree.nodeOverrides).toEqual({});
  });
  it('limits replacements to allocated PoE 1 +10 attribute passives and masteries', () => {
    const nodes = {
      1: { id: 1, kind: 'small', stats: ['+10 to Strength'] },
      2: { id: 2, kind: 'small', stats: ['+30 to Strength'] },
      3: { id: 3, kind: 'notable', stats: ['+10 to Strength'] },
      4: { id: 4, kind: 'mastery', stats: [] },
      5: { id: 5, kind: 'small', stats: ['+10 to Intelligence'] },
    } as unknown as Record<number, PassiveNode>;
    const build = createEmptyBuild('poe1');
    build.tree.allocatedNodeIds = [1, 2, 3, 4];
    expect(eligibleTattooNodes(build, nodes).map(node => node.id)).toEqual([1, 4]);
    expect(tattooNodeTarget(nodes[1]!)).toBe('Strength');
    expect(tattooNodeTarget(nodes[2]!)).toBeNull();
    expect(eligibleTattooNodes({ ...build, game: 'poe2' }, nodes)).toEqual([]);
  });

  it.each(tattooOptions)('preserves $name through the exact PoB Overrides XML contract', option => {
    const build = createEmptyBuild('poe1');
    build.tree.allocatedNodeIds.push(12345);
    const next = withPassiveNodeOverride(build, 12345, option);
    const restored = importBuildFromCode(encodeBuildToPobCode(next)).build;
    expect(restored.tree.nodeOverrides?.[12345]).toEqual({ name: option.name, stats: option.stats });
    expect(withPassiveNodeOverride(next, 12345, null).tree.nodeOverrides).toEqual({});
    expect(build.tree.nodeOverrides?.[12345]).toBeUndefined();
  });

  it('commits replacements and removals to Undo/Redo and the active tree spec', async () => {
    const { useWebPobStore: store } = await import('../../store/useWebPobStore');
    const build = createEmptyBuild('poe1');
    const node = Object.values(getTreeForGame('poe1').nodes).find(node => tattooNodeTarget(node))!;
    build.tree.allocatedNodeIds.push(node.id);
    build.treeSpecs = [build.tree]; build.activeTreeSpecIndex = 0;
    store.setState({ build, past: [], future: [], canUndo: false, canRedo: false });
    const option = tattooOptions.find(option => option.target === tattooNodeTarget(node))!;
    store.getState().setPassiveNodeOverride(node.id, option);
    expect(store.getState().build.tree.nodeOverrides?.[node.id]).toEqual({ name: option.name, stats: option.stats });
    expect(store.getState().build.treeSpecs?.[0]?.nodeOverrides?.[node.id]).toBeDefined();
    store.getState().undo();
    expect(store.getState().build.tree.nodeOverrides?.[node.id]).toBeUndefined();
    store.getState().redo();
    expect(store.getState().build.tree.nodeOverrides?.[node.id]).toBeDefined();
    store.getState().setPassiveNodeOverride(node.id, null);
    expect(store.getState().build.tree.nodeOverrides?.[node.id]).toBeUndefined();
    store.getState().undo();
    expect(store.getState().build.tree.nodeOverrides?.[node.id]).toBeDefined();
  });
});

import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Build } from '@webpob/core';
import {
  areNodeUnlockConstraintsMet,
  findShortestPathToNode,
  getAscendancyStartNodeId,
  hydrateCompactTree,
  inferPassiveVariantEffects,
  isWeaponSetDisallowedNode,
  POE2_TREE,
  registerTreeData,
  resolvePassiveUnlockSet,
  type CompactTreePayload,
} from '../index.js';

const read = (path: string) => JSON.parse(readFileSync(new URL(`../../../../${path}`, import.meta.url), 'utf8'));
const payload: CompactTreePayload = read('apps/web/public/data/poe2-tree-1_0.json');
const tree = hydrateCompactTree(payload);
const masters = [8478, 13437, 18262, 18378, 32805, 46444, 49122];
const warbands = [
  [19007, [15234, 15479, 29066, 52449]],
  [19993, [26959, 38214, 40578, 54987]],
  [20051, [2349, 5252, 9029, 62321]],
] as const;
const ascendancy = 'Master at Arms';

describe('PoE 2 1.0 game data export (#2833)', () => {
  it('keeps all seven Weapon Masteries connected for set allocation only', () => {
    const nodes = Object.values(tree.nodes);
    expect(nodes.filter(n => n.isOnlyWeaponSet).map(n => n.id)).toEqual(masters);
    expect(nodes.filter(n => n.isHideConnection).map(n => n.id)).toEqual(masters);
    expect(tree.nodes[8478]!.name.en).toBe('Weapon Mastery: Malice');
    const weaponSet = { forbidUnallocatedGlobalNodes: true };
    expect(isWeaponSetDisallowedNode(tree.nodes[50042])).toBe(true);
    for (const id of masters) {
      const node = tree.nodes[id]!;
      expect(node).toMatchObject({ adjacent: [50042], ascendancyId: ascendancy, isFreeAllocate: true });
      expect(tree.nodes[50042]!.adjacent).toContain(id);
      expect(isWeaponSetDisallowedNode(node)).toBe(false);
      expect(findShortestPathToNode(tree, new Set([50042]), id)).toEqual([]);
      expect(findShortestPathToNode(tree, new Set([34463]), id, weaponSet)).toEqual([]);
      expect(findShortestPathToNode(tree, new Set([50042]), id, weaponSet)).toEqual([id]);
    }
  });

  it.each(warbands)('selecting effect %i retains only its four branch nodes', (effectId, ids) => {
    const roots = [62386, 42459, 635];
    const all = warbands.flatMap(([, branch]) => [...branch]);
    const effects = { 635: String(effectId) };
    const unlocks = resolvePassiveUnlockSet(tree, new Set([...roots, ...all]), effects, ascendancy);
    expect(all.filter(id => areNodeUnlockConstraintsMet(tree.nodes[id], unlocks, ascendancy))).toEqual(ids);
    for (const id of ids) {
      expect(tree.nodes[id]).toMatchObject({
        variantRequirement: { nodeId: 635, effectId }, unlockConstraint: { nodes: [effectId] },
      });
      expect(inferPassiveVariantEffects(tree, [...roots, id], {}, ascendancy)).toEqual(effects);
    }
    expect(tree.nodes[effectId]).toBeUndefined();
  });

  it('accepts vr alone and denies missing prerequisites even if injected into imported allocations', () => {
    const minimal = hydrateCompactTree({ ...payload, nodes: [
      { id: 1, en: 'Selector', k: 'n', x: 0, y: 0, adj: [2, 3], ve: [{ id: 4, en: 'Choice', st: [] }] },
      { id: 2, en: 'Variant', k: 'n', x: 1, y: 0, adj: [1], vr: { e: 4, n: 1 } },
      { id: 3, en: 'Locked', k: 's', x: 2, y: 0, adj: [1], uc: { n: [999] } },
    ] });
    const unlocks = resolvePassiveUnlockSet(minimal, new Set([1, 999]), { 1: '4' });
    expect(minimal.nodes[2]!.unlockConstraint).toEqual({ nodes: [4] });
    expect(findShortestPathToNode(minimal, new Set(unlocks), 2)).toEqual([2]);
    expect(findShortestPathToNode(minimal, new Set(unlocks), 3)).toEqual([]);
    expect(areNodeUnlockConstraintsMet(minimal.nodes[2], new Set([4]))).toBe(false);
  });

  it('adds the reachable Blood Mage leaf, removes the obsolete shortcut and preserves existing choices', () => {
    expect(tree.nodes[13254]).toMatchObject({
      ascendancyId: 'Blood Mage', adjacent: [65518], name: { en: 'Minion Damage', zh: '召唤生物伤害' },
      stats: ['Minions deal 15% increased Damage'], statsZh: ['召唤生物的伤害提高 15%'],
    });
    expect(findShortestPathToNode(tree, new Set([65518]), 13254)).toEqual([13254]);
    expect(tree.nodes[37084]!.adjacent).not.toContain(58815);
    expect(tree.nodes[58815]!.adjacent).not.toContain(37084);
    expect(tree.nodes[16433]!.variantEffects?.map(effect => effect.id)).toEqual([12795, 57253]);
    expect(Object.values(tree.nodes).filter(node => node.isClassOptionShadow && node.ascendancyId === 'Abyssal Lich')).toHaveLength(13);
  });

  it('matches the revised stat values in English and both Chinese locales', () => {
    const tw = read('apps/web/public/data/poe2-i18n-zh-TW.json').treeOverlays['1_0'];
    expect(tw.nodeStats[13254]).toEqual(tw.nodeStats[47442]);
    for (const lines of [tree.nodes[4367]!.stats, tree.nodes[4367]!.statsZh, tw.nodeStats[4367]]) {
      expect(lines[0]).toMatch(/2 (Owl Feathers|根)/);
    }
    for (const lines of [tree.nodes[5284]!.stats, tree.nodes[5284]!.statsZh, tw.nodeStats[5284]]) {
      expect(lines[0]).toContain('50%');
    }
    for (const [id, amount] of [[4534, 50], [6505, 15], [31918, 15], [42781, 15], [51728, 15], [55060, 30]] as const) {
      expect(tree.nodes[id]!.stats[0]).toBe(`+${amount}% Surpassing chance to Pierce a target`);
      expect(tree.nodes[id]!.statsZh?.[0]).toBe(`穿透目标的溢出几率 +${amount}%`);
      expect(tw.nodeStats[id][0]).toBe(`穿透目標的滿溢機率 +${amount}%`);
    }
  });
});

describe('PoE 2 1.0 import compatibility', () => {
  beforeAll(() => registerTreeData(tree));

  it('retains every source allocation in all 25 builds, including inactive specs and weapon sets', async () => {
    const { importBuildFromCode } = await vi.importActual<{
      importBuildFromCode(input: string): { build: Build; xml: string };
    }>('@webpob/codec');
    const fixtures: { id: string; pobCode: string }[] = read('fixtures/ninja/poe2-1_0-builds.json').builds;
    expect(fixtures).toHaveLength(25);
    let specCount = 0;
    const ids = (value?: string) => value?.split(',').filter(Boolean).map(Number) ?? [];
    for (const fixture of fixtures) {
      const { build, xml } = importBuildFromCode(fixture.pobCode);
      const specs = build.treeSpecs ?? [build.tree];
      const source = [...xml.matchAll(/<Spec\b([^>]*?)(?:\/>|>([\s\S]*?)<\/Spec>)/g)];
      expect(specs, fixture.id).toHaveLength(source.length);
      for (const [index, spec] of specs.entries()) {
        specCount++;
        const [, attrs, body] = source[index]!;
        const label = `${fixture.id} spec ${index + 1}`;
        const shared = new Set(ids(attrs!.match(/\bnodes="([^"]*)"/)?.[1]));
        for (const set of [1, 2, 3] as const) {
          const sourceSet = ids(body?.match(new RegExp(`<WeaponSet${set}\\b[^>]*nodes="([^"]*)"`))?.[1] ??
            attrs!.match(new RegExp(`weaponSet${set}Nodes="([^"]*)"`))?.[1]);
          expect(spec[`weaponSet${set}NodeIds`] ?? [], label).toEqual(sourceSet);
          for (const id of sourceSet) shared.delete(id);
        }
        // One legacy export includes the sample Duelist root alongside the official one.
        if (shared.has(POE2_TREE.classStartNodeIds.Duelist!)) {
          expect(fixture.id).toBe('poe2-1_0-pobcodes-cyclone');
          expect(shared.has(tree.classStartNodeIds.Duelist!)).toBe(true);
          shared.delete(POE2_TREE.classStartNodeIds.Duelist!);
        }
        // The codec restores omitted zero-cost start hubs.
        shared.add(tree.classStartNodeIds[build.classId]!);
        const ascRoot = getAscendancyStartNodeId(tree, build.ascendancyId);
        if (ascRoot && [...shared].some(id => tree.nodes[id]?.ascendancyId)) shared.add(ascRoot);
        expect(new Set(spec.allocatedNodeIds), label).toEqual(shared);
      }
    }
    expect(specCount).toBe(105);
  });
});

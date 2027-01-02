import { describe, expect, it } from 'vitest';
import type { GameId, Item, PassiveNode, PassiveTreeData } from '@webpob/core';
import { getJewelRadiusPx, getPoe2JewelRadiusBounds } from '@webpob/calc';
import { resolveJewelRadiusSpec } from './jewelRadius';

const node = (id: number, x: number, kind: PassiveNode['kind'] = 'small', y = 0): PassiveNode =>
  ({ id, x, y, kind, name: { en: kind === 'keystone' ? 'Chaos Inoculation' : `Node ${id}`, zh: kind === 'keystone' ? '异灵之体' : `节点 ${id}` }, stats: [], adjacent: [] });
const poe1Tree: PassiveTreeData = { game: 'poe1', version: '3_30', classStartNodeIds: {}, nodes: {
  1: node(1, 0, 'jewel'), 2: node(2, 100), 3: node(3, 1680, 'notable'),
  4: node(4, 2040, 'notable'), 5: node(5, 3000, 'keystone'), 6: node(6, 3100),
  7: { ...node(7, 100), ascendancyId: 'test' },
} };
const poe2Tree: PassiveTreeData = { ...poe1Tree, game: 'poe2', version: '1_0' };
const poe2LegacyTree: PassiveTreeData = { ...poe1Tree, game: 'poe2', version: '0_5' };
const treeForGame = (game: GameId): PassiveTreeData => (game === 'poe1' ? poe1Tree : poe2Tree);
function jewel(name: string, radius?: string, explicits: string[] = []): Item {
  return { id: 'synthetic-jewel', name, baseName: name === 'Time-Lost' ? 'Time-Lost Diamond' : 'Jewel',
    rarity: 'UNIQUE', slotType: 'Any', quality: 0, implicits: [], explicits,
    rawText: radius ? `Radius: ${radius}` : undefined };
}
describe('jewel radius geometry uses calculation coordinates', () => {
  for (const game of ['poe1', 'poe2'] as GameId[]) {
    for (const label of ['Small','Medium','Large','Very Large','Massive'] as const) {
      it(`${game} ${label} ordinary circle matches calc`, () => {
        const activeTree = treeForGame(game);
        const spec = resolveJewelRadiusSpec(jewel('Synthetic', label), game, activeTree, activeTree.nodes[1])!;
        expect(spec.outerRadius).toBe(getJewelRadiusPx(label, game, activeTree.version));
        expect(spec.innerRadius).toBeUndefined();
        expect(spec.affectedNodeIds).toContain(2);
        expect(spec.affectedNodeIds).not.toContain(1);
        expect(spec.affectedNodeIds).not.toContain(7);
      });
    }
  }
  it.each([['Small',960,1320], ['Medium',1320,1680], ['Large',1680,2040], ['Very Large',2040,2400], ['Massive',2400,2880]] as const)
    ('Thread of Hope %s annulus', (label, inner, outer) => {
      const spec = resolveJewelRadiusSpec(jewel('Thread of Hope', `${label} Ring`), 'poe1', poe1Tree, poe1Tree.nodes[1])!;
      expect([spec.innerRadius, spec.outerRadius]).toEqual([inner, outer]);
      expect(spec.affectedNodeIds).not.toContain(2);
    });
  it('includes both annulus boundaries', () => {
    const spec = resolveJewelRadiusSpec(jewel('Thread of Hope', 'Large Ring'), 'poe1', poe1Tree, poe1Tree.nodes[1])!;
    expect(spec.affectedNodeIds).toEqual([3,4]);
  });
  it('preserves pre-3.16 geometry', () => {
    const legacy = { ...poe1Tree, version: '3_15' };
    expect(resolveJewelRadiusSpec(jewel('Synthetic', 'Small'), 'poe1', legacy, legacy.nodes[1])!.outerRadius).toBe(800);
    expect(resolveJewelRadiusSpec(jewel('Thread of Hope', 'Small Ring'), 'poe1', legacy, legacy.nodes[1])!.innerRadius).toBe(850);
  });
  it.each(['Very Small','Small','Medium-Small','Medium','Medium-Large','Large','Very Large','Massive'])
    ('Controlled Metamorphosis %s matches calc annulus across PoE 2 1_0 and 0_5', label => {
      const item = jewel('Controlled Metamorphosis', `${label} Ring`);
      for (const activeTree of [poe2Tree, poe2LegacyTree]) {
        const bounds = getPoe2JewelRadiusBounds(item, activeTree.version);
        const spec = resolveJewelRadiusSpec(item, 'poe2', activeTree, activeTree.nodes[1])!;
        expect([spec.innerRadius,spec.outerRadius]).toEqual([bounds.inner,bounds.outer]);
      }
    });
  it.each([['poe1','Impossible Escape'], ['poe2','From Nothing']] as const)('%s %s resolves remote keystone', (game, name) => {
    const activeTree = treeForGame(game);
    const spec = resolveJewelRadiusSpec(jewel(name, 'Small', ['Passives in radius of Chaos Inoculation can be Allocated without being connected to your tree']), game, activeTree)!;
    expect([spec.centerX,spec.centerY]).toEqual([3000,0]);
    expect(spec.affectedNodeIds).toContain(6);
    expect(spec.affectedNodeIds).not.toContain(2);
  });
  it('does not put an unresolved remote radius at the socket', () => {
    expect(resolveJewelRadiusSpec(jewel('From Nothing', 'Small', ['Passives in Radius of Missing can be Allocated without being connected']), 'poe2', poe2Tree, poe2Tree.nodes[1])).toBeNull();
  });
  it.each([
    ['poe1', 'Lethal Pride', poe1Tree, 1800, 'legion', '#c084fc'],
    ['poe1', 'Glorious Vanity', poe1Tree, 1800, 'legion', '#c084fc'],
    ['poe2', 'Heroic Tragedy', poe2Tree, 1260, 'kalguur', '#38bdf8'],
    ['poe2', 'Undying Hate', poe2Tree, 1260, 'abyss', '#a3e635'],
    ['poe2', 'Heroic Tragedy', poe2LegacyTree, 1800, 'kalguur', '#38bdf8'],
    ['poe2', 'Undying Hate', poe2LegacyTree, 1800, 'abyss', '#a3e635'],
  ] as const)('%s %s timeless defaults (%s)', (game, name, activeTree, radius, timelessTheme, color) => {
    const spec = resolveJewelRadiusSpec(jewel(name), game, activeTree, activeTree.nodes[1])!;
    expect(spec.outerRadius).toBe(radius);
    expect(spec.timelessTheme).toBe(timelessTheme);
    expect(spec.color).toBe(color);
  });
  it('honors Time-Lost radius upgrades in PoE 2 1_0 and preserves 0_5', () => {
    const upgraded = jewel('Time-Lost', 'Medium', ['Upgrades Radius to Very Large']);
    expect(resolveJewelRadiusSpec(upgraded, 'poe2', poe2Tree, poe2Tree.nodes[1])!.outerRadius).toBe(1260);
    expect(resolveJewelRadiusSpec(upgraded, 'poe2', poe2LegacyTree, poe2LegacyTree.nodes[1])!.outerRadius).toBe(1800);
  });
  it('defaults PoE 2 From Nothing without Radius header to Small (840px in 1_0, 1200px in 0_5)', () => {
    const fnItem = jewel('From Nothing', undefined, ['Passives in Radius of Chaos Inoculation can be Allocated without being connected to your tree']);
    const fnSpec10 = resolveJewelRadiusSpec(fnItem, 'poe2', poe2Tree, poe2Tree.nodes[1]);
    expect(fnSpec10).not.toBeNull();
    expect(fnSpec10!.outerRadius).toBe(840);
    const fnSpec05 = resolveJewelRadiusSpec(fnItem, 'poe2', poe2LegacyTree, poe2LegacyTree.nodes[1]);
    expect(fnSpec05).not.toBeNull();
    expect(fnSpec05!.outerRadius).toBe(1200);
  });
  it('ignores ordinary jewels without radius mechanics', () => {
    expect(resolveJewelRadiusSpec(jewel('Rare Diamond', undefined, ['10% increased Damage']), 'poe2', poe2Tree, poe2Tree.nodes[1])).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import type { GameId, Item, PassiveNode, PassiveTreeData } from '@webpob/core';
import { getJewelRadiusPx, getPoe2JewelRadiusBounds } from '@webpob/calc';
import { resolveJewelRadiusSpec } from './jewelRadius';

const node = (id: number, x: number, kind: PassiveNode['kind'] = 'small', y = 0): PassiveNode =>
  ({ id, x, y, kind, name: { en: kind === 'keystone' ? 'Chaos Inoculation' : `Node ${id}`, zh: kind === 'keystone' ? '异灵之体' : `节点 ${id}` }, stats: [], adjacent: [] });
const tree: PassiveTreeData = { game: 'poe2', version: '3_30', classStartNodeIds: {}, nodes: {
  1: node(1, 0, 'jewel'), 2: node(2, 100), 3: node(3, 1680, 'notable'),
  4: node(4, 2040, 'notable'), 5: node(5, 3000, 'keystone'), 6: node(6, 3100),
  7: { ...node(7, 100), ascendancyId: 'test' },
} };
function jewel(name: string, radius?: string, explicits: string[] = []): Item {
  return { id: 'synthetic-jewel', name, baseName: name === 'Time-Lost' ? 'Time-Lost Diamond' : 'Jewel',
    rarity: 'UNIQUE', slotType: 'Any', quality: 0, implicits: [], explicits,
    rawText: radius ? `Radius: ${radius}` : undefined };
}
describe('jewel radius geometry uses calculation coordinates', () => {
  for (const game of ['poe1', 'poe2'] as GameId[]) {
    for (const label of ['Small','Medium','Large','Very Large','Massive'] as const) {
      it(`${game} ${label} ordinary circle matches calc`, () => {
        const spec = resolveJewelRadiusSpec(jewel('Synthetic', label), game, tree, tree.nodes[1])!;
        expect(spec.outerRadius).toBe(getJewelRadiusPx(label, game, tree.version));
        expect(spec.innerRadius).toBeUndefined();
        expect(spec.affectedNodeIds).toContain(2);
        expect(spec.affectedNodeIds).not.toContain(1);
        expect(spec.affectedNodeIds).not.toContain(7);
      });
    }
  }
  it.each([['Small',960,1320], ['Medium',1320,1680], ['Large',1680,2040], ['Very Large',2040,2400], ['Massive',2400,2880]] as const)
    ('Thread of Hope %s annulus', (label, inner, outer) => {
      const spec = resolveJewelRadiusSpec(jewel('Thread of Hope', `${label} Ring`), 'poe1', tree, tree.nodes[1])!;
      expect([spec.innerRadius, spec.outerRadius]).toEqual([inner, outer]);
      expect(spec.affectedNodeIds).not.toContain(2);
    });
  it('includes both annulus boundaries', () => {
    const spec = resolveJewelRadiusSpec(jewel('Thread of Hope', 'Large Ring'), 'poe1', tree, tree.nodes[1])!;
    expect(spec.affectedNodeIds).toEqual([3,4]);
  });
  it('preserves pre-3.16 geometry', () => {
    const legacy = { ...tree, version: '3_15' };
    expect(resolveJewelRadiusSpec(jewel('Synthetic', 'Small'), 'poe1', legacy, tree.nodes[1])!.outerRadius).toBe(800);
    expect(resolveJewelRadiusSpec(jewel('Thread of Hope', 'Small Ring'), 'poe1', legacy, tree.nodes[1])!.innerRadius).toBe(850);
  });
  it.each(['Very Small','Small','Medium-Small','Medium','Medium-Large','Large','Very Large','Massive'])
    ('Controlled Metamorphosis %s matches calc annulus', label => {
      const item = jewel('Controlled Metamorphosis', `${label} Ring`);
      const bounds = getPoe2JewelRadiusBounds(item);
      const spec = resolveJewelRadiusSpec(item, 'poe2', tree, tree.nodes[1])!;
      expect([spec.innerRadius,spec.outerRadius]).toEqual([bounds.inner,bounds.outer]);
    });
  it.each([['poe1','Impossible Escape'], ['poe2','From Nothing']] as const)('%s %s resolves remote keystone', (game, name) => {
    const spec = resolveJewelRadiusSpec(jewel(name, 'Small', ['Passives in radius of Chaos Inoculation can be Allocated without being connected to your tree']), game, tree)!;
    expect([spec.centerX,spec.centerY]).toEqual([3000,0]);
    expect(spec.affectedNodeIds).toContain(6);
    expect(spec.affectedNodeIds).not.toContain(2);
  });
  it('does not put an unresolved remote radius at the socket', () => {
    expect(resolveJewelRadiusSpec(jewel('From Nothing', 'Small', ['Passives in Radius of Missing can be Allocated without being connected']), 'poe2', tree, tree.nodes[1])).toBeNull();
  });
  it.each([['poe1','Lethal Pride',1800], ['poe1','Glorious Vanity',1800], ['poe2','Heroic Tragedy',1560], ['poe2','Undying Hate',1800]] as const)
    ('%s %s timeless defaults', (game,name,radius) => expect(resolveJewelRadiusSpec(jewel(name), game, tree, tree.nodes[1])!.outerRadius).toBe(radius));
  it('honors Time-Lost radius upgrades', () => {
    expect(resolveJewelRadiusSpec(jewel('Time-Lost', 'Medium', ['Upgrades Radius to Very Large']), 'poe2', tree, tree.nodes[1])!.outerRadius).toBe(1800);
  });
  it('defaults PoE 2 From Nothing without Radius header to Small (1200px) and formats Timeless radius headers accurately', () => {
    const fnSpec = resolveJewelRadiusSpec(
      jewel('From Nothing', undefined, ['Passives in Radius of Chaos Inoculation can be Allocated without being connected to your tree']),
      'poe2',
      tree,
      tree.nodes[1],
    );
    expect(fnSpec).not.toBeNull();
    expect(fnSpec!.outerRadius).toBe(1200);
  });
  it('ignores ordinary jewels without radius mechanics', () => {
    expect(resolveJewelRadiusSpec(jewel('Rare Diamond', undefined, ['10% increased Damage']), 'poe2', tree, tree.nodes[1])).toBeNull();
  });
});

import { beforeAll, describe, expect, it } from 'vitest';
import { createEmptyBuild } from '@webpob/data';
import { runCalcSetup } from '../calcSetup.js';
import { runCalcDefence } from '../calcDefence.js';
import { registerOracleData } from '../oracleTestFixtures.js';

beforeAll(registerOracleData);

function shield(node: number, inc: number, more = 0, cap = 75) {
  const build = createEmptyBuild('poe2');
  build.tree.treeVersion = '1_0';
  build.ascendancyId = 'Oracle';
  build.tree.allocatedNodeIds = node ? [5571, node] : [5571];
  build.skills = [];
  build.items.shield = { id: 'shield', name: 'Synthetic Shield', baseName: 'Synthetic Shield',
    rarity: 'RARE', slotType: 'Weapon 2', quality: 0, implicits: [], explicits: [],
    armourStats: { armour: 100, blockChance: 26 } };
  build.equipped['Weapon 2'] = 'shield';
  const setup = runCalcSetup(build);
  const common = { flags: 0, keywordFlags: 0, source: 'Synthetic' };
  setup.db.addMods([
    { ...common, name: 'BlockChance', value: inc, type: 'INC' },
    { ...common, name: 'BlockChance', value: more, type: 'MORE' },
    { ...common, name: 'BlockChanceMax', value: cap, type: 'OVERRIDE' },
  ]);
  const result = runCalcDefence(build, setup);
  return { ...result, overcap: setup.db.getEvalContext().stats.BlockChanceOverCap };
}

describe('PoE 2 round before block cap', () => {
  it.each([
    [16947, 29, 34, 37],
    [23005, 8, 28, 38],
    [24736, 0, 26, 30],
    [31955, 0, 26, 29],
    [33978, 10, 29, 31],
  ] as const)('matches the attack and spell pair for #%i', (id, inc, before, after) => {
    expect(shield(0, inc).defence).toMatchObject({ blockChance: before, spellBlockChance: before });
    expect(shield(id, inc).defence).toMatchObject({ blockChance: after, spellBlockChance: after });
  });

  it('rounds the product once and retains the rounded excess', () => {
    const result = shield(0, 10, 25, 30);
    expect(result.rawAttackBlock).toBe(36);
    expect(result.overcap).toBe(6);
    expect(result.defence).toMatchObject({ blockChance: 30, spellBlockChance: 30 });
  });
});

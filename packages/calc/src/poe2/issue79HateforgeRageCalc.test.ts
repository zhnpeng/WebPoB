import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { MANIFOLD_MASTER_NODE_ID, type Item } from '@webpob/core';
import {
  createEmptyBuild, findShortestPathToNode, getBaseItemStats, getTreeForGame, instantiateUniqueItem,
  type CompactUniquesPayload,
} from '@webpob/data';
import { canWieldTwoHandedMartialInOneHand, getActiveWeapons } from '../calcSharedHelpers.js';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';
import { resolveItemEffectiveStats } from '../localItem.js';
import { registerOracleData } from '../oracleTestFixtures.js';

beforeAll(registerOracleData);

function weapon(baseName: string): Item {
  return {
    id: baseName, name: baseName, baseName, slotType: 'Weapon 1', rarity: 'NORMAL', quality: 0,
    implicits: [], explicits: [], weaponStats: getBaseItemStats(baseName, 0, 'poe2')!.weapon,
  };
}

function duelist() {
  const build = createEmptyBuild('poe2');
  build.level = 90;
  build.classId = 'Duelist';
  build.ascendancyId = 'Master at Arms';
  build.activeWeaponSet = 1;
  const tree = getTreeForGame('poe2', '1_0');
  const giantsBlood = 32349;
  build.tree = {
    ...build.tree, treeVersion: '1_0', weaponSet1NodeIds: [], weaponSet2NodeIds: [], weaponSet3NodeIds: [],
    allocatedNodeIds: [
      50986, ...findShortestPathToNode(tree, new Set([50986]), giantsBlood),
      62386, ...findShortestPathToNode(tree, new Set([62386]), MANIFOLD_MASTER_NODE_ID),
    ],
  };
  const main = weapon('Greatsword');
  const off = weapon('Covetous Blade');
  const talisman = weapon('Alpha Talisman');
  build.items = { [main.id]: main, [off.id]: off, [talisman.id]: talisman };
  build.equipped = { 'Weapon 1': main.id, 'Weapon 2': off.id, 'Weapon 1 Set 3': talisman.id, Gloves: 'gloves' };
  build.skills = [{
    id: 'main', label: 'Eviscerate', enabled: true, includeInFullDps: true, weaponSets: [1],
    gems: [{ gemId: 'poe2_eviscerate', instanceId: 'eviscerate', level: 20, quality: 0, enabled: true }],
  }];
  build.mainSkillGroupId = 'main';
  build.config = {
    ...build.config, enemyArmour: 0, enemyEvasion: 0, rage: undefined, rawInputs: { useRage: true },
    conditionUsedGlorySkillInPast20Sec: false,
  };
  return build;
}

describe('Issue 79 – cultivated Hateforge on a dual-wielding Master at Arms', () => {
  it('applies local quality, both runes and the conditional Glory bonus to maximum Rage and Eviscerate', () => {
    const build = duelist();
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(true);
    expect(build.tree.allocatedNodeIds).toContain(MANIFOLD_MASTER_NODE_ID);
    expect(getActiveWeapons(build)).toMatchObject({
      main: { baseName: 'Greatsword', weaponStats: { twoHanded: true } },
      off: { baseName: 'Covetous Blade', weaponStats: { twoHanded: true } },
    });
    const catalog = JSON.parse(readFileSync(
      new URL('../../../../apps/web/public/data/poe2-uniques.json', import.meta.url), 'utf8',
    )) as CompactUniquesPayload;
    const acuity = instantiateUniqueItem('poe2', catalog.uniques.find(u => u.en === "Atziri's Acuity")!, 20);
    build.items.gloves = { ...acuity, id: 'gloves' };
    const before = calculateBuild(build);
    const gloves: Item = {
      id: 'gloves', name: 'Hateforge', baseName: 'Moulded Mitts', slotType: 'Gloves', rarity: 'UNIQUE',
      quality: 20, corrupted: true, sockets: 'S S', runes: ['Perfect Glacial Rune', 'Perfect Storm Rune'],
      implicits: [], explicits: [
        '318% increased Armour', 'Gain 4 Rage on Hit',
        'Gain a random Charge on reaching Maximum Rage, no more than once every 5.72 seconds',
        "{mutated}+10 maximum Rage if you've used a Skill that Requires Glory in the past 20 seconds",
        '+8 to Maximum Rage',
      ],
    };
    build.items.gloves = gloves;
    expect(resolveItemEffectiveStats(gloves, 'poe2').armourStats?.armour).toBe(446);
    const ordinary = calculateBuild(build);
    expect(ordinary.defence.coldResist - before.defence.coldResist).toBe(22);
    expect(ordinary.defence.lightningResist - before.defence.lightningResist).toBe(22);
    expect(runCalcSetup(build).db.sum('BASE', 'MaximumRage')).toBe(8);
    expect(ordinary.defence.maxRage).toBe(before.defence.maxRage! + 8);
    expect(ordinary.offence.hitDps).toBeGreaterThan(before.offence.hitDps);

    build.config.conditionUsedGlorySkillInPast20Sec = true;
    const glory = calculateBuild(build);
    expect(runCalcSetup(build).db.sum('BASE', 'MaximumRage')).toBe(18);
    expect(glory.defence.maxRage).toBe(before.defence.maxRage! + 18);
    expect(glory.offence.hitDps / ordinary.offence.hitDps).toBeCloseTo(1.48 / 1.38, 3);
  });
});

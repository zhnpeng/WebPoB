import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, GemDefinition, Item } from '@webpob/core';
import {
  createEmptyBuild,
  getBaseItemStats,
  hydrateCompactTree,
  registerBaseItems,
  registerGemsData,
  registerTreeData,
} from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { getPoe2SkillWeaponTypes } from '../multiPartAndMetaRuntime.js';
import { canSupportActiveSkill } from '../supportCompatibility.js';

const DATA_DIR = path.resolve(__dirname, '../../../../apps/web/public/data');

let poe2Gems: GemDefinition[] = [];
let trarthanNodeStats: string[] = [];

function gemByNameOrId(nameOrId: string): GemDefinition {
  const found = poe2Gems.find((g) => g.id === nameOrId || g.name.en === nameOrId);
  if (!found) {
    throw new Error(`PoE 2 gem not found in catalog: ${nameOrId}`);
  }
  return found;
}

function makeBaseItem(baseName: string, id = 'w'): Item {
  const stats = getBaseItemStats(baseName, 0, 'poe2');
  return {
    id,
    name: baseName,
    baseName,
    rarity: 'NORMAL',
    slotType: 'Any',
    quality: 0,
    implicits: [],
    explicits: [],
    sockets: '',
    ...(stats?.weapon ? { weaponStats: stats.weapon } : {}),
    ...(stats?.armour ? { armourStats: stats.armour } : {}),
  };
}

function makeBuild(
  skillNameOrId: string,
  weaponBase: string | null = 'Kopis',
  supports: string[] = [],
): Build {
  const b = createEmptyBuild('poe2');
  b.level = 90;
  b.tree = {
    ...b.tree,
    treeVersion: '1_0',
    allocatedNodeIds: [],
    weaponSet1NodeIds: [],
    weaponSet2NodeIds: [],
  };
  b.items = {};
  b.equipped = {};
  if (weaponBase) {
    b.items.w = makeBaseItem(weaponBase, 'w');
    b.equipped['Weapon 1'] = 'w';
  }
  if (!b.items.w?.weaponStats?.twoHanded) {
    b.items.s = makeBaseItem('Aged Tower Shield', 's');
    b.equipped['Weapon 2'] = 's';
  }
  Object.assign(b.config, {
    enemyIsBoss: 'None',
    enemyLevel: 1,
    enemyArmour: 0,
    enemyEvasion: 0,
    enemyFireResist: 0,
    enemyColdResist: 0,
    enemyLightningResist: 0,
    enemyChaosResist: 0,
    usePowerCharges: false,
    powerCharges: 0,
    enemyShocked: false,
    shockValue: 0,
    customMods: 'Hits cant be Evaded',
  });
  b.skills = [
    {
      id: 'sg',
      label: '',
      enabled: true,
      weaponSets: [1],
      gems: [skillNameOrId, ...supports].map((nameOrId, idx) => ({
        instanceId: idx === 0 ? 'a' : `s${idx}`,
        gemId: gemByNameOrId(nameOrId).id,
        level: 20,
        quality: 0,
        enabled: true,
      })),
    },
  ];
  b.mainSkillGroupId = 'sg';
  return b;
}

beforeAll(() => {
  const rawGems = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-gems.json'), 'utf8'));
  poe2Gems = registerGemsData('poe2', rawGems);
  registerBaseItems(JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-bases.json'), 'utf8')));
  const rawTree = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, 'poe2-tree-1_0.json'), 'utf8'),
  ) as Parameters<typeof hydrateCompactTree>[0];
  const tree = hydrateCompactTree(rawTree);
  registerTreeData(tree);
  trarthanNodeStats = tree.nodes[33420]?.stats ?? [];
});

describe('PoE 2 1.0 Round 2 — Skills, Weapons & Offence Regressions (A-01..A-08, C-01)', () => {
  describe('A-01: Catalog weaponRequirements, DualWieldOnly & RequiresBothHands enforcement', () => {
    it('resolves weapon requirements from catalog metadata for new 1.0 skills', () => {
      expect(getPoe2SkillWeaponTypes(gemByNameOrId('Sword Slash'))).toEqual(['One Hand Sword']);
      expect(getPoe2SkillWeaponTypes(gemByNameOrId('Dagger Stab'))).toEqual(['Dagger']);
      expect(getPoe2SkillWeaponTypes(gemByNameOrId('Blade Plunge'))).toEqual(['Two Hand Sword']);
      expect(getPoe2SkillWeaponTypes(gemByNameOrId('Shrapnel Trap'))).toEqual(['Trap']);
      expect(getPoe2SkillWeaponTypes(gemByNameOrId("Gladiator's Prowess"))).toEqual(['One Hand Sword']);
      expect(getPoe2SkillWeaponTypes(gemByNameOrId('Shield Throw'))).toEqual(['Shield']);
    });

    it('rejects invalid weapon pairings and enforces DualWieldOnly & RequiresBothHands', () => {
      const invalidCases: Array<[string, string | null]> = [
        ['Sword Slash', 'Adherent Bow'],
        ['Sword Slash', 'Akoyan Spear'],
        ['Dagger Stab', 'Claymore'],
        ['Blade Plunge', 'Basket Trap'],
        ['Shrapnel Trap', 'Claymore'],
        ["Gladiator's Prowess", 'Kopis'],
        ['Sword Slash', null],
      ];
      for (const [skillName, weaponBase] of invalidCases) {
        const res = calculateBuild(makeBuild(skillName, weaponBase));
        expect(res.offence.hitDps, `${skillName} with ${weaponBase ?? 'unarmed'}`).toBe(0);
      }

      // Valid single-weapon pairings succeed
      expect(calculateBuild(makeBuild('Sword Slash', 'Kopis')).offence.hitDps).toBeGreaterThan(150);
      expect(calculateBuild(makeBuild('Dagger Stab', 'Winged Dagger')).offence.hitDps).toBeGreaterThan(150);
      expect(calculateBuild(makeBuild('Blade Plunge', 'Claymore')).offence.hitDps).toBeGreaterThan(50);
      expect(calculateBuild(makeBuild('Shrapnel Trap', 'Basket Trap')).offence.hitDps).toBeGreaterThan(1);

      // DualWieldOnly (`Gladiator's Prowess`): works with dual 1H swords, rejected with sword + dagger
      const dualSword = makeBuild("Gladiator's Prowess", 'Kopis');
      dualSword.items.o = makeBaseItem('Sabre', 'o');
      dualSword.equipped['Weapon 2'] = 'o';
      expect(calculateBuild(dualSword).offence.hitDps).toBeGreaterThan(100);

      const mixedDual = makeBuild("Gladiator's Prowess", 'Kopis');
      mixedDual.items.o = makeBaseItem('Winged Dagger', 'o');
      mixedDual.equipped['Weapon 2'] = 'o';
      expect(calculateBuild(mixedDual).offence.hitDps).toBe(0);

      // RequiresBothHands (`Cyclone`): rejected with 1H sword + shield, works with 2H sword or dual 1H swords
      expect(calculateBuild(makeBuild('Cyclone', 'Kopis')).offence.hitDps).toBe(0);
      expect(calculateBuild(makeBuild('Cyclone', 'Claymore')).offence.hitDps).toBeGreaterThan(100);
      const dualCyclone = makeBuild('Cyclone', 'Kopis');
      dualCyclone.items.o = makeBaseItem('Sabre', 'o');
      dualCyclone.equipped['Weapon 2'] = 'o';
      expect(calculateBuild(dualCyclone).offence.hitDps).toBeGreaterThan(50);
    });
  });

  describe('C-01: Trarthan Ingenuity relaxes grenade weapon requirements in auto-swap & offence gate', () => {
    const makeWeapon = (id: string, weaponType: 'Sword' | 'Crossbow' | 'Wand', damage: number): Item => ({
      id,
      name: id,
      baseName: weaponType,
      rarity: 'RARE',
      slotType: 'Weapon 1',
      quality: 0,
      implicits: [],
      explicits: [],
      weaponStats: {
        physicalMin: damage,
        physicalMax: damage,
        attacksPerSecond: 1,
        critChance: 0,
        weaponType,
        twoHanded: weaponType !== 'Wand',
      },
    });

    it('keeps a main-hand martial weapon for Explosive Grenade when Trarthan Ingenuity is active', () => {
      expect(trarthanNodeStats.length).toBeGreaterThan(0);

      const base = makeBuild('Explosive Grenade', null);
      base.items = {
        s: makeWeapon('s', 'Sword', 1000),
        c: makeWeapon('c', 'Crossbow', 10),
      };
      base.equipped = { 'Weapon 1': 's', 'Weapon 1 Swap': 'c' };
      delete base.skills[0]!.weaponSets;

      // Negative control without keystone: unpinned swaps to 10-dmg Crossbow, pinned Set 1 is unusable
      const noKeystoneUnpinned = calculateBuild(base).offence.totalDps;
      expect(noKeystoneUnpinned).toBeGreaterThan(0);
      expect(noKeystoneUnpinned).toBeLessThan(100);

      const noKeystonePinned: Build = {
        ...base,
        skills: [{ ...base.skills[0]!, weaponSets: [1] }],
      };
      expect(calculateBuild(noKeystonePinned).offence.totalDps).toBe(0);

      // With Trarthan Ingenuity: unpinned keeps 1000-dmg Sword and matches pinned Set 1
      const withKeystone: Build = {
        ...base,
        config: {
          ...base.config,
          customMods: `${base.config.customMods}\n${trarthanNodeStats.join('\n')}`,
        },
      };
      const keystoneUnpinned = calculateBuild(withKeystone).offence.totalDps;
      const keystonePinned = calculateBuild({
        ...withKeystone,
        skills: [{ ...withKeystone.skills[0]!, weaponSets: [1] }],
      }).offence.totalDps;
      expect(keystoneUnpinned).toBeGreaterThan(1000);
      expect(keystonePinned).toBeCloseTo(keystoneUnpinned, 2);
    });

    it('preserves Crossbow requirement for non-grenade ammo skills and rejects non-martial weapons', () => {
      const ammoBuild = makeBuild('Armour Piercing Rounds', null);
      ammoBuild.items = { s: makeWeapon('s', 'Sword', 1000) };
      ammoBuild.equipped = { 'Weapon 1': 's' };
      ammoBuild.config.customMods += `\n${trarthanNodeStats.join('\n')}`;
      expect(calculateBuild(ammoBuild).offence.hitDps).toBe(0);

      const wandGrenade = makeBuild('Explosive Grenade', null);
      wandGrenade.items = { w: makeWeapon('w', 'Wand', 1000) };
      wandGrenade.equipped = { 'Weapon 1': 'w' };
      wandGrenade.config.customMods += `\n${trarthanNodeStats.join('\n')}`;
      expect(calculateBuild(wandGrenade).offence.hitDps).toBe(0);
    });
  });

  describe('A-02: Shield Throw uses shield stats rather than main-hand weapon stats', () => {
    it('requires an equipped shield and ignores main-hand weapon damage, crit, and attack speed', () => {
      const withKopis = makeBuild('Shield Throw', 'Kopis');
      const withSabre = makeBuild('Shield Throw', 'Sabre');
      const unarmedWithShield = makeBuild('Shield Throw', null);

      const kopisOff = calculateBuild(withKopis).offence;
      const sabreOff = calculateBuild(withSabre).offence;
      const unarmedOff = calculateBuild(unarmedWithShield).offence;

      expect(kopisOff.averageHit).toBeGreaterThan(0);
      expect(kopisOff.critChance).toBe(5);
      expect(kopisOff.speed).toBe(0.8);
      expect(sabreOff.averageHit).toBe(kopisOff.averageHit);
      expect(sabreOff.critChance).toBe(kopisOff.critChance);
      expect(sabreOff.speed).toBe(kopisOff.speed);
      expect(unarmedOff.averageHit).toBe(kopisOff.averageHit);
      expect(unarmedOff.critChance).toBe(kopisOff.critChance);
      expect(unarmedOff.speed).toBe(kopisOff.speed);

      // Removing the shield makes Shield Throw unusable
      delete withKopis.equipped['Weapon 2'];
      expect(calculateBuild(withKopis).offence.averageHit).toBe(0);
      expect(calculateBuild(withKopis).offence.hitDps).toBe(0);
    });

    it('scales Shield Throw physical hit strictly with shield Armour and Evasion', () => {
      const byArmour = [0, 150, 1500].map((armour) => {
        const b = makeBuild('Shield Throw', 'Kopis');
        b.items.s = {
          ...makeBaseItem('Synthetic Shield', 's'),
          armourStats: { armour, blockChance: 25 },
        };
        return calculateBuild(b).offence;
      });
      expect(byArmour[1]!.averageHit).toBeGreaterThan(byArmour[0]!.averageHit);
      expect(byArmour[2]!.averageHit).toBeGreaterThan(byArmour[1]!.averageHit);
      expect(byArmour[2]!.damageByType.Physical.average).toBeGreaterThan(
        byArmour[1]!.damageByType.Physical.average,
      );

      const byEvasion = [0, 300, 1200].map((evasion) => {
        const b = makeBuild('Shield Throw', 'Kopis');
        b.items.s = {
          ...makeBaseItem('Synthetic Shield', 's'),
          armourStats: { evasion, blockChance: 25 },
        };
        return calculateBuild(b).offence;
      });
      expect(byEvasion[1]!.averageHit).toBeGreaterThan(byEvasion[0]!.averageHit);
      expect(byEvasion[2]!.averageHit).toBeGreaterThan(byEvasion[1]!.averageHit);
    });
  });

  describe('A-03: Explicit non-ailment DoTs (Soul Extraction, Blood Pool, Candlemaker Incinerate)', () => {
    it('restores Soul Extraction base DoT, Decay bonus, Spell Damage scaling, and Blood Pool DoT', () => {
      const se = makeBuild('Soul Extraction');
      expect(calculateBuild(se).offence.totalDps).toBeCloseTo(151.6, 1);

      const seDecay: Build = {
        ...se,
        config: {
          ...se.config,
          rawInputs: { conditionEnemyHasDecay: true },
        },
      };
      expect(calculateBuild(seDecay).offence.totalDps).toBeCloseTo(151.6 + 1515.97, 1);

      const seSpellDmg: Build = {
        ...se,
        config: {
          ...se.config,
          customMods: `${se.config.customMods}\n100% increased Spell Damage`,
        },
      };
      expect(calculateBuild(seSpellDmg).offence.totalDps).toBeCloseTo(303.2, 1);

      const bp = makeBuild('Blood Pool');
      expect(calculateBuild(bp).offence.totalDps).toBeCloseTo(536.9, 1);

      // Candlemaker's Incinerate carries both hit damage and 348.43 Fire DoT/s (reflected in fullDps)
      const ci = makeBuild("Candlemaker's Incinerate");
      ci.skills[0]!.includeInFullDps = true;
      const ciOut = calculateBuild(ci);
      expect(ciOut.offence.fullDps ?? 0).toBeGreaterThan(ciOut.offence.hitDps + ciOut.offence.igniteDps + 300);
    });
  });

  describe('A-04: Blazing Glare base fire damage and hit/crit calculation', () => {
    it('calculates expected 300-520 Fire base hit and 5% crit chance at level 20', () => {
      const o = calculateBuild(makeBuild('Blazing Glare')).offence;
      expect(o.averageHit).toBeCloseTo(430.5, 2);
      expect(o.hitDps).toBeCloseTo(430.5, 2);
      expect(o.critChance).toBe(5);
      expect(o.totalDps).toBeGreaterThan(o.hitDps);
    });
  });

  describe('A-05: Viper Strike guaranteed Poison, Dual Wield extra stack & Poison-only magnitude scope', () => {
    it('inflicts guaranteed Poison with 120% more Poison magnitude and extra stack while dual wielding', () => {
      const synthDagger = (id: string): Item => ({
        ...makeBaseItem('Winged Dagger', id),
        weaponStats: {
          physicalMin: 100,
          physicalMax: 100,
          attacksPerSecond: 1,
          critChance: 0,
          weaponType: 'Dagger',
          twoHanded: false,
        },
      });
      const b = makeBuild('Viper Strike', 'Winged Dagger');
      b.items.w = synthDagger('w');
      b.config.customMods += '\nNever deal Critical Strikes';
      const singleOff = calculateBuild(b).offence;
      expect(singleOff.averageHit).toBeCloseTo(217, 2);
      expect(singleOff.poisonDps).toBeCloseTo(95.48, 2);

      // Dual-wielding two identical daggers enables +1 max Poison stack (2 stacks vs 1)
      const dw = makeBuild('Viper Strike', 'Winged Dagger');
      dw.items.w = synthDagger('w');
      dw.items.o = synthDagger('o');
      dw.equipped['Weapon 2'] = 'o';
      dw.config.customMods += '\nNever deal Critical Strikes\n100% increased Attack Speed';
      const dwOff = calculateBuild(dw).offence;
      // Dual-wield hit has 30% less damage (151.9), but 2 sustainable stacks give ~2 * (151.9 * 0.2 * 2.2) = 133.67
      expect(dwOff.poisonDps).toBeGreaterThan(singleOff.poisonDps * 1.25);

      // Negative control: Viper Strike's 120% more Poison magnitude must NOT scale Bleed
      const bleedControl = makeBuild('Viper Strike', 'Winged Dagger');
      bleedControl.items.w = synthDagger('w');
      bleedControl.config.customMods += '\nNever deal Critical Strikes\n100% chance to inflict Bleeding on Hit';
      const bleedOff = calculateBuild(bleedControl).offence;
      // Base PoE 2 bleed is 15% of 217 = 32.55 (NOT 32.55 * 2.2 = 71.61)
      expect(bleedOff.bleedDps).toBeCloseTo(32.55, 1);
    });
  });

  describe('A-06: Continuous ManaPerMinute channel costs are not re-multiplied by skill speed', () => {
    it('reports exact per-second mana rates independent of cast/attack speed and preserves fractional cost scaling', () => {
      const expectedPerSec: Array<[string, string, number]> = [
        ["Candlemaker's Incinerate", 'Kopis', 49],
        ['Soul Extraction', 'Kopis', 86],
        ['Blade Vortex', 'Winged Dagger', 27],
        ['Blade Plunge', 'Claymore', 53],
        ["Maligaro's Extraction", 'Kopis', 32],
        ['Cyclone', 'Claymore', 49],
      ];
      for (const [skill, weapon, expected] of expectedPerSec) {
        const o = calculateBuild(makeBuild(skill, weapon)).offence;
        expect(o.manaCost, `${skill} upfront manaCost`).toBe(0);
        expect(o.manaPerSecond, `${skill} manaPerSecond`).toBe(expected);
      }

      // Increasing cast speed doubles speed but must NOT multiply continuous per-second cost
      const fastInc = makeBuild("Candlemaker's Incinerate");
      fastInc.config.customMods += '\n100% increased Cast Speed';
      const fastOff = calculateBuild(fastInc).offence;
      expect(fastOff.speed).toBe(8);
      expect(fastOff.manaPerSecond).toBe(49);

      // Cost modifiers apply once and preserve fractional per-second precision (49 * 1.5 = 73.5)
      const costlyInc = makeBuild("Candlemaker's Incinerate");
      costlyInc.config.customMods += '\n50% increased Mana Cost of Skills';
      expect(calculateBuild(costlyInc).offence.manaPerSecond).toBe(73.5);

      // Negative control: upfront-cost spell (Spark) still multiplies manaCost by cast speed
      const sparkBase = calculateBuild(makeBuild('Spark')).offence;
      const sparkFast = makeBuild('Spark');
      sparkFast.config.customMods += '\n100% increased Cast Speed';
      const sparkFastOff = calculateBuild(sparkFast).offence;
      expect(sparkBase.manaCost).toBeGreaterThan(0);
      expect(sparkFastOff.manaPerSecond).toBeGreaterThan(sparkBase.manaPerSecond * 1.8);
    });
  });

  describe('A-07: Multitrap support compatibility with PoE 2 trap-throwing skills', () => {
    it('accepts all eight ordinary PoE 2 trap skills and rejects utility trap-tag skills', () => {
      const multitrap = gemByNameOrId('Multitrap');
      const ordinaryTraps = [
        'Shrapnel Trap',
        'Poison Trap',
        'Fire Trap',
        'Concussive Trap',
        'Freezing Trap',
        'Electrocution Trap',
        'Null Trap',
        'Cluster Trap',
      ];
      for (const trapName of ordinaryTraps) {
        expect(canSupportActiveSkill(multitrap, gemByNameOrId(trapName)), trapName).toBe(true);
        const before = calculateBuild(makeBuild(trapName, 'Basket Trap')).offence;
        const after = calculateBuild(makeBuild(trapName, 'Basket Trap', ['Multitrap'])).offence;
        expect(after.averageHit).toBeCloseTo(before.averageHit * 0.7, 1);
      }

      // Negative controls: utility skills with trap tag and non-trap skills remain rejected
      expect(canSupportActiveSkill(multitrap, gemByNameOrId('Detonate'))).toBe(false);
      expect(canSupportActiveSkill(multitrap, gemByNameOrId('Contingency Plan'))).toBe(false);
      expect(canSupportActiveSkill(multitrap, gemByNameOrId('Sword Slash'))).toBe(false);
      expect(canSupportActiveSkill(multitrap, gemByNameOrId('Spark'))).toBe(false);
    });
  });

  describe('A-08: Elemental Penetration support penetrates positive enemy elemental resistance', () => {
    it('applies 30% elemental penetration on Shard of Winter vs 50% resist and respects PoE 2 zero-resist floor', () => {
      const base50 = makeBuild('Shard of Winter', 'Kopis');
      base50.config.enemyColdResist = 50;
      const pen50 = makeBuild('Shard of Winter', 'Kopis', ['Elemental Penetration']);
      pen50.config.enemyColdResist = 50;

      const baseOff = calculateBuild(base50).offence;
      const penOff = calculateBuild(pen50).offence;
      expect(baseOff.offenceSummary?.dominantPenetrationPct).toBe(0);
      expect(penOff.offenceSummary?.dominantPenetrationPct).toBe(30);
      // 50% -> 20% resist multiplies hit by 0.8 / 0.5 = 1.6x
      expect(penOff.averageHit).toBeCloseTo(baseOff.averageHit * 1.6, 1);
      expect(penOff.hitDps).toBeCloseTo(baseOff.hitDps * 1.6, 1);

      // Negative control: at 0% Cold Resist, PoE 2 penetration cannot push resistance below 0%
      const base0 = makeBuild('Shard of Winter', 'Kopis');
      const pen0 = makeBuild('Shard of Winter', 'Kopis', ['Elemental Penetration']);
      expect(calculateBuild(pen0).offence.hitDps).toBeCloseTo(calculateBuild(base0).offence.hitDps, 2);
    });
  });
});

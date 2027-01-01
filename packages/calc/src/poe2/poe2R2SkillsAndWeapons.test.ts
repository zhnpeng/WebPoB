import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type Build, type GemDefinition, type Item, type Mod } from '@webpob/core';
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
import { runCalcSetup } from '../calcSetup.js';
import { runCalcDefence } from '../calcDefence.js';
import { computeOffence } from '../calcOffence.js';
import { computeSkillResourceCosts } from '../offenceCostAndScaling.js';
import { ModDB } from '../modDb.js';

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
    b.items.s = makeBaseItem(skillNameOrId === 'Shield Throw' ? 'Soaring Targe' : 'Aged Tower Shield', 's');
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
      expect(getPoe2SkillWeaponTypes(gemByNameOrId('Sword Slash'))).toEqual(['One Hand Sword', 'Two Hand Sword']);
      expect(getPoe2SkillWeaponTypes(gemByNameOrId('Dagger Stab'))).toEqual(['Dagger']);
      expect(getPoe2SkillWeaponTypes(gemByNameOrId('Blade Plunge'))).toEqual(['Two Hand Sword']);
      expect(getPoe2SkillWeaponTypes(gemByNameOrId('Shrapnel Trap'))).toEqual(['Trap']);
      expect(getPoe2SkillWeaponTypes(gemByNameOrId("Gladiator's Prowess"))).toEqual(['One Hand Sword']);
      expect(getPoe2SkillWeaponTypes(gemByNameOrId('Shield Throw'))).toEqual(['Buckler', 'Targe']);
    });

    it('rejects invalid weapon pairings and enforces DualWieldOnly & RequiresBothHands', () => {
      const invalidCases: Array<[string, string | null]> = [
        ['Sword Slash', 'Adherent Bow'],
        ['Sword Slash', 'Akoyan Spear'],
        ['Sword Slash', 'Bandit Mace'],
        ['Sword Slash', 'Temple Maul'],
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
      expect(calculateBuild(makeBuild('Sword Slash', 'Flamberge')).offence.hitDps).toBeGreaterThan(150);
      expect(calculateBuild(makeBuild('Dagger Stab', 'Winged Dagger')).offence.hitDps).toBeGreaterThan(150);
      expect(calculateBuild(makeBuild('Blade Plunge', 'Claymore')).offence.hitDps).toBeGreaterThan(50);
      expect(calculateBuild(makeBuild('Shrapnel Trap', 'Basket Trap')).offence.hitDps).toBeGreaterThan(1);

      // DualWieldOnly (`Gladiator's Prowess`): works with dual 1H swords (with 0.45s additional base attack time), rejected with sword + dagger
      const dualSword = makeBuild("Gladiator's Prowess", 'Kopis');
      dualSword.items.o = makeBaseItem('Sabre', 'o');
      dualSword.equipped['Weapon 2'] = 'o';
      expect(calculateBuild(dualSword).offence.hitDps).toBeGreaterThan(50);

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
          ...makeBaseItem('Soaring Targe', 's'),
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
          ...makeBaseItem('Soaring Targe', 's'),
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
      se.skills[0]!.includeInFullDps = true;
      expect(calculateBuild(se).offence.fullDps).toBeCloseTo(151.6, 1);

      const seDecay: Build = {
        ...se,
        config: {
          ...se.config,
          rawInputs: { conditionEnemyHasDecay: true },
        },
      };
      expect(calculateBuild(seDecay).offence.fullDps).toBeCloseTo(151.6 + 1515.97, 1);

      const seSpellDmg: Build = {
        ...se,
        config: {
          ...se.config,
          customMods: `${se.config.customMods}\n100% increased Spell Damage`,
        },
      };
      expect(calculateBuild(seSpellDmg).offence.fullDps).toBeCloseTo(303.2, 1);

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
    it('calculates expected Fire base hit and 7% crit chance at level 20', () => {
      const o = calculateBuild(makeBuild('Blazing Glare')).offence;
      expect(o.averageHit).toBeCloseTo(488.99, 2);
      expect(o.hitDps).toBeCloseTo(478, 2);
      expect(o.critChance).toBe(7);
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
      // Base PoE 2 bleed is 30% of 217 = 65.10 (unaffected by the extra hit damage)
      expect(bleedOff.bleedDps).toBeCloseTo(65.10, 1);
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
      const multiUseTraps = [
        'Shrapnel Trap',
        'Poison Trap',
        'Fire Trap',
        'Concussive Trap',
        'Freezing Trap',
        'Electrocution Trap',
      ];
      for (const trapName of multiUseTraps) {
        expect(canSupportActiveSkill(multitrap, gemByNameOrId(trapName)), trapName).toBe(true);
        const before = calculateBuild(makeBuild(trapName, 'Basket Trap')).offence;
        const after = calculateBuild(makeBuild(trapName, 'Basket Trap', ['Multitrap'])).offence;
        expect(Math.abs(after.averageHit - before.averageHit * 0.8)).toBeLessThanOrEqual(0.5);
      }
      // PoE 2 1.0.1 Multitrap adds -1 Cooldown use: 1-use traps drop to 0 stored uses without +1 Cooldown Use.
      for (const trapName of ['Null Trap', 'Cluster Trap']) {
        expect(canSupportActiveSkill(multitrap, gemByNameOrId(trapName)), trapName).toBe(true);
        const disabled = calculateBuild(makeBuild(trapName, 'Basket Trap', ['Multitrap'])).offence;
        expect(disabled.storedUses).toBe(0);
        expect(disabled.averageHit).toBe(0);
        expect(disabled.totalDps).toBe(0);
        const before = calculateBuild(makeBuild(trapName, 'Basket Trap')).offence;
        const withExtraUse = makeBuild(trapName, 'Basket Trap', ['Multitrap']);
        withExtraUse.config.customMods = 'Non-Instant Skills with Cooldowns have +1 Cooldown Use';
        const enabled = calculateBuild(withExtraUse).offence;
        expect(enabled.storedUses).toBe(1);
        expect(Math.abs(enabled.averageHit - before.averageHit * 0.8)).toBeLessThanOrEqual(0.5);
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

describe('Round 2 review regressions — authoritative levels and scoped modifiers', () => {
  it('keeps Viper Strike quality magnitude exclusive to Poison', () => {
    const build = makeBuild('Viper Strike', 'Winged Dagger');
    build.items.w!.weaponStats = {
      weaponType: 'Dagger', twoHanded: false, physicalMin: 100, physicalMax: 100,
      attacksPerSecond: 1, critChance: 0,
    };
    build.config.customMods += '\nNever deal Critical Strikes\n100% chance to inflict Bleeding on Hit';
    const q0 = calculateBuild(build).offence;
    build.skills[0]!.gems[0]!.quality = 20;
    const q20 = calculateBuild(build).offence;
    expect(q0.bleedDps).toBeGreaterThan(0);
    expect(q20.bleedDps).toBe(q0.bleedDps);
    expect(q20.poisonDps).toBeGreaterThan(q0.poisonDps * 1.15);
  });

  it('scopes older Viper Strike quality metadata through the defensive fallback', () => {
    const active = gemByNameOrId('Viper Strike');
    const originalBase = active.compiledMods;
    const originalQuality = active.qualityCompiledMods;
    const unscoped = (mods: typeof originalBase) => mods?.map(mod =>
      mod.name === 'AilmentMagnitude' ? { ...mod, keywordFlags: 0 } : mod);
    try {
      active.compiledMods = unscoped(originalBase);
      active.qualityCompiledMods = unscoped(originalQuality);
      const build = makeBuild('Viper Strike', 'Winged Dagger');
      build.items.w!.weaponStats = {
        weaponType: 'Dagger', twoHanded: false, physicalMin: 100, physicalMax: 100,
        attacksPerSecond: 1, critChance: 0,
      };
      build.config.customMods += '\nNever deal Critical Strikes\n100% chance to inflict Bleeding on Hit';
      const q0 = calculateBuild(build).offence;
      build.skills[0]!.gems[0]!.quality = 20;
      const q20 = calculateBuild(build).offence;
      expect(q0.bleedDps).toBeCloseTo(65.10, 2);
      expect(q20.bleedDps).toBe(q0.bleedDps);
      expect(q20.poisonDps).toBeGreaterThan(q0.poisonDps * 1.15);
    } finally {
      active.compiledMods = originalBase;
      active.qualityCompiledMods = originalQuality;
    }
  });

  it.each(['Spark', 'Fireball', 'Arc', 'Frostbolt', 'Lightning Bolt', 'Eye of Winter',
    'Ball Lightning', 'Shard of Winter'])(
    'supports the hitting component of %s with Elemental Penetration', name => {
      const active = gemByNameOrId(name);
      expect(canSupportActiveSkill(gemByNameOrId('Elemental Penetration'), active)).toBe(true);
      const build = makeBuild(name);
      Object.assign(build.config, { enemyFireResist: 50, enemyColdResist: 50, enemyLightningResist: 50 });
      build.config.customMods += '\nNever deal Critical Strikes';
      const before = calculateBuild(build).offence;
      build.skills[0]!.gems.push({ instanceId: 'pen', gemId: gemByNameOrId('Elemental Penetration').id,
        level: 20, quality: 0, enabled: true });
      const after = calculateBuild(build).offence;
      expect(before.hitDps).toBeGreaterThan(0);
      expect(after.offenceSummary?.dominantPenetrationPct).toBe(30);
      expect(after.hitDps).toBeCloseTo(before.hitDps * 1.6, 1);
    },
  );

  it("treats Candlemaker's Incinerate as fakeHit (zero direct hit DPS while preserving DoT/Ignite)", () => {
    const active = gemByNameOrId("Candlemaker's Incinerate");
    expect(canSupportActiveSkill(gemByNameOrId('Elemental Penetration'), active)).toBe(true);
    const build = makeBuild("Candlemaker's Incinerate");
    build.skills[0]!.includeInFullDps = true;
    build.config.customMods += '\nNever deal Critical Strikes';
    const offence = calculateBuild(build).offence;
    expect(offence.averageHit).toBe(0);
    expect(offence.hitDps).toBe(0);
    expect(offence.totalDps).toBe(0);
    expect(offence.igniteDps).toBeGreaterThan(0);
    expect(offence.fullDps).toBeGreaterThan(0);
  });

  it.each(['Soulrend', 'Contagion', 'Soul Extraction', 'Essence Drain'])(
    'does not change chaos or pure DoT damage for %s', name => {
      const build = makeBuild(name);
      build.config.enemyChaosResist = 50;
      const before = calculateBuild(build).offence;
      build.skills[0]!.gems.push({ instanceId: 'pen', gemId: gemByNameOrId('Elemental Penetration').id,
        level: 20, quality: 0, enabled: true });
      const after = calculateBuild(build).offence;
      expect(after.totalDps).toBe(before.totalDps);
      if (name === 'Contagion' || name === 'Soul Extraction') {
        expect(canSupportActiveSkill(gemByNameOrId('Elemental Penetration'), gemByNameOrId(name))).toBe(false);
      } else {
        expect(canSupportActiveSkill(gemByNameOrId('Elemental Penetration'), gemByNameOrId(name))).toBe(true);
      }
    },
  );

  it('preserves PoE 1 Elemental Penetration and does not normalize PoE 1 Damage to Hit', () => {
    const gems = registerGemsData('poe1', JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe1-gems.json'), 'utf8')));
    const spark = gems.find(g => g.id === 'poe1_spark')!;
    const pen = gems.find(g => g.id === 'poe1_supportelementalpenetration')!;
    expect(canSupportActiveSkill(pen, spark)).toBe(true);
    expect(canSupportActiveSkill({ ...pen, requireSkillTypes: ['Hit'], excludeSkillTypes: [] },
      { ...spark, skillTypes: ['Spell', 'Damage'] })).toBe(false);
    const build = createEmptyBuild('poe1');
    build.config.enemyIsBoss = 'None';
    build.config.enemyLightningResist = 50;
    build.config.customMods = 'Never deal Critical Strikes';
    build.skills = [{ id: 'main', enabled: true, label: '', gems: [
      { instanceId: 'spark', gemId: spark.id, level: 20, quality: 0, enabled: true },
    ] }];
    build.mainSkillGroupId = 'main';
    const before = calculateBuild(build).offence.hitDps;
    build.skills[0]!.gems.push({ instanceId: 'pen', gemId: pen.id, level: 20, quality: 0, enabled: true });
    expect(before).toBeGreaterThan(0);
    expect(calculateBuild(build).offence.hitDps).toBeCloseTo(before * 1.56, 1);
  });

  const dotCases = [
    ['Soul Extraction', [2.5833, 151.6, 789.3667], [25.9, 1515.9667, 7893.6], [5.5167, 209.6333, 1113.2], [55.1333, 2096.3167, 11132.0667]],
    ["Candlemaker's Incinerate", [11.65, 348.4333, 1248.6167], [0, 0, 0], [21.3833, 450.3667, 1615.9667], [0, 0, 0]],
    ['Blood Pool', [9.1667, 536.9, 2795.65], [0, 0, 0], [19.5333, 742.45, 3942.6], [0, 0, 0]],
  ] as const;
  for (const [name, base, decay, boosted, boostedDecay] of dotCases) {
    it.each([1, 20, 30])(`${name} uses GGG 1.0.0.1 level %i DoT and +2 levels`, level => {
      const index = [1, 20, 30].indexOf(level);
      for (const bonus of [0, 2]) {
        for (const hasDecay of [false, true]) {
          const build = makeBuild(name);
          build.skills[0]!.gems[0]!.level = level;
          build.skills[0]!.includeInFullDps = true;
          build.config.customMods += '\nNever deal Critical Strikes';
          if (bonus) build.config.customMods += '\n+2 to Level of all Skills';
          build.config.rawInputs = { conditionEnemyHasDecay: hasDecay };
          const offence = calculateBuild(build).offence;
          const actualDot = offence.fullDps! - offence.hitDps - offence.igniteDps - offence.poisonDps - offence.bleedDps;
          const expected = (bonus ? boosted : base)[index]! + (hasDecay ? (bonus ? boostedDecay : decay)[index]! : 0);
          expect(actualDot).toBeCloseTo(expected, 1);
        }
      }
    });
  }

  it.each(['tree', 'weapon'] as const)('evaluates Trarthan Ingenuity on the candidate set via %s', source => {
    const build = makeBuild('Explosive Grenade', 'Attuned Wand');
    build.items.alt = makeBaseItem('Kopis', 'alt');
    build.equipped['Weapon 1 Swap'] = 'alt';
    delete build.skills[0]!.weaponSets;
    if (source === 'tree') build.tree.weaponSet2NodeIds = [33420];
    else build.items.alt.explicits = trarthanNodeStats;
    const automatic = calculateBuild(build).offence.hitDps;
    build.skills[0]!.weaponSets = [2];
    expect(automatic).toBeGreaterThan(0);
    expect(automatic).toBe(calculateBuild(build).offence.hitDps);
  });

  it.each(['tree', 'weapon'] as const)('does not leak Set 1 Trarthan Ingenuity from %s onto Set 2', source => {
    const build = makeBuild('Explosive Grenade', 'Attuned Wand');
    build.items.alt = makeBaseItem('Kopis', 'alt');
    build.equipped['Weapon 1 Swap'] = 'alt';
    delete build.skills[0]!.weaponSets;
    if (source === 'tree') build.tree.weaponSet1NodeIds = [33420];
    else build.items.w!.explicits = trarthanNodeStats;
    expect(calculateBuild(build).offence.hitDps).toBe(0);
    build.skills[0]!.weaponSets = [2];
    expect(calculateBuild(build).offence.hitDps).toBe(0);
  });

  it.each([
    ['Melee1HMacePlayer', 'Bandit Mace', false],
    ['Melee2HMacePlayer', 'Temple Maul', false],
    ['MeleeMaceMacePlayer', 'Bandit Mace', true],
  ] as const)('selects %s consistently for pinned and automatic weapon sets', (skillId, base, dual) => {
    const build = makeBuild('Mace Strike', 'Kopis');
    build.skills[0]!.gems[0]!.skillIdAttr = skillId;
    build.items.alt = makeBaseItem(base, 'alt');
    build.equipped['Weapon 1 Swap'] = 'alt';
    if (dual) {
      build.items.off = makeBaseItem('Bandit Mace', 'off');
      build.equipped['Weapon 2 Swap'] = 'off';
    }
    expect(calculateBuild(build).offence.hitDps).toBe(0);
    delete build.skills[0]!.weaponSets;
    const automatic = calculateBuild(build).offence.hitDps;
    build.skills[0]!.weaponSets = [2];
    expect(automatic).toBeGreaterThan(0);
    expect(automatic).toBe(calculateBuild(build).offence.hitDps);
    if (dual) {
      delete build.equipped['Weapon 2 Swap'];
      expect(calculateBuild(build).offence.hitDps).toBe(0);
      delete build.skills[0]!.weaponSets;
      expect(calculateBuild(build).offence.hitDps).toBe(0);
    }
  });

  it.each(['-10 to Total Mana Cost of Skills', '-10 to Mana Cost of Skills'])(
    'ignores upfront flat reduction %s for continuous costs', line => {
      const build = makeBuild("Candlemaker's Incinerate");
      build.config.customMods += `\n${line}`;
      expect(calculateBuild(build).offence).toMatchObject({ manaCost: 0, manaPerSecond: 49 });
    },
  );

  it.each([['20% reduced Mana Cost of Skills', 39.2], ['20% increased Mana Cost of Skills', 58.8]] as const)(
    'applies continuous percentage modifier %s', (line, expected) => {
      const build = makeBuild("Candlemaker's Incinerate");
      build.config.customMods += `\n${line}`;
      expect(calculateBuild(build).offence).toMatchObject({ manaCost: 0, manaPerSecond: expected });
    },
  );

  it('converts continuous mana costs into Life per second without adding upfront reductions', () => {
    const build = makeBuild("Candlemaker's Incinerate");
    build.config.customMods += '\nBlood Magic\n-10 to Total Mana Cost of Skills\n100% increased Cast Speed';
    expect(calculateBuild(build).offence).toMatchObject({ manaCost: 0, manaPerSecond: 0, lifePerSecond: 49 });
    expect(calculateBuild(build).offence.lifeCost ?? 0).toBe(0);
  });

  it('excludes all upfront buckets and preserves fractional continuous resource conversions', () => {
    const build = makeBuild("Candlemaker's Incinerate");
    const db = new ModDB();
    for (const name of ['ManaCost', 'Cost', 'ManaCostBase', 'ManaCostNoMult']) {
      db.addMod({ name, type: 'BASE', value: 100, flags: 0, keywordFlags: 0, source: 'Synthetic' });
    }
    db.addMod({ name: 'HybridManaAndLifeCost_Life', type: 'BASE', value: 50, flags: 0, keywordFlags: 0, source: 'Synthetic' });
    const input = {
      activeLevelEntry: undefined, activeDef: gemByNameOrId("Candlemaker's Incinerate"), activeLevel: 20,
      build, compatibleSupportNames: new Set<string>(), poe1SupportCostMultiplier: 1,
      skillDb: db, flags: ModFlag.Spell, kwFlags: 0, isAttack: false,
      effectiveSkillTypeSet: new Set(['channel']), _defence: calculateBuild(build).defence,
    };
    expect(computeSkillResourceCosts(input)).toMatchObject({
      manaCost: 0, lifeCost: 0, manaPerSecond: 24.5, lifePerSecond: 24.5,
    });
    db.addMod({ name: 'CostESInsteadOfManaOrLife', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: 'Synthetic' });
    expect(computeSkillResourceCosts(input)).toMatchObject({
      manaCost: 0, lifeCost: 0, manaPerSecond: 0, lifePerSecond: 0, energyShieldPerSecond: 49,
    });
  });

  it.each([[1, 3, 5, 0.4], [20, 20, 29, 1.25], [30, 34, 51, 2.03]])(
    'uses authoritative Shield Throw level %i base and per-15 shield scaling', (level, min, max, multiplier) => {
      for (const [armour, evasion] of [[0, 0], [149, 0], [0, 151], [104, 50]]) {
        const build = makeBuild('Shield Throw');
        build.skills[0]!.gems[0]!.level = level!;
        build.config.customMods += '\nNever deal Critical Strikes';
        build.items.s!.armourStats = { armour, evasion, blockChance: 25 };
        const chunks = Math.floor((armour! + evasion!) / 15);
        const physical = calculateBuild(build).offence.damageByType.Physical;
        expect(physical.min).toBe(Math.round((min! + 3 * chunks) * multiplier!));
        expect(physical.max).toBe(Math.round((max! + 5 * chunks) * multiplier!));
        // Output averages round to two decimals from the integer-rounded min and max ranges.
        const expectedAverage = (physical.min + physical.max) / 2;
        expect(Math.abs(physical.average - expectedAverage)).toBeLessThanOrEqual(0.00500001);
      }
    },
  );

  function withCanonicalMods(build: Build, mods: Mod[]) {
    const setup = runCalcSetup(build);
    setup.db.addMods(mods);
    const defence = runCalcDefence(build, setup);
    return computeOffence(build, setup.db, defence.defence, setup.uniqueGearResult, setup.activePower,
      setup.auraMinionDb, setup.auraEnemyDb, setup.preUniqueRes, defence.postUniqueRes, setup.expandPoe2LocalRunes);
  }

  it.each(['Fire', 'Cold', 'Lightning'] as const)('scales only weapon-local %s for Warband thrown-weapon modifiers', element => {
    const build = makeBuild('Sword Slash');
    build.config.customMods += '\nNever deal Critical Strikes\nAdds 100 to 100 ' + element + ' Damage to Attacks';
    build.items.w!.weaponStats = {
      weaponType: 'Sword', twoHanded: false, physicalMin: 100, physicalMax: 100,
      attacksPerSecond: 1, critChance: 0, elementalDamage: { [element]: [20, 40] },
    };
    const canonical: Mod = { name: `ThrownWeapon${element}DamagePctAsAdded${element}`,
      type: 'BASE', value: 50, flags: ModFlag.Attack, keywordFlags: 0, source: 'Synthetic Warband' };
    const before = withCanonicalMods(build, []);
    const after = withCanonicalMods(build, [canonical]);
    const multiplier = gemByNameOrId('Sword Slash').attackDamageMultiplierPct! / 100;
    expect(before.damageByType[element].min).toBe(Math.round(120 * multiplier));
    expect(after.damageByType[element].min).toBe(Math.round(130 * multiplier));
    expect(before.damageByType[element].max).toBe(Math.round(140 * multiplier));
    expect(after.damageByType[element].max).toBe(Math.round(160 * multiplier));
    // Both hands contribute only their local ranges, averaged exactly once.
    build.items.off = { ...build.items.w!, id: 'off', weaponStats: { ...build.items.w!.weaponStats!,
      elementalDamage: { [element]: [60, 80] } } };
    build.equipped['Weapon 2'] = 'off';
    const dualBefore = withCanonicalMods(build, []);
    const dualAfter = withCanonicalMods(build, [canonical]);
    expect(dualBefore.damageByType[element].min).toBe(
      Math.round((Math.round(120 * multiplier) + Math.round(160 * multiplier)) / 2),
    );
    expect(dualAfter.damageByType[element].min).toBe(
      Math.round((Math.round(130 * multiplier) + Math.round(190 * multiplier)) / 2),
    );
    expect(dualBefore.damageByType[element].max).toBe(
      Math.round((Math.round(140 * multiplier) + Math.round(180 * multiplier)) / 2),
    );
    expect(dualAfter.damageByType[element].max).toBe(
      Math.round((Math.round(160 * multiplier) + Math.round(220 * multiplier)) / 2),
    );
    delete build.equipped['Weapon 2'];
    delete build.items.w!.weaponStats!.elementalDamage;
    build.config.customMods += '\n50% of Physical Damage Converted to ' + element + ' Damage';
    expect(withCanonicalMods(build, [canonical]).damageByType[element]).toEqual(withCanonicalMods(build, []).damageByType[element]);
  });
});

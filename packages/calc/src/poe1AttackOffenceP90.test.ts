import fs from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import type { Build, GemInstance, Item } from "@webpob/core";
import { createSamplePoe1Build, hydrateCompactTree, registerGemsData, registerTreeData } from "@webpob/data";
import { calculateBuild } from "./engine.js";

function gem(gemId: string, quality = 0): GemInstance {
  return { instanceId: gemId, gemId, level: 20, quality, enabled: true };
}

function fixture(skill = 'poe1_groundslam', quality = 0, mods = ''): Build {
  const sample = createSamplePoe1Build();
  const weapon: Item = {
    id: 'synthetic-axe', name: 'Synthetic Axe', baseName: 'Vaal Axe', rarity: 'RARE',
    slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
    weaponStats: { weaponType: 'Axe', twoHanded: true, physicalMin: 100, physicalMax: 100, attacksPerSecond: 2, critChance: 0 },
  };
  return {
    ...sample, classId: 'Marauder', ascendancyId: 'None',
    items: { [weapon.id]: weapon }, equipped: { 'Weapon 1': weapon.id },
    tree: { ...sample.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] },
    skills: [{ id: 'attack', label: 'Synthetic Attack', enabled: true, gems: [gem(skill, quality)] }],
    mainSkillGroupId: 'attack',
    config: { ...sample.config, enemyArmour: 0, enemyShocked: false,
      rawInputs: {}, customMods: `Your Hits can't be Evaded\n${mods}` },
  };
}

function shieldFixture(): Build {
  const build = fixture('poe1_shieldcrush');
  const shield: Item = { id: 'shield', name: 'Synthetic Shield', baseName: 'Tower Shield',
    rarity: 'RARE', slotType: 'Weapon 2', quality: 0, implicits: [], explicits: [],
    armourStats: { armour: 1500, blockChance: 24 } };
  build.items[shield.id] = shield;
  build.equipped['Weapon 2'] = shield.id;
  return build;
}

describe('PoE 1 attack offence mechanisms', () => {
  beforeAll(() => {
    const data = new URL('../../../apps/web/public/data/', import.meta.url);
    registerGemsData('poe1', JSON.parse(fs.readFileSync(new URL('poe1-gems.json', data), 'utf8')));
    registerTreeData(hydrateCompactTree(JSON.parse(fs.readFileSync(new URL('poe1-tree-3_30.json', data), 'utf8'))));
  });

  it('applies the enabled Ambush buff to melee critical chance and multiplier', () => {
    const build = fixture();
    build.items['synthetic-axe']!.weaponStats!.critChance = 5;
    const plain = calculateBuild(build).offence;
    build.skills.push({ id: 'ambush', label: 'Ambush', enabled: true, gems: [gem('poe1_ambush', 20)] });
    const ambush = calculateBuild(build).offence;
    expect(ambush.critChance).toBe(Math.min(100, plain.critChance / 5 * 40));
    expect(ambush.critMultiplier).toBe(plain.critMultiplier + 138);
    build.skills[1]!.gems[0]!.enableGlobal1 = false;
    expect(calculateBuild(build).offence.critChance).toBe(plain.critChance);
  });

  it('does not apply Ambush to projectile attacks', () => {
    const build = fixture('poe1_splittingsteel');
    build.items['synthetic-axe']!.weaponStats!.critChance = 5;
    const plain = calculateBuild(build).offence;
    build.skills.push({ id: 'ambush', label: 'Ambush', enabled: true, gems: [gem('poe1_ambush', 20)] });
    expect(calculateBuild(build).offence.critChance).toBe(plain.critChance);
  });

  it('uses the Static Strike beam frequency independently of weapon speed', () => {
    const build = fixture('poe1_staticstrike');
    build.skills[0]!.gems[0]!.skillPart = 2;
    const slow = calculateBuild(build).offence;
    build.items['synthetic-axe']!.weaponStats!.attacksPerSecond = 4;
    const fast = calculateBuild(build).offence;
    expect(fast.speed).toBeGreaterThan(slow.speed);
    expect(fast.hitDps).toBe(slow.hitDps);
    expect(slow.hitDps / slow.averageHit).toBeCloseTo(1 / 0.32, 3);
  });

  it('scales beam frequency with Static Strike quality', () => {
    const build = fixture('poe1_staticstrike');
    build.skills[0]!.gems[0]!.skillPart = 2;
    const plain = calculateBuild(build).offence;
    build.skills[0]!.gems[0]!.quality = 20;
    const quality = calculateBuild(build).offence;
    expect(quality.averageHit).toBe(plain.averageHit);
    expect(quality.hitDps / plain.hitDps).toBeCloseTo(1.2, 3);
  });

  it('does not apply area damage to Static Strike beams', () => {
    const build = fixture('poe1_staticstrike');
    build.skills[0]!.gems[0]!.skillPart = 2;
    const plain = calculateBuild(build).offence;
    build.config.customMods += '\n100% increased Area Damage';
    expect(calculateBuild(build).offence.averageHit).toBe(plain.averageHit);
  });

  it('applies Multistrike once to shield attacks', () => {
    const build = shieldFixture();
    const plain = calculateBuild(build).offence;
    build.skills[0]!.gems.push(gem('poe1_supportmultistrike'));
    const repeated = calculateBuild(build).offence;
    expect(repeated.speed / plain.speed).toBeCloseTo(1.44, 2);
    // The modifier store rounds the combined MORE bucket to two decimals.
    expect(repeated.averageHit / plain.averageHit).toBeCloseTo(0.98, 3);
  });

  it('counts weapon socket bonuses only on their owning weapon', () => {
    const build = shieldFixture();
    const weapon = build.items['synthetic-axe']!;
    weapon.sockets = 'G-G-G';
    weapon.explicits = ['12% increased Global Attack Speed per Green Socket',
      '25% increased Global Physical Damage with Weapons per Red Socket'];
    const plain = calculateBuild(build).offence;
    const helmet: Item = { id: 'helmet', name: 'Synthetic Helmet', baseName: 'Iron Hat', rarity: 'RARE',
      slotType: 'Helmet', quality: 0, sockets: 'R-R-R-G', implicits: [], explicits: [] };
    build.items[helmet.id] = helmet;
    build.equipped.Helmet = helmet.id;
    const extraSockets = calculateBuild(build).offence;
    expect(extraSockets.speed).toBe(plain.speed);
    expect(extraSockets.averageHit).toBe(plain.averageHit);
  });

  it('redirects added chaos damage to cold when Dexterity is highest', () => {
    const build = fixture('poe1_groundslam', 0, '+100 to Dexterity\nAdds 100 to 100 Chaos Damage');
    const plain = calculateBuild(build).offence;
    build.config.customMods += '\nYou gain Added Cold Damage instead of Added Damage of other types if Dexterity exceeds both other Attributes';
    const redirected = calculateBuild(build).offence;
    expect(plain.damageByType.Chaos.average).toBeGreaterThan(0);
    expect(redirected.damageByType.Chaos.average).toBe(0);
    expect(redirected.damageByType.Cold.average).toBeGreaterThan(0);
    expect(redirected.damageByType.Physical.average).toBe(plain.damageByType.Physical.average);
  });

  it('leaves added damage unchanged when the redirection attribute is not highest', () => {
    const build = fixture('poe1_groundslam', 0, '+100 to Strength\nAdds 100 to 100 Chaos Damage');
    const plain = calculateBuild(build).offence;
    build.config.customMods += '\nYou gain Added Cold Damage instead of Added Damage of other types if Dexterity exceeds both other Attributes';
    expect(calculateBuild(build).offence.damageByType.Chaos.average).toBe(plain.damageByType.Chaos.average);
  });

  it('links socketed supports to an item granted attack in the same slot', () => {
    const build = fixture('poe1_doryanistouch');
    build.equipped = {};
    build.items = {};
    build.skills[0]!.slot = 'Gloves';
    build.skills[0]!.gems[0]!.fromItem = true;
    build.config.customMods += '\nAdds 100 to 100 Lightning Damage';
    const plain = calculateBuild(build).offence;
    build.skills.push({ id: 'socketed', label: 'Socketed Supports', slot: 'Gloves', enabled: true,
      gems: [gem('poe1_sup_wed')] });
    expect(calculateBuild(build).offence.averageHit / plain.averageHit).toBeCloseTo(1.34, 2);
    build.skills[1]!.slot = 'Boots';
    expect(calculateBuild(build).offence.averageHit).toBe(plain.averageHit);
  });

  it('selects the Windburst attack granted by its support at its socket order', () => {
    const build = fixture('poe1_splittingsteel');
    build.skills[0]!.gems.unshift(gem('poe1_supportwindburst'));
    expect(calculateBuild(build).offence.mainSkillName.en).toBe('Windburst');
  });

  it('adds weapon fire damage from maximum life before attack scaling', () => {
    const build = fixture('poe1_splittingsteel');
    build.items['synthetic-axe']!.explicits = ["Attacks with this Weapon have Added Fire Damage equal to 10% of Player's Maximum Life"];
    const initial = calculateBuild(build);
    build.config.customMods += '\n+1000 to maximum Life';
    const extraLife = calculateBuild(build);
    expect(extraLife.offence.damageByType.Fire.average / initial.offence.damageByType.Fire.average)
      .toBeCloseTo(extraLife.defence.life / initial.defence.life, 3);
  });

  it('applies spell damage to retaliation attacks at the semantic conversion percentage', () => {
    const build = fixture('poe1_crushingfist', 0, '100% increased Spell Damage');
    const plain = calculateBuild(build).offence;
    build.config.customMods += '\nIncreases and Reductions to Spell Damage also apply to Attack Damage with Retaliation Skills at 200% of their value';
    expect(calculateBuild(build).offence.averageHit / plain.averageHit).toBeGreaterThan(2);
    build.skills[0]!.gems[0]!.gemId = 'poe1_groundslam';
    const ordinary = calculateBuild(build).offence;
    build.config.customMods = "Your Hits can't be Evaded\n100% increased Spell Damage";
    expect(calculateBuild(build).offence.averageHit).toBe(ordinary.averageHit);
  });

  it('enables conditional Resolute Technique and its physical damage bonus', () => {
    const build = fixture();
    build.items['synthetic-axe']!.weaponStats!.critChance = 50;
    build.config.customMods += '\nYou have Resolute Technique while you do not have Elemental Overload\n100% increased Physical Damage while you have Resolute Technique';
    expect(calculateBuild(build).offence.critChance).toBe(0);
    build.config.rawInputs = { conditionHaveElementalOverload: true };
    expect(calculateBuild(build).offence.critChance).toBeGreaterThan(0);
  });

  it('keeps crushed physical damage reduction at zero against unarmoured enemies', () => {
    const build = fixture();
    const plain = calculateBuild(build).offence;
    build.config.rawInputs = { conditionEnemyCrushed: true };
    expect(calculateBuild(build).offence.averageHit).toBe(plain.averageHit);
    build.config.enemyArmour = 1000;
    const crushed = calculateBuild(build).offence;
    build.config.rawInputs = {};
    expect(crushed.averageHit).toBeGreaterThan(calculateBuild(build).offence.averageHit);
  });

  it('applies Elemental Equilibrium exposure to the other configured elements', () => {
    const build = fixture('poe1_elementalhit');
    build.skills[0]!.gems[0]!.skillPart = 3;
    build.tree.allocatedNodeIds = [39085];
    build.config.enemyColdResist = 50;
    const plain = calculateBuild(build).offence;
    build.config.rawInputs = { enemyConditionHitByLightningDamage: true };
    const exposed = calculateBuild(build).offence;
    expect(exposed.damageByType.Cold.average / plain.damageByType.Cold.average).toBeCloseTo(1.5, 3);
    build.config.rawInputs = { enemyConditionHitByColdDamage: true };
    expect(calculateBuild(build).offence.damageByType.Cold.average).toBe(plain.damageByType.Cold.average);
  });

  it('grants Diamond Shrine only while no flask is active', () => {
    const build = fixture();
    build.items['synthetic-axe']!.weaponStats!.critChance = 5;
    const belt: Item = { id: 'belt', name: 'Synthetic Belt', baseName: 'Leather Belt',
      rarity: 'RARE', slotType: 'Belt', quality: 0, implicits: [],
      explicits: ['You have Diamond Shrine Buff while affected by no Flasks'] };
    build.items[belt.id] = belt;
    build.equipped.Belt = belt.id;
    expect(calculateBuild(build).offence.critChance).toBe(100);
    build.config.rawInputs = { conditionUsingFlask: true };
    expect(calculateBuild(build).offence.critChance).toBeLessThan(100);
  });

  it('applies more cooldown recovery to retaliation attack rate', () => {
    const build = fixture('poe1_crushingfist');
    const plain = calculateBuild(build).offence;
    build.skills[0]!.gems.push(gem('poe1_supportexpertretaliation'));
    const supported = calculateBuild(build).offence;
    expect(supported.speed / plain.speed).toBeCloseTo(1.78, 1);
  });

  it('uses the default melee distance for Shield Charge and honors explicit zero', () => {
    const build = shieldFixture();
    build.skills[0]!.gems[0]!.gemId = 'poe1_shieldcharge';
    const defaultDistance = calculateBuild(build).offence;
    build.config.rawInputs = { meleeDistance: 0 };
    const noTravel = calculateBuild(build).offence;
    expect(defaultDistance.averageHit / noTravel.averageHit).toBeCloseTo(1.25, 2);
  });
});


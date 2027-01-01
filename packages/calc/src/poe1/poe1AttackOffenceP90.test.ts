import fs from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import type { Build, GemInstance, Item } from "@webpob/core";
import { createSamplePoe1Build, hydrateCompactTree, registerGemsData, registerTreeData } from "@webpob/data";
import { parseModLine } from "../modParser.js";
import { ModDB } from "../modDb.js";
import { ModFlag } from "@webpob/core";
import { calculateBuild } from "../engine.js";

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
    const data = new URL('../../../../apps/web/public/data/', import.meta.url);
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
    build.items = {
      gloves: {
        id: 'gloves',
        name: "Doryani's Fist",
        baseName: 'Vaal Gauntlets',
        rarity: 'UNIQUE',
        slotType: 'Gloves',
        quality: 0,
        implicits: [],
        explicits: [],
      },
    };
    build.equipped = { Gloves: 'gloves' };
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
      .toBeCloseTo(Math.ceil(extraLife.defence.life * 0.1) / Math.ceil(initial.defence.life * 0.1), 4);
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
  it('requires close range for attack speed per nearby enemy', () => {
    const db = new ModDB();
    db.addMods(parseModLine('5% increased Attack Speed per Enemy in Close Range', 'Synthetic', { game: 'poe1' }));
    db.setMultiplier('NearbyEnemies', 3);
    expect(db.sum('INC', 'Speed', ModFlag.Attack)).toBe(0);
    db.setCondition('AtCloseRange', true);
    expect(db.sum('INC', 'Speed', ModFlag.Attack)).toBe(15);
  });

  it('grants passive slot supports with the same effect as a linked support', () => {
    const build = fixture('poe1_earthquakealtx', 0, 'Skills from Equipped Body Armour are Supported by Level 20 Fist of War');
    build.skills[0]!.slot = 'Body Armour';
    build.config.rawInputs = { warcryMode: 'MAX' };
    const granted = calculateBuild(build).offence;
    build.config.customMods = "Your Hits can't be Evaded";
    build.skills[0]!.gems.push(gem('poe1_supportfistofwar'));
    expect(calculateBuild(build).offence.averageHit).toBe(granted.averageHit);
  });

  it('does not treat Berserk quality as increased rage effect', () => {
    const build = fixture('poe1_groundslam', 0, 'Gain 1 Rage on Melee Hit');
    build.config.rage = 30;
    build.skills.push({ id: 'berserk', label: 'Berserk', enabled: true, gems: [gem('poe1_berserk')] });
    const plain = calculateBuild(build).offence.averageHit;
    build.skills[1]!.gems[0]!.quality = 20;
    expect(calculateBuild(build).offence.averageHit).toBe(plain);
  });

  it('allows Vengeful Cry to supply configured rage above the ordinary cap', () => {
    const build = fixture();
    build.config.rage = 55;
    build.config.rawInputs = { warcryMode: 'MAX' };
    const plain = calculateBuild(build).offence.averageHit;
    build.skills.push({ id: 'cry', label: 'Vengeful Cry', enabled: true, gems: [gem('poe1_vengefulcry')] });
    expect(calculateBuild(build).offence.averageHit).toBeGreaterThan(plain * 1.3);
  });

  it('uses explicit allies for Rallying Cry in maximum-hit mode', () => {
    const build = fixture();
    build.config.rawInputs = { warcryMode: 'MAX' };
    build.skills.push({ id: 'cry', label: 'Rallying Cry', enabled: true, gems: [gem('poe1_rallyingcry')] });
    const alone = calculateBuild(build).offence.averageHit;
    build.config.rawInputs.multiplierNearbyAlly = 5;
    expect(calculateBuild(build).offence.averageHit / alone).toBeCloseTo(1.25, 2);
  });

  it('uses the Vaal aura when only its first imported effect flag is enabled', () => {
    const build = fixture();
    const haste = gem('poe1_vaalhaste');
    haste.enableGlobal1 = true;
    build.skills.push({ id: 'haste', label: 'Vaal Haste', enabled: true, gems: [haste] });
    const vaal = calculateBuild(build).offence.speed;
    haste.enableGlobal1 = false;
    haste.enableGlobal2 = true;
    expect(vaal).toBeGreaterThan(calculateBuild(build).offence.speed);
  });

  it('activates linked-target aura effect from the configured target count', () => {
    const build = fixture('poe1_groundslam', 0, '39% increased Effect of Non-Curse Auras from your Skills while you have a Linked Target');
    build.skills.push({ id: 'haste', label: 'Haste', enabled: true, gems: [gem('poe1_haste')] });
    const alone = calculateBuild(build).offence.speed;
    build.config.rawInputs = { multiplierLinkedTargets: 1 };
    expect(calculateBuild(build).offence.speed).toBeGreaterThan(alone);
  });

  it('ignores obsolete Master Distiller flask configuration inputs', () => {
    const build = fixture('poe1_groundslam', 0, 'If Bismuth Flask Charges are consumed, Penetrate 25% Elemental Resistances\nAdds 100 to 100 Fire Damage to Attacks');
    const plain = calculateBuild(build).offence.averageHit;
    build.config.rawInputs = { conditionHaveBismuthFlask: true };
    expect(calculateBuild(build).offence.averageHit).toBe(plain);
  });

  it('requires a shield and a recent block for block-triggered Intimidate', () => {
    const build = shieldFixture();
    build.items['synthetic-axe']!.weaponStats!.twoHanded = false;
    build.config.customMods += '\nIntimidate Enemies for 4 seconds on Block while holding a Shield';
    const plain = calculateBuild(build).offence.averageHit;
    build.config.rawInputs = { conditionBlockedRecently: true };
    expect(calculateBuild(build).offence.averageHit / plain).toBeCloseTo(1.1, 2);
  });

  it('parses tincture penetration after its wording is normalized to attacks', () => {
    const db = new ModDB();
    db.addMods(parseModLine('Attack Damage Penetrates 1% Elemental Resistances per Mana Burn, up to a maximum of 240%', 'Synthetic', { game: 'poe1' }));
    db.setMultiplier('ManaBurn', 200);
    expect(db.sum('BASE', 'ElementalPenetration', ModFlag.Attack)).toBe(200);
    db.setMultiplier('ManaBurn', 300);
    expect(db.sum('BASE', 'ElementalPenetration', ModFlag.Attack)).toBe(240);
  });

  it('uses relic aura damage without scaling it by outgoing player aura effect', () => {
    const build = fixture();
    build.level = 100;
    build.skills.push({ id: 'relic', label: 'Elemental Relics', enabled: true, gems: [gem('poe1_summonelementalrelic')] });
    const plain = calculateBuild(build).offence;
    expect(plain.damageByType.Fire.average).toBeGreaterThan(0);
    expect(plain.damageByType.Lightning.average).toBeGreaterThan(0);
    build.config.customMods += '\n100% increased effect of Non-Curse Auras from your Skills';
    expect(calculateBuild(build).offence.damageByType.Fire.average).toBe(plain.damageByType.Fire.average);
    build.skills[1]!.gems[0]!.skillMinion = 'GuardianRelicCold';
    expect(calculateBuild(build).offence.damageByType.Fire.average).toBe(0);
  });

  it('applies triggered offerings to the player through their semantic modifier', () => {
    const build = fixture();
    build.skills.push({ id: 'offering', label: 'Flesh Offering', enabled: true, gems: [gem('poe1_fleshoffering')] });
    const plain = calculateBuild(build).offence.speed;
    const armour: Item = { id: 'armour', name: 'Synthetic Armour', baseName: 'Plate Vest', rarity: 'RARE',
      slotType: 'Body Armour', quality: 0, implicits: [], explicits: ['Offering Skills Triggered this way also affect you'] };
    build.items[armour.id] = armour;
    build.equipped['Body Armour'] = armour.id;
    expect(calculateBuild(build).offence.speed).toBeGreaterThan(plain);
  });

  it('requires Feeding Frenzy to be configured active before granting its attack speed buff', () => {
    const build = fixture();
    build.skills.push({ id: 'minion', label: 'Minion', enabled: true, gems: [gem('poe1_summonstonegolem'), gem('poe1_supportfeedingfrenzy')] });
    const plain = calculateBuild(build).offence.speed;
    build.config.rawInputs = { feedingFrenzyFeedingFrenzyActive: true };
    expect(calculateBuild(build).offence.speed).toBeGreaterThan(plain);
  });

  it('requires the full-life condition for Damage on Full Life support', () => {
    const build = fixture();
    const plain = calculateBuild(build).offence.averageHit;
    build.skills[0]!.gems.push(gem('poe1_supportdamageonfulllife'));
    expect(calculateBuild(build).offence.averageHit).toBe(plain);
    build.config.rawInputs = { conditionFullLife: true };
    expect(calculateBuild(build).offence.averageHit).toBeGreaterThan(plain * 1.3);
  });

  it('conditions nearby-ally accuracy and different-weapon damage independently', () => {
    const db = new ModDB();
    db.addMods(parseModLine('40% increased Global Accuracy Rating while you have at least 1 nearby Ally', 'Synthetic', { game: 'poe1' }));
    db.addMods(parseModLine('60% increased Damage while wielding two different Weapon Types', 'Synthetic', { game: 'poe1' }));
    expect(db.sum('INC', 'Accuracy')).toBe(0);
    expect(db.sum('INC', 'Damage')).toBe(0);
    db.setCondition('HaveNearbyAlly', true);
    db.setCondition('WieldingDifferentWeaponTypes', true);
    expect(db.sum('INC', 'Accuracy')).toBe(40);
    expect(db.sum('INC', 'Damage')).toBe(60);
  });

  it('uses action speed for Acceleration Shrine and suppresses its lesser version', () => {
    const build = fixture();
    const plain = calculateBuild(build).offence.speed;
    build.config.rawInputs = { buffAccelerationShrine: true };
    const shrine = calculateBuild(build).offence.speed;
    expect(shrine / plain).toBeCloseTo(1.5, 2);
    build.config.rawInputs.buffLesserAccelerationShrine = true;
    expect(calculateBuild(build).offence.speed).toBe(shrine);
  });

  it('applies Temporal Chains on self after Acceleration Shrine', () => {
    const build = fixture('poe1_groundslam', 0, '60% increased Effect of Curses on you');
    build.config.rawInputs = { buffAccelerationShrine: true };
    const shrine = calculateBuild(build).offence.speed;
    build.config.rawInputs.playerCursedWithTemporalChains = 21;
    expect(calculateBuild(build).offence.speed / shrine).toBeCloseTo(1.26 / 1.5, 2);
  });

  it('uses configured charge overrides with Resonating Shrine', () => {
    const build = fixture();
    build.config.useFrenzyCharges = true;
    build.config.rawInputs = { buffResonatingShrine: true, overrideFrenzyCharges: 4 };
    const four = calculateBuild(build).offence;
    build.config.rawInputs.overrideFrenzyCharges = 2;
    expect(calculateBuild(build).offence.speed).toBeLessThan(four.speed);
  });

  it('extends impale duration with the additional-hit mastery', () => {
    const build = fixture('poe1_groundslam', 0, '100% chance to Impale Enemies on Hit with Attacks');
    const plain = calculateBuild(build).offence.impaleDps!;
    build.config.customMods += '\n10% chance on Hitting an Enemy for all Impales on that Enemy to last for an additional Hit';
    expect(calculateBuild(build).offence.impaleDps! / plain).toBeCloseTo(1.1, 2);
  });

  it('converts damage granted by Avatar of Fire and inherits maximum physical damage modifiers', () => {
    const build = fixture('poe1_groundslam', 0, 'Avatar of Fire');
    build.items['synthetic-axe']!.weaponStats!.physicalMin = 1000;
    build.items['synthetic-axe']!.weaponStats!.physicalMax = 1000;
    const plain = calculateBuild(build).offence;
    expect(plain.damageByType.Physical.average).toBe(0);
    expect(plain.damageByType.Fire.average).toBeGreaterThan(0);
    build.config.customMods += '\n10% more Maximum Physical Attack Damage';
    const converted = calculateBuild(build).offence;
    expect(converted.damageByType.Fire.min).toBe(plain.damageByType.Fire.min);
    expect(converted.damageByType.Fire.max / plain.damageByType.Fire.max).toBeCloseTo(1.1, 2);
  });

  it('channels Blade Flurry for Mirage Warriors and includes Autoexertion cooldown recovery', () => {
    const build = fixture('poe1_bladeflurry');
    build.items['synthetic-axe']!.weaponStats!.weaponType = 'Sword';
    build.items['synthetic-axe']!.weaponStats!.twoHanded = false;
    build.skills[0]!.gems[0]!.skillPart = 2;
    build.skills[0]!.gems[0]!.stageCount = 6;
    build.skills[0]!.gems.push(gem('poe1_generalscry', 20));
    const plain = calculateBuild(build).offence.totalDps;
    build.skills[0]!.gems.push(gem('poe1_autoexertion', 20));
    expect(calculateBuild(build).offence.totalDps).toBeGreaterThan(plain * 1.2);
  });

  it('uses the nominal level-three Greater Multistrike speed instead of interpolating to level four', () => {
    const build = fixture();
    const plain = calculateBuild(build).offence.speed;
    const support = gem('poe1_supportgreatermultistrike');
    support.level = 3;
    build.skills[0]!.gems.push(support);
    expect(calculateBuild(build).offence.speed / plain).toBeCloseTo(1.5, 2);
  });

  it('applies main-hand damage bonuses to General Cry attacks', () => {
    const build = fixture();
    build.items['synthetic-axe']!.weaponStats!.twoHanded = false;
    const off: Item = { ...build.items['synthetic-axe']!, id: 'offhand', slotType: 'Weapon 2',
      weaponStats: { ...build.items['synthetic-axe']!.weaponStats!, weaponType: 'Sword' } };
    build.items[off.id] = off;
    build.equipped['Weapon 2'] = off.id;
    build.skills[0]!.gems.push(gem('poe1_generalscry'));
    const plain = calculateBuild(build).offence.averageHit;
    build.config.customMods += '\n60% increased Attack Damage with Main Hand while Dual Wielding';
    expect(calculateBuild(build).offence.averageHit).toBeGreaterThan(plain * 1.3);
  });

  it('copies nearby enemy resistance auras to a guardian using the only equipment set', () => {
    const build = fixture('poe1_elementalhit');
    build.skills[0]!.gems[0]!.skillPart = 3;
    const helm: Item = { id: 'helm', name: 'Synthetic Helm', baseName: 'Iron Hat', rarity: 'RARE',
      slotType: 'Helmet', quality: 0, implicits: [], explicits: ['Nearby Enemies have -12% to Cold Resistance'] };
    build.items[helm.id] = helm;
    build.equipped.Helmet = helm.id;
    const plain = calculateBuild(build).offence.damageByType.Cold.average;
    build.skills.push({ id: 'guardian', label: 'Animate Guardian', enabled: true, gems: [gem('poe1_animateguardian')] });
    expect(calculateBuild(build).offence.damageByType.Cold.average).toBeGreaterThan(plain);
    build.skills[1]!.enabled = false;
    expect(calculateBuild(build).offence.damageByType.Cold.average).toBe(plain);
  });

  it('does not stack item and configured Covered in Ash damage taken', () => {
    const build = fixture('poe1_groundslam', 0, 'Avatar of Fire');
    const amulet: Item = { id: 'amulet', name: 'Synthetic Amulet', baseName: 'Amber Amulet', rarity: 'RARE',
      slotType: 'Amulet', quality: 0, implicits: [], explicits: ['Cover Enemies in Ash when they Hit you'] };
    build.items[amulet.id] = amulet;
    build.equipped.Amulet = amulet.id;
    build.config.rawInputs = { conditionEnemyCoveredInAsh: true };
    const itemAndConfig = calculateBuild(build).offence.averageHit;
    amulet.explicits = [];
    expect(calculateBuild(build).offence.averageHit).toBe(itemAndConfig);
  });

  it('applies overcapped resistance penetration once when both item paths recognize it', () => {
    const build = fixture('poe1_groundslam', 0, 'Avatar of Fire\n+125% to Fire Resistance');
    build.config.enemyFireResist = 0;
    const plain = calculateBuild(build).offence.averageHit;
    const ring: Item = { id: 'ring', name: "Enmity's Embrace", baseName: 'Ruby Ring', rarity: 'UNIQUE',
      slotType: 'Ring 1', quality: 0, implicits: [], explicits: ['Damage Penetrates Fire Resistance equal to your Overcapped Fire Resistance, up to a maximum of 200%'] };
    build.items[ring.id] = ring;
    build.equipped['Ring 1'] = ring.id;
    const out = calculateBuild(build);
    expect(out.offence.averageHit / plain).toBeCloseTo(1 + out.defence.fireResistOvercap / 100, 2);
  });

  it('scales Onslaught granted while Fortified by increased Onslaught effect', () => {
    const build = fixture();
    const belt: Item = { id: 'belt', name: 'Perseverance', baseName: 'Vanguard Belt', rarity: 'UNIQUE',
      slotType: 'Belt', quality: 0, implicits: [], explicits: ['You have Onslaught while Fortified'] };
    build.items[belt.id] = belt;
    build.equipped.Belt = belt.id;
    build.config.fortified = true;
    const plain = calculateBuild(build).offence.speed;
    build.config.customMods += '\n100% increased Onslaught Effect';
    expect(calculateBuild(build).offence.speed).toBeGreaterThan(plain);
  });

});


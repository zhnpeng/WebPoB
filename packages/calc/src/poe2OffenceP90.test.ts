import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type Build, type GemInstance, type Item } from '@webpob/core';
import { createSamplePoe2Build, getGemById, registerGemsData, type CompactGemsPayload } from '@webpob/data';
import { calculateBuild } from './engine.js';
import { ModDB } from './modDb.js';
import { resolveGemBonuses } from './gemBonus.js';
import { parseModLine } from './modParser.js';
import {
  evaluatePersistentBuffAndStanceSkills,
  getPoe2SecondaryGrantedEffect,
  getPoe2SkillWeaponTypes,
  resolveActiveSkillPartAndStats,
} from './multiPartAndMetaRuntime.js';

beforeAll(() => {
  const payload = JSON.parse(fs.readFileSync(
    new URL('../../../apps/web/public/data/poe2-gems.json', import.meta.url), 'utf8',
  )) as CompactGemsPayload;
  payload.gems.push(
    { id: 'test_p90_periodic', en: 'Synthetic Periodic Spell', cat: 'active', color: 'blue',
      tags: ['spell', 'fire'], ct: 0.1, bd: { Fire: [100, 100] }, sdata: { maxHitRatePerEnemy: 0.5 } },
    { id: 'test_p90_dot', en: 'Synthetic Burning Debuff', cat: 'active', color: 'blue',
      tags: ['spell', 'fire', 'duration'], ct: 0, sdata: { FireDot: 100_000_000, noDirectHit: 1 } },
    { id: 'test_p90_small_dot', en: 'Synthetic Small Burning Debuff', cat: 'active', color: 'blue',
      tags: ['spell', 'fire', 'duration'], ct: 0, sdata: { FireDot: 100, noDirectHit: 1 } },
    { id: 'test_p90_chaos', en: 'Synthetic Chaos Spell', cat: 'active', color: 'blue',
      tags: ['spell', 'chaos'], ct: 1, bd: { Chaos: [100, 100] } },
    { id: 'test_p90_palm', en: 'Synthetic Quarterstaff Attack', cat: 'active', color: 'green',
      tags: ['attack', 'melee'], altIds: ['MeleeQuarterstaffPlayer'], am: 100, asm: 1 },
    { id: 'test_p90_slam', en: 'Synthetic Slam', cat: 'active', color: 'red',
      tags: ['attack', 'melee', 'slam'], stypes: ['Attack', 'Melee', 'Slam'], am: 100, asm: 1 },
  );
  registerGemsData('poe2', payload);
});

const gem = (id: string, extra: Partial<GemInstance> = {}): GemInstance => ({
  instanceId: id, gemId: id, level: 20, quality: 0, enabled: true, ...extra,
});

function buildFor(id: string): Build {
  const sample = createSamplePoe2Build();
  return {
    ...sample, ascendancyId: '', items: {}, equipped: {},
    tree: { ...sample.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] },
    skills: [{ id: 'main', label: 'Synthetic', enabled: true, gems: [gem(id)] }],
    mainSkillGroupId: 'main',
    config: { ...sample.config, customMods: '', enemyIsBoss: 'None', enemyShocked: false },
  };
}

function weapon(type: 'Crossbow' | 'Quarterstaff' | 'Mace'): Item {
  return {
    id: 'weapon', name: 'Synthetic weapon', baseName: 'Synthetic weapon', rarity: 'RARE',
    slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
    weaponStats: { weaponType: type, twoHanded: true, physicalMin: 100, physicalMax: 100,
      attacksPerSecond: 1, critChance: 5 },
  };
}

describe('PoE 2 player offence parity mechanisms', () => {
  it('requires a crossbow for crossbow attacks in the active set', () => {
    const build = buildFor('poe2_oilgrenade');
    expect(calculateBuild(build).offence.totalDps).toBe(0);
    build.items.weapon = weapon('Crossbow');
    build.equipped['Weapon 1'] = 'weapon';
    expect(calculateBuild(build).offence.totalDps).toBeGreaterThan(0);
    build.activeWeaponSet = 2;
    build.equipped['Weapon 1 Swap'] = undefined;
    build.equipped['Weapon 1'] = undefined;
    expect(calculateBuild(build).offence.totalDps).toBe(0);
  });

  it('preserves upstream quarterstaff restrictions independently of gem tag unions', () => {
    expect(getPoe2SkillWeaponTypes(getGemById('poe2', 'poe2_shatteringpalm')!)).toEqual(['Staff']);
  });

  it.each(['poe2_winddancer', 'poe2_pinnacleofpower'])('%s has zero direct DPS in its buff part', (id) => {
    const build = buildFor(id);
    build.config.customMods = 'Adds 1000 to 1000 Physical Damage to Attacks\nAdds 1000 to 1000 Fire Damage to Spells';
    expect(calculateBuild(build).offence.totalDps).toBe(0);
  });

  it('item-granted skills retain their fixed level despite global gem levels', () => {
    const build = buildFor('poe2_spark');
    build.skills[0]!.gems[0]!.fromItem = true;
    build.config.customMods = '+5 to Level of all Spell Skills';
    expect(calculateBuild(build).offence.mainSkillLevel).toBe(20);
    build.skills[0]!.gems[0]!.fromItem = false;
    expect(calculateBuild(build).offence.mainSkillLevel).toBe(25);
  });

  it('excludes quiver gem levels while preserving other gem level sources', () => {
    const db = new ModDB();
    for (const [source, value] of [['Item (Weapon 2): Synthetic quiver', 4], ['Tree', 2]] as const) {
      db.addMod({ name: 'GemLevel:all', type: 'BASE', value, flags: 0, keywordFlags: 0, source });
    }
    const def = getGemById('poe2', 'poe2_spark')!;
    expect(resolveGemBonuses(def, db, []).levelBonus).toBe(6);
    expect(resolveGemBonuses(def, db, [], { excludedLevelSource: 'Item (Weapon 2):' }).levelBonus).toBe(2);
  });

  it('resolves secondary effects with independent damage and skill flags', () => {
    const lookup = (id: string) => getGemById('poe2', id);
    const explosion = getPoe2SecondaryGrantedEffect(lookup('poe2_shatteringpalm')!, lookup)!;
    expect(explosion.name.en).toBe('Freezing Explosion');
    expect(explosion.modFlags & ModFlag.Melee).toBe(0);
    expect(explosion.levelScaling?.[20]?.attackDamageMultiplierPct).toBe(374);
    expect(explosion.skillData?.showAverage).toBeTruthy();
    const eruption = getPoe2SecondaryGrantedEffect(lookup('poe2_volcaniceruptionsupport')!, lookup)!;
    expect(eruption.skillData?.cooldown).toBe(0.4);
    expect(eruption.levelScaling?.[1]?.attackDamageMultiplierPct).toBe(20);
  });

  it('resolves Decompose poison-cloud corpse damage without inheriting the explosion hit', () => {
    const build = buildFor('poe2_corpsecloud');
    const instance = build.skills[0]!.gems[0]!;
    const part = resolveActiveSkillPartAndStats(getGemById('poe2', instance.gemId)!, instance,
      build.skills[0]!, 20, { corpseLife: 10000 });
    expect(part.partIndex).toBe(1);
    expect(part.baseDamage).toEqual({ Chaos: [1000, 1000] });
    expect(part.skillData.noDirectHit).toBe(true);
    expect(part.skillData.CritChance).toBe(0);
  });

  it('Pinnacle of Power scales elemental damage by removable charges and consumed-charge effect', () => {
    const db = new ModDB();
    db.setMultiplier('RemovablePowerCharge', 3);
    db.addMod({ name: 'ConsumedPowerChargeEffect', type: 'INC', value: 50, flags: 0, keywordFlags: 0, source: 'Synthetic' });
    const group = { id: 'buff', label: 'Buff', enabled: true, gems: [gem('poe2_pinnacleofpower', { quality: 20 })] };
    evaluatePersistentBuffAndStanceSkills([group], 1, 'poe2', db, new ModDB(), (id) => getGemById('poe2', id));
    expect(db.more('ElementalDamage')).toBe(1.77); // ModDB rounds each MORE modifier to an integer percent.
    expect(db.flag('ColdCanIgnite')).toBe(true);
    expect(db.flag('LightningCanFreeze')).toBe(true);
  });

  it('caps per-enemy hit frequency without changing displayed cast speed', () => {
    const out = calculateBuild(buildFor('test_p90_periodic')).offence;
    expect(out.speed).toBe(10);
    expect(out.hitDps / out.averageHit).toBeCloseTo(2);
  });

  it('caps PoE 2 damage over time at the upstream signed-int-per-minute limit', () => {
    const build = buildFor('test_p90_dot');
    build.config.enemyFireResist = 0;
    expect(calculateBuild(build).offence.totalDps).toBe(35_791_394);
  });

  it('Hollow Palm uses item evasion and energy shield in complete 75/10 point steps', () => {
    const build = buildFor('test_p90_palm');
    build.config.enemyEvasion = 0;
    build.config.enemyArmour = 0;
    const body: Item = { id: 'body', name: 'Synthetic Armour', baseName: 'Synthetic Armour',
      rarity: 'RARE', slotType: 'Body Armour', quality: 0, implicits: [], explicits: [],
      armourStats: { evasion: 150, energyShield: 20 } };
    build.items = { body };
    build.equipped = { 'Body Armour': 'body' };
    build.config.customMods = 'Can Attack as though using a Quarterstaff while both of your hand slots are empty\n' +
      '1% more Attack Speed per 75 Item Evasion Rating on Equipped Armour Items\n' +
      '+0.1% to Critical Hit Chance per 10 Item Energy Shield on Equipped Armour Items';
    const out = calculateBuild(build).offence;
    expect(out.speed).toBe(1.68);
    expect(out.critChance).toBeCloseTo(5.2);
    expect(out.averageHit).toBeGreaterThan(180);
  });

  it('Arc consumes a configured Lightning Infusion for its upstream 200% more damage', () => {
    const build = buildFor('poe2_arc');
    const before = calculateBuild(build).offence.hitDps;
    build.config.rawInputs = { ...build.config.rawInputs, arcLightningInfused: true };
    expect(calculateBuild(build).offence.hitDps / before).toBeCloseTo(3);
  });

  it('Critical Hits ignore elemental resistance only on the critical damage portion', () => {
    const build = buildFor('poe2_spark');
    build.config.enemyLightningResist = 50;
    build.config.customMods = '+20% to Critical Hit Chance';
    const before = calculateBuild(build).offence;
    build.config.customMods += '\nCritical Hits ignore Enemy Monster Elemental Resistances';
    const after = calculateBuild(build).offence;
    const critFraction = before.critChance / 100;
    const criticalDamage = before.critMultiplier / 100;
    const expectedRatio = (1 - critFraction + 2 * critFraction * criticalDamage) /
      (1 - critFraction + critFraction * criticalDamage);
    expect(after.averageHit / before.averageHit).toBeCloseTo(expectedRatio, 3);
    expect(after.critChance).toBe(before.critChance);
  });

  it('Flammability magnitude scales Ignite application chance independently of Ignite magnitude', () => {
    const mods = parseModLine('100% increased Flammability Magnitude', 'Synthetic', { game: 'poe2' });
    expect(mods).toMatchObject([{ name: 'IgniteChance', type: 'INC', value: 100 }]);
    const build = buildFor('poe2_flameblast');
    build.skills[0]!.gems[0]!.stageCount = 10;
    const before = calculateBuild(build).offence;
    build.config.customMods = '100% increased Flammability Magnitude';
    const after = calculateBuild(build).offence;
    expect(after.averageHit).toBe(before.averageHit);
    expect(after.igniteDps).toBeGreaterThan(before.igniteDps);
  });

  it('Innervate buffs other groups after a shocked enemy is killed and does not stack', () => {
    const build = buildFor('poe2_spark');
    const before = calculateBuild(build).offence.averageHit;
    const group = { id: 'buff', label: 'Buff', enabled: true,
      gems: [gem('poe2_lightningarrow'), gem('poe2_innervatesupport', { level: 1 })] };
    build.skills.push(group);
    expect(calculateBuild(build).offence.averageHit).toBe(before);
    build.config.rawInputs = { conditionKilledShockedLast3Seconds: true };
    const after = calculateBuild(build).offence.averageHit;
    expect(after / before).toBeCloseTo(1.25, 2);
    build.skills.push({ ...group, id: 'buff2' });
    expect(calculateBuild(build).offence.averageHit).toBe(after);
    build.skills.splice(1, 2, { ...group, gems: [gem('poe2_herald_of_thunder'), gem('poe2_innervatesupport', { level: 1 })] });
    expect(calculateBuild(build).offence.averageHit).toBe(before);
  });

  it('Oil Grenade exposure reduces resistance for both hit and damage over time skills', () => {
    for (const id of ['poe2_spark', 'test_p90_small_dot']) {
      const build = buildFor(id);
      build.config.enemyFireResist = 50;
      build.config.enemyLightningResist = 50;
      const before = calculateBuild(build).offence.totalDps;
      build.skills.push({ id: 'oil', label: 'Exposure', enabled: true, gems: [gem('poe2_oilgrenade')] });
      const after = calculateBuild(build).offence.totalDps;
      expect(after / before).toBeCloseTo(1.4, 2);
    }
  });

  it('Scavenged Plating grants Thorns instead of adding damage to regular skills', () => {
    const build = buildFor('poe2_spark');
    const before = calculateBuild(build).offence.damageByType;
    build.skills.push({ id: 'plating', label: 'Thorns', enabled: true, gems: [gem('poe2_scavengedplating')] });
    build.config.rawInputs = { scavengedPlatingStacks: 10 };
    expect(calculateBuild(build).offence.damageByType).toEqual(before);
  });

  it('Armour Broken defaults to fully broken unless a partial break amount is configured', () => {
    const build = buildFor('test_p90_slam');
    build.items.weapon = weapon('Mace');
    build.equipped['Weapon 1'] = 'weapon';
    build.config.enemyArmour = 0;
    build.config.enemyEvasion = 0;
    build.config.rawInputs = { conditionEnemyArmourBroken: true };
    const before = calculateBuild(build).offence.averageHit;
    build.skills[0]!.gems.push(gem('poe2_exploitweaknesssupport', { level: 1 }));
    expect(calculateBuild(build).offence.averageHit / before).toBeCloseTo(1.4, 2);
    build.config.rawInputs.multiplierArmourBreak = 100;
    expect(calculateBuild(build).offence.averageHit).toBeCloseTo(before, 1);
  });

  it('enemy Frozen activates non-negative elemental resistance ignoring hits', () => {
    const build = buildFor('poe2_spark');
    build.config.enemyLightningResist = 50;
    build.config.customMods = 'Hits ignore non-negative Elemental Resistances of Frozen Enemies';
    const before = calculateBuild(build).offence.averageHit;
    build.config.rawInputs = { conditionEnemyFrozen: true };
    expect(calculateBuild(build).offence.averageHit / before).toBeCloseTo(2, 2);
  });

  it('Minion Pact can sacrifice a present minion when the base presence counter is zero', () => {
    const build = buildFor('test_p90_slam');
    build.items.weapon = weapon('Mace');
    build.equipped['Weapon 1'] = 'weapon';
    build.config.enemyArmour = 0;
    build.config.enemyEvasion = 0;
    build.skills[0]!.gems.push(gem('poe2_minionpactsupporttwo', { level: 1 }));
    const before = calculateBuild(build).offence.averageHit;
    build.skills.push({ id: 'minion', label: 'Sacrifice', enabled: true, gems: [gem('poe2_skeletalwarrior')] });
    expect(calculateBuild(build).offence.averageHit / before).toBeCloseTo(1.35, 2);
  });

  it('Blood Barbs aggravates bleeding only while its target is cursed', () => {
    const db = new ModDB();
    db.addMods(parseModLine('Bleeding you inflict on Cursed targets is Aggravated', 'Synthetic', { game: 'poe2' }));
    expect(db.flag('AggravatedBleed')).toBe(false);
    db.setCondition('EnemyCursed', true);
    expect(db.flag('AggravatedBleed')).toBe(true);
  });

  it('PoE 2 Intimidated increases spell damage as well as attack damage', () => {
    const build = buildFor('poe2_spark');
    const before = calculateBuild(build).offence.averageHit;
    build.config.rawInputs = { conditionEnemyIntimidated: true };
    expect(calculateBuild(build).offence.averageHit / before).toBeCloseTo(1.1, 2);
  });

  it('reserved enemy life multiplies Combined DPS only while the enemy is cursed', () => {
    const build = buildFor('poe2_spark');
    build.skills.push({ id: 'curse', label: 'Curse', enabled: true, gems: [gem('poe2_enfeeble')] });
    const before = calculateBuild(build).offence.totalDps;
    build.config.customMods = 'Targets Cursed by you have at least 15% of Life Reserved';
    expect(calculateBuild(build).offence.totalDps / before).toBeCloseTo(100 / 85, 2);
    build.skills[1]!.enabled = false;
    const after = calculateBuild(build).offence.totalDps;
    build.config.customMods = '';
    expect(calculateBuild(build).offence.totalDps).toBe(after);
  });

  it('Perfect Strike applies its alternate attack-speed quality stat', () => {
    const build = buildFor('poe2_perfectstrike');
    build.items.weapon = weapon('Mace');
    build.equipped['Weapon 1'] = 'weapon';
    const before = calculateBuild(build).offence.speed;
    build.skills[0]!.gems[0]!.quality = 10;
    expect(calculateBuild(build).offence.speed / before).toBeCloseTo(1.2, 2);
  });

  it('zero-magnitude curses retain slots while an unimplemented curse does not add a slot', () => {
    const build = buildFor('poe2_spark');
    build.config.customMods = 'Magnitudes of Curses you inflict are zero\n' +
      'Curses you inflict ignore Curse limit\n' +
      'Spell Hits Gain 20% of Damage as Extra Physical Damage per Curse on target';
    build.skills.push({ id: 'curse', label: 'Curse', enabled: true, gems: [gem('poe2_enfeeble')] });
    const before = calculateBuild(build).offence.damageByType.Physical.average;
    expect(before).toBeGreaterThan(0);
    build.skills[1]!.gems.push(gem('poe2_repulsion'));
    expect(calculateBuild(build).offence.damageByType.Physical.average).toBe(before);
    build.skills[1]!.gems.push(gem('poe2_temporalchains'));
    expect(calculateBuild(build).offence.damageByType.Physical.average / before).toBeCloseTo(2, 1);
  });

  it('zero curse magnitude removes Despair resistance reduction while retaining the curse', () => {
    const build = buildFor('test_p90_chaos');
    const before = calculateBuild(build).offence.averageHit;
    build.skills.push({ id: 'curse', label: 'Curse', enabled: true, gems: [gem('poe2_despair')] });
    expect(calculateBuild(build).offence.averageHit).toBeGreaterThan(before);
    build.config.customMods = 'Magnitudes of Curses you inflict are zero';
    expect(calculateBuild(build).offence.averageHit).toBe(before);
  });

  it('Load Shockburst Rounds selects the unsupported Default Attack fallback', () => {
    const build = buildFor('poe2_shockburstrounds');
    build.skills[0]!.mainActiveSkillIndex = 2;
    build.items.weapon = weapon('Crossbow');
    build.equipped['Weapon 1'] = 'weapon';
    const before = calculateBuild(build).offence;
    expect(before.mainSkillName.en).toBe('Default Attack');
    expect(before.speed).toBe(1.65);
    expect(before.critChance).toBe(0);
  });

  it('maximum-hit mode applies the base Ancestral Boost even without a support effect bonus', () => {
    const build = buildFor('test_p90_slam');
    build.config.enemyArmour = 0;
    build.config.enemyEvasion = 0;
    build.items.weapon = weapon('Mace');
    build.equipped['Weapon 1'] = 'weapon';
    const before = calculateBuild(build).offence.averageHit;
    build.config.rawInputs = { warcryMode: 'MAX' };
    build.config.customMods = 'Every second Slam Skill you use yourself is Ancestrally Boosted';
    expect(calculateBuild(build).offence.averageHit / before).toBeCloseTo(1.3);
  });

  it('maximum-hit mode also gives Fist of War full Ancestral Boost uptime', () => {
    const build = buildFor('test_p90_slam');
    build.items.weapon = weapon('Mace');
    build.equipped['Weapon 1'] = 'weapon';
    build.config.enemyArmour = 0;
    build.config.enemyEvasion = 0;
    const before = calculateBuild(build).offence.averageHit;
    build.skills[0]!.gems.push(gem('poe2_fistofwarsupporttwo', { level: 1 }));
    build.config.rawInputs = { warcryMode: 'MAX' };
    expect(calculateBuild(build).offence.averageHit / before).toBeCloseTo(1.3, 2);
  });

  it('Raise Shield uses shield armour and its fixed attack time instead of main-hand damage', () => {
    const build = buildFor('poe2_shieldblock');
    build.skills[0]!.gems[0] = gem('poe2_shieldblock', { level: 1, fromItem: true });
    build.config.enemyArmour = 0;
    build.items.shield = { id: 'shield', name: 'Synthetic Shield', baseName: 'Synthetic Shield',
      rarity: 'RARE', slotType: 'Weapon 2', quality: 0, implicits: [], explicits: [], armourStats: { armour: 100 } };
    build.equipped['Weapon 2'] = 'shield';
    const before = calculateBuild(build).offence;
    expect(before.speed).toBe(1.82);
    expect(before.damageByType.Physical.average).toBeGreaterThan(40);
    build.items.weapon = weapon('Mace');
    build.items.weapon.weaponStats!.twoHanded = false;
    build.items.weapon.weaponStats!.physicalMin = 100_000;
    build.items.weapon.weaponStats!.physicalMax = 100_000;
    build.equipped['Weapon 1'] = 'weapon';
    expect(calculateBuild(build).offence.damageByType.Physical).toEqual(before.damageByType.Physical);
  });
});

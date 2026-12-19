import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type Build, type EquipmentSlotId, type Item } from '@webpob/core';
import {
  createEmptyBuild, getPoe2CharmEmpowerment, instantiateUniqueItem, POE2_CHARM_EMPOWERMENTS,
  registerBaseItems, registerGemsData, type CompactBaseItemsPayload, type CompactGemsPayload,
  type CompactUniquesPayload,
} from '@webpob/data';
import { computePoe2SelfStunChance, runCalcDefence } from '../calcDefence.js';
import { runCalcSetup } from '../calcSetup.js';
import { buildPoe2ConversionMatrix } from '../damageConversion.js';
import { calculateBuild } from '../engine.js';
import { ModDB } from '../modDb.js';
import { parseModLine, parseModLineWithProvenance } from '../modParser.js';
import { splitModDBIntoActorBuses } from '../actorBusRuntime.js';

const readData = <T,>(file: string): T =>
  JSON.parse(readFileSync(new URL('../../../../apps/web/public/data/' + file, import.meta.url), 'utf8'));
const catalog = readData<CompactUniquesPayload>('poe2-uniques.json');
const unique = (name: string) => instantiateUniqueItem('poe2', catalog.uniques.find(item => item.en === name)!);
const parse = (line: string) => parseModLine(line, 'Test', { game: 'poe2' });
const wildwood = 'Grants Wildwood Empowerment bonuses based on your Charms';

beforeAll(() => {
  registerBaseItems(readData<CompactBaseItemsPayload>('poe2-bases.json'));
  registerGemsData('poe2', readData<CompactGemsPayload>('poe2-gems.json'));
});

function buildFor(customMods = '', rawInputs: Build['config']['rawInputs'] = {}): Build {
  const b = createEmptyBuild('poe2');
  return {
    ...b, classId: 'Warrior', level: 90, items: {}, equipped: {}, activeFlaskSlots: {}, skills: [],
    tree: { ...b.tree, treeVersion: '1_0', allocatedNodeIds: [], weaponSet1NodeIds: [],
      weaponSet2NodeIds: [], weaponSet3NodeIds: [], socketedJewels: {} },
    config: {
      ...b.config, enemyIsBoss: 'None', enemyChilled: false, enemyShocked: false,
      useEnduranceCharges: false, usePowerCharges: false, useFrenzyCharges: false,
      enduranceCharges: 0, powerCharges: 0, frenzyCharges: 0, rage: 0, customMods,
      rawInputs: { enemyPhysicalDamage: 0, enemyFireDamage: 0, enemyColdDamage: 0,
        enemyLightningDamage: 0, enemyChaosDamage: 0, enemyCritChance: 0, ...rawInputs },
    },
  };
}

function equip(build: Build, slot: string, item: Partial<Item>): void {
  const equipped: Item = {
    slotType: 'Any', quality: 0, rarity: 'NORMAL', implicits: [], explicits: [],
    id: slot, name: slot, baseName: slot, ...item,
  };
  build.items[equipped.id] = equipped;
  build.equipped[slot as EquipmentSlotId] = equipped.id;
}

function calculate(build: Build) {
  const setup = runCalcSetup(build);
  const { defence } = runCalcDefence(build, setup);
  return { ...setup, defence };
}

function bowAttack(customMods = ''): Build {
  const b = buildFor(customMods);
  b.config.enemyFireResist = b.config.enemyChaosResist = 0;
  b.mainSkillGroupId = 'main';
  b.skills = [{ id: 'main', label: 'main', enabled: true, includeInFullDps: true,
    gems: [{ instanceId: 'arrow', gemId: 'poe2_lightningarrow', level: 15, quality: 0, enabled: true }] }];
  return b;
}

describe('PoE 2 Wildwood Empowerments and 1.0 equipment (#2876)', () => {
  it('ships the eight localized uniques and keeps the legacy Pragmatism base', () => {
    expect(catalog.count).toBe(catalog.uniques.length);
    for (const name of ['Pragmatism', 'Abyssus', 'Agnar', 'Benevolence', 'Windripper',
      "Oro's Sacrifice", 'Duskblight', "Daresso's Defiance"]) {
      const item = unique(name);
      for (const label of [item.nameZh, item.nameZhTw, item.baseNameZh, item.baseNameZhTw]) {
        expect(label, name).toMatch(/[\u3400-\u9fff]/);
      }
      expect(JSON.stringify(item)).not.toMatch(/\[[^\]]+\|[^\]]+\]/);
    }
    expect(unique("Oro's Sacrifice").implicits).toContain('Grants Skill: Level 13 Infernal Step');
    expect(unique('Pragmatism').baseName).toBe('Maji Platemail');
    expect(catalog.uniques.find(u => u.en === 'Pragmatism' && u.b === 'Explorer Armour')?.e)
      .toContain('Charms use no Charges');
  });

  it('uses a unique or relic title and a base for other rarities', () => {
    expect(Object.keys(POE2_CHARM_EMPOWERMENTS)).toHaveLength(25);
    for (const [key, lines] of Object.entries(POE2_CHARM_EMPOWERMENTS)) {
      expect(key).toBe(key.toLowerCase());
      expect(lines.length).toBeGreaterThan(0);
      expect(getPoe2CharmEmpowerment({ rarity: 'RELIC', name: key.toUpperCase() })).toEqual(lines);
      for (const line of lines) expect(parse(line), line).not.toHaveLength(0);
    }
    expect(getPoe2CharmEmpowerment({ rarity: 'MAGIC', name: 'Stout Ruby Charm', baseName: 'Ruby Charm' }))
      .toEqual(['+20% to Fire Resistance', '5% less Fire Damage taken']);
    expect(getPoe2CharmEmpowerment({ rarity: 'UNIQUE', baseName: 'Stone Charm' }))
      .toEqual(['+1000 to Stun Threshold']);
    expect(getPoe2CharmEmpowerment({ rarity: 'UNIQUE', name: 'Unknown', baseName: 'Stone Charm' })).toBeUndefined();
    expect(getPoe2CharmEmpowerment({ baseName: 'constructor' })).toBeUndefined();
  });

  it('records timed and conditional effects without granting permanent charges or ground', () => {
    const b = buildFor(wildwood);
    const names = ["Beira's Anguish", 'Breath of the Mountains', "Valako's Roar", 'Rite of Passage', 'Forsaken Bangle'];
    names.forEach((name, index) => equip(b, 'Charm ' + (index + 1), { rarity: 'UNIQUE', name, baseName: 'Stone Charm' }));
    equip(b, 'Charm 6', { baseName: 'Golden Charm' });
    const { db, defence } = calculate(b);
    expect(defence.charmEmpowerments).toHaveLength(6);
    expect(db.sum('BASE', 'PowerChargeGeneration')).toBe(0.1);
    expect(db.sum('BASE', 'FrenzyChargeGeneration')).toBe(0.1);
    expect(db.sum('BASE', 'RandomAzmeriSpiritInterval')).toBe(20);
    expect(db.sum('BASE', 'ChaosDamagePreventedLifeRecoup')).toBe(10);
    expect(db.sum('BASE', 'ChaosDamagePreventedManaRecoup')).toBe(10);
    expect(db.getEvalContext().multipliers.PowerCharge).toBe(0);
    expect(db.sum('BASE', 'IgnitedGroundDuration')).toBe(0);
    expect(db.flag('EnemyDamageUnlucky')).toBe(false);
    db.setCondition('Moving', true);
    db.setCondition('EnemyRareOrUnique', true);
    expect(db.sum('BASE', 'IgnitedGroundDuration')).toBe(8);
    expect(db.sum('BASE', 'IgnitedGroundFireDamageFromLifePercent')).toBe(20);
    expect(db.flag('EnemyDamageUnlucky')).toBe(true);
  });

  it('fills slots and attributes each distinct empowerment to Pragmatism without active charm effects', () => {
    const b = buildFor('', { conditionUsingCharm: true, conditionUsingRubyCharm: true });
    equip(b, 'Body Armour', unique('Pragmatism'));
    equip(b, 'Belt', { charmSlots: 3 });
    const baseline = calculate(b).defence;
    equip(b, 'Charm 1', { rarity: 'MAGIC', name: 'Stout Ruby Charm', baseName: 'Ruby Charm',
      explicits: ['+500 to maximum Life'] });
    equip(b, 'Charm 2', { rarity: 'UNIQUE', name: 'Nascent Hope', baseName: 'Thawing Charm' });
    equip(b, 'Charm 3', { baseName: 'Stone Charm' });
    equip(b, 'Charm 4', { baseName: 'RUBY CHARM' });
    b.activeFlaskSlots = { 'Charm 1': true, 'Charm 2': true, 'Charm 3': true, 'Charm 4': true };
    const { db, defence } = calculate(b);
    const ctx = db.getEvalContext();
    expect(ctx.stats.EmptyCharms).toBe(1);
    expect(ctx.multipliers.EmptyCharmSlot).toBe(1);
    expect(ctx.conditions.UsingCharm).toBe(false);
    expect(ctx.conditions.ActiveCharm).toBe(false);
    expect(ctx.conditions.UsingRubyCharm).toBe(false);
    expect(db.flag(['StunImmune', 'CannotBeStunned', 'FreezeImmune'])).toBe(false);
    expect(defence.life).toBe(baseline.life);
    expect(defence.fireResist).toBe(baseline.fireResist + 20);
    expect(db.more('FireDamageTaken')).toBeCloseTo(0.95);
    expect(defence.stunThreshold).toBe(baseline.stunThreshold! + 1000);
    expect(db.sum('INC', 'SelfFreezeDuration')).toBe(0);
    expect(db.sum('BASE', 'EnergyShieldRechargeOnKill')).toBe(10);
    expect(defence.charmEmpowerments?.map(entry => entry.charmName)).toEqual(['Nascent Hope', 'Ruby Charm', 'Stone Charm']);
    for (const name of ['FireResist', 'FireDamageTaken', 'StunThreshold', 'EnergyShieldRechargeOnKill']) {
      expect(db.calcStat(name).sources.some(mod => mod.source === 'Item (Body Armour): Pragmatism')).toBe(true);
    }
  });

  it('applies equipped charm bonuses from a player grant independently of activation', () => {
    const b = buildFor(wildwood);
    equip(b, 'Charm 1', { name: "Arakaali's Gift", rarity: 'UNIQUE', baseName: 'Antidote Charm' });
    equip(b, 'Charm 2', { baseName: 'Ruby Charm' });
    const { db, defence } = calculate(b);
    expect(defence.charmEmpowerments?.[0]?.source).toBe('Custom Modifiers');
    expect(db.more('DamageTakenOverTime')).toBe(1);
    db.setCondition('Poisoned', true);
    expect(db.more('DamageTakenOverTime')).toBe(0.65);
    expect(db.sum('INC', 'SelfPoisonDuration')).toBe(0);
    expect(defence.fireResist).toBe(-30);
    b.config.customMods = '';
    b.activeFlaskSlots = { 'Charm 2': true };
    const active = calculate(b);
    expect(active.defence.charmEmpowerments).toBeUndefined();
    expect(active.defence.fireResist).toBe(-25);
    expect(active.db.getEvalContext().conditions.UsingCharm).toBe(true);
  });

  it('honours passive grants, slot occupancy and conditional bonuses with no activated charm', () => {
    const b = buildFor('Charms cannot be used');
    equip(b, 'Belt', { charmSlots: 3 });
    equip(b, 'Charm 1', { rarity: 'UNIQUE', name: 'The Fall of the Axe', baseName: 'Silver Charm' });
    equip(b, 'Charm 2', { rarity: 'UNIQUE', name: 'Sanguis Heroum', baseName: 'Staunching Charm' });
    const setup = runCalcSetup(b);
    setup.db.addMods(parseModLine(wildwood, 'Tree: Test Passive', { game: 'poe2' }));
    const { defence } = runCalcDefence(b, setup);
    expect(defence.charmEmpowerments?.map(grant => grant.source)).toEqual(['Tree: Test Passive', 'Tree: Test Passive']);
    const ctx = setup.db.getEvalContext();
    expect(ctx.stats.EmptyCharms).toBe(1);
    expect(ctx.conditions.Onslaught).toBeFalsy();
    expect(ctx.conditions.OnConsecratedGround).toBeFalsy();
    setup.db.setCondition('KilledRecently', true);
    setup.db.setCondition('Stationary', true);
    expect(ctx.conditions.Onslaught).toBe(true);
    expect(ctx.conditions.OnConsecratedGround).toBe(true);
  });

  it('counts socketed bases on the parent only, respecting socket limits and the active weapon set', () => {
    const b = buildFor();
    equip(b, 'Gloves', { sockets: 'J J', explicits: [
      'Gain 10% of Physical Damage as Extra Fire Damage per Ruby Socketed',
      'Gain 13% of Physical Damage as Extra Cold Damage per Sapphire Socketed',
    ] });
    equip(b, 'Gloves Jewel Socket 1', { baseName: 'Ruby' });
    equip(b, 'Gloves Jewel Socket 2', { baseName: 'Ruby' });
    equip(b, 'Gloves Jewel Socket 3', { baseName: 'Sapphire' });
    equip(b, 'Helmet', { runes: ['Sapphire', 'Greater Iron Rune', 'Diamond'], explicits: [
      'Gain 4% of Physical Damage as each Damage Types per Diamond Socketed',
    ] });
    equip(b, 'Weapon 1 Swap', { runes: ['Ruby'] });
    const { db } = calculate(b);
    const counts = db.getEvalContext().multipliers;
    expect(counts.RubySocketedInGloves).toBe(2);
    expect(counts.SapphireSocketedInHelmet).toBe(1);
    expect(counts.GreaterIronRuneSocketedInHelmet).toBe(1);
    expect(counts['RubySocketedInWeapon 1 Swap']).toBeUndefined();
    for (const type of ['Physical', 'Lightning', 'Cold', 'Fire', 'Chaos']) {
      expect(db.sum('BASE', 'PhysicalDamageGainAs' + type)).toBe(type === 'Fire' ? 24 : 4);
    }
  });
});

describe('PoE 2 scoped unique modifiers (#2876)', () => {
  it('converts all four non-Chaos attack types and their ignites without affecting spells', () => {
    const db = new ModDB();
    db.addMods(parse('Chaos Incarnate'));
    const attacks = buildPoe2ConversionMatrix(names => db.sum('BASE', names, ModFlag.Attack));
    const spells = buildPoe2ConversionMatrix(names => db.sum('BASE', names, ModFlag.Spell));
    for (const type of ['Physical', 'Fire', 'Cold', 'Lightning'] as const) {
      expect(attacks[type]).toMatchObject({ Chaos: 1, mult: 0 });
      expect(spells[type]).toMatchObject({ Chaos: 0, mult: 1 });
    }
    expect(attacks.Chaos.mult).toBe(1);
    for (const name of ['ChaosCanIgnite', 'IgniteToChaos']) {
      expect(db.flag(name, ModFlag.Attack)).toBe(true);
      expect(db.flag(name, ModFlag.Spell)).toBe(false);
    }
    expect(parse('Chaos Incarnate')).toContainEqual(expect.objectContaining({
      name: 'SkillData', type: 'LIST', value: 'IgniteToChaos=true', flags: ModFlag.Attack,
    }));
    expect(parseModLine('Chaos Incarnate', 'Test', { game: 'poe1' })).toEqual([]);
  });

  it('lets pure Chaos attack damage ignite and mitigates the ignite with Chaos Resistance', () => {
    const b = bowAttack('Chaos Incarnate');
    equip(b, 'Weapon 1', { baseName: 'Greatbow', explicits: ['Adds 75 to 95 Fire Damage', 'Adds 5 to 50 Cold Damage'] });
    const { damageByType, igniteDps } = calculateBuild(b).offence;
    for (const type of ['Physical', 'Fire', 'Cold', 'Lightning'] as const) expect(damageByType[type].average).toBe(0);
    expect(damageByType.Chaos.average).toBeGreaterThan(0);
    expect(igniteDps).toBeGreaterThan(0);
    b.config.enemyFireResist = 75;
    expect(calculateBuild(b).offence.igniteDps).toBe(igniteDps);
    b.config.enemyChaosResist = 75;
    expect(calculateBuild(b).offence.igniteDps).toBeCloseTo(igniteDps! / 4, 1);
  });

  it('penetrates Cold Resistance only on Windripper hits against chilled enemies', () => {
    const flags = ModFlag.Hit | ModFlag.Attack;
    const b = bowAttack();
    equip(b, 'Weapon 1', unique('Windripper'));
    b.config.enemyColdResist = 50;
    const normal = calculateBuild(b).offence.damageByType.Cold.average;
    b.config.enemyChilled = true;
    const chilled = calculateBuild(b).offence.damageByType.Cold.average;
    expect(normal).toBeGreaterThan(0);
    expect(chilled).toBeCloseTo(normal * 2, 1);

    const { db } = calculate(b);
    db.setEvalContext({ ...db.getEvalContext(), skillTypes: { Attack: true } });
    expect(db.sum('BASE', 'ColdPenetration', flags)).toBe(Infinity);
    expect(db.sum('BASE', 'ColdPenetration', ModFlag.Attack)).toBe(0);
    expect(db.sum('BASE', 'LightningPenetration', flags)).toBe(0);
    db.setCondition('OffHandAttack', true);
    expect(db.sum('BASE', 'ColdPenetration', flags)).toBe(0);
  });

  it('makes fully broken enemies count as full life for the matching weapon only', () => {
    for (const broken of [false, true]) {
      const b = buildFor('Targets you Fully Armour Break count as on Full Life',
        { conditionEnemyArmourFullyBroken: broken, multiplierSacrificialFlame: 3 });
      equip(b, 'Weapon 1', unique("Oro's Sacrifice"));
      const { db } = calculate(b);
      db.setEvalContext({ ...db.getEvalContext(), skillTypes: { Attack: true } });
      expect(db.sum('BASE', 'DamageGainAsFire')).toBe(36);
      expect(db.sum('BASE', 'EnemyIgniteChance', ModFlag.Hit | ModFlag.Attack)).toBe(broken ? 100 : 0);
      db.setCondition('OffHandAttack', true);
      expect(db.sum('BASE', 'EnemyIgniteChance', ModFlag.Hit | ModFlag.Attack)).toBe(0);
    }
  });

  it('excludes non-weapon attacks and scopes finite penetration to the frozen enemy', () => {
    const b = buildFor('', { conditionEnemyFrozen: true });
    const weapon = unique('Agnar');
    weapon.explicits.push('Hits with this Weapon have 30% chance to Poison');
    equip(b, 'Weapon 1', weapon);
    const { db } = calculate(b);
    const flags = ModFlag.Hit | ModFlag.Attack;
    db.setEvalContext({ ...db.getEvalContext(), skillTypes: { Attack: true } });
    expect(db.sum('BASE', 'ColdPenetration', flags)).toBe(50);
    expect(db.sum('BASE', 'ColdMin', flags)).toBe(3 * b.level);
    expect(db.sum('BASE', 'PoisonChance', flags)).toBe(30);
    db.setEvalContext({ ...db.getEvalContext(), skillTypes: { Attack: true, NonWeaponAttack: true } });
    expect(db.sum('BASE', 'ColdPenetration', flags)).toBe(0);
    expect(db.sum('BASE', 'PoisonChance', flags)).toBe(0);
  });

  it('limits Leviathan Scales and recognizes the alternate source without adding extra stacks', () => {
    const alt = 'Gain 3 Leviathan Scales for each Endurance Charge you consume';
    expect(parseModLineWithProvenance(alt, 'Test', { game: 'poe2' }).status).not.toBe('unsupported');
    const { db, defence } = calculate(buildFor([
      '+1000 to Armour', 'Gain 1 Leviathan Scale every 4 seconds', alt, 'You have no Lightning Resistance',
      'You count as on Low Life', 'Gain 1 Dark Whisper every second there is a Cursed Enemy in your Presence',
    ].join('\n'), { multiplierLeviathanScale: 12 }));
    expect(defence.lightningResist).toBe(0);
    expect(defence.armour).toBe(1400);
    expect(db.sum('BASE', 'ArmourAppliesToLightningDamageTaken')).toBe(250);
    expect(db.getEvalContext().conditions.LowLife).toBe(true);
    expect(db.getEvalContext().conditions.CanGainDarkWhispers).toBe(true);
    db.setMultiplier('LeviathanScale', 0);
    expect(db.more('Armour')).toBe(1);
  });

  it('uses enemy distance for both presence bonuses and the enemy chaos override', () => {
    for (const distance of [20, 90]) {
      const b = buildFor('Chaos Resistance of Enemies in your Presence is 0\n30% increased Damage with Hits against targets in your Presence',
        { enemyDistance: distance });
      const { db, preUniqueRes } = calculate(b);
      const { enemyDb, playerDb } = splitModDBIntoActorBuses(db, { game: 'poe2' });
      const expected = distance === 20 ? 0 : null;
      expect(enemyDb.override('ChaosResist')).toBe(expected);
      expect(preUniqueRes.enemyChaosResistOverride).toBe(expected);
      expect(playerDb.override('ChaosResist')).toBeNull();
      expect(db.sum('INC', 'Damage', ModFlag.Hit)).toBe(distance === 20 ? 30 : 0);
      expect(db.sum('INC', 'Damage', ModFlag.Dot)).toBe(0);
    }
  });

  it('gates immunity and faster ignites on enemy blind, and attack critical hits separately from spells', () => {
    const db = new ModDB();
    for (const line of ['Targets Blinded by you cannot inflict Damaging Ailments',
      'Ignites you inflict on Blinded targets deal damage 90% faster',
      'Inevitable Attack Critical Hits', 'Spells have +0.1 seconds to total Cast Time']) db.addMods(parse(line));
    for (const blinded of [false, true]) {
      db.setEvalContext({ ...db.getEvalContext(), actorConditions: { enemy: { Blinded: blinded } } });
      expect(db.sum('INC', 'IgniteFaster')).toBe(blinded ? 90 : 0);
      for (const name of ['IgniteImmune', 'BleedImmune', 'PoisonImmune']) expect(db.flag(name)).toBe(blinded);
    }
    expect(db.flag('InevitableCriticalHits', ModFlag.Attack)).toBe(true);
    expect(db.flag('InevitableCriticalHits', ModFlag.Spell)).toBe(false);
    expect(db.sum('BASE', 'TotalCastTime', ModFlag.Spell)).toBe(0.1);
    expect(db.sum('BASE', 'TotalCastTime', ModFlag.Attack)).toBe(0);
  });

  it('scales melee damage and life on kill by Rage and armour by whole Deflect Chance steps', () => {
    const b = buildFor('+4000 to Deflection Rating');
    equip(b, 'Body Armour', unique("Daresso's Defiance"));
    equip(b, 'Helmet', unique('Abyssus'));
    const { db, defence } = calculate(b);
    db.setMultiplier('RageEffect', 4);
    expect(db.sum('BASE', 'PhysicalMin', ModFlag.Melee)).toBe(4);
    expect(db.sum('BASE', 'PhysicalMax', ModFlag.Melee)).toBe(12);
    expect(db.sum('BASE', 'PhysicalMax', ModFlag.Projectile)).toBe(0);
    expect(db.sum('BASE', 'LifeOnKill')).toBe(4);
    expect(defence.deflectChance).toBeGreaterThan(5);
    for (const element of ['Fire', 'Cold', 'Lightning']) {
      expect(db.sum('BASE', 'ArmourAppliesTo' + element + 'DamageTaken'))
        .toBe(Math.floor(defence.deflectChance! / 5) * 5);
    }
  });

  it('uses Evasion for Chaos reduction without changing other incoming damage types', () => {
    const base = calculate(buildFor('+5000 to Evasion Rating')).defence;
    const protectedBuild = calculate(buildFor('+5000 to Evasion Rating\n45% of Evasion Rating also grants Chaos Damage Reduction')).defence;
    expect(protectedBuild.maxChaosHitTaken).toBeGreaterThan(base.maxChaosHitTaken!);
    expect(protectedBuild.maxFireHitTaken).toBe(base.maxFireHitTaken);
    expect(protectedBuild.maxPhysHitTaken).toBe(base.maxPhysHitTaken);
  });
});

describe('PoE 2 player light stun (#2934)', () => {
  // LuaJIT eaaa6eddc / 2e216b11f, level 90 Warrior with 1203 Life and no allocated passives.
  it.each([
    [1499, 0, 0, 0], [1500, 0, 0, 15], [2000, 0, 0, 20],
    [1500, 0, 50, 7.5], [2000, 0, 50, 10],
    [0, 1200, 0, 15], [0, 1199, 0, 0],
  ])('takes %i chaos + %i physical with %i%% avoidance', (chaos, physical, avoid, chance) => {
    const b = buildFor('+18797 to Stun Threshold' + (avoid ? '\n50% chance to Avoid being Stunned' : ''),
      { enemyChaosDamage: chaos, enemyPhysicalDamage: physical });
    const { defence, db } = calculate(b);
    expect(defence.stunThreshold).toBe(20000);
    expect(defence.selfStunChance).toBe(chance);
    expect(db.getEvalContext().stats.SelfStunChance).toBe(chance);
  });

  it('checks the unrounded cutoff, applies caps and avoidance, then rounds once', () => {
    expect(computePoe2SelfStunChance(74.999, 1000, 0)).toBe(0);
    expect(computePoe2SelfStunChance(333.333, 1000, 0)).toBe(66.67);
    expect(computePoe2SelfStunChance(900, 1000, 50)).toBe(50);
    expect(computePoe2SelfStunChance(100, 1000, 110)).toBe(0);
    expect(computePoe2SelfStunChance(0, 0, 0)).toBe(0);
  });

  it('accounts for immunity, ES covering the hit, and the configured damage category', () => {
    const hit = { enemyChaosDamage: 2000 };
    const mods = '+18797 to Stun Threshold\n';
    expect(calculate(buildFor(mods + 'Cannot be Stunned', hit)).defence.selfStunChance).toBe(0);
    expect(calculate(buildFor(mods + '+3000 to maximum Energy Shield', hit)).defence.selfStunChance).toBe(10);
    expect(calculate(buildFor(mods, { enemyPhysicalDamage: 1200, enemyDamageType: 'Melee' })).defence.selfStunChance).toBe(0);
    expect(calculateBuild(createEmptyBuild('poe1')).defence).not.toHaveProperty('selfStunChance');
  });
});

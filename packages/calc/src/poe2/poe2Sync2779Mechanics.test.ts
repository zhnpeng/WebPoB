import { readFileSync } from 'node:fs';
import { xmlToBuild } from '@webpob/codec';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, CalcOffenceOutput, SkillGroup } from '@webpob/core';
import {
  createEmptyBuild, getBaseItemStats, registerBaseItems, registerGemsData, registerPoe2SpectresData,
} from '@webpob/data';
import { calculateBuild, runCalcSetup } from '../index.js';
import { ModDB } from '../modDb.js';
import { snapshots } from '../oracleTestFixtures.js';
import { parseModLine } from '../modParser.js';
import type { PoisonOutput } from './poe2Sync2779Mechanics.js';

beforeAll(() => {
  const data = (name: string) => JSON.parse(readFileSync(
    new URL(`../../../../apps/web/public/data/poe2-${name}.json`, import.meta.url), 'utf8'));
  registerGemsData('poe2', data('gems'));
  registerBaseItems(data('bases'));
  registerPoe2SpectresData(data('spectres'));
});

function group(id: string, part = 1, index = 1, support?: string): SkillGroup {
  return { id, label: id, enabled: true, includeInFullDps: true, mainActiveSkillIndex: index,
    gems: (support ? [id, support] : [id]).map((key, i) => ({
      instanceId: key, gemId: 'poe2_' + key, level: i ? 1 : 20, quality: key === 'plaguebearer' ? 20 : 0,
      enabled: true, statSetIndex: part,
    })) };
}

function attack(id: string, part = 1, weapon: string | null = 'Warmonger Bow', index = 1, support?: string) {
  const b = createEmptyBuild('poe2');
  b.classId = 'Ranger';
  b.level = 90;
  b.tree.treeVersion = '1_0';
  b.tree.allocatedNodeIds = [];
  Object.assign(b.config, { enemyIsBoss: 'None', enemyArmour: 0, enemyEvasion: 0, enemyChaosResist: 0,
    enemyShocked: false, customMods: '', rawInputs: {} });
  b.skills = [group(id, part, index, support)];
  b.mainSkillGroupId = id;
  if (weapon) {
    b.items.weapon = { id: 'weapon', name: weapon, baseName: weapon, rarity: 'NORMAL', slotType: 'Weapon 1',
      quality: 0, implicits: [], explicits: [], weaponStats: getBaseItemStats(weapon, 0, 'poe2')!.weapon! };
    b.equipped['Weapon 1'] = 'weapon';
  }
  return b;
}
const offence = (b: Build): CalcOffenceOutput & PoisonOutput => calculateBuild(b).offence;

describe('PoB2 #2779 poison sources', () => {
  it('counts one strongest cloud independent of attack speed, alongside ordinary poison', () => {
    const b = attack('gasarrow', 2);
    b.config.customMods = ['Targets can be affected by +3 of your Poisons at the same time',
      '100% chance to Poison on Hit', '100% chance to Bleed on Hit', 'Adds 100 to 200 Fire Damage to Attacks'].join('\n');
    const gas = offence(b);
    expect(gas).toMatchObject({ poisonStacksMax: 1, hitDps: 0, igniteDps: 0, bleedDps: 0 });
    expect(gas.poisonDps).toBeGreaterThan(0);
    b.config.customMods += '\n100% increased Attack Speed';
    const weak = group('gasarrow', 2);
    weak.id = weak.gems[0]!.instanceId = 'weak';
    weak.gems[0]!.level = 1;
    b.skills.unshift(weak);
    const fast = offence(b);
    expect(fast.speed).toBeGreaterThan(gas.speed);
    expect(fast.fullDps).toBe(gas.poisonDps);
    b.skills.push(group('poisonburstarrow', 2));
    b.mainSkillGroupId = 'poisonburstarrow';
    const regular = offence(b);
    expect(regular.poisonStacksMax).toBe(4);
    expect(regular.fullDps).toBeCloseTo(gas.poisonDps + regular.poisonDps, 2);
  });

  it('takes one ordinary poison and one cloud across duplicate groups and counts', () => {
    const b = attack('gasarrow', 2);
    const regular = group('poisonburstarrow', 2);
    b.skills.push(regular);
    const baseline = offence(b);
    expect(baseline.fullDps).toBeCloseTo(167.254414, 0);
    const weak = group('poisonburstarrow', 2);
    weak.id = weak.gems[0]!.instanceId = 'weak';
    b.skills.unshift(weak);
    for (const level of [1, 20]) {
      weak.gems[0]!.level = level;
      regular.gems[0]!.count = 2;
      const out = offence(b);
      expect(out.fullDps).toBe(baseline.fullDps);
      expect(out.fullDpsBreakdown).toHaveLength(2);
      expect(out.fullDpsBreakdown!.map(row => row.count)).toEqual([1, 1]);
      expect(out.fullDpsBreakdown!.reduce((sum, row) => sum + row.dps, 0)).toBeCloseTo(out.fullDps!, 1);
    }
  });

  it('adds uncapped Necrotic Poison per flask instance and sustains one cloud on Part 2', () => {
    const b = attack('ascendancypoisonousconcoction', 1, null);
    expect(offence(b).poisonDps).toBe(0);
    b.config.customMods = '100% chance to Poison on Hit';
    const gem = b.skills[0]!.gems[0]!;
    gem.count = 2;
    const flask = offence(b);
    expect(flask.poisonStacksMax).toBe(Infinity);
    expect(flask.poisonDps).toBeGreaterThan(0);
    expect(flask.fullDps).toBeCloseTo(2 * (flask.hitDps + flask.poisonDps), 2);
    expect(flask.fullDpsBreakdown).toMatchObject([{ count: 2, dps: flask.fullDps }]);
    gem.statSetIndex = 2;
    b.config.customMods = '';
    for (const multiplierPoisonOnEnemy of [1, 3]) {
      b.config.rawInputs = { multiplierPoisonOnEnemy };
      const cloud = offence(b);
      expect(cloud.fullDps).toBe(cloud.poisonDps);
      expect(cloud.poisonDps).toBeCloseTo(438.9, 1);
    }
  });

  it.each([
    ['toxicgrowth', 1, 1, undefined, 8], ['toxicgrowth', 2, 1, undefined, 8],
    ['triggeredtoxicpustuleonpoisonplayer', 1, 1, undefined, 10],
    ['toxicdomain', 1, 2, undefined, 16], ['toxicgrowth', 1, 2, 'poisonsporessupport', 10],
  ] as const)('applies growth to %s part %i active %i only when a pustule bursts', (id, part, index, support, radius) => {
    const b = attack(id, part, 'Warmonger Bow', index, support);
    const at = (pustuleDamageTaken: number) => {
      b.config.rawInputs = { pustuleDamageTaken };
      return offence(b);
    };
    const base = at(0), half = at(50), full = at(100);
    expect(base.areaOfEffectRadius).toBe(radius);
    // The item trigger has no independent use rate. Inspect damage per burst.
    const damage = (out: CalcOffenceOutput) => id === 'triggeredtoxicpustuleonpoisonplayer' ? out.averageHit : out.hitDps;
    expect(damage(base)).toBeGreaterThan(0);
    if (id === 'toxicgrowth' && part === 1 && index === 1) {
      expect([half.hitDps, full.hitDps, full.areaOfEffectRadius]).toEqual([base.hitDps, base.hitDps, radius]);
    } else {
      expect(Math.abs(damage(half) - 2.5 * damage(base))).toBeLessThanOrEqual(1);
      expect(Math.abs(damage(full) - 4 * damage(base))).toBeLessThanOrEqual(1);
      expect([half.areaOfEffectRadius, full.areaOfEffectRadius]).toEqual([radius + 7, radius + 15]);
      expect(base.poisonDps).toBeGreaterThan(0);
      expect(half.poisonDps).toBeCloseTo((base.poisonDps + full.poisonDps) / 2, 1);
      expect(damage(at(150))).toBe(damage(full));
    }
  });

  it('charges from the strongest pre-mitigation source and caps release speed at the use rate', () => {
    const b = attack('plaguebearer', 1, 'Warmonger Bow', 2);
    expect(offence(b)).toMatchObject({ speed: 0, hitDps: 0, totalDps: 0, areaOfEffectRadius: 18 });
    b.skills.push(group('gasarrow', 2), group('poisonburstarrow', 2));
    b.config.enemyChaosResist = 50;
    const sources = b.skills.slice(1).map(g => offence({ ...b, mainSkillGroupId: g.id }));
    const nova = offence(b);
    expect(sources.every(s => s.poisonDps > 0)).toBe(true);
    expect(nova.plagueBearerStorage).toBeCloseTo(0.08 * Math.max(...sources.map(s => s.poisonDpsUnmitigated!)), 6);
    expect(nova.plagueBearerStored).toBe(22886);
    expect(nova.areaOfEffectRadius).toBe(47);
    b.skills[0]!.gems[0]!.quality = 0;
    expect(offence(b)).toMatchObject({ plagueBearerStored: 22886, areaOfEffectRadius: 47 });
    expect(nova.speed).toBeCloseTo(nova.plagueBearerStorage! / 22886, 8);
    expect(nova.poisonStacksMax).toBe(Infinity);
    expect(nova.poisonDps).toBeGreaterThan(0);
    expect(nova.fullDps).toBeGreaterThan(nova.totalDps);
    b.config.customMods = '100% more Damage\nAdds 5000000 to 5000000 Physical Damage to Attacks';
    const fast = offence(b);
    expect(fast.speed).toBe(1);
    expect(fast.damageByType.Physical.max).toBe(22886);
    b.config.enemyArmour = 100000;
    const armoured = offence(b);
    expect(armoured.plagueBearerStored).toBe(22886);
    expect(armoured.averageHit).toBeLessThan(22886);
  });

  it('adds a Viper Strike stack only with two daggers', () => {
    const b = attack('viperstrike', 1, 'Simple Dagger');
    expect(offence(b).poisonStacksMax).toBe(1);
    b.items.off = { ...b.items.weapon!, id: 'off', slotType: 'Weapon 2' };
    b.equipped['Weapon 2'] = 'off';
    expect(offence(b).poisonStacksMax).toBe(2);
  });

  it('adds Pestilent Volley alternate quality radius only against poisoned enemies', () => {
    const b = attack('pestilentvolley', 1, 'Simple Dagger');
    b.skills[0]!.gems[0]!.quality = 20;
    expect(offence(b).areaOfEffectRadius).toBe(6);
    b.config.rawInputs = { conditionEnemyPoisoned: true };
    expect(offence(b).areaOfEffectRadius).toBe(16);
    b.config.customMods = 'Gem Quality grants Socketed Skills an additional effect';
    expect(offence(b).areaOfEffectRadius).toBe(22);
  });

  it('allows only ignite from the Frenzy-Charged Explosive Spear fake hit', () => {
    const b = attack('explosivespear', 3, 'Hardwood Spear');
    b.config.customMods = 'Adds 100 to 200 Chaos Damage to Attacks\n100% chance to Poison on Hit';
    const out = offence(b);
    expect(out.igniteDps).toBeGreaterThan(0);
    expect([out.hitDps, out.poisonDps]).toEqual([0, 0]);
  });
});

it('matches the charged nova and weighted companion pool in the PoB2 1.0 goldens', () => {
  const nova = snapshots.find(s => s.id === 'poe2_v1_plague_bearer_nova')!;
  expect(offence(xmlToBuild(nova.xml))).toMatchObject({
    plagueBearerStored: nova.oracle.PlagueBearerStored,
    areaOfEffectRadius: nova.oracle.AreaOfEffectRadius,
  });
  const loyalty = snapshots.find(s => s.id === 'poe2_v1_loyalty_two_companions')!;
  expect(calculateBuild(xmlToBuild(loyalty.xml)).defence).toMatchObject({
    companionAllyDamageMitigation: loyalty.oracle.CompanionAllyDamageMitigation,
    totalCompanionLife: loyalty.oracle.TotalCompanionLife,
  });
});

it('shares one Loyalty redirect and weights the unsupported pool by global redirect', () => {
  const b = attack('gasarrow', 2);
  const pool = () => calculateBuild(b).defence;
  for (const monster of ['Cocoon3Spectre', 'MorayClanCasterSpectre']) {
    const companion = group('summonbeast', 1, 1, 'loyaltysupport');
    companion.id = monster;
    companion.gems[0]!.skillMinion = 'Metadata/Monsters/LeagueAbyss/Lightless/' + monster;
    b.skills.push(companion);
    expect(pool()).toMatchObject({ companionAllyDamageMitigation: 10, totalCompanionLife: b.skills.length === 2 ? 3835 : 6345 });
  }
  const global = "5% of Damage from Hits is taken from your Damageable Companion's Life before you";
  b.config.customMods = global;
  expect(pool()).toMatchObject({ companionAllyDamageMitigation: 15, totalCompanionLife: 6345 });
  b.config.customMods = '';
  b.skills[2]!.gems[1]!.enabled = false;
  expect(pool()).toMatchObject({ companionAllyDamageMitigation: 10, totalCompanionLife: 3835 });
  b.config.customMods = global;
  // Lightless Moray converts 10% of 3984 life to ES before the Loyalty weighting.
  expect(pool()).toMatchObject({ companionAllyDamageMitigation: 15, totalCompanionLife: 3835 + 3586 / 3 });
  b.skills[1]!.gems[1]!.enabled = false;
  expect(pool()).toMatchObject({ companionAllyDamageMitigation: 5 });
});

it('gates the strongest Blazing Critical buff on its own condition and only grants damage to attacks', () => {
  const b = attack('earthquake', 1, 'Marauding Mace');
  b.skills.push(group('spark', 1, 1, 'blazingcriticalsupport'));
  const fire = () => offence(b).damageByType.Fire.min;
  expect(fire()).toBe(0);
  b.config.rawInputs = { conditionCritRecently: true };
  expect(fire()).toBe(0);
  b.config.rawInputs = { conditionBlazingCritical: true };
  const buff = fire();
  expect(buff).toBeGreaterThan(0);
  b.skills.push({ ...group('spark', 1, 1, 'blazingcriticalsupport'), id: 'duplicate' });
  expect(fire()).toBe(buff);
  b.config.conditionBlazingCritical = false;
  expect(fire()).toBe(0);
  b.config.conditionBlazingCritical = true;
  b.mainSkillGroupId = 'spark';
  expect(fire()).toBe(0);
});

it('routes conditional enemy modifiers through the enemy actor', () => {
  const enemy = new ModDB();
  for (const line of ['Enemies you Curse have -5% to all Resistances', 'Enemies you Curse cannot Recharge Energy Shield',
    'Enemies you Mark have 10% reduced Accuracy Rating', 'Enemies you Freeze have -3% to Cold Resistance',
    'Enemies you Chill have -4% to Cold Resistance']) {
    const mods = parseModLine(line, 'Passive', { game: 'poe2' });
    expect(mods.every(mod => mod.target === 'enemy')).toBe(true);
    enemy.addMods(mods);
  }
  enemy.setCondition('Marked', true);
  expect(enemy.sum('INC', 'Accuracy')).toBe(-10);
  expect(enemy.flag('NoEnergyShieldRecharge')).toBe(false);
  enemy.setCondition('Cursed', true);
  expect(enemy.flag('NoEnergyShieldRecharge')).toBe(true);
  expect(enemy.sum('BASE', 'ChaosResist')).toBe(-5);
  for (const condition of ['Frozen', 'Chilled']) enemy.setCondition(condition, true);
  expect(enemy.sum('BASE', 'ColdResist')).toBe(-5);
  const b = attack('gasarrow');
  b.config.rawInputs = { multiplierFrozenByYouSeconds: 1, multiplierChilledByYouSeconds: 2 };
  const state = runCalcSetup(b).auraEnemyDb.getEvalContext().conditions;
  for (const condition of ['FrozenByYou', 'ChilledByYou']) enemy.setCondition(condition, Boolean(state[condition]));
  expect(enemy.sum('BASE', 'ColdResist')).toBe(-12);
});

it('keeps base Spirit and floors reduced or overridden Spirit at zero', () => {
  const b = attack('gasarrow');
  for (const [customMods, expected] of [['', 100], ['-150 to Spirit', 0], ['You have no Spirit', 0]] as const) {
    b.config.customMods = customMods;
    expect(calculateBuild(b).defence.spirit).toBe(expected);
  }
});

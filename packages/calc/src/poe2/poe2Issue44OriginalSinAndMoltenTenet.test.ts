import { beforeAll, describe, expect, it } from 'vitest';
import { xmlToBuild } from '@webpob/codec';
import type { Build, PassiveNode } from '@webpob/core';
import { createEmptyBuild, getBaseItemStats } from '@webpob/data';
import { splitModDBIntoActorBuses } from '../actorBusRuntime.js';
import { runCalcDefence } from '../calcDefence.js';
import { runCalcSetup } from '../calcSetup.js';
import { mergeModDbInto } from '../calcSharedHelpers.js';
import { calculateBuild } from '../engine.js';
import { ModDB } from '../modDb.js';
import { parseModLine } from '../modParser.js';
import { registerOracleData, snapshots } from '../oracleTestFixtures.js';
import { applyPoe2PreStatAscendancies } from './ascendancyModsPoe2.js';

beforeAll(registerOracleData);

const originalSin = snapshots.find(s => s.id === 'poe2_v1_original_sin_poison_presence')!;
const moltenTenet = snapshots.find(s => s.id === 'poe2_v1_molten_tenet_fire_armour')!;
const zeroChaos = 'Chaos Resistance of Enemies in your Presence is 0';
const enemyGain = 'Enemies in your Presence Gain 10% of their Physical Damage as Extra Fire Damage';
const parse = (line: string) => parseModLine(line, 'Test', { game: 'poe2' });

function ringBuild(gemId: string, enemyDistance?: number, enemyChaosResist = 50): Build {
  const b = createEmptyBuild('poe2');
  b.level = 90;
  b.classId = 'Ranger';
  b.tree.treeVersion = '1_0';
  b.tree.allocatedNodeIds = [];
  Object.assign(b.config, {
    enemyIsBoss: 'None', enemyArmour: 0, enemyEvasion: 0, enemyFireResist: 0,
    enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist, enemyShocked: false,
    usePowerCharges: false, customMods: '', rawInputs: enemyDistance === undefined ? {} : { enemyDistance },
  });
  const group = b.skills[0]!;
  group.includeInFullDps = true;
  group.gems = [{ instanceId: 'main', gemId, enabled: true, level: 20, quality: 0 }];
  b.items.ring = {
    id: 'ring', name: 'Original Sin', baseName: 'Amethyst Ring', slotType: 'Ring 1',
    rarity: 'UNIQUE', quality: 0, implicits: ['+10% to Chaos Resistance'],
    explicits: ['100% of Elemental Damage Converted to Chaos Damage', '+20% to Chaos Resistance', zeroChaos],
  };
  b.equipped['Ring 1'] = 'ring';
  if (gemId === 'poe2_toxicgrenade') {
    group.gems[0]!.statSetIndex = 2;
    const weapon = 'Trarthan Cannon';
    b.items.weapon = {
      id: 'weapon', name: weapon, baseName: weapon, slotType: 'Weapon 1', rarity: 'NORMAL',
      quality: 0, implicits: [], explicits: [], weaponStats: getBaseItemStats(weapon, 0, 'poe2')!.weapon!,
    };
    b.equipped['Weapon 1'] = 'weapon';
  }
  if (gemId === 'poe2_summonspectre') {
    b.config.customMods = '+200 to Spirit';
    group.gems[0]!.skillMinion = 'Metadata/Monsters/GiantStarfish/GiantStarfish_';
    group.gems[0]!.skillMinionSkill = 2; // Pure Chaos spell
  }
  return b;
}

describe('Issue #44 — actor context across the aura merge', () => {
  it('preserves actor and item fields, with defined aura values winning at each level', () => {
    const target = new ModDB();
    const aura = new ModDB();
    target.setEvalContext({
      actor: 'enemy', socketedIn: 'Helmet', skillName: 'Spark', skillNameAliases: ['Spark'],
      conditions: { Cursed: true }, multipliers: { Rage: 5 }, stats: { Dex: 20 },
      skillTypes: { Spell: true }, baseFlags: { hit: true }, monsterTags: ['Beast'],
      actorConditions: { enemy: { EnemyInPresence: true, Blinded: true }, player: { FullLife: true } },
      actorStats: { enemy: { Life: 400, Armour: 500 }, player: { Str: 12 } },
      items: { Belt: { name: 'Molten Tenet', corrupted: true }, Helmet: { rarity: 'RARE' } },
    });
    aura.setEvalContext({
      actor: undefined, socketedIn: undefined, skillId: 'SparkPlayer', skillPart: 2,
      conditions: { Poisoned: true }, multipliers: { Rage: 0 }, stats: { Int: 30 },
      skillTypes: { Projectile: true }, baseFlags: { projectile: true },
      actorConditions: { enemy: { Cursed: true, Blinded: false } },
      actorStats: { enemy: { Armour: 0 }, minion: { Life: 100 } },
      items: { Belt: { name: undefined, corrupted: false, explicitLines: [enemyGain] } },
    });
    target.addMods(parse(zeroChaos));
    aura.addMod({ name: 'Damage', type: 'BASE', value: 5, flags: 0, keywordFlags: 0, source: 'Aura',
      tags: [{ type: 'PerStat', actor: 'enemy', stat: 'Life', div: 100 }] });
    mergeModDbInto(target, aura);
    expect(target.getEvalContext()).toMatchObject({
      actor: 'enemy', socketedIn: 'Helmet', skillName: 'Spark', skillNameAliases: ['Spark'],
      skillId: 'SparkPlayer', skillPart: 2, monsterTags: ['Beast'],
      conditions: { Poisoned: true, Cursed: true }, multipliers: { Rage: 0 }, stats: { Dex: 20, Int: 30 },
      skillTypes: { Spell: true, Projectile: true }, baseFlags: { hit: true, projectile: true },
      actorConditions: { enemy: { EnemyInPresence: true, Blinded: false, Cursed: true }, player: { FullLife: true } },
      actorStats: { enemy: { Life: 400, Armour: 0 }, player: { Str: 12 }, minion: { Life: 100 } },
      items: { Belt: { name: 'Molten Tenet', corrupted: false, explicitLines: [enemyGain] }, Helmet: { rarity: 'RARE' } },
    });
    expect(target.override('EnemyChaosResist')).toBe(0);
    expect(target.sum('BASE', 'Damage')).toBe(20);
    expect(aura.getEvalContext().actorStats?.enemy).toEqual({ Armour: 0 });
  });
});

describe('Issue #44 — Original Sin', () => {
  it.each([50, 15])('gates Gas Grenade poison and Full DPS at %i%% Chaos Resistance', resistance => {
    const gas = (distance?: number, resist = resistance) =>
      calculateBuild(ringBuild('poe2_toxicgrenade', distance, resist)).offence;
    const zero = gas(90, 0).poisonDps;
    expect(zero).toBeGreaterThan(0);
    for (const distance of [undefined, 20, 40]) {
      expect(gas(distance)).toMatchObject({ hitDps: 0, poisonDps: zero, totalDps: zero, fullDps: zero });
    }
    for (const distance of [41, 90]) {
      const far = gas(distance);
      expect(far.poisonDps).toBeCloseTo(zero * (1 - resistance / 100), 1);
      expect(far.fullDps).toBe(far.poisonDps);
    }
  });

  it.each(['poe2_essencedrain', 'poe2_contagion', 'poe2_summonspectre'])(
    'applies the override to %s only within Presence', gemId => {
      const run = (distance: number, resist = 50) => calculateBuild(ringBuild(gemId, distance, resist)).offence;
      const near = run(20);
      expect(near.totalDps).toBeGreaterThan(0);
      expect(near.totalDps).toBe(run(90, 0).totalDps);
      expect(near.totalDps).toBeCloseTo(run(90).totalDps * 2, 1);
      if (gemId === 'poe2_contagion') expect(near.hitDps + near.poisonDps).toBe(0);
      else expect(near.hitDps).toBe(near.totalDps);
    });

  it('converts elemental damage exactly once and never overrides the player resistance', () => {
    const b = ringBuild('poe2_spark', 20);
    const setup = runCalcSetup(b);
    for (const type of ['Fire', 'Cold', 'Lightning']) {
      expect(setup.db.sum('BASE', type + 'DamageConvertToChaos')).toBe(100);
    }
    const { defence, offence } = calculateBuild(b);
    expect(defence.chaosResist).toBe(30);
    expect(offence.damageByType.Lightning.average).toBe(0);
    delete b.equipped['Ring 1'];
    expect(offence.damageByType.Chaos.average).toBe(calculateBuild(b).offence.damageByType.Lightning.average);
  });

  it.each([zeroChaos, "Enemies in your Presence's Chaos Resistance is 0", 'Enemies in your Presence have 0% Chaos Resistance'])(
    'keeps "%s" distance-gated through unique processing', line => {
      const run = (distance: number) => {
        const b = ringBuild('poe2_essencedrain', distance);
        b.items.ring!.explicits = [line];
        return calculateBuild(b).offence.hitDps;
      };
      expect(run(20)).toBeCloseTo(2 * run(90), 1);
    });

  it('overrides even negative resistance from Despair inside Presence, retaining the curse outside', () => {
    const b = xmlToBuild(originalSin.xml);
    b.config.enemyChaosResist = 15;
    b.config.enemyIsBoss = 'None';
    b.config.rawInputs = { enemyDistance: 20 };
    b.skills.push({ id: 'curse', label: 'Despair', enabled: true, gems: [
      { instanceId: 'curse', gemId: 'poe2_despair', level: 20, quality: 0, enabled: true },
    ] });
    // LuaJIT: 15 - 49 = -34% outside Presence. OVERRIDE takes precedence inside.
    expect(calculateBuild(b).offence.poisonDps).toBeCloseTo(originalSin.oracle.TotalPoisonDPS!, 2);
    b.config.rawInputs.enemyDistance = 90;
    expect(calculateBuild(b).offence.poisonDps).toBeCloseTo(originalSin.oracle.TotalPoisonDPS! * 1.34, 2);
  });
});

describe('Issue #44 — Molten Tenet', () => {
  it('applies all six modifiers to their intended actors on a physical attack', () => {
    const b = xmlToBuild(moltenTenet.xml);
    b.config.rawInputs!.enemyDistance = 20;
    b.config.enemyFireResist = 0;
    const setup = runCalcSetup(b);
    runCalcDefence(b, setup);
    const { playerDb, enemyDb } = splitModDBIntoActorBuses(setup.db, { game: 'poe2' });
    expect(playerDb.sum('BASE', 'PhysicalDamageGainAsFire')).toBe(10);
    expect(enemyDb.sum('BASE', 'PhysicalDamageGainAsFire')).toBe(10);
    expect(playerDb.sum('BASE', 'ArmourAppliesToFireDamageTaken')).toBe(38);
    expect(playerDb.sum('BASE', 'FireDamagePreventedLifeRecoup')).toBe(10);
    expect(playerDb.sum('BASE', 'LifeRecoup')).toBe(0);
    const withBelt = calculateBuild(b);
    delete b.equipped.Belt;
    const withoutBelt = calculateBuild(b);
    expect(withBelt.defence.str - withoutBelt.defence.str).toBe(15);
    expect(withBelt.defence.fireResist - withoutBelt.defence.fireResist).toBe(38);
    const physical = withoutBelt.offence.damageByType.Physical.average;
    expect(physical).toBeGreaterThan(0);
    expect(withoutBelt.offence.damageByType.Fire.average).toBe(0);
    expect(withBelt.offence.damageByType.Physical.average).toBe(physical);
    expect(withBelt.offence.damageByType.Fire.average).toBeCloseTo(physical / 10, 2);
    expect(withBelt.offence.hitDps / withoutBelt.offence.hitDps).toBeCloseTo(1.1, 3);
  });

  it('matches the Fire maximum hit itself, even when a different element sets the weakest hit', () => {
    const b = xmlToBuild(moltenTenet.xml);
    const { defence } = calculateBuild(b);
    expect(defence.armour).toBe(moltenTenet.oracle.Armour);
    expect(defence.maxFireHitTaken).toBe(moltenTenet.oracle.FireMaximumHitTaken);
    expect(defence.maxFireHitTaken).toBeGreaterThan(defence.maxEleHitTaken);
  });

  it.each(['Fire', 'Cold', 'Lightning'] as const)('uses %s armour for that element and EHP', type => {
    const b = createEmptyBuild('poe2');
    b.tree.treeVersion = '1_0';
    b.level = 90;
    b.config.customMods = '+5000 to Armour';
    const baseline = calculateBuild(b).defence;
    b.config.customMods += `\n+38% of Armour also applies to ${type.toLowerCase()} Damage`;
    const after = calculateBuild(b).defence;
    expect(after.effectiveHitPool).toBeGreaterThan(baseline.effectiveHitPool);
    for (const element of ['Fire', 'Cold', 'Lightning'] as const) {
      const key = `max${element}HitTaken` as const;
      if (element === type) expect(after[key]).toBeGreaterThan(baseline[key]!);
      else expect(after[key]).toBe(baseline[key]);
    }
    const node: PassiveNode = { id: 1, kind: 'notable', name: { en: 'Smith of Kitava', zh: '奇塔弗铁匠' },
      x: 0, y: 0, adjacent: [], stats: [`Body Armour grants +38% of Armour also applies to ${type} Damage`] };
    const db = new ModDB();
    applyPoe2PreStatAscendancies(db, new Map(), [node], 0, 0, undefined, undefined, 'NORMAL');
    expect(db.sum('BASE', `ArmourAppliesTo${type}DamageTaken`)).toBe(38);
  });

  it('adds 10% of the original incoming Physical hit as Fire only within Presence', () => {
    const run = (distance: number, physical: number) => {
      const b = xmlToBuild(moltenTenet.xml);
      b.config.rawInputs = { enemyDistance: distance, enemyPhysicalDamage: physical, enemyFireDamage: 100,
        enemyColdDamage: 0, enemyLightningDamage: 0, enemyChaosDamage: 0, enemyCritChance: 0 };
      const setup = runCalcSetup(b);
      const { defence } = runCalcDefence(b, setup);
      const stats = setup.db.getEvalContext().stats;
      expect(stats.PhysicalEnemyDamage).toBe(physical);
      return { fire: stats.FireEnemyDamage, ehp: defence.effectiveHitPool };
    };
    const near = run(20, 1000);
    const far = run(90, 1000);
    expect(far.fire).toBe(100);
    expect(near.fire).toBe(200);
    expect(near.ehp).toBeLessThan(far.ehp);
    expect(run(20, 500).fire).toBe(150);
    expect(run(20, 0).fire).toBe(100);
  });

  it.each([
    [enemyGain, 'EnemyPhysicalDamageGainAsFire'],
    ['Enemies in your Presence Gain 10% of Cold Damage as Extra Lightning Damage', 'EnemyColdDamageGainAsLightning'],
    ['Enemies in your Presence Gain 10% of Damage as Extra Chaos Damage', 'EnemyDamageGainAsChaos'],
  ])('routes "%s" to the enemy with a Presence condition', (line, name) => {
    expect(parse(line)).toEqual([expect.objectContaining({ name, target: 'enemy', type: 'BASE', value: 10,
      tags: [{ type: 'ActorCondition', actor: 'enemy', var: 'EnemyInPresence' }] })]);
  });

  it.each([20, 90])('honours an already routed enemy gain at distance %i', enemyDistance => {
    const b = createEmptyBuild('poe2');
    b.tree.treeVersion = '1_0';
    b.config.rawInputs = { enemyDistance, enemyPhysicalDamage: 1000, enemyFireDamage: 0, enemyCritChance: 0 };
    const setup = runCalcSetup(b);
    setup.auraEnemyDb.addMod({ ...parse(enemyGain)[0]!, name: 'PhysicalDamageGainAsFire' });
    for (const name of ['Damage', 'PhysicalDamage', 'FireDamage']) {
      setup.auraEnemyDb.addMod({ name, type: 'INC', value: 10, flags: 0, keywordFlags: 0, source: 'Enemy' });
    }
    runCalcDefence(b, setup);
    const stats = setup.db.getEvalContext().stats;
    expect(stats.PhysicalEnemyDamage).toBe(1200);
    expect(stats.FireEnemyDamage).toBe(enemyDistance === 20 ? 130 : 0);
  });

  it('uses the original source for each gain, including explicit types and generic Physical gains', () => {
    const b = createEmptyBuild('poe2');
    b.tree.treeVersion = '1_0';
    b.config.rawInputs = { enemyDistance: 20, enemyPhysicalDamage: 1000, enemyFireDamage: 200,
      enemyLightningDamage: 0, enemyChaosDamage: 0, enemyCritChance: 0 };
    b.config.customMods = [enemyGain,
      'Enemies in your Presence Gain 10% of Fire Damage as Extra Lightning Damage',
      'Enemies in your Presence Gain 10% of Damage as Extra Chaos Damage',
    ].join('\n');
    const setup = runCalcSetup(b);
    runCalcDefence(b, setup);
    expect(setup.db.getEvalContext().stats).toMatchObject({
      PhysicalEnemyDamage: 1000, FireEnemyDamage: 300, LightningEnemyDamage: 20, ChaosEnemyDamage: 100,
    });
  });

  it.each(['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos', 'Elemental'])(
    'keeps %s prevented damage recoup distinct for each resource', type => {
      for (const pool of ['Life', 'Mana', 'Energy Shield']) {
        const name = `${type}DamagePrevented${pool.replace(' ', '')}Recoup`;
        expect(parse(`10% of ${type} Damage prevented Recouped as ${pool}`))
          .toEqual([expect.objectContaining({ name, type: 'BASE', value: 10 })]);
      }
    });
});

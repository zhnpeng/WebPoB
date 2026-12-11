import { beforeAll, describe, expect, it } from 'vitest';
import { DAMAGE_TYPES, type Build, type GameId } from '@webpob/core';
import { createEmptyBuild, getRuleset, registerGemsData } from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { runCalcSetup } from '../calcSetup.js';
import { runCalcDefence } from '../calcDefence.js';
import { computeOffence } from '../calcOffence.js';
import { ModDB } from '../modDb.js';
import { parseModLine } from '../modParser.js';
import { primePoe2ArmourBreakConditions, resolvePoe2ArmourBreak } from '../setupConfigAndCharges.js';

beforeAll(() => {
  for (const game of ['poe1', 'poe2'] as const) {
    registerGemsData(game, { game, count: 1, gems: [
      { id: 'armour_break_attack', en: 'Synthetic Armour Break Attack', cat: 'active', color: 'red',
        tags: ['attack', 'melee'], stypes: ['Attack', 'Melee', 'Damage', 'Hit'], am: 100, asm: 1 },
    ] });
  }
});

function buildFor(game: GameId = 'poe2', critChance = 0): Build {
  const build = createEmptyBuild(game);
  build.tree.allocatedNodeIds = [];
  build.items = { weapon: { id: 'weapon', name: 'Synthetic weapon', baseName: 'Synthetic weapon',
    rarity: 'NORMAL', slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
    weaponStats: { weaponType: 'Mace', twoHanded: false, physicalMin: 1000, physicalMax: 1000,
      attacksPerSecond: 1, critChance } } };
  build.equipped = { 'Weapon 1': 'weapon' };
  build.skills = [{ id: 'main', label: 'Synthetic', enabled: true,
    gems: [{ instanceId: 'attack', gemId: 'armour_break_attack', enabled: true, level: 1, quality: 0 }] }];
  build.mainSkillGroupId = 'main';
  build.config = { ...build.config, customMods: '', enemyIsBoss: 'None', enemyArmour: 0,
    enemyEvasion: 0, enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0,
    enemyChaosResist: 0, enemyShocked: false, witheredStacks: 0,
    powerCharges: 0, frenzyCharges: 0, enduranceCharges: 0, rawInputs: {} };
  return build;
}

const physicalHit = (build: Build) => calculateBuild(build).offence.damageByType.Physical.average;
function offenceWithSetup(build: Build, configure: (setup: ReturnType<typeof runCalcSetup>) => void) {
  const setup = runCalcSetup(build);
  configure(setup);
  const defence = runCalcDefence(build, setup);
  return computeOffence(build, setup.db, defence.defence, setup.uniqueGearResult,
    setup.activePower, setup.auraMinionDb, setup.auraEnemyDb, setup.preUniqueRes, defence.postUniqueRes);
}
const belowZero = 'You can Break Enemy Armour to below 0';
const conditionalMods = [
  '20% increased Damage against Enemies with Fully Broken Armour',
  '40% increased Critical Damage Bonus against Enemies with Fully Broken Armour',
  'Projectiles Pierce enemies with Fully Broken Armour',
];

describe('PoE 2 Fully Broken Armour mechanisms', () => {
  it('removes enemy armour and grants exactly 25% increased physical hit damage taken', () => {
    const build = buildFor();
    const zeroArmourHit = physicalHit(build);
    expect(zeroArmourHit).toBeGreaterThan(0);
    build.config.enemyArmour = 15000;
    expect(physicalHit(build)).toBeLessThan(zeroArmourHit);
    build.config.rawInputs = { conditionEnemyArmourBroken: true };
    expect(physicalHit(build)).toBeCloseTo(zeroArmourHit * 1.25, 2);
    const { db, auraEnemyDb } = runCalcSetup(build);
    expect(db.getEvalContext().conditions).toMatchObject({ EnemyArmourFullyBroken: true, EnemyArmourBroken: true });
    expect(auraEnemyDb.getEvalContext().conditions).toMatchObject({ ArmourFullyBroken: true, ArmourBroken: true });
  });

  it('scales the base effect by Material Solidification', () => {
    const build = buildFor();
    const baseline = physicalHit(build);
    build.config.enemyArmour = 15000;
    build.config.rawInputs = { conditionEnemyArmourBroken: true };
    build.config.customMods = '15% increased effect of Fully Broken Armour';
    // Hit outputs round to two decimals before these comparisons.
    expect(physicalHit(build) / baseline).toBeCloseTo(1.2875, 4);
  });

  it.each([false, true, 'partial'] as const)('gates damage, critical bonus and pierce for state %s', state => {
    const build = buildFor('poe2', 50);
    build.config.enemyArmour = 15000;
    build.config.rawInputs = { conditionEnemyArmourBroken: state !== false,
      ...(state === 'partial' ? { multiplierArmourBreak: 5000 } : {}) };
    const before = calculateBuild(build).offence;
    build.config.customMods = conditionalMods.join('\n');
    const after = calculateBuild(build).offence;
    const { db } = runCalcSetup(build);
    expect(db.sum('BASE', 'PierceCount')).toBe(state === true ? 1 : 0);
    if (state === true) {
      expect(after.averageHit).toBeGreaterThan(before.averageHit);
      expect(after.critMultiplier).toBeGreaterThan(before.critMultiplier);
    } else {
      expect(after.averageHit).toBe(before.averageHit);
      expect(after.critMultiplier).toBe(before.critMultiplier);
    }
  });

  it('subtracts a partial break without granting fully broken hit bonuses or conditions', () => {
    const build = buildFor();
    build.config.enemyArmour = 10000;
    const expected = physicalHit(build);
    build.config.enemyArmour = 15000;
    const unbroken = physicalHit(build);
    build.config.rawInputs = { conditionEnemyArmourBroken: true, multiplierArmourBreak: 5000 };
    expect(physicalHit(build)).toBe(expected);
    expect(physicalHit(build)).toBeGreaterThan(unbroken);
    const { db, auraEnemyDb } = runCalcSetup(build);
    expect(db.getEvalContext().conditions.EnemyArmourBroken).toBe(false);
    expect(auraEnemyDb.getEvalContext().conditions).toMatchObject({ ArmourFullyBroken: false, ArmourPartiallyBroken: true });
  });

  it.each([
    [0, -15000],
    [5000, 27000],
    [90000, -15000],
  ])('matches upstream PoB 2 enemy armour floor and BASE-before-INC/MORE break ordering for amount %s', (amount, remaining) => {
    const build = buildFor();
    const hit = physicalHit(build);
    build.config.enemyArmour = 15000;
    build.config.customMods = belowZero;
    build.config.rawInputs = { conditionEnemyArmourBroken: true, multiplierArmourBreak: amount };
    const result = offenceWithSetup(build, ({ auraEnemyDb }) => {
      for (const [type, value] of [['BASE', 5000], ['INC', 50], ['MORE', 20]] as const) {
        auraEnemyDb.addMod({ name: 'Armour', type, value, flags: 0, keywordFlags: 0, source: 'Synthetic' });
      }
    });
    // Upstream be5bcfb CalcOffence.lua:4452-4455: floor is -Config BASE (-15000);
    // partial break subtracts from BASE before INC/MORE: (15000 + 5000 - 5000) * 1.5 * 1.2 = 27000.
    const pdr = remaining / (Math.abs(remaining) + getRuleset('poe2').armourFormulaFactor * hit);
    expect(result.damageByType.Physical.average / hit).toBeCloseTo(
      (1 - Math.min(0.75, pdr)) * (amount === 0 ? 1.25 : 1), 4);
  });

  it('applies Nearby Enemies increased Armour before partial break scaling while capping below-zero at Config base', () => {
    const build = buildFor();
    const hit = physicalHit(build);
    const factor = getRuleset('poe2').armourFormulaFactor;
    build.config.enemyArmour = 15000;
    build.config.customMods = `${belowZero}\nNearby Enemies have 50% increased Armour`;

    // Partial break 5000: (15000 - 5000) * 1.5 = 15000
    build.config.rawInputs = { conditionEnemyArmourBroken: true, multiplierArmourBreak: 5000 };
    const partialPdr = 15000 / (15000 + factor * hit);
    expect(physicalHit(build) / hit).toBeCloseTo(1 - partialPdr, 4);

    // Full break below zero: floor stays at -15000 (not -22500)
    build.config.rawInputs = { conditionEnemyArmourBroken: true, multiplierArmourBreak: 0 };
    const belowZeroPdr = -15000 / (15000 + factor * hit);
    expect(physicalHit(build) / hit).toBeCloseTo((1 - belowZeroPdr) * 1.25, 4);
  });

  it.each([0, 50, 100])('evaluates signed armour separately for non-crits and crits (%s%% base crit)', crit => {
    const build = buildFor('poe2', crit);
    const baseline = calculateBuild(build).offence;
    const hit = baseline.damageByType.Physical.average;
    const chance = baseline.critChance / 100;
    const critMult = baseline.critMultiplier / 100;
    const factor = getRuleset('poe2').armourFormulaFactor;
    const nonCritPdr = -15000 / (15000 + factor * hit);
    const critPdr = -15000 / (15000 + factor * hit * critMult);
    const weighted = ((1 - chance) * (1 - nonCritPdr) + chance * critMult * (1 - critPdr)) /
      (1 - chance + chance * critMult);
    build.config.enemyArmour = 15000;
    build.config.customMods = belowZero;
    build.config.rawInputs = { conditionEnemyArmourBroken: true };
    expect(physicalHit(build) / hit).toBeCloseTo(weighted * 1.25, 4);
    expect(physicalHit(build)).toBeGreaterThan(hit * 1.25);
  });

  it.each([0, 50, 100])('caps negative PDR at -100% before the fully broken hit bonus (%s%% base crit)', crit => {
    const build = buildFor('poe2', crit);
    const baseline = physicalHit(build);
    build.config.enemyArmour = 1_000_000_000;
    build.config.customMods = belowZero;
    // Crushed adds -15% PDR, taking both signed armour branches below the floor.
    build.config.rawInputs = { conditionEnemyArmourBroken: true, conditionEnemyCrushed: true };
    expect(physicalHit(build) / baseline).toBeCloseTo(2 * 1.25, 4);
  });

  it.each([5000, 15000, 20000, 30000, 90000])(
    'keeps a positive custom break (%s) distinct from fully broken even below zero', amount => {
      const build = buildFor();
      const hit = physicalHit(build);
      const remaining = Math.max(-15000, 15000 - amount);
      const pdr = remaining === 0 ? 0 : remaining / (Math.abs(remaining) + getRuleset('poe2').armourFormulaFactor * hit);
      build.config.enemyArmour = 15000;
      build.config.customMods = belowZero;
      build.config.rawInputs = { conditionEnemyArmourBroken: true, multiplierArmourBreak: amount };
      expect(physicalHit(build) / hit).toBeCloseTo(1 - Math.min(0.75, pdr), 4);
      expect(runCalcSetup(build).db.getEvalContext().conditions.EnemyArmourFullyBroken).toBe(false);
    });

  it('floors ordinary partial breaks at zero without granting a fully broken bonus', () => {
    const build = buildFor();
    const baseline = physicalHit(build);
    build.config.enemyArmour = 15000;
    build.config.rawInputs = { conditionEnemyArmourBroken: true, multiplierArmourBreak: 90000 };
    expect(physicalHit(build)).toBe(baseline);
  });

  it.each([
    ['', ['Physical']],
    ['Fully Broken Armour you inflict also increases Fire Damage taken from Hits', ['Physical', 'Fire']],
    ['Fully Broken Armour you inflict also increases Cold and Lightning Damage taken from Hits', ['Physical', 'Cold', 'Lightning']],
    ['Fully Broken Armour you inflict increases all Damage taken from Hits instead', [...DAMAGE_TYPES]],
  ] as const)('expands only hit types selected by %s', (line, affected) => {
    const build = buildFor();
    build.config.customMods = ['Adds 1000 to 1000 Fire Damage to Attacks',
      'Adds 1000 to 1000 Cold Damage to Attacks', 'Adds 1000 to 1000 Lightning Damage to Attacks',
      'Adds 1000 to 1000 Chaos Damage to Attacks', line].join('\n');
    const before = calculateBuild(build).offence.damageByType;
    build.config.enemyArmour = 15000;
    build.config.rawInputs = { conditionEnemyArmourBroken: true };
    const after = calculateBuild(build).offence.damageByType;
    for (const type of DAMAGE_TYPES) {
      expect(before[type].average).toBeGreaterThan(0);
      expect(after[type].average).toBeCloseTo(before[type].average * ((affected as readonly string[]).includes(type) ? 1.25 : 1), 2);
    }
  });

  it.each(['enemyIsArmourBroken', 'conditionEnemyArmourFullyBroken'])('accepts alias %s without overriding explicit false', alias => {
    const build = buildFor();
    build.config.enemyArmour = 15000;
    const before = physicalHit(build);
    build.config.rawInputs = { [alias]: true };
    const aliased = physicalHit(build);
    build.config.rawInputs = { conditionEnemyArmourBroken: true };
    expect(physicalHit(build)).toBe(aliased);
    build.config.rawInputs = { [alias]: true, conditionEnemyArmourBroken: false };
    expect(physicalHit(build)).toBe(before);
    expect(runCalcSetup(build).db.getEvalContext().conditions.EnemyArmourBroken).toBe(false);
  });

  it.each([-10, 0, 0.9, 'bad', '5000.9'])('normalizes imported break amount %s', amount => {
    const build = buildFor();
    build.config.rawInputs = { conditionEnemyArmourBroken: true, multiplierArmourBreak: amount };
    const { db, auraEnemyDb } = runCalcSetup(build);
    const state = resolvePoe2ArmourBreak(build, db, auraEnemyDb);
    expect(state.brokenAmount).toBe(amount === '5000.9' ? 5000 : 0);
    expect(state.fullyBroken).toBe(amount !== '5000.9');
  });

  it.each(['player', 'enemy'])('preserves legacy manual %s conditions without config', actor => {
    const build = buildFor();
    const db = new ModDB();
    const enemyDb = new ModDB();
    if (actor === 'player') db.setCondition('EnemyArmourBroken', true);
    else enemyDb.setCondition('ArmourBroken', true);
    primePoe2ArmourBreakConditions(build, db, enemyDb);
    expect(db.getEvalContext().conditions.EnemyArmourFullyBroken).toBe(true);
    expect(enemyDb.getEvalContext().conditions.ArmourFullyBroken).toBe(true);
    const baseline = physicalHit(build);
    build.config.enemyArmour = 15000;
    const offence = offenceWithSetup(build, setup => {
      if (actor === 'player') setup.db.setCondition('EnemyArmourBroken', true);
      else setup.auraEnemyDb.setCondition('ArmourBroken', true);
    });
    expect(offence.damageByType.Physical.average / baseline).toBeCloseTo(1.25, 4);
  });

  it('keeps the physical hit damage taken bonus out of bleed and poison', () => {
    const build = buildFor();
    build.config.customMods = '100% chance to cause Bleeding on Hit\n100% chance to Poison on Hit';
    const before = calculateBuild(build).offence;
    expect(before.bleedDps).toBeGreaterThan(0);
    expect(before.poisonDps).toBeGreaterThan(0);
    build.config.enemyArmour = 15000;
    build.config.rawInputs = { conditionEnemyArmourBroken: true };
    const after = calculateBuild(build).offence;
    expect(after.bleedDps).toBe(before.bleedDps);
    expect(after.poisonDps).toBe(before.poisonDps);
    expect(after.damageByType.Physical.average).toBeCloseTo(before.damageByType.Physical.average * 1.25, 2);
  });

  it('leaves PoE 1 damage unchanged by PoE 2 armour break config', () => {
    const build = buildFor('poe1');
    build.config.enemyArmour = 15000;
    const before = calculateBuild(build).offence;
    build.config.rawInputs = { conditionEnemyArmourBroken: true, multiplierArmourBreak: 5000 };
    expect(calculateBuild(build).offence).toEqual(before);
    build.config.rawInputs.multiplierArmourBreak = 0;
    expect(calculateBuild(build).offence).toEqual(before);
  });

  it.each([
    [belowZero, 'CanArmourBreakBelowZero'],
    ['Break Armour equal to 10% of Hit Damage dealt', 'CanArmourBreak'],
    ['Projectiles Pierce enemies with Fully Broken Armour', 'PierceCount'],
  ])('parses the PoE 2 tree line %s without leaking its rule into PoE 1', (line, name) => {
    const parsed = parseModLine(line!, 'Synthetic', { game: 'poe2' });
    expect(parsed).toEqual([expect.objectContaining({ name })]);
    expect(parseModLine(line!, 'Synthetic', { game: 'poe1' })).toEqual([]);
  });

  it('attributes Fully Broken Armour INC to the Enemy Damage Taken breakdown row', () => {
    const build = buildFor();
    build.config.customMods = '15% increased effect of Fully Broken Armour';
    build.config.rawInputs = { conditionEnemyArmourBroken: true };
    const row = calculateBuild(build).breakdowns.find(r => r.category === 'offence' && r.label === 'Enemy Damage Taken');
    expect(row).toBeDefined();
    expect(row?.incPct).toBeCloseTo(28.7, 1);
    expect(row?.sources).toContainEqual({ source: 'Fully Broken Armour', type: 'INC', value: 28.7 });
  });
});

import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, GameId, Item, Mod } from '@webpob/core';
import { createEmptyBuild, registerGemsData } from '@webpob/data';
import { runCalcSetup } from '../calcSetup.js';
import { runCalcDefence } from '../calcDefence.js';
import { calculateBuild } from '../engine.js';
import { ModDB } from '../modDb.js';
import { parseModLines } from '../modParser.js';
import { computeMinionGroupOffence } from '../minionOffenceEngine.js';

const mod = (name: string, value: Mod['value'], type: Mod['type'] = 'BASE'): Mod => ({
  name, value, type, flags: 0, keywordFlags: 0, source: 'Synthetic regression',
});
const nightguardLines = [
  'Removes all Spirit',
  'Base Maximum Nightguard is 100',
  '+10 to Maximum Nightguard per level',
  'If you would lose Energy Shield or Life from taking Damage, Reserve that much Nightguard instead if able',
];

function emptyBuild(game: GameId = 'poe2', level = 1): Build {
  const build = createEmptyBuild(game);
  build.level = level;
  build.tree.allocatedNodeIds = [];
  build.skills = [];
  build.config.rawInputs = {
    enemyDamageType: 'Spell', enemyCritChance: 0,
    enemyPhysicalDamage: 100, enemyFireDamage: 0, enemyColdDamage: 0,
    enemyLightningDamage: 0, enemyChaosDamage: 0,
  };
  return build;
}

function defence(build: Build, mods: Mod[] = []) {
  const setup = runCalcSetup(build);
  const baselineMods = [
    mod('Life', 1000, 'OVERRIDE'), mod('EnergyShield', 200, 'OVERRIDE'),
    mod('Armour', 0, 'OVERRIDE'), mod('Evasion', 0, 'OVERRIDE'), mod('Spirit', 200),
    ...['Fire', 'Cold', 'Lightning', 'Chaos'].map(type => mod(`${type}Resist`, 0, 'OVERRIDE')),
  ];
  setup.db.addMods([
    ...baselineMods.filter(base => !mods.some(override => override.type === 'OVERRIDE' && override.name === base.name)),
    ...mods,
  ]);
  return runCalcDefence(build, setup).defence;
}

describe('PoE 2 1.0 Nightguard vs Darkness hit pool', () => {
  it.each([[1, 110], [90, 1000]])('reserves Embrace the Night all-or-nothing without inflating single-hit max above Life+ES at level %s', (level, pool) => {
    const build = emptyBuild('poe2', level);
    const baseline = defence(build);
    const result = defence(build, parseModLines(nightguardLines, 'Synthetic keystone', { game: 'poe2' }));
    expect(result.darkness).toBe(pool);
    expect(result.spirit).toBe(0);
    expect(result.spiritUnreserved).toBe(0);
    expect(baseline.maxPhysHitTaken).toBe(1200);
    expect(baseline.maxChaosHitTaken).toBe(1100);
    // All-or-nothing reservation: a single hit > Nightguard cannot be partially reserved,
    // so max hit stays max(Life+ES, Nightguard) while repeated 100-damage hits reserve whole hits first.
    expect(result.maxPhysHitTaken).toBe(Math.max(baseline.maxPhysHitTaken!, pool));
    expect(result.maxChaosHitTaken).toBe(Math.max(baseline.maxChaosHitTaken!, pool));
    expect(result.effectiveHitPool).toBeGreaterThan(baseline.effectiveHitPool);
  });

  it('applies increased/more Nightguard, floors the result, and absorbs whole hits after mitigation', () => {
    const build = emptyBuild();
    const mods = [
      mod('PlayerHasNightguard', true, 'FLAG'),
      mod('NightguardAbsorbsDamage', true, 'FLAG'),
      mod('Nightguard', 101), mod('Nightguard', 25, 'INC'), mod('Nightguard', 10, 'MORE'),
      ...['Fire', 'Cold', 'Lightning'].map(type => mod(`${type}Resist`, 50, 'OVERRIDE')),
    ];
    const result = defence(build, mods);
    expect(result.darkness).toBe(138);
    expect(result.maxPhysHitTaken).toBe(1200);
    expect(result.maxEleHitTaken).toBe(2400);
    expect(result.maxChaosHitTaken).toBe(1100);
  });

  it('depletes Nightguard by whole hits in the recovery hit loop without reporting infinite EHP', () => {
    const result = defence(emptyBuild(), [
      mod('PlayerHasNightguard', true, 'FLAG'),
      mod('NightguardAbsorbsDamage', true, 'FLAG'),
      mod('Nightguard', 250),
      mod('MissingManaBeforeEnemyHit', 1),
    ]);
    // 2 whole 100-damage hits reserved into 250 Nightguard (remaining 50 cannot reserve a 3rd 100-damage hit),
    // followed by 12 hits into 1200 Life+ES = 1400 EHP.
    expect(result.effectiveHitPool).toBe(1400);
  });

  it('exposes a zero pool only when the Nightguard flag is present and never treats bare Darkness as a shield', () => {
    expect(defence(emptyBuild(), [mod('PlayerHasNightguard', true, 'FLAG')]).darkness).toBe(0);
    expect(defence(emptyBuild(), [mod('Darkness', 100)])).not.toHaveProperty('darkness');
    expect(defence(emptyBuild(), [mod('PlayerHasNightguard', true, 'FLAG'), mod('Nightguard', -100)]).darkness).toBe(0);
  });

  it('keeps existing PoE 2 output identical when there is no Nightguard ability flag', () => {
    const build = emptyBuild();
    expect(defence(build, [mod('Darkness', 50, 'BASE')])).toEqual(defence(build));
    expect(defence(build, [mod('Darkness', 50, 'INC')])).toEqual(defence(build));
    expect(defence(build)).not.toHaveProperty('darkness');
  });

  it('ignores all Darkness modifiers and the flag in PoE 1', () => {
    const build = emptyBuild('poe1');
    expect(defence(build, [mod('Darkness', 1000), mod('PlayerHasDarkness', true, 'FLAG')])).toEqual(defence(build));
  });

  it.each(['flag', 'override'])('keeps unreserved Spirit at zero with active reservations and a %s', mode => {
    const build = emptyBuild();
    build.skills = [{ id: 'spirit', label: 'Synthetic', enabled: true, gems: [
      { instanceId: 'spirit', gemId: 'darkness_spirit', enabled: true, level: 1, quality: 0, spiritReservationOverride: 30 },
    ] }];
    const result = defence(build, [mode === 'flag' ? mod('ZeroSpirit', true, 'FLAG') : mod('Spirit', 0, 'OVERRIDE')]);
    expect(result.spirit).toBe(0);
    expect(result.spiritUnreserved).toBe(0);
    expect(result.spiritReserved).toBe(0);
    expect(result.spiritReservations?.some(entry => entry.reserved > 0)).toBe(true);
  });
});

beforeAll(() => {
  for (const game of ['poe1', 'poe2'] as const) {
    registerGemsData(game, { game, count: 3, gems: [
      { id: 'darkness_double', en: 'Synthetic simultaneous attack', cat: 'active', color: 'red',
        tags: ['attack', 'melee'], stypes: ['Attack', 'Melee'], am: 100, sdata: { doubleHitsWhenDualWielding: true } },
      { id: 'darkness_alternating', en: 'Synthetic alternating attack', cat: 'active', color: 'red',
        tags: ['attack', 'melee'], stypes: ['Attack', 'Melee'], am: 100 },
      { id: 'darkness_spirit', en: 'Synthetic Spirit buff', cat: 'active', color: 'red',
        tags: ['buff', 'persistent'], stypes: ['Buff', 'Persistent', 'HasReservation'], sr: 30 },
    ] });
  }
});

function attackBuild(game: GameId, simultaneous: boolean, mainAps: number, offAps: number) {
  const build = emptyBuild(game);
  const weapon = (id: string, slotType: Item['slotType'], aps: number): Item => ({
    id, name: 'Synthetic Mace', baseName: 'Synthetic Mace', rarity: 'RARE', slotType,
    quality: 0, implicits: [], explicits: [],
    weaponStats: { weaponType: 'Mace', twoHanded: false, physicalMin: 100, physicalMax: 100, attacksPerSecond: aps, critChance: 0 },
  });
  build.items = { main: weapon('main', 'Weapon 1', mainAps), off: weapon('off', 'Weapon 2', offAps) };
  build.equipped = { 'Weapon 1': 'main', 'Weapon 2': 'off' };
  build.skills = [{ id: 'main', label: 'Synthetic', enabled: true, gems: [
    { instanceId: 'active', gemId: simultaneous ? 'darkness_double' : 'darkness_alternating', level: 1, quality: 0, enabled: true },
  ] }];
  build.mainSkillGroupId = 'main';
  return build;
}

describe('PoE 2 1.0 simultaneous dual-wield cadence', () => {
  it.each([[1.2, 1.8], [1, 2], [2, 1], [1.5, 1.5]])('averages %s and %s weapon APS arithmetically', (main, off) => {
    expect(calculateBuild(attackBuild('poe2', true, main, off)).offence.speed).toBe((main + off) / 2);
  });

  it('preserves alternating PoE 2 harmonic cadence', () => {
    expect(calculateBuild(attackBuild('poe2', false, 1.2, 1.8)).offence.speed).toBe(1.44);
  });

  it.each([false, true])('preserves PoE 1 dual-wield cadence (simultaneous: %s)', simultaneous => {
    // PoE 1 also retains its inherent 10% more dual-wield attack speed.
    expect(calculateBuild(attackBuild('poe1', simultaneous, 1.2, 1.8)).offence.speed).toBe(1.58);
  });
});

function minionCrit(lucky: boolean, isSpell = false, game: GameId = 'poe2', override?: number) {
  const minionDb = new ModDB();
  minionDb.addMods([mod('CritChance', 200, 'INC'), ...(lucky ? [mod('CritChanceIsLucky', true, 'FLAG')] : []),
    ...(override === undefined ? [] : [mod('CritChance', override, 'OVERRIDE')])]);
  const enemyDb = new ModDB();
  enemyDb.addMod(mod('SelfCritChance', 10));
  return computeMinionGroupOffence({ game, minionDb, enemyDb,
    minionBase: { physicalMin: 100, physicalMax: 100, attacksPerSecond: 1, critChance: 7, critMultiplier: 200,
      ...(isSpell ? { isSpell: true, castTime: 1 } : {}) },
    enemyConfig: { enemyEvasion: 1e12 },
  }).perMinion;
}

describe('PoE 2 minion accuracy before lucky critical rolls', () => {
  it('rolls lucky on (7% * 3 + 10%) * 5% accuracy to yield 3.08% crit', () => {
    const result = minionCrit(true);
    expect(result.hitChance).toBe(5);
    expect(result.critChance).toBe(3.08);
    expect(result.critChance).toBeCloseTo((1 - (1 - 0.31 * 0.05) ** 2) * 100, 2);
  });

  it('keeps ordinary accuracy-confirmed crit unchanged', () => {
    expect(minionCrit(false).critChance).toBe(1.55);
  });

  it('keeps spell crit independent of enemy evasion', () => {
    const result = minionCrit(true, true);
    expect(result.hitChance).toBe(100);
    expect(result.critChance).toBe(52.39);
  });

  it('preserves guaranteed crit overrides despite low accuracy', () => {
    expect(minionCrit(true, false, 'poe2', 100).critChance).toBe(100);
  });

  it('keeps PoE 1 minion crit unchanged', () => {
    expect(minionCrit(true, false, 'poe1').critChance).toBe(minionCrit(false, false, 'poe1').critChance);
  });
});

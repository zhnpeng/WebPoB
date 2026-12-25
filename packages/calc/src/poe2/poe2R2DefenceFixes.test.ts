import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, BuildConfig, Mod } from '@webpob/core';
import {
  createEmptyBuild,
  registerGemsData,
  type CompactGemsPayload,
} from '@webpob/data';
import { runCalcDefence } from '../calcDefence.js';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';

const dataDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../apps/web/public/data',
);

beforeAll(() => {
  const poe2Gems = JSON.parse(
    fs.readFileSync(path.join(dataDir, 'poe2-gems.json'), 'utf8'),
  ) as CompactGemsPayload;
  registerGemsData('poe2', poe2Gems);
});

const mkMod = (
  name: string,
  type: Mod['type'],
  value: Mod['value'],
  tags?: Mod['tags'],
): Mod => ({
  name,
  type,
  value,
  flags: 0,
  keywordFlags: 0,
  source: 'Synthetic PoE2 R2 Defence Test',
  ...(tags ? { tags } : {}),
});

function makePoe2Build(opts: {
  level?: number;
  customMods?: string;
  rawInputs?: BuildConfig['rawInputs'];
  skills?: Build['skills'];
} = {}): Build {
  const build = createEmptyBuild('poe2');
  build.level = opts.level ?? 90;
  build.items = {};
  build.equipped = {};
  build.skills = opts.skills ?? [];
  build.tree = {
    ...build.tree,
    allocatedNodeIds: [],
    weaponSet1NodeIds: [],
    weaponSet2NodeIds: [],
    socketedJewels: {},
  };
  build.config = {
    ...build.config,
    customMods: opts.customMods ?? '',
    enemyIsBoss: 'None',
    enemyLevel: 80,
    usePowerCharges: false,
    useFrenzyCharges: false,
    useEnduranceCharges: false,
    powerCharges: 0,
    frenzyCharges: 0,
    enduranceCharges: 0,
    rage: 0,
    rawInputs: {
      enemyDamageType: 'Spell',
      enemyPhysicalDamage: 100,
      enemyFireDamage: 0,
      enemyColdDamage: 0,
      enemyLightningDamage: 0,
      enemyChaosDamage: 0,
      enemyCritChance: 0,
      ...opts.rawInputs,
    },
  };
  return build;
}

function evalDefence(
  build: Build,
  extraMods: Mod[] = [],
  setupFn?: (db: ReturnType<typeof runCalcSetup>['db']) => void,
) {
  const setup = runCalcSetup(build);
  if (extraMods.length > 0) {
    setup.db.addMods(extraMods);
  }
  setupFn?.(setup.db);
  return runCalcDefence(build, setup);
}

describe('PoE 2 R2 Defence: Nightguard all-or-nothing (C-02) & Darkness separation (F02 / C-06)', () => {
  const nightguardMods = (pool: number): Mod[] => [
    mkMod('PlayerHasNightguard', 'FLAG', true),
    mkMod('NightguardAbsorbsDamage', 'FLAG', true),
    mkMod('Nightguard', 'BASE', pool),
  ];

  it('C-02: enforces all-or-nothing Nightguard max hit when Life > Nightguard (Life ~1187, Nightguard 1000 -> maxHit ~1187, NOT 2187)', () => {
    const build = makePoe2Build({ level: 90 });
    const baseline = evalDefence(build).defence;
    const withNightguard = evalDefence(build, nightguardMods(1000)).defence;

    expect(withNightguard.darkness).toBe(1000);
    expect(withNightguard.life).toBe(baseline.life);
    expect(withNightguard.life).toBeGreaterThan(1000);
    // A hit larger than 1000 cannot be reserved into Nightguard at all, so single-hit max is max(Life, Nightguard) = Life.
    expect(withNightguard.maxPhysHitTaken).toBe(baseline.life);
    expect(withNightguard.maxPhysHitTaken).not.toBeCloseTo(baseline.life + 1000, -1);
  });

  it('C-02: raises single-hit max hit to Nightguard pool when Nightguard > Life (Life=500, Nightguard=1000 -> maxHit=1000)', () => {
    const build = makePoe2Build({ level: 1 });
    const setLife500 = [mkMod('Life', 'OVERRIDE', 500)];
    const baseline = evalDefence(build, setLife500).defence;
    expect(baseline.life).toBe(500);
    expect(baseline.maxPhysHitTaken).toBe(500);

    const withNightguard = evalDefence(build, [...setLife500, ...nightguardMods(1000)]).defence;
    expect(withNightguard.darkness).toBe(1000);
    expect(withNightguard.maxPhysHitTaken).toBe(1000);

    // Scaling Nightguard via INC/MORE shifts both the reported pool and max-hit boundary.
    const scaled = evalDefence(build, [
      ...setLife500,
      ...nightguardMods(1000),
      mkMod('Nightguard', 'INC', 20),
    ]).defence;
    expect(scaled.darkness).toBe(1200);
    expect(scaled.maxPhysHitTaken).toBe(1200);
  });

  it('C-02: applies ES + Chaos 2x ES + MoM ordering before Nightguard reservation', () => {
    // 1. ES + Life vs Nightguard: max(Life + ES, Nightguard)
    const build = makePoe2Build({ level: 1 });
    const esBelow = evalDefence(build, [
      mkMod('Life', 'OVERRIDE', 500),
      mkMod('EnergyShield', 'BASE', 400),
      ...nightguardMods(1000),
    ]).defence;
    expect(esBelow.energyShield).toBe(400);
    expect(esBelow.maxPhysHitTaken).toBe(1000);

    const esAbove = evalDefence(build, [
      mkMod('Life', 'OVERRIDE', 1000),
      mkMod('EnergyShield', 'BASE', 400),
      ...nightguardMods(1000),
    ]).defence;
    expect(esAbove.maxPhysHitTaken).toBe(1400);

    // 2. PoE 2 Chaos deals 2x damage to ES: ES=200 absorbs 100 chaos (losing 200 ES), + 800 Life loss = 1000 Nightguard.
    const chaosCase = evalDefence(build, [
      mkMod('Life', 'OVERRIDE', 100),
      mkMod('EnergyShield', 'BASE', 200),
      mkMod('ChaosResist', 'OVERRIDE', 0),
      ...nightguardMods(1000),
    ]).defence;
    expect(chaosCase.maxChaosHitTaken).toBe(900);

    // 3. MoM (50%) pays Mana before Life loss, so qualifying Life loss = hit * 0.5.
    // Life=500, Mana=1000, MoM=50%, Nightguard=800 -> hit 1600 loses 800 Mana + 800 Nightguard -> maxPhysHitTaken=1600.
    const momSmallLife = evalDefence(build, [
      mkMod('Life', 'OVERRIDE', 500),
      mkMod('Mana', 'OVERRIDE', 1000),
      mkMod('DamageTakenFromManaBeforeLife', 'BASE', 50),
      ...nightguardMods(800),
    ]).defence;
    expect(momSmallLife.maxPhysHitTaken).toBe(1600);

    // Life=1000, Mana=1000, MoM=50%, Nightguard=800 -> max hit is 2000 (1000 Mana + 1000 Life), NOT 2800.
    const momLargeLife = evalDefence(build, [
      mkMod('Life', 'OVERRIDE', 1000),
      mkMod('Mana', 'OVERRIDE', 1000),
      mkMod('DamageTakenFromManaBeforeLife', 'BASE', 50),
      ...nightguardMods(800),
    ]).defence;
    expect(momLargeLife.maxPhysHitTaken).toBe(2000);
  });

  it('C-02: repeated-hit EHP reserves whole hits only and leaves unreservable Nightguard unused', () => {
    // 400 damage hits vs Life=1000, Nightguard=1000:
    // Hit 1 (400) -> NG 600; Hit 2 (400) -> NG 200; Hits 3..5 -> NG cannot reserve 400 (0 reserved),
    // Life takes 400, 400, 200 -> 4.5 hits => EHP = 1800 (NOT 2000!).
    const smallHitsBuild = makePoe2Build({
      level: 1,
      rawInputs: { enemyPhysicalDamage: 400, enemyCritChance: 0 },
    });
    const smallHits = evalDefence(smallHitsBuild, [
      mkMod('Life', 'OVERRIDE', 1000),
      ...nightguardMods(1000),
    ]).defence;
    expect(smallHits.effectiveHitPool).toBe(1800);

    // 1100 damage hits vs Life=1000, Nightguard=1000:
    // Every hit exceeds remaining Nightguard, so Nightguard reserves 0 and adds 0 EHP (EHP = 1000).
    const largeHitsBuild = makePoe2Build({
      level: 1,
      rawInputs: { enemyPhysicalDamage: 1100, enemyCritChance: 0 },
    });
    const largeHits = evalDefence(largeHitsBuild, [
      mkMod('Life', 'OVERRIDE', 1000),
      ...nightguardMods(1000),
    ]).defence;
    expect(largeHits.effectiveHitPool).toBe(1000);
  });

  it('F02 / C-06: bare Maximum Darkness does NOT grant absorption, defence.darkness, or increase Nightguard', () => {
    const build = makePoe2Build({ level: 90 });
    const baseline = evalDefence(build).defence;
    const bareDarkness = evalDefence(build, [mkMod('Darkness', 'BASE', 5)]).defence;

    expect(bareDarkness.darkness).toBeUndefined();
    expect(bareDarkness.maxPhysHitTaken).toBe(baseline.maxPhysHitTaken);
    expect(bareDarkness.maxChaosHitTaken).toBe(baseline.maxChaosHitTaken);
    expect(bareDarkness.effectiveHitPool).toBe(baseline.effectiveHitPool);

    // Unrelated Darkness mods must not inflate Nightguard.
    const nightguardPlusDarkness = evalDefence(build, [
      ...nightguardMods(1000),
      mkMod('Darkness', 'BASE', 3),
    ]).defence;
    expect(nightguardPlusDarkness.darkness).toBe(1000);
  });

  const barePools = [
    mkMod('Life', 'OVERRIDE', 1000),
    mkMod('EnergyShield', 'OVERRIDE', 0),
    mkMod('Armour', 'OVERRIDE', 0),
    mkMod('Evasion', 'OVERRIDE', 0),
  ];
  const ehp = (hit: number, pool: number, mods: Mod[] = [], rawInputs: BuildConfig['rawInputs'] = {}) =>
    evalDefence(makePoe2Build({ level: 1, rawInputs: { enemyPhysicalDamage: hit, ...rawInputs } }),
      [...barePools, ...mods, ...(pool > 0 ? nightguardMods(pool) : [])]).defence.effectiveHitPool;

  it('R2-Rev3-01: 50% full spell block cannot turn an oversized 1100 hit into a reservable 550 hit', () => {
    const block = [mkMod('BlockChance', 'BASE', 50)];
    expect(ehp(1100, 0, block)).toBe(2000);
    expect(ehp(1100, 1000, block)).toBe(ehp(1100, 0, block));
    expect(ehp(1000, 1000, block)).toBe(4000);
  });

  it('R2-Rev3-01: whole reservable hits scale by damaging-event probability without stranding reservation', () => {
    const block = [mkMod('BlockChance', 'BASE', 50)];
    expect([0, 500, 1000, 1500].map(pool => ehp(500, pool, block))).toEqual([2000, 3000, 4000, 5000]);
    expect(ehp(100, 250)).toBe(1200);
    expect(ehp(500, 1000, [mkMod('AvoidPhysicalDamageChance', 'BASE', 50)])).toBe(4000);
    expect(ehp(1100, 1000, [mkMod('AvoidPhysicalDamageChance', 'BASE', 50)])).toBe(2000);
  });

  it('R2-Rev3-01: reserves non-crits independently of oversized crits and respects crit-specific damage taken', () => {
    const crit = { enemyCritChance: 50, enemyCritDamage: 100 };
    expect(ehp(800, 1000, [], crit)).toBeGreaterThan(ehp(800, 0, [], crit));
    expect(ehp(800, 1000, [], crit)).toBeLessThan(ehp(800, 2400, [], crit));
    expect(ehp(1100, 1000, [], crit)).toBe(ehp(1100, 0, [], crit));
    const reducedNonCrit = [mkMod('NonCriticalStrikeDamageTaken', 'MORE', -50)];
    expect(ehp(1100, 1000, reducedNonCrit, crit)).toBeGreaterThan(ehp(1100, 0, reducedNonCrit, crit));
    // Even with no extra enemy crit multiplier, crit/non-crit taken modifiers
    // can leave two distinct outcomes on opposite sides of the threshold.
    const critTaken = [mkMod('CriticalStrikeDamageTaken', 'MORE', 100)];
    expect(ehp(800, 1000, critTaken, { ...crit, enemyCritDamage: 0 }))
      .toBeGreaterThan(ehp(800, 0, critTaken, { ...crit, enemyCritDamage: 0 }));
    expect(ehp(800, 1000, [], { ...crit, enemyCritChance: 100 }))
      .toBe(ehp(800, 0, [], { ...crit, enemyCritChance: 100 }));
  });

  it.each([
    ['partial block', [mkMod('BlockChance', 'BASE', 50), mkMod('DamageTakenFromBlockedHits', 'BASE', 60)], 1800, 1500],
    ['deflection', [mkMod('DeflectionRating', 'BASE', 1000)], 1800, 1500],
  ] as const)('R2-Rev3-01: %s checks each actual post-mitigation outcome', (_, mods, oversized, reservable) => {
    expect(ehp(oversized, 1000, [...mods])).toBe(ehp(oversized, 0, [...mods]));
    expect(ehp(reservable, 1000, [...mods])).toBeGreaterThan(ehp(reservable, 0, [...mods]));
  });

  it('R2-Rev3-01: suppression branches use their whole hit size when enabled by the ruleset', () => {
    // Current PoE 2 disables suppression. Enable it only in this synthetic
    // setup to cover the shared outcome branch without changing game rules.
    const suppressedEhp = (hit: number, pool: number) => {
      const build = makePoe2Build({ level: 1, rawInputs: { enemyPhysicalDamage: hit } });
      const setup = runCalcSetup(build);
      setup.ruleset = { ...setup.ruleset, supportsSpellSuppression: true };
      setup.db.addMods([...barePools, mkMod('SpellSuppressionChance', 'BASE', 50),
        ...(pool > 0 ? nightguardMods(pool) : [])]);
      return runCalcDefence(build, setup).defence.effectiveHitPool;
    };
    expect(suppressedEhp(2100, 1000)).toBe(suppressedEhp(2100, 0));
    expect(suppressedEhp(1600, 1000)).toBeGreaterThan(suppressedEhp(1600, 0));
  });

  it('R2-Rev3-01: a probabilistic reservable non-crit consumes one whole 800 reservation', () => {
    const build = makePoe2Build({ level: 1,
      rawInputs: { enemyPhysicalDamage: 800, enemyCritChance: 50, enemyCritDamage: 100 } });
    const result = evalDefence(build, [...barePools.filter(mod => mod.name !== 'Life'),
      mkMod('Life', 'OVERRIDE', 100000), ...nightguardMods(1000)]).defence;
    // Across many hits the one reservable 800 hit is encountered with probability
    // approaching 1. Subtracting 0.5 * 800 from one averaged NG balance would
    // strand 600 NG and produce 66933 instead of 67200.
    expect(result.effectiveHitPool).toBe(67200);
  });

  it('R2-Rev3-01: zero-damage block outcomes retain recovery without spending Nightguard', () => {
    const block = [mkMod('BlockChance', 'BASE', 50)];
    const recovery = [...block, mkMod('LifeOnBlock', 'BASE', 100)];
    expect(ehp(1100, 1000, recovery)).toBe(ehp(1100, 0, recovery));
    expect(ehp(500, 1000, recovery)).toBeGreaterThan(ehp(500, 1000, block));
    expect(ehp(500, 1000, recovery)).toBe(ehp(500, 1000, recovery));
    expect(Number.isFinite(ehp(500, 1000, recovery))).toBe(true);
    expect(Number.isFinite(ehp(500, 1000, [mkMod('BlockChance', 'BASE', 37),
      mkMod('MissingLifeBeforeEnemyHit', 'BASE', 150)]))).toBe(true);
  });

  it('R2-Rev3-01: mixed type avoidance preserves the non-avoided components of a hit', () => {
    const rawInputs = { enemyPhysicalDamage: 600, enemyFireDamage: 600 };
    const mods = [mkMod('FireResist', 'OVERRIDE', 0), mkMod('AvoidPhysicalDamageChance', 'BASE', 50)];
    expect(ehp(600, 1000, mods, rawInputs)).toBeGreaterThan(ehp(600, 0, mods, rawInputs));
    expect(ehp(600, 500, mods, rawInputs)).toBe(ehp(600, 0, mods, rawInputs));
  });

  it('R2-Closure3-01: whole-hit reservation retains Mana payment and later post-ES Chaos reservations with block & mixed outcomes', () => {
    const block = [mkMod('BlockChance', 'BASE', 50)];
    expect(ehp(500, 250, [...block, mkMod('Mana', 'OVERRIDE', 1000),
      mkMod('DamageTakenFromManaBeforeLife', 'BASE', 50)])).toBe(4500);

    // Single-damaging-outcome Chaos + ES + 50% block:
    // First 5 hits lose 200 ES each (> 100 NG), 6th hit loses 100 Life and reserves 100 NG, then 10 hits kill 1000 Life -> 16 * 2 * 100 = 3200.
    const chaosBuild = makePoe2Build({ level: 1, rawInputs: { enemyPhysicalDamage: 0, enemyChaosDamage: 100 } });
    const baseChaosMods = [...barePools.filter(mod => mod.name !== 'EnergyShield'),
      mkMod('EnergyShield', 'OVERRIDE', 1000), mkMod('ChaosResist', 'OVERRIDE', 0)];
    expect(evalDefence(chaosBuild, baseChaosMods).defence.effectiveHitPool).toBe(1500);
    expect(evalDefence(chaosBuild, [...baseChaosMods, ...nightguardMods(100)]).defence.effectiveHitPool).toBe(1600);
    expect(evalDefence(chaosBuild, [...baseChaosMods, ...block]).defence.effectiveHitPool).toBe(3000);
    expect(evalDefence(chaosBuild, [...baseChaosMods, ...block, ...nightguardMods(100)]).defence.effectiveHitPool).toBe(3200);

    // Mixed-outcome (50% crit) Chaos + ES + 50% block:
    // Neither non-crit (200 ES) nor crit (400 ES) fits in 100 NG initially,
    // but once ES depletes the 100-Chaos non-crit becomes reservable and raises EHP over the no-Nightguard control.
    const critChaosBuild = makePoe2Build({
      level: 1,
      rawInputs: { enemyPhysicalDamage: 0, enemyChaosDamage: 100, enemyCritChance: 50, enemyCritDamage: 100 },
    });
    const critChaosNoNg = evalDefence(critChaosBuild, [...baseChaosMods, ...block]).defence.effectiveHitPool;
    const critChaosWithNg = evalDefence(critChaosBuild, [...baseChaosMods, ...block, ...nightguardMods(100)]).defence.effectiveHitPool;
    expect(critChaosWithNg).toBeGreaterThan(critChaosNoNg);
  });

  it('R2-Closure3-02: armour + partial crit stays strictly monotonic across Nightguard threshold crossings (0 / 99 / 100 / 363 / 364)', () => {
    const build = makePoe2Build({
      level: 1,
      rawInputs: { enemyPhysicalDamage: 1000, enemyCritChance: 50, enemyCritDamage: 100 },
    });
    const baseMods = [
      mkMod('Life', 'OVERRIDE', 2000),
      mkMod('EnergyShield', 'OVERRIDE', 0),
      mkMod('Armour', 'OVERRIDE', 90000),
      mkMod('Evasion', 'OVERRIDE', 0),
    ];
    const ehp0 = evalDefence(build, baseMods).defence.effectiveHitPool;
    const ehp99 = evalDefence(build, [...baseMods, ...nightguardMods(99)]).defence.effectiveHitPool;
    const ehp100 = evalDefence(build, [...baseMods, ...nightguardMods(100)]).defence.effectiveHitPool;
    const ehp363 = evalDefence(build, [...baseMods, ...nightguardMods(363)]).defence.effectiveHitPool;
    const ehp364 = evalDefence(build, [...baseMods, ...nightguardMods(364)]).defence.effectiveHitPool;

    expect(ehp0).toBe(9333);
    expect(ehp99).toBe(9333);
    expect(ehp100).toBeGreaterThan(ehp99);
    expect(ehp363).toBeGreaterThan(ehp100);
    expect(ehp364).toBeGreaterThan(ehp363);
  });

  it('R2-Rev3-01: combined probabilistic branches remain deterministic and finite with a large pool', () => {
    const mods = [mkMod('BlockChance', 'BASE', 50), mkMod('DamageTakenFromBlockedHits', 'BASE', 65),
      mkMod('DeflectionRating', 'BASE', 1000), mkMod('AvoidPhysicalDamageChance', 'BASE', 37),
      mkMod('AvoidFireDamageChance', 'BASE', 29), mkMod('FireResist', 'OVERRIDE', 0)];
    const input = { enemyFireDamage: 1.23, enemyCritChance: 43, enemyCritDamage: 91 };
    const result = ehp(1.01, 10000, mods, input);
    expect(Number.isFinite(result)).toBe(true);
    expect(result).toBeGreaterThan(ehp(1.01, 0, mods, input));
    expect(result).toBe(ehp(1.01, 10000, mods, input));
  });

  it('R2-Rev3-01: Nightguard flags cannot change PoE 1 block, recovery, max hit, or EHP', () => {
    const build = makePoe2Build({ level: 1, rawInputs: { enemyPhysicalDamage: 1100 } });
    build.game = 'poe1';
    const mods = [...barePools, mkMod('SpellBlockChance', 'BASE', 50)];
    for (const recovery of [[], [mkMod('LifeOnBlock', 'BASE', 100)]]) {
      expect(evalDefence(build, [...mods, ...recovery, ...nightguardMods(1000)]).defence)
        .toEqual(evalDefence(build, [...mods, ...recovery]).defence);
    }
  });

  it('F02 / C-06: preserves legacy DarknessAbsorbsDamage absorption when explicitly flagged', () => {
    const build = makePoe2Build({ level: 1 });
    const legacy = evalDefence(build, [
      mkMod('Life', 'OVERRIDE', 1000),
      mkMod('DarknessAbsorbsDamage', 'FLAG', true),
      mkMod('Darkness', 'BASE', 600),
    ]).defence;

    expect(legacy.darkness).toBe(600);
    expect(legacy.maxPhysHitTaken).toBe(1600);
  });
});

describe('PoE 2 R2 Defence: Runic Ward / Cadigan Forge consumer (F01)', () => {
  it('F01: canonical Ward BASE flows into defence.ward, scales with Ward INC, and raises max hit / EHP', () => {
    const build = makePoe2Build({ level: 1 });
    const baseline = evalDefence(build, [mkMod('Life', 'OVERRIDE', 1000)]).defence;
    const withWard = evalDefence(build, [
      mkMod('Life', 'OVERRIDE', 1000),
      mkMod('Ward', 'BASE', 80),
      mkMod('Ward', 'INC', 25),
    ]).defence;

    expect(baseline.ward).toBeUndefined();
    expect(withWard.ward).toBe(100);
    expect(withWard.maxPhysHitTaken).toBe(baseline.maxPhysHitTaken + 100);
    expect(withWard.effectiveHitPool).toBeGreaterThan(baseline.effectiveHitPool);
  });
});

describe('PoE 2 R2 Defence: Perfect Crime Shade mitigation guard (F06)', () => {
  it('F06: does NOT grant free 20% Shade mitigation when no active Shade exists (even with Scapegoat socketed)', () => {
    const build = makePoe2Build({
      level: 90,
      skills: [
        {
          id: 'scapegoat-group',
          label: 'Scapegoat',
          enabled: true,
          gems: [
            {
              instanceId: 'scapegoat-gem',
              gemId: 'poe2_scapegoat',
              level: 20,
              quality: 0,
              enabled: true,
            },
          ],
        },
      ],
    });
    const baseline = evalDefence(build).defence;
    const perfectCrimeNoShade = evalDefence(build, [
      mkMod('DamageTakenFromNearestShadeBeforeLife', 'BASE', 20),
    ]).defence;

    expect(perfectCrimeNoShade.maxPhysHitTaken).toBe(baseline.maxPhysHitTaken);
    expect(perfectCrimeNoShade.maxChaosHitTaken).toBe(baseline.maxChaosHitTaken);
    expect(perfectCrimeNoShade.effectiveHitPool).toBe(baseline.effectiveHitPool);
  });

  it('F06: applies 20% Shade transfer when HasActiveShade condition or a Shade-creating skill is active', () => {
    const baseBuild = makePoe2Build({ level: 1 });
    const baseline = evalDefence(baseBuild, [mkMod('Life', 'OVERRIDE', 1000)]).defence;

    // 1. Explicit condition on ModDB
    const viaCondition = evalDefence(
      baseBuild,
      [
        mkMod('Life', 'OVERRIDE', 1000),
        mkMod('DamageTakenFromNearestShadeBeforeLife', 'BASE', 20),
      ],
      (db) => db.setCondition('HasActiveShade', true),
    ).defence;
    expect(viaCondition.maxPhysHitTaken).toBe(1250);
    expect(viaCondition.effectiveHitPool / baseline.effectiveHitPool).toBeCloseTo(1.25, 2);

    // 2. Explicit rawInputs flag
    const viaRawInput = evalDefence(
      makePoe2Build({ level: 1, rawInputs: { conditionHasActiveShade: true } }),
      [
        mkMod('Life', 'OVERRIDE', 1000),
        mkMod('DamageTakenFromNearestShadeBeforeLife', 'BASE', 20),
      ],
    ).defence;
    expect(viaRawInput.maxPhysHitTaken).toBe(1250);

    // 3. Configured enabled Shade-creating skill (Shroud has SkillType CreatesShades)
    const shadeSkillBuild = makePoe2Build({
      level: 1,
      skills: [
        {
          id: 'shade-group',
          label: 'Shroud',
          enabled: true,
          gems: [
            {
              instanceId: 'shroud-gem',
              gemId: 'poe2_shroud',
              level: 20,
              quality: 0,
              enabled: true,
            },
          ],
        },
      ],
    });
    const viaSkill = evalDefence(shadeSkillBuild, [
      mkMod('Life', 'OVERRIDE', 1000),
      mkMod('DamageTakenFromNearestShadeBeforeLife', 'BASE', 20),
    ]).defence;
    expect(viaSkill.maxPhysHitTaken).toBe(1250);

    // 4. Explicit false disables Shade mitigation even if a Shade skill is socketed.
    shadeSkillBuild.config.rawInputs = {
      ...shadeSkillBuild.config.rawInputs,
      conditionHasActiveShade: false,
    };
    const explicitlyOff = evalDefence(shadeSkillBuild, [
      mkMod('Life', 'OVERRIDE', 1000),
      mkMod('DamageTakenFromNearestShadeBeforeLife', 'BASE', 20),
    ]).defence;
    expect(explicitlyOff.maxPhysHitTaken).toBe(1000);
  });
});

describe('PoE 2 R2 Defence: Defensive Thresholds (C-03)', () => {
  it('C-03: computes baseline Stun, Ailment, and Freeze thresholds for PoE 2 and omits them for PoE 1', () => {
    const poe2Build = makePoe2Build({ level: 90 });
    const poe2Def = calculateBuild(poe2Build).defence;
    expect(poe2Def.stunThreshold).toBe(poe2Def.life);
    expect(poe2Def.ailmentThreshold).toBe(Math.ceil(poe2Def.life * 0.5));
    expect(poe2Def.freezeThreshold).toBe(Math.ceil(poe2Def.life * 0.5));

    const poe1Build = createEmptyBuild('poe1');
    const poe1Def = calculateBuild(poe1Build).defence;
    expect(poe1Def.stunThreshold).toBeUndefined();
    expect(poe1Def.ailmentThreshold).toBeUndefined();
    expect(poe1Def.freezeThreshold).toBeUndefined();
  });

  it('C-03: applies ES-to-threshold additions, Armour-to-Stun, INC/MORE scaling, and Indomitable Will Mana substitution', () => {
    const build = makePoe2Build({
      level: 1,
      customMods: [
        '+1000 to maximum Energy Shield',
        'Add 100% of maximum Energy Shield to your Stun Threshold',
        'Add 100% of maximum Energy Shield to your Ailment Threshold',
        'Gain additional Freeze Threshold equal to 50% of maximum Energy Shield',
      ].join('\n'),
    });
    const res = evalDefence(build, [
      mkMod('Life', 'OVERRIDE', 1000),
      mkMod('Armour', 'BASE', 500),
      mkMod('StunThresholdFromArmourPct', 'BASE', 30),
      mkMod('StunThreshold', 'INC', 20),
      mkMod('AilmentThreshold', 'INC', 25),
      mkMod('FreezeThreshold', 'INC', 25),
    ]).defence;

    // Stun: (1000 life + 1000 ES + 150 armour) * 1.2 = 2580
    expect(res.stunThreshold).toBe(2580);
    // Ailment: (500 base + 1000 ES) * 1.25 = 1875
    expect(res.ailmentThreshold).toBe(1875);
    // Freeze inherits AilmentThreshold BASE & INC plus FreezeThreshold BASE & INC:
    // (500 base + 1000 Ailment ES + 500 Freeze ES) * (1 + (25 + 25)/100) = 2000 * 1.5 = 3000
    expect(res.freezeThreshold).toBe(3000);

    // EsThresholdUsesManaInstead swaps ES -> Mana on StunThreshold & AilmentThreshold only (Freeze stays on ES).
    const swapped = evalDefence(build, [
      mkMod('Life', 'OVERRIDE', 1000),
      mkMod('Mana', 'OVERRIDE', 400),
      mkMod('EsThresholdUsesManaInstead', 'FLAG', true),
    ]).defence;
    // Stun: 1000 life + 400 mana = 1400
    expect(swapped.stunThreshold).toBe(1400);
    // Ailment: 500 base + 400 mana = 900
    expect(swapped.ailmentThreshold).toBe(900);
    // Freeze: 500 base + 400 ailment(mana) + 500 freeze(ES) = 1400
    expect(swapped.freezeThreshold).toBe(1400);
  });

  it('sums Energy Shield percentages before flooring once, even under CI (#2993)', () => {
    const base = makePoe2Build({ level: 1, customMods: [
      '+101 to maximum Energy Shield',
      'Add 8% of maximum Energy Shield to your Ailment Threshold',
      'Add 12% of maximum Energy Shield to your Ailment Threshold',
    ].join('\n') });
    const def = evalDefence(base).defence;
    expect(def).toMatchObject({ life: 65, energyShield: 101, ailmentThreshold: 53 });
    const ci = makePoe2Build({ level: 1, customMods: [
      '+1000 to maximum Energy Shield',
      'Add 20% of maximum Energy Shield to your Ailment Threshold',
      '100% increased Ailment Threshold',
    ].join('\n') });
    const result = evalDefence(ci, [mkMod('Life', 'BASE', 177), mkMod('ChaosInoculation', 'FLAG', true),
      mkMod('Life', 'OVERRIDE', 1)]).defence;
    expect(result).toMatchObject({ life: 1, stunThreshold: 251, ailmentThreshold: 652 });
  });

  it('C-03: handles Chaos Inoculation pre-CI base life and ES-based Stun Threshold keystone', () => {
    const build = makePoe2Build({ level: 1 });
    const ci = evalDefence(build, [
      mkMod('ChaosInoculation', 'FLAG', true),
      mkMod('Life', 'OVERRIDE', 1),
      mkMod('EnergyShield', 'BASE', 1000),
      mkMod('AilmentThreshold', 'BASE', 1, [
        { type: 'PercentStat', stat: 'EnergyShield', percent: 50 },
      ]),
    ]);
    // Include all scaled Life and flat LifeTotal before the CI override.
    expect(ci.defence.life).toBe(1);
    expect(ci.defence.stunThreshold).toBe(65);
    expect(ci.defence.ailmentThreshold).toBe(533);

    const esBasedStun = evalDefence(build, [
      mkMod('Life', 'OVERRIDE', 1000),
      mkMod('EnergyShield', 'BASE', 2000),
      mkMod('StunThresholdBasedOnEnergyShieldInsteadOfLife', 'FLAG', true),
      mkMod('StunThresholdEnergyShieldPercent', 'BASE', 30),
    ]).defence;
    expect(esBasedStun.stunThreshold).toBe(600);
  });
});

describe('PoE 2 R2 Defence: Incoming Critical Damage (F07)', () => {
  const critRawInputs: BuildConfig['rawInputs'] = {
    enemyDamageType: 'Spell',
    enemyPhysicalDamage: 100,
    enemyFireDamage: 0,
    enemyColdDamage: 0,
    enemyLightningDamage: 0,
    enemyChaosDamage: 0,
    enemyCritChance: 100,
    enemyCritDamage: 100,
  };

  it('F07: handles negative INC reductions, positive INC increases (unclamped), Pain Attunement MORE +50%, and CritImmune', () => {
    const build = makePoe2Build({ level: 1, rawInputs: critRawInputs });
    const lifeMod = mkMod('Life', 'OVERRIDE', 1000);

    // Baseline: 100 phys hit * (1 + 1.0) = 200 dmg -> 5 hits -> EHP = 500
    const baseline = evalDefence(build, [lifeMod]).defence;
    expect(baseline.effectiveHitPool).toBe(500);

    // -15% incoming crit damage bonus (node 8509): 1 + 1.0 * 0.85 = 1.85 -> EHP = round(1000 / 1.85) = 541
    const reduced = evalDefence(build, [
      lifeMod,
      mkMod('CritExtraDamageTaken', 'INC', -15),
    ]).defence;
    expect(reduced.effectiveHitPool).toBe(Math.round(1000 / 1.85));

    // +50% increased incoming crit damage bonus (must NOT be clamped to 0!): 1 + 1.0 * 1.5 = 2.5 -> EHP = 400
    const increased = evalDefence(build, [
      lifeMod,
      mkMod('CritExtraDamageTaken', 'INC', 50),
    ]).defence;
    expect(increased.effectiveHitPool).toBe(400);

    // Pain Attunement: +50% more incoming crit damage bonus: 1 + 1.0 * 1.5 = 2.5 -> EHP = 400
    const painAttunement = evalDefence(build, [
      lifeMod,
      mkMod('CritExtraDamageTaken', 'MORE', 50),
    ]).defence;
    expect(painAttunement.effectiveHitPool).toBe(400);

    // Combined -15% INC and +50% MORE: 1 + 1.0 * 0.85 * 1.5 = 2.275 -> EHP = round(1000 / 2.275) = 440
    const combined = evalDefence(build, [
      lifeMod,
      mkMod('CritExtraDamageTaken', 'INC', -15),
      mkMod('CritExtraDamageTaken', 'MORE', 50),
    ]).defence;
    expect(combined.effectiveHitPool).toBe(Math.round(1000 / 2.275));

    // CritImmune / NoCritExtraDamage zeroes extra crit damage even with positive INC & MORE -> EHP = 1000
    const immune = evalDefence(build, [
      lifeMod,
      mkMod('CritExtraDamageTaken', 'INC', 50),
      mkMod('CritExtraDamageTaken', 'MORE', 50),
      mkMod('CritImmune', 'FLAG', true),
    ]).defence;
    expect(immune.effectiveHitPool).toBe(1000);
  });
});

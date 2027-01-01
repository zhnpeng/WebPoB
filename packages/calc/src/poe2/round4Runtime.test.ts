import { beforeAll, describe, expect, it } from 'vitest';
import { xmlToBuild } from '@webpob/codec';
import { getGemById } from '@webpob/data';
import { calculateBuild, computeGroupOffence, runCalcDefence, runCalcSetup } from '../index.js';
import { resolveActiveSkillPartAndStats } from '../multiPartAndMetaRuntime.js';
import { registerOracleData } from '../oracleTestFixtures.js';

// Keep the benchmark scripts outside the calculation package's declaration build.
const modulePath = '../../../../scripts/oracle-diff/src/poe2/round4Benchmarks.ts';
const { POE2_ROUND4_BENCHMARKS }: { POE2_ROUND4_BENCHMARKS: { id: string; xml: string }[] } = await import(modulePath);

beforeAll(registerOracleData);
const xml = (key: string) => POE2_ROUND4_BENCHMARKS.find(row => row.id === 'poe2_r4_' + key)!.xml;
const build = (key: string) => xmlToBuild(xml(key));

describe('PoE 2 action selection and timing', () => {
  it('keeps an edited primary stat set independent from saved secondary selections', () => {
    const b = build('bonestorm');
    const group = b.skills[0]!;
    const gem = group.gems[0]!;
    const def = getGemById('poe2', 'poe2_rollingslam')!;
    gem.gemId = def.id;
    gem.nameSpec = def.name.en;
    gem.skillIdAttr = 'RollingSlamPlayer';
    gem.statSetByEffect = { RollingSlamPlayer: 2, SecondaryPlayer: 3 };
    gem.statSetIndex = 2;
    expect(calculateBuild(b).offence.totalDps).toBeGreaterThan(0);
    gem.statSetIndex = 1;
    expect(calculateBuild(b).offence.totalDps).toBe(0);
    expect(resolveActiveSkillPartAndStats(def, gem, group, 20, { activeEffectId: 'SecondaryPlayer' }).partIndex).toBe(3);
    delete gem.statSetIndex;
    expect(resolveActiveSkillPartAndStats(def, gem, group, 20, { activeEffectId: 'RollingSlamPlayer' }).partIndex).toBe(2);
    delete gem.skillIdAttr;
    gem.statSetIndex = 1;
    const parts = [{ index: 1, name: 'Setup' }, { index: 2, name: 'Release',
      attack: true, area: true, projectile: true, attackDamageMultiplierPct: 200 }];
    expect(resolveActiveSkillPartAndStats({ ...def, id: 'test', parts }, gem, group, 20))
      .toMatchObject({ partIndex: 1, autoAdvancedPart: false, projectile: false, area: false, attack: false, hit: false });
  });

  it('allows a warcry hit to roll its own critical chance', () => {
    expect(calculateBuild(build('arctic_howl')).offence).toMatchObject({ critChance: 10, averageHit: 127.88 });
  });

  it('does not ignite from Decompose ground damage', () => {
    expect(calculateBuild(build('decompose')).offence).toMatchObject({ igniteDps: 0, totalDps: 659.2 });
  });

  it('retains fractional continuous mana rates and native life costs', () => {
    const fury = xmlToBuild(xml('arctic_howl').replace(/WolfArcticHowl/g, 'BearFuryOfTheMountain')
      .replace('Arctic Howl', 'Fury of the Mountain'));
    expect(calculateBuild(fury).offence).toMatchObject({ manaCost: 0, manaPerSecond: 49.95 });
    expect(calculateBuild(build('perfect_draw')).offence.lifeCost).toBe(7);
  });

  it('selects the Unearth cast before its minion action', () => {
    expect(calculateBuild(build('unearth')).offence).toMatchObject({ critChance: 15, speed: 1.05, totalDps: 45.1 });
  });

  it('uses the Bonestorm minimum cycle until channel time exceeds 300ms', () => {
    const b = build('bonestorm');
    expect(calculateBuild(b).offence.totalDps).toBe(141.65);
    b.skills[0]!.stageCount = 4;
    expect(calculateBuild(b).offence.totalDps).toBeCloseTo(339.96, 1);
  });

  it.each([['smithereens', 122.59], ['starfall', 274.36], ['kinetic_overload', 64.91], ['ruzhan', 251.45]] as const)(
    '%s shows damage per hit', (key, totalDps) => {
      const o = calculateBuild(build(key)).offence;
      expect(o).toMatchObject({ totalDps, showAverage: true });
      if (key === 'ruzhan') expect(o.igniteDps).toBe(7.92);
    });

  it('does not include legacy impale damage in a PoE 2 attack preview', () => {
    const b = build('smithereens');
    const gem = b.skills[0]!.gems[0]!;
    gem.gemId = 'poe2_triggeredimpalingbladeonstun';
    gem.nameSpec = 'Impaling Blade';
    gem.skillIdAttr = 'TriggeredImpalingBladeOnStunPlayer';
    const o = calculateBuild(b).offence;
    expect(o.totalDps).toBeGreaterThan(0);
    expect(o.impaleDps ?? 0).toBe(0);
  });

  it('retains the standalone Soul Extraction DoT when the hit preview is zero', () => {
    const b = build('soul_extraction');
    const s = runCalcSetup(b);
    const d = runCalcDefence(b, s);
    const result = computeGroupOffence(b, { playerDb: s.db, minionDb: s.auraMinionDb, enemyDb: s.auraEnemyDb },
      d.defence, b.skills[0], s.uniqueGearResult, s.activePower, [], s.preUniqueRes, d.postUniqueRes, s.expandPoe2LocalRunes);
    expect(result.fullDpsComponents?.spellDotDps).toBeCloseTo(151.6);
    expect(calculateBuild(b).offence).toMatchObject({ totalDps: 0, hitDps: 0, showAverage: true });
  });

  it('shows sustained damage for Queen’s Procession', () => {
    const o = calculateBuild(build('queens_procession')).offence;
    expect(o.showAverage).toBeFalsy();
    expect(o.totalDps).toBe(10.85);
  });
});

describe('PoE 2 equipment effects', () => {
  it('applies Intimidate once to spell hits even when configured explicitly', () => {
    const b = build('perfidy');
    expect(calculateBuild(b).offence.totalDps).toBe(97.2);
    b.config.rawInputs = { ...b.config.rawInputs, conditionEnemyIntimidated: true };
    expect(calculateBuild(b).offence.totalDps).toBe(97.2);
    b.config.rawInputs = undefined;
    b.config.enemyIntimidated = true;
    expect(calculateBuild(b).offence.totalDps).toBe(97.2);
    b.config.rawInputs = { conditionEnemyIntimidated: true };
    expect(calculateBuild(b).offence.totalDps).toBe(97.2);

    const plain = build('perfidy');
    plain.equipped = {};
    const baseDps = calculateBuild(plain).offence.totalDps;
    expect(baseDps).toBe(88.37);
    plain.config.customMods = '20% increased effect of Intimidate';
    plain.config.rawInputs = { conditionEnemyIntimidated: true };
    const scaledDps = calculateBuild(plain).offence.totalDps;
    expect(scaledDps).toBeGreaterThan(97.2);
    plain.config.enemyIntimidated = false;
    expect(calculateBuild(plain).offence.totalDps).toBe(88.37);

    b.config.customMods = '20% increased effect of Intimidate';
    b.config.rawInputs = { conditionEnemyIntimidated: true };
    b.config.enemyIntimidated = false;
    expect(calculateBuild(b).offence.totalDps).toBe(scaledDps);
  });

  it('gains armour before mana increases and reverses the blind penalty', () => {
    expect(calculateBuild(build('waveshaper')).defence.armour).toBe(706);
    expect(calculateBuild(build('acuity')).defence.evasion).toBe(595);
  });

  it.each([['thunderstep', 201], ['calgyra', 230]] as const)('scales the correct base for %s', (key, evasion) => {
    expect(calculateBuild(build(key)).defence.evasion).toBe(evasion);
  });

  it.each([['burden', 168.37], ['sire', 176.83]] as const)('deduplicates the granted Sigil of Power on %s', (key, dps) => {
    const b = build(key);
    const o = calculateBuild(b).offence;
    expect(o.totalDps).toBe(dps);
    if (key === 'burden') expect(o.lifeCost).toBe(56);
    b.skills.push({ id: 'sigil', label: 'Sigil', enabled: true, slot: 'Weapon 1', sourceItemId: b.equipped['Weapon 1'],
      gems: [{ instanceId: 'grant', gemId: 'poe2_sigilofpower', enabled: true, level: 10, quality: 0 }] });
    expect(calculateBuild(b).offence.totalDps).toBe(dps);
  });

  it('scales Hyena Cackle by actual minion presence including an explicit zero', () => {
    const b = build('hysseg');
    expect(calculateBuild(b).offence.totalDps).toBe(125.74);
    b.config.rawInputs = { multiplierSummonedMinion: 0 };
    expect(calculateBuild(b).offence.totalDps).toBe(88.37);
  });

  it('allows lightning to ignite through the granted Pinnacle of Power', () => {
    expect(calculateBuild(build('adonia')).offence.igniteDps).toBe(1.04);
  });
});

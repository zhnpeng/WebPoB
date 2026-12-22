import { describe, expect, it } from 'vitest';
import {
  buildEnemyHitConfigPatchFromPreset, findBossSkillPreset, type BuildConfig, type GameId, type Mod,
} from '@webpob/core';
import { createEmptyBuild, getRuleset } from '@webpob/data';
import { runCalcSetup } from './calcSetup.js';
import { runCalcDefence } from './calcDefence.js';

const mod = (name: string, value: number | boolean, type: Mod['type'] = 'BASE', source = name): Mod =>
  ({ name, value, type, source, flags: 0, keywordFlags: 0 });

const physical = (enemyPhysicalDamage: number) => ({
  enemyPhysicalDamage, enemyFireDamage: 0, enemyColdDamage: 0, enemyLightningDamage: 0, enemyChaosDamage: 0,
});

function simulate(game: GameId, config: Partial<BuildConfig>, mods: Mod[] = [], armourFormulaFactor?: number) {
  const build = createEmptyBuild(game);
  build.skills = [];
  build.tree.allocatedNodeIds = [];
  build.config = {
    ...build.config, enemyIsBoss: 'None', ...config,
    rawInputs: { enemyCritChance: 0, ...config.rawInputs },
  };
  const setup = runCalcSetup(build);
  setup.db.addMods([mod('Life', 4000, 'OVERRIDE'), ...mods]);
  const ruleset = armourFormulaFactor ? { ...setup.ruleset, armourFormulaFactor } : setup.ruleset;
  const defence = runCalcDefence(build, { ...setup, ruleset }).defence;
  return { defence, summary: defence.mitigationBreakdown! };
}

const preset = (id: string) => buildEnemyHitConfigPatchFromPreset(undefined, findBossSkillPreset('poe1', id)!);
const order = ['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos'];

describe('Incoming hit and per-type mitigation', () => {
  it('attributes Chieftain shifts, charge DR, additive taken and independent Taunt and Fortification', () => {
    const { summary, defence } = simulate('poe1', {
      rawInputs: physical(10000), useEnduranceCharges: true, enduranceCharges: 3, fortified: true,
    }, [
      mod('PhysicalDamageTakenAsFire', 40, 'BASE', 'Cloak'), mod('PhysTakenAsLightning', 50, 'BASE', 'Helm'),
      mod('AllResistMaxOverride', 90, 'OVERRIDE'),
      ...['Fire', 'Cold', 'Lightning'].map(t => mod(t + 'Resist', 200)),
      mod('Armour', 5000), mod('DamageTaken', -12, 'INC'), mod('DamageTakenWhenHit', 2, 'INC'),
      mod('DamageTakenWhenHit', -10, 'MORE', 'Taunt'),
    ]);
    expect(summary.byType.map(row => row.damageType)).toEqual(order);
    expect(summary.byType.map(row => row.afterShift)).toEqual([1000, 4000, 0, 5000, 0]);
    const phys = summary.byType[0]!;
    expect(phys.shiftedOut).toMatchObject([
      { to: 'Fire', pct: 40, sources: [{ source: 'Cloak', value: 40 }] },
      { to: 'Lightning', pct: 50, sources: [{ source: 'Helm', value: 50 }] },
    ]);
    expect(phys).toMatchObject({
      armourDrPct: 50, additionalDrPct: 12, totalDrPct: 62, additiveTakenIncPct: -10,
      additionalDrSources: [{ source: 'Endurance Charges (3)', value: 12 }],
      additiveTakenSources: [{ value: -12 }, { value: 2 }],
      multiplicativeFactors: [{ source: 'Taunt', multiplier: 0.9 }, { id: 'fortify', multiplier: 0.8 }],
      totalTakenMult: 0.2462, finalTaken: 246.24, maxHitTaken: defence.maxPhysHitTaken,
    });
    expect(defence.physDamageReduction).toBe(62);
    expect(summary.byType[4]!.maxHitTaken).toBe(Math.round(4000 / ((1 - defence.chaosResist / 100) * 0.9 * 0.9 * 0.8)));
    expect(summary.byType[1]).toMatchObject({ rawResistPct: 90, additionalDrPct: 12, totalTakenMult: 0.057 });
    expect(summary).toMatchObject({
      isCustomHit: true, presetId: 'custom', weakestMaxHitType: 'Chaos', totalIncomingRaw: 10000,
      totalMitigatedDamage: 759.46, overallMitigationPct: 92.4,
    });
  });

  it('attenuates armour on Shaper Slam, retaining the 1500 sidebar reference without a positive input', () => {
    const mods = [mod('Armour', 7500)];
    const baseline = simulate('poe1', {}, mods);
    expect(baseline.summary).toMatchObject({ category: 'Average', isCustomHit: false, presetId: 'default' });
    expect(baseline.defence.physDamageReduction).toBe(50);
    const small = simulate('poe1', { rawInputs: physical(1500) }, mods);
    expect(small.summary).toMatchObject({ survivesSingleHit: true, pools: { lifeRemaining: 3250, lifeRemainingPct: 81.25 } });
    const slam = simulate('poe1', preset('shaper_slam'), mods);
    expect(slam.summary).toMatchObject({
      category: 'Melee', presetId: 'shaper_slam', totalIncomingRaw: 16120, survivesSingleHit: false,
      pools: { lifeRemaining: 0, lifeRemainingPct: 0 },
    });
    expect(slam.summary.byType[0]!.armourDrPct).toBe(8.5);
    expect(slam.defence.physDamageReduction).toBe(8.5);
    const overwhelm = simulate('poe1', { rawInputs: { ...physical(1500), enemyPhysicalOverwhelm: 20 } }, mods);
    expect(overwhelm.summary.byType[0]).toMatchObject({ enemyOverwhelmPct: 20, totalDrPct: 30 });
    expect(overwhelm.defence.physDamageReduction).toBe(30);
  });

  it('uses Shaper Ball penetration only on hits and keeps missing physical DR at reference hit size', () => {
    const mods = [mod('Armour', 7500), mod('ColdResist', 200), mod('ColdDamageTakenOverTime', -20, 'INC'),
      mod('DamageTakenOverTime', -50, 'MORE'), mod('SpellSuppressionChance', 100)];
    const ball = simulate('poe1', preset('shaper_ball'), mods);
    expect(ball.summary.byType[2]).toMatchObject({
      incomingRaw: 8686, rawResistPct: 75, enemyPenPct: 25, effectiveResistPct: 50,
      multiplicativeFactors: [{ id: 'spell_suppression', multiplier: 0.6 }], finalTaken: 2605.8,
      dotTakenMult: 0.1, dotEhp: 40000,
    });
    expect(ball.summary.pools.lifeRemaining).toBeCloseTo(1394.2);
    // No physical damage lands. Only the theoretical DR and multiplier use the default pinnacle hit.
    const reference = simulate('poe1', { enemyIsBoss: 'Pinnacle', rawInputs: { enemyDamageType: 'SpellProjectile' } }, mods);
    const phys = reference.summary.byType[0]!;
    expect(phys.armourDrPct).toBeGreaterThan(0);
    expect(phys.armourDrPct).toBeLessThan(90);
    expect(ball.summary.byType[0]).toMatchObject({
      afterShift: 0, finalTaken: 0, armourDrPct: phys.armourDrPct, totalTakenMult: phys.totalTakenMult,
    });
    expect(ball.defence.physDamageReduction).toBe(50);
  });

  it('reports average suppression separately without crediting it for survival at less than 100% chance', () => {
    const { summary } = simulate('poe1', { rawInputs: { ...physical(4000), enemyDamageType: 'Spell' } },
      [mod('SpellSuppressionChance', 50)]);
    expect(summary.byType[0]).toMatchObject({
      multiplicativeFactors: [{ id: 'spell_suppression', multiplier: 0.8, labelEn: 'Spell Suppression (average)' }],
      totalTakenMult: 1, finalTaken: 4000,
    });
    expect(summary.survivesSingleHit).toBe(false);
  });

  it('depletes Ward, Steelskin, ES, mana and life in order without rounding intermediate amounts', () => {
    const { summary } = simulate('poe1', { rawInputs: physical(1100), activeGuardSkill: 'Steelskin' }, [
      mod('Ward', 100), mod('EnergyShield', 100, 'OVERRIDE'), mod('DamageTakenFromManaBeforeLife', 20),
      mod('LifeLossPrevented', 25),
    ]);
    const pools = summary.pools;
    expect(pools).toMatchObject({
      wardBefore: 100, wardRemaining: 0, guardBefore: 2209, guardRemaining: 1509,
      esBefore: 100, esRemaining: 0, manaRemaining: pools.manaBefore - 40, lifeRemaining: 3880,
    });
  });

  it('uses the active PoE 2 armour formula and doubles chaos ES loss', () => {
    const hit = { rawInputs: { ...physical(100), enemyChaosDamage: 100 } };
    const mods = [mod('Armour', 1200), mod('EnergyShield', 500), mod('ChaosResist', 0, 'OVERRIDE')];
    const { summary } = simulate('poe2', hit, mods);
    expect(summary.byType.map(row => row.damageType)).toEqual(order);
    const dr = 1200 / (1200 + getRuleset('poe2').armourFormulaFactor * 100);
    expect(summary.byType[0]!.armourDrPct).toBe(Math.round(dr * 1000) / 10);
    expect(summary.pools.esRemaining).toBeCloseTo(summary.pools.esBefore - 200 - 100 * (1 - dr));
    // Exercise a 12x ruleset as well without changing the published game constants.
    const variant = simulate('poe2', hit, mods, 12);
    expect(variant.summary.byType[0]).toMatchObject({ armourDrPct: 50, finalTaken: 50 });
    expect(variant.defence.physDamageReduction).toBe(50);
  });

  it('reserves Nightguard only when it covers the whole loss, while mana still pays its share', () => {
    const hit = { rawInputs: physical(100) };
    const mods = [mod('DamageTakenFromManaBeforeLife', 20), mod('NightguardAbsorbsDamage', true, 'FLAG')];
    for (const amount of [79, 80]) {
      const { pools } = simulate('poe2', hit, [...mods, mod('Nightguard', amount)]).summary;
      expect(pools.manaRemaining).toBe(pools.manaBefore - 20);
      expect(pools.lifeRemaining).toBe(pools.lifeBefore - (amount === 80 ? 0 : 80));
    }
  });

  it.each(['poe1', 'poe2'] as const)('serializes %s immunity and a zero hit without non-finite values', game => {
    const { summary } = simulate(game, { rawInputs: physical(0) }, [mod('ChaosImmune', true, 'FLAG')]);
    expect(summary).toMatchObject({ totalIncomingRaw: 0, overallMitigationPct: 0, isCustomHit: true });
    expect(summary.byType[4]).toMatchObject({ totalTakenMult: 0, dotTakenMult: 0, dotEhp: 1e9 });
    expect(JSON.parse(JSON.stringify(summary))).toEqual(summary);
  });
});

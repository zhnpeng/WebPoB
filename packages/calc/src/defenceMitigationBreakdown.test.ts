import { beforeAll, describe, expect, it } from 'vitest';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { registerOracleData, snapshots } from './oracleTestFixtures.js';
import {
  applyEnemyHitFieldEdit, buildEnemyHitConfigPatchFromPreset, findBossSkillPreset, resolveActiveDesktopPoe1BossSkill,
  resolveDesktopBossSkillDisplayDamage, resolveNativeBossPresetDisplayDamage,
  type BuildConfig, type GameId, type Mod,
} from '@webpob/core';
import { createEmptyBuild, getRuleset } from '@webpob/data';
import { calculateBuild } from './index.js';
import { runCalcSetup } from './calcSetup.js';
import { runCalcDefence } from './calcDefence.js';
import { assembleCalcOutput } from './calcBreakdown.js';
import { computeOffence } from './calcOffence.js';
import { parseModLines } from './modParser.js';

const mod = (name: string, value: number | boolean, type: Mod['type'] = 'BASE', source = name): Mod =>
  ({ name, value, type, source, flags: 0, keywordFlags: 0 });

const physical = (enemyPhysicalDamage: number) => ({
  enemyPhysicalDamage, enemyFireDamage: 0, enemyColdDamage: 0, enemyLightningDamage: 0, enemyChaosDamage: 0,
});

function simulate(game: GameId, config: Partial<BuildConfig>, mods: Mod[] = [], armourFormulaFactor?: number, enemyMods: Mod[] = []) {
  const build = createEmptyBuild(game);
  build.skills = [];
  build.tree.allocatedNodeIds = [];
  build.config = {
    ...build.config, enemyIsBoss: 'None', ...config,
    rawInputs: { enemyCritChance: 0, ...config.rawInputs },
  };
  const setup = runCalcSetup(build);
  const hasLifeOverride = mods.some(m => m.name === 'Life' && m.type === 'OVERRIDE');
  setup.db.addMods([...(hasLifeOverride ? [] : [mod('Life', 4000, 'OVERRIDE')]), ...mods]);
  if (enemyMods.length) setup.auraEnemyDb.addMods(enemyMods);
  const ruleset = armourFormulaFactor ? { ...setup.ruleset, armourFormulaFactor } : setup.ruleset;
  const def = runCalcDefence(build, { ...setup, ruleset });
  const { defence } = def;
  const rows = () => assembleCalcOutput(build, setup, def, computeOffence(build, setup.db, defence)).breakdowns;
  return { db: setup.db, defence, summary: defence.mitigationBreakdown!, rows };
}

const preset = (id: string) => buildEnemyHitConfigPatchFromPreset(undefined, findBossSkillPreset('poe1', id)!);
const order = ['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos'];

describe('Incoming hit and per-type mitigation', () => {
  it('replays the lethal split through Transcendence, endurance charges and Molten Shell', () => {
    const { summary, rows } = simulate('poe1', {
      rawInputs: physical(1000), activeGuardSkill: 'MoltenShell', fortified: true,
      useEnduranceCharges: true, enduranceCharges: 3,
    }, [
      mod('PhysTakenAsFire', 50, 'BASE', 'Cloak'), mod('Armour', 50000),
      mod('ArmourDoesNotApplyToPhysicalDamageTaken', true, 'FLAG', 'Transcendence'),
      mod('ArmourAppliesToEle', 100, 'BASE', 'Transcendence'),
      mod('FireResist', 150), mod('FireResistMax', 2), mod('ColdResist', 45),
      mod('FireDamageTaken', -10, 'INC', 'Fire protection'), mod('FireDamageTaken', -15, 'MORE', 'Fire ward'),
    ]);
    const [phys, fire] = summary.byType;
    expect(summary.byType.map(r => r.appliedArmourPct)).toEqual([0, 100, 100, 100, 0]);
    expect(fire).toMatchObject({ additionalDrPct: 12, totalDrPct: 90 });
    expect(fire!.uncappedDrPct).toBeGreaterThan(90);
    const mb = phys!.maxHitBreakdown!;
    expect(mb.splits).toMatchObject([
      { toType: 'Physical', sharePct: 50, usablePool: 9000, armourDrAtMaxPct: 0, totalDrAtMaxPct: 12 },
      { toType: 'Fire', sharePct: 50, usablePool: 9000 },
    ]);
    expect(mb.splits[1]!.armourDrAtMaxPct).toBeLessThan(fire!.armourDrPct);
    expect(mb.splits[1]!.incomingAtMax).toBe(phys!.maxHitTaken / 2);
    expect(mb.splits.reduce((sum, s) => sum + s.sharePct, 0)).toBe(100);
    expect(Math.abs(mb.splits.reduce((sum, s) => sum + s.takenAtMax, 0) - mb.usedPool)).toBeLessThan(0.02);
    expect(mb.usedPool).toBeCloseTo(9000, 0);
    expect(Math.abs(mb.usedPool / mb.overallTakenMult - phys!.maxHitTaken)).toBeLessThan(4);
    const row = rows().find(r => r.label === 'Physical Max Hit')!;
    expect(row.formulaSteps?.map(s => [s.id, s.op, s.value])).toEqual([
      ['used_pool', undefined, '9,000'], ['taken_mult', '÷', '×' + mb.overallTakenMult.toFixed(4)],
      ['max_hit', '=', phys!.maxHitTaken.toLocaleString('en-US')],
    ]);
    expect(row.breakdownTable?.columns.map(c => c.key)).toEqual(['split', 'pool', 'incoming', 'mult', 'taken']);
    expect(row.breakdownTable?.rows).toMatchObject(mb.splits.map(s => ({
      damageType: s.toType, cells: {
        split: '50%', pool: '9,000', incoming: Math.round(s.incomingAtMax).toLocaleString('en-US'),
        mult: '×' + s.takenMultAtMax.toFixed(3), taken: Math.round(s.takenAtMax).toLocaleString('en-US'),
      },
    })));
    for (const [source, type, value] of [
      ['Cloak', 'BASE', '+50%'], ['Transcendence', 'BASE', '+100%'],
      ['Endurance Charges (3)', 'BASE', '+12%'], ['FireResistMax', 'BASE', '+2%'],
      ['Fire protection', 'INC', -10], ['Fire ward', 'MORE', -15], ['Config: Fortification', 'MORE', -20],
      ['Skill: Molten Shell', 'BASE', '75% · 5,000'],
    ]) {
      expect(row.sources.filter(s => s.source === source)).toMatchObject([{ type, value }]);
    }
    expect(row.sources.some(s =>
      ['Armour', 'FireResist', 'ColdResist'].includes(s.source) ||
      s.type === 'FLAG' ||
      (s.type === 'BASE' && typeof s.value === 'number'))).toBe(false);
  });

  it('keeps Max Hit MORE provenance at the non-crit baseline, preserves nodeId across identical passives, and tracks multi-stat sources', () => {
    const critOnly = simulate('poe1', {
      rawInputs: { ...physical(1000), enemyCritChance: 50, enemyCritDamage: 50, enemyHitCritMode: 'Average' },
    }, [
      mod('DamageTakenFromCrit', 30, 'MORE', 'Item (Helmet): Reckless Helm'),
      { ...mod('DamageTakenFromManaBeforeLife', 5, 'BASE', 'Tree: Mana Guard'), sourceNodeId: 101 },
      { ...mod('DamageTakenFromManaBeforeLife', 5, 'BASE', 'Tree: Mana Guard'), sourceNodeId: 102 },
      mod('DamageTaken', -10, 'INC', 'Custom Modifiers'),
      mod('PhysicalDamageTaken', -10, 'INC', 'Custom Modifiers'),
      mod('PhysTakenAsFire', 50, 'BASE', 'Cloak'),
    ]);
    const critOnlyRow = critOnly.rows().find(r => r.label === 'Physical Max Hit')!;
    expect(critOnlyRow.moreMultiplier).toBe(1);
    expect(critOnlyRow.incPct).toBe(-20);
    expect(critOnlyRow.sources.some(s => s.source.includes('Crit'))).toBe(false);
    expect(critOnlyRow.sources.filter(s => s.source === 'Tree: Mana Guard').map(s => s.nodeId)).toEqual([101, 102]);
    expect(critOnlyRow.sources.filter(s => s.source === 'Custom Modifiers' && s.type === 'INC')).toHaveLength(2);

    const nonCritMod = simulate('poe1', {
      rawInputs: { ...physical(1000), enemyCritChance: 50, enemyCritDamage: 50, enemyHitCritMode: 'Average' },
    }, [mod('NonCriticalStrikeDamageTaken', -20, 'MORE', 'Item (Amulet): Calm Ward')]);
    const nonCritRow = nonCritMod.rows().find(r => r.label === 'Physical Max Hit')!;
    expect(nonCritRow.moreMultiplier).toBeCloseTo(0.8);
    expect(nonCritRow.sources).toContainEqual({ source: 'Item (Amulet): Calm Ward', type: 'MORE', value: -20 });

    const wardDr = simulate('poe1', { rawInputs: physical(500) }, [
      mod('Ward', 400), mod('PhysicalReductionBasedOnWard', true, 'FLAG', 'Black Scythe'),
      mod('PhysicalReductionBasedOnWardPercent', 200, 'BASE', 'Black Scythe'),
    ]);
    expect(wardDr.summary.byType[0]!.appliedArmourPct).toBe(0);
    expect(wardDr.rows().find(r => r.label === 'Physical Max Hit')!.sources)
      .toContainEqual({ source: 'Black Scythe', type: 'BASE', value: '+200%' });

    const poe2EvChaos = simulate('poe2', { rawInputs: { ...physical(0), enemyChaosDamage: 500 } }, [
      mod('Evasion', 5000), mod('EvasionAppliesToChaosDamageTaken', 50, 'BASE', 'Monk Chaos Evade'),
    ]);
    expect(poe2EvChaos.rows().find(r => r.label === 'Chaos Max Hit')!.sources)
      .toContainEqual({ source: 'Monk Chaos Evade', type: 'BASE', value: '+50%' });
  });

  it('divides out enemy damage and uses the non-crit threshold under forced crits', () => {
    const build = createEmptyBuild('poe1');
    build.config.rawInputs = { ...physical(200), enemyHitCritMode: 'Always' };
    const setup = runCalcSetup(build);
    setup.db.addMods([mod('Life', 4000, 'OVERRIDE'), mod('NonCriticalStrikeDamageTaken', -20, 'MORE')]);
    setup.auraEnemyDb.addMod(mod('Damage', -20, 'MORE'));
    const def = runCalcDefence(build, setup);
    const phys = def.defence.mitigationBreakdown!.byType[0]!;
    expect(phys.maxHitTaken).toBe(6250);
    expect(phys.maxHitBreakdown).toMatchObject({
      usedPool: 4000, overallTakenMult: 0.8, enemyDamageMult: 0.8,
      splits: [{ incomingAtMax: 5000, takenAtMax: 4000, takenMultAtMax: 0.8 }],
    });
    const output = assembleCalcOutput(build, setup, def, computeOffence(build, setup.db, def.defence));
    expect(output.breakdowns.find(r => r.label === 'Physical Max Hit')!.formulaSteps?.[2])
      .toMatchObject({ label: 'Enemy Damage Mult', op: '÷', value: '×0.8000' });
  });

  it('reports active hit buffers and scaled recoup for the first hit of a burst', () => {
    const { summary, rows } = simulate('poe1', {
      rawInputs: { ...physical(1100), enemyHitCount: 2 }, activeGuardSkill: 'Steelskin',
    }, [
      mod('Ward', 100), mod('EnergyShield', 500, 'OVERRIDE'), mod('CorruptedSoul', true, 'FLAG'),
      mod('DamageTakenFromManaBeforeLife', 20), mod('LifeLossPrevented', 25), mod('LifeLossLost', 100),
      mod('LifeLossBelowHalfPrevented', 40), mod('LifeLossBelowHalfLost', 80),
      mod('LifeRecoup', 20), mod('DamageRecoupedAsMana', 10), mod('EnergyShieldRecoup', 4),
      mod('RecoupRecoveryAmount', 50, 'INC'), mod('3SecondRecoup', true, 'FLAG'),
    ]);
    expect(summary.activeBuffers).toMatchObject([
      { kind: 'guard', labelEn: 'Steelskin', stacking: 'buffer', value: '70% · 2,209', hitImpactEn: 'Absorbs 770' },
      { kind: 'mom', stacking: 'additive_capped', hitImpactEn: 'Absorbs 23', sources: [{ value: 20 }] },
      { kind: 'prevented_life_loss', value: '25% · ≤50% → 40%', hitImpactEn: 'Lost over 4s · 25% · ≤50% → 32%' },
      { kind: 'recoup', stacking: 'additive_signed', value: '30% / 15% / 6%', hitImpactEn: 'Recover 330 / 165 / 66 over 3s' },
      { kind: 'es_bypass', labelEn: 'ES Bypass · Non-Chaos', value: '50%' },
      { kind: 'ward', value: '100' },
    ]);
    const sources = rows().find(r => r.label === 'Physical Max Hit')!.sources;
    for (const source of ['Ward', 'DamageTakenFromManaBeforeLife', 'LifeLossPrevented', 'LifeLossBelowHalfPrevented']) {
      expect(sources).toContainEqual(expect.objectContaining({ source, type: 'BASE' }));
    }
    expect(sources.some(s => s.source === 'LifeRecoup')).toBe(false);
  });

  it.each(['poe1', 'poe2'] as const)('omits default %s bypass and inactive buffers', game => {
    expect(simulate(game, {}, []).summary.activeBuffers).toEqual([]);
    expect(simulate(game, {}, [mod('EnergyShield', 100)]).summary.activeBuffers).toEqual([]);
  });

  it('reports only non-default chaos bypass and counts Eldritch Battery spending toward MoM', () => {
    const { summary } = simulate('poe1', { rawInputs: physical(1000) }, [
      mod('EldritchBattery', true, 'FLAG'), mod('EnergyShield', 500, 'OVERRIDE'),
      mod('DamageTakenFromManaBeforeLife', 30), mod('ChaosDamageNotBypassEsPct', 40), mod('LifeRecoup', 10),
    ]);
    expect(summary.activeBuffers).toMatchObject([
      { kind: 'mom', hitImpactEn: 'Absorbs 300', value: expect.stringContaining('+ ES') },
      { kind: 'recoup', hitImpactEn: 'Recover 100 over 4s' },
      { kind: 'es_bypass', labelEn: 'ES Bypass · Chaos', value: '60%' },
    ]);
  });

  it('shows PoE 2 typed armour, Nightguard and ally damage transfer', () => {
    const { summary } = simulate('poe2', { rawInputs: physical(100) }, [
      mod('ArmourAppliesToFireDamageTaken', 35), mod('Armour', 500),
      mod('NightguardAbsorbsDamage', true, 'FLAG'), mod('Nightguard', 200),
      mod('DamageTakenFromNearestTotemBeforeLife', 20),
    ]);
    expect(summary.byType.map(t => t.appliedArmourPct)).toEqual([100, 35, 0, 0, 0]);
    expect(summary.activeBuffers).toMatchObject([
      { kind: 'nightguard', value: '200' }, { kind: 'ally_transfer', value: '20%' },
    ]);
  });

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
    expect(slam.summary.byType[0]!.armourDrPct).toBe(9);
    expect(slam.defence.physDamageReduction).toBe(9);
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

  it('excludes partial spell suppression from single-hit multiplicative factors while keeping 100% suppression', () => {
    const partial = simulate('poe1', { rawInputs: { ...physical(4000), enemyDamageType: 'Spell' } },
      [mod('SpellSuppressionChance', 50)]);
    expect(partial.summary.byType[0]).toMatchObject({
      multiplicativeFactors: [],
      totalTakenMult: 1, finalTaken: 4000,
    });
    expect(partial.summary.survivesSingleHit).toBe(false);

    const guaranteed = simulate('poe1', { rawInputs: { ...physical(4000), enemyDamageType: 'Spell' } },
      [mod('SpellSuppressionChance', 100)]);
    expect(guaranteed.summary.byType[0]).toMatchObject({
      multiplicativeFactors: [{ id: 'spell_suppression', multiplier: 0.6 }],
      totalTakenMult: 0.6, finalTaken: 2400,
    });
    expect(guaranteed.summary.survivesSingleHit).toBe(true);
  });

  it('depletes Steelskin, Ward, ES, mana and life in upstream PoE 1 order', () => {
    const { summary } = simulate('poe1', { rawInputs: physical(1100), activeGuardSkill: 'Steelskin' }, [
      mod('Ward', 100), mod('EnergyShield', 100, 'OVERRIDE'), mod('DamageTakenFromManaBeforeLife', 20),
      mod('LifeLossPrevented', 25),
    ]);
    const pools = summary.pools;
    expect(pools).toMatchObject({
      wardBefore: 100, wardRemaining: 0, guardBefore: 2209, guardRemaining: 1439,
      esBefore: 100, esRemaining: 0, manaRemaining: pools.manaBefore - 26, lifeRemaining: 3922,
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

  it('excludes bypassed Eldritch Battery ES from Chaos max hit while preserving Physical and partial bypass thresholds', () => {
    const ebMods = [
      mod('Life', 4000, 'OVERRIDE'),
      mod('EnergyShield', 2000, 'OVERRIDE'),
      mod('Mana', 100, 'OVERRIDE'),
      mod('ChaosResist', 0, 'OVERRIDE'),
      mod('EldritchBattery', true, 'FLAG'),
      mod('DamageTakenFromManaBeforeLife', 40),
    ];
    const chaosHit = simulate('poe1', { rawInputs: { ...physical(0), enemyChaosDamage: 5000 } }, ebMods);
    expect(chaosHit.defence.maxChaosHitTaken).toBe(4100);
    expect(chaosHit.defence.maxPhysHitTaken).toBe(6100);
    expect(chaosHit.summary.survivesSingleHit).toBe(false);
    expect(chaosHit.summary.pools).toMatchObject({ lifeRemaining: 0, manaRemaining: 0, esRemaining: 2000 });

    const partialBypass = simulate('poe1', { rawInputs: physical(5000) }, [...ebMods, mod('CorruptedSoul', true, 'FLAG')]);
    expect(partialBypass.defence.maxPhysHitTaken).toBe(5125);
  });

  it('keeps Boss preset tiers consistent over conflicting rawInputs and restores original enemy settings on Reset', () => {
    const baseCfg = { enemyLevel: 84, enemyIsBoss: 'Pinnacle' as const, rawInputs: { enemyIsBoss: 'None' } };
    const shaperPatch = buildEnemyHitConfigPatchFromPreset(
      baseCfg.rawInputs,
      findBossSkillPreset('poe1', 'shaper_slam')!,
      { enemyLevel: baseCfg.enemyLevel, enemyIsBoss: baseCfg.enemyIsBoss },
    );
    const shaperRes = simulate('poe1', { ...baseCfg, ...shaperPatch }, []);
    expect(shaperRes.summary.byType.every(row => row.enemyPenPct === 0)).toBe(true);

    const atziriPatch = buildEnemyHitConfigPatchFromPreset(
      shaperPatch.rawInputs,
      findBossSkillPreset('poe1', 'atziri_flameblast')!,
      { enemyLevel: shaperPatch.enemyLevel, enemyIsBoss: shaperPatch.enemyIsBoss },
    );
    const atziriRes = simulate('poe1', { ...baseCfg, ...shaperPatch, ...atziriPatch }, []);
    expect(atziriRes.summary.byType[1]).toMatchObject({
      enemyPenPct: 8, enemyPenSource: 'preset', enemyPenPresetId: 'atziri_flameblast',
    });
    expect(atziriRes.summary.byType[2]!.enemyPenPct).toBe(0);
    expect(atziriRes.summary.byType[3]!.enemyPenPct).toBe(0);

    const resetPatch = buildEnemyHitConfigPatchFromPreset(atziriPatch.rawInputs, null);
    expect(resetPatch.enemyLevel).toBe(84);
    expect(resetPatch.enemyIsBoss).toBe('Pinnacle');
    expect(resetPatch.rawInputs?._prePresetEnemyLevel).toBeUndefined();
    expect(resetPatch.rawInputs?.bossSkillPreset).toBeUndefined();
  });

  it.each([
    ['uber_maven_memory_game', 0], ['maven_fireball', 0], ['uber_exarch_ball', 0],
    ['eater_beam', 0], ['uber_eater_beam', 0], ['uber_maven_fireball', 30], ['uber_atziri_flameblast', 10],
  ] as const)('uses only the current %s penetration, including for stale shared builds', (id, firePen) => {
    const patch = preset(id);
    const rawInputs = { ...patch.rawInputs, enemyFirePen: 15, enemyColdPen: 15 };
    const { summary } = simulate('poe1', { ...patch, rawInputs });
    expect(summary.byType.map(row => row.enemyPenPct)).toEqual([0, firePen, 0, 0, 0]);
    for (const row of summary.byType) {
      expect(row.enemyPenSource).toBe(row.enemyPenPct ? 'preset' : undefined);
      expect(row.enemyPenPresetId).toBe(row.enemyPenPct ? id : undefined);
    }
    expect(rawInputs.enemyFirePen).toBe(15);
  });

  it('evaluates all 13 cleaned PoE 1 & PoE 2 reference presets with 0% penetration/overwhelm (even from legacy drafts) and applies Exarch Incineration flags', () => {
    const cleanedCases = [
      ['poe1', 'uber_atziri_storm_call', { enemyLightningPen: 10 }],
      ['poe1', 'uber_sirus_die_beam', { enemyFirePen: 10, enemyColdPen: 10, enemyLightningPen: 10 }],
      ['poe1', 'exarch_incineration', { enemyFirePen: 15 }],
      ['poe1', 'uber_exarch_incineration', { enemyFirePen: 25 }],
      ['poe1', 'uber_eater_hunger_slam', { enemyPhysicalOverwhelm: 15 }],
      ['poe1', 'elder_ice_spear', { enemyColdPen: 15 }],
      ['poe1', 'uber_elder_slam', { enemyPhysicalOverwhelm: 15 }],
      ['poe2', 'poe2_arbiter_flame_corridor', { enemyFirePen: 15 }],
      ['poe2', 'poe2_uber_arbiter_flame_corridor', { enemyFirePen: 25 }],
      ['poe2', 'poe2_arbiter_orb_barrage', { enemyFirePen: 10 }],
      ['poe2', 'poe2_uber_xesht_hand_slam', { enemyPhysicalOverwhelm: 15 }],
      ['poe2', 'poe2_zarokh_temporal_burst', { enemyLightningPen: 15 }],
      ['poe2', 'poe2_olroth_runic_cleave', { enemyColdPen: 15 }],
    ] as const;

    for (const [game, id, stalePen] of cleanedCases) {
      const patch = buildEnemyHitConfigPatchFromPreset({}, findBossSkillPreset(game, id)!);
      const staleRaw = { ...patch.rawInputs, ...stalePen };
      const { summary } = simulate(game, { ...patch, rawInputs: staleRaw });
      expect(summary.byType.every((row) => row.enemyPenPct === 0 && row.enemyOverwhelmPct === 0), id).toBe(true);
      expect(summary.byType.every((row) => row.enemyPenSource === undefined), id).toBe(true);

      // Unrelated single-field edits (Hit Category or another damage component) preserve 0% penetration instead of injecting 3%/8% tier defaults
      for (const [editKey, editVal] of [
        ['enemyDamageType', 'Projectile'],
        ['enemyColdDamage', '40000'],
      ] as const) {
        const editedRaw = applyEnemyHitFieldEdit(staleRaw, editKey, editVal, { game });
        expect(editedRaw, `${id} ${editKey}`).not.toHaveProperty('bossSkillPreset');
        const editedSim = simulate(game, { ...patch, rawInputs: editedRaw });
        expect(
          editedSim.summary.byType.every((row) => row.enemyPenPct === 0 && row.enemyOverwhelmPct === 0),
          `${id} after editing ${editKey}`,
        ).toBe(true);
      }
    }

    for (const id of ['exarch_incineration', 'uber_exarch_incineration'] as const) {
      const patch = preset(id);
      const { summary } = simulate('poe1', patch, [
        mod('SpellSuppressionChance', 100),
        mod('SpellBlockChance', 75),
        mod('SpellDodgeChance', 75),
      ]);
      expect(summary.avoidanceSummary, id).toMatchObject({
        cannotBeBlocked: true,
        cannotBeDodged: true,
        cannotBeSuppressed: true,
      });
    }
  });

  it.each([undefined, 'custom'])('distinguishes custom penetration from tier defaults with preset %s', presetId => {
    const { summary } = simulate('poe1', {
      enemyIsBoss: 'Pinnacle',
      rawInputs: {
        ...(presetId && { bossSkillPreset: presetId }), enemyFirePen: 15, enemyColdPen: 0, enemyLightningPen: '',
      },
    });
    expect(summary.byType[1]).toMatchObject({ enemyPenPct: 15, enemyPenSource: 'custom' });
    expect(summary.byType[1]!.enemyPenPresetId).toBeUndefined();
    expect(summary.byType[2]!.enemyPenPct).toBe(0);
    expect(summary.byType[2]!.enemyPenSource).toBeUndefined();
    expect(summary.byType[3]).toMatchObject({ enemyPenPct: 3, enemyPenSource: 'boss_tier' });
    const uber = simulate('poe1', { enemyIsBoss: 'Pinnacle', rawInputs: { enemyIsBoss: 'Uber' } });
    expect(uber.summary.byType[1]).toMatchObject({ enemyPenPct: 8, enemyPenSource: 'boss_tier' });
  });

  it.each([
    [74, 0, 37], [75, 0, 37], [125, 0, 37], [0, 0, 0], [-20, 0, 0], [-20, 3, 2],
  ])('uses capped Chaos Resistance %i and %i charges for elemental hits and DoTs', (res, charges, dr) => {
    const { summary } = simulate('poe1', {
      rawInputs: { ...physical(0), enemyFireDamage: 1000 }, useEnduranceCharges: charges > 0, enduranceCharges: charges,
    }, [
      mod('ChaosResist', res, 'OVERRIDE'), mod('FireResist', 0, 'OVERRIDE'),
      ...parseModLines(['Gain additional Elemental Damage Reduction equal to half your Chaos Resistance'],
        'Item: Eternal Damnation', { game: 'poe1' }),
    ]);
    const fire = summary.byType[1]!;
    const mult = 1 - dr / 100;
    expect(fire).toMatchObject({
      additionalDrPct: dr, totalDrPct: dr, finalTaken: Math.round(1000 * mult),
      dotTakenMult: mult, dotEhp: Math.round(4000 / mult), maxHitTaken: Math.round(4000 / mult),
    });
    if (res !== 0) expect(fire.additionalDrSources).toContainEqual({
      source: 'Item: Eternal Damnation', stat: 'ElementalDamageReduction', type: 'BASE', value: res < 0 ? -10 : 37,
    });
    expect(summary.byType.map(row => row.additionalDrPct)).toEqual([charges * 4, dr, dr, dr, 0]);
  });

  it('caps armour and additional reduction before overwhelm and leaves armour out of DoT', () => {
    const { summary } = simulate('poe1', { rawInputs: { ...physical(100), enemyPhysicalOverwhelm: 10 } }, [
      ...parseModLines(['Maximum Damage Reduction for any Damage Type is 60%'], 'Cap', { game: 'poe1' }),
      mod('Armour', 100000), mod('ElementalDamageReduction', 80), mod('FireResist', 0, 'OVERRIDE'),
    ]);
    expect(summary.byType[0]).toMatchObject({ totalDrPct: 50, dotTakenMult: 1 });
    expect(summary.byType[1]).toMatchObject({ additionalDrPct: 60, totalDrPct: 60, dotTakenMult: 0.4, maxHitTaken: 10000 });
  });

  it("matches upstream PoB CalcDefence for Emperor's Vigilance 100% hit ES bypass while scaling partial ES bypass on block", () => {
    const mods = [
      mod('EnergyShield', 8000, 'OVERRIDE'), mod('BlockChance', 50), mod('DamageTakenFromBlockedHits', 50),
      ...parseModLines([
        'Damage taken from Unblocked hits always bypasses Energy Shield',
        'Damage taken from Blocked Hits cannot bypass Energy Shield',
      ], 'Shield', { game: 'poe1' }),
    ];
    const config = { rawInputs: { ...physical(1000), enemyDamageType: 'Melee' } };
    const { defence, summary } = simulate('poe1', config, mods);
    expect(summary.byType[0]).toMatchObject({ maxHitTaken: 4000, dotEhp: 12000 });
    expect(summary.pools).toMatchObject({ lifeRemaining: 3000, esRemaining: 8000 });
    expect(defence.effectiveHitPool).toBe(Math.round(4000 / 0.75));
    const partialBypass = simulate('poe1', config, [
      mod('EnergyShield', 8000, 'OVERRIDE'), mod('BlockChance', 50), mod('DamageTakenFromBlockedHits', 50),
      mod('CorruptedSoul', true, 'FLAG'),
      ...parseModLines(['Damage taken from Blocked Hits cannot bypass Energy Shield'], 'Shield', { game: 'poe1' }),
    ]);
    expect(partialBypass.defence.effectiveHitPool).toBe(Math.round(12000 / 0.75));
  });

  it('applies DotDamageTaken (Heartstopper) and models usable partial-bypass ES and MoM buffers for DoT EHP', () => {
    const highDot = simulate('poe2', { rawInputs: physical(1000) }, [mod('DotDamageTaken', 50, 'MORE', 'Heartstopper')]);
    expect(highDot.summary.byType[0]).toMatchObject({ dotTakenMult: 1.5, dotEhp: 2667 });
    const lowDot = simulate('poe2', { rawInputs: physical(1000) }, [mod('DotDamageTaken', -50, 'MORE', 'Heartstopper')]);
    expect(lowDot.summary.byType[0]).toMatchObject({ dotTakenMult: 0.5, dotEhp: 8000 });

    const corruptedEs = simulate('poe1', { rawInputs: physical(1000) }, [
      mod('EnergyShield', 2000, 'OVERRIDE'), mod('CorruptedSoul', true, 'FLAG'),
    ]);
    expect(corruptedEs.summary.byType[0]!.dotEhp).toBe(6000);

    const momDot = simulate('poe1', { rawInputs: physical(1000) }, [
      mod('Mana', 2000, 'OVERRIDE'), mod('DamageTakenFromManaBeforeLife', 40),
    ]);
    expect(momDot.summary.byType[0]!.dotEhp).toBe(6000);

    // Combined partial ES bypass (Corrupted Soul 50%) + 40% unconditional MoM, with EB on and off.
    for (const [eb, es, mana, expected] of [
      [true, 1000, 100, 5100],
      [true, 2000, 100, 5125],
      [true, 10000, 100, 5125],
      [false, 10000, 2000, 12000],
    ] as const) {
      const combined = simulate('poe1', { rawInputs: physical(1000) }, [
        mod('Life', 4000, 'OVERRIDE'),
        mod('EnergyShield', es, 'OVERRIDE'),
        mod('Mana', mana, 'OVERRIDE'),
        mod('DamageTakenFromManaBeforeLife', 40),
        mod('CorruptedSoul', true, 'FLAG'),
        ...(eb ? [mod('EldritchBattery', true, 'FLAG')] : []),
      ]);
      expect(combined.summary.byType[0]!.dotEhp).toBe(expected);
    }
  });

  it('includes crit/non-crit branch factors, localizes MORE role labels, and bounds extreme incoming hit inputs', () => {
    const critBranch = simulate('poe1', {
      rawInputs: { ...physical(1000), enemyCritChance: 50, enemyCritDamage: 30 },
    }, [
      mod('NonCriticalStrikeDamageTaken', -20, 'MORE', 'CritBranchTest'),
      mod('DamageTakenWhenHit', -20, 'MORE', 'Item 1: Synthetic'),
    ]);
    const phys = critBranch.summary.byType[0]!;
    expect(critBranch.summary.enemyCritEffect).toBeCloseTo(1.15);
    const branchFactor = phys.multiplicativeFactors.find(f => f.id === 'crit_branch_taken');
    expect(branchFactor?.multiplier).toBeCloseTo(1050 / 1150, 3);
    const moreFactor = phys.multiplicativeFactors.find(f => f.source === 'Item 1: Synthetic');
    expect(moreFactor?.labelZh).toBe('承受伤害额外修正');

    const extreme = simulate('poe1', { rawInputs: physical(1e307) }, []);
    expect(Number.isFinite(extreme.summary.totalIncomingRaw)).toBe(true);
    expect(Number.isFinite(extreme.summary.totalMitigatedDamage)).toBe(true);
    const serialized = JSON.stringify(extreme.summary);
    expect(serialized).not.toContain(':null');
  });
});
describe('Staged workbench formulas', () => {
  it('scales only the PoE 2 crit bonus, including conditional more damage', () => {
    const build = createEmptyBuild('poe2');
    build.config.conditionLowLife = true;
    build.config.customMods = '433% increased Critical Damage Bonus\n30% more Critical Damage Bonus when on Low Life';
    build.config.importedPartyMods = [mod('DealNoPhysical', true, 'FLAG', 'Item: Ring')];
    const { breakdowns } = calculateBuild(build);
    expect(breakdowns.find(r => r.label === 'Critical Strike Multiplier')).toMatchObject({
      total: 793, formulaSteps: [
        { id: 'base', value: '100%' }, { op: '+', value: '100% × 5.33 × 1.3' }, { op: '=', value: '793%' },
      ],
    });
    expect(breakdowns.find(r => r.label === 'Cannot Deal Physical Damage')).toMatchObject({
      total: 1, formulaSteps: [{ id: 'count', op: '=', value: '1' }],
    });
  });

  it('separates PoE 1 crit additions, modifier counts, expected hit multipliers and capped ES leech', () => {
    const build = createEmptyBuild('poe1');
    build.config.customMods = [
      '+40% to Global Critical Strike Multiplier', '50% of Physical Damage Converted to Fire Damage',
      '20% chance to deal Double Damage', '+100 to maximum Energy Shield', '100% of Damage Leeched as Energy Shield',
    ].join('\n');
    const { breakdowns, defence } = calculateBuild(build);
    const steps = (label: string) => breakdowns.find(r => r.label === label)!.formulaSteps!;
    expect(steps('Critical Strike Multiplier').map(s => s.value)).toEqual(['150%', '40%', '190%']);
    expect(steps('Critical Strike Chance').map(s => s.id)).toEqual(['base', 'inc', 'more', 'sheet', 'effective']);
    expect(steps('Conversion & Gain as Extra')).toMatchObject([{ id: 'count', value: '1', op: '=' }]);
    expect(steps('Double Damage Chance').at(-1)).toMatchObject({ id: 'expected', value: '1.2', op: '=' });
    expect(steps('Enemy Damage Taken').at(-1)).toMatchObject({ id: 'effective', value: '1.2', op: '=' });
    const leech = steps('ES Leech Rate');
    expect(parseFloat(leech[0]!.value)).toBeGreaterThan(parseFloat(leech[1]!.value));
    expect(leech.at(-1)).toMatchObject({ op: '=', value: Math.round(defence.energyShield * 0.1) + '/s' });
  });
});

describe('Survive Lab stress inputs', () => {
  it.each(['poe1', 'poe2'] as const)('counts each parsed shock reduction once in %s', game => {
    const rawInputs = { ...physical(1000), simPlayerShocked: true, simPlayerShockVal: 30 };
    const ring = parseModLines(['50% reduced Effect of Shock on you'], 'Item (Ring 1): Ring', { game });
    const boots = parseModLines(['50% reduced Effect of Non-Damaging Ailments on you'], 'Item (Boots): Boots', { game });
    const gloves = parseModLines(['50% reduced Effect of Chill and Shock on you'], 'Item (Gloves): Gloves', { game });
    for (const mods of [ring, boots, gloves]) {
      const { defence, summary, rows } = simulate(game, { rawInputs }, mods);
      expect(defence.shockEffectOnSelfPct).toBe(50);
      expect(summary.totalMitigatedDamage).toBe(1150);
      expect(rows().find(r => r.label === 'Shock Effect on Self (%)')?.sources)
        .toMatchObject([{ source: mods[0]!.source, value: '-50%' }]);
    }
    const less = simulate(game, { rawInputs }, [...ring, mod('SelfShockEffect', -20, 'MORE')]);
    expect(less.defence.shockEffectOnSelfPct).toBe(40);
    expect(less.summary.totalMitigatedDamage).toBe(1120);
    expect(less.rows().find(r => r.label === 'Shock Effect on Self (%)')?.formulaSteps)
      .toContainEqual(expect.objectContaining({ id: 'more', value: '0.8' }));
  });

  it('attributes transferred shock avoidance once to each PoE 1 elemental ailment', () => {
    const transfer = parseModLines(['Modifiers to Chance to Avoid being Shocked apply to all Elemental Ailments'],
      'Jewel: Stormshroud', { game: 'poe1' });
    const avoid = parseModLines(['100% chance to Avoid being Shocked'], 'Item (Boots): Boots', { game: 'poe1' });
    const { defence, rows } = simulate('poe1', {}, [...transfer, ...avoid]);
    expect(defence).toMatchObject({ shockAvoidChance: 100, igniteAvoidChance: 100, chillAvoidChance: 100, freezeAvoidChance: 100 });
    const breakdowns = rows();
    for (const name of ['Elemental Ailment', 'Ignite', 'Chill & Freeze', 'Shock']) {
      const row = breakdowns.find(r => r.label === name + ' Avoidance (%)')!;
      expect(row.total).toBe(100);
      expect(row.formulaSteps![0]).toMatchObject({ label: 'Before Immunity', value: '100%' });
      expect(row.sources.map(s => s.source)).toEqual(name === 'Shock'
        ? ['Item (Boots): Boots'] : ['Item (Boots): Boots', 'Jewel: Stormshroud']);
    }
    expect(simulate('poe1', {}, avoid).defence.freezeAvoidChance).toBe(0);
    expect(simulate('poe2', {}, [...transfer, ...avoid]).defence.freezeAvoidChance).toBe(0);
  });

  it('shows the non-critical damage factor in Never Crit mode', () => {
    const { summary } = simulate('poe1', { rawInputs: { ...physical(1000), enemyHitCritMode: 'Never' } },
      [mod('NonCriticalStrikeDamageTaken', -20, 'MORE')]);
    const row = summary.byType[0]!;
    expect(row.multiplicativeFactors).toMatchObject([{ id: 'non_crit_branch_taken', multiplier: 0.8, pctDelta: -20 }]);
    expect(row.finalTaken).toBe(800);
    expect(row.formulaSteps!.filter(step => step.op === '×')
      .reduce((n, step) => n * Number(step.value), row.afterShift)).toBe(row.finalTaken);
  });

  it('caps inter-hit recovery at the simulated low-life starting pool', () => {
    const { summary } = simulate('poe1', { conditionLowLife: true, rawInputs: {
      ...physical(100), enemyHitCount: 3, enemyHitIntervalSec: 1, enemyHitIncludeRecovery: true,
    } }, [mod('LifeRegen', 500)]);
    expect(summary.multiHitSteps!.map(hit => hit.lifeRemaining)).toEqual([1900, 1900, 1900]);
    expect(summary.pools).toMatchObject({ lifeBefore: 2000, lifeRemaining: 1900, lifeRemainingPct: 95 });
  });

  it.each([
    ['MoltenShell', 'Molten Shell'], ['ArcaneCloak', 'Arcane Cloak'], ['Steelskin', 'Steelskin'],
  ] as const)('uses the official skill name for %s provenance', (activeGuardSkill, name) => {
    const { rows } = simulate('poe1', { activeGuardSkill }, [mod('Armour', 1000)]);
    expect(rows().find(r => r.label === 'Guard')?.sources).toMatchObject([{ source: 'Skill: ' + name }]);
  });

  it.each(['poe1', 'poe2'] as const)('scales self-shock and respects immunity and avoidance in %s', game => {
    const rawInputs = { ...physical(1000), simPlayerShocked: true, simPlayerShockVal: 30 };
    expect(simulate(game, { rawInputs: { ...physical(1000), conditionShocked: true } })
      .summary.byType[0]!.additiveTakenIncPct).toBe(game === 'poe1' ? 15 : 20);
    const scaled = simulate(game, { rawInputs }, [mod('ShockEffectOnSelf', 50, 'INC'), mod('AilmentEffectOnSelf', -10, 'INC')]);
    expect(scaled.summary.byType[0]).toMatchObject({
      additiveTakenSources: [{ source: 'Config: Player Shocked', value: 42 }], finalTaken: 1420,
    });
    for (const immunity of [mod('UnaffectedByShock', true, 'FLAG'), mod('ShockImmune', true, 'FLAG'),
      mod('AvoidShock', 100), mod('AvoidAllElementalAilments', 100)]) {
      expect(simulate(game, { rawInputs }, [immunity]).summary.byType[0]!.finalTaken).toBe(1000);
    }
    expect(simulate(game, { rawInputs: { ...rawInputs, simPlayerShockVal: 0 } }).summary.byType[0]!.finalTaken).toBe(1000);
  });

  it('combines distinct self-curses once each without requiring a shrine and respects Hexproof', () => {
    const rawInputs = { ...physical(1000), simPlayerCurse: 'Vulnerability', playerCursedWithVulnerability: true,
      playerCursedWithTemporalChains: true, playerCursedWithDespair: true, playerCursedWithElementalWeakness: true };
    const mods = [mod('CurseEffectOnSelf', -50, 'INC'), mod('CurseEffectOnSelf', 20, 'MORE')];
    const { summary, db, defence } = simulate('poe1', { rawInputs }, mods);
    const baseline = simulate('poe1', {}).defence;
    expect(summary.byType[0]!.finalTaken).toBe(1180);
    expect(summary.byType[0]!.dotTakenMult).toBeCloseTo(1.27);
    expect(db.sum('INC', 'ActionSpeed')).toBe(-9);
    expect(defence.fireResist).toBe(baseline.fireResist - 18);
    expect(defence.chaosResist).toBe(baseline.chaosResist - 18);
    for (const name of ['Hexproof', 'UnaffectedByCurses']) {
      const immune = simulate('poe1', { rawInputs }, [...mods, mod(name, true, 'FLAG')]);
      expect(immune.summary.byType[0]!.finalTaken).toBe(1000);
      expect(immune.db.sum('INC', 'ActionSpeed')).toBe(0);
      expect(immune.defence.fireResist).toBe(baseline.fireResist);
    }
  });

  it('applies capped map penalties and splits extra damage before shifting without inflating EHP numerator', () => {
    const unstressed = simulate('poe1', { rawInputs: { ...physical(900), simMapMinusMaxRes: 60 } }, [mod('PhysicalDamageTakenAsFire', 50)]);
    const { defence, summary } = simulate('poe1', { rawInputs: { ...physical(900),
      simMapMinusMaxRes: 60, simMapPhysAsExtraEle: 100 } }, [mod('PhysicalDamageTakenAsFire', 50)]);
    expect([defence.fireMaxResist, defence.coldMaxResist, defence.lightningMaxResist, defence.chaosMaxResist])
      .toEqual([35, 35, 35, 35]);
    expect(summary.byType.map(row => row.incomingRaw)).toEqual([900, 300, 300, 300, 0]);
    expect(summary.byType[1]!.afterShift).toBe(750);
    expect(defence.effectiveHitPool).toBeLessThan(unstressed.defence.effectiveHitPool);
  });

  it.each([['Min', 7817, 850], ['Average', 8686, 1000], ['Max', 9555, 1150]] as const)(
    'uses the %s preset range until a player customizes the hit', (enemyHitRollMode, expected, custom) => {
      const rawInputs = { ...preset('shaper_ball').rawInputs, enemyHitRollMode };
      expect(simulate('poe1', { rawInputs }).summary).toMatchObject({ totalIncomingRaw: expected, isCustomHit: false });
      expect(simulate('poe1', { rawInputs: { ...rawInputs, enemyColdDamage: 1000 } }).summary)
        .toMatchObject({ totalIncomingRaw: custom, isCustomHit: true });
    });

  it('solves the Always Crit threshold separately and preserves the non-crit baseline', () => {
    const run = (enemyHitCritMode: string, enemyCritChance = 25) => simulate('poe1', { rawInputs: {
      ...physical(1000), enemyHitCritMode, enemyCritChance, enemyCritDamage: 30, simEnemyCritChanceInc: 100,
      simEnemyCritMultiBonus: 20, enemyDamageType: 'Spell',
    } }, [mod('CritExtraDamageReduction', 50), mod('DamageTakenFromCrit', 20, 'MORE')]).summary;
    expect(run('Average')).toMatchObject({ enemyCritEffect: 1.125, totalMitigatedDamage: 1250 });
    expect(run('Never').byType[0]).toMatchObject({ finalTaken: 1000, effectiveMaxHitTaken: 4000, multiplicativeFactors: [] });
    expect(run('Always').byType[0]).toMatchObject({ finalTaken: 1500, effectiveMaxHitTaken: 2667, maxHitTaken: 4000 });
    expect(run('Always', 0).enemyCritEffect).toBe(1);
  });

  it.each([50, 100])('bypasses block and %i%% suppression for Exarch Ball', chance => {
    const baseline = simulate('poe1', preset('exarch_ball')).summary;
    const { summary } = simulate('poe1', preset('exarch_ball'),
      [mod('SpellBlockChance', 70), mod('SpellSuppressionChance', chance)]);
    expect(summary.avoidanceSummary).toMatchObject({ cannotBeBlocked: true, cannotBeSuppressed: true, blockPct: 0, suppressPct: 0 });
    expect(summary.byType.some(row => row.multiplicativeFactors.some(f => f.id === 'spell_suppression'))).toBe(false);
    expect(summary.totalMitigatedDamage).toBe(baseline.totalMitigatedDamage);
    expect(summary.expectedHitsBeforeDeath).toBe(baseline.expectedHitsBeforeDeath);
  });

  it('separates partial block, full block and suppression from the deterministic hit', () => {
    const rawInputs = { ...physical(1000), enemyDamageType: 'Spell', enemyHitIntervalSec: 0.5 };
    const mods = [mod('SpellBlockChance', 50), mod('SpellSuppressionChance', 50)];
    expect(simulate('poe1', { rawInputs }, mods).summary).toMatchObject({
      enemyMissChancePct: 50, unmitigatedDamagePct: 40, expectedHitsBeforeDeath: 10, timeBeforeDeathSec: 5,
    });
    expect(simulate('poe1', { rawInputs }, [...mods, mod('DamageTakenFromBlockedHits', 50)]).summary)
      .toMatchObject({ enemyMissChancePct: 0, unmitigatedDamagePct: 60 });
  });

  it('carries Ward, Guard, ES, mana and life through four Shaper Balls, stopping on death', () => {
    const rawInputs = { ...preset('shaper_ball').rawInputs, enemyHitCount: 4 };
    const mods = [mod('ColdResist', 200), mod('SpellSuppressionChance', 100), mod('Ward', 1000),
      mod('EnergyShield', 1500, 'OVERRIDE'), mod('Mana', 1000, 'OVERRIDE'), mod('DamageTakenFromManaBeforeLife', 30),
      mod('LifeRegen', 1000), mod('EnergyShieldRegen', 1000), mod('ManaRegen', 500)];
    const run = (enemyHitIncludeRecovery: boolean) => simulate('poe1', {
      rawInputs: { ...rawInputs, enemyHitIncludeRecovery }, activeGuardSkill: 'Steelskin',
    }, mods).summary;
    const burst = run(false);
    expect(burst).toMatchObject({ survivesSingleHit: true, survivesAllHits: false, hitsSurvived: 3, hitIntervalSec: 0.35 });
    const [first, second, third, last] = burst.multiHitSteps!;
    expect(first!.wardRemaining).toBe(0);
    expect(first!.guardRemaining).toBe(384);
    expect(first!.esRemaining).toBeCloseTo(1500);
    expect(second!.guardRemaining).toBe(0);
    expect(second!.esRemaining).toBe(0);
    expect(third!.manaRemaining).toBeLessThan(second!.manaRemaining);
    expect(last!.lifeRemaining).toBe(0);
    const recovered = run(true);
    expect(recovered).toMatchObject({ survivesAllHits: true, hitsSurvived: 4 });
    expect(recovered.expectedHitsBeforeDeath!).toBeGreaterThan(burst.expectedHitsBeforeDeath!);
    const lethal = simulate('poe1', { rawInputs }).summary;
    expect(lethal.multiHitSteps).toHaveLength(1);
  });

  it.each(['poe1', 'poe2'] as const)('exposes inspectable %s rows and keeps Total DPS unmapped', game => {
    const build = createEmptyBuild(game);
    build.config.rawInputs = { ...physical(500), simPlayerShocked: true, simMapMinusMaxRes: 10 };
    const { breakdowns, defence } = calculateBuild(build);
    for (const row of breakdowns) {
      expect(row.section, row.label).toBeTruthy();
      expect(row.formulaSteps?.length, row.label).toBeGreaterThan(0);
      for (const part of row.formulaSteps!) {
        expect(part.value).not.toMatch(/undefined|Infinity|NaN/);
        expect(part.labelZh).toBeTruthy();
        expect(part.labelZhTw).toBeTruthy();
      }
    }
    const find = (label: string) => breakdowns.find(row => row.label === label);
    expect(find('Total DPS')).toBeUndefined();
    expect(find('Effective Hit Pool')).toMatchObject({ total: defence.effectiveHitPool, section: 'def_damage_taken' });
    expect(find('Maximum Fire Resistance (%)')?.sources).toContainEqual(
      expect.objectContaining({ source: 'Config: Map -Max Resistances', value: -10 }));
    expect(find('Physical Max Hit')?.sources).toContainEqual(
      expect.objectContaining({ type: 'INC', source: 'Config: Player Shocked', value: game === 'poe1' ? 15 : 20 }));
    for (const name of order) {
      expect(find(name + ' Max Hit')?.total).toBe(defence.mitigationBreakdown!.byType.find(row => row.damageType === name)!.maxHitTaken);
      expect(find(name + ' DoT Pool')).toBeDefined();
    }
  });

  it('spends whole-hit Nightguard, restores Ward after cooldown and caps burst length', () => {
    const rawInputs = { ...physical(100), enemyHitCount: 30, enemyHitIntervalSec: 2 };
    const night = simulate('poe2', { rawInputs }, [mod('Nightguard', 250), mod('NightguardAbsorbsDamage', true, 'FLAG')]).summary;
    expect(night.multiHitSteps).toHaveLength(20);
    expect(night.multiHitSteps!.slice(0, 3).map(s => s.nightguardReservedOnHit)).toEqual([100, 100, 0]);
    expect(night.pools.nightguardRemaining).toBe(50);
    const ward = simulate('poe1', { rawInputs }, [mod('Ward', 100)]).summary;
    expect(ward.multiHitSteps!.slice(0, 3).map(s => s.lifeRemaining)).toEqual([4000, 3900, 3800]);
    const wardRecovered2s = simulate('poe1', { rawInputs: { ...rawInputs, enemyHitIncludeRecovery: true } }, [mod('Ward', 100)]).summary;
    expect(wardRecovered2s.multiHitSteps!.slice(0, 3).map(s => s.lifeRemaining)).toEqual([4000, 4000, 4000]);
    const wardRecovered15s = simulate('poe1', { rawInputs: { ...rawInputs, enemyHitIntervalSec: 1.5, enemyHitIncludeRecovery: true } }, [mod('Ward', 100)]).summary;
    expect(wardRecovered15s.multiHitSteps!.slice(0, 3).map(s => s.lifeRemaining)).toEqual([4000, 3900, 3900]);
  });

  it('applies signed Runic Ward regeneration between hits and never resets it on a timer', () => {
    const rawInputs = { ...physical(100), enemyHitCount: 3, enemyHitIntervalSec: 10, enemyHitIncludeRecovery: true };
    const pools = [mod('Life', 65, 'OVERRIDE'), mod('Ward', 1000, 'OVERRIDE'), mod('NoLifeRegen', true, 'FLAG')];
    const recovered = simulate('poe2', { rawInputs }, pools);
    expect(recovered.defence.netWardRegen).toBe(50);
    expect(recovered.summary.multiHitSteps?.map(s => [s.lifeRemaining, s.wardRemaining]))
      .toEqual([[1, 964], [1, 900], [1, 900]]);

    const draining = simulate('poe2', { rawInputs }, [...pools, mod('WardDegen', 60)]);
    expect(draining.defence.netWardRegen).toBe(-10);
    expect(draining.summary.multiHitSteps?.map(s => s.wardRemaining)).toEqual([964, 764, 564]);

    const depleted = simulate('poe2', { rawInputs: { ...rawInputs, enemyHitIncludeRecovery: false } },
      [mod('Life', 1, 'OVERRIDE'), mod('Ward', 100, 'OVERRIDE')]);
    expect(depleted.summary.multiHitSteps?.map(s => [s.lifeRemaining, s.wardRemaining, s.survived]))
      .toEqual([[1, 0, true], [0, 0, false]]);
  });

  it.each([
    { wardDegen: 150, wardAfterHits: [964, 0], hitsSurvived: 1, expectedEhp: 101 },
    { wardDegen: 80, wardAfterHits: [964, 564, 164], hitsSurvived: 3, expectedEhp: 301 },
  ])('counts $wardDegen Runic Ward loss per second in the timeline and EHP',
    ({ wardDegen, wardAfterHits, hitsSurvived, expectedEhp }) => {
      const rawInputs = { ...physical(100), enemyHitCount: 3, enemyHitIntervalSec: 10 };
      const pools = [mod('Life', 65, 'OVERRIDE'), mod('Ward', 1000, 'OVERRIDE'), mod('NoLifeRegen', true, 'FLAG')];
      const drain = parseModLines([`Lose ${wardDegen} Runic Ward per second`], 'Test', { game: 'poe2' });
      const mods = [...pools, ...drain];
      const baseline = simulate('poe2', { rawInputs }, mods);
      const recovery = simulate('poe2', { rawInputs: { ...rawInputs, enemyHitIncludeRecovery: true } }, mods);

      expect(baseline.defence.effectiveHitPool).toBe(1065);
      expect(recovery.defence).toMatchObject({ life: 65, wardRegen: 50, wardDegen, netWardRegen: 50 - wardDegen });
      expect(recovery.summary.multiHitSteps?.map(step => step.wardRemaining)).toEqual(wardAfterHits);
      expect(recovery.summary.hitsSurvived).toBe(hitsSurvived);
      expect(recovery.summary.multiHitSteps?.[1]?.survived).toBe(hitsSurvived > 1);
      expect(recovery.defence.effectiveHitPool).toBe(expectedEhp);
    });

  it.each([{ blockChance: 0, expectedEhp: 165 }, { blockChance: 20, expectedEhp: 168 }])(
    'drains Runic Ward after Nightguard reservations with $blockChance% block', ({ blockChance, expectedEhp }) => {
      // Partial blocks keep both damaging outcomes in the Nightguard EHP simulation.
      const rawInputs = { ...physical(100), enemyDamageType: 'Melee', enemyHitCount: 3,
        enemyHitIntervalSec: 10, enemyHitIncludeRecovery: true };
      const { defence, summary } = simulate('poe2', { rawInputs }, [
        mod('Life', 65, 'OVERRIDE'), mod('Ward', 1000, 'OVERRIDE'), mod('NoLifeRegen', true, 'FLAG'),
        mod('WardDegen', 150), mod('Nightguard', 64), mod('NightguardAbsorbsDamage', true, 'FLAG'),
        mod('BlockChance', blockChance), mod('DamageTakenFromBlockedHits', 75, 'OVERRIDE'),
      ]);
      expect(summary.avoidanceSummary?.blockPct).toBe(blockChance);
      expect(summary.multiHitSteps).toMatchObject([
        { nightguardReservedOnHit: 64, wardRemaining: 964, survived: true },
        { nightguardReservedOnHit: 0, wardRemaining: 0, survived: false },
      ]);
      expect(defence.effectiveHitPool).toBe(expectedEhp);
    });

  it.each([
    { life: 65, wardAfterHits: [964, 0], expectedEhp: 165 },
    { life: 101, wardAfterHits: [1000, 0, 0], expectedEhp: 1e12 },
  ])('checks EHP after Ward depletion when $life Life recovers between hits', ({ life, wardAfterHits, expectedEhp }) => {
      const rawInputs = { ...physical(100), enemyHitCount: 3, enemyHitIntervalSec: 10, enemyHitIncludeRecovery: true };
      const { defence, summary } = simulate('poe2', { rawInputs }, [
        mod('Life', life, 'OVERRIDE'), mod('Ward', 1000, 'OVERRIDE'), mod('WardDegen', 150), mod('LifeRegen', 100),
      ]);
      expect(summary.multiHitSteps?.map(step => step.wardRemaining)).toEqual(wardAfterHits);
      expect(defence.effectiveHitPool).toBe(expectedEhp);
    });

  it('counts Runic Ward recovery in finite EHP and formats the steady-state ceiling', () => {
    const pools = [mod('Life', 65, 'OVERRIDE'), mod('Ward', 1000, 'OVERRIDE'), mod('NoLifeRegen', true, 'FLAG')];
    const rawInputs = { ...physical(100), enemyHitIntervalSec: 1, enemyHitIncludeRecovery: true };
    const finite = simulate('poe2', { rawInputs }, pools);
    expect(finite.defence.effectiveHitPool).toBe(2051);

    const steady = simulate('poe2', { rawInputs: { ...rawInputs, ...physical(10), enemyHitIntervalSec: 10 } }, pools);
    expect(steady.summary.expectedHitsBeforeDeath).toBe(9999);
    expect(steady.rows().find(r => r.label === 'Effective Hit Pool')?.formulaSteps)
      .toContainEqual(expect.objectContaining({ id: 'capped_status', value: '≥ 1T' }));
  });

  it.each([0, 25])('counts Runic Ward recovery with Nightguard at %i%% enemy crit chance', enemyCritChance => {
    const rawInputs = { ...physical(100), enemyCritChance, enemyHitIntervalSec: 1 };
    const mods = [mod('Life', 65, 'OVERRIDE'), mod('Ward', 1000, 'OVERRIDE'), mod('NoLifeRegen', true, 'FLAG'),
      mod('Nightguard', 64), mod('NightguardAbsorbsDamage', true, 'FLAG')];
    const baseline = simulate('poe2', { rawInputs }, mods);
    const recovery = simulate('poe2', { rawInputs: { ...rawInputs, enemyHitIncludeRecovery: true } }, mods);
    expect(recovery.defence.effectiveHitPool).toBeGreaterThan(baseline.defence.effectiveHitPool + 500);
    expect(recovery.defence.effectiveHitPool).toBeLessThan(2500);
  });

  it.each(['poe1', 'poe2'] as const)('marks Chaos Inoculation immunity (including under enemy damage scaling) and Nightguard single-hit caps without exposing raw 1e12 ceilings (%s)', game => {
    for (const enemyInc of [0, 20, -20]) {
      const ciSim = simulate(
        game,
        {
          rawInputs: {
            ...physical(0),
            enemyChaosDamage: 1000,
            enemyDamageType: 'Chaos',
          },
        },
        [
          mod('Life', 1, 'OVERRIDE'),
          mod('EnergyShield', 4000, 'OVERRIDE'),
          mod('ChaosImmune', true, 'FLAG'),
        ],
        undefined,
        enemyInc ? [mod('Damage', enemyInc, 'INC')] : [],
      );
      expect(ciSim.defence.maxChaosHitTaken).toBe(1e12);
      const chaosMit = ciSim.summary.byType.find(r => r.damageType === 'Chaos')!;
      expect(chaosMit.maxHitBreakdown).toMatchObject({ immune: true, usedPool: 0, overallTakenMult: 0 });
      expect(chaosMit.maxHitBreakdown?.solverCapped).toBeUndefined();
      const allRows = ciSim.rows();
      const chaosRow = allRows.find(r => r.label === 'Chaos Max Hit')!;
      const ehpRow = allRows.find(r => r.label === 'Effective Hit Pool')!;
      expect(chaosRow.formulaSteps?.some(s => s.id === 'immune_status')).toBe(true);
      expect(ehpRow.formulaSteps?.some(s => s.id === 'immune_status')).toBe(true);
      expect(chaosRow.formulaSteps?.some(s => s.op === '÷')).toBe(false);
      expect(JSON.stringify(chaosRow.formulaSteps)).not.toContain('1,000,000,000,000');
      expect(JSON.stringify(chaosRow.breakdownTable)).not.toContain('1,000,000,000,000');
      expect(JSON.stringify(ehpRow.formulaSteps)).not.toContain('1,000,000,000,000');
      expect(chaosRow.breakdownTable?.rows[0]?.cells).toMatchObject({
        pool: game === 'poe1' ? '1' : '2,001',
        incoming: '—',
        taken: '0',
      });
    }

    if (game === 'poe2') {
      for (const enemyCritChance of [0, 5]) {
        const ng = simulate(
          'poe2',
          { rawInputs: { ...physical(1000), enemyCritChance } },
          [mod('Nightguard', 1e13), mod('NightguardAbsorbsDamage', true, 'FLAG')],
        );
        expect(ng.defence.effectiveHitPool).toBe(1e12);
        const physMit = ng.summary.byType.find(r => r.damageType === 'Physical')!;
        expect(physMit.maxHitBreakdown?.solverCapped).toBe(true);
        const allRows = ng.rows();
        const physRow = allRows.find(r => r.label === 'Physical Max Hit')!;
        const ehpRow = allRows.find(r => r.label === 'Effective Hit Pool')!;
        expect(physRow.formulaSteps?.some(s => s.id === 'capped_status')).toBe(true);
        expect(ehpRow.formulaSteps?.find(s => s.id === 'capped_status')?.value).toBe('≥ 1T');
        expect(physRow.formulaSteps?.some(s => s.op === '÷')).toBe(false);
        expect(physRow.formulaSteps?.find(s => s.id === 'used_pool')?.value).toBe('≥ 1T');
        expect(physRow.formulaSteps?.find(s => s.id === 'capped_status')?.value).toBe('≥ 1T');
        expect(physRow.breakdownTable?.rows[0]?.cells.pool).toBe('≥ 1T');
        expect(JSON.stringify(allRows.map(r => [r.formulaSteps, r.breakdownTable]))).not.toContain('1,000,000,000,000');
      }

      // Runic Ward depletes once on hit #1 and must not be double-counted via Nightguard step batching.
      const runicWardNg = simulate(
        'poe2',
        { rawInputs: { ...physical(600), enemyCritChance: 0 } },
        [
          mod('Life', 500, 'OVERRIDE'),
          mod('Ward', 100, 'OVERRIDE'),
          mod('Nightguard', 1000),
          mod('NightguardAbsorbsDamage', true, 'FLAG'),
        ],
      );
      expect(runicWardNg.defence.effectiveHitPool).toBe(1100);

      // Finite Nightguard pools across the 1e8 simulation cutoff stay exact without triggering a false 1e12 ceiling,
      // while pools whose true lower bound reaches 1e12 cap cleanly at 1e12.
      const finiteNg100m = simulate(
        'poe2',
        { rawInputs: { ...physical(1000), enemyCritChance: 0 } },
        [mod('Nightguard', 1e8), mod('NightguardAbsorbsDamage', true, 'FLAG')],
      );
      expect(finiteNg100m.defence.effectiveHitPool).toBe(100_004_000);
      expect(
        finiteNg100m.rows().find(r => r.label === 'Effective Hit Pool')?.formulaSteps?.some(s => s.id === 'capped_status'),
      ).toBe(false);

      const finiteNg500b = simulate(
        'poe2',
        { rawInputs: { ...physical(1000), enemyCritChance: 0 } },
        [mod('Nightguard', 5e11), mod('NightguardAbsorbsDamage', true, 'FLAG')],
      );
      expect(finiteNg500b.defence.effectiveHitPool).toBe(500_000_004_000);
      expect(
        finiteNg500b.rows().find(r => r.label === 'Effective Hit Pool')?.formulaSteps?.some(s => s.id === 'capped_status'),
      ).toBe(false);

      const ceilingNg1t = simulate(
        'poe2',
        { rawInputs: { ...physical(1000), enemyCritChance: 0 } },
        [mod('Nightguard', 1e12), mod('NightguardAbsorbsDamage', true, 'FLAG')],
      );
      expect(ceilingNg1t.defence.effectiveHitPool).toBe(1e12);
      expect(
        ceilingNg1t.rows().find(r => r.label === 'Effective Hit Pool')?.formulaSteps?.find(s => s.id === 'capped_status')?.value,
      ).toBe('≥ 1T');
    }
  });
});

describe('PoE 1 boss skill hit mechanics', () => {
  it('applies source and target increases to converted Physical damage only, then scales the whole hit by crit', () => {
    const { summary } = simulate('poe1', {
      enemyLevel: 40, rawInputs: {
        presetBossSkills: 'Sirus Meteor', enemyPhysicalDamage: 400, enemyFireDamage: 100,
        enemyCritChance: 100, enemyCritDamage: 50, enemyPhysicalOverwhelm: 7,
      },
    }, [], undefined, [mod('PhysicalDamage', 50, 'INC'), mod('FireDamage', 20, 'INC')]);
    // Level 40 doubles the two elemental conversions. Chaos gets no monster bonus.
    // Fire = (100 × 1.2 + 200 × 1.7) × 1.5.
    expect(summary.byType.map(row => row.incomingRaw)).toEqual([225, 690, 0, 450, 225]);
    expect(summary.byType[0]!.enemyOverwhelmPct).toBeCloseTo(7);
    expect(summary.isCustomHit).toBe(true);
  });

  it('uses the rolled pre-conversion total only while a native hit remains unedited', () => {
    const run = (overrides: BuildConfig['rawInputs']) => simulate('poe1', {
      rawInputs: { ...preset('uber_maven_memory_game').rawInputs, ...overrides },
    }, [mod('FireResist', 60), mod('ColdResist', 60), mod('LightningResist', 60)]);
    for (const enemyHitRollMode of ['Min', 'Average', 'Max']) {
      // 4000 life at zero resistance, with a fourfold monster conversion bonus.
      expect(run({ enemyHitRollMode }).defence.effectiveHitPool).toBe(1000);
    }
    expect(run({ enemyFireDamage: 100 }).defence.effectiveHitPool).toBe(4000);
  });

  it('honours a Desktop roll of zero and explicit speed, category lock and matching penetration', () => {
    const rawInputs = {
      presetBossSkills: 'Shaper Ball', enemyDamageRollRange: 0, enemyDamageType: 'Melee',
      enemySpeed: 800, enemyColdPen: 25, enemyColdDamage: '',
    };
    const run = (overrides: BuildConfig['rawInputs']) => simulate('poe1', {
      enemyLevel: 84, rawInputs: { ...rawInputs, ...overrides },
    }).summary;
    const summary = run({});
    expect(summary).toMatchObject({ isCustomHit: false, category: 'SpellProjectile', hitIntervalSec: 0.8 });
    expect(summary.byType[2]).toMatchObject({ incomingRaw: 9588, enemyPenPct: 25, enemyPenSource: 'custom' });
    expect(run({ enemyColdPen: 0, enemyHitIntervalSec: 0.25 })).toMatchObject({ isCustomHit: true, hitIntervalSec: 0.25 });
    expect(run({ enemyColdPen: '' }).byType[2]).toMatchObject({ enemyPenSource: 'preset', enemyPenPresetId: 'shaper_ball' });
  });

  it.each(['Shaper Beam', 'Cortex Ground Degen'])('ignores hit overrides and suppresses hit-only survival telemetry for the %s DoT', presetBossSkills => {
    const { summary, defence } = simulate('poe1', {
      enemyIsBoss: 'Pinnacle',
      rawInputs: { presetBossSkills, enemyFireDamage: 500, enemyFirePen: 12, enemyPhysicalOverwhelm: 10 },
    });
    expect(summary.byType.every(row => !row.incomingRaw && !row.enemyPenPct && !row.enemyOverwhelmPct)).toBe(true);
    expect(defence.effectiveHitPool).toBe(0);
    expect(summary.expectedHitsBeforeDeath).toBeUndefined();
    expect(summary.timeBeforeDeathSec).toBeUndefined();
    expect(summary.unmitigatedDamagePct).toBeUndefined();
    expect(summary.enemyMissChancePct).toBeUndefined();
    expect(summary.avoidanceSummary).toBeUndefined();
  });

  it('honours undodgeable attacks from both a native preset and enemy flags', () => {
    const mods = [mod('AttackDodgeChance', 50)];
    const slam = simulate('poe1', preset('uber_shaper_slam'), mods);
    const flagged = simulate('poe1', preset('shaper_slam'), mods, undefined, [mod('CannotBeDodged', true, 'FLAG')]);
    for (const { summary } of [slam, flagged]) {
      expect(summary.avoidanceSummary).toMatchObject({ cannotBeDodged: true, dodgePct: 0 });
      expect(summary.enemyMissChancePct).toBe(0);
    }
    expect(simulate('poe1', preset('shaper_slam'), mods).summary.enemyMissChancePct).toBe(50);
  });

  it('adds Alluring Abyss to existing increased damage without writing to the shared enemy DB', () => {
    const build = createEmptyBuild('poe1');
    Object.assign(build.config, preset('uber_atziri_flameblast'));
    const setup = runCalcSetup(build);
    setup.auraEnemyDb.addMod(mod('Damage', 20, 'INC'));
    const { defence } = runCalcDefence(build, setup);
    expect(defence.mitigationBreakdown!.byType[1]!.maxHitBreakdown!.enemyDamageMult).toBe(1.8);
    expect(setup.auraEnemyDb.sum('INC', 'Damage')).toBe(20);
  });
});

describe('Desktop boss skills on imported PoE 1 builds', () => {
  beforeAll(registerOracleData);
  const base = snapshots.find(s => s.id === 'poe1_eternal_damnation_juggernaut_defence')!;
  function juggernaut(skill: string, extra = '', tier = 'Uber') {
    const build = xmlToBuild(base.xml.replace('<Input name="enemyIsBoss" string="Uber"/>', `
      <Input name="enemyIsBoss" string="${tier}"/>
      <Input name="presetBossSkills" string="${skill}"/>${extra}`));
    const { defence } = calculateBuild(build);
    return { defence, summary: defence.mitigationBreakdown! };
  }

  it('keeps Exarch Ball restrictions and zero penetration after a single damage edit', () => {
    const { defence, summary } = juggernaut('Exarch Ball', '<Input name="enemyFireDamage" number="15"/>');
    expect(summary).toMatchObject({
      presetId: 'uber_exarch_ball', isCustomHit: true, totalIncomingRaw: 15,
      avoidanceSummary: { cannotBeBlocked: true, cannotBeSuppressed: true, cannotBeDodged: true, blockPct: 0 },
    });
    expect(summary.byType.every(row => row.enemyPenPct === 0)).toBe(true);
    expect(defence.maxFireHitTaken).toBe(124564);
  });

  it('keeps independent penetration overrides on Memory Game', () => {
    const { summary } = juggernaut('Maven Memory Game', '<Input name="enemyFirePen" number="15"/>');
    expect(summary).toMatchObject({ presetId: 'uber_maven_memory_game', isCustomHit: true });
    expect(summary.byType.map(row => row.enemyPenPct)).toEqual([0, 15, 0, 0, 0]);
    expect(summary.byType[1]).toMatchObject({ enemyPenSource: 'custom', incomingRaw: 40820 });
    expect(summary.byType[1]!.enemyPenPresetId).toBeUndefined();
  });

  it('caps the three Memory Game conversions at 100% and computes EHP from the original 30,615 hit', () => {
    const { defence, summary } = juggernaut('Maven Memory Game');
    expect(summary).toMatchObject({ presetId: 'uber_maven_memory_game', isCustomHit: false, hitIntervalSec: 7.5 });
    expect(summary.byType.map(row => row.incomingRaw)).toEqual([0, 40820, 40820, 40820, 0]);
    const { oracle } = snapshots.find(s => s.id === 'poe1_uber_maven_memory_game_eternal_damnation')!;
    expect(Math.abs(defence.effectiveHitPool / oracle.TotalEHP! - 1)).toBeLessThanOrEqual(0.005);
    for (const row of summary.byType) {
      if (row.damageType === 'Chaos') continue;
      expect(row.maxHitTaken).toBe(oracle[row.damageType + 'MaximumHitTaken']);
    }
    const native = xmlToBuild(base.xml);
    Object.assign(native.config, buildEnemyHitConfigPatchFromPreset(
      native.config.rawInputs, findBossSkillPreset('poe1', 'uber_maven_memory_game')!, native.config,
    ));
    expect(calculateBuild(native).defence.effectiveHitPool).toBe(defence.effectiveHitPool);
  });

  it('resolves Uber Maven Fireball from the level 85 monster damage table', () => {
    const { summary } = juggernaut('Maven Fireball');
    expect(summary.byType[1]).toMatchObject({
      incomingRaw: 35349, enemyPenPct: 30, enemyPenSource: 'preset', enemyPenPresetId: 'uber_maven_fireball',
    });
  });

  it('keeps Sirus Meteor blockable and suppressible with no Cold component', () => {
    const { summary } = juggernaut('Sirus Meteor');
    expect(summary.byType.map(row => row.incomingRaw)).toEqual([12466.5, 49866, 0, 49866, 12466.5]);
    expect(summary.avoidanceSummary).toMatchObject({ cannotBeBlocked: false, cannotBeSuppressed: false, blockPct: 44 });
    const native = simulate('poe1', preset('sirus_meteor'), [mod('SpellSuppressionChance', 50)]);
    expect(native.summary.avoidanceSummary).toMatchObject({ cannotBeBlocked: false, suppressPct: 50 });
  });

  it.each(['Pinnacle', 'Uber'])('applies Alluring Abyss to %s Atziri Flameblast', tier => {
    const { summary, defence } = juggernaut('Atziri Flameblast', '', tier);
    expect(summary.byType[1]).toMatchObject({
      enemyPenPct: 10, enemyPenPresetId: 'uber_atziri_flameblast', maxHitBreakdown: { enemyDamageMult: 1.6 },
    });
    expect(defence.maxFireHitTaken).toBe(38926);
  });

  it.each([0, 50])('keeps Exarch Ball EHP unchanged at %i%% spell dodge', chance => {
    const build = xmlToBuild(`<PathOfBuilding><Build className="Witch" level="90"/>
      <Config><Input name="enemyIsBoss" string="Uber"/><Input name="presetBossSkills" string="Exarch Ball"/></Config>
    </PathOfBuilding>`);
    const setup = runCalcSetup(build);
    setup.db.addMod(mod('SpellDodgeChance', chance));
    const { defence } = runCalcDefence(build, setup);
    expect(defence.effectiveHitPool).toBe(703);
    expect(defence.mitigationBreakdown).toMatchObject({
      enemyCritEffect: 1, avoidanceSummary: { cannotBeDodged: true, dodgePct: 0 },
    });
  });

  it('matches Desktop PoB 1 enemyLevel cap (85), 0-level fallback, and Boss/None/Pinnacle Shaper Ball hits on import and untouched export', () => {
    const withoutExplicitLevel = base.xml.replace('<Input name="enemyLevel" number="85"/>', '');
    for (const tier of ['Boss', 'None'] as const) {
      const build = xmlToBuild(withoutExplicitLevel.replace(
        '<Input name="enemyIsBoss" string="Uber"/>',
        `<Input name="enemyIsBoss" string="${tier}"/><Input name="presetBossSkills" string="Shaper Ball"/>`,
      ));
      expect(build.config.enemyLevel).toBe(85);
      const calc = calculateBuild(build).defence.mitigationBreakdown!;
      expect(calc.byType[2]).toMatchObject({ incomingRaw: 13584, enemyPenPct: 25 });
    }
    const pinnacleBuild = xmlToBuild(withoutExplicitLevel.replace(
      '<Input name="enemyIsBoss" string="Uber"/>',
      `<Input name="enemyIsBoss" string="Pinnacle"/><Input name="presetBossSkills" string="Shaper Ball"/>`,
    ));
    expect(pinnacleBuild.config.enemyLevel).toBe(84);
    expect(calculateBuild(pinnacleBuild).defence.mitigationBreakdown!.byType[2]).toMatchObject({
      incomingRaw: 12944, enemyPenPct: 25,
    });

    for (const rawLevel of [0, 100] as const) {
      const imported = xmlToBuild(withoutExplicitLevel.replace(
        '<Input name="enemyIsBoss" string="Uber"/>',
        `<Input name="enemyIsBoss" string="Uber"/><Input name="enemyLevel" number="${rawLevel}"/><Input name="presetBossSkills" string="Shaper Ball"/>`,
      ));
      expect(calculateBuild(imported).defence.mitigationBreakdown!.byType[2]).toMatchObject({
        incomingRaw: 13584, enemyPenPct: 40,
      });
      // Direct config mutation without going through codec also clamps/resolves identically
      imported.config.enemyLevel = rawLevel;
      expect(calculateBuild(imported).defence.mitigationBreakdown!.byType[2]).toMatchObject({
        incomingRaw: 13584, enemyPenPct: 40,
      });
    }
  });

  it('keeps identical hit, penetration, block, and EHP before and after untouched round-trip when bossSkillPreset=custom supersedes a stale Desktop skill', () => {
    const mixedXml = base.xml.replace(
      '<Input name="enemyIsBoss" string="Uber"/>',
      `<Input name="enemyIsBoss" string="Uber"/>
      <Input name="bossSkillPreset" string="custom"/>
      <Input name="presetBossSkills" string="Shaper Ball"/>
      <Input name="enemyFirePen" number="15"/>`,
    );
    const initial = xmlToBuild(mixedXml);
    const reimported = xmlToBuild(buildToPobXml(initial));
    // Also verify direct in-memory conflicting rawInputs without codec preprocessing
    const inMemory = xmlToBuild(base.xml);
    inMemory.config.rawInputs = {
      ...inMemory.config.rawInputs,
      bossSkillPreset: 'custom',
      presetBossSkills: 'Shaper Ball',
      enemyFirePen: 15,
    };
    for (const candidate of [initial, reimported, inMemory]) {
      const { defence } = calculateBuild(candidate);
      const summary = defence.mitigationBreakdown!;
      expect(summary.byType.map(r => r.incomingRaw)).toEqual([3044, 3044, 3044, 3044, 761]);
      expect(summary.byType.map(r => r.enemyPenPct)).toEqual([0, 15, 8, 8, 0]);
      expect(summary.avoidanceSummary?.blockPct).toBe(48);
      expect(defence.effectiveHitPool).toBe(52968);
    }
  });

  it('computes 26,453 EHP on legacy v0.9.87 34,000×3 Uber Maven shares and preserves native preset mechanics across Desktop XML export and reimport', { timeout: 60_000 }, () => {
    const legacyMaven = xmlToBuild(base.xml.replace(
      '<Input name="enemyIsBoss" string="Uber"/>',
      `<Input name="enemyIsBoss" string="Uber"/>
      <Input name="bossSkillPreset" string="uber_maven_memory_game"/>
      <Input name="enemyDamageType" string="Spell"/>
      <Input name="enemyPhysicalDamage" number="0"/>
      <Input name="enemyFireDamage" number="34000"/>
      <Input name="enemyColdDamage" number="34000"/>
      <Input name="enemyLightningDamage" number="34000"/>
      <Input name="enemyChaosDamage" number="0"/>
      <Input name="enemyFirePen" number="15"/>
      <Input name="enemyColdPen" number="15"/>
      <Input name="enemyLightningPen" number="15"/>`,
    ));
    for (const candidate of [legacyMaven, xmlToBuild(buildToPobXml(legacyMaven))]) {
      const { defence } = calculateBuild(candidate);
      expect(defence.mitigationBreakdown!.byType.map(r => r.incomingRaw)).toEqual([0, 34000, 34000, 34000, 0]);
      expect(defence.mitigationBreakdown!.byType.map(r => r.enemyPenPct)).toEqual([0, 0, 0, 0, 0]);
      expect(defence.mitigationBreakdown!.avoidanceSummary).toMatchObject({
        cannotBeBlocked: true, cannotBeDodged: true, cannotBeSuppressed: true, blockPct: 0,
      });
      expect(defence.effectiveHitPool).toBe(26453);
    }

    const expectedByPreset = [
      ['uber_maven_memory_game', 26453, 'Maven Memory Game'],
      ['uber_exarch_ball', 124564, 'Exarch Ball'],
      ['uber_shaper_slam', 6988, 'Shaper Slam'],
      ['uber_atziri_flameblast', 46012, 'Atziri Flameblast'],
    ] as const;
    for (const [presetId, expectedEhp, expectedDesktopName] of expectedByPreset) {
      const selected = xmlToBuild(base.xml);
      Object.assign(
        selected.config,
        buildEnemyHitConfigPatchFromPreset(selected.config.rawInputs, findBossSkillPreset('poe1', presetId)!, selected.config),
      );
      expect(calculateBuild(selected).defence.effectiveHitPool).toBe(expectedEhp);
      const exportedXml = buildToPobXml(selected);
      expect(exportedXml).toContain(`<Input name="presetBossSkills" string="${expectedDesktopName}" />`);
      expect(exportedXml).toContain('<Input name="enemyIsBoss" string="Uber" />');
      const reimported = xmlToBuild(exportedXml);
      expect(calculateBuild(reimported).defence.effectiveHitPool).toBe(expectedEhp);
      // Also strip WebPoB `bossSkillPreset` to simulate pure Desktop PoB 1 evaluating only `presetBossSkills` + exported inputs!
      const desktopOnlyXml = exportedXml.replace(/<Input name="bossSkillPreset"[^/]*\/>/g, '');
      const desktopEvaluated = calculateBuild(xmlToBuild(desktopOnlyXml));
      expect(desktopEvaluated.defence.effectiveHitPool).toBe(expectedEhp);
    }

    // Editing Enemy Level below Lv.80 (72 -> 3.6x monsterPhysConversionMult) scales converted components consistently
    // across initial calc, display helper, Desktop-only XML evaluation, and WebPoB reimport.
    for (const presetId of ['uber_sirus_meteor', 'sirus_meteor', 'uber_maven_memory_game', 'maven_memory_game'] as const) {
      const b72 = xmlToBuild(base.xml);
      Object.assign(
        b72.config,
        buildEnemyHitConfigPatchFromPreset(b72.config.rawInputs, findBossSkillPreset('poe1', presetId)!, b72.config),
      );
      b72.config.enemyLevel = 72;
      const beforeCalc = calculateBuild(b72);
      const beforeComponents = beforeCalc.defence.mitigationBreakdown!.byType.map(r => r.incomingRaw);
      const exported72 = buildToPobXml(b72);
      const afterCalc = calculateBuild(xmlToBuild(exported72));
      const desktop72Calc = calculateBuild(xmlToBuild(exported72.replace(/<Input name="bossSkillPreset"[^/]*\/>/g, '')));
      expect(afterCalc.defence.mitigationBreakdown!.byType.map(r => r.incomingRaw)).toEqual(beforeComponents);
      expect(afterCalc.defence.effectiveHitPool).toBe(beforeCalc.defence.effectiveHitPool);
      expect(desktop72Calc.defence.mitigationBreakdown!.byType.map(r => r.incomingRaw)).toEqual(beforeComponents);
      expect(desktop72Calc.defence.effectiveHitPool).toBe(beforeCalc.defence.effectiveHitPool);
    }

    // Historical 5-component Sirus Meteor shares keep 5 equal components and 0% pen without double-conversion
    for (const [id, tier, lv, val, expectedEhp] of [
      ['uber_sirus_meteor', 'Uber', 85, 11647, 29636],
      ['sirus_meteor', 'Pinnacle', 84, 6851, 40786],
    ] as const) {
      const hist = xmlToBuild(base.xml.replace(
        '<Input name="enemyIsBoss" string="Uber"/>',
        `<Input name="enemyLevel" number="${lv}"/>
    <Input name="enemyIsBoss" string="${tier}"/>
    <Input name="bossSkillPreset" string="${id}"/>
    <Input name="enemyDamageType" string="Spell"/>
    <Input name="enemyPhysicalDamage" number="${val}"/>
    <Input name="enemyFireDamage" number="${val}"/>
    <Input name="enemyColdDamage" number="${val}"/>
    <Input name="enemyLightningDamage" number="${val}"/>
    <Input name="enemyChaosDamage" number="${val}"/>`,
      ));
      const histXml = buildToPobXml(hist);
      for (const candidate of [hist, xmlToBuild(histXml), xmlToBuild(histXml.replace(/<Input name="bossSkillPreset"[^/]*\/>/g, ''))]) {
        const { defence } = calculateBuild(candidate);
        expect(defence.mitigationBreakdown!.byType.map(r => r.incomingRaw)).toEqual([val, val, val, val, val]);
        expect(defence.mitigationBreakdown!.byType.map(r => r.enemyPenPct)).toEqual([0, 0, 0, 0, 0]);
        expect(defence.effectiveHitPool).toBe(expectedEhp);
      }
      // Unconverted historical 5-component Meteor control with +100% Phys as Extra Ele derives gain from its Physical fifth
      // and lowers EHP instead of inflating the raw EHP base.
      const histStressed = structuredClone(hist);
      histStressed.config.rawInputs = { ...histStressed.config.rawInputs, simMapPhysAsExtraEle: 100 };
      const histStressedCalc = calculateBuild(histStressed).defence;
      const expectedWithExtra = Math.round((val + val / 3) * 100) / 100;
      expect(histStressedCalc.mitigationBreakdown!.byType.map(r => r.incomingRaw)).toEqual([
        val,
        expectedWithExtra,
        expectedWithExtra,
        expectedWithExtra,
        val,
      ]);
      expect(histStressedCalc.effectiveHitPool).toBeLessThan(expectedEhp);
      expect(calculateBuild(xmlToBuild(buildToPobXml(histStressed))).defence.effectiveHitPool).toBe(histStressedCalc.effectiveHitPool);
    }

    // R10-P2-1: +100% Phys as Extra Ele stress simulation on converted PoE 1 boss skills uses the pre-conversion Physical base
    // on both imported Desktop and native WebPoB paths while preserving the pre-gain EHP numerator.
    const mavenGolden = snapshots.find(s => s.id === 'poe1_uber_maven_memory_game_eternal_damnation')!;
    const goldenImportedOff = xmlToBuild(mavenGolden.xml);
    const goldenImportedOn = structuredClone(goldenImportedOff);
    goldenImportedOn.config.rawInputs = { ...goldenImportedOn.config.rawInputs, simMapPhysAsExtraEle: 100 };
    const goldenNativeOn = xmlToBuild(mavenGolden.xml);
    Object.assign(
      goldenNativeOn.config,
      buildEnemyHitConfigPatchFromPreset(
        goldenNativeOn.config.rawInputs,
        findBossSkillPreset('poe1', 'uber_maven_memory_game')!,
        goldenNativeOn.config,
      ),
    );
    goldenNativeOn.config.rawInputs = { ...goldenNativeOn.config.rawInputs, simMapPhysAsExtraEle: 100 };
    const goldenCalcOff = calculateBuild(goldenImportedOff).defence;
    const goldenCalcImpOn = calculateBuild(goldenImportedOn).defence;
    const goldenCalcNatOn = calculateBuild(goldenNativeOn).defence;
    expect(goldenCalcOff.effectiveHitPool).toBe(26453);
    expect(goldenCalcImpOn.mitigationBreakdown!.byType.map(r => r.incomingRaw)).toEqual([0, 51025, 51025, 51025, 0]);
    expect(goldenCalcNatOn.mitigationBreakdown!.byType.map(r => r.incomingRaw)).toEqual([0, 51025, 51025, 51025, 0]);
    expect(goldenCalcNatOn.mitigationBreakdown!.byType.map(r => r.finalTaken)).toEqual(
      goldenCalcImpOn.mitigationBreakdown!.byType.map(r => r.finalTaken),
    );
    expect(goldenCalcImpOn.effectiveHitPool).toBe(goldenCalcNatOn.effectiveHitPool);
    expect(goldenCalcImpOn.effectiveHitPool).toBeLessThan(goldenCalcOff.effectiveHitPool);
    expect(Math.abs(goldenCalcImpOn.effectiveHitPool - 21143.28) / 21143.28).toBeLessThan(0.005);

    const convertedPairs = [
      {
        id: 'uber_maven_memory_game',
        upstreamName: 'Maven Memory Game',
        tier: 'Uber',
        unstressedEhp: 26453,
        luajitStressedEhp: 21143.28,
        luajitRollStressedEhp: { Min: 21144.57, Max: 21151.17 },
        stressedRaw: [0, 51025, 51025, 51025, 0],
      },
      {
        id: 'maven_memory_game',
        upstreamName: 'Maven Memory Game',
        tier: 'Pinnacle',
        unstressedEhp: 26453,
        luajitStressedEhp: 21153.01,
        luajitRollStressedEhp: { Min: 21144.50, Max: 21150.56 },
        stressedRaw: [0, 48205, 48205, 48205, 0],
      },
      {
        id: 'uber_sirus_meteor',
        upstreamName: 'Sirus Meteor',
        tier: 'Uber',
        unstressedEhp: 18765,
        luajitStressedEhp: 16292.40,
        luajitRollStressedEhp: { Min: 18265.02, Max: 15791.67 },
        stressedRaw: [12466.5, 66488, 16622, 66488, 12466.5],
      },
      {
        id: 'sirus_meteor',
        upstreamName: 'Sirus Meteor',
        tier: 'Pinnacle',
        unstressedEhp: 23265,
        luajitStressedEhp: 19595.37,
        luajitRollStressedEhp: { Min: 21915.43, Max: 18860.61 },
        stressedRaw: [7815.25, 41681.33, 10420.33, 41681.33, 7815.25],
      },
    ] as const;

    for (const pair of convertedPairs) {
      const presetDef = findBossSkillPreset('poe1', pair.id)!;
      const nativeOff = xmlToBuild(base.xml);
      Object.assign(
        nativeOff.config,
        buildEnemyHitConfigPatchFromPreset(nativeOff.config.rawInputs, presetDef, nativeOff.config),
      );
      const nativeOffXml = buildToPobXml(nativeOff);
      const importedOff = xmlToBuild(nativeOffXml.replace(/<Input name="bossSkillPreset"[^/]*\/>/g, ''));

      const nativeOffDef = calculateBuild(nativeOff).defence;
      const importedOffDef = calculateBuild(importedOff).defence;
      expect(nativeOffDef.effectiveHitPool, `${pair.id} off`).toBe(pair.unstressedEhp);
      expect(importedOffDef.effectiveHitPool, `${pair.id} imported off`).toBe(pair.unstressedEhp);

      const nativeOn = structuredClone(nativeOff);
      nativeOn.config.rawInputs = { ...nativeOn.config.rawInputs, simMapPhysAsExtraEle: 100 };
      const nativeOnXml = buildToPobXml(nativeOn);
      const importedOn = xmlToBuild(nativeOnXml.replace(/<Input name="bossSkillPreset"[^/]*\/>/g, ''));
      const reimportedNativeOn = xmlToBuild(nativeOnXml);

      const nativeOnDef = calculateBuild(nativeOn).defence;
      const importedOnDef = calculateBuild(importedOn).defence;
      const reimportedOnDef = calculateBuild(reimportedNativeOn).defence;

      expect(nativeOnDef.mitigationBreakdown!.byType.map(r => r.incomingRaw), `${pair.id} native stressed raw`).toEqual([...pair.stressedRaw]);
      expect(importedOnDef.mitigationBreakdown!.byType.map(r => r.incomingRaw), `${pair.id} imported stressed raw`).toEqual([...pair.stressedRaw]);
      expect(reimportedOnDef.mitigationBreakdown!.byType.map(r => r.incomingRaw), `${pair.id} reimported stressed raw`).toEqual([...pair.stressedRaw]);
      expect(nativeOnDef.effectiveHitPool, `${pair.id} native vs imported EHP`).toBe(importedOnDef.effectiveHitPool);
      expect(reimportedOnDef.effectiveHitPool, `${pair.id} first export EHP`).toBe(nativeOnDef.effectiveHitPool);
      expect(nativeOnDef.effectiveHitPool, `${pair.id} stressed < unstressed`).toBeLessThan(pair.unstressedEhp);
      expect(
        Math.abs(nativeOnDef.effectiveHitPool - pair.luajitStressedEhp) / pair.luajitStressedEhp,
        `${pair.id} LuaJIT parity (${nativeOnDef.effectiveHitPool} vs ${pair.luajitStressedEhp})`,
      ).toBeLessThan(0.005);

      // Lower enemy level (72 -> 3.6x monsterPhysConversionMult) with stress toggle off and on
      const native72Off = structuredClone(nativeOff);
      native72Off.config.enemyLevel = 72;
      const native72On = structuredClone(nativeOn);
      native72On.config.enemyLevel = 72;
      const native72OnXml = buildToPobXml(native72On);
      const imported72On = xmlToBuild(native72OnXml.replace(/<Input name="bossSkillPreset"[^/]*\/>/g, ''));
      const def72Off = calculateBuild(native72Off).defence;
      const def72NatOn = calculateBuild(native72On).defence;
      const def72ImpOn = calculateBuild(imported72On).defence;
      expect(def72NatOn.mitigationBreakdown!.byType.map(r => r.incomingRaw), `${pair.id} lv72 raw`).toEqual(
        def72ImpOn.mitigationBreakdown!.byType.map(r => r.incomingRaw),
      );
      expect(def72NatOn.effectiveHitPool, `${pair.id} lv72 parity`).toBe(def72ImpOn.effectiveHitPool);
      expect(def72NatOn.effectiveHitPool, `${pair.id} lv72 lower EHP`).toBeLessThan(def72Off.effectiveHitPool);

      // R11-P2-1: Min and Max rolls across native, pure imported Desktop XML, single-tag stripped XML (default level & Lv.72),
      // actual Desktop rollRange 0/100 endpoints, and selector display helpers
      const pureDesktopBase = xmlToBuild(
        base.xml.replace(
          '<Input name="enemyIsBoss" string="Uber"/>',
          `<Input name="enemyIsBoss" string="${pair.tier}"/>\n    <Input name="presetBossSkills" string="${pair.upstreamName}"/>`,
        ),
      );
      for (const rollMode of ['Min', 'Max'] as const) {
        const endpointRange = rollMode === 'Min' ? 0 : 100;

        // 1. Selector display parity (Calcs & Configuration)
        const desktopSkillEval = resolveActiveDesktopPoe1BossSkill('poe1', pureDesktopBase.config, pureDesktopBase.level)!;
        expect(
          resolveDesktopBossSkillDisplayDamage(desktopSkillEval, pureDesktopBase.config.rawInputs, rollMode),
          `${pair.id} ${rollMode} display parity`,
        ).toEqual(resolveNativeBossPresetDisplayDamage(presetDef, nativeOff.config.rawInputs, rollMode, true, presetDef.enemyLevel));

        // 2. Default level: native vs pure imported Desktop vs single-tag stripped XML vs actual Desktop rollRange endpoint (stress off & on)
        const rollOff = structuredClone(nativeOff);
        rollOff.config.rawInputs = { ...rollOff.config.rawInputs, enemyHitRollMode: rollMode };
        const rollOffXml = buildToPobXml(rollOff);
        const singleTagOff = xmlToBuild(rollOffXml.replace(/<Input name="bossSkillPreset"[^/]*\/>/g, ''));
        const pureImportedOff = structuredClone(pureDesktopBase);
        pureImportedOff.config.rawInputs = { ...pureImportedOff.config.rawInputs, enemyHitRollMode: rollMode };
        const endpointDesktopOff = structuredClone(pureDesktopBase);
        endpointDesktopOff.config.rawInputs = { ...endpointDesktopOff.config.rawInputs, enemyDamageRollRange: endpointRange };

        const rollOffDef = calculateBuild(rollOff).defence;
        for (const [srcLabel, candidate] of [
          ['reimported native', xmlToBuild(rollOffXml)],
          ['single-tag stripped', singleTagOff],
          ['pure imported Desktop', pureImportedOff],
          ['Desktop rollRange endpoint', endpointDesktopOff],
        ] as const) {
          const candDef = calculateBuild(candidate).defence;
          expect(candDef.mitigationBreakdown!.byType.map(r => r.incomingRaw), `${pair.id} ${rollMode} off ${srcLabel} raw`).toEqual(
            rollOffDef.mitigationBreakdown!.byType.map(r => r.incomingRaw),
          );
          expect(candDef.effectiveHitPool, `${pair.id} ${rollMode} off ${srcLabel} EHP`).toBe(rollOffDef.effectiveHitPool);
        }

        const rollOn = structuredClone(rollOff);
        rollOn.config.rawInputs = { ...rollOn.config.rawInputs, simMapPhysAsExtraEle: 100 };
        const rollOnXml = buildToPobXml(rollOn);
        const singleTagOn = xmlToBuild(rollOnXml.replace(/<Input name="bossSkillPreset"[^/]*\/>/g, ''));
        const pureImportedOn = structuredClone(pureImportedOff);
        pureImportedOn.config.rawInputs = { ...pureImportedOn.config.rawInputs, simMapPhysAsExtraEle: 100 };
        const endpointDesktopOn = structuredClone(endpointDesktopOff);
        endpointDesktopOn.config.rawInputs = { ...endpointDesktopOn.config.rawInputs, simMapPhysAsExtraEle: 100 };

        const rollOnDef = calculateBuild(rollOn).defence;
        expect(rollOnDef.effectiveHitPool, `${pair.id} ${rollMode} lower EHP`).toBeLessThan(rollOffDef.effectiveHitPool);
        expect(
          Math.abs(rollOnDef.effectiveHitPool - pair.luajitRollStressedEhp[rollMode]) / pair.luajitRollStressedEhp[rollMode],
          `${pair.id} ${rollMode} LuaJIT parity (${rollOnDef.effectiveHitPool} vs ${pair.luajitRollStressedEhp[rollMode]})`,
        ).toBeLessThan(0.006);

        for (const [srcLabel, candidate] of [
          ['reimported native', xmlToBuild(rollOnXml)],
          ['single-tag stripped', singleTagOn],
          ['pure imported Desktop', pureImportedOn],
          ['Desktop rollRange endpoint', endpointDesktopOn],
        ] as const) {
          const candDef = calculateBuild(candidate).defence;
          expect(candDef.mitigationBreakdown!.byType.map(r => r.incomingRaw), `${pair.id} ${rollMode} on ${srcLabel} raw`).toEqual(
            rollOnDef.mitigationBreakdown!.byType.map(r => r.incomingRaw),
          );
          expect(candDef.mitigationBreakdown!.byType.map(r => r.finalTaken), `${pair.id} ${rollMode} on ${srcLabel} final`).toEqual(
            rollOnDef.mitigationBreakdown!.byType.map(r => r.finalTaken),
          );
          expect(candDef.effectiveHitPool, `${pair.id} ${rollMode} on ${srcLabel} EHP`).toBe(rollOnDef.effectiveHitPool);
        }

        // 3. Edited lower enemy level (72): native vs single-tag stripped XML across Min & Max (stress off & on)
        for (const stressVal of [0, 100] as const) {
          const lv72Nat = structuredClone(stressVal ? rollOn : rollOff);
          lv72Nat.config.enemyLevel = 72;
          const lv72Xml = buildToPobXml(lv72Nat);
          const lv72Stripped = xmlToBuild(lv72Xml.replace(/<Input name="bossSkillPreset"[^/]*\/>/g, ''));
          const lv72NatDef = calculateBuild(lv72Nat).defence;
          const lv72StrippedDef = calculateBuild(lv72Stripped).defence;
          expect(lv72StrippedDef.mitigationBreakdown!.byType.map(r => r.incomingRaw), `${pair.id} lv72 ${rollMode} stress=${stressVal} raw`).toEqual(
            lv72NatDef.mitigationBreakdown!.byType.map(r => r.incomingRaw),
          );
          expect(lv72StrippedDef.effectiveHitPool, `${pair.id} lv72 ${rollMode} stress=${stressVal} EHP`).toBe(
            lv72NatDef.effectiveHitPool,
          );
        }

        // 4. R12-P2-1: Blank -> 0 -> Blank on each zero-placeholder non-Physical component (Fire, Cold, Lightning, Chaos)
        // preserves the untouched Physical endpoint across selector, incoming/final Fire, EHP, and share round-trip
        const baselineDisplay = resolveDesktopBossSkillDisplayDamage(desktopSkillEval, pureImportedOn.config.rawInputs, rollMode);
        const baselineImpOnDef = calculateBuild(pureImportedOn).defence;
        for (const zeroComp of ['Fire', 'Cold', 'Lightning', 'Chaos'] as const) {
          const compKey = `enemy${zeroComp}Damage`;
          for (const stressVal of [0, 100] as const) {
            const basePure = structuredClone(stressVal ? pureImportedOn : pureImportedOff);
            const baseExpectedDef = stressVal ? baselineImpOnDef : rollOffDef;
            const withZero = structuredClone(basePure);
            withZero.config.rawInputs = applyEnemyHitFieldEdit(basePure.config.rawInputs ?? {}, compKey, '0', {
              game: 'poe1',
              summaryRollMode: rollMode,
            });
            expect(
              resolveDesktopBossSkillDisplayDamage(desktopSkillEval, withZero.config.rawInputs, rollMode),
              `${pair.id} ${rollMode} ${zeroComp}=0 display`,
            ).toEqual(baselineDisplay);

            for (const [stepLabel, candidate] of [
              ['zero edit', withZero],
              ['zero share round-trip', xmlToBuild(buildToPobXml(withZero))],
            ] as const) {
              const candDef = calculateBuild(candidate).defence;
              expect(candDef.mitigationBreakdown!.isCustomHit, `${pair.id} ${rollMode} ${zeroComp}=0 ${stepLabel} isCustomHit`).toBe(false);
              expect(candDef.mitigationBreakdown!.byType[1]!.incomingRaw, `${pair.id} ${rollMode} ${zeroComp}=0 stress=${stressVal} ${stepLabel} Fire in`).toBe(
                baseExpectedDef.mitigationBreakdown!.byType[1]!.incomingRaw,
              );
              expect(candDef.mitigationBreakdown!.byType[1]!.finalTaken, `${pair.id} ${rollMode} ${zeroComp}=0 stress=${stressVal} ${stepLabel} final Fire`).toBe(
                baseExpectedDef.mitigationBreakdown!.byType[1]!.finalTaken,
              );
              expect(candDef.effectiveHitPool, `${pair.id} ${rollMode} ${zeroComp}=0 stress=${stressVal} ${stepLabel} EHP`).toBe(
                baseExpectedDef.effectiveHitPool,
              );
            }

            const backToBlank = structuredClone(withZero);
            backToBlank.config.rawInputs = applyEnemyHitFieldEdit(withZero.config.rawInputs ?? {}, compKey, '', {
              game: 'poe1',
              summaryRollMode: rollMode,
            });
            const blankDef = calculateBuild(backToBlank).defence;
            expect(
              resolveDesktopBossSkillDisplayDamage(desktopSkillEval, backToBlank.config.rawInputs, rollMode),
              `${pair.id} ${rollMode} ${zeroComp}=blank display`,
            ).toEqual(baselineDisplay);
            expect(blankDef.mitigationBreakdown!.byType[1]!.incomingRaw, `${pair.id} ${rollMode} ${zeroComp}=blank stress=${stressVal} Fire in`).toBe(
              baseExpectedDef.mitigationBreakdown!.byType[1]!.incomingRaw,
            );
            expect(blankDef.mitigationBreakdown!.byType[1]!.finalTaken, `${pair.id} ${rollMode} ${zeroComp}=blank stress=${stressVal} final Fire`).toBe(
              baseExpectedDef.mitigationBreakdown!.byType[1]!.finalTaken,
            );
            expect(blankDef.effectiveHitPool, `${pair.id} ${rollMode} ${zeroComp}=blank stress=${stressVal} EHP`).toBe(
              baseExpectedDef.effectiveHitPool,
            );
          }
        }
      }
    }

    // Positive controls: explicit Desktop enemyDamageRollRange (50), intentional Physical zero, and genuine Physical/Cold overrides
    const intentionalPhysZero = xmlToBuild(
      base.xml.replace(
        '<Input name="enemyIsBoss" string="Uber"/>',
        `<Input name="enemyIsBoss" string="Uber"/>\n    <Input name="presetBossSkills" string="Sirus Meteor"/>\n    <Input name="enemyPhysicalDamage" number="0"/>\n    <Input name="enemyHitRollMode" string="Min"/>\n    <Input name="simMapPhysAsExtraEle" number="100"/>`,
      ),
    );
    const physZeroDef = calculateBuild(intentionalPhysZero).defence;
    expect(physZeroDef.mitigationBreakdown!.isCustomHit).toBe(true);
    expect(physZeroDef.mitigationBreakdown!.byType.map(r => r.incomingRaw)).toEqual([0, 0, 0, 0, 0]);
    expect(physZeroDef.effectiveHitPool).toBe(0);

    // R13-P2-1: When a native WebPoB export is edited and saved in Desktop PoB 1 (retaining `bossSkillPreset`
    // while omitting the default `enemyPhysicalDamage` placeholder and saving a single override), WebPoB strips
    // the stale native tag and matches the single-tag Desktop control across calc, subsequent export, and reimport,
    // while preserving native handling for untouched and explicit Cold=0 Desktop saves.
    const desktopReturnProfiles = [
      { id: 'uber_maven_memory_game', skill: 'Maven Memory Game', tier: 'Uber', cold40kEhp: 45156, luajitCold40k: 45137.56, firePen15Ehp: 18567 },
      { id: 'maven_memory_game', skill: 'Maven Memory Game', tier: 'Pinnacle', cold40kEhp: 45953, luajitCold40k: 45939.54, firePen15Ehp: 18567 },
      { id: 'uber_sirus_meteor', skill: 'Sirus Meteor', tier: 'Uber', cold40kEhp: 29943, luajitCold40k: 29896.85, firePen15Ehp: 15753 },
      { id: 'sirus_meteor', skill: 'Sirus Meteor', tier: 'Pinnacle', cold40kEhp: 42227, luajitCold40k: 42175.03, firePen15Ehp: 18807 },
    ] as const;

    for (const prof of desktopReturnProfiles) {
      const presetDef = findBossSkillPreset('poe1', prof.id)!;
      const makeDesktopSaveXml = (extraInput: string, includeNativeTag: boolean) =>
        base.xml.replace(
          '<Input name="enemyIsBoss" string="Uber"/>',
          `<Input name="enemyIsBoss" string="${prof.tier}"/>
    <Input name="presetBossSkills" string="${prof.skill}"/>
    ${includeNativeTag ? `<Input name="bossSkillPreset" string="${prof.id}"/>` : ''}
    ${extraInput}`,
        );

      // Untouched and explicit Cold=0 Desktop saves (default Physical omitted) retain native preset handling
      for (const untouchedExtra of ['', '<Input name="enemyColdDamage" number="0"/>'] as const) {
        const savedNative = xmlToBuild(makeDesktopSaveXml(untouchedExtra, true));
        const untaggedControl = xmlToBuild(makeDesktopSaveXml(untouchedExtra, false));
        expect(savedNative.config.rawInputs?.bossSkillPreset, `${prof.id} untouched keeps native tag`).toBe(prof.id);
        expect(savedNative.config.rawInputs).not.toHaveProperty('presetBossSkills');
        expect(savedNative.config.rawInputs?.enemyPhysicalDamage).toBe(presetDef.damage.Physical);
        expect(savedNative.config.rawInputs?.enemyFireDamage).toBe(presetDef.damage.Fire);
        const savedDef = calculateBuild(savedNative).defence;
        const controlDef = calculateBuild(untaggedControl).defence;
        expect(savedDef.mitigationBreakdown!.byType.map(r => r.incomingRaw)).toEqual(
          controlDef.mitigationBreakdown!.byType.map(r => r.incomingRaw),
        );
        expect(savedDef.effectiveHitPool).toBe(controlDef.effectiveHitPool);
      }

      // Three genuine Desktop edits: Cold=40,000, Fire Pen=15, and Physical=0
      const editCases = [
        { label: 'Cold 40000', input: '<Input name="enemyColdDamage" number="40000"/>', expectedEhp: prof.cold40kEhp, luajitEhp: prof.luajitCold40k },
        { label: 'Fire Pen 15', input: '<Input name="enemyFirePen" number="15"/>', expectedEhp: prof.firePen15Ehp, luajitEhp: undefined },
        { label: 'Physical 0', input: '<Input name="enemyPhysicalDamage" number="0"/>', expectedEhp: 0, luajitEhp: undefined },
      ] as const;

      for (const ed of editCases) {
        const taggedBuild = xmlToBuild(makeDesktopSaveXml(ed.input, true));
        const untaggedBuild = xmlToBuild(makeDesktopSaveXml(ed.input, false));
        expect(taggedBuild.config.rawInputs, `${prof.id} ${ed.label} strips stale native tag`).not.toHaveProperty('bossSkillPreset');
        expect(taggedBuild.config.rawInputs, `${prof.id} ${ed.label} rawInputs parity`).toEqual(untaggedBuild.config.rawInputs);

        const taggedExportXml = buildToPobXml(taggedBuild);
        const untaggedExportXml = buildToPobXml(untaggedBuild);
        expect(taggedExportXml, `${prof.id} ${ed.label} export xml parity`).toBe(untaggedExportXml);

        for (const [stepLabel, candidate] of [
          ['initial import', taggedBuild],
          ['reimported export', xmlToBuild(taggedExportXml)],
        ] as const) {
          const candDef = calculateBuild(candidate).defence;
          const ctrlDef = calculateBuild(untaggedBuild).defence;
          expect(candDef.mitigationBreakdown!.isCustomHit, `${prof.id} ${ed.label} ${stepLabel} isCustomHit`).toBe(true);
          expect(candDef.mitigationBreakdown!.byType.map(r => r.incomingRaw), `${prof.id} ${ed.label} ${stepLabel} raw`).toEqual(
            ctrlDef.mitigationBreakdown!.byType.map(r => r.incomingRaw),
          );
          expect(candDef.mitigationBreakdown!.byType.map(r => r.enemyPenPct), `${prof.id} ${ed.label} ${stepLabel} pen`).toEqual(
            ctrlDef.mitigationBreakdown!.byType.map(r => r.enemyPenPct),
          );
          expect(candDef.effectiveHitPool, `${prof.id} ${ed.label} ${stepLabel} EHP`).toBe(ed.expectedEhp);
          expect(candDef.effectiveHitPool, `${prof.id} ${ed.label} ${stepLabel} vs untagged`).toBe(ctrlDef.effectiveHitPool);
          if (ed.luajitEhp !== undefined) {
            expect(Math.abs(candDef.effectiveHitPool - ed.luajitEhp) / ed.luajitEhp).toBeLessThan(0.005);
          }
        }
      }
    }

    // R14-P2-1: When Boss Skill Preset is cleared to None in Desktop PoB 1 and saved via SaveDB
    // (`presetBossSkills` and `enemyDamageType` omitted as defaults while `<Placeholder>` tags and `bossSkillPreset`
    // remain), WebPoB strips the stale native tag and matches the single-line control across incoming damage,
    // penetration (8% Uber / 3% Pinnacle), maximum Fire hit, EHP, subsequent export, and reimport.
    const clearedDesktopProfiles = [
      { id: 'uber_maven_memory_game', tierInput: '<Input name="enemyIsBoss" string="Uber"/>', phys: 30615, elePen: 8, maxFire: 69202, expectedEhp: 8008, luajitEhp: 8005.97 },
      { id: 'maven_memory_game', tierInput: '', phys: 28923, elePen: 3, maxFire: 95819, expectedEhp: 8199, luajitEhp: 8195.44 },
      { id: 'uber_sirus_meteor', tierInput: '<Input name="enemyIsBoss" string="Uber"/>', phys: 49866, elePen: 8, maxFire: 69202, expectedEhp: 7028, luajitEhp: 7024.01 },
      { id: 'sirus_meteor', tierInput: '', phys: 31261, elePen: 3, maxFire: 95819, expectedEhp: 8008, luajitEhp: 8004.48 },
    ] as const;

    for (const cp of clearedDesktopProfiles) {
      const makeClearedSaveXml = (includeNativeTag: boolean) =>
        base.xml.replace(
          '<Input name="enemyIsBoss" string="Uber"/>',
          `${includeNativeTag ? `<Input name="bossSkillPreset" string="${cp.id}"/>` : ''}
    ${cp.tierInput}
    <Input name="enemyPhysicalDamage" number="${cp.phys}"/>
    <Input name="enemyFireDamage" number="0"/>
    <Input name="enemyColdDamage" number="0"/>
    <Input name="enemyLightningDamage" number="0"/>
    <Input name="enemyChaosDamage" number="0"/>
    <Placeholder name="enemyPhysicalDamage" number="3044"/>
    <Placeholder name="enemyDamageRollRange" number="70"/>`,
        );

      const taggedCleared = xmlToBuild(makeClearedSaveXml(true));
      const controlCleared = xmlToBuild(makeClearedSaveXml(false));
      expect(taggedCleared.config.rawInputs, `${cp.id} cleared drops bossSkillPreset`).not.toHaveProperty('bossSkillPreset');
      expect(taggedCleared.config.rawInputs, `${cp.id} cleared rawInputs`).toEqual(controlCleared.config.rawInputs);

      const taggedClearedExport = buildToPobXml(taggedCleared);
      const controlClearedExport = buildToPobXml(controlCleared);
      expect(taggedClearedExport, `${cp.id} cleared export parity`).toBe(controlClearedExport);

      for (const [stepLabel, candidate] of [
        ['initial import', taggedCleared],
        ['reimported export', xmlToBuild(taggedClearedExport)],
      ] as const) {
        const candDef = calculateBuild(candidate).defence;
        const ctrlDef = calculateBuild(controlCleared).defence;
        expect(candDef.mitigationBreakdown!.isCustomHit, `${cp.id} ${stepLabel} isCustomHit`).toBe(true);
        expect(candDef.mitigationBreakdown!.byType.map(r => r.incomingRaw), `${cp.id} ${stepLabel} raw`).toEqual([cp.phys, 0, 0, 0, 0]);
        expect(candDef.mitigationBreakdown!.byType.map(r => r.enemyPenPct), `${cp.id} ${stepLabel} pen`).toEqual([0, cp.elePen, cp.elePen, cp.elePen, 0]);
        expect(candDef.maxFireHitTaken, `${cp.id} ${stepLabel} maxFire`).toBe(cp.maxFire);
        expect(candDef.effectiveHitPool, `${cp.id} ${stepLabel} EHP`).toBe(cp.expectedEhp);
        expect(candDef.effectiveHitPool, `${cp.id} ${stepLabel} vs control`).toBe(ctrlDef.effectiveHitPool);
        expect(Math.abs(candDef.effectiveHitPool - cp.luajitEhp) / cp.luajitEhp).toBeLessThan(0.005);
      }
    }

    // R15-P2-1: Native `uber_atziri_flameblast` edited from Uber to Pinnacle in Desktop PoB 1 (`enemyIsBoss` omitted
    // by SaveDB as default `"Pinnacle"`) drops the stale native Uber tag, preserves Pinnacle offence (Fireball 1,608.57
    // hit DPS instead of Uber's -70% 482.57), retains Atziri's `earlierUber` skill defence (39,088 incoming Fire,
    // 10% Fire pen, 38,926 max Fire hit, 46,012 EHP vs LuaJIT 45,973.22), and re-exports Pinnacle cleanly.
    const makeAtziriPinnacleSaveXml = (includeNativeTag: boolean) =>
      base.xml.replace(
        '<Input name="enemyIsBoss" string="Uber"/>',
        `${includeNativeTag ? '<Input name="bossSkillPreset" string="uber_atziri_flameblast"/>' : ''}
    <Input name="presetBossSkills" string="Atziri Flameblast"/>
    <Input name="enemyLevel" number="83"/>
    <Input name="enemyDamageType" string="Spell"/>
    <Input name="enemyPhysicalDamage" number="0"/>
    <Input name="enemyFireDamage" number="24430"/>
    <Input name="enemyColdDamage" number="0"/>
    <Input name="enemyLightningDamage" number="0"/>
    <Input name="enemyChaosDamage" number="0"/>
    <Input name="enemyFirePen" number="10"/>
    <Placeholder name="enemyFireDamage" number="73722"/>
    <Placeholder name="enemyDamageRollRange" number="70"/>`,
      );
    const taggedAtziriPinnacle = xmlToBuild(makeAtziriPinnacleSaveXml(true));
    const controlAtziriPinnacle = xmlToBuild(makeAtziriPinnacleSaveXml(false));
    expect(taggedAtziriPinnacle.config.enemyIsBoss).toBe('Pinnacle');
    expect(taggedAtziriPinnacle.config.rawInputs).not.toHaveProperty('bossSkillPreset');
    const taggedAtziriPinnacleXml = buildToPobXml(taggedAtziriPinnacle);
    expect(taggedAtziriPinnacleXml).toBe(buildToPobXml(controlAtziriPinnacle));
    for (const candidate of [taggedAtziriPinnacle, xmlToBuild(taggedAtziriPinnacleXml), controlAtziriPinnacle]) {
      const out = calculateBuild(candidate);
      expect(out.offence.hitDps).toBeCloseTo(1608.57, 1);
      expect(out.defence.mitigationBreakdown!.byType[1]).toMatchObject({ incomingRaw: 39088, enemyPenPct: 10 });
      expect(out.defence.maxFireHitTaken).toBe(38926);
      expect(out.defence.effectiveHitPool).toBe(46012);
      expect(Math.abs(out.defence.effectiveHitPool - 45973.22) / 45973.22).toBeLessThan(0.005);
    }
    const explicitRange50 = xmlToBuild(
      base.xml.replace(
        '<Input name="enemyIsBoss" string="Uber"/>',
        `<Input name="enemyIsBoss" string="Uber"/>\n    <Input name="presetBossSkills" string="Maven Memory Game"/>\n    <Input name="enemyDamageRollRange" number="50"/>`,
      ),
    );
    const skillRange50 = resolveActiveDesktopPoe1BossSkill('poe1', explicitRange50.config, explicitRange50.level)!;
    expect(resolveDesktopBossSkillDisplayDamage(skillRange50, explicitRange50.config.rawInputs, 'Min').Fire).toBe(32127);
    expect(resolveDesktopBossSkillDisplayDamage(skillRange50, explicitRange50.config.rawInputs, 'Max').Fire).toBe(43465);

    const explicitPhysOverride = xmlToBuild(
      base.xml.replace(
        '<Input name="enemyIsBoss" string="Uber"/>',
        `<Input name="enemyIsBoss" string="Uber"/>\n    <Input name="presetBossSkills" string="Sirus Meteor"/>\n    <Input name="enemyPhysicalDamage" number="42386.1"/>`,
      ),
    );
    explicitPhysOverride.config.rawInputs = { ...explicitPhysOverride.config.rawInputs, simMapPhysAsExtraEle: 100 };
    expect(calculateBuild(explicitPhysOverride).defence.mitigationBreakdown!.byType[1]!.incomingRaw).toBe(56514.8);
  });
});

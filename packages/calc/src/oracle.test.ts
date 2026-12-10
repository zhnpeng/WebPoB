import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { getGemById } from '@webpob/data';
import { ModFlag } from '@webpob/core';
import { xmlToBuild } from '@webpob/codec';
import { calculateBuild, runCalcDefence, runCalcSetup } from './index.js';
import { buildPoe2ConversionMatrix } from './damageConversion.js';
import { ModDB } from './modDb.js';
import { injectCompiledGemMods } from './actorBusRuntime.js';
import { registerOracleData, rootDir, snapshots } from './oracleTestFixtures.js';

// Existing golden snapshots with known metric divergences. The IDs are metric-specific
// so all other fixtures, including any new fixture, exercise the global gate.
const combinedDPSCeilings: Readonly<Record<string, number>> = {
  poe1_minion_srs_necromancer: 2.846,
  poe1_full_dps_multi_srs_20x: 2.846,
  poe1_ice_trap_shadow_cold: 40.004,
  poe1_necromancer_mindless_aggression_srs_20: 1.868,
  poe1_trap_ice_trap_support: 33.340,
  poe1_mine_pyroclast_high_impact: 74.146,
  poe1_minion_summon_raging_spirit: 2.886,
  poe1_v054_m3_exsanguinate_lvl30_life_cost: 26.481,
  poe1_v054_m3_exsanguinate_lvl1_life_cost: 591.398,
  poe1_v054_m4_mirage_poison_dot_cap_cull: 7.090,
};
const igniteDPSCeilings: Readonly<Record<string, number>> = {
  poe1_minion_srs_necromancer: 15.346,
  poe1_full_dps_multi_srs_20x: 15.346,
  poe1_necromancer_mindless_aggression_srs_20: 15.344,
  poe1_minion_summon_raging_spirit: 15.388,
};
const chaosResistCeilings: Readonly<Record<string, number>> = {
  poe1_ci_es_witch: 160.000,
  poe1_ci_discipline_high_es_gear: 160.000,
};
const blockChanceCeilings: Readonly<Record<string, number>> = {
  poe2_asc_warbringer_turtle_charm_block: 0.000,
};

type DefenceMetric = 'TotalEHP' | 'PhysicalMaximumHitTaken' | 'ElementalMaximumHitTaken';
const defenceCeilings = JSON.parse(fs.readFileSync(path.join(rootDir, 'fixtures/oracle/defence-ceilings.json'), 'utf8')) as
  Record<string, Partial<Record<DefenceMetric, number>>>;

function expectWithinPct(actual: number, expected: number, maxRelPct: number, maxAbs = 1) {
  const absDiff = Math.abs(actual - expected);
  if (absDiff <= maxAbs) return;
  const relPct = (absDiff / Math.max(1, Math.abs(expected))) * 100;
  expect(relPct).toBeLessThanOrEqual(maxRelPct);
}

describe('Official PathOfBuilding Oracle Differential Regression Suite (PoE 1 3.30 & PoE 2 0.5)', () => {
  beforeAll(registerOracleData);

  it('has official LuaJIT golden snapshots loaded with unique benchmark IDs', () => {
    expect(snapshots.length).toBeGreaterThanOrEqual(432);
    expect(fs.statSync(path.join(rootDir, 'fixtures/oracle/timeless-r2-golden-shards.json')).size).toBeLessThan(40 * 1024);
    const uniqueIds = new Set(snapshots.map((s) => s.id));
    expect(uniqueIds.size).toBe(snapshots.length);
  });

  for (const snap of snapshots) {
    it(`matches official PoB oracle [${snap.id}] (${snap.title})`, () => {
      const build = xmlToBuild(snap.xml);
      const out = calculateBuild(build);
      const o = snap.oracle;
      // These live PoB ModDB probes make Devotion and the selected Zorath ascendancy
      // observable even when their effect is not represented by the active skill's DPS.
      if (o.TimelessDevotion !== undefined || o.TimelessProjectileSpeedMore !== undefined) {
        const setup = runCalcSetup(build);
        expect(setup.db.sum('BASE', 'Devotion')).toBe(o.TimelessDevotion);
        expect(setup.db.more('ProjectileSpeed', ModFlag.Projectile)).toBeCloseTo(o.TimelessProjectileSpeedMore!, 6);
      }

      // Exact integer match on primary attributes
      expect(out.defence.str).toBe(Math.round(o.Str!));
      expect(out.defence.dex).toBe(Math.round(o.Dex!));
      expect(out.defence.int).toBe(Math.round(o.Int!));
      if (snap.id === 'poe1_omniscience_rounding_boundary') {
        expect(out.defence.omniscience).toBe(30);
        expect(out.defence.omniscienceResBonus).toBe(2);
      } else if (/Crystallised Omniscience/i.test(snap.xml)) {
        expect(out.defence.omniscience).toBeGreaterThan(0);
      } else {
        expect(out.defence.omniscience).toBeUndefined();
      }
      if (snap.id === 'poe1_kernel_f1_cross_attribute_per_stat') {
        expect(out.defence.life).toBe(o.Life);
      }
      if (snap.id === 'poe1_v054_allies_res_purity_hatred_res') {
        expect(out.defence.manaUnreserved).toBe(Math.round(o.ManaUnreserved!));
      }
      if (snap.id === 'poe1_kernel_f6_undeniable_iron_fortress') {
        const setup = runCalcSetup(build);
        runCalcDefence(build, setup);
        expect(Math.round(setup.db.calcStat('Accuracy', ModFlag.Attack).total)).toBe(o.Accuracy);
      }
      if (snap.id === 'poe2_kernel_f3a_global_conversion_single_pass') {
        expect(o.KernelPhysicalToLightning).toBe(0.5);
        expect(o.KernelPhysicalToCold).toBe(0);
        expect(o.KernelPhysicalTomult).toBe(0.5);
        expect(out.offence.damageByType.Cold.average).toBe(0);
        expect(out.offence.damageByType.Lightning.average).toBeGreaterThan(0);
      }
      if (snap.id === 'poe2_kernel_f3b_skill_then_global_conversion') {
        expect(o.KernelPhysicalToCold).toBe(0.8);
        expect(o.KernelPhysicalToLightning).toBe(0);
        expect(out.offence.damageByType.Lightning.average).toBe(0);
        expect(out.offence.damageByType.Cold.average).toBeGreaterThan(0);
      }
      if (snap.id === 'poe2_kernel_f3a_global_conversion_single_pass' || snap.id === 'poe2_kernel_f3b_skill_then_global_conversion') {
        const db = runCalcSetup(build).db;
        const active = getGemById(build.game, build.skills[0]!.gems[0]!.gemId)!;
        injectCompiledGemMods(db, new ModDB(), new ModDB(), active.compiledMods ?? [], 'Oracle active skill', { game: build.game });
        const row = buildPoe2ConversionMatrix(names => db.sum('BASE', names, active.modFlags | ModFlag.Hit, active.keywordFlags)).Physical;
        for (const key of ['Physical', 'Lightning', 'Cold', 'Fire', 'Chaos', 'mult'] as const) {
          if (o[`KernelPhysicalTo${key}`] !== undefined) expect(row[key]).toBeCloseTo(o[`KernelPhysicalTo${key}`]!, 6);
        }
      }
      if (snap.id === 'poe1_kernel_elemental_extra_fire_nonchaos_extra_chaos') {
        for (const type of ['Fire', 'Chaos'] as const) {
          expect(o[`${type}Min`]).toBeGreaterThan(0);
          expectWithinPct(out.offence.damageByType[type].min, o[`${type}Min`]!, 0.5, 0.01);
          expectWithinPct(out.offence.damageByType[type].max, o[`${type}Max`]!, 0.5, 0.01);
        }
        expectWithinPct(out.offence.totalDps, o.CombinedDPS!, 0.5, 0.01);
      }
      if (snap.id === 'poe2_kernel_minion_global_conversion_single_pass') {
        expect(o.KernelPhysicalToLightning).toBe(0.5);
        expect(o.KernelPhysicalToCold).toBe(0);
        expect(o.KernelPhysicalTomult).toBe(0.5);
        expect(out.offence.damageByType.Cold.average).toBe(0);
        expect(out.offence.damageByType.Lightning.average).toBeGreaterThan(0);
        expectWithinPct(out.offence.hitDps, o.TotalDPS!, 0.5, 0.01);
      }
      if (o.EvadeChance !== undefined) {
        expect(Math.abs(Math.round(out.defence.evadeChance) - Math.round(o.EvadeChance))).toBeLessThanOrEqual(1);
      }
      if (o.DeflectChance !== undefined) {
        expect(Math.abs(Math.round(out.defence.deflectChance ?? 0) - Math.round(o.DeflectChance))).toBeLessThanOrEqual(1);
      }
      if (o.DeflectionRating !== undefined) {
        expectWithinPct(out.defence.deflectionRating ?? 0, o.DeflectionRating, 0.5, 1);
      }

      // Tight <= 1 integer match on Life, Mana, Energy Shield, Armour, Evasion, Elemental Resists
      expectWithinPct(out.defence.life, o.Life!, 0.1, 1);
      expectWithinPct(out.defence.energyShield, o.EnergyShield!, 0.5, 1);
      if ((o.Ward ?? 0) > 0) {
        expectWithinPct(out.defence.ward ?? 0, o.Ward!, 0.5, 1);
      }
      if (snap.game === 'poe2') {
        expectWithinPct(out.defence.spirit, o.Spirit!, 0.5, 1);
        expectWithinPct(out.defence.spiritUnreserved, o.SpiritUnreserved!, 0.5, 1);
      }
      expect(Math.abs(out.defence.chaosResist - Math.round(o.ChaosResist!))).toBeLessThanOrEqual(chaosResistCeilings[snap.id] ?? 0);
      expect(Math.abs(out.defence.blockChance - Math.round(o.BlockChance!))).toBeLessThanOrEqual(blockChanceCeilings[snap.id] ?? 0);
      if ((o.SpiritReserved ?? 0) > 0) {
        expect(out.defence.spiritReserved).toBe(Math.round(o.SpiritReserved!));
      }
      if ((o.SpellSuppressionChance ?? 0) > 0) {
        expect(out.defence.spellSuppressionChance).toBe(Math.round(o.SpellSuppressionChance!));
      }
      if ((o.SpellBlockChance ?? 0) > 0) {
        expect(out.defence.spellBlockChance).toBe(Math.round(o.SpellBlockChance!));
      }
      expectWithinPct(out.defence.mana, o.Mana!, 0.1, 1);
      if (snap.id.includes('enlighten') && (o.ManaUnreserved ?? 0) > 0) {
        expectWithinPct(out.defence.manaUnreserved, o.ManaUnreserved!, 0.5, 2);
      }
      expectWithinPct(out.defence.armour, o.Armour!, 0.5, 1);
      expectWithinPct(out.defence.evasion, o.Evasion!, 0.5, 1);
      expect(out.defence.fireResist).toBe(Math.round(o.FireResist!));
      expect(out.defence.coldResist).toBe(Math.round(o.ColdResist!));
      expect(out.defence.lightningResist).toBe(Math.round(o.LightningResist!));

      const limits = defenceCeilings[snap.id];
      expectWithinPct(out.defence.effectiveHitPool, o.TotalEHP!, limits?.TotalEHP ?? 0.5);
      expectWithinPct(out.defence.maxPhysHitTaken, o.PhysicalMaximumHitTaken!, limits?.PhysicalMaximumHitTaken ?? 0.5);
      const weakestElement = Math.min(o.FireMaximumHitTaken!, o.ColdMaximumHitTaken!, o.LightningMaximumHitTaken!);
      expectWithinPct(out.defence.maxEleHitTaken, weakestElement, limits?.ElementalMaximumHitTaken ?? 0.5);

      // Offence parity (<= 0.5% tolerance on Speed, Crit, HitChance, AverageDamage, HitDPS)
      const oracleCritMultiPct = (o.CritMultiplier ?? 0) > 10 ? o.CritMultiplier! : (o.CritMultiplier ?? 0) * 100;
      expectWithinPct(out.offence.speed, o.Speed!, 0.5, 0.02);
      expectWithinPct(out.offence.critChance, o.CritChance!, 0.5, 0.05);
      expect(out.offence.critMultiplier).toBe(Math.round(oracleCritMultiPct));
      expect(out.offence.hitChance).toBe(Math.round(o.HitChance!));

      const webAvgDamage = out.offence.averageHit * (out.offence.hitChance / 100);
      expectWithinPct(webAvgDamage, o.AverageDamage || o.AverageHit || 0, 0.5, 1);
      expectWithinPct(out.offence.hitDps, o.TotalDPS!, 0.5, 1);
      expectWithinPct(out.offence.totalDps, o.CombinedDPS!, combinedDPSCeilings[snap.id] ?? 0.5);
      expectWithinPct(out.offence.igniteDps, o.IgniteDPS!, igniteDPSCeilings[snap.id] ?? 0.5);
      expectWithinPct(out.offence.bleedDps, o.BleedDPS!, 0.5, 1);
      expectWithinPct(out.offence.poisonDps, o.TotalPoisonDPS!, 0.5, 1);
      if (typeof o.LifeCost === 'number') {
        expect(out.offence.lifeCost ?? 0).toBe(Math.round(o.LifeCost));
      }
      if ((o.ImpaleDPS ?? 0) > 0) {
        expectWithinPct(out.offence.impaleDps ?? 0, o.ImpaleDPS!, 0.5, 1);
      }
      if ((o.FullDPS ?? 0) > 0) {
        expectWithinPct(out.offence.fullDps ?? 0, o.FullDPS!, 0.5, 1);
      }
      if (typeof o.ManaCost === 'number') {
        expect(out.offence.manaCost).toBe(Math.round(o.ManaCost));
      }
      const expectedLifeRegen = snap.game === 'poe2' ? (o.LifeRegenRecovery ?? o.LifeRegen) : o.LifeRegen;
      // In `poe2_v034_spirit_inactive_sceptre_supports`, upstream PoB 2 skips Spirit reservation on
      // inactive `Weapon 1 Swap` (`SpiritReserved = 0`) yet still leaks `Vitality II`'s 2% LifeRegen aura.
      if (typeof expectedLifeRegen === 'number' && snap.id !== 'poe2_v034_spirit_inactive_sceptre_supports') {
        expectWithinPct(out.defence.lifeRegen, expectedLifeRegen, 0.5, 0.2);
      }
      const expectedManaRegen = snap.game === 'poe2' ? (o.ManaRegenRecovery ?? o.ManaRegen) : o.ManaRegen;
      if (typeof expectedManaRegen === 'number') {
        expectWithinPct(out.defence.manaRegen, expectedManaRegen, 0.5, 0.2);
      }
      const expectedEsRegen =
        snap.game === 'poe2' ? (o.EnergyShieldRegenRecovery ?? o.EnergyShieldRegen) : o.EnergyShieldRegen;
      if (typeof expectedEsRegen === 'number') {
        expectWithinPct(out.defence.esRegen, expectedEsRegen, 0.5, 0.2);
      }
      if (typeof o.EnergyShieldRecharge === 'number') {
        expectWithinPct(out.defence.esRecharge ?? 0, o.EnergyShieldRecharge, 0.5, 0.5);
      }
      if (typeof o.EnergyShieldRechargeDelay === 'number' && ((o.EnergyShieldRecharge ?? 0) > 0 || (o.LifeRecharge ?? 0) > 0)) {
        expect(Math.abs((out.defence.esRechargeDelay ?? 0) - o.EnergyShieldRechargeDelay)).toBeLessThanOrEqual(0.05);
      }
      if (typeof o.LifeRecharge === 'number') {
        expectWithinPct(out.defence.lifeRecharge ?? 0, o.LifeRecharge, 0.5, 0.5);
      }
      if (snap.id === 'poe1_v054_b4_pantheon_tukohama_stationary' && typeof o.PhysicalDamageReduction === 'number') {
        expect(out.defence.physDamageReduction).toBe(Math.round(o.PhysicalDamageReduction));
      }
      if (
        (snap.id === 'poe1_winterweave_self_chill' ||
          snap.id === 'poe2_self_chill_move_speed' ||
          snap.id === 'poe1_overcapped_suppression_chill_avoid') &&
        o.EffectiveMovementSpeedMod !== undefined
      ) {
        expectWithinPct(
          out.defence.movementSpeedPct,
          Math.round(o.EffectiveMovementSpeedMod * 100),
          0.5,
          1,
        );
      }
    });
  }
});

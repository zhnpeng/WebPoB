import fs from 'node:fs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  hydrateCompactTree,
  registerBaseItems,
  registerClusterNotables,
  registerGemsData,
  registerPoe2RunesData,
  registerTimelessJewelData,
  registerTimelessLutBuffer,
  registerTreeData,
  getGemById,
  type CompactBaseItemsPayload,
  type CompactClusterNotablesPayload,
  type CompactGemsPayload,
  type CompactTreePayload,
} from '@webpob/data';
import { ModFlag } from '@webpob/core';
import { xmlToBuild } from '@webpob/codec';
import { calculateBuild, runCalcDefence, runCalcSetup } from './index.js';
import { buildPoe2ConversionMatrix } from './damageConversion.js';
import { ModDB } from './modDb.js';
import { injectCompiledGemMods } from './actorBusRuntime.js';

interface OracleSnapshot {
  id: string;
  title: string;
  game: 'poe1' | 'poe2';
  xml: string;
  pobCommit: string;
  oracle: Record<string, number>;
}

const rootDir = process.cwd();
const snapFile = path.join(rootDir, 'fixtures/oracle/snapshots.json');
const snapshots: OracleSnapshot[] = fs.existsSync(snapFile)
  ? (JSON.parse(fs.readFileSync(snapFile, 'utf-8')) as { snapshots: OracleSnapshot[] }).snapshots
  : [];

function expectWithinPct(actual: number, expected: number, maxRelPct: number, maxAbs = 1) {
  const absDiff = Math.abs(actual - expected);
  if (absDiff <= maxAbs) return;
  const relPct = (absDiff / Math.max(1, Math.abs(expected))) * 100;
  expect(relPct).toBeLessThanOrEqual(maxRelPct);
}

describe('Official PathOfBuilding Oracle Differential Regression Suite (PoE 1 3.30 & PoE 2 0.5)', () => {
  beforeAll(() => {
    const dataDir = path.join(rootDir, 'apps/web/public/data');
    const poe1Tree = JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-tree-3_30.json'), 'utf-8')) as CompactTreePayload;
    const poe2Tree = JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-tree-0_5.json'), 'utf-8')) as CompactTreePayload;
    const poe1Gems = JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-gems.json'), 'utf-8')) as CompactGemsPayload;
    const poe2Gems = JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-gems.json'), 'utf-8')) as CompactGemsPayload;
    const poe1Bases = JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-bases.json'), 'utf-8')) as CompactBaseItemsPayload;
    const poe2Bases = JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-bases.json'), 'utf-8')) as CompactBaseItemsPayload;
    const poe1Clusters = JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-clusters.json'), 'utf-8')) as CompactClusterNotablesPayload;
    const poe2Runes = JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-runes.json'), 'utf-8')) as unknown;
    registerTreeData(hydrateCompactTree(poe1Tree));
    registerTreeData(hydrateCompactTree(poe2Tree));
    registerGemsData('poe1', poe1Gems);
    registerGemsData('poe2', poe2Gems);
    registerBaseItems(poe1Bases);
    registerBaseItems(poe2Bases);
    registerClusterNotables(poe1Clusters);
    registerPoe2RunesData(poe2Runes);
    for (const game of ['poe1', 'poe2'] as const) {
      const file = path.join(dataDir, `${game}-timeless-jewels.json`);
      if (fs.existsSync(file)) registerTimelessJewelData(game, JSON.parse(fs.readFileSync(file, 'utf8')));
    }
    for (const file of fs.readdirSync(path.join(dataDir, 'timeless')).filter(name => /^poe1-.*\.bin$/.test(name))) {
      registerTimelessLutBuffer(`timeless/${file}`, inflateRawSync(fs.readFileSync(path.join(dataDir, 'timeless', file))));
    }
    const shardFile = path.join(rootDir, 'fixtures/oracle/timeless-r2-golden-shards.json');
    // Deflate-raw cells retain the original seed columns; unrelated cells are empty.
    {
      expect(fs.statSync(shardFile).size).toBeLessThan(40 * 1024);
      const shards = JSON.parse(fs.readFileSync(shardFile, 'utf8')) as Record<string, string>;
      for (const [key, encoded] of Object.entries(shards)) registerTimelessLutBuffer(key, inflateRawSync(Buffer.from(encoded, 'base64')));
    }
  });

  it('has official LuaJIT golden snapshots loaded with unique benchmark IDs', () => {
    expect(snapshots.length).toBeGreaterThanOrEqual(358);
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
        expect(out.defence.chaosResist).toBe(Math.round(o.ChaosResist!));
      }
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

      // Offence parity (<= 0.5% tolerance on Speed, Crit, HitChance, AverageDamage, HitDPS)
      const oracleCritMultiPct = (o.CritMultiplier ?? 0) > 10 ? o.CritMultiplier! : (o.CritMultiplier ?? 0) * 100;
      expectWithinPct(out.offence.speed, o.Speed!, 0.5, 0.02);
      expectWithinPct(out.offence.critChance, o.CritChance!, 0.5, 0.05);
      expect(out.offence.critMultiplier).toBe(Math.round(oracleCritMultiPct));
      expect(out.offence.hitChance).toBe(Math.round(o.HitChance!));

      const webAvgDamage = out.offence.averageHit * (out.offence.hitChance / 100);
      expectWithinPct(webAvgDamage, o.AverageDamage || o.AverageHit || 0, 0.5, 1);
      expectWithinPct(out.offence.hitDps, o.TotalDPS!, 0.5, 1);
      if ((o.ImpaleDPS ?? 0) > 0) {
        expectWithinPct(out.offence.impaleDps ?? 0, o.ImpaleDPS!, 0.5, 1);
        if ((o.BleedDPS ?? 0) === 0 && (o.IgniteDPS ?? 0) === 0 && (o.TotalPoisonDPS ?? 0) === 0) {
          expectWithinPct(out.offence.totalDps, o.CombinedDPS!, 0.5, 1);
        }
      }
      if ((o.FullDPS ?? 0) > 0) {
        expectWithinPct(out.offence.fullDps ?? 0, o.FullDPS!, 0.5, 1);
      }
      if (snap.game === 'poe1' && typeof o.ManaCost === 'number') {
        expect(out.offence.manaCost).toBe(Math.round(o.ManaCost));
      }
      if (snap.game === 'poe1' && typeof o.LifeCost === 'number' && o.LifeCost > 0) {
        expect(out.offence.lifeCost ?? 0).toBe(Math.round(o.LifeCost));
      }
      if (snap.game === 'poe1' && typeof o.LifeRegen === 'number') {
        expectWithinPct(out.defence.lifeRegen, o.LifeRegen, 0.5, 0.2);
      }
      if (snap.game === 'poe1' && typeof o.ManaRegen === 'number') {
        expectWithinPct(out.defence.manaRegen, o.ManaRegen, 0.5, 0.2);
      }
      if (typeof o.EnergyShieldRegen === 'number') {
        expectWithinPct(out.defence.esRegen, o.EnergyShieldRegen, 0.5, 0.2);
      }
      if (
        snap.id === 'poe1_v054_b1_rf_full_dps_zero_cost' ||
        snap.id === 'poe1_v054_m1_ea_barrage_part1_explosion' ||
        snap.id === 'poe1_v054_m2_gloves_more_and_regen_pos' ||
        snap.id === 'poe1_v054_m2_boots_more_and_regen_neg' ||
        snap.id.startsWith('poe1_v054_p90_')
      ) {
        expectWithinPct(out.offence.totalDps, o.CombinedDPS!, 0.5, 1);
        if ((o.IgniteDPS ?? 0) > 0) {
          expectWithinPct(out.offence.igniteDps, o.IgniteDPS!, 0.5, 1);
        }
        if ((o.BleedDPS ?? 0) > 0) {
          expectWithinPct(out.offence.bleedDps, o.BleedDPS!, 0.5, 1);
        }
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

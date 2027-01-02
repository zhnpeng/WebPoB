import fs from 'node:fs';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { beforeAll, describe, expect, it } from 'vitest';
import { getGemById, getTreeForGame } from '@webpob/data';
import { ModFlag, type CalcOutput, type Build } from '@webpob/core';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { calculateBuild, computeGroupOffence, computeMinionGroupOffence, runCalcDefence, runCalcSetup } from './index.js';
import { buildPoe2ConversionMatrix } from './damageConversion.js';
import { ModDB } from './modDb.js';
import { injectCompiledGemMods } from './actorBusRuntime.js';
import { registerOracleData, rootDir, snapshots as historicalSnapshots } from './oracleTestFixtures.js';
import { cooldownTicks } from './triggerCadenceEngine.js';
import { POB_SERVER_TICK_SEC } from './actorRuntimeTypes.js';
import { demonFormSpell, withoutTarget, canonicalDigest, verifyUseRate, lockedMetrics, selection, sha256, verifyLockedMetrics, type Ledger } from './poe2/legacyOracleContracts.js';

type OracleSnapshot = (typeof historicalSnapshots)[number] & { oracleVersion?: string };
const snapshots: readonly OracleSnapshot[] = historicalSnapshots;
const ledger: Ledger = JSON.parse(fs.readFileSync(path.join(rootDir, 'fixtures/oracle/poe2-0_5-contracts.json'), 'utf8'));
const contracts = new Map(ledger.contracts.map(row => [row.id, row]));
const promotions = new Map(ledger.promotions.map(row => [row.id, row]));

function checkPromotion(build: Build, out: CalcOutput, snap: OracleSnapshot) {
  const target = promotions.get(snap.id)!;
  expect(snap.oracleVersion).toBe('1_0');
  expect(snap.pobCommit).toBe('1c42e596f2306aa6a456bae393bdf51070f0472b');
  expect(target).toMatchObject(selection(build, out));
  const d = out.defence;
  const o = out.offence;
  const lua = snap.oracle;
  let speed = o.speed;
  if (target.actor === 'minion') {
    speed = o.hitDps / (o.averageHit * o.hitChance / 100);
  } else if (lua.Speed !== 0) {
    const setup = runCalcSetup(build);
    const def = runCalcDefence(build, setup);
    const group = build.skills.find(g => g.gems.some(i => i.instanceId === o.mainSkillGemInstanceId))!;
    const result = computeGroupOffence(build, {
      playerDb: setup.db, minionDb: setup.auraMinionDb, enemyDb: setup.auraEnemyDb,
    }, def.defence, group, setup.uniqueGearResult, setup.activePower, [], setup.preUniqueRes,
    def.postUniqueRes, setup.expandPoe2LocalRunes);
    const instance = group.gems.find(i => i.instanceId === o.mainSkillGemInstanceId)!;
    const gem = getGemById('poe2', instance.gemId)!;
    const part = gem.parts?.find(part => part.index === target.statSet);
    speed = result.triggerSourceRates!.useRate *
      Number(part?.skillData?.channelPercentOfAttackTime ?? gem.skillData?.channelPercentOfAttackTime ?? 1);
    // Non-damaging, single-use cooldowns resume on the next server tick.
    if (!o.totalDps && gem.cooldown && gem.skillData?.storedUses === 1 && speed === 1 / gem.cooldown) {
      speed = 1 / (cooldownTicks(1 / speed) * POB_SERVER_TICK_SEC);
    }
  }
  verifyUseRate(speed, lua.Speed!, o.speed);
  if (target.reconnect) {
    const recipe = target.reconnect;
    const control = xmlToBuild(withoutTarget(snap.xml, recipe));
    const before = calculateBuild(control);
    const metric = (b: Build, { defence: d, offence: o }: CalcOutput) => {
      const values: Record<string, number> = {
        Str: d.str, Life: d.life, Mana: d.mana, ManaRegen: d.manaRegen, Evasion: d.evasion,
        Armour: d.armour, EnergyShield: d.energyShield, FireResist: d.fireResist, Spirit: d.spirit,
        ManaCost: o.manaCost, LifeCost: o.lifeCost ?? 0, CombinedDPS: o.totalDps, CritChance: o.critChance,
      };
      return recipe.metric === 'Tribute' ? runCalcSetup(b).db.sum('BASE', 'Tribute') : values[recipe.metric]!;
    };
    expect(lua.ControlValue).not.toBe(lua[recipe.metric]);
    if (recipe.metric === 'KernelPhysicalToLightning') {
      expect(lua.ControlValue).toBe(0);
      expect(before.offence.damageByType.Lightning.average).toBe(0);
    } else {
      expectWithinPct(metric(control, before), lua.ControlValue!, 0.5, 0);
      expectWithinPct(metric(build, out), lua[recipe.metric]!, 0.5, 0);
    }
    if (recipe.pathTo.includes(47055)) {
      expect(build.tree.socketedJewels?.[47055]).toBeTruthy();
      expect(build.tree.allocatedNodeIds).toContain(56349);
      expect(runCalcSetup(build).db.sum('BASE', 'Tribute')).toBe(lua.Tribute);
      expect(o.manaCost).toBe(lua.ManaCost);
      expect(o.lifeCost ?? 0).toBe(lua.LifeCost);
      expect(d.lifeRegen).toBe(lua.LifeRegen);
    }
    if (recipe.removeNode === 64601) {
      expect(build.activeWeaponSet).toBe(2);
      expect(d.blockChance).toBe(0);
      expect(o.mainSkillName.en).toBe('Ice Strike');
    }
    if (target.effect === 'DemonFormPlayer') {
      expect(o.manaCost).toBe(65);
      for (const active of [true, false]) {
        const spell = calculateBuild(xmlToBuild(demonFormSpell(snap.xml, active))).offence;
        expect(spell.mainSkillName.en).toBe('Spark');
        expectWithinPct(spell.totalDps, lua[active ? 'DemonFormSpark' : 'HumanFormSpark']!, 0.5, 0);
      }
      expect(o.totalDps).toBe(0);
    }
  }
  const comparisons = {
    Life: d.life, EnergyShield: d.energyShield, Mana: d.mana, Armour: d.armour,
    Evasion: d.evasion, TotalEHP: d.effectiveHitPool, PhysicalMaximumHitTaken: d.maxPhysHitTaken,
    TotalDPS: o.hitDps, CombinedDPS: o.totalDps, Speed: speed, CritChance: o.critChance,
  };
  for (const [key, value] of Object.entries(comparisons)) expectWithinPct(value, lua[key]!, 0.5, 0);
  expectWithinPct(d.maxEleHitTaken, Math.min(lua.FireMaximumHitTaken!, lua.ColdMaximumHitTaken!,
    lua.LightningMaximumHitTaken!), 0.5, 0);
  if (snap.id === 'poe2_audit_resonating_shield') {
    expect(lua.ManaPerSecondCost).toBe(46);
    expect(o.manaPerSecond).toBe(lua.ManaPerSecondCost);
  }
  if (snap.id === 'poe2_asc_warbringer_turtle_charm_block') {
    expect(lua.BlockEffect).toBe(85);
    expect(d.blockEffectPct).toBe(lua.BlockEffect);
    expect(runCalcSetup(build).db.sum('BASE', 'BlockEffect')).toBe(15);
  }
}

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
const chaosResistCeilings: Readonly<Record<string, number>> = {};
type DefenceMetric = 'TotalEHP' | 'PhysicalMaximumHitTaken' | 'ElementalMaximumHitTaken';
const defenceCeilings = JSON.parse(fs.readFileSync(path.join(rootDir, 'fixtures/oracle/defence-ceilings.json'), 'utf8')) as
  Record<string, Partial<Record<DefenceMetric, number>>>;

function expectWithinPct(actual: number, expected: number, maxRelPct: number, maxAbs = 1) {
  const absDiff = Math.abs(actual - expected);
  if (absDiff <= maxAbs) return;
  const relPct = (absDiff / Math.max(1, Math.abs(expected))) * 100;
  expect(relPct).toBeLessThanOrEqual(maxRelPct);
}

describe('Official PathOfBuilding Oracle Differential Regression Suite', () => {
  beforeAll(registerOracleData);
  it('preserves the historical meaning of reused node 20677', () => {
    const snap = snapshots.find(s => s.id === 'poe2_legacy_05_reused_node_20677')!;
    expect(contracts.get(snap.id)?.disposition).toBe('historical_0_5_topology');
    const build = xmlToBuild(snap.xml);
    expect(build.tree.treeVersion).toBe('0_5');
    const tree = getTreeForGame('poe2', build.tree.treeVersion);
    expect(tree.version).toBe('0_5');
    expect(tree.nodes[20677]?.name.en).toBe('For the Jugular');
    const out = calculateBuild(build);
    expect(out.defence.int).toBe(snap.oracle.Int);
    expect(out.offence.critMultiplier).toBe(Math.round(snap.oracle.CritMultiplier! * 100));
  });

  it('accounts for all 191 historical IDs exactly once and rejects orphan contracts', () => {
    const ids = new Set([...contracts.keys(), ...promotions.keys()]);
    expect(ids.size).toBe(191);
    expect(canonicalDigest([...ids].sort())).toBe('d1e733a559bbc6e592d7d974c322e6fa5f7ce3033d23a301c50b25cf3363c04f');
    expect(canonicalDigest(ledger.promotions.map(r => [r.id, r.archive])))
      .toBe('a8985b11023b82a53bb0f8fd0b6828dfbe59c5f1edecd5993f5112d816b55a63');
    expect(canonicalDigest(ledger.contracts.map(r => [r.id, r.current?.xml])))
      .toBe('38650fe56b903dfbc613f71ca7dc7e4aedfd066e1e8671fd3c96ca8b18bc7467');
    expect(ledger.contracts.length + ledger.promotions.length).toBe(ids.size);
    for (const row of [...ledger.contracts, ...ledger.promotions]) {
      expect(row.treeVersion).toBe('0_5');
      expect(row.pobCommit).toMatch(/^[a-f0-9]{40}$/);
      const snap = snapshots.find(s => s.id === row.id)!;
      expect(snap.game).toBe('poe2');
      if ('archive' in row) {
        expect(sha256(row.archive.xml)).toBe(row.xmlSha256);
        expect(snap.oracleVersion).toBe('1_0');
      } else {
        expect(['historical_0_5_topology', 'tree_edge_review', 'tracked_1_0_diff']).toContain(row.disposition);
        expect(row.reason).toBeTruthy();
        expect(Boolean(row.current)).toBe(row.disposition === 'tracked_1_0_diff');
        for (const id of row.counterparts ?? []) {
          expect(snapshots.find(s => s.id === id)?.xml).toContain('treeVersion="1_0"');
        }
      }
    }
  });

  for (const row of ledger.contracts) {
    it(`locks historical PoE 2 [${row.id}] (${row.disposition})`, () => {
      const snap = snapshots.find(s => s.id === row.id)!;
      expect(snap.oracleVersion ?? '0_5').toMatch(/^(?:0_5|0\.5\.0)$/);
      expect(snap.pobCommit).toMatch(/^[a-f0-9]{7,40}$/);
      expect(row.pobCommit.startsWith(snap.pobCommit)).toBe(true);
      expect(sha256(snap.xml)).toBe(row.xmlSha256);
      expect(sha256(JSON.stringify(snap.oracle))).toBe(row.oracleSha256);
      const build = xmlToBuild(snap.xml);
      expect(build.tree.treeVersion).toBe(row.treeVersion);
      const roundTrip = xmlToBuild(buildToPobXml(build));
      expect(roundTrip.tree.treeVersion).toBe(row.treeVersion);
      expect(roundTrip.tree.allocatedNodeIds).toEqual(build.tree.allocatedNodeIds);
      const out = calculateBuild(build);
      expect(row).toMatchObject(selection(build, out));
      verifyLockedMetrics(row.id, row.metrics, lockedMetrics(out));
      if (row.current) {
        const candidate = xmlToBuild(row.current.xml);
        expect(candidate.tree.treeVersion).toBe('1_0');
        const current = calculateBuild(candidate);
        expect(row).toMatchObject(selection(candidate, current));
        verifyLockedMetrics(row.id, row.current.metrics, lockedMetrics(current));
      }
    });
  }

  it('has official LuaJIT golden snapshots loaded with unique benchmark IDs', () => {
    expect(snapshots.filter(s => s.game === 'poe1').length).toBeGreaterThanOrEqual(352);
    expect(snapshots.filter(s => s.game === 'poe2' && !contracts.has(s.id) && !promotions.has(s.id)).length)
      .toBeGreaterThanOrEqual(200);
    expect(fs.statSync(path.join(rootDir, 'fixtures/oracle/timeless-r2-golden-shards.json')).size).toBeLessThan(40 * 1024);
    const uniqueIds = new Set(snapshots.map((s) => s.id));
    expect(uniqueIds.size).toBe(snapshots.length);
  });

  for (const snap of snapshots.filter(s => !contracts.has(s.id))) {
    it(`matches official PoB oracle [${snap.id}] (${snap.title})`, async () => {
      await setImmediate();
      const build = xmlToBuild(snap.xml);
      if (snap.game === 'poe2') {
        expect(build.tree.treeVersion).toBe('1_0');
        expect(snap.oracleVersion ?? '1_0').toBe('1_0');
        expect(getTreeForGame('poe2', build.tree.treeVersion).version).toBe('1_0');
      }
      const out = calculateBuild(build);
      const o = snap.oracle;
      // The c4404986 LuaJIT probes captured only these three Spark metrics.
      // Use the unrounded single-hit value and cast rate before display rounding.
      if (snap.id.startsWith('poe2_1_0_leylines_spark_') && o.Life === undefined) {
        expect(snap.pobCommit).toBe('c44049862d8f0de19fe9e32f665bc098a0c2cfc4');
        const setup = runCalcSetup(build);
        const def = runCalcDefence(build, setup);
        const result = computeGroupOffence(build, {
          playerDb: setup.db, minionDb: setup.auraMinionDb, enemyDb: setup.auraEnemyDb,
        }, def.defence, build.skills[0], setup.uniqueGearResult, setup.activePower, [], setup.preUniqueRes,
        def.postUniqueRes, setup.expandPoe2LocalRunes);
        expect(out.offence.averageBurstHits).toBe(1);
        expect(out.offence.averageBurstDamage).toBeCloseTo(o.AverageDamage!, 6);
        expect(out.offence.averageBurstDamage! * result.triggerSourceRates!.useRate).toBeCloseTo(o.TotalDPS!, 6);
        expect(out.offence.hitDps).toBe(Math.round(o.TotalDPS! * 100) / 100);
        expect(out.offence.totalDps).toBe(Math.round(o.CombinedDPS! * 100) / 100);
        return;
      }
      if (snap.id === 'poe2_agnar_weapon_set2_eviscerate') {
        expect(build.activeWeaponSet).toBe(2);
        // Direct LuaJIT mainOutput.LifeLeechGainRate (4ca8cb20), outside the runner's standard fields.
        expect(out.defence.lifeLeechRate).toBe(13.85);
        expect(out.breakdowns.find(row => row.label === 'Life Leech Rate')?.total).toBe(13.85);
      }
      if (promotions.has(snap.id)) checkPromotion(build, out, snap);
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
      if ((snap.id === 'poe1_r2_micro_distillery_witchfire_blocked_fifth_slot' ||
          snap.id === 'poe1_r2_micro_distillery_witchfire_allowed_fourth_slot') &&
          typeof o.ManaRegenRecovery === 'number') {
        expectWithinPct(out.defence.netManaRegen ?? out.defence.manaRegen, o.ManaRegenRecovery, 0.5, 0.2);
      }
      if (snap.id === 'poe1_kernel_f6_undeniable_iron_fortress') {
        const setup = runCalcSetup(build);
        runCalcDefence(build, setup);
        expect(Math.round(setup.db.calcStat('Accuracy', ModFlag.Attack).total)).toBe(o.Accuracy);
      }
      if (snap.id === 'poe2_v1_condition_moving' || snap.id === 'poe2_v1_condition_moving_off') {
        expect(build.config.rawInputs?.conditionMoving).toBe(snap.id === 'poe2_v1_condition_moving');
        expect(out.offence.accuracyRating).toBe(o.Accuracy);
        expect(out.offence.hitChance).toBe(o.HitChance);
        expect(out.defence.evasion).toBe(o.Evasion);
        expectWithinPct(out.defence.manaRegen, o.ManaRegen!, 0.5, 0);
        expectWithinPct(out.offence.totalDps, o.CombinedDPS!, 0.5, 0);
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
      if (o.Life === 1 && o.LifeUnreserved === 0) {
        expect(out.defence.lifeUnreserved).toBe(0);
      }
      if (snap.id === 'poe2_v027_quest_gembloom_charm_empty') {
        const setupCtx = runCalcSetup(build).db.getEvalContext();
        expect(setupCtx.stats.EmptyCharms).toBe(1);
        expect(setupCtx.conditions.UsingCharm).toBe(false);
      }
      expectWithinPct(out.defence.energyShield, o.EnergyShield!, 0.5, 1);
      if ((o.Ward ?? 0) > 0) {
        expectWithinPct(out.defence.ward ?? 0, o.Ward!, 0.5, 1);
      }
      if (snap.game === 'poe2') {
        expectWithinPct(out.defence.spirit, o.Spirit!, 0.5, 1);
        expectWithinPct(out.defence.spiritUnreserved, o.SpiritUnreserved!, 0.5, 1);
      }
      const oracleSheetChaosResist = out.defence.displayedChaosResist ?? out.defence.chaosResist;
      expect(Math.abs(oracleSheetChaosResist - Math.round(o.ChaosResist!))).toBeLessThanOrEqual(chaosResistCeilings[snap.id] ?? 0);
      expect(out.defence.blockChance).toBe(Math.round(o.BlockChance!));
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

      const limits = snap.game === 'poe1' ? defenceCeilings[snap.id] : undefined;
      expectWithinPct(out.defence.effectiveHitPool, o.TotalEHP!, limits?.TotalEHP ?? 0.5);
      expectWithinPct(out.defence.maxPhysHitTaken, o.PhysicalMaximumHitTaken!, limits?.PhysicalMaximumHitTaken ?? 0.5);
      const weakestElement = Math.min(o.FireMaximumHitTaken!, o.ColdMaximumHitTaken!, o.LightningMaximumHitTaken!);
      expectWithinPct(out.defence.maxEleHitTaken, weakestElement, limits?.ElementalMaximumHitTaken ?? 0.5);

      // Offence parity (<= 0.5% tolerance on Speed, Crit, HitChance, AverageDamage, HitDPS)
      const oracleCritMultiPct = (o.CritMultiplier ?? 0) > 10 ? o.CritMultiplier! : (o.CritMultiplier ?? 0) * 100;
      expectWithinPct(out.offence.critChance, o.CritChance!, 0.5, 0.05);
      expect(out.offence.critMultiplier).toBe(Math.round(oracleCritMultiPct));
      expect(out.offence.hitChance).toBe(Math.round(o.HitChance!));

      const webAvgDamage = out.offence.averageHit * (out.offence.hitChance / 100);
      if (snap.id === 'poe2-triggered-impaling-blade-lv17') {
        // PoB2 reports damage per hit in CombinedDPS for Impaling Blade and leaves Speed and TotalDPS at zero.
        // The LuaJIT replay at cce19dde reports 5.016 seconds in mainOutput.Cooldown after server tick rounding.
        const cooldown = 5.016;
        const cooldownDps = o.AverageDamage! / cooldown;
        expect(o.Speed).toBe(0);
        expect(o.TotalDPS).toBe(0);
        expect(o.CombinedDPS).toBe(o.AverageDamage);
        expectWithinPct(out.offence.speed * cooldown, 1, 0.5, 0);
        expectWithinPct(webAvgDamage, o.AverageDamage!, 0.5, 0);
        expectWithinPct(out.offence.hitDps, cooldownDps, 0.5, 0);
        expectWithinPct(out.offence.totalDps, cooldownDps, 0.5, 0);
        expect(out.offence.damageByType.Physical.min).toBe(o.PhysicalMin);
        expect(out.offence.damageByType.Physical.max).toBe(o.PhysicalMax);
      } else if (snap.id === 'poe1_r3_herald_of_thunder_storm_secret_frequency') {
        // Upstream PoB1 stores Herald of Thunder storm bolt cadence in mainOutput.HitSpeed (leaving Speed=0)
        // and multiplies TotalDPS = AverageDamage * HitSpeed. WebPoB surfaces HitSpeed on offence.speed.
        const oracleHitSpeed = o.TotalDPS! / o.AverageDamage!;
        expect(o.Speed).toBe(0);
        expectWithinPct(out.offence.speed, oracleHitSpeed, 0.5, 0.02);
        expectWithinPct(webAvgDamage, o.AverageDamage!, 0.5, 1);
        expectWithinPct(out.offence.hitDps, o.TotalDPS!, 0.5, 1);
        expectWithinPct(out.offence.totalDps, o.CombinedDPS!, 0.5);
      } else {
        expectWithinPct(out.offence.speed, o.Speed!, 0.5, 0.02);
        expectWithinPct(webAvgDamage, o.AverageDamage || o.AverageHit || 0, 0.5, 1);
        expectWithinPct(out.offence.hitDps, o.TotalDPS!, 0.5, 1);
        expectWithinPct(out.offence.totalDps, o.CombinedDPS!, combinedDPSCeilings[snap.id] ?? 0.5);
      }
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
        const actualLifeRecovery =
          snap.game === 'poe2' && o.LifeRegenRecovery !== undefined && (out.defence.lifeRegen > 0 || (out.defence.lifeDegen ?? 0) > 0)
            ? (out.defence.lifeRegen === 0 && (out.defence.esRegen ?? 0) > 0 ? 0 : (out.defence.netLifeRegen ?? out.defence.lifeRegen))
            : out.defence.lifeRegen;
        expectWithinPct(actualLifeRecovery, expectedLifeRegen, 0.5, 0.2);
        if (snap.game === 'poe2' && (out.defence.lifeDegen ?? 0) > 0 && out.defence.lifeRegen > 0 && typeof o.LifeRegen === 'number') {
          expectWithinPct(out.defence.lifeRegen, o.LifeRegen, 0.5, 0.2);
        }
      }
      const expectedManaRegen = snap.game === 'poe2' ? (o.ManaRegenRecovery ?? o.ManaRegen) : o.ManaRegen;
      if (typeof expectedManaRegen === 'number') {
        const actualManaRecovery =
          snap.game === 'poe2' && o.ManaRegenRecovery !== undefined && (out.defence.manaRegen > 0 || (out.defence.manaDegen ?? 0) > 0)
            ? (out.defence.netManaRegen ?? out.defence.manaRegen)
            : out.defence.manaRegen;
        expectWithinPct(actualManaRecovery, expectedManaRegen, 0.5, 0.2);
        if (snap.game === 'poe2' && (out.defence.manaDegen ?? 0) > 0 && out.defence.manaRegen > 0 && typeof o.ManaRegen === 'number') {
          expectWithinPct(out.defence.manaRegen, o.ManaRegen, 0.5, 0.2);
        }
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
          snap.id === 'poe2_1_0_issue77_onslaught_110_movement_and_attack_speed' ||
          snap.id === 'poe1_overcapped_suppression_chill_avoid' ||
          snap.id === 'poe2_1_0_issue3_ws3_defiance_banner_snapshot' ||
          snap.id === 'poe2_1_0_issue3_ws3_defiance_banner_active_ws3' ||
          snap.id === 'poe2_1_0_issue3_ws3_defiance_enduring_legacy' ||
          snap.id === 'poe2_1_0_issue3_ws3_defiance_second_active_skill') &&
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

  it('strictly verifies PoE 2 #2609 passive spell block parity against upstream LuaJIT golden', () => {
    const snap = snapshots.find((s) => s.id === 'poe2_passive_block_spell_hits_2609');
    expect(snap).toBeDefined();
    const out = calculateBuild(xmlToBuild(snap!.xml));
    expect(snap!.oracle.BlockChance).toBe(52);
    expect(snap!.oracle.SpellBlockChance).toBe(52);
    expect(out.defence.blockChance).toBe(snap!.oracle.BlockChance);
    expect(out.defence.spellBlockChance).toBe(snap!.oracle.SpellBlockChance);
    expect(snap!.oracle.Life).toBeTypeOf('number');
    expectWithinPct(out.defence.life, snap!.oracle.Life!, 0.5, 1);
  });

  it('strictly verifies PoE 2 1.0.1 changed mechanics against upstream PoB2@9087cf97 (#3066) LuaJIT goldens', () => {
    // 1. Stormweaver 18849 -> 39640 migration + dual Shock/Chill flags + 1.0.1 clusters (16395, 64037, 35324)
    const stormSnap = snapshots.find((s) => s.id === 'poe2_v101_stormweaver_merged_shaper_and_clusters')!;
    expect(stormSnap).toBeDefined();
    const canonicalStorm = xmlToBuild(stormSnap.xml);
    const legacyStorm = xmlToBuild(stormSnap.xml.replace(',29398,39640,', ',29398,18849,'));
    expect(legacyStorm.tree.allocatedNodeIds).toEqual(canonicalStorm.tree.allocatedNodeIds);
    expect(legacyStorm.tree.allocatedNodeIds).toContain(39640);
    expect(legacyStorm.tree.allocatedNodeIds).not.toContain(18849);
    const legacyStormDb = runCalcSetup(legacyStorm).db;
    expect(legacyStormDb.flag('AllDamageContributesToChill')).toBe(true);
    expect(legacyStormDb.flag('AllDamageContributesToShock')).toBe(true);
    const legacyStormOut = calculateBuild(legacyStorm);
    expectWithinPct(legacyStormOut.offence.totalDps, stormSnap.oracle.CombinedDPS!, 0.5);
    expectWithinPct(legacyStormOut.offence.fullDps ?? 0, stormSnap.oracle.FullDPS!, 0.5);

    // 2. Oracle Entwined Realities Very Large (1260px) jump across (966px, 1260px] band (55308 at 1016.73px)
    const entwinedSnap = snapshots.find((s) => s.id === 'poe2_v101_oracle_entwined_realities_very_large_jump')!;
    expect(entwinedSnap).toBeDefined();
    expect(entwinedSnap.oracle.CombinedDPS!).toBeGreaterThan(360);
    const entwinedOut = calculateBuild(xmlToBuild(entwinedSnap.xml));
    expectWithinPct(entwinedOut.offence.totalDps, entwinedSnap.oracle.CombinedDPS!, 0.5);
    const withoutEntwinedOut = calculateBuild(xmlToBuild(entwinedSnap.xml.replace(',32905,', ',')));
    expect(withoutEntwinedOut.offence.totalDps).toBeLessThan(310);

    // 3. Infiltrator Target: Cadigan's Forge (15622) chosen-skill base reservation waiver vs non-chosen Spirit
    // (PathOfBuilding-PoE2@9087cf97 updated tree.lua:62710 to "no base Reservation" in #3066 while ModCache.lua:185
    // still leaves that clause unparsed; lock against the 9087cf97 non-chosen Spirit golden baseline.)
    const infSnap = snapshots.find((s) => s.id === 'poe2_v101_infiltrator_forge_and_spirit_reservation')!;
    expect(infSnap).toBeDefined();
    expect(infSnap.oracle.SpiritReserved).toBe(30);
    const withForgeBase = xmlToBuild(infSnap.xml);
    withForgeBase.tree.allocatedNodeIds.push(15622);
    withForgeBase.tree.masteryEffects[15622] = '53147'; // Grants Skill: Leylines (chosen)
    withForgeBase.skills.push({
      id: 'leylines',
      label: 'Leylines',
      enabled: true,
      gems: [{ instanceId: 'ley1', gemId: 'poe2_leylines', level: 20, quality: 0, enabled: true }],
    });
    expect(calculateBuild(withForgeBase).defence.spiritReserved).toBe(infSnap.oracle.SpiritReserved);

    const withForgePlusSupport = structuredClone(withForgeBase);
    withForgePlusSupport.skills.find((s) => s.id === 'leylines')!.gems.push({
      instanceId: 'clar1',
      gemId: 'poe2_claritysupport',
      level: 1,
      quality: 0,
      enabled: true,
    });
    expect(calculateBuild(withForgePlusSupport).defence.spiritReserved).toBe(infSnap.oracle.SpiritReserved! + 10);

    const withOtherChoice = structuredClone(withForgeBase);
    withOtherChoice.tree.masteryEffects[15622] = '51605'; // Grants Skill: Remnants of Kalguur (Leylines no longer chosen)
    expect(calculateBuild(withOtherChoice).defence.spiritReserved).toBe(infSnap.oracle.SpiritReserved! + 30);

    // 4. Assassin Prospero's Pact + paired Prospero's Coin Hulking Form (non-stacking) + zero-use cooldown trap Full DPS
    // (PathOfBuilding-PoE2@9087cf97 has not yet updated ModAssassinCoin.lua:309 or sup_dex.lua:7631 for 1.0.1;
    // verify exact equivalence against the 9087cf97 LuaJIT 1x Hulking Form + Fire Trap FullDPS golden.)
    const assSnap = snapshots.find((s) => s.id === 'poe2_v101_assassin_prosperos_pact_hulking_coins_and_traps')!;
    expect(assSnap).toBeDefined();
    const hulkingXml = assSnap.xml
      .replace(
        '7% increased maximum Life\nGain 10% of Damage as Extra Physical Damage\n10% increased Attack Area of Effect',
        '[HulkingForm|Hulking Form]',
      )
      .replace('+60 to maximum Life', 'Hulking Form\n+60 to maximum Life');
    const hulkingBuild = xmlToBuild(hulkingXml);
    expect(runCalcSetup(hulkingBuild).db.flag('HasProsperoHulkingForm')).toBe(true);
    const hulkingOut = calculateBuild(hulkingBuild);
    expect(hulkingOut.defence.life).toBe(assSnap.oracle.Life);
    expectWithinPct(hulkingOut.offence.totalDps, assSnap.oracle.CombinedDPS!, 0.5);
    expectWithinPct(hulkingOut.offence.fullDps ?? 0, assSnap.oracle.FullDPS!, 0.5);

    const withZeroUseTrap = structuredClone(hulkingBuild);
    withZeroUseTrap.skills.push({
      id: 'zero_use_null_trap',
      label: 'Null Trap',
      enabled: true,
      includeInFullDps: true,
      skillPart: 2,
      gems: [
        { instanceId: 'nt1', gemId: 'poe2_nulltrap', level: 20, quality: 0, enabled: true, skillPart: 2 },
        { instanceId: 'mt1', gemId: 'poe2_multitrapsupport', level: 1, quality: 0, enabled: true },
        { instanceId: 'cs1', gemId: 'poe2_cullingstrikesupport', level: 1, quality: 0, enabled: true },
      ],
    });
    const zeroUseMainOnly = structuredClone(withZeroUseTrap);
    zeroUseMainOnly.mainSkillGroupId = 'zero_use_null_trap';
    const zeroTrapSoloOut = calculateBuild(zeroUseMainOnly);
    expect(zeroTrapSoloOut.offence.speed).toBe(0);
    expect(zeroTrapSoloOut.offence.hitDps).toBe(0);
    expect(zeroTrapSoloOut.offence.totalDps).toBe(0);

    const zeroTrapCombinedOut = calculateBuild(withZeroUseTrap);
    expectWithinPct(zeroTrapCombinedOut.offence.fullDps ?? 0, assSnap.oracle.FullDPS!, 0.5);
    expect(zeroTrapCombinedOut.offence.fullDps).toBe(hulkingOut.offence.fullDps);

    const restoredUseTrap = structuredClone(withZeroUseTrap);
    restoredUseTrap.config.customMods = 'Non-Instant Skills with Cooldowns have +1 Cooldown Use';
    const restoredMainOnly = structuredClone(restoredUseTrap);
    restoredMainOnly.mainSkillGroupId = 'zero_use_null_trap';
    expect(calculateBuild(restoredMainOnly).offence.totalDps).toBeGreaterThan(0);
    expect(calculateBuild(restoredUseTrap).offence.fullDps!).toBeGreaterThan(hulkingOut.offence.fullDps!);
  });

  it('strictly verifies PoE 2 1.0 Skyfall Comet + Verisium Octopus hybrid and The Fall of the Axe 110% Onslaught parity against LuaJIT goldens', () => {
    const skyfallSnap = snapshots.find((s) => s.id === 'poe2_1_0_issue75_skyfall_comet_hit_lv21')!;
    expect(skyfallSnap).toBeDefined();
    const skyfallBuild = xmlToBuild(skyfallSnap.xml);
    const skyfallOut = calculateBuild(skyfallBuild);
    expectWithinPct(skyfallOut.offence.totalDps, skyfallSnap.oracle.CombinedDPS!, 0.5);
    expect(skyfallOut.offence.minionOffence?.activeCount).toBe(12);
    expect(skyfallOut.offence.minionOffence?.totalDps).toBeGreaterThan(0);
    expect(skyfallOut.allies?.find((a) => a.gemId === 'poe2_skyfall')?.activeCount).toBe(12);

    const onslaughtSnap = snapshots.find((s) => s.id === 'poe2_1_0_issue77_onslaught_110_movement_and_attack_speed')!;
    expect(onslaughtSnap).toBeDefined();
    expect(Math.round((onslaughtSnap.oracle.EffectiveMovementSpeedMod ?? 0) * 100)).toBe(110);
    const charmBuild = xmlToBuild(onslaughtSnap.xml.replace('boolean="true"', 'boolean="false"'));
    charmBuild.config.onslaught = false;
    charmBuild.items.charm_fall = {
      id: 'charm_fall',
      name: 'The Fall of the Axe',
      baseName: 'Silver Charm',
      rarity: 'UNIQUE',
      slotType: 'Charm 1',
      quality: 10,
      implicits: ['Used when you are affected by a Slow'],
      explicits: ['Grants Onslaught during effect'],
    };
    charmBuild.equipped['Charm 1'] = 'charm_fall';
    charmBuild.activeFlaskSlots = { ...charmBuild.activeFlaskSlots, 'Charm 1': true };
    const charmOut = calculateBuild(charmBuild);
    expect(charmOut.defence.movementSpeedPct).toBe(110);
    expectWithinPct(charmOut.offence.speed, onslaughtSnap.oracle.Speed!, 0.5, 0.02);
    expectWithinPct(charmOut.offence.totalDps, onslaughtSnap.oracle.CombinedDPS!, 0.5);
  });

  it('verifies poe2_fcd1c180_skeletal_cleric_plus1 effective actor-level 42 healing (31336 life/min = 522.27 life/s) against upstream PoB2 fcd1c180', () => {
    const clericSnap = snapshots.find((s) => s.id === 'poe2_fcd1c180_skeletal_cleric_plus1')!;
    expect(clericSnap).toBeDefined();
    const clericBuild = xmlToBuild(clericSnap.xml);
    const clericOut = calculateBuild(clericBuild);
    expect(clericOut.defence.spiritReserved).toBe(clericSnap.oracle.SpiritReserved);
    const clericAlly = clericOut.allies?.find((a) => a.gemId === 'poe2_skeletalcleric');
    expect(clericAlly?.level).toBe(20);
    expect(clericAlly?.effectiveLevel).toBe(21);
    expect(clericAlly?.staticStats).toEqual({ lifeRegenerationPerMinute: 31336 });
    expect(clericAlly?.healPerSecond).toBe(522.27);

    const directOffence = computeMinionGroupOffence({
      game: 'poe2',
      gemInst: { instanceId: 'cleric_lv20', gemId: 'poe2_skeletalcleric', level: 20, quality: 0 },
      effLevel: 21,
      playerDb: new ModDB(),
      minionDb: new ModDB(),
      enemyDb: new ModDB(),
      minionBase: {
        physicalMin: 0,
        physicalMax: 0,
        attacksPerSecond: 1,
        critChance: 5,
        critMultiplier: 1.3,
      },
    });
    expect(directOffence.staticStats).toEqual({ lifeRegenerationPerMinute: 31336 });
    expect(directOffence.healPerSecond).toBe(522.27);
  });
});

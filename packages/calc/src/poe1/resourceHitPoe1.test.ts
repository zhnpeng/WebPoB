import { describe, expect, it } from 'vitest';
import { createEmptyBuild } from '@webpob/data';
import type { Mod } from '@webpob/core';
import { runCalcSetup } from '../calcSetup.js';
import { runCalcDefence } from '../calcDefence.js';
import { advanceTo, applyHit, initialHitState } from '../resourceHitKernel.js';
import { compilePoe1HitRules } from './resourceHitPoe1.js';

const mod = (name: string, value: number | boolean, type: Mod['type'] = typeof value === 'boolean' ? 'FLAG' : 'BASE'): Mod =>
  ({ name, value, type, flags: 0, keywordFlags: 0, source: 'Synthetic' });

function simulate(mods: Mod[], interval = 2, recovery = true, guard = false) {
  const build = createEmptyBuild('poe1');
  build.tree.allocatedNodeIds = [];
  build.skills = [];
  build.config = { ...build.config, enemyLevel: 1, enemyIsBoss: 'None',
    activeGuardSkill: guard ? 'Steelskin' : 'None',
    rawInputs: { enemyDamageType: 'Spell', enemyCritChance: 0, enemyPhysicalDamage: 400,
      enemyFireDamage: 0, enemyColdDamage: 0, enemyLightningDamage: 0, enemyChaosDamage: 0,
      enemyHitCount: 2, enemyHitIntervalSec: interval, enemyHitIncludeRecovery: recovery } };
  const setup = runCalcSetup(build);
  setup.db.addMods([mod('Life', 1000, 'OVERRIDE'), ...mods]);
  const { defence } = runCalcDefence(build, setup);
  return { defence, stats: setup.db.getEvalContext().stats, steps: defence.mitigationBreakdown!.multiHitSteps! };
}

describe('PoE 1 resource pipeline', () => {
  it.each([[0, 980, 1929], [40, 992, 1957]])('applies %i shared Aegis before Guard and Ward', (sharedAegis, life, guard) => {
    const r = compilePoe1HitRules({ life: 1000, ward: 100, guard: 2209, guardRate: 0.7, sharedAegis });
    const { state, ledger } = applyHit(r, initialHitState(r), [400]);
    expect(state).toMatchObject({ lifeRemaining: life, guardRemaining: guard, wardRemaining: 0 });
    expect(ledger.recoupable).toBe(400);
    const { steps } = simulate([mod('Ward', 100), mod('AegisValue', sharedAegis, 'MAX')], 2, true, true);
    expect(steps[0]).toMatchObject({ lifeRemaining: life, guardRemaining: guard, wardRemaining: 0 });
    expect(steps[1]!.lifeRemaining).toBe(life - 20);
  });

  it('shares Ward within a hit and handles recharge, bypass, avoidance and flask reuse', () => {
    const r = compilePoe1HitRules({ life: 1000, ward: 100 });
    const first = applyHit(r, initialHitState(r), [80, 80]);
    expect(first.state.lifeRemaining).toBe(940);
    expect(advanceTo(r, first.state, 1.999).wardRemaining).toBe(0);
    expect(advanceTo(r, first.state, 2).wardRemaining).toBe(100);
    expect(applyHit(r, initialHitState(r), [80], { avoidWardBreak: true }).state.wardRemaining).toBe(100);
    expect(applyHit({ ...r, wardBypass: 1 }, initialHitState(r), [80]).state.wardAt).toBe(Infinity);
    expect(simulate([mod('Ward', 100)], 2, false).steps[1]!.lifeRemaining).toBe(300);
    expect(simulate([mod('Ward', 100), mod('WardRechargeFaster', 100, 'INC')], 1).steps[1]!.lifeRemaining).toBe(400);
    const persistent = { ...mod('Condition:WardNotBreak', true), tags: [{ type: 'Condition' as const, var: 'UsingFlask' }] };
    expect(simulate([mod('Ward', 100), persistent], 0).steps[0]!.wardRemaining).toBe(0);
    expect(simulate([mod('Ward', 100), persistent, mod('Condition:UsingFlask', true)], 0).steps[0]!.wardRemaining).toBe(100);
  });

  it.each(['Ward does not Break during Effect', '效果期间守卫不会破坏', '效果期間守衛不會破壞'])(
    'reuses the whole Ward capacity only while the flask modifier %s is active', line => {
    const build = createEmptyBuild('poe1');
    build.skills = [];
    build.config.rawInputs = { enemyPhysicalDamage: 400, enemyFireDamage: 0, enemyColdDamage: 0,
      enemyLightningDamage: 0, enemyChaosDamage: 0, enemyCritChance: 0, enemyHitCount: 2, enemyHitIntervalSec: 0 };
    build.items.flask = { id: 'flask', name: "Olroth's Resolve", baseName: 'Iron Flask', slotType: 'Flask 1',
      quality: 0, rarity: 'UNIQUE', implicits: [], explicits: [line] };
    build.equipped['Flask 1'] = 'flask';
    build.items.other = { ...build.items.flask, id: 'other', name: 'Jade Flask', baseName: 'Jade Flask',
      slotType: 'Flask 2', explicits: [] };
    build.equipped['Flask 2'] = 'other';
    for (const active of [false, true, false]) {
      build.activeFlaskSlots = { 'Flask 1': active, 'Flask 2': true };
      const setup = runCalcSetup(build);
      expect(setup.db.getEvalContext().conditions.UsingFlask).toBe(true);
      expect(setup.db.flag('Condition:WardNotBreak')).toBe(active);
      expect(setup.db.flag('Condition:UnbrokenWard')).toBe(active);
      setup.db.addMods([mod('Life', 1000, 'OVERRIDE'), mod('Ward', 100, 'OVERRIDE')]);
      const { defence } = runCalcDefence(build, setup);
      expect(defence.mitigationBreakdown!.pools.wardRemaining).toBe(active ? 100 : 0);
    }
  });

  it('rechecks the equipped slot and disabled utilities before allowing Ward protection', () => {
    const build = createEmptyBuild('poe1');
    build.skills = [];
    build.items.flask = { id: 'flask', name: "Olroth's Resolve", baseName: 'Iron Flask', slotType: 'Flask 5',
      quality: 0, rarity: 'UNIQUE', implicits: [], explicits: ['Ward does not Break during Effect'] };
    build.equipped['Flask 5'] = 'flask';
    build.activeFlaskSlots = { 'Flask 1': true, 'Flask 5': true };
    for (const rule of ['', "Can't use Flask in Fifth Slot", 'Utility Flasks are Disabled']) {
      build.config.customMods = rule;
      expect(runCalcSetup(build).db.flag('Condition:WardNotBreak')).toBe(!rule);
    }
    build.config.customMods = "Can't use Flask in Fifth Slot";
    delete build.equipped['Flask 5'];
    build.equipped['Flask 1'] = 'flask';
    expect(runCalcSetup(build).db.flag('Condition:WardNotBreak')).toBe(true);
  });

  it('ceils MoM per type and pays the EB share before Mana', () => {
    const r = compilePoe1HitRules({ life: 1125, mana: 590, mom: [0.4, 0.4] });
    expect(applyHit(r, initialHitState(r), [101]).state).toMatchObject({ lifeRemaining: 1065, manaRemaining: 549 });
    const eb = { ...r, eldritchBattery: true, es: 100, esBypass: [0.5, 1] };
    const hit = applyHit(eb, initialHitState(eb), [101, 101]);
    expect(hit.state).toMatchObject({ esRemaining: 79, lifeRemaining: 1005, manaRemaining: 529 });
    expect(hit.ledger.byType[0]).toMatchObject({ es: 21, mana: 20 });
  });

  it('pays Progenesis first and only defers the low-life portion of Petrified Blood', () => {
    const r = compilePoe1HitRules({ life: 1000, prevent: 0.25, lossFraction: 1,
      preventBelowHalf: 0.4, belowHalfLossFraction: 0.8 });
    const hit = applyHit(r, initialHitState(r), [800]);
    expect(hit.ledger.byType[0]).toMatchObject({ life: 560, prevented: 200, belowHalf: 40 });
    expect(hit.ledger.delayed).toBe(232);
    expect(advanceTo(r, hit.state, 2).lifeRemaining).toBe(324);
    expect(advanceTo(r, hit.state, 5).lifeRemaining).toBe(208);
  });

  it('does not let ordinary recovery clear Dissolution reservation', () => {
    const r = compilePoe1HitRules({ life: 800, dissolution: true, netRate: { Life: 200 } });
    const hit = applyHit(r, initialHitState(r), [400]);
    expect(advanceTo(r, hit.state, 1)).toMatchObject({ damageReserved: 400, lifeRemaining: 400 });
    expect(advanceTo(r, hit.state, 2)).toMatchObject({ damageReserved: 0, lifeRemaining: 800 });
  });

  it('publishes the final unreserved pools before conditional defences and recovery', () => {
    const build = createEmptyBuild('poe1');
    build.skills = [];
    const setup = runCalcSetup(build);
    setup.auraEval.manaReservations.push({ gemId: 'test', gemName: 'Test', pool: 'Mana', basePct: 90,
      baseFlat: 0, multiplier: 1, localEfficiencyPct: 0, effectivePct: 90, effectiveFlat: 0, zeroedByBlessing: false });
    setup.db.addMods([mod('ExtraLifeReserved', 60),
      { ...mod('Armour', 100), tags: [{ type: 'Condition', var: 'LowMana' }] },
      { ...mod('LifeRegen', 40), tags: [{ type: 'Condition', var: 'LowLife' }] }]);
    const { defence } = runCalcDefence(build, setup);
    expect(defence.armour).toBe(100);
    expect(defence.lifeRegen).toBe(40);
  });

  it('stops a lethal negative interval before another hit is processed', () => {
    const result = simulate([mod('LifeDegen', 310)]);
    expect(result.steps).toHaveLength(1);
    expect(result.defence.mitigationBreakdown).toMatchObject({
      survivesSingleHit: true, survivesAllHits: false, hitsSurvived: 1, pools: { lifeRemaining: 0 },
    });
  });

  it('applies typed recoup, prevention and recovery modifiers exactly once', () => {
    const result = simulate([mod('LifeRecoup', 10), mod('PhysicalLifeRecoup', 10),
      mod('LifeRecoveryRate', 50, 'INC'), mod('RecoupRecoveryAmount', 100, 'INC')]);
    expect(result.steps[1]!.lifeRemaining).toBeCloseTo(320);
    expect(simulate([mod('CannotRecoupLife', true), mod('PhysicalLifeRecoup', 40)]).steps[1]!.lifeRemaining).toBe(200);
  });

  it('uses separate timeline and Oracle recoup, including resource-specific three-second overrides', () => {
    const base = simulate([]);
    const mods = [mod('LifeRecoup', 40), mod('ManaRecoup', 20), mod('3SecondManaRecoup', true)];
    const { steps, defence, stats } = simulate(mods);
    expect(steps[0]!.lifeRemaining).toBe(600);
    expect(steps[1]!.lifeRemaining).toBe(280);
    expect(base.steps[1]!.lifeRemaining).toBe(200);
    expect(defence.effectiveHitPool).toBe(base.defence.effectiveHitPool);
    expect(defence.maxPhysHitTaken).toBe(base.defence.maxPhysHitTaken);
    expect(stats.LifeRecoupRecoveryMax).toBeGreaterThan(0);
    expect(stats.LifeRecoupRecoveryAvg).toBeLessThan(stats.LifeRecoupRecoveryMax!);
    expect(stats.ManaRecoupRecoveryMax! / stats.LifeRecoupRecoveryMax!).toBeCloseTo(2 / 3);
    expect(simulate([...mods, mod('3SecondRecoup', true)]).steps[1]!.lifeRemaining).toBeCloseTo(200 + 320 / 3);
  });
});

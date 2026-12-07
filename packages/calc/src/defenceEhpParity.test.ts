import { describe, expect, it } from 'vitest';
import { createEmptyBuild } from '@webpob/data';
import { xmlToBuild } from '@webpob/codec';
import type { Build, Mod } from '@webpob/core';
import { calculateBuild, runCalcDefence, runCalcSetup } from './index.js';
import { registerOracleData, snapshots } from './oracleTestFixtures.js';

const mod = (name: string, value: number | boolean): Mod => ({
  name, value, type: typeof value === 'boolean' ? 'FLAG' : 'BASE', flags: 0, keywordFlags: 0, source: 'Synthetic',
});

function defence(game: Build['game'], mods: Mod[] = [], config: Partial<Build['config']> = {}) {
  const build = createEmptyBuild(game);
  build.skills = [];
  build.tree.allocatedNodeIds = [];
  build.config = { ...build.config, enemyIsBoss: 'None', enemyLevel: 1, ...config };
  const setup = runCalcSetup(build);
  setup.db.addMods(mods);
  return runCalcDefence(build, setup).defence;
}

describe('Incoming hit mitigation and EHP', () => {
  it.each(['poe1', 'poe2'] as const)('solves %s armour at the survivable hit size', game => {
    const out = defence(game, [mod('Armour', 1000), mod('Life', 1000)]);
    const hit = out.maxPhysHitTaken;
    const reduction = Math.min(0.9, out.armour / (out.armour + (game === 'poe1' ? 5 : 10) * hit));
    expect(hit * (1 - reduction)).toBeCloseTo(out.lifeUnreserved + out.energyShield, -1);
  });

  it('shifts physical hits into the destination resistance and reports the weakest element', () => {
    const base = defence('poe1', [mod('FireResist', 75)]);
    const shifted = defence('poe1', [mod('FireResist', 75), mod('PhysicalDamageTakenAsFire', 100)]);
    expect(shifted.maxPhysHitTaken).toBe(shifted.maxFireHitTaken);
    expect(shifted.maxPhysHitTaken).toBeGreaterThan(base.maxPhysHitTaken);
    expect(shifted.maxEleHitTaken).toBe(Math.min(shifted.maxFireHitTaken!, shifted.maxColdHitTaken!, shifted.maxLightningHitTaken!));
  });

  it('accounts for chaos bypass, CI and mana before life', () => {
    const shield = defence('poe1', [mod('EnergyShield', 1000)]);
    expect(shield.maxChaosHitTaken).toBeLessThan(shield.maxPhysHitTaken);
    const ci = defence('poe1', [mod('EnergyShield', 1000), mod('ChaosInoculation', true)]);
    expect(ci.maxChaosHitTaken).toBeGreaterThan(ci.maxPhysHitTaken);
    const base = defence('poe1', [mod('Mana', 1000)]);
    const mom = defence('poe1', [mod('Mana', 1000), mod('DamageTakenFromManaBeforeLife', 40)]);
    expect(mom.maxPhysHitTaken).toBeGreaterThan(base.maxPhysHitTaken);
  });

  it('counts ward once across repeated hits and respects guard absorption', () => {
    const base = defence('poe1', [mod('Life', 1000)]);
    const ward = defence('poe1', [mod('Life', 1000), mod('Ward', 200)]);
    expect(ward.maxPhysHitTaken - base.maxPhysHitTaken).toBe(200);
    const guard = defence('poe1', [mod('Life', 1000)], { activeGuardSkill: 'Steelskin' });
    expect(guard.maxPhysHitTaken).toBeGreaterThan(base.maxPhysHitTaken);
  });

  it('uses suppression prevention and blocked-hit damage in EHP', () => {
    const spell = { rawInputs: { enemyDamageType: 'Spell' } };
    const base = defence('poe1', [mod('SpellSuppressionChance', 100)], spell);
    const improved = defence('poe1', [mod('SpellSuppressionChance', 100), mod('SpellSuppressionEffect', 20)], spell);
    expect(improved.maxPhysHitTaken).toBeGreaterThan(base.maxPhysHitTaken);
    expect(improved.effectiveHitPool).toBeGreaterThan(base.effectiveHitPool);
    const blocked = defence('poe1', [mod('BlockChance', 50), mod('SpellBlockChance', 50)]);
    const glancing = defence('poe1', [mod('BlockChance', 50), mod('SpellBlockChance', 50), mod('DamageTakenFromBlockedHits', 65)]);
    expect(glancing.effectiveHitPool).toBeLessThan(blocked.effectiveHitPool);
  });

  it('removes the expected crit bonus when incoming critical hits deal no extra damage', () => {
    const rawInputs = { enemyCritChance: 100, enemyCritDamage: 50, enemyPhysicalDamage: 20 };
    const normal = defence('poe1', [], { rawInputs: { ...rawInputs, enemyCritChance: 0 } });
    const critical = defence('poe1', [], { rawInputs });
    const immune = defence('poe1', [mod('NoCritExtraDamage', true)], { rawInputs });
    expect(critical.effectiveHitPool).toBeCloseTo(normal.effectiveHitPool / 1.5, 0);
    expect(immune.effectiveHitPool).toBe(normal.effectiveHitPool);
  });

  it('applies on-block and on-suppress recovery without increasing maximum hit size', () => {
    const mods = [mod('Life', 3000), mod('BlockChance', 30), mod('SpellBlockChance', 30),
      mod('SpellSuppressionChance', 50), mod('LifeOnBlock', 20), mod('LifeOnSuppress', 20)];
    const rawInputs = { enemyDamageType: 'Spell', enemyCritChance: 0, enemyPhysicalDamage: 100 };
    const enabled = defence('poe1', mods, { rawInputs });
    const disabled = defence('poe1', mods, { rawInputs: { ...rawInputs, DisableEHPGainOnBlock: true } });
    expect(enabled.effectiveHitPool).toBeGreaterThan(disabled.effectiveHitPool);
    expect(enabled.maxPhysHitTaken).toBe(disabled.maxPhysHitTaken);
  });

  it('uses only enabled guards and respects an explicit guard override', () => {
    registerOracleData();
    const build = createEmptyBuild('poe1');
    build.skills = [{
      id: 'guard', label: 'Guard', enabled: true,
      gems: [{ instanceId: 'guard-gem', gemId: 'poe1_quickguard', level: 20, quality: 0, enabled: true }],
    }];
    const active = calculateBuild(build).defence;
    build.skills[0]!.enabled = false;
    const inactive = calculateBuild(build).defence;
    build.skills[0]!.enabled = true;
    build.config.activeGuardSkill = 'None';
    expect(active.maxPhysHitTaken).toBeGreaterThan(inactive.maxPhysHitTaken);
    expect(calculateBuild(build).defence.effectiveHitPool).toBe(inactive.effectiveHitPool);
  });

  it.each(['poe1_ehp_lucky_block_recovery', 'poe2_ehp_spell_evasion'])('matches LuaJIT EHP for %s', id => {
    registerOracleData();
    const snapshot = snapshots.find(snapshot => snapshot.id === id)!;
    const actual = calculateBuild(xmlToBuild(snapshot.xml)).defence.effectiveHitPool;
    expect(Math.abs(actual / snapshot.oracle.TotalEHP! - 1)).toBeLessThanOrEqual(0.005);
  });
});

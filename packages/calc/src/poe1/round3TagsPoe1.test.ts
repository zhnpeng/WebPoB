import { beforeAll, describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type BuildConfig } from '@webpob/core';
import { createEmptyBuild, getGemById } from '@webpob/data';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';
import { computeAuthenticAilmentAndSkillDots } from '../ailmentAndDotEngine.js';
import { ModDB } from '../modDb.js';
import { registerOracleData } from '../oracleTestFixtures.js';
import { poe1RepeatPlan } from './gemTagProducersPoe1.js';

beforeAll(registerOracleData);

function fixture(ids: string, rawInputs: BuildConfig['rawInputs'] = {}, customMods = '') {
  const build = createEmptyBuild('poe1');
  build.tree.allocatedNodeIds = [];
  build.config = { ...build.config, rawInputs, customMods };
  build.mainSkillGroupId = 'main';
  build.skills = [{ id: 'main', enabled: true, label: '', gems: ids.split(' ').map((id, index) => ({
    gemId: 'poe1_' + id, enabled: true, instanceId: String(index), quality: 0, level: 20,
  })) }];
  return build;
}

describe('Ancestral Bond #41970', () => {
  it.each(['fireball', 'reap', 'doublestrike'])('blocks player hits, ailments and skill DoT from %s', id => {
    const build = fixture(id);
    const before = calculateBuild(build).offence;
    expect(before.totalDps).toBeGreaterThan(before.hitDps);
    build.tree.allocatedNodeIds.push(41970);
    const after = calculateBuild(build).offence;
    expect(after).toMatchObject({ averageHit: 0, hitDps: 0, totalDps: 0, bleedDps: 0, igniteDps: 0, poisonDps: 0 });
    expect(Object.values(after.damageByType).every(type => type.average === 0)).toBe(true);
    expect(after.speed).toBe(before.speed);
  });

  it.each(['fireball supportspelltotem', 'splitarrow supportballistatotem', 'fireball supporttrap',
    'fireball supporthighimpactmine', 'raisezombie'])('retains damage from %s', ids => {
    const build = fixture(ids);
    const before = calculateBuild(build).offence;
    expect(before.hitDps).toBeGreaterThan(0);
    build.tree.allocatedNodeIds.push(41970);
    const after = calculateBuild(build).offence;
    expect(after.hitDps).toBe(before.hitDps);
    expect(after.totalDps).toBe(before.totalDps);
  });
});

describe('ConfigOptions.lua (55021d35)', () => {
  it.each(['doublestrike', 'raisezombie'])('selects a single Multistrike plan for %s', id => {
    const calc = (repeatMode?: string) => calculateBuild(fixture(id + ' supportmultistrike',
      repeatMode ? { repeatMode } : {})).offence;
    const none = calc('NONE');
    const avg = calc('AVERAGE');
    const final = calc('FINAL');
    const all = calc('FINAL_DPS');
    expect(calc().averageHit).toBe(avg.averageHit);
    expect(avg.averageHit).toBeGreaterThan(none.averageHit);
    expect(final.averageHit).toBeGreaterThan(avg.averageHit);
    expect(final.averageHit).toBe(all.averageHit);
    expect(final.hitDps * 3).toBeCloseTo(all.hitDps, 1);
    expect(final.speed).toBe(none.speed);
  });

  it.each([['NONE', 1, 1, 0], ['AVERAGE', 1.22, 1, 10], ['FINAL', 1.44, 1 / 3, 30],
    ['FINAL_DPS', 1.44, 1, 30]] as const)('weights repeat damage and double damage once for %s',
    (repeatMode, damage, rate, doubleChance) => {
      const { db, auraMinionDb } = runCalcSetup(fixture('fireball', { repeatMode }));
      for (const actor of [db, auraMinionDb]) {
        const support = getGemById('poe1', 'poe1_supportmultistrike')!;
        actor.addMods(support.compiledMods!.map(m => ({ ...m, source: 'Multistrike' })));
        actor.addMod({ name: 'RepeatFinalDoubleDamageChance', type: 'BASE', value: 30,
          flags: 0, keywordFlags: 0, source: 'Test' });
        const plan = poe1RepeatPlan(actor, ModFlag.Attack | ModFlag.Melee, KeywordFlag.Attack);
        expect(plan.damage).toBeCloseTo(damage, 6);
        expect(plan).toMatchObject({ count: 3, rate, doubleChance });
      }
    });

  it.each([['NONE', 1], ['AVERAGE', 1.14], ['FINAL', 1.28], ['FINAL_DPS', 1.28]] as const)(
    'evaluates Greater Spell Echo per-repeat growth once in %s', (repeatMode, expected) => {
      const { db } = runCalcSetup(fixture('fireball', { repeatMode }));
      const echo = getGemById('poe1', 'poe1_supportgreaterspellecho')!;
      db.addMods(echo.compiledMods!.map(mod => ({ ...mod, source: 'Greater Spell Echo' })));
      expect(poe1RepeatPlan(db, ModFlag.Spell | ModFlag.Cast, KeywordFlag.Spell).damage).toBeCloseTo(expected, 6);
    });

  it.each([['exsanguinate', 'Exsanguinate', true], ['exsanguinatealtx', 'Exsanguinate', true],
    ['reap', 'Reap', true], ['reapaltx', 'Reap', false], ['vaalreap', 'Reap', false],
    ['vaalreapaltx', 'Reap', false], ['reap', 'Exsanguinate', false]] as const)(
    'applies %s debuff conversion only under the %s SkillName tag', (id, name, matches) => {
      const line = name + ' Debuffs deal Fire Damage per second instead of Physical Damage per second';
      const calc = (customMods: string, resist: number) => {
        const build = fixture(id, {}, customMods);
        build.config.enemyFireResist = resist;
        return calculateBuild(build).offence;
      };
      const physical = calc('', 0);
      const fire = calc(line, 0);
      const resisted = calc(line, 50);
      expect(physical.totalDps).toBeGreaterThan(physical.hitDps);
      expect(fire.hitDps).toBe(physical.hitDps);
      expect(fire.damageByType.Fire.average).toBe(0);
      expect(fire.totalDps).toBeCloseTo(physical.totalDps, 1);
      expect(resisted.totalDps - resisted.hitDps).toBeCloseTo(
        (physical.totalDps - physical.hitDps) * (matches ? 0.5 : 1), 1);
    });

  it.each([0, 1, 4, 7])('limits Offering duration per tag and gates Devour at %i corpses', count => {
    const build = fixture('fireball supportdevour', { multiplierCorpseConsumedRecently: count });
    build.skills[0]!.gems[1]!.quality = 20;
    const { db } = runCalcSetup(build);
    for (const id of ['boneoffering', 'fleshoffering', 'spiritoffering']) {
      const grant = getGemById('poe1', 'poe1_' + id)!.compiledMods!.find(m => m.name === 'PrimaryDuration')!;
      const actor = db.clone();
      actor.addMod({ ...grant, source: id });
      expect(actor.sum('BASE', 'PrimaryDuration')).toBe(Math.min(4, count));
    }
    const active = calculateBuild(build).offence.hitDps;
    build.config.rawInputs!.conditionCombat = false;
    const off = calculateBuild(build).offence.hitDps;
    expect(active / off).toBeCloseTo(count > 0 ? 1.8 : 1, 4);
    build.config.rawInputs = { conditionConsumedCorpseRecently: true };
    expect(calculateBuild(build).offence.hitDps / off).toBeCloseTo(1.8, 4);
  });

  it.each([['perforate', 7], ['perforatealtx', 5], ['perforatealty', 6]] as const)(
    'limits %s overlap to the applicable spike count', (id, limit) => {
      for (const stance of ['BLOOD', 'SAND']) {
        const calc = (perforateSpikeOverlap: number) =>
          calculateBuild(fixture(id, { bloodSandStance: stance, perforateSpikeOverlap })).offence;
        const base = calc(1);
        const capped = calc(99);
        expect(capped.averageHit).toBe(base.averageHit);
        expect(capped.hitDps).toBe(calc(limit).hitDps);
        expect(capped.hitDps / base.hitDps).toBeCloseTo(stance === 'BLOOD' || id === 'perforatealty' ? limit : 1, 1);
      }
    });

  it('keeps Bloodlust and Double Strike enemy checks distinct from causing bleeding', () => {
    const build = fixture('doublestrike supportbloodlust');
    const calc = () => calculateBuild(build).offence;
    const before = calc();
    build.config.rawInputs = { conditionBleeding: true };
    expect(calc().averageHit).toBe(before.averageHit);
    build.config.rawInputs = { conditionEnemyBleeding: true };
    expect(calc().averageHit).toBeGreaterThan(before.averageHit);
    expect(calc().bleedDps).toBe(0);
    build.config.rawInputs.conditionEffective = false;
    expect(calc().averageHit).toBe(before.averageHit);
  });

  it.each([0, 1, 4, 5])('applies Rupture damage and expiry to bleeding only at %i stacks', stacks => {
    const build = fixture('doublestrike supportrupture', { multiplierRuptureStacks: stacks });
    const { auraEnemyDb: enemyDb } = runCalcSetup(build);
    const skillDb = new ModDB();
    skillDb.addMod({ name: 'BleedChance', type: 'BASE', value: 100, flags: 0, keywordFlags: 0, source: 'Test' });
    const bleed = () => computeAuthenticAilmentAndSkillDots({ game: 'poe1', skillDb, enemyDb,
      baseDamageByType: { Physical: 100 }, flags: ModFlag.Attack | ModFlag.Hit, isAttack: true, speed: 2 }).bleed;
    const base = bleed();
    for (const mod of getGemById('poe1', 'poe1_supportrupture')!.compiledMods!) {
      if (mod.target === 'enemy') enemyDb.addMod({ ...mod, source: 'Rupture' });
    }
    const count = Math.min(4, stacks);
    expect(bleed().singleStackDps).toBeCloseTo(base.singleStackDps * (1 + 0.29 * count), 1);
    expect(bleed().effectiveDurationSec).toBeCloseTo(base.effectiveDurationSec / (1 + 0.25 * count), 2);
    const active = calculateBuild(build).offence;
    build.config.rawInputs!.conditionEffective = false;
    const disabled = calculateBuild(build).offence;
    expect(active.hitDps).toBe(disabled.hitDps);
    expect(active.bleedDps / disabled.bleedDps).toBeCloseTo((1 + 0.29 * count) / (1 + 0.25 * count), 3);
  });
});

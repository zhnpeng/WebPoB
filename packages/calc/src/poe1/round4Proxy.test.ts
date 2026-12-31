import { describe, expect, it } from 'vitest';
import { ModDB } from '../modDb.js';
import { ModFlag } from '@webpob/core';
import { canSupportActiveSkill, doesTypeExpressionMatch } from '../supportCompatibility.js';
import { getGemById } from '@webpob/data';
import { registerOracleData } from '../oracleTestFixtures.js';
import { poe1AttachedBrands, poe1ProxyShowAverage } from './proxyDisplayPoe1.js';
import { frostBombDurationSteps, poe1AilmentRepeatPlan, poe1RepeatPlan, primePoe1GemTags } from './gemTagProducersPoe1.js';
import { resolvePoe1SelectedMinion } from './poe1MinionRuntime.js';

describe('PoE 1 proxy and repeat rules', () => {
  it('checks Bane restrictions against one effect and fails closed on damaged cached supports', () => {
    registerOracleData();
    const bane = getGemById('poe1', 'poe1_banealtx')!.grants![1]!.effect!;
    const curse = getGemById('poe1', 'poe1_conductivity')!;
    expect(canSupportActiveSkill(bane, curse)).toBe(true);
    expect(canSupportActiveSkill(bane, { ...curse, skillTypes: ['Hex'] })).toBe(false);
    expect(canSupportActiveSkill(bane, { ...curse, skillTypes: [...curse.skillTypes!, 'Trapped'] })).toBe(false);
    expect(canSupportActiveSkill({ ...bane, excludeSkillTypes: ['33'] }, curse)).toBe(false);
    expect(doesTypeExpressionMatch([37 as unknown as string, 'NOT'], [])).toBe(false);
    expect(doesTypeExpressionMatch(['Spell', 'Hex', 'OR', 'Hex', 'NOT', 'AND'], ['Spell'])).toBe(true);
  });

  it.each(['trapped', 'remotemined'])('displays sustained %s damage only on cooldown-free throws', type => {
    const types = new Set([type]);
    expect(poe1ProxyShowAverage(true, types)).toBe(false);
    expect(poe1ProxyShowAverage(true, types, 2)).toBe(true);
    expect(poe1ProxyShowAverage(true, types, undefined, 1)).toBe(true);
    expect(poe1ProxyShowAverage(false, types, 2)).toBe(false);
    expect(poe1ProxyShowAverage(true, new Set(['spell']))).toBe(true);
  });

  it('only stacks the number of attached brands up to the limit', () => {
    expect([undefined, 1, 2, 3].map(n => poe1AttachedBrands(2, n))).toEqual([1, 1, 2, 2]);
  });

  it.each(['FINAL', 'FINAL_DPS', 'AVERAGE', 'NONE'])('uses the hit plan for %s ailments', repeatMode => {
    const db = new ModDB();
    primePoe1GemTags(db, new ModDB(), { repeatMode });
    for (const [name, type, value] of [['RepeatCount', 'BASE', 2], ['RepeatFinalDamage', 'MORE', 50]] as const) {
      db.addMod({ name, type, value, flags: ModFlag.Melee, keywordFlags: 0, source: 'Support' });
    }
    const plan = poe1RepeatPlan(db, ModFlag.Melee, 0, true);
    expect(plan.count).toBe(3);
    expect(plan.rate).toBe(repeatMode === 'FINAL' ? 1 / 3 : 1);
    expect(plan.damage).toBeCloseTo(repeatMode.startsWith('FINAL') ? 1.5 : repeatMode === 'NONE' ? 1 : 7 / 6);
    expect(poe1AilmentRepeatPlan(db, ModFlag.Projectile, 0)).toBe(plan);
    for (const type of ['nonrepeatable', 'triggered', 'channel']) {
      db.setEvalContext({ ...db.getEvalContext(), skillTypes: { [type]: true } });
      const single = poe1RepeatPlan(db, ModFlag.Melee, 0, false);
      expect(poe1AilmentRepeatPlan(db, ModFlag.Melee, 0)).toBe(single);
      expect(single).toMatchObject({ count: 1, damage: 1, last: 1, rate: 1 });
    }
  });

  it('floors the modified Frost Bomb duration once per 100ms', () => {
    expect([0.0499, 0.05, 0.5, 1, 1.5].map(scale => frostBombDurationSteps(2, scale))).toEqual([0, 1, 10, 20, 30]);
  });

  it('uses the level-capped ally damage table for all ten spirits', () => {
    for (const name of ['ahuana', 'akoya', 'ikiaho', 'kahuturoa', 'kaom', 'kiloava', 'maata', 'rakiata', 'tawhanuku', 'utula']) {
      const gem = { instanceId: name, gemId: 'poe1_triggersummonedancestor' + name, enabled: true, level: 20, quality: 0 };
      const profile = (level: number) => resolvePoe1SelectedMinion(gem, 20, {}, new ModDB(), level)!.profile;
      expect(profile(85)).toEqual(profile(100));
      expect(profile(84).physicalMax).toBeLessThan(profile(85).physicalMax);
    }
  });
});

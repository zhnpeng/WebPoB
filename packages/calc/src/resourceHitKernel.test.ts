import { describe, expect, it } from 'vitest';
import { advanceTo, applyHit, initialHitState } from './resourceHitKernel.js';
import { compilePoe1HitRules } from './poe1/resourceHitPoe1.js';
import { compilePoe2HitRules } from './poe2/resourceHitPoe2.js';

describe('resource timeline', () => {
  it('integrates independent clocks, including overlapping hits, without prepaying at t=0', () => {
    const r = compilePoe2HitRules({ life: 1000, mana: 500, es: 100, mom: [0.25], recoup: [
      { resource: 'Life', duration: 4, byType: [0.4] },
      { resource: 'Mana', duration: 8, byType: [0.16] },
      { resource: 'EnergyShield', duration: 3, byType: [0.06] },
    ] });
    const first = applyHit(r, initialHitState(r), [400]).state;
    expect(advanceTo(r, first, 0)).toBe(first);
    expect(first).toMatchObject({ lifeRemaining: 775, manaRemaining: 425, esRemaining: 0 });
    const second = applyHit(r, advanceTo(r, first, 2), [400]).state;
    expect(second).toMatchObject({ lifeRemaining: 567, manaRemaining: 345, esRemaining: 0 });
    expect(second.recoup.map(e => e.until)).toEqual([3, 4, 5, 6, 8, 10]);
    const end = advanceTo(r, second, 10);
    expect(end).toMatchObject({ lifeRemaining: 807, manaRemaining: 457, esRemaining: 32, recoup: [] });
    expect(advanceTo(r, advanceTo(r, second, 5), 10)).toEqual(end);
    expect(first.recoup).toHaveLength(3);
  });

  it('discards overflow, starts recharge at the deadline and stops all pools at death', () => {
    const r = compilePoe1HitRules({ life: 100, es: 50, netRate: { Life: -10 },
      recharge: { EnergyShield: 2 }, rechargeDelay: { EnergyShield: 2 },
      recoup: [{ resource: 'Life', duration: 4, byType: [1] }] });
    const s = applyHit(r, initialHitState(r), [60]).state;
    expect(advanceTo(r, s, 2)).toMatchObject({ lifeRemaining: 100, esRemaining: 0 });
    expect(advanceTo(r, s, 5)).toMatchObject({ lifeRemaining: 90, esRemaining: 6 });
    const dead = advanceTo(r, s, 20);
    expect(dead).toMatchObject({ alive: false, t: 14, esRemaining: 24 });
    expect(advanceTo(r, advanceTo(r, s, 9), 18)).toEqual(dead);
    expect(advanceTo(r, dead, 40)).toBe(dead);
    expect(applyHit(r, dead, [100]).state).toBe(dead);
  });

  for (const compile of [compilePoe1HitRules, compilePoe2HitRules]) {
    it('conserves each type through every layer for ' + compile({ life: 1 }).game, () => {
      const r = compile({ life: 300, es: 90, mana: 60, ward: 50, guard: 25, guardRate: 0.7,
        aegis: [3, 5], elementalAegis: 30, sharedAegis: 4, guards: [5], guardRates: [0.3],
        minion: 50, redirect: 0.2, frostShield: 20, frostRate: 0.1,
        mom: [0.4, 0.6, 1], esBypass: [0.2], prevent: 0.25, preventBelowHalf: 0.4 });
      const s = initialHitState(r);
      let died = false;
      for (let n = 0; n <= 450; n += 3) {
        const damage = [n, n / 3, n / 7, n / 2, n / 4];
        const { state, ledger } = applyHit(r, s, damage);
        for (const [i, row] of ledger.byType.entries()) {
          expect(row.minion + row.frost + row.aegis + row.elementalAegis + row.sharedAegis +
            row.guard + row.sharedGuard + row.ward + row.darkness + row.esSpent / r.esCost[i]! +
            row.eternal + row.mana + row.life + row.nightguard + row.prevented + row.belowHalf +
            row.runicWard + row.overkill + row.rounding).toBeCloseTo(damage[i]!, 9);
        }
        for (const k of ['lifeRemaining', 'manaRemaining', 'esRemaining', 'guardRemaining', 'wardRemaining'] as const) {
          expect(state[k]).toBeGreaterThanOrEqual(0);
          expect(state[k]).toBeLessThanOrEqual(s[k]);
        }
        if (died) expect(ledger.survived).toBe(false);
        died = !ledger.survived;
      }
      expect(died).toBe(true);
      expect(s).toEqual(initialHitState(r));
    });
  }

  it('carries finite allies, Aegis and Guard, with recoup based on the post-ally hit', () => {
    const r = compilePoe1HitRules({ life: 500, minion: 20, redirect: 0.5, frostShield: 20, frostRate: 0.5,
      aegis: [0, 10], elementalAegis: 10, sharedAegis: 5, guards: [0, 10], guardRates: [0, 0.5],
      guard: 10, guardRate: 0.5, ward: 10 });
    const first = applyHit(r, initialHitState(r), [0, 100]);
    expect(first.ledger.byType[1]).toMatchObject({ minion: 20, frost: 20, recoupable: 60, aegis: 10,
      elementalAegis: 10, sharedAegis: 5, guard: 10, sharedGuard: 10, ward: 10, life: 5 });
    expect(applyHit(r, first.state, [0, 100]).state.lifeRemaining).toBe(395);
  });

  it('distinguishes exact lethal depletion from overkill and keeps Nightguard all-or-nothing', () => {
    const r = compilePoe2HitRules({ life: 100, nightguard: 125 });
    const first = applyHit(r, initialHitState(r), [125]);
    expect(first.ledger.byType[0]!.nightguard).toBe(125);
    expect(first.state.lifeRemaining).toBe(100);
    expect(applyHit(r, first.state, [100]).ledger).toMatchObject({ survived: false, overkill: 0 });
    expect(applyHit(r, initialHitState(r), [126]).ledger).toMatchObject({ survived: false, overkill: 26 });
  });
});

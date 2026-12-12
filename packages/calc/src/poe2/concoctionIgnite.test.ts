import { describe, expect, it } from 'vitest';
import { computeAuthenticAilmentAndSkillDots, type AuthenticDotInput } from '../ailmentAndDotEngine.js';
import { ModDB } from '../modDb.js';

function ignite(overrides: Partial<AuthenticDotInput>) {
  return computeAuthenticAilmentAndSkillDots({
    game: 'poe2',
    skillDb: new ModDB(),
    enemyDb: new ModDB(),
    baseDamageByType: {},
    preMitigationHitByType: { Fire: 7130.3 }, // 2% Flammability at level 82
    speed: 1,
    enemyConfig: { enemyLevel: 82, enemyFireResist: 0 },
    skillData: { baseFlammabilityDuration: 8 },
    ...overrides,
  }).ignite;
}

describe('PoE 2 accumulated Flammability', () => {
  it('matches the Acidic Concoction explosion with crit-weighted previous hits', () => {
    // PoB2 76a451c474, stat set 3. FireStoredCombinedAvg includes crits before resistance.
    const explosion = {
      preMitigationHitByType: { Fire: 2472.6 },
      speed: 1.4025,
      hitChancePct: 80,
      critChancePct: 4,
      critMultiplierPct: 200,
      enemyConfig: { enemyLevel: 82, enemyFireResist: 50 },
    };
    const result = ignite(explosion);
    expect(result.effectiveChancePct).toBeCloseTo(6.22528017, 2);
    expect(result.effectiveStacks).toBeCloseTo(0.34923822, 2);
    expect(result.totalDps).toBeCloseTo(86.694194, 2);
    expect(ignite({ ...explosion, skillData: undefined }).totalDps).toBe(9.96);
  });

  it('counts the current hit once and scales previous hits by accuracy and hits per use', () => {
    expect(ignite({ speed: 0.1 }).effectiveChancePct).toBe(2);
    expect(ignite({ speed: 1, hitChancePct: 50, hitsPerUse: 3 }).effectiveChancePct).toBe(24);
    expect(ignite({ speed: 10 }).effectiveChancePct).toBe(100);
    expect(ignite({ speed: 2, skillData: undefined }).effectiveChancePct).toBe(2);
  });

  it('does not give PoE 1 fire hits a chance to ignite', () => {
    expect(ignite({ game: 'poe1', baseDamageByType: { Fire: 100 } }).effectiveChancePct).toBe(0);
  });
});

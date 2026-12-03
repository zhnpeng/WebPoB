// Originally wave13Worker1Poe1Finish.test.ts.
import { beforeAll, describe, expect, it } from 'vitest';
import { createSamplePoe1Build, registerGemsData } from '@webpob/data';
import { calculateBuild } from '../engine.js';

beforeAll(() => registerGemsData('poe1', { game: 'poe1', count: 6, gems: [
  ...(['physical', 'fire'] as const).map((damage) => ({
    id: `w13_${damage}`, en: `Synthetic ${damage} Spell`, cat: 'active' as const, color: 'blue' as const,
    tags: ['spell', damage], stypes: ['Spell', 'Damage'], ct: 1, cc: 0,
    bd: { [damage === 'physical' ? 'Physical' : 'Fire']: [100, 100] as [number, number] },
  })),
  { id: 'w13_awakened_fire', en: 'Awakened Added Fire Damage', cat: 'support', color: 'red',
    tags: ['support', 'awakened', 'fire', 'physical'], st: ['Gain 44% of Physical Damage as Extra Fire Damage'] },
  { id: 'w13_hit', en: 'Synthetic Cold Spell', cat: 'active', color: 'blue', tags: ['spell', 'cold'],
    stypes: ['Spell', 'Damage'], ct: 1, cc: 0, bd: { Cold: [100, 100] } },
  { id: 'w13_dot', en: 'Synthetic Cold Dot', cat: 'active', color: 'blue', tags: ['spell', 'cold', 'duration'],
    stypes: ['Spell', 'DamageOverTime', 'Duration'], ct: 1, cc: 0,
    sdata: { ColdDot: 100, dotIsSpell: true, duration: 4 } },
  { id: 'w13_support', en: 'Synthetic Damage Support', cat: 'support', color: 'blue', tags: ['support'],
    st: ['50% less Damage'], cmods: [{ n: 'Damage', t: 'MORE', v: -50 }, { n: 'Damage', t: 'INC', v: 20 },
      { n: 'Damage', t: 'MORE', v: -20, tags: [{ type: 'Condition', var: 'LowLife' }] }],
    ls: { 30: { sdata: { duration: 4 } }, 34: { st: ['47% less Damage'] },
      35: { st: ['47% less Damage'], cmods: [{ n: 'Damage', t: 'MORE', v: -46 }] } } },
] }));

function buildFor(gemId: string) {
  const build = createSamplePoe1Build();
  build.tree = { ...build.tree, allocatedNodeIds: [], masteryEffects: {}, socketedJewels: {} };
  build.items = { helmet: { id: 'helmet', rarity: 'RARE', name: 'Synthetic Helmet', baseName: 'Test Helmet',
    slotType: 'Helmet', quality: 0, implicits: [], explicits: [] } };
  build.equipped = { Helmet: 'helmet' };
  build.skills = [{ id: 'main', label: 'Synthetic skill', enabled: true, slot: 'Helmet',
    gems: [{ instanceId: 'main', gemId, enabled: true, level: 20, quality: 0 }] }];
  build.mainSkillGroupId = 'main';
  build.config = { ...build.config, enemyIsBoss: 'None', enemyColdResist: 0, enemyShocked: false,
    usePowerCharges: false, useFrenzyCharges: false, useEnduranceCharges: false,
    conditionLowLife: false, customMods: '', rawInputs: {} };
  return build;
}

describe('PoE 1 conditional socketed damage mechanisms', () => {
  it.each([['physical', 4, 20], ['physical', 5, 21], ['fire', 5, 20]] as const)(
    'grants Awakened Added Fire level bonuses to %s gems at support level %s', (damage, level, expected) => {
      const build = buildFor(`w13_${damage}`);
      build.skills[0]!.gems.push({ instanceId: 'support', gemId: 'w13_awakened_fire', enabled: true, level, quality: 0 });
      expect(calculateBuild(build).offence.mainSkillLevel).toBe(expected);
    });

  it('preserves conditional support semantics when text overrides unconditional damage', () => {
    const build = buildFor('w13_hit');
    const baseline = calculateBuild(build).offence.totalDps;
    build.config.conditionLowLife = true;
    build.skills[0]!.gems.push({ instanceId: 'support', gemId: 'w13_support', enabled: true, level: 34, quality: 0 });
    // The engine rounds the combined 0.53 * 0.8 MORE multiplier to 0.42.
    expect(calculateBuild(build).offence.totalDps).toBeCloseTo(baseline * 1.2 * 0.42, 4);
  });

  it.each([[20, 0.6], [30, 0.6], [34, 0.636], [35, 0.54]])(
    'uses the support level %s text or compiled data with the correct fallback', (level, multiplier) => {
      const build = buildFor('w13_hit');
      const baseline = calculateBuild(build).offence.totalDps;
      build.skills[0]!.gems.push({ instanceId: 'support', gemId: 'w13_support', enabled: true, level, quality: 0 });
      expect(calculateBuild(build).offence.totalDps).toBeCloseTo(baseline * multiplier, 4);
    });

  it.each(['w13_hit', 'w13_dot'])('applies low-life damage only to socketed %s while the condition holds', (gemId) => {
    const build = buildFor(gemId);
    const baseline = calculateBuild(build).offence.totalDps;
    expect(baseline).toBeGreaterThan(0);
    build.items.helmet!.explicits = ['Socketed Gems deal 30% more Damage while on Low Life'];
    expect(calculateBuild(build).offence.totalDps).toBeCloseTo(baseline, 4);
    build.config.conditionLowLife = true;
    expect(calculateBuild(build).offence.totalDps).toBeCloseTo(baseline * 1.3, 4);
    build.skills[0]!.slot = 'Body Armour';
    expect(calculateBuild(build).offence.totalDps).toBeCloseTo(baseline, 4);
  });

  it('multiplies conditional and unconditional affixes with equal magnitudes independently', () => {
    const build = buildFor('w13_dot');
    const baseline = calculateBuild(build).offence.totalDps;
    build.config.conditionLowLife = true;
    build.items.helmet!.explicits = ['Socketed Gems deal 30% more Damage',
      'Socketed Gems deal 30% more Damage while on Low Life',
      'Socketed Gems deal 30% more Elemental Damage'];
    expect(calculateBuild(build).offence.totalDps).toBeCloseTo(baseline * 1.3 ** 3, 4);
  });

  it('retains the full-life condition on less damage modifiers', () => {
    const build = buildFor('w13_hit');
    const baseline = calculateBuild(build).offence.totalDps;
    build.config.conditionFullLife = true;
    build.items.helmet!.explicits = ['Socketed Skills deal 20% less Cold Damage while on Full Life'];
    expect(calculateBuild(build).offence.totalDps).toBeCloseTo(baseline * 0.8, 4);
    build.config.conditionFullLife = false;
    build.config.conditionLowLife = true;
    expect(calculateBuild(build).offence.totalDps).toBeCloseTo(baseline, 4);
  });
});

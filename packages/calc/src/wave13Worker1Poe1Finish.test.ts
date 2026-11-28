import { beforeAll, describe, expect, it } from 'vitest';
import { createSamplePoe1Build, registerGemsData } from '@webpob/data';
import { calculateBuild } from './engine.js';

beforeAll(() => registerGemsData('poe1', { game: 'poe1', count: 2, gems: [
  { id: 'w13_hit', en: 'Synthetic Cold Spell', cat: 'active', color: 'blue', tags: ['spell', 'cold'],
    stypes: ['Spell', 'Damage'], ct: 1, cc: 0, bd: { Cold: [100, 100] } },
  { id: 'w13_dot', en: 'Synthetic Cold Dot', cat: 'active', color: 'blue', tags: ['spell', 'cold', 'duration'],
    stypes: ['Spell', 'DamageOverTime', 'Duration'], ct: 1, cc: 0,
    sdata: { ColdDot: 100, dotIsSpell: true, duration: 4 } },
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
    build.items.helmet!.explicits = ['Socketed Skills deal 20% less Cold Damage while on Full Life'];
    expect(calculateBuild(build).offence.totalDps).toBeCloseTo(baseline * 0.8, 4);
    build.config.conditionLowLife = true;
    expect(calculateBuild(build).offence.totalDps).toBeCloseTo(baseline, 4);
  });
});

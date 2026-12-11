import { describe, expect, it } from 'vitest';
import type { Mod } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { ModDB } from '../modDb.js';
import { parseModLine, parseModLineWithProvenance } from '../modParser.js';

const source = 'Synthetic PoE 2 1.0 Batch 3';
const parse = (line: string) => parseModLine(line, source, { game: 'poe2' });
const mod = (name: string, type: Mod['type'], value: Mod['value'], tags?: Mod['tags']): Mod => ({
  name, type, value, flags: 0, keywordFlags: 0, source, ...(tags ? { tags } : {}),
});
const scaling = [
  ['increased', 'INC', 20], ['reduced', 'INC', -20],
  ['more', 'MORE', 20], ['less', 'MORE', -20],
] as const;

function nightguardBuild() {
  const build = createEmptyBuild('poe2');
  build.level = 80;
  build.config.customMods = [
    '+100 to Spirit',
    'You have no Spirit',
    'Base Maximum Nightguard is 100',
    '+10 to Maximum Nightguard per level',
  ].join('\n');
  return build;
}

describe('PoE 2 1.0 Embrace the Night / Nightguard (#2683)', () => {
  it.each(['You have no Spirit', 'Remove all Spirit', 'Removes all Spirit.'])(
    'emits both the zero Spirit override and flag: %s', line => {
      expect(parse(line)).toEqual([mod('Spirit', 'OVERRIDE', 0), mod('ZeroSpirit', 'FLAG', true)]);
    },
  );

  it('keeps Nightguard base and level scaling isolated on the Nightguard stat', () => {
    const base = parse('Base Maximum Nightguard is 100');
    const perLevel = parse('+10 to Maximum Nightguard per level');
    expect(base).toEqual([mod('PlayerHasNightguard', 'FLAG', true), mod('Nightguard', 'BASE', 100)]);
    expect(perLevel).toEqual([mod('Nightguard', 'BASE', 10, [{ type: 'Multiplier', var: 'Level' }])]);
    const db = new ModDB();
    db.addMods([...base, ...perLevel]);
    db.setMultiplier('Level', 80);
    expect(db.flag('PlayerHasNightguard')).toBe(true);
    expect(db.sum('BASE', 'Nightguard')).toBe(900);
    expect(db.sum('BASE', 'Darkness')).toBe(0);
  });

  it('keeps Darkness base and level scaling on Darkness without granting Nightguard absorption', () => {
    const base = parse('Base Maximum Darkness is 100');
    const perLevel = parse('+10 to Maximum Darkness per level');
    expect(base).toEqual([mod('Darkness', 'BASE', 100)]);
    expect(perLevel).toEqual([mod('Darkness', 'BASE', 10, [{ type: 'Multiplier', var: 'Level' }])]);
    const db = new ModDB();
    db.addMods([...base, ...perLevel]);
    db.setMultiplier('Level', 80);
    expect(db.flag('PlayerHasNightguard')).toBe(false);
    expect(db.flag('DarknessAbsorbsDamage')).toBe(false);
    expect(db.sum('BASE', 'Darkness')).toBe(900);
  });

  it.each(scaling)('parses %s Maximum Nightguard and Darkness into distinct stats', (kind, type, value) => {
    expect(parse(`20% ${kind} Maximum Nightguard`)).toEqual([mod('Nightguard', type, value)]);
    expect(parse(`20% ${kind} Maximum Darkness`)).toEqual([mod('Darkness', type, value)]);
  });

  it('calculates zero Spirit and 900 Nightguard at level 80 with the official wording', () => {
    const build = nightguardBuild();
    const withSpirit = calculateBuild({ ...build, config: { ...build.config, customMods: '+100 to Spirit' } });
    expect(withSpirit.defence.spirit).toBeGreaterThan(0);
    const result = calculateBuild(build);
    expect(result.defence.spirit).toBe(0);
    expect(result.defence.spiritUnreserved).toBe(0);
    expect(result.defence.darkness).toBe(900);
  });

  it.each([
    ['20% increased Maximum Nightguard', 1080],
    ['20% reduced Maximum Nightguard', 720],
    ['20% more Maximum Nightguard', 1080],
    ['20% less Maximum Nightguard', 720],
  ] as const)('applies %s in calculateBuild', (line, expected) => {
    const build = nightguardBuild();
    build.config.customMods += `\n${line}`;
    expect(calculateBuild(build).defence.darkness).toBe(expected);
  });

  it('accepts case variation and terminal punctuation on the Nightguard wording', () => {
    expect(parse('BASE MAXIMUM NIGHTGUARD IS 100.')).toEqual(parse('Base Maximum Nightguard is 100'));
    expect(parse('+10 TO MAXIMUM NIGHTGUARD PER LEVEL.')).toEqual(parse('+10 to Maximum Nightguard per level'));
    expect(parse('YOU HAVE NO SPIRIT.')).toEqual(parse('You have no Spirit'));
  });
});

describe('PoE 2 1.0 Arcane Archery (#2680)', () => {
  it('grants the reusable Bow and Wand equipment permission', () => {
    expect(parse('You can equip a Wand while wielding a Bow')).toEqual([mod('ArcaneArchery', 'FLAG', true)]);
  });

  it.each([['increased', 40], ['reduced', -40]] as const)(
    'parses %s bonuses gained from the equipped Wand', (kind, value) => {
      const mods = parse(`40% ${kind} bonuses gained from equipped Wand`);
      expect(mods).toEqual([mod('EffectOfBonusesFromWand', 'INC', value)]);
      const db = new ModDB();
      db.addMods(mods);
      expect(db.sum('INC', 'EffectOfBonusesFromWand')).toBe(value);
      expect(db.sum('INC', 'EffectOfBonusesFromQuiver')).toBe(0);
    },
  );
});

describe('PoE 2 1.0 Life Recharge (#2681)', () => {
  it.each(['Life Recharges instead of Energy Shield', 'Energy Shield Recharge instead applies to Life'])(
    'redirects recharge and disables Energy Shield recharge: %s', line => {
      const db = new ModDB();
      db.addMods(parse(line));
      expect(db.flag('EnergyShieldRechargeAppliesToLife')).toBe(true);
      expect(db.flag('NoEnergyShieldRecharge')).toBe(true);
      expect(db.flag('EternalYouth')).toBe(true);
      expect(parse(line)).toHaveLength(3);
    },
  );

  it('grants Life recharge without disabling Energy Shield recharge for Tetzlapokal’s Desire', () => {
    const mods = parse('Life Recharges');
    expect(mods).toEqual([mod('EnergyShieldRechargeAppliesToLife', 'FLAG', true)]);
    const db = new ModDB();
    db.addMods(mods);
    expect(db.flag('EnergyShieldRechargeAppliesToLife')).toBe(true);
    expect(db.flag('NoEnergyShieldRecharge')).toBe(false);
    expect(db.flag('EternalYouth')).toBe(false);
  });
});

describe('PoE 2 1.0 Unique modifiers (#2678)', () => {
  it('prevents inherent Rage loss only during a Flask effect', () => {
    const mods = parse('No inherent loss of Rage during Effect');
    expect(mods).toEqual([mod('InherentRageLossIsPrevented', 'FLAG', true, [
      { type: 'Condition', var: 'UsingFlask' },
    ])]);
    const db = new ModDB();
    db.addMods(mods);
    expect(db.flag('InherentRageLossIsPrevented')).toBe(false);
    db.setCondition('UsingFlask', true);
    expect(db.flag('InherentRageLossIsPrevented')).toBe(true);
    db.setCondition('UsingFlask', false);
    expect(db.flag('InherentRageLossIsPrevented')).toBe(false);
  });

  it.each([
    [false, false, 0], [false, true, 0], [true, false, 0], [true, true, 35],
  ] as const)('requires GemCorrupted=%s and UsingFlask=%s for Cost Efficiency', (corrupted, flask, value) => {
    const mods = parse('Skills from Corrupted Gems have 35% increased Cost Efficiency during any Flask effect');
    expect(mods).toEqual([mod('CostEfficiency', 'INC', 35, [
      { type: 'Condition', var: 'GemCorrupted' }, { type: 'Condition', var: 'UsingFlask' },
    ])]);
    const db = new ModDB();
    db.addMods(mods);
    db.setCondition('GemCorrupted', corrupted);
    db.setCondition('UsingFlask', flask);
    expect(db.sum('INC', 'CostEfficiency')).toBe(value);
  });

  it('uses finite Infinite Parry Range modifiers for both projectile and non-projectile ranges', () => {
    const mods = parse('Infinite Parry Range');
    expect(mods).toEqual(['ParryRangeNonProj', 'ParryRangeProj'].map(name => mod(name, 'INC', 1e6)));
    const db = new ModDB();
    db.addMods(mods);
    for (const name of ['ParryRangeNonProj', 'ParryRangeProj']) {
      expect(Number.isFinite(db.sum('INC', name))).toBe(true);
      // No base range must still evaluate to zero, rather than 0 * Infinity => NaN.
      expect(db.calcStatTotal(name)).toBe(0);
      db.addMod(mod(name, 'BASE', 2));
      expect(db.calcStatTotal(name)).toBe(20002);
      expect(Number.isFinite(db.calcStatTotal(name))).toBe(true);
    }
  });
});

describe('PoE 2 1.0 incoming slow magnitude (#2621)', () => {
  it.each(scaling)('parses %s Slowing Potency of Debuffs on you', (kind, type, value) => {
    expect(parse(`20% ${kind} Slowing Potency of Debuffs on you`)).toEqual([mod('SlowEffectOnSelf', type, value)]);
  });

  it('combines increases and reductions separately from more and less slow potency', () => {
    const db = new ModDB();
    db.addMod(mod('SlowEffectOnSelf', 'BASE', 100));
    for (const line of [
      '20% increased Slowing Potency of Debuffs on you',
      '10% reduced Slowing Potency of Debuffs on you',
      '20% more Slowing Potency of Debuffs on you',
      '50% less Slowing Potency of Debuffs on you',
    ]) db.addMods(parse(line));
    expect(db.calcStatTotal('SlowEffectOnSelf')).toBeCloseTo(66);
  });
});

describe('PoE 2 Batch 3 rule routing', () => {
  it.each([
    'You have no Spirit',
    'Base Maximum Nightguard is 100',
    '+10 to Maximum Nightguard per level',
    '20% increased Maximum Nightguard',
    'You can equip a Wand while wielding a Bow',
    '40% reduced bonuses gained from equipped Wand',
    'Life Recharges instead of Energy Shield',
    'Life Recharges',
    'No inherent loss of Rage during Effect',
    'Skills from Corrupted Gems have 35% increased Cost Efficiency during any Flask effect',
    'Infinite Parry Range',
    '20% reduced Slowing Potency of Debuffs on you',
  ])('selects the dedicated PoE 2 rule table: %s', line => {
    expect(parseModLineWithProvenance(line, source, { game: 'poe2' }).layer).toBe('handwritten-poe2');
    expect(parseModLineWithProvenance(line, source, { game: 'poe1' }).layer).not.toBe('handwritten-poe2');
  });
});

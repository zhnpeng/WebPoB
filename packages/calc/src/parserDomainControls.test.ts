import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ModFlag } from '@webpob/core';
import { createEmptyBuild, type CompactTreePayload } from '@webpob/data';
import { runCalcSetup } from './calcSetup.js';
import { parseModLine, parseModLines, parseModLineWithProvenance } from './modParser.js';

describe('PoE 1 crafting rules in PoE 2', () => {
  it.each([
    'Determination has 35% increased Aura Effect',
    'Bone Offering has 35% increased Effect',
    'Arrows Chain +1 times',
    'While a Pinnacle Atlas Boss is in your Presence, Determination has 35% increased Aura Effect',
    'Intimidate Enemies for 4 seconds on Hit',
    'Unnerve Enemies for 4 seconds on Hit',
    'Your Cold Damage can Ignite',
    'Your Fire Damage can Shock',
    'Chaos Damage taken does not bypass Energy Shield while not on Low Life',
    'Adds 20 to 40 Cold Damage against Chilled or Frozen Enemies',
    '+10% to all Elemental Resistances if Corrupted',
    '25% increased Effect of Socketed Abyss Jewels',
  ])('does NOT activate PoE 1 rule for "%s" when game === "poe2"', (line) => {
    const prov = parseModLineWithProvenance(line, 'Item', { game: 'poe2' });
    expect(prov.layer).not.toBe('handwritten-poe1');
    expect(prov.mods).toEqual([]);
  });

  it('preserves native PoE 2 rules untouched for shared phrasings', () => {
    const blockIntim = parseModLineWithProvenance('Permanently Intimidate Enemies on Block', 'Item', {
      game: 'poe2',
    });
    expect(blockIntim.layer).toBe('handwritten-poe2');
    expect(blockIntim.mods).toEqual([
      expect.objectContaining({ name: 'IntimidateOnBlock', type: 'FLAG', value: true }),
    ]);

    const surgeSpell = parseModLineWithProvenance('Gain Arcane Surge on Hit with Spells', 'Item', {
      game: 'poe2',
    });
    expect(surgeSpell.layer).toBe('handwritten-poe2');
    expect(surgeSpell.mods).toEqual([
      expect.objectContaining({ name: 'ArcaneSurgeOnHitChance', type: 'BASE', value: 100 }),
    ]);
  });
});

it('preserves PoE 2 speed and burning representations', () => {
  expect(parseModLines(['20% increased Attack and Cast Speed'], 'Synthetic', { game: 'poe2' }))
    .toEqual([expect.objectContaining({ flags: ModFlag.Attack }), expect.objectContaining({ flags: ModFlag.Spell })]);
  expect(parseModLines(['23% increased Burning Damage'], 'Synthetic', { game: 'poe2' }))
    .toEqual([expect.objectContaining({ name: 'IgniteDamage', value: 23 })]);
});

it('preserves PoE 1 exertion, culling and strength rules', () => {
  const poe1Exerted = parseModLine('Exerted Attacks have 25% increased Area of Effect', 'Synthetic', { game: 'poe1' });
  expect(poe1Exerted[0]?.tags ?? []).toEqual([]);
  const poe1 = parseModLine('Critical Strikes have Culling Strike', 'Item', { game: 'poe1' });
  expect(poe1.map(m => m.name)).toEqual(['CriticalCullPercent', 'CritCanCull']);
  expect(poe1.some(m => m.tags?.length)).toBe(false);
  expect(parseModLine('Iron Will', 'test', { game: 'poe1' })).toMatchObject([{ name: 'IronWill', type: 'FLAG' }]);
  expect(parseModLine('Iron Grip', 'test', { game: 'poe1' })).toMatchObject([{ name: 'IronGrip', type: 'FLAG' }]);
});

it.each([
  'You can Break Enemy Armour to below 0',
  'Break Armour equal to 10% of Hit Damage dealt',
  'Projectiles Pierce enemies with Fully Broken Armour',
])('rejects PoE 2 armour rule %s in PoE 1', line => {
  expect(parseModLine(line, 'Synthetic', { game: 'poe1' })).toEqual([]);
});

it.each(['Also grants 174 Guard', 'also grants 174 guard', 'ALSO GRANTS 174 GUARD'])('rejects Charm Guard %s in PoE 1', line => {
  expect(parseModLines([line], 'Stone Charm', { game: 'poe1' })).toEqual([]);
});

it('rejects PoE 2 ascendancy, ailment and shield rules in PoE 1', () => {
  expect(parseModLines(['Hulking Form', 'all_damage_can_shock', 'all_damage_can_chill'], 'Test', { game: 'poe1' })).toEqual([]);
  expect(parseModLine('Cannot use Shield Skills', 'item', { game: 'poe1' })).toEqual([]);
  expect(parseModLine('Chaos Incarnate', 'Test', { game: 'poe1' })).toEqual([]);
});

it('preserves all PoE 1 3.30 node and individual stat parser outputs', () => {
  const tree = JSON.parse(readFileSync(new URL('../../../apps/web/public/data/poe1-tree-3_30.json', import.meta.url), 'utf8')) as CompactTreePayload;
  expect(tree.nodes).toHaveLength(2897);
  expect(tree.nodes.reduce((count, node) => count + (node.st?.length ?? 0), 0)).toBe(4179);
  const output = tree.nodes.map(node => ({
    id: node.id,
    mods: parseModLines(node.st ?? [], 'PoE 1 baseline', { game: 'poe1' }),
    lines: (node.st ?? []).map(line => parseModLine(line, 'PoE 1 baseline', { game: 'poe1' })),
  }));
  // Since 45297c73, PoE 1 rules changed 24 stats on 20 nodes (staff and blind
  // crit, weapon penetration, aggravated bleed) plus Ancestral Bond's packed text.
  expect(createHash('sha256').update(JSON.stringify(output)).digest('hex'))
    .toBe('700b63213315e4ca3606a452da03f6d9766a28bfad93fcb2402b454fcc292b0b');
});

it('preserves Pain Attunement and its Low Life gate in PoE 1', () => {
  const line = '30% more Spell Damage when on Low Life';
  expect(parseModLine(line, 'Legacy', { game: 'poe1' })).toEqual([
    expect.objectContaining({ name: 'PainAttunement', type: 'FLAG', value: true }),
  ]);
  const build = createEmptyBuild('poe1');
  build.config.customMods = line;
  expect(runCalcSetup(build).db.more('Damage', ModFlag.Spell)).toBe(1);
  build.config.conditionLowLife = true;
  expect(runCalcSetup(build).db.more('Damage', ModFlag.Spell)).toBe(1.3);
});

it('keeps Temporalis cooldown recovery out of PoE 1', () => {
  const line = 'Skills have -2.03 seconds to Cooldown';
  expect(
    parseModLine(line, 'Temporalis', { game: 'poe1' }).some((m) => m.name === 'CooldownRecoveryFromTemporalis'),
  ).toBe(false);
});

const source = 'Synthetic PoE 2 1.0 Batch 3';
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
])('excludes the PoE 2 rule table in PoE 1 for %s', line => {
  expect(parseModLineWithProvenance(line, source, { game: 'poe1' }).layer).not.toBe('handwritten-poe2');
});

it.each(['Gain an additional Weapon Set', '获得额外一个武器组', '獲得額外一個武器組'])(
  'keeps additional weapon sets out of PoE 1 for %s', line => {
    expect(parseModLine(line, 'Synthetic', { game: 'poe1' }).some(mod => mod.name === 'AdditionalWeaponSet')).toBe(false);
  },
);

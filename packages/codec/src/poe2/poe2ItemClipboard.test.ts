import { describe, expect, it } from 'vitest';
import { normalizeStatLineToEn, toSimplifiedZh } from '@webpob/i18n';
import { formatItemToPobText, parseItemText } from '../itemParser.js';

const skills = ['Grants Skill: Level 19 Discipline', 'Grants Skill: Level 19 Azmerian Wolf'];
const rune = 'Allies in your Presence deal 80% increased Damage';
const companion = 'You can have any number of Companions of different types';
const hammer = 'Hammer Skills convert Fire Damage to Cold Damage';
const sylvanMods = [
  '72% increased Spirit',
  '+30 to Intelligence',
  'Companions deal 83% increased damage to your Marked targets',
  companion,
  hammer,
];
const flavour = [
  'Darkness howls through ancient bones, a wistful cry',
  'on hollow winds. The moon listens. The pack gathers.',
];

function clipboard(name: string, sections: string[][], rarity = 'Rare'): string {
  return [
    `Item Class: Sceptres\nRarity: ${rarity}\n${name}\nStoic Sceptre`,
    ...sections.map(section => section.join('\n')),
  ].join('\n--------\n');
}

function roundTrip(text: string, excluded: string[] = []) {
  const item = parseItemText(text, 'clipboard-regression', 'poe2')!;
  expect(item).not.toBeNull();
  const exported = formatItemToPobText(item, 'poe2');
  for (const line of excluded) {
    expect(item.implicits.join('\n')).not.toContain(line);
    expect(item.explicits.join('\n')).not.toContain(line);
    expect(exported).not.toContain(line);
  }
  const again = parseItemText(exported, 'clipboard-regression', 'poe2')!;
  expect(again.implicits).toEqual(item.implicits);
  expect(again.explicits).toEqual(item.explicits);
  expect(again.corrupted).toBe(item.corrupted);
  expect(formatItemToPobText(again, 'poe2')).toBe(exported);
  return item;
}

describe('PoE 2 game clipboard modifier sections (PoB2 #2675)', () => {
  it.each([false, true])("keeps Sylvan's Effigy skills and all five explicits (advanced: %s)", advanced => {
    const item = roundTrip(clipboard("Sylvan's Effigy", [
      ['Spirit: 172 (augmented)'],
      ['Requires: Level 78, 100 Int'],
      ['Sockets: S S'],
      ['Item Level: 82'],
      [`${rune} (rune)`],
      advanced ? skills.flatMap(line => ['{ Implicit Modifier }', line]) : skills,
      advanced ? sylvanMods.flatMap(line => [
        '{ Unique Modifier — Damage, Minion }',
        line === companion ? `${line} — Unscalable Value`
          : line.replace('83%', '83(70-100)%').replace('+30', '+30(20-40)'),
      ]) : sylvanMods,
      flavour,
      ['Corrupted'],
    ], 'Unique'), [...flavour, 'Unscalable Value', '{ Unique Modifier', '(70-100)', '(20-40)']);
    expect(item.implicits).toEqual(['+172 to Spirit', rune, ...skills]);
    expect(item.explicits).toEqual(sylvanMods);
    expect(item.corrupted).toBe(true);
  });

  it('classifies a dedicated skill section before only supported rare explicits', () => {
    const item = roundTrip(clipboard('Dusk Call', [
      [skills[0]!],
      ['+30 to Intelligence', '20% increased Spirit'],
      ['Corrupted'],
    ]));
    expect(item.implicits).toEqual([skills[0]]);
    expect(item.explicits).toEqual(['+30 to Intelligence', '20% increased Spirit']);
    expect(item.corrupted).toBe(true);
  });

  it('classifies every granted skill even with earlier rune implicits and no Spirit panel', () => {
    const granted = [...skills, 'Grants Skill: Level 10 Fireball'];
    const item = roundTrip(clipboard('Dusk Call', [
      [`${rune} (rune)`], granted, ['+30 to Intelligence'], ['A line of flavour text'],
    ]), ['A line of flavour text']);
    expect(item.implicits).toEqual([rune, ...granted]);
    expect(item.explicits).toEqual(['+30 to Intelligence']);
  });

  it('keeps a mixed skill block explicit without any dedicated implicit section', () => {
    const explicits = ['Grants Skill: Level 10 Fireball', '+30 to Intelligence', companion];
    const item = roundTrip(clipboard('Dusk Call', [explicits, ['A line of flavour text']]), ['A line of flavour text']);
    expect(item.implicits).toEqual([]);
    expect(item.explicits).toEqual(explicits);
  });

  it('keeps a granted skill inside a mixed explicit block and drops later rare flavour', () => {
    const explicits = ['Grants Skill: Level 10 Fireball', '+30 to Intelligence', companion];
    const item = roundTrip(clipboard('Dusk Call', [
      [skills[0]!], explicits, ['A line of flavour text'], ['Corrupted'],
    ]), ['A line of flavour text']);
    expect(item.implicits).toEqual([skills[0]]);
    expect(item.explicits).toEqual(explicits);
  });

  it.each(['获得技能', '獲得技能', '赋予技能', '賦予技能'])('recognizes localized %s sections with Chinese explicits and flavour', grant => {
    const skill = `${grant}：等级 19 纪律`;
    const explicits = ['+30 智慧', '精魂提高 20%'];
    const text = [
      '物品类别：权杖\n稀有度：稀有\n暮色之唤\nStoic Sceptre',
      `{ Implicit Modifier }\n${skill}`,
      explicits.join('\n'),
      '远古的森林在月光下低语。\n狼群在寂静中集结。',
      '已腐化',
    ].join('\n--------\n');
    const item = roundTrip(text, ['远古的森林', '狼群在寂静']);
    expect(item.implicits).toEqual([normalizeStatLineToEn(toSimplifiedZh(skill))]);
    expect(item.explicits).toEqual(explicits.map(line => normalizeStatLineToEn(line)));
    expect(item.corrupted).toBe(true);
  });

  it.each(['Unscalable Value', '无法缩放的数值', '無法縮放的數值'])('removes the advanced-copy %s suffix from implicits, explicits and export', suffix => {
    const item = roundTrip(clipboard('Dusk Call', [
      [`${skills[0]} — ${suffix}`],
      [`${companion} — ${suffix}`],
    ]), [suffix]);
    expect(item.implicits).toEqual([skills[0]]);
    expect(item.explicits).toEqual([companion]);
    item.explicits = [`${companion} — ${suffix}`];
    expect(formatItemToPobText(item, 'poe2')).not.toContain(suffix);
  });

  it.each([companion, hammer])('preserves a single unsupported unique explicit: %s', explicit => {
    const item = roundTrip(clipboard('Synthetic Unique', [[explicit]], 'Unique'));
    expect(item.implicits).toEqual([]);
    expect(item.explicits).toEqual([explicit]);
  });

  it('retains additional genuine modifier sections after the first explicit block', () => {
    const item = roundTrip(clipboard('Dusk Call', [
      [skills[0]!], ['+30 to Intelligence'], [companion], [hammer],
      ["Hits can't be Evaded"], ['20% increased Spirit'], ['A line of flavour text'], ['Mirrored'], ['Note: example.test'],
    ]), ['A line of flavour text']);
    expect(item.implicits).toEqual([skills[0]]);
    expect(item.explicits).toEqual(['+30 to Intelligence', companion, hammer, "Hits can't be Evaded", '20% increased Spirit']);
  });

  it.each(['Corrupted', 'Mirrored', 'Unidentified', 'Note: example.test', ''])('drops trailing flavour before %s without requiring granted skills', status => {
    const item = roundTrip(clipboard('Synthetic Unique', [
      [hammer], ['A line of flavour text'], ...(status ? [[status]] : []),
    ], 'Unique'), ['A line of flavour text']);
    expect(item.implicits).toEqual([]);
    expect(item.explicits).toEqual([hammer]);
  });

  it('honors Implicits: N rather than inferring skill sections in PoB text', () => {
    const item = roundTrip([
      'Rarity: RARE', 'Dusk Call', 'Stoic Sceptre', 'Implicits: 1', skills[0],
      'Grants Skill: Level 10 Fireball', '+30 to Intelligence', companion, hammer, 'Corrupted',
    ].join('\n'));
    expect(item.implicits).toEqual([skills[0]]);
    expect(item.explicits).toEqual(['Grants Skill: Level 10 Fireball', '+30 to Intelligence', companion, hammer]);
  });

  it('honors Implicits: N even when PoB text contains section separators', () => {
    const item = roundTrip(clipboard('Dusk Call', [
      ['Implicits: 0'], [skills[0]!], ['+30 to Intelligence'],
    ]));
    expect(item.implicits).toEqual([]);
    expect(item.explicits).toEqual([skills[0], '+30 to Intelligence']);
  });

  it('leaves PoE 1 clipboard section behavior unchanged, including its existing flavour handling', () => {
    const text = [
      'Item Class: Rings\nRarity: Unique\nSynthetic Band\nGold Ring',
      '15% increased Rarity of Items found (implicit)',
      '+30 to Intelligence\n+70 to maximum Life',
      'A line of flavour text', 'Corrupted',
    ].join('\n--------\n');
    const item = parseItemText(text, 'poe1-regression', 'poe1')!;
    expect(item.implicits).toEqual(['15% increased Rarity of Items found']);
    // This patch deliberately preserves the pre-existing PoE 1 parser contract.
    expect(item.explicits).toEqual(['+30 to Intelligence', '+70 to maximum Life', 'A line of flavour text']);
    expect(item.corrupted).toBe(true);
    const again = parseItemText(formatItemToPobText(item, 'poe1'), 'poe1-regression', 'poe1')!;
    expect(again.implicits).toEqual(item.implicits);
    expect(again.explicits).toEqual(item.explicits);
  });
});

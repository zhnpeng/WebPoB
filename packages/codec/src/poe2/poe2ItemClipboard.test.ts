import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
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

describe.each(['poe1', 'poe2'] as const)('%s item requirements', game => {
  const header = ['Rarity: RARE', 'Demo', 'Plate Belt'];
  const mods = ['+100 to Armour', '+10 to Strength'];

  it.each(['Requires 50 Str', 'Requires 30 Dex, 40 Int', 'Requires: Level 20', 'Requires Level 20'])(
    'skips "%s" without consuming an implicit', requirement => {
      for (const count of [0, 1]) {
        const text = [...header, ...(count ? ['Implicits: 1'] : []), requirement, ...mods].join('\n');
        const item = parseItemText(text, 'requirements', game)!;
        expect(item.levelReq).toBe(requirement.includes('Level') ? 20 : undefined);
        expect(item.implicits).toEqual(mods.slice(0, count));
        expect(item.explicits).toEqual(mods.slice(count));
        expect(item.modLines?.map(mod => mod.line)).toEqual(mods);
      }
    });

  it('preserves class and charge modifiers in their own buckets', () => {
    const text = [...header, 'Implicits: 1', 'Requires Class Witch', mods[0], 'Requires no charge to use'].join('\n');
    const item = parseItemText(text, 'requirements', game)!;
    expect(item.implicits).toEqual([mods[0]]);
    expect(item.explicits).toEqual(['Requires Class Witch', 'Requires no charge to use']);
    expect(item.modLines).toEqual(expect.arrayContaining([
      expect.objectContaining({ line: 'Requires Class Witch', bucket: 'classRequirement' }),
      expect.objectContaining({ line: 'Requires no charge to use', bucket: 'explicit' }),
    ]));
  });
});

describe('PoE 2 game clipboard modifier sections (PoB2 #2675)', () => {
  it('treats an unknown Trap as two-handed (#2996)', () => {
    const item = parseItemText('Rarity: RARE\nTest\nSynthetic Trap\nPhysical Damage: 4-8\nAttacks per Second: 1.2', 'trap', 'poe2')!;
    expect(item.weaponStats).toMatchObject({ weaponType: 'Trap', twoHanded: true });
  });

  it.each(['Targe', 'Tower Shield', 'Crest Shield'])('exports a concrete offhand base for %s (#2844)', baseName => {
    const text = formatItemToPobText({
      id: 'off', name: 'Test', rarity: 'RARE', slotType: 'Weapon 2', baseName,
      quality: 0, implicits: [], explicits: [],
    }, 'poe2');
    const item = parseItemText(text, 'off', 'poe2')!;
    expect(item.baseName).not.toBe(baseName);
    expect(item.baseName.endsWith(baseName)).toBe(true);
    expect(item.slotType).toBe('Weapon 2');
  });

  it("keeps both untagged skills implicit before Sylvan's Effigy advanced modifiers (#3001)", () => {
    const item = roundTrip(clipboard("Sylvan's Effigy", [
      skills, sylvanMods.flatMap(line => ['{ Unique Modifier }', line]),
    ], 'Unique'), ['{ Unique Modifier }']);
    expect(item.implicits).toEqual(skills);
    expect(item.explicits).toEqual(sylvanMods);
  });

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

  it.each([
    'Chaos Inoculation',
    'Iron Reflexes',
    'Soul Eater',
    'Knockback direction is reversed',
    'Flammability Magnitude is doubled',
    'Presence Radius is doubled',
  ])('preserves text-only modifier section "%s" in normal and advanced PoE 2 clipboard copies', (mechanic) => {
    const normalText = [
      'Item Class: Helmets\nRarity: Unique\nSynthetic Item\nIron Hat',
      'Grants Skill: Level 1 Discipline',
      '+30 to maximum Life',
      mechanic,
    ].join('\n--------\n');
    const normal = roundTrip(normalText);
    expect(normal.implicits).toEqual(['Grants Skill: Level 1 Discipline']);
    expect(normal.explicits).toEqual(['+30 to maximum Life', mechanic]);

    const advancedText = [
      'Item Class: Helmets\nRarity: Unique\nSynthetic Item\nIron Hat',
      'Grants Skill: Level 1 Discipline',
      '{ Unique Modifier }\n+30 to maximum Life',
      `{ Unique Modifier }\n${mechanic}`,
      'The wilds remember what mortals forget.',
    ].join('\n--------\n');
    const advanced = roundTrip(advancedText, ['The wilds remember what mortals forget.']);
    expect(advanced.implicits).toEqual(['Grants Skill: Level 1 Discipline']);
    expect(advanced.explicits).toEqual(['+30 to maximum Life', mechanic]);
  });

  it('preserves non-trailing text sections while stripping only trailing prose flavour (EN and ZH-CN)', () => {
    const withTrailingLore = roundTrip([
      'Item Class: Helmets\nRarity: Unique\nSynthetic Item\nIron Hat',
      'Grants Skill: Level 1 Discipline',
      '+30 to maximum Life',
      'Chaos Inoculation',
      'The wilds remember what mortals forget.',
    ].join('\n--------\n'), ['The wilds remember what mortals forget.']);
    expect(withTrailingLore.implicits).toEqual(['Grants Skill: Level 1 Discipline']);
    expect(withTrailingLore.explicits).toEqual(['+30 to maximum Life', 'Chaos Inoculation']);

    const zhItem = parseItemText([
      '物品类别: 头盔\n稀 有 度: 传奇\n测试头盔\n铁帽',
      '获得技能: 等级 1 纪律',
      '+30 最大生命',
      '异灵之体',
      '天穹崩落，星辰坠地，唯有愚者敢于仰望。',
    ].join('\n--------\n'), 'zh-flavour', 'poe2')!;
    expect(zhItem.explicits.some(l => /Chaos Inoculation|异灵之体/i.test(l))).toBe(true);
    expect(zhItem.explicits.join('\n')).not.toContain('天穹崩落');
  });

  it('never misclassifies any non-numeric PoE 2 unique catalog modifier as trailing flavour', () => {
    const uniques = JSON.parse(
      readFileSync(fileURLToPath(new URL('../../../../apps/web/public/data/poe2-uniques.json', import.meta.url)), 'utf8'),
    ) as { uniques: Array<{ i?: string[]; e?: string[]; variants?: Array<{ i?: string[]; e?: string[] }> }> };
    const nonNumericMods = new Set<string>();
    for (const entry of uniques.uniques) {
      for (const line of [...(entry.i ?? []), ...(entry.e ?? [])]) {
        if (line && !/[\d%+]/.test(line) && !/^(?:Grants Skill|Socketed|Radius):/i.test(line)) nonNumericMods.add(line);
      }
      for (const variant of entry.variants ?? []) {
        for (const line of [...(variant.i ?? []), ...(variant.e ?? [])]) {
          if (line && !/[\d%+]/.test(line) && !/^(?:Grants Skill|Socketed|Radius):/i.test(line)) nonNumericMods.add(line);
        }
      }
    }
    expect(nonNumericMods.size).toBeGreaterThan(200);
    for (const mod of nonNumericMods) {
      const text = [
        'Item Class: Helmets\nRarity: Unique\nSynthetic Item\nIron Hat',
        'Grants Skill: Level 1 Discipline',
        '+30 to maximum Life',
        mod,
      ].join('\n--------\n');
      const parsed = parseItemText(text, 'catalog-guard', 'poe2')!;
      expect(parsed.explicits.length, `modifier lost as flavour: ${mod}`).toBeGreaterThanOrEqual(2);
    }
  });
});

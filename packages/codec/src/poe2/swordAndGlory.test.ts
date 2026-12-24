import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { createSamplePoe2Build, getBaseItemStats, registerBaseItems } from '@webpob/data';
import { localizeStatLine, normalizeStatLineToPoe2En } from '@webpob/i18n';
import { buildItemViaCanonicalPipeline } from '../canonicalItemBuilder.js';
import { parseCharacterJsonToBuild } from '../characterImporter.js';
import { formatItemToPobText, parseItemText } from '../itemParser.js';
import { buildToPobXml, xmlToBuild } from '../pobCode.js';
import { parseWeGamePoe2Build } from './wegameImporter.js';

beforeAll(() => registerBaseItems(JSON.parse(readFileSync(
  new URL('../../../../apps/web/public/data/poe2-bases.json', import.meta.url), 'utf8',
))));

const baseId = (name: string) => getBaseItemStats(name, 0, 'poe2')!.baseTypeId!;
const parse = (text: string) => parseItemText('Rarity: NORMAL\n' + text, 'sword', 'poe2')!;

describe('PoE 2 sword import and export', () => {
  it.each(['Twilight Longsword', 'Montante (Bejewelled)', 'Ornate Longsword', 'Primordial Blade'])('retains both empty sockets on %s through XML', base => {
    const display = base.replace(' (Bejewelled)', '');
    const baseTypeId = baseId(base);
    const item = parse(display + '\nBase Type Id: ' + baseTypeId);
    const expected = { baseTypeId, socketCount: 1, jewelSocketCount: 1 };
    expect(item).toMatchObject(expected);
    const build = createSamplePoe2Build();
    build.items = { sword: item };
    build.equipped = { 'Weapon 1': item.id };
    const xml = buildToPobXml(build);
    expect(xml).toContain(display + '\nBase Type Id: ' + baseTypeId);
    expect(xml).toContain('Sockets: S J');
    expect(Object.values(xmlToBuild(xml).items)[0]).toMatchObject(expected);
    const canonical = buildItemViaCanonicalPipeline({
      ...item, game: 'poe2', sockets: 'S', baseName: base, baseTypeId: base === display ? baseTypeId : undefined,
    });
    expect(canonical.rawText).toContain(display + '\nBase Type Id: ' + baseTypeId);
    expect(canonical.rawText).toContain('Sockets: S J');
    expect(canonical).toMatchObject(expected);
    const withRune = buildItemViaCanonicalPipeline({
      game: 'poe2', id: 'rune', rarity: 'NORMAL', name: display, slotType: 'Weapon 1',
      baseName: display, baseTypeId, quality: 0, runes: ['Glacial Rune'],
    });
    expect(withRune).toMatchObject({ ...expected, sockets: 'S J', filledSocketCount: 1 });
  });

  it('respects sockets and explicit augment counts ahead of base defaults', () => {
    expect(parse('Montante').jewelSocketCount).toBeUndefined();
    expect(parse('Montante\nImplicits: 1\nBejewelled')).toMatchObject({
      baseTypeId: baseId('Montante (Bejewelled)'), socketCount: 1, jewelSocketCount: 1,
    });
    for (const override of ['Sockets: S S', 'Implicits: 1\nHas 2 Augment Sockets']) {
      const item = parse('Twilight Longsword\n' + override);
      expect(item.socketCount).toBe(2);
      expect(item.jewelSocketCount).toBeUndefined();
    }
    expect(parse('Twilight Longsword\nImplicits: 0\nDestroys all Augment Sockets').socketCount).toBe(0);
    expect(parse('Adorned Gloves\nImplicits: 1\n{rune}Destroys all Augment Sockets on the item to create a Jewel Socket')).toMatchObject({
      socketCount: 0,
      jewelSocketCount: 1,
    });
    const variant = 'Rarity: UNIQUE\nTest Blade\nTwilight Longsword\nVariant: Old\nVariant: New\nImplicits: 0\n{variant:2}Has 2 Augment Sockets';
    expect(parseItemText(variant, 'sword', 'poe2', { variant: 1 })).toMatchObject({ socketCount: 1, jewelSocketCount: 1 });
  });

  it.each([
    ['Runeforged Shortsword', 5, 8], ['Runeforged Arced Blade', 5, 10],
  ] as const)('distinguishes both %s variants and selects numbered IDs', (name, crit, secondCrit) => {
    const second = name + ' (#2)';
    expect(parse(name).weaponStats?.critChance).toBe(crit);
    const text = formatItemToPobText({ ...parse(second), baseTypeId: undefined }, 'poe2');
    expect(text).toContain(name + '\nBase Type Id: ' + baseId(second));
    expect(text).not.toContain(' (#2)');
    const expected = { baseTypeId: baseId(second), weaponStats: { critChance: secondCrit } };
    expect(parseItemText(text, 'roundtrip', 'poe2')).toMatchObject(expected);
    expect(parse([name, 'Base Type Id: 1=' + baseId(name), 'Base Type Id: 2=' + baseId(second),
      'Selected Base Variant: 2'].join('\n'))).toMatchObject(expected);
  });

  it.each([
    ['One Hand Swords', 'Runeforged Shortsword', '47-71', 8, '1.55'],
    ['Two Hand Swords', 'Runeforged Arced Blade', '46-85', 10, '1.40'],
  ] as const)('uses clean English %s clipboard stats through XML', (type, name, damage, crit, speed) => {
    const physical = 'Physical Damage: ' + damage;
    const critical = 'Critical Hit Chance: ' + crit + '.00%';
    const baseTypeId = baseId(name + ' (#2)');
    const expected = { baseTypeId, weaponStats: { critChance: crit } };
    expect(parse(name).baseTypeId).toBe(baseId(name));
    expect(parse(name + '\n' + physical)).toMatchObject(expected);
    expect(parse(name + '\n' + critical)).toMatchObject(expected);
    expect(parse([name, 'Base Type Id: ' + baseId(name), physical, critical].join('\n')).baseTypeId).toBe(baseId(name));
    const sword = parseItemText(['Item Class: ' + type, 'Rarity: NORMAL', name, '--------', physical, critical,
      'Attacks per Second: ' + speed, '--------', 'Item Level: 80'].join('\n'), 'sword', 'poe2')!;
    expect(sword).toMatchObject(expected);
    const build = createSamplePoe2Build();
    build.items = { sword };
    build.equipped = { 'Weapon 1': sword.id };
    const xml = buildToPobXml(build);
    expect(xml).toContain(name + '\nBase Type Id: ' + baseTypeId);
    expect(xml).not.toContain(' (#2)');
    expect(Object.values(xmlToBuild(xml).items)[0]).toMatchObject(expected);
  });

  it.each([
    'Quality: +20%\nPhysical Damage: 47-71',
    'Physical Damage: 47-71 (augmented)',
    'Physical Damage: 47-71\nImplicits: 1\n{rune}20% increased Physical Damage',
    'Physical Damage: 47-71\nImplicits: 0\nAdds 3 to 8 Physical Damage',
    'Critical Hit Chance: 8.00%\nImplicits: 0\n+3% to Critical Hit Chance',
    'Critical Hit Chance: 8.00% (augmented)',
    'Physical Damage: 74-110\nCritical Hit Chance: 8.00%',
  ])('ignores altered or conflicting weapon evidence from %s', stats => {
    const name = 'Runeforged Shortsword';
    const sword = parseItemText('Rarity: RARE\nTest Blade\n' + name + '\n' + stats, 'sword', 'poe2')!;
    expect(sword.baseTypeId).toBe(baseId(name));
  });

  it('exports the English Montante implicit with a clean display name and respects explicit IDs', () => {
    const rare = 'Rarity: RARE\nTest Blade\nMontante\n';
    const implicit = 'Implicits: 1\nBejewelled';
    const sword = parseItemText(rare + implicit, 'sword', 'poe2')!;
    expect(formatItemToPobText(sword, 'poe2')).toContain('Montante\nBase Type Id: ' + baseId('Montante (Bejewelled)'));
    const primary = parseItemText(rare + 'Base Type Id: ' + baseId('Montante') + '\n' + implicit, 'sword', 'poe2')!;
    expect(primary.jewelSocketCount).toBeUndefined();
  });

  it('distinguishes Runic and Runeforged Shortswords sharing a CN label', () => {
    expect(parse('符文短剑').baseName).toBe('Runic Shortsword');
    expect(parse('符文短剑\nPhysical Damage: 47-71').baseTypeId).toBe(baseId('Runeforged Shortsword (#2)'));
    const id = baseId('Runeforged Shortsword');
    expect(parse('符文短剑\nBase Type Id: ' + id).baseName).toBe('Runeforged Shortsword');
  });

  it('uses the selected base stats and implicit socket defaults in GGG and WeGame equipment', () => {
    const variant = baseId('Runeforged Shortsword (#2)');
    const equipment = [
      { id: 'short', inventoryId: 'Weapon', baseType: '符文短剑', baseTypeId: variant, frameType: 0 },
      { id: 'long', inventoryId: 'Weapon2', baseType: 'Montante', implicitMods: ['珠光宝气'], frameType: 0 },
    ];
    const ggg = parseCharacterJsonToBuild({ game: 'poe2', itemsJson: { character: { class: 'Warrior', level: 80, equipment } } });
    const wegame = parseWeGamePoe2Build({
      roleInfo: { role: { name: 'Synthetic', level: 80, class_name: 'Warrior' } },
      equipments: { equipments: equipment },
    });
    for (const build of [ggg, wegame]) {
      const items = Object.values(build.items);
      expect(items.find(i => i.baseTypeId === variant)?.weaponStats).toMatchObject({ physicalMin: 47, critChance: 8 });
      expect(items.find(i => i.baseTypeId === baseId('Montante (Bejewelled)'))).toMatchObject({ socketCount: 1, jewelSocketCount: 1 });
    }
  });
});

describe('PoE 2 Glory condition and stat localization', () => {
  it.each([true, false])('writes one typed Glory input when set to %s', enabled => {
    const build = createSamplePoe2Build();
    const key = 'conditionUsedGlorySkillInPast20Sec';
    build.config[key] = enabled;
    build.config.rawInputs = { [key]: !enabled };
    const xml = buildToPobXml(build);
    expect(xml.split('name="' + key + '"')).toHaveLength(2);
    expect(xmlToBuild(xml).config[key]).toBe(enabled);
  });

  it.each([
    "+9 maximum Rage if you've used a Skill that Requires Glory in the past 20 seconds",
    "+15 maximum Rage if you've used a Skill that Requires Glory in the past 20 seconds",
    'Bejewelled', 'Life and Mana Flasks can be equipped in either slot', 'Grants Skill: Parry',
    '18% increased Area of Effect for Attacks',
  ])('restores %s from both locales', en => {
    for (const locale of ['zh-CN', 'zh-TW'] as const) {
      const localized = localizeStatLine(en, locale, 'poe2');
      expect(localized).toMatch(/[\u3400-\u9fff]/);
      expect(normalizeStatLineToPoe2En(localized)).toBe(en);
    }
  });

  it('recognizes node 9323 in both shipped languages', () => {
    for (const line of ['过去 20 秒内每使用一次需要荣耀的技能时，怒火上限 +15', '過去20秒內若你使用了需求榮耀的技能，+15最大盛怒']) {
      expect(normalizeStatLineToPoe2En(line)).toBe("+15 maximum Rage if you've used a Skill that Requires Glory in the past 20 seconds");
    }
  });
});

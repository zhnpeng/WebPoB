import { describe, expect, it } from 'vitest';
import type { Item } from '@webpob/core';
import { getCleanItemModLines, getDisplayItemModEntries, stripItemModTags, isDesecratedModLine } from '@webpob/core';
import { normalizeStatLineToEn, normalizeStatLineToPoe2En, toTraditionalZh } from '@webpob/i18n';
import { formatItemToPobText, getCatalystTags, inferPoe2AugmentSockets, parseCatalystQualityProperty, parseItemText } from './itemParser.js';
import { decodePobCodeToXml, encodeBuildToPobCode, importBuildFromCode } from './pobCode.js';
import { getSampleBuild } from '@webpob/data';

describe('crafting item metadata', () => {
  it.each(['Item Level', 'ItemLevel', '物品等级', '物品等級'])('parses %s independently of the level requirement', (header) => {
    for (const game of ['poe1', 'poe2'] as const) {
      const item = parseItemText(`Rarity: Rare\nSynthetic Ring\nGold Ring\n${header}: 82\nLevelReq: 60\nImplicits: 0\n+30 to maximum Life`, 'craft', game)!;
      expect(item.itemLevel).toBe(82);
      expect(item.levelReq).toBe(60);
      expect(item.explicits).toEqual(['+30 to maximum Life']);
      expect(parseItemText(formatItemToPobText(item, game), 'roundtrip', game)?.itemLevel).toBe(82);
    }
  });

  it.each(['Item Level: 0', 'ItemLevel: invalid'])('ignores invalid item levels: %s', header => {
    expect(parseItemText(`Rarity: Rare\nSynthetic Ring\nGold Ring\n${header}\nImplicits: 0\n+30 to maximum Life`, 'craft', 'poe2')?.itemLevel).toBeUndefined();
  });

  it.each([
    ['{fractured}', '{crafted}', '{desecrated}'],
    [' (fractured)', ' (crafted)', ' (desecrated)'],
    ['（分裂）', '（工艺）', '（亵渎）'],
    ['（已锁定）', '（工艺）', '（深渊）'],
    ['（已鎖定）', '（工藝）', '（褻瀆）'],
    ['（鎖定）', '（工藝）', '（深淵）'],
    ['(分裂)', '(工艺)', '(亵渎)'],
  ])('preserves all craft statuses: %s %s %s', (fractured, crafted, desecrated) => {
    const source = `Rarity: Rare\nSynthetic Ring\nGold Ring\nImplicits: 0\n+30 to maximum Life${fractured}\n+20 to maximum Mana${crafted}\n+10 to Strength${desecrated}`;
    const item = parseItemText(source, 'craft', 'poe2', { preserveCraftTags: true })!;
    expect(item.explicits).toEqual(['{fractured}+30 to maximum Life', '{crafted}+20 to maximum Mana', '{desecrated}+10 to Strength']);
    expect(getDisplayItemModEntries(item.explicits)).toEqual([
      { text: '+30 to maximum Life', isFractured: true, isCrafted: false },
      { text: '+20 to maximum Mana', isFractured: false, isCrafted: true },
      { text: '+10 to Strength', isFractured: false, isCrafted: false, isDesecrated: true },
    ]);
    expect(isDesecratedModLine(item.explicits[2]!)).toBe(true);
    expect(isDesecratedModLine(item.explicits[0]!)).toBe(false);
    expect(parseItemText(source, 'default', 'poe2')?.explicits).toEqual(parseItemText(source, 'false', 'poe2', { preserveCraftTags: false })?.explicits);
    expect(parseItemText(source, 'default', 'poe2')?.explicits.join('\n')).not.toMatch(/\{(?:crafted|fractured|desecrated)\}/);
  });

  it('preserves craft tags through range interpolation, variant filtering, and export', () => {
    const source = 'Rarity: Rare\nSynthetic Ring\nGold Ring\nSelected Variant: 1\nImplicits: 0\n{variant:1}{range:0}{fractured}+(20-30) to maximum Life\n{variant:2}{crafted}+50 to maximum Mana\n{tags:attribute}{desecrated}+10 to Strength';
    const item = parseItemText(source, 'craft', 'poe2', { preserveCraftTags: true })!;
    expect(item.explicits).toEqual(['{fractured}+20 to maximum Life', '{desecrated}+10 to Strength']);
    expect(parseItemText(formatItemToPobText(item, 'poe2'), 'roundtrip', 'poe2', { preserveCraftTags: true })?.explicits).toEqual(item.explicits);
  });
});

describe('PoE 1 Wickerman Viscera clipboard', () => {
  const locales = [
    { header: 'Item Class: Viscera', rarity: 'Rarity: Rare', subtitles: ['Head', 'Torso', 'Upper Limb', 'Lower Limb'], attachment: 'Take this to the Wickerman in a town or hideout to attach it.' },
    { header: '物品类别: 脏器', rarity: '稀有度: 稀有', subtitles: ['头部', '躯干', '上肢', '下肢'], attachment: '将此物带到城镇或藏身处的柳条人处安装。' },
    { header: '物品種類: 臟器', rarity: '稀有度: 稀有', subtitles: ['頭部', '軀幹', '上肢', '下肢'], attachment: '將此物帶到城鎮或藏身處的柳條人處安裝。' },
  ];
  for (const locale of locales) {
    for (const [index, slot] of (['Head', 'Body', 'Arm', 'Leg'] as const).entries()) {
      it(`${locale.header}: strips ${locale.subtitles[index]} and attachment metadata`, () => {
        const text = [locale.header, locale.rarity, 'Synthetic Organ', 'Unknown Viscera Base', '--------', locale.subtitles[index]!, '--------', '+30 to maximum Life', '--------', locale.attachment].join('\n');
        const item = parseItemText(text, 'organ', 'poe1')!;
        expect(item.slotType).toBe(slot);
        expect([...item.implicits, ...item.explicits]).toEqual(['+30 to maximum Life']);
        expect(item.baseName).toBe('Unknown Viscera Base');
      });
    }
  }
  it.each([
    ['Greater Flayed Visage', 'Head'], ['Greater Gemling Torso', 'Body'], ['Solar Shield', 'Arm'],
    ["Greater Skeletal Warrior's Leg", 'Leg'], ['Unknown Organ', 'Body'],
  ])('infers %s without an organ subtitle', (base, slot) => {
    const item = parseItemText(`Item Class: Viscera\nRarity: Normal\n${base}\n--------\n+30 to maximum Life`, 'organ', 'poe1')!;
    expect(item.slotType).toBe(slot);
  });
  it('recognizes attachment-only clipboard and strips subtitles in the name header', () => {
    const item = parseItemText('Rarity: Normal\nSolar Shield\nUpper Limb\n--------\n+30 to maximum Life\n--------\nTake this to the Wickerman in a town or hideout to attach it.', 'organ', 'poe1')!;
    expect(item.slotType).toBe('Arm');
    expect(item.baseName).toBe('Solar Shield');
    expect([...item.implicits, ...item.explicits]).toEqual(['+30 to maximum Life']);
  });
});

describe('formatItemToPobText defensive resilience against non-string runtime mods', () => {
  it('never throws TypeError: raw.match is not a function when item mods contain objects/numbers/nulls (PoE 1)', () => {
    const pollutedItem = {
      id: 'corrupt_poe1_item',
      name: 'Corrupt Armor',
      baseName: 'Vaal Regalia',
      rarity: 'RARE',
      slotType: 'Body Armour',
      quality: 20,
      implicits: [
        { description: '+20 to maximum Life' },
        null,
        123,
        { unknown: true },
      ],
      explicits: [
        '+80 to maximum Life',
        { text: '+35% to Fire Resistance' },
        ['+30% to Cold Resistance', undefined, 456],
        { values: ['+25% to Lightning Resistance'] },
        {},
      ],
    } as unknown as Item;

    const text = formatItemToPobText(pollutedItem, 'poe1');
    expect(text).toContain('Rarity: RARE');
    expect(text).toContain('Vaal Regalia');
    expect(text).toContain('Implicits: 1');
    expect(text).toContain('+20 to maximum Life');
    expect(text).toContain('+80 to maximum Life');
    expect(text).toContain('+35% to Fire Resistance');
    expect(text).toContain('+30% to Cold Resistance');
    expect(text).toContain('+25% to Lightning Resistance');
  });

  it('handles non-array implicits/explicits and Time-Lost radius matching safely (PoE 2)', () => {
    const nonArrayItem = {
      id: 'corrupt_poe2_jewel',
      name: 'Brimstone Eye',
      baseName: 'Time-Lost Emerald',
      rarity: 'RARE',
      slotType: 'Jewel',
      quality: 0,
      implicits: null,
      explicits: [
        { description: 'Upgrades radius to Large' },
        'Small Passive Skills in Radius have 12% increased Effect',
        42,
        null,
        { nested: 'ignored' },
      ],
      runes: ['Iron Rune', 123, null],
    } as unknown as Item;

    const text = formatItemToPobText(nonArrayItem, 'poe2');
    expect(text).toContain('Radius: Large');
    expect(text).toContain('Rune: Iron Rune');
    expect(text).toContain('Upgrades radius to Large');
  });

  it('core itemContract & i18n normalizer safely ignore runtime non-string entries', () => {
    const pollutedItem = {
      implicits: ['+10 to Strength', { description: 'obj' }, 99, null],
      explicits: null,
    } as unknown as Item;

    expect(getCleanItemModLines(pollutedItem)).toEqual(['+10 to Strength']);
    expect(getDisplayItemModEntries(pollutedItem.implicits)).toEqual([
      { text: '+10 to Strength', isCrafted: false, isFractured: false },
    ]);
    expect(stripItemModTags(123 as unknown as string)).toBe('');
    expect(normalizeStatLineToEn({ description: 'x' } as unknown as string)).toBe('');
    expect(normalizeStatLineToPoe2En(null as unknown as string)).toBe('');
  });

  it('scales tagged Intrinsic Catalyst mods per upstream PoB1 and stays idempotent across parse->format->parse & build round-trips', () => {
    const pobRingText = [
      'Rarity: RARE',
      'Omni Band',
      'Amethyst Ring',
      'Catalyst: Intrinsic',
      'CatalystQuality: 20',
      'Implicits: 1',
      '{tags:attribute}+16 to all Attributes',
      '{tags:attribute}{crafted}+20 to Strength and Intelligence',
      '{tags:attribute}{range:1}+(16-20) to Strength',
      '{tags:attribute}15% increased Attributes',
      '{tags:attribute}{unscalable}+10 to Dexterity',
      '+20 to Intelligence',
      '+35% to Fire Resistance',
    ].join('\n');
    const first = parseItemText(pobRingText, 'poe1');
    expect(first).not.toBeNull();
    // Tagged lines scale by 1.2x (floor toward zero), matching upstream PoB1 `Item.lua:36`
    expect(first!.implicits).toEqual(['+19 to all Attributes']);
    expect(first!.explicits).toEqual([
      '+24 to Strength and Intelligence',
      '+24 to Strength',
      '18% increased Attributes',
      '+10 to Dexterity', // {unscalable} is never scaled
      '+20 to Intelligence', // untagged / already-baked line is never scaled
      '+35% to Fire Resistance', // non-attribute tag is never scaled
    ]);

    // Multi-pass item text round-trip (`parse -> format -> parse -> format -> parse`) must be 100% idempotent
    const second = parseItemText(formatItemToPobText(first!, 'poe1'), 'poe1');
    const third = parseItemText(formatItemToPobText(second!, 'poe1'), 'poe1');
    expect(second!.implicits).toEqual(first!.implicits);
    expect(second!.explicits).toEqual(first!.explicits);
    expect(third!.implicits).toEqual(first!.implicits);
    expect(third!.explicits).toEqual(first!.explicits);
    expect(third!.catalyst).toBe('Intrinsic');
    expect(third!.catalystQuality).toBe(20);

    // Full build -> PoB share code -> build -> PoB share code -> build idempotence
    const base = getSampleBuild('poe1');
    const withRing = {
      ...base,
      items: { ...base.items, 'cat-ring-1': { ...first!, id: 'cat-ring-1' } },
      equipped: { ...base.equipped, 'Ring 1': 'cat-ring-1' },
    };
    const reimported1 = importBuildFromCode(encodeBuildToPobCode(withRing)).build;
    const reimported2 = importBuildFromCode(encodeBuildToPobCode(reimported1)).build;
    const ring1 = Object.values(reimported1.items).find((it) => it.name === 'Omni Band');
    const ring2 = Object.values(reimported2.items).find((it) => it.name === 'Omni Band');
    expect(ring1?.implicits).toEqual(first!.implicits);
    expect(ring1?.explicits).toEqual(first!.explicits);
    expect(ring2?.implicits).toEqual(first!.implicits);
    expect(ring2?.explicits).toEqual(first!.explicits);

    // Already-baked in-game copy (`Quality (Attribute Modifiers): +20%`) without `{tags:}` must never rescale
    const ingameBaked = [
      'Rarity: RARE',
      'Baked Ring',
      'Amethyst Ring',
      'Quality (Attribute Modifiers): +20%',
      'Implicits: 0',
      '+24 to Strength',
    ].join('\n');
    const baked1 = parseItemText(ingameBaked, 'poe1');
    const baked2 = parseItemText(formatItemToPobText(baked1!, 'poe1'), 'poe1');
    expect(baked1!.explicits).toEqual(['+24 to Strength']);
    expect(baked2!.explicits).toEqual(['+24 to Strength']);
  });

  it('round-trips PoE 1 & PoE 2 Self-Chill config inputs (conditionChilled, conditionChilledEffect, conditionSelfChill) through PoB XML', () => {
    for (const game of ['poe1', 'poe2'] as const) {
      const sample = getSampleBuild(game);
      const build = {
        ...sample,
        config: {
          ...sample.config,
          rawInputs: {
            ...sample.config.rawInputs,
            conditionChilled: true,
            conditionChilledEffect: game === 'poe2' ? 40 : 30,
            ...(game === 'poe2' ? { conditionSelfChill: true } : {}),
          },
        },
      };
      const code = encodeBuildToPobCode(build);
      const xml = decodePobCodeToXml(code);
      expect(xml).toContain('name="conditionChilled" boolean="true"');
      expect(xml).toContain(`name="conditionChilledEffect" number="${game === 'poe2' ? 40 : 30}"`);
      const reimported = importBuildFromCode(code).build;
      expect(reimported.config.rawInputs?.conditionChilled).toBe(true);
      expect(reimported.config.rawInputs?.conditionChilledEffect).toBe(game === 'poe2' ? 40 : 30);
      if (game === 'poe2') {
        expect(reimported.config.rawInputs?.conditionSelfChill).toBe(true);
      }
    }
  });
});

describe('localized catalyst quality and rune clipboard regression', () => {
  it.each([
    ['闪电|闪电伤害', 'Lightning'], ['火焰|火焰伤害', 'Fire'],
    ['冰霜|冰冷|冰霜伤害|冰冷伤害', 'Cold'], ['混沌|混沌伤害', 'Chaos'],
    ['物理与混沌|物理和混沌|物理与混沌伤害|物理和混沌伤害', 'Physical and Chaos'],
    ['物理|物理伤害', 'Physical'], ['元素|元素伤害', 'Elemental'], ['攻击', 'Attack'],
    ['施法|法术', 'Caster'], ['速度', 'Speed'], ['生命与魔力|生命和魔力', 'Life and Mana'],
    ['生命', 'Life'], ['魔力', 'Mana'], ['防御|防禦|护甲、闪避和能量护盾', 'Defence'],
    ['属性', 'Attribute'], ['抗性', 'Resistance'], ['暴击', 'Critical'],
    ['召唤生物|召唤', 'Minion'], ['前缀', 'Prefix'], ['后缀', 'Suffix'],
  ])('decodes all CN/TW category aliases for %s', (aliases, kind) => {
    for (const alias of aliases.split('|')) {
      for (const header of [`品质（${alias}词缀）`, `品质(${alias}词缀)`]) {
        const expected = { catalyst: `${kind} Modifiers`, catalystQuality: 20 };
        expect(parseCatalystQualityProperty(header, '+20%')).toEqual(expected);
        expect(parseCatalystQualityProperty(toTraditionalZh(header), '+20%')).toEqual(expected);
        expect(parseCatalystQualityProperty(`Quality (${kind} Modifiers)`, '+20%')).toEqual(expected);
      }
    }
  });

  it('rejects ordinary quality, unknown CN categories and nonpositive catalyst values', () => {
    for (const header of ['Quality', '品质', '品質', '品质（constructor词缀）']) {
      expect(parseCatalystQualityProperty(header, '+20%')).toBeUndefined();
    }
    for (const value of ['0%', '-20%', 'unknown', undefined]) {
      expect(parseCatalystQualityProperty('Quality (Attack Modifiers)', value)).toBeUndefined();
    }
    expect(parseCatalystQualityProperty('Quality (Attack Modifiers)', '+19.7%')).toEqual({
      catalyst: 'Attack Modifiers', catalystQuality: 20,
    });
  });

  it.each(['poe1', 'poe2'] as const)('keeps CN/TW catalyst properties separate and baked mods stable in %s', game => {
    for (const [header, poe1Catalyst, poe2Catalyst, mod] of [
      ['品质（闪电词缀）: +20% (augmented)', 'Lightning Modifiers', "Esh's", '+37% to Lightning Resistance'],
      ['品質（屬性詞綴）: +20%', 'Attribute Modifiers', 'Adaptive', '+24 to Strength'],
      ['品质(物理与混沌伤害词缀)：+20%', 'Physical and Chaos Modifiers', 'Physical and Chaos Modifiers', '24% increased Physical Damage'],
    ]) {
      const catalyst = game === 'poe2' ? poe2Catalyst : poe1Catalyst;
      const first = parseItemText(['Rarity: RARE', 'Example Band', 'Gold Ring', header,
        ...(game === 'poe2' ? ['符文: 完美钢铁符文'] : []), 'Implicits: 0', mod].join('\n'), undefined, game)!;
      expect(first).toMatchObject({ quality: 0, catalyst, catalystQuality: 20, implicits: [], explicits: [mod] });
      if (game === 'poe2') expect(first.runes).toEqual(['Perfect Iron Rune']);
      const text = formatItemToPobText(first, game);
      if (game === 'poe2') expect(text).toContain('Rune: Perfect Iron Rune');
      const second = parseItemText(text, undefined, game)!;
      expect(second).toMatchObject({ quality: 0, catalyst, catalystQuality: 20, implicits: [], explicits: [mod] });
      expect(formatItemToPobText(second, game)).toBe(text);
    }
  });

  it('canonicalizes existing CN rune names on PoB2 export', () => {
    const item = parseItemText('Rarity: NORMAL\nGold Ring\n符文: 完美钢铁符文', undefined, 'poe2')!;
    item.runes = ['完美钢铁符文'];
    expect(formatItemToPobText(item, 'poe2')).toContain('Rune: Perfect Iron Rune');
  });

  it.each(['poe1', 'poe2'] as const)('accepts actual CN and TW Ctrl+C sections in %s', game => {
    const cn = ['物品类别: 戒指', '稀有度: 稀有', '示例之环', 'Gold Ring', '--------',
      '品质（闪电词缀）: +20% (augmented)', '--------', '+37% 闪电抗性'].join('\n');
    const expectedCatalyst = game === 'poe2' ? "Esh's" : 'Lightning Modifiers';
    for (const text of [cn, toTraditionalZh(cn)]) {
      const parsed = parseItemText(text, undefined, game)!;
      expect(parsed).toMatchObject({ quality: 0, catalyst: expectedCatalyst, catalystQuality: 20 });
      expect([...parsed.implicits, ...parsed.explicits]).toEqual(['+37% to Lightning Resistance']);
      const formatted = formatItemToPobText(parsed, game);
      expect(formatItemToPobText(parseItemText(formatted, undefined, game)!, game)).toBe(formatted);
    }
  });

  it.each(['poe1', 'poe2'] as const)('scales only tagged damage/plural category aliases in %s', game => {
    for (const [kind, tag, mod, scaled] of [
      ['Physical and Chaos Damage', 'physical', '20% increased Physical Damage', '24% increased Physical Damage'],
      ['Elemental Damage', 'elemental_damage', '20% increased Elemental Damage', '24% increased Elemental Damage'],
      ['Defences', 'defences', '20% increased Armour', '24% increased Armour'],
      ['Resistances', 'resistance', '+20% to Fire Resistance', '+24% to Fire Resistance'],
      ['Attributes', 'attribute', '+20 to Strength', '+24 to Strength'],
      ...['Lightning', 'Fire', 'Cold', 'Chaos', 'Physical'].map(k => [k + ' Damage', k.toLowerCase(), '20% increased ' + k + ' Damage', '24% increased ' + k + ' Damage']),
    ]) {
      const item = parseItemText(['Rarity: RARE', 'Example Band', 'Gold Ring', `Quality (${kind} Modifiers): +20%`,
        'Implicits: 0', `{tags:${tag}}${mod}`, mod].join('\n'), undefined, game)!;
      expect(item.explicits).toEqual([scaled, mod]);
      expect(parseItemText(formatItemToPobText(item, game), undefined, game)!.explicits).toEqual([scaled, mod]);
    }
  });

  it('infers PoE 1 Viscera organ slots accurately including Brain/Cranial, Wings, and Coagulated Essence without subtitle', () => {
    const cases: Array<[string, 'Head' | 'Body' | 'Arm' | 'Leg']> = [
      ['Greater Brain', 'Head'],
      ['Cranial Husk', 'Head'],
      ['Voltaic Apparatus', 'Head'],
      ['Greater Bat\'s Wings', 'Body'],
      ['Elemental Essence', 'Body'],
      ['Solar Shield', 'Arm'],
      ['Greater Coagulated Essence', 'Leg'],
      ['强效大脑', 'Head'],
    ];
    for (const [base, expectedSlot] of cases) {
      const parsed = parseItemText(
        ['Item Class: Viscera', 'Rarity: Normal', base, '--------', '+30 to maximum Life'].join('\n'),
        undefined,
        'poe1',
      )!;
      expect(parsed.slotType, base).toBe(expectedSlot);
    }
  });
});

describe('PoE 2 exact Traditional base clipboard imports', () => {
  it.each([
    ['華麗護手', 'Gloves', 'Ornate Gauntlets'],
    ['紅玉戒指', 'Rings', 'Ruby Ring'],
    ['符鍛羽毛便帽', 'Helmets', 'Runeforged Plumed Cap'],
    ['符炼精锐巨盔', 'Helmets', 'Runemastered Elite Greathelm'],
    ['詛咒之刃', 'Two Hand Swords', 'Cursed Blade'],
    ['詛咒之刃', 'Daggers', 'Hexed Blade'],
    ['短彎刀', 'One Hand Swords', 'Scimitar'],
    ['彎刀', 'One Hand Swords', 'Machete'],
  ])('preserves %s with Item Class: %s as %s', async (name, itemClass, expected) => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { registerBaseItems, registerLocaleOverlay } = await import('@webpob/data');
    const read = (name: string) => JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'apps/web/public/data', name), 'utf8'));
    registerBaseItems(read('poe2-bases.json'));
    registerLocaleOverlay('poe2', 'zh-TW', read('poe2-i18n-zh-TW.json'));
    for (const separator of ['', '\n--------']) {
      const item = parseItemText(`Item Class: ${itemClass}\nRarity: Normal\n${name}${separator}\nImplicits: 0\n+10 to maximum Life`, 'synthetic', 'poe2')!;
      expect(item.baseName).toBe(expected);
      expect(item.explicits).toContain('+10 to maximum Life');
    }
  });

  it('recognizes official Tencent CN fractured (破溃) and desecrated (渎灵) clipboard markers', () => {
    const text = [
      'Rarity: Rare',
      'Test Ring',
      'Ruby Ring',
      'Implicits: 0',
      '+30 to maximum Life（破溃）',
      '+20 to Strength（渎灵）',
    ].join('\n');
    const parsed = parseItemText(text, 'cn-markers', 'poe2', { preserveCraftTags: true })!;
    expect(parsed.explicits).toContain('{fractured}+30 to maximum Life');
    expect(parsed.explicits).toContain('{desecrated}+20 to Strength');
  });

  it('recognizes half-width CN implicit tags and 破溃物品 / 已圣化 / 已聖化 metadata lines', () => {
    const text = [
      'Rarity: Rare',
      'Sanctified Ring',
      'Ruby Ring',
      '--------',
      '+25% to Fire Resistance (基底)',
      '+10 to Strength (固定)',
      '--------',
      '+60 to maximum Life',
      '--------',
      '破溃物品',
      '已圣化',
      '已聖化',
    ].join('\n');
    const parsed = parseItemText(text, 'cn-halfwidth-meta', 'poe2')!;
    expect(parsed.implicits).toContain('+25% to Fire Resistance');
    expect(parsed.implicits).toContain('+10 to Strength');
    expect(parsed.explicits).toContain('+60 to maximum Life');
    expect(parsed.explicits.join('\n')).not.toMatch(/破溃物品|已圣化|已聖化/);
  });

  it('P1-6: inferPoe2AugmentSockets recognizes impersonating jewellery/belt, Has N (Augment) Sockets, and +N to maximum Sockets', () => {
    expect(inferPoe2AugmentSockets({
      implicits: ['This item gains bonuses from Socketed Items as though it was a Helmet'],
      explicits: [],
      baseName: 'Corona Amulet',
    })).toBe(1);
    expect(inferPoe2AugmentSockets({
      implicits: ['This item gains bonuses from Socketed Items as though it was Gloves'],
      explicits: [],
      baseName: 'Grasping Ring',
    })).toBe(1);
    expect(inferPoe2AugmentSockets({
      implicits: ['Has 1 Charm Slot', 'This item gains bonuses from Socketed Items as though it was Boots'],
      explicits: [],
      baseName: 'Stalking Belt',
    })).toBe(1);
    expect(inferPoe2AugmentSockets({
      implicits: ['Has 3 Sockets'],
      explicits: [],
      baseName: 'Kalguuran Forgehammer',
    })).toBe(3);
    expect(inferPoe2AugmentSockets({
      implicits: [],
      explicits: ['Has 4 Augment Sockets'],
      baseName: 'Decorated Helm',
    })).toBe(4);
    expect(inferPoe2AugmentSockets({
      implicits: ['Grants Skill: Parry', '+1 to maximum Sockets'],
      explicits: [],
      baseName: 'Kalguuran Shortsword',
    })).toBe(2);

    const parsedHammer = parseItemText([
      'Rarity: RARE',
      'Forge Basher',
      'Kalguuran Forgehammer',
      'Implicits: 1',
      'Has 3 Sockets',
      '+50 to Strength',
    ].join('\n'), 'hammer', 'poe2')!;
    expect(parsedHammer.socketCount).toBe(3);

    const parsedCorona = parseItemText([
      'Rarity: RARE',
      'Halo Pendant',
      'Corona Amulet',
      'Implicits: 1',
      'This item gains bonuses from Socketed Items as though it was a Helmet',
      '+20 to Spirit',
    ].join('\n'), 'corona', 'poe2')!;
    expect(parsedCorona.socketCount).toBe(1);
  });

  it('P2-6: includes energy_shield on Carapace and caster_speed on Skittering PoE 2 catalyst tag groups', () => {
    const carapace = getCatalystTags('poe2', 'Carapace', 20);
    expect(carapace).toContain('energy_shield');
    expect(carapace).toContain('energyshield');
    const skittering = getCatalystTags('poe2', 'Skittering', 20);
    expect(skittering).toContain('caster_speed');
    expect(skittering).toContain('speed');

    const esRing = parseItemText([
      'Rarity: RARE',
      'Ward Loop',
      'Gold Ring',
      'Catalyst: Carapace',
      'CatalystQuality: 20',
      'Implicits: 0',
      '{tags:energy_shield}+50 to maximum Energy Shield',
    ].join('\n'), 'es-ring', 'poe2')!;
    expect(esRing.explicits).toEqual(['+60 to maximum Energy Shield']);

    const speedRing = parseItemText([
      'Rarity: RARE',
      'Haste Loop',
      'Gold Ring',
      'Catalyst: Skittering',
      'CatalystQuality: 20',
      'Implicits: 0',
      '{tags:caster_speed}10% increased Cast Speed',
    ].join('\n'), 'speed-ring', 'poe2')!;
    expect(speedRing.explicits).toEqual(['12% increased Cast Speed']);
  });

  it('preserves PoE 1 Influence, Eldritch, Synthesised, and Corrupted headers through formatItemToPobText', () => {
    const shaperText = [
      'Rarity: RARE',
      'Brimstone Shell',
      'Vaal Regalia',
      'Quality: 20',
      'Sockets: B-B-B-B-B-B',
      'Implicits: 0',
      '+100 to maximum Energy Shield',
      'Shaper Item',
      'Elder Item',
      'Corrupted',
    ].join('\n');
    const parsedShaper = parseItemText(shaperText, 'shaper-body', 'poe1')!;
    const exportedShaper = formatItemToPobText(parsedShaper, 'poe1');
    expect(exportedShaper).toContain('Shaper Item');
    expect(exportedShaper).toContain('Elder Item');
    expect(exportedShaper).toContain('Corrupted');

    const eldritchText = [
      'Rarity: RARE',
      'Foe Greaves',
      'Sorcerer Boots',
      'Implicits: 2',
      '8% increased Action Speed',
      '10% increased Movement Speed',
      '+30% to Fire Resistance',
      'Searing Exarch Item',
      'Eater of Worlds Item',
    ].join('\n');
    const parsedEldritch = parseItemText(eldritchText, 'eldritch-boots', 'poe1')!;
    const exportedEldritch = formatItemToPobText(parsedEldritch, 'poe1');
    expect(exportedEldritch).toContain('Searing Exarch Item');
    expect(exportedEldritch).toContain('Eater of Worlds Item');

    const synthText = [
      'Rarity: UNIQUE',
      'Circle of Guilt',
      'Iron Ring',
      'Implicits: 1',
      '+15% to Cold Resistance',
      '+20 to Strength',
      'Synthesised Item',
    ].join('\n');
    const parsedSynth = parseItemText(synthText, 'synth-ring', 'poe1')!;
    const exportedSynth = formatItemToPobText(parsedSynth, 'poe1');
    expect(exportedSynth).toContain('Synthesised Item');
  });
});

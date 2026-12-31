import type { Build, GameId, Item, Locale } from '@webpob/core';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  ADVANCED_MOD_HEADER_LINE,
  CLIENT_ADVANCED_MOD_HEADER_ALIASES,
  CLIENT_EPHEMERAL_FLASK_LINES,
  CLIENT_HEADER_KEY_ALIASES,
  CLIENT_RARITY_ALIASES,
  CLIENT_STATE_AND_INFLUENCE_LINES,
  MOD_PROVENANCE_TAG_TABLE,
  clientAltVariantSlot,
  inspectModProvenanceTags,
  isClientAdvancedModHeaderLine,
  isClientEphemeralFlaskLine,
  isClientItemHeaderOrMetaLine,
  isStructuredClientItemHeader,
  matchClientKeyValueHeader,
  matchClientStateOrInfluenceLine,
  parseClientAdvancedModHeader,
  parseClientRarity,
} from './clientItemFormat.js';

const rarityCases = Object.entries(CLIENT_RARITY_ALIASES);
const headerCases = Object.entries(CLIENT_HEADER_KEY_ALIASES)
  .flatMap(([key, aliases]) => aliases.map(label => ({ key, label })));
const stateCases = Object.entries(CLIENT_STATE_AND_INFLUENCE_LINES)
  .flatMap(([state, aliases]) => aliases.map(label => ({ state, label })));

describe('client item headers', () => {
  it.each(rarityCases)('maps the rarity %s to %s', (label, rarity) => {
    expect(parseClientRarity(label.toUpperCase())).toBe(rarity);
  });

  it('reads foil rarities with full-width parentheses and leaves unknown values unresolved', () => {
    expect(parseClientRarity(' 傳奇（古物） ')).toBe('UNIQUE');
    expect(parseClientRarity('toString')).toBeUndefined();
  });

  it.each(headerCases)('reads $label as $key with either colon', ({ key, label }) => {
    for (const colon of [':', '：']) {
      const line = '  ' + label + ' ' + colon + '  83 (augmented) ';
      expect(matchClientKeyValueHeader(line)).toEqual({ key, rawKey: label, value: '83 (augmented)' });
      expect(isClientItemHeaderOrMetaLine(line)).toBe(true);
      expect(isStructuredClientItemHeader(line)).toBe(['itemClass', 'rarity', 'implicits'].includes(key));
    }
  });

  it.each(stateCases)('reads $label as the $state state', ({ state, label }) => {
    expect(matchClientStateOrInfluenceLine(' ' + label + ' ')).toBe(state);
    expect(isClientItemHeaderOrMetaLine(label)).toBe(true);
    expect(matchClientKeyValueHeader(label)).toBeUndefined();
  });

  it('handles qualified properties, item states and Desktop PoB control lines', () => {
    expect(matchClientKeyValueHeader('稀　缺　度：暗金')).toMatchObject({ key: 'rarity', value: '暗金' });
    expect(matchClientKeyValueHeader('品質（屬性詞綴）：+20%')).toEqual({
      key: 'catalystQuality', rawKey: '品質（屬性詞綴）', value: '+20%',
    });
    expect(matchClientStateOrInfluenceLine('Foil Unique (Fuchsia)')).toBe('foilUnique');
    expect(isClientItemHeaderOrMetaLine('Requires Level 80')).toBe(true);
    expect(isClientItemHeaderOrMetaLine('<ModRange id="1" range="0.8"/>')).toBe(true);
    expect(isStructuredClientItemHeader('--------')).toBe(true);
    expect(isStructuredClientItemHeader('符文保護：85')).toBe(false);
    expect(matchClientKeyValueHeader('Requires:')).toEqual({ key: 'requires', rawKey: 'Requires', value: '' });
    expect([clientAltVariantSlot('Selected Alt Variant'), clientAltVariantSlot('Selected Alt Variant Two'),
      clientAltVariantSlot('Has Alt Variant3'), clientAltVariantSlot('Selected Alt VariantFive')]).toEqual([0, 1, 2, 4]);
  });

  it.each([
    '攻击速度提高 16%', '符文结界提高 40%', '护甲提高 96%', '增加 16% 攻擊速度', '增加 40% 符文保護',
    'Critical Hit Chance is Lucky', 'Armour also applies to Chaos Damage',
    'Requires Class: Shaman', 'Bonded: +25 to maximum Life',
  ])('keeps the modifier "%s" out of the header and metadata matchers', line => {
    expect(matchClientKeyValueHeader(line)).toBeUndefined();
    expect(matchClientStateOrInfluenceLine(line)).toBeUndefined();
    expect(isClientItemHeaderOrMetaLine(line)).toBe(false);
    expect(isStructuredClientItemHeader(line)).toBe(false);
  });
});

const flaskCases = {
  recovery: {
    en: 'Recovers 300 Mana over 4 Seconds',
    'zh-CN': '在 4 秒内回复 900 生命',
    'zh-TW': '在 4 秒內回復 300 魔力',
  },
  chargeCost: {
    en: 'Consumes 10 of 75 Charges on use (augmented)',
    'zh-CN': '每次使用消耗 10 / 75 充能',
    'zh-TW': '使用時消耗 10 / 75 充能',
  },
  currentCharges: {
    en: 'Currently has 75 Charges',
    'zh-CN': '当前拥有 75 充能',
    'zh-TW': '目前擁有 75 充能',
  },
  duration: {
    en: 'Lasts 3.5 (3-4) Seconds',
    'zh-CN': '持续 3.5 秒（已增强）',
    'zh-TW': '持續 3.5 秒',
  },
} satisfies Record<keyof typeof CLIENT_EPHEMERAL_FLASK_LINES, Record<Locale, string>>;

describe('flask and charm state', () => {
  it.each(Object.entries(flaskCases).flatMap(([kind, samples]) =>
    Object.entries(samples).map(([locale, line]) => ({ kind, locale, line })),
  ))('ignores $kind client state in $locale', ({ kind, locale, line }) => {
    const matchers = CLIENT_EPHEMERAL_FLASK_LINES[kind as keyof typeof flaskCases];
    expect(matchers[locale as Locale].test(line)).toBe(true);
    expect(isClientEphemeralFlaskLine(line)).toBe(true);
    expect(isClientItemHeaderOrMetaLine(line)).toBe(true);
  });

  it.each(['Flasks gain 2 Charges every 3 seconds', '25% increased Life Recovery from Flasks', '药剂持续时间延长 20%'])(
    'keeps the flask affix "%s"', line => expect(isClientEphemeralFlaskLine(line)).toBe(false),
  );
});

const provenanceFlags = {
  enchant: 'isEnchant', desecrated: 'isDesecrated', crafted: 'isCrafted', fractured: 'isFractured',
  mutated: 'isMutated', bloodforged: 'isBloodforged', veiled: 'isVeiled', implicit: 'isImplicit', rune: 'isRune',
} as const satisfies Record<keyof typeof MOD_PROVENANCE_TAG_TABLE, keyof ReturnType<typeof inspectModProvenanceTags>>;
const provenanceCases = Object.entries(MOD_PROVENANCE_TAG_TABLE).flatMap(([kind, row]) => {
  const aliases = 'poe2ClipboardAliases' in row ? [...row.aliases, ...row.poe2ClipboardAliases] : row.aliases;
  return [kind, ...aliases].map(alias => ({ kind: kind as keyof typeof provenanceFlags, token: row.token, alias }));
});

describe('modifier provenance', () => {
  const modifier = '+18 to Strength';

  it.each(provenanceCases)('canonicalizes $alias as $kind in brace and clipboard forms', ({ kind, token, alias }) => {
    for (const line of ['{' + alias.toUpperCase() + '}' + modifier, modifier + ' (' + alias + ')', modifier + '（ ' + alias + ' ）']) {
      const tags = inspectModProvenanceTags(line, 'poe2');
      expect(tags[provenanceFlags[kind]]).toBe(true);
      expect(tags.hasNonRuneSourceTag).toBe(kind !== 'rune');
      expect(tags.canonicalSourceTagString).toBe(token);
      expect(tags.strippedLine).toBe(modifier);
    }
  });

  it('canonicalizes multiple tags in order and preserves case-sensitive IDs and numeric roll annotations', () => {
    const line = '{Crafted}{FORGEMARK:MarkID}{forgemarkside:s}{Eater}{ELDRITCH_TIER:4}' +
      '{eldritch_mod:ModID}{range:0.8}{corruptedRange:1.5}+(10-20) to Strength (工艺)（破潰）';
    expect(inspectModProvenanceTags(line)).toMatchObject({
      isCrafted: true, isFractured: true, forgemarkId: 'MarkID', forgemarkSide: 'S',
      eldritch: 'eater', eldritchTier: 4, eldritchModId: 'ModID',
      canonicalSourceTagString: '{crafted}{forgemark:MarkID}{forgemarkside:S}{eater}{eldritch_tier:4}{eldritch_mod:ModID}{fractured}',
      strippedLine: '{range:0.8}{corruptedRange:1.5}+(10-20) to Strength',
    });
    expect(inspectModProvenanceTags('{eater}{exarch}' + modifier).eldritch).toBe('exarch');
  });

  it.each(['触发法术(工艺)辅助', '觸發法術(工藝)輔助', '触发法术（工艺）辅助', '觸發法術（工藝）輔助'])(
    'preserves the Trigger Craft support name "%s"', line => {
      expect(inspectModProvenanceTags(line)).toMatchObject({
        isCrafted: false, hasNonRuneSourceTag: false, canonicalSourceTagString: '', strippedLine: line,
      });
    },
  );

  it('treats 增幅 as an augmented suffix in PoE 1 and an augment source in PoE 2', () => {
    const line = '全域暴击率提高 35%（增幅）';
    expect(inspectModProvenanceTags(line, 'poe1')).toMatchObject({ isRune: false, strippedLine: '全域暴击率提高 35%' });
    expect(inspectModProvenanceTags(line, 'poe2')).toMatchObject({ isRune: true, strippedLine: '全域暴击率提高 35%' });
  });
});

describe('advanced copy modifier headers', () => {
  it.each(Object.entries(CLIENT_ADVANCED_MOD_HEADER_ALIASES).flatMap(([kind, aliases]) =>
    aliases.map(alias => ({ kind, alias })),
  ))('detects $alias and derives the $kind flag', ({ kind, alias }) => {
    const line = '{ ' + alias + ' "Test Name" (Tier: 1) — Damage, Physical，Attack、Critical Hit }';
    expect(ADVANCED_MOD_HEADER_LINE.test(line)).toBe(true);
    expect(isClientAdvancedModHeaderLine(line)).toBe(true);
    expect(parseClientAdvancedModHeader(line)).toEqual({
      ...(kind === 'unclassified' ? {} : { [kind]: true }),
      modTags: ['damage', 'physical', 'attack', 'critical_hit'],
    });
  });

  it('reads combined flags, localized tier headers and enhancement sections', () => {
    expect(parseClientAdvancedModHeader('{ Fractured Prefix Modifier "Crafted" (Tier: 1) }')).toEqual({
      fractured: true, prefix: true,
    });
    expect(parseClientAdvancedModHeader('{ 瓦爾暗金 詞條 — 傷害、物理 }')).toEqual({
      mutated: true, modTags: ['傷害', '物理'],
    });
    expect(parseClientAdvancedModHeader('{ Item Enhancement — 20% increased }')).toEqual({ enchant: true });
    expect(isClientAdvancedModHeaderLine('{crafted}+18 to Strength')).toBe(false);
    expect(parseClientAdvancedModHeader('{range:0.6}')).toBeUndefined();
  });
});

describe('clipboard, PoB XML and Trade provenance', () => {
  // Load downstream consumers at test runtime to keep the i18n package build independent of them.
  let codec: {
    parseItemText(text: string, id: string, game: GameId): Item | null;
    buildToPobXml(build: Build): string;
    xmlToBuild(xml: string): Build;
    recoverItemModSourceTagQueues(item: Item, game: GameId): Map<string, string[]>;
  };
  let data: { createSamplePoe1Build(): Build; createSamplePoe2Build(): Build };
  let trade: { extractItemTradeAffixes(item: Item, game: GameId): { canonicalEn: string; origin: string }[] };

  beforeAll(async () => {
    [codec, data, trade] = await Promise.all([
      vi.importActual<typeof codec>('@webpob/codec'),
      vi.importActual<typeof data>('@webpob/data'),
      vi.importActual<typeof trade>('../../../apps/web/src/utils/itemTradeAffixQuery.ts'),
    ]);
  });

  it.each([
    { locale: 'en', rarity: 'Rarity: Rare', header: '{ Prefix Modifier }', stat: '+20 to Strength', tags: ['(desecrated)', '(crafted)', '(rune)'] },
    { locale: 'zh-CN', rarity: '稀缺度：稀有', header: '{ 前缀词缀 }', stat: '+20 点力量', tags: ['（渎灵）', '（工艺）', '（增幅）'] },
    { locale: 'zh-TW', rarity: '稀有度：稀有', header: '{ 前綴詞綴 }', stat: '+20 力量', tags: ['（瀆靈）', '（工藝）', '（鑲嵌物）'] },
  ])('preserves $locale provenance through each consumer for duplicate rolls', ({ rarity, header, stat, tags }) => {
    const game = 'poe2';
    const rawText = [rarity, 'Test Ring', 'Gold Ring', '--------', header, ...tags.map(tag => stat + ' ' + tag)].join('\n');
    const item = codec.parseItemText(rawText, 'test-item', game)!;
    expect(item.modLines).toEqual([
      expect.objectContaining({ line: '+20 to Strength', bucket: 'rune' }),
      expect.objectContaining({ line: '+20 to Strength', bucket: 'explicit', desecrated: true }),
      expect.objectContaining({ line: '+20 to Strength', bucket: 'explicit', crafted: true }),
    ]);
    expect(codec.recoverItemModSourceTagQueues(item, game).get('+20 to strength')).toEqual(['{desecrated}', '{crafted}']);
    // Flat item arrays can reach Trade directly, with the annotations still attached.
    const direct = { ...item, rawText: undefined, modLines: undefined, implicits: [], explicits: tags.map(tag => stat + ' ' + tag) };
    expect(trade.extractItemTradeAffixes(direct, game).map(affix => affix.origin)).toEqual(['desecrated', 'crafted']);
    const build = data.createSamplePoe2Build();
    build.items = { [item.id]: item };
    const xml = codec.buildToPobXml(build);
    expect(xml).toContain('{desecrated}+20 to Strength');
    expect(xml).toContain('{crafted}+20 to Strength');
    expect(xml).toContain('{enchant}{rune}+20 to Strength');
    const restored = Object.values(codec.xmlToBuild(xml).items)[0]!;
    expect(trade.extractItemTradeAffixes(restored, game).map(affix => affix.origin)).toEqual(['desecrated', 'crafted']);
  });

  it('preserves a Taiwan PoE 1 fractured affix in Trade and PoB XML', () => {
    const game = 'poe1';
    const item = codec.parseItemText(
      '稀有度：稀有\nTest Ring\nGold Ring\n--------\n{ 前綴詞綴 }\n+20 最大生命（破潰）', 'test-item', game,
    )!;
    expect(item.modLines).toEqual([expect.objectContaining({ line: '+20 to maximum Life', fractured: true })]);
    const build = data.createSamplePoe1Build();
    build.items = { [item.id]: { ...item, modLines: undefined } };
    const xml = codec.buildToPobXml(build);
    expect(xml).toContain('{fractured}+20 to maximum Life');
    expect(trade.extractItemTradeAffixes(item, game)).toMatchObject([
      { canonicalEn: '+20 to maximum Life', origin: 'fractured' },
    ]);
  });

  it('carries the source from an advanced header through PoB XML and Trade', () => {
    const game = 'poe2';
    const item = codec.parseItemText(
      '稀有度：稀有\nTest Ring\nGold Ring\n--------\n{ 瀆靈詞綴 }\n+20 力量', 'test-item', game,
    )!;
    expect(item.modLines).toEqual([expect.objectContaining({ line: '+20 to Strength', desecrated: true })]);
    const build = data.createSamplePoe2Build();
    build.items = { [item.id]: item };
    expect(codec.buildToPobXml(build)).toContain('{desecrated}+20 to Strength');
    expect(trade.extractItemTradeAffixes(item, game)).toMatchObject([
      { canonicalEn: '+20 to Strength', origin: 'desecrated' },
    ]);
  });
});

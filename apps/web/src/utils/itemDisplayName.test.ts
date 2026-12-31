import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseTimelessJewel } from '@webpob/calc';
import type { Item } from '@webpob/core';
import { filterPoe2LimitedJewels } from '../../../../packages/calc/src/poe2/jewelAndTreePoe2';
import { poe2LimitedJewelKey } from './itemBuildTransition';
import {
  getTimelessJewelData,
  getUniquesForGame,
  registerBaseItems,
  registerGemsData,
  type CompactGemsPayload,
  registerLocaleOverlay,
  registerUniques,
  type CompactBaseItemsPayload,
  type CompactUniquesPayload,
  type LocaleOverlayPack,
} from '@webpob/data';
import {
  buildItemTradeSearchUrl,
  buildTradeSearchUrlWithPayload,
  getOfficialTradeBaseUrl,
  localizedVariantCaption,
  resolveLocalizedBaseName,
  isMeaningfulTraditionalName,
  resolveLocalizedItemDisplay,
} from './itemDisplayName';

const dataDir = path.resolve(__dirname, '../../public/data');
const readJson = <T,>(file: string): T =>
  JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8')) as T;

const makeItem = (overrides: Partial<Item> & Pick<Item, 'name' | 'baseName' | 'rarity'>): Item => ({
  id: 'test-item',
  slotType: 'Any',
  quality: 0,
  implicits: [],
  explicits: [],
  ...overrides,
});

function parseTradeQuery(url: string) {
  const parsed = new URL(url);
  const raw = parsed.searchParams.get('q');
  if (!raw) throw new Error(`Missing ?q= param in ${url}`);
  return {
    originAndPath: `${parsed.origin}${parsed.pathname}`,
    payload: JSON.parse(raw) as {
      query: {
        status: { option: string };
        name?: string;
        type?: string;
        stats?: unknown[];
        filters?: { type_filters?: { filters?: { category?: { option?: string } } } };
      };
      sort: { price: string };
    },
  };
}

function exactSeedGroup(id: string, seed: number) {
  return {
    type: 'count',
    value: { min: 1 },
    filters: [{ id, value: { min: seed, max: seed }, disabled: false }],
  };
}

describe('Timeless Jewel item Trade searches', () => {
  it('builds both games’ URLs synchronously before any Timeless Jewel datasets are loaded', () => {
    expect(getTimelessJewelData('poe1')).toBeNull();
    expect(getTimelessJewelData('poe2')).toBeNull();

    const pride = parseTradeQuery(buildItemTradeSearchUrl({
      name: 'Lethal Pride', baseName: 'Timeless Jewel', rarity: 'UNIQUE',
      implicits: ['Commanded leadership over 12000 warriors under Kaom'],
    }, 'poe1', { realm: 'tencent' }));
    expect(pride.payload.query).toEqual({
      status: { option: 'securable' }, name: '致命的骄傲', type: '永恒珠宝',
      stats: [exactSeedGroup('explicit.pseudo_timeless_jewel_kaom', 12000)],
    });

    const tragedy = parseTradeQuery(buildItemTradeSearchUrl({
      name: 'Heroic Tragedy', baseName: 'Timeless Jewel', rarity: 'UNIQUE', variant: 1,
      rawText: [
        '{variant:1}Remembrancing 1234 songworthy deeds by the line of Medved',
        '{variant:2}Remembrancing 2345 songworthy deeds by the line of Vorana',
      ].join('\n'),
    }, 'poe2'));
    expect(tragedy.payload.query).toEqual({
      status: { option: 'any' }, name: 'Heroic Tragedy', type: 'Timeless Jewel',
      stats: [exactSeedGroup('explicit.stat_3418580811|22', 1234)],
    });
  });

  it.each<[string, string, string, number, number, string, string?]>([
    ['Heroic Tragedy', 'Heroic Tragedy', '英雄的悲歌', 100, 21, 'Remembrancing 100 songworthy deeds by the line of Vorana'],
    ['英雄的悲歌', 'Heroic Tragedy', '英雄的悲歌', 4321, 22, '纪念 4321 件梅德韦德世系值得传唱的事迹'],
    ['英雄悲劇', 'Heroic Tragedy', '英雄的悲歌', 8000, 23, '紀念 8000 件歐羅什世系值得傳唱的事蹟'],
    ['Undying Hate', 'Undying Hate', '不朽之恨', 79, 24, 'Honouring 79 souls desecrated in the name of Amanamu',
      '{desecrated}One Conquered Notable Passive Skill becomes Certain Hand'],
    ['不朽之恨', 'Undying Hate', '不朽之恨', 1987, 25, '赞颂以库勒马克之名亵渎的 1987 个灵魂',
      '{desecrated}一个被征服的核心天赋技能变为稳握之手'],
    ['Undying Hate', 'Undying Hate', '不朽之恨', 712, 26, 'Glorifying the defilement of 712 souls in tribute to Kurgal'],
    ['不朽恨意', 'Undying Hate', '不朽之恨', 30977, 27, '贊頌以特克羅之名褻瀆的 30977 個靈魂',
      '{desecrated}一個被征服的核心天賦技能變為 無疑之手'],
    ['Undying Hate', 'Undying Hate', '不朽之恨', 425, 28, 'Honouring 425 souls desecrated in the name of Ulaman'],
  ])('searches PoE 2 %s in both realms and leagues', (name, enName, zhName, seed, statOption, line, override) => {
    const explicits = override ? [line, override] : [line];
    const baseName = name === enName ? 'Timeless Jewel' : name === zhName ? '永恒珠宝' : '永恆珠寶';
    const item = makeItem({ name, baseName, rarity: 'UNIQUE', explicits });
    for (const [realm, root, standardSuffix, expectedName, type] of [
      ['intl', 'https://www.pathofexile.com/trade2/search/poe2', '/Standard', enName, 'Timeless Jewel'],
      ['tencent', 'https://poe.game.qq.com/trade2/search/poe2', '/%E6%B0%B8%E4%B9%85', zhName, '永恒珠宝'],
    ] as const) {
      for (const league of ['current', 'standard'] as const) {
        const status = league === 'current' ? 'any' : 'online';
        const { originAndPath, payload } = parseTradeQuery(buildItemTradeSearchUrl(item, 'poe2', { realm, league, status }));
        expect(originAndPath).toBe(root + (league === 'standard' ? standardSuffix : ''));
        expect(payload).toEqual({
          query: {
            status: { option: realm === 'tencent' ? 'securable' : status }, name: expectedName, type,
            stats: [exactSeedGroup(`explicit.stat_3418580811|${statOption}`, seed)],
          },
          sort: { price: 'asc' },
        });
      }
    }
  });

  it.each<[string, string, number, string, string, string?, string?]>([
    ['Glorious Vanity', '光彩夺目', 4567, 'ahuana', 'Bathed in the blood of 4567 sacrificed in the name of Mazcotl'],
    ['Lethal Pride', '致命的骄傲', 18000, 'kiloava', 'Commanded leadership over 18000 warriors under Kiloava'],
    ['Brutal Restraint', '残酷的约束', 500, 'balbala', 'Denoted service of 500 dekhara in the akhara of Balbala'],
    ['Militant Faith', '好战的信仰', 2000, 'venarius', 'Carved to glorify 2000 new faithful converted by High Templar Venarius'],
    ['Elegant Hubris', '优雅的狂妄', 160000, 'chitus', 'Commissioned 160000 coins to commemorate Chitus'],
    ['Heroic Tragedy', '英勇悲剧', 1337, 'uhtred', 'Remembrancing 1337 songworthy deeds by the line of Olroth'],
    ['Heroic Tragedy', '英勇悲剧', 1338, 'uhtred', 'Remembrancing 1338 songworthy deeds by the line of Uhtred'],
    ['Festering Vengeance', '溃烂复仇', 2468, 'tecrod', 'Subjugating 2468 souls in the thrall of Tecrod', 'Murderous Eye Jewel', '凶残之凝珠宝'],
    ['Extinguishing Grasp', '熄灭之握', 100, 'ulaman', 'Subjugating 100 souls in the thrall of Ulaman', 'Searching Eye Jewel', '锐利之凝珠宝'],
    ['Baleful Dominion', '噩兆统御', 8000, 'kurgal', 'Subjugating 8000 souls in the thrall of Kurgal', 'Hypnotic Eye Jewel', '安睡之凝珠宝'],
    ['Destructive Aspiration', '毁灭渴望', 3456, 'amanamu', 'Subjugating 3456 souls in the thrall of Amanamu', 'Ghastly Eye Jewel', '苍白之凝珠宝'],
    ['Reclaimed Malevolence', '再造恶意', 7654, 'zorath', 'Binding 7654 souls to phylacteries to sustain Zorath', 'Assembled Eye Jewel', '聚合之凝珠宝'],
  ])('searches PoE 1 %s by seed and the official conqueror ID', (
    name, zhName, seed, conqueror, line, baseName = 'Timeless Jewel', zhBase = '永恒珠宝',
  ) => {
    const item = makeItem({ name, baseName, rarity: 'UNIQUE', explicits: [line] });
    const stats = [exactSeedGroup(`explicit.pseudo_timeless_jewel_${conqueror}`, seed)];
    expect(parseTradeQuery(buildItemTradeSearchUrl(item, 'poe1', { league: 'standard', status: 'online' })))
      .toEqual({
        originAndPath: 'https://www.pathofexile.com/trade/search/Standard',
        payload: { query: { status: { option: 'online' }, name, type: baseName, stats }, sort: { price: 'asc' } },
      });
    expect(parseTradeQuery(buildItemTradeSearchUrl(item, 'poe1', { realm: 'tencent', status: 'any' })))
      .toEqual({
        originAndPath: 'https://poe.game.qq.com/trade/search',
        payload: { query: { status: { option: 'securable' }, name: zhName, type: zhBase, stats }, sort: { price: 'asc' } },
      });
  });

  it.each<[string, string, string, number, string?]>([
    ['doryani', 'Glorious Vanity', '以多里亚尼的名义用 4000 名祭品之血浸染', 4000],
    ['xibaqua', 'Glorious Vanity', '以夏巴夸亚的名义用 4000 名祭品之血浸染', 4000],
    ['ahuana', 'Glorious Vanity', '以马兹科特的名义用 4000 名祭品之血浸染', 4000],
    ['zerphi', 'Glorious Vanity', '以泽佛依的名义用 4000 名祭品之血浸染', 4000],
    ['akoya', 'Lethal Pride', '获得阿寇亚麾下 14000 名武士的领导权', 14000],
    ['kaom', 'Lethal Pride', '获得冈姆麾下 14000 名武士的领导权', 14000],
    ['rakiata', 'Lethal Pride', '获得拉凯尔塔麾下 14000 名武士的领导权', 14000],
    ['kiloava', 'Lethal Pride', '获得克洛瓦麾下 14000 名武士的领导权', 14000],
    ['balbala', 'Brutal Restraint', '在芭芭拉的阿卡拉中指派 4000 名德卡拉的服务', 4000],
    ['asenath', 'Brutal Restraint', '在安赛娜丝的阿卡拉中指派 4000 名德卡拉的服务', 4000],
    ['nasima', 'Brutal Restraint', '在娜斯玛的阿卡拉中指派 4000 名德卡拉的服务', 4000],
    ['deshret', 'Brutal Restraint', '在迪虚瑞特的阿卡拉中指派 4000 名德卡拉的服务', 4000],
    ['avarius', 'Militant Faith', '荣耀雕像 4000 来自神主阿瓦留斯', 4000],
    ['maxarius', 'Militant Faith', '荣耀雕像 4000 来自神主玛萨留斯', 4000],
    ['dominus', 'Militant Faith', '荣耀雕像 4000 来自神主多米纳斯', 4000],
    ['venarius', 'Militant Faith', '荣耀雕像 4000 来自神主维纳瑞斯', 4000],
    ['caspiro', 'Elegant Hubris', '授予 4000 纪念卡斯皮罗的金币', 4000],
    ['cadiro', 'Elegant Hubris', '授予 4000 纪念卡迪罗的金币', 4000],
    ['victario', 'Elegant Hubris', '授予 4000 纪念维多里奥的金币', 4000],
    ['chitus', 'Elegant Hubris', '授予 4000 纪念切特斯的金币', 4000],
    ['vorana', 'Heroic Tragedy', '纪念 4000 件沃拉娜世系值得传唱的事迹', 4000],
    ['medved', 'Heroic Tragedy', '纪念 4000 件梅德韦德世系值得传唱的事迹', 4000],
    ['uhtred', 'Heroic Tragedy', '纪念 4000 件欧罗什世系值得传唱的事迹', 4000],
    ['tecrod', 'Festering Vengeance', '征服 4000 个受特克罗德奴役的灵魂', 4000, 'Murderous Eye Jewel'],
    ['ulaman', 'Extinguishing Grasp', '征服 4000 个受乌拉曼奴役的灵魂', 4000, 'Searching Eye Jewel'],
    ['kurgal', 'Baleful Dominion', '征服 4000 个受古加尔奴役的灵魂', 4000, 'Hypnotic Eye Jewel'],
    ['amanamu', 'Destructive Aspiration', '征服 4000 个受阿曼娜姆奴役的灵魂', 4000, 'Ghastly Eye Jewel'],
    ['zorath', 'Reclaimed Malevolence', '将 4000 个灵魂绑定于护符匣以供养佐拉斯', 4000, 'Assembled Eye Jewel'],
  ])('uses the PoE 1 Tencent seed filter for %s', (conqueror, name, line, seed, baseName = 'Timeless Jewel') => {
    const item = makeItem({ name, baseName, rarity: 'UNIQUE', explicits: [line] });
    const { payload } = parseTradeQuery(buildItemTradeSearchUrl(item, 'poe1', { realm: 'tencent' }));
    expect(payload.query.stats).toEqual([exactSeedGroup(`explicit.pseudo_timeless_jewel_${conqueror}`, seed)]);
  });

  it.each([
    ['poe1', 'Glorious Vanity', 'Bathed in the blood of 4,000 sacrificed in the name of Mazcotl',
      4000, 'Mazcotl', 'explicit.pseudo_timeless_jewel_ahuana'],
    ['poe1', 'Lethal Pride', 'Commanded leadership over 14,500 warriors under Akoya',
      14500, 'Akoya', 'explicit.pseudo_timeless_jewel_akoya'],
    ['poe1', 'Elegant Hubris', 'Commissioned 160,000 coins to commemorate Chitus',
      160000, 'Chitus', 'explicit.pseudo_timeless_jewel_chitus'],
    ['poe1', 'Elegant Hubris', '授予 160，000 纪念切特斯的金币',
      160000, 'Chitus', 'explicit.pseudo_timeless_jewel_chitus'],
    ['poe2', 'Undying Hate', 'Honouring 15,242 souls desecrated in the name of Amanamu',
      15242, 'Amanamu', 'explicit.stat_3418580811|24'],
    ['poe2', 'Undying Hate', '赞颂以阿曼娜姆之名亵渎的 15,242 个灵魂',
      15242, 'Amanamu', 'explicit.stat_3418580811|24'],
  ] as const)('parses and searches %s %s with seed line %s', (game, name, line, seed, conqueror, statId) => {
    const item = makeItem({ name, baseName: 'Timeless Jewel', rarity: 'UNIQUE', explicits: [line] });
    const parsed = parseTimelessJewel(item, game);
    expect(parsed).toMatchObject({ jewelType: name, seed, conqueror });
    if (conqueror === 'Mazcotl') expect(parsed?.keystoneName).toBe('Immortal Ambition');
    for (const realm of ['intl', 'tencent'] as const) {
      const { payload } = parseTradeQuery(buildItemTradeSearchUrl(item, game, { realm }));
      expect(payload.query.stats).toEqual([exactSeedGroup(statId, seed)]);
    }
  });

  it.each([
    ['2566390555', '图腾伤害按照每 10 点奉献提高 4%'],
    ['2697019412', '每 10 点奉献使烙印伤害提高 4%'],
    ['970844066', '每 10 点奉献使持续吟唱技能的伤害提高 4%'],
    ['1724614884', '每 10 点奉献可使范围伤害提高 4%'],
    ['3103189267', '每 10 点奉献使元素伤害提高 4%'],
    ['1910205563', '每 10 点奉献 +2% 点所有元素抗性'],
    ['1910205563', '2% to all elemental resistances per 10 devotion'],
    ['1810368194', '每 10 点奉献使对敌人施加的非伤害异常状态效果提高 3%'],
    ['730530528', '每 10 点奉献使自身受到的元素异常时间缩短 4%'],
    ['4235333770', '每 10 点奉献使自身受到诅咒的持续时间延长 4%'],
    ['4235333770', '每 10 点奉献使自身受到诅咒的持续时间延长 -4%'],
    ['4235333770', '每 10 点奉献使自身受到诅咒的持续时间缩短 4%'],
    ['3808469650', '每 10 点奉献使召唤生物攻击和施法速度加快 1%'],
    ['2830135449', '每 10 点奉献使召唤生物的命中值 +60'],
    ['2830135449', 'minions have 60 to accuracy rating per 10 devotion'],
    ['2042813020', '每 10 奉献使你每秒再生 0.6 魔力'],
    ['3293275880', '每 10 点奉献都使技能魔力消耗降低 1%'],
    ['1355915086', '每 10 点奉献使魔力消耗效能提高 3%'],
    ['2585926696', '每 10 点奉献使非诅咒类光环效果提高 1%'],
    ['2803981661', '每 10 点奉献使盾牌获取的防御提高 3%'],
  ])('uses Devotion stat %s for %s', (id, line) => {
    const item = makeItem({
      name: '好战的信仰', baseName: '永恒珠宝', rarity: 'UNIQUE',
      explicits: ['荣耀雕像 4000 来自神主多米纳斯', line],
    });
    const { payload } = parseTradeQuery(buildItemTradeSearchUrl(item, 'poe1', { realm: 'tencent' }));
    expect(payload.query.stats).toEqual([
      exactSeedGroup('explicit.pseudo_timeless_jewel_dominus', 4000),
      { type: 'and', filters: [{ id: `explicit.stat_${id}`, disabled: false }] },
    ]);
  });

  it.each([
    ['en', 'Militant Faith', 'Timeless Jewel', 'Carved to glorify 6420 new faithful converted by High Templar Dominus',
      '4% increased CHANNELLING Damage per 10 Devotion', '1% increased effect of Non-Curse Auras on you per 10 Devotion'],
    ['zh-CN', '好战的信仰', '永恒珠宝', '赞颂 6420 名被大圣堂武僧多米纳斯转化的新信徒',
      '每 10 点奉献使持续吟唱技能的伤害提高 4%', '每 10 点奉献使非诅咒类光环效果提高 1%'],
  ] as const)('adds both Militant Faith Devotion filters for %s imports and deduplicates aliases', (
    _locale, name, baseName, seedLine, channelling, aura,
  ) => {
    const item = makeItem({ name, baseName, rarity: 'UNIQUE', explicits: [
      seedLine,
      channelling,
      '4% increased damage with Channelling Skills per 10 Devotion',
      aura,
      '99% increased Damage per 10 Devotion',
    ] });
    for (const realm of ['intl', 'tencent'] as const) {
      const { payload } = parseTradeQuery(buildItemTradeSearchUrl(item, 'poe1', { realm }));
      expect(payload.query.stats).toEqual([
        exactSeedGroup('explicit.pseudo_timeless_jewel_dominus', 6420),
        { type: 'and', filters: [
          { id: 'explicit.stat_970844066', disabled: false },
          { id: 'explicit.stat_2585926696', disabled: false },
        ] },
      ]);
    }
  });

  it.each([
    ['poe1', 'Lethal Pride', 'Commanded leadership over 9999 warriors under Kaom'],
    ['poe1', 'Lethal Pride', 'Commanded leadership over 18001 warriors under Kaom'],
    ['poe2', 'Heroic Tragedy', 'Remembrancing 99 songworthy deeds by the line of Vorana'],
    ['poe2', 'Heroic Tragedy', 'Remembrancing 8001 songworthy deeds by the line of Vorana'],
    ['poe2', 'Heroic Tragedy', 'Remembrancing 100 songworthy deeds by the line of Uhtred'],
    ['poe2', 'Undying Hate', 'Honouring 78 souls desecrated in the name of Amanamu'],
    ['poe2', 'Undying Hate', 'Honouring 30978 souls desecrated in the name of Amanamu'],
  ] as const)('uses the generic %s %s query for an unsupported seed or conqueror', (game, name, line) => {
    const item = makeItem({ name, baseName: 'Timeless Jewel', rarity: 'UNIQUE', explicits: [line] });
    expect(parseTradeQuery(buildItemTradeSearchUrl(item, game)).payload.query).toEqual({
      status: { option: 'any' }, name, type: 'Timeless Jewel',
    });
  });

  it('uses the generic query for an unseeded catalog entry', () => {
    const item = makeItem({ name: 'Lethal Pride', baseName: 'Timeless Jewel', rarity: 'UNIQUE', rawText: '  ' });
    expect(parseTradeQuery(buildItemTradeSearchUrl(item, 'poe1')).payload.query).toEqual({
      status: { option: 'any' }, name: 'Lethal Pride', type: 'Timeless Jewel',
    });
  });

  it.each(['RARE', 'MAGIC', 'NORMAL'] as const)('uses the generic query for a %s jewel with old seed text', rarity => {
    const item = makeItem({ name: 'Bricked Pride', baseName: 'Timeless Jewel', rarity, corrupted: true,
      rawText: 'Commanded leadership over 12345 warriors under Kaom' });
    expect(parseTradeQuery(buildItemTradeSearchUrl(item, 'poe1')).payload.query).toEqual({
      status: { option: 'any' }, type: 'Timeless Jewel',
    });
  });
});

describe('Unified trilingual item & base localization and official Trade URL builder', () => {
  beforeAll(() => {
    for (const game of ['poe1', 'poe2'] as const) {
      registerBaseItems(readJson<CompactBaseItemsPayload>(`${game}-bases.json`));
      registerGemsData(game, readJson<CompactGemsPayload>(`${game}-gems.json`));
      registerUniques(readJson<CompactUniquesPayload>(`${game}-uniques.json`));
      registerLocaleOverlay(game, 'zh-TW', readJson<LocaleOverlayPack>(`${game}-i18n-zh-TW.json`));
    }
  });


  it.each(['zh-CN', 'zh-TW'] as const)('translates every PoE 1 variant and version caption in %s', locale => {
    const entries = getUniquesForGame('poe1');
    const variants = entries.flatMap(entry => entry.variants ?? []);
    const historical = entries.flatMap(entry => entry.legacyVersions ?? []);
    expect(variants).toHaveLength(2661);
    expect(historical).toHaveLength(14);
    const untranslated = [...variants, ...historical].flatMap(variant => {
      const caption = localizedVariantCaption(variant, locale);
      return !/[\u3400-\u9fff]/.test(caption) || /[a-z]/i.test(caption) ? [`${variant.en} → ${caption}`] : [];
    });
    expect(untranslated).toEqual([]);
    const anger = variants.find(v => v.en === 'Strength: Anger')!;
    expect(localizedVariantCaption(anger, locale)).toBe(locale === 'zh-TW' ? '力量：憤怒' : '力量：愤怒');
    expect(localizedVariantCaption({ en: 'Strength: Pride', zh: '力量：Pride', zhTw: 'Strength: Pride' }, locale))
      .toBe(locale === 'zh-TW' ? '力量：驕傲' : '力量：尊严');
    expect(localizedVariantCaption({ en: 'Kaom (Strength of Blood)' }, locale)).toContain('血之力量');
    expect(localizedVariantCaption({ en: 'Pre 3.11.0 (Life Regen)' }, locale)).toBe('3.11.0 之前（生命再生）');
    expect(localizedVariantCaption({ en: 'Pre 0.4.0' }, locale)).toBe('0.4.0 之前');
    expect(localizedVariantCaption({ en: 'Current' }, locale)).toBe(locale === 'zh-TW' ? '當前版本' : '当前版本');
    expect(localizedVariantCaption(anger, 'en')).toBe('Strength: Anger');
  });

  it.each(['poe1', 'poe2'] as const)('uses official %s TW unique names despite poisoned English overrides', game => {
    for (const [name, expected] of [
      ['The Anvil', '信念之砧'], ['Eye of Chayula', '夏烏拉之眼'],
      ['Headhunter', '獵首'], ['Defiance of Destiny', '拒絕命運'],
    ]) {
      const baseName = name === 'Headhunter' ? (game === 'poe2' ? 'Heavy Belt' : 'Leather Belt') : 'Amber Amulet';
      for (const poisoned of [name!, '  ' + name!.toUpperCase() + '  ']) {
        const item = makeItem({ name: name!, nameZhTw: poisoned, baseName, baseNameZhTw: baseName,
          nameZh: '简体回退名称', rarity: 'UNIQUE' });
        expect(resolveLocalizedItemDisplay(item, 'zh-TW', game).displayName).toBe(expected);
        expect(resolveLocalizedItemDisplay(item, 'zh-TW', game).displayBase).toMatch(/[\u3400-\u9fff]/);
      }
    }
  });

  it('falls back to traditional CN when poisoned TW fields have no dictionary entry', () => {
    const item = makeItem({ name: 'Synthetic Unique', nameZhTw: ' Synthetic Unique ', nameZh: '测试传奇',
      baseName: 'Synthetic Base', baseNameZhTw: 'SYNTHETIC BASE', baseNameZh: '测试基底', rarity: 'UNIQUE' });
    expect(resolveLocalizedItemDisplay(item, 'zh-TW', 'poe2')).toMatchObject({ displayName: '測試傳奇', displayBase: '測試基底' });
    const diffEnglish = makeItem({
      name: 'Synthetic Unique', nameZh: '测试传奇', nameZhTw: 'Different English',
      baseName: 'Iron Ring', baseNameZhTw: 'Different Base', rarity: 'UNIQUE',
    });
    expect(resolveLocalizedItemDisplay(diffEnglish, 'zh-TW', 'poe2')).toMatchObject({ displayName: '測試傳奇', displayBase: '鍛鐵戒指' });
    expect(isMeaningfulTraditionalName('  the anvil ', 'The Anvil')).toBe(false);
    expect(isMeaningfulTraditionalName('Different English', 'Synthetic Unique')).toBe(false);
    expect(isMeaningfulTraditionalName('信念之砧', 'The Anvil')).toBe(true);

    // Colliding CN/TW unique names disambiguate cleanly by base item type in Trade search URLs
    const balefireQuery = JSON.parse(decodeURIComponent(
      buildItemTradeSearchUrl(makeItem({ name: '野火', baseName: 'Opal Sceptre', rarity: 'UNIQUE' }), 'poe1', { realm: 'intl' }).split('?q=')[1]!,
    ));
    expect(balefireQuery.query.name).toBe('Balefire');
    expect(balefireQuery.query.type).toBe('Opal Sceptre');

    const deathArticulatedQuery = JSON.parse(decodeURIComponent(
      buildItemTradeSearchUrl(makeItem({ name: '死亡之聲', baseName: 'Ornate Gauntlets', rarity: 'UNIQUE' }), 'poe2', { realm: 'intl' }).split('?q=')[1]!,
    ));
    expect(deathArticulatedQuery.query.name).toBe('Death Articulated');
    expect(deathArticulatedQuery.query.type).toBe('Ornate Gauntlets');
  });

  describe('resolveLocalizedItemDisplay — EN-imported Uniques & Rares across PoE 1 & PoE 2', () => {
    it('resolves EN-imported PoE 1 Unique items (no nameZh/baseNameZh) to Chinese in zh-CN and zh-TW', () => {
      const poe1Uniques = [
        { name: 'Mageblood', baseName: 'Heavy Belt', cnName: '法师之血', cnBase: '重革腰带' },
        { name: 'Headhunter', baseName: 'Leather Belt', cnName: '猎首', cnBase: '皮革腰带' },
        { name: 'Lethal Pride', baseName: 'Timeless Jewel', cnName: '致命的骄傲', cnBase: '永恒珠宝' },
        { name: "Watcher's Eye", baseName: 'Prismatic Jewel', cnName: '守望之眼', cnBase: '三相珠宝' },
        { name: 'Voices', baseName: 'Large Cluster Jewel', cnName: '天神之音', cnBase: '大型星团珠宝' },
      ];

      for (const sample of poe1Uniques) {
        const item = makeItem({ name: sample.name, baseName: sample.baseName, rarity: 'UNIQUE' });

        const en = resolveLocalizedItemDisplay(item, 'en', 'poe1');
        expect(en.displayName).toBe(sample.name);
        expect(en.displayBase).toBe(sample.baseName);
        expect(en.subtitle).toBe(sample.baseName);

        const cn = resolveLocalizedItemDisplay(item, 'zh-CN', 'poe1');
        expect(cn.displayName).toBe(sample.cnName);
        expect(cn.displayBase).toBe(sample.cnBase);
        expect(cn.subtitle).toBe(sample.cnBase);

        const tw = resolveLocalizedItemDisplay(item, 'zh-TW', 'poe1');
        expect(tw.displayName).toMatch(/[\u3400-\u9fff]/);
        expect(tw.displayName).not.toBe(sample.name);
        expect(tw.displayBase).toMatch(/[\u3400-\u9fff]/);
        expect(tw.displayBase).not.toBe(sample.baseName);
        expect(tw.subtitle).toBe(tw.displayBase);
        expect(tw.subtitle).not.toContain(sample.name);
      }
    });

    it('resolves EN-imported PoE 2 Unique items (no nameZh/baseNameZh) to Chinese in zh-CN and zh-TW', () => {
      const poe2Uniques = [
        { name: 'Ingenuity', baseName: 'Utility Belt', cnName: '奇思妙想', cnBase: '万用腰带' },
        { name: 'Astramentis', baseName: 'Stellar Amulet', cnName: '均衡之符', cnBase: '星辉项链' },
        { name: 'Hand of Wisdom and Action', baseName: 'Spiral Wraps', cnName: '智行之手', cnBase: '螺旋裹手' },
        { name: 'Against the Darkness', baseName: 'Time-Lost Diamond', cnName: '抗衡黑暗', cnBase: '失落的宝钻' },
        { name: 'From Nothing', baseName: 'Diamond', cnName: '无根之源', cnBase: '宝钻' },
        { name: 'Prism of Belief', baseName: 'Diamond', cnName: '信念的棱镜', cnBase: '宝钻' },
        { name: 'Flesh Crucible', baseName: 'Diamond', cnName: '血肉玄炉', cnBase: '宝钻' },
        { name: 'Heart of the Well', baseName: 'Diamond', cnName: '泉井之心', cnBase: '宝钻' },
        { name: 'Forbidden Gaze', baseName: 'Chain Tiara', cnName: '荆棘凝视', cnBase: '锁链冠冕' },
        { name: 'Sandstorm Visage', baseName: 'Chain Tiara', cnName: '禁域面容', cnBase: '锁链冠冕' },
      ];

      for (const sample of poe2Uniques) {
        const item = makeItem({ name: sample.name, baseName: sample.baseName, rarity: 'UNIQUE' });

        const cn = resolveLocalizedItemDisplay(item, 'zh-CN', 'poe2');
        expect(cn.displayName).toBe(sample.cnName);
        expect(cn.displayBase).toBe(sample.cnBase);
        expect(cn.subtitle).toBe(sample.cnBase);

        const tw = resolveLocalizedItemDisplay(item, 'zh-TW', 'poe2');
        expect(tw.displayName).toMatch(/[\u3400-\u9fff]/);
        expect(tw.displayName).not.toBe(sample.name);
        expect(tw.displayBase).toMatch(/[\u3400-\u9fff]/);
        expect(tw.displayBase).not.toBe(sample.baseName);
      }
    });

    it('prioritizes Chinese base in listTitle for EN-imported Rare/Magic items while keeping detail bilingual', () => {
      const poe1Rare = makeItem({ name: 'Storm Shroud', baseName: 'Vaal Regalia', rarity: 'RARE' });
      const cn1 = resolveLocalizedItemDisplay(poe1Rare, 'zh-CN', 'poe1');
      expect(cn1.displayName).toBe('Storm Shroud');
      expect(cn1.displayBase).toBe('瓦尔法衣');
      expect(cn1.subtitle).toBe('瓦尔法衣');
      expect(cn1.listTitle).toBe('瓦尔法衣');
      expect(cn1.listSecondary).toBe('Storm Shroud');

      const tw1 = resolveLocalizedItemDisplay(poe1Rare, 'zh-TW', 'poe1');
      expect(tw1.displayName).toBe('Storm Shroud');
      expect(tw1.displayBase).toBe('瓦爾法衣');
      expect(tw1.listTitle).toBe('瓦爾法衣');
      expect(tw1.listSecondary).toBe('Storm Shroud');

      const magicFlask = makeItem({
        name: "Alchemist's Quicksilver Flask of Adrenaline",
        baseName: 'Quicksilver Flask',
        rarity: 'MAGIC',
        slotType: 'Flask 1',
      });
      const cnMagic = resolveLocalizedItemDisplay(magicFlask, 'zh-CN', 'poe1');
      expect(cnMagic.displayName).toBe('水银药剂');
      expect(cnMagic.listTitle).toBe('水银药剂');
      expect(cnMagic.listSecondary).toBe('');
      expect(cnMagic.subtitle).toBe("Alchemist's Quicksilver Flask of Adrenaline");

      // Endgame PoE 1 bases previously missing from zh-CN must now localize cleanly
      expect(resolveLocalizedBaseName('Necrotic Armour', 'zh-CN', 'poe1')).toMatch(/[\u3400-\u9fff]/);
      expect(resolveLocalizedBaseName('Conquest Lamellar', 'zh-CN', 'poe1')).toMatch(/[\u3400-\u9fff]/);
      expect(resolveLocalizedBaseName('Profane Wand', 'zh-CN', 'poe1')).toMatch(/[\u3400-\u9fff]/);

      const poe1Cluster = makeItem({ name: 'Bramble Shine', baseName: 'Medium Cluster Jewel', rarity: 'RARE' });
      expect(resolveLocalizedItemDisplay(poe1Cluster, 'zh-CN', 'poe1').displayBase).toBe('中型星团珠宝');
      expect(resolveLocalizedItemDisplay(poe1Cluster, 'zh-TW', 'poe1').displayBase).toBe('中型星團珠寶');

      const poe2Rare = makeItem({ name: 'Aether Vessel', baseName: 'Sacramental Robe', rarity: 'RARE' });
      const cn2 = resolveLocalizedItemDisplay(poe2Rare, 'zh-CN', 'poe2');
      expect(cn2.displayName).toBe('Aether Vessel');
      expect(cn2.displayBase).toBe('圣礼束衣');
      expect(cn2.listTitle).toBe('圣礼束衣');
      expect(cn2.listSecondary).toBe('Aether Vessel');

      const tw2 = resolveLocalizedItemDisplay(poe2Rare, 'zh-TW', 'poe2');
      expect(tw2.displayName).toBe('Aether Vessel');
      expect(tw2.displayBase).toBe('聖禮長袍');

      const poe2Ring = makeItem({ name: 'Doom Spiral', baseName: 'Breach Ring', rarity: 'RARE' });
      expect(resolveLocalizedItemDisplay(poe2Ring, 'zh-CN', 'poe2').displayBase).toBe('裂隙戒指');
      expect(resolveLocalizedItemDisplay(poe2Ring, 'zh-TW', 'poe2').displayBase).toBe('裂痕戒指');

      // Static data contract: 100% zh-CN coverage across both poe1-bases.json and poe2-bases.json
      for (const game of ['poe1', 'poe2'] as const) {
        const bases = readJson<CompactBaseItemsPayload>(`${game}-bases.json`);
        const entries = Object.entries(bases.bases);
        const missing = entries.filter(([, b]) => !b.zh || !/[\u3400-\u9fff]/.test(b.zh));
        expect(missing.length, `${game}-bases.json missing zh-CN bases`).toBe(0);
      }
    });

    it('honors explicit item.nameZh / item.baseNameZh and item.nameZhTw / item.baseNameZhTw when already present', () => {
      const item = makeItem({
        name: 'Custom Rare',
        nameZh: '自定义稀有胸甲',
        nameZhTw: '自訂稀有胸甲',
        baseName: 'Vaal Regalia',
        baseNameZh: '自定义瓦尔法衣',
        baseNameZhTw: '自訂瓦爾法衣',
        rarity: 'RARE',
      });
      expect(resolveLocalizedItemDisplay(item, 'zh-CN', 'poe1')).toEqual({
        displayName: '自定义稀有胸甲',
        displayBase: '自定义瓦尔法衣',
        subtitle: '自定义瓦尔法衣',
        listTitle: '自定义稀有胸甲',
        listSecondary: '自定义瓦尔法衣',
      });
      expect(resolveLocalizedItemDisplay(item, 'zh-TW', 'poe1')).toEqual({
        displayName: '自訂稀有胸甲',
        displayBase: '自訂瓦爾法衣',
        subtitle: '自訂瓦爾法衣',
        listTitle: '自訂稀有胸甲',
        listSecondary: '自訂瓦爾法衣',
      });
      expect(resolveLocalizedBaseName('Hubris Circlet', 'zh-CN', 'poe1')).toBe('灵主之环');
      expect(resolveLocalizedBaseName('Hubris Circlet', 'zh-TW', 'poe1')).toBe('靈主之環');
    });
  });

  describe('Official Trade URL generation (PoE 1 Global, PoE 1 Tencent CN, PoE 2 Global & Tencent CN)', () => {
    it.each([
      ['Montante (Bejewelled)', 'Montante', '蒙坦特剑'],
      ['Runeforged Shortsword (#2)', 'Runeforged Shortsword', '符文短剑'],
      ['Runeforged Shortsword (#1)', 'Runeforged Shortsword', '符文短剑'],
    ] as const)('uses the official PoE 2 Trade type for %s in both realms', (baseName, en, cn) => {
      const item = makeItem({ name: 'Synthetic Sword', baseName, rarity: 'RARE' });
      for (const [realm, type] of [['intl', en], ['tencent', cn]] as const) {
        const query = parseTradeQuery(buildItemTradeSearchUrl(item, 'poe2', { realm })).payload.query;
        expect(query.type).toBe(type);
      }
    });

    it('resolves a traditional PoE 1 base and prefers its official Tencent name over a saved display override', () => {
      const item = makeItem({
        name: '自訂名稱', baseName: '瓦爾法衣', baseNameZh: '自訂法衣', rarity: 'RARE', slotType: 'Body Armour',
      });
      const intl = parseTradeQuery(buildItemTradeSearchUrl(item, 'poe1')).payload.query;
      const tencent = parseTradeQuery(buildItemTradeSearchUrl(item, 'poe1', { realm: 'tencent' })).payload.query;
      expect(intl.type).toBe('Vaal Regalia');
      expect(tencent.type).toBe('瓦尔法衣');
    });

    it('uses a PoE 2 focus category when the Chinese base name cannot be verified', () => {
      const item = makeItem({ name: '鹿角法器', baseName: '虛構法器', rarity: 'MAGIC', slotType: 'Weapon 2' });
      for (const realm of ['intl', 'tencent'] as const) {
        const query = parseTradeQuery(buildItemTradeSearchUrl(item, 'poe2', { realm })).payload.query;
        expect(query.type).toBeUndefined();
        expect(query.filters?.type_filters?.filters?.category?.option).toBe('armour.focus');
      }
    });

    it('omits hardcoded /Standard by default and uses Permanent paths only when explicitly selected', () => {
      expect(getOfficialTradeBaseUrl('poe1', 'intl')).toBe('https://www.pathofexile.com/trade/search');
      expect(getOfficialTradeBaseUrl('poe1', 'tencent')).toBe('https://poe.game.qq.com/trade/search');
      expect(getOfficialTradeBaseUrl('poe2', 'intl')).toBe('https://www.pathofexile.com/trade2/search/poe2');
      expect(getOfficialTradeBaseUrl('poe2', 'tencent')).toBe('https://poe.game.qq.com/trade2/search/poe2');

      expect(getOfficialTradeBaseUrl('poe1', 'intl', 'standard')).toBe('https://www.pathofexile.com/trade/search/Standard');
      expect(getOfficialTradeBaseUrl('poe1', 'tencent', 'standard')).toBe('https://poe.game.qq.com/trade/search/%E6%B0%B8%E4%B9%85');
      expect(getOfficialTradeBaseUrl('poe1', 'tencent', 'standard')).not.toContain('/Standard');
      expect(getOfficialTradeBaseUrl('poe2', 'intl', 'standard')).toBe('https://www.pathofexile.com/trade2/search/poe2/Standard');
      expect(getOfficialTradeBaseUrl('poe2', 'tencent', 'standard')).toBe('https://poe.game.qq.com/trade2/search/poe2/%E6%B0%B8%E4%B9%85');
    });

    it('builds PoE 1 Global Trade URL without /Standard and with English name/type', () => {
      const mageblood = makeItem({ name: 'Mageblood', baseName: 'Heavy Belt', rarity: 'UNIQUE' });
      const url = buildItemTradeSearchUrl(mageblood, 'poe1', { realm: 'intl' });
      const { originAndPath, payload } = parseTradeQuery(url);
      expect(originAndPath).toBe('https://www.pathofexile.com/trade/search');
      expect(url).not.toContain('/Standard');
      expect(payload.query.status.option).toBe('any');
      expect(payload.query.name).toBe('Mageblood');
      expect(payload.query.type).toBe('Heavy Belt');
    });

    it('builds PoE 1 Tencent CN Trade URL with status=securable, NO /Standard, Chinese name/type, and category fallback for unknown bases', () => {
      const lethalPride = makeItem({ name: 'Lethal Pride', baseName: 'Timeless Jewel', rarity: 'UNIQUE' });
      const cnUniqueUrl = buildItemTradeSearchUrl(lethalPride, 'poe1', { realm: 'tencent' });
      const uniqueParsed = parseTradeQuery(cnUniqueUrl);
      expect(uniqueParsed.originAndPath).toBe('https://poe.game.qq.com/trade/search');
      expect(cnUniqueUrl).not.toContain('/Standard');
      expect(uniqueParsed.payload.query.status.option).toBe('securable');
      expect(uniqueParsed.payload.query.name).toBe('致命的骄傲');
      expect(uniqueParsed.payload.query.type).toBe('永恒珠宝');
      expect(uniqueParsed.payload.query.name).not.toMatch(/[A-Za-z]/);
      expect(uniqueParsed.payload.query.type).not.toMatch(/[A-Za-z]/);

      const rareChest = makeItem({ name: 'Storm Shroud', baseName: 'Necrotic Armour', rarity: 'RARE', slotType: 'Body Armour' });
      const cnRareUrl = buildItemTradeSearchUrl(rareChest, 'poe1', { realm: 'tencent' });
      const rareParsed = parseTradeQuery(cnRareUrl);
      expect(rareParsed.originAndPath).toBe('https://poe.game.qq.com/trade/search');
      expect(rareParsed.payload.query.status.option).toBe('securable');
      expect(rareParsed.payload.query.name).toBeUndefined();
      expect(rareParsed.payload.query.type).toMatch(/[\u3400-\u9fff]/);

      // Unknown English base must NEVER leak raw English to poe.game.qq.com/trade and falls back to type_filters.category
      const unknownItem = makeItem({
        name: 'Custom Enigma',
        baseName: 'Unknown Synthetic Base',
        rarity: 'RARE',
        slotType: 'Body Armour',
      });
      const cnUnknownUrl = buildItemTradeSearchUrl(unknownItem, 'poe1', { realm: 'tencent' });
      const unknownParsed = parseTradeQuery(cnUnknownUrl);
      expect(unknownParsed.payload.query.status.option).toBe('securable');
      expect(unknownParsed.payload.query.name).toBeUndefined();
      expect(unknownParsed.payload.query.type).toBeUndefined();
      expect(unknownParsed.payload.query.filters?.type_filters?.filters?.category?.option).toBe('armour.chest');
    });

    it('builds PoE 2 Global & Tencent CN Trade2 URLs cleanly with securable status and Chinese name/type on Tencent CN', () => {
      const ingenuity = makeItem({ name: 'Ingenuity', baseName: 'Utility Belt', rarity: 'UNIQUE', slotType: 'Belt' });
      const intlUrl = buildItemTradeSearchUrl(ingenuity, 'poe2', { realm: 'intl' });
      const intlParsed = parseTradeQuery(intlUrl);
      expect(intlParsed.originAndPath).toBe('https://www.pathofexile.com/trade2/search/poe2');
      expect(intlUrl).not.toContain('/Standard');
      expect(intlParsed.payload.query.status.option).toBe('any');
      expect(intlParsed.payload.query.name).toBe('Ingenuity');
      expect(intlParsed.payload.query.type).toBe('Utility Belt');

      const cnUrl = buildItemTradeSearchUrl(ingenuity, 'poe2', { realm: 'tencent' });
      const cnParsed = parseTradeQuery(cnUrl);
      expect(cnParsed.originAndPath).toBe('https://poe.game.qq.com/trade2/search/poe2');
      expect(cnParsed.payload.query.status.option).toBe('securable');
      expect(cnParsed.payload.query.name).toBe('奇思妙想');
      expect(cnParsed.payload.query.type).toBe('万用腰带');

      const cnRareBow = makeItem({ name: 'Eagle Song', baseName: 'Siege Crossbow', rarity: 'RARE', slotType: 'Weapon 1' });
      const cnBowParsed = parseTradeQuery(buildItemTradeSearchUrl(cnRareBow, 'poe2', { realm: 'tencent' }));
      expect(cnBowParsed.originAndPath).toBe('https://poe.game.qq.com/trade2/search/poe2');
      expect(cnBowParsed.payload.query.status.option).toBe('securable');
      expect(cnBowParsed.payload.query.name).toBeUndefined();
      expect(cnBowParsed.payload.query.type).toBe('摧城弩');

      const slotUrl = buildTradeSearchUrlWithPayload('poe1', 'tencent', {
        query: { status: { option: 'securable' }, stats: [], filters: {} },
        sort: { price: 'asc' },
      });
      expect(slotUrl.startsWith('https://poe.game.qq.com/trade/search?q=')).toBe(true);
      expect(slotUrl).not.toContain('/Standard');
    });

    it('disambiguates TW localized unique+base Trade URLs (死亡之聲 + 華麗護手) and same-base CN uniques (Forbidden Gaze vs Sandstorm Visage)', () => {
      const twDeathArticulated = makeItem({
        name: '死亡之聲',
        baseName: '華麗護手',
        rarity: 'UNIQUE',
        slotType: 'Gloves',
      });
      const twParsed = parseTradeQuery(buildItemTradeSearchUrl(twDeathArticulated, 'poe2', { realm: 'intl' }));
      expect(twParsed.payload.query.name).toBe('Death Articulated');
      expect(twParsed.payload.query.type).toBe('Ornate Gauntlets');

      const forbiddenGaze = makeItem({
        name: '禁忌凝视',
        baseName: 'Chain Tiara',
        rarity: 'UNIQUE',
        slotType: 'Helmet',
      });
      const fgParsed = parseTradeQuery(buildItemTradeSearchUrl(forbiddenGaze, 'poe2', { realm: 'intl' }));
      expect(fgParsed.payload.query.name).toBe('Forbidden Gaze');
      expect(fgParsed.payload.query.type).toBe('Chain Tiara');

      const sandstormVisage = makeItem({
        name: '沙瀑面纱',
        baseName: 'Chain Tiara',
        rarity: 'UNIQUE',
        slotType: 'Helmet',
      });
      const svParsed = parseTradeQuery(buildItemTradeSearchUrl(sandstormVisage, 'poe2', { realm: 'intl' }));
      expect(svParsed.payload.query.name).toBe('Sandstorm Visage');
      expect(svParsed.payload.query.type).toBe('Chain Tiara');
    });

    it('reverse-localizes Chinese-pasted Unique names back to English in en mode', () => {
      const cnMageblood = makeItem({ name: '法师之血', baseName: '重革腰带', rarity: 'UNIQUE' });
      const en1 = resolveLocalizedItemDisplay(cnMageblood, 'en', 'poe1');
      expect(en1.displayName).toBe('Mageblood');
      expect(en1.displayBase).toBe('Heavy Belt');

      const cnIngenuity = makeItem({ name: '奇思妙想', baseName: '万用腰带', rarity: 'UNIQUE' });
      const en2 = resolveLocalizedItemDisplay(cnIngenuity, 'en', 'poe2');
      expect(en2.displayName).toBe('Ingenuity');
      expect(en2.displayBase).toBe('Utility Belt');
    });
  });
});

it.each([
  ['Flesh Crucible', '血肉玄炉', '血肉熔炉', '血肉熔爐'],
  ['Heart of the Well', '泉井之心', '深井之心'],
])('enforces a single %s across official and legacy names in UI and calculation', (en, ...aliases) => {
  const entries = [en!, ...aliases].map((name, index) => ({
    nodeId: index + 1, jewel: makeItem({ name, baseName: 'Diamond', rarity: 'UNIQUE' }),
  }));
  for (const { jewel } of entries) expect(poe2LimitedJewelKey(jewel)).toBe(en);
  expect(filterPoe2LimitedJewels(entries)).toEqual([entries[0]]);
  expect(filterPoe2LimitedJewels(entries.slice(1))).toEqual([entries[1]]);
});

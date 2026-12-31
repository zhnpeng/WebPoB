import { readFileSync } from 'node:fs';
import type { GameId, Item } from '@webpob/core';
import {
  createSamplePoe1Build,
  createSamplePoe2Build,
  registerBaseItems,
  registerLocaleOverlay,
  registerPoe2RunesData,
  registerUniques,
} from '@webpob/data';
import { beforeAll, describe, expect, it } from 'vitest';
import { formatItemToPobText, parseCatalystQualityProperty, parseItemText } from './itemParser.js';
import { buildToPobXml, recoverItemModSourceTagQueues, xmlToBuild } from './pobCode.js';

const read = (file: string) => JSON.parse(readFileSync(new URL(`../../../apps/web/public/data/${file}.json`, import.meta.url), 'utf8'));

beforeAll(() => {
  for (const game of ['poe1', 'poe2'] as const) {
    registerBaseItems(read(`${game}-bases`));
    registerUniques(read(`${game}-uniques`));
    registerLocaleOverlay(game, 'zh-TW', read(`${game}-i18n-zh-TW`));
  }
  registerPoe2RunesData(read('poe2-runes'));
});

function paste(game: GameId, ...sections: string[][]): Item {
  const text = sections.map(section => section.join('\n')).join('\n--------\n');
  const item = parseItemText(text, 'pasted-item', game);
  expect(item).not.toBeNull();
  return item!;
}

function itemFields(item: Item) {
  return {
    rarity: item.rarity, baseName: item.baseName, slotType: item.slotType,
    weaponStats: item.weaponStats, armourStats: item.armourStats,
    levelReq: item.levelReq, itemLevel: item.itemLevel, quality: item.quality,
    charmSlots: item.charmSlots, spiritBase: item.spiritBase,
    implicits: item.implicits, explicits: item.explicits, runes: item.runes,
    sockets: item.sockets, catalyst: item.catalyst, catalystQuality: item.catalystQuality,
    corrupted: item.corrupted, fractured: item.fractured,
    searingExarch: item.searingExarch, eaterOfWorlds: item.eaterOfWorlds,
    provenance: item.modLines?.map(({ line, bucket, crafted, fractured, desecrated }) =>
      ({ line, bucket, crafted, fractured, desecrated })),
  };
}

function expectRoundTrip(item: Item, game: GameId, tags: string[] = []) {
  const text = formatItemToPobText(item, game);
  const build = game === 'poe2' ? createSamplePoe2Build() : createSamplePoe1Build();
  build.items = { [item.id]: item };
  build.equipped = item.slotType === 'Any' ? {} : { [item.slotType]: item.id };
  const xml = buildToPobXml(build);
  for (const tag of tags) {
    expect(text).toContain(`{${tag}}`);
    expect(xml).toContain(`{${tag}}`);
  }
  for (const restored of [parseItemText(text, 'restored-item', game), Object.values(xmlToBuild(xml).items)[0]]) {
    expect(restored).toBeTruthy();
    expect(itemFields(restored!)).toEqual(itemFields(item));
  }
}

describe('rarity and localized item titles', () => {
  it.each([
    ['poe1', '稀缺度: 普通', '瓦尔法衣', 'Vaal Regalia', 'NORMAL'],
    ['poe1', '稀缺度: 魔法', '厚重的瓦尔法衣', 'Vaal Regalia', 'MAGIC'],
    ['poe1', '稀有度：魔法', '厚重的瓦爾法衣', 'Vaal Regalia', 'MAGIC'],
    ['poe2', '稀缺度: 普通', '鹿角法器', 'Antler Focus', 'NORMAL'],
    ['poe2', '稀缺度: 魔法', '坚固的鹿角法器', 'Antler Focus', 'MAGIC'],
    ['poe2', '稀有度：普通', '靈鹿法器', 'Antler Focus', 'NORMAL'],
  ] as const)('reads %s %s with base %s in clipboard and flat items', (game, rarity, title, baseName, expectedRarity) => {
    const classHeader = rarity.includes('稀缺度') ? '物品类别: ' : '物品種類：';
    const header = [classHeader + (game === 'poe1' ? '胸甲' : '法器'), rarity, title];
    const copied = paste(game, header, ['物品等級：70']);
    const flat = parseItemText([...header, '物品等級：70'].join('\n'), 'flat', game);
    expect(copied).toMatchObject({ name: title, baseName, rarity: expectedRarity });
    expect(flat).toMatchObject({ name: title, baseName, rarity: expectedRarity });
    expect(formatItemToPobText(copied, game).split('\n')[1]).toBe(baseName);
    expectRoundTrip(copied, game);
  });

  it('distinguishes the Antler and Staghorn Focus when both display 鹿角法器', () => {
    const cn = paste('poe2', ['物品类别: 法器', '稀缺度: 普通', '鹿角法器'], ['能量护盾: 18', '需求:', '等级: 10']);
    const tw = paste('poe2', ['物品種類：法器', '稀有度：普通', '鹿角法器'], ['能量護盾：45', '需求：', '等級：48']);
    expect(cn.baseName).toBe('Antler Focus');
    expect(tw.baseName).toBe('Staghorn Focus');
    expectRoundTrip(cn, 'poe2');
    expectRoundTrip(tw, 'poe2');
    const cnStaghorn = paste('poe2', ['物品类别: 法器', '稀缺度: 普通', '鹿角法器'], ['能量护盾: 45', '等级: 48']);
    expect(cnStaghorn.baseName).toBe('Staghorn Focus');
    expectRoundTrip(cnStaghorn, 'poe2');
  });

  it.each([
    ['poe1', '稀缺度: 传奇', '金缕帽', '皮帽', 'Leather Cap'],
    ['poe1', '稀有度：傳奇', '金縷帽', '皮帽', 'Leather Cap'],
    ['poe1', '稀缺度: 暗金', '金缕帽', '皮帽', 'Leather Cap'],
    ['poe1', '稀缺度: 圣物', '金缕帽', '皮帽', 'Leather Cap'],
    ['poe2', '稀缺度: 传奇', '金缕帽', '毛毡帽', 'Felt Cap'],
    ['poe2', '稀有度：傳奇', '金縷帽', '毛氈便帽', 'Felt Cap'],
    ['poe2', '稀有度：傳奇（古物）', '金縷帽', '毛氈便帽', 'Felt Cap'],
    ['poe2', '稀有度：聖物', '金縷帽', '毛氈便帽', 'Felt Cap'],
    ['poe2', '稀缺度: 传奇 (圣物)', '金缕帽', '毛毡帽', 'Felt Cap'],
    ['poe2', '稀缺度: 古物', '金缕帽', '毛毡帽', 'Felt Cap'],
    ['poe2', 'Rarity: Unique (Foil)', 'Goldrim', 'Felt Cap', 'Felt Cap'],
  ] as const)('canonicalizes %s %s item %s', (game, rarity, title, displayBase, baseName) => {
    const item = paste(game, ['Item Class: Helmets', rarity, title, displayBase], ['物品等级: 45'], ['+12% 火焰抗性']);
    expect(item).toMatchObject({ name: 'Goldrim', baseName, rarity: 'UNIQUE', slotType: 'Helmet' });
    expectRoundTrip(item, game);
  });
});

describe('PoE 2 localized weapon, defence and utility properties', () => {
  it.each([
    {
      locale: 'en', header: ['Item Class: Spears', 'Rarity: Rare', 'Storm Spike', 'Expert Hunter Spear'],
      properties: ['Physical Damage: 21-45 (augmented)', 'Critical Hit Chance: 6%', 'Attacks per Second: 1.5', 'Sockets: S S S'],
      runeLines: ['Adds 1 to 10 Lightning Damage (rune)', '14% increased Physical Damage (augment)', 'Adds 9 to 15 Cold Damage (rune)'],
      desecrated: '+20 to Strength (desecrated)',
    },
    {
      locale: 'zh-CN', header: ['物品类别: 长矛', '稀缺度: 稀有', '风暴 尖刺', '专家猎手长矛'],
      properties: ['物理伤害: 21-45（已增强）', '击中暴击率: 6%', '攻击速度: 1.5', '插槽: S S S'],
      runeLines: ['附加 1 至 10 点闪电伤害 (符文)', '物理伤害提高 14%（增幅）', '附加 9 至 15 点冰霜伤害 (镶嵌物)'],
      desecrated: '+20 点力量 (亵渎)',
    },
    {
      locale: 'zh-TW', header: ['物品類型：長矛', '稀有度：稀有', '風暴 尖刺', '狩獵長矛'],
      properties: ['物理傷害：21–45 (fractured)', '暴擊機率：6%', '每秒攻擊次數：1.5', '插槽：S S S'],
      runeLines: ['附加 1 至 10 點閃電傷害（符文）', '增加 14% 物理傷害（鑲嵌物）', '附加 9 至 15 點冰冷傷害（增幅）'],
      desecrated: '+20 力量（瀆靈）',
    },
  ])('recovers rune names and desecrated modifiers from a $locale spear', ({ header, properties, runeLines, desecrated }) => {
    const item = paste('poe2', header, properties, runeLines, [desecrated]);
    expect(item).toMatchObject({
      name: header[2], baseName: 'Hunting Spear', rarity: 'RARE', slotType: 'Weapon 1',
      weaponStats: { physicalMin: 21, physicalMax: 45, weaponType: 'Spear', attacksPerSecond: 1.5, critChance: 6 },
      implicits: ['Adds 1 to 10 Lightning Damage', '14% increased Physical Damage', 'Adds 9 to 15 Cold Damage'],
      explicits: ['+20 to Strength'],
    });
    expect(item.runes && [...item.runes].sort()).toEqual(['Greater Glacial Rune', 'Lesser Iron Rune', 'Lesser Storm Rune']);
    expect(item.modLines).toEqual([
      { line: item.implicits[0], bucket: 'rune' }, { line: item.implicits[1], bucket: 'rune' },
      { line: item.implicits[2], bucket: 'rune' }, { line: '+20 to Strength', bucket: 'explicit', desecrated: true },
    ]);
    expectRoundTrip(item, 'poe2', ['rune', 'desecrated']);
  });

  it.each([
    ['法器', '符鍛靈鹿法器', 'Runeforged Antler Focus', 'Weapon 2', '能量護盾：36 (unmet)', { energyShield: 36 }],
    ['胸甲', '符鍛榮耀戰鎧', 'Runeforged Glorious Plate', 'Body Armour', '護甲值：378 (augmented)', { armour: 378 }],
  ] as const)('captures Runic Ward on a Taiwan %s', (itemClass, base, baseName, slotType, defence, expectedDefence) => {
    const item = paste('poe2', [`物品類別：${itemClass}`, '稀有度：稀有', '風暴 外殼', base],
      [defence, '符文保護：85 (augmented)', '精魂：20', '偏轉值：10'], ['+25 最大魔力']);
    expect(item).toMatchObject({ baseName, slotType, armourStats: { ...expectedDefence, ward: 85 },
      implicits: [], explicits: ['+25 to maximum Mana'] });
    expect(item.spiritBase).toBeUndefined();
    expectRoundTrip(item, 'poe2');
  });

  it.each([
    ['物品类型: 战弩', '稀缺度: 稀有', '坚固战弩', '装填时间: 0.75 秒（已增强）', '攻击速度提高 16%'],
    ['物品種類：十字弓', '稀有度：稀有', '堅固十字弓', '裝填時間：0.75 秒 (augmented)', '增加 16% 攻擊速度'],
  ])('reads crossbow panels and %s while keeping the attack speed modifier', (itemClass, rarity, base, reload, speedMod) => {
    const item = paste('poe2', [itemClass!, rarity!, '風暴 尖刺', base!], [
      '物理傷害：20 至 30 (unmet)', '元素傷害：10-20 (cold), 8-10 (fire) (augmented)',
      '閃電傷害：2-8 (lightning)', '混沌傷害：1-3 (chaos)', '武器範圍：1.3 公尺',
      '暴擊機率：5.25%', '每秒攻擊次數：1.45', reload!,
    ], [speedMod!]);
    expect(item).toMatchObject({ baseName: 'Sturdy Crossbow', slotType: 'Weapon 1', weaponStats: {
      physicalMin: 20, physicalMax: 30, critChance: 5.25, attacksPerSecond: 1.45, reloadTime: 0.75,
      elementalDamage: { Cold: [10, 20], Fire: [8, 10], Lightning: [2, 8], Chaos: [1, 3] },
    }, implicits: [], explicits: ['16% increased Attack Speed'] });
    expectRoundTrip(item, 'poe2');
  });

  it.each([
    ['锋缘轻盾', '格挡几率: 25%', '闪避值: 92'], ['刃緣輕盾', '格擋機率：25%', '閃避：92'],
  ])('reads block and evasion on a %s', (base, block, evasion) => {
    const item = paste('poe2', ['物品类别: 轻盾', '稀缺度: 稀有', '風暴 屏障', base!], [block!, evasion!], ['+25 最大生命']);
    expect(item).toMatchObject({ baseName: 'Edged Buckler', slotType: 'Weapon 2',
      armourStats: { blockChance: 25, evasion: 92 }, implicits: [], explicits: ['+25 to maximum Life'] });
    expectRoundTrip(item, 'poe2');
  });

  it.each([
    ['权杖', '罪孽权杖'], ['權杖', '雜響權杖'],
  ])('turns the %s Spirit property into the sceptre implicit', (itemClass, base) => {
    const item = paste('poe2', [`物品類別：${itemClass}`, '稀有度：稀有', '風暴 之柱', base!],
      ['精魂：153 (augmented)'], ['+25 最大魔力', '53% increased Spirit']);
    expect(item).toMatchObject({ baseName: 'Rattling Sceptre', spiritBase: 153,
      implicits: ['+153 to Spirit'], explicits: ['+25 to maximum Mana', '53% increased Spirit'] });
    expectRoundTrip(item, 'poe2');
  });

  it.each([['精致腰带', '护符栏位: 2'], ['精良腰帶', '護符欄位：2']])('reads Charm Slots on a %s', (base, slots) => {
    const item = paste('poe2', ['物品类别: 腰带', '稀缺度: 稀有', '風暴 之環', base!], [slots!], ['+25 最大生命']);
    expect(item).toMatchObject({ baseName: 'Fine Belt', slotType: 'Belt', charmSlots: 2,
      implicits: [], explicits: ['+25 to maximum Life'] });
    expectRoundTrip(item, 'poe2');
  });

  it.each([
    ['poe2', '咒符', '抗毒咒符', 'Antidote Charm', 'Charm 1', '持续 3 秒', '使用时消耗 30 / 60 充能', '当前拥有 60 充能'],
    ['poe2', '護符', '解毒護符', 'Antidote Charm', 'Charm 1', '持續 3 秒', '使用時消耗 30 / 60 充能', '目前擁有 60 充能'],
    ['poe2', '生命药剂', '终极生命药剂', 'Ultimate Life Flask', 'Flask 1', '在 4 秒内回复 900 生命', '使用时消耗 10 / 75 充能', '当前拥有 75 充能'],
    ['poe2', '魔力藥劑', '終極魔力藥劑', 'Ultimate Mana Flask', 'Flask 1', '在 4 秒內回復 300 魔力', '每次使用消耗 10 / 75 充能', '目前擁有 75 充能'],
    ['poe1', '生命药剂', '永恒生命药剂', 'Eternal Life Flask', 'Flask 1', '在 4 秒内回复 2080 生命', '每次使用消耗 15 / 45 充能', '当前拥有 45 充能'],
    ['poe1', '魔力藥劑', '永恆魔力藥劑', 'Eternal Mana Flask', 'Flask 1', '在 4 秒內回復 1800 魔力', '使用時消耗 8 / 42 充能', '目前擁有 42 充能'],
  ] as const)('keeps %s %s recovery, duration and charges out of the mod lists', (game, itemClass, base, baseName, slotType, ...properties) => {
    const item = paste(game, [`物品種類：${itemClass}`, '稀缺度: 魔法', base], properties, ['物品等級：80']);
    expect(item).toMatchObject({ baseName, slotType, itemLevel: 80, implicits: [], explicits: [] });
    expectRoundTrip(item, game);
  });
});

describe('localized catalyst quality', () => {
  it.each([
    ['金光戒指', 'Gold Ring', '品质 (施法者词缀): +20%', 'Sibilant'],
    ['琥珀護身符', 'Amber Amulet', '品質（防禦詞綴）：+20%', 'Carapace'],
  ])('reads %s catalyst quality as a separate property', (base, baseName, property, catalyst) => {
    const item = paste('poe2', ['稀缺度: 稀有', '風暴 之環', base!], [property!], ['+25 最大魔力']);
    expect(item).toMatchObject({ baseName, catalyst, catalystQuality: 20, quality: 0,
      implicits: [], explicits: ['+25 to maximum Mana'] });
    expectRoundTrip(item, 'poe2');
  });

  it.each([
    ['施法者詞綴', 'Caster'], ['法術傷害詞綴', 'Caster'], ['生命與魔力詞綴', 'Life and Mana'],
    ['生命、魔力詞綴', 'Life and Mana'], ['護甲、閃避與能量護盾詞綴', 'Defence'],
    ['元素傷害詞綴', 'Elemental'], ['物理與混沌傷害詞綴', 'Physical and Chaos'], ['召喚物詞綴', 'Minion'],
    ['暴擊詞綴', 'Critical'], ['速度詞綴', 'Speed'], ['攻擊詞綴', 'Attack'], ['屬性詞綴', 'Attribute'], ['抗性詞綴', 'Resistance'],
  ])('maps %s to the canonical %s catalyst category', (label, kind) => {
    expect(parseCatalystQualityProperty(`品質 (${label})`, '+20%', 'poe1')).toEqual({ catalyst: `${kind} Modifiers`, catalystQuality: 20 });
  });
});

describe('advanced-copy headers and source flags', () => {
  it.each([
    ['zh-CN', '稀缺度: 稀有', '荣耀战铠', '护甲值: 1040', '炙阳物品', '灭界物品', '分裂物品', '工艺', '分裂'],
    ['zh-TW', '稀有度：稀有', '榮耀戰鎧', '護甲值：1040', '熾陽物品', '滅界物品', '破潰物品', '工藝', '破潰'],
  ])('round-trips a %s PoE 1 body armour with crafted, fractured and Eldritch flags', (_, rarity, base, armour, exarch, eater, fractured, craftedTag, fracturedTag) => {
    const item = paste('poe1', ['物品種類：胸甲', rarity!, '風暴 外殼', base!], [armour!, '插槽: R-R G'],
      ['+12% 火焰抗性 (固有)'], [`+25 最大生命（${craftedTag}）`, `+20 力量（${fracturedTag}）`],
      [exarch!, eater!, fractured!, '已腐化']);
    expect(item).toMatchObject({ baseName: 'Glorious Plate', slotType: 'Body Armour', armourStats: { armour: 1040 },
      corrupted: true, fractured: true, searingExarch: true, eaterOfWorlds: true,
      implicits: ['+12% to Fire Resistance'], explicits: ['+25 to maximum Life', '+20 to Strength'] });
    expect(item.modLines).toEqual([
      { line: '+12% to Fire Resistance', bucket: 'implicit' },
      { line: '+25 to maximum Life', bucket: 'explicit', crafted: true },
      { line: '+20 to Strength', bucket: 'explicit', fractured: true },
    ]);
    expectRoundTrip(item, 'poe1', ['crafted', 'fractured']);
  });

  it.each([
    ['poe1', '物品类别: 弓', '脊弓', 'Spine Bow', 'Weapon 1', ['物理伤害: 42-119', '暴击几率: 6.5%', '每秒攻击次数: 1.4', '攻击范围: 1.3 米']],
    ['poe1', '物品類別：弓', '脊弓', 'Spine Bow', 'Weapon 1', ['物理傷害：42-119', '暴擊機率：6.5%', '每秒攻擊次數：1.4', '武器範圍：1.3 公尺']],
    ['poe1', '物品类别: 盾牌', '乌木塔盾', 'Ebony Tower Shield', 'Weapon 2', ['护甲: 410', '格挡几率: 24%']],
    ['poe1', '物品類別：盾牌', '烏木塔盾', 'Ebony Tower Shield', 'Weapon 2', ['護甲：410', '格擋率：24%']],
  ] as const)('parses %s %s clipboard property panels', (game, itemClass, base, baseName, slotType, properties) => {
    const item = paste(game, [itemClass, '稀缺度: 稀有', '風暴 尖刺', base], [...properties], ['+25 最大生命']);
    expect(item).toMatchObject({ baseName, slotType, implicits: [], explicits: ['+25 to maximum Life'] });
    if (slotType === 'Weapon 1') expect(item.weaponStats).toMatchObject({ physicalMin: 42, physicalMax: 119, critChance: 6.5, attacksPerSecond: 1.4 });
    else expect(item.armourStats).toMatchObject({ armour: 410, blockChance: 24 });
    expectRoundTrip(item, game);
  });

  it.each([
    ['poe1', '稀缺度: 稀有', '金光戒指', ['基底词缀', '附魔词缀', '前缀词缀', '后缀词缀', '工艺词缀', '分裂词缀']],
    ['poe1', '稀有度：稀有', '金光戒指', ['固定詞綴', '附魔詞綴', '前綴詞綴', '後綴詞綴', '工藝詞綴', '破潰詞綴']],
    ['poe2', '稀缺度: 稀有', '金光戒指', ['固有词缀', '附魔词缀', '前缀词缀', '后缀词缀', '工艺词缀', '分裂词缀']],
    ['poe2', '稀有度：稀有', '金光戒指', ['基底詞綴', '附魔詞綴', '前綴詞綴', '後綴詞綴', '工藝詞綴', '破潰詞綴']],
  ] as const)('classifies %s %s Ctrl+Alt+C modifiers without leaking their headers', (game, rarity, base, headers) => {
    const [implicit, enchant, prefix, suffix, crafted, fractured] = headers;
    const item = paste(game, ['物品類別：戒指', rarity, '風暴 之環', base], ['物品等級：80'], [
      `{ ${implicit} }`, '+12% 火焰抗性', `{ ${enchant} }`, '+13% 火焰抗性',
      `{ ${prefix} "生命" (等階 1) — 生命 }`, '+25 最大生命', `{ ${suffix} "魔力" (等階 2) }`, '+25 最大魔力',
      `{ ${crafted} }`, '+20 力量', `{ ${fractured} }`, '+22 力量',
    ]);
    expect(item).toMatchObject({ baseName: 'Gold Ring', implicits: ['+12% to Fire Resistance', '+13% to Fire Resistance'],
      explicits: ['+25 to maximum Life', '+25 to maximum Mana', '+20 to Strength', '+22 to Strength'] });
    expect(item.modLines).toEqual([
      { line: '+12% to Fire Resistance', bucket: 'implicit' },
      { line: '+13% to Fire Resistance', bucket: 'enchant' },
      { line: '+25 to maximum Life', bucket: 'explicit', modTags: game === 'poe1' ? ['生命', 'prefix'] : ['生命'] },
      { line: '+25 to maximum Mana', bucket: 'explicit', ...(game === 'poe1' ? { modTags: ['suffix'] } : {}) },
      { line: '+20 to Strength', bucket: 'explicit', crafted: true },
      { line: '+22 to Strength', bucket: 'explicit', fractured: true },
    ]);
    expectRoundTrip(item, game, ['enchant', 'crafted', 'fractured']);
  });

  it.each(['poe1', 'poe2'] as const)('keeps separated advanced prefixes and suffixes explicit in %s', game => {
    const item = paste(game, ['物品類別：戒指', '稀有度：稀有', '風暴 之環', '金光戒指'],
      ['{ 前綴詞綴 }', '+25 最大生命'], ['{ 後綴詞綴 }', '+20 力量']);
    expect(item.implicits).toEqual([]);
    expect(item.explicits).toEqual(['+25 to maximum Life', '+20 to Strength']);
    expectRoundTrip(item, game);
  });

  it.each([['符文词缀', '亵渎词缀'], ['符文詞綴', '瀆靈詞綴']])('infers runes and retains desecration from %s and %s advanced headers', (rune, desecrated) => {
    const item = paste('poe2', ['物品类别: 长矛', '稀缺度: 稀有', '风暴 尖刺', '狩猎长矛'], ['插槽: S'],
      [`{ ${rune} }`, '附加 1 至 10 点闪电伤害'], [`{ ${desecrated} }`, '+20 力量'], ['破潰物品']);
    expect(item.runes).toEqual(['Lesser Storm Rune']);
    expect(item.fractured).toBe(true);
    expect(item.modLines).toEqual([
      { line: 'Adds 1 to 10 Lightning Damage', bucket: 'rune' },
      { line: '+20 to Strength', bucket: 'explicit', desecrated: true },
    ]);
    expectRoundTrip(item, 'poe2', ['rune', 'desecrated']);
  });

  it('recovers inline metadata for items created before structured modifier provenance', () => {
    const item = paste('poe2', ['物品類型：戒指', '稀 有 度：稀有', '風暴 之環', '金光戒指'],
      ['符文保護：85', '每秒攻擊次數：1.2', '裝填時間：0.8 秒', '精魂：20', '暴擊機率：5%'],
      ['+12% 火焰抗性（固定）', '+25 最大生命（破潰）', '+20 力量（工藝）', '+16 最大魔力（瀆靈）']);
    expect(recoverItemModSourceTagQueues({ ...item, modLines: undefined }, 'poe2')).toEqual(new Map([
      ['+12% to fire resistance', ['{implicit}']], ['+25 to maximum life', ['{fractured}']],
      ['+20 to strength', ['{crafted}']], ['+16 to maximum mana', ['{desecrated}']],
    ]));
  });
});

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { localizeStatLine, normalizeStatLineToEn, normalizeStatLineToPoe2En, registerOfficialItemTemplates } from '../normalizer.js';
import { POE2_STAT_TEMPLATES } from './statTemplates.js';

const importItem = (line: string) => normalizeStatLineToPoe2En(line, { target: 'import', item: true });

describe('PoE 2 1.0 Simplified Chinese item and rune wording', () => {
  it('distinguishes regeneration from recovery before folding Traditional Chinese spelling', () => {
    expect(importItem('增加15%魔力回復率')).toBe('15% increased Mana Regeneration Rate');
    expect(importItem('增加15%魔力恢復率')).toBe('15% increased Mana Recovery rate');
  });

  it('retains both the conditional time window and the magnitude on import', () => {
    expect(importItem('过去 6 秒内使用过魔力药剂时，攻击的魔力消耗效益提高 28%'))
      .toBe("28% increased Mana Cost Efficiency of Attacks if you've used a Mana Flask in the past 6 seconds");
  });

  it.each([
    ['已装备物品上每有一个镶嵌的符文，获得等同于伤害 1% 的额外随机元素伤害', 'Gain 1% of Damage as Extra Damage of a random Element per Rune Socketed in Equipped Items'],
    ['使用此武器的攻击获得等同于 100% 物理伤害的额外每种元素伤害', 'Attacks with this Weapon Gain 100% of Physical damage as extra damage of each Element'],
    ['生命和魔力药剂可装备于任意药剂栏位内', 'Life and Mana Flasks can be equipped in either slot'],
    ['攻击每击中一名敌人获得3点生命', 'Gain 3 Life per Enemy Hit with Attacks'],
    ['攻击每击中一名敌人获得5点生命', 'Gain 5 Life per Enemy Hit with Attacks'],
    ['攻击每击中一名敌人获得 5 点生命', 'Gain 5 Life per Enemy Hit with Attacks'],
    ['弓类攻击尽量消耗最大生命药剂充能的 10%，附加相当于药剂生命回复量 10% 的物理伤害', "Bow Attacks consume 10% of your maximum Life Flask Charges if possible to deal added Physical damage equal to 10% of Flask's Life Recovery amount"],
    ['弓类攻击尽量消耗最大生命药剂充能的 10%，附加相当于药剂生命恢复量 10% 的物理伤害', "Bow Attacks consume 10% of your maximum Life Flask Charges if possible to deal added Physical damage equal to 10% of Flask's Life Recovery amount"],
    ['弓类攻击尽量消耗最大生命药剂充能的 10%，附加相当于药剂生命回复量 15% 的物理伤害', "Bow Attacks consume 10% of your maximum Life Flask Charges if possible to deal added Physical damage equal to 15% of Flask's Life Recovery amount"],
    ['回复量提高 150%', '150% increased Amount Recovered'],
    ['恢复量提高 150%', '150% increased Amount Recovered'],
    ['获得等同于最大生命 15% 的额外最大符文结界', 'Gain 15% of maximum Life as Extra maximum Runic Ward'],
    ['获得相当于最大生命 15% 的额外最大符文结界', 'Gain 15% of maximum Life as Extra maximum Runic Ward'],
    ['来自再生的魔力回复同样套用于符文结界', 'Mana Recovery from Regeneration is also applied to Runic Ward'],
    ['魔力再生提供的魔力回复也会套用至符文结界', 'Mana Recovery from Regeneration is also applied to Runic Ward'],
  ])('imports %s as canonical PoE 2 English', (zh, en) => {
    expect(normalizeStatLineToEn(zh, 'poe2')).toBe(en);
    expect(importItem(zh)).toBe(en);
  });
});

describe('PoE 2 client jewels and charms', () => {
  it('resolves both client tier vocabularies for every Affinity', () => {
    const affinities = POE2_STAT_TEMPLATES.filter(([en]) => en.endsWith(' Affinity'));
    expect(affinities.length).toBeGreaterThanOrEqual(195);
    for (const [en, cn, tw] of affinities) {
      const clientCn = cn.replace('次级', '低阶').replace('中级', '中阶').replace('高级', '高阶');
      const clientTw = tw.replace('次級', '低階').replace('中級', '中階').replace('高級', '高階');
      for (const text of [cn, tw, clientCn, clientTw]) {
        for (const prefix of ['获得', '赋予', '授予', '獲得', '賦予']) {
          const grant = `${prefix} ${text.slice(2, -2)} ${text.slice(-2)}`;
          expect(importItem(grant), grant).toBe(en);
        }
      }
    }
  });

  it('leaves incomplete sequences, unrelated text and PoE 1 intact', () => {
    const unknown = '获得低阶闪避亲和获得高阶未知亲和';
    expect(importItem(unknown)).toBe(unknown);
    const english = 'Grants Lesser Elusion Affinity while you have Greater Anima Affinity';
    expect(importItem(english)).toBe(english);
    const joined = 'Grants Lesser Elusion AffinityGrants Greater Anima Affinity';
    expect(normalizeStatLineToEn(joined, 'poe1')).toBe(joined);
  });

  it.each([
    ['翡翠', '蓝玉', '使敌人疲惫', 'Debilitate Enemies on Hit while you have an Emerald and a Sapphire socketed in your tree'],
    ['红玉', '翡翠', '施加元素曝露', 'Inflict Elemental Exposure on Hit while you have a Ruby and an Emerald socketed in your tree'],
    ['红玉', '蓝玉', '使敌人致盲', 'Blind Enemies on Hit while you have a Ruby and a Sapphire socketed in your tree'],
  ])('preserves the crafted tag and canonical order for %s and %s', (first, second, effect, en) => {
    for (const [a, b] of [[first, second], [second, first]]) {
      expect(importItem(`{crafted}当你镶嵌有一颗${a}和一颗${b}时，击中会${effect}`)).toBe('{crafted}' + en);
    }
  });

  it('distinguishes charge gain on kill from maximum charges', () => {
    expect(importItem('击败敌人时有 29% 的几率获得一点充能')).toBe('29% chance to gain a Charge when you Kill an Enemy');
    expect(importItem('充能上限提高 57%')).toBe('57% increased maximum Charges');
    expect(importItem('充能上限降低 51%')).toBe('51% reduced maximum Charges');
  });
});

describe('PoE 2 1.0 unique descriptions', () => {
  // Exercise both the picker and comparison drawer against the actual item data.
  // Pin the affected items so deleting a translation cannot shrink the test set.
  const updated = new Set([
    'Aegis Aurora', 'Agnar', "Ako's Answer", "Alpha's Howl", 'Ancestral Arbalest', 'Apron of Emiran', 'Ashcaller',
    'Ashrend', "Atziri's Splendour", 'Beetlebite', 'Belly of the Beast', "Belmund's Bandolier",
    "Belmund's Bane", 'Birth of Fury', 'Blood Price', 'Bloodbarrier', 'Blueflame Bracers', 'Bluetongue',
    'Bonemeld', 'Bones of Ullr', 'Briskwrap', 'Bristleboar', 'Byrnabas', 'Caged Mammoth', 'Candlemaker',
    'Carnage Heart', 'Corona of the Red Sun', "Coward's Legacy", 'Cradle of Blood', 'Cursecarver',
    "Death's Hand", "Death's Harp", 'Deathblow', 'Deathrattle', "Doedre's Tenure", "Doryani's Prototype",
    'Dreadroar', "Dreamer's Benediction", 'Dusk Vigil', 'Dustbloom', 'Earthbound', 'Edge of Confluence',
    "Edyrn's Tusks", 'Effigy of Cruelty', 'Elevore', 'Elysium', "Empire's Grasp", "Enezun's Charge",
    "Ervig's Cane", 'Ezomyte Peak', 'Fellflight', 'Fidelio', 'Font of Power', 'Gloomform', 'Grasp of Undeath',
    'Greentusk', 'Guiding Palm of the Eye', 'Guiding Palm of the Heart', 'Guiding Palm of the Mind',
    'Hand of Weeping Black', 'Hateforge', 'Hiltless', "Hinekora's Sight", "Hinekora's Will",
    'Horns of Brynden', 'Icetomb', 'Idle Hands', 'Igniferis', 'Irongrasp', "Kaom's Roots", 'Keelhaul',
    'Keeper of the Arc', 'Killjoy', 'Legionstride', 'Lifesprig', 'Ligurium Talisman', 'Liminal Coil', 'Makoto',
    "Meginord's Girdle", 'Midnight Braid', 'Molten Tenet', 'Myris Uxor', 'Nebuloch', 'Nightfall', 'Nighthowl',
    'Nightscale', 'Nightwalker', "Obern's Bastion", "Olroth's Resolve", 'Original Sin',
    "Pale Sovereign's Demand", 'Palm of the Dreamer', 'Penance', 'Pledge of Absolution', 'Powertread',
    "Quatl's Molt", 'Radiant Grief', 'Rathpith Globe', 'Redbeak', 'Redblade Banner', 'Redflare Conduit',
    'Reins of the Lord', 'Riptide', 'Rondel of Fragility', 'Sable Edge', 'Sacred Flame', 'Sands of Silk',
    'Sanguine Diviner', 'Sanguis Heroum', 'Screamcatcher', "Serpent's Egg", "Seske's Spoon",
    'Seven-League Step', 'Shattered Moon', "Shavronne's Satchel", 'Shiversting', 'Siegebreaker',
    'Silks of Veneration', 'Sire of Shards', "Solerai's Radiance", 'Sorrowshroud', 'Spinehail', 'Stalwart Ode',
    'Stone of Lazhwar', 'Surefooted Sigil', "Taryn's Shiver", 'The Biting Gale', 'The Celestial Brace',
    'The Eternal Spark', 'The Everlasting Gaze', 'The Fallen Formation', 'The Flame of Hope',
    'The Hallowed Monarch', 'The Honoured Dead', 'The Infinite Pursuit', 'The Knight-errant', 'The Leviathan',
    "The Master's Reach", 'The Pandemonius', 'The Sands of Time', 'The Searing Touch', 'The Sentry',
    'The Thaumic Draw', 'The Unborn Lich', 'The Wanderer', 'The Watcher in the Dark', 'The Wicked Quill',
    'Thunderstep', 'Tidebreaker', 'Titanrot Cataphract', 'Torchoak Step', 'Treefingers',
    'Umbilicus Immortalis', 'Venopuncture', 'Vile Communion', "Viper's Pledge", "Voll's Protector",
    'Vow of Naoma', 'Windscream', "Winter's Bite", "Xoph's Blood", "Zerphi's Serape",
  ]);
  const data = path.resolve(__dirname, '../../../../apps/web/public/data');
  const catalog = JSON.parse(readFileSync(path.join(data, 'poe2-uniques.json'), 'utf8')) as {
    uniques: Array<{ en: string; i?: string[]; e: string[] }>;
  };
  const items = catalog.uniques.filter(item => updated.has(item.en));

  it.each([
    ['使用此武器击中时，每有一级玩家等级，附加 1 – 7 点火焰伤害', 'Hits with this Weapon have 1 to 7 Added Fire Damage per Player Level'],
    ['使用该武器击中时，每有一级玩家等级，附加 3—8混沌伤害', 'Hits with this Weapon have 3 to 8 Added Chaos Damage per Player Level'],
    ['玩家每升一级，此武器击中时附加 2 至 6 点冰霜伤害', 'Hits with this Weapon have 2 to 6 Added Cold Damage per Player Level'],
    ['以此武器造成的擊中每有 1 級玩家等級，即擁有 4 到 9 點附加閃電傷害', 'Hits with this Weapon have 4 to 9 Added Lightning Damage per Player Level'],
    ['使用该武器击中时穿透 17% 的火焰抗性', 'Hits with this Weapon Penetrate 17% Fire Resistance'],
    ['以此武器造成的擊中會穿透20%冰冷抗性', 'Hits with this Weapon Penetrate 20% Cold Resistance'],
    ['此武器的击中对穿透被冰缓的怪物 12% 的元素抗性', 'Hits with this Weapon Penetrate 12% Elemental Resistance against Chilled Enemies'],
    ['此武器的击中对被点燃敌人穿透 25% 火焰抗性', 'Hits with this Weapon Penetrate 25% Fire Resistance against Ignited Enemies'],
    ['使用此武器击中感电的敌人时穿透30%闪电抗性', 'Hits with this Weapon Penetrate 30% Lightning Resistance against Shocked Enemies'],
    ['此武器的击中穿透 50% 冰霜抗性（对冻结敌人）', 'Hits with this Weapon Penetrate 50% Cold Resistance against Frozen Enemies'],
    ['以此武器造成的擊中會穿透被冰凍的怪物40%的混沌抗性', 'Hits with this Weapon Penetrate 40% Chaos Resistance against Frozen Enemies'],
    ['使用该武器击中时穿透被感电的怪物无限的闪电抗性', 'Hits with this weapon Penetrate infinite Lightning Resistance of Shocked monsters'],
    ['使用此武器击中冰缓的怪物时穿透无限冰冷抗性', 'Hits with this weapon Penetrate infinite Cold Resistance of Chilled monsters'],
    ['生命偷取除物理伤害外也根据冰霜伤害恢复', 'Life Leech recovers based on your Cold damage as well as Physical damage'],
    ['生命偷取除物理傷害外也根據冰冷傷害回復', 'Life Leech recovers based on your Cold damage as well as Physical damage'],
    ['生命偷取回复量由你的元素伤害和物理伤害决定', 'Life Leech recovers based on your Elemental damage as well as Physical damage'],
    ['生命偷取回复量由你的混沌伤害而非物理伤害决定', 'Life Leech recovers based on your Chaos damage instead of Physical damage'],
    ['以9.34%物理傷害偷取生命', '9.34% of Physical Damage Leeched as Life'],
    ['以 1.2% 傷害偷取魔力', '1.2% of Damage Leeched as Mana'],
    ['+19.5%的暴擊傷害加成', '+19.5% to Critical Damage Bonus'],
    ['艾格納之牙造成流血', 'Fangs of Agnar inflicts Bleeding'],
    ['赋予技能：等级 (1-20) 阿格纳之牙', 'Grants Skill: Level (1-20) Fangs of Agnar'],
    ['副手装备时，迅猛突刺击中时会施加被招架', 'Engage applies Parried on Hit while in Off-hand'],
    ['主手装备时，击中时不会移除被招架减益', 'Hits do not remove the Parried Debuff while in your Main Hand'],
    ['主手装备时，所有击中均视作消耗了被招架减益', 'All Hits count as Consuming the Parried Debuff while in your Main Hand'],
    ['装备在你的主手时，击中不会移除被招架减益', 'Hits do not remove the Parried Debuff while in your Main Hand'],
    ['装备在你的主手时，所有击中均视作消耗了被招架减益', 'All Hits count as Consuming the Parried Debuff while in your Main Hand'],
    ['充能上限提高 40%', '40% increased maximum Charges'],
    ['充能上限降低 25%', '25% reduced maximum Charges'],
    ['受到流血的持续时间缩短 44%', '44% reduced Bleed Duration on you'],
  ])('imports client and historical item wording for %s', (zh, en) => {
    expect(importItem(zh)).toBe(en);
  });

  it.each([
    ['你被感电的', 'Shock'], ['你被冰缓的', 'Chill'], ['你被冻结的', 'Freeze'],
    ['你被点燃的', 'Ignite'], ['你受到的中毒', 'Poison'],
  ])('keeps the player as the target of %s duration reductions', (subject, ailment) => {
    for (const verb of ['降低', '缩短']) {
      expect(importItem(`${subject}持续时间${verb} 44%`)).toBe(`44% reduced ${ailment} Duration on you`);
    }
  });

  it.each(['zh-CN', 'zh-TW'] as const)('renders all modifiers on the updated items in %s', locale => {
    registerOfficialItemTemplates(JSON.parse(readFileSync(path.join(data, 'i18n-item-templates.json'), 'utf8')));
    expect(new Set(items.map(item => item.en))).toEqual(updated);
    const leaks: string[] = [];
    for (const item of items) {
      for (const line of [...(item.i ?? []), ...item.e]) {
        for (const game of ['poe2', undefined] as const) {
          const text = localizeStatLine(line, locale, game);
          if (!/\p{Script=Han}/u.test(text) || /[a-z\[\]|{}]/i.test(text)) {
            leaks.push(`${item.en} (${game ?? 'drawer'}): ${line} → ${text}`);
          }
        }
      }
    }
    expect(leaks).toEqual([]);
  });

  it.each(['zh-CN', 'zh-TW'] as const)('preserves indexed rolls and subjects on %s clipboard import', locale => {
    // Distinct values catch switched rolls even when the catalog has equal values.
    const roll = (line: string) => line.replace(/\{(\d+)\}/g, (_, index) => String(11 + Number(index)));
    for (const [en, cn, tw] of POE2_STAT_TEMPLATES) {
      const text = localizeStatLine(roll(en), locale, 'poe2');
      expect(text, en).toBe(roll(locale === 'zh-CN' ? cn : tw));
      expect(importItem(text), text).toBe(roll(en));
    }
  });

  it.each([
    [
      'Lose 50% of current [RunicWard|Runic Ward] when Effect ends to gain\n200% of that amount as [Guard] for 10 seconds',
      '效果结束时失去当前符文结界的 50%，获得等同于损失量 200% 的护卫，持续 10 秒',
      '效果結束時失去目前符文結界的 50%，獲得等同於失去量 200% 的守護，持續 10 秒',
    ],
    ['Has No [Spirit]', '没有精魂', '沒有精魂'],
    [
      'Skills have 33% chance to not expend their Cooldowns when used',
      '使用技能时有 33% 的几率不消耗冷却次数',
      '使用技能時有33%機率不消耗其冷卻時間',
    ],
    [
      '33% chance for [Recoup|Recouped] Life or Mana to have 1000% increased Recoup Speed',
      '有 33% 的几率使生命或魔力的吸纳速度提高 1000%',
      '回復的生命或魔力有 33% 機率使回復速度增加 1000%',
    ],
    [
      '+(2-5)% to Block chance per 10% of maximum Mana you have',
      '当前魔力每达到魔力上限的 10%，格挡几率 +(2-5)%',
      '目前魔力每達最大魔力的 10%，格擋機率 +(2-5)%',
    ],
    [
      'Gain Redblade Ferocity for 8 seconds when your Warcry counts at least 20 Power',
      '当你的战吼计入至少 20 点威力值时，获得红刃狂暴，持续 8 秒',
      '當你的戰吼視為擁有至少20強度時，獲得紅刃殘惡，持續8秒',
    ],
    [
      'Grants Skill: Level 10 Lightless Stalker',
      '获得技能：等级 10 暗光潜行者',
      '獲得技能：等級 10 黯光懼靈',
    ],
    [
      'Grants Skill: Level 10 Dancing Mirages',
      '授予技能：等级 10 蜃景之舞',
      '授予技能：等級 10 舞砂影',
    ],
  ])('keeps the game wording and rolls for %s', (en, cn, tw) => {
    expect(localizeStatLine(en, 'zh-CN', 'poe2')).toBe(cn);
    expect(localizeStatLine(en, 'zh-TW', 'poe2')).toBe(tw);
  });

  it('keeps the primary Simplified and Traditional Chinese display wording', () => {
    registerOfficialItemTemplates(JSON.parse(readFileSync(path.join(data, 'i18n-item-templates.json'), 'utf8')));
    const displayWording = [
      [
        'Gain 1% of Damage as Extra Damage of a random Element per Rune Socketed in Equipped Items',
        '已装备物品每镶嵌一枚符文，获得 1% 伤害作为额外随机元素伤害',
        '已裝備物品每鑲嵌一枚符文，獲得 1% 傷害作為額外隨機元素傷害',
      ],
      [
        'Attacks with this Weapon Gain 100% of Physical damage as extra damage of each Element',
        '此武器的攻击获得物理伤害的 100% 作为每种元素的额外伤害',
        '此武器的攻擊獲得物理傷害的 100% 作為每種元素的額外傷害',
      ],
      ['Life and Mana Flasks can be equipped in either slot', '生命和魔力药剂可以装备在任一药剂栏位', '生命和魔力藥劑可以裝備在任一藥劑欄位'],
      ['Gain 5 Life per Enemy Hit with Attacks', '你的攻击击中每个敌人会回复 5 生命', '每用攻擊擊中一個敵人，獲得 5 生命'],
      [
        "Bow Attacks consume 10% of your maximum Life Flask Charges if possible to deal added Physical damage equal to 15% of Flask's Life Recovery amount",
        '若充能足够，弓攻击消耗生命药剂充能上限的 10%，附加等同于该药剂生命恢复量 15% 的物理伤害',
        '若充能足夠，弓攻擊消耗生命藥劑充能上限的 10%，附加等同於該藥劑生命回復量 15% 的物理傷害',
      ],
      ['150% increased Amount Recovered', '回复量提高 150%', '增加 150% 回復量'],
      ['Gain 15% of maximum Life as Extra maximum Runic Ward', '获得相当于生命上限 15% 的额外符文结界上限', '獲得相當於生命上限 15% 的額外符文結界上限'],
      ['Mana Recovery from Regeneration is also applied to Runic Ward', '魔力回复同样作用于符文结界', '魔力回復同樣作用於符文結界'],
    ] as const;
    for (const [en, cn, tw] of displayWording) {
      expect(localizeStatLine(en, 'zh-CN', 'poe2'), en).toBe(cn);
      expect(localizeStatLine(en, 'zh-TW', 'poe2'), en).toBe(tw);
    }
  });
});

describe('Original Sin and Molten Tenet modifier text', () => {
  it.each([
    [
      'Chaos Resistance of Enemies in your [Presence] is 0',
      '你在场范围内敌人的混沌抗性为 0',
      '在你存在範圍內的敵人混沌抗性為 0',
      'Chaos Resistance of Enemies in your Presence is 0',
    ],
    [
      'Enemies in your [Presence] Gain 10% of their [PhysicalDamage|Physical Damage] as Extra [FireDamage|Fire Damage]',
      '在场的敌人获得等同于物理伤害 10% 的额外火焰伤害',
      '在你存在範圍內的敵人獲得相當於其物理傷害 10% 的額外火焰傷害',
      'Enemies in your Presence Gain 10% of their Physical Damage as Extra Fire Damage',
    ],
    [
      '10% of [FireDamage|Fire Damage] prevented [Recoup|Recouped] as [Life]',
      '将避免的火焰伤害的 10% 吸纳为生命',
      '所防止的火焰傷害的 10% 回復為生命',
      '10% of Fire Damage prevented Recouped as Life',
    ],
    [
      'Gain 10% of [PhysicalDamage|Physical Damage] as Extra [FireDamage|Fire Damage]',
      '获得等同于10%物理伤害的额外火焰伤害',
      '獲得 10% 物理傷害的火焰傷害',
      'Gain 10% of Physical Damage as Extra Fire Damage',
    ],
  ])('renders and imports %s', (source, cn, tw, en) => {
    expect(localizeStatLine(source, 'en', 'poe2')).toBe(en);
    for (const [locale, text] of [['zh-CN', cn], ['zh-TW', tw]] as const) {
      expect(localizeStatLine(source, locale, 'poe2')).toBe(text);
      expect(localizeStatLine(en, locale)).toBe(text); // The comparison drawer omits game.
      expect(normalizeStatLineToEn(text, 'poe2')).toBe(en);
      expect(importItem(text.replaceAll(' ', ''))).toBe(en);
    }
  });

  it.each([
    ['Fire', '火焰', '火焰'],
    ['Cold', '冰霜', '冰冷'],
    ['Lightning', '闪电', '閃電'],
    ['Elemental', '元素', '元素'],
  ])('preserves the signed armour roll or range against %s damage in previews', (type, cn, tw) => {
    for (const roll of ['+38', '38', '+(25-50)', '(25-50)']) {
      const en = `${roll}% of Armour also applies to ${type} Damage`;
      const source = en.replace('Armour', '[Armour]');
      expect(localizeStatLine(source, 'en', 'poe2')).toBe(en);
      for (const [locale, text] of [
        ['zh-CN', `${roll}% 的护甲同样作用于${cn}伤害`],
        ['zh-TW', `${roll}% 護甲也套用於${tw}傷害`],
      ] as const) {
        expect(localizeStatLine(source, locale, 'poe2')).toBe(text);
        expect(localizeStatLine(en, locale)).toBe(text);
        // Item imports resolve untagged ranges at the midpoint and omit a leading plus.
        expect(importItem(text)).toBe(`38% of Armour also applies to ${type} Damage`);
      }
    }
  });

  it.each(['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos'])(
    'round-trips %s damage gains and prevented damage without losing the subject or pool',
    type => {
      const lines = [
        ...['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos'].map(extra =>
          `Enemies in your Presence Gain 17% of their ${type} Damage as Extra ${extra} Damage`),
        ...['Life', 'Mana', 'Energy Shield'].map(pool => `7% of ${type} Damage prevented Recouped as ${pool}`),
      ];
      for (const locale of ['zh-CN', 'zh-TW'] as const) {
        const localized = lines.map(line => localizeStatLine(line, locale, 'poe2'));
        expect(localized.join('')).not.toMatch(/[a-z\[\]|]/i);
        expect(importItem(localized.join('\r\n'))).toBe(lines.join('\n'));
      }
    },
  );

  it('keeps legacy armour text readable and imports both Chinese client spellings', () => {
    const en = '38% of Armour also applies to Fire Damage';
    const legacy = '38%的護甲值也會套用至火焰傷害';
    expect(localizeStatLine(en, 'zh-TW', 'poe1')).toBe(legacy);
    expect(importItem(legacy)).toBe(en);
    expect(importItem('+38% [Armour|護甲]也套用於[FireDamage|火焰傷害]')).toBe(en);
    expect(importItem('獲得等同於10%物理傷害的額外火焰傷害')).toBe('Gain 10% of Physical Damage as Extra Fire Damage');
  });
});

describe('PoE 2 conditional stat wording shared with the passive tree', () => {
  it.each([
    ['30% increased Armour and Evasion Rating while Leeching', '在偷取期間，增加30%護甲值和閃避值'],
    ['80% increased Armour and Evasion Rating when on Low Life', '貧血狀態時，增加80%護甲值和閃避值'],
    ['30% increased Mana Regeneration Rate while Shocked', '被感電時，增加30%魔力回復率'],
    ['Allies in your Presence have 30% increased Glory generation', '處於你存在範圍中的友方增加30%生成的榮耀'],
    ['25% increased Attack Damage while Surrounded', '被包圍時，增加25%攻擊傷害'],
  ])('keeps the native subject and condition in %s', (en, tw) => {
    expect(localizeStatLine(en, 'zh-TW', 'poe2')).toBe(tw);
    expect(importItem(tw)).toBe(en);
    expect(importItem(localizeStatLine(en, 'zh-CN', 'poe2'))).toBe(en);
  });
});

describe('storm limit wording', () => {
  it.each(['风暴技能的上限 +2', '+2 風暴技能上限', '+2 to Limit of Storm Skills', '+2 to Storm Limit'])(
    'normalizes %s', line => expect(importItem(line)).toBe('+2 to Limit of Storm Skills'));
});

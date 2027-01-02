import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  POE2_JEWEL_SKILLS,
  hasOfficialItemTemplatesLoaded,
  localizeStatLine,
  normalizeStatLineToEn,
  normalizeStatLineToPoe2En,
} from './normalizer.js';
import { toSimplifiedZh, toTraditionalZh } from './traditional.js';
import { UI_MESSAGES } from './messages.js';

describe('Localized clipboard item modifiers', () => {
  it.each(['你自身无法用技能造成伤害', '你無法親自以技能造成傷害', '你自己发动的技能无法造成伤害'])(
    'normalizes the PoE 1 Ancestral Bond self restriction in %s', line => {
      const restriction = "You can't deal Damage with Skills yourself";
      expect(normalizeStatLineToEn(line, 'poe1')).toBe(restriction);
      expect(normalizeStatLineToEn(line, 'poe2')).not.toBe(restriction);
    },
  );

  it('keeps both clauses of the Traditional Chinese Ancestral Bond entry', () => {
    expect(normalizeStatLineToEn('你的技能不能造成傷害 +1 召喚圖騰的最大上限', 'poe1'))
      .toBe("You can't deal Damage with Skills yourself\n+1 to maximum number of Summoned Totems");
  });

  it.each([false, true])('normalizes PoE 1 Eldritch and other modifiers with the official pack loaded=%s', async loaded => {
    vi.resetModules();
    if (!loaded) vi.doMock('./officialItemTemplatesSource.js', () => ({ INITIAL_OFFICIAL_ITEM_TEMPLATES: [] }));
    try {
      const normalizer = await import('./normalizer.js');
      expect(normalizer.hasOfficialItemTemplatesLoaded()).toBe(loaded);
      const cases = [
        ['12% increased effect of Non-Curse Auras from your Skills',
          '光环效果提高 12%', '非诅咒类光环技能效果提高 12%', '非詛咒類光環技能效果增加 12%'],
        ['8% of Physical Damage from Hits taken as Fire Damage',
          '受到的物理伤害有 8% 转化为火焰伤害', '受到的物理傷害有 8% 轉化為火焰傷害',
          '受到击中物理伤害的 8% 视作火焰伤害'],
        ['6% increased Action Speed', '行动速度加快 6%', '增加6%行動速度'],
        ['+2% to maximum Fire Resistance', '火焰抗性上限 +2%', '最大火焰抗性+2%'],
        ['+2% to maximum Cold Resistance', '最大冰霜抗性提高 2%', '最大冰冷抗性+2%'],
        ['Inflict Fire Exposure on Hit, applying -12% to Fire Resistance',
          '击中时施加火焰曝露，适配 -12% 的火焰抗性', '擊中時施加火焰曝曬，使火焰抗性 -12%'],
        ['Inflict Cold Exposure on Hit, applying -12% to Cold Resistance',
          '击中时施加冰霜曝露，使冰霜抗性降低 12%', '擊中時造成冰冷曝曬，減少 12% 冰冷抗性'],
        ['15% chance to inflict Cold Exposure on Hit',
          '击中时有 15% 的几率施加冰霜曝露', '擊中時有 15% 的機率造成冰冷曝曬'],
        ['+14% chance to Suppress Spell Damage',
          '法术伤害压制几率 +14%', '+14% 機率壓抑法術傷害', '法術傷害壓抑機率+14%'],
        ['12% increased Mana Reservation Efficiency of Skills',
          '魔力保留效能提高 12%', '增加12%魔力保留效用'],
        ['35% increased Critical Strike Chance', '击中暴击率提高 35%', '擊中暴擊率增加 35%'],
      ] as const;
      for (const [en, ...localized] of cases) {
        for (const stat of localized) expect(normalizer.normalizeStatLineToEn(stat, 'poe1'), stat).toBe(en);
      }
    } finally {
      vi.doUnmock('./officialItemTemplatesSource.js');
      vi.resetModules();
    }
  });

  it.each([
    ['35% increased Critical Hit Chance', '击中暴击率提高 35%', '擊中暴擊機率增加 35%'],
    ['35% increased Critical Hit Chance', '该武器的暴击率提高 35%', '增加35%此武器的暴擊率'],
    ['35% increased Critical Hit Chance for Attacks', '攻击暴击率提高 35%', '攻擊暴擊率提高 35%'],
    ['35% increased Critical Hit Chance for Spells', '法术暴击率提高 35%', '法術暴擊率提高 35%'],
    ['+30 to maximum Runic Ward', '+30 符文结界', '最大符文守護+30'],
    ['+2 to Level of all Melee Skills', '所有近战技能等级 +2（渎灵）', '全部近戰技能的等級+2（瀆靈）'],
    ['15% increased Projectile Speed', '投射物速度提高 15%（增幅）', '增加15%投射物速度（鑲嵌物）'],
  ] as const)('normalizes PoE 2 item modifier %s from both Chinese locales', (en, cn, tw) => {
    for (const stat of [cn, tw]) {
      expect(normalizeStatLineToEn(stat, 'poe2'), stat).toBe(en);
      expect(normalizeStatLineToPoe2En(stat, { item: true }), stat).toBe(en);
    }
  });

  it('normalizes the different client spellings of the PoE 2 Reload Speed modifier', () => {
    for (const stat of ['装填速度提高 15%', '增加15%裝填速度']) {
      expect(normalizeStatLineToPoe2En(stat, { item: true }), stat).toMatch(/^15% increased Reload Speed$/i);
    }
  });
});

describe('Timeless Jewel seed and Devotion normalization', () => {
  it.each([
    ['poe1', '以马兹科特的名义用 4,000 名祭品之血浸染', 'Bathed in the blood of 4000 sacrificed in the name of Mazcotl'],
    ['poe1', '沐浴在以玛兹科托之名献祭的 4，000 人之血中', 'Bathed in the blood of 4000 sacrificed in the name of Mazcotl'],
    ['poe1', '获得阿寇亚麾下 14,500 名武士的领导权', 'Commanded leadership over 14500 warriors under Akoya'],
    ['poe1', '在克洛瓦麾下领导过 14，500 名勇士', 'Commanded leadership over 14500 warriors under Kiloava'],
    ['poe1', '在娜斯玛的阿卡拉中指派 4,000 名德卡拉的服务', 'Denoted service of 4000 dekhara in the akhara of Nasima'],
    ['poe1', '指派 4，000 名德卡拉在迪虚瑞特的阿卡拉中的服务', 'Denoted service of 4000 dekhara in the akhara of Deshret'],
    ['poe1', '荣耀雕像 4，000 来自神主维纳瑞斯 范围中的天赋被圣堂教团抑制。',
      'Carved to glorify 4000 new faithful converted by High Templar Venarius\nPassives in radius are Conquered by the Templars'],
    ['poe1', '赞美 4,000 名被神主多米纳斯转化的新信徒', 'Carved to glorify 4000 new faithful converted by High Templar Dominus'],
    ['poe1', '雕刻以赞颂神主阿瓦留斯转化的 4，000 名新信徒', 'Carved to glorify 4000 new faithful converted by High Templar Avarius'],
    ['poe1', '授予 160，000 枚纪念切特斯的金币 范围内的天赋被永恒帝国征服。',
      'Commissioned 160000 coins to commemorate Chitus\nPassives in radius are Conquered by the Eternal Empire'],
    ['poe1', '用 160,000 枚金币纪念卡迪罗', 'Commissioned 160000 coins to commemorate Cadiro'],
    ['poe2', '緬懷4,000個沃拉娜血脈值得歌頌的事蹟', 'Remembrancing 4000 songworthy deeds by the line of Vorana'],
    ['poe2', '赞颂以阿曼娜姆之名亵渎的 15,242 个灵魂', 'Glorifying the defilement of 15242 souls in tribute to Amanamu'],
    ['poe2', '以15，242個玷污的靈魂榮耀阿姆納姆之名', 'Glorifying the defilement of 15242 souls in tribute to Amanamu'],
    ['poe1', '征服 4,000 个受阿曼娜姆奴役的灵魂', 'Subjugating 4000 souls in the thrall of Amanamu'],
    ['poe1', '将 4，000 个灵魂绑定于护符匣以供养佐拉斯', 'Binding 4000 souls to phylacteries to sustain Zorath'],
    ['poe1', '赞颂以佐拉斯之名亵渎的 4,000 个灵魂', 'Glorifying the defilement of 4000 souls in tribute to Zorath'],
    ['poe1', '赞颂以索拉斯之名亵渎的 4，000 个灵魂', 'Glorifying the defilement of 4000 souls in tribute to Zorath'],
  ] as const)('normalizes %s seed line %s', (game, zh, en) => {
    expect(normalizeStatLineToEn(zh, game)).toBe(en);
  });

  const devotionLines = [
    ['4% increased Totem Damage per 10 Devotion', '图腾伤害按照每 10 点奉献提高 4%', '每 10 点奉献使图腾伤害提高 4%'],
    ['4% increased Brand Damage per 10 Devotion', '每 10 点奉献使烙印伤害提高 4%'],
    ['Channelling Skills deal 4% increased Damage per 10 Devotion', '每 10 点奉献使持续吟唱技能的伤害提高 4%'],
    ['4% increased Area Damage per 10 Devotion', '每 10 点奉献可使范围伤害提高 4%'],
    ['4% increased Elemental Damage per 10 Devotion', '每 10 点奉献使元素伤害提高 4%'],
    ['+2% to all Elemental Resistances per 10 Devotion', '每 10 点奉献 +2% 点所有元素抗性', '每 10 点奉献 2% 点所有元素抗性',
      '每 10 点奉献使所有元素抗性 +2%'],
    ['3% increased Effect of non-Damaging Ailments on Enemies per 10 Devotion', '每 10 点奉献使对敌人施加的非伤害异常状态效果提高 3%'],
    ['4% reduced Elemental Ailment Duration on you per 10 Devotion', '每 10 点奉献使自身受到的元素异常时间缩短 4%',
      '每 10 点奉献使你受到的元素异常状态持续时间延长 -4%'],
    ['4% reduced Duration of Curses on you per 10 Devotion', '每 10 点奉献使自身受到诅咒的持续时间缩短 4%',
      '每 10 点奉献使自身受到诅咒的持续时间延长 -4%', '每 10 点奉献使你受到的诅咒持续时间缩短 4%'],
    ['4% increased Duration of Curses on you per 10 Devotion', '每 10 点奉献使自身受到诅咒的持续时间延长 4%'],
    ['1% increased Minion Attack and Cast Speed per 10 Devotion', '每 10 点奉献使召唤生物攻击和施法速度加快 1%'],
    ['Minions have +60 to Accuracy Rating per 10 Devotion', '每 10 点奉献使召唤生物的命中值 +60', '每 10 点奉献使召唤生物的命中值 60'],
    ['Regenerate 0.6 Mana per Second per 10 Devotion', '每 10 奉献使你每秒再生 0.6 魔力', '每 10 点奉献使你每秒再生 0.6 点魔力',
      '每 10 点奉献使你每秒回复 0.6 点魔力'],
    ['1% reduced Mana Cost of Skills per 10 Devotion', '每 10 点奉献都使技能魔力消耗降低 1%', '每 10 点奉献使技能魔力消耗降低 1%'],
    ['3% increased Mana Cost Efficiency per 10 Devotion', '每 10 点奉献使魔力消耗效能提高 3%', '每 10 点奉献使魔力消耗效率提高 3%'],
    ['1% increased effect of Non-Curse Auras per 10 Devotion', '每 10 点奉献使非诅咒类光环效果提高 1%'],
    ['3% increased Defences from Equipped Shield per 10 Devotion', '每 10 点奉献使盾牌获取的防御提高 3%'],
  ] as const;

  it.each([false, true])('normalizes Tencent Militant Faith with official templates loaded=%s', async loaded => {
    vi.resetModules();
    if (!loaded) vi.doMock('./officialItemTemplatesSource.js', () => ({ INITIAL_OFFICIAL_ITEM_TEMPLATES: [] }));
    try {
      const normalizer = await import('./normalizer.js');
      expect(normalizer.hasOfficialItemTemplatesLoaded()).toBe(loaded);
      for (const [en, ...variants] of devotionLines) {
        for (const zh of variants) {
          expect(normalizer.normalizeStatLineToEn(zh, 'poe1'), zh).toBe(en);
          const withoutMeasureWord = zh.replace('点奉献', '奉献');
          expect(normalizer.normalizeStatLineToEn(withoutMeasureWord, 'poe1'), withoutMeasureWord).toBe(en);
        }
      }
    } finally {
      vi.doUnmock('./officialItemTemplatesSource.js');
      vi.resetModules();
    }
  });
});

describe('PoE 2 1.0 passive stat copy', () => {
  it.each([
    ['Gain 1 Satiated each second while standing on Blood Ground',
      '站在鲜血地面上时，每秒获得 1 层饱足', '站在鮮血地面上時，每秒獲得 1 層飽足'],
    ['You have Onslaught while at maximum Satiated',
      '饱足达到上限时，你获得猛攻', '飽足達到上限時，你獲得猛攻'],
    ["8% increased Skill Effect Duration per Enemy you've Frozen in the past 8 seconds, up to 40%",
      '过去 8 秒内每冰冻一名敌人，技能效果持续时间延长 8%，最多延长 40%', '過去 8 秒內每冰凍一名敵人，技能效果持續時間延長 8%，最多延長 40%'],
    ['1% increased Chaos Damage over Time per 1% Capped Chaos Resistance',
      '每有 1% 有效混沌抗性，混沌持续伤害提高 1%', '每有 1% 有效混沌抗性，混沌持續傷害增加 1%'],
    ['Every five Rage also grants you 2% increased Minion Attack Speed',
      '每五点怒火还会使召唤生物的攻击速度提高 2%', '每五點盛怒還使你的召喚物增加 2% 攻擊速度'],
    ['Eat a Soul when you Hit an enemy with an Open Weakness',
      '击中弱点暴露的敌人时，吞噬一个灵魂', '擊中有暴露破綻的敵人時，吞噬一個靈魂'],
    ['Eat a Soul when you Hit a Unique Enemy, no more than once every 0.5 seconds',
      '击中传奇敌人时吞噬一个灵魂，每0.5秒最多触发一次', '當你擊中傳奇敵人吞噬1個靈魂，每0.5秒不超過1次'],
  ])('round-trips %s in both Chinese locales', (en, cn, tw) => {
    expect(localizeStatLine(en, 'en', 'poe2')).toBe(en);
    for (const [locale, text] of [['zh-CN', cn], ['zh-TW', tw]] as const) {
      expect(localizeStatLine(en, locale, 'poe2')).toBe(text);
      expect(normalizeStatLineToPoe2En(text, { target: 'import' })).toBe(en);
      expect(normalizeStatLineToPoe2En(text, { target: 'export' })).toBe(en);
    }
  });
});

describe('PoE 1 defensive item modifiers', () => {
  const modifiers = [
    ['40% of Life loss from Damage taken occurs over 4 seconds instead',
      '伤害造成的 40% 生命损失改为在 4 秒内扣除', '傷害造成的 40% 生命損失改為在 4 秒內扣除'],
    ['15% of Armour also applies to Chaos Damage taken from Hits',
      '护甲值的 15% 也套用至承受的混沌击中伤害', '護甲值的 15% 也套用至承受的混沌擊中傷害'],
    ['Gain additional Elemental Damage Reduction equal to half your Chaos Resistance',
      '获得等同于你混沌抗性一半的额外元素伤害减免', '獲得等同於你一半混沌抗性的額外元素傷害減免'],
    ['Maximum Endurance, Frenzy and Power Charges is 0',
      '耐力球、狂怒球和暴击球上限为 0', '耐力球、狂怒球和暴擊球上限為 0'],
    ['Maximum Damage Reduction for any Damage Type is 75%',
      '任何伤害类型的伤害减免上限为 75%', '任何傷害類型的傷害減免上限為 75%'],
    ['Maximum Damage Reduction for any Damage Type is 90%',
      '任何伤害类型的伤害减免上限为 90%', '任何傷害類型的傷害減免上限為 90%'],
    ['Damage taken from Unblocked hits always bypasses Energy Shield',
      '未格挡的击中伤害总是穿透能量护盾', '未格擋的擊中傷害總是穿透能量護盾'],
    ['Damage taken from Blocked Hits cannot bypass Energy Shield',
      '被格挡的击中伤害无法穿透能量护盾', '被格擋的擊中傷害無法穿透能量護盾'],
    ['Strength provides no bonus to Maximum Life', '力量不对最大生命提供加成', '力量不再提供最大生命加成'],
  ] as const;

  it.each([
    ['獲得等同於你混沌抗性一半的額外元素傷害減免', 'Gain additional Elemental Damage Reduction equal to half your Chaos Resistance'],
    ['最大耐力球、狂怒球和暴击球数量为 0', 'Maximum Endurance, Frenzy and Power Charges is 0'],
    ['最大耐力球、狂怒球與暴擊球為 0', 'Maximum Endurance, Frenzy and Power Charges is 0'],
  ])('accepts pasted Eternal Damnation wording %s', (text, en) => {
    expect(normalizeStatLineToEn(text, 'poe1')).toBe(en);
  });

  it.each([false, true])('round-trips both locales with the official item catalog loaded=%s', async loaded => {
    vi.resetModules();
    if (!loaded) vi.doMock('./officialItemTemplatesSource.js', () => ({ INITIAL_OFFICIAL_ITEM_TEMPLATES: [] }));
    try {
      const normalizer = await import('./normalizer.js');
      expect(normalizer.hasOfficialItemTemplatesLoaded()).toBe(loaded);
      for (const [en, cn, tw] of modifiers) {
        for (const [locale, expected] of [['zh-CN', cn], ['zh-TW', tw]] as const) {
          const localized = normalizer.localizeStatLine(en, locale, 'poe1');
          expect(localized).toBe(expected);
          expect(localized).not.toMatch(/[a-z]/i);
          expect(normalizer.normalizeStatLineToEn(localized, 'poe1')).toBe(en);
        }
      }
    } finally {
      vi.doUnmock('./officialItemTemplatesSource.js');
      vi.resetModules();
    }
  });
});

describe('Time-Lost jewel clipboard and display', () => {
  it.each([
    ['范围内的小型天赋效果提高 24 (16-24)% — 数值不可调整', '24% increased Effect of Small Passive Skills in Radius'],
    ['範圍內小型天賦的效果增加 24% - 數值不可調整', '24% increased Effect of Small Passive Skills in Radius'],
    ['范围内的小型天赋效果降低 25%', '25% reduced Effect of Small Passive Skills in Radius'],
    ['範圍內的小型天賦效果減少 25%', '25% reduced Effect of Small Passive Skills in Radius'],
    ['范围内的核心天赋效果提高 24%', '24% increased Effect of Notable Passive Skills in Radius'],
    ['範圍內核心天賦效果增加 24%', '24% increased Effect of Notable Passive Skills in Radius'],
    ['范围内核心天赋效果减少 25%', '25% reduced Effect of Notable Passive Skills in Radius'],
    ['範圍內的核心天賦效果降低 25%', '25% reduced Effect of Notable Passive Skills in Radius'],
  ])('round-trips %s in both Chinese locales', (raw, en) => {
    expect(normalizeStatLineToPoe2En(raw)).toBe(en);
    expect(normalizeStatLineToPoe2En(en + ' — Unscalable Value')).toBe(en);
    for (const locale of ['zh-CN', 'zh-TW'] as const) {
      const text = localizeStatLine(en, locale, 'poe2');
      expect(text).not.toMatch(/[A-Za-z]/);
      expect(normalizeStatLineToPoe2En(text)).toBe(en);
    }
  });

  it.each([
    ['-12 (-15--10)%', '-12%'],
    ['1.5 (1-2)%', '1.5%'],
    ['+15 (10-20) (Tier 1)', '+15 (Tier 1)'],
    ['Adds 10 (8-12) to 20 (18-24) Fire Damage', 'Adds 10 to 20 Fire Damage'],
    ['(16-24)% increased Damage', '20% increased Damage'],
  ])('keeps rolls before interpolation in %s', (raw, result) => {
    expect(normalizeStatLineToPoe2En(raw)).toBe(result);
  });

  it.each(['zh-CN', 'zh-TW'] as const)('localizes radius upgrades, 1.0 and Desecrated grants in %s', locale => {
    const lines = [
      'Upgrades Radius to Medium',
      'Upgrades Radius to Large',
      'Notable Passive Skills in Radius also grant 4% increased Critical Hit Chance with Daggers',
      'Small Passive Skills in Radius also grant 1% increased Damage with Daggers',
      'Notable Passive Skills in Radius also grant 1% increased Attack Speed with Daggers',
      'Notable Passive Skills in Radius also grant 5% faster start of Energy Shield Recharge',
      'Notable Passive Skills in Radius also grant +6% Surpassing chance to Pierce a target',
      'Small Passive Skills in Radius also grant Add 1% of maximum Energy Shield to your Stun Threshold',
      'Small Passive Skills in Radius also grant Add 1% of maximum Energy Shield to your Ailment Threshold',
      'Small Passive Skills in Radius also grant 1% increased Damage with Swords',
      'Notable Passive Skills in Radius also grant 1% increased Attack Speed with Swords',
      'Small Passive Skills in Radius also grant 1% increased Trap Damage',
      'Small Passive Skills in Radius also grant 2% increased Damage with Ambushing Skills',
      'Notable Passive Skills in Radius also grant 3% increased Cooldown Recovery Rate for throwing Traps',
      'Small Passive Skills in Radius also grant 2% increased Impale Magnitude',
      'Notable Passive Skills in Radius also grant 3% Surpassing chance to extract an additional Impale',
      'Small Passive Skills in Radius also grant Shades have 2% increased maximum Life',
      'Small Passive Skills in Radius also grant 2% increased Shade duration',
      'Notable Passive Skills in Radius also grant Hazards have 3% Surpassing Chance to Rearm',
      'Small Passive Skills in Radius also grant Fragment Skills deal 2% increased Damage',
      'Notable Passive Skills in Radius also grant Sand Disks have 3% increased Area of Effect',
      'Notable Passive Skills in Radius also grant 3% increased Sand Disk Travel Distance',
      'Notable Passive Skills in Radius also grant 3% Surpassing Chance to create an additional Fissure',
      'Notable Passive Skills in Radius also grant 1% of Damage taken Recouped as Life',
      'Notable Passive Skills in Radius also grant 1% of Damage taken Recouped as Mana',
      'Notable Passive Skills in Radius also grant 1% increased maximum Mana',
      'Notable Passive Skills in Radius also grant 1% increased maximum Life',
      'Notable Passive Skills in Radius also grant 2% increased Global Armour, Evasion and Energy Shield',
      'Notable Passive Skills in Radius also grant 1% of Damage is taken from Mana before Life',
      'Notable Passive Skills in Radius also grant Regenerate 0.1% of maximum Life per second',
      'Notable Passive Skills in Radius also grant 2% increased Mana Cost Efficiency',
      'Notable Passive Skills in Radius also grant Hits have 3% reduced Critical Hit Chance against you',
      'Notable Passive Skills in Radius also grant Mana Flasks gain 0.1 charges per Second',
      'Notable Passive Skills in Radius also grant Life Flasks gain 0.1 charges per Second',
      'Notable Passive Skills in Radius also grant Charms gain 0.1 charges per Second',
    ];
    for (const en of lines) {
      const text = localizeStatLine(en, locale, 'poe2');
      expect(text, en).not.toMatch(/[A-Za-z\[\]|]/);
      expect(text.match(/\d+(?:\.\d+)?/g), en).toEqual(en.match(/\d+(?:\.\d+)?/g));
    }
  });
});

const officialPassiveNames = [
  ['Trarthan Ingenuity', '特拉特斯匠心', '塔萨奇巧'],
  ['Arcane Archery', '奥法箭术', '奥术箭术'],
  ['Withering Disintegration', '枯萎崩解', '凋零崩解'],
  ["Zealot's Oath", '狂热誓言', '狂热者誓言'],
  ['Vaal Pact', '瓦尔冥约', '瓦尔契约'],
  ['Crushing Fear', '碾碎恐惧', '恐惧碾压'],
  ["Kelari's Judgement", '凯拉里之审判', '凯拉莉的审判'],
  ['Pyromantic Pact', '纵火之契', '火卜契约'],
  ["Ruzhan's Gambit", '鲁詹之布局', '鲁赞的奇计'],
] as const;

describe('Rite of Passage Azmeri Spirit localization', () => {
  it.each([
    ['Owl', '猫头鹰', '貓頭鷹'], ['Serpent', '巨蛇', '巨蛇'], ['Primate', '狂猿', '狂猿'],
    ['Bear', '巨熊', '巨熊'], ['Boar', '野猪', '野豬'], ['Ox', '蛮牛', '蠻牛'],
    ['Wolf', '恶狼', '惡狼'], ['Stag', '雄鹿', '雄鹿'], ['Cat', '灵猫', '靈貓'],
  ])('localizes and reverse-normalizes the %s in CN and TW item text', (animal, cn, tw) => {
    for (const duration of [10, 15, 20]) {
      const en = `Possessed by Spirit Of The ${animal} for ${duration} seconds on use`;
      const zh = `使用时被${cn}之灵附身 ${duration} 秒`;
      const zhTw = `使用時被${tw}之靈附身 ${duration} 秒`;
      expect(localizeStatLine(en, 'en', 'poe2')).toBe(en);
      expect(localizeStatLine(en, 'zh-CN', 'poe2')).toBe(zh);
      expect(localizeStatLine(en, 'zh-TW', 'poe2')).toBe(zhTw);
      expect(normalizeStatLineToEn(zh, 'poe2')).toBe(en);
      expect(normalizeStatLineToEn(zhTw, 'poe2')).toBe(en);
    }
  });

  it.each([['枭', 'Owl'], ['蛇', 'Serpent'], ['头狼', 'Wolf'], ['豹', 'Cat']])(
    'preserves legacy %s paste aliases with the canonical PoB2 modifier', (alias, animal) => {
      expect(normalizeStatLineToEn(`使用时被${alias}之灵附身 15 秒`, 'poe2'))
        .toBe(`Possessed by Spirit Of The ${animal} for 15 seconds on use`);
    },
  );
});

describe('PoE 2 Tencent CN nouns and legacy clipboard aliases', () => {
  it.each(officialPassiveNames)('localizes %s officially and imports both CN spellings', (en, cn, legacy) => {
    expect(localizeStatLine(`Allocates ${en}`, 'zh-CN', 'poe2')).toBe(`配置 ${cn}`);
    for (const alias of [cn, legacy]) {
      for (const prefix of ['配置 ', '分配 ', '已配置 ', '涂油：']) {
        expect(normalizeStatLineToEn(prefix + alias, 'poe2')).toBe(`Allocates ${en}`);
      }
    }
    const fromNothing = `Passives in radius of ${en} can be Allocated without being connected to your tree`;
    // Only keystones may be referenced by From Nothing or occur as bare modifiers.
    if (officialPassiveNames.slice(0, 5).some(([name]) => name === en)) {
      expect(localizeStatLine(en, 'zh-CN', 'poe2')).toBe(cn);
      expect(localizeStatLine(fromNothing, 'zh-CN', 'poe2')).toBe(`${cn}范围内的天赋无需连接天赋树即可配置`);
      for (const alias of [cn, legacy]) {
        expect(normalizeStatLineToEn(alias, 'poe2')).toBe(en);
        expect(normalizeStatLineToEn(`${alias}范围内的天赋无需连接天赋树即可配置`, 'poe2')).toBe(fromNothing);
      }
    }
    expect(localizeStatLine(`Allocates ${en}`, 'zh-CN', 'poe1')).toBe(`配置 ${legacy}`);
  });

  it.each([
    ['Monk', '行者', '武僧', '僧侶'], ['Shadow', '暗影', '暗影刺客', '暗影刺客'],
    ['Chronomancer', '塑时术师', '时空法师', '時空幻術師'], ['Disciple of Varashta', '瓦拉煞的门徒', '瓦拉什塔门徒', '瓦拉什塔門徒'],
    ['Martial Artist', '武圣', '武术家', '武聖'], ['Acolyte of Chayula', '夏乌拉追随者', '夏乌拉侍僧', '夏烏拉侍僧'],
    ['Smith of Kitava', '奇塔弗匠师', '奇塔弗铁匠', '奇塔弗工匠'], ['Gemling Legionnaire', '古灵使徒斗士', '宝石军团', '古靈軍團'],
    ['Infernalist', '驱炎使', '炼狱师', '獄火師'], ['Blood Mage', '命源法师', '血法师', '血法師'],
    ['Ritualist', '仪祭师', '仪式师', '儀式行者'], ['Infiltrator', '潜行者', '潜行者', '潛入者'],
    ['Flesh Crucible', '血肉玄炉', '血肉熔炉', '血肉熔爐'], ['Heart of the Well', '泉井之心', '深井之心', '井之心'],
    ['From Nothing', '无根之源', '无根之源', '無中生有'], ['Megalomaniac', '妄想症', '妄想症', '妄想症'],
    ['Controlled Metamorphosis', '可控变形', '可控变形', '受控的蛻變'], ['Prism of Belief', '信念的棱镜', '信念的棱镜', '信仰稜鏡'],
    ['Sandstorm Visage', '禁域面容', '禁域面容', '沙暴面容'], ['Forbidden Gaze', '荆棘凝视', '荆棘凝视', '禁忌凝視'],
    ['Guiding Palm', '指引之掌', '指引之掌', '引導之掌'],
  ])('uses official %s in PoE 2 CN and TW namespaces while keeping PoE 1 isolated', (en, cn, legacy, tw) => {
    expect(localizeStatLine(en!, 'zh-CN', 'poe2')).toBe(cn);
    expect(localizeStatLine(en!, 'zh-TW', 'poe2')).toBe(tw);
    for (const alias of [cn, legacy, tw]) expect(normalizeStatLineToEn(alias!, 'poe2')).toBe(en);
    expect(localizeStatLine(en!, 'zh-CN', 'poe1')).toBe(en);
    expect(localizeStatLine(en!, 'zh-TW', 'poe1')).toBe(en);
  });

  it('uses official class requirements and starting points while importing old class names', () => {
    for (const [en, cn, legacy, tw] of [
      ['Monk', '行者', '武僧', '僧侶'],
      ['Shadow', '暗影', '暗影刺客', '暗影刺客'],
      ['Huntress', '女猎手', '女猎手', '女獵人'],
    ]) {
      expect(localizeStatLine(`Requires Class ${en}`, 'zh-CN', 'poe2')).toBe(`限定${cn}职业`);
      expect(localizeStatLine(`Requires Class ${en}`, 'zh-TW', 'poe2')).toBe(`限定${tw}職業`);
      for (const alias of [cn, legacy]) expect(normalizeStatLineToEn(`限定${alias}职业`, 'poe2')).toBe(`Requires Class ${en}`);
      expect(normalizeStatLineToEn(`限定${tw}職業`, 'poe2')).toBe(`Requires Class ${en}`);
      for (const wording of ['Passives', 'Passive Skills']) {
        expect(localizeStatLine(`Can Allocate ${wording} from the ${en}'s starting point`, 'zh-CN', 'poe2'))
          .toBe(`可以从${cn}的起点配置天赋${wording === 'Passive Skills' ? '技能' : ''}`);
      }
    }
  });
});

describe('PoE 2 1.0 rune and keystone localization', () => {
  const names = [
    'Ancient Rune of Extraction', 'Ancient Rune of Blades', 'Ancient Rune of Mechanism', 'Rune of Liberation',
    'Legacy of Horns of Brynden', 'Legacy of Mjölner', 'Legacy of Eyes of the Runefather',
    "Legacy of Winter's Bite", 'Legacy of Shiversting', 'Legacy of Greentusk', 'Legacy of Bluetongue',
    'Legacy of Redbeak', 'Legacy of Aegis Aurora', 'Legacy of The Fallen Formation',
    "Legacy of Seske's Spoon", "Legacy of Ervig's Cane", 'Legacy of Gatecrasher',
  ];
  const runes = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'apps/web/public/data/poe2-runes.json'), 'utf8')).runes;
  const lines = names.flatMap(name => Object.values(runes[name] as Record<string, { lines: string[]; bonded: string[] }>)
    .flatMap(entry => [...entry.lines, ...entry.bonded]));

  it.each([false, true])('localizes all 57 rune slot entries (39 unique) with official templates registered=%s', async registered => {
    vi.resetModules();
    vi.doMock('./officialItemTemplatesSource.js', () => ({ INITIAL_OFFICIAL_ITEM_TEMPLATES: [] }));
    try {
      const normalizer = await import('./normalizer.js');
      expect(normalizer.hasOfficialItemTemplatesLoaded()).toBe(false);
      if (registered) normalizer.registerOfficialItemTemplates(JSON.parse(fs.readFileSync(
        path.resolve(process.cwd(), 'apps/web/public/data/i18n-item-templates.json'), 'utf8')));
      expect(lines).toHaveLength(57);
      expect(new Set(lines).size).toBe(39);
      for (const line of lines) for (const locale of ['zh-CN', 'zh-TW'] as const) {
        const translated = normalizer.localizeStatLine(line, locale);
        expect.soft(translated, `${line} / ${locale}`).not.toMatch(/[a-z]+/i);
        expect.soft(translated).toMatch(/[\u3400-\u9fff]/);
        const reversed = normalizer.normalizeStatLineToEn(translated, 'poe2');
        expect.soft(reversed, translated).not.toMatch(/[\u3400-\u9fff]/);
      }
    } finally {
      vi.doUnmock('./officialItemTemplatesSource.js');
      vi.resetModules();
    }
  });

  it.each([
    ['Embrace the Night', '拥抱黑夜', '擁抱黑夜'], ['Indomitable Will', '不屈意志', '不屈意志'],
    ['Emergency Aid', '紧急救护', '緊急救護'], ['Trarthan Ingenuity', '特拉特斯匠心', '塔薩奇巧'],
    ['Arcane Archery', '奥法箭术', '奧術箭術'], ['Withering Disintegration', '枯萎崩解', '凋零崩解'],
  ])('round trips the 1.0 keystone %s', (en, cn, tw) => {
    for (const [locale, name] of [['zh-CN', cn], ['zh-TW', tw]] as const) {
      const localized = localizeStatLine(`Allocates ${en}`, locale);
      expect(localized).toContain(name!);
      expect(normalizeStatLineToEn(localized, 'poe2')).toBe(`Allocates ${en}`);
    }
  });

  it.each([
    ['Parried Debuff lasts for an additional +2 seconds', '被招架减益额外持续 +2 秒', '受招架減益會額外 +2 秒持續時間'],
    ['Banner Skills have 15% increased Aura Magnitude', '战旗技能的光环强度提高 15%', '鬥旗技能增加 15% 光環幅度'],
    ['Cannot be Light Stunned while Channelling', '吟唱时无法被轻度晕眩', '引導期間無法被輕微暈眩'],
    ['20% increased Movement Speed Penalty while Readied', '移动时使用预备姿态的移动速度惩罚提高 20%', '增加 20% 在準備姿態下移動的移動速度懲罰'],
  ])('retains native wording for the rune variant %s', (en, cn, tw) => {
    expect(localizeStatLine(en!, 'zh-CN')).toBe(cn);
    expect(localizeStatLine(en!, 'zh-TW')).toBe(tw);
    expect(normalizeStatLineToEn(cn!, 'poe2')).toBe(normalizeStatLineToEn(tw!, 'poe2'));
  });

  it.each([
    ['制裁者外衣', '制裁者外衣'], ['盾牌投掷', '盾牌投擲'], ['束缚幽魂', '束縛幽魂'],
    ['唤醒躯壳', '喚醒軀殼'], ['编笼陷阱', '編籠陷阱'],
  ])('converts 1.0 naming %s / %s', (cn, tw) => {
    expect(toTraditionalZh(cn!)).toBe(tw);
    expect(toSimplifiedZh(tw!)).toBe(cn);
  });
});

describe('PoE 2 special jewels trilingual modifier regressions', () => {
  function roundTrip(en: string) {
    expect(localizeStatLine(en, 'en')).toBe(en);
    for (const locale of ['zh-CN', 'zh-TW'] as const) {
      const localized = localizeStatLine(en, locale);
      expect(localized, `${en}/${locale}`).toMatch(/[\u3400-\u9fff]/);
      expect(localized, `${en}/${locale}`).not.toMatch(/[a-z]/i);
      expect(normalizeStatLineToEn(localized, 'poe2'), `${en}/${localized}`).toBe(en);
    }
  }

  it('preserves The Adorned canonical sentence and both split lines', () => {
    const en = '100% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels';
    for (const zh of [
      '含有被腐化的魔法珠宝的珠宝插槽天赋效果提高 100%',
      '含有腐化魔法珠宝的 珠宝插槽天赋效果提高 100%',
      '含有已污染魔法珠宝的珠宝插槽天赋效果增加100%',
      '鑲嵌已汙染魔法珠寶的珠寶插槽天賦效果增加 100%',
    ]) expect(normalizeStatLineToEn(zh)).toBe(en);
    roundTrip(en);
    roundTrip('100% increased Effect of Jewel Socket Passive Skills');
    roundTrip('containing Corrupted Magic Jewels');
  });

  it.each([
    ['Very Small', '极小型环', '極小型環', '极小环', '极小型范围'],
    ['Small', '小型环', '小型環', '小环', '小圈'],
    ['Medium-Small', '中小型环', '中小型環', '中小环'],
    ['Medium', '中型环', '中型環', '中环', '中圈'],
    ['Medium-Large', '中大型环', '中大型環', '中大环'],
    ['Large', '大型环', '大型環', '大环', '大圈'],
    ['Very Large', '极大型环', '極大型環', '非常大型环', '特大圈'],
    ['Massive', '巨型环', '巨型環', '巨大环'],
  ])('supports Controlled Metamorphosis %s and all client aliases', (size, cn, tw, ...aliases) => {
    const en = `Only affects Passives in ${size} Ring`;
    expect(localizeStatLine(en, 'zh-CN')).toBe(`仅影响${cn}内的天赋`);
    expect(localizeStatLine(en, 'zh-TW')).toBe(`僅影響${tw}內的天賦`);
    roundTrip(en);
    for (const name of [cn!, ...aliases]) {
      for (const line of [`只影响${name}内的天赋`, `仅影响${name}内的天赋`, `仅影响范围：${name}`]) {
        expect(normalizeStatLineToEn(line)).toBe(en);
      }
    }
  });

  it('normalizes every Grand Spectrum counter and keeps idiomatic stat order', () => {
    for (const counter of ['块', '颗', '个', '顆', '塊']) {
      for (const socketed of ['', '镶嵌的', '已镶嵌的']) {
        for (const [stat, en] of [
          ['最大生命提高', '2% increased Maximum Life per socketed Grand Spectrum'],
          ['生命上限提高', '2% increased Maximum Life per socketed Grand Spectrum'],
          ['精魂提高', '2% increased Spirit per socketed Grand Spectrum'],
          ['所有元素抗性 +', '+2% to all Elemental Resistances per socketed Grand Spectrum'],
          ['全部元素抗性 +', '+2% to all Elemental Resistances per socketed Grand Spectrum'],
        ]) expect(normalizeStatLineToEn(`每${counter}${socketed}聚光之石使${stat}2%`)).toBe(en);
      }
    }
    for (const en of ['2% increased Maximum Life per socketed Grand Spectrum', '2% increased Spirit per socketed Grand Spectrum', '+2% to all Elemental Resistances per socketed Grand Spectrum']) roundTrip(en);
    expect(localizeStatLine('2% increased Maximum Life per socketed Grand Spectrum', 'zh-TW')).toBe('每顆鑲嵌的聚光之石使最大生命增加 2%');
  });

  it('supports Voices, timeless conquests and Tribute conditions', () => {
    for (const evil of ['恶劣', '邪恶', '惡劣']) {
      for (const particle of ['', '之']) expect(normalizeStatLineToEn(`配置 3 个${evil}${particle}珠宝插槽`)).toBe('Allocates 3 Sinister Jewel sockets');
    }
    roundTrip('Allocates 3 Sinister Jewel sockets');
    for (const name of ['卡古兰', '卡古尔', '卡古爾']) expect(normalizeStatLineToEn(`范围内的天赋被${name}征服`)).toBe('Passives in radius are Conquered by the Kalguur');
    roundTrip('Passives in radius are Conquered by the Kalguur');
    for (const attr of ['Strength', 'Dexterity', 'Intelligence']) roundTrip(`Gain no inherent bonus from ${attr}`);
    roundTrip('while you have at least 20 Tribute');
    roundTrip('10% increased Armour while you have at least 20 Tribute');
  });

  it('recursively normalizes Against the Darkness and Time-Lost per-node grants', () => {
    for (const kind of ['核心', '显赫', '显著', '顯著', '小', '小型']) {
      for (const grant of ['还会赋予', '还会使', '同时提供', '还提供', '也會賦予', '也會使', '同時提供']) {
        const en = `${kind.startsWith('小') ? 'Small' : 'Notable'} Passive Skills in Radius also grant +10 to maximum Life`;
        expect(normalizeStatLineToEn(`范围内的${kind}天赋${grant} 最大生命 +10`, 'poe2')).toBe(en);
      }
    }
    for (const kind of ['Notable', 'Small']) {
      roundTrip(`${kind} Passive Skills in Radius also grant +10 to maximum Life`);
      roundTrip(`40% increased Effect of ${kind} Passive Skills in Radius`);
    }
    expect(normalizeStatLineToEn('范围内的核心天赋效果提高 40%', 'poe1')).toBe('40% increased Effect of Notable Passive Skills in Radius');
    roundTrip('Non-Unique Time-Lost Jewels have 40% increased radius');
  });

  it.each([
    ['范围内小型天赋还会使匕首伤害提高 10%', 'Small Passive Skills in Radius also grant 10% increased Damage with Daggers'],
    ['範圍內小型天賦還會使匕首傷害提高 10%', 'Small Passive Skills in Radius also grant 10% increased Damage with Daggers'],
    ['范围内小型天赋还会使匕首伤害提高 10%（亵渎）', 'Small Passive Skills in Radius also grant 10% increased Damage with Daggers'],
    ['范围内核心天赋还会使技能效果持续时间延长 12%', 'Notable Passive Skills in Radius also grant 12% increased Skill Effect Duration'],
    ['範圍內核心天賦還會使技能效果持續時間延長 12%', 'Notable Passive Skills in Radius also grant 12% increased Skill Effect Duration'],
    ['范围内核心天赋还会使技能效果持续时间延长 12%（工艺）', 'Notable Passive Skills in Radius also grant 12% increased Skill Effect Duration'],
    ['范围内小型天赋还会使战矛伤害提高 11%', 'Small Passive Skills in Radius also grant 11% increased Damage with Spears'],
    ['範圍內核心天賦還會使戰弩傷害提高 14%', 'Notable Passive Skills in Radius also grant 14% increased Damage with Crossbows'],
    ['范围内小型天赋还会使技能效果持续时间延长 6%', 'Small Passive Skills in Radius also grant 6% increased Skill Effect Duration'],
    ['範圍內核心天賦還會使物理傷害提高 15%', 'Notable Passive Skills in Radius also grant 15% increased Physical Damage'],
    ['范围内小型天赋还会使伤害提高 8%', 'Small Passive Skills in Radius also grant 8% increased Damage'],
  ])('normalizes Time-Lost trade radius modifier %s', (line, expected) => {
    expect(normalizeStatLineToEn(line, 'poe2')).toBe(expected);
  });

  it.each(['（亵渎）', '（褻瀆）', '（褻渎）', '(desecrated)', '(crafted)', '（工艺）', '（工藝）', '（附魔）', '（分裂）'])
    ('strips modifier source suffix %s before translating', suffix => {
      expect(normalizeStatLineToEn(`匕首伤害提高 10%${suffix}`, 'poe2')).toBe('10% increased Damage with Daggers');
      expect(normalizeStatLineToEn(`10% increased Damage with Daggers${suffix}`, 'poe2')).toBe('10% increased Damage with Daggers');
      expect(normalizeStatLineToEn(`範圍內小型天賦還會使匕首傷害提高 10%${suffix}`, 'poe2')).toBe('Small Passive Skills in Radius also grant 10% increased Damage with Daggers');
    });

  it('covers every From Nothing and Flesh Crucible keystone using the 0_5 tree', () => {
    const tree = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'apps/web/public/data/poe2-tree-0_5.json'), 'utf8'));
    const tw = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'apps/web/public/data/poe2-i18n-zh-TW.json'), 'utf8'));
    const keystones = tree.nodes.filter((node: { k: string }) => node.k === 'K');
    expect(keystones).toHaveLength(33);
    for (const node of keystones) {
      expect(normalizeStatLineToEn(node.zh, 'poe2')).toBe(node.en);
      expect(normalizeStatLineToEn(tw.nodes[String(node.id)], 'poe2')).toBe(node.en);
      expect(localizeStatLine(node.en, 'zh-TW')).toBe(tw.nodes[String(node.id)]);
      roundTrip(node.en);
      roundTrip(`Passives in radius of ${node.en} can be Allocated without being connected to your tree`);
      expect(normalizeStatLineToEn(`在${node.zh}范围内的天赋可以在未连接天赋树的情况下配置`, 'poe2')).toBe(`Passives in radius of ${node.en} can be Allocated without being connected to your tree`);
    }
    expect(normalizeStatLineToEn('混沌接种', 'poe2')).toBe('Chaos Inoculation');
    expect(normalizeStatLineToEn('混沌接種', 'poe2')).toBe('Chaos Inoculation');
    expect(normalizeStatLineToEn('巨人之血提高 10%', 'poe2')).not.toBe("Giant's Blood");
    // PoE 1 uses the same Chinese label for a different mechanic.
    expect(normalizeStatLineToEn('心灵升华', 'poe1')).toBe('Transfiguration of Mind');
    roundTrip('15% less Spirit');
    roundTrip('15% more Spirit');
  });

  it('covers every active Prism of Belief skill, excluding support gems', () => {
    const data = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'apps/web/public/data/poe2-gems.json'), 'utf8'));
    const active = data.gems.filter((gem: { cat: string }) => gem.cat === 'active');
    expect(active.length).toBeGreaterThan(400);
    for (const gem of active) {
      const en = `+3 to Level of all ${gem.en} Skills`;
      const cn = gem.zh ?? ({ Bloodbarrier: '鲜血屏障', Thorns: '荆棘' } as Record<string, string>)[gem.en];
      expect(normalizeStatLineToEn(`所有【${cn}】技能的等级 +3`, 'poe2')).toBe(en);
      roundTrip(en);
    }
    expect(localizeStatLine('+1 to Level of all Conduit Skills', 'zh-CN')).toBe('所有【能量连接】技能等级 +1');
    expect(localizeStatLine('+1 to Level of all Conduit Skills', 'zh-TW')).toBe('所有【陷阱導雷】技能等級 +1');
    expect(normalizeStatLineToEn('所有【能量连接】技能等级 +1', 'poe2')).toBe('+1 to Level of all Conduit Skills');
    expect(localizeStatLine('Passives in radius of Conduit can be Allocated without being connected to your tree', 'zh-CN'))
      .toBe('能量连接范围内的天赋无需连接天赋树即可配置');
    expect(localizeStatLine('Passives in radius of Conduit can be Allocated without being connected to your tree', 'zh-TW'))
      .toBe('能量連結範圍內的天賦無須連結天賦樹便進行配置');
    expect(normalizeStatLineToEn('能量连接范围内的天赋无需连接天赋树即可配置', 'poe2'))
      .toBe('Passives in radius of Conduit can be Allocated without being connected to your tree');
  });

  it('supports Megalomaniac anoint prefixes', () => {
    for (const prefix of ['配置', '分配', '已配置', '涂油：', '塗油:']) {
      expect(normalizeStatLineToEn(`${prefix} 典范`)).toBe('Allocates 典范');
    }
    for (const locale of ['zh-CN', 'zh-TW'] as const) expect(localizeStatLine('Allocates Mind Over Matter', locale)).not.toMatch(/[a-z]/i);
  });

  it.each([
    'Gain additional Ailment Threshold equal to 10% of maximum Energy Shield',
    'Minions gain 10% of their maximum Life as Extra maximum Energy Shield',
    '10% chance to Aggravate Bleeding on targets you Hit with Attacks',
    'Recover 10% of maximum Life on Killing a Poisoned Enemy',
    '10% chance for Trigger skills to refund half of Energy Spent',
    'Recover 10% of maximum Mana when a Charm is used',
    '10% chance when a Charm is used to use another Charm without consuming Charges',
    'Charms applied to you have 10% increased Effect',
    '+10% to Thorns Critical Hit Chance',
    'Gain Physical Thorns damage equal to 10% of Item Armour on Equipped Body Armour',
  ])('round-trips Heart of the Well: %s', roundTrip);
});

describe('alternate class start trilingual parity', () => {
  const classes = [
    ['Warrior', '战士', '戰士'], ['Ranger', '游侠', '遊俠'],
    ['Sorceress', '魔巫', '女術者'], ['Mercenary', '佣兵', '傭兵'],
    ['Templar', '圣堂武僧', '聖堂僧侶'], ['Shadow', '暗影', '暗影刺客'],
    ['Witch', '女巫', '女巫'], ['Marauder', '野蛮人', '野蠻人'],
    ['Duelist', '决斗者', '決鬥者'], ['Huntress', '女猎手', '女獵人'],
    ['Monk', '行者', '僧侶'], ['Druid', '德鲁伊', '德魯伊'], ['Scion', '贵族', '貴族'],
  ] as const;

  it.each(classes)('localizes both English wordings for %s without English leaks', (name, cn, tw) => {
    const canonical = `Can Allocate Passive Skills from the ${name}'s starting point`;
    for (const wording of ['Passive Skills', 'Passives']) {
      const en = `Can Allocate ${wording} from the ${name}'s starting point`;
      expect(localizeStatLine(en, 'en')).toBe(en);
      const isPassiveSkills = wording === 'Passive Skills';
      for (const locale of ['zh-CN', 'zh-TW'] as const) {
        const localized = localizeStatLine(en, locale);
        expect(localized).toBe(locale === 'zh-CN'
          ? `可以从${!isPassiveSkills && name === 'Shadow' ? '暗影刺客' : cn}的起点配置天赋${isPassiveSkills ? '技能' : ''}`
          : `可以從${tw}的起點配置天賦${isPassiveSkills && name !== 'Sorceress' ? '技能' : ''}`);
        expect(localized).not.toMatch(/[A-Za-z\[\]|]/);
        // Chinese has one canonical description for both accepted English aliases.
        expect(normalizeStatLineToEn(localized)).toBe(canonical);
        for (const target of ['import', 'export'] as const) {
          expect(normalizeStatLineToPoe2En(localized, { target })).toBe(canonical);
        }
      }
    }
  });

  it.each([
    ['Sorceress', '魔巫'], ['Sorceress', '女术者'], ['Sorceress', '女術者'],
    ['Templar', '圣堂武僧'], ['Templar', '圣堂僧侣'], ['Templar', '聖堂僧侶'],
    ['Shadow', '暗影'], ['Shadow', '暗影刺客'], ['Huntress', '女猎手'], ['Huntress', '女獵手'],
    ['Monk', '行者'], ['Monk', '武僧'], ['Druid', '德鲁伊'], ['Druid', '德魯伊'],
    ['Witch', '女巫'], ['Marauder', '野蛮人'], ['Marauder', '野蠻人'],
    ['Duelist', '决斗者'], ['Duelist', '決鬥者'],
  ])('normalizes %s alias %s across client endings', (name, alias) => {
    for (const ending of ['配置天赋技能', '配置天赋', '设定天赋技能', '分配天赋技能']) {
      for (const line of [`可以从${alias}的起点${ending}`, toTraditionalZh(`可以从${alias}的起点${ending}`)]) {
        const en = `Can Allocate Passive Skills from the ${name}'s starting point`;
        expect(normalizeStatLineToEn(line)).toBe(en);
        expect(normalizeStatLineToPoe2En(line)).toBe(en);
      }
    }
  });
});

describe('normalizer bilingual parity (PoE 1 & PoE 2)', () => {
  it('uses official resistance wording while accepting legacy clipboard descriptions', () => {
    for (const [en, cn, tw, legacy] of [
      ['+48% to Lightning Resistance', '+48% 闪电抗性', '+48% 閃電抗性', '闪电抗性 +48%'],
      ['+35% to Cold Resistance', '+35% 冰霜抗性', '+35% 冰冷抗性', '冰霜抗性 +35%'],
      ['-15% to Chaos Resistance', '-15% 混沌抗性', '-15% 混沌抗性', '混沌抗性 -15%'],
      ['+10% to all Elemental Resistances', '+10% 全部元素抗性', '+10% 全部元素抗性', '全元素抗性 +10%'],
    ]) {
      expect(localizeStatLine(en!, 'zh-CN').replace(/\s/g, '')).toBe(cn!.replace(/\s/g, ''));
      expect(localizeStatLine(en!, 'zh-TW').replace(/\s/g, '')).toBe(tw!.replace(/\s/g, ''));
      for (const raw of [cn!, tw!, legacy!]) {
        expect(normalizeStatLineToEn(raw)).toBe(en);
        for (const target of ['import', 'export'] as const) expect(normalizeStatLineToPoe2En(raw, { target })).toBe(en);
      }
    }
  });

  it('round-trips conditional uniques, flask triggers, attribute scaling and reordered indexed rolls', () => {
    const lines = [
      '+2% to all maximum Elemental Resistances',
      'Gain 5% of Cold Damage as Extra Fire Damage per 1% Chill Effect on Enemy',
      'Modifiers to Chance to Suppress Spell Damage also apply to Chance to Avoid Elemental Ailments at 50% of their Value',
      'Trigger a Socketed Spell when you Use a Skill, with a 4 second Cooldown',
      'Non-Aura Curses you inflict are not removed from Dying Enemies',
      '12 Accuracy Rating per 2 Intelligence', '3 Life per 10 Dexterity', '2 Mana per 10 Strength',
      '4% increased Energy Shield per 10 Strength', '5% increased Evasion Rating per 10 Intelligence',
      'Used when you take Cold damage from a Hit', 'Removes all Energy Shield',
      'Has no Attribute Requirements', '+2 to Level of Socketed Support Gems',
      '25% reduced Charges used', '20% increased Global Accuracy Rating',
      '+21% to Critical Strike Multiplier for Attack Damage', 'Your Critical Strike Multiplier is 300%',
      'Base Spell Critical Strike Chance of Spells is equal to that of Main Hand Weapon',
      '89% increased Spell Critical Strike Chance per Raised Spectre', 'Take no Extra Damage from Critical Strikes',
      'Minions gain 10% of their Physical Damage as Extra Lightning Damage',
      'Minions Gain 10% of Physical Damage as Extra Lightning Damage',
    ];
    for (const en of lines) for (const locale of ['zh-CN', 'zh-TW'] as const) {
      const localized = localizeStatLine(en, locale);
      expect(localized, `${locale}/${en}`).toMatch(/[\u3400-\u9fff]/);
      expect(localized).not.toMatch(/\[\w+\||\{\d+\}|undefined|NaN/);
      expect(normalizeStatLineToEn(localized).toLowerCase(), `${locale}/${en}: ${localized}`).toBe(en.toLowerCase());
    }
  });

  it('keeps the six import families single-line while preserving the Desktop export contract', () => {
    const cases = [
      ['Gain 15% of Damage as Extra Damage of all Elements', '获得相当于伤害 15% 的所有元素额外伤害', '獲得相當於傷害 15% 的所有元素額外傷害'],
      ['95% increased effect of Socketed Items', '镶嵌的物品效果提高 95%', '增加 95% 鑲嵌的物品效果'],
      ['40% increased effect of Socketed Augment Items', '镶嵌的增幅物品效果提高 40%', '增加 40% 鑲嵌的增幅物品效果'],
      ['34% increased Critical Damage Bonus for Attack Damage', '攻击伤害的暴击伤害加成 34%', '增加 34% 攻擊傷害的暴擊傷害加成'],
      ['60% increased Elemental Damage with Attacks', '攻击的元素伤害提高 60%', '增加 60% 攻擊元素傷害'],
      ['60% increased Elemental Damage with Attack Skills', '攻击技能的元素伤害提高 60%', '增加 60% 攻擊技能元素傷害'],
    ];
    for (const [en, cn, tw] of cases) for (const raw of [cn!, tw!]) {
      expect(normalizeStatLineToEn(raw)).toBe(en);
      for (const options of [{ target: 'import' as const }, { target: 'import' as const, item: true }]) {
        const back = normalizeStatLineToPoe2En(raw, options);
        expect(back).toBe(en);
        expect(back).not.toContain('\n');
      }
      for (const options of [undefined, { target: 'export' as const, item: true }]) {
        const expected = en!.includes('Extra Damage of all Elements')
          ? ['Fire', 'Cold', 'Lightning'].map(type => `Gain 15% of Damage as Extra ${type} Damage`).join('\n')
          : en!.replace('effect of Socketed Items', 'effect of Socketed Augment Items');
        expect(normalizeStatLineToPoe2En(raw, options)).toBe(expected);
      }
    }
    for (const en of cases.map(row => row[0]!)) for (const locale of ['zh-CN', 'zh-TW'] as const) {
      expect(normalizeStatLineToPoe2En(localizeStatLine(en, locale), { target: 'import', item: true })).toBe(en);
    }
    expect(normalizeStatLineToPoe2En('{crafted}获得相当于伤害 15% 的所有元素额外伤害', { target: 'import' })).toBe('{crafted}Gain 15% of Damage as Extra Damage of all Elements');
    expect(normalizeStatLineToPoe2En('镶嵌的增幅器物品效果提高 95%', { target: 'import' })).toBe('95% increased effect of Socketed Items');
    expect(normalizeStatLineToPoe2En('镶嵌的增幅器物品效果提高 40%', { target: 'import', item: true })).toBe('40% increased effect of Socketed Augment Items');
    for (const raw of ['映射另一枚戒指', '映照对侧戒指', '映照你的另一枚戒指', '映射另一枚戒指', '映照對側戒指', '映照你的另一枚戒指']) {
      expect(normalizeStatLineToEn(raw)).toBe('Reflects your other Ring');
      expect(normalizeStatLineToPoe2En(raw)).toBe('Reflects opposite Ring');
      expect(normalizeStatLineToPoe2En(raw, { target: 'import' })).toBe('Reflects your other Ring');
    }
  });

  it('round-trips more/less damage subjects and native TW word order in custom modifiers', () => {
    const subjects = [
      ['Melee Damage', '近战伤害'], ['Projectile Damage', '投射物伤害'], ['Area Damage', '范围伤害'],
      ['Elemental Damage', '元素伤害'], ['Spell Damage', '法术伤害'], ['Attack Damage', '攻击伤害'],
      ['Physical Damage', '物理伤害'], ['Fire Damage', '火焰伤害'], ['Cold Damage', '冰霜伤害'],
      ['Lightning Damage', '闪电伤害'], ['Chaos Damage', '混沌伤害'], ['Damage over Time', '持续伤害'],
    ];
    for (const [subject, cn] of subjects) for (const [direction, cnDirection, twDirection] of [['more', '总增', '更多'], ['less', '总降', '更少']]) {
      const en = `39% ${direction} ${subject}`;
      const native = `39% ${twDirection}${toTraditionalZh(cn!)}`;
      for (const raw of [`${cn}${cnDirection} 39%`, native, localizeStatLine(en.toLowerCase(), 'zh-CN'), localizeStatLine(en.toLowerCase(), 'zh-TW')]) {
        expect(normalizeStatLineToEn(raw), raw).toBe(en);
        expect(normalizeStatLineToPoe2En(raw), raw).toBe(en);
      }
    }
  });
  it('preserves local/global defences, signed rolls, cluster wrappers and flask semantics in both directions', () => {
    const templates = [
      '85% increased Armour and Energy Shield', '85% increased Armour, Evasion and Energy Shield',
      '85% increased Armour and Evasion', '85% increased Evasion and Energy Shield',
      '85% increased Global Defences', '85% increased Global Armour, Evasion and Energy Shield',
      'Adds 12 Passive Skills', '2 Added Passive Skills are Jewel Sockets', '1 Added Passive Skill is a Jewel Socket',
      'Added Small Passive Skills grant: 12% increased Spell Damage',
      'Added Small Passive Skills also grant: +4 to All Attributes',
      'Added Small Passive Skills also grant: Regenerate 0.2% of Life per second',
      'Added Small Passive Skills have 35% increased Effect',
      '70% increased effect', '25% reduced Amount Recovered', '20% reduced Charges per use',
      '20% increased Charge Recovery', '25% increased Duration', 'Used when Charges reach full',
      'Used when you become Frozen', 'Used when you become Shocked', 'Used when you become Ignited',
      'Used when you start Bleeding', 'Gains no Charges during Effect', 'Has 3 Charm Slots',
      'Immunity to Bleeding and Corrupted Blood during Effect',
      '+24 to Strength and Dexterity', '+35% to Fire and Cold Resistances', '-12% to Lightning and Chaos Resistances',
      'Gain 25% of Damage as Extra Lightning Damage', 'Minions have 25% increased Attack and Cast Speed',
      'Allies in your Presence have 20% increased Attack Speed', 'Grants Skill: Level 20 Discipline',
      '0.8% of Physical Attack Damage Leeched as Life', '8% of Damage Taken Recouped as Mana',
      '35% reduced Effect of Curses on you during Effect', '8% increased Critical Strike Chance per 1% Quality',
    ];
    for (const line of templates) for (const locale of ['zh-CN', 'zh-TW'] as const) {
      const translated = localizeStatLine(line, locale);
      expect(translated, line).not.toBe(line);
      expect(translated, line).toMatch(/[\u3400-\u9fff]/);
      expect(translated).not.toMatch(/\[[^\]|]+\|[^\]]+\]|\{\d+\}|undefined|NaN/);
      expect(normalizeStatLineToEn(translated).toLowerCase(), `${line} / ${translated}`).toBe(line.toLowerCase());
    }
  });

  it('round-trips the six corpus drift families without losing PoE 2 skill levels or Spell scope', () => {
    for (const tag of ['Spell', 'Lightning Spell', 'Fire Spell', 'Cold Spell', 'Chaos Spell', 'Physical Spell', 'Projectile', 'Melee', 'Minion', 'Totem']) {
      for (const suffix of ['Skills', 'Skill Gems']) {
        const line = `+9 to Level of all ${tag} ${suffix}`;
        for (const locale of ['zh-CN', 'zh-TW'] as const) expect(normalizeStatLineToPoe2En(localizeStatLine(line, locale), { target: 'import' })).toBe(line);
      }
    }
    for (const line of ['31% increased Critical Spell Damage Bonus', '31% increased Critical Damage Bonus', '76% less Damage', '288% more Elemental Damage', '74% less Fire Damage', "Your Hits can't be Evaded", 'Aura Skills have 19% increased Magnitudes']) {
      for (const locale of ['zh-CN', 'zh-TW'] as const) {
        const back = normalizeStatLineToPoe2En(localizeStatLine(line, locale), { target: 'import' });
        expect(back.replace(/Magnitudes$/, 'Magnitude')).toBe(line.replace(/Magnitudes$/, 'Magnitude'));
      }
    }
    expect(localizeStatLine('288% more elemental damage', 'zh-CN')).toBe('元素伤害总增 288%');
    expect(normalizeStatLineToEn(localizeStatLine('-100% TO LIGHTNING RESISTANCE', 'zh-TW'))).toBe('-100% to Lightning Resistance');
    expect(localizeStatLine('+20 to ALL ATTRIBUTES', 'zh-CN')).toBe('+20 全属性');
  });

  it('accepts authentic TW increase/reduce wording and local-item prefixes without changing Adds or flat values', () => {
    const cases = [
      ['該裝備的護甲提高 85%', '85% increased Armour'],
      ['該裝備的護甲增加 85%', '85% increased Armour'],
      ['增加 85% 護甲與能量護盾', '85% increased Armour and Energy Shield'],
      ['減少 20% 持續時間', '20% reduced Duration'],
      ['+35% 火焰與冰冷抗性', '+35% to Fire and Cold Resistances'],
      ['每 100 點力量使傷害增加 3%', '3% increased Damage per 100 Strength'],
      ['附加 12 - 24 點物理傷害', 'Adds 12 to 24 Physical Damage'],
      ['+85 最大生命', '+85 to maximum Life'],
    ];
    for (const [zh, en] of cases) expect(normalizeStatLineToEn(zh!)).toBe(en);
    for (const char of '该阈击属获额伤闪电护装备羁缀') expect(toSimplifiedZh(toTraditionalZh(char))).toBe(char);
  });

  it('keeps conditions outside native verb-front TW stats during a round trip', () => {
    for (const line of [
      '13% increased Attack Speed during Effect', '17% increased Cast Speed during Effect',
      '48% reduced Effect of Chill on you during Effect', '49% reduced Freeze Duration on you during Effect',
      '43% reduced Effect of Shock on you during Effect', '30% increased Ward during Effect',
      '10% more Melee Physical Damage during effect', '29% increased Spell Damage during any Flask Effect',
      '36% increased Attack and Cast Speed while Focused', '25% reduced Mana Cost of Skills during Effect',
      "30% increased Elemental Damage if you've dealt a Critical Strike Recently",
    ]) {
      const tw = localizeStatLine(line, 'zh-TW');
      expect(normalizeStatLineToEn(tw).toLowerCase(), `${line} / ${tw}`).toBe(line.toLowerCase());
    }
  });
  const roundTripCases: Array<{ zh: string; en: string }> = [
    // PoE 2 Crossbow reload & bolt count
    { zh: '弩装填速度提高 25%', en: '25% increased Crossbow Reload Speed' },
    { zh: '弩可额外装填 1 发弩箭', en: 'Crossbows load an additional Bolt' },
    { zh: '可额外装填 1 发弩箭', en: 'Loads an additional Bolt' },
    { zh: '有 15% 几率不消耗弩箭', en: '15% chance to not consume a Bolt' },
    // PoE 2 Archon / Culling / Spirit / Reservation
    { zh: '执政官增益效果提高 30%', en: '30% increased Effect of Archon Buffs on you' },
    { zh: '扑杀阈值提高 20%', en: '20% increased Culling Strike Threshold' },
    { zh: '扑杀', en: 'Culling Strike' },
    { zh: '精魂提高 12%', en: '12% increased Spirit' },
    { zh: '精魂保留效能提高 18%', en: '18% increased Spirit Reservation Efficiency' },
    { zh: '技能的魔力保留效能提高 16%', en: '16% increased Mana Reservation Efficiency of Skills' },
    // Exposure / Curse & Ailment Magnitudes / Aura Magnitude
    { zh: '诅咒幅度提高 18%', en: '18% increased Curse Magnitudes' },
    { zh: '光环技能幅度提高 15%', en: 'Aura Skills have 15% increased Magnitude' },
    { zh: '你可以额外施加 1 个诅咒', en: 'You can apply an additional Curse' },
    {
      zh: '你施加的曝露使对应抗性额外降低 12%',
      en: 'Exposure you inflict lowers the affected Resistance by an additional 12%',
    },
    {
      zh: '你施加的火焰曝露使总火焰抗性额外降低 10%',
      en: 'Fire Exposure you inflict lowers Total Fire Resistance by an extra 10%',
    },
    { zh: '凋零幅度提高 20%', en: '20% increased Withered Magnitude' },
    { zh: '感电幅度提高 25%', en: '25% increased Magnitude of Shock you inflict' },
    // Ward
    { zh: '结界 +120', en: '+120 to Ward' },
    { zh: '结界提高 35%', en: '35% increased Ward' },
    { zh: '结界恢复速度加快 40%', en: '40% faster Restoration of Ward' },
    // PoE 1 Impale / Overleech / Suppression / DoT Multiplier
    { zh: '攻击击中时有 20% 几率穿刺敌人', en: '20% chance to Impale Enemies on Hit with Attacks' },
    { zh: '穿刺效果提高 15%', en: '15% increased Impale Effect' },
    {
      zh: '未保留生命回满时不会移除生命偷取效果',
      en: 'Life Leech effects are not removed when Unreserved Life is Filled',
    },
    { zh: '压制法术伤害时额外防止 +5% 伤害', en: 'Prevent +5% of Suppressed Spell Damage' },
    { zh: '物理持续伤害加成 +14%', en: '+14% to Physical Damage over Time Multiplier' },
    { zh: '持续伤害加成 +10%', en: '+10% to Damage over Time Multiplier' },
    // Keystones (3.30 / Timeless / PoE 2)
    { zh: '灵魂升华', en: 'Transfiguration of Soul' },
    { zh: '心灵升华', en: 'Transfiguration of Mind' },
    { zh: '躯体升华', en: 'Transfiguration of Body' },
    { zh: '腐化之魂', en: 'Corrupted Soul' },
    { zh: '神圣血肉', en: 'Divine Flesh' },
    { zh: '永恒青春', en: 'Eternal Youth' },
    { zh: '苦痛灵曲', en: 'Pain Attunement' },
    { zh: '钢铁意志', en: 'Iron Will' },
    { zh: '零点射击', en: 'Point Blank' },
    { zh: '巨人之血', en: "Giant's Blood" },
  ];

  it('normalizes ZH-CN stat lines to canonical English', () => {
    for (const { zh, en } of roundTripCases) {
      expect(normalizeStatLineToEn(zh)).toBe(en);
    }
  });

  it('localizes canonical English stat lines back to ZH-CN and ZH-TW', () => {
    for (const { zh, en } of roundTripCases) {
      const zhCn = localizeStatLine(en, 'zh-CN');
      expect(zhCn).not.toBe(en);
      expect(normalizeStatLineToEn(zhCn)).toBe(en);

      const zhTw = localizeStatLine(en, 'zh-TW');
      expect(zhTw).not.toBe(en);
      expect(normalizeStatLineToEn(zhTw)).toBe(en);
      expect(zh).toBeTruthy();
    }
  });

  it('preserves Bonded prefix across ZH-CN, ZH-TW, and EN', () => {
    expect(normalizeStatLineToEn('羁绊：弩装填速度提高 15%')).toBe(
      'Bonded: 15% increased Crossbow Reload Speed',
    );
    expect(normalizeStatLineToEn('羈絆：精魂提高 10%')).toBe('Bonded: 10% increased Spirit');
    expect(localizeStatLine('Bonded: 15% increased Crossbow Reload Speed', 'zh-CN')).toBe(
      '羁绊：战弩装填速度提高 15%',
    );
    expect(localizeStatLine('Bonded: 20% increased Critical Damage Bonus', 'zh-CN')).toBe(
      '羁绊：暴击伤害加成提高 20%',
    );
    expect(localizeStatLine('18% increased Critical Spell Damage Bonus', 'zh-CN')).toBe(
      '法术暴击伤害加成提高 18%',
    );
  });

  it('normalizes and localizes top 12 poe2-wegame-cn Chinese mod lines (Wave 6G Addendum)', () => {
    const wegameCases: Array<{ zh: string; en: string }> = [
      { zh: '暴击几率 +7.79%', en: '+7.79% to Critical Hit Chance' },
      { zh: '暴击球数量上限 +1', en: '+1 to Maximum Power Charges' },
      { zh: '召唤生物的伤害提高 47%', en: 'Minions deal 47% increased Damage' },
      { zh: '投射物速度提高 23%', en: '23% increased Projectile Speed' },
      {
        zh: '获得相当于闪避值 21% 的偏转值',
        en: 'Gain Deflection Rating equal to 21% of Evasion Rating',
      },
      { zh: '将所受伤害的10%吸纳为生命', en: '10% of Damage Taken Recouped as Life' },
      { zh: '生命每秒再生 22.4', en: 'Regenerate 22.4 Life per second' },
      {
        zh: '在场的友军获得相当于伤害 28% 的额外火焰伤害',
        en: 'Allies in your Presence Gain 28% of Damage as Extra Fire Damage',
      },
      {
        zh: '在场的敌人根据最低的抗性抵抗元素伤害',
        en: 'Enemies in your Presence resist Elemental Damage based on their Lowest Resistance',
      },
      { zh: '属性需求降低 15%', en: '15% reduced Attribute Requirements' },
      { zh: '你受到的诅咒效果降低 50%', en: '50% reduced Effect of Curses on you' },
      { zh: '晕眩阈值提高 20%', en: '20% increased Stun Threshold' },
      { zh: '+361 晕眩阈值', en: '+361 to Stun Threshold' },
    ];

    for (const { zh, en } of wegameCases) {
      expect(normalizeStatLineToEn(zh)).toBe(en);
      const zhCn = localizeStatLine(en, 'zh-CN');
      expect(zhCn).not.toBe(en);
      expect(normalizeStatLineToEn(zhCn)).toBe(en);
    }
  });

  it('normalizes Wave 6H poe2-wegame-cn combat, minion, presence, unique & Time-Lost lines', () => {
    const cases: Array<[string, string]> = [
      ['你不具有精魂', 'You have no Spirit'],
      ['你不具有元素抗性', 'You have no Elemental Resistances'],
      ['50% 的伤害优先从魔力扣除', '50% of Damage is taken from Mana before Life'],
      ['Bonded: 生命上限的 8% 转化为能量护盾', 'Bonded: 8% of Maximum Life Converted to Energy Shield'],
      ['你的暴击伤害加成为 250%', 'Your Critical Damage Bonus is 250%'],
      ['攻击伤害的暴击伤害加成 20%', '20% increased Critical Damage Bonus for Attack Damage'],
      ['Notable Passive Skills in Radius also grant 攻击伤害的暴击伤害加成 9%', 'Notable Passive Skills in Radius also grant 9% increased Critical Damage Bonus for Attack Damage'],
      ['范围内显赫天赋同时提供 战矛暴击伤害加成 12%', 'Notable Passive Skills in Radius also grant 12% increased Critical Damage Bonus with Spears'],
      ['每 100 生命上限使非吟唱法术的暴击率提高 5%', 'Non-Channelling Spells have 5% increased Critical Hit Chance per 100 maximum Life'],
      ['每 100 生命上限使非吟唱法术的伤害提高 10%', 'Non-Channelling Spells deal 10% increased Damage per 100 maximum Life'],
      ['召唤生物的攻击和施法速度提高 3%', 'Minions have 3% increased Attack and Cast Speed'],
      ['召唤生物的暴击率提高 12%', 'Minions have 12% increased Critical Hit Chance'],
      ['召唤生物的生命上限提高 43%', 'Minions have 43% increased maximum Life'],
      ['召唤生物有 +3% 元素抗性', 'Minions have +3% to all Elemental Resistances'],
      ['召唤生物技能的保留效能提高 8%', 'Minion Skills have 8% increased Reservation Efficiency'],
      ['技能的精魂保留效能提高 7%', '7% increased Spirit Reservation Efficiency of Skills'],
      ['在场的友军造成的伤害提高 40%', 'Allies in your Presence deal 40% increased Damage'],
      ['在场的友军的暴击几率提高 36%', 'Allies in your Presence have 36% increased Critical Hit Chance'],
      ['在场的友军附加 8 - 12 攻击冰霜伤害', 'Allies in your Presence deal 8 to 12 additional Attack Cold Damage'],
      ['在场范围提高 50%', '50% increased Presence Area of Effect'],
      ['物理攻击伤害的 8.71% 转化为生命偷取', '8.71% of Physical Attack Damage Leeched as Life'],
      ['格挡几率提高 15%', '15% increased Block chance'],
      ['物品稀有度提高 15%', '15% increased Rarity of Items found'],
      ['此药剂无法使用，但效果持续生效', 'This Flask cannot be used, but its Effect is always active'],
      ['装备的戒指加成效果提高 50%', '50% increased bonuses gained from Equipped Rings'],
      ['击败敌人时有 25% 的几率获得一个能量球', '25% chance to gain a Charge on Kill'],
      ['魔力在击败敌人时恢复 3%', 'Recover 3% of Mana on Kill'],
      ['Bonded: 你身上的执政官增益效果提高 40%', 'Bonded: 40% increased Effect of Archon Buffs on you'],
      ['Bonded: 诅咒强度提高 8%', 'Bonded: 8% increased Curse Magnitudes'],
      ['Bonded: 变形时伤害提高 40%', 'Bonded: 40% increased Damage while Shapeshifted'],
      ['效果期间获得猛攻', 'Gain Onslaught during Effect'],
      ['具有 2 个咒符位', 'Has 2 Charm Slots'],
      ['对稀有或传奇敌人的攻击伤害提高 30%', '30% increased Attack Damage against Rare or Unique Enemies'],
      ['对稀有或传奇敌人的伤害提高 25%', '25% increased Damage against Rare or Unique Enemies'],
      ['使用时开始能量护盾充能', 'Energy Shield Recharge starts on use'],
      ['效果期间将所受伤害的 28% 吸纳为生命', '28% of Damage Taken Recouped as Life during Effect'],
      ['效果期间被敌人击中时获得 3 点怒火', 'Gain 3 Rage when Hit by an Enemy during Effect'],
      ['效果期间不具有固有的怒火损失', 'No inherent loss of Rage during Effect'],
      ['Bonded: 执政官间隔期的消减速度加快 30%', 'Bonded: Archon recovery period expires 30% faster'],
      ['充能次数提高 47%', '47% increased Charges'],
      ['获得的充能提高 55%', '55% increased Charges gained'],
      ['每次使用消耗的充能次数降低 27%', '27% reduced Charges per use'],
      ['回复量提高 60%', '60% increased Amount Recovered'],
      ['回复量降低 70%', '70% reduced Amount Recovered'],
      ['允许的前缀 -1', '-1 Prefix Modifier allowed'],
      ['允许的后缀 +1', '+1 Suffix Modifier allowed'],
      ['生命回复提高 99%', '99% increased Life Recovery'],
      // Wave 7A poe2-wegame-cn near-5% blitz
      ['节杖的伤害提高 16%', '16% increased Damage with Quarterstaves'],
      ['战矛的暴击伤害加成提高 15%', '15% increased Critical Damage Bonus with Spears'],
      ['Notable Passive Skills in Radius also grant 战弩的攻击速度提高 2%', 'Notable Passive Skills in Radius also grant 2% increased Attack Speed with Crossbows'],
      ['弓类技能伤害提高 52%', '52% increased Damage with Bow Skills'],
      ['弓类伤害提高 24%', '24% increased Damage with Bows'],
      ['箭矢速度提高 25%', '25% increased Arrow Speed'],
      ['技能效果持续时间提高 8%', '8% increased Skill Effect Duration'],
      ['战吼速度提高 12%', '12% increased Warcry Speed'],
      ['Bonded: 获得相当于伤害 8% 的额外物理伤害', 'Bonded: Gain 8% of Damage as Extra Physical Damage'],
      ['获得相当于元素伤害 10% 的额外冰霜伤害', 'Gain 10% of Elemental Damage as Extra Cold Damage'],
      ['获得等同 20% 伤害的 1 个随机元素伤害', 'Gain 20% of Damage as Extra Damage of a random Element'],
      ['闪电伤害的 100% 转化为混沌伤害', '100% of Lightning Damage Converted to Chaos Damage'],
      ['你造成的异常状态强度提高 30%', '30% increased Magnitude of Ailments you inflict'],
      ['你造成的中毒强度提高 22%', '22% increased Magnitude of Poison you inflict'],
      ['伤害型异常状态生效速度加快 17%', 'Damaging Ailments deal damage 17% faster'],
      ['能量护盾充能率提高 47%', '47% increased Energy Shield Recharge Rate'],
      ['能量护盾充能时间提前 50%', '50% faster start of Energy Shield Recharge'],
      ['装备身体护甲的护甲提高 40%', '40% increased Armour from Equipped Body Armour'],
      ['装备箭袋获得的加成提高 289%', '289% increased bonuses gained from Equipped Quiver'],
      ['+40% 的护甲同样作用于火焰伤害', '40% of Armour also applies to Fire Damage'],
      ['不会受到暴击所造成的额外暴击伤害', 'You take no Extra Damage from Critical Hits'],
      ['魔力回复速度总降 40%', '40% less Mana Recovery Rate'],
      ['在场的友军的施法速度提高 13%', 'Allies in your Presence have 13% increased Cast Speed'],
      ['消耗生命的法术获得 81% 的额外物理伤害', 'Spells that Cost Life Gain 81% of Damage as Extra Physical Damage'],
      ['所有被腐化法术技能宝石等级提高 +5', '+5 to Level of all Corrupted Spell Skill Gems'],
      ['攻击点燃目标时附加 23 - 34 基础火焰伤害', 'Adds 23 to 34 Fire Damage to Attacks against Ignited Enemies'],
      ['对被感电敌人附加 1 - 60 基础闪电伤害', 'Adds 1 to 60 Lightning Damage against Shocked Enemies'],
      ['20% 的药剂回复量立即生效', '20% of Flask Recovery applied Instantly'],
      ['立即回复25% 回复量', '25% of Recovery applied Instantly'],
      ['技能有 20% 的几率不移除能量球，但仍视作消耗了它们', 'Skills have a 20% chance to not remove Charges when consuming them'],
      ['榴弹技能发射 1 个额外投射物', 'Grenade Skills fire an additional Projectile'],
      ['+4 怒火上限', '+4 to Maximum Rage'],
      // Wave 7G live WeGame Bonded / Defence / Companion CN rules
      ['Bonded: 每级 +1 生命上限', 'Bonded: +1 to maximum Life per Level'],
      ['Bonded: 获得额外混沌伤害，其数值等同于物理伤害的 13%', 'Bonded: Gain 13% of Physical Damage as Extra Chaos Damage'],
      ['Bonded: 耐力球，狂怒球，以及暴击球的持续时间提高 25%', 'Bonded: 25% increased Endurance, Frenzy and Power Charge Duration'],
      ['Bonded: 变形时，技能速度提高 10%', 'Bonded: 10% increased Skill Speed while Shapeshifted'],
      ['你在场范围内的伙伴的所有元素抗性-20%', 'Companions in your Presence have -20% to all Elemental Resistances'],
      ['粉碎的护甲提高 13%', '13% increased Armour Break'],
      ['每 100 点生命上限使增益技能的精魂保留效能提高 1%', '1% increased Spirit Reservation Efficiency of Buff Skills per 100 maximum Life'],
      ['受到伤害的 5% 穿透能量护盾', '5% of Damage taken bypasses Energy Shield'],
      // Wave 7H remaining live WeGame combat, defence, ailment, ward & minion CN rules
      ['敌人每受到一种元素异常状态影响，伤害提高 24%', '24% increased Damage for each type of Elemental Ailment on the Enemy'],
      ['物理伤害的 8.41% 转化为魔力偷取', '8.41% of Physical Damage Leeched as Mana'],
      ['节杖的攻击速度提高 2%', '2% increased Attack Speed with Quarterstaves'],
      ['获得相当于生命上限 5% 的额外符文结界上限', 'Gain 5% of Maximum Life as Extra Maximum Ward'],
      ['每击败一名敌人获得 75 点生命', 'Gain 75 Life per Enemy Killed'],
      ['攻击技能的效果区域提高 19%', '19% increased Area of Effect of Attack Skills'],
      ['你造成的非伤害性异常状态强度提高 30%', '30% increased Magnitude of Non-Damaging Ailments you inflict'],
      ['Bonded: 伙伴技能的保留效能提高 15%', 'Bonded: Companion Skills have 15% increased Reservation Efficiency'],
      ['Bonded: 召唤生物的效果区域提高 30%', 'Bonded: Minions have 30% increased Area of Effect'],
      ['获得额外异常状态阈值，相当于能量护盾上限的 10%', 'Gain additional Ailment Threshold equal to 10% of maximum Energy Shield'],
      // PoE 2 CN & TW Timeless Jewel (Heroic Tragedy / Undying Hate) standalone & merged lines
      [
        '赞颂以阿曼娜姆之名亵渎的 712 个灵魂 范围内的天赋被深渊抑制 渎灵会使物品不稳定。',
        'Glorifying the defilement of 712 souls in tribute to Amanamu\nPassives in radius are Conquered by the Abyss\nDesecration makes this item Unstable',
      ],
      ['緬懷712個沃拉娜血脈值得歌頌的事蹟', 'Remembrancing 712 songworthy deeds by the line of Vorana'],
      ['緬懷712個梅德韋德血脈值得歌頌的事蹟', 'Remembrancing 712 songworthy deeds by the line of Medved'],
      ['緬懷712個歐羅什血脈值得歌頌的事蹟', 'Remembrancing 712 songworthy deeds by the line of Olroth'],
      ['以712個玷污的靈魂榮耀阿姆納姆之名', 'Glorifying the defilement of 712 souls in tribute to Amanamu'],
      ['以712個玷污的靈魂榮耀庫勒馬克之名', 'Glorifying the defilement of 712 souls in tribute to Kulemak'],
      ['以712個玷污的靈魂榮耀古加爾之名', 'Glorifying the defilement of 712 souls in tribute to Kurgal'],
      ['以712個玷污的靈魂榮耀特克羅德之名', 'Glorifying the defilement of 712 souls in tribute to Tecrod'],
      ['以712個玷污的靈魂榮耀烏拉曼之名', 'Glorifying the defilement of 712 souls in tribute to Ulaman'],
      ['僅限：1 歷史', 'Limited to: 1 Historic'],
      ['仅限：1 历史', 'Limited to: 1 Historic'],
      ['被抑制的屬性天賦技能還會提供 +8 力量', 'Conquered Attribute Passive Skills also grant +8 to Strength'],
    ];

    for (const [zh, en] of cases) {
      expect(normalizeStatLineToEn(zh)).toBe(en);
    }
  });

  it('preserves the shared Node template prefix and localizes browser extensions before loading them', () => {
    expect(hasOfficialItemTemplatesLoaded()).toBe(true);
    const pkgPath = path.resolve(process.cwd(), 'packages/i18n/src/officialItemTemplates.json');
    const pubPath = path.resolve(process.cwd(), 'apps/web/public/data/i18n-item-templates.json');
    if (fs.existsSync(pkgPath) && fs.existsSync(pubPath)) {
      const shared: string[][] = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      const browser: string[][] = JSON.parse(fs.readFileSync(pubPath, 'utf8'));
      expect(browser.slice(0, shared.length)).toEqual(shared);
      for (const [en, cn, tw] of browser.slice(shared.length)) {
        const sample = (line: string) => line.replace(/\{\d+\}/g, '15');
        expect(localizeStatLine(sample(en!), 'zh-CN', 'poe2')).toBe(sample(cn!));
        expect(localizeStatLine(sample(en!), 'zh-TW', 'poe2')).toBe(sample(tw!).replace('冰霜湧動', '冰冷湧動'));
      }
    }
  });
});

describe('PoE 2 1.0 skill, notable, and class-option localization', () => {
  it('keeps every skill CN label in Simplified Chinese', () => {
    for (const [en, cn] of POE2_JEWEL_SKILLS) {
      expect([...cn].every(ch => toSimplifiedZh(ch) === ch), en + ':' + cn).toBe(true);
    }
  });

  it.each([
    ['Crushing Fear', '碾碎恐惧', '恐懼碾壓'],
    ['Repulsion', '反斥', '排斥'],
    ['Bastion of Light', '光明堡垒', '光明堡壘'],
    ['Apocalypse', '天启', '天啟'],
  ])('keeps Allocates %s independent from the skill name namespace', (en, cn, tw) => {
    expect(localizeStatLine('Allocates ' + en, 'zh-CN')).toBe('配置 ' + cn);
    expect(localizeStatLine('Allocates ' + en, 'zh-TW')).toBe('配置 ' + tw);
    expect(normalizeStatLineToEn('配置 ' + cn, 'poe2')).toBe('Allocates ' + en);
    expect(normalizeStatLineToEn('配置 ' + tw, 'poe2')).toBe('Allocates ' + en);
    const skill = POE2_JEWEL_SKILLS.find(row => row[0] === en)!;
    expect(localizeStatLine('+3 to Level of all ' + en + ' Skills', 'zh-CN')).toContain(skill[1]);
  });

  it('round trips all 27 notable names that overlap the active skill namespace', () => {
    const tree = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'apps/web/public/data/poe2-tree-1_0.json'), 'utf8'));
    const overlay = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'apps/web/public/data/poe2-i18n-zh-TW.json'), 'utf8'));
    const overlaps = tree.nodes.filter((node: { k: string; en: string }) => node.k === 'n' && POE2_JEWEL_SKILLS.some(([en]) => en === node.en));
    expect(overlaps).toHaveLength(27);
    for (const node of overlaps) {
      for (const locale of ['zh-CN', 'zh-TW'] as const) {
        const name = locale === 'zh-CN' ? officialPassiveNames.find(([en]) => en === node.en)?.[1] ?? node.zh : overlay.treeOverlays['1_0'].nodes[node.id];
        const localized = localizeStatLine('Allocates ' + node.en, locale);
        expect(localized, node.en).toBe('配置 ' + name);
        expect(normalizeStatLineToEn(localized, 'poe2'), node.en).toBe('Allocates ' + node.en);
      }
    }
  });

  it('localizes and imports Grants Skill with a known level and name', () => {
    const en = 'Grants Skill: Level 10 Lightning Bolt';
    expect(localizeStatLine(en, 'zh-CN')).toBe('授予技能：等级 10 闪电');
    expect(localizeStatLine(en, 'zh-TW')).toBe('授予技能：等級 10 雷彈');
    for (const locale of ['zh-CN', 'zh-TW'] as const) {
      expect(normalizeStatLineToEn(localizeStatLine(en, locale), 'poe2')).toBe(en);
    }
    // Keep TW Ice Fragments distinct from Ice Shards on Grants Skill round-trip.
    for (const skill of ['Ice Fragments', 'Ice Shards'] as const) {
      const line = `Grants Skill: Level 10 ${skill}`;
      for (const locale of ['zh-CN', 'zh-TW'] as const) {
        const localized = localizeStatLine(line, locale);
        expect(localized).not.toMatch(/[A-Za-z]/);
        expect(normalizeStatLineToEn(localized, 'poe2'), `${skill}:${locale}`).toBe(line);
      }
    }
  });

  const classOptionStats = [
    ["Gain 10 Life on dealing an Opening Blow","造成先手一击时获得 10 点生命","造成先手一擊時獲得 10 生命"],
    ["Attack Skills deal 20% increased Damage while holding a Shield","持盾牌时，攻击技能的伤害提高 20%","持盾時攻擊技能增加 20% 傷害"],
    ["15% increased Physical Damage while Shapeshifted","变形时，物理伤害提高 15%","你變形期間，增加 15% 物理傷害"],
    ["30% increased Evasion Rating while Parrying","招架时闪避值提高 30%","招架期間增加 30% 閃避值"],
    ["20% increased Stun Threshold while Parrying","招架时的晕眩阈值提高 20%","招架期間增加 20% 暈眩門檻"],
    ["20% increased Blind Duration","致盲的持续时间延长 20%","增加 20% 致盲持續時間"],
    ["Enemies are Intimidated for 4 seconds when you Immobilise them","当你对敌人施加不可移动时，敌人被威吓 4 秒","當你禁錮敵人時，對其造成威嚇，持續 4 秒"],
    ["10% increased Critical Hit Chance against targets that are on Low Life","对低血目标的暴击几率提高 10%","對低血目標增加 10% 暴擊率"],
    ["Recover 10 Mana when you Kill an Enemy with a Critical Hit","使用暴击击败敌人时恢复 10 点魔力","以暴擊擊殺敵人時回復 10 魔力"],
    ["16% increased Damage if your Hits have Extracted Impale in the past 8 seconds","若过去 8 秒内你的击中提取过穿刺，伤害提高 16%","若過去 8 秒內你的擊中曾抽取穿刺，增加 16% 傷害"],
    ["16% increased Damage if you've inflicted a Damaging Ailment in the past 8 seconds","若过去 8 秒内你施加过伤害性异常状态，伤害提高 16%","若過去 8 秒內你曾施加傷害性異常狀態，增加 16% 傷害"],
    ["15% increased Critical Hit Chance with One Handed Melee Weapons","近战单手武器的攻击暴击率提高 15%","增加 15% 單手近戰武器的暴擊率"],
    ["15% increased Area of Effect while wielding a Two Handed Melee Weapon","持双手近战武器时，效果区域扩大 15%","持雙手近戰武器時，增加 15% 範圍效果"],
    ["25% increased Stun Threshold while on Full Life","满血时晕眩阈值提高 25%","滿血狀態時增加 25% 暈眩門檻"],
    ["20% increased Evasion Rating if you have Hit an Enemy Recently","若你近期内击中过敌人，则闪避值提高 20%","若你近期擊中過一名敵人，增加 20% 閃避"],
    ["30% increased Damage with Ambushing Skills","伏击技能造成的伤害提高 30%","伏擊技能增加 30% 傷害"],
    ["30% increased Evasion Rating if Stealth has broken Recently","若近期内潜行被打破，则闪避值提高 30%","若近期內潛行被打破，增加 30% 閃避值"],
    ["6% increased Movement Speed while in Stealth","潜行状态下，移动速度提高 6%","潛行狀態下，增加 6% 移動速度"],
  ];
  it.each(classOptionStats)('localizes and reverses class-option stat: %s', (en, cn, tw) => {
    expect(localizeStatLine(en!, 'zh-CN')).toBe(cn);
    expect(localizeStatLine(en!, 'zh-TW')).toBe(tw);
    expect(normalizeStatLineToEn(cn!, 'poe2')).toBe(en);
    expect(normalizeStatLineToEn(tw!, 'poe2')).toBe(en);
    // Mechanism templates must accept arbitrary rolls, not just the tree fixture.
    const changed = en!.replace(/\d+/, '37');
    for (const locale of ['zh-CN', 'zh-TW'] as const) {
      const localized = localizeStatLine(changed, locale);
      expect(localized).not.toMatch(/[A-Za-z]/);
      expect(normalizeStatLineToEn(localized, 'poe2')).toBe(changed);
    }
  });

  it('honors official per-game Traditional Chinese wording when game is specified without breaking 2-arg callers', () => {
    const poe1Cases: ReadonlyArray<readonly [string, string]> = [
      ['230% increased Armour', '增加 230% 護甲'],
      ['15% increased Mana Regeneration Rate', '增加 15% 魔力恢復率'],
      ['10% increased Cast Speed', '增加 10% 施放速度'],
      ['30% increased Totem Placement speed', '增加 30% 圖騰放置速度'],
    ];
    for (const [en, expectedTw] of poe1Cases) {
      const localized = localizeStatLine(en, 'zh-TW', 'poe1');
      expect(localized).toBe(expectedTw);
      expect(normalizeStatLineToEn(localized)).toBe(en);
    }

    const poe2Cases: ReadonlyArray<readonly [string, string]> = [
      ['+151 to Armour', '+151 護甲值'],
      ['+72 to Evasion Rating', '+72 閃避值'],
      ['+16% to all Elemental Resistances', '+16% 全元素抗性'],
      ['-15% to all Elemental Resistances', '-15% 全元素抗性'],
      ['Minions deal 21% increased Damage', '增加 21% 召喚物造成的傷害'],
      ['+13 to Strength and Dexterity', '+13 點力量與敏捷'],
    ];
    for (const [en, expectedTw] of poe2Cases) {
      const localized = localizeStatLine(en, 'zh-TW', 'poe2');
      expect(localized).toBe(expectedTw);
      expect(normalizeStatLineToPoe2En(localized, { item: true, target: 'import' })).toBe(en);
    }

    // Preserve legacy 2-argument caller behavior
    expect(localizeStatLine('+10% to all Elemental Resistances', 'zh-TW').replace(/\s/g, '')).toBe('+10%全部元素抗性');
  });

  it('round-trips all 7 PoE 2 1.0 Trap craft affix templates losslessly in CN and TW', () => {
    const trapLines = [
      '12% increased Cooldown Recovery Rate for throwing Traps',
      '+1 to Trap Limit',
      'Skills which Throw Traps have +1 Cooldown Use',
      '18% increased Hazard Area of Effect',
      '25% increased Hazard Immobilisation buildup',
      '30% increased Immobilisation Buildup with Ambushing Skills',
      'You can apply +1 Maximum Impales on targets',
    ];
    for (const en of trapLines) {
      for (const locale of ['zh-CN', 'zh-TW'] as const) {
        const localized = localizeStatLine(en, locale, 'poe2');
        expect(localized).not.toMatch(/[A-Za-z]/);
        expect(normalizeStatLineToEn(localized, 'poe2')).toBe(en);
      }
    }
  });

  it('unwraps PoE rich-text tags and normalizes real Tencent PoE 2 1.0 extra-damage & ES threshold lines', () => {
    expect(normalizeStatLineToEn('获得技能：<underline>{卡古兰残片}', 'poe2')).toBe('Grants Skill: Remnants of Kalguur');
    expect(normalizeStatLineToEn('获得等同于13%伤害的额外混沌伤害', 'poe2')).toBe(
      'Gain 13% of Damage as Extra Chaos Damage',
    );
    expect(normalizeStatLineToEn('获得等同于 10% 伤害的额外冰冷伤害', 'poe2')).toBe(
      'Gain 10% of Damage as Extra Cold Damage',
    );
    expect(normalizeStatLineToEn('获得等同于5%伤害的额外所有元素伤害', 'poe2')).toBe(
      'Gain 5% of Damage as Extra Damage of all Elements',
    );
    expect(normalizeStatLineToPoe2En('获得等同于5%伤害的额外所有元素伤害', { target: 'import' })).toBe(
      'Gain 5% of Damage as Extra Damage of all Elements',
    );
    expect(normalizeStatLineToPoe2En('获得等同于5%伤害的额外所有元素伤害')).toBe(
      'Gain 5% of Damage as Extra Fire Damage\nGain 5% of Damage as Extra Cold Damage\nGain 5% of Damage as Extra Lightning Damage',
    );
    expect(normalizeStatLineToEn('在场的友军获得等同于23%伤害的额外混沌伤害', 'poe2')).toBe(
      'Allies in your Presence Gain 23% of Damage as Extra Chaos Damage',
    );
    expect(normalizeStatLineToEn('在场的敌人获得等同于6%伤害的额外混沌伤害', 'poe2')).toBe(
      'Enemies in your Presence Gain 6% of Damage as Extra Chaos Damage',
    );
    expect(normalizeStatLineToEn('当你在场时，伙伴获得 等同于20%伤害的额外随机元素伤害', 'poe2')).toBe(
      'Companions in your Presence Gain 20% of Damage as Extra Damage of a random Element',
    );
    expect(normalizeStatLineToEn('若你可以获得暴击球，则在场的友军直接获得相应的暴击球', 'poe2')).toBe(
      'If you would gain a Power Charge, Allies in your Presence gain that Charge instead',
    );
    expect(normalizeStatLineToEn('Bonded: 获得等同于8%伤害的额外物理伤害', 'poe2')).toBe(
      'Bonded: Gain 8% of Damage as Extra Physical Damage',
    );
    expect(normalizeStatLineToEn('羁绊：获得等同于8%伤害的额外物理伤害', 'poe2')).toBe(
      'Bonded: Gain 8% of Damage as Extra Physical Damage',
    );
    expect(normalizeStatLineToEn('最大能量护盾的10%加入你的晕眩阈值', 'poe2')).toBe(
      'Add 10% of maximum Energy Shield to your Stun Threshold',
    );
    expect(normalizeStatLineToEn('最大能量护盾的 15% 加入你的晕眩阈值', 'poe2')).toBe(
      'Add 15% of maximum Energy Shield to your Stun Threshold',
    );
    expect(normalizeStatLineToEn('最大能量护盾的10%加入你的异常状态阈值', 'poe2')).toBe(
      'Add 10% of maximum Energy Shield to your Ailment Threshold',
    );
    expect(normalizeStatLineToEn('最大能量护盾的 12% 加入你的异常状态阈值', 'poe2')).toBe(
      'Add 12% of maximum Energy Shield to your Ailment Threshold',
    );
  });

  it('localizes and round-trips PoE 2 socketed-tree Ruby/Emerald/Sapphire synergy jewel mods in CN and TW', () => {
    const cases: ReadonlyArray<readonly [string, string, string]> = [
      [
        'Blind Enemies on Hit while you have a Ruby and a Sapphire socketed in your tree',
        '天赋树中镶嵌有红玉与蓝玉时，击中致盲敌人',
        '天賦樹中鑲嵌有紅玉與藍玉時，擊中致盲敵人',
      ],
      [
        'Debilitate Enemies on Hit while you have an Emerald and a Sapphire socketed in your tree',
        '天赋树中镶嵌有翡翠与蓝玉时，击中使敌人疲惫',
        '天賦樹中鑲嵌有翠綠與藍玉時，擊中使敵人虛弱',
      ],
      [
        'Inflict Elemental Exposure on Hit while you have a Ruby and an Emerald socketed in your tree',
        '天赋树中镶嵌有红玉与翡翠时，击中施加元素曝露',
        '天賦樹中鑲嵌有紅玉與翠綠時，擊中施加元素曝露',
      ],
    ];
    for (const [en, expectedCn, expectedTw] of cases) {
      const cn = localizeStatLine(en, 'zh-CN', 'poe2');
      const tw = localizeStatLine(en, 'zh-TW', 'poe2');
      expect(cn).toBe(expectedCn);
      expect(tw).toBe(expectedTw);
      expect(cn).not.toMatch(/[A-Za-z]/);
      expect(tw).not.toMatch(/[A-Za-z]/);
      expect(normalizeStatLineToEn(cn, 'poe2')).toBe(en);
      expect(normalizeStatLineToEn(tw, 'poe2')).toBe(en);
    }
  });

  it('omits redundant parenthetical English labels in zh-CN and zh-TW UI messages', () => {
    const redundantRe = /\((?:Power Charges|Frenzy Charges|Endurance Charges|Uber|Inc%|More|Base|Increased|EHP)\)/;
    for (const locale of ['zh-CN', 'zh-TW'] as const) {
      for (const [key, value] of Object.entries(UI_MESSAGES[locale])) {
        expect(value, `${locale}.${key}`).not.toMatch(redundantRe);
      }
    }
    expect(UI_MESSAGES['zh-CN']['sidebar.ehp']).toBe('有效血池');
    expect(UI_MESSAGES['zh-TW']['sidebar.ehp']).toBe('有效血池');
    expect(UI_MESSAGES['zh-CN']['config.enemyPinnacle']).toBe('超级终局首领');
    expect(UI_MESSAGES['zh-TW']['config.enemyPinnacle']).toBe('終極首領');
    expect(UI_MESSAGES['zh-CN']['config.powerCharges']).toBe('暴击球');
    expect(UI_MESSAGES['zh-TW']['config.powerCharges']).toBe('暴擊球');
  });
});

describe('passive translations preserve distinct units and conditions', () => {
  it('does not apply versioned tree corrections to unrelated imports', () => {
    expect(normalizeStatLineToEn('对低血状态敌人的暴击伤害加成 +100%', 'poe1')).not.toContain('not on Low Life');
    expect(normalizeStatLineToPoe2En('满魔时魔力再生率提高 40%')).not.toContain('Full Life');
    expect(normalizeStatLineToPoe2En('变形时，怒火上限 12%')).not.toBe('+12 to maximum Rage while Shapeshifted');
  });

  it('keeps roll and divisor order in both locales', () => {
    for (const line of ['每有 2% 攻击格挡率，伤害提高 3%', '每有2%格擋率，增加3%傷害']) {
      expect(normalizeStatLineToPoe2En(line)).toBe('3% increased Damage per 2% Chance to Block');
    }
    expect(normalizeStatLineToEn('敏捷不提供固有的閃避值加成 每 15 點敏捷 +2% 法術傷害壓抑率', 'poe1'))
      .toContain('+2% Chance to Suppress Spell Damage per 15 Dexterity');
  });
});

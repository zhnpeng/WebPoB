import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GameId } from '@webpob/core';
import {
  UI_MESSAGES, localizeStatLine, normalizeStatLineToEn, normalizeStatLineToPoe2En,
  registerGemNameLookup, toTraditionalZh,
} from './index.js';

const locales = ['zh-CN', 'zh-TW'] as const;

function roundTrip(en: string, game: GameId) {
  return locales.map(locale => {
    const zh = localizeStatLine(en, locale, game);
    expect(zh, en).toMatch(/\p{Script=Han}/u);
    expect(zh, en).not.toMatch(/[a-z{}\[\]|]/i);
    expect(normalizeStatLineToEn(zh, game), zh).toBe(en);
    return zh;
  });
}

interface Unique {
  e: string[];
  variants?: { e: string[] }[];
  legacyVersions?: { e: string[] }[];
}

function uniques(game: GameId): Unique[] {
  const file = path.resolve(__dirname, '../../../apps/web/public/data', game + '-uniques.json');
  return JSON.parse(readFileSync(file, 'utf8')).uniques;
}

describe('Cold resistance in Traditional Chinese', () => {
  it.each([
    ['+14% to Cold and Lightning Resistances', '+14% 冰冷與閃電抗性'],
    ['+12% to Cold and Chaos Resistances', '+12% 冰冷與混沌抗性'],
    ['+13% to Fire and Cold Resistances', '+13% 火焰與冰冷抗性'],
    ['+27% to Cold Resistance', '+27% 冰冷抗性'],
    ['+2% to maximum Cold Resistance', '+2% 最大冰冷抗性'],
  ])('renders and imports %s', (en, tw) => {
    for (const game of ['poe1', 'poe2', undefined] as const) {
      expect(localizeStatLine(en, 'zh-TW', game)).toBe(tw);
      expect(normalizeStatLineToEn(tw, game)).toBe(en);
    }
  });

  it('retains proper names and the Simplified Chinese wording', () => {
    expect(localizeStatLine('冰霜之捷', 'zh-TW', 'poe1')).toBe('冰霜之捷');
    expect(localizeStatLine('+14% to Cold and Lightning Resistances', 'zh-CN', 'poe1')).toBe('+14% 冰霜与闪电抗性');
  });
});

describe('PoE 1 gem summaries and unique equipment', () => {
  const items = uniques('poe1');
  it.each([
    'Cursed enemies take 30% increased Physical Damage', 'Chains +2 times', 'Chains +1 time',
    '58% more Maximum Damage', '69% less Minimum Damage', '+100 to Evasion Rating while on Low Life',
    '+200 to Evasion Rating while on Low Life', 'Regenerate 3.5% of Life per second while on Low Life',
    '13% of Fire Damage from Hits taken as Cold Damage', '8% of Elemental Damage from Hits taken as Physical Damage',
    '+25% to Cold Resistance when Socketed with a Green Gem', '+14% to Lightning Resistance when Socketed with a Blue Gem',
    '+55% to Cold Resistance while affected by Herald of Ice', '23% reduced Cold Resistance',
    '15% increased Damage taken while on Full Energy Shield', '10% increased Movement Speed while Phasing',
    'You have Phasing while on Low Life', 'Cannot Leech Life', 'Cannot inflict Ignite', 'Arrows Pierce all Targets',
    'Lose 2 Rage per second', '+10 to Maximum Rage while wielding a Sword',
    "+35% to Critical Strike Multiplier if you've gained a Power Charge Recently",
    "12% increased Attack and Cast Speed if you've summoned a Totem Recently",
    "Totems' Action Speed cannot be modified to below Base Value",
    'Gain Arcane Surge after Channelling for 1 second', 'Gain Arcane Surge after Channelling for 3 seconds',
    'Trigger Level 11 Unseen Strike every 0.5 seconds while Phasing',
    'Grants Level (12-16) Precision', '+(90-150) to Evasion Rating while on Low Life',
    'Adds 1 to 4 Cold Damage to Attacks per 10 Dexterity',
    '75% increased Enchantment Modifier magnitudes',
    'With at least 40 Intelligence in Radius, Raised Spectres have a 25% chance to gain Soul Eater for 12 seconds on Kill',
  ])('round-trips %s', en => { roundTrip(en, 'poe1'); });

  it('uses built-in names before registration and resolves new gems in either direction', () => {
    expect(roundTrip('Grants Level 30 Precision', 'poe1')).toEqual(['获得 30 级精准', '獲得等級 30 的精準']);
    expect(roundTrip('Socketed Gems are Supported by Level 15 Pierce Support', 'poe1')).toEqual([
      '此物品上的宝石受到 15 级穿透辅助', '此物品插槽中的寶石受到等級 15 的穿透輔助',
    ]);
    const gems = [
      { en: 'Example', 'zh-CN': '示例技能', 'zh-TW': '範例技能' },
      { en: 'Example Link', 'zh-CN': '示例（辅）', 'zh-TW': '範例輔助' },
      { en: 'Trigger Craft', 'zh-CN': '使用技能时触发法术（工艺）', 'zh-TW': '使用技能時觸發法術（工藝）' },
      { en: "Witchhunter's Pyre", 'zh-CN': '猎巫人之柴堆', 'zh-TW': toTraditionalZh('猎巫人之柴堆') },
    ];
    registerGemNameLookup('poe1', (name, locale) => gems.find(gem => Object.values(gem).includes(name))?.[locale]);
    try {
      roundTrip('Grants Level 18 Example', 'poe1');
      roundTrip('Socketed Gems are Supported by Level 17 Example Link Support', 'poe1');
      roundTrip('Socketed Gems are Supported by Level 18 Trigger Craft Support', 'poe1');
      roundTrip("Grants Level 20 Witchhunter's Pyre", 'poe1');
      expect(localizeStatLine('Grants Level 18 Example', 'zh-TW', 'poe2')).toBe('Grants Level 18 Example');
    } finally {
      registerGemNameLookup('poe1', undefined);
    }
  });

  it('restores the exact wording of all level grants, supports, Harbingers and triggers', () => {
    const lines = items.flatMap(item => item.e).filter(en =>
      /^(Grants Level|Socketed Gems are Supported by Level|Triggers? Level|Grants Summon)/.test(en));
    expect(lines.length).toBeGreaterThanOrEqual(167);
    for (const line of lines) roundTrip(line, 'poe1');
  });

  it.each(locales)('localizes the first two explicit modifiers of every preview in %s', locale => {
    const lines = items.flatMap(item => item.e.slice(0, 2));
    expect(lines.length).toBeGreaterThanOrEqual(2537);
    expect(lines.filter(en => /[a-z]/i.test(localizeStatLine(en, locale, 'poe1')))).toEqual([]);
  });
});

describe('PoE 2 alternate equipment descriptions', () => {
  const items = uniques('poe2');
  const variants = items.flatMap(item => item.variants?.flatMap(v => v.e) ?? []);
  const legacy = items.flatMap(item => item.legacyVersions?.flatMap(v => v.e) ?? []);
  it.each(locales)('covers all variant and legacy explicit modifiers in %s', locale => {
    expect(variants.length).toBeGreaterThanOrEqual(277);
    expect(legacy.length).toBeGreaterThanOrEqual(1333);
    expect([...variants, ...legacy].filter(en => /[a-z]/i.test(localizeStatLine(en, locale, 'poe2')))).toEqual([]);
  });

  it('restores all 30 affected variant lines including the original articles', () => {
    const lines = variants.filter(en =>
      /^Legacy of (Granite|Ruby|Sapphire|Stibnite|Topaz)$|as though it was a (Gloves|Boots)$|(?:Stun Threshold|Life Regeneration per second|Critical Damage Bonus) per Socket filled$/.test(en));
    expect(lines).toHaveLength(30);
    expect(new Set(lines).size).toBe(10);
    for (const en of lines) roundTrip(en, 'poe2');
  });

  it.each([
    '2% chance to Recover all Life when you Kill an Enemy',
    'Abyssal Wasting also applies -12% to Cold Resistance',
    '+22 to Spirit while you have at least 200 Dexterity',
    '15% chance to gain Onslaught for 3 seconds when you kill an enemy affected by Abyssal Wasting',
    '10% chance to revive one of your Persistent Minions when you kill an enemy affected by Abyssal Wasting',
    'Enemies you kill while they are affected by Abyssal Wasting grant 100% increased Flask Charges',
  ])('restores signed and reordered rolls for %s', en => { roundTrip(en, 'poe2'); });

  it.each([
    ['Granite', '花岗岩', '花崗岩'], ['Ruby', '红玉', '紅玉'], ['Sapphire', '蓝玉', '藍玉'],
    ['Stibnite', '迷雾', '迷霧'], ['Topaz', '黄玉', '黃玉'],
  ])('names the %s flask in context', (name, cn, tw) => {
    expect(roundTrip('Legacy of ' + name, 'poe2')).toEqual([cn + '传承', tw + '傳承']);
  });

  it.each([
    'Used when you become Cursed', 'Hits against you have 23% reduced Critical Damage Bonus per Socket filled',
    'Trap Rearm time is 4 seconds\nTraps have 100% Surpassing Chance to Rearm',
    'Cold Damage also Contributes to Bleeding Magnitude\nFangs of Agnar inflicts Bleeding',
    '(2-4)% increased Chaos Damage for each Corrupted Item Equipped',
    'Warcries grant (1-2) Rage per 5 Power of Enemies in range',
    '10% less Movement and Skill Speed per Dodge Roll in the past 20 seconds',
  ])('preserves rolls and line breaks for %s', en => { roundTrip(en, 'poe2'); });

  it('hides PoB metadata and restores the local defence tag on item export', () => {
    const en = '{unscalable}Has +3 to Evasion Rating per 2 player levels';
    for (const locale of locales) {
      const zh = localizeStatLine(en, locale, 'poe2');
      expect(zh).not.toMatch(/[a-z{}]/i);
      expect(normalizeStatLineToPoe2En(zh, { item: true, target: 'export' })).toBe(en);
    }
  });
});

describe('PoE 1 Timeless keystones', () => {
  it.each([
    ['Kaom', '血之力量', '血之力量'],
    ['Rakiata', '战火淬炼', '戰火淬煉'],
    ['Akoya', '破链者', '破鏈者'],
    ['Nasima', '第二视界', '第二視界'],
    ['Maxarius', '超脱', '超脫'],
    ['Avarius', '信念之力', '信念之力'],
    ['Cadiro', '极致奢靡', '極致奢靡'],
    ['Victario', '极致炫耀', '極致炫耀'],
    ['Caspiro', '极致浮夸', '極致浮誇'],
    ['Vorana', '黑镰的训练', '黑鐮的訓練'],
    ['Uhtred', '星界算术', '星界算術'],
    ['Medved', '不破之环', '不破之環'],
    ['Tecrod', '压倒性仇恨', '壓倒性仇恨'],
    ['Ulaman', '权重交换', '權重交換'],
  ] as const)('uses the tree tooltip wording for %s', (id, cn, tw) => {
    const key = `timeless.keystone.${id}` as const;
    expect(UI_MESSAGES['zh-CN'][key]).toBe(cn);
    expect(UI_MESSAGES['zh-TW'][key]).toBe(tw);
  });

  it('uses exact Traditional Chinese characters for Aimed Shot and repeatable Bow Repeat lines', () => {
    expect(localizeStatLine('Aimed Shot', 'zh-TW', 'poe2')).toBe('瞄準射擊');
    const singular = 'Repeatable Attacks with this Bow Repeat +1 time if no enemies are in your Presence';
    const plural = 'Repeatable Attacks with this Bow Repeat +2 times if no enemies are in your Presence';
    const twSingular = localizeStatLine(singular, 'zh-TW', 'poe2');
    const twPlural = localizeStatLine(plural, 'zh-TW', 'poe2');
    expect(twSingular).toContain('重複');
    expect(twSingular).not.toContain('重復');
    expect(twPlural).toContain('重複');
    expect(twPlural).not.toContain('重復');
    expect(normalizeStatLineToEn(twSingular, 'poe2')).toBe(singular);
    expect(normalizeStatLineToEn(twPlural, 'poe2')).toBe(plural);
  });

  it('keeps "+N to Level of all Lightning Skills" distinct from Lightning Bolt skill grants in CN and TW', () => {
    for (const [locale, text] of [['zh-CN', '所有闪电技能等级 +3'], ['zh-TW', '所有閃電技能等級 +3']] as const) {
      expect(normalizeStatLineToEn(text, 'poe2'), locale).toBe('+3 to Level of all Lightning Skills');
      expect(normalizeStatLineToEn(text), locale).toBe('+3 to Level of all Lightning Skills');
    }
    expect(normalizeStatLineToEn('授予技能：等级 10 闪电', 'poe2')).toBe('Grants Skill: Level 10 Lightning Bolt');
  });
});

import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { localizeStatLine, normalizeStatLineToEn, normalizeStatLineToPoe2En } from '../normalizer.js';

// Browser tooltips and imports can run before the optional item catalog loads.
vi.mock('../officialItemTemplatesSource.js', () => ({ INITIAL_OFFICIAL_ITEM_TEMPLATES: [] }));

const data = JSON.parse(readFileSync(new URL(
  '../../../../apps/web/public/data/poe2-timeless-jewels.json', import.meta.url,
), 'utf8')) as {
  legionPassives: Record<string, { id: string; sd: string[] }>;
  conquerorKeystones: { stats: string[] }[];
};

function expectEnglish(line: string, english: string) {
  expect(normalizeStatLineToEn(line, 'poe2').toLowerCase(), line).toBe(english.toLowerCase());
  expect(normalizeStatLineToPoe2En(line, { target: 'import' }).toLowerCase(), line).toBe(english.toLowerCase());
}

describe('PoE 2 Timeless passives and jewel modifiers', () => {
  it.each(['zh-CN', 'zh-TW'] as const)('round-trips every passive and keystone in %s', locale => {
    const passives = Object.values(data.legionPassives).filter(p => /^(kalguur|abyss)_/.test(p.id));
    expect(passives).toHaveLength(77);
    expect(data.conquerorKeystones).toHaveLength(8);
    const lines = new Set([
      ...passives.flatMap(p => p.sd), ...data.conquerorKeystones.flatMap(k => k.stats),
      '+3 to Tribute', '+5 to Tribute', '20% increased Tribute',
      'Strength provides no inherent bonus to Maximum Life', '1% increased maximum Energy Shield per 2 Strength',
    ]);
    for (const line of lines) {
      const localized = localizeStatLine(line, locale, 'poe2');
      expect(localized, line).toMatch(/\p{Script=Han}/u);
      expect(localized, line).not.toMatch(/[a-zA-Z[\]|{}]/);
      expectEnglish(localized, line);
    }
  });

  it.each([5, 10, 17])('normalizes client Blind and Pierce lines at %i percent', n => {
    expectEnglish('击中敌人时有 ' + n + '% 的几率致盲敌人', n + '% chance to Blind Enemies on Hit');
    for (const line of ['有+' + n + '%滿溢機率穿透一個目標', '有 +' + n + '% 滿溢機率穿透一個目標',
      '穿透目标的溢出几率 +' + n + '%']) {
      expectEnglish(line, '+' + n + '% Surpassing chance to Pierce a target');
    }
  });

  it('recognizes the Chinese clients’ seed lines, spelling variants and conquest lines', () => {
    for (const [en, cn, tw] of [
      ['Vorana', '沃拉娜', '沃拉娜'], ['Medved', '梅德维德', '梅德韋德'],
      ['Medved', '梅德伟', '梅德偉'], ['Olroth', '欧罗什', '歐羅什'],
    ]) {
      const seed = 'Remembrancing 100 songworthy deeds by the line of ' + en;
      expectEnglish('纪念 100 件' + cn + '世系值得传唱的事迹', seed);
      expectEnglish('緬懷100個' + tw + '血脈值得歌頌的事蹟', seed);
    }
    for (const [en, cn, tw] of [
      ['Amanamu', '阿曼娜姆', '阿姆納姆'], ['Kulemak', '库勒马克', '庫勒馬克'],
      ['Kurgal', '古加尔', '古加爾'], ['Tecrod', '特克罗', '特克羅'], ['Ulaman', '乌拉曼', '烏拉曼'],
    ]) {
      const seed = 'Glorifying the defilement of 100 souls in tribute to ' + en;
      expectEnglish('赞颂以' + cn + '之名亵渎的 100 个灵魂', seed);
      expectEnglish('以100個玷污的靈魂榮耀' + tw + '之名', seed);
    }
    expectEnglish('范围内的天赋被卡古兰抑制', 'Passives in radius are Conquered by the Kalguur');
    expectEnglish('範圍內的天賦被卡古爾征服', 'Passives in radius are Conquered by the Kalguur');
    expectEnglish('范围内的天赋被深渊抑制', 'Passives in radius are Conquered by the Abyssals');
    expectEnglish('範圍內的天賦被深淵征服', 'Passives in radius are Conquered by the Abyss');
    expectEnglish('每有 10 点贡品，能量护盾上限提高 4%', '4% increased maximum Energy Shield per 10 Tribute');
    expectEnglish('每擁有10奉獻，你產生的痕跡增加2%效果', 'Remnants you create have 2% increased effect per 10 Tribute');
  });
});

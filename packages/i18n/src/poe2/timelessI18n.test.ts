import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { TimelessJewelDataset } from '@webpob/core';
import {
  localizeStatLine,
  matchPoe2TimelessNotable,
  normalizeStatLineToEn,
  normalizeStatLineToPoe2En,
} from '../normalizer.js';
import { POE2_TIMELESS_DESECRATED_OVERRIDES } from './statTemplates.js';
import { toSimplifiedZh } from '../traditional.js';

// Browser tooltips and imports can run before the optional item catalog loads.
vi.mock('../officialItemTemplatesSource.js', () => ({ INITIAL_OFFICIAL_ITEM_TEMPLATES: [] }));

const data = JSON.parse(readFileSync(new URL(
  '../../../../apps/web/public/data/poe2-timeless-jewels.json', import.meta.url,
), 'utf8')) as TimelessJewelDataset & {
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

it.each([false, true])('distinguishes TW regeneration from recovery with item catalog loaded = %s', async loaded => {
  vi.resetModules();
  const normalizer = await import('../normalizer.js');
  if (loaded) normalizer.registerOfficialItemTemplates(JSON.parse(readFileSync(new URL(
    '../../../../apps/web/public/data/i18n-item-templates.json', import.meta.url,
  ), 'utf8')));
  expect(normalizer.hasOfficialItemTemplatesLoaded()).toBe(loaded);
  for (const [line, stat] of [
    ['增加 20% 魔力恢復率', 'Regeneration'], ['增加20%魔力回復率', 'Regeneration'],
    ['增加 20% 魔力回復率', 'Regeneration'], ['增加 20% 魔力回復速度', 'Recovery'],
  ] as const) {
    const expected = '20% increased Mana ' + stat + ' Rate';
    expect(normalizer.normalizeStatLineToEn(line, 'poe2')).toBe(expected);
    expect(normalizer.normalizeStatLineToPoe2En(line, { target: 'import', item: true })).toBe(expected);
  }
});

describe('PoE 2 Undying Hate desecrated overrides', () => {
  const overrides = data.poe2SolverByTree!['1_0']!.desecratedOverrides;
  const modifierEn = 'One Conquered Notable Passive Skill becomes ';

  function expectCanonicalEnglish(line: string, english: string) {
    expect(normalizeStatLineToEn(line, 'poe2'), line).toBe(english);
    expect(normalizeStatLineToPoe2En(line, { target: 'import' }), line).toBe(english);
  }

  function expectCleanChinese(line: string) {
    expect(line).toMatch(/\p{Script=Han}/u);
    expect(line).not.toMatch(/[a-zA-Z[\]|{}]/);
  }

  it('keeps the offline catalog identical to the official override data', () => {
    expect(overrides).toHaveLength(25);
    expect(POE2_TIMELESS_DESECRATED_OVERRIDES).toEqual(
      overrides.map(({ id, hash, dn, dnZh, dnZhTw, sd, sdZh, sdZhTw }) => ({
        id, hash, en: dn, zhCn: dnZh, zhTw: dnZhTw, stats: sd, statsZh: sdZh, statsZhTw: sdZhTw,
      })),
    );
  });

  it.each(['zh-CN', 'zh-TW'] as const)('round-trips all 27 override stat lines in %s', locale => {
    expect(overrides.flatMap(override => override.sd)).toHaveLength(27);
    for (const { sd, sdZh, sdZhTw } of overrides) {
      const expected = locale === 'zh-CN' ? sdZh : sdZhTw;
      for (const [index, line] of sd.entries()) {
        const localized = localizeStatLine(line, locale, 'poe2');
        expect(localized, line).toBe(expected[index]);
        expectCleanChinese(localized);
        expectCanonicalEnglish(localized, line);
        if (locale === 'zh-TW') {
          const threshold = line.includes('200 Tribute') ? 200 : 100;
          for (const prefix of ['若你有至少', '若你至少有', '若你至少擁有']) {
            const cleanVariant = localized.replace(/^若你[^，]+，/, prefix + threshold + '貢禮，');
            expectCanonicalEnglish(cleanVariant, line);
          }
        }
      }
      if (sd.length > 1) {
        const localized = localizeStatLine(sd.join('\n'), locale, 'poe2');
        expect(localized).toBe(expected.join('\n'));
        expectCanonicalEnglish(localized, sd.join('\n'));
      }
    }
  });

  it('round-trips every replacement modifier and client spelling variant', () => {
    for (const { dn, dnZh, dnZhTw } of overrides) {
      const english = modifierEn + dn;
      const cn = '一个被抑制的核心天赋变为 ' + dnZh;
      const tw = '一個被征服的核心天賦技能變為 ' + dnZhTw;
      expect(localizeStatLine(english, 'zh-CN', 'poe2')).toBe(cn);
      expect(localizeStatLine(english, 'zh-TW', 'poe2')).toBe(tw);
      expect(localizeStatLine(english.toLowerCase(), 'zh-TW', 'poe2')).toBe(tw);
      expectCanonicalEnglish(english.toUpperCase(), english);
      for (const line of [
        cn, tw,
        '一个被征服的核心天赋变为' + dnZh,
        '一个被征服的核心天赋技能变为 ' + dnZh,
        '一个被抑制的核心天赋变成 ' + dnZh,
        '一个被抑制的核心天赋技能变成 ' + dnZh,
        '被抑制的核心天赋变为' + dnZh,
        '被抑制的核心天赋技能变成 ' + dnZh,
        '一個被征服的核心天賦變成' + dnZhTw,
        '一個被征服的顯著天賦技能變成 ' + dnZhTw,
        '一個被抑制的核心天賦變為' + dnZhTw,
        '一個被抑制的核心天賦技能變成 ' + dnZhTw,
        toSimplifiedZh(tw),
      ]) {
        expectCleanChinese(line);
        expectCanonicalEnglish(line, english);
      }
      expectCanonicalEnglish('One Conquered Notable Passive Skill becomes ' + toSimplifiedZh(dnZhTw), english);
    }
  });

  it.each([['offline', null], ['official', data]] as const)('identifies each override in the %s catalog', (_, dataset) => {
    for (const { dn, dnZh, dnZhTw, sd, sdZh, sdZhTw } of overrides) {
      for (const name of [dn, dnZh, dnZhTw, toSimplifiedZh(dnZhTw)]) {
        // Names take precedence even when two overrides share identical stats.
        expect(matchPoe2TimelessNotable({ name, stats: [] }, dataset), name).toEqual({
          en: dn, jewelType: 'Undying Hate',
        });
      }
      for (const stats of [sd, sdZh, sdZhTw]) {
        expect(matchPoe2TimelessNotable({ stats }, dataset)?.jewelType, dn).toBe('Undying Hate');
      }
    }
  });

  it('indexes names supplied by the tree dataset', () => {
    const solver = data.poe2SolverByTree!['1_0']!;
    const row = { ...overrides[0]!, dnZh: '合成替换名称' };
    const dataset: TimelessJewelDataset = {
      poe2SolverByTree: { '1_0': { ...solver, desecratedOverrides: [row] } },
    };
    const replacement = { name: row.dnZh, stats: [] };
    expect(matchPoe2TimelessNotable(replacement, null)).toBeUndefined();
    expect(matchPoe2TimelessNotable(replacement, dataset)).toEqual({ en: row.dn, jewelType: 'Undying Hate' });
  });
});

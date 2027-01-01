import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { TimelessJewelDataset } from '@webpob/core';
import { POE2_TIMELESS_DESECRATED_PASSIVE_GRANTS, t } from '../index.js';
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

function expectCanonicalEnglish(line: string, english: string) {
  expect(normalizeStatLineToEn(line, 'poe2'), line).toBe(english);
  expect(normalizeStatLineToPoe2En(line), line).toBe(english);
  expect(normalizeStatLineToPoe2En(line, { target: 'import', item: true }), line).toBe(english);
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

describe('PoE 2 Timeless conqueror names', () => {
  it.each([
    ['Vorana', '沃拉娜', ['弗拉娜']],
    ['Medved', '梅德维德', ['梅德伟德', '梅德韦德', '梅德伟', '梅德偉德', '梅德韋德']],
    ['Olroth', '欧罗什', ['奥尔罗斯', '奥罗斯', '奧爾羅斯']],
  ] as const)('localizes the %s seed and accepts legacy names', (conqueror, cn, aliases) => {
    const en = `Remembrancing 100 songworthy deeds by the line of ${conqueror}`;
    expect(t('zh-CN', `timeless.conqueror.${conqueror}`)).toBe(cn);
    expect(localizeStatLine(en, 'zh-CN', 'poe2')).toBe(`纪念 100 件${cn}世系值得传唱的事迹`);
    for (const name of [cn, ...aliases]) {
      expectCanonicalEnglish(`纪念 100 件${name}世系值得传唱的事迹`, en);
    }
  });

  it.each([
    ['Amanamu', '阿曼娜姆', ['阿曼纳姆', '阿姆纳姆', '阿曼納姆']],
    ['Kulemak', '库勒马克', ['库雷马克', '庫勒馬克']],
    ['Kurgal', '古加尔', ['库尔加尔', '库加尔', '库尔加', '庫加爾']],
    ['Tecrod', '特克罗', ['特克罗德', '泰克罗德', '特克羅德']],
    ['Ulaman', '乌拉曼', ['尤拉曼', '烏拉曼']],
  ] as const)('localizes the %s seed and accepts legacy names', (conqueror, cn, aliases) => {
    const en = `Glorifying the defilement of 100 souls in tribute to ${conqueror}`;
    expect(t('zh-CN', `timeless.conqueror.${conqueror}`)).toBe(cn);
    expect(localizeStatLine(en, 'zh-CN', 'poe2')).toBe(`赞颂以${cn}之名亵渎的 100 个灵魂`);
    for (const name of [cn, ...aliases]) {
      expectCanonicalEnglish(`赞颂以${name}之名亵渎的 100 个灵魂`, en);
      expectCanonicalEnglish(`以100个玷污的灵魂荣耀${name}之名`, en);
      if (conqueror !== 'Kulemak') {
        expectCanonicalEnglish(`征服 100 个受${name}奴役的灵魂`, `Subjugating 100 souls in the thrall of ${conqueror}`);
      }
    }
  });

  it('uses the Tencent Tecrod spelling in older subjugation lines', () => {
    const en = 'Subjugating 100 souls in the thrall of Tecrod';
    expect(localizeStatLine(en, 'zh-CN', 'poe2')).toBe('征服 100 个受特克罗奴役的灵魂');
    expect(localizeStatLine(en, 'zh-TW', 'poe2')).toBe('征服 100 個受特克羅德奴役的靈魂');
  });
});

describe('PoE 2 Undying Hate desecrated passive grants', () => {
  it('matches the game data for every attribute and small passive roll', () => {
    const { mods } = JSON.parse(readFileSync(new URL(
      '../../../../apps/web/public/data/poe2-item-mods.json', import.meta.url,
    ), 'utf8')) as { mods: { id: string; p: string; w: Record<string, number>; s: string[]; sz: string[]; stw: string[] }[] };
    const grants = mods.filter(mod => mod.p === 'desecrated' && (mod.w.historic_abyss_jewel_1 || mod.w.historic_abyss_jewel_2));
    expect(grants).toHaveLength(18);
    expect(grants.filter(mod => mod.w.historic_abyss_jewel_1)).toHaveLength(5);
    expect(POE2_TIMELESS_DESECRATED_PASSIVE_GRANTS).toEqual(grants.map(mod => {
      const [range, min, max] = mod.s[0]!.match(/\((\d+)-(\d+)\)/)!;
      const en = mod.s[0]!.replace(range, '{0}');
      return {
        id: mod.id,
        scope: mod.w.historic_abyss_jewel_1 ? 'attribute' : 'small',
        min: Number(min),
        max: Number(max),
        en,
        zhCn: mod.sz[0]!.replace(range, '{0}'),
        zhTw: mod.stw[0]!.replace(range, '{0}'),
        grantEn: en.split(' also grant ')[1],
      };
    }));
  });

  it.each(POE2_TIMELESS_DESECRATED_PASSIVE_GRANTS)('round-trips all rolls for $id', grant => {
    for (let value = grant.min; value <= grant.max; value++) {
      const render = (template: string) => template.replace('{0}', String(value));
      const en = render(grant.en);
      const cn = render(grant.zhCn);
      const tw = render(grant.zhTw);
      for (const english of [en, en.toLowerCase(), en.replace(/\b(?:damage|rate)\b/gi, word => word.toUpperCase())]) {
        expect(localizeStatLine(english, 'zh-CN', 'poe2')).toBe(cn);
        expect(localizeStatLine(english, 'zh-TW', 'poe2')).toBe(tw);
      }
      expectCanonicalEnglish(cn, en);
      for (const verb of ['还会提供', '还会使', '同时提供', '也会提供', '也会使']) {
        expectCanonicalEnglish(cn.replace(/还会(?:提供|使)/, verb), en);
      }

      const twWithSkill = tw.replace(/天賦(?:技能)?/, '天賦技能');
      const twWithoutSkill = tw.replace('技能', '');
      for (const line of new Set([tw, twWithSkill, twWithoutSkill])) {
        const spaced = line.replace('也會賦予', '也會賦予 ').replace(/(\d+%?)/, '$1 ');
        expectCanonicalEnglish(line, en);
        expectCanonicalEnglish(spaced, en);
        for (const verb of ['還會提供', '同時提供', '也會提供', '也會使']) {
          expectCanonicalEnglish(spaced.replace('也會賦予', verb), en);
        }
      }

      if (grant.grantEn === '+{0} to Tribute') {
        expectCanonicalEnglish(cn.replace(' 贡品', ' 点贡品'), en);
        expectCanonicalEnglish(tw.replace('貢禮', '點貢禮'), en);
        expectCanonicalEnglish(twWithoutSkill.replace('貢禮', ' 點 貢禮').replace('賦予+', '賦予 +'), en);
      }
    }
  });

  it.each([
    ['Attribute', '属性', '屬性'],
    ['Small', '小型', '小型'],
    ['Notable', '核心', '核心'],
  ])('preserves the generic %s grant format', (scope, cnScope, twScope) => {
    const stat = scope === 'Attribute' ? '+2 to maximum Life' : '+2 to Intelligence';
    const en = `Conquered ${scope} Passive Skills also grant ${stat}`;
    const zh = scope === 'Attribute' ? '+2 生命' : '+2 智慧';
    const cn = `被抑制的${cnScope}天赋技能还会提供 ${zh}`;
    const tw = `被抑制的${twScope}天賦技能還會提供 ${zh}`;
    expectCanonicalEnglish(cn, en);
    expectCanonicalEnglish(tw, en);
    expect(localizeStatLine(en, 'zh-CN', 'poe2')).toBe(
      `被抑制的${cnScope}天赋技能还会提供 ${localizeStatLine(stat, 'zh-CN', 'poe2')}`,
    );
    expect(localizeStatLine(en, 'zh-TW', 'poe2')).toBe(
      `被抑制的${twScope}天賦技能還會提供 ${localizeStatLine(stat, 'zh-TW', 'poe2')}`,
    );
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

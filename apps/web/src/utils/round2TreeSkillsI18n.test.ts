import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { GemDefinition } from '@webpob/core';
import {
  applyLocaleOverlayToClusters, createEmptyBuild, hydrateCompactTree, registerLocaleOverlay,
  type CompactClusterNotablesPayload,
} from '@webpob/data';
import { localizeStatLine } from '@webpob/i18n';
import { GemEngravingPanel } from '../components/GemEngravingPanel';
import { formatClusterNotable, formatPassiveEffectStats, formatPassiveNodeDisplayStats, formatTimelessNodeTitle } from '../components/PassiveTreeCanvas';
import { buildGemDetailViewModel } from './gemEngravingModel';
import { getLocalizedGemStatLines, localizeGemTag } from './skillsDpsAndSpectre';
import { resolvePoe1TimelessPassiveNameZh } from './poe1/poe1TimelessNodeTooltip';

const data = (file: string) => JSON.parse(readFileSync(new URL('../../public/data/' + file + '.json', import.meta.url), 'utf8'));
const gem: GemDefinition = {
  game: 'poe1', id: 'test', name: { en: 'Test', zh: '测试' }, category: 'active',
  tags: ['grants_active_skill'], color: 'blue', stats: [], modFlags: 0, keywordFlags: 0,
};

it.each(['poe1', 'poe2'] as const)('renders readable detail tags for every %s gem tag', game => {
  const gems: { tags: string[] }[] = data(game + '-gems').gems;
  const tags = [...new Set(gems.flatMap(g => g.tags))];
  const detail = buildGemDetailViewModel({ ...gem, game, tags }, 20, 0, 'en');
  expect(detail.tags).toContain('Grants Active Skill');
  expect(detail.tags.join(' ')).not.toContain('_');
  expect(localizeGemTag('grants_active_skill', 'zh-CN')).toBe('赋予技能');
  expect(localizeGemTag('grants_active_skill', 'zh-TW')).toBe('賦予技能');
});

it.each([
  ['en', 'Skill Group 7', 'Main Skill', 'Skill Group 4'],
  ['zh-CN', '技能组 7', '主技能', '技能组 4'],
  ['zh-TW', '技能組 7', '主技能', '技能組 4'],
] as const)('renders localized engraving target options and preserves custom labels in %s', (locale, numbered, main, fallback) => {
  const build = createEmptyBuild('poe1');
  build.skills = ['Skill Group 7', 'Main Skill', 'My Boss Setup', ''].map((label, i) => ({
    id: 'group-' + i, label, enabled: true, gems: [],
  }));
  const html = renderToStaticMarkup(createElement(GemEngravingPanel, {
    build, locale, gemsCatalog: [gem], query: '', onQueryChange() {}, onClose() {}, onEquipGem() {},
  }));
  [numbered, main, 'My Boss Setup', fallback].forEach((label, i) => {
    expect(html).toContain('value="group-' + i + '">' + label + '</option>');
  });
  expect(build.skills[0]?.label).toBe('Skill Group 7');
});

it.each(['zh-CN', 'zh-TW'] as const)('retains gem effect positions and translates missing mechanics in %s', locale => {
  const stats = ['10% increased Damage', '+20 to maximum Life', '5% increased Attack Speed', 'Chains +2 times'];
  const lines = getLocalizedGemStatLines({
    ...gem, stats, statsZh: ['伤害提高 10%', '', '攻击速度提高 5%'], statsZhTw: ['增加 10% 傷害', stats[1]!],
  }, locale);
  expect(lines[0]).toBe(locale === 'zh-CN' ? '伤害提高 10%' : '增加 10% 傷害');
  expect(lines[1]).toBe(localizeStatLine(stats[1]!, locale, 'poe1'));
  expect(lines[2]).toContain('5%');
  expect(lines[3]).toContain('2');
  const mechanics = getLocalizedGemStatLines({ ...gem, stats: [
    'Cursed enemies take 30% increased Physical Damage', '58% more Maximum Damage', '69% less Minimum Damage',
    'Repeats 2 additional times', '22% more Damage on First Repeat', '44% more Damage on Second Repeat',
    'Deal no Chaos Damage', 'Fires 2 additional Projectiles', 'Projectiles Fork', '38% more Minion Damage',
  ] }, locale);
  expect(mechanics).toHaveLength(10);
  expect([...lines, ...mechanics].join(' ')).not.toMatch(/[a-z]/i);
});

it.each(['zh-CN', 'zh-TW'] as const)('indexes the same per-line cluster translations shown in tooltips in %s', locale => {
  const n = {
    en: 'Test', zh: '测试', zhTw: '測試', st: ['First', '+20 to maximum Life', 'Third'],
    sz: ['第一条', 'English filler', '第三条'], szTw: ['第一項', ''],
  };
  const row = formatClusterNotable(n, locale);
  expect(row.stats).toEqual([
    locale === 'zh-TW' ? '第一項' : '第一条',
    localizeStatLine(n.st[1]!, locale, 'poe1'),
    locale === 'zh-TW' ? '第三條' : '第三条',
  ]);
  for (const line of row.stats) expect(row.searchText).toContain(line);
  expect(row.searchText).toContain('maximum life');
});

it('keeps all 308 cluster names and 710 stat positions searchable before and after TW hydration', () => {
  const payload: CompactClusterNotablesPayload = data('poe1-clusters');
  const notables = Object.values(payload.notables);
  expect(notables).toHaveLength(308);
  for (const hydrated of [false, true]) {
    if (hydrated) {
      registerLocaleOverlay('poe1', 'zh-TW', data('poe1-i18n-zh-TW'));
      applyLocaleOverlayToClusters(notables);
    }
    for (const locale of ['zh-CN', 'zh-TW'] as const) {
      let count = 0;
      for (const n of notables) {
        const row = formatClusterNotable(n, locale);
        expect(row.label, n.en).toMatch(/[\u3400-\u9fff]/);
        expect(row.searchText).toContain(row.label.toLowerCase());
        expect(row.stats).toEqual(formatPassiveEffectStats({ stats: n.st, statsZh: n.sz, statsZhTw: n.szTw }, locale, 'poe1'));
        for (const line of row.stats) expect(row.searchText).toContain(line.toLowerCase());
        if (hydrated && locale === 'zh-TW') expect(row.stats).toEqual(n.szTw);
        count += row.stats.length;
      }
      expect(count).toBe(710);
    }
  }
});

it.each(['3_28', '3_30'])('preserves Bastion of Elements allocation wording in the TW tooltip on %s', version => {
  registerLocaleOverlay('poe1', 'zh-TW', data('poe1-i18n-zh-TW'));
  const node = hydrateCompactTree(data('poe1-tree-' + version)).nodes[4917]!;
  const lines = formatPassiveNodeDisplayStats(node, 'zh-TW', 'poe1');
  expect(lines).toContain('配置時觸發等級 20 的始祖聖盾');
  expect(lines).toContain('每個配置的核心天賦使始祖聖盾可以承受 75 元素傷害');
  expect(lines.join(' ')).not.toMatch(/設定時|每個設定的/);
});

it('retains the passive title and displays localized effects for Timeless additions', () => {
  const name = { en: 'Original', zh: '原天赋', zhTw: '原天賦' };
  const rows: { kind: string; dn: string; sd: string[] }[] = Object.values(data('poe1-timeless-jewels').legionPassives);
  const additions = rows.filter(row => row.kind === 'addition');
  expect(additions).toHaveLength(337);
  for (const { dn, sd } of additions) {
    const ann = { mode: 'add' as const, jewelNodeId: 1, jewelName: 'Test', jewelType: 'Test', newNameEn: dn, stats: sd };
    if (/^(?:Notable \d+$|Add )/.test(dn)) expect(resolvePoe1TimelessPassiveNameZh(dn)).toBeUndefined();
    expect(formatTimelessNodeTitle(name, ann, 'en')).toBe('Original');
    expect(formatTimelessNodeTitle(name, ann, 'zh-CN')).toBe('原天赋');
    expect(formatTimelessNodeTitle(name, ann, 'zh-TW')).toBe('原天賦');
    for (const locale of ['zh-CN', 'zh-TW'] as const) {
      const effects = formatPassiveEffectStats(ann, locale, 'poe1');
      expect(effects, dn).toHaveLength(sd.length);
      expect(effects.join(' '), dn).not.toMatch(/[a-z]{3,}/i);
    }
  }
});

it('uses the requested TW tree and build terminology and CN finder terminology', () => {
  const component = (name: string) => readFileSync(new URL('../components/' + name + '.tsx', import.meta.url), 'utf8');
  const canvas = component('PassiveTreeCanvas');
  expect(canvas).toContain('關鍵天賦與珠寶插槽僅限共用天賦點配置');
  expect(canvas).toContain('背景 Web Worker 計算高收益核心天賦熱力圖（橙=DPS / 藍=EHP）');
  expect(canvas).toContain('永恆珠寶 (軍團關鍵天賦)');
  expect(canvas).toContain('選擇經典軍團永恆珠寶與征服者關鍵天賦');
  expect(component('SkillsTab')).toContain('目前流派職業');
  expect(component('poe1/TimelessJewelFinderModal')).toContain('基石天赋、伤害');
  expect(component('poe2/Poe2JewelWorkshopModal')).toContain("kalguur_keystone_2: { zh: '循证的训诫', zhTw: '循環教義' }");
});

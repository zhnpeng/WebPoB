import { readFileSync } from 'node:fs';
import type { GemDefinition } from '@webpob/core';
import { expect, it } from 'vitest';
import { importBuildFromCode } from '@webpob/codec';
import {
  applyLocaleOverlayToTree, getTreeForGame, hydrateCompactTree, registerClusterNotables,
  registerLocaleOverlay, registerTreeData, type CompactItemModEntry,
} from '@webpob/data';
import { localizeStatLine, localizeText } from '@webpob/i18n';
import { formatPassiveEffectStats, formatPassiveNodeDisplayStats } from '../components/PassiveTreeCanvas';
import { createItemModFormatter } from '../components/ItemsTab';
import { formatModTemplateLines } from '../components/poe2/CraftingSimulatorTab';
import { synthesizePoE1ClusterSubgraphs } from './poe1/clusterSubgraphLayout';
import { formatDefaultBuildName } from './buildDisplayLabels';
import { getLocalizedGemStatLines, importedSpectreName, localizeGemTag } from './skillsDpsAndSpectre';

const data = (file: string) => JSON.parse(readFileSync(new URL('../../public/data/' + file + '.json', import.meta.url), 'utf8'));
const locales = ['zh-CN', 'zh-TW'] as const;

it('uses official mastery and cluster lines across all PoE 1 fixture trees', () => {
  registerClusterNotables(data('poe1-clusters'));
  for (const version of ['3_28', '3_29', '3_30']) {
    registerTreeData(hydrateCompactTree(data('poe1-tree-' + version)));
  }
  registerLocaleOverlay('poe1', 'zh-TW', data('poe1-i18n-zh-TW'));
  const fixtures = JSON.parse(readFileSync(new URL('../../../../fixtures/ninja/poe1-builds.json', import.meta.url), 'utf8'));
  let masteryCount = 0;
  let clusterCount = 0;
  for (const { pobCode } of fixtures.builds) {
    const { build } = importBuildFromCode(pobCode);
    const tree = getTreeForGame('poe1', build.tree.treeVersion);
    applyLocaleOverlayToTree(tree);
    for (const [id, chosen] of Object.entries(build.tree.masteryEffects)) {
      const node = tree.nodes[Number(id)]!;
      for (const locale of locales) {
        const lines = formatPassiveNodeDisplayStats(node, locale, 'poe1', chosen);
        expect(lines.join(' '), id).toMatch(/[\u3400-\u9fff]/);
        expect(lines.join(' '), id).not.toMatch(/[a-z]{3,}/i);
      }
      masteryCount++;
    }
    for (const node of synthesizePoE1ClusterSubgraphs(build, tree).flatMap(g => g.nodes)) {
      for (const locale of locales) {
        const lines = formatPassiveEffectStats(node, locale, 'poe1');
        expect(lines.join(' '), node.name).not.toMatch(/[a-z]{3,}/i);
        if (locale === 'zh-TW' && node.name === 'Primordial Bond') expect(lines).toEqual(node.statsZhTw);
      }
      clusterCount += node.stats.length;
    }
  }
  expect(masteryCount).toBeGreaterThanOrEqual(33);
  expect(clusterCount).toBeGreaterThanOrEqual(151);
});

it('uses the active version for allocation enchantments in either input language', () => {
  const tree = hydrateCompactTree(data('poe2-tree-0_5'));
  registerLocaleOverlay('poe2', 'zh-TW', data('poe2-i18n-zh-TW'));
  applyLocaleOverlayToTree(tree);
  const node = Object.values(tree.nodes).find(n => n.name.en === 'Arcane Intensity')!;
  for (const locale of locales) {
    const format = createItemModFormatter(tree, 'poe2', locale);
    const label = localizeText(node.name, locale);
    expect(label).not.toMatch(/[a-z]/i);
    expect(format('Allocates Arcane Intensity')).toContain(label);
    expect(format('配置 Arcane Intensity')).toContain(label);
  }
});

it('retains partial translations and consumes wrapped continuations once', () => {
  const mod: CompactItemModEntry = {
    id: 'test', p: 'item', t: 'P', g: 'test', lv: 1, w: {},
    s: ['First', '+10 to Strength'], sz: ['第一条'], stw: ['第一條'],
  };
  const mods: CompactItemModEntry[] = data('poe2-item-mods').mods;
  for (const locale of locales) {
    expect(formatModTemplateLines(mod, locale)).toEqual([
      locale === 'zh-TW' ? '第一條' : '第一条', localizeStatLine(mod.s[1]!, locale, 'poe2'),
    ]);
    const wrapped = mods.find(m => m.id === 'HandWrapsDecayInfluenceIgniteMagnitude1')!;
    expect(formatModTemplateLines(wrapped, locale)).toEqual(locale === 'zh-TW' ? wrapped.stw : wrapped.sz);
  }
});

it('displays localized tags, imported spectres and game-specific stat fallbacks', () => {
  for (const tag of ['low_max_level', 'golem', 'blink', 'blessing', 'pact', 'random_element']) {
    expect(localizeGemTag(tag, 'en')).not.toContain('_');
    for (const locale of locales) expect(localizeGemTag(tag, locale)).not.toBe('技能');
  }
  expect(localizeGemTag('Active_blocking', 'en')).toBe('Active Blocking');
  expect(localizeGemTag('active_blocking', 'zh-CN')).toBe('主动格挡');
  expect(localizeGemTag('active_blocking', 'zh-TW')).toBe('主動格擋');
  expect(localizeGemTag('cold', 'zh-TW')).toBe('冰冷');
  expect(localizeText(importedSpectreName, 'zh-TW')).toBe('已匯入的幽魂');
  const gem: GemDefinition = {
    id: 'test', game: 'poe2', stats: ['First', 'Fires 5 additional Projectiles'],
    statsZh: ['第一条'], statsZhTw: ['第一條'], name: { en: 'Test', zh: '测试' },
    color: 'green', tags: [], category: 'active',
    modFlags: 0, keywordFlags: 0,
  };
  for (const locale of locales) {
    const lines = getLocalizedGemStatLines(gem, locale);
    expect(lines[1]).toBe(localizeStatLine(gem.stats[1]!, locale, 'poe2'));
  }
});

it.each([
  ['en', 'Unknown Class'], ['zh-CN', '未知职业'], ['zh-TW', '未知職業'],
] as const)('uses a localized class fallback only for unnamed builds in %s', (locale, fallback) => {
  for (const game of ['poe1', 'poe2'] as const) {
    expect(formatDefaultBuildName('', 'MissingClass', game, locale)).toBe(fallback);
    expect(formatDefaultBuildName('MissingClass', 'MissingClass', game, locale)).toBe('MissingClass');
  }
});

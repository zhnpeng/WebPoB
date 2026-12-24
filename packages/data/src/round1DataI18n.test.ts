import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { localizeStatLine, normalizeStatLineToEn, normalizeStatLineToPoe2En } from '@webpob/i18n';
import { findGemByName } from './gems.js';
import { hydrateCompactTree, registerGemsData } from './treeLoader.js';
import { registerTreeData } from './trees.js';
import { registerLocaleOverlay } from './localeOverlay.js';

const read = (file: string) => JSON.parse(fs.readFileSync(
  path.resolve(import.meta.dirname, '../../../apps/web/public/data', file + '.json'), 'utf8',
));

const locales = ['zh-CN', 'zh-TW'] as const;

it.each(['poe1', 'poe2'] as const)('round-trips %s skill grants with registered catalogs', game => {
  registerGemsData(game, read(game + '-gems'));
  registerLocaleOverlay(game, 'zh-TW', read(game + '-i18n-zh-TW'));
  const grants = game === 'poe1'
    ? ['Grants Skill: Level 11 Arc', 'Grants Skill: Fireball']
    : ['Grants Skill: Level 11 Crushing Fear', 'Grants Skill: Level 10 Rend'];
  if (game === 'poe2') {
    const families: { pool: string; tiers: { template: string }[] }[] = read('poe2-craft-mods').families;
    const bloodmarked = families.filter(f => f.pool === 'bloodmarked')
      .flatMap(f => f.tiers.map(t => t.template)).filter(line => line.startsWith('Grants Skill:'));
    expect(bloodmarked).toHaveLength(10);
    const uniques: { i?: string[] }[] = read('poe2-uniques').uniques;
    const implicitGrants = uniques.flatMap(u => u.i ?? []).filter(line => line.startsWith('Grants Skill:'));
    expect(implicitGrants).toHaveLength(192);
    grants.push(...bloodmarked, ...implicitGrants);
  }
  for (const locale of locales) {
    for (const line of grants) {
      const localized = localizeStatLine(line, locale, game);
      expect(localized, line).not.toMatch(/[a-z]/i);
      expect(normalizeStatLineToEn(localized, game), localized).toBe(line);
    }
  }
});

it.each([
  { game: 'poe1', version: '3_30', example: 'Twin Terrors', count: 702 },
  { game: 'poe2', version: '1_0', example: 'Sustainable Practices', count: 1328 },
] as const)('reverses $game allocations after a late TW overlay', ({ game, version, example, count }) => {
  const tree = hydrateCompactTree(read(game + '-tree-' + version));
  registerTreeData(tree);
  const notables = Object.values(tree.nodes).filter(node => node.kind === 'notable');
  const names = new Set(notables.map(node => node.name.en));
  expect(names.size).toBe(count);
  const line = 'Allocates ' + example;
  const pack = read(game + '-i18n-zh-TW');
  const temporary = structuredClone(pack);
  const scope = game === 'poe2' ? temporary.treeOverlays[version] : temporary;
  scope.nodes[notables.find(node => node.name.en === example)!.id] = '暫時天賦';
  registerLocaleOverlay(game, 'zh-TW', temporary);
  expect(normalizeStatLineToEn('配置 暫時天賦', game)).toBe(line);
  registerLocaleOverlay(game, 'zh-TW', pack);
  expect(normalizeStatLineToEn('配置 暫時天賦', game)).not.toBe(line);

  // A localized label can be shared across locales or by distinct notables.
  // Every unambiguous name must round-trip exactly, and ties must resolve to an owner.
  const owners = new Map<string, Set<string>>();
  for (const locale of locales) {
    const localized = localizeStatLine(line, locale, game);
    expect(localized).toMatch(/^配置 \p{Script=Han}+$/u);
    expect(normalizeStatLineToEn(localized, game)).toBe(line);
    for (const name of names) {
      const en = 'Allocates ' + name;
      const key = localizeStatLine(en, locale, game);
      if (!owners.has(key)) owners.set(key, new Set());
      owners.get(key)!.add(en);
    }
  }
  for (const [key, candidates] of owners) {
    const en = normalizeStatLineToEn(key, game);
    expect(en, key).not.toMatch(/\p{Script=Han}/u);
    expect(candidates, key).toContain(en);
  }
});

it('retains the eight official client names across curated gem merges and TW overlay registration', () => {
  const expected = {
    'Considered Casting': '細思施法',
    'Grim Feast': '冷酷之宴',
    'Hammer of the Gods': '眾神之錘',
    'Herald of Ice': '冰霜之捷',
    'Herald of Thunder': '閃電之捷',
    'Ice Strike': '霜星連擊',
    'Lightning Arrow': '閃電箭矢',
    Supercritical: '超暴擊',
  };
  const gems = registerGemsData('poe2', read('poe2-gems'));
  const check = () => {
    for (const [en, tw] of Object.entries(expected)) {
      const name = gems.find(g => g.name.en === en)?.name.zhTw;
      expect(name, en).toBe(tw);
      expect(name).not.toMatch(/[细飨众锤闪电击连]/u);
    }
  };
  check();
  registerLocaleOverlay('poe2', 'zh-TW', read('poe2-i18n-zh-TW'));
  check();
});

it('supplies all TW lines for the older totem node and the wrapped cluster notables', () => {
  const stats = read('poe1-i18n-zh-TW').clusterStats;
  const lines = read('poe2-i18n-zh-TW').nodeStats['45202'];
  expect(lines).toHaveLength(3);
  for (const line of lines) expect(line).toMatch(/圖騰/);
  expect(stats['Seeker Runes'].join('')).toContain('20% 烙印附著範圍，最多增加 100%');
  for (const line of [...lines, ...stats['Misery Everlasting'], ...stats['Replenishing Presence'], ...stats['Seeker Runes']]) {
    expect(line).toMatch(/[\u3400-\u9fff]/);
    expect(line).not.toMatch(/[a-z]/i);
  }
});

it('scopes Chinese support-suffix fallback strictly to supports and preserves collision guards', () => {
  registerGemsData('poe1', read('poe1-gems'));
  registerLocaleOverlay('poe1', 'zh-TW', read('poe1-i18n-zh-TW'));
  registerGemsData('poe2', read('poe2-gems'));
  registerLocaleOverlay('poe2', 'zh-TW', read('poe2-i18n-zh-TW'));

  // PoE 1 support-suffixed queries resolve strictly to support gems and never match active gems
  expect(findGemByName('poe1', '弹幕辅助')?.id).toBe('poe1_supportbarrage');
  expect(findGemByName('poe1', '盛怒辅助')?.id).toBe('poe1_supportrage');
  expect(findGemByName('poe1', '盛怒（辅）')?.id).toBe('poe1_supportrage');
  expect(findGemByName('poe1', '火葬辅助')?.id).toBe('poe1_supportpyre');
  expect(findGemByName('poe1', '火球辅助')).toBeUndefined();

  // PoE 2 support-suffixed queries resolve strictly to support gems and never match active gems
  expect(findGemByName('poe2', '撕扯辅助')?.id).toBe('poe2_tearsupport');
  expect(findGemByName('poe2', '撕扯（辅）')?.id).toBe('poe2_tearsupport');
  expect(findGemByName('poe2', '元素汇流辅助')?.id).toBe('poe2_elementalconfluencesupport');
  expect(findGemByName('poe2', '元素匯流輔助')?.id).toBe('poe2_elementalconfluencesupport');
  expect(findGemByName('poe2', '絕望輔助')?.id).toBe('poe2_desperationsupport');
  expect(findGemByName('poe2', '無盡怒火輔助')?.id).toBe('poe2_relentlessragesupport');
  expect(findGemByName('poe2', '电球辅助')).toBeUndefined();
  expect(normalizeStatLineToEn('获得 20 级火球辅助', 'poe1')).toBe('获得 20 级火球辅助');
  for (const suffix of ['辅助', '輔助', '（辅）']) {
    const line = `赋予技能：等级 20 电球${suffix}`;
    expect(normalizeStatLineToPoe2En(line)).toBe(line);
  }
  expect(normalizeStatLineToPoe2En('赋予技能：等级 20 电球')).toBe('Grants Skill: Level 20 Spark');
  for (const alias of ['余毒', '剧毒残留辅助']) {
    expect(normalizeStatLineToPoe2En(`赋予技能：等级 20 ${alias}`)).toBe('Grants Skill: Level 20 Toxic Residue');
  }
  expect(normalizeStatLineToPoe2En('赋予技能：等级 20 碎片横飞辅助')).toBe('Grants Skill: Level 20 Scattered Fragments');

  // Official CN 1.0.1 support names and legacy aliases with/without suffixes
  for (const alias of ['余毒', '余毒辅助', '余毒（辅）', '剧毒残留', '剧毒残留辅助', '剧毒残留（辅）', '毒性殘留', '毒性殘留輔助']) {
    expect(findGemByName('poe2', alias)?.id, alias).toBe('poe2_toxicresiduesupport');
  }
  for (const alias of ['碎片横飞', '碎片横飞辅助', '碎片横飞（辅）', '散射碎片', '散射碎片辅助', '散射碎片（辅）', '零星碎片', '零星碎片輔助']) {
    expect(findGemByName('poe2', alias)?.id, alias).toBe('poe2_scatteredfragmentssupport');
  }

  // Ambiguous colliding localized names must NOT bypass localizedCollisions when suffixed
  expect(normalizeStatLineToPoe2En('赋予技能：等级 20 定身')).toBe('赋予技能：等级 20 定身');
  expect(normalizeStatLineToPoe2En('赋予技能：等级 20 定身辅助')).toBe('赋予技能：等级 20 定身辅助');
  expect(normalizeStatLineToEn('获得 20 级衝擊波', 'poe1')).toBe('获得 20 级衝擊波');
  expect(normalizeStatLineToEn('获得 20 级衝擊波辅助', 'poe1')).toBe('获得 20 级衝擊波辅助');
});

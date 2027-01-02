import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { localizeStatLine, localizeText, normalizeStatLineToEn, toTraditionalZh } from '@webpob/i18n';
import { registerBaseItems, resolveBaseItemName, type CompactBaseItemsPayload } from './baseItems.js';
import type { CompactClusterNotablesPayload } from './clusters.js';
import { registerLocaleOverlay, type LocaleOverlayPack } from './localeOverlay.js';
import { hydrateCompactTree, registerGemsData, type CompactGemsPayload, type CompactTreePayload } from './treeLoader.js';
import { registerTreeData, setLatestTreeVersion } from './trees.js';
import type { CompactUniquesPayload } from './uniques.js';

function read<T>(file: string): T {
  return JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../../../apps/web/public/data', file + '.json'), 'utf8'));
}

const chinese = (line?: string) => !!line && /\p{Script=Han}/u.test(line) && !/[a-z]/i.test(line);
const pack = read<LocaleOverlayPack>('poe1-i18n-zh-TW');

it('keeps non-reserving auras distinct from their reserving counterparts', () => {
  const gems = registerGemsData('poe1', read<CompactGemsPayload>('poe1-gems'));
  for (const name of ['Rejuvenation Totem', 'War Banner', 'Gluttony of Elements', 'Vaal Grace']) {
    const aura = gems.find(g => g.name.en === name)!;
    expect(aura.isAuraOrBuff, name).toBe(true);
    expect(aura.manaReservationPct, name).toBeUndefined();
    expect(aura.manaReservationFlat, name).toBeUndefined();
  }
  expect(gems.find(g => g.name.en === 'Grace')?.manaReservationPct).toBe(50);
});

it('aligns Bastion of Elements on both loaded trees when the TW pack arrives late', () => {
  const trees = ['3_28', '3_30'].map(version => hydrateCompactTree(read<CompactTreePayload>('poe1-tree-' + version)));
  trees.forEach(registerTreeData);
  registerLocaleOverlay('poe1', 'zh-TW', pack);
  const effects = [
    '配置時觸發等級 20 的始祖聖盾\n每個配置的核心天賦使始祖聖盾可以承受 75 元素傷害',
    '其他聖盾技能失效',
    '不會承受反射的元素傷害',
  ];
  expect(pack.nodeStats[4917]).toEqual(effects);
  for (const tree of trees) {
    const node = tree.nodes[4917]!;
    expect(node.statsZhTw).toHaveLength(node.stats.length);
    expect(node.statsZhTw).toEqual(tree.version === '3_30' ? ['賦予始祖聖盾', ...effects] : effects);
    expect(node.statsZhTw?.[node.stats.indexOf('Other Aegis Skills are Disabled')]).toBe('其他聖盾技能失效');
  }
});

it('has no blank passive rows and matches each version override to its English row count', () => {
  expect(Object.values(pack.nodeStats).flat().filter(line => !line.trim())).toEqual([]);
  for (const [version, scope] of Object.entries(pack.treeOverlays!)) {
    const tree = read<CompactTreePayload>('poe1-tree-' + version);
    const byId = new Map(tree.nodes.map(n => [n.id, n.st]));
    for (const [id, lines] of Object.entries(scope.nodeStats)) {
      expect(lines.every(chinese), id).toBe(true);
      expect(lines.length, id).toBe(byId.get(Number(id))?.length);
    }
  }
});

it('converts missing TW rows from Simplified before exposing them on the tree', () => {
  const partial = structuredClone(pack);
  partial.nodeStats[27096] = ['', '附近敵人 -20% 混沌抗性'];
  try {
    registerLocaleOverlay('poe1', 'zh-TW', partial);
    const tree = hydrateCompactTree(read<CompactTreePayload>('poe1-tree-3_30'));
    const node = tree.nodes[27096]!;
    const [first, , last] = node.statsZh!;
    expect(node.statsZhTw).toEqual([toTraditionalZh(first!), '附近敵人 -20% 混沌抗性', toTraditionalZh(last!)]);
    expect(node.statsZhTw![0]).not.toBe(first);
  } finally {
    registerLocaleOverlay('poe1', 'zh-TW', pack);
  }
});

it('keeps every cluster name and stat in Chinese with rolls on the correct row', () => {
  const clusters = Object.values(read<CompactClusterNotablesPayload>('poe1-clusters').notables);
  expect(clusters).toHaveLength(308);
  expect(clusters.flatMap(c => c.st)).toHaveLength(710);
  const rolls = (line: string): string[] => (line.match(/[+-]?\d+(?:\.\d+)?%?/g) ?? []).sort();
  for (const { en, zh, st, sz } of clusters) {
    expect(chinese(zh), en).toBe(true);
    expect(sz, en).toHaveLength(st.length);
    st.forEach((english, i) => {
      const line = sz![i]!;
      expect(chinese(line), en).toBe(true);
      // Some client descriptions use a digit for "an additional" or "double".
      const expected = rolls(english);
      if (/an additional (Target|Projectile)|double Stun/.test(english)) expected.push('1');
      expect(rolls(line), en).toEqual(expected.sort());
    });
  }
  expect(clusters.find(c => c.en === 'Purposeful Harbinger')?.sz).toEqual([
    expect.stringContaining('提高 8%'), expect.stringContaining('最多提高 40%'),
  ]);
});

it('keeps item headers out of PoE 1 unique names, bases and modifiers', () => {
  const { uniques } = read<CompactUniquesPayload>('poe1-uniques');
  for (const item of uniques) {
    expect(chinese(item.zh) && chinese(item.bz), item.en).toBe(true);
    expect([item.en, item.b, ...(item.i ?? []), ...item.e].join('\n')).not.toMatch(/Item Class:|Rarity:/);
  }
  expect(uniques.filter(u => u.en === 'That Which Was Taken')).toEqual([
    expect.objectContaining({ b: 'Crimson Jewel', zh: '被夺之物', zhTw: '奪走之物', i: [], e: [] }),
  ]);
});

it('localizes all PoE 1 gem names in both Chinese locales, including trigger supports', () => {
  const { gems } = read<CompactGemsPayload>('poe1-gems');
  expect(gems).toHaveLength(1131);
  for (const gem of gems) {
    expect(chinese(gem.zh), gem.id).toBe(true);
    expect(chinese(localizeText({ en: gem.en, zh: gem.zh!, zhTw: gem.zhTw }, 'zh-TW')), gem.id).toBe(true);
  }
  expect(gems.find(g => g.id === 'poe1_supporttriggerfirespellonhit')?.zhTw).toBe('擊中時觸發火焰法術');
});

it('localizes both Forbidden jewel passives and every occurrence of the 11 masteries', () => {
  const { nodes } = read<CompactTreePayload>('poe1-tree-3_30');
  expect(nodes.find(n => n.id === 13374)?.sz?.[1]).toMatch(/穿刺.*\n.*6 米.*\+1000 护甲/);
  expect(nodes.find(n => n.id === 61355)?.sz?.[0]).toMatch(/静止.*6 米.*\n.*持续伤害.*-20%/);
  const ids = new Set([29161, 47823, 27103, 19142, 18881, 31564, 19628, 6630, 23471, 23955, 52153]);
  const effects = nodes.flatMap(n => n.me ?? []).filter(me => ids.has(me.id));
  expect(new Set(effects.map(me => me.id))).toEqual(ids);
  for (const row of [...nodes.filter(n => [13374, 61355].includes(n.id)), ...effects]) {
    expect(row.sz?.length).toBe(row.st?.length);
    expect(row.sz?.every(chinese), String(row.id)).toBe(true);
  }
});

it('uses official Tencent conqueror names alongside the PoE 2 workshop names', () => {
  const { uniques } = read<CompactUniquesPayload>('poe2-uniques');
  const variants = uniques.filter(u => ['Heroic Tragedy', 'Undying Hate'].includes(u.en)).flatMap(u => u.variants ?? []);
  expect(variants.map(v => [v.en, v.zh, v.zhTw])).toEqual([
    ['Vorana', '沃拉娜', '沃拉娜'],
    ['Medved', '梅德维德', '梅德偉德'],
    ['Olroth', '欧罗什', '奧爾羅斯'],
    ['Amanamu', '阿曼娜姆', '阿曼納姆'],
    ['Kulemak', '库勒马克', '庫勒馬克'],
    ['Kurgal', '古加尔', '庫爾加爾'],
    ['Tecrod', '特克罗', '特克羅德'],
    ['Ulaman', '乌拉曼', '烏拉曼'],
  ]);
});

it.each([
  ['poe1', '3_30', '劇毒之牙', 'Poisonous Fangs'],
  ['poe2', '1_0', '永續實踐', 'Sustainable Practices'],
] as const)('recognizes the %s Items tab allocation prefix before converting the notable name', (game, version, tw, en) => {
  registerTreeData(hydrateCompactTree(read<CompactTreePayload>(game + '-tree-' + version)));
  setLatestTreeVersion(game, version);
  registerLocaleOverlay(game, 'zh-TW', read<LocaleOverlayPack>(game + '-i18n-zh-TW'));
  for (const prefix of ['設定', '设定']) {
    expect(normalizeStatLineToEn(prefix + ' ' + tw, game)).toBe('Allocates ' + en);
  }
});

it('recognizes a base gem containing "of" when its transfigured variants share the CN name', () => {
  registerGemsData('poe1', read<CompactGemsPayload>('poe1-gems'));
  const en = 'Grants Level 18 Vaal Rain of Arrows';
  const display = localizeStatLine(en, 'zh-CN', 'poe1');
  expect(display).toBe('获得 18 级瓦尔：箭雨');
  expect(normalizeStatLineToEn(display, 'poe1')).toBe(en);
});

it('round-trips dynamic PoE 1 gem grants and supports through registered catalogs and TW overlay', () => {
  registerGemsData('poe1', read<CompactGemsPayload>('poe1-gems'));
  registerLocaleOverlay('poe1', 'zh-TW', pack);
  const cases = [
    'Grants Level 18 Vaal Fireball',
    'Grants Level 18 Primal Aegis',
    'Grants Level 18 Cold Aegis',
    'Socketed Gems are Supported by Level 18 Shockwave Support',
  ];
  for (const locale of ['zh-CN', 'zh-TW'] as const) {
    for (const en of cases) {
      const display = localizeStatLine(en, locale, 'poe1');
      expect(chinese(display), `${locale}: ${en} -> ${display}`).toBe(true);
      expect(normalizeStatLineToEn(display, 'poe1'), `${locale}: ${display}`).toBe(en);
    }
  }
});

it('preserves PoE 1 notable identity for TW 設定 allocations and CN/TW Forbidden Flame/Flesh ascendancy pairs', () => {
  const tree330 = hydrateCompactTree(read<CompactTreePayload>('poe1-tree-3_30'));
  registerTreeData(tree330);
  setLatestTreeVersion('poe1', '3_30');
  registerLocaleOverlay('poe1', 'zh-TW', pack);

  // TW node 46408 (Fangs of the Viper) is 毒蛇之牙, whereas CN 毒蛇之牙 is 32227 (Adder's Touch, TW 毒蛇之觸).
  expect(normalizeStatLineToEn('設定 毒蛇之牙', 'poe1')).toBe('Allocates Fangs of the Viper');
  expect(normalizeStatLineToEn('設定 毒蛇之觸', 'poe1')).toBe("Allocates Adder's Touch");

  // CN 背刺 is Assassin ascendancy 21264 (Knife in the Back), whereas TW 背刺 is main-tree 8920 (Backstabbing).
  expect(normalizeStatLineToEn('若禁断之火上有匹配的词缀，则配置 背刺', 'poe1'))
    .toBe('Allocates Knife in the Back if you have the matching modifier on Forbidden Flame');
  expect(normalizeStatLineToEn('若禁断之肉上有匹配的词缀，则配置 背刺', 'poe1'))
    .toBe('Allocates Knife in the Back if you have the matching modifier on Forbidden Flesh');
  expect(normalizeStatLineToEn('若禁斷之火上有相符的詞綴，則配置 背中之刃', 'poe1'))
    .toBe('Allocates Knife in the Back if you have the matching modifier on Forbidden Flame');
  expect(normalizeStatLineToEn('若禁斷之肉上有相符的詞綴，則配置 背中之刃', 'poe1'))
    .toBe('Allocates Knife in the Back if you have the matching modifier on Forbidden Flesh');
  // Game-omitted callers (e.g. generic item re-parse) also resolve TW Forbidden/anoint names cleanly.
  expect(normalizeStatLineToEn('若禁斷之肉上有相符的詞綴，則配置 神話災難'))
    .toBe('Allocates Bane of Legends if you have the matching modifier on Forbidden Flesh');
  expect(normalizeStatLineToEn('配置 監視')).toBe('Allocates Surveillance');

  // PoE 2 Sceptre legacy CN suffix "节杖" resolves alongside canonical "权杖".
  registerBaseItems(read<CompactBaseItemsPayload>('poe2-bases'));
  expect(resolveBaseItemName('预兆节杖', 'poe2', '节杖')).toBe('Omen Sceptre');
  expect(resolveBaseItemName('预兆权杖', 'poe2', '权杖')).toBe('Omen Sceptre');
});

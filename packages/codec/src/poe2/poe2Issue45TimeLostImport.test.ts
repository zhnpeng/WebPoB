import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Item } from '@webpob/core';
import {
  hydrateCompactTree, registerBaseItems, registerClassesData, registerTreeData, setLatestTreeVersion,
} from '@webpob/data';
import { parseCharacterJsonToBuild } from '../characterImporter.js';
import { formatItemToPobText, parseItemText } from '../itemParser.js';
import { encodeBuildToPobCode, importBuildFromCode } from '../pobCode.js';
import { interpolateModRanges } from '../pobXmlHelpers.js';
import { parseWeGamePoe2Build } from './wegameImporter.js';

beforeAll(() => {
  const data = (file: string) => JSON.parse(readFileSync(
    new URL(`../../../../apps/web/public/data/poe2-${file}.json`, import.meta.url), 'utf8',
  ));
  registerBaseItems(data('bases'));
  registerClassesData('poe2', data('classes'));
  registerTreeData(hydrateCompactTree(data('tree-1_0')));
  setLatestTreeVersion('poe2', '1_0');
});

const cn = [
  '将范围升级为中型 — 数值不可调整',
  '范围内的核心天赋同时提供 能量护盾充能时间提前 6 (5-7)%',
  '范围内的小型天赋效果提高 24 (16-24)% — 数值不可调整',
  '范围内的小型天赋同时提供 最大能量护盾的 1 (1-2)% 加入你的晕眩阈值',
];
const tw = [
  '將範圍升級為中型 — 數值不可調整',
  '範圍內的顯著天賦也會賦予 能量護盾開始充能速度加快6 (5-7)%',
  '範圍內的小型天賦效果增加 24 (16-24)% – 數值不可調整',
  '範圍內的小型天賦也會賦予 將最大能量護盾的 1 (1-2)% 加至你的暈眩門檻',
];
const en = [
  'Upgrades radius to Medium — Unscalable Value',
  'Notable Passive Skills in Radius also grant 6 (5-7)% faster start of Energy Shield Recharge',
  '24 (16-24)% increased Effect of Small Passive Skills in Radius - Unscalable Value',
  'Small Passive Skills in Radius also grant Add 1 (1-2)% of maximum Energy Shield to your Stun Threshold',
];
const expected = [
  'Upgrades radius to Medium',
  'Notable Passive Skills in Radius also grant 6% faster start of Energy Shield Recharge',
  '24% increased Effect of Small Passive Skills in Radius',
  'Small Passive Skills in Radius also grant Add 1% of maximum Energy Shield to your Stun Threshold',
];
const cnHeader = '物品类别: 珠宝\n稀有度: 稀有\n邪风 破碎之地\n失落的蓝玉\n--------\n范围: 中\n--------\n物品等级: 43';

function checkJewel(item: Item) {
  expect(item.explicits).toEqual(expected);
  expect(item.implicits).toEqual([]);
  expect(item.modLines?.filter(m => m.unscalable).map(m => m.line)).toEqual([expected[0], expected[2]]);
  expect(formatItemToPobText(item, 'poe2')).toContain('Radius: Medium');
}

function character(mods: string[]) {
  return parseCharacterJsonToBuild({
    game: 'poe2',
    itemsJson: { character: {
      name: 'Synthetic', level: 80, class: 'Shadow', passives: { hashes: [44683, 53779] },
      jewels: [{
        id: 'sapphire', inventoryId: 'PassiveJewels', x: 50, frameType: 2,
        name: 'Synthetic Jewel', baseType: 'Time-Lost Sapphire', explicitMods: mods,
      }],
    } },
  });
}

describe('Issue #45 Time-Lost Sapphire', () => {
  it.each([
    [cnHeader, cn],
    ['物品種類: 珠寶\n稀有度: 稀有\n邪風 破碎之地\n失落的藍玉\n--------\n範圍: 中\n--------\n物品等級: 43', tw],
    ['Item Class: Jewels\nRarity: Rare\nSynthetic Jewel\nTime-Lost Sapphire\n--------\nRadius: Medium\n--------\nItem Level: 43', en],
  ] as const)('preserves clipboard rolls and unscalable flags through PoB XML for %s', (header, mods) => {
    const item = parseItemText([header, '--------', ...mods].join('\n'), 'ggg_sapphire', 'poe2')!;
    expect(item.itemLevel).toBe(43);
    checkJewel(item);
    const build = character([]);
    build.items[item.id] = item;
    const decoded = importBuildFromCode(encodeBuildToPobCode(build));
    expect(decoded.xml).toContain('Radius: Medium');
    checkJewel(Object.values(decoded.build.items)[0]!);
  });

  it('keeps reduced effect separate from increased effect', () => {
    const item = parseItemText(cnHeader + '\n--------\n范围内的小型天赋效果降低 25%', 'jewel', 'poe2')!;
    expect(item.explicits).toEqual(['25% reduced Effect of Small Passive Skills in Radius']);
  });

  it('retains forged jewel mods in WeGame and GGG JSON', () => {
    const build = parseWeGamePoe2Build({
      roleInfo: { role: { name: 'Synthetic', level: 80, class_name: '暗影' } },
      talentTree: { talent_tree: { hashes: [44683, 53779] } },
      jewels: { jewel_data: JSON.stringify([{
        socket_id: 'PassiveJewel_50',
        jewel: { id: 'sapphire', display_name: '邪风 破碎之地', name: '失落的蓝玉', rarity: 2,
          mod_descriptions: [{ type: 0, values: cn }] },
      }]) },
    });
    checkJewel(build.items[build.tree.socketedJewels![53779]!]!);
    for (const mods of [cn, en]) checkJewel(character(mods).items.ggg_sapphire!);
  });

  it.each([
    ['-12 (-15--10)%', '-12%'],
    ['1.5 (1–2)%', '1.5%'],
    ['+15 (10—20) (Tier 1)', '+15 (Tier 1)'],
    ['Adds 10 (8-12) to 20 (18-24) Fire Damage', 'Adds 10 to 20 Fire Damage'],
    ['{range:1}(16-24)%', '{range:1}24%'],
  ])('distinguishes rolls and unrolled ranges in %s', (raw, result) => {
    expect(interpolateModRanges(raw)).toBe(result);
  });

  it('imports shipped Traditional Chinese Time-Lost Sapphire catalog text with Medium radius and XML round-trip', () => {
    const rawTw = [
      '物品種類: 珠寶',
      '稀有度: 稀有',
      '邪風 破碎之地',
      '失落的藍玉',
      '--------',
      '半徑: 中',
      '--------',
      '物品等級: 43',
      '--------',
      '升級範圍至中 — 數值不可調整',
      '範圍內的核心天賦同時賦予 能量護盾開始充能速度加快6 (5-7)%',
      '增加24 (16-24)%範圍內小型天賦的效果 — 數值不可調整',
      '範圍內的小型天賦同時賦予 增加等同於你1 (1-2)%最大能量護盾的暈眩門檻',
    ].join('\n');
    const parsed = parseItemText(rawTw, 'tw_shipped_sapphire', 'poe2')!;
    expect(parsed.baseName).toBe('Time-Lost Sapphire');
    expect(parsed.implicits).toEqual([]);
    expect(parsed.explicits).toEqual([
      'Upgrades Radius to Medium',
      'Notable Passive Skills in Radius also grant 6% faster start of Energy Shield Recharge',
      '24% increased Effect of Small Passive Skills in Radius',
      'Small Passive Skills in Radius also grant Add 1% of maximum Energy Shield to your Stun Threshold',
    ]);
    const pobText = formatItemToPobText(parsed, 'poe2');
    expect(pobText).toContain('Radius: Medium');
    expect(pobText).toContain('{unscalable}Upgrades Radius to Medium');
    expect(pobText).toContain('{unscalable}24% increased Effect of Small Passive Skills in Radius');
  });
});

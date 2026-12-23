import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, expect, it } from 'vitest';
import { hydrateCompactTree, registerBaseItems, registerGemsData, registerLocaleOverlay, registerTreeData, registerUniques, resolveBaseItemName } from '@webpob/data';
import { parseItemText, formatItemToPobText } from './itemParser.js';

beforeAll(() => {
  for (const game of ['poe1', 'poe2'] as const) {
    const read = (file: string) => JSON.parse(fs.readFileSync(
      path.resolve(import.meta.dirname, '../../../apps/web/public/data', game + '-' + file + '.json'), 'utf8',
    ));
    registerBaseItems(read('bases'));
    registerUniques(read('uniques'));
    registerTreeData(hydrateCompactTree(read(game === 'poe1' ? 'tree-3_30' : 'tree-1_0')));
    registerGemsData(game, read('gems'));
    registerLocaleOverlay(game, 'zh-TW', read('i18n-zh-TW'));
  }
});

it.each([
  ['{rune}+9 敏捷', 'Frenzied Talisman'],
  ['怒火上限 +9', 'Fury Talisman'],
  ['{rune}+9 敏捷\n怒火上限 +9', 'Fury Talisman'],
  ['{rune}怒火上限 +9', 'Frenzied Talisman'],
])('distinguishes rune and intrinsic modifiers on 狂怒魔符 with %s', (mods, expected) => {
  const text = ['Rarity: RARE', 'Test', '狂怒魔符', 'Implicits: ' + mods.split('\n').length, mods].join('\n');
  const item = parseItemText(text, 'a', 'poe2')!;
  expect(item.baseName).toBe(expected);
  expect(formatItemToPobText(item, 'poe2').split('\n')[2]).toBe(expected);
});

it('preserves exact TW catalog names until allocation and skill lookup', () => {
  const text = ['Rarity: RARE', 'Test', 'Gold Amulet', 'Implicits: 0', '配置 永續實踐', '授予技能：等級 11 恐懼終結'].join('\n');
  const item = parseItemText(text, 'a', 'poe2')!;
  expect(item.explicits).toEqual(['Allocates Sustainable Practices', 'Grants Skill: Level 11 Crushing Fear']);
  expect(formatItemToPobText(item, 'poe2')).not.toMatch(/\p{Script=Han}/u);
});

it.each([
  ['poe1', '此物品插槽中的寶石受到等級 12 的受傷時施放輔助', 'Socketed Gems are Supported by Level 12 Cast when Damage Taken Support'],
  ['poe1', '此物品插槽中的寶石受到等級 18 的快速攻擊輔助', 'Socketed Gems are Supported by Level 18 Faster Attacks Support'],
  ['poe1', '此物品插槽中的寶石受到等級 12 的護體輔助', 'Socketed Gems are Supported by Level 12 Fortify Support'],
  ['poe1', '此物品插槽中的寶石受到等級 18 的衝擊波輔助', 'Socketed Gems are Supported by Level 18 Shockwave Support'],
  ['poe1', '此物品插槽中的寶石受到等級 18 的使用技能時觸發法術（工藝）輔助', 'Socketed Gems are Supported by Level 18 Trigger Craft Support'],
  ['poe1', '獲得等級 18 的瓦爾．火球', 'Grants Level 18 Vaal Fireball'],
  ['poe1', '獲得等級 18 的原能護盾', 'Grants Level 18 Primal Aegis'],
  ['poe1', '獲得等級 18 的凝冰守護', 'Grants Level 18 Cold Aegis'],
  ['poe1', '設定 劇毒之牙', 'Allocates Poisonous Fangs'],
  ['poe2', '設定 永續實踐', 'Allocates Sustainable Practices'],
] as const)('parses and exports %s TW clipboard modifier %s in English', (game, display, english) => {
  const text = ['Rarity: RARE', 'Test', 'Gold Amulet', 'Implicits: 0', display].join('\n');
  const item = parseItemText(text, 'x', game)!;
  expect(item.explicits).toEqual([english]);
  expect(formatItemToPobText(item, game).split('\n').at(-1)).toBe(english);
});

it.each(['异色鞋', '異色鞋'])('selects %s by defenses or implicit resistances', label => {
  const base = (details: string) => parseItemText('Rarity: RARE\nTest\n' + label + '\n' + details, 'a', 'poe1')!.baseName;
  expect(base('Armour: 207\nEvasion: 207')).toBe('Two-Toned Boots (Armour/Evasion)');
  expect(base('護甲: 145\n能量護盾: 30')).toBe('Two-Toned Boots (Armour/Energy Shield)');
  expect(base('Implicits: 1\n+17% to Cold and Lightning Resistances')).toBe('Two-Toned Boots (Evasion/Energy Shield)');
  expect(base('Implicits: 0')).toBe(label);
});

it.each([
  ['战镐', 'LevelReq: 51', 'Battle Pick'],
  ['战镐', 'Physical Damage: 19-25', 'Warpick'],
  ['战镐', '力量: 91', 'Battle Pick'],
  ['戰鎬', '', 'Warpick'],
  ['戰鬥鎬', '', 'Battle Pick'],
  ['远古护手', 'Armour: 137', 'Ancient Mitts'],
  ['远古护手', 'Armour: 89\nEvasion: 81', 'Ancient Gauntlets'],
  ['遠古長手套', '', 'Ancient Mitts'],
  ['遠古護手', '', 'Ancient Gauntlets'],
  ['Ancient Mitts', '', 'Ancient Mitts'],
])('resolves %s with %s to %s', (label, details, expected) => {
  const item = parseItemText('Rarity: RARE\nTest\n' + label + '\n' + details, 'a', 'poe2')!;
  expect(item.baseName).toBe(expected);
  expect(formatItemToPobText(item, 'poe2').split('\n')[2]).toBe(expected);
});

it.each([['战镐', 'One Hand Mace'], ['远古护手', 'Gloves']])('preserves an ambiguous %s even with a class hint', (label, hint) => {
  expect(resolveBaseItemName(label, 'poe2', hint)).toBeUndefined();
  const text = 'Item Class: ' + hint + '\nRarity: RARE\nTest\n' + label + '\nImplicits: 1\n{rune}+18% to Lightning Resistance';
  expect(parseItemText(text, 'a', 'poe2')!.baseName).toBe(label);
});

it.each([['雕琢的苦难', '战镐'], ['雕刻苦難', '戰鎬']])('uses %s for base matching and only canonicalizes unique titles', (name, base) => {
  const item = parseItemText('Rarity: UNIQUE\n' + name + '\n' + base, 'a', 'poe2')!;
  expect(item).toMatchObject({ name: 'Sculpted Suffering', nameZh: name, baseName: 'Warpick' });
  expect(formatItemToPobText(item, 'poe2')).toContain('Sculpted Suffering\nWarpick');
  const rare = parseItemText('Rarity: RARE\n' + name + '\n' + base, 'b', 'poe2')!;
  expect(rare.name).toBe(name);
  expect(formatItemToPobText(rare, 'poe2').split('\n')[1]).toBe(name);
});

it('keeps separate Bonded runes while dropping a repeated prefix on a wrapped continuation', () => {
  const item = parseItemText([
    'Rarity: RARE', 'Test', 'Warpick', 'Implicits: 3',
    '{enchant}{rune}Bonded: 36% chance when collecting an Elemental Infusion to gain an',
    '{enchant}{rune}Bonded: additional Elemental Infusion of the same type',
    '{enchant}{rune}Bonded: +20 to maximum Life',
  ].join('\n'), 'a', 'poe2')!;
  expect(item.implicits).toHaveLength(2);
  const output = formatItemToPobText(item, 'poe2');
  expect(output).toContain('gain an additional Elemental Infusion');
  expect(output.match(/Bonded:/g)).toHaveLength(2);
});

it('exports independently translated rolls separated by Chinese commas', () => {
  const item = parseItemText([
    '稀有度: 传奇', '元素之章', '三相戒指', 'Implicits: 0',
    '有 31% 的几率视为受到燃烧地面强化，', '有 50% 的几率视为受到感电地面强化，', '有 50% 的几率视为受到冰缓地面强化',
  ].join('\n'), 'a', 'poe2')!;
  expect(item.explicits).toEqual([
    '31% chance to count as being boosted by Ignited Ground,',
    '50% chance to count as being boosted by Shocked Ground,',
    '50% chance to count as being boosted by Chilled Ground',
  ]);
  const boots = parseItemText([
    '稀有度: 传奇', '愤恨遗产', '地蝮鳞长靴', 'Implicits: 0',
    '你击败烧灼的敌人时有 35% 的几率使周围所有敌人燃烧 4 秒，', '每秒造成被击败敌人 8% 生命的火焰伤害',
  ].join('\n'), 'b', 'poe1')!;
  const text = formatItemToPobText(boots, 'poe1');
  expect(text).toContain('Legacy of Fury');
  expect(text).toMatch(/35% chance.*\nEnemy for 4 seconds, dealing 8%/);
});

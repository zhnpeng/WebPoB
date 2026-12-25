import { describe, expect, it } from 'vitest';
import { createEmptyBuild } from '@webpob/data';
import { formatItemToPobText, parseItemText } from '../itemParser.js';
import { encodeBuildToPobCode, importBuildFromCode } from '../pobCode.js';

const clients = [
  {
    locale: 'en', unique: 'Unique Modifier', mutated: 'Vaal Unique Modifier', prefix: 'Prefix Modifier', suffix: 'Suffix Modifier',
    states: ['Twice Corrupted', 'Sanctified', 'Mirrored'],
    lines: ['Lose 4% of maximum Life per second', 'Minions have 2% increased Critical Hit Chance per 100 of your maximum Life',
      'Minions deal 7% increased Damage per 100 of your maximum Life'],
    ring: ['8(7-9)% increased Attack Speed', '+43 to maximum Runic Ward',
      '25% increased Magnitude of Explicit Resistance Modifiers', 'Bears the Mark of the Abyssal Lord'],
  },
  {
    locale: 'zh-CN', unique: '传奇词缀', mutated: '瓦尔传奇词缀', prefix: '前缀词缀', suffix: '后缀词缀',
    states: ['双倍腐化', '已圣化', '已复制'],
    lines: ['每秒失去生命上限的 4%', '你每有 100 点生命上限，召唤生物的暴击率提高 2%', '你每有 100 点生命上限，召唤生物造成的伤害提高 7%'],
    ring: ['攻击速度提高 8(7-9)%', '+43 符文结界上限', '外延抗性词缀增幅提高 25%', '承受深渊领主的印记'],
  },
  {
    locale: 'zh-TW', unique: '傳奇詞綴', mutated: '瓦爾傳奇詞綴', prefix: '前綴詞綴', suffix: '後綴詞綴',
    states: ['雙倍腐化', '已聖化', '已複製'],
    lines: ['每秒失去4%最大生命', '你每有100最大生命，即增加2%召喚物暴擊率', '你每有100最大生命，即增加7%召喚物傷害'],
    ring: ['增加8(7-9)%攻擊速度', '+43最大符文保護', '增加25%變動抗性詞綴的大小', '帶有深淵領主印記'],
  },
] as const;

describe('PoE 2 advanced modifier copy and sharing', () => {
  it.each(clients)('keeps hybrid Cultivated lines, states and separate Ring affixes in $locale', client => {
    const build = createEmptyBuild('poe2');
    const globe = parseItemText([
      'Rarity: UNIQUE', 'Rathpith Globe', 'Sacred Focus', '--------',
      '{ ' + client.mutated + ' — Minion, Life }', ...client.lines,
      '{ ' + client.unique + ' }', '+80 to maximum Life', '--------', ...client.states,
    ].join('\n'), 'globe', 'poe2')!;
    const ring = parseItemText([
      'Rarity: RARE', 'Test Band', 'Gold Ring', '--------', 'Catalyst: Skittering', 'CatalystQuality: 40', '--------',
      '{ ' + client.suffix + ' "of the Stars" }', client.ring[0], '{ ' + client.prefix + ' }', client.ring[1],
      '{ ' + client.prefix + ' }', client.ring[2], '{ ' + client.suffix + ' }', client.ring[3],
    ].join('\n'), 'ring', 'poe2')!;
    build.items.globe = globe;
    build.items.ring = ring;
    build.equipped['Weapon 2'] = 'globe';
    build.equipped['Ring 1'] = 'ring';
    const { build: imported, xml } = importBuildFromCode(encodeBuildToPobCode(build));
    expect(xml).not.toMatch(/词缀|詞綴|Vaal Unique Modifier/);
    expect(xml).not.toContain('per 100 of your maximum Life');
    expect(xml).toContain('Minions have 2% increased Critical Hit Chance per 100 player maximum Life');
    expect(xml).toContain('Minions deal 7% increased Damage per 100 player maximum Life');
    for (const item of [globe, parseItemText(formatItemToPobText(globe, 'poe2'), 'globe', 'poe2')!,
      imported.items[imported.equipped['Weapon 2']!]!]) {
      expect(item).toMatchObject({ corrupted: true, doubleCorrupted: true, sanctified: true, mirrored: true });
      expect(item.explicits).toEqual([...clients[0].lines, '+80 to maximum Life']);
      expect(item.modLines?.map(line => !!line.mutated)).toEqual([true, true, true, false]);
      expect(formatItemToPobText(item, 'poe2').match(/\{mutated\}/g)).toHaveLength(3);
    }
    for (const item of [ring, parseItemText(formatItemToPobText(ring, 'poe2'), 'ring', 'poe2')!,
      imported.items[imported.equipped['Ring 1']!]!]) {
      expect(item).toMatchObject({ catalyst: 'Skittering', catalystQuality: 40 });
      expect(item.explicits).toEqual(['8% increased Attack Speed', '+43 to maximum Runic Ward',
        '25% increased Explicit Resistance Modifier magnitudes', 'Bears the Mark of the Abyssal Lord']);
      expect(item.modLines?.some(line => line.mutated)).toBe(false);
    }
  });

  it.each([
    ['已汙染', false], ['已污染', false], ['雙倍汙染', true], ['雙倍污染', true],
    ['双重汙染', true], ['双重污染', true],
  ] as const)('reads %s as a corruption state on a cultivated focus', (state, twice) => {
    const item = parseItemText([
      'Rarity: UNIQUE', 'Rathpith Globe', 'Sacred Focus', '--------',
      '{ 瓦爾傳奇詞綴 — 召喚物, 生命 }', ...clients[2].lines, '--------', state,
    ].join('\n'), 'globe', 'poe2')!;
    expect(item.corrupted).toBe(true);
    expect(Boolean(item.doubleCorrupted)).toBe(twice);
    expect(item.explicits).toEqual(clients[0].lines);
    expect(item.modLines?.every(line => line.mutated)).toBe(true);
    expect(formatItemToPobText(item, 'poe2').split('\n').at(-1)).toBe(twice ? 'Twice Corrupted' : 'Corrupted');
  });

  it('preserves source tags and roll templates while exporting player Life to PoB2', () => {
    const prefix = '{mutated}{tags:minion,life}{corruptedRange:1.1}{range:0.5}';
    const lines = [
      prefix + 'Minions have (1-3)% increased Critical Hit Chance per 100 of your maximum Life',
      prefix + 'Minions deal (6-8)% increased Damage per 100 of your maximum Life',
      '{mutated}Minions deal 4% increased Damage per 100 maximum Life',
    ];
    const item = parseItemText([
      'Rarity: UNIQUE', 'Rathpith Globe', 'Sacred Focus', 'Implicits: 0', ...lines,
    ].join('\n'), 'globe', 'poe2')!;
    const exported = lines.map(line => line.replace('of your', 'player')).join('\n');
    expect(formatItemToPobText(item, 'poe2')).toContain(exported);
    const build = createEmptyBuild('poe2');
    build.items.globe = item;
    const { xml } = importBuildFromCode(encodeBuildToPobCode(build));
    expect(xml).toContain(exported);
    expect(formatItemToPobText(item, 'poe1')).not.toContain('player maximum Life');
  });

  it.each(['培育词缀', '栽培詞綴', '变异词缀', '變異詞綴'])('recognizes the %s header', header => {
    const item = parseItemText(['Rarity: UNIQUE', 'Demon Stitcher', 'Intricate Gloves', '--------',
      '{ ' + header + ' }', '将献祭生命的 350% 回复为能量护盾', '--------', '雙重腐化'].join('\n'), 'gloves', 'poe2')!;
    expect(item.doubleCorrupted).toBe(true);
    expect(item.modLines).toMatchObject([{ line: 'Recover 350% of Sacrificed Life as Energy Shield', mutated: true }]);
  });
});

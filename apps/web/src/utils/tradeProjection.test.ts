import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { GameId, Item } from '@webpob/core';
import { createEmptyBuild, registerBaseItems } from '@webpob/data';
import { buildToPobXml, parseItemText, xmlToBuild } from '@webpob/codec';
import { calculateBuild, parseModLine } from '@webpob/calc';
import { projectStatLine } from '../../../../packages/i18n/src/statProjection';
import { buildItemTradeSearchUrl } from './itemDisplayName';
import { buildRareItemTradeQuery, extractItemTradeAffixes } from './itemTradeAffixQuery';

const games = ['poe1', 'poe2'] as const;
const realms = ['intl', 'tencent'] as const;

beforeAll(() => {
  for (const game of games) registerBaseItems(JSON.parse(readFileSync(new URL(
    '../../public/data/' + game + '-bases.json', import.meta.url,
  ), 'utf8')));
});

function query(url: string, game: GameId, realm: typeof realms[number]) {
  const parsed = new URL(url);
  const host = realm === 'intl' ? 'www.pathofexile.com' : 'poe.game.qq.com';
  const league = realm === 'intl' ? 'Standard' : '永久';
  const path = game === 'poe1' ? '/trade/search/' : '/trade2/search/poe2/';
  expect(decodeURIComponent(parsed.origin + parsed.pathname)).toBe('https://' + host + path + league);
  return JSON.parse(parsed.searchParams.get('q')!).query;
}

function withItem(game: GameId, item: Item) {
  const build = createEmptyBuild(game);
  build.level = 90;
  build.skills = [];
  build.mainSkillGroupId = '';
  build.items[item.id] = item;
  return build;
}

describe.each(games)('%s rare trade parameters', game => {
  it.each([
    ['en', '+78 to maximum Life', '+42% to Fire Resistance', '+31 to maximum Mana'],
    ['zh-CN', '+78 最大生命', '+42% 火焰抗性', '+31 最大魔力'],
    ['zh-TW', '+78 最大生命', '+42% 火焰抗性', '+31 最大魔力'],
  ] as const)('preserves %s glove origins and omits rune stats', (locale, life, fire, mana) => {
    const base = game === 'poe1' ? 'Wool Gloves' : 'Gold Gloves';
    const lines = game === 'poe1'
      ? ['{fractured}' + life, '{crafted}' + fire]
      : ['{rune}' + fire, '{fractured}' + life, '{desecrated}' + mana];
    const text = ['Rarity: RARE', 'Test Gloves', base, 'Implicits: ' + Number(game === 'poe2'), ...lines];
    const gloves = parseItemText(text.join('\n'), 'gloves', game)!;
    const build = withItem(game, gloves);
    build.equipped.Gloves = gloves.id;
    const copy = xmlToBuild(buildToPobXml(build));
    const expected = lines.map(rawLine => projectStatLine({
      game, treeVersion: build.tree.treeVersion!, kind: 'item', slot: 'Gloves', locale, rawLine,
    })).filter(row => !row.tags.includes('{rune}'));
    for (const item of [gloves, copy.items[copy.equipped.Gloves!]!]) {
      const affixes = extractItemTradeAffixes(item, game, '100');
      expect(affixes.map(a => [a.canonicalEn, a.origin])).toEqual(
        expected.map(row => [row.canonicalEn, row.prefixTags[0]!.slice(1, -1)]),
      );
      for (const realm of realms) {
        const { tradeUrl } = buildRareItemTradeQuery({
          game, item, realm, locale, affixes, restrictBaseType: true, league: 'Standard',
        });
        const result = query(tradeUrl, game, realm);
        expect(result.type).toBe(realm === 'intl' ? base : game === 'poe1' ? '羊毛手套' : '黄金手套');
        expect(result.stats).toEqual([{ type: 'and', filters: [
          { id: 'pseudo.pseudo_total_life', value: { min: 78 } },
          game === 'poe1' ? { id: 'pseudo.pseudo_total_fire_resistance', value: { min: 42 } }
            : { id: 'pseudo.pseudo_total_mana', value: { min: 31 } },
        ] }]);
      }
    }
  });

  it.each([
    ['en', 'Ruby Ring', '+78 to maximum Life', '+42% to Fire Resistance'],
    ['zh-CN', '红玉戒指', '+78 最大生命', '+42% 火焰抗性'],
    ['zh-TW', '紅玉戒指', '+78 最大生命', '+42% 火焰抗性'],
  ] as const)('keeps %s rolls separate from custom mods and excludes identical rune rolls', (locale, base, life, fire) => {
    const text = ['Rarity: RARE', 'Test Ring', base, 'Implicits: 0', life, fire];
    const ring = parseItemText(text.join('\n'), 'ring', game)!;
    const build = withItem(game, ring);
    build.equipped['Ring 1'] = ring.id;
    build.config.customMods = life;
    const copy = xmlToBuild(buildToPobXml(build));
    for (const original of [build, copy]) {
      const { offence, defence } = calculateBuild(original);
      expect(offence.totalDps).toBe(0);
      expect(defence.life).toBe(game === 'poe1' ? 1281 : 1350);
      expect(defence.fireResist).toBe(game === 'poe1' ? -18 : -8);
    }
    const items = [ring, copy.items[copy.equipped['Ring 1']!]!];
    if (game === 'poe2') {
      const runed = parseItemText([...text.slice(0, 3), 'Implicits: 1', '{rune}' + life, life, fire].join('\n'), 'runed', game)!;
      expect(runed.modLines?.map(mod => mod.bucket)).toEqual(['rune', 'explicit', 'explicit']);
      const equipped = withItem(game, runed);
      equipped.equipped['Ring 1'] = runed.id;
      const imported = xmlToBuild(buildToPobXml(equipped));
      items.push(runed, imported.items[imported.equipped['Ring 1']!]!);
    }
    for (const item of items) {
      const affixes = extractItemTradeAffixes(item, game, '100');
      expect(affixes).toHaveLength(2);
      for (const realm of realms) {
        const { tradeUrl } = buildRareItemTradeQuery({
          game, item, realm, locale, affixes, restrictBaseType: true, league: 'Standard',
        });
        const result = query(tradeUrl, game, realm);
        expect(result.type).toBe(realm === 'intl' ? 'Ruby Ring' : '红玉戒指');
        expect(result.name).toBeUndefined();
        expect(result.stats).toEqual([{ type: 'and', filters: [
          { id: 'pseudo.pseudo_total_life', value: { min: 78 } },
          { id: 'pseudo.pseudo_total_fire_resistance', value: { min: 42 } },
        ] }]);
      }
    }
  });
});

it.each(['你的击中无法被闪避，但无法造成暴击', '你的击中无法被闪避\n无法造成暴击', '你的擊中不能被閃避\n不能造成暴擊'])(
  'preserves both calculator flags across clipboard and XML for %s', raw => {
    const game = 'poe2';
    const item = parseItemText('Rarity: RARE\nTest Gloves\nGold Gloves\n--------\n' + raw, 'gloves', game)!;
    const build = withItem(game, item);
    build.equipped.Gloves = item.id;
    const copy = xmlToBuild(buildToPobXml(build));
    for (const gloves of [item, copy.items[copy.equipped.Gloves!]!]) {
      const mods = gloves.modLines!.flatMap(mod => parseModLine(mod.line, 'Item (Gloves)', { game }));
      expect(mods.map(mod => [mod.name, mod.type, mod.value])).toEqual([
        ['HitsCantBeEvaded', 'FLAG', true], ['NeverCrit', 'FLAG', true],
      ]);
    }
  },
);

it.each([
  ['增加 20% 魔力恢復率', 'ManaRegen'],
  ['增加20%魔力回復率', 'ManaRegen'],
  ['增加 20% 魔力回復速度', 'ManaRecoveryRate'],
])('routes %s to the correct modifier', (raw, name) => {
  expect(parseModLine(raw, 'Tree', { game: 'poe2' })).toMatchObject([{ name, type: 'INC', value: 20 }]);
});

const jewels = [
  {
    game: 'poe1', seed: 6420, id: 'explicit.pseudo_timeless_jewel_dominus',
    names: ['Militant Faith', '好战的信仰', '好戰的信仰'],
    lines: [
      ['Carved to glorify 6420 new faithful converted by High Templar Dominus',
        '4% increased CHANNELLING Damage per 10 Devotion', '1% increased effect of Non-Curse Auras on you per 10 Devotion'],
      ['赞颂 6420 名被大圣堂武僧多米纳斯转化的新信徒',
        '每 10 点奉献使持续吟唱技能的伤害提高 4%', '每 10 点奉献使非诅咒类光环效果提高 1%'],
      ['雕刻以讚頌神主轉化的 6420 名新信徒',
        '每 10 點奉獻使持續吟唱技能的傷害提高 4%', '每 10 點奉獻使非詛咒類光環效果提高 1%'],
    ],
  },
  ...([
    [1987, 25, 'Kulemak', '库勒马克', '庫勒馬克'],
    [30977, 27, 'Tecrod', '特克罗', '特克羅'],
  ] as const).map(([seed, option, en, cn, tw]) => ({
    game: 'poe2' as const, seed, id: 'explicit.stat_3418580811|' + option,
    names: ['Undying Hate', '不朽之恨', '不朽恨意'],
    lines: [
      ['Glorifying the defilement of ' + seed + ' souls in tribute to ' + en, 'One Conquered Notable Passive Skill becomes Certain Hand'],
      ['赞颂以' + cn + '之名亵渎的 ' + seed + ' 个灵魂', '一个被抑制的核心天赋变为 稳握之手'],
      ['以' + seed + '個玷污的靈魂榮耀' + tw + '之名', '一個被征服的核心天賦技能變為 無疑之手'],
    ],
  })),
] as const;

it.each(jewels)('keeps $game seed $seed and supported devotion filters in both markets', ({ game, seed, id, names, lines }) => {
  for (const [index, base] of ['Timeless Jewel', '永恒珠宝', '永恆珠寶'].entries()) {
    const text = ['Rarity: UNIQUE', names[index], base, 'Implicits: 0', ...lines[index]!].join('\n');
    const item = parseItemText(text, 'jewel', game)!;
    const copy = xmlToBuild(buildToPobXml(withItem(game, item)));
    for (const jewel of [item, Object.values(copy.items)[0]!]) {
      if (game === 'poe2') expect(jewel.explicits).toContain('One Conquered Notable Passive Skill becomes Certain Hand');
      for (const realm of realms) {
        const url = buildItemTradeSearchUrl(jewel, game, { realm, league: 'standard' });
        const result = query(url, game, realm);
        expect(result.name, text).toBe(names[realm === 'intl' ? 0 : 1]);
        expect(result.type).toBe(realm === 'intl' ? 'Timeless Jewel' : '永恒珠宝');
        expect(result.stats, text).toEqual([
          { type: 'count', value: { min: 1 }, filters: [{ id, disabled: false, value: { min: seed, max: seed } }] },
          ...(game === 'poe1' ? [{ type: 'and', filters: [
            { id: 'explicit.stat_970844066', disabled: false },
            { id: 'explicit.stat_2585926696', disabled: false },
          ] }] : []),
        ]);
      }
    }
  }
});

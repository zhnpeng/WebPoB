import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { localizeStatLine, normalizeStatLineToEn } from './normalizer.js';

const data = new URL('../../../apps/web/public/data/', import.meta.url);
const read = <T>(file: string): T => JSON.parse(readFileSync(new URL(file, data), 'utf8'));
type Names = Record<string, string>;
interface Unique {
  en: string;
  zh: string;
  zhTw: string;
  b: string;
  bz: string;
  bzTw: string;
  i: string[];
  e: string[];
}
const catalog = read<{ count: number; uniques: Unique[] }>('poe2-uniques.json');
const { bases } = read<{ bases: Record<string, { zh: string }> }>('poe2-bases.json');
const tw = read<{ bases: Names; uniques: Names }>('poe2-i18n-zh-TW.json');
const { gems } = read<{ gems: { en: string }[] }>('poe2-gems.json');
const icons = read<{
  sheets: { w: number; h: number; sha256: string; url: string }[];
  sprites: Record<string, [number, number, number, number, number, number, number]>;
  uniques: Names;
  zhAliases: Names;
}>('item-icons/poe2.json');
const sheet = icons.sheets[2]!;
const items = [
  {
    en: 'Goldshaper', zh: '塑金者', b: 'Construct Hammer', id: '1475', size: [76, 113, 2, 3],
    i: ['25% chance for Slam Skills to create Jagged Ground'], explicitCount: 8,
  },
  {
    en: 'Gatecrasher', zh: '破门者', b: 'Sturdy Crossbow', id: '1476', size: [67, 132, 2, 4],
    i: ['Grants Skill: Level 4 Kinetic Overload'], explicitCount: 5,
  },
  {
    en: "Zalatl's Ire", zh: '札尔特之怒', b: 'Condemned Talisman', id: '1477', size: [76, 76, 2, 2],
    i: ['Grants Skill: Level 14 Stormhunt', '15% increased Effect of your Mark Skills'], explicitCount: 6,
  },
];

function checkTranslation(line: string) {
  expect(localizeStatLine(line, 'en', 'poe2')).toBe(line);
  for (const locale of ['zh-CN', 'zh-TW'] as const) {
    const text = localizeStatLine(line, locale, 'poe2');
    expect(text, line).toMatch(/\p{Script=Han}/u);
    expect(text, line).not.toMatch(/[a-z\[\]|{}]/i);
    expect(normalizeStatLineToEn(text, 'poe2'), text).toBe(line);
  }
}

describe('PoE 2 1.0.1 drop-enabled uniques', () => {
  it('keeps the item count and atlas digest consistent with the shipped data', () => {
    expect(catalog.uniques).toHaveLength(catalog.count);
    expect(sheet).toMatchObject({ w: 1016, h: 580, url: '/data/item-icons/poe2-2.webp' });
    const bytes = readFileSync(new URL('item-icons/poe2-2.webp', data));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(sheet.sha256);
  });

  it.each(items)('resolves $en, its base, skills and localized aliases', ({ en, zh, b, i, explicitCount, id, size }) => {
    const matches = catalog.uniques.filter(item => item.en === en);
    expect(matches).toHaveLength(1);
    const item = matches[0]!;
    expect(item).toMatchObject({
      zh, zhTw: tw.uniques[en], b, bz: bases[b]!.zh, bzTw: tw.bases[b], i,
      s: 'Weapon 1', league: 'Conquerors of Wraeclast',
    });
    for (const label of [item.zh, item.zhTw, item.bz, item.bzTw]) expect(label).toMatch(/\p{Script=Han}/u);
    expect(item.e).toHaveLength(explicitCount);
    for (const line of [...item.i, ...item.e]) {
      const grant = line.match(/^Grants Skill: Level \d+ (.+)$/);
      if (grant) expect(gems.some(gem => gem.en === grant[1]), line).toBe(true);
      checkTranslation(line);
    }

    const key = en.toLowerCase();
    expect(icons.uniques[key]).toBe(id);
    for (const alias of [item.zh, item.zhTw]) expect(icons.zhAliases[alias]).toBe('u:' + key);
    const [index, x, y, w, h, cols, rows] = icons.sprites[id]!;
    expect(index).toBe(2);
    expect([w, h, cols, rows]).toEqual(size);
    expect(x).toBeGreaterThanOrEqual(2);
    expect(y).toBeGreaterThanOrEqual(446);
    expect(x + w).toBeLessThanOrEqual(sheet.w - 2);
    expect(y + h).toBeLessThanOrEqual(sheet.h - 2);
  });

  it.each([
    'Lightning Damage from Hits Contributes to Freeze Buildup instead of Shock Chance',
    'Skills have a #% longer Perfect Timing window',
    'Gain #% of Damage as Extra Lightning Damage against Frozen targets',
    'Gain #% of Damage as Extra Lightning Damage',
    '#% chance to inflict Exposure on Hit',
  ])('round-trips Cultivated previews and rolls for %s', line => {
    checkTranslation(line);
    if (line.includes('#')) checkTranslation(line.replace('#', '17'));
  });

  it.each([
    ['25% chance for Slam Skills to create Jagged Ground', '重擊技能有 25% 機率創造碎裂地面'],
    ['Attacks Gain 15% of Damage as Extra Physical Damage', '攻擊獲得等同於 15% 傷害的額外物理傷害'],
    ['Inflicts Molten Gold on Hit if you have Heavy Stunned a target in the past 10 seconds', '若你在過去 10 秒內對一名目標造成沉重暈眩，擊中時施加熔金'],
    ['You are Unaffected by Ignite', '你不受點燃影響'],
    ['Loads an additional bolt', '裝填額外 1 發弩箭'],
    ['Physical Damage from Hits also Contributes to Shock Chance', '擊中的物理傷害也會貢獻至感電機率'],
    ['Lightning damage from Hits Contributes to Electrocution Buildup', '擊中造成的閃電傷害會貢獻至觸電累積'],
    ['Your Skills treat Electrocuted targets as though also Frozen', '你的技能會將觸電目標視為同時處於冰凍狀態'],
    ['Can Consume Electrocution from targets as though it was Freeze', '可將目標身上的觸電視為冰凍消耗'],
    ['100% of Damage with Werewolf and Ice Fragment Skills Converted to Lightning Damage', '狼人和冰霜碎片技能所造成傷害的 100% 會轉換為閃電傷害'],
  ])('uses the Traditional Chinese description for %s', (en, text) => {
    expect(localizeStatLine(en, 'zh-TW', 'poe2')).toBe(text);
  });

  it.each(['感電', '觸電'])('accepts clipboard variants using %s in the freeze condition', ailment => {
    for (const verb of ['視', '視為']) {
      const line = '你的技能會將[' + ailment + ']目標' + verb + '同時處於冰凍狀態';
      expect(normalizeStatLineToEn(line, 'poe2')).toBe('Your Skills treat Electrocuted targets as though also Frozen');
    }
  });
});

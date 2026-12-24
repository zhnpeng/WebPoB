import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { interpolatePobRanges, localizeStatLine, normalizeStatLineToEn, normalizeStatLineToPoe2En } from './normalizer.js';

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
  modTags?: Record<string, string>;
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
    en: "Zalatl's Ire", zh: '扎拉迪之怒', b: 'Condemned Talisman', id: '1477', size: [76, 76, 2, 2],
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

  it('indexes official CN 扎拉迪之怒 and legacy 札尔特之怒 aliases in item-icons', () => {
    expect(icons.zhAliases['札尔特之怒']).toBe("u:zalatl's ire");
    expect(icons.zhAliases['札爾特之怒']).toBe("u:zalatl's ire");
    expect(icons.zhAliases['扎拉迪之怒']).toBe("u:zalatl's ire");
  });

  it('localizes and reverse-normalizes 1.0.1 CN notable names while retaining legacy aliases', () => {
    expect(localizeStatLine('Allocates Infinite Incantation', 'zh-CN', 'poe2')).toBe('配置 无尽咏唱');
    expect(localizeStatLine('Allocates Infinite Incantation', 'zh-TW', 'poe2')).toBe('配置 無盡咒語');
    expect(localizeStatLine('Allocates Harmony of Elements', 'zh-CN', 'poe2')).toBe('配置 元素调和');
    expect(localizeStatLine('Allocates Harmony of Elements', 'zh-TW', 'poe2')).toBe('配置 元素和諧');
    for (const line of ['配置 无尽咏唱', '配置 无尽咒语', '配置 無盡咒語']) {
      expect(normalizeStatLineToEn(line, 'poe2'), line).toBe('Allocates Infinite Incantation');
    }
    for (const line of ['配置 元素调和', '配置 元素和谐', '配置 元素和諧']) {
      expect(normalizeStatLineToEn(line, 'poe2'), line).toBe('Allocates Harmony of Elements');
    }
  });

  it('aligns modTags of all three 1.0.1 uniques with upstream ModItemExclusive.lua', () => {
    const byEn = Object.fromEntries(catalog.uniques.map(u => [u.en, u]));
    expect(byEn.Goldshaper!.modTags).toEqual({
      '(125-150)% increased Physical Damage': 'physical_damage,damage,physical,attack',
      '+(30-40)% to Fire Resistance': 'elemental_resistance,fire_resistance,elemental,fire,resistance',
      '+300 to Armour': 'defences,armour',
      '+35% to Fire Resistance': 'elemental_resistance,fire_resistance,elemental,fire,resistance',
      '138% increased Physical Damage': 'physical_damage,damage,physical,attack',
      'Attacks Gain (10-20)% of Damage as Extra Fire Damage': 'elemental_damage,damage,elemental,fire,attack',
      'Attacks Gain (10-20)% of Damage as Extra Physical Damage': 'physical_damage,damage,physical',
      'Attacks Gain 15% of Damage as Extra Fire Damage': 'elemental_damage,damage,elemental,fire,attack',
      'Attacks Gain 15% of Damage as Extra Physical Damage': 'physical_damage,damage,physical',
      'You are Unaffected by Ignite': 'elemental,fire,ailment',
    });
    expect(byEn.Gatecrasher!.modTags).toEqual({
      '(7-14)% increased Reload speed': 'attack,speed',
      '+25% to Block chance': 'block',
      '11% increased Reload speed': 'attack,speed',
      'Adds 1 to (41-52) Physical Damage': 'physical_damage,damage,physical,attack',
      'Adds 1 to 47 Physical Damage': 'physical_damage,damage,physical,attack',
      'Loads an additional bolt': 'attack',
      'Physical Damage from Hits also Contributes to Shock Chance': 'elemental,lightning,ailment',
    });
    expect(byEn["Zalatl's Ire"]!.modTags).toEqual({
      '(10-20)% increased Effect of your Mark Skills': 'caster,curse',
      '(11-18)% increased Attack Speed': 'attack,speed',
      '100% of Damage with Werewolf and Ice Fragment Skills Converted to Lightning Damage': 'elemental,cold,lightning',
      '15% increased Attack Speed': 'attack,speed',
      '15% increased Effect of your Mark Skills': 'caster,curse',
      'Adds (1-7) to (931-1117) Lightning Damage': 'elemental_damage,damage,elemental,lightning,attack',
      'Adds 4 to 1024 Lightning Damage': 'elemental_damage,damage,elemental,lightning,attack',
      'Can Consume Electrocution from targets as though it was Freeze': 'elemental,cold,lightning',
      'Your Skills treat Electrocuted targets as though also Frozen': 'elemental,cold,lightning',
    });
  });

  it.each([
    // PoE2DB CN lines
    ['猛击技能有 25% 的几率生成崎岖之地', '25% chance for Slam Skills to create Jagged Ground'],
    ['攻击获得等同于15%伤害的额外物理伤害', 'Attacks Gain 15% of Damage as Extra Physical Damage'],
    ['攻击获得等同于15%伤害的额外火焰伤害', 'Attacks Gain 15% of Damage as Extra Fire Damage'],
    ['若你在过去 10 秒内重度晕眩目标，击中时施加熔金', 'Inflicts Molten Gold on Hit if you have Heavy Stunned a target in the past 10 seconds'],
    ['不受点燃影响', 'You are Unaffected by Ignite'],
    ['你的技能会将被触电的目标视作同时被冻结', 'Your Skills treat Electrocuted targets as though also Frozen'],
    ['可以消耗目标身上的触电，并视为消耗冻结', 'Can Consume Electrocution from targets as though it was Freeze'],
    ['狼人和冰霜碎片技能 100% 的伤害转化为闪电伤害', '100% of Damage with Werewolf and Ice Fragment Skills Converted to Lightning Damage'],
    ['击中造成的闪电伤害作用于冻结积蓄，而非感电几率', 'Lightning Damage from Hits Contributes to Freeze Buildup instead of Shock Chance'],
    ['技能的完美时机窗口延长 50%', 'Skills have a 50% longer Perfect Timing window'],
    ['敌人被冻结时，获得等同于 50% 伤害的额外闪电伤害', 'Gain 50% of Damage as Extra Lightning Damage against Frozen targets'],
    ['击中时有 100% 的几率施加曝露', '100% chance to inflict Exposure on Hit'],
    // PoE2DB TW lines
    ['攻擊獲得等同於傷害15%的額外火焰傷害', 'Attacks Gain 15% of Damage as Extra Fire Damage'],
    ['+25%至格擋率', '+25% to Block chance'],
    ['你的技能會使你的技能會將感電目標視同時處於冰凍狀態', 'Your Skills treat Electrocuted targets as though also Frozen'],
    ['擊中的閃電傷害貢獻至冰凍累積，而非感電機率', 'Lightning Damage from Hits Contributes to Freeze Buildup instead of Shock Chance'],
    ['技能有50%更長的完美時機空檔', 'Skills have a 50% longer Perfect Timing window'],
    ['擊中時有100%機率造成閃電曝曬', '100% chance to inflict Lightning Exposure on Hit'],
    ['擊中時有100%機率造成曝曬', '100% chance to inflict Exposure on Hit'],
  ])('normalizes PoE2DB CN/TW import line %s', (raw, expected) => {
    expect(normalizeStatLineToEn(raw, 'poe2')).toBe(expected);
  });

  it.each([
    ['攻击获得等同于(10—20)%伤害的额外火焰伤害', 'Attacks Gain (10-20)% of Damage as Extra Fire Damage'],
    ['攻击获得等同于(10–20)%伤害的额外物理伤害', 'Attacks Gain (10-20)% of Damage as Extra Physical Damage'],
    ['火焰抗性 +(30—40)%', '+35% to Fire Resistance'],
    ['附加 (1—7) - (931—1117) 闪电伤害', 'Adds 4 to 1024 Lightning Damage'],
    ['技能的完美时机窗口延长 (1—100)%', 'Skills have a (1-100)% longer Perfect Timing window'],
    ['敌人被冻结时，获得等同于 (1—100)% 伤害的额外闪电伤害', 'Gain (1-100)% of Damage as Extra Lightning Damage against Frozen targets'],
    ['攻擊獲得等同於傷害(10—20)%的額外火焰傷害', 'Attacks Gain (10-20)% of Damage as Extra Fire Damage'],
    ['技能有(1—100)%更長的完美時機空檔', 'Skills have a (1-100)% longer Perfect Timing window'],
    ['+(30—40)%火焰抗性', '+35% to Fire Resistance'],
    ['附加(1—7)至(931—1117)閃電傷害', 'Adds 4 to 1024 Lightning Damage'],
    ['擊中時有(1—100)%機率造成閃電曝曬', '(1-100)% chance to inflict Lightning Exposure on Hit'],
  ])('normalizes PoE2DB Unicode dash ranges for %s', (raw, expected) => {
    expect(normalizeStatLineToEn(raw, 'poe2')).toBe(expected);
  });

  it('interpolates Unicode dash ranges while preserving signed values and explicit rolls', () => {
    expect(interpolatePobRanges('-(12—6)% to amount of Damage Prevented by Deflection')).toBe(
      '-9% to amount of Damage Prevented by Deflection',
    );
    expect(interpolatePobRanges('+(30—40)% to Fire Resistance')).toBe('+35% to Fire Resistance');
    expect(interpolatePobRanges('{range:1}(-20–-10)% to Fire Resistance')).toBe('{range:1}-10% to Fire Resistance');
    expect(interpolatePobRanges('+32(25—35) to Strength')).toBe('+32 to Strength');
    expect(interpolatePobRanges('15(10—20)% increased Attack Speed')).toBe('15% increased Attack Speed');
    expect(interpolatePobRanges('-10(-12—-6)% to Chaos Resistance')).toBe('-10% to Chaos Resistance');
  });

  it('resolves {range:X} tags before detaching them in normalizeStatLineToPoe2En', () => {
    expect(normalizeStatLineToPoe2En('{range:1}(-20—-10)% to Chaos Resistance')).toBe(
      '{range:1}-10% to Chaos Resistance',
    );
    expect(normalizeStatLineToPoe2En('{range:1}火焰抗性 +(30—40)%')).toBe('{range:1}+40% to Fire Resistance');
    expect(normalizeStatLineToPoe2En('{range:0}火焰抗性 +(30—40)%')).toBe('{range:0}+30% to Fire Resistance');
    expect(normalizeStatLineToPoe2En('{crafted}{range:1}攻击获得等同于(10—20)%伤害的额外火焰伤害')).toBe(
      '{crafted}{range:1}Attacks Gain 20% of Damage as Extra Fire Damage',
    );
    expect(normalizeStatLineToPoe2En('{range:1}+32(25—35) to Strength')).toBe('{range:1}+32 to Strength');
    expect(normalizeStatLineToPoe2En('{range:0,1}Adds (1—7) to (931—1117) Lightning Damage')).toBe(
      '{range:0,1}Adds 1 to 1117 Lightning Damage',
    );
    expect(normalizeStatLineToPoe2En('{range:0,1}附加 (1—7) - (931—1117) 闪电伤害')).toBe(
      '{range:0,1}Adds 1 to 1117 Lightning Damage',
    );
    expect(normalizeStatLineToPoe2En('{range:1,0}附加(1—7)至(931—1117)閃電傷害')).toBe(
      '{range:1,0}Adds 7 to 931 Lightning Damage',
    );
  });
});

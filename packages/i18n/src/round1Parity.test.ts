import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GameId } from '@webpob/core';
import {
  UI_MESSAGES, localizeStatLine, normalizeStatLineToEn, normalizeStatLineToPoe2En,
  registerGemNameLookup, registerNotableNameLookup, toTraditionalZh,
} from './index.js';

const locales = ['zh-CN', 'zh-TW'] as const;
const data = (file: string) => JSON.parse(readFileSync(
  path.resolve(__dirname, '../../../apps/web/public/data', file + '.json'), 'utf8',
));

function roundTrip(en: string, game: GameId) {
  for (const locale of locales) {
    const text = localizeStatLine(en, locale, game);
    expect(text, en).toMatch(/\p{Script=Han}/u);
    expect(text, en).not.toMatch(/[a-z\[\]{}]/i);
    expect(normalizeStatLineToEn(text, game).replace(/\s+/g, ' '), text).toBe(en.replace(/\s+/g, ' '));
  }
}

describe('Round 1 dictionary and fallback copy', () => {
  it('keeps conditions game neutral and import hosts discoverable', () => {
    for (const locale of ['en', ...locales] as const) {
      const dictionary = UI_MESSAGES[locale];
      expect(Object.keys(dictionary).sort()).toEqual(Object.keys(UI_MESSAGES.en).sort());
      expect(dictionary['import.pasteCodePlaceholder']).toContain('Pastebin');
    }
    expect([UI_MESSAGES.en.conditionLowLife, ...locales.map(l => UI_MESSAGES[l].conditionLowLife)])
      .toEqual(['On Low Life', '处于低血状态', '處於低血狀態']);
    expect(UI_MESSAGES['zh-CN']['items.presetLibrary']).toContain('传奇');
    expect(UI_MESSAGES['zh-CN']['sidebar.critMulti']).toBe('暴击伤害加成');
    expect(UI_MESSAGES['zh-TW']['sidebar.critMulti']).toBe('暴擊加成');
  });

  it.each([
    ['只读构筑', '唯讀流派'], ['眩晕', '暈眩'], ['底材', '基底'], ['剪贴板', '剪貼簿'],
    ['后台模拟', '背景模擬'], ['打开菜单', '開啟選單'], ['目标词条', '目標詞綴'],
    ['基石', '關鍵天賦'], ['大点', '核心天賦'], ['冰霜净化', '冰霜淨化'], ['冰霜伤害', '冰冷傷害'],
  ])('uses TW terminology for %s', (cn, tw) => expect(toTraditionalZh(cn)).toBe(tw));
});

describe('Round 1 stat parity', () => {
  it.each(locales)('covers current PoE 2 unique implicits and explicits in %s', locale => {
    const items: { i?: string[]; e?: string[] }[] = data('poe2-uniques').uniques;
    const lines = items.flatMap(item => [...item.i ?? [], ...item.e ?? []]);
    expect(lines.length).toBeGreaterThanOrEqual(2814);
    expect(lines.filter(line => {
      const text = localizeStatLine(line, locale, 'poe2');
      return !/\p{Script=Han}/u.test(text) || /[a-z\[\]{}]/i.test(text);
    })).toEqual([]);
  });

  it.each(locales)('translates omitted PoE 2 gem descriptions and supported skill tails in %s', locale => {
    const gems: { st?: string[]; stZh?: string[]; stZhTw?: string[] }[] = data('poe2-gems').gems;
    const missing = gems.flatMap(gem => {
      const translated = locale === 'zh-TW' && gem.stZhTw?.length ? gem.stZhTw : gem.stZh;
      return (gem.st ?? []).slice(translated?.length ?? 0);
    });
    expect(missing.length).toBeGreaterThan(0);
    const leaks = missing.filter(s => /[a-z]/i.test(localizeStatLine(s, locale, 'poe2')));
    expect([...new Set(leaks)]).toEqual([]);
  });

  it('translates every Bloodmarked tier and restores resolved rolls', () => {
    const families: { pool: string; tiers: { template: string }[] }[] = data('poe2-craft-mods').families;
    const tiers = families.filter(f => f.pool === 'bloodmarked').flatMap(f => f.tiers);
    expect(tiers.length).toBeGreaterThanOrEqual(66);
    for (const { template } of tiers) {
      for (const locale of locales) expect(localizeStatLine(template, locale, 'poe2'), template).not.toMatch(/[a-z]/i);
      const roll = template.replace(/\((-?\d+)-(-?\d+)\)/g, (_, a, b) => String(Math.round((Number(a) + Number(b)) / 2)));
      // The existing item importer capitalizes Maximum Life. Compare canonical words and values.
      for (const locale of locales) {
        const text = localizeStatLine(roll, locale, 'poe2');
        const canonical = (line: string) => line.replace(/\s+/g, ' ').toLowerCase();
        expect(canonical(normalizeStatLineToEn(text, 'poe2')), text).toBe(canonical(roll));
      }
    }
  });

  it.each([
    'Grants Skill: Level 10 Compose Requiem', 'Grants Skill: Level (1-20) Decompose',
    'Grants Skill: Decompose', 'Grants Skill: Purity of Ice', 'Grants Skill: Withering Presence',
    'Allocates Arcane Intensity', "Allocates Zarokh's Gift", 'Legacy of Jade',
    'Curse Skills have (-50-30)% reduced Skill Effect Duration',
    'Enemies in your Storms have -(25-15)% to all Elemental Resistances',
    'Your Sand Disks are Vampiric\nTrigger Blood Pool when your Sand Disks expire',
    'Skills which can be boosted by Elemental Ground Surfaces can\nalso be Boosted by Blood Ground',
    'Regenerate 3.8% of maximum Runic Ward per second during Effect',
    '25% increased Area of Effect if used from Ready Stance', 'Breaks 500 Armour on Critical Hit',
    'Purifies on Killing Blow', '48% increased Effect of Jewel Socket Passive Skills containing Corrupted Rare Jewels',
    'Fires 1 additional Projectile', 'Fires 5 additional Projectiles', 'Chains +1 time',
    'Repeats 1 additional time', 'Supported Skills consume 15 Corpses within 5 metres when entering Stealth',
  ])('round-trips PoE 2 %s', en => roundTrip(en, 'poe2'));

  it.each([
    'Your Critical Strikes do not deal extra Damage', 'Allocates Acrimony', 'Allocates High Voltage',
    'Allocates Knife in the Back if you have the matching modifier on Forbidden Flame',
    '25% more Damage while there is at most one Rare or Unique Enemy nearby',
    '15% increased maximum Life if there are no Life Modifiers on Equipped Body Armour',
    '10% increased Damage per Summoned Golem', 'Each Mine applies 2% increased Damage taken to Enemies within 6 metres',
    '+500 to Accuracy Rating\n-2 to Accuracy Rating per Level', 'This item can be anointed by Cassia',
    'Staff Attacks deal 12% increased Damage with Hits and Ailments',
  ])('round-trips PoE 1 %s', en => roundTrip(en, 'poe1'));

  it('preserves all rolls when the clipboard joins translated lines', () => {
    const scorch = "35% chance when you Kill a Scorched Enemy to Burn Each surrounding Enemy for 4 seconds, dealing 8% of the Killed Enemy's Life as Fire Damage per second";
    const ground = '31% chance to count as being boosted by Ignited Ground, 50% chance to count as being boosted by Shocked Ground, 47% chance to count as being boosted by Chilled Ground';
    for (const locale of locales) {
      const merged = (parts: string[], game: GameId) => parts.map(s => localizeStatLine(s, locale, game)).join('');
      expect(normalizeStatLineToEn(merged(scorch.split(/ (?=Enemy for)/), 'poe1'), 'poe1')).toBe(scorch);
      const text = merged(ground.split(/(?<=,) /), 'poe2');
      expect(normalizeStatLineToEn(text, 'poe2')).toBe(ground);
      expect(normalizeStatLineToPoe2En(text, { target: 'export', item: true })).toBe(ground);
    }
  });

  it('retains a single Bonded prefix on wrapped rune modifiers', () => {
    const body = '36% chance when collecting an Elemental Infusion to gain an additional Elemental Infusion of the same type';
    for (const input of ['Bonded: Bonded: ' + body, 'Bonded: ' + body.replace('additional', 'Bonded: additional')]) {
      for (const locale of ['en', ...locales] as const) {
        const text = localizeStatLine(input, locale, 'poe2');
        expect(text.match(/Bonded:|羁绊：|羈絆：/g)).toHaveLength(1);
        expect(normalizeStatLineToEn(text, 'poe2')).toBe('Bonded: ' + body);
      }
    }
  });

  it('uses registered names in both directions without crossing games or namespaces', () => {
    const names = { en: 'Test Name', 'zh-CN': '临时技能', 'zh-TW': '臨時技能' };
    const nodes = { en: 'Test Name', 'zh-CN': '临时天赋', 'zh-TW': '臨時天賦' };
    registerGemNameLookup('poe2', (key, target) => Object.values(names).includes(key) ? names[target] : undefined);
    registerNotableNameLookup('poe2', (key, target) => Object.values(nodes).includes(key) ? nodes[target] : undefined);
    try {
      roundTrip('Grants Skill: Level 15 Test Name', 'poe2');
      roundTrip('Allocates Test Name', 'poe2');
      expect(localizeStatLine('Allocates Test Name', 'zh-TW', 'poe2')).toBe('配置 臨時天賦');
      expect(localizeStatLine('Grants Skill: Test Name', 'zh-CN', 'poe2')).toBe('授予技能：临时技能');
      expect(localizeStatLine('Allocates Test Name', 'zh-CN', 'poe1')).toContain('Test Name');
    } finally {
      registerGemNameLookup('poe2', undefined);
      registerNotableNameLookup('poe2', undefined);
    }
  });
});

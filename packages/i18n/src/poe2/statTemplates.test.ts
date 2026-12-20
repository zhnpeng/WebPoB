import { describe, expect, it } from 'vitest';
import { localizeStatLine, normalizeStatLineToEn, normalizeStatLineToPoe2En } from '../normalizer.js';

const importItem = (line: string) => normalizeStatLineToPoe2En(line, { target: 'import', item: true });

describe('Original Sin and Molten Tenet modifier text', () => {
  it.each([
    [
      'Chaos Resistance of Enemies in your [Presence] is 0',
      '你在场范围内敌人的混沌抗性为 0',
      '在你存在範圍內的敵人混沌抗性為 0',
      'Chaos Resistance of Enemies in your Presence is 0',
    ],
    [
      'Enemies in your [Presence] Gain 10% of their [PhysicalDamage|Physical Damage] as Extra [FireDamage|Fire Damage]',
      '在场的敌人获得等同于物理伤害 10% 的额外火焰伤害',
      '在你存在範圍內的敵人獲得相當於其物理傷害 10% 的額外火焰傷害',
      'Enemies in your Presence Gain 10% of their Physical Damage as Extra Fire Damage',
    ],
    [
      '10% of [FireDamage|Fire Damage] prevented [Recoup|Recouped] as [Life]',
      '将避免的火焰伤害的 10% 吸纳为生命',
      '所防止的火焰傷害的 10% 回復為生命',
      '10% of Fire Damage prevented Recouped as Life',
    ],
    [
      'Gain 10% of [PhysicalDamage|Physical Damage] as Extra [FireDamage|Fire Damage]',
      '获得等同于10%物理伤害的额外火焰伤害',
      '獲得 10% 物理傷害的火焰傷害',
      'Gain 10% of Physical Damage as Extra Fire Damage',
    ],
  ])('renders and imports %s', (source, cn, tw, en) => {
    expect(localizeStatLine(source, 'en', 'poe2')).toBe(en);
    for (const [locale, text] of [['zh-CN', cn], ['zh-TW', tw]] as const) {
      expect(localizeStatLine(source, locale, 'poe2')).toBe(text);
      expect(localizeStatLine(en, locale)).toBe(text); // The comparison drawer omits game.
      expect(normalizeStatLineToEn(text, 'poe2')).toBe(en);
      expect(importItem(text.replaceAll(' ', ''))).toBe(en);
    }
  });

  it.each([
    ['Fire', '火焰', '火焰'],
    ['Cold', '冰霜', '冰冷'],
    ['Lightning', '闪电', '閃電'],
    ['Elemental', '元素', '元素'],
  ])('preserves the signed armour roll or range against %s damage in previews', (type, cn, tw) => {
    for (const roll of ['+38', '38', '+(25-50)', '(25-50)']) {
      const en = `${roll}% of Armour also applies to ${type} Damage`;
      const source = en.replace('Armour', '[Armour]');
      expect(localizeStatLine(source, 'en', 'poe2')).toBe(en);
      for (const [locale, text] of [
        ['zh-CN', `${roll}% 的护甲同样作用于${cn}伤害`],
        ['zh-TW', `${roll}% 護甲也套用於${tw}傷害`],
      ] as const) {
        expect(localizeStatLine(source, locale, 'poe2')).toBe(text);
        expect(localizeStatLine(en, locale)).toBe(text);
        // Item imports resolve untagged ranges at the midpoint and omit a leading plus.
        expect(importItem(text)).toBe(`38% of Armour also applies to ${type} Damage`);
      }
    }
  });

  it.each(['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos'])(
    'round-trips %s damage gains and prevented damage without losing the subject or pool',
    type => {
      const lines = [
        ...['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos'].map(extra =>
          `Enemies in your Presence Gain 17% of their ${type} Damage as Extra ${extra} Damage`),
        ...['Life', 'Mana', 'Energy Shield'].map(pool => `7% of ${type} Damage prevented Recouped as ${pool}`),
      ];
      for (const locale of ['zh-CN', 'zh-TW'] as const) {
        const localized = lines.map(line => localizeStatLine(line, locale, 'poe2'));
        expect(localized.join('')).not.toMatch(/[a-z\[\]|]/i);
        expect(importItem(localized.join('\r\n'))).toBe(lines.join('\n'));
      }
    },
  );

  it('keeps legacy armour text readable and imports both Chinese client spellings', () => {
    const en = '38% of Armour also applies to Fire Damage';
    const legacy = '38%的護甲值也會套用至火焰傷害';
    expect(localizeStatLine(en, 'zh-TW', 'poe1')).toBe(legacy);
    expect(importItem(legacy)).toBe(en);
    expect(importItem('+38% [Armour|護甲]也套用於[FireDamage|火焰傷害]')).toBe(en);
    expect(importItem('獲得等同於10%物理傷害的額外火焰傷害')).toBe('Gain 10% of Physical Damage as Extra Fire Damage');
  });
});

describe('PoE 2 conditional stat wording shared with the passive tree', () => {
  it.each([
    ['30% increased Armour and Evasion Rating while Leeching', '在偷取期間，增加30%護甲值和閃避值'],
    ['80% increased Armour and Evasion Rating when on Low Life', '貧血狀態時，增加80%護甲值和閃避值'],
    ['30% increased Mana Regeneration Rate while Shocked', '被感電時，增加30%魔力回復率'],
    ['Allies in your Presence have 30% increased Glory generation', '處於你存在範圍中的友方增加30%生成的榮耀'],
    ['25% increased Attack Damage while Surrounded', '被包圍時，增加25%攻擊傷害'],
  ])('keeps the native subject and condition in %s', (en, tw) => {
    expect(localizeStatLine(en, 'zh-TW', 'poe2')).toBe(tw);
    expect(importItem(tw)).toBe(en);
    expect(importItem(localizeStatLine(en, 'zh-CN', 'poe2'))).toBe(en);
  });
});

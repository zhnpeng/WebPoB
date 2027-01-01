import { describe, expect, it } from 'vitest';
import { localizeStatLine, normalizeStatLineToEn, normalizeStatLineToPoe2En } from './normalizer.js';

describe('PoE 1 equipment clipboard descriptions', () => {
  it.each([
    ['Regenerate 15 Life per second for each Uncorrupted Item Equipped', '每件未腐化装备每秒再生 15 生命', '每件未汙染裝備每秒回復 15 生命'],
    ['-2 to Total Mana Cost of Skills for each Corrupted Item Equipped', '每件已腐化装备使技能总魔力消耗 -2', '每件已汙染裝備使技能總魔力消耗 -2'],
    ['Chaos Resistance is Zero', '混沌抗性为零', '混沌抗性為零'],
    ['35% increased maximum Life and reduced Fire Resistance', '生命上限提高 35%，火焰抗性降低 35%', '增加 35% 最大生命，減少 35% 火焰抗性'],
    ['35% increased maximum Mana and reduced Cold Resistance', '魔力上限提高 35%，冰霜抗性降低 35%', '增加 35% 最大魔力，減少 35% 冰冷抗性'],
    ['35% increased Global maximum Energy Shield and reduced Lightning Resistance', '全局能量护盾上限提高 35%，闪电抗性降低 35%', '增加 35% 全域最大能量護盾，減少 35% 閃電抗性'],
  ])('round trips %s', (en, cn, tw) => {
    expect(localizeStatLine(en, 'zh-CN', 'poe1')).toBe(cn);
    expect(localizeStatLine(en, 'zh-TW', 'poe1')).toBe(tw);
    for (const text of [cn, tw]) expect(normalizeStatLineToEn(text, 'poe1')).toBe(en);
  });

  it('does not collapse distinct rolls into a single pool and resistance modifier', () => {
    expect(normalizeStatLineToEn('生命上限提高 35%，火焰抗性降低 20%', 'poe1')).not.toContain('and reduced Fire Resistance');
  });
});

describe.each(['poe1', 'poe2'] as const)('%s shared equipment vocabulary', game => {
  const normalize = (line: string) => normalizeStatLineToEn(line, game);

  it.each([
    ['消耗的充能次数提高 12%', '12% increased Charges used'],
    ['消耗的充能次数降低 12%', '12% reduced Charges used'],
    ['充能次数提高 12%', '12% increased Charges'],
    ['充能次数降低 12%', '12% reduced Charges'],
    ['魔力回复速度总降 20%', '20% less Mana Regeneration Rate'],
    ['魔力恢复速度总降 20%', '20% less Mana Recovery Rate'],
    ['粉碎的护甲提高 12%', 'Break 12% increased Armour'],
    ['增加12%護甲值破壞', 'Break 12% increased Armour'],
    ['每个镶嵌的插槽全局护甲，闪避与能量护盾提高 12%', '12% increased Global Armour, Evasion and Energy Shield per Socket filled'],
    ['镶嵌的增幅器物品效果提高 12%', '12% increased effect of Socketed Augment Items'],
    ['纪念 712 件尤特雷德世系值得传唱的事迹', 'Remembrancing 712 songworthy deeds by the line of Uhtred'],
    ['纪念 712 件欧罗什世系值得传唱的事迹', 'Remembrancing 712 songworthy deeds by the line of Olroth'],
  ])('keeps the full scope of %s', (input, english) => {
    expect(normalize(input)).toBe(english);
  });

  it.each(['+1.5', '-2', '+0'])('preserves the sign of base critical chance %s', value => {
    const en = value + '% to Critical Strike Chance';
    const cn = '基础暴击率 ' + value + '%';
    const tw = value + '% 基礎暴擊率';
    expect(localizeStatLine(en, 'zh-CN', game)).toBe(cn);
    expect(localizeStatLine(en, 'zh-TW', game)).toBe(tw);
    const suffix = game === 'poe2' ? '% to Critical Hit Chance' : '% to Critical Strike Chance';
    expect(normalize(cn)).toBe(value + suffix);
    expect(normalize(tw)).toBe(value + suffix);
    expect(normalize('25% 暴擊率')).toBe('25' + suffix);
    expect(normalize('暴击几率提高 25%')).toMatch(/^25% increased Critical (Strike|Hit) Chance$/);
  });

  it.each(['5', '7', '8', '(5-8)'])('interpolates or preserves the supplied evasion roll %s', roll => {
    const expected = 'Gain ' + (roll === '(5-8)' ? 7 : roll) + '% of Evasion Rating as extra Armour';
    for (const text of ['获得闪避值的 ' + roll + '% 作为额外护甲', '獲得閃避值的 ' + roll + '% 作為額外護甲']) {
      expect(normalize(text)).toBe(expected);
      if (game === 'poe2') expect(normalizeStatLineToPoe2En(text, { target: 'import', item: true })).toBe(expected);
    }
  });
});

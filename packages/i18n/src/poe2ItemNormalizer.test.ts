import { describe, expect, it, vi } from 'vitest';
import { normalizeStatLineToEn, normalizeStatLineToPoe2En } from './normalizer.js';

describe('PoE 2 item normalizer overhaul (W1)', () => {
  it('registers CRAFT_ITEM_CLIENT_TEMPLATES at module init even when INITIAL_OFFICIAL_ITEM_TEMPLATES is empty', async () => {
    vi.resetModules();
    vi.doMock('./officialItemTemplatesSource.js', () => ({ INITIAL_OFFICIAL_ITEM_TEMPLATES: [] }));
    try {
      const normalizer = await import('./normalizer.js');
      expect(normalizer.hasOfficialItemTemplatesLoaded()).toBe(false);
      // Entries from CRAFT_ITEM_CLIENT_TEMPLATES must resolve immediately before async fetch completes
      expect(normalizer.normalizeStatLineToEn('施法时有 50% 的几率无视眩晕', 'poe2')).toBe(
        '50% chance to Ignore Stuns while Casting',
      );
      expect(normalizer.normalizeStatLineToEn('榴弹伤害提高 30%', 'poe2')).toBe(
        '30% increased Grenade Damage',
      );
      expect(normalizer.normalizeStatLineToEn('祈唤法术伤害提高 25%', 'poe2')).toBe(
        'Invocated Spells deal 25% increased Damage',
      );
      expect(normalizer.normalizeStatLineToEn('你的击中无法被闪避\n无法造成暴击', 'poe2')).toBe(
        "Your Hits can't be Evaded\nNever deal Critical Hits",
      );
    } finally {
      vi.doUnmock('./officialItemTemplatesSource.js');
      vi.resetModules();
    }
  });

  it('strips all CN/TW parenthetical tags in both full-width and half-width parentheses', () => {
    const tags = [
      '（符文）', '(符文)',
      '（渎灵）', '(渎灵)', '（瀆靈）', '(瀆靈)',
      '（已腐化）', '(已腐化)',
      '（变异）', '(变异)', '（變異）', '(變異)',
      '（破溃）', '(破溃)', '（破潰）', '(破潰)',
      '（锁定）', '(锁定)', '（鎖定）', '(鎖定)',
      '（深渊）', '(深渊)', '（深淵）', '(深淵)',
    ];
    for (const tag of tags) {
      expect(normalizeStatLineToEn(`+45 最大生命 ${tag}`, 'poe2'), tag).toBe('+45 to maximum Life');
      expect(normalizeStatLineToPoe2En(`+45 最大生命 ${tag}`, { target: 'import', item: true }), tag).toBe(
        '+45 to maximum Life',
      );
    }
  });

  it('handles TW multiplier (更多/更少/总增/总降/總增/總降) and verb prefixes (延長/縮短/加快)', () => {
    expect(normalizeStatLineToEn('25% 更多法術傷害', 'poe2')).toBe('25% more Spell Damage');
    expect(normalizeStatLineToEn('15% 更少物理傷害', 'poe2')).toBe('15% less Physical Damage');
    expect(normalizeStatLineToEn('20% 總增火焰傷害', 'poe2')).toBe('20% more Fire Damage');
    expect(normalizeStatLineToEn('10% 總降冰冷傷害', 'poe2')).toBe('10% less Cold Damage');
    expect(normalizeStatLineToEn('20% 总增闪电伤害', 'poe2')).toBe('20% more Lightning Damage');
    expect(normalizeStatLineToEn('12% 总降混沌伤害', 'poe2')).toBe('12% less Chaos Damage');

    expect(normalizeStatLineToEn('延長 20% 持續時間', 'poe2')).toBe('20% increased Duration');
    expect(normalizeStatLineToEn('縮短 15% 持續時間', 'poe2')).toBe('15% reduced Duration');
    expect(normalizeStatLineToEn('加快 25% 生命偷取速度', 'poe2')).toBe('Leech Life 25% faster');
  });

  it.each([
    '你的击中无法被闪避，但无法造成暴击',
    '你的击中无法被闪避\n无法造成暴击',
    '你的擊中不能被閃避\n不能造成暴擊',
    "Your hits can't be Evaded Never deal Critical Strikes",
  ])('preserves two separate PoE 2 flags for %s', raw => {
    for (const normalized of [
      normalizeStatLineToEn(raw, 'poe2'),
      normalizeStatLineToPoe2En(raw, { target: 'import', item: true }),
    ]) {
      expect(normalized.split('\n')).toEqual([
        expect.stringMatching(/^Your Hits can't be Evaded$/i),
        expect.stringMatching(/^Never deal Critical (Hits|Strikes)$/i),
      ]);
    }
  });

  it('attempts full multi-line template match before splitting on newlines', () => {
    expect(
      normalizeStatLineToPoe2En('你的击中无法被闪避\n无法造成暴击', { target: 'import', item: true }),
    ).toBe("Your Hits can't be Evaded\nNever deal Critical Hits");
    expect(
      normalizeStatLineToPoe2En('你的擊中不能被閃避\n不能造成暴擊', { target: 'import', item: true }),
    ).toBe("Your Hits can't be Evaded\nNever deal Critical Hits");
    expect(
      normalizeStatLineToPoe2En(
        '攻击格挡率翻倍\n法术格挡率翻倍\n被格挡的击中对你造成 65% 伤害',
        { target: 'import', item: true },
      ),
    ).toBe(
      'Chance to Block Attack Damage is doubled Chance to Block Spell Damage is doubled You take 65% of Damage from Blocked Hits',
    );
    // Independent multi-line stats still split cleanly
    expect(
      normalizeStatLineToPoe2En('+30 力量\n+40 敏捷', { target: 'import', item: true }),
    ).toBe('+30 to Strength\n+40 to Dexterity');
  });

  it('strips local prefixes (该装备的/此物品的) cleanly before template hash fallback without breaking explicit item templates', () => {
    expect(normalizeStatLineToEn('该装备的护甲提高 85%', 'poe2')).toBe('85% increased Armour');
    expect(normalizeStatLineToEn('此物品的闪避和能量护盾提高 60%', 'poe2')).toBe(
      '60% increased Evasion and Energy Shield',
    );
    expect(normalizeStatLineToEn('该装备的榴弹伤害提高 30%', 'poe2')).toBe('30% increased Grenade Damage');
    // Templates that genuinely start with 此物品/此武器 must remain exact
    expect(normalizeStatLineToEn('此物品只能镶嵌符文', 'poe2')).toBe('Only Runes can be Socketed in this item');
    expect(normalizeStatLineToEn('此武器的击中穿透 15% 火焰抗性', 'poe2')).toBe(
      'Hits with this Weapon Penetrate 15% Fire Resistance',
    );
  });

  it('preserves PoE 2 item: true canonical rewrites for 增幅器 and on-kill recovery without breaking PoE 1', () => {
    expect(normalizeStatLineToPoe2En('镶嵌的增幅器物品效果提高 40%', { target: 'import', item: true })).toBe(
      '40% increased effect of Socketed Augment Items',
    );
    expect(normalizeStatLineToPoe2En('镶嵌的增幅器物品效果提高 40%', { item: true })).toBe(
      '40% increased effect of Socketed Augment Items',
    );
    expect(normalizeStatLineToPoe2En('击败时回复 2% 生命', { target: 'import', item: true })).toBe(
      'Recover 2% of maximum Life on Kill',
    );
    expect(normalizeStatLineToPoe2En('击败时回复 2% 生命', { item: true })).toBe(
      'Recover 2% of maximum Life on Kill',
    );
    expect(normalizeStatLineToPoe2En('击败时回复 3% 魔力', { item: true })).toBe(
      'Recover 3% of maximum Mana on Kill',
    );
    expect(normalizeStatLineToPoe2En('击败时回复 4% 能量护盾', { item: true })).toBe(
      'Recover 4% of maximum Energy Shield on Kill',
    );
    // PoE 1 path remains unaffected
    expect(normalizeStatLineToEn('暴击率提高 20%', 'poe1')).toBe('20% increased Critical Strike Chance');
  });
});

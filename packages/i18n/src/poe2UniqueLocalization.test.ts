import { describe, expect, it } from 'vitest';
import type { GameId, Locale } from '@webpob/core';
import { localizeStatLine } from './normalizer.js';

const locales: Locale[] = ['en', 'zh-CN', 'zh-TW'];
const games: Array<GameId | undefined> = [undefined, 'poe2'];

describe.each(games)('PoE 2 unique localization with game=%s', game => {
  describe.each(locales)('%s', locale => {
    // Two-argument callers include the item comparison drawer in ItemsTab.
    function localized(line: string) {
      return game === undefined ? localizeStatLine(line, locale) : localizeStatLine(line, locale, game);
    }
    function expectTranslation(line: string, cn: string, tw: string) {
      const result = localized(line);
      expect(result).toBe(locale === 'en' ? line : locale === 'zh-TW' ? tw : cn);
      if (locale !== 'en') expect(result).not.toMatch(/[a-z]/i);
    }

    it.each([
      ['Parry', '招架', '招架'],
      ['Raise Shield', '架盾', '展開護盾'],
      ['Spear Throw', '战矛飞掷', '長矛投擲'],
    ])('translates innate granted skill %s with and without a level', (en, cn, tw) => {
      expectTranslation(`Grants Skill: ${en}`, `授予技能：${cn}`, `授予技能：${tw}`);
      for (const level of [1, 20]) {
        expectTranslation(`Grants Skill: Level ${level} ${en}`, `授予技能：等级 ${level} ${cn}`, `授予技能：等級 ${level} ${tw}`);
      }
    });

    it.each([
      'Attacks Gain 15% of Physical Damage as extra Chaos Damage',
      'Attacks Gain 15% of Physical Damage as Extra Chaos Damage',
      'Attacks gain 15% of Physical damage as extra Chaos damage',
      'attacks gain 15% of physical damage as extra chaos damage',
      'ATTACKS GAIN 15% OF PHYSICAL DAMAGE AS EXTRA CHAOS DAMAGE',
    ])('translates Beyond Reach regardless of casing: %s', line => {
      expectTranslation(line, '攻击获得相当于物理伤害 15% 的额外混沌伤害', '攻擊獲得相當於物理傷害 15% 的額外混沌傷害');
    });

    it.each([
      ['Fire', '火焰', '火焰', 'Cold', '冰霜', '冰冷'],
      ['Cold', '冰霜', '冰冷', 'Lightning', '闪电', '閃電'],
      ['Lightning', '闪电', '閃電', 'Physical', '物理', '物理'],
      ['Chaos', '混沌', '混沌', 'Fire', '火焰', '火焰'],
      ['Elemental', '元素', '元素', 'Chaos', '混沌', '混沌'],
    ])('supports attack damage gains from %s with decimal rolls', (from, fromCn, fromTw, to, toCn, toTw) => {
      expectTranslation(
        `Attacks Gain 12.5% of ${from} Damage as extra ${to} Damage`,
        `攻击获得相当于${fromCn}伤害 12.5% 的额外${toCn}伤害`,
        `攻擊獲得相當於${fromTw}傷害 12.5% 的額外${toTw}傷害`,
      );
    });

    it.each(['0.5 seconds', '1 second', '1 seconds'])('translates joined and wrapped Cracklecreep descriptions with %s', duration => {
      const seconds = duration.split(' ')[0];
      const first = 'Ignites you inflict spread to other Enemies that';
      const second = `stay within 1.5 metres for ${duration}`;
      const cn = `你施加的点燃会扩散给在 1.5 米内停留 ${seconds} 秒的其他敌人`;
      const tw = `你施加的點燃會擴散給在 1.5 米內停留 ${seconds} 秒的其他敵人`;
      for (const separator of [' ', '\n', '\r\n']) {
        expectTranslation(`${first}${separator}${second}`, cn, tw);
      }
    });

    it('translates the separate legacy ignite-spread sentence prefix', () => {
      expectTranslation(
        'Ignites you inflict spread to other Enemies that',
        '你施加的点燃会扩散给符合以下条件的其他敌人：',
        '你施加的點燃會擴散給符合以下條件的其他敵人：',
      );
    });

    it.each(['0.5 seconds', '1 second', '1 seconds'])('translates the separate legacy ignite-spread condition with %s', duration => {
      const seconds = duration.split(' ')[0];
      expectTranslation(`stay within 1.5 metres for ${duration}`, `在 1.5 米内停留 ${seconds} 秒`, `在 1.5 米內停留 ${seconds} 秒`);
    });

    it.each(['Spiralling Conspiracy', 'Spiraling Conspiracy'])(
      'translates both current and legacy Raven granted-skill spelling (%s) with and without level',
      skillName => {
        expectTranslation(`Grants Skill: ${skillName}`, '授予技能：鸦群密谋', '授予技能：邪鴉旋纏');
        expectTranslation(`Grants Skill: Level 10 ${skillName}`, '授予技能：等级 10 鸦群密谋', '授予技能：等級 10 邪鴉旋纏');
      },
    );
  });
});

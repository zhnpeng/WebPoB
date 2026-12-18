import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  localizeStatLine,
  localizeText,
  normalizeStatLineToEn,
  POE2_JEWEL_SKILLS,
  SLOT_LABELS,
  toSimplifiedZh,
  toTraditionalZh,
  UI_MESSAGES,
} from './index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(__dirname, '../../../apps/web/public/data');

describe('Track A localization parity & regression guards', () => {
  it('uses CN 咒符 and TW 護符 for PoE 2 Charm without corrupting 守护符文 / 庇护符文', () => {
    for (let i = 1; i <= 6; i++) {
      const slot = `Charm ${i}` as keyof typeof SLOT_LABELS;
      expect(SLOT_LABELS[slot].zh).toBe(`咒符 ${i}`);
      expect(SLOT_LABELS[slot].zhTw).toBe(`護符 ${i}`);
    }
    expect(localizeStatLine('20% increased Charm Effect Duration', 'zh-CN', 'poe2')).toContain('咒符');
    expect(localizeStatLine('20% increased Charm Effect Duration', 'zh-TW', 'poe2')).toContain('護符');
    expect(localizeStatLine('Has 2 Charm Slots', 'zh-CN', 'poe2')).toContain('咒符');
    expect(localizeStatLine('Has 2 Charm Slots', 'zh-TW', 'poe2')).toContain('護符');

    expect(toTraditionalZh('咒符效果')).toBe('護符效果');
    expect(toTraditionalZh('涌现守护符文')).toBe('湧現守護符文');
    expect(toTraditionalZh('结界庇护符文')).toBe('結界庇護符文');
    expect(toSimplifiedZh('護符效果')).toBe('咒符效果');
    expect(toSimplifiedZh('湧現守護符文')).toBe('涌现守护符文');
    expect(toSimplifiedZh('結界庇護符文')).toBe('结界庇护符文');
    expect(toSimplifiedZh('十字弓')).toBe('战弩');
    expect(toSimplifiedZh('戰弩')).toBe('战弩');
  });

  it('converts missing S->T characters and context-sensitive TW phrases cleanly without corrupting 行者 compounds', () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ['没有', '沒有'],
      ['至高颓靡', '至高頹靡'],
      ['黑镰训练', '黑鐮訓練'],
      ['防御', '防禦'],
      ['烟雾', '煙霧'],
      ['占用', '佔用'],
      ['采集', '採集'],
      ['征兆', '徵兆'],
      ['轻松', '輕鬆'],
      ['生命恢复', '生命恢復'],
      ['魔力回复', '魔力回復'],
      ['溃烂复仇', '潰爛復仇'],
      ['只有', '只有'],
      ['只能', '只能'],
      ['只影响', '只影響'],
      ['只对', '只對'],
      ['多里亚尼', '多里亞尼'],
      ['系统', '系統'],
      ['合并', '合併'],
      ['每秒钟', '每秒鐘'],
      ['干扰', '干擾'],
      ['征服者', '征服者'],
      ['流放之路 2', '流亡黯道 2'],
      ['基石天赋', '關鍵天賦'],
      ['项链', '項鍊'],
      ['支持', '支援'],
      ['数据', '資料'],
      ['构筑体检诊断', '構築體檢診斷'],
      ['暗金升级推荐', '傳奇升級推薦'],
      ['对阵巅峰 Boss', '對陣巔峰 Boss'],
      ['官方传奇暗金库', '官方傳奇庫'],
      // Compound words containing 行者 must never be corrupted to 僧侶
      ['灵魂行者', '魂靈行者'],
      ['苦行者', '苦行者'],
      ['潜行者', '潛行者'],
      ['夜行者', '夜行者'],
    ];
    for (const [cn, expectedTw] of cases) {
      expect(toTraditionalZh(cn), cn).toBe(expectedTw);
    }
  });

  it('has zero Simplified leaks or CN terminology regressions in UI_MESSAGES zh-TW and POE2_JEWEL_SKILLS TW', () => {
    const forbiddenTw = /没有|骄傲|颓靡|黑镰|潰爛複仇|多裏亞尼|流放之路|不支持|珠寶數據|物品文本|打開批量|打開官方|已設定的核心|已設定的匹配|基石天賦/;
    for (const [key, value] of Object.entries(UI_MESSAGES['zh-TW'])) {
      expect(value, `UI_MESSAGES['zh-TW']['${key}']`).not.toMatch(forbiddenTw);
    }

    const forbiddenSkillTw = /基础弩箭|夏乌拉|燃尽|崩雷闪击|天陨|冰雹风暴|陨石|星陨|空手打击/;
    for (const [en, , tw] of POE2_JEWEL_SKILLS) {
      expect(tw, `POE2_JEWEL_SKILLS[${en}]`).not.toMatch(forbiddenSkillTw);
    }

    const poe2TwOverlay = JSON.parse(
      fs.readFileSync(path.join(dataDir, 'poe2-i18n-zh-TW.json'), 'utf8'),
    ) as { nodes?: Record<string, string> };
    expect(poe2TwOverlay.nodes?.['27078']).toBe('消耗狂怒球後的傷害');
    expect(poe2TwOverlay.nodes?.['35604']).toBe('消耗狂怒球後的傷害');
  });

  it('translates 100% of PoE 2 rune lines (lines + bonded) and Jewel Workshop lines in zh-CN and zh-TW', () => {
    const runesPayload = JSON.parse(
      fs.readFileSync(path.join(dataDir, 'poe2-runes.json'), 'utf8'),
    ) as { runes: Record<string, Record<string, { lines?: string[]; bonded?: string[] }>> };

    const uniqueLines = new Set<string>();
    for (const entry of Object.values(runesPayload.runes)) {
      for (const slotData of Object.values(entry)) {
        for (const line of [...(slotData.lines ?? []), ...(slotData.bonded ?? [])]) {
          uniqueLines.add(line);
        }
      }
    }
    expect(uniqueLines.size).toBeGreaterThan(700);

    const untranslated: string[] = [];
    for (const line of uniqueLines) {
      for (const locale of ['zh-CN', 'zh-TW'] as const) {
        const localized = localizeStatLine(line, locale, 'poe2');
        if (/[A-Za-z]{2,}/.test(localized)) {
          untranslated.push(`${locale}: ${line} => ${localized}`);
        }
      }
    }
    expect(untranslated).toEqual([]);

    const workshopLines = [
      'Limited to: 1',
      'Limited to: 1 Split Personality',
      'Minions Regenerate 2% of maximum Life per second',
      '12% increased Armour, Evasion and Energy Shield from Equipped Shield',
      '2% increased Hazard Damage',
      '2% increased Damage with Plant Skills',
      '8% increased Life Flask Charges gained',
      '8% increased Mana Flask Charges gained',
      'Banner Skills have 2% increased Area of Effect',
      '2% increased Damage if you have Consumed a Corpse Recently',
    ];
    for (const line of workshopLines) {
      for (const locale of ['zh-CN', 'zh-TW'] as const) {
        const localized = localizeStatLine(line, locale, 'poe2');
        expect(localized, `${locale}: ${line}`).not.toMatch(/[A-Za-z]{2,}/);
        expect(localized, `${locale}: ${line}`).toMatch(/[\u3400-\u9fff]/);
      }
    }
  });

  it('strips inline markup and supports parameterized rune templates, traditional markup, and unscoped conquered grants', () => {
    expect(localizeText({ en: '<white>{[Armour]} & [EnergyShield|Energy Shield] [PoE 2]', zh: '<white>{[护甲]} [PoE 2]' }, 'en'))
      .toBe('Armour & Energy Shield [PoE 2]');
    expect(localizeStatLine('{tags:life}{range:0.5}<white>{+40 to [MaximumLife|maximum Life]}', 'zh-CN', 'poe2'))
      .toContain('40');
    expect(localizeStatLine('{tags:life}{range:0.5}<white>{+40 to [MaximumLife|maximum Life]}', 'zh-CN', 'poe2'))
      .not.toMatch(/[<>{}\[\]]/);

    expect(normalizeStatLineToEn('[LegacyOfBismuth|灰岩] 繼承', 'poe2')).toBe('Legacy of Bismuth');
    expect(normalizeStatLineToEn('分配 [DeliriumAnoint_Paragon|典範]', 'poe2')).toBe('Allocates Paragon');
    expect(normalizeStatLineToEn('Allocates [DeliriumAnoint_Paragon|Paragon]', 'poe2')).toBe('Allocates Paragon');

    // Parameterized {0} placeholders (previously hardcoded ranges)
    expect(localizeStatLine('Charms applied to you have 20% increased Effect', 'zh-CN', 'poe2')).toBe('对你生效的咒符效果提高 20%');
    expect(localizeStatLine('Charms applied to you have 20% increased Effect', 'zh-TW', 'poe2')).toBe('對你生效的護符效果增加 20%');
    expect(localizeStatLine('Gain 6% of Evasion Rating as extra Armour', 'zh-CN', 'poe2')).toContain('6%');
    expect(localizeStatLine('Grants Skill: Level 18 Crushing Earth', 'zh-TW', 'poe2')).toBe('獲得技能：等級 18 破碎大地');
    expect(localizeStatLine('18% of Blood Loss on enemies Leeched as Life on Killing Blow', 'zh-CN', 'poe2')).toContain('18%');

    // Optional scope on Conquered Passive Skills without double-converting already-TW inner stat
    expect(localizeStatLine('Conquered Passive Skills also grant +8 to Strength', 'zh-CN', 'poe2'))
      .toBe('被抑制的天赋技能还会提供 +8 力量');
    expect(localizeStatLine('Conquered Passive Skills also grant +8 to Strength', 'zh-TW', 'poe2'))
      .toBe('被抑制的天賦技能還會提供 +8 力量');
  });
});

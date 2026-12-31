import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { normalizeStatLineToEn, normalizeStatLineToPoe2En } from './normalizer.js';

const itemImport = { target: 'import', item: true } as const;

describe('PoE 2 Chinese item modifier import', () => {
  it.each([
    ['+2 to Level of all Cold Spell Skills', '所有冰霜法术技能等级 +2', '+2全部冰冷法術技能等級'],
    ['+2 to Level of all Warcry Skill Gems', '所有战吼技能宝石等级提高 +2', '+2全部戰吼技能寶石等級'],
    ['Bow Attacks have +25% Surpassing chance to fire an additional Projectile', '弓类攻击有 +25% 的溢出几率发射一个额外投射物', '弓攻擊擁有+25%滿溢機率發射一個額外投射物'],
    ['Minions have +70% Surpassing chance to fire an additional Projectile', '召唤生物有 +70% 的溢出几率发射一个额外投射物', '召喚物擁有+70%機率發射一個額外投射物'],
    ['25% more Attack damage while on Low Mana', '低魔时，攻击伤害总增 25%', '貧魔時擁有25%更多攻擊傷害'],
    ['10% less damage taken while on Low Life', '低血时受到的伤害总降 10%', '貧血時承受10%更少傷害'],
    ['Attacks Gain 15% of Damage as Extra Cold Damage', '攻击获得等同于15%伤害的额外冰霜伤害', '攻擊獲得等同於傷害15%的額外冰冷傷害'],
    ['Gain 15% of Damage as Extra Fire Damage with Spells', '法术获得等同于15%伤害的额外火焰伤害', '法術獲得等同於傷害15%的額外火焰傷害'],
    ['Has +1 Charm Slot', '具有 +1 个咒符栏', '有+1個護符欄位'],
    ['Has +2 Charm Slots', '具有 +2 个咒符位', '有+2個護符欄位'],
    ['Prevent +12% of Damage from Deflected Hits', '阻挡+12%受到的偏转击中伤害', '抵禦偏斜擊中的+12%傷害'],
    ['5% additional Physical Damage Reduction during any Flask Effect', '药剂持续期间，获得额外 5% 物理伤害减免', '在任何藥劑效果期間，具有額外5%物理傷害減免'],
    ['20% increased Attack and Cast Speed during any Flask Effect', '药剂持续期间，攻击和施法速度提高 20%', '在任何藥劑效果期間，增加20%攻擊和施法速度'],
    ['15% increased Cast Speed during any Mana Flask Effect', '任何魔力药剂效果持续期间，施法速度提高 15%', '在任何魔力藥劑效果期間，增加15%施法速度'],
    ['(20-30)% increased bonuses gained from Shapeshifting forms', '从变形形态获得的加成提高 (20-30)%', '增加(20-30)%在型態之間變形所獲得的加成'],
    ['3 to 7 Added Cold Damage per Frenzy Charge', '每个狂怒球附加3 - 7 冰霜伤害', '每有一個狂怒球，附加3至7冰冷傷害'],
    ['2 to 4 Fire Thorns damage per 100 maximum Life', '每有 100 点生命上限，获得 2 - 4 火焰荆棘伤害', '每100點最大生命，附加2至4點火焰荊棘傷害'],
    ['+(4-5)% to Fire Spell Critical Hit Chance', '火焰法术暴击率提高 +(4-5)%', '火焰法術暴擊機率+(4-5)%', '火焰法術暴擊率+(4-5)%'],
    ['+4% to Cold Spell Critical Hit Chance', '冰霜法术暴击率提高 +4%', '冰冷法術暴擊機率+4%', '冰霜法术暴击率 +4%'],
    ['+4% to Lightning Spell Critical Hit Chance', '闪电法术暴击率提高 +4%', '閃電法術暴擊機率+4%', '閃電法術暴擊率+4%'],
    ['Socketed Gems have 20% more Attack and Cast Speed', '此物品上的技能石攻击和施法速度总增 20%', '插槽中的技能有20%更多攻擊和施法速度'],
    ['Socketed Gems deal 3 to 7 Added Fire Damage', '插入的技能石附加 3 到 7 点火焰伤害', '插槽中的寶石造成3至7額外火焰傷害'],
    ['Inherent Rage Loss starts 1 second later', '固有的怒火损失延迟 1 秒开始', '盛怒的固有損失延後1秒開始'],
    ['Projectiles have (25-50)% chance for an additional Projectile when Forking', '投射物分叉时有 (25-50)% 的几率发射一枚额外投射物', '投射物分裂時，有(25-50)%機率產生額外1個投射物'],
    ['Upgrades radius to Very Large', '将范围升级为极大型', '將範圍升級至非常大'],
  ])('preserves the meaning and rolls of %s', (expected, ...lines) => {
    for (const line of lines) {
      expect(normalizeStatLineToPoe2En(line, itemImport), line).toBe(expected);
      expect(normalizeStatLineToEn(line, 'poe2'), line).toBe(expected);
    }
  });

  it.each([
    ['20% increased Mana Regeneration Rate', '魔力再生速度提高 20%', '增加 20% 魔力再生速度', '增加 20% 魔力回復率'],
    ['20% reduced Mana Regeneration Rate', '魔力再生速度降低 20%', '減少 20% 魔力再生速度'],
    ['20% increased Life Regeneration rate', '生命再生速度提高 20%', '增加 20% 生命再生速度', '增加 20% 生命回復率'],
    ['20% reduced Life Regeneration rate', '生命再生速度降低 20%', '減少 20% 生命再生速度'],
    ['40% increased Effect of Consecrated Ground you create', '你制造奉献地面的效果提高 40%', '增加 40% 你製造奉獻地面的效果'],
    ['+10% to Damage over Time Multiplier for Poison', '+10% 中毒持续伤害加成', '+10% 中毒持續傷害加成'],
    ['+4% to Damage Over Time Multiplier with Spell Skills', '法术技能的持续伤害加成 +4%', '法術技能的持續傷害加成 +4%'],
    ['12% increased Attack Physical Damage', '攻击造成的物理伤害提高 12%', '增加 12% 攻擊造成的物理傷害'],
    ['12% increased Physical Damage with Two Handed Melee Weapons', '物理伤害在使用双手近战武器时提高 12%', '物理傷害在使用雙手近戰武器時增加 12%'],
    ['Attack Skills deal 10% increased Damage while Dual Wielding', '双持武器时，攻击技能的伤害提高 10%', '雙持武器時，攻擊技能的傷害增加 10%'],
    ['10% increased Attack Area Damage', '攻击范围伤害提高 10%', '增加 10% 攻擊範圍傷害'],
    ['35% increased Spell Area Damage', '法术范围伤害提高 35%', '增加 35% 法術範圍傷害'],
    ['20% increased Life Recovery from Flasks', '药剂回复的生命提高 20%', '增加 20% 藥劑回復的生命'],
    ['25% increased Mana Recovery from Flasks', '药剂回复的魔力提高 25%', '增加 25% 藥劑回復的魔力'],
    ['Add 8% of maximum Energy Shield to your Stun Threshold', '将能量护盾上限的 8% 附加至晕眩阈值', '將能量護盾上限的 8% 附加至暈眩門檻'],
    ['Add 8% of maximum Energy Shield to your Ailment Threshold', '将能量护盾上限的 8% 附加至异常状态阈值', '將能量護盾上限的 8% 附加至異常狀態門檻'],
  ])('normalizes shared wording for %s in both games', (expected, ...lines) => {
    for (const line of lines) {
      expect(normalizeStatLineToEn(line, 'poe1'), line).toBe(expected);
      expect(normalizeStatLineToEn(line, 'poe2'), line).toBe(expected);
      expect(normalizeStatLineToPoe2En(line, itemImport), line).toBe(expected);
    }
  });

  it('keeps the PoE 1 Transfiguration of Mind alias', () => {
    expect(normalizeStatLineToEn('心灵升华', 'poe1')).toBe('Transfiguration of Mind');
  });
});

interface ItemMod {
  id: string;
  s: string[];
  sz?: string[];
  stw?: string[];
}

describe('shipping PoE 2 item modifier catalog', () => {
  const file = path.resolve(__dirname, '../../../apps/web/public/data/poe2-item-mods.json');
  const { mods } = JSON.parse(readFileSync(file, 'utf8')) as { mods: ItemMod[] };

  it.each([['zh-CN', 'sz'], ['zh-TW', 'stw']] as const)(
    'imports at least 98%% of eligible %s lines as English',
    (locale, field) => {
      const untranslated: string[] = [];
      let total = 0;
      for (const mod of mods) {
        for (const [index, english] of mod.s.entries()) {
          const line = mod[field]?.[index];
          if (!line || /\[[^|\]]+\]/.test(english)) continue;
          total++;
          const imported = normalizeStatLineToPoe2En(line, itemImport);
          if (!/^[\x00-\x7f]+$/.test(imported)) untranslated.push([mod.id, line, imported].join(' | '));
        }
      }
      expect(total, locale).toBeGreaterThan(0);
      expect(
        (total - untranslated.length) / total,
        [locale, ...untranslated.slice(0, 10)].join('\n'),
      ).toBeGreaterThanOrEqual(0.98);
    },
  );
});

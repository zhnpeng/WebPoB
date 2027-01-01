import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  getLocaleOverlay, lookupUniqueNameEnFromZh, lookupUniqueNameZhTw, registerBaseItems,
  registerLocaleOverlay, registerPoe2RunesData, registerUniques, resolveBaseItemName,
} from '@webpob/data';
import { normalizeStatLineToPoe2En } from '@webpob/i18n';
import { formatItemToPobText, parseItemText } from '../itemParser.js';
import { parseWeGamePoe2Build } from './wegameImporter.js';

const read = (file: string) => JSON.parse(readFileSync(
  new URL(`../../../../apps/web/public/data/poe2-${file}.json`, import.meta.url), 'utf8',
));
const base = 'Moulded Mitts';
const glory = "+10 maximum Rage if you've used a Skill that Requires Glory in the past 20 seconds";
const charge = (seconds: string) => `Gain a random Charge on reaching Maximum Rage, no more than once every ${seconds} seconds`;
const lose = 'Lose all Rage on reaching Maximum Rage';
const paste = (...lines: string[]) => parseItemText(lines.join('\n'), 'mitts', 'poe2')!;

beforeAll(() => {
  registerBaseItems(read('bases'));
  registerUniques(read('uniques'));
  registerPoe2RunesData(read('runes'));
});

describe('Moulded Mitts before loading the TW overlay (#79)', () => {
  it('resolves both unique titles and all base spellings from the compact catalogs', () => {
    expect(getLocaleOverlay('poe2', 'zh-TW')).toBeUndefined();
    expect(lookupUniqueNameZhTw('Hateforge', 'poe2')).toBe('怨恨鍛造');
    expect(lookupUniqueNameZhTw("Atziri's Acuity", 'poe2')).toBe('阿茲里的捷思');
    for (const label of [base, '鑄模長手套', '铸模长手套', '铸锻护手']) {
      expect(resolveBaseItemName(label, 'poe2')).toBe(base);
      for (const name of ['仇恨熔炉', '怨恨鍛造', '怨恨锻造']) {
        expect(lookupUniqueNameEnFromZh(name, 'poe2', label)).toBe('Hateforge');
      }
      for (const name of ['阿茲里的捷思', '阿兹里的捷思']) {
        expect(lookupUniqueNameEnFromZh(name, 'poe2', label)).toBe("Atziri's Acuity");
      }
    }
  });

  it.each([
    ['怨恨鍛造', '鑄模長手套', 'Hateforge'],
    ['怨恨锻造', '铸模长手套', 'Hateforge'],
    ['仇恨熔炉', '铸锻护手', 'Hateforge'],
    ['阿茲里的捷思', '鑄模長手套', "Atziri's Acuity"],
    ['阿兹里的捷思', '铸锻护手', "Atziri's Acuity"],
  ])('imports %s on %s from WeGame and headerless text', (name, baseType, en) => {
    const build = parseWeGamePoe2Build({ equipments: { equipments: [
      { inventoryId: 'Gloves', frameType: 3, name, baseType },
    ] } });
    const expected = { name: en, baseName: base, rarity: 'UNIQUE', slotType: 'Gloves' };
    expect(build.items[build.equipped.Gloves!]).toMatchObject(expected);
    expect(paste(name, baseType)).toMatchObject({ ...expected, nameZh: name });
  });

  it('requires a matching base and respects an explicit rarity', () => {
    expect(paste('Hateforge', 'Gold Amulet').rarity).toBe('RARE');
    expect(paste('Rarity: Rare', 'Hateforge', base).rarity).toBe('RARE');
    expect(paste('稀有度：稀有', '怨恨鍛造', base).rarity).toBe('RARE');
  });
});

describe('PoE 2 Rage and Glory client wording', () => {
  it.each([
    ['過去 20 秒內若你使用了需求榮耀的技能，+10 最大盛怒', glory],
    ['過去20秒內若你使用了需求榮耀的技能，+10最大盛怒', glory],
    ['過去20秒內若你使用了需要榮耀的技能，+10 層最大盛怒', glory],
    ['过去20秒内若你使用了需求荣耀的技能，+10层最大怒火', glory],
    ['过去 20 秒内若你使用过需要荣耀的技能，怒火上限 +10', glory],
    ['擊中時獲得 4 層盛怒', 'Gain 4 Rage on Hit'],
    ['擊中時獲得4層盛怒', 'Gain 4 Rage on Hit'],
    ['击中时获得 4 层盛怒', 'Gain 4 Rage on Hit'],
    ['擊中時賦予 1 盛怒', 'Grants 1 Rage on Hit'],
    ['击中时赋予 1 盛怒', 'Grants 1 Rage on Hit'],
    ['達到最大盛怒時獲得一顆能量球，效果每 5.72 秒只能觸發一次', charge('5.72')],
    ['達到最大盛怒時獲得一顆能量球，效果每5.72秒只能觸發一次', charge('5.72')],
    ['达到最大盛怒时获得一颗随机充能球，每 4 秒最多触发一次', charge('4')],
    ['達到最大盛怒時失去所有盛怒', lose],
    ['达到最大盛怒时失去所有盛怒', lose],
  ])('normalizes %s', (line, en) => {
    expect(normalizeStatLineToPoe2En(line, { target: 'import', item: true })).toBe(en);
  });
});

describe('PoE 2 clipboard and tooltip text', () => {
  it.each(['需求 等級 60, 42 力量', '需求 等级 60, 42 力量', 'Requirements Level 60, 42 Str'])(
    'keeps %s out of modifier sections', requirement => {
      const item = paste('Rarity: Unique', 'Hateforge', base, '--------', requirement, '--------', lose);
      expect(item.levelReq).toBe(60);
      expect(item.explicits).toEqual([lose]);
      expect(item.modLines?.map(m => m.line)).toEqual([lose]);
    },
  );

  it('infers runes from a flat copy without socket or rarity headers', () => {
    expect(paste('Hateforge', base, 'Requirements Level 60, 42 Str',
      '+22% to Cold Resistance (rune)', '+22% to Lightning Resistance (rune)', lose)).toMatchObject({
      rarity: 'UNIQUE', levelReq: 60, socketCount: 2, sockets: 'S S',
      runes: ['Perfect Glacial Rune', 'Perfect Storm Rune'], explicits: [lose],
    });
  });

  it('round-trips a TW tooltip with inferred sockets, rune names and cultivation', () => {
    const item = paste(
      '怨恨鍛造', '鑄模長手套', '瓦爾手套', '需求 等級 60, 42 力量',
      '紅[R]', '+22%冰冷抗性', '藍[B]', '+22%閃電抗性',
      '增加350%護甲', '擊中時獲得4層盛怒',
      '達到最大盛怒時獲得一顆能量球，效果每5.72秒只能觸發一次', '達到最大盛怒時失去所有盛怒',
      'V', '過去20秒內若你使用了需求榮耀的技能，+10最大盛怒',
      '已汙染', '出生在瓦爾帝國邊緣的', '第一波卡魯人因腐敗而灑熱血。', '來源：試煉大師（混沌試煉）',
    );
    const expected = {
      name: 'Hateforge', baseName: base, rarity: 'UNIQUE', levelReq: 60, corrupted: true,
      sockets: 'S S', socketCount: 2, runes: ['Perfect Glacial Rune', 'Perfect Storm Rune'],
      implicits: ['+22% to Cold Resistance', '+22% to Lightning Resistance'],
      explicits: ['350% increased Armour', 'Gain 4 Rage on Hit', charge('5.72'), lose, glory],
    };
    for (const parsed of [item, paste(formatItemToPobText(item, 'poe2'))]) {
      expect(parsed).toMatchObject(expected);
      expect(parsed.modLines?.filter(m => m.bucket === 'rune').map(m => m.line)).toEqual(expected.implicits);
      expect(parsed.modLines?.filter(m => m.mutated).map(m => m.line)).toEqual([glory]);
    }
  });

  it.each(['[V]\n', '[V] '])('applies %j to only the next modifier', badge => {
    const item = paste('怨恨锻造', '铸模长手套', '瓦尔手套', '来源：试炼大师',
      badge + '过去20秒内若你使用了需求荣耀的技能，+10最大盛怒', lose, '已腐化', '一段描述');
    expect(item.explicits).toEqual([glory, lose]);
    expect(item.modLines?.filter(m => m.mutated).map(m => m.line)).toEqual([glory]);
  });

  it.each(['红[R]', '蓝[B]', '绿[G]', '綠[G]', '白[W]'])('applies %s once and keeps explicit sockets', badge => {
    const item = paste('Hateforge', base, '手套', 'Sockets: S S', badge, '+22% to Cold Resistance',
      lose, 'Corrupted', 'A tale of blood and fury.');
    expect(item).toMatchObject({ socketCount: 2, runes: ['Perfect Glacial Rune'], explicits: [lose] });
  });

  it('keeps non-unique TW bows and ambiguous crossbows consistent before and after TW overlay loading', () => {
    const verifyNonUniqueBases = () => {
      // Unambiguous Double Limb Bow (雙肢弓: 37-55 phys, 5% crit) vs Greatbow (巨弓: 33-68 phys, 6.5% crit)
      const rareDoubleLimb = paste('稀有度: 稀有', '烈風之弦', '雙肢弓');
      expect(rareDoubleLimb).toMatchObject({
        rarity: 'RARE',
        baseName: 'Double Limb Bow',
        weaponStats: { physicalMin: 37, physicalMax: 55, critChance: 5 },
      });
      const rareGreatbow = paste('稀有度: 稀有', '巨力之弦', '巨弓');
      expect(rareGreatbow).toMatchObject({
        rarity: 'RARE',
        baseName: 'Greatbow',
        weaponStats: { physicalMin: 33, physicalMax: 68, critChance: 6.5 },
      });

      // Ambiguous 緊繃十字弓 (shared by Taut Crossbow & Tense Crossbow) must never silently force Tense Crossbow on bare non-uniques
      expect(resolveBaseItemName('緊繃十字弓', 'poe2')).toBeUndefined();
      const bareAmbiguous = paste('稀有度: 稀有', '破陣之弩', '緊繃十字弓');
      expect(bareAmbiguous.baseName).toBe('緊繃十字弓');
      const wegameBareAmbiguous = parseWeGamePoe2Build({
        equipments: { equipments: [{ inventoryId: 'Weapon', frameType: 2, name: '破陣之弩', baseType: '緊繃十字弓' }] },
      });
      expect(wegameBareAmbiguous.items[wegameBareAmbiguous.equipped['Weapon 1']!]!.baseName).not.toBe('Tense Crossbow');

      // Disambiguates 緊繃十字弓 when level requirement or unique identity specifies the exact base
      const tautByReq = paste('稀有度: 稀有', '破陣之弩', '緊繃十字弓', '--------', '需求:', '等級: 45');
      expect(tautByReq.baseName).toBe('Taut Crossbow');
      for (const rampart of [paste('稀有度: 傳奇', '壁壘猛禽', '緊繃十字弓'), paste('壁壘猛禽', '緊繃十字弓')]) {
        expect(rampart).toMatchObject({ name: 'Rampart Raptor', baseName: 'Tense Crossbow', rarity: 'UNIQUE' });
      }
      const wegameRampart = parseWeGamePoe2Build({
        equipments: { equipments: [{ inventoryId: 'Weapon', frameType: 3, name: '壁壘猛禽', baseType: '緊繃十字弓' }] },
      });
      expect(wegameRampart.items[wegameRampart.equipped['Weapon 1']!]).toMatchObject({
        name: 'Rampart Raptor',
        baseName: 'Tense Crossbow',
        rarity: 'UNIQUE',
      });
    };

    expect(getLocaleOverlay('poe2', 'zh-TW')).toBeUndefined();
    verifyNonUniqueBases();

    registerLocaleOverlay('poe2', 'zh-TW', read('i18n-zh-TW'));
    expect(getLocaleOverlay('poe2', 'zh-TW')).toBeDefined();
    verifyNonUniqueBases();
  });
});

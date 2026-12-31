import { readFileSync } from 'node:fs';
import { toSimplifiedZh } from '@webpob/i18n';
import { beforeAll, describe, expect, it } from 'vitest';
import { getBaseItemStats, registerBaseItems, resolveBaseItemName } from './baseItems.js';
import { registerLocaleOverlay } from './localeOverlay.js';

const read = (file: string) => JSON.parse(readFileSync(new URL(`../../../apps/web/public/data/${file}.json`, import.meta.url), 'utf8'));

beforeAll(() => {
  for (const game of ['poe1', 'poe2'] as const) {
    registerBaseItems(read(`${game}-bases`));
    registerLocaleOverlay(game, 'zh-TW', read(`${game}-i18n-zh-TW`));
  }
});

describe('base resolution for clipboard names', () => {
  it.each([
    ['poe1', 'Amber Amulet', '琥珀护身符', '琥珀護身符', '護身符'],
    ['poe1', 'Ebony Tower Shield', '乌木塔盾', '烏木塔盾', '盾牌'],
    ['poe1', 'Vaal Regalia', '瓦尔法衣', '瓦爾法衣', '胸甲'],
    ['poe2', 'Amber Amulet', '琥珀项链', '琥珀護身符', '護身符'],
    ['poe2', 'Antler Focus', '鹿角法器', '靈鹿法器', '法器'],
    ['poe2', 'Edged Buckler', '锋缘轻盾', '刃緣輕盾', '輕盾'],
    ['poe2', 'Graceful Quarterstaff', '风雅节杖', '優雅細杖', '細杖'],
    ['poe2', 'Sturdy Crossbow', '坚固战弩', '堅固十字弓', '十字弓'],
    ['poe2', 'Oracular Focus', '神谕法器', '瑪格思法器', '法器'],
  ] as const)('resolves the CN and TW labels for %s %s', (game, canonical, cn, tw, itemClass) => {
    for (const [label, locale] of [[cn, 'zh-CN'], [tw, 'zh-TW'], [toSimplifiedZh(tw), 'zh-TW']] as const) {
      expect(resolveBaseItemName(label, game, itemClass, undefined, locale)).toBe(canonical);
      expect(resolveBaseItemName(`堅固的${label}之烈焰`, game, itemClass, undefined, locale)).toBe(canonical);
    }
    expect(getBaseItemStats(canonical, 0, game)).toBeDefined();
  });

  it('prefers pasted Taiwan spelling when a Magic affix surrounds a cross-locale homonym', () => {
    expect(resolveBaseItemName('堅固的優雅細杖之烈焰', 'poe2', '細杖')).toBe('Graceful Quarterstaff');
    expect(resolveBaseItemName('坚固的优雅节杖之烈焰', 'poe2', '节杖')).toBe('Smooth Quarterstaff');
  });

  it('reads the Hunting Spear weapon type from the PoE 2 base class', () => {
    expect(getBaseItemStats('Hunting Spear', 0, 'poe2')?.weapon?.weaponType).toBe('Spear');
  });

  it.each(['Expert Hunter Spear', 'Advanced Hunter Spear', '专家猎手长矛', '專家獵手長矛', '进阶猎手长矛', '進階狩獵長矛', '高级狩猎长矛', '高階狩獵長矛'])
    ('resolves the retired PoE 2 clipboard label %s to Hunting Spear', (label) => {
      expect(resolveBaseItemName(label, 'poe2', '長矛')).toBe('Hunting Spear');
      expect(resolveBaseItemName(label, 'poe1')).toBeUndefined();
    });

  it('resolves direct compact Traditional names alongside overlay names', () => {
    registerBaseItems({ game: 'poe1', count: 1, bases: {
      'Test Locale Base': { t: 'Amulet', zh: '测试项链', zhTw: '測試護身符' },
    } });
    expect(resolveBaseItemName('测试项链', 'poe1')).toBe('Test Locale Base');
    expect(resolveBaseItemName('測試護身符', 'poe1')).toBe('Test Locale Base');
    expect(resolveBaseItemName('测试护身符', 'poe1')).toBe('Test Locale Base');
    expect(resolveBaseItemName('琥珀護身符', 'poe1')).toBe('Amber Amulet');
  });

  it('uses the localized class hint to distinguish bucklers from other shields', () => {
    registerBaseItems({ game: 'poe2', count: 2, bases: {
      'Test Buckler': { t: 'Shield', zh: '测试盾牌', g: ['shield', 'buckler'] },
      'Test Tower Shield': { t: 'Shield', zh: '测试盾牌', g: ['shield', 'tower_shield'] },
    } });
    for (const itemClass of ['Bucklers', '輕盾', '扣盾']) {
      expect(resolveBaseItemName('测试盾牌', 'poe2', itemClass)).toBe('Test Buckler');
    }
    expect(resolveBaseItemName('测试盾牌', 'poe2', 'Shield')).toBeUndefined();
  });
});

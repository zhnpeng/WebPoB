import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Item } from '@webpob/core';
import {
  registerBaseItems,
  registerLocaleOverlay,
  registerUniques,
  type CompactBaseItemsPayload,
  type CompactUniquesPayload,
  type LocaleOverlayPack,
} from '@webpob/data';
import {
  buildItemTradeSearchUrl,
  buildTradeSearchUrlWithPayload,
  getOfficialTradeBaseUrl,
  resolveLocalizedBaseName,
  resolveLocalizedItemDisplay,
} from './itemDisplayName';

const dataDir = path.resolve(__dirname, '../../public/data');
const readJson = <T,>(file: string): T =>
  JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8')) as T;

const makeItem = (overrides: Partial<Item> & Pick<Item, 'name' | 'baseName' | 'rarity'>): Item => ({
  id: 'test-item',
  slotType: 'Any',
  quality: 0,
  implicits: [],
  explicits: [],
  ...overrides,
});

function parseTradeQuery(url: string) {
  const parsed = new URL(url);
  const raw = parsed.searchParams.get('q');
  if (!raw) throw new Error(`Missing ?q= param in ${url}`);
  return {
    originAndPath: `${parsed.origin}${parsed.pathname}`,
    payload: JSON.parse(raw) as {
      query: { status: { option: string }; name?: string; type?: string };
      sort: { price: string };
    },
  };
}

describe('Unified trilingual item & base localization and official Trade URL builder', () => {
  beforeAll(() => {
    for (const game of ['poe1', 'poe2'] as const) {
      registerBaseItems(readJson<CompactBaseItemsPayload>(`${game}-bases.json`));
      registerUniques(readJson<CompactUniquesPayload>(`${game}-uniques.json`));
      registerLocaleOverlay(game, 'zh-TW', readJson<LocaleOverlayPack>(`${game}-i18n-zh-TW.json`));
    }
  });

  describe('resolveLocalizedItemDisplay — EN-imported Uniques & Rares across PoE 1 & PoE 2', () => {
    it('resolves EN-imported PoE 1 Unique items (no nameZh/baseNameZh) to Chinese in zh-CN and zh-TW', () => {
      const poe1Uniques = [
        { name: 'Mageblood', baseName: 'Heavy Belt', cnName: '法师之血', cnBase: '重革腰带' },
        { name: 'Headhunter', baseName: 'Leather Belt', cnName: '猎首', cnBase: '皮革腰带' },
        { name: 'Lethal Pride', baseName: 'Timeless Jewel', cnName: '致命的骄傲', cnBase: '永恒珠宝' },
        { name: "Watcher's Eye", baseName: 'Prismatic Jewel', cnName: '守望之眼', cnBase: '三相珠宝' },
        { name: 'Voices', baseName: 'Large Cluster Jewel', cnName: '天神之音', cnBase: '大型星团珠宝' },
      ];

      for (const sample of poe1Uniques) {
        const item = makeItem({ name: sample.name, baseName: sample.baseName, rarity: 'UNIQUE' });

        const en = resolveLocalizedItemDisplay(item, 'en', 'poe1');
        expect(en.displayName).toBe(sample.name);
        expect(en.displayBase).toBe(sample.baseName);
        expect(en.subtitle).toBe(sample.baseName);

        const cn = resolveLocalizedItemDisplay(item, 'zh-CN', 'poe1');
        expect(cn.displayName).toBe(sample.cnName);
        expect(cn.displayBase).toBe(sample.cnBase);
        expect(cn.subtitle).toBe(`${sample.cnBase} (${sample.name})`);

        const tw = resolveLocalizedItemDisplay(item, 'zh-TW', 'poe1');
        expect(tw.displayName).toMatch(/[\u3400-\u9fff]/);
        expect(tw.displayName).not.toBe(sample.name);
        expect(tw.displayBase).toMatch(/[\u3400-\u9fff]/);
        expect(tw.displayBase).not.toBe(sample.baseName);
        expect(tw.subtitle).toContain(sample.name);
      }
    });

    it('resolves EN-imported PoE 2 Unique items (no nameZh/baseNameZh) to Chinese in zh-CN and zh-TW', () => {
      const poe2Uniques = [
        { name: 'Ingenuity', baseName: 'Utility Belt', cnName: '奇思妙想', cnBase: '万用腰带' },
        { name: 'Astramentis', baseName: 'Stellar Amulet', cnName: '均衡之符', cnBase: '星辉项链' },
        { name: 'Hand of Wisdom and Action', baseName: 'Spiral Wraps', cnName: '智行之手', cnBase: '螺旋裹手' },
        { name: 'Against the Darkness', baseName: 'Diamond', cnName: '抗击黑暗', cnBase: '宝钻' },
      ];

      for (const sample of poe2Uniques) {
        const item = makeItem({ name: sample.name, baseName: sample.baseName, rarity: 'UNIQUE' });

        const cn = resolveLocalizedItemDisplay(item, 'zh-CN', 'poe2');
        expect(cn.displayName).toBe(sample.cnName);
        expect(cn.displayBase).toBe(sample.cnBase);
        expect(cn.subtitle).toBe(`${sample.cnBase} (${sample.name})`);

        const tw = resolveLocalizedItemDisplay(item, 'zh-TW', 'poe2');
        expect(tw.displayName).toMatch(/[\u3400-\u9fff]/);
        expect(tw.displayName).not.toBe(sample.name);
        expect(tw.displayBase).toMatch(/[\u3400-\u9fff]/);
        expect(tw.displayBase).not.toBe(sample.baseName);
      }
    });

    it('preserves random English Rare names cleanly while localizing Rare base types in zh-CN and zh-TW for PoE 1 & PoE 2', () => {
      const poe1Rare = makeItem({ name: 'Storm Shroud', baseName: 'Vaal Regalia', rarity: 'RARE' });
      const cn1 = resolveLocalizedItemDisplay(poe1Rare, 'zh-CN', 'poe1');
      expect(cn1.displayName).toBe('Storm Shroud');
      expect(cn1.displayBase).toBe('瓦尔法衣');
      expect(cn1.subtitle).toBe('瓦尔法衣');

      const tw1 = resolveLocalizedItemDisplay(poe1Rare, 'zh-TW', 'poe1');
      expect(tw1.displayName).toBe('Storm Shroud');
      expect(tw1.displayBase).toBe('瓦爾法衣');

      const poe1Cluster = makeItem({ name: 'Bramble Shine', baseName: 'Medium Cluster Jewel', rarity: 'RARE' });
      expect(resolveLocalizedItemDisplay(poe1Cluster, 'zh-CN', 'poe1').displayBase).toBe('中型星团珠宝');
      expect(resolveLocalizedItemDisplay(poe1Cluster, 'zh-TW', 'poe1').displayBase).toBe('中型星團珠寶');

      const poe2Rare = makeItem({ name: 'Aether Vessel', baseName: 'Sacramental Robe', rarity: 'RARE' });
      const cn2 = resolveLocalizedItemDisplay(poe2Rare, 'zh-CN', 'poe2');
      expect(cn2.displayName).toBe('Aether Vessel');
      expect(cn2.displayBase).toBe('圣礼束衣');

      const tw2 = resolveLocalizedItemDisplay(poe2Rare, 'zh-TW', 'poe2');
      expect(tw2.displayName).toBe('Aether Vessel');
      expect(tw2.displayBase).toBe('聖禮長袍');

      const poe2Ring = makeItem({ name: 'Doom Spiral', baseName: 'Breach Ring', rarity: 'RARE' });
      expect(resolveLocalizedItemDisplay(poe2Ring, 'zh-CN', 'poe2').displayBase).toBe('裂隙戒指');
      expect(resolveLocalizedItemDisplay(poe2Ring, 'zh-TW', 'poe2').displayBase).toBe('裂痕戒指');
    });

    it('honors explicit item.nameZh / item.baseNameZh and item.nameZhTw / item.baseNameZhTw when already present', () => {
      const item = makeItem({
        name: 'Custom Rare',
        nameZh: '自定义稀有胸甲',
        nameZhTw: '自訂稀有胸甲',
        baseName: 'Vaal Regalia',
        baseNameZh: '自定义瓦尔法衣',
        baseNameZhTw: '自訂瓦爾法衣',
        rarity: 'RARE',
      });
      expect(resolveLocalizedItemDisplay(item, 'zh-CN', 'poe1')).toEqual({
        displayName: '自定义稀有胸甲',
        displayBase: '自定义瓦尔法衣',
        subtitle: '自定义瓦尔法衣',
      });
      expect(resolveLocalizedItemDisplay(item, 'zh-TW', 'poe1')).toEqual({
        displayName: '自訂稀有胸甲',
        displayBase: '自訂瓦爾法衣',
        subtitle: '自訂瓦爾法衣',
      });
      expect(resolveLocalizedBaseName('Hubris Circlet', 'zh-CN', 'poe1')).toBe('灵主之环');
      expect(resolveLocalizedBaseName('Hubris Circlet', 'zh-TW', 'poe1')).toBe('靈主之環');
    });
  });

  describe('Official Trade URL generation (PoE 1 Global, PoE 1 Tencent CN, PoE 2 Trade2)', () => {
    it('omits hardcoded /Standard by default and uses Permanent paths only when explicitly selected', () => {
      expect(getOfficialTradeBaseUrl('poe1', 'intl')).toBe('https://www.pathofexile.com/trade/search');
      expect(getOfficialTradeBaseUrl('poe1', 'tencent')).toBe('https://poe.game.qq.com/trade/search');
      expect(getOfficialTradeBaseUrl('poe2', 'intl')).toBe('https://www.pathofexile.com/trade2/search/poe2');

      expect(getOfficialTradeBaseUrl('poe1', 'intl', 'standard')).toBe('https://www.pathofexile.com/trade/search/Standard');
      expect(getOfficialTradeBaseUrl('poe1', 'tencent', 'standard')).toBe('https://poe.game.qq.com/trade/search/%E6%B0%B8%E4%B9%85');
      expect(getOfficialTradeBaseUrl('poe1', 'tencent', 'standard')).not.toContain('/Standard');
      expect(getOfficialTradeBaseUrl('poe2', 'intl', 'standard')).toBe('https://www.pathofexile.com/trade2/search/poe2/Standard');
    });

    it('builds PoE 1 Global Trade URL without /Standard and with English name/type', () => {
      const mageblood = makeItem({ name: 'Mageblood', baseName: 'Heavy Belt', rarity: 'UNIQUE' });
      const url = buildItemTradeSearchUrl(mageblood, 'poe1', { realm: 'intl' });
      const { originAndPath, payload } = parseTradeQuery(url);
      expect(originAndPath).toBe('https://www.pathofexile.com/trade/search');
      expect(url).not.toContain('/Standard');
      expect(payload.query.status.option).toBe('any');
      expect(payload.query.name).toBe('Mageblood');
      expect(payload.query.type).toBe('Heavy Belt');
    });

    it('builds PoE 1 Tencent CN Trade URL with NO /Standard and ALWAYS Chinese name/type even for EN-imported items', () => {
      const lethalPride = makeItem({ name: 'Lethal Pride', baseName: 'Timeless Jewel', rarity: 'UNIQUE' });
      const cnUniqueUrl = buildItemTradeSearchUrl(lethalPride, 'poe1', { realm: 'tencent' });
      const uniqueParsed = parseTradeQuery(cnUniqueUrl);
      expect(uniqueParsed.originAndPath).toBe('https://poe.game.qq.com/trade/search');
      expect(cnUniqueUrl).not.toContain('/Standard');
      expect(uniqueParsed.payload.query.status.option).toBe('any');
      expect(uniqueParsed.payload.query.name).toBe('致命的骄傲');
      expect(uniqueParsed.payload.query.type).toBe('永恒珠宝');
      expect(uniqueParsed.payload.query.name).not.toMatch(/[A-Za-z]/);
      expect(uniqueParsed.payload.query.type).not.toMatch(/[A-Za-z]/);

      const rareChest = makeItem({ name: 'Storm Shroud', baseName: 'Vaal Regalia', rarity: 'RARE' });
      const cnRareUrl = buildItemTradeSearchUrl(rareChest, 'poe1', { realm: 'tencent' });
      const rareParsed = parseTradeQuery(cnRareUrl);
      expect(rareParsed.originAndPath).toBe('https://poe.game.qq.com/trade/search');
      expect(rareParsed.payload.query.name).toBeUndefined();
      expect(rareParsed.payload.query.type).toBe('瓦尔法衣');

      // Unknown English base must NEVER leak raw English to poe.game.qq.com/trade
      const unknownItem = makeItem({ name: 'Custom Enigma', baseName: 'Unknown Synthetic Base', rarity: 'RARE' });
      const cnUnknownUrl = buildItemTradeSearchUrl(unknownItem, 'poe1', { realm: 'tencent' });
      const unknownParsed = parseTradeQuery(cnUnknownUrl);
      expect(unknownParsed.payload.query.name).toBeUndefined();
      expect(unknownParsed.payload.query.type).toBeUndefined();
    });

    it('builds PoE 2 Trade2 URL without /Standard and resolves slot payload URLs cleanly', () => {
      const ingenuity = makeItem({ name: 'Ingenuity', baseName: 'Utility Belt', rarity: 'UNIQUE' });
      const url = buildItemTradeSearchUrl(ingenuity, 'poe2', { realm: 'intl' });
      const { originAndPath, payload } = parseTradeQuery(url);
      expect(originAndPath).toBe('https://www.pathofexile.com/trade2/search/poe2');
      expect(url).not.toContain('/Standard');
      expect(payload.query.status.option).toBe('any');
      expect(payload.query.name).toBe('Ingenuity');
      expect(payload.query.type).toBe('Utility Belt');

      const slotUrl = buildTradeSearchUrlWithPayload('poe1', 'tencent', {
        query: { status: { option: 'any' }, stats: [], filters: {} },
        sort: { price: 'asc' },
      });
      expect(slotUrl.startsWith('https://poe.game.qq.com/trade/search?q=')).toBe(true);
      expect(slotUrl).not.toContain('/Standard');
    });
  });
});

import { describe, expect, it } from 'vitest';
import { POE2_TIMELESS_TRADE_STAT_IDS } from '@webpob/calc';
import {
  buildPoe2TimelessTradeBatches,
  estimatePoe2TradeQueryComplexity,
  MAX_POE2_TRADE_QUERY_COMPLEXITY,
} from './poe2TimelessJewelFinder';

describe('Trade2 query complexity', () => {
  it('matches the Trade2 cost for groups, sections, properties, and special filters', () => {
    expect(estimatePoe2TradeQueryComplexity({})).toBe(20);
    expect(estimatePoe2TradeQueryComplexity({
      name: 'Undying Hate',
      type: 'Timeless Jewel',
      stats: [
        { type: 'weight', filters: [1, 2] },
        { type: 'count', filters: [1] },
        { type: 'not', filters: [] },
      ],
      filters: {
        trade_filters: { filters: { account: {}, price: {}, indexed: {} } },
        type_filters: { filters: { category: {}, rarity: {} } },
        empty_section: {},
        ignored_null: null,
        ignored_string: 'ignored',
      },
    })).toBe(275);
    expect(estimatePoe2TradeQueryComplexity({ name: '', type: false })).toBe(20);
  });
});

describe('Timeless Jewel Trade2 batches', () => {
  it.each(['intl', 'tencent'] as const)('keeps all 400 exact seed filters in order on %s', realm => {
    const seeds = Array.from({ length: 80 }, (_, i) => 12345 + i);
    const { batches, totalSeeds } = buildPoe2TimelessTradeBatches({
      jewelKey: 'undyingHate', conqueror: 'any', seeds, realm, league: 'standard',
    });
    expect(totalSeeds).toBe(80);
    expect(batches).toHaveLength(realm === 'intl' ? 10 : 16);
    expect(batches.flatMap(batch => batch.seeds)).toEqual(seeds);
    const ids = ['Amanamu', 'Kulemak', 'Kurgal', 'Tecrod', 'Ulaman'].map(name => POE2_TIMELESS_TRADE_STAT_IDS[name]);
    const filters = batches.flatMap((batch, index) => {
      expect(batch.index).toBe(index);
      expect(batch.total).toBe(batches.length);
      const url = new URL(batch.tradeUrl);
      if (realm === 'tencent') {
        expect(url.href.length).toBeLessThanOrEqual(4600);
      }
      expect(url.searchParams.get('q')).toBe(batch.queryJson);
      const { query } = JSON.parse(batch.queryJson);
      const complexity = estimatePoe2TradeQueryComplexity(query);
      expect(complexity).toBeLessThanOrEqual(MAX_POE2_TRADE_QUERY_COMPLEXITY);
      if (realm === 'intl') {
        expect(batch.seeds).toHaveLength(8);
        expect(query.stats[0].filters).toHaveLength(40);
        expect(complexity).toBe(235);
      }
      expect(query.stats[0]).toMatchObject({ type: 'count', value: { min: 1 } });
      return query.stats[0].filters;
    });
    expect(filters).toEqual(seeds.flatMap(seed => ids.map(id => ({
      id, value: { min: seed, max: seed }, disabled: false,
    }))));
  });
});

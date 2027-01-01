import { expect, it } from 'vitest';
import { buildPoe2TimelessTradeBatches } from '@webpob/calc';

const jewels = [
  { jewelKey: 'heroicTragedy', conqueror: 'Vorana', suffix: 21, cn: '英雄的悲歌', en: 'Heroic Tragedy' },
  { jewelKey: 'undyingHate', conqueror: 'Tecrod', suffix: 27, cn: '不朽之恨', en: 'Undying Hate' },
] as const;

it.each(jewels)('$conqueror keeps the same Trade2 filters through CN pagination', jewel => {
  for (const seeds of [[712], Array.from({ length: 180 }, (_, i) => 712 + i)]) {
    const realms = (['tencent', 'intl'] as const).map(realm => {
      const cn = realm === 'tencent';
      const { batches, totalSeeds } = buildPoe2TimelessTradeBatches({
        ...jewel, realm, league: 'standard', seeds: [712, ...seeds, 712],
      });
      expect(totalSeeds).toBe(seeds.length);
      if (cn && seeds.length > 1) expect(batches.length).toBeGreaterThan(1);
      else expect(batches).toHaveLength(1);
      const filters = batches.flatMap(batch => {
        const url = new URL(batch.tradeUrl);
        if (cn) expect(batch.tradeUrl.length).toBeLessThanOrEqual(4600);
        expect(url.origin).toBe(cn ? 'https://poe.game.qq.com' : 'https://www.pathofexile.com');
        expect(decodeURIComponent(url.pathname)).toBe('/trade2/search/poe2/' + (cn ? '永久' : 'Standard'));
        expect(url.searchParams.get('q')).toBe(batch.queryJson);
        const { query } = JSON.parse(batch.queryJson);
        expect(query).toEqual({
          name: cn ? jewel.cn : jewel.en, type: cn ? '永恒珠宝' : 'Timeless Jewel',
          status: { option: cn ? 'securable' : 'any' },
          stats: [{ type: 'count', value: { min: 1 }, filters: batch.seeds.map(seed => ({
            id: 'explicit.stat_3418580811|' + jewel.suffix, disabled: false, value: { min: seed, max: seed },
          })) }],
        });
        return query.stats[0].filters as { value: { min: number } }[];
      });
      expect(filters.map(f => f.value.min)).toEqual(seeds);
      return filters;
    });
    expect(realms[0]).toEqual(realms[1]);
  }
});

import { beforeAll, describe, expect, it } from 'vitest';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import {
  localizedCase, locales, pasteBuild, registerLocalizedItems,
} from '../../../../packages/calc/src/localizedOracleFixtures';
import { registerOracleData } from '../../../../packages/calc/src/oracleTestFixtures';
import { buildItemTradeSearchUrl } from './itemDisplayName';

beforeAll(registerOracleData);
beforeAll(registerLocalizedItems);

describe.each(locales)('Timeless clipboard trade projection / %s', lang => {
  it.each([
    ['poe1_loc_militant_faith_dominus', 26196, 4096, 'explicit.pseudo_timeless_jewel_dominus'],
    ['poe2_loc_undying_hate_kulemak', 36130, 100, 'explicit.stat_3418580811|25'],
    ['poe2_loc_undying_hate_tecrod', 36130, 100, 'explicit.stat_3418580811|27'],
  ] as const)('%s keeps the exact seed and conqueror in both realms', (id, socket, seed, stat) => {
    const entry = localizedCase(id);
    const original = pasteBuild(entry, lang);
    const poe1 = entry.game === 'poe1';
    const stats: unknown[] = [{
      type: 'count', value: { min: 1 },
      filters: [{ id: stat, value: { min: seed, max: seed }, disabled: false }],
    }];
    if (poe1) stats.push({ type: 'and', filters: [
      { id: 'explicit.stat_1910205563', disabled: false },
      { id: 'explicit.stat_3103189267', disabled: false },
    ] });
    for (const build of [original, xmlToBuild(buildToPobXml(original))]) {
      const jewel = build.items[build.tree.socketedJewels![socket]!]!;
      for (const realm of ['intl', 'tencent'] as const) {
        const url = new URL(buildItemTradeSearchUrl(jewel, entry.game, { realm, status: 'any', league: 'current' }));
        const cn = realm === 'tencent';
        expect(url.hostname).toBe(cn ? 'poe.game.qq.com' : 'www.pathofexile.com');
        expect(url.pathname).toBe(poe1 ? '/trade/search' : '/trade2/search/poe2');
        expect(JSON.parse(url.searchParams.get('q')!)).toEqual({
          query: {
            status: { option: cn ? 'securable' : 'any' },
            name: poe1 ? (cn ? '好战的信仰' : 'Militant Faith') : (cn ? '不朽之恨' : 'Undying Hate'),
            type: cn ? '永恒珠宝' : 'Timeless Jewel',
            stats,
          },
          sort: { price: 'asc' },
        });
      }
    }
  });
});

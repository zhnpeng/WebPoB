import { beforeAll, describe, expect, it } from 'vitest';
import { buildToPobXml, parseItemText, xmlToBuild } from '@webpob/codec';
import {
  localizedCase, locales, pasteBuild, registerLocalizedItems,
} from '../../../../packages/calc/src/localizedOracleFixtures';
import { registerOracleData } from '../../../../packages/calc/src/oracleTestFixtures';
import { buildItemTradeSearchUrl } from './itemDisplayName';

beforeAll(registerOracleData);
beforeAll(registerLocalizedItems);

describe.each(locales)('Timeless clipboard trade projection / %s', lang => {
  it.each([
    ['poe1_loc_dominus_cluster_vivinsect', 26196, 4096, 'explicit.pseudo_timeless_jewel_dominus'],
    ['poe2_loc_tecrod_tribute_augments', 47055, 712, 'explicit.stat_3418580811|27'],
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

describe.each(locales)('unique equipment in both Standard markets / %s', lang => {
  it.each([
    ['poe1_loc_dominus_cluster_vivinsect', 2, 'Vivinsect', 'Unset Ring', '活解', '潜能之戒'],
    ['poe1_loc_dominus_cluster_vivinsect', 3, 'Glimpse of Chaos', 'Vaal Mask', '混沌一瞥', '瓦尔之面'],
    ['poe1_loc_spider_squire_set', 1, "Arakaali's Fang", 'Fiend Dagger', '阿拉卡力之牙', '兽血短匕'],
    ['poe1_loc_spider_squire_set', 2, 'The Squire', 'Elegant Round Shield', '侍从', '权贵圆盾'],
    ['poe1_loc_aul_reservation_curse', 1, "Aul's Uprising", 'Onyx Amulet', '奥尔之兴', '黑曜护身符'],
    ['poe2_loc_ritualist_reflected_rings', 2, "Kalandra's Touch", 'Ring', '卡兰德之触', '戒指'],
    ['poe2_loc_ritualist_reflected_rings', 4, 'Ingenuity', 'Utility Belt', '奇思妙想', '万用腰带'],
  ] as const)('%s item %i never adds a variant or affix filter', (id, n, name, base, zh, baseZh) => {
    const entry = localizedCase(id);
    const original = pasteBuild(entry, lang);
    const key = 'imp_item_' + n;
    const raw = parseItemText(entry.sample.locales[lang].clipboard[n - 1]!, key, entry.game)!;
    for (const item of [raw, original.items[key]!, xmlToBuild(buildToPobXml(original)).items[key]!]) {
      for (const realm of ['intl', 'tencent'] as const) {
        const cn = realm === 'tencent';
        const url = new URL(buildItemTradeSearchUrl(item, entry.game, { realm, league: 'standard' }));
        expect(url.origin).toBe(cn ? 'https://poe.game.qq.com' : 'https://www.pathofexile.com');
        expect(decodeURIComponent(url.pathname)).toBe((entry.game === 'poe1' ? '/trade/search/' : '/trade2/search/poe2/')
          + (cn ? '永久' : 'Standard'));
        expect(JSON.parse(url.searchParams.get('q')!)).toEqual({
          query: { status: { option: cn ? 'securable' : 'any' }, name: cn ? zh : name, type: cn ? baseZh : base },
          sort: { price: 'asc' },
        });
      }
    }
  });
});

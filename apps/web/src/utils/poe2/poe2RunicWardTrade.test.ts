import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Item, Locale } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { RareItemTradeModal } from '../../components/RareItemTradeModal';
import { useWebPobStore } from '../../store/useWebPobStore';
import { buildRareItemTradeQuery, extractItemTradeAffixes } from '../itemTradeAffixQuery';

vi.mock('../../store/useWebPobStore', () => ({ useWebPobStore: vi.fn() }));

const rare = (slotType: Item['slotType'], baseName: string): Item => ({
  id: 'rare', name: 'Storm Guard', rarity: 'RARE', slotType, baseName,
  quality: 0, implicits: [], explicits: ['+80 to maximum Life'],
});
const allowed = [
  rare('Helmet', 'Iron Hat'), rare('Body Armour', 'Plate Vest'), rare('Gloves', 'Iron Gauntlets'),
  rare('Boots', 'Iron Greaves'), rare('Weapon 2', 'Tower Shield'), rare('Weapon 2 Swap', 'Crystal Focus'),
];
const other = [
  rare('Weapon 1', 'Fortified Hammer'), rare('Weapon 2', 'Glass Shank'), rare('Ring 1', 'Iron Ring'),
  rare('Amulet', 'Gold Amulet'), rare('Belt', 'Plate Belt'), rare('Weapon 2', 'Quiver'), rare('Weapon 2', 'Leather Buckler'),
];
const options = (item: Item) => ({
  item, game: 'poe2' as const, realm: 'intl' as const, affixes: extractItemTradeAffixes(item, 'poe2'),
  restrictBaseType: false, minWard: 120,
});
const render = (item: Item, locale: Locale, game: 'poe1' | 'poe2' = 'poe2') => {
  vi.mocked(useWebPobStore).mockReturnValue({ build: createEmptyBuild(game), locale });
  return renderToStaticMarkup(createElement(RareItemTradeModal, { item, initialRealm: 'intl', onClose: vi.fn() }));
};

describe('Runic Ward minimum (#2978)', () => {
  it.each(allowed)('combines ward with local defences and affixes for $baseName', item => {
    const opts = options(item);
    for (const restrictBaseType of [true, false]) {
      const result = buildRareItemTradeQuery({ ...opts, restrictBaseType, minArmour: 200, minEvasion: 80, minEnergyShield: 60 });
      const { query } = result.payload;
      expect(query.filters?.equipment_filters?.filters).toEqual({
        ar: { min: 200 }, ev: { min: 80 }, es: { min: 60 }, ward: { min: 120 },
      });
      expect(Boolean(query.type)).toBe(restrictBaseType);
      expect(Boolean(query.filters?.type_filters)).toBe(!restrictBaseType);
      expect(query.stats?.[0]?.filters).toHaveLength(1);
      expect(JSON.parse(new URL(result.tradeUrl).searchParams.get('q')!)).toEqual(result.payload);
    }
    expect(buildRareItemTradeQuery({ ...opts, realm: 'tencent', affixes: [] }).payload.query.filters?.equipment_filters)
      .toEqual({ filters: { ward: { min: 120 } } });
  });

  it.each([undefined, 0, -1, NaN, Infinity])('omits empty or invalid ward (%s) without affecting other filters', minWard => {
    const opts = { ...options(allowed[0]!), minWard, restrictBaseType: true };
    expect(buildRareItemTradeQuery(opts).payload.query.filters).toBeUndefined();
    expect(buildRareItemTradeQuery({ ...opts, minArmour: 100 }).payload.query.filters)
      .toEqual({ equipment_filters: { filters: { ar: { min: 100 } } } });
  });

  it('excludes PoE 1 and unrelated slots from both the form and the payload', () => {
    for (const game of ['poe1', 'poe2'] as const) {
      for (const item of game === 'poe1' ? [...allowed, ...other] : other) {
        expect(render(item, 'en', game)).not.toContain('rare-trade-min-ward');
        expect(buildRareItemTradeQuery({ ...options(item), game }).payload.query.filters?.equipment_filters).toBeUndefined();
      }
    }
    expect(buildRareItemTradeQuery({ ...options(allowed[0]!), slotOverride: 'Jewel' }).queryJson).not.toContain('"ward"');
    expect(buildRareItemTradeQuery({ ...options(allowed[0]!), categoryOverride: 'weapon' }).queryJson).not.toContain('"ward"');
  });

  it.each([
    ['en', 'Min Runic Ward'], ['zh-CN', '最低符文结界'], ['zh-TW', '最低符文結界'],
  ] as const)('renders a blank localized numeric input in %s', (locale, label) => {
    for (const item of allowed) {
      const html = render(item, locale);
      expect(html).toContain(label);
      expect(html).toMatch(/data-testid="rare-trade-min-ward"[^>]*type="number"[^>]*value=""/);
      if (locale !== 'en') expect(html).not.toContain('Runic Ward');
    }
  });
});

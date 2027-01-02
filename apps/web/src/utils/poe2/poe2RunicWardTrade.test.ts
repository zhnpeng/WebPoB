import fs from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Item, Locale } from '@webpob/core';
import { createEmptyBuild, registerBaseItems } from '@webpob/data';
import { RareItemTradeModal } from '../../components/RareItemTradeModal';
import { useWebPobStore } from '../../store/useWebPobStore';
import { buildRareItemTradeQuery, extractItemTradeAffixes } from '../itemTradeAffixQuery';

vi.mock('../../store/useWebPobStore', () => ({ useWebPobStore: vi.fn() }));

beforeAll(() => {
  registerBaseItems(JSON.parse(fs.readFileSync(new URL('../../../public/data/poe2-bases.json', import.meta.url), 'utf8')));
});

const rare = (slotType: Item['slotType'], baseName: string): Item => ({
  id: 'rare', name: 'Storm Guard', rarity: 'RARE', slotType, baseName,
  quality: 0, implicits: [], explicits: ['+80 to maximum Life'],
});
const wardCases = [
  [rare('Helmet', 'Ancestral Tiara'), 'armour.helmet'],
  [rare('Body Armour', 'Abyssal Cuirass'), 'armour.chest'],
  [rare('Gloves', 'Adorned Gloves'), 'armour.gloves'],
  [rare('Boots', 'Iron Greaves'), 'armour.boots'],
  [rare('Weapon 2', 'Glacial Fortress'), 'armour.towershield'],
  [rare('Weapon 2', 'Leather Buckler'), 'armour.buckler'],
  [rare('Weapon 2', 'Chiseled Targe'), 'armour.targe'],
  [rare('Weapon 2', 'Blacksteel Crest Shield'), 'armour.crestshield'],
  [rare('Weapon 2', 'Golden Flame'), 'armour.shield'],
  [rare('Weapon 2 Swap', 'Crystal Focus'), 'armour.focus'],
] as const;
const allowed = wardCases.map(([item]) => item);
const other = [
  rare('Weapon 1', 'Fortified Hammer'), rare('Weapon 2', 'Glass Shank'), rare('Ring 1', 'Iron Ring'),
  rare('Amulet', 'Gold Amulet'), rare('Belt', 'Plate Belt'), rare('Weapon 2', 'Quiver'),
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
  it.each(wardCases)('combines ward with local defences and affixes for $baseName', (item, category) => {
    const opts = options(item);
    for (const realm of ['intl', 'tencent'] as const) {
      for (const restrictBaseType of [true, false]) {
        const result = buildRareItemTradeQuery({ ...opts, realm, restrictBaseType, minArmour: 200, minEvasion: 80, minEnergyShield: 60 });
        const { query } = result.payload;
        expect(query.filters?.equipment_filters?.filters).toEqual({
          ar: { min: 200 }, ev: { min: 80 }, es: { min: 60 }, ward: { min: 120 },
        });
        expect(Boolean(query.type)).toBe(restrictBaseType);
        expect(query.filters?.type_filters?.filters.category.option).toBe(restrictBaseType ? undefined : category);
        expect(query.stats?.[0]?.filters).toHaveLength(1);
        expect(JSON.parse(new URL(result.tradeUrl).searchParams.get('q')!)).toEqual(result.payload);
      }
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
      for (const item of game === 'poe1' ? [...allowed, ...other, rare('Weapon 2', 'Tower Shield')] : other) {
        expect(render(item, 'en', game)).not.toContain('rare-trade-min-ward');
        for (const realm of ['intl', 'tencent'] as const) {
          for (const restrictBaseType of [true, false]) {
            expect(buildRareItemTradeQuery({ ...options(item), game, realm, restrictBaseType }).queryJson).not.toContain('"ward"');
          }
        }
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

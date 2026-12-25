import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { Build, Item, Locale } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { getSlotLabel } from '@webpob/i18n';
import { ItemSubSocketInspector } from '../components/ItemSubSocketInspector';
import { TradeWeightedSumModal } from '../components/TradeWeightedSumModal';
import { detectParentItemSubSockets } from './itemSubSockets';

const store = vi.hoisted(() => ({ build: undefined as unknown as Build, locale: 'en' as Locale }));
vi.mock('../store/useWebPobStore', () => ({ useWebPobStore: () => store }));

it.each([
  ['Weapon 1', 'en'], ['Ring 1', 'zh-CN'], ['Amulet', 'zh-TW'],
] as const)('keeps the %s jewel socket selected in the %s trade modal (#2987)', (slot, locale) => {
  const build = createEmptyBuild('poe2');
  store.build = build;
  store.locale = locale;
  const parent: Item = {
    id: 'parent', baseName: 'Synthetic', name: '', rarity: 'RARE', slotType: slot, sockets: 'J',
    quality: 0, implicits: [], explicits: slot === 'Ring 1' ? ['You can only Socket Ruby Jewels in this item'] : [],
  };
  build.items = { parent };
  build.equipped = { [slot]: parent.id };
  for (const filled of [false, true]) {
    if (filled) {
      build.items.jewel = { ...parent, id: 'jewel', baseName: 'Ruby', slotType: 'Any', sockets: undefined, explicits: ['+10 to Strength'] };
      build.equipped = { ...build.equipped, [`${slot} Jewel Socket 1`]: 'jewel' };
    }
    const subSocket = detectParentItemSubSockets(slot, parent, build)[0]!;
    const inspector = renderToStaticMarkup(createElement(ItemSubSocketInspector, {
      subSocket, parentItem: parent, tradeRealm: 'intl', onClose: vi.fn(), onWeightedTrade: vi.fn(), onRareTrade: vi.fn(),
    }));
    expect(inspector).toContain('sub-socket-trade-weighted');
    expect(inspector.includes('sub-socket-trade-affixes')).toBe(filled);
    const modal = renderToStaticMarkup(createElement(TradeWeightedSumModal, { selectedSlot: subSocket.slotKey, onClose: vi.fn() }));
    expect(modal).toContain(`value="${subSocket.slotKey}" selected="">${getSlotLabel(locale, subSocket.slotKey)}`);
    expect(modal).not.toContain('trade-weighted-offhand-category');
  }
});

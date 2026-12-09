import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build, CalcOutput, GameId, Item, Locale } from '@webpob/core';
import { getRuleset, getSampleBuild } from '@webpob/data';
import { getSlotLabel, uiText } from '@webpob/i18n';
import { BuildOverview } from '../components/BuildOverview';
import { GearSummaryDrawer } from '../components/GearSummaryDrawer';
import { ItemCompareModal } from '../components/ItemCompareModal';
import { createEmptyCalcOutput } from './emptyCalcOutput';
import { resolveLocalizedItemDisplay } from './itemDisplayName';

const state = vi.hoisted(() => ({
  build: undefined as unknown as Build,
  calc: undefined as unknown as CalcOutput,
  locale: 'en' as Locale,
  calcReady: false,
  dataLoading: false,
  treeRevision: 1,
  setActiveTab: vi.fn(),
  addItem: vi.fn(),
  socketJewel: vi.fn(),
  ensureSecondaryDataLoaded: vi.fn(),
}));

vi.mock('../store/useWebPobStore', () => ({ useWebPobStore: () => state }));
vi.mock('@webpob/calc/diagnostics', () => ({ analyzeBuildDiagnostics: () => [] }));
vi.mock('@webpob/calc/localItem', () => import('../../../../packages/calc/src/localItem'));

function syntheticItem(overrides: Partial<Item>): Item {
  return {
    id: 'helmet',
    name: 'Synthetic Crown',
    nameZh: '测试王冠',
    nameZhTw: '測試王冠',
    baseName: 'Synthetic Helmet',
    baseNameZh: '测试头盔',
    baseNameZhTw: '測試頭盔',
    rarity: 'UNIQUE',
    slotType: 'Helmet',
    quality: 20,
    implicits: [],
    explicits: [],
    ...overrides,
  };
}

function prepareBuild(game: GameId, locale: Locale) {
  const build = structuredClone(getSampleBuild(game));
  build.items = {
    helmet: syntheticItem({}),
    boots: syntheticItem({
      id: 'boots', name: 'Synthetic Stride', nameZh: '测试步伐', nameZhTw: '測試步伐',
      baseName: 'Synthetic Boots', baseNameZh: '测试长靴', baseNameZhTw: '測試長靴',
      rarity: 'RARE', slotType: 'Boots',
    }),
    jewel: syntheticItem({
      id: 'jewel', name: 'Synthetic Jewel', nameZh: '测试珠宝', nameZhTw: '測試珠寶',
      baseName: game === 'poe1' ? 'Cobalt Jewel' : 'Sapphire',
      baseNameZh: '测试珠宝基底', baseNameZhTw: '測試珠寶基底',
      rarity: 'RARE', slotType: 'Any', quality: 0,
    }),
  };
  build.equipped = { Helmet: 'helmet', Boots: 'boots' };
  build.skills = [];
  build.tree.allocatedNodeIds = [];
  build.tree.weaponSet1NodeIds = [];
  build.tree.weaponSet2NodeIds = [];
  build.tree.clusterNodeIds = [];
  // Occupied IDs survive tree-version changes; an unresolved item is an empty socket.
  build.tree.socketedJewels = { 123: 'jewel', 124: 'missing-jewel' };
  state.build = build;
  state.locale = locale;
  state.calc = createEmptyCalcOutput(build);
}

function itemIcons(html: string): string[] {
  return html.match(/<span\b[^>]*data-testid="item-icon"[^>]*>/g) ?? [];
}

function expectIcon(icon: string | undefined, game: GameId, rarity: Item['rarity'] | 'EMPTY', width: number, height = width) {
  expect(icon).toBeDefined();
  expect(icon).toContain(`data-game="${game}"`);
  expect(icon).toContain(`data-rarity="${rarity}"`);
  expect(icon).toContain('aria-hidden="true"');
  expect(icon).toContain(`width:${width}px`);
  expect(icon).toContain(`height:${height}px`);
  if (rarity === 'EMPTY') expect(icon).toContain('data-icon-state="empty"');
}

describe.each(['poe1', 'poe2'] as const)('%s secondary equipment artwork', (game) => {
  beforeEach(() => vi.stubGlobal('__APP_VERSION__', 'test'));
  afterEach(() => vi.unstubAllGlobals());

  describe.each(['en', 'zh-CN', 'zh-TW'] as const)('%s', (locale) => {
    beforeEach(() => prepareBuild(game, locale));

    it('keeps localized equipment labels beside unique and rare overview thumbnails', () => {
      const html = renderToStaticMarkup(createElement(BuildOverview));
      const icons = itemIcons(html);
      expect(icons).toHaveLength(2);
      expectIcon(icons[0], game, 'UNIQUE', 32);
      expectIcon(icons[1], game, 'RARE', 32);
      expect(html).toContain(uiText(locale, '关键装备', 'Key equipment', '關鍵裝備'));
      for (const slot of ['Helmet', 'Boots'] as const) {
        const item = state.build.items[state.build.equipped[slot]!]!;
        expect(html).toContain(getSlotLabel(locale, slot));
        expect(html).toContain(resolveLocalizedItemDisplay(item, locale, game).listTitle);
      }
      expect(html).toContain('grid sm:grid-cols-2 gap-1.5');
      expect(html).toContain('block truncate text-orange-400');
      expect(html).toContain('block truncate text-yellow-200');
    });

    it('shows a thumbnail for every equipment and jewel row, including empty slots', () => {
      const html = renderToStaticMarkup(createElement(GearSummaryDrawer, {
        open: true, onClose: vi.fn(), selectedSlot: 'Helmet', onSelectSlot: vi.fn(),
      }));
      const icons = itemIcons(html);
      const slots = getRuleset(game).equipmentSlots;
      expect(icons).toHaveLength(slots.length + 2);
      slots.forEach((slot, index) => {
        const id = state.build.equipped[slot];
        expectIcon(icons[index], game, id ? state.build.items[id]!.rarity : 'EMPTY', 24);
      });
      expectIcon(icons[slots.length], game, 'RARE', 24);
      expectIcon(icons[slots.length + 1], game, 'EMPTY', 24);
      expect(html).toContain(resolveLocalizedItemDisplay(state.build.items.jewel!, locale, game).listTitle);
    });

    it.each(['Helmet', 'Boots', 'Gloves'] as const)('shows the equipped or empty %s card beside the candidate preview', (slot) => {
      const html = renderToStaticMarkup(createElement(ItemCompareModal, {
        open: true, slot, onClose: vi.fn(),
      }));
      const icons = itemIcons(html);
      expect(icons).toHaveLength(2);
      expectIcon(icons[0], game, slot === 'Helmet' ? 'UNIQUE' : slot === 'Boots' ? 'RARE' : 'EMPTY', 44, 56);
      expectIcon(icons[1], game, 'RARE', 40, 52);
      expect(html).toContain(uiText(locale, '候选装备预览', 'Candidate Preview', '候選裝備預覽'));
      if (slot !== 'Gloves') {
        const item = state.build.items[state.build.equipped[slot]!]!;
        expect(html).toContain(resolveLocalizedItemDisplay(item, locale, game).displayName);
      }
    });

    it.each([123, 124])('uses square artwork for equipped and empty jewel socket %s', (jewelSocketNodeId) => {
      const html = renderToStaticMarkup(createElement(ItemCompareModal, {
        open: true, jewelSocketNodeId, onClose: vi.fn(),
      }));
      const icons = itemIcons(html);
      expect(icons).toHaveLength(2);
      expectIcon(icons[0], game, jewelSocketNodeId === 123 ? 'RARE' : 'EMPTY', 44);
      expectIcon(icons[1], game, 'RARE', 40);
    });
  });
});

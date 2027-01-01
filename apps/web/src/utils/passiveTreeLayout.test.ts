import fs from 'node:fs';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build, GameId, Locale } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { t } from '@webpob/i18n';
import { createEmptyCalcOutput } from './emptyCalcOutput';
import {
  countActiveTreeToolsBadge,
  getDesktopTreeTopDrawerClass,
  getTreeCameraControlsRightClass,
  resolveActiveTreeRightDrawer,
  type ActiveTreeRightDrawer,
  type TreeRightDrawerState,
} from './passiveTreeLayout';

const closed: TreeRightDrawerState = {
  heatmapEnabled: false, powerDrawerOpen: false, jumpDrawerOpen: false,
  allocatedDrawerOpen: false, compareDrawerOpen: false, hasCompareSpec: false,
};

describe('passive tree drawer clearance', () => {
  it.each<[Partial<TreeRightDrawerState>, ActiveTreeRightDrawer]>([
    [{}, 'none'],
    [{ heatmapEnabled: true, powerDrawerOpen: true }, 'power'],
    [{ heatmapEnabled: true }, 'none'],
    [{ powerDrawerOpen: true }, 'none'],
    [{ jumpDrawerOpen: true }, 'jump'],
    [{ allocatedDrawerOpen: true }, 'allocated'],
    [{ compareDrawerOpen: true, hasCompareSpec: true }, 'compare'],
    [{ compareDrawerOpen: true }, 'none'],
    [{ hasCompareSpec: true }, 'none'],
    [{ heatmapEnabled: true, compareDrawerOpen: true, hasCompareSpec: true }, 'none'],
    [{ heatmapEnabled: true, powerDrawerOpen: true, jumpDrawerOpen: true }, 'jump'],
    [{ heatmapEnabled: true, powerDrawerOpen: true, allocatedDrawerOpen: true }, 'allocated'],
    [{ jumpDrawerOpen: true, compareDrawerOpen: true, hasCompareSpec: true }, 'jump'],
    [{ allocatedDrawerOpen: true, compareDrawerOpen: true, hasCompareSpec: true }, 'allocated'],
  ])('resolves visible drawer for %j to %s', (state, expected) => {
    expect(resolveActiveTreeRightDrawer({ ...closed, ...state })).toBe(expected);
  });

  it.each<[ActiveTreeRightDrawer, string, number]>([
    ['none', 'md:right-3', 0],
    ['power', 'md:right-[19.25rem]', 18],
    ['jump', 'md:right-[21.25rem]', 20],
    ['allocated', 'md:right-[21.25rem]', 20],
    ['compare', 'md:right-[21.25rem]', 20],
  ])('clears the %s drawer including edge margin and gap', (drawer, expected, width) => {
    const offset = getTreeCameraControlsRightClass(drawer);
    expect(offset).toBe(expected);
    if (width) expect(Number(offset.match(/\[([\d.]+)rem\]/)?.[1]) - width).toBe(0.75 + 0.5);
  });

  it('clears the compact two-row overlay, Warband controls, and bottom spec bar below xl while keeping xl geometry', () => {
    const cases: Array<[Parameters<typeof getDesktopTreeTopDrawerClass>[0], string, number, number]> = [
      [undefined, 'top-20 xl:top-14 right-2 md:right-3 max-h-[calc(100%-8.5rem)] xl:max-h-[calc(100%-7.5rem)]', 5, 8.5],
      [{ hasCompactWarband: true }, 'top-32 xl:top-14 right-2 md:right-3 max-h-[calc(100%-11.5rem)] xl:max-h-[calc(100%-7.5rem)]', 8, 11.5],
      [{ mobileBottomDocked: true }, 'bottom-16 top-auto md:bottom-auto md:top-20 xl:top-14 right-2 md:right-3 max-h-[55%] md:max-h-[calc(100%-8.5rem)] xl:max-h-[calc(100%-7.5rem)]', 5, 8.5],
      [{ mobileBottomDocked: true, hasCompactWarband: true }, 'bottom-16 top-auto md:bottom-auto md:top-32 xl:top-14 right-2 md:right-3 max-h-[55%] md:max-h-[calc(100%-11.5rem)] xl:max-h-[calc(100%-7.5rem)]', 8, 11.5],
    ];
    for (const [opts, expected, topRem, reserveRem] of cases) {
      const cls = getDesktopTreeTopDrawerClass(opts);
      expect(cls).toBe(expected);
      // Bottom clearance above the spec bar must stay >= 3.5rem (56px) in both ordinary and Warband modes.
      expect(reserveRem - topRem).toBe(3.5);
    }
    const canvas = fs.readFileSync(new URL('../components/PassiveTreeCanvas.tsx', import.meta.url), 'utf8');
    const compare = fs.readFileSync(new URL('../components/TreeSpecCompareDrawer.tsx', import.meta.url), 'utf8');
    expect(canvas.match(/getDesktopTreeTopDrawerClass\(/g)).toHaveLength(3);
    for (const source of [canvas, compare]) {
      expect(source).toContain('getDesktopTreeTopDrawerClass(');
      expect(source).not.toContain('max-h-[calc(100%-8.5rem)]');
    }
  });

  it.each<GameId>(['poe1', 'poe2'])('counts only configured tools in %s', game => {
    for (const anointCount of [undefined, 0, -1, NaN, Infinity]) {
      expect(countActiveTreeToolsBadge({ game, anointCount })).toBe(0);
    }
    expect(countActiveTreeToolsBadge({ game, anointCount: 1 })).toBe(1);
    expect(countActiveTreeToolsBadge({ game, anointCount: 3 })).toBe(1);
  });
});

// Exercise the real parent controls and event handlers without a browser or canvas effects.
const hooks = vi.hoisted(() => ({ cursor: 0, slots: [] as unknown[], effects: [] as Array<() => unknown> }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) hooks.slots[index] = typeof initial === 'function' ? initial() : initial;
    return [hooks.slots[index], (value: unknown) => {
      hooks.slots[index] = typeof value === 'function' ? value(hooks.slots[index]) : value;
    }];
  },
  useRef: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) hooks.slots[index] = { current: initial };
    return hooks.slots[index];
  },
  useMemo: (factory: () => unknown) => factory(),
  useCallback: (callback: unknown) => callback,
  useEffect: (run: () => unknown) => { hooks.effects.push(run); },
  useLayoutEffect: () => {},
}));
vi.mock('../store/useWebPobStore', async original => {
  const actual = await original<typeof import('../store/useWebPobStore')>();
  return { ...actual, useWebPobStore: Object.assign(() => actual.useWebPobStore.getState(), actual.useWebPobStore) };
});
vi.mock('../workers/calcWorkerClient', () => ({
  calculateBuildInWorker: vi.fn(async (build: Build) => createEmptyCalcOutput(build)),
  calculateBatchInWorker: vi.fn(async () => ({})),
  computeHeatmapInWorker: vi.fn(), computeNodePowerInWorker: vi.fn(),
  warmCalcWorker: vi.fn(), pickBestSkillInWorker: vi.fn(),
}));
import { useWebPobStore as store } from '../store/useWebPobStore';
import { PassiveTreeCanvas } from '../components/PassiveTreeCanvas';

type Element = ReactElement<Record<string, any>>;
function find(value: unknown, predicate: (el: Element) => boolean): Element | undefined {
  if (Array.isArray(value)) {
    for (const child of value) { const match = find(child, predicate); if (match) return match; }
  } else if (value && typeof value === 'object' && 'props' in value) {
    const element = value as Element;
    return predicate(element) ? element : find(element.props.children, predicate);
  }
  return undefined;
}
function byId(value: unknown, id: string): Element {
  const element = find(value, el => el.props['data-testid'] === id);
  expect(element, id).toBeDefined();
  return element!;
}
function render() { hooks.cursor = 0; hooks.effects = []; return PassiveTreeCanvas(); }
function seed(game: GameId = 'poe2', locale: Locale = 'en') {
  const build = createEmptyBuild(game);
  store.setState({ build, locale, activeTab: 'tree', treeFocusMode: false, treePaintMode: 'shared',
    calc: createEmptyCalcOutput(build), calcReady: true, dataLoading: false, experiments: { 'tree-compare': false } });
}
beforeEach(() => { hooks.cursor = 0; hooks.slots = []; hooks.effects = []; seed(); });
afterEach(() => vi.unstubAllGlobals());

describe('passive tree toolbar structure and interactions', () => {
  it('keeps desktop search, version and points on one row with compact action labels', () => {
    const view = render();
    const top = byId(view, 'tree-top-bar');
    expect(top.props.className).toContain('flex-nowrap');
    expect(top.props.className).not.toContain('flex-wrap');
    const input = byId(top, 'tree-search-input');
    expect(input.props.className).toContain('w-52 lg:w-56');
    expect(input.props.className).toContain('xl:w-64');
    expect(input.props.placeholder).toBe(t('en', 'tree.searchPlaceholder'));
    expect(byId(top, 'tree-quick-timeless-finder-btn')).toBeDefined();
    const mobileTimelessBtn = byId(view, 'mobile-tree-quick-timeless-finder-btn');
    expect(mobileTimelessBtn.props['aria-label']).toBe('Timeless');
    expect(find(mobileTimelessBtn, el => el.type === 'span')?.props.className).toBe('hidden sm:inline');
    expect(byId(top, 'tree-version-select').type).toBe('select');
    expect(find(top, el => el.props.variant === 'desktop')).toBeDefined();
    for (const label of ['Power', 'Keystones', 'Allocated', 'Timeless']) {
      const button = find(top, el => el.props['aria-label'] === label)!;
      expect(button).toBeDefined();
      expect(find(button, el => el.type === 'span')?.props.className).toBe('hidden 2xl:inline');
    }
    expect(find(top, el => el.props.onClick && el.props['aria-label'] === 'Center on Build')).toBeUndefined();
  });

  it('preserves regex and fallback badges and Enter-to-match handlers', () => {
    let view = render();
    byId(view, 'tree-search-input').props.onChange({ target: { value: '/Life/i' } });
    view = render();
    expect(byId(view, 'tree-search-regex-badge')).toBeDefined();
    expect(byId(view, 'mobile-tree-search-regex-badge')).toBeDefined();
    expect(() => byId(view, 'tree-search-input').props.onKeyDown({ key: 'Enter' })).not.toThrow();
    byId(view, 'tree-search-input').props.onChange({ target: { value: '/[/' } });
    view = render();
    expect(byId(view, 'tree-search-regex-fallback')).toBeDefined();
    expect(byId(view, 'mobile-tree-search-regex-fallback')).toBeDefined();
  });

  it('renders multi-choice ascendancy pickers in-place without cluttering desktop or mobile top bars', () => {
    const source = fs.readFileSync(new URL('../components/PassiveTreeCanvas.tsx', import.meta.url), 'utf8');
    const desktop = source.slice(source.indexOf('{/* Desktop Top Overlay Controls'), source.indexOf('data-testid="tree-camera-controls"'));
    expect(desktop).toContain("isPoe2FinderOpen ? 'hidden' : 'hidden xl:flex'} absolute top-2.5");
    expect(desktop).not.toContain('hidden xl:block absolute top-14 left-2.5');
    expect(desktop).not.toContain('{warbandControls &&');
    const mobile = source.slice(source.indexOf('{/* Mobile & Compact Tablet Top Overlay'), source.indexOf('{/* Desktop Top Overlay Controls'));
    expect(mobile).toContain('flex xl:hidden flex-col');
    expect(mobile).not.toContain('{warbandControls &&');
    expect(mobile.indexOf('data-testid="mobile-focus-bloodline-btn"')).toBeGreaterThan(mobile.indexOf('{mobileToolsOpen &&'));
    expect(mobile).toContain('{craftTools()}');
    expect(source).toContain('<AscendancyChoicePopover');
    expect(source).toContain('<MobileAscendancyChoiceList');
  });

  it.each<Locale>(['en', 'zh-CN', 'zh-TW'])('renders localized focus and camera controls in %s (including compact touch exit)', locale => {
    seed('poe2', locale);
    let view = render();
    const focus = byId(view, 'tree-focus-mode-btn');
    const expected = locale === 'en' ? 'Focus Canvas (F)' : locale === 'zh-TW' ? '專注畫布 (F)' : '专注画布 (F)';
    expect(focus.props['aria-label']).toBe(expected);
    expect(renderToStaticMarkup(focus)).toContain(expected);
    expect(find(byId(view, 'mobile-tree-top-overlay'), el => el.props['data-testid'] === 'tree-exit-focus-btn')).toBeUndefined();
    focus.props.onClick();
    view = render();
    const desktopExit = byId(byId(view, 'tree-top-bar'), 'tree-exit-focus-btn');
    const compactExit = byId(byId(view, 'mobile-tree-top-overlay'), 'tree-exit-focus-btn');
    const expectedExitLabel = locale === 'en' ? 'Exit Focus (F)' : locale === 'zh-TW' ? '退出專注 (F)' : '退出专注 (F)';
    expect(desktopExit.props['aria-label']).toBe(expectedExitLabel);
    expect(compactExit.props['aria-label']).toBe(expectedExitLabel);
    expect(desktopExit.props.className).toContain('text-amber-200');
    expect(compactExit.props.className).toContain('text-amber-200');
    compactExit.props.onClick();
    expect(store.getState().treeFocusMode).toBe(false);
    focus.props.onClick();
    view = render();
    byId(byId(view, 'tree-top-bar'), 'tree-exit-focus-btn').props.onClick();
    expect(store.getState().treeFocusMode).toBe(false);
    const camera = byId(view, 'tree-camera-controls');
    expect(camera.props.className).toContain('bottom-14');
    expect(camera.props.className).toContain('md:right-3');
    const buttons = (camera.props.children as Element[]).filter(el => el.type === 'button');
    expect(buttons).toHaveLength(5);
    for (const button of buttons) {
      expect(button.props['aria-label']).toBe(button.props.title);
      expect(button.props.title).not.toMatch(/^tree\./);
    }
  });

  it.each<[GameId, Locale]>([
    ['poe1', 'en'], ['poe1', 'zh-CN'], ['poe1', 'zh-TW'],
    ['poe2', 'en'], ['poe2', 'zh-CN'], ['poe2', 'zh-TW'],
  ])('gates craft tools by game and localizes both menus: %s %s', (game, locale) => {
    seed(game, locale);
    let view = render();
    const mobile = byId(view, 'mobile-tree-top-overlay');
    expect(find(mobile, el => el.props['data-testid'] === 'tree-open-anoint-btn')).toBeUndefined();
    const toggle = byId(mobile, 'mobile-tree-tools-btn');
    expect(renderToStaticMarkup(toggle)).toContain('lucide-sliders-horizontal');
    const desktopToggle = byId(view, 'tree-tools-menu-btn');
    expect(desktopToggle.props['aria-haspopup']).toBe('menu');
    expect(desktopToggle.props['aria-expanded']).toBe(false);
    expect(find(view, el => el.props['data-testid'] === 'tree-tools-popover')).toBeUndefined();
    desktopToggle.props.onClick();
    view = render();
    const popover = byId(view, 'tree-tools-popover');
    expect(popover.props.hidden).toBeUndefined();
    const html = renderToStaticMarkup(popover);
    expect(html).toContain(locale === 'en' ? 'Anoint' : locale === 'zh-TW' ? '塗油' : '涂油');
    expect(html).not.toMatch(/\[[^\]]+\|[^\]]+\]/);
    expect(Boolean(find(popover, el => el.props['data-testid'] === 'open-tattoo-modal-btn'))).toBe(game === 'poe1');
    expect(Boolean(find(popover, el => el.props['data-testid'] === 'open-poe2-jewel-workshop-btn'))).toBe(game === 'poe2');
    if (game === 'poe1') expect(html).toContain(locale === 'en' ? 'Tattoo / Runegraft' : locale === 'zh-TW' ? '紋身 / 符文嫁接' : '纹身 / 符文嫁接');
    else expect(html).toContain(locale === 'en' ? 'PoE 2 Jewel Workshop' : locale === 'zh-TW' ? 'PoE 2 特殊珠寶工坊' : 'PoE 2 特殊珠宝工坊');
    byId(popover, 'tree-open-anoint-btn').props.onClick();
    view = render();
    expect(byId(view, 'tree-tools-menu-btn').props['aria-expanded']).toBe(false);
    byId(view, 'mobile-tree-tools-btn').props.onClick();
    view = render();
    const mobileOpen = byId(view, 'mobile-tree-top-overlay');
    byId(mobileOpen, 'tree-open-anoint-btn').props.onClick();
    view = render();
    expect(byId(view, 'mobile-tree-tools-btn').props['aria-expanded']).toBe(false);
  });

  it('moves the camera controls clear of the active drawer', () => {
    let view = render();
    const power = find(byId(view, 'tree-top-bar'), el => el.props['aria-label'] === 'Power')!;
    power.props.onClick();
    view = render();
    expect(byId(view, 'tree-camera-controls').props.className).toContain('md:right-[19.25rem]');
    find(byId(view, 'tree-top-bar'), el => el.props['aria-label'] === 'Keystones')!.props.onClick();
    view = render();
    expect(byId(view, 'tree-camera-controls').props.className).toContain('md:right-[21.25rem]');
  });

  it('dismisses the desktop menu on Escape or outside pointer input and cleans up listeners', () => {
    let view = render();
    byId(view, 'tree-tools-menu-btn').props.onClick();
    view = render();
    const listeners = new Map<string, (event: any) => void>();
    vi.stubGlobal('document', {
      addEventListener: (name: string, callback: (event: any) => void) => listeners.set(name, callback),
      removeEventListener: (name: string) => listeners.delete(name),
    });
    class TestNode {}
    vi.stubGlobal('Node', TestNode);
    const focus = vi.fn();
    byId(view, 'tree-tools-menu-btn').props.ref.current = { focus };
    const effect = hooks.effects.find(run => run.toString().includes('pointerdown'))!;
    const cleanup = effect() as () => void;
    listeners.get('keydown')!({ key: 'Escape', preventDefault: vi.fn(), stopPropagation: vi.fn() });
    expect(focus).toHaveBeenCalledOnce();
    view = render();
    expect(byId(view, 'tree-tools-menu-btn').props['aria-expanded']).toBe(false);
    byId(view, 'tree-tools-menu-btn').props.onClick();
    listeners.get('pointerdown')!({ target: new TestNode() });
    view = render();
    expect(byId(view, 'tree-tools-menu-btn').props['aria-expanded']).toBe(false);
    cleanup();
    expect(listeners.size).toBe(0);
  });
});

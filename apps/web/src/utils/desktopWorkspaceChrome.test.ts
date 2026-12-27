import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSampleBuild } from '@webpob/data';
import {
  DESKTOP_STATS_COLLAPSED_STORAGE_KEY,
  formatCompactChromeDps,
  readDesktopStatsCollapsed,
  shouldHandleTreeFocusShortcut,
  writeDesktopStatsCollapsed,
} from './desktopWorkspaceChrome';

vi.hoisted(() => {
  vi.stubGlobal('__APP_VERSION__', '0.0.0');
  vi.stubGlobal('__GIT_SHA__', '0000000');
  vi.stubGlobal('__BUILT_AT__', '2026-01-01T00:00:00Z');
});
// Read the live store snapshot during SSR, rather than Zustand's initial server snapshot.
// All store actions below are the real implementation.
vi.mock('../store/useWebPobStore', async original => {
  const actual = await original<typeof import('../store/useWebPobStore')>();
  return { ...actual, useWebPobStore: Object.assign(() => actual.useWebPobStore.getState(), actual.useWebPobStore) };
});
// Lazy workspaces and canvas drawing are outside the outer chrome contract.
vi.mock('./lazyWithRetry', async original => ({
  ...await original<typeof import('./lazyWithRetry')>(),
  lazyWithRetry: () => () => null,
}));
vi.mock('../components/PassiveTreeCanvas', () => ({ PassiveTreeCanvas: () => null }));
vi.mock('@webpob/calc/diagnostics', () => import('../../../../packages/calc/src/diagnostics'));

import { useWebPobStore as store } from '../store/useWebPobStore';
import { TopBar } from '../components/TopBar';
import { App } from '../App';

const initialState = store.getState();
beforeEach(() => {
  store.setState({ ...initialState, activeTab: 'tree', treeFocusMode: false, locale: 'en' });
});
afterEach(() => {
  store.setState(initialState, true);
  vi.unstubAllGlobals();
});

describe('desktop stats preference', () => {
  it.each([
    [null, false], ['1', true], ['true', true], ['0', false], ['false', false],
    ['', false], ['TRUE', false], [' 1 ', false], ['unexpected', false],
  ])('reads %s as %s', (value, expected) => {
    const getItem = vi.fn(() => value);
    expect(readDesktopStatsCollapsed({ getItem })).toBe(expected);
    expect(getItem).toHaveBeenCalledWith(DESKTOP_STATS_COLLAPSED_STORAGE_KEY);
  });

  it('defaults to expanded without browser storage and tolerates failed reads', () => {
    expect(readDesktopStatsCollapsed()).toBe(false);
    expect(readDesktopStatsCollapsed(null)).toBe(false);
    expect(readDesktopStatsCollapsed({ getItem: () => { throw new Error('Storage unavailable'); } })).toBe(false);
  });

  it('writes canonical boolean values', () => {
    const setItem = vi.fn();
    writeDesktopStatsCollapsed(true, { setItem });
    writeDesktopStatsCollapsed(false, { setItem });
    expect(setItem.mock.calls).toEqual([
      [DESKTOP_STATS_COLLAPSED_STORAGE_KEY, '1'],
      [DESKTOP_STATS_COLLAPSED_STORAGE_KEY, '0'],
    ]);
  });

  it('ignores unavailable storage and quota failures', () => {
    expect(() => writeDesktopStatsCollapsed(true)).not.toThrow();
    expect(() => writeDesktopStatsCollapsed(false, null)).not.toThrow();
    expect(() => writeDesktopStatsCollapsed(true, { setItem: () => { throw new Error('Quota exceeded'); } })).not.toThrow();
  });

  it('resolves browser storage safely, including a throwing localStorage getter', () => {
    const setItem = vi.fn();
    vi.stubGlobal('window', { localStorage: { getItem: () => '1', setItem } });
    expect(readDesktopStatsCollapsed()).toBe(true);
    writeDesktopStatsCollapsed(false);
    expect(setItem).toHaveBeenCalledWith(DESKTOP_STATS_COLLAPSED_STORAGE_KEY, '0');
    expect(readDesktopStatsCollapsed(null)).toBe(false);
    vi.stubGlobal('window', { get localStorage() { throw new Error('Storage blocked'); } });
    expect(readDesktopStatsCollapsed()).toBe(false);
    expect(() => writeDesktopStatsCollapsed(true)).not.toThrow();
  });
});

describe('compact live DPS', () => {
  it.each([
    [0, '0'], [920, '920'], [12_500, '12.5k'], [845_300, '845.3k'],
    [1_200_000, '1.2M'], [2_450_000, '2.5M'], [920.4, '920'],
    [NaN, '0'], [Infinity, '0'], [-Infinity, '0'], [-1, '0'],
  ])('formats %s as %s', (value, expected) => {
    expect(formatCompactChromeDps(value)).toBe(expected);
  });
});

describe('tree focus shortcut policy', () => {
  const enabled = { activeTab: 'tree', commandPaletteOpen: false, hasOpenModal: false };

  it.each(['f', 'F'])('toggles with %s, including Shift', key => {
    expect(shouldHandleTreeFocusShortcut({ key }, enabled)).toBe('toggle');
    expect(shouldHandleTreeFocusShortcut({ key, shiftKey: true }, enabled)).toBe('toggle');
  });

  it('returns an exit action for Escape and ignores unrelated shortcuts', () => {
    expect(shouldHandleTreeFocusShortcut({ key: 'Escape' }, enabled)).toBe('exit');
    for (const key of ['k', 'z', 'y', '?', '1', '7', 'Enter']) {
      expect(shouldHandleTreeFocusShortcut({ key }, enabled)).toBeNull();
    }
  });

  it.each(['overview', 'compare', 'skills', 'items', 'calcs', 'config', 'import', 'notes'])('ignores the %s workspace', activeTab => {
    for (const key of ['f', 'Escape']) {
      expect(shouldHandleTreeFocusShortcut({ key }, { ...enabled, activeTab })).toBeNull();
    }
  });

  it.each(['INPUT', 'TEXTAREA', 'SELECT', 'input'])('ignores typing in %s', targetTagName => {
    for (const key of ['f', 'F', 'Escape']) {
      expect(shouldHandleTreeFocusShortcut({ key, targetTagName }, enabled)).toBeNull();
    }
  });

  it.each(['ctrlKey', 'metaKey', 'altKey', 'repeat', 'isContentEditable'] as const)('ignores %s', flag => {
    for (const key of ['f', 'F', 'Escape']) {
      expect(shouldHandleTreeFocusShortcut({ key, [flag]: true }, enabled)).toBeNull();
    }
  });

  it.each(['commandPaletteOpen', 'hasOpenModal'] as const)('lets %s own the keyboard', flag => {
    for (const key of ['f', 'F', 'Escape']) {
      expect(shouldHandleTreeFocusShortcut({ key }, { ...enabled, [flag]: true })).toBeNull();
    }
  });
});

describe('transient tree focus store state', () => {
  it('toggles on the tree and clears immediately when switching to skills', () => {
    store.getState().toggleTreeFocusMode();
    expect(store.getState().treeFocusMode).toBe(true);
    store.getState().toggleTreeFocusMode();
    expect(store.getState().treeFocusMode).toBe(false);
    store.getState().setTreeFocusMode(true);
    store.getState().setActiveTab('skills');
    expect(store.getState().treeFocusMode).toBe(false);
    store.getState().setActiveTab('tree');
    expect(store.getState().treeFocusMode).toBe(false);
  });

  it('refuses both explicit enable and toggle outside the tree tab', () => {
    store.getState().setActiveTab('skills');
    store.getState().setTreeFocusMode(true);
    expect(store.getState().treeFocusMode).toBe(false);
    store.getState().toggleTreeFocusMode();
    expect(store.getState().treeFocusMode).toBe(false);
  });
});

describe('desktop workspace chrome SSR', () => {
  const labels = [
    ['en', 'Hide stats sidebar', 'Show stats sidebar', 'Stats'],
    ['zh-CN', '收起属性面板', '展开属性面板', '面板'],
    ['zh-TW', '收起屬性面板', '展開屬性面板', '面板'],
  ] as const;
  const renderApp = () => renderToStaticMarkup(createElement(App));
  const toggleMarkup = (html: string) => html.match(/<button\b[^>]*data-testid="desktop-stats-toggle"[^>]*>/)?.[0];
  const stubBrowserStorage = (value: string) => {
    vi.stubGlobal('window', {
      localStorage: { getItem: (key: string) => key === DESKTOP_STATS_COLLAPSED_STORAGE_KEY ? value : null },
      location: { search: '', hash: '' },
    });
  };

  it.each(['poe1', 'poe2'] as const)('keeps the %s header at 48px with its controls and alerts intact', game => {
    store.setState({ build: getSampleBuild(game), treeVersionError: 'Synthetic tree version warning' });
    const html = renderToStaticMarkup(createElement(TopBar));
    expect(html).toMatch(/^<header class="h-12 /);
    expect(html).not.toContain('md:h-14');
    expect(html).toContain('data-testid="topbar-class-select"');
    expect(html).toContain('data-testid="topbar-save-group"');
    expect(html).toContain('data-testid="topbar-save-btn"');
    expect(html).toContain('data-testid="autosave-status-btn"');
    expect(html).toContain('data-testid="topbar-new-build-btn"');
    expect(html).toContain('data-testid="topbar-more-btn"');
    const desktop = html.match(/<button\b[^>]*data-testid="topbar-feedback-btn"[^>]*>.*?<\/button>/)?.[0];
    const mobile = html.match(/<button\b[^>]*data-testid="mobile-topbar-feedback-btn"[^>]*>.*?<\/button>/)?.[0];
    for (const button of [desktop, mobile]) {
      expect(button).toContain('bg-emerald-500/15');
      expect(button).toContain('border-emerald-400/55');
      expect(button).toContain('text-emerald-100');
      expect(button).toContain('text-emerald-300');
    }
    expect(desktop).toContain('class="sr-only xl:not-sr-only">Feedback</span>');
    expect(mobile).toContain('class="hidden min-[460px]:inline">Feedback</span>');
    expect(html).not.toContain('hidden 2xl:inline');
    expect(html).not.toContain('hidden 2xl:block');
    expect(html).toMatch(/<div role="alert"[^>]*>Synthetic tree version warning<\/div>/);
  });

  it.each([
    ['poe1', 'PoE1', 'Elementalist'],
    ['poe2', 'PoE2', 'Sorceress'],
  ] as const)('stacks the %s badge and level above the compact header ascendancy or class', (game, badge, name) => {
    const sample = getSampleBuild(game);
    const build = game === 'poe2' ? { ...sample, ascendancyId: '' } : sample;
    store.setState({ build });
    const html = renderToStaticMarkup(createElement(TopBar));
    const summary = html.match(/<button[^>]*class="[^"]*flex-col[^"]*"[^>]*>[\s\S]*?<\/button>/)?.[0];
    expect(html).toContain('flex lg:hidden');
    expect(html).toContain('hidden lg:flex');
    expect(summary).toContain(`>${badge}</span>`);
    expect(summary).toContain(`>Lv.${build.level}</span></span><span class="`);
    expect(summary).toContain(`>${name}</span></button>`);
  });

  it.each(['poe1', 'poe2'] as const)('keeps the %s main skill card at full height inside the scrolling sidebar', game => {
    store.setState({ build: getSampleBuild(game), calcReady: true, dataLoading: false });
    const hero = renderApp().match(/<section class="[^"]*pob-sidebar-hero[^"]*">/)?.[0];
    expect(hero).toContain('shrink-0');
  });

  for (const game of ['poe1', 'poe2'] as const) {
    it.each(labels)(`${game}: defaults to expanded in %s`, (locale, hideLabel) => {
      store.setState({ locale, build: getSampleBuild(game) });
      const html = renderApp();
      expect(toggleMarkup(html)).toContain('aria-expanded="true"');
      expect(toggleMarkup(html)).toContain(`aria-label="${hideLabel}"`);
      expect(toggleMarkup(html)).toContain(`title="${hideLabel}"`);
      expect(toggleMarkup(html)).toContain('hidden md:inline-flex');
      expect(html).toContain('<aside class="h-full w-64 lg:w-72');
      expect(html).not.toContain('data-testid="desktop-stats-collapsed-dps"');
      expect(html).toContain('data-testid="workspace-topbar" class="shrink-0"');
      expect(html).toMatch(/<nav class="h-10 md:h-9 [^"]* flex items-center/);
    });

    it.each(labels)(`${game}: restores collapse preference and live DPS in %s`, (locale, _hideLabel, showLabel, shortLabel) => {
      stubBrowserStorage('1');
      const calc = initialState.calc;
      store.setState({ locale, build: getSampleBuild(game), calcReady: true, dataLoading: false,
        calc: { ...calc, offence: { ...calc.offence, totalDps: 920, fullDps: 2_450_000 } } });
      const html = renderApp();
      expect(toggleMarkup(html)).toContain('aria-expanded="false"');
      expect(toggleMarkup(html)).toContain(`aria-label="${showLabel}"`);
      expect(html).toMatch(new RegExp(`data-testid="desktop-stats-collapsed-dps"[^>]*>${shortLabel} · 2.5M</span>`));
      expect(html).not.toContain('<aside class="h-full w-64 lg:w-72');
      expect(html).not.toContain('class="hidden md:flex shrink-0 h-full"');
      store.setState({ calcReady: false });
      expect(renderApp()).toContain(`${shortLabel} · —</span>`);
      store.setState({ calcReady: true, dataLoading: true });
      expect(renderApp()).toContain(`${shortLabel} · —</span>`);
    });

    it(`${game}: hides mounted TopBar and navigation and omits stats in focus mode`, () => {
      store.setState({ build: getSampleBuild(game) });
      store.getState().setTreeFocusMode(true);
      const html = renderApp();
      expect(html).toContain('h-[100dvh] w-full flex flex-col');
      expect(html).toContain('data-testid="workspace-topbar" class="hidden"><header');
      expect(html).toMatch(/<nav class="h-10 md:h-9 [^"]* hidden items-center/);
      expect(html).toMatch(/<nav[^>]*class="experience-bottom-nav md:hidden" style="display:none"/);
      expect(html).not.toContain('<aside class="h-full w-64 lg:w-72');
      store.getState().setTreeFocusMode(false);
      const restored = renderApp();
      expect(restored).toContain('data-testid="workspace-topbar" class="shrink-0"');
      expect(restored).toContain('<aside class="h-full w-64 lg:w-72');
    });
  }

  it('keeps the initial workspace render usable when localStorage access throws', () => {
    vi.stubGlobal('window', {
      get localStorage() { throw new Error('Storage blocked'); },
      location: { search: '', hash: '' },
    });
    expect(toggleMarkup(renderApp())).toContain('aria-expanded="true"');
  });
});

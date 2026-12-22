import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmptyBuild } from '@webpob/data';
import { BuildOverview } from '../components/BuildOverview';
import { TopBar } from '../components/TopBar';
import { useWebPobStore } from '../store/useWebPobStore';

vi.hoisted(() => {
  vi.stubGlobal('__APP_VERSION__', '0.0.0');
  vi.stubGlobal('__GIT_SHA__', '0000000');
  vi.stubGlobal('__BUILT_AT__', '2026-01-01T00:00:00Z');
});

vi.mock('@webpob/calc/diagnostics', () => ({ analyzeBuildDiagnostics: () => [] }));

// Render the selected game and locale instead of Zustand's initial SSR snapshot.
vi.mock('../store/useWebPobStore', async original => {
  const actual = await original<typeof import('../store/useWebPobStore')>();
  return { ...actual, useWebPobStore: Object.assign(() => actual.useWebPobStore.getState(), actual.useWebPobStore) };
});

afterEach(() => {
  useWebPobStore.setState(useWebPobStore.getInitialState(), true);
});

it('requests focus again even when the import tab is already active', () => {
  expect(useWebPobStore.getState().importFocusNonce).toBe(0);
  useWebPobStore.getState().setActiveTab('overview');
  for (const nonce of [1, 2]) {
    useWebPobStore.getState().openImportTab();
    expect(useWebPobStore.getState()).toMatchObject({ activeTab: 'import', importFocusNonce: nonce });
  }
});

it('clears transient tree focus mode and pending node focus when jumping to import', () => {
  useWebPobStore.getState().setActiveTab('tree');
  useWebPobStore.getState().focusPassiveNode(12345);
  useWebPobStore.getState().setTreeFocusMode(true);
  expect(useWebPobStore.getState()).toMatchObject({
    activeTab: 'tree',
    treeFocusMode: true,
    pendingFocusNodeId: 12345,
  });

  useWebPobStore.getState().openImportTab();
  expect(useWebPobStore.getState()).toMatchObject({
    activeTab: 'import',
    treeFocusMode: false,
    pendingFocusNodeId: null,
    importFocusNonce: 1,
  });

  useWebPobStore.getState().setActiveTab('tree');
  expect(useWebPobStore.getState()).toMatchObject({
    activeTab: 'tree',
    treeFocusMode: false,
  });
});

describe.each(['poe1', 'poe2'] as const)('%s import entry points', game => {
  it.each([
    ['en', 'Import', 'Import PoB code / poe.ninja / pobb.in / WeGame build'],
    ['zh-CN', '导入', '导入 PoB 分享码 / poe.ninja / pobb.in / WeGame BD'],
    ['zh-TW', '匯入', '匯入 PoB 分享碼 / poe.ninja / pobb.in / WeGame 流派'],
  ] as const)('localizes the header and overview actions in %s', (locale, label, title) => {
    useWebPobStore.setState({ build: createEmptyBuild(game), locale });
    const header = renderToStaticMarkup(createElement(TopBar));
    const button = header.match(/data-testid="topbar-import-btn"[\s\S]*?<\/button>/)?.[0];
    expect(button).toContain(`title="${title}"`);
    expect(button).toContain(`aria-label="${title}"`);
    expect(button).toContain(`min-[1024px]:inline">${label}</span>`);

    const overview = renderToStaticMarkup(createElement(BuildOverview));
    const action = overview.match(/data-testid="overview-import-btn"[\s\S]*?<\/button>/)?.[0];
    expect(action).toContain(`${label} PoB / poe.ninja`);
  });
});

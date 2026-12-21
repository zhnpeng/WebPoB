import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyBuild } from '@webpob/data';
import { useWebPobStore as store } from '../store/useWebPobStore';
import * as library from '../storage/buildLibrary';
import { BuildLibraryModal, formatBatchImportSummary, shouldOpenSingleFile } from '../components/BuildLibraryModal';
import { libraryCommands, matchesCommandPaletteQuery } from '../components/CommandPaletteModal';
import { ImportExportTab } from '../components/ImportExportTab';
import { TopBar } from '../components/TopBar';
import { BACKUP_REMINDER_INTERVAL_MS, markBackupCompleted } from './buildFileIo';

// Zustand normally returns its startup snapshot during SSR. Render the selected test state.
vi.mock('../store/useWebPobStore', async original => {
  const actual = await original<typeof import('../store/useWebPobStore')>();
  return { ...actual, useWebPobStore: Object.assign(() => actual.useWebPobStore.getState(), actual.useWebPobStore) };
});

function storage() {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    key: (i: number) => [...values.keys()][i],
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => values.set(k, v),
    removeItem: (k: string) => values.delete(k),
  };
}

const records = ['first', 'second', 'third'].map((id, i): library.SavedBuildRecord => {
  const game = i === 1 ? 'poe2' : 'poe1';
  const build = { ...createEmptyBuild(game), id, name: id };
  const { name, classId, ascendancyId, level } = build;
  return { build, id, name, game, classId, ascendancyId, level, updatedAt: 1, dps: 10, life: 10, energyShield: 0 };
});

vi.hoisted(() => {
  vi.stubGlobal('__APP_VERSION__', '0.0.0');
  vi.stubGlobal('__GIT_SHA__', '0000000');
  vi.stubGlobal('__BUILT_AT__', '2026-01-01T00:00:00Z');
});

beforeEach(() => {
  vi.stubGlobal('indexedDB', undefined);
  vi.stubGlobal('localStorage', storage());
  vi.stubGlobal('sessionStorage', storage());
});

afterEach(() => {
  store.setState(store.getInitialState(), true);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('manual saves and library requests', () => {
  it('tracks confirmed saves and copies, requests persistence once and counts unique records', async () => {
    const persist = vi.fn().mockRejectedValue(new Error('unsupported'));
    vi.stubGlobal('navigator', { storage: { persist } });
    expect(store.getState()).toMatchObject({ savedBuildCount: 0, lastManualSavedId: null, libraryRevision: 0 });
    store.setState({ build: records[0]!.build });
    const save = store.getState().saveCurrentBuildToLibrary;
    const first = await save();
    expect(first.ok).toBe(true);
    await vi.waitFor(() => expect(store.getState().savedBuildCount).toBe(1));
    expect(store.getState().lastManualSavedId).toBe(first.record.id);
    const copy = await save({ asNewCopy: true });
    expect(copy.ok).toBe(true);
    expect(copy.record.id).not.toBe(first.record.id);
    await vi.waitFor(() => expect(store.getState().savedBuildCount).toBe(2));
    expect(store.getState()).toMatchObject({ libraryRevision: 2, lastManualSavedId: copy.record.id });
    expect(persist).toHaveBeenCalledTimes(1);
    await library.deleteSavedBuild(copy.record.id);
    await store.getState().refreshSavedBuildCount();
    expect(store.getState().savedBuildCount).toBe(1);
  });

  it('keeps the last count on read failure and ignores a stale read', async () => {
    const read = vi.spyOn(library, 'listSavedBuilds');
    let resolveSlow!: (records: library.SavedBuildRecord[]) => void;
    const slow = new Promise<library.SavedBuildRecord[]>(resolve => { resolveSlow = resolve; });
    read.mockReturnValueOnce(slow).mockResolvedValueOnce(records).mockRejectedValueOnce(new Error('unavailable'));
    const refresh = store.getState().refreshSavedBuildCount;
    const pending = refresh();
    await refresh();
    resolveSlow([]);
    await pending;
    await refresh();
    expect(store.getState().savedBuildCount).toBe(3);
  });

  it('opens saved by default, carries a highlight ID and clears consumed requests', () => {
    const { openBuildLibraryModal, clearBuildLibraryModalRequest } = store.getState();
    expect(store.getState().libraryModalRequest).toBeNull();
    openBuildLibraryModal(undefined, 'second');
    expect(store.getState().libraryModalRequest).toEqual({ tab: 'saved', highlightBuildId: 'second', nonce: expect.any(Number) });
    clearBuildLibraryModalRequest();
    expect(store.getState().libraryModalRequest).toBeNull();
    openBuildLibraryModal('drafts');
    expect(store.getState().libraryModalRequest?.tab).toBe('drafts');
  });
});

function renderLibrary(count = 3) {
  return renderToStaticMarkup(createElement(BuildLibraryModal, {
    open: true, onClose: vi.fn(), initialSavedRecords: records.slice(0, count), highlightBuildId: 'second',
  }));
}

describe('local library entry points and data boundaries', () => {
  it.each([
    ['zh-CN', '当前浏览器的本地数据库', '无痕', '导出备份', '导入备份', '刚刚保存', '复制 PoB 码', 'BD库'],
    ['zh-TW', '目前瀏覽器的本地資料庫', '無痕', '匯出備份', '匯入備份', '剛剛儲存', '複製 PoB 碼', 'BD庫'],
    ['en', 'this browser’s local database', 'private window', 'Export JSON', 'Import JSON', 'Just saved', 'Copy PoB Code', 'Builds'],
  ] as const)('localizes and highlights only the requested build in %s while keeping XML/ZIP UI disabled', (locale, notice, privateMode, expJson, impJson, badge, code, title) => {
    store.setState({ locale, savedBuildCount: 3, autosaveStatus: 'saved', build: records[1]!.build });
    const html = renderLibrary();
    for (const text of [notice, privateMode, expJson, impJson, badge, code]) expect(html).toContain(text);
    for (const id of ['library-storage-notice', 'library-backup-reminder', 'library-export-json-btn', 'library-import-json-btn']) {
      expect(html).toContain(`data-testid="${id}"`);
    }
    for (const hiddenId of ['library-export-zip-btn', 'library-import-files-btn', 'library-import-folder-btn', 'saved-build-download-xml-btn']) {
      expect(html).not.toContain(`data-testid="${hiddenId}"`);
    }
    for (const action of ['load', 'delete', 'copy-code']) {
      expect(html.split(`data-testid="saved-build-${action}-btn"`)).toHaveLength(4);
    }
    expect(html.split(badge)).toHaveLength(2);
    expect(html).toContain(`second</span><span class="shrink-0 rounded px-1 bg-emerald-500/15 text-emerald-300 text-[10px]">${badge}`);
    expect(html).not.toMatch(/>(?:library|topbar|import)\.[\w.]+</);
    const bar = renderToStaticMarkup(createElement(TopBar));
    const button = bar.match(/data-testid="topbar-library-btn"[\s\S]*?<\/button>/)?.[0];
    expect(button).toContain(`min-[1024px]:inline">${title}`);
    expect(button).toMatch(/data-testid="topbar-library-count"[^>]*>3</);
    expect(bar).toMatch(/data-testid="autosave-status-btn"[^>]*><svg[^>]*lucide-history/);
    const tab = renderToStaticMarkup(createElement(ImportExportTab));
    expect(tab).toContain('data-testid="import-tab-open-library-btn"');
    for (const hiddenId of ['import-select-files-btn', 'import-select-folder-btn', 'export-download-xml-btn']) {
      expect(tab).not.toContain(`data-testid="${hiddenId}"`);
    }
    for (const markup of [tab, html]) {
      expect(markup).not.toContain('webkitdirectory');
      expect(markup).not.toContain('.xml,.build,.zip');
    }
  });

  it('hides the zero count and keeps history visible while idle', () => {
    store.setState({ autosaveStatus: 'idle' });
    const html = renderToStaticMarkup(createElement(TopBar));
    expect(html).not.toContain('topbar-library-count');
    expect(html).toMatch(/data-testid="autosave-status-btn"[^>]*><svg[^>]*lucide-history/);
  });

  it('reminds after 30 days with at least three records, honoring dismissal for the session', () => {
    vi.useFakeTimers();
    vi.setSystemTime(BACKUP_REMINDER_INTERVAL_MS * 2);
    expect(renderLibrary(2)).not.toContain('library-backup-reminder');
    markBackupCompleted(Date.now() - BACKUP_REMINDER_INTERVAL_MS + 1);
    expect(renderLibrary()).not.toContain('library-backup-reminder');
    vi.advanceTimersByTime(1);
    expect(renderLibrary()).toContain('library-backup-reminder');
    sessionStorage.setItem('webpob.backupReminderDismissed', '1');
    expect(renderLibrary()).not.toContain('library-backup-reminder');
  });
});

describe('import routing and command search', () => {
  it('only opens individual XML, planner or text files directly in the editor', () => {
    const file = (name: string) => ({ name, bytes: new Uint8Array() });
    for (const name of ['a.XML', 'b.build', 'c.txt']) expect(shouldOpenSingleFile([file(name)], false)).toBe(true);
    for (const name of ['a.zip', 'b.json']) expect(shouldOpenSingleFile([file(name)], false)).toBe(false);
    const xml = file('a.xml');
    expect(shouldOpenSingleFile([], false)).toBe(false);
    expect(shouldOpenSingleFile([xml, xml], false)).toBe(false);
    expect(shouldOpenSingleFile([xml], true)).toBe(false);
    expect(shouldOpenSingleFile([{ ...xml, path: 'Builds/a.xml' }], false)).toBe(false);
  });

  it.each([['en', 'Prices restored'], ['zh-CN', '价格已恢复'], ['zh-TW', '價格已還原']] as const)(
    'reports restored prices, duplicate counts and combined failures in %s', (locale, prices) => {
      const summary = formatBatchImportSummary({
        buildsAdded: 1, buildsUpdated: 2, buildsSkippedDuplicate: 3, craftPlansAdded: 4,
        craftPlansSkippedDuplicate: 5, ignoredFiles: 6, buildsFailed: 4, craftPlansFailed: 3,
        cancelled: false, craftPricesRestored: true, firstImportedBuild: null, errors: [],
      }, locale);
      expect(summary).toContain(prices);
      expect(summary.match(/\d+/g)).toEqual(['1', '2', '3', '4', '5', '6', '7']);
    });

  it.each([
    ['build.openLibrary', 'saved', ['library', 'saved builds', 'xml', 'backup', 'ZIP', '本地', 'BD库', '備份', 'BD庫', '儲存']],
    ['build.openDrafts', 'drafts', ['draft', 'autosave', 'recover', 'history', '草稿', '恢复', '自動儲存', '歷史', '還原']],
  ] as const)('finds %s across languages and opens its tab', (id, tab, queries) => {
    const open = vi.fn();
    const command = libraryCommands(open).find(c => c.id === id)!;
    expect(command.group).toBe('Build Actions');
    for (const query of queries) expect(matchesCommandPaletteQuery(command, query), query).toBe(true);
    expect(matchesCommandPaletteQuery(command, 'unrelated')).toBe(false);
    command.run();
    expect(open).toHaveBeenCalledWith(tab);
  });

  it('snapshots lastManualSavedBuild at save time so post-save edits do not alter toast XML export', async () => {
    store.setState({
      build: { ...createEmptyBuild('poe1'), id: 'draft-snap', name: 'Snapshot A', level: 88 },
      lastManualSavedBuild: null,
    });
    const saved = await store.getState().saveCurrentBuildToLibrary();
    expect(saved.ok).toBe(true);
    // Edit the live build after saving
    store.getState().setBuildMeta({ name: 'Edited B', level: 99 });
    const state = store.getState();
    expect(state.build.name).toBe('Edited B');
    expect(state.build.level).toBe(99);
    expect(state.lastManualSavedName).toBe('Snapshot A');
    expect(state.lastManualSavedBuild?.name).toBe('Snapshot A');
    expect(state.lastManualSavedBuild?.level).toBe(88);
  });
});

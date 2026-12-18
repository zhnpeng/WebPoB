import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Locale } from '@webpob/core';
import { getSampleBuild } from '@webpob/data';
import type { SavedBuildRecord } from '../storage/buildLibrary';
import type {
  AutosaveStatus,
  DraftSnapshotReason,
  DraftSnapshotRecord,
} from '../storage/draftAutosave';

vi.hoisted(() => {
  vi.stubGlobal('__APP_VERSION__', '0.0.0');
  vi.stubGlobal('__GIT_SHA__', '0000000');
  vi.stubGlobal('__BUILT_AT__', '2026-01-01T00:00:00Z');
});

vi.mock('../store/useWebPobStore', async (original) => {
  const actual = await original<typeof import('../store/useWebPobStore')>();
  return {
    ...actual,
    useWebPobStore: Object.assign(
      () => actual.useWebPobStore.getState(),
      actual.useWebPobStore,
    ),
  };
});

vi.mock('./lazyWithRetry', async (original) => ({
  ...(await original<typeof import('./lazyWithRetry')>()),
  lazyWithRetry: () => () => null,
}));

import { useWebPobStore as store } from '../store/useWebPobStore';
import {
  BuildLibraryModal,
  countBuildAllocatedPassives,
  countBuildItems,
  formatBuildDisplayName,
  formatDraftItemCount,
  formatDraftPassiveCount,
  formatDraftSnapshotReasonLabel,
  formatDraftStorageWarningNotice,
  isDraftStorageWarningStatus,
} from '../components/BuildLibraryModal';
import {
  TopBar,
  formatAutosaveStatusLabel,
  formatAutosaveStatusTooltip,
  isAutosaveStorageWarning,
} from '../components/TopBar';

const ALL_LOCALES: readonly Locale[] = ['zh-CN', 'zh-TW', 'en'];
const ALL_REASONS: readonly DraftSnapshotReason[] = [
  'autosave',
  'periodic',
  'before-replace',
  'before-reload',
  'manual',
];

const initialState = store.getState();

function stripHtmlTags(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function makeDraftRecord(
  id: string,
  savedAt: number,
  reason: DraftSnapshotReason,
  build: ReturnType<typeof getSampleBuild>,
): DraftSnapshotRecord {
  return {
    id,
    savedAt,
    reason,
    game: build.game,
    buildName: build.name,
    classId: build.classId,
    ascendancyId: build.ascendancyId,
    level: build.level,
    allocatedCount: countBuildAllocatedPassives(build),
    itemCount: countBuildItems(build),
    fingerprint: `fp-${id}`,
    build,
  };
}

function makeSampleSnapshots(): DraftSnapshotRecord[] {
  const poe1Build = {
    ...getSampleBuild('poe1'),
    name: 'Shadow',
    level: 94,
  };
  const poe2Build = {
    ...getSampleBuild('poe2'),
    name: 'New PoE 2 Build',
    level: 88,
  };
  const baseTs = Date.UTC(2026, 4, 10, 12, 30, 0);
  return [
    makeDraftRecord('snap-older', baseTs - 120_000, 'periodic', poe2Build),
    makeDraftRecord('snap-newest', baseTs, 'before-reload', poe1Build),
    makeDraftRecord('snap-autosave', baseTs - 30_000, 'autosave', poe1Build),
    makeDraftRecord('snap-replace', baseTs - 60_000, 'before-replace', poe2Build),
    makeDraftRecord('snap-manual', baseTs - 90_000, 'manual', poe1Build),
  ];
}

function makeSampleSavedRecords(): SavedBuildRecord[] {
  const poe1Build = getSampleBuild('poe1');
  return [
    {
      id: 'saved-1',
      name: 'Saved Arc Build',
      game: 'poe1',
      classId: poe1Build.classId,
      ascendancyId: poe1Build.ascendancyId,
      level: poe1Build.level,
      dps: 123_456,
      life: 4_500,
      energyShield: 1_200,
      updatedAt: Date.UTC(2026, 4, 10, 11, 0, 0),
      build: poe1Build,
    },
  ];
}

beforeEach(() => {
  store.setState({
    ...initialState,
    locale: 'zh-CN',
    autosaveStatus: 'saved',
    lastAutosavedAt: Date.UTC(2026, 4, 10, 12, 34, 56),
    autosaveError: null,
    autosaveSnapshotCount: 3,
  });
});

afterEach(() => {
  store.setState(initialState, true);
});

describe('Draft recovery pure label helpers across zh-CN, zh-TW, and en', () => {
  it('localizes all 5 snapshot reason badges accurately with zero cross-locale leaks', () => {
    const expected: Record<DraftSnapshotReason, Record<Locale, string>> = {
      autosave: { 'zh-CN': '自动保存', 'zh-TW': '自動儲存', en: 'Auto-save' },
      periodic: { 'zh-CN': '定时备份', 'zh-TW': '定時備份', en: 'Periodic' },
      'before-replace': { 'zh-CN': '切换前备份', 'zh-TW': '切換前備份', en: 'Before switch' },
      'before-reload': { 'zh-CN': '刷新前备份', 'zh-TW': '重整前備份', en: 'Before reload' },
      manual: { 'zh-CN': '手动快照', 'zh-TW': '手動快照', en: 'Snapshot' },
    };

    for (const reason of ALL_REASONS) {
      for (const locale of ALL_LOCALES) {
        const label = formatDraftSnapshotReasonLabel(reason, locale);
        expect(label).toBe(expected[reason][locale]);
        if (locale === 'en') {
          expect(label).not.toMatch(/[\u4e00-\u9fff]/);
        } else {
          expect(label).not.toMatch(/[A-Za-z]/);
        }
      }
    }
  });

  it('localizes autosave status pills and tooltips for normal and storage-warning states', () => {
    const normalStatuses: AutosaveStatus[] = ['idle', 'saved'];
    const warningStatuses: AutosaveStatus[] = ['fallback-idb', 'error'];

    for (const status of normalStatuses) {
      expect(isAutosaveStorageWarning(status)).toBe(false);
      expect(isDraftStorageWarningStatus(status)).toBe(false);
      expect(formatAutosaveStatusLabel(status, 'zh-CN')).toBe('已自动保存');
      expect(formatAutosaveStatusLabel(status, 'zh-TW')).toBe('已自動儲存');
      expect(formatAutosaveStatusLabel(status, 'en')).toBe('Auto-saved');
    }

    for (const status of warningStatuses) {
      expect(isAutosaveStorageWarning(status)).toBe(true);
      expect(isDraftStorageWarningStatus(status)).toBe(true);
      expect(formatAutosaveStatusLabel(status, 'zh-CN')).toBe('草稿备份中');
      expect(formatAutosaveStatusLabel(status, 'zh-TW')).toBe('草稿備份中');
      expect(formatAutosaveStatusLabel(status, 'en')).toBe('Draft Backup');
    }

    const ts = Date.UTC(2026, 4, 10, 8, 9, 10);
    const tipCn = formatAutosaveStatusTooltip({
      status: 'saved',
      lastAutosavedAt: ts,
      snapshotCount: 4,
      locale: 'zh-CN',
    });
    expect(tipCn).toContain('本地草稿快照 4 份');
    expect(tipCn).toContain('点击查看或恢复');

    const tipTw = formatAutosaveStatusTooltip({
      status: 'saved',
      lastAutosavedAt: ts,
      snapshotCount: 4,
      locale: 'zh-TW',
    });
    expect(tipTw).toContain('本地草稿快照 4 份');
    expect(tipTw).toContain('點擊查看或還原');

    const tipEn = formatAutosaveStatusTooltip({
      status: 'saved',
      lastAutosavedAt: ts,
      snapshotCount: 1,
      locale: 'en',
    });
    expect(tipEn).toContain('1 local draft snapshot');
    expect(tipEn).not.toMatch(/[\u4e00-\u9fff]/);

    const warnCn = formatAutosaveStatusTooltip({
      status: 'fallback-idb',
      lastAutosavedAt: ts,
      snapshotCount: 2,
      locale: 'zh-CN',
    });
    expect(warnCn).toContain('localStorage 空间不足或受限，已自动改用本地数据库备份，请及时导出或清理空间');

    const warnEn = formatAutosaveStatusTooltip({
      status: 'error',
      lastAutosavedAt: ts,
      snapshotCount: 2,
      locale: 'en',
    });
    expect(warnEn).toContain('localStorage');
    expect(warnEn).not.toMatch(/[\u4e00-\u9fff]/);
  });

  it('counts passives/items and formats localized build display names cleanly', () => {
    const sample = getSampleBuild('poe1');
    expect(countBuildAllocatedPassives(sample)).toBeGreaterThanOrEqual(
      sample.tree.allocatedNodeIds.length,
    );
    expect(countBuildItems(sample)).toBe(Object.keys(sample.items).length);

    expect(formatDraftPassiveCount(42, 'zh-CN')).toBe('42 点天赋');
    expect(formatDraftPassiveCount(42, 'zh-TW')).toBe('42 點天賦');
    expect(formatDraftPassiveCount(42, 'en')).toBe('42 passives');

    expect(formatDraftItemCount(7, 'zh-CN')).toBe('7 件装备');
    expect(formatDraftItemCount(7, 'zh-TW')).toBe('7 件裝備');
    expect(formatDraftItemCount(7, 'en')).toBe('7 items');

    expect(formatBuildDisplayName({ name: 'New PoE 2 Build', classId: 'Sorceress', game: 'poe2' }, 'zh-CN')).toBe('新建 PoE 2 构筑');
    expect(formatBuildDisplayName({ name: 'New PoE 2 Build', classId: 'Sorceress', game: 'poe2' }, 'zh-TW')).toBe('新建 PoE 2 構築');
    expect(formatBuildDisplayName({ name: 'New PoE 2 Build', classId: 'Sorceress', game: 'poe2' }, 'en')).toBe('New PoE 2 Build');

    for (const locale of ALL_LOCALES) {
      const notice = formatDraftStorageWarningNotice(locale);
      if (locale === 'en') {
        expect(notice).not.toMatch(/[\u4e00-\u9fff]/);
      } else {
        expect(notice).toContain('localStorage');
      }
    }
  });
});

describe('BuildLibraryModal SSR in saved and drafts modes across zh-CN, zh-TW, and en', () => {
  it.each(ALL_LOCALES)('renders saved mode cleanly in %s with 2-tab header and zero cross-locale leaks', (locale) => {
    store.setState({ locale, autosaveStatus: 'saved' });
    const html = renderToStaticMarkup(
      createElement(BuildLibraryModal, {
        open: true,
        onClose: () => {},
        initialTab: 'saved',
        initialSavedRecords: makeSampleSavedRecords(),
        initialDraftSnapshots: makeSampleSnapshots(),
      }),
    );
    const text = stripHtmlTags(html);

    expect(html).toContain('data-testid="library-tab-saved"');
    expect(html).toContain('data-testid="library-tab-drafts"');
    expect(html).not.toContain('data-testid="draft-restore-btn"');

    if (locale === 'zh-CN') {
      expect(text).toContain('已保存构筑 (1)');
      expect(text).toContain('自动保存草稿 (5)');
      expect(text).toContain('保存当前 BD');
      expect(text).toContain('加载');
      expect(text).not.toContain('Saved Builds');
      expect(text).not.toContain('Auto-Saved Drafts');
      expect(text).not.toContain('已儲存流派');
    } else if (locale === 'zh-TW') {
      expect(text).toContain('已儲存流派 (1)');
      expect(text).toContain('自動儲存草稿 (5)');
      expect(text).toContain('儲存目前 BD');
      expect(text).toContain('載入');
      expect(text).not.toContain('Saved Builds');
      expect(text).not.toContain('已保存构筑');
      expect(text).not.toContain('自动保存草稿');
    } else {
      expect(text).toContain('Saved Builds (1)');
      expect(text).toContain('Auto-Saved Drafts (5)');
      expect(text).toContain('Save Current');
      expect(text).toContain('Load');
      expect(text).not.toMatch(/[\u4e00-\u9fff]/);
    }
  });

  it.each(ALL_LOCALES)(
    'renders drafts mode in %s with reason badges, restore buttons, newest-first ordering, and zero cross-locale leaks',
    (locale) => {
      store.setState({ locale, autosaveStatus: 'saved', autosaveError: null });
      const html = renderToStaticMarkup(
        createElement(BuildLibraryModal, {
          open: true,
          onClose: () => {},
          initialTab: 'drafts',
          initialSavedRecords: makeSampleSavedRecords(),
          initialDraftSnapshots: makeSampleSnapshots(),
        }),
      );
      const text = stripHtmlTags(html);

      expect(html).toContain('data-testid="library-tab-drafts"');
      expect(html).toContain('data-testid="draft-backup-now-btn"');
      expect(html).toContain('data-testid="draft-clear-all-btn"');
      expect(html).toContain('data-testid="draft-restore-btn"');
      expect(html).toContain('data-testid="draft-delete-btn"');
      expect(html).not.toContain('data-testid="draft-storage-warning-banner"');

      // Verify all 5 reason badges appear in newest-first order
      const renderedReasonBadges = Array.from(
        html.matchAll(/data-testid="draft-reason-badge"[^>]*>([^<]+)</g),
        (match) => match[1],
      );
      expect(renderedReasonBadges).toEqual([
        formatDraftSnapshotReasonLabel('before-reload', locale),
        formatDraftSnapshotReasonLabel('autosave', locale),
        formatDraftSnapshotReasonLabel('before-replace', locale),
        formatDraftSnapshotReasonLabel('manual', locale),
        formatDraftSnapshotReasonLabel('periodic', locale),
      ]);

      if (locale === 'zh-CN') {
        expect(text).toContain('立即备份当前草稿');
        expect(text).toContain('清空草稿记录');
        expect(text).toContain('恢复');
        expect(text).toContain('点天赋');
        expect(text).toContain('件装备');
        expect(text).not.toContain('Backup Now');
        expect(text).not.toContain('Clear Drafts');
        expect(text).not.toContain('Restore');
        expect(text).not.toContain('點天賦');
        expect(text).not.toContain('件裝備');
        expect(text).not.toContain('還原');
      } else if (locale === 'zh-TW') {
        expect(text).toContain('立即備份目前草稿');
        expect(text).toContain('清空草稿紀錄');
        expect(text).toContain('還原');
        expect(text).toContain('點天賦');
        expect(text).toContain('件裝備');
        expect(text).not.toContain('Backup Now');
        expect(text).not.toContain('Clear Drafts');
        expect(text).not.toContain('Restore');
        expect(text).not.toContain('立即备份当前草稿');
        expect(text).not.toContain('清空草稿记录');
        expect(text).not.toContain('点天赋');
        expect(text).not.toContain('件装备');
      } else {
        expect(text).toContain('Backup Now');
        expect(text).toContain('Clear Drafts');
        expect(text).toContain('Restore');
        expect(text).toContain('passives');
        expect(text).toContain('items');
        expect(text).not.toMatch(/[\u4e00-\u9fff]/);
      }
    },
  );

  it.each(['fallback-idb', 'error'] as const)(
    'shows localized storage-warning banner in drafts mode when autosaveStatus is %s',
    (status) => {
      for (const locale of ALL_LOCALES) {
        store.setState({
          locale,
          autosaveStatus: status,
          autosaveError: 'QuotaExceededError',
        });
        const html = renderToStaticMarkup(
          createElement(BuildLibraryModal, {
            open: true,
            onClose: () => {},
            initialTab: 'drafts',
            initialDraftSnapshots: [],
          }),
        );
        const text = stripHtmlTags(html);
        expect(html).toContain('data-testid="draft-storage-warning-banner"');
        expect(text).toContain(formatDraftStorageWarningNotice(locale));
        if (locale === 'en') {
          expect(text).not.toMatch(/[\u4e00-\u9fff]/);
        }
      }
    },
  );
});

describe('TopBar autosave status pill, lazy modal ErrorBoundary wrapping & share URL guard', () => {
  it.each(ALL_LOCALES)('renders TopBar autosave-status-btn in %s for saved and fallback states', (locale) => {
    store.setState({
      locale,
      autosaveStatus: 'saved',
      lastAutosavedAt: Date.UTC(2026, 4, 10, 12, 0, 0),
      autosaveSnapshotCount: 5,
    });
    const savedHtml = renderToStaticMarkup(createElement(TopBar));
    expect(savedHtml).toContain('data-testid="autosave-status-btn"');
    expect(savedHtml).toContain('data-autosave-status="saved"');
    expect(savedHtml).toContain(formatAutosaveStatusLabel('saved', locale));

    store.setState({
      locale,
      autosaveStatus: 'fallback-idb',
      autosaveError: 'QuotaExceededError',
      autosaveSnapshotCount: 2,
    });
    const warnHtml = renderToStaticMarkup(createElement(TopBar));
    expect(warnHtml).toContain('data-testid="autosave-status-btn"');
    expect(warnHtml).toContain('data-autosave-status="fallback-idb"');
    expect(warnHtml).toContain(formatAutosaveStatusLabel('fallback-idb', locale));
  });

  it('wraps all 4 lazy modals in TopBar inside ErrorBoundary and marks copied share URL as imported', () => {
    const topBarSrc = fs.readFileSync(
      path.resolve(__dirname, '../components/TopBar.tsx'),
      'utf8',
    );

    // Share URL guard right after replaceState
    expect(topBarSrc).toContain('window.history.replaceState(null, \'\', nextHash);');
    expect(topBarSrc).toContain(
      'markUrlImported(computeUrlImportSignature(window.location.search, nextHash));',
    );

    // All 4 lazy modals wrapped in ErrorBoundary
    for (const modalName of [
      'BuildLibraryModal',
      'FeedbackModal',
      'UpdateNotesModal',
      'BuildCardModal',
    ]) {
      const pattern = new RegExp(
        `<ErrorBoundary[\\s\\S]{0,600}<Suspense[\\s\\S]{0,120}<${modalName}`,
      );
      expect(topBarSrc).toMatch(pattern);
    }
  });
});

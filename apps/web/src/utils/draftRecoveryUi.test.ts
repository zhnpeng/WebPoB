import fs from 'node:fs';
import path from 'node:path';
import { createElement, type ReactElement } from 'react';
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
  isAutosaveStorageError,
  isAutosaveStorageWarning,
} from '../components/TopBar';
import { ErrorBoundary, type ErrorBoundaryProps } from '../components/ErrorBoundary';
import {
  StaleAssetChunkError,
  formatStaleAssetBannerMessage,
  getStaleAssetFlushState,
  notifyStaleAssetDetected,
  registerDraftFlushHook,
  resetStaleAssetRecoveryForTest,
  type StaleAssetFlushState,
} from './lazyWithRetry';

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
    autosaveIdbConfirmed: true,
    autosaveTabSessionOk: true,
  });
});

afterEach(() => {
  resetStaleAssetRecoveryForTest();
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

  it('localizes autosave status pills and tooltips distinctly for idle, saved, fallback-idb, and error states', () => {
    expect(isAutosaveStorageWarning('idle')).toBe(false);
    expect(isAutosaveStorageWarning('saved')).toBe(false);
    expect(isAutosaveStorageWarning('fallback-idb')).toBe(true);
    expect(isAutosaveStorageWarning('error')).toBe(true);

    expect(isAutosaveStorageError('idle')).toBe(false);
    expect(isAutosaveStorageError('saved')).toBe(false);
    expect(isAutosaveStorageError('fallback-idb')).toBe(false);
    expect(isAutosaveStorageError('error')).toBe(true);

    expect(isDraftStorageWarningStatus('idle')).toBe(false);
    expect(isDraftStorageWarningStatus('saved')).toBe(false);
    expect(isDraftStorageWarningStatus('fallback-idb')).toBe(true);
    expect(isDraftStorageWarningStatus('error')).toBe(true);

    // L1: idle state uses neutral "auto-saves on edit" label, NOT "Auto-saved"
    expect(formatAutosaveStatusLabel('idle', 'zh-CN')).toBe('编辑后自动保存');
    expect(formatAutosaveStatusLabel('idle', 'zh-TW')).toBe('編輯後自動儲存');
    expect(formatAutosaveStatusLabel('idle', 'en')).toBe('Auto-saves on edit');

    // saved state
    expect(formatAutosaveStatusLabel('saved', 'zh-CN')).toBe('已自动保存');
    expect(formatAutosaveStatusLabel('saved', 'zh-TW')).toBe('已自動儲存');
    expect(formatAutosaveStatusLabel('saved', 'en')).toBe('Auto-saved');

    // fallback-idb state
    expect(formatAutosaveStatusLabel('fallback-idb', 'zh-CN')).toBe('草稿备份中');
    expect(formatAutosaveStatusLabel('fallback-idb', 'zh-TW')).toBe('草稿備份中');
    expect(formatAutosaveStatusLabel('fallback-idb', 'en')).toBe('Draft Backup');

    // H7: error state uses explicit "Save Failed" label
    expect(formatAutosaveStatusLabel('error', 'zh-CN')).toBe('保存失败');
    expect(formatAutosaveStatusLabel('error', 'zh-TW')).toBe('儲存失敗');
    expect(formatAutosaveStatusLabel('error', 'en')).toBe('Save Failed');

    const ts = Date.UTC(2026, 4, 10, 8, 9, 10);

    // L1: idle tooltips
    for (const locale of ALL_LOCALES) {
      const idleTip = formatAutosaveStatusTooltip({
        status: 'idle',
        snapshotCount: 2,
        locale,
      });
      if (locale === 'zh-CN') {
        expect(idleTip).toContain('编辑构筑后将自动保存');
        expect(idleTip).toContain('本地草稿快照 2 份');
        expect(idleTip).not.toContain('已自动保存');
      } else if (locale === 'zh-TW') {
        expect(idleTip).toContain('編輯構築後將自動儲存');
        expect(idleTip).toContain('本地草稿快照 2 份');
        expect(idleTip).not.toContain('已自動儲存');
      } else {
        expect(idleTip).toContain('Changes will auto-save on edit');
        expect(idleTip).toContain('2 local draft snapshots');
        expect(idleTip).not.toMatch(/[\u4e00-\u9fff]/);
      }
    }

    // saved tooltips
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

    // fallback-idb: IDB confirmed vs tab-session-pending distinction across all 3 locales
    for (const locale of ALL_LOCALES) {
      const confirmedTip = formatAutosaveStatusTooltip({
        status: 'fallback-idb',
        lastAutosavedAt: ts,
        snapshotCount: 2,
        idbConfirmed: true,
        tabSessionOk: true,
        locale,
      });
      const pendingTip = formatAutosaveStatusTooltip({
        status: 'fallback-idb',
        lastAutosavedAt: ts,
        snapshotCount: 2,
        idbConfirmed: false,
        tabSessionOk: true,
        locale,
      });
      expect(pendingTip).not.toBe(confirmedTip);
      if (locale === 'zh-CN') {
        expect(confirmedTip).toContain('已改用本地数据库备份');
        expect(pendingTip).toContain('标签页会话');
        expect(pendingTip).toContain('正在尝试本地数据库备份');
      } else if (locale === 'zh-TW') {
        expect(confirmedTip).toContain('已改用本地資料庫備份');
        expect(pendingTip).toContain('分頁工作階段');
        expect(pendingTip).toContain('正在嘗試本地資料庫備份');
      } else {
        expect(confirmedTip).toContain('backed up to local database');
        expect(pendingTip).toContain('tab session');
        expect(pendingTip).toContain('pending');
        expect(confirmedTip).not.toMatch(/[\u4e00-\u9fff]/);
        expect(pendingTip).not.toMatch(/[\u4e00-\u9fff]/);
      }
    }

    // H7: error tooltip MUST NEVER claim local database backup succeeded
    for (const locale of ALL_LOCALES) {
      const errTip = formatAutosaveStatusTooltip({
        status: 'error',
        lastAutosavedAt: ts,
        snapshotCount: 2,
        locale,
      });
      expect(errTip).not.toContain('已自动改用本地数据库备份');
      expect(errTip).not.toContain('已改用本地数据库备份');
      expect(errTip).not.toContain('已改用本地資料庫備份');
      expect(errTip).not.toContain('automatically backed up to local database');
      expect(errTip).not.toContain('backed up to local database');
      if (locale === 'zh-CN') {
        expect(errTip).toContain('未能可靠保存');
        expect(errTip).toContain('PoB 分享码');
      } else if (locale === 'zh-TW') {
        expect(errTip).toContain('未能可靠儲存');
        expect(errTip).toContain('PoB 分享碼');
      } else {
        expect(errTip).toContain('could not be durably saved');
        expect(errTip).toContain('export your PoB code');
        expect(errTip).not.toMatch(/[\u4e00-\u9fff]/);
      }
    }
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
      const defaultNotice = formatDraftStorageWarningNotice(locale);
      const pendingNotice = formatDraftStorageWarningNotice(locale, 'fallback-idb', {
        idbConfirmed: false,
        tabSessionOk: true,
      });
      const errorNotice = formatDraftStorageWarningNotice(locale, 'error');
      expect(pendingNotice).not.toBe(defaultNotice);
      expect(errorNotice).not.toBe(defaultNotice);
      expect(errorNotice).not.toContain('已自动改用本地数据库备份');
      expect(errorNotice).not.toContain('automatically backed up to the local database');
      if (locale === 'en') {
        expect(defaultNotice).not.toMatch(/[\u4e00-\u9fff]/);
        expect(pendingNotice).not.toMatch(/[\u4e00-\u9fff]/);
        expect(errorNotice).not.toMatch(/[\u4e00-\u9fff]/);
      } else {
        expect(defaultNotice).toContain('localStorage');
        expect(pendingNotice).toContain('localStorage');
      }
    }
  });

  it('localizes stale-asset banner messages honestly for flushing, confirmed, failed, and idle states', () => {
    const states = ['idle', 'flushing', 'confirmed', 'failed'] as const;
    for (const locale of ALL_LOCALES) {
      const messages = states.map((s) => formatStaleAssetBannerMessage(s, locale));
      // All 4 states produce distinct messages
      expect(new Set(messages).size).toBe(4);
      if (locale === 'en') {
        for (const msg of messages) {
          expect(msg).not.toMatch(/[\u4e00-\u9fff]/);
        }
      }
      const failedMsg = formatStaleAssetBannerMessage('failed', locale);
      if (locale === 'zh-CN') {
        expect(failedMsg).toContain('未能确认草稿已保存');
      } else if (locale === 'zh-TW') {
        expect(failedMsg).toContain('未能確認草稿已儲存');
      } else {
        expect(failedMsg).toContain('could not be confirmed saved');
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
    'shows distinct localized warning/error banner in drafts mode when autosaveStatus is %s',
    (status) => {
      for (const locale of ALL_LOCALES) {
        store.setState({
          locale,
          autosaveStatus: status,
          autosaveError: 'QuotaExceededError',
          autosaveIdbConfirmed: status === 'fallback-idb',
          autosaveTabSessionOk: status === 'fallback-idb',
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
        expect(text).toContain(
          formatDraftStorageWarningNotice(locale, status, {
            idbConfirmed: status === 'fallback-idb',
            tabSessionOk: status === 'fallback-idb',
          }),
        );
        if (status === 'error') {
          expect(html).toContain('border-rose-500/50');
          expect(html).toContain('bg-rose-500/15');
          expect(text).not.toContain('已自动改用本地数据库备份');
          expect(text).not.toContain('automatically backed up to the local database');
        } else {
          expect(html).toContain('border-amber-500/45');
          expect(html).toContain('bg-amber-500/15');
        }
        if (locale === 'en') {
          expect(text).not.toMatch(/[\u4e00-\u9fff]/);
        }
      }
    },
  );

  it.each(ALL_LOCALES)(
    'distinguishes fallback-idb with pending IDB (tabSessionOk=true, idbConfirmed=false) in BuildLibraryModal for %s',
    (locale) => {
      store.setState({
        locale,
        autosaveStatus: 'fallback-idb',
        autosaveError: 'QuotaExceededError',
        autosaveIdbConfirmed: false,
        autosaveTabSessionOk: true,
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
      expect(text).toContain(
        formatDraftStorageWarningNotice(locale, 'fallback-idb', {
          idbConfirmed: false,
          tabSessionOk: true,
        }),
      );
      if (locale === 'en') {
        expect(text).not.toMatch(/[\u4e00-\u9fff]/);
      }
    },
  );

  it.each(ALL_LOCALES)(
    'renders legacy/corrupted saved build records in %s with non-finite numeric fields without throwing',
    (locale) => {
      store.setState({ locale, autosaveStatus: 'saved' });
      const corruptedRecord: SavedBuildRecord = {
        ...makeSampleSavedRecords()[0]!,
        id: 'saved-corrupted',
        name: 'Legacy Corrupted Build',
        level: Number.NaN,
        dps: undefined as unknown as number,
        life: Number.POSITIVE_INFINITY,
        energyShield: undefined as unknown as number,
        updatedAt: Number.NaN,
      };
      const html = renderToStaticMarkup(
        createElement(BuildLibraryModal, {
          open: true,
          onClose: () => {},
          initialTab: 'saved',
          initialSavedRecords: [corruptedRecord],
          initialDraftSnapshots: [],
        }),
      );
      const text = stripHtmlTags(html);
      expect(text).toContain('Legacy Corrupted Build');
      expect(text).toContain('Lv.1');
      expect(text).toContain('0 DPS');
      if (locale === 'en') {
        expect(text).toContain('0 Life');
        expect(text).not.toMatch(/[\u4e00-\u9fff]/);
      } else {
        expect(text).toContain('0 生命');
      }
    },
  );
});

describe('TopBar autosave status pill, lazy modal ErrorBoundary wrapping & share URL guard', () => {
  it.each(ALL_LOCALES)(
    'renders TopBar autosave-status-btn in %s for idle, saved, fallback-idb, and error states with honest styling',
    (locale) => {
      // L1: idle state renders neutral label & neutral zinc dot (NOT emerald green dot and NOT "Auto-saved")
      store.setState({
        locale,
        autosaveStatus: 'idle',
        lastAutosavedAt: null,
        autosaveSnapshotCount: 0,
      });
      const idleHtml = renderToStaticMarkup(createElement(TopBar));
      const idleBtnMatch = idleHtml.match(/<button[^>]*data-testid="autosave-status-btn"[\s\S]*?<\/button>/);
      expect(idleBtnMatch).not.toBeNull();
      const idleBtnHtml = idleBtnMatch![0];
      expect(idleBtnHtml).toContain('data-autosave-status="idle"');
      expect(idleBtnHtml).toContain(formatAutosaveStatusLabel('idle', locale));
      expect(idleBtnHtml).toContain('bg-zinc-400/70');
      expect(idleBtnHtml).not.toContain('bg-emerald-400');
      expect(idleBtnHtml).not.toContain(formatAutosaveStatusLabel('saved', locale));

      // saved state renders emerald green dot
      store.setState({
        locale,
        autosaveStatus: 'saved',
        lastAutosavedAt: Date.UTC(2026, 4, 10, 12, 0, 0),
        autosaveSnapshotCount: 5,
      });
      const savedHtml = renderToStaticMarkup(createElement(TopBar));
      const savedBtnMatch = savedHtml.match(/<button[^>]*data-testid="autosave-status-btn"[\s\S]*?<\/button>/);
      expect(savedBtnMatch).not.toBeNull();
      expect(savedBtnMatch![0]).toContain('data-autosave-status="saved"');
      expect(savedBtnMatch![0]).toContain('bg-emerald-400');
      expect(savedBtnMatch![0]).toContain(formatAutosaveStatusLabel('saved', locale));

      // fallback-idb renders amber styling
      store.setState({
        locale,
        autosaveStatus: 'fallback-idb',
        autosaveError: 'QuotaExceededError',
        autosaveSnapshotCount: 2,
        autosaveIdbConfirmed: true,
        autosaveTabSessionOk: true,
      });
      const warnHtml = renderToStaticMarkup(createElement(TopBar));
      const warnBtnMatch = warnHtml.match(/<button[^>]*data-testid="autosave-status-btn"[\s\S]*?<\/button>/);
      expect(warnBtnMatch).not.toBeNull();
      expect(warnBtnMatch![0]).toContain('data-autosave-status="fallback-idb"');
      expect(warnBtnMatch![0]).toContain('text-amber-200');
      expect(warnBtnMatch![0]).toContain(formatAutosaveStatusLabel('fallback-idb', locale));

      // H7: error renders rose styling, "Save Failed" label, and NEVER claims local DB backup
      store.setState({
        locale,
        autosaveStatus: 'error',
        autosaveError: 'StorageUnavailable',
        autosaveSnapshotCount: 0,
        autosaveIdbConfirmed: false,
        autosaveTabSessionOk: false,
      });
      const errHtml = renderToStaticMarkup(createElement(TopBar));
      const errGroupMatch = errHtml.match(/data-testid="topbar-save-group"[\s\S]*?data-testid="autosave-status-btn"[\s\S]*?<\/button>/);
      expect(errGroupMatch).not.toBeNull();
      expect(errGroupMatch![0]).toContain('data-autosave-status="error"');
      expect(errGroupMatch![0]).toContain('text-rose-200');
      expect(errGroupMatch![0]).toContain('border-rose-500/50');
      expect(errGroupMatch![0]).toContain('bg-rose-500/15');
      expect(errGroupMatch![0]).toContain(formatAutosaveStatusLabel('error', locale));
      expect(errGroupMatch![0]).not.toContain('已自动改用本地数据库备份');
      expect(errGroupMatch![0]).not.toContain('automatically backed up to local database');
    },
  );

  it('wraps all 4 lazy modals in TopBar inside ErrorBoundary, marks copied share URL, and wires App URL cleanup & recovery banner', () => {
    const topBarSrc = fs.readFileSync(
      path.resolve(__dirname, '../components/TopBar.tsx'),
      'utf8',
    );
    const appSrc = fs.readFileSync(
      path.resolve(__dirname, '../App.tsx'),
      'utf8',
    );
    const modalSrc = fs.readFileSync(
      path.resolve(__dirname, '../components/BuildLibraryModal.tsx'),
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

    // H3 + R1#7: App binds markUrlImported to imported.id and strips consumed import params at all 4 sites
    const markAndStripMatches = appSrc.match(
      /markUrlImported\(urlImportSig,\s*imported\.id\);\s*stripConsumedImportUrlParams\(\);/g,
    );
    expect(markAndStripMatches?.length).toBe(4);

    // H1: Non-destructive recoverable IDB draft banner & buttons present in App
    expect(appSrc).toContain('data-testid="recoverable-idb-draft-banner"');
    expect(appSrc).toContain('data-testid="recoverable-draft-restore-btn"');
    expect(appSrc).toContain('data-testid="recoverable-draft-dismiss-btn"');

    // H6: BuildLibraryModal locks all restore buttons while any restore is in progress
    expect(modalSrc).toContain('disabled={restoringDraftId !== null}');

    // R1#11: BuildLibraryModal captures click-time mutation/epoch guard BEFORE ensureOfficialDataLoaded,
    // invalidates in-flight restore on close/unmount, and handles backup-failed vs stale aborts
    const handleRestoreMatch = modalSrc.match(
      /const handleRestoreDraft = async \(snap: DraftSnapshotRecord\) => \{[\s\S]*?\n  \};/,
    );
    expect(handleRestoreMatch).not.toBeNull();
    const handleRestoreBody = handleRestoreMatch![0];
    const seqCaptureIdx = handleRestoreBody.indexOf(
      'expectedMutationSeq = startState.getBuildMutationSeq()',
    );
    const epochCaptureIdx = handleRestoreBody.indexOf(
      'expectedSessionEpoch = startState.buildSessionEpoch',
    );
    const ensureLoadIdx = handleRestoreBody.indexOf('await ensureOfficialDataLoaded(');
    expect(seqCaptureIdx).toBeGreaterThan(-1);
    expect(epochCaptureIdx).toBeGreaterThan(-1);
    expect(ensureLoadIdx).toBeGreaterThan(seqCaptureIdx);
    expect(ensureLoadIdx).toBeGreaterThan(epochCaptureIdx);
    expect(handleRestoreBody).toContain('restoreDraftFromSnapshot(snap.build, {');
    expect(handleRestoreBody).toContain('expectedMutationSeq,');
    expect(handleRestoreBody).toContain('expectedSessionEpoch,');
    expect(handleRestoreBody).toContain('isCancelled,');
    expect(handleRestoreBody).toContain("res.reason === 'backup-failed'");
    expect(handleRestoreBody).toContain("tone: 'error'");
    expect(handleRestoreBody).toContain('if (res?.ok && !isCancelled())');
    expect(handleRestoreBody).toContain('if (restoreTicketRef.current === ticket)');
    expect(modalSrc).toContain('const openRef = useRef(open);');
    expect(modalSrc).toContain('const restoreTicketRef = useRef(0);');
    expect(modalSrc).toMatch(
      /if\s*\(!open\)\s*\{\s*restoreTicketRef\.current\s*\+=\s*1;\s*setRestoringDraftId\(null\);/,
    );
    expect(modalSrc).toMatch(
      /openRef\.current\s*=\s*false;\s*restoreTicketRef\.current\s*\+=\s*1;/,
    );

    // R2-M2: BuildLibraryModal handleLoad captures click-time mutation/epoch guard BEFORE ensureOfficialDataLoaded,
    // invalidates loadTicketRef on close/unmount, disables all Load buttons while loading, and awaits replaceBuild
    expect(modalSrc).toContain('const loadTicketRef = useRef(0);');
    expect(modalSrc).toContain('disabled={loadingBuildId !== null}');
    expect(modalSrc).toMatch(
      /if\s*\(!open\)\s*\{[\s\S]*?loadTicketRef\.current\s*\+=\s*1;\s*setLoadingBuildId\(null\);/,
    );
    expect(modalSrc).toMatch(
      /openRef\.current\s*=\s*false;[\s\S]*?loadTicketRef\.current\s*\+=\s*1;/,
    );
    const handleLoadMatch = modalSrc.match(
      /const handleLoad = async \(rec: SavedBuildRecord\) => \{[\s\S]*?\n  \};/,
    );
    expect(handleLoadMatch).not.toBeNull();
    const handleLoadBody = handleLoadMatch![0];
    const loadSeqIdx = handleLoadBody.indexOf(
      'expectedMutationSeq = startState.getBuildMutationSeq()',
    );
    const loadEpochIdx = handleLoadBody.indexOf(
      'expectedSessionEpoch = startState.buildSessionEpoch',
    );
    const loadEnsureIdx = handleLoadBody.indexOf('await ensureOfficialDataLoaded(');
    expect(loadSeqIdx).toBeGreaterThan(-1);
    expect(loadEpochIdx).toBeGreaterThan(-1);
    expect(loadEnsureIdx).toBeGreaterThan(loadSeqIdx);
    expect(loadEnsureIdx).toBeGreaterThan(loadEpochIdx);
    expect(handleLoadBody).toContain('await replaceBuild(rec.build, {');
    expect(handleLoadBody).toContain('expectedMutationSeq,');
    expect(handleLoadBody).toContain('expectedSessionEpoch,');
    expect(handleLoadBody).toContain('isCancelled,');
    expect(handleLoadBody).toContain('if (isCancelled()) return;');
    expect(handleLoadBody).toContain("tone: 'warning'");
    expect(handleLoadBody).toContain('if (loadTicketRef.current === ticket)');
  });
});

function renderErrorBoundaryView(
  props: Omit<ErrorBoundaryProps, 'children'>,
  error: Error,
  extraState?: {
    staleFlushState?: StaleAssetFlushState;
    saveFailedBeforeRefresh?: boolean;
  },
): string {
  const instance = new ErrorBoundary({ ...props, children: null });
  instance.state = {
    ...instance.state,
    error,
    ...extraState,
  };
  return renderToStaticMarkup(instance.render() as ReactElement);
}

describe('ErrorBoundary trilingual honesty across flushing, confirmed, and failed/error states (R1#13)', () => {
  it.each(ALL_LOCALES)(
    'renders stale-update ErrorBoundary honestly in %s for flushing, confirmed, and failed states with zero false saved claims on failure',
    async (locale) => {
      // 1. flushing (pending async flush hook)
      resetStaleAssetRecoveryForTest();
      let resolvePending!: (ok: boolean) => void;
      const unsubPending = registerDraftFlushHook(
        () => new Promise<boolean>((resolve) => { resolvePending = resolve; }),
      );
      try {
        notifyStaleAssetDetected();
        expect(getStaleAssetFlushState()).toBe('flushing');
        const flushingHtml = renderErrorBoundaryView(
          { scope: 'panel', locale },
          new StaleAssetChunkError(),
        );
        const flushingText = stripHtmlTags(flushingHtml);
        expect(flushingHtml).toContain('data-testid="error-boundary-stale-update"');
        expect(flushingText).toContain(formatStaleAssetBannerMessage('flushing', locale));
        expect(flushingText).not.toContain('已安全保存在本地');
        expect(flushingText).not.toContain('已安全儲存在本地');
        expect(flushingText).not.toContain('safely saved locally');
        expect(flushingText).not.toContain('automatically saved');
        if (locale === 'en') {
          expect(flushingText).not.toMatch(/[\u4e00-\u9fff]/);
        }
        resolvePending(true);
      } finally {
        unsubPending();
      }

      // 2. confirmed
      resetStaleAssetRecoveryForTest();
      const unsubConfirmed = registerDraftFlushHook(() => Promise.resolve(true));
      try {
        notifyStaleAssetDetected();
        await vi.waitFor(() => {
          expect(getStaleAssetFlushState()).toBe('confirmed');
        });
        const confirmedHtml = renderErrorBoundaryView(
          { scope: 'panel', locale },
          new StaleAssetChunkError(),
        );
        const confirmedText = stripHtmlTags(confirmedHtml);
        expect(confirmedHtml).toContain('data-testid="error-boundary-stale-update"');
        expect(confirmedText).toContain(formatStaleAssetBannerMessage('confirmed', locale));
        if (locale === 'zh-CN') {
          expect(confirmedText).toContain('已安全保存在本地');
        } else if (locale === 'zh-TW') {
          expect(confirmedText).toContain('已安全儲存在本地');
        } else {
          expect(confirmedText).toContain('safely saved locally');
          expect(confirmedText).not.toMatch(/[\u4e00-\u9fff]/);
        }
      } finally {
        unsubConfirmed();
      }

      // 3. failed — MUST NEVER claim draft is saved
      resetStaleAssetRecoveryForTest();
      const unsubFailed = registerDraftFlushHook(() => Promise.resolve(false));
      try {
        notifyStaleAssetDetected();
        await vi.waitFor(() => {
          expect(getStaleAssetFlushState()).toBe('failed');
        });
        const failedHtml = renderErrorBoundaryView(
          { scope: 'panel', locale },
          new StaleAssetChunkError(),
        );
        const failedText = stripHtmlTags(failedHtml);
        expect(failedHtml).toContain('data-testid="error-boundary-stale-update"');
        expect(failedText).toContain(formatStaleAssetBannerMessage('failed', locale));
        expect(failedText).not.toContain('已安全保存');
        expect(failedText).not.toContain('已自动保存');
        expect(failedText).not.toContain('已安全儲存');
        expect(failedText).not.toContain('已自動儲存');
        expect(failedText).not.toContain('safely saved');
        expect(failedText).not.toContain('automatically saved');
        expect(failedText).not.toContain('is saved');
        if (locale === 'zh-CN') {
          expect(failedText).toContain('未能确认草稿已保存');
          expect(failedText).toContain('导出 PoB 分享码');
        } else if (locale === 'zh-TW') {
          expect(failedText).toContain('未能確認草稿已儲存');
          expect(failedText).toContain('匯出 PoB 分享碼');
        } else {
          expect(failedText).toContain('could not be confirmed saved');
          expect(failedText).toContain('export your PoB code');
          expect(failedText).not.toMatch(/[\u4e00-\u9fff]/);
        }
      } finally {
        unsubFailed();
      }
    },
  );

  it.each(ALL_LOCALES)(
    'renders general crash ErrorBoundary honestly in %s for flushing/idle, confirmed, and failed/error states with zero false saved claims',
    (locale) => {
      const crashErr = new Error('Synthetic render failure');

      // 1. flushing / idle (neither saved nor failed) — must NOT claim backed up/saved
      store.setState({ locale, autosaveStatus: 'idle' });
      const flushingHtml = renderErrorBoundaryView(
        { scope: 'panel', locale, activeTab: 'tree' },
        crashErr,
        { staleFlushState: 'flushing' },
      );
      const flushingText = stripHtmlTags(flushingHtml);
      expect(flushingHtml).toContain('data-testid="error-boundary-panel"');
      expect(flushingText).not.toContain('已自动备份');
      expect(flushingText).not.toContain('已自動備份');
      expect(flushingText).not.toContain('automatically backed up');
      if (locale === 'zh-CN') {
        expect(flushingText).toContain('当前构筑尚未产生新修改');
      } else if (locale === 'zh-TW') {
        expect(flushingText).toContain('目前構築尚未產生新修改');
      } else {
        expect(flushingText).toContain('No new unsaved edits');
        expect(flushingText).not.toMatch(/[\u4e00-\u9fff]/);
      }

      // 2. confirmed (autosaveStatus === 'saved')
      store.setState({ locale, autosaveStatus: 'saved' });
      const confirmedHtml = renderErrorBoundaryView(
        { scope: 'panel', locale, activeTab: 'tree' },
        crashErr,
        { staleFlushState: 'confirmed' },
      );
      const confirmedText = stripHtmlTags(confirmedHtml);
      if (locale === 'zh-CN') {
        expect(confirmedText).toContain('当前构筑草稿已自动备份在本地');
      } else if (locale === 'zh-TW') {
        expect(confirmedText).toContain('目前構築草稿已自動備份在本地');
      } else {
        expect(confirmedText).toContain('automatically backed up locally');
        expect(confirmedText).not.toMatch(/[\u4e00-\u9fff]/);
      }

      // 3. error (autosaveStatus === 'error') & failed (staleFlushState === 'failed') — MUST NEVER claim saved/backed up
      for (const mode of ['autosave-error', 'stale-failed'] as const) {
        store.setState({
          locale,
          autosaveStatus: mode === 'autosave-error' ? 'error' : 'saved',
        });
        const failedHtml = renderErrorBoundaryView(
          { scope: 'root', locale, activeTab: 'items' },
          crashErr,
          { staleFlushState: mode === 'stale-failed' ? 'failed' : 'idle' },
        );
        const failedText = stripHtmlTags(failedHtml);
        expect(failedHtml).toContain('data-testid="error-boundary-root"');
        expect(failedText).not.toContain('已自动备份');
        expect(failedText).not.toContain('已自動備份');
        expect(failedText).not.toContain('已自动保存');
        expect(failedText).not.toContain('已自動儲存');
        expect(failedText).not.toContain('automatically backed up');
        expect(failedText).not.toContain('automatically saved');
        expect(failedText).not.toContain('safely saved');
        if (locale === 'zh-CN') {
          expect(failedText).toContain('未能确认构筑草稿已保存');
          expect(failedText).toContain('导出 PoB 分享码');
        } else if (locale === 'zh-TW') {
          expect(failedText).toContain('未能確認構築草稿已儲存');
          expect(failedText).toContain('匯出 PoB 分享碼');
        } else {
          expect(failedText).toContain('could not be confirmed saved');
          expect(failedText).toContain('export your PoB code');
          expect(failedText).not.toMatch(/[\u4e00-\u9fff]/);
        }
      }
    },
  );
});

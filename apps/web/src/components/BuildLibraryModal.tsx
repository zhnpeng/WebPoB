import { localizeText, uiText } from '@webpob/i18n';
import { getClassesForGame } from '@webpob/data';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Copy,
  Download,
  FolderOpen,
  History,
  RotateCcw,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { Build, GameId, Locale } from '@webpob/core';
import { useWebPobStore } from '../store/useWebPobStore';
import {
  deleteSavedBuild,
  exportLibraryJson,
  importLibraryJson,
  listSavedBuilds,
  saveBuildRecord,
  type SavedBuildRecord,
} from '../storage/buildLibrary';
import {
  clearDraftSnapshots,
  deleteDraftSnapshot,
  listDraftSnapshots,
  type AutosaveStatus,
  type DraftSnapshotReason,
  type DraftSnapshotRecord,
} from '../storage/draftAutosave';
import { formatDefaultBuildName } from '../utils/buildDisplayLabels';

export type BuildLibraryModalTab = 'saved' | 'drafts';

export interface BuildLibraryModalProps {
  open: boolean;
  onClose: () => void;
  initialTab?: BuildLibraryModalTab;
  /** Optional initial snapshots for deterministic SSR/unit tests. */
  initialDraftSnapshots?: DraftSnapshotRecord[];
  /** Optional initial saved build records for deterministic SSR/unit tests. */
  initialSavedRecords?: SavedBuildRecord[];
}

function formatLibraryGameBadge(game: GameId): string {
  return game === 'poe2' ? 'PoE 2' : 'PoE 1';
}

function formatLibraryClassAscLabel(
  game: GameId,
  classId: string,
  ascendancyId: string | undefined,
  locale: Locale,
): string {
  const classDef = getClassesForGame(game).find((c) => c.id === classId);
  const ascDef =
    ascendancyId && ascendancyId !== 'None'
      ? classDef?.ascendancies.find((a) => a.id === ascendancyId)
      : undefined;
  if (ascDef) return localizeText(ascDef.name, locale);
  if (ascendancyId && ascendancyId !== 'None') return ascendancyId;
  return classDef ? localizeText(classDef.name, locale) : classId;
}

export function formatBuildDisplayName(
  build: Pick<Build, 'name' | 'classId' | 'game'>,
  locale: Locale,
): string {
  return formatDefaultBuildName(build.name, build.classId, build.game, locale);
}

export function formatDraftSnapshotReasonLabel(
  reason: DraftSnapshotReason,
  locale: Locale,
): string {
  switch (reason) {
    case 'autosave':
      return uiText(locale, '自动保存', 'Auto-save', '自動儲存');
    case 'periodic':
      return uiText(locale, '定时备份', 'Periodic', '定時備份');
    case 'before-replace':
      return uiText(locale, '切换前备份', 'Before switch', '切換前備份');
    case 'before-reload':
      return uiText(locale, '刷新前备份', 'Before reload', '重整前備份');
    case 'manual':
      return uiText(locale, '手动快照', 'Snapshot', '手動快照');
  }
}

function getDraftReasonBadgeClass(reason: DraftSnapshotReason): string {
  switch (reason) {
    case 'autosave':
      return 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30';
    case 'periodic':
      return 'bg-sky-500/15 text-sky-300 border border-sky-500/30';
    case 'before-replace':
      return 'bg-amber-500/15 text-amber-300 border border-amber-500/30';
    case 'before-reload':
      return 'bg-violet-500/15 text-violet-300 border border-violet-500/30';
    case 'manual':
      return 'bg-cyan-500/15 text-cyan-200 border border-cyan-500/35';
  }
}

export function countBuildAllocatedPassives(build: Build): number {
  const tree = build.tree;
  if (!tree) return 0;
  const unique = new Set<number>();
  for (const id of tree.allocatedNodeIds ?? []) unique.add(id);
  for (const id of tree.weaponSet1NodeIds ?? []) unique.add(id);
  for (const id of tree.weaponSet2NodeIds ?? []) unique.add(id);
  for (const id of tree.weaponSet3NodeIds ?? []) unique.add(id);
  for (const id of tree.clusterNodeIds ?? []) unique.add(id);
  return unique.size;
}

export function countBuildItems(build: Build): number {
  return build.items ? Object.keys(build.items).length : 0;
}

export function formatDraftPassiveCount(count: number, locale: Locale): string {
  return uiText(locale, `${count} 点天赋`, `${count} passives`, `${count} 點天賦`);
}

export function formatDraftItemCount(count: number, locale: Locale): string {
  return uiText(locale, `${count} 件装备`, `${count} items`, `${count} 件裝備`);
}

export function isDraftStorageWarningStatus(status: AutosaveStatus | undefined): boolean {
  return status === 'fallback-idb' || status === 'error';
}

export function formatDraftStorageWarningNotice(locale: Locale): string {
  return uiText(
    locale,
    'localStorage 空间不足或受限，已自动改用本地数据库备份草稿，请及时导出构筑码或清理空间。',
    'localStorage is full or restricted; drafts are automatically backed up to the local database. Please export your PoB code or free up browser space.',
    'localStorage 空間不足或受限，已自動改用本地資料庫備份草稿，請及時匯出流派代碼或清理空間。',
  );
}

export function BuildLibraryModal({
  open,
  onClose,
  initialTab = 'saved',
  initialDraftSnapshots,
  initialSavedRecords,
}: BuildLibraryModalProps) {
  const {
    locale,
    build,
    calc,
    replaceBuild,
    ensureOfficialDataLoaded,
    autosaveStatus,
    autosaveError,
    flushDraftNow,
    restoreDraftFromSnapshot,
    refreshAutosaveSnapshotCount,
  } = useWebPobStore();
  const [activeView, setActiveView] = useState<BuildLibraryModalTab>(initialTab ?? 'saved');
  const [records, setRecords] = useState<SavedBuildRecord[]>(() => initialSavedRecords ?? []);
  const [drafts, setDrafts] = useState<DraftSnapshotRecord[]>(() => initialDraftSnapshots ?? []);
  const [filter, setFilter] = useState<'all' | GameId>('all');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [backingUpDraft, setBackingUpDraft] = useState(false);
  const [restoringDraftId, setRestoringDraftId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const prevOpenRef = useRef(open);

  const refresh = useCallback(async () => {
    const list = await listSavedBuilds();
    setRecords(list);
  }, []);

  const refreshDrafts = useCallback(async () => {
    const list = await listDraftSnapshots();
    setDrafts(list);
  }, []);

  useEffect(() => {
    if (open && !prevOpenRef.current) {
      setActiveView(initialTab ?? 'saved');
    }
    prevOpenRef.current = open;
    if (open) {
      void refresh();
      void refreshDrafts();
      setStatusMsg(null);
    }
  }, [open, initialTab, refresh, refreshDrafts]);

  const sortedDrafts = useMemo(
    () => [...drafts].sort((a, b) => b.savedAt - a.savedAt),
    [drafts],
  );

  if (!open) return null;

  const storageWarning = isDraftStorageWarningStatus(autosaveStatus);

  const handleSaveCurrent = async (asNewCopy = false) => {
    const id = asNewCopy
      ? `saved_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
      : build.id.startsWith('sample-')
        ? `saved_${Date.now()}`
        : build.id;
    const savedBuild = {
      ...build,
      id,
      name: asNewCopy ? `${build.name} (${uiText(locale, '副本', 'Copy', '副本')})` : build.name,
    };
    await saveBuildRecord({
      id,
      name: savedBuild.name,
      game: savedBuild.game,
      classId: savedBuild.classId,
      ascendancyId: savedBuild.ascendancyId,
      level: savedBuild.level,
      dps: Math.round(calc.offence.totalDps),
      life: calc.defence.life,
      energyShield: calc.defence.energyShield,
      updatedAt: Date.now(),
      build: savedBuild,
    });
    await refresh();
    setStatusMsg(
      uiText(
        locale,
        `已保存「${savedBuild.name}」到本地 BD 库`,
        `Saved "${savedBuild.name}" to local build library`,
        `已儲存「${savedBuild.name}」到本地 BD 庫`,
      ),
    );
  };

  const handleLoad = async (rec: SavedBuildRecord) => {
    await ensureOfficialDataLoaded(rec.game);
    replaceBuild(rec.build);
    onClose();
  };

  const handleDelete = async (id: string) => {
    await deleteSavedBuild(id);
    await refresh();
  };

  const handleExportBackup = async () => {
    const json = await exportLibraryJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `webpob-library-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg(
      uiText(
        locale,
        `已导出 ${records.length} 套 BD 备份 (.json)`,
        `Exported ${records.length} builds backup (.json)`,
        `已匯出 ${records.length} 套 BD 備份 (.json)`,
      ),
    );
  };

  const handleImportBackup = async (file: File) => {
    try {
      const text = await file.text();
      const count = await importLibraryJson(text);
      await refresh();
      setStatusMsg(
        uiText(
          locale,
          `已从备份文件导入 ${count} 套 BD`,
          `Imported ${count} builds from backup file`,
          `已從備份檔案匯入 ${count} 套 BD`,
        ),
      );
    } catch {
      setStatusMsg(
        uiText(
          locale,
          '导入失败：备份 JSON 格式无效',
          'Import failed: invalid backup JSON format',
          '匯入失敗：備份 JSON 格式無效',
        ),
      );
    }
  };

  const handleBackupDraftNow = async () => {
    setBackingUpDraft(true);
    try {
      await Promise.resolve(flushDraftNow('manual'));
      await refreshDrafts();
      await Promise.resolve(refreshAutosaveSnapshotCount());
      setStatusMsg(
        uiText(
          locale,
          '已立即备份当前构筑草稿',
          'Created a manual draft snapshot of the current build',
          '已立即備份目前流派草稿',
        ),
      );
    } finally {
      setBackingUpDraft(false);
    }
  };

  const handleClearDrafts = async () => {
    await clearDraftSnapshots();
    await refreshDrafts();
    await Promise.resolve(refreshAutosaveSnapshotCount());
    setStatusMsg(
      uiText(
        locale,
        '已清空自动保存草稿记录',
        'Cleared auto-saved draft snapshots',
        '已清空自動儲存草稿紀錄',
      ),
    );
  };

  const handleRestoreDraft = async (snap: DraftSnapshotRecord) => {
    setRestoringDraftId(snap.id);
    try {
      await ensureOfficialDataLoaded(snap.build.game, snap.build.tree.treeVersion);
      await Promise.resolve(restoreDraftFromSnapshot(snap.build));
      onClose();
    } finally {
      setRestoringDraftId(null);
    }
  };

  const handleDeleteDraft = async (id: string) => {
    await deleteDraftSnapshot(id);
    await refreshDrafts();
    await Promise.resolve(refreshAutosaveSnapshotCount());
  };

  const filtered = filter === 'all' ? records : records.filter((r) => r.game === filter);

  return (
    <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-2 sm:p-4">
      <div className="pob-panel rounded-lg w-full max-w-2xl max-h-[85vh] flex flex-col border-amber-500/40 shadow-2xl overflow-hidden min-w-0">
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#252b3d] flex items-center justify-between gap-2 bg-[#121622]">
          <div className="flex items-center gap-2 text-amber-200 font-bold text-sm min-w-0">
            {activeView === 'drafts' ? (
              <History className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <FolderOpen className="w-4 h-4 text-amber-400 shrink-0" />
            )}
            <span className="truncate">
              {uiText(locale, '本地 BD 库', 'Local Build Library', '本地 BD 庫')}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={uiText(locale, '关闭', 'Close', '關閉')}
            className="text-zinc-400 hover:text-zinc-200 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 2-Tab Switcher: Saved Builds vs Auto-Saved Drafts */}
        <div className="px-4 py-2 border-b border-[#252b3d] bg-[#0d1019] grid grid-cols-2 gap-1.5 text-xs">
          <button
            type="button"
            data-testid="library-tab-saved"
            aria-pressed={activeView === 'saved'}
            onClick={() => {
              setActiveView('saved');
              setStatusMsg(null);
            }}
            className={`flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded font-semibold transition cursor-pointer min-w-0 ${
              activeView === 'saved'
                ? 'bg-amber-500/20 text-amber-200 border border-amber-500/45'
                : 'text-zinc-400 hover:text-zinc-200 bg-[#141825] border border-transparent hover:border-[#2a3147]'
            }`}
          >
            <FolderOpen className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">
              {uiText(
                locale,
                `已保存构筑 (${records.length})`,
                `Saved Builds (${records.length})`,
                `已儲存流派 (${records.length})`,
              )}
            </span>
          </button>
          <button
            type="button"
            data-testid="library-tab-drafts"
            aria-pressed={activeView === 'drafts'}
            onClick={() => {
              setActiveView('drafts');
              setStatusMsg(null);
            }}
            className={`flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded font-semibold transition cursor-pointer min-w-0 ${
              activeView === 'drafts'
                ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/45'
                : 'text-zinc-400 hover:text-zinc-200 bg-[#141825] border border-transparent hover:border-[#2a3147]'
            }`}
          >
            <History className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">
              {uiText(
                locale,
                `自动保存草稿 (${drafts.length})`,
                `Auto-Saved Drafts (${drafts.length})`,
                `自動儲存草稿 (${drafts.length})`,
              )}
            </span>
          </button>
        </div>

        {statusMsg && (
          <div className="px-4 py-1.5 bg-emerald-950/40 border-b border-emerald-500/30 text-[11px] text-emerald-300">
            {statusMsg}
          </div>
        )}

        {activeView === 'saved' ? (
          <>
            {/* Save Current Bar */}
            <div className="px-4 py-3 border-b border-[#252b3d] bg-[#0e111a] flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-zinc-200 truncate">
                  {formatBuildDisplayName(build, locale)}
                </div>
                <div className="text-[11px] text-zinc-400 font-mono">
                  {formatLibraryGameBadge(build.game)} · Lv.{build.level}{' '}
                  {formatLibraryClassAscLabel(build.game, build.classId, build.ascendancyId, locale)}{' '}
                  · {Math.round(calc.offence.totalDps).toLocaleString()} DPS
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleSaveCurrent(false)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-500/40 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  {uiText(locale, '保存当前 BD', 'Save Current', '儲存目前 BD')}
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveCurrent(true)}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs text-zinc-300 bg-[#1a1f2e] hover:bg-[#242b3f] border border-[#2c3348] cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  {uiText(locale, '另存副本', 'Save Copy', '另存副本')}
                </button>
              </div>
            </div>

            {/* Filter Tabs & Backup Actions */}
            <div className="px-4 pt-2.5 pb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5">
                {(['all', 'poe1', 'poe2'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setFilter(tab)}
                    className={`px-2.5 py-1 rounded font-semibold cursor-pointer ${
                      filter === tab
                        ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                        : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                    }`}
                  >
                    {tab === 'all'
                      ? uiText(locale, '全部', 'All', '全部')
                      : tab === 'poe1'
                        ? 'PoE 1'
                        : 'PoE 2'}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleImportBackup(f);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => void handleExportBackup()}
                  className="flex items-center gap-1 px-2 py-1 rounded text-[11px] text-sky-200 bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  {uiText(locale, '导出备份', 'Export JSON', '匯出備份')}
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex items-center gap-1 px-2 py-1 rounded text-[11px] text-emerald-200 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 cursor-pointer"
                >
                  <Upload className="w-3 h-3" />
                  {uiText(locale, '导入备份', 'Import JSON', '匯入備份')}
                </button>
              </div>
            </div>

            {/* Saved Builds List */}
            <div className="flex-1 overflow-y-auto px-4 pb-4 space-y-2">
              {filtered.length === 0 ? (
                <div className="py-10 text-center text-xs text-zinc-500">
                  {uiText(
                    locale,
                    '暂无已保存的 BD，点击上方「保存当前 BD」即可离线保存。',
                    'No saved builds yet. Click "Save Current" above to store builds offline.',
                    '暫無已儲存的 BD，點擊上方「儲存目前 BD」即可離線儲存。',
                  )}
                </div>
              ) : (
                filtered.map((rec) => (
                  <div
                    key={rec.id}
                    className="rounded-md bg-[#111521] border border-[#252c40] px-3 py-2.5 flex items-center justify-between gap-3 hover:border-amber-500/40 transition"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
                            rec.game === 'poe1'
                              ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                              : 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                          }`}
                        >
                          {formatLibraryGameBadge(rec.game)}
                        </span>
                        <span className="text-xs font-semibold text-zinc-100 truncate">
                          {rec.name}
                        </span>
                      </div>
                      <div className="text-[11px] text-zinc-400 font-mono mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
                        <span>
                          Lv.{rec.level}{' '}
                          {formatLibraryClassAscLabel(rec.game, rec.classId, rec.ascendancyId, locale)}
                        </span>
                        <span className="text-amber-300">{rec.dps.toLocaleString()} DPS</span>
                        <span className="text-rose-300">
                          {rec.life.toLocaleString()} {uiText(locale, '生命', 'Life', '生命')}
                        </span>
                        {rec.energyShield > 0 && (
                          <span className="text-sky-300">
                            {rec.energyShield.toLocaleString()} {uiText(locale, '护盾', 'ES', '護盾')}
                          </span>
                        )}
                        <span className="text-zinc-500">
                          {new Date(rec.updatedAt).toLocaleString(locale)}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleLoad(rec)}
                        className="px-2.5 py-1 rounded text-xs font-semibold bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-500/40 cursor-pointer"
                      >
                        {uiText(locale, '加载', 'Load', '載入')}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(rec.id)}
                        className="p-1.5 rounded text-zinc-500 hover:text-rose-400 hover:bg-rose-950/30 cursor-pointer"
                        title={uiText(locale, '删除', 'Delete', '刪除')}
                        aria-label={uiText(locale, '删除', 'Delete', '刪除')}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </>
        ) : (
          <>
            {/* Auto-Saved Drafts Header & Actions */}
            <div className="px-4 py-3 border-b border-[#252b3d] bg-[#0e111a] space-y-2.5">
              <p className="text-[11px] leading-relaxed text-zinc-400 break-words">
                {uiText(
                  locale,
                  '编辑构筑时会自动在本地保存草稿快照（防抖保存 + 每 60 秒定时备份 + 切换构筑或更新刷新前自动留档），与「已保存构筑」完全独立，互不覆盖。',
                  'Local draft snapshots are saved automatically while editing (debounced + every 60s + before switching builds or reloading for updates), completely independent from your manual Saved Builds.',
                  '編輯流派時會自動在本地儲存草稿快照（防抖儲存 + 每 60 秒定時備份 + 切換流派或更新重整前自動留檔），與「已儲存流派」完全獨立，互不覆蓋。',
                )}
              </p>

              {storageWarning && (
                <div
                  data-testid="draft-storage-warning-banner"
                  role="alert"
                  title={autosaveError ?? undefined}
                  className="rounded-md border border-amber-500/45 bg-amber-500/15 px-3 py-2 flex items-start gap-2 text-[11px] text-amber-200"
                >
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-300 shrink-0 mt-0.5" aria-hidden="true" />
                  <span className="leading-relaxed break-words">
                    {formatDraftStorageWarningNotice(locale)}
                  </span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  data-testid="draft-backup-now-btn"
                  disabled={backingUpDraft}
                  onClick={() => void handleBackupDraftNow()}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-emerald-500/20 hover:bg-emerald-500/30 disabled:opacity-50 text-emerald-200 border border-emerald-500/40 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{uiText(locale, '立即备份当前草稿', 'Backup Now', '立即備份目前草稿')}</span>
                </button>

                {sortedDrafts.length > 0 && (
                  <button
                    type="button"
                    data-testid="draft-clear-all-btn"
                    onClick={() => void handleClearDrafts()}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded text-xs text-zinc-400 hover:text-rose-300 bg-[#1a1f2e] hover:bg-rose-950/30 border border-[#2c3348] hover:border-rose-500/40 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{uiText(locale, '清空草稿记录', 'Clear Drafts', '清空草稿紀錄')}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Draft Snapshots List */}
            <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2">
              {sortedDrafts.length === 0 ? (
                <div className="py-10 text-center text-xs text-zinc-500">
                  {uiText(
                    locale,
                    '暂无自动保存草稿。编辑构筑时会自动生成本地恢复快照，或点击上方「立即备份当前草稿」手动创建。',
                    'No auto-saved drafts yet. Recovery snapshots are created automatically while editing, or click "Backup Now" above.',
                    '暫無自動儲存草稿。編輯流派時會自動產生本地還原快照，或點擊上方「立即備份目前草稿」手動建立。',
                  )}
                </div>
              ) : (
                sortedDrafts.map((snap) => {
                  const passiveCount = countBuildAllocatedPassives(snap.build);
                  const itemCount = countBuildItems(snap.build);
                  return (
                    <div
                      key={snap.id}
                      data-testid="draft-snapshot-row"
                      className="rounded-md bg-[#111521] border border-[#252c40] px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 hover:border-emerald-500/40 transition min-w-0"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <span
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
                              snap.build.game === 'poe1'
                                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                                : 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                            }`}
                          >
                            {formatLibraryGameBadge(snap.build.game)}
                          </span>
                          <span
                            data-testid="draft-reason-badge"
                            className={`text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0 ${getDraftReasonBadgeClass(snap.reason)}`}
                          >
                            {formatDraftSnapshotReasonLabel(snap.reason, locale)}
                          </span>
                          <span className="text-xs font-semibold text-zinc-100 truncate min-w-0">
                            {formatBuildDisplayName(snap.build, locale)}
                          </span>
                        </div>
                        <div className="text-[11px] text-zinc-400 font-mono mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
                          <span>
                            Lv.{snap.build.level}{' '}
                            {formatLibraryClassAscLabel(
                              snap.build.game,
                              snap.build.classId,
                              snap.build.ascendancyId,
                              locale,
                            )}
                          </span>
                          <span className="text-emerald-300">
                            {formatDraftPassiveCount(passiveCount, locale)}
                          </span>
                          <span className="text-sky-300">
                            {formatDraftItemCount(itemCount, locale)}
                          </span>
                          <span className="text-zinc-500">
                            {new Date(snap.savedAt).toLocaleString(locale)}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center justify-end gap-1.5 shrink-0">
                        <button
                          type="button"
                          data-testid="draft-restore-btn"
                          disabled={restoringDraftId === snap.id}
                          onClick={() => void handleRestoreDraft(snap)}
                          className="flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold bg-emerald-500/20 hover:bg-emerald-500/30 disabled:opacity-50 text-emerald-200 border border-emerald-500/40 cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3 shrink-0" aria-hidden="true" />
                          <span>{uiText(locale, '恢复', 'Restore', '還原')}</span>
                        </button>
                        <button
                          type="button"
                          data-testid="draft-delete-btn"
                          onClick={() => void handleDeleteDraft(snap.id)}
                          className="p-1.5 rounded text-zinc-500 hover:text-rose-400 hover:bg-rose-950/30 cursor-pointer"
                          title={uiText(locale, '删除此草稿快照', 'Delete draft snapshot', '刪除此草稿快照')}
                          aria-label={uiText(locale, '删除此草稿快照', 'Delete draft snapshot', '刪除此草稿快照')}
                        >
                          <X className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

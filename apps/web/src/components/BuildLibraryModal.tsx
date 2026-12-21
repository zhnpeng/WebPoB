import { localizeText, uiText } from '@webpob/i18n';
import { getClassesForGame } from '@webpob/data';
import { type DragEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  FolderOpen,
  History,
  Loader2,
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
  importLibraryJsonDetailed,
  listSavedBuilds,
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
import { encodeBuildToPobCode } from '@webpob/codec';
import {
  collectFilesFromDataTransfer, collectFilesFromFileList,
  getStoragePersistenceInfo, importFilesBatch, markBackupCompleted, parseSingleBuildFileForActiveLoad, shouldShowBackupReminder,
  type BatchFileImportSummary, type BatchFileImportProgress, type ImportInputFile,
} from '../utils/buildFileIo';
import { formatDefaultBuildName } from '../utils/buildDisplayLabels';

export type BuildLibraryModalTab = 'saved' | 'drafts';

export interface BuildLibraryModalProps {
  open: boolean;
  onClose: () => void;
  initialTab?: BuildLibraryModalTab;
  highlightBuildId?: string | null;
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
  return classDef ? localizeText(classDef.name, locale) : uiText(locale, '未知职业', 'Unknown Class', '未知職業');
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

export function formatSnapshotTime(ts: unknown, locale: Locale): string {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) {
    return '';
  }
  try {
    const date = new Date(ts);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString(locale);
  } catch {
    return '';
  }
}

export function formatLibraryLoadError(rawError: string, locale: Locale): string {
  const trimmed = typeof rawError === 'string' ? rawError.trim() : '';
  if (/^(切换失败|切換失敗|Switch cancelled)/i.test(trimmed)) {
    return uiText(
      locale,
      '切换失败：无法备份当前构筑，已保留您的编辑，请先导出 PoB 分享码。',
      'Switch cancelled: unable to back up your current build. Your edits are preserved — please export your PoB code first.',
      '切換失敗：無法備份目前流派，已保留您的編輯，請先匯出 PoB 分享碼。',
    );
  }
  if (/quota|storage.*full|exceeded/i.test(trimmed)) {
    return uiText(
      locale,
      '加载已取消：浏览器本地存储空间已满，无法先备份当前构筑，请先导出 PoB 分享码。',
      'Load cancelled: browser storage quota is full, so your current build could not be backed up first. Please export your PoB code.',
      '載入已取消：瀏覽器本地儲存空間已滿，無法先備份目前流派，請先匯出 PoB 分享碼。',
    );
  }
  return uiText(
    locale,
    '加载已取消：浏览器本地存储受限或已满，无法先备份当前构筑，请先导出 PoB 分享码。',
    'Load cancelled: browser storage is restricted or full, so your current build could not be backed up first. Please export your PoB code.',
    '載入已取消：瀏覽器本地儲存受限或已滿，無法先備份目前流派，請先匯出 PoB 分享碼。',
  );
}

export interface BackupDraftFlushLike {
  ok?: boolean;
  durable?: boolean;
  idbDurable?: boolean;
  storage?: 'idb' | 'localStorage' | 'sessionStorage' | 'memory' | 'none';
}

export function formatBackupDraftStatusNotice(
  res: BackupDraftFlushLike | null | undefined,
  locale: Locale,
): { tone: 'success' | 'warning' | 'error'; text: string } {
  const idbDurable =
    typeof res?.idbDurable === 'boolean' ? res.idbDurable : res?.storage === 'idb';
  if (idbDurable) {
    return {
      tone: 'success',
      text: uiText(
        locale,
        '已立即备份当前构筑草稿',
        'Created a manual draft snapshot of the current build',
        '已立即備份目前流派草稿',
      ),
    };
  }
  if (res?.storage === 'localStorage' || res?.storage === 'sessionStorage') {
    return {
      tone: 'warning',
      text: uiText(
        locale,
        '本地数据库暂不可用，当前仅写入浏览器临时缓存，草稿历史未能可靠保存，请导出 PoB 分享码备份。',
        'Local database is unavailable; saved only to temporary browser cache storage without durable draft history. Please export your PoB code as a backup.',
        '本地資料庫暫不可用，目前僅寫入瀏覽器暫存快取，草稿歷史未能可靠儲存，請匯出 PoB 分享碼備份。',
      ),
    };
  }
  if (res?.storage === 'memory') {
    return {
      tone: 'warning',
      text: uiText(
        locale,
        '本地数据库暂不可用，仅生成临时内存快照，刷新后将丢失，请导出 PoB 分享码备份',
        'Local database is unavailable; created a temporary in-memory snapshot that will be lost on reload. Please export your PoB code as a backup.',
        '本地資料庫暫不可用，僅建立暫時記憶體快照，重新整理後將遺失，請匯出 PoB 分享碼備份',
      ),
    };
  }
  return {
    tone: 'error',
    text: uiText(
      locale,
      '备份失败：浏览器本地存储不可用或已满，请导出 PoB 分享码备份',
      'Backup failed: browser storage is unavailable or full. Please export your PoB code as a backup.',
      '備份失敗：瀏覽器本地儲存無法寫入或已滿，請匯出 PoB 分享碼備份',
    ),
  };
}

export function isDraftStorageWarningStatus(status: AutosaveStatus | undefined): boolean {
  return status === 'fallback-idb' || status === 'error';
}

export function formatDraftStorageWarningNotice(
  locale: Locale,
  status?: AutosaveStatus,
  opts?: { idbConfirmed?: boolean; tabSessionOk?: boolean },
): string {
  if (status === 'error') {
    return uiText(
      locale,
      '浏览器本地存储受限或已满（含本地数据库写入失败），当前修改仅暂存在内存中，刷新或关闭页面可能丢失，请立即导出 PoB 分享码备份！',
      'Browser storage is blocked or full (including local database failure). Current edits exist only in memory and may be lost on reload — please export your PoB code immediately!',
      '瀏覽器本地儲存受限或已滿（含本地資料庫寫入失敗），目前修改僅暫存在記憶體中，重新整理或關閉頁面可能遺失，請立即匯出 PoB 分享碼備份！',
    );
  }
  if (opts?.idbConfirmed === false && opts?.tabSessionOk) {
    return uiText(
      locale,
      'localStorage 空间不足或受限，当前仅保存在标签页会话中，本地数据库备份尚未确认，请及时导出 PoB 分享码备份。',
      'localStorage is full or restricted; currently saved only in this tab session while local database backup is unconfirmed. Please export your PoB code as a backup.',
      'localStorage 空間不足或受限，目前僅儲存在分頁工作階段中，本地資料庫備份尚未確認，請及時匯出 PoB 分享碼備份。',
    );
  }
  return uiText(
    locale,
    'localStorage 空间不足或受限，已改用本地数据库备份草稿，请及时导出构筑码或清理空间。',
    'localStorage is full or restricted; drafts are backed up to the local database. Please export your PoB code or free up browser space.',
    'localStorage 空間不足或受限，已改用本地資料庫備份草稿，請及時匯出流派代碼或清理空間。',
  );
}

export function formatBatchImportSummary(result: BatchFileImportSummary, locale: Locale): string {
  const { buildsAdded, buildsUpdated, buildsSkippedDuplicate, craftPlansAdded, craftPlansSkippedDuplicate,
    craftPricesRestored, ignoredFiles, cancelled, buildsFailed, craftPlansFailed } = result;
  const failed = buildsFailed + craftPlansFailed;
  return uiText(locale,
    `${cancelled ? '已取消' : '导入完成'} · BD 新增 ${buildsAdded}，更新 ${buildsUpdated}，跳过重复 ${buildsSkippedDuplicate} · 做装方案新增 ${craftPlansAdded}，跳过重复 ${craftPlansSkippedDuplicate} · 价格${craftPricesRestored ? '已恢复' : '未更改'} · 忽略文件 ${ignoredFiles} · 失败 ${failed}`,
    `${cancelled ? 'Cancelled' : 'Import complete'} · Builds added ${buildsAdded}, updated ${buildsUpdated}, duplicates skipped ${buildsSkippedDuplicate} · Crafting plans added ${craftPlansAdded}, duplicates skipped ${craftPlansSkippedDuplicate} · Prices ${craftPricesRestored ? 'restored' : 'unchanged'} · Files ignored ${ignoredFiles} · Failed ${failed}`,
    `${cancelled ? '已取消' : '匯入完成'} · BD 新增 ${buildsAdded}，更新 ${buildsUpdated}，略過重複 ${buildsSkippedDuplicate} · 做裝方案新增 ${craftPlansAdded}，略過重複 ${craftPlansSkippedDuplicate} · 價格${craftPricesRestored ? '已還原' : '未變更'} · 忽略檔案 ${ignoredFiles} · 失敗 ${failed}`,
  );
}

export function shouldOpenSingleFile(files: ImportInputFile[], folder: boolean): files is [ImportInputFile] {
  return !folder && files.length === 1 && !files[0]!.path?.includes('/') && /\.(xml|build|txt)$/i.test(files[0]!.name);
}

async function ensureGameData(game: GameId, treeVersion = 'latest') {
  const store = useWebPobStore.getState();
  await Promise.all([
    store.ensureOfficialDataLoaded(game, treeVersion),
    store.ensureBuildCodecDataLoaded(game),
    store.ensureSecondaryDataLoaded(game),
  ]);
}

// Both panes use the same drop handling, file pickers, cancellation and restore report.
// Only the import tab can open an individual file directly in the editor.
export function useBuildFileImport(locale: Locale, destination: 'editor' | 'library', disabled = false) {
  const editor = destination === 'editor';
  const filesRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<BatchFileImportProgress | null>(null);
  const [summary, setSummary] = useState<BatchFileImportSummary | null>(null);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  async function runImport(source: File[] | DataTransfer | SavedBuildRecord, folder = false) {
    if (disabled || controller.current) return;
    const task = new AbortController();
    controller.current = task;
    const { signal } = task;
    const store = useWebPobStore.getState();
    const guard = {
      expectedMutationSeq: store.getBuildMutationSeq(),
      expectedSessionEpoch: store.buildSessionEpoch,
      isCancelled: () => signal.aborted,
    };
    setProgress({ processed: 0, total: Array.isArray(source) ? source.length : 0, currentFile: '' });
    setMessage(null);
    setSummary(null);
    try {
      let build: Build;
      if ('build' in source) {
        build = source.build;
        await ensureGameData(build.game, build.tree.treeVersion);
      } else {
        const files = await (Array.isArray(source)
          ? collectFilesFromFileList(source, { signal })
          : collectFilesFromDataTransfer(source, { signal }));
        if (signal.aborted) return;
        if (!editor || !shouldOpenSingleFile(files, folder)) {
          const result = await importFilesBatch(files, { locale, ensureGameData, signal, onProgress: setProgress });
          setSummary(result);
          return;
        }
        build = (await parseSingleBuildFileForActiveLoad(files[0], { locale, ensureGameData })).build;
      }
      if (signal.aborted) return;
      const ok = await store.replaceBuild(build, { ...guard, autoPickBestSkill: true });
      setMessage({ ok, text: ok
        ? uiText(locale, `已载入「${build.name}」到编辑器`, `Opened “${build.name}” in the editor`, `已載入「${build.name}」到編輯器`)
        : uiText(locale, '未能载入，已保留当前编辑。', 'Could not load the build. Current edits were kept.', '無法載入，已保留目前編輯。') });
    } catch {
      setMessage({ ok: false, text: uiText(locale,
        '导入失败，请检查文件格式和浏览器存储空间。', 'Import failed. Check the file format and browser storage space.',
        '匯入失敗，請檢查檔案格式和瀏覽器儲存空間。') });
    } finally {
      controller.current = null;
      setProgress(null);
      void store.refreshSavedBuildCount();
    }
  }

  function pick(input: HTMLInputElement, folder: boolean) {
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (files.length) void runImport(files, folder);
  }

  const dropHandlers = {
    onDragOver(event: DragEvent) {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      if (!disabled && !progress) setDragging(true);
    },
    onDragLeave(event: DragEvent) {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
    },
    onDrop(event: DragEvent) {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      setDragging(false);
      void runImport(event.dataTransfer);
    },
  };
  const overlay = dragging && (
    <div className="absolute inset-0 z-10 pointer-events-none grid place-items-center rounded-lg border-2 border-dashed border-amber-400 bg-amber-950/90 text-amber-100 text-sm">
      {uiText(locale, '松开以导入文件或文件夹', 'Drop files or folders to import', '放開以匯入檔案或資料夾')}
    </div>
  );
  const buttonClass = 'inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] text-emerald-200 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 cursor-pointer disabled:opacity-50';
  const buttons = (
    <>
      <input ref={filesRef} type="file" multiple accept=".xml,.build,.zip,.json,.txt" hidden
        onChange={e => pick(e.currentTarget, false)} />
      <input ref={folderRef} type="file" multiple {...{ webkitdirectory: '' }} hidden
        onChange={e => pick(e.currentTarget, true)} />
      <button type="button" data-testid={editor ? 'import-select-files-btn' : 'library-import-files-btn'}
        disabled={disabled || !!progress} onClick={() => filesRef.current?.click()} className={buttonClass}>
        <Upload className="w-3 h-3" />
        {editor ? uiText(locale, '选择本地文件 / ZIP', 'Choose Files / ZIP', '選擇本地檔案 / ZIP')
          : uiText(locale, '导入文件 / ZIP', 'Import Files / ZIP', '匯入檔案 / ZIP')}
      </button>
      <button type="button" data-testid={editor ? 'import-select-folder-btn' : 'library-import-folder-btn'}
        disabled={disabled || !!progress} onClick={() => folderRef.current?.click()} className={buttonClass}>
        <FolderOpen className="w-3 h-3" />
        {uiText(locale, '导入 PoB 文件夹', 'Import PoB Folder', '匯入 PoB 資料夾')}
      </button>
    </>
  );
  const first = summary?.firstImportedBuild;
  const report = (
    <>
      {progress && (
        <div className="flex items-center gap-2 text-xs text-amber-200">
          <progress className="w-16 shrink-0" value={progress.total ? progress.processed : undefined} max={progress.total || 1} />
          <span className="truncate flex-1" role="status">
            {progress.total ? `${progress.processed} / ${progress.total} · ${progress.currentFile}` : uiText(locale, '正在读取…', 'Reading…', '正在讀取…')}
          </span>
          <button type="button" className="underline cursor-pointer" onClick={() => controller.current?.abort()}>
            {uiText(locale, '取消', 'Cancel', '取消')}
          </button>
        </div>
      )}
      {message && (
        <div role="status" className={`text-xs [overflow-wrap:anywhere] ${message.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{message.text}</div>
      )}
      {summary && (
        <div role="status" className={`text-xs [overflow-wrap:anywhere] ${summary.cancelled || summary.errors.length ? 'text-amber-200' : 'text-emerald-300'}`}>
          {formatBatchImportSummary(summary, locale)}
          {summary.errors.length > 0 && <div>{summary.errors.slice(0, 3).map(error => error.file).join(' · ')}</div>}
          {editor && (
            <div className="mt-1 flex flex-wrap gap-2">
              <button type="button" className="underline cursor-pointer" onClick={() => useWebPobStore.getState().openBuildLibraryModal('saved')}>
                {uiText(locale, '打开 BD 库查看', 'Open Library', '開啟 BD 庫查看')}
              </button>
              {first && (
                <button type="button" className="underline cursor-pointer truncate" onClick={() => void runImport(first)}>
                  {uiText(locale, '载入', 'Load', '載入')} · {first.name}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
  return { dropHandlers, overlay, buttons, report, busy: !!progress, summary };
}

export function BuildLibraryModal({
  open,
  onClose,
  initialTab = 'saved',
  highlightBuildId,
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
    autosaveSnapshotRevision,
    autosaveIdbConfirmed,
    autosaveTabSessionOk,
    flushDraftNow,
    saveCurrentBuildToLibrary,
    restoreDraftFromSnapshot,
    refreshAutosaveSnapshotCount,
    libraryRevision,
  } = useWebPobStore();
  const [activeView, setActiveView] = useState<BuildLibraryModalTab>(initialTab ?? 'saved');
  const [records, setRecords] = useState<SavedBuildRecord[]>(() => initialSavedRecords ?? []);
  const [drafts, setDrafts] = useState<DraftSnapshotRecord[]>(() => initialDraftSnapshots ?? []);
  const [filter, setFilter] = useState<'all' | GameId>('all');
  const [statusNotice, setStatusNotice] = useState<{
    text: string;
    tone: 'success' | 'warning' | 'error';
  } | null>(null);
  const [backingUpDraft, setBackingUpDraft] = useState(false);
  const [restoringDraftId, setRestoringDraftId] = useState<string | null>(null);
  const [loadingBuildId, setLoadingBuildId] = useState<string | null>(null);
  const [loadingSaved, setLoadingSaved] = useState(false);
  const [loadingDrafts, setLoadingDrafts] = useState(false);
  const [confirmDeleteBuildId, setConfirmDeleteBuildId] = useState<string | null>(null);
  const [confirmClearDrafts, setConfirmClearDrafts] = useState(false);
  const [persistent, setPersistent] = useState(false);
  const [reminderDismissed, setReminderDismissed] = useState(() => {
    try { return sessionStorage.getItem('webpob.backupReminderDismissed') === '1'; }
    catch { return false; }
  });
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [manualCode, setManualCode] = useState('');
  const [highlight, setHighlight] = useState(highlightBuildId);
  const highlightedRow = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const prevOpenRef = useRef(open);
  const openRef = useRef(open);
  const restoreTicketRef = useRef(0);
  const loadTicketRef = useRef(0);
  const refreshSeqRef = useRef(0);
  const refreshDraftsSeqRef = useRef(0);
  const hasInitialSavedRef = useRef((initialSavedRecords?.length ?? 0) > 0);
  const hasInitialDraftsRef = useRef((initialDraftSnapshots?.length ?? 0) > 0);
  const isBusyLoadingOrRestoring = loadingBuildId !== null || restoringDraftId !== null;

  useEffect(() => {
    if (!open) return;
    let current = true;
    void getStoragePersistenceInfo().then(info => {
      if (current) setPersistent(info.persisted === true);
    });
    return () => { current = false; };
  }, [open, libraryRevision]);

  useEffect(() => {
    if (!copiedId) return;
    const timer = window.setTimeout(() => setCopiedId(null), 1800);
    return () => window.clearTimeout(timer);
  }, [copiedId]);

  useEffect(() => {
    if (!open) return;
    setActiveView(initialTab);
    setHighlight(highlightBuildId);
    if (highlightBuildId) setFilter('all');
  }, [open, initialTab, highlightBuildId]);

  const hasHighlightedRow = !!highlight && records.some(r => r.id === highlight && (filter === 'all' || r.game === filter));
  useEffect(() => {
    if (!open || activeView !== 'saved' || !hasHighlightedRow) return;
    highlightedRow.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    const timer = window.setTimeout(() => setHighlight(null), 3000);
    return () => window.clearTimeout(timer);
  }, [open, activeView, highlight, hasHighlightedRow]);

  const refresh = useCallback(async (showSpinner = false) => {
    const seq = ++refreshSeqRef.current;
    if (showSpinner) setLoadingSaved(true);
    try {
      const list = await listSavedBuilds();
      if (!openRef.current || refreshSeqRef.current !== seq) return;
      setRecords(list);
    } finally {
      if (refreshSeqRef.current === seq) {
        setLoadingSaved(false);
      }
    }
  }, []);

  const refreshDrafts = useCallback(async (showSpinner = false) => {
    const seq = ++refreshDraftsSeqRef.current;
    if (showSpinner) setLoadingDrafts(true);
    try {
      const list = await listDraftSnapshots();
      if (!openRef.current || refreshDraftsSeqRef.current !== seq) return;
      setDrafts(list);
    } finally {
      if (refreshDraftsSeqRef.current === seq) {
        setLoadingDrafts(false);
      }
    }
  }, []);

  useEffect(() => {
    openRef.current = open;
    const justOpened = open && !prevOpenRef.current;
    if (justOpened) {
      setActiveView(initialTab ?? 'saved');
      setStatusNotice(null);
      setConfirmDeleteBuildId(null);
      setConfirmClearDrafts(false);
    }
    if (!open) {
      restoreTicketRef.current += 1;
      setRestoringDraftId(null);
      loadTicketRef.current += 1;
      setLoadingBuildId(null);
      refreshSeqRef.current += 1;
      refreshDraftsSeqRef.current += 1;
      setLoadingSaved(false);
      setLoadingDrafts(false);
      setConfirmDeleteBuildId(null);
      setConfirmClearDrafts(false);
    }
    prevOpenRef.current = open;
    if (open) {
      void refresh(justOpened && !hasInitialSavedRef.current);
      void refreshDrafts(justOpened && !hasInitialDraftsRef.current);
    }
  }, [open, initialTab, libraryRevision, autosaveSnapshotRevision, refresh, refreshDrafts]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (!isBusyLoadingOrRestoring) {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose, isBusyLoadingOrRestoring]);

  useEffect(() => {
    return () => {
      openRef.current = false;
      restoreTicketRef.current += 1;
      loadTicketRef.current += 1;
      refreshSeqRef.current += 1;
      refreshDraftsSeqRef.current += 1;
    };
  }, []);

  const sortedDrafts = useMemo(
    () => [...drafts].sort((a, b) => b.savedAt - a.savedAt),
    [drafts],
  );

  if (!open) return null;

  const storageWarning = isDraftStorageWarningStatus(autosaveStatus);
  const storageError = autosaveStatus === 'error';

  const handleSaveCurrent = async (asNewCopy = false) => {
    const res = await saveCurrentBuildToLibrary({ asNewCopy });
    await refresh();
    if (!res.ok) {
      const errText = res.error ?? '';
      const isSuperseded = /^(保存已取消|儲存已取消|Save skipped)|superseded/i.test(errText);
      setStatusNotice({
        tone: isSuperseded ? 'warning' : 'error',
        text: isSuperseded
          ? uiText(
              locale,
              '保存已取消：本地构筑库中已存在更新版本的同构筑记录，请刷新后重试。',
              'Save skipped: a newer version of this build is already saved in the library. Refresh and try again.',
              '儲存已取消：本地流派庫中已存在更新版本的同流派紀錄，請重新整理後重試。',
            )
          : uiText(
              locale,
              '保存失败：浏览器本地存储不可用或已满，请先导出 PoB 分享码备份。',
              'Save failed: browser storage is blocked or full. Please export your PoB code as a backup.',
              '儲存失敗：瀏覽器本地儲存空間無法寫入或已滿，請先匯出 PoB 分享碼備份。',
            ),
      });
      return;
    }
    setStatusNotice({
      tone: 'success',
      text: uiText(
        locale,
        `已保存「${res.record.name}」到本地 BD 库`,
        `Saved "${res.record.name}" to local build library`,
        `已儲存「${res.record.name}」到本地 BD 庫`,
      ),
    });
  };

  const handleLoad = async (rec: SavedBuildRecord) => {
    if (isBusyLoadingOrRestoring) return;
    const ticket = ++loadTicketRef.current;
    const startState = useWebPobStore.getState();
    const expectedMutationSeq = startState.getBuildMutationSeq();
    const expectedSessionEpoch = startState.buildSessionEpoch;
    const startLastManualSaveError = startState.lastManualSaveError;
    const isCancelled = () => !openRef.current || loadTicketRef.current !== ticket;
    setLoadingBuildId(rec.id);
    try {
      await ensureOfficialDataLoaded(rec.game, rec.build.tree?.treeVersion);
      if (isCancelled()) return;
      const postLoadState = useWebPobStore.getState();
      if (
        postLoadState.getBuildMutationSeq() !== expectedMutationSeq ||
        postLoadState.buildSessionEpoch !== expectedSessionEpoch
      ) {
        if (!isCancelled()) {
          setStatusNotice({
            tone: 'warning',
            text: uiText(
              locale,
              '加载已取消：加载准备期间检测到新的构筑修改，已保留您的最新编辑。',
              'Load cancelled: newer build edits were detected while preparing to load; your latest changes were kept.',
              '載入已取消：載入準備期間偵測到新的流派修改，已保留您的最新編輯。',
            ),
          });
        }
        return;
      }
      const replaced = await replaceBuild(rec.build, {
        expectedMutationSeq,
        expectedSessionEpoch,
        isCancelled,
      });
      if (isCancelled()) return;
      if (!replaced) {
        const afterState = useWebPobStore.getState();
        const hasNewSaveError =
          Boolean(afterState.lastManualSaveError) &&
          (afterState.lastManualSaveError !== startLastManualSaveError ||
            afterState.autosaveStatus === 'error');
        if (hasNewSaveError && afterState.lastManualSaveError) {
          setStatusNotice({
            tone: 'error',
            text: formatLibraryLoadError(afterState.lastManualSaveError, locale),
          });
        } else {
          setStatusNotice({
            tone: 'warning',
            text: uiText(
              locale,
              '加载已取消：加载准备期间检测到新的构筑修改，已保留您的最新编辑。',
              'Load cancelled: newer build edits were detected while preparing to load; your latest changes were kept.',
              '載入已取消：載入準備期間偵測到新的流派修改，已保留您的最新編輯。',
            ),
          });
        }
        return;
      }
      onClose();
    } finally {
      if (loadTicketRef.current === ticket) {
        setLoadingBuildId(null);
      }
    }
  };

  const handleDelete = async (id: string) => {
    const res: unknown = await deleteSavedBuild(id);
    void useWebPobStore.getState().refreshSavedBuildCount();
    const ok = res !== false;
    setConfirmDeleteBuildId(null);
    await refresh();
    if (!ok) {
      setStatusNotice({
        tone: 'error',
        text: uiText(
          locale,
          '删除失败：浏览器本地存储暂不可用，未能删除该已保存构筑。',
          'Delete failed: browser storage is unavailable; could not delete that saved build.',
          '刪除失敗：瀏覽器本地儲存暫不可用，未能刪除該已儲存流派。',
        ),
      });
    }
  };

  const exportFailed = () => setStatusNotice({
    tone: 'error',
    text: uiText(locale, '导出失败，请重试。', 'Export failed. Please try again.', '匯出失敗，請重試。'),
  });

  const handleExportBackup = async () => {
    try {
      const json = await exportLibraryJson();
      let exportedCount = records.length;
      try {
        const parsed = JSON.parse(json) as { count?: unknown; records?: unknown };
        if (typeof parsed.count === 'number' && Number.isFinite(parsed.count)) {
          exportedCount = parsed.count;
        } else if (Array.isArray(parsed.records)) {
          exportedCount = parsed.records.length;
        }
      } catch {
        // fallback to current records length
      }
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `webpob-library-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      if (exportedCount > 0) markBackupCompleted();
      setReminderDismissed(true);
      setStatusNotice({
        tone: 'success',
        text: uiText(
          locale,
          `已导出 ${exportedCount} 套 BD 备份 (.json)`,
          `Exported ${exportedCount} builds backup (.json)`,
          `已匯出 ${exportedCount} 套 BD 備份 (.json)`,
        ),
      });
    } catch {
      exportFailed();
    }
  };

  const handleImportBackup = async (file: File) => {
    try {
      const text = await file.text();
      const res = await importLibraryJsonDetailed(text);
      void useWebPobStore.getState().refreshSavedBuildCount();
      await refresh();
      if (res.imported === 0 && res.failed > 0) {
        setStatusNotice({
          tone: 'error',
          text: uiText(
            locale,
            `导入失败：浏览器本地存储不可用或已满（失败 ${res.failed} 套${res.skipped > 0 ? `，跳过 ${res.skipped} 套无效记录` : ''}）。`,
            `Import failed: browser storage is unavailable or full (${res.failed} failed${res.skipped > 0 ? `, ${res.skipped} invalid skipped` : ''}).`,
            `匯入失敗：瀏覽器本地儲存無法寫入或已滿（失敗 ${res.failed} 套${res.skipped > 0 ? `，略過 ${res.skipped} 套無效紀錄` : ''}）。`,
          ),
        });
      } else if (res.failed > 0 || res.skipped > 0) {
        setStatusNotice({
          tone: 'warning',
          text: uiText(
            locale,
            `成功导入 ${res.imported} 套，跳过 ${res.skipped} 套无效记录，失败 ${res.failed} 套`,
            `Imported ${res.imported} ${res.imported === 1 ? 'build' : 'builds'}, skipped ${res.skipped} invalid, ${res.failed} failed`,
            `成功匯入 ${res.imported} 套，略過 ${res.skipped} 套無效紀錄，失敗 ${res.failed} 套`,
          ),
        });
      } else {
        setStatusNotice({
          tone: 'success',
          text: uiText(
            locale,
            `已从备份文件导入 ${res.imported} 套 BD`,
            `Imported ${res.imported} builds from backup file`,
            `已從備份檔案匯入 ${res.imported} 套 BD`,
          ),
        });
      }
    } catch {
      setStatusNotice({
        tone: 'error',
        text: uiText(
          locale,
          '导入失败：备份 JSON 格式无效',
          'Import failed: invalid backup JSON format',
          '匯入失敗：備份 JSON 格式無效',
        ),
      });
    }
  };

  const handleCopy = async (rec: SavedBuildRecord) => {
    setManualCode('');
    setCopiedId(null);
    let code = '';
    try {
      code = encodeBuildToPobCode(rec.build);
      await navigator.clipboard.writeText(code);
      setCopiedId(rec.id);
    } catch {
      if (code) setManualCode(code);
      else exportFailed();
    }
  };

  const handleBackupDraftNow = async () => {
    setBackingUpDraft(true);
    try {
      const res = await Promise.resolve(flushDraftNow('manual'));
      await refreshDrafts();
      await Promise.resolve(refreshAutosaveSnapshotCount());
      setStatusNotice(formatBackupDraftStatusNotice(res as BackupDraftFlushLike | null | undefined, locale));
    } finally {
      setBackingUpDraft(false);
    }
  };

  const handleClearDrafts = async () => {
    setConfirmClearDrafts(false);
    const ok = await clearDraftSnapshots();
    await refreshDrafts();
    await Promise.resolve(refreshAutosaveSnapshotCount());
    if (!ok) {
      setStatusNotice({
        tone: 'error',
        text: uiText(
          locale,
          '清空失败：浏览器本地数据库暂不可用，草稿记录未能全部清除。',
          'Clear failed: browser local database is unavailable; draft snapshots could not be fully cleared.',
          '清空失敗：瀏覽器本地資料庫暫不可用，草稿紀錄未能全部清除。',
        ),
      });
      return;
    }
    setStatusNotice({
      tone: 'success',
      text: uiText(
        locale,
        '已清空自动保存草稿记录',
        'Cleared auto-saved draft snapshots',
        '已清空自動儲存草稿紀錄',
      ),
    });
  };

  const handleRestoreDraft = async (snap: DraftSnapshotRecord) => {
    if (isBusyLoadingOrRestoring) return;
    const ticket = ++restoreTicketRef.current;
    const startState = useWebPobStore.getState();
    const expectedMutationSeq = startState.getBuildMutationSeq();
    const expectedSessionEpoch = startState.buildSessionEpoch;
    const startLastManualSaveError = startState.lastManualSaveError;
    const isCancelled = () => !openRef.current || restoreTicketRef.current !== ticket;
    setRestoringDraftId(snap.id);
    try {
      await ensureOfficialDataLoaded(snap.build.game, snap.build.tree.treeVersion);
      if (isCancelled()) return;
      const postLoadState = useWebPobStore.getState();
      if (
        postLoadState.getBuildMutationSeq() !== expectedMutationSeq ||
        postLoadState.buildSessionEpoch !== expectedSessionEpoch
      ) {
        if (!isCancelled()) {
          setStatusNotice({
            tone: 'warning',
            text: uiText(
              locale,
              '恢复已取消：恢复准备期间检测到新的构筑修改，已保留您的最新编辑。',
              'Restore cancelled: newer build edits were detected while preparing recovery; your latest changes were kept.',
              '還原已取消：還原準備期間偵測到新的流派修改，已保留您的最新編輯。',
            ),
          });
        }
        return;
      }
      const res = await Promise.resolve(
        restoreDraftFromSnapshot(snap.build, {
          expectedMutationSeq,
          expectedSessionEpoch,
          isCancelled,
        }),
      );
      if (res && res.aborted) {
        if (res.reason === 'backup-failed') {
          if (!isCancelled()) {
            setStatusNotice({
              tone: 'error',
              text: uiText(
                locale,
                '恢复已取消：浏览器本地存储受限，无法先备份您当前的构筑，请先导出 PoB 分享码。',
                'Restore cancelled: browser storage is restricted and could not back up your current build first. Please export your PoB code.',
                '還原已取消：瀏覽器本地儲存受限，無法先備份您目前的流派，請先匯出 PoB 分享碼。',
              ),
            });
          }
        } else if (!isCancelled()) {
          setStatusNotice({
            tone: 'warning',
            text: uiText(
              locale,
              '恢复已取消：恢复准备期间检测到新的构筑修改，已保留您的最新编辑。',
              'Restore cancelled: newer build edits were detected while preparing recovery; your latest changes were kept.',
              '還原已取消：還原準備期間偵測到新的流派修改，已保留您的最新編輯。',
            ),
          });
        }
        return;
      }
      if (res?.ok && !isCancelled()) {
        onClose();
      }
    } finally {
      if (restoreTicketRef.current === ticket) {
        setRestoringDraftId(null);
      }
    }
  };

  const handleDeleteDraft = async (id: string) => {
    const ok = await deleteDraftSnapshot(id);
    await refreshDrafts();
    await Promise.resolve(refreshAutosaveSnapshotCount());
    if (!ok) {
      setStatusNotice({
        tone: 'error',
        text: uiText(
          locale,
          '删除失败：浏览器本地数据库暂不可用，未能删除该草稿快照。',
          'Delete failed: browser local database is unavailable; could not delete that draft snapshot.',
          '刪除失敗：瀏覽器本地資料庫暫不可用，未能刪除該草稿快照。',
        ),
      });
    }
  };

  const filtered = filter === 'all' ? records : records.filter((r) => r.game === filter);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-2 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isBusyLoadingOrRestoring) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="build-library-modal-title"
        className="relative pob-panel rounded-lg w-full max-w-2xl max-h-[85vh] flex flex-col border-amber-500/40 shadow-2xl overflow-hidden min-w-0"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#252b3d] flex items-center justify-between gap-2 bg-[#121622]">
          <div className="flex items-center gap-2 text-amber-200 font-bold text-sm min-w-0">
            {activeView === 'drafts' ? (
              <History className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <FolderOpen className="w-4 h-4 text-amber-400 shrink-0" />
            )}
            <h2 id="build-library-modal-title" className="truncate">
              {uiText(locale, '本地 BD 库', 'Local Build Library', '本地 BD 庫')}
            </h2>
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
              setStatusNotice(null);
              setConfirmDeleteBuildId(null);
              setConfirmClearDrafts(false);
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
              setStatusNotice(null);
              setConfirmDeleteBuildId(null);
              setConfirmClearDrafts(false);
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

        {statusNotice && (
          <div
            role={statusNotice.tone === 'error' ? 'alert' : 'status'}
            className={`px-4 py-1.5 border-b [overflow-wrap:anywhere] text-[11px] ${
              statusNotice.tone === 'error'
                ? 'bg-rose-950/50 border-rose-500/40 text-rose-200'
                : statusNotice.tone === 'warning'
                  ? 'bg-amber-950/50 border-amber-500/40 text-amber-200'
                  : 'bg-emerald-950/40 border-emerald-500/30 text-emerald-300'
            }`}
          >
            {statusNotice.text}
          </div>
        )}

        {activeView === 'saved' ? (
          <div className="min-h-0 overflow-y-auto">
            <div data-testid="library-storage-notice" className="px-4 py-2 text-[11px] leading-relaxed text-zinc-300 border-b border-[#252b3d]">
              {uiText(locale,
                'BD 离线保存在当前浏览器的本地数据库中，不会上传到服务器。清除网站数据或关闭无痕窗口会丢失记录，换设备也无法访问。建议定期导出 .json 备份，或复制 PoB 码跨设备分享。',
                'Builds stay offline in this browser’s local database. Nothing is uploaded to a server. Clearing site data or closing a private window deletes local records. They do not sync across devices. Back up regularly with .json or copy a PoB code to share across devices.',
                'BD 離線儲存在目前瀏覽器的本地資料庫中，不會上傳到伺服器。清除網站資料或關閉無痕視窗會遺失紀錄，換裝置也無法存取。建議定期匯出 .json 備份，或複製 PoB 碼跨裝置分享。')}
              <span className={persistent ? 'text-emerald-300' : 'text-zinc-400'}>
                {' · '}{persistent ? uiText(locale, '持久存储已开启', 'Persistent storage active', '持久儲存已啟用')
                  : uiText(locale, '常规浏览器存储', 'Standard browser storage', '一般瀏覽器儲存')}
              </span>
            </div>
            {!reminderDismissed && shouldShowBackupReminder(records.length) && (
              <div data-testid="library-backup-reminder" className="flex flex-wrap items-center gap-2 px-4 py-2 bg-amber-500/10 text-amber-200 text-xs">
                <span className="flex-1">{uiText(locale, '建议每 30 天备份一次。', 'Back up your library every 30 days.', '建議每 30 天備份一次。')}</span>
                <button type="button" onClick={() => void handleExportBackup()} className="underline cursor-pointer">
                  {uiText(locale, '立即导出备份', 'Export backup now', '立即匯出備份')}
                </button>
                <button type="button" aria-label={uiText(locale, '暂不提醒', 'Dismiss reminder', '暫不提醒')}
                  className="cursor-pointer" onClick={() => {
                    setReminderDismissed(true);
                    try { sessionStorage.setItem('webpob.backupReminderDismissed', '1'); } catch { /* storage unavailable */ }
                  }}>
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}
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
              <div className="flex flex-wrap items-center gap-1.5">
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
                  data-testid="library-export-json-btn"
                  onClick={() => void handleExportBackup()}
                  className="flex items-center gap-1 px-2 py-1 rounded text-[11px] text-sky-200 bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  {uiText(locale, '导出备份', 'Export JSON', '匯出備份')}
                </button>
                <button
                  type="button"
                  data-testid="library-import-json-btn"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex items-center gap-1 px-2 py-1 rounded text-[11px] text-emerald-200 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 cursor-pointer"
                >
                  <Upload className="w-3 h-3" />
                  {uiText(locale, '导入备份', 'Import JSON', '匯入備份')}
                </button>
              </div>
              {manualCode && (
                <div className="w-full space-y-1">
                  <label className="block text-amber-300">
                    {uiText(locale, '无法访问剪贴板，请手动复制。', 'Clipboard unavailable. Copy the code below.', '無法存取剪貼簿，請手動複製。')}
                    <textarea readOnly autoFocus rows={2} value={manualCode} onFocus={e => e.currentTarget.select()}
                      className="w-full pob-input font-mono break-all" />
                  </label>
                </div>
              )}
            </div>

            {/* Saved Builds List */}
            <div className="px-4 pb-4 space-y-2">
              {loadingSaved && records.length === 0 ? (
                <div className="py-10 flex items-center justify-center gap-2 text-xs text-zinc-400">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" aria-hidden="true" />
                  <span>{uiText(locale, '正在加载本地构筑库...', 'Loading saved builds...', '正在載入本地流派庫...')}</span>
                </div>
              ) : filtered.length === 0 ? (
                <div className="py-10 text-center text-xs text-zinc-500">
                  {uiText(
                    locale,
                    '暂无已保存的 BD，点击上方「保存当前 BD」即可离线保存。',
                    'No saved builds yet. Click "Save Current" above to store builds offline.',
                    '暫無已儲存的 BD，點擊上方「儲存目前 BD」即可離線儲存。',
                  )}
                </div>
              ) : (
                filtered.map((rec) => {
                  const updatedLabel = formatSnapshotTime(rec.updatedAt, locale);
                  return (
                  <div
                    key={rec.id}
                    ref={highlight === rec.id ? highlightedRow : undefined}
                    className={`rounded-md bg-[#111521] border px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 transition ${
                      highlight === rec.id ? 'border-emerald-400' : 'border-[#252c40] hover:border-amber-500/40'
                    }`}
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
                        {highlight === rec.id && (
                          <span className="shrink-0 rounded px-1 bg-emerald-500/15 text-emerald-300 text-[10px]">
                            {uiText(locale, '刚刚保存', 'Just saved', '剛剛儲存')}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-zinc-400 font-mono mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
                        <span>
                          Lv.{Number.isFinite(rec.level) ? rec.level : 1}{' '}
                          {formatLibraryClassAscLabel(rec.game, rec.classId, rec.ascendancyId, locale)}
                        </span>
                        <span className="text-amber-300">
                          {(Number.isFinite(rec.dps) ? rec.dps : 0).toLocaleString()} DPS
                        </span>
                        <span className="text-rose-300">
                          {(Number.isFinite(rec.life) ? rec.life : 0).toLocaleString()}{' '}
                          {uiText(locale, '生命', 'Life', '生命')}
                        </span>
                        {(Number.isFinite(rec.energyShield) ? rec.energyShield : 0) > 0 && (
                          <span className="text-sky-300">
                            {(Number.isFinite(rec.energyShield) ? rec.energyShield : 0).toLocaleString()}{' '}
                            {uiText(locale, '护盾', 'ES', '護盾')}
                          </span>
                        )}
                        {updatedLabel && <span className="text-zinc-500">{updatedLabel}</span>}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0">
                      <button type="button" data-testid="saved-build-copy-code-btn" onClick={() => void handleCopy(rec)}
                        className="flex items-center gap-1 p-1.5 text-xs text-zinc-300 hover:bg-zinc-500/15 rounded cursor-pointer">
                        {copiedId === rec.id ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
                        {uiText(locale, '复制 PoB 码', 'Copy PoB Code', '複製 PoB 碼')}
                      </button>
                      <button
                        type="button"
                        data-testid="saved-build-load-btn"
                        disabled={isBusyLoadingOrRestoring}
                        onClick={() => void handleLoad(rec)}
                        className="px-2.5 py-1 rounded text-xs font-semibold bg-amber-500/20 hover:bg-amber-500/30 disabled:opacity-50 text-amber-200 border border-amber-500/40 cursor-pointer"
                      >
                        {uiText(locale, '加载', 'Load', '載入')}
                      </button>
                      {confirmDeleteBuildId === rec.id ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            data-testid="saved-build-delete-confirm-btn"
                            onClick={() => void handleDelete(rec.id)}
                            className="px-2 py-1 rounded text-[11px] font-semibold bg-rose-500/25 hover:bg-rose-500/35 text-rose-100 border border-rose-500/50 cursor-pointer"
                          >
                            {uiText(locale, '确认删除', 'Confirm', '確認刪除')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteBuildId(null)}
                            className="px-1.5 py-1 rounded text-[11px] text-zinc-400 hover:text-zinc-200 bg-[#1a1f2e] border border-[#2c3348] cursor-pointer"
                          >
                            {uiText(locale, '取消', 'Cancel', '取消')}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          data-testid="saved-build-delete-btn"
                          onClick={() => setConfirmDeleteBuildId(rec.id)}
                          className="p-1.5 rounded text-zinc-500 hover:text-rose-400 hover:bg-rose-950/30 cursor-pointer"
                          title={uiText(locale, '删除', 'Delete', '刪除')}
                          aria-label={uiText(locale, '删除', 'Delete', '刪除')}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  );
                })
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Auto-Saved Drafts Header & Actions */}
            <div className="px-4 py-3 border-b border-[#252b3d] bg-[#0e111a] space-y-2.5">
              <p className="text-[11px] leading-relaxed text-zinc-400 break-words">
                {uiText(
                  locale,
                  '每次编辑都会实时保存最新草稿，并每 2 分钟自动留存历史检查点（切换构筑、手动备份或刷新前也会单独留档），与「已保存构筑」完全独立，互不覆盖。',
                  'Latest edits are saved automatically as you work, with historical checkpoints recorded every 2 minutes (plus dedicated backups before switching builds, manual snapshots, or reloads), completely independent from your Saved Builds.',
                  '每次編輯都會即時儲存最新草稿，並每 2 分鐘自動留存歷史檢查點（切換流派、手動備份或重整前也會單獨留檔），與「已儲存流派」完全獨立，互不覆蓋。',
                )}
              </p>

              {storageWarning && (
                <div
                  data-testid="draft-storage-warning-banner"
                  data-autosave-status={autosaveStatus ?? 'fallback-idb'}
                  role="alert"
                  title={autosaveError ?? undefined}
                  className={`rounded-md border px-3 py-2 flex items-start gap-2 text-[11px] ${
                    storageError
                      ? 'border-rose-500/50 bg-rose-500/15 text-rose-200'
                      : 'border-amber-500/45 bg-amber-500/15 text-amber-200'
                  }`}
                >
                  <AlertTriangle
                    className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                      storageError ? 'text-rose-300' : 'text-amber-300'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="leading-relaxed break-words">
                    {formatDraftStorageWarningNotice(locale, autosaveStatus, {
                      idbConfirmed: autosaveIdbConfirmed,
                      tabSessionOk: autosaveTabSessionOk,
                    })}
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
                  confirmClearDrafts ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="draft-clear-all-confirm-btn"
                        onClick={() => void handleClearDrafts()}
                        className="px-2.5 py-1.5 rounded text-xs font-semibold text-rose-100 bg-rose-500/25 hover:bg-rose-500/35 border border-rose-500/50 cursor-pointer"
                      >
                        {uiText(locale, '确认清空全部草稿', 'Confirm Clear All', '確認清空全部草稿')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClearDrafts(false)}
                        className="px-2 py-1.5 rounded text-xs text-zinc-300 bg-[#1a1f2e] hover:bg-[#242b3f] border border-[#2c3348] cursor-pointer"
                      >
                        {uiText(locale, '取消', 'Cancel', '取消')}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      data-testid="draft-clear-all-btn"
                      onClick={() => setConfirmClearDrafts(true)}
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded text-xs text-zinc-400 hover:text-rose-300 bg-[#1a1f2e] hover:bg-rose-950/30 border border-[#2c3348] hover:border-rose-500/40 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{uiText(locale, '清空草稿记录', 'Clear Drafts', '清空草稿紀錄')}</span>
                    </button>
                  )
                )}
              </div>
            </div>

            {/* Draft Snapshots List */}
            <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2">
              {loadingDrafts && sortedDrafts.length === 0 ? (
                <div className="py-10 flex items-center justify-center gap-2 text-xs text-zinc-400">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" aria-hidden="true" />
                  <span>{uiText(locale, '正在加载草稿历史...', 'Loading draft snapshots...', '正在載入草稿歷史...')}</span>
                </div>
              ) : sortedDrafts.length === 0 ? (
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
                  const savedLabel = formatSnapshotTime(snap.savedAt, locale);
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
                          {savedLabel && <span className="text-zinc-500">{savedLabel}</span>}
                        </div>
                      </div>
                      <div className="flex items-center justify-end gap-1.5 shrink-0">
                        <button
                          type="button"
                          data-testid="draft-restore-btn"
                          disabled={isBusyLoadingOrRestoring}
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

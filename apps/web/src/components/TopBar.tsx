import { getWeaponSetRomanLabel, hasThirdWeaponSetState } from '@webpob/core';
import { createPortal } from 'react-dom';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, Download, FileText, FolderOpen, Globe, History, Image as ImageIcon, Link2, Menu, MessageSquarePlus, MoreHorizontal, PlusCircle, Redo2, RotateCcw, Save, Search, Sparkles, Undo2, X } from 'lucide-react';
import type { Locale } from '@webpob/core';
import { getAvailableBloodlinesForTree, getClassesForGame, getTreeForGame } from '@webpob/data';
import { localizeText, t, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../store/useWebPobStore';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import {
  hasUnseenCurrentVersion,
  markVersionSeen,
  readLastSeenVersion,
  useAppUpdateStatus,
  type ChangelogEntry,
} from '../utils/updateChecker';
import {
  computeUrlImportSignature,
  markUrlImported,
  type AutosaveStatus,
} from '../storage/draftAutosave';
import { ErrorBoundary } from './ErrorBoundary';
import { GitHubStarButton } from './GitHubStarButton';
import { TopBarSelect, type TopBarSelectOption } from './TopBarSelect';
import { getPoe2ClassesForTree } from '../utils/poe2/poe2TreeCompatibility';
import { getPoe2WeaponSetTokens } from '../utils/poe2/weaponSetPalette';
import { formatDefaultBuildName } from '../utils/buildDisplayLabels';

const BuildLibraryModal = lazyWithRetry(() =>
  import('./BuildLibraryModal').then((m) => ({ default: m.BuildLibraryModal })),
);
const FeedbackModal = lazyWithRetry(() =>
  import('./FeedbackModal').then((m) => ({ default: m.FeedbackModal })),
);
const UpdateNotesModal = lazyWithRetry(() =>
  import('./UpdateNotesModal').then((m) => ({ default: m.UpdateNotesModal })),
);
const BuildCardModal = lazyWithRetry(() =>
  import('./BuildCardModal').then((m) => ({ default: m.BuildCardModal })),
);

const LOCALE_OPTIONS: ReadonlyArray<{ id: Locale; shortLabel: string; label: string; sub: string }> = [
  { id: 'zh-CN', shortLabel: '简中', label: '简体中文', sub: '国服' },
  { id: 'zh-TW', shortLabel: '繁中', label: '繁體中文', sub: '國際服' },
  { id: 'en', shortLabel: 'EN', label: 'English', sub: 'Global' },
];

interface TopBarProps {
  onOpenCommandPalette?: () => void;
  onOpenLabs?: () => void;
}

const APP_VERSION = __APP_VERSION__;
const GIT_SHA = __GIT_SHA__;
const BUILT_AT = __BUILT_AT__;
const APP_CHANGELOG: readonly ChangelogEntry[] =
  typeof __APP_CHANGELOG__ !== 'undefined' && Array.isArray(__APP_CHANGELOG__)
    ? __APP_CHANGELOG__
    : [];
const BUILD_DATE = (() => {
  const d = new Date(BUILT_AT);
  return Number.isNaN(d.getTime()) ? BUILT_AT : d.toISOString().slice(0, 10);
})();

export function isAutosaveStorageWarning(status: AutosaveStatus | undefined): boolean {
  return status === 'fallback-idb' || status === 'error';
}

export function isAutosaveStorageError(status: AutosaveStatus | undefined): boolean {
  return status === 'error';
}

export function formatAutosaveTimeHms(
  timestamp: number | null | undefined,
  locale: Locale,
): string {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp <= 0) {
    return '';
  }
  try {
    return new Date(timestamp).toLocaleTimeString(locale, {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    const d = new Date(timestamp);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }
}

export function formatAutosaveStatusLabel(
  status: AutosaveStatus | undefined,
  locale: Locale,
): string {
  if (status === 'error') {
    return uiText(locale, '保存失败', 'Save Failed', '儲存失敗');
  }
  if (status === 'fallback-idb') {
    return uiText(locale, '草稿备份中', 'Draft Backup', '草稿備份中');
  }
  if (status === 'idle') {
    return uiText(locale, '编辑后自动保存', 'Auto-saves on edit', '編輯後自動儲存');
  }
  return uiText(locale, '已自动保存', 'Auto-saved', '已自動儲存');
}

export function formatAutosaveStatusTooltip(params: {
  status?: AutosaveStatus;
  lastAutosavedAt?: number | null;
  autosaveError?: string | null;
  snapshotCount?: number;
  idbConfirmed?: boolean;
  tabSessionOk?: boolean;
  locale: Locale;
}): string {
  const { status, lastAutosavedAt, snapshotCount, idbConfirmed, tabSessionOk, locale } = params;
  const count = Math.max(0, Math.floor(snapshotCount ?? 0));
  const timeStr = formatAutosaveTimeHms(lastAutosavedAt, locale);
  if (status === 'error') {
    return uiText(
      locale,
      `浏览器本地存储不可用或已满，当前构筑未能可靠保存，请立即导出 PoB 分享码备份${count > 0 ? `（本地草稿快照 ${count} 份）` : ''}`,
      `Browser storage is blocked or full; your current edits could not be durably saved. Please export your PoB code immediately${count > 0 ? ` (${count} local draft ${count === 1 ? 'snapshot' : 'snapshots'})` : ''}`,
      `瀏覽器本地儲存無法寫入或已滿，目前流派未能可靠儲存，請立即匯出 PoB 分享碼備份${count > 0 ? `（本地草稿快照 ${count} 份）` : ''}`,
    );
  }
  if (status === 'fallback-idb') {
    if (idbConfirmed === false && tabSessionOk) {
      return uiText(
        locale,
        `localStorage 空间不足或受限，当前已保存在标签页会话中，正在尝试本地数据库备份，请及时导出 PoB 分享码（本地草稿快照 ${count} 份${timeStr ? `，上次保存 ${timeStr}` : ''}）`,
        `localStorage is full or restricted; currently saved in this tab session while local database backup is pending. Please export your PoB code (${count} local draft ${count === 1 ? 'snapshot' : 'snapshots'}${timeStr ? `, last saved ${timeStr}` : ''})`,
        `localStorage 空間不足或受限，目前已儲存在分頁工作階段中，正在嘗試本地資料庫備份，請及時匯出 PoB 分享碼（本地草稿快照 ${count} 份${timeStr ? `，上次儲存 ${timeStr}` : ''}）`,
      );
    }
    return uiText(
      locale,
      `localStorage 空间不足或受限，已改用本地数据库备份，请及时导出或清理空间（本地草稿快照 ${count} 份${timeStr ? `，上次保存 ${timeStr}` : ''}）`,
      `localStorage is full or restricted; backed up to local database. Please export or free up space (${count} local draft ${count === 1 ? 'snapshot' : 'snapshots'}${timeStr ? `, last saved ${timeStr}` : ''})`,
      `localStorage 空間不足或受限，已改用本地資料庫備份，請及時匯出或清理空間（本地草稿快照 ${count} 份${timeStr ? `，上次儲存 ${timeStr}` : ''}）`,
    );
  }
  if (status === 'idle') {
    return uiText(
      locale,
      `编辑构筑后将自动保存 · 本地草稿快照 ${count} 份，点击查看或恢复`,
      `Changes will auto-save on edit · ${count} local draft ${count === 1 ? 'snapshot' : 'snapshots'}, click to view or restore`,
      `編輯流派後將自動儲存 · 本地草稿快照 ${count} 份，點擊查看或還原`,
    );
  }
  if (timeStr) {
    return uiText(
      locale,
      `已自动保存（${timeStr}）· 本地草稿快照 ${count} 份，点击查看或恢复`,
      `Auto-saved (${timeStr}) · ${count} local draft ${count === 1 ? 'snapshot' : 'snapshots'}, click to view or restore`,
      `已自動儲存（${timeStr}）· 本地草稿快照 ${count} 份，點擊查看或還原`,
    );
  }
  return uiText(
    locale,
    `已自动保存 · 本地草稿快照 ${count} 份，点击查看或恢复`,
    `Auto-saved · ${count} local draft ${count === 1 ? 'snapshot' : 'snapshots'}, click to view or restore`,
    `已自動儲存 · 本地草稿快照 ${count} 份，點擊查看或還原`,
  );
}

export function TopBar({ onOpenCommandPalette, onOpenLabs }: TopBarProps = {}) {
  const {
    locale,
    experiments,
    buildSessionEpoch,
    build,
    calc,
    calcReady,
    dataLoading,
    treeRevision,
    treeVersionError,
    canUndo,
    canRedo,
    undo,
    redo,
    setLocale,
    switchGame,
    setBuildMeta,
    loadSampleBuild,
    createNewBuild,
    autosaveStatus,
    lastAutosavedAt,
    autosaveError,
    autosaveSnapshotCount,
    autosaveIdbConfirmed,
    autosaveTabSessionOk,
    savedBuildCount,
    libraryModalRequest,
    clearBuildLibraryModalRequest,
    lastManualSavedAt,
    saveCurrentBuildToLibrary,
    openImportTab,
  } = useWebPobStore();
  const importTitle = uiText(
    locale,
    '导入 PoB 分享码 / poe.ninja / pobb.in / WeGame BD',
    'Import PoB code / poe.ninja / pobb.in / WeGame build',
    '匯入 PoB 分享碼 / poe.ninja / pobb.in / WeGame 流派',
  );
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryInitialTab, setLibraryInitialTab] = useState<'saved' | 'drafts'>('saved');
  const [libraryHighlightBuildId, setLibraryHighlightBuildId] = useState<string>();
  const closeLibraryModal = () => {
    setLibraryOpen(false);
    setLibraryHighlightBuildId(undefined);
  };
  useEffect(() => {
    if (!libraryModalRequest) return;
    setLibraryInitialTab(libraryModalRequest.tab);
    setLibraryHighlightBuildId(libraryModalRequest.highlightBuildId);
    setLibraryOpen(true);
    clearBuildLibraryModalRequest();
  }, [libraryModalRequest, clearBuildLibraryModalRequest]);
  const [justManualSaved, setJustManualSaved] = useState(false);
  useEffect(() => {
    if (!lastManualSavedAt) return;
    setJustManualSaved(true);
    const timer = window.setTimeout(() => setJustManualSaved(false), 2200);
    return () => window.clearTimeout(timer);
  }, [lastManualSavedAt]);
  const handleQuickSave = () => {
    void saveCurrentBuildToLibrary();
  };
  const openLibraryModal = (tab: 'saved' | 'drafts' = 'saved') => {
    setLibraryInitialTab(tab);
    setLibraryOpen(true);
  };
  const autosaveIsError = isAutosaveStorageError(autosaveStatus);
  const autosaveWarning = isAutosaveStorageWarning(autosaveStatus);
  const autosaveIsIdle = autosaveStatus === 'idle';
  const autosaveLabel = formatAutosaveStatusLabel(autosaveStatus, locale);
  const autosaveTooltip = formatAutosaveStatusTooltip({
    status: autosaveStatus,
    lastAutosavedAt,
    autosaveError,
    snapshotCount: autosaveSnapshotCount,
    idbConfirmed: autosaveIdbConfirmed,
    tabSessionOk: autosaveTabSessionOk,
    locale,
  });
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [cardModalOpen, setCardModalOpen] = useState(false);
  const [cardMenuOpen, setCardMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedMd, setCopiedMd] = useState(false);
  const [editingBuildName, setEditingBuildName] = useState<{ rawAtFocus: string; value: string } | null>(null);
  const displayBuildName = formatDefaultBuildName(build.name, build.classId, build.game, locale);
  useEffect(() => {
    setEditingBuildName(null);
  }, [buildSessionEpoch, build.game, build.classId, build.tree.treeVersion, locale, mobileMenuOpen]);
  const activeBuildNameDraft =
    editingBuildName && (build.name === editingBuildName.rawAtFocus || build.name === editingBuildName.value)
      ? editingBuildName.value
      : null;
  const [hasUnseenVersion, setHasUnseenVersion] = useState(() =>
    hasUnseenCurrentVersion(APP_VERSION, readLastSeenVersion()),
  );
  const {
    availableUpdate,
    checking: checkingUpdate,
    checkFeedback,
    checkNow,
    clearCheckFeedback,
  } = useAppUpdateStatus({
    currentVersion: APP_VERSION,
    currentGitSha: GIT_SHA,
  });
  const openVersionModal = () => {
    if (!availableUpdate && hasUnseenVersion) {
      markVersionSeen(APP_VERSION);
      setHasUnseenVersion(false);
    }
    setUpdateModalOpen(true);
  };
  const currentLocaleOption = LOCALE_OPTIONS.find((o) => o.id === locale) ?? LOCALE_OPTIONS[0]!;

  const classes = useMemo(() => {
    const all = getClassesForGame(build.game);
    return build.game === 'poe2' ? getPoe2ClassesForTree(all, getTreeForGame(build.game, build.tree.treeVersion)) : all;
  }, [build.game, build.tree.treeVersion, treeRevision]);
  const currentClass = classes.find((c) => c.id === build.classId);
  const currentAsc = currentClass?.ascendancies.find((a) => a.id === build.ascendancyId);
  const availableBloodlines = useMemo(
    () =>
      build.game === 'poe1'
        ? getAvailableBloodlinesForTree(getTreeForGame('poe1', build.tree.treeVersion))
        : [],
    [build.game, build.tree.treeVersion, treeRevision],
  );
  const activeBloodlines = useMemo(
    () => availableBloodlines.filter((b) => b.group === 'bloodline'),
    [availableBloodlines],
  );
  const wildwoodBloodlines = useMemo(
    () => availableBloodlines.filter((b) => b.group === 'wildwood'),
    [availableBloodlines],
  );
  const classOptions = useMemo<TopBarSelectOption[]>(
    () =>
      classes.map((c) => ({
        value: c.id,
        label: localizeText(c.name, locale),
        sublabel: c.ascendancies.map((a) => localizeText(a.name, locale)).join(' · '),
      })),
    [classes, locale],
  );
  const ascendancyOptions = useMemo<TopBarSelectOption[]>(
    () => [
      { value: '', label: t(locale, 'topbar.none') },
      ...(currentClass?.ascendancies ?? []).map((a) => ({
        value: a.id,
        label: localizeText(a.name, locale),
      })),
    ],
    [currentClass, locale],
  );
  const bloodlineOptions = useMemo<TopBarSelectOption[]>(() => {
    const items: TopBarSelectOption[] = [{ value: '', label: t(locale, 'topbar.none') }];
    const bloodlineGroup = uiText(locale, '血脉升华', 'Bloodlines', '血脈昇華');
    const wildwoodGroup = uiText(locale, '荒林次升华', 'Wildwood', '荒林次昇華');
    for (const b of activeBloodlines) {
      items.push({
        value: b.id,
        label: locale === 'zh-TW' ? b.nameZhTw : localizeText(b.name, locale),
        group: bloodlineGroup,
      });
    }
    for (const b of wildwoodBloodlines) {
      items.push({
        value: b.id,
        label: locale === 'zh-TW' ? b.nameZhTw : localizeText(b.name, locale),
        group: wildwoodGroup,
      });
    }
    return items;
  }, [activeBloodlines, wildwoodBloodlines, locale]);

  const handleCopyShareUrl = async () => {
    try {
      const { encodeBuildToPobCode } = await import('@webpob/codec');
      const code = encodeBuildToPobCode(build);
      const nextHash = `#pob=${code}`;
      const url = `${window.location.origin}${window.location.pathname}${nextHash}`;
      window.history.replaceState(null, '', nextHash);
      markUrlImported(computeUrlImportSignature(window.location.search, nextHash), build.id);
      await navigator.clipboard.writeText(url);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleCopyMarkdown = async () => {
    if (!calcReady || dataLoading) return;
    try {
      const [{ encodeBuildToPobCode }, { buildSummaryToMarkdown }] = await Promise.all([
        import('@webpob/codec'),
        import('../utils/exportBuildCard'),
      ]);
      const current = useWebPobStore.getState();
      if (current.build !== build || current.calc !== calc || !current.calcReady || current.dataLoading) return;
      const code = encodeBuildToPobCode(build);
      const url = `${window.location.origin}${window.location.pathname}#pob=${code}`;
      const md = buildSummaryToMarkdown(build, calc, locale, url);
      await navigator.clipboard.writeText(md);
      setCopiedMd(true);
      setTimeout(() => setCopiedMd(false), 1800);
    } catch {
      // ignore clipboard errors
    }
    setCardMenuOpen(false);
    setMobileMenuOpen(false);
  };

  const handleDownloadPng = async () => {
    if (!calcReady || dataLoading) return;
    try {
      const { downloadBuildSummaryPng } = await import('../utils/exportBuildCard');
      const current = useWebPobStore.getState();
      if (current.build !== build || current.calc !== calc || !current.calcReady || current.dataLoading) return;
      await downloadBuildSummaryPng(build, calc, locale);
    } catch {
      // ignore canvas export errors
    }
  };

  const betaBadge = Object.values(experiments).some(Boolean) ? (
    <button data-testid="active-experiments-badge" type="button" onClick={onOpenLabs}
      title={uiText(locale, '实验功能', 'Experimental Labs', '實驗功能')}
      className="shrink-0 rounded border border-amber-500/50 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">{uiText(locale, '实验', 'Beta', '實驗')}</button>
  ) : null;
  const brandEmblem = (sizeClass: string, gradId: string) => (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" fill="none" aria-hidden="true" className={`${sizeClass} shrink-0 drop-shadow-[0_2px_6px_rgba(0,0,0,0.45)]`}>
      <defs>
        <linearGradient id={gradId} x2="0" y2="1">
          <stop stopColor="#fff1c9" />
          <stop offset=".54" stopColor="#e7bb77" />
          <stop offset="1" stopColor="#ad773e" />
        </linearGradient>
      </defs>
      <circle cx="20" cy="20" r="15" fill="#111722" stroke="#b88850" strokeWidth="1.2" />
      <path d="M6 6 20 12 34 6 28 20 34 34 20 28 6 34 12 20Z" fill="#412f20" stroke="#dca665" />
      <path d="m20 0 5 14 15 6-15 6-5 14-5-14-15-6 15-6Z" fill={`url(#${gradId})`} />
      <path d="m20 5 2 13 12 2-14 2Z" fill="#fff0bf" />
      <path d="m20 35-2-13-12-2 14-2Z" fill="#a16b36" />
      <path d="m20 12 6 8-6 8-6-8Z" fill="#101621" stroke="#ffdf99" />
      <path d="m20 16 2.8 4-2.8 4-2.8-4Z" fill="#ffd990" />
    </svg>
  );
  return (
    <header className="h-12 shrink-0 pob-header border-b px-2.5 md:px-3 xl:px-4 flex items-center justify-between gap-2 md:gap-2.5 select-none relative z-30">
      {treeVersionError && <div role="alert" className="absolute top-full inset-x-0 bg-rose-950 px-3 py-2 text-xs text-rose-100 break-words">{treeVersionError}</div>}
      {/* Mobile Compact Header (< md) */}
      <div className="flex md:hidden items-center justify-between gap-2 w-full min-w-0">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {brandEmblem('h-7 w-7', 'wp-emblem-mobile')}
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="min-w-0 flex-1 flex items-center gap-1.5 rounded-md bg-[var(--field)] hover:bg-[var(--f-bg)] border border-[var(--f-edge)] px-2 py-1 text-left cursor-pointer transition-colors"
            title={uiText(locale, '点击编辑 BD 信息或展开菜单', 'Tap to edit build info or open menu', '點擊編輯流派資訊或開啟選單')}
          >
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 leading-none ${
                build.game === 'poe2'
                  ? 'bg-sky-500/20 text-sky-300 border border-sky-500/35'
                  : 'bg-amber-500/20 text-amber-300 border border-amber-500/35'
              }`}
            >
              {build.game === 'poe2' ? 'PoE2' : 'PoE1'}
            </span>
            <span className="text-xs font-semibold text-zinc-100 truncate">
              {currentClass ? localizeText(currentAsc?.name ?? currentClass.name, locale) : uiText(locale, '未知职业', 'Unknown Class', '未知職業')}
            </span>
            <span className="text-[11px] font-mono text-zinc-400 shrink-0">
              Lv.{build.level}
            </span>
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {betaBadge}
          <button
            type="button"
            data-testid="mobile-topbar-feedback-btn"
            onClick={() => setFeedbackOpen(true)}
            title={uiText(locale, '问题反馈与建议（免登录直提，支持贴图）', 'Feedback & Bug Report', '問題回饋與建議（免登入直提，支援貼圖）')}
            className="flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold text-emerald-950 bg-emerald-400 hover:bg-emerald-300 border border-emerald-300/80 shadow-[0_0_10px_rgba(52,211,153,0.28)] transition cursor-pointer whitespace-nowrap"
            aria-label={uiText(locale, '问题反馈', 'Feedback', '問題回饋')}
          >
            <MessageSquarePlus className="w-3 h-3 shrink-0" />
            <span className="hidden min-[460px]:inline">{uiText(locale, '反馈', 'Feedback', '回饋')}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCopyShareUrl()}
            title={uiText(locale, '复制直达分享链接', 'Copy Shareable URL')}
            className="p-1.5 rounded text-sky-200 bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 transition cursor-pointer"
            aria-label={uiText(locale, '分享链接', 'Share build URL')}
          >
            {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Link2 className="w-3.5 h-3.5" />}
          </button>
          <div className="relative">
            <button
              type="button"
              data-testid="mobile-lang-btn"
              onClick={() => setLangMenuOpen((v) => !v)}
              className="flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-500/40 transition cursor-pointer whitespace-nowrap"
              aria-label={uiText(locale, '切换语言', 'Toggle language', '切換語言')}
              aria-expanded={langMenuOpen}
            >
              <Globe className="w-3 h-3" />
              <span>{currentLocaleOption.shortLabel}</span>
              <ChevronDown className="w-2.5 h-2.5 opacity-75" />
            </button>
            {langMenuOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setLangMenuOpen(false)} />
                <div className="pob-menu absolute right-0 top-8 z-50 w-40 space-y-0.5 text-xs">
                  {LOCALE_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setLocale(opt.id);
                        setLangMenuOpen(false);
                      }}
                      className={`pob-menu-option w-full flex items-center justify-between gap-2 px-2 py-1.5 text-left cursor-pointer ${
                        locale === opt.id
                          ? 'bg-[var(--fade)] text-[var(--accent)] font-semibold'
                          : ''
                      }`}
                    >
                      <span>{opt.label}</span>
                      <span className="text-[10px] text-zinc-400">{opt.sub}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
          {availableUpdate ? (
            <button
              type="button"
              data-testid="mobile-update-btn"
              onClick={openVersionModal}
              title={uiText(
                locale,
                `发现新版本 v${availableUpdate.latestVersion}，点击查看更新内容`,
                `New version v${availableUpdate.latestVersion} available — tap to view changes`,
                `發現新版本 v${availableUpdate.latestVersion}，點擊查看更新內容`,
              )}
              className="flex items-center gap-1 rounded px-1.5 py-1 text-[11px] font-semibold bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-400/75 shadow-[0_0_10px_rgba(245,158,11,0.28)] transition cursor-pointer whitespace-nowrap"
              aria-label={uiText(locale, '发现新版本，查看更新内容', 'New version available, view release notes', '發現新版本，查看更新內容')}
            >
              <span className="relative flex h-1.5 w-1.5 shrink-0">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-300 opacity-75" />
                <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-amber-400" />
              </span>
              <span>{uiText(locale, '更新', 'New', '更新')}</span>
            </button>
          ) : (
            <button
              type="button"
              data-testid="mobile-version-btn"
              data-unseen={hasUnseenVersion ? 'true' : 'false'}
              onClick={openVersionModal}
              title={
                hasUnseenVersion
                  ? uiText(
                      locale,
                      `已更新至 v${APP_VERSION}，点击查看版本更新内容`,
                      `Updated to v${APP_VERSION} — tap to view release notes`,
                      `已更新至 v${APP_VERSION}，點擊查看版本更新內容`,
                    )
                  : uiText(
                      locale,
                      `当前版本 v${APP_VERSION} · 点击查看更新日志与检查更新`,
                      `Current version v${APP_VERSION} · tap for release notes & updates`,
                      `目前版本 v${APP_VERSION} · 點擊查看更新日誌與檢查更新`,
                    )
              }
              className={`relative p-1.5 rounded border transition cursor-pointer shrink-0 ${
                hasUnseenVersion
                  ? 'bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border-amber-400/70 shadow-[0_0_10px_rgba(245,158,11,0.25)]'
                  : 'bg-[#161b29] hover:bg-[#1f263a] text-zinc-300 hover:text-amber-200 border-[#2c3348] hover:border-amber-500/45'
              }`}
              aria-label={uiText(
                locale,
                `查看 v${APP_VERSION} 更新日志`,
                `View v${APP_VERSION} release notes`,
                `查看 v${APP_VERSION} 更新日誌`,
              )}
            >
              <Sparkles className={`w-3.5 h-3.5 ${hasUnseenVersion ? 'text-amber-300' : 'text-zinc-300'}`} />
              {hasUnseenVersion && (
                <span className="absolute top-1 right-1 flex h-1.5 w-1.5">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-300 opacity-75" />
                  <span className="relative inline-flex rounded-full h-full w-full bg-amber-400" />
                </span>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className={`p-1.5 rounded border transition cursor-pointer ${
              mobileMenuOpen
                ? 'bg-amber-500/25 border-amber-400/50 text-amber-200'
                : 'bg-[#1a1f2e] border-[#2c3348] text-zinc-200 hover:bg-[#242b3f]'
            }`}
            aria-label={uiText(locale, '打开菜单', 'Open menu', '開啟選單')}
            aria-expanded={mobileMenuOpen}
          >
            {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Mobile Slide-Down Sheet (< md) */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 top-12 z-40 md:hidden flex flex-col">
          <div className="relative z-10 bg-[var(--pob-panel)] border-b border-[var(--pob-line)] shadow-2xl p-3 space-y-3 max-h-[calc(100dvh-3rem)] overflow-y-auto">
            <button type="button" data-testid="mobile-labs-btn" onClick={() => { setMobileMenuOpen(false); onOpenLabs?.(); }} className="text-xs text-amber-200 rounded border border-[var(--f-edge)] bg-[var(--field)] px-3 py-2">
              {uiText(locale, '实验功能', 'Experimental Labs', '實驗功能')}
            </button>
            {/* Game Toggle + Undo/Redo */}
            <div className="flex items-center justify-between gap-2">
              <div className="pob-games flex items-center p-0.5">
                <button
                  type="button"
                  aria-pressed={build.game === 'poe1'}
                  onClick={() => switchGame('poe1')}
                  className={`px-3 py-1 text-xs font-semibold rounded transition cursor-pointer ${
                    build.game === 'poe1'
                      ? 'text-[var(--lit)]'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  PoE 1
                </button>
                <button
                  type="button"
                  aria-pressed={build.game === 'poe2'}
                  onClick={() => switchGame('poe2')}
                  className={`px-3 py-1 text-xs font-semibold rounded transition cursor-pointer ${
                    build.game === 'poe2'
                      ? 'text-[var(--lit)]'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  PoE 2
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <div className="flex items-center rounded bg-[var(--field)] p-0.5 border border-[var(--f-edge)]">
                  <button
                    type="button"
                    data-testid="mobile-undo-btn"
                    disabled={!canUndo}
                    onClick={undo}
                    className="p-1.5 rounded text-zinc-300 hover:bg-[var(--pob-raised)] disabled:opacity-35 cursor-pointer"
                    aria-label={uiText(locale, '撤销', 'Undo', '復原')}
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    data-testid="mobile-redo-btn"
                    disabled={!canRedo}
                    onClick={redo}
                    className="p-1.5 rounded text-zinc-300 hover:bg-[var(--pob-raised)] disabled:opacity-35 cursor-pointer"
                    aria-label={uiText(locale, '重做', 'Redo', '重做')}
                  >
                    <Redo2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Build Meta Editors */}
            <div className="space-y-2 rounded-lg bg-[var(--pob-base)]/80 border border-[var(--pob-line)] p-2.5">
              <input
                type="text"
                value={activeBuildNameDraft ?? displayBuildName}
                onFocus={() => setEditingBuildName({ rawAtFocus: build.name, value: displayBuildName })}
                onBlur={() => setEditingBuildName(null)}
                onChange={(e) => {
                  const next = e.target.value;
                  setEditingBuildName((cur) => (cur ? { ...cur, value: next } : cur));
                  setBuildMeta({ name: next });
                }}
                className="pob-input rounded px-2.5 py-1.5 text-xs font-medium w-full"
                aria-label={uiText(locale, '构筑名称', 'Build Name', '流派名稱')}
              />
              <div className="grid grid-cols-12 gap-1.5">
                <TopBarSelect
                  testId="mobile-class-select"
                  ariaLabel={t(locale, 'topbar.class')}
                  value={build.classId}
                  options={classOptions}
                  onChange={(classId) => setBuildMeta({ classId })}
                  fullWidth
                  containerClassName="col-span-5 min-w-0"
                  buttonClassName="px-2 py-1.5 text-xs"
                  menuMinWidth={240}
                />
                <TopBarSelect
                  testId="mobile-ascendancy-select"
                  ariaLabel={t(locale, 'topbar.ascendancy')}
                  value={build.ascendancyId}
                  options={ascendancyOptions}
                  onChange={(ascendancyId) => setBuildMeta({ ascendancyId })}
                  fullWidth
                  containerClassName="col-span-5 min-w-0"
                  buttonClassName="px-2 py-1.5 text-xs"
                  menuMinWidth={176}
                />
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={build.level}
                  onChange={(e) =>
                    setBuildMeta({ level: Math.max(1, Math.min(100, Number(e.target.value) || 1)) })
                  }
                  className="col-span-2 pob-input rounded px-1.5 py-1.5 text-xs text-center font-mono"
                  aria-label={t(locale, 'topbar.level')}
                />
              </div>

              {build.game === 'poe1' && availableBloodlines.length > 0 && (
                <TopBarSelect
                  testId="mobile-bloodline-ascendancy-select"
                  ariaLabel={t(locale, 'topbar.bloodline')}
                  prefixLabel={t(locale, 'topbar.bloodline')}
                  prefixClassName="text-rose-300/90 hover:text-rose-200"
                  value={build.secondaryAscendancyId ?? ''}
                  options={bloodlineOptions}
                  onChange={(secondaryAscendancyId) => setBuildMeta({ secondaryAscendancyId })}
                  fullWidth
                  accent="rose"
                  containerClassName="flex items-center gap-2 pt-0.5 text-xs w-full"
                  buttonClassName={`px-2 py-1.5 text-xs ${
                    build.secondaryAscendancyId ? 'border-rose-500/50 text-rose-200' : ''
                  }`}
                  menuMinWidth={224}
                />
              )}

              {build.game === 'poe2' && (
                <div className="flex items-center justify-between pt-0.5 text-xs">
                  <span className="text-zinc-400">{t(locale, 'topbar.weaponSet')}</span>
                  <div className="flex items-center gap-1 bg-[#0a0c12] p-0.5 rounded border border-[#252b3d]">
                    {(hasThirdWeaponSetState(build) ? [1, 2, 3] as const : [1, 2] as const).map(ws => (
                      <button key={ws} type="button" data-testid={`mobile-weapon-set-${ws}`}
                      aria-pressed={build.activeWeaponSet === ws}
                      aria-label={`${t(locale, 'topbar.weaponSet')} ${getWeaponSetRomanLabel(ws)}`}
                      onClick={() => setBuildMeta({ activeWeaponSet: ws })}
                      className={`px-2 py-0.5 text-xs rounded font-semibold cursor-pointer ${build.activeWeaponSet === ws
                        ? `border ${getPoe2WeaponSetTokens(ws).pillActiveClass}`
                        : `text-zinc-400 ${getPoe2WeaponSetTokens(ws).pillIdleHoverClass}`}`}>
                      {uiText(locale, '武器组', 'Set', '武器組')} {getWeaponSetRomanLabel(ws)}
                    </button>
                  ))}
                  </div>
                </div>
              )}
            </div>

            {/* Quick Actions Grid */}
            <div className="grid grid-cols-2 gap-1.5 text-xs">
              <button
                type="button"
                data-testid="mobile-save-btn"
                onClick={() => {
                  handleQuickSave();
                  setMobileMenuOpen(false);
                }}
                className="flex items-center gap-2 rounded px-2.5 py-2 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-200 font-medium cursor-pointer"
              >
                {justManualSaved ? <Check className="w-3.5 h-3.5 text-emerald-300 shrink-0" /> : <Save className="w-3.5 h-3.5 text-emerald-300 shrink-0" />}
                <span className="truncate">
                  {justManualSaved
                    ? uiText(locale, '已保存', 'Saved', '已儲存')
                    : uiText(locale, '保存当前 BD', 'Save Build', '儲存目前 BD')}
                </span>
              </button>
              <button
                type="button"
                data-testid="mobile-import-btn"
                onClick={() => {
                  setMobileMenuOpen(false);
                  openImportTab();
                }}
                className="flex items-center gap-2 rounded px-2.5 py-2 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/45 text-amber-200 font-medium cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                <span>{uiText(locale, '导入 PoB / BD', 'Import PoB / Build', '匯入 PoB / 流派')}</span>
              </button>
              <button
                type="button"
                data-testid="mobile-library-btn"
                onClick={() => {
                  setMobileMenuOpen(false);
                  openLibraryModal('saved');
                }}
                className="flex items-center gap-2 rounded px-2.5 py-2 bg-[#161b29] hover:bg-[#1f263a] border border-[#2a3147] text-zinc-200 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                <span className="truncate">{uiText(locale, '本地 BD 库', 'Saved Builds', '本地 BD 庫')}</span>
                {savedBuildCount > 0 && <span className="ml-auto px-1 rounded bg-amber-500/20 text-amber-200 font-mono text-[10px]">{savedBuildCount}</span>}
              </button>
              {onOpenCommandPalette && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onOpenCommandPalette();
                  }}
                  className="flex items-center gap-2 rounded px-2.5 py-2 bg-[#161b29] hover:bg-[#1f263a] border border-[#2a3147] text-zinc-200 cursor-pointer"
                >
                  <Search className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                  <span className="truncate">{uiText(locale, '快速搜索', 'Command Search')}</span>
                </button>
              )}
              <button
                type="button"
                disabled={!calcReady || dataLoading}
                onClick={() => {
                  setCardModalOpen(true);
                  setMobileMenuOpen(false);
                }}
                className="flex items-center gap-2 rounded px-2.5 py-2 bg-[#161b29] hover:bg-[#1f263a] border border-[#2a3147] text-amber-200 cursor-pointer"
              >
                <ImageIcon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{uiText(locale, '构筑战报卡片', 'Build Card', '流派戰報卡片')}</span>
              </button>
              <button
                type="button"
                disabled={!calcReady || dataLoading}
                onClick={() => void handleCopyMarkdown()}
                className="flex items-center gap-2 rounded px-2.5 py-2 bg-[#161b29] hover:bg-[#1f263a] border border-[#2a3147] text-sky-200 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{uiText(locale, '复制 MD 摘要', 'Copy Markdown')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  loadSampleBuild(build.game);
                  setMobileMenuOpen(false);
                }}
                className="flex items-center gap-2 rounded px-2.5 py-2 bg-[#161b29] hover:bg-[#1f263a] border border-[#2a3147] text-zinc-300 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t(locale, 'topbar.resetSample')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  createNewBuild(build.game);
                  setMobileMenuOpen(false);
                }}
                className="flex items-center gap-2 rounded px-2.5 py-2 bg-[#161b29] hover:bg-[#1f263a] border border-[#2a3147] text-zinc-300 cursor-pointer"
              >
                <PlusCircle className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t(locale, 'topbar.newBuild')}</span>
              </button>
            </div>

            <button
              type="button"
              data-testid="mobile-autosave-status-btn"
              data-autosave-status={autosaveStatus ?? 'saved'}
              onClick={() => {
                setMobileMenuOpen(false);
                openLibraryModal('drafts');
              }}
              title={autosaveTooltip}
              className={`w-full flex items-center justify-between gap-2 rounded px-3 py-2 text-xs font-medium border transition cursor-pointer ${
                autosaveIsError
                  ? 'bg-rose-500/15 hover:bg-rose-500/25 border-rose-500/50 text-rose-200'
                  : autosaveWarning
                    ? 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-400/50 text-amber-200'
                    : autosaveIsIdle
                      ? 'bg-[#141a26] hover:bg-[#1d2536] border-[#2a3147] text-zinc-300'
                      : 'bg-[#141a26] hover:bg-[#1d2536] border-emerald-500/30 text-emerald-200'
              }`}
            >
              <span className="flex items-center gap-2 min-w-0">
                <span
                  className={`h-2 w-2 rounded-full shrink-0 ${
                    autosaveIsError
                      ? 'bg-rose-400'
                      : autosaveWarning
                        ? 'bg-amber-400'
                        : autosaveIsIdle
                          ? 'bg-zinc-400/70'
                          : 'bg-emerald-400'
                  }`}
                  aria-hidden="true"
                />
                {autosaveIsError ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-300 shrink-0" aria-hidden="true" />
                ) : autosaveWarning ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-300 shrink-0" aria-hidden="true" />
                ) : autosaveIsIdle ? (
                  <History className="w-3.5 h-3.5 text-zinc-400 shrink-0" aria-hidden="true" />
                ) : (
                  <History className="w-3.5 h-3.5 text-emerald-300 shrink-0" aria-hidden="true" />
                )}
                <span className="truncate">{autosaveLabel}</span>
              </span>
              <span className="text-[11px] font-mono text-zinc-400 shrink-0">
                {uiText(
                  locale,
                  `${autosaveSnapshotCount ?? 0} 份快照`,
                  `${autosaveSnapshotCount ?? 0} ${(autosaveSnapshotCount ?? 0) === 1 ? 'snapshot' : 'snapshots'}`,
                  `${autosaveSnapshotCount ?? 0} 份快照`,
                )}
              </span>
            </button>

            <button
              type="button"
              data-testid="mobile-feedback-btn"
              onClick={() => {
                setMobileMenuOpen(false);
                setFeedbackOpen(true);
              }}
              className="w-full flex items-center justify-center gap-2 rounded px-3 py-2 text-xs font-medium bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-200 cursor-pointer"
            >
              <MessageSquarePlus className="w-3.5 h-3.5 shrink-0" />
              <span>{uiText(locale, '问题反馈 / 建议', 'Feedback / Report Bug', '問題回饋 / 建議')}</span>
            </button>

            <button
              type="button"
              data-testid="mobile-changelog-btn"
              onClick={() => {
                setMobileMenuOpen(false);
                openVersionModal();
              }}
              className={`w-full flex items-center justify-between gap-2 rounded px-3 py-2 text-xs font-medium border transition cursor-pointer ${
                availableUpdate || hasUnseenVersion
                  ? 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/45 text-amber-200'
                  : 'bg-[#161b29] hover:bg-[#1f263a] border-[#2a3147] text-zinc-200'
              }`}
            >
              <span className="flex items-center gap-2 min-w-0">
                <Sparkles className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                <span className="truncate">
                  {availableUpdate
                    ? uiText(
                        locale,
                        `发现新版本 v${availableUpdate.latestVersion}`,
                        `New version v${availableUpdate.latestVersion}`,
                        `發現新版本 v${availableUpdate.latestVersion}`,
                      )
                    : uiText(
                        locale,
                        `版本更新日志 · v${APP_VERSION}`,
                        `Release Notes · v${APP_VERSION}`,
                        `版本更新日誌 · v${APP_VERSION}`,
                      )}
                </span>
              </span>
              {(availableUpdate || hasUnseenVersion) && (
                <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-400/20 text-amber-200 border border-amber-400/50 shrink-0">
                  {availableUpdate
                    ? uiText(locale, '更新', 'Update', '更新')
                    : uiText(locale, '新', 'New', '新')}
                </span>
              )}
            </button>

            <GitHubStarButton
              locale={locale}
              variant="mobile"
              onClick={() => setMobileMenuOpen(false)}
            />

            {/* Version footer — mobile bug-report info */}
            <div
              className="pt-2 mt-1 border-t border-[#22283a] flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[10px] font-mono text-zinc-500"
              title={`WebPoB v${APP_VERSION} (${GIT_SHA}) · ${BUILT_AT}`}
            >
              <span className="truncate">
                {t(locale, 'app.title')} v{APP_VERSION} · {GIT_SHA}
              </span>
              <span className="shrink-0">
                {uiText(locale, '构建', 'Build')} {BUILD_DATE}
              </span>
            </div>
          </div>
          <div
            className="flex-1 bg-black/60 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
          />
        </div>
      )}

      {/* Desktop Header (md+) */}
      <div className="hidden md:flex items-center justify-between gap-2 xl:gap-2.5 w-full min-w-0">
      {betaBadge}
      {/* Left: Brand & Game Selector */}
      <div className="flex items-center gap-2 shrink-0">
        <div
          className="flex items-center gap-2 shrink-0"
          title={`${t(locale, 'app.title')} — ${t(locale, 'app.subtitle')}`}
        >
          {brandEmblem('h-7 w-7', 'wp-emblem-desktop')}
          <div className="hidden min-[1800px]:block pob-wordmark whitespace-nowrap">
            {t(locale, 'app.title')}
          </div>
        </div>

        {/* PoE 1 / PoE 2 Dual-Game Toggle */}
        <div className="pob-games flex items-center p-0.5 shrink-0">
          <button
            type="button"
            aria-pressed={build.game === 'poe1'}
            onClick={() => switchGame('poe1')}
            className={`px-1.5 min-[1500px]:px-2.5 py-1 text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
              build.game === 'poe1'
                ? 'text-[var(--lit)]'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {uiText(locale, 'PoE 1', 'PoE 1')}
          </button>
          <button
            type="button"
            aria-pressed={build.game === 'poe2'}
            onClick={() => switchGame('poe2')}
            className={`px-1.5 min-[1500px]:px-2.5 py-1 text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
              build.game === 'poe2'
                ? 'text-[var(--lit)]'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {uiText(locale, 'PoE 2', 'PoE 2')}
          </button>
        </div>
      </div>

      {/* Center: Build Meta (Name, Class, Ascendancy, Level, PoE 2 Weapon Set) */}
      <div
        data-testid="topbar-build-meta"
        className="pob-meta flex-1 flex items-center gap-1 min-[1536px]:gap-2 overflow-x-auto min-w-0"
      >
        <input
          type="text"
          data-testid="topbar-build-name"
          value={activeBuildNameDraft ?? displayBuildName}
          onFocus={() => setEditingBuildName({ rawAtFocus: build.name, value: displayBuildName })}
          onBlur={() => setEditingBuildName(null)}
          onChange={(e) => {
            const next = e.target.value;
            setEditingBuildName((cur) => (cur ? { ...cur, value: next } : cur));
            setBuildMeta({ name: next });
          }}
          className="pob-input rounded px-1.5 min-[1536px]:px-2 py-1 text-xs font-medium min-w-[48px] max-w-[116px] min-[1536px]:max-w-[168px] min-[1680px]:max-w-[216px] flex-1"
          aria-label={uiText(locale, '构筑名称', 'Build Name', '流派名稱')}
        />

        <TopBarSelect
          testId="topbar-class-select"
          ariaLabel={t(locale, 'topbar.class')}
          prefixLabel={t(locale, 'topbar.class')}
          prefixClassName="hidden min-[1360px]:inline text-zinc-400 hover:text-zinc-200"
          value={build.classId}
          options={classOptions}
          onChange={(classId) => setBuildMeta({ classId })}
          buttonClassName="px-1.5 min-[1680px]:px-2 py-1 text-xs shrink-0"
          menuMinWidth={248}
        />

        <TopBarSelect
          testId="topbar-ascendancy-select"
          ariaLabel={t(locale, 'topbar.ascendancy')}
          prefixLabel={t(locale, 'topbar.ascendancy')}
          prefixClassName="hidden min-[1680px]:inline text-zinc-400 hover:text-zinc-200"
          value={build.ascendancyId}
          options={ascendancyOptions}
          onChange={(ascendancyId) => setBuildMeta({ ascendancyId })}
          buttonClassName="px-1.5 min-[1680px]:px-2 py-1 text-xs shrink-0"
          menuMinWidth={176}
        />

        {build.game === 'poe1' && availableBloodlines.length > 0 && (
          <TopBarSelect
            testId="bloodline-ascendancy-select"
            ariaLabel={t(locale, 'topbar.bloodline')}
            prefixLabel={t(locale, 'topbar.bloodline')}
            prefixClassName="text-rose-300/90 hover:text-rose-200"
            value={build.secondaryAscendancyId ?? ''}
            options={bloodlineOptions}
            onChange={(secondaryAscendancyId) => setBuildMeta({ secondaryAscendancyId })}
            accent="rose"
            buttonClassName={`px-1.5 min-[1680px]:px-2 py-1 text-xs shrink-0 max-w-[104px] min-[1680px]:max-w-[132px] ${
              build.secondaryAscendancyId ? 'border-rose-500/50 text-rose-200' : ''
            }`}
            menuMinWidth={224}
          />
        )}

        <div className="flex items-center gap-1 text-xs shrink-0 whitespace-nowrap">
          <span className="text-zinc-400 shrink-0" title={t(locale, 'topbar.level')}>
            <span className="hidden min-[1680px]:inline">{t(locale, 'topbar.level')}</span>
            <span className="min-[1680px]:hidden">{uiText(locale, '级', 'Lv', '級')}</span>
          </span>
          <input
            type="number"
            min={1}
            max={100}
            value={build.level}
            onChange={(e) =>
              setBuildMeta({ level: Math.max(1, Math.min(100, Number(e.target.value) || 1)) })
            }
            className="pob-input rounded px-1 py-1 text-xs w-[52px] text-center shrink-0"
            aria-label={t(locale, 'topbar.level')}
          />
        </div>

        {build.game === 'poe2' && (
          <div className="flex items-center gap-0.5 min-[1680px]:gap-1 bg-[var(--field)] p-0.5 rounded-[var(--small)] border border-[var(--f-edge)] shrink-0 whitespace-nowrap">
            <span className="text-[11px] text-zinc-400 px-1" title={t(locale, 'topbar.weaponSet')}>
              <span className="hidden min-[1680px]:inline">{t(locale, 'topbar.weaponSet')}</span>
              <span className="min-[1680px]:hidden">{uiText(locale, '武器', 'Set', '武器')}</span>
            </span>
            {(hasThirdWeaponSetState(build) ? [1, 2, 3] as const : [1, 2] as const).map(ws => (
              <button key={ws} type="button" data-testid={`topbar-weapon-set-${ws}`}
                aria-pressed={build.activeWeaponSet === ws}
                aria-label={`${t(locale, 'topbar.weaponSet')} ${getWeaponSetRomanLabel(ws)}`}
                title={`${t(locale, 'topbar.weaponSet')} ${getWeaponSetRomanLabel(ws)}`}
                onClick={() => setBuildMeta({ activeWeaponSet: ws })}
                className={`px-1.5 min-[1680px]:px-2 py-0.5 text-xs rounded font-semibold cursor-pointer ${build.activeWeaponSet === ws
                  ? `border ${getPoe2WeaponSetTokens(ws).pillActiveClass}`
                  : `text-zinc-400 ${getPoe2WeaponSetTokens(ws).pillIdleHoverClass}`}`}>
                {getWeaponSetRomanLabel(ws)}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Right: Streamlined 4-Cluster Action Bar */}
      <div className="flex items-center gap-1 min-[1500px]:gap-1.5 shrink-0 whitespace-nowrap">
        {/* Cluster 1: Quick Editor Tools (Search + Undo/Redo) */}
        <div className="flex items-center rounded-[var(--small)] bg-[var(--field)] p-0.5 border border-[var(--f-edge)] shrink-0">
          {onOpenCommandPalette && (
            <button
              type="button"
              onClick={onOpenCommandPalette}
              title={uiText(locale, '打开命令面板 (Ctrl/Cmd+K)', 'Open Command Palette (Ctrl/Cmd+K)', '開啟命令面板 (Ctrl/Cmd+K)')}
              aria-label={uiText(locale, '搜索与命令面板 (Ctrl/Cmd+K)', 'Search & Command Palette (Ctrl/Cmd+K)', '搜尋與命令面板 (Ctrl/Cmd+K)')}
              className="p-1 rounded text-[var(--pob-gold)] hover:bg-[var(--pob-raised)] transition cursor-pointer"
            >
              <Search className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            disabled={!canUndo}
            onClick={undo}
            title={uiText(locale, '撤销 (Ctrl/Cmd+Z)', 'Undo (Ctrl/Cmd+Z)')}
            className="p-1 rounded text-zinc-300 hover:bg-[var(--pob-raised)] disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={redo}
            title={uiText(locale, '重做 (Ctrl/Cmd+Y)', 'Redo (Ctrl/Cmd+Y)')}
            className="p-1 rounded text-zinc-300 hover:bg-[var(--pob-raised)] disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Cluster 2: Import, Save + Autosave Dot Split Pill & Build Library */}
        <button
          type="button"
          data-testid="topbar-import-btn"
          onClick={() => openImportTab()}
          title={importTitle}
          aria-label={importTitle}
          className="pob-primary px-2.5 py-1 text-xs cursor-pointer shrink-0 flex items-center gap-1 whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden min-[1024px]:inline">{uiText(locale, '导入', 'Import', '匯入')}</span>
        </button>
        <div
          data-testid="topbar-save-group"
          className={`flex items-center rounded border overflow-hidden shrink-0 transition ${
            autosaveIsError
              ? 'border-rose-500/50'
              : autosaveWarning
                ? 'border-amber-400/55'
                : justManualSaved
                  ? 'border-emerald-400/60'
                  : 'border-emerald-500/35'
          }`}
        >
          <button
            type="button"
            data-testid="topbar-save-btn"
            onClick={handleQuickSave}
            title={uiText(
              locale,
              '保存当前构筑到本地 BD 库 (Ctrl/Cmd+S)',
              'Save build to local library (Ctrl/Cmd+S)',
              '儲存目前流派到本地 BD 庫 (Ctrl/Cmd+S)',
            )}
            aria-label={uiText(
              locale,
              '保存当前构筑 (Ctrl/Cmd+S)',
              'Save build (Ctrl/Cmd+S)',
              '儲存目前流派 (Ctrl/Cmd+S)',
            )}
            className={`flex items-center gap-1 px-2 py-1 text-xs text-emerald-200 transition cursor-pointer whitespace-nowrap ${
              justManualSaved
                ? 'bg-emerald-500/20 hover:bg-emerald-500/25'
                : 'bg-emerald-500/10 hover:bg-emerald-500/20'
            }`}
          >
            {justManualSaved ? (
              <Check className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
            ) : (
              <Save className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
            )}
            <span className="hidden min-[1280px]:inline">
              {justManualSaved
                ? uiText(locale, '已保存', 'Saved', '已儲存')
                : uiText(locale, '保存', 'Save', '儲存')}
            </span>
          </button>
          <span
            className={`w-px self-stretch ${
              autosaveIsError
                ? 'bg-rose-500/40'
                : autosaveWarning
                  ? 'bg-amber-400/40'
                  : 'bg-emerald-500/25'
            }`}
            aria-hidden="true"
          />
          <button
            type="button"
            data-testid="autosave-status-btn"
            data-autosave-status={autosaveStatus ?? 'saved'}
            onClick={() => openLibraryModal('drafts')}
            title={autosaveTooltip}
            aria-label={autosaveTooltip}
            className={`flex items-center gap-1 px-1.5 py-1 text-xs transition cursor-pointer whitespace-nowrap ${
              autosaveIsError
                ? 'text-rose-200 bg-rose-500/15 hover:bg-rose-500/25'
                : autosaveWarning
                  ? 'text-amber-200 bg-amber-500/15 hover:bg-amber-500/25'
                  : autosaveIsIdle
                    ? 'text-zinc-300 bg-emerald-500/10 hover:bg-zinc-500/20'
                    : 'text-emerald-200/90 bg-emerald-500/10 hover:bg-emerald-500/20'
            }`}
          >
            {autosaveIsError ? (
              <>
                <AlertTriangle className="w-3.5 h-3.5 text-rose-300 shrink-0" aria-hidden="true" />
                <span className="hidden 2xl:inline">{autosaveLabel}</span>
                <span className="sr-only 2xl:hidden">{autosaveLabel}</span>
              </>
            ) : autosaveWarning ? (
              <>
                <AlertTriangle className="w-3.5 h-3.5 text-amber-300 shrink-0" aria-hidden="true" />
                <span className="hidden 2xl:inline">{autosaveLabel}</span>
                <span className="sr-only 2xl:hidden">{autosaveLabel}</span>
              </>
            ) : autosaveIsIdle ? (
              <>
                <History className="w-3 h-3 shrink-0 opacity-80" aria-hidden="true" />
                <span className="h-2 w-2 rounded-full bg-zinc-400/70 shrink-0" aria-hidden="true" />
                <span className="sr-only">{autosaveLabel}</span>
              </>
            ) : (
              <>
                <History className="w-3 h-3 shrink-0 opacity-80" aria-hidden="true" />
                <span className="h-2 w-2 rounded-full bg-emerald-400 shrink-0" aria-hidden="true" />
                <span className="sr-only">{autosaveLabel}</span>
              </>
            )}
          </button>
        </div>

        <button
          type="button"
          data-testid="topbar-library-btn"
          onClick={() => openLibraryModal('saved')}
          title={uiText(locale, '本地 BD 库', 'Saved Builds', '本地 BD 庫')}
          className={`flex items-center gap-1 rounded px-1.5 py-1 text-xs border transition cursor-pointer shrink-0 text-zinc-200 hover:bg-amber-500/20 ${
            justManualSaved
              ? 'border-amber-400/70 bg-amber-500/15 shadow-[0_0_10px_rgba(245,158,11,0.22)]'
              : 'bg-[#1a1f2e] border-[#2c3348]'
          }`}
        >
          <FolderOpen className="w-3.5 h-3.5 text-amber-300" />
          <span className="hidden min-[1024px]:inline">{uiText(locale, 'BD库', 'Builds', 'BD庫')}</span>
          {savedBuildCount > 0 && (
            <span data-testid="topbar-library-count" className="px-1 rounded bg-amber-500/20 text-amber-200 font-mono text-[10px] tabular-nums">{savedBuildCount}</span>
          )}
        </button>
        <button
          type="button"
          data-testid="topbar-new-build-btn"
          onClick={() => createNewBuild(build.game)}
          title={t(locale, 'topbar.newBuild')}
          aria-label={t(locale, 'topbar.newBuild')}
          className="flex items-center gap-1 rounded px-2 py-1 text-xs text-zinc-200 bg-[#1a1f2e] hover:bg-[#242b3f] border border-[#2c3348] transition cursor-pointer shrink-0"
        >
          <PlusCircle className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
          <span className="hidden min-[1800px]:inline">{uiText(locale, '新建', 'New', '新建')}</span>
        </button>

        {/* Cluster 3: Unified Share + Card Split Button & More Menu */}
        <div className="relative flex items-center rounded border border-sky-500/40 bg-sky-500/12 shrink-0">
          <button
            type="button"
            onClick={() => void handleCopyShareUrl()}
            title={uiText(locale, '复制直达分享链接 (#pob=...)', 'Copy Shareable URL (#pob=...)')}
            className="flex items-center gap-1 px-2 py-1 text-xs text-sky-200 hover:bg-sky-500/22 transition cursor-pointer rounded-l"
          >
            {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Link2 className="w-3.5 h-3.5" />}
            <span className="hidden min-[1800px]:inline">
              {copiedUrl
                ? uiText(locale, '已复制', 'Copied')
                : uiText(locale, '分享', 'Share')}
            </span>
          </button>
          <span className="w-px self-stretch bg-sky-500/30" aria-hidden="true" />
          <button
            type="button"
            data-testid="topbar-card-btn"
            onClick={() => {
              setMoreMenuOpen(false);
              setLangMenuOpen(false);
              setCardMenuOpen((v) => !v);
            }}
            title={uiText(locale, '导出 PNG 构筑卡片 / Markdown 摘要', 'Export Build Card (PNG / Markdown)', '匯出 PNG 流派戰報卡片 / Markdown 摘要')}
            aria-label={uiText(locale, '导出战报卡片与摘要', 'Export build card and summary', '匯出戰報卡片與摘要')}
            aria-expanded={cardMenuOpen}
            className="flex items-center px-1.5 py-1 text-xs text-sky-200 hover:bg-sky-500/22 transition cursor-pointer rounded-r"
          >
            {copiedMd ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <ChevronDown className="w-3.5 h-3.5 opacity-85" />}
          </button>
          {cardMenuOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setCardMenuOpen(false)} />
              <div className="pob-menu absolute right-0 top-9 z-50 w-56 space-y-1 text-xs">
                <button
                  type="button"
                  data-testid="topbar-open-card-modal"
                  disabled={!calcReady || dataLoading}
                  onClick={() => {
                    setCardModalOpen(true);
                    setCardMenuOpen(false);
                  }}
                  className="pob-menu-option w-full flex items-center gap-2 px-2.5 py-1.5 text-amber-200 font-medium cursor-pointer text-left"
                >
                  <ImageIcon className="w-3.5 h-3.5 shrink-0" />
                  {uiText(locale, '预览并导出战报卡片', 'Preview & Export Card', '預覽並匯出戰報卡片')}
                </button>
                <button
                  type="button"
                  disabled={!calcReady || dataLoading}
                  onClick={() => {
                    void handleDownloadPng();
                    setCardMenuOpen(false);
                  }}
                  className="pob-menu-option w-full flex items-center gap-2 px-2.5 py-1.5 text-zinc-200 cursor-pointer text-left"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  {uiText(locale, '直接下载 PNG 卡片', 'Quick Download PNG', '直接下載 PNG 卡片')}
                </button>
                <button
                  type="button"
                  disabled={!calcReady || dataLoading}
                  onClick={() => void handleCopyMarkdown()}
                  className="pob-menu-option w-full flex items-center gap-2 px-2.5 py-1.5 text-sky-200 cursor-pointer text-left"
                >
                  <FileText className="w-3.5 h-3.5 shrink-0" />
                  {uiText(locale, '复制 Markdown 摘要', 'Copy Markdown Summary', '複製 Markdown 摘要')}
                </button>
              </div>
            </>
          )}
        </div>

        {/* More Build Actions Menu (New Build, Reset Sample, Draft History) */}
        <div className="relative">
          <button
            type="button"
            data-testid="topbar-more-btn"
            onClick={() => {
              setCardMenuOpen(false);
              setLangMenuOpen(false);
              setMoreMenuOpen((v) => !v);
            }}
            title={uiText(locale, '更多构筑操作（载入示例 / 草稿历史）', 'More build actions (Load Sample / Draft History)', '更多流派操作（載入範例 / 草稿歷史）')}
            aria-label={uiText(locale, '更多构筑操作', 'More build actions', '更多流派操作')}
            aria-expanded={moreMenuOpen}
            className="pob-action flex items-center justify-center px-1.5 py-1 text-xs bg-[var(--btn)] border border-[var(--f-edge)] cursor-pointer shrink-0"
          >
            <MoreHorizontal className="w-3.5 h-3.5" />
          </button>
          {moreMenuOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setMoreMenuOpen(false)} />
              <div
                data-testid="topbar-more-menu"
                className="pob-menu absolute right-0 top-9 z-50 w-52 space-y-1 text-xs"
              >
                <button
                  type="button"
                  data-testid="topbar-reset-sample-btn"
                  onClick={() => {
                    loadSampleBuild(build.game);
                    setMoreMenuOpen(false);
                  }}
                  className="pob-menu-option w-full flex items-center gap-2 px-2.5 py-1.5 text-zinc-200 cursor-pointer text-left"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                  <span>{t(locale, 'topbar.resetSample')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    openLibraryModal('drafts');
                    setMoreMenuOpen(false);
                  }}
                  className="pob-menu-option w-full flex items-center gap-2 px-2.5 py-1.5 text-emerald-200 cursor-pointer text-left"
                >
                  <History className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                  <span>{uiText(locale, '查看自动保存草稿', 'Auto-Saved Drafts', '查看自動儲存草稿')}</span>
                </button>
                <div className="min-[1360px]:hidden pt-1 mt-1 border-t border-[var(--pob-line)]">
                  <GitHubStarButton
                    locale={locale}
                    variant="mobile"
                    onClick={() => setMoreMenuOpen(false)}
                  />
                </div>
              </div>
            </>
          )}
        </div>

        <span className="hidden min-[1360px]:block w-px h-4 bg-[var(--pob-line)]" aria-hidden="true" />

        {/* Cluster 4: Language, Feedback, GitHub & Version */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setCardMenuOpen(false);
              setMoreMenuOpen(false);
              setLangMenuOpen((v) => !v);
            }}
            className="flex items-center gap-1 rounded-[var(--small)] px-2 py-1 text-xs font-semibold bg-[var(--fade)] hover:bg-amber-500/20 text-[var(--lit)] border border-[var(--hair)] transition cursor-pointer whitespace-nowrap"
            aria-label={uiText(locale, '切换语言', 'Language switcher', '切換語言')}
            aria-expanded={langMenuOpen}
          >
            <Globe className="w-3.5 h-3.5" />
            <span>{currentLocaleOption.shortLabel}</span>
            <ChevronDown className="w-3 h-3 opacity-75" />
          </button>
          {langMenuOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setLangMenuOpen(false)} />
              <div className="pob-menu absolute right-0 top-9 z-50 w-44 space-y-0.5 text-xs">
                {LOCALE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setLocale(opt.id);
                      setLangMenuOpen(false);
                    }}
                    className={`pob-menu-option w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left cursor-pointer ${
                      locale === opt.id
                        ? 'bg-[var(--fade)] text-[var(--accent)] font-semibold'
                        : ''
                    }`}
                  >
                    <span className="flex items-center gap-1.5">
                      {locale === opt.id ? <Check className="w-3 h-3 text-[var(--accent)]" /> : <span className="w-3" />}
                      {opt.label}
                    </span>
                    <span className="text-[10px] text-zinc-400">{opt.sub}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        <button
          type="button"
          data-testid="topbar-feedback-btn"
          onClick={() => setFeedbackOpen(true)}
          title={uiText(locale, '问题反馈与建议（免登录直提，支持贴图）', 'Feedback & Bug Report (no login, screenshot paste)', '問題回饋與建議（免登入直提，支援貼圖）')}
          className="flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-emerald-950 bg-emerald-400 hover:bg-emerald-300 border border-emerald-300/80 shadow-[0_0_12px_rgba(52,211,153,0.35)] transition cursor-pointer whitespace-nowrap"
        >
          <MessageSquarePlus className="w-3.5 h-3.5 shrink-0" />
          <span className="sr-only min-[1500px]:not-sr-only">{uiText(locale, '反馈', 'Feedback', '回饋')}</span>
        </button>

        <div className="hidden min-[1360px]:flex shrink-0">
          <GitHubStarButton locale={locale} />
        </div>

        {availableUpdate ? (
          <button
            type="button"
            data-testid="topbar-update-btn"
            onClick={openVersionModal}
            title={uiText(
              locale,
              `发现新版本 v${availableUpdate.latestVersion}，点击查看更新内容与刷新`,
              `New version v${availableUpdate.latestVersion} available — click to view changes`,
              `發現新版本 v${availableUpdate.latestVersion}，點擊查看更新內容與重新整理`,
            )}
            className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold text-amber-100 bg-amber-500/25 hover:bg-amber-500/35 border border-amber-400/80 shadow-[0_0_14px_rgba(245,158,11,0.3)] transition cursor-pointer whitespace-nowrap"
          >
            <span className="relative flex h-2 w-2 shrink-0">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-300 opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-400" />
            </span>
            <Sparkles className="w-3.5 h-3.5 text-amber-300 shrink-0" />
            <span>
              {uiText(locale, '有更新', 'Update', '有更新')}
              <span className="hidden min-[1680px]:inline font-mono ml-1 text-amber-200">
                v{availableUpdate.latestVersion}
              </span>
            </span>
          </button>
        ) : (
          <button
            type="button"
            data-testid="topbar-version-btn"
            data-unseen={hasUnseenVersion ? 'true' : 'false'}
            onClick={openVersionModal}
            title={
              hasUnseenVersion
                ? uiText(
                    locale,
                    `已更新至 v${APP_VERSION}，点击查看版本更新内容与检查更新`,
                    `Updated to v${APP_VERSION} — click to view release notes or check for updates`,
                    `已更新至 v${APP_VERSION}，點擊查看版本更新內容與檢查更新`,
                  )
                : uiText(
                    locale,
                    `当前版本 v${APP_VERSION} (${GIT_SHA}) · 点击查看更新日志与检查更新`,
                    `Current version v${APP_VERSION} (${GIT_SHA}) · click for release notes & updates`,
                    `目前版本 v${APP_VERSION} (${GIT_SHA}) · 點擊查看更新日誌與檢查更新`,
                  )
            }
            className={`flex items-center gap-1 rounded-md px-1.5 xl:px-2 py-1 text-[11px] font-mono transition cursor-pointer whitespace-nowrap border ${
              hasUnseenVersion
                ? 'font-semibold text-amber-100 bg-amber-500/20 hover:bg-amber-500/30 border-amber-400/75 shadow-[0_0_12px_rgba(245,158,11,0.24)]'
                : 'text-zinc-300 bg-[#161b29] hover:bg-[#1f263a] hover:text-amber-200 border-[#2c3348] hover:border-amber-500/45'
            }`}
          >
            {hasUnseenVersion && (
              <span className="relative flex h-1.5 w-1.5 shrink-0">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-300 opacity-75" />
                <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-amber-400" />
              </span>
            )}
            <span>v{APP_VERSION}</span>
          </button>
        )}
      </div>
      </div>
      {/* The header is hidden in tree focus mode, but shortcuts can still open the library. */}
      {libraryOpen && createPortal(
        <div className="fixed inset-0 z-50 pointer-events-none flex items-center justify-center [&>*]:pointer-events-auto">
          <ErrorBoundary
            scope="panel"
            locale={locale}
            activeTab="build-library"
            game={build.game}
            buildName={build.name}
            resetKeys={[libraryOpen, libraryInitialTab]}
            onDismiss={closeLibraryModal}
            onResetBuild={() => loadSampleBuild(build.game)}
          >
            <Suspense fallback={null}>
              <BuildLibraryModal
                open={libraryOpen}
                initialTab={libraryInitialTab}
                highlightBuildId={libraryHighlightBuildId}
                onClose={closeLibraryModal}
              />
            </Suspense>
          </ErrorBoundary>
        </div>,
        document.body,
      )}
      {feedbackOpen && (
        <div className="fixed inset-0 z-[100] pointer-events-none flex items-center justify-center [&>*]:pointer-events-auto">
          <ErrorBoundary
            scope="panel"
            locale={locale}
            activeTab="feedback"
            game={build.game}
            buildName={build.name}
            resetKeys={[feedbackOpen]}
            onDismiss={() => setFeedbackOpen(false)}
            onResetBuild={() => loadSampleBuild(build.game)}
          >
            <Suspense fallback={null}>
              <FeedbackModal
                open={feedbackOpen}
                onClose={() => setFeedbackOpen(false)}
                appVersion={APP_VERSION}
                gitSha={GIT_SHA}
              />
            </Suspense>
          </ErrorBoundary>
        </div>
      )}
      {updateModalOpen && (
        <div className="fixed inset-0 z-50 pointer-events-none flex items-center justify-center [&>*]:pointer-events-auto">
          <ErrorBoundary
            scope="panel"
            locale={locale}
            activeTab="update-notes"
            game={build.game}
            buildName={build.name}
            resetKeys={[updateModalOpen]}
            onDismiss={() => {
              setUpdateModalOpen(false);
              clearCheckFeedback();
            }}
            onResetBuild={() => loadSampleBuild(build.game)}
          >
            <Suspense fallback={null}>
              <UpdateNotesModal
                open={updateModalOpen}
                update={availableUpdate}
                currentVersion={APP_VERSION}
                currentGitSha={GIT_SHA}
                builtAt={BUILT_AT}
                bundledEntries={APP_CHANGELOG}
                checking={checkingUpdate}
                checkFeedback={checkFeedback}
                onCheckNow={checkNow}
                onClose={() => {
                  setUpdateModalOpen(false);
                  clearCheckFeedback();
                }}
              />
            </Suspense>
          </ErrorBoundary>
        </div>
      )}
      {cardModalOpen && (
        <div className="fixed inset-0 z-50 pointer-events-none flex items-center justify-center [&>*]:pointer-events-auto">
          <ErrorBoundary
            scope="panel"
            locale={locale}
            activeTab="build-card"
            game={build.game}
            buildName={build.name}
            resetKeys={[cardModalOpen]}
            onDismiss={() => setCardModalOpen(false)}
            onResetBuild={() => loadSampleBuild(build.game)}
          >
            <Suspense fallback={null}>
              <BuildCardModal
                open={cardModalOpen}
                onClose={() => setCardModalOpen(false)}
                build={build}
                calc={calc}
                locale={locale}
              />
            </Suspense>
          </ErrorBoundary>
        </div>
      )}
    </header>
  );
}

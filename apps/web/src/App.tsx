import type { Build, Locale } from '@webpob/core';
import { hasThirdWeaponSetState } from '@webpob/core';
import { Fragment, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { hasOfficialTreeLoaded } from '@webpob/data';
import {
  Activity,
  Calculator,
  FileText,
  GitBranch,
  Hammer,
  History,
  Import,
  Loader2,
  LayoutDashboard,
  GitCompare,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Shield,
  Sliders,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { t, type MessageKey, uiText } from '@webpob/i18n';
import { installDraftAutosaveLifecycle, useWebPobStore, type ActiveTab } from './store/useWebPobStore';
import { importBuildInWorker } from './workers/importPobWorkerClient';
import { TopBar } from './components/TopBar';
import { SidebarStats } from './components/SidebarStats';
import { PassiveTreeCanvas } from './components/PassiveTreeCanvas';
import { ErrorBoundary } from './components/ErrorBoundary';
import {
  formatStaleAssetBannerMessage,
  getStaleAssetDetected,
  getStaleAssetFlushState,
  lazyWithRetry,
  subscribeStaleAssetFlushState,
  subscribeStaleAssetRecovery,
  type StaleAssetFlushState,
} from './utils/lazyWithRetry';
import { buildCleanReloadUrl, refreshAppPreservingBuild } from './utils/updateChecker';
import {
  clearImportedUrlSignature,
  clearPreserveDraftLatch,
  computeUrlImportSignature,
  decodeHashPobCode,
  markUrlImported,
  shouldSkipAlreadyImportedUrl,
} from './storage/draftAutosave';
import { formatRemoteImportError } from './utils/importErrors';
import { formatDefaultBuildName } from './utils/buildDisplayLabels';
import type { CommandPaletteMode } from './components/CommandPaletteModal';
import { BuildInspectorProvider } from './components/BuildInspector';
import { containDialog } from './utils/experienceDialog';
import { formatCompactChromeDps, readDesktopStatsCollapsed, shouldHandleTreeFocusShortcut, writeDesktopStatsCollapsed } from './utils/desktopWorkspaceChrome';
import { hasAlliesWorkspace } from './utils/alliesWorkspace';
import { craftCodeFromLocation, resolveValidatedCraftShareLocation, stripCraftCodeFromUrl } from './storage/craftStorage';

const BuildOverview = lazyWithRetry(() => import('./components/BuildOverview').then(m => ({ default: m.BuildOverview })));
const BuildCompare = lazyWithRetry(() => import('./components/BuildCompare').then(m => ({ default: m.BuildCompare })));

const CommandPaletteModal = lazyWithRetry(() =>
  import('./components/CommandPaletteModal').then((m) => ({ default: m.CommandPaletteModal })),
);
const LabsModal = lazyWithRetry(() => import('./components/LabsModal').then(m => ({ default: m.LabsModal })));

const SkillsTab = lazyWithRetry(() => import('./components/SkillsTab').then((m) => ({ default: m.SkillsTab })));
const AlliesTab = lazyWithRetry(() => import('./components/AlliesTab').then((m) => ({ default: m.AlliesTab })));
const ItemsTab = lazyWithRetry(() => import('./components/ItemsTab').then((m) => ({ default: m.ItemsTab })));
const CraftingSimulatorTab = lazyWithRetry(() =>
  import('./components/poe2/CraftingSimulatorTab').then((m) => ({ default: m.CraftingSimulatorTab })),
);
const CalcsTab = lazyWithRetry(() => import('./components/CalcsTab').then((m) => ({ default: m.CalcsTab })));
const ConfigTab = lazyWithRetry(() => import('./components/ConfigTab').then((m) => ({ default: m.ConfigTab })));
const ImportExportTab = lazyWithRetry(() =>
  import('./components/ImportExportTab').then((m) => ({ default: m.ImportExportTab })),
);
const NotesTab = lazyWithRetry(() => import('./components/NotesTab').then((m) => ({ default: m.NotesTab })));

const NAV_TABS: Array<{ id: ActiveTab; labelKey: MessageKey; icon: typeof GitBranch }> = [
  { id: 'tree', labelKey: 'nav.tree', icon: GitBranch },
  { id: 'skills', labelKey: 'nav.skills', icon: Sparkles },
  { id: 'items', labelKey: 'nav.items', icon: Shield },
  { id: 'calcs', labelKey: 'nav.calcs', icon: Calculator },
  { id: 'config', labelKey: 'nav.config', icon: Sliders },
  { id: 'import', labelKey: 'nav.import', icon: Import },
  { id: 'notes', labelKey: 'nav.notes', icon: FileText },
];

function stripConsumedImportUrlParams(): void {
  try {
    const cleanUrl = buildCleanReloadUrl(window.location.href);
    const parsedClean = new URL(cleanUrl);
    if (parsedClean.hash.startsWith('#/share/')) {
      parsedClean.hash = '';
    }
    const finalUrl = parsedClean.toString();
    if (finalUrl !== window.location.href) {
      window.history.replaceState(null, '', finalUrl);
    }
  } catch {
    // ignore history errors
  }
}

export function formatManualSaveErrorMessage(rawError: string, locale: Locale): string {
  const trimmed = typeof rawError === 'string' ? rawError.trim() : '';
  if (!trimmed) {
    return uiText(
      locale,
      '保存失败：浏览器本地存储不可用或已满，请先导出 PoB 分享码备份。',
      'Save failed: browser storage is unavailable or full. Please export your PoB code as a backup.',
      '儲存失敗：瀏覽器本地儲存無法寫入或已滿，請先匯出 PoB 分享碼備份。',
    );
  }
  if (/^(保存已取消|儲存已取消|Save skipped)|superseded/i.test(trimmed)) {
    return uiText(
      locale,
      '保存已取消：本地构筑库中已存在更新版本的同构筑记录，请刷新后重试。',
      'Save skipped: a newer version of this build is already saved in the library. Refresh and try again.',
      '儲存已取消：本地流派庫中已存在更新版本的同流派紀錄，請重新整理後重試。',
    );
  }
  if (/^(切换失败|切換失敗|Switch cancelled)/i.test(trimmed)) {
    return uiText(
      locale,
      '切换失败：无法备份当前构筑，已保留您的编辑，请先导出 PoB 分享码。',
      'Switch cancelled: unable to back up your current build. Your edits are preserved — please export your PoB code first.',
      '切換失敗：無法備份目前流派，已保留您的編輯，請先匯出 PoB 分享碼。',
    );
  }
  if (/^(已取消刷新|已取消重新整理|Refresh cancelled)/i.test(trimmed)) {
    return uiText(
      locale,
      '已取消刷新：浏览器本地存储不可用或已满，请先导出 PoB 分享码备份后再手动刷新。',
      'Refresh cancelled: browser storage is blocked or full. Please export your PoB code first.',
      '已取消重新整理：瀏覽器本地儲存無法寫入或已滿，請先匯出 PoB 分享碼備份後再手動重新整理。',
    );
  }
  if (/^(保存失败|儲存失敗|Save failed)/i.test(trimmed)) {
    if (locale === 'en' && !/[\u4e00-\u9fff]/.test(trimmed)) {
      return trimmed;
    }
    if (locale === 'zh-CN' && /^保存失败/.test(trimmed) && !/[A-Za-z]{4,}/.test(trimmed.replace(/PoB/g, ''))) {
      return trimmed;
    }
    if (locale === 'zh-TW' && /^儲存失敗/.test(trimmed) && !/[A-Za-z]{4,}/.test(trimmed.replace(/PoB/g, ''))) {
      return trimmed;
    }
  }
  if (/quota|storage.*full|exceeded/i.test(trimmed)) {
    return uiText(
      locale,
      '保存失败：浏览器本地存储空间已满，请清理空间或先导出 PoB 分享码备份。',
      'Save failed: browser storage quota is full. Please free up space or export your PoB code as a backup.',
      '儲存失敗：瀏覽器本地儲存空間已滿，請清理空間或先匯出 PoB 分享碼備份。',
    );
  }
  if (/security|denied|blocked|permission|private|access/i.test(trimmed)) {
    return uiText(
      locale,
      '保存失败：当前浏览器模式禁止写入本地存储（如隐私/无痕模式），请先导出 PoB 分享码备份。',
      'Save failed: browser storage is blocked (e.g. private browsing restrictions). Please export your PoB code as a backup.',
      '儲存失敗：目前瀏覽器模式禁止寫入本地儲存（如私密/無痕模式），請先匯出 PoB 分享碼備份。',
    );
  }
  return uiText(
    locale,
    '保存失败：浏览器本地存储不可用或已满，请先导出 PoB 分享码备份。',
    'Save failed: browser storage is unavailable or full. Please export your PoB code as a backup.',
    '儲存失敗：瀏覽器本地儲存無法寫入或已滿，請先匯出 PoB 分享碼備份。',
  );
}

export function formatRecoverableDraftTimestamp(savedAt: unknown, locale: Locale): string {
  if (typeof savedAt !== 'number' || !Number.isFinite(savedAt) || savedAt <= 0) {
    return '';
  }
  try {
    const date = new Date(savedAt);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString(locale);
  } catch {
    return '';
  }
}

export { formatStaleAssetBannerMessage };

// Only an explicit Load may start the protected game switch. Keep stale URL
// decisions from acting on a newer link, including while craft data is loading.
export async function reviewCraftShare(isCurrent: () => boolean, onInvalid: (message: string) => void) {
  const code = craftCodeFromLocation(window.location);
  if (code === null) return null;
  const current = () => isCurrent() && craftCodeFromLocation(window.location) === code;
  const resolved = await resolveValidatedCraftShareLocation(window.location);
  if (!current() || resolved.status === 'none') return null;
  const dismiss = () => {
    const url = stripCraftCodeFromUrl(window.location, code);
    if (url) window.history.replaceState(window.history.state, '', url);
  };
  const store = useWebPobStore.getState();
  if (resolved.status === 'invalid') {
    dismiss();
    onInvalid(uiText(store.locale,
      '无效的做装方案分享码，已保留当前构筑。',
      'Invalid craft plan share code. Your current build was kept unchanged.',
      '無效的做裝方案分享碼，已保留目前流派。'));
    return null;
  }
  if (store.build.game === 'poe2') store.setActiveTab('craft');
  return {
    name: resolved.plan.name,
    decide(load: boolean) {
      if (!current()) return null;
      dismiss();
      if (!load) return null;
      const active = useWebPobStore.getState();
      if (active.build.game !== 'poe2') active.switchGame('poe2');
      return { ...resolved, sourceBuild: active.build };
    },
  };
}

type CraftOffer = NonNullable<Awaited<ReturnType<typeof reviewCraftShare>>>;

export function App() {
  const { locale, activeTab, setActiveTab, switchGame, treeFocusMode, setTreeFocusMode, toggleTreeFocusMode, buildSessionEpoch, build, calc, calcReady, dataLoading, ensureOfficialDataLoaded, ensureBuildCodecDataLoaded, ensureSecondaryDataLoaded, replaceBuild, loadSampleBuild, saveCurrentBuildToLibrary, lastManualSavedAt, lastManualSavedName, lastManualSavedId, lastManualSavedBuild, savedBuildCount, openBuildLibraryModal, lastManualSaveError, clearManualSaveError, recoverableDraft, acceptRecoverableDraft, dismissRecoverableDraft, undo, redo } =
    useWebPobStore();
  const showAlliesTab = useMemo(() => hasAlliesWorkspace(build, calc), [build, calc]);
  const shortcutTabs = useMemo(() => {
    const tabs = [...NAV_TABS];
    if (build.game === 'poe2') tabs.splice(3, 0, { id: 'craft', labelKey: 'nav.craft', icon: Hammer });
    return tabs;
  }, [build.game]);
  const visibleNavTabs = useMemo(() => {
    if (!showAlliesTab) return shortcutTabs;
    const tabs = [...shortcutTabs];
    tabs.splice(2, 0, { id: 'allies', labelKey: 'nav.allies', icon: Users });
    return tabs;
  }, [shortcutTabs, showAlliesTab]);
  const isTreeFocusActive = activeTab === 'tree' && treeFocusMode;
  // Resolve localStorage inside the helper's try/catch: its getter can throw too.
  const [desktopStatsCollapsed, setDesktopStatsCollapsed] = useState<boolean>(() => readDesktopStatsCollapsed());
  const toggleDesktopStats = useCallback(() => {
    setDesktopStatsCollapsed(collapsed => !collapsed);
  }, []);
  useEffect(() => { writeDesktopStatsCollapsed(desktopStatsCollapsed); }, [desktopStatsCollapsed]);
  const [hashToast, setHashToast] = useState<string | null>(null);
  const hashToastTimerRef = useRef<number | null>(null);
  const showHashToast = useCallback((name: string, durationMs = 4500) => {
    if (hashToastTimerRef.current !== null) {
      window.clearTimeout(hashToastTimerRef.current);
    }
    setHashToast(name);
    hashToastTimerRef.current = window.setTimeout(() => {
      hashToastTimerRef.current = null;
      setHashToast(null);
    }, durationMs);
  }, []);
  useEffect(() => {
    return () => {
      if (hashToastTimerRef.current !== null) {
        window.clearTimeout(hashToastTimerRef.current);
        hashToastTimerRef.current = null;
      }
    };
  }, []);
  const [manualSaveToast, setManualSaveToast] = useState<{ name: string; id: string | null; build: Build } | null>(null);
  const [toastHovered, setToastHovered] = useState(false);
  const [toastFocused, setToastFocused] = useState(false);
  const toastRemaining = useRef(4500);
  const [manualSaveErrorToast, setManualSaveErrorToast] = useState<string | null>(null);
  const urlImportGenRef = useRef(0);
  useEffect(() => {
    if (!lastManualSavedAt || !lastManualSavedName) return;
    setManualSaveErrorToast(null);
    const snapshot = lastManualSavedBuild ?? useWebPobStore.getState().build;
    setManualSaveToast({ name: lastManualSavedName, id: lastManualSavedId, build: snapshot });
    toastRemaining.current = 4500;
  }, [lastManualSavedAt, lastManualSavedName, lastManualSavedId, lastManualSavedBuild]);
  useEffect(() => {
    if (!manualSaveToast) {
      setToastHovered(false);
      setToastFocused(false);
      return;
    }
    if (toastHovered || toastFocused) return;
    const start = Date.now();
    const timer = window.setTimeout(() => setManualSaveToast(null), toastRemaining.current);
    return () => {
      window.clearTimeout(timer);
      toastRemaining.current -= Date.now() - start;
    };
  }, [manualSaveToast, lastManualSavedAt, toastHovered, toastFocused]);
  useEffect(() => {
    if (!lastManualSaveError) return;
    setManualSaveToast(null);
    setManualSaveErrorToast(lastManualSaveError);
    const timer = window.setTimeout(() => {
      setManualSaveErrorToast(null);
      clearManualSaveError();
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [lastManualSaveError, clearManualSaveError]);
  const [labsOpen, setLabsOpen] = useState(false);
  const openLabs = useCallback(() => setLabsOpen(true), []);
  const closeLabs = useCallback(() => setLabsOpen(false), []);
  const [importErrorToast, setImportErrorToast] = useState<string | null>(null);
  const [staleAssetDetected, setStaleAssetDetected] = useState<boolean>(() => getStaleAssetDetected());
  const [staleAssetFlushState, setStaleAssetFlushState] = useState<StaleAssetFlushState>(() => getStaleAssetFlushState());
  const [staleAssetDismissed, setStaleAssetDismissed] = useState(false);
  const [refreshingStaleAsset, setRefreshingStaleAsset] = useState(false);
  const [restoringRecoverableDraft, setRestoringRecoverableDraft] = useState(false);
  const [mobileStatsOpen, setMobileStatsOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const mobileDialog = useRef<HTMLDivElement>(null);
  const closeMobile = useCallback(() => { setMobileStatsOpen(false); setMoreOpen(false); }, []);
  useEffect(() => (mobileStatsOpen || moreOpen) && mobileDialog.current ? containDialog(mobileDialog.current, closeMobile) : undefined, [mobileStatsOpen, moreOpen, closeMobile]);

  useEffect(() => installDraftAutosaveLifecycle(), []);
  useEffect(() => {
    const unsubRecovery = subscribeStaleAssetRecovery((detected) => {
      setStaleAssetDetected(detected);
      if (detected) setStaleAssetDismissed(false);
    });
    const unsubFlush = subscribeStaleAssetFlushState((state) => {
      setStaleAssetFlushState(state);
    });
    const currentDetected = getStaleAssetDetected();
    setStaleAssetDetected(currentDetected);
    if (currentDetected) setStaleAssetDismissed(false);
    setStaleAssetFlushState(getStaleAssetFlushState());
    return () => {
      unsubRecovery();
      unsubFlush();
    };
  }, []);

  const [craftOffer, setCraftOffer] = useState<CraftOffer | null>(null);
  const [acceptedShare, setAcceptedShare] = useState<ReturnType<CraftOffer['decide']>>(null);
  useEffect(() => {
    let generation = 0;
    const onLocationChange = () => {
      const ticket = ++generation;
      setCraftOffer(null);
      void reviewCraftShare(() => ticket === generation, setImportErrorToast).then(offer => {
        if (ticket === generation) setCraftOffer(offer);
      });
    };
    onLocationChange();
    window.addEventListener('hashchange', onLocationChange);
    window.addEventListener('popstate', onLocationChange);
    return () => {
      generation++;
      window.removeEventListener('hashchange', onLocationChange);
      window.removeEventListener('popstate', onLocationChange);
    };
  }, []);
  const decideCraftShare = (load: boolean) => {
    if (!craftOffer) return;
    setAcceptedShare(craftOffer.decide(load));
    setCraftOffer(null);
  };
  // switchGame may wait for an IndexedDB rescue before committing the new build.
  useEffect(() => {
    if (!acceptedShare) return;
    if (build.game === 'poe2') setActiveTab('craft');
    else if (lastManualSaveError || build !== acceptedShare.sourceBuild) setAcceptedShare(null);
  }, [acceptedShare, build, lastManualSaveError, setActiveTab]);

  // Expose read-only runtime state snapshot for browser E2E verification
  useEffect(() => {
    if (typeof window === 'undefined') return;
    (window as unknown as Record<string, unknown>).__WEBPOB_STATE__ = () => {
      const s = useWebPobStore.getState();
      return {
        locale: s.locale,
        savedBuildCount: s.savedBuildCount,
        experiments: { ...s.experiments },
        activeTab: s.activeTab,
        showAllocationOrder: s.showAllocationOrder,
        allocationOrderCount: s.build.tree.allocationOrder?.length ?? 0,
        ascendancyAllocationOrderCount: s.build.tree.ascendancyAllocationOrder?.length ?? 0,
        dataLoading: s.dataLoading,
        calcReady: s.calcReady,
        history: { pastCount: s.past.length, futureCount: s.future.length },
        build: {
          id: s.build.id,
          game: s.build.game,
          name: s.build.name,
          classId: s.build.classId,
          ascendancyId: s.build.ascendancyId,
          level: s.build.level,
          activeWeaponSet: s.build.activeWeaponSet,
          weaponSet3NodeCount: s.build.tree.weaponSet3NodeIds?.length ?? 0,
          hasThirdWeaponSet: hasThirdWeaponSetState(s.build),
          activeItemSetIndex: s.build.activeItemSetIndex ?? 0,
          itemSetCount: s.build.itemSets?.length || 1,
          allocatedNodeCount: s.build.tree.allocatedNodeIds.length,
          allocatedNodeIds: s.build.tree.allocatedNodeIds,
          socketedJewels: s.build.tree.socketedJewels ?? {},
          equippedSlots: Object.keys(s.build.equipped),
          equippedCount: Object.keys(s.build.equipped).length,
          skillGroupCount: s.build.skills.length,
          itemCount: Object.keys(s.build.items).length,
        },
        calc: {
          totalDps: s.calc.offence.totalDps,
          fullDps: s.calc.offence.fullDps,
          hitDps: s.calc.offence.hitDps,
          accuracyRating: s.calc.offence.accuracyRating ?? 0,
          hitChance: s.calc.offence.hitChance,
          critChance: s.calc.offence.critChance,
          critMultiplier: s.calc.offence.critMultiplier,
          speed: s.calc.offence.speed,
          life: s.calc.defence.life,
          lifeRegen: s.calc.defence.lifeRegen,
          energyShield: s.calc.defence.energyShield,
          mana: s.calc.defence.mana,
          armour: s.calc.defence.armour,
          evasion: s.calc.defence.evasion,
          ward: s.calc.defence.ward ?? 0,
          omniscience: s.calc.defence.omniscience,
          spirit: s.calc.defence.spirit,
          spiritUnreserved: s.calc.defence.spiritUnreserved,
          fireResist: s.calc.defence.fireResist,
          coldResist: s.calc.defence.coldResist,
          lightningResist: s.calc.defence.lightningResist,
          chaosResist: s.calc.defence.chaosResist,
          movementSpeedPct: s.calc.defence.movementSpeedPct,
          effectiveHitPool: s.calc.defence.effectiveHitPool,
        },
      };
    };
  }, []);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [commandPaletteMode, setCommandPaletteMode] = useState<CommandPaletteMode>('command');
  const paletteTrigger = useRef<HTMLElement | null>(null);
  const pendingUrlImportRef = useRef<boolean>(
    typeof window !== 'undefined' &&
      (new URLSearchParams(window.location.search).has('import') || window.location.hash.toLowerCase().startsWith('#pob=')) &&
      !shouldSkipAlreadyImportedUrl(window.location.search, window.location.hash),
  );

  const openCommandPalette = useCallback((mode: CommandPaletteMode = 'command') => {
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    paletteTrigger.current = focused?.closest('.experience-more')
      ? document.querySelector<HTMLElement>('[data-testid="mobile-more"]') : focused;
    setCommandPaletteMode(mode);
    setCommandPaletteOpen(true);
  }, []);
  const closeCommandPalette = useCallback(() => {
    setCommandPaletteOpen(false);
    requestAnimationFrame(() => { if (paletteTrigger.current?.isConnected) paletteTrigger.current.focus(); });
  }, []);

  useEffect(() => {
    // When opening via ?import=... or #pob=..., wait for URL game detection so we don't waste bandwidth downloading PoE 1 data before switching to PoE 2!
    if (pendingUrlImportRef.current) return;
    void ensureOfficialDataLoaded(build.game, build.tree.treeVersion);
  }, [build.game, build.tree.treeVersion, ensureOfficialDataLoaded]);

  useEffect(() => {
    if (activeTab === 'allies') {
      void ensureSecondaryDataLoaded(build.game);
      void ensureBuildCodecDataLoaded(build.game);
    } else if (activeTab === 'items' || activeTab === 'craft' || activeTab === 'calcs' || activeTab === 'import') {
      void ensureSecondaryDataLoaded(build.game);
    } else if (activeTab === 'skills' || activeTab === 'config') {
      void ensureBuildCodecDataLoaded(build.game);
    }
  }, [activeTab, build.game, ensureBuildCodecDataLoaded, ensureSecondaryDataLoaded]);

  useEffect(() => {
    if (activeTab === 'allies' && !showAlliesTab && calcReady && !dataLoading) {
      setActiveTab('skills');
    }
  }, [activeTab, showAlliesTab, calcReady, dataLoading, setActiveTab]);

  // Global shortcuts include stable workspace digits 1–7 (PoE 1) or 1–8 (PoE 2).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const focusShortcut = shouldHandleTreeFocusShortcut({
        key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey,
        shiftKey: e.shiftKey, repeat: e.repeat,
        targetTagName: target?.tagName, isContentEditable: target?.isContentEditable,
      }, {
        activeTab, commandPaletteOpen,
        hasOpenModal: labsOpen || mobileStatsOpen || moreOpen || Boolean(document.querySelector('[role="dialog"][aria-modal="true"]')),
      });
      if (focusShortcut === 'toggle') {
        e.preventDefault();
        toggleTreeFocusMode();
        return;
      }
      if (focusShortcut === 'exit' && treeFocusMode && !e.defaultPrevented &&
          !document.querySelector('[data-testid="tree-tools-popover"]:not([hidden]), [role="dialog"]:not([hidden]), [role="menu"]:not([hidden]), [role="listbox"]:not([hidden])')) {
        e.preventDefault();
        setTreeFocusMode(false);
        return;
      }
      // Global Ctrl/Cmd+S quick-save (works even inside inputs/textareas; prevents browser "Save Webpage" dialog)
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!e.repeat) {
          void saveCurrentBuildToLibrary();
        }
        return;
      }
      // A contained dialog owns keyboard input. The palette may toggle itself.
      const hasOpenDialog = Boolean(document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]'));
      if (!commandPaletteOpen && hasOpenDialog) {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') e.preventDefault();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (commandPaletteOpen) closeCommandPalette();
        else openCommandPalette('command');
        return;
      }
      if (commandPaletteOpen || hasOpenDialog) return;
      const targetEl = e.target as HTMLElement | null;
      const tag = targetEl?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || targetEl?.isContentEditable) return;
      if ((e.metaKey || e.ctrlKey) && !e.altKey) {
        const key = e.key.toLowerCase();
        if (key === 'z' && !e.shiftKey) {
          e.preventDefault();
          undo();
          return;
        }
        if ((key === 'z' && e.shiftKey) || key === 'y') {
          e.preventDefault();
          redo();
          return;
        }
        return;
      }
      if (e.altKey) return;
      if (e.key === '?') {
        e.preventDefault();
        openCommandPalette('shortcuts');
        return;
      }
      const shortcut = shortcutTabs[Number(e.key) - 1];
      if (shortcut) setActiveTab(shortcut.id);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab, shortcutTabs, treeFocusMode, setTreeFocusMode, toggleTreeFocusMode, labsOpen, mobileStatsOpen, moreOpen, commandPaletteOpen, setActiveTab, undo, redo, saveCurrentBuildToLibrary, openCommandPalette, closeCommandPalette]);

  // Auto-load shared build from URL query (?import=https://pobb.in/... or poe.ninja/poe2/pob/...) or hash (#pob=...)
  useEffect(() => {
    let cancelled = false;
    const loadFromUrl = async () => {
      const importGen = ++urlImportGenRef.current;
      const startState = useWebPobStore.getState();
      const startMutationSeq = startState.getBuildMutationSeq();
      const startSessionEpoch = startState.buildSessionEpoch;
      const isStaleImport = () => {
        if (cancelled || importGen !== urlImportGenRef.current) return true;
        const cur = useWebPobStore.getState();
        return cur.getBuildMutationSeq() !== startMutationSeq || cur.buildSessionEpoch !== startSessionEpoch;
      };
      const abortIfStale = () => {
        if (!isStaleImport()) return false;
        if (!cancelled && importGen === urlImportGenRef.current) {
          pendingUrlImportRef.current = false;
          const retained = useWebPobStore.getState();
          void ensureOfficialDataLoaded(retained.build.game, retained.build.tree.treeVersion);
        }
        return true;
      };
      const currentSearch = window.location.search;
      const currentHash = window.location.hash;
      const urlImportSig = computeUrlImportSignature(currentSearch, currentHash);
      if (urlImportSig && shouldSkipAlreadyImportedUrl(currentSearch, currentHash)) {
        pendingUrlImportRef.current = false;
        stripConsumedImportUrlParams();
        if (!computeUrlImportSignature(window.location.search, window.location.hash)) {
          clearImportedUrlSignature();
          clearPreserveDraftLatch();
        }
        const state = useWebPobStore.getState();
        void ensureOfficialDataLoaded(state.build.game, state.build.tree.treeVersion);
        return;
      }
      clearPreserveDraftLatch();
      if (new URLSearchParams(currentSearch).has('import') || currentHash.toLowerCase().startsWith('#pob=')) {
        pendingUrlImportRef.current = true;
      }
      const params = new URLSearchParams(currentSearch);
      const rawImportParam = params.get('import')?.trim() ?? '';
      // Handle unencoded WeGame hash URLs (?import=https://www.wegame.com.cn/helper/poe2/#/share/...)
      const importUrl =
        rawImportParam &&
        /wegame\.com\.cn\/helper\/poe2\/?$/i.test(rawImportParam) &&
        currentHash.startsWith('#/share/')
          ? `${rawImportParam}${currentHash}`
          : rawImportParam;
      if (importUrl) {
        try {
          const codec = await import('@webpob/codec');
          const proxy =
            useWebPobStore.getState().corsProxyUrl || `${window.location.origin}/api/proxy`;
          if (codec.isWeGamePoe2ShareUrl(importUrl)) {
            await Promise.all([
              ensureOfficialDataLoaded('poe2', 'latest', { forUrlImport: true }),
              ensureBuildCodecDataLoaded('poe2'),
              ensureSecondaryDataLoaded('poe2'),
            ]);
            if (abortIfStale()) return;
            const imported = await codec.fetchWeGamePoe2Build(importUrl, proxy);
            if (abortIfStale()) return;
            const replaced = await replaceBuild(imported, {
              autoPickBestSkill: true,
              expectedMutationSeq: startMutationSeq,
              expectedSessionEpoch: startSessionEpoch,
              isCancelled: () => cancelled || importGen !== urlImportGenRef.current,
            });
            if (!replaced) {
              if (!cancelled && importGen === urlImportGenRef.current) {
                pendingUrlImportRef.current = false;
                const retained = useWebPobStore.getState();
                void ensureOfficialDataLoaded(retained.build.game, retained.build.tree.treeVersion);
              }
              return;
            }
            if (cancelled || importGen !== urlImportGenRef.current) return;
            markUrlImported(urlImportSig, imported.id);
            stripConsumedImportUrlParams();
            pendingUrlImportRef.current = false;
            setImportErrorToast(null);
            showHashToast(imported.name, 4500);
            return;
          }
          if (codec.isMaxrollPoe2PlannerUrl(importUrl)) {
            const { loadAndFetchMaxrollPoe2Planner } = await import('./utils/poe2/importMaxrollPlanner');
            const imported = await loadAndFetchMaxrollPoe2Planner(importUrl, proxy, {
              ensureOfficialDataLoaded: (g, v) => ensureOfficialDataLoaded(g, v, { forUrlImport: true }),
              ensureBuildCodecDataLoaded,
              ensureSecondaryDataLoaded,
            });
            if (abortIfStale()) return;
            const replaced = await replaceBuild(imported, {
              autoPickBestSkill: true,
              expectedMutationSeq: startMutationSeq,
              expectedSessionEpoch: startSessionEpoch,
              isCancelled: () => cancelled || importGen !== urlImportGenRef.current,
            });
            if (!replaced) {
              if (!cancelled && importGen === urlImportGenRef.current) {
                pendingUrlImportRef.current = false;
                const retained = useWebPobStore.getState();
                void ensureOfficialDataLoaded(retained.build.game, retained.build.tree.treeVersion);
              }
              return;
            }
            if (cancelled || importGen !== urlImportGenRef.current) return;
            markUrlImported(urlImportSig, imported.id);
            stripConsumedImportUrlParams();
            pendingUrlImportRef.current = false;
            setImportErrorToast(null);
            showHashToast(imported.name, 4500);
            return;
          }
          const ninjaChar = codec.parsePoeNinjaCharacterUrl(importUrl);
          if (ninjaChar) {
            if (cancelled || importGen !== urlImportGenRef.current) return;
            const activeState = useWebPobStore.getState();
            const activeLocale = activeState.locale;
            pendingUrlImportRef.current = false;
            setImportErrorToast(
              uiText(
                activeLocale,
                `poe.ninja 角色页（${ninjaChar.game.toUpperCase()} · ${ninjaChar.character}）无法直接导入：请在浏览器打开角色页，点击「Copy PoB code」复制 PoB 分享码后直接粘贴导入。`,
                `Cannot import poe.ninja character page (${ninjaChar.game.toUpperCase()} · ${ninjaChar.character}) directly: open the page in your browser, click "Copy PoB code", and paste the PoB code directly into WebPoB.`,
                `poe.ninja 角色頁（${ninjaChar.game.toUpperCase()} · ${ninjaChar.character}）無法直接匯入：請在瀏覽器開啟角色頁，點擊「Copy PoB code」複製 PoB 分享碼後直接貼上匯入。`,
              ),
            );
            void ensureOfficialDataLoaded(activeState.build.game, activeState.build.tree.treeVersion);
            return;
          }
          const code = await codec.fetchRemoteBuildCode(importUrl, proxy);
          if (abortIfStale()) return;
          if (!code || !code.trim()) {
            pendingUrlImportRef.current = false;
            const retained = useWebPobStore.getState();
            setImportErrorToast(
              uiText(
                retained.locale,
                '分享链接导入失败：远程链接未返回有效的 PoB 分享码，请确认链接有效或直接粘贴 PoB 分享码导入。',
                'Failed to import URL: remote link returned an empty or invalid PoB code. Please verify the link or paste the PoB code directly.',
                '分享連結匯入失敗：遠端連結未回傳有效的 PoB 分享碼，請確認連結有效或直接貼上 PoB 分享碼匯入。',
              ),
            );
            void ensureOfficialDataLoaded(retained.build.game, retained.build.tree.treeVersion);
            return;
          }
          const { build: imported, game } = await importBuildInWorker(code);
          if (abortIfStale()) return;
          await Promise.all([
            ensureOfficialDataLoaded(game, imported.tree.treeVersion || 'latest', { forUrlImport: true }),
            ensureBuildCodecDataLoaded(game),
            ensureSecondaryDataLoaded(game),
          ]);
          if (abortIfStale()) return;
          const replaced = await replaceBuild(imported, {
            expectedMutationSeq: startMutationSeq,
            expectedSessionEpoch: startSessionEpoch,
            isCancelled: () => cancelled || importGen !== urlImportGenRef.current,
          });
          if (!replaced) {
            if (!cancelled && importGen === urlImportGenRef.current) {
              pendingUrlImportRef.current = false;
              const retained = useWebPobStore.getState();
              void ensureOfficialDataLoaded(retained.build.game, retained.build.tree.treeVersion);
            }
            return;
          }
          if (cancelled || importGen !== urlImportGenRef.current) return;
          markUrlImported(urlImportSig, imported.id);
          stripConsumedImportUrlParams();
          pendingUrlImportRef.current = false;
          setImportErrorToast(null);
          showHashToast(imported.name, 4500);
          return;
        } catch (err) {
          if (cancelled || importGen !== urlImportGenRef.current) return;
          console.warn('[WebPoB] Failed to load ?import URL build:', err);
          const retained = useWebPobStore.getState();
          const detail = formatRemoteImportError(err, retained.locale);
          setImportErrorToast(
            uiText(
              retained.locale,
              `分享链接导入失败：${detail}`,
              `Failed to import URL: ${detail}`,
              `分享連結匯入失敗：${detail}`,
            ),
          );
          pendingUrlImportRef.current = false;
          void ensureOfficialDataLoaded(retained.build.game, retained.build.tree.treeVersion);
        }
      }
      const hash = window.location.hash;
      if (!hash.toLowerCase().startsWith('#pob=')) {
        if (pendingUrlImportRef.current) {
          pendingUrlImportRef.current = false;
          const retained = useWebPobStore.getState();
          void ensureOfficialDataLoaded(retained.build.game, retained.build.tree.treeVersion);
        }
        return;
      }
      const code = decodeHashPobCode(hash);
      if (!code) {
        pendingUrlImportRef.current = false;
        const retained = useWebPobStore.getState();
        void ensureOfficialDataLoaded(retained.build.game, retained.build.tree.treeVersion);
        return;
      }
      try {
        const { build: imported, game } = await importBuildInWorker(code);
        if (abortIfStale()) return;
        await Promise.all([
          ensureOfficialDataLoaded(game, imported.tree.treeVersion || 'latest', { forUrlImport: true }),
          ensureBuildCodecDataLoaded(game),
          ensureSecondaryDataLoaded(game),
        ]);
        if (abortIfStale()) return;
        const replaced = await replaceBuild(imported, {
          expectedMutationSeq: startMutationSeq,
          expectedSessionEpoch: startSessionEpoch,
          isCancelled: () => cancelled || importGen !== urlImportGenRef.current,
        });
        if (!replaced) {
          if (!cancelled && importGen === urlImportGenRef.current) {
            pendingUrlImportRef.current = false;
            const retained = useWebPobStore.getState();
            void ensureOfficialDataLoaded(retained.build.game, retained.build.tree.treeVersion);
          }
          return;
        }
        if (cancelled || importGen !== urlImportGenRef.current) return;
        markUrlImported(urlImportSig, imported.id);
        stripConsumedImportUrlParams();
        pendingUrlImportRef.current = false;
        setImportErrorToast(null);
        showHashToast(imported.name, 4000);
      } catch (err) {
        if (cancelled || importGen !== urlImportGenRef.current) return;
        console.warn('[WebPoB] Failed to load #pob URL hash build:', err);
        const retained = useWebPobStore.getState();
        const detail = err instanceof Error ? err.message : String(err);
        setImportErrorToast(
          uiText(
            retained.locale,
            `分享码导入失败：${detail}`,
            `Failed to import #pob build: ${detail}`,
            `分享碼匯入失敗：${detail}`,
          ),
        );
        pendingUrlImportRef.current = false;
        void ensureOfficialDataLoaded(retained.build.game, retained.build.tree.treeVersion);
      }
    };
    void loadFromUrl();
    const onHashChange = () => {
      void loadFromUrl();
    };
    window.addEventListener('hashchange', onHashChange);
    return () => {
      cancelled = true;
      window.removeEventListener('hashchange', onHashChange);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ready = calcReady && !dataLoading;
  const compactDps = formatCompactChromeDps(calc.offence.fullDps ?? calc.offence.totalDps);
  const desktopStatsLabel = desktopStatsCollapsed
    ? uiText(locale, '展开属性面板', 'Show stats sidebar', '展開屬性面板')
    : uiText(locale, '收起属性面板', 'Hide stats sidebar', '收起屬性面板');
  const mobileDps = Math.round(calc.offence.fullDps ?? calc.offence.totalDps);
  const compactMobileDps =
    mobileDps >= 1_000_000
      ? `${(mobileDps / 1_000_000).toFixed(1)}M`
      : mobileDps >= 1_000
        ? `${(mobileDps / 1_000).toFixed(1)}k`
        : String(mobileDps);

  return (
    <BuildInspectorProvider><div className="h-[100dvh] w-full flex flex-col bg-[#0b0d12] text-zinc-100 overflow-hidden">
      <div data-testid="workspace-topbar" className={isTreeFocusActive ? 'hidden' : 'shrink-0'}>
        <TopBar onOpenCommandPalette={() => openCommandPalette('command')} onOpenLabs={openLabs} />
      </div>

      {craftOffer && (
        <div role="status" data-testid="craft-shared-plan" className="flex shrink-0 flex-wrap items-center gap-2 border-b border-sky-500/40 bg-sky-950 px-3 py-2 text-xs text-sky-100">
          <span className="min-w-0 flex-1 max-h-32 overflow-y-auto [overflow-wrap:anywhere]">
            {build.game === 'poe2' ? uiText(locale,
              `载入分享方案「${craftOffer.name}」将替换当前工作台。`,
              `Loading shared plan “${craftOffer.name}” will replace this draft.`,
              `載入分享方案「${craftOffer.name}」將取代目前的工作台。`) : uiText(locale,
              '加载此 PoE 2 做装分享方案将切换至流放之路 2，清空当前构筑的撤销和重做记录，并替换 PoE 2 做装台草稿。',
              'Loading this shared plan will switch to Path of Exile 2, clear Undo and Redo for the current build, and replace the PoE 2 workbench draft.',
              '載入此 PoE 2 做裝分享方案將切換至流亡黯道 2，清空目前流派的復原與重做紀錄，並取代 PoE 2 做裝台草稿。')}
          </span>
          <button type="button" className="rounded border border-sky-400/50 px-3 py-2" onClick={() => decideCraftShare(true)}>
            {uiText(locale, '加载', 'Load', '載入')}
          </button>
          <button type="button" className="px-2 py-2" onClick={() => decideCraftShare(false)}>
            {uiText(locale, '取消', 'Cancel', '取消')}
          </button>
        </div>
      )}

      {recoverableDraft && (
        <div
          role="status"
          data-testid="recoverable-idb-draft-banner"
          className="shrink-0 w-full border-b border-emerald-500/40 bg-emerald-950/85 px-3 py-2 text-xs text-emerald-100 flex flex-wrap items-center justify-between gap-2 min-w-0"
        >
          <div className="flex items-center flex-wrap gap-x-2 gap-y-1 min-w-0 flex-1">
            <History className="w-3.5 h-3.5 text-emerald-300 shrink-0" aria-hidden="true" />
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                recoverableDraft.game === 'poe2'
                  ? 'bg-sky-500/20 text-sky-300 border border-sky-500/35'
                  : 'bg-amber-500/20 text-amber-300 border border-amber-500/35'
              }`}
            >
              {recoverableDraft.game === 'poe2' ? 'PoE 2' : 'PoE 1'}
            </span>
            <span className="leading-relaxed min-w-0 max-w-full break-words">
              {uiText(
                locale,
                '发现上次未保存至主存储的本地草稿：',
                'Found a locally backed-up draft from your previous session: ',
                '發現上次未儲存至主儲存空間的本地草稿：',
              )}
              <strong className="font-semibold text-white break-words">
                {formatDefaultBuildName(
                  recoverableDraft.build.name,
                  recoverableDraft.build.classId,
                  recoverableDraft.build.game,
                  locale,
                )}
              </strong>
            </span>
            <span className="text-[11px] font-mono text-emerald-200/85 shrink-0">
              {uiText(
                locale,
                `${recoverableDraft.allocatedCount ?? recoverableDraft.build.tree.allocatedNodeIds.length} 点天赋`,
                `${recoverableDraft.allocatedCount ?? recoverableDraft.build.tree.allocatedNodeIds.length} passives`,
                `${recoverableDraft.allocatedCount ?? recoverableDraft.build.tree.allocatedNodeIds.length} 點天賦`,
              )}
            </span>
            {(() => {
              const tsLabel = formatRecoverableDraftTimestamp(recoverableDraft.savedAt, locale);
              return tsLabel ? (
                <span className="text-[11px] font-mono text-emerald-200/70 shrink-0">{tsLabel}</span>
              ) : null;
            })()}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-testid="recoverable-draft-restore-btn"
              disabled={restoringRecoverableDraft}
              onClick={async () => {
                if (restoringRecoverableDraft) return;
                setRestoringRecoverableDraft(true);
                try {
                  await ensureOfficialDataLoaded(
                    recoverableDraft.build.game,
                    recoverableDraft.build.tree.treeVersion,
                  );
                  await acceptRecoverableDraft();
                } finally {
                  setRestoringRecoverableDraft(false);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded bg-emerald-500/25 hover:bg-emerald-500/35 disabled:opacity-50 border border-emerald-400/60 px-2.5 py-1 text-xs font-semibold text-emerald-100 cursor-pointer whitespace-nowrap"
            >
              {uiText(locale, '恢复上次草稿', 'Restore Draft', '還原上次草稿')}
            </button>
            <button
              type="button"
              data-testid="recoverable-draft-dismiss-btn"
              disabled={restoringRecoverableDraft}
              onClick={dismissRecoverableDraft}
              className="inline-flex items-center rounded bg-emerald-900/50 hover:bg-emerald-800/60 disabled:opacity-50 border border-emerald-500/35 px-2 py-1 text-xs text-emerald-200/90 hover:text-white cursor-pointer whitespace-nowrap"
            >
              {uiText(locale, '忽略', 'Dismiss', '忽略')}
            </button>
          </div>
        </div>
      )}

      {staleAssetDetected && !staleAssetDismissed && (
        <div
          role="status"
          data-testid="stale-asset-update-banner"
          data-flush-state={staleAssetFlushState}
          className={`shrink-0 w-full border-b px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2 ${
            staleAssetFlushState === 'failed'
              ? 'border-rose-500/50 bg-rose-950/90 text-rose-100'
              : 'border-amber-500/45 bg-amber-950/90 text-amber-100'
          }`}
        >
          <span className="min-w-0 leading-relaxed break-words">
            {formatStaleAssetBannerMessage(staleAssetFlushState, locale)}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-testid="stale-asset-refresh-btn"
              disabled={refreshingStaleAsset}
              onClick={async () => {
                if (refreshingStaleAsset) return;
                setRefreshingStaleAsset(true);
                try {
                  const ok = await refreshAppPreservingBuild(build, locale);
                  if (!ok) {
                    setRefreshingStaleAsset(false);
                    setManualSaveErrorToast(
                      uiText(
                        locale,
                        '已取消刷新：浏览器本地存储不可用或已满，请先导出 PoB 分享码备份后再手动刷新。',
                        'Refresh cancelled: browser storage is blocked or full. Please export your PoB code first.',
                        '已取消重新整理：瀏覽器本地儲存無法寫入或已滿，請先匯出 PoB 分享碼備份後再手動重新整理。',
                      ),
                    );
                  }
                } catch {
                  setRefreshingStaleAsset(false);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded bg-amber-500/25 hover:bg-amber-500/35 disabled:opacity-50 border border-amber-400/60 px-2.5 py-1 text-xs font-semibold text-amber-100 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${refreshingStaleAsset ? 'animate-spin' : ''}`} />
              {uiText(locale, '安全刷新更新', 'Safe Refresh & Update', '安全重新整理更新')}
            </button>
            <button
              type="button"
              onClick={() => setStaleAssetDismissed(true)}
              className="p-1 rounded text-amber-200/80 hover:text-white hover:bg-amber-500/20 cursor-pointer"
              aria-label={uiText(locale, '关闭更新提示', 'Dismiss update banner', '關閉更新提示')}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        {/* Desktop fixed sidebar */}
        {!desktopStatsCollapsed && !isTreeFocusActive && <div className="hidden md:flex shrink-0 h-full">
          <SidebarStats />
        </div>}

        {/* Mobile slide-over stats drawer */}
        {mobileStatsOpen && (
          <div className="fixed inset-0 z-50 md:hidden flex" onMouseDown={event => { if (event.target === event.currentTarget) closeMobile(); }}>
            <div ref={mobileDialog} role="dialog" aria-modal="true" aria-label={uiText(locale, '构筑面板', 'Build stats', '流派面板')} tabIndex={-1} className="relative z-10 h-full max-w-[88vw] shadow-2xl">
              <button
                type="button"
                onClick={() => setMobileStatsOpen(false)}
                data-testid="mobile-stats-close"
                className="absolute top-2 left-full ml-1.5 z-20 p-1.5 rounded-md bg-[var(--pob-raised)] border border-[var(--pob-line)] text-[var(--pob-ink)] cursor-pointer shadow-lg"
                aria-label={uiText(locale, '关闭面板', 'Close stats drawer', '關閉面板')}
              >
                <X className="w-4 h-4" />
              </button>
              <SidebarStats />
            </div>
            <div
              className="flex-1 bg-black/65 backdrop-blur-[1px]"
              onClick={() => setMobileStatsOpen(false)}
            />
          </div>
        )}

        <main className="flex-1 flex flex-col min-w-0 overflow-hidden">
          {/* PoB Navigation Tab Strip */}
          <nav className={`h-10 md:h-9 shrink-0 pob-nav pob-tabs border-b px-2 md:px-3 ${isTreeFocusActive ? 'hidden' : 'flex'} items-center gap-1 overflow-x-auto select-none`}>
            <button
              type="button"
              onClick={() => setMobileStatsOpen(true)}
              data-testid="mobile-stats"
              className="md:hidden pob-stats-toggle flex items-center gap-1 px-2 py-1 mr-0.5 border text-xs font-semibold shrink-0 cursor-pointer whitespace-nowrap"
            >
              <Activity className="w-3.5 h-3.5 shrink-0" />
              <span>{uiText(locale, '面板', 'Stats')}</span>
              <span className="font-mono text-[11px]">· {ready ? compactMobileDps : '—'}</span>
            </button>
            <button
              type="button"
              onClick={toggleDesktopStats}
              data-testid="desktop-stats-toggle"
              aria-expanded={!desktopStatsCollapsed}
              aria-label={desktopStatsLabel}
              title={desktopStatsLabel}
              className="hidden md:inline-flex pob-stats-toggle items-center gap-1 px-1.5 py-1 border text-xs shrink-0 cursor-pointer whitespace-nowrap"
            >
              {desktopStatsCollapsed ? <PanelLeftOpen className="w-3.5 h-3.5" /> : <PanelLeftClose className="w-3.5 h-3.5" />}
              {desktopStatsCollapsed
                ? <span data-testid="desktop-stats-collapsed-dps" className="font-mono text-[11px]">{uiText(locale, `面板 · ${ready ? compactDps : '—'}`, `Stats · ${ready ? compactDps : '—'}`, `面板 · ${ready ? compactDps : '—'}`)}</span>
                : <span>{uiText(locale, '面板', 'Stats', '面板')}</span>}
            </button>
            <button type="button" data-testid="nav-overview" aria-current={activeTab === 'overview' ? 'page' : undefined}
              onClick={() => setActiveTab('overview')}
              className={`shrink-0 rounded-t px-2.5 py-1.5 text-xs font-semibold flex items-center gap-1.5 border-b-2 transition cursor-pointer whitespace-nowrap ${activeTab === 'overview' ? 'border-[var(--pob-gold)] text-[var(--lit)]' : 'border-transparent text-[var(--pob-muted)] hover:text-[var(--pob-ink)] hover:bg-[var(--pob-raised)]/60'}`}>
              <LayoutDashboard size={14} />{uiText(locale, '总览', 'Overview', '總覽')}
            </button>
            {visibleNavTabs.map(({ id, labelKey, icon: Icon }) => {
              const active = activeTab === id;
              return (
                <Fragment key={id}>
                  <button
                    type="button"
                    data-testid={`nav-${id}`}
                    aria-current={activeTab === id ? 'page' : undefined}
                    onClick={() => setActiveTab(id)}
                    className={`flex items-center gap-1.5 px-2.5 md:px-3 py-1.5 rounded-t text-xs font-semibold transition border-b-2 cursor-pointer whitespace-nowrap shrink-0 ${
                      active
                        ? 'border-[var(--pob-gold)] text-[var(--lit)]'
                        : 'border-transparent text-[var(--pob-muted)] hover:text-[var(--pob-ink)] hover:bg-[var(--pob-raised)]/60'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    {t(locale, labelKey)}
                    {id === 'craft' && (
                      <span
                        data-testid="nav-craft-experimental-badge"
                        className="px-1 py-0.2 rounded text-[9px] font-bold leading-tight bg-amber-500/20 border border-amber-400/45 text-amber-200"
                      >
                        {t(locale, 'craft.experimentalTag')}
                      </span>
                    )}
                  </button>
                  {id === 'config' && (
                    <button type="button" data-testid="nav-compare" aria-current={activeTab === 'compare' ? 'page' : undefined}
                      onClick={() => setActiveTab('compare')}
                      className={`shrink-0 rounded-t px-2.5 py-1.5 text-xs font-semibold flex items-center gap-1.5 border-b-2 transition cursor-pointer whitespace-nowrap ${activeTab === 'compare' ? 'border-[var(--pob-gold)] text-[var(--lit)]' : 'border-transparent text-[var(--pob-muted)] hover:text-[var(--pob-ink)] hover:bg-[var(--pob-raised)]/60'}`}>
                      <GitCompare size={14} />{uiText(locale, '对比', 'Compare', '對比')}
                    </button>
                  )}
                </Fragment>
              );
            })}
          </nav>

          {/* Active Workspace View */}
          <div className="flex-1 min-h-0 overflow-hidden relative bg-[var(--pob-base)]">
            {hashToast && (
              <div className="absolute top-12 right-2 md:top-3 md:right-3 z-50 rounded-md bg-emerald-950/90 border border-emerald-500/50 px-3 py-1.5 text-xs text-emerald-200 shadow-lg pointer-events-none">
                {uiText(
                  locale,
                  `已从分享链接加载：${hashToast}`,
                  `Loaded shared build: ${hashToast}`,
                  `已從分享連結載入：${hashToast}`,
                )}
              </div>
            )}
            {manualSaveToast && (
              <div
                role="status"
                aria-live="polite"
                data-testid="manual-save-toast"
                onMouseEnter={() => setToastHovered(true)}
                onMouseLeave={() => setToastHovered(false)}
                onFocus={() => setToastFocused(true)}
                onBlur={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget)) setToastFocused(false);
                }}
                className="absolute top-12 left-2 right-2 md:left-auto md:top-3 md:right-3 md:max-w-lg z-50 rounded-md bg-emerald-950/95 border border-emerald-400/60 px-3 py-2 text-xs font-medium text-emerald-100 shadow-lg"
              >
                <div className="flex gap-2 items-start">
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {uiText(locale,
                      `已存入当前浏览器「本地 BD 库」${savedBuildCount ? `（共 ${savedBuildCount} 套）` : ''}`,
                      `Saved to browser Local Build Library${savedBuildCount ? ` (${savedBuildCount} total)` : ''}`,
                      `已存入目前瀏覽器「本地 BD 庫」${savedBuildCount ? `（共 ${savedBuildCount} 套）` : ''}`,
                    )} · {manualSaveToast.name}
                  </span>
                  <button type="button" aria-label={uiText(locale, '关闭', 'Close', '關閉')}
                    className="ml-auto shrink-0 cursor-pointer" onClick={() => setManualSaveToast(null)}>
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" data-testid="manual-save-toast-open-library"
                    className="px-2 py-1 rounded bg-emerald-400/20 hover:bg-emerald-400/30 cursor-pointer"
                    onClick={() => {
                      const targetId = manualSaveToast.id ?? undefined;
                      setManualSaveToast(null);
                      openBuildLibraryModal('saved', targetId);
                    }}>
                    {uiText(locale, '查看 BD 库', 'Open Library', '查看 BD 庫')}
                  </button>
                </div>
              </div>
            )}
            {manualSaveErrorToast && (
              <div
                role="alert"
                data-testid="manual-save-error-toast"
                className="absolute top-12 right-2 left-2 md:left-auto md:top-3 md:right-3 md:max-w-lg z-50 rounded-md bg-rose-950/95 border border-rose-400/60 px-3 py-2 text-xs font-medium text-rose-100 shadow-xl flex items-start justify-between gap-2"
              >
                <span className="min-w-0 break-words">
                  {formatManualSaveErrorMessage(manualSaveErrorToast, locale)}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setManualSaveErrorToast(null);
                    clearManualSaveError();
                  }}
                  className="text-rose-300 hover:text-white shrink-0 cursor-pointer"
                  aria-label={uiText(locale, '关闭提示', 'Dismiss', '關閉提示')}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            {importErrorToast && (
              <div
                role="alert"
                className="absolute top-12 right-2 left-2 md:left-auto md:top-3 md:right-3 md:max-w-lg z-50 rounded-md bg-rose-950/95 border border-rose-500/60 px-3 py-2 text-xs text-rose-100 shadow-xl flex items-start justify-between gap-2"
              >
                <span>{importErrorToast}</span>
                <button
                  type="button"
                  onClick={() => setImportErrorToast(null)}
                  className="text-rose-300 hover:text-white shrink-0 cursor-pointer"
                  aria-label={uiText(locale, '关闭导入错误提示', 'Dismiss import error', '關閉匯入錯誤提示')}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            <ErrorBoundary
              scope="panel"
              locale={locale}
              activeTab={activeTab}
              game={build.game}
              buildName={build.name}
              resetKeys={[activeTab, buildSessionEpoch]}
              onDismiss={() => setActiveTab('tree')}
              onResetBuild={() => loadSampleBuild(build.game)}
            >
              <Suspense fallback={null}>
                <div hidden={activeTab !== 'compare'} inert={activeTab !== 'compare'} style={{ display: activeTab === 'compare' ? 'block' : 'none', height: '100%' }}>
                  <BuildCompare active={activeTab === 'compare'} />
                </div>
              </Suspense>
              {activeTab === 'tree' && (hasOfficialTreeLoaded(build.game, build.tree.treeVersion) ? <PassiveTreeCanvas /> : (
                <div role="status" className="h-full flex items-center justify-center gap-2 text-xs text-zinc-400">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {uiText(locale, '加载天赋树中...', 'Loading passive tree...', '載入天賦樹中...')}
                </div>
              ))}
              {activeTab !== 'tree' && (
                <Suspense
                  fallback={
                    <div className="h-full w-full flex items-center justify-center text-xs text-zinc-400 gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
                      <span>{uiText(locale, '加载面板中...', 'Loading panel...', '載入面板中...')}</span>
                    </div>
                  }
                >
                  {activeTab === 'overview' && <BuildOverview />}
                  {activeTab === 'skills' && <SkillsTab />}
                  {activeTab === 'allies' && <AlliesTab />}
                  {activeTab === 'items' && <ItemsTab />}
                  {activeTab === 'craft' && (
                    build.game === 'poe2' ? (
                      <CraftingSimulatorTab acceptedShare={acceptedShare} onShareLoaded={() => setAcceptedShare(null)} />
                    ) : (
                      <div className="h-full w-full flex items-center justify-center p-4">
                        <div className="pob-panel rounded-lg border border-amber-500/35 max-w-md w-full p-5 space-y-3 text-center">
                          <div className="flex items-center justify-center gap-2 text-amber-200 font-bold text-sm">
                            <Hammer className="w-4 h-4 text-amber-400 shrink-0" />
                            <span>
                              {uiText(
                                locale,
                                '模拟做装台仅支持《流放之路 2》',
                                'Crafting Simulator is PoE 2 Only',
                                '模擬做裝台僅支援《流亡黯道 2》',
                              )}
                            </span>
                          </div>
                          <p className="text-xs text-zinc-400 leading-relaxed">
                            {uiText(
                              locale,
                              '当前构筑为《流放之路 1》。您可以切换到《流放之路 2》体验通货与预兆模拟做装台，或返回装备页使用 PoE 1 稀有制作台。',
                              'Your active build is for Path of Exile 1. Switch to Path of Exile 2 to use the Currency & Omen Crafting Simulator, or return to Items for the PoE 1 Rare Crafting Bench.',
                              '目前流派為《流亡黯道 1》。您可以切換到《流亡黯道 2》體驗通貨與預兆模擬做裝台，或返回裝備頁使用 PoE 1 稀有製作台。',
                            )}
                          </p>
                          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                switchGame('poe2');
                                setActiveTab('craft');
                              }}
                              className="px-3 py-1.5 rounded text-xs font-semibold bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-200 cursor-pointer"
                            >
                              {uiText(locale, '切换到 PoE 2 做装', 'Switch to PoE 2', '切換到 PoE 2 做裝')}
                            </button>
                            <button
                              type="button"
                              onClick={() => setActiveTab('items')}
                              className="px-3 py-1.5 rounded text-xs bg-[#171c29] hover:bg-[#1f263a] border border-[#2a3147] text-zinc-200 cursor-pointer"
                            >
                              {uiText(locale, '返回装备页', 'Back to Items', '返回裝備頁')}
                            </button>
                          </div>
                        </div>
                      </div>
                    )
                  )}
                  {activeTab === 'calcs' && <CalcsTab />}
                  {activeTab === 'config' && <ConfigTab />}
                  {activeTab === 'import' && <ImportExportTab />}
                  {activeTab === 'notes' && <NotesTab />}
                </Suspense>
              )}
            </ErrorBoundary>
          </div>
        </main>
      </div>
      <nav aria-label={uiText(locale, '移动主导航', 'Mobile primary navigation', '行動主導覽')} className="experience-bottom-nav md:hidden" style={isTreeFocusActive ? { display: 'none' } : undefined}>
        {([{ id: 'overview' as const, label: uiText(locale, '总览', 'Overview', '總覽'), icon: LayoutDashboard }, { id: 'tree' as const, label: t(locale, 'nav.tree'), icon: GitBranch }, { id: 'skills' as const, label: t(locale, 'nav.skills'), icon: Sparkles }, { id: 'items' as const, label: t(locale, 'nav.items'), icon: Shield }]).map(({ id, label, icon: Icon }) => <button type="button" key={id} aria-current={activeTab === id ? 'page' : undefined} onClick={() => setActiveTab(id)}><Icon size={18} /><span>{label}</span></button>)}
        <button type="button" data-testid="mobile-more" aria-expanded={moreOpen} aria-haspopup="dialog" onClick={() => setMoreOpen(true)}><MoreHorizontal size={18} /><span>{uiText(locale, '更多', 'More')}</span></button>
      </nav>
      {moreOpen && (
        <div className="experience-overlay md:hidden" onMouseDown={event => { if (event.target === event.currentTarget) closeMobile(); }}>
          <div ref={mobileDialog} role="dialog" aria-modal="true" aria-labelledby="mobile-more-title" tabIndex={-1} className="experience-more">
            <header className="flex justify-between items-center">
              <h2 id="mobile-more-title">{uiText(locale, '更多工作区', 'More workspaces', '更多工作區')}</h2>
              <button type="button" className="experience-button" aria-label={uiText(locale, '关闭更多', 'Close More', '關閉更多')} onClick={closeMobile}><X size={18} /></button>
            </header>
            <div className="grid grid-cols-2 gap-2 mt-4">
              <button type="button" className="experience-button" data-experience-route="overview" onClick={() => { closeMobile(); setActiveTab('overview'); }}>
                {uiText(locale, '总览', 'Overview', '總覽')}
              </button>
              {visibleNavTabs.map(({ id, labelKey }) => (
                <button type="button" className="experience-button" data-experience-route={id} key={id} onClick={() => { closeMobile(); setActiveTab(id); }}>
                  {t(locale, labelKey)}
                </button>
              ))}
              <button type="button" className="experience-button" data-testid="mobile-more-compare" onClick={() => { closeMobile(); setActiveTab('compare'); }}>
                {uiText(locale, '参考对比', 'Reference comparison', '參考對比')}
              </button>
              <button type="button" className="experience-button" onClick={() => { closeMobile(); setMobileStatsOpen(true); }}>
                {uiText(locale, '构筑面板', 'Build stats', '流派面板')}
              </button>
              <button type="button" className="experience-button" onClick={() => { closeMobile(); openLabs(); }}>
                {uiText(locale, '实验室', 'Labs', '實驗室')}
              </button>
              <button type="button" className="experience-button" data-testid="mobile-more-commands" onClick={() => { closeMobile(); openCommandPalette(); }}>
                {uiText(locale, '命令与帮助', 'Commands and help', '命令與說明')}
              </button>
            </div>
          </div>
        </div>
      )}
      {labsOpen && <ErrorBoundary scope="workspace" locale={locale} resetKeys={[labsOpen]} onDismiss={closeLabs} onResetBuild={() => loadSampleBuild(build.game)}>
        <Suspense fallback={null}><LabsModal onClose={closeLabs} /></Suspense>
      </ErrorBoundary>}
      {commandPaletteOpen && (
        <ErrorBoundary scope="workspace" locale={locale} resetKeys={[commandPaletteOpen]} onDismiss={closeCommandPalette} onResetBuild={() => loadSampleBuild(build.game)}>
          <Suspense fallback={null}>
            <CommandPaletteModal
              shortcutTabs={shortcutTabs}
              onOpenLabs={openLabs}
              open={commandPaletteOpen}
              initialMode={commandPaletteMode}
              onClose={closeCommandPalette}
            />
          </Suspense>
        </ErrorBoundary>
      )}
    </div></BuildInspectorProvider>
  );
}

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardPaste,
  Compass,
  Copy,
  Crosshair,
  Flame,
  List,
  Minus,
  Plus,
  RotateCcw,
  ScatterChart,
  Search,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import {
  buildPoe2TimelessTradeBatches,
  buildPoe2TimelessTradeQueryJson,
  getPopularPoe2TimelessModPresets,
  hasPoe2TimelessSolverSupport,
  listPoe2DesecratedOverrideOptions,
  listPoe2SearchableTimelessMods,
  listPoe2TimelessFinderJewels,
  POE2_TENCENT_TRADE_URL_MAX_LEN,
  type Poe2TimelessFinderJewelId,
  type Poe2TimelessTradeLeague,
  type Poe2TimelessTradeRealm,
  type Poe2TimelessTradeStatus,
} from '@webpob/calc';
import { stripItemModTags, type Locale, type TimelessJewelDataset } from '@webpob/core';
import { getTreeForGame, loadOfficialTimelessJewels, TimelessTimeoutError } from '@webpob/data';
import { localizeStatLine, toSimplifiedZh, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../../store/useWebPobStore';
import { getDefaultTradeStatus } from '../../utils/itemDisplayName';
import { describeJewelEvictionConflict } from '../../utils/jewelSocketDiscovery';
import { poe2ConquerorLabel } from '../../utils/poe2/poe2ConqueredNotables';
import { stripPoe2PassiveEquipmentWording } from '../../utils/poe2/poe2TimelessVisuals';
import {
  buildPoe2FinderItemText,
  canApplyExactPoe2TimelessSeed,
  choosePoe2TimelessFinderSocket,
  createPoe2TimelessJewelItem,
  detectEquippedPoe2TimelessJewel,
  equipPoe2TimelessFinderItem,
  evaluatePoe2TimelessSearchGuard,
  filterPoe2FinderSocketOptions,
  filterPoe2TimelessMods,
  getPoe2ActiveAllocatedNodeSet,
  listPoe2FinderSocketOptions,
  listPoe2TimelessRadiusNotables,
  parsePoe2TimelessJewelPaste,
  resolveInitialPoe2FinderMode,
  summarizePoe2TimelessMatchedEffects,
  type Poe2SocketFilterMode,
  type Poe2TimelessFinderMode,
} from '../../utils/poe2/poe2TimelessFinderHelpers';
import type {
  Poe2TimelessCanvasPreview,
  Poe2TimelessTreeHandoff,
} from '../../utils/poe2/poe2TimelessCanvasPreview';
import type { Poe2TimelessModImpact } from '../../utils/poe2/poe2TimelessLiveScoring';
import {
  getLoadedTreeNodeSprites,
  loadTreeNodeSprites,
  resolveTimelessIconCssStyle,
  type TreeNodeSpriteManifest,
} from '../../utils/treeNodeSprites';
import type { Poe2TimelessLiveMatch } from '../../workers/calc.worker';
import { prewarmTimelessSearchWorker, scorePoe2TimelessModsInWorker, searchPoe2TimelessJewelsInWorker } from '../../workers/calcWorkerClient';
import { Poe2TimelessScatterChart } from './Poe2TimelessScatterChart';

export interface Poe2TimelessJewelFinderModalProps {
  socketNodeId?: number;
  initialMode?: Poe2TimelessFinderMode;
  initialJewelKey?: Poe2TimelessFinderJewelId;
  initialConqueror?: string;
  initialScope?: Scope;
  initialSelectedNodes?: readonly number[];
  initialExactSeed?: number;
  initialDesecratedOverrides?: readonly string[];
  initialDesecratedPassiveGrants?: readonly string[];
  initialResults?: readonly Poe2TimelessLiveMatch[];
  initialActiveSeed?: number;
  initialLastSearchMode?: Poe2TimelessFinderMode;
  initialFocusNodeId?: number;
  dockedToTree?: boolean;
  onPreviewChange?: (preview: Poe2TimelessCanvasPreview | null) => void;
  onLocateNode?: (nodeId: number, mode: 'socket_radius' | 'node_focus') => void;
  onRegisterCanvasNodeToggle?: (fn: ((nodeId: number) => void) | null) => void;
  onDockOnTree?: (handoff: Poe2TimelessTreeHandoff) => void;
  onClose: () => void;
}

type Scope = 'allocated' | 'all_in_radius';
type DesiredMod = { passiveId: string; weight: number; minCount: number };
type SearchError = 'timeout' | 'search' | 'equip';
type ResultsView = 'map' | 'list';
type TradeScope = 'results' | 'picked' | 'active';

interface FinderSelection {
  mode: Poe2TimelessFinderMode;
  jewelKey: Poe2TimelessFinderJewelId;
  conqueror: string;
  socket: number | undefined;
  scope: Scope;
  selectedNodes: number[] | null;
  exactSeed: string;
  overrides: [string, string];
  desecratedPassiveGrants: readonly string[];
  requireOverride: boolean;
}

// Scheme A — Obsidian & Champagne Gold Astrolabe ("黑金星盘")
const control = 'pob-input w-full min-w-0 max-w-full px-2.5 py-1.5 text-sm';
const button = 'max-w-full rounded-[var(--small)] border border-[var(--f-edge)] bg-[var(--btn)] px-2.5 py-1.5 text-sm text-[var(--ink)] transition hover:border-[var(--hair)] hover:bg-[var(--btn-hover)] hover:text-[var(--lit)] disabled:cursor-not-allowed disabled:opacity-45';
const toggle = `${button} aria-pressed:border-[var(--accent)] aria-pressed:bg-[var(--fade)] aria-pressed:text-[var(--lit)]`;
const panel = 'pob-panel min-w-0 space-y-3 bg-[color-mix(in_srgb,var(--paper)_58%,var(--plate))] p-3';
const heading = 'font-semibold tracking-[0.01em] text-[var(--lit)]';
const warning = 'rounded-[var(--radius)] border border-[var(--hair)] bg-[var(--fade)] p-2.5 text-sm text-[var(--lit)]';
const tradeLink = 'inline-flex max-w-full items-center justify-center rounded-[var(--small)] border border-[var(--hair)] bg-[var(--fade)] px-2.5 py-1.5 text-sm font-medium text-[var(--lit)] transition hover:border-[var(--accent)] hover:brightness-110';

const EMPTY_NODE_IDS: readonly number[] = [];

const optionKey = (value: string) => toSimplifiedZh(value.trim()).toLowerCase();

function formatSignedDeltaPct(value: number): string {
  const sign = value > 0 ? '+' : value < 0 ? '−' : '';
  return `${sign}${Math.abs(value).toFixed(1)}%`;
}

function TimelessPassiveIcon({
  sprites,
  iconKey,
  size = 28,
  highlight = false,
  onSheetReady,
}: {
  sprites: TreeNodeSpriteManifest | null;
  iconKey?: string;
  size?: number;
  highlight?: boolean;
  onSheetReady?: () => void;
}) {
  const style = resolveTimelessIconCssStyle(sprites, iconKey, size, false, onSheetReady);
  if (!style) return null;
  return (
    <span
      aria-hidden="true"
      data-testid={iconKey ? `poe2-timeless-icon-${iconKey}` : undefined}
      className={`inline-block shrink-0 rounded-full border bg-no-repeat shadow-sm ${
        highlight
          ? 'border-[var(--accent)] shadow-[0_0_8px_var(--halo)]'
          : 'border-[var(--hair)]'
      }`}
      style={{
        ...style,
        backgroundColor: 'var(--paper)',
      }}
    />
  );
}

function ModDeltaPills({
  impact,
  locale,
  compact = false,
}: {
  impact?: Poe2TimelessModImpact;
  locale: Locale;
  compact?: boolean;
}) {
  if (!impact) return null;
  const showDps = Math.abs(impact.dpsDeltaPct) >= 0.05;
  const showEhp = Math.abs(impact.ehpDeltaPct) >= 0.05;
  if (!showDps && !showEhp) return null;
  const textClass = compact ? 'text-[10px]' : 'text-[11px]';
  return (
    <span className={`inline-flex shrink-0 flex-wrap items-center gap-1 tabular-nums ${textClass}`}>
      {showDps && (
        <span className={`rounded px-1 py-0.5 font-medium ${impact.dpsDeltaPct > 0 ? 'bg-emerald-500/12 text-emerald-300' : 'bg-rose-500/12 text-rose-300'}`}>
          {formatSignedDeltaPct(impact.dpsDeltaPct)} {uiText(locale, '秒伤', 'DPS', '秒傷')}
        </span>
      )}
      {showEhp && (
        <span className={`rounded px-1 py-0.5 font-medium ${impact.ehpDeltaPct > 0 ? 'bg-sky-500/12 text-sky-300' : 'bg-rose-500/12 text-rose-300'}`}>
          {formatSignedDeltaPct(impact.ehpDeltaPct)} EHP
        </span>
      )}
    </span>
  );
}

export function Poe2TimelessJewelFinderModal(props: Poe2TimelessJewelFinderModalProps) {
  const { build, locale, transformBuild, buildSessionEpoch = 0 } = useWebPobStore();
  const text = (cn: string, en: string, tw: string) => uiText(locale, cn, en, tw);
  const titleId = useId();
  const subtitleId = useId();
  const modOptionsId = useId();
  const socketLabelId = useId();
  const socketListboxId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const resultsSectionRef = useRef<HTMLElement>(null);
  const wasSearching = useRef(false);
  const searchRef = useRef<AbortController | null>(null);
  const scoreModsRef = useRef<AbortController | null>(null);
  const latestSessionEpochRef = useRef(buildSessionEpoch);
  latestSessionEpochRef.current = buildSessionEpoch;
  const prevSessionEpochRef = useRef(buildSessionEpoch);
  const modSearchRef = useRef<HTMLDivElement>(null);
  const modInputRef = useRef<HTMLInputElement>(null);
  const socketPickerRef = useRef<HTMLDivElement>(null);
  const socketTriggerRef = useRef<HTMLButtonElement>(null);
  const socketSearchInputRef = useRef<HTMLInputElement>(null);
  const pasteToggleRef = useRef<HTMLButtonElement>(null);
  const [dataset, setDataset] = useState<TimelessJewelDataset | null>(null);
  const [sprites, setSprites] = useState<TreeNodeSpriteManifest | null>(() => getLoadedTreeNodeSprites('poe2'));
  const [, setSpriteTick] = useState(0);
  const mountedRef = useRef(true);
  const loadAttemptRef = useRef(0);
  const notifySpriteReadyRef = useRef(() => {
    if (mountedRef.current) setSpriteTick(tick => tick + 1);
  });
  const [loadError, setLoadError] = useState(false);

  function requestTimelessDataset() {
    const attempt = ++loadAttemptRef.current;
    setLoadError(false);
    void loadOfficialTimelessJewels('poe2', '/data').then(data => {
      if (mountedRef.current && loadAttemptRef.current === attempt) {
        setDataset(data);
        setLoadError(!data);
      }
    }).catch(() => {
      if (mountedRef.current && loadAttemptRef.current === attempt) {
        setLoadError(true);
      }
    });
  }
  const [selection, setSelection] = useState<FinderSelection | null>(null);
  const [desired, setDesired] = useState<DesiredMod[]>([]);
  const [minimum, setMinimum] = useState(0);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [nodeFilterOpen, setNodeFilterOpen] = useState(false);
  const [browseAllMods, setBrowseAllMods] = useState(false);
  const [query, setQuery] = useState('');
  const [modOpen, setModOpen] = useState(false);
  const [socketPickerOpen, setSocketPickerOpen] = useState(false);
  const [socketQuery, setSocketQuery] = useState('');
  const [socketFilterMode, setSocketFilterMode] = useState<Poe2SocketFilterMode>('all');
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteError, setPasteError] = useState(false);
  const [modImpacts, setModImpacts] = useState<Record<string, Poe2TimelessModImpact> | null>(null);
  const [scoringMods, setScoringMods] = useState(false);
  const [rowsState, setRowsState] = useState<{ epoch: number; rows: Poe2TimelessLiveMatch[] | null }>(() => ({
    epoch: buildSessionEpoch,
    rows: props.initialResults?.length ? [...props.initialResults] : null,
  }));
  const rows = rowsState.epoch === buildSessionEpoch ? rowsState.rows : null;
  const setRows = (nextRows: Poe2TimelessLiveMatch[] | null) =>
    setRowsState({ epoch: latestSessionEpochRef.current, rows: nextRows });
  const [lastSearchMode, setLastSearchMode] = useState<Poe2TimelessFinderMode | null>(() =>
    props.initialLastSearchMode ?? (props.initialResults?.length ? (props.initialMode ?? 'exact') : null),
  );
  const [resultsView, setResultsView] = useState<ResultsView>(() => {
    const seededMode = props.initialLastSearchMode ?? props.initialMode;
    const isRank = seededMode === 'best_dps' || seededMode === 'best_ehp';
    return isRank && props.initialResults?.some(entry => entry.impact) ? 'map' : 'list';
  });
  const [activeSeed, setActiveSeed] = useState<number | null>(() =>
    props.initialActiveSeed ?? props.initialResults?.[0]?.seed ?? null,
  );
  const [isLargeViewport, setIsLargeViewport] = useState(() =>
    typeof window === 'undefined' ? true : window.innerWidth >= 1024,
  );
  const [pickedSeeds, setPickedSeeds] = useState<number[]>([]);
  const [copiedSeed, setCopiedSeed] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SearchError | null>(null);
  const [equipped, setEquipped] = useState<{ seed: number; conqueror: string } | null>(null);
  const [tradeRealm, setTradeRealm] = useState<Poe2TimelessTradeRealm>(locale === 'zh-CN' ? 'tencent' : 'intl');
  const [tradeLeague, setTradeLeague] = useState<Poe2TimelessTradeLeague>('current');
  const [tradeStatus, setTradeStatus] = useState<Poe2TimelessTradeStatus>(getDefaultTradeStatus(tradeRealm));
  const [tradeScope, setTradeScope] = useState<TradeScope>('results');
  const [tradeBatchIndex, setTradeBatchIndex] = useState(0);
  const [clipboardResult, setClipboardResult] = useState<{ json: string; copied: boolean } | null>(null);

  useEffect(() => prewarmTimelessSearchWorker('poe2', build.tree.treeVersion, locale), [build.tree.treeVersion, locale]);

  useEffect(() => {
    mountedRef.current = true;
    let active = true;
    requestTimelessDataset();
    void loadTreeNodeSprites('poe2', notifySpriteReadyRef.current).then(manifest => {
      if (active && manifest) setSprites(manifest);
    }).catch(() => undefined);
    const previousFocus = document.activeElement;
    closeRef.current?.focus();
    return () => {
      active = false;
      mountedRef.current = false;
      loadAttemptRef.current += 1;
      searchRef.current?.abort();
      if (
        !props.dockedToTree &&
        previousFocus &&
        previousFocus instanceof HTMLElement &&
        previousFocus.isConnected
      ) {
        previousFocus.focus();
      }
    };
  }, []);

  useEffect(() => {
    if (prevSessionEpochRef.current === buildSessionEpoch) return;
    prevSessionEpochRef.current = buildSessionEpoch;
    searchRef.current?.abort();
    searchRef.current = null;
    setBusy(false);
    setSelection(null);
    setRows(null);
    setActiveSeed(null);
    setPickedSeeds([]);
    setCopiedSeed(null);
    setError(null);
    setEquipped(null);
    setClipboardResult(null);
    setModImpacts(null);
    setScoringMods(false);
  }, [buildSessionEpoch]);

  useEffect(() => {
    if (!props.dockedToTree || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    const onResize = () => setIsLargeViewport(window.innerWidth >= 1024);
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [props.dockedToTree]);

  useEffect(() => {
    if (!modOpen) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !modSearchRef.current?.contains(event.target)) setModOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [modOpen]);

  useEffect(() => {
    if (!socketPickerOpen) return;
    socketSearchInputRef.current?.focus();
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !socketPickerRef.current?.contains(event.target)) {
        closeSocketPicker(false);
      }
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [socketPickerOpen]);

  useEffect(() => {
    if (busy) cancelButtonRef.current?.focus();
    else if (wasSearching.current && document.activeElement === document.body) searchButtonRef.current?.focus();
    wasSearching.current = busy;
  }, [busy]);

  useEffect(() => {
    if (rows && rows.length > 0) {
      const el = resultsSectionRef.current;
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }
  }, [rows]);

  const tree = useMemo(() => dataset && build.game === 'poe2'
    ? getTreeForGame('poe2', build.tree.treeVersion)
    : null, [dataset, build.game, build.tree.treeVersion]);
  const supported = Boolean(tree && hasPoe2TimelessSolverSupport(tree.version, dataset) &&
    hasPoe2TimelessSolverSupport(build.tree.treeVersion ?? tree.version, dataset));
  const jewels = useMemo(() => dataset ? listPoe2TimelessFinderJewels(locale, dataset).map(jewel => ({
    ...jewel, conquerors: jewel.conquerors.map(conqueror => ({ ...conqueror, name: poe2ConquerorLabel(conqueror.id, locale) })),
  })) : [], [locale, dataset]);
  const sockets = useMemo(() => tree && supported ? listPoe2FinderSocketOptions(build, tree, locale, dataset) : [],
    [build, tree, supported, locale, dataset]);
  const detected = useMemo(() => supported && !props.initialJewelKey
    ? detectEquippedPoe2TimelessJewel(build, sockets, props.socketNodeId)
    : null, [supported, build, sockets, props.initialJewelKey, props.socketNodeId]);
  const initialSocket = useMemo(() => choosePoe2TimelessFinderSocket(sockets, detected?.socketNodeId ?? props.socketNodeId),
    [sockets, props.socketNodeId, detected?.socketNodeId]);
  const jewelKey = selection?.jewelKey ?? props.initialJewelKey ?? detected?.jewelKey ?? 'heroicTragedy';
  const jewel = jewels.find(entry => entry.id === jewelKey);
  const allDesecratedOverrideOptions = useMemo(() => tree && supported
    ? listPoe2DesecratedOverrideOptions(locale, tree.version, dataset) : [], [tree, supported, locale, dataset]);
  const overrideOptions = jewelKey === 'undyingHate' ? allDesecratedOverrideOptions : [];
  const requestedConqueror = selection?.conqueror ?? props.initialConqueror ?? detected?.conqueror ?? 'any';
  const conquerorInfo = jewel?.conquerors.find(entry => entry.id.toLowerCase() === requestedConqueror.toLowerCase());
  const conqueror = conquerorInfo?.id ?? 'any';
  const resolveOverrideIds = (names: readonly string[] | undefined): [string, string] => {
    const ids = (names ?? []).flatMap(name => {
      const option = allDesecratedOverrideOptions.find(entry => [entry.id, entry.nameEn, entry.nameZh, entry.nameZhTw]
        .some(value => optionKey(value) === optionKey(name)));
      return option ? [option.id] : [];
    });
    const unique = [...new Set(ids)];
    return [unique[0] ?? '', unique[1] ?? ''];
  };
  const initialOverrideIds = useMemo(
    () => resolveOverrideIds(props.initialDesecratedOverrides ?? detected?.desecratedOverrideNames),
    [props.initialDesecratedOverrides, detected, allDesecratedOverrideOptions],
  );
  const initialPassiveGrants = useMemo(
    () => props.initialDesecratedPassiveGrants !== undefined
      ? [...props.initialDesecratedPassiveGrants]
      : detected?.jewelKey === jewelKey ? detected.desecratedPassiveGrants : [],
    [props.initialDesecratedPassiveGrants, detected, jewelKey],
  );
  const editor: FinderSelection = selection ?? {
    mode: props.initialMode ?? resolveInitialPoe2FinderMode(props.initialExactSeed),
    jewelKey,
    conqueror,
    socket: initialSocket?.socketNodeId,
    scope: props.initialScope ?? initialSocket?.scope ?? 'allocated',
    selectedNodes: props.initialSelectedNodes ? [...props.initialSelectedNodes] : null,
    exactSeed: String(props.initialExactSeed ?? detected?.seed ?? ''),
    overrides: initialOverrideIds,
    desecratedPassiveGrants: jewelKey === 'undyingHate' ? initialPassiveGrants : [],
    requireOverride: false,
  };
  const mode = editor.mode;
  const socketOption = sockets.find(entry => entry.nodeId === editor.socket);
  const socket = socketOption?.nodeId;
  const allocatedSocketCount = useMemo(() => sockets.filter(entry => entry.allocated).length, [sockets]);
  const nearbySocketCount = useMemo(
    () => sockets.filter(entry => entry.allocated || entry.pointsToAllocate <= 8).length,
    [sockets],
  );
  const effectiveSocketFilterMode: Poe2SocketFilterMode =
    (socketFilterMode === 'allocated' && allocatedSocketCount === 0) ||
    (socketFilterMode === 'nearby' && nearbySocketCount === 0)
      ? 'all'
      : socketFilterMode;
  useEffect(() => {
    if (effectiveSocketFilterMode !== socketFilterMode) {
      setSocketFilterMode('all');
    }
  }, [effectiveSocketFilterMode, socketFilterMode]);
  const filteredSocketOptions = useMemo(
    () => socketPickerOpen
      ? filterPoe2FinderSocketOptions(sockets, socketQuery, effectiveSocketFilterMode, tree, locale, dataset)
      : [],
    [socketPickerOpen, sockets, socketQuery, effectiveSocketFilterMode, tree, locale, dataset],
  );

  const scoringGrantsKey = jewelKey === 'undyingHate' ? editor.desecratedPassiveGrants.join('\n') : '';
  const scoringGrants = useMemo(
    () => jewelKey === 'undyingHate' ? [...editor.desecratedPassiveGrants] : undefined,
    [jewelKey, scoringGrantsKey],
  );
  const hasTriggeredInitialScoreRef = useRef(false);

  // Live background per-notable DPS/EHP sensitivity scoring for the active build & socket.
  // Fire immediately on first mount to warm the worker, and debounce subsequent changes so
  // rapid jewel/socket toggles never queue obsolete scores ahead of explicit Search.
  useEffect(() => {
    if (!supported || socket === undefined || !dataset) {
      setModImpacts(null);
      setScoringMods(false);
      return;
    }
    const controller = new AbortController();
    scoreModsRef.current = controller;
    const startSessionEpoch = latestSessionEpochRef.current;
    let active = true;
    let debounceTimer: ReturnType<typeof setTimeout> | undefined;
    setModImpacts(null);
    setScoringMods(true);
    const runScore = () => {
      if (!active || controller.signal.aborted) return;
      void scorePoe2TimelessModsInWorker(build, { jewelKey, socketNodeId: socket, desecratedPassiveGrants: scoringGrants }, locale, controller.signal, 60_000)
        .then(result => {
          if (active && !controller.signal.aborted && latestSessionEpochRef.current === startSessionEpoch) {
            setModImpacts(result);
            setScoringMods(false);
          }
        })
        .catch(() => {
          if (active && latestSessionEpochRef.current === startSessionEpoch) setScoringMods(false);
        })
        .finally(() => {
          if (scoreModsRef.current === controller) scoreModsRef.current = null;
        });
    };

    const onAbort = () => {
      if (debounceTimer !== undefined) {
        clearTimeout(debounceTimer);
        debounceTimer = undefined;
      }
      if (active && latestSessionEpochRef.current === startSessionEpoch) setScoringMods(false);
    };
    controller.signal.addEventListener('abort', onAbort, { once: true });

    if (!hasTriggeredInitialScoreRef.current) {
      hasTriggeredInitialScoreRef.current = true;
      runScore();
    } else {
      debounceTimer = setTimeout(() => {
        debounceTimer = undefined;
        runScore();
      }, 200);
    }
    return () => {
      active = false;
      if (debounceTimer !== undefined) clearTimeout(debounceTimer);
      controller.signal.removeEventListener('abort', onAbort);
      if (scoreModsRef.current === controller) scoreModsRef.current = null;
      controller.abort();
    };
  }, [build, buildSessionEpoch, jewelKey, socket, locale, supported, dataset, scoringGrants]);

  const allocated = useMemo(() => getPoe2ActiveAllocatedNodeSet(build), [build]);
  const notables = useMemo(() => tree && socket !== undefined
    ? listPoe2TimelessRadiusNotables(tree, socket, allocated, locale, dataset)
    : [], [tree, socket, allocated, locale, dataset]);
  const eligibleNodeIds = useMemo(() => notables.map(node => node.nodeId), [notables]);
  const eligibleNodeIdSet = useMemo(() => new Set(eligibleNodeIds), [eligibleNodeIds]);
  const targetNodes = useMemo(
    () => editor.selectedNodes === null
      ? notables.filter(node => editor.scope === 'all_in_radius' || node.allocated).map(node => node.nodeId)
      : editor.selectedNodes.filter(id => eligibleNodeIdSet.has(id)),
    [editor.selectedNodes, editor.scope, notables, eligibleNodeIdSet],
  );
  const targetNodeSet = useMemo(() => new Set(targetNodes), [targetNodes]);
  const mods = useMemo(() => tree && supported ? listPoe2SearchableTimelessMods(jewelKey, locale, tree.version, dataset) : [],
    [tree, supported, jewelKey, locale, dataset]);
  const modById = useMemo(() => new Map(mods.map(mod => [mod.id, mod])), [mods]);
  const desiredById = useMemo(() => new Map(desired.map(entry => [entry.passiveId, entry])), [desired]);
  const presets = useMemo(() => tree && supported ? getPopularPoe2TimelessModPresets(jewelKey, locale, tree.version, dataset) : [],
    [tree, supported, jewelKey, locale, dataset]);
  const showModList = mode === 'effects' && (modOpen || browseAllMods);
  const filteredMods = showModList ? filterPoe2TimelessMods(mods, query) : [];
  const overrideIds = useMemo(
    () => (jewelKey === 'undyingHate' ? editor.overrides.filter(Boolean) : []),
    [jewelKey, editor.overrides[0], editor.overrides[1]],
  );
  const requireOverride = editor.requireOverride && overrideIds.length > 0;
  const validExactSeed = canApplyExactPoe2TimelessSeed(jewel, jewel?.conquerors[0]?.id ?? '', editor.exactSeed);
  const canApply = canApplyExactPoe2TimelessSeed(jewel, conqueror, editor.exactSeed);
  const guard = evaluatePoe2TimelessSearchGuard({
    mode,
    jewelKey,
    desired: mode === 'effects' ? desired : [],
    minimum: mode === 'effects' ? minimum : 0,
    exactSeed: mode === 'exact' ? editor.exactSeed : '',
    desecratedOverrideNames: overrideIds,
    requireDesecratedOverrideOnTarget: mode === 'effects' && requireOverride,
  });
  const ready = Boolean(supported && jewel && socket !== undefined);
  const seedRange = jewel ? `${jewel.minSeed}–${jewel.maxSeed}` : '';
  const totalSeedCount = jewel ? (jewel.maxSeed - jewel.minSeed + 1).toLocaleString(locale) : '';
  const hasCustomAdvanced = minimum > 0 || desired.some(entry => entry.weight !== 1 || entry.minCount > 0);
  const isRankMode = mode === 'best_dps' || mode === 'best_ehp';

  const topScoredMods = useMemo(() => {
    if (!modImpacts || !mods.length) return [];
    const metric = mode === 'best_ehp' ? 'ehpDeltaPct' : 'dpsDeltaPct';
    return mods
      .map(mod => ({ mod, impact: modImpacts[mod.id] }))
      .filter((entry): entry is { mod: typeof mods[number]; impact: Poe2TimelessModImpact } =>
        Boolean(entry.impact && entry.impact[metric] > 0.05))
      .sort((a, b) => b.impact[metric] - a.impact[metric])
      .slice(0, 6);
  }, [modImpacts, mods, mode]);

  const searchGuidance = !ready ? '' : targetNodes.length === 0
    ? props.dockedToTree
      ? text('请先在右侧大画布圆圈内或上方范围列中选择至少一个树上核心天赋节点。', 'Select at least one notable on the passive tree canvas or target scope bar.', '請先在右側大畫布圓圈內或上方範圍列中選擇至少一個樹上核心天賦節點。')
      : text('请先在上方范围列或自选节点列表中选择至少一个树上核心天赋节点。', 'Select at least one tree notable from the scope bar or notable list.', '請先在上方範圍列或自選節點清單中選擇至少一個樹上核心天賦節點。')
    : mode === 'exact'
      ? !editor.exactSeed.trim()
        ? text(`请输入范围为 ${seedRange} 的种子编号，或点击「粘贴珠宝」直接导入。`, `Enter a seed in ${seedRange}, or click Paste Jewel to import item text.`, `請輸入範圍為 ${seedRange} 的種子編號，或點擊「貼上珠寶」直接匯入。`)
        : !validExactSeed
          ? text(`请输入范围为 ${seedRange} 的整数种子。`, `Enter a whole-number seed in the range ${seedRange}.`, `請輸入範圍為 ${seedRange} 的整數種子。`)
          : ''
      : guard.allowed ? '' : guard.reason === 'missing_desired_mods'
        ? jewelKey === 'undyingHate'
          ? text('请在下方点选至少一个想要的大点效果，或勾选要求渎灵覆盖命中树上节点。', 'Pick at least one desired notable effect below, or require a desecrated override on a selected tree notable.', '請在下方點選至少一個想要的大點效果，或勾選要求瀆靈覆蓋命中樹上節點。')
          : text('请在下方点选至少一个想要的大点效果。', 'Pick at least one desired notable effect below.', '請在下方點選至少一個想要的大點效果。')
        : text('最低总分大于零时，至少需要一个正权重效果。', 'A positive minimum score requires at least one positively weighted effect.', '最低總分大於零時，至少需要一個正權重效果。');

  const equipConqueror = conquerorInfo ?? jewel?.conquerors[0];
  const detectedJewelInfo = detected ? jewels.find(entry => entry.id === detected.jewelKey) : undefined;
  const detectedConquerorName = detected
    ? (detectedJewelInfo?.conquerors.find(c => c.id.toLowerCase() === detected.conqueror.toLowerCase())?.name ?? detected.conqueror)
    : '';
  const eviction = useMemo(() => {
    if (!tree || !jewel || !equipConqueror || socket === undefined || build.config?.rawInputs?.ignoreJewelLimits ||
      !Object.keys(build.tree.socketedJewels ?? {}).some(id => Number(id) !== socket)) return null;
    const item = createPoe2TimelessJewelItem({ jewelKey: jewel.id, conqueror: equipConqueror.id, seed: jewel.minSeed, dataset });
    return describeJewelEvictionConflict(build, tree, socket, item, locale);
  }, [build, tree, jewel, equipConqueror, socket, locale, dataset]);

  const activeMatchIndex = useMemo(() => {
    if (!rows?.length) return -1;
    const idx = activeSeed !== null ? rows.findIndex(row => row.seed === activeSeed) : -1;
    return idx >= 0 ? idx : 0;
  }, [rows, activeSeed]);
  const activeMatch = activeMatchIndex >= 0 && rows ? rows[activeMatchIndex]! : null;
  const pickedSeedSet = useMemo(() => new Set(pickedSeeds), [pickedSeeds]);
  const validPickedSeeds = useMemo(
    () => jewel ? pickedSeeds.filter(seed => seed >= jewel.minSeed && seed <= jewel.maxSeed) : [],
    [pickedSeeds, jewel],
  );
  const activeConquerorInfo = useMemo(() => {
    if (conquerorInfo) return conquerorInfo;
    const simId = activeMatch?.simulatedConqueror;
    return simId ? jewel?.conquerors.find(entry => entry.id.toLowerCase() === simId.toLowerCase()) : undefined;
  }, [conquerorInfo, activeMatch?.simulatedConqueror, jewel]);
  const desiredIdSet = useMemo(() => new Set(desired.map(entry => entry.passiveId)), [desired]);

  const matchedNodeIds = useMemo<readonly number[]>(() => {
    if (!activeMatch) return EMPTY_NODE_IDS;
    const ids = new Set<number>();
    for (const change of activeMatch.notableChanges) {
      if (change.matchedPassiveId || change.source === 'desecrated_override' || (lastSearchMode === 'exact' && desiredIdSet.has(change.passiveId))) {
        ids.add(change.nodeId);
      }
    }
    for (const hit of activeMatch.desecratedOverrideHits ?? []) {
      if (hit.inTargetScope) ids.add(hit.targetNodeId);
    }
    if (ids.size === 0) {
      const rankMetric = lastSearchMode === 'best_ehp' ? 'ehpDeltaPct' : 'dpsDeltaPct';
      for (const change of activeMatch.notableChanges) {
        const delta = modImpacts?.[change.passiveId]?.[rankMetric];
        if ((typeof delta === 'number' && delta > 0.05) || change.allocated) {
          ids.add(change.nodeId);
        }
      }
    }
    return ids.size > 0 ? [...ids] : EMPTY_NODE_IDS;
  }, [activeMatch, lastSearchMode, desiredIdSet, modImpacts]);

  const canvasPreview = useMemo<Poe2TimelessCanvasPreview | null>(() => {
    if (!supported || socket === undefined) return null;
    const previewConqueror = activeConquerorInfo?.id ?? equipConqueror?.id;
    return {
      socketNodeId: socket,
      jewelKey,
      eligibleNodeIds,
      targetNodeIds: targetNodes,
      matchedNodeIds,
      previewSeed: activeMatch && previewConqueror
        ? {
            seed: activeMatch.seed,
            conqueror: previewConqueror,
            desecratedOverrideNames: overrideIds,
            desecratedPassiveGrants: jewelKey === 'undyingHate' ? editor.desecratedPassiveGrants : undefined,
          }
        : null,
    };
  }, [supported, socket, jewelKey, eligibleNodeIds, targetNodes, matchedNodeIds, activeMatch, activeConquerorInfo, equipConqueror, overrideIds, editor.desecratedPassiveGrants]);

  const onPreviewChangeRef = useRef(props.onPreviewChange);
  onPreviewChangeRef.current = props.onPreviewChange;
  const lastPreviewSignatureRef = useRef<string | null>(null);
  useEffect(() => {
    const signature = canvasPreview
      ? `${canvasPreview.socketNodeId}|${canvasPreview.jewelKey}|${(canvasPreview.eligibleNodeIds ?? []).join(',')}|${canvasPreview.targetNodeIds.join(',')}|${(canvasPreview.matchedNodeIds ?? []).join(',')}|${
          canvasPreview.previewSeed
            ? `${canvasPreview.previewSeed.seed}:${canvasPreview.previewSeed.conqueror}:${(canvasPreview.previewSeed.desecratedOverrideNames ?? []).join(',')}:${(canvasPreview.previewSeed.desecratedPassiveGrants ?? []).join(',')}`
            : ''
        }`
      : 'null';
    if (lastPreviewSignatureRef.current === signature) return;
    lastPreviewSignatureRef.current = signature;
    onPreviewChangeRef.current?.(canvasPreview);
  }, [canvasPreview]);
  useEffect(() => () => {
    lastPreviewSignatureRef.current = null;
    onPreviewChangeRef.current?.(null);
  }, []);

  const onLocateNodeRef = useRef(props.onLocateNode);
  onLocateNodeRef.current = props.onLocateNode;
  const initialFocusConsumedRef = useRef(false);
  useEffect(() => {
    if (!props.dockedToTree || !supported || socket === undefined) return;
    if (!initialFocusConsumedRef.current && props.initialFocusNodeId !== undefined) {
      initialFocusConsumedRef.current = true;
      onLocateNodeRef.current?.(props.initialFocusNodeId, 'node_focus');
      return;
    }
    initialFocusConsumedRef.current = true;
    onLocateNodeRef.current?.(socket, 'socket_radius');
  }, [props.dockedToTree, supported, socket, props.initialFocusNodeId]);

  function resetResults() {
    searchRef.current?.abort();
    searchRef.current = null;
    setBusy(false);
    setRows(null);
    setLastSearchMode(null);
    setActiveSeed(null);
    setTradeBatchIndex(0);
    setError(null);
    setEquipped(null);
    setClipboardResult(null);
  }

  function updateSelection(patch: Partial<FinderSelection>) {
    if (patch.mode && patch.mode !== editor.mode) {
      setModOpen(false);
      setBrowseAllMods(false);
    }
    if ((patch.jewelKey && patch.jewelKey !== editor.jewelKey) || (patch.socket !== undefined && patch.socket !== editor.socket)) {
      setPickedSeeds([]);
      setTradeScope('results');
    }
    setSelection({ ...editor, ...patch });
    resetResults();
  }

  function inspectEquippedJewel() {
    if (!detected) return;
    const nextSocketChoice = choosePoe2TimelessFinderSocket(sockets, detected.socketNodeId);
    const socketChanged = detected.socketNodeId !== editor.socket;
    const jewelChanged = detected.jewelKey !== editor.jewelKey;
    const restoredOverrides: [string, string] =
      detected.jewelKey === 'undyingHate' ? resolveOverrideIds(detected.desecratedOverrideNames) : ['', ''];
    if (jewelChanged) {
      setDesired([]);
      setMinimum(0);
      setQuery('');
    }
    setModOpen(false);
    setBrowseAllMods(false);
    setPasteOpen(false);
    setPasteError(false);
    updateSelection({
      mode: 'exact',
      jewelKey: detected.jewelKey,
      conqueror: detected.conqueror,
      socket: detected.socketNodeId,
      ...(socketChanged ? { scope: nextSocketChoice?.scope ?? 'allocated', selectedNodes: null } : {}),
      exactSeed: String(detected.seed),
      overrides: restoredOverrides,
      desecratedPassiveGrants: detected.desecratedPassiveGrants,
      requireOverride: false,
    });
  }

  function applyPastedJewel() {
    const parsed = parsePoe2TimelessJewelPaste(pasteText, dataset);
    if (!parsed) {
      setPasteError(true);
      return;
    }
    const jewelChanged = parsed.jewelKey !== editor.jewelKey;
    const restoredOverrides: [string, string] =
      parsed.jewelKey === 'undyingHate' ? resolveOverrideIds(parsed.desecratedOverrideNames) : ['', ''];
    if (jewelChanged) {
      setDesired([]);
      setMinimum(0);
      setQuery('');
    }
    setPasteError(false);
    setPasteOpen(false);
    setModOpen(false);
    setBrowseAllMods(false);
    updateSelection({
      mode: 'exact',
      jewelKey: parsed.jewelKey,
      conqueror: parsed.conqueror,
      exactSeed: String(parsed.seed),
      overrides: restoredOverrides,
      desecratedPassiveGrants: parsed.desecratedPassiveGrants,
      requireOverride: false,
    });
  }

  function updateDesired(next: DesiredMod[]) {
    setDesired(next);
    resetResults();
  }

  function toggleMod(passiveId: string) {
    updateDesired(desired.some(mod => mod.passiveId === passiveId)
      ? desired.filter(mod => mod.passiveId !== passiveId)
      : [...desired, { passiveId, weight: 1, minCount: 0 }]);
  }

  function stepModMinCount(passiveId: string, delta: 1 | -1) {
    const existing = desiredById.get(passiveId);
    if (!existing) {
      if (delta > 0) updateDesired([...desired, { passiveId, weight: 1, minCount: 1 }]);
      return;
    }
    const nextMin = existing.minCount + delta;
    if (nextMin < 0) {
      updateDesired(desired.filter(entry => entry.passiveId !== passiveId));
      return;
    }
    updateDesired(desired.map(entry => entry.passiveId === passiveId ? { ...entry, minCount: nextMin } : entry));
  }

  function toggleTargetNode(nodeId: number) {
    if (!eligibleNodeIdSet.has(nodeId)) return;
    const next = targetNodeSet.has(nodeId)
      ? targetNodes.filter(id => id !== nodeId)
      : [...targetNodes, nodeId];
    updateSelection({ selectedNodes: next });
  }

  const toggleTargetNodeRef = useRef(toggleTargetNode);
  toggleTargetNodeRef.current = toggleTargetNode;
  const onRegisterCanvasNodeToggle = props.onRegisterCanvasNodeToggle;
  useEffect(() => {
    if (!onRegisterCanvasNodeToggle) return;
    onRegisterCanvasNodeToggle(id => toggleTargetNodeRef.current(id));
    return () => {
      onRegisterCanvasNodeToggle(null);
    };
  }, [onRegisterCanvasNodeToggle]);

  function buildTreeHandoff(focusNodeId?: number, matchOverride?: Poe2TimelessLiveMatch): Poe2TimelessTreeHandoff {
    const effectiveMatch = matchOverride ?? activeMatch;
    const seedNum = effectiveMatch?.seed ?? (validExactSeed ? Number(editor.exactSeed.trim()) : undefined);
    const conq = conqueror !== 'any'
      ? conqueror
      : effectiveMatch?.simulatedConqueror;
    const transferredResults = rows?.length
      ? rows
      : effectiveMatch
        ? [effectiveMatch]
        : undefined;
    return {
      socketNodeId: socket,
      initialMode: mode,
      initialJewelKey: jewelKey,
      initialConqueror: conq,
      initialScope: editor.scope,
      ...(editor.selectedNodes !== null ? { initialSelectedNodes: editor.selectedNodes } : {}),
      initialExactSeed: seedNum,
      initialDesecratedOverrides: overrideIds.length ? overrideIds : undefined,
      ...(jewelKey === 'undyingHate' ? { initialDesecratedPassiveGrants: [...editor.desecratedPassiveGrants] } : {}),
      ...(transferredResults?.length
        ? {
            initialResults: transferredResults,
            initialActiveSeed: effectiveMatch?.seed ?? transferredResults[0]!.seed,
            initialLastSearchMode: lastSearchMode ?? mode,
          }
        : {}),
      ...(focusNodeId !== undefined ? { focusNodeId } : {}),
    };
  }

  const canLocate = Boolean(props.onLocateNode || props.onDockOnTree);
  function locateNode(nodeId: number, locateMode: 'socket_radius' | 'node_focus', matchOverride?: Poe2TimelessLiveMatch) {
    if (matchOverride) setActiveSeed(matchOverride.seed);
    if (props.onLocateNode) {
      props.onLocateNode(nodeId, locateMode);
    } else if (props.onDockOnTree) {
      props.onDockOnTree(buildTreeHandoff(locateMode === 'node_focus' ? nodeId : undefined, matchOverride));
    }
  }

  function togglePickSeed(seed: number) {
    setPickedSeeds(prev => {
      const exists = prev.includes(seed);
      const next = exists ? prev.filter(entry => entry !== seed) : [...prev, seed];
      if (next.length === 0 && tradeScope === 'picked') {
        setTradeScope('results');
      }
      return next;
    });
    setTradeBatchIndex(0);
    setClipboardResult(null);
  }

  function closeModOptions() {
    modInputRef.current?.focus();
    setModOpen(false);
    setBrowseAllMods(false);
  }

  function closePastePanel() {
    setPasteOpen(false);
    setPasteError(false);
    pasteToggleRef.current?.focus();
  }

  function closeSocketPicker(restoreFocus = true) {
    setSocketPickerOpen(false);
    setSocketQuery('');
    if (restoreFocus) socketTriggerRef.current?.focus();
  }

  function selectSocketOption(nextSocketId: number, restoreFocus = true) {
    if (nextSocketId === socket) {
      closeSocketPicker(restoreFocus);
      return;
    }
    const next = choosePoe2TimelessFinderSocket(sockets, nextSocketId);
    if (next) updateSelection({ socket: next.socketNodeId, scope: next.scope, selectedNodes: null });
    closeSocketPicker(restoreFocus);
  }

  function handleSocketOptionKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const optionButtons = Array.from(
      socketPickerRef.current?.querySelectorAll<HTMLButtonElement>('[data-testid^="poe2-timeless-socket-option-"]') ?? [],
    );
    if (!optionButtons.length) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      optionButtons[Math.min(index + 1, optionButtons.length - 1)]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (index === 0) socketSearchInputRef.current?.focus();
      else optionButtons[index - 1]?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      optionButtons[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      optionButtons[optionButtons.length - 1]?.focus();
    }
  }

  const isDocked = Boolean(props.dockedToTree);
  const isNonBlockingDock = Boolean(props.dockedToTree && isLargeViewport);

  function handleDialogKey(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      if (socketPickerOpen) {
        closeSocketPicker(true);
      } else if (pasteOpen) {
        closePastePanel();
      } else if (showModList) {
        closeModOptions();
      } else {
        props.onClose();
      }
      return;
    }
    if (event.key !== 'Tab' || isNonBlockingDock) return;
    const focusable = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
      'button:enabled, input:enabled, select:enabled, textarea:enabled, a[href], summary',
    )).filter(element => element.getClientRects().length > 0);
    if (!focusable.length) return;
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function cancelSearch() {
    searchRef.current?.abort();
    searchRef.current = null;
    setBusy(false);
  }

  async function search() {
    if (!ready || socket === undefined || searchGuidance || !guard.allowed) return;
    scoreModsRef.current?.abort();
    searchRef.current?.abort();
    const controller = new AbortController();
    searchRef.current = controller;
    const searchEpoch = latestSessionEpochRef.current;
    const isStaleEpoch = () => {
      const storeEpoch = useWebPobStore.getState?.()?.buildSessionEpoch;
      return latestSessionEpochRef.current !== searchEpoch ||
        (storeEpoch !== undefined && storeEpoch !== searchEpoch);
    };
    const currentMode = mode;
    const isExact = currentMode === 'exact';
    const isRanking = currentMode === 'best_dps' || currentMode === 'best_ehp';
    setBusy(true);
    setError(null);
    setEquipped(null);
    setClipboardResult(null);
    try {
      const matches = await searchPoe2TimelessJewelsInWorker(build, {
        jewelKey,
        conqueror,
        socketNodeId: socket,
        scope: editor.scope,
        selectedNodeIds: editor.selectedNodes === null ? undefined : targetNodes,
        desiredMods: currentMode === 'effects' ? desired : [],
        minTotalWeight: isRanking ? undefined : guard.effectiveMinTotalWeight,
        exactSeed: isExact ? Number(editor.exactSeed.trim()) : undefined,
        desecratedOverrideNames: overrideIds,
        desecratedPassiveGrants: scoringGrants,
        requireDesecratedOverrideOnTarget: currentMode === 'effects' && requireOverride,
        ...(isRanking ? { rankBy: currentMode === 'best_ehp' ? 'ehp' : 'dps', ...(modImpacts ? { modImpacts } : {}) } : {}),
      }, locale, controller.signal, 120_000);
      if (searchRef.current !== controller || controller.signal.aborted || isStaleEpoch()) return;
      setRows(matches);
      setLastSearchMode(currentMode);
      setActiveSeed(matches[0]?.seed ?? null);
      setTradeBatchIndex(0);
      setTradeScope(matches.length > 0 ? 'results' : 'results');
      setResultsView(isRanking && matches.some(entry => entry.impact) ? 'map' : 'list');
    } catch (caught) {
      if (searchRef.current !== controller || controller.signal.aborted || isStaleEpoch()) return;
      setError(caught instanceof TimelessTimeoutError ? 'timeout' : 'search');
    } finally {
      if (searchRef.current === controller) {
        searchRef.current = null;
        setBusy(false);
      }
    }
  }

  function resolveMatchConqueror(seed: number, explicitConqueror?: string) {
    const matchConqId = explicitConqueror ?? rows?.find(entry => entry.seed === seed)?.simulatedConqueror;
    if (matchConqId) {
      const found = jewel?.conquerors.find(entry => entry.id.toLowerCase() === matchConqId.toLowerCase());
      if (found) return found;
    }
    return equipConqueror;
  }

  function equip(seed: number, explicitConqueror?: string) {
    const targetConqueror = resolveMatchConqueror(seed, explicitConqueror);
    if (!ready || !targetConqueror || socket === undefined) return;
    setError(null);
    try {
      const item = createPoe2TimelessJewelItem({
        jewelKey, seed, conqueror: targetConqueror.id, desecratedOverrideNames: overrideIds,
        desecratedPassiveGrants: editor.desecratedPassiveGrants, dataset,
      });
      transformBuild(current => equipPoe2TimelessFinderItem(current, socket, item, dataset));
      setEquipped({ seed, conqueror: targetConqueror.name });
    } catch {
      setError('equip');
    }
  }

  async function copySeedItemText(seed: number) {
    const targetConqueror = resolveMatchConqueror(seed);
    if (!targetConqueror) return;
    try {
      const rawText = buildPoe2FinderItemText({
        jewelKey,
        seed,
        conqueror: targetConqueror.id,
        desecratedOverrideNames: overrideIds,
        desecratedPassiveGrants: editor.desecratedPassiveGrants,
        dataset,
      });
      if (!navigator.clipboard?.writeText) return;
      await navigator.clipboard.writeText(rawText);
      setCopiedSeed(seed);
    } catch {
      // Clipboard write unavailable or blocked.
    }
  }

  async function copyQuery(json: string) {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(json);
      setClipboardResult({ json, copied: true });
    } catch {
      setClipboardResult({ json, copied: false });
    }
  }

  function changeRealm(realm: Poe2TimelessTradeRealm) {
    setTradeRealm(realm);
    setTradeStatus(getDefaultTradeStatus(realm));
    setTradeBatchIndex(0);
    setClipboardResult(null);
  }

  const effectiveTradeScope: TradeScope =
    tradeScope === 'picked' && validPickedSeeds.length > 0
      ? 'picked'
      : tradeScope === 'active' && activeMatch
        ? 'active'
        : 'results';
  const tradeTargetSeeds = useMemo(() => {
    const rawSeeds = effectiveTradeScope === 'picked'
      ? validPickedSeeds
      : effectiveTradeScope === 'active' && activeMatch
        ? [activeMatch.seed]
        : rows?.length
          ? rows.map(entry => entry.seed)
          : mode === 'exact' && validExactSeed
            ? [Number(editor.exactSeed.trim())]
            : [];
    return jewel ? rawSeeds.filter(seed => seed >= jewel.minSeed && seed <= jewel.maxSeed) : [];
  }, [effectiveTradeScope, validPickedSeeds, activeMatch, rows, mode, validExactSeed, editor.exactSeed, jewel]);
  const batchTradeConqueror = useMemo(() => {
    if (conqueror !== 'any') return conqueror;
    if (effectiveTradeScope === 'active' && activeMatch?.simulatedConqueror) {
      return activeMatch.simulatedConqueror;
    }
    if (rows?.length && tradeTargetSeeds.length) {
      const targetSet = new Set(tradeTargetSeeds);
      const simConqs = new Set(
        rows
          .filter(entry => targetSet.has(entry.seed) && entry.simulatedConqueror)
          .map(entry => entry.simulatedConqueror!),
      );
      if (simConqs.size === 1) return [...simConqs][0]!;
    }
    return conqueror;
  }, [conqueror, effectiveTradeScope, activeMatch, rows, tradeTargetSeeds]);
  const tradeOptions = {
    jewelKey,
    conqueror: batchTradeConqueror,
    realm: tradeRealm,
    league: tradeLeague,
    status: tradeStatus,
  };
  const batchTradeConquerorInfo = jewel?.conquerors.find(entry => entry.id.toLowerCase() === batchTradeConqueror.toLowerCase());

  const tradeBatchResult = useMemo(() => {
    if (!jewel || !tradeTargetSeeds.length) return { batches: [], totalSeeds: 0 };
    return buildPoe2TimelessTradeBatches({ ...tradeOptions, seeds: tradeTargetSeeds });
  }, [jewel, tradeTargetSeeds, jewelKey, batchTradeConqueror, tradeRealm, tradeLeague, tradeStatus]);
  const safeBatchIndex = Math.min(tradeBatchIndex, Math.max(0, tradeBatchResult.batches.length - 1));
  const activeTradeBatch = tradeBatchResult.batches[safeBatchIndex] ?? null;
  const hasMultipleBatches = tradeBatchResult.batches.length > 1;
  const hasLiveScatterData = Boolean(rows?.some(entry => entry.impact));

  const allocatedLabel = text('已分配', 'Allocated', '已配置');
  const desecratedLabel = text('渎灵覆盖', 'Desecrated Override', '瀆靈覆蓋');
  const equipLabel = text('装备到当前插槽', 'Equip in Socket', '裝備到目前插槽');
  const matchedBadgeLabel = text('命中目标', 'Matched', '命中目標');
  const modifierSearchLabel = text('按属性或名称搜索全部大点', 'Search All Notables by Stat or Name', '依屬性或名稱搜尋全部大點');
  const locateLabel = text('定位', 'Locate', '定位');
  const searchError = error === 'timeout'
    ? text('种子搜索超时，请重试。', 'Seed search timed out.', '種子搜尋逾時，請重試。')
    : error === 'equip'
      ? text('无法将此永恒珠宝装备到当前插槽。', 'Unable to equip this Timeless Jewel into the selected socket.', '無法將此永恆珠寶裝備到目前插槽。')
      : error ? text('种子搜索失败，请重试。', 'Seed search failed.', '種子搜尋失敗，請重試。') : '';

  const modeTabs: ReadonlyArray<{
    id: Poe2TimelessFinderMode;
    testId: string;
    label: string;
    icon: typeof Flame;
  }> = [
    { id: 'best_dps', testId: 'poe2-timeless-mode-best-dps', label: text('最高秒伤', 'Best DPS', '最高秒傷'), icon: Flame },
    { id: 'best_ehp', testId: 'poe2-timeless-mode-best-ehp', label: text('最高生存', 'Best EHP', '最高生存'), icon: Shield },
    { id: 'effects', testId: 'poe2-timeless-mode-effects', label: text('按效果找种子', 'Pick Stats', '依效果找種子'), icon: Sparkles },
    { id: 'exact', testId: 'poe2-timeless-mode-exact', label: text('查指定种子', 'Check Seed', '查詢指定種子'), icon: Search },
  ];

  const tradeDock = (
    <section
      data-testid="poe2-timeless-trade-dock"
      className="mt-3 space-y-2 rounded-[var(--radius)] border border-[var(--hair)] bg-[color-mix(in_srgb,var(--paper)_72%,var(--plate))] p-3"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5" role="group"
          aria-label={text('市集查询范围', 'Trade2 Seed Scope', '市集查詢範圍')}>
          {rows && rows.length > 0 && <>
            <button type="button" className={`${toggle} px-2 py-1 text-xs`}
              data-testid="poe2-timeless-trade-scope-results"
              aria-pressed={effectiveTradeScope === 'results'}
              onClick={() => { setTradeScope('results'); setTradeBatchIndex(0); setClipboardResult(null); }}>
              {text(`本页 (${rows.length})`, `Results (${rows.length})`, `本頁 (${rows.length})`)}
            </button>
            <button type="button" className={`${toggle} px-2 py-1 text-xs`}
              data-testid="poe2-timeless-trade-scope-picked"
              aria-pressed={effectiveTradeScope === 'picked'}
              disabled={validPickedSeeds.length === 0}
              onClick={() => { setTradeScope('picked'); setTradeBatchIndex(0); setClipboardResult(null); }}>
              {text(`已收藏 (${validPickedSeeds.length})`, `Picked (${validPickedSeeds.length})`, `已收藏 (${validPickedSeeds.length})`)}
            </button>
            <button type="button" className={`${toggle} px-2 py-1 text-xs`}
              data-testid="poe2-timeless-trade-scope-active"
              aria-pressed={effectiveTradeScope === 'active'}
              disabled={!activeMatch}
              onClick={() => { setTradeScope('active'); setTradeBatchIndex(0); setClipboardResult(null); }}>
              {activeMatch ? text(`种子 #${activeMatch.seed}`, `Seed #${activeMatch.seed}`, `種子 #${activeMatch.seed}`) : text('当前种子', 'Active Seed', '目前種子')}
            </button>
          </>}
          <span className="text-xs font-semibold text-[var(--accent)]">
            {text('官方市集', 'Official Trade2', '官方市集')}
          </span>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <div className="flex gap-1" role="group" aria-label={text('市集区服', 'Trade2 Realm', '市集伺服器')}>
            <button type="button" className={`${toggle} px-2 py-1 text-xs`} data-testid="poe2-timeless-trade-realm-tencent"
              aria-pressed={tradeRealm === 'tencent'} onClick={() => changeRealm('tencent')}>
              {text('国服市集', 'Tencent CN', '國服市集')}
            </button>
            <button type="button" className={`${toggle} px-2 py-1 text-xs`} data-testid="poe2-timeless-trade-realm-intl"
              aria-pressed={tradeRealm === 'intl'} onClick={() => changeRealm('intl')}>
              {text('国际服市集', 'International', '國際服市集')}
            </button>
          </div>
          <label className="min-w-0 text-xs text-[var(--muted)]">
            <span className="sr-only">{text('赛季', 'League', '賽季')}</span>
            <select className="pob-input px-2 py-1 text-xs" data-testid="poe2-timeless-trade-league" value={tradeLeague}
              onChange={event => { setTradeLeague(event.target.value as Poe2TimelessTradeLeague); setTradeBatchIndex(0); setClipboardResult(null); }}>
              <option value="current">{text('当前赛季', 'Current League', '目前賽季')}</option>
              <option value="standard">{text('永久区', 'Standard', '標準模式')}</option>
            </select>
          </label>
          <label className="min-w-0 text-xs text-[var(--muted)]">
            <span className="sr-only">{text('交易状态', 'Seller Status', '交易狀態')}</span>
            <select className="pob-input px-2 py-1 text-xs" data-testid="poe2-timeless-trade-status" value={tradeStatus}
              onChange={event => { setTradeStatus(event.target.value as Poe2TimelessTradeStatus); setTradeBatchIndex(0); setClipboardResult(null); }}>
              {tradeRealm === 'tencent' ? (
                <option value="securable">{text('一口价（国服限定）', 'Instant Buyout (CN)', '一口價（國服限定）')}</option>
              ) : <>
                <option value="any">{text('任意卖家', 'Any Seller', '任意賣家')}</option>
                <option value="securable">{text('一口价 / 即时交易', 'Instant Buyout', '一口價 / 即時交易')}</option>
                <option value="online">{text('在线卖家', 'Online', '線上賣家')}</option>
              </>}
            </select>
          </label>
        </div>
      </div>

      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] pt-2">
        <div className="min-w-0 text-xs text-[var(--muted)]">
          {!activeTradeBatch
            ? text('搜出种子或输入指定种子后，可在此一键分批打开官方市集。', 'Run a search or enter a seed to open paginated Trade2 searches.', '搜出種子或輸入指定種子後，可在此一鍵分批開啟官方市集。')
            : hasMultipleBatches
              ? tradeRealm === 'tencent'
                ? text(
                  `共 ${tradeBatchResult.totalSeeds} 颗种子 · 受国服 URL 长度上限（${POE2_TENCENT_TRADE_URL_MAX_LEN} 字符）限制，已拆分为 ${tradeBatchResult.batches.length} 批，翻页即可搜完所有种子。`,
                  `${tradeBatchResult.totalSeeds} seeds split into ${tradeBatchResult.batches.length} batches within the ${POE2_TENCENT_TRADE_URL_MAX_LEN}-char CN URL limit.`,
                  `共 ${tradeBatchResult.totalSeeds} 顆種子 · 受國服 URL 長度上限（${POE2_TENCENT_TRADE_URL_MAX_LEN} 字元）限制，已拆分為 ${tradeBatchResult.batches.length} 批，翻頁即可搜完所有種子。`,
                )
                : text(
                  `共 ${tradeBatchResult.totalSeeds} 颗种子，已拆分为 ${tradeBatchResult.batches.length} 批查询。`,
                  `${tradeBatchResult.totalSeeds} seeds split into ${tradeBatchResult.batches.length} Trade2 batches.`,
                  `共 ${tradeBatchResult.totalSeeds} 顆種子，已拆分為 ${tradeBatchResult.batches.length} 批查詢。`,
                )
              : text(
                `将查询 ${activeTradeBatch.seeds.length} 颗种子（${batchTradeConqueror === 'any' ? '任意征服者' : batchTradeConquerorInfo?.name ?? batchTradeConqueror}）`,
                `Ready to query ${activeTradeBatch.seeds.length} seed(s) (${batchTradeConqueror === 'any' ? 'Any conqueror' : batchTradeConquerorInfo?.name ?? batchTradeConqueror})`,
                `將查詢 ${activeTradeBatch.seeds.length} 顆種子（${batchTradeConqueror === 'any' ? '任意征服者' : batchTradeConquerorInfo?.name ?? batchTradeConqueror}）`,
              )}
        </div>
        {activeTradeBatch && (
          <div className="flex flex-wrap items-center gap-1.5">
            {hasMultipleBatches && (
              <button type="button" className={`${button} px-2 py-1 text-xs`}
                data-testid="poe2-timeless-trade-batch-prev"
                disabled={safeBatchIndex <= 0}
                aria-label={text('上一批市集种子', 'Previous Trade2 batch', '上一批市集種子')}
                onClick={() => { setTradeBatchIndex(i => Math.max(0, i - 1)); setClipboardResult(null); }}>
                <ChevronLeft size={14} aria-hidden="true" />
              </button>
            )}
            <a className={`${tradeLink} text-xs`} data-testid="poe2-timeless-trade-batch-btn"
              href={activeTradeBatch.tradeUrl} target="_blank" rel="noopener noreferrer">
              {hasMultipleBatches
                ? text(
                  `打开第 ${safeBatchIndex + 1}/${tradeBatchResult.batches.length} 批（${activeTradeBatch.seeds.length} 颗）`,
                  `Open search ${safeBatchIndex + 1} of ${tradeBatchResult.batches.length} (${activeTradeBatch.seeds.length} seeds)`,
                  `開啟第 ${safeBatchIndex + 1}/${tradeBatchResult.batches.length} 批（${activeTradeBatch.seeds.length} 顆）`,
                )
                : text(
                  `打开市集搜索（${activeTradeBatch.seeds.length} 颗）`,
                  `Open Trade2 Search (${activeTradeBatch.seeds.length})`,
                  `開啟市集搜尋（${activeTradeBatch.seeds.length} 顆）`,
                )}
            </a>
            {hasMultipleBatches && (
              <button type="button" className={`${button} px-2 py-1 text-xs`}
                data-testid="poe2-timeless-trade-batch-next"
                disabled={safeBatchIndex >= tradeBatchResult.batches.length - 1}
                aria-label={text('下一批市集种子', 'Next Trade2 batch', '下一批市集種子')}
                onClick={() => { setTradeBatchIndex(i => Math.min(tradeBatchResult.batches.length - 1, i + 1)); setClipboardResult(null); }}>
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            )}
            <button type="button" className={`${button} px-2 py-1 text-xs`} data-testid="poe2-timeless-copy-json-btn"
              onClick={() => copyQuery(activeTradeBatch.queryJson)}>
              {text('复制查询 JSON', 'Copy Query JSON', '複製查詢 JSON')}
            </button>
          </div>
        )}
      </div>

      {clipboardResult && (
        clipboardResult.copied
          ? <p role="status" className="text-xs text-emerald-300">{text('已复制查询 JSON。', 'Copied Trade2 query JSON.', '已複製查詢 JSON。')}</p>
          : <label className="block min-w-0 space-y-1 text-xs text-[var(--muted)]">
              {text('剪贴板不可用，请手动复制下方 JSON：', 'Clipboard unavailable. Copy the Trade2 query JSON below:', '剪貼簿不可用，請手動複製下方 JSON：')}
              <textarea readOnly rows={2} className={`${control} font-mono text-xs`} value={clipboardResult.json} />
            </label>
      )}
    </section>
  );

  const wrapperClass = isDocked
    ? 'fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-2 backdrop-blur-[2px] lg:pointer-events-none lg:absolute lg:inset-0 lg:z-[25] lg:items-stretch lg:justify-start lg:bg-transparent lg:p-2 lg:backdrop-blur-none'
    : 'fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-2 backdrop-blur-[2px] sm:p-4';
  const dialogClass = isDocked
    ? 'max-h-[92vh] w-full max-w-4xl min-w-0 overflow-x-hidden overflow-y-auto overscroll-contain rounded-[var(--radius)] border border-[var(--hair)] bg-[var(--plate)] p-3 text-[var(--ink)] shadow-[0_24px_64px_rgba(0,0,0,0.78)] sm:p-4 lg:pointer-events-auto lg:h-full lg:max-h-full lg:w-[min(440px,calc(100%-280px))] xl:w-[min(500px,calc(100%-360px))] lg:max-w-none lg:bg-[color-mix(in_srgb,var(--plate)_96%,transparent)] lg:p-3 lg:backdrop-blur-md'
    : 'max-h-[92vh] w-full max-w-4xl min-w-0 overflow-x-hidden overflow-y-auto overscroll-contain rounded-[var(--radius)] border border-[var(--hair)] bg-[var(--plate)] p-3 text-[var(--ink)] shadow-[0_24px_64px_rgba(0,0,0,0.78)] sm:p-4';

  return (
    <div
      className={wrapperClass}
      onClick={event => {
        if (event.target === event.currentTarget && !isNonBlockingDock) {
          props.onClose();
        }
      }}
    >
      <section
        role="dialog"
        aria-modal={isNonBlockingDock ? undefined : true}
        aria-labelledby={titleId}
        aria-describedby={subtitleId}
        data-testid="poe2-timeless-finder-modal"
        onKeyDown={handleDialogKey}
        className={dialogClass}
      >
        {/* Top Workbench Header */}
        <header className="space-y-2.5 border-b border-[var(--line)] pb-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Sparkles size={17} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
                <h2 id={titleId} className="text-base font-semibold tracking-[0.02em] text-[var(--lit)] sm:text-lg">
                  {text('PoE 2 永恒珠宝种子查找', 'PoE 2 Timeless Jewel Finder', 'PoE 2 永恆珠寶種子搜尋')}
                </h2>
              </div>
              <p id={subtitleId} className="mt-0.5 text-xs text-[var(--muted)]">
                {isDocked ? (
                  <>
                    <span className="hidden lg:inline">
                      {text(
                        '零登录本地秒算 · 右侧天赋树大画布实时联动高亮、点击选点与预览替换图标',
                        'Zero-login offline solver · Synced live with the full passive tree canvas on the right',
                        '免登入本地秒算 · 右側天賦樹大畫布即時聯動高亮、點擊選點與預覽替換圖示',
                      )}
                    </span>
                    <span className="lg:hidden">
                      {text(
                        '零登录本地秒算 · 支持按最高秒伤/最高生存自动全扫、按效果找种子、查指定种子与国服/国际服市集分页',
                        'Zero-login offline solver · Auto-rank Best DPS / Best EHP, pick desired stats, inspect seeds, and batch-open Trade2',
                        '免登入本地秒算 · 支援依最高秒傷/最高生存自動全掃、依效果找種子、查詢指定種子與市集分頁',
                      )}
                    </span>
                  </>
                ) : (
                  text(
                    '零登录本地秒算 · 支持按最高秒伤/最高生存自动全扫、按效果找种子、查指定种子与国服/国际服市集分页',
                    'Zero-login offline solver · Auto-rank Best DPS / Best EHP, pick desired stats, inspect seeds, and batch-open Trade2',
                    '免登入本地秒算 · 支援依最高秒傷/最高生存自動全掃、依效果找種子、查詢指定種子與市集分頁',
                  )
                )}
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {!isDocked && props.onDockOnTree && supported && (
                <button
                  type="button"
                  data-testid="poe2-timeless-dock-on-tree-btn"
                  onClick={() => props.onDockOnTree?.(buildTreeHandoff())}
                  className={`${tradeLink} gap-1.5 px-2.5 py-1.5 text-xs`}
                >
                  <Compass size={14} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
                  <span>{text('在天赋树大画布联动', 'Dock on Tree', '在天賦樹大畫布聯動')}</span>
                </button>
              )}
              <button
                ref={closeRef}
                type="button"
                className={`${button} shrink-0 px-2`}
                data-testid="poe2-timeless-finder-close"
                aria-label={text('关闭窗口', 'Close dialog', '關閉視窗')}
                onClick={props.onClose}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div
            className="grid w-full grid-cols-2 gap-1 rounded-[var(--radius)] border border-[var(--line)] bg-[var(--paper)] p-1 sm:grid-cols-4"
            role="group"
            aria-label={text('查找模式', 'Search Mode', '搜尋模式')}
          >
            {modeTabs.map(tab => {
              const Icon = tab.icon;
              const active = mode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={tab.testId}
                  aria-pressed={active}
                  onClick={() => updateSelection({ mode: tab.id })}
                  className={`inline-flex items-center justify-center gap-1 rounded-[var(--small)] px-2 py-1.5 text-xs font-semibold transition ${
                    active
                      ? 'border border-[var(--accent)] bg-[var(--fade)] text-[var(--lit)] shadow-[0_0_10px_var(--halo)]'
                      : 'border border-transparent text-[var(--muted)] hover:bg-[var(--high)] hover:text-[var(--ink)]'
                  }`}
                >
                  <Icon size={13} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
                  <span className="truncate">{tab.label}</span>
                </button>
              );
            })}
          </div>
        </header>

        {!dataset && !loadError && (
          <p role="status" className="mt-3 text-sm text-[var(--muted)]">
            {text('正在加载永恒珠宝数据…', 'Loading Timeless Jewel data…', '正在載入永恆珠寶資料…')}
          </p>
        )}
        {loadError && (
          <div
            role="alert"
            data-testid="poe2-timeless-load-error"
            className="mt-3 flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-[var(--radius)] border border-rose-500/40 bg-rose-950/25 px-3 py-2 text-sm text-[var(--error)]"
          >
            <span className="min-w-0 break-words">
              {text('无法加载永恒珠宝数据。', 'Unable to load Timeless Jewel data.', '無法載入永恆珠寶資料。')}
            </span>
            <button
              type="button"
              data-testid="poe2-timeless-retry-load-btn"
              onClick={requestTimelessDataset}
              className={`${button} inline-flex shrink-0 items-center gap-1.5 text-xs`}
            >
              <RotateCcw size={13} className="shrink-0" aria-hidden="true" />
              <span>{text('重新加载', 'Retry', '重新載入')}</span>
            </button>
          </div>
        )}
        {dataset && !supported && (
          <p className={`mt-3 ${warning}`} role="status" data-testid="poe2-timeless-unsupported-tree">
            {text(
              '当前构筑使用的是历史天赋树版本。请切换到 PoE 2 1.0 天赋树后再使用永恒珠宝种子查找。',
              'This build uses a historical passive tree. Switch to the PoE 2 1.0 passive tree to use the Timeless Jewel Finder.',
              '目前構築使用的是歷史天賦樹版本。請切換到 PoE 2 1.0 天賦樹後再使用永恆珠寶種子搜尋。',
            )}
          </p>
        )}

        {dataset && supported && (
          <fieldset disabled={!supported} className="mt-3 space-y-3 disabled:opacity-60">
            {/* Compact Jewel / Conqueror / Socket / Paste Strip */}
            <div className="grid min-w-0 gap-2.5 rounded-[var(--radius)] border border-[var(--line)] bg-[var(--paper)]/70 p-2.5 sm:grid-cols-2">
              <label className="min-w-0 space-y-1 text-xs text-[var(--muted)]">
                {text('永恒珠宝', 'Timeless Jewel', '永恆珠寶')}
                <select className={control} data-testid="poe2-timeless-jewel-select" value={jewelKey} onChange={event => {
                  updateSelection({ jewelKey: event.target.value as Poe2TimelessFinderJewelId, conqueror: 'any', exactSeed: '', overrides: ['', ''], desecratedPassiveGrants: [], requireOverride: false });
                  setDesired([]);
                  setMinimum(0);
                  setQuery('');
                  setModOpen(false);
                  setBrowseAllMods(false);
                }}>
                  {jewels.map(entry => <option key={entry.id} value={entry.id}>{entry.name} ({entry.minSeed}–{entry.maxSeed})</option>)}
                </select>
              </label>
              <label className="min-w-0 space-y-1 text-xs text-[var(--muted)]">
                {text('征服者', 'Conqueror', '征服者')}
                <select className={control} data-testid="poe2-timeless-conqueror-select" value={conqueror}
                  onChange={event => updateSelection({ conqueror: event.target.value })}>
                  <option value="any">{text('任意征服者', 'Any Conqueror', '任意征服者')}</option>
                  {jewel?.conquerors.map(entry => <option key={entry.id} value={entry.id}>{entry.name} — {entry.keystoneName}</option>)}
                </select>
              </label>
              <div ref={socketPickerRef} className="relative flex min-w-0 flex-wrap items-end gap-2 sm:col-span-2">
                <div className="min-w-0 flex-1 space-y-1 text-xs text-[var(--muted)]">
                  <span id={socketLabelId}>{text('珠宝插槽', 'Jewel Socket', '珠寶插槽')}</span>
                  <select
                    aria-hidden="true"
                    tabIndex={-1}
                    className="sr-only"
                    data-testid="poe2-timeless-socket-select"
                    value={socket ?? ''}
                    onChange={event => selectSocketOption(Number(event.target.value), false)}
                  >
                    {socket === undefined && <option value="">{text('无可用插槽', 'No available sockets', '無可用插槽')}</option>}
                    {sockets.map(entry => <option key={entry.nodeId} value={entry.nodeId}>{entry.label}</option>)}
                  </select>
                  <button
                    ref={socketTriggerRef}
                    type="button"
                    data-testid="poe2-timeless-socket-picker-trigger"
                    aria-label={text(
                      `珠宝插槽：${socketOption?.label ?? '无可用插槽'}`,
                      `Jewel Socket: ${socketOption?.label ?? 'No available sockets'}`,
                      `珠寶插槽：${socketOption?.label ?? '無可用插槽'}`,
                    )}
                    aria-haspopup="listbox"
                    aria-expanded={socketPickerOpen}
                    aria-controls={socketPickerOpen ? socketListboxId : undefined}
                    disabled={sockets.length === 0}
                    onClick={() => {
                      setSocketPickerOpen(open => {
                        if (open) setSocketQuery('');
                        return !open;
                      });
                    }}
                    className={`${control} flex items-center justify-between gap-2 text-left`}
                  >
                    <span className="min-w-0 truncate text-[var(--ink)]">
                      {socketOption?.label ?? text('无可用插槽', 'No available sockets', '無可用插槽')}
                    </span>
                    <ChevronDown
                      size={14}
                      aria-hidden="true"
                      className={`shrink-0 text-[var(--muted)] transition-transform ${socketPickerOpen ? 'rotate-180 text-[var(--accent)]' : ''}`}
                    />
                  </button>
                </div>
                {canLocate && socket !== undefined && (
                  <button
                    type="button"
                    data-testid="poe2-timeless-locate-socket-btn"
                    title={text('在天赋树大画布居中查看此插槽大圈', 'Center this socket radius on the passive tree canvas', '在天賦樹大畫布置中查看此插槽大圈')}
                    onClick={() => locateNode(socket, 'socket_radius')}
                    className={`${button} ${isDocked ? 'hidden lg:inline-flex' : 'inline-flex'} shrink-0 items-center justify-center gap-1 py-2 text-xs`}
                  >
                    <Crosshair size={14} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
                    <span>{locateLabel}</span>
                  </button>
                )}
                <button
                  ref={pasteToggleRef}
                  type="button"
                  data-testid="poe2-timeless-paste-toggle"
                  aria-expanded={pasteOpen}
                  className={`${toggle} inline-flex shrink-0 items-center justify-center gap-1.5 py-2 text-xs`}
                  aria-pressed={pasteOpen}
                  onClick={() => { setPasteOpen(!pasteOpen); setPasteError(false); }}
                >
                  <ClipboardPaste size={14} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
                  <span>{text('粘贴', 'Paste', '貼上')}</span>
                </button>

                {socketPickerOpen && (
                  <div
                    data-testid="poe2-timeless-socket-picker-panel"
                    className="absolute left-0 right-0 top-full z-30 mt-1 space-y-2 rounded-[var(--radius)] border border-[var(--hair)] bg-[var(--plate)] p-2 shadow-[0_18px_40px_rgba(0,0,0,0.82)]"
                  >
                    <div className="relative">
                      <Search size={13} aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)]" />
                      <input
                        ref={socketSearchInputRef}
                        type="text"
                        data-testid="poe2-timeless-socket-search"
                        aria-label={text('搜索珠宝插槽', 'Search jewel sockets', '搜尋珠寶插槽')}
                        aria-controls={socketListboxId}
                        value={socketQuery}
                        autoComplete="off"
                        placeholder={text(
                          '搜插槽号、附近大点或圈内核心天赋…',
                          'Search socket ID, landmark, or notable…',
                          '搜插槽號、附近大點或圈內核心天賦…',
                        )}
                        onChange={event => setSocketQuery(event.target.value)}
                        onKeyDown={event => {
                          if (event.key === 'ArrowDown') {
                            event.preventDefault();
                            socketPickerRef.current?.querySelector<HTMLButtonElement>('[data-testid^="poe2-timeless-socket-option-"]')?.focus();
                          } else if (event.key === 'Enter' && filteredSocketOptions.length === 1) {
                            event.preventDefault();
                            selectSocketOption(filteredSocketOptions[0]!.option.nodeId, true);
                          }
                        }}
                        className={`${control} pl-7 pr-7 py-1.5 text-xs`}
                      />
                      {socketQuery && (
                        <button
                          type="button"
                          aria-label={text('清空搜索', 'Clear search', '清空搜尋')}
                          onClick={() => { setSocketQuery(''); socketSearchInputRef.current?.focus(); }}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--muted)] hover:text-[var(--lit)]"
                        >
                          <X size={13} aria-hidden="true" />
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1" role="group" aria-label={text('插槽筛选', 'Socket Filter', '插槽篩選')}>
                      <button
                        type="button"
                        data-testid="poe2-timeless-socket-filter-all"
                        aria-pressed={effectiveSocketFilterMode === 'all'}
                        onClick={() => setSocketFilterMode('all')}
                        className={`${toggle} px-2 py-0.5 text-[11px]`}
                      >
                        {text(`全部 (${sockets.length})`, `All (${sockets.length})`, `全部 (${sockets.length})`)}
                      </button>
                      <button
                        type="button"
                        data-testid="poe2-timeless-socket-filter-allocated"
                        aria-pressed={effectiveSocketFilterMode === 'allocated'}
                        disabled={allocatedSocketCount === 0}
                        onClick={() => setSocketFilterMode('allocated')}
                        className={`${toggle} px-2 py-0.5 text-[11px]`}
                      >
                        {text(`已点亮 (${allocatedSocketCount})`, `Allocated (${allocatedSocketCount})`, `已點亮 (${allocatedSocketCount})`)}
                      </button>
                      <button
                        type="button"
                        data-testid="poe2-timeless-socket-filter-nearby"
                        aria-pressed={effectiveSocketFilterMode === 'nearby'}
                        disabled={nearbySocketCount === 0}
                        onClick={() => setSocketFilterMode('nearby')}
                        className={`${toggle} px-2 py-0.5 text-[11px]`}
                      >
                        {text(`较近 ≤8点 (${nearbySocketCount})`, `Nearby ≤8 pts (${nearbySocketCount})`, `較近 ≤8點 (${nearbySocketCount})`)}
                      </button>
                    </div>

                    <div
                      id={socketListboxId}
                      role="listbox"
                      aria-labelledby={socketLabelId}
                      className="max-h-56 space-y-1 overflow-y-auto overscroll-contain pr-0.5"
                    >
                      {filteredSocketOptions.length === 0 ? (
                        <p className="px-2 py-3 text-center text-xs text-[var(--muted)]">
                          {text('未找到匹配的珠宝插槽，请尝试其他编号或天赋名。', 'No matching jewel sockets found.', '找不到符合的珠寶插槽。')}
                        </p>
                      ) : (
                        filteredSocketOptions.map(({ option, matchedNotableName }, index) => {
                          const selected = option.nodeId === socket;
                          return (
                            <button
                              key={option.nodeId}
                              type="button"
                              role="option"
                              aria-selected={selected}
                              data-testid={`poe2-timeless-socket-option-${option.nodeId}`}
                              onClick={() => selectSocketOption(option.nodeId, true)}
                              onKeyDown={event => handleSocketOptionKeyDown(event, index)}
                              className={`flex w-full items-center justify-between gap-2 rounded-[var(--small)] border px-2 py-1.5 text-left text-xs transition ${
                                selected
                                  ? 'border-[var(--accent)] bg-[var(--fade)] text-[var(--lit)]'
                                  : 'border-[var(--line)] bg-[var(--field)] text-[var(--ink)] hover:border-[var(--hair)] hover:bg-[var(--high)]'
                              }`}
                            >
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-mono font-semibold text-[var(--lit)]">#{option.nodeId}</span>
                                  {option.nearestLandmarkName && (
                                    <span className="truncate text-[var(--ink)]">
                                      {text(`近「${option.nearestLandmarkName}」`, `Near ${option.nearestLandmarkName}`, `近「${option.nearestLandmarkName}」`)}
                                    </span>
                                  )}
                                  {matchedNotableName && (
                                    <span className="rounded bg-[var(--accent)]/18 px-1.5 py-0.5 text-[10px] font-medium text-[var(--lit)]">
                                      {text(`含：${matchedNotableName}`, `Covers: ${matchedNotableName}`, `含：${matchedNotableName}`)}
                                    </span>
                                  )}
                                </div>
                                <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--muted)]">
                                  {option.allocated ? (
                                    <span className="font-medium text-emerald-300">{text('已点亮', 'Allocated', '已點亮')}</span>
                                  ) : (
                                    <span>{text(`+${option.pointsToAllocate} 点`, `+${option.pointsToAllocate} pts`, `+${option.pointsToAllocate} 點`)}</span>
                                  )}
                                  <span>
                                    {text(
                                      `${option.allocatedNotableCount}/${option.totalNotableCount} 核心天赋`,
                                      `${option.allocatedNotableCount}/${option.totalNotableCount} notables`,
                                      `${option.allocatedNotableCount}/${option.totalNotableCount} 核心天賦`,
                                    )}
                                  </span>
                                </div>
                              </div>
                              {selected && <Check size={14} aria-hidden="true" className="shrink-0 text-[var(--accent)]" />}
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {pasteOpen && (
              <div className="space-y-2 rounded-[var(--radius)] border border-[var(--hair)] bg-[var(--glaze)] p-3" data-testid="poe2-timeless-paste-panel">
                <label className="block space-y-1 text-xs text-[var(--ink)]">
                  <span>{text('粘贴游戏内 Ctrl+C 复制的永恒珠宝文本（支持简中 / 繁中 / 英文，自动解析种子、征服者与渎灵覆盖）：', 'Paste in-game Ctrl+C Timeless Jewel text (EN / zh-CN / zh-TW):', '貼上遊戲內 Ctrl+C 複製的永恆珠寶文字（支援簡中 / 繁中 / 英文）：')}</span>
                  <textarea
                    rows={4}
                    className={`${control} font-mono text-xs`}
                    data-testid="poe2-timeless-paste-input"
                    value={pasteText}
                    placeholder={text('示例：英雄的悲歌 / 不朽之恨 完整物品文本…', 'Paste Heroic Tragedy or Undying Hate item text…', '範例：英雄悲劇 / 不朽恨意 完整物品文字…')}
                    onChange={event => { setPasteText(event.target.value); setPasteError(false); }}
                  />
                </label>
                {pasteError && (
                  <p role="alert" className="text-xs text-[var(--error)]" data-testid="poe2-timeless-paste-error">
                    {text('未能识别为有效的 PoE 2 永恒珠宝（英雄的悲歌 / 不朽之恨），请检查粘贴文本。', 'Could not recognize a valid PoE 2 Timeless Jewel (Heroic Tragedy / Undying Hate).', '未能識別為有效的 PoE 2 永恆珠寶（英雄悲劇 / 不朽恨意），請檢查貼上文字。')}
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="pob-primary px-3 py-1.5 text-xs" data-testid="poe2-timeless-paste-apply"
                    disabled={!pasteText.trim()} onClick={applyPastedJewel}>
                    {text('解析并填入种子', 'Parse & Load Seed', '解析並填入種子')}
                  </button>
                  <button type="button" className={`${button} text-xs`} onClick={closePastePanel}>
                    {text('收起', 'Close', '收起')}
                  </button>
                </div>
              </div>
            )}

            {editor.desecratedPassiveGrants.length > 0 && (
              <ul data-testid="poe2-timeless-desecrated-passive-grants"
                className="min-w-0 space-y-1 break-words rounded-[var(--radius)] border border-[var(--hair)] bg-[var(--glaze)] px-3 py-2 text-xs text-[var(--ink)]">
                {editor.desecratedPassiveGrants.map((line, index) => <li key={`${line}:${index}`}>
                  {stripPoe2PassiveEquipmentWording(localizeStatLine(stripItemModTags(line), locale, 'poe2'), locale)}
                </li>)}
              </ul>
            )}

            {/* Contextual Status Strips */}
            {mode !== 'exact' && detected && detectedJewelInfo && (
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-[var(--radius)] border border-[var(--hair)] bg-[var(--glaze)] px-3 py-2 text-xs text-[var(--ink)]">
                <span>
                  {text(
                    `当前插槽已镶嵌：${detectedJewelInfo.name} #${detected.seed}（${detectedConquerorName}）· 当前处于全量搜种子模式`,
                    `Currently socketed: ${detectedJewelInfo.name} #${detected.seed} (${detectedConquerorName}) · Scanning all seeds in this mode`,
                    `目前插槽已鑲嵌：${detectedJewelInfo.name} #${detected.seed}（${detectedConquerorName}）· 目前處於全量搜種子模式`,
                  )}
                </span>
                <button type="button" className={`${button} px-2 py-1 text-xs`} data-testid="poe2-timeless-inspect-equipped-btn"
                  onClick={inspectEquippedJewel}>
                  {text('查看当前种子效果', 'Inspect Equipped Seed', '查看目前種子效果')}
                </button>
              </div>
            )}

            {mode === 'exact' && props.initialExactSeed !== undefined && (
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-[var(--radius)] border border-[var(--hair)] bg-[var(--fade)] px-3 py-2 text-xs text-[var(--lit)]">
                <span>
                  {text(
                    `已带入种子 #${props.initialExactSeed}，可直接查看转化或镶嵌；想按属性找更好的种子请切到「按效果找种子」或「最高秒伤」。`,
                    `Loaded seed #${props.initialExactSeed} to inspect or equip. Switch to Pick Stats or Best DPS to scan all seeds.`,
                    `已帶入種子 #${props.initialExactSeed}，可直接查看轉化或鑲嵌；想找更好的種子請切到「依效果找種子」或「最高秒傷」。`,
                  )}
                </span>
                <button type="button" className={`${button} px-2 py-1 text-xs`} data-testid="poe2-timeless-switch-to-effects-btn"
                  onClick={() => updateSelection({ mode: 'effects' })}>
                  {text('按效果找其他种子', 'Search Other Seeds by Effects', '依效果找其他種子')}
                </button>
              </div>
            )}

            {conquerorInfo && (
              <div className="flex min-w-0 items-start gap-2.5 rounded-[var(--radius)] border border-[var(--hair)] bg-[var(--glaze)] px-3 py-2 text-xs" data-testid="poe2-timeless-keystone-preview">
                <TimelessPassiveIcon sprites={sprites} iconKey={conquerorInfo.icon} size={32} highlight onSheetReady={notifySpriteReadyRef.current} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-[var(--lit)]">{conquerorInfo.keystoneName}</p>
                  {conquerorInfo.stats.map((line, index) => <p key={index} className="leading-relaxed text-[var(--ink)]/90">{line}</p>)}
                </div>
              </div>
            )}

            {/* Main Workbench Body (paired with the real full Passive Tree Canvas when docked) */}
            <div className="min-w-0 space-y-3">
                {/* Target Notable Scope Bar (synced live with the real Passive Tree Canvas) */}
                <div className="space-y-2 rounded-[var(--radius)] border border-[var(--line)] bg-[var(--paper)]/55 p-2.5">
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[var(--muted)]">
                      {text('统计树上大点范围：', 'Target tree notables:', '統計樹上大點範圍：')}
                    </span>
                    <div className="flex min-w-0 flex-wrap gap-1.5">
                      <button type="button" className={`${toggle} px-2 py-1 text-xs`} data-testid="poe2-timeless-scope-allocated"
                        aria-pressed={editor.scope === 'allocated' && editor.selectedNodes === null}
                        onClick={() => updateSelection({ scope: 'allocated', selectedNodes: null })}>
                        {text('仅已分配核心天赋', 'Allocated Notables', '僅已配置核心天賦')}
                      </button>
                      <button type="button" className={`${toggle} px-2 py-1 text-xs`} data-testid="poe2-timeless-scope-all"
                        aria-pressed={editor.scope === 'all_in_radius' && editor.selectedNodes === null}
                        onClick={() => updateSelection({ scope: 'all_in_radius', selectedNodes: null })}>
                        {text('范围内全部核心天赋', 'All Notables in Radius', '範圍內全部核心天賦')}
                      </button>
                      <button type="button" className={`${button} px-2 py-1 text-xs`} data-testid="poe2-timeless-node-filter-toggle"
                        aria-expanded={nodeFilterOpen} disabled={notables.length === 0} onClick={() => setNodeFilterOpen(!nodeFilterOpen)}>
                        {text('自选节点列表', 'Notable List', '自選節點清單')} ({targetNodes.length}/{notables.length})
                      </button>
                    </div>
                  </div>
                  {isDocked && notables.length > 0 && (
                    <p className="hidden text-[11px] text-[var(--muted)] lg:block">
                      {text(
                        '大画布联动已开启：可直接点击右侧天赋树大圈内的核心天赋增减目标，或点击节点旁的「定位」自动居中并展开详情。',
                        'Live tree canvas linked: click notables inside the radius ring on the right to toggle targets, or click Locate to fly there.',
                        '大畫布聯動已開啟：可直接點擊右側天賦樹大圈內的核心天賦增減目標，或點擊節點旁的「定位」自動置中並展開詳情。',
                      )}
                    </p>
                  )}
                  {nodeFilterOpen && notables.length > 0 && (
                    <div className="space-y-2 rounded-[var(--radius)] border border-[var(--line)] bg-[var(--plate)]/70 p-2.5">
                      <div className="flex min-w-0 flex-wrap gap-1.5">
                        <button type="button" className={`${button} px-2 py-1 text-xs`} onClick={() => updateSelection({ scope: 'all_in_radius', selectedNodes: null })}>
                          {text('全选', 'Select All', '全選')}
                        </button>
                        <button type="button" className={`${button} px-2 py-1 text-xs`} onClick={() => updateSelection({ scope: 'allocated', selectedNodes: null })}>
                          {text('选择已分配', 'Select Allocated', '選擇已配置')}
                        </button>
                        <button type="button" className={`${button} px-2 py-1 text-xs`} onClick={() => updateSelection({ selectedNodes: [] })}>
                          {text('清空选择', 'Clear Selection', '清空選擇')}
                        </button>
                      </div>
                      <div className={`grid max-h-44 min-w-0 gap-x-2 gap-y-1 overflow-y-auto overscroll-contain ${isDocked ? 'grid-cols-1' : 'sm:grid-cols-2'}`}>
                        {notables.map(node => {
                          const checked = targetNodeSet.has(node.nodeId);
                          return (
                            <div className="flex min-w-0 items-center justify-between gap-2 py-0.5 text-xs" key={node.nodeId}>
                              <label className="flex min-w-0 flex-1 items-start gap-2">
                                <input className="mt-0.5 shrink-0 accent-[var(--gold)]" type="checkbox" checked={checked}
                                  data-testid={`poe2-timeless-node-checkbox-${node.nodeId}`}
                                  onChange={() => toggleTargetNode(node.nodeId)} />
                                <span className="min-w-0 break-words">
                                  {node.name} {node.allocated && <span className="text-[11px] text-[var(--accent)]">[{allocatedLabel}]</span>}
                                </span>
                              </label>
                              {canLocate && (
                                <button
                                  type="button"
                                  data-testid={`poe2-timeless-locate-node-${node.nodeId}`}
                                  aria-label={`${locateLabel} ${node.name}`}
                                  onClick={() => locateNode(node.nodeId, 'node_focus')}
                                  className={`${isDocked ? 'hidden lg:inline-flex' : 'inline-flex'} shrink-0 items-center gap-0.5 rounded-[var(--small)] border border-[var(--line)] bg-[var(--paper)] px-1.5 py-0.5 text-[11px] text-[var(--muted)] hover:border-[var(--accent)] hover:text-[var(--lit)]`}
                                >
                                  <Crosshair size={11} aria-hidden="true" />
                                  <span>{locateLabel}</span>
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Undying Hate Desecrated Overrides */}
                {jewelKey === 'undyingHate' && (
                  <section className={panel}>
                    <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
                      <h3 className={`${heading} text-sm`}>{text('不朽之恨 · 渎灵覆盖（可选）', 'Undying Hate · Desecrated Overrides (Optional)', '不朽恨意 · 瀆靈覆蓋（選填）')}</h3>
                      <span className="text-xs text-[var(--muted)]">
                        {text('最多选 2 条「被征服核心天赋变为 X」', 'Up to 2 desecrated notable overrides', '最多選 2 條「被征服核心天賦變為 X」')}
                      </span>
                    </div>
                    <div className="grid gap-2.5 sm:grid-cols-2">
                      {([0, 1] as const).map(index => {
                        const selectedOverride = overrideOptions.find(option => option.id === editor.overrides[index]);
                        return (
                          <label className="min-w-0 space-y-1 text-xs text-[var(--muted)]" key={index}>
                            {text(`渎灵覆盖 ${index + 1}`, `Override ${index + 1}`, `瀆靈覆蓋 ${index + 1}`)}
                            <select className={control} data-testid={`poe2-timeless-override-${index}`}
                              value={editor.overrides[index]} onChange={event => {
                                const next: [string, string] = [...editor.overrides];
                                next[index] = event.target.value;
                                updateSelection({ overrides: next, requireOverride: next.some(Boolean) && editor.requireOverride });
                              }}>
                              <option value="">{text('无', 'None', '無')}</option>
                              {overrideOptions.map(option => <option key={option.id} value={option.id} disabled={option.id === editor.overrides[1 - index]}>
                                {option.displayName}
                              </option>)}
                            </select>
                            {selectedOverride && (
                              <span className="mt-1 flex items-start gap-2 rounded-[var(--small)] border border-[var(--line)] bg-[var(--paper)]/70 p-1.5 text-xs text-[var(--ink)]/90">
                                <TimelessPassiveIcon sprites={sprites} iconKey={selectedOverride.icon} size={22} onSheetReady={notifySpriteReadyRef.current} />
                                <span className="min-w-0 flex-1 space-y-0.5">
                                  {selectedOverride.statLines.map((line, i) => <span className="block leading-snug" key={i}>{line}</span>)}
                                </span>
                              </span>
                            )}
                          </label>
                        );
                      })}
                    </div>
                    {mode === 'effects' && (
                      <label className="flex items-start gap-2 text-xs text-[var(--ink)]">
                        <input type="checkbox" className="mt-0.5 shrink-0 accent-[var(--gold)]" data-testid="poe2-timeless-override-require-target"
                          checked={requireOverride} disabled={overrideIds.length === 0}
                          onChange={event => updateSelection({ requireOverride: event.target.checked })} />
                        {text(
                          '要求选中的渎灵覆盖必须落在已选树上节点中',
                          'Require each desecrated override to land on a selected tree notable',
                          '要求選中的瀆靈覆蓋必須落在已選樹上節點中',
                        )}
                      </label>
                    )}
                    <p className="text-xs text-[var(--muted)]" data-testid="poe2-timeless-override-trade-note">
                      {text('官方市集支持种子和征服者筛选，暂未提供渎灵覆盖筛选。买到基础珠宝后可自行渎灵。', 'Official Trade2 filters by seed and conqueror. Desecrated override filters are unavailable. You can desecrate the base jewel after buying it.', '官方市集支援種子和征服者篩選，目前未提供瀆靈覆蓋篩選。買到基礎珠寶後可自行瀆靈。')}
                    </p>
                  </section>
                )}

                {/* Mode: Best DPS / Best EHP */}
                {isRankMode && (
                  <section className={panel} data-testid="poe2-timeless-auto-rank-panel">
                    <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
                      <h3 className={`${heading} text-sm`}>
                        {mode === 'best_dps'
                          ? text('全自动最高秒伤搜索（Best DPS）', 'Auto-Rank Best DPS Seeds', '全自動最高秒傷搜尋（Best DPS）')
                          : text('全自动最高生存搜索（Best EHP）', 'Auto-Rank Best EHP Seeds', '全自動最高生存搜尋（Best EHP）')}
                      </h3>
                      <span className="text-xs text-[var(--muted)]">
                        {scoringMods
                          ? text('正在评估本构筑各核心天赋收益…', 'Scoring notables for your build…', '正在評估本構築各核心天賦收益…')
                          : text(`基于当前构筑自动加权全扫 ${totalSeedCount} 颗种子并实算 Top 30`, `Auto-weights all ${totalSeedCount} seeds for your build & live-simulates Top 30`, `依目前構築自動加權全掃 ${totalSeedCount} 顆種子並實算 Top 30`)}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-[var(--muted)]">
                      {mode === 'best_dps'
                        ? text(
                          '无需手动挑选词条：引擎先逐一测算每个永恒大点对当前 BD 的真实秒伤提升，全扫全部种子筛选出前排与生存取舍候选，再逐颗实算面板变化并绘制 DPS × EHP 分布图。',
                          'No manual filter setup needed: scores every timeless notable against your build, scans all seeds, live-simulates the top candidates plus EHP trade-offs, and plots the DPS × EHP map.',
                          '無需手動挑選詞條：引擎先逐一測算每個永恆大點對目前 BD 的真實秒傷提升，全掃全部種子篩選前排與生存取捨候選，再逐顆實算面板變化並繪製 DPS × EHP 分佈圖。',
                        )
                        : text(
                          '无需手动挑选词条：引擎先逐一测算每个永恒大点对当前 BD 的真实有效生命（EHP）提升，全扫全部种子并逐颗实算面板变化，自动在 DPS × EHP 分布图上标出高生存与平衡种子。',
                          'No manual filter setup needed: scores every timeless notable for EHP gain, scans all seeds, live-simulates top candidates plus DPS trade-offs, and plots the DPS × EHP map.',
                          '無需手動挑選詞條：引擎先逐一測算每個永恆大點對目前 BD 的真實有效生命（EHP）提升，全掃全部種子並逐顆實算面板變化，自動在 DPS × EHP 分佈圖上標出高生存與平衡種子。',
                        )}
                    </p>
                    {topScoredMods.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-xs font-medium text-[var(--accent)]">
                          {mode === 'best_dps'
                            ? text('本构筑单颗收益最高的输出大点：', 'Top DPS notables for your build:', '本構築單顆收益最高的輸出大點：')
                            : text('本构筑单颗收益最高的生存大点：', 'Top EHP notables for your build:', '本構築單顆收益最高的生存大點：')}
                        </p>
                        <div className="flex flex-wrap gap-1.5" data-testid="poe2-timeless-top-scored-mods">
                          {topScoredMods.map(({ mod, impact }) => (
                            <span key={mod.id} title={mod.statLines.join('；')}
                              className="inline-flex max-w-full items-center gap-1.5 rounded-[var(--small)] border border-[var(--hair)] bg-[var(--field)] px-2 py-1 text-xs">
                              <TimelessPassiveIcon sprites={sprites} iconKey={mod.icon} size={20} highlight onSheetReady={notifySpriteReadyRef.current} />
                              <span className="font-medium text-[var(--lit)]">{mod.displayName}</span>
                              <ModDeltaPills impact={impact} locale={locale} compact />
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </section>
                )}

                {/* Mode: Pick Stats (Effects) */}
                {mode === 'effects' && (
                  <section className={panel}>
                    <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
                      <h3 className={`${heading} text-sm`}>{text('选择你想要变出的大点效果', 'Choose Desired Notable Effects', '選擇你想要變出的大點效果')}</h3>
                      <span className="text-xs text-[var(--muted)]">
                        {scoringMods
                          ? text('正在测算各词条对本构筑的收益…', 'Scoring per-notable build deltas…', '正在測算各詞條對本構築的收益…')
                          : text(`点选卡片即可勾选，选中后可用 −/+ 直接设最少数量（共 ${mods.length} 个大点）`, `Click to toggle, use −/+ for min count (${mods.length} notables)`, `點選卡片即可勾選，選中後可用 −/+ 直接設最少數量（共 ${mods.length} 個大點）`)}
                      </span>
                    </div>

                    {presets.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-xs font-medium text-[var(--accent)]">{text('热门效果快捷选择', 'Popular Effects', '熱門效果快捷選擇')}</p>
                        <div className="grid min-w-0 gap-2 sm:grid-cols-2" role="group"
                          aria-label={text('热门预设', 'Popular Presets', '熱門預設')}>
                          {presets.map(mod => {
                            const selectedEntry = desiredById.get(mod.id);
                            const selected = Boolean(selectedEntry);
                            const impact = modImpacts?.[mod.id];
                            return (
                              <div key={mod.id}
                                className={`flex min-w-0 flex-col justify-between gap-1.5 rounded-[var(--radius)] border p-2 transition ${
                                  selected
                                    ? 'border-[var(--accent)] bg-[var(--fade)]'
                                    : 'border-[var(--line)] bg-[var(--field)] hover:border-[var(--hair)] hover:bg-[var(--high)]'
                                }`}>
                                <button
                                  type="button"
                                  aria-pressed={selected}
                                  data-testid={`poe2-timeless-preset-${mod.id}`}
                                  onClick={() => toggleMod(mod.id)}
                                  className="flex w-full min-w-0 items-start gap-2.5 text-left"
                                >
                                  <TimelessPassiveIcon sprites={sprites} iconKey={mod.icon} size={30} highlight={selected} onSheetReady={notifySpriteReadyRef.current} />
                                  <div className="min-w-0 flex-1 space-y-0.5">
                                    <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-1">
                                      <span className={`text-sm font-semibold ${selected ? 'text-[var(--lit)]' : 'text-[var(--ink)]'}`}>{mod.displayName}</span>
                                      <ModDeltaPills impact={impact} locale={locale} compact />
                                    </div>
                                    <div className="w-full space-y-0.5 text-xs leading-snug text-[var(--muted)]">
                                      {mod.statLines.map((line, index) => <p key={index}>{line}</p>)}
                                    </div>
                                  </div>
                                </button>
                                {selected && selectedEntry && (
                                  <div className="flex items-center justify-between gap-2 border-t border-[var(--line)]/70 pt-1.5 text-xs">
                                    <span className="inline-flex items-center gap-1 font-medium text-[var(--lit)]">
                                      <Check size={12} className="text-[var(--accent)]" aria-hidden="true" />
                                      {selectedEntry.minCount > 0
                                        ? text(`至少 ${selectedEntry.minCount} 个`, `At least ${selectedEntry.minCount}+`, `至少 ${selectedEntry.minCount} 個`)
                                        : text('已选（不限最少）', 'Added (any count)', '已選（不限最少）')}
                                    </span>
                                    <div className="inline-flex items-center gap-1">
                                      <button type="button" className={`${button} px-1.5 py-0.5 text-xs`}
                                        data-testid={`poe2-timeless-stepper-dec-${mod.id}`}
                                        aria-label={text(`减少 ${mod.displayName} 最少数量`, `Decrease min count for ${mod.displayName}`, `減少 ${mod.displayName} 最少數量`)}
                                        onClick={() => stepModMinCount(mod.id, -1)}>
                                        <Minus size={11} aria-hidden="true" />
                                      </button>
                                      <span className="min-w-[2.2rem] text-center font-semibold tabular-nums text-[var(--lit)]">
                                        {selectedEntry.minCount > 0 ? `${selectedEntry.minCount}+` : '0+'}
                                      </span>
                                      <button type="button" className={`${button} px-1.5 py-0.5 text-xs`}
                                        data-testid={`poe2-timeless-stepper-inc-${mod.id}`}
                                        aria-label={text(`增加 ${mod.displayName} 最少数量`, `Increase min count for ${mod.displayName}`, `增加 ${mod.displayName} 最少數量`)}
                                        onClick={() => stepModMinCount(mod.id, 1)}>
                                        <Plus size={11} aria-hidden="true" />
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div ref={modSearchRef} className="min-w-0 space-y-2"
                      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setModOpen(false); }}>
                      <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                        <label className="block min-w-0 space-y-1 text-xs text-[var(--muted)]">{modifierSearchLabel}
                          <input ref={modInputRef} type="text" className={control} data-testid="poe2-timeless-mod-search"
                            autoComplete="off" value={query} aria-controls={showModList ? modOptionsId : undefined}
                            placeholder={text('输入属性或名称筛选（如：护盾、攻速、暴击、精魂、召唤、最大抗性）', 'Filter by stat or name (e.g. Energy Shield, Attack Speed, Crit, Spirit, Minion)', '輸入屬性或名稱篩選（如：護盾、攻速、暴擊、精魂、召喚、最大抗性）')}
                            onFocus={() => setModOpen(true)} onClick={() => setModOpen(true)}
                            onChange={event => { setQuery(event.target.value); setModOpen(true); }}
                            onKeyDown={event => {
                              if (event.key === 'ArrowDown') {
                                event.preventDefault();
                                if (showModList) modSearchRef.current?.querySelector<HTMLButtonElement>('[data-testid^="poe2-timeless-mod-option-"]')?.focus();
                                else setModOpen(true);
                              }
                            }} />
                        </label>
                        <button type="button" className={`${toggle} inline-flex items-center justify-center gap-1.5 py-1.5 text-xs`}
                          data-testid="poe2-timeless-browse-all-mods-btn" aria-pressed={browseAllMods}
                          onClick={() => { setBrowseAllMods(!browseAllMods); setModOpen(false); }}>
                          <span>{browseAllMods
                            ? text('收起全部效果', 'Hide All Effects', '收起全部效果')
                            : text(`浏览全部效果 (${mods.length})`, `Browse All Effects (${mods.length})`, `瀏覽全部效果 (${mods.length})`)}</span>
                          {browseAllMods ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
                        </button>
                      </div>
                      {showModList && (
                        <div id={modOptionsId}
                          className="grid max-h-60 min-w-0 gap-1.5 overflow-y-auto overscroll-contain rounded-[var(--radius)] border border-[var(--f-edge)] bg-[var(--paper)] p-2 sm:grid-cols-2"
                          role="group" aria-label={modifierSearchLabel}>
                          {filteredMods.map(mod => {
                            const selected = desiredIdSet.has(mod.id);
                            const impact = modImpacts?.[mod.id];
                            return (
                              <button type="button" key={mod.id}
                                className="flex w-full min-w-0 items-start gap-2 rounded-[var(--small)] border border-[var(--line)] bg-[var(--plate)]/75 px-2.5 py-2 text-left text-xs transition hover:border-[var(--hair)] hover:bg-[var(--high)] aria-pressed:border-[var(--accent)] aria-pressed:bg-[var(--fade)]"
                                data-testid={`poe2-timeless-mod-option-${mod.id}`} aria-pressed={selected}
                                onClick={() => {
                                  toggleMod(mod.id);
                                  if (!browseAllMods) {
                                    setQuery('');
                                    closeModOptions();
                                  }
                                }}>
                                <TimelessPassiveIcon sprites={sprites} iconKey={mod.icon} size={26} highlight={selected} onSheetReady={notifySpriteReadyRef.current} />
                                <span className="min-w-0 flex-1 space-y-0.5">
                                  <span className="flex w-full flex-wrap items-center justify-between gap-1 font-medium text-[var(--lit)]">
                                    <span>{mod.displayName}</span>
                                    <span className="inline-flex items-center gap-1">
                                      <ModDeltaPills impact={impact} locale={locale} compact />
                                      {selected && <Check size={13} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />}
                                    </span>
                                  </span>
                                  {mod.statLines.map((line, index) => <span key={index} className="block text-[11px] leading-snug text-[var(--muted)]">{line}</span>)}
                                </span>
                              </button>
                            );
                          })}
                          {!filteredMods.length && <p className="col-span-full px-2 py-1 text-xs text-[var(--muted)]">{text('未找到匹配的大点效果。', 'No matching notable effects found.', '找不到符合的大點效果。')}</p>}
                        </div>
                      )}
                    </div>

                    {desired.length > 0 && (
                      <div className="space-y-2 rounded-[var(--radius)] border border-[var(--hair)]/70 bg-[var(--paper)]/70 p-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-xs font-semibold text-[var(--accent)]">
                            {text(`已选期望效果（${desired.length} 项）`, `Selected Desired Effects (${desired.length})`, `已選期望效果（${desired.length} 項）`)}
                          </p>
                          <button type="button" className="text-xs text-[var(--muted)] hover:text-[var(--lit)]"
                            data-testid="poe2-timeless-clear-desired-btn" onClick={() => updateDesired([])}>
                            {text('清空已选', 'Clear All', '清空已選')}
                          </button>
                        </div>
                        <div className="space-y-2">
                          {desired.map(mod => {
                            const modInfo = modById.get(mod.passiveId);
                            const impact = modImpacts?.[mod.passiveId];
                            const showRowWeights = advancedOpen || mod.weight !== 1;
                            return (
                              <div key={mod.passiveId} data-testid={`poe2-timeless-selected-mod-${mod.passiveId}`}
                                className="flex min-w-0 flex-col gap-2 rounded-[var(--radius)] border border-[var(--line)] bg-[var(--plate)] p-2 sm:flex-row sm:items-center sm:justify-between">
                                <div className="flex min-w-0 flex-1 items-start gap-2">
                                  <TimelessPassiveIcon sprites={sprites} iconKey={modInfo?.icon} size={28} highlight onSheetReady={notifySpriteReadyRef.current} />
                                  <div className="min-w-0 flex-1 space-y-0.5">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <p className="text-sm font-semibold text-[var(--lit)]">{modInfo?.displayName ?? mod.passiveId}</p>
                                      <ModDeltaPills impact={impact} locale={locale} compact />
                                    </div>
                                    {modInfo?.statLines.map((line, i) => <p key={i} className="text-xs leading-snug text-[var(--muted)]">{line}</p>)}
                                  </div>
                                </div>
                                <div className="flex flex-wrap items-end gap-1.5">
                                  {!showRowWeights && (
                                    <div className="inline-flex items-center gap-1">
                                      <button type="button" className={`${button} px-1.5 py-1 text-xs`}
                                        onClick={() => stepModMinCount(mod.passiveId, -1)}>
                                        <Minus size={11} aria-hidden="true" />
                                      </button>
                                      <span className="min-w-[2.2rem] text-center text-xs font-semibold tabular-nums text-[var(--lit)]">
                                        {mod.minCount > 0 ? `${mod.minCount}+` : '0+'}
                                      </span>
                                      <button type="button" className={`${button} px-1.5 py-1 text-xs`}
                                        onClick={() => stepModMinCount(mod.passiveId, 1)}>
                                        <Plus size={11} aria-hidden="true" />
                                      </button>
                                    </div>
                                  )}
                                  {showRowWeights && <>
                                    <label className="w-16 min-w-0 text-xs text-[var(--muted)]">{text('权重', 'Weight', '權重')}
                                      <input type="number" step="any" value={mod.weight} className={`${control} py-1 text-xs`}
                                        data-testid={`poe2-timeless-weight-${mod.passiveId}`} onChange={event => {
                                          const weight = event.target.valueAsNumber;
                                          updateDesired(desired.map(entry => entry === mod ? { ...entry, weight: Number.isFinite(weight) ? weight : 0 } : entry));
                                        }} />
                                    </label>
                                    <label className="w-20 min-w-0 text-xs text-[var(--muted)]">{text('最少数量', 'Min Count', '最少數量')}
                                      <input type="number" min={0} step={1} value={mod.minCount} className={`${control} py-1 text-xs`}
                                        data-testid={`poe2-timeless-mincount-${mod.passiveId}`} onChange={event => {
                                          const minCount = Math.max(0, Math.trunc(event.target.valueAsNumber || 0));
                                          updateDesired(desired.map(entry => entry === mod ? { ...entry, minCount } : entry));
                                        }} />
                                    </label>
                                  </>}
                                  <button type="button" className={`${button} px-2 py-1 text-xs`} onClick={() => toggleMod(mod.passiveId)}>{text('移除', 'Remove', '移除')}</button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="space-y-2 border-t border-[var(--line)] pt-2">
                      <button type="button" className="inline-flex items-center gap-1.5 text-xs text-[var(--muted)] hover:text-[var(--lit)]"
                        data-testid="poe2-timeless-advanced-toggle" aria-expanded={advancedOpen}
                        onClick={() => setAdvancedOpen(!advancedOpen)}>
                        <SlidersHorizontal size={13} aria-hidden="true" />
                        <span>
                          {text('进阶设置：自定义权重 / 最少数量 / 最低总分', 'Advanced: Custom Weights / Min Count / Min Score', '進階設定：自訂權重 / 最少數量 / 最低總分')}
                        </span>
                        {hasCustomAdvanced && <span className="rounded bg-[var(--fade)] px-1.5 py-0.5 text-[11px] text-[var(--lit)]">
                          {text('已自定义', 'Custom', '已自訂')}
                        </span>}
                        {advancedOpen ? <ChevronUp size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
                      </button>
                      {advancedOpen && (
                        <div className="grid min-w-0 gap-3 rounded-[var(--radius)] border border-[var(--line)] bg-[var(--paper)]/70 p-2.5 sm:grid-cols-2">
                          <label className="min-w-0 space-y-1 text-xs text-[var(--ink)]">{text('最低总分（默认 0；要求总分 ≥ 该值）', 'Min Total Score (default 0; requires score ≥ value)', '最低總分（預設 0；要求總分 ≥ 該值）')}
                            <input type="number" min={0} step="any" className={control} data-testid="poe2-timeless-min-score"
                              value={minimum} onChange={event => {
                                setMinimum(Math.max(0, event.target.valueAsNumber || 0));
                                resetResults();
                              }} />
                          </label>
                          <p className="self-end text-xs leading-relaxed text-[var(--muted)]">
                            {text(
                              '总分 = 各已选效果命中次数 × 对应权重。平时直接用卡片里的 −/+ 即可，进阶用户可调权重或负权重避坑。',
                              'Total score = sum of (hits × weight). Use inline −/+ for quick min counts, or tune custom/negative weights here.',
                              '總分 = 各已選效果命中次數 × 對應權重。平時直接用卡片裡的 −/+ 即可，進階用戶可調權重或負權重避坑。',
                            )}
                          </p>
                        </div>
                      )}
                    </div>
                  </section>
                )}

                {/* Mode: Check Exact Seed */}
                {mode === 'exact' && (
                  <section className={panel}>
                    <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
                      <h3 className={`${heading} text-sm`}>{text('输入要查询的种子编号', 'Enter Seed Number to Inspect', '輸入要查詢的種子編號')}</h3>
                      <span className="text-xs text-[var(--muted)]">
                        {text(`合法范围：${seedRange}`, `Valid range: ${seedRange}`, `合法範圍：${seedRange}`)}
                      </span>
                    </div>
                    <div className="grid min-w-0 items-end gap-2.5 sm:grid-cols-[minmax(0,1fr)_auto]">
                      <label className="min-w-0 space-y-1 text-xs text-[var(--muted)]">{text('精确种子编号', 'Exact Seed Number', '精確種子編號')}
                        <input type="text" inputMode="numeric" className={control} placeholder={seedRange}
                          data-testid="poe2-timeless-exact-seed" value={editor.exactSeed}
                          onChange={event => updateSelection({ exactSeed: event.target.value })} />
                      </label>
                      <button type="button" className={`${button} py-2 text-xs`} data-testid="poe2-timeless-apply-seed-btn"
                        disabled={!ready || !canApply} onClick={() => equip(Number(editor.exactSeed))}>
                        {text('直接镶嵌此种子', 'Apply Exact Seed', '直接鑲嵌此種子')}
                      </button>
                    </div>
                    {validExactSeed && conqueror === 'any' && (
                      <p className="text-xs text-[var(--accent)]">
                        {text(
                          '当前征服者为「任意征服者」：可直接点击下方按钮预览该种子效果；如需「直接镶嵌此种子」，请先在上方选择具体征服者。',
                          'Conqueror is set to Any: you can inspect this seed below, or pick a specific conqueror above to equip it directly.',
                          '目前征服者為「任意征服者」：可直接點擊下方按鈕預覽該種子效果；如需「直接鑲嵌此種子」，請先在上方選擇具體征服者。',
                        )}
                      </p>
                    )}
                  </section>
                )}

                {/* Primary Action Bar */}
                <div className="space-y-2">
                  {eviction && <p className={warning} role="status" data-testid="poe2-timeless-historic-conflict">{eviction.message}</p>}
                  {searchGuidance && <p className={warning} role="status" data-testid="poe2-timeless-search-guidance">{searchGuidance}</p>}
                  <div className="flex flex-wrap items-center gap-2">
                    <button ref={searchButtonRef} type="button" data-testid="poe2-timeless-search-btn"
                      className="pob-primary inline-flex max-w-full items-center gap-2 px-4 py-2 text-sm"
                      disabled={!ready || busy || Boolean(searchGuidance)} onClick={search}>
                      <Search size={15} className="shrink-0" aria-hidden="true" />
                      {mode === 'exact'
                        ? text('查看此种子转化效果', 'Inspect This Seed', '查看此種子轉化效果')
                        : mode === 'best_dps'
                          ? text(`自动寻找最高秒伤种子（全扫 ${totalSeedCount} 颗）`, `Find Best DPS Seeds (${totalSeedCount})`, `自動尋找最高秒傷種子（全掃 ${totalSeedCount} 顆）`)
                          : mode === 'best_ehp'
                            ? text(`自动寻找最高生存种子（全扫 ${totalSeedCount} 颗）`, `Find Best EHP Seeds (${totalSeedCount})`, `自動尋找最高生存種子（全掃 ${totalSeedCount} 顆）`)
                            : text(`按效果搜索种子（全扫 ${totalSeedCount} 颗）`, `Find Matching Seeds (${totalSeedCount})`, `依效果搜尋種子（全掃 ${totalSeedCount} 顆）`)}
                    </button>
                    {busy && <>
                      <button ref={cancelButtonRef} type="button" className={`${button} shrink-0 text-xs`} data-testid="poe2-timeless-cancel-btn" onClick={cancelSearch}>
                        {text('取消', 'Cancel', '取消')}
                      </button>
                      <p role="status" className="basis-full min-w-0 break-words text-xs text-[var(--accent)]">
                        {isRankMode ? text(
                          '正在全量扫描种子并实时测算最优结果。复杂构筑可能需要多等一会儿。',
                          'Scanning all seeds and live-scoring the best matches. Complex builds may take a moment.',
                          '正在掃描所有種子並即時試算最佳結果。複雜的配置可能需要多等一下。',
                        ) : text('正在实时扫描并测算构筑收益…', 'Scanning seeds & simulating build impact…', '正在即時掃描並測算構築收益…')}
                      </p>
                    </>}
                  </div>
                  {error && <p role="alert" className="text-sm text-[var(--error)]">{searchError}</p>}
                  {equipped && <p role="status" className="text-sm text-emerald-300">
                    {text(`已镶嵌种子 ${equipped.seed}（${equipped.conqueror}）。`, `Equipped seed ${equipped.seed} (${equipped.conqueror}).`, `已鑲嵌種子 ${equipped.seed}（${equipped.conqueror}）。`)}
                  </p>}
                </div>

                {/* Empty Results Message */}
                {rows?.length === 0 && (
                  <p role="status" className="rounded-[var(--radius)] border border-[var(--line)] bg-[var(--paper)]/60 p-3 text-sm text-[var(--muted)]">
                    {text('没有符合条件的种子。可以尝试切换为「范围内全部核心天赋」或放宽最少数量。', 'No seeds match these filters. Try switching to All Notables in Radius or relaxing min counts.', '沒有符合條件的種子。可以嘗試切換為「範圍內全部核心天賦」或放寬最少數量。')}
                  </p>
                )}

                {/* Search Results (Active Seed Preview Bar + Map / List Switcher) */}
                {rows && rows.length > 0 && (
                  <section ref={resultsSectionRef} className={panel}>
                    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className={`${heading} text-sm`} aria-live="polite">
                          {lastSearchMode === 'exact'
                            ? text(`种子 #${rows[0]!.seed} 转化详情`, `Seed #${rows[0]!.seed} Conversion Preview`, `種子 #${rows[0]!.seed} 轉化詳情`)
                            : isDocked
                              ? text(`搜索结果（共 ${rows.length} 颗 · 点击任意行同步右侧大画布实时预览）`, `Search Results (${rows.length} · click a seed to preview live on canvas)`, `搜尋結果（共 ${rows.length} 顆 · 點擊任意列同步右側大畫布即時預覽）`)
                              : text(`搜索结果（共 ${rows.length} 颗 · 点「定位」可直跳天赋树大画布预览）`, `Search Results (${rows.length} · click Locate to inspect on the tree canvas)`, `搜尋結果（共 ${rows.length} 顆 · 點「定位」可直跳天賦樹大畫布預覽）`)}
                        </h3>
                        {conqueror === 'any' && (activeConquerorInfo ?? equipConqueror) && (
                          <p className="text-xs text-[var(--muted)]">
                            {activeMatch?.simulatedConqueror
                              ? text(
                                `范围内存在已分配基石天赋：已自动优选征服者「${activeConquerorInfo?.name ?? activeMatch.simulatedConqueror}」进行收益计算、装备与市集匹配。`,
                                `Allocated keystone in radius: auto-selected conqueror ${activeConquerorInfo?.name ?? activeMatch.simulatedConqueror} for live impact, equip, and Trade2 filters.`,
                                `範圍內存在已配置基石天賦：已自動優選征服者「${activeConquerorInfo?.name ?? activeMatch.simulatedConqueror}」進行收益計算、裝備與市集比對。`,
                              )
                              : text(
                                `选择任意征服者时，镶嵌和构筑预览使用${equipConqueror?.name ?? ''}。`,
                                `Equip and build previews use ${equipConqueror?.name ?? ''} when Any Conqueror is selected.`,
                                `選擇任意征服者時，鑲嵌和構築預覽使用${equipConqueror?.name ?? ''}。`,
                              )}
                          </p>
                        )}
                      </div>
                      {rows.length > 1 && hasLiveScatterData && (
                        <div className="flex shrink-0 gap-1" role="group" aria-label={text('结果视图', 'Results View', '結果檢視')}>
                          <button type="button" className={`${toggle} inline-flex items-center gap-1 px-2 py-1 text-xs`}
                            data-testid="poe2-timeless-view-map" aria-pressed={resultsView === 'map'}
                            onClick={() => setResultsView('map')}>
                            <ScatterChart size={13} aria-hidden="true" />
                            <span>{text('分布图', 'Map', '分佈圖')}</span>
                          </button>
                          <button type="button" className={`${toggle} inline-flex items-center gap-1 px-2 py-1 text-xs`}
                            data-testid="poe2-timeless-view-list" aria-pressed={resultsView === 'list'}
                            onClick={() => setResultsView('list')}>
                            <List size={13} aria-hidden="true" />
                            <span>{text('列表', 'List', '清單')}</span>
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Compact Active Seed Preview Banner (stepper + KPIs + live canvas actions) */}
                    {activeMatch && (
                      <div
                        data-testid="poe2-timeless-active-preview-bar"
                        className="space-y-2 rounded-[var(--radius)] border border-[var(--hair)] bg-[var(--glaze)] p-2.5"
                      >
                        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                            {rows.length > 1 && (
                              <button
                                type="button"
                                data-testid="poe2-timeless-preview-prev"
                                disabled={activeMatchIndex <= 0}
                                aria-label={text('上一个候选种子', 'Previous candidate seed', '上一個候選種子')}
                                onClick={() => setActiveSeed(rows[activeMatchIndex - 1]!.seed)}
                                className={`${button} px-1.5 py-1 text-xs`}
                              >
                                <ChevronLeft size={13} aria-hidden="true" />
                              </button>
                            )}
                            <span className="text-sm font-semibold tabular-nums text-[var(--lit)]">
                              #{activeMatch.seed}
                            </span>
                            {rows.length > 1 && (
                              <span className="text-[11px] tabular-nums text-[var(--muted)]">
                                ({activeMatchIndex + 1}/{rows.length})
                              </span>
                            )}
                            {rows.length > 1 && (
                              <button
                                type="button"
                                data-testid="poe2-timeless-preview-next"
                                disabled={activeMatchIndex < 0 || activeMatchIndex + 1 >= rows.length}
                                aria-label={text('下一个候选种子', 'Next candidate seed', '下一個候選種子')}
                                onClick={() => setActiveSeed(rows[activeMatchIndex + 1]!.seed)}
                                className={`${button} px-1.5 py-1 text-xs`}
                              >
                                <ChevronRight size={13} aria-hidden="true" />
                              </button>
                            )}
                            {activeConquerorInfo && (
                              <span className="inline-flex items-center gap-1 rounded-[var(--small)] border border-[var(--hair)] bg-[var(--paper)]/80 px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                                <TimelessPassiveIcon sprites={sprites} iconKey={activeConquerorInfo.icon} size={15} highlight onSheetReady={notifySpriteReadyRef.current} />
                                <span>{activeConquerorInfo.name}</span>
                              </span>
                            )}
                            {isDocked && (
                              <span className="hidden rounded-[var(--small)] border border-emerald-500/35 bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300 lg:inline-block">
                                {text('已同步大画布', 'Live on Canvas', '已同步大畫布')}
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1">
                            <button
                              type="button"
                              data-testid="poe2-timeless-preview-pick-btn"
                              aria-pressed={pickedSeedSet.has(activeMatch.seed)}
                              onClick={() => togglePickSeed(activeMatch.seed)}
                              className={`${toggle} inline-flex items-center gap-1 px-2 py-1 text-xs`}
                            >
                              <Star size={11} aria-hidden="true" />
                              <span>{pickedSeedSet.has(activeMatch.seed) ? text('已收藏', 'Picked', '已收藏') : text('收藏', 'Pick', '收藏')}</span>
                            </button>
                            <button
                              type="button"
                              data-testid="poe2-timeless-preview-copy-btn"
                              onClick={() => copySeedItemText(activeMatch.seed)}
                              className={`${button} inline-flex items-center gap-1 px-2 py-1 text-xs`}
                            >
                              <Copy size={11} aria-hidden="true" />
                              <span>{copiedSeed === activeMatch.seed ? text('已复制', 'Copied', '已複製') : text('复制', 'Copy', '複製')}</span>
                            </button>
                            {canLocate && socket !== undefined && (
                              <button
                                type="button"
                                data-testid="poe2-timeless-preview-center-btn"
                                onClick={() => locateNode(socket, 'socket_radius', activeMatch)}
                                className={`${button} ${isDocked ? 'hidden lg:inline-flex' : 'inline-flex'} items-center gap-1 px-2 py-1 text-xs`}
                              >
                                <Crosshair size={11} className="text-[var(--accent)]" aria-hidden="true" />
                                <span>{text('居中大圈', 'Center', '置中大圈')}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              data-testid="poe2-timeless-preview-equip-btn"
                              disabled={!ready}
                              onClick={() => equip(activeMatch.seed, activeMatch.simulatedConqueror)}
                              className="pob-primary inline-flex items-center gap-1 px-2.5 py-1 text-xs"
                            >
                              <span>{text('+ 装备', '+ Equip', '+ 裝備')}</span>
                            </button>
                          </div>
                        </div>

                        {activeMatch.impact && (
                          <div className="grid grid-cols-3 gap-1.5 text-center">
                            <div className="rounded-[var(--small)] border border-[var(--line)] bg-[var(--paper)]/80 px-2 py-1">
                              <p className="text-[10px] text-[var(--muted)]">{text('预估秒伤', 'Est. DPS', '預估秒傷')}</p>
                              <p className={`text-xs font-semibold tabular-nums ${activeMatch.impact.dpsDeltaPct > 0 ? 'text-emerald-300' : activeMatch.impact.dpsDeltaPct < 0 ? 'text-rose-300' : 'text-[var(--ink)]'}`}>
                                {formatSignedDeltaPct(activeMatch.impact.dpsDeltaPct)}
                              </p>
                            </div>
                            <div className="rounded-[var(--small)] border border-[var(--line)] bg-[var(--paper)]/80 px-2 py-1">
                              <p className="text-[10px] text-[var(--muted)]">{text('预估生存', 'Est. EHP', '預估生存')}</p>
                              <p className={`text-xs font-semibold tabular-nums ${activeMatch.impact.ehpDeltaPct > 0 ? 'text-sky-300' : activeMatch.impact.ehpDeltaPct < 0 ? 'text-rose-300' : 'text-[var(--ink)]'}`}>
                                {formatSignedDeltaPct(activeMatch.impact.ehpDeltaPct)}
                              </p>
                            </div>
                            <div className="rounded-[var(--small)] border border-[var(--line)] bg-[var(--paper)]/80 px-2 py-1">
                              <p className="text-[10px] text-[var(--muted)]">{text('生命变化', 'Life', '生命變化')}</p>
                              <p className={`text-xs font-semibold tabular-nums ${activeMatch.impact.lifeDelta > 0 ? 'text-emerald-300' : activeMatch.impact.lifeDelta < 0 ? 'text-rose-300' : 'text-[var(--ink)]'}`}>
                                {activeMatch.impact.lifeDelta > 0 ? `+${Math.round(activeMatch.impact.lifeDelta)}` : `${Math.round(activeMatch.impact.lifeDelta)}`}
                              </p>
                            </div>
                          </div>
                        )}

                        {canLocate && activeMatch.notableChanges.length > 0 && (
                          <div className={`${isDocked ? 'hidden lg:flex' : 'flex'} flex-wrap items-center gap-1 pt-0.5`} data-testid="poe2-timeless-preview-notables">
                            {activeMatch.notableChanges.slice(0, 6).map(change => {
                              const iconKey = change.icon ?? modById.get(change.passiveId)?.icon;
                              const isHit = Boolean(change.matchedPassiveId) || change.source === 'desecrated_override';
                              return (
                                <button
                                  key={change.nodeId}
                                  type="button"
                                  data-testid={`poe2-timeless-preview-locate-${change.nodeId}`}
                                  title={`${change.nodeName} → ${change.replacementName}`}
                                  onClick={() => locateNode(change.nodeId, 'node_focus', activeMatch)}
                                  className={`inline-flex max-w-full items-center gap-1 rounded-[var(--small)] border px-1.5 py-0.5 text-[11px] transition hover:border-[var(--accent)] ${
                                    isHit
                                      ? 'border-[var(--hair)] bg-[var(--fade)] text-[var(--lit)]'
                                      : 'border-[var(--line)] bg-[var(--paper)]/80 text-[var(--ink)]'
                                  }`}
                                >
                                  <TimelessPassiveIcon sprites={sprites} iconKey={iconKey} size={14} highlight={isHit} onSheetReady={notifySpriteReadyRef.current} />
                                  <span className="truncate">{change.replacementName}</span>
                                  <Crosshair size={10} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}

                    {resultsView === 'map' && hasLiveScatterData && (
                      <Poe2TimelessScatterChart
                        rows={rows}
                        activeSeed={activeMatch?.seed ?? null}
                        pickedSeeds={pickedSeedSet}
                        locale={locale}
                        onSelectSeed={seed => setActiveSeed(seed)}
                      />
                    )}

                    {resultsView === 'list' && (
                      <table className={`block w-full min-w-0 table-fixed text-left text-sm ${isDocked ? '' : 'sm:table'}`} role="table"
                        aria-label={text('搜索结果', 'Search Results', '搜尋結果')}>
                        <thead className={`sr-only text-xs text-[var(--muted)] ${isDocked ? '' : 'sm:not-sr-only sm:table-header-group'}`}>
                          <tr>
                            <th scope="col" className="w-28 px-2 pb-1.5">{text('种子', 'Seed', '種子')}</th>
                            <th scope="col" className="px-2 pb-1.5">{text('命中效果与构筑变化', 'Matched Effects & Build Impact', '命中效果與構築變化')}</th>
                            <th scope="col" className="w-36 px-2 pb-1.5">{text('操作', 'Actions', '操作')}</th>
                          </tr>
                        </thead>
                        <tbody className={`block min-w-0 divide-y divide-[var(--line)] ${isDocked ? '' : 'sm:table-row-group'}`} role="rowgroup">
                          {rows.map(match => {
                            const matchConqueror = match.simulatedConqueror ?? conqueror;
                            const matchConquerorInfo = match.simulatedConqueror
                              ? jewel?.conquerors.find(entry => entry.id.toLowerCase() === match.simulatedConqueror!.toLowerCase())
                              : undefined;
                            const singleTrade = buildPoe2TimelessTradeQueryJson({ ...tradeOptions, conqueror: matchConqueror, seeds: [match.seed] });
                            const summaryPills = summarizePoe2TimelessMatchedEffects(
                              match,
                              mods,
                              lastSearchMode === 'effects' ? desired.map(entry => entry.passiveId) : [],
                            );
                            const visibleSummary = summaryPills.slice(0, 5);
                            const extraSummaryCount = Math.max(0, summaryPills.length - visibleSummary.length);
                            const isActive = activeMatch?.seed === match.seed;
                            const isPicked = pickedSeedSet.has(match.seed);
                            return (
                              <tr
                                className={`block min-w-0 space-y-2 py-2.5 transition ${isDocked ? 'px-1.5' : 'sm:table-row sm:space-y-0 sm:py-0'} ${
                                  isActive ? 'bg-[var(--fade)]/55' : 'hover:bg-[var(--high)]/40'
                                }`}
                                role="row"
                                key={match.seed}
                                data-testid={`poe2-timeless-result-${match.seed}`}
                                onClick={() => setActiveSeed(match.seed)}
                              >
                                <td className={`block min-w-0 align-top ${isDocked ? '' : 'sm:table-cell sm:p-2'}`} role="cell">
                                  <button type="button"
                                    className="text-left text-base font-semibold tabular-nums text-[var(--lit)] hover:text-[var(--accent)]"
                                    onClick={() => setActiveSeed(match.seed)}>
                                    #{match.seed}
                                  </button>
                                  {matchConquerorInfo && (
                                    <p className="text-xs font-medium text-[var(--accent)]" data-testid={`poe2-timeless-sim-conqueror-${match.seed}`}>
                                      {matchConquerorInfo.name}
                                    </p>
                                  )}
                                  {lastSearchMode === 'effects' && <>
                                    <p className="text-xs text-[var(--ink)]">{text('分数', 'Score', '分數')} {match.totalScore.toLocaleString(locale)}</p>
                                    <p className="text-xs text-[var(--muted)]">{text('命中', 'Matches', '命中')} {match.totalMatchedNotables}</p>
                                  </>}
                                </td>
                                <td className={`block min-w-0 space-y-1.5 align-top ${isDocked ? '' : 'sm:table-cell sm:p-2'}`} role="cell">
                                  {visibleSummary.length > 0 && (
                                    <div className="flex flex-wrap gap-1.5" data-testid={`poe2-timeless-matched-summary-${match.seed}`}>
                                      {visibleSummary.map(pill => (
                                        <span key={pill.passiveId} title={pill.statLines.join('；')}
                                          className={`inline-flex max-w-full items-center gap-1 rounded-[var(--small)] px-1.5 py-0.5 text-xs font-medium ${
                                            pill.requested
                                              ? 'border border-[var(--hair)] bg-[var(--fade)] text-[var(--lit)]'
                                              : 'border border-[var(--line)] bg-[var(--high)] text-[var(--ink)]'
                                          }`}>
                                          <TimelessPassiveIcon sprites={sprites} iconKey={pill.icon} size={15} highlight={pill.requested} onSheetReady={notifySpriteReadyRef.current} />
                                          <span>{pill.displayName}</span>
                                          <span className="tabular-nums text-[var(--accent)]">×{pill.count}</span>
                                        </span>
                                      ))}
                                      {extraSummaryCount > 0 && (
                                        <span className="rounded-[var(--small)] border border-[var(--line)] bg-[var(--high)] px-1.5 py-0.5 text-xs text-[var(--muted)]">
                                          +{extraSummaryCount}
                                        </span>
                                      )}
                                    </div>
                                  )}
                                  {match.impact && <ImpactBadge locale={locale} seed={match.seed} impact={match.impact} />}
                                  {match.desecratedOverrideHits?.map(hit => (
                                    <div key={hit.slot}
                                      className="flex w-full max-w-full flex-wrap items-center justify-between gap-1.5 rounded-[var(--small)] border border-[var(--hair)] bg-[var(--glaze)] px-2 py-1 text-xs text-[var(--lit)]">
                                      <span className="inline-flex min-w-0 flex-1 items-center gap-1.5">
                                        <TimelessPassiveIcon sprites={sprites} iconKey={hit.icon} size={16} highlight onSheetReady={notifySpriteReadyRef.current} />
                                        <span className="min-w-0 break-words">
                                          [{desecratedLabel}] {hit.targetNodeName} → {hit.overrideName}
                                          {hit.allocated && ` [${allocatedLabel}]`}
                                          {' · '}{hit.inTargetScope ? text('属于目标', 'In Target Scope', '屬於目標') : text('不属于目标', 'Outside Target Scope', '不屬於目標')}
                                        </span>
                                      </span>
                                      {canLocate && (
                                        <button
                                          type="button"
                                          data-testid={`poe2-timeless-locate-override-${match.seed}-${hit.slot}`}
                                          aria-label={`${locateLabel} ${hit.targetNodeName}`}
                                          onClick={event => {
                                            event?.stopPropagation?.();
                                            locateNode(hit.targetNodeId, 'node_focus', match);
                                          }}
                                          className={`${isDocked ? 'hidden lg:inline-flex' : 'inline-flex'} shrink-0 items-center gap-0.5 rounded-[var(--small)] border border-[var(--hair)] bg-[var(--paper)] px-1.5 py-0.5 text-[11px] text-[var(--lit)] hover:border-[var(--accent)]`}
                                        >
                                          <Crosshair size={11} aria-hidden="true" />
                                          <span>{locateLabel}</span>
                                        </button>
                                      )}
                                    </div>
                                  ))}
                                  {match.notableChanges.length > 0 && (
                                    <details open={rows.length === 1}>
                                      <summary className="cursor-pointer text-xs text-[var(--accent)] hover:text-[var(--lit)]">
                                        {text('查看核心天赋变化', 'View Notable Changes', '查看核心天賦變化')} ({match.notableChanges.length})
                                      </summary>
                                      <ul className="mt-2 max-h-52 space-y-1.5 overflow-y-auto overscroll-contain">
                                        {match.notableChanges.map(change => {
                                          const isTargetHit = Boolean(change.matchedPassiveId) || (lastSearchMode === 'exact' && desiredIdSet.has(change.passiveId));
                                          const iconKey = change.icon ?? modById.get(change.passiveId)?.icon;
                                          return (
                                            <li key={change.nodeId}
                                              className={`flex items-start gap-2 rounded-[var(--radius)] border p-2 text-xs ${
                                                change.source === 'desecrated_override'
                                                  ? 'border-[var(--accent)]/60 bg-[var(--fade)]'
                                                  : isTargetHit
                                                    ? 'border-[var(--hair)] bg-[var(--glaze)]'
                                                    : 'border-[var(--line)] bg-[var(--paper)]/75'
                                              }`}>
                                              <TimelessPassiveIcon sprites={sprites} iconKey={iconKey} size={24} highlight={isTargetHit || change.source === 'desecrated_override'} onSheetReady={notifySpriteReadyRef.current} />
                                              <div className="min-w-0 flex-1">
                                                <div className="flex items-start justify-between gap-1.5">
                                                  <p className="min-w-0 flex-1 font-medium text-[var(--lit)]">
                                                    {change.nodeName} → {change.replacementName}
                                                    {isTargetHit && <span className="ml-1.5 rounded bg-[var(--accent)]/20 px-1.5 py-0.5 text-[11px] text-[var(--lit)]">{matchedBadgeLabel}</span>}
                                                    {change.allocated && ` [${allocatedLabel}]`}
                                                    {change.source === 'desecrated_override' && ` [${desecratedLabel}]`}
                                                  </p>
                                                  {canLocate && (
                                                    <button
                                                      type="button"
                                                      data-testid={`poe2-timeless-locate-change-${change.nodeId}`}
                                                      aria-label={`${locateLabel} ${change.nodeName}`}
                                                      onClick={event => {
                                                        event?.stopPropagation?.();
                                                        locateNode(change.nodeId, 'node_focus', match);
                                                      }}
                                                      className={`${isDocked ? 'hidden lg:inline-flex' : 'inline-flex'} shrink-0 items-center gap-0.5 rounded-[var(--small)] border border-[var(--line)] bg-[var(--paper)] px-1.5 py-0.5 text-[11px] text-[var(--muted)] hover:border-[var(--accent)] hover:text-[var(--lit)]`}
                                                    >
                                                      <Crosshair size={11} aria-hidden="true" />
                                                      <span>{locateLabel}</span>
                                                    </button>
                                                  )}
                                                </div>
                                                {change.stats.map((line, i) => <p className="text-[11px] text-[var(--muted)]" key={i}>{line}</p>)}
                                              </div>
                                            </li>
                                          );
                                        })}
                                      </ul>
                                    </details>
                                  )}
                                </td>
                                <td className={`block min-w-0 align-top ${isDocked ? '' : 'sm:table-cell sm:p-2'}`} role="cell">
                                  <div className="flex flex-wrap gap-1.5">
                                    <button type="button"
                                      className={`${toggle} inline-flex items-center gap-1 px-2 py-1 text-xs`}
                                      data-testid={`poe2-timeless-pick-${match.seed}`}
                                      aria-pressed={isPicked}
                                      onClick={event => { event?.stopPropagation?.(); togglePickSeed(match.seed); }}>
                                      <Star size={12} aria-hidden="true" />
                                      <span>{isPicked ? text('已收藏', 'Picked', '已收藏') : text('收藏', 'Pick', '收藏')}</span>
                                    </button>
                                    <a className={`${tradeLink} px-2 py-1 text-xs`} data-testid={`poe2-timeless-trade-single-${match.seed}`}
                                      href={singleTrade.tradeUrl} target="_blank" rel="noopener noreferrer"
                                      onClick={event => event?.stopPropagation?.()}>
                                      {text('市集', 'Trade2', '市集')}
                                    </a>
                                    <button type="button" className={`${button} px-2 py-1 text-xs`} disabled={!ready}
                                      data-testid={`poe2-timeless-equip-${match.seed}`}
                                      onClick={event => { event?.stopPropagation?.(); equip(match.seed, match.simulatedConqueror); }}>
                                      {equipLabel}
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}
                  </section>
                )}
            </div>
          </fieldset>
        )}

        {/* Disabled Search Action Placeholder while loading or on historical tree */}
        {(!loadError && (!dataset || !supported)) && (
          <div className="mt-3">
            <button ref={searchButtonRef} type="button" data-testid="poe2-timeless-search-btn"
              className="pob-primary inline-flex max-w-full items-center gap-2 px-4 py-2 text-sm"
              disabled onClick={search}>
              <Search size={15} className="shrink-0" aria-hidden="true" />
              {text('按效果搜索种子', 'Find Matching Seeds', '依效果搜尋種子')}
            </button>
          </div>
        )}

        {/* Persistent Bottom Trade2 Dock */}
        {dataset && supported && tradeDock}
      </section>
    </div>
  );
}

function ImpactBadge({ locale, seed, impact }: { locale: Locale; seed: number; impact: NonNullable<Poe2TimelessLiveMatch['impact']> }) {
  const format = new Intl.NumberFormat(locale, { signDisplay: 'exceptZero', maximumFractionDigits: 1 });
  const stats = [
    [uiText(locale, '秒伤', 'DPS', '每秒傷害'), impact.dpsDeltaPct, '%'],
    [uiText(locale, '有效生命池', 'EHP', '有效生命池'), impact.ehpDeltaPct, '%'],
    [uiText(locale, '生命', 'Life', '生命'), impact.lifeDelta, ''],
    [uiText(locale, '力量', 'Str', '力量'), impact.strDexIntDelta.str, ''],
    [uiText(locale, '敏捷', 'Dex', '敏捷'), impact.strDexIntDelta.dex, ''],
    [uiText(locale, '智慧', 'Int', '智慧'), impact.strDexIntDelta.int, ''],
  ] as const;
  return (
    <div data-testid={`poe2-timeless-impact-${seed}`} className="flex flex-wrap gap-1.5 rounded-[var(--small)] border border-[var(--line)] bg-[var(--paper)]/85 p-1.5 text-xs">
      {stats.map(([name, value, unit]) => (
        <span key={name}
          className={value > 0 ? 'text-emerald-300' : value < 0 ? 'text-rose-300' : 'text-[var(--muted)]'}>
          {name} {format.format(value)}{unit}
        </span>
      ))}
    </div>
  );
}

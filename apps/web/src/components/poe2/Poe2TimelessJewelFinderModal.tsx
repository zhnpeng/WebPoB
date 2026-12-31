import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown, ChevronUp, Search, SlidersHorizontal, Sparkles, X } from 'lucide-react';
import {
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
import type { Locale, TimelessJewelDataset } from '@webpob/core';
import { getTreeForGame, loadOfficialTimelessJewels, TimelessTimeoutError } from '@webpob/data';
import { toSimplifiedZh, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../../store/useWebPobStore';
import { getDefaultTradeStatus } from '../../utils/itemDisplayName';
import { describeJewelEvictionConflict } from '../../utils/jewelSocketDiscovery';
import {
  canApplyExactPoe2TimelessSeed,
  choosePoe2TimelessFinderSocket,
  createPoe2TimelessJewelItem,
  detectEquippedPoe2TimelessJewel,
  equipPoe2TimelessFinderItem,
  evaluatePoe2TimelessSearchGuard,
  filterPoe2TimelessMods,
  getPoe2ActiveAllocatedNodeSet,
  listPoe2FinderSocketOptions,
  listPoe2TimelessRadiusNotables,
  resolveInitialPoe2FinderMode,
  summarizePoe2TimelessMatchedEffects,
  type Poe2TimelessFinderMode,
} from '../../utils/poe2/poe2TimelessFinderHelpers';
import {
  getLoadedTreeNodeSprites,
  loadTreeNodeSprites,
  resolveTimelessIconCssStyle,
  type TreeNodeSpriteManifest,
} from '../../utils/treeNodeSprites';
import type { Poe2TimelessLiveMatch } from '../../workers/calc.worker';
import { searchPoe2TimelessJewelsInWorker } from '../../workers/calcWorkerClient';

export interface Poe2TimelessJewelFinderModalProps {
  socketNodeId?: number;
  initialJewelKey?: Poe2TimelessFinderJewelId;
  initialConqueror?: string;
  initialExactSeed?: number;
  initialDesecratedOverrides?: readonly string[];
  onClose: () => void;
}

type Scope = 'allocated' | 'all_in_radius';
type DesiredMod = { passiveId: string; weight: number; minCount: number };
type SearchError = 'timeout' | 'search' | 'equip';
interface FinderSelection {
  mode: Poe2TimelessFinderMode;
  jewelKey: Poe2TimelessFinderJewelId;
  conqueror: string;
  socket: number | undefined;
  scope: Scope;
  selectedNodes: number[] | null;
  exactSeed: string;
  overrides: [string, string];
  requireOverride: boolean;
}

// Scheme A — Obsidian & Champagne Gold Astrolabe ("黑金星盘")
const control = 'pob-input w-full min-w-0 max-w-full px-2.5 py-2 text-sm';
const button = 'max-w-full rounded-[var(--small)] border border-[var(--f-edge)] bg-[var(--btn)] px-2.5 py-1.5 text-sm text-[var(--ink)] transition hover:border-[var(--hair)] hover:bg-[var(--btn-hover)] hover:text-[var(--lit)] disabled:cursor-not-allowed disabled:opacity-45';
const toggle = `${button} aria-pressed:border-[var(--accent)] aria-pressed:bg-[var(--fade)] aria-pressed:text-[var(--lit)]`;
const panel = 'pob-panel min-w-0 space-y-3 bg-[color-mix(in_srgb,var(--paper)_58%,var(--plate))] p-3.5';
const heading = 'font-semibold tracking-[0.01em] text-[var(--lit)]';
const warning = 'rounded-[var(--radius)] border border-[var(--hair)] bg-[var(--fade)] p-2.5 text-sm text-[var(--lit)]';
const tradeLink = 'inline-flex max-w-full items-center rounded-[var(--small)] border border-[var(--hair)] bg-[var(--fade)] px-2.5 py-1.5 text-sm font-medium text-[var(--lit)] transition hover:border-[var(--accent)] hover:brightness-110';
const batchSize = 10;

const optionKey = (value: string) => toSimplifiedZh(value.trim()).toLowerCase();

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

export function Poe2TimelessJewelFinderModal(props: Poe2TimelessJewelFinderModalProps) {
  const { build, locale, transformBuild } = useWebPobStore();
  const text = (cn: string, en: string, tw: string) => uiText(locale, cn, en, tw);
  const titleId = useId();
  const subtitleId = useId();
  const modOptionsId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const resultsSectionRef = useRef<HTMLElement>(null);
  const wasSearching = useRef(false);
  const searchRef = useRef<AbortController | null>(null);
  const modSearchRef = useRef<HTMLDivElement>(null);
  const modInputRef = useRef<HTMLInputElement>(null);
  const [dataset, setDataset] = useState<TimelessJewelDataset | null>(null);
  const [sprites, setSprites] = useState<TreeNodeSpriteManifest | null>(() => getLoadedTreeNodeSprites('poe2'));
  const [, setSpriteTick] = useState(0);
  const mountedRef = useRef(true);
  const notifySpriteReadyRef = useRef(() => {
    if (mountedRef.current) setSpriteTick(tick => tick + 1);
  });
  const [loadError, setLoadError] = useState(false);
  const [selection, setSelection] = useState<FinderSelection | null>(null);
  const [desired, setDesired] = useState<DesiredMod[]>([]);
  const [minimum, setMinimum] = useState(0);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [nodeFilterOpen, setNodeFilterOpen] = useState(false);
  const [browseAllMods, setBrowseAllMods] = useState(false);
  const [query, setQuery] = useState('');
  const [modOpen, setModOpen] = useState(false);
  const [rows, setRows] = useState<Poe2TimelessLiveMatch[] | null>(null);
  const [lastSearchMode, setLastSearchMode] = useState<Poe2TimelessFinderMode | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SearchError | null>(null);
  const [equipped, setEquipped] = useState<{ seed: number; conqueror: string } | null>(null);
  const [tradeRealm, setTradeRealm] = useState<Poe2TimelessTradeRealm>(locale === 'zh-CN' ? 'tencent' : 'intl');
  const [tradeLeague, setTradeLeague] = useState<Poe2TimelessTradeLeague>('current');
  const [tradeStatus, setTradeStatus] = useState<Poe2TimelessTradeStatus>(getDefaultTradeStatus(tradeRealm));
  const [clipboardResult, setClipboardResult] = useState<{ json: string; copied: boolean } | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    let active = true;
    void loadOfficialTimelessJewels('poe2', '/data').then(data => {
      if (active) {
        setDataset(data);
        setLoadError(!data);
      }
    }).catch(() => { if (active) setLoadError(true); });
    void loadTreeNodeSprites('poe2', notifySpriteReadyRef.current).then(manifest => {
      if (active && manifest) setSprites(manifest);
    }).catch(() => undefined);
    const previousFocus = document.activeElement;
    closeRef.current?.focus();
    return () => {
      active = false;
      mountedRef.current = false;
      searchRef.current?.abort();
      if (previousFocus && previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, []);

  useEffect(() => {
    if (!modOpen) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !modSearchRef.current?.contains(event.target)) setModOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [modOpen]);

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
  const jewels = useMemo(() => dataset ? listPoe2TimelessFinderJewels(locale, dataset) : [], [locale, dataset]);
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
  const editor: FinderSelection = selection ?? {
    mode: resolveInitialPoe2FinderMode(props.initialExactSeed),
    jewelKey,
    conqueror,
    socket: initialSocket?.socketNodeId,
    scope: initialSocket?.scope ?? 'allocated',
    selectedNodes: null,
    exactSeed: String(props.initialExactSeed ?? detected?.seed ?? ''),
    overrides: initialOverrideIds,
    requireOverride: false,
  };
  const mode = editor.mode;
  const socket = sockets.find(entry => entry.nodeId === editor.socket)?.nodeId;
  const allocated = useMemo(() => getPoe2ActiveAllocatedNodeSet(build), [build]);
  const notables = useMemo(() => tree && socket !== undefined
    ? listPoe2TimelessRadiusNotables(tree, socket, allocated, locale, dataset)
    : [], [tree, socket, allocated, locale, dataset]);
  const targetNodes = editor.selectedNodes === null
    ? notables.filter(node => editor.scope === 'all_in_radius' || node.allocated).map(node => node.nodeId)
    : editor.selectedNodes;
  const mods = useMemo(() => tree && supported ? listPoe2SearchableTimelessMods(jewelKey, locale, tree.version, dataset) : [],
    [tree, supported, jewelKey, locale, dataset]);
  const modById = useMemo(() => new Map(mods.map(mod => [mod.id, mod])), [mods]);
  const presets = useMemo(() => tree && supported ? getPopularPoe2TimelessModPresets(jewelKey, locale, tree.version, dataset) : [],
    [tree, supported, jewelKey, locale, dataset]);
  const showModList = mode === 'effects' && (modOpen || browseAllMods);
  const filteredMods = showModList ? filterPoe2TimelessMods(mods, query) : [];
  const overrideIds = jewelKey === 'undyingHate' ? editor.overrides.filter(Boolean) : [];
  const requireOverride = editor.requireOverride && overrideIds.length > 0;
  const validExactSeed = canApplyExactPoe2TimelessSeed(jewel, jewel?.conquerors[0]?.id ?? '', editor.exactSeed);
  const canApply = canApplyExactPoe2TimelessSeed(jewel, conqueror, editor.exactSeed);
  const guard = evaluatePoe2TimelessSearchGuard({
    mode,
    jewelKey,
    desired: mode === 'exact' ? [] : desired,
    minimum: mode === 'exact' ? 0 : minimum,
    exactSeed: mode === 'exact' ? editor.exactSeed : '',
    desecratedOverrideNames: overrideIds,
    requireDesecratedOverrideOnTarget: mode === 'effects' && requireOverride,
  });
  const ready = Boolean(supported && jewel && socket !== undefined);
  const seedRange = jewel ? `${jewel.minSeed}–${jewel.maxSeed}` : '';
  const totalSeedCount = jewel ? (jewel.maxSeed - jewel.minSeed + 1).toLocaleString(locale) : '';
  const hasCustomAdvanced = minimum > 0 || desired.some(entry => entry.weight !== 1 || entry.minCount > 0);
  const searchGuidance = !ready ? '' : targetNodes.length === 0
    ? text('请先在步骤 1 选择至少一个树上核心天赋节点。', 'Select at least one tree notable in Step 1.', '請先在步驟 1 選擇至少一個樹上核心天賦節點。')
    : mode === 'exact'
      ? !editor.exactSeed.trim()
        ? text(`请输入范围为 ${seedRange} 的种子编号。`, `Enter a seed number in the range ${seedRange}.`, `請輸入範圍為 ${seedRange} 的種子編號。`)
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

  function resetResults() {
    setRows(null);
    setLastSearchMode(null);
    setError(null);
    setEquipped(null);
    setClipboardResult(null);
  }

  function updateSelection(patch: Partial<FinderSelection>) {
    if (patch.mode && patch.mode !== editor.mode) {
      setModOpen(false);
      setBrowseAllMods(false);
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
    updateSelection({
      mode: 'exact',
      jewelKey: detected.jewelKey,
      conqueror: detected.conqueror,
      socket: detected.socketNodeId,
      ...(socketChanged ? { scope: nextSocketChoice?.scope ?? 'allocated', selectedNodes: null } : {}),
      exactSeed: String(detected.seed),
      overrides: restoredOverrides,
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

  function closeModOptions() {
    modInputRef.current?.focus();
    setModOpen(false);
    setBrowseAllMods(false);
  }

  function handleDialogKey(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      if (showModList) closeModOptions();
      else props.onClose();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusable = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
      'button:enabled, input:enabled, select:enabled, a[href], summary',
    )).filter(element => element.getClientRects().length > 0);
    const first = focusable[0];
    const last = focusable.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  }

  function cancelSearch() {
    const request = searchRef.current;
    searchRef.current = null;
    request?.abort();
    setBusy(false);
  }

  async function search() {
    if (!ready || socket === undefined || searchRef.current || searchGuidance || !guard.allowed) return;
    const request = new AbortController();
    searchRef.current = request;
    setSelection(editor);
    resetResults();
    setModOpen(false);
    setBrowseAllMods(false);
    setBusy(true);
    try {
      const exactMode = mode === 'exact';
      const matches = await searchPoe2TimelessJewelsInWorker(build, {
        jewelKey,
        conqueror,
        socketNodeId: socket,
        scope: editor.scope,
        selectedNodeIds: editor.selectedNodes ?? undefined,
        desiredMods: exactMode ? [] : desired,
        minTotalWeight: exactMode ? 0 : guard.effectiveMinTotalWeight,
        exactSeed: exactMode ? Number(editor.exactSeed) : undefined,
        desecratedOverrideNames: overrideIds,
        requireDesecratedOverrideOnTarget: exactMode ? false : requireOverride,
      }, locale, request.signal, 30_000);
      if (!request.signal.aborted) {
        setLastSearchMode(mode);
        setRows(matches);
      }
    } catch (reason) {
      if (!request.signal.aborted) setError(reason instanceof TimelessTimeoutError ? 'timeout' : 'search');
    } finally {
      if (searchRef.current === request && !request.signal.aborted) {
        searchRef.current = null;
        setBusy(false);
      }
    }
  }

  function equip(seed: number) {
    if (!ready || socket === undefined || !equipConqueror) return;
    setError(null);
    setEquipped(null);
    try {
      const item = createPoe2TimelessJewelItem({
        jewelKey, seed, conqueror: equipConqueror.id, desecratedOverrideNames: overrideIds, dataset,
      });
      transformBuild(current => equipPoe2TimelessFinderItem(current, socket, item, dataset));
      setEquipped({ seed, conqueror: equipConqueror.name });
    } catch {
      setError('equip');
    }
  }

  const tradeOptions = { jewelKey, conqueror, realm: tradeRealm, league: tradeLeague, status: tradeStatus };
  const batchSeeds = rows?.slice(0, batchSize).map(row => row.seed) ?? [];
  const batchTrade = batchSeeds.length ? buildPoe2TimelessTradeQueryJson({ ...tradeOptions, seeds: batchSeeds }) : null;
  const searchError = error === 'timeout'
    ? text('种子搜索超时，请缩小搜索范围或切换到「查指定种子」后重试。', 'Seed search timed out. Narrow the search or switch to Inspect Exact Seed and try again.', '種子搜尋逾時，請縮小搜尋範圍或切換到「查詢指定種子」後重試。')
    : error === 'search'
      ? text('种子搜索失败，请重试。', 'Seed search failed. Try again.', '種子搜尋失敗，請重試。')
      : text('无法镶嵌珠宝，请检查所选插槽。', 'Could not socket the jewel. Check the selected socket.', '無法鑲嵌珠寶，請檢查所選插槽。');
  const allocatedLabel = text('已分配', 'Allocated', '已配置');
  const desecratedLabel = text('渎灵覆盖', 'Desecrated Override', '瀆靈覆蓋');
  const matchedBadgeLabel = text('命中目标', 'Target Hit', '命中目標');
  const modifierSearchLabel = text('按属性或名称搜索全部大点效果', 'Search all notable effects by stat or name', '依屬性或名稱搜尋全部大點效果');
  const equipLabel = text('镶嵌', 'Equip', '鑲嵌');
  const desiredIdSet = useMemo(() => new Set(desired.map(entry => entry.passiveId)), [desired]);

  const tradeBar = supported && <div className="min-w-0 space-y-2 rounded-[var(--radius)] border border-[var(--line)] bg-[var(--paper)]/75 p-2.5">
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <span className="text-xs font-semibold text-[var(--accent)]">{text('官方市集', 'Official Trade2', '官方市集')}</span>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={text('市集服务器', 'Trade Realm', '市集伺服器')}>
        {(['tencent', 'intl'] as const).map(realm => <button key={realm} type="button" className={`${toggle} px-2 py-1 text-xs`}
          aria-pressed={tradeRealm === realm} data-testid={`poe2-timeless-trade-realm-${realm}`} onClick={() => {
            if (realm === tradeRealm) return;
            setTradeRealm(realm);
            setTradeStatus(getDefaultTradeStatus(realm));
          }}>
          {realm === 'tencent' ? text('国服市集', 'Tencent CN', '國服市集') : text('国际服市集', 'International', '國際服市集')}
        </button>)}
      </div>
      <label className="inline-flex min-w-0 items-center gap-1.5 text-xs text-[var(--muted)]">
        <span className="shrink-0">{text('赛季', 'League', '賽季')}</span>
        <select className="pob-input min-w-0 max-w-full px-2 py-1 text-xs"
          data-testid="poe2-timeless-trade-league" value={tradeLeague}
          onChange={event => setTradeLeague(event.target.value as Poe2TimelessTradeLeague)}>
          <option value="current">{text('当前赛季', 'Current League', '當前賽季')}</option>
          <option value="standard">{text('永久区', 'Standard', '標準模式')}</option>
        </select>
      </label>
      <label className="inline-flex min-w-0 items-center gap-1.5 text-xs text-[var(--muted)]">
        <span className="shrink-0">{text('卖家状态', 'Status', '賣家狀態')}</span>
        <select className="pob-input min-w-0 max-w-full px-2 py-1 text-xs"
          data-testid="poe2-timeless-trade-status" value={tradeRealm === 'tencent' ? 'securable' : tradeStatus}
          onChange={event => setTradeStatus(tradeRealm === 'tencent' ? 'securable' : (event.target.value as Poe2TimelessTradeStatus))}>
          {tradeRealm === 'tencent' ? (
            <option value="securable">{text('立即购买（国服仅支持）', 'Instant Buyout (CN only)', '立即購買（國服僅支援）')}</option>
          ) : (
            <>
              <option value="securable">{text('立即购买', 'Instant Buyout', '立即購買')}</option>
              <option value="online">{text('在线', 'Online', '線上')}</option>
              <option value="any">{text('全部', 'Any', '全部')}</option>
            </>
          )}
        </select>
      </label>
      {batchTrade && <div className="flex flex-wrap items-center gap-1.5 sm:ml-auto">
        <a className={`${tradeLink} px-2.5 py-1 text-xs`} data-testid="poe2-timeless-trade-batch-btn"
          href={batchTrade.tradeUrl} target="_blank" rel="noopener noreferrer">
          {batchTrade.includedSeedCount === 1
            ? text('市集直查此种子', 'Trade This Seed', '市集直查此種子')
            : text(`市集打包查前 ${batchTrade.includedSeedCount} 颗种子`, `Trade Top ${batchTrade.includedSeedCount} Seeds`, `市集打包查前 ${batchTrade.includedSeedCount} 顆種子`)}
        </a>
        <button type="button" className={`${button} px-2 py-1 text-xs`} data-testid="poe2-timeless-copy-json-btn" onClick={async () => {
          try {
            await navigator.clipboard.writeText(batchTrade.queryJson);
            setClipboardResult({ json: batchTrade.queryJson, copied: true });
          } catch {
            setClipboardResult({ json: batchTrade.queryJson, copied: false });
          }
        }}>{text('复制查询 JSON', 'Copy Query JSON', '複製查詢 JSON')}</button>
      </div>}
    </div>
    {batchTrade && clipboardResult?.json === batchTrade.queryJson && <p role="status" className="text-xs text-[var(--muted)]">
      {clipboardResult.copied ? text('已复制查询。', 'Query copied.', '已複製查詢。')
        : text('无法访问剪贴板。', 'Could not access the clipboard.', '無法存取剪貼簿。')}
    </p>}
    {batchTrade && tradeRealm === 'tencent' && batchTrade.truncated && <p className="text-xs text-[var(--accent)]">
      {text(`国服市集链接限长 ${POE2_TENCENT_TRADE_URL_MAX_LEN} 字符，已包含前 ${batchTrade.includedSeedCount}/${batchSeeds.length} 个种子。`,
        `Tencent CN limits links to ${POE2_TENCENT_TRADE_URL_MAX_LEN} characters. This link includes the first ${batchTrade.includedSeedCount} of ${batchSeeds.length} seeds.`,
        `國服市集連結限長 ${POE2_TENCENT_TRADE_URL_MAX_LEN} 字元，已包含前 ${batchTrade.includedSeedCount}/${batchSeeds.length} 個種子。`)}
    </p>}
  </div>;

  return <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-2 backdrop-blur-[2px] sm:p-4"
    onClick={event => { if (event.target === event.currentTarget) props.onClose(); }}>
    <section role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={subtitleId}
      data-testid="poe2-timeless-finder-modal" onKeyDown={handleDialogKey}
      className="relative max-h-[95dvh] w-full min-w-0 max-w-5xl overflow-y-auto overscroll-contain rounded-[var(--corner)] border border-[var(--hair)] bg-[var(--plate)] p-3 text-[var(--ink)] shadow-[0_24px_64px_rgba(0,0,0,0.75)] [overflow-wrap:anywhere] sm:p-5">
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-[1.5px] opacity-75" style={{ background: 'var(--stripe)' }} />

      <header className="mb-3.5 flex min-w-0 items-start justify-between gap-3 border-b border-[var(--line)] pb-3">
        <div className="min-w-0">
          <h2 id={titleId} className="text-lg font-semibold text-[var(--lit)] sm:text-xl" style={{ fontFamily: 'var(--font-display)' }}>
            {text('PoE 2 永恒珠宝种子查找', 'PoE 2 Timeless Jewel Finder', 'PoE 2 永恆珠寶種子搜尋')}
          </h2>
          <p id={subtitleId} className="mt-1 text-sm text-[var(--muted)]">
            {text(
              '按你想要的核心天赋效果全量反查最佳种子，或输入市集看到的种子号立即预览转化效果。',
              'Find top 1.0 seeds from desired notable effects, or inspect any exact seed to preview all notable conversions.',
              '依你想要的核心天賦效果全量反查最佳種子，或輸入市集看到的種子編號立即預覽轉化效果。',
            )}
          </p>
        </div>
        <button ref={closeRef} type="button" className={button} data-testid="poe2-timeless-finder-close" onClick={props.onClose}
          aria-label={text('关闭', 'Close', '關閉')}><X size={18} aria-hidden="true" /></button>
      </header>

      {!dataset && <p role={loadError ? 'alert' : 'status'} className={loadError ? warning : 'text-sm text-[var(--muted)]'}>
        {loadError
          ? text('无法加载永恒珠宝数据。请关闭后重新打开查找器。', 'Could not load Timeless Jewel data. Close and reopen the finder to retry.', '無法載入永恆珠寶資料。請關閉後重新開啟搜尋器。')
          : text('正在加载永恒珠宝数据…', 'Loading Timeless Jewel data…', '正在載入永恆珠寶資料…')}
      </p>}
      {dataset && !supported && <p role="status" className={warning} data-testid="poe2-timeless-unsupported-tree">
        {text('实时种子搜索需要 PoE 2 1.0 天赋树。当前构筑使用的天赋树版本不支持此功能。', 'Live seed search requires the PoE 2 1.0 passive tree. This build uses an unsupported tree version.', '即時種子搜尋需要 PoE 2 1.0 天賦樹。目前構築使用的天賦樹版本不支援此功能。')}
      </p>}
      {supported && socket === undefined && <p role="status" className={warning}>
        {text('当前构筑没有可用的永恒珠宝插槽。', 'This build has no available Timeless Jewel sockets.', '目前構築沒有可用的永恆珠寶插槽。')}
      </p>}

      {dataset && <fieldset disabled={!supported || busy} className="m-0 min-w-0 max-w-full space-y-3 border-0 p-0">
        {/* Top Mode Switcher: Search by Effects vs Inspect Exact Seed */}
        <div className="grid min-w-0 gap-2 sm:grid-cols-2" role="group" aria-label={text('查找模式', 'Finder Mode', '搜尋模式')}>
          <button type="button" data-testid="poe2-timeless-mode-effects" aria-pressed={mode === 'effects'}
            className="min-w-0 rounded-[var(--radius)] border border-[var(--line)] bg-[var(--field)] p-2.5 text-left transition hover:border-[var(--hair)] hover:bg-[var(--high)] aria-pressed:border-[var(--accent)] aria-pressed:bg-[var(--fade)] aria-pressed:shadow-[inset_0_1px_0_rgba(255,228,185,0.14)]"
            onClick={() => updateSelection({ mode: 'effects' })}>
            <div className="flex items-center gap-1.5 text-sm font-semibold text-[var(--lit)]">
              <Sparkles size={15} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
              <span>{text('按效果找种子', 'Search by Effects', '依效果搜尋種子')}</span>
            </div>
            <p className="mt-0.5 text-xs text-[var(--muted)]">
              {text(
                '勾选你想要的属性效果，全量扫描该孔位全部种子并计算真实收益',
                'Pick desired notable effects to scan every seed for this socket and rank live impact',
                '勾選你想要的屬性效果，全量掃描該孔位全部種子並計算即時收益',
              )}
            </p>
          </button>
          <button type="button" data-testid="poe2-timeless-mode-exact" aria-pressed={mode === 'exact'}
            className="min-w-0 rounded-[var(--radius)] border border-[var(--line)] bg-[var(--field)] p-2.5 text-left transition hover:border-[var(--hair)] hover:bg-[var(--high)] aria-pressed:border-[var(--accent)] aria-pressed:bg-[var(--fade)] aria-pressed:shadow-[inset_0_1px_0_rgba(255,228,185,0.14)]"
            onClick={() => updateSelection({ mode: 'exact' })}>
            <div className="flex items-center gap-1.5 text-sm font-semibold text-[var(--lit)]">
              <Search size={15} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
              <span>{text('查指定种子', 'Inspect Exact Seed', '查詢指定種子')}</span>
            </div>
            <p className="mt-0.5 text-xs text-[var(--muted)]">
              {text(
                '输入市集或攻略中的种子编号，直接预览范围内全部转化与面板变化',
                'Enter a specific seed number from trade or a guide to inspect every notable conversion',
                '輸入市集或攻略中的種子編號，直接預覽範圍內全部轉化與面板變化',
              )}
            </p>
          </button>
        </div>

        {mode === 'effects' && detected && detectedJewelInfo && <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-[var(--radius)] border border-[var(--hair)] bg-[var(--glaze)] px-3 py-2 text-xs text-[var(--ink)]">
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
        </div>}

        {mode === 'exact' && props.initialExactSeed !== undefined && <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-[var(--radius)] border border-[var(--hair)] bg-[var(--fade)] px-3 py-2 text-xs text-[var(--lit)]">
          <span>
            {text(
              `已带入种子 #${props.initialExactSeed}，可直接查看转化或镶嵌；想按属性找更好的种子请切到「按效果找种子」。`,
              `Loaded seed #${props.initialExactSeed} to inspect or equip. Switch to Search by Effects to scan all seeds.`,
              `已帶入種子 #${props.initialExactSeed}，可直接查看轉化或鑲嵌；想依屬性找更好的種子請切到「依效果搜尋種子」。`,
            )}
          </span>
          <button type="button" className={`${button} px-2 py-1 text-xs`} data-testid="poe2-timeless-switch-to-effects-btn"
            onClick={() => updateSelection({ mode: 'effects' })}>
            {text('按效果找其他种子', 'Search Other Seeds by Effects', '依效果找其他種子')}
          </button>
        </div>}

        {/* Step 1: Jewel, Conqueror, Socket & Tree Node Scope */}
        <section className={panel}>
          <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
            <h3 className={heading}>{text('步骤 1 · 选择珠宝与插槽范围', 'Step 1 · Jewel & Socket Area', '步驟 1 · 選擇珠寶與插槽範圍')}</h3>
            <span className="text-xs text-[var(--muted)]">
              {text('同一颗种子插在不同珠宝孔，转化结果完全不同', 'The same seed gives different notables in each socket', '同一顆種子插在不同珠寶孔，轉化結果完全不同')}
            </span>
          </div>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="min-w-0 space-y-1 text-sm text-[var(--muted)]">{text('永恒珠宝', 'Timeless Jewel', '永恆珠寶')}
              <select className={control} data-testid="poe2-timeless-jewel-select" value={jewelKey} onChange={event => {
                updateSelection({ jewelKey: event.target.value as Poe2TimelessFinderJewelId, conqueror: 'any', exactSeed: '', overrides: ['', ''], requireOverride: false });
                setDesired([]);
                setMinimum(0);
                setQuery('');
                setModOpen(false);
                setBrowseAllMods(false);
              }}>
                {jewels.map(entry => <option key={entry.id} value={entry.id}>{entry.name} ({entry.minSeed}–{entry.maxSeed})</option>)}
              </select>
            </label>
            <label className="min-w-0 space-y-1 text-sm text-[var(--muted)]">{text('征服者', 'Conqueror', '征服者')}
              <select className={control} data-testid="poe2-timeless-conqueror-select" value={conqueror}
                onChange={event => updateSelection({ conqueror: event.target.value })}>
                <option value="any">{text('任意征服者', 'Any Conqueror', '任意征服者')}</option>
                {jewel?.conquerors.map(entry => <option key={entry.id} value={entry.id}>{entry.name} — {entry.keystoneName}</option>)}
              </select>
            </label>
            <label className="min-w-0 space-y-1 text-sm text-[var(--muted)] sm:col-span-2 lg:col-span-1">{text('珠宝插槽', 'Jewel Socket', '珠寶插槽')}
              <select className={control} data-testid="poe2-timeless-socket-select" value={socket ?? ''}
                onChange={event => {
                  const next = choosePoe2TimelessFinderSocket(sockets, Number(event.target.value));
                  if (next) updateSelection({ socket: next.socketNodeId, scope: next.scope, selectedNodes: null });
                }}>
                {socket === undefined && <option value="">{text('无可用插槽', 'No available sockets', '無可用插槽')}</option>}
                {sockets.map(entry => <option key={entry.nodeId} value={entry.nodeId}>{entry.label}</option>)}
              </select>
            </label>
          </div>
          {conquerorInfo && <div className="flex min-w-0 items-start gap-2.5 rounded-[var(--radius)] border border-[var(--hair)] bg-[var(--glaze)] px-3 py-2 text-sm" data-testid="poe2-timeless-keystone-preview">
            <TimelessPassiveIcon sprites={sprites} iconKey={conquerorInfo.icon} size={36} highlight onSheetReady={notifySpriteReadyRef.current} />
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-[var(--lit)]">{conquerorInfo.keystoneName}</p>
              {conquerorInfo.stats.map((line, index) => <p key={index} className="text-xs leading-relaxed text-[var(--ink)]/90">{line}</p>)}
            </div>
          </div>}
          <div className="space-y-1.5">
            <p className="text-xs text-[var(--muted)]">
              {text('统计哪些树上核心天赋位置（决定只看已点亮大点，还是看整个大圈内所有大点）：', 'Tree notable positions in radius to evaluate:', '統計哪些樹上核心天賦位置（決定只看已點亮大點，還是看整個大圈內所有大點）：')}
            </p>
            <div className="flex min-w-0 flex-wrap gap-2">
              <button type="button" className={toggle} data-testid="poe2-timeless-scope-allocated"
                aria-pressed={editor.scope === 'allocated' && editor.selectedNodes === null}
                onClick={() => updateSelection({ scope: 'allocated', selectedNodes: null })}>
                {text('仅已分配核心天赋', 'Allocated Notables', '僅已配置核心天賦')}
              </button>
              <button type="button" className={toggle} data-testid="poe2-timeless-scope-all"
                aria-pressed={editor.scope === 'all_in_radius' && editor.selectedNodes === null}
                onClick={() => updateSelection({ scope: 'all_in_radius', selectedNodes: null })}>
                {text('范围内全部核心天赋', 'All Notables in Radius', '範圍內全部核心天賦')}
              </button>
              <button type="button" className={button} data-testid="poe2-timeless-node-filter-toggle"
                aria-expanded={nodeFilterOpen} disabled={notables.length === 0} onClick={() => setNodeFilterOpen(!nodeFilterOpen)}>
                {text('自选树上节点', 'Pick Tree Notables', '自選樹上節點')} ({targetNodes.length}/{notables.length})
              </button>
            </div>
          </div>
          {nodeFilterOpen && notables.length > 0 && <div className="space-y-2 rounded-[var(--radius)] border border-[var(--line)] bg-[var(--paper)]/70 p-2.5">
            <div className="flex min-w-0 flex-wrap gap-2">
              <button type="button" className={button} onClick={() => updateSelection({ scope: 'all_in_radius', selectedNodes: null })}>
                {text('全选', 'Select All', '全選')}
              </button>
              <button type="button" className={button} onClick={() => updateSelection({ scope: 'allocated', selectedNodes: null })}>
                {text('选择已分配', 'Select Allocated', '選擇已配置')}
              </button>
              <button type="button" className={button} onClick={() => updateSelection({ selectedNodes: [] })}>
                {text('清空选择', 'Clear Selection', '清空選擇')}
              </button>
            </div>
            <div className="grid max-h-44 min-w-0 gap-x-4 gap-y-1 overflow-y-auto overscroll-contain sm:grid-cols-2">
              {notables.map(node => {
                const checked = targetNodes.includes(node.nodeId);
                return <label className="flex min-w-0 items-start gap-2 py-1 text-sm" key={node.nodeId}>
                  <input className="mt-1 shrink-0 accent-[var(--gold)]" type="checkbox" checked={checked}
                    data-testid={`poe2-timeless-node-checkbox-${node.nodeId}`}
                    onChange={() => updateSelection({ selectedNodes: checked
                      ? targetNodes.filter(id => id !== node.nodeId) : [...targetNodes, node.nodeId] })} />
                  <span>{node.name} {node.allocated && <span className="text-xs text-[var(--accent)]">[{allocatedLabel}]</span>}</span>
                </label>;
              })}
            </div>
          </div>}
        </section>

        {/* Undying Hate Desecrated Overrides (optional in both modes) */}
        {jewelKey === 'undyingHate' && <section className={panel}>
          <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
            <h3 className={heading}>{text('不朽之恨 · 渎灵覆盖（可选）', 'Undying Hate · Desecrated Overrides (Optional)', '不朽恨意 · 瀆靈覆蓋（選填）')}</h3>
            <span className="text-xs text-[var(--muted)]">
              {text('最多选 2 条「一个被征服的核心天赋变为 X」词缀', 'Pick up to 2 desecrated notable override lines', '最多選 2 條「一個被征服的核心天賦變為 X」詞綴')}
            </span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {([0, 1] as const).map(index => {
              const selectedOverride = overrideOptions.find(option => option.id === editor.overrides[index]);
              return <label className="min-w-0 space-y-1 text-sm text-[var(--muted)]" key={index}>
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
                {selectedOverride && <span className="mt-1 flex items-start gap-2 rounded-[var(--small)] border border-[var(--line)] bg-[var(--paper)]/70 p-1.5 text-xs text-[var(--ink)]/90">
                  <TimelessPassiveIcon sprites={sprites} iconKey={selectedOverride.icon} size={24} onSheetReady={notifySpriteReadyRef.current} />
                  <span className="min-w-0 flex-1 space-y-0.5">
                    {selectedOverride.statLines.map((line, i) => <span className="block leading-snug" key={i}>{line}</span>)}
                  </span>
                </span>}
              </label>;
            })}
          </div>
          {mode === 'effects' && <label className="flex items-start gap-2 text-sm text-[var(--ink)]">
            <input type="checkbox" className="mt-1 shrink-0 accent-[var(--gold)]" data-testid="poe2-timeless-override-require-target"
              checked={requireOverride} disabled={overrideIds.length === 0}
              onChange={event => updateSelection({ requireOverride: event.target.checked })} />
            {text(
              '要求选中的渎灵覆盖必须落在「步骤 1 选定的树上节点」中',
              'Require each desecrated override to land on a selected tree notable in Step 1',
              '要求選中的瀆靈覆蓋必須落在「步驟 1 選定的樹上節點」中',
            )}
          </label>}
          <p className="text-xs text-[var(--muted)]" data-testid="poe2-timeless-override-trade-note">
            {text('官方市集支持种子和征服者筛选，暂未提供渎灵覆盖筛选。买到基础珠宝后可自行渎灵。', 'Official Trade2 filters by seed and conqueror. Desecrated override filters are unavailable. You can desecrate the base jewel after buying it.', '官方市集支援種子和征服者篩選，目前未提供瀆靈覆蓋篩選。買到基礎珠寶後可自行瀆靈。')}
          </p>
        </section>}

        {/* Step 2 (Mode A): Pick Desired Notable Effects (with full stats & official game icons!) */}
        {mode === 'effects' && <section className={panel}>
          <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
            <h3 className={heading}>{text('步骤 2 · 选择你想要变出的大点效果', 'Step 2 · Choose Desired Notable Effects', '步驟 2 · 選擇你想要變出的大點效果')}</h3>
            <span className="text-xs text-[var(--muted)]">
              {text(
                `点击下方带属性的效果卡片，或按属性搜索全部 ${mods.length} 个大点`,
                `Click effect cards below or search all ${mods.length} notables by stat`,
                `點擊下方帶屬性的效果卡片，或依屬性搜尋全部 ${mods.length} 個大點`,
              )}
            </span>
          </div>

          {presets.length > 0 && <div className="space-y-1.5">
            <p className="text-xs font-medium text-[var(--accent)]">{text('热门效果快捷选择（点击勾选 / 取消）', 'Popular Effects (click to toggle)', '熱門效果快捷選擇（點擊勾選 / 取消）')}</p>
            <div className="grid min-w-0 gap-2 sm:grid-cols-2 lg:grid-cols-3" role="group"
              aria-label={text('热门预设', 'Popular Presets', '熱門預設')}>
              {presets.map(mod => {
                const selected = desiredIdSet.has(mod.id);
                return <button key={mod.id} type="button"
                  aria-pressed={selected}
                  data-testid={`poe2-timeless-preset-${mod.id}`}
                  onClick={() => toggleMod(mod.id)}
                  className="flex min-w-0 items-start gap-2.5 rounded-[var(--radius)] border border-[var(--line)] bg-[var(--field)] p-2.5 text-left transition hover:border-[var(--hair)] hover:bg-[var(--high)] aria-pressed:border-[var(--accent)] aria-pressed:bg-[var(--fade)]">
                  <TimelessPassiveIcon sprites={sprites} iconKey={mod.icon} size={32} highlight={selected} onSheetReady={notifySpriteReadyRef.current} />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex w-full min-w-0 items-center justify-between gap-2">
                      <span className={`text-sm font-semibold ${selected ? 'text-[var(--lit)]' : 'text-[var(--ink)]'}`}>{mod.displayName}</span>
                      {selected && <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-[var(--accent)]/20 px-1.5 py-0.5 text-[11px] font-semibold text-[var(--lit)]">
                        <Check size={12} aria-hidden="true" />
                        {text('已选', 'Added', '已選')}
                      </span>}
                    </div>
                    <div className="w-full space-y-0.5 text-xs leading-snug text-[var(--muted)]">
                      {mod.statLines.map((line, index) => <p key={index}>{line}</p>)}
                    </div>
                  </div>
                </button>;
              })}
            </div>
          </div>}

          <div ref={modSearchRef} className="min-w-0 space-y-2"
            onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setModOpen(false); }}>
            <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
              <label className="block min-w-0 space-y-1 text-sm text-[var(--muted)]">{modifierSearchLabel}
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
              <button type="button" className={`${toggle} inline-flex items-center justify-center gap-1.5 py-2`}
                data-testid="poe2-timeless-browse-all-mods-btn" aria-pressed={browseAllMods}
                onClick={() => { setBrowseAllMods(!browseAllMods); setModOpen(false); }}>
                <span>{browseAllMods
                  ? text('收起全部效果', 'Hide All Effects', '收起全部效果')
                  : text(`浏览全部效果 (${mods.length})`, `Browse All Effects (${mods.length})`, `瀏覽全部效果 (${mods.length})`)}</span>
                {browseAllMods ? <ChevronUp size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}
              </button>
            </div>
            {showModList && <div id={modOptionsId}
              className="grid max-h-64 min-w-0 gap-1.5 overflow-y-auto overscroll-contain rounded-[var(--radius)] border border-[var(--f-edge)] bg-[var(--paper)] p-2 sm:grid-cols-2"
              role="group" aria-label={modifierSearchLabel}>
              {filteredMods.map(mod => {
                const selected = desiredIdSet.has(mod.id);
                return <button type="button" key={mod.id}
                  className="flex w-full min-w-0 items-start gap-2 rounded-[var(--small)] border border-[var(--line)] bg-[var(--plate)]/75 px-2.5 py-2 text-left text-sm transition hover:border-[var(--hair)] hover:bg-[var(--high)] aria-pressed:border-[var(--accent)] aria-pressed:bg-[var(--fade)]"
                  data-testid={`poe2-timeless-mod-option-${mod.id}`} aria-pressed={selected}
                  onClick={() => {
                    toggleMod(mod.id);
                    if (!browseAllMods) {
                      setQuery('');
                      closeModOptions();
                    }
                  }}>
                  <TimelessPassiveIcon sprites={sprites} iconKey={mod.icon} size={28} highlight={selected} onSheetReady={notifySpriteReadyRef.current} />
                  <span className="min-w-0 flex-1">
                    <span className="flex w-full items-center justify-between gap-2 font-medium text-[var(--lit)]">
                      <span>{mod.displayName}</span>
                      {selected && <Check size={14} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />}
                    </span>
                    {mod.statLines.map((line, index) => <span key={index} className="block text-xs leading-snug text-[var(--muted)]">{line}</span>)}
                  </span>
                </button>;
              })}
              {!filteredMods.length && <p className="col-span-full px-2 py-1 text-sm text-[var(--muted)]">{text('未找到匹配的大点效果。', 'No matching notable effects found.', '找不到符合的大點效果。')}</p>}
            </div>}
          </div>

          {desired.length > 0 && <div className="space-y-2 rounded-[var(--radius)] border border-[var(--hair)]/70 bg-[var(--paper)]/70 p-2.5">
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
                const showRowWeights = advancedOpen || mod.weight !== 1 || mod.minCount > 0;
                return <div key={mod.passiveId} data-testid={`poe2-timeless-selected-mod-${mod.passiveId}`}
                  className="flex min-w-0 flex-col gap-2 rounded-[var(--radius)] border border-[var(--line)] bg-[var(--plate)] p-2.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 flex-1 items-start gap-2.5">
                    <TimelessPassiveIcon sprites={sprites} iconKey={modInfo?.icon} size={30} highlight onSheetReady={notifySpriteReadyRef.current} />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p className="text-sm font-semibold text-[var(--lit)]">{modInfo?.displayName ?? mod.passiveId}</p>
                      {modInfo?.statLines.map((line, i) => <p key={i} className="text-xs leading-snug text-[var(--muted)]">{line}</p>)}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-end gap-2">
                    {showRowWeights && <>
                      <label className="w-20 min-w-0 text-xs text-[var(--muted)]">{text('权重', 'Weight', '權重')}
                        <input type="number" step="any" value={mod.weight} className={`${control} py-1`}
                          data-testid={`poe2-timeless-weight-${mod.passiveId}`} onChange={event => {
                            const weight = event.target.valueAsNumber;
                            updateDesired(desired.map(entry => entry === mod ? { ...entry, weight: Number.isFinite(weight) ? weight : 0 } : entry));
                          }} />
                      </label>
                      <label className="w-24 min-w-0 text-xs text-[var(--muted)]">{text('最少数量', 'Min Count', '最少數量')}
                        <input type="number" min={0} step={1} value={mod.minCount} className={`${control} py-1`}
                          data-testid={`poe2-timeless-mincount-${mod.passiveId}`} onChange={event => {
                            const minCount = Math.max(0, Math.trunc(event.target.valueAsNumber || 0));
                            updateDesired(desired.map(entry => entry === mod ? { ...entry, minCount } : entry));
                          }} />
                      </label>
                    </>}
                    <button type="button" className={button} onClick={() => toggleMod(mod.passiveId)}>{text('移除', 'Remove', '移除')}</button>
                  </div>
                </div>;
              })}
            </div>
          </div>}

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
            {advancedOpen && <div className="grid min-w-0 gap-3 rounded-[var(--radius)] border border-[var(--line)] bg-[var(--paper)]/70 p-2.5 sm:grid-cols-2">
              <label className="min-w-0 space-y-1 text-xs text-[var(--ink)]">{text('最低总分（默认 0；要求总分 ≥ 该值）', 'Min Total Score (default 0; requires score ≥ value)', '最低總分（預設 0；要求總分 ≥ 該值）')}
                <input type="number" min={0} step="any" className={control} data-testid="poe2-timeless-min-score"
                  value={minimum} onChange={event => {
                    setMinimum(Math.max(0, event.target.valueAsNumber || 0));
                    resetResults();
                  }} />
              </label>
              <p className="self-end text-xs leading-relaxed text-[var(--muted)]">
                {text(
                  '总分 = 各已选效果命中次数 × 对应权重。一般保持默认权重 1 即可，想优先保底某个大点再调高权重或填「最少数量」。',
                  'Total score = sum of (hits × weight). Keep default weight 1 for quick search, or raise weight / min count to prioritize specific notables.',
                  '總分 = 各已選效果命中次數 × 對應權重。一般保持預設權重 1 即可，想優先保底某個大點再調高權重或填「最少數量」。',
                )}
              </p>
            </div>}
          </div>
        </section>}

        {/* Step 2 (Mode B): Inspect / Equip Specific Exact Seed */}
        {mode === 'exact' && <section className={panel}>
          <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
            <h3 className={heading}>{text('步骤 2 · 输入要查询的种子编号', 'Step 2 · Enter Seed Number to Inspect', '步驟 2 · 輸入要查詢的種子編號')}</h3>
            <span className="text-xs text-[var(--muted)]">
              {text(`合法范围：${seedRange}`, `Valid range: ${seedRange}`, `合法範圍：${seedRange}`)}
            </span>
          </div>
          <div className="grid min-w-0 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
            <label className="min-w-0 space-y-1 text-sm text-[var(--muted)]">{text('精确种子编号', 'Exact Seed Number', '精確種子編號')}
              <input type="text" inputMode="numeric" className={control} placeholder={seedRange}
                data-testid="poe2-timeless-exact-seed" value={editor.exactSeed}
                onChange={event => updateSelection({ exactSeed: event.target.value })} />
            </label>
            <button type="button" className={`${button} py-2`} data-testid="poe2-timeless-apply-seed-btn"
              disabled={!ready || !canApply} onClick={() => equip(Number(editor.exactSeed))}>
              {text('直接镶嵌此种子', 'Apply Exact Seed', '直接鑲嵌此種子')}
            </button>
          </div>
          {validExactSeed && conqueror === 'any' && <p className="text-xs text-[var(--accent)]">
            {text(
              '当前征服者为「任意征服者」：可直接点击下方按钮预览该种子效果；如需「直接镶嵌此种子」，请先在步骤 1 选择具体征服者。',
              'Conqueror is set to Any: you can inspect this seed below, or pick a specific conqueror in Step 1 to equip it directly.',
              '目前征服者為「任意征服者」：可直接點擊下方按鈕預覽該種子效果；如需「直接鑲嵌此種子」，請先在步驟 1 選擇具體征服者。',
            )}
          </p>}
        </section>}
      </fieldset>}

      {/* Primary Action & Feedback */}
      <div className="mt-3 space-y-2">
        {eviction && <p className={warning} role="status" data-testid="poe2-timeless-historic-conflict">{eviction.message}</p>}
        {searchGuidance && <p className={warning} role="status" data-testid="poe2-timeless-search-guidance">{searchGuidance}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <button ref={searchButtonRef} type="button" data-testid="poe2-timeless-search-btn"
            className="pob-primary inline-flex max-w-full items-center gap-2 px-4 py-2 text-sm"
            disabled={!ready || busy || Boolean(searchGuidance)} onClick={search}>
            <Search size={16} className="shrink-0" aria-hidden="true" />
            {mode === 'exact'
              ? text('查看此种子转化效果', 'Inspect This Seed', '查看此種子轉化效果')
              : text(`按效果搜索种子（全扫 ${totalSeedCount} 颗）`, `Search Seeds (${totalSeedCount} total)`, `依效果搜尋種子（全掃 ${totalSeedCount} 顆）`)}
          </button>
          {busy && <>
            <p role="status" className="text-sm text-[var(--accent)]">{text('正在实时扫描种子…', 'Scanning seeds…', '正在即時掃描種子…')}</p>
            <button ref={cancelButtonRef} type="button" className={button} data-testid="poe2-timeless-cancel-btn" onClick={cancelSearch}>
              {text('取消', 'Cancel', '取消')}
            </button>
          </>}
        </div>
        {error && <p role="alert" className="text-sm text-[var(--error)]">{searchError}</p>}
        {equipped && <p role="status" className="text-sm text-emerald-300">
          {text(`已镶嵌种子 ${equipped.seed}（${equipped.conqueror}）。`, `Equipped seed ${equipped.seed} (${equipped.conqueror}).`, `已鑲嵌種子 ${equipped.seed}（${equipped.conqueror}）。`)}
        </p>}
      </div>

      {/* Compact Trade2 Controls before results arrive */}
      {!rows && supported && <div className="mt-3">{tradeBar}</div>}

      {/* Search Results (directly below action bar with integrated Trade2 toolbar) */}
      {rows?.length === 0 && <div className="mt-3 space-y-2">
        <p role="status" className="text-sm text-[var(--muted)]">
          {text('没有符合条件的种子。可以尝试切换为「范围内全部核心天赋」或放宽筛选条件。', 'No seeds match these filters. Try switching to All Notables in Radius or relaxing filters.', '沒有符合條件的種子。可以嘗試切換為「範圍內全部核心天賦」或放寬篩選條件。')}
        </p>
        {tradeBar}
      </div>}

      {rows && rows.length > 0 && <section ref={resultsSectionRef} className={`mt-4 ${panel}`}>
        <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
          <h3 className={heading} aria-live="polite">
            {lastSearchMode === 'exact'
              ? text(`种子 #${rows[0]!.seed} 转化详情`, `Seed #${rows[0]!.seed} Conversion Preview`, `種子 #${rows[0]!.seed} 轉化詳情`)
              : text(`搜索结果（共 ${rows.length} 颗）`, `Search Results (${rows.length})`, `搜尋結果（共 ${rows.length} 顆）`)}
          </h3>
          {conqueror === 'any' && equipConqueror && <p className="text-xs text-[var(--muted)]">
            {text(`选择任意征服者时，镶嵌和构筑预览使用${equipConqueror.name}。`, `Equip and build previews use ${equipConqueror.name} when Any Conqueror is selected.`, `選擇任意征服者時，鑲嵌和構築預覽使用${equipConqueror.name}。`)}
          </p>}
        </div>

        {tradeBar}

        <table className="block w-full min-w-0 table-fixed text-left text-sm sm:table" role="table"
          aria-label={text('搜索结果', 'Search Results', '搜尋結果')}>
          <thead className="sr-only text-[var(--muted)] sm:not-sr-only sm:table-header-group">
            <tr>
              <th scope="col" className="w-32 px-2 pb-2">{text('种子', 'Seed', '種子')}</th>
              <th scope="col" className="px-2 pb-2">{text('命中效果与构筑变化', 'Matched Effects & Build Impact', '命中效果與構築變化')}</th>
              <th scope="col" className="w-36 px-2 pb-2">{text('操作', 'Actions', '操作')}</th>
            </tr>
          </thead>
          <tbody className="block min-w-0 divide-y divide-[var(--line)] sm:table-row-group" role="rowgroup">
            {rows.map((match, index) => {
              const singleTrade = buildPoe2TimelessTradeQueryJson({ ...tradeOptions, seeds: [match.seed] });
              const summaryPills = summarizePoe2TimelessMatchedEffects(
                match,
                mods,
                lastSearchMode === 'exact' ? [] : desired.map(entry => entry.passiveId),
              );
              const visibleSummary = summaryPills.slice(0, 5);
              const extraSummaryCount = Math.max(0, summaryPills.length - visibleSummary.length);
              return <tr className="block min-w-0 space-y-2 py-3 sm:table-row sm:space-y-0 sm:py-0" role="row"
                key={match.seed} data-testid={`poe2-timeless-result-${match.seed}`}>
                <td className="block min-w-0 align-top sm:table-cell sm:p-2" role="cell">
                  <p className="text-base font-semibold tabular-nums text-[var(--lit)]">#{match.seed}</p>
                  {lastSearchMode !== 'exact' && <>
                    <p className="text-[var(--ink)]">{text('分数', 'Score', '分數')} {match.totalScore.toLocaleString(locale)}</p>
                    <p className="text-[var(--muted)]">{text('命中', 'Matches', '命中')} {match.totalMatchedNotables}</p>
                  </>}
                </td>
                <td className="block min-w-0 space-y-2 align-top sm:table-cell sm:p-2" role="cell">
                  {visibleSummary.length > 0 && <div className="flex flex-wrap gap-1.5" data-testid={`poe2-timeless-matched-summary-${match.seed}`}>
                    {visibleSummary.map(pill => <span key={pill.passiveId} title={pill.statLines.join('；')}
                      className={`inline-flex max-w-full items-center gap-1.5 rounded-[var(--small)] px-2 py-0.5 text-xs font-medium ${
                        pill.requested
                          ? 'border border-[var(--hair)] bg-[var(--fade)] text-[var(--lit)]'
                          : 'border border-[var(--line)] bg-[var(--high)] text-[var(--ink)]'
                      }`}>
                      <TimelessPassiveIcon sprites={sprites} iconKey={pill.icon} size={16} highlight={pill.requested} />
                      <span>{pill.displayName}</span>
                      <span className="tabular-nums text-[var(--accent)]">×{pill.count}</span>
                    </span>)}
                    {extraSummaryCount > 0 && <span className="rounded-[var(--small)] border border-[var(--line)] bg-[var(--high)] px-2 py-0.5 text-xs text-[var(--muted)]">
                      +{extraSummaryCount}
                    </span>}
                  </div>}
                  {index < 5 && match.impact && <ImpactBadge locale={locale} seed={match.seed} impact={match.impact} />}
                  {match.desecratedOverrideHits?.map(hit => <div key={hit.slot}
                    className="inline-flex w-fit max-w-full items-center gap-1.5 rounded-[var(--small)] border border-[var(--hair)] bg-[var(--glaze)] px-2 py-1 text-xs text-[var(--lit)]">
                    <TimelessPassiveIcon sprites={sprites} iconKey={hit.icon} size={18} highlight />
                    <span>
                      [{desecratedLabel}] {hit.targetNodeName} → {hit.overrideName}
                      {hit.allocated && ` [${allocatedLabel}]`}
                      {' · '}{hit.inTargetScope ? text('属于目标', 'In Target Scope', '屬於目標') : text('不属于目标', 'Outside Target Scope', '不屬於目標')}
                    </span>
                  </div>)}
                  {match.notableChanges.length > 0 && <details open={rows.length === 1}>
                    <summary className="cursor-pointer text-[var(--accent)] hover:text-[var(--lit)]">
                      {text('查看核心天赋变化', 'View Notable Changes', '查看核心天賦變化')} ({match.notableChanges.length})
                    </summary>
                    <ul className="mt-2 max-h-56 space-y-2 overflow-y-auto overscroll-contain">
                      {match.notableChanges.map(change => {
                        const isTargetHit = Boolean(change.matchedPassiveId) || (lastSearchMode === 'exact' && desiredIdSet.has(change.passiveId));
                        const iconKey = change.icon ?? modById.get(change.passiveId)?.icon;
                        return <li key={change.nodeId}
                          className={`flex items-start gap-2.5 rounded-[var(--radius)] border p-2 ${
                            change.source === 'desecrated_override'
                              ? 'border-[var(--accent)]/60 bg-[var(--fade)]'
                              : isTargetHit
                                ? 'border-[var(--hair)] bg-[var(--glaze)]'
                                : 'border-[var(--line)] bg-[var(--paper)]/75'
                          }`}>
                          <TimelessPassiveIcon sprites={sprites} iconKey={iconKey} size={28} highlight={isTargetHit || change.source === 'desecrated_override'} />
                          <div className="min-w-0 flex-1">
                            <p className="font-medium text-[var(--lit)]">
                              {change.nodeName} → {change.replacementName}
                              {isTargetHit && <span className="ml-1.5 rounded bg-[var(--accent)]/20 px-1.5 py-0.5 text-[11px] text-[var(--lit)]">{matchedBadgeLabel}</span>}
                              {change.allocated && ` [${allocatedLabel}]`}
                              {change.source === 'desecrated_override' && ` [${desecratedLabel}]`}
                            </p>
                            {change.stats.map((line, i) => <p className="text-xs text-[var(--muted)]" key={i}>{line}</p>)}
                          </div>
                        </li>;
                      })}
                    </ul>
                  </details>}
                </td>
                <td className="block min-w-0 align-top sm:table-cell sm:p-2" role="cell">
                  <div className="flex flex-wrap gap-2">
                    <a className={tradeLink} data-testid={`poe2-timeless-trade-single-${match.seed}`}
                      href={singleTrade.tradeUrl} target="_blank" rel="noopener noreferrer">{text('前往市集', 'Trade2', '前往市集')}</a>
                    <button type="button" className={button} disabled={!ready} data-testid={`poe2-timeless-equip-${match.seed}`}
                      onClick={() => equip(match.seed)}>{equipLabel}</button>
                  </div>
                </td>
              </tr>;
            })}
          </tbody>
        </table>
      </section>}
    </section>
  </div>;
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
  return <div data-testid={`poe2-timeless-impact-${seed}`} className="flex flex-wrap gap-1.5 rounded-[var(--small)] border border-[var(--line)] bg-[var(--paper)]/85 p-1.5 text-xs">
    {stats.map(([name, value, unit]) => <span key={name}
      className={value > 0 ? 'text-emerald-300' : value < 0 ? 'text-rose-300' : 'text-[var(--muted)]'}>
      {name} {format.format(value)}{unit}
    </span>)}
  </div>;
}

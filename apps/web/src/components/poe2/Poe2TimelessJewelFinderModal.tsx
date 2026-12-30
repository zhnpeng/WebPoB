import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Search, X } from 'lucide-react';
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
} from '../../utils/poe2/poe2TimelessFinderHelpers';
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
  jewelKey: Poe2TimelessFinderJewelId;
  conqueror: string;
  socket: number | undefined;
  scope: Scope;
  selectedNodes: number[] | null;
  exactSeed: string;
  overrides: [string, string];
  requireOverride: boolean;
}

const control = 'w-full min-w-0 max-w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 disabled:opacity-50';
const button = 'max-w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-sm hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50';
const toggle = `${button} aria-pressed:border-violet-400/60 aria-pressed:bg-violet-500/15 aria-pressed:text-violet-100`;
const panel = 'min-w-0 space-y-3 rounded-lg border border-slate-800 bg-slate-900/50 p-3';
const heading = 'font-semibold text-slate-100';
const warning = 'rounded-md border border-amber-500/40 bg-amber-950/30 p-2.5 text-sm text-amber-200';
const accentButton = 'max-w-full rounded-md border border-violet-400/50 bg-violet-500/20 px-3 py-2 text-sm font-semibold text-violet-100 hover:bg-violet-500/30 disabled:cursor-not-allowed disabled:opacity-50';
const tradeLink = 'inline-flex max-w-full rounded-md border border-sky-500/40 bg-sky-950/50 px-2.5 py-1.5 text-sm text-sky-100 hover:bg-sky-900/70';
const batchSize = 10;

const optionKey = (value: string) => toSimplifiedZh(value.trim()).toLowerCase();

export function Poe2TimelessJewelFinderModal(props: Poe2TimelessJewelFinderModalProps) {
  const { build, locale, transformBuild } = useWebPobStore();
  const text = (cn: string, en: string, tw: string) => uiText(locale, cn, en, tw);
  const titleId = useId();
  const subtitleId = useId();
  const modOptionsId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const wasSearching = useRef(false);
  const searchRef = useRef<AbortController | null>(null);
  const modSearchRef = useRef<HTMLDivElement>(null);
  const modInputRef = useRef<HTMLInputElement>(null);
  const [dataset, setDataset] = useState<TimelessJewelDataset | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [selection, setSelection] = useState<FinderSelection | null>(null);
  const [desired, setDesired] = useState<DesiredMod[]>([]);
  const [minimum, setMinimum] = useState(0);
  const [nodeFilterOpen, setNodeFilterOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [modOpen, setModOpen] = useState(false);
  const [rows, setRows] = useState<Poe2TimelessLiveMatch[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SearchError | null>(null);
  const [equipped, setEquipped] = useState<{ seed: number; conqueror: string } | null>(null);
  const [tradeRealm, setTradeRealm] = useState<Poe2TimelessTradeRealm>(locale === 'zh-CN' ? 'tencent' : 'intl');
  const [tradeLeague, setTradeLeague] = useState<Poe2TimelessTradeLeague>('current');
  const [tradeStatus, setTradeStatus] = useState<Poe2TimelessTradeStatus>(getDefaultTradeStatus(tradeRealm));
  const [clipboardResult, setClipboardResult] = useState<{ json: string; copied: boolean } | null>(null);

  useEffect(() => {
    let active = true;
    void loadOfficialTimelessJewels('poe2', '/data').then(data => {
      if (active) {
        setDataset(data);
        setLoadError(!data);
      }
    }).catch(() => { if (active) setLoadError(true); });
    const previousFocus = document.activeElement;
    closeRef.current?.focus();
    return () => {
      active = false;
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
  const overrideOptions = useMemo(() => tree && supported && jewelKey === 'undyingHate'
    ? listPoe2DesecratedOverrideOptions(locale, tree.version, dataset) : [], [tree, supported, jewelKey, locale, dataset]);
  const requestedConqueror = selection?.conqueror ?? props.initialConqueror ?? detected?.conqueror ?? 'any';
  const conquerorInfo = jewel?.conquerors.find(entry => entry.id.toLowerCase() === requestedConqueror.toLowerCase());
  const conqueror = conquerorInfo?.id ?? 'any';
  const initialOverrideIds = useMemo(() => {
    const ids = (props.initialDesecratedOverrides ?? detected?.desecratedOverrideNames ?? []).flatMap(name => {
      const option = overrideOptions.find(entry => [entry.id, entry.nameEn, entry.nameZh, entry.nameZhTw]
        .some(value => optionKey(value) === optionKey(name)));
      return option ? [option.id] : [];
    });
    return [...new Set(ids)];
  }, [props.initialDesecratedOverrides, detected, overrideOptions]);
  const editor: FinderSelection = selection ?? {
    jewelKey,
    conqueror,
    socket: initialSocket?.socketNodeId,
    scope: initialSocket?.scope ?? 'allocated',
    selectedNodes: null,
    exactSeed: String(props.initialExactSeed ?? detected?.seed ?? ''),
    overrides: [initialOverrideIds[0] ?? '', initialOverrideIds[1] ?? ''],
    requireOverride: false,
  };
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
  const presets = useMemo(() => tree && supported ? getPopularPoe2TimelessModPresets(jewelKey, locale, tree.version, dataset) : [],
    [tree, supported, jewelKey, locale, dataset]);
  const filteredMods = modOpen ? filterPoe2TimelessMods(mods, query) : [];
  const overrideIds = jewelKey === 'undyingHate' ? editor.overrides.filter(Boolean) : [];
  const requireOverride = editor.requireOverride && overrideIds.length > 0;
  const validExactSeed = canApplyExactPoe2TimelessSeed(jewel, jewel?.conquerors[0]?.id ?? '', editor.exactSeed);
  const canApply = canApplyExactPoe2TimelessSeed(jewel, conqueror, editor.exactSeed);
  const guard = evaluatePoe2TimelessSearchGuard({
    jewelKey, desired, minimum, exactSeed: editor.exactSeed,
    desecratedOverrideNames: overrideIds, requireDesecratedOverrideOnTarget: requireOverride,
  });
  const ready = Boolean(supported && jewel && socket !== undefined);
  const seedRange = jewel ? `${jewel.minSeed}–${jewel.maxSeed}` : '';
  const searchGuidance = !ready ? '' : targetNodes.length === 0
    ? text('请选择至少一个目标核心天赋。', 'Select at least one target notable.', '請選擇至少一個目標核心天賦。')
    : editor.exactSeed.trim() && !validExactSeed
      ? text(`请输入范围为 ${seedRange} 的整数种子。`, `Enter a whole-number seed in the range ${seedRange}.`, `請輸入範圍為 ${seedRange} 的整數種子。`)
      : guard.allowed ? '' : guard.reason === 'missing_desired_mods'
        ? jewelKey === 'undyingHate'
          ? text('添加一个目标词缀、输入精确种子，或要求渎灵覆盖命中目标。', 'Add a target modifier, enter an exact seed, or require a desecrated override on a target.', '新增一個目標詞綴、輸入精確種子，或要求瀆靈覆蓋命中目標。')
          : text('添加一个目标词缀或输入精确种子。', 'Add a target modifier or enter an exact seed.', '新增一個目標詞綴或輸入精確種子。')
        : text('最低总分大于零时，至少需要一个正权重词缀。', 'A positive minimum score requires at least one positively weighted modifier.', '最低總分大於零時，至少需要一個正權重詞綴。');
  const equipConqueror = conquerorInfo ?? jewel?.conquerors[0];
  const eviction = useMemo(() => {
    if (!tree || !jewel || !equipConqueror || socket === undefined || build.config?.rawInputs?.ignoreJewelLimits ||
      !Object.keys(build.tree.socketedJewels ?? {}).some(id => Number(id) !== socket)) return null;
    const item = createPoe2TimelessJewelItem({ jewelKey: jewel.id, conqueror: equipConqueror.id, seed: jewel.minSeed, dataset });
    return describeJewelEvictionConflict(build, tree, socket, item, locale);
  }, [build, tree, jewel, equipConqueror, socket, locale, dataset]);

  function resetResults() {
    setRows(null);
    setError(null);
    setEquipped(null);
    setClipboardResult(null);
  }

  function updateSelection(patch: Partial<FinderSelection>) {
    setSelection({ ...editor, ...patch });
    resetResults();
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
  }

  function handleDialogKey(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      if (modOpen) closeModOptions();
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
    setBusy(true);
    try {
      const matches = await searchPoe2TimelessJewelsInWorker(build, {
        jewelKey, conqueror, socketNodeId: socket, scope: editor.scope,
        selectedNodeIds: editor.selectedNodes ?? undefined,
        desiredMods: desired, minTotalWeight: guard.effectiveMinTotalWeight,
        exactSeed: editor.exactSeed.trim() ? Number(editor.exactSeed) : undefined,
        desecratedOverrideNames: overrideIds,
        requireDesecratedOverrideOnTarget: requireOverride,
      }, locale, request.signal, 30_000);
      if (!request.signal.aborted) setRows(matches);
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
    ? text('种子搜索超时，请缩小搜索范围或输入精确种子后重试。', 'Seed search timed out. Narrow the search or enter an exact seed and try again.', '種子搜尋逾時，請縮小搜尋範圍或輸入精確種子後重試。')
    : error === 'search'
      ? text('种子搜索失败，请重试。', 'Seed search failed. Try again.', '種子搜尋失敗，請重試。')
      : text('无法镶嵌珠宝，请检查所选插槽。', 'Could not socket the jewel. Check the selected socket.', '無法鑲嵌珠寶，請檢查所選插槽。');
  const allocatedLabel = text('已分配', 'Allocated', '已配置');
  const desecratedLabel = text('渎灵覆盖', 'Desecrated Override', '瀆靈覆蓋');
  const modifierSearchLabel = text('搜索核心天赋词缀', 'Search notable modifiers', '搜尋核心天賦詞綴');
  const equipLabel = text('镶嵌', 'Equip', '鑲嵌');

  return <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-2 sm:p-4"
    onClick={event => { if (event.target === event.currentTarget) props.onClose(); }}>
    <section role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={subtitleId}
      data-testid="poe2-timeless-finder-modal" onKeyDown={handleDialogKey}
      className="max-h-[95dvh] w-full min-w-0 max-w-5xl overflow-y-auto overscroll-contain rounded-xl border border-slate-700 bg-[#101421] p-3 text-slate-200 shadow-2xl [overflow-wrap:anywhere] sm:p-5">
      <header className="mb-4 flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={titleId} className="text-lg font-semibold text-violet-200 sm:text-xl">
            {text('PoE 2 永恒珠宝种子查找', 'PoE 2 Timeless Jewel Finder', 'PoE 2 永恆珠寶種子搜尋')}
          </h2>
          <p id={subtitleId} className="mt-1 text-sm text-slate-400">
            {text('实时扫描 1.0 种子，无需下载种子表。', 'Scan 1.0 seeds in real time with no seed table download.', '即時掃描 1.0 種子，無需下載種子表。')}
          </p>
        </div>
        <button ref={closeRef} type="button" className={button} data-testid="poe2-timeless-finder-close" onClick={props.onClose}
          aria-label={text('关闭', 'Close', '關閉')}><X size={18} aria-hidden="true" /></button>
      </header>
      {!dataset && <p role={loadError ? 'alert' : 'status'} className={loadError ? warning : 'text-sm text-slate-400'}>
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
        <section className={panel}>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="min-w-0 space-y-1 text-sm">{text('永恒珠宝', 'Timeless Jewel', '永恆珠寶')}
              <select className={control} data-testid="poe2-timeless-jewel-select" value={jewelKey} onChange={event => {
                updateSelection({ jewelKey: event.target.value as Poe2TimelessFinderJewelId, conqueror: 'any', exactSeed: '', overrides: ['', ''], requireOverride: false });
                setDesired([]);
                setQuery('');
                setModOpen(false);
              }}>
                {jewels.map(entry => <option key={entry.id} value={entry.id}>{entry.name} ({entry.minSeed}–{entry.maxSeed})</option>)}
              </select>
            </label>
            <label className="min-w-0 space-y-1 text-sm">{text('征服者', 'Conqueror', '征服者')}
              <select className={control} data-testid="poe2-timeless-conqueror-select" value={conqueror}
                onChange={event => updateSelection({ conqueror: event.target.value })}>
                <option value="any">{text('任意征服者', 'Any Conqueror', '任意征服者')}</option>
                {jewel?.conquerors.map(entry => <option key={entry.id} value={entry.id}>{entry.name} — {entry.keystoneName}</option>)}
              </select>
            </label>
            <label className="min-w-0 space-y-1 text-sm sm:col-span-2 lg:col-span-1">{text('珠宝插槽', 'Jewel Socket', '珠寶插槽')}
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
          {conquerorInfo && <div className="rounded-md bg-violet-950/40 px-3 py-2 text-sm" data-testid="poe2-timeless-keystone-preview">
            <p className="font-medium text-violet-200">{conquerorInfo.keystoneName}</p>
            {conquerorInfo.stats.map((line, index) => <p key={index} className="text-slate-300">{line}</p>)}
          </div>}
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
              {text('筛选范围内核心天赋', 'Filter Radius Notables', '篩選範圍內核心天賦')} ({targetNodes.length}/{notables.length})
            </button>
          </div>
          {nodeFilterOpen && notables.length > 0 && <div className="space-y-2 rounded-md border border-slate-800 bg-slate-950/50 p-2">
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
                  <input className="mt-1 shrink-0 accent-violet-400" type="checkbox" checked={checked}
                    data-testid={`poe2-timeless-node-checkbox-${node.nodeId}`}
                    onChange={() => updateSelection({ selectedNodes: checked
                      ? targetNodes.filter(id => id !== node.nodeId) : [...targetNodes, node.nodeId] })} />
                  <span>{node.name} {node.allocated && <span className="text-xs text-violet-300">[{allocatedLabel}]</span>}</span>
                </label>;
              })}
            </div>
          </div>}
        </section>

        {jewelKey === 'undyingHate' && <section className={panel}>
          <h3 className={heading}>{text('渎灵覆盖', 'Desecrated Overrides', '瀆靈覆蓋')}</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            {([0, 1] as const).map(index => <label className="min-w-0 space-y-1 text-sm" key={index}>
              {text(`覆盖 ${index + 1}`, `Override ${index + 1}`, `覆蓋 ${index + 1}`)}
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
              {overrideOptions.find(option => option.id === editor.overrides[index])?.statLines.map((line, i) =>
                <span className="block text-xs text-slate-400" key={i}>{line}</span>)}
            </label>)}
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1 shrink-0 accent-violet-400" data-testid="poe2-timeless-override-require-target"
              checked={requireOverride} disabled={overrideIds.length === 0}
              onChange={event => updateSelection({ requireOverride: event.target.checked })} />
            {text('要求每个渎灵覆盖命中目标核心天赋', 'Require each desecrated override to land on a target notable', '要求每個瀆靈覆蓋命中目標核心天賦')}
          </label>
          <p className="text-xs text-slate-400" data-testid="poe2-timeless-override-trade-note">
            {text('官方市集支持种子和征服者筛选，暂未提供渎灵覆盖筛选。买到基础珠宝后可自行渎灵。', 'Official Trade2 filters by seed and conqueror. Desecrated override filters are unavailable. You can desecrate the base jewel after buying it.', '官方市集支援種子和征服者篩選，目前未提供瀆靈覆蓋篩選。買到基礎珠寶後可自行瀆靈。')}
          </p>
        </section>}

        <section className={panel}>
          <h3 className={heading}>{text('目标核心天赋', 'Target Notables', '目標核心天賦')}</h3>
          {presets.length > 0 && <div className="flex flex-wrap gap-2" role="group"
            aria-label={text('热门预设', 'Popular Presets', '熱門預設')}>
            {presets.map(mod => <button key={mod.id} type="button" className={toggle}
              aria-pressed={desired.some(entry => entry.passiveId === mod.id)}
              data-testid={`poe2-timeless-preset-${mod.id}`} onClick={() => toggleMod(mod.id)}>{mod.displayName}</button>)}
          </div>}
          <div ref={modSearchRef} className="min-w-0 space-y-1"
            onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setModOpen(false); }}>
            <label className="block text-sm">{modifierSearchLabel}
              <input ref={modInputRef} type="text" className={control} data-testid="poe2-timeless-mod-search"
                autoComplete="off" value={query} aria-controls={modOpen ? modOptionsId : undefined}
                onFocus={() => setModOpen(true)} onClick={() => setModOpen(true)}
                onChange={event => { setQuery(event.target.value); setModOpen(true); }}
                onKeyDown={event => {
                  if (event.key === 'ArrowDown') {
                    event.preventDefault();
                    if (modOpen) modSearchRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
                    else setModOpen(true);
                  }
                }} />
            </label>
            {modOpen && <div id={modOptionsId} className="max-h-56 min-w-0 space-y-1 overflow-y-auto overscroll-contain rounded-md border border-slate-700 bg-slate-950 p-1"
              role="group" aria-label={modifierSearchLabel}>
              {filteredMods.map(mod => <button type="button" key={mod.id}
                className="block w-full min-w-0 rounded-md px-2 py-1.5 text-left text-sm hover:bg-slate-800 aria-pressed:bg-violet-950/60"
                data-testid={`poe2-timeless-mod-option-${mod.id}`} aria-pressed={desired.some(entry => entry.passiveId === mod.id)}
                onClick={() => { toggleMod(mod.id); setQuery(''); closeModOptions(); }}>
                <span className="block text-slate-100">{mod.displayName}</span>
                {mod.statLines.map((line, index) => <span key={index} className="block text-xs text-slate-400">{line}</span>)}
              </button>)}
              {!filteredMods.length && <p className="px-2 py-1 text-sm text-slate-400">{text('未找到词缀。', 'No modifiers found.', '找不到詞綴。')}</p>}
            </div>}
          </div>
          {desired.map(mod => {
            const label = mods.find(option => option.id === mod.passiveId)?.displayName;
            return <div key={mod.passiveId} className="grid min-w-0 grid-cols-2 items-end gap-2 rounded-md border border-slate-800 p-2 sm:grid-cols-[minmax(0,1fr)_6rem_7rem_auto]">
              <span className="col-span-2 self-center text-sm font-medium sm:col-span-1">{label}</span>
              <label className="min-w-0 text-xs text-slate-400">{text('权重', 'Weight', '權重')}
                <input type="number" step="any" value={mod.weight} className={control} onChange={event => {
                  const weight = event.target.valueAsNumber;
                  updateDesired(desired.map(entry => entry === mod ? { ...entry, weight: Number.isFinite(weight) ? weight : 0 } : entry));
                }} />
              </label>
              <label className="min-w-0 text-xs text-slate-400">{text('最少数量', 'Min Count', '最少數量')}
                <input type="number" min={0} step={1} value={mod.minCount} className={control} onChange={event => {
                  const minCount = Math.max(0, Math.trunc(event.target.valueAsNumber || 0));
                  updateDesired(desired.map(entry => entry === mod ? { ...entry, minCount } : entry));
                }} />
              </label>
              <button type="button" className={button} onClick={() => toggleMod(mod.passiveId)}>{text('移除', 'Remove', '移除')}</button>
            </div>;
          })}
          <div className="grid min-w-0 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
            <label className="min-w-0 text-sm">{text('最低总分', 'Min Total Score', '最低總分')}
              <input type="number" min={0} step="any" className={control} value={minimum} onChange={event => {
                setMinimum(Math.max(0, event.target.valueAsNumber || 0));
                resetResults();
              }} />
            </label>
            <label className="min-w-0 text-sm">{text('精确种子', 'Exact Seed', '精確種子')}
              <input type="text" inputMode="numeric" className={control} placeholder={seedRange}
                data-testid="poe2-timeless-exact-seed" value={editor.exactSeed}
                onChange={event => updateSelection({ exactSeed: event.target.value })} />
            </label>
            <button type="button" className={button} data-testid="poe2-timeless-apply-seed-btn"
              disabled={!ready || !canApply} onClick={() => equip(Number(editor.exactSeed))}>
              {text('应用精确种子', 'Apply Exact Seed', '套用精確種子')}
            </button>
          </div>
        </section>
      </fieldset>}

      <div className="mt-3 space-y-2">
        {eviction && <p className={warning} role="status" data-testid="poe2-timeless-historic-conflict">{eviction.message}</p>}
        {searchGuidance && <p className={warning} role="status" data-testid="poe2-timeless-search-guidance">{searchGuidance}</p>}
        {ready && !searchGuidance && guard.allowed && guard.overriddenMinimum !== undefined && <p className="text-sm text-sky-200">
          {text('未设置目标词缀时，精确种子搜索的最低总分为 0。', 'Without target modifiers, an exact-seed search uses a minimum score of 0.', '未設定目標詞綴時，精確種子搜尋的最低總分為 0。')}
        </p>}
        <div className="flex flex-wrap items-center gap-2">
          <button ref={searchButtonRef} type="button" data-testid="poe2-timeless-search-btn" className={`inline-flex items-center gap-2 ${accentButton}`}
            disabled={!ready || busy || Boolean(searchGuidance)} onClick={search}>
            <Search size={16} className="shrink-0" aria-hidden="true" />
            {text('搜索种子', 'Search Seeds', '搜尋種子')}
          </button>
          {busy && <>
            <p role="status" className="text-sm text-violet-200">{text('正在实时扫描种子…', 'Scanning seeds…', '正在即時掃描種子…')}</p>
            <button ref={cancelButtonRef} type="button" className={button} data-testid="poe2-timeless-cancel-btn" onClick={cancelSearch}>
              {text('取消', 'Cancel', '取消')}
            </button>
          </>}
        </div>
        {error && <p role="alert" className="text-sm text-rose-300">{searchError}</p>}
        {equipped && <p role="status" className="text-sm text-emerald-300">
          {text(`已镶嵌种子 ${equipped.seed}（${equipped.conqueror}）。`, `Equipped seed ${equipped.seed} (${equipped.conqueror}).`, `已鑲嵌種子 ${equipped.seed}（${equipped.conqueror}）。`)}
        </p>}
      </div>

      {supported && <section className={`mt-4 ${panel}`}>
        <h3 className={heading}>{text('官方市集', 'Official Trade2', '官方市集')}</h3>
        <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)] sm:items-end">
          <div className="flex flex-wrap gap-2" role="group" aria-label={text('市集服务器', 'Trade Realm', '市集伺服器')}>
            {(['tencent', 'intl'] as const).map(realm => <button key={realm} type="button" className={toggle}
              aria-pressed={tradeRealm === realm} data-testid={`poe2-timeless-trade-realm-${realm}`} onClick={() => {
                if (realm === tradeRealm) return;
                setTradeRealm(realm);
                setTradeStatus(getDefaultTradeStatus(realm));
              }}>
              {realm === 'tencent' ? text('国服市集', 'Tencent CN', '國服市集') : text('国际服市集', 'International', '國際服市集')}
            </button>)}
          </div>
          <label className="min-w-0 text-sm">{text('赛季', 'League', '賽季')}
            <select className={control} data-testid="poe2-timeless-trade-league" value={tradeLeague}
              onChange={event => setTradeLeague(event.target.value as Poe2TimelessTradeLeague)}>
              <option value="current">{text('当前赛季', 'Current League', '當前賽季')}</option>
              <option value="standard">{text('永久区', 'Standard', '標準模式')}</option>
            </select>
          </label>
          <label className="min-w-0 text-sm">{text('卖家状态', 'Seller Status', '賣家狀態')}
            <select className={control} data-testid="poe2-timeless-trade-status" value={tradeRealm === 'tencent' ? 'securable' : tradeStatus}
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
        </div>
        {batchTrade && <>
          <div className="flex flex-wrap gap-2">
            <a className={tradeLink} data-testid="poe2-timeless-trade-batch-btn" href={batchTrade.tradeUrl} target="_blank" rel="noopener noreferrer">
              {text(`搜寻排名靠前的种子（${batchTrade.includedSeedCount} 个）`, `Trade Top Seeds (${batchTrade.includedSeedCount})`, `搜尋排名靠前的種子（${batchTrade.includedSeedCount} 個）`)}
            </a>
            <button type="button" className={button} data-testid="poe2-timeless-copy-json-btn" onClick={async () => {
              try {
                await navigator.clipboard.writeText(batchTrade.queryJson);
                setClipboardResult({ json: batchTrade.queryJson, copied: true });
              } catch {
                setClipboardResult({ json: batchTrade.queryJson, copied: false });
              }
            }}>{text('复制查询 JSON', 'Copy Query JSON', '複製查詢 JSON')}</button>
          </div>
          {clipboardResult?.json === batchTrade.queryJson && <p role="status" className="text-sm text-slate-300">
            {clipboardResult.copied ? text('已复制查询。', 'Query copied.', '已複製查詢。')
              : text('无法访问剪贴板。', 'Could not access the clipboard.', '無法存取剪貼簿。')}
          </p>}
          {tradeRealm === 'tencent' && batchTrade.truncated && <p className="text-sm text-amber-200">
            {text(`国服市集链接限长 ${POE2_TENCENT_TRADE_URL_MAX_LEN} 字符，已包含前 ${batchTrade.includedSeedCount}/${batchSeeds.length} 个种子。`,
              `Tencent CN limits links to ${POE2_TENCENT_TRADE_URL_MAX_LEN} characters. This link includes the first ${batchTrade.includedSeedCount} of ${batchSeeds.length} seeds.`,
              `國服市集連結限長 ${POE2_TENCENT_TRADE_URL_MAX_LEN} 字元，已包含前 ${batchTrade.includedSeedCount}/${batchSeeds.length} 個種子。`)}
          </p>}
        </>}
      </section>}

      {rows?.length === 0 && <p role="status" className="mt-3 text-sm text-slate-300">
        {text('没有符合条件的种子。', 'No seeds match these filters.', '沒有符合條件的種子。')}
      </p>}
      {rows && rows.length > 0 && <section className={`mt-4 ${panel}`}>
        <h3 className={heading} aria-live="polite">{text(`搜索结果（${rows.length}）`, `Search Results (${rows.length})`, `搜尋結果（${rows.length}）`)}</h3>
        {conqueror === 'any' && equipConqueror && <p className="text-sm text-slate-400">
          {text(`选择任意征服者时，镶嵌和构筑预览使用${equipConqueror.name}。`, `Equip and build previews use ${equipConqueror.name} when Any Conqueror is selected.`, `選擇任意征服者時，鑲嵌和構築預覽使用${equipConqueror.name}。`)}
        </p>}
        <table className="block w-full min-w-0 table-fixed text-left text-sm sm:table" role="table"
          aria-label={text('搜索结果', 'Search Results', '搜尋結果')}>
          <thead className="sr-only text-slate-400 sm:not-sr-only sm:table-header-group">
            <tr>
              <th scope="col" className="w-32 px-2 pb-2">{text('种子', 'Seed', '種子')}</th>
              <th scope="col" className="px-2 pb-2">{text('核心天赋与构筑变化', 'Notables and Build Impact', '核心天賦與構築變化')}</th>
              <th scope="col" className="w-32 px-2 pb-2">{text('操作', 'Actions', '操作')}</th>
            </tr>
          </thead>
          <tbody className="block min-w-0 divide-y divide-slate-700 sm:table-row-group" role="rowgroup">
            {rows.map((match, index) => {
              const singleTrade = buildPoe2TimelessTradeQueryJson({ ...tradeOptions, seeds: [match.seed] });
              return <tr className="block min-w-0 space-y-2 py-3 sm:table-row sm:space-y-0 sm:py-0" role="row"
                key={match.seed} data-testid={`poe2-timeless-result-${match.seed}`}>
                <td className="block min-w-0 align-top sm:table-cell sm:p-2" role="cell">
                  <p className="text-base font-semibold tabular-nums text-violet-200">#{match.seed}</p>
                  <p>{text('分数', 'Score', '分數')} {match.totalScore.toLocaleString(locale)}</p>
                  <p className="text-slate-400">{text('命中', 'Matches', '命中')} {match.totalMatchedNotables}</p>
                </td>
                <td className="block min-w-0 space-y-2 align-top sm:table-cell sm:p-2" role="cell">
                  {index < 5 && match.impact && <ImpactBadge locale={locale} seed={match.seed} impact={match.impact} />}
                  {match.desecratedOverrideHits?.map(hit => <div key={hit.slot}
                    className="w-fit max-w-full rounded-md bg-amber-950/50 px-2 py-1 text-xs text-amber-200">
                    [{desecratedLabel}] {hit.targetNodeName} → {hit.overrideName}
                    {hit.allocated && ` [${allocatedLabel}]`}
                    {' · '}{hit.inTargetScope ? text('属于目标', 'In Target Scope', '屬於目標') : text('不属于目标', 'Outside Target Scope', '不屬於目標')}
                  </div>)}
                  {match.notableChanges.length > 0 && <details>
                    <summary className="cursor-pointer text-violet-200">
                      {text('查看核心天赋变化', 'View Notable Changes', '查看核心天賦變化')} ({match.notableChanges.length})
                    </summary>
                    <ul className="mt-2 max-h-52 space-y-2 overflow-y-auto overscroll-contain">
                      {match.notableChanges.map(change => <li key={change.nodeId} className="rounded-md bg-slate-950/60 p-2">
                        <p>{change.nodeName} → {change.replacementName}
                          {change.allocated && ` [${allocatedLabel}]`}
                          {change.source === 'desecrated_override' && ` [${desecratedLabel}]`}
                        </p>
                        {change.stats.map((line, i) => <p className="text-xs text-slate-400" key={i}>{line}</p>)}
                      </li>)}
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
  return <div data-testid={`poe2-timeless-impact-${seed}`} className="flex flex-wrap gap-1 rounded-md bg-slate-950/80 p-1.5 text-xs">
    {stats.map(([name, value, unit]) => <span key={name}
      className={value > 0 ? 'text-emerald-300' : value < 0 ? 'text-rose-300' : 'text-slate-300'}>
      {name} {format.format(value)}{unit}
    </span>)}
  </div>;
}

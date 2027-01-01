import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Plus, Search, X } from 'lucide-react';
import { getTreeForGame, loadOfficialTimelessJewels, loadTimelessLutBuffer, TimelessTimeoutError } from '@webpob/data';
import { buildTimelessJewelItemText, buildTimelessTradeQueryJson, getPopularTimelessModPresets,
  listSearchableTimelessMods, listTimelessFinderJewels, listTimelessJewelSockets,
  resolveTimelessJewelLutFiles, listMilitantFaithDevotionMods, listZorathAscendancyNotables,
  type TimelessFinderJewelId, type TimelessFinderSocket } from '@webpob/calc';
import { parseItemText } from '@webpob/codec';
import { t, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../../store/useWebPobStore';
import { getDefaultTradeStatus } from '../../utils/itemDisplayName';
import { filterTimelessTargetMods, getTimelessModSubtitle } from '../../utils/poe1/timelessModSearch';
import { computeJewelSocketPointCost, isPoe1InvalidHistoricJewelSocket } from '../../utils/itemBuildTransition';
import { findJewelSocketNearestLandmark, formatJewelSocketLandmarkLabel } from '../../utils/jewelSocketDiscovery';
import { savePoe1TimelessSessionDraft } from '../../utils/jewelWorkshopSession';
import {
  canApplyExactTimelessSeed, detectEquippedTimelessJewel, equipTimelessFinderItem,
  evaluateTimelessSearchGuard, hasSmallPassiveTimelessChanges, isTimelessSmallNodeMod, resolveTimelessFinderState,
} from '../../utils/poe1/timelessFinderGuards';
import {
  computeThreadOfHopeOverlapNotables,
  detectEquippedThreadOfHope,
  formatThreadOfHopeRingSizeLabel,
  listOverlappingThreadOfHopeSockets,
  listTimelessRadiusNotables,
  pickOverlappingThreadOfHopeRingSize,
  resolveTimelessTargetNodeIds,
  resolveTimelessWorkerFilterArgs,
  type TimelessNodeFilterMode,
} from '../../utils/poe1/timelessThreadOfHope';
import {
  POE1_THREAD_OF_HOPE_RING_SIZES,
  type Poe1ThreadOfHopeRingSize,
} from '../../utils/jewelRadius';
import { prewarmTimelessSearchWorker, searchTimelessJewelsInWorker } from '../../workers/calcWorkerClient';
import type { TimelessLiveMatch } from '../../workers/calc.worker';

export { equipTimelessFinderItem } from '../../utils/poe1/timelessFinderGuards';

const LEGACY_CONQUEROR_NAMES: Readonly<Record<string, readonly [string, string]>> = {
  zerphi: ['泽菲', '澤菲'],
  kiloava: ['奇洛瓦', '奇洛瓦'],
  deshret: ['德虚瑞特', '德虛瑞特'],
  venarius: ['维纳留斯', '維納留斯'],
  chitus: ['切特斯', '切特斯'],
  olroth: ['奥尔罗斯', '歐羅什'],
  caspiro: ['卡斯皮罗', '卡斯皮羅'],
  medved: ['梅德伟', '梅德偉'],
  vorana: ['沃拉娜', '沃拉娜'],
};

function localizeLegacyConqueror(name: string, locale: 'en' | 'zh-CN' | 'zh-TW'): string {
  if (!name || locale === 'en') return name;
  const entry = LEGACY_CONQUEROR_NAMES[name.trim().toLowerCase()];
  if (entry) return locale === 'zh-TW' ? entry[1] : entry[0];
  return name;
}

export function chooseTimelessFinderSocket(sockets: readonly TimelessFinderSocket[], requested?: number) {
  const selected = sockets.find(entry => entry.nodeId === requested) ?? [...sockets].sort((a, b) =>
    Number(b.allocated) - Number(a.allocated) || b.allocatedNotableCount - a.allocatedNotableCount)[0];
  return selected ? { socketNodeId: selected.nodeId, scope: selected.allocatedNotableCount > 0 ? 'allocated' as const : 'all_in_radius' as const } : null;
}

export function TimelessJewelFinderModal({ socketNodeId, onClose }: { socketNodeId?: number; onClose: () => void }) {
  const { build, locale, transformBuild } = useWebPobStore();
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<boolean | "timeout">(false);
  const [busy, setBusy] = useState(false);
  const [jewelKey, setJewelKey] = useState<TimelessFinderJewelId>('lethalPride');
  const [socket, setSocket] = useState(0);
  const [conqueror, setConqueror] = useState('');
  const [devotionVariant1, setDevotionVariant1] = useState(1);
  const [devotionVariant2, setDevotionVariant2] = useState(1);
  const [requiredAscendancy, setRequiredAscendancy] = useState('');
  const [scope, setScope] = useState<'allocated' | 'all_in_radius'>('allocated');
  const [filterMode, setFilterMode] = useState<TimelessNodeFilterMode>('allocated');
  const [tohEnabled, setTohEnabled] = useState(false);
  const [tohSocketId, setTohSocketId] = useState<number>(0);
  const [tohRingSize, setTohRingSize] = useState<Poe1ThreadOfHopeRingSize>('Large');
  const [customSelectedNodeIds, setCustomSelectedNodeIds] = useState<number[] | null>(null);
  const [nodeFilterOpen, setNodeFilterOpen] = useState(false);
  const [desired, setDesired] = useState<Array<{ modId: number; weight: number; minCount: number }>>([]);
  const [filter, setFilter] = useState('');
  const [modDropdownOpen, setModDropdownOpen] = useState(false);
  const [activeModIndex, setActiveModIndex] = useState(0);
  const [minimum, setMinimum] = useState(0);
  const [exactSeed, setExactSeed] = useState('');
  const [rows, setRows] = useState<TimelessLiveMatch[]>([]);
  const [realm, setRealm] = useState<'intl' | 'tencent'>(locale === 'zh-CN' ? 'tencent' : 'intl');
  const [tradeLeague, setTradeLeague] = useState<'current' | 'standard'>('current');
  const [tradeStatus, setTradeStatus] = useState<'any' | 'securable' | 'online'>(
    getDefaultTradeStatus(locale === 'zh-CN' ? 'tencent' : 'intl'),
  );
  const [notice, setNotice] = useState('');
  const [searchGuidance, setSearchGuidance] = useState('');
  const [minimumOverrideNotice, setMinimumOverrideNotice] = useState('');
  const [legacyConqueror, setLegacyConqueror] = useState('');
  const [initialSynced, setInitialSynced] = useState(false);
  const userEditedRef = useRef(false);
  const generation = useRef(0);
  const searchController = useRef<AbortController | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const modSearchContainerRef = useRef<HTMLDivElement>(null);
  const modSearchInputRef = useRef<HTMLInputElement>(null);
  const modDropdownOpenRef = useRef(false);
  modDropdownOpenRef.current = modDropdownOpen;
  useEffect(() => prewarmTimelessSearchWorker('poe1', build.tree.treeVersion, locale), [build.tree.treeVersion, locale]);

  useEffect(() => {
    let alive = true;
    void loadOfficialTimelessJewels('poe1', '/data').then(data => {
      if (!data) throw new Error('metadata');
      if (alive) setReady(true);
    }).catch(() => { if (alive) setError(true); });
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (modDropdownOpenRef.current) {
          setModDropdownOpen(false);
          return;
        }
        onClose();
      }
      if (event.key === 'Tab') {
        const controls = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), summary') ?? [])
          .filter(element => element.getClientRects().length > 0);
        const first = controls[0], last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    const handleOutsideMouseDown = (event: MouseEvent) => {
      if (modDropdownOpenRef.current && modSearchContainerRef.current && !modSearchContainerRef.current.contains(event.target as Node)) {
        setModDropdownOpen(false);
      }
    };
    document.addEventListener('keydown', key);
    document.addEventListener('mousedown', handleOutsideMouseDown);
    return () => {
      alive = false;
      generation.current++;
      searchController.current?.abort();
      document.removeEventListener('keydown', key);
      document.removeEventListener('mousedown', handleOutsideMouseDown);
      previous?.focus();
    };
  }, [onClose]);
  const jewels = useMemo(() => ready ? listTimelessFinderJewels(locale) : [], [ready, locale]);
  const jewel = jewels.find(jewel => jewel.id === jewelKey);
  const tree = useMemo(
    () => (ready ? getTreeForGame('poe1', build.tree.treeVersion) : null),
    [ready, build.tree.treeVersion],
  );
  const allocatedSet = useMemo(() => new Set(build.tree.allocatedNodeIds), [build.tree.allocatedNodeIds]);
  const allSockets = useMemo(() => {
    if (!ready || !tree) return [];
    return listTimelessJewelSockets(tree, allocatedSet, build.tree.socketedJewels, locale).flatMap(entry => {
      if (isPoe1InvalidHistoricJewelSocket(entry.nodeId)) return [];
      const { points } = computeJewelSocketPointCost(build, entry.nodeId, tree);
      if (points === null) return [];
      const landmark = findJewelSocketNearestLandmark(tree, entry.nodeId, locale) ?? entry.nearbyKeystoneName;
      const label = formatJewelSocketLandmarkLabel(`#${entry.nodeId}`, landmark, locale);
      const cost = points ? ` · +${points} ${uiText(locale, '点', 'pts', '點')}` : '';
      return [{ ...entry, label: `${label}${cost} (${entry.totalNotableCount} ${t(locale, 'timeless.notables')})` }];
    });
  }, [ready, tree, allocatedSet, build, locale]);
  const sockets = useMemo(() => {
    if (!tree) return [];
    return allSockets.filter(entry => resolveTimelessJewelLutFiles({ jewelKey, socketNodeId: entry.nodeId, tree,
        classId: build.classId, allocatedNodeIds: build.tree.allocatedNodeIds }).length > 0);
  }, [allSockets, tree, build.tree.allocatedNodeIds, build.classId, jewelKey]);
  const lastSyncedSocketRef = useRef<number | null>(null);
  useEffect(() => {
    if (!ready || !tree) return;
    const firstSync = lastSyncedSocketRef.current === null;
    if (firstSync && socketNodeId && socketNodeId > 0 && !sockets.some(entry => entry.nodeId === socketNodeId)) {
      lastSyncedSocketRef.current = 0;
      setSocket(0);
      setInitialSynced(true);
      return;
    }
    if (lastSyncedSocketRef.current === 0 && !socket) return;
    const equipped = firstSync
      ? detectEquippedTimelessJewel(build, allSockets, socketNodeId, jewels)
      : null;
    const selected = chooseTimelessFinderSocket(sockets, equipped?.socketNodeId ?? (firstSync ? socketNodeId : socket));
    const targetId = equipped?.socketNodeId ?? selected?.socketNodeId;
    setInitialSynced(true);
    if (!targetId || lastSyncedSocketRef.current === targetId) return;

    const detected = equipped ?? detectEquippedTimelessJewel(build, allSockets, targetId, jewels);
    // Pre-fill exactSeed when opened on a specific socket or switching sockets, while keeping the
    // general toolbar finder's search filter clear so multi-seed table searches run unrestricted.
    const hydrateExactSeed = !detected || !firstSync || Boolean(socketNodeId && socketNodeId > 0);
    // Moving a pending search to an empty socket should keep the current inputs.
    const state = firstSync || detected
      ? resolveTimelessFinderState(targetId, detected, jewels, { hydrateExactSeed, buildId: build.id })
      : null;
    const supported = state && resolveTimelessJewelLutFiles({
      jewelKey: state.jewelKey, socketNodeId: targetId, tree,
      classId: build.classId, allocatedNodeIds: build.tree.allocatedNodeIds,
    }).length > 0;
    const target = supported ? chooseTimelessFinderSocket(allSockets, targetId) : selected;
    if (!target) return;
    userEditedRef.current = false;
    lastSyncedSocketRef.current = target.socketNodeId;
    setSocket(target.socketNodeId);
    setScope(target.scope);
    setFilterMode(target.scope);
    setCustomSelectedNodeIds(null);
    if (!detected) setLegacyConqueror('');
    if (state && supported) {
      setJewelKey(state.jewelKey);
      setConqueror(state.conqueror);
      setLegacyConqueror(state.legacyConqueror ?? '');
      setExactSeed(state.exactSeed);
      setDevotionVariant1(state.devotionVariant1 ?? 1);
      setDevotionVariant2(state.devotionVariant2 ?? 1);
      setRequiredAscendancy(state.requiredAscendancy ?? '');
      setDesired(state.desired);
      setMinimum(state.minimum);
      setFilter('');
      setModDropdownOpen(false);
    }
  }, [sockets, socket, ready, tree, build, allSockets, socketNodeId, jewels]);
  const radiusNotables = useMemo(
    () => (tree && socket ? listTimelessRadiusNotables(tree, socket, allocatedSet, locale) : []),
    [tree, socket, allocatedSet, locale],
  );
  const tohSockets = useMemo(
    () => (tree && socket ? listOverlappingThreadOfHopeSockets(build, tree, socket, tohRingSize, locale) : []),
    [build, tree, socket, tohRingSize, locale],
  );
  useEffect(() => {
    if (!tree || !socket) return;
    const equipped = detectEquippedThreadOfHope(build, tree, socket);
    if (equipped && equipped.overlapsTimeless) {
      setTohEnabled(true);
      setTohSocketId(equipped.socketNodeId);
      setTohRingSize(equipped.ringSize);
      setFilterMode('allocated_plus_toh');
      setCustomSelectedNodeIds(null);
      return;
    }
    setTohEnabled(false);
    setTohSocketId(prev => (tohSockets.some(s => s.nodeId === prev) ? prev : (tohSockets[0]?.nodeId ?? 0)));
    setCustomSelectedNodeIds(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree, socket]);
  useEffect(() => {
    if (!tohSockets.length) {
      if (tohSocketId !== 0) setTohSocketId(0);
      return;
    }
    if (!tohSockets.some(s => s.nodeId === tohSocketId)) {
      setTohSocketId(tohSockets[0]!.nodeId);
    }
  }, [tohSockets, tohSocketId]);
  const tohOverlapIds = useMemo(
    () =>
      tree && socket && tohEnabled && tohSocketId
        ? computeThreadOfHopeOverlapNotables(tree, socket, tohSocketId, tohRingSize)
        : [],
    [tree, socket, tohEnabled, tohSocketId, tohRingSize],
  );
  const tohOverlapSet = useMemo(() => new Set(tohOverlapIds), [tohOverlapIds]);
  const effectiveNodeIds = useMemo(
    () =>
      customSelectedNodeIds ??
      resolveTimelessTargetNodeIds(filterMode, radiusNotables, tohOverlapSet),
    [customSelectedNodeIds, filterMode, radiusNotables, tohOverlapSet],
  );
  const effectiveNodeIdSet = useMemo(() => new Set(effectiveNodeIds), [effectiveNodeIds]);
  const supportsCircularNodeFilter = jewelKey !== 'reclaimedMalevolence';
  const changesSmallPassives = hasSmallPassiveTimelessChanges(jewelKey);
  const workerFilterArgs = useMemo(
    () =>
      resolveTimelessWorkerFilterArgs({
        supportsCircularNodeFilter,
        filterMode,
        customSelectedNodeIds,
        fallbackScope: scope,
        effectiveNodeIds,
      }),
    [supportsCircularNodeFilter, filterMode, customSelectedNodeIds, scope, effectiveNodeIds],
  );
  const selectedConqueror = jewel?.conquerors.find(entry => entry.id === conqueror) ?? jewel?.conquerors[0];
  const mods = useMemo(() => jewel?.supportsSeedSearch ? listSearchableTimelessMods(jewelKey, locale) : [], [jewel, jewelKey, locale]);
  const filteredMods = useMemo(() => filterTimelessTargetMods(mods, filter, locale), [mods, filter, locale]);
  const desiredModIds = useMemo(() => new Set(desired.map(entry => entry.modId)), [desired]);
  const presets = jewel?.supportsSeedSearch ? getPopularTimelessModPresets(jewelKey, locale) : [];
  useEffect(() => {
    setActiveModIndex(0);
  }, [filter, jewelKey]);
  const devotionMods = useMemo(() => ready ? listMilitantFaithDevotionMods(locale) : [], [ready, locale]);
  const ascendancyNotables = useMemo(() => ready ? listZorathAscendancyNotables(locale) : [], [ready, locale]);
  const invalidate = () => {
    generation.current++;
    searchController.current?.abort();
    searchController.current = null;
    setBusy(false); setRows([]); setNotice(''); setError(false); setSearchGuidance(''); setMinimumOverrideNotice('');
  };
  const effectiveConqueror = conqueror || selectedConqueror?.id || '';
  const draft = useMemo(() => ({
    jewelKey, conqueror: effectiveConqueror, exactSeed, devotionVariant1, devotionVariant2,
    requiredAscendancy, desired, minimum,
  }), [jewelKey, effectiveConqueror, exactSeed, devotionVariant1, devotionVariant2, requiredAscendancy, desired, minimum]);
  function editDraft() {
    userEditedRef.current = true;
    invalidate();
  }
  useEffect(() => {
    if (!initialSynced || !userEditedRef.current || !socket) return;
    savePoe1TimelessSessionDraft(socket, draft, build.id);
    userEditedRef.current = false;
  }, [initialSynced, socket, draft, build.id]);

  async function search(nextDesired = desired) {
    if (!jewel?.supportsSeedSearch || !sockets.some(entry => entry.nodeId === socket)) return;
    invalidate();
    savePoe1TimelessSessionDraft(socket, { ...draft, desired: nextDesired }, build.id);
    const guard = evaluateTimelessSearchGuard({ desired: nextDesired, minimum, exactSeed, requiredAscendancy });
    if (!guard.allowed) {
      if (guard.reason === 'missing_desired_mods') {
        setSearchGuidance(uiText(locale,
          '尚未选择目标词缀，所有种子得分均为 0，无法达到最低得分 1 或以上。请选择热门词缀或列表中的词缀，也可输入指定种子。',
          'Every seed scores 0 without target affixes and cannot meet a minimum score of 1 or higher. Choose a popular modifier or an affix from the list, or enter a specific seed.',
          '尚未選擇目標詞綴，所有種子得分均為 0，無法達到最低得分 1 或以上。請選擇熱門詞綴或列表中的詞綴，也可輸入指定種子。'));
        setModDropdownOpen(true);
        modSearchInputRef.current?.focus();
      } else {
        setSearchGuidance(uiText(locale,
          `尚未选择带正权重的目标词缀，无法达到最低得分 ${minimum}。请添加正权重词缀，或将最低得分设为 0。`,
          `No positive-weight target modifiers are selected, so the minimum score of ${minimum} cannot be reached. Add a positive-weight modifier or set minimum score to 0.`,
          `尚未選擇帶正權重的目標詞綴，無法達到最低得分 ${minimum}。請新增正權重詞綴，或將最低得分設為 0。`));
      }
      return;
    }
    if (guard.overriddenMinimum !== undefined) {
      setMinimumOverrideNotice(uiText(locale,
        `未选择目标词缀，按指定种子预览时已忽略最低得分（${guard.overriddenMinimum}），该种子当前得分记为 0。`,
        `Minimum score (${guard.overriddenMinimum}) was skipped while previewing a specific seed without target affixes (score is 0).`,
        `未選擇目標詞綴，依指定種子預覽時已略過最低得分（${guard.overriddenMinimum}），該種子目前得分記為 0。`));
    }
    setModDropdownOpen(false);
    const ticket = generation.current;
    const controller = new AbortController();
    searchController.current = controller;
    setBusy(true); setError(false); setRows([]);
    try {
      const items = await searchTimelessJewelsInWorker(build, { socketNodeId: socket, jewelKey, conqueror: conqueror === 'any' ? 'any' : selectedConqueror?.id,
        devotionVariant1, devotionVariant2, ...(requiredAscendancy ? { requiredAscendancyNotableId: requiredAscendancy } : {}),
        ...workerFilterArgs,
        desiredMods: nextDesired, minTotalWeight: guard.effectiveMinTotalWeight, ...(exactSeed.trim() ? { exactSeed: Number(exactSeed) } : {}), limit: 30 }, locale, controller.signal);
      if (generation.current === ticket) setRows(items);
    } catch (error) {
      if (generation.current === ticket) setError(error instanceof TimelessTimeoutError ? "timeout" : true);
    } finally {
      if (generation.current === ticket) { searchController.current = null; setBusy(false); }
    }
  }
  function addMod(modId: number, run = false) {
    const next = desired.some(mod => mod.modId === modId) ? desired : [...desired, { modId, weight: 1, minCount: 1 }];
    editDraft(); setDesired(next);
    if (run) void search(next);
  }
  const itemParams = (seed: number) => ({ jewelKey, seed, conqueror: selectedConqueror!.id,
    ...(jewelKey === 'militantFaith' ? { devotionVariant1, devotionVariant2 } : {}) });
  async function equip(seed: number) {
    if (!sockets.some(entry => entry.nodeId === socket)) return;
    const ticket = ++generation.current;
    searchController.current?.abort();
    setBusy(false); setNotice(''); setError(false);
    try {
      const item = parseItemText(buildTimelessJewelItemText(itemParams(seed)), `timeless-${crypto.randomUUID()}`, 'poe1');
      if (!item) throw new Error('item');
      const candidate = equipTimelessFinderItem(build, socket, item);
      const files = resolveTimelessJewelLutFiles({ jewelKey, socketNodeId: socket, tree: getTreeForGame('poe1', build.tree.treeVersion),
        classId: build.classId, allocatedNodeIds: candidate.tree.allocatedNodeIds });
      if (!files.length || (await Promise.all(files.map(file => loadTimelessLutBuffer(file, '/data')))).some(buffer => !buffer)) throw new Error('LUT');
      if (generation.current !== ticket) return;
      transformBuild(current => current === build ? candidate : equipTimelessFinderItem(current, socket, item));
      savePoe1TimelessSessionDraft(socket, { ...draft, exactSeed: String(seed) }, build.id);
      setNotice(t(locale, 'timeless.equipped'));
    } catch (error) {
      if (generation.current === ticket) setError(error instanceof TimelessTimeoutError ? "timeout" : true);
    }
  }
  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); setNotice(uiText(locale, '已复制', 'Copied', '已複製')); }
    catch { setError(true); }
  }
  function trade(seeds: number[], open: boolean) {
    try {
      const query = buildTimelessTradeQueryJson({
        jewelKey,
        seeds,
        realm,
        league: tradeLeague,
        status: realm === 'tencent' ? 'securable' : tradeStatus,
        conqueror: conqueror === 'any' ? 'any' : selectedConqueror?.id,
        ...(jewelKey === 'militantFaith' ? { devotionVariantIds: [devotionVariant1, devotionVariant2].filter(id => id !== 1) } : {}),
      });
      if (open) window.open(query.tradeUrl, '_blank', 'noopener,noreferrer');
      else void copy(query.queryJson);
    } catch { setError(true); }
  }
  const inputClass = 'pob-input min-w-0 max-w-full rounded px-2 py-1.5 text-xs';
  const unsupportedSocket = initialSynced && !socket && Boolean(socketNodeId && socketNodeId > 0);
  const socketPrompt = uiText(locale, '请选择支持永恒珠宝的主天赋树插槽',
    'Select a supported main-tree jewel socket', '請選擇支援永恆珠寶的主天賦樹插槽');
  const buttonClass = 'min-w-0 max-w-full break-words rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-xs text-amber-200 disabled:opacity-50';
  const actions = (seed: number) => <div className="flex min-w-0 flex-wrap gap-2">
    <button type="button" data-testid="timeless-equip-btn" className={buttonClass} disabled={!socket} onClick={() => void equip(seed)}>{t(locale, 'timeless.equip')}</button>
    <button type="button" data-testid="timeless-copy-item-btn" className={buttonClass} onClick={() => { try { void copy(buildTimelessJewelItemText(itemParams(seed))); } catch { setError(true); } }}>{t(locale, 'timeless.copyItem')}</button>
    <button type="button" data-testid="timeless-copy-query-btn" className={buttonClass} onClick={() => trade([seed], false)}>{t(locale, 'timeless.copyQuery')}</button>
    <button type="button" data-testid="timeless-open-trade-btn" className={buttonClass} onClick={() => trade([seed], true)}>{t(locale, 'timeless.openTrade')}</button>
  </div>;
  return <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-2 sm:p-5" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="timeless-finder-title" data-testid="timeless-finder-modal"
      data-initial-synced={initialSynced ? 'true' : 'false'}
      className="max-h-[95dvh] w-full min-w-0 max-w-4xl overflow-y-auto rounded-xl border border-[#343b54] bg-[#0e121c] p-3 text-zinc-200 shadow-2xl sm:p-5">
      <div className="mb-4 flex min-w-0 items-start justify-between gap-2"><h2 id="timeless-finder-title" className="min-w-0 break-words font-bold text-amber-200">{t(locale, 'timeless.title')}</h2>
        <button ref={closeRef} type="button" onClick={onClose} aria-label={uiText(locale, '关闭', 'Close', '關閉')} className={buttonClass}>×</button></div>
      {!ready && !error && <p role="status">{t(locale, 'timeless.loading')}</p>}
      {error && <p role="alert" className="break-words text-rose-300">{t(locale, error === "timeout" ? 'timeless.timeout' : 'timeless.loadError')}</p>}
      {notice && <p role="status" className="mb-2 text-emerald-300">{notice}</p>}
      {ready && jewel && <div className="min-w-0 space-y-3">
        {unsupportedSocket && <p role="status" data-testid="timeless-unsupported-socket-notice"
          className="min-w-0 break-words rounded border border-amber-500/40 p-2 text-xs text-amber-200">
          {uiText(locale, `插槽 #${socketNodeId} 不支持永恒珠宝。请手动选择主天赋树上的珠宝插槽。`,
            `Socket #${socketNodeId} does not support Timeless Jewels. Select a main-tree jewel socket to continue.`,
            `插槽 #${socketNodeId} 不支援永恆珠寶。請手動選擇主天賦樹上的珠寶插槽。`)}
        </p>}
        <div className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-3">
          <label className="col-span-2 grid min-w-0 gap-1 text-xs sm:col-span-1">{t(locale, 'timeless.socket')}<select data-testid="timeless-socket-select" className={inputClass} value={socket} onChange={event => { invalidate(); setSocket(Number(event.target.value)); }}>
            {!socket && <option value={0} disabled>{socketPrompt}</option>}
            {sockets.map(entry => <option key={entry.nodeId} value={entry.nodeId}>{entry.label}</option>)}</select></label>
          <label className="grid min-w-0 gap-1 text-xs">{t(locale, 'timeless.jewel')}<select data-testid="timeless-jewel-select" className={inputClass} value={jewelKey} onChange={event => { editDraft(); setJewelKey(event.target.value as TimelessFinderJewelId); setDesired([]); setExactSeed(''); setConqueror(''); setLegacyConqueror(''); setRequiredAscendancy(''); setFilter(''); setModDropdownOpen(false); }}>
            <optgroup label={uiText(locale, '经典军团 / 卡尔古', 'Classic Legion / Kalguur', '經典軍團 / 卡爾古')}>{jewels.filter(entry => ['gloriousVanity', 'lethalPride', 'brutalRestraint', 'militantFaith', 'elegantHubris', 'heroicTragedy'].includes(entry.id)).map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</optgroup>
            <optgroup label={uiText(locale, '深渊永恒珠宝', 'Abyssal Timeless Jewels', '深淵永恆珠寶')}>{jewels.filter(entry => !['gloriousVanity', 'lethalPride', 'brutalRestraint', 'militantFaith', 'elegantHubris', 'heroicTragedy'].includes(entry.id)).map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</optgroup></select></label>
          <label className="grid min-w-0 gap-1 text-xs">{t(locale, 'timeless.conqueror')}<select data-testid="timeless-conqueror-select" className={inputClass} value={conqueror === 'any' ? 'any' : selectedConqueror?.id ?? ''} onChange={event => { editDraft(); setConqueror(event.target.value); setLegacyConqueror(''); }}>
            {jewel.conquerors.length > 1 && <option value="any">{t(locale, 'timeless.anyConqueror')}</option>}
            {jewel.conquerors.map(entry => <option key={entry.id} value={entry.id}>{entry.name}{jewelKey !== 'reclaimedMalevolence' ? ` · ${entry.keystoneName}` : ''}</option>)}</select></label>
          <div className="col-span-2 grid min-w-0 grid-cols-3 gap-1.5 sm:col-span-3 sm:gap-2">
            <label className="grid min-w-0 gap-1 text-xs">{t(locale, 'timeless.tradeRealm')}<select data-testid="timeless-trade-realm-select" className={inputClass} value={realm} onChange={event => {
              const nextRealm = event.target.value as 'intl' | 'tencent';
              setRealm(nextRealm);
              setTradeStatus(getDefaultTradeStatus(nextRealm));
            }}>
              <option value="intl">{uiText(locale, '国际服', 'International', '國際服')}</option><option value="tencent">{uiText(locale, '腾讯国服', 'Tencent', '騰訊國服')}</option></select></label>
            <label className="grid min-w-0 gap-1 text-xs">{uiText(locale, '交易赛季', 'Trade league', '交易賽季')}<select data-testid="timeless-trade-league-select" className={inputClass} value={tradeLeague} onChange={event => setTradeLeague(event.target.value as 'current' | 'standard')}>
              <option value="current">{uiText(locale, '当前赛季', 'Current League', '當前賽季')}</option><option value="standard">{uiText(locale, '永久区', 'Standard', '永久區')}</option></select></label>
            <label className="grid min-w-0 gap-1 text-xs">{uiText(locale, '挂单状态', 'Listing status', '掛單狀態')}<select data-testid="timeless-trade-status-select" className={inputClass} value={realm === 'tencent' ? 'securable' : tradeStatus} onChange={event => setTradeStatus(event.target.value as 'any' | 'securable' | 'online')}>
              {realm === 'tencent'
                ? <option value="securable">{uiText(locale, '立即购买', 'Instant Buyout', '立即購買')}</option>
                : <><option value="any">{uiText(locale, '全部', 'Any', '全部')}</option><option value="securable">{uiText(locale, '直购/在线', 'Instant/Online', '直購/線上')}</option><option value="online">{uiText(locale, '仅在线', 'Online Only', '僅線上')}</option></>}
            </select></label>
          </div>
        </div>
        {legacyConqueror && (() => {
          const localizedLegacy = localizeLegacyConqueror(legacyConqueror, locale);
          return <p data-testid="timeless-legacy-conqueror-notice" role="status" className="min-w-0 break-words rounded border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-200">{uiText(locale,
            `检测到已镶嵌的传统征服者「${localizedLegacy}」不在当前版本可搜索列表中，已切换为「任意征服者」；请手动选择现役征服者后再装备或交易。`,
            `Detected equipped legacy conqueror "${legacyConqueror}", which is not in the current finder list. Switched to "Any conqueror"; select a current conqueror before equipping or trading.`,
            `偵測到已鑲嵌的傳統征服者「${localizedLegacy}」不在目前版本可搜尋列表中，已切換為「任意征服者」；請手動選擇現役征服者後再裝備或交易。`)}</p>;
        })()}
        {['lethalPride', 'brutalRestraint', 'militantFaith'].includes(jewelKey) && <p className="min-w-0 break-words text-xs text-zinc-400">{uiText(locale, '总力量、敏捷与奉献计入范围内已分配的小天赋及选中的显著天赋；仅全范围模式包含未分配的小天赋。', 'Attribute and Devotion totals include allocated small passives in radius and selected notables. Only all-radius mode includes unallocated small passives.', '總力量、敏捷與奉獻計入範圍內已配置的小天賦及選中的顯著天賦；僅全範圍模式包含未配置的小天賦。')}</p>}
        {jewelKey !== 'reclaimedMalevolence' && selectedConqueror && (conqueror === 'any'
          ? <div className="min-w-0 break-words rounded border border-amber-500/20 p-3 text-xs text-zinc-300">{uiText(locale,
              `当前已选「任意征服者」：交易与搜索将涵盖全部现役征服者；基石天赋、伤害及装备/复制预览使用 ${selectedConqueror.name}（${selectedConqueror.keystoneName}）。购买或装备前可锁定特定征服者。`,
              `"Any conqueror" is selected: search and trade cover all current conquerors. Keystone and DPS/EHP previews, equip and copy use ${selectedConqueror.name} (${selectedConqueror.keystoneName}). Select a specific conqueror before buying or equipping.`,
              `目前已選「任意征服者」：交易與搜尋將涵蓋全部現役征服者；關鍵天賦、傷害及裝備/複製預覽使用 ${selectedConqueror.name}（${selectedConqueror.keystoneName}）。購買或裝備前可鎖定特定征服者。`)}</div>
          : <div className="min-w-0 break-words rounded border border-amber-500/20 p-3 text-xs"><strong>{t(locale, 'timeless.keystone')}: {selectedConqueror.keystoneName}</strong>{selectedConqueror.stats.map((line, index) => <p key={index}>{line}</p>)}</div>)}
        {jewelKey === 'militantFaith' && <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">{([1, 2] as const).map(index => <label key={index} className="grid min-w-0 gap-1 text-xs">{t(locale, index === 1 ? 'timeless.devotionMod1' : 'timeless.devotionMod2')}<select data-testid={`timeless-devotion-${index}`} className={inputClass} value={index === 1 ? devotionVariant1 : devotionVariant2} onChange={event => { editDraft(); (index === 1 ? setDevotionVariant1 : setDevotionVariant2)(Number(event.target.value)); }}><option value={1}>{t(locale, 'timeless.anyDevotion')}</option>{devotionMods.filter(mod => mod.id !== 1).map(mod => <option key={mod.id} value={mod.id}>{mod.label}</option>)}</select></label>)}</div>}
        {jewelKey === 'reclaimedMalevolence' && <label className="grid min-w-0 gap-1 text-xs">{t(locale, 'timeless.requiredAscendancy')}<select data-testid="timeless-zorath-ascendancy" className={inputClass} value={requiredAscendancy} onChange={event => { editDraft(); setRequiredAscendancy(event.target.value); }}><option value="">{t(locale, 'timeless.anyConqueror')}</option>{ascendancyNotables.map(mod => <option key={mod.id} value={mod.id}>{mod.name}</option>)}</select></label>}
        <p className="text-xs">{t(locale, 'timeless.seedRange')}: {jewel.minSeed}–{jewel.maxSeed}</p>
        {!jewel.supportsSeedSearch ? <><p className="break-words text-sm text-amber-200">{jewel.unsupportedReason}</p><label className="grid gap-1 text-xs">{t(locale, 'timeless.seed')}<input className={inputClass} type="number" min={100} max={8000} value={exactSeed || 100} onChange={event => { editDraft(); setExactSeed(event.target.value); }} /></label>{actions(Number(exactSeed || 100))}</> : <>
          {/* Thread of Hope Ring Linkage + Quick Scope & Per-Node Filter (circular jewels only; Zorath uses path nodes) */}
          {supportsCircularNodeFilter ? (
          <div data-testid="timeless-toh-panel" className="min-w-0 space-y-2 rounded-lg border border-[#2b344c] bg-[#0a0e17] p-2.5 text-xs">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <label className="inline-flex min-w-0 items-center gap-2 cursor-pointer select-none font-medium text-cyan-200">
                <input
                  type="checkbox"
                  data-testid="timeless-toh-toggle"
                  checked={tohEnabled}
                  disabled={!tohSockets.length}
                  onChange={event => {
                    const checked = event.target.checked;
                    invalidate();
                    setTohEnabled(checked);
                    setCustomSelectedNodeIds(null);
                    if (checked) {
                      const targetTohSocket =
                        tohSockets.find(s => s.nodeId === tohSocketId) ?? tohSockets[0];
                      if (targetTohSocket) {
                        setTohSocketId(targetTohSocket.nodeId);
                        if (targetTohSocket.equippedRingSize) {
                          setTohRingSize(targetTohSocket.equippedRingSize);
                        } else if (tree && socket) {
                          const bestSize = pickOverlappingThreadOfHopeRingSize(
                            tree,
                            socket,
                            targetTohSocket.nodeId,
                            tohRingSize,
                          );
                          if (bestSize !== tohRingSize) setTohRingSize(bestSize);
                        }
                      }
                      setFilterMode('allocated_plus_toh');
                      setScope('allocated');
                      setNodeFilterOpen(true);
                    } else if (filterMode === 'allocated_plus_toh' || filterMode === 'toh_only') {
                      setFilterMode('allocated');
                      setScope('allocated');
                    }
                  }}
                  className="accent-cyan-400"
                />
                <span>{uiText(locale, '通途圆环联动（希望之线）', 'Thread of Hope Ring Linkage', '通途圓環聯動（希望之線）')}</span>
              </label>
              {tohEnabled && (
                <span className="rounded border border-cyan-500/40 bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-200">
                  {uiText(locale, `重叠 ${tohOverlapIds.length} 个核心天赋`, `${tohOverlapIds.length} overlapping notables`, `重疊 ${tohOverlapIds.length} 個核心天賦`)}
                </span>
              )}
            </div>
            {tohEnabled && tohSockets.length > 0 && (
              <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
                <label className="grid min-w-0 gap-1 text-[11px] text-zinc-300">
                  <span>{uiText(locale, '相邻通途珠宝孔位', 'Adjacent Thread of Hope Socket', '相鄰通途珠寶孔位')}</span>
                  <select
                    data-testid="timeless-toh-socket-select"
                    className={inputClass}
                    value={tohSocketId}
                    onChange={event => {
                      const nextSocketId = Number(event.target.value);
                      const nextSocket = tohSockets.find(s => s.nodeId === nextSocketId);
                      invalidate();
                      setTohSocketId(nextSocketId);
                      if (nextSocket?.equippedRingSize) {
                        setTohRingSize(nextSocket.equippedRingSize);
                      } else if (tree && socket && nextSocketId) {
                        const bestSize = pickOverlappingThreadOfHopeRingSize(tree, socket, nextSocketId, tohRingSize);
                        if (bestSize !== tohRingSize) setTohRingSize(bestSize);
                      }
                      setCustomSelectedNodeIds(null);
                    }}
                  >
                    {tohSockets.map(entry => (
                      <option key={entry.nodeId} value={entry.nodeId}>{entry.label}</option>
                    ))}
                  </select>
                </label>
                <label className="grid min-w-0 gap-1 text-[11px] text-zinc-300">
                  <span>{uiText(locale, '通途圆环尺寸', 'Thread of Hope Ring Size', '通途圓環尺寸')}</span>
                  <select
                    data-testid="timeless-toh-size-select"
                    className={inputClass}
                    value={tohRingSize}
                    onChange={event => {
                      invalidate();
                      setTohRingSize(event.target.value as Poe1ThreadOfHopeRingSize);
                      setCustomSelectedNodeIds(null);
                    }}
                  >
                    {POE1_THREAD_OF_HOPE_RING_SIZES.map(size => (
                      <option key={size} value={size}>{formatThreadOfHopeRingSizeLabel(size, locale)}</option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            <div className="flex min-w-0 flex-wrap items-center gap-1.5" aria-label={t(locale, 'timeless.scope')}>
              {(
                [
                  { id: 'allocated' as const, label: t(locale, 'timeless.allocated'), show: true },
                  { id: 'allocated_plus_toh' as const, label: uiText(locale, '已点 + 通途范围', 'Allocated + ToH Ring', '已點 + 通途範圍'), show: tohEnabled },
                  { id: 'toh_only' as const, label: uiText(locale, '仅通途圆环内', 'ToH Ring Only', '僅通途圓環內'), show: tohEnabled },
                  { id: 'all_in_radius' as const, label: t(locale, 'timeless.allInRadius'), show: true },
                ]
              ).filter(item => item.show).map(item => {
                const active = customSelectedNodeIds === null && filterMode === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`timeless-scope-${item.id}`}
                    aria-pressed={active}
                    className={`${buttonClass} ${active ? 'ring-1 ring-amber-300 bg-amber-500/30' : 'opacity-70'}`}
                    onClick={() => {
                      invalidate();
                      setFilterMode(item.id);
                      setScope(item.id === 'allocated' ? 'allocated' : 'all_in_radius');
                      setCustomSelectedNodeIds(null);
                    }}
                  >
                    {item.label}
                  </button>
                );
              })}
              {radiusNotables.length > 0 && (
                <button
                  type="button"
                  data-testid="timeless-node-filter-toggle"
                  aria-expanded={nodeFilterOpen}
                  onClick={() => setNodeFilterOpen(v => !v)}
                  className="ml-auto rounded border border-zinc-700 bg-zinc-900/90 hover:bg-zinc-800 px-2 py-1 text-[11px] text-zinc-200 cursor-pointer"
                >
                  {uiText(
                    locale,
                    `节点过滤 (${effectiveNodeIds.length}/${radiusNotables.length}) ${nodeFilterOpen ? '▴' : '▾'}`,
                    `Filter Nodes (${effectiveNodeIds.length}/${radiusNotables.length}) ${nodeFilterOpen ? '▴' : '▾'}`,
                    `節點篩選 (${effectiveNodeIds.length}/${radiusNotables.length}) ${nodeFilterOpen ? '▴' : '▾'}`,
                  )}
                </button>
              )}
            </div>
            {changesSmallPassives && customSelectedNodeIds !== null && <p className="min-w-0 break-words text-[11px] text-zinc-400">{uiText(locale, '手动节点复选框仅筛选核心天赋。', 'Manual node checkboxes filter notables only.', '手動節點核取方塊僅篩選核心天賦。')}</p>}
            {nodeFilterOpen && radiusNotables.length > 0 && (
              <div
                data-testid="timeless-node-filter-list"
                className="grid max-h-40 grid-cols-1 gap-1 overflow-y-auto rounded border border-[#242c40] bg-[#0d121d] p-2 sm:grid-cols-2"
              >
                {radiusNotables.map(notable => {
                  const checked = effectiveNodeIdSet.has(notable.nodeId);
                  const inToh = tohOverlapSet.has(notable.nodeId);
                  return (
                    <label
                      key={notable.nodeId}
                      data-testid="timeless-node-filter-item"
                      className={`flex min-w-0 items-center gap-1.5 rounded px-1.5 py-1 text-[11px] cursor-pointer ${
                        checked ? 'bg-amber-500/10 text-zinc-100' : 'text-zinc-400 hover:bg-white/5'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={event => {
                          invalidate();
                          const nextSet = new Set(effectiveNodeIds);
                          if (event.target.checked) nextSet.add(notable.nodeId);
                          else nextSet.delete(notable.nodeId);
                          setCustomSelectedNodeIds([...nextSet]);
                        }}
                        className="accent-amber-400 shrink-0"
                      />
                      <span className="min-w-0 flex-1 truncate">{notable.name}</span>
                      {notable.allocated && (
                        <span className="shrink-0 rounded border border-emerald-500/40 bg-emerald-500/15 px-1 py-0 text-[9px] text-emerald-300">
                          {uiText(locale, '已点', 'Alloc', '已點')}
                        </span>
                      )}
                      {inToh && (
                        <span
                          data-testid="timeless-toh-node-badge"
                          className="shrink-0 rounded border border-cyan-400/50 bg-cyan-500/20 px-1 py-0 text-[9px] font-semibold text-cyan-200"
                        >
                          {uiText(locale, '通途', 'ToH', '通途')}
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>
            )}
          </div>
          ) : (
            <div className="flex min-w-0 flex-wrap gap-2" aria-label={t(locale, 'timeless.scope')}>
              {(['allocated', 'all_in_radius'] as const).map(value => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={scope === value}
                  className={buttonClass}
                  onClick={() => { invalidate(); setScope(value); }}
                >
                  {t(locale, value === 'allocated' ? 'timeless.allocated' : 'timeless.allInRadius')}
                </button>
              ))}
            </div>
          )}
          <div className="min-w-0 space-y-2"><h3 className="text-xs text-zinc-400">{t(locale, 'timeless.presets')}</h3><div className="flex min-w-0 flex-wrap gap-2">{presets.map(mod => {
            const selected = desiredModIds.has(mod.id);
            return <button type="button" key={mod.id} data-testid="timeless-preset-chip" aria-pressed={selected}
              className={`flex min-w-0 max-w-full flex-wrap items-center gap-1 break-words rounded border px-2 py-1.5 text-xs ${selected ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200' : 'border-amber-500/30 bg-amber-500/10 text-amber-200'}`}
              onClick={() => addMod(mod.id, true)}>{selected && <Check className="h-3 w-3" aria-hidden="true" />}<span className="min-w-0 break-words">{mod.displayName}</span></button>;
          })}</div></div>
          <div ref={modSearchContainerRef} className="relative min-w-0 space-y-1.5">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-xs">
              <label htmlFor="timeless-mod-search-input" className="min-w-0 break-words font-medium text-zinc-200">{uiText(locale, `目标词缀（已选 ${desired.length} 项）`, `Desired modifiers (${desired.length} selected)`, `目標詞綴（已選 ${desired.length} 項）`)}</label>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="text-[11px] text-zinc-400">{filteredMods.length} / {mods.length}</span>
                <button type="button" data-testid="timeless-mod-dropdown-toggle" aria-expanded={modDropdownOpen} aria-controls="timeless-mod-listbox" className={buttonClass}
                  onClick={() => setModDropdownOpen(open => !open)}>{modDropdownOpen ? uiText(locale, '收起列表 ▴', 'Hide list ▴', '收起列表 ▴') : uiText(locale, '展开词缀列表 ▾', 'Browse affixes ▾', '展開詞綴列表 ▾')}</button>
              </div>
            </div>
            <div className="relative flex min-w-0 items-center">
              <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-zinc-400" aria-hidden="true" />
              <input
                ref={modSearchInputRef}
                id="timeless-mod-search-input"
                type="text"
                role="combobox"
                aria-expanded={modDropdownOpen}
                aria-controls="timeless-mod-listbox"
                aria-autocomplete="list"
                data-testid="timeless-mod-search-input"
                className={`${inputClass} w-full pl-8 pr-8`}
                placeholder={t(locale, 'timeless.searchModsPlaceholder')}
                value={filter}
                onFocus={() => setModDropdownOpen(true)}
                onChange={event => {
                  setFilter(event.target.value);
                  setModDropdownOpen(true);
                }}
                onKeyDown={event => {
                  if (event.key === 'ArrowDown') {
                    event.preventDefault();
                    setModDropdownOpen(true);
                    setActiveModIndex(current => filteredMods.length ? (current + 1) % filteredMods.length : 0);
                  } else if (event.key === 'ArrowUp') {
                    event.preventDefault();
                    setModDropdownOpen(true);
                    setActiveModIndex(current => filteredMods.length ? (current - 1 + filteredMods.length) % filteredMods.length : 0);
                  } else if (event.key === 'Enter' && modDropdownOpen && filteredMods.length > 0) {
                    event.preventDefault();
                    const picked = filteredMods[Math.min(activeModIndex, filteredMods.length - 1)];
                    if (picked) addMod(picked.id);
                  } else if (event.key === 'Escape' && modDropdownOpen) {
                    event.preventDefault();
                    event.stopPropagation();
                    setModDropdownOpen(false);
                  }
                }}
              />
              {filter && (
                <button
                  type="button"
                  data-testid="timeless-mod-search-clear"
                  aria-label={uiText(locale, '清空搜索', 'Clear search', '清除搜尋')}
                  className="absolute right-2 rounded p-0.5 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
                  onClick={() => {
                    setFilter('');
                    setModDropdownOpen(true);
                    modSearchInputRef.current?.focus();
                  }}
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
            {!desired.length && <p data-testid="timeless-desired-empty-hint" className="min-w-0 break-words rounded border border-zinc-700 p-2 text-xs text-zinc-300">{uiText(locale,
              '尚未添加目标词缀：请点击上方热门词缀，或在搜索框中选择词缀设置权重后再搜索（未选词缀时所有种子得分恒为 0）。',
              'No target affixes selected. Click a popular modifier above or choose an affix from the search list and set its weight before searching. Every seed scores 0 without target affixes.',
              '尚未添加目標詞綴：請點擊上方熱門詞綴，或在搜尋框中選擇詞綴設定權重後再搜尋（未選詞綴時所有種子得分恆為 0）。')}</p>}
            {modDropdownOpen && (
              <div
                id="timeless-mod-listbox"
                role="listbox"
                data-testid="timeless-mod-listbox"
                className="max-h-56 w-full min-w-0 overflow-y-auto rounded-lg border border-[#343b54] bg-[#131927] p-1 shadow-xl"
              >
                {filteredMods.length === 0 ? (
                  <p className="px-2.5 py-2 text-xs text-zinc-400">{t(locale, 'timeless.noMatchingMods')}</p>
                ) : (
                  filteredMods.map((mod, index) => {
                    const isAdded = desiredModIds.has(mod.id);
                    const isActive = index === activeModIndex;
                    const subtitle = getTimelessModSubtitle(mod);
                    return (
                      <button
                        key={mod.id}
                        type="button"
                        role="option"
                        aria-selected={isAdded}
                        data-testid="timeless-mod-option"
                        className={`flex w-full min-w-0 items-start justify-between gap-2 rounded px-2.5 py-1.5 text-left text-xs transition-colors ${
                          isActive ? 'bg-amber-500/20 text-amber-100' : 'text-zinc-200 hover:bg-white/5'
                        }`}
                        onMouseEnter={() => setActiveModIndex(index)}
                        onMouseDown={event => event.preventDefault()}
                        onClick={() => addMod(mod.id)}
                      >
                        <span className="min-w-0 flex-1 break-words">
                          <span className="flex min-w-0 flex-wrap items-center gap-1 font-medium leading-snug">
                            {mod.displayName}
                            {changesSmallPassives && <span className="min-w-0 break-words rounded border border-zinc-600 px-1 text-[10px] text-zinc-300">{isTimelessSmallNodeMod(mod) ? uiText(locale, '小点', 'Small', '小點') : uiText(locale, '核心', 'Notable', '核心')}</span>}
                          </span>
                          {subtitle && (
                            <span className="mt-0.5 block text-[11px] leading-snug text-zinc-400">{subtitle}</span>
                          )}
                        </span>
                        <span
                          className={`mt-0.5 inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] ${
                            isAdded
                              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                              : 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                          }`}
                        >
                          {isAdded ? <Check className="h-3 w-3" aria-hidden="true" /> : <Plus className="h-3 w-3" aria-hidden="true" />}
                          {t(locale, isAdded ? 'timeless.addedMod' : 'timeless.addMod')}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>
          {desired.length > 0 && <div data-testid="timeless-desired-list" className="min-w-0 space-y-2 break-words rounded border border-zinc-700 p-2">{desired.map((mod, index) => <div key={mod.modId} className="flex min-w-0 flex-wrap items-center gap-2 text-xs"><span className="min-w-0 flex-1 basis-40 break-words">{mods.find(entry => entry.id === mod.modId)?.displayName}</span>
            {(['weight', 'minCount'] as const).map(key => <label key={key} className="grid gap-1">{t(locale, key === 'weight' ? 'timeless.weight' : 'timeless.minCount')}<input className={`${inputClass} w-20`} type="number" min={key === 'minCount' ? 0 : undefined} value={mod[key]} onChange={event => { editDraft(); const parsed = Number(event.target.value); const safeVal = Number.isFinite(parsed) ? parsed : 0; setDesired(current => current.map((entry, i) => i === index ? { ...entry, [key]: key === 'minCount' ? Math.max(0, Math.floor(safeVal)) : safeVal } : entry)); }} /></label>)}
            <button type="button" className={buttonClass} aria-label={uiText(locale, '移除', 'Remove', '移除')} onClick={() => { editDraft(); setDesired(current => current.filter(entry => entry.modId !== mod.modId)); }}>×</button></div>)}</div>}
          <div className="flex min-w-0 flex-wrap items-end gap-3"><label className="grid gap-1 text-xs">{t(locale, 'timeless.minTotalWeight')}<input data-testid="timeless-min-score-input" type="number" className={`${inputClass} w-24`} value={minimum} onChange={event => { editDraft(); const parsed = Number(event.target.value); setMinimum(Number.isFinite(parsed) ? parsed : 0); }} /></label><label className="grid gap-1 text-xs">{t(locale, 'timeless.exactSeed')}<input data-testid="timeless-exact-seed-input" type="number" min={jewel.minSeed} max={jewel.maxSeed} step={jewel.seedStep} className={`${inputClass} w-28`} value={exactSeed} onChange={event => { editDraft(); setExactSeed(event.target.value); }} /></label>
            <button type="button" data-testid="timeless-apply-exact-seed" className={buttonClass}
              disabled={!socket || !canApplyExactTimelessSeed(jewel, effectiveConqueror, exactSeed)}
              onClick={() => void equip(Number(exactSeed))}>
              {uiText(locale, '直接应用此编号', 'Apply Exact Seed', '直接套用此編號')}
            </button>
            <button type="button" data-testid="timeless-search-btn" className={buttonClass} disabled={busy || !socket} onClick={() => void search()}>{t(locale, busy ? 'timeless.searching' : 'timeless.search')}</button>{busy && <button type="button" data-testid="timeless-cancel" className={buttonClass} onClick={invalidate}>{t(locale, 'timeless.cancel')}</button>}</div>
          {searchGuidance && <p data-testid="timeless-search-guidance" role="status" className="min-w-0 break-words rounded border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-200">{searchGuidance}</p>}
          {minimumOverrideNotice && <p data-testid="timeless-minimum-override-notice" role="status" className="min-w-0 break-words rounded border border-sky-500/40 bg-sky-500/10 p-2 text-xs text-sky-200">{minimumOverrideNotice}</p>}
          <div aria-live="polite" className="min-w-0 space-y-3"><div className="flex min-w-0 flex-wrap items-center gap-2"><h3 className="text-sm font-bold">{t(locale, 'timeless.results')} ({rows.length})</h3>{rows.length > 0 && <><button type="button" data-testid="timeless-batch-trade-btn" className={buttonClass} onClick={() => trade(rows.slice(0, 10).map(row => row.seed), true)}>{t(locale, 'timeless.openBatchTrade')}</button><button type="button" data-testid="timeless-batch-copy-btn" className={buttonClass} onClick={() => trade(rows.slice(0, 10).map(row => row.seed), false)}>{t(locale, 'timeless.copyBatchQuery')}</button></>}</div>{!busy && !rows.length && !searchGuidance && <p className="text-xs text-zinc-400">{t(locale, 'timeless.noResults')}</p>}{rows.map(row => <article key={row.seed} data-testid="timeless-seed-row" className="min-w-0 space-y-2 rounded border border-[#343b54] p-3">
            <div className="flex min-w-0 flex-wrap gap-2 text-xs"><strong>#{row.seed}</strong><span>{t(locale, 'timeless.score')}: {row.totalScore}</span><span>{changesSmallPassives ? uiText(locale, '匹配节点', 'Matched nodes', '符合節點') : t(locale, 'timeless.matches')}: {row.allocatedMatchedNotables} / {row.totalMatchedNotables}</span>{row.impact && <><span className="text-emerald-300">{row.impact.dpsDeltaPct >= 0 ? '+' : ''}{row.impact.dpsDeltaPct.toFixed(1)}% DPS</span><span className="text-sky-300">{row.impact.ehpDeltaPct >= 0 ? '+' : ''}{row.impact.ehpDeltaPct.toFixed(1)}% EHP</span></>}</div>
            {conqueror === 'any' && selectedConqueror && <p className="min-w-0 break-words text-xs text-zinc-400">{uiText(locale, '预览及装备征服者', 'Preview and equip conqueror', '預覽及裝備征服者')}: {selectedConqueror.name}</p>}
            {actions(row.seed)}<details className="min-w-0 break-words text-xs"><summary className="cursor-pointer">{t(locale, 'timeless.notableChanges')}</summary>{row.notableChanges.map(change => <div key={change.nodeId} className="mt-2"><strong>{change.mode === 'add' ? '+' : '↻'} {change.nodeName} {(change.nodeKind === 'small' || (!change.nodeKind && tree?.nodes[change.nodeId]?.kind === 'small')) && <span className="min-w-0 break-words text-zinc-400">{uiText(locale, '[小点]', '[Small]', '[小點]')}</span>} {change.allocated ? `· ${t(locale, 'timeless.allocated')}` : ''}</strong>{change.stats.map((line, index) => <p key={index}>{line}</p>)}</div>)}{(row.keystoneReplaces ?? (row.keystoneReplace ? [row.keystoneReplace] : [])).map(change => <p key={change.targetKeystoneNodeId} className="mt-2 break-words">{change.targetKeystoneName} → {change.newKeystoneName}: {change.stats.join(' · ')}</p>)}</details>
          </article>)}</div>
        </>}
      </div>}
    </section>
  </div>;
}

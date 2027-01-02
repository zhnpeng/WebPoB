import { getWeaponSetNodeIds } from '@webpob/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Item, TimelessJewelDataset } from '@webpob/core';
import {
  buildPoe2TimelessTradeQueryJson, getPoe2TimelessTreeSolverData, hasPoe2TimelessSolverSupport,
  isHistoricTimelessJewel, parseTimelessJewel, POE2_SPLIT_PERSONALITY_VARIANTS, POE2_TIMELESS_TRADE_STAT_IDS,
  solvePoe2TimelessSocket, type Poe2SplitPersonalityClassId, type Poe2TimelessFinderJewelId,
} from '@webpob/calc';
import { getTimelessJewelData, getTreeForGame, loadOfficialTimelessJewels } from '@webpob/data';
import {
  getPoe2AffinityBonusLines, getPoe2AffinityName, getPoe2AffinityTagLabel, localizePoe2AffinityGrantLine,
  localizeStatLine, localizeText, lookupPoe2Affinity, POE2_GREATER_AFFINITIES, POE2_LESSER_AFFINITIES, POE2_MODERATE_AFFINITIES,
  POE2_TIMELESS_DESECRATED_OVERRIDES, POE2_TIMELESS_DESECRATED_PASSIVE_GRANTS, uiText, toTraditionalZh,
} from '@webpob/i18n';
import { useWebPobStore } from '../../store/useWebPobStore';
import { calculateBatchInWorker } from '../../workers/calcWorkerClient';
import { resolveJewelRadiusSpec } from '../../utils/jewelRadius';
import { allocateAndSocketJewelInBuild, poe2LimitedJewelKey, resolveReusableSocketJewelId } from '../../utils/itemBuildTransition';
import { formatPoe2TimelessPassiveStats, poe2ConquerorLabel } from '../../utils/poe2/poe2ConqueredNotables';
import { listDiscoverableJewelSockets } from '../../utils/jewelSocketDiscovery';
import { getPoe2WorkshopSessionDraft, savePoe2WorkshopSessionDraft } from '../../utils/jewelWorkshopSession';
import { extractPoe2TimelessDesecratedPassiveGrants } from '../../utils/poe2/poe2TimelessFinderHelpers';
import { isPoe2BasicOnlyJewelSocket, isPoe2SinisterJewelSocketId } from '../../utils/poe2/poe2JewelSockets';
import {
  adornedModes, buildPoe2WorkshopItem, buildTimeLostExplicitLines, canAddTimeLostMod, clampAdornedEffect, clampDesecratedPassiveGrant,
  clampSeed, clampTimeLostRoll, countEquippedPoe2AffinityTagItems, defaultRoll, defaultTimeLostRolls, defaultWorkshopParameters,
  doesPoe2WorkshopEditPreserveSourceInStash, filterTimeLostMods, getPoe2AffinityTierRows, getPoe2WorkshopStashPreserveReason,
  fleshDownsides, identifyUnsupportedPoe2WorkshopJewel, isSamePoe2WorkshopTargetIdentity,
  mergePoe2WorkshopItemWithSource, parsePoe2WorkshopJewelItem, rings, ringZh, seedBounds,
  timeLostCounts, timeLostLabel, timeLostRadii,
  workshopBaseZh, workshopGems, workshopKeystones, workshopNotables, workshopSeedInput,
  POE2_DARKNESS_MODS, POE2_HEART_PREFIXES, POE2_HEART_SUFFIXES, POE2_WORKSHOP_JEWEL_BASE_NAMES, POE2_WORKSHOP_JEWEL_NAMES,
  type AdornedMode, type TimeLostBase, type TimeLostRadius, type TimeLostRoll, type WorkshopKind,
} from '../../utils/poe2/poe2JewelWorkshopHydration';
export {
  adornedEffectLine, adornedModes, adornedSourceLine, buildAdornedWorkshopItem, buildTimeLostExplicitLines,
  buildTimeLostItem, canAddTimeLostMod, filterTimeLostMods, workshopSeedInput,
  POE2_DARKNESS_MODS, POE2_HEART_PREFIXES, POE2_HEART_SUFFIXES, POE2_TIME_LOST_MOD_CATALOG, POE2_TIME_LOST_MODS,
  POE2_WORKSHOP_JEWEL_BASE_NAMES, POE2_WORKSHOP_JEWEL_NAMES,
} from '../../utils/poe2/poe2JewelWorkshopHydration';

const bonuses = POE2_DARKNESS_MODS;
const affinityControls = [
  { tier: 'lesser', field: 'lesserAffinity', options: POE2_LESSER_AFFINITIES,
    labels: ['低阶亲和（3 阶奖励）', 'Lesser Affinity (3 tiers)', '低階親和（3 階獎勵）'] },
  { tier: 'moderate', field: 'moderateAffinity', options: POE2_MODERATE_AFFINITIES,
    labels: ['中阶亲和（5 阶奖励）', 'Moderate Affinity (5 tiers)', '中階親和（5 階獎勵）'] },
  { tier: 'greater', field: 'greaterAffinity', options: POE2_GREATER_AFFINITIES,
    labels: ['高阶亲和（可选，7 阶奖励）', 'Greater Affinity (optional, 7 tiers)', '高階親和（可選，7 階獎勵）'] },
] as const;
const affinitySearchLocales = ['en', 'zh-CN', 'zh-TW'] as const;
const desecratedGrantControls = [
  { scope: 'attribute', testId: 'attr', id: 'desecratedAttrGrantId', value: 'desecratedAttrGrantValueText',
    labels: ['渎灵属性小点加成', 'Desecrated Attribute Passive bonus', '瀆靈能力值天賦加成'] },
  { scope: 'small', testId: 'small', id: 'desecratedSmallGrantId', value: 'desecratedSmallGrantValueText',
    labels: ['渎灵小型天赋加成', 'Desecrated Small Passive bonus', '瀆靈小型天賦加成'] },
] as const;
const tradeRealmButton = 'rounded border border-slate-600 px-2 py-1.5 text-xs text-slate-300 hover:bg-slate-800 aria-pressed:border-cyan-500/50 aria-pressed:bg-cyan-500/10 aria-pressed:text-cyan-200';
type Conqueror = { jewel: string; conqueror: string; name: string; nameZhTw?: string; stats: string[]; keystoneId: string };
export const POE2_WORKSHOP_KEYSTONE_NAMES: Record<string, { zh: string; zhTw: string }> = {
  kalguur_keystone_1: { zh: '黑镰的训练', zhTw: toTraditionalZh('黑镰训练') },
  kalguur_keystone_2: { zh: '循证的训诫', zhTw: '循環教義' },
  kalguur_keystone_3: { zh: '骑士信条', zhTw: '騎士信條' },
  abyss_keystone_1: { zh: '血肉牺牲', zhTw: '血肉獻祭' },
  abyss_keystone_2: { zh: '忠诚牺牲', zhTw: '忠誠獻祭' },
  abyss_keystone_3: { zh: '心智牺牲', zhTw: '心智獻祭' },
  abyss_keystone_4: { zh: '鲜血牺牲', zhTw: '鮮血獻祭' },
  abyss_keystone_5: { zh: '视觉牺牲', zhTw: '視野獻祭' },
};

export function Poe2JewelWorkshopModal({ socketNodeId, onClose, onOpenPicker, onOpenTimelessFinder, hidden = false }: {
  socketNodeId?: number;
  onClose: () => void;
  onOpenPicker?: (nodeId: number) => void;
  onOpenTimelessFinder?: (opts: {
    socketNodeId: number;
    jewelKey: Poe2TimelessFinderJewelId;
    conqueror: string;
    seed?: number;
    desecratedOverrides?: string[];
    desecratedPassiveGrants?: string[];
  }) => void;
  hidden?: boolean;
}) {
  const { build, locale, transformBuild } = useWebPobStore();
  const ignoreJewelLimits = Boolean(build.config?.rawInputs?.ignoreJewelLimits);
  const text = (zh: string, en: string, zhTw = toTraditionalZh(zh)) => uiText(locale, zh, en, zhTw);
  const tree = getTreeForGame('poe2', build.tree.treeVersion);
  const allocated = useMemo(() => new Set([...build.tree.allocatedNodeIds, ...(getWeaponSetNodeIds(build.tree, build.activeWeaponSet))]), [build.tree, build.activeWeaponSet]);
  const sockets = useMemo(() => {
    const compatible = (id: number) => tree.nodes[id]?.kind === 'jewel'
      && !isPoe2SinisterJewelSocketId(id) && !isPoe2BasicOnlyJewelSocket(id, tree);
    const options = listDiscoverableJewelSockets(build, tree, locale, { includeUnallocated: true, maxUnallocated: 12 })
      .filter(option => !option.sinisterOnlyNonUnique && !option.basicJewelOnly && compatible(option.nodeId)
        && option.pointsToAllocate !== null);
    // Preserve a reachable socket opened directly from the tree beyond the nearest twelve.
    if (socketNodeId && compatible(socketNodeId) && !options.some(option => option.nodeId === socketNodeId)) {
      const requested = listDiscoverableJewelSockets(build, tree, locale, { includeUnallocated: true })
        .find(option => option.nodeId === socketNodeId && option.pointsToAllocate !== null);
      if (requested) options.push(requested);
    }
    return options;
  }, [build, tree, locale, socketNodeId]);

  function openSocket(socket: number) {
    const current = build.items[build.tree.socketedJewels?.[socket] ?? ''];
    const equipped = parsePoe2WorkshopJewelItem(current, tree);
    const unsupported = !equipped ? identifyUnsupportedPoe2WorkshopJewel(current, tree) : null;
    const hydrated =
      equipped ??
      (!unsupported ? parsePoe2WorkshopJewelItem(getPoe2WorkshopSessionDraft(socket, build.id)?.item, tree) : null);
    const unsupportedPatch = unsupported
      ? {
          kind: unsupported.kind,
          ...(unsupported.base ? { base: unsupported.base } : {}),
          ...(unsupported.radius ? { radius: unsupported.radius } : {}),
          ...(unsupported.kind === 'Time-Lost' && unsupported.base
            ? { rolls: defaultTimeLostRolls(unsupported.base) }
            : {}),
        }
      : undefined;
    const { seed, desecratedAttrGrantValue, desecratedSmallGrantValue, ...parameters } = {
      ...defaultWorkshopParameters(tree),
      ...unsupportedPatch,
      ...hydrated,
    };
    return {
      socket,
      source: equipped ? 'equipped' : hydrated ? 'draft' : null,
      unsupported: Boolean(unsupported),
      edited: false,
      parameters: {
        ...parameters, seedText: String(seed),
        desecratedAttrGrantValueText: String(desecratedAttrGrantValue),
        desecratedSmallGrantValueText: String(desecratedSmallGrantValue),
      },
    };
  }
  const [editor, setEditor] = useState(() => openSocket(
    sockets.find(option => option.nodeId === socketNodeId)?.nodeId ?? sockets[0]?.nodeId ?? 0,
  ));
  const { socket, parameters } = editor;
  const { kind, splitClass, radius, ring, seedText, conqueror, desecratedOverrides, keystone, gemId, level, bonus1, bonus2, resists,
    base, rolls, adornedMode, adornedEffect, voicesCount, notableIds, notableCount, downside, price, heart } = parameters;
  const affinityJewel = kind === "Pale Sovereign's Demand";
  const selectedAffinities = affinityControls.map(({ field }) => lookupPoe2Affinity(parameters[field]));
  const affinityTagCounts = useMemo(() => affinityJewel ? countEquippedPoe2AffinityTagItems(build) : {}, [affinityJewel, build]);
  const edit = (patch: Partial<typeof parameters>) => setEditor(prev => ({
    ...prev, edited: true, parameters: { ...prev.parameters, ...patch },
  }));
  const selectedSocketOption = sockets.find(option => option.nodeId === socket);
  const points = selectedSocketOption?.pointsToAllocate ?? 0;
  const { min: minSeed, max: maxSeed } = seedBounds(kind);
  const seed = Number(seedText);
  const [timelessData, setTimelessData] = useState<TimelessJewelDataset | null>(() => getTimelessJewelData('poe2'));
  const [filter, setFilter] = useState('');
  const keystones = useMemo(() => workshopKeystones(tree), [tree]);
  const notables = useMemo(() => workshopNotables(tree), [tree]);
  const gems = workshopGems();
  const [preview, setPreview] = useState<{ dps: number; ehp: number } | null>(null);
  const [error, setError] = useState(false);
  const [metadataError, setMetadataError] = useState(false);
  const [tradeRealmOverride, setTradeRealmOverride] = useState<'tencent' | 'intl' | null>(null);
  const dialog = useRef<HTMLElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let alive = true;
    void loadOfficialTimelessJewels('poe2').then(data => {
      if (!alive) return;
      if (!Array.isArray(data?.conquerorKeystones)) { setMetadataError(true); return; }
      setTimelessData(data);
    }).catch(() => { if (alive) setMetadataError(true); });
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    return () => { previous?.focus(); };
  }, []);
  useEffect(() => {
    if (hidden) return;
    close.current?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key === 'Tab') {
        const controls = Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],input,select') ?? []);
        const first = controls[0], last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); };
  }, [onClose, hidden]);
  const timeless = kind === 'Undying Hate' || kind === 'Heroic Tragedy';
  const conquerors = (timelessData?.conquerorKeystones ?? []) as Conqueror[];
  const choices = conquerors.filter(entry => entry.jewel === kind);
  const selected = conqueror ? choices.find(entry => entry.conqueror === conqueror) : choices[0];
  const leader = selected?.conqueror ?? conqueror;
  const item = useMemo(() => buildPoe2WorkshopItem(tree, {
    ...parameters, seed, conqueror: leader,
    desecratedAttrGrantValue: Number(parameters.desecratedAttrGrantValueText),
    desecratedSmallGrantValue: Number(parameters.desecratedSmallGrantValueText),
  }),
    [tree, parameters, seed, leader]);
  const currentAtSocket = build.items[build.tree.socketedJewels?.[socket] ?? ''];
  const effectiveItem = useMemo(
    () => mergePoe2WorkshopItemWithSource(item, currentAtSocket, {
      edited: editor.edited, tree, rolls,
      clearedDesecratedGrantScopes: desecratedGrantControls.filter(({ id }) => !parameters[id]).map(({ scope }) => scope),
    }),
    [item, currentAtSocket, editor.edited, tree, rolls, parameters],
  );
  const stashPreserveReason =
    (editor.edited || editor.unsupported) &&
    currentAtSocket &&
    isSamePoe2WorkshopTargetIdentity(currentAtSocket, kind, base, tree)
      ? getPoe2WorkshopStashPreserveReason(effectiveItem, item)
      : null;
  const geometry = useMemo(() => resolveJewelRadiusSpec(effectiveItem, 'poe2', tree, tree.nodes[socket], allocated), [effectiveItem, tree, socket, allocated]);
  const affected = (geometry?.affectedNodeIds ?? []).map(id => tree.nodes[id]!);
  const seedValid = Number.isInteger(seed) && seed >= minSeed && seed <= maxSeed;
  const jewelKey = kind === 'Undying Hate' ? 'undyingHate' : 'heroicTragedy';
  const openTimelessFinder = timeless && onOpenTimelessFinder && hasPoe2TimelessSolverSupport(tree.version, timelessData)
    ? onOpenTimelessFinder : undefined;
  const effectiveTradeRealm = tradeRealmOverride ?? (locale === 'zh-CN' ? 'tencent' : 'intl');
  const tradeSeedUrl = timeless && seedValid && Object.hasOwn(POE2_TIMELESS_TRADE_STAT_IDS, leader)
    ? buildPoe2TimelessTradeQueryJson({ jewelKey, seeds: [seed], conqueror: leader, realm: effectiveTradeRealm }).tradeUrl
    : null;
  const solved = useMemo(() => timeless && seedValid && selectedSocketOption
    ? solvePoe2TimelessSocket({ jewelType: kind, seed, socketNodeId: socket, treeVersion: tree.version, jewel: effectiveItem, dataset: timelessData })
    : null, [timeless, kind, seedValid, seed, socket, selectedSocketOption, tree.version, effectiveItem, timelessData]);
  const solvedNotables = useMemo(() => solved && [...solved.notables.values()].sort((a, b) =>
    Number(allocated.has(b.nodeId)) - Number(allocated.has(a.nodeId)) ||
    Number(b.source === 'desecrated_override') - Number(a.source === 'desecrated_override') ||
    a.nodeId - b.nodeId), [solved, allocated]);
  const notableCountInRadius = solved?.candidateNodeIds.length ?? affected.filter(node => node.kind === 'notable').length;
  const allocatedNotableCount = solvedNotables
    ? solvedNotables.filter(notable => allocated.has(notable.nodeId)).length
    : affected.filter(node => node.kind === 'notable' && allocated.has(node.id)).length;
  const selectedNotables = Array.from(notableIds.slice(0, notableCount));
  const valid = !!selectedSocketOption
    && (kind !== 'Against the Darkness' || bonus1 !== bonus2)
    && (kind !== 'Prism of Belief' || gems.some(gem => gem.id === gemId))
    && (kind !== 'From Nothing' && kind !== 'Flesh Crucible' || tree.nodes[keystone]?.kind === 'keystone')
    && (kind !== 'Flesh Crucible' || Number.isInteger(price))
    && (kind !== 'Controlled Metamorphosis' || Number.isInteger(resists[0]))
    && (kind !== 'Megalomaniac' || selectedNotables.every(id => tree.nodes[id]?.kind === 'notable')
      && new Set(selectedNotables).size === notableCount)
    && (kind !== 'Heart of the Well' || new Set(heart).size === 4)
    && (!affinityJewel || (selectedAffinities[0]?.tier === 'lesser' && selectedAffinities[1]?.tier === 'moderate'
      && (!parameters.greaterAffinity || selectedAffinities[2]?.tier === 'greater')))
    && (kind !== 'Time-Lost' || rolls.every(roll => roll.value !== '' && (Boolean(roll.preservedSource) || Number(roll.value) === clampTimeLostRoll(roll))))
    && (!timeless || (!!selected && seedValid && parseTimelessJewel(item, 'poe2') !== null));
  useEffect(() => {
    if (editor.edited && valid) savePoe2WorkshopSessionDraft(socket, item, build.id);
  }, [editor.edited, valid, socket, item, build.id]);
  const ignoreHistoricLimit = ignoreJewelLimits &&
    Boolean(getPoe2TimelessTreeSolverData(tree.version, timelessData ?? getTimelessJewelData('poe2')));
  const conflictingHistoricSockets = useMemo(() => {
    if ((timeless && ignoreHistoricLimit) || (!timeless && !poe2LimitedJewelKey(item))) return [] as Array<{ nodeId: number; item: Item }>;
    const entries: Array<{ nodeId: number; item: Item }> = [];
    for (const [nodeIdStr, itemId] of Object.entries(build.tree.socketedJewels ?? {})) {
      const nodeId = Number(nodeIdStr);
      if (!Number.isFinite(nodeId) || nodeId <= 0 || nodeId === socket) continue;
      if (!tree.nodes[nodeId] || tree.nodes[nodeId]!.kind !== 'jewel') continue;
      const existing = build.items[itemId];
      if (existing && (timeless ? isHistoricTimelessJewel(existing, 'poe2') : poe2LimitedJewelKey(existing) === poe2LimitedJewelKey(item))) {
        entries.push({ nodeId, item: existing });
      }
    }
    return entries;
  }, [ignoreHistoricLimit, timeless, item, build.tree.socketedJewels, build.items, socket, tree.nodes]);
  useEffect(() => {
    let alive = true;
    setPreview(null); setError(false);
    if (!valid || hidden) return;
    const timer = window.setTimeout(() => {
      const next = allocateAndSocketJewelInBuild(build, socket, effectiveItem, tree, timelessData);
      void calculateBatchInWorker([{ key: 'before', build }, { key: 'after', build: next }], locale).then(results => {
        if (!alive) return;
        const before = results.before!, after = results.after!;
        setPreview({ dps: before.offence.totalDps ? (after.offence.totalDps / before.offence.totalDps - 1) * 100 : 0,
          ehp: before.defence.effectiveHitPool ? (after.defence.effectiveHitPool / before.defence.effectiveHitPool - 1) * 100 : 0 });
      }).catch(() => { if (alive) setError(true); });
    }, 200);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [build, effectiveItem, socket, locale, valid, tree, hidden]);
  if (hidden) return null;
  const control = 'w-full min-w-0 max-w-full rounded border border-slate-600 bg-slate-950 p-2 text-sm';
  const counts = timeLostCounts(radius, rolls);
  const options = kind === 'Time-Lost' ? filterTimeLostMods(base, filter) : [];
  const nextMod = options.find(mod => canAddTimeLostMod(radius, rolls, mod));
  const matches = (value: string) => value.toLowerCase().includes(filter.trim().toLowerCase());
  return <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-3" onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={dialog} role="dialog" aria-modal="true" aria-labelledby="poe2-workshop-title" data-testid="poe2-jewel-workshop-modal"
      className="max-h-[90dvh] w-full max-w-full overflow-y-auto overflow-x-hidden rounded-xl border border-purple-500/40 bg-[#101421] p-4 text-slate-200 shadow-xl sm:max-w-xl">
      <div className="mb-4 flex items-start justify-between gap-2"><h2 id="poe2-workshop-title" className="font-semibold text-purple-200">{text('PoE 2 特殊珠宝工坊', 'PoE 2 Jewel Workshop')}</h2>
        <button ref={close} type="button" onClick={onClose} aria-label={text('关闭', 'Close')} className="px-2">×</button></div>
      <div className="grid min-w-0 grid-cols-1 gap-3">
        <label>{text('珠宝', 'Jewel')}<select data-testid="poe2-workshop-kind" className={control} value={kind} onChange={e => {
          const nextKind = e.target.value as WorkshopKind;
          setFilter('');
          edit({
            kind: nextKind,
            ...(nextKind === 'Heroic Tragedy' || nextKind === 'Undying Hate'
              ? { conqueror: '', seedText: String(clampSeed(seed, nextKind)) } : {}),
            ...(nextKind !== 'Undying Hate' ? {
              desecratedOverrides: ['', ''], desecratedAttrGrantId: '', desecratedAttrGrantValueText: '0',
              desecratedSmallGrantId: '', desecratedSmallGrantValueText: '0',
            } : {}),
            ...(nextKind === 'Grand Spectrum' && base === 'Diamond' ? { base: 'Ruby' } : {}),
            ...(nextKind === 'Time-Lost' ? { rolls: defaultTimeLostRolls(base) } : {}),
          });
        }}>
          {POE2_WORKSHOP_JEWEL_NAMES.map(([en, zhCn, zhTw]) => <option key={en} value={en}>{locale === 'zh-TW' ? zhTw : text(zhCn, en)}</option>)}</select></label>
        <label className="min-w-0">{text('珠宝插槽', 'Jewel socket', '珠寶插槽')}
          <select data-testid="poe2-workshop-socket" className={control} value={socket} onChange={e => {
            setFilter('');
            setPreview(null);
            setEditor(openSocket(Number(e.target.value)));
          }}>
            {!sockets.length && <option value={0}>{text('没有可用的珠宝插槽', 'No available jewel sockets', '沒有可用的珠寶插槽')}</option>}
            {sockets.map(option => <option key={option.nodeId} value={option.nodeId}>{locale === 'zh-TW' && option.item && !option.item.nameZhTw ? toTraditionalZh(option.optionLabel) : option.optionLabel}</option>)}
          </select>
        </label>
        {editor.source && <span data-testid="poe2-workshop-hydration-badge" role="status"
          className="justify-self-start rounded bg-purple-950/40 px-2 py-1 text-xs text-purple-200">
          {editor.source === 'equipped'
            ? text('正在编辑当前插槽已镶嵌珠宝', 'Editing currently socketed jewel', '正在編輯目前插槽已鑲嵌珠寶')
            : text('已恢复上次编辑参数', 'Restored last edited parameters', '已恢復上次編輯參數')}
        </span>}
        {!timeless && kind !== 'Split Personality' && conflictingHistoricSockets.length >= (kind === 'Grand Spectrum' ? 3 : 1) && <p role="status" data-testid="poe2-workshop-limit-conflict" className="rounded border border-amber-500/40 p-2 text-xs text-amber-200">{text(`仅限 ${kind === 'Grand Spectrum' ? 3 : 1} 颗：镶嵌将替换冲突插槽中的珠宝。`, `Limited to: ${kind === 'Grand Spectrum' ? 3 : 1}: socketing will replace a conflicting jewel.`)}</p>}
        {(kind === 'Grand Spectrum' || kind === 'Time-Lost') && <label>{text('珠宝基底', 'Jewel base')}
          <select data-testid="poe2-workshop-base" className={control} value={base} onChange={e => {
            const next = e.target.value as TimeLostBase;
            edit({ base: next, ...(kind === 'Time-Lost' ? { rolls: defaultTimeLostRolls(next) } : {}) });
          }}>
            {POE2_WORKSHOP_JEWEL_BASE_NAMES.slice(0, kind === 'Time-Lost' ? 4 : 3).map(([name, zh, zhTw]) => {
              const fullName = `Time-Lost ${name}`;
              const [cn, tw] = workshopBaseZh[fullName]!;
              return <option key={name} value={name}>{kind === 'Time-Lost' ? text(cn, fullName, tw) : text(zh, name, zhTw)}</option>;
            })}
          </select>
        </label>}
        {kind === 'The Adorned' && <>
          <label className="block min-w-0">{text('瓦尔培育宝珠', 'Vaal Cultivation Orb', '瓦爾栽培寶珠')}
            <select className={control} data-testid="poe2-workshop-adorned-mode" value={adornedMode}
              onChange={e => {
                const mode = e.target.value as AdornedMode;
                edit({ adornedMode: mode, adornedEffect: adornedModes[mode].initial });
              }}>
              <option value="uncultivated">{text('未培育（腐化魔法珠宝 13–127%）', 'Uncultivated (13–127% Corrupted Magic Jewels)', '未栽培（已汙染魔法珠寶 13–127%）')}</option>
              <option value="cultivated">{text('已培育（腐化稀有珠宝 3–29%）', 'Cultivated (3–29% Corrupted Rare Jewels)', '已栽培（已汙染稀有珠寶 3–29%）')}</option>
            </select>
          </label>
          <label>{text('珠宝效果', 'Jewel effect', '珠寶效果')} {adornedEffect}{adornedMode === 'cultivated' ? '% (3–29%)' : '% (13–127%)'}
            <input data-testid="poe2-workshop-adorned-effect" className={control} type="range"
              min={adornedModes[adornedMode].min} max={adornedModes[adornedMode].max} value={adornedEffect}
              onChange={e => edit({ adornedEffect: clampAdornedEffect(Number(e.target.value), adornedMode) })} />
          </label>
        </>}
        {kind === 'Voices' && <label>{text('恶劣珠宝插槽', 'Sinister Jewel sockets', '惡劣珠寶插槽')}<select className={control} value={voicesCount} onChange={e => edit({ voicesCount: Number(e.target.value) })}>{[2, 3, 4].map(n => <option key={n}>{n}</option>)}</select></label>}
        {kind === 'Flesh Crucible' && <>
          <label>{text('代价', 'Vivisection price')}<select className={control} value={downside} onChange={e => edit({ downside: e.target.value })}>{fleshDownsides.map(value => <option key={value} value={value}>{localizeStatLine(`15% less ${value}`, locale, 'poe2')}</option>)}</select></label>
          <label>{text('减少百分比', 'Less')} %<input className={control} type="number" min={10} max={20} value={price} onChange={e => edit({ price: Math.max(10, Math.min(20, Number(e.target.value))) })} /></label>
        </>}
        {(kind === 'Megalomaniac' || kind === 'Heart of the Well' || affinityJewel) && <label className="min-w-0">{text('搜索', 'Search', '搜尋')}<input data-testid="poe2-workshop-search" className={control} value={filter} onChange={e => setFilter(e.target.value)} /></label>}
        {affinityJewel && affinityControls.map(({ tier, field, options: affinities, labels }) => (
          <label key={tier} className="min-w-0">{text(labels[0], labels[1], labels[2])}
            <select data-testid={`poe2-workshop-affinity-${tier}`} className={control} value={parameters[field]}
              onChange={e => edit({ [field]: e.target.value })}>
              {tier === 'greater' && <option value="">{text('无高阶亲和', 'No Greater Affinity', '無高階親和')}</option>}
              {affinities.filter(affinity => !filter.trim() || affinity.en === parameters[field] || affinitySearchLocales.some(language => [
                getPoe2AffinityName(affinity, language), getPoe2AffinityTagLabel(affinity, language),
                ...getPoe2AffinityBonusLines(affinity, language),
              ].some(matches))).map(affinity => (
                <option key={affinity.en} value={affinity.en}>{`${getPoe2AffinityName(affinity, locale)} [${getPoe2AffinityTagLabel(affinity, locale)}]`}</option>
              ))}
            </select>
          </label>
        ))}
        {kind === 'Megalomaniac' && <>
          <label>{text('核心天赋数量', 'Number of notables')}<select className={control} value={notableCount} onChange={e => edit({ notableCount: Number(e.target.value) })}><option>2</option><option>3</option></select></label>
          {Array.from({ length: notableCount }, (_, i) => <label key={i}>{text('核心天赋', 'Notable')} #{i + 1}<select className={control} value={notableIds[i] ?? 0} onChange={e => { const next = [...notableIds]; next[i] = Number(e.target.value); edit({ notableIds: next }); }}><option value={0}>{text('选择核心天赋', 'Select a notable')}</option>{notables.filter(n => (matches(`${n.name.en} ${localizeText(n.name, locale)}`) || n.id === notableIds[i]) && (!notableIds.includes(n.id) || n.id === notableIds[i])).map(n => <option key={n.id} value={n.id}>{localizeText(n.name, locale)}</option>)}</select></label>)}
        </>}
        {kind === 'Heart of the Well' && heart.map((value, i) => <label key={i}>{i < 2 ? text('前缀', 'Prefix') : text('后缀', 'Suffix')} #{i % 2 + 1}<select className={control} value={value} onChange={e => edit({ heart: heart.map((old, j) => i === j ? e.target.value : old) })}>{[...new Set([...(i < 2 ? POE2_HEART_PREFIXES : POE2_HEART_SUFFIXES), value])].filter(line => (matches(`${line} ${localizeStatLine(line, locale, 'poe2')}`) || line === value) && (!heart.includes(line) || line === value)).map(line => <option key={line} value={line}>{localizeStatLine(line, locale, 'poe2')}</option>)}</select></label>)}
        <pre data-testid="poe2-workshop-item-preview" className="min-w-0 whitespace-pre-wrap break-words [overflow-wrap:anywhere] rounded bg-slate-950 p-2 text-xs">{kind === 'Time-Lost'
          ? buildTimeLostExplicitLines(radius, rolls, locale).join('\n')
          : item.explicits.map(line => {
          const clean = line.replace(/\{[^}]*\}/g, '');
          if (locale !== 'en') {
            const historicMatch = clean.match(/^Limited to:\s*(\d+)\s*Historic$/i);
            if (historicMatch) return text(`仅限: ${historicMatch[1]} 史实`, clean, `僅限: ${historicMatch[1]} 史實`);
            if (kind === 'From Nothing' && clean.startsWith('Passives in Radius of ')) {
              const target = localizeText(tree.nodes[keystone]!.name, locale);
              return text(`${target}范围内的天赋无需连接天赋树即可配置`, clean, `${target}範圍內的天賦無需連結天賦樹即可配置`);
            }
            if (kind === 'Prism of Belief' && clean.startsWith('+')) {
              const target = gems.find(entry => entry.id === gemId);
              if (target) {
                const name = localizeText(target.name, locale);
                return text(`所有【${name}】技能等级 +${level}`, clean, `所有【${name}】技能等級 +${level}`);
              }
            }
            const heroicMatch = clean.match(/^Remembrancing\s+([\d,]+)\s+songworthy deeds by the line of\s+([A-Za-z]+)$/i);
            if (heroicMatch) {
              const conq = poe2ConquerorLabel(heroicMatch[2]!, locale);
              return text(`纪念 ${heroicMatch[1]} 件${conq}世系值得传唱的事迹`, clean, `緬懷 ${heroicMatch[1]} 個${conq}血脈值得歌頌的事蹟`);
            }
            const undyingMatch = clean.match(/^(?:Glorifying the defilement of|Honouring)\s+([\d,]+)\s+souls\s+(?:in tribute to|desecrated in the name of)\s+([A-Za-z]+)$/i);
            if (undyingMatch) {
              const conq = poe2ConquerorLabel(undyingMatch[2]!, locale);
              return text(`赞颂以${conq}之名亵渎的 ${undyingMatch[1]} 个灵魂`, clean, `讚頌以${conq}之名褻瀆的 ${undyingMatch[1]} 個靈魂`);
            }
            const allocMatch = clean.match(/^Allocates\s+(.+)$/i);
            if (allocMatch) {
              const target = notableIds.map(id => tree.nodes[id]).find(n => n && n.name.en.toLowerCase() === allocMatch[1]!.toLowerCase())
                ?? notables.find(n => n.name.en.toLowerCase() === allocMatch[1]!.toLowerCase());
              if (target) return uiText(locale, `配置 ${localizeText(target.name, locale)}`, clean, `配置 ${localizeText(target.name, locale)}`);
            }
            const ksNode = keystones.find(n => n.name.en.toLowerCase() === clean.toLowerCase());
            if (ksNode) return localizeText(ksNode.name, locale);
          }
          return localizePoe2AffinityGrantLine(clean, locale) ?? localizeStatLine(clean, locale, 'poe2');
        }).join('\n')}</pre>
        {affinityJewel && <section data-testid="poe2-workshop-affinity-breakdown" className="min-w-0 space-y-2 [overflow-wrap:anywhere]">
          <h3 className="text-sm font-semibold text-purple-200">{text('亲和阶层奖励', 'Live Affinity Tier Breakdown', '親和階層獎勵')}</h3>
          {selectedAffinities.map(affinity => {
            if (!affinity) return null;
            const tag = getPoe2AffinityTagLabel(affinity, locale);
            const equippedCount = affinityTagCounts[affinity.tag] ?? 0;
            const grant = `Grants ${affinity.en}`;
            return <div key={affinity.en} className="min-w-0 rounded border border-slate-700 p-2 text-xs">
              <p className="font-medium text-slate-200">
                {localizePoe2AffinityGrantLine(grant, locale) ?? grant} · {text(
                  '已装备', 'Equipped ', '已裝備',
                )}<span className="rounded bg-slate-800 px-1 text-cyan-200">{text(`【${tag}】`, tag, `【${tag}】`)}</span>{text(
                  `词缀物品：${equippedCount} 件`, `-tagged items: ${equippedCount}`, `詞綴物品：${equippedCount} 件`,
                )}
              </p>
              <ol className="mt-1 space-y-1">
                {getPoe2AffinityTierRows(affinity, locale, equippedCount).map(({ step, bonus, active }) => (
                  <li key={step} value={step} data-active={active} className={active ? 'text-emerald-300' : 'text-slate-500'}>
                    {step}. {bonus}{active && <span className="ml-1" aria-label={text('已生效', 'Active', '已生效')}>✓</span>}
                  </li>
                ))}
              </ol>
            </div>;
          })}
        </section>}
        {kind === 'Split Personality' && <>
          <label>{text('职业起点', 'Class starting point')}<select data-testid="poe2-workshop-split-class" className={control}
            value={splitClass} onChange={e => edit({ splitClass: e.target.value as Poe2SplitPersonalityClassId })}>
            {POE2_SPLIT_PERSONALITY_VARIANTS.map(v => <option key={v.id} value={v.id}>{uiText(locale, v.zh, v.en, v.zhTw)}</option>)}
          </select></label>
          <p data-testid="poe2-workshop-split-preview" className="rounded bg-amber-950/30 p-2 text-sm">{item.explicits.map(line => {
            const localized = localizeStatLine(line, locale, 'poe2');
            const v = POE2_SPLIT_PERSONALITY_VARIANTS.find(entry => entry.id === splitClass)!;
            return localized !== line || locale === 'en' ? localized : uiText(locale,
              `可以从${v.zh}的起点配置天赋`, line, `可以從${v.zhTw}的起點配置天賦`);
          }).join(' · ')}</p>
          {conflictingHistoricSockets.length > 0 && <p role="status" data-testid="poe2-workshop-split-conflict" className="rounded border border-amber-500/40 p-2 text-xs text-amber-200">
            {text(`仅限 1 颗人格分裂珠宝：镶嵌将自动取下插槽 ${conflictingHistoricSockets.map(c => `#${c.nodeId}`).join('、')} 中的珠宝，并移除失去起点支持的天赋。`,
              `Limited to: 1 Split Personality: socketing replaces the jewel in ${conflictingHistoricSockets.map(c => `#${c.nodeId}`).join(', ')} and removes passives that lose their starting point.`)}
          </p>}
        </>}
        {timeless && <>
          <label>{text('征服者 / 替换基石', 'Conqueror / replacement keystone', '征服者 / 替換關鍵天賦')}<select data-testid="poe2-workshop-conqueror" className={control} value={leader} onChange={e => edit({ conqueror: e.target.value })}>
            {leader && !selected && <option value={leader}>{poe2ConquerorLabel(leader, locale)}</option>}
            {choices.map(entry => {
              const keystoneName = POE2_WORKSHOP_KEYSTONE_NAMES[entry.keystoneId];
              return <option key={entry.conqueror} value={entry.conqueror}>
                {`${poe2ConquerorLabel(entry.conqueror, locale)} — ${text(keystoneName?.zh ?? entry.name, entry.name, entry.nameZhTw ?? keystoneName?.zhTw)}`}
              </option>;
            })}</select></label>
          <label>{text('种子', 'Seed')}<input type="number" data-testid="poe2-workshop-seed" step={1} className={control} {...workshopSeedInput(seedText, seedText => edit({ seedText }), kind)} /></label>
          {kind === 'Undying Hate' && ([0, 1] as const).map(index => <label className="min-w-0" key={index}>
            {text('渎灵覆盖', 'Desecrated override', '褻瀆覆蓋')} {index + 1}
            <select data-testid={`poe2-workshop-desecrated-override-${index}`} className={control}
              value={desecratedOverrides[index]} onChange={event => {
                const next: [string, string] = [...desecratedOverrides];
                next[index] = event.target.value;
                edit({ desecratedOverrides: next });
              }}>
              <option value="">{text('无（不覆盖）', 'None', '無（不覆蓋）')}</option>
              {POE2_TIMELESS_DESECRATED_OVERRIDES.map(option =>
                <option key={option.id} value={option.en} disabled={desecratedOverrides[1 - index] === option.en}>
                  {text(option.zhCn, option.en, option.zhTw)}
                </option>)}
            </select>
          </label>)}
          {kind === 'Undying Hate' && desecratedGrantControls.map(({ scope, testId, id, value, labels }) => {
            const options = POE2_TIMELESS_DESECRATED_PASSIVE_GRANTS.filter(grant => grant.scope === scope);
            const selectedGrant = options.find(grant => grant.id === parameters[id]);
            const label = text(labels[0], labels[1], labels[2]);
            return <div key={scope} className="grid min-w-0 grid-cols-[minmax(0,1fr)_5rem] items-end gap-2">
              <label className={selectedGrant ? 'min-w-0' : 'col-span-2 min-w-0'}>{label}
                <select data-testid={`poe2-workshop-desecrated-${testId}-grant`} className={control}
                  value={parameters[id]} onChange={event => {
                    const next = options.find(grant => grant.id === event.target.value);
                    edit({ [id]: next?.id ?? '', [value]: String(next?.max ?? 0) });
                  }}>
                  <option value="">{text('无', 'None', '無')}</option>
                  {options.map(grant => <option key={grant.id} value={grant.id}>
                    {text(grant.zhCn, grant.en, grant.zhTw).replace('{0}', `(${grant.min}-${grant.max})`)}
                  </option>)}
                </select>
              </label>
              {selectedGrant && <label className="min-w-0">
                {text('数值', 'Roll', '數值')}
                <input type="number" data-testid={`poe2-workshop-desecrated-${testId}-value`} className={control}
                  aria-label={`${label} (${text('数值', 'Roll', '數值')})`} min={selectedGrant.min} max={selectedGrant.max} step={1}
                  value={parameters[value]} onChange={event => edit({ [value]: event.currentTarget.value })}
                  onBlur={event => {
                    const clamped = String(clampDesecratedPassiveGrant(Number(event.currentTarget.value), selectedGrant));
                    if (clamped !== parameters[value]) edit({ [value]: clamped });
                  }} />
              </label>}
            </div>;
          })}
          {(tradeSeedUrl || openTimelessFinder) && (
            <div className="flex flex-wrap items-center gap-2">
              {openTimelessFinder && (
                <button type="button" data-testid="poe2-workshop-open-timeless-finder"
                  className="max-w-full rounded border border-purple-500/50 bg-purple-500/10 px-2 py-1.5 text-xs text-purple-200 hover:bg-purple-500/20"
                  onClick={() => openTimelessFinder({
                    socketNodeId: socket, jewelKey, conqueror: leader, seed: seedValid ? seed : undefined,
                    desecratedOverrides: kind === 'Undying Hate' ? desecratedOverrides.filter(Boolean) : [],
                    desecratedPassiveGrants: kind === 'Undying Hate' ? extractPoe2TimelessDesecratedPassiveGrants(effectiveItem) : [],
                  })}>
                  {text('查找理想种子', 'Find Ideal Seeds', '搜尋理想種子')}
                </button>
              )}
              {tradeSeedUrl && <>
                <a data-testid="poe2-workshop-trade-seed-link" target="_blank" rel="noopener noreferrer" href={tradeSeedUrl}
                  className="max-w-full rounded border border-cyan-500/50 bg-cyan-500/10 px-2 py-1.5 text-xs text-cyan-200 hover:bg-cyan-500/20">
                  {text('市集直查此种子', 'Search This Seed on Trade', '市集直查此種子')}
                </a>
                <div role="group" aria-label={text('市集服务器', 'Trade realm', '市集伺服器')} className="flex flex-wrap items-center gap-2">
                  <button type="button" data-testid="poe2-workshop-trade-realm-tencent" className={tradeRealmButton}
                    aria-pressed={effectiveTradeRealm === 'tencent'} onClick={() => setTradeRealmOverride('tencent')}>
                    {text('国服', 'CN', '國服')}
                  </button>
                  <button type="button" data-testid="poe2-workshop-trade-realm-intl" className={tradeRealmButton}
                    aria-pressed={effectiveTradeRealm === 'intl'} onClick={() => setTradeRealmOverride('intl')}>
                    {text('国际服', 'Intl', '國際服')}
                  </button>
                </div>
              </>}
            </div>
          )}
          {selected && <div data-testid="poe2-workshop-keystone-preview" className="min-w-0 break-words [overflow-wrap:anywhere] rounded bg-purple-950/30 p-2 text-sm">{selected.stats.map(line => <p key={line}>{localizeStatLine(line, locale, 'poe2')}</p>)}
            <p>{text('范围内已分配基石替换数量', 'Allocated keystones replaced in radius', '範圍內已配置的關鍵天賦替換數量')}: {affected.filter(node => node.kind === 'keystone' && allocated.has(node.id)).length}</p>
            {affected.filter(node => node.kind === 'keystone').map(node => <p key={node.id}>{localizeText(node.name, locale)} → {text(POE2_WORKSHOP_KEYSTONE_NAMES[selected.keystoneId]!.zh, selected.name, selected.nameZhTw ?? POE2_WORKSHOP_KEYSTONE_NAMES[selected.keystoneId]!.zhTw)}</p>)}
            {solvedNotables ? <div data-testid="poe2-workshop-solved-notables" className="mt-2 min-w-0 space-y-1 text-xs">
              <p className="font-semibold text-purple-200">{text(
                `已实时推算 ${solvedNotables.length} 个核心天赋，其中 ${allocatedNotableCount} 个已分配`,
                `Auto-solved ${solvedNotables.length} Notables (${allocatedNotableCount} allocated)`,
                `已即時推算 ${solvedNotables.length} 個核心天賦，其中 ${allocatedNotableCount} 個已配置`,
              )}</p>
              <ul className="max-h-48 min-w-0 divide-y divide-slate-700/70 overflow-y-auto overscroll-contain">
                {solvedNotables.map(notable => {
                  const original = tree.nodes[notable.nodeId];
                  return <li key={notable.nodeId} className="min-w-0 py-1.5">
                    <p className="font-medium text-slate-100">
                      {original ? localizeText(original.name, locale) : `#${notable.nodeId}`} → {text(notable.nameZh ?? '', notable.nameEn, notable.nameZhTw)}
                      {allocated.has(notable.nodeId) && <span className="ml-1 text-emerald-300">{text('[已分配]', '[Allocated]', '[已配置]')}</span>}
                      {notable.source === 'desecrated_override' && <span className="ml-1 text-purple-300">{text('[渎灵覆盖]', '[Desecrated override]', '[褻瀆覆蓋]')}</span>}
                    </p>
                    {formatPoe2TimelessPassiveStats(notable, locale).map((line, index) => <p key={index} className="text-slate-300">{line}</p>)}
                  </li>;
                })}
              </ul>
            </div> : <p className="mt-2 text-purple-200">{text(
              `范围内受征服核心天赋：${notableCountInRadius} 个（可在天赋树右键核心天赋指定转化词条）`,
              `Conquered Notables in radius: ${notableCountInRadius}. Right-click a Notable on the tree to select its transformation.`,
              `範圍內受征服核心天賦：${notableCountInRadius} 個（可在天賦樹右鍵核心天賦指定轉化詞綴）`,
            )}</p>}</div>}
          {conflictingHistoricSockets.length > 0 && <p role="status" data-testid="poe2-workshop-historic-conflict" className="rounded border border-amber-500/40 bg-amber-950/30 p-2 text-xs text-amber-200">
            {text(
              `仅限 1 颗史实珠宝：插槽 ${conflictingHistoricSockets.map(c => `#${c.nodeId}`).join('、')} 已装备史实珠宝，制作并镶嵌将自动替换原有史实珠宝。`,
              `Limited to 1 Historic jewel: socket ${conflictingHistoricSockets.map(c => `#${c.nodeId}`).join(', ')} already holds a Historic jewel and will be unsocketed on equip.`,
              `僅限 1 顆史實珠寶：插槽 ${conflictingHistoricSockets.map(c => `#${c.nodeId}`).join('、')} 已裝備史實珠寶，製作並鑲嵌將自動替換原有史實珠寶。`,
            )}
          </p>}
          {leader && !selected && choices.length > 0 && <p role="alert">{text(
            '此征服者暂无计算数据，请选择其他征服者。', 'No calculation data for this conqueror. Choose another conqueror.',
            '此征服者暫無計算資料，請選擇其他征服者。')}</p>}
          {metadataError && <p role="alert">{text('珠宝数据加载失败', 'Could not load jewel data')}</p>}
        </>}
        {kind === 'Controlled Metamorphosis' && <>
          <label>{text('环形范围', 'Ring size')}<select className={control} value={ring} onChange={e => edit({ ring: e.target.value })}>{rings.map((value, index) => <option key={value} value={value}>{text(ringZh[index]!, value)}</option>)}</select></label>
          {resists.map((value, index) => <label key={index}>{text('所有元素抗性', 'All elemental resistances')} %<input className={control} type="number" min={-20} max={-5} value={value} onChange={e => edit({ resists: [Math.max(-20, Math.min(-5, Number(e.target.value)))] })} /></label>)}
        </>}
        {(kind === 'From Nothing' || kind === 'Prism of Belief' || kind === 'Flesh Crucible') && <>
          <label>{text('搜索', 'Search')}<input className={control} value={filter} onChange={e => setFilter(e.target.value)} /></label>
          {kind !== 'Prism of Belief' ? <label>{text('基石', 'Keystone')}<select className={control} value={keystone} onChange={e => edit({ keystone: Number(e.target.value) })}>
            {keystones.filter(node => matches(`${node.name.en} ${localizeText(node.name, locale)}`) || node.id === keystone).map(node => <option key={node.id} value={node.id}>{localizeText(node.name, locale)}</option>)}</select></label>
            : <><label>{text('技能宝石', 'Skill gem')}<select className={control} value={gemId} onChange={e => edit({ gemId: e.target.value })}>{gems.filter(entry => matches(`${entry.name.en} ${localizeText(entry.name, locale)}`) || entry.id === gemId).map(entry => <option key={entry.id} value={entry.id}>{localizeText(entry.name, locale)}</option>)}</select></label>
              <label>{text('宝石等级加成', 'Added gem levels')}<select className={control} value={level} onChange={e => edit({ level: Number(e.target.value) })}>{[1,2,3].map(value => <option key={value} value={value}>+{value}</option>)}</select></label></>}
        </>}
        {kind === 'Time-Lost' && <>
          <label>{text('范围', 'Radius')}
            <select data-testid="poe2-workshop-radius" className={control} value={radius}
              onChange={e => edit({ radius: e.target.value as TimeLostRadius })}>
              {timeLostRadii.map((value, index) => <option key={value} value={value}
                disabled={timeLostCounts(value, rolls).P > 2}>{text(['小型', '中型', '大型'][index]!, value)}</option>)}
            </select>
          </label>
          <div className="flex flex-wrap gap-x-3 text-xs text-slate-300">
            <span>{text('前缀', 'Prefixes', '前綴')} {counts.P}/2</span>
            <span>{text('后缀', 'Suffixes', '後綴')} {counts.S}/2</span>
            <span>{text('中型和大型范围占用 1 个前缀', 'Medium and Large use 1 prefix', '中型和大型範圍佔用 1 個前綴')}</span>
          </div>
          <label>{text('搜索词缀', 'Search mods', '搜尋詞綴')} ({options.length})
            <input type="search" data-testid="poe2-workshop-mod-filter" className={control} value={filter}
              placeholder={text('锻造、效果、渎灵…', 'Effect, Desecrated, Small Passive…', '鍛造、效果、瀆靈…')}
              onChange={e => setFilter(e.target.value)} />
          </label>
          {rolls.map((roll, index) => {
            const { mod, value } = roll;
            const others = rolls.filter(other => other !== roll);
            const available = options.filter(option => canAddTimeLostMod(radius, others, option));
            if (!available.includes(mod)) available.push(mod);
            const replace = (next: TimeLostRoll) => edit({ rolls: rolls.map(old => old === roll ? next : old) });
            return <div key={mod.id} className="min-w-0 space-y-2 rounded border border-slate-700 p-2 text-sm">
              <label>{text('范围词缀', 'Radius modifier', '範圍詞綴')} #{index + 1}
                <select data-testid={`poe2-workshop-mod-${index}`} className={control} value={mod.id}
                  onChange={e => replace(defaultRoll(available.find(option => option.id === e.target.value)!))}>
                  {available.map(option => <option key={option.id} value={option.id}>{timeLostLabel(option, locale)}</option>)}
                </select>
              </label>
              <div className="flex flex-wrap items-center gap-2">
                {mod.min < mod.max && <label className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
                  {text('数值', 'Roll', '數值')} ({mod.min}–{mod.max})
                  <input data-testid={`poe2-workshop-roll-${index}`} className="w-20 rounded border border-slate-600 bg-slate-950 p-1 text-sm"
                    type="number" min={Math.min(mod.min, Number(value) || mod.min)} max={Math.max(mod.max, Number(value) || mod.max)} step={mod.step} value={value}
                    onChange={e => replace({ mod, value: e.currentTarget.value })}
                    onBlur={e => {
                      if (!roll.preservedSource) {
                        replace({ mod, value: String(clampTimeLostRoll({ mod, value: e.currentTarget.value })) });
                      }
                    }} />
                </label>}
                <button type="button" className="ml-auto px-2 py-1 text-xs text-rose-200 disabled:opacity-40"
                  disabled={rolls.length === 1} onClick={() => edit({ rolls: others })}>{text('移除', 'Remove')}</button>
              </div>
            </div>;
          })}
          {counts.P + counts.S < 4 && <button type="button" data-testid="poe2-workshop-add-mod"
            className="rounded border border-purple-400/50 p-2 text-sm text-purple-200 disabled:opacity-40"
            disabled={!nextMod} onClick={() => nextMod && edit({ rolls: [...rolls, defaultRoll(nextMod)] })}>
            {text('+ 添加词缀', '+ Add Mod', '+ 新增詞綴')}
          </button>}
        </>}
        {kind === 'Against the Darkness' && [bonus1, bonus2].map((value, index) => <label key={index}>{text('范围词缀', 'Radius modifier')} #{index + 1}<select className={control} value={value} onChange={e => edit(index ? { bonus2: e.target.value } : { bonus1: e.target.value })}>{[...new Set([...bonuses, value])].map(line => <option key={line} value={line}>{localizeStatLine(line, locale, 'poe2')}</option>)}</select></label>)}
        {kind !== 'Split Personality' && !affinityJewel && <div data-testid="poe2-workshop-affected" className="rounded border border-purple-500/25 p-2 text-sm" data-count={affected.length}>
          {text('范围内天赋', 'Passives in radius')}: {affected.length} · {text('核心天赋', 'Notables')}: {notableCountInRadius}<br />
          {text('已分配核心 / 小天赋', 'Allocated notables / small passives')}: {allocatedNotableCount} / {affected.filter(node => node.kind === 'small' && allocated.has(node.id)).length}
        </div>}
        {stashPreserveReason && (
          <p role="status" data-testid="poe2-workshop-stash-preserve-notice" className="rounded border border-amber-500/40 bg-amber-950/30 p-2 text-xs text-amber-200">
            {stashPreserveReason === 'variant_replacement'
              ? text(
                  '原导入珠宝包含多变体与重复词缀：保存后将创建新的独立珠宝以保留当前改动，并将原多变体珠宝完整保留在构筑暂存箱中。',
                  'The imported jewel contains selectable variants with repeated rolls: saving will create a separate replacement jewel for your edit and keep the original multi-variant jewel intact in Build Stash.',
                  '原匯入珠寶包含多變體與重複詞綴：儲存後將建立新的獨立珠寶以保留目前改動，並將原多變體珠寶完整保留在流派暫存箱中。',
                )
              : text(
                  '原导入珠宝包含工坊范围外的腐化或自定义词缀：保存后将创建新珠宝，并将原珠宝保留在构筑暂存箱中。',
                  'The imported jewel has out-of-range corrupted or custom modifiers: saving will create a replacement jewel and keep the original in Build Stash.',
                  '原匯入珠寶包含工坊範圍外的腐化或自訂詞綴：儲存後將建立新珠寶，並將原珠寶保留在流派暫存箱中。',
                )}
          </p>
        )}
        <div data-testid="poe2-workshop-worker-preview" data-ready={preview !== null} role="status" className="text-sm text-emerald-300">
          {!valid ? text('请检查珠宝参数和插槽', 'Check jewel parameters and socket', '請檢查珠寶參數和插槽') : preview ? `DPS ${preview.dps >= 0 ? '+' : ''}${preview.dps.toFixed(2)}% · EHP ${preview.ehp >= 0 ? '+' : ''}${preview.ehp.toFixed(2)}%` : error ? text('计算失败，请重试', 'Calculation failed; try again') : text('正在计算影响…', 'Calculating impact…')}
        </div>
        <button type="button" data-testid="poe2-workshop-equip" disabled={!valid || !preview} onClick={() => {
          if (!valid || !preview) return;
          // Only compatible edits that do not preserve the source in stash reuse the socketed jewel ID.
          const finalId = !doesPoe2WorkshopEditPreserveSourceInStash(effectiveItem, item)
            ? resolveReusableSocketJewelId(build, socket, 'poe2-workshop')
            : `poe2-workshop-${crypto.randomUUID()}`;
          const finalItem = { ...effectiveItem, id: finalId };
          transformBuild(cur => allocateAndSocketJewelInBuild(cur, socket, finalItem, tree, timelessData));
          savePoe2WorkshopSessionDraft(socket, finalItem, build.id);
          onClose();
        }}
          className="w-full rounded border border-purple-400/50 bg-purple-500/20 p-3 font-semibold text-purple-100 disabled:opacity-40">
          {!selectedSocketOption?.allocated && points > 0
            ? text(`制作并点亮镶嵌 (+${points} 点)`, `Allocate (+${points} pts) & socket jewel`, `製作並點亮鑲嵌 (+${points} 點)`)
            : selectedSocketOption?.occupied
              ? text('更新并镶嵌珠宝', 'Update socketed jewel', '更新並鑲嵌珠寶')
              : text('制作并镶嵌', 'Create & socket jewel', '製作並鑲嵌')}
        </button>
        {onOpenPicker && <button type="button" disabled={!selectedSocketOption} onClick={() => onOpenPicker(socket)} className="rounded border border-slate-600 p-2 text-sm disabled:opacity-40">{text('其他珠宝 / 管理插槽', 'Other jewels / manage socket')}</button>}
      </div>
    </section>
  </div>;
}

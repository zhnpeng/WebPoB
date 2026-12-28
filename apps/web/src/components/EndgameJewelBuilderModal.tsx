import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, Filter, Plus, Search, Sparkles, X } from 'lucide-react';
import { getClassesForGame, getTreeForGame } from '@webpob/data';
import { localizeStatLine, localizeText, toTraditionalZh, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../store/useWebPobStore';
import { calculateBatchInWorker } from '../workers/calcWorkerClient';
import type { TradeLeague, TradeRealm } from '../utils/itemDisplayName';
import {
  applyForbiddenPairToBuild,
  applyWatchersEyeToBuild,
  buildForbiddenTradeSearch,
  buildWatchersEyeTradeSearch,
  resolveEndgameBuilderState,
  createForbiddenJewelPair,
  createWatchersEyeItem,
  watchersEyeAtSocket,
  detectActiveWatchersEyeAuras,
  detectEquippedWatchersEyeState,
  filterForbiddenNotables,
  filterWatchersEyeMods,
  getAuraLabel,
  getWatchersEyeModLabel,
  listEndgameBuilderCandidateSockets,
  listForbiddenClassNotables,
  WATCHERS_EYE_AURA_CATALOG,
  WATCHERS_EYE_MOD_CATALOG,
  type WatchersEyeAuraId,
} from '../utils/endgameJewelBuilder';
import { describeJewelEvictionConflict } from '../utils/jewelSocketDiscovery';
import { savePoe1EndgameSessionDraft } from '../utils/jewelWorkshopSession';

export interface EndgameJewelBuilderModalProps {
  initialTab?: 'watchers' | 'forbidden';
  socketNodeId?: number;
  onClose: () => void;
}

export function EndgameJewelBuilderModal({
  initialTab,
  socketNodeId,
  onClose,
}: EndgameJewelBuilderModalProps) {
  const { build, locale, treeRevision, transformBuild } = useWebPobStore();
  const [realm, setRealm] = useState<TradeRealm>(locale === 'zh-CN' ? 'tencent' : 'intl');
  const [tradeLeague, setTradeLeague] = useState<TradeLeague>('current');
  const [notice, setNotice] = useState<string | null>(null);

  const tree = useMemo(() => {
    void treeRevision;
    return getTreeForGame('poe1', build.tree.treeVersion);
  }, [build.tree.treeVersion, treeRevision]);

  const candidateSockets = useMemo(
    () => listEndgameBuilderCandidateSockets(build, locale, tree, socketNodeId),
    [build, locale, tree, socketNodeId],
  );

  const activeAuras = useMemo(() => detectActiveWatchersEyeAuras(build), [build]);
  const forbiddenOptions = useMemo(() => listForbiddenClassNotables(build, tree), [build, tree]);
  const [initial] = useState(() =>
    resolveEndgameBuilderState(build, candidateSockets, forbiddenOptions, activeAuras, socketNodeId, initialTab));
  const [activeTab, setActiveTab] = useState<'watchers' | 'forbidden'>(initial.activeTab);

  // --- Watcher's Eye State ---
  const [matchActiveOnly, setMatchActiveOnly] = useState(initial.matchActiveOnly);
  const [auraFilter, setAuraFilter] = useState<WatchersEyeAuraId | 'ALL'>('ALL');
  const [weSearch, setWeSearch] = useState('');
  const [selectedModIds, setSelectedModIds] = useState(initial.selectedModIds);
  const [weSocketId, setWeSocketId] = useState(initial.weSocketId);
  const [weEdited, setWeEdited] = useState(false);
  const [needsWeSocket, setNeedsWeSocket] = useState(Boolean(initial.rejectedSocketId));
  const [wePreview, setWePreview] = useState<{ dpsPct: number; ehpPct: number } | null>(null);
  const [weBusy, setWeBusy] = useState(false);

  // --- Forbidden Flesh & Flame State ---
  const [forbiddenAscFilter, setForbiddenAscFilter] = useState<string>('ALL');
  const [forbiddenSearch, setForbiddenSearch] = useState('');
  const [selectedNotableId, setSelectedNotableId] = useState<number | null>(initial.selectedNotableId);
  const [ffSocket1, setFfSocket1] = useState(initial.ffSocket1);
  const [ffSocket2, setFfSocket2] = useState(initial.ffSocket2);
  const [ffPreview, setFfPreview] = useState<{ dpsPct: number; ehpPct: number } | null>(null);
  const [ffBusy, setFfBusy] = useState(false);

  const dialogRef = useRef<HTMLElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  const saveDraft = useCallback(() => {
    const draft = { activeTab, selectedModIds, selectedNotableId };
    if (activeTab === 'forbidden') {
      savePoe1EndgameSessionDraft(ffSocket1 || socketNodeId, draft, build.id);
      if (ffSocket2) savePoe1EndgameSessionDraft(ffSocket2, draft, build.id);
    } else {
      savePoe1EndgameSessionDraft(weSocketId || undefined, draft, build.id);
    }
  }, [activeTab, selectedModIds, selectedNotableId, weSocketId, ffSocket1, ffSocket2, socketNodeId, build.id]);

  // Opening a socket for inspection alone should not overwrite the last edited draft.
  const previousDraft = useRef(saveDraft);
  useEffect(() => {
    if (previousDraft.current !== saveDraft) saveDraft();
    previousDraft.current = saveDraft;
  }, [saveDraft]);

  function selectWatchersSocket(id: number) {
    if (id && !candidateSockets.some(s => s.nodeId === id)) return;
    if (id) setNeedsWeSocket(false);
    setNotice(null);
    setWeSocketId(id);
    setWeEdited(false);
    if (!id) return;
    const next = resolveEndgameBuilderState(build, candidateSockets, forbiddenOptions, activeAuras, id, initialTab);
    setSelectedModIds(next.selectedModIds);
    setMatchActiveOnly(next.matchActiveOnly);
    setAuraFilter('ALL');
    setWeSearch('');
    // After a rejected launch, choosing an Eye target must not silently select pair targets.
    if (initial.rejectedSocketId) return;
    setSelectedNotableId(next.selectedNotableId);
    setFfSocket1(next.ffSocket1);
    setFfSocket2(next.ffSocket2);
    setForbiddenAscFilter('ALL');
    setForbiddenSearch('');
    if (next.isForbidden && next.activeTab === 'forbidden') setActiveTab('forbidden');
  }

  // Keep selected notable valid if class changes
  useEffect(() => {
    if (
      selectedNotableId === null ||
      !forbiddenOptions.some((o) => o.nodeId === selectedNotableId)
    ) {
      setSelectedNotableId(forbiddenOptions[0]?.nodeId ?? null);
    }
  }, [forbiddenOptions, selectedNotableId]);

  // Keyboard Escape + Focus Trap
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeBtnRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      } else if (e.key === 'Tab') {
        const focusables = Array.from(
          dialogRef.current?.querySelectorAll<HTMLElement>(
            'button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href]',
          ) ?? [],
        ).filter((el) => el.getClientRects().length > 0);
        if (focusables.length === 0) return;
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      previous?.focus();
    };
  }, [onClose]);

  const filteredWeMods = useMemo(
    () =>
      filterWatchersEyeMods({
        auraFilter,
        matchActiveOnly,
        activeAuras,
        searchQuery: weSearch,
      }),
    [auraFilter, matchActiveOnly, activeAuras, weSearch],
  );

  const sourceEye = watchersEyeAtSocket(build, weSocketId);
  const customLines = useMemo(() => detectEquippedWatchersEyeState(sourceEye)?.unrecognizedLines ?? [], [sourceEye]);
  const unchangedEye = weEdited ? undefined : sourceEye;
  const needsPairSockets = Boolean(initial.rejectedSocketId && (
    ffSocket1 === ffSocket2 || ![ffSocket1, ffSocket2].every(id => candidateSockets.some(s => s.nodeId === id))
  ));
  const socketPrompt = uiText(locale, '请选择目标珠宝插槽', 'Select a target jewel socket', '請選擇目標珠寶插槽');
  const canSaveEye = !needsWeSocket && (Boolean(unchangedEye) || selectedModIds.length > 0);
  const wePreviewItem = useMemo(
    () => unchangedEye ?? createWatchersEyeItem(selectedModIds, '__we_preview_item'),
    [selectedModIds, unchangedEye],
  );
  const weConflict = weSocketId > 0
    ? describeJewelEvictionConflict(build, tree, weSocketId, wePreviewItem, locale)
    : null;

  // Live Worker ΔDPS / ΔEHP for Watcher's Eye
  useEffect(() => {
    if (activeTab !== 'watchers' || !canSaveEye) {
      setWePreview(null);
      setWeBusy(false);
      return;
    }
    let alive = true;
    setWePreview(null);
    setWeBusy(true);
    const fallbackTreeSocket = weSocketId || candidateSockets[0]?.nodeId || 0;
    const timer = window.setTimeout(() => {
      if (fallbackTreeSocket <= 0) {
        if (alive) {
          setWePreview({ dpsPct: 0, ehpPct: 0 });
          setWeBusy(false);
        }
        return;
      }
      const nextBuild = applyWatchersEyeToBuild(build, wePreviewItem, fallbackTreeSocket).build;
      void calculateBatchInWorker(
        [
          { key: 'before', build },
          { key: 'after', build: nextBuild },
        ],
        locale,
      )
        .then((res) => {
          if (!alive) return;
          const before = res.before!;
          const after = res.after!;
          const baseDps = before.offence.fullDps ?? before.offence.totalDps;
          const nextDps = after.offence.fullDps ?? after.offence.totalDps;
          const baseEhp = before.defence.effectiveHitPool;
          const nextEhp = after.defence.effectiveHitPool;
          setWePreview({
            dpsPct: baseDps > 0 ? ((nextDps - baseDps) / baseDps) * 100 : 0,
            ehpPct: baseEhp > 0 ? ((nextEhp - baseEhp) / baseEhp) * 100 : 0,
          });
        })
        .catch(() => {
          if (alive) setWePreview({ dpsPct: 0, ehpPct: 0 });
        })
        .finally(() => {
          if (alive) setWeBusy(false);
        });
    }, 120);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [activeTab, build, locale, canSaveEye, candidateSockets, wePreviewItem, weSocketId]);

  const filteredForbidden = useMemo(
    () =>
      filterForbiddenNotables(forbiddenOptions, {
        ascendancyFilter: forbiddenAscFilter,
        searchQuery: forbiddenSearch,
      }),
    [forbiddenOptions, forbiddenAscFilter, forbiddenSearch],
  );

  const selectedForbiddenOption = useMemo(
    () => forbiddenOptions.find((o) => o.nodeId === selectedNotableId) ?? null,
    [forbiddenOptions, selectedNotableId],
  );

  const ffPreviewPair = useMemo(() => activeTab === 'forbidden' && selectedForbiddenOption && !needsPairSockets
    ? createForbiddenJewelPair(selectedForbiddenOption.name.en, {
        flameId: '__ff_preview_flame', fleshId: '__ff_preview_flesh',
      })
    : null, [activeTab, selectedForbiddenOption, needsPairSockets]);
  const conflictingSockets = useMemo(() => {
    if (!ffPreviewPair || !ffSocket1 || !ffSocket2) return '';
    const opts = { excludeSocketNodeIds: [ffSocket1, ffSocket2] };
    const conflicts = [
      describeJewelEvictionConflict(build, tree, ffSocket1, ffPreviewPair.flame, locale, opts),
      describeJewelEvictionConflict(build, tree, ffSocket2, ffPreviewPair.flesh, locale, opts),
    ];
    return [...new Set(conflicts.flatMap(conflict => conflict?.conflictingSocketIds ?? []))]
      .map(id => `#${id}`).join(locale === 'en' ? ', ' : '、');
  }, [build, tree, ffSocket1, ffSocket2, ffPreviewPair, locale]);

  // Live Worker ΔDPS / ΔEHP for Forbidden Flesh + Flame Pair
  useEffect(() => {
    if (!ffPreviewPair) {
      setFfPreview(null);
      setFfBusy(false);
      return;
    }
    let alive = true;
    setFfPreview(null);
    setFfBusy(true);
    const timer = window.setTimeout(() => {
      const applied = applyForbiddenPairToBuild(build, ffPreviewPair, {
        socket1: ffSocket1 || undefined,
        socket2: ffSocket2 || undefined,
        tree,
      });
      void calculateBatchInWorker(
        [
          { key: 'before', build },
          { key: 'after', build: applied.build },
        ],
        locale,
      )
        .then((res) => {
          if (!alive) return;
          const before = res.before!;
          const after = res.after!;
          const baseDps = before.offence.fullDps ?? before.offence.totalDps;
          const nextDps = after.offence.fullDps ?? after.offence.totalDps;
          const baseEhp = before.defence.effectiveHitPool;
          const nextEhp = after.defence.effectiveHitPool;
          setFfPreview({
            dpsPct: baseDps > 0 ? ((nextDps - baseDps) / baseDps) * 100 : 0,
            ehpPct: baseEhp > 0 ? ((nextEhp - baseEhp) / baseEhp) * 100 : 0,
          });
        })
        .catch(() => {
          if (alive) setFfPreview({ dpsPct: 0, ehpPct: 0 });
        })
        .finally(() => {
          if (alive) setFfBusy(false);
        });
    }, 120);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [build, ffSocket1, ffSocket2, locale, ffPreviewPair, tree]);

  const toggleWeMod = (modId: string) => {
    setNotice(null);
    setWeEdited(true);
    setSelectedModIds((prev) => {
      if (prev.includes(modId)) {
        return prev.filter((id) => id !== modId);
      }
      if (prev.length >= 3) {
        return [...prev.slice(1), modId];
      }
      return [...prev, modId];
    });
  };

  const copyText = async (text: string, msg: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(msg);
    } catch {
      setNotice(msg);
    }
  };

  const handleEquipWatchersEye = (socketTarget: number | null) => {
    if (!canSaveEye) return;
    const item = unchangedEye ?? createWatchersEyeItem(selectedModIds, `watchers-eye-${crypto.randomUUID()}`);
    saveDraft();
    let applied = false;
    transformBuild((cur) => {
      const result = applyWatchersEyeToBuild(cur, item, socketTarget);
      applied = result.build !== cur;
      return result.build;
    });
    if (!applied) {
      setNotice(uiText(locale, '无法到达所选插槽。', 'The selected socket is unreachable.', '無法到達所選插槽。'));
      return;
    }
    setNotice(
      socketTarget && socketTarget > 0
        ? uiText(
            locale,
            `已生成守望之眼并镶嵌至插槽 #${socketTarget}`,
            `Socketed Watcher's Eye into Socket #${socketTarget}`,
            `已產生看守之眼並鑲嵌至插槽 #${socketTarget}`,
          )
        : uiText(
            locale,
            '已生成守望之眼并加入装备库',
            "Added Watcher's Eye to Build Items",
            '已產生看守之眼並加入裝備庫',
          ),
    );
  };

  const handleEquipForbiddenPair = (itemsOnly: boolean) => {
    if (!selectedForbiddenOption || (!itemsOnly && needsPairSockets)) return;
    const pair = createForbiddenJewelPair(selectedForbiddenOption.name.en, {
      flameId: `forbidden-flame-${crypto.randomUUID()}`,
      fleshId: `forbidden-flesh-${crypto.randomUUID()}`,
    });
    saveDraft();
    let applied = false;
    let outcomeSockets: [number, number] | null = null;
    transformBuild((cur) => {
      const res = applyForbiddenPairToBuild(cur, pair, {
        socket1: ffSocket1 || undefined,
        socket2: ffSocket2 || undefined,
        itemsOnly,
        tree,
      });
      applied = res.build !== cur;
      outcomeSockets = res.usedSockets;
      return res.build;
    });
    if (!applied) {
      setNotice(uiText(locale, '无法到达所选插槽。', 'The selected sockets are unreachable.', '無法到達所選插槽。'));
      return;
    }
    const notableDisplay = localizeText(selectedForbiddenOption.name, locale);
    setNotice(
      outcomeSockets
        ? uiText(
            locale,
            `已镶嵌禁断之火 & 禁断之肉（#${outcomeSockets[0]} / #${outcomeSockets[1]}）· 激活【${notableDisplay}】`,
            `Socketed Forbidden Flame & Flesh (#${outcomeSockets[0]} / #${outcomeSockets[1]}) · Allocated ${notableDisplay}`,
            `已鑲嵌禁斷之火 & 禁斷之肉（#${outcomeSockets[0]} / #${outcomeSockets[1]}）· 配置【${notableDisplay}】`,
          )
        : uiText(
            locale,
            `已将【${notableDisplay}】禁断对珠加入装备库（分配 2 个珠宝槽即可镶嵌生效）`,
            `Added Forbidden Flame & Flesh (${notableDisplay}) to Build Items`,
            `已將【${notableDisplay}】禁斷對珠加入裝備庫（配置 2 個珠寶插槽即可鑲嵌生效）`,
          ),
    );
  };

  const currentClassDef = useMemo(() => {
    const classes = getClassesForGame('poe1');
    return (
      classes.find((c) => c.id.toLowerCase() === (build.classId ?? '').trim().toLowerCase()) ??
      classes[0]
    );
  }, [build.classId]);

  const siblingAscTabs = useMemo(() => {
    const seen = new Map<string, string>();
    for (const opt of forbiddenOptions) {
      if (!seen.has(opt.ascendancyId)) {
        seen.set(opt.ascendancyId, localizeText(opt.ascendancyName, locale));
      }
    }
    return Array.from(seen.entries());
  }, [forbiddenOptions, locale]);

  const weTrade = useMemo(
    () =>
      buildWatchersEyeTradeSearch({
        modIds: selectedModIds,
        realm,
        league: tradeLeague,
      }),
    [selectedModIds, realm, tradeLeague],
  );

  const formatPct = (val: number) => `${val >= 0 ? '+' : ''}${val.toFixed(2)}%`;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-2 sm:p-5"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="endgame-jewel-builder-title"
        data-testid="endgame-jewel-builder-modal"
        className="flex max-h-[92dvh] w-full max-w-4xl min-w-0 flex-col overflow-hidden rounded-xl border border-amber-500/40 bg-[#0e121d] text-zinc-200 shadow-2xl"
      >
        {/* Header */}
        <div className="flex min-w-0 items-center justify-between gap-2 border-b border-[#252c40] px-3 py-2.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2">
            <Sparkles className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
            <h2
              id="endgame-jewel-builder-title"
              className="min-w-0 truncate text-sm sm:text-base font-bold text-amber-200"
            >
              {uiText(
                locale,
                '终局传奇珠宝工坊 — 守望之眼 & 禁断对珠',
                "Endgame Jewel Builder — Watcher's Eye & Forbidden Pair",
                '終局傳奇珠寶工坊 — 看守之眼 & 禁斷對珠',
              )}
            </h2>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            data-testid="endgame-jewel-close-btn"
            onClick={onClose}
            aria-label={uiText(locale, '关闭', 'Close', '關閉')}
            className="rounded border border-[#2f3852] px-2 py-1 text-xs text-zinc-300 hover:bg-white/10 cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Mode Tabs + Trade Realm / League Bar */}
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-[#22283a] bg-[#121726] px-3 py-2 sm:px-5 text-xs">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="endgame-tab-watchers"
              aria-pressed={activeTab === 'watchers'}
              onClick={() => {
                setActiveTab('watchers');
                setNotice(null);
              }}
              className={`rounded border px-3 py-1.5 font-semibold cursor-pointer ${
                activeTab === 'watchers'
                  ? 'border-sky-400/60 bg-sky-500/20 text-sky-200'
                  : 'border-[#2b334b] bg-[#0e1320] text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {uiText(
                locale,
                '守望之眼 (三相珠宝)',
                "Watcher's Eye (Prismatic)",
                '看守之眼 (三相珠寶)',
              )}
            </button>
            <button
              type="button"
              data-testid="endgame-tab-forbidden"
              aria-pressed={activeTab === 'forbidden'}
              onClick={() => {
                setActiveTab('forbidden');
                setNotice(null);
              }}
              className={`rounded border px-3 py-1.5 font-semibold cursor-pointer ${
                activeTab === 'forbidden'
                  ? 'border-rose-400/60 bg-rose-500/20 text-rose-200'
                  : 'border-[#2b334b] bg-[#0e1320] text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {uiText(
                locale,
                '禁断之肉 & 禁断之火',
                'Forbidden Flesh & Flame',
                '禁斷之肉 & 禁斷之火',
              )}
            </button>
          </div>

          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <label className="flex min-w-0 items-center gap-1 text-[11px] text-zinc-400">
              <span>{uiText(locale, '服区', 'Realm', '伺服器')}</span>
              <select
                data-testid="endgame-trade-realm-select"
                value={realm}
                onChange={(e) => setRealm(e.target.value as TradeRealm)}
                className="pob-input min-w-0 max-w-full rounded px-2 py-1 text-xs"
              >
                <option value="intl">
                  {uiText(locale, '国际服', 'International', '國際服')}
                </option>
                <option value="tencent">
                  {uiText(locale, '腾讯国服', 'Tencent CN', '騰訊國服')}
                </option>
              </select>
            </label>
            <label className="flex min-w-0 items-center gap-1 text-[11px] text-zinc-400">
              <span>{uiText(locale, '赛季', 'League', '賽季')}</span>
              <select
                data-testid="endgame-trade-league-select"
                value={tradeLeague}
                onChange={(e) => setTradeLeague(e.target.value as TradeLeague)}
                className="pob-input min-w-0 max-w-full rounded px-2 py-1 text-xs"
              >
                <option value="current">
                  {uiText(locale, '当前赛季 (自动)', 'Current League (Auto)', '當前賽季 (自動)')}
                </option>
                <option value="standard">
                  {uiText(locale, '永久区', 'Standard', '標準模式 (永久)')}
                </option>
              </select>
            </label>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-3 sm:p-5 space-y-3 text-xs">
          {notice && (
            <div
              role="status"
              data-testid="endgame-jewel-notice"
              className="rounded border border-emerald-500/40 bg-emerald-950/30 px-3 py-2 text-emerald-200 break-words"
            >
              {notice}
            </div>
          )}

          {(activeTab === 'watchers' ? needsWeSocket : needsPairSockets) && (
            <p role="status" data-testid="endgame-unsupported-socket-notice"
              className="min-w-0 break-words rounded border border-amber-500/40 p-2 text-xs text-amber-200">
              {uiText(locale,
                `插槽 #${initial.rejectedSocketId} 不支持这些珠宝。请手动选择目标插槽后再镶嵌。`,
                `Socket #${initial.rejectedSocketId} does not support these jewels. Choose the target sockets before equipping.`,
                `插槽 #${initial.rejectedSocketId} 不支援這些珠寶。請手動選擇目標插槽後再鑲嵌。`)}
            </p>
          )}

          {activeTab === 'watchers' ? (
            <div className="min-w-0 space-y-3">
              {/* Active Auras Smart Filter Bar */}
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-[#262e45] bg-[#121725] p-2.5">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="watchers-match-active-toggle"
                    aria-pressed={matchActiveOnly}
                    onClick={() => setMatchActiveOnly((v) => !v)}
                    className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 font-semibold cursor-pointer ${
                      matchActiveOnly
                        ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
                        : 'border-[#2d3650] bg-[#0d111b] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <Filter className="h-3 w-3 shrink-0" aria-hidden="true" />
                    {uiText(
                      locale,
                      '仅看我开启的光环',
                      'Match My Active Auras',
                      '僅看我開啟的光環',
                    )}
                  </button>
                  {activeAuras.length > 0 ? (
                    <div className="flex min-w-0 flex-wrap items-center gap-1">
                      {activeAuras.map((auraId) => (
                        <span
                          key={auraId}
                          className="rounded border border-emerald-500/35 bg-emerald-950/30 px-2 py-0.5 text-[11px] text-emerald-200"
                        >
                          {getAuraLabel(auraId, locale)}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="text-[11px] text-zinc-400">
                      {uiText(
                        locale,
                        '当前 BD 未检测到开启的光环技能',
                        'No active Watcher’s Eye auras detected on build',
                        '目前 BD 未偵測到開啟的光環技能',
                      )}
                    </span>
                  )}
                </div>

                <div className="flex min-w-0 flex-wrap items-center gap-2 w-full sm:w-auto">
                  <select
                    data-testid="watchers-aura-select"
                    aria-label={uiText(locale, '按光环筛选', 'Filter by Aura', '依光環篩選')}
                    value={auraFilter}
                    onChange={(e) => setAuraFilter(e.target.value as WatchersEyeAuraId | 'ALL')}
                    className="pob-input min-w-0 max-w-full rounded px-2 py-1 text-xs"
                  >
                    <option value="ALL">
                      {uiText(locale, '全部光环 (17)', 'All Auras (17)', '全部光環 (17)')}
                    </option>
                    {WATCHERS_EYE_AURA_CATALOG.map((meta) => (
                      <option key={meta.id} value={meta.id}>
                        {getAuraLabel(meta.id, locale)}
                      </option>
                    ))}
                  </select>

                  <div className="relative min-w-0 flex-1 basis-40 sm:w-52">
                    <Search
                      className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400"
                      aria-hidden="true"
                    />
                    <input
                      type="text"
                      data-testid="watchers-mod-search"
                      value={weSearch}
                      onChange={(e) => setWeSearch(e.target.value)}
                      placeholder={uiText(
                        locale,
                        '搜索光环或词缀...',
                        'Search aura or mod...',
                        '搜尋光環或詞綴...',
                      )}
                      className="pob-input w-full min-w-0 max-w-full rounded py-1 pl-7 pr-2 text-xs"
                    />
                  </div>
                </div>
              </div>

              {/* Selected 2-3 Mods Preview Card */}
              <div className="rounded-lg border border-orange-500/35 bg-[#0b0e16] p-3 space-y-2">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-orange-300">
                    {uiText(
                      locale,
                      `已选词缀 (${selectedModIds.length} / 3) · 守望之眼 (三相珠宝)`,
                      `Selected Mods (${selectedModIds.length} / 3) · Watcher's Eye`,
                      `已選詞綴 (${selectedModIds.length} / 3) · 看守之眼 (三相珠寶)`,
                    )}
                  </div>
                  <div
                    data-testid="watchers-worker-preview"
                    data-ready={wePreview !== null && !weBusy}
                    role="status"
                    className="font-mono text-xs text-emerald-300"
                  >
                    {wePreview && !weBusy
                      ? `DPS ${formatPct(wePreview.dpsPct)} · EHP ${formatPct(wePreview.ehpPct)}`
                      : uiText(locale, '正在计算收益…', 'Calculating impact…', '正在計算收益…')}
                  </div>
                </div>

                {customLines.length > 0 && (
                  <div role="status" data-testid="endgame-watchers-uncatalogued-notice"
                    className="min-w-0 break-words rounded border border-sky-500/40 p-2 text-sky-200">
                    {uiText(locale,
                      '下列词缀未收录。直接保存会原样保留这颗珠宝。更改词缀后保存会镶嵌新珠宝，原珠宝将保留在装备库中。',
                      'These modifiers are outside the catalog. Saving without edits keeps this jewel intact. Changing modifiers equips a new jewel and keeps the original in Build Stash.',
                      '下列詞綴未收錄。直接儲存會原樣保留這顆珠寶。變更詞綴後儲存會鑲嵌新珠寶，原珠寶將保留在裝備庫中。')}
                    <ul className="mt-1 list-disc pl-4">
                      {customLines.map((line, index) => {
                        const label = localizeStatLine(line, locale, 'poe1');
                        return <li key={index}>{locale === 'zh-TW' ? toTraditionalZh(label) : label}</li>;
                      })}
                    </ul>
                  </div>
                )}
                {selectedModIds.length === 0 && !unchangedEye ? (
                  <p className="text-zinc-500">
                    {uiText(
                      locale,
                      '请从下方列表中点击选择 1–3 条光环词缀。',
                      'Pick 1–3 aura modifiers from the catalog below.',
                      '請從下方清單點擊選擇 1–3 條光環詞綴。',
                    )}
                  </p>
                ) : (
                  <div className="space-y-1">
                    {selectedModIds.map((id) => {
                      const entry = WATCHERS_EYE_MOD_CATALOG.find((m) => m.id === id);
                      if (!entry) return null;
                      return (
                        <div
                          key={id}
                          className="flex min-w-0 items-center justify-between gap-2 rounded bg-[#141a2a] px-2.5 py-1.5 text-indigo-200"
                        >
                          <span className="min-w-0 break-words">
                            <span className="mr-1.5 rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-200">
                              {getAuraLabel(entry.aura, locale)}
                            </span>
                            {getWatchersEyeModLabel(entry, locale)}
                          </span>
                          <button
                            type="button"
                            onClick={() => toggleWeMod(id)}
                            aria-label={uiText(locale, '移除', 'Remove', '移除')}
                            className="shrink-0 text-zinc-400 hover:text-rose-300 cursor-pointer"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Mod Selection List */}
              <div className="max-h-64 overflow-y-auto rounded-lg border border-[#252c40] bg-[#101522] p-1.5 space-y-1">
                {filteredWeMods.length === 0 ? (
                  <div className="p-4 text-center text-zinc-400 space-y-2">
                    <p>
                      {uiText(
                        locale,
                        '没有匹配的光环词缀。',
                        'No Watcher’s Eye modifiers match the current filter.',
                        '沒有符合的光環詞綴。',
                      )}
                    </p>
                    {matchActiveOnly && (
                      <button
                        type="button"
                        onClick={() => setMatchActiveOnly(false)}
                        className="rounded border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-amber-200 cursor-pointer"
                      >
                        {uiText(locale, '查看全部 17 光环词缀', 'Show All 17 Auras', '檢視全部 17 光環詞綴')}
                      </button>
                    )}
                  </div>
                ) : (
                  filteredWeMods.map((mod) => {
                    const selected = selectedModIds.includes(mod.id);
                    const auraMeta = WATCHERS_EYE_AURA_CATALOG.find((a) => a.id === mod.aura);
                    const auraActive = activeAuras.includes(mod.aura);
                    return (
                      <button
                        key={mod.id}
                        type="button"
                        data-testid="watchers-mod-option"
                        aria-pressed={selected}
                        onClick={() => toggleWeMod(mod.id)}
                        className={`flex w-full min-w-0 items-start justify-between gap-2 rounded border px-2.5 py-2 text-left transition-colors cursor-pointer ${
                          selected
                            ? 'border-sky-400/60 bg-sky-500/15 text-sky-100'
                            : 'border-transparent hover:bg-white/5 text-zinc-200'
                        }`}
                      >
                        <div className="min-w-0 flex-1 break-words">
                          <div className="flex flex-wrap items-center gap-1.5 mb-0.5">
                            <span
                              className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                                auraMeta?.color ?? 'border-zinc-600 text-zinc-300'
                              }`}
                            >
                              {getAuraLabel(mod.aura, locale)}
                            </span>
                            {auraActive && (
                              <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                                {uiText(locale, '已开启', 'Active', '已開啟')}
                              </span>
                            )}
                          </div>
                          <div className="leading-snug">{getWatchersEyeModLabel(mod, locale)}</div>
                        </div>
                        <span
                          className={`mt-0.5 inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] ${
                            selected
                              ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                              : 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                          }`}
                        >
                          {selected ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                          {selected
                            ? uiText(locale, '已选', 'Picked', '已選')
                            : uiText(locale, '选择', 'Pick', '選擇')}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>

              {weConflict && (
                <p role="status" data-testid="endgame-watchers-limit-conflict"
                  className="min-w-0 break-words rounded border border-amber-500/40 p-2 text-xs text-amber-200">
                  {weConflict.message}
                </p>
              )}

              {/* Socket & Trade Actions */}
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-[#262e45] bg-[#121725] p-3">
                <label className="flex min-w-0 flex-1 basis-52 items-center gap-2">
                  <span className="shrink-0 text-zinc-400">
                    {uiText(locale, '目标插槽', 'Target Socket', '目標插槽')}
                  </span>
                  <select
                    data-testid="watchers-socket-select"
                    value={weSocketId}
                    onChange={(e) => selectWatchersSocket(Number(e.target.value))}
                    className="pob-input min-w-0 flex-1 max-w-full rounded px-2 py-1.5 text-xs"
                  >
                    <option value={0} disabled={needsWeSocket}>
                      {needsWeSocket ? socketPrompt : uiText(
                        locale,
                        '仅加入装备库 (不覆盖插槽)',
                        'Add to Build Items Only',
                        '僅加入裝備庫 (不覆蓋插槽)',
                      )}
                    </option>
                    {candidateSockets.map((s) => (
                      <option key={s.nodeId} value={s.nodeId}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="watchers-equip-btn"
                    disabled={!canSaveEye}
                    onClick={() => handleEquipWatchersEye(weSocketId > 0 ? weSocketId : null)}
                    className="rounded border border-amber-400/60 bg-amber-500/25 hover:bg-amber-500/35 px-3 py-1.5 font-semibold text-amber-100 disabled:opacity-40 cursor-pointer"
                  >
                    {weSocketId > 0 || needsWeSocket
                      ? uiText(locale, '生成并镶嵌', 'Create & Socket', '產生並鑲嵌')
                      : uiText(locale, '加入装备库', 'Add to Items', '加入裝備庫')}
                  </button>
                  <button
                    type="button"
                    data-testid="watchers-copy-trade-btn"
                    disabled={selectedModIds.length === 0}
                    onClick={() =>
                      void copyText(
                        weTrade.tradeUrl,
                        uiText(
                          locale,
                          '已复制官方市集搜索链接',
                          'Copied official Trade search URL',
                          '已複製官方市集搜尋連結',
                        ),
                      )
                    }
                    className="inline-flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 px-2.5 py-1.5 text-sky-200 disabled:opacity-40 cursor-pointer"
                  >
                    <Copy className="h-3.5 w-3.5 shrink-0" />
                    {uiText(locale, '复制市集链接', 'Copy Trade URL', '複製市集連結')}
                  </button>
                  <a
                    data-testid="watchers-open-trade-btn"
                    href={weTrade.tradeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 px-2.5 py-1.5 text-sky-200"
                  >
                    <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                    {uiText(locale, '打开市集', 'Open Trade', '打開市集')}
                  </a>
                </div>
              </div>
            </div>
          ) : (
            /* Forbidden Flesh & Forbidden Flame Tab */
            <div className="min-w-0 space-y-3">
              {/* Base Class Sibling Filter Bar */}
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-[#262e45] bg-[#121725] p-2.5">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <span className="rounded border border-rose-500/35 bg-rose-950/30 px-2 py-0.5 font-semibold text-rose-200">
                    {uiText(locale, '基础职业：', 'Base Class: ', '基礎職業：')}
                    {currentClassDef ? localizeText(currentClassDef.name, locale) : build.classId}
                  </span>
                  <button
                    type="button"
                    data-testid="forbidden-asc-filter-ALL"
                    aria-pressed={forbiddenAscFilter === 'ALL'}
                    onClick={() => setForbiddenAscFilter('ALL')}
                    className={`rounded border px-2 py-1 text-[11px] cursor-pointer ${
                      forbiddenAscFilter === 'ALL'
                        ? 'border-amber-400/60 bg-amber-500/20 text-amber-200 font-semibold'
                        : 'border-[#2c344d] bg-[#0d111b] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {uiText(
                      locale,
                      `全部同源升华 (${forbiddenOptions.length})`,
                      `All Sibling Notables (${forbiddenOptions.length})`,
                      `全部同源昇華 (${forbiddenOptions.length})`,
                    )}
                  </button>
                  {siblingAscTabs.map(([ascId, ascLabel]) => (
                    <button
                      key={ascId}
                      type="button"
                      data-testid={`forbidden-asc-filter-${ascId}`}
                      aria-pressed={forbiddenAscFilter === ascId}
                      onClick={() => setForbiddenAscFilter(ascId)}
                      className={`rounded border px-2 py-1 text-[11px] cursor-pointer ${
                        forbiddenAscFilter === ascId
                          ? 'border-amber-400/60 bg-amber-500/20 text-amber-200 font-semibold'
                          : 'border-[#2c344d] bg-[#0d111b] text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {ascLabel}
                    </button>
                  ))}
                </div>

                <div className="relative min-w-0 flex-1 basis-44 sm:max-w-xs">
                  <Search
                    className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    data-testid="forbidden-search-input"
                    value={forbiddenSearch}
                    onChange={(e) => setForbiddenSearch(e.target.value)}
                    placeholder={uiText(
                      locale,
                      '搜索升华天赋或属性...',
                      'Search notable or stat...',
                      '搜尋昇華天賦或屬性...',
                    )}
                    className="pob-input w-full min-w-0 max-w-full rounded py-1 pl-7 pr-2 text-xs"
                  />
                </div>
              </div>

              {/* Selected Notable Live Worker Impact Banner */}
              {selectedForbiddenOption && (
                <div className="rounded-lg border border-rose-500/35 bg-[#0b0e16] p-3 space-y-2">
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-bold text-rose-300 text-sm">
                        {localizeText(selectedForbiddenOption.name, locale)}
                      </span>
                      <span className="ml-2 rounded border border-purple-500/35 bg-purple-950/30 px-1.5 py-0.5 text-[10px] text-purple-200">
                        {localizeText(selectedForbiddenOption.ascendancyName, locale)}
                      </span>
                    </div>
                    <div
                      data-testid="forbidden-worker-preview"
                      data-ready={ffPreview !== null && !ffBusy}
                      role="status"
                      className="font-mono text-xs text-emerald-300"
                    >
                      {ffPreview && !ffBusy
                        ? `DPS ${formatPct(ffPreview.dpsPct)} · EHP ${formatPct(ffPreview.ehpPct)}`
                        : uiText(locale, '正在计算收益…', 'Calculating impact…', '正在計算收益…')}
                    </div>
                  </div>
                  <div className="space-y-0.5 text-indigo-200">
                    {(locale === 'en'
                      ? selectedForbiddenOption.statsEn
                      : locale === 'zh-TW'
                        ? selectedForbiddenOption.statsZhTw
                        : selectedForbiddenOption.statsZhCn
                    ).map((st, idx) => (
                      <div key={idx} className="break-words">
                        • {st}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Selectable Class-Sibling Ascendancy Notables List */}
              <div className="max-h-64 overflow-y-auto rounded-lg border border-[#252c40] bg-[#101522] p-1.5 space-y-1.5">
                {filteredForbidden.length === 0 ? (
                  <div className="p-4 text-center text-zinc-400">
                    {uiText(
                      locale,
                      '未找到匹配的未分配同源升华核心天赋。',
                      'No matching unallocated sibling ascendancy notables found.',
                      '找不到符合的未配置同源昇華核心天賦。',
                    )}
                  </div>
                ) : (
                  filteredForbidden.map((opt) => {
                    const isSelected = opt.nodeId === selectedNotableId;
                    const statLines =
                      locale === 'en'
                        ? opt.statsEn
                        : locale === 'zh-TW'
                          ? opt.statsZhTw
                          : opt.statsZhCn;
                    return (
                      <button
                        key={opt.nodeId}
                        type="button"
                        data-testid="forbidden-notable-row"
                        data-notable-en={opt.name.en}
                        aria-pressed={isSelected}
                        onClick={() => {
                          setSelectedNotableId(opt.nodeId);
                          setNotice(null);
                        }}
                        className={`block w-full min-w-0 rounded border p-2.5 text-left transition-colors cursor-pointer ${
                          isSelected
                            ? 'border-rose-400/70 bg-rose-500/15'
                            : 'border-[#22293d] hover:bg-white/5'
                        }`}
                      >
                        <div className="flex min-w-0 flex-wrap items-center justify-between gap-1.5 mb-1">
                          <span className="font-semibold text-amber-200 break-words">
                            {localizeText(opt.name, locale)}
                          </span>
                          <span className="rounded border border-purple-500/30 bg-purple-950/25 px-1.5 py-0.5 text-[10px] text-purple-200">
                            {localizeText(opt.ascendancyName, locale)}
                          </span>
                        </div>
                        <div className="space-y-0.5 text-[11px] text-zinc-300">
                          {statLines.map((line, i) => (
                            <p key={i} className="break-words leading-snug">
                              • {line}
                            </p>
                          ))}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              {/* Dual Socket Selectors + 1-Click Equip Pair + Official Trade Links */}
              <div className="rounded-lg border border-[#262e45] bg-[#121725] p-3 space-y-2.5">
                {candidateSockets.length >= 2 ? (
                  <div className="grid min-w-0 grid-cols-1 sm:grid-cols-2 gap-2">
                    <label className="grid min-w-0 gap-1 text-[11px] text-zinc-400">
                      <span>
                        {uiText(
                          locale,
                          '禁断之火插槽 (赤红珠宝)',
                          'Forbidden Flame Socket (Crimson)',
                          '禁斷之火插槽 (赤紅珠寶)',
                        )}
                      </span>
                      <select
                        data-testid="forbidden-socket-1"
                        value={ffSocket1}
                        onChange={(e) => {
                          const id = Number(e.target.value);
                          if (id === ffSocket2) setFfSocket2(ffSocket1);
                          setFfSocket1(id);
                        }}
                        className="pob-input min-w-0 max-w-full rounded px-2 py-1 text-xs text-zinc-200"
                      >
                        {!ffSocket1 && <option value={0} disabled>{socketPrompt}</option>}
                        {candidateSockets.map((s) => (
                          <option key={s.nodeId} value={s.nodeId}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="grid min-w-0 gap-1 text-[11px] text-zinc-400">
                      <span>
                        {uiText(
                          locale,
                          '禁断之肉插槽 (钴蓝珠宝)',
                          'Forbidden Flesh Socket (Cobalt)',
                          '禁斷之肉插槽 (鈷藍珠寶)',
                        )}
                      </span>
                      <select
                        data-testid="forbidden-socket-2"
                        value={ffSocket2}
                        onChange={(e) => setFfSocket2(Number(e.target.value))}
                        className="pob-input min-w-0 max-w-full rounded px-2 py-1 text-xs text-zinc-200"
                      >
                        {!ffSocket2 && <option value={0} disabled>{socketPrompt}</option>}
                        {candidateSockets
                          .filter((s) => s.nodeId !== ffSocket1)
                          .map((s) => (
                            <option key={s.nodeId} value={s.nodeId}>
                              {s.label}
                            </option>
                          ))}
                      </select>
                    </label>
                  </div>
                ) : (
                  <p className="text-[11px] text-amber-200/90">
                    {uiText(
                      locale,
                      '可用珠宝插槽不足两个，两颗禁断珠宝将加入装备库。',
                      'Fewer than two sockets are reachable. Both jewels will be added to Build Items.',
                      '可用珠寶插槽不足兩個，兩顆禁斷珠寶將加入裝備庫。',
                    )}
                  </p>
                )}

                {conflictingSockets && (
                  <p role="status" data-testid="endgame-forbidden-limit-conflict"
                    className="min-w-0 break-words rounded border border-amber-500/40 p-2 text-xs text-amber-200">
                    {uiText(locale,
                      `镶嵌后将自动取下插槽 ${conflictingSockets} 中的禁断珠宝，并将其放入装备库。`,
                      `Equipping this pair will automatically unsocket the Forbidden jewels in ${conflictingSockets} and move them to Build Stash.`,
                      `鑲嵌後將自動取下插槽 ${conflictingSockets} 中的禁斷珠寶，並將其放入裝備庫。`)}
                  </p>
                )}

                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="forbidden-equip-pair-btn"
                      disabled={!selectedForbiddenOption || needsPairSockets}
                      onClick={() => handleEquipForbiddenPair(false)}
                      className="rounded border border-rose-400/60 bg-rose-500/25 hover:bg-rose-500/35 px-3 py-1.5 font-semibold text-rose-100 disabled:opacity-40 cursor-pointer"
                    >
                      {candidateSockets.length >= 2
                        ? uiText(
                            locale,
                            '一键装备禁断对珠 (双插槽)',
                            '1-Click Equip Pair (2 Sockets)',
                            '一鍵裝備禁斷對珠 (雙插槽)',
                          )
                        : uiText(
                            locale,
                            '一键生成禁断对珠至装备库',
                            '1-Click Add Pair to Items',
                            '一鍵產生禁斷對珠至裝備庫',
                          )}
                    </button>
                    {candidateSockets.length >= 2 && (
                      <button
                        type="button"
                        data-testid="forbidden-add-items-btn"
                        disabled={!selectedForbiddenOption}
                        onClick={() => handleEquipForbiddenPair(true)}
                        className="rounded border border-[#323b56] bg-[#171d2e] hover:bg-[#1f273d] px-2.5 py-1.5 text-zinc-200 disabled:opacity-40 cursor-pointer"
                      >
                        {uiText(locale, '仅加入装备库', 'Add Both to Items', '僅加入裝備庫')}
                      </button>
                    )}
                  </div>

                  {selectedForbiddenOption && (
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="forbidden-copy-flame-trade-btn"
                        onClick={() => {
                          const tSearch = buildForbiddenTradeSearch({
                            option: selectedForbiddenOption,
                            which: 'flame',
                            realm,
                            league: tradeLeague,
                          });
                          void copyText(
                            tSearch.tradeUrl,
                            uiText(
                              locale,
                              '已复制禁断之火官方市集链接',
                              'Copied Forbidden Flame Trade URL',
                              '已複製禁斷之火官方市集連結',
                            ),
                          );
                        }}
                        className="inline-flex items-center gap-1 rounded border border-orange-500/40 bg-orange-500/15 hover:bg-orange-500/25 px-2 py-1 text-[11px] text-orange-200 cursor-pointer"
                      >
                        <Copy className="h-3 w-3 shrink-0" />
                        {uiText(locale, '查禁断之火', 'Flame Trade', '查禁斷之火')}
                      </button>
                      <button
                        type="button"
                        data-testid="forbidden-copy-flesh-trade-btn"
                        onClick={() => {
                          const tSearch = buildForbiddenTradeSearch({
                            option: selectedForbiddenOption,
                            which: 'flesh',
                            realm,
                            league: tradeLeague,
                          });
                          void copyText(
                            tSearch.tradeUrl,
                            uiText(
                              locale,
                              '已复制禁断之肉官方市集链接',
                              'Copied Forbidden Flesh Trade URL',
                              '已複製禁斷之肉官方市集連結',
                            ),
                          );
                        }}
                        className="inline-flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 px-2 py-1 text-[11px] text-sky-200 cursor-pointer"
                      >
                        <Copy className="h-3 w-3 shrink-0" />
                        {uiText(locale, '查禁断之肉', 'Flesh Trade', '查禁斷之肉')}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

export default EndgameJewelBuilderModal;

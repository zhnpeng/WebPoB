import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Save,
  Shield,
  Sparkles,
  X,
} from 'lucide-react';
import { ItemStatusBadges, ModBadges } from './poe2/UniqueWorkbenchPanel';
import { itemDisplayRows } from '../utils/poe2/uniqueWorkbench';
import { type EquipmentSlotId, type GameId, type Item, type ItemRarity, type Locale } from '@webpob/core';
import { baseMatchesEquipmentSlot, getLocalizedBaseName, getTreeForGame, listBaseItemsForGame, resolveBaseItemName } from '@webpob/data';
import { parseItemText } from '@webpob/codec';
import { resolveItemEffectiveStats } from '@webpob/calc/localItem';
import { getSlotLabel, localizeStatLine, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../store/useWebPobStore';
import { resolveReusableSocketJewelId } from '../utils/itemBuildTransition';
import { describeJewelEvictionConflict } from '../utils/jewelSocketDiscovery';
import { resolveLocalizedBaseName, resolveLocalizedItemDisplay } from '../utils/itemDisplayName';
import { candidateDraft, candidateFitsSlot, materializeCandidate, startCandidateComparison, type CandidateDraft, type CandidateComparisonState, type CandidateComparisonContextGuard } from '../utils/tradeCandidate';
import { handleTradeDialogKey, useTradeDialogFocus } from '../utils/tradeDialog';
import { useCalculationEpoch } from '../utils/useCalculationEpoch';
import { ItemIcon } from './ItemIcon';

const RARITY_COLOR: Record<ItemRarity, string> = {
  NORMAL: 'text-zinc-200 border-zinc-600/50',
  MAGIC: 'text-blue-300 border-blue-500/40',
  RARE: 'text-yellow-200 border-yellow-500/40',
  UNIQUE: 'text-orange-400 border-orange-500/50',
};

const FALLBACK_BASE: Partial<Record<EquipmentSlotId, string>> = {
  'Weapon 1': 'Prophecy Wand',
  'Weapon 2': 'Prophecy Wand',
  'Weapon 1 Swap': 'Prophecy Wand',
  'Weapon 2 Swap': 'Prophecy Wand',
  'Weapon 1 Set 3': 'Prophecy Wand',
  'Weapon 2 Set 3': 'Prophecy Wand',
  Helmet: 'Hubris Circlet',
  'Body Armour': 'Vaal Regalia',
  Gloves: 'Fingerless Silk Gloves',
  Boots: 'Sorcerer Boots',
  Amulet: 'Onyx Amulet',
  'Ring 1': 'Gold Ring',
  'Ring 2': 'Gold Ring',
  'Ring 3': 'Gold Ring',
  "Prospero's Coin 1": "Prospero's Coin",
  "Prospero's Coin 2": "Prospero's Coin",
  Belt: 'Leather Belt',
  'Flask 1': 'Quicksilver Flask',
  'Flask 2': 'Quicksilver Flask',
  'Flask 3': 'Quicksilver Flask',
  'Flask 4': 'Quicksilver Flask',
  'Flask 5': 'Quicksilver Flask',
  'Charm 1': 'Sapphire Charm',
  'Charm 2': 'Sapphire Charm',
  'Charm 3': 'Sapphire Charm',
  'Charm 4': 'Sapphire Charm',
  'Charm 5': 'Sapphire Charm',
  'Charm 6': 'Sapphire Charm',
};

type SlotCategory = 'weapon' | 'armour' | 'accessory' | 'flask' | 'charm';

function getSlotCategory(slot: EquipmentSlotId): SlotCategory {
  if (slot.startsWith('Weapon')) return 'weapon';
  if (slot === 'Helmet' || slot === 'Body Armour' || slot === 'Gloves' || slot === 'Boots') {
    return 'armour';
  }
  if (slot.startsWith('Flask ')) return 'flask';
  if (slot.startsWith('Charm ')) return 'charm';
  return 'accessory';
}

function newId(): string {
  return `compare_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function splitLines(text: string): string[] {
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function fmt(value: number, digits = 0): string {
  return value.toLocaleString(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function signed(value: number, digits = 0): string {
  return `${value > 0 ? '+' : ''}${fmt(value, digits)}`;
}

function DeltaBadge({
  label,
  delta,
  pct,
  digits = 0,
  goodWhenPositive = true,
}: {
  label: string;
  delta: number;
  pct?: number;
  digits?: number;
  goodWhenPositive?: boolean;
}) {
  const changed = Math.abs(delta) > (digits > 0 ? 0.05 : 0.5);
  const good = goodWhenPositive ? delta >= 0 : delta <= 0;
  const tone = !changed
    ? 'text-zinc-500 border-zinc-700/70 bg-[#141824]'
    : good
      ? 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10'
      : 'text-rose-300 border-rose-500/40 bg-rose-500/10';
  return (
    <div data-testid="candidate-delta" className={`rounded border px-2.5 py-1.5 ${tone}`}>
      <div className="text-[10px] uppercase tracking-wide text-zinc-400">{label}</div>
      <div className="font-mono text-sm font-semibold">
        {signed(delta, digits)}
        {pct !== undefined && Math.abs(pct) > 0.05 && (
          <span className="ml-1 text-[11px] font-normal opacity-90">({signed(pct, 1)}%)</span>
        )}
      </div>
    </div>
  );
}

function ResistanceBadge({
  label,
  delta,
  current,
}: {
  label: string;
  delta: number;
  current: number;
}) {
  if (Math.abs(delta) < 0.5) return null;
  const good = delta > 0;
  return (
    <span
      data-testid="candidate-delta"
      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-mono ${
        good
          ? 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10'
          : 'text-rose-300 border-rose-500/40 bg-rose-500/10'
      }`}
      title={`${current}%`}
    >
      {label} {signed(delta)}%
    </span>
  );
}

function StatSummary({
  armourStats,
  weaponStats,
  locale,
}: {
  locale: Locale;
  armourStats?: { armour?: number; evasion?: number; energyShield?: number; ward?: number; blockChance?: number };
  weaponStats?: { physicalMin: number; physicalMax: number; attacksPerSecond: number; critChance: number };
}) {
  const l = (zh: string, en: string) => uiText(locale, zh, en);
  if (!armourStats && !weaponStats) {
    return (
      <div className="text-[11px] text-zinc-500 italic">—</div>
    );
  }
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-xs text-zinc-300">
      {armourStats?.armour ? <span>{l('护甲', 'Armour')} {fmt(armourStats.armour)}</span> : null}
      {armourStats?.evasion ? <span>{uiText(locale, '闪避', 'Evasion', '閃避值')} {fmt(armourStats.evasion)}</span> : null}
      {armourStats?.energyShield ? (
        <span className="text-sky-300">{uiText(locale, '护盾', 'ES', '護盾')} {fmt(armourStats.energyShield)}</span>
      ) : null}
      {armourStats?.ward ? <span className="text-indigo-300">{l('结界', 'Ward')} {fmt(armourStats.ward)}</span> : null}
      {armourStats?.blockChance ? <span>{l('格挡', 'Block')} {fmt(armourStats.blockChance)}%</span> : null}
      {weaponStats ? (
        <>
          <span>
            {l('物理', 'Phys')} {fmt(weaponStats.physicalMin)}–{fmt(weaponStats.physicalMax)}
          </span>
          <span>{l('每秒攻击', 'APS')} {fmt(weaponStats.attacksPerSecond, 2)}</span>
          <span>{l('暴击', 'Crit')} {fmt(weaponStats.critChance, 2)}%</span>
        </>
      ) : null}
    </div>
  );
}

export function buildCompareBaseOptions(
  allBases: ReadonlyArray<{ name: string }>,
  locale: Locale,
  game: GameId,
): Array<{ name: string; value: string; hint?: string }> {
  const counts = new Map<string, number>();
  const localizedList = allBases.map((base) => {
    const localized = resolveLocalizedBaseName(base.name, locale, game);
    counts.set(localized, (counts.get(localized) ?? 0) + 1);
    return { name: base.name, localized };
  });
  return localizedList.map(({ name, localized }) => {
    const collides = locale !== 'en' && localized !== name && (counts.get(localized) ?? 0) > 1;
    return {
      name,
      value: collides ? `${localized} [${name}]` : localized,
      hint: locale !== 'en' && localized !== name ? name : undefined,
    };
  });
}

export function resolveCompareCanonicalBase(
  inputBaseName: string,
  source: Pick<Item, 'baseName' | 'baseNameZh' | 'baseNameZhTw'> | undefined,
  allBases: ReadonlyArray<{ name: string }>,
  locale: Locale,
  game: GameId,
): string {
  const trimmed = inputBaseName.trim();
  if (!trimmed) return '';
  if (source) {
    const sourceLocalized = resolveLocalizedBaseName(
      source.baseName,
      locale,
      game,
      source.baseNameZh,
      source.baseNameZhTw,
    ).trim();
    if (
      trimmed === source.baseName ||
      trimmed === sourceLocalized ||
      trimmed === `${sourceLocalized} [${source.baseName}]`
    ) {
      return source.baseName;
    }
  }
  const bracketMatch = trimmed.match(/\[([^\]]+)\]$/);
  if (bracketMatch) {
    const candidateEn = bracketMatch[1]!.trim();
    const matched = allBases.find((base) => base.name === candidateEn);
    if (matched) return matched.name;
  }
  const exact = allBases.find((base) => base.name === trimmed);
  if (exact) return exact.name;
  return (
    resolveBaseItemName(trimmed, game) ??
    allBases.find(
      (base) =>
        resolveLocalizedBaseName(base.name, locale, game) === trimmed ||
        getLocalizedBaseName(base.name, locale, game) === trimmed,
    )?.name ??
    trimmed
  );
}

export function ItemCompareModal({
  open,
  slot,
  jewelSocketNodeId,
  jewelSocketLabel,
  initialItem,
  pasteFirst = false,
  upgradeContext,
  comparisonContextGuard,
  onClose,
}: {
  open: boolean;
  slot?: EquipmentSlotId;
  jewelSocketNodeId?: number;
  jewelSocketLabel?: string;
  initialItem?: Item | null;
  pasteFirst?: boolean;
  upgradeContext?: string;
  comparisonContextGuard?: CandidateComparisonContextGuard;
  onClose: () => void;
}) {
  const { locale, build, calcReady, dataLoading, treeRevision, addItem, socketJewel } = useWebPobStore();
  const l = (zh: string, en: string) => uiText(locale, zh, en);
  const isJewelMode = jewelSocketNodeId !== undefined;
  const effectiveSlot: EquipmentSlotId = slot ?? 'Weapon 1';

  const [draft, setDraft] = useState<CandidateDraft>(() => ({
    id: newId(),
    name: uiText(locale, '新装备', 'New Item', '新裝備'),
    baseName: '',
    rarity: 'RARE',
    quality: 20,
    implicits: '',
    explicits: '',
  }));
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pastedReplacement, setPastedReplacement] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteError, setPasteError] = useState<string | null>(null);

  const allBases = useMemo(() => listBaseItemsForGame(build.game), [build.game, treeRevision, dataLoading]);
  const dialogRef = useTradeDialogFocus(open);
  const draftContext = `${build.id}:${build.game}:${effectiveSlot}:${jewelSocketNodeId ?? ''}:${initialItem?.id ?? ''}`;
  const [initializedContext, setInitializedContext] = useState('');

  useEffect(() => {
    if (open && pasteOpen && pasteFirst) dialogRef.current?.querySelector<HTMLTextAreaElement>('textarea[data-dialog-autofocus]')?.focus();
  }, [open, pasteOpen, pasteFirst, dialogRef]);

  useEffect(() => {
    if (!open) return;
    const equippedId = isJewelMode
      ? build.tree.socketedJewels?.[jewelSocketNodeId]
      : build.equipped[effectiveSlot];
    const source = initialItem ?? (equippedId ? build.items[equippedId] : undefined);
    if (source) {
      const nextDraft = candidateDraft(source, newId());
      setDraft({
        ...nextDraft,
        baseName: resolveLocalizedBaseName(nextDraft.baseName, locale, build.game, source.baseNameZh, source.baseNameZhTw),
      });
    } else if (isJewelMode) {
      const rawJewelBase = build.game === 'poe2' ? 'Sapphire' : 'Cobalt Jewel';
      setDraft({
        id: newId(),
        name: l('新珠宝草案', 'New Jewel Draft'),
        baseName: resolveLocalizedBaseName(rawJewelBase, locale, build.game),
        rarity: 'RARE',
        quality: 0,
        implicits: '',
        explicits: '',
      });
    } else {
      const category = getSlotCategory(effectiveSlot);
      const base =
        category === 'weapon' || category === 'armour' || category === 'flask' || category === 'charm'
          ? allBases.find((b) => baseMatchesEquipmentSlot(effectiveSlot, b.entry, build.game, b.name))?.name
          : undefined;
      const rawSlotBase = base ?? FALLBACK_BASE[effectiveSlot] ?? '';
      setDraft({
        id: newId(),
        name: l('新装备草案', 'New Item Draft'),
        baseName: resolveLocalizedBaseName(rawSlotBase, locale, build.game),
        rarity: 'RARE',
        quality: 20,
        implicits: '',
        explicits: '',
      });
    }
    setInitializedContext(draftContext);
    setPastedReplacement(false);
    setPasteOpen(pasteFirst);
    setPasteText('');
    setPasteError(null);
    // Reset only when the modal is opened for a slot / jewel socket / item.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, draftContext, pasteFirst]);

  const equippedItem = useMemo(() => {
    const id = isJewelMode
      ? build.tree.socketedJewels?.[jewelSocketNodeId]
      : build.equipped[effectiveSlot];
    return id ? build.items[id] : undefined;
  }, [build.equipped, build.tree.socketedJewels, build.items, effectiveSlot, isJewelMode, jewelSocketNodeId]);

  const equippedResolved = useMemo(
    () => (equippedItem ? resolveItemEffectiveStats(equippedItem, build.game, { playerLevel: build.level }) : undefined),
    [equippedItem, build.game, build.level],
  );

  const compareBaseOptions = useMemo(
    () => buildCompareBaseOptions(allBases, locale, build.game),
    [allBases, locale, build.game],
  );
  const canonicalBase = useMemo(
    () => resolveCompareCanonicalBase(draft.baseName, draft.source, allBases, locale, build.game),
    [draft.baseName, draft.source, allBases, locale, build.game],
  );
  const baseEntry = useMemo(
    () => allBases.find((b) => b.name === canonicalBase)?.entry,
    [allBases, canonicalBase],
  );

  const candidate = useMemo(() => materializeCandidate({ ...draft, baseName: canonicalBase }, baseEntry, effectiveSlot, isJewelMode), [draft, canonicalBase, baseEntry, effectiveSlot, isJewelMode]);
  const compatible = candidateFitsSlot(candidate, baseEntry, effectiveSlot, build.game, isJewelMode, build);
  const editedUnknownBase = Boolean(draft.source?.localStatsPrecomputed && !candidate.localStatsPrecomputed && !baseEntry && (draft.source.weaponStats || draft.source.armourStats));
  const candidateValid = compatible && !editedUnknownBase && Number.isFinite(draft.quality) && Boolean(draft.baseName.trim());
  const candidateResolved = useMemo(() => resolveItemEffectiveStats(candidate, build.game, { playerLevel: build.level }), [candidate, build.game, build.level]);
  const editable = initializedContext === draftContext;
  const ready = calcReady && !dataLoading && editable;
  const { epoch, current: currentEpoch } = useCalculationEpoch();
  const comparisonContext = useMemo(() => ({}), [open, build, candidate, effectiveSlot, jewelSocketNodeId, locale, treeRevision, ready, candidateValid, comparisonContextGuard, epoch]);
  const [comparison, setComparison] = useState<{ context: object; epoch: number; state: CandidateComparisonState } | null>(null);
  const currentComparison = ready && candidateValid && comparison?.context === comparisonContext && comparison.epoch === currentEpoch.current ? comparison.state : null;
  const simulation = currentComparison?.status === 'ready' ? currentComparison.delta : null;

  useEffect(() => {
    if (!open || !ready || !candidateValid) return;
    const requestEpoch = currentEpoch.current;
    return startCandidateComparison(build, candidate, { slot: effectiveSlot, jewelSocketNodeId }, locale,
      state => { if (currentEpoch.current === requestEpoch) setComparison({ context: comparisonContext, epoch: requestEpoch, state }); }, comparisonContextGuard);
  }, [open, ready, candidateValid, comparisonContext, build, candidate, effectiveSlot, jewelSocketNodeId, locale, comparisonContextGuard]);

  if (!open) return null;

  const eviction = isJewelMode && editable && candidateValid
    ? describeJewelEvictionConflict(build, getTreeForGame(build.game, build.tree.treeVersion), jewelSocketNodeId, candidate, locale)
    : null;

  const handlePasteImport = () => {
    const parsed = parseItemText(pasteText, undefined, build.game);
    if (!parsed) {
      setPasteError(l('无法解析装备文本，请检查格式。', 'Could not parse item text. Check the format.'));
      return;
    }
    const nextDraft = candidateDraft(parsed, newId());
    setPastedReplacement(true);
    setDraft({
      ...nextDraft,
      baseName: resolveLocalizedBaseName(nextDraft.baseName, locale, build.game, parsed.baseNameZh, parsed.baseNameZhTw),
    });
    setPasteError(null);
    setPasteText('');
    setPasteOpen(false);
    // Parsing removes the focused button. Keep keyboard events inside this dialog.
    dialogRef.current?.querySelector<HTMLInputElement>('[data-candidate-name]')?.focus();
  };

  const displayItem = (item: Item) => resolveLocalizedItemDisplay(item, locale, build.game);

  const rarityLabel: Record<ItemRarity, string> = {
    NORMAL: l('普通', 'Normal'),
    MAGIC: l('魔法', 'Magic'),
    RARE: l('稀有', 'Rare'),
    UNIQUE: l('传奇', 'Unique'),
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-3"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog" aria-modal="true" aria-label={l('装备对比与快速编辑', 'Item Compare & Quick Edit')} tabIndex={-1}
        onKeyDown={(event) => handleTradeDialogKey(event, onClose)}
        data-testid="item-compare-modal"
        data-comparison-state={currentComparison?.status ?? 'pending'}
        className="bg-[#0f131e] border border-[#2a3147] rounded-lg w-full max-w-6xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden"
        onClick={(event) => event.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#252b3d] bg-[#121622] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <ArrowLeftRight className="w-4 h-4 text-amber-400 shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-bold text-amber-200 truncate">
                {l('装备对比与快速编辑', 'Item Compare & Quick Edit')}
              </div>
              <div className="text-[11px] text-zinc-400">
                {isJewelMode
                  ? jewelSocketLabel ?? l(`珠宝插槽 #${jewelSocketNodeId}`, `Jewel Socket #${jewelSocketNodeId}`)
                  : getSlotLabel(locale, effectiveSlot)}{' '}
                · {build.game.toUpperCase()}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-zinc-400 hover:text-zinc-100 hover:bg-[#1c2233] cursor-pointer"
            title={l('关闭', 'Close')} aria-label={l('关闭', 'Close')}
            data-testid="candidate-close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Live Simulation Diff Banner */}
        <div className="px-4 py-2.5 border-b border-[#252b3d] bg-[#0b0e16]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-zinc-400 mr-1 flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              {l('实时模拟差异', 'Live Simulation Delta')}
            </span>
            {simulation ? (
              <>
                <DeltaBadge
                  label={l('总 DPS', 'Total DPS')}
                  delta={simulation.dpsDelta}
                  pct={simulation.dpsPct}
                />
                <DeltaBadge label={l('生命', 'Life')} delta={simulation.lifeDelta} />
                <DeltaBadge label={l('魔力', 'Mana')} delta={simulation.manaDelta} />
                <DeltaBadge label={l('可用魔力', 'Unreserved Mana')} delta={simulation.manaUnreservedDelta} />
                {build.game === 'poe2' && <><DeltaBadge label={l('精魂', 'Spirit')} delta={simulation.spiritDelta} /><DeltaBadge label={l('可用精魂', 'Unreserved Spirit')} delta={simulation.spiritUnreservedDelta} /></>}
                <DeltaBadge label={l('能量护盾', 'Energy Shield')} delta={simulation.esDelta} />
                <DeltaBadge
                  label={l('有效生命池', 'EHP')}
                  delta={simulation.ehpDelta}
                  pct={simulation.ehpPct}
                />
                <div className="flex flex-wrap items-center gap-1 ml-auto">
                  <ResistanceBadge
                    label={l('火', 'Fire')}
                    delta={simulation.resistDelta.fire}
                    current={simulation.nextResist.fire}
                  />
                  <ResistanceBadge
                    label={l('冰', 'Cold')}
                    delta={simulation.resistDelta.cold}
                    current={simulation.nextResist.cold}
                  />
                  <ResistanceBadge
                    label={l('电', 'Light')}
                    delta={simulation.resistDelta.lightning}
                    current={simulation.nextResist.lightning}
                  />
                  <ResistanceBadge
                    label={l('混', 'Chaos')}
                    delta={simulation.resistDelta.chaos}
                    current={simulation.nextResist.chaos}
                  />
                </div>
              </>
            ) : (
              <span role={currentComparison?.status === 'error' ? 'alert' : 'status'} className="text-[11px] text-amber-200 break-words">{!ready ? l('等待当前构筑与数据就绪…', 'Waiting for current build and data…') : !candidateValid ? l('请选择兼容且已知的基底；未知基底的本地属性编辑需要重新粘贴完整文本。', 'Choose a compatible known base; local edits on unknown bases require a fresh full paste.') : currentComparison?.status === 'error' ? `${l('模拟失败', 'Comparison failed')}: ${currentComparison.error}` : l('正在模拟…', 'Calculating comparison…')}</span>
            )}
          </div>
          <p className="text-[11px] text-zinc-400 mt-2 break-words">{upgradeContext} {l('基于相同技能、武器组与战斗条件；显示收益和损失，不保证价格或最佳装备。', 'Uses the same skills, weapon sets and combat conditions; shows gains and losses, with no price or best-item guarantee.')}</p>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Left: Currently Equipped */}
          <div className="space-y-2 min-w-0 break-words">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-300">
              <Shield className="w-3.5 h-3.5 text-zinc-400" />
              {l('当前已装备', 'Currently Equipped')}
            </div>
            {equippedItem ? (
              <div
                className={`rounded border p-3 bg-[#0b0d14] space-y-2 ${RARITY_COLOR[equippedItem.rarity]}`}
              >
                <div className="flex items-start gap-3 min-w-0">
                  <ItemIcon game={build.game} item={equippedItem} slotHint={isJewelMode ? 'Jewel' : effectiveSlot} variant="slot" width={44} height={isJewelMode ? 44 : 56} decorative />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="text-sm font-bold truncate">{displayItem(equippedItem).displayName}</span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded border border-current/40 uppercase">
                        {rarityLabel[equippedItem.rarity]}
                      </span>
                    </div>
                    <ItemStatusBadges item={equippedItem} locale={locale} />
                    <div className="text-xs text-zinc-400">{displayItem(equippedItem).subtitle}</div>
                    <div className="text-[11px] font-mono text-zinc-400">
                      {l('品质', 'Quality')} {equippedItem.quality}%
                    </div>
                  </div>
                </div>
                <div className="border-t border-[#232838] pt-2">
                  <StatSummary
                    locale={locale}
                    armourStats={equippedResolved?.armourStats}
                    weaponStats={equippedResolved?.weaponStats}
                  />
                </div>
                {equippedItem.implicits.length > 0 && (
                  <div className="border-t border-[#232838] pt-2 space-y-0.5 text-xs text-sky-300">
                    {itemDisplayRows(equippedItem, true).map((entry, i) => (
                      <div key={i}><ModBadges entry={entry} locale={locale} />{localizeStatLine(entry.text, locale, build.game)}</div>
                    ))}
                  </div>
                )}
                {equippedItem.explicits.length > 0 && (
                  <div className="border-t border-[#232838] pt-2 space-y-0.5 text-xs text-indigo-200">
                    {itemDisplayRows(equippedItem, false).map((entry, i) => (
                      <div
                        key={i}
                        className={entry.isCrafted ? 'text-cyan-300' : entry.isFractured ? 'text-amber-300' : ''}
                      >
                        <ModBadges entry={entry} locale={locale} />{localizeStatLine(entry.text, locale, build.game)}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded border border-dashed border-[#2a3147] bg-[#0b0d14] p-6 text-center">
                <ItemIcon game={build.game} item={null} slotHint={isJewelMode ? 'Jewel' : effectiveSlot} variant="slot" width={44} height={isJewelMode ? 44 : 56} decorative className="mx-auto mb-2" />
                <div className="text-sm font-semibold text-zinc-400">
                  {l('空槽位', 'Empty Slot')}
                </div>
                <div className="text-[11px] text-zinc-500 mt-1">
                  {l('该槽位当前没有装备。', 'Nothing is equipped in this slot.')}
                </div>
              </div>
            )}
          </div>

          {/* Right: Candidate Editor */}
          <div className="space-y-3 min-w-0 break-words">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-200">
                <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                {l('候选装备 (可编辑)', 'Candidate Item (Editable)')}
              </div>
              <span className="text-[10px] px-1.5 py-0.5 rounded border border-current/40 uppercase text-yellow-200">
                {rarityLabel[draft.rarity]}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setPasteOpen((v) => !v)}
              data-testid="candidate-paste-toggle"
              className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-[#151a28] hover:bg-[#1b2233] border border-[#2a3147] text-[11px] text-sky-200 cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <ClipboardPaste className="w-3.5 h-3.5" />
                {l('粘贴游戏内 Ctrl+C 文本替换候选装备', 'Paste Ctrl+C Item Text')}
              </span>
              {pasteOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            </button>
            {pasteOpen && (
              <div className="space-y-2 rounded border border-[#2a3147] bg-[#0b0e16] p-2.5">
                <textarea
                  data-dialog-autofocus={pasteFirst ? true : undefined}
                  aria-label={l('装备文本', 'Item text')}
                  rows={4}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder={l(
                    '在此粘贴游戏内 / 市集装备文本（中文或英文均可）...',
                    'Paste in-game or trade item text here (English or Chinese)...',
                  )}
                  className="pob-input w-full rounded p-2 text-[11px] font-mono"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-rose-400">{pasteError ?? ''}</span>
                  <button
                    type="button"
                    data-testid="candidate-parse"
                    onClick={handlePasteImport}
                    disabled={!pasteText.trim()}
                    className="px-2.5 py-1 rounded text-[11px] font-semibold bg-sky-500/20 hover:bg-sky-500/30 disabled:opacity-40 disabled:cursor-not-allowed text-sky-200 border border-sky-500/40 cursor-pointer"
                  >
                    {l('解析并替换', 'Parse & Replace')}
                  </button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <label className="sm:col-span-2 space-y-1">
                <span className="text-[10px] uppercase tracking-wide text-zinc-400">
                  {l('名称', 'Name')}
                </span>
                <input
                  data-candidate-name
                  value={draft.name}
                  onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                  className="pob-input w-full rounded px-2 py-1.5 text-xs"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10px] uppercase tracking-wide text-zinc-400">
                  {l('品质', 'Quality')} (0–30)
                </span>
                <input
                  type="number"
                  min={0}
                  max={30}
                  value={draft.quality}
                  data-candidate-quality
                  onChange={(e) =>
                    setDraft((d) => ({
                      ...d,
                      quality: Number.isFinite(e.target.valueAsNumber) ? Math.max(0, Math.min(30, e.target.valueAsNumber)) : d.quality,
                    }))
                  }
                  className="pob-input w-full rounded px-2 py-1.5 text-xs font-mono"
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-[10px] uppercase tracking-wide text-zinc-400">
                {l('基底', 'Base Type')}
              </span>
              <input value={draft.baseName} onChange={(event) => setDraft(d => ({ ...d, baseName: event.target.value }))}
                list="compare-base-types" className="pob-input w-full rounded px-2 py-1.5 text-xs" />
              <datalist id="compare-base-types">
                {compareBaseOptions.map(opt => (
                  <option key={opt.name} value={opt.value}>
                    {opt.hint}
                  </option>
                ))}
              </datalist>
              <span className="block text-[11px] text-zinc-400">
                {l('修改基底、品质或词缀后，本地属性按所选基底重新计算；重新粘贴可保留游戏内属性。', 'Base, quality or modifier edits recalculate local properties from the selected base; paste again to retain in-game properties.')}
              </span>
            </label>

            <label className="block space-y-1">
              <span className="text-[10px] uppercase tracking-wide text-sky-300">
                {l('固定词缀 (每行一条)', 'Implicits (one per line)')}
              </span>
              <textarea
                rows={2}
                value={draft.implicits}
                onChange={(e) => setDraft((d) => ({ ...d, implicits: e.target.value }))}
                className="pob-input w-full rounded p-2 text-xs font-mono text-sky-200"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[10px] uppercase tracking-wide text-indigo-300">
                {l('随机词缀 (每行一条，支持中英文)', 'Explicits (one per line, EN or ZH)')}
              </span>
              <textarea
                rows={6}
                value={draft.explicits}
                onChange={(e) => setDraft((d) => ({ ...d, explicits: e.target.value }))}
                className="pob-input w-full rounded p-2 text-xs font-mono text-indigo-200"
              />
            </label>

            <div className="rounded border border-[#232838] bg-[#0b0d14] p-2.5 space-y-1.5">
              <div className="flex items-start gap-2.5 min-w-0">
                <ItemIcon game={build.game} item={candidate} slotHint={isJewelMode ? 'Jewel' : effectiveSlot} variant="slot" width={40} height={isJewelMode ? 40 : 52} decorative />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="text-[10px] uppercase tracking-wide text-zinc-400">
                    {uiText(locale, '候选装备预览', 'Candidate Preview', '候選裝備預覽')}
                  </div>
                  <ItemStatusBadges item={candidate} locale={locale} />
                  <StatSummary
                    locale={locale}
                    armourStats={candidateResolved.armourStats}
                    weaponStats={candidateResolved.weaponStats}
                  />
                </div>
              </div>
              {splitLines(draft.implicits).length > 0 && (
                <div className="border-t border-[#232838] pt-1.5 space-y-0.5 text-[11px] text-sky-300">
                  {itemDisplayRows(candidate, true).map((entry, i) => (
                      <div key={i}><ModBadges entry={entry} locale={locale} />{localizeStatLine(entry.text, locale, build.game)}</div>
                    ))}
                </div>
              )}
              <div className="border-t border-[#232838] pt-1.5 space-y-0.5 text-[11px] text-indigo-200">
                {splitLines(draft.explicits).length > 0 ? (
                  itemDisplayRows(candidate, false).map((entry, i) => (
                      <div key={i}><ModBadges entry={entry} locale={locale} />{localizeStatLine(entry.text, locale, build.game)}</div>
                    ))
                ) : (
                  <div className="text-zinc-500 italic">
                    {l('暂无随机词缀', 'No explicit modifiers')}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        {eviction && (
          <p role="status" data-testid="compare-jewel-eviction-hint" className="bg-amber-500/10 px-4 py-2 text-xs text-amber-200 [overflow-wrap:anywhere]">
            {eviction.message}
          </p>
        )}
        <div className="px-4 py-3 border-t border-[#252b3d] bg-[#121622] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded text-xs bg-[#1b2030] hover:bg-[#252c40] text-zinc-200 border border-[#2e364d] cursor-pointer"
          >
            {l('取消', 'Cancel')}
          </button>
          <button
            type="button"
            disabled={!candidateValid || !editable}
            data-testid="candidate-save"
            onClick={() => {
              if (!candidateValid || !editable) return;
              if (isJewelMode) {
                // A separate stash source is a copy. Never overwrite either original in that case.
                const copying = initialItem && initialItem.id !== equippedItem?.id && build.items[initialItem.id];
                const differentIdentity = equippedItem && (
                  equippedItem.rarity !== candidate.rarity ||
                  (equippedItem.rarity === 'UNIQUE' && equippedItem.name.trim().toLowerCase() !== candidate.name.trim().toLowerCase())
                );
                const id = copying || pastedReplacement || differentIdentity
                  ? candidate.id
                  : resolveReusableSocketJewelId(build, jewelSocketNodeId, 'crafted');
                socketJewel(jewelSocketNodeId, { ...candidate, id });
              } else {
                addItem(candidate, effectiveSlot);
              }
              onClose();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-amber-500/25 hover:bg-amber-500/35 disabled:opacity-40 disabled:cursor-not-allowed text-amber-200 border border-amber-500/50 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            {isJewelMode ? l('保存并镶嵌', 'Save & Socket') : l('保存并装备', 'Save & Equip')}
          </button>
        </div>
      </div>
    </div>
  );
}

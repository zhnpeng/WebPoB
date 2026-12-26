import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, LockKeyhole, Wrench } from 'lucide-react';
import type { Locale } from '@webpob/core';
import {
  baseQualityCap, getAffixCapacities, getReplacementCraftRunes, resolveDesecrationTargetGroup, validateCraftAction,
  type CraftActionPayload, type CraftDataContext, type CraftingItemState, type CraftRuneDef,
  type HinekoraPreviewOutcome, type RecombineExecutionResult, type RecombineInput, type RecombinePreview,
} from '@webpob/craft';
import {
  lookupBaseNameZh, lookupBaseNameZhTw, lookupPoe2LegacyRuneName, POE2_RUNE_ZH_CN_NAMES,
} from '@webpob/data';
import { toTraditionalZh, uiText } from '@webpob/i18n';
import { anointReagents } from '../../utils/anointPlanner';
import {
  calculateCraftBuildDeltas, synthesizeRecombinePreviewItem, type CraftBuildDelta, type CraftEndgameBuildDeltaContext,
} from '../../utils/poe2/craftBuildEval';
import { localizedCraftText } from './CraftingDecisionTreeView';

export type { CraftEndgameBuildDeltaContext } from '../../utils/poe2/craftBuildEval';

export interface CraftAnointOption {
  passiveId: string;
  en: string;
  zh: string;
  zhTw: string;
  oils: string[];
}

export interface CraftingEndgameToolsPanelProps {
  buildDeltaContext?: CraftEndgameBuildDeltaContext;
  locale: Locale;
  ctx: CraftDataContext;
  craftState: CraftingItemState;
  activeOmenIds?: readonly string[];
  applicableRunes: readonly CraftRuneDef[];
  anointOptions: readonly CraftAnointOption[];
  onApplyAction: (action: CraftActionPayload) => void;
  onExecuteHinekora?: (outcome: HinekoraPreviewOutcome, seed: number) => void;
  onPreviewHinekora: (seed: number) => HinekoraPreviewOutcome[];
  onPreviewRecombine: (input: RecombineInput) => RecombinePreview;
  onExecuteRecombine: (input: RecombineInput) => RecombineExecutionResult;
  onToggleLuckyOmen?: () => void;
  onLoadRecombinedItem: (item: CraftingItemState, consumed?: Record<string, number>) => void;
}

type Props = CraftingEndgameToolsPanelProps;
const button = 'min-w-0 max-w-full rounded-md border border-white/15 bg-white/5 px-3 py-2 font-medium hover:border-amber-400/60 disabled:cursor-not-allowed disabled:opacity-40';
const primary = `${button} bg-amber-400/10 text-amber-200`;
const field = 'min-w-0 w-full rounded-md border border-white/15 bg-[#0b101b] px-3 py-2 text-slate-100';
const card = 'min-w-0 space-y-2 rounded-lg border border-white/10 bg-[#141b2a] p-3';
const error = 'rounded-md border border-rose-400/40 bg-rose-950/50 p-2 text-rose-200';
const columns = 'grid min-w-0 gap-2 grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))]';

function nameOf(locale: Locale, value: Pick<CraftAnointOption, 'en' | 'zh' | 'zhTw'>) {
  return localizedCraftText(locale, value.en, value.zh, value.zhTw);
}

function matches(query: string, fields: string[]) {
  const text = fields.join(' ').replace(/激活/g, '啟用').toLowerCase();
  return query.trim().replace(/激活/g, '啟用').toLowerCase().split(/\s+/).every(term => text.includes(term));
}

export function filterAnointOptions(options: readonly CraftAnointOption[], query: string) {
  if (!query.trim()) return options;
  return options.filter(option => matches(query, [
    option.en, option.zh, option.zhTw,
    ...option.oils.flatMap(id => {
      const oil = anointReagents[id];
      return oil ? [oil.en, oil['zh-CN'], oil['zh-TW']] : [id];
    }),
  ]));
}

export function groupCraftRunesByCategory(runes: readonly CraftRuneDef[], query = '') {
  const groups: Record<CraftRuneDef['category'], CraftRuneDef[]> = {
    craft_rule: [], elemental_convert: [], combat: [],
  };
  for (const rune of runes) {
    if (matches(query, [rune.en, rune.zh, rune.zhTw, rune.effectEn, rune.effectZh, rune.effectZhTw])) {
      groups[rune.category].push(rune);
    }
  }
  return groups;
}

function jewelOnly(item: CraftingItemState) {
  return item.rarity === 'UNIQUE' && !!item.jewelSocketCount && !item.socketCount && !item.runes.length;
}

export function RuneTools({ locale, ctx, craftState: item, applicableRunes, onApplyAction }: Props) {
  const [query, setQuery] = useState('');
  const { maxCrafted, maxSuffixes } = getAffixCapacities(item);
  const [kind, setKind] = useState('all');
  const [replaceIndex, setReplaceIndex] = useState<number | null>(null);
  const replacing = replaceIndex !== null && item.runes[replaceIndex] !== undefined ? replaceIndex : null;
  const choices = useMemo(() => replacing === null ? applicableRunes : getReplacementCraftRunes(item, replacing),
    [applicableRunes, item, replacing]);
  if (jewelOnly(item)) return null;
  const kinds = [
    ['all', uiText(locale, '全部', 'All', '全部')],
    ['Rune', uiText(locale, '符文', 'Runes', '符文')],
    ['SoulCore', uiText(locale, '灵魂核心', 'Soul Cores', '靈魂核心')],
    ['Idol', uiText(locale, '雕像', 'Idols', '雕像')],
    ['AbyssalEye', uiText(locale, '深渊之眼', 'Abyssal Eyes', '深淵之眼')],
    ['CongealedMist', uiText(locale, '凝结迷雾', 'Congealed Mist', '凝結迷霧')],
  ] as const;
  const availableKinds = kinds.filter(([id]) => id === 'all' || choices.some(r => (r.kind ?? 'Rune') === id));
  const activeKind = availableKinds.some(([id]) => id === kind) ? kind : 'all';
  const groups = groupCraftRunesByCategory(choices.filter(r => activeKind === 'all' || (r.kind ?? 'Rune') === activeKind), query);
  const headings = {
    craft_rule: uiText(locale, '工艺规则', 'Crafting rules', '工藝規則'),
    elemental_convert: uiText(locale, '元素转换', 'Elemental conversion', '元素轉換'),
    combat: uiText(locale, '战斗', 'Combat', '戰鬥'),
  };
  const search = uiText(locale, '搜索符文名称或效果', 'Search rune names or effects', '搜尋符文名稱或效果');
  const frozen = item.sanctified || item.destroyed || (!item.corrupted && !!item.pendingDesecration);
  const canPunch = validateCraftAction(item, { kind: 'artificer_max' }, [], ctx).valid;
  const full = item.runes.length >= item.socketCount;
  return (
    <section data-testid="craft-endgame-runes" className="min-w-0 space-y-3 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sky-200 tabular-nums">
        {item.jewelSocketCount && !item.socketCount
          ? <span>{uiText(locale, '珠宝插槽', 'Jewel sockets', '珠寶插槽')} × {item.jewelSocketCount}</span>
          : <span>{uiText(locale, '已用插槽', 'Sockets used', '已用插槽')} {item.runes.length} / {item.socketCount}</span>}
        <button type="button" className={primary} disabled={!canPunch} data-testid="craft-rune-artificer-max-btn"
          onClick={() => onApplyAction({ kind: 'artificer_max' })}>
          {uiText(locale, '工匠石打满孔', 'Max Sockets', '工匠石打滿孔')}
        </button>
        {item.rarity !== 'UNIQUE' && <>
          <span>{uiText(locale, '工艺词缀上限', 'Max crafted modifiers', '工藝詞綴上限')} {maxCrafted}</span>
          <span>{uiText(locale, '后缀上限', 'Max suffixes', '後綴上限')} {maxSuffixes}</span>
        </>}
      </div>
      {item.runes.map((id, index) => {
        const rune = applicableRunes.find(r => r.en === id || r.id === id);
        const locked = item.lockedRunes?.some(key => key === id || key === rune?.id || key === rune?.en) || rune?.irreversible;
        const check = validateCraftAction(item, { kind: 'unsocket_rune', index }, [], ctx);
        const lowersCap = item.quality > 30 && baseQualityCap(item, 30) >
          baseQualityCap({ ...item, runes: item.runes.filter((_, i) => i !== index) }, 30);
        const reason = !check.valid
          ? localizedCraftText(locale, check.reasonEn, check.reasonZh, check.reasonZhTw)
          : lowersCap ? uiText(locale, '品质超过 30% 时无法拆卸。', 'Cannot unsocket above 30% quality.', '品質超過 30% 時無法拆卸。') : '';
        const zh = POE2_RUNE_ZH_CN_NAMES[id] ?? lookupPoe2LegacyRuneName(id, 'zh-CN');
        const label = rune ? nameOf(locale, rune) : localizedCraftText(locale, id, zh,
          lookupPoe2LegacyRuneName(id, 'zh-TW') ?? (zh ? toTraditionalZh(zh) : undefined));
        return (
          <div key={index} className="flex flex-wrap items-center justify-between gap-2 rounded bg-white/5 p-2">
            <span>{label}</span>
            {locked ? (
              <span className="inline-flex items-center gap-1 rounded bg-rose-950 px-2 py-1 text-rose-200">
                <LockKeyhole size={13} />{uiText(locale, '不可拆卸', 'Irreversible', '不可拆卸')}
              </span>
            ) : (
              <div className="flex flex-wrap gap-1">
                <button type="button" className={primary} disabled={frozen || !check.valid} aria-pressed={replacing === index}
                  onClick={() => setReplaceIndex(replacing === index ? null : index)}>
                  {replacing === index ? uiText(locale, '取消替换', 'Cancel replacement', '取消替換') : uiText(locale, '替换', 'Replace', '替換')}
                </button>
                <button type="button" className={button} disabled={frozen || !check.valid || lowersCap}
                  onClick={() => { if (replacing !== null) setReplaceIndex(null); onApplyAction({ kind: 'unsocket_rune', index }); }}>
                  {uiText(locale, '拆卸', 'Unsocket', '拆卸')}
                </button>
              </div>
            )}
            {!locked && reason && <p className="w-full text-rose-200">{reason}</p>}
          </div>
        );
      })}
      {replacing === null && item.runes.length && !item.socketCount ? (
        <p className="text-amber-200">{uiText(locale, '拆卸或替换增幅物以恢复增幅物插槽。',
          'Remove or replace the augment to restore augment sockets.', '拆卸或替換增幅物以恢復增幅物插槽。')}</p>
      ) : <>
      {replacing !== null && <p className="text-amber-200">
        {uiText(locale, '选择下方物品替换插槽', 'Choose an augment below for socket', '選擇下方物品替換插槽')} {replacing + 1}
      </p>}
      <div className="flex flex-wrap gap-1">
        {availableKinds.map(([id, label]) => <button key={id} type="button" aria-pressed={activeKind === id}
          className={activeKind === id ? primary : button} onClick={() => setKind(id)}>{label}</button>)}
      </div>
      {full && replacing === null && <p className="text-amber-200">{uiText(locale, '没有空闲插槽。', 'No free sockets.', '沒有空閒插槽。')}</p>}
      <input type="search" className={field} aria-label={search} placeholder={search} value={query}
        onChange={event => setQuery(event.target.value)} />
      <div className="max-h-96 space-y-3 overflow-y-auto">
        {(Object.keys(groups) as CraftRuneDef['category'][]).map(category => groups[category].length > 0 && (
          <div key={category} className="space-y-2">
            <h4 className="font-semibold text-slate-400">{headings[category]}</h4>
            {groups[category].map(rune => {
              const action: CraftActionPayload = replacing !== null
                ? { kind: 'replace_rune', runeName: rune.en, index: replacing }
                : { kind: 'socket_rune', runeName: rune.en };
              const atLimit = rune.limit === 1 && item.runes.some((name, i) => i !== replacing && (name === rune.en || name === rune.id));
              const disabled = frozen || atLimit || !validateCraftAction(item, action, [], ctx).valid;
              return (
                <div key={rune.id} className={card}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong>{nameOf(locale, rune)}</strong>
                    <div className="flex flex-wrap gap-1">
                      <button type="button" className={primary} disabled={disabled}
                        onClick={() => { onApplyAction(action); if (replacing !== null) setReplaceIndex(null); }}>
                        {atLimit ? uiText(locale, '已达上限', 'Limit reached', '已達上限')
                          : replacing !== null ? uiText(locale, '替换', 'Replace', '替換') : uiText(locale, '镶嵌', 'Socket', '鑲嵌')}
                      </button>
                      {replacing === null && rune.limit !== 1 && !rune.irreversible &&
                        <button type="button" className={button} disabled={disabled}
                          onClick={() => onApplyAction({ kind: 'socket_rune', runeName: rune.en, fillAll: true })}>
                          {uiText(locale, '一键填满空孔', 'Fill All Empty', '一鍵填滿空孔')}
                        </button>}
                    </div>
                  </div>
                  <p className="text-slate-300">{localizedCraftText(locale, rune.effectEn, rune.effectZh, rune.effectZhTw)}</p>
                  {rune.irreversible && <p className="text-amber-300">
                    {uiText(locale, '镶嵌后不可拆卸。', 'Irreversible once socketed.', '鑲嵌後不可拆卸。')}
                  </p>}
                </div>
              );
            })}
          </div>
        ))}
        {Object.values(groups).every(group => !group.length) &&
          <p>{uiText(locale, '没有匹配的符文。', 'No matching runes.', '沒有符合的符文。')}</p>}
      </div>
      </>}
    </section>
  );
}

const risks = {
  safe: ['text-emerald-300 bg-emerald-400/10', '安全', 'Safe', '安全'],
  medium: ['text-sky-300 bg-sky-400/10', '中风险', 'Medium', '中風險'],
  high: ['text-amber-300 bg-amber-400/10', '高风险', 'High', '高風險'],
  brick: ['text-rose-300 bg-rose-400/10', '可能报废', 'Brick risk', '可能報廢'],
} as const;

type HinekoraPreviewKey = { item: CraftingItemState; omenKey: string; seed: number };

function omenKeyFor(ids: readonly string[] = []) {
  return [...ids].sort().join(',');
}

export function isHinekoraPreviewFresh(
  preview: HinekoraPreviewKey | undefined, item: CraftingItemState, activeOmenIds: readonly string[] | undefined, seed: number,
) {
  return preview?.item === item && preview.omenKey === omenKeyFor(activeOmenIds) && preview.seed === seed;
}

function useBuildDeltas(context: Props['buildDeltaContext'], candidates: { key: string; item: CraftingItemState }[], locale: Locale) {
  const { baseline, slot, isSlotCompatible, jewelSocketNodeId, tree } = context ?? {};
  const request = useMemo(() => baseline && slot && candidates.length ? {
    context: { baseline, slot, isSlotCompatible: !!isSlotCompatible, jewelSocketNodeId, tree }, candidates, locale,
  } : undefined, [baseline, slot, isSlotCompatible, jewelSocketNodeId, tree, candidates, locale]);
  const [result, setResult] = useState<{ request: typeof request; deltas: Record<string, CraftBuildDelta> }>();
  useEffect(() => {
    if (!request) return;
    let cancelled = false;
    void calculateCraftBuildDeltas(request.context, request.candidates, request.locale)
      .then(deltas => { if (!cancelled) setResult({ request, deltas }); })
      .catch(() => { if (!cancelled) setResult(undefined); });
    return () => { cancelled = true; };
  }, [request]);
  return result && result.request === request ? result.deltas : {};
}

export function CraftDeltaBadge({ delta, testId }: { delta?: CraftBuildDelta; testId: string }) {
  if (!delta) return null;
  const metric = (name: string, pct: number) => (
    <span className={pct > 0 ? 'text-emerald-300' : pct < 0 ? 'text-rose-300' : 'text-slate-300'}>
      Δ{name} {pct > 0 ? '+' : ''}{pct.toFixed(2)}%
    </span>
  );
  return <span data-testid={testId} className="inline-flex max-w-full flex-wrap gap-x-2 rounded-lg bg-black/25 px-2 py-1 text-xs tabular-nums">
    {metric('DPS', delta.dpsDeltaPct)}{metric('EHP', delta.ehpDeltaPct)}
  </span>;
}

function HinekoraTools({ locale, craftState, activeOmenIds = [], onPreviewHinekora, onApplyAction, onExecuteHinekora, buildDeltaContext }: Props) {
  const [seed, setSeed] = useState(1);
  const [preview, setPreview] = useState<HinekoraPreviewKey & { paths: HinekoraPreviewOutcome[] }>();
  const paths = isHinekoraPreviewFresh(preview, craftState, activeOmenIds, seed) ? preview?.paths : undefined;
  const candidates = useMemo(() => paths?.flatMap(path => path.valid && path.nextState
    ? [{ key: path.actionId, item: path.nextState }] : []) ?? [], [paths]);
  const deltas = useBuildDeltas(buildDeltaContext, candidates, locale);
  return (
    <section data-testid="craft-endgame-hinekora" className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={primary} onClick={() => setPreview({
          item: craftState, omenKey: omenKeyFor(activeOmenIds), seed, paths: onPreviewHinekora(seed),
        })}>
          {uiText(locale, '预览下一手多路结果', 'Preview next actions', '預覽下一步的各種結果')}
        </button>
        <button type="button" className={button} onClick={() => { setSeed(s => s + 1); setPreview(undefined); }}>
          {uiText(locale, '刷新发辫种子', 'Refresh seed', '重設髮辮種子')}
        </button>
        <span className="text-slate-400">{uiText(locale, '种子', 'Seed', '種子')} {seed}</span>
      </div>
      <div className={columns} aria-live="polite">
        {paths?.map(path => {
          const [color, zh, en, tw] = risks[path.risk];
          return (
            <article key={path.actionId} className={`${card} flex flex-col`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong>{localizedCraftText(locale, path.labelEn, path.labelZh, path.labelZhTw)}</strong>
                <span className={`rounded-full px-2 py-1 ${color}`}>{uiText(locale, zh, en, tw)}</span>
              </div>
              <p className="flex-1 text-slate-300">{localizedCraftText(locale, path.summaryEn, path.summaryZh, path.summaryZhTw)}</p>
              <CraftDeltaBadge delta={deltas[path.actionId]} testId={`hinekora-delta-${path.actionId}`} />
              <button type="button" className={primary} disabled={!path.valid} data-testid={`craft-lock-${path.actionId}`}
                onClick={() => {
                  setPreview(undefined);
                  if (onExecuteHinekora) onExecuteHinekora(path, seed);
                  else onApplyAction(path.actionPayload);
                }}>
                {path.valid ? uiText(locale, '执行（消耗 1 个发辫）', 'Execute (1 Lock)', '執行（消耗 1 個髮辮）')
                  : uiText(locale, '不可用', 'Unavailable', '無法使用')}
              </button>
            </article>
          );
        })}
        {paths?.length === 0 && <p>{uiText(locale, '暂无预览。', 'No previews available.', '暫無預覽。')}</p>}
      </div>
    </section>
  );
}

export function getVaalInfuserRiskTier(quality: number) {
  if (quality < 20) return 'ineligible';
  if (quality >= 30) return 'capped';
  return quality >= 25 ? 'high' : 'medium';
}

function infuserReason(item: CraftingItemState, ctx: CraftDataContext, locale: Locale) {
  const validation = validateCraftAction(item, { kind: 'vaal_infuser' }, [], ctx);
  if (validation.valid) return '';
  if (validation.reasonCode !== 'unsupported_action') {
    return localizedCraftText(locale, validation.reasonEn, validation.reasonZh, validation.reasonZhTw);
  }
  // Standalone workbenches may supply the action via callback before the engine supports it.
  const group = resolveDesecrationTargetGroup(item.itemClass);
  if ((group !== 'weapon' && group !== 'armour') || item.itemClass === 'Quiver') {
    return uiText(locale, '仅适用于武器和护甲。', 'Requires a weapon or armour.', '僅適用於武器和防具。');
  }
  const tier = getVaalInfuserRiskTier(item.quality);
  if (tier === 'ineligible') return uiText(locale, '品质至少需要 20%。', 'Requires at least 20% quality.', '品質至少需要 20%。');
  if (tier === 'capped') return uiText(locale, '品质已达上限。', 'Quality is capped.', '品質已達上限。');
  return '';
}

function VaalAnointTools({ locale, craftState: item, ctx, onApplyAction, anointOptions }: Props) {
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const options = useMemo(() => filterAnointOptions(anointOptions, query), [anointOptions, query]);
  const selected = options.find(option => option.passiveId === selectedId);
  const reason = infuserReason(item, ctx, locale);
  const qualityCap = baseQualityCap(item, 30);
  const amulet = item.itemClass === 'Amulet';
  const canAnoint = amulet && !item.sanctified && !item.corrupted && !item.destroyed && !item.pendingDesecration;
  const search = uiText(locale, '搜索天赋或涂油材料', 'Search passives or oils', '搜尋天賦或塗油材料');
  return (
    <section data-testid="craft-endgame-vaal-anoint" className={columns}>
      <div className={card}>
        <h4 className="font-semibold text-amber-200">{uiText(locale, '瓦尔助能装置', 'Vaal Infuser', '瓦爾助能裝置')}</h4>
        <p>{uiText(locale, '当前品质', 'Current quality', '目前品質')} {item.quality}% / {qualityCap}%</p>
        <p className={item.quality >= 27 ? 'text-rose-300' : 'text-amber-300'}>
          {item.rarity === 'UNIQUE' ? uiText(locale, `提升品质至 ${qualityCap}% 并腐化装备。`, `Raises quality to ${qualityCap}% and corrupts the item.`, `提升品質至 ${qualityCap}% 並腐化裝備。`) : uiText(
            locale,
            item.quality < 24 ? '当前腐化风险约 15%（品质越高风险越高）。' : item.quality < 27 ? '当前腐化风险约 25%（中风险）。' : '当前腐化风险约 35%（高风险，请谨慎冲击）。',
            item.quality < 24 ? 'Corruption risk ~15% (rises with quality).' : item.quality < 27 ? 'Corruption risk ~25% (medium risk).' : 'Corruption risk ~35% (high risk).',
            item.quality < 24 ? '目前腐化風險約 15%（品質越高風險越高）。' : item.quality < 27 ? '目前腐化風險約 25%（中風險）。' : '目前腐化風險約 35%（高風險，請謹慎衝擊）。',
          )}
        </p>
        {reason && <p className="text-slate-300">{reason}</p>}
        <button className={primary} type="button" disabled={!!reason} onClick={() => onApplyAction({ kind: 'vaal_infuser' })}>
          {uiText(locale, '使用瓦尔助能装置', 'Use Vaal Infuser', '使用瓦爾助能裝置')}
        </button>
      </div>
      <div className={card}>
        <h4 className="font-semibold text-amber-200">{uiText(locale, '项链涂油', 'Amulet anoint', '項鍊塗油')}</h4>
        {item.anoint && <p className="rounded bg-emerald-500/10 p-2 text-emerald-200">
          {uiText(locale, '当前涂油', 'Current anoint', '目前塗油')} · {nameOf(locale, item.anoint)}
        </p>}
        {item.sanctified ? (
          <p role="alert" className={error}>
            {uiText(locale, '已圣化装备不可涂油！', 'Sanctified amulets cannot be anointed!', '已聖化裝備不可塗油！')}
          </p>
        ) : !amulet ? (
          <p>{uiText(locale, '请先选择项链。', 'Select an amulet first.', '請先選擇項鍊。')}</p>
        ) : !canAnoint && <p className={error}>
          {uiText(locale, '当前项链无法修改。', 'This amulet cannot be modified.', '目前的項鍊無法修改。')}
        </p>}
        {amulet && (
          <>
            <input type="search" className={field} aria-label={search} placeholder={search} value={query}
              onChange={event => { setQuery(event.target.value); setSelectedId(''); }} />
            <select className={field} aria-label={uiText(locale, '选择天赋', 'Choose a passive', '選擇天賦')}
              value={selected?.passiveId ?? ''} onChange={event => setSelectedId(event.target.value)}>
              <option value="">{options.length ? uiText(locale, '选择天赋', 'Choose a passive', '選擇天賦')
                : uiText(locale, '未找到天赋', 'No passives found', '找不到天賦')}</option>
              {options.map(option => <option key={option.passiveId} value={option.passiveId}>
                {nameOf(locale, option)}
              </option>)}
            </select>
            {selected && <ul className="flex flex-wrap gap-1">
              {selected.oils.map((id, index) => <li key={index} className="rounded bg-white/5 px-2 py-1 text-sky-200">
                {localizedCraftText(locale, anointReagents[id]?.[locale] ?? id)}
              </li>)}
            </ul>}
            <button type="button" className={primary} disabled={!canAnoint || !selected}
              onClick={() => selected && onApplyAction({ ...selected, kind: 'anoint' })}>
              {uiText(locale, '应用涂油', 'Apply Anoint', '套用塗油')}
            </button>
          </>
        )}
      </div>
    </section>
  );
}

type Side = 'A' | 'B';
type Donor = { item: CraftingItemState; selected: string[] };

export function areRecombineDonorsDistinct(a: CraftingItemState, b: CraftingItemState) {
  return !a.id || a.id !== b.id;
}

export function Recombinator({ locale, ctx, craftState, activeOmenIds, onToggleLuckyOmen, onPreviewRecombine, onExecuteRecombine, onLoadRecombinedItem, buildDeltaContext }: Props) {
  const [donors, setDonors] = useState<Partial<Record<Side, Donor>>>({});
  const [chosenBase, setChosenBase] = useState<Side>('A');
  const [result, setResult] = useState<RecombineExecutionResult>();
  const [randomBase, setRandomBase] = useState(false);
  const [localLucky, setLocalLucky] = useState(false);
  const useLuckyOmen = onToggleLuckyOmen ? !!activeOmenIds?.includes('OmenofRecombination') : localLucky;
  const { A, B } = donors;
  const sameItem = Boolean(A && B && !areRecombineDonorsDistinct(A.item, B.item));
  const input = useMemo<RecombineInput | undefined>(() => A && B && !sameItem ? {
    itemA: A.item, itemB: B.item, selectedAUids: A.selected, selectedBUids: B.selected, chosenBase, useLuckyOmen, randomBase,
  } : undefined, [A, B, sameItem, chosenBase, useLuckyOmen, randomBase]);
  const preview = useMemo(() => input && onPreviewRecombine(input), [input, onPreviewRecombine]);
  const compare = !randomBase && !!buildDeltaContext && preview?.valid && input?.itemA.itemClass === craftState.itemClass;
  const candidates = useMemo(() => compare && input
    ? [{ key: 'recombine', item: synthesizeRecombinePreviewItem(input) }] : [], [compare, input]);
  const deltas = useBuildDeltas(buildDeltaContext, candidates, locale);

  function update(side: Side, donor?: Donor) {
    setDonors(previous => ({ ...previous, [side]: donor }));
    setResult(undefined);
  }

  function execute() {
    if (!input || !preview?.valid) return;
    const res = onExecuteRecombine(input);
    if (res.ok) setDonors({});
    setResult(res);
    if (res.ok && res.succeeded && res.resultItem) onLoadRecombinedItem(res.resultItem, res.consumedMaterials);
  }

  function donorCard(side: Side) {
    const donor = donors[side];
    const item = donor?.item;
    const base = item?.baseName ?? '';
    const extra = ctx.meta.extraBases?.[base];
    const affixes = item ? [...item.prefixes, ...item.suffixes] : [];
    return (
      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-1">
          <button type="button" className={button}
            onClick={() => update(side, { item: structuredClone(craftState), selected: [] })}>
            {uiText(locale, '设为底材', 'Set as item', '設為基底')} {side}
          </button>
          <button type="button" className={button} disabled={!item} onClick={() => update(side)}>
            {uiText(locale, '清空', 'Clear', '清除')} {side}
          </button>
        </div>
        {item && donor && (
          <>
            <h4 className="font-semibold text-sky-200">
              {localizedCraftText(locale, base, lookupBaseNameZh(base, 'poe2') ?? extra?.zh,
                lookupBaseNameZhTw(base, 'poe2') ?? extra?.zhTw)} · {uiText(locale, '物等', 'Item level', '物等')} {item.itemLevel}
            </h4>
            {!affixes.length && <p>{uiText(locale, '无词缀', 'No modifiers', '無詞綴')}</p>}
            {affixes.map(affix => (
              <label key={affix.uid} className="flex cursor-pointer items-start gap-2 rounded bg-white/5 p-2">
                <input type="checkbox" className="mt-1 shrink-0 accent-amber-400" checked={donor.selected.includes(affix.uid)}
                  onChange={event => update(side, { item, selected: event.target.checked
                    ? [...donor.selected, affix.uid] : donor.selected.filter(uid => uid !== affix.uid) })} />
                <span className="min-w-0">
                  <span className="text-slate-400">
                    {affix.side === 'P' ? uiText(locale, '前缀', 'Prefix', '前綴') : uiText(locale, '后缀', 'Suffix', '後綴')}
                  </span> · {localizedCraftText(locale, affix.enLines.join(' / '), affix.zhLines.join(' / '), affix.zhTwLines.join(' / '))}
                </span>
              </label>
            ))}
          </>
        )}
        <button type="button" disabled={randomBase} aria-pressed={!randomBase && chosenBase === side} className={`${button} aria-pressed:border-amber-400 aria-pressed:text-amber-200`}
          onClick={() => { setChosenBase(side); setResult(undefined); }}>
          {uiText(locale, '保留底材', 'Keep base', '保留基底')} {side}
        </button>
      </div>
    );
  }

  const chance = (preview?.successProbability ?? 0) * 100;
  const chanceLabel = uiText(locale, '成功率', 'Success chance', '成功率');
  return (
    <section data-testid="craft-endgame-recombinator" className="min-w-0 space-y-3">
      <p className="text-slate-300">{uiText(locale, '依次从工作台保存两件底材，再勾选要保留的词缀。',
        'Save two items from the workbench, then select the modifiers to keep.', '依序從工作台儲存兩件基底，再勾選要保留的詞綴。')}</p>
      <div className="flex flex-wrap gap-3">
        <label><input type="checkbox" data-testid="craft-recomb-lucky-omen" checked={useLuckyOmen}
          onChange={() => { setResult(undefined); if (onToggleLuckyOmen) onToggleLuckyOmen(); else setLocalLucky(!localLucky); }} />{' '}
          {uiText(locale, '重组预兆（幸运）', 'Omen of Recombination (Lucky)', '重組之兆（幸運）')}</label>
        <label><input type="checkbox" data-testid="craft-recomb-random-base" checked={randomBase}
          onChange={event => { setResult(undefined); setRandomBase(event.target.checked); }} />{' '}
          {uiText(locale, '随机底材（各 50%）', '50/50 Random Base', '隨機基底（各 50%）')}</label>
      </div>
      <div className={columns}>{donorCard('A')}{donorCard('B')}</div>
      {sameItem && <p role="alert" className={error}>{uiText(locale,
        '重组需要两件不同的物品，请更换其中一件底材。',
        'Recombination requires two distinct items. Replace one of the donors.',
        '重組需要兩件不同的物品，請更換其中一件基底。')}</p>}
      {preview && <div aria-live="polite" className="space-y-1">
        <p className="flex flex-wrap items-center gap-2 font-semibold tabular-nums text-emerald-300">
          {preview.luckyApplied && <span>{uiText(locale, '基础', 'Base', '基礎')} {((preview.baseSuccessProbability ?? 0) * 100).toFixed(2)}% →</span>}
          {preview.luckyApplied ? uiText(locale, '幸运', 'Lucky', '幸運') : chanceLabel} {chance.toFixed(2)}%
          <CraftDeltaBadge delta={deltas.recombine} testId="recombine-delta" />
        </p>
        <progress aria-label={chanceLabel} className="block h-2 w-full accent-emerald-400" value={chance} max={100} />
        {preview.valid
          ? <p>{localizedCraftText(locale, preview.expectedCostNoteEn, preview.expectedCostNoteZh, preview.expectedCostNoteZhTw)}</p>
          : <p className={error}>{localizedCraftText(locale, preview.reasonEn, preview.reasonZh, preview.reasonZhTw) ||
            uiText(locale, '无法重组所选词缀。', 'Cannot recombine these modifiers.', '無法重組所選詞綴。')}</p>}
      </div>}
      <button type="button" className={primary} disabled={!preview?.valid} onClick={execute}>
        {uiText(locale, '执行重组', 'Recombine', '執行重組')}
      </button>
      {result && <p role="status" className={result.ok && result.succeeded ? 'rounded-md bg-emerald-950 p-2 text-emerald-200' : error}>
        {result.succeeded && result.chosenBase && <span>{uiText(locale, '底材', 'Base', '基底')} {result.chosenBase} · </span>}
        {localizedCraftText(locale, result.logEn, result.logZh, result.logZhTw)}
      </p>}
    </section>
  );
}

const tabs = [
  ['符文/灵魂核心', 'Runes & Soul Cores', '符文/靈魂核心', RuneTools],
  ['辛格拉的发辫', "Hinekora's Lock", '辛格拉的髮辮', HinekoraTools],
  ['瓦尔助能装置 & 涂油', 'Vaal Infuser & Anoint', '瓦爾助能裝置與塗油', VaalAnointTools],
  ['双底材重组器', 'Two-item Recombinator', '雙基底重組器', Recombinator],
] as const;

export function CraftingEndgameToolsPanel(props: Props) {
  const [tab, setTab] = useState(0);
  const hideRunes = jewelOnly(props.craftState);
  const activeTab = hideRunes && tab === 0 ? 1 : tab;
  const title = uiText(props.locale, '终局工艺工具', 'Endgame crafting tools', '終局工藝工具');
  return (
    <details data-testid="craft-endgame-tools-panel"
      className="group min-w-0 max-w-full overflow-x-hidden break-words rounded-lg border border-white/10 bg-[#0d1320] text-xs leading-relaxed text-slate-200 [overflow-wrap:anywhere] sm:text-sm">
      <summary className="flex cursor-pointer items-center gap-2 p-3 font-semibold text-amber-200">
        <Wrench size={16} />{title}<ChevronDown size={16} className="ml-auto group-open:rotate-180" />
      </summary>
      <div className="min-w-0 space-y-3 px-3 pb-3">
        <div role="group" aria-label={title} className="grid grid-cols-2 gap-1 lg:grid-cols-4">
          {tabs.map(([zh, en, tw], index) => hideRunes && index === 0 ? null : (
            <button key={en} type="button" aria-pressed={activeTab === index} onClick={() => setTab(index)}
              className={`${button} aria-pressed:border-amber-400/60 aria-pressed:bg-amber-400/10 aria-pressed:text-amber-200`}>
              {uiText(props.locale, zh, en, tw)}
            </button>
          ))}
        </div>
        {/* Keep donor snapshots and previews while switching tools. */}
        {tabs.map(([, en, , Tool], index) => (
          <div key={en} hidden={activeTab !== index}><Tool {...props} /></div>
        ))}
      </div>
    </details>
  );
}

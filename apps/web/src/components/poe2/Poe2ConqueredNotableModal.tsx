import { useMemo, useState } from 'react';
import { localizeText, toTraditionalZh, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../../store/useWebPobStore';
import {
  formatPoe2ConqueredByKey, formatPoe2TimelessPassiveStats, poe2ConquerorLabel, poe2TimelessJewelLabel,
  type Poe2TimelessContext, type Poe2TimelessPassive,
} from '../../utils/poe2/poe2ConqueredNotables';
import type { TimelessNodeAnnotation } from '../../utils/timelessNodeTooltipTypes';
import { PlannerDialog } from '../PlannerDialog';

interface Props {
  context: Poe2TimelessContext;
  annotations: ReadonlyMap<number, TimelessNodeAnnotation>;
  initialNodeId?: number;
  onClose: () => void;
}

const field = 'block w-full min-w-0 max-w-full rounded-md border border-slate-600 bg-slate-950 p-2 text-sm focus:border-purple-400';
const historyButton = 'rounded px-2 py-2 text-xs hover:bg-slate-800 disabled:opacity-40';

export function Poe2ConqueredNotableModal({ context, annotations, initialNodeId, onClose }: Props) {
  const { build, locale, setPassiveNodeOverride, undo, redo, canUndo, canRedo } = useWebPobStore();
  const { jewel, parsed, socketNodeId, notables, candidates, desecratedOverrides, allocated, solved } = context;
  const isEquippedOwner = Boolean(jewel?.id && build.tree.socketedJewels?.[socketNodeId] === jewel.id);
  const [focusId, setFocusId] = useState(initialNodeId);
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState('');
  const nodeId = notables.find(node => node.id === focusId)?.id ?? notables[0]?.id;
  const active = nodeId !== undefined ? annotations.get(nodeId) : undefined;
  const text = (cn: string, en: string, tw: string) => uiText(locale, cn, en, tw);
  const label = (option: Poe2TimelessPassive) => text(option.zhCn, option.en, option.zhTw);
  const resultName = (ann: TimelessNodeAnnotation) =>
    text(ann.newNameZh ?? '', ann.newNameEn ?? '', ann.newNameZhTw ?? toTraditionalZh(ann.newNameZh ?? ''));
  const sourceLabel = (source: TimelessNodeAnnotation['resolutionSource']) => {
    if (source === 'manual_override') return text('手动', 'Manual', '手動');
    if (source === 'desecrated_override') return text('渎灵', 'Desecrated', '褻瀆');
    return text('自动', 'Auto-solved', '自動');
  };
  const indexed = useMemo(() => [...candidates, ...desecratedOverrides].map(option => {
    const cn = formatPoe2TimelessPassiveStats(option, 'zh-CN');
    const tw = formatPoe2TimelessPassiveStats(option, 'zh-TW');
    const search = [option.en, option.zhCn, option.zhTw, ...(option.aliases ?? []), ...option.stats, ...cn, ...tw].join(' ').toLowerCase();
    return { option, search, cn, tw };
  }), [candidates, desecratedOverrides]);
  const options = indexed.filter(entry => entry.search.includes(query.trim().toLowerCase()));
  const selected = options.find(entry => entry.option.id === chosen)?.option;
  const apply = (option: Poe2TimelessPassive) => {
    if (nodeId === undefined || !isEquippedOwner) return;
    setPassiveNodeOverride(nodeId, {
      name: option.en, stats: option.stats, conqueredBy: formatPoe2ConqueredByKey(parsed, socketNodeId),
    });
    setChosen('');
  };
  return <PlannerDialog testId="poe2-conquered-notable-modal" onClose={onClose}
    title={text('永恒珠宝征服核心天赋', 'Timeless Conquered Notables', '永恆珠寶征服核心天賦')}>
    <div className="min-h-0 min-w-0 space-y-3 overflow-y-auto text-sm [overflow-wrap:anywhere]">
      <p className="text-xs text-purple-200">
        {poe2TimelessJewelLabel(parsed.jewelType, locale)} · {poe2ConquerorLabel(parsed.conqueror, locale)}
        {' · '}{text('种子', 'Seed', '種子')} {parsed.seed} · {text('插槽', 'Socket', '插槽')} #{socketNodeId}
      </p>
      {nodeId === undefined ? <p>{text('范围内无核心天赋', 'No Notables in radius', '範圍內無核心天賦')}</p> : <>
        <select data-testid="poe2-conquered-node-select" className={field} value={nodeId}
          aria-label={text('征服核心天赋', 'Conquered Notable', '征服核心天賦')}
          onChange={event => { setFocusId(Number(event.target.value)); setChosen(''); setQuery(''); }}>
          {notables.map(node => {
            const ann = annotations.get(node.id);
            const prefix = allocated.has(node.id) ? text('[已点亮] ', '[Allocated] ', '[已點亮] ') : '';
            const source = sourceLabel(ann?.resolutionSource);
            const suffix = ann?.mode === 'replace'
              ? ` → ${resultName(ann)}${text(`（${source}）`, ` (${source})`, `（${source}）`)}${ann.resolutionSource === 'manual_override' ? ' ✓' : ''}`
              : text('（待指定）', ' (Unassigned)', '（待指定）');
            return <option key={node.id} value={node.id}>{prefix}{localizeText(node.name, locale)}{suffix}</option>;
          })}
        </select>
        {active?.mode === 'replace' && <div data-testid="poe2-conquered-active-result" className="rounded-md border border-purple-400/40 bg-purple-950/30 p-2 text-xs text-purple-100">
          <p className="font-semibold text-amber-200">{resultName(active)} · {sourceLabel(active.resolutionSource)}</p>
          {formatPoe2TimelessPassiveStats(active, locale).map((s, i) => <p key={i}>{s}</p>)}
          {active.resolutionSource === 'manual_override' && <button type="button" data-testid="poe2-conquered-clear-btn" className="mt-1 py-1 text-rose-200 hover:underline"
            disabled={!isEquippedOwner}
            onClick={() => { if (!isEquippedOwner) return; setPassiveNodeOverride(nodeId, null); setChosen(''); }}>
            {solved?.notables.has(nodeId)
              ? text('恢复自动推算结果', 'Reset to auto-solved', '恢復自動推算結果')
              : text('恢复待指定 / 原天赋', 'Reset to unassigned / original passive', '恢復待指定 / 原天賦')}
          </button>}
        </div>}
        <input type="search" data-testid="poe2-conquered-search-input" className={field} value={query}
          aria-label={text('搜索转化天赋', 'Search replacements', '搜尋轉化天賦')}
          placeholder={text('按名称或属性搜索', 'Search by name or stat', '依名稱或屬性搜尋')}
          onChange={event => { setQuery(event.target.value); setChosen(''); }} />
        <div className="grid max-h-[40dvh] min-w-0 grid-cols-1 gap-2 overflow-y-auto overscroll-contain pr-1 sm:grid-cols-2">
          {options.length === 0 && <p className="text-slate-400">{text('无匹配天赋', 'No matches', '無符合的天賦')}</p>}
          {options.map(({ option, cn, tw }) => <button type="button" key={option.id} data-testid="poe2-conquered-option"
            aria-pressed={option.id === chosen} onClick={() => setChosen(option.id)} onDoubleClick={() => apply(option)}
            className="min-w-0 rounded-md border border-slate-700 bg-slate-900 p-2 text-left text-xs leading-5 text-slate-300 hover:border-purple-400 aria-pressed:border-amber-300 aria-pressed:bg-purple-900/40">
            <span className="block font-semibold text-amber-200">{label(option)}</span>
            {(locale === 'en' ? option.stats : locale === 'zh-TW' ? tw : cn).map((stat, i) =>
              <span key={i} className="block">{stat}</span>)}
          </button>)}
        </div>
      </>}
    </div>
    <div className="mt-3 flex shrink-0 flex-wrap items-center gap-2 border-t border-slate-700 pt-3">
      <button type="button" className={historyButton} disabled={!canUndo || !isEquippedOwner} onClick={() => isEquippedOwner && undo()}>{text('撤销', 'Undo', '復原')}</button>
      <button type="button" className={historyButton} disabled={!canRedo || !isEquippedOwner} onClick={() => isEquippedOwner && redo()}>{text('重做', 'Redo', '重做')}</button>
      <button type="button" data-testid="poe2-conquered-apply-btn" disabled={!selected || !isEquippedOwner} onClick={() => selected && apply(selected)}
        className="ml-auto rounded-md border border-amber-400/60 bg-amber-300 px-4 py-2 text-sm font-semibold text-slate-950 disabled:opacity-40">
        {text('应用转化', 'Apply replacement', '套用轉化')}
      </button>
    </div>
  </PlannerDialog>;
}

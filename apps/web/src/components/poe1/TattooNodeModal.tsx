import { useMemo, useState } from 'react';
import { getTreeForGame } from '@webpob/data';
import { localizeText } from '@webpob/i18n';
import { useWebPobStore } from '../../store/useWebPobStore';
import { eligibleTattooNodes, overrideLabel, overrideStatLabel, tattooNodeTarget, tattooOptions } from '../../utils/poe1/tattooEditor';
import { PlannerDialog, plannerText } from '../PlannerDialog';

export default function TattooNodeModal({ onClose }: { onClose: () => void }) {
  const { build, locale, treeRevision, setPassiveNodeOverride, undo, redo, canUndo, canRedo } = useWebPobStore();
  const text = (en: string, cn: string, tw: string) => plannerText(locale, en, cn, tw);
  const tree = useMemo(() => getTreeForGame(build.game, build.tree.treeVersion), [build.game, build.tree.treeVersion, treeRevision]);
  const nodes = eligibleTattooNodes(build, tree.nodes);
  const [nodeId, setNodeId] = useState((nodes.find(node => node.kind === 'small' && !build.tree.nodeOverrides?.[node.id]) ?? nodes[0])?.id ?? 0);
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState('');
  const node = tree.nodes[nodeId];
  const target = node && tattooNodeTarget(node);
  const active = build.tree.nodeOverrides?.[nodeId];
  const options = tattooOptions.filter(option => option.target === target &&
    !(option.target === 'mastery' && Object.entries(build.tree.nodeOverrides ?? {}).some(([id, override]) => Number(id) !== nodeId && override.name === option.name && build.tree.allocatedNodeIds.includes(Number(id)))) &&
    [option.name, option.zh, option.zhTw, ...option.stats, ...option.stats.flatMap(stat => [overrideStatLabel(stat, 'zh-CN'), overrideStatLabel(stat, 'zh-TW')])].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const selected = options.find(option => option.name === chosen);
  return <PlannerDialog testId="tattoo-node-modal" title={text('Tattoo / Runegraft Editor', '纹身 / 符文嫁接', '紋身 / 符文嫁接')} onClose={onClose}>
    <p className="mb-3 text-xs text-zinc-400">{text('Replace an allocated +10 attribute passive with a Tattoo, or a mastery with a Runegraft.', '用纹身替换已分配的 +10 属性天赋，或用符文嫁接替换专精。', '以紋身替換已配置的 +10 屬性天賦，或以符文嫁接替換專精。')}</p>
    {!nodes.length ? <p>{text('No eligible allocated nodes', '没有符合条件的已分配天赋', '沒有符合條件的已配置天賦')}</p> : <>
      <select data-testid="tattoo-node-select" aria-label={text('Allocated passive', '已分配天赋', '已配置天賦')} className="pob-input mb-3 w-full min-w-0 rounded p-2 text-sm" value={nodeId} onChange={event => { setNodeId(Number(event.target.value)); setChosen(''); }}>
        {nodes.map(node => <option key={node.id} value={node.id}>{localizeText(node.name, locale)} · {node.id}{build.tree.nodeOverrides?.[node.id] ? ' ✓' : ''}</option>)}
      </select>
      {active && <div className="mb-3 rounded border border-teal-700 p-2 text-sm"><p data-testid="tattoo-active-name">{overrideLabel(active, locale)}</p>{active.stats.map((stat, index) => <p key={index} className="text-xs text-zinc-300">{overrideStatLabel(stat, locale)}</p>)}<button data-testid="tattoo-clear-btn" className="mt-2 text-rose-300" onClick={() => setPassiveNodeOverride(nodeId, null)}>{text('Restore original passive', '恢复原始天赋', '恢復原始天賦')}</button></div>}
      <input data-testid="tattoo-search-input" aria-label={text('Search Tattoos / Runegrafts', '搜索纹身 / 符文嫁接', '搜尋紋身 / 符文嫁接')} placeholder={text('Search Tattoos / Runegrafts', '搜索纹身 / 符文嫁接', '搜尋紋身 / 符文嫁接')} className="pob-input mb-3 min-w-0 rounded p-2 text-sm" value={query} onChange={event => setQuery(event.target.value)} />
      <div className="min-h-0 space-y-2 overflow-y-auto">{options.map(option => <button type="button" data-testid="tattoo-option" aria-pressed={chosen === option.name} key={option.name} onClick={() => setChosen(option.name)} className={`block w-full rounded border p-3 text-left ${chosen === option.name ? 'border-teal-400 bg-teal-400/10' : 'border-zinc-700'}`}><span className="text-sm">{overrideLabel(option, locale)}</span>{option.stats.map((stat, index) => <p key={index} className="text-xs text-zinc-400">{overrideStatLabel(stat, locale)}</p>)}</button>)}</div>
      <button type="button" data-testid="tattoo-apply-btn" disabled={!selected} className="mt-3 shrink-0 rounded bg-teal-500 p-2 font-semibold text-black disabled:opacity-40" onClick={() => { if (selected) { setPassiveNodeOverride(nodeId, selected); setChosen(''); } }}>{text('Apply replacement', '应用替换', '套用替換')}</button>
    </>}
    <div className="mt-3 flex gap-3 text-sm"><button data-testid="tattoo-undo-btn" disabled={!canUndo} className="disabled:opacity-40" onClick={undo}>{text('Undo', '撤销', '復原')}</button><button data-testid="tattoo-redo-btn" disabled={!canRedo} className="disabled:opacity-40" onClick={redo}>{text('Redo', '重做', '重做')}</button></div>
  </PlannerDialog>;
}

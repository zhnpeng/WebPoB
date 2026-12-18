import { useEffect, useMemo, useState } from 'react';
import { getTreeForGame } from '@webpob/data';
import { localizeStatLine } from '@webpob/i18n';
import { useWebPobStore } from '../store/useWebPobStore';
import { anointCandidates, getCurrentAnointNotableName, loadAnointRecipes, matchesAnointSearch, notableLabel, rankAnointNotables, withAmuletAnoint, type AnointRecipes, type RankedAnoint } from '../utils/anointPlanner';
import { getLoadedTreeNodeSprites, loadTreeNodeSprites, type TreeNodeSpriteManifest } from '../utils/treeNodeSprites';
import { resolveLocalizedItemDisplay } from '../utils/itemDisplayName';
import { AnointRecipeChips } from './AnointRecipeChips';
import { PlannerDialog, plannerText } from './PlannerDialog';

export default function AnointSelectorModal({ onClose }: { onClose: () => void }) {
  const { build, locale, treeRevision, transformBuild } = useWebPobStore();
  const text = (en: string, cn: string, tw: string) => plannerText(locale, en, cn, tw);
  const [recipes, setRecipes] = useState<AnointRecipes>({});
  const [sprites, setSprites] = useState<TreeNodeSpriteManifest | null>(() => getLoadedTreeNodeSprites(build.game));
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'default' | 'dps' | 'ehp'>('default');
  const [selected, setSelected] = useState<number | null>(null);
  const [ranking, setRanking] = useState<RankedAnoint[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const tree = useMemo(() => getTreeForGame(build.game, build.tree.treeVersion), [build.game, build.tree.treeVersion, treeRevision]);
  const candidates = useMemo(() => anointCandidates(build, tree, recipes), [build, tree, recipes, treeRevision, locale]);
  const matchingCandidates = useMemo(() => candidates.filter(node => matchesAnointSearch(node, recipes[node.id]!, query)), [candidates, recipes, query, treeRevision, locale]);
  useEffect(() => {
    let active = true;
    loadAnointRecipes(build.game).then(data => { if (active) { setRecipes(data); setLoaded(true); } }).catch(() => { if (active) setError(true); });
    setSprites(getLoadedTreeNodeSprites(build.game));
    void loadTreeNodeSprites(build.game).then(data => { if (active && data) setSprites(data); });
    return () => { active = false; };
  }, [build.game]);
  useEffect(() => {
    let cancelled = false;
    setRanking([]);
    if (sort === 'default') { setBusy(false); return; }
    setBusy(true); setError(false);
    rankAnointNotables(build, matchingCandidates, sort, locale, () => cancelled).then(result => { if (!cancelled) setRanking(result); })
      .catch(() => { if (!cancelled) setError(true); }).finally(() => { if (!cancelled) setBusy(false); });
    return () => { cancelled = true; };
  }, [build, matchingCandidates, sort, locale]);
  const chrPlus = '+'; const chrEmpty = '';
  const byId = new Map(ranking.map(result => [result.nodeId, result]));
  const rows = [...matchingCandidates];
  if (sort !== 'default') rows.sort((a, b) => {
    const av = byId.get(a.id); const bv = byId.get(b.id);
    return sort === 'dps' ? (bv?.dpsPct ?? -Infinity) - (av?.dpsPct ?? -Infinity) : (bv?.ehpPct ?? -Infinity) - (av?.ehpPct ?? -Infinity);
  });
  const amulet = build.items[build.equipped.Amulet ?? ''];
  const current = getCurrentAnointNotableName(amulet);
  const currentNode = Object.values(tree.nodes).find(node => node.name.en === current);
  const chosen = selected !== null ? tree.nodes[selected] : null;
  return <PlannerDialog testId="anoint-selector-modal" title={text('Amulet Anoint Planner', '项链涂油规划', '項鍊塗油規劃')} onClose={onClose}>
    <div className="mb-3 break-words text-sm text-zinc-300">
      <p>{amulet ? resolveLocalizedItemDisplay(amulet, locale, build.game).listTitle : text('A base amulet will be created', '将创建基础项链', '將建立基礎項鍊')}</p>
      <p data-testid="current-anoint">{text('Current anoint: ', '当前涂油：', '目前塗油：')}{currentNode ? notableLabel(currentNode, locale) : current ?? text('None', '无', '無')}</p>
      {current && <button type="button" data-testid="anoint-remove-btn" className="mt-1 text-rose-300 underline" onClick={() => transformBuild(cur => withAmuletAnoint(cur, null))}>{text('Remove anoint', '移除涂油', '移除塗油')}</button>}
    </div>
    <div className="mb-3 flex flex-wrap gap-2">
      <input data-testid="anoint-search-input" aria-label={text('Search notable, stat or reagent', '搜索天赋、属性或油料', '搜尋天賦、屬性或油料')} placeholder={text('Search notable, stat or reagent', '搜索天赋、属性或油料', '搜尋天賦、屬性或油料')} value={query} onChange={event => setQuery(event.target.value)} className="pob-input min-w-0 flex-1 rounded p-2 text-sm" />
      <select data-testid="anoint-sort-select" aria-label={text('Sort', '排序', '排序')} value={sort} onChange={event => setSort(event.target.value as typeof sort)} className="pob-input max-w-full rounded p-2 text-sm">
        <option value="default">{text('Default order', '默认排序', '預設排序')}</option><option value="dps">{text('Sort by DPS', '按 DPS 排序', '按 DPS 排序')}</option><option value="ehp">{text('Sort by EHP', '按 EHP 排序', '按 EHP 排序')}</option>
      </select>
    </div>
    {busy && <p role="status" className="mb-2 text-xs text-amber-200">{text('Calculating in worker…', '正在后台计算…', '正在背景計算…')}</p>}
    {error && <p role="alert" className="text-rose-300">{text('Unable to load recipes or calculate ranking. Reopen to retry.', '配方加载或排序计算失败，请重新打开重试。', '配方載入或排序計算失敗，請重新開啟重試。')}</p>}
    <div className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain pr-1">
      {!loaded && !error && <p role="status">{text('Loading recipes…', '正在加载配方…', '正在載入配方…')}</p>}
      {loaded && rows.length === 0 && <p>{text('No matching unallocated notables', '没有匹配的未分配核心天赋', '沒有符合的未配置核心天賦')}</p>}
      {rows.map(node => <button type="button" data-testid="anoint-notable-row" aria-pressed={selected === node.id} key={node.id} onClick={() => setSelected(node.id)} className={`block w-full min-w-0 rounded border p-3 text-left ${selected === node.id ? 'border-amber-400 bg-amber-400/10' : 'border-zinc-700 hover:bg-white/5'}`}>
        <div className="flex flex-wrap justify-between gap-1 text-sm font-semibold"><span>{notableLabel(node, locale)}</span>{byId.has(node.id) && <span data-testid="anoint-ranking-badge" className="text-emerald-300">{sort === 'dps' ? `${byId.get(node.id)!.dpsPct >= 0 ? chrPlus : chrEmpty}${byId.get(node.id)!.dpsPct.toFixed(2)}% DPS` : `${byId.get(node.id)!.ehpPct >= 0 ? chrPlus : chrEmpty}${byId.get(node.id)!.ehpPct.toFixed(2)}% EHP`}</span>}</div>
        <div className="my-2"><AnointRecipeChips recipe={recipes[node.id]!} locale={locale} sprites={sprites} iconSize={18} /></div>
        {((locale === 'zh-TW' ? node.statsZhTw ?? node.statsZh : locale === 'zh-CN' ? node.statsZh : undefined) ?? node.stats).map((stat, index) => <p key={index} className="break-words text-xs text-zinc-400">{localizeStatLine(stat, locale, build.game)}</p>)}
      </button>)}
    </div>
    <button type="button" data-testid="anoint-apply-btn" disabled={!chosen} onClick={() => { if (chosen) { transformBuild(cur => withAmuletAnoint(cur, chosen.name.en)); onClose(); } }} className="mt-3 shrink-0 rounded bg-amber-500 px-4 py-2 font-semibold text-black disabled:opacity-40">{text('Apply anoint', '应用涂油', '套用塗油')}{chosen ? ` · ${notableLabel(chosen, locale)}` : ''}</button>
  </PlannerDialog>;
}

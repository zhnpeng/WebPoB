import { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Hammer, Route, Search, TriangleAlert, X } from 'lucide-react';
import type { Locale } from '@webpob/core';
import {
  filterFormulaRecipes,
  type CraftDataContext, type CraftFormulaArchetype, type CraftFormulaBudgetTier, type CraftFormulaRecipe, type CraftFormulaSlot,
} from '@webpob/craft';
import { lookupBaseNameZh, lookupBaseNameZhTw } from '@webpob/data';
import { toTraditionalZh, uiText } from '@webpob/i18n';
import { getCraftItemIconSpec, getCraftMaterialLabel } from '../../utils/poe2/craftingGuide';
import { ItemIcon } from '../ItemIcon';
import { CraftMaterialIcon } from './CraftMaterialIcon';

export interface CraftingFormulaBookModalProps {
  open: boolean;
  onClose: () => void;
  locale: Locale;
  ctx: CraftDataContext;
  recipes: readonly CraftFormulaRecipe[];
  onLoadStarterIntoWorkbench: (recipe: CraftFormulaRecipe) => void;
  onOpenRecipeInPlanner: (recipe: CraftFormulaRecipe) => void;
}

function Pills<T extends string>({ label, options, value, select }: {
  label: string;
  options: Record<T, string>;
  value: T;
  select: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex min-w-0 flex-wrap items-center gap-1">
      <span className="w-16 text-xs text-slate-400 max-sm:sr-only">{label}</span>
      {(Object.keys(options) as T[]).map(key => (
        <button type="button" key={key} aria-pressed={key === value} onClick={() => select(key)}
          className={`rounded-full border px-2.5 py-1.5 text-xs transition-colors ${value === key
            ? 'border-amber-300/60 bg-amber-300/15 text-amber-100'
            : 'border-slate-700 text-slate-300 hover:bg-slate-800'}`}>
          {options[key]}
        </button>
      ))}
    </div>
  );
}

const budgetStyle = {
  starter: 'bg-emerald-400/10 text-emerald-200',
  midgame: 'bg-sky-400/10 text-sky-200',
  endgame: 'bg-purple-400/10 text-purple-200',
};

function baseLabel(name: string, locale: Locale) {
  if (locale === 'en') return name;
  const simplified = lookupBaseNameZh(name, 'poe2') ?? name;
  return locale === 'zh-TW' ? lookupBaseNameZhTw(name, 'poe2') ?? toTraditionalZh(simplified) : simplified;
}

function materialLabel(id: string, ctx: CraftDataContext, locale: Locale) {
  const label = getCraftMaterialLabel(id, ctx, locale);
  if (locale !== 'zh-CN') return label;
  return label.replace('纯黄之金', '纯皇之金').replace('艾德拉血瓶', '埃德拉血瓶')
    .replace('里斯瓦血瓶', '瑞瑟瓦血瓶').replace('完美战斗精髓', '完美激战精髓')
    .replace('狂妄精髓', '浮夸精髓');
}

export function CraftingFormulaBookModal({
  open, onClose, locale, ctx, recipes, onLoadStarterIntoWorkbench, onOpenRecipeInPlanner,
}: CraftingFormulaBookModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const detail = useRef<HTMLElement>(null);
  const [slot, setSlot] = useState<CraftFormulaSlot | 'ALL'>('ALL');
  const [archetype, setArchetype] = useState<Exclude<CraftFormulaArchetype, 'all'> | 'ALL'>('ALL');
  const [budget, setBudget] = useState<CraftFormulaBudgetTier | 'ALL'>('ALL');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const matches = useMemo(() => filterFormulaRecipes(recipes, { slot, archetype, budget, query }),
    [recipes, slot, archetype, budget, query]);
  const selected = matches.find(r => r.id === selectedId) ?? matches[0];

  useEffect(() => {
    const node = dialog.current;
    if (!open || !node) return;
    if (!node.open) node.showModal();
    return () => {
      if (node.open) node.close();
    };
  }, [open]);

  if (!open) return null;
  const lang = locale === 'en' ? 'En' : locale === 'zh-TW' ? 'ZhTw' : 'Zh';
  const text = (cn: string, en: string, tw?: string) => uiText(locale, cn, en, tw);
  const slots = {
    ALL: text('全部', 'All'), Amulet: text('项链', 'Amulet', '項鍊'), Ring: text('戒指', 'Ring'),
    Weapon: text('武器', 'Weapon'), Boots: text('鞋子', 'Boots'), Helmet: text('头盔', 'Helmet'),
  };
  const builds = {
    ALL: text('全职业', 'All classes'), caster: text('法系', 'Caster'), melee: text('近战', 'Melee'),
    bow_crossbow: text('弓弩', 'Bow & crossbow'), minion: text('召唤', 'Minions'), es_defense: text('护盾防御', 'Energy Shield'),
  };
  const budgets = {
    ALL: text('全部预算', 'All budgets'), starter: text('开荒低价', 'Starter', '拓荒平價'),
    midgame: text('中期进阶', 'Midgame'), endgame: text('终局毕业', 'Endgame'),
  };
  const phases = {
    base: text('底材', 'Base', '基底'), prefix: text('前缀', 'Prefix'), suffix: text('后缀', 'Suffix'),
    desecrate: text('渎灵', 'Desecrate', '褻瀆'), mark: text('印记', 'Mark'), finish: text('收尾', 'Finish'),
  };
  const placeholder = text('搜索底材、职业、材料或技能', 'Search bases, classes, materials or skills', '搜尋基底、職業、材料或技能');
  const ilvl = (r: CraftFormulaRecipe) => {
    const [low, high] = r.ilvlRange;
    const range = low === high ? high : high === 35 || high === 64 ? `≤${high}` : `${low}–${high}`;
    return `${text('卡物等', 'iLvl')} ${range}`;
  };
  const choose = (id: string) => {
    setSelectedId(id);
    requestAnimationFrame(() => {
      const panel = detail.current;
      if (!panel) return;
      panel.scrollTop = 0;
      if (window.matchMedia('(max-width: 1023px)').matches) panel.scrollIntoView({ block: 'start' });
    });
  };

  return (
    <dialog ref={dialog} data-testid="craft-formula-book-modal" aria-labelledby="formula-book-title"
      onCancel={event => { event.preventDefault(); onClose(); }}
      onClick={event => {
        if (event.target !== event.currentTarget) return;
        const box = event.currentTarget.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) onClose();
      }}
      className="m-auto h-[94dvh] max-h-[96dvh] w-[96vw] max-w-6xl overflow-hidden rounded-xl border border-amber-200/25 bg-[#10141e] p-0 text-slate-200 shadow-2xl backdrop:bg-black/80">
      <div className="flex h-full min-w-0 flex-col break-words [overflow-wrap:anywhere]">
        <header className="flex shrink-0 items-center gap-2 border-b border-amber-200/20 bg-[#191c26] px-3 py-3 sm:px-5">
          <BookOpen aria-hidden className="shrink-0 text-amber-300" size={21} />
          <h2 id="formula-book-title" className="min-w-0 font-semibold leading-snug text-amber-100 sm:text-lg">
            {text('PoE 2 1.0 公式化做装宝典', 'PoE 2 1.0 Formula Crafting Handbook', 'PoE 2 1.0 公式化做裝寶典')}
          </h2>
          <span aria-live="polite" className="shrink-0 rounded-full bg-amber-300/10 px-2 py-1 text-xs tabular-nums text-amber-200">
            {matches.length}/{recipes.length}
          </span>
          <button type="button" aria-label={text('关闭', 'Close')} onClick={onClose}
            className="ml-auto shrink-0 rounded p-2 text-slate-300 hover:bg-white/10"><X size={20} /></button>
        </header>
        <div className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain lg:flex lg:flex-col lg:overflow-hidden">
          <div className="flex min-w-0 flex-wrap items-start justify-between gap-3 border-b border-slate-700/60 p-3 lg:shrink-0 lg:px-5">
            <div className="min-w-0 space-y-2">
              <Pills label={text('部位', 'Slot')} options={slots} value={slot} select={setSlot} />
              <Pills label={text('流派', 'Build')} options={builds} value={archetype} select={setArchetype} />
              <Pills label={text('预算', 'Budget')} options={budgets} value={budget} select={setBudget} />
            </div>
            <label className="flex w-full min-w-0 items-center gap-2 rounded-md border border-slate-700 bg-black/25 px-3 focus-within:border-amber-300 lg:w-80">
              <Search size={16} className="shrink-0 text-slate-400" />
              <input type="search" value={query} onChange={e => setQuery(e.target.value)} aria-label={placeholder}
                placeholder={placeholder} className="min-w-0 flex-1 bg-transparent py-2 text-base outline-none sm:text-sm" />
            </label>
          </div>
          {!selected ? (
            <div className="p-8 text-center text-sm text-slate-300">
              <p>{text('没有匹配的公式', 'No matching formulas', '沒有符合的公式')}</p>
              <button type="button" className="mt-3 rounded border border-amber-300/40 px-4 py-2 text-amber-200"
                onClick={() => { setSlot('ALL'); setArchetype('ALL'); setBudget('ALL'); setQuery(''); }}>
                {text('重置筛选', 'Reset filters', '重設篩選')}
              </button>
            </div>
          ) : (
            <div className="grid min-h-0 min-w-0 grid-cols-1 lg:flex-1 lg:grid-cols-12">
              <div className="max-h-[31dvh] min-w-0 space-y-2 overflow-x-hidden overflow-y-auto bg-black/20 p-3 lg:col-span-5 lg:max-h-none lg:border-r lg:border-slate-700">
                {matches.map(r => (
                  <button type="button" key={r.id} onClick={() => choose(r.id)} aria-pressed={r.id === selected.id}
                    className={`block w-full min-w-0 rounded-lg border p-3 text-left transition-colors ${r.id === selected.id
                      ? 'border-amber-300/60 bg-amber-200/5' : 'border-slate-700/80 bg-[#181e2a] hover:border-slate-500'}`}>
                    <span className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="rounded bg-slate-700/60 px-2 py-0.5">{slots[r.slot]}</span>
                      <span className={`rounded px-2 py-0.5 ${budgetStyle[r.budgetTier]}`}>{budgets[r.budgetTier]}</span>
                      <span className="text-amber-200">{ilvl(r)}</span>
                    </span>
                    <strong className="mt-2 block text-sm text-slate-100">{r[`title${lang}`]}</strong>
                    <span className="mt-1 block text-xs leading-relaxed text-slate-300">{r[`applicableBuilds${lang}`]}</span>
                    <span className="mt-1.5 block text-xs text-amber-200/90">{r[`estimatedCost${lang}`]}</span>
                  </button>
                ))}
              </div>
              <article key={selected.id} ref={detail}
                className="min-w-0 space-y-4 p-3 text-sm leading-relaxed lg:col-span-7 lg:overflow-x-hidden lg:overflow-y-auto lg:p-5">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="shrink-0 rounded-lg border border-slate-700 bg-black/30 p-1">
                    <ItemIcon game="poe2" item={{ baseName: selected.baseName, rarity: selected.starterRarity }}
                      slotHint={getCraftItemIconSpec(ctx.bases[selected.baseName]?.itemClass).slotHint} variant="slot"
                      width={58} height={72} label={baseLabel(selected.baseName, locale)} />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-base font-bold text-amber-100 sm:text-lg">{selected[`title${lang}`]}</h3>
                    <p>{baseLabel(selected.baseName, locale)} · {ilvl(selected)}</p>
                    <p className="text-xs text-amber-200">{text('预计单次消耗', 'Estimated per attempt', '預估單次消耗')} · {selected[`estimatedCost${lang}`]}</p>
                  </div>
                </div>
                <p className="text-slate-300">{selected[`summary${lang}`]}</p>
                <div className="rounded-md border border-teal-400/25 bg-teal-400/5 p-3">
                  <h4 className="font-semibold text-teal-200">{text('适用职业与流派', 'Classes and builds')}</h4>
                  {selected[`applicableBuilds${lang}`]}
                </div>
                <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
                  <button type="button" data-testid="formula-load-workbench" onClick={() => onLoadStarterIntoWorkbench(selected)}
                    className="flex items-center justify-center gap-2 rounded-md bg-amber-300 px-3 py-2.5 font-semibold text-slate-950 hover:bg-amber-200">
                    <Hammer size={17} />{text('载入工作台演练', 'Load into workbench', '載入工作台演練')}
                  </button>
                  <button type="button" data-testid="formula-open-planner" onClick={() => onOpenRecipeInPlanner(selected)}
                    className="flex items-center justify-center gap-2 rounded-md border border-sky-400/60 bg-sky-400/10 px-3 py-2.5 font-semibold text-sky-100 hover:bg-sky-400/20">
                    <Route size={17} />{text('导入智能路线规划', 'Open in route planner', '匯入智慧路線規劃')}
                  </button>
                </div>
                <section className="rounded-md border border-slate-700 bg-slate-800/50 p-3">
                  <h4 className="font-semibold text-amber-100">{text('起手底材与淘货要点', 'Choosing a starting base', '起手基底與選購要點')}</h4>
                  {selected[`startingBaseGuide${lang}`]}
                </section>
                <ol className="space-y-3">
                  {selected.steps.map(s => (
                    <li key={s.stepNo} className="min-w-0 space-y-2 rounded-lg border border-slate-700 p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="grid size-6 place-items-center rounded-full bg-amber-200/15 text-xs font-bold text-amber-200">{s.stepNo}</span>
                        <h4 className="font-semibold">{s[`title${lang}`]}</h4>
                        <span className="rounded bg-slate-700/70 px-2 py-0.5 text-xs">{phases[s.phase]}</span>
                      </div>
                      <p className="text-slate-300">{s[`detail${lang}`]}</p>
                      <div className="flex min-w-0 flex-wrap gap-1.5">
                        {s.materialIds?.map(id => (
                          <span key={id} className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded border border-slate-700 bg-black/20 px-2 py-1 text-xs text-slate-200">
                            <CraftMaterialIcon materialId={id} size={18} />
                            <span className="min-w-0">{materialLabel(id, ctx, locale)}</span>
                          </span>
                        ))}
                      </div>
                      {s[`branchNote${lang}`] && <p className="border-l-2 border-amber-400 bg-amber-300/5 p-2 text-amber-200">{s[`branchNote${lang}`]}</p>}
                    </li>
                  ))}
                </ol>
                <section className="rounded-md border border-red-400/30 bg-red-500/10 p-3 text-red-200">
                  <h4 className="flex items-center gap-2 font-semibold"><TriangleAlert size={16} />{text('避坑与止损红线', 'Risks and when to stop', '避坑與停損紅線')}</h4>
                  <ul className="mt-1 list-disc pl-5">
                    {selected[`stopLossWarnings${lang}`].map(w => <li key={w}>{w}</li>)}
                  </ul>
                </section>
              </article>
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}

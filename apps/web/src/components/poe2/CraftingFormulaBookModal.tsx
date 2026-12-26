import { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, ChevronDown, Hammer, Route, Search, TriangleAlert, X } from 'lucide-react';
import type { Locale } from '@webpob/core';
import {
  filterFormulaRecipes,
  type CraftDataContext, type CraftFormulaArchetype, type CraftFormulaBudgetTier, type CraftFormulaRecipe, type CraftFormulaSlot,
} from '@webpob/craft';
import { sanitizeArchiveFilename } from '@webpob/codec';
import { stripPoe2Markup } from '@webpob/craft';
import {
  computeCraftPlanFingerprint, createCraftPlanId, decodeCraftPlanShareCode, deleteSavedCraftPlan, exportCraftPlanToJson,
  listSavedCraftPlans, parseCraftPlansFromJson, renameSavedCraftPlan, saveCraftPlanRecord,
  type SavedCraftPlanRecord,
} from '../../storage/craftStorage';
import { triggerBlobDownload } from '../../utils/buildFileIo';
import { copyCraftPlan, formatBaseName as baseLabel, formatExAndDiv } from './CraftingRoutePlannerModal';
import { uiText } from '@webpob/i18n';
import { getCraftItemIconSpec, getCraftMaterialLabel } from '../../utils/poe2/craftingGuide';
import { ItemIcon } from '../ItemIcon';
import { CraftMaterialIcon } from './CraftMaterialIcon';

interface SavedPlansProps {
  locale: Locale;
  ctx: CraftDataContext;
  savedPlans?: readonly SavedCraftPlanRecord[];
  onRefreshSavedPlans?: () => Promise<void> | void;
  onLoadSavedPlanIntoWorkbench?: (plan: SavedCraftPlanRecord) => void;
  onOpenSavedPlanInPlanner?: (plan: SavedCraftPlanRecord) => void;
}

export interface CraftingFormulaBookModalProps extends SavedPlansProps {
  initialTab?: 'official' | 'saved';
  open: boolean;
  onClose: () => void;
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
          className={`max-lg:min-h-9 rounded-full border px-2.5 py-1.5 text-xs transition-colors ${value === key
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

const actionStyle = 'rounded border border-slate-600 px-2.5 py-1.5 hover:bg-slate-700/60 disabled:opacity-50';

export async function importCraftPlansWithDedup(
  text: string,
): Promise<{ total: number; imported: number; skippedDuplicate: number }> {
  const plans = parseCraftPlansFromJson(text);
  if (!plans.length) return { total: 0, imported: 0, skippedDuplicate: 0 };
  const existing = await listSavedCraftPlans();
  const seen = new Set(existing.map(computeCraftPlanFingerprint));
  let imported = 0;
  let skippedDuplicate = 0;
  for (const plan of plans) {
    const fingerprint = computeCraftPlanFingerprint(plan);
    if (seen.has(fingerprint)) {
      skippedDuplicate++;
      continue;
    }
    // Always import a copy so an external ID cannot overwrite a local plan.
    const now = Date.now();
    const result = await saveCraftPlanRecord({ ...plan, id: createCraftPlanId(now), createdAt: now, updatedAt: now });
    if (result.ok) {
      seen.add(fingerprint);
      imported++;
    }
  }
  return { total: plans.length, imported, skippedDuplicate };
}

export async function decodeSharedCraftPlan(input: string) {
  let code = input.trim();
  if (/^https?:\/\//i.test(code)) {
    try {
      const url = new URL(code);
      code = new URLSearchParams(url.hash.slice(1)).get('craft') ?? url.searchParams.get('craft') ?? '';
    } catch {
      return null;
    }
  }
  const plan = await decodeCraftPlanShareCode(code);
  if (!plan) return null;
  // Shared IDs must never overwrite the recipient's local plan.
  const now = Date.now();
  return { ...plan, id: createCraftPlanId(now), createdAt: now, updatedAt: now };
}

function SavedPlansPanel({
  locale, ctx, savedPlans = [], onRefreshSavedPlans, onLoadSavedPlanIntoWorkbench, onOpenSavedPlanInPlanner,
}: SavedPlansProps) {
  const text = (cn: string, en: string, tw: string) => uiText(locale, cn, en, tw);
  const file = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [notice, setNotice] = useState('');
  const [shareInput, setShareInput] = useState('');
  const [copied, setCopied] = useState<{ id: string; message: string } | null>(null);
  const shareLabel = text('导入分享链接或分享码', 'Import share link or code', '匯入分享連結或分享碼');
  const [edit, setEdit] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const needle = query.trim().toLowerCase();
  const matches = savedPlans.filter(plan => !needle ||
    [plan.name, plan.note, plan.baseName, baseLabel(plan.baseName, 'zh-CN'), baseLabel(plan.baseName, 'zh-TW')]
      .some(value => value?.toLowerCase().includes(needle)));
  const failure = text('操作失败，请检查文件或浏览器存储空间。', 'Operation failed. Check the file or browser storage.', '操作失敗，請檢查檔案或瀏覽器儲存空間。');
  const cancel = text('取消', 'Cancel', '取消');
  const search = text('搜索名称、底材或备注', 'Search name, base or note', '搜尋名稱、基底或備註');

  async function update(action: () => Promise<string | null>) {
    setBusy(true);
    setNotice('');
    try {
      const message = await action();
      setNotice(message ?? failure);
      if (message) {
        setEdit(null);
        setDeleting(null);
        await onRefreshSavedPlans?.();
      }
    } catch {
      setNotice(failure);
    } finally {
      setBusy(false);
    }
  }

  async function importSharedPlan() {
    const plan = await decodeSharedCraftPlan(shareInput);
    if (!plan || !Object.hasOwn(ctx.bases, plan.baseName)) {
      return text('分享链接或分享码无效，请检查是否完整。', 'Invalid share link or code. Check that it is complete.',
        '分享連結或分享碼無效，請檢查是否完整。');
    }
    const fingerprint = computeCraftPlanFingerprint(plan);
    setQuery('');
    if (savedPlans.some(other => computeCraftPlanFingerprint(other) === fingerprint)) {
      return text('已存在相同方案。', 'This plan is already saved.', '已有相同方案。');
    }
    if (!(await saveCraftPlanRecord(plan)).ok) return null;
    setShareInput('');
    return text('已导入，可载入工作台或打开路线。', 'Plan imported. Load it to the bench or open it in the planner.',
      '已匯入，可載入工作台或開啟路線。');
  }

  async function importFile(input: File) {
    const { total, imported: count, skippedDuplicate: skipped } = await importCraftPlansWithDedup(await input.text());
    if (!total) return text('文件中未找到有效方案。', 'No valid plans in this file.', '檔案中未找到有效方案。');
    setQuery('');
    if (count === 0 && skipped > 0) {
      return text(
        `已跳过 ${skipped} 个重复方案`,
        `Skipped ${skipped} duplicate ${skipped === 1 ? 'plan' : 'plans'}`,
        `已略過 ${skipped} 個重複方案`,
      );
    }
    if (count > 0 && skipped > 0) {
      return text(
        `已导入 ${count} 个方案，跳过 ${skipped} 个重复方案`,
        `Imported ${count} ${count === 1 ? 'plan' : 'plans'}, skipped ${skipped} duplicate`,
        `已匯入 ${count} 個方案，略過 ${skipped} 個重複方案`,
      );
    }
    return count ? text(`已导入 ${count}/${total} 个方案`, `Imported ${count}/${total} plans`, `已匯入 ${count}/${total} 個方案`) : null;
  }

  function download(plan: SavedCraftPlanRecord) {
    try {
      triggerBlobDownload(exportCraftPlanToJson(plan), 'application/json;charset=utf-8',
        sanitizeArchiveFilename(plan.name, 'craft-plan') + '.craft.json');
    } catch { setNotice(failure); }
  }

  return (
    <section data-testid="craft-saved-plans-panel" className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3 text-xs sm:p-5">
      <p className="leading-relaxed text-slate-400">{text(
        '方案保存在当前浏览器中，可随时单独导出或导入 .craft.json 文件备份。',
        'Plans stay in this browser. Export or import any plan as a .craft.json file.',
        '方案儲存在目前的瀏覽器中，可隨時單獨匯出或匯入 .craft.json 檔案備份。')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <input type="search" data-testid="craft-saved-plans-search" value={query} onChange={e => setQuery(e.target.value)}
          placeholder={search} aria-label={search} className="min-w-0 flex-1 basis-52 rounded border border-slate-600 bg-black/25 p-2 text-sm" />
        <input hidden ref={file} type="file" accept=".json,.craft.json,application/json" onChange={event => {
          const input = event.target.files?.[0];
          event.target.value = '';
          if (input) void update(() => importFile(input));
        }} />
        <button type="button" disabled={busy} className={actionStyle} data-testid="craft-plan-import-btn" onClick={() => file.current?.click()}>
          {text('导入 .craft.json', 'Import .craft.json', '匯入 .craft.json')}
        </button>
      </div>
      <form className="flex min-w-0 flex-wrap gap-2" onSubmit={event => {
        event.preventDefault();
        if (!busy && shareInput.trim()) void update(importSharedPlan);
      }}>
        <input data-testid="craft-plan-share-import-input" aria-label={shareLabel} placeholder={shareLabel}
          autoComplete="off" spellCheck={false} value={shareInput} onChange={e => setShareInput(e.target.value)}
          className="min-w-0 flex-1 basis-44 rounded border border-slate-600 bg-black/25 p-2 text-sm" />
        <button type="submit" data-testid="craft-plan-share-import-btn" className={actionStyle} disabled={busy || !shareInput.trim()}>
          {text('导入方案', 'Import plan', '匯入方案')}
        </button>
      </form>
      <p role="status" className="text-amber-200">{notice}</p>
      {!matches.length && <p className="p-6 text-center text-sm text-slate-300">{savedPlans.length
        ? text('没有匹配的方案', 'No matching plans', '沒有符合的方案')
        : text('在工作台或智能做装路线中点击「保存做装方案」，即可在这里载入。',
          'Choose Save Plan on the workbench or in the route planner to keep a plan here.',
          '在工作台或智慧做裝路線中點選「儲存做裝方案」，即可在這裡載入。')}</p>}
      {matches.map(plan => {
        const item = plan.workbenchState;
        const cost = plan.routeSummary;
        const label = stripPoe2Markup(baseLabel(plan.baseName, locale));
        const targetCount = (plan.goal?.targets.length ?? 0) + (plan.goal?.flexibleGroups?.length ?? 0);
        return (
          <article key={plan.id} data-testid="craft-saved-plan-card"
            className="min-w-0 space-y-3 rounded-lg border border-slate-700 bg-[#181e2a] p-3">
            <div className="flex min-w-0 items-center gap-3">
              <div className="shrink-0 rounded bg-black/25 p-1">
                <ItemIcon game="poe2" item={{ baseName: plan.baseName, rarity: item?.rarity ?? 'NORMAL' }}
                  slotHint={getCraftItemIconSpec(ctx.bases[plan.baseName]?.itemClass).slotHint}
                  variant="slot" width={46} height={58} label={label} />
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  {plan.mode === 'workbench'
                    ? <span className="rounded bg-emerald-400/10 px-2 py-1 text-emerald-200">{text('半成品存档', 'Workbench Save', '半成品存檔')}</span>
                    : <span className="rounded bg-amber-400/10 px-2 py-1 text-amber-200">{text('路线方案', 'Route Plan', '路線方案')}</span>}
                  <span className="text-slate-400">{new Date(plan.updatedAt).toLocaleString(locale)}</span>
                </div>
                {edit?.id === plan.id ? (
                  <form className="flex flex-wrap gap-2" onSubmit={event => {
                    event.preventDefault();
                    void update(async () => await renameSavedCraftPlan(plan.id, edit.name)
                      ? text('已重命名', 'Plan renamed', '已重新命名') : null);
                  }}>
                    <input autoFocus data-testid="craft-plan-rename-input" value={edit.name} maxLength={120}
                      aria-label={text('方案名称', 'Plan name', '方案名稱')} onChange={e => setEdit({ id: plan.id, name: e.target.value })}
                      className="min-w-0 flex-1 basis-40 rounded bg-black/30 p-2" />
                    <button type="submit" data-testid="craft-plan-rename-confirm-btn" disabled={busy || !edit.name.trim()} className={actionStyle}>
                      {text('保存', 'Save', '儲存')}
                    </button>
                    <button type="button" onClick={() => setEdit(null)}>{cancel}</button>
                  </form>
                ) : <h3 className="text-sm font-bold text-slate-100">{stripPoe2Markup(plan.name)}</h3>}
                <p>{label} · iLvl {plan.itemLevel} · {item
                  ? `${item.prefixes.length} ${text('前缀', 'prefixes', '前綴')} · ${item.suffixes.length} ${text('后缀', 'suffixes', '後綴')}`
                  : `${targetCount} ${text('个目标', 'targets', '個目標')}`}
                  {cost && <span className="text-amber-200"> · {text('预计', 'Est.', '預估')} {formatExAndDiv(cost.expectedCostEx, cost.divineToExalt)}</span>}
                </p>
                {plan.note && <p className="line-clamp-2 text-slate-400">{stripPoe2Markup(plan.note)}</p>}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={actionStyle + ' text-emerald-200'} data-testid="craft-plan-load-bench-btn"
                disabled={!onLoadSavedPlanIntoWorkbench} onClick={() => onLoadSavedPlanIntoWorkbench?.(plan)}>
                {text('载入工作台', 'Load to Bench', '載入工作台')}
              </button>
              {(plan.goal || item) && <button type="button" className={actionStyle + ' text-sky-200'} data-testid="craft-plan-open-planner-btn"
                disabled={!onOpenSavedPlanInPlanner} onClick={() => onOpenSavedPlanInPlanner?.(plan)}>
                {text('打开智能路线', 'Open in Planner', '開啟智慧路線')}
              </button>}
              {(['link', 'code'] as const).map(kind => (
                <button key={kind} type="button" className={actionStyle} data-testid={`craft-plan-share-${kind}-btn`}
                  onClick={async () => setCopied({ id: plan.id, message: await copyCraftPlan(plan, kind, locale) })}>
                  {kind === 'link' ? text('复制分享链接', 'Copy Share Link', '複製分享連結')
                    : text('复制分享码', 'Copy Share Code', '複製分享碼')}
                </button>
              ))}
              {copied?.id === plan.id && <span role="status" className="self-center text-sky-200">{copied.message}</span>}
              <button type="button" className={actionStyle} data-testid="craft-plan-export-btn" onClick={() => download(plan)}>
                {text('导出 .craft.json', 'Export', '匯出')}
              </button>
              <button type="button" className={actionStyle} data-testid="craft-plan-rename-btn" disabled={busy}
                onClick={() => { setEdit({ id: plan.id, name: plan.name }); setDeleting(null); }}>
                {text('重命名', 'Rename', '重新命名')}
              </button>
              {deleting === plan.id ? (
                <>
                  <button type="button" disabled={busy} data-testid="craft-plan-delete-confirm-btn" className={actionStyle + ' bg-red-900/60'}
                    onClick={() => void update(async () => await deleteSavedCraftPlan(plan.id)
                      ? text('已删除方案', 'Plan deleted', '已刪除方案') : null)}>
                    {text('确认删除', 'Confirm Delete', '確認刪除')}
                  </button>
                  <button type="button" onClick={() => setDeleting(null)}>{cancel}</button>
                </>
              ) : <button type="button" className={actionStyle + ' text-red-300'} data-testid="craft-plan-delete-btn" disabled={busy}
                onClick={() => { setDeleting(plan.id); setEdit(null); }}>
                {text('删除', 'Delete', '刪除')}
              </button>}
            </div>
          </article>
        );
      })}
    </section>
  );
}

function materialLabel(id: string, ctx: CraftDataContext, locale: Locale) {
  const label = getCraftMaterialLabel(id, ctx, locale);
  if (locale !== 'zh-CN') return label;
  return label.replace('纯黄之金', '纯皇之金')
    .replace('里斯瓦血瓶', '瑞瑟瓦血瓶').replace('完美战斗精髓', '完美激战精髓')
    .replace('狂妄精髓', '浮夸精髓');
}

export function CraftingFormulaBookModal({
  open, onClose, locale, ctx, recipes, onLoadStarterIntoWorkbench, onOpenRecipeInPlanner,
  initialTab = 'official', savedPlans = [], onRefreshSavedPlans, onLoadSavedPlanIntoWorkbench, onOpenSavedPlanInPlanner,
}: CraftingFormulaBookModalProps) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [activeTab, setActiveTab] = useState(initialTab);
  useEffect(() => {
    if (!open) return;
    setActiveTab(initialTab);
    setFiltersOpen(false);
  }, [open, initialTab]);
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
  const slots: Record<CraftFormulaSlot | 'ALL', string> = {
    ALL: text('全部', 'All'),
    Amulet: text('项链', 'Amulet', '項鍊'),
    Ring: text('戒指', 'Ring'),
    Weapon: text('武器', 'Weapon'),
    Boots: text('鞋子', 'Boots'),
    Helmet: text('头盔', 'Helmet', '頭盔'),
    BodyArmour: text('胸甲', 'Body Armour', '胸甲'),
    Gloves: text('手套', 'Gloves', '手套'),
    Belt: text('腰带', 'Belt', '腰帶'),
    Shield: text('盾/法器', 'Shield / Focus', '盾/法器'),
    Quiver: text('箭袋', 'Quiver', '箭袋'),
    Jewel: text('珠宝', 'Jewel', '珠寶'),
  };
  const builds = {
    ALL: text('全职业', 'All classes'), caster: text('法系', 'Caster', '法系'), melee: text('近战', 'Melee'),
    bow_crossbow: text('弓弩', 'Bow & crossbow'), minion: text('召唤', 'Minions'), es_defense: text('护盾防御', 'Energy Shield'),
  };
  const budgets = {
    ALL: text('全部预算', 'All budgets'), starter: text('开荒低价', 'Starter', '拓荒平價'),
    midgame: text('中期进阶', 'Midgame'), endgame: text('终局毕业', 'Endgame'),
  };
  const activeFilters = [
    slot !== 'ALL' && slots[slot],
    archetype !== 'ALL' && builds[archetype],
    budget !== 'ALL' && budgets[budget],
  ].filter((label): label is string => !!label);
  const filterLabel = text('筛选（部位/流派/预算）', 'Filters (Slot / Build / Budget)', '篩選（部位/流派/預算）');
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
            {activeTab === 'official' ? `${matches.length}/${recipes.length}` : savedPlans.length}
          </span>
          <button type="button" aria-label={text('关闭', 'Close')} onClick={onClose}
            className="ml-auto shrink-0 rounded p-2 text-slate-300 hover:bg-white/10"><X size={20} /></button>
        </header>
        <div className="grid shrink-0 grid-cols-2 border-b border-slate-700 text-xs font-semibold sm:text-sm">
          {(['official', 'saved'] as const).map(tab => (
            <button key={tab} type="button" data-testid={`formula-tab-${tab}`} aria-pressed={activeTab === tab}
              onClick={() => setActiveTab(tab)}
              className="border-b-2 border-transparent px-1 py-3 text-slate-300 hover:bg-white/5 aria-pressed:border-amber-300 aria-pressed:bg-amber-300/5 aria-pressed:text-amber-100">
              {tab === 'official'
                ? `${text('官方公式宝典', 'Official Formulas', '官方公式寶典')} (${recipes.length})`
                : `${text('我的做装方案', 'My Craft Plans', '我的做裝方案')} (${savedPlans.length})`}
            </button>
          ))}
        </div>
        {activeTab === 'saved' ? (
          <SavedPlansPanel locale={locale} ctx={ctx} savedPlans={savedPlans} onRefreshSavedPlans={onRefreshSavedPlans}
            onLoadSavedPlanIntoWorkbench={onLoadSavedPlanIntoWorkbench} onOpenSavedPlanInPlanner={onOpenSavedPlanInPlanner} />
        ) : (
        <div className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain lg:flex lg:flex-col lg:overflow-hidden">
          <div className="flex min-w-0 flex-wrap items-start justify-between gap-2 border-b border-slate-700/60 p-3 lg:shrink-0 lg:gap-3 lg:px-5">
            <button type="button" data-testid="formula-mobile-filters-toggle"
              aria-expanded={filtersOpen} aria-controls="formula-filters"
              aria-label={[filterLabel, ...activeFilters].join(' · ')}
              onClick={() => setFiltersOpen(open => !open)}
              className="flex min-h-10 w-full min-w-0 items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800/50 px-2.5 text-xs lg:hidden">
              <span className="shrink-0 font-semibold text-amber-100">{activeFilters.length
                ? text('筛选', 'Filters', '篩選') : filterLabel}</span>
              {activeFilters.map(label => (
                <span key={label} className="truncate rounded-full bg-amber-300/10 px-1.5 py-1 text-amber-200">
                  {label}
                </span>
              ))}
              <ChevronDown aria-hidden size={16} className={`ml-auto shrink-0 transition-transform ${filtersOpen ? 'rotate-180' : ''}`} />
            </button>
            <div id="formula-filters" className={`min-w-0 space-y-2 lg:block ${filtersOpen ? 'block' : 'hidden'}`}>
              <Pills label={text('部位', 'Slot')} options={slots} value={slot} select={setSlot} />
              <Pills label={text('流派', 'Build')} options={builds} value={archetype} select={setArchetype} />
              <Pills label={text('预算', 'Budget')} options={budgets} value={budget} select={setBudget} />
            </div>
            <label className="max-lg:order-first flex w-full min-w-0 items-center gap-2 rounded-md border border-slate-700 bg-black/25 px-3 focus-within:border-amber-300 lg:w-80">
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
              <div className="max-h-[31dvh] min-w-0 space-y-2 max-lg:border-b max-lg:border-slate-700 overflow-x-hidden overflow-y-auto bg-black/20 p-3 lg:col-span-5 lg:max-h-none lg:border-r lg:border-slate-700">
                {matches.map(r => (
                  <button type="button" key={r.id} onClick={() => choose(r.id)} aria-pressed={r.id === selected.id}
                    className={`block w-full min-w-0 rounded-lg border p-2.5 lg:p-3 text-left transition-colors ${r.id === selected.id
                      ? 'border-amber-300/60 bg-amber-200/5' : 'border-slate-700/80 bg-[#181e2a] hover:border-slate-500'}`}>
                    <span className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="rounded bg-slate-700/60 px-2 py-0.5">{slots[r.slot]}</span>
                      <span className={`rounded px-2 py-0.5 ${budgetStyle[r.budgetTier]}`}>{budgets[r.budgetTier]}</span>
                      <span className="text-amber-200">{ilvl(r)}</span>
                    </span>
                    <strong className="mt-2 block text-sm text-slate-100">{r[`title${lang}`]}</strong>
                    <span className="mt-1 max-lg:line-clamp-1 lg:block text-xs leading-relaxed text-slate-300">{r[`applicableBuilds${lang}`]}</span>
                    <span className="mt-1.5 block text-xs text-amber-200/90">{r[`estimatedCost${lang}`]}</span>
                  </button>
                ))}
              </div>
              <article key={selected.id} ref={detail}
                className="min-w-0 space-y-3 p-3 text-sm leading-relaxed lg:space-y-4 lg:col-span-7 lg:overflow-x-hidden lg:overflow-y-auto lg:p-5">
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
        )}
      </div>
    </dialog>
  );
}

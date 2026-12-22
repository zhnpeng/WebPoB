import { useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import { ArrowDownWideNarrow, ArrowUp, ChevronDown, Crosshair, Layers, Search } from 'lucide-react';
import {
  stripPoe2ClientKeyMarkup,
  type GameId,
  type Locale,
  type ModType,
  type StatBreakdownRow,
  type StatBreakdownSectionId,
} from '@webpob/core';
import { uiText } from '@webpob/i18n';
import {
  classifyBreakdownSourceCategory,
  extractBreakdownSortValue,
  localizeBreakdownModType,
  localizeBreakdownSource,
  localizeBreakdownValue,
  resolveBreakdownSourceTarget,
  type BreakdownSourceCategory,
  type BreakdownSourceContext,
} from '../utils/breakdownSourceLabel';

type Section = StatBreakdownSectionId;
type Source = StatBreakdownRow['sources'][number];
type Origin = BreakdownSourceCategory;
type Filter = 'all' | 'offence' | 'defence';

export interface CalcsWorkbenchHandle {
  reveal: (row: StatBreakdownRow) => void;
}

interface Props {
  ref?: Ref<CalcsWorkbenchHandle>;
  rows: StatBreakdownRow[];
  locale: Locale;
  game: GameId;
  sourceContext?: BreakdownSourceContext;
  inspect: (label: string) => void;
  focusPassiveNode: (id: number) => void;
  setActiveTab: (tab: 'items' | 'skills' | 'config' | 'tree') => void;
  hasCoverage: boolean;
}

export function classifyStatBreakdownSection(row: StatBreakdownRow): StatBreakdownSectionId {
  if (row.section) return row.section;
  const { label } = row;
  if (/cost/i.test(label)) return 'offence_cost';
  if (/ignite|bleed|poison|impale|decay/i.test(label) && !/avoid|threshold/i.test(label)) return 'offence_ailment';
  if (/critical|accuracy|hit chance|chance to hit/i.test(label)) return 'offence_crit';
  if (/speed|projectile|cooldown|trigger rate|cadence/i.test(label) && !/movement speed/i.test(label)) return 'offence_speed';
  if (row.category === 'offence') return /ailment|\bDoT\b|damage over time/i.test(label) ? 'offence_ailment' : 'offence_hit';
  if (/effective hit pool|max(?:imum)? .*hit|\bDoT\b|damage over time|damage taken/i.test(label)) return 'def_damage_taken';
  if (/avoid|stun|threshold|ailment/i.test(label)) return 'def_ailments_stun';
  if (/strength|dexterity|intelligence|omniscience/i.test(label)) return 'res_attributes';
  if (/energy shield|\bES\b/i.test(label)) return 'res_es';
  if (/mana|mind over matter/i.test(label)) return 'res_mana';
  if (/life/i.test(label)) return 'res_life';
  if (/ward|guard|spirit|charm/i.test(label)) return 'res_ward_guard';
  if (/resistance/i.test(label)) return 'def_resist';
  if (/armour|physical damage reduction/i.test(label)) return 'def_armour';
  if (/evasion|evade|deflect|dodge|movement speed/i.test(label)) return 'def_evasion';
  if (/block|suppression|suppress spell/i.test(label)) return 'def_block_suppress';
  if (/charge|rage|flask/i.test(label)) return 'def_charges_flasks';
  return 'def_damage_taken';
}

type Translation = [string, string, string];
const groupNames: Record<'offence' | 'resources' | 'defence', Translation> = {
  offence: ['进攻', 'Offence', '進攻'],
  resources: ['资源', 'Resources', '資源'],
  defence: ['防御', 'Defences', '防禦'],
} as const;

const sections = {
  offence_hit: ['offence', '击中与转化', 'Skill Damage', '擊中與轉化'],
  offence_speed: ['offence', '攻速与触发', 'Speed & Cadence', '攻速與觸發'],
  offence_crit: ['offence', '暴击与命中', 'Crit & Accuracy', '暴擊與命中'],
  offence_ailment: ['offence', '异常与持续伤害', 'Ailments & DoT', '異常與持續傷害'],
  offence_cost: ['offence', '技能消耗', 'Skill Costs', '技能消耗'],
  res_attributes: ['resources', '基础属性', 'Attributes', '基礎屬性'],
  res_life: ['resources', '生命池与回复', 'Life', '生命池與回復'],
  res_mana: ['resources', '魔力与心灵升华', 'Mana & MoM', '魔力與心靈昇華'],
  res_es: ['resources', '能量护盾', 'Energy Shield', '能量護盾'],
  res_ward_guard: ['resources', '结界·护卫·精魂', 'Ward, Guard & Spirit', '結界·防衛·精魂'],
  def_resist: ['defence', '元素与混沌抗性', 'Resistances', '元素與混沌抗性'],
  def_armour: ['defence', '护甲与物理减伤', 'Armour & PDR', '護甲與物理減傷'],
  def_evasion: ['defence', '闪避·偏斜·移速', 'Evasion & Mobility', '閃避·偏斜·移速'],
  def_block_suppress: ['defence', '格挡与法术压制', 'Block & Suppression', '格擋與法術壓抑'],
  def_charges_flasks: ['defence', '充能与怒火', 'Charges & Rage', '充能與怒火'],
  def_ailments_stun: ['defence', '异常与眩晕防御', 'Ailments & Stun', '異常與暈眩防禦'],
  def_damage_taken: ['defence', '承伤与有效血池', 'Damage Taken & EHP', '承傷與有效血池'],
} as const satisfies Record<Section, [keyof typeof groupNames, string, string, string]>;

const sectionIds = Object.keys(sections) as Section[];
const dots = { offence: 'bg-amber-300', resources: 'bg-emerald-300', defence: 'bg-sky-300' };

function sectionName(locale: Locale, id: Section) {
  const [, cn, en, tw] = sections[id];
  return uiText(locale, cn, en, tw);
}

function localizedLabel(locale: Locale, row: Pick<StatBreakdownRow, 'label' | 'labelZh' | 'labelZhTw'>) {
  return stripPoe2ClientKeyMarkup(uiText(locale, row.labelZh, row.label, row.labelZhTw));
}

const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 });
const signed = new Intl.NumberFormat('en-US', { maximumFractionDigits: 4, signDisplay: 'exceptZero' });

function totalValue(row: StatBreakdownRow, locale: Locale) {
  const { unit, total } = row;
  if (unit === 'count') return uiText(locale, `${total} 条`, `${total} mods`, `${total} 條`);
  if (unit === 'x') return `×${total.toFixed(2)}`;
  if (unit === '/s') return `${total.toFixed(2)} /s`;
  return number.format(total) + (unit === '%' ? '%' : '');
}

function FormulaBox({ row, locale }: { row: StatBreakdownRow; locale: Locale }) {
  const { base, incPct, moreMultiplier, formulaSteps } = row;
  const total = totalValue(row, locale);
  const subtotal = base * (1 + incPct / 100) * moreMultiplier;
  // Legacy capped, converted and overridden rows can have a different final result.
  const adjusted = totalValue({ ...row, total: subtotal }, locale) !== total;
  const last = formulaSteps?.at(-1);
  return (
    <div data-testid="calcs-formula-box" className="rounded-md border border-emerald-400/20 bg-emerald-400/5 p-2 text-xs text-zinc-200">
      {formulaSteps?.length ? (
        <ol className="space-y-1">
          {formulaSteps.map(step => (
            <li key={step.id} className="grid grid-cols-[1rem_1fr_minmax(0,auto)] items-baseline gap-1">
              <span className="font-mono text-emerald-300">{step.op}</span>
              <span>{localizedLabel(locale, step)}</span>
              <span className="text-right font-mono">{stripPoe2ClientKeyMarkup(localizeBreakdownValue(step.value, locale))}</span>
            </li>
          ))}
          {last?.op !== '=' && (
            <li className="flex justify-between gap-2 border-t border-emerald-400/20 pt-1 font-semibold text-emerald-200">
              <span>= {uiText(locale, '总计', 'Total', '總計')}</span>
              <span className="font-mono">{total}</span>
            </li>
          )}
        </ol>
      ) : row.unit === 'count' ? (
        <p className="font-mono leading-relaxed">
          {uiText(locale, '生效词缀条数', 'Active Modifiers', '生效詞綴條數')}
          <strong className="text-emerald-200"> = {total}</strong>
        </p>
      ) : (
        <p className="font-mono leading-relaxed">
          {uiText(locale, '基础', 'Base', '基礎')} {number.format(base)} × (1 + {number.format(incPct)}%) × {number.format(moreMultiplier)}
          {adjusted && <> = {number.format(subtotal)} → {uiText(locale, '最终值', 'Final value', '最終值')}</>}
          <strong className="text-emerald-200"> = {total}</strong>
        </p>
      )}
    </div>
  );
}

const originNames: Record<Origin, Translation> = {
  gear: ['装备与药剂', 'Gear & Flasks', '裝備與藥劑'],
  tree: ['天赋与珠宝', 'Tree & Jewels', '天賦與珠寶'],
  skills: ['技能与辅助', 'Skills & Supports', '技能與輔助'],
  auras: ['光环与召唤', 'Auras & Minions', '光環與召喚'],
  config: ['充能与配置', 'Charges & Config', '充能與設定'],
} as const;
const origins = Object.keys(originNames) as Origin[];
const typeOrder: ModType[] = ['OVERRIDE', 'MORE', 'INC', 'BASE', 'FLAG', 'LIST', 'MAX'];

function originOf(src: Source): Origin {
  if (src.nodeId != null) return 'tree';
  if (/^(?:Item|Socketed|Flask|PoE 2 Rune|Unique)\b/i.test(src.source)) return 'gear';
  return classifyBreakdownSourceCategory(src.source);
}

function sourceValue(src: Source, locale: Locale) {
  if (typeof src.value === 'string') return stripPoe2ClientKeyMarkup(localizeBreakdownValue(src.value, locale));
  if (src.type === 'OVERRIDE') return '=' + number.format(src.value);
  return signed.format(src.value) + (src.type === 'INC' || src.type === 'MORE' ? '%' : '');
}

// Only aggregate numeric modifiers of the same kind. Ranges and expressions
// are already formatted by the calculator and stay on their original rows.
function sourceSummary(sources: Source[]) {
  let base = 0, inc = 0, more = 1;
  for (const src of sources) {
    if (typeof src.value !== 'number') continue;
    if (src.type === 'BASE') base += src.value;
    if (src.type === 'INC') inc += src.value;
    if (src.type === 'MORE') more *= 1 + src.value / 100;
  }
  return [
    base !== 0 && signed.format(base),
    inc !== 0 && signed.format(inc) + '%',
    more !== 1 && '×' + number.format(more),
  ].filter(Boolean).join(' · ');
}

const pill = 'inline-flex min-w-0 max-w-full items-center gap-1 rounded-md border border-[#30384e] bg-[#101420] px-2 py-1 text-[11px] leading-snug text-zinc-300 hover:border-amber-300/50 hover:text-amber-100 aria-pressed:border-amber-400/50 aria-pressed:bg-amber-400/10 aria-pressed:text-amber-200';

type SourceProps = Pick<Props, 'game' | 'locale' | 'sourceContext' | 'focusPassiveNode' | 'setActiveTab'>;

export function SourceItem({ src, locale, game, sourceContext, focusPassiveNode, setActiveTab }: SourceProps & { src: Source }) {
  const target = resolveBreakdownSourceTarget(src.source, src.nodeId, sourceContext);
  const nodeId = target?.kind === 'tree' ? target.nodeId : undefined;
  const label = localizeBreakdownSource(src.source, locale, game, sourceContext);
  const action = target && {
    items: uiText(locale, '查看装备', 'Gear', '查看裝備'),
    skills: uiText(locale, '查看技能', 'Skills', '查看技能'),
    config: uiText(locale, '查看配置', 'Config', '查看設定'),
    tree: uiText(locale, '查看天赋', 'Tree', '查看天賦'),
  }[target.kind];
  const badge = src.type === 'MORE' ? 'text-amber-200' : src.type === 'INC' ? 'text-sky-200'
    : src.type === 'BASE' ? 'text-emerald-200' : 'text-violet-200';
  return (
    <div data-testid="breakdown-source-item" className="flex min-w-0 flex-wrap items-center justify-between gap-1 rounded bg-[#0c0e15] px-2 py-1.5">
      {target ? (
        <button
          type="button"
          data-testid={`calcs-source-jump-${nodeId ?? target.kind}`}
          onClick={() => nodeId != null ? focusPassiveNode(nodeId) : setActiveTab(target.kind)}
          className="min-w-0 flex-1 basis-32 text-left text-zinc-200 hover:text-amber-200 hover:underline"
        >
          {label}
          <span className="ml-1 inline-flex items-center gap-1 text-[10px] text-sky-300">
            {nodeId != null && <Crosshair size={11} aria-hidden />}
            {action} ↗
          </span>
        </button>
      ) : (
        <span className="min-w-0 flex-1 basis-32 text-zinc-200">{label}</span>
      )}
      <span className="min-w-0 max-w-full text-right font-mono font-semibold text-amber-100">
        <span className={`mr-1 rounded bg-white/5 px-1 font-sans text-[10px] ${badge}`}>
          {localizeBreakdownModType(src.type, locale)}
        </span>
        {sourceValue(src, locale)}
      </span>
    </div>
  );
}

function Provenance({ row, grouped, byImpact, ...props }: SourceProps & {
  row: StatBreakdownRow;
  grouped: boolean;
  byImpact: boolean;
}) {
  const { locale } = props;
  const [type, setType] = useState<'all' | ModType>('all');
  const [origin, setOrigin] = useState<'all' | Origin>('all');
  const counts = new Map<ModType, number>();
  for (const src of row.sources) counts.set(src.type, (counts.get(src.type) ?? 0) + 1);
  const typed = row.sources.filter(src => type === 'all' || src.type === type);
  if (byImpact) typed.sort((a, b) => typeOrder.indexOf(a.type) - typeOrder.indexOf(b.type)
    || extractBreakdownSortValue(b) - extractBreakdownSortValue(a));
  const groups = origins.map(id => ({ id, sources: typed.filter(src => originOf(src) === id) }))
    .filter(group => group.sources.length);
  const active = groups.find(group => group.id === origin);
  const visible = active?.sources ?? typed;
  const item = (src: Source, index: number) => <SourceItem key={index} src={src} {...props} />;

  return (
    <>
      <div className="flex flex-wrap gap-1" data-testid="breakdown-source-type-filters">
        {(['all', ...typeOrder] as const).map(id => {
          const count = id === 'all' ? row.sources.length : counts.get(id);
          return !!count && (
            <button type="button" key={id} className={pill} aria-pressed={id === type}
              data-testid={`source-type-filter-${id.toLowerCase()}`}
              onClick={() => { setType(id); setOrigin('all'); }}>
              {id === 'all' ? uiText(locale, '全部类型', 'All Types', '全部類型') : localizeBreakdownModType(id, locale)} ({count})
            </button>
          );
        })}
      </div>
      {groups.length > 1 && (
        <div className="flex flex-wrap gap-1" data-testid="breakdown-source-category-filters">
          <button type="button" data-testid="source-cat-filter-all" aria-pressed={!active} className={pill} onClick={() => setOrigin('all')}>
            {uiText(locale, '全部来源', 'All Sources', '全部來源')} ({typed.length})
          </button>
          {groups.map(({ id, sources }) => (
            <button type="button" key={id} data-testid={`source-cat-filter-${id}`} className={pill}
              aria-pressed={origin === id} onClick={() => setOrigin(id)}>
              {uiText(locale, ...originNames[id])} ({sources.length})
            </button>
          ))}
        </div>
      )}
      <div data-testid="breakdown-source-list" className="space-y-1 text-xs">
        {!row.sources.length && (
          <p className="py-2 text-center text-zinc-400">
            {uiText(locale, '无额外词缀来源', 'No additional modifiers', '無額外詞綴來源')}
          </p>
        )}
        {grouped ? (active ? [active] : groups).map(({ id, sources }) => (
          <div key={id} className="space-y-1">
            <h5 className="flex flex-wrap justify-between gap-1 pt-1 text-[11px] font-medium text-sky-200">
              <span>{uiText(locale, ...originNames[id])} ({sources.length})</span>
              <span className="font-mono text-zinc-300">{sourceSummary(sources)}</span>
            </h5>
            {sources.map(item)}
          </div>
        )) : visible.map(item)}
      </div>
    </>
  );
}

function scrollToId(id: string) {
  document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

export function CalcsSectionWorkbench({ ref, rows, inspect, hasCoverage, ...sourceProps }: Props) {
  const { locale, game, sourceContext } = sourceProps;
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [label, setLabel] = useState('');
  const [collapsed, setCollapsed] = useState<Section[]>([]);
  const [grouped, setGrouped] = useState(true);
  const [byImpact, setByImpact] = useState(true);
  const inspector = useRef<HTMLElement>(null);
  const query = search.trim().toLowerCase();
  const matches = useMemo(() => {
    if (!query) return rows;
    return rows.filter(row =>
      [row.label, row.labelZh, row.labelZhTw, row.note, row.noteZh, row.noteZhTw, localizedLabel(locale, row)]
        .some(text => text?.toLowerCase().includes(query)) ||
      row.sources.some(s => s.source.toLowerCase().includes(query) ||
        localizeBreakdownSource(s.source, locale, game, sourceContext).toLowerCase().includes(query)),
    );
  }, [rows, query, locale, game, sourceContext]);
  const offence = matches.filter(row => row.category === 'offence').length;
  const filters = [
    ['all', uiText(locale, '全部', 'All', '全部'), matches.length],
    ['offence', uiText(locale, '伤害与进攻', 'Offence', '傷害與進攻'), offence],
    ['defence', uiText(locale, '防御与属性', 'Defence', '防禦與屬性'), matches.length - offence],
  ] as const;
  const buckets = new Map<Section, StatBreakdownRow[]>();
  for (const row of matches) {
    if (filter !== 'all' && (row.category ?? 'defence') !== filter) continue;
    const id = classifyStatBreakdownSection(row);
    const bucket = buckets.get(id) ?? [];
    bucket.push(row);
    buckets.set(id, bucket);
  }
  const ids = sectionIds.filter(id => buckets.has(id));
  const visible = ids.flatMap(id => buckets.get(id)!);
  const selectedRow = visible.find(row => row.label === label) ?? visible[0];
  const selected = selectedRow && classifyStatBreakdownSection(selectedRow);
  const expanded = ids.every(id => !collapsed.includes(id));

  function select(row: StatBreakdownRow) {
    setLabel(row.label);
    if (inspector.current) inspector.current.scrollTop = 0;
  }

  function reveal(row: StatBreakdownRow) {
    const id = classifyStatBreakdownSection(row);
    select(row);
    setCollapsed(prev => prev.filter(other => other !== id));
    requestAnimationFrame(() => scrollToId(`calcs-section-card-${id}`));
  }

  useImperativeHandle(ref, () => ({
    reveal(row) {
      setSearch('');
      if (filter !== (row.category ?? 'defence')) setFilter('all');
      reveal(row);
    },
  }));

  const jumps = [
    ['calcs-sections', uiText(locale, '全景明细工作台', 'All Calcs Sections', '全景明細工作台')],
    ['calcs-survive-lab', uiText(locale, '首领幸存实验室', 'Boss Survive Lab', '首領生存實驗室')],
    ['calcs-progression', uiText(locale, '成长与场景对比', 'Scaling & What-If', '成長與情境比較')],
    ['calcs-mod-coverage', uiText(locale, '词缀覆盖率', 'Mod Coverage', '詞綴覆蓋率')],
  ] as const;

  return (
    <section className="min-w-0 max-w-full space-y-3 [overflow-wrap:anywhere]">
      <header data-testid="calcs-workbench-header" className="pob-panel space-y-2 rounded-lg p-3">
        <div className="flex flex-wrap gap-1.5">
          {jumps.map(([id, title]) => (
            <button key={id} type="button" className={`${pill} first:text-amber-200 disabled:opacity-40`}
              disabled={id === 'calcs-mod-coverage' && !hasCoverage} onClick={() => scrollToId(id)}>
              {title}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <label className="relative min-w-0 flex-1 basis-48">
            <Search size={14} className="absolute left-2 top-2 text-zinc-400" aria-hidden />
            <input type="search" data-testid="calcs-search" className="pob-input h-8 w-full min-w-0 rounded pl-7 text-xs"
              aria-label={uiText(locale, '搜索计算明细', 'Search breakdowns', '搜尋計算明細')}
              placeholder={uiText(locale, '搜索属性或来源', 'Search stats or sources', '搜尋屬性或來源')}
              value={search} onChange={event => { setSearch(event.target.value); setFilter('all'); setCollapsed([]); }} />
          </label>
          {filters.map(([id, title, count]) => (
            <button key={id} type="button" data-testid={`breakdown-filter-${id}`} aria-pressed={filter === id}
              data-search-match={Boolean(query && count)} onClick={() => { setFilter(id); setCollapsed([]); }}
              className={`${pill} data-[search-match=true]:ring-1 data-[search-match=true]:ring-amber-400/70`}>
              {title} ({count})
            </button>
          ))}
          <button type="button" className={pill} data-testid="calcs-toggle-all-sections" aria-expanded={expanded}
            disabled={!ids.length} onClick={() => setCollapsed(expanded ? ids : [])}>
            <Layers size={12} aria-hidden />
            {expanded ? uiText(locale, '收起全部卡片', 'Collapse All Sections', '收合全部卡片')
              : uiText(locale, '展开全部卡片', 'Expand All Sections', '展開全部卡片')}
          </button>
        </div>
      </header>

      <div id="calcs-sections" className="grid min-w-0 scroll-mt-3 grid-cols-1 gap-3 lg:grid-cols-12">
        <nav data-testid="calcs-section-nav" aria-label={jumps[0][1]}
          className="min-w-0 max-w-full space-y-2 lg:sticky lg:top-3 lg:col-span-2 lg:max-h-[calc(100dvh-11rem)] lg:self-start lg:overflow-y-auto">
          {(Object.keys(groupNames) as (keyof typeof groupNames)[]).map(group => {
            const items = ids.filter(id => sections[id][0] === group);
            if (!items.length) return null;
            return (
              <div key={group} className="flex flex-wrap items-center gap-1 lg:block lg:space-y-0.5">
                <h3 className="flex items-center gap-1.5 px-1.5 py-1 text-[11px] font-bold uppercase tracking-wide text-zinc-300">
                  <span className={`size-1.5 rounded-full ${dots[group]}`} />
                  {uiText(locale, ...groupNames[group])}
                </h3>
                {items.map(id => (
                  <button key={id} type="button" aria-pressed={selected === id}
                    className={`${pill} justify-between text-left lg:w-full lg:border-transparent lg:bg-transparent lg:px-1.5`}
                    onClick={() => reveal(buckets.get(id)![0]!)}>
                    {sectionName(locale, id)}
                    <span className="font-mono text-zinc-400">{buckets.get(id)!.length}</span>
                  </button>
                ))}
              </div>
            );
          })}
        </nav>

        <div data-testid="calcs-section-cards" className="min-w-0 space-y-2 lg:col-span-5">
          {!ids.length && <p role="status" className="p-2 text-xs text-zinc-400">
            {uiText(locale, '未找到匹配的明细', 'No matching breakdowns', '找不到符合的明細')}
          </p>}
          {ids.map(id => {
            const stats = buckets.get(id)!;
            const open = !collapsed.includes(id);
            const cardId = `calcs-section-card-${id}`;
            return (
              <section key={id} id={cardId} data-testid={cardId} className="pob-panel min-w-0 scroll-mt-3 rounded-lg p-1">
                <h4>
                  <button type="button" aria-expanded={open}
                    className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left text-xs font-semibold text-zinc-200 hover:text-amber-200"
                    onClick={() => setCollapsed(open ? [...collapsed, id] : collapsed.filter(key => key !== id))}>
                    <ChevronDown size={14} className={open ? '' : '-rotate-90'} aria-hidden />
                    {sectionName(locale, id)}
                    <span className="ml-auto font-mono text-[10px] text-zinc-400">{stats.length}</span>
                  </button>
                </h4>
                {open && stats.map(row => (
                  <button key={row.label} type="button"
                    data-testid={`breakdown-row-${row.category ?? 'defence'}`} data-selected={row === selectedRow}
                    aria-pressed={row === selectedRow}
                    className="flex w-full flex-wrap items-center justify-between gap-x-2 rounded border border-transparent px-2 py-1.5 text-left text-xs text-zinc-200 odd:bg-white/[0.02] hover:bg-white/5 data-[selected=true]:border-amber-400/60 data-[selected=true]:bg-amber-400/10"
                    onClick={() => {
                      select(row);
                      if (!window.matchMedia('(min-width: 64rem)').matches) {
                        requestAnimationFrame(() => inspector.current?.scrollIntoView({ block: 'start' }));
                      }
                    }}>
                    <span className="flex min-w-0 flex-1 basis-32 items-center gap-1.5">
                      <span className={`size-1.5 shrink-0 rounded-full ${dots[sections[id][0]]}`} />
                      {localizedLabel(locale, row)}
                      <span className="font-mono text-[10px] text-zinc-400">({row.sources.length})</span>
                    </span>
                    <span className="ml-auto min-w-0 text-right font-mono">
                      <strong className={row === selectedRow ? 'text-amber-200' : 'text-emerald-300'}>{totalValue(row, locale)}</strong>
                      {(row.incPct !== 0 || row.moreMultiplier !== 1) && (
                        <span className="block text-[10px] text-zinc-400">
                          {number.format(row.base)} / {signed.format(row.incPct)}% / ×{number.format(row.moreMultiplier)}
                        </span>
                      )}
                    </span>
                  </button>
                ))}
              </section>
            );
          })}
        </div>

        {selectedRow && selected && (
          <aside ref={inspector} data-testid="calcs-source-inspector"
            className="pob-panel min-w-0 scroll-mt-3 space-y-2 rounded-lg p-3 lg:sticky lg:top-3 lg:col-span-5 lg:max-h-[calc(100dvh-11rem)] lg:self-start lg:overflow-y-auto">
            <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
              <span className="rounded bg-sky-400/10 px-1.5 py-1 text-sky-200">
                {uiText(locale, ...groupNames[sections[selected][0]])} · {sectionName(locale, selected)}
              </span>
              <button type="button" className={`${pill} lg:hidden`} onClick={() => reveal(selectedRow)}>
                <ArrowUp size={12} aria-hidden />{uiText(locale, '返回明细', 'Back to stat', '返回明細')}
              </button>
            </div>
            <h3 className="flex flex-wrap items-baseline justify-between gap-x-2 text-sm font-semibold text-zinc-100">
              {localizedLabel(locale, selectedRow)}
              <span className="font-mono text-xl text-emerald-300">{totalValue(selectedRow, locale)}</span>
            </h3>
            <div className="flex flex-wrap gap-1">
              <button type="button" className={pill} data-testid="calcs-open-inspector" onClick={() => inspect(selectedRow.label)}>
                {uiText(locale, '打开来源检查器', 'Open source inspector', '開啟來源檢查器')} ↗
              </button>
              <button type="button" className={pill} data-testid="breakdown-sort-toggle" aria-pressed={byImpact}
                onClick={() => setByImpact(!byImpact)}>
                <ArrowDownWideNarrow size={12} aria-hidden />
                {byImpact ? uiText(locale, '按贡献排序', 'By Impact', '按貢獻排序') : uiText(locale, '默认顺序', 'Default Order', '預設順序')}
              </button>
              <button type="button" className={pill} data-testid="calcs-source-group-toggle" aria-pressed={grouped}
                onClick={() => setGrouped(!grouped)}>
                {grouped ? uiText(locale, '分组视图', 'Grouped', '分組檢視') : uiText(locale, '平铺排序', 'Flat', '平鋪排序')}
              </button>
            </div>
            <FormulaBox row={selectedRow} locale={locale} />
            {(selectedRow.note || selectedRow.noteZh) && (
              <p data-testid="breakdown-selected-note" className="border-l-2 border-amber-400/40 pl-2 text-[11px] leading-relaxed text-amber-100">
                {stripPoe2ClientKeyMarkup(uiText(locale, selectedRow.noteZh ?? selectedRow.note ?? '',
                  selectedRow.note ?? selectedRow.noteZh ?? '', selectedRow.noteZhTw || undefined))}
              </p>
            )}
            <Provenance key={selectedRow.label} row={selectedRow} grouped={grouped} byImpact={byImpact} {...sourceProps} />
          </aside>
        )}
      </div>
    </section>
  );
}

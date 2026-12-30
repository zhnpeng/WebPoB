import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import { ArrowDownWideNarrow, ArrowUp, ChevronDown, ExternalLink, Layers, Search } from 'lucide-react';

const useIsomorphicLayoutEffect = typeof document !== 'undefined' ? useLayoutEffect : useEffect;
import {
  formatCompactHitBound,
  stripPoe2ClientKeyMarkup,
  type GameId,
  type Locale,
  type ModType,
  type StatBreakdownRow,
  type StatBreakdownSectionId,
  type StatBreakdownTable,
} from '@webpob/core';
import { uiText } from '@webpob/i18n';
import { typeName as damageTypeName } from './DefenceMitigationPanel';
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

export function measureMaxSectionCardTop(cards: ParentNode): number | null {
  const sectionCards = cards.querySelectorAll<HTMLElement>('[data-testid^="calcs-section-card-"]');
  if (!sectionCards.length) return null;
  let maxCardTop = sectionCards[0]!.getBoundingClientRect().top;
  for (let idx = 1; idx < sectionCards.length; idx++) {
    maxCardTop = Math.max(maxCardTop, sectionCards[idx]!.getBoundingClientRect().top);
  }
  return maxCardTop;
}

const WATERFALL_CARD_HEADER_UNITS = 1.4;
const WATERFALL_CARD_GAP_UNITS = 0.35;

export function partitionCalcsWaterfallColumns<Id extends string>(
  ids: readonly Id[],
  getRowCount: (id: Id) => number,
  collapsed: readonly Id[],
): [Id[], Id[]] {
  const left: Id[] = [];
  const right: Id[] = [];
  let leftHeight = 0;
  let rightHeight = 0;
  const collapsedSet = new Set(collapsed);
  for (const id of ids) {
    const openRows = collapsedSet.has(id) ? 0 : Math.max(0, getRowCount(id));
    const cardHeight = WATERFALL_CARD_HEADER_UNITS + openRows + WATERFALL_CARD_GAP_UNITS;
    if (leftHeight <= rightHeight) {
      left.push(id);
      leftHeight += cardHeight;
    } else {
      right.push(id);
      rightHeight += cardHeight;
    }
  }
  return [left, right];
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
  const { label } = row;
  if (label === 'Damage Taken from Mana before Life (%)' || label === 'Maximum Runic Ward') return 'def_damage_taken';
  if (row.section) return row.section;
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
  const { unit, total, formulaSteps } = row;
  if (!Number.isFinite(total) || formulaSteps?.some(step => step.id === 'immune_status')) {
    return uiText(locale, '免疫', 'Immune', '免疫');
  }
  if (formulaSteps?.some(step => step.id === 'capped_status')) {
    return formatCompactHitBound(total, locale);
  }
  if (unit === 'count') return uiText(locale, `${total} 条`, `${total} mods`, `${total} 條`);
  if (unit === 'x') return `×${total.toFixed(2)}`;
  if (unit === '/s') return `${total.toFixed(2)} /${locale === 'en' ? 's' : '秒'}`;
  return number.format(total) + (unit === '%' ? '%' : '');
}

const elementColors = {
  Physical: 'text-zinc-200',
  Fire: 'text-orange-400',
  Cold: 'text-sky-400',
  Lightning: 'text-amber-300',
  Chaos: 'text-purple-400',
};

function statColor(label: string) {
  if (/\b(fire|ignite)\b/i.test(label)) return elementColors.Fire;
  if (/\b(cold|freeze|chill)\b/i.test(label)) return elementColors.Cold;
  if (/\b(lightning|shock)\b/i.test(label)) return elementColors.Lightning;
  if (/\b(chaos|poison)\b/i.test(label)) return elementColors.Chaos;
  if (/\bphysical\b/i.test(label)) return 'text-zinc-300';
}

const primaryStats: Partial<Record<Section, RegExp>> = {
  offence_hit: /^Average Hit Damage$/,
  offence_speed: /^(?:Minion )?(?:Attack|Cast) Speed$/,
  offence_crit: /^(?:Minion )?Critical Strike Chance$/,
  offence_ailment: / DPS$/,
  res_life: /^Maximum Life$/,
  res_mana: /^Maximum Mana$/,
  res_es: /^Maximum Energy Shield$/,
  def_armour: /^Armour$/,
  def_evasion: /^Evasion Rating$/,
  def_damage_taken: /^Effective Hit Pool$/,
};

function SectionSummary({ id, stats, locale }: { id: Section; stats: StatBreakdownRow[]; locale: Locale }) {
  if (id === 'def_resist') {
    const resistances = Object.keys(elementColors).flatMap(element => {
      const stat = stats.find(row => row.label === element + ' Resistance (%)' || row.label === element + ' Resistance');
      return stat ? [stat] : [];
    });
    if (resistances.length) return (
      <span className="whitespace-nowrap text-zinc-600">
        {resistances.map((row, i) => (
          <span key={row.label}>
            {i > 0 && '/'}
            <span className={statColor(row.label)} title={localizedLabel(locale, row)}>{number.format(row.total)}%</span>
          </span>
        ))}
      </span>
    );
  }
  const primary = stats.find(row => primaryStats[id]?.test(row.label)) ?? stats[0]!;
  return <span title={localizedLabel(locale, primary)}>{totalValue(primary, locale)}</span>;
}

function BreakdownTable({ table, locale }: { table: StatBreakdownTable; locale: Locale }) {
  return (
    <div data-testid="calcs-breakdown-table" className="overflow-x-auto rounded border border-[var(--line)] bg-[var(--field)] text-[11px] tabular-nums">
      <table className="w-full min-w-0 border-collapse">
        <caption className="border-b border-[var(--line)] px-2.5 py-1.5 text-left text-[11px] font-semibold text-zinc-200">
          {stripPoe2ClientKeyMarkup(uiText(locale, table.captionZh, table.caption, table.captionZhTw))}
        </caption>
        <thead className="text-zinc-400">
          <tr>
            {table.columns.map(col => (
              <th key={col.key} scope="col" className={`px-2 py-1 font-medium ${col.align === 'right' ? 'text-right' : 'text-left'}`}>
                {localizedLabel(locale, col)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="text-zinc-200">
          {table.rows.map(row => (
            <tr key={row.id} className="border-t border-zinc-800/80">
              {table.columns.map((col, index) => {
                const type = index === 0 && row.damageType;
                const value = stripPoe2ClientKeyMarkup(localizeBreakdownValue(row.cells[col.key] ?? '', locale));
                return (
                  <td key={col.key} className={`whitespace-nowrap px-2 py-1 ${col.align === 'right' ? 'text-right' : 'text-left'} ${type ? elementColors[type] : 'font-mono tabular-nums'}`}>
                    {type ? `${value} → ${damageTypeName(locale, type)}` : value}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FormulaBox({ row, locale }: { row: StatBreakdownRow; locale: Locale }) {
  const { base, incPct, moreMultiplier, formulaSteps } = row;
  const total = totalValue(row, locale);
  const subtotal = base * (1 + incPct / 100) * moreMultiplier;
  // Legacy capped, converted and overridden rows can have a different final result.
  const adjusted = totalValue({ ...row, total: subtotal }, locale) !== total;
  const last = formulaSteps?.at(-1);
  return (
    <div data-testid="calcs-formula-box" className="rounded border border-[var(--line)] bg-[var(--field)] px-3 py-2 text-xs tabular-nums text-zinc-300">
      {formulaSteps?.length ? (
        <ol className="space-y-1">
          {formulaSteps.map(step => (
            <li key={step.id} className={`grid grid-cols-[1rem_minmax(0,1fr)_minmax(0,auto)] items-baseline gap-1 ${step === last && step.op === '=' ? 'border-t border-[var(--hair)] pt-1.5 font-semibold text-zinc-100' : ''}`}>
              <span className="inline-block w-4 rounded-sm bg-[var(--high)] text-center font-mono text-[var(--muted)] empty:bg-transparent">{step.op}</span>
              <span>{localizedLabel(locale, step)}</span>
              <span className={`text-right font-mono tabular-nums ${step === last && step.op === '=' ? 'text-[var(--lit)]' : 'text-zinc-100'}`}>{stripPoe2ClientKeyMarkup(localizeBreakdownValue(step.value, locale))}</span>
            </li>
          ))}
          {last?.op !== '=' && (
            <li className="flex justify-between gap-2 border-t border-[var(--hair)] pt-1.5 font-semibold text-zinc-100">
              <span><span className="inline-block w-4 rounded-sm bg-[var(--high)] text-center font-mono text-[var(--muted)] empty:bg-transparent">=</span> {uiText(locale, '总计', 'Total', '總計')}</span>
              <span className="font-mono tabular-nums text-[var(--lit)]">{total}</span>
            </li>
          )}
        </ol>
      ) : row.unit === 'count' ? (
        <p className="font-mono leading-relaxed">
          {uiText(locale, '生效词缀条数', 'Active Modifiers', '生效詞綴條數')}
          <strong className="text-[var(--lit)] tabular-nums"> = {total}</strong>
        </p>
      ) : (
        <p className="font-mono leading-relaxed">
          {uiText(locale, '基础', 'Base', '基礎')} {number.format(base)} × (1 + {number.format(incPct)}%) × {number.format(moreMultiplier)}
          {adjusted && <> = {number.format(subtotal)} → {uiText(locale, '最终值', 'Final value', '最終值')}</>}
          <strong className="text-[var(--lit)] tabular-nums"> = {total}</strong>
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
const stackingHints: Partial<Record<ModType, Translation>> = {
  BASE: ['基础值：同池直接相加（受机制上限约束）', 'Base: sums additively within the same mechanic pool (subject to caps)', '基礎值：同池直接相加（受機制上限約束）'],
  INC: ['提高/降低：所有同类百分比在同一加算池内相加减', 'Increased/Reduced: all matching % modifiers sum together in one additive pool', '增加/減少：所有同類百分比在同一加算池內相加減'],
  MORE: ['总增/额外降低：不可相加，每一条作为独立乘区逐项相乘', 'More/Less: never sums; each modifier multiplies independently', '更多/額外降低：不可相加，每一條作為獨立乘區逐項相乘'],
};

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

const segmented = 'flex min-w-0 flex-wrap items-center rounded border border-[var(--line)] bg-[var(--field)] p-0.5 empty:hidden';
const segment = 'rounded-sm border border-transparent px-1.5 py-1 text-[11px] leading-tight text-zinc-400 transition hover:text-zinc-100 aria-pressed:border-[var(--hair)] aria-pressed:bg-[var(--fade)] aria-pressed:text-[var(--lit)]';
const ghost = 'inline-flex items-center gap-1 rounded border border-[var(--line)] bg-[var(--field)] px-2 py-1 text-[11px] text-zinc-300 transition hover:border-[var(--f-over)] hover:text-zinc-100 aria-pressed:border-[var(--hair)] aria-pressed:bg-[var(--fade)] aria-pressed:text-[var(--lit)]';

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
  const value = sourceValue(src, locale);
  const tone = value.startsWith('-') ? 'text-rose-300' : src.type === 'MORE' ? 'text-sky-200' : 'text-zinc-100';
  return (
    <div data-testid="breakdown-source-item" className="flex min-w-0 items-baseline justify-between gap-2 border-b border-[var(--line)]/70 px-2 py-1.5 text-zinc-300 hover:bg-[var(--high)]/55">
      {target ? (
        <button
          type="button"
          data-testid={`calcs-source-jump-${nodeId ?? target.kind}`}
          onClick={() => nodeId != null ? focusPassiveNode(nodeId) : setActiveTab(target.kind)}
          className="group min-w-0 flex-1 text-left hover:text-zinc-100"
          title={action ?? undefined}
        >
          {label}<span className="ml-1 text-[10px] text-[var(--soft)] group-hover:text-zinc-200" aria-hidden>↗</span>
        </button>
      ) : (
        <span className="min-w-0 flex-1">{label}</span>
      )}
      <span className={`max-w-[55%] text-right font-mono font-semibold tabular-nums ${tone}`}>
        <span className="mr-1.5 font-sans text-[10px] font-normal text-zinc-500">
          {localizeBreakdownModType(src.type, locale)}
        </span>
        {value}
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
      <div className={segmented} data-testid="breakdown-source-type-filters">
        {(['all', ...typeOrder] as const).map(id => {
          const count = id === 'all' ? row.sources.length : counts.get(id);
          const hint = id === 'all' ? undefined : stackingHints[id];
          return !!count && (
            <button type="button" key={id} className={segment} aria-pressed={id === type}
              data-testid={`source-type-filter-${id.toLowerCase()}`}
              title={hint && uiText(locale, ...hint)}
              onClick={() => { setType(id); setOrigin('all'); }}>
              {id === 'all' ? uiText(locale, '全部类型', 'All Types', '全部類型') : localizeBreakdownModType(id, locale)} ({count})
            </button>
          );
        })}
      </div>
      {groups.length > 1 && (
        <div className={segmented} data-testid="breakdown-source-category-filters">
          <button type="button" data-testid="source-cat-filter-all" aria-pressed={!active} className={segment} onClick={() => setOrigin('all')}>
            {uiText(locale, '全部来源', 'All Sources', '全部來源')} ({typed.length})
          </button>
          {groups.map(({ id, sources }) => (
            <button type="button" key={id} data-testid={`source-cat-filter-${id}`} className={segment}
              aria-pressed={origin === id} onClick={() => setOrigin(id)}>
              {uiText(locale, ...originNames[id])} ({sources.length})
            </button>
          ))}
        </div>
      )}
      <div data-testid="breakdown-source-list" className="text-xs">
        {!row.sources.length && (
          <p className="py-2 text-center text-zinc-400">
            {uiText(locale, '无额外词缀来源', 'No additional modifiers', '無額外詞綴來源')}
          </p>
        )}
        {grouped ? (active ? [active] : groups).map(({ id, sources }) => (
          <div key={id}>
            <h5 className="flex flex-wrap justify-between gap-1 px-2 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
              <span>{uiText(locale, ...originNames[id])} · {sources.length}</span>
              <span className="font-mono tabular-nums text-zinc-300">{sourceSummary(sources)}</span>
            </h5>
            {sources.map(item)}
          </div>
        )) : visible.map(item)}
      </div>
    </>
  );
}

export function CalcsSectionWorkbench({ ref, rows, inspect, hasCoverage, ...sourceProps }: Props) {
  const { locale, game, sourceContext } = sourceProps;
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [label, setLabel] = useState('');
  const [collapsed, setCollapsed] = useState<Section[]>([]);
  const [grouped, setGrouped] = useState(true);
  const [byImpact, setByImpact] = useState(true);
  const [activeZone, setActiveZone] = useState<string>('calcs-sections');
  const stickyBar = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const sectionsRef = useRef<HTMLDivElement>(null);
  const cardsRef = useRef<HTMLDivElement>(null);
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
    ['offence', uiText(locale, '进攻', 'Offence', '進攻'), offence],
    ['defence', uiText(locale, '防御', 'Defence', '防禦'), matches.length - offence],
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

  const [isTwoCol, setIsTwoCol] = useState(() =>
    typeof window === 'undefined' || typeof window.matchMedia !== 'function'
      ? true
      : window.matchMedia('(min-width: 80rem)').matches,
  );
  useIsomorphicLayoutEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 80rem)');
    const sync = () => setIsTwoCol(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useIsomorphicLayoutEffect(() => {
    const bar = stickyBar.current;
    const sectionsEl = sectionsRef.current;
    if (!bar || !sectionsEl) return;
    const root = bar.closest('[data-calcs-scroll-root]') as HTMLElement | null;

    const syncStickyMetrics = () => {
      const barH = bar.offsetHeight;
      if (barH <= 0) return;
      const rootPadTop = root ? parseFloat(getComputedStyle(root).paddingTop) || 0 : 0;
      const barCssTop = parseFloat(getComputedStyle(bar).top) || 0;
      const stuckBarBottomOffset = Math.max(barH, rootPadTop + barCssTop + barH);
      const inspectorTopPx = Math.max(0, stuckBarBottomOffset + 8 - rootPadTop);
      sectionsEl.style.setProperty('--calcs-sticky-top', `${Math.round(inspectorTopPx)}px`);
      if (root && root.clientHeight > 0) {
        const maxInspectorH = Math.max(240, root.clientHeight - stuckBarBottomOffset - 20);
        sectionsEl.style.setProperty('--calcs-inspector-max-h', `${Math.round(maxInspectorH)}px`);
      }
      const cards = cardsRef.current;
      const aside = inspector.current;
      const nav = navRef.current;
      const isDesktopGrid = typeof window !== 'undefined' && window.matchMedia('(min-width: 64rem)').matches;
      if (!cards) return;
      if (!isDesktopGrid || (!aside && !nav) || !cards.children.length) {
        if (cards.style.paddingBottom && cards.style.paddingBottom !== '0px') {
          cards.style.paddingBottom = '0px';
        }
        return;
      }
      const currentPad = parseFloat(cards.style.paddingBottom) || 0;
      const cardsRect = cards.getBoundingClientRect();
      const naturalBottom = cardsRect.bottom - currentPad;
      const maxCardTop = measureMaxSectionCardTop(cards);
      if (maxCardTop === null) {
        if (currentPad !== 0) cards.style.paddingBottom = '0px';
        return;
      }
      const minCardRunway = Math.max(0, naturalBottom - maxCardTop);
      const tallestSidePaneH = Math.max(aside?.offsetHeight ?? 0, nav?.offsetHeight ?? 0);
      const neededPad = Math.ceil(Math.max(0, tallestSidePaneH - minCardRunway + 8));
      if (Math.abs(neededPad - currentPad) >= 1) {
        cards.style.paddingBottom = `${neededPad}px`;
      }
    };

    syncStickyMetrics();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncStickyMetrics) : null;
    ro?.observe(bar);
    if (root) ro?.observe(root);
    if (navRef.current) ro?.observe(navRef.current);
    if (cardsRef.current) ro?.observe(cardsRef.current);
    if (inspector.current) ro?.observe(inspector.current);
    window.addEventListener('resize', syncStickyMetrics, { passive: true });
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', syncStickyMetrics);
    };
  }, [selectedRow?.label, grouped, byImpact, filter, query, collapsed, ids.length, isTwoCol]);

  useEffect(() => {
    const bar = stickyBar.current;
    const root = bar?.closest('[data-calcs-scroll-root]') as HTMLElement | null;
    if (!bar || !root) return;
    const onScroll = () => {
      const threshold = root.getBoundingClientRect().top + bar.offsetHeight + 36;
      const anchors = ['calcs-mod-coverage', 'calcs-progression', 'calcs-survive-lab'] as const;
      for (const id of anchors) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top <= threshold) {
          setActiveZone(id);
          return;
        }
      }
      setActiveZone('calcs-sections');
    };
    root.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      root.removeEventListener('scroll', onScroll);
    };
  }, []);

  useEffect(() => {
    if (!selected || !navRef.current) return;
    const nav = navRef.current;
    const pill = nav.querySelector<HTMLElement>(`[data-section-pill="${selected}"]`);
    if (!pill) return;
    if (nav.scrollWidth > nav.clientWidth + 2) {
      const left = pill.offsetLeft - nav.clientWidth / 2 + pill.offsetWidth / 2;
      nav.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
    } else if (nav.scrollHeight > nav.clientHeight + 2) {
      const navRect = nav.getBoundingClientRect();
      const pillRect = pill.getBoundingClientRect();
      const relTop = nav.scrollTop + (pillRect.top - navRect.top);
      const relBottom = relTop + pillRect.height;
      if (relTop < nav.scrollTop + 8) {
        nav.scrollTo({ top: Math.max(0, relTop - 12), behavior: 'smooth' });
      } else if (relBottom > nav.scrollTop + nav.clientHeight - 8) {
        nav.scrollTo({ top: Math.max(0, relBottom - nav.clientHeight + 12), behavior: 'smooth' });
      }
    }
  }, [selected]);

  function scrollBelowStickyHeader(target: HTMLElement | null, opts?: { toVeryTop?: boolean; onlyIfOutOfView?: boolean }) {
    const bar = stickyBar.current;
    const root = bar?.closest('[data-calcs-scroll-root]') as HTMLElement | null;
    if (root) {
      if (opts?.toVeryTop) {
        root.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      if (!target) return;
      const rootRect = root.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const barH = bar?.offsetHeight || 96;
      const rootPadTop = parseFloat(getComputedStyle(root).paddingTop) || 0;
      const barCssTop = bar ? parseFloat(getComputedStyle(bar).top) || 0 : 0;
      const stuckBarBottomOffset = Math.max(barH, rootPadTop + barCssTop + barH);
      if (opts?.onlyIfOutOfView) {
        const visibleTop = Math.max(rootRect.top + stuckBarBottomOffset, bar?.getBoundingClientRect().bottom ?? rootRect.top);
        if (targetRect.top >= visibleTop - 4 && targetRect.bottom <= rootRect.bottom - 12) return;
      }
      const offsetInRoot = root.scrollTop + (targetRect.top - rootRect.top);
      root.scrollTo({ top: Math.max(0, offsetInRoot - stuckBarBottomOffset - 8), behavior: 'smooth' });
      return;
    }
    target?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  function jumpToZone(id: string) {
    setActiveZone(id);
    if (id === 'calcs-sections') {
      scrollBelowStickyHeader(document.getElementById(id), { toVeryTop: true });
      return;
    }
    scrollBelowStickyHeader(document.getElementById(id));
  }

  function select(row: StatBreakdownRow) {
    setLabel(row.label);
    if (inspector.current) inspector.current.scrollTop = 0;
  }

  function reveal(row: StatBreakdownRow) {
    const id = classifyStatBreakdownSection(row);
    setActiveZone('calcs-sections');
    select(row);
    setCollapsed(prev => prev.filter(other => other !== id));
    requestAnimationFrame(() => scrollBelowStickyHeader(document.getElementById(`calcs-section-card-${id}`), { onlyIfOutOfView: true }));
  }

  useImperativeHandle(ref, () => ({
    reveal(row) {
      setSearch('');
      if (filter !== (row.category ?? 'defence')) setFilter('all');
      reveal(row);
    },
  }));

  const jumps = [
    ['calcs-sections', uiText(locale, '分区明细', 'Sections', '分區明細')],
    ['calcs-survive-lab', uiText(locale, '首领幸存实验室', 'Boss Survive Lab', '首領生存實驗室')],
    ['calcs-progression', uiText(locale, '成长与推演', 'Scaling & What-If', '成長與推演')],
    ['calcs-mod-coverage', uiText(locale, '词缀覆盖率', 'Mod Coverage', '詞綴覆蓋率')],
  ] as const;

  const [leftColIds, rightColIds] = useMemo(
    () => partitionCalcsWaterfallColumns(ids, id => buckets.get(id)?.length ?? 0, collapsed),
    [ids, buckets, collapsed],
  );

  function renderSectionCard(id: Section) {
    const stats = buckets.get(id)!;
    const open = !collapsed.includes(id);
    const cardId = `calcs-section-card-${id}`;
    return (
      <section key={id} id={cardId} data-testid={cardId} className="min-w-0 scroll-mt-3 overflow-hidden rounded-md border border-[var(--line)] bg-[var(--plate)]">
        <h4>
          <button type="button" aria-expanded={open}
            className="flex w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 border-b border-[var(--line)] bg-[var(--high)]/55 px-2.5 py-2 text-left text-xs font-semibold text-zinc-100 transition hover:bg-[var(--high)] hover:text-white"
            onClick={() => setCollapsed(open ? [...collapsed, id] : collapsed.filter(key => key !== id))}>
            <ChevronDown size={14} className={`text-zinc-400 ${open ? '' : '-rotate-90'}`} aria-hidden />
            {sectionName(locale, id)}
            <span className="ml-auto font-mono text-xs font-semibold tabular-nums text-zinc-200">
              <SectionSummary id={id} stats={stats} locale={locale} />
            </span>
          </button>
        </h4>
        {open && stats.map(row => {
          const color = statColor(row.label);
          const name = localizedLabel(locale, row);
          return (
            <button key={row.label} type="button"
              data-testid={`breakdown-row-${row.category ?? 'defence'}`} data-selected={row === selectedRow}
              aria-pressed={row === selectedRow}
              title={name}
              className="group flex min-h-[30px] w-full items-center justify-between gap-1 px-2.5 py-1.5 text-left text-xs text-zinc-300 transition hover:bg-[var(--high)]/60 hover:text-zinc-100 data-[selected=true]:bg-[var(--fade)] data-[selected=true]:text-[var(--lit)] data-[selected=true]:shadow-[inset_2px_0_0_var(--accent)]"
              onClick={() => {
                select(row);
                if (!window.matchMedia('(min-width: 64rem)').matches) {
                  requestAnimationFrame(() => scrollBelowStickyHeader(inspector.current));
                }
              }}>
              <span className="flex min-w-0 items-center gap-1.5">
                <span className={`truncate ${color ?? ''}`}>{name}</span>
                {row.sources.length > 0 && <span className="shrink-0 rounded-full bg-zinc-800/80 px-1.5 text-[10px] tabular-nums text-zinc-400">{row.sources.length}</span>}
              </span>
              <span className="mx-1 hidden flex-1 border-b border-dotted border-zinc-800/90 sm:block" aria-hidden />
              <strong className={`shrink-0 text-right font-mono font-semibold tabular-nums ${color ?? 'text-zinc-100 group-data-[selected=true]:text-[var(--lit)]'}`}>
                {totalValue(row, locale)}
              </strong>
            </button>
          );
        })}
      </section>
    );
  }

  return (
    <>
      <div ref={stickyBar} data-testid="calcs-sticky-nav"
        className="sticky -top-2 sm:-top-3.5 z-30 -mx-2 sm:-mx-3.5 bg-[var(--paper)] px-2 pt-2 pb-1.5 sm:px-3.5 sm:pt-2.5 sm:pb-2 [overflow-wrap:anywhere]">
        <header data-testid="calcs-workbench-header" className="space-y-1.5 rounded-lg border border-[var(--line)] bg-[var(--plate)] px-2.5 py-2 text-xs shadow-[0_8px_24px_rgba(0,0,0,0.45)]">
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="flex w-full flex-wrap items-center gap-1 sm:w-auto">
              {jumps.map(([id, title]) => (
                <button key={id} type="button" aria-current={activeZone === id ? 'location' : undefined}
                  className="rounded border border-transparent px-1.5 py-0.5 text-[11px] text-zinc-400 transition hover:border-[var(--f-edge)] hover:text-zinc-100 aria-[current=location]:border-[var(--hair)] aria-[current=location]:bg-[var(--fade)] aria-[current=location]:text-[var(--lit)] disabled:opacity-40 sm:px-2 sm:py-1 sm:text-xs"
                  disabled={id === 'calcs-mod-coverage' && !hasCoverage} onClick={() => jumpToZone(id)}>
                  {title}
                </button>
              ))}
            </div>
            {ids.length > 0 && (
              <select
                data-testid="calcs-section-select"
                aria-label={uiText(locale, '跳转到明细分区', 'Jump to section', '跳轉至明細分區')}
                value={selected ?? ids[0]}
                onChange={event => {
                  const sectionRows = buckets.get(event.target.value as Section);
                  if (sectionRows?.[0]) reveal(sectionRows[0]);
                }}
                className="h-7 min-w-0 flex-1 basis-32 truncate rounded border border-[var(--f-edge)] bg-[var(--field)] px-2 text-xs font-medium text-zinc-100 focus:border-[var(--f-over)] focus:outline-none lg:hidden"
              >
                {(Object.keys(groupNames) as (keyof typeof groupNames)[]).map(group => {
                  const items = ids.filter(id => sections[id][0] === group);
                  if (!items.length) return null;
                  return (
                    <optgroup key={group} label={uiText(locale, ...groupNames[group])}>
                      {items.map(id => (
                        <option key={id} value={id}>
                          {sectionName(locale, id)} ({buckets.get(id)!.length})
                        </option>
                      ))}
                    </optgroup>
                  );
                })}
              </select>
            )}
            <label className="relative min-w-0 flex-1 basis-32 sm:basis-36">
              <Search size={14} className="absolute left-2 top-1.5 text-zinc-500" aria-hidden />
              <input type="search" data-testid="calcs-search" className="h-7 w-full min-w-0 rounded border border-[var(--f-edge)] bg-[var(--field)] pl-7 pr-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[var(--f-over)] focus:outline-none"
                aria-label={uiText(locale, '搜索计算明细', 'Search breakdowns', '搜尋計算明細')}
                placeholder={uiText(locale, '搜索属性或来源', 'Search stats or sources', '搜尋屬性或來源')}
                value={search} onChange={event => { setSearch(event.target.value); setFilter('all'); setCollapsed([]); }} />
            </label>
            <div className={segmented}>
              {filters.map(([id, title, count]) => (
                <button key={id} type="button" data-testid={`breakdown-filter-${id}`} aria-pressed={filter === id}
                  data-search-match={Boolean(query && count)} onClick={() => { setFilter(id); setCollapsed([]); }}
                  className={segment}>
                  {title} <span className="tabular-nums opacity-75">{count}</span>
                </button>
              ))}
            </div>
            <button type="button" className={ghost} data-testid="calcs-toggle-all-sections" aria-expanded={expanded}
              disabled={!ids.length} onClick={() => setCollapsed(expanded ? ids : [])}>
              <Layers size={12} aria-hidden />
              {expanded ? uiText(locale, '收起卡片', 'Collapse all', '收合卡片') : uiText(locale, '显示全部', 'Expand all', '顯示全部')}
            </button>
          </div>
        </header>
      </div>

      <div ref={sectionsRef} id="calcs-sections" className="grid min-w-0 scroll-mt-24 grid-cols-1 gap-3 lg:grid-cols-12 [overflow-wrap:anywhere]">
        <nav ref={navRef} data-testid="calcs-section-nav" aria-label={jumps[0][1]}
          className="flex min-w-0 max-w-full items-center gap-1 overflow-x-auto whitespace-nowrap rounded-lg border border-[var(--line)] bg-[var(--plate)] px-2 py-1.5 empty:hidden [scrollbar-width:thin] lg:sticky lg:top-[var(--calcs-sticky-top,4.25rem)] lg:col-span-2 lg:block lg:max-h-[var(--calcs-inspector-max-h,calc(100dvh-10rem))] lg:self-start lg:space-y-1.5 lg:overflow-y-auto lg:whitespace-normal lg:p-1.5">
          {(Object.keys(groupNames) as (keyof typeof groupNames)[]).map((group, groupIndex) => {
            const items = ids.filter(id => sections[id][0] === group);
            if (!items.length) return null;
            return (
              <div key={group} className={`flex shrink-0 items-center gap-1 lg:block lg:space-y-0.5 ${groupIndex > 0 ? 'border-l border-[var(--line)] pl-2 ml-1 lg:ml-0 lg:border-l-0 lg:border-t lg:border-[var(--line)] lg:pl-0 lg:pt-1.5' : ''}`}>
                <h3 className="shrink-0 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--accent)] lg:px-2">
                  {uiText(locale, ...groupNames[group])}
                </h3>
                {items.map(id => (
                  <button key={id} type="button" data-section-pill={id} aria-pressed={selected === id}
                    className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--field)] px-2 py-0.5 text-[11px] text-zinc-300 transition hover:border-[var(--f-over)] hover:text-zinc-100 aria-pressed:border-[var(--hair)] aria-pressed:bg-[var(--fade)] aria-pressed:text-[var(--lit)] lg:flex lg:w-full lg:justify-between lg:rounded lg:border-0 lg:border-l-2 lg:border-transparent lg:bg-transparent lg:px-2 lg:py-1 lg:text-left lg:text-xs lg:hover:bg-[var(--high)]/65 lg:aria-pressed:border-[var(--accent)] lg:aria-pressed:bg-[var(--fade)] lg:aria-pressed:text-[var(--lit)] lg:aria-pressed:font-medium"
                    onClick={() => reveal(buckets.get(id)![0]!)}>
                    <span className="lg:truncate">{sectionName(locale, id)}</span>
                    <span className="rounded-full bg-white/5 px-1.5 text-[10px] tabular-nums text-zinc-400 lg:bg-transparent lg:px-0 lg:text-[11px]">{buckets.get(id)!.length}</span>
                  </button>
                ))}
              </div>
            );
          })}
        </nav>

        <div ref={cardsRef} data-testid="calcs-section-cards" className="grid min-w-0 grid-cols-1 gap-2.5 xl:grid-cols-2 items-start lg:col-span-6">
          {!ids.length && <p role="status" className="p-2 text-xs text-zinc-400">
            {uiText(locale, '未找到匹配的明细', 'No matching breakdowns', '找不到符合的明細')}
          </p>}
          {ids.length > 0 && (isTwoCol ? (
            <>
              <div data-testid="calcs-waterfall-col-0" className="min-w-0 space-y-2.5">
                {leftColIds.map(renderSectionCard)}
              </div>
              <div data-testid="calcs-waterfall-col-1" className="min-w-0 space-y-2.5">
                {rightColIds.map(renderSectionCard)}
              </div>
            </>
          ) : (
            ids.map(renderSectionCard)
          ))}
        </div>

        {selectedRow && selected && (
          <aside ref={inspector} data-testid="calcs-source-inspector"
            className="min-w-0 scroll-mt-24 space-y-2 rounded-lg border border-[var(--line)] bg-[var(--plate)] p-3.5 lg:sticky lg:top-[var(--calcs-sticky-top,4.25rem)] lg:col-span-4 lg:max-h-[var(--calcs-inspector-max-h,calc(100dvh-10rem))] lg:self-start lg:overflow-y-auto">
            <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
              <span className="text-[11px] font-medium text-[var(--accent)]">
                {uiText(locale, ...groupNames[sections[selected][0]])} · {sectionName(locale, selected)}
              </span>
              <button type="button" className={`${ghost} lg:hidden`} onClick={() => reveal(selectedRow)}>
                <ArrowUp size={12} aria-hidden />{uiText(locale, '返回明细', 'Back to stat', '返回明細')}
              </button>
            </div>
            <h3 className="flex flex-wrap items-baseline justify-between gap-x-2 text-sm font-semibold text-zinc-100">
              {localizedLabel(locale, selectedRow)}
              <span className="font-mono text-2xl font-bold tabular-nums text-[var(--lit)]">{totalValue(selectedRow, locale)}</span>
            </h3>
            <div className="flex flex-wrap gap-1">
              <button type="button" className={ghost} data-testid="calcs-open-inspector" onClick={() => inspect(selectedRow.label)}>
                <ExternalLink size={12} aria-hidden />{uiText(locale, '来源检查器', 'Inspector', '來源檢查器')}
              </button>
              <button type="button" className={ghost} data-testid="breakdown-sort-toggle" aria-pressed={byImpact}
                onClick={() => setByImpact(!byImpact)}>
                <ArrowDownWideNarrow size={12} aria-hidden />
                {byImpact ? uiText(locale, '按贡献排序', 'By Impact', '按貢獻排序') : uiText(locale, '默认顺序', 'Default Order', '預設順序')}
              </button>
              <button type="button" className={ghost} data-testid="calcs-source-group-toggle" aria-pressed={grouped}
                onClick={() => setGrouped(!grouped)}>
                {grouped ? uiText(locale, '分组视图', 'Grouped', '分組檢視') : uiText(locale, '平铺排序', 'Flat', '平鋪排序')}
              </button>
            </div>
            {selectedRow.breakdownTable && <BreakdownTable table={selectedRow.breakdownTable} locale={locale} />}
            <FormulaBox row={selectedRow} locale={locale} />
            {(selectedRow.note || selectedRow.noteZh) && (
              <p data-testid="breakdown-selected-note" className="border-l-2 border-[var(--f-over)] pl-2 text-[11px] leading-relaxed text-zinc-400">
                {stripPoe2ClientKeyMarkup(uiText(locale, selectedRow.noteZh ?? selectedRow.note ?? '',
                  selectedRow.note ?? selectedRow.noteZh ?? '', selectedRow.noteZhTw || undefined))}
              </p>
            )}
            <Provenance key={selectedRow.label} row={selectedRow} grouped={grouped} byImpact={byImpact} {...sourceProps} />
          </aside>
        )}
      </div>
    </>
  );
}

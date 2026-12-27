import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { Build, Locale, StatBreakdownRow } from '@webpob/core';
import { uiText } from '@webpob/i18n';
import { diffCalcBreakdowns, type BreakdownGroup } from '../utils/compareCalcsAndPower';
import type { ReferencePair } from '../utils/referenceComparison';

interface Props {
  currentBuild: Build;
  referenceBuild: Build;
  pair?: ReferencePair | null;
  locale: Locale;
}

type Diff = ReturnType<typeof diffCalcBreakdowns>[number];
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 });
const fields = ['base', 'incPct', 'moreMultiplier', 'total'] as const;
function value(row: StatBreakdownRow | undefined, field: typeof fields[number]) {
  if (!row) return '—';
  const unit = field === 'incPct' ? '%' : field === 'moreMultiplier' ? 'x' : row.unit;
  const suffix = unit === '%' || unit === '/s' ? unit : '';
  return (unit === 'x' ? '×' : '') + number.format(row[field]) + suffix;
}

function Sources({ sources, locale }: { sources: Diff['sources']; locale: Locale }) {
  const buckets = [
    ['common', uiText(locale, '共有来源', 'Common', '共有來源'), 'text-sky-200'],
    ['referenceOnly', uiText(locale, '+ 仅参考构筑', '+ Reference Only', '+ 僅參考構築'), 'text-emerald-300'],
    ['currentOnly', uiText(locale, '− 仅当前构筑', '− Current Only', '− 僅當前構築'), 'text-rose-300'],
  ] as const;
  return (
    <div className="grid min-w-0 gap-3 bg-black/20 p-3 text-xs lg:grid-cols-3">
      {buckets.map(([key, title, color]) => (
        <section key={key} className="min-w-0 space-y-1">
          <h4 className={color}>{title} ({sources[key].length})</h4>
          {sources[key].map((s, i) => (
            <div key={i} className="flex flex-wrap items-baseline gap-1 border-t border-white/5 py-1">
              <span className="rounded bg-zinc-800 px-1 text-zinc-300">{s.type}</span>
              <span className="min-w-0 flex-1 basis-24">
                {s.label}{s.referenceLabel && s.referenceLabel !== s.label && <> → {s.referenceLabel}</>}
              </span>
              <span className={s.valueChanged ? 'font-semibold text-amber-200' : color}>
                {s.valueChanged ? `${s.curVal} → ${s.refVal}` : s.curVal ?? s.refVal}
              </span>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

const columns = 'grid min-w-0 grid-cols-2 items-center gap-2 px-2 py-2 text-right md:grid-cols-[1.6fr_repeat(4,minmax(0,1fr))_0.8fr]';

export function CompareCalcsView({ currentBuild, referenceBuild, pair, locale }: Props) {
  const [diffOnly, setDiffOnly] = useState(true);
  const [search, setSearch] = useState('');
  const [group, setGroup] = useState<BreakdownGroup | 'all'>('all');
  const [expanded, setExpanded] = useState<string | null>(null);
  const rows = useMemo(() => pair && currentBuild.game === referenceBuild.game
    ? diffCalcBreakdowns(pair.current, pair.reference, currentBuild, referenceBuild, locale) : null,
  [pair, currentBuild, referenceBuild, locale]);
  const t = (cn: string, en: string, tw: string) => uiText(locale, cn, en, tw);
  const groups = {
    all: t('全部', 'All', '全部'), offence: t('进攻', 'Offence', '進攻'),
    resources: t('资源', 'Resources', '資源'), defence: t('防御', 'Defences', '防禦'),
  };
  const headers = {
    base: t('基础', 'Base', '基礎'), incPct: t('提高 %', 'Inc %', '提高 %'),
    moreMultiplier: t('总增 ×', 'More ×', '更多 ×'), total: t('总计', 'Total', '總計'),
  };
  const query = search.trim().toLowerCase();
  const visible = rows?.filter(row => (!diffOnly || row.changed) && (group === 'all' || row.group === group) &&
    (row.label.toLowerCase().includes(query) || row.key.includes(query)));
  const placeholder = t('搜索乘区', 'Search metrics', '搜尋乘區');

  return (
    <div data-testid="compare-calcs-view" className="min-w-0 space-y-3 text-sm text-zinc-200 [overflow-wrap:anywhere]">
      {!visible ? (
        <p className="text-zinc-400">{t('当前仅可对比构筑结构。数值明细需要同一游戏的两份已验证计算结果。',
          'Only structural comparison is available. Numeric breakdowns require verified calculations for both builds in the same game.',
          '目前僅可比較構築結構。數值明細需要同一遊戲的兩份已驗證計算結果。')}</p>
      ) : <>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={diffOnly} data-testid="compare-calcs-diff-only"
              onChange={e => setDiffOnly(e.target.checked)} />
            {t('仅显示有差异的乘区', 'Show only differences', '僅顯示有差異的乘區')}
          </label>
          <input type="search" data-testid="compare-calcs-search" value={search} aria-label={placeholder}
            placeholder={placeholder} onChange={e => setSearch(e.target.value)}
            className="pob-input min-w-0 flex-1 basis-40 p-2" />
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {(Object.keys(groups) as (keyof typeof groups)[]).map(key => (
            <button type="button" key={key} aria-pressed={group === key} onClick={() => setGroup(key)}
              className="rounded-full bg-white/5 px-3 py-1 aria-pressed:bg-sky-400/20 aria-pressed:text-sky-200">
              {groups[key]}
            </button>
          ))}
          <span className="ml-auto text-xs text-zinc-300">
            {t('当前', 'Current', '當前')} / <span className="text-sky-300">{t('参考', 'Reference', '參考')}</span>
          </span>
        </div>
        <div className="min-w-0 overflow-x-auto rounded-lg border border-white/10 text-xs tabular-nums">
          <div className={`${columns} hidden bg-white/5 text-zinc-400 md:grid`}>
            <span className="text-left">{t('指标', 'Metric', '指標')}</span>
            {fields.map(field => <span key={field}>{headers[field]}</span>)}<span>Δ</span>
          </div>
          {!visible.length && <p className="p-3 text-zinc-400">{t('没有符合条件的乘区', 'No matching metrics', '沒有符合條件的乘區')}</p>}
          {visible.map(row => {
            const open = row.id === expanded;
            const delta = row.current && row.reference ? row.reference.total - row.current.total : undefined;
            const Chevron = open ? ChevronDown : ChevronRight;
            return (
              <div key={row.id} className="border-t border-white/10">
                <button type="button" aria-expanded={open} onClick={() => setExpanded(open ? null : row.id)}
                  className={`${columns} w-full hover:bg-white/5 aria-expanded:bg-sky-400/10`}>
                  <span className="col-span-2 flex items-center gap-1 text-left font-medium md:col-span-1">
                    <Chevron size={14} className="shrink-0" />{row.label}
                  </span>
                  {fields.map(field => (
                    <span key={field} className="min-w-0">
                      <span className="block text-zinc-400 md:hidden">{headers[field]}</span>
                      {value(row.current, field)} / <span className="text-sky-300">{value(row.reference, field)}</span>
                    </span>
                  ))}
                  <span className={`col-span-2 md:col-span-1 ${delta == null || Math.abs(delta) <= 1e-4
                    ? 'text-zinc-400' : delta > 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                    <span className="md:hidden">Δ </span>
                    {delta == null ? '—' : Math.abs(delta) <= 1e-4 ? '0' : (delta > 0 ? '+' : '') + number.format(delta)}
                  </span>
                </button>
                {open && <Sources sources={row.sources} locale={locale} />}
              </div>
            );
          })}
        </div>
      </>}
    </div>
  );
}

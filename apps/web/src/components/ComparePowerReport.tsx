import { useEffect, useMemo, useRef, useState } from 'react';
import type { Build, Locale } from '@webpob/core';
import { uiText } from '@webpob/i18n';
import { formatMetric } from '../utils/buildExperience';
import {
  buildComparePowerCandidates, evaluateComparePowerReport, sortComparePowerRows,
  type ComparePowerRow, type ComparePowerSort,
} from '../utils/compareCalcsAndPower';
import type { ReferencePair } from '../utils/referenceComparison';

interface Props {
  current: Build;
  effectiveReference: Build;
  pair?: ReferencePair | null;
  locale: Locale;
  epoch: number;
  onTransformBuild: (transform: (cur: Build) => Build) => void;
}

function signed(value: number) {
  return (value > 0 ? '+' : '') + formatMetric(value);
}

function Delta({ name, value, pct }: { name: string; value: number; pct?: number | null }) {
  return (
    <span className="min-w-0">
      <span className="block text-zinc-400">{name}</span>
      <span className={value > 0 ? 'text-emerald-300' : value < 0 ? 'text-rose-300' : 'text-zinc-300'}>
        {signed(value)}{pct != null && ` (${signed(pct)}%)`}
      </span>
    </span>
  );
}

export function ComparePowerReport({ current, effectiveReference, pair, locale, epoch, onTransformBuild }: Props) {
  const [filter, setFilter] = useState<'all' | ComparePowerRow['category']>('all');
  const [sort, setSort] = useState<ComparePowerSort>('dps');
  const baselineCalc = pair?.current;
  // A new candidate array also invalidates visible results during render, before effect cleanup.
  const candidates = useMemo(() => buildComparePowerCandidates(current, effectiveReference, locale),
    [current, effectiveReference, locale, epoch, baselineCalc]);
  const [report, setReport] = useState<{
    candidates: typeof candidates;
    completed: number;
    rows?: ComparePowerRow[];
    failed?: boolean;
  } | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    setReport(null);
    return () => request.current?.abort();
  }, [candidates]);
  const state = report?.candidates === candidates ? report : null;
  const running = !!state && !state.rows && !state.failed;
  const run = async () => {
    if (!baselineCalc || running || !candidates.length) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    setReport({ candidates, completed: 0 });
    try {
      const rows = await evaluateComparePowerReport({
        current, baselineCalc, candidates, locale, signal,
        onProgress: completed => setReport({ candidates, completed }),
      });
      if (!signal.aborted) setReport({ candidates, rows, completed: candidates.length });
    } catch {
      if (!signal.aborted) setReport({ candidates, completed: 0, failed: true });
    }
  };
  const cancel = () => {
    request.current?.abort();
    setReport(null);
  };
  const t = (cn: string, en: string, tw: string) => uiText(locale, cn, en, tw);
  const categories = {
    all: t('全部', 'All', '全部'), item: t('装备', 'Gear', '裝備'),
    skill: t('技能', 'Skills', '技能'), tree: t('天赋', 'Tree', '天賦'),
  };
  const sorts = {
    dps: t('总 / 完整 DPS', 'Total / Full DPS', '總 / 完整 DPS'),
    ehp: t('有效血池 (EHP)', 'Effective Hit Pool (EHP)', '有效血池 (EHP)'),
    life: t('最大生命', 'Maximum Life', '最大生命'),
    perPoint: t('每点天赋收益', 'Per Point', '每點天賦收益'),
  };
  const count = (category: ComparePowerRow['category']) => candidates.filter(c => c.category === category).length;
  const gear = count('item'), skills = count('skill'), tree = count('tree');
  const rows = sortComparePowerRows(state?.rows?.filter(r => filter === 'all' || r.category === filter) ?? [], sort);
  const skipped = state?.rows ? candidates.length - state.rows.length : 0;

  return (
    <div data-testid="compare-power-panel" className="min-w-0 rounded-lg border border-amber-500/25 bg-[#111522] p-3 space-y-3 text-sm text-zinc-200 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-semibold text-amber-200">{t('抄作业收益排行', 'Upgrade Impact', '抄作業收益排行')}</h3>
          <p className="text-xs text-zinc-400">
            {t(`${gear} 件装备 · ${skills} 项技能 · ${tree} 个核心/基石天赋`,
              `${gear} gear · ${skills} skills · ${tree} notables/keystones`,
              `${gear} 件裝備 · ${skills} 項技能 · ${tree} 個核心/關鍵天賦`)}
          </p>
        </div>
        {running ? (
          <button type="button" onClick={cancel} className="rounded border border-zinc-600 px-3 py-2">
            {t('取消', 'Cancel', '取消')}
          </button>
        ) : (
          <button type="button" data-testid="compare-power-run" disabled={!pair || !candidates.length}
            onClick={run} className="rounded bg-amber-300 px-3 py-2 font-semibold text-zinc-950 hover:bg-amber-200 disabled:opacity-50">
            {t('测算抄作业收益排行', 'Analyze Upgrade Impact', '測算抄作業收益排行')}
          </button>
        )}
      </div>
      {!pair && <p className="text-xs text-zinc-400">{t('需要同一游戏的已验证计算结果。',
        'Verified calculations for the same game are required.', '需要同一遊戲的已驗證計算結果。')}</p>}
      {running && <div role="status" className="space-y-1 text-xs text-amber-200">
        {t('正在测算', 'Analyzing', '正在測算')} {state.completed} / {candidates.length}…
        <progress className="block w-full accent-amber-300" value={state.completed} max={candidates.length} />
      </div>}
      {state?.failed && <p role="alert" className="text-rose-300">
        {t('测算失败，请重试。', 'Analysis failed. Please retry.', '測算失敗，請重試。')}
      </p>}
      {state?.rows && <>
        <div className="flex min-w-0 flex-wrap items-center gap-1">
          {(Object.keys(categories) as (keyof typeof categories)[]).map(key => (
            <button key={key} type="button" aria-pressed={key === filter} onClick={() => setFilter(key)}
              className="rounded-full bg-white/5 px-3 py-1 aria-pressed:bg-amber-300/15 aria-pressed:text-amber-200">
              {categories[key]}
            </button>
          ))}
          <select data-testid="compare-power-sort" className="pob-input ml-auto min-w-0 max-w-full p-2"
            aria-label={t('排序', 'Sort by', '排序')} value={sort} onChange={e => setSort(e.target.value as ComparePowerSort)}>
            {Object.entries(sorts).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </div>
        {!!skipped && <p className="text-xs text-amber-200">{t(`已跳过 ${skipped} 项未验证的结果。`,
          `Skipped ${skipped} unverified results.`, `已略過 ${skipped} 項未驗證的結果。`)}</p>}
        {!rows.length && <p className="text-zinc-400">{t('没有符合条件的结果', 'No matching results', '沒有符合條件的結果')}</p>}
        <ol className="divide-y divide-white/10">
          {rows.map((row, i) => (
            <li key={row.id} className="flex min-w-0 flex-wrap items-center gap-2 py-3 text-xs">
              <div className="min-w-0 flex-1 basis-44">
                <span className="mr-1 text-zinc-400">#{i + 1}</span>
                <span className="mr-1 rounded bg-amber-300/10 px-1 text-amber-200">{categories[row.category]}</span>
                <strong>{row.label}</strong>
                <div className="mt-1 text-zinc-400">{row.detail}</div>
                {row.pointsCost && row.dpsPerPoint != null && <div className="text-zinc-300">
                  {t(`消耗 ${row.pointsCost} 点天赋 · 每点`, `${row.pointsCost} passive points · Per point`,
                    `消耗 ${row.pointsCost} 點天賦 · 每點`)} {signed(row.dpsPerPoint)} DPS
                  {row.ehpPerPoint != null && ` / ${signed(row.ehpPerPoint)} EHP`}
                </div>}
              </div>
              <div className="order-last grid min-w-0 basis-full grid-cols-3 gap-2 tabular-nums md:order-none md:flex-1 md:basis-72">
                <Delta name="DPS" value={row.dpsDelta} pct={row.dpsPct} />
                <Delta name="EHP" value={row.ehpDelta} pct={row.ehpPct} />
                <Delta name={t('生命', 'Life', '生命')} value={row.lifeDelta} />
              </div>
              <button type="button" data-testid={`compare-power-apply-${row.id}`}
                aria-label={`${t('应用', 'Apply', '套用')}: #${i + 1} ${row.label}`}
                className="rounded border border-amber-300/40 px-3 py-2 text-amber-200 hover:bg-amber-300/10"
                onClick={() => onTransformBuild(cur => cur === current ? row.apply(cur) : cur)}>
                {t('应用', 'Apply', '套用')}
              </button>
            </li>
          ))}
        </ol>
      </>}
    </div>
  );
}

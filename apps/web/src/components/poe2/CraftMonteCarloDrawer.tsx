import { useEffect, useRef, useState } from 'react';
import { ChevronDown, LoaderCircle } from 'lucide-react';
import type { Locale } from '@webpob/core';
import type {
  CraftDataContext, CraftMonteCarloReport, CraftPriceTable, CraftRouteGoal, SolvedCraftRoute,
} from '@webpob/craft';
import { uiText } from '@webpob/i18n';
import { simulateCraftRouteTrialsInWorker } from '../../workers/craftSolverWorkerClient';

interface DrawerProps {
  locale: Locale;
  route: SolvedCraftRoute;
  goal: CraftRouteGoal;
  prices: CraftPriceTable;
  ctx: CraftDataContext;
}

export const trialPresets = [
  { mode: 'compressed', trials: 1000 },
  { mode: 'compressed', trials: 5000 },
  { mode: 'compressed', trials: 10000 },
  { mode: 'concrete', trials: 200 },
  { mode: 'concrete', trials: 500 },
] as const;

export function CraftMonteCarloResults({ report, locale, divineToExalt }: {
  report: CraftMonteCarloReport; locale: Locale; divineToExalt: number;
}) {
  const text = (cn: string, en: string, tw: string) => uiText(locale, cn, en, tw);
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const cost = (ex: number) => number.format(ex) + ' Ex / ' +
    (divineToExalt > 0 ? number.format(ex / divineToExalt) : '—') + ' Div';
  const metrics = [
    [text('平均造价', 'Mean EV', '平均造價'), cost(report.meanCostEx)],
    ...([10, 25, 50, 75, 90, 95, 99] as const).map(p => ['P' + p, cost(report[`p${p}CostEx`])]),
    [text('平均操作次数', 'Avg actions', '平均操作次數'), number.format(report.avgActions)],
    [text('平均重置次数', 'Avg resets', '平均重置次數'), number.format(report.avgResets)],
    [text('毁装率', 'Brick rate', '毀裝率'), number.format(report.brickRate * 100) + '%'],
    [text('完成 / 截断', 'Completed / truncated', '完成 / 截斷'),
      number.format(report.completedTrials) + ' / ' + number.format(report.truncatedTrials)],
  ];
  return (
    <div data-testid="craft-mc-results" className="min-w-0 space-y-2 tabular-nums [overflow-wrap:anywhere]">
      {report.truncatedTrials > 0 && <p className="text-amber-200">{text(
        '造价包含截断时的开销，可能低估完工成本。',
        'Costs include spending on truncated runs and may underestimate the cost to finish.',
        '造價包含截斷時的開銷，可能低估完工成本。',
      )}</p>}
      <dl className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
        {metrics.map(([label, value]) => (
          <div key={label} className="rounded bg-black/25 p-2">
            <dt className="text-[11px] text-slate-400">{label}</dt>
            <dd className="font-medium text-sky-100">{value}</dd>
          </div>
        ))}
      </dl>
      <figure className="space-y-1 text-[11px]">
        <figcaption className="font-medium text-slate-200">{text('造价分布', 'Cost distribution', '造價分布')} (Ex)</figcaption>
        {report.histogram.map((bin, index) => (
          <div key={index} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_4em] items-center gap-2">
            <span>{number.format(bin.minEx)}–{number.format(bin.maxEx)}</span>
            <div className="h-2 overflow-hidden rounded bg-slate-700/60">
              <div className="h-full rounded bg-sky-400" style={{ width: bin.pct + '%' }} />
            </div>
            <span className="text-right">{number.format(bin.pct)}%</span>
          </div>
        ))}
      </figure>
    </div>
  );
}

export function CraftMonteCarloDrawer({ locale, route, goal, prices, ctx }: DrawerProps) {
  const text = (cn: string, en: string, tw: string) => uiText(locale, cn, en, tw);
  const [open, setOpen] = useState(false);
  const [preset, setPreset] = useState(0);
  const [report, setReport] = useState<CraftMonteCarloReport | null>(null);
  const [status, setStatus] = useState<'idle' | 'running' | 'failed'>('idle');
  const controller = useRef<AbortController | null>(null);
  const running = status === 'running';

  useEffect(() => {
    setStatus('idle');
    setReport(null);
    return () => controller.current?.abort();
  }, [route, goal, prices, ctx, preset, open]);

  async function run() {
    controller.current?.abort();
    controller.current = new AbortController();
    const { signal } = controller.current;
    setStatus('running');
    setReport(null);
    try {
      const next = await simulateCraftRouteTrialsInWorker(route, goal, prices, ctx, trialPresets[preset], signal);
      if (signal.aborted) return;
      setReport(next);
      setStatus('idle');
    } catch {
      if (!signal.aborted) setStatus('failed');
    }
  }

  return (
    <section className="min-w-0 space-y-2 rounded-lg border border-sky-400/25 bg-sky-950/20 p-2.5 text-xs">
      <button type="button" data-testid="craft-mc-toggle-btn" aria-expanded={open} onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between gap-2 text-left font-semibold text-sky-200">
        {text('蒙特卡洛模拟', 'Monte Carlo simulation', '蒙地卡羅模擬')}
        <ChevronDown size={15} className={open ? 'rotate-180' : ''} />
      </button>
      {open && <>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <select data-testid="craft-mc-preset" aria-label={text('模拟模式和次数', 'Mode and trials', '模擬模式與次數')}
            value={preset} onChange={event => setPreset(Number(event.target.value))}
            className="min-w-0 max-w-full flex-1 basis-44 rounded border border-slate-600 bg-slate-900 p-1.5">
            {trialPresets.map(({ mode, trials }, index) => (
              <option key={index} value={index}>
                {mode === 'concrete' ? text('实际引擎验证', 'Engine verification', '實際引擎驗證')
                  : text('快速压缩 MDP', 'Fast compressed MDP', '快速壓縮 MDP')} × {trials.toLocaleString(locale)}
              </option>
            ))}
          </select>
          <button type="button" data-testid="craft-mc-run-btn" onClick={() => {
            if (!running) return void run();
            controller.current?.abort();
            setStatus('idle');
          }} className="inline-flex items-center gap-1 rounded bg-sky-800 px-3 py-1.5 text-white">
            {running && <LoaderCircle size={14} className="animate-spin" />}
            {running ? text('取消', 'Cancel', '取消') : text('开始模拟', 'Run simulation', '開始模擬')}
          </button>
        </div>
        {trialPresets[preset]?.mode === 'concrete' && <p className="text-slate-400">
          {text('每次试验最多执行 100 步。', 'Each engine trial runs up to 100 steps.', '每次試驗最多執行 100 步。')}
        </p>}
        {status === 'failed' && <p role="alert" className="text-red-200">
          {text('模拟失败，请重试。', 'Simulation failed. Try again.', '模擬失敗，請重試。')}
        </p>}
        {report && <CraftMonteCarloResults report={report} locale={locale} divineToExalt={prices.divineToExalt} />}
      </>}
    </section>
  );
}

import type { Locale } from '@webpob/core';
import { uiText } from '@webpob/i18n';

export interface Poe2TimelessScatterPoint {
  seed: number;
  dpsDeltaPct: number;
  ehpDeltaPct: number;
  totalScore: number;
}

export interface Poe2TimelessScatterChartProps {
  rows: ReadonlyArray<{
    seed: number;
    totalScore: number;
    impact?: {
      dpsDeltaPct: number;
      ehpDeltaPct: number;
    };
  }>;
  activeSeed: number | null;
  pickedSeeds: ReadonlySet<number>;
  locale: Locale;
  onSelectSeed: (seed: number) => void;
}

const plot = { left: 66, right: 500, top: 48, bottom: 211 };
const gridSteps = [0, 0.25, 0.5, 0.75, 1];
const colors = {
  gain: 'var(--color-emerald-300)',
  trade: 'var(--color-sky-300)',
  loss: 'var(--color-rose-300)',
  picked: 'var(--gold)',
  active: '#f5d08a',
};

function makeAxis(points: readonly Poe2TimelessScatterPoint[], key: 'ehpDeltaPct' | 'dpsDeltaPct') {
  let min = Infinity;
  let max = -Infinity;
  for (const point of points) {
    min = Math.min(min, point[key]);
    max = Math.max(max, point[key]);
  }
  // Normalize before measuring the range so subtracting opposite finite extremes stays finite.
  const magnitude = Math.max(1, Math.abs(min), Math.abs(max));
  min /= magnitude;
  max /= magnitude;
  if (min === max) {
    const expansion = Math.max(1 / magnitude, Number.EPSILON);
    min -= expansion;
    max += expansion;
  }
  const span = max - min;
  if (min > 0 && min <= span * 0.15) min = 0;
  if (max < 0 && -max <= span * 0.15) max = 0;
  const padding = (max - min) * 0.08;
  min -= padding;
  max += padding;

  return {
    containsZero: min <= 0 && max >= 0,
    position: (value: number) => (value / magnitude - min) / (max - min),
    tick: (step: number) => Math.max(-Number.MAX_VALUE, Math.min(Number.MAX_VALUE, (min + step * (max - min)) * magnitude)),
  };
}

function percent(value: number, signed = false): string {
  const abs = Math.abs(value);
  const digits = abs >= 1 ? 1 : 2;
  const number = abs > 9999 || (abs > 0 && abs < 0.01) ? abs.toExponential(1) : Number(abs.toFixed(digits)).toString();
  return `${value < 0 ? '−' : signed && value > 0 ? '+' : ''}${number}%`;
}

interface PositionedPoint extends Poe2TimelessScatterPoint {
  x: number;
  y: number;
}

interface SeedLabel {
  x: number;
  y: number;
  width: number;
  text: string;
  seed: number;
}

function placeSeedLabels(points: readonly PositionedPoint[], activeSeed: number | null, pickedSeeds: ReadonlySet<number>): SeedLabel[] {
  const bySeed = new Map(points.map(point => [point.seed, point]));
  let highestDps = points[0]!;
  let highestEhp = points[0]!;
  for (const point of points) {
    if (point.dpsDeltaPct > highestDps.dpsDeltaPct) highestDps = point;
    if (point.ehpDeltaPct > highestEhp.ehpDeltaPct) highestEhp = point;
  }
  const priority = new Set([activeSeed, highestDps.seed, highestEhp.seed, ...pickedSeeds]);
  const labels: SeedLabel[] = [];
  for (const seed of priority) {
    const point = seed === null ? undefined : bySeed.get(seed);
    if (!point) continue;
    const text = `#${point.seed}`;
    const width = text.length * 7;
    const positions: Array<[number, number]> = [
      [point.x + 11, point.y - 6],
      [point.x - width - 10, point.y - 6],
      [point.x - width / 2, point.y - 21],
      [point.x - width / 2, point.y + 10],
    ];
    for (const [x, y] of positions) {
      if (x < plot.left || x + width > plot.right || y < plot.top || y + 12 > plot.bottom) continue;
      if (labels.some(label => x < label.x + label.width + 3 && x + width + 3 > label.x
        && y < label.y + 14 && y + 14 > label.y)) continue;
      labels.push({ x, y, width, text, seed: point.seed });
      break;
    }
  }
  return labels;
}

export function Poe2TimelessScatterChart({ rows, activeSeed, pickedSeeds, locale, onSelectSeed }: Poe2TimelessScatterChartProps) {
  const points = rows.flatMap(({ seed, totalScore, impact }) =>
    impact && Number.isFinite(impact.dpsDeltaPct) && Number.isFinite(impact.ehpDeltaPct)
      ? [{ seed, totalScore, ...impact }]
      : []);
  if (!points.length) {
    return (
      <div className="pob-panel min-w-0 p-3 text-sm text-[var(--muted)]" data-testid="poe2-timeless-scatter-empty">
        {uiText(locale,
          '暂无可绘制的影响数据。可切换到列表，或确认构筑有可用的主动技能且范围内有已分配的核心天赋。',
          'No impact estimates to plot. Switch to List view or check that your build has an active skill and allocated notables in radius.',
          '暫無可繪製的影響資料。可切換到列表，或確認構築有可用的主動技能且範圍內有已配置的核心天賦。')}
      </div>
    );
  }

  const ehp = makeAxis(points, 'ehpDeltaPct');
  const dps = makeAxis(points, 'dpsDeltaPct');
  const width = plot.right - plot.left;
  const height = plot.bottom - plot.top;
  const originX = plot.left + ehp.position(0) * width;
  const originY = plot.bottom - dps.position(0) * height;
  const positioned = points.map(point => ({
    ...point,
    x: plot.left + ehp.position(point.ehpDeltaPct) * width,
    y: plot.bottom - dps.position(point.dpsDeltaPct) * height,
  }));
  const labels = placeSeedLabels(positioned, activeSeed, pickedSeeds);
  const ehpLabel = uiText(locale, '预估生存变化', 'Est. EHP change', '預估生存變化');
  const dpsLabel = uiText(locale, '预估秒伤变化', 'Est. DPS change', '預估秒傷變化');
  const legend = [
    { x: 225, color: colors.gain, label: uiText(locale, '双增', '+DPS & +EHP', '雙增') },
    { x: 337, color: colors.trade, label: uiText(locale, '取舍', 'Trade-off', '取捨') },
    { x: 433, color: colors.picked, label: uiText(locale, '已收藏', 'Picked', '已收藏') },
  ];

  return (
    <svg role="group" aria-label={`${dpsLabel} × ${ehpLabel}`} viewBox="0 0 520 260"
      data-testid="poe2-timeless-scatter-chart"
      className="pob-panel block h-auto w-full min-w-0 max-w-full bg-[var(--field)] tabular-nums">
      <rect x={plot.left} y={plot.top} width={width} height={height} rx={4} fill="var(--paper)" />
      <g fill="var(--muted)" fontSize={12}>
        {legend.map(({ x, color, label }) => (
          <g key={label} transform={`translate(${x} 18)`}>
            <circle r={4} fill={color} />
            <text x={9} y={4}>{label}</text>
          </g>
        ))}
        {gridSteps.map(step => {
          const x = plot.left + step * width;
          const y = plot.bottom - step * height;
          return (
            <g key={step}>
              <path d={`M ${x} ${plot.top} V ${plot.bottom} M ${plot.left} ${y} H ${plot.right}`} stroke="var(--line)" />
              <text x={x} y={plot.bottom + 16} textAnchor="middle">{percent(ehp.tick(step))}</text>
              <text x={plot.left - 7} y={y + 4} textAnchor="end">{percent(dps.tick(step))}</text>
            </g>
          );
        })}
        <text x={(plot.left + plot.right) / 2} y={249} textAnchor="middle">{ehpLabel}</text>
        <text transform={`translate(17 ${(plot.top + plot.bottom) / 2}) rotate(-90)`} textAnchor="middle">{dpsLabel}</text>
      </g>
      <g stroke="var(--gold)" strokeDasharray="4 4" opacity={0.65}>
        {ehp.containsZero && <line x1={originX} y1={plot.top} x2={originX} y2={plot.bottom} />}
        {dps.containsZero && <line x1={plot.left} y1={originY} x2={plot.right} y2={originY} />}
      </g>
      <g fontSize={11} fontWeight={600}>
        {points.some(point => point.dpsDeltaPct > 0 && point.ehpDeltaPct > 0) && (
          <text x={plot.right - 5} y={plot.top - 6} fill={colors.gain} textAnchor="end">
            {uiText(locale, '+秒伤 +生存', '+DPS +EHP', '+秒傷 +生存')}
          </text>
        )}
        {points.some(point => point.dpsDeltaPct < 0 && point.ehpDeltaPct > 0) && (
          <text x={plot.right - 5} y={249} fill={colors.loss} textAnchor="end">
            {uiText(locale, '−秒伤 +生存', '−DPS +EHP', '−秒傷 +生存')}
          </text>
        )}
        {ehp.containsZero && dps.containsZero && (
          <text x={originX + (originX > plot.right - 90 ? -8 : 8)}
            y={originY + (originY < plot.top + 18 ? 15 : -6)}
            textAnchor={originX > plot.right - 90 ? 'end' : 'start'} fill="var(--lit)" stroke="var(--paper)"
            strokeWidth={3} paintOrder="stroke">
            {uiText(locale, '当前构筑', 'Current build', '目前構築')} (0%)
          </text>
        )}
      </g>
      {positioned.map(point => {
        const active = point.seed === activeSeed;
        const picked = pickedSeeds.has(point.seed);
        const gain = point.dpsDeltaPct > 0 && point.ehpDeltaPct > 0;
        const loss = point.dpsDeltaPct < 0 && point.ehpDeltaPct < 0;
        const fill = picked ? colors.picked : gain ? colors.gain : loss ? colors.loss : colors.trade;
        const select = () => onSelectSeed(point.seed);
        const seed = uiText(locale, `种子 #${point.seed}`, `Seed #${point.seed}`, `種子 #${point.seed}`);
        const description = `${seed}, ${dpsLabel} ${percent(point.dpsDeltaPct, true)}, ${ehpLabel} ${percent(point.ehpDeltaPct, true)}${picked ? `, ${legend[2]!.label}` : ''}`;
        return (
          <g key={point.seed} transform={`translate(${point.x} ${point.y})`} role="button" tabIndex={0}
            aria-label={description} aria-pressed={active} data-picked={picked}
            className="group cursor-pointer outline-none"
            data-testid={`poe2-timeless-scatter-dot-${point.seed}`}
            onClick={select} onMouseEnter={select}
            onKeyDown={event => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                select();
              }
            }}
          >
            <title>{description}</title>
            <circle r={9} fill="transparent" />
            {active && (
              <circle r={9} fill="none" stroke={colors.active} strokeWidth={1.5} className="motion-safe:animate-pulse" />
            )}
            <circle r={8} fill="none" stroke="var(--lit)" className="opacity-0 group-focus-visible:opacity-100" />
            <circle r={active || picked ? 5 : 3.5} fill={fill} stroke="var(--paper)" strokeWidth={1} />
          </g>
        );
      })}
      <g aria-hidden="true" pointerEvents="none" stroke="var(--paper)" strokeWidth={3} paintOrder="stroke" fontSize={11}>
        {labels.map(label => (
          <text key={label.seed} x={label.x} y={label.y + 10} fill={label.seed === activeSeed ? colors.active : 'var(--ink)'}>
            {label.text}
          </text>
        ))}
      </g>
    </svg>
  );
}

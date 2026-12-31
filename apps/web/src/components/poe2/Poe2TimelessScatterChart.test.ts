import { isValidElement, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Locale } from '@webpob/core';
import { Poe2TimelessScatterChart, type Poe2TimelessScatterChartProps } from './Poe2TimelessScatterChart';

const rows = [
  { seed: 1111, totalScore: 6, impact: { ehpDeltaPct: 2, dpsDeltaPct: 20 } },
  { seed: 2222, totalScore: 2, impact: { ehpDeltaPct: 10, dpsDeltaPct: -4 } },
  { seed: 3333, totalScore: 8, impact: { ehpDeltaPct: -5, dpsDeltaPct: 2 } },
  { seed: 4444, totalScore: 1, impact: { ehpDeltaPct: 1, dpsDeltaPct: 4 } },
  { seed: 5555, totalScore: 9 },
  { seed: 6666, totalScore: 9, impact: { ehpDeltaPct: NaN, dpsDeltaPct: 1 } },
  { seed: 7777, totalScore: 9, impact: { ehpDeltaPct: 1, dpsDeltaPct: Infinity } },
];

type DotEvent = Pick<KeyboardEvent<SVGGElement>, 'key' | 'preventDefault'>;
interface Props {
  children?: ReactNode;
  'data-testid'?: string;
  tabIndex?: number;
  onClick?: () => void;
  onMouseEnter?: () => void;
  onKeyDown?: (event: DotEvent) => void;
}

function elements(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  return isValidElement<Props>(node) ? [node, ...elements(node.props.children)] : [];
}

function render(overrides: Partial<Poe2TimelessScatterChartProps> = {}) {
  const onSelectSeed = vi.fn();
  const tree = Poe2TimelessScatterChart({
    rows, locale: 'en', activeSeed: 3333, pickedSeeds: new Set([4444]), onSelectSeed, ...overrides,
  });
  const nodes = elements(tree);
  return {
    html: renderToStaticMarkup(tree), onSelectSeed,
    dots: nodes.filter(node => node.props['data-testid']?.startsWith('poe2-timeless-scatter-dot-')),
    dot: (seed: number) => nodes.find(node => node.props['data-testid'] === `poe2-timeless-scatter-dot-${seed}`)!,
  };
}

describe('PoE 2 Timeless DPS × EHP scatter chart', () => {
  it('plots only finite impacts, annotates the relative axes, and labels active, picked and extreme seeds', () => {
    const view = render();
    expect(view.dots).toHaveLength(4);
    expect(view.html).toContain('data-testid="poe2-timeless-scatter-chart"');
    expect(view.html).toContain('viewBox="0 0 520 260"');
    expect(view.html).toContain('stroke-dasharray="4 4"');
    expect(view.html).toContain('Current build (0%)');
    expect(view.html).toContain('+DPS +EHP');
    expect(view.html).toContain('−DPS +EHP');
    for (const { seed } of rows.slice(0, 4)) expect(view.html).toContain(`>#${seed}</text>`);
    expect(view.html).not.toMatch(/NaN|Infinity|violet-/);
    expect(view.dot(3333).props).toMatchObject({ role: 'button', tabIndex: 0, 'aria-pressed': true, 'data-picked': false });
    expect(view.dot(4444).props).toMatchObject({ 'aria-pressed': false, 'data-picked': true });
    expect(renderToStaticMarkup(view.dot(3333))).toContain('stroke="#f5d08a"');
    expect(renderToStaticMarkup(view.dot(4444))).toContain('fill="var(--gold)"');
    expect(renderToStaticMarkup(view.dot(4444))).toContain('Picked');
  });

  it('selects the seed by click, hover, Enter, and Space', () => {
    const { dot, onSelectSeed } = render();
    dot(1111).props.onClick!();
    dot(2222).props.onMouseEnter!();
    const preventDefault = vi.fn();
    dot(3333).props.onKeyDown!({ key: 'Enter', preventDefault });
    dot(4444).props.onKeyDown!({ key: ' ', preventDefault });
    dot(4444).props.onKeyDown!({ key: 'Escape', preventDefault });
    expect(onSelectSeed.mock.calls).toEqual([[1111], [2222], [3333], [4444]]);
    expect(preventDefault).toHaveBeenCalledTimes(2);
  });

  it('expands equal axes, keeps every seed keyboard selectable, and limits overlapping labels', () => {
    const identical = Array.from({ length: 12 }, (_, i) => ({
      seed: i, totalScore: i, impact: { ehpDeltaPct: 0, dpsDeltaPct: 0 },
    }));
    const view = render({ rows: identical, pickedSeeds: new Set(identical.map(point => point.seed)), activeSeed: 11 });
    expect(view.dots).toHaveLength(12);
    expect(view.dots.every(dot => dot.props.tabIndex === 0)).toBe(true);
    const positions = new Set(view.dots.map(dot => renderToStaticMarkup(dot).match(/transform="([^"]+)"/)?.[1]));
    expect(positions.size).toBe(1);
    expect([...positions][0]).toMatch(/^translate\([\d.]+ [\d.]+\)$/);
    expect(view.html).toContain('>#11</text>');
    expect(view.html.match(/>#\d+<\/text>/g)!.length).toBeLessThan(12);
    expect(view.html).toContain('Current build (0%)');
    expect(view.html).not.toMatch(/NaN|Infinity/);
  });

  it('handles extreme finite impacts without emitting non-finite coordinates', () => {
    const { html, dots } = render({ rows: [
      { seed: 1, totalScore: 1, impact: { ehpDeltaPct: -Number.MAX_VALUE, dpsDeltaPct: Number.MAX_VALUE } },
      { seed: 2, totalScore: 2, impact: { ehpDeltaPct: Number.MAX_VALUE, dpsDeltaPct: Number.MAX_VALUE } },
    ] });
    expect(dots).toHaveLength(2);
    expect(html).not.toMatch(/NaN|Infinity/);
    expect(html).not.toContain('Current build (0%)');
  });

  it.each([
    ['en', 'Est. DPS change', 'Est. EHP change', 'Current build', 'Switch to List view'],
    ['zh-CN', '预估秒伤变化', '预估生存变化', '当前构筑', '切换到列表'],
    ['zh-TW', '預估秒傷變化', '預估生存變化', '目前構築', '切換到列表'],
  ] as const)('localizes the axes, origin and missing-impact fallback in %s', (locale: Locale, dps, ehp, origin, hint) => {
    const view = render({ locale });
    for (const label of [dps, ehp, origin]) expect(view.html).toContain(label);
    const empty = render({ locale, rows: rows.slice(4) });
    expect(empty.html).toContain('data-testid="poe2-timeless-scatter-empty"');
    expect(empty.html).toContain(hint);
    expect(empty.dots).toHaveLength(0);
  });
});

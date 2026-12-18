import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build, CalcOutput, GameId, Locale } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { t } from '@webpob/i18n';
import { createEmptyCalcOutput } from '../utils/emptyCalcOutput';
import { SidebarStats } from './SidebarStats';

const store = vi.hoisted(() => ({
  locale: 'en' as Locale,
  build: undefined as unknown as Build,
  calc: undefined as unknown as CalcOutput,
  calcReady: true,
  dataLoading: false,
  treeRevision: 0,
}));
const inspect = vi.hoisted(() => vi.fn());
vi.mock('../store/useWebPobStore', () => ({ useWebPobStore: () => store }));
vi.mock('./BuildInspector', () => ({ useBuildInspector: () => inspect }));
vi.mock('@webpob/calc/diagnostics', () => ({ analyzeBuildDiagnostics: () => [] }));

type Element = ReactElement<Record<string, unknown>>;

// Expand the sidebar's stat rows so callbacks are exercised on their rendered
// label buttons, using the same server-render probe as other UI tests.
function elements(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  if (typeof node.type === 'function') {
    return elements((node.type as (props: Record<string, unknown>) => ReactNode)(node.props));
  }
  return [node, ...elements(node.props.children as ReactNode)];
}

function render() {
  let view: ReactNode;
  function Probe() {
    view = SidebarStats();
    return view;
  }
  const html = renderToStaticMarkup(createElement(Probe));
  return { html, nodes: elements(view) };
}

function setup(game: GameId, locale: Locale) {
  store.locale = locale;
  store.build = createEmptyBuild(game);
  store.calc = createEmptyCalcOutput(store.build);
  Object.assign(store.calc.offence, {
    showAverage: true, totalDps: 12345,
    mainSkillName: { en: 'Charged Slash', zh: '充能挥砍', zhTw: '充能斬' },
    mainSkillLevel: 20, mainSkillQuality: 20,
  });
}

beforeEach(() => {
  setup('poe2', 'en');
  inspect.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

const locales = [
  ['zh-CN', '平均伤害', '平均伤害', '点击查看构成明细'],
  ['zh-TW', '平均傷害', '平均傷害', '點擊查看構成明細'],
  ['en', 'Average Damage', 'Avg', 'Click to inspect breakdown'],
] as const;

describe.each(['poe1', 'poe2'] as const)('SidebarStats (%s)', game => {
  it.each(locales)('shows the average metric and inline Defence inspectors in %s', (locale, averageLabel, _copyLabel, title) => {
    setup(game, locale);
    const { html, nodes } = render();
    expect(html).toContain(averageLabel);
    expect(html).not.toContain(t(locale, 'sidebar.totalDps'));
    expect(html).not.toContain('<select');
    const primary = nodes.find(node => node.type === 'button' && node.props.children === averageLabel)!;
    expect(primary.props.title).toBe(title);
    (primary.props.onClick as () => void)();
    expect(inspect).toHaveBeenLastCalledWith('dps');

    const panels = nodes.filter(node => typeof node.props.className === 'string' && node.props.className.includes('pob-panel'));
    const defencePanel = panels.find(panel => renderToStaticMarkup(panel).includes(t(locale, 'sidebar.defence')))!;
    expect(defencePanel).toBeDefined();
    expect(panels.indexOf(defencePanel)).toBe(2);
    const defenceNodes = elements(defencePanel);
    for (const metric of ['life', 'energyShield', 'mana', 'ehp'] as const) {
      const id = `sidebar-inspect-${metric}`;
      const matches = nodes.filter(node => node.props['data-testid'] === id);
      expect(matches).toHaveLength(1);
      const button = matches[0]!;
      expect(button.type).toBe('button');
      expect(button.props.title).toBe(title);
      expect(button.props.className).toContain('hover:text-amber-200 cursor-pointer text-left transition-colors');
      expect(defenceNodes.some(node => node.props['data-testid'] === id)).toBe(true);
      expect(renderToStaticMarkup(button)).toContain(t(locale, `sidebar.${metric}`));
      (button.props.onClick as () => void)();
      expect(inspect).toHaveBeenLastCalledWith(metric);
    }
    expect(inspect).toHaveBeenCalledTimes(5);
  });

  it.each(locales)('copies the matching metric label in %s', async (locale, averageLabel, copyLabel) => {
    setup(game, locale);
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    vi.stubGlobal('window', { setTimeout: vi.fn() });
    for (const showAverage of [true, false]) {
      store.calc.offence.showAverage = showAverage;
      const { html, nodes } = render();
      expect(html).toContain(showAverage ? averageLabel : t(locale, 'sidebar.totalDps'));
      const copyButton = nodes.find(node => node.type === 'button' && renderToStaticMarkup(node).includes(
        locale === 'en' ? 'Copy Stats' : locale === 'zh-CN' ? '复制战绩' : '複製戰績',
      ))!;
      (copyButton.props.onClick as () => void)();
      await Promise.resolve();
      expect(writeText).toHaveBeenLastCalledWith(expect.stringContaining(`12,345 ${showAverage ? copyLabel : 'DPS'} |`));
    }
  });

  it('localizes Ward, PDR, Full DPS, and Trigger Rate cleanly in zh-CN, zh-TW, and en', () => {
    const cases = [
      { locale: 'zh-CN' as const, ward: '结界', pdr: '物减', fullDps: '全技能总 DPS', trigger: '触发频率', forbidden: ['(Ward)', 'PDR', '(Full DPS)', '(CoC)'] },
      { locale: 'zh-TW' as const, ward: '結界', pdr: '物減', fullDps: '全技能總 DPS', trigger: '觸發頻率', forbidden: ['(Ward)', 'PDR', '(Full DPS)', '(CoC)'] },
      { locale: 'en' as const, ward: 'Ward', pdr: 'PDR', fullDps: 'Full DPS', trigger: 'Trigger Rate (CoC)', forbidden: ['结界', '物减'] },
    ];
    for (const c of cases) {
      setup(game, c.locale);
      store.calc.offence.fullDps = 25000;
      store.calc.offence.triggerRate = 6.5;
      store.calc.defence.ward = 1200;
      store.calc.defence.physDamageReduction = 42;
      const { html } = render();
      expect(html).toContain(c.ward);
      expect(html).toContain(`42% ${c.pdr}`);
      expect(html).toContain(c.fullDps);
      expect(html).toContain(c.trigger);
      for (const bad of c.forbidden) {
        expect(html).not.toContain(bad);
      }
    }
  });
});

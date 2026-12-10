import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Build, CalcOutput, Locale } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { calculateBuild } from '@webpob/calc';
import { SidebarStats } from '../components/SidebarStats';
import { CalcsTab } from '../components/CalcsTab';

const state = vi.hoisted(() => ({
  locale: 'en' as Locale,
  build: undefined as unknown as Build,
  calc: undefined as unknown as CalcOutput,
  calcReady: true,
  dataLoading: false,
  treeRevision: 0,
  setActiveTab: vi.fn(),
}));
vi.mock('../store/useWebPobStore', () => ({ useWebPobStore: () => state }));
vi.mock('@webpob/calc/diagnostics', () => ({ analyzeBuildDiagnostics: () => [] }));

function row(html: string, id: string) {
  const match = html.match(new RegExp(`<div data-testid="${id}"[^>]*>[\\s\\S]*?</div>`));
  expect(match, id).not.toBeNull();
  return match![0];
}

describe('ES recovery display', () => {
  for (const game of ['poe1', 'poe2'] as const) {
    it.each(['en', 'zh-CN', 'zh-TW'] as const)(`${game} renders localized recovery rows in %s`, locale => {
      state.locale = locale;
      state.build = createEmptyBuild(game);
      state.calc = calculateBuild(state.build);
      Object.assign(state.calc.defence, { energyShield: 1200, esRegen: 42, esRecharge: 150, esRechargeDelay: 3.2, esLeechRate: 24 });
      const labels = locale === 'en'
        ? ['ES Regen', 'ES Recharge', 'ES Leech Rate', 'Life Recharge']
        : locale === 'zh-CN'
          ? ['护盾每秒再生', '护盾充能速率', '护盾偷取速率', '生命充能速率']
          : ['護盾每秒再生', '護盾充能速率', '護盾偷取速率', '生命充能速率'];
      let sidebar = renderToStaticMarkup(createElement(SidebarStats));
      const regen = row(sidebar, 'sidebar-es-regen-row');
      expect(regen).toContain(labels[0]);
      expect(regen).toContain('+42 /s');
      const recharge = row(sidebar, 'sidebar-es-recharge-row');
      expect(recharge).toContain(labels[1]);
      expect(recharge).toContain('+150 /s');
      expect(recharge).toContain('(3.2s)');
      expect(sidebar).not.toContain('sidebar-life-recharge-row');
      const calcs = renderToStaticMarkup(createElement(CalcsTab));
      const summary = row(calcs, 'calcs-es-recovery-summary');
      for (const label of labels.slice(0, 3)) expect(summary).toContain(label);
      expect(summary.match(/<button /g)).toHaveLength(3);
      if (locale !== 'en') {
        for (const html of [regen, recharge, summary]) expect(html).not.toMatch(/ES Regen|ES Recharge|ES Leech|Energy Shield|Recharge starts/);
      }
      Object.assign(state.calc.defence, { esRecharge: 0, lifeRecharge: 350 });
      sidebar = renderToStaticMarkup(createElement(SidebarStats));
      const life = row(sidebar, 'sidebar-life-recharge-row');
      expect(life).toContain(labels[3]);
      expect(life).toContain('+350 /s');
      expect(life).toContain('(3.2s)');
      expect(sidebar).not.toContain('sidebar-es-recharge-row');
      state.calc.defence.esRegen = -12;
      expect(row(renderToStaticMarkup(createElement(SidebarStats)), 'sidebar-es-regen-row')).toContain('-12 /s');
      state.calc.defence.esRegen = 0;
      expect(renderToStaticMarkup(createElement(SidebarStats))).not.toContain('sidebar-es-regen-row');
    });
  }
});

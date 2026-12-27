import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmptyBuild } from '@webpob/data';
import { t } from '@webpob/i18n';
import { LabsModal } from '../components/LabsModal';
import { TreeSpecCompareDrawer, TreeSpecCompareStats } from '../components/TreeSpecCompareDrawer';
import { TreeSpecManagerModal } from '../components/TreeSpecManagerModal';
import { useWebPobStore as store } from '../store/useWebPobStore';
import { createEmptyCalcOutput } from './emptyCalcOutput';
import { computeTreeSpecNodeDiff, diffCalcOutputs } from './treeSpecCompare';

// Zustand normally uses its initial snapshot on the server. Render the selected locale instead.
vi.mock('../store/useWebPobStore', async original => {
  const actual = await original<typeof import('../store/useWebPobStore')>();
  return { useWebPobStore: Object.assign(() => actual.useWebPobStore.getState(), actual.useWebPobStore) };
});

afterEach(() => {
  vi.unstubAllGlobals();
  store.setState(store.getInitialState(), true);
});

describe('graduated passive tree comparison', () => {
  it('enables tree management in the default store without a TopBar Beta badge', async () => {
    vi.stubGlobal('__APP_VERSION__', '0.9.86');
    vi.stubGlobal('__GIT_SHA__', '0000000');
    vi.stubGlobal('__BUILT_AT__', '2026-12-27T00:00:00Z');
    const { TopBar } = await import('../components/TopBar');
    expect(store.getState().experiments['tree-compare']).toBe(true);
    expect(renderToStaticMarkup(createElement(TopBar))).not.toContain('active-experiments-badge');
  });

  describe.each(['poe1', 'poe2'] as const)('%s', game => {
    it.each(['en', 'zh-CN', 'zh-TW'] as const)('localizes management and stat changes in %s', locale => {
      const build = createEmptyBuild(game);
      const baseline = {
        ...build.tree,
        title: 'Spec 2',
        allocatedNodeIds: [...build.tree.allocatedNodeIds, 123],
        weaponSet3NodeIds: game === 'poe2' ? [123] : [],
      };
      build.treeSpecs = [build.tree, baseline];
      store.setState({ locale, build });
      const onClose = vi.fn();
      const labs = renderToStaticMarkup(createElement(LabsModal, { onClose }));
      const manager = renderToStaticMarkup(createElement(TreeSpecManagerModal, {
        onClose, onCompare: vi.fn(), beforeStructureChange: vi.fn(),
      }));
      const calc = createEmptyCalcOutput(build);
      Object.assign(calc.offence, {
        totalDps: 100, hitDps: 80, averageHit: 40, critChance: 5, critMultiplier: 160, hitChance: 99,
      });
      Object.assign(calc.defence, {
        effectiveHitPool: 100, life: 90, energyShield: 10, manaUnreserved: 20, mana: 30,
        spirit: 120, spiritUnreserved: 40, armour: 50, evasion: 10, blockChance: 5,
        spellBlockChance: 5, spellSuppressionChance: 5, fireResist: 1, coldResist: 1,
        lightningResist: 1, chaosResist: 1, str: 10, dex: 10, int: 10,
      });
      const drawer = renderToStaticMarkup(createElement(TreeSpecCompareDrawer, {
        build, baseline, calc, locale, treeRevision: 0, open: true,
        diff: computeTreeSpecNodeDiff(build.tree, baseline),
        onClose, onCollapse: vi.fn(), onSwitch: vi.fn(),
      }));
      // Server rendering skips the worker effect, so render the completed rows separately.
      const rows = diffCalcOutputs(calc, createEmptyCalcOutput(build), game);
      const stats = renderToStaticMarkup(createElement(TreeSpecCompareStats, { rows, locale }));
      const html = labs + manager + drawer + stats;
      expect(labs).not.toContain('>' + t(locale, 'craft.experimentalTag') + '</span>');
      expect(labs).toContain('aria-checked="true"');
      expect(stats.match(/<section>/g)).toHaveLength(4);
      for (const { id } of rows) expect(stats).not.toContain('>' + id + '<');
      if (locale === 'en') {
        expect(html).not.toMatch(/\p{Script=Han}/u);
        expect(labs).toContain('Graduated · Default On');
        expect(manager).toContain('Clone Current');
        expect(drawer).toContain('Respec: 1 pts');
        expect(stats).toContain(game === 'poe1' ? 'Spell Suppression' : 'Unreserved Spirit');
      } else if (locale === 'zh-CN') {
        expect(labs).toContain('已转正 · 默认开启');
        expect(manager).toContain('复制当前方案');
        expect(drawer).toContain('需洗点 1 点');
        expect(stats).toContain(game === 'poe1' ? '法术压制率' : '未保留精魂');
      } else {
        expect(html).not.toMatch(/伤害|护盾|护甲|闪避|格挡|压制|闪电|攻击|防御|属性|关闭|对比|复制|删除|重命名|实验|默认|开启|天赋|武器组|洗点/);
        expect(labs).toContain('已轉正 · 預設開啟');
        expect(labs).toContain('複製體驗連結');
        expect(labs).toContain('重設全部實驗功能');
        expect(manager).toContain('管理天賦方案');
        expect(manager).toContain('複製目前方案');
        expect(manager).toContain('重新命名');
        expect(manager).toContain('aria-label="關閉"');
        expect(drawer).toContain('方案屬性對比');
        expect(drawer).toContain('需洗點 1 點');
        expect(drawer).toContain('切回基準盤');
        expect(drawer).toContain('正在計算基準方案…');
        if (game === 'poe2') expect(drawer).toContain('武器組 III 變更');
        expect(stats).toContain(game === 'poe1' ? '法術壓制率' : '未保留精魂');
        for (const label of ['攻擊', '防禦', '抗性', '屬性', '綜合傷害 / 秒', '能量護盾', '閃電抗性', '個百分點'])
          expect(stats).toContain(label);
      }
    });
  });
});

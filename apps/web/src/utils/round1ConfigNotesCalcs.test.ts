import { createElement, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { LabsModal } from '../components/LabsModal';
import { createEmptyBuild, hydrateCompactTree, registerTreeData } from '@webpob/data';
import { calculateBuild, runCalcSetup } from '@webpob/calc';
import { levelingTemplate, notesClassLabel } from '../components/NotesTab';
import { CalcsTab } from '../components/CalcsTab';
import { ConfigTab } from '../components/ConfigTab';
import { analyzeConfigRelevance, configOptions, matchesConfigSearchQuery } from './configRelevance';

const state = vi.hoisted(() => ({ query: '', store: {} }));
vi.mock('../store/useWebPobStore', () => ({ useWebPobStore: () => state.store }));
vi.mock('react', async importOriginal => {
  const react = await importOriginal<typeof import('react')>();
  return { ...react, useState: (initial: unknown) => react.useState(initial === '' ? state.query : initial) };
});

afterEach(() => { state.query = ''; vi.unstubAllGlobals(); });

describe('Localized configuration and notes', () => {
  it.each(['en', 'zh-CN', 'zh-TW'] as const)('separates campaign objectives in %s', locale => {
    const first = levelingTemplate('poe1', locale);
    const second = levelingTemplate('poe2', locale);
    expect(first.match(/-30%/g)).toHaveLength(2);
    expect(first.match(/\^3/g)).toHaveLength(10);
    expect(first).toMatch(/Four Labyrinths|四大升华迷宫|四大昇華迷宮/);
    expect(second).not.toMatch(/Watchstone|Zana|labyrinth|迷宫|迷宮|守望石|扎娜|札娜/i);
    expect(second).toMatch(/Interlude|间章|幕間/);
    expect(second).toMatch(/Sekhemas|丝克玛|絲克瑪/);
    expect(second).toMatch(/Trials of Chaos|混沌试炼|混沌試煉/);
    expect(second).toMatch(/-60%.*-50%/);
    expect(notesClassLabel({ game: 'poe2', classId: 'UnknownClassId', ascendancyId: 'MissingAsc' }, locale))
      .toBe({ en: 'Unknown Class', 'zh-CN': '未知职业', 'zh-TW': '未知職業' }[locale]);
  });

  it.each([
    ['en', 'Graduated · Default On'],
    ['zh-CN', '已转正 · 默认开启'],
    ['zh-TW', '已轉正 · 預設開啟'],
  ] as const)('shows the graduated tree comparison badge in %s', (locale, badge) => {
    state.store = { locale, experiments: { 'tree-compare': true } };
    const html = renderToStaticMarkup(createElement(LabsModal, { onClose: vi.fn() }));
    expect(html).toContain('>' + badge + '</span>');
  });

  it('explains and indexes Exposure with and without Mastermind of Discord', () => {
    registerTreeData(hydrateCompactTree(JSON.parse(readFileSync(new URL('../../public/data/poe1-tree-3_30.json', import.meta.url), 'utf8'))));
    const build = createEmptyBuild('poe1');
    build.tree.treeVersion = '3_30';
    build.classId = 'Witch';
    build.ascendancyId = 'Elementalist';
    build.config.enemyFireExposure = build.config.enemyColdExposure = build.config.enemyLightningExposure = true;
    for (const allocated of [false, true]) {
      build.tree.allocatedNodeIds = allocated ? [61259] : [];
      const { db } = runCalcSetup(build);
      const { byId } = analyzeConfigRelevance(build, null, { relevantOnly: false });
      for (const element of ['Fire', 'Cold', 'Lightning'] as const) {
        const source = db.calcStat(`Enemy${element}Resist`).sources.find(s => s.source === `${element} Exposure`);
        expect(source?.value).toBe(allocated ? -35 : -10);
        const ctrl = byId[`enemy${element}Exposure`]!;
        expect(ctrl.labelEn).toContain('base -10%, -35% with Mastermind of Discord');
        expect(ctrl.labelZhCn).toContain('基础 -10%（点出混沌天才升华 -35%）');
        expect(ctrl.labelZhTw).toContain('基礎 -10%（點出混沌天才昇華 -35%）');
        for (const [locale, label] of [['en', ctrl.labelEn], ['zh-CN', ctrl.labelZhCn], ['zh-TW', ctrl.labelZhTw]] as const) {
          state.query = label;
          state.store = { build, locale, calc: null };
          expect(renderToStaticMarkup(createElement(ConfigTab))).toContain(label);
        }
      }
    }
  });

  it.each([['完美海军军官', 'spectre'], ['幻化守卫', 'ag']])('counts the panel for %s', (query, id) => {
    const build = createEmptyBuild('poe1');
    state.query = query;
    state.store = { build, locale: 'zh-CN', calc: calculateBuild(build) };
    const html = renderToStaticMarkup(createElement(ConfigTab));
    expect(html).toContain(`config-${id}-buffs-panel`);
    expect(html).not.toContain('config-empty-state');
    expect(html).toContain('显示 1 /');
  });

  it.each(['poe1', 'poe2'] as const)('indexes localized controls and dropdown options in %s', game => {
    const build = createEmptyBuild(game);
    const { byId } = analyzeConfigRelevance(build, null, { relevantOnly: false });
    const check = (key: string, query: string) => {
      const control = byId[key]!;
      expect(matchesConfigSearchQuery([control.labelEn, control.labelZhCn, control.labelZhTw, ...control.keywords], query), query).toBe(true);
    };
    for (const [id, options] of Object.entries(configOptions)) {
      if (byId[id]) for (const [, ...labels] of options) for (const label of labels) check(id, label);
    }
    check('enemyLightningResist', 'Ltng. Res %');
    check('playerChilled', '配合冬织');
    check('playerChilled', 'Self–Chill／Winterweave');
    check('enemyChilled', 'Enemy is Chilled');
    check('buffAdrenaline', 'Adrenaline +100% Dmg +25% Speed +10% PDR');
    expect(byId.conditionLowLife).toMatchObject({ labelEn: 'On Low Life', labelZhCn: '处于低血状态', labelZhTw: '處於低血狀態' });
    for (const element of ['Fire', 'Cold', 'Lightning']) {
      const ctrl = byId[`enemy${element}Exposure`]!;
      for (const label of [ctrl.labelEn, ctrl.labelZhCn, ctrl.labelZhTw]) {
        expect(label).toMatch(game === 'poe1' ? /-10%.*-35%/ : /-20%/);
      }
    }
    if (game === 'poe1') {
      check('activeGuardSkill', '鋼筋鐵骨');
      check('activeGuardSkill', '秘能披風');
      check('enemyScorched', '降全元抗');
      check('enemyScorched', '降低元素抗性');
      check('bandit', 'Bandit Quest (PoE 1)');
    } else {
      check('multiplierTailwind', '锐眼加速');
      check('enemyHeavyStunned', '敌人重度晕眩');
      check('conditionHighMana', 'Always on High Mana');
    }
  });
});

function findCopyButton(node: ReactNode): (() => void) | undefined {
  if (Array.isArray(node)) return node.map(findCopyButton).find(Boolean);
  if (!isValidElement<{ children: ReactNode; onClick?: () => void }>(node)) return;
  if (node.type === 'button' && node.props.onClick?.name === 'handleCopyUnparsed') return node.props.onClick;
  return findCopyButton(node.props.children);
}

it.each([
  ['en', 'Modifier Coverage', 'Parsed', 'Unparsed', '[Custom] Custom Config'],
  ['zh-CN', '词缀解析覆盖率', '已解析', '未识别', '[自定义] 自定义词缀'],
  ['zh-TW', '詞綴解析覆蓋率', '已解析', '未識別', '[自訂] 自訂詞綴'],
])('copies localized coverage with original modifier text in %s', (locale, heading, parsed, unparsed, source) => {
  const build = createEmptyBuild('poe1');
  const calc = calculateBuild(build);
  calc.coverage = { totalLines: 2, parsedLines: 1, unparsedMods: [{ category: 'custom', source: 'Custom Config', text: 'Original mod' }] };
  state.store = { locale, build, calc, calcReady: true };
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  vi.stubGlobal('window', { setTimeout: vi.fn() });
  let copy: (() => void) | undefined;
  function Probe() {
    copy = findCopyButton(CalcsTab());
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  expect(copy).toBeDefined();
  copy!();
  for (const part of [heading, parsed, unparsed, source, 'Original mod']) expect(writeText.mock.calls[0]![0]).toContain(part);
});

import fs from 'node:fs';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build, Locale, PassiveTreeData } from '@webpob/core';
import { createEmptyBuild, getAscendancyStartNodeId, hydrateCompactTree, registerTreeData } from '@webpob/data';
import { resolveActiveAlternateClassStartIds } from '@webpob/calc';
import { computePoe2PassivePoints } from './poe2PassivePoints';
import { createEmptyCalcOutput } from '../emptyCalcOutput';

const hooks = vi.hoisted(() => ({ cursor: 0, slots: [] as unknown[] }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) hooks.slots[index] = typeof initial === 'function' ? initial() : initial;
    return [hooks.slots[index], (value: unknown) => {
      hooks.slots[index] = typeof value === 'function' ? value(hooks.slots[index]) : value;
    }];
  },
  useRef: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) hooks.slots[index] = { current: initial };
    return hooks.slots[index];
  },
  useMemo: (factory: () => unknown) => factory(),
  useCallback: (callback: unknown) => callback,
  useEffect: () => {},
  useLayoutEffect: () => {},
  useId: () => 'path-seeker-test-id',
}));
vi.mock('../../store/useWebPobStore', async original => {
  const actual = await original<typeof import('../../store/useWebPobStore')>();
  return { ...actual, useWebPobStore: Object.assign(() => actual.useWebPobStore.getState(), actual.useWebPobStore) };
});
vi.mock('../../workers/calcWorkerClient', () => ({
  calculateBuildInWorker: vi.fn(async (build: Build) => createEmptyCalcOutput(build)),
  calculateBatchInWorker: vi.fn(async () => ({})),
  computeHeatmapInWorker: vi.fn(),
  computeNodePowerInWorker: vi.fn(),
  warmCalcWorker: vi.fn(),
  pickBestSkillInWorker: vi.fn(),
}));

import { useWebPobStore as store } from '../../store/useWebPobStore';
import { PassiveTreeCanvas } from '../../components/PassiveTreeCanvas';
import { PathfinderChoiceSelector } from '../../components/poe2/WarbandChoiceSelector';

const tree: PassiveTreeData = hydrateCompactTree(
  JSON.parse(fs.readFileSync(new URL('../../../public/data/poe2-tree-1_0.json', import.meta.url), 'utf8')),
);

type Element = ReactElement<Record<string, any>>;
function find(value: unknown, predicate: (el: Element) => boolean): Element | undefined {
  if (Array.isArray(value)) {
    for (const child of value) {
      const match = find(child, predicate);
      if (match) return match;
    }
  } else if (value && typeof value === 'object' && 'props' in value) {
    const el = value as Element;
    if (predicate(el)) return el;
    if (el.type === PathfinderChoiceSelector) {
      return find(PathfinderChoiceSelector(el.props as Parameters<typeof PathfinderChoiceSelector>[0]), predicate);
    }
    return find(el.props.children, predicate);
  }
  return undefined;
}
function byId(value: unknown, id: string): Element {
  const match = find(value, el => el.props['data-testid'] === id);
  expect(match, id).toBeDefined();
  return match!;
}
function render(): Element {
  hooks.cursor = 0;
  return PassiveTreeCanvas();
}

function seedPathfinder(locale: Locale = 'en'): void {
  registerTreeData(tree);
  const startId = tree.classStartNodeIds['Ranger']!;
  const ascStartId = getAscendancyStartNodeId(tree, 'Pathfinder')!;
  const base = createEmptyBuild('poe2');
  const build: Build = {
    ...base,
    classId: 'Ranger',
    ascendancyId: 'Pathfinder',
    tree: {
      ...base.tree,
      treeVersion: '1_0',
      allocatedNodeIds: [startId, ascStartId],
      weaponSet1NodeIds: [],
      weaponSet2NodeIds: [],
      masteryEffects: {},
    },
  };
  store.setState({
    build,
    locale,
    activeTab: 'tree',
    treeFocusMode: false,
    treePaintMode: 'shared',
    showAllocationOrder: false,
    calc: createEmptyCalcOutput(build),
    calcReady: true,
    dataLoading: false,
    past: [],
    future: [],
    experiments: { 'tree-compare': false },
  });
}

describe('Pathfinder Path Seeker (16433) UI selector & variant display', () => {
  beforeEach(() => {
    hooks.cursor = 0;
    hooks.slots = [];
  });

  it.each([
    ['en', 'Acidic Concoction'], ['zh-CN', '酸性灵药'], ['zh-TW', '酸性靈藥'],
  ] as const)('selects and clears a concoction independently of Path Seeker in %s', (locale, label) => {
    seedPathfinder(locale);
    byId(render(), 'poe2-path-seeker-allocate-parent').props.onClick();
    byId(render(), 'poe2-path-seeker-select').props.onChange({ target: { value: '57253' } });
    byId(render(), 'poe2-concoction-allocate-parent').props.onClick();
    const select = byId(render(), 'poe2-concoction-select');
    expect(select.props.disabled).toBe(false);
    expect(renderToStaticMarkup(select)).toContain(label);
    select.props.onChange({ target: { value: '58379' } });
    expect(store.getState().build.tree.masteryEffects).toMatchObject({ 16433: '57253', 57141: '58379' });
    expect(store.getState().build.tree.allocatedNodeIds).not.toContain(58379);
    byId(render(), 'poe2-concoction-select').props.onChange({ target: { value: '' } });
    expect(store.getState().build.tree.masteryEffects).toEqual({ 16433: '57253' });
  });

  it.each<[Locale, string, string, string]>([
    ['en', 'Path of the Warrior', 'Path of the Sorceress', 'Grants 4 Passive Skill Points'],
    ['zh-CN', '战士道途', '魔巫道途', '获得 4 点天赋技能点'],
    ['zh-TW', '戰士之道', '女術者之道', '賦予 4 點天賦點數'],
  ])('lets Pathfinder allocate 16433, switch Warrior/Sorceress paths, gain +4 points, and prune switched branches in %s', (
    locale,
    warriorLabel,
    sorceressLabel,
    expectedPointsLine,
  ) => {
    seedPathfinder(locale);
    const baselinePoints = computePoe2PassivePoints(store.getState().build, tree).totalBudget;

    // 1. Selector renders disabled until Path Seeker (16433) is allocated; allocate button allocates it.
    let view = render();
    const selector = byId(view, 'poe2-path-seeker-choice');
    const select = byId(selector, 'poe2-path-seeker-select');
    expect(select.props.disabled).toBe(true);
    const selectorHtml = renderToStaticMarkup(selector);
    expect(selectorHtml).toContain(warriorLabel);
    expect(selectorHtml).toContain(sorceressLabel);

    byId(selector, 'poe2-path-seeker-allocate-parent').props.onClick();
    expect(store.getState().build.tree.allocatedNodeIds).toContain(16433);
    expect([...resolveActiveAlternateClassStartIds(store.getState().build, tree)]).toEqual([]);
    const beforeChoice = computePoe2PassivePoints(store.getState().build, tree);

    // 2. Select Path of the Warrior (57253): unlocks Warrior start & grants +4 passive points.
    view = render();
    const enabledSelect = byId(view, 'poe2-path-seeker-select');
    expect(enabledSelect.props.disabled).toBe(false);
    enabledSelect.props.onChange({ target: { value: '57253' } });

    const warriorBuild = store.getState().build;
    expect(warriorBuild.tree.masteryEffects[16433]).toBe('57253');
    const warriorStart = tree.classStartNodeIds['Warrior']!;
    expect(resolveActiveAlternateClassStartIds(warriorBuild, tree)).toContain(warriorStart);
    expect(computePoe2PassivePoints(warriorBuild, tree).extraPassivePoints).toBe(beforeChoice.extraPassivePoints + 4);
    expect(computePoe2PassivePoints(warriorBuild, tree).totalBudget).toBe(beforeChoice.totalBudget + 4);

    // Allocate a passive adjacent to Warrior's starting point.
    const warriorNeighbor = tree.nodes[warriorStart]!.adjacent.find(id => !tree.nodes[id]?.ascendancyId && tree.nodes[id]?.kind !== 'start')!;
    store.getState().togglePassiveNode(warriorNeighbor);
    expect(store.getState().build.tree.allocatedNodeIds).toContain(warriorNeighbor);

    // Tooltip / detail card projects selected variant name and localized stats onto node 16433.
    const hoveredIdx = hooks.slots.findIndex((v, idx) => v === null && idx > 0);
    expect(hoveredIdx).toBeGreaterThanOrEqual(0);
    // Inspect via mobile detail card state or hovered tooltip slot by finding the node tooltip/detail render.
    const setHoveredIndex = hooks.slots.reduce<number[]>((acc, val, idx) => (val === null ? [...acc, idx] : acc), []);
    let displayedHtml = '';
    for (const slotIdx of setHoveredIndex) {
      const saved = hooks.slots[slotIdx];
      hooks.slots[slotIdx] = 16433;
      const probeView = render();
      const tooltip = find(probeView, el => el.props['data-testid'] === 'tree-node-tooltip' || el.props['data-testid'] === 'mobile-node-detail-card');
      hooks.slots[slotIdx] = saved;
      if (tooltip) {
        displayedHtml = renderToStaticMarkup(tooltip);
        break;
      }
    }
    expect(displayedHtml).toContain(warriorLabel);
    expect(displayedHtml).toContain(expectedPointsLine);

    // 3. Switch to Path of the Sorceress (12795): prunes Warrior-start branch and unlocks Sorceress start.
    view = render();
    byId(view, 'poe2-path-seeker-select').props.onChange({ target: { value: '12795' } });
    const sorcBuild = store.getState().build;
    expect(sorcBuild.tree.masteryEffects[16433]).toBe('12795');
    expect(sorcBuild.tree.allocatedNodeIds).not.toContain(warriorNeighbor);
    expect(resolveActiveAlternateClassStartIds(sorcBuild, tree)).toContain(tree.classStartNodeIds['Sorceress']!);
    expect(computePoe2PassivePoints(sorcBuild, tree).extraPassivePoints).toBe(beforeChoice.extraPassivePoints + 4);
  });
});

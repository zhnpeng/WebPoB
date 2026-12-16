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
import { AscendancyChoicePopover } from '../../components/poe2/WarbandChoiceSelector';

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
    if (el.type === AscendancyChoicePopover) {
      return find(AscendancyChoicePopover(el.props as Parameters<typeof AscendancyChoicePopover>[0]), predicate);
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
const surface = {
  getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 600 }),
  clientWidth: 1000,
  clientHeight: 600,
};
function render(): Element {
  hooks.cursor = 0;
  const view = PassiveTreeCanvas();
  view.props.ref.current = surface;
  const canvasEl = find(view, el => el.type === 'canvas');
  if (canvasEl) canvasEl.props.ref.current = surface;
  return view;
}
function clickAscendancyNode(view: Element, nodeId: number): Element {
  const canvasEl = find(view, el => el.type === 'canvas')!;
  const ascStart = tree.nodes[getAscendancyStartNodeId(tree, 'Pathfinder')!]!;
  const clsStart = tree.nodes[tree.classStartNodeIds['Ranger']!]!;
  const cr = Math.hypot(clsStart.x, clsStart.y);
  const dx = (clsStart.x / cr) * 1332 - ascStart.x;
  const dy = (clsStart.y / cr) * 1332 - ascStart.y;
  const node = tree.nodes[nodeId]!;
  const event = {
    currentTarget: surface,
    clientX: 500 + (node.x + dx) * 0.08,
    clientY: 300 + (node.y + dy) * 0.08,
    button: 0,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
  };
  canvasEl.props.onMouseDown(event);
  canvasEl.props.onMouseUp(event);
  return render();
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
    let view = render();
    expect(find(view, el => el.props['data-testid'] === 'poe2-path-seeker-choice')).toBeUndefined();

    // Click Path Seeker (16433) on the tree -> allocates and opens in-place popover.
    view = clickAscendancyNode(view, 16433);
    byId(view, 'poe2-ascendancy-option-57253').props.onClick();
    view = render();

    // Click Concoction (57141) on the tree -> allocates and opens in-place popover.
    view = clickAscendancyNode(view, 57141);
    const popover = byId(view, 'poe2-ascendancy-choice-popover');
    expect(renderToStaticMarkup(popover)).toContain(label);
    byId(popover, 'poe2-ascendancy-option-58379').props.onClick();
    view = render();
    expect(store.getState().build.tree.masteryEffects).toMatchObject({ 16433: '57253', 57141: '58379' });
    expect(store.getState().build.tree.allocatedNodeIds).not.toContain(58379);

    // Re-click Concoction (57141) and clear its choice without disturbing Path Seeker.
    view = clickAscendancyNode(view, 57141);
    byId(view, 'poe2-ascendancy-clear-choice-btn').props.onClick();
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

    // 1. Clicking unallocated Path Seeker (16433) allocates it and opens the in-place popover.
    let view = render();
    expect(find(view, el => el.props['data-testid'] === 'poe2-path-seeker-choice')).toBeUndefined();
    view = clickAscendancyNode(view, 16433);
    expect(store.getState().build.tree.allocatedNodeIds).toContain(16433);
    expect([...resolveActiveAlternateClassStartIds(store.getState().build, tree)]).toEqual([]);
    const beforeChoice = computePoe2PassivePoints(store.getState().build, tree);
    expect(beforeChoice.totalBudget).toBeGreaterThanOrEqual(baselinePoints);

    const popover = byId(view, 'poe2-ascendancy-choice-popover');
    const popoverHtml = renderToStaticMarkup(popover);
    expect(popoverHtml).toContain(warriorLabel);
    expect(popoverHtml).toContain(sorceressLabel);

    // 2. Select Path of the Warrior (57253): unlocks Warrior start & grants +4 passive points.
    byId(popover, 'poe2-ascendancy-option-57253').props.onClick();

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

    // 3. Re-click node 16433 and switch to Path of the Sorceress (12795): prunes Warrior-start branch and unlocks Sorceress start.
    view = clickAscendancyNode(render(), 16433);
    byId(view, 'poe2-ascendancy-option-12795').props.onClick();
    const sorcBuild = store.getState().build;
    expect(sorcBuild.tree.masteryEffects[16433]).toBe('12795');
    expect(sorcBuild.tree.allocatedNodeIds).not.toContain(warriorNeighbor);
    expect(resolveActiveAlternateClassStartIds(sorcBuild, tree)).toContain(tree.classStartNodeIds['Sorceress']!);
    expect(computePoe2PassivePoints(sorcBuild, tree).extraPassivePoints).toBe(beforeChoice.extraPassivePoints + 4);
  });
});

import fs from 'node:fs';
import path from 'node:path';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildAllocationOrderBadgeMap, type Build, type Locale, type PassiveTreeData } from '@webpob/core';
import {
  getAscendancyStartNodeId,
  hydrateCompactTree,
  registerTreeData,
  type CompactTreePayload,
} from '@webpob/data';
import { calculateBuild, computeNodePower, computeNodePowerBatch, resolveActiveAlternateClassStartIds } from '@webpob/calc';
import { computePoe2PassivePoints } from './poe2PassivePoints';
import { createEmptyCalcOutput } from '../emptyCalcOutput';
import { buildCardViewModel } from '../exportBuildCard';

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], idx: 0, refs: [] as Array<{ current: unknown }>, refIdx: 0 }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useState: <T,>(init: T | (() => T)) => {
      const i = hooks.idx++;
      if (!(i in hooks.slots)) hooks.slots[i] = typeof init === 'function' ? (init as () => T)() : init;
      return [hooks.slots[i] as T, (next: T | ((prev: T) => T)) => {
        hooks.slots[i] = typeof next === 'function' ? (next as (prev: T) => T)(hooks.slots[i] as T) : next;
      }] as const;
    },
    useRef: <T,>(init: T) => {
      const i = hooks.refIdx++;
      if (!(i in hooks.refs)) hooks.refs[i] = { current: init };
      return hooks.refs[i] as { current: T };
    },
    useMemo: <T,>(fn: () => T) => fn(),
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useEffect: () => {},
    useLayoutEffect: () => {},
    useId: () => 'poe2-mco-test-id',
  };
});

vi.mock('../../store/useWebPobStore', async (original) => {
  const actual = await original<typeof import('../../store/useWebPobStore')>();
  return { ...actual, useWebPobStore: Object.assign(() => actual.useWebPobStore.getState(), actual.useWebPobStore) };
});

vi.mock('../../workers/calcClient', () => ({
  getCalcClient: () => ({
    initData: vi.fn(async () => {}),
    calculate: vi.fn(async (build: Build) => createEmptyCalcOutput(build)),
    batchNodePower: vi.fn(async () => ({})),
    nodePower: vi.fn(async () => null),
  }),
}));

vi.mock('../../utils/treePersistence', () => ({
  loadPersistedBuild: vi.fn(() => null),
  loadPersistedBuildAsync: vi.fn(async () => null),
  persistBuild: vi.fn(),
  savePersistedBuild: vi.fn(),
}));

const DATA_DIR = path.resolve(__dirname, '../../../public/data');

function loadShippedTree(filename: string): PassiveTreeData {
  const raw = JSON.parse(fs.readFileSync(path.join(DATA_DIR, filename), 'utf8')) as CompactTreePayload;
  return hydrateCompactTree(raw);
}

function findNode(el: unknown, predicate: (node: ReactElement<Record<string, unknown>>) => boolean): ReactElement<Record<string, unknown>> | undefined {
  if (!el || typeof el !== 'object') return undefined;
  if (Array.isArray(el)) {
    for (const child of el) {
      const hit = findNode(child, predicate);
      if (hit) return hit;
    }
    return undefined;
  }
  const candidate = el as ReactElement<Record<string, unknown>>;
  if (candidate.props && predicate(candidate)) return candidate;
  return findNode(candidate.props?.children, predicate);
}

describe('PoE 2 free ascendancy & multiple-choice option store + tooltip behavior', () => {
  let tree10: PassiveTreeData;
  let tree05: PassiveTreeData;
  let store: typeof import('../../store/useWebPobStore').useWebPobStore;
  let PassiveTreeCanvas: typeof import('../../components/PassiveTreeCanvas').PassiveTreeCanvas;

  beforeAll(async () => {
    vi.stubGlobal('window', {
      innerWidth: 1440,
      innerHeight: 900,
      location: { origin: 'http://localhost', search: '', pathname: '/', hash: '', href: 'http://localhost/' },
      history: { replaceState: vi.fn() },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    tree10 = loadShippedTree('poe2-tree-1_0.json');
    tree05 = loadShippedTree('poe2-tree-0_5.json');
    registerTreeData(tree05);
    registerTreeData(tree10);
    ({ useWebPobStore: store } = await import('../../store/useWebPobStore'));
    ({ PassiveTreeCanvas } = await import('../../components/PassiveTreeCanvas'));
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  function seedMasterAtArms(locale: Locale = 'zh-CN'): Build {
    const duelistStart = tree10.classStartNodeIds.Duelist!;
    const maaStart = getAscendancyStartNodeId(tree10, 'Master at Arms')!;
    const build: Build = {
      ...store.getState().build,
      id: 'maa-mco-test',
      game: 'poe2',
      level: 90,
      classId: 'Duelist',
      ascendancyId: 'Master at Arms',
      items: {},
      equipped: {},
      skills: [],
      tree: {
        title: 'Default',
        treeVersion: '1_0',
        allocatedNodeIds: [duelistStart, maaStart],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        weaponSet3NodeIds: [],
        masteryEffects: {},
      },
    };
    hooks.slots.length = 0;
    hooks.refs.length = 0;
    store.setState({ build, locale, treePaintMode: 'shared', calc: createEmptyCalcOutput(build), past: [], future: [] });
    return build;
  }

  it('enforces mutual exclusion on Traditions of Combat Artefacts (37/1718/49874) with 0 extra ascendancy cost', () => {
    seedMasterAtArms('zh-CN');

    // Clicking Maraketh Artefacts (37) allocates the path through Traditions of Combat (34566) + 37
    store.getState().togglePassiveNode(37);
    let allocated = store.getState().build.tree.allocatedNodeIds;
    expect(allocated).toContain(34566);
    expect(allocated).toContain(37);
    expect(computePoe2PassivePoints(store.getState().build, tree10).ascendancyUsed).toBe(4);

    // Clicking Karui Artefacts (49874) switches away from 37 automatically and keeps ascendancyUsed at 4
    store.getState().togglePassiveNode(49874);
    allocated = store.getState().build.tree.allocatedNodeIds;
    expect(allocated).toContain(34566);
    expect(allocated).toContain(49874);
    expect(allocated).not.toContain(37);
    expect(computePoe2PassivePoints(store.getState().build, tree10).ascendancyUsed).toBe(4);

    // Switching again to Vaal Artefacts (1718) replaces 49874
    store.getState().togglePassiveNode(1718);
    allocated = store.getState().build.tree.allocatedNodeIds;
    expect(allocated).toContain(34566);
    expect(allocated).toContain(1718);
    expect(allocated).not.toContain(49874);
    expect(computePoe2PassivePoints(store.getState().build, tree10).ascendancyUsed).toBe(4);

    // Unallocating Traditions of Combat (34566) cascades and prunes Vaal Artefacts (1718)
    store.getState().unallocatePassiveNode(34566);
    allocated = store.getState().build.tree.allocatedNodeIds;
    expect(allocated).not.toContain(34566);
    expect(allocated).not.toContain(1718);
    expect(computePoe2PassivePoints(store.getState().build, tree10).ascendancyUsed).toBe(3);
  });

  it('allocates free Weapon Masteries only in sets I, II and III behind Manifold Master (50042)', () => {
    seedMasterAtArms('zh-CN');

    store.getState().togglePassiveNode(50042);
    const before = store.getState().build;
    expect(before.tree.allocatedNodeIds).toEqual([50986, 62386, 34463, 50042]);
    for (const id of [8478, 13437, 18262]) store.getState().togglePassiveNode(id);
    expect(store.getState().build).toBe(before);

    for (const [mode, id] of [['set1', 8478], ['set2', 13437], ['set3', 18262]] as const) {
      store.getState().setTreePaintMode(mode);
      store.getState().togglePassiveNode(id);
    }
    const after = store.getState().build;
    expect(after.tree).toMatchObject({
      allocatedNodeIds: before.tree.allocatedNodeIds,
      weaponSet1NodeIds: [8478], weaponSet2NodeIds: [13437], weaponSet3NodeIds: [18262],
    });
    expect(computePoe2PassivePoints(after, tree10)).toMatchObject({
      ascendancyUsed: 2, normalUsed: 0, weaponSet1Used: 0, weaponSet2Used: 0, weaponSet3Used: 0,
    });

    // Allocation-order badges keep ascendancy A-numbering while tagging explicit weapon-set membership
    const orderBadges = buildAllocationOrderBadgeMap(tree10, after.tree, [50986], [62386]);
    expect(orderBadges.get(34463)).toEqual({ step: 1, label: 'A1', kind: 'asc' });
    expect(orderBadges.get(50042)).toEqual({ step: 2, label: 'A2', kind: 'asc' });
    expect(orderBadges.get(8478)).toEqual({ step: 3, label: 'A3', kind: 'asc', weaponSet: 1 });
    expect(orderBadges.get(13437)).toEqual({ step: 4, label: 'A4', kind: 'asc', weaponSet: 2 });
    expect(orderBadges.get(18262)).toEqual({ step: 5, label: 'A5', kind: 'asc', weaponSet: 3 });

    // Build card passive preview prioritizes explicit weapon-set membership over generic ascendancy color
    const card = buildCardViewModel(after, createEmptyCalcOutput(after), 'zh-CN');
    const cardNodes = new Map(card.passivePreview.nodes.map((node) => [node.id, node]));
    expect(cardNodes.get(34463)?.set).toBe('asc');
    expect(cardNodes.get(50042)?.set).toBe('asc');
    expect(cardNodes.get(8478)?.set).toBe('ws1');
    expect(cardNodes.get(13437)?.set).toBe('ws2');
    expect(cardNodes.get(18262)?.set).toBe('ws3');
    const edgeKindFor = (aId: number, bId: number) => {
      const a = tree10.nodes[aId]!;
      const b = tree10.nodes[bId]!;
      return card.passivePreview.edges.find(
        (e) =>
          (e.x1 === a.x && e.y1 === a.y && e.x2 === b.x && e.y2 === b.y) ||
          (e.x1 === b.x && e.y1 === b.y && e.x2 === a.x && e.y2 === a.y),
      )?.kind;
    };
    expect(edgeKindFor(62386, 34463)).toBe('asc');
    expect(edgeKindFor(34463, 50042)).toBe('asc');
    expect(edgeKindFor(50042, 8478)).toBe('ws1');
    expect(edgeKindFor(50042, 13437)).toBe('ws2');
    expect(edgeKindFor(50042, 18262)).toBe('ws3');
  });

  it('prunes historical 0_5 Warrior-start normal branch when switching Path of the Warrior (57253) to Path of the Sorceress (12795)', () => {
    const rangerStart = tree05.classStartNodeIds.Ranger!;
    const pfStart = getAscendancyStartNodeId(tree05, 'Pathfinder')!;
    const warriorStart = tree05.classStartNodeIds.Warrior!;
    const warriorNeighbor = tree05.nodes[warriorStart]!.adjacent.find(
      (id) => !tree05.nodes[id]?.ascendancyId && tree05.nodes[id]?.kind !== 'start',
    )!;

    const pfBuild: Build = {
      ...store.getState().build,
      id: 'pf-05-mco-test',
      game: 'poe2',
      level: 90,
      classId: 'Ranger',
      ascendancyId: 'Pathfinder',
      items: {},
      equipped: {},
      skills: [],
      tree: {
        title: 'Default',
        treeVersion: '0_5',
        allocatedNodeIds: [rangerStart, pfStart],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        masteryEffects: {},
      },
    };
    store.setState({
      build: pfBuild,
      locale: 'en',
      treePaintMode: 'shared',
      calc: createEmptyCalcOutput(pfBuild),
      past: [],
      future: [],
    });

    // Allocate Path of the Warrior (57253) and a passive node branching from Warrior start
    store.getState().togglePassiveNode(57253);
    expect(resolveActiveAlternateClassStartIds(store.getState().build, tree05)).toContain(warriorStart);
    store.getState().togglePassiveNode(warriorNeighbor);
    expect(store.getState().build.tree.allocatedNodeIds).toContain(warriorNeighbor);

    // Switch directly to Path of the Sorceress (12795): must deselect 57253 AND prune warriorNeighbor
    store.getState().togglePassiveNode(12795);
    const nextBuild = store.getState().build;
    expect(nextBuild.tree.allocatedNodeIds).toContain(16433);
    expect(nextBuild.tree.allocatedNodeIds).toContain(12795);
    expect(nextBuild.tree.allocatedNodeIds).not.toContain(57253);
    expect(nextBuild.tree.allocatedNodeIds).not.toContain(warriorNeighbor);
    const pfSummary = computePoe2PassivePoints(nextBuild, tree05);
    // Travel node (+1 passive) + Path Seeker (16433) = 2 asc pts; Path of the Sorceress (12795) is free (+4 passives -> total +5)
    expect(pfSummary.ascendancyUsed).toBe(2);
    expect(pfSummary.extraPassivePoints).toBe(5);
  });

  it('matches computeNodePower and computeNodePowerBatch predictions with actual mutually exclusive switches and calc.ascendancyPoints', () => {
    seedMasterAtArms('en');
    store.getState().togglePassiveNode(49874); // Karui Artefacts (+200 max Life)

    const base = store.getState().build;
    const before = calculateBuild(base);
    expect(before.ascendancyPoints).toBe(4);

    const singlePrediction = computeNodePower(base, 1718, before); // Hover Vaal Artefacts
    const batchPrediction = computeNodePowerBatch(base, [1718], before).get(1718)!;

    store.getState().togglePassiveNode(1718);
    const after = calculateBuild(store.getState().build);
    expect(after.ascendancyPoints).toBe(4);

    const actualLifeDelta = after.defence.life - before.defence.life;
    expect(actualLifeDelta).toBeLessThan(0);
    expect(singlePrediction.lifeDelta).toBe(actualLifeDelta);
    expect(batchPrediction.lifeDelta).toBe(actualLifeDelta);
    expect(singlePrediction.ehpDelta).toBe(after.defence.effectiveHitPool - before.defence.effectiveHitPool);
    expect(batchPrediction.ehpDelta).toBe(after.defence.effectiveHitPool - before.defence.effectiveHitPool);

    // Free Weapon Masteries behind Manifold Master also report 0 extra calc.ascendancyPoints
    store.getState().togglePassiveNode(50042);
    store.getState().setTreePaintMode('set1');
    store.getState().togglePassiveNode(8478);
    store.getState().setTreePaintMode('set2');
    store.getState().togglePassiveNode(13437);
    expect(store.getState().build.tree).toMatchObject({ weaponSet1NodeIds: [8478], weaponSet2NodeIds: [13437] });
    expect(calculateBuild(store.getState().build).ascendancyPoints).toBe(6);

    // Historical 0_5 switch prediction also accounts for pruning orphaned Warrior-start branch
    const rangerStart = tree05.classStartNodeIds.Ranger!;
    const pfStart = getAscendancyStartNodeId(tree05, 'Pathfinder')!;
    const warriorStart = tree05.classStartNodeIds.Warrior!;
    const warriorNeighbor = tree05.nodes[warriorStart]!.adjacent.find(
      (id) => !tree05.nodes[id]?.ascendancyId && tree05.nodes[id]?.kind !== 'start',
    )!;
    const pfBuild: Build = {
      ...store.getState().build,
      id: 'pf-05-power-test',
      game: 'poe2',
      level: 90,
      classId: 'Ranger',
      ascendancyId: 'Pathfinder',
      items: {},
      equipped: {},
      skills: [],
      tree: {
        title: 'Default',
        treeVersion: '0_5',
        allocatedNodeIds: [rangerStart, pfStart],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        masteryEffects: {},
      },
    };
    store.setState({ build: pfBuild, locale: 'en', treePaintMode: 'shared', calc: createEmptyCalcOutput(pfBuild), past: [], future: [] });
    store.getState().togglePassiveNode(57253);
    store.getState().togglePassiveNode(warriorNeighbor);
    const pfBeforeBuild = store.getState().build;
    const pfBefore = calculateBuild(pfBeforeBuild);
    const pfPrediction = computeNodePower(pfBeforeBuild, 12795, pfBefore);
    store.getState().togglePassiveNode(12795);
    const pfAfter = calculateBuild(store.getState().build);
    expect(pfPrediction.lifeDelta).toBe(pfAfter.defence.life - pfBefore.defence.life);
    expect(pfPrediction.esDelta).toBe(pfAfter.defence.energyShield - pfBefore.defence.energyShield);
    expect(pfAfter.ascendancyPoints).toBe(2);
  });

  it.each<[Locale, string, string, string]>([
    ['zh-CN', '免费配置 · 不消耗天赋点', '多选一免费 · 不消耗升华点', '仅限武器组分配'],
    ['en', 'Free Allocation · 0 pts', 'Free Choice · 0 Asc pts', 'Weapon sets only'],
    ['zh-TW', '免費配置 · 不消耗天賦點', '多選一免費 · 不消耗昇華點', '僅限武器組配置'],
  ])('renders localized free-node and free-choice badges in desktop tooltip for %s', (locale, freeLabel, choiceLabel, setLabel) => {
    seedMasterAtArms(locale);
    const render = () => {
      hooks.idx = 0;
      hooks.refIdx = 0;
      return PassiveTreeCanvas() as ReactElement<Record<string, unknown>>;
    };
    render();
    const nullSlots = hooks.slots.reduce<number[]>((acc, val, idx) => (val === null ? [...acc, idx] : acc), []);

    const inspectTooltipHtml = (targetNodeId: number, testId: string): string => {
      for (const slotIdx of nullSlots) {
        const saved = hooks.slots[slotIdx];
        hooks.slots[slotIdx] = targetNodeId;
        const view = render();
        const tooltip = findNode(view, (el) => el.props['data-testid'] === 'tree-node-tooltip');
        hooks.slots[slotIdx] = saved;
        if (tooltip) {
          const html = renderToStaticMarkup(tooltip);
          if (html.includes(testId)) return html;
        }
      }
      return '';
    };

    expect(inspectTooltipHtml(8478, 'poe2-free-node-badge')).toContain(freeLabel);
    expect(inspectTooltipHtml(8478, 'poe2-weapon-set-only-hint')).toContain(setLabel);
    expect(inspectTooltipHtml(49874, 'poe2-free-choice-badge')).toContain(choiceLabel);
  });
});

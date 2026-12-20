import fs from 'node:fs';
import path from 'node:path';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Build, Locale, PassiveNode, PassiveTreeData } from '@webpob/core';
import {
  findShortestPathToNode,
  getAscendancyStartNodeId,
  hydrateCompactTree,
  isUnallocatablePlaceholderNode,
  isWeaponSetDisallowedNode,
  registerTreeData,
  type CompactTreePayload,
} from '@webpob/data';
import { calculateBuild, computeNodePower, computeNodePowerBatch } from '@webpob/calc';
import { computePoe2PassivePoints } from './poe2PassivePoints';
import { createEmptyCalcOutput } from '../emptyCalcOutput';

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
    useId: () => 'poe2-guard-test-id',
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

function loadPoe2Tree(): PassiveTreeData {
  const raw = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-tree-1_0.json'), 'utf8')) as CompactTreePayload;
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

describe('PoE 2 weapon-set global-node & blank Warband placeholder guards', () => {
  let tree: PassiveTreeData;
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
    tree = loadPoe2Tree();
    registerTreeData(tree);
    ({ useWebPobStore: store } = await import('../../store/useWebPobStore'));
    ({ PassiveTreeCanvas } = await import('../../components/PassiveTreeCanvas'));
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  function makeSyntheticTree(): PassiveTreeData {
    const mk = (id: number, kind: PassiveNode['kind'], adjacent: number[]): PassiveNode => ({
      id,
      name: { en: `Node ${id}`, zh: `节点 ${id}` },
      kind,
      x: id * 100,
      y: 0,
      stats: [],
      adjacent,
    });
    // Start(1) -- Small(2) -- Jewel(3) -- Target(4)
    //                    \-- Small(5) -- Small(6) -- Target(4)
    // Start(1) -- Small(7) -- Keystone(8) -- DeadEnd(9)
    return {
      game: 'poe2',
      version: 'synthetic_ws_guard',
      classStartNodeIds: { Duelist: 1 },
      nodes: {
        1: { ...mk(1, 'start', [2, 7]), classStartId: 'Duelist' },
        2: mk(2, 'small', [1, 3, 5]),
        3: mk(3, 'jewel', [2, 4]),
        4: mk(4, 'notable', [3, 6]),
        5: mk(5, 'small', [2, 6]),
        6: mk(6, 'small', [5, 4]),
        7: mk(7, 'small', [1, 8]),
        8: mk(8, 'keystone', [7, 9]),
        9: mk(9, 'small', [8]),
      },
    };
  }

  it('prevents weapon-set BFS from targeting or traversing unallocated Keystones/Jewel Sockets while allowing already-allocated ones', () => {
    const synth = makeSyntheticTree();
    expect(isWeaponSetDisallowedNode(synth.nodes[3])).toBe(true);
    expect(isWeaponSetDisallowedNode(synth.nodes[8])).toBe(true);
    expect(isWeaponSetDisallowedNode(synth.nodes[4])).toBe(false);

    // Normal shared path goes through Jewel(3): [2, 3, 4]
    expect(findShortestPathToNode(synth, new Set([1]), 4)).toEqual([2, 3, 4]);

    // Weapon-set path must detour around unallocated Jewel(3): [2, 5, 6, 4]
    expect(findShortestPathToNode(synth, new Set([1]), 4, { forbidUnallocatedGlobalNodes: true })).toEqual([2, 5, 6, 4]);

    // Cannot target unallocated Jewel(3) or Keystone(8), nor reach DeadEnd(9) only reachable via unallocated Keystone(8)
    expect(findShortestPathToNode(synth, new Set([1]), 3, { forbidUnallocatedGlobalNodes: true })).toEqual([]);
    expect(findShortestPathToNode(synth, new Set([1]), 8, { forbidUnallocatedGlobalNodes: true })).toEqual([]);
    expect(findShortestPathToNode(synth, new Set([1]), 9, { forbidUnallocatedGlobalNodes: true })).toEqual([]);

    // Once Keystone(8) IS already allocated in shared, weapon-set branch can branch off it to DeadEnd(9)
    expect(findShortestPathToNode(synth, new Set([1, 7, 8]), 9, { forbidUnallocatedGlobalNodes: true })).toEqual([9]);
  });

  it('blocks allocating Keystones and Jewel Sockets in Weapon Set I/II/III paint mode via store and shows trilingual tooltip hint', () => {
    const duelistStart = tree.classStartNodeIds.Duelist!;
    const maaStart = getAscendancyStartNodeId(tree, 'Master at Arms')!;
    const keystone = Object.values(tree.nodes).find((n) => n.kind === 'keystone' && !n.ascendancyId)!;
    const jewelSocket = Object.values(tree.nodes).find((n) => n.kind === 'jewel' && !n.ascendancyId)!;

    const build: Build = {
      ...store.getState().build,
      id: 'ws-global-guard-test',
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
        allocatedNodeIds: [duelistStart, maaStart, 34463, 50042],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        weaponSet3NodeIds: [],
        masteryEffects: {},
      },
    };

    for (const mode of ['set1', 'set2', 'set3'] as const) {
      store.setState({ build, locale: 'zh-CN', treePaintMode: mode, calc: createEmptyCalcOutput(build), past: [], future: [] });
      store.getState().togglePassiveNode(keystone.id);
      store.getState().togglePassiveNode(jewelSocket.id);
      const next = store.getState().build.tree;
      expect(next.weaponSet1NodeIds).not.toContain(keystone.id);
      expect(next.weaponSet2NodeIds).not.toContain(keystone.id);
      expect(next.weaponSet3NodeIds).not.toContain(keystone.id);
      expect(next.weaponSet1NodeIds).not.toContain(jewelSocket.id);
      expect(next.weaponSet2NodeIds).not.toContain(jewelSocket.id);
      expect(next.weaponSet3NodeIds).not.toContain(jewelSocket.id);
      expect(next.allocatedNodeIds).not.toContain(keystone.id);
      expect(next.allocatedNodeIds).not.toContain(jewelSocket.id);
    }

    // Shared mode still allocates Keystones and Jewel Sockets normally
    store.setState({ build, locale: 'zh-CN', treePaintMode: 'shared', calc: createEmptyCalcOutput(build), past: [], future: [] });
    store.getState().togglePassiveNode(jewelSocket.id);
    expect(store.getState().build.tree.allocatedNodeIds).toContain(jewelSocket.id);

    // Tooltip renders trilingual warning when hovering an unallocated Keystone in Weapon Set paint mode
    for (const [locale, expected] of [
      ['zh-CN', '基石与珠宝插槽仅限通用天赋点分配'],
      ['en', 'Keystones &amp; Jewel Sockets require Shared points'],
      ['zh-TW', '關鍵天賦與珠寶插槽僅限共用天賦點配置'],
    ] as [Locale, string][]) {
      hooks.slots.length = 0;
      hooks.refs.length = 0;
      store.setState({ build, locale, treePaintMode: 'set1', calc: createEmptyCalcOutput(build), past: [], future: [] });
      const render = () => {
        hooks.idx = 0;
        hooks.refIdx = 0;
        return PassiveTreeCanvas() as ReactElement<Record<string, unknown>>;
      };
      render();
      const nullSlots = hooks.slots.reduce<number[]>((acc, val, idx) => (val === null ? [...acc, idx] : acc), []);
      let html = '';
      for (const slotIdx of nullSlots) {
        const saved = hooks.slots[slotIdx];
        hooks.slots[slotIdx] = keystone.id;
        const view = render();
        const tooltip = findNode(view, (el) => el.props['data-testid'] === 'tree-node-tooltip');
        hooks.slots[slotIdx] = saved;
        if (tooltip) {
          const rendered = renderToStaticMarkup(tooltip);
          if (rendered.includes('poe2-weapon-set-global-hint')) {
            html = rendered;
            break;
          }
        }
      }
      expect(html).toContain(expected);
    }
  });

  it('blocks direct allocation and node-power simulation of the 4 blank Warband preview placeholders while allowing legacy removal', () => {
    const blanks = [2714, 36093, 56149, 65349];
    for (const id of blanks) {
      expect(isUnallocatablePlaceholderNode(tree.nodes[id])).toBe(true);
    }

    const duelistStart = tree.classStartNodeIds.Duelist!;
    const maaStart = getAscendancyStartNodeId(tree, 'Master at Arms')!;
    const build: Build = {
      ...store.getState().build,
      id: 'warband-blank-guard-test',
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
        allocatedNodeIds: [duelistStart, maaStart, 42459, 635],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        weaponSet3NodeIds: [],
        masteryEffects: {},
      },
    };
    store.setState({ build, locale: 'zh-CN', treePaintMode: 'shared', calc: createEmptyCalcOutput(build), past: [], future: [] });

    const baseline = calculateBuild(build);
    for (const blankId of blanks) {
      expect(findShortestPathToNode(tree, new Set(build.tree.allocatedNodeIds), blankId)).toEqual([]);
      store.getState().togglePassiveNode(blankId);
      expect(store.getState().build.tree.allocatedNodeIds).not.toContain(blankId);
      expect(computePoe2PassivePoints(store.getState().build, tree).ascendancyUsed).toBe(2);
      expect(computeNodePower(build, blankId, baseline)).toEqual({
        nodeId: blankId,
        isAllocated: false,
        dpsDelta: 0,
        dpsDeltaPct: 0,
        lifeDelta: 0,
        esDelta: 0,
        ehpDelta: 0,
      });
    }

    // Legacy build that already contained a blank placeholder can still unallocate it cleanly
    const legacyBuild: Build = {
      ...build,
      tree: { ...build.tree, allocatedNodeIds: [...build.tree.allocatedNodeIds, 65349] },
    };
    store.setState({ build: legacyBuild, locale: 'zh-CN', treePaintMode: 'shared', calc: createEmptyCalcOutput(legacyBuild), past: [], future: [] });
    store.getState().unallocatePassiveNode(65349);
    expect(store.getState().build.tree.allocatedNodeIds).not.toContain(65349);
  });

  it('keeps single and batch computeNodePower in parity with store weapon-set detour around an unallocated Jewel Socket', () => {
    const ws1Chain = [59915, 7741, 42500, 59881, 28556, 16489, 48568, 26786, 18882, 29941, 28268, 61104];
    const build: Build = {
      ...store.getState().build,
      id: 'ws-detour-power-parity',
      game: 'poe2',
      level: 90,
      classId: 'Duelist',
      ascendancyId: '',
      activeWeaponSet: 1,
      items: {},
      equipped: {},
      skills: [],
      tree: {
        title: 'Default',
        treeVersion: '1_0',
        allocatedNodeIds: [50986],
        weaponSet1NodeIds: ws1Chain,
        weaponSet2NodeIds: [],
        weaponSet3NodeIds: [],
        masteryEffects: {},
      },
    };
    store.setState({ build, locale: 'en', treePaintMode: 'set1', calc: createEmptyCalcOutput(build), past: [], future: [] });

    // Target 33838 has a 2-step unrestricted path through unallocated Jewel Socket 60735,
    // and an 8-step legal weapon-set detour avoiding 60735.
    const before = calculateBuild(build);
    const singlePred = computeNodePower(build, 33838, before);
    const batchPred = computeNodePowerBatch(build, [33838], before).get(33838)!;

    store.getState().togglePassiveNode(33838);
    const afterBuild = store.getState().build;
    expect(afterBuild.tree.allocatedNodeIds).toEqual([50986]);
    expect(afterBuild.tree.weaponSet1NodeIds).not.toContain(60735);
    expect(afterBuild.tree.weaponSet1NodeIds).toContain(33838);

    const after = calculateBuild(afterBuild);
    expect(singlePred.dpsDelta).toBe(after.offence.totalDps - before.offence.totalDps);
    expect(batchPred.dpsDelta).toBe(after.offence.totalDps - before.offence.totalDps);
    expect(singlePred.lifeDelta).toBe(after.defence.life - before.defence.life);
    expect(batchPred.lifeDelta).toBe(after.defence.life - before.defence.life);
    expect(singlePred.ehpDelta).toBe(after.defence.effectiveHitPool - before.defence.effectiveHitPool);
    expect(batchPred.ehpDelta).toBe(after.defence.effectiveHitPool - before.defence.effectiveHitPool);
  });
});

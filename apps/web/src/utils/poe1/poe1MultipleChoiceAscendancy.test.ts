import fs from 'node:fs';
import path from 'node:path';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Build, Locale, PassiveTreeData } from '@webpob/core';
import {
  getAscendancyStartNodeId,
  hydrateCompactTree,
  registerTreeData,
  type CompactTreePayload,
} from '@webpob/data';
import { calculateBuild, computeNodePower, computeNodePowerBatch } from '@webpob/calc';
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
    useId: () => 'poe1-mco-test-id',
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

function loadPoe1Tree(): PassiveTreeData {
  const raw = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe1-tree-3_30.json'), 'utf8')) as CompactTreePayload;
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

describe('PoE 1 3_30 multiple-choice ascendancy mutual exclusion, point accounting, node-power, and tooltip badges', () => {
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
    tree = loadPoe1Tree();
    registerTreeData(tree);
    ({ useWebPobStore: store } = await import('../../store/useWebPobStore'));
    ({ PassiveTreeCanvas } = await import('../../components/PassiveTreeCanvas'));
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  function seedPoe1Build(opts: {
    classId: string;
    ascendancyId: string;
    secondaryAscendancyId?: string;
    locale?: Locale;
  }): Build {
    const startId = tree.classStartNodeIds[opts.classId]!;
    const ascStartId = getAscendancyStartNodeId(tree, opts.ascendancyId);
    const secStartId = opts.secondaryAscendancyId
      ? getAscendancyStartNodeId(tree, opts.secondaryAscendancyId)
      : undefined;
    const roots = [startId, ascStartId, secStartId].filter((id): id is number => id !== undefined);
    const build: Build = {
      ...store.getState().build,
      id: `poe1-mco-${opts.ascendancyId}`,
      game: 'poe1',
      level: 90,
      classId: opts.classId,
      ascendancyId: opts.ascendancyId,
      secondaryAscendancyId: opts.secondaryAscendancyId,
      items: {},
      equipped: {},
      skills: [],
      tree: {
        title: 'Default',
        treeVersion: '3_30',
        allocatedNodeIds: roots,
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        masteryEffects: {},
      },
    };
    hooks.slots.length = 0;
    hooks.refs.length = 0;
    store.setState({ build, locale: opts.locale ?? 'en', treePaintMode: 'shared', calc: createEmptyCalcOutput(build), past: [], future: [] });
    return build;
  }

  it('enforces mutual exclusion and 0 extra ascendancy points on Ascendant Witch Ascendancy (51782 -> 8281 / 10099 / 12597)', () => {
    seedPoe1Build({ classId: 'Scion', ascendancyId: 'Ascendant' });

    // Allocate Elementalist (8281) through Witch Ascendancy (51782)
    store.getState().togglePassiveNode(8281);
    let alloc = store.getState().build.tree.allocatedNodeIds;
    expect(alloc).toContain(51782);
    expect(alloc).toContain(8281);
    const beforeOut = calculateBuild(store.getState().build);
    const paidBefore = beforeOut.ascendancyPoints!;
    // Allocating 8281 must NOT count as an extra ascendancy point beyond the paid path up to 51782
    const withoutChild = {
      ...store.getState().build,
      tree: {
        ...store.getState().build.tree,
        allocatedNodeIds: alloc.filter((id) => id !== 8281),
      },
    };
    expect(paidBefore).toBe(calculateBuild(withoutChild).ascendancyPoints);

    // Switch to Occultist (12597): auto-deselects 8281, preserves 51782, keeps ascendancyPoints unchanged, and matches computeNodePower
    const singlePred = computeNodePower(store.getState().build, 12597, beforeOut);
    const batchPred = computeNodePowerBatch(store.getState().build, [12597], beforeOut).get(12597)!;

    store.getState().togglePassiveNode(12597);
    alloc = store.getState().build.tree.allocatedNodeIds;
    expect(alloc).toContain(51782);
    expect(alloc).toContain(12597);
    expect(alloc).not.toContain(8281);
    const afterOut = calculateBuild(store.getState().build);
    expect(afterOut.ascendancyPoints).toBe(paidBefore);
    expect(singlePred.lifeDelta).toBe(afterOut.defence.life - beforeOut.defence.life);
    expect(batchPred.lifeDelta).toBe(afterOut.defence.life - beforeOut.defence.life);
    expect(singlePred.esDelta).toBe(afterOut.defence.energyShield - beforeOut.defence.energyShield);
    expect(batchPred.esDelta).toBe(afterOut.defence.energyShield - beforeOut.defence.energyShield);

    // Unallocating parent 51782 cascades and prunes 12597
    store.getState().unallocatePassiveNode(51782);
    expect(store.getState().build.tree.allocatedNodeIds).not.toContain(51782);
    expect(store.getState().build.tree.allocatedNodeIds).not.toContain(12597);
  });

  it('enforces mutual exclusion and 0 extra ascendancy points on Assassin (46676) and Bloodline Aul (10696)', () => {
    // Assassin Assassination Style (46676): For the Jugular (18335) <-> Knife in the Back (21264)
    seedPoe1Build({ classId: 'Shadow', ascendancyId: 'Assassin' });
    store.getState().togglePassiveNode(18335);
    const ascBefore = calculateBuild(store.getState().build).ascendancyPoints;
    expect(store.getState().build.tree.allocatedNodeIds).toContain(46676);
    expect(store.getState().build.tree.allocatedNodeIds).toContain(18335);

    store.getState().togglePassiveNode(21264);
    expect(store.getState().build.tree.allocatedNodeIds).toContain(46676);
    expect(store.getState().build.tree.allocatedNodeIds).toContain(21264);
    expect(store.getState().build.tree.allocatedNodeIds).not.toContain(18335);
    expect(calculateBuild(store.getState().build).ascendancyPoints).toBe(ascBefore);

    // Bloodline Aul Legacy of the King (10696): 21785 <-> 43376
    seedPoe1Build({ classId: 'Marauder', ascendancyId: 'Juggernaut', secondaryAscendancyId: 'bloodline_aul' });
    store.getState().togglePassiveNode(21785);
    expect(store.getState().build.tree.allocatedNodeIds).toContain(10696);
    expect(store.getState().build.tree.allocatedNodeIds).toContain(21785);
    const blBefore = calculateBuild(store.getState().build);
    const blPred = computeNodePower(store.getState().build, 43376, blBefore);

    store.getState().togglePassiveNode(43376);
    expect(store.getState().build.tree.allocatedNodeIds).toContain(10696);
    expect(store.getState().build.tree.allocatedNodeIds).toContain(43376);
    expect(store.getState().build.tree.allocatedNodeIds).not.toContain(21785);
    const blAfter = calculateBuild(store.getState().build);
    expect(blAfter.ascendancyPoints).toBe(blBefore.ascendancyPoints);
    expect(blPred.lifeDelta).toBe(blAfter.defence.life - blBefore.defence.life);
  });

  it.each<[Locale, string]>([
    ['zh-CN', '多选一免费 · 不消耗升华点'],
    ['en', 'Free Choice · 0 Asc pts'],
    ['zh-TW', '多選一免費 · 不消耗昇華點'],
  ])('renders free-choice tooltip badge for PoE 1 multiple-choice option in %s', (locale, expectedBadge) => {
    seedPoe1Build({ classId: 'Scion', ascendancyId: 'Ascendant', locale });
    const render = () => {
      hooks.idx = 0;
      hooks.refIdx = 0;
      return PassiveTreeCanvas() as ReactElement<Record<string, unknown>>;
    };
    render();
    const nullSlots = hooks.slots.reduce<number[]>((acc, val, idx) => (val === null ? [...acc, idx] : acc), []);
    let tooltipHtml = '';
    for (const slotIdx of nullSlots) {
      const saved = hooks.slots[slotIdx];
      hooks.slots[slotIdx] = 8281;
      const view = render();
      const tooltip = findNode(view, (el) => el.props['data-testid'] === 'tree-node-tooltip');
      hooks.slots[slotIdx] = saved;
      if (tooltip) {
        const html = renderToStaticMarkup(tooltip);
        if (html.includes('poe2-free-choice-badge')) {
          tooltipHtml = html;
          break;
        }
      }
    }
    expect(tooltipHtml).toContain(expectedBadge);
  });
});

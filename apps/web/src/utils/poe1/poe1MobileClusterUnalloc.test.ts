import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build } from '@webpob/core';
import { createEmptyBuild, getTreeForGame, hydrateCompactTree, registerTreeData, registerClusterNotables } from '@webpob/data';
import { localizeStatLine, toTraditionalZh } from '@webpob/i18n';
import { createEmptyCalcOutput } from '../emptyCalcOutput';
import { synthesizePoE1ClusterSubgraphs, type VisualClusterNode } from './clusterSubgraphLayout';

// Run real canvas gestures and store history; browser-only painting effects are inert.
const hooks = vi.hoisted(() => ({ cursor: 0, slots: [] as any[] }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) hooks.slots[index] = typeof initial === 'function' ? initial() : initial;
    return [hooks.slots[index], (value: any) => { hooks.slots[index] = typeof value === 'function' ? value(hooks.slots[index]) : value; }];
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
}));
vi.mock('../../store/useWebPobStore', async original => {
  const actual = await original<typeof import('../../store/useWebPobStore')>();
  return { ...actual, useWebPobStore: Object.assign(() => actual.useWebPobStore.getState(), actual.useWebPobStore) };
});
vi.mock('../../workers/calcWorkerClient', () => ({
  calculateBuildInWorker: vi.fn(async (build: Build) => createEmptyCalcOutput(build)),
}));
import { useWebPobStore as store } from '../../store/useWebPobStore';
import { PassiveTreeCanvas } from '../../components/PassiveTreeCanvas';

let rendered: any;
const surface = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 390, height: 844 }), clientWidth: 390, clientHeight: 844 };
const elements = (node: any): any[] => !node || typeof node !== 'object' ? [] : Array.isArray(node) ? node.flatMap(elements) : [node, ...elements(node.props?.children)];
const content = (node: any): string => Array.isArray(node) ? node.map(content).join(' ') : node && typeof node === 'object' ? content(node.props?.children) : String(node ?? '');
const byId = (id: string) => elements(rendered).find(node => node.props?.['data-testid'] === id);
const canvas = () => elements(rendered).find(node => node.type === 'canvas');
function render() {
  hooks.cursor = 0;
  rendered = PassiveTreeCanvas();
  rendered.props.ref.current = surface;
  canvas().props.ref.current = surface;
}
function inspect(node: VisualClusterNode, gesture: 'mouse' | 'touch') {
  // Pan the real camera so the selected cluster node lies at the mobile canvas center.
  const event = { currentTarget: surface, clientX: 195, clientY: 422, button: 0, ctrlKey: false, metaKey: false };
  canvas().props.onMouseDown(event);
  canvas().props.onMouseMove({ ...event, clientX: 195 - node.x * 0.08, clientY: 422 - node.y * 0.08 });
  canvas().props.onMouseUp(event);
  render();
  if (gesture === 'mouse') {
    canvas().props.onMouseDown(event);
    canvas().props.onMouseUp(event);
  } else {
    const touch = { currentTarget: surface, touches: [event], changedTouches: [event] };
    canvas().props.onTouchStart(touch);
    canvas().props.onTouchEnd({ ...touch, touches: [] });
  }
  render();
}

beforeEach(() => {
  hooks.cursor = 0; hooks.slots = [];
  vi.stubGlobal('window', { innerWidth: 390 });
  registerTreeData(hydrateCompactTree(JSON.parse(fs.readFileSync(new URL('../../../public/data/poe1-tree-3_30.json', import.meta.url), 'utf8'))));
  registerClusterNotables(JSON.parse(fs.readFileSync(new URL('../../../public/data/poe1-clusters.json', import.meta.url), 'utf8')));
  const build = createEmptyBuild('poe1');
  build.tree.treeVersion = '3_30';
  build.tree.allocatedNodeIds = [54447, 32763];
  store.setState({ build, past: [], future: [], canUndo: false, canRedo: false, treePaintMode: 'shared', ensureOfficialDataLoaded: vi.fn(async () => {}) });
  store.getState().socketJewel(32763, {
    id: 'synthetic-cluster', name: 'Synthetic Cluster', baseName: 'Large Cluster Jewel', rarity: 'RARE', slotType: 'Any', quality: 0,
    implicits: ['Adds 8 Passive Skills', '2 Added Passive Skills are Jewel Sockets', 'Added Small Passive Skills grant: 12% increased Fire Damage'],
    explicits: ['1 Added Passive Skill is Cremator'],
  });
  store.setState({ past: [], future: [], canUndo: false, canRedo: false, calc: createEmptyCalcOutput(store.getState().build) });
});
afterEach(() => vi.unstubAllGlobals());

describe('mobile PoE 1 cluster inspection and explicit unallocation', () => {
  for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
    for (const gesture of ['mouse', 'touch'] as const) {
      it.each(['small', 'notable'] as const)(`${locale} ${gesture} preserves allocated %s until explicit removal, prunes downstream nodes and supports undo`, kind => {
        const build = store.getState().build;
        const tree = getTreeForGame('poe1', '3_30');
        const graph = synthesizePoE1ClusterSubgraphs(build, tree)[0]!;
        const target = graph.nodes.find(node => node.kind === kind)!;
        expect(target).toBeDefined();
        // Allocate just one branch through the target, avoiding the ring's alternate route.
        const adjacency = new Map<number, number[]>();
        for (const edge of graph.connectors) {
          adjacency.set(edge.fromId, [...(adjacency.get(edge.fromId) ?? []), edge.toId]);
          adjacency.set(edge.toId, [...(adjacency.get(edge.toId) ?? []), edge.fromId]);
        }
        const paths = new Map<number, number[]>([[graph.parentSocketId, [graph.parentSocketId]]]);
        for (const [id, path] of paths) {
          for (const next of adjacency.get(id) ?? []) if (!paths.has(next)) paths.set(next, [...path, next]);
        }
        const branch = paths.get(target.id)!;
        const downstream = adjacency.get(target.id)!.find(id => !branch.includes(id))!;
        expect(downstream).toBeDefined();
        const allocated = [...branch.slice(1), downstream];
        const before = { ...build, tree: { ...build.tree, allocatedNodeIds: [54447, 32763, ...allocated.filter(id => id < 65536)], clusterNodeIds: allocated.filter(id => id >= 65536) } };
        store.setState({ build: before, locale });
        render();
        inspect(target, gesture);
        expect(store.getState().build).toBe(before);
        expect(store.getState().past).toEqual([]);
        const card = byId('mobile-node-detail-card');
        expect(card).toBeDefined();
        const title = locale === 'en' ? target.name : locale === 'zh-TW' ? toTraditionalZh(target.nameZh!) : target.nameZh;
        expect(content(card)).toContain(title);
        const stat = locale === 'en' ? target.stats[0]! : locale === 'zh-TW'
          ? toTraditionalZh(target.statsZh?.[0] ?? localizeStatLine(target.stats[0]!, locale))
          : target.statsZh?.[0] ?? localizeStatLine(target.stats[0]!, locale);
        expect(content(card)).toContain(stat);
        expect(byId('mobile-node-unallocate-btn')).toBeDefined();
        byId('mobile-node-unallocate-btn').props.onClick();
        render();
        const after = store.getState().build.tree;
        expect([...after.allocatedNodeIds, ...(after.clusterNodeIds ?? [])]).not.toContain(target.id);
        expect([...after.allocatedNodeIds, ...(after.clusterNodeIds ?? [])]).not.toContain(downstream);
        expect(after.allocatedNodeIds).toContain(32763);
        expect(after.socketedJewels).toEqual(before.tree.socketedJewels);
        expect(byId('mobile-node-detail-card')).toBeUndefined();
        store.getState().undo();
        expect(store.getState().build).toBe(before);
      });
    }
  }
});

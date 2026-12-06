import { describe, expect, it } from 'vitest';
import type { PassiveNode, PassiveTreeData } from '@webpob/core';
import {
  computeAllocatedCamera,
  computeMainTreeCenterCamera,
  shouldAutoPanToAscendancy,
} from './treeCameraFocus';

function makeSyntheticPoe1Tree(): PassiveTreeData {
  const nodes: Record<number, PassiveNode> = {
    // Ranger start + main tree nodes on the right/bottom-right quadrant
    100: { id: 100, name: { en: 'Ranger', zh: '游侠' }, kind: 'start', x: 2400, y: 1400, stats: [], adjacent: [101], classStartId: 'Ranger' },
    101: { id: 101, name: { en: 'Dexterity', zh: '敏捷' }, kind: 'small', x: 2800, y: 1600, stats: [], adjacent: [100, 102] },
    102: { id: 102, name: { en: 'Heartseeker', zh: '穿心' }, kind: 'notable', x: 3200, y: 1800, stats: [], adjacent: [101] },
    // Primary ascendancy (Deadeye)
    200: { id: 200, name: { en: 'Deadeye', zh: '锐眼' }, kind: 'start', x: 10000, y: 2000, stats: [], adjacent: [201], ascendancyId: 'Deadeye' },
    201: { id: 201, name: { en: 'Tailwind', zh: '顺风' }, kind: 'notable', x: 10200, y: 2100, stats: [], adjacent: [200], ascendancyId: 'Deadeye' },
    // Isolated Bloodline panel far south
    542: { id: 542, name: { en: 'Aul Bloodline', zh: '奥尔血脉' }, kind: 'small', x: -6750, y: 12000, stats: [], adjacent: [16350], ascendancyId: 'bloodline_aul' },
    16350: { id: 16350, name: { en: 'Charge Duration', zh: '充能时间' }, kind: 'small', x: -6890, y: 12081, stats: [], adjacent: [542], ascendancyId: 'bloodline_aul' },
    // Hidden off-canvas anoint notable
    5574: { id: 5574, name: { en: 'Force of Darkness', zh: '暗影之力' }, kind: 'notable', x: -99999, y: -99999, stats: [], adjacent: [] },
  };
  return {
    game: 'poe1',
    version: '3_30',
    isOfficialFull: true,
    nodes,
    classStartNodeIds: { Ranger: 100 },
  };
}

describe('treeCameraFocus', () => {
  it('never auto-pans to Bloodline/Ascendancy when importing or switching builds/specs, only on manual dropdown change', () => {
    // Importing Issue #2 build (build.id changes while secondaryAscendancyId goes "" -> "bloodline_aul")
    expect(
      shouldAutoPanToAscendancy('sample-poe1-arc:poe1:0', 'imported_123:poe1:0', '', 'bloodline_aul'),
    ).toBe(false);
    // Switching game or tree spec
    expect(
      shouldAutoPanToAscendancy('b1:poe1:0', 'b1:poe1:1', '', 'bloodline_aul'),
    ).toBe(false);
    // Clearing bloodline back to None
    expect(
      shouldAutoPanToAscendancy('b1:poe1:0', 'b1:poe1:0', 'bloodline_aul', ''),
    ).toBe(false);
    // Manual user selection of a Bloodline inside the same build/game/spec -> should pan
    expect(
      shouldAutoPanToAscendancy('b1:poe1:0', 'b1:poe1:0', '', 'bloodline_aul'),
    ).toBe(true);
    expect(
      shouldAutoPanToAscendancy('b1:poe1:0', 'b1:poe1:0', 'bloodline_aul', 'bloodline_lycia'),
    ).toBe(true);
  });

  it('centers initial main-tree camera on allocated main-tree nodes, ignoring Bloodline and off-canvas nodes', () => {
    const tree = makeSyntheticPoe1Tree();
    const cam = computeMainTreeCenterCamera({
      tree,
      game: 'poe1',
      classId: 'Ranger',
      allocatedNodeIds: [100, 101, 102, 200, 201, 542, 5574],
      isOfficialFull: true,
    });
    const worldX = -cam.x / cam.zoom;
    const worldY = -cam.y / cam.zoom;
    // Centroid of main-tree nodes (100, 101, 102) = (2800, 1600), nowhere near Aul Bloodline (-6750, 12000)
    expect(worldX).toBeCloseTo(2800, 1);
    expect(worldY).toBeCloseTo(1600, 1);
  });

  it('falls back to class start node when no main-tree passives are allocated', () => {
    const tree = makeSyntheticPoe1Tree();
    const cam = computeMainTreeCenterCamera({
      tree,
      game: 'poe1',
      classId: 'Ranger',
      allocatedNodeIds: [542],
      isOfficialFull: true,
    });
    expect(-cam.x / cam.zoom).toBeCloseTo(2400, 1);
    expect(-cam.y / cam.zoom).toBeCloseTo(1400, 1);
  });

  it('frames main-tree allocated nodes on initial mobile load without stretching to isolated Bloodline panel', () => {
    const tree = makeSyntheticPoe1Tree();
    const visibleNodeMap = new Map(Object.values(tree.nodes).map((n) => [n.id, n]));
    const cam = computeAllocatedCamera({
      tree,
      visibleNodeMap,
      game: 'poe1',
      allocatedNodeIds: [100, 101, 102, 200, 201, 542, 5574],
      secondaryAscStartNodeId: 542,
      bloodlineAllocatedCount: 0,
      preferMainTreeOnly: true,
      viewportWidth: 390,
      viewportHeight: 744,
      isOfficialFull: true,
      padWorld: 640,
    });
    expect(cam).not.toBeNull();
    const worldX = -cam!.x / cam!.zoom;
    const worldY = -cam!.y / cam!.zoom;
    // Framed strictly around main tree nodes [2400..3200, 1400..1800] -> center (2800, 1600)
    expect(worldX).toBeCloseTo(2800, 1);
    expect(worldY).toBeCloseTo(1600, 1);
  });
});

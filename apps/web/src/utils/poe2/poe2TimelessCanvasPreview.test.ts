import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { TimelessJewelDataset } from '@webpob/core';
import {
  createEmptyBuild,
  hydrateCompactTree,
  registerTimelessJewelData,
  registerTreeData,
  type CompactTreePayload,
} from '@webpob/data';
import { resolveActivePoe2TimelessContexts } from './poe2ConqueredNotables';
import { buildPoe2TimelessNodeAnnotations } from './poe2TimelessNodeTooltip';
import {
  buildPoe2TimelessPreviewBuild,
  computeDockedTimelessCamera,
  resolvePoe2TimelessPreviewRing,
} from './poe2TimelessCanvasPreview';
import { createPoe2TimelessJewelItem, equipPoe2TimelessFinderItem } from './poe2TimelessFinderHelpers';

const readData = <T,>(file: string): T =>
  JSON.parse(readFileSync(new URL(`../../../public/data/${file}`, import.meta.url), 'utf8'));
const tree = hydrateCompactTree(readData<CompactTreePayload>('poe2-tree-1_0.json'));
const dataset = readData<TimelessJewelDataset>('poe2-timeless-jewels.json');

beforeAll(() => {
  registerTreeData(tree);
  registerTimelessJewelData('poe2', dataset);
});

describe('PoE 2 Timeless Canvas preview & docked camera framing', () => {
  it('centers the socket or focused notable in the open right-hand canvas beside a docked drawer', () => {
    const socket = tree.nodes[344]!;
    const docked = computeDockedTimelessCamera({
      targetX: socket.x,
      targetY: socket.y,
      viewportWidth: 1140,
      viewportHeight: 800,
      drawerWidthPx: 480,
      mode: 'socket_radius',
      worldRadiusPx: 1650,
      isOfficialFull: true,
    });
    // Screen X = viewportW / 2 + camera.x + worldX * zoom -> must land at 480 + (1140 - 480) / 2 = 810.
    const screenX = 1140 / 2 + docked.x + socket.x * docked.zoom;
    const screenY = 800 / 2 + docked.y + socket.y * docked.zoom;
    expect(screenX).toBeCloseTo(480 + (1140 - 480) / 2, 5);
    expect(screenY).toBeCloseTo(400, 5);
    expect(docked.zoom).toBeGreaterThanOrEqual(0.11);
    expect(docked.zoom).toBeLessThanOrEqual(0.34);

    const focused = computeDockedTimelessCamera({
      targetX: socket.x + 400,
      targetY: socket.y - 200,
      viewportWidth: 1140,
      viewportHeight: 800,
      drawerWidthPx: 480,
      mode: 'node_focus',
      worldRadiusPx: 1650,
      isOfficialFull: true,
    });
    expect(focused.zoom).toBeGreaterThan(docked.zoom);
    expect(1140 / 2 + focused.x + (socket.x + 400) * focused.zoom).toBeCloseTo(810, 5);
  });

  it('builds a non-mutating virtual preview build that resolves real Timeless icons & overrides even when another Historic jewel is equipped', () => {
    let build = createEmptyBuild('poe2');
    build.classId = 'Ranger';
    build.tree.treeVersion = '1_0';
    build.tree.allocatedNodeIds = [tree.classStartNodeIds.Ranger!];
    // Equip a competing Heroic Tragedy in another socket (#31683) to prove virtual preview overrides Historic limit cleanly.
    const competing = createPoe2TimelessJewelItem({ jewelKey: 'heroicTragedy', seed: 1000, conqueror: 'Vorana', dataset });
    build = equipPoe2TimelessFinderItem(build, 31683, competing, dataset, tree);
    const originalAllocatedCount = build.tree.allocatedNodeIds.length;
    const originalSocketedKeys = Object.keys(build.tree.socketedJewels ?? {});

    const built = buildPoe2TimelessPreviewBuild(
      build,
      {
        socketNodeId: 344,
        jewelKey: 'undyingHate',
        targetNodeIds: [],
        previewSeed: { seed: 12345, conqueror: 'Kurgal', desecratedOverrideNames: ['Spiritkeeper'] },
      },
      tree,
      dataset,
    );
    expect(built).not.toBeNull();
    // Original build was NEVER mutated!
    expect(build.tree.allocatedNodeIds).toHaveLength(originalAllocatedCount);
    expect(Object.keys(build.tree.socketedJewels ?? {})).toEqual(originalSocketedKeys);

    // Virtual preview resolves live contexts & official icon annotations even on an unallocated/disconnected socket #344!
    const contexts = resolveActivePoe2TimelessContexts(built!.previewBuild, tree, { forceSocketNodeIds: [344] });
    expect(contexts.some(c => c.socketNodeId === 344 && c.parsed.seed === 12345)).toBe(true);
    const annotations = buildPoe2TimelessNodeAnnotations(built!.previewBuild, tree, contexts);
    expect(annotations.size).toBeGreaterThan(10);
    expect([...annotations.values()].some(ann => ann.newNameEn === 'Spiritkeeper')).toBe(true);
    expect([...annotations.values()].some(ann => ann.iconKey === 'AbyssJewelNode')).toBe(true);

    // Preview ring resolves exact Very Large radius with faction-authentic Abyssal / Kalguuran theme
    const abyssRing = resolvePoe2TimelessPreviewRing(tree, { socketNodeId: 344, jewelKey: 'undyingHate', targetNodeIds: [] });
    expect(abyssRing).toMatchObject({ nodeId: 344, label: 'Very Large', timelessTheme: 'abyss', color: '#a3e635' });
    expect(abyssRing!.radius).toBeGreaterThan(1000);
    const kalguurRing = resolvePoe2TimelessPreviewRing(tree, { socketNodeId: 344, jewelKey: 'heroicTragedy', targetNodeIds: [] });
    expect(kalguurRing).toMatchObject({ nodeId: 344, label: 'Very Large', timelessTheme: 'kalguur', color: '#38bdf8' });
  });

  it('fits the full Very Large radius circle inside a narrow 1024px opening without clipping and centers on the exact measured drawer edge', () => {
    const socket = tree.nodes[28544]!;
    // 1024x860 with 288px stats sidebar -> 736px canvas, 440px drawer + 8px padding = 448px edge -> 288px open width.
    const cam = computeDockedTimelessCamera({
      targetX: socket.x,
      targetY: socket.y,
      viewportWidth: 736,
      viewportHeight: 800,
      drawerWidthPx: 448,
      mode: 'socket_radius',
      worldRadiusPx: 1260,
      isOfficialFull: true,
    });
    const screenX = 736 / 2 + cam.x + socket.x * cam.zoom;
    expect(screenX).toBeCloseTo(448 + (736 - 448) / 2, 5);
    // Rendered diameter (2 * 1260 * zoom) must fit comfortably inside the 288px uncovered canvas width.
    expect(1260 * 2 * cam.zoom).toBeLessThan(288);
  });
});

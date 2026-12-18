import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  getGemById,
  getTreeForGame,
  hydrateCompactTree,
  registerBaseItems,
  registerClassesData,
  registerGemsData,
  registerTreeData,
  setLatestTreeVersion,
  type CompactTreePayload,
} from '@webpob/data';
import { xmlToBuild } from '@webpob/codec';
import { calculateBuild } from '@webpob/calc';
import { CURATED_PRESETS, PRESET_XML } from './curatedPresets';

const readPublicJson = <T>(fileName: string): T =>
  JSON.parse(
    fs.readFileSync(new URL(`../../public/data/${fileName}`, import.meta.url), 'utf8'),
  ) as T;

beforeAll(() => {
  registerClassesData('poe1', readPublicJson('poe1-classes.json'));
  registerClassesData('poe2', readPublicJson('poe2-classes.json'));
  registerTreeData(hydrateCompactTree(readPublicJson<CompactTreePayload>('poe1-tree-3_30.json')));
  registerTreeData(hydrateCompactTree(readPublicJson<CompactTreePayload>('poe2-tree-1_0.json')));
  setLatestTreeVersion('poe1', '3_30');
  setLatestTreeVersion('poe2', '1_0');
  registerGemsData('poe1', readPublicJson('poe1-gems.json'));
  registerGemsData('poe2', readPublicJson('poe2-gems.json'));
  registerBaseItems(readPublicJson('poe1-bases.json'));
  registerBaseItems(readPublicJson('poe2-bases.json'));
});

describe('CURATED_PRESETS contract (PoE 1 3.30 & PoE 2 1.0)', () => {
  it('targets PoE 2 1.0 for every PoE 2 preset (zero legacy 0.5 templates) and PoE 1 3.30 for every PoE 1 preset', () => {
    const poe2Presets = CURATED_PRESETS.filter((p) => p.game === 'poe2');
    const poe1Presets = CURATED_PRESETS.filter((p) => p.game === 'poe1');
    expect(poe2Presets.length).toBeGreaterThanOrEqual(5);
    expect(poe1Presets.length).toBeGreaterThanOrEqual(3);

    for (const preset of CURATED_PRESETS) {
      const xml = PRESET_XML[preset.id];
      expect(xml, `missing XML for ${preset.id}`).toBeTruthy();
      if (preset.game === 'poe2') {
        expect(preset.versionLabel).toBe('PoE 2 · 1.0');
        expect(xml).toContain('treeVersion="1_0"');
        expect(xml).not.toContain('treeVersion="0_5"');
      } else {
        expect(preset.versionLabel).toBe('PoE 1 · 3.30');
        expect(xml).toContain('treeVersion="3_30"');
      }
    }
  });

  it('imports, connects on official trees, resolves all gems, and calculates positive DPS/EHP for every preset', () => {
    for (const preset of CURATED_PRESETS) {
      const xml = PRESET_XML[preset.id]!;
      const build = xmlToBuild(xml);
      expect(build.game, preset.id).toBe(preset.game);
      expect(build.tree.treeVersion, preset.id).toBe(preset.game === 'poe2' ? '1_0' : '3_30');

      const tree = getTreeForGame(build.game, build.tree.treeVersion);
      const startId = tree.classStartNodeIds[build.classId];
      expect(startId, `${preset.id} start node`).toBeDefined();

      const allocatedSet = new Set(build.tree.allocatedNodeIds);
      const mainAllocated = build.tree.allocatedNodeIds.filter((id) => !tree.nodes[id]?.ascendancyId);
      const ascAllocated = build.tree.allocatedNodeIds.filter((id) => Boolean(tree.nodes[id]?.ascendancyId));

      // Every allocated node exists on the official tree
      for (const id of build.tree.allocatedNodeIds) {
        expect(tree.nodes[id], `${preset.id} missing node ${id}`).toBeDefined();
      }

      // Main tree nodes are 100% connected to the class start node
      const visitedMain = new Set<number>([startId!]);
      const queue = [startId!];
      while (queue.length > 0) {
        const cur = queue.shift()!;
        for (const adj of tree.nodes[cur]?.adjacent ?? []) {
          if (allocatedSet.has(adj) && !tree.nodes[adj]?.ascendancyId && !visitedMain.has(adj)) {
            visitedMain.add(adj);
            queue.push(adj);
          }
        }
      }
      const disconnectedMain = mainAllocated.filter((id) => !visitedMain.has(id));
      expect(disconnectedMain, `${preset.id} disconnected main nodes`).toEqual([]);

      // PoE 2 presets also include connected ascendancy nodes
      if (preset.game === 'poe2') {
        expect(ascAllocated.length, `${preset.id} ascendancy nodes`).toBeGreaterThanOrEqual(5);
        const ascStart = ascAllocated.find(
          (id) => tree.nodes[id]?.name.en === build.ascendancyId || tree.nodes[id]?.kind === 'start',
        );
        expect(ascStart, `${preset.id} ascendancy start`).toBeDefined();
        const visitedAsc = new Set<number>([ascStart!]);
        const aq = [ascStart!];
        while (aq.length > 0) {
          const cur = aq.shift()!;
          for (const adj of tree.nodes[cur]?.adjacent ?? []) {
            if (allocatedSet.has(adj) && tree.nodes[adj]?.ascendancyId === build.ascendancyId && !visitedAsc.has(adj)) {
              visitedAsc.add(adj);
              aq.push(adj);
            }
          }
        }
        const disconnectedAsc = ascAllocated.filter((id) => !visitedAsc.has(id));
        expect(disconnectedAsc, `${preset.id} disconnected ascendancy nodes`).toEqual([]);
      }

      // Every gem resolves cleanly on the target tree version
      for (const sg of build.skills) {
        for (const g of sg.gems) {
          const resolved = getGemById(build.game, g.gemId, build.tree.treeVersion);
          expect(resolved, `${preset.id} unresolved gem ${g.gemId}`).toBeDefined();
        }
      }

      const calc = calculateBuild(build);
      expect(calc.offence.totalDps, `${preset.id} DPS`).toBeGreaterThan(0);
      expect(calc.defence.effectiveHitPool, `${preset.id} EHP`).toBeGreaterThan(0);
    }
  });

  it('uses authentic zh-TW terminology in preset tags', () => {
    const duelist = CURATED_PRESETS.find((p) => p.id === 'poe2-duelist-master-at-arms')!;
    const elementalist = CURATED_PRESETS.find((p) => p.id === 'poe1-elementalist-arc')!;
    expect(duelist.tagsZhTw).toContain('百藝大師');
    expect(duelist.tagsZhTw).not.toContain('多面大師');
    expect(elementalist.tagsZhTw).toContain('開荒友善');
    expect(elementalist.tagsZhTw).not.toContain('開荒友好');
  });
});

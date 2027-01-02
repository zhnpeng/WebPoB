import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, Item, TimelessJewelDataset } from '@webpob/core';
import {
  createEmptyBuild,
  hydrateCompactTree,
  registerTimelessJewelData,
  registerTreeData,
  type CompactTreePayload,
} from '@webpob/data';
import { runCalcSetup } from '../calcSetup.js';
import { computePoe2BuildTribute } from './poe2TimelessTribute.js';

const dataDir = path.resolve(import.meta.dirname, '../../../../apps/web/public/data');
const readData = <T>(file: string): T => JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8'));

const tree = hydrateCompactTree(readData<CompactTreePayload>('poe2-tree-1_0.json'));
const dataset = readData<TimelessJewelDataset>('poe2-timeless-jewels.json');

// Connected Titan route to Jewel Socket #36044 (base Tribute = 18: 1 attribute small +3, 3 regular smalls +5 each).
const TITAN_BASE_ROUTE = [
  47175, 38646, 23570, 41031, 54232, 16168, 25374, 45969, 28510, 10247,
  28370, 63526, 48635, 21755, 56608, 56978, 21274, 1019, 45037, 9736,
  61318, 2843, 36044,
];
// Connected Titan ascendancy path through Hulking Form (#30115: 50% increased effect of Small Passive Skills -> +5 becomes +7).
const HULKING_FORM_ROUTE = [32534, 19424, 60634, 27418, 30115];

function makeUndyingHate(extraExplicits: string[] = []): Item {
  return {
    id: 'undying-hate',
    name: 'Undying Hate',
    baseName: 'Timeless Jewel',
    rarity: 'UNIQUE',
    slotType: 'Any',
    quality: 0,
    implicits: [],
    explicits: [
      'Glorifying the defilement of 18850 souls in tribute to Amanamu',
      'Passives in radius are Conquered by the Abyssals',
      ...extraExplicits,
    ],
  };
}

function makeTitanBuild(allocatedNodeIds: number[], jewel: Item | null = makeUndyingHate()): Build {
  const build = createEmptyBuild('poe2');
  build.classId = 'Warrior';
  build.ascendancyId = 'Titan';
  build.level = 90;
  build.tree.treeVersion = '1_0';
  build.tree.allocatedNodeIds = [...allocatedNodeIds];
  if (jewel) {
    build.items[jewel.id] = jewel;
    build.tree.socketedJewels = { 36044: jewel.id };
  }
  return build;
}

describe('computePoe2BuildTribute engine parity', () => {
  beforeAll(() => {
    registerTreeData(tree);
    registerTimelessJewelData('poe2', dataset);
  });

  it('matches runCalcSetup for base route (18), Titan Hulking Form (24), and disconnected imported node pruning (18)', () => {
    const baseBuild = makeTitanBuild(TITAN_BASE_ROUTE);
    const baseEngine = runCalcSetup(baseBuild).db.getEvalContext().stats.Tribute ?? 0;
    expect(baseEngine).toBe(18);
    expect(computePoe2BuildTribute(baseBuild, tree)).toEqual({ active: true, total: baseEngine });

    const hulkingBuild = makeTitanBuild([...TITAN_BASE_ROUTE, ...HULKING_FORM_ROUTE]);
    const hulkingEngine = runCalcSetup(hulkingBuild).db.getEvalContext().stats.Tribute ?? 0;
    expect(hulkingEngine).toBe(24);
    expect(computePoe2BuildTribute(hulkingBuild, tree)).toEqual({ active: true, total: hulkingEngine });

    // Unreachable/disconnected node #5295 inside radius must be pruned just like runCalcSetup.
    const orphanBuild = makeTitanBuild([...TITAN_BASE_ROUTE, 5295]);
    const orphanEngine = runCalcSetup(orphanBuild).db.getEvalContext().stats.Tribute ?? 0;
    expect(orphanEngine).toBe(18);
    expect(computePoe2BuildTribute(orphanBuild, tree)).toEqual({ active: true, total: orphanEngine });
  });

  it('matches runCalcSetup with desecrated Tribute grants, Disciple of Darkness (+20% Tribute), and active weapon-set nodes', () => {
    const boosted = makeTitanBuild(
      [...TITAN_BASE_ROUTE, ...HULKING_FORM_ROUTE],
      makeUndyingHate(['{desecrated}Conquered Attribute Passive Skills also grant +4 to Tribute']),
    );
    boosted.tree.nodeOverrides = {
      2843: {
        name: 'Disciple of Darkness',
        stats: ['20% increased Tribute'],
        conqueredBy: 'Undying Hate:Amanamu:18850:36044',
      },
    };
    const boostedEngine = runCalcSetup(boosted).db.getEvalContext().stats.Tribute ?? 0;
    expect(boostedEngine).toBe(Math.floor((24 + 4) * 1.2));
    expect(computePoe2BuildTribute(boosted, tree)).toEqual({ active: true, total: boostedEngine });

    // Weapon-set-only small node #21438 (adjacent to #1019) counts only on active set 1.
    const wsBuild = makeTitanBuild(TITAN_BASE_ROUTE);
    wsBuild.tree.weaponSet1NodeIds = [21438];
    wsBuild.activeWeaponSet = 1;
    const set1Engine = runCalcSetup(wsBuild).db.getEvalContext().stats.Tribute ?? 0;
    expect(set1Engine).toBe(23);
    expect(computePoe2BuildTribute(wsBuild, tree)).toEqual({ active: true, total: set1Engine });

    wsBuild.activeWeaponSet = 2;
    const set2Engine = runCalcSetup(wsBuild).db.getEvalContext().stats.Tribute ?? 0;
    expect(set2Engine).toBe(18);
    expect(computePoe2BuildTribute(wsBuild, tree)).toEqual({ active: true, total: set2Engine });
  });

  it('supports valid 0 Tribute, Heroic Tragedy inactivity, and forceSocketNodeIds preview without counting unreachable nodes', () => {
    const heroicBuild = makeTitanBuild(TITAN_BASE_ROUTE, {
      id: 'heroic',
      name: 'Heroic Tragedy',
      baseName: 'Timeless Jewel',
      rarity: 'UNIQUE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: ['Remembrancing 2500 songworthy deeds by the line of Medved'],
    });
    expect(computePoe2BuildTribute(heroicBuild, tree)).toEqual({ active: false, total: 0 });

    // Virtual Finder preview on an unallocated socket (#36044) with zero reachable nodes in radius -> valid 0.
    const unallocSocketBuild = makeTitanBuild([47175, 5295], makeUndyingHate());
    expect(computePoe2BuildTribute(unallocSocketBuild, tree)).toEqual({ active: false, total: 0 });
    expect(computePoe2BuildTribute(unallocSocketBuild, tree, { forceSocketNodeIds: [36044] })).toEqual({
      active: true,
      total: 0,
    });
  });

  it('enforces version-aware Historic limits identically to runCalcSetup on historical 0_5 and solver-backed 1_0 trees', () => {
    const legacyTree = hydrateCompactTree(readData<CompactTreePayload>('poe2-tree-0_5.json'));
    registerTreeData(legacyTree);
    try {
      const legacyRoute = [
        54447, 4739, 22419, 18407, 47555, 53697, 3041, 19240, 46358, 30979,
        44733, 1433, 31238, 48552, 7960, 50423, 38856, 49357, 32194, 55933,
        22558, 51052, 22616, 17468, 53405, 27373, 16725, 36629, 51921, 13241,
        48670, 41646, 7628, 28370, 63526, 48635, 21755, 54127,
      ];
      const legacyBuild = createEmptyBuild('poe2');
      legacyBuild.classId = 'Witch';
      legacyBuild.ascendancyId = 'Infernalist';
      legacyBuild.level = 90;
      legacyBuild.tree.treeVersion = '0_5';
      legacyBuild.tree.allocatedNodeIds = legacyRoute;
      legacyBuild.config.rawInputs = { ...legacyBuild.config.rawInputs, ignoreJewelLimits: true };
      legacyBuild.items.heroic = {
        id: 'heroic',
        name: 'Heroic Tragedy',
        baseName: 'Timeless Jewel',
        rarity: 'UNIQUE',
        slotType: 'Any',
        quality: 0,
        implicits: [],
        explicits: ['Remembrancing 2500 songworthy deeds by the line of Medved'],
      };
      legacyBuild.items.undying = makeUndyingHate();
      // Lower socket #7960 (Heroic Tragedy) wins on historical 0_5 even with ignoreJewelLimits saved.
      legacyBuild.tree.socketedJewels = { 7960: 'heroic', 54127: 'undying' };
      const legacyEngine = runCalcSetup(legacyBuild).db.getEvalContext().stats.Tribute ?? 0;
      expect(legacyEngine).toBe(0);
      expect(computePoe2BuildTribute(legacyBuild, legacyTree)).toEqual({ active: false, total: 0 });
    } finally {
      registerTreeData(tree);
    }

    // On solver-backed 1_0 tree, ignoreJewelLimits allows the second Historic jewel (#36044 Undying Hate) to activate.
    const twoHistoric10 = makeTitanBuild([...TITAN_BASE_ROUTE, 28544]);
    twoHistoric10.items.heroic = {
      id: 'heroic',
      name: 'Heroic Tragedy',
      baseName: 'Timeless Jewel',
      rarity: 'UNIQUE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: ['Remembrancing 2500 songworthy deeds by the line of Medved'],
    };
    // Connect socket #28544 (id < 36044) via shortest reachable path from Titan start (#47175) so both sockets are active.
    const bfs = (from: number, to: number): number[] => {
      const q: number[][] = [[from]];
      const seen = new Set<number>([from]);
      while (q.length) {
        const pathIds = q.shift()!;
        const cur = pathIds[pathIds.length - 1]!;
        if (cur === to) return pathIds;
        for (const nxt of tree.nodes[cur]?.adjacent ?? []) {
          if (!seen.has(nxt) && !tree.nodes[nxt]?.ascendancyId) {
            seen.add(nxt);
            q.push([...pathIds, nxt]);
          }
        }
      }
      return [];
    };
    twoHistoric10.tree.allocatedNodeIds = [...new Set([...TITAN_BASE_ROUTE, ...bfs(47175, 28544)])];
    twoHistoric10.tree.socketedJewels = { 28544: 'heroic', 36044: 'undying-hate' };

    // Default Historic limit: lower socket #28544 (Heroic Tragedy) wins -> Undying Hate excluded.
    expect(runCalcSetup(twoHistoric10).db.getEvalContext().stats.Tribute ?? 0).toBe(0);
    expect(computePoe2BuildTribute(twoHistoric10, tree)).toEqual({ active: false, total: 0 });

    // Solver-backed 1_0 + ignoreJewelLimits: true -> both Historic jewels active and engine/HUD match.
    twoHistoric10.config.rawInputs = { ...twoHistoric10.config.rawInputs, ignoreJewelLimits: true };
    const engineWithOverride = runCalcSetup(twoHistoric10).db.getEvalContext().stats.Tribute ?? 0;
    expect(engineWithOverride).toBeGreaterThan(0);
    expect(computePoe2BuildTribute(twoHistoric10, tree)).toEqual({ active: true, total: engineWithOverride });
  });
});

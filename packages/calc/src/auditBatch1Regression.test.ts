import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build } from '@webpob/core';
import {
  createDefaultConfig,
  createSamplePoe1Build,
  createSamplePoe2Build,
  getTreeForGame,
  hydrateCompactTree,
  registerBaseItems,
  registerGemsData,
  registerTreeData,
  resolveDefaultEnemyDefences,
  type CompactBaseItemsPayload,
  type CompactGemsPayload,
  type CompactTreePayload,
} from '@webpob/data';
import {
  analyzeBuildDiagnostics,
  calculateBuild,
  computeNodePower,
  computeNodePowerBatch,
  computeNodePowerWithRunner,
  rankSupportGemsForGroup,
} from './index.js';

const DATA_DIR = path.resolve(__dirname, '../../../apps/web/public/data');

beforeAll(() => {
  for (const game of ['poe1', 'poe2'] as const) {
    registerGemsData(
      game,
      JSON.parse(fs.readFileSync(path.join(DATA_DIR, `${game}-gems.json`), 'utf8')) as CompactGemsPayload,
    );
    registerBaseItems(
      JSON.parse(fs.readFileSync(path.join(DATA_DIR, `${game}-bases.json`), 'utf8')) as CompactBaseItemsPayload,
    );
  }
  const poe2Tree = hydrateCompactTree(
    JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-tree-0_5.json'), 'utf8')) as CompactTreePayload,
  );
  registerTreeData(poe2Tree);
});

describe('Audit Batch 1 regressions (diagnostics, PoE 2 NodePower, Boss presets, supportOptimizer)', () => {
  it('1. diagnostics: separates PoE 1 (Alira/bench) and PoE 2 (Runes/Soul Cores) uncapped elemental resistance guidance across EN/ZH-CN/ZH-TW', () => {
    const poe1Base = createSamplePoe1Build();
    const poe1Build: Build = {
      ...poe1Base,
      items: {},
      equipped: {},
      tree: { ...poe1Base.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] },
    };
    const poe1Calc = calculateBuild(poe1Build);
    const poe1Diag = analyzeBuildDiagnostics(poe1Build, poe1Calc).find((d) => d.id === 'uncapped_ele_res');
    expect(poe1Diag).toBeDefined();
    expect(poe1Diag!.detail.en).toMatch(/Alira/i);
    expect(poe1Diag!.detail.zh).toContain('阿莉亚');
    expect(poe1Diag!.detail.zhTw).toContain('阿莉亞');

    const poe2Base = createSamplePoe2Build();
    const poe2Build: Build = {
      ...poe2Base,
      items: {},
      equipped: {},
      tree: { ...poe2Base.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] },
    };
    const poe2Calc = calculateBuild(poe2Build);
    const poe2Diag = analyzeBuildDiagnostics(poe2Build, poe2Calc).find((d) => d.id === 'uncapped_ele_res');
    expect(poe2Diag).toBeDefined();

    for (const copy of [poe2Diag!.detail.en, poe2Diag!.detail.zh, poe2Diag!.detail.zhTw ?? '']) {
      expect(copy.length).toBeGreaterThan(0);
      expect(copy).not.toMatch(/Alira|阿莉亚|阿莉亞|crafting bench|制作台|工藝台/i);
    }
    expect(poe2Diag!.detail.en).toMatch(/Runes|Soul Cores/i);
    expect(poe2Diag!.detail.zh).toMatch(/符文|灵魂核心/);
    expect(poe2Diag!.detail.zhTw).toMatch(/符文|靈魂核心/);
  });

  it('2. calcBreakdown: PoE 2 computeNodePower & computeNodePowerBatch never promote weapon-set nodes into shared allocatedNodeIds', () => {
    const tree = getTreeForGame('poe2', '0_5');
    const base = createSamplePoe2Build();
    const rootId = tree.classStartNodeIds[base.classId] ?? Object.values(tree.classStartNodeIds)[0]!;

    // Find a deterministic connected chain from root: root -> S1 (shared) -> W1 -> W2 -> W3 (WS1 branch)
    // and a separate branch from S1 -> X1 (WS2 branch)
    const rootAdj = (tree.nodes[rootId]?.adjacent ?? []).filter((id) => Boolean(tree.nodes[id]));
    const s1 = rootAdj.find((id) => (tree.nodes[id]?.adjacent ?? []).filter((n) => n !== rootId && tree.nodes[n]).length >= 2)!;
    expect(s1).toBeDefined();

    const s1Neighbors = (tree.nodes[s1]!.adjacent).filter((id) => id !== rootId && Boolean(tree.nodes[id]));
    let w1: number | undefined;
    let w2: number | undefined;
    let w3: number | undefined;
    for (const cand1 of s1Neighbors) {
      const adj2 = (tree.nodes[cand1]?.adjacent ?? []).filter((n) => n !== rootId && n !== s1 && Boolean(tree.nodes[n]));
      for (const cand2 of adj2) {
        const adj3 = (tree.nodes[cand2]?.adjacent ?? []).filter(
          (n) => n !== rootId && n !== s1 && n !== cand1 && !s1Neighbors.includes(n) && Boolean(tree.nodes[n]),
        );
        if (adj3.length > 0) {
          w1 = cand1;
          w2 = cand2;
          w3 = adj3[0]!;
          break;
        }
      }
      if (w3 !== undefined) break;
    }
    const x1 = s1Neighbors.find((n) => n !== w1 && n !== w2 && n !== w3)!;
    expect(w1).toBeDefined();
    expect(w2).toBeDefined();
    expect(w3).toBeDefined();
    expect(x1).toBeDefined();

    const wsBuild: Build = {
      ...base,
      activeWeaponSet: 1,
      tree: {
        ...base.tree,
        treeVersion: '0_5',
        allocatedNodeIds: [rootId, s1],
        weaponSet1NodeIds: [w1!, w2!],
        weaponSet2NodeIds: [x1],
        masteryEffects: {},
        socketedJewels: {},
      },
    };
    const baseline = calculateBuild(wsBuild);

    // 2a. Unallocating WS1 leaf W2 must NOT promote W1 into shared allocatedNodeIds and must preserve WS2 X1
    let capturedUnallocWs1: Build | undefined;
    computeNodePowerWithRunner(
      wsBuild,
      w2!,
      (sim) => {
        capturedUnallocWs1 = sim;
        return calculateBuild(sim);
      },
      baseline,
    );
    expect(capturedUnallocWs1).toBeDefined();
    expect(capturedUnallocWs1!.tree.allocatedNodeIds).toEqual([rootId, s1]);
    expect(capturedUnallocWs1!.tree.weaponSet1NodeIds).toEqual([w1!]);
    expect(capturedUnallocWs1!.tree.weaponSet2NodeIds).toEqual([x1]);

    // 2b. Unallocating shared bridge S1 must keep only root in shared and prune disconnected nodes in BOTH WS1 & WS2
    let capturedUnallocShared: Build | undefined;
    computeNodePowerWithRunner(
      wsBuild,
      s1,
      (sim) => {
        capturedUnallocShared = sim;
        return calculateBuild(sim);
      },
      baseline,
    );
    expect(capturedUnallocShared!.tree.allocatedNodeIds).toEqual([rootId]);
    expect(capturedUnallocShared!.tree.weaponSet1NodeIds).toEqual([]);
    expect(capturedUnallocShared!.tree.weaponSet2NodeIds).toEqual([]);

    // 2c. Allocating W3 (attached ONLY via WS1 W2) places W3 into weaponSet1NodeIds, NOT shared allocatedNodeIds
    let capturedAllocWs1Branch: Build | undefined;
    computeNodePowerWithRunner(
      wsBuild,
      w3!,
      (sim) => {
        capturedAllocWs1Branch = sim;
        return calculateBuild(sim);
      },
      baseline,
    );
    expect(capturedAllocWs1Branch!.tree.allocatedNodeIds).toEqual([rootId, s1]);
    expect(capturedAllocWs1Branch!.tree.weaponSet1NodeIds).toEqual([w1!, w2!, w3!]);
    expect(capturedAllocWs1Branch!.tree.weaponSet2NodeIds).toEqual([x1]);

    // 2d. Batch parity matches single computeNodePower cleanly without mutating wsBuild
    const beforeSnapshot = JSON.stringify(wsBuild);
    const batch = computeNodePowerBatch(wsBuild, [w2!, s1, w3!], baseline);
    for (const id of [w2!, s1, w3!]) {
      expect(batch.get(id)).toEqual(computeNodePower(wsBuild, id, baseline));
    }
    expect(JSON.stringify(wsBuild)).toBe(beforeSnapshot);
  });

  it('4. Boss presets: aligns PoE 1 & PoE 2 Armour, Evasion & Resists on None -> Guardian -> Pinnacle and impacts physical attack DPS', () => {
    // Exact upstream PoB1 & PoB2 table values
    expect(resolveDefaultEnemyDefences('poe1', 'None', 84)).toEqual({
      enemyFireResist: 0,
      enemyColdResist: 0,
      enemyLightningResist: 0,
      enemyChaosResist: 0,
      enemyArmour: 41326,
      enemyEvasion: 8120,
    });
    expect(resolveDefaultEnemyDefences('poe1', 'Guardian', 84)).toEqual({
      enemyFireResist: 40,
      enemyColdResist: 40,
      enemyLightningResist: 40,
      enemyChaosResist: 25,
      enemyArmour: 41326,
      enemyEvasion: 8120,
    });
    expect(resolveDefaultEnemyDefences('poe1', 'Pinnacle', 84)).toEqual({
      enemyFireResist: 50,
      enemyColdResist: 50,
      enemyLightningResist: 50,
      enemyChaosResist: 30,
      enemyArmour: 61989,
      enemyEvasion: 10143,
    });

    expect(resolveDefaultEnemyDefences('poe2', 'None', 82)).toEqual({
      enemyFireResist: 0,
      enemyColdResist: 0,
      enemyLightningResist: 0,
      enemyChaosResist: 0,
      enemyArmour: 5375,
      enemyEvasion: 941,
    });
    expect(resolveDefaultEnemyDefences('poe2', 'Guardian', 82)).toEqual({
      enemyFireResist: 30,
      enemyColdResist: 30,
      enemyLightningResist: 30,
      enemyChaosResist: 0,
      enemyArmour: 5375,
      enemyEvasion: 941,
    });
    expect(resolveDefaultEnemyDefences('poe2', 'Pinnacle', 82)).toEqual({
      enemyFireResist: 50,
      enemyColdResist: 50,
      enemyLightningResist: 50,
      enemyChaosResist: 0,
      enemyArmour: 8063,
      enemyEvasion: 1175,
    });

    // Pure physical attack build in PoE 1: switching Guardian -> Pinnacle raises enemyArmour (41326 -> 61989)
    // and enemyEvasion (8120 -> 10143), which MUST reduce both hitChance and totalDps even with 0 elemental damage!
    const poe1Base = createSamplePoe1Build();
    const physBuild = (boss: 'None' | 'Guardian' | 'Pinnacle'): Build => ({
      ...poe1Base,
      ascendancyId: 'None',
      items: {
        wep: {
          id: 'wep',
          slotType: 'Weapon 1',
          name: 'Test Sword',
          baseName: 'Vaal Rapier',
          rarity: 'RARE',
          quality: 20,
          implicits: [],
          explicits: ['Adds 120 to 220 Physical Damage', '+400 to Accuracy Rating'],
        },
      },
      equipped: { 'Weapon 1': 'wep' },
      tree: { ...poe1Base.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] },
      skills: [
        {
          id: 'main',
          label: 'Heavy Strike',
          enabled: true,
          gems: [{ instanceId: 'g1', gemId: 'poe1_heavystrike', level: 20, quality: 0, enabled: true }],
        },
      ],
      mainSkillGroupId: 'main',
      config: {
        ...createDefaultConfig(),
        enemyLevel: 84,
        enemyIsBoss: boss,
        ...resolveDefaultEnemyDefences('poe1', boss, 84),
        enemyShocked: false,
        shockValue: 0,
      },
    });

    const outGuardian = calculateBuild(physBuild('Guardian'));
    const outPinnacle = calculateBuild(physBuild('Pinnacle'));
    expect(outGuardian.offence.totalDps).toBeGreaterThan(0);
    expect(outPinnacle.offence.hitChance).toBeLessThan(outGuardian.offence.hitChance);
    expect(outPinnacle.offence.totalDps).toBeLessThan(outGuardian.offence.totalDps);

    // PoE 2 attack build: Guardian -> Pinnacle raises Armour (5375 -> 8063) & Evasion (941 -> 1175) -> lowers DPS
    const poe2Base = createSamplePoe2Build();
    const poe2PhysBuild = (boss: 'Guardian' | 'Pinnacle'): Build => ({
      ...poe2Base,
      activeWeaponSet: 1,
      ascendancyId: 'None',
      items: {
        wep: {
          id: 'wep',
          slotType: 'Weapon 1',
          name: 'Test Mace',
          baseName: 'Aberrant Sledge',
          rarity: 'RARE',
          quality: 20,
          weaponStats: {
            physicalMin: 120,
            physicalMax: 240,
            attacksPerSecond: 1.2,
            critChance: 5,
            weaponType: 'Mace',
            twoHanded: true,
          },
          implicits: [],
          explicits: ['+200 to Accuracy Rating'],
        },
      },
      equipped: { 'Weapon 1': 'wep' },
      tree: { ...poe2Base.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] },
      skills: [
        {
          id: 'main',
          label: 'Earthshatter',
          enabled: true,
          gems: [{ instanceId: 'g1', gemId: 'poe2_earthshatter', level: 20, quality: 0, enabled: true }],
        },
      ],
      mainSkillGroupId: 'main',
      config: {
        ...createDefaultConfig(),
        enemyLevel: 82,
        enemyIsBoss: boss,
        ...resolveDefaultEnemyDefences('poe2', boss, 82),
        enemyShocked: false,
        shockValue: 0,
      },
    });

    const poe2Guardian = calculateBuild(poe2PhysBuild('Guardian'));
    const poe2Pinnacle = calculateBuild(poe2PhysBuild('Pinnacle'));
    expect(poe2Guardian.offence.totalDps).toBeGreaterThan(0);
    expect(poe2Pinnacle.offence.totalDps).toBeLessThan(poe2Guardian.offence.totalDps);
  });

  it('5. supportOptimizer: optimizes Full DPS (matching itemOptimizer) for includeInFullDps groups while preserving standalone group recommendations', () => {
    const base = createSamplePoe1Build();
    const singleGroupBuild: Build = {
      ...base,
      skills: [
        {
          id: 'grp_main',
          label: 'Arc x3',
          enabled: true,
          includeInFullDps: true,
          gems: [{ instanceId: 'a1', gemId: 'poe1_arc', level: 20, quality: 0, enabled: true, count: 3 }],
        },
        {
          id: 'grp_side',
          label: 'Side Fireball',
          enabled: true,
          includeInFullDps: false,
          gems: [{ instanceId: 'a2', gemId: 'poe1_fireball', level: 20, quality: 0, enabled: true }],
        },
      ],
      mainSkillGroupId: 'grp_main',
    };

    const baseline = calculateBuild(singleGroupBuild);
    expect(baseline.offence.fullDps).toBeDefined();
    expect(baseline.offence.fullDps!).toBeCloseTo(baseline.offence.totalDps * 3, 0);

    // Main group with includeInFullDps + count=3 MUST report Full DPS delta (3x single totalDps delta)
    const mainRecs = rankSupportGemsForGroup(singleGroupBuild, 'grp_main', 5);
    expect(mainRecs.length).toBeGreaterThan(0);
    const topRec = mainRecs[0]!;
    const manualWithTop = calculateBuild({
      ...singleGroupBuild,
      skills: singleGroupBuild.skills.map((sg) =>
        sg.id === 'grp_main'
          ? {
              ...sg,
              gems: [
                ...sg.gems,
                {
                  instanceId: '__verify__',
                  gemId: topRec.gem.id,
                  level: topRec.simulatedLevel,
                  quality: 0,
                  enabled: true,
                },
              ],
            }
          : sg,
      ),
    });
    expect(topRec.newTotalDps).toBeCloseTo(manualWithTop.offence.fullDps!, 1);
    expect(topRec.dpsDelta).toBeCloseTo(manualWithTop.offence.fullDps! - baseline.offence.fullDps!, 0);

    // Standalone damaging group excluded from Full DPS (`includeInFullDps: false`) MUST still get positive recommendations
    const sideRecs = rankSupportGemsForGroup(singleGroupBuild, 'grp_side', 5);
    expect(sideRecs.length).toBeGreaterThan(0);
    expect(sideRecs[0]!.dpsDelta).toBeGreaterThan(0);
  }, 45_000);
});

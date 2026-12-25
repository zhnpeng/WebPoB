import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolveActiveAlternateClassStartIds, resolveActiveTreeReachability } from '@webpob/calc';
import { reconcilePoe2Unlocks } from './poe2UnlockTransition';
import type { Build } from '@webpob/core';
import {
  createEmptyBuild,
  getAscendancyStartNodeId,
  hydrateCompactTree,
  type CompactTreePayload,
} from '@webpob/data';
import {
  POE2_CAMPAIGN_QUEST_MILESTONES,
  POE2_MARTYR_MIN_LEVEL,
  POE2_MARTYR_PASSIVE_POINT,
  POE2_MAX_ASCENDANCY_POINTS,
  POE2_MAX_QUEST_POINTS,
  computePoe2PassivePoints,
  estimatePoe2RequiredLevel,
  getPoe2MartyrPassivePoints,
  getPoe2QuestPointsForLevel,
} from './poe2PassivePoints';

const tree = hydrateCompactTree(
  JSON.parse(
    readFileSync(new URL('../../../public/data/poe2-tree-1_0.json', import.meta.url), 'utf8'),
  ) as CompactTreePayload,
);

const allNormalNodeIds = Object.values(tree.nodes)
  .filter(
    (node) =>
      !node.ascendancyId &&
      node.kind !== 'start' &&
      !node.isClassOptionShadow &&
      !node.stats.some((s) => /Passive Skill Point|Weapon Set Skill Point/i.test(s)),
  )
  .map((node) => node.id)
  .sort((a, b) => a - b);

const pathfinderStartId = getAscendancyStartNodeId(tree, 'Pathfinder')!;
const pathfinderNonBonusAscIds = Object.values(tree.nodes)
  .filter(
    (node) =>
      node.ascendancyId === 'Pathfinder' &&
      node.id !== pathfinderStartId &&
      !node.isClassOptionShadow &&
      !node.stats.some((s) => /Grants \d+ Passive Skill Points?/i.test(s)),
  )
  .map((node) => node.id)
  .sort((a, b) => a - b);

function makePoe2Build(opts: {
  level?: number;
  classId?: string;
  ascendancyId?: string;
  allocatedNodeIds?: number[];
  weaponSet1NodeIds?: number[];
  weaponSet2NodeIds?: number[];
  poe2MartyrPassivePoint?: boolean;
}): Build {
  const base = createEmptyBuild('poe2');
  return {
    ...base,
    level: opts.level ?? 90,
    classId: opts.classId ?? 'Ranger',
    ascendancyId: opts.ascendancyId ?? 'Pathfinder',
    config: {
      ...base.config,
      ...(opts.poe2MartyrPassivePoint !== undefined
        ? { poe2MartyrPassivePoint: opts.poe2MartyrPassivePoint }
        : {}),
    },
    tree: {
      ...base.tree,
      treeVersion: tree.version,
      allocatedNodeIds: opts.allocatedNodeIds ?? [],
      weaponSet1NodeIds: opts.weaponSet1NodeIds ?? [],
      weaponSet2NodeIds: opts.weaponSet2NodeIds ?? [],
    },
  };
}

describe('poe2PassivePoints', () => {
  it.each([[12795, 'Sorceress'], [57253, 'Warrior']] as const)('hydrates explicit %i into the %s start (#2984)', (effect, classId) => {
    const cold = makePoe2Build({ allocatedNodeIds: [tree.classStartNodeIds.Ranger!, effect,
      ...Object.values(tree.nodes).filter(node => node.ascendancyId === 'Pathfinder').map(node => node.id)] });
    const hydrated = reconcilePoe2Unlocks(cold, cold, tree);
    expect(hydrated.tree.allocatedNodeIds).not.toContain(effect);
    expect(hydrated.tree.masteryEffects[16433]).toBe(String(effect));
    expect(resolveActiveAlternateClassStartIds(hydrated, tree)).toEqual(new Set([tree.classStartNodeIds[classId]]));
    const cleared = reconcilePoe2Unlocks(hydrated, cold, tree);
    expect(cleared.tree.masteryEffects[16433]).toBeUndefined();
    expect(cleared.tree.allocatedNodeIds).not.toContain(effect);
  });

  it.each([[12795, 'Sorceress'], [57253, 'Warrior']] as const)('unlocks only the selected %s / %s start and allocated neighboring nodes', (effect, classId) => {
    const build = makePoe2Build({
      allocatedNodeIds: [tree.classStartNodeIds.Ranger!,
        ...Object.values(tree.nodes).filter(node => node.ascendancyId === 'Pathfinder').map(node => node.id)],
    });
    build.tree.masteryEffects = { 16433: String(effect) };
    const startId = tree.classStartNodeIds[classId]!;
    const neighbor = tree.nodes[startId]!.adjacent.find(id => tree.nodes[id]?.kind !== 'start')!;
    expect(neighbor).toBeDefined();
    build.tree.allocatedNodeIds.push(neighbor);
    expect(resolveActiveAlternateClassStartIds(build, tree)).toEqual(new Set([startId]));
    const reachable = resolveActiveTreeReachability(build, tree).reachable;
    expect(reachable.has(startId)).toBe(true);
    expect(reachable.has(neighbor)).toBe(true);
    expect(build.tree.allocatedNodeIds).not.toContain(startId);
    for (const invalid of [
      { ...build, tree: { ...build.tree, masteryEffects: {} } },
      { ...build, tree: { ...build.tree, masteryEffects: { 16433: '99999' } } },
      { ...build, tree: { ...build.tree, allocatedNodeIds: build.tree.allocatedNodeIds.filter(id => id !== 16433) } },
      { ...build, tree: { ...build.tree, allocatedNodeIds: [tree.classStartNodeIds.Ranger!, 16433, neighbor] } },
    ]) {
      expect(resolveActiveAlternateClassStartIds(invalid, tree)).toEqual(new Set());
      expect(resolveActiveTreeReachability(invalid, tree).reachable.has(neighbor)).toBe(false);
    }
  });

  it.each(['57253', '12795'])('grants four extra points for allocated Path Seeker variant %s', effect => {
    const build = makePoe2Build({
      allocatedNodeIds: [tree.classStartNodeIds.Ranger!, pathfinderStartId, 16433, 16433],
    });
    const baseline = computePoe2PassivePoints(build, tree);
    build.tree.masteryEffects = { 16433: effect };
    const selected = computePoe2PassivePoints(build, tree);
    expect(selected.extraPassivePoints).toBe(4);
    expect(selected.totalBudget).toBe(baseline.totalBudget + 4);
    expect(selected.maxEndgameTotal).toBe(baseline.maxEndgameTotal + 4);
    expect(selected.ascendancyUsed).toBe(1);
    expect(selected.extraWeaponSetPoints).toBe(0);
    for (const invalid of [
      { ...build, tree: { ...build.tree, masteryEffects: {} } },
      { ...build, tree: { ...build.tree, masteryEffects: { 16433: '99999' } } },
      { ...build, tree: { ...build.tree, allocatedNodeIds: build.tree.allocatedNodeIds.filter(id => id !== 16433) } },
    ]) {
      expect(computePoe2PassivePoints(invalid, tree).extraPassivePoints).toBe(0);
      expect(computePoe2PassivePoints(invalid, tree).totalBudget).toBe(baseline.totalBudget);
    }
  });

  it('computes campaign quest point milestones and level clamping accurately', () => {
    expect(POE2_MAX_QUEST_POINTS).toBe(24);
    expect(POE2_MAX_ASCENDANCY_POINTS).toBe(8);
    expect(POE2_CAMPAIGN_QUEST_MILESTONES).toHaveLength(7);

    const expectedByLevel: Array<[number, number]> = [
      [-5, 0],
      [0, 0],
      [1, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [15, 0],
      [16, 4],
      [32, 4],
      [33, 8],
      [45, 8],
      [46, 12],
      [53, 12],
      [54, 16],
      [60, 16],
      [61, 20],
      [64, 20],
      [65, 24],
      [90, 24],
      [100, 24],
      [120, 24],
      [Number.NaN, 0],
    ];
    for (const [level, expectedQuest] of expectedByLevel) {
      expect(getPoe2QuestPointsForLevel(level)).toBe(expectedQuest);
    }

    expect(estimatePoe2RequiredLevel(-3)).toBe(1);
    expect(estimatePoe2RequiredLevel(0)).toBe(1);
    expect(estimatePoe2RequiredLevel(1)).toBe(2);
    expect(estimatePoe2RequiredLevel(8)).toBe(9);
    // Lv.10 grants only the 9 level points
    expect(estimatePoe2RequiredLevel(9)).toBe(10);
    expect(estimatePoe2RequiredLevel(11)).toBe(12);
    expect(estimatePoe2RequiredLevel(12)).toBe(13);
    // Lv.64 grants 63 level points + 20 quest points = 83 total points
    expect(estimatePoe2RequiredLevel(83)).toBe(64);
    expect(estimatePoe2RequiredLevel(88)).toBe(65);
    // Endgame boundary around Lv.90 (113) vs Lv.91 (114) without Martyr, and +1 from Lv.65+ with Martyr
    expect(estimatePoe2RequiredLevel(113)).toBe(90);
    expect(estimatePoe2RequiredLevel(114)).toBe(91);
    expect(estimatePoe2RequiredLevel(114, 1)).toBe(90);
    expect(estimatePoe2RequiredLevel(123)).toBe(100);
    expect(estimatePoe2RequiredLevel(130)).toBe(100);

    expect(POE2_MARTYR_PASSIVE_POINT).toBe(1);
    expect(POE2_MARTYR_MIN_LEVEL).toBe(65);
    expect(estimatePoe2RequiredLevel(87, 0, true)).toBe(65);
    expect(estimatePoe2RequiredLevel(88, 0, true)).toBe(65);
    expect(estimatePoe2RequiredLevel(89, 0, true)).toBe(65);
    expect(estimatePoe2RequiredLevel(111, 0, true)).toBe(87);
    expect(estimatePoe2RequiredLevel(114, 0, true)).toBe(90);
    expect(estimatePoe2RequiredLevel(115, 0, true)).toBe(91);
    expect(estimatePoe2RequiredLevel(119, 0, true)).toBe(95);
    expect(estimatePoe2RequiredLevel(124, 0, true)).toBe(100);
  });

  it('reproduces diagnostic Issue #23 without Martyr (114/113 over-cap at Lv.90, cleared at Lv.91) and accounts for 1.0 Martyr +1 default', () => {
    const rangerStartId = tree.classStartNodeIds.Ranger!;
    const shared106 = allNormalNodeIds.slice(0, 106);
    const ws2Eight = allNormalNodeIds.slice(106, 114);
    const ascEight = pathfinderNonBonusAscIds.slice(0, 8);

    expect(rangerStartId).toBe(50459);
    expect(pathfinderStartId).toBe(1583);
    expect(ascEight).toHaveLength(8);

    const buildLv90NoMartyr = makePoe2Build({
      level: 90,
      classId: 'Ranger',
      ascendancyId: 'Pathfinder',
      allocatedNodeIds: [rangerStartId, pathfinderStartId, ...shared106, ...ascEight],
      weaponSet1NodeIds: [],
      weaponSet2NodeIds: ws2Eight,
      poe2MartyrPassivePoint: false,
    });

    const summaryLv90 = computePoe2PassivePoints(buildLv90NoMartyr, tree);
    expect(summaryLv90).toEqual({
      level: 90,
      levelPoints: 89,
      questPoints: 24,
      martyrPoints: 0,
      extraPassivePoints: 0,
      extraWeaponSetPoints: 0,
      sharedUsed: 106,
      normalUsed: 114,
      totalBudget: 113,
      maxEndgameTotal: 123,
      weaponSet1Used: 0,
      weaponSet2Used: 8,
      weaponSet3Used: 0,
      hasThirdWeaponSet: false,
      weaponSetBudget: 24,
      ascendancyUsed: 8,
      ascendancyBudget: 8,
      requiredLevel: 91,
      spareWeaponSet: { set: 1, count: 8 },
      spareWeaponSets: [{ set: 1, count: 8 }],
      isNormalOverCap: true,
      isWeaponSet1OverCap: false,
      isWeaponSet2OverCap: false,
      isWeaponSet3OverCap: false,
      isAscendancyOverCap: false,
      isAnyOverCap: true,
    });

    const summaryLv91 = computePoe2PassivePoints({ ...buildLv90NoMartyr, level: 91 }, tree);
    expect(summaryLv91.level).toBe(91);
    expect(summaryLv91.levelPoints).toBe(90);
    expect(summaryLv91.martyrPoints).toBe(0);
    expect(summaryLv91.normalUsed).toBe(114);
    expect(summaryLv91.totalBudget).toBe(114);
    expect(summaryLv91.requiredLevel).toBe(91);
    expect(summaryLv91.isNormalOverCap).toBe(false);
    expect(summaryLv91.isAnyOverCap).toBe(false);
    expect(summaryLv91.spareWeaponSet).toEqual({ set: 1, count: 8 });

    // On PoE 2 1.0 default (Martyr active at Lv.65+), Lv.90 has 114 normal budget (89 + 24 + 1) and Lv.100 cap 124
    const summaryLv90Martyr = computePoe2PassivePoints(
      makePoe2Build({
        level: 90,
        classId: 'Ranger',
        ascendancyId: 'Pathfinder',
        allocatedNodeIds: [rangerStartId, pathfinderStartId, ...shared106, ...ascEight],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: ws2Eight,
      }),
      tree,
    );
    expect(summaryLv90Martyr.martyrPoints).toBe(1);
    expect(summaryLv90Martyr.totalBudget).toBe(114);
    expect(summaryLv90Martyr.maxEndgameTotal).toBe(124);
    expect(summaryLv90Martyr.weaponSetBudget).toBe(24);
    expect(summaryLv90Martyr.requiredLevel).toBe(90);
    expect(summaryLv90Martyr.isNormalOverCap).toBe(false);
    expect(summaryLv90Martyr.isAnyOverCap).toBe(false);
  });

  it('counts balanced and asymmetric dual weapon sets using shared + max(ws1, ws2)', () => {
    const shared100 = allNormalNodeIds.slice(0, 100);
    const ws1Twelve = allNormalNodeIds.slice(100, 112);
    const ws2Twelve = allNormalNodeIds.slice(112, 124);

    const balanced = computePoe2PassivePoints(
      makePoe2Build({
        level: 90,
        allocatedNodeIds: [tree.classStartNodeIds.Ranger!, ...shared100],
        weaponSet1NodeIds: ws1Twelve,
        weaponSet2NodeIds: ws2Twelve,
      }),
      tree,
    );

    expect(balanced.sharedUsed).toBe(100);
    expect(balanced.weaponSet1Used).toBe(12);
    expect(balanced.weaponSet2Used).toBe(12);
    expect(balanced.normalUsed).toBe(112);
    expect(balanced.isNormalOverCap).toBe(false);
    expect(balanced.isAnyOverCap).toBe(false);
    expect(balanced.spareWeaponSet).toBeNull();

    const asymmetricSet2Spare = computePoe2PassivePoints(
      makePoe2Build({
        level: 95,
        allocatedNodeIds: [tree.classStartNodeIds.Ranger!, ...shared100],
        weaponSet1NodeIds: allNormalNodeIds.slice(100, 115),
        weaponSet2NodeIds: allNormalNodeIds.slice(115, 125),
      }),
      tree,
    );

    expect(asymmetricSet2Spare.weaponSet1Used).toBe(15);
    expect(asymmetricSet2Spare.weaponSet2Used).toBe(10);
    expect(asymmetricSet2Spare.normalUsed).toBe(115);
    expect(asymmetricSet2Spare.spareWeaponSet).toEqual({ set: 2, count: 5 });
  });

  it('flags weapon set over-cap (suppressing spare hint) and ascendancy over-cap', () => {
    const ws1Over = computePoe2PassivePoints(
      makePoe2Build({
        level: 90,
        allocatedNodeIds: [tree.classStartNodeIds.Ranger!, ...allNormalNodeIds.slice(0, 50)],
        weaponSet1NodeIds: allNormalNodeIds.slice(50, 75),
        weaponSet2NodeIds: allNormalNodeIds.slice(75, 85),
      }),
      tree,
    );

    expect(ws1Over.weaponSet1Used).toBe(25);
    expect(ws1Over.weaponSet2Used).toBe(10);
    expect(ws1Over.weaponSetBudget).toBe(24);
    expect(ws1Over.isWeaponSet1OverCap).toBe(true);
    expect(ws1Over.isWeaponSet2OverCap).toBe(false);
    expect(ws1Over.isNormalOverCap).toBe(false);
    expect(ws1Over.isAnyOverCap).toBe(true);
    expect(ws1Over.spareWeaponSet).toBeNull();

    const ws2Over = computePoe2PassivePoints(
      makePoe2Build({
        level: 90,
        allocatedNodeIds: [tree.classStartNodeIds.Ranger!, ...allNormalNodeIds.slice(0, 50)],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: allNormalNodeIds.slice(50, 75),
      }),
      tree,
    );

    expect(ws2Over.weaponSet2Used).toBe(25);
    expect(ws2Over.isWeaponSet2OverCap).toBe(true);
    expect(ws2Over.isAnyOverCap).toBe(true);
    expect(ws2Over.spareWeaponSet).toBeNull();

    const ascNine = pathfinderNonBonusAscIds.slice(0, 9);
    expect(ascNine).toHaveLength(9);

    const ascOver = computePoe2PassivePoints(
      makePoe2Build({
        level: 90,
        allocatedNodeIds: [tree.classStartNodeIds.Ranger!, pathfinderStartId, ...ascNine],
      }),
      tree,
    );

    expect(ascOver.ascendancyUsed).toBe(9);
    expect(ascOver.ascendancyBudget).toBe(8);
    expect(ascOver.isAscendancyOverCap).toBe(true);
    expect(ascOver.isAnyOverCap).toBe(true);
  });

  it('applies real PoE 2 1.0 ascendancy bonus passive and weapon-set conversion nodes', () => {
    const shared114 = allNormalNodeIds.slice(0, 114);

    // Pathfinder Passive Points (12183, 36676): each Grants 1 Passive Skill Point (+1 Martyr on 1.0 Lv.90)
    const pfOneBonus = computePoe2PassivePoints(
      makePoe2Build({
        level: 90,
        classId: 'Ranger',
        ascendancyId: 'Pathfinder',
        allocatedNodeIds: [tree.classStartNodeIds.Ranger!, pathfinderStartId, ...shared114, 12183],
      }),
      tree,
    );
    expect(pfOneBonus.martyrPoints).toBe(1);
    expect(pfOneBonus.extraPassivePoints).toBe(1);
    expect(pfOneBonus.totalBudget).toBe(115);
    expect(pfOneBonus.maxEndgameTotal).toBe(125);
    expect(pfOneBonus.requiredLevel).toBe(89);
    expect(pfOneBonus.isNormalOverCap).toBe(false);

    const pfTwoBonus = computePoe2PassivePoints(
      makePoe2Build({
        level: 90,
        classId: 'Ranger',
        ascendancyId: 'Pathfinder',
        allocatedNodeIds: [tree.classStartNodeIds.Ranger!, pathfinderStartId, ...shared114, 12183, 36676],
      }),
      tree,
    );
    expect(pfTwoBonus.martyrPoints).toBe(1);
    expect(pfTwoBonus.extraPassivePoints).toBe(2);
    expect(pfTwoBonus.totalBudget).toBe(116);
    expect(pfTwoBonus.maxEndgameTotal).toBe(126);
    expect(pfTwoBonus.requiredLevel).toBe(88);

    // Oracle Passive Points (11335, 47190): each Grants 1 Passive Skill Point
    const oracleStartId = getAscendancyStartNodeId(tree, 'Oracle')!;
    const oracleBonus = computePoe2PassivePoints(
      makePoe2Build({
        level: 90,
        classId: 'Druid',
        ascendancyId: 'Oracle',
        allocatedNodeIds: [tree.classStartNodeIds.Druid!, oracleStartId, 11335, 47190],
      }),
      tree,
    );
    expect(oracleBonus.martyrPoints).toBe(1);
    expect(oracleBonus.extraPassivePoints).toBe(2);
    expect(oracleBonus.totalBudget).toBe(116);
    expect(oracleBonus.maxEndgameTotal).toBe(126);
    expect(oracleBonus.ascendancyUsed).toBe(2);

    // Master at Arms: Passive Points (34463 -> +1 passive) + Manifold Master (50042 -> +6 weapon set)
    const maaStartId = getAscendancyStartNodeId(tree, 'Master at Arms')!;
    const maaBonus = computePoe2PassivePoints(
      makePoe2Build({
        level: 90,
        classId: 'Duelist',
        ascendancyId: 'Master at Arms',
        allocatedNodeIds: [tree.classStartNodeIds.Duelist!, maaStartId, 34463, 50042],
        weaponSet1NodeIds: allNormalNodeIds.slice(0, 28),
      }),
      tree,
    );
    expect(maaBonus.martyrPoints).toBe(1);
    expect(maaBonus.extraPassivePoints).toBe(1);
    expect(maaBonus.extraWeaponSetPoints).toBe(6);
    expect(maaBonus.totalBudget).toBe(115);
    expect(maaBonus.maxEndgameTotal).toBe(125);
    expect(maaBonus.hasThirdWeaponSet).toBe(true);
    expect(maaBonus.weaponSet3Used).toBe(0);
    expect(maaBonus.weaponSetBudget).toBe(30);
    expect(maaBonus.isWeaponSet1OverCap).toBe(false);
    expect(maaBonus.isWeaponSet3OverCap).toBe(false);
    expect(maaBonus.spareWeaponSet).toEqual({ set: 2, count: 28 });
    expect(maaBonus.spareWeaponSets).toEqual([
      { set: 2, count: 28 },
      { set: 3, count: 28 },
    ]);

    // Weapon Set 3 nodes contribute shared + max(ws1, ws2, ws3) and report spare Set 3 points when trailing
    const maaThreeSets = computePoe2PassivePoints(
      {
        ...makePoe2Build({
          level: 90,
          classId: 'Duelist',
          ascendancyId: 'Master at Arms',
          allocatedNodeIds: [tree.classStartNodeIds.Duelist!, maaStartId, 50042, ...allNormalNodeIds.slice(0, 10)],
          weaponSet1NodeIds: allNormalNodeIds.slice(10, 13),
          weaponSet2NodeIds: allNormalNodeIds.slice(13, 16),
        }),
        tree: {
          title: 'Default',
          treeVersion: '1_0',
          allocatedNodeIds: [tree.classStartNodeIds.Duelist!, maaStartId, 50042, ...allNormalNodeIds.slice(0, 10)],
          weaponSet1NodeIds: allNormalNodeIds.slice(10, 13),
          weaponSet2NodeIds: allNormalNodeIds.slice(13, 16),
          weaponSet3NodeIds: allNormalNodeIds.slice(16, 17),
          masteryEffects: {},
        },
      },
      tree,
    );
    expect(maaThreeSets.normalUsed).toBe(13);
    expect(maaThreeSets.weaponSet3Used).toBe(1);
    expect(maaThreeSets.spareWeaponSet).toEqual({ set: 3, count: 2 });
    expect(maaThreeSets.spareWeaponSets).toEqual([{ set: 3, count: 2 }]);

    // Witchhunter: Weapon Master (8272 -> +100 weapon set) does not grant Set III
    const whStartId = getAscendancyStartNodeId(tree, 'Witchhunter')!;
    const whBonus = computePoe2PassivePoints(
      makePoe2Build({
        level: 90,
        classId: 'Mercenary',
        ascendancyId: 'Witchhunter',
        allocatedNodeIds: [tree.classStartNodeIds.Mercenary!, whStartId, 8272],
        weaponSet1NodeIds: allNormalNodeIds.slice(0, 40),
      }),
      tree,
    );
    expect(whBonus.hasThirdWeaponSet).toBe(false);
    expect(whBonus.extraWeaponSetPoints).toBe(100);
    expect(whBonus.weaponSetBudget).toBe(124);
    expect(whBonus.isWeaponSet1OverCap).toBe(false);
    expect(whBonus.isAnyOverCap).toBe(false);
  });

  it('tracks dynamic allocation/refund and enforces duplicate, start, shadow, and overlap exclusions', () => {
    const rangerStartId = tree.classStartNodeIds.Ranger!;
    const witchStartId = tree.classStartNodeIds.Witch!;
    const shadowNode = Object.values(tree.nodes).find(
      (n) => n.isClassOptionShadow && n.shadowOfNodeId !== undefined && !tree.nodes[n.shadowOfNodeId!]?.ascendancyId,
    );

    const nA = allNormalNodeIds[0]!;
    const nB = allNormalNodeIds[1]!;
    const nC = allNormalNodeIds[2]!;
    const nD = allNormalNodeIds[3]!;
    const asc0 = pathfinderNonBonusAscIds[0]!;

    // Include duplicates, class start, foreign class start, asc start, missing ID, asc in ws1, shared overlap in ws1/ws2, and shadow+primary pair
    const noisyAllocated = [
      rangerStartId,
      witchStartId,
      pathfinderStartId,
      99999999,
      nA,
      nA,
      nB,
      asc0,
      asc0,
      ...(shadowNode ? [shadowNode.id, shadowNode.shadowOfNodeId!] : []),
    ];

    const initial = computePoe2PassivePoints(
      makePoe2Build({
        level: 5,
        allocatedNodeIds: noisyAllocated,
        weaponSet1NodeIds: [rangerStartId, pathfinderStartId, asc0, nA, nC, nC, 99999999],
        weaponSet2NodeIds: [nB, nD, nD],
      }),
      tree,
    );

    const expectedSharedCount = 2 + (shadowNode ? 1 : 0);
    expect(initial.sharedUsed).toBe(expectedSharedCount);
    expect(initial.weaponSet1Used).toBe(1);
    expect(initial.weaponSet2Used).toBe(1);
    expect(initial.normalUsed).toBe(expectedSharedCount + 1);
    expect(initial.ascendancyUsed).toBe(1);
    expect(initial.spareWeaponSet).toBeNull();

    // At Lv.5 (before Act 1 quest points), weaponSetBudget is 0 so any weapon-set node is over-cap and suppresses spare hints
    expect(initial.weaponSetBudget).toBe(0);
    expect(initial.isWeaponSet1OverCap).toBe(true);
    expect(initial.isWeaponSet2OverCap).toBe(true);

    // At Lv.16 (questPoints = 4, weaponSetBudget = 4), allocating one more ws2 node shifts normalUsed +1 and reports 1 spare point on Set I
    const afterAlloc = computePoe2PassivePoints(
      makePoe2Build({
        level: 16,
        allocatedNodeIds: [rangerStartId, nA, nB],
        weaponSet1NodeIds: [nC],
        weaponSet2NodeIds: [nD, allNormalNodeIds[4]!],
      }),
      tree,
    );
    expect(afterAlloc.sharedUsed).toBe(2);
    expect(afterAlloc.weaponSet1Used).toBe(1);
    expect(afterAlloc.weaponSet2Used).toBe(2);
    expect(afterAlloc.normalUsed).toBe(4);
    expect(afterAlloc.totalBudget).toBe(19);
    expect(afterAlloc.weaponSetBudget).toBe(4);
    expect(afterAlloc.isNormalOverCap).toBe(false);
    expect(afterAlloc.isAnyOverCap).toBe(false);
    expect(afterAlloc.spareWeaponSet).toEqual({ set: 1, count: 1 });

    // Refunding nB reduces sharedUsed and normalUsed by 1
    const afterRefund = computePoe2PassivePoints(
      makePoe2Build({
        level: 16,
        allocatedNodeIds: [rangerStartId, nA],
        weaponSet1NodeIds: [nC],
        weaponSet2NodeIds: [nD, allNormalNodeIds[4]!],
      }),
      tree,
    );
    expect(afterRefund.sharedUsed).toBe(1);
    expect(afterRefund.normalUsed).toBe(3);
    expect(afterRefund.requiredLevel).toBe(4);
  });

  it('excludes isFreeAllocate and isMultipleChoiceOption nodes from ascendancyUsed while charging Warband notables and preserving bonus points', () => {
    const duelistStart = tree.classStartNodeIds.Duelist!;
    const maaStart = getAscendancyStartNodeId(tree, 'Master at Arms')!;

    // 1. Master at Arms Weapon Masteries behind Manifold Master (50042) cost 0 ascendancy and 0 normal points
    const maaMasteries = computePoe2PassivePoints(
      makePoe2Build({
        level: 90,
        classId: 'Duelist',
        ascendancyId: 'Master at Arms',
        allocatedNodeIds: [duelistStart, maaStart, 34463, 50042, 8478, 13437, 18262],
      }),
      tree,
    );
    expect(maaMasteries.ascendancyUsed).toBe(2);
    expect(maaMasteries.normalUsed).toBe(0);
    expect(maaMasteries.isAscendancyOverCap).toBe(false);

    // 2. Master at Arms Lessons in War (635): selecting a Warband effect costs 0 extra, but revealed Warband notables cost 1 each
    const maaWarbandBase = makePoe2Build({
      level: 90,
      classId: 'Duelist',
      ascendancyId: 'Master at Arms',
      allocatedNodeIds: [duelistStart, maaStart, 42459, 635, 2349, 5252],
    });
    const maaWarband = computePoe2PassivePoints(
      { ...maaWarbandBase, tree: { ...maaWarbandBase.tree, masteryEffects: { 635: '20051' } } },
      tree,
    );
    expect(maaWarband.ascendancyUsed).toBe(4);

    // 3. Master at Arms Traditions of Combat (34566) + Karui Artefacts (49874, isMultipleChoiceOption): Artefact costs 0 extra
    const maaTraditions = computePoe2PassivePoints(
      makePoe2Build({
        level: 90,
        classId: 'Duelist',
        ascendancyId: 'Master at Arms',
        allocatedNodeIds: [duelistStart, maaStart, 45394, 30726, 27144, 34566, 49874],
      }),
      tree,
    );
    expect(maaTraditions.ascendancyUsed).toBe(4);
    expect(maaTraditions.isAscendancyOverCap).toBe(false);

    // 4. Blood Mage Sanguimancy (8415) + 8 paid ascendancy nodes = exactly 8/8 (not 9/8 over-cap)
    const witchStart = tree.classStartNodeIds.Witch!;
    const bloodMageStart = getAscendancyStartNodeId(tree, 'Blood Mage')!;
    const bloodMagePaid8 = Object.values(tree.nodes)
      .filter((n) => n.ascendancyId === 'Blood Mage' && n.id !== bloodMageStart && n.kind !== 'start' && !n.isFreeAllocate)
      .slice(0, 8)
      .map((n) => n.id);
    const bloodMage = computePoe2PassivePoints(
      makePoe2Build({
        level: 90,
        classId: 'Witch',
        ascendancyId: 'Blood Mage',
        allocatedNodeIds: [witchStart, bloodMageStart, 8415, ...bloodMagePaid8],
      }),
      tree,
    );
    expect(bloodMage.ascendancyUsed).toBe(8);
    expect(bloodMage.isAscendancyOverCap).toBe(false);

    // 5. Smith of Kitava Smith's Masterwork (9988) + 8 paid ascendancy nodes = exactly 8/8
    const warriorStart = tree.classStartNodeIds.Warrior!;
    const smithStart = getAscendancyStartNodeId(tree, 'Smith of Kitava')!;
    const smithPaid8 = Object.values(tree.nodes)
      .filter((n) => n.ascendancyId === 'Smith of Kitava' && n.id !== smithStart && n.kind !== 'start' && !n.isFreeAllocate)
      .slice(0, 8)
      .map((n) => n.id);
    const smith = computePoe2PassivePoints(
      makePoe2Build({
        level: 90,
        classId: 'Warrior',
        ascendancyId: 'Smith of Kitava',
        allocatedNodeIds: [warriorStart, smithStart, 9988, ...smithPaid8],
      }),
      tree,
    );
    expect(smith.ascendancyUsed).toBe(8);
    expect(smith.isAscendancyOverCap).toBe(false);

    // 6. Spirit Walker Sacred Unity (28254, isFreeAllocate) costs 0 ascendancy points
    const spiritStart = getAscendancyStartNodeId(tree, 'Spirit Walker')!;
    const spirit = computePoe2PassivePoints(
      makePoe2Build({
        level: 90,
        classId: 'Druid',
        ascendancyId: 'Spirit Walker',
        allocatedNodeIds: [tree.classStartNodeIds.Druid!, spiritStart, 41401, 62743, 46070, 28254],
      }),
      tree,
    );
    expect(spirit.ascendancyUsed).toBe(3);

    // 7. Historical 0_5 Pathfinder Path of the Warrior (57253, isMultipleChoiceOption) costs 0 ascendancy pts while still granting +4 normal passives
    const tree05 = hydrateCompactTree(
      JSON.parse(readFileSync(new URL('../../../public/data/poe2-tree-0_5.json', import.meta.url), 'utf8')) as CompactTreePayload,
    );
    const pf05Start = getAscendancyStartNodeId(tree05, 'Pathfinder')!;
    const pf05 = computePoe2PassivePoints(
      {
        ...makePoe2Build({
          level: 90,
          classId: 'Ranger',
          ascendancyId: 'Pathfinder',
          allocatedNodeIds: [tree05.classStartNodeIds.Ranger!, pf05Start, 16433, 57253],
        }),
        tree: {
          title: 'Default',
          treeVersion: '0_5',
          allocatedNodeIds: [tree05.classStartNodeIds.Ranger!, pf05Start, 16433, 57253],
          weaponSet1NodeIds: [],
          weaponSet2NodeIds: [],
          masteryEffects: {},
        },
      },
      tree05,
    );
    expect(pf05.ascendancyUsed).toBe(1);
    expect(pf05.martyrPoints).toBe(0);
    expect(pf05.extraPassivePoints).toBe(4);
    expect(pf05.totalBudget).toBe(117);
    expect(pf05.maxEndgameTotal).toBe(127);
  });

  it('models PoE 2 1.0 Martyr of the First Edict (+1 normal passive point) across levels, real endgame budgets, explicit overrides, and pre-1.0 trees', () => {
    const rangerStartId = tree.classStartNodeIds.Ranger!;
    const tree05 = hydrateCompactTree(
      JSON.parse(readFileSync(new URL('../../../public/data/poe2-tree-0_5.json', import.meta.url), 'utf8')) as CompactTreePayload,
    );

    // Real 1.0 endgame profiles: Lv.87 (111/111), Lv.95 (119/119, WS 24/24), Lv.100 (124/124)
    const lv87Duelist = computePoe2PassivePoints(
      makePoe2Build({
        level: 87,
        allocatedNodeIds: [rangerStartId, ...allNormalNodeIds.slice(0, 90)],
        weaponSet1NodeIds: allNormalNodeIds.slice(90, 111),
      }),
      tree,
    );
    expect(lv87Duelist.martyrPoints).toBe(1);
    expect(lv87Duelist.normalUsed).toBe(111);
    expect(lv87Duelist.totalBudget).toBe(111);
    expect(lv87Duelist.weaponSet1Used).toBe(21);
    expect(lv87Duelist.weaponSetBudget).toBe(24);
    expect(lv87Duelist.requiredLevel).toBe(87);
    expect(lv87Duelist.isAnyOverCap).toBe(false);

    const lv95Ritualist = computePoe2PassivePoints(
      makePoe2Build({
        level: 95,
        allocatedNodeIds: [rangerStartId, ...allNormalNodeIds.slice(0, 95)],
        weaponSet1NodeIds: allNormalNodeIds.slice(95, 119),
      }),
      tree,
    );
    expect(lv95Ritualist.martyrPoints).toBe(1);
    expect(lv95Ritualist.normalUsed).toBe(119);
    expect(lv95Ritualist.totalBudget).toBe(119);
    expect(lv95Ritualist.weaponSet1Used).toBe(24);
    expect(lv95Ritualist.weaponSetBudget).toBe(24);
    expect(lv95Ritualist.requiredLevel).toBe(95);
    expect(lv95Ritualist.isAnyOverCap).toBe(false);

    const lv100Endgame = computePoe2PassivePoints(
      makePoe2Build({
        level: 100,
        allocatedNodeIds: [rangerStartId, ...allNormalNodeIds.slice(0, 124)],
      }),
      tree,
    );
    expect(lv100Endgame.martyrPoints).toBe(1);
    expect(lv100Endgame.totalBudget).toBe(124);
    expect(lv100Endgame.maxEndgameTotal).toBe(124);
    expect(lv100Endgame.weaponSetBudget).toBe(24);
    expect(lv100Endgame.requiredLevel).toBe(100);
    expect(lv100Endgame.isNormalOverCap).toBe(false);

    // Campaign Lv.64 defaults to 0 Martyr points (83 total), while explicit true grants +1 (84 total)
    const lv64Default = computePoe2PassivePoints(makePoe2Build({ level: 64 }), tree);
    expect(lv64Default.martyrPoints).toBe(0);
    expect(lv64Default.totalBudget).toBe(83);
    expect(lv64Default.maxEndgameTotal).toBe(124);

    const lv64ExplicitOn = computePoe2PassivePoints(
      makePoe2Build({
        level: 64,
        allocatedNodeIds: [rangerStartId, ...allNormalNodeIds.slice(0, 84)],
        poe2MartyrPassivePoint: true,
      }),
      tree,
    );
    expect(lv64ExplicitOn.martyrPoints).toBe(1);
    expect(lv64ExplicitOn.totalBudget).toBe(84);
    expect(lv64ExplicitOn.requiredLevel).toBe(64);
    expect(lv64ExplicitOn.isNormalOverCap).toBe(false);

    // Historical 0_5 tree ignores Martyr even if explicitly set to true
    const pre1Build: Build = {
      ...makePoe2Build({ level: 95, poe2MartyrPassivePoint: true }),
      tree: {
        title: 'Default',
        treeVersion: '0_5',
        allocatedNodeIds: [tree05.classStartNodeIds.Ranger!],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        masteryEffects: {},
      },
    };
    expect(getPoe2MartyrPassivePoints(pre1Build, '0_5')).toBe(0);
    const pre1Summary = computePoe2PassivePoints(pre1Build, tree05);
    expect(pre1Summary.martyrPoints).toBe(0);
    expect(pre1Summary.totalBudget).toBe(118);
    expect(pre1Summary.maxEndgameTotal).toBe(123);
  });
});

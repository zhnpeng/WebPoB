import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, Item } from '@webpob/core';
import {
  createEmptyBuild,
  hydrateCompactTree,
  registerGemsData,
  registerTreeData,
  removePassiveNodeWithWeaponSets,
  type CompactGemsPayload,
  type CompactTreePayload,
} from '@webpob/data';
import { calculateBuild, computeNodePower } from '../engine.js';

const loadDataJson = <T>(name: string): T =>
  JSON.parse(
    fs.readFileSync(new URL(`../../../../apps/web/public/data/${name}`, import.meta.url), 'utf8'),
  ) as T;

const poe2Tree10 = hydrateCompactTree(loadDataJson<CompactTreePayload>('poe2-tree-1_0.json'));

beforeAll(() => {
  registerTreeData(poe2Tree10);
  registerGemsData('poe2', loadDataJson<CompactGemsPayload>('poe2-gems.json'));
});

function makeSword(opts?: {
  id?: string;
  localPhys?: [number, number];
  localFire?: [number, number];
}): Item {
  return {
    id: opts?.id ?? 'poe2-cycle-hover-sword',
    name: 'Cycle Hover Test Sword',
    baseName: 'Kopis',
    rarity: 'NORMAL',
    slotType: 'Weapon 1',
    quality: 0,
    implicits: [],
    explicits: [],
    localStatsPrecomputed: true,
    weaponStats: {
      weaponType: 'Sword',
      twoHanded: false,
      physicalMin: opts?.localPhys?.[0] ?? 100,
      physicalMax: opts?.localPhys?.[1] ?? 100,
      ...(opts?.localFire ? { elementalDamage: { Fire: opts.localFire } } : {}),
      attacksPerSecond: 1.5,
      critChance: 5,
    },
  };
}

describe('PoE 2 1_0 cycle & unlock hover-vs-click parity (computeNodePower)', () => {
  it('matches click pruning on a mixed Shared + WS1 cycle (hovering shared trunk drops downstream shared nodes instead of falsely keeping them via WS1)', () => {
    const sword = makeSword({ localPhys: [120, 120] });
    // Real Ranger 1_0 cycle:
    //   50459 -> 56651 -> 35234 -> 35660(shared, +3% AS) -> 18548(shared, +3% AS) -> 28992(shared, Honed Instincts +6% AS, +10 Dex)
    //                         \-> 6789(ws1) -> 4313(ws1) -> 28992(shared)
    const build: Build = {
      ...createEmptyBuild('poe2'),
      level: 90,
      classId: 'Ranger',
      ascendancyId: '',
      activeWeaponSet: 1,
      items: { [sword.id]: sword },
      equipped: { 'Weapon 1': sword.id },
      skills: [
        {
          id: 'main',
          label: 'Sword Slash',
          enabled: true,
          mainActiveSkillIndex: 1,
          gems: [{ instanceId: 'g1', gemId: 'poe2_swordslash', level: 20, quality: 0, enabled: true }],
        },
      ],
      mainSkillGroupId: 'main',
      tree: {
        title: 'Mixed Shared + WS1 Cycle',
        treeVersion: '1_0',
        allocatedNodeIds: [50459, 56651, 35234, 35660, 18548, 28992],
        weaponSet1NodeIds: [6789, 4313],
        weaponSet2NodeIds: [],
        weaponSet3NodeIds: [],
        masteryEffects: {},
        socketedJewels: {},
      },
      config: {
        ...createEmptyBuild('poe2').config,
        enemyArmour: 0,
        enemyEvasion: 0,
        customMods: "Your Hits can't be Evaded\nNever deal Critical Hits",
      },
    };

    const baseOut = calculateBuild(build);
    const hoverDelta = computeNodePower(build, 35660, baseOut);

    const clickPruned = removePassiveNodeWithWeaponSets(poe2Tree10, build.tree, [50459], 35660, 'shared');
    expect(clickPruned.allocatedNodeIds).toEqual([50459, 56651, 35234]);
    expect(clickPruned.weaponSet1NodeIds).toEqual([6789, 4313]);

    const afterClickOut = calculateBuild({
      ...build,
      tree: { ...build.tree, ...clickPruned },
    });
    const hoverLeaf28992 = computeNodePower(build, 28992, baseOut);

    expect(hoverDelta.isAllocated).toBe(true);
    expect(hoverDelta.dpsDelta).toBeCloseTo(afterClickOut.offence.totalDps - baseOut.offence.totalDps, 4);
    expect(hoverDelta.lifeDelta).toBeCloseTo(afterClickOut.defence.life - baseOut.defence.life, 4);
    expect(hoverDelta.ehpDelta).toBeCloseTo(
      afterClickOut.defence.effectiveHitPool - baseOut.defence.effectiveHitPool,
      4,
    );
    // Proves hovering 35660 drops 35660 (+3% AS), 18548 (+3% AS), AND 28992 (+6% AS) together —
    // strictly larger loss than removing leaf 28992 alone.
    expect(hoverLeaf28992.dpsDelta).toBeLessThan(0);
    expect(hoverDelta.dpsDelta).toBeLessThan(hoverLeaf28992.dpsDelta);

    // Also verify hovering WS1 node 6789 matches click pruning in 'set1' mode:
    // 6789 is removed while 4313(ws1) stays anchored to 28992(shared) and all shared nodes stay intact.
    const hoverWs1Delta = computeNodePower(build, 6789, baseOut);
    const clickPrunedWs1 = removePassiveNodeWithWeaponSets(poe2Tree10, build.tree, [50459], 6789, 'set1');
    expect(clickPrunedWs1.allocatedNodeIds).toEqual(build.tree.allocatedNodeIds);
    expect(clickPrunedWs1.weaponSet1NodeIds).toEqual([4313]);
    const afterClickWs1Out = calculateBuild({
      ...build,
      tree: { ...build.tree, ...clickPrunedWs1 },
    });
    expect(hoverWs1Delta.isAllocated).toBe(true);
    expect(hoverWs1Delta.dpsDelta).toBeCloseTo(afterClickWs1Out.offence.totalDps - baseOut.offence.totalDps, 4);
  });

  it('matches click pruning for Aspect of the Sisters (48549) before and after outer travel refunding', () => {
    const RANGER_TO_23209 = [
      50459, 13828, 1140, 15507, 48401, 10909, 16489, 48568, 26786, 42250, 16484, 18923, 24922, 34201, 20952, 23209,
    ];
    const sword = makeSword({ localPhys: [150, 150] });

    const makeSistersBuild = (allocatedNodeIds: number[]): Build => ({
      ...createEmptyBuild('poe2'),
      level: 90,
      classId: 'Ranger',
      ascendancyId: '',
      items: { [sword.id]: sword },
      equipped: { 'Weapon 1': sword.id },
      skills: [
        {
          id: 'main',
          label: 'Eviscerate',
          enabled: true,
          mainActiveSkillIndex: 1,
          gems: [{ instanceId: 'g1', gemId: 'poe2_eviscerate', level: 20, quality: 0, enabled: true }],
        },
      ],
      mainSkillGroupId: 'main',
      tree: {
        title: 'Sisters Hover Parity',
        treeVersion: '1_0',
        allocatedNodeIds,
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        weaponSet3NodeIds: [],
        masteryEffects: {},
        socketedJewels: {},
      },
      config: {
        ...createEmptyBuild('poe2').config,
        enemyArmour: 0,
        enemyEvasion: 0,
        enemyFireResist: 0,
        enemyColdResist: 0,
        enemyLightningResist: 0,
        enemyShocked: true,
        useFrenzyCharges: true,
        frenzyCharges: 3,
        customMods: "Your Hits can't be Evaded\nNever deal Critical Hits",
      },
    });

    // 1) Before refunding outer travel: hovering 23162 keeps 48549 & all 3 Sister notables alive.
    const fullBuild = makeSistersBuild([
      ...RANGER_TO_23209,
      53835,
      38463,
      23162,
      29530,
      37973,
      49778,
      47939,
      24344,
      48549,
    ]);
    const fullBaseOut = calculateBuild(fullBuild);
    const hover23162 = computeNodePower(fullBuild, 23162, fullBaseOut);
    const afterClick23162 = removePassiveNodeWithWeaponSets(poe2Tree10, fullBuild.tree, [50459], 23162, 'shared');
    for (const id of [53835, 48549, 29530, 24344]) {
      expect(afterClick23162.allocatedNodeIds).toContain(id);
    }
    const afterClick23162Out = calculateBuild({
      ...fullBuild,
      tree: { ...fullBuild.tree, ...afterClick23162 },
    });
    expect(hover23162.isAllocated).toBe(true);
    expect(hover23162.dpsDelta).toBeCloseTo(afterClick23162Out.offence.totalDps - fullBaseOut.offence.totalDps, 4);

    // 2) After refunding outer travel (23162 & 47939): hovering final trunk 23209 reflects losing ALL 4 notables!
    const bridgedBuild = makeSistersBuild([...RANGER_TO_23209, 53835, 48549, 29530, 24344]);
    const bridgedBaseOut = calculateBuild(bridgedBuild);
    const hover23209 = computeNodePower(bridgedBuild, 23209, bridgedBaseOut);
    const afterClick23209 = removePassiveNodeWithWeaponSets(poe2Tree10, bridgedBuild.tree, [50459], 23209, 'shared');
    for (const id of [23209, 53835, 48549, 29530, 24344]) {
      expect(afterClick23209.allocatedNodeIds).not.toContain(id);
    }
    const afterClick23209Out = calculateBuild({
      ...bridgedBuild,
      tree: { ...bridgedBuild.tree, ...afterClick23209 },
    });
    expect(hover23209.isAllocated).toBe(true);
    expect(hover23209.dpsDelta).toBeCloseTo(afterClick23209Out.offence.totalDps - bridgedBaseOut.offence.totalDps, 4);
    // Losing +45% Extra Elemental Damage + 48549's +20% Non-Damaging Ailment Magnitude drops totalDps sharply.
    expect(hover23209.dpsDelta).toBeLessThan(-bridgedBaseOut.offence.totalDps * 0.25);
    expect(Math.abs(hover23162.dpsDelta)).toBeLessThan(Math.abs(hover23209.dpsDelta) * 0.1);
  });

  it('resolves Master at Arms Warband (635 + masteryEffects 19007) unlocks when hovering unallocated Molten Offering (15234)', () => {
    const fireSword = makeSword({ id: 'poe2-warband-fire-sword', localPhys: [0, 0], localFire: [100, 100] });
    const makeWarbandBuild = (masteryEffects: Record<number, string>): Build => ({
      ...createEmptyBuild('poe2'),
      level: 90,
      classId: 'Duelist',
      ascendancyId: 'Master at Arms',
      items: { [fireSword.id]: fireSword },
      equipped: { 'Weapon 1': fireSword.id },
      skills: [
        {
          id: 'main',
          label: 'Sword Slash',
          enabled: true,
          mainActiveSkillIndex: 1,
          gems: [{ instanceId: 'g1', gemId: 'poe2_swordslash', level: 20, quality: 0, enabled: true }],
        },
      ],
      mainSkillGroupId: 'main',
      tree: {
        title: 'Warband Hover Unlock',
        treeVersion: '1_0',
        allocatedNodeIds: [50986, 62386, 42459, 635],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        weaponSet3NodeIds: [],
        masteryEffects,
        socketedJewels: {},
      },
      config: {
        ...createEmptyBuild('poe2').config,
        enemyArmour: 0,
        enemyEvasion: 0,
        enemyFireResist: 0,
        customMods: "Your Hits can't be Evaded\nNever deal Critical Hits",
      },
    });

    // With Forge of the Molten One (19007) selected on Lessons in War (635), hovering Molten Offering (15234)
    // computes a positive DPS delta matching direct allocation.
    const unlockedBuild = makeWarbandBuild({ 635: '19007' });
    const baseOut = calculateBuild(unlockedBuild);
    const hover15234 = computeNodePower(unlockedBuild, 15234, baseOut);
    const allocatedOut = calculateBuild({
      ...unlockedBuild,
      tree: {
        ...unlockedBuild.tree,
        allocatedNodeIds: [...unlockedBuild.tree.allocatedNodeIds, 15234],
      },
    });
    expect(hover15234.isAllocated).toBe(false);
    expect(hover15234.dpsDelta).toBeGreaterThan(0);
    expect(hover15234.dpsDeltaPct).toBeGreaterThan(0);
    expect(hover15234.dpsDelta).toBeCloseTo(allocatedOut.offence.totalDps - baseOut.offence.totalDps, 4);

    // Without selecting 19007 (e.g. another Warband 19993 or none), 15234 stays locked and hover returns 0.
    const wrongVariantBuild = makeWarbandBuild({ 635: '19993' });
    expect(computeNodePower(wrongVariantBuild, 15234).dpsDelta).toBe(0);
    const noVariantBuild = makeWarbandBuild({});
    expect(computeNodePower(noVariantBuild, 15234).dpsDelta).toBe(0);
  });
});

import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  KeywordFlag,
  MANIFOLD_MASTER_NODE_ID,
  ModFlag,
  type Build,
  type Item,
  type PassiveTreeData,
  type WeaponSetId,
} from '@webpob/core';
import {
  createEmptyBuild,
  getGemById,
  hydrateCompactTree,
  registerBaseItems,
  registerGemsData,
  registerPoe2RunesData,
  registerTreeData,
} from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { buildInactiveWeaponSetBannerEffectSnapshot } from '../auraAndBuffRuntime.js';
import { evaluateAurasAndWatchersEye } from '../clusterAndReservation.js';
import { ModDB } from '../modDb.js';
import { spiritSkillAvailability } from './spiritReservation.js';

const load = (file: string) =>
  JSON.parse(
    fs.readFileSync(new URL('../../../../apps/web/public/data/' + file, import.meta.url), 'utf8'),
  );

const BANNER_AURA_EFFECT_WS3 = 6623; // Banner Skills have 12% increased Aura Magnitudes
const BANNER_AURA_EFFECT_WS1 = 65439; // Banner Skills have 12% increased Aura Magnitudes
const INSPIRING_LEADER = 4661; // Banners also grant +25% to all Elemental Resistances
const BOLSTERING_PRESENCE = 64299; // Aura Skills have 12% increased Magnitudes
const MASTER_AT_ARMS_ASC_PATH = [62386, 34463, MANIFOLD_MASTER_NODE_ID];

let officialTree: PassiveTreeData;
let duelistStart: number;
let sharedBannerPath: number[];
let sharedBolsteringPath: number[];

function shortestTreePath(tree: PassiveTreeData, start: number, target: number): number[] {
  const prev = new Map<number, number | null>([[start, null]]);
  const queue = [start];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur === target) break;
    for (const next of tree.nodes[cur]?.adjacent ?? []) {
      const node = tree.nodes[next];
      if (!node || node.ascendancyId || node.kind === 'mastery') continue;
      if (!prev.has(next)) {
        prev.set(next, cur);
        queue.push(next);
      }
    }
  }
  if (!prev.has(target)) return [];
  const path: number[] = [];
  let cur: number | null = target;
  while (cur !== null) {
    path.push(cur);
    cur = prev.get(cur) ?? null;
  }
  return path.reverse();
}

beforeAll(() => {
  registerGemsData('poe2', load('poe2-gems.json'));
  registerBaseItems(load('poe2-bases.json'));
  registerPoe2RunesData(load('poe2-runes.json'));
  officialTree = hydrateCompactTree(load('poe2-tree-1_0.json'));
  registerTreeData(officialTree);
  duelistStart = officialTree.classStartNodeIds.Duelist!;
  sharedBannerPath = [
    ...new Set([
      ...shortestTreePath(officialTree, duelistStart, BANNER_AURA_EFFECT_WS3).slice(0, -1),
      ...shortestTreePath(officialTree, duelistStart, BANNER_AURA_EFFECT_WS1).slice(0, -1),
      ...shortestTreePath(officialTree, duelistStart, INSPIRING_LEADER).slice(0, -1),
    ]),
  ].filter(
    (id) =>
      id !== duelistStart &&
      id !== BANNER_AURA_EFFECT_WS3 &&
      id !== BANNER_AURA_EFFECT_WS1 &&
      id !== INSPIRING_LEADER,
  );
  sharedBolsteringPath = shortestTreePath(officialTree, duelistStart, BOLSTERING_PRESENCE)
    .slice(0, -1)
    .filter((id) => id !== duelistStart && id !== BOLSTERING_PRESENCE);
});

function makePlate(): Item {
  return {
    id: 'plate',
    name: 'Test Plate',
    baseName: 'Champion Cuirass',
    rarity: 'RARE',
    slotType: 'Body Armour',
    quality: 0,
    implicits: [],
    explicits: ['+1000 to Armour', '+1000 to Evasion Rating', '+100 to Spirit'],
    armourStats: { armour: 1000, evasion: 1000 },
  };
}

function makeSword(id: string, explicits: string[] = []): Item {
  return {
    id,
    name: id,
    baseName: 'Twilight Longsword',
    rarity: 'RARE',
    slotType: 'Weapon 1',
    quality: 0,
    implicits: [],
    explicits,
    weaponStats: {
      weaponType: 'Sword',
      twoHanded: true,
      physicalMin: 50,
      physicalMax: 100,
      attacksPerSecond: 1.5,
      critChance: 5,
    },
  };
}

interface BannerFixtureOpts {
  activeWeaponSet?: WeaponSetId;
  withManifold?: boolean;
  mainSets?: WeaponSetId[];
  bannerGemId?: string;
  bannerSets?: WeaponSetId[];
  bannerPlanted?: boolean;
  extraSharedNodes?: number[];
  ws1Nodes?: number[];
  ws2Nodes?: number[];
  ws3Nodes?: number[];
  ws2Sword?: Item;
  ws3Sword?: Item;
  extraBannerGems?: Array<{ instanceId: string; gemId: string; level?: number; quality?: number }>;
  extraSkills?: Build['skills'];
}

function makeMasterAtArmsBuild(opts: BannerFixtureOpts = {}): Build {
  const b = createEmptyBuild('poe2');
  b.level = 90;
  b.classId = 'Duelist';
  b.ascendancyId = 'Master at Arms';
  b.activeWeaponSet = opts.activeWeaponSet ?? 1;
  b.tree.treeVersion = '1_0';
  b.tree.allocatedNodeIds = [
    duelistStart,
    ...(opts.withManifold !== false ? MASTER_AT_ARMS_ASC_PATH : []),
    ...sharedBannerPath,
    ...(opts.extraSharedNodes ?? []),
  ];
  b.tree.weaponSet1NodeIds = opts.ws1Nodes ?? [];
  b.tree.weaponSet2NodeIds = opts.ws2Nodes ?? [];
  b.tree.weaponSet3NodeIds = opts.ws3Nodes ?? [];

  const plate = makePlate();
  const ws1Sword = makeSword('ws1-sword');
  b.items[plate.id] = plate;
  b.items[ws1Sword.id] = ws1Sword;
  b.equipped['Body Armour'] = plate.id;
  b.equipped['Weapon 1'] = ws1Sword.id;
  if (opts.ws2Sword) {
    b.items[opts.ws2Sword.id] = opts.ws2Sword;
    b.equipped['Weapon 1 Swap'] = opts.ws2Sword.id;
  }
  if (opts.ws3Sword) {
    b.items[opts.ws3Sword.id] = opts.ws3Sword;
    b.equipped['Weapon 1 Set 3'] = opts.ws3Sword.id;
  }

  b.skills = [
    {
      id: 'sg-main',
      label: 'Eviscerate',
      enabled: true,
      weaponSets: opts.mainSets ?? [1],
      gems: [{ instanceId: 'g-main', gemId: 'poe2_eviscerate', level: 20, quality: 0, enabled: true }],
    },
    {
      id: 'sg-banner',
      label: 'Banner',
      enabled: true,
      weaponSets: opts.bannerSets ?? [3],
      gems: [
        {
          instanceId: 'g-banner',
          gemId: opts.bannerGemId ?? 'poe2_defiancebanner',
          level: 20,
          quality: 0,
          enabled: true,
        },
        ...(opts.extraBannerGems ?? []).map((g) => ({
          instanceId: g.instanceId,
          gemId: g.gemId,
          level: g.level ?? 20,
          quality: g.quality ?? 0,
          enabled: true,
        })),
      ],
    },
    ...(opts.extraSkills ?? []),
  ];
  b.mainSkillGroupId = 'sg-main';
  b.config.rawInputs = opts.bannerPlanted !== undefined ? { bannerPlanted: opts.bannerPlanted } : {};
  return b;
}

describe('PoE 2 1.0 Master at Arms Weapon Set III Banner mechanics (Issue #3)', () => {
  it('activates Defiance Banner on active Weapon Set III even when main skill is bound to Set I, without breaking shared Set I offence buffs', () => {
    const baseWs3 = calculateBuild(
      makeMasterAtArmsBuild({
        activeWeaponSet: 3,
        mainSets: [1],
        bannerSets: [3],
        bannerPlanted: false,
        ws3Nodes: [BANNER_AURA_EFFECT_WS3, INSPIRING_LEADER],
        ws3Sword: makeSword('ws3-sword'),
      }),
    );
    const plantedWs3 = calculateBuild(
      makeMasterAtArmsBuild({
        activeWeaponSet: 3,
        mainSets: [1],
        bannerSets: [3],
        bannerPlanted: true,
        ws3Nodes: [BANNER_AURA_EFFECT_WS3, INSPIRING_LEADER],
        ws3Sword: makeSword('ws3-sword'),
      }),
    );

    expect(baseWs3.defence.spiritReserved).toBe(30);
    expect(plantedWs3.defence.spiritReserved).toBe(30);
    expect(plantedWs3.defence.spiritReservations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          groupId: 'sg-banner',
          gemId: 'poe2_defiancebanner',
          activeInWeaponSet: true,
          reserved: 30,
        }),
      ]),
    );
    // +12% Banner Aura Magnitude -> floor(30 * 1.12) = 33% MORE Armour/Evasion & floor(25 * 1.12) = +28% all Ele Res
    expect(plantedWs3.defence.armour).toBe(Math.round(baseWs3.defence.armour * 1.33));
    expect(plantedWs3.defence.evasion).toBe(Math.round(baseWs3.defence.evasion * 1.33));
    expect(plantedWs3.defence.fireResist - baseWs3.defence.fireResist).toBe(28);
    expect(plantedWs3.defence.coldResist - baseWs3.defence.coldResist).toBe(28);
    expect(plantedWs3.defence.lightningResist - baseWs3.defence.lightningResist).toBe(28);

    // Shared [1, 2, 3] offensive Spirit skill (War Banner) must remain active in Set I offOut while viewing Set III
    const sharedWarOnWs1 = calculateBuild(
      makeMasterAtArmsBuild({
        activeWeaponSet: 1,
        mainSets: [1],
        bannerSets: [3],
        bannerPlanted: true,
        ws3Nodes: [BANNER_AURA_EFFECT_WS3],
        ws3Sword: makeSword('ws3-sword'),
        extraSkills: [
          {
            id: 'sg-war-shared',
            label: 'War Banner',
            enabled: true,
            weaponSets: [1, 2, 3],
            gems: [{ instanceId: 'g-war', gemId: 'poe2_warbanner', level: 20, quality: 0, enabled: true }],
          },
        ],
      }),
    );
    const sharedWarViewingWs3 = calculateBuild(
      makeMasterAtArmsBuild({
        activeWeaponSet: 3,
        mainSets: [1],
        bannerSets: [3],
        bannerPlanted: true,
        ws3Nodes: [BANNER_AURA_EFFECT_WS3],
        ws3Sword: makeSword('ws3-sword'),
        extraSkills: [
          {
            id: 'sg-war-shared',
            label: 'War Banner',
            enabled: true,
            weaponSets: [1, 2, 3],
            gems: [{ instanceId: 'g-war', gemId: 'poe2_warbanner', level: 20, quality: 0, enabled: true }],
          },
        ],
      }),
    );
    expect(sharedWarViewingWs3.offence.totalDps).toBeCloseTo(sharedWarOnWs1.offence.totalDps, 2);
    expect(sharedWarViewingWs3.offence.totalDps).toBeGreaterThan(plantedWs3.offence.totalDps * 1.5);
  });

  it('keeps the defence preview on the viewed set when the Banner belongs to the fallback attack set', () => {
    const build = makeMasterAtArmsBuild({
      activeWeaponSet: 3, mainSets: [1, 2, 3], bannerSets: [1], bannerPlanted: true,
    });
    const result = calculateBuild(build);
    expect(result.offence.totalDps).toBeGreaterThan(0);
    expect(result.defence.spiritReserved).toBe(0);
    build.skills[0]!.weaponSets = [1];
    expect(result.defence.armour).toBe(calculateBuild(build).defence.armour);
  });

  it('snapshots planted WS3 Defiance Banner on WS1 with WS3 passive & weapon magnitude, zero Spirit reservation, and strict WS1 exclusion', () => {
    const baseWs1 = calculateBuild(
      makeMasterAtArmsBuild({
        activeWeaponSet: 1,
        bannerSets: [3],
        bannerPlanted: false,
        ws1Nodes: [BANNER_AURA_EFFECT_WS1],
        ws3Nodes: [BANNER_AURA_EFFECT_WS3, INSPIRING_LEADER],
      }),
    );
    const plantedWs1 = calculateBuild(
      makeMasterAtArmsBuild({
        activeWeaponSet: 1,
        bannerSets: [3],
        bannerPlanted: true,
        ws1Nodes: [BANNER_AURA_EFFECT_WS1],
        ws3Nodes: [BANNER_AURA_EFFECT_WS3, INSPIRING_LEADER],
      }),
    );
    const plantedWithWs3WeaponMod = calculateBuild(
      makeMasterAtArmsBuild({
        activeWeaponSet: 1,
        bannerSets: [3],
        bannerPlanted: true,
        ws1Nodes: [BANNER_AURA_EFFECT_WS1],
        ws3Nodes: [BANNER_AURA_EFFECT_WS3],
        extraSharedNodes: [INSPIRING_LEADER],
        ws3Sword: makeSword('ws3-banner-sword', ['Banner Skills have 50% increased Aura Magnitudes']),
      }),
    );

    // Zero Spirit reserved in WS1 for a WS3-only Banner
    expect(baseWs1.defence.spiritReserved).toBe(0);
    expect(plantedWs1.defence.spiritReserved).toBe(0);
    expect(plantedWithWs3WeaponMod.defence.spiritReserved).toBe(0);

    // WS1's +12% (65439) must NOT stack with WS3's +12% (6623) -> strictly floor(30 * 1.12) = 33% MORE
    // (Body Armour Champion Cuirass carries a -5% movement speed penalty -> 95% base -> 126%/127% at +33%, 141% at +48%)
    expect(plantedWs1.defence.armour).toBe(Math.round(baseWs1.defence.armour * 1.33));
    expect(plantedWs1.defence.evasion).toBe(Math.round(baseWs1.defence.evasion * 1.33));
    expect(plantedWs1.defence.movementSpeedPct).toBeCloseTo(baseWs1.defence.movementSpeedPct * 1.33, 0);
    // WS3-only Inspiring Leader does NOT apply on WS1 (matches upstream PoB2 ExtraAuraEffect on active modDB)
    expect(plantedWs1.defence.fireResist).toBe(baseWs1.defence.fireResist);

    // WS3 weapon +50% + WS3 passive +12% = +62% -> floor(30 * 1.62) = 48% MORE Armour/Evasion & +48% Movement Speed
    // Shared Inspiring Leader (+25%) scaled by +62% -> floor(25 * 1.62) = +40% all Ele Res
    expect(plantedWithWs3WeaponMod.defence.armour).toBe(Math.round(baseWs1.defence.armour * 1.48));
    expect(plantedWithWs3WeaponMod.defence.evasion).toBe(Math.round(baseWs1.defence.evasion * 1.48));
    expect(plantedWithWs3WeaponMod.defence.movementSpeedPct).toBeCloseTo(baseWs1.defence.movementSpeedPct * 1.48, 0);
    expect(plantedWithWs3WeaponMod.defence.fireResist - baseWs1.defence.fireResist).toBe(40);
  });

  it('snapshots War Banner, Dread Banner, Enduring Legacy, WS2 swaps, and AuraEffect passives cleanly', () => {
    const base = calculateBuild(
      makeMasterAtArmsBuild({
        activeWeaponSet: 1,
        bannerSets: [3],
        bannerPlanted: false,
        ws3Nodes: [BANNER_AURA_EFFECT_WS3],
      }),
    );

    // War Banner on WS3 boosts WS1 Attack DPS with 0 Spirit reserved
    const warWs3 = calculateBuild(
      makeMasterAtArmsBuild({
        activeWeaponSet: 1,
        bannerGemId: 'poe2_warbanner',
        bannerSets: [3],
        bannerPlanted: true,
        ws3Nodes: [BANNER_AURA_EFFECT_WS3],
      }),
    );
    expect(warWs3.defence.spiritReserved).toBe(0);
    expect(warWs3.offence.totalDps).toBeGreaterThan(base.offence.totalDps * 1.7);

    // Dread Banner on WS3 boosts Max Ele Resist with 0 Spirit reserved
    const dreadWs3 = calculateBuild(
      makeMasterAtArmsBuild({
        activeWeaponSet: 1,
        bannerGemId: 'poe2_dreadbanner',
        bannerSets: [3],
        bannerPlanted: true,
        ws3Nodes: [BANNER_AURA_EFFECT_WS3],
      }),
    );
    expect(dreadWs3.defence.spiritReserved).toBe(0);
    expect(dreadWs3.defence.fireMaxResist).toBeGreaterThan(base.defence.fireMaxResist);

    // Enduring Legacy + Defiance Banner on WS3: inactive unless bannerPlanted === true; -50% MORE when planted
    const legacyUnset = calculateBuild(
      makeMasterAtArmsBuild({
        activeWeaponSet: 1,
        bannerSets: [3],
        bannerPlanted: undefined,
        ws3Nodes: [BANNER_AURA_EFFECT_WS3],
        extraBannerGems: [{ instanceId: 'g-leg', gemId: 'poe2_enduringlegacy', level: 20 }],
      }),
    );
    const legacyPlanted = calculateBuild(
      makeMasterAtArmsBuild({
        activeWeaponSet: 1,
        bannerSets: [3],
        bannerPlanted: true,
        ws3Nodes: [BANNER_AURA_EFFECT_WS3],
        extraBannerGems: [{ instanceId: 'g-leg', gemId: 'poe2_enduringlegacy', level: 20 }],
      }),
    );
    expect(legacyUnset.defence.armour).toBe(base.defence.armour);
    expect(legacyUnset.defence.spiritReserved).toBe(0);
    // floor(30 * 1.12 * 0.50) = 16% MORE Armour & Evasion
    expect(legacyPlanted.defence.armour).toBe(Math.round(base.defence.armour * 1.16));
    expect(legacyPlanted.defence.evasion).toBe(Math.round(base.defence.evasion * 1.16));
    expect(legacyPlanted.defence.spiritReserved).toBe(0);

    // Generic AuraEffect passive (Bolstering Presence +12%) on WS3 vs WS1
    const bolsteringBase = calculateBuild(
      makeMasterAtArmsBuild({
        activeWeaponSet: 1,
        bannerSets: [3],
        bannerPlanted: false,
        extraSharedNodes: sharedBolsteringPath,
      }),
    );
    const bolsteringWs3 = calculateBuild(
      makeMasterAtArmsBuild({
        activeWeaponSet: 1,
        bannerSets: [3],
        bannerPlanted: true,
        extraSharedNodes: sharedBolsteringPath,
        ws3Nodes: [BOLSTERING_PRESENCE],
      }),
    );
    const bolsteringWs1Only = calculateBuild(
      makeMasterAtArmsBuild({
        activeWeaponSet: 1,
        bannerSets: [3],
        bannerPlanted: true,
        extraSharedNodes: sharedBolsteringPath,
        ws1Nodes: [BOLSTERING_PRESENCE],
      }),
    );
    // Shortest path to Bolstering Presence (64299) passes through shared travel node 17655 (+5% AuraEffect):
    // - Neither WS1 nor WS3 has 64299 -> strictly +5% shared -> floor(30 * 1.05) = 31% MORE
    // - WS1-only 64299 is strictly excluded from WS3 Banner -> exact match with bolsteringNeither
    // - WS3 64299 (+12%) -> total +17% -> floor(30 * 1.17) = 35% MORE Armour & Evasion
    const bolsteringNeither = calculateBuild(
      makeMasterAtArmsBuild({
        activeWeaponSet: 1,
        bannerSets: [3],
        bannerPlanted: true,
        extraSharedNodes: sharedBolsteringPath,
      }),
    );
    expect(bolsteringWs1Only.defence.armour).toBe(bolsteringNeither.defence.armour);
    expect(bolsteringWs1Only.defence.evasion).toBe(bolsteringNeither.defence.evasion);
    expect(bolsteringWs3.defence.armour).toBeGreaterThan(bolsteringWs1Only.defence.armour);
    expect(bolsteringWs3.defence.armour / bolsteringBase.defence.armour).toBeCloseTo(1.35, 2);
    expect(bolsteringWs1Only.defence.armour / bolsteringBase.defence.armour).toBeCloseTo(1.31, 2);
    expect(bolsteringWs3.defence.evasion / bolsteringBase.defence.evasion).toBeCloseTo(1.35, 2);
    expect(bolsteringWs1Only.defence.evasion / bolsteringBase.defence.evasion).toBeCloseTo(1.31, 2);

    // Symmetric Weapon Set II banner when viewing Weapon Set III
    const ws2BannerOnWs3 = calculateBuild(
      makeMasterAtArmsBuild({
        activeWeaponSet: 3,
        mainSets: [1, 2, 3],
        bannerSets: [2],
        bannerPlanted: true,
        ws2Nodes: [BANNER_AURA_EFFECT_WS3],
        ws3Sword: makeSword('ws3-sword'),
      }),
    );
    expect(ws2BannerOnWs3.defence.spiritReserved).toBe(0);
    expect(ws2BannerOnWs3.defence.armour).toBe(Math.round(base.defence.armour * 1.33));
  });

  it('enforces Set III Manifold Master gating, blocks non-Banner and linked persistent-support leaks, and guards synthetic ModDB callers', () => {
    const base = calculateBuild(
      makeMasterAtArmsBuild({
        activeWeaponSet: 1,
        withManifold: false,
        bannerSets: [3],
        bannerPlanted: false,
        ws3Nodes: [BANNER_AURA_EFFECT_WS3],
      }),
    );
    // Without Manifold Master (50042), Set III Banner cannot activate from Set I
    const lockedSet3 = calculateBuild(
      makeMasterAtArmsBuild({
        activeWeaponSet: 1,
        withManifold: false,
        bannerSets: [3],
        bannerPlanted: true,
        ws3Nodes: [BANNER_AURA_EFFECT_WS3],
      }),
    );
    expect(lockedSet3.defence.armour).toBe(base.defence.armour);
    expect(lockedSet3.defence.evasion).toBe(base.defence.evasion);
    expect(lockedSet3.defence.spiritReserved).toBe(0);

    // Linked Vitality I & Precision I on inactive WS3 Defiance Banner must NOT leak Life Regen or Accuracy onto WS1
    const withPersistentSupports = calculateBuild(
      makeMasterAtArmsBuild({
        activeWeaponSet: 1,
        bannerSets: [3],
        bannerPlanted: true,
        ws3Nodes: [BANNER_AURA_EFFECT_WS3],
        extraBannerGems: [
          { instanceId: 'g-vit', gemId: 'poe2_vitalitysupport', level: 1 },
          { instanceId: 'g-prec', gemId: 'poe2_precisionsupport', level: 1 },
        ],
      }),
    );
    expect(withPersistentSupports.defence.armour).toBe(Math.round(base.defence.armour * 1.33));
    expect(withPersistentSupports.defence.lifeRegen).toBe(base.defence.lifeRegen);
    expect(withPersistentSupports.offence.accuracyRating).toBe(base.offence.accuracyRating);
    expect(withPersistentSupports.defence.spiritReserved).toBe(0);

    // Non-Banner Spirit skills on WS3 (e.g. Herald of Thunder / Archmage) must NOT leak onto WS1
    const nonBannerWs3 = calculateBuild(
      makeMasterAtArmsBuild({
        activeWeaponSet: 1,
        bannerSets: [3],
        bannerPlanted: false,
        extraSkills: [
          {
            id: 'sg-hot',
            label: 'Herald of Thunder',
            enabled: true,
            weaponSets: [3],
            gems: [{ instanceId: 'g-hot', gemId: 'poe2_heraldofthunder', level: 20, quality: 0, enabled: true }],
          },
        ],
      }),
    );
    expect(nonBannerWs3.offence.totalDps).toBe(base.offence.totalDps);
    expect(nonBannerWs3.defence.spiritReserved).toBe(0);

    // Auto-swap path (engine.ts:233): activeWeaponSet=3, Eviscerate [1,2,3] has Sword only on WS1,
    // WS3 has +12% Banner Aura Effect (WS1 has NONE), and Defiance Banner has Vitality I + Precision I.
    // Shared [1,2,3] and explicit [3] checkbox layouts must match on WS3 magnitude, zero support leak, and 0 Spirit.
    const fallbackShared123 = calculateBuild(
      makeMasterAtArmsBuild({
        activeWeaponSet: 3,
        mainSets: [1, 2, 3],
        bannerSets: [1, 2, 3],
        bannerPlanted: true,
        ws1Nodes: [],
        ws3Nodes: [BANNER_AURA_EFFECT_WS3, INSPIRING_LEADER],
        ws3Sword: undefined,
        extraBannerGems: [
          { instanceId: 'g-vit', gemId: 'poe2_vitalitysupport', level: 1 },
          { instanceId: 'g-prec', gemId: 'poe2_precisionsupport', level: 1 },
        ],
      }),
    );
    const fallbackOnly3 = calculateBuild(
      makeMasterAtArmsBuild({
        activeWeaponSet: 3,
        mainSets: [1, 2, 3],
        bannerSets: [3],
        bannerPlanted: true,
        ws1Nodes: [],
        ws3Nodes: [BANNER_AURA_EFFECT_WS3, INSPIRING_LEADER],
        ws3Sword: undefined,
        extraBannerGems: [
          { instanceId: 'g-vit', gemId: 'poe2_vitalitysupport', level: 1 },
          { instanceId: 'g-prec', gemId: 'poe2_precisionsupport', level: 1 },
        ],
      }),
    );
    expect(fallbackShared123.defence.armour).toBe(Math.round(base.defence.armour * 1.33));
    expect(fallbackShared123.defence.evasion).toBe(Math.round(base.defence.evasion * 1.33));
    expect(fallbackShared123.defence.armour).toBe(fallbackOnly3.defence.armour);
    expect(fallbackShared123.defence.evasion).toBe(fallbackOnly3.defence.evasion);
    expect(fallbackShared123.defence.lifeRegen).toBeGreaterThan(0);
    expect(fallbackShared123.defence.lifeRegen).toBe(fallbackOnly3.defence.lifeRegen);
    expect(fallbackShared123.offence.accuracyRating).toBe(base.offence.accuracyRating);
    expect(fallbackShared123.defence.spiritReserved).toBe(60);
    expect(fallbackOnly3.defence.spiritReserved).toBe(60);

    // Viewing Set III with Set III Sceptre (+100 Spirit) + Shield (+100 Life) preserves Set III defence
    // consistently across bannerPlanted false -> true and Eviscerate [1, 2, 3] vs [1]
    const makeSet3SceptreShieldBuild = (mainSets: WeaponSetId[], bannerPlanted: boolean): Build => {
      const b = makeMasterAtArmsBuild({
        activeWeaponSet: 3,
        mainSets,
        bannerSets: [3],
        bannerPlanted,
        ws1Nodes: [BANNER_AURA_EFFECT_WS1],
        ws3Nodes: [BANNER_AURA_EFFECT_WS3],
      });
      const sceptre: Item = {
        id: 'ws3-sceptre',
        name: 'WS3 Sceptre',
        baseName: 'Rattling Sceptre',
        rarity: 'RARE',
        slotType: 'Weapon 1 Set 3',
        quality: 0,
        implicits: [],
        explicits: [],
      };
      const shield: Item = {
        id: 'ws3-shield',
        name: 'WS3 Shield',
        baseName: 'Glacial Fortress',
        rarity: 'RARE',
        slotType: 'Weapon 2 Set 3',
        quality: 0,
        implicits: [],
        explicits: ['+100 to maximum Life'],
        armourStats: { armour: 200, blockChance: 26 },
      };
      b.items[sceptre.id] = sceptre;
      b.items[shield.id] = shield;
      b.equipped['Weapon 1 Set 3'] = sceptre.id;
      b.equipped['Weapon 2 Set 3'] = shield.id;
      return b;
    };
    const ws3Shared123Off = calculateBuild(makeSet3SceptreShieldBuild([1, 2, 3], false));
    const ws3Shared123On = calculateBuild(makeSet3SceptreShieldBuild([1, 2, 3], true));
    const ws3Only1On = calculateBuild(makeSet3SceptreShieldBuild([1], true));
    expect(ws3Shared123On.defence.spirit).toBe(ws3Shared123Off.defence.spirit);
    expect(ws3Shared123On.defence.life).toBe(ws3Shared123Off.defence.life);
    expect(ws3Shared123On.defence.spirit).toBe(ws3Only1On.defence.spirit);
    expect(ws3Shared123On.defence.life).toBe(ws3Only1On.defence.life);
    expect(ws3Shared123On.defence.spiritReserved).toBe(30);
    expect(ws3Shared123On.defence.armour).toBe(Math.round(ws3Shared123Off.defence.armour * 1.33));

    // Weapon-incompatible Spirit skill on preferred set reports weapon_requirement, not inactive_weapon_set
    const incompatibleBuild = makeMasterAtArmsBuild({ activeWeaponSet: 1, mainSets: [1], bannerSets: [1] });
    delete incompatibleBuild.equipped['Weapon 1'];
    const heraldOfIceDef = getGemById('poe2', 'poe2_heraldofice')!;
    const incompatibleGroup = {
      id: 'sg-req',
      label: 'Herald of Ice',
      enabled: true,
      weaponSets: [1, 2] as WeaponSetId[],
      gems: [{ instanceId: 'g-req', gemId: 'poe2_heraldofice', level: 20, quality: 0, enabled: true }],
    };
    expect(
      spiritSkillAvailability(incompatibleBuild, incompatibleGroup, incompatibleGroup.gems[0]!, heraldOfIceDef),
    ).toBe('weapon_requirement');

    // Synthetic ModDB callers: unrelated Tree: mods must not subtract absent WS1 passives,
    // actual Tree: BannerAuraEffect mods must subtract cleanly, and active-weapon skill-specific
    // ModDB entries (AuraEffect:<Name> and <Name>AuraEffect) must never leak into inactive banners.
    const syntheticBuild = makeMasterAtArmsBuild({
      activeWeaponSet: 1,
      bannerSets: [3],
      bannerPlanted: true,
      ws1Nodes: [BANNER_AURA_EFFECT_WS1],
      ws3Nodes: [BANNER_AURA_EFFECT_WS3],
    });
    expect(buildInactiveWeaponSetBannerEffectSnapshot(syntheticBuild, new ModDB(), 3).bannerAuraEffDelta).toBe(12);

    const unrelatedTreeDb = new ModDB();
    unrelatedTreeDb.addMod({ name: 'Life', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, source: 'Tree: Unrelated' });
    expect(buildInactiveWeaponSetBannerEffectSnapshot(syntheticBuild, unrelatedTreeDb, 3).bannerAuraEffDelta).toBe(12);
    const unrelatedEval = evaluateAurasAndWatchersEye({ build: syntheticBuild, playerDb: unrelatedTreeDb });
    expect(unrelatedEval.playerDb.calcStat('Armour').sources).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'MORE', value: 33 })]),
    );

    const actualTreeDb = new ModDB();
    actualTreeDb.addMod({
      name: 'BannerAuraEffect',
      type: 'INC',
      value: 12,
      flags: 0,
      keywordFlags: 0,
      source: 'Tree: Actual',
    });
    expect(buildInactiveWeaponSetBannerEffectSnapshot(syntheticBuild, actualTreeDb, 3).bannerAuraEffDelta).toBe(0);
    const actualEval = evaluateAurasAndWatchersEye({ build: syntheticBuild, playerDb: actualTreeDb });
    expect(actualEval.playerDb.calcStat('Armour').sources).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'MORE', value: 33 })]),
    );

    const noPassiveBuild = makeMasterAtArmsBuild({
      activeWeaponSet: 1,
      bannerSets: [3],
      bannerPlanted: true,
      ws1Nodes: [],
      ws3Nodes: [],
    });
    for (const statName of ['AuraEffect:Defiance Banner', 'DefianceBannerAuraEffect'] as const) {
      for (const source of [
        'Unique (Weapon 1): Synthetic',
        'PoE 2 Rune (Weapon 1): Synthetic',
        'Focus Effect (+100% Focus: Synthetic)',
        'Quiver Effect (+100% Quiver: Synthetic)',
        'Socketed (Weapon 1 1): Synthetic',
      ]) {
        const db = new ModDB();
        db.addMod({ name: statName, type: 'INC', value: 50, flags: 0, keywordFlags: 0, source });
        const out = evaluateAurasAndWatchersEye({ build: noPassiveBuild, playerDb: db });
        expect(out.playerDb.calcStat('Armour').sources).toEqual(
          expect.arrayContaining([expect.objectContaining({ type: 'MORE', value: 30 })]),
        );
      }
      const sharedDb = new ModDB();
      sharedDb.addMod({ name: statName, type: 'INC', value: 50, flags: 0, keywordFlags: 0, source: 'Custom' });
      const sharedOut = evaluateAurasAndWatchersEye({ build: noPassiveBuild, playerDb: sharedDb });
      expect(sharedOut.playerDb.calcStat('Armour').sources).toEqual(
        expect.arrayContaining([expect.objectContaining({ type: 'MORE', value: 45 })]),
      );

      // Flagged named aura modifiers (ModFlag.Spell | KeywordFlag.Aura) must use identical query flags
      // in both the active resolver and inactive snapshot subtraction (no over-subtraction to 15% MORE).
      const flaggedActiveDb = new ModDB();
      flaggedActiveDb.addMod({
        name: statName,
        type: 'INC',
        value: 50,
        flags: ModFlag.Spell,
        keywordFlags: KeywordFlag.Aura,
        source: 'Item (Weapon 1): Synthetic',
      });
      const flaggedActiveOut = evaluateAurasAndWatchersEye({ build: noPassiveBuild, playerDb: flaggedActiveDb });
      expect(flaggedActiveOut.playerDb.calcStat('Armour').sources).toEqual(
        expect.arrayContaining([expect.objectContaining({ type: 'MORE', value: 30 })]),
      );

      const flaggedSharedDb = new ModDB();
      flaggedSharedDb.addMod({
        name: statName,
        type: 'INC',
        value: 50,
        flags: ModFlag.Spell,
        keywordFlags: KeywordFlag.Aura,
        source: 'Custom',
      });
      const flaggedSharedOut = evaluateAurasAndWatchersEye({ build: noPassiveBuild, playerDb: flaggedSharedDb });
      expect(flaggedSharedOut.playerDb.calcStat('Armour').sources).toEqual(
        expect.arrayContaining([expect.objectContaining({ type: 'MORE', value: 45 })]),
      );
    }

    // Flagged active-weapon vs shared BannerAuraEffect must also stay symmetrical.
    const flaggedActiveBannerDb = new ModDB();
    flaggedActiveBannerDb.addMod({
      name: 'BannerAuraEffect',
      type: 'INC',
      value: 50,
      flags: ModFlag.Spell,
      keywordFlags: KeywordFlag.Aura,
      source: 'Item (Weapon 1): Synthetic',
    });
    const flaggedActiveBannerOut = evaluateAurasAndWatchersEye({ build: noPassiveBuild, playerDb: flaggedActiveBannerDb });
    expect(flaggedActiveBannerOut.playerDb.calcStat('Armour').sources).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'MORE', value: 30 })]),
    );
    const flaggedSharedBannerDb = new ModDB();
    flaggedSharedBannerDb.addMod({
      name: 'BannerAuraEffect',
      type: 'INC',
      value: 50,
      flags: ModFlag.Spell,
      keywordFlags: KeywordFlag.Aura,
      source: 'Custom',
    });
    const flaggedSharedBannerOut = evaluateAurasAndWatchersEye({ build: noPassiveBuild, playerDb: flaggedSharedBannerDb });
    expect(flaggedSharedBannerOut.playerDb.calcStat('Armour').sources).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'MORE', value: 45 })]),
    );

    // Generic AuraEffect / AuraEffectOnSelf with a condition derived during prepareAuraAndBuffs
    // (Unearth -> UsedMinionSkillRecently) must agree between baseline and inactive Banner snapshot.
    for (const statName of ['AuraEffect', 'AuraEffectOnSelf'] as const) {
      const unearthBuild = makeMasterAtArmsBuild({
        activeWeaponSet: 1,
        bannerSets: [3],
        bannerPlanted: true,
        ws1Nodes: [],
        ws3Nodes: [],
      });
      unearthBuild.skills[0]!.gems[0] = {
        ...unearthBuild.skills[0]!.gems[0]!,
        gemId: 'poe2_unearth',
      };
      const condTag = { type: 'Condition' as const, var: 'UsedMinionSkillRecently' };
      const activePosDb = new ModDB();
      activePosDb.addMod({
        name: statName,
        type: 'INC',
        value: 50,
        flags: ModFlag.Spell,
        keywordFlags: KeywordFlag.Aura,
        source: 'Item (Weapon 1): Synthetic',
        tags: [condTag],
      });
      expect(
        evaluateAurasAndWatchersEye({ build: unearthBuild, playerDb: activePosDb }).playerDb.calcStat('Armour').sources,
      ).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'MORE', value: 30 })]));

      const sharedPosDb = new ModDB();
      sharedPosDb.addMod({
        name: statName,
        type: 'INC',
        value: 50,
        flags: ModFlag.Spell,
        keywordFlags: KeywordFlag.Aura,
        source: 'Custom',
        tags: [condTag],
      });
      expect(
        evaluateAurasAndWatchersEye({ build: unearthBuild, playerDb: sharedPosDb }).playerDb.calcStat('Armour').sources,
      ).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'MORE', value: 45 })]));

      const activeNegDb = new ModDB();
      activeNegDb.addMod({
        name: statName,
        type: 'INC',
        value: 50,
        flags: ModFlag.Spell,
        keywordFlags: KeywordFlag.Aura,
        source: 'Item (Weapon 1): Synthetic',
        tags: [{ ...condTag, neg: true }],
      });
      expect(
        evaluateAurasAndWatchersEye({ build: unearthBuild, playerDb: activeNegDb }).playerDb.calcStat('Armour').sources,
      ).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'MORE', value: 30 })]));

      // Dynamic ModDB Condition:* / Multiplier:* providers must stay synchronized between
      // generic baseline and inactive Banner snapshot subtraction (positive, negated, multiplier).
      for (const neg of [false, true]) {
        const dynCondDb = new ModDB();
        dynCondDb.addMods([
          { name: 'Condition:SyntheticAuraEffectGate', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: 'Custom' },
          {
            name: statName,
            type: 'INC',
            value: 50,
            flags: ModFlag.Spell,
            keywordFlags: KeywordFlag.Aura,
            source: 'Item (Weapon 1): Synthetic',
            tags: [{ type: 'Condition', var: 'SyntheticAuraEffectGate', neg }],
          },
        ]);
        expect(
          evaluateAurasAndWatchersEye({ build: noPassiveBuild, playerDb: dynCondDb }).playerDb.calcStat('Armour').sources,
        ).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'MORE', value: 30 })]));
      }
      const dynMultDb = new ModDB();
      dynMultDb.addMods([
        { name: 'Multiplier:SyntheticAuraEffectScale', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, source: 'Custom' },
        {
          name: statName,
          type: 'INC',
          value: 50,
          flags: ModFlag.Spell,
          keywordFlags: KeywordFlag.Aura,
          source: 'Item (Weapon 1): Synthetic',
          tags: [{ type: 'Multiplier', var: 'SyntheticAuraEffectScale' }],
        },
      ]);
      expect(
        evaluateAurasAndWatchersEye({ build: noPassiveBuild, playerDb: dynMultDb }).playerDb.calcStat('Armour').sources,
      ).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'MORE', value: 30 })]));

      // Parent/child OVERRIDE precedence on Multiplier:* must be preserved in both live child
      // ModDB overlays and flattened clones (child OVERRIDE 2 shadows parent OVERRIDE 1 -> -100
      // subtracted against +100 baseline -> 30% MORE Armour, never 45%).
      for (const flattened of [false, true]) {
        const parentDb = new ModDB();
        parentDb.addMod({
          name: 'Multiplier:SyntheticAuraEffectScale',
          type: 'OVERRIDE',
          value: 1,
          flags: 0,
          keywordFlags: 0,
          source: 'Custom',
        });
        const childDb = parentDb.createChild();
        childDb.addMods([
          {
            name: 'Multiplier:SyntheticAuraEffectScale',
            type: 'OVERRIDE',
            value: 2,
            flags: 0,
            keywordFlags: 0,
            source: 'Custom',
          },
          {
            name: statName,
            type: 'INC',
            value: 50,
            flags: ModFlag.Spell,
            keywordFlags: KeywordFlag.Aura,
            source: 'Item (Weapon 1): Synthetic',
            tags: [{ type: 'Multiplier', var: 'SyntheticAuraEffectScale' }],
          },
        ]);
        const targetDb = flattened ? childDb.clone() : childDb;
        expect(
          evaluateAurasAndWatchersEye({ build: noPassiveBuild, playerDb: targetDb }).playerDb.calcStat('Armour').sources,
        ).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'MORE', value: 30 })]));

        // Dynamic condition alias (`Condition:AlreadyShocked` -> `Shocked`) and nested composite
        // multiplier (`Multiplier:TotalCharges` on a provider mod) must stay registered in
        // `cloneDynamicContext` across both live child DBs and flattened clones.
        const aliasParent = new ModDB();
        aliasParent.addMod({
          name: 'Condition:AlreadyShocked',
          type: 'FLAG',
          value: true,
          flags: 0,
          keywordFlags: 0,
          source: 'Custom',
        });
        const aliasChild = aliasParent.createChild();
        aliasChild.addMod({
          name: statName,
          type: 'INC',
          value: 50,
          flags: ModFlag.Spell,
          keywordFlags: KeywordFlag.Aura,
          source: 'Item (Weapon 1): Synthetic',
          tags: [{ type: 'Condition', var: 'Shocked' }],
        });
        expect(
          evaluateAurasAndWatchersEye({
            build: noPassiveBuild,
            playerDb: flattened ? aliasChild.clone() : aliasChild,
          }).playerDb.calcStat('Armour').sources,
        ).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'MORE', value: 30 })]));

        const totalChargesParent = new ModDB();
        totalChargesParent.setMultiplier('PowerCharge', 2);
        totalChargesParent.addMod({
          name: 'Multiplier:SyntheticAuraEffectScale',
          type: 'BASE',
          value: 1,
          flags: 0,
          keywordFlags: 0,
          source: 'Custom',
          tags: [{ type: 'Multiplier', var: 'TotalCharges' }],
        });
        const totalChargesChild = totalChargesParent.createChild();
        totalChargesChild.addMod({
          name: statName,
          type: 'INC',
          value: 50,
          flags: ModFlag.Spell,
          keywordFlags: KeywordFlag.Aura,
          source: 'Item (Weapon 1): Synthetic',
          tags: [{ type: 'Multiplier', var: 'SyntheticAuraEffectScale' }],
        });
        expect(
          evaluateAurasAndWatchersEye({
            build: noPassiveBuild,
            playerDb: flattened ? totalChargesChild.clone() : totalChargesChild,
          }).playerDb.calcStat('Armour').sources,
        ).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'MORE', value: 30 })]));

        // Shared aura modifier depending on a Set I weapon Condition:* or Multiplier:* provider
        // must re-evaluate under the Set III source context (excluding the Set I weapon provider).
        const sharedCondParent = new ModDB();
        sharedCondParent.addMod({
          name: statName,
          type: 'INC',
          value: 50,
          flags: ModFlag.Spell,
          keywordFlags: KeywordFlag.Aura,
          source: 'Custom',
          tags: [{ type: 'Condition', var: 'Shocked' }],
        });
        const sharedCondChild = sharedCondParent.createChild();
        sharedCondChild.addMod({
          name: 'Condition:AlreadyShocked',
          type: 'FLAG',
          value: true,
          flags: 0,
          keywordFlags: 0,
          source: 'Item (Weapon 1): Synthetic',
        });
        expect(
          evaluateAurasAndWatchersEye({
            build: noPassiveBuild,
            playerDb: flattened ? sharedCondChild.clone() : sharedCondChild,
          }).playerDb.calcStat('Armour').sources,
        ).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'MORE', value: 30 })]));

        const sharedOvParent = new ModDB();
        sharedOvParent.addMods([
          {
            name: 'Multiplier:SyntheticAuraEffectScale',
            type: 'OVERRIDE',
            value: 1,
            flags: 0,
            keywordFlags: 0,
            source: 'Custom',
          },
          {
            name: statName,
            type: 'INC',
            value: 50,
            flags: ModFlag.Spell,
            keywordFlags: KeywordFlag.Aura,
            source: 'Custom',
            tags: [{ type: 'Multiplier', var: 'SyntheticAuraEffectScale' }],
          },
        ]);
        const sharedOvChild = sharedOvParent.createChild();
        sharedOvChild.addMod({
          name: 'Multiplier:SyntheticAuraEffectScale',
          type: 'OVERRIDE',
          value: 2,
          flags: 0,
          keywordFlags: 0,
          source: 'Item (Weapon 1): Synthetic',
        });
        expect(
          evaluateAurasAndWatchersEye({
            build: noPassiveBuild,
            playerDb: flattened ? sharedOvChild.clone() : sharedOvChild,
          }).playerDb.calcStat('Armour').sources,
        ).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'MORE', value: 45 })]));
      }

      // Two-active main skill group must derive UsedMinionSkillRecently from mainActiveSkillIndex
      // rather than blindly picking the first active gem.
      for (const [unearthFirst, idx, expectRecent, expectedMore] of [
        [true, 1, true, 45],
        [true, 2, false, 30],
        [false, 1, false, 30],
        [false, 2, true, 45],
      ] as const) {
        const twoActiveBuild = makeMasterAtArmsBuild({
          activeWeaponSet: 1,
          bannerSets: [3],
          bannerPlanted: true,
          ws1Nodes: [],
          ws3Nodes: [],
        });
        const evisGem = twoActiveBuild.skills[0]!.gems[0]!;
        const unearthGem = { ...evisGem, instanceId: 'g-unearth', gemId: 'poe2_unearth' };
        twoActiveBuild.skills[0]!.gems = unearthFirst ? [unearthGem, evisGem] : [evisGem, unearthGem];
        twoActiveBuild.skills[0]!.mainActiveSkillIndex = idx;
        const selDb = new ModDB();
        selDb.addMod({
          name: statName,
          type: 'INC',
          value: 50,
          flags: ModFlag.Spell,
          keywordFlags: KeywordFlag.Aura,
          source: 'Custom',
          tags: [condTag],
        });
        const selOut = evaluateAurasAndWatchersEye({ build: twoActiveBuild, playerDb: selDb });
        expect(Boolean(selOut.playerDb.getEvalContext().conditions.UsedMinionSkillRecently)).toBe(expectRecent);
        expect(selOut.playerDb.calcStat('Armour').sources).toEqual(
          expect.arrayContaining([expect.objectContaining({ type: 'MORE', value: expectedMore })]),
        );
      }
    }

    // Condition change between candidate collection and Banner application (e.g., an earlier
    // Herald of Ice setting `AffectedByHerald`): Banner-specific deltas (`BannerAuraEffect`,
    // `AuraEffect:Defiance Banner`) must evaluate against the live `playerDb` at application
    // time so a previously active Set I modifier is not subtracted after becoming inactive.
    for (const bannerStatName of ['BannerAuraEffect', 'AuraEffect:Defiance Banner'] as const) {
      for (const flattened of [false, true]) {
        const heraldBannerBuild = makeMasterAtArmsBuild({
          activeWeaponSet: 1,
          bannerSets: [3],
          bannerPlanted: true,
          ws1Nodes: [],
          ws3Nodes: [],
        });
        const heraldGroup = {
          id: 'sg-herald-first',
          label: 'Herald of Ice',
          enabled: true,
          weaponSets: [1, 2, 3] as WeaponSetId[],
          gems: [{ instanceId: 'g-hoi', gemId: 'poe2_heraldofice', level: 20, quality: 0, enabled: true }],
        };
        heraldBannerBuild.skills = [heraldBannerBuild.skills[0]!, heraldGroup, heraldBannerBuild.skills[1]!];

        const parent = new ModDB();
        parent.addMod({
          name: bannerStatName,
          type: 'INC',
          value: 50,
          flags: ModFlag.Spell,
          keywordFlags: KeywordFlag.Aura,
          source: 'Custom',
          tags: [
            { type: 'Condition', var: 'Shocked' },
            { type: 'Condition', var: 'AffectedByHerald', neg: true },
          ],
        });
        const child = parent.createChild();
        child.addMod({
          name: 'Condition:AlreadyShocked',
          type: 'FLAG',
          value: true,
          flags: 0,
          keywordFlags: 0,
          source: 'Item (Weapon 1): Synthetic',
        });
        const out = evaluateAurasAndWatchersEye({
          build: heraldBannerBuild,
          playerDb: flattened ? child.clone() : child,
        });
        expect(out.playerDb.getEvalContext().conditions.AffectedByHerald).toBe(true);
        expect(out.playerDb.calcStat('Armour').sources).toEqual(
          expect.arrayContaining([expect.objectContaining({ type: 'MORE', value: 30 })]),
        );

        // Duplicate Defiance Banners (Set I vs Set III) preceded by Herald of Ice:
        // Set I's +50% (!AffectedByHerald) is disabled once the Herald applies, so application-time
        // duplicate re-ranking must pick the unconditional +20% Set III copy (36% MORE Armour)
        // in both group orders; without the Herald it picks the stronger +50% Set I copy (45%).
        for (const ws1First of [true, false]) {
          for (const includeHerald of [true, false]) {
            const dupHeraldBuild = makeMasterAtArmsBuild({
              activeWeaponSet: 1,
              bannerSets: [3],
              bannerPlanted: true,
              ws1Nodes: [],
              ws3Nodes: [],
              ws3Sword: makeSword('ws3-uncond', [
                bannerStatName === 'BannerAuraEffect'
                  ? 'Banner Skills have 20% increased Aura Magnitudes'
                  : 'Defiance Banner has 20% increased Aura Effect',
              ]),
            });
            const ws1BannerGroup = {
              id: 'sg-banner-ws1-herald',
              label: 'Defiance Banner WS1',
              enabled: true,
              weaponSets: [1] as WeaponSetId[],
              gems: [{ instanceId: 'g-banner-ws1-h', gemId: 'poe2_defiancebanner', level: 20, quality: 0, enabled: true }],
            };
            const ws3BannerGroup = dupHeraldBuild.skills[1]!;
            const bannersOrdered = ws1First ? [ws1BannerGroup, ws3BannerGroup] : [ws3BannerGroup, ws1BannerGroup];
            dupHeraldBuild.skills = includeHerald
              ? [dupHeraldBuild.skills[0]!, heraldGroup, ...bannersOrdered]
              : [dupHeraldBuild.skills[0]!, ...bannersOrdered];

            const dupParent = new ModDB();
            const dupChild = dupParent.createChild();
            dupChild.addMod({
              name: bannerStatName,
              type: 'INC',
              value: 50,
              flags: ModFlag.Spell,
              keywordFlags: KeywordFlag.Aura,
              source: 'Item (Weapon 1): Synthetic',
              tags: [{ type: 'Condition', var: 'AffectedByHerald', neg: true }],
            });
            const dupOut = evaluateAurasAndWatchersEye({
              build: dupHeraldBuild,
              playerDb: flattened ? dupChild.clone() : dupChild,
            });
            expect(dupOut.playerDb.calcStat('Armour').sources).toEqual(
              expect.arrayContaining([expect.objectContaining({ type: 'MORE', value: includeHerald ? 36 : 45 })]),
            );
          }
        }
      }
    }

    // Node-ID attribution: a shared passive (6623) emitting the same text/source as an absent
    // Set I passive (65439) must NOT be misattributed to Set I and subtracted (for both canonical
    // `sourceNodeId` and legacy synthetic `nodeId`, and for both BannerAuraEffect and QuiverEffect).
    const sharedVsActiveBuild = makeMasterAtArmsBuild({
      activeWeaponSet: 1,
      bannerSets: [3],
      bannerPlanted: true,
      extraSharedNodes: [BANNER_AURA_EFFECT_WS3],
      ws1Nodes: [BANNER_AURA_EFFECT_WS1],
      ws3Nodes: [],
    });
    const sharedNodeOnlyDb = new ModDB();
    sharedNodeOnlyDb.addMod({
      name: 'BannerAuraEffect',
      type: 'INC',
      value: 12,
      flags: 0,
      keywordFlags: 0,
      source: 'Tree: Banner Aura Effect',
      sourceNodeId: BANNER_AURA_EFFECT_WS3,
    });
    expect(buildInactiveWeaponSetBannerEffectSnapshot(sharedVsActiveBuild, sharedNodeOnlyDb, 3).bannerAuraEffDelta).toBe(0);
    const sharedNodeOut = evaluateAurasAndWatchersEye({ build: sharedVsActiveBuild, playerDb: sharedNodeOnlyDb });
    expect(sharedNodeOut.playerDb.calcStat('Armour').sources).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'MORE', value: 33 })]),
    );

    const activeNodeOnlyDb = new ModDB();
    activeNodeOnlyDb.addMod({
      name: 'BannerAuraEffect',
      type: 'INC',
      value: 12,
      flags: 0,
      keywordFlags: 0,
      source: 'Tree: Banner Aura Effect',
      sourceNodeId: BANNER_AURA_EFFECT_WS1,
    });
    expect(buildInactiveWeaponSetBannerEffectSnapshot(sharedVsActiveBuild, activeNodeOnlyDb, 3).bannerAuraEffDelta).toBe(-12);
    const activeNodeOut = evaluateAurasAndWatchersEye({ build: sharedVsActiveBuild, playerDb: activeNodeOnlyDb });
    expect(activeNodeOut.playerDb.calcStat('Armour').sources).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'MORE', value: 30 })]),
    );

    const sharedVsActiveQuiverBuild = makeMasterAtArmsBuild({
      activeWeaponSet: 1,
      bannerSets: [3],
      bannerPlanted: true,
      ws3Sword: {
        id: 'ws3-bow-nodeid',
        name: 'Test Bow',
        baseName: 'Shortbow',
        rarity: 'RARE',
        slotType: 'Weapon 1 Set 3',
        quality: 0,
        implicits: [],
        explicits: [],
        weaponStats: {
          weaponType: 'Bow',
          twoHanded: true,
          physicalMin: 10,
          physicalMax: 20,
          attacksPerSecond: 1.2,
          critChance: 5,
        },
      },
      extraSharedNodes: [BANNER_AURA_EFFECT_WS3],
      ws1Nodes: [BANNER_AURA_EFFECT_WS1],
      ws3Nodes: [],
    });
    sharedVsActiveQuiverBuild.items['ws3-quiver-nodeid'] = {
      id: 'ws3-quiver-nodeid',
      name: 'Test Quiver',
      baseName: 'Broadhead Quiver',
      rarity: 'RARE',
      slotType: 'Weapon 2 Set 3',
      quality: 0,
      implicits: [],
      explicits: ['Banner Skills have 50% increased Aura Magnitudes'],
    };
    sharedVsActiveQuiverBuild.equipped['Weapon 2 Set 3'] = 'ws3-quiver-nodeid';
    sharedVsActiveQuiverBuild.tree.nodeOverrides = {
      [BANNER_AURA_EFFECT_WS1]: { stats: ['50% increased bonuses gained from Equipped Quiver'] },
      [BANNER_AURA_EFFECT_WS3]: { stats: ['50% increased bonuses gained from Equipped Quiver'] },
    };
    const sharedQuiverOnlyDb = new ModDB();
    sharedQuiverOnlyDb.addMod({
      name: 'QuiverEffect',
      type: 'INC',
      value: 50,
      flags: 0,
      keywordFlags: 0,
      source: 'Tree: Banner Aura Effect',
      sourceNodeId: BANNER_AURA_EFFECT_WS3,
    });
    const sharedQuiverSnap = buildInactiveWeaponSetBannerEffectSnapshot(sharedVsActiveQuiverBuild, sharedQuiverOnlyDb, 3);
    expect(sharedQuiverSnap.bannerAuraEffDelta).toBe(75);
    const activeQuiverOnlyDb = new ModDB();
    activeQuiverOnlyDb.addMod({
      name: 'QuiverEffect',
      type: 'INC',
      value: 50,
      flags: 0,
      keywordFlags: 0,
      source: 'Tree: Banner Aura Effect',
      sourceNodeId: BANNER_AURA_EFFECT_WS1,
    });
    const activeQuiverSnap = buildInactiveWeaponSetBannerEffectSnapshot(sharedVsActiveQuiverBuild, activeQuiverOnlyDb, 3);
    expect(activeQuiverSnap.bannerAuraEffDelta).toBe(50);
  });

  it('deduplicates duplicate Banners order-independently with per-skill effects and isolates source Focus/Quiver scaling', () => {
    const base = calculateBuild(
      makeMasterAtArmsBuild({
        activeWeaponSet: 1,
        bannerSets: [3],
        bannerPlanted: false,
      }),
    );

    // Duplicate Defiance Banner across [1] and [3] where WS3 weapon grants per-skill Aura Effect:
    // both group orders must pick the stronger WS3 aura (floor(30 * 1.70) = 51% MORE) while reserving 30 Spirit for WS1.
    const makeDup = (ws1First: boolean) => {
      const b = makeMasterAtArmsBuild({
        activeWeaponSet: 1,
        bannerSets: [3],
        bannerPlanted: true,
        ws3Sword: makeSword('ws3-perskill', ['Defiance Banner has 70% increased Aura Effect']),
      });
      const ws1Group = {
        id: 'sg-banner-ws1',
        label: 'Defiance Banner WS1',
        enabled: true,
        weaponSets: [1] as WeaponSetId[],
        gems: [{ instanceId: 'g-banner-ws1', gemId: 'poe2_defiancebanner', level: 20, quality: 0, enabled: true }],
      };
      const ws3Group = b.skills[1]!;
      b.skills = ws1First ? [b.skills[0]!, ws1Group, ws3Group] : [b.skills[0]!, ws3Group, ws1Group];
      return calculateBuild(b);
    };
    const dupFirst = makeDup(true);
    const dupLast = makeDup(false);
    expect(dupFirst.defence.armour).toBe(Math.round(base.defence.armour * 1.51));
    expect(dupLast.defence.armour).toBe(dupFirst.defence.armour);
    expect(dupFirst.defence.evasion).toBe(dupLast.defence.evasion);
    expect(dupFirst.defence.spiritReserved).toBe(30);
    expect(dupLast.defence.spiritReserved).toBe(30);

    // Inactive WS3 Widowhail (+200% QuiverEffect) + Quiver Banner/per-skill mod -> scales 50% to 150% (75% MORE)
    for (const quiverLine of [
      'Banner Skills have 50% increased Aura Magnitudes',
      'Defiance Banner has 50% increased Aura Effect',
    ]) {
      const b = makeMasterAtArmsBuild({
        activeWeaponSet: 1,
        bannerSets: [3],
        bannerPlanted: true,
      });
      const widowhail: Item = {
        id: 'ws3-widowhail',
        name: 'Widowhail',
        baseName: 'Crude Bow',
        rarity: 'UNIQUE',
        slotType: 'Weapon 1',
        quality: 0,
        implicits: [],
        explicits: ['200% increased bonuses gained from Equipped Quiver'],
        weaponStats: { weaponType: 'Bow', twoHanded: true, physicalMin: 10, physicalMax: 20, attacksPerSecond: 1.2, critChance: 5 },
      };
      const quiver: Item = {
        id: 'ws3-quiver',
        name: 'Banner Quiver',
        baseName: 'Broadhead Quiver',
        rarity: 'RARE',
        slotType: 'Weapon 2',
        quality: 0,
        implicits: [],
        explicits: [quiverLine],
      };
      b.items[widowhail.id] = widowhail;
      b.items[quiver.id] = quiver;
      b.equipped['Weapon 1 Set 3'] = widowhail.id;
      b.equipped['Weapon 2 Set 3'] = quiver.id;
      const out = calculateBuild(b);
      expect(out.defence.armour).toBe(Math.round(base.defence.armour * 1.75));
      expect(out.defence.evasion).toBe(Math.round(base.defence.evasion * 1.75));
    }

    // Active Set I Focus reduction (-50%) must NOT leak into an unscaled Set III Focus (+50% Banner Aura Magnitude -> 45% MORE)
    const focusBuild = makeMasterAtArmsBuild({
      activeWeaponSet: 1,
      bannerSets: [3],
      bannerPlanted: true,
    });
    focusBuild.items['ws1-sword'] = makeSword('ws1-sword', ['50% reduced bonuses gained from Equipped Focus']);
    const ws3Wand: Item = {
      id: 'ws3-wand',
      name: 'WS3 Wand',
      baseName: 'Withered Wand',
      rarity: 'RARE',
      slotType: 'Weapon 1',
      quality: 0,
      implicits: [],
      explicits: [],
      weaponStats: { weaponType: 'Wand', twoHanded: false, physicalMin: 10, physicalMax: 20, attacksPerSecond: 1.3, critChance: 5 },
    };
    const ws3Focus: Item = {
      id: 'ws3-focus',
      name: 'WS3 Focus',
      baseName: 'Twig Focus',
      rarity: 'RARE',
      slotType: 'Weapon 2',
      quality: 0,
      implicits: [],
      explicits: ['Banner Skills have 50% increased Aura Magnitudes'],
      armourStats: { energyShield: 50 },
    };
    focusBuild.items[ws3Wand.id] = ws3Wand;
    focusBuild.items[ws3Focus.id] = ws3Focus;
    focusBuild.equipped['Weapon 1 Set 3'] = ws3Wand.id;
    focusBuild.equipped['Weapon 2 Set 3'] = ws3Focus.id;
    const focusOut = calculateBuild(focusBuild);
    expect(focusOut.defence.armour).toBe(Math.round(base.defence.armour * 1.45));
    expect(focusOut.defence.evasion).toBe(Math.round(base.defence.evasion * 1.45));
  });

  it('deduplicates same-group Enduring Legacy reservations, aligns enableGlobal1=false, and preserves per-base Body Armour movement penalties', () => {
    // 1. Enduring Legacy with enableGlobal1=false still applies Legacy auraMore and 60 Spirit on active Set III
    const legacyFlagBuild = makeMasterAtArmsBuild({
      activeWeaponSet: 3,
      mainSets: [1, 2, 3],
      bannerSets: [3],
      bannerPlanted: true,
      ws3Sword: makeSword('ws3-sword'),
      extraBannerGems: [{ instanceId: 'g-legacy', gemId: 'poe2_enduringlegacy', level: 20 }],
    });
    legacyFlagBuild.skills[1]!.gems[1]!.enableGlobal1 = false;
    const legacyFlagOut = calculateBuild(legacyFlagBuild);
    expect(legacyFlagOut.defence.spiritReserved).toBe(60);
    // Lv20 Enduring Legacy -> -50% MORE -> floor(30 * 0.5) = 15% MORE Armour
    const unplantedWs3 = calculateBuild(
      makeMasterAtArmsBuild({
        activeWeaponSet: 3,
        mainSets: [1, 2, 3],
        bannerSets: [3],
        bannerPlanted: false,
        ws3Sword: makeSword('ws3-sword'),
      }),
    );
    expect(legacyFlagOut.defence.armour).toBe(Math.round(unplantedWs3.defence.armour * 1.15));

    // 2. Duplicate enabled Enduring Legacy gems in the same group reserve 60 Spirit once (not 120)
    const dupLegacyBuild = makeMasterAtArmsBuild({
      activeWeaponSet: 3,
      mainSets: [1, 2, 3],
      bannerSets: [3],
      bannerPlanted: true,
      ws3Sword: makeSword('ws3-sword'),
      extraBannerGems: [
        { instanceId: 'g-legacy-1', gemId: 'poe2_enduringlegacy', level: 20 },
        { instanceId: 'g-legacy-2', gemId: 'poe2_enduringlegacy', level: 20 },
      ],
    });
    const dupLegacyOut = calculateBuild(dupLegacyBuild);
    expect(dupLegacyOut.defence.spiritReserved).toBe(60);

    // 3. Per-base PoE 2 Body Armour movement penalties match upstream body.lua
    for (const [baseName, expectedMovePct] of [
      ['Champion Cuirass', 95],
      ['Golden Plate', 95],
      ['Grand Regalia', 96],
      ['Runeforged Grand Regalia', 96],
      ['Runemastered Grand Regalia', 96],
      ['Grasping Mail', 96],
      ['Sacrificial Regalia', 97],
    ] as const) {
      const moveBuild = makeMasterAtArmsBuild({
        activeWeaponSet: 1,
        bannerSets: [3],
        bannerPlanted: false,
      });
      moveBuild.items.plate = {
        ...makePlate(),
        baseName,
      };
      expect(calculateBuild(moveBuild).defence.movementSpeedPct, baseName).toBe(expectedMovePct);
    }

    // 4. Exact baseTypeId disambiguation for all 8 Runeforged/Runemastered Grasping Mail variants
    for (const [variant, baseName, expectedMovePct] of [
      [1, 'Runeforged Grasping Mail', 96],
      [2, 'Runeforged Grasping Mail', 97],
      [3, 'Runeforged Grasping Mail', 96],
      [4, 'Runeforged Grasping Mail', 96],
      [5, 'Runemastered Grasping Mail', 96],
      [6, 'Runemastered Grasping Mail', 97],
      [7, 'Runemastered Grasping Mail', 96],
      [8, 'Runemastered Grasping Mail', 96],
    ] as const) {
      const variantBuild = makeMasterAtArmsBuild({
        activeWeaponSet: 1,
        bannerSets: [3],
        bannerPlanted: false,
      });
      const baseTypeId = `Metadata/Items/Armours/BodyArmours/FourBodyStrDexInt3Verisium${variant}`;
      variantBuild.items.plate = {
        ...makePlate(),
        baseName,
        baseTypeId,
      };
      expect(calculateBuild(variantBuild).defence.movementSpeedPct, baseTypeId).toBe(expectedMovePct);
    }
  });
});

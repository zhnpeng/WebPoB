import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  POE2_EXTRA_RING_SLOT,
  POE2_UNFURLED_FINGER_NODE_ID,
  hasExtraRingSlotText,
  hasExtraRingSlotUiState,
  hasPoe2ExtraRingSlotUnlock,
  type Build,
  type Item,
} from '@webpob/core';
import {
  createEmptyBuild,
  hydrateCompactTree,
  registerBaseItems,
  registerClassesData,
  registerGemsData,
  registerTreeData,
  registerUniques,
  setLatestTreeVersion,
} from '@webpob/data';
import {
  buildToPobXml,
  parseMaxrollPoe2Planner,
  parseWeGamePoe2Build,
  xmlToBuild,
} from '@webpob/codec';
import { getActiveEquippedItems } from '../calcSharedHelpers.js';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';

beforeAll(() => {
  const treeRaw = JSON.parse(
    fs.readFileSync(new URL('../../../../apps/web/public/data/poe2-tree-1_0.json', import.meta.url), 'utf8'),
  );
  const classesRaw = JSON.parse(
    fs.readFileSync(new URL('../../../../apps/web/public/data/poe2-classes.json', import.meta.url), 'utf8'),
  );
  const gemsRaw = JSON.parse(
    fs.readFileSync(new URL('../../../../apps/web/public/data/poe2-gems.json', import.meta.url), 'utf8'),
  );
  const basesRaw = JSON.parse(
    fs.readFileSync(new URL('../../../../apps/web/public/data/poe2-bases.json', import.meta.url), 'utf8'),
  );
  const uniquesRaw = JSON.parse(
    fs.readFileSync(new URL('../../../../apps/web/public/data/poe2-uniques.json', import.meta.url), 'utf8'),
  );

  registerTreeData(hydrateCompactTree(treeRaw));
  setLatestTreeVersion('poe2', '1_0');
  registerClassesData('poe2', classesRaw.classes ?? classesRaw);
  registerGemsData('poe2', gemsRaw);
  registerBaseItems(basesRaw);
  registerUniques(uniquesRaw);
});

const MYSTIC_ATTUNEMENT_NODE_ID = 7068;

function makeRing(id: string, name: string, explicits: string[], baseName = 'Emerald Ring'): Item {
  return {
    id,
    name,
    baseName,
    slotType: 'Ring 1',
    rarity: 'RARE',
    quality: 0,
    implicits: [],
    explicits,
  };
}

function makeRitualistBuild(opts?: {
  allocatedNodeIds?: number[];
  items?: Record<string, Item>;
  equipped?: Build['equipped'];
  customMods?: string;
}): Build {
  const build = createEmptyBuild('poe2');
  build.level = 90;
  build.classId = 'Huntress';
  build.ascendancyId = 'Ritualist';
  build.tree = {
    ...build.tree,
    treeVersion: '1_0',
    allocatedNodeIds: opts?.allocatedNodeIds ?? [],
    weaponSet1NodeIds: [],
    weaponSet2NodeIds: [],
  };
  build.skills = [];
  build.items = opts?.items ?? {};
  build.equipped = opts?.equipped ?? {};
  if (opts?.customMods) {
    build.config.customMods = opts.customMods;
  }
  return build;
}

describe('PoE 2 1.0 Ritualist Unfurled Finger (Ring 3)', () => {
  it('detects Unfurled Finger unlock via node 34785, active weapon set, custom mods, and UI state', () => {
    expect(POE2_UNFURLED_FINGER_NODE_ID).toBe(34785);
    expect(POE2_EXTRA_RING_SLOT).toBe('Ring 3');
    expect(hasExtraRingSlotText(['+1 Ring Slot'])).toBe(true);
    expect(hasExtraRingSlotText(['1 Ring Slot'])).toBe(true);
    expect(hasExtraRingSlotText(['You can equip an additional Ring'])).toBe(true);
    expect(hasExtraRingSlotText(['+1 戒指栏位'])).toBe(true);
    expect(hasExtraRingSlotText(['+1 戒指欄位'])).toBe(true);
    expect(hasExtraRingSlotText(['戒指欄位+1'])).toBe(true);
    expect(hasExtraRingSlotText(['+1 Charm Slot'])).toBe(false);

    const build = makeRitualistBuild();
    expect(hasPoe2ExtraRingSlotUnlock(build)).toBe(false);
    expect(hasExtraRingSlotUiState(build)).toBe(false);

    build.tree.allocatedNodeIds = [POE2_UNFURLED_FINGER_NODE_ID];
    expect(hasPoe2ExtraRingSlotUnlock(build)).toBe(true);
    expect(hasExtraRingSlotUiState(build)).toBe(true);

    // Weapon set gating
    build.tree.allocatedNodeIds = [];
    build.tree.weaponSet2NodeIds = [POE2_UNFURLED_FINGER_NODE_ID];
    build.activeWeaponSet = 1;
    expect(hasPoe2ExtraRingSlotUnlock(build)).toBe(false);
    build.activeWeaponSet = 2;
    expect(hasPoe2ExtraRingSlotUnlock(build)).toBe(true);

    // Custom mods unlock
    build.tree.weaponSet2NodeIds = [];
    build.activeWeaponSet = 1;
    build.config.customMods = 'Some other mod\n+1 戒指栏位';
    expect(hasPoe2ExtraRingSlotUnlock(build)).toBe(true);

    // UI state keeps equipped Ring 3 visible even after unallocating Unfurled Finger
    build.config.customMods = '';
    build.items.r3 = makeRing('r3', 'Saved Third Ring', ['+100 to maximum Life']);
    build.equipped['Ring 3'] = 'r3';
    expect(hasPoe2ExtraRingSlotUnlock(build)).toBe(false);
    expect(hasExtraRingSlotUiState(build)).toBe(true);

    // PoE 1 never unlocks via PoE 2 node, but UI state shows Ring 3 when equipped
    const poe1Build = createEmptyBuild('poe1');
    poe1Build.tree.allocatedNodeIds = [POE2_UNFURLED_FINGER_NODE_ID];
    expect(hasPoe2ExtraRingSlotUnlock(poe1Build)).toBe(false);
    expect(hasExtraRingSlotUiState(poe1Build)).toBe(false);
    poe1Build.items.r3 = makeRing('r3', 'Phrecia Ring', ['+50 to maximum Life'], 'Coral Ring');
    poe1Build.equipped['Ring 3'] = 'r3';
    expect(hasExtraRingSlotUiState(poe1Build)).toBe(true);
  });

  it('includes Ring 3 Life and Fire Resistance when Unfurled Finger (34785) is allocated', () => {
    const ring3 = makeRing('ring3', 'Third Finger Band', [
      '+100 to maximum Life',
      '+30% to Fire Resistance',
    ]);
    const baselineBuild = makeRitualistBuild({
      allocatedNodeIds: [POE2_UNFURLED_FINGER_NODE_ID],
    });
    const baselineSetup = runCalcSetup(baselineBuild);
    const baseline = calculateBuild(baselineBuild);
    const equippedBuild = makeRitualistBuild({
      allocatedNodeIds: [POE2_UNFURLED_FINGER_NODE_ID],
      items: { ring3 },
      equipped: { 'Ring 3': 'ring3' },
    });

    expect(getActiveEquippedItems(equippedBuild).map((e) => e.slot)).toContain('Ring 3');
    const equippedSetup = runCalcSetup(equippedBuild);
    const result = calculateBuild(equippedBuild);

    expect(equippedSetup.db.sum('BASE', 'Life') - baselineSetup.db.sum('BASE', 'Life')).toBe(100);
    // PoE 2 campaign quest bonus applies +5% increased maximum Life to flat Life
    expect(result.defence.life - baseline.defence.life).toBe(105);
    expect(result.defence.fireResist - baseline.defence.fireResist).toBe(30);
  });

  it('excludes Ring 3 completely when Unfurled Finger (34785) is unallocated even while equipped', () => {
    const ring3 = makeRing('ring3', 'Third Finger Band', [
      '+100 to maximum Life',
      '+30% to Fire Resistance',
    ]);
    const baselineNoRing = calculateBuild(makeRitualistBuild({ allocatedNodeIds: [] }));
    const unallocatedWithRing3 = makeRitualistBuild({
      allocatedNodeIds: [],
      items: { ring3 },
      equipped: { 'Ring 3': 'ring3' },
    });

    expect(unallocatedWithRing3.equipped['Ring 3']).toBe('ring3');
    expect(getActiveEquippedItems(unallocatedWithRing3)).toHaveLength(0);

    const result = calculateBuild(unallocatedWithRing3);
    expect(result.defence.life).toBe(baselineNoRing.defence.life);
    expect(result.defence.fireResist).toBe(baselineNoRing.defence.fireResist);
  });

  it('scales Ring 1 (+52%), Ring 2 (+55%), and Ring 3 (+25% only) with Unfurled Finger + Mystic Attunement + Ingenuity', () => {
    const ingenuity: Item = {
      id: 'belt_ingenuity',
      name: 'Ingenuity',
      baseName: 'Utility Belt',
      slotType: 'Belt',
      rarity: 'UNIQUE',
      quality: 0,
      implicits: ['Has 2 Charm Slots'],
      explicits: [
        '27% increased bonuses gained from left Equipped Ring',
        '30% increased bonuses gained from right Equipped Ring',
      ],
    };
    const ring1 = makeRing('ring1', 'Left Ring', ['+100 to maximum Life']);
    const ring2 = makeRing('ring2', 'Right Ring', ['+100 to maximum Mana']);
    const ring3 = makeRing('ring3', 'Third Ring', [
      '+100 to maximum Energy Shield',
      '+40% to Fire Resistance',
    ]);

    const nodes = [POE2_UNFURLED_FINGER_NODE_ID, MYSTIC_ATTUNEMENT_NODE_ID];
    const baselineBuild = makeRitualistBuild({
      allocatedNodeIds: nodes,
      items: { belt_ingenuity: ingenuity },
      equipped: { Belt: 'belt_ingenuity' },
    });
    const baselineSetup = runCalcSetup(baselineBuild);
    const baseline = calculateBuild(baselineBuild);

    const fullBuild = makeRitualistBuild({
      allocatedNodeIds: nodes,
      items: { belt_ingenuity: ingenuity, ring1, ring2, ring3 },
      equipped: {
        Belt: 'belt_ingenuity',
        'Ring 1': 'ring1',
        'Ring 2': 'ring2',
        'Ring 3': 'ring3',
      },
    });
    const fullSetup = runCalcSetup(fullBuild);
    const full = calculateBuild(fullBuild);

    // Ring 1: +100 Life * (1 + 0.25 Mystic Attunement + 0.27 Ingenuity Left) = +152 flat Life (+5% campaign = +159)
    expect(fullSetup.db.sum('BASE', 'Life') - baselineSetup.db.sum('BASE', 'Life')).toBe(152);
    expect(full.defence.life - baseline.defence.life).toBe(159);
    // Ring 2: +100 Mana * (1 + 0.25 Mystic Attunement + 0.30 Ingenuity Right) = +155 flat Mana (+5% campaign = +163)
    expect(fullSetup.db.sum('BASE', 'Mana') - baselineSetup.db.sum('BASE', 'Mana')).toBe(155);
    expect(full.defence.mana - baseline.defence.mana).toBe(163);
    // Ring 3: Mystic Attunement +25% ONLY (NOT Ingenuity Left +27% or Right +30%)
    // +100 ES * 1.25 = +125 ES; +40% Fire Res * 1.25 = +50% Fire Res
    expect(fullSetup.db.sum('BASE', 'EnergyShield') - baselineSetup.db.sum('BASE', 'EnergyShield')).toBe(125);
    expect(full.defence.energyShield - baseline.defence.energyShield).toBe(125);
    expect(full.defence.fireResist - baseline.defence.fireResist).toBe(50);

    // Non-belt Left Ring effect in ModDB (e.g. from a passive node) must scale Ring 1 only and never leak onto Ring 3
    const withPassiveLeftRingBuild = makeRitualistBuild({
      allocatedNodeIds: nodes,
      items: { belt_ingenuity: ingenuity, ring1, ring2, ring3 },
      equipped: {
        Belt: 'belt_ingenuity',
        'Ring 1': 'ring1',
        'Ring 2': 'ring2',
        'Ring 3': 'ring3',
      },
    });
    withPassiveLeftRingBuild.tree.nodeOverrides = {
      [POE2_UNFURLED_FINGER_NODE_ID]: {
        stats: ['+1 Ring Slot', '10% increased bonuses gained from left Equipped Ring'],
      },
    };
    const withPassiveLeftRingSetup = runCalcSetup(withPassiveLeftRingBuild);
    const withPassiveLeftRing = calculateBuild(withPassiveLeftRingBuild);
    expect(withPassiveLeftRingSetup.db.sum('BASE', 'Life') - baselineSetup.db.sum('BASE', 'Life')).toBe(162);
    expect(withPassiveLeftRingSetup.db.sum('BASE', 'Mana') - baselineSetup.db.sum('BASE', 'Mana')).toBe(155);
    expect(withPassiveLeftRing.defence.energyShield - baseline.defence.energyShield).toBe(125);
    expect(withPassiveLeftRing.defence.fireResist - baseline.defence.fireResist).toBe(50);

    // Without Mystic Attunement, Ingenuity scales Ring 1 (+27%) and Ring 2 (+30%) only; Ring 3 gets +0%
    const ingenuityOnlyBaseBuild = makeRitualistBuild({
      allocatedNodeIds: [POE2_UNFURLED_FINGER_NODE_ID],
      items: { belt_ingenuity: ingenuity },
      equipped: { Belt: 'belt_ingenuity' },
    });
    const ingenuityOnlyBaseSetup = runCalcSetup(ingenuityOnlyBaseBuild);
    const ingenuityOnlyBase = calculateBuild(ingenuityOnlyBaseBuild);
    const ingenuityOnlyBuild = makeRitualistBuild({
      allocatedNodeIds: [POE2_UNFURLED_FINGER_NODE_ID],
      items: { belt_ingenuity: ingenuity, ring1, ring2, ring3 },
      equipped: {
        Belt: 'belt_ingenuity',
        'Ring 1': 'ring1',
        'Ring 2': 'ring2',
        'Ring 3': 'ring3',
      },
    });
    const ingenuityOnlySetup = runCalcSetup(ingenuityOnlyBuild);
    const ingenuityOnly = calculateBuild(ingenuityOnlyBuild);
    expect(ingenuityOnlySetup.db.sum('BASE', 'Life') - ingenuityOnlyBaseSetup.db.sum('BASE', 'Life')).toBe(127);
    expect(ingenuityOnlySetup.db.sum('BASE', 'Mana') - ingenuityOnlyBaseSetup.db.sum('BASE', 'Mana')).toBe(130);
    expect(ingenuityOnly.defence.energyShield - ingenuityOnlyBase.defence.energyShield).toBe(100);
    expect(ingenuityOnly.defence.fireResist - ingenuityOnlyBase.defence.fireResist).toBe(40);
  });

  it('round-trips Ring 3 through PoB XML, WeGame Ring3 import, and Maxroll Ring3 import', () => {
    // 1. PoB XML encode/decode round-trip
    const ring3 = makeRing('ring3', 'Xml Third Ring', [
      '+100 to maximum Life',
      '+30% to Fire Resistance',
    ]);
    const original = makeRitualistBuild({
      allocatedNodeIds: [POE2_UNFURLED_FINGER_NODE_ID],
      items: { ring3 },
      equipped: { 'Ring 3': 'ring3' },
    });
    const xml = buildToPobXml(original);
    expect(xml).toContain('<Slot name="Ring 3"');
    const decoded = xmlToBuild(xml);
    expect(decoded.equipped['Ring 3']).toBeTruthy();
    expect(decoded.items[decoded.equipped['Ring 3']!]?.explicits).toContain('+100 to maximum Life');
    expect(decoded.items[decoded.equipped['Ring 3']!]?.explicits).toContain('+30% to Fire Resistance');

    // 2. WeGame `inventoryId: 'Ring3'` import
    const wegameBuild = parseWeGamePoe2Build({
      equipments: {
        equipments: [
          {
            id: 'wg_r3',
            inventoryId: 'Ring3',
            name: 'Ritual Third Band',
            baseType: 'Emerald Ring',
            frameType: 2,
            explicitMods: ['+100 to maximum Life', '+30% to Fire Resistance'],
          },
        ],
      },
    });
    expect(wegameBuild.equipped['Ring 3']).toBeTruthy();
    const wgRing3 = wegameBuild.items[wegameBuild.equipped['Ring 3']!]!;
    expect(wgRing3.baseName).toBe('Emerald Ring');
    expect(wgRing3.explicits).toContain('+100 to maximum Life');

    // 3. Maxroll `Ring3` import
    const maxrollBuild = parseMaxrollPoe2Planner(
      {
        id: 'ritualist_ring3',
        name: 'Ritualist Ring 3 Test',
        data: JSON.stringify({
          activeProfile: 0,
          profiles: [
            {
              name: 'Main',
              class: 'DexFour',
              ascendancy: 'Huntress3',
              level: 90,
              equipment: {
                active: 0,
                variants: [{ name: 'Set 1', items: { Ring3: 'mr_r3' } }],
              },
              skills: { active: 0, steps: [{ name: 'Default', skills: [] }] },
              passives: {
                active: 0,
                variants: [{ name: 'Tree 1', history: [POE2_UNFURLED_FINGER_NODE_ID] }],
              },
            },
          ],
          items: {
            mr_r3: {
              base: 'Metadata/Items/Rings/RingEmerald',
              name: 'Maxroll Third Ring',
              rarity: 'rare',
              stats: {
                explicit: {
                  base_maximum_life: 100,
                  'base_fire_damage_resistance_%': 30,
                },
              },
            },
          },
        }),
      },
      {
        resolvers: {
          resolveBaseName: () => 'Emerald Ring',
        },
      },
    );
    expect(maxrollBuild.equipped['Ring 3']).toBeTruthy();
    const mrRing3 = maxrollBuild.items[maxrollBuild.equipped['Ring 3']!]!;
    expect(mrRing3.baseName).toBe('Emerald Ring');
    expect(mrRing3.explicits).toContain('+100 to maximum Life');
    expect(mrRing3.explicits).toContain('+30% to Fire Resistance');
  });

  it('preserves PoE 1 Ring 3 calculation behavior without requiring PoE 2 Unfurled Finger', () => {
    const ring3 = makeRing('poe1_r3', 'Phrecia Third Ring', [
      '+100 to maximum Life',
      '+30% to Fire Resistance',
    ], 'Coral Ring');

    const basePoe1 = createEmptyBuild('poe1');
    basePoe1.level = 90;
    basePoe1.tree = { ...basePoe1.tree, allocatedNodeIds: [] };
    basePoe1.skills = [];
    const baseOut = calculateBuild(basePoe1);

    const withRing3 = createEmptyBuild('poe1');
    withRing3.level = 90;
    withRing3.tree = { ...withRing3.tree, allocatedNodeIds: [] };
    withRing3.skills = [];
    withRing3.items = { poe1_r3: ring3 };
    withRing3.equipped = { 'Ring 3': 'poe1_r3' };

    expect(getActiveEquippedItems(withRing3).map((e) => e.slot)).toContain('Ring 3');
    const out = calculateBuild(withRing3);
    expect(out.defence.life - baseOut.defence.life).toBe(100);
    expect(out.defence.fireResist - baseOut.defence.fireResist).toBe(30);
  });
});

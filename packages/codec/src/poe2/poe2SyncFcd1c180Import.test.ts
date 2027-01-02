import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { hasProsperosBladeUnlock, POE2_PROSPERO_COIN_SLOTS, PROSPEROS_BLADE_NODE_ID, type Build, type CalcOutput, type TimelessJewelDataset } from '@webpob/core';
import {
  getTimelessJewelData, hydrateCompactTree, registerBaseItems, registerClassesData, registerGemsData,
  registerTimelessJewelData, registerTreeData, setLatestTreeVersion,
} from '@webpob/data';
import { parseCharacterJsonToBuild, reconcileCharacterImportEquipment, type GggRawItem } from '../characterImporter.js';
import { buildToPobXml, xmlToBuild } from '../pobCode.js';
import { POE2_V1_JEWEL_SLOTS } from './exportMetadata.js';
import { parseWeGamePoe2Build } from './wegameImporter.js';

const read = (file: string) => JSON.parse(readFileSync(
  new URL(`../../../../apps/web/public/data/poe2-${file}.json`, import.meta.url), 'utf8',
));

beforeAll(() => {
  registerBaseItems(read('bases'));
  registerClassesData('poe2', read('classes'));
  registerGemsData('poe2', read('gems'));
  registerTreeData(hydrateCompactTree(read('tree-1_0')));
  registerTimelessJewelData('poe2', read('timeless-jewels'));
  setLatestTreeVersion('poe2', '1_0');
});

const roundTrip = (build: Build) => xmlToBuild(buildToPobXml(build));
const item = (inventoryId: string, baseType: string): GggRawItem => ({ id: inventoryId, inventoryId, baseType });
const maceStrike = (x: number, supported = false, inventoryId = 'DefaultAttackSkills'): GggRawItem => ({
  baseType: 'Uncut Skill Gem', typeLine: 'Mace Strike', inventoryId, x,
  ...(supported ? { socketedItems: [{ baseType: 'Minion Pact I', support: true }] } : {}),
});

function importAttacks(equipment: GggRawItem[], skills: GggRawItem[]): Build {
  return parseCharacterJsonToBuild({ game: 'poe2', itemsJson: { character: { class: 'Warrior', equipment, skills } } });
}

describe('default attack inventory columns', () => {
  it.each([
    ['Ironwood Greathammer', 'Melee2HMacePlayer'],
    ['Wooden Club', 'Melee1HMacePlayer'],
  ])('resolves reversed columns with %s in the first set', (firstBase, firstSkillId) => {
    const build = importAttacks([item('Weapon', firstBase), item('Weapon2', 'Wooden Club')], [
      // The column also wins over a stale API weapon requirement.
      { ...maceStrike(1, true), weaponRequirements: [{ values: [['Two Hand Mace']] }] }, maceStrike(0),
    ]);
    for (const result of [build, roundTrip(build)]) {
      const first = result.skills.find(group => group.slot === 'Weapon 1');
      const second = result.skills.find(group => group.slot === 'Weapon 1 Swap');
      expect(first).toMatchObject({ weaponSets: [1], sourceItemId: result.equipped['Weapon 1'] });
      expect(first?.gems.map(gem => gem.skillIdAttr)).toEqual([firstSkillId]);
      expect(second).toMatchObject({ weaponSets: [2], sourceItemId: result.equipped['Weapon 1 Swap'] });
      expect(second?.gems[0]).toMatchObject({ skillIdAttr: 'Melee1HMacePlayer', fromItem: true });
      expect(second?.gems[1]?.gemId).toBe('poe2_minionpactsupport');
    }
  });

  it('reserves the third weapon set before requirement matching and ignores columns in other panels', () => {
    const build = importAttacks([item('Weapon', 'Wooden Club'), item('Weapon2', 'Ironwood Greathammer'), item('Weapon3', 'Wooden Club')], [
      { ...maceStrike(1, false, 'SkillGems'), weaponRequirements: [{ values: [['One Hand Mace']] }] },
      maceStrike(2, true),
      maceStrike(1),
    ]);
    for (const result of [build, roundTrip(build)]) {
      expect(result.skills.map(group => ({
        slot: group.slot, sets: group.weaponSets, id: group.gems[0]?.skillIdAttr, count: group.gems.length,
      }))).toEqual([
        { slot: 'Weapon 1', sets: [1], id: 'Melee1HMacePlayer', count: 1 },
        { slot: 'Weapon 1 Set 3', sets: [3], id: 'Melee1HMacePlayer', count: 2 },
        { slot: 'Weapon 1 Swap', sets: [2], id: 'Melee2HMacePlayer', count: 1 },
      ]);
    }
  });
});

describe("Prospero's Coin inventory slots", () => {
  const baseType = "Prospero's Coin";
  const coin = (id: string, inventoryId: string, x?: number) => ({
    id, baseType, inventoryId, x, frameType: 1, explicitMods: [`${id}% increased maximum Life`],
  });

  it.each([false, true])('maps plural columns and keeps their modifiers through XML (OAuth=%s)', oauth => {
    const equipment = [coin('22', 'AssassinCoins', 1), coin('11', 'AssassinCoins'), coin('99', 'AssassinCoins', 2)];
    const passives = { hashes: [PROSPEROS_BLADE_NODE_ID] };
    const itemsJson = oauth ? { character: { class: 'Assassin', equipment, passives } } : { items: equipment };
    const build = parseCharacterJsonToBuild({ game: 'poe2', itemsJson, passivesJson: passives });
    expect(Object.keys(build.items)).toHaveLength(2);
    for (const result of [build, roundTrip(build)]) {
      expect(hasProsperosBladeUnlock(result)).toBe(true);
      for (const [index, slot] of POE2_PROSPERO_COIN_SLOTS.entries()) {
        const id = result.equipped[slot]!;
        expect(result.items[id]).toMatchObject({ baseName: baseType, explicits: [`${11 * (index + 1)}% increased maximum Life`] });
      }
    }
  });

  it('keeps singular international and WeGame slots', () => {
    const equipments = [coin('11', 'AssassinCoin1'), coin('22', 'AssassinCoin2')];
    const official = parseCharacterJsonToBuild({ game: 'poe2', itemsJson: { character: { equipment: equipments } } });
    const wegame = parseWeGamePoe2Build({ equipments: { equipments } });
    for (const result of [official, wegame, roundTrip(wegame)]) {
      expect(Object.keys(result.equipped).sort()).toEqual([...POE2_PROSPERO_COIN_SLOTS]);
    }
  });
});

const socketPath = [
  54447, 44871, 56216, 9485, 60685, 42736, 4203, 30555, 53960, 8975, 61196, 56045, 11604,
  17088, 16387, 51741, 57821, 31765, 59538, 34912, 4664, 43938, 37688, 34449, 27834, 63659, 61834,
];
const travelChoice = (name?: string) => parseCharacterJsonToBuild({ game: 'poe2', itemsJson: { character: {
  class: 'Witch', level: 90,
  passives: { hashes: socketPath, skill_overrides: {
    ...(name ? { 59538: { name } } : {}),
    63659: { name: 'Intelligence' },
    38615: { name: 'Dexterity' },
    364: { name: 'Strength' },
  } },
  jewels: [{
    id: 'timeless', inventoryId: 'PassiveJewels', x: POE2_V1_JEWEL_SLOTS.indexOf(61834),
    frameType: 3, name: 'Undying Hate', baseType: 'Timeless Jewel',
    explicitMods: ['Glorifying the defilement of 8205 souls in tribute to Amanamu', 'Passives in radius are Conquered by the Abyssals'],
    desecratedMods: [
      'One Conquered Notable Passive Skill becomes [AbyssJewelHistoricOverrideNotable_T_T_11|Grand Tribute]',
      'One Conquered Notable Passive Skill becomes [AbyssJewelHistoricOverrideNotable_T_T_1|Ephemeral Contact]',
    ],
  }],
} } });

describe('name-only selectable attribute travel choices', () => {
  it.each([
    ['Strength', 'str'], ['力量', 'str'], ['Dexterity', 'dex'], ['敏捷', 'dex'],
    ['Intelligence', 'int'], ['智慧', 'int'],
  ])('maps %s only on a selectable travel node', (name, attribute) => {
    const build = travelChoice(name);
    expect(build.tree.attributeOverrides).toEqual({ 59538: attribute });
    expect(roundTrip(build).tree.attributeOverrides).toEqual({ 59538: attribute });
  });

  it('keeps the Intelligence choice and Tribute from an Undying Hate conquest', async () => {
    // Load the calculator at runtime to keep codec's build independent of calc.
    const { calculateBuild, runCalcSetup, solvePoe2TimelessSocket } = await vi.importActual<{
      calculateBuild: (build: Build) => CalcOutput;
      runCalcSetup: (build: Build) => { db: { getEvalContext(): { stats: Record<string, number> } } };
      solvePoe2TimelessSocket: (params: {
        jewelType: 'Undying Hate'; seed: number; socketNodeId: number; treeVersion: string;
        dataset: TimelessJewelDataset; jewel: Build['items'][string];
      }) => { desecratedOverrides: Array<{ targetNodeId: number; override: { dn: string } }> } | null;
    }>('@webpob/calc');
    const original = travelChoice();
    const chosen = travelChoice('Intelligence');
    const jewel = chosen.items[chosen.tree.socketedJewels![61834]!]!;
    const conquest = solvePoe2TimelessSocket({
      jewelType: 'Undying Hate', seed: 8205, socketNodeId: 61834, treeVersion: '1_0',
      dataset: getTimelessJewelData('poe2')!, jewel,
    });
    expect(conquest?.desecratedOverrides.map(({ targetNodeId, override }) => [targetNodeId, override.dn]))
      .toEqual([[63659, 'Grand Tribute'], [37688, 'Ephemeral Contact']]);
    expect(calculateBuild(original).defence.int).toBe(15);
    expect(calculateBuild(chosen).defence.int).toBe(20);
    expect(runCalcSetup(chosen).db.getEvalContext().stats.Tribute).toBe(28);
  });
});

describe('reconcileCharacterImportEquipment inactive trees and moved shared items', () => {
  it('preserves inactive tree specs and their socketed jewels even with a single item set', () => {
    const existing = parseCharacterJsonToBuild({
      game: 'poe2',
      itemsJson: {
        character: {
          name: 'Exile',
          class: 'Witch',
          equipment: [{ id: 'belt_active', inventoryId: 'Belt', baseType: 'Rawhide Belt', frameType: 0 }],
          skills: [],
        },
      },
    });
    const plannedJewelId = 'jewel_planned_tree';
    existing.items[plannedJewelId] = {
      id: plannedJewelId,
      name: 'Planned Ruby',
      baseName: 'Ruby',
      rarity: 'RARE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: ['10% increased Spell Damage'],
    };
    existing.treeSpecs = [
      { ...existing.tree, title: 'Live Tree' },
      { ...existing.tree, title: 'Planned Boss Tree', socketedJewels: { 61834: plannedJewelId } },
    ];
    existing.activeTreeSpecIndex = 0;

    const incoming = parseCharacterJsonToBuild({
      game: 'poe2',
      itemsJson: { character: { name: 'Exile', class: 'Witch', equipment: [], skills: [] } },
    });
    const reconciled = reconcileCharacterImportEquipment(incoming, existing);
    expect(reconciled.treeSpecs).toHaveLength(2);
    expect(reconciled.treeSpecs![1]!.socketedJewels).toEqual({ 61834: plannedJewelId });
    expect(reconciled.items[plannedJewelId]?.name).toBe('Planned Ruby');
    expect(Object.values(reconciled.items).some(it => it.baseName === 'Rawhide Belt')).toBe(false);
  });

  it('updates a shared weapon in place without duplicating IDs when moved from Weapon 1 to Weapon 1 Swap', () => {
    const existing = parseCharacterJsonToBuild({
      game: 'poe2',
      itemsJson: {
        character: {
          name: 'Exile',
          class: 'Warrior',
          equipment: [{
            id: 'api_mace_1',
            inventoryId: 'Weapon',
            name: 'Doom Crusher',
            baseType: 'Wooden Club',
            frameType: 2,
            explicitMods: ['+10 to Strength'],
          }],
          skills: [],
        },
      },
    });
    const swordId = existing.equipped['Weapon 1']!;
    existing.itemSets = [
      { id: '1', title: 'Live', equipped: { ...existing.equipped } },
      { id: '2', title: 'Planned', equipped: { 'Weapon 1': swordId } },
    ];
    existing.activeItemSetIndex = 0;

    // Re-import where the exact same weapon (matching id & rare identity) moved to Weapon2 (Weapon 1 Swap)
    // and received an upgraded explicit roll (+25 to Strength).
    const incoming = parseCharacterJsonToBuild({
      game: 'poe2',
      itemsJson: {
        character: {
          name: 'Exile',
          class: 'Warrior',
          equipment: [{
            id: swordId,
            inventoryId: 'Weapon2',
            name: 'Doom Crusher',
            baseType: 'Wooden Club',
            frameType: 2,
            explicitMods: ['+25 to Strength'],
          }],
          skills: [],
        },
      },
    });
    const reconciled = reconcileCharacterImportEquipment(incoming, existing);
    expect(Object.keys(reconciled.items)).toEqual([swordId]);
    expect(reconciled.equipped['Weapon 1']).toBeUndefined();
    expect(reconciled.equipped['Weapon 1 Swap']).toBe(swordId);
    expect(reconciled.itemSets![1]!.equipped['Weapon 1']).toBe(swordId);
    expect(reconciled.items[swordId]!.explicits).toContain('+25 to Strength');
  });

  it('preserves distinct item identities when two same-named rare clubs exchange Weapon and Weapon2 on re-import', () => {
    const existing = parseCharacterJsonToBuild({
      game: 'poe2',
      itemsJson: {
        character: {
          name: 'Exile',
          class: 'Warrior',
          equipment: [
            {
              id: 'a',
              inventoryId: 'Weapon',
              name: 'Doom Crusher',
              baseType: 'Wooden Club',
              frameType: 2,
              explicitMods: ['+10 to Strength'],
            },
            {
              id: 'b',
              inventoryId: 'Weapon2',
              name: 'Doom Crusher',
              baseType: 'Wooden Club',
              frameType: 2,
              explicitMods: ['+25 to Strength'],
            },
          ],
          skills: [],
        },
      },
    });
    const clubA = existing.equipped['Weapon 1']!;
    const clubB = existing.equipped['Weapon 1 Swap']!;
    expect(clubA).toBe('ggg_a');
    expect(clubB).toBe('ggg_b');
    existing.itemSets = [
      { id: '1', title: 'Live', equipped: { ...existing.equipped } },
      { id: '2', title: 'Planned', equipped: { 'Weapon 1': clubA, 'Weapon 1 Swap': clubB } },
    ];
    existing.activeItemSetIndex = 0;

    const incoming = parseCharacterJsonToBuild({
      game: 'poe2',
      itemsJson: {
        character: {
          name: 'Exile',
          class: 'Warrior',
          equipment: [
            {
              id: 'b',
              inventoryId: 'Weapon',
              name: 'Doom Crusher',
              baseType: 'Wooden Club',
              frameType: 2,
              explicitMods: ['+25 to Strength'],
            },
            {
              id: 'a',
              inventoryId: 'Weapon2',
              name: 'Doom Crusher',
              baseType: 'Wooden Club',
              frameType: 2,
              explicitMods: ['+30 to Strength'],
            },
          ],
          skills: [],
        },
      },
    });
    const reconciled = reconcileCharacterImportEquipment(incoming, existing);
    expect(Object.keys(reconciled.items).sort()).toEqual([clubA, clubB].sort());
    expect(reconciled.equipped['Weapon 1']).toBe(clubB);
    expect(reconciled.equipped['Weapon 1 Swap']).toBe(clubA);
    expect(reconciled.itemSets![1]!.equipped).toEqual({ 'Weapon 1': clubA, 'Weapon 1 Swap': clubB });
    expect(reconciled.items[clubA]!.explicits).toEqual(['+30 to Strength']);
    expect(reconciled.items[clubB]!.explicits).toEqual(['+25 to Strength']);

    // Also verify after PoB XML round-trip (where item IDs become sequential integers '1' and '2').
    const xmlExisting = roundTrip(existing);
    const xmlClubA = xmlExisting.itemSets![1]!.equipped['Weapon 1']!;
    const xmlClubB = xmlExisting.itemSets![1]!.equipped['Weapon 1 Swap']!;
    const xmlReconciled = reconcileCharacterImportEquipment(incoming, xmlExisting);
    expect(xmlReconciled.items[xmlClubA]!.explicits).toEqual(['+30 to Strength']);
    expect(xmlReconciled.items[xmlClubB]!.explicits).toEqual(['+25 to Strength']);
  });
});

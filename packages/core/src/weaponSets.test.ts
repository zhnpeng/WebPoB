import { describe, expect, it } from 'vitest';
import {
  ALL_WEAPON_SETS,
  MANIFOLD_MASTER_NODE_ID,
  getAllWeaponSetNodeIds,
  getBaseWeaponSlotName,
  getInactiveWeaponSetNodeIds,
  getWeaponSetForSlot,
  getWeaponSetNodeIds,
  getWeaponSetRomanLabel,
  getWeaponSetSlotName,
  getWeaponSlotsForSet,
  hasAdditionalWeaponSetText,
  hasThirdWeaponSetState,
  isMainHandWeaponSlot,
  isOffHandWeaponSlot,
  isSlotActiveForWeaponSet,
  isWeaponSlot,
} from './weaponSets.js';

describe('weaponSets shared contract helpers', () => {
  it('maps weapon sets 1/2/3 to canonical slots and roman labels', () => {
    expect(ALL_WEAPON_SETS).toEqual([1, 2, 3]);
    expect(getWeaponSlotsForSet(1)).toEqual({ main: 'Weapon 1', off: 'Weapon 2' });
    expect(getWeaponSlotsForSet(2)).toEqual({ main: 'Weapon 1 Swap', off: 'Weapon 2 Swap' });
    expect(getWeaponSlotsForSet(3)).toEqual({ main: 'Weapon 1 Set 3', off: 'Weapon 2 Set 3' });

    expect(getWeaponSetSlotName('Weapon 1', 3)).toBe('Weapon 1 Set 3');
    expect(getWeaponSetSlotName('Weapon 2', 3)).toBe('Weapon 2 Set 3');
    expect(getBaseWeaponSlotName('Weapon 1 Set 3')).toBe('Weapon 1');
    expect(getBaseWeaponSlotName('Weapon 2 Swap Jewel Socket 1')).toBe('Weapon 2 Jewel Socket 1');
    expect(getBaseWeaponSlotName('Weapon 1 Set 3 Jewel Socket 1')).toBe('Weapon 1 Jewel Socket 1');

    expect(getWeaponSetForSlot('Weapon 1')).toBe(1);
    expect(getWeaponSetForSlot('Weapon 2 Swap')).toBe(2);
    expect(getWeaponSetForSlot('Weapon 1 Set 3')).toBe(3);
    expect(getWeaponSetForSlot('Weapon 2 Set 3 Jewel Socket 1')).toBe(3);
    expect(getWeaponSetForSlot('Helmet')).toBeNull();

    expect(isWeaponSlot('Weapon 1 Set 3')).toBe(true);
    expect(isMainHandWeaponSlot('Weapon 1 Set 3')).toBe(true);
    expect(isOffHandWeaponSlot('Weapon 2 Set 3')).toBe(true);
    expect(isOffHandWeaponSlot('Weapon 1 Set 3')).toBe(false);
    expect(getWeaponSetRomanLabel(1)).toBe('I');
    expect(getWeaponSetRomanLabel(2)).toBe('II');
    expect(getWeaponSetRomanLabel(3)).toBe('III');
  });

  it('strictly isolates active and inactive slots and passive node lists across sets 1/2/3', () => {
    expect(isSlotActiveForWeaponSet('Weapon 1', 3, 'poe2')).toBe(false);
    expect(isSlotActiveForWeaponSet('Weapon 1 Swap', 3, 'poe2')).toBe(false);
    expect(isSlotActiveForWeaponSet('Weapon 1 Set 3', 3, 'poe2')).toBe(true);
    expect(isSlotActiveForWeaponSet('Weapon 1 Set 3', 1, 'poe2')).toBe(false);
    expect(isSlotActiveForWeaponSet('Weapon 1 Set 3', 2, 'poe2')).toBe(false);
    expect(isSlotActiveForWeaponSet('Helmet', 3, 'poe2')).toBe(true);

    const tree = {
      weaponSet1NodeIds: [11, 12],
      weaponSet2NodeIds: [21],
      weaponSet3NodeIds: [31, 32],
    };
    expect(getWeaponSetNodeIds(tree, 1)).toEqual([11, 12]);
    expect(getWeaponSetNodeIds(tree, 2)).toEqual([21]);
    expect(getWeaponSetNodeIds(tree, 3)).toEqual([31, 32]);
    expect(getInactiveWeaponSetNodeIds(tree, 1)).toEqual([21, 31, 32]);
    expect(getInactiveWeaponSetNodeIds(tree, 2)).toEqual([11, 12, 31, 32]);
    expect(getInactiveWeaponSetNodeIds(tree, 3)).toEqual([11, 12, 21]);
    expect(getAllWeaponSetNodeIds(tree)).toEqual([11, 12, 21, 31, 32]);
  });

  it('detects additional weapon set text and third weapon set build state without false positives', () => {
    expect(hasAdditionalWeaponSetText(['Gain an additional Weapon Set\nSelect 1 free Weapon Mastery for each Weapon Set'])).toBe(true);
    expect(hasAdditionalWeaponSetText(['获得额外一个武器组'])).toBe(true);
    expect(hasAdditionalWeaponSetText(['獲得額外一個武器組'])).toBe(true);
    expect(hasAdditionalWeaponSetText(['6 Passive Skill Points become Weapon Set Skill Points'])).toBe(false);

    const base = {
      game: 'poe2' as const,
      activeWeaponSet: 1 as const,
      equipped: {},
      tree: {
        title: 'Default',
        treeVersion: '1_0',
        allocatedNodeIds: [1],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        masteryEffects: {},
      },
      skills: [{ id: 's1', label: 'Skill', enabled: true, weaponSets: [1, 2, 3] as (1 | 2 | 3)[], gems: [] }],
      config: { customMods: '' } as never,
    };

    // Unrestricted [1, 2, 3] skills alone must not expose Set III controls on ordinary 2-set builds.
    expect(hasThirdWeaponSetState(base)).toBe(false);
    expect(hasThirdWeaponSetState({ ...base, activeWeaponSet: 3 })).toBe(true);
    expect(hasThirdWeaponSetState({ ...base, equipped: { 'Weapon 1 Set 3': 'item_1' } })).toBe(true);
    expect(hasThirdWeaponSetState({ ...base, tree: { ...base.tree, weaponSet3NodeIds: [42] } })).toBe(true);
    expect(hasThirdWeaponSetState({ ...base, tree: { ...base.tree, allocatedNodeIds: [1, MANIFOLD_MASTER_NODE_ID] } })).toBe(true);
    expect(hasThirdWeaponSetState({ ...base, config: { customMods: 'Gain an additional Weapon Set' } as never })).toBe(true);
    expect(hasThirdWeaponSetState({ ...base, skills: [{ id: 's1', label: 'Set 3 only', enabled: true, weaponSets: [3], gems: [] }] })).toBe(true);
    expect(hasThirdWeaponSetState({ ...base, game: 'poe1', activeWeaponSet: 3 })).toBe(false);
  });
});

import type { Build, EquipmentSlotId, GameId, TreeSpec, WeaponSetId } from './types.js';

export const ALL_WEAPON_SETS: readonly WeaponSetId[] = [1, 2, 3] as const;

export const SHIELD_ITEM_TYPES = [
  'Shield',
  'Buckler',
  'Targe',
  'Crest Shield',
  'Tower Shield',
] as const;

export type ShieldItemType = (typeof SHIELD_ITEM_TYPES)[number];

export function isShieldItemType(type: string | null | undefined): boolean {
  return Boolean(type && (SHIELD_ITEM_TYPES as readonly string[]).includes(type));
}

export const POE2_WEAPON_SET_3_SLOTS: readonly EquipmentSlotId[] = [
  'Weapon 1 Set 3',
  'Weapon 2 Set 3',
] as const;

/** PoE 2 1.0 Master at Arms ascendancy notable (`Manifold Master`) that grants a third Weapon Set. */
export const MANIFOLD_MASTER_NODE_ID = 50042;

export type TreePaintMode = 'shared' | 'set1' | 'set2' | 'set3';

export const ADDITIONAL_WEAPON_SET_MOD_RE =
  /^(?:Gain an additional Weapon Set|获得额外一个武器组|獲得額外一個武器組)$/i;

export function getWeaponSlotsForSet(weaponSet: WeaponSetId): {
  main: EquipmentSlotId;
  off: EquipmentSlotId;
} {
  if (weaponSet === 3) {
    return { main: 'Weapon 1 Set 3', off: 'Weapon 2 Set 3' };
  }
  if (weaponSet === 2) {
    return { main: 'Weapon 1 Swap', off: 'Weapon 2 Swap' };
  }
  return { main: 'Weapon 1', off: 'Weapon 2' };
}

export function getWeaponSetSlotName(
  baseSlot: 'Weapon 1' | 'Weapon 2',
  weaponSet: WeaponSetId,
): EquipmentSlotId {
  const slots = getWeaponSlotsForSet(weaponSet);
  return baseSlot === 'Weapon 2' ? slots.off : slots.main;
}

export function getBaseWeaponSlotName(slot: string): string {
  return slot.replace(/ (?:Swap|Set 3)\b/, '');
}

export function getWeaponSetForSlot(slot: string | undefined): WeaponSetId | null {
  if (!slot) return null;
  if (/^Weapon [12] Set 3(?:\b|$)/.test(slot)) return 3;
  if (/^Weapon [12] Swap(?:\b|$)/.test(slot)) return 2;
  if (/^Weapon [12](?:\b|$)/.test(slot)) return 1;
  return null;
}

export function isWeaponSlot(slot: string | undefined): boolean {
  return getWeaponSetForSlot(slot) !== null;
}

export function isMainHandWeaponSlot(slot: string | undefined): boolean {
  return slot === 'Weapon 1' || slot === 'Weapon 1 Swap' || slot === 'Weapon 1 Set 3';
}

export function isOffHandWeaponSlot(slot: string | undefined): boolean {
  return slot === 'Weapon 2' || slot === 'Weapon 2 Swap' || slot === 'Weapon 2 Set 3';
}

export function isSlotActiveForWeaponSet(
  slot: string | undefined,
  activeWeaponSet: WeaponSetId,
  game: GameId = 'poe2',
): boolean {
  const slotSet = getWeaponSetForSlot(slot);
  if (slotSet === null) return true;
  if (game === 'poe1') {
    return slotSet === (activeWeaponSet === 2 ? 2 : 1);
  }
  return slotSet === activeWeaponSet;
}

export function getWeaponSetNodeIds(
  tree: Pick<TreeSpec, 'weaponSet1NodeIds' | 'weaponSet2NodeIds' | 'weaponSet3NodeIds'>,
  weaponSet: WeaponSetId,
): number[] {
  if (weaponSet === 3) return tree.weaponSet3NodeIds ?? [];
  if (weaponSet === 2) return tree.weaponSet2NodeIds ?? [];
  return tree.weaponSet1NodeIds ?? [];
}

export function getInactiveWeaponSetNodeIds(
  tree: Pick<TreeSpec, 'weaponSet1NodeIds' | 'weaponSet2NodeIds' | 'weaponSet3NodeIds'>,
  activeWeaponSet: WeaponSetId,
): number[] {
  const out: number[] = [];
  if (activeWeaponSet !== 1) out.push(...(tree.weaponSet1NodeIds ?? []));
  if (activeWeaponSet !== 2) out.push(...(tree.weaponSet2NodeIds ?? []));
  if (activeWeaponSet !== 3) out.push(...(tree.weaponSet3NodeIds ?? []));
  return out;
}

export function getAllWeaponSetNodeIds(
  tree: Pick<TreeSpec, 'weaponSet1NodeIds' | 'weaponSet2NodeIds' | 'weaponSet3NodeIds'>,
): number[] {
  return [
    ...(tree.weaponSet1NodeIds ?? []),
    ...(tree.weaponSet2NodeIds ?? []),
    ...(tree.weaponSet3NodeIds ?? []),
  ];
}

export function getWeaponSetRomanLabel(weaponSet: WeaponSetId): 'I' | 'II' | 'III' {
  if (weaponSet === 3) return 'III';
  if (weaponSet === 2) return 'II';
  return 'I';
}

export function hasAdditionalWeaponSetText(lines: readonly string[] | undefined): boolean {
  if (!lines || lines.length === 0) return false;
  for (const raw of lines) {
    if (typeof raw !== 'string') continue;
    for (const part of raw.split(/\r?\n/)) {
      const trimmed = part.trim();
      if (trimmed && ADDITIONAL_WEAPON_SET_MOD_RE.test(trimmed)) {
        return true;
      }
    }
  }
  return false;
}

export function hasThirdWeaponSetState(
  build: Pick<Build, 'game' | 'activeWeaponSet' | 'equipped' | 'tree' | 'skills' | 'itemSets' | 'config'>,
  hasAdditionalWeaponSetFlag = false,
): boolean {
  if (build.game !== 'poe2') return false;
  if (hasAdditionalWeaponSetFlag) return true;
  if (build.activeWeaponSet === 3) return true;
  if (build.equipped['Weapon 1 Set 3'] || build.equipped['Weapon 2 Set 3']) return true;
  if ((build.tree.weaponSet3NodeIds?.length ?? 0) > 0) return true;
  if ((build.tree.allocatedNodeIds ?? []).includes(MANIFOLD_MASTER_NODE_ID)) return true;
  if (hasAdditionalWeaponSetText(build.config?.customMods ? [build.config.customMods] : undefined)) {
    return true;
  }
  if (
    build.itemSets?.some(
      (setSpec) =>
        setSpec.weaponSet === 3 ||
        Boolean(setSpec.equipped['Weapon 1 Set 3'] || setSpec.equipped['Weapon 2 Set 3']),
    )
  ) {
    return true;
  }
  if (
    build.skills.some(
      (group) =>
        Boolean(
          group.weaponSets?.includes(3) &&
            (!group.weaponSets.includes(1) || !group.weaponSets.includes(2)),
        ) ||
        group.slot === 'Weapon 1 Set 3' ||
        group.slot === 'Weapon 2 Set 3',
    )
  ) {
    return true;
  }
  return false;
}

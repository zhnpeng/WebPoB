import type { Build, EquipmentSlotId } from './types.js';
import { getWeaponSetNodeIds } from './weaponSets.js';

/** PoE 2 1.0 Knight ascendancy notable "Esteemed Mentor" (Grants Skill: Summon Squire). */
export const POE2_ESTEEMED_MENTOR_NODE_ID = 52006;

export const POE2_SQUIRE_SLOTS = [
  'Squire Weapon 1',
  'Squire Weapon 2',
  'Squire Helmet',
  'Squire Body Armour',
  'Squire Gloves',
  'Squire Boots',
] as const;

export type Poe2SquireSlotId = (typeof POE2_SQUIRE_SLOTS)[number];

const POE2_SQUIRE_SLOT_SET = new Set<string>(POE2_SQUIRE_SLOTS);

const POE2_SQUIRE_BASE_SLOT_MAP: Readonly<Record<Poe2SquireSlotId, EquipmentSlotId>> = {
  'Squire Weapon 1': 'Weapon 1',
  'Squire Weapon 2': 'Weapon 2',
  'Squire Helmet': 'Helmet',
  'Squire Body Armour': 'Body Armour',
  'Squire Gloves': 'Gloves',
  'Squire Boots': 'Boots',
};

export function isPoe2SquireSlot(slot?: string | EquipmentSlotId | null): slot is Poe2SquireSlotId {
  return Boolean(slot && POE2_SQUIRE_SLOT_SET.has(slot));
}

export function getPoe2SquireBaseSlot(slot?: string | EquipmentSlotId | null): EquipmentSlotId | undefined {
  if (!isPoe2SquireSlot(slot)) return undefined;
  return POE2_SQUIRE_BASE_SLOT_MAP[slot];
}

export function isPoe2SquireGem(gem: { gemId?: string; skillId?: string; nameSpec?: string }): boolean {
  const gemId = (gem.gemId ?? '').toLowerCase();
  const skillId = (gem.skillId ?? '').toLowerCase();
  const nameSpec = (gem.nameSpec ?? '').trim().toLowerCase();
  return (
    gemId === 'poe2_summonsquire' ||
    gemId === 'squirecompanionplayer' ||
    skillId === 'squirecompanionplayer' ||
    nameSpec === 'summon squire' ||
    nameSpec === '召唤侍从' ||
    nameSpec === '召喚侍從'
  );
}

/**
 * Returns true when PoE 2 Summon Squire equipment slots are unlocked by Knight's
 * "Esteemed Mentor" passive (node 52006) or a Summon Squire skill in `build.skills`.
 */
export function hasPoe2SquireUnlock(
  build: Pick<Build, 'game' | 'activeWeaponSet' | 'tree' | 'skills'>,
): boolean {
  if (build.game !== 'poe2') return false;
  if ((build.tree?.allocatedNodeIds ?? []).includes(POE2_ESTEEMED_MENTOR_NODE_ID)) return true;
  const activeWs = build.activeWeaponSet ?? 1;
  if (getWeaponSetNodeIds(build.tree, activeWs).includes(POE2_ESTEEMED_MENTOR_NODE_ID)) return true;
  if (
    build.skills?.some((group) =>
      group.gems.some((gem) => isPoe2SquireGem(gem)),
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Returns true when PoE 2 Squire equipment slots should be visible in the UI: either actively
 * unlocked or already holding at least one equipped Squire item.
 */
export function hasPoe2SquireUiState(
  build: Pick<Build, 'game' | 'activeWeaponSet' | 'equipped' | 'tree' | 'skills' | 'itemSets'>,
): boolean {
  if (build.game !== 'poe2') return false;
  if (hasPoe2SquireUnlock(build)) return true;
  if (POE2_SQUIRE_SLOTS.some((slot) => Boolean(build.equipped?.[slot]))) return true;
  if (
    build.itemSets?.some((setSpec) =>
      POE2_SQUIRE_SLOTS.some((slot) => Boolean(setSpec.equipped?.[slot])),
    )
  ) {
    return true;
  }
  return false;
}

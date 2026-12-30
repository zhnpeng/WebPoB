import { hasPoe2SquireUiState, POE2_SQUIRE_SLOTS, type Build, type EquipmentSlotId, type Locale } from '@webpob/core';
import { uiText } from '@webpob/i18n';

export type EquipmentSlotGroupId = 'weapons' | 'armour' | 'accessories' | 'flasks' | 'charms' | 'grafts' | 'squire';

export interface EquipmentSlotGroup {
  id: EquipmentSlotGroupId;
  slots: EquipmentSlotId[];
}

const SLOT_GROUPS: readonly EquipmentSlotGroup[] = [
  { id: 'weapons', slots: ['Weapon 1', 'Weapon 2', 'Weapon 1 Swap', 'Weapon 2 Swap', 'Weapon 1 Set 3', 'Weapon 2 Set 3'] },
  { id: 'armour', slots: ['Helmet', 'Body Armour', 'Gloves', 'Boots'] },
  { id: 'accessories', slots: ['Amulet', 'Ring 1', 'Ring 2', 'Ring 3', 'Belt', "Prospero's Coin 1", "Prospero's Coin 2"] },
  { id: 'flasks', slots: ['Flask 1', 'Flask 2', 'Flask 3', 'Flask 4', 'Flask 5'] },
  { id: 'charms', slots: ['Charm 1', 'Charm 2', 'Charm 3', 'Charm 4', 'Charm 5', 'Charm 6'] },
  { id: 'grafts', slots: ['Graft 1', 'Graft 2', 'Arm 1', 'Arm 2', 'Leg 1', 'Leg 2', 'Arm', 'Leg'] },
  { id: 'squire', slots: [...POE2_SQUIRE_SLOTS] },
];

const KNOWN_SLOTS = new Set(SLOT_GROUPS.flatMap((group) => group.slots));
const CRAFTABLE_SLOTS = new Set(
  SLOT_GROUPS.filter((group) => ['weapons', 'armour', 'accessories', 'flasks', 'charms', 'squire'].includes(group.id))
    .flatMap((group) => group.slots),
);

/** Keep category and slot order stable even when an imported loadout is unordered. */
export function groupEquipmentSlots(slots: readonly EquipmentSlotId[], build?: Build): EquipmentSlotGroup[] {
  const available = new Set(slots);
  const showSquire = build && hasPoe2SquireUiState(build);
  for (const slot of POE2_SQUIRE_SLOTS) {
    if (showSquire) available.add(slot);
    else available.delete(slot);
  }
  const futureSlots = [...available].filter((slot) => !KNOWN_SLOTS.has(slot));
  return SLOT_GROUPS.map((group) => ({
    id: group.id,
    slots: [
      ...group.slots.filter((slot) => available.has(slot)),
      // Future equipment remains visible until its dedicated category is added.
      ...(group.id === 'accessories' ? futureSlots : []),
    ],
  })).filter((group) => group.slots.length > 0);
}

export function getEquipmentSlotGroupLabel(groupId: EquipmentSlotGroupId, locale: Locale): string {
  switch (groupId) {
    case 'weapons': return uiText(locale, '武器', 'Weapons', '武器');
    case 'armour': return uiText(locale, '护甲', 'Armour', '護甲');
    case 'accessories': return uiText(locale, '首饰', 'Accessories', '飾品');
    case 'flasks': return uiText(locale, '药剂', 'Flasks', '藥劑');
    case 'charms': return uiText(locale, '咒符', 'Charms', '護符');
    case 'grafts': return uiText(locale, '移植物', 'Grafts', '移植物');
    case 'squire': return uiText(locale, '侍从装备', 'Squire Equipment', '侍從裝備');
  }
}

export function isCraftableEquipmentSlot(slot: EquipmentSlotId): boolean {
  return CRAFTABLE_SLOTS.has(slot);
}

import {
  isOffHandWeaponSlot,
  getWeaponSetNodeIds,
  getWeaponSetForSlot,
  getWeaponSlotsForSet,
  isSlotActiveForWeaponSet,
  POE2_WEAPON_SET_3_SLOTS,
  getCleanItemModLines,
  hasProsperosBladeUnlock,
  POE2_PROSPERO_COIN_SLOTS,
  hasPoe2ExtraRingSlotUnlock,
  POE2_EXTRA_RING_SLOT,
  type Build,
  type EquipmentSlotId,
  type GameId,
  type Item,
  type Locale,
  type PassiveNode,
} from '@webpob/core';
import { getBaseItemStats, getRuleset, getTreeForGame } from '@webpob/data';
import { normalizeStatLineToPoe2En, uiText } from '@webpob/i18n';

const TWO_HANDED_IN_ONE_HAND_MOD_RE =
  /You can wield Two-Handed Axes, Maces and Swords in one hand|可以[单單]手[装裝][备備][双雙]手斧、[双雙]手[锤錘]和[双雙]手[剑劍]/i;
const CANT_USE_BODY_ARMOUR_MOD_RE =
  /Can't use (?:Body|Chest) armour|[无無]法使用胸甲/i;
const BRINGER_OF_RAIN_NAME_RE = /^(?:the\s+)?bringer of rain$|^祭[礼禮]之雨$/i;

function isBringerOfRainItem(item: Item): boolean {
  return (
    BRINGER_OF_RAIN_NAME_RE.test(item.name.trim()) ||
    Boolean(item.nameZh && BRINGER_OF_RAIN_NAME_RE.test(item.nameZh.trim())) ||
    Boolean(item.nameZhTw && BRINGER_OF_RAIN_NAME_RE.test(item.nameZhTw.trim()))
  );
}

export function getEffectiveEquippedItems(build: Build): Array<{ slot: EquipmentSlotId; item: Item }> {
  const result: Array<{ slot: EquipmentSlotId; item: Item }> = [];
  const ruleset = getRuleset(build.game);
  const extraRingEnabled = build.game === 'poe2' ? hasPoe2ExtraRingSlotUnlock(build) : true;

  for (const slot of new Set([...ruleset.equipmentSlots, ...(build.game === 'poe2' ? POE2_WEAPON_SET_3_SLOTS : []), ...(hasProsperosBladeUnlock(build) ? POE2_PROSPERO_COIN_SLOTS : [])])) {
    if (build.game === 'poe2' && slot === POE2_EXTRA_RING_SLOT && !extraRingEnabled) continue;
    if (build.game === 'poe2' && !isSlotActiveForWeaponSet(slot, build.activeWeaponSet)) continue;

    const itemId = build.equipped[slot];
    if (!itemId) continue;
    const item = build.items[itemId];
    if (item) {
      result.push({ slot, item });
    }
  }
  if (!ruleset.equipmentSlots.includes(POE2_EXTRA_RING_SLOT) && extraRingEnabled && build.equipped[POE2_EXTRA_RING_SLOT]) {
    const r3 = build.items[build.equipped[POE2_EXTRA_RING_SLOT]];
    if (r3) {
      result.push({ slot: POE2_EXTRA_RING_SLOT, item: r3 });
    }
  }
  return result;
}

/**
 * Lightweight UI slot-constraint check matching `@webpob/calc` Giant's Blood /
 * Bringer of Rain rules without importing the full calculation engine on the main thread.
 */
export function canWieldTwoHandedMartialInOneHand(
  build: Build,
  allocatedNodes?: PassiveNode[],
): boolean {
  if (build.game !== 'poe2') return false;
  const nodes =
    allocatedNodes ??
    (() => {
      const tree = getTreeForGame(build.game, build.tree.treeVersion);
      const out: PassiveNode[] = [];
      const seen = new Set<number>();
      const activeSetNodes =
        getWeaponSetNodeIds(build.tree, build.activeWeaponSet);
      for (const id of [...build.tree.allocatedNodeIds, ...activeSetNodes]) {
        if (seen.has(id)) continue;
        seen.add(id);
        const node = tree.nodes[id];
        if (node) out.push(node);
      }
      return out;
    })();

  if (
    nodes.some(
      (n) =>
        n.name.en.trim().toLowerCase() === "giant's blood" ||
        n.stats.some((s) => TWO_HANDED_IN_ONE_HAND_MOD_RE.test(s)),
    )
  ) {
    return true;
  }

  for (const { slot, item } of getEffectiveEquippedItems(build)) {
    if (slot.startsWith('Flask ') || slot.startsWith('Charm ')) continue;
    if (isBringerOfRainItem(item)) return true;
    if (getCleanItemModLines(item).some((line) => TWO_HANDED_IN_ONE_HAND_MOD_RE.test(line))) {
      return true;
    }
  }
  return false;
}

export function canWieldWeaponInOneHand(
  weaponStats: { weaponType?: string; twoHanded?: boolean } | undefined,
  canWield2HIn1H: boolean,
): boolean {
  if (!weaponStats) return false;
  if (!weaponStats.twoHanded) return true;
  if (!canWield2HIn1H) return false;
  return (
    weaponStats.weaponType === 'Axe' ||
    weaponStats.weaponType === 'Mace' ||
    weaponStats.weaponType === 'Sword'
  );
}

// Sceptres have a one-hand base type but no attack stats in the PoE 2 catalogue.
export function isPoe2Sceptre(game: GameId, baseName: string): boolean {
  return game === 'poe2' && (/\bsceptre\b|[权權节節]杖/i.test(baseName) ||
    getBaseItemStats(baseName, 0, game)?.itemType === 'Sceptre');
}

export function canOfferUniqueOffHand(game: GameId, baseName: string, canWield2H: boolean): boolean {
  return isPoe2Sceptre(game, baseName) ||
    canWieldWeaponInOneHand(getBaseItemStats(baseName, 0, game)?.weapon, canWield2H);
}

export function selectedWeaponPair(build: Build, preferredSlot: EquipmentSlotId) {
  return getWeaponSlotsForSet(build.game === 'poe2'
    ? getWeaponSetForSlot(preferredSlot) ?? build.activeWeaponSet : 1);
}

/** Explicit off-hand choices go through validation even when occupied or incompatible. */
export function resolveSceptreEquipSlot(build: Build, item: Item, preferredSlot: EquipmentSlotId): EquipmentSlotId {
  if (!isPoe2Sceptre(build.game, item.baseName)) return preferredSlot;
  const { main, off } = selectedWeaponPair(build, preferredSlot);
  if (preferredSlot === off) return off;
  if (build.equipped[main] && !build.equipped[off] && validatePoe2OffHandSlot(build, item, off).valid) return off;
  return main;
}

export function hasCantUseBodyArmour(build: Build): boolean {
  for (const { slot, item } of getEffectiveEquippedItems(build)) {
    if (slot === 'Body Armour' || slot.startsWith('Flask ') || slot.startsWith('Charm ')) continue;
    if (isBringerOfRainItem(item)) return true;
    if (getCleanItemModLines(item).some((line) => CANT_USE_BODY_ARMOUR_MOD_RE.test(line))) {
      return true;
    }
  }
  return false;
}

/** Validate the paired main hand, including inactive swap slots, without loading calc. */
export function validatePoe2OffHandSlot(
  build: Build,
  item: Item,
  slot: EquipmentSlotId,
  locale: Locale = 'en',
  allocatedNodes?: PassiveNode[],
): { valid: boolean; reason?: string } {
  if (build.game !== 'poe2' || !isOffHandWeaponSlot(slot)) return { valid: true };
  const tree = allocatedNodes ? undefined : getTreeForGame(build.game, build.tree.treeVersion);
  const weaponSetNodes = getWeaponSetNodeIds(build.tree, getWeaponSetForSlot(slot) ?? 1);
  const nodes = allocatedNodes ?? [...new Set([...build.tree.allocatedNodeIds, ...weaponSetNodes])]
    .flatMap(id => tree?.nodes[id] ? [tree.nodes[id]!] : []);
  const customModLines = (build.config.customMods ?? '')
    .split(/\r?\n/)
    .map(line => normalizeStatLineToPoe2En(line).replace(/\{[^}]*\}/g, '').trim())
    .filter(Boolean);
  const hasPermission = (name: string, modifier: RegExp): boolean =>
    nodes.some(node => node.name.en.trim().toLowerCase() === name || node.stats.some(line => modifier.test(line))) ||
    customModLines.some(line => modifier.test(line));
  const mainSlot = getWeaponSlotsForSet(getWeaponSetForSlot(slot) ?? 1).main;
  const main = build.items[build.equipped[mainSlot] ?? ''];
  const mainStats = main && (main.weaponStats ?? getBaseItemStats(main.baseName, 0, 'poe2')?.weapon);
  const mainType = mainStats?.weaponType;
  const mainIsBow = mainType === 'Bow' || (!mainType && /\bbow\b/i.test(main?.baseName ?? ''));
  const offIsSceptre = isPoe2Sceptre(build.game, item.baseName);
  const offIsWand = !offIsSceptre && (item.weaponStats?.weaponType === 'Wand' || /\bwand\b/i.test(item.baseName));
  const offIsQuiver = /\bquiver\b/i.test(item.baseName);
  if (mainIsBow) {
    if (offIsQuiver) return { valid: true };
    if (offIsWand) {
      if (hasPermission('arcane archery', /You can equip a Wand while wielding a Bow/i)) return { valid: true };
      return { valid: false, reason: uiText(locale,
        '同时装备弓和魔杖需要「奥术箭术」基石。',
        'Equipping a Wand alongside a Bow requires Arcane Archery.',
        '同時裝備弓和魔杖需要「奧術箭術」核心天賦。') };
    }
    return { valid: false, reason: uiText(locale,
      '弓的副手只能装备箭袋，或在拥有「奥术箭术」时装备魔杖。',
      'A Bow allows a Quiver, or a Wand with Arcane Archery, in the off hand.',
      '弓的副手只能裝備箭袋，或在擁有「奧術箭術」時裝備魔杖。') };
  }
  if (mainType === 'Staff' && /\bfocus\b/i.test(item.baseName) &&
    hasPermission('instruments of power', /You can equip a Focus while wielding a Staff/i)) return { valid: true };
  if (mainType === 'Talisman' && offIsSceptre && item.rarity !== 'UNIQUE' &&
    hasPermission('lord of the wilds', /You can equip a non-Unique Sceptre while wielding a Talisman/i)) return { valid: true };
  const canWield2H = canWieldTwoHandedMartialInOneHand({ ...build, activeWeaponSet: getWeaponSetForSlot(slot) ?? 1 }, nodes);
  // PoB2 ItemsTab accepts a Sceptre beside any one-handed base, including
  // another Sceptre. It is independent of the dual-wield weapon restriction.
  const valid = !offIsQuiver &&
    (!mainStats || canWieldWeaponInOneHand(mainStats, canWield2H)) &&
    (offIsSceptre || !item.weaponStats || canWieldWeaponInOneHand(item.weaponStats, canWield2H));
  return valid ? { valid: true } : { valid: false, reason: uiText(locale,
    '此副手装备与主手武器不兼容。', 'This off-hand item is incompatible with the main-hand weapon.',
    '此副手裝備與主手武器不相容。') };
}

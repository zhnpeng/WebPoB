import {
  ALL_WEAPON_SETS,
  getPoe2SquireBaseSlot,
  hasPoe2SquireUiState,
  isPoe2SquireSlot,
  POE2_SQUIRE_SLOTS,
  type Poe2SquireSlotId,
  isMainHandWeaponSlot,
  isOffHandWeaponSlot,
  getWeaponSetNodeIds,
  getWeaponSetForSlot,
  getWeaponSlotsForSet,
  isSlotActiveForWeaponSet,
  POE2_WEAPON_SET_3_SLOTS,
  getCleanItemModLines,
  stripItemModTags,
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
import { baseMatchesEquipmentSlot, getBaseItemStats, getRuleset, getTreeForGame } from '@webpob/data';
import { normalizeStatLineToPoe2En, toTraditionalZh, uiText } from '@webpob/i18n';

const TWO_HANDED_IN_ONE_HAND_MOD_RE =
  /You can wield Two-Handed Axes, Maces and Swords in one hand|可以[单單]手[装裝][备備][双雙]手斧、[双雙]手[锤錘]和[双雙]手[剑劍]/i;
const GIANTS_BLOOD_MOD_RE = /^(?:Allocates\s+|配置\s*|分配\s*)?(?:Giant['’]?s\s+Blood|巨人之血)$/i;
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

function grantsTwoHandedInOneHand(line: string): boolean {
  return TWO_HANDED_IN_ONE_HAND_MOD_RE.test(line) || GIANTS_BLOOD_MOD_RE.test(line);
}

function itemGrantsTwoHandedInOneHand(item: Item): boolean {
  // getCleanItemModLines checks isVariantActiveForItem before stripping PoB tags.
  return isBringerOfRainItem(item) || getCleanItemModLines(item).some(grantsTwoHandedInOneHand);
}

function customModLines(build: Build): string[] {
  return (build.config?.customMods ?? '').split(/\r?\n/)
    .map(line => stripItemModTags(normalizeStatLineToPoe2En(line)))
    .filter(Boolean);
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
  const activeIds = new Set([...build.tree.allocatedNodeIds, ...getWeaponSetNodeIds(build.tree, build.activeWeaponSet)]);
  const nodes =
    allocatedNodes ??
    (() => {
      const tree = getTreeForGame(build.game, build.tree.treeVersion);
      const out: PassiveNode[] = [];
      for (const id of activeIds) {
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
    if (itemGrantsTwoHandedInOneHand(item)) return true;
  }
  for (const [nodeId, itemId] of Object.entries(build.tree.socketedJewels ?? {})) {
    if (!activeIds.has(Number(nodeId))) continue;
    const jewel = build.items[itemId];
    if (jewel && itemGrantsTwoHandedInOneHand(jewel)) return true;
  }
  return customModLines(build).some(grantsTwoHandedInOneHand);
}

export interface WeaponHandedness {
  weaponType?: string;
  twoHanded: boolean;
}

/**
 * Resolves weapon type and handedness from weapon stats, base catalog type/tags,
 * or base-name fallback so PoE 2 caster Staves (which omit attack panels) are
 * always treated as two-handed.
 */
export function resolveItemWeaponHandedness(
  item: Item | undefined,
  game: GameId,
): WeaponHandedness | undefined {
  if (!item) return undefined;
  const base = getBaseItemStats(item.baseName, 0, game);
  const ws = item.weaponStats ?? base?.weapon;
  if (ws) {
    return { weaponType: ws.weaponType, twoHanded: Boolean(ws.twoHanded) };
  }
  const itemType = base?.itemType;
  const craftTags = base?.craftTags ?? [];
  const hasTwoHandTag = craftTags.includes('twohand') || craftTags.includes('two_hand_weapon');
  if (itemType === 'Staff' || itemType === 'Warstaff' || itemType === 'Quarterstaff') {
    return { weaponType: 'Staff', twoHanded: true };
  }
  if (itemType === 'Talisman') {
    return { weaponType: 'Talisman', twoHanded: true };
  }
  if (itemType === 'Bow' || itemType === 'Crossbow') {
    return { weaponType: itemType, twoHanded: true };
  }
  if (itemType && /^Two Hand /i.test(itemType)) {
    const normalized = itemType.replace(/^Two Hand /i, '').trim();
    return { weaponType: normalized || itemType, twoHanded: true };
  }
  if (hasTwoHandTag) {
    return { weaponType: itemType, twoHanded: true };
  }
  if (
    itemType === 'Sceptre' ||
    itemType === 'Wand' ||
    itemType === 'Spear' ||
    itemType === 'Flail' ||
    itemType === 'Claw' ||
    itemType === 'Dagger' ||
    (itemType && /^One Hand /i.test(itemType))
  ) {
    const normalized = itemType.replace(/^One Hand /i, '').trim();
    return { weaponType: normalized || itemType, twoHanded: false };
  }
  if (!base) {
    const bn = item.baseName ?? '';
    if (/\b(?:quarterstaff|warstaff|staff)\b/i.test(bn)) return { weaponType: 'Staff', twoHanded: true };
    if (/\btalisman\b/i.test(bn)) return { weaponType: 'Talisman', twoHanded: true };
    if (/\bcrossbow\b/i.test(bn)) return { weaponType: 'Crossbow', twoHanded: true };
    if (/\bbow\b/i.test(bn)) return { weaponType: 'Bow', twoHanded: true };
    if (/\bsceptre\b|[权權节節]杖/i.test(bn)) return { weaponType: 'Sceptre', twoHanded: false };
    if (/\bwand\b/i.test(bn)) return { weaponType: 'Wand', twoHanded: false };
  }
  return undefined;
}

type SquireCandidate = Pick<Item, 'baseName' | 'weaponStats'> & { slotType?: string };

// Quarterstaves have "Staff" attack stats. Prefer the catalogue's actual base
// type, including for a unique library row that has no rolled stats yet.
function squireItemType(item: SquireCandidate) {
  const base = getBaseItemStats(item.baseName, 0, 'poe2');
  const type = base?.itemType ??
    item.baseName.match(/\b(?:Quarterstaff|Shield|Buckler|Talisman|Sceptre|Staff|Wand|Bow|Crossbow|Quiver|Focus)$/i)?.[0] ??
    item.weaponStats?.weaponType ?? base?.weapon?.weaponType ??
    item.baseName.match(/\b(?:(?:One|Two) Hand(?:ed)? )?(?:Sword|Axe|Mace|Spear|Dagger|Claw|Flail)$/i)?.[0];
  const twoHanded = /^(?:Quarterstaff|Two Hand)/i.test(type ?? '') ||
    Boolean(base?.weapon?.twoHanded || item.weaponStats?.twoHanded);
  return { type, twoHanded, base };
}

export function fitsSquireSlot(item: SquireCandidate, slot: Poe2SquireSlotId, metadata = squireItemType(item)): boolean {
  const { type, twoHanded, base } = metadata;
  if (slot === 'Squire Weapon 1' || slot === 'Squire Weapon 2') {
    if (/^(Shield|Buckler)$/i.test(type ?? '')) return slot === 'Squire Weapon 2';
    const martial = /^(?:(?:(?:One|Two) Hand(?:ed)? )?(?:Sword|Axe|Mace)|Quarterstaff|Spear|Dagger|Claw|Flail)$/i;
    return martial.test(type ?? '') && (slot === 'Squire Weapon 1' || !twoHanded);
  }
  const playerSlot = getPoe2SquireBaseSlot(slot)!;
  if (type) return type === playerSlot;
  return (getPoe2SquireBaseSlot(item.slotType) ?? item.slotType) === playerSlot ||
    baseMatchesEquipmentSlot(playerSlot, base ?? {}, 'poe2', item.baseName);
}

export function isSquireOffhandDisabled(equipped: Build['equipped'], items: Build['items']): boolean {
  const main = items[equipped['Squire Weapon 1'] ?? ''];
  return !!main && squireItemType(main).twoHanded;
}

export function inferCompatibleSquireSlot(
  item: Item, equipped: Build['equipped'], items: Build['items'],
): Poe2SquireSlotId | undefined {
  const metadata = squireItemType(item);
  const compatible = POE2_SQUIRE_SLOTS.filter(slot => fitsSquireSlot(item, slot, metadata) &&
    (slot !== 'Squire Weapon 2' || !isSquireOffhandDisabled(equipped, items)));
  return compatible.find(slot => !equipped[slot]) ?? compatible[0];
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
  if (isPoe2SquireSlot(slot)) {
    const blocked = slot === 'Squire Weapon 2' && isSquireOffhandDisabled(build.equipped, build.items);
    return hasPoe2SquireUiState(build) && !blocked && fitsSquireSlot(item, slot)
      ? { valid: true }
      : { valid: false, reason: uiText(locale, '此物品无法装备到该侍从槽位。',
        'This item cannot be equipped in that Squire slot.', '此物品無法裝備到該侍從欄位。') };
  }
  if (build.game !== 'poe2' || !isOffHandWeaponSlot(slot)) return { valid: true };
  const tree = allocatedNodes ? undefined : getTreeForGame(build.game, build.tree.treeVersion);
  const weaponSetNodes = getWeaponSetNodeIds(build.tree, getWeaponSetForSlot(slot) ?? 1);
  const nodes = allocatedNodes ?? [...new Set([...build.tree.allocatedNodeIds, ...weaponSetNodes])]
    .flatMap(id => tree?.nodes[id] ? [tree.nodes[id]!] : []);
  const hasPermission = (name: string, modifier: RegExp): boolean =>
    nodes.some(node => node.name.en.trim().toLowerCase() === name || node.stats.some(line => modifier.test(line))) ||
    customModLines(build).some(line => modifier.test(line));
  const mainSlot = getWeaponSlotsForSet(getWeaponSetForSlot(slot) ?? 1).main;
  const main = build.items[build.equipped[mainSlot] ?? ''];
  const mainHandedness = resolveItemWeaponHandedness(main, 'poe2');
  const offHandedness = resolveItemWeaponHandedness(item, 'poe2');
  const mainType = mainHandedness?.weaponType;
  const mainIsBow = mainType === 'Bow' || (!mainType && /\bbow\b/i.test(main?.baseName ?? ''));
  const offIsSceptre = isPoe2Sceptre(build.game, item.baseName);
  const offIsWand = !offIsSceptre && (offHandedness?.weaponType === 'Wand' || /\bwand\b/i.test(item.baseName));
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
    (!mainHandedness || canWieldWeaponInOneHand(mainHandedness, canWield2H)) &&
    (offIsSceptre || !offHandedness || canWieldWeaponInOneHand(offHandedness, canWield2H));
  return valid ? { valid: true } : { valid: false, reason: uiText(locale,
    '此副手装备与主手武器不兼容。', 'This off-hand item is incompatible with the main-hand weapon.',
    '此副手裝備與主手武器不相容。') };
}

/** Losing a permission flags the equipped off-hand without removing it during a gear swap. */
export function getDisabledPoe2OffHands(build: Build, locale: Locale): Partial<Record<EquipmentSlotId, string>> {
  const disabled: Partial<Record<EquipmentSlotId, string>> = {};
  if (build.game !== 'poe2') return disabled;
  for (const set of ALL_WEAPON_SETS) {
    const { off } = getWeaponSlotsForSet(set);
    const itemId = build.equipped[off];
    const item = itemId && build.items[itemId];
    if (!item) continue;
    const { valid, reason } = validatePoe2OffHandSlot(build, item, off, locale);
    if (!valid && reason) disabled[off] = reason;
  }
  return disabled;
}

/**
 * Unequips an incompatible paired off-hand item in the same PoE 2 weapon set
 * when equipping a two-handed main-hand weapon (reverse equip order).
 */
export function reconcilePoe2MainHandOffHand(
  build: Build,
  slot: EquipmentSlotId,
  equipped: Partial<Record<EquipmentSlotId, string>>,
  allocatedNodes?: PassiveNode[],
): Partial<Record<EquipmentSlotId, string>> {
  if (build.game === 'poe2' && slot === 'Squire Weapon 1' && equipped['Squire Weapon 2'] &&
      isSquireOffhandDisabled(equipped, build.items)) {
    const cleaned = { ...equipped };
    delete cleaned['Squire Weapon 2'];
    return cleaned;
  }
  if (build.game !== 'poe2' || !isMainHandWeaponSlot(slot)) return equipped;
  const set = getWeaponSetForSlot(slot) ?? 1;
  const { off } = getWeaponSlotsForSet(set);
  const offId = equipped[off];
  if (!offId) return equipped;
  const offItem = build.items[offId];
  if (!offItem) return equipped;
  const probeBuild: Build = { ...build, equipped };
  if (validatePoe2OffHandSlot(probeBuild, offItem, off, 'en', allocatedNodes).valid) {
    return equipped;
  }
  const cleaned = { ...equipped };
  delete cleaned[off];
  return cleaned;
}

/**
 * Matches a Unique Library search query across EN, zh-CN, official zh-TW, and
 * Traditional-converted zh-CN aliases so both official TW names (e.g. 神聖烈焰)
 * and converted CN spellings (e.g. 神聖之火) find the item.
 */
export function matchesUniqueLibrarySearch(
  entry: {
    en: string;
    zh?: string;
    zhTw?: string;
    b: string;
    bz?: string;
    bzTw?: string;
    e: readonly string[];
  },
  query: string,
  variants: ReadonlyArray<{ en: string; zh?: string; zhTw?: string; e: readonly string[] }> = [],
): boolean {
  const q = query.trim().toLowerCase().replace(/^(?:暗金|传奇|傳奇)\s*/, '');
  if (!q) return true;
  const hay = `${entry.en} ${entry.zh ?? ''} ${entry.zhTw ?? ''} ${entry.zh ? toTraditionalZh(entry.zh) : ''} ${entry.b} ${entry.bz ?? ''} ${entry.bzTw ?? ''} ${entry.bz ? toTraditionalZh(entry.bz) : ''} ${entry.e.join(' ')} ${variants.map(v => `${v.en} ${v.zh ?? ''} ${v.zhTw ?? ''} ${v.zh ? toTraditionalZh(v.zh) : ''} ${v.e.join(' ')}`).join(' ')}`.toLowerCase();
  return hay.includes(q);
}

import {
  ALL_WEAPON_SETS,
  getPoe2SquireBaseSlot,
  hasPoe2SquireUiState,
  isPoe2SquireSlot,
  POE2_SQUIRE_SLOTS,
  type Poe2SquireSlotId,
  isMainHandWeaponSlot,
  isOffHandWeaponSlot,
  isShieldItemType,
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
  type PassiveTreeData,
} from '@webpob/core';
import {
  baseMatchesEquipmentSlot, getBaseItemStats, getRuleset, getTreeForGame,
  lookupUniqueNameZhTw, lookupUniqueOfficialBaseZh, type CompactUniqueEntry,
} from '@webpob/data';
import { normalizeStatLineToPoe2En, toSimplifiedZh, toTraditionalZh, uiText } from '@webpob/i18n';
import { canSocketPoe2JewelInNode, POE2_VOICES_SINISTER_SOCKET_IDS } from './poe2/poe2JewelSockets';

const TWO_HANDED_IN_ONE_HAND_MOD_RE =
  /You can wield Two-Handed Axes, Maces and Swords in one hand|可以[单單]手[装裝][备備][双雙]手斧、[双雙]手[锤錘]和[双雙]手[剑劍]/i;
const GIANTS_BLOOD_MOD_RE = /^(?:Allocates\s+|配置\s*|分配\s*)?(?:Giant'?s\s+Blood|巨人之血)$/i;
const CANT_USE_BODY_ARMOUR_MOD_RE =
  /Can't use (?:Body|Chest) armour|[无無]法(?:使用|[装裝][备備])(?:胸甲|身体[护護]甲)/i;
const CANT_USE_HELMET_MOD_RE =
  /Can't use Helmets?|[无無]法(?:使用|[装裝][备備])(?:头盔|[头頭]部[护護]甲)/i;
const BRINGER_OF_RAIN_NAME_RE = /^(?:the\s+)?bringer of rain$|^祭[礼禮]之雨$/i;

function isBringerOfRainItem(item: Item): boolean {
  return (
    BRINGER_OF_RAIN_NAME_RE.test(item.name.trim()) ||
    Boolean(item.nameZh && BRINGER_OF_RAIN_NAME_RE.test(item.nameZh.trim())) ||
    Boolean(item.nameZhTw && BRINGER_OF_RAIN_NAME_RE.test(item.nameZhTw.trim()))
  );
}

function grantsTwoHandedInOneHand(line: string): boolean {
  return TWO_HANDED_IN_ONE_HAND_MOD_RE.test(line) || GIANTS_BLOOD_MOD_RE.test(line.replace(/’/g, "'"));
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

function playerEquipmentMods(build: Build) {
  const { main, off } = getWeaponSlotsForSet(build.activeWeaponSet);
  const mainItem = build.items[build.equipped[main] ?? ''];
  // The off hand cannot supply the permission needed to wield it beside a two-hander.
  const excludeOffHand = build.game === 'poe2' && resolveItemWeaponHandedness(mainItem, build.game)?.twoHanded;
  return getEffectiveEquippedItems(build)
    .filter(({ slot }) => !isPoe2SquireSlot(slot) && !slot.startsWith('Flask ') && !slot.startsWith('Charm ') &&
      !(excludeOffHand && slot === off))
    // getCleanItemModLines checks isVariantActiveForItem before stripping PoB tags.
    .map(({ slot, item }) => ({ slot, item, lines: getCleanItemModLines(item) }));
}

export function hasCantUseBodyArmour(build: Build, equipment = playerEquipmentMods(build)): boolean {
  if (build.config?.rawInputs?.ignoreItemDisablers === true) return false;
  return equipment.some(({ slot, item, lines }) => slot !== 'Body Armour' &&
    (isBringerOfRainItem(item) || lines.some(line => CANT_USE_BODY_ARMOUR_MOD_RE.test(line))));
}

export function hasCantUseHelmet(
  build: Build,
  allocatedNodes: readonly PassiveNode[],
  equipment = playerEquipmentMods(build),
): boolean {
  if (build.config?.rawInputs?.ignoreItemDisablers === true) return false;
  return allocatedNodes.some(node => node.stats.some(line => CANT_USE_HELMET_MOD_RE.test(line))) ||
    equipment.some(({ slot, lines }) => slot !== 'Helmet' && lines.some(line => CANT_USE_HELMET_MOD_RE.test(line)));
}

// Keep aliases and implicit limits aligned with calc's filterPoe2LimitedJewels.
const FLESH_CRUCIBLE = /^(?:Flesh Crucible|血肉玄炉|血肉玄爐|血肉熔炉|血肉熔爐|血肉坩堝|血肉坩埚)$/i;
const GRAND_SPECTRUM = /^(?:Grand Spectrum|聚光之石|巨光譜|巨光谱)$/i;
const VOICES = /^(?:Voices|天神之音|嗓音)$/i;
const LIMITED_JEWEL_GROUPS = [
  /^(?:The Adorned|浮华|浮華|朝氣之靈|朝气之灵)$/i, /^(?:Controlled Metamorphosis|可控变形|可控變形|受控的蛻變|受控的蜕变)$/i,
  /^(?:Split Personality|人格分裂)$/i, VOICES, /^(?:Against the Darkness|抗衡黑暗|抗击黑暗|力抗黑暗)$/i,
  /^(?:From Nothing|无根之源|無根之源|从无到有|從無到有|无中生有|無中生有)$/i, /^(?:Prism of Belief|信念的棱镜|信念的稜鏡|信仰棱鏡|信仰棱镜)$/i,
  /^(?:Megalomaniac|妄想症)$/i, FLESH_CRUCIBLE, /^(?:Heart of the Well|泉井之心|深井之心|水井之心)$/i, GRAND_SPECTRUM,
  /^(?:Pale Sovereign's Demand|Conqueror's Demand|苍白王谕|蒼白君主的號令|苍白君主的号令|蒼白王諭|苍白君王的苛求|蒼白君王的苛求)$/i,
];

function filterLimitedJewels<T extends { nodeId: number; jewel: Item }>(entries: T[]) {
  const counts = new Map<RegExp | string, number>();
  return entries.sort((a, b) => a.nodeId - b.nodeId).filter(({ jewel }) => {
    const name = jewel.name.trim();
    const isNonUnique = jewel.rarity === 'RARE' || jewel.rarity === 'MAGIC' || jewel.rarity === 'NORMAL';
    const candidateNames = !name || /^unknown$/i.test(name)
      ? [name, jewel.nameZh?.trim(), jewel.nameZhTw?.trim()]
      : [name];
    const group = isNonUnique
      ? undefined
      : LIMITED_JEWEL_GROUPS.find(pattern =>
          candidateNames.some(label => label && pattern.test(label)));
    const explicit = group ? undefined : [...jewel.implicits, ...jewel.explicits, jewel.rawText ?? ''].join('\n')
      .match(/(?:Limited to|仅限|僅限)\s*[:：]\s*(\d+)(?![^\n]*Historic)/i);
    if (!group && !explicit) return true;
    const limit = group === GRAND_SPECTRUM ? 3 : explicit ? Number(explicit[1]) : 1;
    const key = group ?? name.toLowerCase();
    const count = counts.get(key) ?? 0;
    counts.set(key, count + 1);
    return count < limit;
  });
}

function grantsZarokhGift(item: Item): boolean {
  return [...item.implicits, ...item.explicits, ...(item.rawText ?? '').split(/\r?\n/)].some(line =>
    /^(?:Allocates|配置|涂油\s*[:：]|塗油\s*[:：]|已涂油|已塗油)\s*(?:Zarokh['’]?s\s+Gift|扎洛卡之[赠贈])|(?:Zarokh['’]?s\s+Gift|扎洛卡之[赠贈])\s*[:：]\s*(?:涂油|塗油)$/i.test(stripItemModTags(line)));
}

function socketedJewelGrantsTwoHandedInOneHand(
  build: Build,
  tree: PassiveTreeData,
  activeIds: ReadonlySet<number>,
  equipment: ReturnType<typeof playerEquipmentMods>,
): boolean {
  const entries = Object.entries(build.tree.socketedJewels ?? {}).flatMap(([id, itemId]) => {
    const nodeId = Number(id);
    const jewel = build.items[itemId];
    if (!jewel || !Number.isFinite(nodeId) || nodeId <= 0 || !activeIds.has(nodeId)) return [];
    return [{ nodeId, jewel, grants: getCleanItemModLines(jewel).some(grantsTwoHandedInOneHand) }];
  });
  if (!entries.some(entry => entry.grants)) return false;

  const voicesPresent = Object.values(build.items).some(item => VOICES.test(item.name));
  const virtual = (id: number) => voicesPresent && !tree.nodes[id];
  // Reject impossible placements before counting limits, even on imported items missing unique rarity.
  const limited = filterLimitedJewels(entries.filter(({ nodeId, jewel }) => {
    const item = FLESH_CRUCIBLE.test(jewel.name.trim()) ? { ...jewel, rarity: 'UNIQUE' as const } : jewel;
    if (!canSocketPoe2JewelInNode(nodeId, item, tree)) return false;
    const node = tree.nodes[nodeId] as (PassiveNode & { sinister?: boolean; isSinister?: boolean }) | undefined;
    const sinister = virtual(nodeId) || node?.sinister || node?.isSinister ||
      (node && [node.name.en, ...node.stats].some(line => /^Sinister Jewel Socket$/i.test(line.trim())));
    return !sinister || (item.rarity !== 'UNIQUE' && String(item.rarity) !== 'RELIC');
  }));

  const zarokhSocket = limited.some(entry => entry.nodeId === 11184) ? 11184 : 3367;
  const zarokhActive = () => activeIds.has(11184) || equipment.some(({ item }) => grantsZarokhGift(item)) ||
    limited.some(({ nodeId, jewel }) => nodeId !== 17788 && nodeId !== 3367 && tree.nodes[nodeId] && grantsZarokhGift(jewel));

  // As in resolveActiveSocketedJewels, named Voices sockets take priority over virtual ones.
  const voicesOrder: readonly number[] = POE2_VOICES_SINISTER_SOCKET_IDS;
  const count = limited.flatMap(({ jewel }) => [...jewel.implicits, ...jewel.explicits]).reduce((sum, line) =>
    sum + Number(stripItemModTags(line).match(/^Allocates (\d+) Sinister Jewel sockets?$/i)?.[1] ?? 0), 0);
  const allowed = voicesOrder.slice(0, count);
  let remaining = allowed.length - limited.filter(({ nodeId }) => allowed.includes(nodeId)).length;
  return limited.some(({ nodeId, grants }) => {
    if (nodeId === 11184 || nodeId === 3367) return grants && nodeId === zarokhSocket && zarokhActive();
    if (voicesOrder.includes(nodeId)) return grants && allowed.includes(nodeId);
    if (!virtual(nodeId)) return grants;
    return remaining-- > 0 && grants;
  });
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
  const tree = getTreeForGame(build.game, build.tree.treeVersion);
  const nodes = allocatedNodes ?? [...activeIds].flatMap(id => tree.nodes[id] ? [tree.nodes[id]!] : []);

  if (
    nodes.some(
      (n) =>
        n.name.en.trim().toLowerCase() === "giant's blood" ||
        n.stats.some((s) => TWO_HANDED_IN_ONE_HAND_MOD_RE.test(s)),
    )
  ) {
    return true;
  }

  const equipment = playerEquipmentMods(build);
  const activeEquipment = equipment.filter(({ slot }) => {
    if (slot === 'Body Armour') return !hasCantUseBodyArmour(build, equipment);
    if (slot === 'Helmet') return !hasCantUseHelmet(build, nodes, equipment);
    return true;
  });
  return activeEquipment.some(({ item, lines }) => isBringerOfRainItem(item) || lines.some(grantsTwoHandedInOneHand)) ||
    customModLines(build).some(grantsTwoHandedInOneHand) ||
    socketedJewelGrantsTwoHandedInOneHand(build, tree, activeIds, activeEquipment);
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
  if (game === 'poe2' && (base?.itemType === 'Trap' || ws?.weaponType === 'Trap' ||
      (!base && /\btrap\b|陷阱工具/i.test(item.baseName)))) {
    return { weaponType: 'Trap', twoHanded: true };
  }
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
    item.baseName.match(/\b(?:Quarterstaff|Shield|Buckler|Targe|Talisman|Sceptre|Staff|Wand|Bow|Crossbow|Quiver|Focus)$/i)?.[0] ??
    item.weaponStats?.weaponType ?? base?.weapon?.weaponType ??
    item.baseName.match(/\b(?:(?:One|Two) Hand(?:ed)? )?(?:Sword|Axe|Mace|Spear|Dagger|Claw|Flail)$/i)?.[0];
  const twoHanded = /^(?:Quarterstaff|Two Hand)/i.test(type ?? '') ||
    Boolean(base?.weapon?.twoHanded || item.weaponStats?.twoHanded);
  return { type, twoHanded, base };
}

export function fitsSquireSlot(item: SquireCandidate, slot: Poe2SquireSlotId, metadata = squireItemType(item)): boolean {
  const { type, twoHanded, base } = metadata;
  if (slot === 'Squire Weapon 1' || slot === 'Squire Weapon 2') {
    if (isShieldItemType(type) || /\b(?:shield|buckler|targe)\b/i.test(type ?? '')) return slot === 'Squire Weapon 2';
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

type UniqueNames = Pick<CompactUniqueEntry, 'en' | 'zh' | 'zhTw' | 'b' | 'bz' | 'bzTw'>;

/** Both pickers accept either script for each client's distinct official names. */
export function uniqueSearchTerms(entry: UniqueNames) {
  // Detached entries can predate the locale overlay. Check the name/base pair
  // before borrowing a label from a loaded game's dictionary.
  const game = !entry.zhTw && entry.bz && (['poe1', 'poe2'] as const)
    .find(id => lookupUniqueOfficialBaseZh(entry.en, id) === entry.bz);
  const tw = entry.zhTw ?? (game ? lookupUniqueNameZhTw(entry.en, game) : undefined);
  return [entry.en, entry.b, entry.zh, entry.bz, tw, entry.bzTw,
    entry.zh && toTraditionalZh(entry.zh), entry.bz && toTraditionalZh(entry.bz),
    tw && toSimplifiedZh(tw), entry.bzTw && toSimplifiedZh(entry.bzTw)].join(' ');
}

export function matchesUniqueLibrarySearch(
  entry: UniqueNames & { e: readonly string[] },
  query: string,
  variants: ReadonlyArray<{ en: string; zh?: string; zhTw?: string; e: readonly string[] }> = [],
): boolean {
  const q = query.trim().toLowerCase().replace(/^(?:暗金|传奇|傳奇)\s*/, '');
  if (!q) return true;
  const hay = `${uniqueSearchTerms(entry)} ${entry.e.join(' ')} ${variants.map(v => `${v.en} ${v.zh ?? ''} ${v.zhTw ?? ''} ${v.zh ? toTraditionalZh(v.zh) : ''} ${v.e.join(' ')}`).join(' ')}`.toLowerCase();
  return hay.includes(q);
}

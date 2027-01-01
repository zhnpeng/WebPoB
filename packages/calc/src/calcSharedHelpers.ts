import { hasPoe2ProsperosCoins } from './poe2/prosperosCoins.js';
/**
 * Shared pure helpers for the 5-stage WebPoB calculation pipeline:
 *   equipment/weapon-set resolution, charge & attribute scaling,
 *   gem level curve lookup, and ModDB merging.
 */
import {
  hasPoe2ExtraRingSlotUnlock,
  getCleanItemModLines,
  stripItemModTags,
  isProsperoCoinSlot,
  isPoe2SquireSlot,
  POE2_EXTRA_RING_SLOT,
  POE2_PROSPERO_COIN_SLOTS,
  getWeaponSetNodeIds,
  isSlotActiveForWeaponSet,
  getWeaponSlotsForSet,
  POE2_WEAPON_SET_3_SLOTS,
  DAMAGE_TYPES,
  ModFlag,
  type Build,
  type DamageType,
  type EquipmentSlotId,
  type GameId,
  type GemDefinition,
  type Item,
  type PassiveNode,
} from '@webpob/core';
import { getBaseItemStats, getRuleset, getTreeForGame } from '@webpob/data';
import { normalizeStatLineToEn, normalizeStatLineToPoe2En } from '@webpob/i18n';
import { ModDB } from './modDb.js';
import { parseModLine } from './modParser.js';
import { resolveActiveSocketedJewels } from './jewelAndTreeSetup.js';

export function strongestShockOverride(db: ModDB, enemy: ModDB): number {
  if (enemy.flag(['ShockImmune', 'ElementalAilmentImmune']) ||
      enemy.sum('BASE', ['AvoidShock', 'AvoidAilments', 'AvoidElementalAilments']) >= 100) return 0;
  // Flask magnitude is already baked into the parsed mod. Only target-side effect applies here.
  const best = db.calcStat('ShockOverride').sources.reduce((max, mod) =>
    mod.type === 'BASE' && typeof mod.value === 'number' ? Math.max(max, mod.value) : max, 0);
  return best * Math.max(0, 1 + enemy.sum('INC', 'SelfShockEffect') / 100) * enemy.more('SelfShockEffect');
}

export function getActiveEquippedItems(build: Build): Array<{ slot: EquipmentSlotId; item: Item }> {
  const result: Array<{ slot: EquipmentSlotId; item: Item }> = [];
  const ruleset = getRuleset(build.game);

  const coinsEnabled = build.game === 'poe2' && hasPoe2ProsperosCoins(build);
  const ring3Enabled = build.game === 'poe2' ? hasPoe2ExtraRingSlotUnlock(build) : true;
  const slots = [...ruleset.equipmentSlots];
  if (build.game === 'poe1') {
    for (const slot of ['Weapon 1 Swap', 'Weapon 2 Swap'] as const) {
      if (!slots.includes(slot)) slots.push(slot);
    }
    const treeVer = build.tree.treeVersion || '';
    if (/3_27/.test(treeVer)) {
      for (const slot of ['Graft 1', 'Graft 2'] as const) {
        if (!slots.includes(slot)) slots.push(slot);
      }
    }
    if (/3_30/.test(treeVer)) {
      for (const slot of ['Head', 'Body', 'Arm', 'Leg'] as const) {
        if (!slots.includes(slot)) slots.push(slot);
      }
    }
  }
  if (coinsEnabled) {
    for (const slot of POE2_PROSPERO_COIN_SLOTS) {
      if (!slots.includes(slot)) slots.push(slot);
    }
  }
  if (build.game === 'poe2' && build.activeWeaponSet === 3) {
    for (const slot of POE2_WEAPON_SET_3_SLOTS) {
      if (!slots.includes(slot)) slots.push(slot);
    }
  }
  for (const slot of slots) {
    if (isPoe2SquireSlot(slot)) continue;
    if (build.game === 'poe2' && isProsperoCoinSlot(slot) && !coinsEnabled) continue;
    if (build.game === 'poe2' && slot === POE2_EXTRA_RING_SLOT && !ring3Enabled) continue;
    // Empty active weapon sets remain unarmed; other sets never supply fallback gear.
    if (!isSlotActiveForWeaponSet(slot, build.activeWeaponSet, build.game)) continue;

    const itemId = build.equipped[slot];
    if (!itemId) continue;
    const item = build.items[itemId];
    if (item) {
      // PoB2 0.5 rejects the retired tier-prefixed bases when loading an item.
      // The codec retains their normalized names for display, so also consult
      // the original base line before admitting them to calculation equipment.
      const originalBase = item.rawText?.trim().split(/\r?\n/)[2]?.trim();
      if (build.game === 'poe2' && originalBase && /^(?:Expert|Advanced)\s/.test(originalBase)) continue;
      result.push({ slot, item });
    }
  }
  // Support Ring 3 (PoE 2 Ritualist Unfurled Finger / PoE 1 Phrecia) when equipped
  if (
    ring3Enabled &&
    !ruleset.equipmentSlots.includes(POE2_EXTRA_RING_SLOT) &&
    build.equipped[POE2_EXTRA_RING_SLOT]
  ) {
    const r3 = build.items[build.equipped[POE2_EXTRA_RING_SLOT]];
    if (r3) {
      const originalBase = r3.rawText?.trim().split(/\r?\n/)[2]?.trim();
      if (!(build.game === 'poe2' && originalBase && /^(?:Expert|Advanced)\s/.test(originalBase))) {
        result.push({ slot: POE2_EXTRA_RING_SLOT, item: r3 });
      }
    }
  }
  return result;
}

const TWO_HANDED_IN_ONE_HAND_MOD_RE =
  /You can wield Two-Handed Axes, Maces and Swords in one hand|可以[单單]手[装裝][备備][双雙]手斧、[双雙]手[锤錘]和[双雙]手[剑劍]/i;
const GIANTS_BLOOD_MOD_RE = /^(?:Allocates\s+|配置\s*|分配\s*)?(?:Giant['’]?s\s+Blood|巨人之血)$/i;

export function normalizeApostrophes(s: string): string {
  return s.replace(/[’‘`]/g, "'");
}

function grantsTwoHandedInOneHand(line: string): boolean {
  const clean = normalizeApostrophes(stripItemModTags(line));
  return GIANTS_BLOOD_MOD_RE.test(clean) || TWO_HANDED_IN_ONE_HAND_MOD_RE.test(clean);
}

const CANT_USE_BODY_ARMOUR_MOD_RE =
  /Can't use (?:Body|Chest) armour|[无無]法(?:使用|[装裝][备備])(?:胸甲|身体[护護]甲)/i;
const CANT_USE_HELMET_MOD_RE =
  /Can't use Helmets?|[无無]法(?:使用|[装裝][备備])(?:头盔|[头頭]部[护護]甲)/i;
const BRINGER_OF_RAIN_NAME_RE = /^(?:the\s+)?bringer of rain$|^祭[礼禮]之雨$/i;

export function isBringerOfRainItem(item: Item): boolean {
  return (
    BRINGER_OF_RAIN_NAME_RE.test(item.name.trim()) ||
    Boolean(item.nameZh && BRINGER_OF_RAIN_NAME_RE.test(item.nameZh.trim())) ||
    Boolean(item.nameZhTw && BRINGER_OF_RAIN_NAME_RE.test(item.nameZhTw.trim()))
  );
}

/**
 * Returns true when a PoE 2 build can wield Two-Handed Axes, Maces, and Swords
 * in one hand (either via the Giant's Blood keystone or an equipped unique such
 * as The Bringer of Rain / 祭礼之雨).
 */
export function canWieldTwoHandedMartialInOneHand(
  build: Build,
  allocatedNodes?: readonly PassiveNode[],
  activeJewels?: readonly { jewel: Item }[],
): boolean {
  if (build.game !== 'poe2') return false;
  const tree = getTreeForGame(build.game, build.tree.treeVersion);
  const activeIds = new Set(allocatedNodes ? allocatedNodes.map(node => node.id) :
    [...build.tree.allocatedNodeIds, ...getWeaponSetNodeIds(build.tree, build.activeWeaponSet)]);
  const nodes = allocatedNodes ?? Array.from(activeIds, id => tree.nodes[id]).filter((n): n is PassiveNode => !!n);
  if (nodes.some(node =>
    [node.name.en, node.name.zh, node.name.zhTw].some(name => name && GIANTS_BLOOD_MOD_RE.test(normalizeApostrophes(name).trim())) ||
    node.stats.some(grantsTwoHandedInOneHand)
  )) return true;

  const cantUseBody = hasCantUseBodyArmour(build);
  const cantUseHelmet = hasCantUseHelmet(build, nodes);
  const { main, off } = getWeaponSlotsForSet(build.activeWeaponSet);
  const mainHandedness = resolveItemWeaponHandedness(build.items[build.equipped[main] ?? ''], 'poe2');
  for (const { slot, item } of getActiveEquippedItems(build)) {
    if (slot.startsWith('Flask ') || slot.startsWith('Charm ')) continue;
    if ((slot === 'Body Armour' && cantUseBody) || (slot === 'Helmet' && cantUseHelmet)) continue;
    // The off hand cannot grant the permission needed to equip itself.
    if (slot === off && mainHandedness?.twoHanded) continue;
    if (isBringerOfRainItem(item) || getCleanItemModLines(item).some(grantsTwoHandedInOneHand)) return true;
  }
  if (build.config?.customMods?.split(/\r?\n/).some(grantsTwoHandedInOneHand)) return true;
  // Standalone calls need full socket resolution only if a jewel could grant permission.
  if (!activeJewels && !Object.values(build.tree.socketedJewels ?? {}).some(id =>
    getCleanItemModLines(build.items[id]).some(grantsTwoHandedInOneHand))) return false;
  const jewels = activeJewels ?? resolveActiveSocketedJewels(build, tree, activeIds);
  return jewels.some(({ jewel }) => getCleanItemModLines(jewel).some(grantsTwoHandedInOneHand));
}

export interface WeaponHandedness {
  weaponType?: string;
  twoHanded: boolean;
}

/** Shared by early passive grants and the later equipment pass with a populated ModDB. */
export function allowsTwoHandedOffHand(
  build: Build,
  main: WeaponHandedness,
  off: Item,
  nodes: readonly PassiveNode[],
  db?: ModDB,
): boolean {
  if (main.weaponType === 'Bow' && /quiver/i.test(off.baseName)) return true;
  if (build.game !== 'poe2') return false;
  const enabled = (flag: string, name: string, pattern: RegExp): boolean => {
    const matches = (line: string) => pattern.test(stripItemModTags(normalizeStatLineToPoe2En(line)));
    return Boolean(db?.flag(flag) ||
      nodes.some(node => node.name.en.trim().toLowerCase() === name ||
        node.stats.some(raw => raw.split(/\r?\n/).some(matches))) ||
      build.config?.customMods?.split(/\r?\n/).some(matches));
  };
  if (main.weaponType === 'Bow' && (off.weaponStats?.weaponType === 'Wand' || /\bwand\b/i.test(off.baseName))) {
    return enabled('ArcaneArchery', 'arcane archery', /^You can equip a Wand while wielding a Bow$/i);
  }
  if (main.weaponType === 'Staff' && /Focus/i.test(off.baseName)) {
    return enabled('CanEquipFocusWithStaff', 'instruments of power', /^You can equip a Focus while wielding a Staff$/i);
  }
  if (main.weaponType === 'Talisman' && /Sceptre/i.test(off.baseName) && off.rarity !== 'UNIQUE') {
    return enabled('LordOfTheWilds', 'lord of the wilds', /^You can equip a non-Unique Sceptre while wielding a Talisman$/i);
  }
  return false;
}

/**
 * Resolves weapon type and handedness even for PoE 2 caster weapons (such as
 * Staves, Wands, and Sceptres) whose base catalog entries omit attack stats.
 */
export function resolveItemWeaponHandedness(
  item: Item | undefined,
  game: GameId,
  resolvedWeapon?: { weaponType?: string; twoHanded?: boolean },
): WeaponHandedness | undefined {
  if (!item) return undefined;
  const base = getBaseItemStats(item.baseName, 0, game);
  const ws = resolvedWeapon ?? item.weaponStats ?? base?.weapon;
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

/**
 * Checks whether a weapon can be wielded in a single hand (so it can be
 * dual-wielded or paired with a shield/offhand).
 */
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

/**
 * Returns true when an equipped item disables Body Armour (e.g. The Bringer of Rain).
 */
export function hasCantUseBodyArmour(build: Build): boolean {
  if (build.config?.rawInputs?.ignoreItemDisablers === true) return false;
  for (const { slot, item } of getActiveEquippedItems(build)) {
    if (slot === 'Body Armour' || slot.startsWith('Flask ') || slot.startsWith('Charm ')) continue;
    if (isBringerOfRainItem(item)) return true;
    if (getCleanItemModLines(item).some(line => CANT_USE_BODY_ARMOUR_MOD_RE.test(normalizeApostrophes(line)))) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true when a keystone or equipped item disables the Helmet slot (e.g. Dance with Death / Asenath).
 */
export function hasCantUseHelmet(
  build: Build,
  allocatedNodes?: readonly PassiveNode[],
  db?: ModDB,
): boolean {
  if (build.config?.rawInputs?.ignoreItemDisablers === true) return false;
  // Semantic-flag & stat-line only: PoE 2 also has an unrelated base keystone named "Dance with Death" (+25% more Skill Speed) that does NOT disable Helmets.
  if (db?.flag(['CantUseHelmet', 'DisableHelmet'])) return true;
  if (allocatedNodes?.some((n) => n.stats.some((s) => CANT_USE_HELMET_MOD_RE.test(s)))) {
    return true;
  }
  for (const { slot, item } of getActiveEquippedItems(build)) {
    if (slot === 'Helmet' || slot.startsWith('Flask ') || slot.startsWith('Charm ')) continue;
    if (getCleanItemModLines(item).some(line => CANT_USE_HELMET_MOD_RE.test(normalizeApostrophes(line)))) {
      return true;
    }
  }
  return false;
}

export function getActiveWeapons(build: Build): { main?: Item; off?: Item } {
  const slots = getWeaponSlotsForSet(build.activeWeaponSet);
  const mId = build.equipped[slots.main];
  const oId = build.equipped[slots.off];
  // Older imports can represent a PoE 2 Sceptre as a Mace. Keep its equipment
  // modifiers and granted skills, but never use it as a second attacking hand.
  const off = oId ? build.items[oId] : undefined;
  return {
    main: mId ? build.items[mId] : undefined,
    off: build.game === 'poe2' && off?.weaponStats && /\bsceptre\b/i.test(off.baseName)
      ? { ...off, weaponStats: undefined } : off,
  };
}

export function getLevelScalingFactor(gemLevel: number): number {
  // Smooth realistic scaling anchored at 1.0 for Level 20
  const clamped = Math.max(1, Math.min(30, gemLevel));
  return Math.pow(1.11, clamped - 20);
}

export function injectChargeScaling(db: ModDB, chargeType: 'Power' | 'Frenzy' | 'Endurance', active: number): void {
  if (active <= 0) return;
  const inject = (
    statPrefix: string,
    targetName: string,
    modType: 'BASE' | 'INC',
  ) => {
    for (const [, mods] of db.entriesByPrefix(statPrefix)) {
      for (const mod of mods) {
        if (mod.type !== 'BASE' || typeof mod.value !== 'number') continue;
        db.addMod({
          name: targetName,
          type: modType,
          value: active * mod.value,
          flags: mod.flags,
          keywordFlags: mod.keywordFlags,
          source: `${chargeType} Charge Scaling (${active})`,
        });
      }
    }
  };
  inject(`DamagePer${chargeType}Charge`, 'Damage', 'INC');
  inject(`CritMultiPer${chargeType}Charge`, 'CritMultiplier', 'BASE');
  inject(`CritChancePer${chargeType}Charge`, 'CritChance', 'INC');
  inject(`SpeedPer${chargeType}Charge`, 'Speed', 'INC');
  inject(`ArmourPer${chargeType}Charge`, 'Armour', 'INC');
  inject(`EvasionPer${chargeType}Charge`, 'Evasion', 'INC');
  inject(`EnergyShieldPer${chargeType}Charge`, 'EnergyShield', 'INC');
  inject(`MovementSpeedPer${chargeType}Charge`, 'MovementSpeed', 'INC');
  inject(`AreaOfEffectPer${chargeType}Charge`, 'AreaOfEffect', 'INC');

  for (const prefix of [`FlatMinPer${chargeType}Charge:`, `FlatMaxPer${chargeType}Charge:`] as const) {
    for (const [key, mods] of db.entriesByPrefix(prefix)) {
      const [, dmgType] = key.split(':');
      if (!dmgType) continue;
      const suffix = prefix.startsWith('FlatMin') ? 'Min' : 'Max';
      for (const mod of mods) {
        if (mod.type !== 'BASE' || typeof mod.value !== 'number') continue;
        db.addMod({
          name: `${dmgType}${suffix}`,
          type: 'BASE',
          value: active * mod.value,
          flags: mod.flags,
          keywordFlags: mod.keywordFlags,
          source: `${chargeType} Charge Scaling (${active})`,
        });
      }
    }
  }
}

export function injectAttributeScaling(db: ModDB, str: number, dex: number, int: number): void {
  const attrValue = (attr: string): number =>
    attr === 'Strength' ? str : attr === 'Dexterity' ? dex : attr === 'Intelligence' ? int : 0;

  for (const [key, mods] of db.entriesByPrefix('DamagePerAttr:')) {
    const [, attr] = key.split(':');
    const value = attrValue(attr ?? '');
    if (value <= 0) continue;
    for (const mod of mods) {
      if (mod.type !== 'BASE' || typeof mod.value !== 'number') continue;
      const perTag = mod.tags?.find((t) => t.type === 'PerStat');
      const scaledInc = perTag
        ? Math.floor(value / Math.max(1, perTag.div)) * Math.round(mod.value * perTag.div)
        : Math.floor(value * mod.value);
      db.addMod({
        name: 'Damage',
        type: 'INC',
        value: scaledInc,
        flags: mod.flags,
        keywordFlags: mod.keywordFlags,
        source: `Attribute Stacking (${attr} ${value})`,
      });
    }
  }

  for (const prefix of ['FlatMinPerAttr:', 'FlatMaxPerAttr:'] as const) {
    for (const [key, mods] of db.entriesByPrefix(prefix)) {
      const [, dmgType, attr] = key.split(':');
      const value = attrValue(attr ?? '');
      if (value <= 0 || !dmgType) continue;
      for (const mod of mods) {
        if (mod.type !== 'BASE' || typeof mod.value !== 'number') continue;
        const scaled = Math.floor(value * mod.value + 1e-9);
        if (scaled === 0) continue;
        db.addMod({
          name: `${dmgType}${prefix === 'FlatMinPerAttr:' ? 'Min' : 'Max'}`,
          type: 'BASE',
          value: scaled,
          flags: mod.flags,
          keywordFlags: mod.keywordFlags,
          source: `${mod.source} (${attr} ${value})`,
        });
      }
    }
  }

  // Defence, Pool, Accuracy, Speed & Block Per-Attribute scaling from modParserPoe1
  const incPerAttrMap: ReadonlyArray<[string, string, number]> = [
    ['ArmourPerAttr:', 'Armour', 0],
    ['EvasionPerAttr:', 'Evasion', 0],
    ['EvasionRatingPerAttr:', 'Evasion', 0],
    ['EnergyShieldPerAttr:', 'EnergyShield', 0],
    ['MeleePhysicalDamagePerAttr:', 'PhysicalDamage', ModFlag.Melee],
    ['AttackSpeedPerAttr:', 'Speed', ModFlag.Attack],
    ['CastSpeedPerAttr:', 'Speed', ModFlag.Spell],
  ];
  for (const [prefix, targetStat, extraFlags] of incPerAttrMap) {
    for (const [key, mods] of db.entriesByPrefix(prefix)) {
      const [, attr] = key.split(':');
      const value = attrValue(attr ?? '');
      if (value <= 0) continue;
      for (const mod of mods) {
        if (typeof mod.value !== 'number') continue;
        const scaled = Math.floor(value * mod.value + 1e-9);
        if (scaled === 0) continue;
        db.addMod({
          name: targetStat,
          type: 'INC',
          value: scaled,
          flags: mod.flags | extraFlags,
          keywordFlags: mod.keywordFlags,
          source: `${mod.source} (${attr} ${value})`,
        });
      }
    }
  }
  // AccuracyRatingPerAttr: emit BASE when parsed as BASE (+X Accuracy per Y Attr, e.g. Undeniable / Shaper helm), INC when parsed as INC
  for (const [key, mods] of db.entriesByPrefix('AccuracyRatingPerAttr:')) {
    const [, attr] = key.split(':');
    const value = attrValue(attr ?? '');
    if (value <= 0) continue;
    for (const mod of mods) {
      if (typeof mod.value !== 'number') continue;
      const scaled = Math.floor(value * mod.value + 1e-9);
      if (scaled === 0) continue;
      db.addMod({
        name: 'Accuracy',
        type: mod.type === 'BASE' ? 'BASE' : 'INC',
        value: scaled,
        flags: mod.flags,
        keywordFlags: mod.keywordFlags,
        source: `${mod.source} (${attr} ${value})`,
      });
    }
  }

  const basePerAttrMap: ReadonlyArray<[string, string]> = [
    ['LifePerAttr:', 'Life'],
    ['ManaPerAttr:', 'Mana'],
    ['BlockChancePerAttr:', 'BlockChance'],
  ];
  for (const [prefix, targetStat] of basePerAttrMap) {
    for (const [key, mods] of db.entriesByPrefix(prefix)) {
      const [, attr] = key.split(':');
      const value = attrValue(attr ?? '');
      if (value <= 0) continue;
      for (const mod of mods) {
        if (mod.type !== 'BASE' || typeof mod.value !== 'number') continue;
        const scaled = Math.floor(value * mod.value + 1e-9);
        if (scaled === 0) continue;
        db.addMod({
          name: targetStat,
          type: 'BASE',
          value: scaled,
          flags: mod.flags,
          keywordFlags: mod.keywordFlags,
          source: `${mod.source} (${attr} ${value})`,
        });
      }
    }
  }
}

export function weaponTypeToModFlags(weaponType: string | undefined, twoHanded?: boolean, game?: GameId): number {
  if (!weaponType) return 0;
  let wf = twoHanded ? ModFlag.Weapon2H : ModFlag.Weapon1H;
  switch (weaponType) {
    case 'Sword':
      wf |= ModFlag.Sword | ModFlag.WeaponMelee;
      break;
    case 'Axe':
      wf |= ModFlag.Axe | ModFlag.WeaponMelee;
      break;
    case 'Mace':
      wf |= ModFlag.Mace | ModFlag.WeaponMelee;
      break;
    case 'Sceptre':
      if (game !== 'poe2') wf |= ModFlag.Mace | ModFlag.WeaponMelee;
      break;
    case 'Staff':
      wf |= ModFlag.Staff | (game === 'poe2' ? ModFlag.Quarterstaff : 0) | ModFlag.WeaponMelee;
      break;
    case 'Warstaff':
      if (game !== 'poe2') wf |= ModFlag.Staff | ModFlag.WeaponMelee;
      break;
    case 'Quarterstaff':
      wf |= ModFlag.Quarterstaff | (game === 'poe2' ? ModFlag.Staff : 0) | ModFlag.WeaponMelee;
      break;
    case 'Talisman':
      wf |= ModFlag.Talisman | ModFlag.WeaponMelee;
      break;
    case 'Dagger':
    case 'Rune Dagger':
      wf |= ModFlag.Dagger | ModFlag.WeaponMelee;
      break;
    case 'Claw':
      wf |= ModFlag.Claw | ModFlag.WeaponMelee;
      break;
    case 'Bow':
      wf |= ModFlag.Bow | ModFlag.WeaponRanged;
      break;
    case 'Wand':
      wf |= ModFlag.Wand | ModFlag.WeaponRanged;
      break;
    case 'Crossbow':
      wf |= ModFlag.Crossbow | ModFlag.WeaponRanged;
      break;
    case 'Spear':
      wf |= ModFlag.Spear | ModFlag.WeaponMelee;
      break;
    case 'Flail':
      wf |= ModFlag.Flail | ModFlag.WeaponMelee;
      break;
    case 'Trap':
      // Trap tools are ranged weapons; the skill supplies KeywordFlag.Trap.
      wf |= ModFlag.TrapTool | ModFlag.WeaponRanged;
      break;
    default:
      break;
  }
  return wf;
}

export function resolveGemLevelEntry(def: GemDefinition, level: number) {
  if (!def.levelScaling || level === 20) return undefined;
  if (def.levelScaling[level]) return def.levelScaling[level];
  // Interpolate smoothly between the nearest exported level breakpoints (including Lv.20 base)
  const keys = Object.keys(def.levelScaling)
    .map(Number)
    .concat([20])
    .sort((a, b) => a - b);
  let low = keys[0]!;
  let high = keys[keys.length - 1]!;
  for (const k of keys) {
    if (k <= level) low = k;
    if (k >= level) {
      high = k;
      break;
    }
  }
  const getEntry = (lv: number) =>
    lv === 20
      ? {
          baseDamage: def.baseDamage,
          attackDamageMultiplierPct: def.attackDamageMultiplierPct,
          damageEffectivenessPct: def.damageEffectivenessPct,
          manaCost: def.manaCost,
          stats: def.stats,
          compiledMods: def.compiledMods,
          skillData: def.skillData,
        }
      : def.levelScaling![lv];
  const lowE = getEntry(low);
  const highE = getEntry(high);
  if (!lowE || !highE || low === high) return lowE ?? highE;
  const t = (level - low) / (high - low);
  let baseDamage: Partial<Record<DamageType, [number, number]>> | undefined;
  if (lowE.baseDamage && highE.baseDamage) {
    baseDamage = {};
    for (const dt of DAMAGE_TYPES) {
      const a = lowE.baseDamage[dt];
      const b = highE.baseDamage[dt];
      if (a && b) {
        // Exponential interpolation closely tracks PoE's skill damage curve
        const mn = a[0] > 0 && b[0] > 0 ? a[0] * Math.pow(b[0] / a[0], t) : a[0] + (b[0] - a[0]) * t;
        const mx = a[1] > 0 && b[1] > 0 ? a[1] * Math.pow(b[1] / a[1], t) : a[1] + (b[1] - a[1]) * t;
        baseDamage[dt] = [Math.round(mn), Math.round(mx)];
      }
    }
  }
  return {
    baseDamage,
    attackDamageMultiplierPct:
      lowE.attackDamageMultiplierPct !== undefined && highE.attackDamageMultiplierPct !== undefined
        ? Math.round((lowE.attackDamageMultiplierPct + (highE.attackDamageMultiplierPct - lowE.attackDamageMultiplierPct) * t) * 10) / 10
        : lowE.attackDamageMultiplierPct,
    damageEffectivenessPct:
      lowE.damageEffectivenessPct !== undefined && highE.damageEffectivenessPct !== undefined
        ? Math.round((lowE.damageEffectivenessPct + (highE.damageEffectivenessPct - lowE.damageEffectivenessPct) * t) * 10) / 10
        : lowE.damageEffectivenessPct,
    manaCost:
      lowE.manaCost !== undefined && highE.manaCost !== undefined
        ? Math.round(lowE.manaCost + (highE.manaCost - lowE.manaCost) * t)
        : lowE.manaCost,
    stats: t < 0.5 ? lowE.stats : highE.stats,
    compiledMods: t < 0.5 ? lowE.compiledMods : highE.compiledMods,
    skillData: t < 0.5 ? lowE.skillData : highE.skillData,
  };
}

// Context records can be nested by actor or item slot. Keep the other actor
// fields when an aura supplies only part of a record. Copy even one-sided
// branches, replacing arrays as a whole. Some ModDB records are live proxies.
function mergeContextFields<T extends object>(dst: T, src: T): T {
  const merged = { ...dst, ...src };
  for (const key of Object.keys(merged) as (keyof T)[]) {
    const previous = dst[key];
    const next = src[key] === undefined ? previous : src[key];
    if (Array.isArray(next)) {
      merged[key] = structuredClone(next);
    } else if (next && typeof next === 'object') {
      merged[key] = mergeContextFields(previous && typeof previous === 'object' ? previous : next, next);
    } else {
      merged[key] = next;
    }
  }
  return merged;
}

export function mergeModDbInto(target: ModDB, source: ModDB): void {
  for (const [, list] of source.entriesByPrefix('')) {
    target.addMods(list);
  }
  target.setEvalContext(mergeContextFields(target.getEvalContext(), source.getEvalContext()));
}

// A label is only a compatibility fallback for producers without an identity.
export function matchesModSource(
  mod: { source: string; sourceId?: string }, id: string, legacyLabel: string,
): boolean {
  return mod.sourceId == null ? mod.source === legacyLabel : mod.sourceId === id;
}

export function isKalandrasTouch(item: Item, game: Build['game']): boolean {
  const reflects = [...item.implicits, ...item.explicits].some(raw =>
    raw.split(/\r?\n/).some(line => parseModLine(line.replace(/\{[^}]*\}/g, ''), 'Ring reflection', { game })
      .some(mod => mod.name === 'ReflectsOppositeRing' && mod.type === 'FLAG' && mod.value === true)),
  );
  if (reflects) return true;
  if (item.explicits.length > 0) return false;
  return item.name.trim().toLowerCase() === "kalandra's touch" ||
    item.name.includes('卡兰德之触') || item.name.includes('卡蘭德之觸') ||
    item.nameZh === '卡兰德之触' || item.nameZhTw === '卡蘭德之觸';
}

export function countFilledSockets(item: Item, game?: Build['game']): number {
  const precomputed = (item as { filledSocketCount?: number }).filledSocketCount;
  if (typeof precomputed === 'number' && Number.isFinite(precomputed)) {
    return Math.max(0, precomputed);
  }
  if (item.rawText) {
    const runeMatches = item.rawText.match(/^\s*Rune\s*[:：]\s*(?!None\b)\S+/gim);
    if (game === 'poe2') {
      return runeMatches ? runeMatches.length : 0;
    }
    if (runeMatches && runeMatches.length > 0) return runeMatches.length;
  }
  if (item.sockets) {
    const tokens = item.sockets.match(/[RGBWSA]/gi);
    if (tokens && tokens.length > 0) return tokens.length;
  }
  return 0;
}

/**
 * Expands PoE 2 "per Socket filled" modifiers (e.g. Morior Invictus Grand Regalia)
 * into concrete scaled stat lines using the item's filled socket count.
 */
export function expandPerSocketFilledMods(lines: readonly string[], filledSockets: number): string[] {
  if (filledSockets <= 0) return [...lines];
  const out: string[] = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    const mEle = line.match(/^\+(\d+)% to all Elemental Resistances per Socket filled$/i);
    if (mEle) {
      out.push(`+${Number(mEle[1]) * filledSockets}% to all Elemental Resistances`);
      continue;
    }
    const mSingleRes = line.match(/^\+(\d+)% to (Fire|Cold|Lightning|Chaos) Resistance per Socket filled$/i);
    if (mSingleRes) {
      out.push(`+${Number(mSingleRes[1]) * filledSockets}% to ${mSingleRes[2]} Resistance`);
      continue;
    }
    const mAllAttr = line.match(/^\+(\d+) to all Attributes per Socket filled$/i);
    if (mAllAttr) {
      out.push(`+${Number(mAllAttr[1]) * filledSockets} to all Attributes`);
      continue;
    }
    const mAttr = line.match(/^\+(\d+) to (Strength|Dexterity|Intelligence) per Socket filled$/i);
    if (mAttr) {
      out.push(`+${Number(mAttr[1]) * filledSockets} to ${mAttr[2]}`);
      continue;
    }
    const mLife = line.match(/^\+(\d+) to maximum Life per Socket filled$/i);
    if (mLife) {
      out.push(`+${Number(mLife[1]) * filledSockets} to maximum Life`);
      continue;
    }
    const mMana = line.match(/^\+(\d+) to maximum Mana per Socket filled$/i);
    if (mMana) {
      out.push(`+${Number(mMana[1]) * filledSockets} to maximum Mana`);
      continue;
    }
    const mEs = line.match(/^\+(\d+) to maximum Energy Shield per Socket filled$/i);
    if (mEs) {
      out.push(`+${Number(mEs[1]) * filledSockets} to maximum Energy Shield`);
      continue;
    }
    const mSpirit = line.match(/^\+(\d+) to Spirit per Socket filled$/i);
    if (mSpirit) {
      out.push(`+${Number(mSpirit[1]) * filledSockets} to Spirit`);
      continue;
    }
    const mIncLife = line.match(/^(\d+)% increased maximum Life per Socket filled$/i);
    if (mIncLife) {
      out.push(`${Number(mIncLife[1]) * filledSockets}% increased maximum Life`);
      continue;
    }
    const mIncMana = line.match(/^(\d+)% increased maximum Mana per Socket filled$/i);
    if (mIncMana) {
      out.push(`${Number(mIncMana[1]) * filledSockets}% increased maximum Mana`);
      continue;
    }
    const mGlobalDef = line.match(
      /^(\d+)% increased Global (Defences|Armour, Evasion and Energy Shield) per Socket filled$/i,
    );
    if (mGlobalDef) {
      out.push(`${Number(mGlobalDef[1]) * filledSockets}% increased Global ${mGlobalDef[2]}`);
      continue;
    }
    out.push(rawLine);
  }
  return out;
}

export function expandPerPlayerLevelMods(lines: readonly string[], level: number): string[] {
  if (level <= 0) return [...lines];
  return lines.map((rawLine) => {
    const m = normalizeStatLineToEn(rawLine.replace(/\{[^}]*\}/g, '').trim())
      .match(
        /^(?:Has )?\+(\d+(?:\.\d+)?) to (Armour|Evasion Rating|maximum Energy Shield|maximum Life|maximum Mana|maximum Runic Ward|Runic Ward) per (?:(\d+) player levels|(?:player )?level)$/i,
      );
    if (!m) return rawLine;
    const step = Number(m[3] ?? 1);
    if (step <= 0) return rawLine;
    return `+${Math.floor(Number(m[1]) * level / step)} to ${m[2]}`;
  });
}

const TEMPORAL_CHAINS_EFFECT_CAP = 75; // Upstream PoB1 Data.lua:241 & PoB2 Data.lua:244

/**
 * Shared Action Speed multiplier matching upstream PoB1 (`CalcPerform.lua:1157-1167`) &
 * PoB2 (`CalcPerform.lua:1021-1043`):
 * - Combines `ActionSpeed` with `TemporalChainsActionSpeed` (clamped at `-TemporalChainsEffectCap`).
 * - In PoE 2, `UnaffectedBySlows` / `ActionSpeedCannotBeReducedBelowBase` (Pathfinder Relentless
 *   Pursuit) sums ONLY positive `ActionSpeed` and `TemporalChainsActionSpeed` modifiers so reversed
 *   Chill still speeds up while negative slows are ignored.
 * - Respects `MinimumActionSpeed` (Kaom's Roots / Unstoppable = 100%, Trickster One Step Ahead = 105%)
 *   and `MaximumActionSpeedReduction` cap; allows `0` without injecting an artificial 1% floor.
 */
export function calcActionSpeedMod(
  db: ModDB,
  game: GameId,
  flags = 0,
  kwFlags = 0,
): number {
  const unaffectedBySlows =
    game === 'poe2' &&
    (db.flag('UnaffectedBySlows', flags, kwFlags) ||
      db.flag('ActionSpeedCannotBeReducedBelowBase', flags, kwFlags));
  const actionSpeedSum = unaffectedBySlows
    ? db.sumPositive('INC', 'ActionSpeed', flags, kwFlags)
    : db.sum('INC', 'ActionSpeed', flags, kwFlags);
  const tempChainsSum = unaffectedBySlows
    ? db.sumPositive('INC', 'TemporalChainsActionSpeed', flags, kwFlags)
    : db.sum('INC', 'TemporalChainsActionSpeed', flags, kwFlags);
  const minActionSpeedPct =
    db.max('MinimumActionSpeed', flags, kwFlags) ??
    (game === 'poe1' && db.flag('OneStepAhead', flags, kwFlags) ? 105 : 0);
  const maxActionSpeedReduction = db.max('MaximumActionSpeedReduction', flags, kwFlags);

  let actionSpeedMod =
    1 + (Math.max(-TEMPORAL_CHAINS_EFFECT_CAP, tempChainsSum) + actionSpeedSum) / 100;
  actionSpeedMod = Math.max(minActionSpeedPct / 100, actionSpeedMod);
  if (maxActionSpeedReduction !== null) {
    actionSpeedMod = Math.min((100 - maxActionSpeedReduction) / 100, actionSpeedMod);
  }
  return Math.max(0, actionSpeedMod);
}

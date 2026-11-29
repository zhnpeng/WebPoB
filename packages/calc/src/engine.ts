import { normalizeStatLineToEn, normalizeStatLineToPoe2En } from '@webpob/i18n';
import { poe1NearbyScorch, poe1SelectedMinionSkillTypes, resolvePoe1SelectedMinion } from './poe1MinionRuntime.js';
import {
  DAMAGE_TYPES,
  KeywordFlag,
  ModFlag,
  type Build,
  type CalcDefenceOutput,
  type CalcOffenceOutput,
  type CalcOutput,
  type DamageRange,
  type DamageType,
  type EquipmentSlotId,
  type GemDefinition,
  type GemInstance,
  type Item,
  type Mod,
  type NodePowerDelta,
  type PassiveNode,
  type StatBreakdownRow,
} from '@webpob/core';
import {
  findShortestPathToNode,
  getAscendancyStartNodeId,
  getBaseItemStats,
  getClassDef,
  getClusterNotable,
  getGemById,
  getPoe1SpectreProfile,
  getPoe2RunesData,
  getRuleset,
  getTimelessJewelData,
  getTimelessLutBuffer,
  getTreeForGame,
  removeNodeAndPruneDisconnected,
  resolveGemFromPobRef,
} from '@webpob/data';
import { ModDB } from './modDb.js';
import { applyMountainsTeachings, martialArtistOption, isMartialArtistSkill, hollowFocusTriggerRate, hollowResonanceTriggerRate, type HollowBellInput } from './martialArtistRuntime.js';
import { parseModLines } from './modParser.js';
import { resolveItemEffectiveStats, countPoe2EquipmentAugments } from './localItem.js';
import { parseSocketedGemBonuses, resolveGemBonuses } from './gemBonus.js';
import {
  applyPostLifeAscendancyMechanics,
  applyPreStatAscendancyMechanics,
  computeSmallPassiveEffectMultiplier,
  scaleSmallPassiveMods,
} from './ascendancyMods.js';
import {
  collectAllocatedAnointNodes,
  evaluateRadiusAndDistanceJewels,
  prunePoe2OrphanAllocations,
  resolveActiveSocketedJewels,
  scaleJewelModLines,
} from './jewelAndTreeSetup.js';
import {
  collectExtraSocketedEquipment,
  evaluateActiveFlasks,
  evaluatePoe2MagebloodLegacies,
  evaluateSpecialUniqueGearMechanics,
  scaleModLineByMultiplier,
  type SpecialUniqueGearResult,
} from './equipmentAndFlasks.js';
import {
  computeArchmageBonus,
  computePoe2BlasphemyCurseMultiplier,
  computeEffectiveEnemyResistance,
  computePoe2CritMultiplier,
  computeSkillSpecialDamage,
  getPoe2MonsterLife,
  resolveEffectiveChargesAndRage,
} from './offenceUpgrade.js';
import {
  applyPoolZeroingAndKeystoneRules,
  buildClusterSubgraphAdjacency,
  createTreeClusterNotableLookup,
  evaluateAllocatedClusterJewels,
  evaluateAurasAndWatchersEye,
} from './clusterAndReservation.js';
import {
  computeAuthenticAilmentAndSkillDots,
  computeMinionGroupOffence,
  resolvePoe2MinionProfile,
  hasConfiguredPoe2Companion,
  resolvePoe2OfferingSupportEffects,
  resolvePoe2PersistentMinionTypes,
  computeTriggeredSkillRate,
  injectCompiledGemMods,
  resolveCompatibleSupports,
  routeModsToActorBuses,
  splitModDBIntoActorBuses,
  type ActorModBuses,
  type MinionBaseProfile,
} from './skillActorRuntime.js';
import {
  collectSquireSupportsForMainHand,
  computeSkillInstanceCountMultiplier,
  evaluatePersistentBuffAndStanceSkills,
  evaluatePoe2AlternateQualityBuffs,
  getPoe1TotemBaseLife,
  getPoe1SpellTotemLevel,
  isPoe2MetaGemDefinition,
  resolveActiveSkillPartAndStats,
  resolveEffectiveWeaponSetForSkill,
  resolveEffectiveBuffGemLevel,
  resolvePoe2MetaGemGroup,
  resolvePoe1TotemLimit,
  getPoe2SecondaryGrantedEffect,
  getPoe2SkillWeaponTypes,
  POE2_HOLLOW_PALM_PHYSICAL,
  resolveWarcryBuffTiming,
} from './multiPartAndMetaRuntime.js';
import {
  applyPoolConversionsAndKeystones,
  evaluateIngenuityAndRingBonuses,
  evaluatePerSocketItemModifiers,
  evaluatePostPoolBuildEnablingUniques,
  evaluatePreStatBuildEnablingUniques,
  resolveActiveSkillsForUniqueMechanics,
  type PostPoolUniqueResult,
  type PreStatUniqueResult,
} from './uniqueMechanicsRuntime.js';
import {
  createBinaryDatasetTimelessLutLookup,
  evaluatePoe2UnbakedSocketedRunes,
  evaluateTattoosAndRunegrafts,
  evaluateTimelessJewels,
  resolvePoe2ItemLocalRuneLines,
} from './timelessAndTattooRuntime.js';

function getActiveEquippedItems(build: Build): Array<{ slot: EquipmentSlotId; item: Item }> {
  const result: Array<{ slot: EquipmentSlotId; item: Item }> = [];
  const ruleset = getRuleset(build.game);

  for (const slot of ruleset.equipmentSlots) {
    // Handle PoE 2 Weapon Set 1 vs Weapon Set 2 slots cleanly (PoB2 ItemsTab.lua:233-244).
    // Note: Weapon Set 2 with empty swap slots is intentionally Unarmed (e.g. Hollow Palm Technique).
    if (build.game === 'poe2') {
      if (build.activeWeaponSet === 1 && (slot === 'Weapon 1 Swap' || slot === 'Weapon 2 Swap')) {
        continue;
      }
      if (build.activeWeaponSet === 2 && (slot === 'Weapon 1' || slot === 'Weapon 2')) {
        // When Weapon Set 2 is explicitly active (e.g. useSecondWeaponSet="true" for Hollow Palm unarmed),
        // never leak Weapon Set 1 items into the active equipment set.
        continue;
      }
    }

    const itemId = build.equipped[slot];
    if (!itemId) continue;
    const item = build.items[itemId];
    if (item) {
      result.push({ slot, item });
    }
  }
  // Support Ring 3 (PoE 2 Ritualist Unfurled Finger / PoE 1 Phrecia) when equipped
  if (!ruleset.equipmentSlots.includes('Ring 3') && build.equipped['Ring 3']) {
    const r3 = build.items[build.equipped['Ring 3']];
    if (r3) {
      result.push({ slot: 'Ring 3', item: r3 });
    }
  }
  // Support PoE 1 3_30 Wickerman Viscera slots (`Head`, `Body`, `Arm`, `Leg`, CalcSetup.lua:821)
  if (build.game === 'poe1' && /3_30/.test(build.tree.treeVersion || '')) {
    const eqRec = build.equipped as Record<string, string | undefined>;
    for (const viscSlot of ['Head', 'Body', 'Arm', 'Leg'] as const) {
      const viscId = eqRec[viscSlot];
      if (!viscId) continue;
      const viscItem = build.items[viscId];
      if (viscItem) {
        result.push({ slot: viscSlot as EquipmentSlotId, item: viscItem });
      }
    }
  }
  return result;
}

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

/**
 * Returns true when a PoE 2 build can wield Two-Handed Axes, Maces, and Swords
 * in one hand (either via the Giant's Blood keystone or an equipped unique such
 * as The Bringer of Rain / 祭礼之雨).
 */
export function canWieldTwoHandedMartialInOneHand(
  build: Build,
  allocatedNodes?: PassiveNode[],
): boolean {
  if (build.game !== 'poe2') return false;
  const nodes = allocatedNodes ?? (() => {
    const tree = getTreeForGame(build.game, build.tree.treeVersion);
    const out: PassiveNode[] = [];
    const seen = new Set<number>();
    const activeSetNodes =
      build.activeWeaponSet === 2 ? build.tree.weaponSet2NodeIds : build.tree.weaponSet1NodeIds;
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

  for (const { slot, item } of getActiveEquippedItems(build)) {
    if (slot.startsWith('Flask ') || slot.startsWith('Charm ')) continue;
    if (isBringerOfRainItem(item)) return true;
    if ([...item.implicits, ...item.explicits].some((line) => TWO_HANDED_IN_ONE_HAND_MOD_RE.test(line))) {
      return true;
    }
  }
  return false;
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
  for (const { slot, item } of getActiveEquippedItems(build)) {
    if (slot === 'Body Armour' || slot.startsWith('Flask ') || slot.startsWith('Charm ')) continue;
    if (isBringerOfRainItem(item)) return true;
    if ([...item.implicits, ...item.explicits].some((line) => CANT_USE_BODY_ARMOUR_MOD_RE.test(line))) {
      return true;
    }
  }
  return false;
}

function getActiveWeapons(build: Build): { main?: Item; off?: Item } {
  if (build.game === 'poe2' && build.activeWeaponSet === 2) {
    const mId = build.equipped['Weapon 1 Swap'];
    const oId = build.equipped['Weapon 2 Swap'];
    return {
      main: mId ? build.items[mId] : undefined,
      off: oId ? build.items[oId] : undefined,
    };
  }
  const mId = build.equipped['Weapon 1'];
  const oId = build.equipped['Weapon 2'];
  return {
    main: mId ? build.items[mId] : undefined,
    off: oId ? build.items[oId] : undefined,
  };
}

function getLevelScalingFactor(gemLevel: number): number {
  // Smooth realistic scaling anchored at 1.0 for Level 20
  const clamped = Math.max(1, Math.min(30, gemLevel));
  return Math.pow(1.11, clamped - 20);
}

function injectChargeScaling(db: ModDB, chargeType: 'Power' | 'Frenzy' | 'Endurance', active: number): void {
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

function injectAttributeScaling(db: ModDB, str: number, dex: number, int: number): void {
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

/**
 * Pure TypeScript Path of Building calculation engine.
 * Supports both PoE 1 and PoE 2 via `GameRuleset`, with full stat breakdowns.
 */
export function calculateBuild(inputBuild: Build): CalcOutput {
  const initialMainGroup =
    inputBuild.skills.find((g) => g.id === inputBuild.mainSkillGroupId) ??
    inputBuild.skills.find((g) => g.enabled);
  let resolvedWeaponSet = resolveEffectiveWeaponSetForSkill(
    initialMainGroup,
    inputBuild.activeWeaponSet,
    inputBuild.game,
  );
  if (
    inputBuild.game === 'poe2' &&
    resolvedWeaponSet === inputBuild.activeWeaponSet &&
    initialMainGroup &&
    !initialMainGroup.slot &&
    (!initialMainGroup.weaponSets || initialMainGroup.weaponSets.length !== 1)
  ) {
    // In PoE 2, non-Shapeshift Spells (e.g. Volcano) auto-swap away from an Animal Talisman set if the alternate set holds a non-Talisman weapon
    const mainActiveDef = initialMainGroup.gems
      .filter((gm) => gm.enabled)
      .map((gm) => getGemById('poe2', gm.gemId))
      .find((d) => d && d.category === 'active' && !isPoe2MetaGemDefinition(d));
    const isHumanSpell =
      mainActiveDef &&
      (mainActiveDef.tags.includes('spell') || (mainActiveDef.skillTypes ?? []).some((t) => t.toLowerCase() === 'spell')) &&
      !(mainActiveDef.skillTypes ?? []).some((t) => /^(?:shapeshift|bear|wolf|wyvern)$/i.test(t));
    const isAttackMain = Boolean(mainActiveDef && (mainActiveDef.modFlags & ModFlag.Attack) !== 0);
    const reqTalisman = Boolean(
      mainActiveDef &&
        ((mainActiveDef.modFlags & ModFlag.Talisman) !== 0 ||
          (mainActiveDef.skillTypes ?? []).some((t) => /^(?:shapeshift|bear|wolf|wyvern)$/i.test(t))),
    );
    const reqQuarterstaff = Boolean(
      isAttackMain &&
        mainActiveDef &&
        (getPoe2SkillWeaponTypes(mainActiveDef)?.every((type) => type === 'Staff') ||
          (mainActiveDef.modFlags & (ModFlag.Quarterstaff | ModFlag.Staff)) !== 0 ||
          (mainActiveDef.skillTypes ?? []).some((t) => /^quarterstaff$/i.test(t))),
    );
    const reqMaceOnly = Boolean(
      isAttackMain &&
        mainActiveDef &&
        (mainActiveDef.modFlags & ModFlag.Mace) !== 0 &&
        (mainActiveDef.modFlags & (ModFlag.Sword | ModFlag.Axe | ModFlag.Quarterstaff | ModFlag.Staff | ModFlag.Bow | ModFlag.Crossbow)) === 0 &&
        !/shield/i.test(mainActiveDef.name.en),
    );
    const reqCrossbow = Boolean(
      isAttackMain &&
        mainActiveDef &&
        ((mainActiveDef.modFlags & ModFlag.Crossbow) !== 0 ||
          mainActiveDef.tags.includes('ammunition') ||
          (mainActiveDef.skillTypes ?? []).some((t) => /crossbow/i.test(t))),
    );
    const reqAmmo = Boolean(
      reqCrossbow &&
        mainActiveDef &&
        (mainActiveDef.tags.includes('ammunition') ||
          (mainActiveDef.skillTypes ?? []).some((t) => /crossbowammoskill/i.test(t))),
    );
    const reqBow = Boolean(isAttackMain && mainActiveDef && (mainActiveDef.modFlags & ModFlag.Bow) !== 0);
    const isSetWeaponCompatible = (setId: 1 | 2): boolean => {
      const w1Slot = setId === 2 ? 'Weapon 1 Swap' : 'Weapon 1';
      const w2Slot = setId === 2 ? 'Weapon 2 Swap' : 'Weapon 2';
      const w1 = inputBuild.equipped[w1Slot] ? inputBuild.items[inputBuild.equipped[w1Slot]!] : undefined;
      const w2 = inputBuild.equipped[w2Slot] ? inputBuild.items[inputBuild.equipped[w2Slot]!] : undefined;
      const bn = (w1?.baseName ?? '').toLowerCase();
      const wt = w1?.weaponStats?.weaponType;
      if (reqTalisman) return Boolean(w1 && /\btalisman\b/i.test(bn));
      if (reqQuarterstaff) {
        const unarmedHollowPalm = !w1 && !w2;
        return Boolean(
          unarmedHollowPalm ||
            wt === 'Quarterstaff' ||
            wt === 'Staff' ||
            /\bquarterstaff\b/i.test(bn),
        );
      }
      if (reqMaceOnly) {
        return Boolean(wt === 'Mace' || /\b(?:mace|maul|club|hammer|greathammer)\b/i.test(bn));
      }
      if (reqCrossbow) {
        if (!(wt === 'Crossbow' || /\bcrossbow\b/i.test(bn))) return false;
        if (reqAmmo && w1) {
          const cannotAmmo = [...w1.implicits, ...w1.explicits].some((l) =>
            /Cannot load or fire Ammunition/i.test(l),
          );
          if (cannotAmmo) return false;
        }
        return true;
      }
      if (reqBow) return Boolean(wt === 'Bow' || /\bbow\b/i.test(bn));
      return true;
    };
    if (isHumanSpell || reqTalisman || reqQuarterstaff || reqMaceOnly || reqCrossbow || reqBow) {
      const curSlot = resolvedWeaponSet === 2 ? 'Weapon 1 Swap' : 'Weapon 1';
      const altSet: 1 | 2 = resolvedWeaponSet === 2 ? 1 : 2;
      const altSlot = altSet === 2 ? 'Weapon 1 Swap' : 'Weapon 1';
      const curWep = inputBuild.equipped[curSlot] ? inputBuild.items[inputBuild.equipped[curSlot]!] : undefined;
      const altWep = inputBuild.equipped[altSlot] ? inputBuild.items[inputBuild.equipped[altSlot]!] : undefined;
      if (
        isHumanSpell &&
        curWep &&
        /\btalisman\b/i.test(curWep.baseName) &&
        altWep &&
        !/\btalisman\b/i.test(altWep.baseName)
      ) {
        resolvedWeaponSet = altSet;
      } else if (
        (reqTalisman || reqQuarterstaff || reqMaceOnly || reqCrossbow || reqBow) &&
        !isSetWeaponCompatible(resolvedWeaponSet) &&
        isSetWeaponCompatible(altSet)
      ) {
        return calculateBuildSingleWeaponSet({
          ...inputBuild,
          activeWeaponSet: altSet,
        });
      }
    }
  }
  if (resolvedWeaponSet !== inputBuild.activeWeaponSet) {
    const defOut = calculateBuildSingleWeaponSet(inputBuild);
    const offOut = calculateBuildSingleWeaponSet({
      ...inputBuild,
      activeWeaponSet: resolvedWeaponSet,
    });
    return {
      ...defOut,
      offence: offOut.offence,
    };
  }
  return calculateBuildSingleWeaponSet(inputBuild);
}

function calculateBuildSingleWeaponSet(build: Build): CalcOutput {
  const initialMainGroup =
    build.skills.find((g) => g.id === build.mainSkillGroupId) ??
    build.skills.find((g) => g.enabled);
  const isInitialMainUnarmedConcoction =
    build.game === 'poe2' &&
    Boolean(
      initialMainGroup?.gems.some((gm) => {
        if (!gm.enabled) return false;
        const gd = getGemById('poe2', gm.gemId);
        return Boolean(gd && gd.category === 'active' && /\bconcoction\b/i.test(gd.name.en));
      }),
    );
  const ruleset = getRuleset(build.game);
  const classDef = getClassDef(build.game, build.classId);
  const tree = getTreeForGame(build.game, build.tree.treeVersion);
  const db = new ModDB();
  const warnings: CalcOutput['warnings'] = [];
  const cfg = build.config;
  const poe2RunesDataset = build.game === 'poe2' ? getPoe2RunesData() : null;
  const refreshPoe2ItemRunesFromDataset = (item: Item): Item => {
    if (build.game !== 'poe2' || !poe2RunesDataset?.runes || !item.rawText || !/\{rune\}/i.test(item.rawText)) {
      return item;
    }
    const rawRuneMatches = [...item.rawText.matchAll(/^\s*Rune\s*[:：]\s*(.+?)\s*$/gim)]
      .map((m) => m[1]!.trim())
      .filter((r) => Boolean(r) && !/^none$/i.test(r));
    if (rawRuneMatches.length === 0) return item;
    const lowerDatasetKeys = new Set(Object.keys(poe2RunesDataset.runes).map((k) => k.trim().toLowerCase()));
    if (!rawRuneMatches.every((r) => lowerDatasetKeys.has(r.toLowerCase()))) {
      return item;
    }
    const staleRuneCounts = new Map<string, number>();
    for (const l of item.rawText.split(/\r?\n/)) {
      if (!/\{rune\}/i.test(l)) continue;
      const cleaned = l.replace(/\{[^}]*\}/g, '').trim().toLowerCase();
      if (!cleaned) continue;
      staleRuneCounts.set(cleaned, (staleRuneCounts.get(cleaned) ?? 0) + 1);
    }
    if (staleRuneCounts.size === 0) return item;
    const cleanedImplicits: string[] = [];
    for (const imp of item.implicits) {
      const key = imp.replace(/\{[^}]*\}/g, '').trim().toLowerCase();
      const rem = staleRuneCounts.get(key) ?? 0;
      if (rem > 0) {
        staleRuneCounts.set(key, rem - 1);
      } else {
        cleanedImplicits.push(imp);
      }
    }
    const cleanedRawText = item.rawText
      .split(/\r?\n/)
      .filter((l) => !/\{rune\}/i.test(l))
      .join('\n');
    return {
      ...item,
      implicits: cleanedImplicits,
      rawText: cleanedRawText,
      __poe2RunesRefreshed: true,
    } as Item;
  };
  const expandPoe2LocalRunes = (slot: string, rawInItem: Item): Item => {
    if (build.game !== 'poe2') return rawInItem;
    const item = refreshPoe2ItemRunesFromDataset(rawInItem);
    const localRuneLines = resolvePoe2ItemLocalRuneLines(slot, item, poe2RunesDataset);
    return localRuneLines.length > 0
      ? { ...item, implicits: [...localRuneLines, ...item.implicits] }
      : item;
  };

  // 1. Character base stats & level scaling
  db.setMultiplier('Level', build.level);
  db.addMod({ name: 'Str', type: 'BASE', value: classDef.baseStr, flags: 0, keywordFlags: 0, source: `Class: ${classDef.name.en}` });
  db.addMod({ name: 'Dex', type: 'BASE', value: classDef.baseDex, flags: 0, keywordFlags: 0, source: `Class: ${classDef.name.en}` });
  db.addMod({ name: 'Int', type: 'BASE', value: classDef.baseInt, flags: 0, keywordFlags: 0, source: `Class: ${classDef.name.en}` });

  db.addMod({
    name: 'Life',
    type: 'BASE',
    value: ruleset.baseLife + build.level * ruleset.lifePerLevel + ruleset.campaignLifeFlat,
    flags: 0,
    keywordFlags: 0,
    source: `Level ${build.level}`,
  });
  if (ruleset.campaignLifeIncPct > 0) {
    db.addMod({
      name: 'Life',
      type: 'INC',
      value: ruleset.campaignLifeIncPct,
      flags: 0,
      keywordFlags: 0,
      source: 'Campaign Quest Bonus',
    });
  }
  db.addMod({
    name: 'Mana',
    type: 'BASE',
    value: ruleset.baseMana + build.level * ruleset.manaPerLevel,
    flags: 0,
    keywordFlags: 0,
    source: `Level ${build.level}`,
  });
  if (ruleset.campaignManaIncPct > 0) {
    db.addMod({
      name: 'Mana',
      type: 'INC',
      value: ruleset.campaignManaIncPct,
      flags: 0,
      keywordFlags: 0,
      source: 'Campaign Quest Bonus',
    });
  }
  db.addMod({
    name: 'Evasion',
    type: 'BASE',
    value: ruleset.baseEvasion,
    flags: 0,
    keywordFlags: 0,
    source: 'Base',
  });
  db.addMod({
    name: 'Accuracy',
    type: 'BASE',
    value: Math.max(0, build.level - 1) * ruleset.accuracyPerLevel,
    flags: 0,
    keywordFlags: 0,
    source: `Level ${build.level}`,
  });
  if (ruleset.supportsSpirit) {
    db.addMod({
      name: 'Spirit',
      type: 'BASE',
      value: ruleset.baseSpirit,
      flags: 0,
      keywordFlags: 0,
      source: 'Campaign Base Spirit',
    });
  }

  // Endgame campaign resistance penalties
  if (build.game === 'poe2' && ruleset.endgameResistPenalty === -50) {
    // PoB 2 CalcSetup.lua: -60% Campaign Penalty + +10% per-element Act 1-3 Quest Bonus (net -50%)
    // Splitting them lets Smith of Kitava: Coal Stoker convert the +10% Fire quest bonus (+5% Cold/Lightning)
    db.addMod({ name: 'FireResist', type: 'BASE', value: -60, flags: 0, keywordFlags: 0, source: 'Campaign Penalty' });
    db.addMod({ name: 'ColdResist', type: 'BASE', value: -60, flags: 0, keywordFlags: 0, source: 'Campaign Penalty' });
    db.addMod({ name: 'LightningResist', type: 'BASE', value: -60, flags: 0, keywordFlags: 0, source: 'Campaign Penalty' });
    db.addMod({ name: 'FireResist', type: 'BASE', value: 10, flags: 0, keywordFlags: 0, source: 'Campaign Quest: Fire' });
    db.addMod({ name: 'ColdResist', type: 'BASE', value: 10, flags: 0, keywordFlags: 0, source: 'Campaign Quest: Cold' });
    db.addMod({ name: 'LightningResist', type: 'BASE', value: 10, flags: 0, keywordFlags: 0, source: 'Campaign Quest: Lightning' });
  } else {
    db.addMod({ name: 'FireResist', type: 'BASE', value: ruleset.endgameResistPenalty, flags: 0, keywordFlags: 0, source: 'Campaign Penalty' });
    db.addMod({ name: 'ColdResist', type: 'BASE', value: ruleset.endgameResistPenalty, flags: 0, keywordFlags: 0, source: 'Campaign Penalty' });
    db.addMod({ name: 'LightningResist', type: 'BASE', value: ruleset.endgameResistPenalty, flags: 0, keywordFlags: 0, source: 'Campaign Penalty' });
  }
  if (ruleset.endgameChaosResistPenalty !== 0) {
    db.addMod({ name: 'ChaosResist', type: 'BASE', value: ruleset.endgameChaosResistPenalty, flags: 0, keywordFlags: 0, source: 'Campaign Penalty' });
  }

  // Base max resists & crit multi
  db.addMod({ name: 'FireResistMax', type: 'BASE', value: ruleset.defaultMaxResist, flags: 0, keywordFlags: 0, source: 'Base' });
  db.addMod({ name: 'ColdResistMax', type: 'BASE', value: ruleset.defaultMaxResist, flags: 0, keywordFlags: 0, source: 'Base' });
  db.addMod({ name: 'LightningResistMax', type: 'BASE', value: ruleset.defaultMaxResist, flags: 0, keywordFlags: 0, source: 'Base' });
  db.addMod({ name: 'ChaosResistMax', type: 'BASE', value: ruleset.defaultMaxResist, flags: 0, keywordFlags: 0, source: 'Base' });
  db.addMod({ name: 'CritMultiplier', type: 'BASE', value: ruleset.baseCritMultiplier, flags: 0, keywordFlags: 0, source: 'Base' });
  db.addMod({ name: 'MovementSpeed', type: 'BASE', value: 100, flags: 0, keywordFlags: 0, source: 'Base' });

  // PoE 1 Bandit bonuses
  if (build.game === 'poe1' && build.bandit) {
    if (build.bandit === 'Alira') {
      db.addMods(parseModLines(['+15% to all Elemental Resistances'], 'Bandit: Alira'));
    } else if (build.bandit === 'Oak') {
      db.addMods(parseModLines(['+40 to maximum Life'], 'Bandit: Oak'));
    } else if (build.bandit === 'Kraityn') {
      db.addMods(parseModLines(['8% increased Movement Speed'], 'Bandit: Kraityn'));
    }
  }

  // 2. Passive Skill Tree (Shared + PoE 1 cluster subgraph IDs + PoE 2 active weapon set nodes + Anoints + Jewels + Radius/Tattoos)
  const activeTreeNodes = new Set<number>(build.tree.allocatedNodeIds);
  for (const cid of build.tree.clusterNodeIds ?? []) {
    activeTreeNodes.add(cid);
  }
  if (ruleset.supportsWeaponSetPassives) {
    const setNodes =
      build.activeWeaponSet === 2
        ? build.tree.weaponSet2NodeIds
        : build.tree.weaponSet1NodeIds;
    for (const id of setNodes) {
      activeTreeNodes.add(id);
    }
  }

  if (build.game === 'poe2' && Object.keys(tree.nodes).length > 50) {
    prunePoe2OrphanAllocations(build, tree, activeTreeNodes);
  }
  const anointNodes = collectAllocatedAnointNodes(build, tree, activeTreeNodes);
  const activeSocketedJewels = resolveActiveSocketedJewels(build, tree, activeTreeNodes);
  const allJewelItems = activeSocketedJewels.map((j) => j.jewel);
  const clusterEval =
    build.game === 'poe1'
      ? evaluateAllocatedClusterJewels(activeSocketedJewels, activeTreeNodes, createTreeClusterNotableLookup(tree.nodes, getClusterNotable, build.tree.treeVersion))
      : null;
  if (clusterEval) {
    const clusterNotables = new Set(clusterEval.entries.flatMap(entry => entry.grantedNotableNames)
      .map(name => name.trim().toLowerCase()));
    for (let index = anointNodes.length - 1; index >= 0; index--) {
      // A unique cluster's "Adds <Notable>" fallback and its allocated
      // expansion node describe one passive, so grant its stats once.
      if (clusterNotables.has(anointNodes[index]!.name.en.trim().toLowerCase())) anointNodes.splice(index, 1);
    }
  }

  // Build synthetic Cluster Jewel subgraph adjacency so Split Personality inside expansion sockets computes exact BFS distance
  const clusterAdjacency =
    clusterEval && clusterEval.entries.length > 0
      ? buildClusterSubgraphAdjacency(clusterEval.entries, activeTreeNodes)
      : new Map<number, number[]>();

  const classStartIdForRadius =
    tree.classStartNodeIds[build.classId] ?? build.tree.allocatedNodeIds[0] ?? 0;
  const scaledRadiusJewels = activeSocketedJewels.map(({ nodeId, jewel }) => {
    if (/split personality/i.test(jewel.name)) {
      return { nodeId, jewel };
    }
    let socketEffectPct = 0;
    const sockNode = tree.nodes[nodeId];
    if (sockNode) {
      for (const st of sockNode.stats ?? []) {
        const mSockEff = st.match(
          /^(\d+)% increased Effect of (?:bonuses gained from |the )?Socketed Jewel$/i,
        );
        if (mSockEff) socketEffectPct += Number(mSockEff[1]);
      }
    }
    const scaled = scaleJewelModLines(jewel, allJewelItems, build.game, socketEffectPct);
    if (
      scaled.scale.globalScale === 1 &&
      scaled.scale.prefixScale === 1 &&
      scaled.scale.suffixScale === 1
    ) {
      return { nodeId, jewel };
    }
    return {
      nodeId,
      jewel: {
        ...jewel,
        implicits: scaled.implicits,
        explicits: scaled.explicits,
      },
    };
  });
  const activeTreeNodesForRadius =
    anointNodes.length > 0
      ? new Set<number>([...activeTreeNodes, ...anointNodes.map((n) => n.id)])
      : activeTreeNodes;
  const radiusJewelEval = evaluateRadiusAndDistanceJewels(
    scaledRadiusJewels,
    tree,
    activeTreeNodesForRadius,
    classStartIdForRadius,
    clusterAdjacency.size > 0 ? clusterAdjacency : undefined,
    build.tree.nodeOverrides,
  );
  const timelessDataset = getTimelessJewelData(build.game);
  const timelessLutLookup = createBinaryDatasetTimelessLutLookup(
    timelessDataset,
    getTimelessLutBuffer,
  );
  const timelessEval = evaluateTimelessJewels(activeSocketedJewels, tree,
    build.game === 'poe1' ? activeTreeNodesForRadius : activeTreeNodes, {
    game: build.game,
    lutLookup: timelessLutLookup,
    useOfficialSmallNodeRules: Boolean(timelessDataset),
  });
  const tattooEval = evaluateTattoosAndRunegrafts(build, tree, activeTreeNodes, {
    socketedJewels: activeSocketedJewels,
    skipNativelyParsedRunegraftStats: true,
  });

  const allAllocatedNodeDefs = [
    ...[...activeTreeNodes]
      .filter(
        (id) =>
          !radiusJewelEval.suppressedNodeIds.has(id) && !timelessEval.suppressedNodeIds.has(id),
      )
      .map((id) => tree.nodes[id])
      .filter((n): n is NonNullable<typeof n> => Boolean(n)),
    ...anointNodes.filter((node) => build.game !== 'poe1' || !timelessEval.suppressedNodeIds.has(node.id)),
  ];
  const smallPassiveMult = computeSmallPassiveEffectMultiplier(allAllocatedNodeDefs);

  const attrOverrides = build.tree.attributeOverrides ?? {};
  const nodeOverrides = build.tree.nodeOverrides ?? {};
  const resolvePoe2ClassOption = (node: { classOptions?: Record<string, { name: string; stats: string[] }> }) => {
    if (build.game !== 'poe2' || !node.classOptions) return undefined;
    return (
      (build.ascendancyId ? node.classOptions[build.ascendancyId] : undefined) ??
      (build.classId ? node.classOptions[build.classId] : undefined)
    );
  };
  for (const nodeId of activeTreeNodes) {
    if (radiusJewelEval.suppressedNodeIds.has(nodeId) || timelessEval.suppressedNodeIds.has(nodeId)) {
      continue;
    }
    const node = tree.nodes[nodeId];
    if (!node) continue;
    const tattooOverride = nodeOverrides[nodeId];
    const poe2ClassOpt = !tattooOverride ? resolvePoe2ClassOption(node) : undefined;
    const rawNodeStats = tattooOverride
      ? tattooOverride.stats
      : poe2ClassOpt
        ? poe2ClassOpt.stats
        : node.stats;
    const chosenAttr = attrOverrides[nodeId];
    const rawEffectiveStats = chosenAttr
      ? rawNodeStats.map((line) => {
          const m = line.match(/^\+(\d+) to any Attribute$/i);
          if (!m) return line;
          const attrName =
            chosenAttr === 'str' ? 'Strength' : chosenAttr === 'dex' ? 'Dexterity' : 'Intelligence';
          return `+${m[1]} to ${attrName}`;
        })
      : rawNodeStats;
    const splitEffectiveStats = rawEffectiveStats.flatMap((line) =>
      line
        .replace(/\r?\n(?=[a-z])/g, ' ')
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean),
    );
    const effectiveStats =
      build.game === 'poe2' &&
      splitEffectiveStats.length >= 2 &&
      /^(?:Storm and Plant|Plant and Storm) Spells(?:\s+you cast yourself)?:$/i.test(splitEffectiveStats[0]!)
        ? splitEffectiveStats.slice(1).map((sub) => `${splitEffectiveStats[0]} ${sub}`)
        : splitEffectiveStats;
    // Supply game context only for the changed speed/burning rules, preserving
    // legacy passive parsing for unrelated game-exclusive phrasing.
    const gameAwareStats = effectiveStats.filter((line) => /^\d+% (?:increased|more|less) (?:Attack and Cast Speed|Burning Damage|Effect of your Mark Skills)$/i.test(normalizeStatLineToEn(line)));
    const nodeSource = `Tree: ${tattooOverride?.name ?? node.name.en}`;
    const parsedNodeMods = [
      ...parseModLines(effectiveStats.filter((line) => !gameAwareStats.includes(line)), nodeSource),
      ...parseModLines(gameAwareStats, nodeSource, { game: build.game }),
    ];
    if (
      build.game === 'poe1' &&
      node.kind === 'keystone' &&
      (tattooOverride?.name ?? node.name.en).trim().toLowerCase() === 'elemental overload' &&
      !parsedNodeMods.some((m) => m.name === 'ElementalOverload')
    ) {
      db.addMod({
        name: 'ElementalOverload',
        type: 'FLAG',
        value: true,
        flags: 0,
        keywordFlags: 0,
        source: `Tree: ${tattooOverride?.name ?? node.name.en}`,
      });
    }
    const isAttributeTravelSmall =
      node.kind === 'small' &&
      !node.ascendancyId &&
      effectiveStats.length === 1 &&
      /^\+\d+\s+to\s+(?:Strength|Dexterity|Intelligence|any Attribute)$/i.test(effectiveStats[0]!.trim());
    // PoE 2 Titan Hulking Form scales attribute travel nodes too (+5 -> +7, +8 -> +12)
    const isRegularSmall =
      node.kind === 'small' && !node.ascendancyId && (build.game === 'poe2' || !isAttributeTravelSmall);
    db.addMods(
      isRegularSmall && smallPassiveMult !== 1
        ? scaleSmallPassiveMods(parsedNodeMods, smallPassiveMult)
        : parsedNodeMods,
    );
    if (build.game === 'poe1') {
      const nodeSrc = `Tree: ${tattooOverride?.name ?? node.name.en}`;
      for (const st of effectiveStats) {
        const cleanSt = st.replace(/\s+/g, ' ').trim();
        const mMinAs = cleanSt.match(/^Your Action Speed is at least (\d+)% of base value$/i);
        if (mMinAs) {
          db.addMod({ name: 'MinimumActionSpeed', type: 'MAX', value: Number(mMinAs[1]), flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        if (/^Energy Shield Leech effects(?: from Attacks)? are not removed (?:when Energy Shield is Filled|at Full Energy Shield)$/i.test(cleanSt)) {
          db.addMod({ name: 'CanLeechEnergyShieldOnFullEnergyShield', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        // Champion: Master of Metal (`Impales you inflict last 1 additional Hit`, `6 to 12 added Physical Damage for each Impale on Enemy`)
        const mImpLast = cleanSt.match(/^Impales you inflict last (\d+) additional Hits?$/i);
        if (mImpLast && !parsedNodeMods.some((m) => m.name === 'ImpaleStacksMax')) {
          db.addMod({ name: 'ImpaleStacksMax', type: 'BASE', value: Number(mImpLast[1]), flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        const mImpPhys = cleanSt.match(
          /^(?:You and nearby Allies )?deal (\d+) to (\d+) added Physical Damage for each Impale on Enemy$/i,
        );
        if (mImpPhys) {
          db.addMod({ name: 'MasterOfMetalPhysMinPerImpale', type: 'BASE', value: Number(mImpPhys[1]), flags: 0, keywordFlags: 0, source: nodeSrc });
          db.addMod({ name: 'MasterOfMetalPhysMaxPerImpale', type: 'BASE', value: Number(mImpPhys[2]), flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        // Champion: Unstoppable Hero (`3% more Armour and Evasion Rating per Fortification above 20`, `3% increased Attack Speed per Fortification above 20`)
        const mFortDef = cleanSt.match(/^(\d+)% more Armour and Evasion Rating per Fortification above (\d+)$/i);
        if (mFortDef) {
          db.addMod({ name: 'MoreArmourEvasionPerFortAbove', type: 'BASE', value: Number(mFortDef[1]), flags: 0, keywordFlags: 0, source: nodeSrc });
          db.addMod({ name: 'FortAboveThreshold', type: 'MAX', value: Number(mFortDef[2]), flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        const mFortAs = cleanSt.match(/^(\d+)% increased Attack Speed per Fortification above (\d+)$/i);
        if (mFortAs) {
          db.addMod({ name: 'AttackSpeedPerFortAbove', type: 'BASE', value: Number(mFortAs[1]), flags: 0, keywordFlags: 0, source: nodeSrc });
          db.addMod({ name: 'FortAboveThreshold', type: 'MAX', value: Number(mFortAs[2]), flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        // Assassin: Ambush and Assassinate / Knife in the Back (`Critical Strikes have Culling Strike`)
        if (/^Critical Strikes have Culling Strike$/i.test(cleanSt) && !parsedNodeMods.some((m) => m.name === 'CritCullingStrike' || m.name === 'CritCanCull')) {
          db.addMod({ name: 'CritCullingStrike', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        // Elementalist: Mastermind of Discord (`Exposure you inflict applies an extra -25% to the affected Resistance`)
        const mMastermindExp = cleanSt.match(/^Exposure you inflict applies an extra -(\d+)% to the affected Resistance$/i);
        if (mMastermindExp && !parsedNodeMods.some((m) => m.name === 'ExtraExposure')) {
          db.addMod({ name: 'ExtraExposure', type: 'BASE', value: Number(mMastermindExp[1]), flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        // Assassin: Noxious Strike (`5% increased Poison Duration for each Poison you have inflicted Recently`)
        const mNoxDur = cleanSt.match(/^(\d+)% increased Poison Duration for each Poison you have inflicted Recently$/i);
        if (mNoxDur) {
          db.addMod({ name: 'PoisonDurationPerRecentPoison', type: 'BASE', value: Number(mNoxDur[1]), flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        // Mark the Prey (`Marked Enemy takes 10% increased Damage`)
        const mMarkPrey = cleanSt.match(/^Marked Enemy takes (\d+)% increased Damage$/i);
        if (mMarkPrey && !parsedNodeMods.some((m) => m.name === 'EnemyDamageTaken' || m.name === 'DamageTaken')) {
          db.addMod({ name: 'MarkedEnemyDamageTaken', type: 'BASE', value: Number(mMarkPrey[1]), flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        // Runegraft of Stability: "Your Lucky or Unlucky effects are instead Unexciting" (`CalcOffence.lua:3157-3160`, `3516-3519`)
        if (/^Your Lucky or Unlucky effects are instead Unexciting$/i.test(cleanSt)) {
          db.addMod({ name: 'Unexciting', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        // PoE 1 Dual Wield Mastery & Consecrated Ground Accuracy (`CalcSetup.lua:648`, `CalcPerform.lua:823`)
        if (/^Inherent Attack Speed bonus from Dual Wielding is Doubled/i.test(cleanSt)) {
          db.addMod({ name: 'DoubledInherentDualWieldingSpeed', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        const mConsAcc = cleanSt.match(/^Consecrated Ground you create grants (\d+)% increased Accuracy Rating/i);
        if (mConsAcc) {
          db.addMod({ name: 'ConsecratedGroundAlsoAccuracy', type: 'INC', value: Number(mConsAcc[1]), flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
      }
    } else if (build.game === 'poe2') {
      const nodeSrc = `Tree: ${tattooOverride?.name ?? node.name.en}`;
      for (const st of effectiveStats) {
        const cleanSt = st.trim();
        // PoE 2 Stormweaver Scouring Winds & Exposure extra penetration notables
        const mExtraAllExp = cleanSt.match(
          /^Exposure you inflict lowers the affected Resistance by an additional (\d+)%$/i,
        );
        if (mExtraAllExp) {
          db.addMod({ name: 'ExtraExposure', type: 'BASE', value: Number(mExtraAllExp[1]), flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        const mExtraElExp = cleanSt.match(
          /^(Fire|Cold|Lightning) Exposure you inflict lowers Total \1 Resistance by an extra (\d+)%$/i,
        );
        if (mExtraElExp) {
          const elCap = mExtraElExp[1]!.charAt(0).toUpperCase() + mExtraElExp[1]!.slice(1).toLowerCase();
          db.addMod({ name: `Extra${elCap}Exposure`, type: 'BASE', value: Number(mExtraElExp[2]), flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        const mCurseMag = cleanSt.match(/^(\d+)% increased (?:Magnitude of Curses you inflict|Curse Magnitudes?)$/i);
        if (mCurseMag && !parsedNodeMods.some((m) => m.name === 'CurseEffect')) {
          db.addMod({ name: 'CurseEffect', type: 'INC', value: Number(mCurseMag[1]), flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        const mShockMag = cleanSt.match(/^(\d+)% increased (?:Magnitude of Shock you inflict|Shock Magnitudes?)$/i);
        if (mShockMag && !parsedNodeMods.some((m) => m.name === 'ShockEffect' || m.name === 'ShockMagnitude' || m.name === 'EnemyShockMagnitude')) {
          db.addMod({ name: 'ShockEffect', type: 'INC', value: Number(mShockMag[1]), flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        const mWitherMag = cleanSt.match(/^(\d+)% increased (?:Withered Magnitudes?|Magnitude of Withered you inflict)$/i);
        if (mWitherMag && !parsedNodeMods.some((m) => m.name === 'WitherEffect')) {
          db.addMod({ name: 'WitherEffect', type: 'INC', value: Number(mWitherMag[1]), flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        const mLuckyEl = cleanSt.match(/^(\d+)% chance for (Lightning|Fire|Cold|Physical|Chaos) Damage with Hits to be Lucky$/i);
        if (mLuckyEl && !parsedNodeMods.some((m) => /LuckyHits/i.test(m.name))) {
          const elCap = mLuckyEl[2]!.charAt(0).toUpperCase() + mLuckyEl[2]!.slice(1).toLowerCase();
          db.addMod({ name: `${elCap}LuckyHitsChance`, type: 'BASE', value: Number(mLuckyEl[1]), flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        const mSpellCritDmg = cleanSt.match(/^(\d+)% increased Critical Spell Damage Bonus$/i);
        if (mSpellCritDmg && !parsedNodeMods.some((m) => m.name === 'CritDamageBonusInc' || m.name === 'CritMultiplier')) {
          db.addMod({ name: 'CritDamageBonusInc', type: 'INC', value: Number(mSpellCritDmg[1]), flags: ModFlag.Spell, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        // PoE 2 Guardian of the Wilds / Random Element extra damage (`Gain 5% of Damage as Extra Damage of a random Element`)
        const mRandEle = cleanSt.match(/^Gain (\d+)% of Damage as Extra Damage of a random Element$/i);
        if (mRandEle && !parsedNodeMods.some((m) => m.name === 'DamageGainAsFire' || m.name === 'DamageGainAsCold' || m.name === 'DamageGainAsLightning')) {
          const third = Number(mRandEle[1]) / 3;
          for (const el of ['Fire', 'Cold', 'Lightning'] as const) {
            db.addMod({ name: `DamageGainAs${el}`, type: 'BASE', value: third, flags: 0, keywordFlags: 0, source: nodeSrc });
          }
          continue;
        }
        // PoE 2 Inspiring Ally: "Increases and Reductions to Companion Damage also apply to you"
        // (Note: `Companions deal X% increased Damage` & `while your Companion is in your Presence` are already parsed by modParserPoe2)
        if (/^Increases and Reductions to Companion Damage also apply to you$/i.test(cleanSt)) {
          db.addMod({ name: 'CompanionDamageAppliesToPlayer', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        // PoE 2 Warbringer Greatwolf's Howl: "Ignore Warcry Cooldowns"
        if (/^Ignore Warcry Cooldowns$/i.test(cleanSt)) {
          db.addMod({ name: 'WarcryNoCooldown', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        // PoE 2 Dynamism: "X% increased Damage if you've Triggered a Skill Recently"
        const mTrigRec = cleanSt.match(/^(\d+)% increased Damage if you've Triggered a Skill Recently$/i);
        if (mTrigRec && !parsedNodeMods.some((m) => m.name === 'Damage' && m.tags?.some((t) => t.type === 'Condition' && t.var === 'TriggeredSkillRecently'))) {
          db.addMod({
            name: 'Damage',
            type: 'INC',
            value: Number(mTrigRec[1]),
            flags: 0,
            keywordFlags: 0,
            source: nodeSrc,
            tags: [{ type: 'Condition', var: 'TriggeredSkillRecently' }],
          });
          continue;
        }
      }
    }
  }

  // Allocated Anoint / Megalomaniac / Forbidden Flame+Flesh Notables
  for (const anointNode of anointNodes) {
    if (build.game === 'poe1' && timelessEval.suppressedNodeIds.has(anointNode.id)) continue;
    db.addMods(parseModLines(anointNode.stats, `Anoint: ${anointNode.name.en}`));
  }

  // Mastery effects chosen on PoE 1 mastery nodes
  for (const [nodeIdStr, statText] of Object.entries(build.tree.masteryEffects ?? {})) {
    if (!statText) continue;
    // Runegrafts replace the node's chosen mastery; its original effect no
    // longer applies alongside the replacement stats parsed above.
    if (build.game === 'poe1' && build.tree.nodeOverrides?.[Number(nodeIdStr)]) continue;
    const node = tree.nodes[Number(nodeIdStr)];
    const label = node ? node.name.en : `Mastery ${nodeIdStr}`;
    const masterySrc = `Mastery: ${label}`;
    // Historical imports can resolve mastery ids through the latest data when
    // their exact tree is unavailable. This mastery was nerfed in PoE 1 3.26.
    const importedTreeVersion = build.tree.treeVersion?.match(/^3[_.](\d+)/);
    const effectiveMasteryText = build.game === 'poe1' && importedTreeVersion && Number(importedTreeVersion[1]) <= 25
      ? statText.replace(/^Hits have 15% chance to treat Enemy Monster Elemental Resistance values as inverted$/m,
          'Hits have 25% chance to treat Enemy Monster Elemental Resistance values as inverted')
      : statText;
    const masteryLines = effectiveMasteryText.replace(/,\s*\r?\n\s*/g, ', ').split('\n');
    const passthroughMasteryLines: string[] = [];
    for (const ml of masteryLines) {
      const cleanMl = ml.trim();
      if (build.game === 'poe1') {
        const mNbCrit = cleanMl.match(
          /^Elusive also grants \+(\d+)% to Critical Strike Multiplier for Skills Supported by Nightblade$/i,
        );
        if (mNbCrit) {
          db.addMod({ name: 'NightbladeElusiveCritMultiplier', type: 'BASE', value: Number(mNbCrit[1]), flags: 0, keywordFlags: 0, source: masterySrc });
          continue;
        }
        const mNbEff = cleanMl.match(
          /^Skills Supported by Nightblade have (\d+)% increased Effect of Elusive$/i,
        );
        if (mNbEff) {
          db.addMod({ name: 'NightbladeSupportedElusiveEffect', type: 'INC', value: Number(mNbEff[1]), flags: 0, keywordFlags: 0, source: masterySrc });
          continue;
        }
        const mExpMin = cleanMl.match(
          /^Exposure you inflict applies at least -(\d+)% to the affected Resistance$/i,
        );
        if (mExpMin) {
          // Emit ExposureMin OVERRIDE directly (do NOT pass to parseModLines, which misparses this as ExtraExposure +18!)
          db.addMod({ name: 'ExposureMin', type: 'OVERRIDE', value: -Number(mExpMin[1]), flags: 0, keywordFlags: 0, source: masterySrc });
          continue;
        }
        // Wand Mastery: "Wand Attacks fire an additional Projectile"
        if (/^Wand Attacks fire an additional Projectile$/i.test(cleanMl)) {
          db.addMod({ name: 'ProjectileCount', type: 'BASE', value: 1, flags: ModFlag.Wand, keywordFlags: 0, source: masterySrc });
          continue;
        }
        // Shield Mastery: "+1% to Critical Strike Multiplier per 10 Maximum Energy Shield on Shield"
        const mShieldEsCrit = cleanMl.match(
          /^\+(\d+)% to Critical Strike Multiplier per (\d+) Maximum Energy Shield on Shield$/i,
        );
        if (mShieldEsCrit) {
          db.addMod({
            name: 'CritMultiplier',
            type: 'BASE',
            value: Number(mShieldEsCrit[1]),
            flags: 0,
            keywordFlags: 0,
            source: masterySrc,
            tags: [{ type: 'PerStat', stat: 'EnergyShieldOnWeapon 2', div: Number(mShieldEsCrit[2]) }],
          });
          continue;
        }
        // Energy Shield Mastery: "100% increased Energy Shield from Equipped Helmet"
        const mHelmEs = cleanMl.match(/^(\d+)% increased Energy Shield from Equipped Helmet$/i);
        if (mHelmEs) {
          db.addMod({ name: 'EnergyShieldFromHelmet', type: 'INC', value: Number(mHelmEs[1]), flags: 0, keywordFlags: 0, source: masterySrc });
          continue;
        }
        // Critical Mastery: "+3 to Level of all Critical Support Gems"
        const mCritSupLv = cleanMl.match(/^\+(\d+) to Level of all Critical Support Gems$/i);
        if (mCritSupLv) {
          db.addMod({ name: 'GemLevelSup:critical', type: 'BASE', value: Number(mCritSupLv[1]), flags: 0, keywordFlags: 0, source: masterySrc });
          continue;
        }
        // Critical Mastery: "+25% to Critical Strike Multiplier against Unique Enemies"
        const mUniqCrit = cleanMl.match(/^\+(\d+)% to Critical Strike Multiplier against Unique Enemies$/i);
        if (mUniqCrit) {
          db.addMod({
            name: 'CritMultiplier',
            type: 'BASE',
            value: Number(mUniqCrit[1]),
            flags: 0,
            keywordFlags: 0,
            source: masterySrc,
            tags: [{ type: 'Condition', var: 'EnemyRareOrUnique' }],
          });
          continue;
        }
        // Mine Mastery: "Each Mine applies 2% increased Damage taken to Enemies near it, up to 10%"
        const mMineTaken = cleanMl.match(
          /^Each Mine applies (\d+)% increased Damage taken to Enemies near it, up to (\d+)%$/i,
        );
        if (mMineTaken) {
          db.addMod({ name: 'MineNearbyEnemyDmgTakenCap', type: 'BASE', value: Number(mMineTaken[2]), flags: 0, keywordFlags: 0, source: masterySrc });
          continue;
        }
        // Stun/Mace Mastery: "Hits that Stun Enemies have Culling Strike"
        if (/^Hits that Stun Enemies have Culling Strike$/i.test(cleanMl)) {
          db.addMod({
            name: 'CullingStrike',
            type: 'FLAG',
            value: true,
            flags: 0,
            keywordFlags: 0,
            source: masterySrc,
            tags: [{ type: 'Condition', var: 'HitsAlwaysStun' }],
          });
          continue;
        }
        // Physical Mastery: "10% more Maximum Physical Attack Damage"
        const mMoreMaxPhys = cleanMl.match(/^(\d+)% more Maximum (Physical|Fire|Cold|Lightning|Chaos|Elemental) Attack Damage$/i);
        if (mMoreMaxPhys) {
          const dtCap = mMoreMaxPhys[2]!.charAt(0).toUpperCase() + mMoreMaxPhys[2]!.slice(1).toLowerCase();
          db.addMod({
            name: `${dtCap}MaxDamage`,
            type: 'MORE',
            value: Number(mMoreMaxPhys[1]),
            flags: ModFlag.Attack,
            keywordFlags: 0,
            source: masterySrc,
          });
          continue;
        }
        // Caster Mastery: "6% increased Cast Speed for each different Non-Instant Spell you've Cast Recently"
        const mNonInstCast = cleanMl.match(
          /^(\d+)% increased Cast Speed for each different Non-Instant Spell you've Cast Recently$/i,
        );
        if (mNonInstCast) {
          db.addMod({
            name: 'Speed',
            type: 'INC',
            value: Number(mNonInstCast[1]),
            flags: ModFlag.Cast,
            keywordFlags: 0,
            source: masterySrc,
            tags: [{ type: 'Multiplier', var: 'NonInstantSpellCastRecently' }],
          });
          continue;
        }
        // Chaos Mastery: "Deal 10% more Chaos Damage to enemies which have Energy Shield"
        const mVsEs = cleanMl.match(
          /^Deal (\d+)% more (Chaos|Physical|Fire|Cold|Lightning|Elemental) Damage to enemies which have Energy Shield$/i,
        );
        if (mVsEs) {
          const dtCap = mVsEs[2]!.charAt(0).toUpperCase() + mVsEs[2]!.slice(1).toLowerCase();
          db.addMod({
            name: `${dtCap}Damage`,
            type: 'MORE',
            value: Number(mVsEs[1]),
            flags: 0,
            keywordFlags: 0,
            source: masterySrc,
            tags: [{ type: 'Condition', var: 'EnemyHaveEnergyShield' }],
          });
          continue;
        }
      }
      passthroughMasteryLines.push(ml);
    }
    if (passthroughMasteryLines.length > 0) {
      db.addMods(parseModLines(passthroughMasteryLines, masterySrc));
    }
  }

  // Socketed Passive Tree Jewels (Exact PoE 1 >=65536 Cluster Subgraphs, Standard, Voices, The Adorned & Prefix/Suffix scaled)
  if (clusterEval && clusterEval.mods.length > 0) {
    db.addMods(clusterEval.mods);
  }
  const evaluatedClusterSocketIds = new Set<number>(
    clusterEval ? clusterEval.entries.map((e) => e.nodeId) : [],
  );
  for (const { nodeId, jewel } of activeSocketedJewels) {
    const src = `Jewel (${nodeId}): ${jewel.name}`;
    let socketEffectPct = 0;
    const sockNode = tree.nodes[nodeId];
    if (sockNode) {
      for (const st of sockNode.stats ?? []) {
        const mSockEff = st.match(
          /^(\d+)% increased Effect of (?:bonuses gained from |the )?Socketed Jewel$/i,
        );
        if (mSockEff) socketEffectPct += Number(mSockEff[1]);
      }
    }
    const scaled = scaleJewelModLines(jewel, allJewelItems, build.game, socketEffectPct);
    const isGrandSpectrumLine = (l: string): boolean =>
      build.game === 'poe2' && /\bper\s+(?:socketed\s+)?Grand\s+Spectrum$/i.test(l.replace(/\{[^}]*\}/g, '').trim());
    const jewelImpsForParse = scaled.implicits.filter((l) => !isGrandSpectrumLine(l));
    const jewelExpsForParse = scaled.explicits.filter((l) => !isGrandSpectrumLine(l));
    const parsedJewelImps = parseModLines(jewelImpsForParse, `${src} [Implicit]`, { game: build.game });
    const parsedJewelExps = !evaluatedClusterSocketIds.has(nodeId) ? parseModLines(jewelExpsForParse, src, { game: build.game }) : [];
    db.addMods(parsedJewelImps);
    if (parsedJewelExps.length > 0) {
      db.addMods(parsedJewelExps);
    }
    if (build.game === 'poe1' && !evaluatedClusterSocketIds.has(nodeId)) {
      const parsedJewelAll = [...parsedJewelImps, ...parsedJewelExps];
      for (const rawLine of [...jewel.implicits, ...jewel.explicits]) {
        const cleanLine = rawLine.replace(/\{[^}]*\}/g, '').trim();
        const mLuckyJewel = cleanLine.match(
          /^(Lightning|Fire|Cold|Physical|Chaos)?\s*Damage with Hits is Lucky(?:\s+if\s+(.+))?$/i,
        );
        if (mLuckyJewel && !parsedJewelAll.some((m) => /LuckyHits/i.test(m.name))) {
          const condText = mLuckyJewel[2]?.trim() ?? '';
          const condActive =
            !condText ||
            /\{mutated\}/i.test(rawLine) ||
            (/blocked.*recently/i.test(condText) && Boolean(cfg.rawInputs?.conditionBlockedSpellRecently || cfg.rawInputs?.conditionBlockedRecently));
          if (condActive) {
            if (mLuckyJewel[1]) {
              const elCap = mLuckyJewel[1].charAt(0).toUpperCase() + mLuckyJewel[1].slice(1).toLowerCase();
              db.addMod({ name: `${elCap}LuckyHitsChance`, type: 'BASE', value: 100, flags: 0, keywordFlags: 0, source: src });
            } else {
              db.addMod({ name: 'LuckyHits', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: src });
            }
          }
        }
      }
    }
  }

  // Radius & Distance Jewel synthetic grants (Time-Lost, Against the Darkness, Light of Meaning, Might of the Meek, Split Personality, Attr Conversion)
  for (const entry of radiusJewelEval.addedStatLines) {
    db.addMods(parseModLines(entry.lines, entry.source));
  }
  if (radiusJewelEval.addedMods.length > 0) {
    db.addMods(radiusJewelEval.addedMods);
  }
  // Timeless Jewel synthetic grants & Conqueror Keystones + Tattoos & Runegrafts
  for (const entry of timelessEval.addedStatLines) {
    db.addMods(parseModLines(entry.lines, entry.source));
  }
  if (timelessEval.addedMods.length > 0) {
    db.addMods(timelessEval.addedMods);
  }
  for (const entry of tattooEval.addedStatLines) {
    db.addMods(parseModLines(entry.lines, entry.source));
  }
  if (tattooEval.addedMods.length > 0) {
    db.addMods(tattooEval.addedMods);
  }

  // Dual-Wielding inherent PoE 1 bonuses (10% more Attack Speed + 20% Attack Block)
  const hasHollowPalm =
    build.game === 'poe2' &&
    allAllocatedNodeDefs.some((n) => n.name.en.trim().toLowerCase() === 'hollow palm technique');
  const activeWeapons = getActiveWeapons(build);
  const hollowPalmActive = hasHollowPalm && !activeWeapons.main && !activeWeapons.off;
  if (hollowPalmActive) {
    db.setCondition('HollowPalm', true);
  }
  const canWield2HIn1H = canWieldTwoHandedMartialInOneHand(build, allAllocatedNodeDefs);
  const cantUseBodyArmour = hasCantUseBodyArmour(build);
  const mainWeaponSlot = build.game === 'poe2' && build.activeWeaponSet === 2 ? 'Weapon 1 Swap' : 'Weapon 1';
  const offWeaponSlot = build.game === 'poe2' && build.activeWeaponSet === 2 ? 'Weapon 2 Swap' : 'Weapon 2';
  const mainWeaponResolved = activeWeapons.main
    ? resolveItemEffectiveStats(expandPoe2LocalRunes(mainWeaponSlot, activeWeapons.main), build.game).weaponStats
    : undefined;
  const offWeaponResolved = activeWeapons.off
    ? resolveItemEffectiveStats(expandPoe2LocalRunes(offWeaponSlot, activeWeapons.off), build.game).weaponStats
    : undefined;
  const mainFitsOneHand = canWieldWeaponInOneHand(mainWeaponResolved, canWield2HIn1H);
  const offFitsOneHand = canWieldWeaponInOneHand(offWeaponResolved, canWield2HIn1H);
  const isDualWielding = Boolean(
    mainWeaponResolved &&
      offWeaponResolved &&
      mainFitsOneHand &&
      offFitsOneHand,
  );
  if (isDualWielding && build.game === 'poe1') {
    const hasDoubledDwBonuses = db.flag('DualWieldBonusesDoubled');
    const bothClaws =
      mainWeaponResolved?.weaponType === 'Claw' &&
      offWeaponResolved?.weaponType === 'Claw';
    const matchesDoubledDwMastery = (st: string): boolean => {
      if (!/Inherent Attack Speed bonus from Dual Wielding is Doubled/i.test(st)) return false;
      if (/while wielding two Claws/i.test(st)) return bothClaws;
      return true;
    };
    const hasDoubledDwSpeed =
      hasDoubledDwBonuses ||
      db.flag('DoubledInherentDualWieldingSpeed') ||
      Object.entries(build.tree.masteryEffects ?? {}).some(([nodeIdStr, effVal]) => {
        if (build.game === 'poe1' && build.tree.nodeOverrides?.[Number(nodeIdStr)]) return false;
        if (typeof effVal === 'string' && matchesDoubledDwMastery(effVal)) {
          return true;
        }
        const mNode = tree.nodes[Number(nodeIdStr)];
        const eff = mNode?.masteryEffects?.find((e) => e.id === Number(effVal));
        return Boolean(eff?.stats.some(matchesDoubledDwMastery));
      });
    db.addMod({
      name: 'Speed',
      type: 'MORE',
      value: hasDoubledDwSpeed ? 20 : 10,
      flags: ModFlag.Attack,
      keywordFlags: 0,
      source: hasDoubledDwSpeed ? 'Dual Wielding (Doubled)' : 'Dual Wielding',
    });
    db.addMod({
      name: 'BlockChance',
      type: 'BASE',
      value: hasDoubledDwBonuses ? 40 : 20,
      flags: 0,
      keywordFlags: 0,
      source: hasDoubledDwBonuses ? 'Dual Wielding (Doubled)' : 'Dual Wielding',
    });
  }

function isKalandrasTouch(item: Item): boolean {
  const lowerName = item.name.trim().toLowerCase();
  if (lowerName === "kalandra's touch" || item.nameZh === '卡兰德之触' || item.nameZhTw === '卡蘭德之觸') {
    return true;
  }
  return [...item.implicits, ...item.explicits].some((line) =>
    /Reflects (?:your other|opposite) Ring|映射另一枚戒指/i.test(line),
  );
}

function countFilledSockets(item: Item, game?: Build['game']): number {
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
function expandPerSocketFilledMods(lines: readonly string[], filledSockets: number): string[] {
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

function expandPerPlayerLevelMods(lines: readonly string[], level: number): string[] {
  if (level <= 0) return [...lines];
  return lines.map((rawLine) => {
    const m = rawLine
      .trim()
      .match(
        /^Has \+(\d+) to (Armour|Evasion Rating|maximum Energy Shield|maximum Life|maximum Mana|maximum Runic Ward|Runic Ward) per player level$/i,
      );
    if (!m) return rawLine;
    return `+${Number(m[1]) * level} to ${m[2]}`;
  });
}

  // 3. Equipped Items & Active Utility Flasks (with PoB-authentic Local Armour/Weapon resolution)
  const equippedItems = getActiveEquippedItems(build);
  // PoE 2 Shaman ascendancy ("Shaman" / 萨满) unlocks Bonded ("Bonded:" / "羁绊：") modifiers on all items.
  // Items with "gain the benefits of their Bonded modifiers" unlock Bonded modifiers locally on that item only.
  // Per PoB2 CalcSetup.lua:1143 (`canUseBonded = nodesModsList:Flag(nil, "CanUseBonded")`), global Bonded
  // modifiers require Druid Shaman's `Wisdom of the Maji` notable (not merely choosing the Shaman ascendancy).
  const allowBonded =
    build.game === 'poe2' &&
    allAllocatedNodeDefs.some(
      (n) =>
        n.name.en.trim().toLowerCase() === 'wisdom of the maji' ||
        (n.stats ?? []).some((s) => /gain the benefits of bonded modifiers/i.test(s)),
    );
  const importedTreeVersion = build.tree.treeVersion.match(/^(\d+)[_.](\d+)/);
  const legacyAdditiveQuality = build.game === 'poe1' && importedTreeVersion !== null &&
    Number(importedTreeVersion[1]) === 3 && Number(importedTreeVersion[2]) < 25;
  const itemModOpts = { allowBonded, game: build.game, legacyAdditiveQuality, playerLevel: build.level };
  const hasNecromanticAegis =
    build.game === 'poe1' &&
    allAllocatedNodeDefs.some((n) => n.name.en.trim().toLowerCase() === 'necromantic aegis');
  const hasNecromanticTalisman =
    build.game === 'poe2' &&
    allAllocatedNodeDefs.some((n) => n.name.en.trim().toLowerCase() === 'necromantic talisman');
  const necromanticAegisMods: Mod[] = [];
  const nonFlaskEquippedForUniques: Array<{ slot: string; item: Item }> = [];
  let bodyLocalArmour = 0;
  let bodyLocalEvasion = 0;
  let bodyLocalEs = 0;
  let bodyArmourRarity: Item['rarity'] | undefined;
  let helmetLocalArmour = 0;
  let helmetLocalEvasion = 0;
  let helmetLocalEs = 0;
  let glovesLocalArmour = 0;
  let glovesLocalEvasion = 0;
  let glovesLocalEs = 0;
  let bootsLocalArmour = 0;
  let bootsLocalEvasion = 0;
  let bootsLocalEs = 0;
  let shieldLocalArmour = 0;
  let shieldLocalEvasion = 0;
  let shieldLocalEs = 0;
  let focusLocalEs = 0;
  let beltCharmSlots = 0;
  let corruptedEquippedCount = 0;
  let usingShield = false;
  let shieldBaseBlock = 0;
  let bodyArmourEquipped = false;
  let bodyArmourHasLifeMod = false;
  let totalSocketFilledCount = 0;
  let bodyArmourFilledRunes = 0;
  const socketColorTotals = { R: 0, G: 0, B: 0, W: 0 };
  const socketColorBySlot: Record<string, { R: number; G: number; B: number; W: number }> = {};
  const influenceCounts: Record<string, number> = {
    ShaperItem: 0,
    ElderItem: 0,
    CrusaderItem: 0,
    HunterItem: 0,
    RedeemerItem: 0,
    WarlordItem: 0,
    ExarchItem: 0,
    EaterItem: 0,
  };
  const slotAttrReqs: Record<string, { str: number; dex: number; int: number }> = {};
  let yndasStandWardPct = 0;
  let yndasStandReplacesBodyDef = false;
  let nightgripWardChaosPct = 0;
  for (const { slot, item: rawItem } of equippedItems) {
    if (cantUseBodyArmour && slot === 'Body Armour') {
      // Disabled by items such as The Bringer of Rain ("Can't use Body Armour" / "Can't use Chest armour")
      continue;
    }
    // Two-handed main-hand weapons disable off-hand shields/foci/weapons (except Bow + Quiver or Giant's Blood 1H wield)
    if (slot === offWeaponSlot && mainWeaponResolved && !mainFitsOneHand) {
      const offIsQuiver = /quiver/i.test(rawItem.baseName);
      if (!(mainWeaponResolved.weaponType === 'Bow' && offIsQuiver)) {
        continue;
      }
    }
    if (!slot.startsWith('Flask ') && !slot.startsWith('Charm ') && rawItem.corrupted) {
      corruptedEquippedCount++;
    }
    let item = rawItem;
    let mirroredLabel = '';
    if ((slot === 'Ring 1' || slot === 'Ring 2') && isKalandrasTouch(rawItem)) {
      const oppositeSlot: EquipmentSlotId = slot === 'Ring 1' ? 'Ring 2' : 'Ring 1';
      const oppositeId = build.equipped[oppositeSlot];
      const oppositeItem = oppositeId ? build.items[oppositeId] : undefined;
      if (oppositeItem && !isKalandrasTouch(oppositeItem)) {
        item = oppositeItem;
        mirroredLabel = ` → ${oppositeItem.name}`;
      }
    }
    if (slot.startsWith('Flask ')) {
      // Flasks are evaluated after equipment & tree via `evaluateActiveFlasks` (supports Mageblood & FlaskEffect scaling)
      continue;
    }
    if (slot.startsWith('Charm ')) {
      // PoE 2 Charms only grant combat effects when explicitly toggled active; equipped charms do not passively apply
      if (!build.activeFlaskSlots?.[slot]) {
        continue;
      }
    }
    const isNecromanticAegisShield =
      hasNecromanticAegis &&
      slot === 'Weapon 2' &&
      (Boolean(item.armourStats) || /shield|buckler/i.test(item.baseName));
    if (isNecromanticAegisShield) {
      const aegisSrc = `Necromantic Aegis (Shield): ${item.name}`;
      const aegisResolved = resolveItemEffectiveStats(item, build.game);
      if (aegisResolved.armourStats?.armour) {
        necromanticAegisMods.push({ name: 'Armour', type: 'BASE', value: aegisResolved.armourStats.armour, flags: 0, keywordFlags: 0, source: aegisSrc });
      }
      if (aegisResolved.armourStats?.evasion) {
        necromanticAegisMods.push({ name: 'Evasion', type: 'BASE', value: aegisResolved.armourStats.evasion, flags: 0, keywordFlags: 0, source: aegisSrc });
      }
      if (aegisResolved.armourStats?.energyShield) {
        necromanticAegisMods.push({ name: 'EnergyShield', type: 'BASE', value: aegisResolved.armourStats.energyShield, flags: 0, keywordFlags: 0, source: aegisSrc });
      }
      if (aegisResolved.armourStats?.blockChance) {
        necromanticAegisMods.push({ name: 'BlockChance', type: 'BASE', value: aegisResolved.armourStats.blockChance, flags: 0, keywordFlags: 0, source: aegisSrc });
      }
      necromanticAegisMods.push(
        ...parseModLines(aegisResolved.globalImplicits, `${aegisSrc} [Implicit]`),
        ...parseModLines(aegisResolved.globalExplicits, aegisSrc),
      );
      continue;
    }
    if (hasNecromanticTalisman && slot === 'Amulet') {
      const talismanSrc = `Necromantic Talisman (Amulet): ${item.name}`;
      const talismanResolved = resolveItemEffectiveStats(item, build.game, itemModOpts);
      necromanticAegisMods.push(
        ...parseModLines(talismanResolved.globalImplicits, `${talismanSrc} [Implicit]`),
        ...parseModLines(talismanResolved.globalExplicits, talismanSrc),
      );
      continue;
    }
    const refreshedItem = refreshPoe2ItemRunesFromDataset(item);
    nonFlaskEquippedForUniques.push({ slot, item: refreshedItem });
    const src = `Item (${slot}): ${rawItem.name}${mirroredLabel}`;
    const runeExpandedItem = expandPoe2LocalRunes(slot, refreshedItem);
    const levelExpandedItem: Item = {
      ...runeExpandedItem,
      implicits: expandPerPlayerLevelMods(runeExpandedItem.implicits, build.level),
      explicits: expandPerPlayerLevelMods(runeExpandedItem.explicits, build.level),
    };
    // Upstream PoB 2 Item.lua:2232-2240: `Idols socketed in this item gain the benefits of their Bonded modifiers`
    // is handled per-Idol inside `resolveItemEffectiveStats` (`unlockSocketedIdolBondedLines`); do NOT set
    // `allowBonded: true` for the whole item, otherwise non-Idol Bonded runes also leak onto non-Shaman builds.
    const thisItemModOpts = itemModOpts;
    const resolved = resolveItemEffectiveStats(levelExpandedItem, build.game, thisItemModOpts);
    const filledSockets = countFilledSockets(item, build.game);
    totalSocketFilledCount += filledSockets;
    if (slot === 'Body Armour') {
      bodyArmourEquipped = true;
      bodyArmourFilledRunes = filledSockets;
      if (item.rawText && /\{tags:[^}]*\blife\b/i.test(item.rawText)) {
        bodyArmourHasLifeMod = true;
      } else {
        for (const bl of [...item.implicits, ...item.explicits]) {
          const cleanBl = bl.replace(/\{[^}]*\}/g, '').trim();
          if (
            /\blife\b/i.test(cleanBl) &&
            !/no life modifiers|their maximum life|enemy'?s maximum life|corpse'?s maximum life/i.test(
              cleanBl,
            )
          ) {
            bodyArmourHasLifeMod = true;
            break;
          }
        }
      }
    }
    if (item.sockets) {
      const slotCols = { R: 0, G: 0, B: 0, W: 0 };
      for (const ch of item.sockets.toUpperCase()) {
        if (ch === 'R') {
          socketColorTotals.R++;
          slotCols.R++;
        } else if (ch === 'G') {
          socketColorTotals.G++;
          slotCols.G++;
        } else if (ch === 'B') {
          socketColorTotals.B++;
          slotCols.B++;
        } else if (ch === 'W') {
          socketColorTotals.W++;
          slotCols.W++;
        }
      }
      socketColorBySlot[slot] = slotCols;
    }
    if (item.rawText) {
      const rt = item.rawText;
      if (/^\s*Shaper Item\s*$/im.test(rt)) influenceCounts.ShaperItem!++;
      if (/^\s*Elder Item\s*$/im.test(rt)) influenceCounts.ElderItem!++;
      if (/^\s*Crusader Item\s*$/im.test(rt)) influenceCounts.CrusaderItem!++;
      if (/^\s*Hunter Item\s*$/im.test(rt)) influenceCounts.HunterItem!++;
      if (/^\s*Redeemer Item\s*$/im.test(rt)) influenceCounts.RedeemerItem!++;
      if (/^\s*Warlord Item\s*$/im.test(rt)) influenceCounts.WarlordItem!++;
      if (/^\s*Searing Exarch Item\s*$/im.test(rt)) influenceCounts.ExarchItem!++;
      if (/^\s*Eater of Worlds Item\s*$/im.test(rt)) influenceCounts.EaterItem!++;
      let reqStr = 0;
      let reqDex = 0;
      let reqInt = 0;
      const mReqLine = rt.match(/^\s*Requires\s*:\s*(.+)$/im);
      if (mReqLine?.[1]) {
        const rl = mReqLine[1];
        const ms = rl.match(/(\d+)\s*Str(?:ength)?\b/i);
        const md = rl.match(/(\d+)\s*Dex(?:terity)?\b/i);
        const mi = rl.match(/(\d+)\s*Int(?:elligence)?\b/i);
        if (ms) reqStr = Number(ms[1]);
        if (md) reqDex = Number(md[1]);
        if (mi) reqInt = Number(mi[1]);
      }
      const mStrHdr = rt.match(/^\s*(?:Str|Strength)\s*:\s*(\d+)/im);
      const mDexHdr = rt.match(/^\s*(?:Dex|Dexterity)\s*:\s*(\d+)/im);
      const mIntHdr = rt.match(/^\s*(?:Int|Intelligence)\s*:\s*(\d+)/im);
      if (mStrHdr) reqStr = Math.max(reqStr, Number(mStrHdr[1]));
      if (mDexHdr) reqDex = Math.max(reqDex, Number(mDexHdr[1]));
      if (mIntHdr) reqInt = Math.max(reqInt, Number(mIntHdr[1]));
      if (
        build.game === 'poe2' &&
        reqStr === 0 &&
        reqDex === 0 &&
        reqInt === 0 &&
        item.levelReq &&
        item.levelReq > 0 &&
        resolved.armourStats
      ) {
        const hasArm = (resolved.armourStats.armour ?? 0) > 0;
        const hasEva = (resolved.armourStats.evasion ?? 0) > 0;
        const hasEs = (resolved.armourStats.energyShield ?? 0) > 0;
        const defKinds = (hasArm ? 1 : 0) + (hasEva ? 1 : 0) + (hasEs ? 1 : 0);
        const factor =
          defKinds === 1
            ? slot === 'Gloves'
              ? 1.23
              : slot === 'Boots'
                ? 1.35
                : 1.41
            : defKinds === 2
              ? 0.78
              : 0.55;
        if (hasArm) reqStr = Math.round(item.levelReq * factor);
        if (hasEva) reqDex = Math.round(item.levelReq * factor);
        if (hasEs) reqInt = Math.round(item.levelReq * factor);
      }
      slotAttrReqs[slot] = { str: reqStr, dex: reqDex, int: reqInt };
    }
    const effectiveImplicits = expandPerSocketFilledMods(resolved.globalImplicits, filledSockets);
    const effectiveExplicits = expandPerSocketFilledMods(resolved.globalExplicits, filledSockets);
    if (slot === 'Belt' && build.game === 'poe2') {
      for (const bl of [...effectiveImplicits, ...effectiveExplicits]) {
        const mHasCharms = bl.match(/^Has (\d+) Charm Slots?$/i);
        if (mHasCharms) beltCharmSlots = Math.max(beltCharmSlots, Number(mHasCharms[1]));
        const mPlusCharms = bl.match(/^\+(\d+) Charm Slots?$/i);
        if (mPlusCharms) beltCharmSlots += Number(mPlusCharms[1]);
      }
      if (beltCharmSlots === 0 && item.rawText) {
        const mHeader = item.rawText.match(/^\s*Charm Slots\s*:\s*(\d+)/im);
        if (mHeader) beltCharmSlots = Number(mHeader[1]);
      }
      if (beltCharmSlots === 0) beltCharmSlots = 1;
    }
    for (const checkLine of [...effectiveImplicits, ...effectiveExplicits]) {
      const mYnda = checkLine.match(
        /^Gain Ward (equal to|instead of) (\d+)% of Armour and Evasion Rating (?:on|from) Equipped Body Armour$/i,
      );
      if (mYnda) {
        yndasStandWardPct += Number(mYnda[2]);
        if (mYnda[1]!.toLowerCase() === 'instead of') {
          yndasStandReplacesBodyDef = true;
        }
      }
      const mNightgrip = checkLine.match(
        /^(?:Gain|Adds) Chaos Damage equal to (\d+)% of Ward$/i,
      );
      if (mNightgrip) nightgripWardChaosPct += Number(mNightgrip[1]);
    }
    const hasStalkingPanther =
      build.game === 'poe2' &&
      allAllocatedNodeDefs.some((n) => n.name.en.trim().toLowerCase() === 'stalking panther');
    const slotEvaMult = hasStalkingPanther
      ? slot === 'Body Armour'
        ? 0.5
        : slot === 'Helmet' || slot === 'Gloves' || slot === 'Boots'
          ? 2
          : 1
      : 1;
    const effArmour = resolved.armourStats?.armour ?? 0;
    const effEvasion = Math.round((resolved.armourStats?.evasion ?? 0) * slotEvaMult);
    const effEs = resolved.armourStats?.energyShield ?? 0;
    if (slot === 'Body Armour') {
      bodyLocalArmour = effArmour;
      bodyLocalEvasion = effEvasion;
      bodyLocalEs = effEs;
      bodyArmourRarity = item.rarity;
    } else if (slot === 'Helmet') {
      helmetLocalArmour = effArmour;
      helmetLocalEvasion = effEvasion;
      helmetLocalEs = effEs;
    } else if (slot === 'Gloves') {
      glovesLocalArmour = effArmour;
      glovesLocalEvasion = effEvasion;
      glovesLocalEs = effEs;
    } else if (slot === 'Boots') {
      bootsLocalArmour = effArmour;
      bootsLocalEvasion = effEvasion;
      bootsLocalEs = effEs;
    } else if ((slot === 'Weapon 2' || slot === 'Weapon 2 Swap') && resolved.armourStats) {
      if (/\bfocus\b/i.test(item.baseName)) {
        focusLocalEs = effEs;
      } else {
        shieldLocalArmour = effArmour;
        shieldLocalEvasion = effEvasion;
        shieldLocalEs = effEs;
      }
      if ((resolved.armourStats.blockChance ?? 0) > 0 || /shield|buckler/i.test(item.baseName)) {
        usingShield = true;
        shieldBaseBlock = resolved.armourStats.blockChance ?? 0;
      }
    }
    if (effArmour) {
      db.addMod({ name: 'Armour', type: 'BASE', value: effArmour, flags: 0, keywordFlags: 0, source: src });
    }
    if (effEvasion) {
      db.addMod({ name: 'Evasion', type: 'BASE', value: effEvasion, flags: 0, keywordFlags: 0, source: src });
    }
    if (effEs) {
      db.addMod({ name: 'EnergyShield', type: 'BASE', value: effEs, flags: 0, keywordFlags: 0, source: src });
    }
    if (resolved.armourStats?.ward) {
      db.addMod({ name: 'Ward', type: 'BASE', value: resolved.armourStats.ward, flags: 0, keywordFlags: 0, source: src });
    }
    if (resolved.armourStats?.blockChance) {
      db.addMod({ name: 'BlockChance', type: 'BASE', value: resolved.armourStats.blockChance, flags: 0, keywordFlags: 0, source: src });
    }
    // Imported virtual/unknown weapons may have cached local damage text without
    // weaponStats. Bare local damage must not become global added spell damage.
    const unresolvedWeapon = /^Weapon [12](?: Swap)?$/.test(slot) &&
      !resolved.weaponStats && !resolved.armourStats && !/shield|buckler|quiver|focus/i.test(item.baseName);
    const keepGlobalWeaponMod = (mod: Mod): boolean => !(unresolvedWeapon &&
      mod.type === 'BASE' && mod.flags === 0 && mod.keywordFlags === 0 &&
      /^(Physical|Lightning|Cold|Fire|Chaos)(Min|Max)$/.test(mod.name));
    const parsedImpMods = parseModLines(effectiveImplicits, `${src} [Implicit]`, thisItemModOpts).filter(keepGlobalWeaponMod);
    const parsedExpMods = parseModLines(effectiveExplicits, src, thisItemModOpts).filter(keepGlobalWeaponMod);
    if (build.game === 'poe1' && resolved.weaponStats) {
      for (const mod of [...parsedImpMods, ...parsedExpMods]) {
        mod.tags = mod.tags?.map((tag) => tag.type === 'Multiplier' &&
          /^(?:Red|Green|Blue|White)Socket$/.test(tag.var)
          ? { ...tag, var: `${tag.var}In${slot}` } : tag);
      }
    }
    const isPoe2QuiverOffensiveStat = (name: string): boolean =>
      /^(?:CritChance|CritDamageBonusInc|CritDamageBonusFlat|CritMultiplier|Speed|Damage|PhysicalDamage|FireDamage|ColdDamage|LightningDamage|ChaosDamage|ElementalDamage|BowDamage|AttackDamage|ProjectileDamage|ProjectileSpeed|Accuracy|PierceChance|(?:Physical|Fire|Cold|Lightning|Chaos)(?:Min|Max))$/.test(
        name,
      );
    if (build.game === 'poe2' && resolved.weaponStats) {
      const wepScopeFlags =
        ModFlag.Attack | weaponTypeToModFlags(resolved.weaponStats.weaponType, resolved.weaponStats.twoHanded);
      for (const m of [...parsedImpMods, ...parsedExpMods]) {
        if (m.name === 'CritDamageBonusFlat' && m.flags === 0) {
          m.flags = wepScopeFlags;
        }
      }
    }
    // PoE 2 Quiver offensive attack/crit/damage/speed/accuracy mods ONLY apply to Bow attacks (CalcSetup.lua),
    // NOT Unarmed Concoctions (`Shattering/Poisonous/Fulminating Concoction`), while +Level of Projectile Skills stays global.
    // Scope to ModFlag.Bow only when main skill is an Unarmed Concoction so Bow Poison/Ailment queries remain intact.
    if (
      build.game === 'poe2' &&
      isInitialMainUnarmedConcoction &&
      (slot === 'Weapon 2' || slot === 'Weapon 2 Swap') &&
      /\bquiver\b/i.test(item.baseName)
    ) {
      for (const m of [...parsedImpMods, ...parsedExpMods]) {
        if (isPoe2QuiverOffensiveStat(m.name)) {
          m.flags |= ModFlag.Bow;
        }
      }
    }
    if (build.game === 'poe2') {
      const parsedItemModsAll = [...parsedImpMods, ...parsedExpMods];
      for (const rawLine of [...effectiveImplicits, ...effectiveExplicits]) {
        const cleanLine = rawLine.replace(/\{[^}]*\}/g, '').trim();
        const mItemExp = cleanLine.match(
          /^Inflict Elemental Exposure on Hit,\s*lowering Total Elemental Resistances by (\d+)%$/i,
        );
        if (mItemExp) {
          db.addMod({
            name: 'ItemEleExposureOnHit',
            type: 'MAX',
            value: Number(mItemExp[1]),
            flags: 0,
            keywordFlags: 0,
            source: src,
          });
          continue;
        }
        const mCursedTaken = cleanLine.match(/^Enemies you Curse take (\d+)% increased Damage$/i);
        if (mCursedTaken && !parsedItemModsAll.some((m) => m.name === 'EnemyDamageTaken' || m.name === 'DamageTaken')) {
          db.addMod({
            name: 'EnemyCursedDamageTaken',
            type: 'BASE',
            value: Number(mCursedTaken[1]),
            flags: 0,
            keywordFlags: 0,
            source: src,
          });
          continue;
        }
        const mCursedRes = cleanLine.match(
          /^Enemies you Curse have -(\d+)% to (Fire|Cold|Lightning|Chaos|Elemental) Resistances?$/i,
        );
        if (mCursedRes) {
          const elCap = mCursedRes[2]!.charAt(0).toUpperCase() + mCursedRes[2]!.slice(1).toLowerCase();
          const alreadyParsedRes =
            elCap === 'Elemental'
              ? parsedItemModsAll.some((m) => m.name === 'EnemyElementalResist' || m.name === 'EnemyFireResist')
              : parsedItemModsAll.some((m) => m.name === `Enemy${elCap}Resist`);
          if (!alreadyParsedRes) {
            db.addMod({
              name: `EnemyCursed${elCap}Resist`,
              type: 'BASE',
              value: -Number(mCursedRes[1]),
              flags: 0,
              keywordFlags: 0,
              source: src,
            });
          }
          continue;
        }
        const mItemWither = cleanLine.match(/^(\d+)% increased (?:Withered Magnitudes?|Magnitude of Withered you inflict)$/i);
        if (mItemWither && !parsedItemModsAll.some((m) => m.name === 'WitherEffect' && Number(m.value) === Number(mItemWither[1]))) {
          db.addMod({ name: 'WitherEffect', type: 'INC', value: Number(mItemWither[1]), flags: 0, keywordFlags: 0, source: src });
          continue;
        }
        const mItemShock = cleanLine.match(/^(\d+)% increased (?:Magnitude of Shock you inflict|Shock Magnitudes?)$/i);
        if (
          mItemShock &&
          !parsedItemModsAll.some(
            (m) =>
              (m.name === 'ShockEffect' || m.name === 'ShockMagnitude' || m.name === 'EnemyShockMagnitude') &&
              Number(m.value) === Number(mItemShock[1]),
          )
        ) {
          db.addMod({ name: 'ShockEffect', type: 'INC', value: Number(mItemShock[1]), flags: 0, keywordFlags: 0, source: src });
          continue;
        }
        const mItemSpellCritDmg = cleanLine.match(/^(\d+)% increased Critical Spell Damage Bonus$/i);
        if (
          mItemSpellCritDmg &&
          !parsedItemModsAll.some(
            (m) => (m.name === 'CritDamageBonusInc' || m.name === 'CritMultiplier') && Number(m.value) === Number(mItemSpellCritDmg[1]),
          )
        ) {
          db.addMod({
            name: 'CritDamageBonusInc',
            type: 'INC',
            value: Number(mItemSpellCritDmg[1]),
            flags: ModFlag.Spell,
            keywordFlags: 0,
            source: src,
          });
          continue;
        }
      }
    }
    const globalImpMods = parsedImpMods.filter((m) => !m.tags?.some((t) => t.type === 'SocketedIn' && !t.slotName));
    const globalExpMods = parsedExpMods.filter((m) => !m.tags?.some((t) => t.type === 'SocketedIn' && !t.slotName));
    db.addMods(globalImpMods);
    db.addMods(globalExpMods);
    if (build.game === 'poe1') {
      const itemQual = Math.max(0, item.quality ?? 0);
      const parsedPoe1ItemMods = [...parsedImpMods, ...parsedExpMods];
      for (const rawLine of [...effectiveImplicits, ...effectiveExplicits]) {
        const cleanLine = rawLine.replace(/\{[^}]*\}/g, '').trim();
        if (!cleanLine) continue;
        // PoE 1 Lucky Damage with Hits on items (including 3.27/3.28 Foulborn `{mutated}Lightning Damage with Hits is Lucky...`)
        const mLuckyItem = cleanLine.match(
          /^(Lightning|Fire|Cold|Physical|Chaos)?\s*Damage with Hits is Lucky(?:\s+if\s+(.+))?$/i,
        );
        if (mLuckyItem && !parsedPoe1ItemMods.some((m) => /LuckyHits/i.test(m.name))) {
          const condText = mLuckyItem[2]?.trim() ?? '';
          const condActive =
            !condText ||
            /\{mutated\}/i.test(rawLine) ||
            (/blocked.*recently/i.test(condText) && Boolean(cfg.rawInputs?.conditionBlockedSpellRecently || cfg.rawInputs?.conditionBlockedRecently));
          if (condActive) {
            if (mLuckyItem[1]) {
              const elCap = mLuckyItem[1].charAt(0).toUpperCase() + mLuckyItem[1].slice(1).toLowerCase();
              db.addMod({ name: `${elCap}LuckyHitsChance`, type: 'BASE', value: 100, flags: 0, keywordFlags: 0, source: src });
            } else {
              db.addMod({ name: 'LuckyHits', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: src });
            }
          }
          continue;
        }
        // PoE 1 Weapon Harvest Quality Enchants (global ones only; Attack Speed / Crit Chance per Quality are local and handled in localItem.ts)
        if (itemQual > 0 && /per\s+\d+%\s+Quality/i.test(cleanLine)) {
          const mQEle = cleanLine.match(/^(?:Grants )?(\d+)% increased Elemental Damage per (\d+)% Quality$/i);
          if (mQEle) {
            const v = Math.floor(itemQual / Number(mQEle[2])) * Number(mQEle[1]);
            if (v > 0) db.addMod({ name: 'ElementalDamage', type: 'INC', value: v, flags: 0, keywordFlags: 0, source: `${src} (Quality Enchant)` });
            continue;
          }
          const mQAoe = cleanLine.match(/^(?:Grants )?(\d+)% increased Area of Effect per (\d+)% Quality$/i);
          if (mQAoe) {
            const v = Math.floor(itemQual / Number(mQAoe[2])) * Number(mQAoe[1]);
            if (v > 0) db.addMod({ name: 'AreaOfEffect', type: 'INC', value: v, flags: 0, keywordFlags: 0, source: `${src} (Quality Enchant)` });
            continue;
          }
        }
        // Enmity's Embrace: Damage Penetrates Fire Resistance equal to Overcapped Fire Resistance, up to a maximum of X%
        const mEnmity = cleanLine.match(
          /^Damage Penetrates Fire Resistance equal to your Overcapped Fire Resistance(?:,\s*up to a maximum of (\d+)%)?$/i,
        );
        if (mEnmity) {
          const cap = mEnmity[1] ? Number(mEnmity[1]) : 200;
          db.addMod({ name: 'OvercappedFireResAsFirePenCap', type: 'MAX', value: cap, flags: 0, keywordFlags: 0, source: src });
          continue;
        }
        // Replica Heatshiver: Gain X% of Lightning Damage as Extra Cold Damage per Y% Shock on Enemy
        const mRepHs = cleanLine.match(
          /^Gain (\d+)% of Lightning Damage as Extra Cold Damage per (\d+)% Shock on Enemy$/i,
        );
        if (mRepHs) {
          db.addMod({
            name: 'ReplicaHeatshiverGainPerShock',
            type: 'BASE',
            value: Number(mRepHs[1]) / Math.max(1, Number(mRepHs[2])),
            flags: 0,
            keywordFlags: 0,
            source: src,
          });
          continue;
        }
        // Warlord Helmet: "Gain Accuracy Rating equal to your Strength"
        if (/^Gain Accuracy Rating equal to your Strength$/i.test(cleanLine)) {
          const alreadyHasStrAcc = [...globalImpMods, ...globalExpMods].some(
            (m) =>
              m.name === 'AccuracyRatingPerAttr:Strength' ||
              (m.name === 'Accuracy' && m.type === 'BASE' && m.tags?.some((t) => t.type === 'PerStat' && t.stat === 'Str')),
          );
          if (!alreadyHasStrAcc) {
            db.addMod({
              name: 'Accuracy',
              type: 'BASE',
              value: 1,
              flags: 0,
              keywordFlags: 0,
              source: src,
              tags: [{ type: 'PerStat', stat: 'Str', div: 1 }],
            });
          }
          continue;
        }
        // Hunter Boots: "You have Tailwind if you have dealt a Critical Strike Recently"
        if (/^You have Tailwind if you have dealt a Critical Strike Recently$/i.test(cleanLine)) {
          const alreadyHasTw = [...globalImpMods, ...globalExpMods].some((m) => m.name === 'Condition:Tailwind');
          if (!alreadyHasTw) {
            db.addMod({
              name: 'Condition:Tailwind',
              type: 'FLAG',
              value: true,
              flags: 0,
              keywordFlags: 0,
              source: src,
              tags: [{ type: 'Condition', var: 'CritRecently' }],
            });
          }
          continue;
        }
        // Venarius' Astrolabe: "+X to Level of all Elemental Skill/Support Gems if the stars are aligned"
        const mAstrolabe = cleanLine.match(
          /^\+(\d+) to Level of all Elemental (Skill|Support) Gems if the stars are aligned$/i,
        );
        if (mAstrolabe) {
          const kind = mAstrolabe[2]!.toLowerCase();
          const val = Number(mAstrolabe[1]);
          if (kind === 'support') {
            db.addMod({ name: 'GemLevelSup:elemental', type: 'BASE', value: val, flags: 0, keywordFlags: 0, source: src });
          } else {
            db.addMod({ name: 'GemLevel:elemental', type: 'BASE', value: val, flags: 0, keywordFlags: 0, source: src });
          }
          continue;
        }
      }
    }
    if (build.game === 'poe2') {
      const legacyLines = evaluatePoe2MagebloodLegacies(item);
      if (legacyLines.length > 0) {
        db.addMods(parseModLines(legacyLines, `${src} [Mage's Legacy]`, itemModOpts));
      }
    }
  }

  // Extra Socketed Equipment: PoE 1 Abyssal Sockets / Grafts & PoE 2 0.5 Grafted Limbs / Equipment Jewel Sockets
  const activeExtraAbyssItems: Item[] = [];
  for (const { slot, item: extraItem, effectMult } of collectExtraSocketedEquipment(build)) {
    if (cantUseBodyArmour && /^Body Armour\s+(?:Abyssal|Jewel)\s+Socket/i.test(slot)) {
      continue;
    }
    if (
      (build.activeWeaponSet === 1 && /^Weapon [12] Swap\s+Abyssal\s+Socket/i.test(slot)) ||
      (build.activeWeaponSet === 2 && /^Weapon [12]\s+Abyssal\s+Socket/i.test(slot))
    ) {
      continue;
    }
    activeExtraAbyssItems.push(extraItem);
    const src = `Socketed (${slot}): ${extraItem.name}`;
    const imps =
      effectMult !== 1
        ? extraItem.implicits.map((l) => scaleModLineByMultiplier(l, effectMult))
        : extraItem.implicits;
    const exps =
      effectMult !== 1
        ? extraItem.explicits.map((l) => scaleModLineByMultiplier(l, effectMult))
        : extraItem.explicits;
    db.addMods(parseModLines(imps, `${src} [Implicit]`, itemModOpts));
    db.addMods(parseModLines(exps, src, itemModOpts));
  }
  if (build.game === 'poe1') {
    let abyssCount = 0;
    let murderousCount = 0;
    let searchingCount = 0;
    let hypnoticCount = 0;
    let ghastlyCount = 0;
    for (const jItem of [...allJewelItems, ...activeExtraAbyssItems]) {
      const bn = jItem.baseName.toLowerCase();
      if (/\bmurderous\s+eye\s+jewel\b/.test(bn)) {
        abyssCount++;
        murderousCount++;
      } else if (/\bsearching\s+eye\s+jewel\b/.test(bn)) {
        abyssCount++;
        searchingCount++;
      } else if (/\bhypnotic\s+eye\s+jewel\b/.test(bn)) {
        abyssCount++;
        hypnoticCount++;
      } else if (/\bghastly\s+eye\s+jewel\b/.test(bn)) {
        abyssCount++;
        ghastlyCount++;
      }
    }
    if (abyssCount > 0 && cfg.rawInputs?.multiplierAbyssJewel === undefined) {
      db.setMultiplier('AbyssJewel', abyssCount);
    }
    if (murderousCount > 0 && cfg.rawInputs?.multiplierMurderousEyeJewel === undefined) {
      db.setMultiplier('MurderousEyeJewel', murderousCount);
    }
    if (searchingCount > 0 && cfg.rawInputs?.multiplierSearchingEyeJewel === undefined) {
      db.setMultiplier('SearchingEyeJewel', searchingCount);
    }
    if (hypnoticCount > 0 && cfg.rawInputs?.multiplierHypnoticEyeJewel === undefined) {
      db.setMultiplier('HypnoticEyeJewel', hypnoticCount);
    }
    if (ghastlyCount > 0 && cfg.rawInputs?.multiplierGhastlyEyeJewel === undefined) {
      db.setMultiplier('GhastlyEyeJewel', ghastlyCount);
    }
  }

  // PoE 2 Unbaked Runes, Soul Cores, Idols & Abyssal Eyes (`Rune:` headers without `{rune}` implicits)
  if (build.game === 'poe2') {
    const poe2RunesEval = evaluatePoe2UnbakedSocketedRunes(
      nonFlaskEquippedForUniques,
      build.game,
      { datasetRunes: poe2RunesDataset, allowBonded },
    );
    for (const entry of poe2RunesEval.addedStatLines) {
      db.addMods(parseModLines(entry.lines, entry.source, itemModOpts));
    }
    if (poe2RunesEval.addedMods.length > 0) {
      db.addMods(poe2RunesEval.addedMods);
    }
  }

  // PoE 2 Morior Invictus / per-Socket / per-Empty-Socket & Ingenuity / Ritualist Mystic Attunement Ring+Amulet scaling
  evaluatePerSocketItemModifiers(nonFlaskEquippedForUniques, db, itemModOpts);
  // PoE 2 Estra's Path ("+X% to Fire and Cold Resistances per Equipped Item with a Lightning Resistance Modifier")
  for (const { slot, item } of nonFlaskEquippedForUniques) {
    for (const rawLine of [...item.implicits, ...item.explicits]) {
      const mEstra = rawLine
        .trim()
        .match(
          /^\+(\d+)% to (Fire|Cold|Lightning|Chaos) and (Fire|Cold|Lightning|Chaos) Resistances per Equipped Item with a (Fire|Cold|Lightning|Chaos) Resistance Modifier$/i,
        );
      if (!mEstra) continue;
      const perItemVal = Number(mEstra[1]);
      const target1 = mEstra[2]!.charAt(0).toUpperCase() + mEstra[2]!.slice(1).toLowerCase();
      const target2 = mEstra[3]!.charAt(0).toUpperCase() + mEstra[3]!.slice(1).toLowerCase();
      const condEl = mEstra[4]!.charAt(0).toUpperCase() + mEstra[4]!.slice(1).toLowerCase();
      const isCondEle = condEl !== 'Chaos';
      const condRe = new RegExp(
        isCondEle
          ? `(?:\\b${condEl}(?:\\s+and\\s+\\w+|\\s+or\\s+\\w+)?\\s+Resistances?\\b|\\ball\\s+Elemental\\s+Resistances\\b)`
          : `\\bChaos\\s+Resistances?\\b`,
        'i',
      );
      let matchingCount = 0;
      for (const eq of nonFlaskEquippedForUniques) {
        const lines = [...eq.item.implicits, ...eq.item.explicits];
        const hasCond = lines.some(
          (l) =>
            condRe.test(l) &&
            !/per Equipped Item|maximum|Minions? have|Enemies|Companion|Allies/i.test(l),
        );
        if (hasCond) matchingCount++;
      }
      if (matchingCount > 0) {
        const totalBonus = perItemVal * matchingCount;
        const src = `${slot}: ${item.name} (${matchingCount}x ${condEl} Res items)`;
        db.addMod({ name: `${target1}Resist`, type: 'BASE', value: totalBonus, flags: 0, keywordFlags: 0, source: src });
        db.addMod({ name: `${target2}Resist`, type: 'BASE', value: totalBonus, flags: 0, keywordFlags: 0, source: src });
      }
    }
  }
  const hasMysticAttunement =
    build.game === 'poe2' &&
    allAllocatedNodeDefs.some((n) => n.name.en.trim().toLowerCase() === 'mystic attunement');
  const ringBonusEvalInput = hasMysticAttunement
    ? [
        ...nonFlaskEquippedForUniques,
        {
          slot: 'Ascendancy',
          item: {
            id: '__mystic_attunement__',
            name: 'Mystic Attunement',
            baseName: 'Ascendancy',
            rarity: 'UNIQUE' as const,
            slotType: 'Any' as const,
            quality: 0,
            implicits: [],
            explicits: ['25% increased bonuses gained from Equipped Rings'],
          },
        },
      ]
    : nonFlaskEquippedForUniques;
  const ingenuityRes = evaluateIngenuityAndRingBonuses(ringBonusEvalInput, db, itemModOpts);
  // Also apply Ingenuity/Mystic Attunement ring bonus to Ring 3 and Mystic Attunement +25% to Amulet
  const ring3Entry = nonFlaskEquippedForUniques.find((e) => e.slot === 'Ring 3');
  if (ring3Entry && ingenuityRes.allRingsBonusPct !== 0) {
    evaluateIngenuityAndRingBonuses(
      [
        { slot: 'Ring 1', item: ring3Entry.item },
        {
          slot: 'Belt',
          item: {
            id: '__ring3_scaler__',
            name: 'Ring Bonus Scaler',
            baseName: 'Belt',
            rarity: 'UNIQUE',
            slotType: 'Belt',
            quality: 0,
            implicits: [],
            explicits: [
              `${Math.abs(ingenuityRes.allRingsBonusPct)}% ${ingenuityRes.allRingsBonusPct >= 0 ? 'increased' : 'reduced'} bonuses gained from Equipped Left Ring`,
            ],
          },
        },
      ],
      db,
      itemModOpts,
    );
  }
  // PoE 1 4-Slot Armour / Evasion Mastery conditions (Helmet, Body Armour, Gloves, and Boots)
  if (build.game === 'poe1') {
    if (helmetLocalArmour > 0 && bodyLocalArmour > 0 && glovesLocalArmour > 0 && bootsLocalArmour > 0) {
      db.setCondition('AllFourArmourSlotsHaveArmour', true);
    }
    if (helmetLocalEvasion > 0 && bodyLocalEvasion > 0 && glovesLocalEvasion > 0 && bootsLocalEvasion > 0) {
      db.setCondition('AllFourArmourSlotsHaveEvasion', true);
    }
    if (
      helmetLocalArmour > 0 &&
      helmetLocalEs > 0 &&
      glovesLocalArmour > 0 &&
      glovesLocalEs > 0 &&
      bootsLocalArmour > 0 &&
      bootsLocalEs > 0
    ) {
      db.setCondition('HelmetGlovesBootsHaveArmourAndES', true);
    }
  }
  // Amulet +25% from Mystic Attunement is already applied via `AmuletEffect INC 25` (ascendancyMods.ts -> equipmentAndFlasks.ts).
  if (yndasStandWardPct > 0 && bodyLocalArmour + bodyLocalEvasion > 0) {
    const clampedYndaPct = Math.min(100, Math.max(0, yndasStandWardPct));
    db.addMod({
      name: 'Ward',
      type: 'BASE',
      value: Math.floor(((bodyLocalArmour + bodyLocalEvasion) * clampedYndaPct) / 100),
      flags: 0,
      keywordFlags: 0,
      source: "Unique: Ynda's Stand",
    });
    if (yndasStandReplacesBodyDef) {
      const removedArm = Math.floor((bodyLocalArmour * clampedYndaPct) / 100);
      const removedEva = Math.floor((bodyLocalEvasion * clampedYndaPct) / 100);
      if (removedArm > 0) {
        db.addMod({
          name: 'Armour',
          type: 'BASE',
          value: -removedArm,
          flags: 0,
          keywordFlags: 0,
          source: "Unique: Ynda's Stand (Body Armour -> Ward)",
        });
        bodyLocalArmour = Math.max(0, bodyLocalArmour - removedArm);
      }
      if (removedEva > 0) {
        db.addMod({
          name: 'Evasion',
          type: 'BASE',
          value: -removedEva,
          flags: 0,
          keywordFlags: 0,
          source: "Unique: Ynda's Stand (Body Armour -> Ward)",
        });
        bodyLocalEvasion = Math.max(0, bodyLocalEvasion - removedEva);
      }
    }
  }

  // Count main skill support colors (for Gemling Legionnaire) & Smith's Masterwork connected notables BEFORE Flasks & Auras
  const mainSupportColors = { red: 0, green: 0, blue: 0 };
  if (initialMainGroup) {
    for (const gm of initialMainGroup.gems) {
      if (!gm.enabled) continue;
      const gd = getGemById(build.game, gm.gemId);
      if (!gd || gd.category !== 'support') continue;
      if (gd.color === 'red') mainSupportColors.red++;
      else if (gd.color === 'green') mainSupportColors.green++;
      else if (gd.color === 'blue') mainSupportColors.blue++;
    }
  }
  const smithMasterworkNode = allAllocatedNodeDefs.find(
    (n) => n.name.en.trim().toLowerCase() === "smith's masterwork",
  );
  const connectedNotableCount = smithMasterworkNode
    ? smithMasterworkNode.adjacent.filter(
        (adjId) => activeTreeNodes.has(adjId) && tree.nodes[adjId]?.kind === 'notable',
      ).length
    : 0;
  db.setMultiplier('AllocatedConnectedNotable', connectedNotableCount);

  // Pre-stat Ascendancy Mechanics BEFORE Flasks & Auras so Nature's Boon (+30% FlaskEffect) & Inspirational (+30% AuraEffect) apply!
  // PoE 2 Lich `Eldritch Empowerment` only grants 30% more Spell Damage when `eldritchEmpowermentSacrifice` config is enabled (PoB2 ConfigOptions.lua:229).
  const preStatAllocatedNodes =
    build.game === 'poe2' && !cfg.rawInputs?.eldritchEmpowermentSacrifice
      ? allAllocatedNodeDefs.filter((n) => n.name.en.trim().toLowerCase() !== 'eldritch empowerment')
      : allAllocatedNodeDefs;
  applyPreStatAscendancyMechanics({
    game: build.game,
    db,
    allocatedNodes: preStatAllocatedNodes,
    config: cfg,
    bodyArmourStats: {
      armour: bodyLocalArmour,
      evasion: bodyLocalEvasion,
      energyShield: bodyLocalEs,
    },
    bodyArmourRarity,
    connectedNotableCount,
    mainSkillSupportColors: mainSupportColors,
    activeAuraCount: 0,
    masteryCount: 0,
  });
  if (build.game === 'poe1') {
    // The parsed notable already supplies these stats; retain the ascendancy
    // fallback only when a tree version does not supply the corresponding mod.
    for (const [, mods] of db.entriesByPrefix('')) {
      for (const mod of mods) {
        if (mod.source === 'Ascendancy: Commander of Darkness' &&
            mods.some(other => other.source === 'Tree: Commander of Darkness' &&
              other.type === mod.type && other.value === mod.value)) mod.value = 0;
      }
    }
  }

  if (build.game === 'poe1') {
    // Attribute conversion must observe mastery-scaled attributes before Omniscience resolves.
    db.setMultiplier('AllocatedMastery', Object.keys(build.tree.masteryEffects ?? {}).filter(
      id => !build.tree.nodeOverrides?.[Number(id)]).length);
  }

  // Pre-stat Build-Enabling Uniques BEFORE Auras so Ashes of the Stars (+GemLevel/+GemQuality) scales Aura Gems too!
  const preUniqueRes: PreStatUniqueResult = evaluatePreStatBuildEnablingUniques({
    db,
    equippedItems: nonFlaskEquippedForUniques,
    socketedJewels: allJewelItems,
    classBaseAttributes: {
      str: classDef.baseStr,
      dex: classDef.baseDex,
      int: classDef.baseInt,
    },
    game: build.game,
  });

  // Evaluate Active Flasks & Tinctures (PoE 1 Mageblood auto-activation, magic utility flask base buffs, Enkindling/Alchemist + global FlaskEffect scaling)
  const alchemistsGeniusEffect = build.game === 'poe1' && cfg.rawInputs?.buffAlchemistsGenius === true ? 10 : 0;
  const flaskEval = evaluateActiveFlasks(build, db.sum('INC', 'FlaskEffect') + alchemistsGeniusEffect, {
    magicUtilityFlaskEffectPct: db.sum('INC', 'MagicUtilityFlaskEffect'),
    ironFlaskEffectPct: db.sum('INC', 'IronFlaskEffect'),
    tinctureEffectPct: db.sum('INC', 'TinctureEffect'),
    disableUtilityFlasks:
      db.flag('DisableUtilityFlasks') || db.flag('UtilityFlasksDoNotApplyToPlayer'),
  });
  if (flaskEval.activeSlots.length > 0 || cfg.rawInputs?.conditionUsingFlask === true) {
    db.setCondition('UsingFlask', true);
  }
  if (flaskEval.modLines.length > 0) {
    for (let index = 0; index < flaskEval.modLines.length; index++) {
      db.addMods(parseModLines([flaskEval.modLines[index]!], flaskEval.sources[index] ?? 'Active Flask', itemModOpts));
    }
  }

  // Special Meta Unique Mechanics (Widowhail, Melding of the Flesh, Ralakesh, Prism of Belief, Sacred Flame, Aegis, Svalinn)
  const uniqueGearResult = evaluateSpecialUniqueGearMechanics(
    nonFlaskEquippedForUniques,
    db,
    build.game,
    { socketedJewels: allJewelItems, skipHeistBaseMagnitudes: true, deferShrineBuffs: true },
  );
  if (build.game === 'poe1' && db.flag('EnemyCoveredInAshOnHitYou') &&
      !cfg.rawInputs?.conditionEnemyCoveredInAsh) {
    // Being able to cover an attacker does not establish that the configured enemy hit us.
    for (const [, mods] of db.entriesByPrefix('EnemyFireDamageTaken')) {
      for (const mod of mods) {
        if (mod.source.endsWith('(Covered in Ash)')) mod.value = 0;
      }
    }
  }
  // Scope PoE 2 Widowhail / Quiver Effect scaled offensive mods to ModFlag.Bow only for Unarmed Concoctions
  if (build.game === 'poe2' && isInitialMainUnarmedConcoction) {
    for (const [statName, modList] of db.entriesByPrefix('')) {
      if (
        !/^(?:CritChance|CritDamageBonusInc|CritDamageBonusFlat|CritMultiplier|Speed|Damage|PhysicalDamage|FireDamage|ColdDamage|LightningDamage|ChaosDamage|ElementalDamage|BowDamage|AttackDamage|ProjectileDamage|ProjectileSpeed|Accuracy|PierceChance|(?:Physical|Fire|Cold|Lightning|Chaos)(?:Min|Max))$/.test(
          statName,
        )
      ) {
        continue;
      }
      for (const m of modList) {
        if (m.source.startsWith('Quiver Effect (')) {
          m.flags |= ModFlag.Bow;
        }
      }
    }
  }

  // Parse & apply Custom Modifiers BEFORE keystone pool conversions, auras, and Pain Attunement (62dfba0)
  const customModLines = cfg.customMods
    .split(/\r?\n/)
    .flatMap((line) => (build.game === 'poe2' ? normalizeStatLineToPoe2En(line, { target: 'import' }) : line).split(/\r?\n/))
    .map((l) => l.trim())
    .filter((l) => Boolean(l) && !l.startsWith('#') && !l.startsWith('//') && !l.startsWith('--'));
  const parsedCustomAffixMods = parseModLines(customModLines, 'Custom Modifiers', { game: build.game }).map((m) => {
    const mGainCase = m.name.match(/^((?:Physical|Fire|Cold|Lightning|Elemental|NonChaos)?DamageGainAs)(physical|fire|cold|lightning|chaos)$/);
    if (mGainCase) {
      const dstCap = mGainCase[2]!.charAt(0).toUpperCase() + mGainCase[2]!.slice(1);
      return { ...m, name: `${mGainCase[1]}${dstCap}` };
    }
    return m;
  });
  if (parsedCustomAffixMods.length > 0) {
    db.addMods(parsedCustomAffixMods);
  }
  // PoE 1 Oath of the Maji: "Defences from Equipped Body Armour are doubled if it has no Socketed Gems"
  if (
    build.game === 'poe1' &&
    db.flag('OathOfTheMajiBodyArmour') &&
    !build.skills.some((g) => g.enabled && g.slot === 'Body Armour' && g.gems.some((gm) => gm.enabled))
  ) {
    if (bodyLocalArmour > 0) {
      db.addMod({ name: 'Armour', type: 'BASE', value: bodyLocalArmour, flags: 0, keywordFlags: 0, source: 'Oath of the Maji (Body Armour)' });
      bodyLocalArmour *= 2;
    }
    if (bodyLocalEvasion > 0) {
      db.addMod({ name: 'Evasion', type: 'BASE', value: bodyLocalEvasion, flags: 0, keywordFlags: 0, source: 'Oath of the Maji (Body Armour)' });
      bodyLocalEvasion *= 2;
    }
    if (bodyLocalEs > 0) {
      db.addMod({ name: 'EnergyShield', type: 'BASE', value: bodyLocalEs, flags: 0, keywordFlags: 0, source: 'Oath of the Maji (Body Armour)' });
      bodyLocalEs *= 2;
    }
  }
  // Custom modifier shorthand: "Allocates <Notable>" + "X% increased/reduced Defences" (global Armour, Evasion, Energy Shield)
  const customAllocatedNodeIds = new Set<number>();
  for (const cl of customModLines) {
    const mAlloc = cl.match(/^Allocates\s+(.+)$/i);
    if (mAlloc) {
      const targetLower = mAlloc[1]!.trim().toLowerCase();
      for (const node of Object.values(tree.nodes)) {
        if (
          node.name.en.trim().toLowerCase() === targetLower &&
          !activeTreeNodes.has(node.id) &&
          !customAllocatedNodeIds.has(node.id)
        ) {
          customAllocatedNodeIds.add(node.id);
          const allocStats = (node.stats ?? []).flatMap((s) => s.split(/\r?\n/)).map((s) => s.trim()).filter(Boolean);
          if (allocStats.length > 0) {
            db.addMods(parseModLines(allocStats, `Custom Modifiers (Allocates ${node.name.en})`));
            if (allocStats.some((s) => /Enemies .* are Covered in Ash/i.test(s))) {
              db.addMod({
                name: 'EnemyCoveredInAshAuto',
                type: 'FLAG',
                value: true,
                flags: 0,
                keywordFlags: 0,
                source: `Custom Modifiers (Allocates ${node.name.en})`,
              });
            }
          }
          break;
        }
      }
      continue;
    }
    if (/^Your Lucky or Unlucky effects are instead Unexciting$/i.test(cl)) {
      db.addMod({ name: 'Unexciting', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: 'Custom Modifiers' });
      continue;
    }
    const mDef = cl.match(/^(\d+)% (increased|reduced) (?:global )?defences$/i);
    if (mDef) {
      const alreadyHas = parsedCustomAffixMods.some(
        (m) => m.name === 'EnergyShield' && m.type === 'INC' && Math.abs(Number(m.value)) === Number(mDef[1]),
      );
      if (!alreadyHas) {
        const v = (mDef[2]!.toLowerCase() === 'reduced' ? -1 : 1) * Number(mDef[1]);
        db.addMod({ name: 'Armour', type: 'INC', value: v, flags: 0, keywordFlags: 0, source: 'Custom Modifiers' });
        db.addMod({ name: 'Evasion', type: 'INC', value: v, flags: 0, keywordFlags: 0, source: 'Custom Modifiers' });
        db.addMod({ name: 'EnergyShield', type: 'INC', value: v, flags: 0, keywordFlags: 0, source: 'Custom Modifiers' });
      }
    }
  }

  // 4. Pool-Zeroing Keystones/Uniques + Global Auras, Curses/Marks, Persistent Buffs & Watcher's Eye
  const keystonePoolResult = applyPoolZeroingAndKeystoneRules({
    game: build.game,
    db,
    allocatedNodes: allAllocatedNodeDefs,
    equippedItems: nonFlaskEquippedForUniques,
    socketedJewels: activeSocketedJewels,
    baseMaxBlockChance: ruleset.maxBlockChance,
  });

  const customAuraEffect = 0;
  const customCurseEffect = 0;

  const auraMinionDb = new ModDB();
  const auraEnemyDb = new ModDB();
  const mainActiveDefs = initialMainGroup?.gems.filter((gem) => gem.enabled)
    .map((gem) => getGemById(build.game, gem.gemId))
    .filter((def): def is NonNullable<typeof def> => def?.category === 'active') ?? [];
  const mainHitDef = mainActiveDefs[(initialMainGroup?.mainActiveSkillIndex ?? 1) - 1] ?? mainActiveDefs[0];
  if (mainHitDef && (mainHitDef.modFlags & ModFlag.Hit) !== 0 &&
    !mainHitDef.tags.some((tag) => /^(minion|totem|trap|mine|trigger|meta)$/i.test(tag))) {
    // Upstream combat calculations assume a self-used main skill has hit
    // recently; the explicit configuration below can still override it.
    db.setCondition('HitRecently', true);
  }
  if (necromanticAegisMods.length > 0) {
    auraMinionDb.addMods(necromanticAegisMods);
  }
  if (cfg.importedPartyMods && cfg.importedPartyMods.length > 0) {
    for (const pm of cfg.importedPartyMods) {
      if (pm.target === 'enemy') {
        auraEnemyDb.addMod(pm);
      } else {
        db.addMod(pm);
      }
    }
  }
  // Boss & Pinnacle enemy context conditions + PoE 2 Unique Boss curse/exposure penalties
  if (cfg.enemyIsBoss !== 'None') {
    auraEnemyDb.setCondition('RareOrUnique', true);
    db.setCondition('EnemyRareOrUnique', true);
    db.setCondition('EnemyUnique', true);
    db.setMultiplier('EnemyPower', 20);
    if (cfg.enemyIsBoss === 'Pinnacle') {
      auraEnemyDb.setCondition('PinnacleBoss', true);
      db.setCondition('EnemyPinnacleBoss', true);
    }
    if (build.game === 'poe2') {
      auraEnemyDb.setCondition('Unique', true);
      auraEnemyDb.addMod({
        name: 'CurseEffectOnSelf',
        type: 'MORE',
        value: -50,
        flags: 0,
        keywordFlags: 0,
        source: 'Unique Boss',
      });
      auraEnemyDb.addMod({
        name: 'ExposureEffectOnSelf',
        type: 'MORE',
        value: -50,
        flags: 0,
        keywordFlags: 0,
        source: 'Unique Boss',
      });
    }
    if (cfg.rawInputs?.__enemyIsUber) {
      auraEnemyDb.addMod({
        name: 'DamageTaken',
        type: 'MORE',
        value: -70,
        flags: 0,
        keywordFlags: 0,
        source: 'Uber Pinnacle Boss',
      });
    }
  }

  // Populate generic PoB <ConfigSet><Input> Conditions & Multipliers BEFORE Aura/Buff & Stat evaluation
  if (build.game === 'poe1' && cfg.rawInputs?.bloodSandStance !== 'SAND') {
    db.setCondition('BloodStance', true);
    auraEnemyDb.setCondition('BloodStance', true);
  } else if (build.game === 'poe1' && cfg.rawInputs?.bloodSandStance === 'SAND') {
    db.setCondition('SandStance', true);
    auraEnemyDb.setCondition('SandStance', true);
  }
  if (cfg.rawInputs?.bannerPlanted) {
    db.setCondition('BannerPlanted', true);
    if (build.game === 'poe1') {
      const maxValour = 50 + db.sum('BASE', ['MaximumValour', 'MaxValour']);
      const rawValour =
        typeof cfg.rawInputs.bannerValour === 'number' ? cfg.rawInputs.bannerValour : maxValour;
      const effValour = Math.max(0, Math.min(maxValour, rawValour));
      db.setMultiplier('ValourStacks', effValour);
      db.setMultiplier('BannerValour', effValour);
    }
  }
  if (build.game === 'poe1') {
    if (cfg.rawInputs?.Unbound) {
      db.setCondition('Unbound', true);
    }
    if (cfg.rawInputs?.bladestormInBloodstorm) {
      db.setCondition('BladestormInBloodstorm', true);
    }
    if (cfg.rawInputs?.bladestormInSandstorm) {
      db.setCondition('BladestormInSandstorm', true);
    }
    if (typeof cfg.rawInputs?.barkskinStacks === 'number') {
      const bs = Math.max(0, Math.min(10, cfg.rawInputs.barkskinStacks));
      db.setMultiplier('BarkskinStacks', bs);
      db.setMultiplier('MissingBarkskinStacks', 10 - bs);
    }
  }
  if (build.game === 'poe1' && Number(cfg.rawInputs?.multiplierLinkedTargets ?? 0) > 0 &&
      initialMainGroup?.gems.some((gem) => gem.enabled &&
        ((getGemById('poe1', gem.gemId)?.modFlags ?? 0) & ModFlag.Attack))) {
    db.setCondition('HaveLinkedTarget', true);
  }
  if (build.game === 'poe1' && Number(cfg.rawInputs?.multiplierNearbyAlly ?? 0) > 0 &&
      initialMainGroup?.gems.some((gem) => gem.enabled &&
        ((getGemById('poe1', gem.gemId)?.modFlags ?? 0) & ModFlag.Attack))) {
    db.setCondition('HaveNearbyAlly', true);
  }
  const prideMaxEffect = cfg.rawInputs?.prideEffect === 'MAX';
  if (build.game === 'poe1') {
    // PoB1 CalcPerform publishes active minion limits before evaluating
    // per-minion player modifiers (including the Umbral Army bloodline).
    const neededLimits = new Set<string>();
    for (const [, mods] of db.entriesByPrefix('')) {
      for (const mod of mods) {
        for (const tag of mod.tags ?? []) {
          if (tag.type === 'PerStat' && /^Active(?:RagingSpirit|Skeleton|Zombie|Spectre|Phantasm)Limit$/.test(tag.stat)) {
            neededLimits.add(tag.stat);
          }
        }
      }
    }
    const activeLimits = new Map<string, number>();
    if (neededLimits.size > 0) {
      for (const group of build.skills) {
        if (!group.enabled) continue;
        if (group.slot?.includes('Weapon') && group.slot.includes('Swap') !== (build.activeWeaponSet === 2)) continue;
        const item = group.slot && build.equipped[group.slot] ? build.items[build.equipped[group.slot]!] : undefined;
        const socketed = item ? parseSocketedGemBonuses([...item.implicits, ...item.explicits]) : [];
        for (const gem of group.gems) {
          if (!gem.enabled) continue;
          const def = getGemById('poe1', gem.gemId);
          if (!def) continue;
          const bonus = resolveGemBonuses(def, db, socketed);
          const level = Math.max(1, Math.min(40, gem.level + bonus.levelBonus));
          const compiled = resolveGemLevelEntry(def, level)?.compiledMods ?? def.compiledMods ?? [];
          const limitMods = compiled.filter((m) => neededLimits.has(m.name));
          if (limitMods.length === 0) continue;
          const limitDb = db.clone();
          for (const support of group.gems) {
            if (!support.enabled) continue;
            const supportDef = getGemById('poe1', support.gemId);
            if (!supportDef || supportDef.category !== 'support') continue;
            const supportBonus = resolveGemBonuses(supportDef, db, socketed);
            const supportLevel = Math.max(1, Math.min(40, support.level + supportBonus.levelBonus));
            const supportMods = (resolveGemLevelEntry(supportDef, supportLevel)?.compiledMods ?? supportDef.compiledMods ?? [])
              .filter((m) => m.name === 'ActiveMinionLimit');
            injectCompiledGemMods(limitDb, new ModDB(), new ModDB(), supportMods, 'Minion Limit Support', { game: 'poe1' });
          }
          const quality = Math.max(0, gem.quality + bonus.qualityBonus);
          const qualityMods = (def.qualityCompiledMods ?? [])
            .filter((m) => neededLimits.has(m.name) && typeof m.value === 'number')
            .map((m) => ({ ...m, value: Number(m.value) * quality }));
          injectCompiledGemMods(limitDb, new ModDB(), new ModDB(), [...limitMods, ...qualityMods], 'Active Minion Limits', { game: 'poe1' });
          for (const stat of new Set(limitMods.map((m) => m.name))) {
            const count = Math.max(0, Math.floor(limitDb.calcStat(stat).total * limitDb.more('ActiveMinionLimit')));
            activeLimits.set(stat, Math.max(activeLimits.get(stat) ?? 0, count));
          }
        }
      }
      for (const stat of neededLimits) db.setStat(stat, activeLimits.get(stat) ?? 0);
    }
  }
  db.setCondition('PrideMaxEffect', prideMaxEffect);
  auraEnemyDb.setCondition('PrideMaxEffect', prideMaxEffect);
  if (db.sum('BASE', 'FewerEnemiesToBeSurrounded') >= 5) {
    db.setCondition('Surrounded', true);
  }
  if (cfg.rawInputs) {
    let risingTempestCount = 0;
    for (const [rawKey, rawVal] of Object.entries(cfg.rawInputs)) {
      if (typeof rawVal === 'boolean') {
        if (rawKey.startsWith('conditionEnemy') && rawKey.length > 'conditionEnemy'.length) {
          const enemyVar = rawKey.slice('conditionEnemy'.length);
          // PoE 2 Exposure conditions are gated on CanApply<El>Exposure in applyPoe2ExposureCfg (CalcPerform.lua:472-485)
          if (
            build.game === 'poe2' &&
            (enemyVar === 'FireExposure' || enemyVar === 'ColdExposure' || enemyVar === 'LightningExposure')
          ) {
            continue;
          }
          db.setCondition(`Enemy${enemyVar}`, rawVal);
          auraEnemyDb.setCondition(enemyVar, rawVal);
          if (enemyVar === 'OnProfaneGround' && rawVal && build.game === 'poe1') {
            auraEnemyDb.addMod({
              name: 'CurseEffectOnSelf', type: 'INC', value: 10,
              flags: 0, keywordFlags: 0, source: 'Profane Ground',
              tags: [{ type: 'Condition', var: 'OnProfaneGround' }],
            });
            auraEnemyDb.addMod({
              name: 'SelfCritChance', type: 'INC', value: 100,
              flags: 0, keywordFlags: 0, source: 'Profane Ground',
              tags: [{ type: 'Condition', var: 'OnProfaneGround' }],
            });
          } else if (enemyVar === 'Ignited' && rawVal) {
            db.setCondition('EnemyBurning', true);
            auraEnemyDb.setCondition('Burning', true);
          } else if (enemyVar === 'CriticalWeakness' && rawVal && build.game === 'poe2') {
            const cwStacks =
              typeof cfg.rawInputs.enemyCriticalWeaknessStacks === 'number'
                ? cfg.rawInputs.enemyCriticalWeaknessStacks
                : 20;
            const cwCrit = Math.max(0, Math.min(20, cwStacks)) / 2;
            if (cwCrit > 0) {
              auraEnemyDb.addMod({
                name: 'SelfCritChance',
                type: 'BASE',
                value: cwCrit,
                flags: 0,
                keywordFlags: 0,
                source: 'Critical Weakness',
              });
            }
          } else if (enemyVar === 'CoveredInAsh' && rawVal && !(build.game === 'poe1' &&
              initialMainGroup?.gems.some((gem) => gem.enabled &&
                ((getGemById('poe1', gem.gemId)?.modFlags ?? 0) & ModFlag.Attack)) &&
              auraEnemyDb.calcStat('FireDamageTaken').sources.some((source) => /covered in ash/i.test(source.source)))) {
            auraEnemyDb.addMod({
              name: 'FireDamageTaken',
              type: 'INC',
              value: 20,
              flags: 0,
              keywordFlags: 0,
              source: 'Covered in Ash',
            });
          } else if (enemyVar === 'CoveredInFrost' && rawVal) {
            auraEnemyDb.addMod({
              name: 'ColdDamageTaken',
              type: 'INC',
              value: 20,
              flags: 0,
              keywordFlags: 0,
              source: 'Covered in Frost',
            });
          } else if (enemyVar === 'Brittle' && rawVal && build.game === 'poe1') {
            const brittleVal =
              typeof cfg.rawInputs.conditionBrittleEffect === 'number'
                ? Math.max(0, Math.min(6, cfg.rawInputs.conditionBrittleEffect))
                : 6;
            if (brittleVal > 0) {
              auraEnemyDb.addMod({
                name: 'SelfCritChance',
                type: 'BASE',
                value: brittleVal,
                flags: 0,
                keywordFlags: 0,
                source: 'Brittle',
              });
            }
          } else if (enemyVar === 'OnBrittleGround' && rawVal && build.game === 'poe1') {
            auraEnemyDb.setCondition('Brittle', true);
            db.setCondition('EnemyBrittle', true);
            if (!cfg.rawInputs.conditionEnemyBrittle) {
              auraEnemyDb.addMod({
                name: 'SelfCritChance',
                type: 'BASE',
                value: 2,
                flags: 0,
                keywordFlags: 0,
                source: 'Brittle Ground',
              });
            }
          } else if (enemyVar === 'Scorched' && rawVal && build.game === 'poe1') {
            const scorchVal =
              typeof cfg.rawInputs.conditionScorchedEffect === 'number'
                ? Math.max(0, Math.min(30, cfg.rawInputs.conditionScorchedEffect))
                : 30;
            if (scorchVal > 0) {
              for (const r of ['FireResist', 'ColdResist', 'LightningResist'] as const) {
                auraEnemyDb.addMod({
                  name: r,
                  type: 'BASE',
                  value: -scorchVal,
                  flags: 0,
                  keywordFlags: 0,
                  source: 'Scorched',
                });
              }
            }
          } else if (enemyVar === 'OnScorchedGround' && rawVal && build.game === 'poe1') {
            auraEnemyDb.setCondition('Scorched', true);
            db.setCondition('EnemyScorched', true);
            if (!cfg.rawInputs.conditionEnemyScorched) {
              for (const r of ['FireResist', 'ColdResist', 'LightningResist'] as const) {
                auraEnemyDb.addMod({
                  name: r,
                  type: 'BASE',
                  value: -10,
                  flags: 0,
                  keywordFlags: 0,
                  source: 'Scorched Ground',
                });
              }
            }
          }
        } else if (rawKey === 'conditionOldSpear' && rawVal) {
          db.setCondition('SpearOlderThanHalfSecond', true);
        } else if (rawKey.startsWith('condition') && rawKey.length > 'condition'.length) {
          // Charge-consumption bonuses require the matching enabled flask;
          // obsolete presence checkboxes alone must not grant those bonuses.
          if (!(build.game === 'poe1' && initialMainGroup?.gems.some((gem) =>
            gem.enabled && ((getGemById('poe1', gem.gemId)?.modFlags ?? 0) & ModFlag.Attack)) &&
            /^conditionHave(?:Diamond|Bismuth|Amethyst)Flask$/.test(rawKey))) {
            db.setCondition(rawKey.slice('condition'.length), rawVal);
          } else {
            const flaskType = rawKey.slice('conditionHave'.length).replace(/Flask$/, ' Flask');
            db.setCondition(rawKey.slice('condition'.length), Object.entries(build.equipped).some(([slot, id]) =>
              /^Flask \d$/.test(slot) && build.activeFlaskSlots?.[slot as EquipmentSlotId] === true &&
              build.items[id!]?.baseName === flaskType));
          }
          if (rawKey === 'conditionHitMeleeRecently') {
            db.setCondition('HitWithMeleeAttackRecently', rawVal);
          }
        } else if (
          (rawKey === 'risingTempestLightning' ||
            rawKey === 'risingTempestCold' ||
            rawKey === 'risingTempestFire') &&
          rawVal
        ) {
          risingTempestCount += 1;
        } else if (rawKey === 'momentumDamage' && rawVal) {
          db.setCondition('Moved2m', true);
        } else if (rawKey === 'parryActive' && rawVal) {
          db.setCondition('ParryActive', true);
        } else if (rawKey === 'onLeyline' && rawVal) {
          db.setCondition('OnLeyline', true);
        } else if (rawKey.startsWith('buff') && rawKey.length > 'buff'.length) {
          db.setCondition(rawKey.slice('buff'.length), rawVal);
          if (rawKey === 'buffUnholyMight' && rawVal) {
            if (build.game === 'poe1') {
              db.addMod({
                name: 'PhysicalDamageConvertToChaos',
                type: 'BASE',
                value: 100,
                flags: 0,
                keywordFlags: 0,
                source: 'Unholy Might',
              });
            } else {
              db.addMod({
                name: 'DamageGainAsChaos',
                type: 'BASE',
                value: 30,
                flags: 0,
                keywordFlags: 0,
                source: 'Chaotic Might',
              });
            }
          } else if (rawKey === 'buffDiamondShrine' && rawVal) {
            db.addMod({
              name: 'DiamondShrineCrit',
              type: 'FLAG',
              value: true,
              flags: 0,
              keywordFlags: 0,
              source: 'Diamond Shrine',
            });
          } else if (rawKey === 'buffMassiveShrine' && rawVal) {
            db.addMod({ name: 'ShrineBuff:Massive', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, source: 'Massive Shrine' });
          } else if (rawKey === 'buffBrutalShrine' && rawVal) {
            db.addMod({ name: 'ShrineBuff:Brutal', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, source: 'Brutal Shrine' });
          } else if (rawKey === 'buffAccelerationShrine' && rawVal) {
            db.addMod({ name: 'ShrineBuff:Acceleration', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, source: 'Acceleration Shrine' });
          } else if (rawKey === 'buffImpenetrableShrine' && rawVal) {
            db.addMod({ name: 'ShrineBuff:Impenetrable', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, source: 'Impenetrable Shrine' });
          } else if (rawKey === 'buffResistanceShrine' && rawVal) {
            db.addMod({ name: 'ShrineBuff:Resistance', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, source: 'Resistance Shrine' });
          } else if (rawKey === 'buffAdrenaline' && rawVal) {
            db.addMod({ name: 'Damage', type: 'INC', value: 100, flags: 0, keywordFlags: 0, source: 'Adrenaline' });
            db.addMod({ name: 'Speed', type: 'INC', value: 25, flags: ModFlag.Attack, keywordFlags: 0, source: 'Adrenaline' });
            db.addMod({ name: 'Speed', type: 'INC', value: 25, flags: ModFlag.Spell, keywordFlags: 0, source: 'Adrenaline' });
            db.addMod({ name: 'MovementSpeed', type: 'INC', value: 25, flags: 0, keywordFlags: 0, source: 'Adrenaline' });
            db.addMod({ name: 'PhysDamageReduction', type: 'BASE', value: 10, flags: 0, keywordFlags: 0, source: 'Adrenaline' });
          }
        } else if (rawKey === 'brandAttachedToEnemy' && rawVal) {
          db.setCondition('TargetingBrandedEnemy', true);
        } else if (rawKey === 'infusedChannellingInfusion' && rawVal) {
          db.setCondition('InfusionActive', true);
        } else if (rawKey === 'arcaneCloakUsedRecentlyCheck' && rawVal) {
          db.setCondition('ArcaneCloakUsedRecently', true);
        }
      } else if (typeof rawVal === 'number') {
        if (rawKey.startsWith('multiplier') && rawKey.length > 'multiplier'.length) {
          const multVar = rawKey.slice('multiplier'.length);
          db.setMultiplier(multVar, rawVal);
          db.setStat(multVar, rawVal);
          if (multVar.endsWith('Count') && multVar.length > 5) {
            const baseVar = multVar.slice(0, -5);
            db.setMultiplier(baseVar, rawVal);
            db.setStat(baseVar, rawVal);
          }
          if (multVar === 'PoisonOnEnemy') {
            db.setMultiplier('PoisonStacks', rawVal);
          } else if (multVar === 'IncisionStackCount' || multVar === 'IncisionStack') {
            const clampedIncision = Math.min(10, Math.max(0, rawVal));
            db.setMultiplier('IncisionStack', clampedIncision);
            auraEnemyDb.setMultiplier('IncisionStack', clampedIncision);
          } else if (multVar === 'NearbyEnemies' && rawVal === 1) {
            db.setCondition('OnlyOneNearbyEnemy', true);
            db.setCondition('AtMostOneNearbyRareOrUniqueEnemy', true);
          } else if (multVar === 'StationarySeconds' && rawVal > 0) {
            db.setCondition('Stationary', true);
          } else if (multVar === 'NonVaalSummonedMinion') {
            if (cfg.rawInputs?.multiplierSummonedMinion === undefined) {
              db.setMultiplier('SummonedMinion', rawVal);
              db.setStat('SummonedMinion', rawVal);
            }
          }
        } else if (rawKey === 'enemyMultiplierEnemyPresenceSeconds') {
          db.setMultiplier('PresenceSeconds', rawVal);
          db.setStat('PresenceSeconds', rawVal);
          auraEnemyDb.setMultiplier('EnemyPresenceSeconds', rawVal);
        } else if (rawKey === 'conditionEnemyChilledEffect') {
          db.setMultiplier('EnemyChillEffect', rawVal);
        } else if (rawKey === 'aspectOfTheSpiderWebStacks') {
          auraEnemyDb.setMultiplier('SpiderWeb', rawVal);
        } else if (rawKey === 'frostShieldStages') {
          db.setMultiplier('FrostShieldStage', rawVal);
        } else if (rawKey === 'sigilOfPowerStages') {
          db.setMultiplier('SigilOfPowerStage', rawVal);
        } else if (rawKey === 'intensifyIntensity') {
          db.setMultiplier('Intensity', rawVal);
        } else if (rawKey === 'overrideCruelty') {
          db.setMultiplier('Cruelty', Math.min(40, Math.max(0, rawVal)));
        } else if (rawKey === 'configResonanceCount') {
          const effRes =
            build.game === 'poe2'
              ? Math.max(0, Math.min(10, rawVal > 10 ? Math.floor(rawVal / 30) : rawVal))
              : Math.max(0, Math.min(50, rawVal));
          db.setMultiplier('ResonanceCount', effRes);
          db.setStat('ResonanceCount', effRes);
        } else if (rawKey === 'configUnholyResonanceCount') {
          const effURes = Math.max(0, Math.min(50, rawVal));
          db.setMultiplier('UnholyResonanceCount', effURes);
          db.setStat('UnholyResonanceCount', effURes);
          db.setMultiplier('ResonanceCount', effURes);
          db.setStat('ResonanceCount', effURes);
        } else if (rawKey === 'BrandsAttachedToEnemy') {
          db.setMultiplier('BrandsAttachedToEnemy', rawVal);
          if (rawVal > 0) db.setCondition('TargetingBrandedEnemy', true);
        } else if (rawKey === 'SecondsSinceInevitableCrit') {
          db.setMultiplier('SecondsSinceInevitableCrit', rawVal);
          if (rawVal < 4) {
            db.setCondition('CritRecently', true);
            db.setCondition('SkillCritRecently', true);
          }
        } else if (rawKey === 'incisionConsumedRecently') {
          db.setMultiplier('IncisionConsumedRecently', rawVal);
        } else if (rawKey === 'windDancerStacks') {
          db.setMultiplier('WindDancerStacks', rawVal);
        } else if (rawKey === 'purpleFlameStacks') {
          db.setMultiplier('PurpleFlamesCount', Math.min(10, Math.max(0, rawVal)));
        } else if (rawKey === 'TotemsSummoned') {
          db.setMultiplier('SummonedTotem', rawVal);
          db.setMultiplier('TotemsSummoned', rawVal);
        }
      } else if (typeof rawVal === 'string') {
        if (rawKey === 'prideEffect' && rawVal.toUpperCase() === 'MAX') {
          db.setCondition('PrideMaxEffect', true);
          auraEnemyDb.setCondition('PrideMaxEffect', true);
        } else if (rawKey === 'warcryMode' && rawVal.toUpperCase() === 'MAX') {
          db.setCondition('WarcryMaxHit', true);
        } else if (rawKey === 'bloodSandStance') {
          if (rawVal.toUpperCase() === 'SAND') {
            db.setCondition('SandStance', true);
            db.setCondition('BloodStance', false);
          } else if (rawVal.toUpperCase() === 'BLOOD') {
            db.setCondition('BloodStance', true);
            db.setCondition('SandStance', false);
          }
        }
      }
    }
    if (risingTempestCount > 0) {
      db.setMultiplier('DifferentElementalSkillUsedRecently', risingTempestCount);
    }
  }
  // PoB 1 ConfigOptions.lua:342: `targetBrandedEnemy` (`Condition:TargetingBrandedEnemy`) has `defaultState = true`.
  if (
    build.game === 'poe1' &&
    cfg.rawInputs?.targetBrandedEnemy !== false &&
    cfg.rawInputs?.brandAttachedToEnemy !== false
  ) {
    db.setCondition('TargetingBrandedEnemy', true);
  }
  // Pre-set stance & stage multipliers from enabled persistent skills before evaluateAurasAndWatchersEye
  for (const grp of build.skills) {
    if (!grp.enabled) continue;
    for (const gm of grp.gems) {
      if (!gm.enabled) continue;
      const gd = getGemById(build.game, gm.gemId);
      if (!gd) continue;
      const gn = gd.name.en.trim().toLowerCase();
      if (gn === 'blood and sand' || gn === 'flesh and stone') {
        const sp = gm.skillPart ?? grp.skillPart ?? 1;
        if (sp === 2) {
          db.setCondition('SandStance', true);
          db.setCondition('BloodStance', false);
        } else {
          db.setCondition('BloodStance', true);
          db.setCondition('SandStance', false);
        }
      } else if (gn === 'wind dancer' && build.game === 'poe2') {
        const rawWd = Number(
          cfg.rawInputs?.windDancerStacks ??
            cfg.rawInputs?.multiplierWindDancerStacks ??
            cfg.rawInputs?.multiplierWindDancerStage ??
            (gm.count !== undefined ? gm.count : 0),
        );
        const wdStacks = Number.isFinite(rawWd) ? Math.min(6, Math.max(0, Math.round(rawWd))) : 0;
        db.setMultiplier('WindDancerStage', wdStacks);
        db.setMultiplier('WindDancerStacks', wdStacks);
      } else if (gn === 'scavenged plating' && build.game === 'poe2') {
        const rawSp = Number(
          cfg.rawInputs?.scavengedPlatingStacks ??
            cfg.rawInputs?.multiplierScavengedPlatingStacks ??
            cfg.rawInputs?.multiplierScavengedPlatingStack ??
            (gm.count !== undefined ? gm.count : 0),
        );
        const spStacks = Number.isFinite(rawSp) ? Math.min(12, Math.max(0, Math.round(rawSp))) : 0;
        db.setMultiplier('ScavengedPlatingStack', spStacks);
        db.setMultiplier('ScavengedPlatingStacks', spStacks);
      } else if (gn === 'trinity') {
        const defaultRes = build.game === 'poe2' ? 0 : 50;
        const rawRes = Number(cfg.rawInputs?.configResonanceCount ?? defaultRes);
        const effRes =
          build.game === 'poe2'
            ? cfg.rawInputs?.configResonanceCount === undefined
              ? 0
              : Math.max(0, Math.min(10, rawRes > 10 ? Math.floor(rawRes / 30) : Math.floor(rawRes)))
            : Math.max(0, Math.min(50, Number.isFinite(rawRes) ? rawRes : defaultRes));
        db.setMultiplier('ResonanceCount', effRes);
        db.setStat('ResonanceCount', effRes);
      } else if (gn === 'demon form' && build.game === 'poe2' && cfg.rawInputs?.inDemonForm !== false) {
        db.setCondition('DemonForm', true);
        db.setCondition('Shapeshifted', true);
        const dfStacks = Number(cfg.rawInputs?.demonFormStacks ?? 10);
        db.setMultiplier('DemonFlameStacks', Number.isFinite(dfStacks) && dfStacks > 0 ? dfStacks : 10);
      } else if (build.game === 'poe1' && gn === 'ambush' && gm.enableGlobal1 !== false) {
        const buffItem = grp.slot && build.equipped[grp.slot] ? build.items[build.equipped[grp.slot]!] : undefined;
        const buffLevel = resolveEffectiveBuffGemLevel(gd, gm, grp, db,
          (id) => getGemById('poe1', id), buffItem);
        const buffMods = resolveGemLevelEntry(gd, buffLevel)?.compiledMods ?? gd.compiledMods ?? [];
        let quality = gm.quality + db.sum('BASE', 'GemQuality');
        for (const support of grp.gems) {
          if (!support.enabled) continue;
          const supportDef = getGemById('poe1', support.gemId);
          if (supportDef?.name.en !== 'Enhance') continue;
          for (const mod of resolveGemLevelEntry(supportDef, support.level)?.compiledMods ?? []) {
            if (mod.name === 'SupportedGemQuality' && typeof mod.value === 'number') quality += mod.value;
          }
        }
        const effect = Math.max(0, 1 + db.sum('INC', ['BuffEffect', 'BuffEffectOnSelf']) / 100) *
          db.more(['BuffEffect', 'BuffEffectOnSelf']);
        for (const mod of buffMods) {
          if ((mod.name !== 'CritChance' && mod.name !== 'CritMultiplier') || typeof mod.value !== 'number') continue;
          db.addMod({ name: mod.name, type: 'BASE',
            value: (mod.value + (mod.name === 'CritChance' ? quality * 0.5 : 0)) * effect,
            flags: ModFlag.Attack | ModFlag.Melee, keywordFlags: 0, source: 'Skill: Ambush' });
        }
      } else if (
        build.game === 'poe1' &&
        gn === 'frost shield' &&
        Number(cfg.rawInputs?.frostShieldStages ?? 0) > 0
      ) {
        const fsStages = Math.min(4, Math.max(0, Math.round(Number(cfg.rawInputs?.frostShieldStages ?? 0))));
        const buffItem = grp.slot && build.equipped[grp.slot] ? build.items[build.equipped[grp.slot]!] : undefined;
        const fsLvl = resolveGemLevelEntry(gd, resolveEffectiveBuffGemLevel(gd, gm, grp, db,
          (id) => getGemById('poe1', id), buffItem));
        const fsCmods = fsLvl?.compiledMods ?? gd.compiledMods ?? [];
        const critMod = fsCmods.find((m) => m.name === 'CritChance' && m.type === 'BASE' && typeof m.value === 'number');
        if (critMod && typeof critMod.value === 'number' && fsStages > 0) {
          db.addMod({
            name: 'BaseCritChance',
            type: 'BASE',
            value: critMod.value * fsStages,
            flags: ModFlag.Spell,
            keywordFlags: 0,
            source: `Skill: Frost Shield (${fsStages} stages)`,
          });
        }
      } else if (
        build.game === 'poe1' &&
        gn === 'sigil of power' &&
        Number(cfg.rawInputs?.sigilOfPowerStages ?? 0) > 0
      ) {
        const spStages = Math.min(4, Math.max(0, Math.round(Number(cfg.rawInputs?.sigilOfPowerStages ?? 0))));
        const buffItem = grp.slot && build.equipped[grp.slot] ? build.items[build.equipped[grp.slot]!] : undefined;
        const spLvl = resolveGemLevelEntry(gd, resolveEffectiveBuffGemLevel(gd, gm, grp, db,
          (id) => getGemById('poe1', id), buffItem));
        const spCmods = spLvl?.compiledMods ?? gd.compiledMods ?? [];
        const lMinMod = spCmods.find((m) => m.name === 'LightningMin' && m.type === 'BASE' && typeof m.value === 'number');
        const lMaxMod = spCmods.find((m) => m.name === 'LightningMax' && m.type === 'BASE' && typeof m.value === 'number');
        if (lMinMod && lMaxMod && typeof lMinMod.value === 'number' && typeof lMaxMod.value === 'number' && spStages > 0) {
          db.addMod({
            name: 'LightningMin',
            type: 'BASE',
            value: lMinMod.value * spStages,
            flags: 0,
            keywordFlags: 0,
            source: `Skill: Sigil of Power (${spStages} stages)`,
          });
          db.addMod({
            name: 'LightningMax',
            type: 'BASE',
            value: lMaxMod.value * spStages,
            flags: 0,
            keywordFlags: 0,
            source: `Skill: Sigil of Power (${spStages} stages)`,
          });
        }
      } else if (
        build.game === 'poe1' &&
        (gn === 'molten shell' || gn === 'vaal molten shell') &&
        (gm.enableGlobal1 !== false || (gn === 'vaal molten shell' && gm.enableGlobal2 !== false))
      ) {
        // The base Molten Shell buff is the second global effect of the Vaal
        // gem, and receives the same socketed gem levels as other buffs.
        const msDef = gn === 'vaal molten shell' && gm.enableGlobal1 === false
          ? getGemById('poe1', 'poe1_moltenshell') ?? gd
          : gd;
        const buffItem = grp.slot && build.equipped[grp.slot] ? build.items[build.equipped[grp.slot]!] : undefined;
        const msLevel = resolveEffectiveBuffGemLevel(msDef, gm, grp, db,
          (id) => getGemById('poe1', id), buffItem);
        const msLvl = resolveGemLevelEntry(msDef, Math.max(1, Math.min(40, msLevel)));
        const msCmods = msLvl?.compiledMods ?? msDef.compiledMods ?? [];
        const flatArmMod = msCmods.find((m) => m.name === 'Armour' && m.type === 'BASE' && typeof m.value === 'number');
        if (flatArmMod && typeof flatArmMod.value === 'number' && flatArmMod.value > 0) {
          const buffEffMult = Math.max(0, 1 + db.sum('INC', 'BuffEffect') / 100) * db.more('BuffEffect');
          db.addMod({
            name: 'Armour',
            type: 'BASE',
            value: Math.floor(flatArmMod.value * buffEffMult + 1e-9),
            flags: 0,
            keywordFlags: 0,
            source: `Skill: ${gd.name.en}`,
          });
        }
      }
    }
  }

  // PoE 1 Warcry Player Buffs (when enabled and NOT linked to Autoexertion — aligned with PoB1 CalcPerform.lua:2476)
  if (build.game === 'poe1' && !db.flag('CannotGainWarcryBuffs')) {
    const appliedWarcryBuffs = new Set<string>();
    const hasRedbladeBanner = nonFlaskEquippedForUniques.some(
      (e) => e.item.name.trim().toLowerCase() === 'redblade banner',
    );
    const minWarcryPower = db.sum('BASE', 'MinimumWarcryPower');
    const baseEnemyPower = cfg.enemyIsBoss !== 'None' ? 20 : 5;
    const configuredPower = typeof cfg.rawInputs?.multiplierWarcryPower === 'number'
      ? cfg.rawInputs.multiplierWarcryPower
      : baseEnemyPower + db.sum('BASE', 'WarcryPower');
    const warcryPower = hasRedbladeBanner || db.flag('WarcryInfinitePower')
      ? Infinity
      : Math.max(configuredPower * Math.max(0, 1 + db.sum('INC', 'WarcryPower') / 100), minWarcryPower);
    const globalDurInc = db.sum('INC', 'Duration') + db.sum('INC', 'WarcryDuration');
    const globalDurMore = db.more('Duration') * db.more('WarcryDuration');
    const globalCdrInc = db.sum('INC', 'CooldownRecovery') + db.sum('INC', 'WarcryCooldownRecoveryRate');
    const warcryBuffEffMult =
      Math.max(0, 1 + db.sum('INC', ['BuffEffect', 'BuffEffectOnSelf', 'WarcryBuffEffect']) / 100) *
      db.more(['BuffEffect', 'BuffEffectOnSelf']);

    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      const hasAutoexertion = grp.gems.some((gm) => {
        if (!gm.enabled) return false;
        const d = getGemById('poe1', gm.gemId);
        return Boolean(d && d.name.en.trim().toLowerCase() === 'autoexertion');
      });
      if (hasAutoexertion) continue;

      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = getGemById('poe1', gm.gemId);
        if (!gd || gd.category !== 'active') continue;
        const gn = gd.name.en.trim().toLowerCase();
        if (appliedWarcryBuffs.has(gn)) continue;
        if (
          gn !== 'seismic cry' &&
          gn !== 'ancestral cry' &&
          gn !== 'infernal cry' &&
          gn !== 'intimidating cry' &&
          !(gn === 'vengeful cry' && initialMainGroup?.gems.some((gem) =>
            gem.enabled && (getGemById('poe1', gem.gemId)?.modFlags ?? 0) & ModFlag.Attack)) &&
          gn !== "battlemage's cry"
        ) {
          continue;
        }
        appliedWarcryBuffs.add(gn);
        const slotItem = grp.slot && build.equipped[grp.slot] ? build.items[build.equipped[grp.slot]!] : undefined;
        const timing = resolveWarcryBuffTiming(gd, gm, grp, db, (id) => getGemById('poe1', id), slotItem);
        const fullDur = timing.duration * Math.max(0, 1 + (globalDurInc + timing.durationInc) / 100) * globalDurMore * timing.durationMore;
        const actualCd = timing.cooldown / Math.max(0.1, 1 + (globalCdrInc + timing.cooldownInc) / 100) / timing.cooldownMore;
        const uptime =
          cfg.rawInputs?.warcryMode === 'MAX' ||
          (gn === 'vengeful cry' && db.getEvalContext().conditions.WarcryMaxHit)
            ? 1
            : Math.min(1, fullDur / Math.max(0.1, actualCd));
        const powerCap = gn === 'ancestral cry' ? 15 : gn === "battlemage's cry" ? 30 : 25;
        const powerBonus = Math.floor(Math.min(warcryPower, powerCap) / 5);
        const mult = warcryBuffEffMult * powerBonus * uptime;
        if (mult <= 0) continue;

        if (gn === 'vengeful cry') {
          db.addMod({ name: 'MaximumRage', type: 'BASE', value: Math.floor(25 * warcryBuffEffMult * uptime),
            flags: 0, keywordFlags: 0, source: 'Skill: Vengeful Cry' });
          db.addMod({ name: 'RageRegen', type: 'BASE', value: 3 * mult,
            flags: 0, keywordFlags: 0, source: 'Skill: Vengeful Cry' });
          db.addMod({ name: 'Condition:CanGainRage', type: 'FLAG', value: true,
            flags: 0, keywordFlags: 0, source: 'Skill: Vengeful Cry' });
        } else if (gn === 'seismic cry') {
          const armMore = Math.floor(5 * mult + 1e-9);
          if (armMore > 0) {
            db.addMod({ name: 'Armour', type: 'MORE', value: armMore, flags: 0, keywordFlags: 0, source: 'Skill: Seismic Cry' });
          }
        } else if (gn === 'ancestral cry') {
          const maxRes = Math.floor(1 * mult + 1e-9);
          const eleRes = Math.floor(5 * mult + 1e-9);
          if (maxRes > 0) {
            for (const mr of ['FireResistMax', 'ColdResistMax', 'LightningResistMax'] as const) {
              db.addMod({ name: mr, type: 'BASE', value: maxRes, flags: 0, keywordFlags: 0, source: 'Skill: Ancestral Cry' });
            }
          }
          if (eleRes > 0) {
            for (const er of ['FireResist', 'ColdResist', 'LightningResist'] as const) {
              db.addMod({ name: er, type: 'BASE', value: eleRes, flags: 0, keywordFlags: 0, source: 'Skill: Ancestral Cry' });
            }
          }
        } else if (gn === 'infernal cry') {
          const physAsFire = Math.floor(5 * mult + 1e-9);
          if (physAsFire > 0) {
            db.addMod({ name: 'PhysicalDamageGainAsFire', type: 'BASE', value: physAsFire, flags: 0, keywordFlags: 0, source: 'Skill: Infernal Cry' });
          }
        } else if (gn === 'intimidating cry') {
          const msInc = Math.floor(3 * mult + 1e-9);
          if (msInc > 0) {
            db.addMod({ name: 'MovementSpeed', type: 'INC', value: msInc, flags: 0, keywordFlags: 0, source: 'Skill: Intimidating Cry' });
          }
        } else if (gn === "battlemage's cry") {
          const baseCrit = Math.round(0.5 * mult * 100) / 100;
          if (baseCrit > 0) {
            db.addMod({ name: 'BaseCritChance', type: 'BASE', value: baseCrit, flags: ModFlag.Attack, keywordFlags: 0, source: "Skill: Battlemage's Cry" });
          }
        }
      }
    }
  }

  // PoE 2 Shapeshift Form inherent player buffs (Bear / Wolf / Wyvern on active main skill)
  if (build.game === 'poe2') {
    db.setCondition('BeenHitRecently', Boolean(cfg.rawInputs?.conditionBeenHitRecently));
  }
  if (build.game === 'poe2' && initialMainGroup) {
    for (const gm of initialMainGroup.gems) {
      if (!gm.enabled) continue;
      const gd = getGemById('poe2', gm.gemId);
      if (!gd || gd.category !== 'active') continue;
      const stLower = new Set((gd.skillTypes ?? []).map((t) => t.toLowerCase()));
      const nmLower = gd.name.en.trim().toLowerCase();
      if (
        stLower.has('bear') ||
        nmLower === 'maul' ||
        nmLower === 'walking calamity' ||
        nmLower === 'furious slam' ||
        nmLower === 'ferocious roar' ||
        nmLower === 'rampage'
      ) {
        db.setCondition('Shapeshifted', true);
        db.setCondition('BearForm', true);
        db.addMod({
          name: 'Armour',
          type: 'BASE',
          value: 10 + 10 * build.level,
          flags: 0,
          keywordFlags: 0,
          source: 'Bear Form',
        });
        db.addMod({
          name: 'ArmourAppliesToEle',
          type: 'BASE',
          value: 30,
          flags: 0,
          keywordFlags: 0,
          source: 'Bear Form',
        });
        break;
      } else if (
        stLower.has('wolf') ||
        nmLower === 'shred' ||
        nmLower === 'pounce' ||
        nmLower === 'lunar assault'
      ) {
        db.setCondition('Shapeshifted', true);
        db.setCondition('WolfForm', true);
        db.addMod({
          name: 'MovementSpeed',
          type: 'INC',
          value: 30,
          flags: 0,
          keywordFlags: 0,
          source: 'Wolf Form',
        });
        break;
      } else if (stLower.has('wyvern') || nmLower === 'rend' || nmLower === 'wing blast') {
        db.setCondition('Shapeshifted', true);
        db.setCondition('WyvernForm', true);
        break;
      }
    }
  }

  // PoB 1 XML maps Vaal aura/buff gems as enableGlobal1 = Vaal active, enableGlobal2 = Base aura (Data/Gems.lua),
  // whereas clusterAndReservation & multiPartAndMetaRuntime expect enableGlobal1 = Base, enableGlobal2 = Vaal.
  // Also deduplicate identical enabled Curse gems (keep highest level/quality) so duplicate copies (e.g. Lv20 + Lv1 Temporal Chains)
  // never double-stack on the enemy.
  const VAAL_DUAL_GLOBAL_NAMES = new Set([
    'vaal haste',
    'vaal grace',
    'vaal discipline',
    'vaal righteous fire',
    'vaal molten shell',
  ]);
  const bestCurseByName = new Map<string, { score: number; grpIdx: number; gemIdx: number }>();
  build.skills.forEach((grp, grpIdx) => {
    if (!grp.enabled) return;
    if (grp.weaponSets && grp.weaponSets.length > 0 && !grp.weaponSets.includes(build.activeWeaponSet)) return;
    grp.gems.forEach((gm, gemIdx) => {
      if (!gm.enabled) return;
      const gd = getGemById(build.game, gm.gemId);
      if (!gd || gd.category !== 'active') return;
      const tagsLower = new Set(gd.tags.map((t) => t.toLowerCase()));
      if (!tagsLower.has('curse') || tagsLower.has('mark')) return;
      const key = gd.name.en.trim().toLowerCase();
      const score = gm.level * 1000 + (gm.quality ?? 0);
      const prev = bestCurseByName.get(key);
      if (!prev || score > prev.score) {
        bestCurseByName.set(key, { score, grpIdx, gemIdx });
      }
    });
  });
  const normalizedSkillsForAuras = build.skills.map((grp, grpIdx) => ({
    ...grp,
    gems: grp.gems.map((gm, gemIdx) => {
      let nextGm = gm;
      if (gm.enabled) {
        const gd = getGemById(build.game, gm.gemId);
        if (gd && gd.category === 'active') {
          const tagsLower = new Set(gd.tags.map((t) => t.toLowerCase()));
          if (tagsLower.has('curse') && !tagsLower.has('mark')) {
            const best = bestCurseByName.get(gd.name.en.trim().toLowerCase());
            if (best && (best.grpIdx !== grpIdx || best.gemIdx !== gemIdx)) {
              nextGm = { ...nextGm, enabled: false };
            }
          }
          if (
            build.game === 'poe1' &&
            nextGm.enableGlobal1 !== undefined &&
            (nextGm.enableGlobal2 !== undefined || initialMainGroup?.gems.some((gem) =>
              gem.enabled && (getGemById('poe1', gem.gemId)?.modFlags ?? 0) & ModFlag.Attack)) &&
            VAAL_DUAL_GLOBAL_NAMES.has(gd.name.en.trim().toLowerCase())
          ) {
            nextGm = {
              ...nextGm,
              enableGlobal1: nextGm.enableGlobal2 ?? false,
              enableGlobal2: nextGm.enableGlobal1,
            };
          }
        }
      }
      return nextGm;
    }),
  }));
  const attackAuraMain = build.game === 'poe1' && Boolean(initialMainGroup?.gems.some((gem) =>
    gem.enabled && ((getGemById('poe1', gem.gemId)?.modFlags ?? 0) & ModFlag.Attack)));
  const attackAuraSkills = attackAuraMain ? normalizedSkillsForAuras.map((group) => {
    const swapped = group.slot?.endsWith('Swap') && build.activeWeaponSet === 1 ||
      (group.slot === 'Weapon 1' || group.slot === 'Weapon 2') && build.activeWeaponSet === 2;
    return { ...group, enabled: group.enabled && !swapped };
  }) : normalizedSkillsForAuras;
  if (attackAuraMain && Object.values(build.items).some((item) =>
      item.explicits.some((line) => /^Offering Skills Triggered this way also affect you$/i.test(line)))) {
    db.addMod({ name: 'OfferingsAffectPlayer', type: 'FLAG', value: true, flags: 0, keywordFlags: 0,
      source: 'Triggered Offerings affect you' });
  }
  if (build.game === 'poe2') db.setCondition('GemlingQuality', db.flag('GemlingQuality'));
  const auraEval = evaluateAurasAndWatchersEye({
    build: { ...build, skills: attackAuraSkills.filter((g) => g.source !== 'Mercenary') },
    playerDb: db,
    minionDb: auraMinionDb,
    enemyDb: auraEnemyDb,
    socketedJewels: activeSocketedJewels,
    extraAuraEffectPct: customAuraEffect,
    extraCurseEffectPct: customCurseEffect,
    mainWeaponType: mainWeaponResolved?.weaponType,
  });
  const totalSpiritReserved = auraEval.totalSpiritReserved;
  // Elemental Relics use monster-level aura gems, capped at minion level 85.
  // Their auras originate from the minion, so the player's outgoing aura effect does not apply.
  if (build.game === 'poe1' && initialMainGroup?.gems.some((gem) => gem.enabled &&
      ((getGemById('poe1', gem.gemId)?.modFlags ?? 0) & ModFlag.Attack))) {
    const relic = build.skills.filter((group) => group.enabled).flatMap((group) => group.gems)
      .find((gem) => gem.enabled && gem.gemId === 'poe1_summonelementalrelic' && gem.enableGlobal1 !== false);
    if (relic) {
      const minionLevel = Math.min(85, build.level);
      const auraLevel = Math.max(1, Math.floor((minionLevel - 30) / 2));
      const effect = Math.max(0, 1 + db.sum('INC', ['MinionAuraEffect', 'AuraEffectOnSelf']) / 100);
      const selected = relic.skillMinion ?? 'GuardianRelicAll';
      for (const [element, name] of [['Fire', 'Anger'], ['Cold', 'Hatred'], ['Lightning', 'Wrath']] as const) {
        if (selected !== 'GuardianRelicAll' && selected !== `GuardianRelic${element}`) continue;
        if (db.getEvalContext().conditions[`AffectedBy${name}`]) continue;
        const def = getGemById('poe1', `poe1_${name.toLowerCase()}`);
        if (!def) continue;
        for (const mod of resolveGemLevelEntry(def, auraLevel)?.compiledMods ?? def.compiledMods ?? []) {
          if (typeof mod.value !== 'number' || mod.target !== 'player') continue;
          const nextMod = (resolveGemLevelEntry(def, auraLevel + 1)?.compiledMods ?? [])
            .find((candidate) => candidate.name === mod.name && candidate.type === mod.type &&
              candidate.keywordFlags === mod.keywordFlags && candidate.flags === mod.flags);
          const value = mod.type === 'BASE' && /(?:Min|Max)$/.test(mod.name) &&
              typeof nextMod?.value === 'number' && minionLevel >= 30 && minionLevel % 2 === 1
            ? (mod.value + nextMod.value) / 2 : mod.value;
          db.addMod({ name: mod.name, type: mod.type, value: Math.floor(value * effect),
            flags: mod.flags ?? 0, keywordFlags: mod.keywordFlags ?? 0, source: `Elemental Relic: ${name}` });
        }
        db.setCondition(`AffectedBy${name}`, true);
      }
    }
  }


  // PoE 2 Item-granted Elemental Exposure on Hit (e.g. The Whispering Ice: 60% Exposure -> -30% on Boss)
  if (build.game === 'poe2') {
    const itemEleExp = db.max('ItemEleExposureOnHit') ?? 0;
    if (itemEleExp > 0) {
      for (const el of ['Fire', 'Cold', 'Lightning'] as const) {
        auraEnemyDb.addMod({
          name: `${el}Exposure`,
          type: 'MAX',
          value: itemEleExp,
          flags: 0,
          keywordFlags: 0,
          source: 'Item: Elemental Exposure on Hit',
        });
      }
    }
    // PoE 2 Pounce (Predator's Mark):
    // Neutralize when Pounce shares its skill group with another ACTIVE Mark skill (e.g. Freezing Mark,
    // NOT Mark of Siphoning II support!). MinionPresenceCount itself is computed directly in
    // clusterAndReservation.ts following PoB 2 CalcPerform.lua:1352-1356.
    const pounceGroups = build.skills.filter(
      (grp) =>
        grp.enabled &&
        (!grp.weaponSets || grp.weaponSets.length === 0 || grp.weaponSets.includes(build.activeWeaponSet)) &&
        grp.gems.some((gm) => gm.enabled && getGemById('poe2', gm.gemId)?.name.en.trim().toLowerCase() === 'pounce'),
    );
    if (pounceGroups.length > 0) {
      const pounceHasActiveOverrideMark = pounceGroups.every((grp) =>
        grp.gems.some((gm) => {
          if (!gm.enabled) return false;
          const gd = getGemById('poe2', gm.gemId);
          if (!gd || gd.category !== 'active') return false;
          const gn = gd.name.en.trim().toLowerCase();
          return gn !== 'pounce' && /\bmark\b/i.test(gn);
        }),
      );
      if (pounceHasActiveOverrideMark) {
        const predSources = auraEnemyDb
          .calcStat('DamageTaken')
          .sources.filter((s) => s.type === 'INC' && typeof s.value === 'number' && s.source.startsWith("Predator's Mark (Pounce"));
        for (const s of predSources) {
          const applied = s.value as number;
          auraEnemyDb.addMod({
            name: 'DamageTaken',
            type: 'INC',
            value: -applied,
            flags: 0,
            keywordFlags: 0,
            source: 'Pounce Active Mark Override Adjustment',
          });
        }
      }
    }
    // PoE 2 Freezing Mark (Buff: Gain 30% of Damage as Extra Cold Damage) & Active-Skill Exposure (e.g. Primal Strikes -50%)
    let hasPoe2FreezingMark = false;
    let hasAnyPoe2Curse = false;
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      if (grp.weaponSets && grp.weaponSets.length > 0 && !grp.weaponSets.includes(build.activeWeaponSet)) continue;
      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = getGemById('poe2', gm.gemId);
        if (!gd) continue;
        const gn = gd.name.en.trim().toLowerCase();
        if (gn === 'freezing mark') hasPoe2FreezingMark = true;
        if (gd.tags.some((t) => t.toLowerCase() === 'curse') && !gd.tags.some((t) => t.toLowerCase() === 'mark')) {
          hasAnyPoe2Curse = true;
        }
        // Propagate enemy Exposure from enabled active skills (e.g. Primal Strikes `Fire/Cold/LightningExposure: 50`)
        for (const cm of gd.compiledMods ?? []) {
          if (
            cm.target === 'enemy' &&
            typeof cm.value === 'number' &&
            cm.value > 0 &&
            (cm.name === 'FireExposure' || cm.name === 'ColdExposure' || cm.name === 'LightningExposure')
          ) {
            auraEnemyDb.addMod({
              name: cm.name,
              type: 'MAX',
              value: cm.value,
              flags: 0,
              keywordFlags: 0,
              source: `Skill: ${gd.name.en}`,
            });
          }
        }
      }
    }
    if (
      hasPoe2FreezingMark &&
      !db.calcStat('DamageGainAsCold').sources.some((s) => /freezing mark/i.test(s.source))
    ) {
      db.addMod({
        name: 'DamageGainAsCold',
        type: 'BASE',
        value: 30,
        flags: 0,
        keywordFlags: 0,
        source: 'Buff: Freezing Mark',
      });
    }
    if (hasAnyPoe2Curse) {
      const cursedTaken = db.sum('BASE', 'EnemyCursedDamageTaken');
      if (cursedTaken !== 0) {
        auraEnemyDb.addMod({
          name: 'DamageTaken',
          type: 'INC',
          value: cursedTaken,
          flags: 0,
          keywordFlags: 0,
          source: 'Enemies you Curse',
        });
      }
      for (const el of ['Fire', 'Cold', 'Lightning', 'Chaos', 'Elemental'] as const) {
        const cRes = db.sum('BASE', `EnemyCursed${el}Resist`);
        if (cRes !== 0) {
          if (el === 'Elemental') {
            for (const sub of ['Fire', 'Cold', 'Lightning'] as const) {
              auraEnemyDb.addMod({ name: `${sub}Resist`, type: 'BASE', value: cRes, flags: 0, keywordFlags: 0, source: 'Enemies you Curse' });
            }
          } else {
            auraEnemyDb.addMod({ name: `${el}Resist`, type: 'BASE', value: cRes, flags: 0, keywordFlags: 0, source: 'Enemies you Curse' });
          }
        }
      }
    }
    // PoE 2 Sigil of Power effective level scaling (includes +Spell / +All Skill levels from gear, e.g. Whispering Ice +9)
    let bestSigilGem: { level: number } | undefined;
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      if (grp.weaponSets && grp.weaponSets.length > 0 && !grp.weaponSets.includes(build.activeWeaponSet)) continue;
      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = getGemById('poe2', gm.gemId);
        if (gd && gd.name.en.trim().toLowerCase() === 'sigil of power') {
          if (!bestSigilGem || gm.level > bestSigilGem.level) bestSigilGem = { level: gm.level };
        }
      }
    }
    if (bestSigilGem) {
      const sigilStages = Math.min(
        4,
        Math.max(1, Math.round(Number(cfg.rawInputs?.sigilOfPowerStages ?? 1) || 1)),
      );
      const effSigilLv = Math.min(
        40,
        Math.max(
          1,
          bestSigilGem.level +
            Math.round(db.sum('BASE', ['GemLevel:all', 'GemLevel:spell', 'AllSkillGemLevel', 'SpellSkillGemLevel'])),
        ),
      );
      const perStageMore = 10 + Math.floor((effSigilLv - 1) / 4);
      const desiredSigilMore = perStageMore * sigilStages;
      const existingSigilMore = db
        .calcStat('Damage', ModFlag.Spell)
        .sources.filter((s) => s.type === 'MORE' && typeof s.value === 'number' && /sigil of power/i.test(s.source))
        .reduce((acc, s) => acc + (s.value as number), 0);
      if (desiredSigilMore > existingSigilMore) {
        const deltaMore = ((100 + desiredSigilMore) / Math.max(1, 100 + existingSigilMore) - 1) * 100;
        db.addMod({
          name: 'Damage',
          type: 'MORE',
          value: deltaMore,
          flags: ModFlag.Spell,
          keywordFlags: 0,
          source: `Sigil of Power (Lv.${effSigilLv} Stage ${sigilStages} Scaling)`,
        });
      }
    }
  }
  // PoE 1 Bonechill Support on chilling active skills (gated on Chilled/ChillingArea)
  // + Bear Trap (+25% Trap/Mine Damage Taken) + Mark the Prey + Temporal Chains Boss CurseEffect scaling (`CalcPerform.lua:3283`)
  if (build.game === 'poe1') {
    const alreadyHasBonechill = auraEnemyDb
      .calcStat('ColdDamageTaken')
      .sources.some((s) => s.type === 'INC' && /bonechill/i.test(s.source));
    const enemyChilledForBonechill = Boolean(
      cfg.enemyChilled ||
        cfg.rawInputs?.conditionEnemyChilled ||
        Number(cfg.rawInputs?.conditionEnemyChilledEffect ?? 0) > 0,
    );
    if (!alreadyHasBonechill) {
      let bestBonechillChillEff = 0;
      for (const grp of build.skills) {
        if (!grp.enabled) continue;
        let hasBonechillSup = false;
        let hasNonSkitterActive = false;
        let hasChillingAreaSkill = false;
        let groupChillEffInc = 0;
        for (const gm of grp.gems) {
          if (!gm.enabled) continue;
          const gd = getGemById('poe1', gm.gemId);
          if (!gd) continue;
          const gn = gd.name.en.trim().toLowerCase().replace(/\s+support$/i, '');
          if (gn === 'bonechill') {
            hasBonechillSup = true;
            groupChillEffInc += 25 + Math.max(0, gm.level - 1);
          } else if (gn === 'unbound ailments' || gn === 'awakened unbound ailments') {
            groupChillEffInc += 35 + Math.max(0, gm.level - 1);
          } else if (gd.category === 'active' && gn !== 'summon skitterbots') {
            hasNonSkitterActive = true;
            if (/^(?:vortex|creeping frost|cold snap|vaal cold snap|arctic armour|skitterbots)/i.test(gn)) {
              hasChillingAreaSkill = true;
            }
          }
        }
        if (hasBonechillSup && hasNonSkitterActive && (enemyChilledForBonechill || hasChillingAreaSkill)) {
          const cfgChill =
            typeof cfg.rawInputs?.conditionEnemyChilledEffect === 'number' && cfg.rawInputs.conditionEnemyChilledEffect > 0
              ? cfg.rawInputs.conditionEnemyChilledEffect
              : 0;
          const defaultChill = Math.floor(
            10 * Math.max(0, 1 + (groupChillEffInc + db.sum('INC', ['EnemyChillEffect', 'ChillEffect'])) / 100) + 1e-9,
          );
          const chillEff = Math.min(30, Math.max(cfgChill, defaultChill));
          if (chillEff > bestBonechillChillEff) bestBonechillChillEff = chillEff;
        }
      }
      if (bestBonechillChillEff > 0) {
        auraEnemyDb.addMod({
          name: 'ColdDamageTaken',
          type: 'INC',
          value: bestBonechillChillEff,
          flags: 0,
          keywordFlags: 0,
          source: 'Support: Bonechill',
        });
      }
    }
    // PoE 1 Bear Trap debuff: Enemies take 25% increased Damage from Trap or Mine Hits
    const hasBearTrap = build.skills.some(
      (grp) =>
        grp.enabled &&
        grp.gems.some((gm) => gm.enabled && getGemById('poe1', gm.gemId)?.name.en.trim().toLowerCase() === 'bear trap'),
    );
    if (
      hasBearTrap &&
      !auraEnemyDb.calcStat('DamageTaken').sources.some((s) => /bear trap/i.test(s.source))
    ) {
      auraEnemyDb.addMod({
        name: 'DamageTaken',
        type: 'INC',
        value: 25,
        flags: 0,
        keywordFlags: KeywordFlag.Trap,
        source: 'Debuff: Bear Trap',
      });
      auraEnemyDb.addMod({
        name: 'DamageTaken',
        type: 'INC',
        value: 25,
        flags: 0,
        keywordFlags: KeywordFlag.Mine,
        source: 'Debuff: Bear Trap',
      });
    }
    // PoE 1 Aspect of the Spider: 5% increased Damage Taken per Spider's Web stack (default 3, cap 4 with Fenumus' Weave)
    const hasAspectSpider = build.skills.some(
      (grp) =>
        grp.enabled &&
        grp.gems.some((gm) => gm.enabled && getGemById('poe1', gm.gemId)?.name.en.trim().toLowerCase() === 'aspect of the spider'),
    );
    const rawSpiderWebs = Number(cfg.rawInputs?.aspectOfTheSpiderWebStacks ?? 0);
    if (
      (hasAspectSpider || rawSpiderWebs > 0) &&
      !auraEnemyDb.calcStat('DamageTaken').sources.some((s) => /spider/i.test(s.source))
    ) {
      const stacks = Math.min(4, Math.max(1, Number.isFinite(rawSpiderWebs) && rawSpiderWebs > 0 ? Math.floor(rawSpiderWebs) : 3));
      auraEnemyDb.addMod({
        name: 'DamageTaken',
        type: 'INC',
        value: stacks * 5,
        flags: 0,
        keywordFlags: 0,
        source: `Debuff: Aspect of the Spider (${stacks} Webs)`,
      });
    }
    // PoE 1 Summon Skitterbots: 10% more Trap and Mine Damage (at Lv20: 10%, scales +0.5%/lv above 20)
    let bestSkitterLv = 0;
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = getGemById('poe1', gm.gemId);
        if (gd && gd.name.en.trim().toLowerCase() === 'summon skitterbots') {
          if (gm.level > bestSkitterLv) bestSkitterLv = gm.level;
        }
      }
    }
    if (
      bestSkitterLv > 0 &&
      !db.calcStat('Damage', 0, KeywordFlag.Mine).sources.some((s) => s.type === 'MORE' && /skitterbots/i.test(s.source))
    ) {
      const skitterMore = Math.min(19, Math.max(1, bestSkitterLv <= 20 ? Math.floor(bestSkitterLv * 0.5) : 10 + Math.floor((bestSkitterLv - 20) * 0.5)));
      db.addMod({ name: 'Damage', type: 'MORE', value: skitterMore, flags: 0, keywordFlags: KeywordFlag.Trap, source: 'Summon Skitterbots' });
      db.addMod({ name: 'Damage', type: 'MORE', value: skitterMore, flags: 0, keywordFlags: KeywordFlag.Mine, source: 'Summon Skitterbots' });
    }
    // PoE 1 Mark the Prey: Marked Enemy takes X% increased Damage
    const markPreyTaken = db.sum('BASE', 'MarkedEnemyDamageTaken');
    if (markPreyTaken > 0) {
      const hasMarkActive = build.skills.some(
        (grp) =>
          grp.enabled &&
          grp.gems.some((gm) => {
            if (!gm.enabled) return false;
            const gd = getGemById('poe1', gm.gemId);
            return Boolean(gd && (gd.tags.some((t) => t.toLowerCase() === 'mark') || /\bmark$/i.test(gd.name.en)));
          }),
      );
      if (hasMarkActive) {
        auraEnemyDb.addMod({
          name: 'DamageTaken',
          type: 'INC',
          value: markPreyTaken,
          flags: 0,
          keywordFlags: 0,
          source: 'Tree: Mark the Prey',
        });
      }
    }
    if (cfg.enemyIsBoss !== 'None') {
      const tcSources = auraEnemyDb
        .calcStat('BuffExpireFaster')
        .sources.filter((s) => s.type === 'MORE' && typeof s.value === 'number' && s.value < 0 && /temporal chains/i.test(s.source));
      if (tcSources.length > 0) {
        const bossCurseScale = cfg.enemyIsBoss === 'Pinnacle' ? 0.67 : 0.67;
        for (const s of tcSources) {
          const curVal = s.value as number; // negative, e.g. -25
          // Neutralize excess negative MORE so effective multiplier becomes 1 + curVal * bossCurseScale / 100
          const targetMult = Math.max(0.25, 1 + (curVal * bossCurseScale) / 100);
          const curMult = Math.max(0.25, 1 + curVal / 100);
          const corrMore = (targetMult / curMult - 1) * 100;
          if (Math.abs(corrMore) > 0.1) {
            auraEnemyDb.addMod({
              name: 'BuffExpireFaster',
              type: 'MORE',
              value: corrMore,
              flags: 0,
              keywordFlags: 0,
              source: 'Temporal Chains (Boss Curse Effect)',
            });
          }
        }
      }
    }
  }

  // PoE 2 Exposure & Blasphemy Normalization (PoB2 CalcPerform.lua:3478-3509 & act_int.lua:1062-1155):
  // 1. Move Exposure-granting skill raw Fire/Cold/LightningResist mods (e.g. Frost Bomb -20, Primal Strikes -50)
  //    into Fire/Cold/LightningExposure MAX so only the strongest source applies and Boss -50% ExposureEffectOnSelf scales them!
  // 2. Neutralize Support: Potent Exposure if it came from a skill group with no enabled active skill.
  // 3. Apply Blasphemy's `-(50 - floor((lv - 1) / 2))%` less Curse Effect to PoE 2 curses socketed with Blasphemy.
  if (build.game === 'poe2') {
    // Marks (including Predator's Mark applied by Pounce) are curses. Some mark
    // skill handlers return after their buff, so synchronize the shared curse
    // condition before evaluating passives such as Decrepifying Curse.
    if (db.getEvalContext().conditions.EnemyMarked || auraEnemyDb.getEvalContext().conditions.Marked) {
      db.setCondition('EnemyCursed', true);
      db.setCondition('Cursed', true);
      auraEnemyDb.setCondition('Cursed', true);
    }
    const exposureSkillSources = new Map<string, Set<'Fire' | 'Cold' | 'Lightning'>>();
    const poe2CurseScalingBySource = new Map<string, { multiplier: number; baseMods: NonNullable<GemDefinition['compiledMods']>; relative?: boolean }>();
    let hasLinkedPotentExposure = false;
    let hasUnlinkedPotentExposure = false;
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      if (grp.weaponSets && grp.weaponSets.length > 0 && !grp.weaponSets.includes(build.activeWeaponSet)) continue;
      const enabledDefs = grp.gems
        .filter((g) => g.enabled)
        .map((g) => ({ inst: g, def: getGemById('poe2', g.gemId) }))
        .filter((x): x is { inst: typeof grp.gems[number]; def: NonNullable<ReturnType<typeof getGemById>> } => Boolean(x.def));
      const hasActiveInGroup = enabledDefs.some((x) => x.def.category === 'active');
      if (enabledDefs.some((x) => x.def.name.en.trim().toLowerCase() === 'potent exposure')) {
        if (hasActiveInGroup) hasLinkedPotentExposure = true;
        else hasUnlinkedPotentExposure = true;
      }
      const blasphemyGem = enabledDefs.find((x) => x.def.id === 'poe2_blasphemy');
      // Collect PoE 2 curse-effect support gems (e.g. Heightened Curse +25% CurseEffect) not handled by clusterAndReservation
      let groupExtraCurseInc = 0;
      for (const { def } of enabledDefs) {
        if (def.category !== 'support') continue;
        for (const cm of def.compiledMods ?? []) {
          if (cm.name === 'CurseEffect' && cm.type === 'INC' && typeof cm.value === 'number') {
            groupExtraCurseInc += cm.value;
          }
        }
      }
      for (const { def, inst } of enabledDefs) {
        const lowerName = def.name.en.trim().toLowerCase();
        const cmods = def.compiledMods ?? [];
        const isKnownAllEleExposure = lowerName === 'frost bomb' || lowerName === 'primal strikes';
        for (const el of ['Fire', 'Cold', 'Lightning'] as const) {
          // Quality augments this skill's exposure before competing with other
          // sources; it is not a separate exposure whose magnitude is MAXed.
          const qualityExposure = (def.qualityCompiledMods ?? []).filter((m) =>
            m.name === `${el}Exposure` && m.type === 'BASE' && m.target === 'enemy' && typeof m.value === 'number');
          if (qualityExposure.length > 0) {
            const bonus = resolveGemBonuses(def, db, []);
            const levelMods = resolveGemLevelEntry(def, Math.min(40, Math.max(1, inst.level + bonus.levelBonus)))?.compiledMods ?? cmods;
            const base = levelMods.filter((m) => m.name === `${el}Exposure` && m.type === 'BASE' && m.target === 'enemy')
              .reduce((sum, m) => sum + Number(m.value), 0);
            const quality = Math.max(0, inst.quality + bonus.qualityBonus);
            const magnitude = base + Math.trunc(qualityExposure.reduce((sum, m) => sum + Number(m.value), 0) * quality);
            auraEnemyDb.addMod({ name: `${el}Exposure`, type: 'MAX', value: magnitude,
              flags: 0, keywordFlags: 0, source: `Skill: ${def.name.en}` });
          }
          if (
            isKnownAllEleExposure ||
            cmods.some((m) => m.name === `${el}Exposure` && m.target === 'enemy')
          ) {
            let set = exposureSkillSources.get(lowerName);
            if (!set) {
              set = new Set();
              exposureSkillSources.set(lowerName, set);
            }
            set.add(el);
          }
        }
        const isHex = def.tags.some((t) => t.toLowerCase() === 'curse') && !def.tags.some((t) => t.toLowerCase() === 'mark');
        if (isHex) {
          if (blasphemyGem) {
            const bBonus = resolveGemBonuses(blasphemyGem.def, db, []);
            const bLv = Math.max(1, Math.min(40, Math.round(blasphemyGem.inst.level + bBonus.levelBonus)));
            const curseBonus = resolveGemBonuses(def, db, []);
            const quality = Math.max(0, inst.quality + curseBonus.qualityBonus);
            const curseLevel = Math.min(40, Math.max(1, inst.level + curseBonus.levelBonus));
            poe2CurseScalingBySource.set(lowerName, {
              multiplier: computePoe2BlasphemyCurseMultiplier(build.game, {
                level: bLv, quality: blasphemyGem.inst.quality + bBonus.qualityBonus,
                curseEffectIncPct: db.sum('INC', 'CurseEffect', ModFlag.Spell, KeywordFlag.Curse) + Math.trunc(quality * 0.5) + groupExtraCurseInc,
                auraMagnitudeIncPct: db.sum('INC', 'AuraMagnitude'),
                bossMultiplier: cfg.enemyIsBoss === 'None' ? 1 : 0.5,
              }),
              baseMods: resolveGemLevelEntry(def, curseLevel)?.compiledMods ?? def.compiledMods ?? [],
            });
          } else if (groupExtraCurseInc !== 0) {
            const baseCurseInc = db.sum('INC', 'CurseEffect', ModFlag.Spell, KeywordFlag.Curse);
            poe2CurseScalingBySource.set(lowerName, {
              multiplier: (100 + baseCurseInc + groupExtraCurseInc) / Math.max(1, 100 + baseCurseInc),
              baseMods: [], relative: true,
            });
          }
        }
      }
    }
    if (hasUnlinkedPotentExposure && !hasLinkedPotentExposure) {
      const peSources = auraEnemyDb
        .calcStat('ExposureEffect')
        .sources.filter((s) => s.type === 'INC' && s.source === 'Support: Potent Exposure');
      const peSum = peSources.reduce((acc, s) => acc + (typeof s.value === 'number' ? s.value : 0), 0);
      if (peSum > 0) {
        auraEnemyDb.addMod({ name: 'ExposureEffect', type: 'INC', value: -peSum, flags: 0, keywordFlags: 0, source: 'Unlinked Potent Exposure Guard' });
      }
    }
    for (const el of ['Fire', 'Cold', 'Lightning'] as const) {
      const statName = `${el}Resist`;
      const resSources = auraEnemyDb.calcStat(statName).sources;
      for (const s of resSources) {
        if (s.type !== 'BASE' || typeof s.value !== 'number' || s.value >= 0) continue;
        const mSrc = s.source.match(/^Aura\/Buff:\s*(.+?)(?:\s*\(Lv\.\d+\))?$/i);
        if (!mSrc) continue;
        const skillLower = mSrc[1]!.trim().toLowerCase();
        if (exposureSkillSources.get(skillLower)?.has(el)) {
          auraEnemyDb.addMod({ name: statName, type: 'BASE', value: -s.value, flags: 0, keywordFlags: 0, source: `Normalize Exposure (${mSrc[1]})` });
          auraEnemyDb.addMod({ name: `${el}Exposure`, type: 'MAX', value: Math.abs(s.value), flags: 0, keywordFlags: 0, source: s.source });
        }
      }
    }
    if (poe2CurseScalingBySource.size > 0) {
      for (const resStat of ['ChaosResist', 'FireResist', 'ColdResist', 'LightningResist', 'ElementalResist'] as const) {
        const resSources = auraEnemyDb.calcStat(resStat).sources;
        for (const s of resSources) {
          if (s.type !== 'BASE' || typeof s.value !== 'number' || s.value >= 0) continue;
          const mSrc = s.source.match(/^Aura\/Buff:\s*(.+?)(?:\s*\(Lv\.\d+\))?$/i);
          if (!mSrc) continue;
          const curseKey = mSrc[1]!.trim().toLowerCase();
          const scaling = poe2CurseScalingBySource.get(curseKey);
          if (!scaling) continue;
          const baseValue = scaling.baseMods.find((m) => m.name === resStat && m.type === 'BASE' && typeof m.value === 'number')?.value;
          if (typeof baseValue !== 'number' && !scaling.relative) continue;
          const scaledVal = -Math.floor(Math.abs(scaling.relative ? s.value : baseValue as number) * scaling.multiplier + 1e-9);
          const delta = scaledVal - s.value;
          if (delta !== 0) {
            auraEnemyDb.addMod({
              name: resStat,
              type: 'BASE',
              value: delta,
              flags: 0,
              keywordFlags: 0,
              source: `PoE2 Curse Scaling (${mSrc[1]})`,
            });
          }
        }
      }
      for (const s of auraEnemyDb.calcStat('BuffExpireFaster').sources) {
        if (s.type !== 'MORE' || typeof s.value !== 'number' || s.value >= 0) continue;
        const curseKey = s.source.match(/^Aura\/Buff:\s*(.+?)(?:\s*\(Lv\.\d+\))?$/i)?.[1]?.trim().toLowerCase();
        const scaling = curseKey ? poe2CurseScalingBySource.get(curseKey) : undefined;
        if (!scaling || scaling.relative) continue;
        const target = -Math.floor(Math.abs(s.value) * scaling.multiplier + 1e-9);
        const correction = ((1 + target / 100) / (1 + s.value / 100) - 1) * 100;
        auraEnemyDb.addMod({ name: 'BuffExpireFaster', type: 'MORE', value: correction,
          flags: 0, keywordFlags: 0, source: `PoE2 Curse Scaling (${curseKey})` });
      }
    }
  }

  // Evaluate Vaal active buffs, Herald of Agony Virulence, & Plague Bearer (skipping skills already handled by auraEval)
  const auraHandledNames = new Set(auraEval.auras.map((a) => a.gemName.trim().toLowerCase()));
  const nonOverlappingPersistentGroups = normalizedSkillsForAuras.map((grp) => ({
    ...grp,
    gems: grp.gems.filter((gm) => {
      const gd = getGemById(build.game, gm.gemId);
      if (!gd) return false;
      const gn = gd.name.en.trim().toLowerCase();
      if (gn.startsWith('vaal ')) return true;
      return !auraHandledNames.has(gn);
    }),
  }));
  evaluatePersistentBuffAndStanceSkills(
    nonOverlappingPersistentGroups,
    build.activeWeaponSet,
    build.game,
    db,
    auraEnemyDb,
    (id) => getGemById(build.game, id),
  );

  // 5. Build Configuration (Charges, Onslaught, Custom Mods)
  if (build.game === 'poe1') {
    const pantheonMajor = cfg.pantheonMajor ?? 'None';
    if (pantheonMajor === 'Solaris') {
      db.addMod({ name: 'PhysDamageReduction', type: 'BASE', value: 6, flags: 0, keywordFlags: 0, source: 'Pantheon: Soul of Solaris' });
    } else if (pantheonMajor === 'Lunaris') {
      db.addMod({ name: 'PhysDamageReduction', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, source: 'Pantheon: Soul of Lunaris' });
      db.addMod({ name: 'MovementSpeed', type: 'INC', value: 1, flags: 0, keywordFlags: 0, source: 'Pantheon: Soul of Lunaris' });
    } else if (pantheonMajor === 'BrineKing') {
      db.addMod({ name: 'ColdResist', type: 'BASE', value: 0, flags: 0, keywordFlags: 0, source: 'Pantheon: Soul of the Brine King' });
    }

    const pantheonMinor = cfg.pantheonMinor ?? 'None';
    if (pantheonMinor === 'Shakari') {
      db.addMod({ name: 'ChaosResist', type: 'BASE', value: 5, flags: 0, keywordFlags: 0, source: 'Pantheon: Soul of Shakari' });
    } else if (pantheonMinor === 'Gruthkul') {
      db.addMod({ name: 'PhysDamageReduction', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, source: 'Pantheon: Soul of Gruthkul' });
    } else if (pantheonMinor === 'Tukohama') {
      db.addMod({ name: 'PhysDamageReduction', type: 'BASE', value: 3, flags: 0, keywordFlags: 0, source: 'Pantheon: Soul of Tukohama' });
    } else if (pantheonMinor === 'Garukhan') {
      db.addMod({ name: 'MovementSpeed', type: 'INC', value: 5, flags: 0, keywordFlags: 0, source: 'Pantheon: Soul of Garukhan' });
    }
  }

  const hasExistingOnslaught =
    db.flag('Onslaught') ||
    db
      .calcStat('MovementSpeed')
      .sources.some((s) => s.type === 'INC' && /onslaught|thrillsteel/i.test(s.source));
  const onslaughtEffInc = db.sum('INC', ['OnslaughtEffect', 'BuffEffectOnSelf']);
  if (cfg.onslaught && !hasExistingOnslaught) {
    const silverFlaskForCfg = flaskEval.perFlask.find((f) => f.baseName === 'Silver Flask');
    const flaskEffBonusPct = silverFlaskForCfg ? Math.round((silverFlaskForCfg.effectMult - 1) * 100) : 0;
    const onslaughtVal = Math.floor(20 * Math.max(0, 1 + (flaskEffBonusPct + onslaughtEffInc) / 100) + 1e-9);
    if (onslaughtVal > 0) {
      db.addMod({ name: 'Speed', type: 'INC', value: onslaughtVal, flags: ModFlag.Attack, keywordFlags: 0, source: 'Onslaught' });
      db.addMod({ name: 'Speed', type: 'INC', value: onslaughtVal, flags: ModFlag.Spell, keywordFlags: 0, source: 'Onslaught' });
      db.addMod({ name: 'MovementSpeed', type: 'INC', value: onslaughtVal, flags: 0, keywordFlags: 0, source: 'Onslaught' });
    }
  }
  if (build.game === 'poe1' && cfg.conditionLowLife && db.flag('PainAttunement')) {
    db.addMod({
      name: 'Damage',
      type: 'MORE',
      value: 30,
      flags: ModFlag.Spell,
      keywordFlags: 0,
      source: 'Pain Attunement (Low Life)',
    });
  }
  if (
    cfg.buffArcaneSurge ||
    db.getEvalContext().conditions.AffectedByArcaneSurge ||
    db.flag('Condition:ArcaneSurge') ||
    db.flag('Condition:AffectedByArcaneSurge')
  ) {
    db.setCondition('AffectedByArcaneSurge', true);
  }
  if (build.game === 'poe1' && (cfg.buffTailwind || db.flag('Condition:Tailwind'))) {
    // PoE 1 3.25+ Tailwind: 8% increased Action Speed scaled by TailwindEffect (Deadeye Gathering Winds: +10% per Gale Force, cap 10 -> 16%)
    // Added directly into `ActionSpeed INC` so it combines additively with Boots Action Speed (PoB1 CalcOffence.lua)
    const rawGaleForce = Number(cfg.rawInputs?.multiplierGaleForce ?? db.getEvalContext().multipliers.GaleForce ?? 0);
    const hasGatheringWinds = allAllocatedNodeDefs.some(
      (n) => n.name.en.trim().toLowerCase() === 'gathering winds',
    );
    const galeForceEff =
      hasGatheringWinds && Number.isFinite(rawGaleForce) && rawGaleForce > 0
        ? Math.min(10, Math.floor(rawGaleForce)) * 10
        : 0;
    const tailwindEffInc = db.sum('INC', 'TailwindEffect') + galeForceEff;
    const tailwindActionSpd = Math.floor(8 * Math.max(0, 1 + tailwindEffInc / 100) + 1e-9);
    if (tailwindActionSpd > 0) {
      db.addMod({ name: 'ActionSpeed', type: 'INC', value: tailwindActionSpd, flags: 0, keywordFlags: 0, source: 'Tailwind' });
      db.addMod({ name: 'MovementSpeed', type: 'MORE', value: tailwindActionSpd, flags: 0, keywordFlags: 0, source: 'Tailwind' });
    }
  } else if (build.game === 'poe2') {
    const rawTw = Number(cfg.rawInputs?.multiplierTailwind ?? db.getEvalContext().multipliers.Tailwind ?? 0);
    const twStacks = Number.isFinite(rawTw) ? Math.min(10, Math.max(0, Math.floor(rawTw))) : 0;
    if (twStacks > 0) {
      // PoE 2 Tailwind (CalcSetup.lua:1013-1017): +2% Attack/Cast Speed, +1% MoveSpeed, +1% DeflectEffect, +10% Evasion per stack (cap 10)
      db.addMod({ name: 'Speed', type: 'INC', value: 2 * twStacks, flags: ModFlag.Attack, keywordFlags: 0, source: `Tailwind (${twStacks})` });
      db.addMod({ name: 'Speed', type: 'INC', value: 2 * twStacks, flags: ModFlag.Cast, keywordFlags: 0, source: `Tailwind (${twStacks})` });
      db.addMod({ name: 'MovementSpeed', type: 'INC', value: twStacks, flags: 0, keywordFlags: 0, source: `Tailwind (${twStacks})` });
      db.addMod({ name: 'DeflectEffect', type: 'INC', value: twStacks, flags: 0, keywordFlags: 0, source: `Tailwind (${twStacks})` });
      db.addMod({ name: 'Evasion', type: 'INC', value: 10 * twStacks, flags: 0, keywordFlags: 0, source: `Tailwind (${twStacks})` });
    }
  }
  if (cfg.enemyIntimidated) {
    db.addMod({ name: 'EnemyDamageTaken', type: 'INC', value: 10, flags: ModFlag.Attack, keywordFlags: 0, source: 'Intimidated' });
  }
  if (
    build.game === 'poe1' &&
    db.flag('EnemyCoveredInAshAuto') &&
    !cfg.rawInputs?.conditionEnemyCoveredInAsh &&
    !auraEnemyDb.calcStat('FireDamageTaken').sources.some((s) => /ash/i.test(s.source))
  ) {
    auraEnemyDb.addMod({
      name: 'FireDamageTaken',
      type: 'INC',
      value: 20,
      flags: 0,
      keywordFlags: 0,
      source: 'Covered in Ash (Settling Ash)',
    });
  }
  if (cfg.enemyUnnerved) {
    db.addMod({ name: 'EnemyDamageTaken', type: 'INC', value: 10, flags: ModFlag.Spell, keywordFlags: 0, source: 'Unnerved' });
  }
  if (cfg.witheredStacks && cfg.witheredStacks > 0) {
    const maxWither = build.game === 'poe2' ? 10 : 15;
    const stacks = Math.min(maxWither, Math.max(0, Math.round(cfg.witheredStacks)));
    const basePerStack = build.game === 'poe2' ? 5 : 6;
    const perStack = Math.floor(basePerStack * Math.max(0, 1 + db.sum('INC', 'WitherEffect') / 100) + 1e-9);
    const witherInc = stacks * perStack;
    if (witherInc > 0) {
      auraEnemyDb.addMod({
        name: 'ChaosDamageTaken',
        type: 'INC',
        value: witherInc,
        flags: 0,
        keywordFlags: 0,
        source: `Withered (${stacks})`,
      });
    }
  }
  // Upstream PoB 2 CalcPerform.lua:718-721: Incision stacks grant +10% * (1 + IncisionEffect/100) SelfBleedChance per stack (up to 10)
  if (build.game === 'poe2') {
    const rawIncisionStacks = Number(
      auraEnemyDb.getEvalContext().multipliers.IncisionStack ??
        db.getEvalContext().multipliers.IncisionStack ??
        cfg.rawInputs?.multiplierIncisionStackCount ??
        0,
    );
    const incisionStacks = Number.isFinite(rawIncisionStacks)
      ? Math.min(10, Math.max(0, Math.floor(rawIncisionStacks)))
      : 0;
    if (incisionStacks > 0) {
      const incisionPerStack = 10 * Math.max(0, 1 + db.sum('INC', 'IncisionEffect') / 100);
      const incisionBleedChance = incisionPerStack * incisionStacks;
      if (incisionBleedChance > 0) {
        auraEnemyDb.addMod({
          name: 'SelfBleedChance',
          type: 'BASE',
          value: incisionBleedChance,
          flags: 0,
          keywordFlags: 0,
          source: `Incision (${incisionStacks})`,
        });
      }
    }
  }
  if (build.game === 'poe2') {
    // Upstream PoB 2 `ConfigOptions.lua:1885-1892` & `CalcPerform.lua:472-485`:
    // Gate `conditionEnemy<El>Exposure` on `CanApply<El>Exposure` (requires Exposure source on player/skills/items).
    const applyPoe2ExposureCfg = (el: 'Fire' | 'Cold' | 'Lightning', cfgEnabled: boolean) => {
      const hasSource =
        db.sum('BASE', `${el}ExposureChance`) > 0 ||
        db.flag('InflictExposure') ||
        db.flag('ExposureInPresence') ||
        auraEnemyDb.sum('BASE', `${el}Exposure`) > 0 ||
        (auraEnemyDb.max(`${el}Exposure`) ?? 0) > 0 ||
        build.skills.some((grp) => {
          if (!grp.enabled) return false;
          return grp.gems.some((gm) => {
            if (!gm.enabled) return false;
            const gd = getGemById('poe2', gm.gemId);
            if (!gd) return false;
            const ln = gd.name.en.trim().toLowerCase();
            if (ln === 'frost bomb' || ln === 'primal strikes') return true;
            if (ln.includes('exposure')) return true;
            return (gd.compiledMods ?? []).some(
              (m) =>
                m.name === `${el}Exposure` ||
                m.name === `${el}ExposureChance` ||
                m.name === 'InflictExposure',
            );
          });
        });
      db.setCondition(`CanApply${el}Exposure`, hasSource);
      if (cfgEnabled && hasSource) {
        auraEnemyDb.addMod({ name: `${el}Exposure`, type: 'BASE', value: 20, flags: 0, keywordFlags: 0, source: `${el} Exposure` });
        db.setCondition(`Enemy${el}Exposure`, true);
        db.setCondition('EnemyExposure', true);
        auraEnemyDb.setCondition(`${el}Exposure`, true);
        auraEnemyDb.setCondition('Exposure', true);
      }
    };
    applyPoe2ExposureCfg('Fire', Boolean(cfg.enemyFireExposure));
    applyPoe2ExposureCfg('Cold', Boolean(cfg.enemyColdExposure));
    applyPoe2ExposureCfg('Lightning', Boolean(cfg.enemyLightningExposure));
  } else {
    const extraExposure = db.sum('BASE', 'ExtraExposure');
    const exposureEffMult = Math.max(0, 1 + db.sum('INC', 'ExposureEffect') / 100);
    const exposureMinFloor = db.override('ExposureMin'); // e.g. -18 from Elemental Mastery
    const rawWocType = typeof cfg.rawInputs?.waveOfConvictionExposureType === 'string'
      ? cfg.rawInputs.waveOfConvictionExposureType.trim()
      : '';
    const hasEnabledWoc = build.skills.some(
      (grp) =>
        grp.enabled &&
        grp.gems.some((gm) => gm.enabled && getGemById('poe1', gm.gemId)?.name.en.trim().toLowerCase() === 'wave of conviction'),
    );
    const hasEnabledFrostBomb = build.skills.some(
      (grp) =>
        grp.enabled &&
        (!attackAuraMain || !grp.slot?.endsWith('Swap') || build.activeWeaponSet === 2) &&
        grp.gems.some((gm) => gm.enabled && getGemById('poe1', gm.gemId)?.name.en.trim().toLowerCase() === 'frost bomb'),
    );
    const wocExposureEl =
      hasEnabledWoc && (rawWocType === 'Fire' || rawWocType === 'Cold' || rawWocType === 'Lightning')
        ? rawWocType
        : '';
    const applyPoe1Exposure = (el: 'Fire' | 'Cold' | 'Lightning', cfgEnabled: boolean) => {
      const statName = `Enemy${el}Resist`;
      const auraStatName = `${el}Resist`;
      // Check existing item/skill exposure mods in db (e.g. Eldritch Gloves "-11% Fire Exposure on Hit")
      // AND exposure mods already placed on auraEnemyDb (e.g. Wave of Conviction / Hydrosphere / Frost Bomb)
      const existingExpVal = db
        .calcStat(statName)
        .sources.filter(
          (s) =>
            s.type === 'BASE' &&
            typeof s.value === 'number' &&
            s.value < 0 &&
            (/exposure/i.test(s.source) || /item \(gloves\)/i.test(s.source)),
        )
        .reduce((acc, s) => acc + (s.value as number), 0);
      const auraExpVal = auraEnemyDb
        .calcStat(auraStatName)
        .sources.filter(
          (s) =>
            s.type === 'BASE' &&
            typeof s.value === 'number' &&
            s.value < 0 &&
            /exposure/i.test(s.source),
        )
        .reduce((acc, s) => acc + (s.value as number), 0);
      const isWocEl = wocExposureEl === el;
      const isFrostBombCold = el === 'Cold' && hasEnabledFrostBomb;
      const hasAnyExposure = cfgEnabled || isWocEl || isFrostBombCold || existingExpVal < 0 || auraExpVal < 0;
      if (!hasAnyExposure) return;
      // PoB 1 never stacks two Exposures of the same element; auraExpVal from clusterAndReservation
      // already includes ExtraExposure & ExposureEffect, so compute dbTarget separately and take the strongest.
      const baseDbExpMag = Math.max(cfgEnabled ? 10 : 0, isWocEl ? 15 : 0, isFrostBombCold ? 15 : 0, Math.abs(existingExpVal));
      let effBaseExp = baseDbExpMag;
      if (effBaseExp > 0 && exposureMinFloor !== null && exposureMinFloor < 0) {
        effBaseExp = Math.max(effBaseExp, Math.abs(exposureMinFloor));
      }
      const dbTargetExp =
        effBaseExp > 0
          ? -Math.floor((effBaseExp + extraExposure) * exposureEffMult + 1e-9)
          : 0;
      const targetExp = Math.min(dbTargetExp, auraExpVal,
        auraExpVal < 0 && exposureMinFloor !== null ? exposureMinFloor : 0);
      const currentCombinedExp = existingExpVal + auraExpVal;
      const delta = targetExp - currentCombinedExp;
      if (delta !== 0) {
        db.addMod({ name: statName, type: 'BASE', value: delta, flags: 0, keywordFlags: 0, source: isWocEl ? `Wave of Conviction (${el} Exposure)` : `${el} Exposure` });
      }
      db.setCondition(`Enemy${el}Exposure`, true);
      db.setCondition('EnemyExposure', true);
    };
    applyPoe1Exposure('Fire', Boolean(cfg.enemyFireExposure));
    applyPoe1Exposure('Cold', Boolean(cfg.enemyColdExposure));
    applyPoe1Exposure('Lightning', Boolean(cfg.enemyLightningExposure));
  }

  // Grant Onslaught from Silver Flask if not already active via config or unique (scaled by Silver Flask + OnslaughtEffect!)
  if (!cfg.onslaught && !hasExistingOnslaught && flaskEval.grantsOnslaught) {
    const silverFlask = flaskEval.perFlask.find((f) => f.baseName === 'Silver Flask');
    const flaskEffPct = silverFlask ? Math.round((silverFlask.effectMult - 1) * 100) : 0;
    const onslaughtVal = Math.floor(20 * Math.max(0, 1 + (flaskEffPct + onslaughtEffInc) / 100) + 1e-9);
    if (onslaughtVal > 0) {
      db.addMod({ name: 'Speed', type: 'INC', value: onslaughtVal, flags: ModFlag.Attack, keywordFlags: 0, source: 'Silver Flask (Onslaught)' });
      db.addMod({ name: 'Speed', type: 'INC', value: onslaughtVal, flags: ModFlag.Spell, keywordFlags: 0, source: 'Silver Flask (Onslaught)' });
      db.addMod({ name: 'MovementSpeed', type: 'INC', value: onslaughtVal, flags: 0, keywordFlags: 0, source: 'Silver Flask (Onslaught)' });
    }
  }

  // Populate ModDB Tag Evaluation Context (Conditions, Multipliers, Equipment Stats)
  const wtMain = mainWeaponResolved?.weaponType;
  const usingStaff = wtMain === 'Staff' || wtMain === 'Quarterstaff';
  const usingTwoHanded = Boolean(mainWeaponResolved?.twoHanded);
  const usingOneHanded = Boolean(mainWeaponResolved && !mainWeaponResolved.twoHanded);
  const activeHeraldCount = auraEval.auras.filter((a) => a.isHerald).length;
  const hasActiveHerald = activeHeraldCount > 0;
  for (const a of auraEval.auras) {
    if (!a.isHerald) continue;
    const hKey = a.gemName.replace(/[^A-Za-z]/g, '');
    if (hKey) {
      db.setCondition(`AffectedBy${hKey}`, true);
    }
  }
  const activeAuraCount = auraEval.auraCountAffectingPlayer;
  const hasLifeResActive = auraEval.lifeReservations.some(
    (r) => !r.zeroedByBlessing && (r.basePct > 0 || r.baseFlat > 0),
  );
  const hasManaResActive = auraEval.manaReservations.some(
    (r) => !r.zeroedByBlessing && (r.basePct > 0 || r.baseFlat > 0),
  );
  if (!bodyArmourEquipped || !bodyArmourHasLifeMod) {
    db.setCondition('NoLifeModOnBodyArmour', true);
  }
  if (hasLifeResActive && hasManaResActive) {
    db.setCondition('ReservedLifeAndMana', true);
  }
  const surroundedEnemiesReq = 5 - db.sum('BASE', 'SurroundedEnemyReduction');
  const cfgEnemyCount = Number(cfg.rawInputs?.enemyCount ?? cfg.rawInputs?.multiplierNearbyEnemyCount ?? 1);
  if (
    surroundedEnemiesReq <= (Number.isFinite(cfgEnemyCount) && cfgEnemyCount > 0 ? cfgEnemyCount : 1) ||
    cfg.rawInputs?.conditionSurrounded === true
  ) {
    db.setCondition('Surrounded', true);
  }
  const hasCompanionActive = build.game === 'poe2'
    ? hasConfiguredPoe2Companion(build.skills, build.activeWeaponSet, (id) => getGemById('poe2', id))
    : build.skills.some(
    (grp) =>
      grp.enabled &&
      grp.gems.some((gm) => {
        if (!gm.enabled) return false;
        const gd = getGemById(build.game, gm.gemId);
        if (!gd) return false;
        const n = gd.name.en.toLowerCase();
        return (
          n.includes('companion') ||
          n.includes('tame beast') ||
          n.includes('rhoa mount') ||
          gd.tags.some((t) => t.toLowerCase() === 'companion') ||
          (gd.skillTypes ?? []).some((t) => t.toLowerCase() === 'companion')
        );
      }),
  );
  // Upstream PoB 2 ConfigOptions.lua:1032-1034 (`companionInPresence`, `defaultState = true` when
  // `SkillType.CreatesCompanion` is active, gated on `HaveCompanion`) unless explicitly unchecked.
  const explicitCompanionFlag =
    cfg.rawInputs?.companionInPresence ?? cfg.rawInputs?.conditionCompanionInPresence;
  if (build.game === 'poe2') db.setCondition('HaveCompanion', hasCompanionActive);
  if (build.game === 'poe2'
    ? hasCompanionActive && explicitCompanionFlag !== false
    : (hasCompanionActive && explicitCompanionFlag !== false) || explicitCompanionFlag === true) {
    db.setCondition('CompanionInPresence', true);
  }
  const isBloodMageAsc =
    build.game === 'poe2' && (build.ascendancyId ?? '').trim().toLowerCase() === 'blood mage';
  if (isBloodMageAsc || db.flag('BloodMagic') || db.sum('BASE', 'ManaCostConvertToLife') > 0) {
    db.setCondition('SpellCostsLife', true);
  }
  const mainOccupiesBothHands = Boolean(mainWeaponResolved?.twoHanded && !mainFitsOneHand);
  const offHandEmpty = !activeWeapons.off && !usingShield && focusLocalEs === 0 && !mainOccupiesBothHands;
  db.setCondition('OffHandIsEmpty', offHandEmpty);
  // Automatic PoB CalcPerform combat conditions derived from main skill group (active + linked totem/meta supports)
  if (initialMainGroup) {
    let seenPrimaryActive = false;
    for (const gm of initialMainGroup.gems) {
      if (!gm.enabled) continue;
      const gd = getGemById(build.game, gm.gemId);
      if (!gd) continue;
      const tagsL = new Set([
        ...gd.tags.map((t) => t.toLowerCase()),
        ...(gd.skillTypes ?? []).map((t) => t.toLowerCase()),
      ]);
      const isTotemGem =
        tagsL.has('totem') ||
        tagsL.has('summonsattacktotem') ||
        tagsL.has('summonstotem') ||
        tagsL.has('usedbytotem') ||
        gd.name.en.toLowerCase().includes('totem');
      if (isTotemGem) {
        db.setCondition('HaveTotem', true);
      }
      if (gd.category === 'active' && !seenPrimaryActive) {
        seenPrimaryActive = true;
        if (tagsL.has('channelling') || tagsL.has('channel')) {
          db.setCondition('Channelling', true);
        }
      }
    }
  }
  db.setCondition('LowLife', Boolean(cfg.conditionLowLife));
  db.setCondition(
    'FullLife',
    build.game === 'poe2'
      ? Boolean(cfg.rawInputs?.conditionFullLife) || db.flag('ChaosInoculation')
      : !cfg.conditionLowLife,
  );
  db.setCondition('FullMana', cfg.rawInputs?.conditionFullMana !== false && !hasManaResActive);
  db.setCondition('DualWielding', isDualWielding);
  db.setCondition('UsingShield', usingShield);
  db.setCondition('UsingStaff', usingStaff);
  db.setCondition('UsingTwoHandedWeapon', usingTwoHanded);
  db.setCondition('UsingOneHandedWeapon', usingOneHanded);
  db.setCondition('UsingBow', wtMain === 'Bow');
  db.setCondition('UsingWand', wtMain === 'Wand');
  db.setCondition('UsingClaw', wtMain === 'Claw');
  db.setCondition('UsingDagger', wtMain === 'Dagger');
  db.setCondition('UsingSword', wtMain === 'Sword');
  db.setCondition('UsingAxe', wtMain === 'Axe');
  db.setCondition('UsingMace', wtMain === 'Mace');
  db.setCondition('UsingQuarterstaff', wtMain === 'Quarterstaff');
  db.setCondition('UsingCrossbow', wtMain === 'Crossbow');
  const mainHandItemForCond = nonFlaskEquippedForUniques.find((e) => e.slot === 'Weapon 1')?.item;
  db.setCondition(
    'UsingSpear',
    (wtMain as string | undefined) === 'Spear' || Boolean(mainHandItemForCond && /spear/i.test(mainHandItemForCond.baseName)),
  );
  const rawCfgEnemyDist = Number(
    cfg.rawInputs?.enemyDistance ??
      cfg.rawInputs?.projectileDistance ??
      (build.game === 'poe2' ? cfg.rawInputs?.enemyDistancePlaceholder : undefined) ??
      20,
  );
  const effEnemyDist = Number.isFinite(rawCfgEnemyDist) && rawCfgEnemyDist >= 0 ? rawCfgEnemyDist : 20;
  db.setStat('EnemyDistance', effEnemyDist);
  db.setMultiplier('enemyDistance', effEnemyDist);
  if (shieldLocalArmour > 0) db.setStat('ShieldArmour', shieldLocalArmour);
  if (shieldLocalEvasion > 0) db.setStat('ShieldEvasion', shieldLocalEvasion);
  if (
    cfg.rawInputs?.conditionEnemyHeavyStunned ||
    cfg.rawInputs?.conditionEnemyPinned ||
    cfg.rawInputs?.conditionEnemyFrozen ||
    cfg.rawInputs?.conditionEnemyElectrocuted
  ) {
    if (cfg.rawInputs?.conditionEnemyHeavyStunned) {
      db.setCondition('EnemyHeavyStunned', true);
      auraEnemyDb.setCondition('HeavyStunned', true);
    }
    db.setCondition('EnemyImmobilised', true);
    auraEnemyDb.setCondition('Immobilised', true);
  }
  if (typeof cfg.rawInputs?.multiplierMinionsInPresence === 'number') {
    const mpc = Math.max(0, cfg.rawInputs.multiplierMinionsInPresence);
    db.setMultiplier('MinionPresenceCount', mpc);
    auraEnemyDb.setMultiplier('MinionPresenceCount', mpc);
  }
  // PoE 2 `Inspiring Ally` (`CompanionDamageAppliesToPlayer`): apply CompanionDamage INC to player Damage INC
  if (build.game === 'poe2' && db.flag('CompanionDamageAppliesToPlayer')) {
    const compInc = db.sum('INC', 'CompanionDamage');
    if (compInc !== 0) {
      db.addMod({
        name: 'Damage',
        type: 'INC',
        value: compInc,
        flags: 0,
        keywordFlags: 0,
        source: 'Inspiring Ally (Companion Damage)',
      });
    }
  }
  db.setCondition('EnemyShocked', Boolean(cfg.enemyShocked));
  db.setCondition('EnemyChilled', Boolean(cfg.enemyChilled));
  db.setCondition('EnemyTaunted', Boolean(cfg.enemyTaunted));
  const anyEleAilmentOnEnemy = Boolean(
    cfg.enemyShocked ||
      cfg.enemyChilled ||
      cfg.rawInputs?.conditionEnemyShocked ||
      cfg.rawInputs?.conditionEnemyChilled ||
      cfg.rawInputs?.conditionEnemyIgnited ||
      cfg.rawInputs?.conditionEnemyFrozen ||
      cfg.rawInputs?.conditionEnemyBurning,
  );
  if (anyEleAilmentOnEnemy) {
    db.setCondition('EnemyAffectedByElementalAilment', true);
  }
  db.setCondition('AffectedByHerald', hasActiveHerald);
  const onConsGround = Boolean(flaskEval.grantsConsecratedGround || cfg.rawInputs?.conditionOnConsecratedGround);
  db.setCondition('OnConsecratedGround', onConsGround);
  if (build.game === 'poe1' && onConsGround) {
    const consAccBase = db.sum('INC', 'ConsecratedGroundAlsoAccuracy');
    if (consAccBase > 0) {
      const consEffMult = Math.max(0, 1 + db.sum('INC', 'ConsecratedGroundEffect') / 100);
      const consAccInc = Math.floor(consAccBase * consEffMult + 1e-9);
      if (consAccInc > 0) {
        db.addMod({
          name: 'Accuracy',
          type: 'INC',
          value: consAccInc,
          flags: 0,
          keywordFlags: 0,
          source: 'Consecrated Ground',
        });
      }
    }
  }
  db.setMultiplier('Herald', activeHeraldCount);
  db.setMultiplier('AuraAffectingSelf', activeAuraCount);
  db.setMultiplier('AuraOrHeraldAffectingSelf', activeAuraCount + activeHeraldCount);
  db.setMultiplier('RedSocket', socketColorTotals.R);
  db.setMultiplier('GreenSocket', socketColorTotals.G);
  db.setMultiplier('BlueSocket', socketColorTotals.B);
  db.setMultiplier('WhiteSocket', socketColorTotals.W);
  db.setMultiplier('SocketFilled', totalSocketFilledCount);
  const grandSpectrumCount = allJewelItems.filter((j) => /grand spectrum/i.test(j.name)).length;
  if (grandSpectrumCount > 0) {
    db.setMultiplier('GrandSpectrum', grandSpectrumCount);
  }
  db.setMultiplier('RunesSocketedInBody Armour', bodyArmourFilledRunes);
  for (const [slotKey, cols] of Object.entries(socketColorBySlot)) {
    db.setMultiplier(`RedSocketIn${slotKey}`, cols.R);
    db.setMultiplier(`GreenSocketIn${slotKey}`, cols.G);
    db.setMultiplier(`BlueSocketIn${slotKey}`, cols.B);
    db.setMultiplier(`WhiteSocketIn${slotKey}`, cols.W);
  }
  if (
    usingStaff &&
    (socketColorBySlot['Weapon 1']?.R ?? 0) >= 1 &&
    (socketColorBySlot['Weapon 1']?.B ?? 0) >= 1
  ) {
    db.setCondition('StaffHasRedAndBlueSocket', true);
  }
  for (const [infKey, infVal] of Object.entries(influenceCounts)) {
    if (infVal > 0) db.setMultiplier(infKey, infVal);
  }
  // Empty coloured sockets on equipped gear (for The Untouched Soul)
  if (build.game === 'poe1') {
    const socketedGemCountBySlot: Record<string, number> = {};
    for (const grp of build.skills) {
      if (!grp.enabled || !grp.slot || grp.source) continue;
      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = getGemById('poe1', gm.gemId);
        if (!gd) continue;
        socketedGemCountBySlot[grp.slot] = (socketedGemCountBySlot[grp.slot] ?? 0) + 1;
      }
    }
    const empty = { R: 0, G: 0, B: 0, W: 0 };
    for (const { slot, item } of equippedItems) {
      if (!socketColorBySlot[slot] || !item.sockets) continue;
      // CalcSetup assigns gems to socket positions in order, independently of
      // their colours. Item-granted skills do not occupy a socket.
      const sockets = item.sockets.toUpperCase().match(/[RGBWA]/g) ?? [];
      const used = socketedGemCountBySlot[slot] ?? 0;
      sockets.forEach((color, index) => {
        if (index >= used && color in empty) empty[color as keyof typeof empty]++;
      });
    }
    const emptyR = Number(cfg.rawInputs?.overrideEmptyRedSockets ?? empty.R);
    const emptyG = Number(cfg.rawInputs?.overrideEmptyGreenSockets ?? empty.G);
    const emptyB = Number(cfg.rawInputs?.overrideEmptyBlueSockets ?? empty.B);
    const emptyW = Number(cfg.rawInputs?.overrideEmptyWhiteSockets ?? empty.W);
    db.setMultiplier('EmptyRedSocketsInAnySlot', emptyR);
    db.setMultiplier('EmptyGreenSocketsInAnySlot', emptyG);
    db.setMultiplier('EmptyBlueSocketsInAnySlot', emptyB);
    db.setMultiplier('EmptyWhiteSocketsInAnySlot', emptyW);
    const lifePerEmptyR = db.sum('BASE', 'LifePerEmptyRedSocket');
    if (lifePerEmptyR > 0 && emptyR > 0) {
      db.addMod({ name: 'Life', type: 'BASE', value: lifePerEmptyR * emptyR, flags: 0, keywordFlags: 0, source: 'The Untouched Soul (Empty Red Sockets)' });
    }
    const accPerEmptyG = db.sum('BASE', 'AccuracyPerEmptyGreenSocket');
    if (accPerEmptyG > 0 && emptyG > 0) {
      db.addMod({ name: 'Accuracy', type: 'BASE', value: accPerEmptyG * emptyG, flags: 0, keywordFlags: 0, source: 'The Untouched Soul (Empty Green Sockets)' });
    }
    const manaPerEmptyB = db.sum('BASE', 'ManaPerEmptyBlueSocket');
    if (manaPerEmptyB > 0 && emptyB > 0) {
      db.addMod({ name: 'Mana', type: 'BASE', value: manaPerEmptyB * emptyB, flags: 0, keywordFlags: 0, source: 'The Untouched Soul (Empty Blue Sockets)' });
    }
    const resPerEmptyW = db.sum('BASE', 'AllEleResPerEmptyWhiteSocket');
    if (resPerEmptyW > 0 && emptyW > 0) {
      for (const rs of ['FireResist', 'ColdResist', 'LightningResist'] as const) {
        db.addMod({ name: rs, type: 'BASE', value: resPerEmptyW * emptyW, flags: 0, keywordFlags: 0, source: 'The Untouched Soul (Empty White Sockets)' });
      }
    }
  }
  // Shrine buffs granted by items (Blunderbore, The Gull) & Config (CalcPerform.lua:142-235)
  // A regular shrine suppresses the corresponding lesser shrine (CalcSetup).
  // Their magnitudes scale with ShrineBuffEffect + BuffEffectOnSelf.
  const attackShrines = build.game === 'poe1' && Boolean(initialMainGroup?.gems.some((gem) =>
    gem.enabled && ((getGemById('poe1', gem.gemId)?.modFlags ?? 0) & ModFlag.Attack)));
  const shrineEffMult = Math.max(0, 1 + db.sum('INC', ['ShrineBuffEffect', 'BuffEffectOnSelf']) / 100);
  if (db.sum('BASE', 'ShrineBuff:LesserMassive') > 0 && db.sum('BASE', 'ShrineBuff:Massive') <= 0) {
    const pct = Math.floor(20 * shrineEffMult + 1e-9);
    db.addMod({ name: 'Life', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Lesser Massive Shrine' });
    db.addMod({ name: 'AreaOfEffect', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Lesser Massive Shrine' });
  }
  if (db.sum('BASE', 'ShrineBuff:Massive') > 0) {
    const pct = Math.floor(40 * shrineEffMult + 1e-9);
    db.addMod({ name: 'Life', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Massive Shrine' });
    db.addMod({ name: 'AreaOfEffect', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Massive Shrine' });
  }
  if (db.sum('BASE', 'ShrineBuff:LesserBrutal') > 0 && db.sum('BASE', 'ShrineBuff:Brutal') <= 0) {
    const pct = Math.floor(20 * shrineEffMult + 1e-9);
    db.addMod({ name: 'Damage', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Lesser Brutal Shrine' });
  }
  if (db.sum('BASE', 'ShrineBuff:Brutal') > 0) {
    const pct = Math.floor((attackShrines ? 50 : 40) * shrineEffMult + 1e-9);
    db.addMod({ name: 'Damage', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Brutal Shrine' });
  }
  if (db.sum('BASE', 'ShrineBuff:LesserAcceleration') > 0 && db.sum('BASE', 'ShrineBuff:Acceleration') <= 0) {
    const pct = Math.floor((attackShrines ? 10 : 15) * shrineEffMult + 1e-9);
    db.addMod({ name: attackShrines ? 'ActionSpeed' : 'Speed', type: 'INC', value: pct, flags: attackShrines ? 0 : ModFlag.Attack, keywordFlags: 0, source: 'Lesser Acceleration Shrine' });
    if (!attackShrines) db.addMod({ name: 'Speed', type: 'INC', value: pct, flags: ModFlag.Spell, keywordFlags: 0, source: 'Lesser Acceleration Shrine' });
  }
  if (db.sum('BASE', 'ShrineBuff:Acceleration') > 0) {
    const pct = Math.floor(50 * shrineEffMult + 1e-9);
    db.addMod({ name: attackShrines ? 'ActionSpeed' : 'Speed', type: 'INC', value: pct, flags: attackShrines ? 0 : ModFlag.Attack, keywordFlags: 0, source: 'Acceleration Shrine' });
    if (!attackShrines) db.addMod({ name: 'Speed', type: 'INC', value: pct, flags: ModFlag.Spell, keywordFlags: 0, source: 'Acceleration Shrine' });
    db.addMod({ name: 'ProjectileSpeed', type: 'INC', value: Math.floor(80 * shrineEffMult + 1e-9), flags: 0, keywordFlags: 0, source: 'Acceleration Shrine' });
  }
  if (attackShrines && Number(cfg.rawInputs?.playerCursedWithTemporalChains ?? 0) > 0) {
    const temporal = getGemById('poe1', 'poe1_temporalchains');
    const level = Number(cfg.rawInputs?.playerCursedWithTemporalChains);
    const mods = temporal ? resolveGemLevelEntry(temporal, level)?.compiledMods ?? temporal.compiledMods ?? [] : [];
    const slow = mods.find((mod) => mod.name === 'TemporalChainsActionSpeed' &&
      mod.tags?.some((tag) => tag.type === 'Condition' && tag.var === 'RareOrUnique' && tag.neg));
    if (typeof slow?.value === 'number') db.addMod({ name: 'ActionSpeed', type: 'INC',
      value: Math.ceil(slow.value * 0.5 * Math.max(0, 1 + db.sum('INC', 'CurseEffectOnSelf') / 100)),
      flags: 0, keywordFlags: 0, source: 'Temporal Chains on Self' });
  }
  if (attackShrines && cfg.rawInputs?.buffEchoingShrine) {
    db.addMod({ name: 'Speed', type: 'MORE', value: Math.floor(100 * shrineEffMult),
      flags: ModFlag.Attack, keywordFlags: 0, source: 'Echoing Shrine' });
    db.addMod({ name: 'RepeatCount', type: 'BASE', value: Math.floor(shrineEffMult),
      flags: ModFlag.Attack, keywordFlags: 0, source: 'Echoing Shrine' });
  }
  if (attackShrines && cfg.rawInputs?.buffResonatingShrine) {
    for (const charge of ['Power', 'Frenzy', 'Endurance']) db.addMod({ name: `Max${charge}Charges`,
      type: 'BASE', value: Math.floor(shrineEffMult), flags: 0, keywordFlags: 0, source: 'Resonating Shrine' });
  }
  if (db.sum('BASE', 'ShrineBuff:LesserImpenetrable') > 0 && db.sum('BASE', 'ShrineBuff:Impenetrable') <= 0) {
    const pct = Math.floor(50 * shrineEffMult + 1e-9);
    db.addMod({ name: 'Armour', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Lesser Impenetrable Shrine' });
    db.addMod({ name: 'Evasion', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Lesser Impenetrable Shrine' });
    db.addMod({ name: 'EnergyShield', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Lesser Impenetrable Shrine' });
  }
  if (db.sum('BASE', 'ShrineBuff:Impenetrable') > 0) {
    const pct = Math.floor(100 * shrineEffMult + 1e-9);
    db.addMod({ name: 'Armour', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Impenetrable Shrine' });
    db.addMod({ name: 'Evasion', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Impenetrable Shrine' });
    db.addMod({ name: 'EnergyShield', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Impenetrable Shrine' });
  }
  if (db.sum('BASE', 'ShrineBuff:LesserResistance') > 0 && db.sum('BASE', 'ShrineBuff:Resistance') <= 0) {
    const resPct = Math.floor(25 * shrineEffMult + 1e-9);
    const maxResPct = Math.floor(2 * shrineEffMult + 1e-9);
    for (const r of ['FireResist', 'ColdResist', 'LightningResist'] as const) {
      db.addMod({ name: r, type: 'BASE', value: resPct, flags: 0, keywordFlags: 0, source: 'Lesser Resistance Shrine' });
    }
    for (const mr of ['FireResistMax', 'ColdResistMax', 'LightningResistMax', 'ChaosResistMax'] as const) {
      db.addMod({ name: mr, type: 'BASE', value: maxResPct, flags: 0, keywordFlags: 0, source: 'Lesser Resistance Shrine' });
    }
  }
  if (db.sum('BASE', 'ShrineBuff:Resistance') > 0) {
    const resPct = Math.floor(50 * shrineEffMult + 1e-9);
    const maxResPct = Math.floor(10 * shrineEffMult + 1e-9);
    for (const r of ['FireResist', 'ColdResist', 'LightningResist'] as const) {
      db.addMod({ name: r, type: 'BASE', value: resPct, flags: 0, keywordFlags: 0, source: 'Resistance Shrine' });
    }
    for (const mr of ['FireResistMax', 'ColdResistMax', 'LightningResistMax', 'ChaosResistMax'] as const) {
      db.addMod({ name: mr, type: 'BASE', value: maxResPct, flags: 0, keywordFlags: 0, source: 'Resistance Shrine' });
    }
  }
  db.setStat('ShieldBlock', shieldBaseBlock);
  db.setStat('BodyArmourES', bodyLocalEs);
  db.setStat('BodyArmourEvasion', bodyLocalEvasion);
  db.setStat('BodyArmourArmour', bodyLocalArmour);
  db.setStat('EnergyShieldOnBody Armour', bodyLocalEs);
  db.setStat('EvasionOnBody Armour', bodyLocalEvasion);
  db.setStat('ArmourOnBody Armour', bodyLocalArmour);
  db.setStat('HelmetES', helmetLocalEs);
  db.setStat('HelmetArmour', helmetLocalArmour);
  db.setStat('HelmetEvasion', helmetLocalEvasion);
  db.setStat('EnergyShieldOnHelmet', helmetLocalEs);
  db.setStat('ArmourOnHelmet', helmetLocalArmour);
  db.setStat('EvasionOnHelmet', helmetLocalEvasion);
  db.setStat('GlovesArmour', glovesLocalArmour);
  db.setStat('GlovesEvasion', glovesLocalEvasion);
  db.setStat('GlovesES', glovesLocalEs);
  db.setStat('ArmourOnGloves', glovesLocalArmour);
  db.setStat('EvasionOnGloves', glovesLocalEvasion);
  db.setStat('EnergyShieldOnGloves', glovesLocalEs);
  db.setStat('BootsArmour', bootsLocalArmour);
  db.setStat('BootsEvasion', bootsLocalEvasion);
  db.setStat('BootsES', bootsLocalEs);
  db.setStat('ArmourOnBoots', bootsLocalArmour);
  db.setStat('EvasionOnBoots', bootsLocalEvasion);
  db.setStat('EnergyShieldOnBoots', bootsLocalEs);
  db.setStat('FocusES', focusLocalEs);
  db.setStat('ShieldES', shieldLocalEs);
  db.setStat('ShieldArmour', shieldLocalArmour);
  db.setStat('ShieldEvasion', shieldLocalEvasion);
  db.setStat('ArmourOnWeapon 2', shieldLocalArmour);
  db.setStat('EvasionOnWeapon 2', shieldLocalEvasion);
  db.setStat('ArmourOrEvasionOnWeapon 2', shieldLocalArmour + shieldLocalEvasion);
  db.setStat('ArmourEvasionOnWeapon 2', shieldLocalArmour + shieldLocalEvasion);
  db.setStat('EnergyShieldOnWeapon 2', shieldLocalEs + focusLocalEs);
  applyMountainsTeachings(build, db);
  const attrReqMult = Math.max(0, 1 + db.sum('INC', 'AttributeRequirements') / 100);
  for (const sName of ['Helmet', 'Body Armour', 'Gloves', 'Boots'] as const) {
    const rq = slotAttrReqs[sName];
    if (rq) {
      db.setStat(`StrRequirementsOn${sName}`, Math.round(rq.str * attrReqMult));
      db.setStat(`DexRequirementsOn${sName}`, Math.round(rq.dex * attrReqMult));
      db.setStat(`IntRequirementsOn${sName}`, Math.round(rq.int * attrReqMult));
    }
  }
  const heavyArmourPct = db.sum('BASE', 'ArmourPerStrReqBootsGlovesHelmetPct');
  if (heavyArmourPct > 0) {
    const strReqTotal =
      Math.round((slotAttrReqs.Helmet?.str ?? 0) * attrReqMult) +
      Math.round((slotAttrReqs.Gloves?.str ?? 0) * attrReqMult) +
      Math.round((slotAttrReqs.Boots?.str ?? 0) * attrReqMult);
    const bonusArmour = Math.floor((strReqTotal * heavyArmourPct) / 100);
    if (bonusArmour > 0) {
      db.addMod({
        name: 'Armour',
        type: 'BASE',
        value: bonusArmour,
        flags: 0,
        keywordFlags: 0,
        source: 'Tree: Heavy Armour (Strength Requirements)',
      });
    }
  }
  db.setStat(
    'EvasionOnAllArmourItems',
    bodyLocalEvasion + helmetLocalEvasion + glovesLocalEvasion + bootsLocalEvasion + shieldLocalEvasion,
  );
  db.setStat(
    'EnergyShieldOnAllArmourItems',
    bodyLocalEs + helmetLocalEs + glovesLocalEs + bootsLocalEs + shieldLocalEs + focusLocalEs,
  );
  // PoE 2 Gemling Legionnaire Virtuous Barrier (`CalcSetup.lua:1839,2270-2285`) & Support-Gem Socket Counts (`CalcSetup.lua:2545-2601`):
  // - `StrengthMoteSkillCount / DexterityMoteSkillCount / IntelligenceMoteSkillCount` start at 3 each and add +2 for single-attribute
  //   active skill gems (+1 per required attribute for hybrid active gems), skipping Tree/Item/Default/VirtuousBarrier granted skills.
  // - `RedSupportGems / GreenSupportGems / BlueSupportGems` count enabled support gems only (for Thaumaturgical Infusion, Gem Studded, Unnatural Resilience).
  let totalStrMoteGems = build.game === 'poe2' ? 3 : 0;
  let totalDexMoteGems = build.game === 'poe2' ? 3 : 0;
  let totalIntMoteGems = build.game === 'poe2' ? 3 : 0;
  let redSupportGems = 0;
  let greenSupportGems = 0;
  let blueSupportGems = 0;
  let hasVirtuousBarrierSkill = false;
  let virtuousBarrierEnabled = false;
  for (const grp of build.skills) {
    const grpIsGranted = Boolean(grp.source && /^(?:Tree|Item):/i.test(grp.source));
    for (const gm of grp.gems) {
      if (/virtuousbarrier/i.test(gm.gemId)) {
        hasVirtuousBarrierSkill = true;
        if (grp.enabled && gm.enabled && gm.enableGlobal1 !== false) {
          virtuousBarrierEnabled = true;
        }
      }
    }
    if (!grp.enabled) continue;
    for (const gm of grp.gems) {
      if (!gm.enabled) continue;
      const gd = getGemById(build.game, gm.gemId);
      if (!gd) continue;
      if (gd.category === 'support') {
        if (gd.color === 'red') redSupportGems++;
        else if (gd.color === 'green') greenSupportGems++;
        else if (gd.color === 'blue') blueSupportGems++;
        // A support can also grant an active skill (for example a triggered
        // warcry). That active effect still contributes a Virtuous Barrier mote.
        if (!gd.tags.includes('grants_active_skill')) continue;
      }
      if (build.game === 'poe2') {
        if (grpIsGranted || Boolean(grp.slot) || /^poe2_playerdefault/i.test(gd.id) || /virtuousbarrier/i.test(gd.id)) {
          continue;
        }
        if (gm.enableGlobal1 === false && (gd.tags.includes('aura') || gd.tags.includes('persistent'))) {
          continue;
        }
        const reqAttrs: Array<'Str' | 'Dex' | 'Int'> = [];
        if (gd.tags.includes('strength')) reqAttrs.push('Str');
        if (gd.tags.includes('dexterity')) reqAttrs.push('Dex');
        if (gd.tags.includes('intelligence')) reqAttrs.push('Int');
        if (reqAttrs.length === 0 && gd.category === 'support') {
          if (gd.color === 'red') reqAttrs.push('Str');
          else if (gd.color === 'green') reqAttrs.push('Dex');
          else if (gd.color === 'blue') reqAttrs.push('Int');
        }
        if (reqAttrs.length === 0) {
          continue;
        }
        const moteValue = reqAttrs.length === 1 ? 2 : 1;
        for (const attr of reqAttrs) {
          if (attr === 'Str') totalStrMoteGems += moteValue;
          else if (attr === 'Dex') totalDexMoteGems += moteValue;
          else if (attr === 'Int') totalIntMoteGems += moteValue;
        }
      }
    }
  }
  db.setMultiplier('StrengthMoteSkillCount', totalStrMoteGems);
  db.setMultiplier('DexterityMoteSkillCount', totalDexMoteGems);
  db.setMultiplier('IntelligenceMoteSkillCount', totalIntMoteGems);
  db.setMultiplier('RedSupportGems', redSupportGems);
  db.setMultiplier('GreenSupportGems', greenSupportGems);
  db.setMultiplier('BlueSupportGems', blueSupportGems);
  if (build.game === 'poe2') {
    if (redSupportGems > greenSupportGems && redSupportGems > blueSupportGems) {
      db.setCondition('MajorityRedSocketedSupports', true);
    } else if (greenSupportGems > redSupportGems && greenSupportGems > blueSupportGems) {
      db.setCondition('MajorityGreenSocketedSupports', true);
    } else if (blueSupportGems > redSupportGems && blueSupportGems > greenSupportGems) {
      db.setCondition('MajorityBlueSocketedSupports', true);
    }
    if (redSupportGems >= greenSupportGems && redSupportGems >= blueSupportGems) {
      db.setCondition('MostNumerousRedSocketedSupports', true);
    }
    if (greenSupportGems >= redSupportGems && greenSupportGems >= blueSupportGems) {
      db.setCondition('MostNumerousGreenSocketedSupports', true);
    }
    if (blueSupportGems >= redSupportGems && blueSupportGems >= greenSupportGems) {
      db.setCondition('MostNumerousBlueSocketedSupports', true);
    }
    // Gemling Legionnaire `Essence of Virtue` -> `Virtuous Barrier` (`other.lua:19687-19716`):
    // 2% inc Life per Str Mote; 5% inc Armour/Evasion/ES per Dex Mote; 5% inc Life/Mana Regen per Int Mote.
    const hasEssenceOfVirtue = allAllocatedNodeDefs.some(
      (n) => n.name.en.trim().toLowerCase() === 'essence of virtue',
    );
    const compiledVirtuousBarrier = db.calcStat('Life').sources.some((mod) => mod.source.startsWith('Aura/Buff: Virtuous Barrier'));
    if (!compiledVirtuousBarrier && ((hasEssenceOfVirtue && (!hasVirtuousBarrierSkill || virtuousBarrierEnabled)) || virtuousBarrierEnabled)) {
      const vbSrc = 'Skill: Virtuous Barrier (Essence of Virtue)';
      if (totalStrMoteGems > 0) {
        db.addMod({ name: 'Life', type: 'INC', value: totalStrMoteGems * 2, flags: 0, keywordFlags: 0, source: vbSrc });
      }
      if (totalDexMoteGems > 0) {
        db.addMod({ name: 'Armour', type: 'INC', value: totalDexMoteGems * 5, flags: 0, keywordFlags: 0, source: vbSrc });
        db.addMod({ name: 'Evasion', type: 'INC', value: totalDexMoteGems * 5, flags: 0, keywordFlags: 0, source: vbSrc });
        db.addMod({ name: 'EnergyShield', type: 'INC', value: totalDexMoteGems * 5, flags: 0, keywordFlags: 0, source: vbSrc });
      }
      if (totalIntMoteGems > 0) {
        db.addMod({ name: 'LifeRegen', type: 'INC', value: totalIntMoteGems * 5, flags: 0, keywordFlags: 0, source: vbSrc });
        db.addMod({ name: 'ManaRegen', type: 'INC', value: totalIntMoteGems * 5, flags: 0, keywordFlags: 0, source: vbSrc });
      }
    }
  }
  if (build.game === 'poe2' && db.flag('UmbralWell')) {
    for (const grp of build.skills) {
      if (!grp.enabled || (grp.weaponSets?.length && !grp.weaponSets.includes(build.activeWeaponSet))) continue;
      for (const gem of grp.gems) {
        if (!gem.enabled || gem.enableGlobal1 === false) continue;
        const def = getGemById('poe2', gem.gemId);
        if (!def || def.name.en !== 'Skeletal Frost Mage') continue;
        const level = resolveEffectiveBuffGemLevel(def, gem, grp, db, (id) => getGemById('poe2', id));
        const mods = resolveGemLevelEntry(def, level)?.compiledMods ?? def.compiledMods ?? [];
        const buff = mods.find((mod) => mod.name === 'UmbralWellBuffValue' && typeof mod.value === 'number');
        if (buff && typeof buff.value === 'number') {
          db.addMod({ name: 'EnergyShield', type: 'INC', value: buff.value * Math.max(0, gem.count ?? 1),
            flags: 0, keywordFlags: 0, source: 'Umbral Well (Skeletal Frost Mage)' });
        }
      }
    }
  }
  if (build.game === 'poe2') {
    let passiveCharmSlots = 0;
    for (const nd of allAllocatedNodeDefs) {
      for (const st of nd.stats ?? []) {
        const mCh = st.match(/^\+(\d+) Charm Slots?$/i);
        if (mCh) passiveCharmSlots += Number(mCh[1]);
      }
    }
    const questCharms = Number(cfg.rawInputs?.__questCharmSlots ?? 0);
    const totalCharmSlots = db.flag('CannotUseCharms')
      ? 0
      : Math.min(3, Math.max(0, beltCharmSlots + questCharms + passiveCharmSlots));
    const activeCharms = (['Charm 1', 'Charm 2', 'Charm 3'] as const).filter(
      (s) => Boolean(build.activeFlaskSlots?.[s] && build.equipped[s]),
    ).length;
    const emptyCharmCount = Math.max(0, totalCharmSlots - activeCharms);
    db.setStat('EmptyCharms', emptyCharmCount);
    db.setMultiplier('EmptyCharmSlot', emptyCharmCount);
  }
  db.setMultiplier('CorruptedItem', corruptedEquippedCount);
  const distinctMasteryTypes = new Set<string>();
  let allocatedLifeMasteryCount = 0;
  const activeMasteryEntries = Object.entries(build.tree.masteryEffects ?? {}).filter(([id]) =>
    build.game !== 'poe1' || !build.tree.nodeOverrides?.[Number(id)]);
  // An unresolved description still represents a selected mastery; use its
  // node id when the historical mastery type is unavailable.
  for (const [mIdStr, mText] of activeMasteryEntries) {
    if (build.game !== 'poe1' && !mText) continue;
    const mn = tree.nodes[Number(mIdStr)]?.name.en ?? mIdStr;
    distinctMasteryTypes.add(mn);
    if (mn.toLowerCase().includes('life mastery')) {
      allocatedLifeMasteryCount++;
    }
  }
  db.setMultiplier('AllocatedMastery', activeMasteryEntries.length);
  db.setMultiplier('AllocatedMasteryType', distinctMasteryTypes.size);
  db.setMultiplier('AllocatedLifeMastery', allocatedLifeMasteryCount);
  db.setCondition('AtLeast6LifeMasteries', allocatedLifeMasteryCount >= 6);

  // PoE 1 pre-defence Warcry Power (`Warning Call`) & Default Non-Vaal Summoned Minion count (`Bonemeld`)
  if (build.game === 'poe1') {
    const hasEnabledWarcrySkill = build.skills.some(
      (grp) =>
        grp.enabled &&
        grp.gems.some((gm) => {
          if (!gm.enabled) return false;
          const gd = getGemById('poe1', gm.gemId);
          return Boolean(
            gd &&
              gd.category === 'active' &&
              (gd.tags.includes('warcry') || (gd.skillTypes ?? []).some((t) => /warcry/i.test(t))),
          );
        }),
    );
    if (
      hasEnabledWarcrySkill &&
      cfg.rawInputs?.conditionUsedWarcryRecently !== false &&
      cfg.rawInputs?.conditionUsedWarcryInPast8Seconds !== false
    ) {
      db.setCondition('UsedWarcryInPast8Seconds', true);
    }
    const minWcPower = Math.max(
      db.sum('BASE', ['WarcryMinimumPower', 'MinimumWarcryPower']),
      db.sum('BASE', ['WarcryMinimumPower', 'MinimumWarcryPower'], 0, KeywordFlag.Warcry),
    );
    const defaultWcPower = Math.max(minWcPower, cfg.enemyIsBoss && cfg.enemyIsBoss !== 'None' ? 20 : 5);
    const effWcPower =
      typeof cfg.rawInputs?.multiplierWarcryPower === 'number'
        ? cfg.rawInputs.multiplierWarcryPower
        : defaultWcPower;
    db.setStat('WarcryPower', effWcPower);
    if (db.getEvalContext().multipliers.WarcryPower === undefined) {
      db.setMultiplier('WarcryPower', effWcPower);
    }

    if (
      db.getEvalContext().multipliers.NonVaalSummonedMinion === undefined ||
      db.getEvalContext().multipliers.SummonedMinion === undefined
    ) {
      let darkMonarchOnlyType: string | null = null;
      let hasDarkMonarchPhantasmDouble = false;
      let soulwrestTrigLv = 0;
      for (const { item } of nonFlaskEquippedForUniques) {
        for (const rawLine of [...item.implicits, ...item.explicits]) {
          const clean = rawLine.replace(/\{[^}]*\}/g, '').trim();
          const mOnly = clean.match(/^Cannot have Minions other than (.+)$/i);
          if (mOnly) {
            darkMonarchOnlyType = mOnly[1]!.trim().toLowerCase();
          }
          if (/Maximum number of Summoned Phantasms.*is Doubled/i.test(clean)) {
            hasDarkMonarchPhantasmDouble = true;
          }
          const mSw = clean.match(/Trigger Level (\d+) Summon Phantasm Skill/i);
          if (mSw) {
            soulwrestTrigLv = Math.max(soulwrestTrigLv, Number(mSw[1]) || 25);
          }
        }
      }
      const allowsType = (kind: string): boolean => {
        if (!darkMonarchOnlyType) return true;
        return darkMonarchOnlyType.includes(kind);
      };
      const evalLim = (base: number, statName: string): number => {
        const ov = db.override(statName);
        if (ov !== null) return Math.max(0, Math.floor(ov));
        return Math.max(0, Math.floor((base + db.sum('BASE', statName)) * db.more(statName) + 1e-9));
      };
      const phantasmLimByLv = (lv: number): number =>
        lv <= 3 ? 5 : lv <= 6 ? 6 : lv <= 9 ? 7 : lv <= 12 ? 8 : lv <= 16 ? 9 : lv <= 20 ? 10 : lv <= 25 ? 11 : lv <= 31 ? 12 : 13;
      const CONG_MORES = [30, 34, 38, 42, 44, 46, 48, 50];
      let totalNonVaalMinions = 0;
      let basePhantasmSum = 0;
      let hasTriggeredPhantasm = false;
      let bestPhantasmCong = 0;
      let distinctGolems = 0;
      const seenMinionSkills = new Set<string>();
      for (const grp of build.skills) {
        if (!grp.enabled) continue;
        if (grp.slot) {
          if (build.activeWeaponSet === 1 && (grp.slot === 'Weapon 1 Swap' || grp.slot === 'Weapon 2 Swap')) continue;
          if (build.activeWeaponSet === 2 && (grp.slot === 'Weapon 1' || grp.slot === 'Weapon 2')) continue;
        }
        let grpCongMore = 0;
        for (const gm of grp.gems) {
          if (!gm.enabled) continue;
          const gd = getGemById('poe1', gm.gemId);
          const nm = (gd?.name.en ?? gm.gemId).toLowerCase();
          if (nm === 'congregation' || /congregation/i.test(gm.gemId)) {
            const cLv = Math.max(1, Math.min(CONG_MORES.length, gm.level || 1));
            grpCongMore = Math.max(grpCongMore, CONG_MORES[cLv - 1] ?? 30);
          }
        }
        for (const gm of grp.gems) {
          if (!gm.enabled) continue;
          const gd = getGemById('poe1', gm.gemId);
          const nm = (gd?.name.en ?? gm.gemId).toLowerCase().trim();
          if (/^vaal\s+/.test(nm)) continue;
          const effLv = Math.max(1, (gm.level || 20) + Math.floor(db.sum('BASE', ['GemLevel:all', 'GemLevel:minion']) + 1e-9));
          const isTrigPhant = nm === 'triggered summon phantasm' || /triggered.*(?:phantasm|ghost)/i.test(gm.gemId);
          const isSupPhant = !isTrigPhant && (nm === 'summon phantasm' || nm === 'summon phantasm support' || /summon(?:phantasm|ghostonkill)/i.test(gm.gemId));
          if (isTrigPhant || isSupPhant) {
            if (isTrigPhant) hasTriggeredPhantasm = true;
            basePhantasmSum += phantasmLimByLv(gm.level || 20);
            bestPhantasmCong = Math.max(bestPhantasmCong, grpCongMore);
            continue;
          }
          if (!gd || gd.category !== 'active') continue;
          if (/^summon .*golem/.test(nm)) {
            if (allowsType('golem') && !seenMinionSkills.has(nm)) {
              seenMinionSkills.add(nm);
              distinctGolems++;
            }
          } else if (/^raise spectre/.test(nm) && allowsType('spectre') && !seenMinionSkills.has('spectre')) {
            seenMinionSkills.add('spectre');
            const baseSpec = effLv < 13 ? 1 : effLv < 25 ? 2 : 3;
            totalNonVaalMinions += evalLim(baseSpec, 'ActiveSpectreLimit');
          } else if (/^raise zombie/.test(nm) && allowsType('zombie') && !seenMinionSkills.has('zombie')) {
            seenMinionSkills.add('zombie');
            const baseZom = effLv < 4 ? 3 : effLv < 8 ? 4 : effLv < 12 ? 5 : effLv < 16 ? 6 : effLv < 21 ? 7 : effLv < 26 ? 8 : effLv < 31 ? 9 : 10;
            totalNonVaalMinions += evalLim(baseZom, 'ActiveZombieLimit');
          } else if (/^summon skeletons/.test(nm) && allowsType('skeleton') && !seenMinionSkills.has('skeleton')) {
            seenMinionSkills.add('skeleton');
            const baseSkel = effLv < 6 ? 5 : effLv < 11 ? 6 : effLv < 21 ? 7 : effLv < 31 ? 8 : 9;
            totalNonVaalMinions += evalLim(baseSkel, 'ActiveSkeletonLimit');
          } else if (/^summon raging spirit/.test(nm) && allowsType('raging spirit') && !seenMinionSkills.has('srs')) {
            seenMinionSkills.add('srs');
            totalNonVaalMinions += evalLim(20, 'ActiveRagingSpiritLimit');
          } else if (/^animate guardian/.test(nm) && allowsType('animated guardian') && !seenMinionSkills.has('ag')) {
            seenMinionSkills.add('ag');
            totalNonVaalMinions += 1;
          } else if (/^summon holy relic/.test(nm) && allowsType('holy relic') && !seenMinionSkills.has('holy_relic')) {
            seenMinionSkills.add('holy_relic');
            totalNonVaalMinions += evalLim(1, 'ActiveHolyRelicLimit');
          } else if (/^summon skitterbots/.test(nm) && gm.enableGlobal1 !== false && allowsType('skitterbot') && !seenMinionSkills.has('skitterbots')) {
            seenMinionSkills.add('skitterbots');
            totalNonVaalMinions += 2;
          } else if (/^herald of purity/.test(nm) && gm.enableGlobal1 !== false && allowsType('sentinel of purity') && !seenMinionSkills.has('hop')) {
            seenMinionSkills.add('hop');
            totalNonVaalMinions += evalLim(4, 'ActiveSentinelOfPurityLimit');
          } else if (/^dominating blow/.test(nm) && allowsType('sentinel of dominance') && !seenMinionSkills.has('dom_blow')) {
            seenMinionSkills.add('dom_blow');
            // Normal (9) + Magic (3) + Rare (1) Sentinels of Dominance in PoB1 act_str.lua
            totalNonVaalMinions += gm.count ?? evalLim(9, 'ActiveSentinelOfDominanceLimit') + 4;
          } else if (/^absolution/.test(nm) && allowsType('sentinel of absolution') && !seenMinionSkills.has('absolution')) {
            seenMinionSkills.add('absolution');
            totalNonVaalMinions += gm.count ?? 3;
          }
        }
      }
      if (!hasTriggeredPhantasm && soulwrestTrigLv > 0) {
        basePhantasmSum += phantasmLimByLv(soulwrestTrigLv);
      }
      if (basePhantasmSum > 0 && allowsType('phantasm')) {
        let phMore = db.more('ActivePhantasmLimit');
        if (hasDarkMonarchPhantasmDouble && phMore < 1.99) phMore *= 2;
        if (bestPhantasmCong > 0) phMore *= 1 + bestPhantasmCong / 100;
        totalNonVaalMinions += Math.floor((basePhantasmSum + db.sum('BASE', 'ActivePhantasmLimit')) * phMore + 1e-9);
      }
      if (distinctGolems > 0) {
        const golemCap = evalLim(1, 'ActiveGolemLimit');
        let explicitGolemCount = 0;
        for (const grp of build.skills) {
          if (!grp.enabled) continue;
          for (const gm of grp.gems) {
            if (!gm.enabled || !gm.count) continue;
            const gd = getGemById('poe1', gm.gemId);
            if (gd && /^summon .*golem/i.test(gd.name.en)) {
              explicitGolemCount += gm.count;
            }
          }
        }
        totalNonVaalMinions += Math.min(golemCap, Math.max(distinctGolems, explicitGolemCount));
      }
      if (totalNonVaalMinions > 0) {
        if (db.getEvalContext().multipliers.NonVaalSummonedMinion === undefined) {
          db.setMultiplier('NonVaalSummonedMinion', totalNonVaalMinions);
          db.setStat('NonVaalSummonedMinion', totalNonVaalMinions);
        }
        if (db.getEvalContext().multipliers.SummonedMinion === undefined) {
          db.setMultiplier('SummonedMinion', totalNonVaalMinions);
          db.setStat('SummonedMinion', totalNonVaalMinions);
        }
      }
    }
  }

  // Necromancer Commander of Darkness per-aura speed bonus (now that activeAuraCount is resolved)
  if (
    build.game === 'poe1' &&
    activeAuraCount > 0 &&
    allAllocatedNodeDefs.some((n) => n.name.en.trim().toLowerCase() === 'commander of darkness')
  ) {
    const speedBonus = activeAuraCount * 3;
    let hasParsedCommanderSpeed = false;
    for (const [key, list] of db.entriesByPrefix('Speed')) {
      if (key !== 'Speed') continue;
      if (list.some((m) => m.source.toLowerCase().includes('commander of darkness'))) {
        hasParsedCommanderSpeed = true;
        break;
      }
    }
    if (!hasParsedCommanderSpeed) {
      db.addMod({ name: 'Speed', type: 'INC', value: speedBonus, flags: ModFlag.Attack, keywordFlags: 0, source: 'Ascendancy: Commander of Darkness' });
      db.addMod({ name: 'Speed', type: 'INC', value: speedBonus, flags: ModFlag.Spell, keywordFlags: 0, source: 'Ascendancy: Commander of Darkness' });
    }
    db.addMod({ name: 'MinionSpeed', type: 'INC', value: speedBonus, flags: 0, keywordFlags: 0, source: 'Ascendancy: Commander of Darkness' });
  }

  const hasMasterfulForm = allAllocatedNodeDefs.some(
    (n) => n.name.en.trim().toLowerCase() === 'masterful form',
  );
  const hasBadgeOfBrotherhood = (build.game === 'poe1' && db.flag('BadgeOfTheBrotherhood')) || nonFlaskEquippedForUniques.some(
    (e) => e.item.name.trim().toLowerCase() === 'badge of the brotherhood',
  );
  const attackChargeOverride = (charge: 'Power' | 'Frenzy' | 'Endurance', value: number): number | undefined => {
    const override = build.game === 'poe2' || attackShrines ? Number(cfg.rawInputs?.[`override${charge}Charges`]) : NaN;
    return Number.isFinite(override) ? Math.max(0, override) : value !== 3 ? value : undefined;
  };
  const chargesAndRage = resolveEffectiveChargesAndRage({
    baseMaxPower: 3,
    extraMaxPower: db.sum('BASE', 'MaxPowerCharges'),
    baseMaxFrenzy: 3,
    extraMaxFrenzy: db.sum('BASE', 'MaxFrenzyCharges'),
    baseMaxEndurance: 3,
    extraMaxEndurance: db.sum('BASE', 'MaxEnduranceCharges'),
    masterfulForm: hasMasterfulForm,
    badgeOfTheBrotherhood: hasBadgeOfBrotherhood,
    usePowerCharges: cfg.usePowerCharges,
    countAsMaxPower: uniqueGearResult.ralakeshCharges.power || db.flag('CountAsMaxPowerCharges'),
    explicitPowerCharges: attackChargeOverride('Power', cfg.powerCharges),
    useFrenzyCharges: cfg.useFrenzyCharges,
    countAsMaxFrenzy: uniqueGearResult.ralakeshCharges.frenzy || db.flag('CountAsMaxFrenzyCharges'),
    explicitFrenzyCharges: attackChargeOverride('Frenzy', cfg.frenzyCharges),
    useEnduranceCharges: cfg.useEnduranceCharges,
    countAsMaxEndurance: uniqueGearResult.ralakeshCharges.endurance || db.flag('CountAsMaxEnduranceCharges'),
    explicitEnduranceCharges: attackChargeOverride('Endurance', cfg.enduranceCharges),
    baseMaxRage: 30,
    extraMaxRage: db.sum('BASE', 'MaximumRage'),
    useRage: Boolean(
      (cfg.rage && cfg.rage > 0) ||
        (typeof cfg.rawInputs?.multiplierRage === 'number' && cfg.rawInputs.multiplierRage > 0),
    ),
    explicitRage:
      cfg.rage && cfg.rage > 0
        ? cfg.rage
        : typeof cfg.rawInputs?.multiplierRage === 'number' && Number.isFinite(cfg.rawInputs.multiplierRage)
          ? cfg.rawInputs.multiplierRage
          : cfg.rage,
  });

  const extraMaxPowerVal = db.sum('BASE', 'MaxPowerCharges');
  const extraMaxFrenzyVal = db.sum('BASE', 'MaxFrenzyCharges');
  const extraMaxEnduranceVal = db.sum('BASE', 'MaxEnduranceCharges');
  const maxPower =
    cfg.usePowerCharges && cfg.powerCharges > 3 && extraMaxPowerVal === 0
      ? Math.round(cfg.powerCharges)
      : chargesAndRage.maxPower;
  const maxFrenzy =
    cfg.useFrenzyCharges && cfg.frenzyCharges > 3 && extraMaxFrenzyVal === 0
      ? Math.round(cfg.frenzyCharges)
      : chargesAndRage.maxFrenzy;
  const maxEndurance =
    cfg.useEnduranceCharges && cfg.enduranceCharges > 3 && extraMaxEnduranceVal === 0
      ? Math.round(cfg.enduranceCharges)
      : chargesAndRage.maxEndurance;
  const minPower = Math.min(maxPower, Math.max(0, Math.round(db.sum('BASE', 'MinPowerCharges'))));
  const minFrenzy = Math.min(maxFrenzy, Math.max(0, Math.round(db.sum('BASE', 'MinFrenzyCharges'))));
  const minEndurance = Math.min(maxEndurance, Math.max(0, Math.round(db.sum('BASE', 'MinEnduranceCharges'))));
  const activePower = Math.max(
    cfg.usePowerCharges && cfg.powerCharges > 3 && extraMaxPowerVal === 0
      ? Math.round(cfg.powerCharges)
      : chargesAndRage.power,
    minPower,
  );
  const activeFrenzy = Math.max(
    cfg.useFrenzyCharges && cfg.frenzyCharges > 3 && extraMaxFrenzyVal === 0
      ? Math.round(cfg.frenzyCharges)
      : chargesAndRage.frenzy,
    minFrenzy,
  );
  const activeEndurance = Math.max(
    cfg.useEnduranceCharges && cfg.enduranceCharges > 3 && extraMaxEnduranceVal === 0
      ? Math.round(cfg.enduranceCharges)
      : chargesAndRage.endurance,
    minEndurance,
  );

  db.setMultiplier('PowerCharge', activePower);
  db.setMultiplier('FrenzyCharge', activeFrenzy);
  db.setMultiplier('EnduranceCharge', activeEndurance);
  db.setStat('PowerCharges', activePower);
  db.setStat('FrenzyCharges', activeFrenzy);
  db.setStat('EnduranceCharges', activeEndurance);
  db.setMultiplier('RemovablePowerCharge', Math.max(0, activePower - minPower));
  db.setMultiplier('RemovableFrenzyCharge', Math.max(0, activeFrenzy - minFrenzy));
  db.setMultiplier('RemovableEnduranceCharge', Math.max(0, activeEndurance - minEndurance));
  if (build.game === 'poe2') {
    if (activePower - minPower >= 1 && cfg.rawInputs?.conditionConsumedPowerChargeRecently !== false) {
      db.setCondition('ConsumedPowerChargeRecently', true);
    }
    if (activeFrenzy - minFrenzy >= 1 && cfg.rawInputs?.conditionConsumedFrenzyChargeRecently !== false) {
      db.setCondition('ConsumedFrenzyChargeRecently', true);
    }
    if (activeEndurance - minEndurance >= 1 && cfg.rawInputs?.conditionConsumedEnduranceChargeRecently !== false) {
      db.setCondition('ConsumedEnduranceChargeRecently', true);
    }
  }
  db.setMultiplier('Rage', chargesAndRage.rage);
  db.setStat('Rage', chargesAndRage.rage);
  // PoE 1 Berserk gem (`poe1_berserk`) grants `40 + (lv - 1) + floor(qual * 0.5)%` increased Rage Effect
  // (must be injected BEFORE effRageEffect & Crave the Slaughter so both MORE Attack Damage and Attack Speed scale!).
  if (build.game === 'poe1' && chargesAndRage.rage > 0) {
    let bestPoe1Berserk: { level: number; quality: number } | undefined;
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = getGemById('poe1', gm.gemId);
        if (gd && gd.name.en.trim().toLowerCase() === 'berserk') {
          if (!bestPoe1Berserk || gm.level > bestPoe1Berserk.level) {
            bestPoe1Berserk = { level: gm.level, quality: gm.quality ?? 0 };
          }
        }
      }
    }
    if (bestPoe1Berserk) {
      const alreadyHasBerserkRageEff = db
        .calcStat('RageEffect')
        .sources.some((s) => s.type === 'INC' && /\bberserk\b/i.test(s.source));
      if (!alreadyHasBerserkRageEff) {
        const bLv = Math.min(40, Math.max(1, bestPoe1Berserk.level));
        const attackMain = initialMainGroup?.gems.some((gem) => gem.enabled &&
          (getGemById('poe1', gem.gemId)?.modFlags ?? 0) & ModFlag.Attack);
        const bEff = 40 + (bLv - 1) + (attackMain ? 0 : Math.floor(Math.max(0, bestPoe1Berserk.quality) * 0.5));
        db.addMod({
          name: 'RageEffect',
          type: 'INC',
          value: bEff,
          flags: 0,
          keywordFlags: 0,
          source: `Skill: Berserk (Lv.${bLv})`,
        });
      }
    }
  }
  // PoE 2 Berserk persistent buff (`poe2_berserk`): inject RageEffect INC BEFORE effRageEffect & Defence
  // so `Every Rage also grants 1% increased Armour / Evasion` scales accurately on Defence too!
  if (build.game === 'poe2' && chargesAndRage.rage > 0) {
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      if (grp.weaponSets && grp.weaponSets.length > 0 && !grp.weaponSets.includes(build.activeWeaponSet)) {
        continue;
      }
      const bGem = grp.gems.find(
        (gm) => gm.enabled && gm.enableGlobal1 !== false && getGemById('poe2', gm.gemId)?.id === 'poe2_berserk',
      );
      if (!bGem) continue;
      const bDef = getGemById('poe2', bGem.gemId)!;
      const globalGemLv = Math.floor(db.sum('BASE', 'GemLevel:all') + 1e-9);
      let extraSupLv = 0;
      const bSupportNames = grp.gems
        .filter((gm) => gm.enabled && gm !== bGem)
        .map((gm) => getGemById('poe2', gm.gemId))
        .filter((d): d is NonNullable<typeof d> => Boolean(d && d.category === 'support'))
        .map((d) => d.name.en.trim().toLowerCase());
      const otherNonUhtred = bSupportNames.filter((n) => !/^uhtred's\b/.test(n)).length;
      for (const sn of bSupportNames) {
        if (sn === "uhtred's exodus" && otherNonUhtred === 0) extraSupLv += 3;
        else if (sn === "uhtred's omen" && otherNonUhtred <= 1) extraSupLv += 2;
        else if (sn === "uhtred's augury" && otherNonUhtred <= 2) extraSupLv += 1;
      }
      const bLv = Math.min(40, Math.max(1, bGem.level + globalGemLv + extraSupLv));
      const bQual = Math.max(0, (bGem.quality ?? 0) + Math.floor(db.sum('BASE', 'GemQuality:all') + 1e-9));
      const bCmods = resolveGemLevelEntry(bDef, bLv)?.compiledMods ?? bDef.compiledMods ?? [];
      const rawEff =
        (bCmods.find((m) => m.name === 'RageEffect' && typeof m.value === 'number')?.value as number | undefined) ??
        (bLv <= 30 ? 39 + bLv : 69 + Math.floor((bLv - 30) / 2));
      const desiredEff = rawEff + Math.floor(bQual * 0.5);
      const alreadyHas = db
        .calcStat('RageEffect')
        .sources.some((s) => s.type === 'INC' && /\bberserk\b/i.test(s.source));
      if (!alreadyHas && desiredEff > 0) {
        db.addMod({
          name: 'RageEffect',
          type: 'INC',
          value: desiredEff,
          flags: 0,
          keywordFlags: 0,
          source: `Skill: Berserk (Lv.${bLv})`,
        });
      }
      break;
    }
  }
  const rageEffScale =
    Math.max(0, 1 + db.sum('INC', 'RageEffect') / 100) * db.more('RageEffect');
  const rageEffOverride = db.override('RageEffect');
  // Legacy parser entries retain the gain stat instead of PoB's capability
  // flag. Their weapon flags must not hide the existence of a Rage source.
  const legacyCanGainRage = db.entriesByPrefix('RageOn').some(([, mods]) =>
    mods.some((mod) => mod.type === 'BASE' && typeof mod.value === 'number' && mod.value > 0));
  const supportProvidesRage = build.game === 'poe1' && build.skills.some((group) => group.enabled &&
    (!group.weaponSets?.length || group.weaponSets.includes(build.activeWeaponSet)) &&
    group.gems.some((gem) => {
      const def = gem.enabled ? getGemById('poe1', gem.gemId) : undefined;
      return def?.category === 'active' && (def.modFlags & ModFlag.Attack) !== 0 && (def.modFlags & ModFlag.Melee) !== 0;
    }) && group.gems.some((gem) => {
      const def = gem.enabled ? getGemById('poe1', gem.gemId) : undefined;
      return def?.category === 'support' && def.compiledMods?.some((mod) =>
        mod.name === 'Condition:CanGainRage' && mod.type === 'FLAG' && mod.value === true && mod.target === 'player');
    }));
  const effRageEffect =
    build.game === 'poe1' && !db.flag('Condition:CanGainRage') && !supportProvidesRage && !legacyCanGainRage && db.sum('BASE', 'RageRegen') <= 0
      ? 0
      : rageEffOverride !== null
      ? Math.floor(rageEffOverride + 1e-9)
      : Math.floor(chargesAndRage.rage * rageEffScale + 1e-9);
  db.setMultiplier('RageEffect', effRageEffect);
  if (build.game === 'poe2' && effRageEffect > chargesAndRage.rage) {
    db.setStat('Rage', effRageEffect);
  }
  // PoE 2 Pre-Defence Combat & Totem Conditions (`CalcSetup.lua:717-735`):
  // Auto-populate `HitRecently`, `HitWithMeleeAttackRecently`, and `SummonedTotem` when main skill matches.
  if (build.game === 'poe2') {
    db.setCondition('BeenHitRecently', Boolean(cfg.rawInputs?.conditionBeenHitRecently));
  }
  if (build.game === 'poe2' && initialMainGroup) {
    const mainActiveForDef = initialMainGroup.gems
      .filter((gm) => gm.enabled)
      .map((gm) => getGemById('poe2', gm.gemId))
      .find((d) => d && d.category === 'active' && !isPoe2MetaGemDefinition(d));
    const hasTotemSupport = initialMainGroup.gems.some((gm) => {
      if (!gm.enabled) return false;
      const gd = getGemById('poe2', gm.gemId);
      return Boolean(gd && gd.category === 'support' && (gd.tags.includes('totem') || /totem/i.test(gd.name.en)));
    });
    const isTotemMain = Boolean(
      mainActiveForDef &&
        (hasTotemSupport || initialMainGroup.gems.some((gem) => {
          const def = gem.enabled ? getGemById('poe2', gem.gemId) : undefined;
          return def?.skillTypes?.some((type) => /Summons(?:Attack)?Totem/i.test(type));
        }) ||
          mainActiveForDef.tags.includes('totem') ||
          (mainActiveForDef.skillTypes ?? []).some((t) => /^(?:Totem|Summons(?:Attack)?Totem|UsedByTotem)$/i.test(t)) ||
          /mortar cannon|ballista|ancestral warrior|shockwave totem|dark effigy/i.test(mainActiveForDef.name.en)),
    );
    if (isTotemMain && cfg.rawInputs?.conditionSummonedTotemRecently !== false) {
      db.setCondition('SummonedTotemRecently', true);
    }
    if (
      isTotemMain &&
      cfg.rawInputs?.totemsSummoned === undefined &&
      cfg.rawInputs?.multiplierSummonedTotem === undefined
    ) {
      const totemLim = Math.max(1, 1 + Math.floor(db.sum('BASE', ['ActiveTotemLimit', 'ActiveBallistaTotemsLimit'])));
      db.setCondition('HaveTotem', true);
      db.setMultiplier('SummonedTotem', totemLim);
      db.setMultiplier('ActiveTotem', totemLim);
      db.setMultiplier('TotemsSummoned', totemLim);
    }
    const isDirectPlayerHit = Boolean(
      mainActiveForDef &&
        !mainActiveForDef.minionBase &&
        !isTotemMain &&
        ((mainActiveForDef.modFlags & ModFlag.Hit) !== 0 ||
          mainActiveForDef.tags.includes('attack') ||
          (mainActiveForDef.tags.includes('spell') && Boolean(mainActiveForDef.baseDamage))),
    );
    if (isDirectPlayerHit && cfg.rawInputs?.conditionHitRecently !== false) {
      db.setCondition('HitRecently', true);
      if (
        mainActiveForDef &&
        (mainActiveForDef.modFlags & (ModFlag.Attack | ModFlag.Melee)) === (ModFlag.Attack | ModFlag.Melee) &&
        cfg.rawInputs?.conditionHitWithMeleeAttackRecently !== false
      ) {
        db.setCondition('HitWithMeleeAttackRecently', true);
      }
    }
  }
  if (chargesAndRage.maxRage > 0 && chargesAndRage.rage >= chargesAndRage.maxRage) {
    db.setCondition('HaveMaximumRage', true);
  }
  if (effRageEffect > 0 && !db.flag('NoRageEffect')) {
    const grantsSpell =
      db.flag('Condition:RageSpellDamage') || db.flag('RageSpellDamage');
    db.addMod({
      name: 'Damage',
      type: 'MORE',
      value: effRageEffect,
      flags: grantsSpell ? ModFlag.Spell : ModFlag.Attack,
      keywordFlags: 0,
      source: `Rage (${chargesAndRage.rage})`,
    });
  }
  db.setCondition('WeaponSet1', build.activeWeaponSet === 1);
  db.setCondition('WeaponSet2', build.activeWeaponSet === 2);

  if (build.game === 'poe1' && activePower > 0) {
    db.addMod({
      name: 'CritChance',
      type: 'INC',
      value: activePower * 50,
      flags: 0,
      keywordFlags: 0,
      source: `Power Charges (${activePower})`,
    });
    if (db.flag('InnerConviction')) {
      db.addMod({
        name: 'Damage',
        type: 'MORE',
        value: activePower * 3,
        flags: ModFlag.Spell,
        keywordFlags: 0,
        source: `Inner Conviction (${activePower} Power Charges)`,
      });
    }
  }
  const convertsFrenzyToAffliction = build.game === 'poe1' && db.flag('AfflictionChargesInsteadOfFrenzy');
  const countsAsMaxFrenzy = uniqueGearResult.ralakeshCharges.frenzy || db.flag('CountAsMaxFrenzyCharges');
  const ordinaryFrenzy = convertsFrenzyToAffliction && !countsAsMaxFrenzy ? 0 : activeFrenzy;
  if (build.game === 'poe1' && activeFrenzy > 0) {
    // Gaining alternate charges is independent of Ralakesh's counted ordinary charges.
    if (convertsFrenzyToAffliction && cfg.useFrenzyCharges) {
      db.setMultiplier('AfflictionCharge', activeFrenzy);
      db.addMod({
        name: 'Damage',
        type: 'MORE',
        value: activeFrenzy * 8,
        flags: 0,
        keywordFlags: KeywordFlag.Ailment,
        source: `Affliction Charges (${activeFrenzy})`,
      });
    }
    if (ordinaryFrenzy > 0) {
      db.addMod({ name: 'Speed', type: 'INC', value: ordinaryFrenzy * 4, flags: ModFlag.Attack, keywordFlags: 0, source: `Frenzy Charges (${ordinaryFrenzy})` });
      db.addMod({ name: 'Speed', type: 'INC', value: ordinaryFrenzy * 4, flags: ModFlag.Spell, keywordFlags: 0, source: `Frenzy Charges (${ordinaryFrenzy})` });
      db.addMod({ name: 'Damage', type: 'MORE', value: ordinaryFrenzy * 4, flags: 0, keywordFlags: 0, source: `Frenzy Charges (${ordinaryFrenzy})` });
    }
    db.setMultiplier('FrenzyCharge', ordinaryFrenzy);
    db.setStat('FrenzyCharges', ordinaryFrenzy);
  }
  if (build.game === 'poe1' && activeEndurance > 0) {
    // Official PoE 1 3.25+ / 3.30 Endurance Charges: +4% Phys & Ele Damage Reduction per charge (no longer +4% Ele Res)
    db.addMod({ name: 'PhysDamageReduction', type: 'BASE', value: activeEndurance * 4, flags: 0, keywordFlags: 0, source: `Endurance Charges (${activeEndurance})` });
  }
  injectChargeScaling(db, 'Power', activePower);
  injectChargeScaling(db, 'Frenzy', ordinaryFrenzy);
  injectChargeScaling(db, 'Endurance', activeEndurance);

  if (cfg.enemyTaunted) {
    const tauntDmg = db.sum('BASE', 'TauntedEnemyDamageTaken');
    if (tauntDmg > 0) {
      db.addMod({
        name: 'EnemyDamageTaken',
        type: 'INC',
        value: tauntDmg,
        flags: 0,
        keywordFlags: 0,
        source: 'Worthy Foe (Taunted Enemy)',
      });
    }
    if (db.flag('TauntedHitsCantBeEvaded')) {
      db.addMod({
        name: 'HitsCantBeEvaded',
        type: 'FLAG',
        value: true,
        flags: ModFlag.Attack,
        keywordFlags: 0,
        source: 'Worthy Foe (Taunted Enemy)',
      });
    }
  }

  // Phase 17 endgame ascendancy / defence mechanics (after tree, items & custom mods load)
  if (db.flag('BodyArmourDoubled') && bodyLocalArmour > 0) {
    db.addMod({
      name: 'Armour',
      type: 'BASE',
      value: bodyLocalArmour,
      flags: 0,
      keywordFlags: 0,
      source: 'Unbreakable (Body Armour doubled)',
    });
  }
  const esPerBodyEvasion = db.sum('BASE', 'EsPerBodyEvasion');
  if (esPerBodyEvasion > 0 && bodyLocalEvasion > 0) {
    db.addMod({
      name: 'EnergyShield',
      type: 'BASE',
      value: Math.floor(bodyLocalEvasion * esPerBodyEvasion),
      flags: 0,
      keywordFlags: 0,
      source: 'Escape Artist (Body Armour Evasion)',
    });
  }
  const evasionPerHelmetEs = db.sum('BASE', 'EvasionPerHelmetEs');
  if (evasionPerHelmetEs > 0 && helmetLocalEs > 0) {
    db.addMod({
      name: 'Evasion',
      type: 'BASE',
      value: Math.floor(helmetLocalEs * evasionPerHelmetEs),
      flags: 0,
      keywordFlags: 0,
      source: 'Escape Artist (Helmet Energy Shield)',
    });
  }
  const lifePerBodyEsPct = db.sum('BASE', 'LifePerBodyEsPct');
  if (lifePerBodyEsPct > 0 && bodyLocalEs > 0) {
    db.addMod({
      name: 'Life',
      type: 'BASE',
      value: Math.floor((bodyLocalEs * lifePerBodyEsPct) / 100),
      flags: 0,
      keywordFlags: 0,
      source: 'Crimson Power (Body Armour Energy Shield)',
    });
  }
  const lifeIncPerCorrupted = db.sum('BASE', 'LifeIncPerCorruptedItem');
  if (lifeIncPerCorrupted > 0 && corruptedEquippedCount > 0) {
    db.addMod({
      name: 'Life',
      type: 'INC',
      value: lifeIncPerCorrupted * corruptedEquippedCount,
      flags: 0,
      keywordFlags: 0,
      source: `Corrupted Items Equipped (${corruptedEquippedCount})`,
    });
  }
  const moreDamagePerMastery = db.sum('BASE', 'MoreDamagePerMastery');
  if (moreDamagePerMastery > 0) {
    const masteryCount = build.game === 'poe1'
      ? distinctMasteryTypes.size
      : Object.keys(build.tree.masteryEffects ?? {}).length;
    if (masteryCount > 0) {
      db.addMod({
        name: 'Damage',
        type: 'MORE',
        value: masteryCount * moreDamagePerMastery,
        flags: 0,
        keywordFlags: 0,
        source: `Polymath (${masteryCount} Masteries)`,
      });
    }
  }
  // Crave the Slaughter: Every Rage also grants X% increased Attack Speed (scaled by RageEffect)
  if (cfg.rage && cfg.rage > 0) {
    const maxRage = Math.max(0, 30 + Math.round(db.sum('BASE', 'MaximumRage')));
    const rageStacks = Math.min(maxRage, Math.max(0, Math.round(cfg.rage)));
    const rageAsPerStack = db.sum('BASE', 'RageGrantsAttackSpeed');
    const rageEffMult = Math.max(0, 1 + db.sum('INC', 'RageEffect') / 100);
    const effRageAs = Math.floor(rageStacks * rageAsPerStack * rageEffMult + 1e-9);
    if (effRageAs > 0) {
      db.addMod({
        name: 'Speed',
        type: 'INC',
        value: effRageAs,
        flags: ModFlag.Attack,
        keywordFlags: 0,
        source: `Crave the Slaughter (${rageStacks} Rage)`,
      });
    }
  }

  // 6. Compute Attributes & inject Attribute-derived bonuses per GameRuleset
  const strStat = db.calcStat('Str');
  const dexStat = db.calcStat('Dex');
  const intStat = db.calcStat('Int');
  const str = Math.round(strStat.total);
  const dex = Math.round(dexStat.total);
  const int = Math.round(intStat.total);

  db.setStat('Str', str);
  db.setStat('Dex', dex);
  db.setStat('Int', int);
  db.setStat('LowestAttr', Math.min(str, dex, int));

  injectAttributeScaling(db, str, dex, int);

  const skipAllAttrInherent =
    timelessEval.supremeOstentation || db.flag('NoAttributeBonuses') || db.flag('SupremeOstentation');

  if (
    ruleset.lifePerStrength > 0 &&
    !skipAllAttrInherent &&
    !timelessEval.noStrLifeBonus &&
    !db.flag('NoStrLifeBonus')
  ) {
    const effLifePerStr = db.flag('StrLifeHalved')
      ? ruleset.lifePerStrength * 0.5
      : ruleset.lifePerStrength;
    db.addMod({ name: 'Life', type: 'BASE', value: Math.floor(str * effLifePerStr), flags: 0, keywordFlags: 0, source: `Strength (${str})` });
  }
  const hasIronFortressEquipped = nonFlaskEquippedForUniques.some(
    (e) => e.item.name.trim().toLowerCase() === 'the iron fortress',
  );
  const effectiveMeleePhysPerStr =
    build.game === 'poe1' && hasIronFortressEquipped
      ? 0.3
      : ruleset.meleePhysPctPerStrength;
  const strDmgBonus =
    effectiveMeleePhysPerStr > 0 && !skipAllAttrInherent
      ? Math.floor(str * effectiveMeleePhysPerStr)
      : 0;
  if (strDmgBonus > 0) {
    db.addMod({
      name: 'PhysicalDamage',
      type: 'INC',
      value: strDmgBonus,
      flags: ModFlag.Melee,
      keywordFlags: 0,
      source: hasIronFortressEquipped ? `Strength (${str}, The Iron Fortress)` : `Strength (${str})`,
    });
    if (hasIronFortressEquipped) {
      db.addMod({ name: 'StrDmgBonusRatioOverrideApplied', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: 'The Iron Fortress' });
    }
    if (db.flag('IronWill')) {
      db.addMod({ name: 'Damage', type: 'INC', value: strDmgBonus, flags: ModFlag.Spell, keywordFlags: 0, source: `Iron Will (Strength ${str})` });
    }
    if (db.flag('IronGrip')) {
      db.addMod({
        name: 'PhysicalDamage',
        type: 'INC',
        value: strDmgBonus,
        flags: ModFlag.Attack | ModFlag.Projectile,
        keywordFlags: 0,
        source: `Iron Grip (Strength ${str})`,
      });
    }
  }
  if (
    ruleset.accuracyPerDexterity > 0 &&
    !skipAllAttrInherent &&
    !timelessEval.noDexAccuracyBonus &&
    !db.flag('NoDexAccuracyBonus')
  ) {
    db.addMod({ name: 'Accuracy', type: 'BASE', value: Math.floor(dex * ruleset.accuracyPerDexterity), flags: 0, keywordFlags: 0, source: `Dexterity (${dex})` });
  }
  const ironReflexes = db.flag('IronReflexes');
  const noDexEvasionBonus =
    db.flag('NoDexBonusToEvasion') || db.flag('NoDexEvasionBonus') || db.flag('Magebane');
  if (
    ruleset.evasionPctPerDexterity > 0 &&
    !ironReflexes &&
    !skipAllAttrInherent &&
    !noDexEvasionBonus
  ) {
    db.addMod({ name: 'Evasion', type: 'INC', value: Math.floor(dex * ruleset.evasionPctPerDexterity), flags: 0, keywordFlags: 0, source: `Dexterity (${dex})` });
  }
  if (
    ruleset.manaPerIntelligence > 0 &&
    !skipAllAttrInherent &&
    !timelessEval.noIntManaBonus &&
    !db.flag('NoIntManaBonus')
  ) {
    db.addMod({ name: 'Mana', type: 'BASE', value: Math.floor(int * ruleset.manaPerIntelligence), flags: 0, keywordFlags: 0, source: `Intelligence (${int})` });
  }
  if (
    ruleset.esPctPerIntelligence > 0 &&
    !skipAllAttrInherent &&
    !db.flag('NoIntEsBonus') &&
    !db.flag('NoIntBonusToES')
  ) {
    db.addMod({ name: 'EnergyShield', type: 'INC', value: Math.floor(int * ruleset.esPctPerIntelligence), flags: 0, keywordFlags: 0, source: `Intelligence (${int})` });
  }
  if (db.flag('CritChancePerLowerStrInt')) {
    const lowerAttr = Math.min(str, int);
    if (lowerAttr > 0) {
      db.addMod({
        name: 'CritChance',
        type: 'INC',
        value: lowerAttr,
        flags: 0,
        keywordFlags: 0,
        source: `Righteous Providence (min Str/Int = ${lowerAttr})`,
      });
    }
  }

  // PoE 1 Champion Fortitude + Unstoppable Hero (3% MORE Armour & Evasion, 3% INC Attack Speed per Fortification > 20)
  if (build.game === 'poe1' && (db.flag('AlwaysFortified') || cfg.fortified || db.flag('UnstoppableHero'))) {
    const maxFort = Math.max(
      0,
      20 + Math.round(db.sum('BASE', 'MaxFortification') + db.sum('BASE', 'MaximumFortification')),
    );
    const effFort =
      cfg.fortificationStacks !== undefined && cfg.fortificationStacks !== 20
        ? Math.min(maxFort, Math.max(0, Math.round(cfg.fortificationStacks)))
        : db.flag('AlwaysFortified') || cfg.fortified
          ? maxFort
          : 0;
    db.setMultiplier('Fortification', effFort);
    if (db.flag('UnstoppableHero') && effFort > 20) {
      const above20 = effFort - 20;
      db.addMod({
        name: 'Armour',
        type: 'MORE',
        value: above20 * 3,
        flags: 0,
        keywordFlags: 0,
        source: `Unstoppable Hero (${effFort} Fortification)`,
      });
      db.addMod({
        name: 'Evasion',
        type: 'MORE',
        value: above20 * 3,
        flags: 0,
        keywordFlags: 0,
        source: `Unstoppable Hero (${effFort} Fortification)`,
      });
      db.addMod({
        name: 'Speed',
        type: 'INC',
        value: above20 * 3,
        flags: ModFlag.Attack,
        keywordFlags: 0,
        source: `Unstoppable Hero (${effFort} Fortification)`,
      });
    }
  }

  // 7. Compute Defence Output (matching official PoB CalcDefence.lua resource conversion order: ES -> Mana BEFORE Life -> ES!)
  const poe2Eb = build.game === 'poe2' && (db.flag('Poe2EldritchBattery') || db.flag('EldritchBattery'));
  if (poe2Eb && !db.flag('Poe2EldritchBatteryApplied')) {
    const preEbEsBase = Math.max(0, db.calcStat('EnergyShield').base);
    if (preEbEsBase > 0) {
      db.addMod({ name: 'Mana', type: 'BASE', value: preEbEsBase, flags: 0, keywordFlags: 0, source: 'Eldritch Battery (ES -> Mana)' });
      db.addMod({ name: 'EnergyShield', type: 'BASE', value: -preEbEsBase, flags: 0, keywordFlags: 0, source: 'Eldritch Battery (ES -> Mana)' });
    }
    db.addMod({ name: 'Poe2EldritchBatteryApplied', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: 'Eldritch Battery' });
  }

  const rawLifeEval = db.calcStat('Life');
  const lifeConvToEsPct = Math.min(100, Math.max(0, db.sum('BASE', 'LifeConvertToES')));
  if (
    build.game !== 'poe1' &&
    lifeConvToEsPct > 0 &&
    (build.game === 'poe2' ? rawLifeEval.base > 0 : rawLifeEval.total > 1)
  ) {
    const convertedBase = Math.round(rawLifeEval.base * (lifeConvToEsPct / 100));
    db.addMod({ name: 'EnergyShield', type: 'BASE', value: convertedBase, flags: 0, keywordFlags: 0, source: 'Life Converted to Energy Shield' });
  }

  const poe2LifeTotalExtra = build.game === 'poe2' ? db.sum('BASE', 'LifeTotal') : 0;
  const poe2RawManaTotalExtra = build.game === 'poe2' ? db.sum('BASE', 'ManaTotal') : 0;
  const poe2RawEsTotalExtra = build.game === 'poe2' ? db.sum('BASE', 'EnergyShieldTotal') : 0;
  const poe2EsTotalExtra = poe2Eb ? 0 : poe2RawEsTotalExtra;
  const poe2ManaTotalExtra = poe2Eb
    ? poe2RawManaTotalExtra + Math.max(0, poe2RawEsTotalExtra)
    : poe2RawManaTotalExtra;

  const prelimLifeEval = db.calcStat('Life');
  const prelimLife =
    lifeConvToEsPct > 0 && prelimLifeEval.total > 1
      ? Math.max(1, Math.round(prelimLifeEval.total * (1 - lifeConvToEsPct / 100) + poe2LifeTotalExtra))
      : Math.round(prelimLifeEval.total + poe2LifeTotalExtra);
  const prelimMana = Math.round(db.calcStat('Mana').total + poe2ManaTotalExtra);
  const prelimEs = Math.round(db.calcStat('EnergyShield').total + poe2EsTotalExtra);
  const prelimAcc = Math.round(db.calcStat('Accuracy').total);
  if (
    !db.flag('BlackScytheTraining') &&
    (build.game === 'poe2'
      ? Boolean(
          build.config.rawInputs?.conditionHaveEnergyShield ||
            build.config.rawInputs?.conditionFullEnergyShield,
        )
      : prelimEs > 0 || (lifeConvToEsPct > 0 && rawLifeEval.total > 1))
  ) {
    db.setCondition('HaveEnergyShield', true);
  }

  // Post-Life Ascendancy Mechanics (Gore Spike, Beidat's Hand/Will/Gaze, Smith of Kitava, Juggernaut Undeniable, Chieftain Valako/Tasalio, Slayer Masterful Form, Assassin Deadly Infusion)
  applyPostLifeAscendancyMechanics({
    game: build.game,
    db,
    allocatedNodes: allAllocatedNodeDefs,
    config: cfg,
    str,
    dex,
    int,
    maxLife: prelimLife,
    maxMana: prelimMana,
    maxEnergyShield: prelimEs,
    accuracy: prelimAcc,
    maxPowerCharges: maxPower,
    maxFrenzyCharges: maxFrenzy,
    maxEnduranceCharges: maxEndurance,
    activePowerCharges: activePower,
  });
  // Deduplicate Juggernaut Undeniable +2 Accuracy per Strength if BOTH `Tree: Undeniable` (AccuracyRatingPerAttr:Strength)
  // AND `Ascendancy: Undeniable` (from applyPostLifeAscendancyMechanics) emitted flat Str*2 Accuracy!
  if (
    build.game === 'poe1' &&
    allAllocatedNodeDefs.some((n) => n.name.en.trim().toLowerCase() === 'undeniable')
  ) {
    const accSrcs = db.calcStat('Accuracy').sources;
    const hasTreeStrAcc = accSrcs.some((s) => s.type === 'BASE' && /tree:\s*undeniable/i.test(s.source) && /\(strength/i.test(s.source));
    const ascStrAcc = accSrcs.find((s) => s.type === 'BASE' && s.source === 'Ascendancy: Undeniable' && typeof s.value === 'number' && s.value === Math.floor(str * 2));
    if (hasTreeStrAcc && ascStrAcc && typeof ascStrAcc.value === 'number' && ascStrAcc.value > 0) {
      db.addMod({
        name: 'Accuracy',
        type: 'BASE',
        value: -ascStrAcc.value,
        flags: 0,
        keywordFlags: 0,
        source: 'Ascendancy: Undeniable (Dedup Str Accuracy)',
      });
    }
    if (
      db
        .calcStat('Speed', ModFlag.Attack)
        .sources.some((s) => s.type === 'INC' && s.source === 'Ascendancy: Undeniable')
    ) {
      const postUndeniableAcc = Math.round(db.calcStat('Accuracy').total);
      const deltaUndeniableAs = Math.floor(postUndeniableAcc / 150) - Math.floor(prelimAcc / 150);
      if (deltaUndeniableAs > 0) {
        db.addMod({
          name: 'Speed',
          type: 'INC',
          value: deltaUndeniableAs,
          flags: ModFlag.Attack,
          keywordFlags: 0,
          source: `Ascendancy: Undeniable (Post-Str Accuracy ${postUndeniableAcc})`,
        });
      }
    }
  }

  // Evaluate Arcane Surge AFTER post-life ascendancies so Stormweaver `Force of Will` scales `ArcaneSurgeEffect`
  // Also auto-activate on PoE 1 when Arcane Surge Support is linked in any enabled group or Arcane Blessing is allocated
  const hasEnabledArcaneSurgeSupport =
    build.game === 'poe1' &&
    build.skills.some(
      (grp) =>
        grp.enabled &&
        grp.gems.some((gm) => {
          if (!gm.enabled) return false;
          const gd = getGemById('poe1', gm.gemId);
          return Boolean(gd && gd.name.en.trim().toLowerCase().replace(/\s+support$/i, '') === 'arcane surge');
        }),
    );
  if (
    cfg.buffArcaneSurge ||
    hasEnabledArcaneSurgeSupport ||
    db.getEvalContext().conditions.AffectedByArcaneSurge ||
    db.flag('Condition:ArcaneSurge') ||
    db.flag('Condition:AffectedByArcaneSurge')
  ) {
    db.setCondition('AffectedByArcaneSurge', true);
    const asEff = Math.max(0, 1 + db.sum('INC', ['ArcaneSurgeEffect', 'BuffEffectOnSelf']) / 100);
    const defaultAsCast = build.game === 'poe2' ? 15 : 20;
    const defaultAsMana = build.game === 'poe2' ? 20 : 30;
    const asCastSpd = (db.max('ArcaneSurgeCastSpeed') ?? defaultAsCast) * asEff;
    const asManaRegen = (db.max('ArcaneSurgeManaRegen') ?? defaultAsMana) * asEff;
    const asSpellMore =
      Math.max(db.max('ArcaneSurgeDamage') ?? 0, db.sum('BASE', 'ArcaneSurgeDamage')) * asEff;
    db.addMod({ name: 'Speed', type: 'INC', value: asCastSpd, flags: ModFlag.Spell, keywordFlags: 0, source: 'Arcane Surge' });
    db.addMod({ name: 'ManaRegen', type: 'INC', value: asManaRegen, flags: 0, keywordFlags: 0, source: 'Arcane Surge' });
    if (asSpellMore > 0) {
      db.addMod({ name: 'Damage', type: 'MORE', value: asSpellMore, flags: ModFlag.Spell, keywordFlags: 0, source: 'Arcane Surge' });
    }
  }

  // Pool-Conversion Keystones & Faithguard (CI, Faithguard ES->Ward INC redirection, Iron Reflexes hybrid-safe conversion)
  if (build.game === 'poe1' && db.flag('EsIncreasedByChaosRes')) {
    const override = db.override('ChaosResist');
    const maximum = db.override('MaxResist');
    const cap = Math.min(90, maximum ?? db.sum('BASE', 'ChaosResistMax'));
    const resistance = db.flag('ChaosInoculation') ? 100 : Math.min(cap, override ?? db.calcStat('ChaosResist').total);
    db.addMod({ name: 'EnergyShield', type: 'INC', value: resistance,
      flags: 0, keywordFlags: 0, source: 'Chaos Resistance as Energy Shield' });
  }
  const poolConvRes = applyPoolConversionsAndKeystones({
    game: build.game,
    db,
    allocatedNodes: allAllocatedNodeDefs,
    equippedItems: nonFlaskEquippedForUniques,
    socketedJewels: allJewelItems,
    dex,
  });
  // Power of Purpose (80% of Maximum Mana converted to twice that much Armour)
  if (timelessEval.powerOfPurpose) {
    const prePopMana = Math.round(db.calcStat('Mana').total);
    const convertedMana = Math.round(
      prePopMana * (timelessEval.powerOfPurpose.manaConvertedPct / 100),
    );
    if (convertedMana > 0) {
      db.addMod({
        name: 'Armour',
        type: 'BASE',
        value: convertedMana * timelessEval.powerOfPurpose.armourMultiplier,
        flags: 0,
        keywordFlags: 0,
        source: 'Power of Purpose (Mana -> Armour)',
      });
      db.addMod({
        name: 'Mana',
        type: 'MORE',
        value: -timelessEval.powerOfPurpose.manaConvertedPct,
        flags: 0,
        keywordFlags: 0,
        source: 'Power of Purpose',
      });
    }
  }
  // PoE 1 Heroic Tragedy Vorana (Black Scythe Training: Removes all Energy Shield)
  if (build.game === 'poe1' && db.flag('BlackScytheTraining')) {
    db.addMod({
      name: 'EnergyShield',
      type: 'OVERRIDE',
      value: 0,
      flags: 0,
      keywordFlags: 0,
      source: 'Black Scythe Training',
    });
  }

  // The Apostate (`ConvertArmourESToLife`, PoB1 CalcPerform.lua:1564): Gain Maximum Life instead of ES from equipped Armour items
  if (build.game === 'poe1' && db.flag('ConvertArmourESToLife')) {
    const armourEsToLife = bodyLocalEs + helmetLocalEs + glovesLocalEs + bootsLocalEs + shieldLocalEs;
    if (armourEsToLife > 0) {
      db.addMod({
        name: 'Life',
        type: 'BASE',
        value: armourEsToLife,
        flags: 0,
        keywordFlags: 0,
        source: 'The Apostate (Armour ES -> Life)',
      });
      db.addMod({
        name: 'EnergyShield',
        type: 'BASE',
        value: -armourEsToLife,
        flags: 0,
        keywordFlags: 0,
        source: 'The Apostate (Armour ES -> Life)',
      });
    }
  }

  // PoE 1 Weapon-Socket-Scoped Masteries (`Staff Mastery`):
  // `Two Hand Mastery` Main Hand Weapon Armour/Evasion per-socket mods are natively bound to
  // `${Color}SocketInWeapon 1` in `modParserPoe1.ts`; compensate `Staff Mastery` non-Staff sockets here.
  if (build.game === 'poe1' && build.tree.masteryEffects) {
    const mults = db.getEvalContext().multipliers;
    const totalR = mults.RedSocket ?? 0;
    const totalB = mults.BlueSocket ?? 0;
    const w1Slot =
      build.activeWeaponSet === 2 && build.equipped['Weapon 1 Swap'] ? 'Weapon 1 Swap' : 'Weapon 1';
    const w1Item = build.equipped[w1Slot] ? build.items[build.equipped[w1Slot]!] : undefined;
    const w1R = mults[`RedSocketIn${w1Slot}`] ?? mults['RedSocketInWeapon 1'] ?? 0;
    const w1B = mults[`BlueSocketIn${w1Slot}`] ?? mults['BlueSocketInWeapon 1'] ?? 0;
    const w1IsStaff = Boolean(
      w1Item &&
        (w1Item.weaponStats?.weaponType === 'Staff' ||
          /\b(?:staff|warstaff|quarterstaff)\b/i.test(w1Item.baseName)),
    );
    for (const [masteryNodeIdStr, rawMastery] of Object.entries(build.tree.masteryEffects)) {
      const mNodeId = Number(masteryNodeIdStr);
      if (
        !activeTreeNodes.has(mNodeId) ||
        build.tree.nodeOverrides?.[mNodeId] ||
        tree.nodes[mNodeId]?.kind !== 'mastery' ||
        typeof rawMastery !== 'string'
      ) {
        continue;
      }
      for (const rawLine of rawMastery.split(/\r?\n/)) {
        const line = rawLine.trim();
        let m = line.match(/^(\d+)% increased maximum Life per Red Socket on equipped Staff$/i);
        if (m) {
          const excess = Math.max(0, totalR - (w1IsStaff ? w1R : 0));
          if (excess > 0) {
            db.addMod({
              name: 'Life',
              type: 'INC',
              value: -Number(m[1]) * excess,
              flags: 0,
              keywordFlags: 0,
              source: 'Mastery: Staff Mastery (Staff socket scope)',
            });
          }
          continue;
        }
        m = line.match(/^(\d+)% increased maximum Mana per Blue Socket on equipped Staff$/i);
        if (m) {
          const excess = Math.max(0, totalB - (w1IsStaff ? w1B : 0));
          if (excess > 0) {
            db.addMod({
              name: 'Mana',
              type: 'INC',
              value: -Number(m[1]) * excess,
              flags: 0,
              keywordFlags: 0,
              source: 'Mastery: Staff Mastery (Staff socket scope)',
            });
          }
        }
      }
    }
  }

  // Pre-seed Overcapped/Uncapped Resistances BEFORE Mana & Life evaluation so Foulborn Choir of the Storm
  // (`% increased maximum Mana per Overcapped Lightning Resistance`) evaluates against real overcapped resists!
  {
    const prelimMaxOv = db.override('AllResistMaxOverride');
    let pFireMax = prelimMaxOv !== null ? Math.min(90, Math.round(prelimMaxOv)) : Math.min(90, Math.round(db.sum('BASE', 'FireResistMax')));
    let pColdMax = prelimMaxOv !== null ? Math.min(90, Math.round(prelimMaxOv)) : Math.min(90, Math.round(db.sum('BASE', 'ColdResistMax')));
    let pLightMax = prelimMaxOv !== null ? Math.min(90, Math.round(prelimMaxOv)) : Math.min(90, Math.round(db.sum('BASE', 'LightningResistMax')));
    if (uniqueGearResult.meldingOfTheFleshActive) {
      const pHi = Math.max(pFireMax, pColdMax, pLightMax);
      pFireMax = pHi;
      pColdMax = pHi;
      pLightMax = pHi;
    }
    const pChaosMax = prelimMaxOv !== null ? Math.min(90, Math.round(prelimMaxOv)) : Math.min(90, Math.round(db.sum('BASE', 'ChaosResistMax')));
    const pEvalRes = (st: string): number => {
      const ov = db.override(st);
      if (ov !== null) return Math.round(ov);
      return Math.round(db.sum('BASE', st) * Math.max(0, 1 + db.sum('INC', st) / 100) * db.more(st));
    };
    const pZeroEle = db.flag('ZeroElementalResistances');
    const pFireRaw = pZeroEle ? 0 : pEvalRes('FireResist');
    const pColdRaw = pZeroEle ? 0 : pEvalRes('ColdResist');
    const pLightRaw = pZeroEle ? 0 : pEvalRes('LightningResist');
    const pChaosRaw = (db.flag('ChaosImmune') || poolConvRes.chaosInoculation) && build.game === 'poe1' ? 100 : pEvalRes('ChaosResist');
    db.setStat('UncappedFireResist', pFireRaw);
    db.setStat('UncappedColdResist', pColdRaw);
    db.setStat('UncappedLightningResist', pLightRaw);
    db.setStat('UncappedChaosResist', pChaosRaw);
    const pFireOver = Math.max(0, pFireRaw - pFireMax);
    const pColdOver = Math.max(0, pColdRaw - pColdMax);
    const pLightOver = Math.max(0, pLightRaw - pLightMax);
    const pChaosOver = Math.max(0, pChaosRaw - pChaosMax);
    db.setStat('OvercappedFireResist', pFireOver);
    db.setStat('OvercappedColdResist', pColdOver);
    db.setStat('OvercappedLightningResist', pLightOver);
    db.setStat('OvercappedChaosResist', pChaosOver);
    db.setStat('FireResistOverCap', pFireOver);
    db.setStat('ColdResistOverCap', pColdOver);
    db.setStat('LightningResistOverCap', pLightOver);
    db.setStat('ChaosResistOverCap', pChaosOver);
  }

  // Evaluate Life & Mana FIRST and expose them in ModEvalContext BEFORE ES / Spirit / Armour / Evasion
  // so PerStat:Life (PoE 2 Prism Guardian Spirit) and PerStat:Mana evaluate against real pool totals!
  const lifeEval = db.calcStat('Life');
  const manaEval = db.calcStat('Mana');
  const lifeOverriddenOne = lifeEval.sources.some((s) => s.type === 'OVERRIDE' && s.value === 1);
  const manaOverriddenZero = manaEval.sources.some((s) => s.type === 'OVERRIDE' && s.value === 0);
  const life = lifeOverriddenOne
    ? 1
    : lifeConvToEsPct > 0 && lifeEval.total > 1
      ? Math.max(1, Math.round(lifeEval.total * (1 - lifeConvToEsPct / 100) + poe2LifeTotalExtra))
      : Math.round(lifeEval.total + poe2LifeTotalExtra);
  const mana = manaOverriddenZero ? 0 : Math.round(manaEval.total + poe2ManaTotalExtra);
  db.setStat('Life', life);
  db.setStat('Mana', mana);

  // Compute Mana & Life Reservations before ES/Armour so Guardian Radiant Faith & The Ivory Tower apply cleanly!
  const genericResEff = db.sum('INC', 'ReservationEfficiency');
  const manaResEff = Math.max(-90, db.sum('INC', 'ManaReservationEfficiency') + genericResEff);
  const lifeResEff = Math.max(-90, db.sum('INC', 'LifeReservationEfficiency') + genericResEff);
  let totalLifeReservedFlat = 0;
  if (life > 1) {
    for (const res of auraEval.lifeReservations) {
      if (res.zeroedByBlessing) continue;
      const effDiv = 1 + Math.max(-90, lifeResEff + res.localEfficiencyPct) / 100;
      if (res.basePct > 0) {
        const basePercentVal = Math.trunc(res.basePct * 100 * res.multiplier + 1e-6);
        const effPct = Math.max(0, Math.round(basePercentVal / effDiv) / 100);
        totalLifeReservedFlat += Math.ceil(life * (effPct / 100) - 1e-9);
      }
      if (res.baseFlat > 0) {
        const baseFlatVal = Math.trunc(res.baseFlat * res.multiplier + 1e-6);
        const effFlat = Math.max(0, Math.round(baseFlatVal / effDiv));
        totalLifeReservedFlat += effFlat;
      }
    }
    const extraLifeResPct = Math.max(0, db.sum('BASE', 'ExtraLifeReserved'));
    if (extraLifeResPct > 0) {
      totalLifeReservedFlat += Math.ceil(life * (extraLifeResPct / 100) - 1e-9);
    }
    // PoE 2 LifeReservePercentPerSpirit supports (e.g. Atziri's Communion: reserves 0.66% Life per Spirit reserved by linked skill)
    if (build.game === 'poe2') {
      const resEffDiv = Math.max(0.1, 1 + lifeResEff / 100);
      for (const grp of build.skills) {
        if (!grp.enabled) continue;
        let pctPerSpirit = 0;
        let groupSpiritBase = 0;
        let hasBlasphemy = false;
        let blasphemyCurseCount = 0;
        for (const gm of grp.gems) {
          if (!gm.enabled) continue;
          const gd = getGemById('poe2', gm.gemId);
          if (!gd) continue;
          const cmods = resolveGemLevelEntry(gd, gm.level)?.compiledMods ?? gd.compiledMods ?? [];
          for (const cm of cmods) {
            if (cm.name === 'LifeReservePercentPerSpirit' && typeof cm.value === 'number' && cm.value > 0) {
              pctPerSpirit += cm.value;
            }
          }
          if (gd.id === 'poe2_blasphemy' || gd.name.en.trim().toLowerCase() === 'blasphemy') {
            hasBlasphemy = true;
          } else if (gd.category === 'active' && gd.tags.some((t) => t.toLowerCase() === 'curse')) {
            blasphemyCurseCount += 1;
          }
          if (typeof gd.spiritReservation === 'number' && gd.spiritReservation > 0) {
            groupSpiritBase += gd.spiritReservation;
          }
        }
        if (pctPerSpirit > 0) {
          if (hasBlasphemy && blasphemyCurseCount > 0) {
            groupSpiritBase = Math.max(groupSpiritBase, blasphemyCurseCount * 60);
          }
          if (groupSpiritBase > 0) {
            const effLifePct = Math.max(0, (groupSpiritBase * pctPerSpirit) / resEffDiv);
            totalLifeReservedFlat += Math.ceil(life * (effLifePct / 100) - 1e-9);
          }
        }
      }
    }
  }
  const lifeUnreserved = Math.max(0, life - totalLifeReservedFlat);
  const lifeReservedForStats = Math.min(life, totalLifeReservedFlat);
  db.setStat('LifeReserved', lifeReservedForStats);
  db.setStat('LifeUnreserved', lifeUnreserved);
  // Hoist autoLowLife BEFORE ES/Armour/Evasion so LowLife defence modifiers (e.g. Arcane Intensity / Wondertrap / Pain Attunement) apply!
  const lowLifeThresholdPct = db.override('LowLifeThreshold') ?? (build.game === 'poe2' ? 35 : 50);
  const autoLowLife =
    life > 1 && totalLifeReservedFlat > 0 && lifeUnreserved <= life * (lowLifeThresholdPct / 100);
  if (autoLowLife && !cfg.conditionLowLife) {
    db.setCondition('LowLife', true);
    db.setCondition('FullLife', false);
    if (build.game === 'poe1' && db.flag('PainAttunement')) {
      db.addMod({
        name: 'Damage',
        type: 'MORE',
        value: 30,
        flags: ModFlag.Spell,
        keywordFlags: 0,
        source: 'Pain Attunement (Low Life)',
      });
    }
  }
  // The Ivory Tower: "+30 to maximum Energy Shield per 100 Reserved Life" (applied BEFORE ES calc & Energy Blade!)
  if (totalLifeReservedFlat > 0) {
    for (const { item } of nonFlaskEquippedForUniques) {
      for (const rawLine of [...item.implicits, ...item.explicits]) {
        const clean = rawLine.replace(/^\{[^}]*\}/g, '').trim();
        const mIvory = clean.match(/^\+(\d+) to maximum Energy Shield per (\d+) Reserved Life$/i);
        if (mIvory) {
          const perVal = Number(mIvory[1]);
          const perDiv = Math.max(1, Number(mIvory[2]));
          const bonusEs = Math.floor(lifeReservedForStats / perDiv) * perVal;
          if (bonusEs > 0) {
            db.addMod({
              name: 'EnergyShield',
              type: 'BASE',
              value: bonusEs,
              flags: 0,
              keywordFlags: 0,
              source: `${item.name} (Reserved Life)`,
            });
          }
        }
      }
    }
  }
  let totalManaReservedFlat = 0;
  let totalManaReservedPctExact = 0;
  if (mana > 0) {
    for (const res of auraEval.manaReservations) {
      if (res.zeroedByBlessing) continue;
      const effDiv = 1 + Math.max(-90, manaResEff + res.localEfficiencyPct) / 100;
      if (res.basePct > 0) {
        const basePercentVal = Math.trunc(res.basePct * 100 * res.multiplier + 1e-6);
        const effPct = Math.max(0, Math.round(basePercentVal / effDiv) / 100);
        totalManaReservedPctExact += effPct;
        totalManaReservedFlat += Math.ceil(mana * (effPct / 100) - 1e-9);
      }
      if (res.baseFlat > 0) {
        const baseFlatVal = Math.trunc(res.baseFlat * res.multiplier + 1e-6);
        const effFlat = Math.max(0, Math.round(baseFlatVal / effDiv));
        totalManaReservedFlat += effFlat;
      }
    }
  }
  const hasRadiantFaith =
    build.game === 'poe1' &&
    allAllocatedNodeDefs.some((n) => n.name.en.trim().toLowerCase() === 'radiant faith');
  if (hasRadiantFaith && totalManaReservedFlat > 0) {
    const rfArmour = Math.floor(totalManaReservedFlat * 0.25);
    const rfEs = Math.floor(totalManaReservedFlat * 0.1);
    if (rfArmour > 0) {
      db.addMod({
        name: 'Armour',
        type: 'BASE',
        value: rfArmour,
        flags: 0,
        keywordFlags: 0,
        source: 'Ascendancy: Radiant Faith',
      });
    }
    if (rfEs > 0) {
      db.addMod({
        name: 'EnergyShield',
        type: 'BASE',
        value: rfEs,
        flags: 0,
        keywordFlags: 0,
        source: 'Ascendancy: Radiant Faith',
      });
    }
  }

  // Pre-evaluate raw & max resistances before Armour/Evasion so Breach/Grasping Mail Overcapped/Uncapped Resist scaling works!
  const allResMaxOverride = db.override('AllResistMaxOverride');
  let fireMaxResist =
    allResMaxOverride !== null
      ? Math.min(90, Math.round(allResMaxOverride))
      : Math.min(90, Math.round(db.sum('BASE', 'FireResistMax')));
  let coldMaxResist =
    allResMaxOverride !== null
      ? Math.min(90, Math.round(allResMaxOverride))
      : Math.min(90, Math.round(db.sum('BASE', 'ColdResistMax')));
  let lightningMaxResist =
    allResMaxOverride !== null
      ? Math.min(90, Math.round(allResMaxOverride))
      : Math.min(90, Math.round(db.sum('BASE', 'LightningResistMax')));
  if (uniqueGearResult.meldingOfTheFleshActive) {
    const highestEleMax = Math.max(fireMaxResist, coldMaxResist, lightningMaxResist);
    fireMaxResist = highestEleMax;
    coldMaxResist = highestEleMax;
    lightningMaxResist = highestEleMax;
  }
  const chaosMaxResist =
    allResMaxOverride !== null
      ? Math.min(90, Math.round(allResMaxOverride))
      : Math.min(90, Math.round(db.sum('BASE', 'ChaosResistMax')));

  const evalSignedResist = (stat: string): number => {
    const ov = db.override(stat);
    if (ov !== null) return Math.round(ov);
    return Math.round(db.sum('BASE', stat) * Math.max(0, 1 + db.sum('INC', stat) / 100) * db.more(stat));
  };
  const zeroEleRes = db.flag('ZeroElementalResistances');
  const fireRaw = zeroEleRes ? 0 : evalSignedResist('FireResist');
  const coldRaw = zeroEleRes ? 0 : evalSignedResist('ColdResist');
  const lightningRaw = zeroEleRes ? 0 : evalSignedResist('LightningResist');
  const chaosImmune = db.flag('ChaosImmune') || poolConvRes.chaosInoculation;
  const chaosRaw =
    chaosImmune && build.game === 'poe1' ? 100 : evalSignedResist('ChaosResist');
  db.setStat('UncappedFireResist', fireRaw);
  db.setStat('UncappedColdResist', coldRaw);
  db.setStat('UncappedLightningResist', lightningRaw);
  db.setStat('UncappedChaosResist', chaosRaw);
  const fireOvercap = Math.max(0, fireRaw - fireMaxResist);
  const coldOvercap = Math.max(0, coldRaw - coldMaxResist);
  const lightOvercap = Math.max(0, lightningRaw - lightningMaxResist);
  db.setStat('OvercappedFireResist', fireOvercap);
  db.setStat('OvercappedColdResist', coldOvercap);
  db.setStat('OvercappedLightningResist', lightOvercap);
  db.setStat('FireResistOverCap', fireOvercap);
  db.setStat('ColdResistOverCap', coldOvercap);
  db.setStat('LightningResistOverCap', lightOvercap);
  db.setStat('FireResistOver75', Math.max(0, Math.min(fireRaw, fireMaxResist) - 75));
  db.setStat('ColdResistOver75', Math.max(0, Math.min(coldRaw, coldMaxResist) - 75));
  db.setStat('LightningResistOver75', Math.max(0, Math.min(lightningRaw, lightningMaxResist) - 75));

  if (db.flag('ArmourIncPerOvercappedFireRes') && fireRaw > fireMaxResist) {
    db.addMod({
      name: 'Armour',
      type: 'INC',
      value: fireRaw - fireMaxResist,
      flags: 0,
      keywordFlags: 0,
      source: 'Overcapped Fire Resistance',
    });
  }
  if (db.flag('ArmourIncPerUncappedFireRes') && fireRaw > 0) {
    db.addMod({
      name: 'Armour',
      type: 'INC',
      value: fireRaw,
      flags: 0,
      keywordFlags: 0,
      source: 'Uncapped Fire Resistance',
    });
  }
  if (db.flag('EvasionIncPerOvercappedColdRes') && coldRaw > coldMaxResist) {
    db.addMod({
      name: 'Evasion',
      type: 'INC',
      value: coldRaw - coldMaxResist,
      flags: 0,
      keywordFlags: 0,
      source: 'Overcapped Cold Resistance',
    });
  }
  if (db.flag('EvasionIncPerUncappedColdRes') && coldRaw > 0) {
    db.addMod({
      name: 'Evasion',
      type: 'INC',
      value: coldRaw,
      flags: 0,
      keywordFlags: 0,
      source: 'Uncapped Cold Resistance',
    });
  }
  if (db.flag('CritIncPerOvercappedLightRes') && lightningRaw > lightningMaxResist) {
    db.addMod({
      name: 'CritChance',
      type: 'INC',
      value: lightningRaw - lightningMaxResist,
      flags: 0,
      keywordFlags: 0,
      source: 'Overcapped Lightning Resistance',
    });
  }
  if (db.flag('CritIncPerUncappedLightRes') && lightningRaw > 0) {
    db.addMod({
      name: 'CritChance',
      type: 'INC',
      value: lightningRaw,
      flags: 0,
      keywordFlags: 0,
      source: 'Uncapped Lightning Resistance',
    });
  }

  // Re-run Iron Reflexes pool conversion if Radiant Faith or Overcap Resist added Base/INC Armour or Evasion
  const finalPoolConvRes =
    ironReflexes &&
    (hasRadiantFaith ||
      db.flag('ArmourIncPerOvercappedFireRes') ||
      db.flag('ArmourIncPerUncappedFireRes') ||
      db.flag('EvasionIncPerOvercappedColdRes') ||
      db.flag('EvasionIncPerUncappedColdRes'))
      ? applyPoolConversionsAndKeystones({
          game: build.game,
          db,
          allocatedNodes: allAllocatedNodeDefs,
          equippedItems: nonFlaskEquippedForUniques,
          socketedJewels: allJewelItems,
          dex,
        })
      : poolConvRes;

  if (db.flag('EsIncAppliesToWardInstead')) {
    const esIncVal = db.calcStat('EnergyShield').incPct;
    if (esIncVal !== 0) {
      db.addMod({
        name: 'Ward',
        type: 'INC',
        value: esIncVal,
        flags: 0,
        keywordFlags: 0,
        source: 'Faithguard (ES -> Ward)',
      });
    }
  }
  // Champion: Unstoppable Hero (`3% more Armour and Evasion Rating / 3% increased Attack Speed per Fortification above 20`)
  // Guard against double-counting when the UnstoppableHero flag block above already applied it.
  if (build.game === 'poe1' && !db.flag('UnstoppableHero') && (cfg.fortified || db.flag('AlwaysFortified'))) {
    const moreDefPerFort = db.sum('BASE', 'MoreArmourEvasionPerFortAbove');
    const asPerFort = db.sum('BASE', 'AttackSpeedPerFortAbove');
    if (moreDefPerFort > 0 || asPerFort > 0) {
      const fortThresh = db.max('FortAboveThreshold') ?? 20;
      const maxFort = 20 + db.sum('BASE', ['MaximumFortification', 'MaxFortification']);
      const curFort =
        typeof cfg.rawInputs?.multiplierFortification === 'number' && cfg.rawInputs.multiplierFortification > 0
          ? cfg.rawInputs.multiplierFortification
          : maxFort;
      const excessFort = Math.max(0, Math.floor(curFort) - fortThresh);
      if (excessFort > 0) {
        if (moreDefPerFort > 0) {
          db.addMod({ name: 'Armour', type: 'MORE', value: excessFort * moreDefPerFort, flags: 0, keywordFlags: 0, source: 'Unstoppable Hero' });
          db.addMod({ name: 'Evasion', type: 'MORE', value: excessFort * moreDefPerFort, flags: 0, keywordFlags: 0, source: 'Unstoppable Hero' });
        }
        if (asPerFort > 0) {
          db.addMod({ name: 'Speed', type: 'INC', value: excessFort * asPerFort, flags: ModFlag.Attack, keywordFlags: 0, source: 'Unstoppable Hero' });
        }
      }
    }
  }
  if (ruleset.supportsSpirit && db.flag('NoSpiritFromEquipment')) {
    const equipBaseSpirit = db
      .calcStat('Spirit')
      .sources.filter((s) => s.type === 'BASE' && typeof s.value === 'number' && /^(?:Item\b|Per-Socket\b)/i.test(s.source))
      .reduce((sum, s) => sum + (s.value as number), 0);
    if (equipBaseSpirit !== 0) {
      db.addMod({
        name: 'Spirit',
        type: 'BASE',
        value: -equipBaseSpirit,
        flags: 0,
        keywordFlags: 0,
        source: 'Ascendancy: Lead me through Grace... (Cannot gain Spirit from Equipment)',
      });
    }
  }
  const esEval = db.calcStat('EnergyShield');
  const wardEval = db.calcStat('Ward');
  const spiritEval = db.calcStat('Spirit');
  const armourEval = db.calcStat('Armour');
  const evasionEval = db.calcStat('Evasion');
  const moveSpeedEval = db.calcStat('MovementSpeed');

  // Slot-specific "% increased / more Armour / Evasion / Energy Shield from Equipped Body Armour / Shield / Helmet / Focus / Boots / Gloves"
  const sumSlotInc = (
    slot: 'BodyArmour' | 'Shield' | 'Helmet' | 'Focus' | 'Boots' | 'Gloves',
    stat: 'EnergyShield' | 'Armour' | 'Evasion',
  ) => {
    const base =
      db.sum('INC', `${stat}From${slot}`) +
      db.sum('INC', `${slot}${stat}Inc`) +
      db.sum('INC', `${slot}DefencesInc`);
    if (stat === 'EnergyShield') {
      return base + db.sum('INC', `${slot}ArmourandEnergyShieldInc`) + db.sum('INC', `${slot}EvasionandEnergyShieldInc`);
    }
    if (stat === 'Armour') {
      return base + db.sum('INC', `${slot}ArmourandEnergyShieldInc`) + db.sum('INC', `${slot}ArmourandEvasionInc`);
    }
    return (
      base +
      db.sum('INC', `${slot}EvasionRatingInc`) +
      db.sum('INC', `${slot}EvasionandEnergyShieldInc`) +
      db.sum('INC', `${slot}ArmourandEvasionInc`)
    );
  };
  const computeSlotExtra = (
    localBase: number,
    slot: 'BodyArmour' | 'Shield' | 'Helmet' | 'Focus' | 'Boots' | 'Gloves',
    stat: 'EnergyShield' | 'Armour' | 'Evasion',
    globalIncPct: number,
    globalMoreMult: number,
  ): number => {
    if (localBase <= 0) return 0;
    const slotInc = sumSlotInc(slot, stat);
    const slotMore = db.more(`${stat}From${slot}`);
    if (slotInc === 0 && slotMore === 1) return 0;
    const baseFactor = Math.max(0, 1 + globalIncPct / 100);
    const fullFactor = Math.max(0, 1 + (globalIncPct + slotInc) / 100) * slotMore;
    return localBase * (fullFactor - baseFactor) * globalMoreMult;
  };
  const extraSlotEs =
    poe2Eb ||
    db.flag('ConvertArmourESToLife') ||
    esEval.sources.some((s) => s.type === 'OVERRIDE' && s.value === 0)
      ? 0
      : computeSlotExtra(bodyLocalEs, 'BodyArmour', 'EnergyShield', esEval.incPct, esEval.moreMultiplier) +
        computeSlotExtra(shieldLocalEs, 'Shield', 'EnergyShield', esEval.incPct, esEval.moreMultiplier) +
        computeSlotExtra(helmetLocalEs, 'Helmet', 'EnergyShield', esEval.incPct, esEval.moreMultiplier) +
        computeSlotExtra(focusLocalEs, 'Focus', 'EnergyShield', esEval.incPct, esEval.moreMultiplier) +
        computeSlotExtra(bootsLocalEs, 'Boots', 'EnergyShield', esEval.incPct, esEval.moreMultiplier) +
        computeSlotExtra(glovesLocalEs, 'Gloves', 'EnergyShield', esEval.incPct, esEval.moreMultiplier);
  const bodyArmourSlotFactor = db.flag('BodyArmourDoubled') ? 2 : 1;
  const helmetGlovesArmourInc = db.sum('INC', 'ArmourFromHelmetAndGloves');
  const extraHelmetGlovesArmour =
    helmetGlovesArmourInc !== 0 && helmetLocalArmour + glovesLocalArmour > 0
      ? (helmetLocalArmour + glovesLocalArmour) * (helmetGlovesArmourInc / 100) * armourEval.moreMultiplier
      : 0;
  const extraSlotArmour =
    computeSlotExtra(bodyArmourSlotFactor * bodyLocalArmour, 'BodyArmour', 'Armour', armourEval.incPct, armourEval.moreMultiplier) +
    computeSlotExtra(shieldLocalArmour, 'Shield', 'Armour', armourEval.incPct, armourEval.moreMultiplier) +
    computeSlotExtra(helmetLocalArmour, 'Helmet', 'Armour', armourEval.incPct, armourEval.moreMultiplier) +
    computeSlotExtra(bootsLocalArmour, 'Boots', 'Armour', armourEval.incPct, armourEval.moreMultiplier) +
    computeSlotExtra(glovesLocalArmour, 'Gloves', 'Armour', armourEval.incPct, armourEval.moreMultiplier) +
    extraHelmetGlovesArmour;
  const extraSlotEvasion =
    computeSlotExtra(bodyLocalEvasion, 'BodyArmour', 'Evasion', evasionEval.incPct, evasionEval.moreMultiplier) +
    computeSlotExtra(shieldLocalEvasion, 'Shield', 'Evasion', evasionEval.incPct, evasionEval.moreMultiplier) +
    computeSlotExtra(helmetLocalEvasion, 'Helmet', 'Evasion', evasionEval.incPct, evasionEval.moreMultiplier) +
    computeSlotExtra(bootsLocalEvasion, 'Boots', 'Evasion', evasionEval.incPct, evasionEval.moreMultiplier) +
    computeSlotExtra(glovesLocalEvasion, 'Gloves', 'Evasion', evasionEval.incPct, evasionEval.moreMultiplier);

  // Corrupted Soul / Replica Soul Tether / Presence of Chayula: Gain/Convert X% of Maximum Life to Maximum Energy Shield
  const lifeAsExtraEsPct = Math.max(0, db.sum('BASE', 'LifeAsExtraES'));
  const totalLifeToEsPct =
    lifeAsExtraEsPct + (build.game === 'poe1' && rawLifeEval.total > 1 ? lifeConvToEsPct : 0);
  let extraEsFromLife = 0;
  if (totalLifeToEsPct > 0 && rawLifeEval.total > 1 && db.calcStat('EnergyShield').total >= 0) {
    // Only add if Energy Shield is not overridden to 0 (e.g. The Agnostic / Black Scythe Training)
    const agnosticZero = esEval.sources.some((s) => s.type === 'OVERRIDE' && s.value === 0);
    if (!agnosticZero) {
      extraEsFromLife =
        build.game === 'poe2'
          ? Math.floor(rawLifeEval.base * (totalLifeToEsPct / 100)) *
            Math.max(0, 1 + esEval.incPct / 100) *
            esEval.moreMultiplier
          : rawLifeEval.base *
            (totalLifeToEsPct / 100) *
            (1 + (rawLifeEval.incPct + esEval.incPct) / 100) *
            rawLifeEval.moreMultiplier *
            esEval.moreMultiplier;
    }
  }
  // Hierophant Sanctuary of Thought / PoE 2 Mana-as-Extra-ES: Gain X% of Maximum Mana as Extra Maximum Energy Shield
  const manaAsExtraEsPct = Math.max(0, db.sum('BASE', 'ManaAsExtraES'));
  let extraEsFromMana = 0;
  if (manaAsExtraEsPct > 0 && manaEval.base > 0) {
    const agnosticZero = esEval.sources.some((s) => s.type === 'OVERRIDE' && s.value === 0);
    if (!agnosticZero) {
      extraEsFromMana =
        build.game === 'poe2'
          ? Math.floor(manaEval.base * (manaAsExtraEsPct / 100)) *
            Math.max(0, 1 + esEval.incPct / 100) *
            esEval.moreMultiplier
          : manaEval.base *
            (manaAsExtraEsPct / 100) *
            (1 + (manaEval.incPct + esEval.incPct) / 100) *
            manaEval.moreMultiplier *
            esEval.moreMultiplier;
    }
  }
  // Transfiguration of Mind / Soul / Body (Crown of the Inward Eye, Hierophant Divine Guidance — CalcOffence.lua:548-556)
  if (db.flag('TransfigurationOfMind') && manaEval.incPct !== 0) {
    db.addMod({
      name: 'Damage',
      type: 'INC',
      value: Math.floor(manaEval.incPct * 0.3),
      flags: 0,
      keywordFlags: 0,
      source: 'Transfiguration of Mind',
    });
  }
  if (db.flag('TransfigurationOfSoul')) {
    // CalcOffence sums EnergyShield INC, including Intelligence. Global Defences
    // scales the pool separately in PoB; exclude its expanded ES copy here.
    const transfigEsInc = esEval.incPct - db.sum('INC', 'Defences');
    if (transfigEsInc !== 0) {
      db.addMod({
        name: 'Damage',
        type: 'INC',
        value: Math.floor(transfigEsInc * 0.3),
        flags: ModFlag.Spell,
        keywordFlags: 0,
        source: 'Transfiguration of Soul',
      });
    }
  }
  if (db.flag('TransfigurationOfBody') && rawLifeEval.incPct !== 0) {
    db.addMod({
      name: 'Damage',
      type: 'INC',
      value: Math.floor(rawLifeEval.incPct * 0.3),
      flags: ModFlag.Attack,
      keywordFlags: 0,
      source: 'Transfiguration of Body',
    });
  }
  const esZeroOverride = esEval.sources.some((s) => s.type === 'OVERRIDE' && s.value === 0);
  const gearEsOnly = db.flag('ConvertArmourESToLife')
    ? focusLocalEs
    : bodyLocalEs + shieldLocalEs + helmetLocalEs + focusLocalEs + bootsLocalEs + glovesLocalEs;
  const clampedEsEvalTotal =
    build.game === 'poe1' && !esZeroOverride && esEval.base < gearEsOnly
      ? gearEsOnly * Math.max(0, 1 + esEval.incPct / 100) * esEval.moreMultiplier
      : esEval.total;
  const gearArmourOnly =
    bodyLocalArmour + shieldLocalArmour + helmetLocalArmour + bootsLocalArmour + glovesLocalArmour;
  const clampedArmourEvalTotal =
    build.game === 'poe1' && !ironReflexes && armourEval.base < gearArmourOnly
      ? gearArmourOnly * Math.max(0, 1 + armourEval.incPct / 100) * armourEval.moreMultiplier
      : armourEval.total;
  const gearEvasionOnly =
    bodyLocalEvasion + shieldLocalEvasion + helmetLocalEvasion + bootsLocalEvasion + glovesLocalEvasion;
  const clampedEvasionEvalTotal =
    build.game === 'poe1' && !ironReflexes && evasionEval.base < gearEvasionOnly
      ? gearEvasionOnly * Math.max(0, 1 + evasionEval.incPct / 100) * evasionEval.moreMultiplier
      : evasionEval.total;
  const poe2ArmourTotalExtra = build.game === 'poe2' ? db.sum('BASE', 'ArmourTotal') : 0;
  const poe2EvasionTotalExtra = build.game === 'poe2' ? db.sum('BASE', 'EvasionTotal') : 0;
  const poe2WardTotalExtra = build.game === 'poe2' ? db.sum('BASE', 'WardTotal') : 0;
  const energyShield = esZeroOverride
    ? 0
    : Math.round(clampedEsEvalTotal + extraEsFromLife + extraEsFromMana + extraSlotEs + poe2EsTotalExtra);
  const ward = Math.round(wardEval.total + poe2WardTotalExtra);
  const spirit = ruleset.supportsSpirit && !db.flag('ZeroSpirit') ? Math.round(spiritEval.total) : 0;

  const evasionAsExtraArmourPct = Math.max(0, db.sum('BASE', 'EvasionAsExtraArmour'));
  const effEvasionBaseForExtra =
    build.game === 'poe1' && evasionEval.base < gearEvasionOnly ? gearEvasionOnly : evasionEval.base;
  const extraArmourFromEvasion =
    evasionAsExtraArmourPct > 0 && !ironReflexes && effEvasionBaseForExtra > 0
      ? effEvasionBaseForExtra *
        (evasionAsExtraArmourPct / 100) *
        Math.max(0, 1 + armourEval.incPct / 100) *
        armourEval.moreMultiplier
      : 0;
  let armour = Math.round(clampedArmourEvalTotal + extraSlotArmour + extraArmourFromEvasion + poe2ArmourTotalExtra);
  let evasion = Math.round(clampedEvasionEvalTotal + extraSlotEvasion + poe2EvasionTotalExtra);
  if (ironReflexes) {
    armour = Math.round(finalPoolConvRes.resolvedPools.armour + extraSlotArmour + extraSlotEvasion + poe2ArmourTotalExtra);
    evasion = 0;
  }
  db.setStat('EnergyShield', energyShield);
  db.setStat('Armour', armour);
  db.setStat('Evasion', evasion);
  db.setStat('ShieldArmour', shieldLocalArmour);
  db.setStat('ShieldEvasion', shieldLocalEvasion);
  db.setStat('ShieldES', shieldLocalEs);
  db.setStat('ArmourOnWeapon 2', shieldLocalArmour);
  db.setStat('EvasionOnWeapon 2', shieldLocalEvasion);
  db.setStat('EnergyShieldOnWeapon 2', shieldLocalEs);
  db.setStat('LowestOfArmourAndEvasion', Math.min(armour, evasion));
  const accuracyTotal = Math.round(db.calcStat('Accuracy').total);
  db.setStat('Accuracy', accuracyTotal);

  const totalManaReservedPct =
    mana > 0
      ? Math.round((totalManaReservedFlat / mana) * 1000) / 10
      : 0;
  const manaUnreserved = Math.max(0, mana - totalManaReservedFlat);
  db.setStat('ManaUnreserved', manaUnreserved);
  const spiritUnreserved = spirit - totalSpiritReserved;

  // Guard skills (Molten Shell / Steelskin / Arcane Cloak) add a temporary hit-absorption pool.
  let guardPool = 0;
  if (cfg.activeGuardSkill === 'MoltenShell') {
    const guardShield = Math.min(5000, Math.floor(armour * 0.1));
    guardPool = Math.round(guardShield * 0.75);
  } else if (cfg.activeGuardSkill === 'Steelskin') {
    guardPool = Math.round(2209 * 0.7);
  } else if (cfg.activeGuardSkill === 'ArcaneCloak') {
    const spentMana = manaUnreserved * 0.64;
    guardPool = Math.round(spentMana * 0.75);
    const alreadyHasArcaneCloakLightning = db
      .calcStat('LightningMax', ModFlag.Hit)
      .sources.some((s) => /arcane cloak/i.test(s.source));
    const cloakLightning = Math.floor(spentMana * 0.10);
    if (!alreadyHasArcaneCloakLightning && cloakLightning > 0) {
      db.addMod({
        name: 'LightningMin',
        type: 'BASE',
        value: cloakLightning,
        flags: ModFlag.Hit,
        keywordFlags: 0,
        source: 'Arcane Cloak',
      });
      db.addMod({
        name: 'LightningMax',
        type: 'BASE',
        value: cloakLightning,
        flags: ModFlag.Hit,
        keywordFlags: 0,
        source: 'Arcane Cloak',
      });
    }
  }

  if (totalManaReservedPct > 100) {
    warnings.push({
      code: 'OVER_RESERVED_MANA',
      message: {
        en: `Mana reservation (${totalManaReservedPct}%) exceeds 100%.`,
        zh: `魔力保留（${totalManaReservedPct}%）已超过 100%。`,
      },
    });
  }
  if (ruleset.supportsSpirit && spiritUnreserved < 0) {
    warnings.push({
      code: 'OVER_RESERVED_SPIRIT',
      message: {
        en: `Spirit reserved (${totalSpiritReserved}) exceeds total Spirit (${spirit}).`,
        zh: `精魂保留（${totalSpiritReserved}）已超过总精魂上限（${spirit}）。`,
      },
    });
  }

  const fireResist = zeroEleRes ? 0 : Math.min(fireMaxResist, fireRaw);
  const coldResist = zeroEleRes ? 0 : Math.min(coldMaxResist, coldRaw);
  const lightningResist = zeroEleRes ? 0 : Math.min(lightningMaxResist, lightningRaw);
  const chaosResist =
    chaosImmune && build.game === 'poe1' ? 100 : Math.min(chaosMaxResist, chaosRaw);

  if (fireResist < 75 || coldResist < 75 || lightningResist < 75) {
    warnings.push({
      code: 'UNCAPPED_RESISTS',
      message: {
        en: `Elemental resistances are not capped (Fire ${fireResist}% / Cold ${coldResist}% / Light ${lightningResist}%).`,
        zh: `元素抗性未满 75%（火 ${fireResist}% / 冰 ${coldResist}% / 雷 ${lightningResist}%）。`,
      },
    });
  }

  // Armour Phys Damage Reduction against a standard enemy hit (1500 phys hit baseline)
  const referencePhysHit = 1500;
  const armourMit = armour > 0 ? (armour / (armour + ruleset.armourFormulaFactor * referencePhysHit)) * 100 : 0;
  const flatPdr = db.sum('BASE', 'PhysDamageReduction');
  const physDamageReduction = Math.min(90, Math.round((armourMit + flatPdr) * 10) / 10);

  // Evasion chance against level-scaled enemy accuracy (Blind reduces enemy Accuracy by 20%)
  const rawEnemyAcc = 200 + cfg.enemyLevel * 12;
  const enemyAcc = cfg.enemyBlinded ? rawEnemyAcc * 0.8 : rawEnemyAcc;
  const evadeChance =
    evasion > 0 && !db.flag('CannotEvade')
      ? Math.min(95, Math.max(0, Math.round((1 - (1.25 * enemyAcc) / (enemyAcc + Math.pow(evasion / 5, 0.9))) * 100)))
      : 0;

  const blockMaxOverride = db.override('BlockChanceMax');
  const maxAttackBlock =
    blockMaxOverride != null
      ? Math.min(90, Math.max(0, Math.round(blockMaxOverride)))
      : Math.min(90, Math.max(0, ruleset.maxBlockChance + Math.round(db.sum('BASE', 'BlockChanceMax'))));
  const spellBlockMaxOverride = db.override('SpellBlockChanceMax');
  const maxSpellBlock =
    spellBlockMaxOverride != null
      ? Math.min(90, Math.max(0, Math.round(spellBlockMaxOverride)))
      : Math.min(90, Math.max(0, ruleset.maxBlockChance + Math.round(db.sum('BASE', 'SpellBlockChanceMax'))));
  const shieldBlockOverride = usingShield ? db.override('ShieldBlockOverride') : null;
  if (shieldBlockOverride != null && shieldBlockOverride > 0) {
    const curShieldBlock = db
      .calcStat('BlockChance')
      .sources.filter((s) => s.type === 'BASE' && /weapon 2/i.test(s.source))
      .reduce((acc, s) => acc + (typeof s.value === 'number' ? s.value : 0), 0);
    const deltaBlock = shieldBlockOverride - curShieldBlock;
    if (deltaBlock !== 0) {
      db.addMod({
        name: 'BlockChance',
        type: 'BASE',
        value: deltaBlock,
        flags: 0,
        keywordFlags: 0,
        source: 'Determined Survivor (Shield Block Override)',
      });
    }
  }
  const rawAttackBlock = db.calcStat('BlockChance').total;
  const blockChance = Math.min(maxAttackBlock, Math.max(0, Math.floor(rawAttackBlock + 1e-6)));
  db.setStat('BlockChance', blockChance);
  let rawSpellBlock = db.calcStat('SpellBlockChance').total;
  if (keystonePoolResult.versatileCombatant) {
    const finalOvercap = Math.max(0, Math.floor(rawAttackBlock + 1e-6) - maxAttackBlock);
    const deltaBonus = finalOvercap * 2 - keystonePoolResult.versatileCombatantSpellBlockBonus;
    if (deltaBonus !== 0) {
      rawSpellBlock += deltaBonus;
    }
  }
  const spellBlockChance = Math.min(maxSpellBlock, Math.max(0, Math.round(rawSpellBlock)));
  db.setStat('SpellBlockChance', spellBlockChance);
  const spellSuppressionChance = ruleset.supportsSpellSuppression &&
    !(build.game === 'poe1' && (db.flag('Acrobatics') || db.flag('ConvertSpellSuppressionToSpellDodge')))
    ? Math.min(100, Math.round(db.override('SpellSuppressionChance') ?? db.sum('BASE', 'SpellSuppressionChance')))
    : 0;

  const lifeRegen =
    Math.round((db.sum('BASE', 'LifeRegen') + (life * db.sum('BASE', 'LifeRegenPercent')) / 100) * 10) / 10;
  const manaRegenInc = db.sum('INC', 'ManaRegen');
  const manaRegen = Math.round(mana * 0.0175 * (1 + manaRegenInc / 100) * 10) / 10;

  // Effective Hit Pool & Max Hit Taken (including Ward, Eldritch Battery & Divine Flesh Ele-Taken-as-Chaos)
  const eldritchBattery = db.flag('EldritchBattery');
  const esProtectingLife = eldritchBattery ? 0 : energyShield;
  const esProtectingMana = eldritchBattery ? energyShield : 0;
  const momPct = Math.min(100, db.sum('BASE', 'DamageTakenFromManaBeforeLife'));
  const effectiveManaBuffer =
    momPct > 0
      ? Math.min(manaUnreserved + esProtectingMana, Math.round((life * momPct) / (100 - momPct + 0.01)))
      : 0;
  const totalPool = life + esProtectingLife + ward + effectiveManaBuffer + guardPool;

  const avgEleRes = (fireResist + coldResist + lightningResist) / 3;
  const eleAsChaosFrac = Math.min(1, Math.max(0, db.sum('BASE', 'EleTakenAsChaos') / 100));
  const fortifyStacks = cfg.fortified ? Math.min(40, Math.max(0, Math.round(cfg.fortificationStacks ?? 20))) : 0;
  const fortifyTakenMult = 1 - fortifyStacks / 100;
  const globalTakenMult = Math.max(
    0.1,
    (1 + db.sum('INC', 'DamageTaken') / 100) * db.more('DamageTaken'),
  );
  let eleTakenFactor =
    Math.max(
      0.1,
      (1 - eleAsChaosFrac) * (1 - avgEleRes / 100) + eleAsChaosFrac * (1 - chaosResist / 100),
    ) *
    fortifyTakenMult *
    globalTakenMult;
  const armourAppliesToElePct = db.sum('BASE', 'ArmourAppliesToEle');
  if (armourAppliesToElePct > 0 && armour > 0) {
    const effectiveEleArmour = armour * (armourAppliesToElePct / 100);
    const eleArmourMitigation =
      effectiveEleArmour / (effectiveEleArmour + ruleset.armourFormulaFactor * 1500);
    eleTakenFactor *= 1 - eleArmourMitigation;
  }
  eleTakenFactor = Math.max(0.05, eleTakenFactor);
  const physTakenFactor =
    Math.max(0.1, 1 - physDamageReduction / 100) * fortifyTakenMult * globalTakenMult;
  const avoidanceFactor = Math.max(0.15, (1 - evadeChance / 100) * (1 - blockChance / 100));

  const maxPhysHitTaken = Math.round(totalPool / physTakenFactor);
  const maxEleHitTaken = Math.round(totalPool / eleTakenFactor);
  const effectiveHitPool = Math.round((totalPool / ((physTakenFactor + eleTakenFactor) / 2)) / avoidanceFactor);

  const defence: CalcDefenceOutput = {
    str,
    dex,
    int,
    life,
    lifeUnreserved,
    lifeRegen,
    energyShield,
    esRegen: 0,
    ...(ward > 0 ? { ward } : {}),
    mana,
    manaUnreserved,
    manaRegen,
    spirit,
    spiritReserved: totalSpiritReserved,
    spiritUnreserved,
    armour,
    physDamageReduction,
    evasion,
    evadeChance,
    blockChance,
    spellBlockChance,
    spellSuppressionChance,
    fireResist,
    fireResistOvercap: Math.max(0, fireRaw - fireMaxResist),
    fireMaxResist,
    coldResist,
    coldResistOvercap: Math.max(0, coldRaw - coldMaxResist),
    coldMaxResist,
    lightningResist,
    lightningResistOvercap: Math.max(0, lightningRaw - lightningMaxResist),
    lightningMaxResist,
    chaosResist,
    chaosResistOvercap: chaosImmune ? 0 : Math.max(0, chaosRaw - chaosMaxResist),
    chaosMaxResist,
    movementSpeedPct: Math.round(moveSpeedEval.total),
    effectiveHitPool,
    maxPhysHitTaken,
    maxEleHitTaken,
  };

  // Automatic LowLife (<= 50% PoE 1 / <= 35% PoE 2) & FullLife derived from unreserved Life
  const isCiFinal = keystonePoolResult.chaosInoculation || db.flag('ChaosInoculation');
  const lowLifeFrac = build.game === 'poe2' ? 0.35 : 0.5;
  const derivedLowLife =
    Boolean(cfg.conditionLowLife) ||
    db.flag('Condition:LowLife') ||
    (!isCiFinal && defence.life > 0 && defence.lifeUnreserved <= defence.life * lowLifeFrac + 1e-6);
  const derivedFullLife =
    Boolean(cfg.conditionFullLife) ||
    Boolean(cfg.rawInputs?.conditionFullLife) ||
    (build.game === 'poe2'
      ? isCiFinal
      : !derivedLowLife && (isCiFinal || (defence.life > 0 && defence.lifeUnreserved >= defence.life)));
  db.setCondition('LowLife', derivedLowLife);
  db.setCondition('FullLife', derivedFullLife);
  if (build.game === 'poe1') {
    const canLeechEsOnFull = db.flag('CanLeechEnergyShieldOnFullEnergyShield');
    if ((db.flag('CanLeechLifeOnFullLife') || db.flag('Overleech')) && !db.flag('GhostReaver')) {
      // PoB1 CalcPerform.lua:922-925: overleech keeps the life-leech
      // conditions active even when unreserved life is full.
      db.setCondition('Leeching', true);
      db.setCondition('LeechingLife', true);
    }
    if (canLeechEsOnFull) {
      // PoB1 CalcPerform.lua:926-928 (Trickster Soul Drinker / Ghost Reaver): always leeching ES
      db.setCondition('Leeching', true);
      db.setCondition('LeechingEnergyShield', true);
    }
    const derivedFullEs = Boolean(cfg.rawInputs?.conditionFullEnergyShield);
    if (derivedFullEs) {
      db.setCondition('FullEnergyShield', true);
    }
    // Enmity's Embrace: Damage Penetrates Fire Resistance equal to Overcapped Fire Resistance, up to cap (200%)
    const enmityCap = db.max('OvercappedFireResAsFirePenCap') ?? 0;
    if (enmityCap > 0 && defence.fireResistOvercap > 0 && !(attackShrines && db.calcStat('FirePenetration').sources.some((source) => /enmity/i.test(source.source)))) {
      db.addMod({
        name: 'FirePenetration',
        type: 'BASE',
        value: Math.min(enmityCap, Math.floor(defence.fireResistOvercap)),
        flags: 0,
        keywordFlags: 0,
        source: "Unique: Enmity's Embrace",
      });
    }
  }
  if (
    build.game === 'poe1' &&
    derivedLowLife &&
    !cfg.conditionLowLife &&
    db.flag('PainAttunement')
  ) {
    const alreadyHasPa = db
      .calcStat('Damage', ModFlag.Spell)
      .sources.some((s) => s.type === 'MORE' && s.source.toLowerCase().includes('pain attunement'));
    if (!alreadyHasPa) {
      db.addMod({
        name: 'Damage',
        type: 'MORE',
        value: 30,
        flags: ModFlag.Spell,
        keywordFlags: 0,
        source: 'Keystone: Pain Attunement (Low Life)',
      });
    }
  }
  const derivedLowMana =
    Boolean(cfg.rawInputs?.conditionLowMana) ||
    (defence.mana > 0 && defence.manaUnreserved <= defence.mana * lowLifeFrac + 1e-6);
  const derivedFullMana =
    Boolean(cfg.rawInputs?.conditionFullMana) ||
    db.flag('Condition:FullMana');
  db.setCondition('LowMana', derivedLowMana);
  db.setCondition('FullMana', derivedFullMana);
  if (
    build.game === 'poe2' &&
    !cfg.rawInputs?.buffUnholyMight &&
    (db.flag('Poe2UnholyMight') || db.flag('Condition:UnholyMight')) &&
    !(db.flag('Poe2UnholyMight') && derivedLowMana)
  ) {
    db.addMod({
      name: 'DamageGainAsChaos',
      type: 'BASE',
      value: 30,
      flags: 0,
      keywordFlags: 0,
      source: 'Unholy Might',
    });
  }
  if (build.game === 'poe2') {
    // Upstream derives EnemyInPresence on the player from distance and the
    // player's Presence radius. Mirror it to enemy-targeted conditional mods.
    const radius = (40 + db.sum('BASE', 'PresenceRadius')) *
      Math.max(0, 1 + db.sum('INC', 'PresenceRadius') / 100) * db.more('PresenceRadius');
    const areaMultiplier = Math.max(0, 1 + db.sum('INC', 'PresenceAreaOfEffect') / 100) * db.more('PresenceAreaOfEffect');
    const inPresence = effEnemyDist <= Math.floor(radius * Math.sqrt(areaMultiplier));
    db.setCondition('EnemyInPresence', inPresence);
    auraEnemyDb.setCondition('EnemyInPresence', inPresence);
  }
  if (build.game === 'poe2' && db.flag('ExposureInPresence') &&
    auraEnemyDb.getEvalContext().conditions.EnemyInPresence) {
    auraEnemyDb.addMod({ name: 'FireExposure', type: 'BASE', value: 20, flags: 0, keywordFlags: 0, source: 'Exposure (Presence)' });
    auraEnemyDb.addMod({ name: 'ColdExposure', type: 'BASE', value: 20, flags: 0, keywordFlags: 0, source: 'Exposure (Presence)' });
    auraEnemyDb.addMod({ name: 'LightningExposure', type: 'BASE', value: 20, flags: 0, keywordFlags: 0, source: 'Exposure (Presence)' });
  }
  if (build.game === 'poe2') {
    const syncPoe2EnemyExposure = (el: 'Fire' | 'Cold' | 'Lightning', cfgEnabled: boolean) => {
      const statKey = `${el}Exposure`;
      if (!cfgEnabled) {
        // Strip secondary-skill Support: *Exposure leaks when conditionEnemy<El>Exposure is not enabled
        for (const [, mods] of auraEnemyDb.entriesByPrefix(statKey)) {
          for (let i = mods.length - 1; i >= 0; i--) {
            if (/^Support:\s*.*Exposure/i.test(mods[i]!.source)) {
              mods.splice(i, 1);
            }
          }
        }
      }
      if ((auraEnemyDb.max(statKey) ?? 0) > 0 || auraEnemyDb.sum('BASE', statKey) > 0) {
        db.setCondition(`Enemy${el}Exposure`, true);
        db.setCondition('EnemyExposure', true);
        auraEnemyDb.setCondition(`${el}Exposure`, true);
        auraEnemyDb.setCondition('Exposure', true);
      }
    };
    syncPoe2EnemyExposure('Fire', Boolean(cfg.enemyFireExposure));
    syncPoe2EnemyExposure('Cold', Boolean(cfg.enemyColdExposure));
    syncPoe2EnemyExposure('Lightning', Boolean(cfg.enemyLightningExposure));
  }

  // Post-Pool Build-Enabling Uniques (Crown of Eyes, Iron Fortress, Replica Alberon, HoWA, Brutus, Pillar, Rathpith, Perseverance, Ephemeral Edge, Energy Blade, Doryani's Prototype) & Nightgrip Ward->Chaos
  const activeSkillsListForUniques = resolveActiveSkillsForUniqueMechanics(
    build, db, (id) => getGemById(build.game, id),
  );
  const postUniqueRes: PostPoolUniqueResult = evaluatePostPoolBuildEnablingUniques({
    db,
    equippedItems: nonFlaskEquippedForUniques,
    socketedJewels: allJewelItems,
    str,
    dex,
    int,
    life,
    mana,
    energyShield,
    armour,
    evasion,
    fortified: Boolean(cfg.fortified || db.flag('AlwaysFortified')),
    playerLightningResist: lightningResist,
    activeSkills: activeSkillsListForUniques,
    isTwoHanded: usingTwoHanded,
  });
  if (postUniqueRes.ironFortressBlockBonus > 0) {
    defence.blockChance = Math.min(
      maxAttackBlock,
      Math.max(0, Math.floor(db.calcStat('BlockChance').total + 1e-6)),
    );
  }
  if (postUniqueRes.energyBlade?.active) {
    defence.energyShield = postUniqueRes.energyBlade.postBladeEs;
    db.setStat('EnergyShield', postUniqueRes.energyBlade.postBladeEs);
  }
  const totalWardChaosPct = Math.max(nightgripWardChaosPct, db.sum('BASE', 'WardAsChaosPct'));
  if (totalWardChaosPct > 0 && ward > 0) {
    const wardChaos = Math.floor((ward * totalWardChaosPct) / 100);
    if (wardChaos > 0) {
      db.addMod({
        name: 'ChaosMin',
        type: 'BASE',
        value: wardChaos,
        flags: 0,
        keywordFlags: 0,
        source: 'Unique: Nightgrip',
      });
      db.addMod({
        name: 'ChaosMax',
        type: 'BASE',
        value: wardChaos,
        flags: 0,
        keywordFlags: 0,
        source: 'Unique: Nightgrip',
      });
    }
  }

  // 8. Compute Offence Output for Main Skill Group
  const offence = computeOffence(
    build,
    db,
    defence,
    uniqueGearResult,
    activePower,
    auraMinionDb,
    auraEnemyDb,
    preUniqueRes,
    postUniqueRes,
    expandPoe2LocalRunes,
  );

  // Leech rates are capped by the standard PoE maximum recovery per second.
  const lifeLeechPct = db.sum('BASE', 'LifeLeech');
  if (lifeLeechPct > 0 && offence.hitDps > 0) {
    const rawLifeLeech = offence.hitDps * (lifeLeechPct / 100);
    const capLifeLeech = life * 0.2 * (1 + db.sum('INC', 'LifeMaxLeechRateInc') / 100);
    defence.lifeLeechRate = Math.round(Math.min(rawLifeLeech, capLifeLeech));
  }
  const esLeechPct = db.sum('BASE', 'EsLeech');
  if (esLeechPct > 0 && offence.hitDps > 0) {
    const rawEsLeech = offence.hitDps * (esLeechPct / 100);
    const capEsLeech = energyShield * 0.1 * (1 + db.sum('INC', 'EsMaxLeechRateInc') / 100);
    defence.esLeechRate = Math.round(Math.min(rawEsLeech, capEsLeech));
  }

  // 9. Build transparent Calcs Breakdown rows
  const breakdowns: StatBreakdownRow[] = [
    { label: 'Maximum Life', labelZh: '最大生命', ...lifeEval, total: life },
    { label: 'Maximum Energy Shield', labelZh: '最大能量护盾', ...esEval, total: energyShield },
    ...(ward > 0 ? [{ label: 'Ward', labelZh: '结界', ...wardEval, total: ward }] : []),
    { label: 'Maximum Mana', labelZh: '最大魔力', ...manaEval, total: mana },
    ...(ruleset.supportsSpirit
      ? [{ label: 'Spirit', labelZh: '精魂', ...spiritEval, total: spirit }]
      : []),
    { label: 'Armour', labelZh: '护甲', ...armourEval, total: armour },
    { label: 'Evasion Rating', labelZh: '闪避值', ...evasionEval, total: evasion },
    { label: 'Strength', labelZh: '力量', ...strStat, total: str },
    { label: 'Dexterity', labelZh: '敏捷', ...dexStat, total: dex },
    { label: 'Intelligence', labelZh: '智慧', ...intStat, total: int },
    { label: 'Movement Speed (%)', labelZh: '移动速度 (%)', ...moveSpeedEval, total: defence.movementSpeedPct },
    ...(momPct > 0
      ? [
          {
            label: 'Mind Over Matter (%)',
            labelZh: '心灵升华魔力承伤 (%)',
            ...db.calcStat('DamageTakenFromManaBeforeLife'),
            total: momPct,
          },
        ]
      : []),
  ];

  // Exclude start node and ascendancy nodes from main passive point count (just like PoB)
  const startNodeId = tree.classStartNodeIds[build.classId];
  const ascStartNodeId = getAscendancyStartNodeId(tree, build.ascendancyId);
  const allocatedPoints = build.tree.allocatedNodeIds.filter((id) => {
    if (id === startNodeId) return false;
    const node = tree.nodes[id];
    if (!node) return false;
    return !node.ascendancyId;
  }).length;
  const ascendancyPoints = build.tree.allocatedNodeIds.filter((id) => {
    if (id === ascStartNodeId) return false;
    const node = tree.nodes[id];
    return Boolean(node?.ascendancyId);
  }).length;

  return {
    game: build.game,
    offence,
    defence,
    breakdowns,
    allocatedPoints,
    ascendancyPoints,
    weaponSet1Points: build.tree.weaponSet1NodeIds.length,
    weaponSet2Points: build.tree.weaponSet2NodeIds.length,
    warnings,
  };
}

function weaponTypeToModFlags(weaponType: string | undefined, twoHanded?: boolean): number {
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
    case 'Staff':
      wf |= ModFlag.Staff | ModFlag.WeaponMelee;
      break;
    case 'Quarterstaff':
      wf |= ModFlag.Quarterstaff | ModFlag.WeaponMelee;
      break;
    case 'Talisman':
      wf |= ModFlag.Talisman | ModFlag.WeaponMelee;
      break;
    case 'Dagger':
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
    default:
      break;
  }
  return wf;
}

function resolveGemLevelEntry(def: GemDefinition, level: number) {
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

function mergeModDbInto(target: ModDB, source: ModDB): void {
  for (const [, list] of source.entriesByPrefix('')) {
    target.addMods(list);
  }
  const srcCtx = source.getEvalContext();
  const dstCtx = target.getEvalContext();
  target.setEvalContext({
    conditions: { ...dstCtx.conditions, ...srcCtx.conditions },
    multipliers: { ...dstCtx.multipliers, ...srcCtx.multipliers },
    stats: { ...dstCtx.stats, ...srcCtx.stats },
    ...(dstCtx.skillTypes || srcCtx.skillTypes
      ? { skillTypes: { ...(dstCtx.skillTypes ?? {}), ...(srcCtx.skillTypes ?? {}) } }
      : {}),
    ...(srcCtx.socketedIn !== undefined
      ? { socketedIn: srcCtx.socketedIn }
      : dstCtx.socketedIn !== undefined
        ? { socketedIn: dstCtx.socketedIn }
        : {}),
  });
}

function computeOffence(
  build: Build,
  globalDb: ModDB,
  defence: CalcDefenceOutput,
  uniqueGearResult?: SpecialUniqueGearResult,
  activePowerCharges = 0,
  auraMinionDb?: ModDB,
  auraEnemyDb?: ModDB,
  preUniqueRes?: PreStatUniqueResult,
  postUniqueRes?: PostPoolUniqueResult,
  expandPoe2LocalRunes?: (slot: string, item: Item) => Item,
): CalcOffenceOutput {
  const baseBuses = splitModDBIntoActorBuses(globalDb, { game: build.game });
  if (auraMinionDb) mergeModDbInto(baseBuses.minionDb, auraMinionDb);
  if (auraEnemyDb) mergeModDbInto(baseBuses.enemyDb, auraEnemyDb);
  if (build.game === 'poe1' && !build.config.rawInputs?.conditionEnemyScorched) {
    const existingScorch = Math.max(0, ...baseBuses.enemyDb.entriesByPrefix('').flatMap(([, mods]) =>
      mods.filter((mod) => mod.type === 'BASE' && /^(?:Elemental|Fire|Cold|Lightning)Resist$/.test(mod.name) &&
        /Scorch/i.test(mod.source)).map((mod) => -Number(mod.value))));
    const scorch = Math.max(0, poe1NearbyScorch(build, globalDb, baseBuses.enemyDb) - existingScorch);
    if (scorch > 0) {
      baseBuses.enemyDb.addMod({ name: 'ElementalResist', type: 'BASE', value: -scorch,
        flags: 0, keywordFlags: 0, source: 'Nearby Scorch' });
    }
  }
  const shockOverrideVal = Math.max(0, globalDb.sum('BASE', 'ShockOverride'));
  const shockMinBase = Math.max(0, globalDb.sum('BASE', 'ShockMinimum'));
  if (build.config.enemyShocked || shockOverrideVal > 0 || shockMinBase > 0) {
    const defaultShock = build.game === 'poe2' ? 20 : 15;
    const shockEffMult =
      Math.max(
        0,
        1 +
          globalDb.sum(
            'INC',
            build.game === 'poe2'
              ? ['ShockEffect', 'EnemyShockEffect', 'EnemyShockMagnitude', 'AilmentMagnitude', 'ShockMagnitude']
              : ['ShockEffect', 'EnemyShockEffect', 'NonDamagingAilmentEffect'],
          ) /
            100,
      ) *
      globalDb.more(
        build.game === 'poe2'
          ? ['ShockEffect', 'EnemyShockEffect', 'EnemyShockMagnitude', 'AilmentMagnitude', 'ShockMagnitude']
          : ['ShockEffect', 'EnemyShockEffect', 'NonDamagingAilmentEffect'],
      );
    // Keep potential magnitude for Lightning Conduit even without Shocked.
    const mainGroupForShock = build.skills.find(group => group.id === build.mainSkillGroupId);
    const usesTotem = build.game === 'poe1' && mainGroupForShock?.gems.some(gem => {
      const def = gem.enabled ? getGemById(build.game, gem.gemId) : undefined;
      return def?.tags.includes('totem') || def?.skillTypes?.some(type => /^(?:totem|summonsattacktotem)$/i.test(type));
    });
    const usesMinion = build.game === 'poe1' && mainGroupForShock?.gems.some(gem => {
      const definition = gem.enabled && getGemById('poe1', gem.gemId);
      return definition && (definition.minionBase || definition.skillTypes?.includes('CreatesMinion'));
    });
    const shockSocketItem = mainGroupForShock?.slot && build.items[build.equipped[mainGroupForShock.slot]!];
    const usesWeaponTrigger = build.game === 'poe1' && shockSocketItem &&
      [...shockSocketItem.implicits, ...shockSocketItem.explicits].some(line =>
        /^Trigger a Socketed (?:Lightning|Cold) Spell on (?:Melee )?(?:Critical Strike|Hit)/i.test(line));
    const scaledDefaultShock = build.config.enemyShocked
      ? build.game === 'poe2'
        ? Math.max(build.config.shockValue, Math.floor(defaultShock * shockEffMult + 1e-9))
        : build.config.shockValue > 0
          ? build.config.shockValue
          : usesTotem || usesMinion || usesWeaponTrigger ? 0 : Math.floor(defaultShock * shockEffMult + 1e-9)
      : 0;
    // Upstream PoB 1 CalcOffence.lua (Shaper of Storms): ShockMinimum (25%) scales with ShockEffect!
    const scaledShockMin = shockMinBase > 0 ? Math.floor(shockMinBase * shockEffMult + 1e-9) : 0;
    const rawShockVal = Math.max(scaledDefaultShock, shockOverrideVal, scaledShockMin);
    const shockStacks = Math.max(1, Number(build.config.rawInputs?.ShockStacks ?? 1));
    const maxShock =
      build.game === 'poe2' || shockStacks > 1
        ? 100
        : Math.min(100, 50 + Math.max(0, globalDb.sum('BASE', ['ShockMax', 'MaximumShock', 'ShockMaxEffect'])));
    if (rawShockVal > 0) {
      const effShockPct = Math.max(0, Math.min(maxShock, rawShockVal * shockStacks));
      const applyShock = build.game === 'poe2' || build.config.enemyShocked || shockOverrideVal > 0;
      if (applyShock) {
        baseBuses.playerDb.setCondition('EnemyShocked', true);
        baseBuses.enemyDb.setCondition('Shocked', true);
      }
      baseBuses.enemyDb.setMultiplier('ShockEffect', effShockPct);
      baseBuses.playerDb.setMultiplier('EnemyShockEffect', effShockPct);
      baseBuses.playerDb.setMultiplier('ShockEffect', effShockPct / 5);
      baseBuses.enemyDb.addMod({
        name: 'DamageTaken',
        type: 'INC',
        value: applyShock ? effShockPct : 0,
        flags: 0,
        keywordFlags: 0,
        source: 'Shock',
      });
      // Replica Heatshiver: Gain X% of Lightning Damage as Extra Cold Damage per Y% Shock on Enemy
      const repHsPerShock = baseBuses.playerDb.sum('BASE', 'ReplicaHeatshiverGainPerShock');
      if (build.game === 'poe1' && repHsPerShock > 0 && effShockPct > 0) {
        const gainCold = Math.floor(effShockPct * repHsPerShock + 1e-9);
        if (gainCold > 0) {
          baseBuses.playerDb.addMod({
            name: 'LightningDamageGainAsCold',
            type: 'BASE',
            value: gainCold,
            flags: 0,
            keywordFlags: 0,
            source: `Unique: Replica Heatshiver (${effShockPct}% Shock)`,
          });
        }
      }
    }
  }

  const squireEquippedList = getActiveEquippedItems(build);
  const squireBridge = collectSquireSupportsForMainHand(
    build.skills,
    squireEquippedList,
    (id) => getGemById(build.game, id),
  );

  // PoB always evaluates the selected mainSocketGroup for main skill offence even if its group enabled toggle is false
  let mainGroup =
    build.skills.find((g) => g.id === build.mainSkillGroupId) ??
    build.skills.find((g) => g.enabled);

  let mainResult = computeGroupOffence(
    build,
    baseBuses,
    defence,
    mainGroup,
    uniqueGearResult,
    activePowerCharges,
    squireBridge.bridgedSupports,
    preUniqueRes,
    postUniqueRes,
    expandPoe2LocalRunes,
  );

  if (mainResult.offence.skillType === 'None') {
    for (const candidateGrp of build.skills) {
      if (!candidateGrp.enabled || candidateGrp === mainGroup) continue;
      if (
        build.game === 'poe2' &&
        candidateGrp.weaponSets &&
        !candidateGrp.weaponSets.includes(build.activeWeaponSet)
      ) {
        continue;
      }
      const candidateRes = computeGroupOffence(
        build,
        baseBuses,
        defence,
        candidateGrp,
        uniqueGearResult,
        activePowerCharges,
        squireBridge.bridgedSupports,
        preUniqueRes,
        postUniqueRes,
        expandPoe2LocalRunes,
      );
      if (candidateRes.offence.skillType !== 'None') {
        mainGroup = candidateGrp;
        mainResult = candidateRes;
        break;
      }
    }
  }

  // Resolve trigger inputs before aggregation, independently of group order and
  // Full DPS inclusion. Bells are targets hit by the primary attack; those hits
  // are guaranteed critical hits and can therefore feed Resonance as well.
  let hollowBellInput: HollowBellInput | undefined;
  if (martialArtistOption(build, 'hollowBellsTriggerDps')) {
    const enabledGroups = build.skills.filter((group) => group.enabled &&
      (!group.weaponSets || group.weaponSets.includes(build.activeWeaponSet)));
    const containsBell = (group: Build['skills'][number] | undefined) => group?.gems.some((gem) => gem.enabled &&
      (isMartialArtistSkill(getGemById('poe2', gem.gemId), 'poe2_hollowfocus', 'HollowFocusPlayer') ||
       isMartialArtistSkill(getGemById('poe2', gem.gemId), 'poe2_hollowresonance', 'HollowResonancePlayer')));
    const evaluateGroup = (group: Build['skills'][number], input?: HollowBellInput) => computeGroupOffence(
      build, baseBuses, defence, group, uniqueGearResult, activePowerCharges,
      squireBridge.bridgedSupports, preUniqueRes, postUniqueRes, expandPoe2LocalRunes, input);
    let primary = !containsBell(mainGroup) ? mainResult : undefined;
    if (containsBell(mainGroup)) {
      for (const group of enabledGroups) {
        if (containsBell(group)) continue;
        const candidate = evaluateGroup(group);
        if ((candidate.attackHitRate ?? 0) > (primary?.attackHitRate ?? 0)) primary = candidate;
      }
    }
    hollowBellInput = {
      hitRate: primary?.attackHitRate ?? 2,
      critRate: primary?.attackCritRate ?? 0,
      focusCritRate: 0,
    };
    for (const group of enabledGroups) {
      if (!group.gems.some((gem) => gem.enabled &&
          isMartialArtistSkill(getGemById('poe2', gem.gemId), 'poe2_hollowfocus', 'HollowFocusPlayer'))) continue;
      const focus = evaluateGroup(group, hollowBellInput);
      // The input hit against the bell is guaranteed critical; the resulting
      // shockwave's accuracy must not reduce this trigger event rate.
      hollowBellInput.focusCritRate += focus.bellTriggerRate ?? 0;
    }
    if (mainGroup && containsBell(mainGroup)) mainResult = evaluateGroup(mainGroup, hollowBellInput);
  }

  // PoB-compatible Full DPS aggregation across all enabled `includeInFullDps` skill groups
  const fullDpsGroups = build.skills.filter(
    (g) =>
      g.enabled &&
      g.includeInFullDps &&
      (build.game !== 'poe2' || !g.weaponSets || g.weaponSets.includes(build.activeWeaponSet)),
  );
  if (fullDpsGroups.length > 0) {
    let sumHitAndStackDps = 0;
    let maxIgnite = 0;
    let maxBleed = 0;
    const breakdown: NonNullable<CalcOffenceOutput['fullDpsBreakdown']> = [];
    for (const grp of fullDpsGroups) {
      const res =
        grp === mainGroup
          ? mainResult
          : computeGroupOffence(
              build,
              baseBuses,
              defence,
              grp,
              uniqueGearResult,
              activePowerCharges,
              squireBridge.bridgedSupports,
              preUniqueRes,
              postUniqueRes,
              expandPoe2LocalRunes,
              hollowBellInput,
            );
      if (res.offence.skillType === 'None') continue;
      const count = Math.max(1, res.activeCount);
      const groupHit =
        res.groupStackingDps !== undefined
          ? res.groupStackingDps
          : (res.offence.hitDps + (res.offence.impaleDps ?? 0) + res.offence.poisonDps) * count;
      sumHitAndStackDps += groupHit;
      if (res.offence.igniteDps > maxIgnite) maxIgnite = res.offence.igniteDps;
      if (res.offence.bleedDps > maxBleed) maxBleed = res.offence.bleedDps;
      const contribDps =
        Math.round((groupHit + res.offence.igniteDps + res.offence.bleedDps) * 100) / 100;
      breakdown.push({
        groupId: grp.id,
        label: grp.label,
        skillName: res.offence.mainSkillName,
        count,
        dps: contribDps,
      });
    }
    if (breakdown.length > 0) {
      mainResult.offence.fullDps =
        Math.round((sumHitAndStackDps + maxIgnite + maxBleed) * 100) / 100;
      mainResult.offence.fullDpsBreakdown = breakdown;
    }
  }

  return mainResult.offence;
}

function computeGroupOffence(
  build: Build,
  baseBuses: ActorModBuses,
  _defence: CalcDefenceOutput,
  mainGroup: Build['skills'][number] | undefined,
  uniqueGearResult?: SpecialUniqueGearResult,
  activePowerCharges = 0,
  squireBridgedSupports: GemInstance[] = [],
  preUniqueRes?: PreStatUniqueResult,
  postUniqueRes?: PostPoolUniqueResult,
  expandPoe2LocalRunes?: (slot: string, item: Item) => Item,
  hollowBellInput?: HollowBellInput,
): { offence: CalcOffenceOutput; activeCount: number; groupStackingDps?: number; attackHitRate?: number; attackCritRate?: number; bellTriggerRate?: number } {
  const emptyRanges: Record<DamageType, DamageRange> = {
    Physical: { min: 0, max: 0, average: 0 },
    Lightning: { min: 0, max: 0, average: 0 },
    Cold: { min: 0, max: 0, average: 0 },
    Fire: { min: 0, max: 0, average: 0 },
    Chaos: { min: 0, max: 0, average: 0 },
  };

  if (!mainGroup) {
    return {
      activeCount: 1,
      offence: {
        mainSkillName: { en: 'No Active Skill', zh: '未选择主动技能' },
        skillType: 'None',
        damageByType: emptyRanges,
        averageHit: 0,
        speed: 0,
        critChance: 0,
        critMultiplier: 150,
        hitChance: 100,
        effectiveCritMultiplier: 1,
        hitDps: 0,
        igniteDps: 0,
        bleedDps: 0,
        poisonDps: 0,
        totalDps: 0,
        manaCost: 0,
        manaPerSecond: 0,
      },
    };
  }

  let activeDef: GemDefinition | undefined;
  let activeBaseLevel = 20;
  let activeLevel = 20;
  let activeQuality = 0;
  let activeCount = 1;
  const skillDb = baseBuses.playerDb.clone();
  if (build.game === 'poe1') skillDb.separateInheritedDamageMultipliers();
  const groupEnemyDb = baseBuses.enemyDb.clone();
  const groupMinionDb = baseBuses.minionDb.clone();
  if (build.game === 'poe2') {
    evaluatePoe2AlternateQualityBuffs(build.skills, build.activeWeaponSet, skillDb, groupEnemyDb,
      (id) => getGemById('poe2', id));
  }

  if (build.game === 'poe2' && build.config.rawInputs?.conditionEnemyArmourBroken &&
    Number(build.config.rawInputs.multiplierArmourBreak ?? 0) < 1) {
    // The Armour Broken checkbox defaults to Fully Broken Armour; an explicit
    // positive broken amount selects partial break instead (ConfigOptions).
    skillDb.setCondition('EnemyArmourFullyBroken', true);
    groupEnemyDb.setCondition('ArmourFullyBroken', true);
  }
  if (build.game === 'poe2') {
    // Unlike PoE 1's attack-only Intimidate, PoB 2 applies its enemy damage
    // taken modifier to every damage source, including spells and ailments.
    const intimidation = groupEnemyDb.calcStat('DamageTaken', ModFlag.Attack).sources.reduce((sum, mod) =>
      sum + (mod.source === 'Intimidated' && mod.type === 'INC' && typeof mod.value === 'number' ? mod.value : 0), 0);
    if (intimidation !== 0) {
      groupEnemyDb.addMod({ name: 'DamageTaken', type: 'INC', value: intimidation,
        flags: 0, keywordFlags: 0, source: 'PoE 2 Intimidated scope' });
      groupEnemyDb.addMod({ name: 'DamageTaken', type: 'INC', value: -intimidation,
        flags: ModFlag.Attack, keywordFlags: 0, source: 'PoE 2 Intimidated scope' });
    } else if (build.config.rawInputs?.conditionEnemyIntimidated && !build.config.enemyIntimidated) {
      groupEnemyDb.addMod({ name: 'DamageTaken', type: 'INC', value: 10,
        flags: 0, keywordFlags: 0, source: 'PoE 2 Intimidated scope' });
    }
  }

  if (build.game === 'poe1') {
    const stationarySeconds = Number(build.config.rawInputs?.multiplierStationarySeconds ?? 0);
    skillDb.setMultiplier('GraspingVinesCount', Math.min(10, Math.max(0,
      Number(build.config.rawInputs?.multiplierGraspingVinesCount ?? stationarySeconds * 2))));
    if (build.config.rawInputs?.warcryPower === undefined && skillDb.getEvalContext().stats.WarcryPower === 20) {
      // PoB's unconfigured warcry buff uses its capped 25 power. The shared
      // defence pass uses boss power, so correct the offensive Infernal buff.
      for (const [, mods] of skillDb.entriesByPrefix('PhysicalDamageGainAsFire')) {
        for (let index = 0; index < mods.length; index++) {
          const mod = mods[index]!;
          if (mod.source === 'Skill: Infernal Cry' && mod.type === 'BASE' && typeof mod.value === 'number') {
            mods[index] = { ...mod, value: Math.floor(mod.value * 25 / 20) };
          }
        }
      }
    }
    if (build.config.rawInputs?.buffConvergence !== true && build.config.rawInputs?.conditionConvergence !== true) {
      for (const [, mods] of skillDb.entriesByPrefix('ElementalDamage')) {
        for (let index = mods.length - 1; index >= 0; index--) {
          if (mods[index]!.source === 'Ascendancy: Heart of Destruction') mods.splice(index, 1);
        }
      }
    }
    if (skillDb.flag('HasAspectOfSolaris')) {
      const stacks = Math.max(0, Math.min(5, Number(build.config.rawInputs?.aspectOfSolarisSunscaldStacks ?? 5)));
      const effect = 15 * stacks;
      for (const element of ['Fire', 'Cold', 'Lightning']) {
        const name = `${element}Resist`;
        const exposure = groupEnemyDb.calcStat(name).sources.filter(mod => /Exposure/i.test(mod.source) &&
          mod.type === 'BASE' && typeof mod.value === 'number').reduce((sum, mod) => sum + Number(mod.value), 0);
        if (exposure < 0) groupEnemyDb.addMod({ name, type: 'BASE', value: -Math.floor(-exposure * effect / 100),
          flags: 0, keywordFlags: 0, source: 'Aspect of Solaris exposure effect' });
      }
    }
    // Affliction charms are inactive in the current PoB 1 ruleset, including
    // obsolete exports that place their item IDs in tree jewel sockets.
    const inactiveCharmSources = Object.entries(build.tree.socketedJewels ?? {}).flatMap(([node, id]) =>
      /\b(?:Ursine|Corvine|Lupine) Charm\b/i.test(build.items[id]?.baseName ?? '') ? [`Jewel (${node}):`] : []);
    for (const [, mods] of skillDb.entriesByPrefix('')) {
      for (let index = mods.length - 1; index >= 0; index--) {
        if (/^Item \(Charm \d+\):/.test(mods[index]!.source) ||
            inactiveCharmSources.some(source => mods[index]!.source.startsWith(source))) mods.splice(index, 1);
      }
    }
    if (skillDb.flag('RamakoDotFireRes') && !skillDb.getEvalContext().conditions.Stationary) {
      for (const [, mods] of groupEnemyDb.entriesByPrefix('FireResistDotOverride')) {
        for (let index = mods.length - 1; index >= 0; index--) {
          if (mods[index]!.type === 'OVERRIDE') mods.splice(index, 1);
        }
      }
    }
    const ashMods = groupEnemyDb.entriesByPrefix('FireDamageTaken').flatMap(([, mods]) => mods);
    if (ashMods.some(mod => /Covered in Ash/i.test(mod.source) && mod.source !== 'Covered in Ash')) {
      for (const [, mods] of groupEnemyDb.entriesByPrefix('FireDamageTaken')) {
        for (let index = mods.length - 1; index >= 0; index--) {
          if (mods[index]!.source === 'Covered in Ash') mods.splice(index, 1);
        }
      }
    }
    // Modern PoE 1 bosses do not reduce Temporal Chains debuff expiration.
    for (const [, mods] of groupEnemyDb.entriesByPrefix('BuffExpireFaster')) {
      for (let index = mods.length - 1; index >= 0; index--) {
        if (mods[index]!.source === 'Temporal Chains (Boss Curse Effect)') mods.splice(index, 1);
      }
    }
    const enabledDefinitions = build.skills.filter(group => group.enabled).flatMap(group =>
      group.gems.filter(gem => gem.enabled).map(gem => getGemById('poe1', gem.gemId)));
    if (enabledDefinitions.some(def => def?.name.en === 'Pride')) skillDb.setCondition('AffectedByPride', true);
    const golems = enabledDefinitions.filter((def): def is GemDefinition =>
      Boolean(def && def.category === 'active' && def.tags.some(tag => /^golem$/i.test(tag))));
    const golemBase = Math.max(1, ...golems.map(def => Math.max(0,
      ...(def.compiledMods ?? []).filter(mod => mod.name === 'ActiveGolemLimit' &&
        mod.type === 'BASE' && typeof mod.value === 'number').map(mod => Number(mod.value)))));
    const golemLimit = Math.max(0, Math.floor((golemBase + skillDb.sum('BASE', 'ActiveGolemLimit')) *
      skillDb.more('ActiveGolemLimit')));
    skillDb.setStat('ActiveGolemLimit', golemLimit);
    if (golems.length) skillDb.setMultiplier('ActiveGolem', golemLimit);
    const haveMinionSkill = enabledDefinitions.some(def => def &&
      (def.minionBase || def.skillTypes?.some(type => /^(CreatesMinion|Minion)$/i.test(type))));
    if (haveMinionSkill && build.config.rawInputs?.conditionUsedMinionSkillRecently !== false) {
      skillDb.setCondition('UsedMinionSkillRecently', true);
      groupMinionDb.setCondition('UsedMinionSkillRecently', true);
    }
    const haveTotemSkill = enabledDefinitions.some(def => def &&
      (def.tags.some(tag => /totem/i.test(tag)) || def.skillTypes?.some(type => /SummonsTotem/i.test(type))));
    const havePermanentMinion = enabledDefinitions.some(def => def &&
      !def.tags.some(tag => /^(duration|vaal)$/i.test(tag)) &&
      (def.minionBase || def.skillTypes?.some(type => /^CreatesMinion$/i.test(type))));
    if (havePermanentMinion) {
      skillDb.setMultiplier('PermanentMinion', Math.max(1,
        skillDb.getEvalContext().multipliers.NonVaalSummonedMinion ?? 0));
    }
    if (haveTotemSkill) {
      skillDb.setCondition('HaveTotem', true);
      if (build.config.rawInputs?.conditionSummonedTotemRecently !== false) skillDb.setCondition('SummonedTotemRecently', true);
    }
  }

  // Resolve slot item for PoE 1 matching socket quality bonus (`CalcSetup.lua:19-31`), Dialla's Malefaction,
  // `+N to Level/Quality of Socketed Gems`, and item-granted `Socketed Gems are Supported by Level X ...` pseudo-links
  const slotItem =
    mainGroup.slot && build.equipped[mainGroup.slot]
      ? build.items[build.equipped[mainGroup.slot]!]
      : undefined;
  const socketedRules = slotItem
    ? parseSocketedGemBonuses([...slotItem.implicits, ...slotItem.explicits])
    : [];
  const slotSocketColors: string[] = [];
  let slotAlwaysMatchesSocketColor = false;
  let isDiallasMalefaction = false;
  if (build.game === 'poe1' && slotItem) {
    isDiallasMalefaction = [...slotItem.implicits, ...slotItem.explicits].some((line) =>
      /^Gems Socketed in Red Sockets have \+\d+ to Level$/i.test(line));
    // Note: "Gems can be Socketed in this Item ignoring Socket Colour" (Dialla's Malefaction) allows
    // off-colour socketing but does NOT grant +10% matching-colour socket quality to mismatched colours.
    if (slotItem.sockets) {
      for (const ch of slotItem.sockets.toUpperCase()) {
        if (ch === 'R' || ch === 'G' || ch === 'B' || ch === 'W' || ch === 'A') {
          slotSocketColors.push(ch);
        }
      }
    } else {
      // Official PoB1 Item.lua:1533: items without explicit Sockets default to `socketLimit` sockets of dominant base colour
      let defaultCol: string | null = null;
      if (slotItem.armourStats) {
        const a = slotItem.armourStats.armour ?? 0;
        const e = slotItem.armourStats.evasion ?? 0;
        const es = slotItem.armourStats.energyShield ?? 0;
        if (a >= e && a >= es && a > 0) defaultCol = 'R';
        else if (e >= a && e >= es && e > 0) defaultCol = 'G';
        else if (es > 0) defaultCol = 'B';
      } else if (slotItem.weaponStats) {
        const wt = slotItem.weaponStats.weaponType;
        if (wt === 'Wand' || wt === 'Staff') defaultCol = 'B';
        else if (wt === 'Bow' || wt === 'Claw' || wt === 'Dagger') defaultCol = 'G';
        else defaultCol = 'R';
      }
      if (defaultCol) {
        for (let i = 0; i < 6; i++) slotSocketColors.push(defaultCol);
      }
    }
  }
  const gemSocketColorByInstance = new Map<string, string>();
  if (build.game === 'poe1' && slotSocketColors.length > 0) {
    const socketGroups = mainGroup.gems.some(gem => gem.fromItem)
      ? build.skills.filter(group => group.enabled && group.slot === mainGroup.slot)
      : [mainGroup];
    let sockCursor = 0;
    for (const group of socketGroups) {
      for (const gm of group.gems) {
        if (gm.fromItem) continue;
        const col = slotSocketColors[sockCursor];
        if (col) gemSocketColorByInstance.set(gm.instanceId, col);
        sockCursor++;
      }
    }
  }
  const consumeMatchingSocketBonus = (
    def: GemDefinition,
    gemInstanceId?: string,
  ): { qualBonus: number; diallaLevelBonus: number; diallaQualBonus: number } => {
    if (build.game !== 'poe1' || !slotItem || slotSocketColors.length === 0) {
      return { qualBonus: 0, diallaLevelBonus: 0, diallaQualBonus: 0 };
    }
    const colorKey = def.color === 'red' ? 'R' : def.color === 'green' ? 'G' : def.color === 'blue' ? 'B' : null;
    const sockCol = gemInstanceId ? gemSocketColorByInstance.get(gemInstanceId) : undefined;
    // Official PoB1 CalcSetup.lua:19-31: matching socket quality ONLY on explicit R/G/B match (NEVER White unless colourAlwaysMatches)
    let qualBonus = 0;
    if (slotAlwaysMatchesSocketColor || (colorKey && sockCol === colorKey)) {
      qualBonus = 10;
    }
    let diallaLevelBonus = 0;
    let diallaQualBonus = 0;
    if (isDiallasMalefaction) {
      let redLv = 2;
      let greenQual = 30;
      for (const rawL of [...slotItem.implicits, ...slotItem.explicits]) {
        const cl = rawL.replace(/^\{[^}]*\}/g, '').trim();
        const mRed = cl.match(/^Gems Socketed in Red Sockets have \+(\d+) to Level$/i);
        if (mRed) redLv = Number(mRed[1]);
        const mGreen = cl.match(/^Gems Socketed in Green Sockets have \+(\d+)% Quality$/i);
        if (mGreen) greenQual = Number(mGreen[1]);
      }
      if (sockCol === 'R' || (!sockCol && colorKey === 'R')) {
        diallaLevelBonus = redLv;
      } else if (sockCol === 'G' || (!sockCol && colorKey === 'G')) {
        diallaQualBonus = greenQual;
      }
    }
    return { qualBonus, diallaLevelBonus, diallaQualBonus };
  };

  const applyGemQualityStats = (
    def: GemDefinition,
    rawQuality: number,
    sourcePrefix: string,
    extraSocketBonus = 0,
    overrideBaseCmods?: GemDefinition['compiledMods'],
    mirrorQualityToMinion = false,
  ) => {
    const effectiveQuality = rawQuality + extraSocketBonus;
    if (effectiveQuality <= 0) return effectiveQuality;
    if (def.qualityCompiledMods && def.qualityCompiledMods.length > 0) {
      const baseCmods = overrideBaseCmods ?? def.compiledMods ?? [];
      const scaledQMods = def.qualityCompiledMods
        .map((qm) => {
          if (build.game === 'poe1' && sourcePrefix === 'Skill' && overrideBaseCmods) {
            qm = { ...qm, tags: qm.tags?.map((tag) =>
              (tag.type === 'Multiplier' && tag.var === 'ShockEffect') ||
              (tag.type === 'PerStat' && tag.stat === 'ShockEffect' && tag.div === 5)
                ? { type: 'PerStat' as const, stat: 'EnemyShockEffect', div: 5 } : tag) };
          }
          if (typeof qm.value === 'number') {
            const v = Math.trunc(qm.value * effectiveQuality + Math.sign(qm.value) * 1e-9);
            if (v === 0) return null;
            // Upstream PoB sums qualityStats into matching same-gem constantStats/levelStats before converting to MORE
            // (applies across PoE 1 & PoE 2, Skill & Support gems, positive & negative quality deltas, with matching tags).
            if (qm.type === 'MORE') {
              const qmTagsKey = JSON.stringify(qm.tags ?? []);
              const matchingBase = baseCmods.find(
                (bm) =>
                  bm.name === qm.name &&
                  bm.type === 'MORE' &&
                  typeof bm.value === 'number' &&
                  bm.value !== 0 &&
                  100 + bm.value > 0 &&
                  100 + bm.value + v > 0 &&
                  ((bm.flags ?? 0) === (qm.flags ?? 0) || def.id === 'poe1_moltenstrike') &&
                  ((bm.keywordFlags ?? 0) === (qm.keywordFlags ?? 0) || def.id === 'poe1_moltenstrike') &&
                  JSON.stringify(bm.tags ?? []) === qmTagsKey,
              );
              if (matchingBase && typeof matchingBase.value === 'number') {
                if (build.game === 'poe1' && sourcePrefix === 'Skill' && overrideBaseCmods &&
                    matchingBase.tags?.some((tag) => tag.type === 'Multiplier' || tag.type === 'PerStat')) {
                  // Active cmods are copied for this calculation. Merge before
                  // dynamic stack scaling: (base + quality) * stacks, rather
                  // than multiplying independently scaled MORE modifiers.
                  matchingBase.value += v;
                  return null;
                }
                const effRelMore = ((100 + matchingBase.value + v) / (100 + matchingBase.value) - 1) * 100;
                return { ...qm, value: effRelMore };
              }
            }
            return { ...qm, value: v };
          }
          return qm;
        })
        .filter((m): m is NonNullable<typeof m> => m !== null);
      if (scaledQMods.length > 0) {
        injectCompiledGemMods(
          skillDb,
          groupEnemyDb,
          groupMinionDb,
          scaledQMods,
          `${sourcePrefix}: ${def.name.en} (Q${effectiveQuality})`,
          { game: build.game },
        );
        if (build.game === 'poe1' && sourcePrefix === 'Support' && mirrorQualityToMinion) {
          injectCompiledGemMods(skillDb, groupEnemyDb, groupMinionDb, scaledQMods.filter((mod) =>
            (!mod.target || mod.target === 'skill') &&
            /^(?:Damage|PhysicalDamage|FireDamage|ColdDamage|LightningDamage|ChaosDamage|ElementalDamage|Speed|CritChance|CritMultiplier|.*Penetration|(?:Physical|Fire|Cold|Lightning|Chaos)(?:Min|Max))$/.test(mod.name)
          ).map((mod) => ({ ...mod, target: 'minion' as const })),
          `${sourcePrefix}: ${def.name.en} (Q${effectiveQuality})`, { game: build.game });
        }
      }
    } else if (def.qualityStats) {
      for (const qs of def.qualityStats) {
        const val = Math.trunc(effectiveQuality * qs.perQuality);
        if (val !== 0) {
          const line = qs.template.replace('{v}', String(val));
          routeModsToActorBuses(
            { playerDb: skillDb, enemyDb: groupEnemyDb, minionDb: groupMinionDb },
            parseModLines([line], `${sourcePrefix}: ${def.name.en} (Q${effectiveQuality})`),
            { game: build.game },
          );
        }
      }
    } else if (build.game === 'poe1' && def.category === 'active' && rawQuality > 0 && !(def.compiledMods && def.compiledMods.length > 0)) {
      // Fallback for uncurated PoE 1 active gems without explicit qualityStats
      const val = Math.trunc(rawQuality * 0.5);
      if (val > 0) {
        skillDb.addMod({
          name: 'Damage',
          type: 'INC',
          value: val,
          flags: 0,
          keywordFlags: 0,
          source: `${def.name.en} Quality`,
        });
      }
    }
    return effectiveQuality;
  };

  const activeCandidates: Array<{ inst: GemInstance; def: GemDefinition; fromVaalGem?: boolean }> = [];
  const supportCandidates: Array<{ gem: GemDefinition; instance: GemInstance; enabled: boolean; preScaledBySquire?: boolean }> = [];

  for (const gemInst of mainGroup.gems) {
    if (!gemInst.enabled) continue;
    let def = getGemById(build.game, gemInst.gemId);
    if (!def) continue;
    const minionSkillTypes = build.game === 'poe1' ? poe1SelectedMinionSkillTypes(gemInst) : undefined;
    if (minionSkillTypes) def = { ...def, minionSkillTypes };
    const isDamagingMineSkill =
      def.tags.some((t) => t.toLowerCase() === 'mine') ||
      (def.skillTypes ?? []).some((t) => {
        const tl = t.toLowerCase();
        return tl === 'remotemined' || tl === 'mine';
      });
    if (def.category === 'active' && (build.game === 'poe1' || !def.isAuraOrBuff || isDamagingMineSkill ||
      (martialArtistOption(build, 'hollowBellsTriggerDps') && isMartialArtistSkill(def, 'poe2_hollowfocus', 'HollowFocusPlayer')) ||
      (build.game === 'poe2' && Boolean(resolvePoe2MinionProfile(gemInst, def.minionBase))))) {
      if (build.game === 'poe1' && /^Vaal\s+/i.test(def.name.en)) {
        // In PoB 1 Data/Gems.lua, Vaal gems expose [1] Vaal <Skill> (enableGlobal1) and [2] Base <Skill> (enableGlobal2)
        // Keep `baseDef` free of `'vaal'` so Multistrike / Spell Echo / Warcry Exertion are NOT falsely excluded!
        const baseName = def.name.en
          .replace(/^Vaal\s+Domination(?=\s+of\b|$)/i, 'Dominating Blow')
          .replace(/^Vaal\s+/i, '')
          .trim();
        const slug = `poe1_${baseName.toLowerCase().replace(/[^a-z0-9]+/g, '')}`;
        const baseDef =
          getGemById('poe1', slug) ?? resolveGemFromPobRef('poe1', { nameSpec: baseName });
        if (baseDef && baseDef.id !== def.id) {
          if (gemInst.enableGlobal1 !== false) {
            activeCandidates.push({ inst: gemInst, def, fromVaalGem: true });
          }
          if (gemInst.enableGlobal2 !== false) {
            activeCandidates.push({ inst: gemInst, def: baseDef, fromVaalGem: true });
          }
          if (gemInst.enableGlobal1 === false && gemInst.enableGlobal2 === false) {
            activeCandidates.push({ inst: gemInst, def: baseDef, fromVaalGem: true });
          }
          continue;
        }
      }
      activeCandidates.push({ inst: gemInst, def });
      const secondary = getPoe2SecondaryGrantedEffect(def, (id) => getGemById(build.game, id));
      if (secondary) activeCandidates.push({ inst: secondary.id === 'poe2_defaultunarmedattack'
        ? { ...gemInst, level: 1, quality: 0, fromItem: true } : gemInst, def: secondary });
    } else if (def.category === 'support') {
      supportCandidates.push({ gem: def, instance: gemInst, enabled: true });
      const secondary = getPoe2SecondaryGrantedEffect(def, (id) => getGemById(build.game, id));
      if (secondary) {
        const parent = activeCandidates.find((candidate) => candidate.def.category === 'active');
        const parentBonus = parent ? resolveGemBonuses(parent.def, baseBuses.playerDb, socketedRules).levelBonus : 0;
        activeCandidates.push({ inst: { ...gemInst, level: parent ? parent.inst.level + parentBonus : gemInst.level,
          fromItem: true }, def: secondary });
      }
      // PoE 1 support gems that also grant a triggered active skill (e.g. Shockwave Support, Void Shockwave Support)
      if (build.game === 'poe1' && def.tags.includes('grants_active_skill')) {
        const grantedActiveId =
          def.id === 'poe1_supportshockwave'
            ? 'poe1_supportbluntweaponshockwave'
            : def.id === 'poe1_supportvoidshockwave'
              ? 'poe1_triggeredsupportvoidshockwave'
              : def.id === 'poe1_supportwindburst'
                ? 'poe1_triggeredsupportwindburst'
              : undefined;
        const grantedDef = grantedActiveId ? getGemById('poe1', grantedActiveId) : undefined;
        if (grantedDef) {
          activeCandidates.push({ inst: gemInst, def: grantedDef });
        }
      }
    }
  }
  // Item-granted skills inherit supports socketed in their granting item.
  if (build.game === 'poe1' && mainGroup.slot &&
      (mainGroup.source?.startsWith('Item:') || activeCandidates.some(candidate => candidate.inst.fromItem))) {
    const existing = new Set(supportCandidates.map(candidate => candidate.gem.id));
    for (const group of build.skills) {
      if (!group.enabled || group.id === mainGroup.id || group.slot !== mainGroup.slot) continue;
      for (const instance of group.gems) {
        if (!instance.enabled) continue;
        const gem = getGemById('poe1', instance.gemId);
        if (gem?.category !== 'support' || existing.has(gem.id)) continue;
        existing.add(gem.id);
        supportCandidates.push({ gem, instance, enabled: true });
      }
    }
  }
  if (build.game === 'poe1' && mainGroup.slot === 'Body Armour' && skillDb.flag('AmuletSupportsBodyArmour')) {
    const existing = new Set(supportCandidates.map(candidate => candidate.gem.id));
    for (const group of build.skills) {
      if (!group.enabled || group.slot !== 'Amulet') continue;
      for (const instance of group.gems) {
        const gem = instance.enabled ? getGemById('poe1', instance.gemId) : undefined;
        if (!gem || gem.category !== 'support' || existing.has(gem.id)) continue;
        existing.add(gem.id);
        supportCandidates.push({ gem, instance, enabled: true, preScaledBySquire: true });
      }
    }
  }
  // Merge The Squire off-hand supports into Weapon 1 skill groups
  if (build.game === 'poe1' && mainGroup.slot && activeCandidates.some((candidate) =>
    candidate.inst.fromItem && (candidate.def.modFlags & ModFlag.Attack) !== 0)) {
    const supportIds = new Set(supportCandidates.map((entry) => entry.gem.id));
    for (const group of build.skills) {
      if (!group.enabled || group.id === mainGroup.id || group.slot !== mainGroup.slot) continue;
      for (const instance of group.gems) {
        if (!instance.enabled) continue;
        const gem = getGemById('poe1', instance.gemId);
        if (gem?.category !== 'support' || supportIds.has(gem.id)) continue;
        supportIds.add(gem.id);
        supportCandidates.push({ gem, instance, enabled: true });
      }
    }
  }
  if (mainGroup.slot === 'Weapon 1' && squireBridgedSupports.length > 0) {
    for (const bridgedInst of squireBridgedSupports) {
      const def = getGemById(build.game, bridgedInst.gemId);
      if (def && def.category === 'support') {
        supportCandidates.push({
          gem: def,
          instance: bridgedInst,
          enabled: true,
          preScaledBySquire: true,
        });
      }
    }
  }
  // Instantiate PoE 1 item-granted pseudo-link supports (`Socketed Gems are Supported by Level X <Support>`)
  if (build.game === 'poe1' && slotItem) {
    const existingSupIds = new Set(supportCandidates.map((s) => s.gem.id));
    for (const rawLine of [...slotItem.implicits, ...slotItem.explicits]) {
      const clean = rawLine.replace(/\{[^}]*\}/g, '').trim();
      const mSup = clean.match(/^Socketed Gems are Supported by Level (\d+) (.+)$/i);
      if (!mSup) continue;
      const supLevel = Math.max(1, Math.min(40, Number(mSup[1])));
      const supName = mSup[2]!.trim().replace(/\s+Support$/i, '');
      const supDef = resolveGemFromPobRef('poe1', { nameSpec: supName });
      if (supDef && supDef.category === 'support' && !existingSupIds.has(supDef.id)) {
        existingSupIds.add(supDef.id);
        supportCandidates.push({
          gem: supDef,
          instance: {
            instanceId: `item_sup_${slotItem.id}_${supDef.id}`,
            gemId: supDef.id,
            level: supLevel,
            quality: 0,
            enabled: true,
            fromItem: true,
          },
          enabled: true,
          preScaledBySquire: true,
        });
      }
    }
  }

  // Detect PoE 2 Meta Gem wrapper groups (`Cast on Critical`, `Cast on Shock`, `Cast on Freeze`, `Elemental Invocation`, etc.)
  const poe2MetaResolution =
    build.game === 'poe2'
      ? resolvePoe2MetaGemGroup(mainGroup, (id) => getGemById(build.game, id))
      : null;

  let triggerAttackDef: GemDefinition | undefined;
  let chosenActiveInst: GemInstance | undefined;
  let resolvedPartStats: ReturnType<typeof resolveActiveSkillPartAndStats> | undefined;
  const compatibleSupportNames = new Set<string>();
  const supportEffectiveLevels = new Map<string, number>();
  let poe1SupportCostMultiplier = 1;
  let effectiveSkillTypeSet = new Set<string>();

  // Tree-granted supports (for example Tukohama) support attacks socketed in
  // the specified equipment slot, including when a disabled copy is present.
  if (build.game === 'poe1' && mainGroup.slot && activeCandidates.some((candidate) =>
    (candidate.def.modFlags & ModFlag.Attack) !== 0)) {
    for (const [name] of skillDb.entriesByPrefix(`ExtraSupport:${mainGroup.slot}:`)) {
      const level = skillDb.sum('BASE', name);
      const supportName = name.slice(`ExtraSupport:${mainGroup.slot}:`.length);
      const definition = resolveGemFromPobRef('poe1', { nameSpec: supportName });
      if (level <= 0 || definition?.category !== 'support') continue;
      const existing = supportCandidates.find((candidate) => candidate.gem.id === definition.id);
      if (existing && existing.instance.level >= level) continue;
      if (existing) supportCandidates.splice(supportCandidates.indexOf(existing), 1);
      supportCandidates.push({ gem: definition, enabled: true, instance: {
        instanceId: `tree-support-${definition.id}`, gemId: definition.id,
        level, quality: 0, enabled: true, fromItem: true,
      } });
    }
  }

  const effectiveActiveCandidates =
    poe2MetaResolution?.isMetaGroup && poe2MetaResolution.payloadActives.length > 0
      ? poe2MetaResolution.payloadActives
      : activeCandidates;

  if (effectiveActiveCandidates.length > 0) {
    const pickIdx = Math.max(
      0,
      Math.min(effectiveActiveCandidates.length - 1, (mainGroup.mainActiveSkillIndex ?? 1) - 1),
    );
    let chosen = effectiveActiveCandidates[pickIdx]!;
    if (martialArtistOption(build, 'hollowBellsTriggerDps') &&
        isMartialArtistSkill(chosen.def, 'poe2_hollowfocus', 'HollowFocusPlayer')) {
      chosen = { ...chosen, inst: { ...chosen.inst, skillPart: 2, statSetIndex: 2 } };
    }
    if (build.game === 'poe1' && chosen.def.tags.some(tag => tag.toLowerCase() === 'aura') &&
        !(chosen.def.skillTypes ?? []).some(type => /^(Damage|DamageOverTime)$/i.test(type))) {
      // PoB falls back to the weapon's default attack when the selected entry
      // only supplies an aura and has no offensive active effect.
      chosen = { ...chosen, def: { ...chosen.def, id: 'poe1_defaultattack',
        name: { en: 'Default Attack', zh: '默认攻击' }, tags: ['attack'],
        modFlags: ModFlag.Attack, keywordFlags: KeywordFlag.Attack,
        skillTypes: ['Attack', 'Damage'], baseDamage: {}, compiledMods: [],
        qualityCompiledMods: [], qualityStats: [], stats: [], levelScaling: undefined,
        skillData: {}, castTime: undefined, cooldown: undefined, attackDamageMultiplierPct: 100,
        damageEffectivenessPct: 100, isAuraOrBuff: false }, inst: { ...chosen.inst, level: 1, quality: 0 } };
    }
    // Generic wrapper -> secondary payload skill delegation (e.g. PoE 1 Frozen Legion -> Frozen Sweep)
    const SECONDARY_PAYLOAD_SKILL_ID: Record<string, string> = {
      poe1_frozenlegion: 'poe1_frozensweep',
    };
    const delegatedId = SECONDARY_PAYLOAD_SKILL_ID[chosen.def.id];
    const delegatedDef = delegatedId ? getGemById(build.game, delegatedId) : undefined;
    activeDef = delegatedDef
      ? {
          ...delegatedDef,
          skillData: {
            ...(chosen.def.skillData ?? {}),
            ...(delegatedDef.skillData ?? {}),
          },
        }
      : chosen.def;
    if (build.game === 'poe2' && ['poe2_bloodboil', 'poe2_harbingerofmadness', 'poe2_bloodbarrierplayer'].includes(activeDef.id)) {
      activeDef = { ...activeDef, castTime: 0 };
    }
    chosenActiveInst = chosen.inst;
    activeBaseLevel = chosen.inst.level;

    // Two-pass PoB RPN SkillType compatibility filtering across linked supports.
    // Merge PoE 2 Meta wrapper `addedSkillTypes` (e.g. Spell Totem -> Totem/UsedByTotem/SummonsTotem)
    // BEFORE compatibility filtering so totem/meta supports like Urgent Totems III are accepted.
    const usedByGeneralsCry = build.game === 'poe1' && activeDef.tags.some((tag) => tag.toLowerCase() === 'attack') &&
      (activeDef.modFlags & ModFlag.Melee) !== 0 &&
      (activeDef.name.en === 'Blade Flurry' || (!activeDef.tags.some((tag) => tag.toLowerCase() === 'channelling') &&
      !(activeDef.skillTypes ?? []).some((type) => type.toLowerCase() === 'channel'))) &&
      mainGroup.gems.some((gem) => gem.enabled && getGemById('poe1', gem.gemId)?.name.en === "General's Cry");
    const activeDefForSupportCompat =
      poe2MetaResolution?.addedSkillTypes && poe2MetaResolution.addedSkillTypes.length > 0
        ? {
            ...activeDef,
            skillTypes: [
              ...new Set([...(activeDef.skillTypes ?? []), ...poe2MetaResolution.addedSkillTypes]),
            ],
          }
        : usedByGeneralsCry
          ? { ...activeDef, skillTypes: [...(activeDef.skillTypes ?? []), 'NonRepeatable', 'OtherThingUsesSkill'] }
          : activeDef;
    const supportCompatDef = activeDef.skillData?.usesDefaultSkillFlags
      ? activeCandidates[0]?.def ?? activeDefForSupportCompat
      : activeDefForSupportCompat;
    const supportResolution = resolveCompatibleSupports(
      supportCompatDef,
      activeDef.id === 'poe2_bloodbarrierplayer' ? [] : supportCandidates,
      { activeInstance: chosen.inst },
    );
    if (build.game === 'poe2') {
      for (const [semantic, stat, color] of [
        ['SkillDamageIncreasedPerRedSupport', 'Damage', 'red'],
        ['SkillSpeedIncreasedPerGreenSupport', 'Speed', 'green'],
        ['SkillCritChanceIncreasedPerBlueSupport', 'CritChance', 'blue'],
      ] as const) {
        const parsed = skillDb.entriesByPrefix(semantic).find(([key]) => key === semantic)?.[1]
          .find((mod) => mod.type === 'FLAG' && typeof mod.value === 'number');
        if (!parsed) continue;
        // Parsed passives supersede the legacy ascendancy fallback. Count
        // supports for this active skill, including support-granted attacks.
        for (const [key, mods] of skillDb.entriesByPrefix(stat)) {
          if (key !== stat) continue;
          for (let i = mods.length - 1; i >= 0; i--) {
            if (mods[i]!.source === 'Ascendancy: Integrated Efficiency') mods.splice(i, 1);
          }
        }
        const supportSource = getGemById(build.game, chosen.inst.gemId);
        const connected = [...supportResolution.compatible];
        // The granting support remains attached to its secondary skill, while
        // other supports are checked against that secondary skill's types.
        if (supportSource?.category === 'support' && !connected.some((support) => support.gem.id === supportSource.id)) {
          const granting = supportCandidates.find((support) => support.gem.id === supportSource.id);
          if (granting) connected.push(granting);
        }
        const count = connected.filter((support) => support.gem.color === color).length;
        skillDb.addMod({ name: stat, type: 'INC', value: count * Number(parsed.value),
          flags: 0, keywordFlags: 0, source: parsed.source });
      }
    }
    effectiveSkillTypeSet = activeDef.skillData?.usesDefaultSkillFlags
      ? new Set<string>() : supportResolution.effectiveSkillTypes;
    if (poe2MetaResolution?.addedSkillTypes) {
      for (const st of poe2MetaResolution.addedSkillTypes) {
        effectiveSkillTypeSet.add(st.toLowerCase());
      }
    }
    if (build.game === 'poe2') {
      const ballista = effectiveSkillTypeSet.has('totemsareballistae') ||
        Boolean(poe2MetaResolution?.metaDef?.skillTypes?.some((type) => type.toLowerCase() === 'totemsareballistae'));
      skillDb.setCondition('BallistaSkill', ballista);
      if (effectiveSkillTypeSet.has('usedbytotem')) {
        // Totems inherit the player's offensive stats and also receive the
        // player's explicit ally accuracy bonus (e.g. Presence Present).
        for (const type of ['BASE', 'INC'] as const) {
          const accuracy = baseBuses.playerDb.sum(type, 'AllyAccuracy');
          if (accuracy !== 0) skillDb.addMod({ name: 'Accuracy', type, value: accuracy,
            flags: 0, keywordFlags: 0, source: 'Ally Accuracy' });
        }
      }
    }
    if (poe2MetaResolution?.metaSupportMods && poe2MetaResolution.metaSupportMods.length > 0) {
      skillDb.addMods(poe2MetaResolution.metaSupportMods);
    }
    if (build.game === 'poe2' && poe2MetaResolution?.isSpellTotemMeta) {
      const configured = build.config.rawInputs?.totemsSummoned ?? build.config.rawInputs?.multiplierSummonedTotem;
      const limit = Math.max(1, skillDb.override('ActiveTotemLimit') ?? 2);
      const count = typeof configured === 'number' ? Math.max(0, configured) : limit;
      skillDb.setMultiplier('SummonedTotem', count);
      skillDb.setMultiplier('ActiveTotem', count);
      skillDb.setMultiplier('TotemsSummoned', count);
      if (skillDb.flag('GemlingQuality') && poe2MetaResolution.metaDef && poe2MetaResolution.metaGem) {
        const bonus = resolveGemBonuses(poe2MetaResolution.metaDef, skillDb, socketedRules);
        const quality = Math.max(0, poe2MetaResolution.metaGem.quality + bonus.qualityBonus);
        skillDb.addMod({ name: 'Speed', type: 'INC', value: Math.trunc(quality * 0.5),
          flags: ModFlag.Cast, keywordFlags: 0, source: 'Spell Totem alternate quality',
          tags: [{ type: 'Multiplier', var: 'SummonedTotem' }] });
      }
    }
    // PoE 2 Meta / Trigger-socketed spells (Cast on Critical, Cast on Elemental Ailment, Spellslinger, Invocations, etc.)
    // MUST receive SkillType `Triggered` and Condition `SkillIsTriggered` so "Triggered Spells deal X% increased Spell Damage" applies!
    if (build.game === 'poe2') {
      const activeLower = activeDef.name.en.trim().toLowerCase();
      const POE2_META_TRIGGERS = new Set([
        'cast on critical',
        'cast on critical strike',
        'cast on elemental ailment',
        'cast on freeze',
        'cast on shock',
        'cast on ignite',
        'cast on minion death',
        'cast on dodge',
        'spellslinger',
        'barrier invocation',
        'elemental invocation',
        "reaper's invocation",
      ]);
      const hasMetaTriggerInGroup =
        !POE2_META_TRIGGERS.has(activeLower) &&
        mainGroup.gems.some((gm) => {
          if (!gm.enabled || gm === chosen.inst) return false;
          const gd = getGemById('poe2', gm.gemId);
          return Boolean(gd && POE2_META_TRIGGERS.has(gd.name.en.trim().toLowerCase()));
        });
      if (hasMetaTriggerInGroup || effectiveSkillTypeSet.has('triggered') || effectiveSkillTypeSet.has('inbuilttrigger')) {
        effectiveSkillTypeSet.add('triggered');
        skillDb.setCondition('SkillIsTriggered', true);
      }
    }

    // Populate SkillType context on skillDb & groupMinionDb so SkillType-tagged cmods evaluate accurately
    const skillTypeMap: Record<string, boolean> = {};
    for (const st of effectiveSkillTypeSet) {
      skillTypeMap[st] = true;
      if (st === 'triggered') skillTypeMap.Triggered = true;
    }
    for (const st of activeDef.skillTypes ?? []) {
      skillTypeMap[st] = true;
    }
    for (const st of poe2MetaResolution?.addedSkillTypes ?? []) {
      skillTypeMap[st] = true;
    }
    if ((activeDef.modFlags & ModFlag.Attack) !== 0) {
      skillTypeMap['Attack'] = true;
      skillTypeMap['attack'] = true;
    }
    if (
      Boolean((chosen as { fromVaalGem?: boolean }).fromVaalGem && /^Vaal\s+/i.test(activeDef.name.en)) ||
      effectiveSkillTypeSet.has('vaal')
    ) {
      skillTypeMap['Vaal'] = true;
      skillTypeMap['vaal'] = true;
    }

    // PoE 1 slot-scoped `Socketed Gems / Socketed Skills / Socketed Vaal Skills` modifiers
    // (Elder/Shaper/Essence pseudo-links, Triumvirate Authority, etc.)
    if (mainGroup.slot) {
      const preCtx = skillDb.getEvalContext();
      skillDb.setEvalContext({
        ...preCtx,
        skillTypes: build.game === 'poe2' ? skillTypeMap : { ...(preCtx.skillTypes ?? {}), ...skillTypeMap },
        socketedIn: mainGroup.slot,
      });
    }
    if (build.game === 'poe1' && slotItem && !chosen.inst.fromItem) {
      const isVaalActive =
        Boolean((chosen as { fromVaalGem?: boolean }).fromVaalGem && /^Vaal\s+/i.test(activeDef.name.en)) ||
        effectiveSkillTypeSet.has('vaal');
      const slotModSrc = `Item (${mainGroup.slot ?? 'Socketed'}): ${slotItem.name}`;
      for (const rawLine of [...slotItem.implicits, ...slotItem.explicits]) {
        const line = rawLine.replace(/\{[^}]*\}/g, '').trim();
        let m = line.match(
          /^Socketed (?:(Vaal) )?(?:Gems|Skills) deal (\d+)% (more|less) (Attack |Spell |Elemental |Physical |Chaos |Fire |Cold |Lightning |Area |Projectile )?Damage( over Time)?(?: while on (Low|Full) Life)?$/i,
        );
        if (m) {
          if (m[1] && !isVaalActive) continue;
          const val = (m[3]!.toLowerCase() === 'less' ? -1 : 1) * Number(m[2]);
          const qual = (m[4] ?? '').trim().toLowerCase();
          const isDot = Boolean(m[5]);
          const lifeCondition = m[6] ? `${m[6].toLowerCase() === 'low' ? 'Low' : 'Full'}Life` : undefined;
          let statName = 'Damage';
          let mFlags = isDot ? ModFlag.Dot : 0;
          if (qual === 'attack') mFlags |= ModFlag.Attack;
          else if (qual === 'spell') mFlags |= ModFlag.Spell;
          else if (qual === 'area') mFlags |= ModFlag.Area;
          else if (qual === 'projectile') mFlags |= ModFlag.Projectile;
          else if (qual === 'elemental') statName = 'ElementalDamage';
          else if (qual === 'physical') statName = 'PhysicalDamage';
          else if (qual === 'chaos') statName = 'ChaosDamage';
          else if (qual === 'fire') statName = 'FireDamage';
          else if (qual === 'cold') statName = 'ColdDamage';
          else if (qual === 'lightning') statName = 'LightningDamage';
          const alreadyFromSocketedIn = skillDb.entriesByPrefix(statName).some(([, mods]) => mods.some((mod) =>
            mod.name === statName && mod.type === 'MORE' && Number(mod.value) === val && mod.flags === mFlags &&
            mod.source.includes(slotItem.name) &&
            (lifeCondition
              ? mod.tags?.some((tag) => tag.type === 'Condition' && tag.var === lifeCondition)
              : !mod.tags?.some((tag) => tag.type === 'Condition')),
          ));
          if (!alreadyFromSocketedIn) {
            skillDb.addMod({ name: statName, type: 'MORE', value: val, flags: mFlags, keywordFlags: 0, source: slotModSrc,
              ...(lifeCondition ? { tags: [{ type: 'Condition' as const, var: lifeCondition }] } : {}) });
          }
          continue;
        }
        m = line.match(/^Socketed (?:Gems|Skills) have (\d+)% (more|less) (Attack and Cast|Attack|Cast) Speed$/i);
        if (m) {
          const val = (m[2]!.toLowerCase() === 'less' ? -1 : 1) * Number(m[1]);
          const kind = m[3]!.toLowerCase();
          if (
            (kind === 'attack and cast' || kind === 'attack') &&
            !skillDb
              .calcStat('Speed', ModFlag.Attack, 0)
              .sources.some((s) => s.type === 'MORE' && Number(s.value) === val && s.source.includes(slotItem.name))
          ) {
            skillDb.addMod({ name: 'Speed', type: 'MORE', value: val, flags: ModFlag.Attack, keywordFlags: 0, source: slotModSrc });
          }
          if (
            (kind === 'attack and cast' || kind === 'cast') &&
            !skillDb
              .calcStat('Speed', ModFlag.Spell, 0)
              .sources.some((s) => s.type === 'MORE' && Number(s.value) === val && s.source.includes(slotItem.name))
          ) {
            skillDb.addMod({ name: 'Speed', type: 'MORE', value: val, flags: ModFlag.Spell, keywordFlags: 0, source: slotModSrc });
          }
          continue;
        }
        m = line.match(/^Socketed (?:Gems|Skills) have \+(\d+(?:\.\d+)?)% to Critical Strike Chance$/i);
        if (m) {
          skillDb.addMod({ name: 'BaseCritChance', type: 'BASE', value: Number(m[1]), flags: 0, keywordFlags: 0, source: slotModSrc });
          continue;
        }
        m = line.match(/^Socketed (?:Gems|Skills) have \+(\d+)% to Critical Strike Multiplier$/i);
        if (m) {
          skillDb.addMod({ name: 'CritMultiplier', type: 'BASE', value: Number(m[1]), flags: 0, keywordFlags: 0, source: slotModSrc });
          continue;
        }
        m = line.match(/^Socketed (?:Attack |Spell )?(?:Gems|Skills) have (\d+)% increased (Attack Speed|Cast Speed|Critical Strike Chance|Area of Effect|Damage)$/i);
        if (m) {
          const val = Number(m[1]);
          const target = m[2]!.toLowerCase();
          if (target === 'attack speed') {
            skillDb.addMod({ name: 'Speed', type: 'INC', value: val, flags: ModFlag.Attack, keywordFlags: 0, source: slotModSrc });
          } else if (target === 'cast speed') {
            skillDb.addMod({ name: 'Speed', type: 'INC', value: val, flags: ModFlag.Spell, keywordFlags: 0, source: slotModSrc });
          } else if (target === 'critical strike chance') {
            skillDb.addMod({ name: 'CritChance', type: 'INC', value: val, flags: 0, keywordFlags: 0, source: slotModSrc });
          } else if (target === 'area of effect') {
            skillDb.addMod({ name: 'AreaOfEffect', type: 'INC', value: val, flags: 0, keywordFlags: 0, source: slotModSrc });
          } else {
            skillDb.addMod({ name: 'Damage', type: 'INC', value: val, flags: 0, keywordFlags: 0, source: slotModSrc });
          }
          continue;
        }
        m = line.match(/^Socketed (?:Vaal )?(?:Gems|Skills) (?:gain|have) (\d+)% increased Damage$/i);
        if (m) {
          if (/^Socketed Vaal/i.test(line) && !isVaalActive) continue;
          skillDb.addMod({ name: 'Damage', type: 'INC', value: Number(m[1]), flags: 0, keywordFlags: 0, source: slotModSrc });
          continue;
        }
        if (/^Socketed (?:Gems|Skills) deal Double Damage$/i.test(line)) {
          skillDb.addMod({ name: 'DoubleDamageChance', type: 'BASE', value: 100, flags: 0, keywordFlags: 0, source: slotModSrc });
        }
      }
    }
    const existingCtx = skillDb.getEvalContext();
    const enrichedCtx = {
      ...existingCtx,
      skillTypes: build.game === 'poe2' ? skillTypeMap : { ...(existingCtx.skillTypes ?? {}), ...skillTypeMap },
      ...(mainGroup.slot ? { socketedIn: mainGroup.slot } : {}),
    };
    skillDb.setEvalContext(enrichedCtx);
    groupMinionDb.setEvalContext(enrichedCtx);

    let empowerLevelBonus = 0;
    let enhanceQualityBonus = 0;
    let awakenedSupActiveLevelBonus = 0;
    let spellTotemEffLevel: number | undefined;
    const gemcraftNonExceptionalBonus = Math.round(
      baseBuses.playerDb.sum('BASE', 'GemLevelSup:non-exceptional'),
    );

    for (const supEntry of supportResolution.compatible) {
      const def = supEntry.gem as GemDefinition;
      const gemInst = supEntry.instance;
      const isSquireBridged = Boolean(
        (supEntry as { preScaledBySquire?: boolean }).preScaledBySquire,
      );
      const supSock = isSquireBridged || gemInst.fromItem
        ? { qualBonus: 0, diallaLevelBonus: 0, diallaQualBonus: 0 }
        : consumeMatchingSocketBonus(def, gemInst.instanceId);
      const explicitSupCorrupted = (gemInst as { corrupted?: boolean }).corrupted;
      const supIsCorrupted =
        explicitSupCorrupted !== undefined
          ? explicitSupCorrupted
          : Boolean(
              gemInst.level >= 21 ||
                gemInst.quality >= 21 ||
                def.tags.some((t) => t.toLowerCase() === 'vaal') ||
                (/^awakened\s+/i.test(def.name.en) && gemInst.level >= 6),
            );
      const supBonus = isSquireBridged
        ? resolveGemBonuses(def, baseBuses.playerDb, [], { isCorrupted: supIsCorrupted })
        : resolveGemBonuses(def, baseBuses.playerDb, socketedRules, { isCorrupted: supIsCorrupted });
      const lower = def.name.en.trim().toLowerCase().replace(/\s+support$/i, '');
      const isExceptionalSupport =
        lower === 'empower' ||
        lower === 'awakened empower' ||
        lower === 'enhance' ||
        lower === 'awakened enhance' ||
        lower === 'enlighten' ||
        lower === 'awakened enlighten';
      const extraNonExc = !isExceptionalSupport ? gemcraftNonExceptionalBonus : 0;
      const extraCritSupLv =
        build.game === 'poe1' && def.tags.some((t) => t.toLowerCase() === 'critical')
          ? Math.round(baseBuses.playerDb.sum('BASE', 'GemLevelSup:critical'))
          : 0;
      const effSupLevel = Math.min(
        40,
        Math.max(1, gemInst.level + supBonus.levelBonus + extraNonExc + extraCritSupLv + supSock.diallaLevelBonus),
      );
      const effSupQuality = gemInst.quality + supBonus.qualityBonus + supSock.diallaQualBonus;
      supportEffectiveLevels.set(def.id, effSupLevel);
      if (build.game === 'poe1') {
        poe1SupportCostMultiplier *= Number(resolveGemLevelEntry(def, effSupLevel)?.skillData?.supportCostMultiplier ??
          def.skillData?.supportCostMultiplier ?? 1);
      }
      compatibleSupportNames.add(lower);
      if (lower === 'spell totem' || lower === 'ballista totem') {
        spellTotemEffLevel = effSupLevel;
        if (build.game === 'poe1') effectiveSkillTypeSet.add('totem');
      }

      // PoE 2 Support Gem Level & Quality grants (Cold/Lightning/Fire/Chaos/Physical Mastery +1, Uhtred's Omen +2, Dialla's Desire +1/+5%Q, etc.)
      if (build.game === 'poe2') {
        const supLvCmods = resolveGemLevelEntry(def, effSupLevel)?.compiledMods ?? def.compiledMods ?? [];
        const activeTagsLowerForSup = new Set(chosen.def.tags.map((t) => t.toLowerCase()));
        for (const cm of supLvCmods) {
          if (cm.type !== 'BASE' || typeof cm.value !== 'number' || cm.value === 0) continue;
          if (cm.name === 'SupportedGemLevel') {
            awakenedSupActiveLevelBonus += cm.value;
          } else if (cm.name === 'SupportedGemQuality') {
            enhanceQualityBonus += cm.value;
          } else if (cm.name.startsWith('SupportedGemLevel:')) {
            const reqTag = cm.name.slice('SupportedGemLevel:'.length).toLowerCase();
            if (
              activeTagsLowerForSup.has(reqTag) ||
              (reqTag === 'cold' && (chosen.def.keywordFlags & KeywordFlag.Cold) !== 0) ||
              (reqTag === 'fire' && (chosen.def.keywordFlags & KeywordFlag.Fire) !== 0) ||
              (reqTag === 'lightning' && (chosen.def.keywordFlags & KeywordFlag.Lightning) !== 0) ||
              (reqTag === 'chaos' && (chosen.def.keywordFlags & KeywordFlag.Chaos) !== 0) ||
              (reqTag === 'physical' && (chosen.def.keywordFlags & KeywordFlag.Physical) !== 0)
            ) {
              awakenedSupActiveLevelBonus += cm.value;
            }
          }
        }
      }
      if (build.game === 'poe1' && effSupLevel >= 5) {
        const activeTagsLower = new Set(chosen.def.tags.map((t) => t.toLowerCase()));
        const awkBonus = effSupLevel >= 10 ? 2 : 1;
        if (lower === 'awakened minion damage' && activeTagsLower.has('minion')) {
          awakenedSupActiveLevelBonus += awkBonus;
        } else if (lower === 'awakened burning damage' && activeTagsLower.has('fire')) {
          awakenedSupActiveLevelBonus += awkBonus;
        } else if (lower === 'awakened added fire damage' && (activeTagsLower.has('physical') || (chosen.def.keywordFlags & KeywordFlag.Physical) !== 0)) {
          awakenedSupActiveLevelBonus += awkBonus;
        } else if (lower === 'awakened added cold damage' && (activeTagsLower.has('cold') || (chosen.def.keywordFlags & KeywordFlag.Cold) !== 0)) {
          awakenedSupActiveLevelBonus += awkBonus;
        } else if (lower === 'awakened added lightning damage' && (activeTagsLower.has('lightning') || (chosen.def.keywordFlags & KeywordFlag.Lightning) !== 0)) {
          awakenedSupActiveLevelBonus += awkBonus;
        } else if (
          (lower === 'awakened added chaos damage' || lower === 'awakened void manipulation') &&
          (activeTagsLower.has('chaos') || (chosen.def.keywordFlags & KeywordFlag.Chaos) !== 0)
        ) {
          awakenedSupActiveLevelBonus += awkBonus;
        }
      }
      if (build.game === 'poe1' && lower === 'arcane surge') {
        skillDb.setCondition('AffectedByArcaneSurge', true);
      }
      if (build.game === 'poe1' && lower === 'invert the rules') {
        const INVERT_RULES_TABLE = [35, 38, 41, 44, 45, 47, 48, 50, 51, 53, 54, 56, 57, 59, 60];
        const invChance = INVERT_RULES_TABLE[Math.min(INVERT_RULES_TABLE.length - 1, Math.max(0, effSupLevel - 1))] ?? 35;
        skillDb.addMod({
          name: 'InvertEleResChance',
          type: 'BASE',
          value: invChance,
          flags: 0,
          keywordFlags: 0,
          source: `Support: Invert the Rules (Lv.${effSupLevel})`,
        });
        if ((chosen.def.minionBase || chosen.def.id === "poe1_raisespectre") && (chosen.def.modFlags & ModFlag.Attack) === 0) {
          groupMinionDb.addMod({ name: 'InvertEleResChance', type: 'BASE', value: invChance,
            flags: 0, keywordFlags: 0, source: `Support: Invert the Rules (Lv.${effSupLevel})` });
        }
        applyGemQualityStats(def, effSupQuality, 'Support', supSock.qualBonus, undefined,
          Boolean((chosen.def.minionBase || chosen.def.id === "poe1_raisespectre") && (chosen.def.modFlags & ModFlag.Attack) === 0));
        continue;
      }
      if (build.game === 'poe1' && lower === 'unholy trinity') {
        // PoB1 `sup_dex.lua:4307`: 6/6/7/7/8/8% MORE Damage per 10 lowest Unholy Resonance (`div: 10`)
        // plus 90/95/100% Chance to Ignore Chaos/Lightning Res & Enemy PDR while >=25 Unholy Resonance.
        const morePer10 = Math.min(12, Math.max(6, Math.floor((effSupLevel + 1) / 2) + 5));
        const ignorePct = Math.min(100, Math.max(90, 85 + effSupLevel * 5));
        const utSrc = `Support: Unholy Trinity (Lv.${effSupLevel})`;
        skillDb.addMod({
          name: 'Damage',
          type: 'MORE',
          value: morePer10,
          flags: 0,
          keywordFlags: 0,
          source: utSrc,
          tags: [{ type: 'PerStat', stat: 'UnholyResonanceCount', div: 10 }],
        });
        for (const igStat of [
          'ChanceToIgnoreChaosResistance',
          'ChanceToIgnoreLightningResistance',
          'ChanceToIgnoreEnemyPhysicalDamageReduction',
        ] as const) {
          skillDb.addMod({
            name: igStat,
            type: 'BASE',
            value: ignorePct,
            flags: 0,
            keywordFlags: 0,
            source: utSrc,
            tags: [{ type: 'Condition', var: 'MultiplierThreshold:UnholyResonanceCount:25' }],
          });
        }
        applyGemQualityStats(def, effSupQuality, 'Support', supSock.qualBonus);
        continue;
      }

      if (build.game === 'poe2' && (def.id === 'poe2_profanitysupport' || lower === 'profanity i')) {
        if (
          build.config.rawInputs?.conditionConsumedCorpseRecently ||
          skillDb.getEvalContext().conditions.ConsumedCorpseRecently
        ) {
          skillDb.addMod({
            name: 'ChaosDamage',
            type: 'MORE',
            value: 30,
            flags: 0,
            keywordFlags: 0,
            source: `Support: ${def.name.en}`,
          });
        }
        applyGemQualityStats(def, effSupQuality, 'Support', supSock.qualBonus);
        continue;
      }
      if (lower === 'empower' || lower === 'awakened empower') {
        empowerLevelBonus += Math.max(0, effSupLevel - 1);
        continue;
      }
      if (lower === 'enhance' || lower === 'awakened enhance') {
        enhanceQualityBonus += Math.max(0, effSupLevel - 1) * 8;
        continue;
      }
      if (build.game === 'poe1' && lower === 'rage') {
        const maxRage = Math.max(0, 30 + Math.round(baseBuses.playerDb.sum('BASE', 'MaximumRage')));
        const activeRage = Math.min(maxRage, Math.max(0, Math.round(build.config.rage ?? 0)));
        if (activeRage >= 10) {
          const rageAs = Math.floor((effSupLevel + 19) / 2);
          skillDb.addMod({
            name: 'Speed',
            type: 'INC',
            value: rageAs,
            flags: ModFlag.Attack,
            keywordFlags: 0,
            source: `Support: Rage (Lv.${effSupLevel}, >=10 Rage)`,
          });
        }
        applyGemQualityStats(def, effSupQuality, 'Support', supSock.qualBonus);
        continue;
      }

      if (build.game === 'poe2' && lower === 'innervate' && skillDb.flag('InnervateBuffApplied')) continue;
      // Exceptional attack supports store their nominal level in the base
      // record (usually level 3), omitting it from the compact level map.
      const supportLevels = Object.keys(def.levelScaling ?? {}).map(Number).filter((level) => level !== 20);
      const missingSupportLevels = build.game === 'poe1' && (activeDef.modFlags & ModFlag.Attack) !== 0 &&
        def.tags.includes('low_max_level') && supportLevels.length > 0
        ? Array.from({ length: Math.max(...supportLevels) }, (_, index) => index + 1)
          .filter((level) => !def.levelScaling?.[level]) : [];
      const levelEntry = missingSupportLevels.length === 1 && effSupLevel === missingSupportLevels[0]
        ? undefined : resolveGemLevelEntry(def, effSupLevel);
      // Text-only levels override the matching compiled stat, while retaining
      // semantic support mechanics that have no exported display text.
      const supCmods = levelEntry?.compiledMods ??
        (build.game === 'poe1' && levelEntry?.stats !== undefined
          ? (() => {
              const parsed = parseModLines(levelEntry.stats, `Support: ${def.name.en}`);
              return def.compiledMods?.map((base) => {
                const matches = parsed.filter((mod) =>
                  !mod.tags?.length && mod.name === base.name && mod.type === base.type &&
                  mod.flags === (base.flags ?? 0) && mod.keywordFlags === (base.keywordFlags ?? 0));
                const override = !base.tags?.length && matches.length === 1 ? matches[0] : undefined;
                return override ? { ...base, value: override.value } : base;
              });
            })()
          : def.compiledMods);
      const effectiveStats = levelEntry?.stats ?? def.stats;
      const supSrc = `Support: ${def.name.en}`;

      const isCocSupport =
        lower === 'cast on critical strike' || lower === 'awakened cast on critical strike';
      if (isCocSupport) {
        skillDb.addMod({
          name: 'CastOnCrit',
          type: 'FLAG',
          value: true,
          flags: 0,
          keywordFlags: 0,
          source: supSrc,
        });
      }

      const cocOnlyHasTriggerPart =
        isCocSupport &&
        Boolean(supCmods && supCmods.every((m) => m.name === 'chanceToTriggerOnCrit'));

      if (supCmods && supCmods.length > 0 && !cocOnlyHasTriggerPart) {
        // PoE 2 Arakaali's Lust: 8% more Hit Damage per Poison Stack capped by Multiplier:ArakaaliMaxHitDamage (40% = 5 stacks)
        // + PoE 2 MultiplierThreshold:* gating (e.g. Rageforged I/II requires Rage >= 10)
        const baseAdjustedSupCmods =
          build.game === 'poe2' && lower === "arakaali's lust"
            ? supCmods.map((cm) => {
                if (
                  cm.name === 'Damage' &&
                  cm.type === 'MORE' &&
                  typeof cm.value === 'number' &&
                  cm.value > 0 &&
                  cm.tags?.some((t) => t.type === 'Multiplier' && t.var === 'PoisonStacks')
                ) {
                  const maxHitMod = supCmods.find(
                    (x) => x.name === 'Multiplier:ArakaaliMaxHitDamage' && typeof x.value === 'number',
                  );
                  const maxMorePct = typeof maxHitMod?.value === 'number' && maxHitMod.value > 0 ? maxHitMod.value : 40;
                  return {
                    ...cm,
                    tags: cm.tags.map((t) =>
                      t.type === 'Multiplier' && t.var === 'PoisonStacks'
                        ? { ...t, limit: maxMorePct, limitTotal: true }
                        : t,
                    ),
                  };
                }
                return cm;
              })
            : build.game === 'poe2' && lower === "atalui's bloodletting"
              ? supCmods.map((cm) => {
                  if (
                    cm.name === 'DamageGainAsPhysical' &&
                    cm.type === 'BASE' &&
                    typeof cm.value === 'number' &&
                    cm.value > 0 &&
                    cm.tags?.some((t) => t.type === 'PerStat' && t.stat === 'LifeCost' && t.limit === 40)
                  ) {
                    // Upstream PoB 2 `sup_str.lua:483` uses `limitTotal = true, limit = 40` (40% max total = 20 steps of +2%)
                    return {
                      ...cm,
                      tags: cm.tags.map((t) =>
                        t.type === 'PerStat' && t.stat === 'LifeCost' && t.limit === 40
                          ? { ...t, limitTotal: true }
                          : t,
                      ),
                    };
                  }
                  return cm;
                })
              : supCmods;
        const evalMultsForSup = skillDb.getEvalContext().multipliers;
        const adjustedSupCmods =
          build.game === 'poe2'
            ? baseAdjustedSupCmods.filter((cm) => {
                // Avoid double-applying target='player' support buffs (e.g. Ice Bite I/II) already propagated via applyAuraAndBuffSkills
                if (
                  cm.target === 'player' &&
                  typeof cm.value === 'number' &&
                  skillDb
                    .calcStat(cm.name, cm.flags ?? 0, cm.keywordFlags ?? 0)
                    .sources.some(
                      (s) =>
                        s.type === cm.type &&
                        Number(s.value) === cm.value &&
                        s.source.toLowerCase().includes(lower),
                    )
                ) {
                  return false;
                }
                for (const tg of cm.tags ?? []) {
                  if (tg.type === 'Condition' && typeof tg.var === 'string' && tg.var.startsWith('MultiplierThreshold:')) {
                    const parts = tg.var.split(':');
                    const mVar = parts[1];
                    // Presence is resolved after supports and skill actors; keep
                    // its dynamic threshold until the damage pass evaluates it.
                    if (mVar === 'MinionPresenceCount') continue;
                    const thresh = Number(parts[2] ?? 0);
                    if (mVar && Number.isFinite(thresh)) {
                      const curVal =
                        mVar === 'Rage'
                          ? Math.max(evalMultsForSup.Rage ?? 0, Math.round(build.config.rage ?? 0))
                          : (evalMultsForSup[mVar] ?? 0);
                      const ok = curVal >= thresh;
                      skillDb.setCondition(tg.var, ok);
                      if (!ok) return false;
                    }
                  }
                }
                return true;
              })
            : build.game === 'poe1' && /^(?:awakened |greater )?multistrike$/.test(lower) &&
                effectiveSkillTypeSet.has('requiresshield')
              ? baseAdjustedSupCmods.filter((cm) => cm.tags?.some((tag) =>
                  tag.type === 'SkillType' && tag.skillType === 'RequiresShield') ||
                  !baseAdjustedSupCmods.some((other) => other.name === cm.name && other.type === cm.type &&
                    other.value === cm.value && other.tags?.some((tag) =>
                      tag.type === 'SkillType' && tag.skillType === 'RequiresShield')))
              : baseAdjustedSupCmods;
        injectCompiledGemMods(skillDb, groupEnemyDb, groupMinionDb, adjustedSupCmods, supSrc, {
          game: build.game,
        });
        // Route skill-targeted support combat mods into groupMinionDb for minion active skills
        // (e.g. Controlled Destruction, Awakened Vicious Projectiles, Awakened Void Manipulation, Elemental Focus)
        const activeIsMinionForSup =
          Boolean(
            chosen.def.minionBase ||
              (build.game === 'poe2' && resolvePoe2MinionProfile(chosen.inst, chosen.def.minionBase)) ||
              (build.game === 'poe1' && chosen.def.id === 'poe1_raisespectre'),
          ) && ((chosen.def.modFlags & ModFlag.Attack) === 0 ||
            (build.game === 'poe1' && chosen.inst.enableGlobal1 === false && chosen.inst.enableGlobal2 === true));
        if (activeIsMinionForSup) {
          const explicitMinionStatNames = new Set(
            adjustedSupCmods.filter((cm) => cm.target === 'minion').map((cm) => cm.name),
          );
          const minionMirroredSupCmods = adjustedSupCmods
            .filter(
              (cm) =>
                (!cm.target || cm.target === 'skill') &&
                !explicitMinionStatNames.has(cm.name) &&
                (/^(?:Damage|PhysicalDamage|FireDamage|ColdDamage|LightningDamage|ChaosDamage|ElementalDamage|Speed|CritChance|CritMultiplier|.*Penetration|.*DotMultiplier|DotMultiplier|.*Ailment.*|PoisonChance|BleedChance|IgniteChance|(?:Physical|Fire|Cold|Lightning|Chaos|Elemental|NonChaos)?DamageGainAs.*|Skill.*Convert.*|(?:Physical|Fire|Cold|Lightning|Chaos)(?:Min|Max)|RepeatCount|Multistrike.*|ProjectileCount|ChainCount.*|PierceChance|Cannot(?:Crit|Ignite|Freeze|Shock|Poison|Bleed)|DealNo(?:Physical|Fire|Cold|Lightning|Chaos|Elemental|Non.*))$/i.test(
                  cm.name,
                ) ||
                  (build.game === 'poe1' && /^Repeat/.test(cm.name)) ||
                  (build.game === 'poe2' && /^(?:Min|Max)(?:Physical|Fire|Cold|Lightning|Chaos)?Damage$/.test(cm.name))),
            )
            .map((cm) => ({ ...cm, target: 'minion' as const }));
          if (minionMirroredSupCmods.length > 0) {
            injectCompiledGemMods(skillDb, groupEnemyDb, groupMinionDb, minionMirroredSupCmods, supSrc, {
              game: build.game,
            });
          }
        }
      } else if (cocOnlyHasTriggerPart && (chosen.def.modFlags & ModFlag.Attack) === 0) {
        const isAwakenedCoc = lower === 'awakened cast on critical strike';
        const cocSpellMore = isAwakenedCoc
          ? effSupLevel <= 10
            ? -(9 - Math.floor((effSupLevel - 1) / 2))
            : -Math.max(0, 5 - Math.floor((effSupLevel - 9) / 3))
          : -Math.max(0, 19 - Math.floor((effSupLevel - 1) / 2));
        if (cocSpellMore !== 0) {
          skillDb.addMod({
            name: 'Damage',
            type: 'MORE',
            value: cocSpellMore,
            flags: ModFlag.Spell,
            keywordFlags: 0,
            source: supSrc,
          });
        }
        if (isAwakenedCoc) {
          const cocCdrInc =
            effSupLevel <= 10
              ? 10 + (effSupLevel - 1) * 3
              : 37 + Math.floor((effSupLevel - 10) * 1.5);
          skillDb.addMod({
            name: 'CooldownRecovery',
            type: 'INC',
            value: cocCdrInc,
            flags: 0,
            keywordFlags: 0,
            source: supSrc,
          });
        }
      } else {
        routeModsToActorBuses(
          { playerDb: skillDb, enemyDb: groupEnemyDb, minionDb: groupMinionDb },
          parseModLines(effectiveStats, supSrc),
          { game: build.game },
        );
      }
      applyGemQualityStats(def, effSupQuality, 'Support', supSock.qualBonus, supCmods,
        Boolean((chosen.def.minionBase || chosen.def.id === "poe1_raisespectre") && (chosen.def.modFlags & ModFlag.Attack) === 0));
    }
    if (build.game === 'poe1' && slotItem && spellTotemEffLevel === undefined) {
      for (const rawL of [...slotItem.implicits, ...slotItem.explicits]) {
        const cl = rawL.replace(/^\{[^}]*\}/g, '').trim();
        const mSt = cl.match(/^Socketed (?:Gems|Skills) are Supported by Level (\d+) (?:Spell Totem|Ballista Totem)/i);
        if (mSt) {
          spellTotemEffLevel = Number(mSt[1]);
          effectiveSkillTypeSet.add('totem');
          break;
        }
      }
    }

    const isSupportGrantedActive =
      build.game === 'poe1' &&
      (chosen.def.id.startsWith('poe1_triggeredsupport') ||
        chosen.def.id === 'poe1_supportbluntweaponshockwave');
    const activeSock =
      chosen.inst.fromItem || isSupportGrantedActive
        ? { qualBonus: 0, diallaLevelBonus: 0, diallaQualBonus: 0 }
        : consumeMatchingSocketBonus(chosen.def, chosen.inst.instanceId);
    const defForBonus =
      (chosen as { fromVaalGem?: boolean }).fromVaalGem &&
      !chosen.def.tags.some((t) => t.toLowerCase() === 'vaal')
        ? { ...chosen.def, tags: [...chosen.def.tags, 'vaal'] }
        : chosen.def;
    const explicitCorrupted = (chosen.inst as { corrupted?: boolean }).corrupted;
    const activeIsCorrupted =
      explicitCorrupted !== undefined
        ? explicitCorrupted
        : Boolean(
            (chosen as { fromVaalGem?: boolean }).fromVaalGem ||
              (build.game === 'poe1' &&
                (chosen.inst.level >= 21 || chosen.inst.quality >= 21)) ||
              defForBonus.tags.some((t) => t.toLowerCase() === 'vaal') ||
              (build.game === 'poe1' &&
                socketedRules.some((r) => r.filterKey.split('+').includes('corrupted'))),
          );
    const activeBonus = resolveGemBonuses(defForBonus, baseBuses.playerDb, socketedRules, {
      isCorrupted: activeIsCorrupted,
      ...(build.game === 'poe2' && /\b(?:acidic|poisonous|shattering) concoction\b/i.test(activeDef.name.en)
        ? { excludedLevelSource: `Item (Weapon 2${build.activeWeaponSet === 2 ? ' Swap' : ''}):` }
        : {}),
    });
    const prismBonus =
      uniqueGearResult?.skillSpecificGemLevels[chosen.def.name.en.trim().toLowerCase()] ?? 0;
    const isFixedLevelItemSkill = Boolean(chosen.inst.fromItem) || isSupportGrantedActive;
    const effGemLevelBonus = isFixedLevelItemSkill
      ? 0
      : activeBonus.levelBonus + activeSock.diallaLevelBonus;
    const effExtraActiveLevels = isFixedLevelItemSkill
      ? 0
      : empowerLevelBonus + awakenedSupActiveLevelBonus + prismBonus;
    activeLevel = Math.min(
      40,
      Math.max(1, chosen.inst.level + effGemLevelBonus + effExtraActiveLevels),
    );
    const effActiveQualityBonus = isFixedLevelItemSkill ? 0 : activeBonus.qualityBonus;
    const prePartQuality =
      chosen.inst.quality + effActiveQualityBonus + enhanceQualityBonus + activeSock.diallaQualBonus + activeSock.qualBonus;
    const prePartIsTotem =
      effectiveSkillTypeSet.has('totem') || effectiveSkillTypeSet.has('summonsattacktotem');
    resolvedPartStats = resolveActiveSkillPartAndStats(activeDef, chosen.inst, mainGroup, activeLevel, {
      enemyLevel: build.config.enemyLevel,
      game: build.game,
      playerMaxLife: _defence.life,
      isTotem: prePartIsTotem,
      ...(prePartIsTotem && build.game === 'poe1'
        ? {
            totemSkillLevel: spellTotemEffLevel ?? activeLevel,
            totemLifeIncPct: skillDb.sum('INC', 'TotemLife'),
            totemLifeMoreMult: skillDb.more('TotemLife'),
          }
        : {}),
      effectiveQuality: prePartQuality,
    });
    activeCount = computeSkillInstanceCountMultiplier(
      chosen.inst,
      mainGroup,
      resolvedPartStats.skillData,
    );
    const chosenLevelEntry = resolveGemLevelEntry(activeDef, activeLevel);
    const hasPartOverride = Boolean(
      resolvedPartStats.selectedPart || resolvedPartStats.corpseExplosionDamageType,
    );
    const activeCmods = (
      hasPartOverride && resolvedPartStats.compiledMods.length > 0
        ? resolvedPartStats.compiledMods
        : (chosenLevelEntry?.compiledMods ?? activeDef.compiledMods))?.filter((mod) =>
          build.game !== 'poe1' || mod.target !== 'player' ||
          !skillDb.calcStat(mod.name).sources.some((source) =>
            source.source.toLowerCase().startsWith(`aura/buff: ${chosen.def.name.en.toLowerCase()}`)))
      .map((mod) => build.game === 'poe1' && chosen.def.id === 'poe1_shieldcharge' &&
        mod.tags?.some((tag) => tag.type === 'Condition' && tag.var === 'DistanceRamp')
        ? { ...mod, flags: ModFlag.Hit, tags: mod.tags.map((tag) =>
            tag.type === 'Condition' && tag.var === 'DistanceRamp'
              ? { ...tag, var: 'DistanceRamp:0:0,60:1' } : tag) }
        : { ...mod, tags: mod.tags?.map((tag) => build.game === 'poe1' &&
            ((tag.type === 'Multiplier' && tag.var === 'ShockEffect') ||
             (tag.type === 'PerStat' && tag.stat === 'ShockEffect' && tag.div === 5))
              ? { type: 'PerStat' as const, stat: 'EnemyShockEffect', div: 5 } : tag) });
    const chosenEffectiveStats = chosenLevelEntry?.stats ?? activeDef.stats;
    activeQuality = applyGemQualityStats(
      activeDef,
      chosen.inst.quality + effActiveQualityBonus + enhanceQualityBonus + activeSock.diallaQualBonus,
      'Skill',
      activeSock.qualBonus,
      activeCmods,
    );
    const skillSrc = `Skill: ${activeDef.name.en}`;
    if (activeCmods && activeCmods.length > 0) {
      const lowerActive = activeDef.name.en.trim().toLowerCase();
      // Avoid double-applying enemy aura/debuff mods (e.g. Pyroclast Mine FireExposure)
      // when evaluateAurasAndWatchersEye already injected the exact same skill into groupEnemyDb.
      let alreadyInEnemyDb = false;
      for (const [, list] of groupEnemyDb.entriesByPrefix('')) {
        if (list.some((m) => m.source.toLowerCase().includes(lowerActive))) {
          alreadyInEnemyDb = true;
          break;
        }
      }
      const dedupedActiveCmods = (alreadyInEnemyDb
        ? activeCmods.filter((cm) => cm.target !== 'enemy')
        : activeCmods
      ).map((cm) => {
        // Upstream PoB 2 act_int.lua:7090: Falling Thunder quality adds +1% per quality to
        // `lightning_strike_damage_+%_final_per_power_charge` (additive with base 50% per RemovablePowerCharge).
        if (
          build.game === 'poe2' &&
          chosen.def.id === 'poe2_fallingthunder' &&
          activeQuality > 0 &&
          cm.name === 'Damage' &&
          cm.type === 'MORE' &&
          typeof cm.value === 'number' &&
          cm.tags?.some((t) => t.type === 'Multiplier' && t.var === 'RemovablePowerCharge')
        ) {
          return { ...cm, value: cm.value + Math.max(0, activeQuality) };
        }
        return cm;
      });
      injectCompiledGemMods(skillDb, groupEnemyDb, groupMinionDb, dedupedActiveCmods, skillSrc, {
        game: build.game,
      });
    } else {
      routeModsToActorBuses(
        { playerDb: skillDb, enemyDb: groupEnemyDb, minionDb: groupMinionDb },
        parseModLines(chosenEffectiveStats, skillSrc),
        { game: build.game },
      );
      if (build.game === 'poe1' && chosen.def.id === 'poe1_arc') {
        const baseChains = 4 + Math.floor((Math.max(1, Math.min(40, activeLevel)) - 1) / 5);
        const qualityChains = Math.trunc(Math.max(0, activeQuality) * 0.05);
        const totalChains = baseChains + qualityChains;
        skillDb.addMod({
          name: 'Damage',
          type: 'MORE',
          value: totalChains * 15,
          flags: 0,
          keywordFlags: 0,
          source: `Arc (${totalChains} Remaining Chains)`,
        });
      }
    }
    // PoE 1 Ice Spear Second Form (Parts 2 & 4): scale `CritMultiplier` by gem level (`29 + lv`, baked 49 at Lv20) + quality (`+2%` per 1% Q; `act_int.lua:9923`)
    if (
      build.game === 'poe1' &&
      chosen.def.id === 'poe1_icespear' &&
      (resolvedPartStats.partIndex === 2 || resolvedPartStats.partIndex === 4)
    ) {
      const targetSecondFormMulti = 29 + Math.min(40, Math.max(1, activeLevel)) + Math.max(0, activeQuality) * 2;
      const existingSkillMulti = skillDb
        .calcStat('CritMultiplier')
        .sources.filter((s) => s.type === 'BASE' && s.source === skillSrc)
        .reduce((acc, s) => acc + (typeof s.value === 'number' ? s.value : 0), 0);
      const deltaMulti = targetSecondFormMulti - existingSkillMulti;
      skillDb.addMod({ name: 'IceSpearSecondFormQualityApplied', type: 'FLAG', value: true,
        flags: 0, keywordFlags: 0, source: skillSrc });
      if (deltaMulti !== 0) {
        skillDb.addMod({
          name: 'CritMultiplier',
          type: 'BASE',
          value: deltaMulti,
          flags: 0,
          keywordFlags: 0,
          source: `${skillSrc} (Second Form Lv/Qual)`,
        });
      }
    }
    const partHasOwnCmods = Boolean(
      resolvedPartStats.selectedPart?.compiledMods?.length ||
        resolvedPartStats.selectedPart?.levels ||
        resolvedPartStats.selectedPart?.attackDamageMultiplierPct !== undefined,
    );
    if (!partHasOwnCmods && resolvedPartStats.sequenceDamageMultiplier !== 1) {
      skillDb.addMod({
        name: 'Damage',
        type: 'MORE',
        value: (resolvedPartStats.sequenceDamageMultiplier - 1) * 100,
        flags: ModFlag.Hit,
        keywordFlags: 0,
        source: `${chosen.def.name.en} (${resolvedPartStats.partName})`,
      });
    }

    const companionAtk = activeCandidates.find(
      (c) => c.inst !== chosen.inst && (c.def.modFlags & ModFlag.Attack) !== 0,
    );
    triggerAttackDef = companionAtk?.def;
  }

  if (!activeDef) {
    return {
      activeCount: 1,
      offence: {
        mainSkillName: { en: 'No Active Skill', zh: '未选择主动技能' },
        skillType: 'None',
        damageByType: emptyRanges,
        averageHit: 0,
        speed: 0,
        critChance: 0,
        critMultiplier: 150,
        hitChance: 100,
        effectiveCritMultiplier: 1,
        hitDps: 0,
        igniteDps: 0,
        bleedDps: 0,
        poisonDps: 0,
        totalDps: 0,
        manaCost: 0,
        manaPerSecond: 0,
      },
    };
  }

  const activeLevelEntry = resolveGemLevelEntry(activeDef, activeLevel);
  const usePartOverride = Boolean(
    resolvedPartStats?.selectedPart || resolvedPartStats?.corpseExplosionDamageType,
  );
  const mergedActiveSkillData: Record<string, number | boolean | string> = {
    ...(activeDef.skillData ?? {}),
    ...(activeLevelEntry?.skillData ?? {}),
    ...(usePartOverride && resolvedPartStats ? resolvedPartStats.skillData : {}),
  };
  if (build.game === 'poe2' && effectiveSkillTypeSet.has('activeblock') && effectiveSkillTypeSet.has('requiresshield')) {
    mergedActiveSkillData.setOffHandPhysicalMin = 0;
    mergedActiveSkillData.setOffHandPhysicalMax = 0;
    mergedActiveSkillData.setOffHandAttackTime = Number(mergedActiveSkillData.attackTime ?? 550);
  }
  if (build.game === 'poe1' && usePartOverride && resolvedPartStats?.selectedPart &&
    !Object.keys(resolvedPartStats.selectedPart.levels ?? {}).length) {
    // A part with no level table inherits the skill's level-scaled values.
    // Shared exported level-20 defaults must not replace those values, while
    // constants that differ for this part (e.g. duration) remain authoritative.
    const partDefaults = resolvedPartStats.selectedPart.skillData ?? {};
    for (const [key, value] of Object.entries(activeLevelEntry?.skillData ?? {})) {
      if (partDefaults[key] === activeDef.skillData?.[key]) {
        mergedActiveSkillData[key] = value;
      }
    }
  }
  const activeSkillData: Record<string, number | boolean | string> | undefined =
    Object.keys(mergedActiveSkillData).length > 0 ? mergedActiveSkillData : undefined;
  if (build.game === 'poe2' && (activeDef.id === 'poe2_pinnacleofpower' ||
    (activeDef.id === 'poe2_winddancer' && (chosenActiveInst?.statSetIndex ?? mainGroup.statSetIndex ?? 1) === 1))) {
    const disabled = computeGroupOffence(build, baseBuses, _defence, undefined);
    disabled.offence.skillType = 'Spell';
    disabled.offence.mainSkillName = activeDef.name;
    return disabled;
  }
  if (build.game === 'poe2' && activeSkillData) {
    if (activeDef.id === 'poe2_bloodboil') {
      activeSkillData.PhysicalDot = getPoe2MonsterLife(build.config.enemyLevel) * 0.02;
      activeSkillData.noDirectHit = true;
      activeSkillData.dotIsArea = false;
    } else if (activeDef.id === 'poe2_bloodbarrierplayer') {
      activeSkillData.PhysicalDot = _defence.life * 0.5;
      activeSkillData.noDirectHit = true;
      activeSkillData.dotIsArea = false;
    }
  }
  if (build.game === 'poe1' && activeDef.name.en.toLowerCase() === 'storm burst' && activeSkillData) {
    activeSkillData.duration = Number(activeSkillData.duration ?? 1.2) + activeQuality * 0.02;
  }
  if (build.game === 'poe1' && activeDef.name.en.toLowerCase() === 'frozen sweep') {
    const configuredRage = Number(build.config.rawInputs?.multiplierRage ?? build.config.rage ?? 0);
    if (configuredRage > 0 && !skillDb.calcStat('Damage', ModFlag.Attack).sources.some(source => source.source.startsWith('Rage ('))) {
      skillDb.addMod({ name: 'Damage', type: 'MORE', value: configuredRage,
        flags: ModFlag.Attack, keywordFlags: 0, source: 'Statue inherited Rage' });
    }
    const parent = mainGroup.gems.find(instance => getGemById('poe1', instance.gemId)?.name.en === 'Frozen Legion');
    const parentDef = parent && getGemById('poe1', parent.gemId);
    if (parent && parentDef && activeSkillData) {
      const recovery = (1 + (skillDb.sum('INC', 'CooldownRecovery') + parent.quality) / 100) * skillDb.more('CooldownRecovery');
      const cooldown = Number(parentDef.skillData?.cooldown ?? parentDef.cooldown ?? 0.8);
      activeSkillData.hitTimeOverride = Math.ceil(cooldown / recovery / 0.033) * 0.033;
      activeSkillData.showAverage = false;
    }
  }
  if (build.game === 'poe1' && /^Nearby enemies are scorched$/im.test(build.config.customMods) &&
      !groupEnemyDb.entriesByPrefix('').some(([, mods]) => mods.some(mod =>
        /^(?:Elemental|Fire|Cold|Lightning)Resist$/.test(mod.name) && /scorch/i.test(mod.source)))) {
    const effect = Number(build.config.customMods.match(/^(\d+)% increased effect of scorch$/im)?.[1] ?? 0);
    const magnitude = Math.min(30, Math.floor(10 * (1 + effect / 100)));
    for (const element of ['Fire', 'Cold', 'Lightning']) {
      groupEnemyDb.addMod({ name: `${element}Resist`, type: 'BASE', value: -magnitude,
        flags: 0, keywordFlags: 0, source: 'Custom nearby Scorch' });
    }
  }
  // Upstream PoB 2 SkillStatMap.lua:1321-1324 (`display_fake_attack_hit_poison`):
  // Poison Burst (Poisonburst Arrow part 2) & Poison Cloud (Gas Arrow / Gas Grenade) always poison on hit (100% BASE).
  if (build.game === 'poe2' && Boolean(activeSkillData?.poisonDurationIsSkillDuration)) {
    skillDb.addMod({
      name: 'PoisonChance',
      type: 'BASE',
      value: 100,
      flags: ModFlag.Attack,
      keywordFlags: 0,
      source: `Skill: ${activeDef.name.en}`,
    });
  }
  // Hybrid Attack+Minion skills (e.g. Dominating Blow / of Inspiring) default to Player Melee Attack in PoB1 (`CalcOffence.lua`)
  const selectedMinion = build.game === 'poe1'
    ? resolvePoe1SelectedMinion(chosenActiveInst, activeLevel, activeSkillData, groupMinionDb, build.level) : undefined;
  let resolvedMinionBase: MinionBaseProfile | undefined =
    selectedMinion?.profile ??
    (build.game === 'poe2' ? resolvePoe2MinionProfile(chosenActiveInst, activeDef.minionBase) : activeDef.minionBase) ??
    (build.game === 'poe1' && activeDef.id === 'poe1_raisespectre'
      ? (() => {
          const sp = getPoe1SpectreProfile((chosenActiveInst as { skillMinion?: string })?.skillMinion);
          const atkTime = sp?.attackTime ?? 1.5;
          const dmgMult = sp?.damageMult ?? 1.0;
          const baseDmg = Math.round(550 * dmgMult);
          return {
            physicalMin: Math.round(baseDmg * 0.8),
            physicalMax: Math.round(baseDmg * 1.2),
            attacksPerSecond: 1 / Math.max(0.2, atkTime),
            critChance: 5,
            critMultiplier: 130,
            defaultCount: 2,
            limitStat: 'ActiveSpectreLimit',
            baseLevel: 20,
          };
        })()
      : undefined);
  if (build.game === 'poe1' && chosenActiveInst?.skillMinion === 'AnimatedArmour') {
    const equipped = (build.itemSets?.find((set) => set.id === chosenActiveInst.skillMinionItemSet) ?? build.itemSets?.[0])?.equipped ?? build.equipped;
    const main = build.items[equipped['Weapon 1'] ?? ''];
    const weapon = main ? resolveItemEffectiveStats(main, 'poe1').weaponStats : undefined;
    if (weapon) {
      const smite = chosenActiveInst.skillMinionSkill === 2 || activeDef.id === 'poe1_animateguardianaltx';
      const mult = smite ? 3.25 : 1;
      resolvedMinionBase = { physicalMin: weapon.physicalMin * mult, physicalMax: weapon.physicalMax * mult,
        elementalDamage: Object.fromEntries(Object.entries(weapon.elementalDamage ?? {}).map(([type, range]) =>
          [type, range?.map((value) => value * mult)])),
        attacksPerSecond: weapon.attacksPerSecond, critChance: weapon.critChance, critMultiplier: 130,
        modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit | (smite ? ModFlag.Area : 0) |
          weaponTypeToModFlags(weapon.weaponType, weapon.twoHanded),
        conversions: smite ? { PhysicalToLightning: 50 } : {}, damageEffectivenessPct: mult * 100, baseLevel: activeLevel };
      for (const slot of ['Weapon 1', 'Weapon 2', 'Helmet', 'Body Armour', 'Gloves', 'Boots'] as const) {
        const item = build.items[equipped[slot] ?? ''];
        if (!item) continue;
        const resolved = resolveItemEffectiveStats(item, 'poe1');
        groupMinionDb.addMods(parseModLines([...resolved.globalImplicits, ...resolved.globalExplicits], `Minion equipment: ${slot}`, { game: 'poe1' })
          .filter((mod) => !mod.name.startsWith('Minion') && !mod.name.startsWith('Enemy') &&
            /^(?:Damage|PhysicalDamage|FireDamage|ColdDamage|LightningDamage|ChaosDamage|ElementalDamage|Speed|CritChance|CritMultiplier|.*Penetration|(?:Physical|Fire|Cold|Lightning|Chaos)(?:Min|Max))$/.test(mod.name)));
      }
    }
  }
  const isMinion = Boolean(resolvedMinionBase) && (activeDef.modFlags & ModFlag.Attack) === 0;

  // Full PoE 1 & PoE 2 Minion Offence Delegation (`minionDb` + `enemyDb` + `Data/Minions.lua`)
  if (isMinion && resolvedMinionBase) {
    if (build.game === 'poe1') {
      if (groupMinionDb.flag('AttackCritIsEqualToParentMainHand') && !resolvedMinionBase.isSpell) {
        const mainWeapon = getActiveWeapons(build).main;
        const critChance = mainWeapon ? resolveItemEffectiveStats(mainWeapon, 'poe1').weaponStats?.critChance : undefined;
        if (critChance !== undefined) resolvedMinionBase = { ...resolvedMinionBase, critChance };
      }
      const raw = build.config.rawInputs ?? {};
      groupMinionDb.setCondition('MinionFullLife',
        raw.minionsConditionFullLife === true || raw.minionConditionFullLife === true);
      groupMinionDb.setCondition('MinionConstruct', Boolean(chosenActiveInst?.skillMinion &&
        /^(?:AnimatedWeapon|AnimatedArmour|HolyLivingRelic|GuardianRelic)/.test(chosenActiveInst.skillMinion)));
      groupMinionDb.setMultiplier('ParentPowerChargeMax', 3 + skillDb.sum('BASE', ['MaxPowerCharges', 'PowerChargesMax']));
      groupMinionDb.setCondition('EnemyHasDeathmark', Boolean(raw.deathmarkDeathmarkActive));
      if (Number(raw.multiplierNearbyCorpse ?? 0) > 0) groupMinionDb.setCondition('CorpseNearby', true);
      for (const [key, value] of Object.entries(skillDb.getEvalContext().multipliers)) {
        if (groupMinionDb.getEvalContext().multipliers[key] === undefined) groupMinionDb.setMultiplier(key, value);
      }
      const addMinionMod = (name: string, type: Mod['type'], value: number) =>
        groupMinionDb.addMod({ name, type, value, flags: 0, keywordFlags: 0, source: 'Minion Configuration' });
      for (const [element, color] of [['Fire', 'Red'], ['Cold', 'Green'], ['Lightning', 'Blue'], ['Chaos', 'White']] as const) {
        const perSocket = groupMinionDb.sum('BASE', `PhysConvertTo${element}Per${color}Socket`);
        const sockets = skillDb.getEvalContext().multipliers[`${color}SocketInGloves`] ?? 0;
        if (perSocket > 0 && sockets > 0) addMinionMod(`PhysicalDamageConvertTo${element}`, 'BASE', perSocket * sockets);
      }
      for (const [key, value] of Object.entries(raw)) {
        if (key.startsWith('minionsCondition')) groupMinionDb.setCondition(key.slice(16), Boolean(value));
        if (key.startsWith('minionCondition')) groupMinionDb.setCondition(key.slice(15), Boolean(value));
      }
      if (raw.minionsUsePowerCharges) {
        const charges = Math.max(0, Number(raw.minionsOverridePowerCharges ?? 3));
        groupMinionDb.setMultiplier('PowerCharge', charges);
        addMinionMod('CritChance', 'INC', 50 * charges);
      }
      if (raw.minionsUseFrenzyCharges) {
        const charges = Math.max(0, Number(raw.minionsOverrideFrenzyCharges ?? 3));
        groupMinionDb.setMultiplier('FrenzyCharge', charges);
        addMinionMod('Speed', 'INC', 4 * charges);
        addMinionMod('Damage', 'MORE', 4 * charges);
      }
      if (raw.minionbuffChaoticMight) addMinionMod('PhysicalDamageGainAsChaos', 'BASE', 30);
      if (raw.minionBuffOnslaught) addMinionMod('Speed', 'INC', 20);
      if (raw.minionbuffUnholyMight && !groupMinionDb.flag('UnholyMight')) {
        addMinionMod('PhysicalDamageConvertToChaos', 'BASE', 100);
      }
      if (raw.feedingFrenzyFeedingFrenzyActive) {
        addMinionMod('Damage', 'MORE', 10);
        addMinionMod('Speed', 'INC', 10);
      }
      if (activeDef.id === 'poe1_heraldofagony' && typeof raw.heraldOfAgonyVirulenceStack === 'number') {
        const bonusMaxStacks = baseBuses.playerDb.calcStat(
          ['VirulenceStacksMax', 'MaxVirulenceStacks', 'Multiplier:VirulenceStacksMax']).sources
          .filter((mod) => mod.type === 'BASE' && !/^(?:Aura\/Buff:|Skill:)/.test(mod.source))
          .reduce((sum, mod) => sum + (typeof mod.value === 'number' ? mod.value : 0), 0);
        const maxStacks = 40 + bonusMaxStacks + Math.floor(activeQuality * 0.25);
        groupMinionDb.setMultiplier('VirulenceStack', Math.max(0, Math.min(maxStacks, raw.heraldOfAgonyVirulenceStack)));
      }
    }
    const unitSpirit = chosenActiveInst?.spiritReservationOverride ?? activeDef.spiritReservation ?? 0;
    const totalGroupSpirit =
      unitSpirit > 0
        ? unitSpirit * Math.max(1, chosenActiveInst?.count ?? 1)
        : undefined;
    if (build.game === 'poe1') {
      const unholyMight = skillDb.flag('MinionUnholyMight') || groupMinionDb.flag('UnholyMight') ||
        groupMinionDb.flag('Condition:UnholyMight') || Boolean(build.config.rawInputs?.minionBuffUnholyMight);
      const chaoticMight = groupMinionDb.flag('Condition:ChaoticMight') || groupMinionDb.flag('ChaoticMight');
      if (unholyMight) {
        groupMinionDb.addMod({ name: 'PhysicalDamageConvertToChaos', type: 'BASE', value: 100,
          flags: 0, keywordFlags: 0, source: 'Unholy Might' });
      }
      if (chaoticMight) {
        groupMinionDb.addMod({ name: 'PhysicalDamageGainAsChaos', type: 'BASE', value: 30,
          flags: 0, keywordFlags: 0, source: 'Chaotic Might' });
      }
    }
    const minionRes = computeMinionGroupOffence({
      game: build.game,
      minionBase: resolvedMinionBase,
      minionDb: groupMinionDb,
      enemyDb: groupEnemyDb,
      playerDb: skillDb,
      effLevel: activeLevel,
      gemInst: chosenActiveInst,
      minionUnholyMight: Boolean(build.config.rawInputs?.minionbuffUnholyMight),
      offeringSupportEffects: build.game === 'poe2'
        ? resolvePoe2OfferingSupportEffects(build.skills, build.activeWeaponSet, id => getGemById('poe2', id)) : undefined,
      enemyMarked: typeof build.config.rawInputs?.conditionEnemyMarked === 'boolean'
        ? build.config.rawInputs.conditionEnemyMarked
        : build.skills.some(group => group.enabled &&
          (!group.weaponSets?.length || group.weaponSets.includes(build.activeWeaponSet)) &&
          group.gems.some(gem => gem.enabled && getGemById(build.game, gem.gemId)?.tags.includes('mark'))),
      persistentMinionTypes: build.game === 'poe2'
        ? resolvePoe2PersistentMinionTypes(build.skills, build.activeWeaponSet, id => getGemById('poe2', id)) : undefined,
      equipmentAugments: build.game === 'poe2' ? countPoe2EquipmentAugments(
        Object.entries(build.equipped)
          .filter(([slot]) => !slot.startsWith('Weapon ') || slot.includes('Swap') === (build.activeWeaponSet === 2))
          .flatMap(([, id]) => id && build.items[id] ? [build.items[id]!] : []),
      ) : undefined,
      mainWeaponStats: (() => {
        const weapon = getActiveWeapons(build).main;
        if (!weapon) return undefined;
        const slot = build.activeWeaponSet === 2 ? 'Weapon 1 Swap' : 'Weapon 1';
        return resolveItemEffectiveStats(expandPoe2LocalRunes ? expandPoe2LocalRunes(slot, weapon) : weapon, build.game).weaponStats;
      })(),
      spiritReserved: totalGroupSpirit,
      skillData: selectedMinion ? { ...activeSkillData,
        minionCooldown: selectedMinion.cooldown ?? 0,
        minionDpsMultiplier: selectedMinion.dpsMultiplier ?? 1,
        minionShowAverage: selectedMinion.showAverage ?? false,
      } : activeSkillData,
      enemyConfig: {
        enemyLevel: build.config.enemyLevel,
        enemyFireResist: build.config.enemyFireResist,
        enemyColdResist: build.config.enemyColdResist,
        enemyLightningResist: build.config.enemyLightningResist,
        enemyChaosResist: build.config.enemyChaosResist,
        enemyArmour: build.config.enemyArmour,
        enemyEvasion: build.config.enemyEvasion,
      },
    });
    const pm = minionRes.perMinion;
    const manaCost = activeLevelEntry?.manaCost ?? activeDef.manaCost ?? 15;
    const castSpeed =
      activeDef.castTime && activeDef.castTime > 0
        ? Math.round(
            (1 / activeDef.castTime) *
              (1 + skillDb.sum('INC', 'Speed', ModFlag.Spell | ModFlag.Cast) / 100) *
              skillDb.more('Speed', ModFlag.Spell | ModFlag.Cast) *
              100,
          ) / 100
        : pm.speed;
    return {
      activeCount: minionRes.activeCount,
      groupStackingDps:
        minionRes.total.hitDps +
        minionRes.total.impaleDps +
        minionRes.total.poisonDps +
        minionRes.total.skillDotDps,
      offence: {
        mainSkillName: activeDef.name,
        mainSkillLevel: activeLevel,
        mainSkillBaseLevel: activeBaseLevel,
        mainSkillQuality: activeQuality,
        skillType: 'Spell',
        damageByType: pm.damageByType,
        averageHit: pm.averageHit,
        speed: pm.speed,
        critChance: pm.critChance,
        critMultiplier: pm.critMultiplier,
        hitChance: pm.hitChance,
        effectiveCritMultiplier: pm.effectiveCritMultiplier,
        hitDps: pm.hitDps,
        ...(pm.impaleDps > 0 ? { impaleDps: pm.impaleDps } : {}),
        igniteDps: pm.igniteDps,
        bleedDps: pm.bleedDps,
        poisonDps: pm.poisonDps,
        totalDps: pm.totalDps,
        manaCost,
        manaPerSecond: Math.round(manaCost * castSpeed * 10) / 10,
      },
    };
  }

  const activeWeapons = getActiveWeapons(build);
  const hollowPalmActive = build.game === 'poe2' && !activeWeapons.main && !activeWeapons.off &&
    (skillDb.flag('HollowPalmTechnique') || Boolean(skillDb.getEvalContext().conditions.HollowPalm));
  const mainSlotLabel =
    build.game === 'poe2' && build.activeWeaponSet === 2
      ? 'Weapon 1 Swap'
      : 'Weapon 1';
  const offSlotLabel =
    build.game === 'poe2' && build.activeWeaponSet === 2
      ? 'Weapon 2 Swap'
      : 'Weapon 2';
  const energyBladeWeaponStats = postUniqueRes?.energyBlade?.active
    ? postUniqueRes.energyBlade.weaponStats
    : undefined;
  const mainWeaponStats = energyBladeWeaponStats
    ? energyBladeWeaponStats
    : activeWeapons.main
      ? resolveItemEffectiveStats(
          expandPoe2LocalRunes
            ? expandPoe2LocalRunes(mainSlotLabel, activeWeapons.main)
            : activeWeapons.main,
          build.game,
        ).weaponStats
      : undefined;
  const rawOffWeaponStats = energyBladeWeaponStats
    ? (postUniqueRes?.energyBlade?.twoHanded ? undefined : activeWeapons.off ? energyBladeWeaponStats : undefined)
    : activeWeapons.off
      ? resolveItemEffectiveStats(
          expandPoe2LocalRunes
            ? expandPoe2LocalRunes(offSlotLabel, activeWeapons.off)
            : activeWeapons.off,
          build.game,
        ).weaponStats
      : undefined;
  const canWield2HIn1H = canWieldTwoHandedMartialInOneHand(build);
  const isDualWield = Boolean(
    mainWeaponStats &&
      rawOffWeaponStats &&
      canWieldWeaponInOneHand(mainWeaponStats, canWield2HIn1H) &&
      canWieldWeaponInOneHand(rawOffWeaponStats, canWield2HIn1H),
  );
  const offWeaponStats = isDualWield ? rawOffWeaponStats : undefined;
  const weaponStats = mainWeaponStats;

  const isAttack =
    usePartOverride && resolvedPartStats
      ? resolvedPartStats.attack
      : (activeDef.modFlags & ModFlag.Attack) !== 0;
  const isSpell = effectiveSkillTypeSet.has('spell') || activeDef.tags.some((tag) => tag.toLowerCase() === 'spell');
  if (build.game === 'poe1' && isAttack) {
    // PoB's default Animate Guardian equipment set is set 1. When there is
    // only one loadout, its nearby enemy resistance auras stack with ours.
    if (!build.itemSets?.length && build.skills.some((group) => group.enabled &&
      group.gems.some((gem) => gem.enabled && gem.gemId === 'poe1_animateguardian'))) {
      for (const { slot, item } of getActiveEquippedItems(build)) {
        if (!['Weapon 1', 'Weapon 2', 'Helmet', 'Body Armour', 'Gloves', 'Boots'].includes(slot)) continue;
        const resistanceAuras = [...item.implicits, ...item.explicits].filter((line) =>
          /^Nearby Enemies have -\d+% to (?:Fire|Cold|Lightning|Chaos|all Elemental) Resistances?$/i.test(line));
        routeModsToActorBuses({ playerDb: skillDb, enemyDb: groupEnemyDb, minionDb: groupMinionDb },
          parseModLines(resistanceAuras, `Animate Guardian: ${item.name}`, { game: 'poe1' }), { game: 'poe1' });
      }
    }
    if (skillDb.flag('ResoluteTechniqueWithoutElementalOverload') &&
      !skillDb.getEvalContext().conditions.HaveElementalOverload) {
      skillDb.setCondition('HaveResoluteTechnique', true);
      for (const name of ['NeverCrit', 'HitsCantBeEvaded']) skillDb.addMod({
        name, type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: 'Resolute Technique' });
    }
    if (skillDb.flag('DiamondShrineWhenNoFlasks')) skillDb.addMod({ name: 'DiamondShrineCrit', type: 'FLAG', value: true,
      flags: 0, keywordFlags: 0, source: 'Diamond Shrine' });
  }
  const isShieldOffHandEarly =
    typeof (activeSkillData?.setOffHandPhysicalMin ?? activeDef.skillData?.setOffHandPhysicalMin) === 'number' ||
    typeof (activeSkillData?.setOffHandFireMin ?? activeDef.skillData?.setOffHandFireMin) === 'number' ||
    (typeof (activeSkillData?.setOffHandAttackTime ?? activeDef.skillData?.setOffHandAttackTime) === 'number' &&
      Number(activeSkillData?.setOffHandAttackTime ?? activeDef.skillData?.setOffHandAttackTime) > 0);
  const isUnarmedConcoctionEarly =
    effectiveSkillTypeSet.has('requiresoffhandnotweapon') ||
    (build.game === 'poe2' && /\bconcoction\b/i.test(activeDef.name.en));
  const isNonWeaponAttack = build.game === 'poe2' && effectiveSkillTypeSet.has('nonweaponattack') &&
    effectiveSkillTypeSet.has('useglobalstats');
  if (build.game === 'poe2' && isAttack && !effectiveSkillTypeSet.has('usedbytotem')) {
    const requiredWeapons = activeDef.id === 'poe2_defaultunarmedattack'
      ? undefined : getPoe2SkillWeaponTypes(activeDef, chosenActiveInst?.skillIdAttr);
    const hasUsableWeaponBase = !activeWeapons.main?.rawText ||
      !/^(?:Bow|Crossbow|Quarterstaff|Spear|Mace|Talisman)$/i.test(activeWeapons.main.baseName) ||
      Boolean(getBaseItemStats(activeWeapons.main.baseName, 0, 'poe2')?.weapon);
    const matchesWeapon = (type: string) => {
      if (type === 'None') return isUnarmedConcoctionEarly || !mainWeaponStats;
      if (type === 'Staff' && hollowPalmActive) return true;
      if (!hasUsableWeaponBase) return false;
      if (type === 'Spear') return /\bspear\b/i.test(activeWeapons.main?.baseName ?? '');
      if (type === 'Staff') return hollowPalmActive || mainWeaponStats?.weaponType === 'Quarterstaff';
      if (type === 'One Hand Mace') return mainWeaponStats?.weaponType === 'Mace' && !mainWeaponStats.twoHanded;
      if (type === 'Two Hand Mace') return mainWeaponStats?.weaponType === 'Mace' && mainWeaponStats.twoHanded;
      return mainWeaponStats?.weaponType === type;
    };
    if (requiredWeapons?.length && !requiredWeapons.some(matchesWeapon)) {
      const disabled = computeGroupOffence(build, baseBuses, _defence, undefined);
      disabled.offence.skillType = 'Attack';
      disabled.offence.mainSkillName = activeDef.name;
      return disabled;
    }
  }
  const weaponModFlags =
    isAttack && !isShieldOffHandEarly && !isUnarmedConcoctionEarly && !isNonWeaponAttack
      ? weaponTypeToModFlags(hollowPalmActive ? 'Quarterstaff' : weaponStats?.weaponType, hollowPalmActive || weaponStats?.twoHanded) |
        (build.game === 'poe1' && skillDb.flag('CountsAsAllOneHandedMeleeWeaponTypes')
          ? ModFlag.Weapon1H | ModFlag.Sword | ModFlag.Axe | ModFlag.Mace | ModFlag.Dagger | ModFlag.Claw
          : 0)
      : 0;
  let partModFlags = activeDef.modFlags;
  if (usePartOverride && resolvedPartStats) {
    if (resolvedPartStats.melee) partModFlags |= ModFlag.Melee;
    else partModFlags &= ~ModFlag.Melee;
    if (resolvedPartStats.projectile) partModFlags |= ModFlag.Projectile;
    else partModFlags &= ~ModFlag.Projectile;
    if (resolvedPartStats.area) partModFlags |= ModFlag.Area;
    else partModFlags &= ~ModFlag.Area;
  }
  const activeNameLower = activeDef.name.en.trim().toLowerCase();
  if (build.game === 'poe1' && isAttack && activeNameLower === 'shield charge') {
    skillDb.setStat('SkillDistance', Number(build.config.rawInputs?.enemyDistance ??
      build.config.rawInputs?.meleeDistance ?? build.config.rawInputs?.projectileDistance ?? 15));
  }
  if (isAttack && (isUnarmedConcoctionEarly || (!weaponStats && !isShieldOffHandEarly))) {
    skillDb.setCondition('UsingUnarmed', true);
    skillDb.setCondition('Unarmed', true);
  }
  const secondaryCorpseExplosion = build.game === 'poe1' &&
    activeNameLower === 'detonate dead of scavenging' && Boolean(resolvedPartStats?.corpseExplosionDamageType);
  const isSecondaryHerald = build.game === 'poe1' && effectiveSkillTypeSet.has('herald') && !isAttack;
  const flags = activeSkillData?.usesDefaultSkillFlags
    ? ModFlag.Hit
    : secondaryCorpseExplosion
      ? (partModFlags & ~(ModFlag.Spell | ModFlag.Cast)) | ModFlag.Hit
      : isAttack
        ? partModFlags | ModFlag.Attack | ModFlag.Hit | weaponModFlags
        : isSecondaryHerald
          ? (partModFlags & ~ModFlag.Spell) | ModFlag.Cast | ModFlag.Hit
          : build.game === 'poe2' && !isSpell
            ? partModFlags | ModFlag.Hit
            : partModFlags | ModFlag.Spell | ModFlag.Cast | ModFlag.Hit;
  if (hollowPalmActive && isAttack) {
    const [min, max] = POE2_HOLLOW_PALM_PHYSICAL[activeLevel - 1] ?? [0, 0];
    const armourSlots = ['Helmet', 'Body Armour', 'Gloves', 'Boots'] as const;
    const eva = armourSlots.reduce((sum, slot) => sum + (skillDb.getEvalContext().stats[`EvasionOn${slot}`] ?? 0), 0);
    const es = armourSlots.reduce((sum, slot) => sum + (skillDb.getEvalContext().stats[`EnergyShieldOn${slot}`] ?? 0), 0);
    skillDb.addMod({ name: 'PhysicalMin', type: 'BASE', value: min, flags: ModFlag.Attack, keywordFlags: 0, source: 'Hollow Palm Technique' });
    skillDb.addMod({ name: 'PhysicalMax', type: 'BASE', value: max, flags: ModFlag.Attack, keywordFlags: 0, source: 'Hollow Palm Technique' });
    skillDb.addMod({ name: 'Speed', type: 'MORE', value: Math.floor(eva / 75) * skillDb.sum('BASE', 'HollowPalmAttackSpeedPerEvasion', flags) * 75,
      flags: ModFlag.Attack, keywordFlags: 0, source: 'Hollow Palm Technique' });
    skillDb.addMod({ name: 'BaseCritChance', type: 'BASE', value: Math.floor(es / 10) * skillDb.sum('BASE', 'HollowPalmCritPerEs', flags) * 10,
      flags: ModFlag.Attack, keywordFlags: 0, source: 'Hollow Palm Technique' });
  }
  const proxyKwFlags =
    (effectiveSkillTypeSet.has('totem') ||
    effectiveSkillTypeSet.has('summonsattacktotem') ||
    (build.game === 'poe2' &&
      (effectiveSkillTypeSet.has('usedbytotem') || effectiveSkillTypeSet.has('summonstotem')))
      ? KeywordFlag.Totem
      : 0) |
    (effectiveSkillTypeSet.has('trap') || effectiveSkillTypeSet.has('trapped')
      ? KeywordFlag.Trap
      : 0) |
    (effectiveSkillTypeSet.has('mine') || effectiveSkillTypeSet.has('remotemined')
      ? KeywordFlag.Mine
      : 0);
  const kwFlags = activeSkillData?.usesDefaultSkillFlags ? KeywordFlag.Attack | KeywordFlag.Hit : (
    (isAttack
      ? activeDef.keywordFlags | KeywordFlag.Attack | KeywordFlag.Hit
      : isSecondaryHerald
        ? (activeDef.keywordFlags & ~KeywordFlag.Spell) | KeywordFlag.Hit
        : activeDef.keywordFlags | (build.game === 'poe2' && !isSpell ? 0 : KeywordFlag.Spell) | KeywordFlag.Hit) | proxyKwFlags) &
    // PoB 2 sustained ground channels do not have the `hit` base flag.
    // Keep their source damage available for ignite without hit keywords.
    (build.game === 'poe2' && effectiveSkillTypeSet.has('sustained') &&
      effectiveSkillTypeSet.has('createsgroundeffect') && effectiveSkillTypeSet.has('damageovertime')
      ? ~KeywordFlag.Hit : ~0);
  if (martialArtistOption(build, 'haveMountainsTeachings') && skillDb.flag('HasWayOfTheMountain') &&
      isAttack && !activeDef.minionBase && proxyKwFlags === 0 &&
      (!effectiveSkillTypeSet.has('usedbyproxy') || effectiveSkillTypeSet.has('supportedbyhollowform') ||
       isMartialArtistSkill(activeDef, 'poe2_hollowfocus', 'HollowFocusPlayer') ||
       isMartialArtistSkill(activeDef, 'poe2_hollowresonance', 'HollowResonancePlayer'))) {
    skillDb.addMod({ name: 'Damage', type: 'MORE', value: 15, flags: ModFlag.Attack,
      keywordFlags: 0, source: 'Way of the Mountain' });
  }
  if (build.game === 'poe2') {
    if (activeDef.id === 'poe2_perfectstrike' && activeQuality > 0) {
      // PerfectStrikePlayer.altQualityStats is applied alongside its primary
      // quality stat in PoB 2: 2% more Attack Speed per quality.
      skillDb.addMod({ name: 'Speed', type: 'MORE', value: 2 * activeQuality,
        flags: ModFlag.Attack, keywordFlags: 0, source: 'Perfect Strike quality' });
    }
    if (!effectiveSkillTypeSet.has('thorns')) {
      // The compact data cannot represent upstream's Thorns mod flag. Its
      // Scavenged Plating flat damage belongs exclusively to reflected Thorns.
      for (const name of ['PhysicalMin', 'PhysicalMax'] as const) {
        const thornsFlat = skillDb.calcStat(name, flags, kwFlags).sources.reduce((sum, mod) =>
          sum + (mod.type === 'BASE' && mod.source === 'Aura/Buff: Scavenged Plating' &&
            typeof mod.value === 'number' ? mod.value : 0), 0);
        if (thornsFlat !== 0) skillDb.addMod({ name, type: 'BASE', value: -thornsFlat,
          flags: 0, keywordFlags: 0, source: 'Scavenged Plating Thorns scope' });
      }
    }
    for (const resource of ['Life', 'Mana'] as const) {
      const percent = skillDb.sum('BASE', `Multiplier:${resource}FlaskMaxChargesPercent`);
      if (percent <= 0) continue;
      let consumed = 0;
      for (const slot of ['Flask 1', 'Flask 2'] as const) {
        const id = build.equipped[slot];
        const flask = id ? build.items[id] : undefined;
        if (!flask || !flask.baseName.toLowerCase().includes(`${resource.toLowerCase()} flask`)) continue;
        const lines = [...flask.implicits, ...flask.explicits];
        const headerMax = Number((flask.rawText ?? '').match(/Consumes \d+ of (\d+) Charges on use/i)?.[1] ?? 0);
        const chargeInc = lines.reduce((n, line) => {
          const match = line.match(/^(\d+)% (increased|reduced) (?:Maximum )?Charges$/i);
          return n + (match ? Number(match[1]) * (match[2]!.toLowerCase() === 'reduced' ? -1 : 1) : 0);
        }, 0);
        const maxCharges = headerMax || Math.floor(75 * Math.max(0, 1 + chargeInc / 100));
        consumed += Math.floor(maxCharges * percent / 100);
      }
      skillDb.setMultiplier(`${resource}FlaskChargeConsumed`, consumed);
    }
    // A zero-effect curse is still a curse on the enemy (e.g. Liminal Coil).
    if (skillDb.more('CurseEffect') === 0) {
      const curses = new Set<string>();
      const curseNames = new Set<string>();
      for (const group of build.skills) {
        if (!group.enabled || (group.weaponSets?.length && !group.weaponSets.includes(build.activeWeaponSet))) continue;
        for (const gem of group.gems) {
          if (!gem.enabled) continue;
          const def = getGemById('poe2', gem.gemId);
          // CalcPerform counts populated curse slots, excluding marks and
          // curses whose effect is not implemented upstream (e.g. Repulsion).
          // An implemented curse with zero scaled magnitude still has a slot.
          if (def?.category === 'active' && def.tags.includes('curse') && !def.tags.includes('mark') &&
            (def.compiledMods ?? []).some((mod) => mod.target === 'enemy')) {
            curses.add(def.id);
            curseNames.add(def.name.en);
          }
        }
      }
      skillDb.setMultiplier('CurseOnEnemy', Math.min(curses.size,
        Math.max(1, 1 + skillDb.sum('BASE', ['AdditionalCurse', 'CurseLimit', 'EnemyCurseLimit']))));
      // Preserve the occupied slots above while removing their magnitudes.
      // Aura evaluation and the subsequent curse correction can otherwise
      // leave resistance penalties behind despite 100% less Curse Effect.
      for (const [, mods] of groupEnemyDb.entriesByPrefix('')) {
        for (let i = mods.length - 1; i >= 0; i--) {
          const source = mods[i]!.source;
          if (source.startsWith('PoE2 Curse Scaling (') || [...curseNames].some((name) =>
            source === `Aura/Buff: ${name}` || source.startsWith(`Aura/Buff: ${name} (`))) mods.splice(i, 1);
        }
      }
    }
  }

  // Populate dynamic skill stats & combat multipliers on skillDb for ModTag evaluation
  const noSpaceSkill = activeDef.name.en.replace(/\s+/g, '');
  skillDb.setStat('Life', _defence.life);
  skillDb.setStat('Mana', _defence.mana);
  skillDb.setStat('ManaUnreserved', _defence.manaUnreserved);
  skillDb.setStat('EnergyShield', _defence.energyShield);
  skillDb.setStat('BlockChance', _defence.blockChance);
  skillDb.setStat('FireResistOverCap', _defence.fireResistOvercap);
  skillDb.setStat('FireResistOver75', Math.max(0, _defence.fireResist - 75));
  skillDb.setStat('ColdResistOver75', Math.max(0, _defence.coldResist - 75));
  skillDb.setStat('LightningResistOver75', Math.max(0, _defence.lightningResist - 75));
  if (build.game === 'poe1' && skillDb.max('OvercappedFireResAsFirePenCap')) {
    const penetrationMods = [...skillDb.entriesByPrefix('FirePenetration')]
      .find(([name]) => name === 'FirePenetration')?.[1] ?? [];
    const dynamicPenetration = penetrationMods.some(mod => mod.tags?.some(tag =>
      tag.type === 'PerStat' && tag.stat === 'FireResistOverCap'));
    if (dynamicPenetration) {
      const fallback = penetrationMods.filter(mod => mod.source === "Unique: Enmity's Embrace" &&
        mod.type === 'BASE' && !mod.tags?.length).reduce((sum, mod) => sum + Number(mod.value), 0);
      if (fallback) skillDb.addMod({ name: 'FirePenetration', type: 'BASE', value: -fallback,
        flags: 0, keywordFlags: 0, source: 'Overcapped Resistance Penetration Deduplication' });
    }
  }
  // Sync skill-flagged Accuracy (includes Attack/weapon-specific Accuracy mods & Precision) for PerStat:Accuracy (Undeniable, etc.)
  const skillAccForPerStat = Math.round(skillDb.calcStat('Accuracy', flags, kwFlags).total);
  if (skillAccForPerStat > 0) {
    skillDb.setStat('Accuracy', skillAccForPerStat);
  }
  // Count active Elemental Ailments on Enemy (PoE 2 Harness the Elements, PoE 1 The Taming / The Tempest Rising)
  {
    const pC = skillDb.getEvalContext().conditions;
    const eC = groupEnemyDb.getEvalContext().conditions;
    let eleAilCount = 0;
    let fsiCount = 0;
    for (const [pk, ek, isFsi] of [
      ['EnemyIgnited', 'Ignited', true],
      ['EnemyChilled', 'Chilled', false],
      ['EnemyFrozen', 'Frozen', true],
      ['EnemyShocked', 'Shocked', true],
      ['EnemyElectrified', 'Electrified', false],
      ['EnemyElectrocuted', 'Electrocuted', false],
      ['EnemyScorched', 'Scorched', false],
      ['EnemyBrittle', 'Brittle', false],
      ['EnemySapped', 'Sapped', false],
    ] as const) {
      if (pC[pk] || eC[ek]) {
        eleAilCount++;
        if (isFsi) fsiCount++;
      }
    }
    if (eleAilCount > 0) {
      skillDb.setMultiplier('EnemyElementalAilmentCount', eleAilCount);
      skillDb.setStat('EnemyElementalAilmentCount', eleAilCount);
      if (build.game === 'poe1' && skillDb.flag('EnemyAffectedByEleAilmentCountsAsMoving')) {
        skillDb.setCondition('EnemyMoving', true);
        groupEnemyDb.setCondition('Moving', true);
      }
    }
    if (fsiCount > 0 && skillDb.getEvalContext().multipliers.FreezeShockIgniteOnEnemy === undefined) {
      skillDb.setMultiplier('FreezeShockIgniteOnEnemy', fsiCount);
    }
  }
  // PoE 2 Minion Pact II (`MultiplierThreshold:MinionPresenceCount:1`): auto-detect ONLY sacrificeable active minions
  // (exclude Companion/Rhoa Mount linked with Brutus' Brain or unconfigured companion mounts!)
  if (
    build.game === 'poe2' &&
    (skillDb.getEvalContext().multipliers.MinionPresenceCount ?? 0) <= 0 &&
    build.config.rawInputs?.multiplierMinionPresenceCount === undefined
  ) {
    const hasSacrificeableMinion = build.skills.some((grp) => {
      if (!grp.enabled) return false;
      const hasBrutusBrain = grp.gems.some((gm) => {
        if (!gm.enabled) return false;
        const gd = getGemById('poe2', gm.gemId);
        return Boolean(gd && /brutus'?s?\s*brain/i.test(gd.name.en));
      });
      if (hasBrutusBrain) return false;
      return grp.gems.some((gm) => {
        if (!gm.enabled) return false;
        const gd = getGemById('poe2', gm.gemId);
        if (!gd || gd.category !== 'active') return false;
        const n = gd.name.en.trim().toLowerCase();
        if (n === 'rhoa mount') return false;
        return Boolean(gd.minionBase || gd.tags.some((t) => t.toLowerCase() === 'minion'));
      });
    });
    if (hasSacrificeableMinion) {
      skillDb.setMultiplier('MinionPresenceCount', 1);
    }
  }
  // PoE 2 Twister element conditions (`twisterLightning/Cold/Fire`) & Perfect Timing (`Snipe`)
  if (build.game === 'poe2') {
    if (build.config.rawInputs?.arcLightningInfused && !skillDb.flag('CannotConsumeInfusion')) {
      skillDb.setCondition('ArcLightningInfused', true);
    }
    const whirlwindStages = Number(build.config.rawInputs?.whirlwindStages ?? 0);
    if (Number.isFinite(whirlwindStages) && whirlwindStages > 0) {
      skillDb.setMultiplier('WhirlwindStages', whirlwindStages);
    }
    if (build.config.rawInputs?.twisterLightning) skillDb.setCondition('TwisterLightning', true);
    if (build.config.rawInputs?.twisterCold) skillDb.setCondition('TwisterCold', true);
    if (build.config.rawInputs?.twisterFire) skillDb.setCondition('TwisterFire', true);
    if (skillDb.sum('BASE', 'PerfectTimingBase', flags, kwFlags) > 0 || activeNameLower === 'snipe') {
      skillDb.setCondition('PerfectTiming', true);
    }
    const isActiveShapeshiftSkill =
      effectiveSkillTypeSet.has('bear') ||
      effectiveSkillTypeSet.has('wolf') ||
      effectiveSkillTypeSet.has('wyvern') ||
      effectiveSkillTypeSet.has('shapeshift') ||
      activeNameLower === 'maul' ||
      activeNameLower === 'rampage' ||
      activeNameLower === 'pounce' ||
      activeNameLower === 'shred' ||
      activeNameLower === 'rend' ||
      activeNameLower === 'lunar assault' ||
      activeNameLower === 'furious slam' ||
      activeNameLower === 'walking calamity' ||
      activeNameLower === 'wing blast' ||
      activeNameLower === 'demon form';
    if (build.config.rawInputs?.conditionShapeshiftToHuman && !isActiveShapeshiftSkill) {
      skillDb.setCondition('Shapeshifted', false);
    } else if (build.config.rawInputs?.conditionShapeshiftToAnimal) {
      skillDb.setCondition('Shapeshifted', true);
    }
    if (
      (effectiveSkillTypeSet.has('grenade') ||
        activeDef.tags.some((t) => t.toLowerCase() === 'grenade')) &&
      skillDb.getEvalContext().multipliers.DifferentGrenadeFired === undefined
    ) {
      skillDb.setMultiplier('DifferentGrenadeFired', 1);
    }
    // PoE 2 Berserk scales Rage Effect (`Berserk` gem grants +50..69% Rage Effect -> e.g. 52 Rage -> 90% MORE!).
    // Guard against double-counting when evaluateAurasAndWatchersEye / evaluatePersistentBuffAndStanceSkills already applied Berserk.
    const berserkGroup = build.skills.find(
      (g) =>
        g.enabled &&
        (!g.weaponSets || g.weaponSets.length === 0 || g.weaponSets.includes(build.activeWeaponSet)) &&
        g.gems.some((gm) => gm.enabled && getGemById('poe2', gm.gemId)?.id === 'poe2_berserk'),
    );
    const berserkGem = berserkGroup?.gems.find(
      (gm) => gm.enabled && getGemById('poe2', gm.gemId)?.id === 'poe2_berserk',
    );
    if (berserkGem && (skillDb.getEvalContext().multipliers.Rage ?? 0) > 0) {
      let extraSupportLv = 0;
      const otherNonUhtredSups = berserkGroup!.gems.filter((sup) => {
        if (!sup.enabled || sup === berserkGem) return false;
        const sd = getGemById('poe2', sup.gemId);
        if (!sd || sd.category !== 'support') return false;
        const sn = sd.name.en.trim().toLowerCase();
        return sn !== "uhtred's exodus" && sn !== "uhtred's omen" && sn !== "uhtred's augury";
      }).length;
      for (const sup of berserkGroup!.gems) {
        if (!sup.enabled || sup === berserkGem) continue;
        const sd = getGemById('poe2', sup.gemId);
        if (!sd) continue;
        const sn = sd.name.en.trim().toLowerCase();
        if (sn === "uhtred's exodus" && otherNonUhtredSups === 0) extraSupportLv += 3;
        else if (sn === "uhtred's omen" && otherNonUhtredSups <= 1) extraSupportLv += 2;
        else if (sn === "uhtred's augury" && otherNonUhtredSups <= 2) extraSupportLv += 1;
      }
      const bLv = Math.min(40, Math.max(1, berserkGem.level + extraSupportLv));
      const bQual = Math.max(0, (berserkGem.quality ?? 0) + Math.floor(skillDb.sum('BASE', 'GemQuality:all') + 1e-9));
      const bDef = getGemById('poe2', berserkGem.gemId)!;
      const bCmods = resolveGemLevelEntry(bDef, bLv)?.compiledMods ?? bDef.compiledMods ?? [];
      const rawBerserkRageEff =
        (bCmods.find((m) => m.name === 'RageEffect' && typeof m.value === 'number')?.value as number | undefined) ??
        (bLv <= 30 ? 39 + bLv : 69 + Math.floor((bLv - 30) / 2));
      const desiredBerserkEff = rawBerserkRageEff + Math.floor(bQual * 0.5);
      const alreadyAppliedBerserkEff = skillDb
        .calcStat('RageEffect')
        .sources.filter((s) => s.type === 'INC' && typeof s.value === 'number' && /\bberserk\b/i.test(s.source))
        .reduce((acc, s) => acc + (s.value as number), 0);
      const missingBerserkEff = desiredBerserkEff - alreadyAppliedBerserkEff;
      if (missingBerserkEff > 0) {
        const curRage = skillDb.getEvalContext().multipliers.Rage ?? 0;
        const prevRageMore = skillDb.getEvalContext().multipliers.RageEffect ?? curRage;
        const totalRageEffInc = skillDb.sum('INC', 'RageEffect') + missingBerserkEff;
        const newRageMore = Math.floor(curRage * Math.max(0, 1 + totalRageEffInc / 100) + 1e-9);
        const deltaRageMore = newRageMore - prevRageMore;
        if (deltaRageMore > 0) {
          skillDb.setMultiplier('RageEffect', newRageMore);
          skillDb.setStat('Rage', newRageMore);
          skillDb.addMod({
            name: 'Damage',
            type: 'MORE',
            value: ((100 + newRageMore) / Math.max(1, 100 + prevRageMore) - 1) * 100,
            flags: ModFlag.Attack,
            keywordFlags: 0,
            source: `Berserk (Rage Effect +${missingBerserkEff}%)`,
          });
        }
      }
    }
    // PoE 2 Skill-local Shock Magnitude delta (PoB 2 CalcPerform.lua:3345-3364: max(20 * skillShockEffMult, ShockVal))
    // Note: `EnemyShockMagnitude` from compiled skill cmods (e.g. Fulminating Concoction `50% more`) routes into `groupEnemyDb`
    // because its name starts with `Enemy`, so query both `skillDb` and `groupEnemyDb` without double-counting globalDb.
    // Generic `AilmentMagnitude` applies to Shock (unlike `DamagingAilmentMagnitude`, which is Damaging Ailments only).
    if (build.config.enemyShocked) {
      const shockStatNames = ['ShockEffect', 'EnemyShockEffect', 'EnemyShockMagnitude', 'AilmentMagnitude', 'ShockMagnitude'];
      const enemyShockStatNames = ['EnemyShockMagnitude', 'SelfShockMagnitude', 'ShockMagnitude', 'ShockEffect'];
      const skillShockEffMult =
        Math.max(
          0,
          1 +
            (skillDb.sum('INC', shockStatNames, flags, kwFlags) +
              groupEnemyDb.sum('INC', enemyShockStatNames, flags, kwFlags)) /
              100,
        ) *
        skillDb.more(shockStatNames, flags, kwFlags) *
        groupEnemyDb.more(enemyShockStatNames, flags, kwFlags);
      const shockStacksLocal = Math.max(1, Number(build.config.rawInputs?.ShockStacks ?? 1));
      const baseShockVal = Math.max(build.config.shockValue, Math.floor(20 * skillShockEffMult + 1e-9));
      const skillShockPct = Math.max(
        0,
        Math.min(100, baseShockVal * shockStacksLocal),
      );
      const prevShockPct = groupEnemyDb.getEvalContext().multipliers.ShockEffect ?? 0;
      if (skillShockPct > prevShockPct) {
        groupEnemyDb.addMod({
          name: 'DamageTaken',
          type: 'INC',
          value: skillShockPct - prevShockPct,
          flags: 0,
          keywordFlags: 0,
          source: 'Shock (Skill Magnitude Delta)',
        });
        groupEnemyDb.setMultiplier('ShockEffect', skillShockPct);
        skillDb.setMultiplier('EnemyShockEffect', skillShockPct);
        skillDb.setMultiplier('ShockEffect', skillShockPct / 5);
      }
    }
    // PoE 2 Attrition Persistent Buff: 1% more Hit Damage per 2s EnemyPresenceSeconds vs Rare/Unique, capped by AttritionMaxDamage
    const presenceSecs = Number(build.config.rawInputs?.enemyMultiplierEnemyPresenceSeconds ?? 0);
    const enemyRareOrUnique = Boolean(
      (build.config.enemyIsBoss && build.config.enemyIsBoss !== 'None') ||
        skillDb.getEvalContext().conditions.EnemyRareOrUnique ||
        groupEnemyDb.getEvalContext().conditions.RareOrUnique,
    );
    if (Number.isFinite(presenceSecs) && presenceSecs >= 2 && enemyRareOrUnique) {
      const attGem = build.skills
        .filter(
          (g) =>
            g.enabled &&
            (!g.weaponSets || g.weaponSets.length === 0 || g.weaponSets.includes(build.activeWeaponSet)),
        )
        .flatMap((g) => g.gems)
        .find((gm) => gm.enabled && getGemById('poe2', gm.gemId)?.id === 'poe2_attrition');
      if (attGem) {
        const attDef = getGemById('poe2', attGem.gemId)!;
        const attLv = Math.min(40, Math.max(1, attGem.level));
        const attCmods = resolveGemLevelEntry(attDef, attLv)?.compiledMods ?? attDef.compiledMods ?? [];
        const maxAttr =
          (attCmods.find((m) => m.name === 'Multiplier:AttritionMaxDamage' && typeof m.value === 'number')
            ?.value as number | undefined) ?? 59;
        const attrMore = Math.min(maxAttr, Math.floor(presenceSecs / 2));
        const alreadyHasAttr = skillDb
          .calcStat('Damage', flags, kwFlags)
          .sources.some((s) => s.type === 'MORE' && /attrition/i.test(s.source));
        if (attrMore > 0 && !alreadyHasAttr) {
          skillDb.addMod({
            name: 'Damage',
            type: 'MORE',
            value: attrMore,
            flags: 0,
            keywordFlags: KeywordFlag.Hit,
            source: 'Buff: Attrition',
          });
        }
      }
    }
  }
  // PoE 1 Skill-prefixed Custom Modifiers (`"Ice Shot has 35% more projectile damage with hits"`, etc.)
  if (build.config.customMods.trim()) {
    const baseSkillNameLower = activeNameLower.replace(/^vaal\s+/i, '');
    const matchedSkillCustomLines: string[] = [];
    for (const rawLine of build.config.customMods.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#') || line.startsWith('//') || line.startsWith('--')) continue;
      const mPref = line.match(/^([A-Za-z' ]+?)\s+(?:has|have|deals?|gains?)\s+(.+)$/i);
      if (!mPref) continue;
      const prefLower = mPref[1]!.trim().toLowerCase();
      if (prefLower === activeNameLower || prefLower === baseSkillNameLower) {
        matchedSkillCustomLines.push(mPref[2]!.trim());
      }
    }
    if (matchedSkillCustomLines.length > 0) {
      const parsedSkillCustom = parseModLines(matchedSkillCustomLines, 'Custom Modifiers (Skill)');
      if (parsedSkillCustom.length > 0) {
        skillDb.addMods(parsedSkillCustom);
      }
    }
  }
  // PoE 1 Momentum Support (`MomentumStacks` default 3 -> +60% Attack Speed INC on Shield Charge/attacks)
  if (build.game === 'poe1' && compatibleSupportNames.has('momentum')) {
    skillDb.setMultiplier('MomentumStacks', 3);
    skillDb.setStat('MomentumStacks', 3);
  }
  // Activate the compiled Frostbolt damage modifier for either transfigured nova.
  if (
    build.game === 'poe1' &&
    ((activeNameLower === 'ice nova of frostbolts' && build.config.rawInputs?.iceNovaCastOnFrostbolt) ||
      (activeNameLower === 'vortex of projection' && build.config.rawInputs?.vortexCastOnFrostbolt))
  ) {
    skillDb.setCondition('CastOnFrostbolt', true);
    const hasCompiledFrostboltDamage = skillDb.entriesByPrefix('Damage').some(([name, mods]) =>
      name === 'Damage' && mods.some((mod) => mod.type === 'MORE' &&
        mod.tags?.some((tag) => tag.type === 'Condition' && tag.var === 'CastOnFrostbolt')));
    if (!hasCompiledFrostboltDamage) skillDb.addMod({
      name: 'Damage',
      type: 'MORE',
      value: 50,
      flags: 0,
      keywordFlags: 0,
      source: `${activeDef.name.en} (Cast on Frostbolt)`,
    });
  }
  // PoE 1 Delirium % enemy damage reduction (`deliriousPercentage="100Percent"` -> -80% MORE DamageTaken)
  if (build.game === 'poe1' && build.config.rawInputs?.deliriousPercentage) {
    const rawDelirium = String(build.config.rawInputs.deliriousPercentage);
    const mDel = rawDelirium.match(/(\d+)/);
    const delPct = mDel ? Math.min(100, Math.max(0, Number(mDel[1]))) : 0;
    if (delPct > 0) {
      groupEnemyDb.addMod({
        name: 'DamageTaken',
        type: 'MORE',
        value: -Math.round(delPct * 0.8),
        flags: 0,
        keywordFlags: 0,
        source: `Delirious (${delPct}%)`,
      });
    }
  }
  // Intimidate is a non-stacking enemy debuff, supplied by Rage mastery or
  // on-hit modifiers such as Awakened Melee Physical Damage level 5+.
  if (
    build.game === 'poe1' &&
    (((skillDb.flag('EnemyIntimidatedWhileRage') || groupEnemyDb.flag('IntimidatedWhileRage')) &&
      (skillDb.getEvalContext().multipliers.Rage ?? 0) > 0) ||
      skillDb.sum('BASE', isAttack ? 'IntimidateOnHitChance' : ['IntimidateOnHitChance', 'ChanceToIntimidateOnHit'], flags, kwFlags) > 0 ||
      skillDb.flag('IntimidateOnHit', flags, kwFlags)) &&
    !build.config.enemyIntimidated &&
    !groupEnemyDb.getEvalContext().conditions.Intimidated
  ) {
    groupEnemyDb.addMod({
      name: 'DamageTaken',
      type: 'INC',
      value: 10,
      flags: ModFlag.Attack,
      keywordFlags: 0,
      source: 'Intimidated',
    });
    groupEnemyDb.setCondition('Intimidated', true);
  }
  // PoE 1 Oscillating Sceptre / Keystone Elemental Overload (NoCritExtraDamage before crit calc; +40% MORE gated on CritInPast8Sec at line 10410)
  if (
    build.game === 'poe1' &&
    skillDb.flag('ElementalOverload', flags, kwFlags) &&
    !skillDb.flag('NeverCrit', flags, kwFlags)
  ) {
    if (!skillDb.flag('NoCritExtraDamage')) {
      skillDb.addMod({
        name: 'NoCritExtraDamage',
        type: 'FLAG',
        value: true,
        flags: 0,
        keywordFlags: 0,
        source: 'Elemental Overload',
      });
    }
  }
  if (build.game === 'poe1') {
    const shrineEffect = Math.max(0, 1 + skillDb.sum('INC', 'ShrineBuffEffect') / 100);
    if (skillDb.flag('LesserBrutalShrine')) skillDb.addMod({ name: 'Damage', type: 'INC',
      value: Math.floor(20 * shrineEffect), flags: 0, keywordFlags: 0, source: 'Lesser Brutal Shrine' });
    if (skillDb.flag('GreaterShockingShrine')) skillDb.addMod({ name: 'PhysicalDamageGainAsLightning',
      type: 'BASE', value: Math.floor(30 * shrineEffect), flags: 0, keywordFlags: 0,
      source: 'Greater Shocking Shrine' });
  }
  // PoE 1 Eye of Winter DistanceRamp (`act_int.lua:5520`: up to 200% MORE Damage at 60 * ProjectileSpeedMod distance; default 40)
  if (build.game === 'poe1' && activeNameLower.startsWith('eye of winter')) {
    const eyeRamp = skillDb.sum('BASE', 'EyeOfWinterRamp', flags, kwFlags) || 200;
    const rawDist = Number(build.config.rawInputs?.projectileDistance ?? 40);
    const effDist = Number.isFinite(rawDist) && rawDist >= 0 ? rawDist : 40;
    const projSpdMod =
      Math.max(0.1, 1 + skillDb.sum('INC', 'ProjectileSpeed', flags, kwFlags) / 100) *
      skillDb.more('ProjectileSpeed', flags, kwFlags);
    const rampPct = Math.min(1, Math.max(0, effDist / (60 * projSpdMod))) * eyeRamp;
    if (rampPct > 0) {
      skillDb.addMod({
        name: 'Damage',
        type: 'MORE',
        value: rampPct,
        flags: 0,
        keywordFlags: 0,
        source: 'Skill: Eye of Winter (Distance Ramp)',
      });
    }
  }
  // PoE 1 Shroud of the Lightless / Gaze Abyss Eye Jewel count multipliers
  if (build.game === 'poe1') {
    const equippedItemIds = new Set<string>(Object.values(build.equipped).filter(Boolean) as string[]);
    for (const sockId of Object.values(build.tree.socketedJewels ?? {})) {
      if (sockId) equippedItemIds.add(sockId);
    }
    let abyssCount = 0;
    let murderousCount = 0;
    let searchingCount = 0;
    let hypnoticCount = 0;
    let ghastlyCount = 0;
    for (const [itemId, item] of Object.entries(build.items)) {
      if (equippedItemIds.size > 0 && !equippedItemIds.has(itemId)) continue;
      const bn = item.baseName.toLowerCase();
      if (/\bmurderous\s+eye\s+jewel\b/.test(bn)) {
        abyssCount++;
        murderousCount++;
      } else if (/\bsearching\s+eye\s+jewel\b/.test(bn)) {
        abyssCount++;
        searchingCount++;
      } else if (/\bhypnotic\s+eye\s+jewel\b/.test(bn)) {
        abyssCount++;
        hypnoticCount++;
      } else if (/\bghastly\s+eye\s+jewel\b/.test(bn)) {
        abyssCount++;
        ghastlyCount++;
      }
    }
    const mults = skillDb.getEvalContext().multipliers;
    if (abyssCount > 0 && mults.AbyssJewel === undefined) {
      skillDb.setMultiplier('AbyssJewel', abyssCount);
    }
    if (murderousCount > 0 && mults.MurderousEyeJewel === undefined) {
      skillDb.setMultiplier('MurderousEyeJewel', murderousCount);
    }
    if (searchingCount > 0 && mults.SearchingEyeJewel === undefined) {
      skillDb.setMultiplier('SearchingEyeJewel', searchingCount);
    }
    if (hypnoticCount > 0 && mults.HypnoticEyeJewel === undefined) {
      skillDb.setMultiplier('HypnoticEyeJewel', hypnoticCount);
    }
    if (ghastlyCount > 0 && mults.GhastlyEyeJewel === undefined) {
      skillDb.setMultiplier('GhastlyEyeJewel', ghastlyCount);
    }
    // PoE 1 Champion Master of Metal: populate EnemyImpaleStacks before base hit damage evaluation
    if (isAttack && mults.EnemyImpaleStacks === undefined) {
      const earlyImpaleChance = skillDb.sum('BASE', 'ImpaleChance', flags, kwFlags);
      if (earlyImpaleChance > 0) {
        const earlyMaxImpale = 5 + skillDb.sum('BASE', 'ImpaleStacksMax', flags, kwFlags);
        skillDb.setMultiplier('EnemyImpaleStacks', earlyMaxImpale);
      }
    }
    // PoE 1 Unnerve on Hit: 10% increased Spell Damage Taken when enemy is not already Unnerved
    if (
      !isAttack &&
      skillDb.sum('BASE', 'UnnerveOnHitChance', flags, kwFlags) > 0 &&
      !groupEnemyDb.getEvalContext().conditions.Unnerved &&
      !skillDb.getEvalContext().conditions.EnemyUnnerved
    ) {
      groupEnemyDb.setCondition('Unnerved', true);
      skillDb.setCondition('EnemyUnnerved', true);
      groupEnemyDb.addMod({
        name: 'SpellDamageTaken',
        type: 'INC',
        value: 10,
        flags: 0,
        keywordFlags: 0,
        source: 'Unnerved (On Hit)',
      });
    }
  }
  // PoE 1 Sap of the Seasons `ManaBurn` multiplier
  if (build.game === 'poe1' && (skillDb.getEvalContext().multipliers.ManaBurn === undefined || (isAttack && build.config.rawInputs?.multiplierManaBurnStacks !== undefined))) {
    const rawManaBurn = Number(
      (isAttack ? build.config.rawInputs?.multiplierManaBurnStacks : undefined) ??
      build.config.rawInputs?.multiplierManaBurn ??
        build.config.rawInputs?.multiplierManaBurnStacks ??
        build.config.rawInputs?.manaBurnStacks ??
        build.config.rawInputs?.tinctureManaBurn ??
        0,
    );
    if (Number.isFinite(rawManaBurn) && rawManaBurn > 0) {
      skillDb.setMultiplier('ManaBurn', rawManaBurn);
    }
  }
  if (activePowerCharges > 0) {
    skillDb.setCondition('UsePowerCharges', true);
    skillDb.setMultiplier('PowerCharge', activePowerCharges);
    skillDb.setStat('PowerCharges', activePowerCharges);
    // Upstream PoB 2 CalcPerform.lua:939-941: RemovablePowerCharges += ExtraConsumablePowerCharges (e.g. One with the Storm)
    const extraConsumablePower =
      build.game === 'poe2'
        ? Math.max(
            0,
            skillDb.sum('BASE', 'Multiplier:ExtraConsumablePowerCharges', flags, kwFlags),
          )
        : 0;
    skillDb.setMultiplier('RemovablePowerCharge', activePowerCharges + extraConsumablePower);
    if (build.game === 'poe2') {
      const hasChargeRegulation = build.skills.some(
        (g) =>
          g.enabled &&
          g.gems.some((gm) => {
            if (!gm.enabled) return false;
            const gd = getGemById('poe2', gm.gemId);
            return Boolean(gd && gd.name.en.trim().toLowerCase() === 'charge regulation');
          }),
      );
      const hasPowerChargeConsumer =
        activeNameLower === 'flicker strike' ||
        activeNameLower === 'falling thunder' ||
        activeNameLower === 'charged staff' ||
        hasChargeRegulation ||
        build.skills.some(
          (g) =>
            g.enabled &&
            g.gems.some((gm) => {
              if (!gm.enabled) return false;
              const gd = getGemById('poe2', gm.gemId);
              if (!gd || gd.category !== 'active') return false;
              const gn = gd.name.en.trim().toLowerCase();
              return gn === 'charged staff' || gn === 'falling thunder' || gn === 'flicker strike';
            }),
        );
      if (
        hasPowerChargeConsumer &&
        (build.config.rawInputs?.conditionConsumedPowerChargeRecently ||
          activeNameLower === 'flicker strike' ||
          (hasChargeRegulation && build.config.rawInputs?.conditionConsumedPowerChargeRecently !== false))
      ) {
        skillDb.setCondition('ConsumedPowerChargeRecently', true);
      }
      if (
        hasPowerChargeConsumer &&
        (build.config.rawInputs?.conditionGainedPowerChargeRecently ||
          activeNameLower === 'flicker strike')
      ) {
        skillDb.setCondition('GainedPowerChargeRecently', true);
      }
    }
  }
  const effFrenzyCharges = skillDb.getEvalContext().multipliers.FrenzyCharge ?? (build.config.useFrenzyCharges ? build.config.frenzyCharges : 0);
  if (effFrenzyCharges > 0) {
    skillDb.setMultiplier('FrenzyCharge', effFrenzyCharges);
    skillDb.setStat('FrenzyCharges', effFrenzyCharges);
    skillDb.setMultiplier('RemovableFrenzyCharge', effFrenzyCharges);
  }
  const effEnduranceCharges = skillDb.getEvalContext().multipliers.EnduranceCharge ?? (build.config.useEnduranceCharges ? build.config.enduranceCharges : 0);
  if (effEnduranceCharges > 0) {
    skillDb.setMultiplier('EnduranceCharge', effEnduranceCharges);
    skillDb.setStat('EnduranceCharges', effEnduranceCharges);
    skillDb.setMultiplier('RemovableEnduranceCharge', effEnduranceCharges);
  }
  if (
    (build.config.enemyChilled || skillDb.getEvalContext().conditions.EnemyChilled) &&
    skillDb.getEvalContext().multipliers.EnemyChillEffect === undefined
  ) {
    skillDb.setMultiplier('EnemyChillEffect', 10);
  }
  const arcQualChains =
    build.game === 'poe1' &&
    activeNameLower === 'arc' &&
    !(activeDef.qualityCompiledMods && activeDef.qualityCompiledMods.length > 0)
      ? Math.trunc(Math.max(0, activeQuality) * 0.05)
      : 0;
  const rawExtraProj = Math.max(
    0,
    skillDb.sum('BASE', 'ProjectileCount', flags, kwFlags) +
      skillDb.sum('BASE', `ProjectileCount:${activeNameLower}`, flags, kwFlags),
  );
  const addProjAsChains = skillDb.flag('AdditionalProjectilesAddChainsInstead', flags, kwFlags);
  // PoE 1 3.28+ Pact Uptime (CalcOffence.lua:2923-2985: Pact of Beidat / Ghorr / K'Tash / Lycia)
  let pactBeidatExtraChains = 0;
  if (build.game === 'poe1' && !isAttack) {
    let activePactGem: { gem: GemInstance; def: GemDefinition } | undefined;
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = getGemById('poe1', gm.gemId);
        if (
          gd &&
          (gd.id === 'poe1_pactofbeidat' ||
            gd.id === 'poe1_pactofghorr' ||
            gd.id === 'poe1_pactofktash' ||
            gd.id === 'poe1_pactoflycia')
        ) {
          activePactGem = { gem: gm, def: gd };
          break;
        }
      }
      if (activePactGem) break;
    }
    if (activePactGem) {
      const { gem: pactGem, def: pactDef } = activePactGem;
      const spellSpdMult =
        Math.max(0.05, 1 + skillDb.sum('INC', 'Speed', ModFlag.Spell, 0) / 100) *
        skillDb.more('Speed', ModFlag.Spell, 0);
      const mainSpdMult =
        Math.max(0.05, 1 + skillDb.sum('INC', 'Speed', flags, kwFlags) / 100) *
        skillDb.more('Speed', flags, kwFlags);
      const mainBaseCastTime = Math.max(0.05, activeDef.castTime ?? 0.75);
      const mainPrelimSpeed = mainSpdMult / mainBaseCastTime;
      const repeats = Math.max(1, 1 + skillDb.sum('BASE', 'RepeatCount', flags, kwFlags));
      const empoweredUseRate = Math.max(0.01, mainPrelimSpeed / repeats);
      const pactCastTime = (pactDef.castTime ?? 0.8) / spellSpdMult;
      const pactCdr =
        Math.max(
          0,
          skillDb.sum('INC', 'CooldownRecovery', 0, 0) +
            (pactDef.id === 'poe1_pactofktash' ? Math.floor(Math.max(0, pactGem.quality) * 0.5) : 0),
        );
      const pactCd = (pactDef.cooldown ?? (pactDef.id === 'poe1_pactofktash' ? 6 : 4)) / (1 + pactCdr / 100);
      const pactCount =
        pactDef.id === 'poe1_pactofbeidat'
          ? 6 + Math.floor(Math.max(0, pactGem.quality) * 0.1)
          : pactDef.id === 'poe1_pactofktash'
            ? 1
            : 3;
      const storedUses = 1;
      const uptime = Math.min(1, Math.max(0, ((pactCount / empoweredUseRate) / (pactCd + pactCastTime)) * storedUses));
      const pactMode = String(build.config.rawInputs?.pactMode ?? 'AVERAGE').toUpperCase();
      const effectMult = pactMode === 'MAX' ? 1 : uptime;
      if (pactDef.id === 'poe1_pactofbeidat' && activeNameLower.startsWith('arc')) {
        const sharedEffect = skillDb.calcStat('BeidatPactEffect');
        pactBeidatExtraChains = 4 * (sharedEffect.sources.length ? sharedEffect.base : effectMult);
      }
      if (pactDef.id === 'poe1_pactofghorr') {
        const fleshrendStacks = Number(build.config.rawInputs?.fleshrendStacks ?? 0);
        if (Number.isFinite(fleshrendStacks) && fleshrendStacks > 0) {
          groupEnemyDb.addMod({
            name: 'DamageTakenOverTime',
            type: 'INC',
            value: fleshrendStacks * 25,
            flags: 0,
            keywordFlags: 0,
            source: `Pact of Ghorr (${fleshrendStacks} Fleshrend)`,
          });
        }
      }
    }
  }
  const rawChainBase =
    skillDb.sum('BASE', 'ChainCountMax', flags, kwFlags) +
    arcQualChains +
    pactBeidatExtraChains +
    (addProjAsChains && !skillDb.flag('SingleProjectile', flags, kwFlags)
      ? Math.floor(rawExtraProj * skillDb.more('ProjectileCount', flags, kwFlags))
      : 0);
  const chainMax = Math.max(
    0,
    Math.floor(rawChainBase * skillDb.more('ChainCountMax', flags, kwFlags)),
  );
  const skillChainsUsed = Math.max(
    0,
    Math.min(
      chainMax,
      Number(build.config.rawInputs?.skillChainCount ?? skillDb.sum('BASE', 'ChainCount', flags, kwFlags)),
    ),
  );
  const chainRemaining = Math.max(0, chainMax - skillChainsUsed);
  if (build.game === 'poe1') {
    skillDb.setStat('Chain', skillChainsUsed);
    skillDb.setMultiplier('Chain', skillChainsUsed);
  }
  skillDb.setStat('ChainMax', chainMax);
  skillDb.setMultiplier('ChainMax', chainMax);
  skillDb.setStat('ChainRemaining', chainRemaining);
  skillDb.setMultiplier('ChainRemaining', chainRemaining);
  if (build.game === 'poe2' && activeDef.id === 'poe2_arc' && skillDb.flag('GemlingQuality')) {
    skillDb.addMod({ name: 'Damage', type: 'MORE', value: Math.trunc(Math.max(0, activeQuality) * 0.15),
      flags: ModFlag.Projectile, keywordFlags: 0, source: 'Arc alternate quality',
      tags: [{ type: 'Multiplier', var: 'ChainRemaining' }] });
  }
  const projCount =
    addProjAsChains || skillDb.flag('NoAdditionalProjectiles', flags, kwFlags) ||
    skillDb.flag('SingleProjectile', flags, kwFlags)
      ? 1
      : Math.max(1, Math.floor((1 + rawExtraProj) * skillDb.more('ProjectileCount', flags, kwFlags)));
  skillDb.setStat('ProjectileCount', projCount);
  skillDb.setMultiplier('ProjectileCount', projCount);

  // Kinetic Fusillade Part 1 sequential projectile MORE damage (must apply BEFORE Step E hit damage!)
  if (
    (activeNameLower === 'kinetic fusillade' || activeNameLower === 'kinetic fusillade of detonation') &&
    (resolvedPartStats?.partIndex ?? 1) === 1
  ) {
    const rawMorePerProj =
      typeof activeSkillData?.damagePerProjectile === 'number' ? activeSkillData.damagePerProjectile : 0;
    // PoB1 `act_int.lua:11220`: Kinetic Fusillade scales base `3..9%` by gem level (`floor(3 + (lv-1)*0.25 + 0.5)`) + `0.2%` per 1% quality
    const morePerProj =
      activeNameLower === 'kinetic fusillade'
        ? Math.floor(3 + Math.max(0, Math.min(40, activeLevel) - 1) * 0.25 + 0.5) +
          Math.trunc(Math.max(0, activeQuality) * 0.2)
        : rawMorePerProj;
    if (morePerProj !== 0 && projCount > 1) {
      skillDb.addMod({
        name: 'Damage',
        type: 'MORE',
        value: (morePerProj * (projCount - 1)) / 2,
        flags: 0,
        keywordFlags: 0,
        source: `Skill: ${activeDef.name.en}`,
      });
    }
  }

  // Sync skill-injected `Multiplier:*` BASE mods and `Condition:*` FLAG mods into skillDb's eval context
  // (e.g. Blade Vortex `Multiplier:BladeVortexBlade`, `Condition:HaveBladeVortex`, brand/stage part multipliers)
  for (const [mKey] of skillDb.entriesByPrefix('Multiplier:')) {
    const varName = mKey.slice('Multiplier:'.length);
    if (!varName || varName.endsWith('MaxStages')) continue;
    const mVal = skillDb.sum('BASE', mKey, flags, kwFlags);
    if (mVal !== 0) {
      skillDb.setMultiplier(varName, mVal);
    }
  }
  for (const [cKey] of skillDb.entriesByPrefix('Condition:')) {
    const condName = cKey.slice('Condition:'.length);
    if (!condName) continue;
    if (skillDb.flag(cKey, flags, kwFlags)) {
      skillDb.setCondition(condName, true);
    }
  }

  const linkedSnipe = build.game === 'poe1' && activeDef.id !== 'poe1_snipe'
    ? activeCandidates.find((candidate) => candidate.def.id === 'poe1_snipe') : undefined;
  let linkedSnipeStages = 0;
  if (linkedSnipe) {
    const bonuses = resolveGemBonuses(linkedSnipe.def, baseBuses.playerDb, socketedRules);
    const quality = linkedSnipe.inst.quality + bonuses.qualityBonus +
      consumeMatchingSocketBonus(linkedSnipe.def, linkedSnipe.inst.instanceId).qualBonus;
    const level = linkedSnipe.inst.level + bonuses.levelBonus;
    const maxStages = 6 + Math.floor(quality * 0.05);
    linkedSnipeStages = Math.max(1, Math.min(maxStages, Number(build.config.rawInputs?.configSnipeStages ?? maxStages)));
    const mods = resolveGemLevelEntry(linkedSnipe.def, level)?.compiledMods ?? linkedSnipe.def.compiledMods ?? [];
    const value = (name: string) => Number(mods.find((mod) => mod.name === name)?.value ?? 0);
    for (const [perStage, damageFlags] of [[value('snipeHitMulti'), ModFlag.Hit], [value('snipeAilmentMulti'), ModFlag.Ailment]]) {
      skillDb.addMod({ name: 'Damage', type: 'MORE', value: perStage! * linkedSnipeStages,
        flags: damageFlags!, keywordFlags: 0, source: 'Snipe' });
    }
    skillDb.addMod({ name: 'Damage', type: 'MORE', value: -40, flags: ModFlag.Hit,
      keywordFlags: 0, source: 'Channelled Snipe Support' });
  }
  // PoE 1 Snipe Support (`snipeHitMulti` / `snipeAilmentMulti` * Snipe stages, default 6 max stages)
  if (build.game === 'poe1' && skillDb.flag('TriggeredBySnipe', flags, kwFlags)) {
    const snipeStages = Math.max(
      1,
      Math.round(
        Number(
          build.config.rawInputs?.configSnipeStages ??
            build.config.rawInputs?.snipeStages ??
            skillDb.getEvalContext().multipliers.SnipeStage ??
            6,
        ),
      ),
    );
    const snipeHit = skillDb.sum('BASE', 'snipeHitMulti', flags, kwFlags);
    const snipeAil = skillDb.sum('BASE', 'snipeAilmentMulti', flags, kwFlags);
    if (snipeHit > 0) {
      skillDb.addMod({
        name: 'Damage',
        type: 'MORE',
        value: snipeHit * snipeStages,
        flags: ModFlag.Hit,
        keywordFlags: 0,
        source: `Snipe (${snipeStages} stages)`,
      });
    }
    if (snipeAil > 0) {
      skillDb.addMod({
        name: 'Damage',
        type: 'MORE',
        value: snipeAil * snipeStages,
        flags: ModFlag.Ailment,
        keywordFlags: 0,
        source: `Snipe (${snipeStages} stages)`,
      });
    }
  }

  if (build.game === 'poe1') {
    // Configured mana expenditure is additive with expenditure from guard skills.
    const spentContext = skillDb.getEvalContext();
    const configuredManaSpent = spentContext.stats.ManaSpentRecently ?? 0;
    if (configuredManaSpent > 0) {
      skillDb.setMultiplier('ManaSpentRecently', configuredManaSpent +
        (spentContext.multipliers.ManaSpentRecently ?? 0));
    }
  }

  if (build.game === 'poe1' && effectiveSkillTypeSet.has('brand') &&
      skillDb.getEvalContext().multipliers.BrandsAttachedToEnemy === undefined) {
    const attached = Math.max(1, skillDb.sum('BASE', 'BrandsAttachedLimit', flags, kwFlags));
    skillDb.setMultiplier('BrandsAttachedToEnemy', attached);
    groupEnemyDb.setMultiplier('BrandsAttachedToEnemy', attached);
  }

  if (build.game === 'poe1') {
    // Bonechill includes generic non-damaging ailment effect as well as chill effect.
    const genericChillEffect = skillDb.sum('INC', 'NonDamagingAilmentEffect');
    const configuredChill = Number(build.config.rawInputs?.conditionEnemyChilledEffect ?? 0) ||
      (!isAttack && (build.config.enemyChilled || build.config.rawInputs?.conditionEnemyChilled === true) ? 30 : 0);
    if (genericChillEffect !== 0 || configuredChill > 0) {
      for (const [, mods] of groupEnemyDb.entriesByPrefix('ColdDamageTaken')) {
        for (let index = 0; index < mods.length; index++) {
          const mod = mods[index]!;
          if (mod.source === 'Support: Bonechill' && mod.type === 'INC' && typeof mod.value === 'number') {
            mods[index] = { ...mod, value: Math.min(30, Math.max(configuredChill, mod.value + Math.floor(genericChillEffect / 10))) };
          }
        }
      }
    }
  }

  if (build.game === 'poe1' && build.config.enemyShocked) {
    const shockCap = 50 + Math.max(0, skillDb.sum('BASE', ['ShockMax', 'MaximumShock', 'ShockMaxEffect']));
    const currentShock = skillDb.getEvalContext().multipliers.EnemyShockEffect ?? 0;
    const configuredShock = build.config.shockValue;
    const skillShock = Math.min(shockCap, Math.max(currentShock, configuredShock));
    if (skillShock > currentShock) {
      groupEnemyDb.addMod({ name: 'DamageTaken', type: 'INC', value: skillShock - currentShock,
        flags: 0, keywordFlags: 0, source: 'Skill maximum shock effect' });
      skillDb.setMultiplier('EnemyShockEffect', skillShock);
      skillDb.setMultiplier('ShockEffect', skillShock / 5);
    }
  }

  if (build.game === 'poe1') {
    for (const slot of ['Weapon 1', 'Weapon 2'] as const) {
      const item = build.items[build.equipped[slot] ?? ''];
      const unlinked = item?.sockets?.trim().split(/\s+/).filter(group => /^[RGBWA]$/i.test(group)).length ?? 0;
      skillDb.setMultiplier(`UnlinkedSocketIn${slot}`, unlinked);
    }
  }

  // Stage multipliers for Channelling & Brand stage skills (CalcPerform.lua:2375-2392)
  const xmlExplicitStages = chosenActiveInst?.stageCount ?? mainGroup.stageCount;
  const blightBaseMaxStages = Math.round(skillDb.sum('BASE', 'BlightBaseMaxStages', flags, kwFlags));
  const isBlightVariant =
    activeNameLower === 'blight' ||
    activeNameLower === 'blight of contagion' ||
    activeNameLower === 'blight of atrophy';
  let declaredMaxStages = Math.round(
    skillDb.sum('BASE', build.game === 'poe1'
      ? [...skillDb.entriesByPrefix('Multiplier:')].find(([key]) => key.toLowerCase() === `multiplier:${noSpaceSkill}maxstages`.toLowerCase())?.[0] ?? `Multiplier:${noSpaceSkill}MaxStages`
      : `Multiplier:${noSpaceSkill}MaxStages`) ||
      (activeNameLower === 'scorching ray' || activeNameLower === 'scorching ray of immolation' ? 8 : 0) ||
      (activeNameLower === 'vaal flameblast' ? 15 : 0) ||
      (activeNameLower === 'bonestorm' ? 20 : 0),
  );
  if (isBlightVariant && (resolvedPartStats?.partIndex ?? 1) === 2) {
    const baseDur =
      typeof activeSkillData?.duration === 'number' && activeSkillData.duration > 0
        ? activeSkillData.duration
        : 2.5;
    const estCastRate =
      (1 / (activeDef.castTime ?? 0.25)) *
      Math.max(0.05, 1 + skillDb.sum('INC', 'Speed', flags, kwFlags) / 100) *
      skillDb.more('Speed', flags, kwFlags);
    const estDur =
      baseDur *
      Math.max(0.1, 1 + skillDb.sum('INC', 'Duration', flags, kwFlags) / 100) *
      skillDb.more('Duration', flags, kwFlags);
    const maxCap = blightBaseMaxStages > 0 ? blightBaseMaxStages : activeNameLower === 'blight' ? 20 : 6;
    const sustAfterFirst = Math.max(0, Math.min(Math.floor(estCastRate * estDur) - 1, maxCap - 1));
    declaredMaxStages = sustAfterFirst + 1;
    const lcOfSkill = noSpaceSkill.replace(/Of/g, 'of');
    skillDb.setMultiplier(`${noSpaceSkill}Stage`, declaredMaxStages);
    skillDb.setMultiplier(`${noSpaceSkill}StageAfterFirst`, sustAfterFirst);
    skillDb.setMultiplier(`${lcOfSkill}Stage`, declaredMaxStages);
    skillDb.setMultiplier(`${lcOfSkill}StageAfterFirst`, sustAfterFirst);
  } else if (declaredMaxStages > 0 || isBlightVariant) {
    const effMaxCap =
      declaredMaxStages > 0
        ? declaredMaxStages
        : blightBaseMaxStages > 0
          ? blightBaseMaxStages
          : activeNameLower === 'blight'
            ? 20
            : 6;
    let effStages =
      xmlExplicitStages !== undefined
        ? Math.max(1, Math.min(effMaxCap, xmlExplicitStages))
        : build.game === 'poe2' && (activeNameLower === 'supercharged slam' || activeNameLower === 'flameblast')
          ? 1
          : effMaxCap;
    if (activeNameLower === 'penance brand of dissipation' && xmlExplicitStages === undefined) {
      effStages = Math.min(20, effMaxCap);
    }
    const afterFirst = Math.max(0, effStages - 1);
    const lcOfSkill = noSpaceSkill.replace(/Of/g, 'of');
    skillDb.setMultiplier(`${noSpaceSkill}Stage`, effStages);
    skillDb.setMultiplier(`${noSpaceSkill}StageAfterFirst`, afterFirst);
    skillDb.setMultiplier(`${lcOfSkill}Stage`, effStages);
    skillDb.setMultiplier(`${lcOfSkill}StageAfterFirst`, afterFirst);
  }
  // Bane / Bane of Condemnation: `Multiplier:CurseApplied` = count of enabled linked Curse gems
  if (build.game === 'poe1' && (activeNameLower === 'bane' || activeNameLower === 'bane of condemnation')) {
    let linkedCurses = 0;
    for (const gm of mainGroup.gems) {
      if (!gm.enabled || gm === chosenActiveInst) continue;
      const gd = getGemById('poe1', gm.gemId);
      if (gd && gd.tags.some((t) => t.toLowerCase() === 'curse' || t.toLowerCase() === 'hex')) {
        linkedCurses++;
      }
    }
    if (linkedCurses > 0) {
      skillDb.setMultiplier('CurseApplied', linkedCurses);
    }
  }
  // Elemental Hit: 10% more Damage per Elemental Ailment on Enemy (only when not already provided by compiledMods)
  if (build.game === 'poe1' && activeNameLower.startsWith('elemental hit')) {
    const conds = skillDb.getEvalContext().conditions;
    const eConds = groupEnemyDb.getEvalContext().conditions;
    let eleAilments = 0;
    for (const [pKey, eKey] of [
      ['EnemyIgnited', 'Ignited'],
      ['EnemyChilled', 'Chilled'],
      ['EnemyFrozen', 'Frozen'],
      ['EnemyShocked', 'Shocked'],
      ['EnemyScorched', 'Scorched'],
      ['EnemyBrittle', 'Brittle'],
      ['EnemySapped', 'Sapped'],
    ] as const) {
      if (conds[pKey] || eConds[eKey]) eleAilments++;
    }
    if (eleAilments > 0) {
      skillDb.setMultiplier('ElementalHitAilmentOnEnemy', eleAilments);
      const damageEntry = skillDb.entriesByPrefix('Damage').find(([k]) => k === 'Damage');
      const alreadyHasEhCmod = Boolean(
        damageEntry &&
          damageEntry[1].some(
            (m) =>
              m.type === 'MORE' &&
              m.tags?.some((t) => t.type === 'Multiplier' && t.var === 'ElementalHitAilmentOnEnemy'),
          ),
      );
      if (!alreadyHasEhCmod) {
        skillDb.addMod({
          name: 'Damage',
          type: 'MORE',
          value: eleAilments * 10,
          flags: ModFlag.Hit,
          keywordFlags: 0,
          source: `Elemental Hit (${eleAilments} Elemental Ailments)`,
        });
      }
    }
  }

  // Wintertide Brand Part 1 (Average Damage) & Part 2 (Manual Stages) stage multiplier (PoB1 act_int.lua:21275)
  if (activeNameLower === 'wintertide brand') {
    const wbMaxStages = Math.max(1, Math.round(skillDb.sum('BASE', 'Multiplier:WintertideBrandMaxStages') || 20));
    const wbDmgPerStage = skillDb.sum('BASE', 'Multiplier:WintertideBrandDamagePerStage') || 20;
    const wbPartIdx = resolvedPartStats?.partIndex ?? 1;
    if (wbPartIdx === 1) {
      const repFreq =
        typeof activeSkillData?.repeatFrequency === 'number' && activeSkillData.repeatFrequency > 0
          ? activeSkillData.repeatFrequency
          : 0.25;
      const actRate =
        (1 + skillDb.sum('INC', ['Speed', 'BrandActivationFrequency'], flags, kwFlags) / 100) *
        skillDb.more('BrandActivationFrequency', flags, kwFlags);
      const hitInterval = repFreq / Math.max(0.05, actRate);
      const baseDur =
        typeof activeSkillData?.duration === 'number' && activeSkillData.duration > 0
          ? activeSkillData.duration
          : 3.0;
      const durMult =
        Math.max(0.1, 1 + skillDb.sum('INC', 'Duration', flags, kwFlags) / 100) *
        skillDb.more('Duration', flags, kwFlags);
      const effDur = baseDur * durMult;
      const reachedStages = Math.min(Math.floor(effDur / Math.max(0.01, hitInterval)), wbMaxStages);
      const timeToMax = reachedStages * hitInterval;
      const timeAtMax = Math.max(0, effDur - timeToMax);
      const avgStages =
        effDur > 0
          ? ((reachedStages * (reachedStages - 1) * 0.5) * hitInterval + reachedStages * timeAtMax) / effDur
          : reachedStages;
      const avgDmgMult = avgStages * wbDmgPerStage;
      const endBase = typeof activeSkillData?.durationTertiary === 'number' ? activeSkillData.durationTertiary : 1.0;
      const endDur = endBase * durMult;
      const endUptime = effDur > 0 ? Math.min(1, endDur / effDur) : 0;
      const attachedLimit = Math.max(1, Math.round(skillDb.sum('BASE', 'BrandsAttachedLimit', flags, kwFlags)));
      const endDmgMult = reachedStages * wbDmgPerStage;
      const wbTotalMore = attachedLimit * (100 + avgDmgMult) + endUptime * (100 + endDmgMult) - 100;
      if (wbTotalMore !== 0) {
        skillDb.addMod({
          name: 'Damage',
          type: 'MORE',
          value: wbTotalMore,
          flags: ModFlag.Dot,
          keywordFlags: 0,
          source: 'Wintertide Brand Average Multiplier',
        });
      }
    } else if (wbPartIdx === 2 && wbDmgPerStage > 20) {
      // Part 2 cmods already apply base 20% MORE per stage; apply only the quality delta (+0.25%/Q per stage)
      const manualStages = Math.min(wbMaxStages, Math.max(0, xmlExplicitStages ?? wbMaxStages));
      if (manualStages > 0) {
        const baseMult = 100 + manualStages * 20;
        const qualMult = 100 + manualStages * wbDmgPerStage;
        const qualDeltaMore = (qualMult / baseMult - 1) * 100;
        if (qualDeltaMore > 0) {
          skillDb.addMod({
            name: 'Damage',
            type: 'MORE',
            value: qualDeltaMore,
            flags: ModFlag.Dot,
            keywordFlags: 0,
            source: `Wintertide Brand Quality (${manualStages} Stages)`,
          });
        }
      }
    }
  }

  // Blood Sacrament (Relic of the Pact): ChannelledLifeReservedPerStage (PoB1 other.lua:669-688)
  if (activeNameLower === 'blood sacrament' && _defence.life > 1) {
    // The legacy parser names generic efficiency ManaReservationEfficiency.
    // Resolve the generic text separately here so mana-only efficiency cannot affect life reservation.
    const reservationTree = getTreeForGame('poe1', build.tree.treeVersion);
    const genericLines = build.config.customMods.split(/\r?\n/);
    const activeItemIds = new Set([...Object.values(build.equipped), ...Object.values(build.tree.socketedJewels ?? {})]);
    for (const id of activeItemIds) {
      const item = build.items[id];
      if (item) genericLines.push(...item.implicits, ...item.explicits);
    }
    for (const id of build.tree.allocatedNodeIds) {
      const node = reservationTree.nodes[id];
      if (!node) continue;
      const override = build.tree.nodeOverrides?.[id];
      genericLines.push(...(override?.stats ?? node.stats));
      if (!override) genericLines.push(...(node.masteryEffects?.find(effect =>
        effect.id === Number(build.tree.masteryEffects?.[id]))?.stats ?? []));
    }
    const genericEfficiency = genericLines.reduce((sum, line) => {
      const match = line.replace(/\{[^}]*\}/g, '').trim()
        .match(/^(\d+)% (increased|reduced) Reservation Efficiency of Skills$/i);
      return sum + (match ? Number(match[1]) * (match[2]!.toLowerCase() === 'reduced' ? -1 : 1) : 0);
    }, 0);
    const efficiency = genericEfficiency + skillDb.sum('INC', 'LifeReservationEfficiency', flags, kwFlags);
    const reservedMore = skillDb.more(['LifeReserved', 'Reserved'], flags, kwFlags);
    const reservedInc = skillDb.sum('INC', ['LifeReserved', 'Reserved'], flags, kwFlags);
    const percentPerStage = Math.round(200 * poe1SupportCostMultiplier *
      (1 + reservedInc / 100) * reservedMore / Math.max(0.001, 1 + efficiency / 100)) / 100;
    const reservedPercent = percentPerStage * (xmlExplicitStages ?? declaredMaxStages);
    const canRelease = reservedPercent < 100;
    skillDb.setMultiplier('ChannelledLifeReservedPercentPerStage', canRelease ? reservedPercent : 0);
    skillDb.setMultiplier('ChannelledLifeReservedPerStage',
      canRelease ? Math.floor(_defence.life * reservedPercent / 1000) : 0);
  }

  // Boneshatter / Complex Trauma sustainable TraumaStacks (CalcOffence.lua:2890-2928)
  if (build.game === 'poe1' && skillDb.flag('HasTrauma', flags, kwFlags)) {
    const explicitTrauma = Number(build.config.rawInputs?.traumaStacks ?? build.config.rawInputs?.multiplierTraumaStacks ?? 0);
    let traumaStacks = explicitTrauma > 0 ? Math.round(explicitTrauma) : 0;
    if (traumaStacks <= 0) {
      const baseTraumaDur = Math.max(1, skillDb.sum('BASE', 'TraumaDuration', flags, kwFlags) || 6);
      const durMult =
        Math.max(0.1, 1 + skillDb.sum('INC', 'Duration', flags, kwFlags) / 100) *
        skillDb.more('Duration', flags, kwFlags);
      const effTraumaDur = baseTraumaDur * durMult;
      const wAps = weaponStats?.attacksPerSecond ?? 1.2;
      const atkSpdMult = activeDef.attackSpeedMultiplier ?? 0.85;
      const minActionSpeed = skillDb.max('MinimumActionSpeed', flags, kwFlags) ??
        (skillDb.flag('OneStepAhead', flags, kwFlags) ? 105 : 0);
      const actionSpeed = Math.max(minActionSpeed, 100 + skillDb.sum('INC', 'ActionSpeed', flags, kwFlags), 1) / 100;
      const speedPerTrauma = skillDb.sum('INC', 'SpeedPerTrauma', flags, kwFlags);
      const speedInc = skillDb.sum('INC', 'Speed', flags, kwFlags);
      const rateBeforeInc =
        wAps *
        atkSpdMult *
        skillDb.more('Speed', flags, kwFlags) * actionSpeed;
      const repeats = Math.max(1, 1 + skillDb.sum('BASE', 'RepeatCount', flags, kwFlags));
      const traumaPerAttack = 1 + Math.min(skillDb.sum('BASE', 'ExtraTrauma', flags, kwFlags), 100) / 100;
      const accuracy = Math.max(1, skillDb.calcStat('Accuracy', flags, kwFlags).total * skillDb.more('AccuracyVsEnemy', flags, kwFlags));
      const enemyEvasion = Math.max(1, (build.config.enemyEvasion + groupEnemyDb.sum('BASE', 'Evasion')) *
        Math.max(0.1, 1 + groupEnemyDb.sum('INC', 'Evasion') / 100) * groupEnemyDb.more('Evasion') *
        (build.config.enemyBlinded || skillDb.getEvalContext().conditions.EnemyBlinded || groupEnemyDb.getEvalContext().conditions.Blinded
          ? Math.max(0.1, 1 - 0.2 * Math.max(0, 1 + skillDb.sum('INC', 'BlindEffect') / 100)) : 1));
      const hitChance = skillDb.flag('HitsCantBeEvaded', flags, kwFlags) || skillDb.flag('CannotBeEvaded', flags, kwFlags) || activeSkillData?.cannotBeEvaded
        ? 1 : Math.min(100, Math.max(5, Math.round(125 * accuracy / (accuracy + Math.pow(enemyEvasion / 5, 0.9))) *
          Math.max(0, 1 + skillDb.sum('INC', 'HitChance', flags, kwFlags) / 100) * skillDb.more('HitChance', flags, kwFlags))) / 100;
      const traumaRate = traumaPerAttack * hitChance * rateBeforeInc / repeats;
      // Solve the feedback from attack speed per Trauma; upstream retains the
      // fractional sustainable count and floors only when a modifier asks for it.
      traumaStacks = traumaRate * Math.max(0.05, 1 + speedInc / 100) /
        (1 / effTraumaDur - traumaRate * speedPerTrauma / 100);
      if (traumaStacks < 0 || rateBeforeInc * (1 + (speedInc + speedPerTrauma * traumaStacks) / 100) > repeats / 0.033) {
        traumaStacks = traumaPerAttack * hitChance * effTraumaDur / 0.033;
      }
      // The skill's Multiplier tag enforces TraumaStacksMax. The hit that
      // reaches the cap still receives its damage bonus before stacks clear.
    }
    skillDb.setMultiplier('TraumaStacks', traumaStacks);
    skillDb.setMultiplier('SustainableTraumaStacks', traumaStacks);
  }

  // Nightblade Elusive Crit Multiplier scaling (PoB1 CalcPerform.lua:828-855 & CalcOffence.lua:558-562)
  if (
    build.game === 'poe1' &&
    skillDb.flag('SupportedByNightblade') &&
    (Boolean(build.config.rawInputs?.buffElusive) || skillDb.flag('Condition:CanBeElusive'))
  ) {
    skillDb.setCondition('Elusive', true);
    const nbBase = skillDb.sum('BASE', 'NightbladeElusiveCritMultiplier', flags, kwFlags);
    if (nbBase > 0) {
      const overrideElusive =
        typeof build.config.rawInputs?.overrideBuffElusive === 'number'
          ? build.config.rawInputs.overrideBuffElusive
          : typeof build.config.rawInputs?.overrideElusive === 'number'
            ? build.config.rawInputs.overrideElusive
            : undefined;
      const maxSkillElusiveInc = Math.max(0, skillDb.max('ElusiveEffect', flags, kwFlags) ?? 40);
      const elusiveInc =
        skillDb.sum(
          'INC',
          ['ElusiveEffect', 'NightbladeElusiveEffect', 'NightbladeSupportedElusiveEffect', 'BuffEffectOnSelf', 'BuffEffect'],
          flags,
          kwFlags,
        ) + maxSkillElusiveInc;
      const elusiveMore = skillDb.more(['ElusiveEffect', 'BuffEffectOnSelf'], flags, kwFlags);
      const peakElusivePct = Math.max(0, (100 + elusiveInc) * elusiveMore);
      const avgElusivePct =
        overrideElusive !== undefined ? Math.min(overrideElusive, peakElusivePct) : peakElusivePct * 0.5;
      const nbCritBonus = Math.floor((nbBase * Math.max(0, avgElusivePct)) / 100 + 1e-9);
      if (nbCritBonus > 0) {
        skillDb.addMod({
          name: 'CritMultiplier',
          type: 'BASE',
          value: nbCritBonus,
          flags: ModFlag.Attack,
          keywordFlags: 0,
          source: 'Nightblade (Elusive)',
        });
      }
    }
  }

  // Cruelty default DoT multiplier when linked (40% max Cruelty unless overridden)
  if (skillDb.flag('Cruelty') && skillDb.getEvalContext().multipliers.Cruelty === undefined) {
    skillDb.setMultiplier('Cruelty', 40);
  }
  // Linking Lifetap converts the cost; its damage buff is configured separately.
  if (compatibleSupportNames.has('lifetap')) {
    skillDb.setCondition('Lifetap', build.game !== 'poe1' || Boolean(
      build.config.rawInputs?.buffLifetap === true ||
      skillDb.getEvalContext().conditions.Lifetap ||
      skillDb.flag('Condition:Lifetap'),
    ));
  }
  if (build.game === 'poe1' && skillDb.flag('CostLifeInsteadOfMana', flags, kwFlags)) {
    skillDb.addMod({ name: 'HybridManaAndLifeCost_Life', type: 'BASE', value: 100,
      flags: 0, keywordFlags: 0, source: 'Life Cost Conversion' });
  }
  if (compatibleSupportNames.has('inspiration') || compatibleSupportNames.has('awakened inspiration')) {
    const maxInsp = Math.max(5, 5 + skillDb.sum('BASE', 'InspirationMaxCharges', flags, kwFlags));
    skillDb.setMultiplier('InspirationCharge', maxInsp);
  }
  if (compatibleSupportNames.has('trinity') || compatibleSupportNames.has('awakened trinity')) {
    if (
      build.config.rawInputs?.configResonanceCount === undefined &&
      skillDb.getEvalContext().multipliers.ResonanceCount === undefined
    ) {
      const resVal = build.game === 'poe2' ? 0 : 50;
      skillDb.setMultiplier('ResonanceCount', resVal);
      skillDb.setStat('ResonanceCount', resVal);
    }
  }
  if (build.game === 'poe1' && compatibleSupportNames.has('unholy trinity')) {
    if (
      build.config.rawInputs?.configUnholyResonanceCount === undefined &&
      skillDb.getEvalContext().multipliers.UnholyResonanceCount === undefined
    ) {
      skillDb.setMultiplier('UnholyResonanceCount', 0);
      skillDb.setStat('UnholyResonanceCount', 0);
    }
  }
  skillDb.setCondition('MeleeProximity', true);
  skillDb.setCondition('averageRepeat', true);
  const stoicismSec = Number(build.config.rawInputs?.stoicismSeconds ?? 0);
  if (
    stoicismSec > 0 &&
    (compatibleSupportNames.has('stoicism i') || compatibleSupportNames.has('stoicism ii'))
  ) {
    skillDb.setCondition('UsingStoicism', true);
    skillDb.setMultiplier('StoicismSeconds', Math.min(10, stoicismSec));
  }
  if (
    effectiveSkillTypeSet.has('channelling') ||
    effectiveSkillTypeSet.has('channel') ||
    activeDef.tags.some((t) => t.toLowerCase() === 'channelling')
  ) {
    skillDb.setCondition('Channelling', true);
    if (build.game === 'poe2') {
      const burgeonCap = skillDb.sum('BASE', 'Multiplier:BurgeonDamageCap', flags, kwFlags);
      const burgeonPerSec = compatibleSupportNames.has('burgeon ii') ? 20 : 10;
      const maxChanSec = burgeonCap > 0 ? burgeonCap / burgeonPerSec : 2;
      // PoB 2 defaults ChannellingTime to 0 unless explicitly configured (prevents bogus Burgeon II +40% MORE)
      const rawChanSec = Number(build.config.rawInputs?.channellingTime ?? 0);
      if (Number.isFinite(rawChanSec) && rawChanSec > 0) {
        skillDb.setMultiplier('ChannellingTime', Math.min(maxChanSec, rawChanSec));
      }
    } else {
      // PoE 1 Focused Channelling (`24% MORE/s`, cap 60% = 2.5s)
      const rawChanSec = Number(
        build.config.rawInputs?.configChannellingTime ??
          build.config.rawInputs?.channellingTime ??
          (compatibleSupportNames.has('focused channelling') ? 2.5 : 0),
      );
      if (Number.isFinite(rawChanSec) && rawChanSec > 0) {
        skillDb.setMultiplier('ChannellingTime', Math.min(2.5, rawChanSec));
      }
    }
  }
  const hasLevelManaCost = activeLevelEntry?.manaCost !== undefined;
  const rawBaseMana = activeLevelEntry?.manaCost ?? activeDef.manaCost ?? Math.round(8 + activeLevel * 1.6);
  const levelScaledMana = hasLevelManaCost
    ? rawBaseMana
    : rawBaseMana * Math.pow(1.09, Math.max(0, activeLevel - 20));
  const supCostMult =
    build.game === 'poe2'
      ? Math.pow(1.12, Math.max(0, compatibleSupportNames.size))
      : poe1SupportCostMultiplier;
  const baseSkillManaCost = levelScaledMana * supCostMult;
  const lifeCostConvPct = Math.min(
    100,
    Math.max(
      skillDb.flag('BloodMagic') ? 100 : 0,
      skillDb.sum('BASE', ['HybridManaAndLifeCost_Life', 'SkillManaCostConvertToLifeCost'], flags, kwFlags),
    ),
  );
  const lifeCostMore = skillDb.more('LifeCost', flags, kwFlags);
  const nonChanLifeCostPct =
    build.game === 'poe2' &&
    !isAttack &&
    !effectiveSkillTypeSet.has('channelling') &&
    !effectiveSkillTypeSet.has('channel')
      ? Math.max(0, skillDb.sum('BASE', 'NonChannellingSpellLifeCostPct', flags, kwFlags))
      : 0;
  const extraNonChanLifeCost =
    nonChanLifeCostPct > 0 ? Math.round((_defence.life * nonChanLifeCostPct) / 100) : 0;
  const estLifeCost = build.game === 'poe1'
    ? Math.floor(((levelScaledMana * lifeCostConvPct / 100 + skillDb.sum('BASE', 'LifeCostBase', flags, kwFlags)) *
      supCostMult * Math.max(0, 1 + skillDb.sum('INC', ['Cost', 'LifeCost', 'ManaCost'], flags, kwFlags) / 100) *
      skillDb.more(['Cost', 'LifeCost'], flags, kwFlags)) + 1e-6)
    : Math.round(((baseSkillManaCost * lifeCostConvPct) / 100) * lifeCostMore) + extraNonChanLifeCost;
  const estManaCost = Math.max(0, Math.round(baseSkillManaCost - estLifeCost));
  skillDb.setStat('LifeCost', estLifeCost);
  skillDb.setStat('ManaCost', estManaCost);
  if (build.game === 'poe1' && estLifeCost <= _defence.lifeUnreserved) {
    for (const type of ['Physical', 'Chaos'] as const) {
      const percent = skillDb.sum('BASE', `Added${type}DamageFromLifeCostPct`, flags, kwFlags);
      if (percent > 0) {
        const value = Math.floor(estLifeCost * percent / 100);
        skillDb.addMod({ name: `${type}Min`, type: 'BASE', value, flags: 0, keywordFlags: 0, source: 'Life Cost Added Damage' });
        skillDb.addMod({ name: `${type}Max`, type: 'BASE', value, flags: 0, keywordFlags: 0, source: 'Life Cost Added Damage' });
      }
    }
  }
  // Earthquake of Amplification: 100msEarthquakeDuration multiplier ((base + 25ms*qual) * Duration INC * Duration MORE * 10)
  if (activeNameLower === 'earthquake of amplification') {
    const baseEqDur =
      (typeof activeSkillData?.duration === 'number' && activeSkillData.duration > 0
        ? activeSkillData.duration
        : 2.5) +
      Math.trunc(Math.max(0, activeQuality) * 25) / 1000;
    const durInc = skillDb.sum('INC', 'Duration', flags, kwFlags);
    const durMore = skillDb.more('Duration', flags, kwFlags);
    const effDur = Math.max(0, baseEqDur * Math.max(0, 1 + durInc / 100) * durMore);
    skillDb.setMultiplier('100msEarthquakeDuration', Math.floor(effDur * 10 + 1e-6));
  }

  // Ruthless Support average repeat multiplier (CalcOffence.lua:2820)
  if (build.game === 'poe1' && String(build.config.rawInputs?.ailmentMode ?? '').toUpperCase() === 'CRIT') {
    skillDb.addMod({ name: 'AilmentsOnlyFromCrit', type: 'FLAG', value: true, flags: 0, keywordFlags: 0,
      source: 'Config: Ailment Calculation Mode' });
  }
  const ruthlessHitMult = skillDb.sum('BASE', 'RuthlessBlowHitMultiplier', flags, kwFlags);
  const ruthlessBlowPeriod = Math.max(1, skillDb.sum('BASE', 'RuthlessBlowMaxCount', flags, kwFlags) || 3);
  const usedByMirage = build.game === 'poe1' && Boolean(skillDb.getEvalContext().conditions.usedByMirage ||
    activeSkillData?.triggeredByGeneralsCry || (isAttack && (flags & ModFlag.Melee) !== 0 &&
      !effectiveSkillTypeSet.has('channel') && !effectiveSkillTypeSet.has('channelling') &&
      mainGroup.gems.some((gem) => gem.enabled && getGemById('poe1', gem.gemId)?.name.en === "General's Cry")));
  if (usedByMirage) skillDb.setCondition('usedByMirage', true);
  const mirageCanReachRuthless = !usedByMirage || Number(activeSkillData?.mirageUses ?? 0) > ruthlessBlowPeriod;
  if (ruthlessHitMult > 0 && mirageCanReachRuthless) {
    skillDb.addMod({
      name: 'Damage',
      type: 'MORE',
      value: ruthlessHitMult * Math.round(100 / ruthlessBlowPeriod) / 100,
      flags: ModFlag.Hit,
      keywordFlags: 0,
      source: 'Ruthless (Average)',
    });
  }
  // The ailment pass applies RuthlessBlowAilmentMultiplier itself. Injecting
  // another Damage MORE here would apply the same bonus twice to bleeding.

  // Phase Run's secondary buff applies to self-used melee physical hits.
  if (build.game === 'poe1' && isAttack && (flags & ModFlag.Melee) !== 0 &&
      !effectiveSkillTypeSet.has('summonstotem') && !effectiveSkillTypeSet.has('totem')) {
    let phaseRunMore = 0;
    for (const group of build.skills) {
      if (!group.enabled || (group.weaponSets?.length && !group.weaponSets.includes(build.activeWeaponSet))) continue;
      const item = group.slot && build.equipped[group.slot] ? build.items[build.equipped[group.slot]!] : undefined;
      const rules = item ? parseSocketedGemBonuses([...item.implicits, ...item.explicits]) : [];
      for (const instance of group.gems) {
        if (!instance.enabled || instance.enableGlobal1 === false) continue;
        const def = getGemById('poe1', instance.gemId);
        if (def?.id !== 'poe1_phaserun') continue;
        const bonus = resolveGemBonuses(def, baseBuses.playerDb, rules);
        const entry = resolveGemLevelEntry(def, Math.min(40, Math.max(1, instance.level + bonus.levelBonus)));
        const physicalMore = (entry?.compiledMods ?? def.compiledMods ?? []).find((m) => m.name === 'PhysicalDamage' && m.type === 'MORE');
        if (typeof physicalMore?.value === 'number') phaseRunMore = Math.max(phaseRunMore, physicalMore.value);
      }
    }
    if (phaseRunMore > 0) {
      skillDb.addMod({ name: 'PhysicalDamage', type: 'MORE', value: phaseRunMore *
        Math.max(0, 1 + skillDb.sum('INC', 'BuffEffect') / 100) * skillDb.more('BuffEffect'),
        flags: ModFlag.Melee, keywordFlags: 0, source: 'Skill: Phase Run' });
    }
  }

  // PoE 1 Warcry Exerted Attacks (Overexertion, Intimidating Cry, Rallying Cry, War Bringer, Echoes of Creation — CalcOffence.lua:2888-2950)
  const isExertableMelee =
    build.game === 'poe1' &&
    isAttack &&
    (flags & ModFlag.Melee) !== 0 &&
    !effectiveSkillTypeSet.has('neverexertable') &&
    !effectiveSkillTypeSet.has('retaliation') &&
    !activeDef.tags.some((t) => t.toLowerCase() === 'retaliation') &&
    !Boolean(activeSkillData?.cannotBeExerted) &&
    !effectiveSkillTypeSet.has('vaal') &&
    !effectiveSkillTypeSet.has('channel') &&
    !effectiveSkillTypeSet.has('triggered') &&
    !effectiveSkillTypeSet.has('totem') &&
    !compatibleSupportNames.has('multistrike') &&
    !compatibleSupportNames.has('awakened multistrike');
  let poe1FistOfWarHitEffect = 1;
  if (isExertableMelee) {
    const exertingWarcries = new Map<string, number>();
    const warcryModeMax = Boolean(
      skillDb.getEvalContext().conditions.WarcryMaxHit ||
      String(build.config.rawInputs?.warcryMode ?? '').toUpperCase() === 'MAX',
    );
    // The damage pass precedes the speed pass. Use the same attack-time formula
    // here; exertions are consumed per attack, regardless of hit chance or repeats.
    const exertWeaponAps = isDualWield && mainWeaponStats && offWeaponStats
      ? 2 / (1 / Math.max(0.1, mainWeaponStats.attacksPerSecond) + 1 / Math.max(0.1, offWeaponStats.attacksPerSecond))
      : (weaponStats?.attacksPerSecond ?? 1.2);
    const exertSpeedMult = (usePartOverride ? resolvedPartStats?.attackSpeedMultiplier : undefined) ??
      activeDef.attackSpeedMultiplier ??
      (typeof activeSkillData?.attackSpeedMultiplier === 'number' ? 1 + activeSkillData.attackSpeedMultiplier / 100 : 1);
    const exertFixedTime = activeSkillData?.attackTime ?? activeDef.skillData?.attackTime;
    const exertBaseTime = (typeof exertFixedTime === 'number' && exertFixedTime > 0
      ? exertFixedTime / 1000 / Math.max(0.05, exertSpeedMult)
      : 1 / Math.max(0.05, exertWeaponAps * exertSpeedMult)) + skillDb.sum('BASE', 'Speed', flags, kwFlags);
    const exertSpeedFlags = skillDb.flag('CastSpeedAppliesToAttackSpeed', flags, kwFlags)
      ? flags | ModFlag.Cast | ModFlag.Spell : flags;
    const exertSpeed = Math.max(0.05, 1 + skillDb.sum('INC', 'Speed', exertSpeedFlags, kwFlags) / 100) *
      skillDb.more('Speed', exertSpeedFlags, kwFlags) / Math.max(0.1, skillDb.more('SkillAttackTime', exertSpeedFlags, kwFlags));
    const exertActionSpeed = Math.max(
      skillDb.max('MinimumActionSpeed', flags, kwFlags) ?? 0,
      100 + skillDb.sum('INC', 'ActionSpeed', flags, kwFlags), 100,
    ) / 100;
    const exertAttackRate = exertActionSpeed / Math.max(0.001,
      exertBaseTime / exertSpeed + Math.max(0, skillDb.sum('BASE', 'TotalAttackTime', flags, kwFlags)));
    if (effectiveSkillTypeSet.has('slam')) {
      const fistDamage = skillDb.sum('BASE', 'FistOfWarDamageMultiplier', flags, kwFlags);
      const fistCooldown = Math.max(0.1, skillDb.sum('BASE', 'FistOfWarCooldown', flags, kwFlags) || 1.8);
      const fistUptime = warcryModeMax ? 1 : Math.min(1, 1 / (exertAttackRate * fistCooldown));
      poe1FistOfWarHitEffect = 1 + fistDamage / 100 * fistUptime;
    }
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      if (grp.weaponSets?.length && !grp.weaponSets.includes(build.activeWeaponSet)) continue;
      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = getGemById('poe1', gm.gemId);
        if (!gd || gd.category !== 'active') continue;
        const wn = gd.name.en.trim().toLowerCase();
        if (
          wn === 'intimidating cry' ||
          wn === 'seismic cry' ||
          wn === 'infernal cry' ||
          wn === 'ancestral cry' ||
          wn === 'rallying cry' ||
          wn === "battlemage's cry"
        ) {
          if (exertingWarcries.has(wn)) continue;
          if (wn === 'seismic cry' && !effectiveSkillTypeSet.has('slam')) continue;
          if (wn === 'ancestral cry' && !effectiveSkillTypeSet.has('meleesingletarget')) continue;
          // Warcry-local gem levels, quality and supports must not inherit the
          // main attack's support modifiers (notably attack-only cooldown mods).
          const cryDb = baseBuses.playerDb.clone();
          cryDb.setEvalContext({ ...cryDb.getEvalContext(), skillTypes: { Warcry: true, warcry: true }, socketedIn: grp.slot });
          const cryItem = grp.slot && build.equipped[grp.slot] ? build.items[build.equipped[grp.slot]!] : undefined;
          const cryItemLines = cryItem ? [...cryItem.implicits, ...cryItem.explicits] : [];
          const crySocketRules = parseSocketedGemBonuses(cryItemLines);
          const crySocketColours: string[] = cryItem?.sockets?.toUpperCase().match(/[RGBWA]/g) ?? [];
          if (cryItem && crySocketColours.length === 0) {
            const armour = cryItem.armourStats;
            let defaultColour: string | undefined;
            if (armour) {
              const values = { R: armour.armour ?? 0, G: armour.evasion ?? 0, B: armour.energyShield ?? 0 };
              const dominant = Object.entries(values).sort((a, b) => b[1] - a[1])[0]!;
              if (dominant[1] > 0) defaultColour = dominant[0];
            } else if (cryItem.weaponStats) {
              const type = cryItem.weaponStats.weaponType;
              defaultColour = /Wand|Staff/.test(type) ? 'B' : /Bow|Claw|Dagger/.test(type) ? 'G' : 'R';
            }
            if (defaultColour) crySocketColours.push(...Array<string>(6).fill(defaultColour));
          }
          const cryMatchingQuality = (def: GemDefinition, instance: GemInstance) => {
            if (instance.fromItem) return 0;
            const index = grp.gems.filter((g) => !g.fromItem).indexOf(instance);
            const colour = def.color === 'red' ? 'R' : def.color === 'green' ? 'G' : def.color === 'blue' ? 'B' : undefined;
            return colour && crySocketColours[index] === colour ? 10 : 0;
          };
          // Socketed modifiers are deliberately excluded from the global bus.
          // Reintroduce them only for this item's warcries (e.g. extra stored uses).
          cryDb.addMods(parseModLines(cryItemLines, `Warcry Item: ${cryItem?.name ?? ''}`, { game: 'poe1' })
            .filter((m) => m.tags?.some((t) => t.type === 'SocketedIn' && !t.slotName)));
          const cryBonus = resolveGemBonuses(gd, baseBuses.playerDb, crySocketRules);
          const cryLevel = Math.min(40, Math.max(1, gm.level + cryBonus.levelBonus));
          const cryEntry = resolveGemLevelEntry(gd, cryLevel);
          const cryData = { ...gd.skillData, ...cryEntry?.skillData };
          const cryMods = cryEntry?.compiledMods ?? gd.compiledMods ?? [];
          const addCryMods = (def: GemDefinition, level: number, quality: number) => {
            const entry = resolveGemLevelEntry(def, level);
            for (const mod of entry?.compiledMods ?? def.compiledMods ?? []) {
              cryDb.addMod({ ...mod, flags: mod.flags ?? 0, keywordFlags: mod.keywordFlags ?? 0, source: `Warcry: ${def.name.en}` });
            }
            for (const mod of def.qualityCompiledMods ?? []) {
              if (typeof mod.value !== 'number') continue;
              cryDb.addMod({ ...mod, value: Math.trunc(mod.value * quality + 1e-9), flags: mod.flags ?? 0, keywordFlags: mod.keywordFlags ?? 0, source: `Warcry Quality: ${def.name.en}` });
            }
          };
          addCryMods(gd, cryLevel, gm.quality + cryBonus.qualityBonus + cryMatchingQuality(gd, gm));
          let autoexerted = false;
          for (const support of grp.gems) {
            if (!support.enabled) continue;
            const gemDef = getGemById('poe1', support.gemId);
            // Autoexertion's gem grants both an active reservation skill and a
            // support effect. Imported SkillGemAutoexertion resolves to the former.
            const def = gemDef?.id === 'poe1_autoexertion'
              ? getGemById('poe1', 'poe1_supportautoexertion') : gemDef;
            if (!def || def.category !== 'support') continue;
            const bonus = resolveGemBonuses(def, baseBuses.playerDb, crySocketRules);
            addCryMods(def, Math.min(40, Math.max(1, support.level + bonus.levelBonus)), support.quality + bonus.qualityBonus + cryMatchingQuality(def, support));
            if (def.name.en.toLowerCase() === 'autoexertion') autoexerted = true;
          }
          const exertMod = cryMods.find((m) => m.name.endsWith('ExertedAttacks') && typeof m.value === 'number');
          const baseExerts = typeof exertMod?.value === 'number' ? exertMod.value : 0;
          const exerts = Math.floor((baseExerts + cryDb.sum('BASE', ['ExtraExertedAttacks', 'WarcryExertCount'])) * cryDb.more(['ExtraExertedAttacks', 'WarcryExertCount']));
          if (exerts <= 0) continue;
          const cryKw = KeywordFlag.Warcry;
          const storedUses = Math.max(1, Number(cryData.storedUses ?? 1) + cryDb.sum('BASE', 'AdditionalCooldownUses', 0, cryKw));
          const baseCooldown = Number(cryData.cooldown ?? gd.cooldown ?? 8) + cryDb.sum('BASE', 'CooldownRecovery', 0, cryKw);
          let cooldown = cryDb.override('CooldownRecovery', 0, cryKw) ?? baseCooldown /
            Math.max(0.001, (1 + cryDb.sum('INC', ['CooldownRecovery', 'WarcryCooldownRecoveryRate'], 0, cryKw) / 100) * cryDb.more('CooldownRecovery', 0, cryKw));
          if (storedUses <= 1) cooldown = Math.ceil(cooldown / 0.033) * 0.033;
          const castTime = autoexerted || cryDb.flag('InstantWarcry', 0, cryKw) ? 0 : Math.max(0.033,
            (gd.castTime ?? 0.8) / (Math.max(0.001, 1 + cryDb.sum('INC', 'WarcrySpeed', 0, cryKw) / 100) * cryDb.more('WarcrySpeed', 0, cryKw) * exertActionSpeed));
          const uptime = Math.min(1, exerts * storedUses / Math.max(0.001, exertAttackRate * (cooldown + castTime)));
          exertingWarcries.set(wn, warcryModeMax ? 1 : uptime);
        }
      }
    }
    const exertCount = exertingWarcries.size;
    if (exertCount > 0) {
      const exertUptime = Math.max(...exertingWarcries.values());
      const totalExertUptime = [...exertingWarcries.values()].reduce((sum, uptime) => sum + uptime, 0);
      const incExert = skillDb.sum('INC', 'ExertIncrease', flags, kwFlags);
      if (incExert !== 0) {
        skillDb.addMod({ name: 'Damage', type: 'INC', value: incExert * exertUptime, flags: 0, keywordFlags: 0, source: 'Exerted Attacks' });
      }
      const moreExert = (skillDb.more('ExertIncrease', flags, kwFlags) - 1) * 100;
      if (moreExert !== 0) {
        skillDb.addMod({ name: 'Damage', type: 'MORE', value: moreExert * exertUptime, flags: 0, keywordFlags: 0, source: 'Exerted Attacks' });
      }
      const moreExertAtk = (skillDb.more('ExertAttackIncrease', flags, kwFlags) - 1) * 100;
      if (moreExertAtk !== 0) {
        skillDb.addMod({ name: 'Damage', type: 'MORE', value: moreExertAtk * exertUptime, flags: ModFlag.Attack, keywordFlags: 0, source: 'Exerted Attack Damage' });
      }
      const overexertPerWarcry = (skillDb.more('OverexertionExertAverageIncrease', flags, kwFlags) - 1) * 100;
      if (overexertPerWarcry > 0) {
        skillDb.addMod({
          name: 'Damage',
          type: 'MORE',
          value: overexertPerWarcry * totalExertUptime,
          flags: 0,
          keywordFlags: 0,
          source: `Overexertion (${exertCount} Exerting Warcries)`,
        });
      }
      const echoesPerWarcry = (skillDb.more('EchoesExertAverageIncrease', flags, kwFlags) - 1) * 100;
      if (echoesPerWarcry > 0) {
        skillDb.addMod({
          name: 'Damage',
          type: 'MORE',
          value: echoesPerWarcry * totalExertUptime,
          flags: 0,
          keywordFlags: 0,
          source: `Echoes of Creation (${exertCount} Warcries)`,
        });
      }
      if (exertingWarcries.has('intimidating cry')) {
        skillDb.addMod({
          name: 'DoubleDamageChance',
          type: 'BASE',
          value: 100 * exertingWarcries.get('intimidating cry')!,
          flags: ModFlag.Attack | ModFlag.Hit,
          keywordFlags: 0,
          source: 'Intimidating Cry (Exerted)',
        });
      }
      if (exertingWarcries.has('rallying cry')) {
        // PoB1 act_str.lua: Rallying Cry exerts for 5% MORE Attack Damage per nearby ally (max 25% at 5 allies; 0% with 0 allies)
        const rawAllies =
          build.config.rawInputs?.multiplierNearbyAlly ??
          build.config.rawInputs?.multiplierNearbyAllies ??
          build.config.rawInputs?.nearbyAllies ??
          build.config.rawInputs?.alliesInPresence;
        const nearbyAllies = Math.max(
          0,
          Math.min(
            5,
            Math.round(Number(rawAllies ?? 0) || 0),
          ),
        );
        if (nearbyAllies > 0) {
          skillDb.addMod({
            name: 'Damage',
            type: 'MORE',
            value: nearbyAllies * 5 * exertingWarcries.get('rallying cry')!,
            flags: ModFlag.Attack,
            keywordFlags: 0,
            source: `Rallying Cry (Exerted, ${nearbyAllies} Allies)`,
          });
        }
      }
    }
  }

  // PoE 1 General's Cry linked Mirage Warrior damage penalty (GeneralsCrySupport in act_str.lua).
  // Must be applied to `skillDb` BEFORE Hit & Bleed calculations so AverageDamage and Ailments match Mirage Warrior damage.
  // Blade Flurry is supported and channels for one second per Mirage Warrior.
  const linkedGeneralsCryGem =
    build.game === 'poe1' &&
    isAttack &&
    (flags & ModFlag.Melee) !== 0 &&
    (activeNameLower === 'blade flurry' || (!effectiveSkillTypeSet.has('channel') &&
    !activeDef.tags.some((t) => t.toLowerCase() === 'channelling')))
      ? mainGroup.gems.find((g) => {
          if (!g.enabled) return false;
          const d = getGemById('poe1', g.gemId);
          return Boolean(d && d.name.en.trim().toLowerCase() === "general's cry");
        })
      : undefined;
  if (linkedGeneralsCryGem) {
    skillDb.addMod({ name: 'ForceMainHand', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: "General's Cry" });
    const gcDef = getGemById('poe1', linkedGeneralsCryGem.gemId)!;
    const gcLv = Math.min(40, Math.max(1, linkedGeneralsCryGem.level));
    const gcSupportDef = getGemById('poe1', 'poe1_generalscrysupport') ?? gcDef;
    const gcEntry = resolveGemLevelEntry(gcSupportDef, gcLv);
    const gcCmods = gcEntry?.compiledMods ?? gcSupportDef.compiledMods ?? [];
    const gcLessDmg =
      (gcCmods.find((m) => m.name === 'Damage' && m.type === 'MORE' && typeof m.value === 'number')?.value as number | undefined) ??
      -51;
    if (gcLessDmg !== 0) {
      skillDb.addMod({
        name: 'Damage',
        type: 'MORE',
        value: gcLessDmg,
        flags: 0,
        keywordFlags: 0,
        source: `General's Cry (Lv.${gcLv})`,
      });
    }
  }

  // PoE 1 Minion Damage Applies to Player (Dominating Blow of Inspiring `250% + 2.5%*Q`, The Scourge, etc.)
  if (
    build.game === 'poe1' &&
    (skillDb.flag('MinionDamageAppliesToPlayer', flags, kwFlags) ||
      skillDb.sum('BASE', 'ImprovedMinionDamageAppliesToPlayer', flags, kwFlags) > 0 ||
      skillDb.sum('BASE', 'MinionDamageAppliesToPlayerPct', flags, kwFlags) > 0)
  ) {
    const minionDmgInc = groupMinionDb.sum('INC', 'Damage');
    if (minionDmgInc !== 0) {
      const convPct = Math.max(
        100,
        skillDb.max('ImprovedMinionDamageAppliesToPlayer', flags, kwFlags) ?? 0,
        activeDef.id === 'poe1_dominatingblowaltx' ? 250 + Math.floor(activeQuality * 2.5) : 0,
        skillDb.sum('BASE', 'ImprovedMinionDamageAppliesToPlayer', flags, kwFlags),
        skillDb.sum('BASE', 'MinionDamageAppliesToPlayerPct', flags, kwFlags),
      );
      // Spiritual Aid already mirrored 100% of Minion Damage INC into playerDb during routing
      const alreadyPct = skillDb.flag('SpiritualAid') ? 100 : 0;
      const deltaPct = Math.trunc((minionDmgInc * Math.max(0, convPct - alreadyPct)) / 100);
      if (deltaPct !== 0) {
        skillDb.addMod({
          name: 'Damage',
          type: 'INC',
          value: deltaPct,
          flags: 0,
          keywordFlags: 0,
          source: `Minion Damage Applies to Player (${convPct}%)`,
        });
      }
    }
  }

  // Spell-to-attack increases use the strongest MAX modifier, not a sum.
  const hasCrownOfEyes = Boolean(postUniqueRes && postUniqueRes.crownOfEyesAttackInc !== 0);
  const retaliationSpellDamagePct = build.game === 'poe1' && effectiveSkillTypeSet.has('retaliation')
    ? skillDb.sum('BASE', 'SpellDamageAppliesToRetaliationPct', flags, kwFlags) : 0;
  const hasSpellDmgToAtk =
    isAttack &&
    (skillDb.flag('SpellDamageAppliesToAttacks', flags, kwFlags) || hasCrownOfEyes || retaliationSpellDamagePct > 0);
  if (hasSpellDmgToAtk) {
    const dbImproved = skillDb.max('ImprovedSpellDamageAppliesToAttacks', flags, kwFlags) ??
      skillDb.sum('BASE', 'ImprovedSpellDamageAppliesToAttacks', flags, kwFlags);
    const skillIntrinsicPct =
      build.game === 'poe1' && activeNameLower === 'kinetic blast'
        ? 150
        : build.game === 'poe1' && activeNameLower === 'heavy strike of trarthus'
          ? 150 + Math.max(0, activeQuality)
          : build.game === 'poe1' &&
              (activeNameLower === 'kinetic fusillade' ||
                activeNameLower === 'kinetic fusillade of detonation' ||
                activeNameLower === 'power siphon' ||
                activeNameLower === 'power siphon of the archmage' ||
                hasCrownOfEyes)
            ? 150
            : 100;
    const convPct = Math.max(100, dbImproved, skillIntrinsicPct, retaliationSpellDamagePct);
    const spellOnlyInc =
      skillDb.sum('INC', 'Damage', ModFlag.Spell, KeywordFlag.Spell) -
      skillDb.sum('INC', 'Damage', 0, 0);
    const targetBonus = Math.trunc((spellOnlyInc * convPct) / 100);
    const alreadyAdded = postUniqueRes?.crownOfEyesAttackInc ?? 0;
    const deltaBonus = targetBonus - alreadyAdded;
    if (deltaBonus !== 0) {
      skillDb.addMod({
        name: 'Damage',
        type: 'INC',
        value: deltaBonus,
        flags: ModFlag.Attack,
        keywordFlags: 0,
        source: 'Spell Damage Applies to Attacks',
      });
    }
    // Prevent double-dipping Strength's PhysicalDamage bonus when Iron Will already converted Strength to Spell Damage (CalcOffence.lua:663-666)
    if (skillDb.flag('IronWill') && _defence.str >= 5) {
      const strRatio = skillDb.flag('StrDmgBonusRatioOverrideApplied')
        ? 0.3
        : getRuleset(build.game).meleePhysPctPerStrength;
      const strPhys = Math.floor(_defence.str * strRatio);
      if (strPhys > 0) {
        if ((flags & ModFlag.Melee) !== 0) {
          skillDb.addMod({
            name: 'PhysicalDamage',
            type: 'INC',
            value: -strPhys,
            flags: ModFlag.Melee,
            keywordFlags: 0,
            source: 'Iron Will (Strength Dedup)',
          });
        } else if (skillDb.flag('IronGrip') && (flags & ModFlag.Projectile) !== 0) {
          skillDb.addMod({
            name: 'PhysicalDamage',
            type: 'INC',
            value: -strPhys,
            flags: ModFlag.Attack | ModFlag.Projectile,
            keywordFlags: 0,
            source: 'Iron Will (Strength Dedup)',
          });
        }
      }
    }
  }

  // PoE 2 Vilenta's Propulsion (`CastSpeedAppliesToProjectileSpeed`, CalcOffence.lua:944-952)
  if (skillDb.flag('CastSpeedAppliesToProjectileSpeed', flags, kwFlags)) {
    const convMult =
      (skillDb.sum('BASE', 'ImprovedCastSpeedAppliesToProjectileSpeed', flags, kwFlags) || 100) / 100;
    const castOnlySpeedInc =
      skillDb.sum('INC', 'Speed', ModFlag.Cast | ModFlag.Spell, KeywordFlag.Spell) -
      skillDb.sum('INC', 'Speed', 0, 0);
    const convertedProjSpeed = castOnlySpeedInc * convMult;
    if (convertedProjSpeed !== 0) {
      skillDb.addMod({
        name: 'ProjectileSpeed',
        type: 'INC',
        value: convertedProjSpeed,
        flags: 0,
        keywordFlags: 0,
        source: 'Cast Speed Applies to Projectile Speed',
      });
    }
  }

  // PoE 2 Projectile Acceleration III (`ProjSpeedAppliesToProjectileDamage` / `ProjectileSpeedAppliesToProjectileDamage`)
  // Upstream PoB 2 CalcOffence.lua:997-1002 tabulates ProjectileSpeed with an EMPTY cfg `{}`
  // (so ModFlag.Spell-scoped Projectile Speed nodes do NOT convert to Projectile Damage).
  if (
    skillDb.flag('ProjSpeedAppliesToProjectileDamage', flags, kwFlags) ||
    skillDb.flag('ProjectileSpeedAppliesToProjectileDamage', flags, kwFlags)
  ) {
    const projSpeedInc = skillDb.sum('INC', 'ProjectileSpeed', 0, 0);
    if (projSpeedInc !== 0) {
      skillDb.addMod({
        name: 'Damage',
        type: 'INC',
        value: projSpeedInc,
        flags: ModFlag.Projectile,
        keywordFlags: 0,
        source: 'Projectile Speed Applies to Projectile Damage',
      });
    }
  }

  // PoE 2 Feathered Fletching: Projectile Speed INC/RED applies to Damage with Bows (CalcOffence.lua:953-959)
  if (
    isAttack &&
    weaponStats?.weaponType === 'Bow' &&
    (skillDb.flag('ProjSpeedAppliesToBowDamage', flags, kwFlags) ||
      skillDb.flag('ProjectileSpeedAppliesToBowDamage', flags, kwFlags))
  ) {
    const projSpeedInc = skillDb.sum('INC', 'ProjectileSpeed', flags, kwFlags);
    if (projSpeedInc !== 0) {
      skillDb.addMod({
        name: 'Damage',
        type: 'INC',
        value: projSpeedInc,
        flags: ModFlag.Bow,
        keywordFlags: 0,
        source: 'Feathered Fletching (Projectile Speed)',
      });
    }
  }

  // PoE 2 Lich Price of Power: Spells consume a Power Charge if able to deal 40% more Damage
  if (!isAttack && activePowerCharges > 0) {
    // Ascendancy fallback and the parsed passive can both describe this same
    // charge-consuming effect; it is one bonus, not two additive bonuses.
    const priceMore = Math.max(0, ...skillDb.calcStat('PriceOfPowerSpellMore', flags, kwFlags)
      .sources.filter((mod) => mod.type === 'BASE').map((mod) => Number(mod.value)));
    if (priceMore > 0) {
      skillDb.addMod({
        name: 'Damage',
        type: 'MORE',
        value: priceMore,
        flags: ModFlag.Spell,
        keywordFlags: 0,
        source: 'Ascendancy: Price of Power',
      });
    }
  }

  // Multistrike / Greater Multistrike / Greater Spell Echo average repeat damage multipliers (PoB1 CalcOffence.lua:850-892)
  // Hybrid melee+projectile/area skills (Lightning Strike, Frost Blades, Molten Strike, Smite) still receive Multistrike's
  // ModFlag.Melee RepeatCount & Repeat{One,Two,Three}Damage bonuses on their projectile/area parts.
  const hasMultistrikeSupForRepeat =
    compatibleSupportNames.has('multistrike') ||
    compatibleSupportNames.has('awakened multistrike') ||
    compatibleSupportNames.has('greater multistrike');
  const repeatQueryFlags =
    isAttack && hasMultistrikeSupForRepeat && (activeDef.modFlags & ModFlag.Melee) !== 0
      ? flags | ModFlag.Melee
      : flags;
  skillDb.setCondition('averageRepeat|alwaysFinalRepeat', true);
  const repeatCountVal = Math.max(1, 1 + Math.round(skillDb.sum('BASE', 'RepeatCount', repeatQueryFlags, kwFlags)));
  if (repeatCountVal > 1 && !skillDb.flag('NoRepeatBonuses', repeatQueryFlags, kwFlags)) {
    const rFinalMore = skillDb.more('RepeatFinalDamage', repeatQueryFlags, kwFlags);
    const rFinalPct = (rFinalMore - 1) * 100;
    if (rFinalPct !== 0) {
      skillDb.addMod({
        name: 'Damage',
        type: 'MORE',
        value: rFinalPct / repeatCountVal,
        flags: ModFlag.Hit,
        keywordFlags: 0,
        source: 'Repeat Final Damage (Average)',
      });
    }
    const rPerRepeatMore = skillDb.more('RepeatPerRepeatDamage', repeatQueryFlags, kwFlags);
    const rPerRepeatPct = (rPerRepeatMore - 1) * 100;
    if (rPerRepeatPct !== 0) {
      const avgPerRepeatMore =
        rFinalMore !== 1
          ? (((100 + (rPerRepeatPct * (repeatCountVal - 2)) / 2) * (repeatCountVal - 1) +
              (100 + rPerRepeatPct * (repeatCountVal - 1)) * rFinalMore) /
              (repeatCountVal + rFinalPct / 100)) -
            100
          : (rPerRepeatPct * (repeatCountVal - 1)) / 2;
      if (avgPerRepeatMore !== 0) {
        skillDb.addMod({
          name: 'Damage',
          type: 'MORE',
          value: avgPerRepeatMore,
          flags: ModFlag.Hit,
          keywordFlags: 0,
          source: 'Repeat Per Repeat Damage (Average)',
        });
      }
    }
  }
  const r1More = skillDb.more('RepeatOneDamage', repeatQueryFlags, kwFlags);
  const r2More = skillDb.more('RepeatTwoDamage', repeatQueryFlags, kwFlags);
  const r3More = skillDb.more('RepeatThreeDamage', repeatQueryFlags, kwFlags);
  if (r1More !== 1 || r2More !== 1 || r3More !== 1) {
    const hasThird = r3More !== 1 || (!(build.game === 'poe1' && isAttack) && repeatCountVal >= 4);
    const avgRepeatMult = build.game === 'poe1' && isAttack && repeatCountVal > (hasThird ? 4 : 3)
      ? (repeatCountVal + (r1More - 1) + (r2More - 1) + (r3More - 1)) / repeatCountVal
      : hasThird
      ? (1 + r1More + r2More + r3More) / 4
      : (1 + r1More + r2More) / 3;
    const pctMore = Math.round((avgRepeatMult - 1) * 10000) / 100;
    if (pctMore !== 0) {
      skillDb.addMod({
        name: 'Damage',
        type: 'MORE',
        value: pctMore,
        flags: ModFlag.Attack | ModFlag.Hit,
        keywordFlags: 0,
        source: 'Multistrike (Average Repeat)',
      });
    }
  }

  const hasResolvedPartDmg = Boolean(
    usePartOverride && resolvedPartStats && Object.keys(resolvedPartStats.baseDamage).length > 0,
  );
  const inheritsPartDamage = build.game === 'poe1' && hasResolvedPartDmg &&
    !Object.keys(resolvedPartStats?.selectedPart?.levels ?? {}).length &&
    DAMAGE_TYPES.every(type => (resolvedPartStats?.baseDamage[type] ?? []).every((value, index) =>
      value === activeDef.baseDamage?.[type]?.[index]) &&
      Boolean(resolvedPartStats?.baseDamage[type]) === Boolean(activeDef.baseDamage?.[type]));
  const resolvedPartOrBaseDmg = inheritsPartDamage
    ? (activeLevelEntry?.baseDamage ?? activeDef.baseDamage)
    : hasResolvedPartDmg ? resolvedPartStats!.baseDamage
      : (activeLevelEntry?.baseDamage ?? activeDef.baseDamage);
  const levelFactor = activeLevelEntry || hasResolvedPartDmg ? 1 : getLevelScalingFactor(activeLevel);
  let effectiveness =
    ((usePartOverride && !inheritsPartDamage ? resolvedPartStats?.damageEffectivenessPct : undefined) ??
      activeLevelEntry?.damageEffectivenessPct ??
      activeDef.damageEffectivenessPct ??
      100) / 100;

  if (build.game === 'poe1' && (kwFlags & KeywordFlag.Totem) !== 0) {
    skillDb.setCondition('SummonedTotemRecently', true);
    const configured = build.config.rawInputs?.TotemsSummoned;
    const limit = resolvePoe1TotemLimit(skillDb, flags, kwFlags,
      compatibleSupportNames.has('ballista totem') || effectiveSkillTypeSet.has('totemsareballistae'));
    const summoned = typeof configured === 'number' && Number.isFinite(configured)
      ? Math.max(0, Math.floor(configured))
      : Math.max(limit, skillDb.getEvalContext().multipliers.SummonedTotem ?? 0);
    skillDb.setStat('ActiveTotemLimit', limit);
    for (const name of ['SummonedTotem', 'TotemsSummoned', 'ActiveTotem']) {
      skillDb.setMultiplier(name, summoned);
      groupEnemyDb.setMultiplier(name, summoned);
    }
  }

  // Step A: Base Min/Max per DamageType before conversion
  const baseMin: Record<DamageType, number> = { Physical: 0, Lightning: 0, Cold: 0, Fire: 0, Chaos: 0 };
  const baseMax: Record<DamageType, number> = { Physical: 0, Lightning: 0, Cold: 0, Fire: 0, Chaos: 0 };

  if (build.game === 'poe1' && isAttack && isDualWield && mainWeaponStats && offWeaponStats) {
    skillDb.setCondition('WieldingDifferentWeaponTypes', mainWeaponStats.weaponType !== offWeaponStats.weaponType);
  }
  const forceMainHand = build.game === 'poe1' && skillDb.flag('ForceMainHand', flags, kwFlags);
  const doubleHitsDualWield = Boolean(
    build.game === 'poe1' && isDualWield && !forceMainHand && activeSkillData?.doubleHitsWhenDualWielding,
  );
  const mainHandDamageScale = (dt: DamageType): number => {
    if (!doubleHitsDualWield && !forceMainHand) return 1;
    const names = ['Damage', `${dt}Damage`, ...(['Fire', 'Cold', 'Lightning'].includes(dt) ? ['ElementalDamage'] : [])];
    const conditions = skillDb.getEvalContext().conditions;
    const previousMain = Boolean(conditions.MainHandAttack);
    const previousOff = Boolean(conditions.OffHandAttack);
    skillDb.setCondition('MainHandAttack', false);
    skillDb.setCondition('OffHandAttack', false);
    const ordinary = skillDb.more(names, flags, kwFlags) * Math.max(0, 1 + skillDb.sum('INC', names, flags, kwFlags) / 100);
    skillDb.setCondition('MainHandAttack', true);
    const mainNames = [...names, 'MainHandDamage'];
    const main = skillDb.more(mainNames, flags, kwFlags) * Math.max(0, 1 + skillDb.sum('INC', mainNames, flags, kwFlags) / 100);
    skillDb.setCondition('MainHandAttack', previousMain);
    skillDb.setCondition('OffHandAttack', previousOff);
    return ordinary > 0 ? main / ordinary : 1;
  };
  if (build.game === 'poe2' && isDualWield && activeSkillData?.doubleHitsWhenDualWielding) {
    skillDb.addMod({
      name: 'DPS',
      type: 'MORE',
      value: 100,
      flags: 0,
      keywordFlags: 0,
      source: 'Hits with both weapons',
    });
  }
  const rawOffHandMin = activeSkillData?.setOffHandPhysicalMin ?? activeDef.skillData?.setOffHandPhysicalMin;
  const rawOffHandMax = activeSkillData?.setOffHandPhysicalMax ?? activeDef.skillData?.setOffHandPhysicalMax;
  const rawOffHandFireMin = activeSkillData?.setOffHandFireMin ?? activeDef.skillData?.setOffHandFireMin;
  const rawOffHandFireMax = activeSkillData?.setOffHandFireMax ?? activeDef.skillData?.setOffHandFireMax;
  const rawOffHandAtkTime = activeSkillData?.setOffHandAttackTime ?? activeDef.skillData?.setOffHandAttackTime;
  const offHandSetMin = typeof rawOffHandMin === 'number' ? rawOffHandMin : undefined;
  const offHandSetMax = typeof rawOffHandMax === 'number' ? rawOffHandMax : undefined;
  const offHandFireMin = typeof rawOffHandFireMin === 'number' ? rawOffHandFireMin : undefined;
  const offHandFireMax = typeof rawOffHandFireMax === 'number' ? rawOffHandFireMax : undefined;
  const offHandAttackTimeMs =
    typeof rawOffHandAtkTime === 'number' && rawOffHandAtkTime > 0
      ? rawOffHandAtkTime
      : undefined;
  const isShieldOffHandAttack =
    offHandSetMin !== undefined ||
    offHandFireMin !== undefined ||
    offHandAttackTimeMs !== undefined;
  if (isShieldOffHandAttack) {
    skillDb.setCondition('OffHandAttack', true);
  }
  const isUnarmedConcoction =
    effectiveSkillTypeSet.has('requiresoffhandnotweapon') ||
    (build.game === 'poe2' && /\bconcoction\b/i.test(activeDef.name.en));

  if (isAttack) {
    const partAtkMultPct = usePartOverride ? resolvedPartStats?.attackDamageMultiplierPct : undefined;
    const baseAtkPct =
      partAtkMultPct ??
      activeLevelEntry?.attackDamageMultiplierPct ??
      activeDef.attackDamageMultiplierPct ??
      100;
    const atkMult =
      activeLevelEntry || partAtkMultPct !== undefined
        ? baseAtkPct / 100
        : (baseAtkPct / 100) * Math.pow(1.03, activeLevel - 20);
    // PoB 2 CalcOffence.lua:4131-4136: all PoE 2 attacks (including Concoctions) scale added flat damage by level-scaled `baseMultiplier` (`atkMult`)
    if (build.game === 'poe2') {
      effectiveness = atkMult;
    }
    if (isShieldOffHandAttack) {
      if (offHandSetMin !== undefined && offHandSetMax !== undefined) {
        baseMin.Physical += offHandSetMin * atkMult;
        baseMax.Physical += offHandSetMax * atkMult;
      }
      if (offHandFireMin !== undefined && offHandFireMax !== undefined) {
        baseMin.Fire += offHandFireMin * atkMult;
        baseMax.Fire += offHandFireMax * atkMult;
      }
      // `off_hand_minimum/maximum_added_physical_damage_per_15_shield_armour_and_evasion_rating` uses `statList` in PoB
      // so `cmods` has the per-15 base value without a single-stat PerStat tag; add remaining `(chunks - 1)` shield bonus here.
      const shieldArmEva =
        (skillDb.getEvalContext().stats['ArmourOnWeapon 2'] ?? 0) +
        (skillDb.getEvalContext().stats['EvasionOnWeapon 2'] ?? 0);
      const chunks15 = Math.floor(shieldArmEva / 15);
      if (chunks15 > 1) {
        const cmodsList = activeLevelEntry?.compiledMods ?? activeDef.compiledMods ?? [];
        const per15Min = cmodsList.find(
          (m) =>
            m.name === 'PhysicalMin' &&
            typeof m.value === 'number' &&
            m.tags?.some((t) => t.type === 'Condition' && t.var === 'OffHandAttack') &&
            !m.tags?.some((t) => t.type === 'PerStat'),
        );
        const per15Max = cmodsList.find(
          (m) =>
            m.name === 'PhysicalMax' &&
            typeof m.value === 'number' &&
            m.tags?.some((t) => t.type === 'Condition' && t.var === 'OffHandAttack') &&
            !m.tags?.some((t) => t.type === 'PerStat'),
        );
        if (per15Min && typeof per15Min.value === 'number') {
          baseMin.Physical += per15Min.value * (chunks15 - 1) * atkMult;
        }
        if (per15Max && typeof per15Max.value === 'number') {
          baseMax.Physical += per15Max.value * (chunks15 - 1) * atkMult;
        }
      }
    } else if (isUnarmedConcoction) {
      const srcDmg = resolvedPartOrBaseDmg;
      if (srcDmg) {
        for (const dt of DAMAGE_TYPES) {
          const range = srcDmg[dt];
          if (range) {
            baseMin[dt] += range[0] * levelFactor;
            baseMax[dt] += range[1] * levelFactor;
          }
        }
      }
      // PoE 1 Poisonous Concoction / of Bouncing: Added Chaos Damage from highest-recovery equipped Life Flask
      // Official PoB1 (CalcSetup.lua / act_dex.lua): uses the flask's local recovery amount (base * quality * local inc)
      // scaled by `ChaosPerLifeFlaskPercent` (gem level scaling), and only when Part 2 ("Life") is active (not Part 1 "No Flask").
      if (
        build.game === 'poe1' &&
        activeNameLower.startsWith('poisonous concoction') &&
        (resolvedPartStats?.partIndex ?? 2) !== 1
      ) {
        let bestFlaskLife = 0;
        // CalcSetup uses Item.flaskData.lifeTotal, computed from local recovery and quality.
        // Global recovery/effect modifiers change recovery on use, not the flask's item amount.
        const lifeBases: Record<string, number> = {
          small: 70, medium: 150, large: 250, greater: 360, grand: 640,
          giant: 830, colossal: 1000, sacred: 1200, hallowed: 1990,
          sanctified: 1460, divine: 2400, eternal: 2080,
        };
        for (const fSlot of ['Flask 1', 'Flask 2', 'Flask 3', 'Flask 4', 'Flask 5'] as const) {
          const fId = build.equipped[fSlot];
          const fItem = fId ? build.items[fId] : undefined;
          if (!fItem || !/life flask/i.test(fItem.baseName)) continue;
          const bn = fItem.baseName.toLowerCase();
          const baseType = bn.match(/\b(\w+) life flask\b/)?.[1] ?? '';
          const rawBase = lifeBases[baseType] ?? 0;
          let localRecInc = 0;
          for (const fl of [...fItem.implicits, ...fItem.explicits]) {
            const mInc = fl.match(/(\d+)%\s+increased\s+(?:Amount\s+Recovered|Life\s+Recovered)/i);
            if (mInc) localRecInc += Number(mInc[1]);
            const mRed = fl.match(/(\d+)%\s+reduced\s+(?:Amount\s+Recovered|Life\s+Recovered)/i);
            if (mRed) localRecInc -= Number(mRed[1]);
          }
          const qualMult = 1 + Math.max(0, fItem.quality || 0) / 100;
          const totalRec = rawBase * qualMult * Math.max(0, 1 + localRecInc / 100);
          if (totalRec > bestFlaskLife) bestFlaskLife = totalRec;
        }
        if (bestFlaskLife > 0) {
          const gemFlaskPct = skillDb.sum('BASE', 'ChaosPerLifeFlaskPercent', flags, kwFlags);
          const flaskPct =
            gemFlaskPct > 0
              ? gemFlaskPct / 100
              : activeNameLower.includes('bouncing')
                ? 0.18
                : 0.09;
          const flatFlaskChaos = bestFlaskLife * flaskPct;
          baseMin.Chaos += flatFlaskChaos;
          baseMax.Chaos += flatFlaskChaos;
        }
      }
    } else if (typeof activeSkillData?.setMainHandPhysicalMin === 'number' &&
      typeof activeSkillData.setMainHandPhysicalMax === 'number') {
      baseMin.Physical += activeSkillData.setMainHandPhysicalMin * atkMult;
      baseMax.Physical += activeSkillData.setMainHandPhysicalMax * atkMult;
    } else if (isDualWield && mainWeaponStats && offWeaponStats) {
      const dwDiv = doubleHitsDualWield || forceMainHand ? 1 : 2;
      const mainPhysicalScale = mainHandDamageScale('Physical');
      baseMin.Physical += ((mainWeaponStats.physicalMin * mainPhysicalScale + (forceMainHand ? 0 : offWeaponStats.physicalMin)) / dwDiv) * atkMult;
      baseMax.Physical += ((mainWeaponStats.physicalMax * mainPhysicalScale + (forceMainHand ? 0 : offWeaponStats.physicalMax)) / dwDiv) * atkMult;
      for (const dt of ['Fire', 'Cold', 'Lightning', 'Chaos'] as const) {
        const mRange = mainWeaponStats.elementalDamage?.[dt];
        const oRange = forceMainHand ? undefined : offWeaponStats.elementalDamage?.[dt];
        if (mRange || oRange) {
          const mainScale = mainHandDamageScale(dt);
          baseMin[dt] += (((mRange?.[0] ?? 0) * mainScale + (oRange?.[0] ?? 0)) / dwDiv) * atkMult;
          baseMax[dt] += (((mRange?.[1] ?? 0) * mainScale + (oRange?.[1] ?? 0)) / dwDiv) * atkMult;
        }
      }
    } else {
      const wMin = Number(activeSkillData?.setMainHandPhysicalMin ?? weaponStats?.physicalMin ?? (hollowPalmActive ? 2 : 15));
      const wMax = Number(activeSkillData?.setMainHandPhysicalMax ?? weaponStats?.physicalMax ?? (hollowPalmActive ? 5 : 30));
      if (!skillDb.flag('DealNoPhysical', flags, kwFlags)) {
        baseMin.Physical += wMin * atkMult;
        baseMax.Physical += wMax * atkMult;
      }
      // PoE 2 Amazon Penetrate: "Gain Added Physical Damage equal to 25% of the Accuracy Rating on the Weapon"
      // Guard against double-counting when ascendancyMods.ts already emitted AmazonPenetrateWeaponAccPct.
      if (
        build.game === 'poe2' &&
        activeWeapons.main &&
        skillDb.sum('BASE', 'AmazonPenetrateWeaponAccPct') === 0
      ) {
        const accAsPhysPct = skillDb.sum('BASE', 'WeaponAccuracyAsAddedPhysPct', flags, kwFlags);
        if (accAsPhysPct > 0) {
          const expandedMain = expandPoe2LocalRunes
            ? expandPoe2LocalRunes(mainSlotLabel, activeWeapons.main)
            : activeWeapons.main;
          let weaponLocalAcc = 0;
          const mainEnchants = (expandedMain as { enchants?: string[] }).enchants ?? [];
          for (const rawL of [...mainEnchants, ...expandedMain.implicits, ...expandedMain.explicits]) {
            const cl = rawL.replace(/^\{[^}]*\}/g, '').trim();
            const mAcc = cl.match(/^\+(\d+)\s+to\s+Accuracy\s+Rating$/i);
            if (mAcc) weaponLocalAcc += Number(mAcc[1]);
          }
          // Include unbaked local weapon runes (e.g. Greater Vision Rune: +120 Accuracy Rating, isLocalBaked=false)
          const runeDs = getPoe2RunesData();
          if (runeDs) {
            const unbakedRuneRes = evaluatePoe2UnbakedSocketedRunes(
              [{ slot: mainSlotLabel, item: expandedMain }],
              build.game,
              { datasetRunes: runeDs },
            );
            for (const entry of unbakedRuneRes.addedStatLines) {
              for (const rawL of entry.lines) {
                const cl = rawL.replace(/^\{[^}]*\}/g, '').trim();
                const mAcc = cl.match(/^\+?(\d+)\s+to\s+Accuracy\s+Rating$/i);
                if (mAcc) weaponLocalAcc += Number(mAcc[1]);
              }
            }
          }
          if (weaponLocalAcc > 0) {
            const addedPhys = Math.floor((weaponLocalAcc * accAsPhysPct) / 100 + 1e-9);
            baseMin.Physical += addedPhys * atkMult;
            baseMax.Physical += addedPhys * atkMult;
          }
        }
      }
      if (weaponStats?.elementalDamage) {
        for (const [el, range] of Object.entries(weaponStats.elementalDamage)) {
          if (!range) continue;
          const dt = el as DamageType;
          baseMin[dt] += range[0] * atkMult;
          baseMax[dt] += range[1] * atkMult;
        }
      }
      const srcDmg = resolvedPartOrBaseDmg;
      if (srcDmg) {
        for (const dt of DAMAGE_TYPES) {
          const range = srcDmg[dt];
          if (range) {
            baseMin[dt] += range[0] * levelFactor;
            baseMax[dt] += range[1] * levelFactor;
          }
        }
      }
    }
  } else if (resolvedPartOrBaseDmg) {
    const srcDmg = resolvedPartOrBaseDmg;
    for (const dt of DAMAGE_TYPES) {
      const range = srcDmg[dt];
      if (range) {
        baseMin[dt] += range[0] * levelFactor;
        baseMax[dt] += range[1] * levelFactor;
      }
    }
  }
  if (build.game === 'poe1') {
    for (const type of DAMAGE_TYPES) {
      baseMin[type] += skillDb.sum('BASE', `SkillBase${type}Min`, flags, kwFlags);
      baseMax[type] += skillDb.sum('BASE', `SkillBase${type}Max`, flags, kwFlags);
      // Marks add damage to the hit after the skill's damage effectiveness.
      baseMin[type] += groupEnemyDb.sum('BASE', `Self${type}Min`, flags, kwFlags);
      baseMax[type] += groupEnemyDb.sum('BASE', `Self${type}Max`, flags, kwFlags);
    }
  }
  // Supplement any missing damage types from `activeSkillData` (e.g. PoE 2 Cold-Infused Spark, Penance Brand, item skills)
  if (activeSkillData) {
    for (const dt of DAMAGE_TYPES) {
      const sMin = activeSkillData[`${dt}Min`];
      const sMax = activeSkillData[`${dt}Max`];
      if (typeof sMin === 'number' && typeof sMax === 'number' && (sMin > 0 || sMax > 0)) {
        if (baseMin[dt] === 0 && baseMax[dt] === 0) {
          baseMin[dt] = sMin;
          baseMax[dt] = sMax;
        }
      }
    }
    // PoE 1 Blade Blast of Dagger Detonation (`gainPercentBaseDaggerDamageToSpells`, e.g. 675% of main-hand dagger base damage)
    const daggerPct = activeSkillData.gainPercentBaseDaggerDamageToSpells;
    if (build.game === 'poe1' && !isAttack && typeof daggerPct === 'number' && daggerPct > 0) {
      const daggerWeapons = [
        { stats: mainWeaponStats, item: activeWeapons.main },
        { stats: offWeaponStats, item: activeWeapons.off },
      ].filter(({ stats, item }) => stats && (stats.weaponType === 'Dagger' ||
        [...(item?.implicits ?? []), ...(item?.explicits ?? [])].some((line) => /Counts as all One Handed Melee Weapon Types/i.test(line))));
      const mult = daggerPct / 100 / Math.max(1, daggerWeapons.length);
      for (const dt of DAMAGE_TYPES) {
        const ranges = daggerWeapons.map(({ stats }) => dt === 'Physical'
          ? [stats!.physicalMin, stats!.physicalMax]
          : stats!.elementalDamage?.[dt] ?? [0, 0]);
        baseMin[dt] += Math.floor(ranges.reduce((sum, range) => sum + range[0]!, 0) * mult);
        baseMax[dt] += Math.floor(ranges.reduce((sum, range) => sum + range[1]!, 0) * mult);
      }
    }
  }

  // Detect active special support / buff gems (Rakiata's Flow, Garukhan's Resolve, Archmage, Ephemeral Edge, Righteous Fire)
  const linkedSupportNames = new Set<string>(compatibleSupportNames);
  if (build.game === 'poe1' && isAttack) {
    if (linkedSupportNames.has('damage on full life') && !skillDb.flag('ChaosInoculation')) {
      skillDb.setCondition('FullLife', Boolean(build.config.conditionFullLife || build.config.rawInputs?.conditionFullLife));
    }
    const feedingFrenzy = build.config.rawInputs?.feedingFrenzyFeedingFrenzyActive === true && build.skills.some((group) => group.enabled && group.gems.some((gem) =>
      gem.enabled && gem.gemId === 'poe1_supportfeedingfrenzy' && gem.enableGlobal1 !== false));
    if (feedingFrenzy) skillDb.addMod({ name: 'Speed', type: 'INC', value: 10,
      flags: ModFlag.Attack, keywordFlags: 0, source: 'Feeding Frenzy' });
  }
  let archmageLevel = 0;
  for (const gi of mainGroup.gems) {
    if (!gi.enabled) continue;
    const d = getGemById(build.game, gi.gemId);
    if (!d) continue;
    const lowerEn = d.name.en.trim().toLowerCase();
    linkedSupportNames.add(lowerEn);
    if (lowerEn === 'archmage' || lowerEn === 'archmage support') {
      archmageLevel = Math.max(archmageLevel, gi.level);
    }
  }
  if (build.game === 'poe2' && archmageLevel === 0) {
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      for (const gi of grp.gems) {
        if (!gi.enabled) continue;
        const d = getGemById(build.game, gi.gemId);
        if (d && d.name.en.trim().toLowerCase() === 'archmage') {
          archmageLevel = Math.max(archmageLevel, gi.level);
        }
      }
    }
  }
  let rfBuffLevel = 0;
  let rfArcaneDevotionLevel = 0;
  if (build.game === 'poe1' && activeDef.name.en.trim().toLowerCase() !== 'righteous fire') {
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      for (const gi of grp.gems) {
        if (!gi.enabled) continue;
        const d = getGemById(build.game, gi.gemId);
        const dn = d?.name.en.trim().toLowerCase();
        if (dn === 'righteous fire') {
          rfBuffLevel = Math.max(rfBuffLevel, gi.level);
        } else if (dn === 'righteous fire of arcane devotion') {
          rfArcaneDevotionLevel = Math.max(rfArcaneDevotionLevel, gi.level);
        }
      }
    }
  }
  if (rfBuffLevel > 0 && !isAttack) {
    const alreadyHasRfSpellMore = skillDb
      .calcStat('Damage', flags, kwFlags)
      .sources.some((s) => s.type === 'MORE' && s.source.toLowerCase().includes('righteous fire'));
    if (!alreadyHasRfSpellMore) {
      skillDb.addMod({
        name: 'Damage',
        type: 'MORE',
        value: 20 + (rfBuffLevel - 1),
        flags: ModFlag.Spell,
        keywordFlags: 0,
        source: `Righteous Fire (Lv.${rfBuffLevel})`,
      });
    }
  }
  if (
    rfArcaneDevotionLevel > 0 &&
    !isAttack &&
    _defence.lifeUnreserved > 1 &&
    _defence.mana > 0
  ) {
    const alreadyHasRfArcCastMore = skillDb
      .calcStat('Speed', flags, kwFlags)
      .sources.some((s) => s.type === 'MORE' && s.source.toLowerCase().includes('righteous fire'));
    if (!alreadyHasRfArcCastMore) {
      skillDb.addMod({
        name: 'Speed',
        type: 'MORE',
        value: 5 + (rfArcaneDevotionLevel - 1),
        flags: ModFlag.Cast,
        keywordFlags: 0,
        source: `Righteous Fire of Arcane Devotion (Lv.${rfArcaneDevotionLevel})`,
      });
    }
  }

  const hasEphemeralEdge = Boolean(
    activeWeapons.main && activeWeapons.main.name.trim().toLowerCase() === 'ephemeral edge',
  );
  const ephemeralAlreadyApplied = (postUniqueRes?.ephemeralEdgeLightningMax ?? 0) > 0;
  const isDetonateDeadHandledByPart = Boolean(resolvedPartStats?.corpseExplosionDamageType);
  const hasCompiledSkillMods = Boolean(
    (activeLevelEntry?.compiledMods ?? activeDef.compiledMods)?.length ||
      activeLevelEntry?.skillData ||
      activeDef.skillData,
  );
  const hasSkillDotData = Boolean(
    activeSkillData &&
      (typeof activeSkillData.PhysicalDot === 'number' ||
        typeof activeSkillData.FireDot === 'number' ||
        typeof activeSkillData.ColdDot === 'number' ||
        typeof activeSkillData.LightningDot === 'number' ||
        typeof activeSkillData.ChaosDot === 'number' ||
        activeSkillData.dotDamageByType),
  );
  const flickExtraPowerCharge =
    build.game === 'poe2' &&
    activeNameLower === 'flicker strike' &&
    weaponStats?.weaponType === 'Quarterstaff' &&
    skillDb.flag('QuarterstaffSkillsConsumeAdditionalPowerCharge', flags, kwFlags)
      ? 1
      : 0;
  const specialSkillDmg = computeSkillSpecialDamage(
    isDetonateDeadHandledByPart ? '__dd_handled_by_part__' : activeDef.name.en,
    build.game,
    {
      gemLevel: activeLevel,
      enemyLevel: build.config.enemyLevel,
      maxLife: _defence.life,
      maxMana: _defence.mana,
      maxEs: _defence.energyShield,
      ephemeralEdge: isAttack && hasEphemeralEdge && !ephemeralAlreadyApplied,
      ...(build.game === 'poe1' && hasEphemeralEdge ? {
        ephemeralEdgePct: Number(activeWeapons.main?.explicits.map((line) =>
          line.match(/Added Maximum Lightning Damage equal to ([\d.]+)% of (?:your|player'?s?) Maximum Energy Shield/i)?.[1]
        ).find((value) => value !== undefined) ?? 20),
      } : {}),
      powerCharges: activePowerCharges > 0 ? activePowerCharges + flickExtraPowerCharge : 0,
      stages:
        xmlExplicitStages ??
        (build.game === 'poe1' && activeNameLower === 'vaal flameblast' ? 15 : undefined),
      isChannelling: activeDef.tags.some((t) => t.toLowerCase() === 'channelling'),
      hasCompiledSkillMods,
      hasSkillDotData,
    },
  );
  for (const dt of DAMAGE_TYPES) {
    const extraRange = specialSkillDmg.flatAddedDamage[dt];
    if (extraRange) {
      const addedEffectiveness = build.game === 'poe1' && isAttack && hasEphemeralEdge &&
        !ephemeralAlreadyApplied && dt === 'Lightning' ? effectiveness : 1;
      baseMin[dt] += extraRange.min * addedEffectiveness;
      baseMax[dt] += extraRange.max * addedEffectiveness;
    }
  }
  if (specialSkillDmg.hitMoreMult !== 1) {
    skillDb.addMod({
      name: 'Damage',
      type: 'MORE',
      value: (specialSkillDmg.hitMoreMult - 1) * 100,
      flags: ModFlag.Hit,
      keywordFlags: 0,
      source: `${activeDef.name.en} Stage/Skill Multiplier`,
    });
  }

  // PoE 1 Archmage fallback; compiled modifiers already use the effective support level.
  if (build.game === 'poe1' && archmageLevel > 0 && !isAttack) {
    const lMaxEntry = skillDb.entriesByPrefix('LightningMax').find(([k]) => k === 'LightningMax');
    const hasArchmageFlat = Boolean(
      lMaxEntry && lMaxEntry[1].some((m) => m.type === 'BASE' && /archmage/i.test(m.source)),
    );
    const am = computeArchmageBonus('poe1', _defence.manaUnreserved, archmageLevel);
    if (!hasArchmageFlat && am.flatLightningMax > 0) {
      baseMin.Lightning += am.flatLightningMin * effectiveness;
      baseMax.Lightning += am.flatLightningMax * effectiveness;
    }
  }
  // PoE 1 Mind of the Council: Attacks have Added Lightning Damage equal to X% of Maximum Mana
  if (build.game === 'poe1' && isAttack && _defence.mana > 0) {
    const motcPct = skillDb.sum('BASE', 'MindOfTheCouncilManaPct', flags, kwFlags);
    if (motcPct > 0) {
      const motcFlat = Math.floor((_defence.mana * motcPct) / 100);
      baseMin.Lightning += motcFlat * effectiveness;
      baseMax.Lightning += motcFlat * effectiveness;
    }
  }

  // PoE 1 Sacrifice Support (`sacrificeLifePercent` * `sacrificeLifeAsChaos` -> flat Chaos Spell Damage)
  if (build.game === 'poe1' && !isAttack && compatibleSupportNames.has('sacrifice') && _defence.life > 1) {
    if ((kwFlags & KeywordFlag.Totem) !== 0) {
      skillDb.setStat('ActiveTotemLimit', resolvePoe1TotemLimit(skillDb, flags, kwFlags,
        compatibleSupportNames.has('ballista totem') || effectiveSkillTypeSet.has('totemsareballistae')));
    }
    const sacEntry = supportCandidates.find((s) => s.gem.id === 'poe1_supportsacrifice');
    const sacBonus = sacEntry ? resolveGemBonuses(sacEntry.gem, baseBuses.playerDb, socketedRules) : undefined;
    const sacLv = sacEntry
      ? supportEffectiveLevels.get(sacEntry.gem.id) ?? Math.min(40, Math.max(1, sacEntry.instance.level + (sacBonus?.levelBonus ?? 0)))
      : 20;
    const sacLvData = sacEntry ? resolveGemLevelEntry(sacEntry.gem, sacLv)?.skillData : undefined;
    const sacLifePct = Number(
      sacLvData?.sacrificeLifePercent ?? sacEntry?.gem.skillData?.sacrificeLifePercent ?? 20,
    );
    const sacAsChaos = Number(
      sacLvData?.sacrificeLifeAsChaos ?? sacEntry?.gem.skillData?.sacrificeLifeAsChaos ?? 54,
    );
    const sacrificeLife = (kwFlags & KeywordFlag.Totem) !== 0
      ? Math.round(getPoe1TotemBaseLife(Number(activeSkillData?.totemLevel ?? getPoe1SpellTotemLevel(activeLevel))) *
          Math.max(0, 1 + skillDb.sum('INC', 'TotemLife', flags, kwFlags) / 100) *
          skillDb.more('TotemLife', flags, kwFlags))
      : _defence.lifeUnreserved;
    const sacChaos = Math.floor(sacrificeLife * (sacLifePct / 100) * (sacAsChaos / 100));
    if (sacChaos > 0) {
      baseMin.Chaos += sacChaos * effectiveness;
      baseMax.Chaos += sacChaos * effectiveness;
    }
  }

  // Battlemage uses the resolved weapon, including an active Energy Blade transform.
  if (build.game === 'poe1' && !isAttack && mainWeaponStats && skillDb.flag('Battlemage')) {
    const ratio = (skillDb.max('MainHandWeaponDamageAppliesToSpells', flags, kwFlags) ?? 100) / 100;
    baseMin.Physical += Math.floor(mainWeaponStats.physicalMin * ratio) * effectiveness;
    baseMax.Physical += Math.floor(mainWeaponStats.physicalMax * ratio) * effectiveness;
    for (const dt of ['Lightning', 'Cold', 'Fire', 'Chaos'] as const) {
      const range = mainWeaponStats.elementalDamage?.[dt];
      if (range) {
        baseMin[dt] += Math.floor(range[0] * ratio) * effectiveness;
        baseMax[dt] += Math.floor(range[1] * ratio) * effectiveness;
      }
    }
  }

  // PoE 1 Spellblade Support (adds 1H melee weapon / Energy Blade damage to Spells)
  if (
    build.game === 'poe1' &&
    !isAttack &&
    compatibleSupportNames.has('spellblade') &&
    mainWeaponStats &&
    !mainWeaponStats.twoHanded &&
    mainWeaponStats.weaponType !== 'Wand' &&
    mainWeaponStats.weaponType !== 'Bow'
  ) {
    const sbEntry = supportCandidates.find((s) => s.gem.id === 'poe1_supportspellblade');
    const sbLv = sbEntry ? Math.min(40, Math.max(1, sbEntry.instance.level)) : 20;
    const sbLvData = sbEntry ? resolveGemLevelEntry(sbEntry.gem, sbLv)?.skillData : undefined;
    const sbPct = Number(
      sbLvData?.spellbladeWeaponDamagePct ??
        sbEntry?.gem.skillData?.spellbladeWeaponDamagePct ??
        (115 + Math.min(20, sbLv) + Math.max(0, sbLv - 20) * 1.5),
    );
    const sbMult = (sbPct / 100) * effectiveness;
    baseMin.Physical += mainWeaponStats.physicalMin * sbMult;
    baseMax.Physical += mainWeaponStats.physicalMax * sbMult;
    if (mainWeaponStats.elementalDamage) {
      for (const [el, rng] of Object.entries(mainWeaponStats.elementalDamage)) {
        if (!rng) continue;
        const dt = el as DamageType;
        baseMin[dt] += rng[0] * sbMult;
        baseMax[dt] += rng[1] * sbMult;
      }
    }
  }

  // PoE 1 Spellslinger (adds Equipped Wand damage to supported Spells)
  if (
    build.game === 'poe1' &&
    !isAttack &&
    (skillDb.flag('Condition:SupportedBySpellslinger') ||
      linkedSupportNames.has('spellslinger') ||
      mainGroup.gems.some((g) => g.enabled && getGemById('poe1', g.gemId)?.id === 'poe1_spellslinger'))
  ) {
    const wands = [mainWeaponStats, offWeaponStats].filter(
      (w): w is NonNullable<typeof w> => Boolean(w && w.weaponType === 'Wand'),
    );
    for (const w of wands) {
      baseMin.Physical += w.physicalMin * effectiveness;
      baseMax.Physical += w.physicalMax * effectiveness;
      if (w.elementalDamage) {
        for (const [el, rng] of Object.entries(w.elementalDamage)) {
          if (!rng) continue;
          const dt = el as DamageType;
          baseMin[dt] += rng[0] * effectiveness;
          baseMax[dt] += rng[1] * effectiveness;
        }
      }
    }
  }

  // Add flat damage modifiers scaled by effectiveness (doubled when dual-wielding simultaneous hit skills)
  const flatEffectiveness = doubleHitsDualWield ? effectiveness * 2 : effectiveness;
  const redirectAddedDamage: DamageType | undefined = build.game === 'poe1' && isAttack
    ? skillDb.flag('CryogenesisLightning') && _defence.int > Math.max(_defence.str, _defence.dex)
      ? 'Lightning'
      : skillDb.flag('CryogenesisCold') && _defence.dex > Math.max(_defence.str, _defence.int)
        ? 'Cold' : undefined
    : undefined;
  for (const dt of DAMAGE_TYPES) {
    const addMin = skillDb.sum('BASE', `${dt}Min`, flags, kwFlags);
    const addMax = skillDb.sum('BASE', `${dt}Max`, flags, kwFlags);
    const handEffectiveness = forceMainHand ? effectiveness * mainHandDamageScale(dt)
      : doubleHitsDualWield ? effectiveness * (1 + mainHandDamageScale(dt)) : flatEffectiveness;
    baseMin[redirectAddedDamage ?? dt] += addMin * handEffectiveness;
    baseMax[redirectAddedDamage ?? dt] += addMax * handEffectiveness;
  }
  if (build.game === 'poe1' && isAttack && !isShieldOffHandAttack && mainWeaponStats) {
    const lifeFire = skillDb.sum('BASE', 'WeaponAddedFireFromLifePct', flags, kwFlags) * _defence.life / 100;
    const weaponMultiplier = (usePartOverride ? resolvedPartStats?.attackDamageMultiplierPct : undefined) ??
      activeLevelEntry?.attackDamageMultiplierPct ?? activeDef.attackDamageMultiplierPct ?? 100;
    baseMin[redirectAddedDamage ?? 'Fire'] += lifeFire * weaponMultiplier / 100;
    baseMax[redirectAddedDamage ?? 'Fire'] += lifeFire * weaponMultiplier / 100;
  }
  // PoE 1 Champion: Master of Metal (`You and nearby Allies deal 6 to 12 added Physical Damage for each Impale on Enemy`)
  if (build.game === 'poe1' && isAttack && skillDb.sum('BASE', 'ImpaleChance', flags, kwFlags) > 0) {
    const momMin = skillDb.sum('BASE', 'MasterOfMetalPhysMinPerImpale');
    const momMax = skillDb.sum('BASE', 'MasterOfMetalPhysMaxPerImpale');
    // The generic parser already emits multiplier-tagged PhysicalMin/Max for
    // this wording. Retain the fallback only when that semantic mod is absent.
    const hasParsedMetalDamage = skillDb.entriesByPrefix('PhysicalMin').some(([, mods]) =>
      mods.some((m) => m.tags?.some((tag) => tag.type === 'Multiplier' && tag.var === 'EnemyImpaleStacks')),
    );
    if ((momMin > 0 || momMax > 0) && !hasParsedMetalDamage) {
      const momStacks = 5 + skillDb.sum('BASE', 'ImpaleStacksMax', flags, kwFlags);
      baseMin.Physical += momMin * momStacks * flatEffectiveness;
      baseMax.Physical += momMax * momStacks * flatEffectiveness;
    }
  }

  // PoE 1 Flame Wall: Added Fire Damage to Projectiles passing through Flame Wall (`flameWallAddedDamage`)
  if (
    build.game === 'poe1' &&
    (flags & ModFlag.Projectile) !== 0 &&
    Boolean(build.config.rawInputs?.flameWallAddedDamage) &&
    !skillDb.getEvalContext().conditions.FlameWallAddedDamage
  ) {
    skillDb.setCondition('FlameWallAddedDamage', true);
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = getGemById('poe1', gm.gemId);
        if (!gd || gd.name.en.trim().toLowerCase() !== 'flame wall') continue;
        const fwBonus = resolveGemBonuses(gd, baseBuses.playerDb, []);
        const fwLv = Math.min(40, Math.max(1, gm.level + fwBonus.levelBonus));
        const fwEntry = resolveGemLevelEntry(gd, fwLv);
        const fwCmods = fwEntry?.compiledMods ?? gd.compiledMods ?? [];
        const fMin = fwCmods.find((m) => m.name === 'FireMin' && typeof m.value === 'number')?.value;
        const fMax = fwCmods.find((m) => m.name === 'FireMax' && typeof m.value === 'number')?.value;
        if (typeof fMin === 'number' && typeof fMax === 'number' && fMax > 0) {
          const lvScale = fwEntry ? 1 : Math.pow(1.08, fwLv - 20);
          baseMin.Fire += fMin * lvScale * effectiveness;
          baseMax.Fire += fMax * lvScale * effectiveness;
        }
        break;
      }
    }
  }

  // PoE 2 Amazon Penetrate: Attacks using your Weapons have Added Physical Damage equal to 25% of Weapon Accuracy
  if (build.game === 'poe2' && isAttack && activeWeapons.main) {
    const penAccPct = skillDb.sum('BASE', 'AmazonPenetrateWeaponAccPct', flags, kwFlags);
    if (penAccPct > 0) {
      const expandedMain = expandPoe2LocalRunes
        ? expandPoe2LocalRunes(mainSlotLabel, activeWeapons.main)
        : activeWeapons.main;
      let localWepAcc = 0;
      const mainEnchants = (expandedMain as { enchants?: string[] }).enchants ?? [];
      for (const rawLine of [...mainEnchants, ...expandedMain.implicits, ...expandedMain.explicits]) {
        const clean = rawLine.replace(/\{[^}]*\}/g, '').trim();
        const mAcc = clean.match(/^\+?(\d+) to Accuracy Rating$/i);
        if (mAcc) localWepAcc += Number(mAcc[1]);
      }
      // Include unbaked local weapon runes (e.g. Greater Vision Rune: +120 Accuracy Rating, isLocalBaked=false)
      const runeDs = getPoe2RunesData();
      if (runeDs) {
        const unbakedRuneRes = evaluatePoe2UnbakedSocketedRunes(
          [{ slot: mainSlotLabel, item: expandedMain }],
          build.game,
          { datasetRunes: runeDs },
        );
        for (const entry of unbakedRuneRes.addedStatLines) {
          for (const rawLine of entry.lines) {
            const clean = rawLine.replace(/\{[^}]*\}/g, '').trim();
            const mAcc = clean.match(/^\+?(\d+) to Accuracy Rating$/i);
            if (mAcc) localWepAcc += Number(mAcc[1]);
          }
        }
      }
      const addedPhysFromAcc = Math.floor((localWepAcc * penAccPct) / 100);
      if (addedPhysFromAcc > 0) {
        baseMin.Physical += addedPhysFromAcc * effectiveness;
        baseMax.Physical += addedPhysFromAcc * effectiveness;
      }
    }
  }

  // PoE 2 Uptime Scaled Infernal Cry & Empowered / Ancestrally Boosted Attacks (`CalcOffence.lua:3458-3780`)
  const isPoe2ExertableMelee =
    build.game === 'poe2' &&
    isAttack &&
    ((flags & ModFlag.Melee) !== 0 || effectiveSkillTypeSet.has('melee') || effectiveSkillTypeSet.has('slam')) &&
    !effectiveSkillTypeSet.has('neverexertable') &&
    !effectiveSkillTypeSet.has('triggered') &&
    !effectiveSkillTypeSet.has('otherthingusesskill') &&
    activeNameLower !== 'mace strike';
  if (isPoe2ExertableMelee) {
    let infernalCryGem: { def: GemDefinition; level: number; quality: number; extraCdr: number; cdrMore: number } | undefined;
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      const icInst = grp.gems.find((g) => {
        if (!g.enabled) return false;
        const d = getGemById('poe2', g.gemId);
        return Boolean(d && d.name.en.trim().toLowerCase() === 'infernal cry');
      });
      if (icInst) {
        const icDef = getGemById('poe2', icInst.gemId)!;
        let extraCdr = 0;
        let cdrMore = 1;
        for (const sg of grp.gems) {
          if (!sg.enabled) continue;
          const sd = getGemById('poe2', sg.gemId);
          if (!sd || sd.category !== 'support') continue;
          for (const mod of sd.compiledMods ?? []) {
            if (mod.name !== 'CooldownRecovery' || typeof mod.value !== 'number') continue;
            if (mod.type === 'INC') extraCdr += mod.value;
            if (mod.type === 'MORE') cdrMore *= 1 + mod.value / 100;
          }
        }
        infernalCryGem = { def: icDef, level: icInst.level, quality: icInst.quality ?? 0, extraCdr, cdrMore };
        break;
      }
    }
    const fixedAttackTime = offHandAttackTimeMs ??
      (isShieldOffHandAttack && typeof activeSkillData?.attackTime === 'number' ? activeSkillData.attackTime : undefined);
    const estWepAps = fixedAttackTime && fixedAttackTime > 0
      ? 1000 / fixedAttackTime
      : weaponStats?.attacksPerSecond ?? 1.2;
    const estAtkSpd =
      estWepAps *
      (activeDef.attackSpeedMultiplier ?? 1) *
      Math.max(0.05, 1 + skillDb.sum('INC', 'Speed', flags, kwFlags) / 100) *
      skillDb.more('Speed', flags, kwFlags);
    let infernalUptime = 0;
    if (infernalCryGem) {
      const icLv = Math.min(40, Math.max(1, infernalCryGem.level));
      const lvEntry = resolveGemLevelEntry(infernalCryGem.def, icLv);
      const icCmods = lvEntry?.compiledMods ?? infernalCryGem.def.compiledMods ?? [];
      const basePerPower =
        (icCmods.find((m) => m.name === 'InfernalExtraFireDamageMultiplier' && typeof m.value === 'number')?.value as number | undefined) ??
        29 + icLv;
      const qualPerPower = Math.trunc(Math.max(0, infernalCryGem.quality) * 0.5);
      // PoB2 CalcPerform.lua:1413 & CalcOffence.lua:3504: InfernalExtraFireDamage = base + quality (not scaled by power/10)
      const infernalExtraFire = basePerPower + qualPerPower;
      const baseCd = typeof infernalCryGem.def.skillData?.cooldown === 'number' ? infernalCryGem.def.skillData.cooldown : 8;
      const cryDb = baseBuses.playerDb;
      const warcryKeywords = KeywordFlag.Warcry;
      const speedStats = ['WarcrySpeed', 'Speed'];
      const cdrStats = ['CooldownRecovery', 'WarcryCooldownRecovery', 'WarcryCooldownRecoveryRate'];
      const cryTree = getTreeForGame(build.game, build.tree.treeVersion);
      const crySmallPassiveMult = computeSmallPassiveEffectMultiplier(build.tree.allocatedNodeIds
        .map((id) => cryTree.nodes[id]).filter((node): node is PassiveNode => Boolean(node)));
      const passiveDbForSet = (weaponSet: number) => {
        const passiveDb = new ModDB();
        const shared = new Set(build.tree.allocatedNodeIds);
        const ids = weaponSet === 2 ? build.tree.weaponSet2NodeIds : build.tree.weaponSet1NodeIds;
        for (const id of new Set(ids)) {
          if (shared.has(id)) continue;
          const node = cryTree.nodes[id];
          if (!node) continue;
          const mods = parseModLines(build.tree.nodeOverrides?.[id]?.stats ?? node.stats, `Warcry passive: ${id}`);
          passiveDb.addMods(node.kind === 'small' && !node.ascendancyId
            ? scaleSmallPassiveMods(mods, crySmallPassiveMult) : mods);
        }
        return passiveDb;
      };
      const activePassives = passiveDbForSet(build.activeWeaponSet);
      // SkillsTab:GetSocketGroupWeaponSet uses the active weapon set for a
      // group enabled in both sets, or its explicitly selected set otherwise.
      const cryWeaponSets = build.skills.find((grp) => grp.enabled && grp.gems.some(
        (gem) => gem.enabled && gem.gemId === infernalCryGem!.def.id))?.weaponSets;
      const cryWeaponSet = cryWeaponSets?.includes(build.activeWeaponSet) || !cryWeaponSets?.length
        ? build.activeWeaponSet : cryWeaponSets[0]!;
      const passives = passiveDbForSet(cryWeaponSet);
      const warcrySpdInc = cryDb.sum('INC', speedStats, 0, warcryKeywords) -
        activePassives.sum('INC', speedStats, 0, warcryKeywords) + passives.sum('INC', speedStats, 0, warcryKeywords);
      const cdrInc = cryDb.sum('INC', cdrStats, 0, warcryKeywords) + infernalCryGem.extraCdr -
        activePassives.sum('INC', cdrStats, 0, warcryKeywords) + passives.sum('INC', cdrStats, 0, warcryKeywords);
      const hasWarcryNoCooldown = skillDb.flag('WarcryNoCooldown');
      const rawIcCd = baseCd / Math.max(0.1, (1 + cdrInc / 100) * infernalCryGem.cdrMore);
      const effIcCd = hasWarcryNoCooldown ? 0 : Math.ceil(rawIcCd / 0.033 - 1e-9) * 0.033;
      const effIcCast = 0.8 / Math.max(0.1, 1 + warcrySpdInc / 100);
      // PoB2 CalcPerform.lua:2201-2211 & CalcOffence.lua:3487,3505:
      // baseEmpowers = floor(min(warcryPower, 50) / 10); Boss/Pinnacle grants 20 WarcryPower (2 empowers), Normal=0.
      // When baseEmpowers > 0, add ExtraEmpoweredAttacks (`Echoing Cry` / tree). WarcryMaxHit (`warcryMode=MAX`) forces 100%.
      const isWarcryMaxHit = Boolean(
        skillDb.flag('Condition:WarcryMaxHit') ||
          skillDb.getEvalContext().conditions.WarcryMaxHit ||
          String(build.config.rawInputs?.warcryMode ?? '').toUpperCase() === 'MAX',
      );
      const warcryPowerOverride = skillDb.override('WarcryPower');
      const baseBossPower = build.config.enemyIsBoss !== 'None' ? 20 : 0;
      const rawWarcryPower =
        warcryPowerOverride !== null
          ? warcryPowerOverride
          : Math.max(
              (baseBossPower + skillDb.sum('BASE', 'WarcryPower')) *
                Math.max(0, 1 + skillDb.sum('INC', 'WarcryPower') / 100),
              skillDb.sum('BASE', 'MinimumWarcryPower'),
            );
      const basePowerEmpowers = Math.floor(Math.min(50, Math.max(0, rawWarcryPower)) / 10);
      const directInfernalEmpowers = skillDb.sum('BASE', 'NumInfernalEmpowers');
      const totalEmpowers =
        basePowerEmpowers + directInfernalEmpowers > 0
          ? (basePowerEmpowers +
              directInfernalEmpowers +
              skillDb.sum('BASE', 'ExtraEmpoweredAttacks')) *
            skillDb.more('ExtraEmpoweredAttacks')
          : 0;
      const storedUses = Math.max(1, 1 + skillDb.sum('BASE', 'AdditionalCooldownUses'));
      infernalUptime = isWarcryMaxHit
        ? 1
        : estAtkSpd > 0 && totalEmpowers > 0
          ? Math.min(1, Math.min((totalEmpowers / estAtkSpd) / Math.max(0.1, effIcCd + effIcCast), 1) * storedUses)
          : 0;
      const scaledFireGain = infernalExtraFire * infernalUptime;
      if (scaledFireGain > 0) {
        skillDb.addMod({
          name: 'DamageGainAsFire',
          type: 'BASE',
          value: scaledFireGain,
          flags: ModFlag.Melee,
          keywordFlags: 0,
          source: 'Uptime Scaled Infernal Cry',
        });
      }
    }
    const maxEmpFlag =
      skillDb.flag('MaxBoostedUptimeRatio', flags, kwFlags) ||
      skillDb.flag('MaxEmpoweredUptimeRatio', flags, kwFlags);
    const fowCd = skillDb.sum('BASE', 'FistOfWarCooldown', flags, kwFlags);
    const isSlamBoostEligible =
      effectiveSkillTypeSet.has('slam') &&
      // A slam's secondary projectile does not inherit its melee boost.
      !((flags & ModFlag.Projectile) !== 0 && (flags & ModFlag.Melee) === 0) &&
      !effectiveSkillTypeSet.has('vaal') &&
      !effectiveSkillTypeSet.has('otherthingusesskill');
    const fowUptime =
      fowCd > 0 && estAtkSpd > 0 && isSlamBoostEligible ? Math.min(1, (1 / estAtkSpd) / fowCd) : 0;
    const hasAncestralEmpowerment =
      isSlamBoostEligible && skillDb.flag('AncestralEmpowerment', flags, kwFlags);
    const maximumAncestralHit = (hasAncestralEmpowerment || (isSlamBoostEligible && fowCd > 0)) && Boolean(
      skillDb.getEvalContext().conditions.WarcryMaxHit ||
      String(build.config.rawInputs?.warcryMode ?? '').toUpperCase() === 'MAX');
    const ancestralUptime = skillDb.flag('MaxBoostedUptimeRatio', flags, kwFlags) || maximumAncestralHit
      ? 1
      : hasAncestralEmpowerment
        ? Math.min(1, 0.5 + fowUptime)
        : fowUptime;
    const empoweredUptime = maxEmpFlag ? 1 : Math.max(infernalUptime, ancestralUptime);
    if (empoweredUptime > 0) {
      const empInc = skillDb.sum('INC', ['EmpoweredIncrease', 'ExertIncrease'], flags, kwFlags);
      if (empInc !== 0) {
        skillDb.addMod({
          name: 'Damage',
          type: 'INC',
          value: empInc * empoweredUptime,
          flags: ModFlag.Attack,
          keywordFlags: 0,
          source: 'Uptime Scaled Empowered Attacks',
        });
      }
    }
    if (ancestralUptime > 0) {
      const ancInc = skillDb.sum('INC', 'AncestralBoostIncrease', flags, kwFlags);
      if (ancInc !== 0) {
        skillDb.addMod({
          name: 'Damage',
          type: 'INC',
          value: ancInc * ancestralUptime,
          flags: ModFlag.Attack,
          keywordFlags: 0,
          source: 'Uptime Scaled Ancestrally Boosted Attacks',
        });
      }
      // PoE 2 Ancestral Boost (`CalcOffence.lua:3691-3712`): only apply MORE damage when AncestralBoostMoreDamage or
      // Fist of War III (`Multiplier:AncestralBoostEffect`) grants it, and never inflate `showAverage` single-hit display (e.g. Sunder).
      const ancBoostEffExtra = skillDb.sum('BASE', 'Multiplier:AncestralBoostEffect', flags, kwFlags);
      const ancExplicitMore = skillDb.sum('BASE', 'AncestralBoostMoreDamage', flags, kwFlags);
      const ancMoreBase =
        ancExplicitMore > 0
          ? ancExplicitMore
          : (maximumAncestralHit || ancBoostEffExtra > 0) && !activeSkillData?.showAverage
            ? 30 * (1 + ancBoostEffExtra)
            : 0;
      if (ancMoreBase > 0) {
        skillDb.addMod({
          name: 'Damage',
          type: 'MORE',
          value: Math.round(ancMoreBase * ancestralUptime * 100) / 100,
          flags: ModFlag.Attack,
          keywordFlags: 0,
          source: 'Uptime Scaled Ancestral Boost',
        });
      }
    }
  }

  // Step B: Full PoE Conversion & Gain-as-Extra Pipeline (Physical -> Lightning -> Cold -> Fire -> Chaos)
  // PoE 2 strictly separates Conversion from Gain-as-Extra (Gained damage NEVER re-converts or double-dips into further Gains!)
  const DMG_BIT: Record<DamageType, number> = {
    Physical: 1,
    Lightning: 2,
    Cold: 4,
    Fire: 8,
    Chaos: 16,
  };
  const ELE_MASK = DMG_BIT.Lightning | DMG_BIT.Cold | DMG_BIT.Fire;
  const packets: Record<DamageType, Map<number, [number, number]>> = {
    Physical: new Map(),
    Lightning: new Map(),
    Cold: new Map(),
    Fire: new Map(),
    Chaos: new Map(),
  };
  const poe2GainPackets: Record<DamageType, Map<number, [number, number]>> = {
    Physical: new Map(),
    Lightning: new Map(),
    Cold: new Map(),
    Fire: new Map(),
    Chaos: new Map(),
  };
  const addPacketTo = (
    dest: Record<DamageType, Map<number, [number, number]>>,
    target: DamageType,
    mask: number,
    mn: number,
    mx: number,
  ) => {
    if (mn <= 0 && mx <= 0) return;
    const prev = dest[target].get(mask);
    if (prev) {
      prev[0] += mn;
      prev[1] += mx;
    } else {
      dest[target].set(mask, [mn, mx]);
    }
  };
  const addPacket = (target: DamageType, mask: number, mn: number, mx: number) =>
    addPacketTo(packets, target, mask, mn, mx);
  const addGainPacket = (target: DamageType, mask: number, mn: number, mx: number) =>
    addPacketTo(build.game === 'poe2' ? poe2GainPackets : packets, target, mask, mn, mx);
  for (const dt of DAMAGE_TYPES) {
    addPacket(dt, DMG_BIT[dt], baseMin[dt], baseMax[dt]);
  }

  if (build.game === 'poe1' && isAttack && skillDb.flag('AvatarOfFire', flags, kwFlags)) {
    for (const type of ['Physical', 'Lightning', 'Cold']) {
      const stat = `${type}DamageConvertToFire`;
      const existing = skillDb.calcStat(stat).sources.some((source) => /avatar of fire/i.test(source.source));
      if (!existing) skillDb.addMod({ name: stat, type: 'BASE', value: 50,
        flags: 0, keywordFlags: 0, source: 'Keystone: Avatar of Fire' });
    }
  }
  const embitterOnlyCold = skillDb.flag('DamageGainIsOnlyCold', flags, kwFlags);

  const applyConversionStage = (
    source: DamageType,
    targets: readonly DamageType[],
    convModPrefix: string,
    gainModPrefix?: string,
  ) => {
    const srcEntries = [...packets[source].entries()];
    if (srcEntries.length === 0) return;
    const skillConvs = targets.map((t) => Math.max(0, skillDb.sum('BASE', `Skill${convModPrefix}${t}`, flags, kwFlags)));
    const skillConvSum = skillConvs.reduce((a, b) => a + b, 0);
    const skillScale = skillConvSum > 100 ? 100 / skillConvSum : 1;
    const scaledSkillConvs = skillConvs.map((v) => v * skillScale);
    const remForDb = Math.max(0, 100 - Math.min(100, skillConvSum));

    const dbConvs = targets.map((t) => Math.max(0, skillDb.sum('BASE', `${convModPrefix}${t}`, flags, kwFlags)));
    const dbConvSum = dbConvs.reduce((a, b) => a + b, 0);
    const dbScale = dbConvSum > remForDb && dbConvSum > 0 ? remForDb / dbConvSum : 1;

    const convPcts = targets.map((_, i) => scaledSkillConvs[i]! + dbConvs[i]! * dbScale);
    const convSum = convPcts.reduce((a, b) => a + b, 0);
    const convScale = convSum > 100 ? 100 / convSum : 1;
    const rawGainPcts = gainModPrefix
      ? targets.map((t) =>
          Math.max(
            0,
            skillDb.sum('BASE', `${gainModPrefix}${t}`, flags, kwFlags) +
              (build.game === 'poe1' && skillDb.flag('CastOnCrit') && t === 'Chaos'
                ? skillDb.sum('BASE', 'NonChaosDamageGainAsChaos', flags, kwFlags) : 0) +
              skillDb.sum('BASE', `Skill${gainModPrefix}${t}`, flags, kwFlags),
          ),
        )
      : targets.map(() => 0);
    const gainSum = rawGainPcts.reduce((a, b) => a + b, 0);
    const gainPcts = embitterOnlyCold
      ? targets.map((t) => (t === 'Cold' ? gainSum : 0))
      : rawGainPcts;
    if (convSum <= 0 && gainSum <= 0) return;

    const totalConvFrac = Math.min(1, (convSum * convScale) / 100);
    const remainingFrac = Math.max(0, 1 - totalConvFrac);
    packets[source].clear();

    for (const [mask, [mn, mx]] of srcEntries) {
      if (remainingFrac > 0) {
        addPacket(source, mask, mn * remainingFrac, mx * remainingFrac);
      }
      targets.forEach((target, i) => {
        const cFrac = (convPcts[i]! * convScale) / 100;
        const gFrac = gainPcts[i]! / 100;
        const nextMask = build.game === 'poe1' ? mask | DMG_BIT[target] : DMG_BIT[target];
        if (cFrac > 0) {
          addPacket(target, nextMask, mn * cFrac, mx * cFrac);
        }
        if (gFrac > 0) {
          addGainPacket(target, nextMask, mn * gFrac, mx * gFrac);
        }
      });
    }
  };

  if (build.game === 'poe2') {
    // Upstream PoB 2 CalcOffence.lua:141-175 (`calcConvertedDamage` -> `calcGainedDamage`):
    // All damage conversions resolve first; type-specific `Gain as Extra` then scales post-conversion amounts only.
    applyConversionStage('Physical', ['Lightning', 'Cold', 'Fire', 'Chaos'], 'PhysicalDamageConvertTo');
    applyConversionStage('Lightning', ['Cold', 'Fire', 'Chaos'], 'LightningDamageConvertTo');
    applyConversionStage('Cold', ['Fire', 'Chaos'], 'ColdDamageConvertTo');
    applyConversionStage('Fire', ['Chaos'], 'FireDamageConvertTo');
    const poe2GainStages: ReadonlyArray<readonly [DamageType, readonly DamageType[], string]> = [
      ['Physical', ['Lightning', 'Cold', 'Fire', 'Chaos'], 'PhysicalDamageGainAs'],
      ['Lightning', ['Cold', 'Fire', 'Chaos'], 'LightningDamageGainAs'],
      ['Cold', ['Fire', 'Chaos'], 'ColdDamageGainAs'],
      ['Fire', ['Chaos'], 'FireDamageGainAs'],
    ];
    for (const [source, targets, gainModPrefix] of poe2GainStages) {
      const srcEntries = [...packets[source].entries()];
      if (srcEntries.length === 0) continue;
      const rawGainPcts = targets.map((t) =>
        Math.max(
          0,
          skillDb.sum('BASE', `${gainModPrefix}${t}`, flags, kwFlags) +
            skillDb.sum('BASE', `Skill${gainModPrefix}${t}`, flags, kwFlags),
        ),
      );
      const gainSum = rawGainPcts.reduce((a, b) => a + b, 0);
      if (gainSum <= 0) continue;
      const gainPcts = embitterOnlyCold ? targets.map((t) => (t === 'Cold' ? gainSum : 0)) : rawGainPcts;
      for (const [, [mn, mx]] of srcEntries) {
        targets.forEach((target, i) => {
          const gFrac = gainPcts[i]! / 100;
          if (gFrac > 0) {
            addGainPacket(target, DMG_BIT[target], mn * gFrac, mx * gFrac);
          }
        });
      }
    }
  } else {
    applyConversionStage('Physical', ['Lightning', 'Cold', 'Fire', 'Chaos'], 'PhysicalDamageConvertTo', 'PhysicalDamageGainAs');
    applyConversionStage('Lightning', ['Cold', 'Fire', 'Chaos'], 'LightningDamageConvertTo', 'LightningDamageGainAs');
    applyConversionStage('Cold', ['Fire', 'Chaos'], 'ColdDamageConvertTo', 'ColdDamageGainAs');
    applyConversionStage('Fire', ['Chaos'], 'FireDamageConvertTo', 'FireDamageGainAs');
  }

  // Elemental Damage Gain as Extra Fire / Cold / Lightning / Chaos (PoE 2 RC-1: 7+ builds!)
  for (const destType of ['Fire', 'Cold', 'Lightning', 'Chaos'] as const) {
    const eleExtraPct = skillDb.sum('BASE', `ElementalDamageGainAs${destType}`, flags, kwFlags);
    if (eleExtraPct <= 0) continue;
    const frac = eleExtraPct / 100;
    const targetType: DamageType = embitterOnlyCold ? 'Cold' : destType;
    for (const el of ['Lightning', 'Cold', 'Fire'] as const) {
      for (const [mask, [mn, mx]] of packets[el].entries()) {
        const nextMask = build.game === 'poe1' ? mask | DMG_BIT[targetType] : DMG_BIT[targetType];
        addGainPacket(targetType, nextMask, mn * frac, mx * frac);
      }
    }
  }

  // Generic "Gain X% of Damage as Extra Physical/Fire/Cold/Lightning/Chaos/Random Element Damage" (including SkillDamageGainAs* & Embitter)
  const randomEleExtra =
    skillDb.sum('BASE', ['DamageGainAsRandom', 'DamageGainAsRandomElement', 'SkillDamageGainAsRandomElement'], flags, kwFlags) / 3;
  const rawGenericExtraPcts: Record<DamageType, number> = {
    Physical: skillDb.sum('BASE', ['DamageGainAsPhysical', 'SkillDamageGainAsPhysical'], flags, kwFlags),
    Fire: skillDb.sum('BASE', ['DamageGainAsFire', 'SkillDamageGainAsFire'], flags, kwFlags) + randomEleExtra,
    Cold: skillDb.sum('BASE', ['DamageGainAsCold', 'SkillDamageGainAsCold'], flags, kwFlags) + randomEleExtra,
    Lightning: skillDb.sum('BASE', ['DamageGainAsLightning', 'SkillDamageGainAsLightning'], flags, kwFlags) + randomEleExtra,
    Chaos: skillDb.sum('BASE', ['DamageGainAsChaos', 'SkillDamageGainAsChaos'], flags, kwFlags),
  };
  const totalGenericExtraSum =
    rawGenericExtraPcts.Physical +
    rawGenericExtraPcts.Fire +
    rawGenericExtraPcts.Cold +
    rawGenericExtraPcts.Lightning +
    rawGenericExtraPcts.Chaos;
  const genericExtraPcts: Record<DamageType, number> = embitterOnlyCold
    ? { Physical: 0, Fire: 0, Cold: totalGenericExtraSum, Lightning: 0, Chaos: 0 }
    : rawGenericExtraPcts;
  if (totalGenericExtraSum > 0) {
    let totalPreMin = 0;
    let totalPreMax = 0;
    for (const dt of DAMAGE_TYPES) {
      for (const [mn, mx] of packets[dt].values()) {
        totalPreMin += mn;
        totalPreMax += mx;
      }
    }
    for (const target of DAMAGE_TYPES) {
      const pct = genericExtraPcts[target];
      if (pct > 0) {
        const extraFrac = pct / 100;
        addGainPacket(target, DMG_BIT[target], totalPreMin * extraFrac, totalPreMax * extraFrac);
      }
    }
  }

  // PoE 2 Archmage: Gain X% of ALL Damage as Extra Fire/Cold/Lightning/Chaos per 100 Maximum Mana (Non-Channelling Spells)
  const isChannellingSkill = activeDef.tags.some((t) => t.toLowerCase() === 'channelling');
  if (!isAttack && !isChannellingSkill && _defence.mana >= 100) {
    const manaHundreds = Math.floor(_defence.mana / 100);
    let totalPreMin = 0;
    let totalPreMax = 0;
    for (const dt of DAMAGE_TYPES) {
      for (const [mn, mx] of packets[dt].values()) {
        totalPreMin += mn;
        totalPreMax += mx;
      }
    }
    let appliedPerMana100 = false;
    for (const target of ['Fire', 'Cold', 'Lightning', 'Chaos'] as const) {
      const per100 = skillDb.sum('BASE', `SpellGainAs${target}PerMana100`, flags, kwFlags);
      if (per100 > 0) {
        appliedPerMana100 = true;
        const extraFrac = (per100 * manaHundreds) / 100;
        addGainPacket(target, DMG_BIT[target], totalPreMin * extraFrac, totalPreMax * extraFrac);
      }
    }
    const hasArchmageGainCmod = skillDb
      .calcStat('DamageGainAsLightning', flags, kwFlags)
      .sources.some((s) => s.source.toLowerCase().includes('archmage'));
    if (!appliedPerMana100 && !hasArchmageGainCmod && build.game === 'poe2' && archmageLevel > 0) {
      const am2 = computeArchmageBonus('poe2', _defence.mana, archmageLevel);
      if (am2.gainAsExtraLightningPct > 0) {
        const extraFrac = am2.gainAsExtraLightningPct / 100;
        addGainPacket('Lightning', DMG_BIT.Lightning, totalPreMin * extraFrac, totalPreMax * extraFrac);
      }
    }
  }

  if (build.game === 'poe2') {
    for (const dt of DAMAGE_TYPES) {
      for (const [mask, [mn, mx]] of poe2GainPackets[dt].entries()) {
        addPacket(dt, mask, mn, mx);
      }
    }
  }

  const finalBaseMin: Record<DamageType, number> = { Physical: 0, Lightning: 0, Cold: 0, Fire: 0, Chaos: 0 };
  const finalBaseMax: Record<DamageType, number> = { Physical: 0, Lightning: 0, Cold: 0, Fire: 0, Chaos: 0 };
  const finalBaseAvg: Record<DamageType, number> = { Physical: 0, Lightning: 0, Cold: 0, Fire: 0, Chaos: 0 };
  for (const dt of DAMAGE_TYPES) {
    for (const [mn, mx] of packets[dt].values()) {
      finalBaseMin[dt] += mn;
      finalBaseMax[dt] += mx;
    }
    finalBaseAvg[dt] = (finalBaseMin[dt] + finalBaseMax[dt]) / 2;
  }


  // Step C: Enemy mitigation & DamageTaken from groupEnemyDb (with Double & Triple Damage + High-Impact Mine aura)
  const ruleset = getRuleset(build.game);
  let highImpactMineDd = 0;
  let mineNearbyTakenInc = 0;
  if (build.game === 'poe1') {
    const isMineEarly =
      effectiveSkillTypeSet.has('mine') ||
      effectiveSkillTypeSet.has('remotemined') ||
      activeDef.tags.some((t) => t.toLowerCase() === 'mine');
    const minePerDd = groupEnemyDb.sum('BASE', 'SelfDoubleDamageChance', flags, kwFlags);
    const rawCfgMines =
      build.config.rawInputs?.multiplierActiveMines ??
      build.config.rawInputs?.activeMineCount ??
      (isMineEarly ? build.config.rawInputs?.multiplierMineDetonatedRecently : undefined);
    const parsedCfgMines = rawCfgMines !== undefined ? Number(rawCfgMines) : 0;
    const maxActiveMines = Math.max(1, 15 + Math.round(skillDb.sum('BASE', 'ActiveMineLimit', flags, kwFlags)));
    const effMines =
      Number.isFinite(parsedCfgMines) && parsedCfgMines > 0
        ? Math.min(maxActiveMines, Math.max(1, parsedCfgMines))
        : 0;
    if (minePerDd > 0 && effMines > 0) {
      const mineAuraMult = Math.max(0, 1 + skillDb.sum('INC', ['MineAuraEffect', 'AuraEffect'], flags, kwFlags) / 100);
      highImpactMineDd = Math.floor(minePerDd * effMines * mineAuraMult + 1e-9);
    }
    const mineTakenCap = skillDb.sum('BASE', 'MineNearbyEnemyDmgTakenCap', flags, kwFlags);
    if (mineTakenCap > 0 && effMines > 0) {
      mineNearbyTakenInc = Math.min(mineTakenCap, effMines * 2);
    }
  }
  const baseDoubleDamagePct = skillDb.sum('BASE', 'DoubleDamageChance', flags, kwFlags) + highImpactMineDd;
  const hasEleSkillTriple =
    skillDb.flag('TripleDamageElementalSkill') &&
    ((kwFlags & (KeywordFlag.Fire | KeywordFlag.Cold | KeywordFlag.Lightning)) !== 0 ||
      activeDef.tags.some((t) => /^(fire|cold|lightning|elemental|prismatic)$/i.test(t)));
  const baseTripleDamagePct =
    (hasEleSkillTriple ? 100 : 0) +
    skillDb.sum('BASE', 'TripleDamageChance', flags, kwFlags) +
    groupEnemyDb.sum('BASE', 'SelfTripleDamageChance', flags, kwFlags);

  // DamageTakenConsecratedGround applies ONLY when the ENEMY is on Consecrated Ground (not player-only conditionOnConsecratedGround!).
  const enemyOnConsecGround = Boolean(
    (build.game === 'poe1' ? groupEnemyDb.flag('Condition:OnConsecratedGround')
      : groupEnemyDb.getEvalContext().conditions.OnConsecratedGround) ||
      skillDb.getEvalContext().conditions.EnemyOnConsecratedGround ||
      build.config.rawInputs?.conditionEnemyOnConsecratedGround,
  );
  const consecGroundTakenInc = enemyOnConsecGround
    ? Math.floor(
        groupEnemyDb.sum('INC', 'DamageTakenConsecratedGround') *
          Math.max(0, 1 + skillDb.sum('INC', 'ConsecratedGroundEffect') / 100) +
          1e-9,
      )
    : 0;
  const yokePerAilment = skillDb.sum('BASE', 'EnemyDamageTakenPerAilmentType', flags, kwFlags);
  let yokeTakenInc = 0;
  if (yokePerAilment > 0) {
    const pConds = skillDb.getEvalContext().conditions;
    const eConds = groupEnemyDb.getEvalContext().conditions;
    let ailmentTypes = 0;
    for (const [pKey, eKey] of [
      ['EnemyIgnited', 'Ignited'],
      ['EnemyChilled', 'Chilled'],
      ['EnemyFrozen', 'Frozen'],
      ['EnemyShocked', 'Shocked'],
      ['EnemyBleeding', 'Bleeding'],
      ['EnemyPoisoned', 'Poisoned'],
      ['EnemyScorched', 'Scorched'],
      ['EnemyBrittle', 'Brittle'],
      ['EnemySapped', 'Sapped'],
    ] as const) {
      if (pConds[pKey] || eConds[eKey]) ailmentTypes++;
    }
    yokeTakenInc = yokePerAilment * ailmentTypes;
  }
  const enemyGlobalDmgTakenInc =
    groupEnemyDb.sum('INC', 'DamageTaken', flags, kwFlags) +
    ((flags & ModFlag.Projectile) !== 0 ? groupEnemyDb.sum('INC', 'ProjectileDamageTaken', flags, kwFlags) : 0) +
    ((flags & ModFlag.Area) !== 0 ? groupEnemyDb.sum('INC', 'AreaDamageTaken', flags, kwFlags) : 0) +
    consecGroundTakenInc +
    yokeTakenInc +
    mineNearbyTakenInc;
  const enemyGlobalDmgTakenMore = groupEnemyDb.more('DamageTaken', flags, kwFlags);
  const curseEleRes = groupEnemyDb.sum('BASE', 'ElementalResist', flags, kwFlags);
  if (build.game === 'poe1' && isAttack && skillDb.flag('ElementalEquilibrium')) {
    const hitElements = (['Fire', 'Cold', 'Lightning'] as const).filter((element) =>
      build.config.rawInputs?.[`enemyConditionHitBy${element}Damage`] === true);
    if (hitElements.length > 0) {
      for (const element of ['Fire', 'Cold', 'Lightning'] as const) {
        if (hitElements.includes(element)) continue;
        const priorExposure = Math.max(0, ...groupEnemyDb.calcStat(`${element}Resist`).sources
          .filter((source) => source.type === 'BASE' && typeof source.value === 'number' &&
            source.value < 0 && /exposure/i.test(source.source)).map((source) => -Number(source.value)));
        if (priorExposure < 25) groupEnemyDb.addMod({ name: `${element}Resist`, type: 'BASE',
          value: priorExposure - 25, flags: 0, keywordFlags: 0, source: 'Elemental Equilibrium Exposure' });
      }
    }
  }
  // PoE 2 Exposure (`CalcPerform.lua:3478-3509`): take the SINGLE strongest Fire/Cold/LightningExposure source
  // (never sum stacking sources like Primal Strikes 50 + Lightning Exposure Support 20!), then scale by ExposureEffect & boss -50% ExposureEffectOnSelf.
  // Also normalize raw Fire/Cold/LightningResist BASE < 0 injected directly by main-skill Exposure gems (e.g. Frost Bomb as main skill!).
  if (build.game === 'poe2' && (activeNameLower === 'frost bomb' || activeNameLower === 'primal strikes')) {
    const els: ReadonlyArray<'Fire' | 'Cold' | 'Lightning'> = ['Fire', 'Cold', 'Lightning'];
    const mainSkillSrc = `Skill: ${activeDef.name.en}`;
    for (const el of els) {
      const stName = `${el}Resist`;
      for (const s of groupEnemyDb.calcStat(stName).sources) {
        if (s.type === 'BASE' && typeof s.value === 'number' && s.value < 0 && s.source === mainSkillSrc) {
          groupEnemyDb.addMod({ name: stName, type: 'BASE', value: -s.value, flags: 0, keywordFlags: 0, source: `Normalize Main Exposure (${activeDef.name.en})` });
          groupEnemyDb.addMod({ name: `${el}Exposure`, type: 'MAX', value: Math.abs(s.value), flags: 0, keywordFlags: 0, source: mainSkillSrc });
        }
      }
    }
  }
  const resolvePoe2Exposure = (el: 'Fire' | 'Cold' | 'Lightning'): number => {
    if (build.game !== 'poe2') return 0;
    const expSources = groupEnemyDb.calcStat(`${el}Exposure`).sources;
    let rawExp = Math.max(0, groupEnemyDb.max(`${el}Exposure`) ?? 0);
    for (const s of expSources) {
      if ((s.type === 'BASE' || s.type === 'MAX') && typeof s.value === 'number' && s.value > rawExp) {
        rawExp = s.value;
      }
    }
    if (rawExp <= 0) return 0;
    const extraExp =
      groupEnemyDb.sum('BASE', ['ExtraExposure', `Extra${el}Exposure`]) +
      skillDb.sum('BASE', ['ExtraExposure', `Extra${el}Exposure`]);
    const expEffInc =
      skillDb.sum('INC', ['ExposureEffect', `${el}ExposureEffect`]) +
      groupEnemyDb.sum('INC', ['ExposureEffect', `${el}ExposureEffect`]);
    const expOnSelfMore = groupEnemyDb.more('ExposureEffectOnSelf');
    return Math.floor((rawExp + extraExp) * Math.max(0, 1 + expEffInc / 100) * expOnSelfMore + 1e-9);
  };
  const poe2FireExp = resolvePoe2Exposure('Fire');
  const poe2ColdExp = resolvePoe2Exposure('Cold');
  const poe2LightExp = resolvePoe2Exposure('Lightning');
  // Exposure changes enemy resistance for both hits and damage over time.
  for (const [element, magnitude] of [['Fire', poe2FireExp], ['Cold', poe2ColdExp], ['Lightning', poe2LightExp]] as const) {
    if (magnitude > 0) groupEnemyDb.addMod({ name: `${element}Resist`, type: 'BASE', value: -magnitude,
      flags: 0, keywordFlags: 0, source: `${element} Exposure` });
  }
  const curseFireRes = curseEleRes + groupEnemyDb.sum('BASE', 'FireResist', flags, kwFlags);
  const curseColdRes = curseEleRes + groupEnemyDb.sum('BASE', 'ColdResist', flags, kwFlags);
  const curseLightRes = curseEleRes + groupEnemyDb.sum('BASE', 'LightningResist', flags, kwFlags);
  const curseChaosRes = groupEnemyDb.sum('BASE', 'ChaosResist', flags, kwFlags);

  // Step D: Accuracy / Hit Chance (exact PoE 1 & PoE 2 PoB formulas incl. Enemy Blind & AccuracyVsEnemy)
  let hitChance = 100;
  const cannotBeEvaded =
    skillDb.flag('HitsCantBeEvaded', flags, kwFlags) ||
    skillDb.flag('CannotBeEvaded', flags, kwFlags) ||
    Boolean(activeSkillData?.cannotBeEvaded) || isNonWeaponAttack;
  const canExceedHitChance =
    build.game === 'poe2' &&
    isAttack &&
    (skillDb.flag('HitChanceCanExceed100', flags, kwFlags) ||
      skillDb.flag('Condition:HitChanceCanExceed100', flags, kwFlags));
  if (isAttack && (!cannotBeEvaded || canExceedHitChance)) {
    let accuracy = Math.max(
      1,
      skillDb.calcStat('Accuracy', flags, kwFlags).total * skillDb.more('AccuracyVsEnemy', flags, kwFlags),
    );
    // PoE 2 Accuracy distance falloff (`CalcOffence.lua:2715-2731`: AccuracyFalloffStart=20, End=90, MaxPenalty=90%)
    if (build.game === 'poe2' && !skillDb.flag('NoAccuracyDistancePenalty', flags, kwFlags)) {
      const rawEnemyDist = Number(
        build.config.rawInputs?.enemyDistance ??
          build.config.rawInputs?.projectileDistance ??
          build.config.rawInputs?.enemyDistancePlaceholder ??
          20,
      );
      const distUnits = Number.isFinite(rawEnemyDist) ? rawEnemyDist : 20;
      const distCapped = Math.max(20, Math.min(90, distUnits));
      if (distCapped > 20) {
        const penMod =
          Math.max(0, 1 + skillDb.sum('INC', 'AccuracyPenalty', flags, kwFlags) / 100) *
          skillDb.more('AccuracyPenalty', flags, kwFlags);
        const maxPenPct = Math.floor(90 * penMod);
        const accPenaltyFactor = Math.max(0.05, 1 - ((distCapped - 20) / 70) * (maxPenPct / 100));
        accuracy = Math.max(1, Math.floor(accuracy * accPenaltyFactor));
      }
    }
    const enemyEvaBase = Math.max(0, build.config.enemyEvasion + groupEnemyDb.sum('BASE', 'Evasion'));
    const enemyBlindMult =
      (build.config.enemyBlinded ||
        groupEnemyDb.getEvalContext().conditions.Blinded ||
        skillDb.getEvalContext().conditions.EnemyBlinded)
        ? Math.max(0.1, 1 - 0.2 * Math.max(0, 1 + skillDb.sum('INC', 'BlindEffect') / 100))
        : 1;
    const enemyEva = Math.max(
      1,
      enemyEvaBase *
        Math.max(0.1, 1 + groupEnemyDb.sum('INC', 'Evasion') / 100) *
        groupEnemyDb.more('Evasion') *
        enemyBlindMult,
    );
    const hitChanceMod =
      Math.max(0, 1 + skillDb.sum('INC', 'HitChance', flags, kwFlags) / 100) *
      skillDb.more('HitChance', flags, kwFlags);
    const rawHitChance =
      build.game === 'poe2'
        ? ((accuracy * 1.25) / (accuracy + enemyEva * 0.3)) * 100
        : (accuracy / (accuracy + Math.pow(enemyEva / 5, 0.9))) * 125;
    if (!cannotBeEvaded) {
      hitChance = Math.min(100, Math.max(5, Math.round(rawHitChance) * hitChanceMod));
    }
    if (canExceedHitChance) {
      const hasAscCriticalStrike = skillDb
        .calcStat('BaseCritChance', flags, kwFlags)
        .sources.some((s) => s.source === 'Ascendancy: Critical Strike');
      const uncappedHitChance = Math.max(
        hitChance,
        Math.max(5, Math.round(rawHitChance)) * hitChanceMod,
      );
      if (!hasAscCriticalStrike && uncappedHitChance > 100) {
        skillDb.setMultiplier('ExcessHitChance', Math.round((uncappedHitChance - 100) * 100) / 100);
      }
    }
  }

  // Precise Technique & Point Blank (PoE 1)
  if (build.game === 'poe1' && isAttack) {
    const ptMorePct = skillDb.sum('BASE', 'PreciseTechniqueMorePct', flags, kwFlags);
    if (ptMorePct > 0) {
      const accCheck = skillDb.calcStat('Accuracy', flags, kwFlags).total;
      if (accCheck > _defence.life) {
        skillDb.addMod({
          name: 'Damage',
          type: 'MORE',
          value: ptMorePct,
          flags: ModFlag.Attack,
          keywordFlags: 0,
          source: 'Precise Technique',
        });
      }
    }
    if (skillDb.flag('FarShot', flags, kwFlags) && (flags & ModFlag.Projectile) !== 0) {
      // Historical builds may resolve to a newer static tree when their exact
      // tree is unavailable; the pre-3.25 Far Shot keyword still uses its old ramp.
      const treeVersion = build.tree.treeVersion.match(/^(\d+)[_.](\d+)/);
      const legacyFarShot = !skillDb.flag('FarShotModern') ||
        (treeVersion !== null && Number(treeVersion[1]) === 3 && Number(treeVersion[2]) < 25);
      skillDb.setCondition('LegacyFarShot', legacyFarShot);
      const projDist = Number(build.config.rawInputs?.projectileDistance ?? 0);
      if (legacyFarShot && projDist > 0) {
        let fsMore = 0;
        if (projDist <= 10) fsMore = -20;
        else if (projDist <= 25) fsMore = -20 * (1 - (projDist - 10) / 15);
        else fsMore = 60 * Math.min(1, (projDist - 25) / 45);
        if (fsMore !== 0) {
          skillDb.addMod({
            name: 'Damage',
            type: 'MORE',
            value: Math.round(fsMore * 100) / 100,
            flags: ModFlag.Attack | ModFlag.Hit | ModFlag.Projectile,
            keywordFlags: 0,
            source: 'Far Shot',
          });
        }
      }
    }
    if (skillDb.flag('PointBlank', flags, kwFlags) && (flags & ModFlag.Projectile) !== 0) {
      // PoB1 ConfigOptions defaults travel distance to 40; zero is an explicit
      // point-blank hit, and the penalty reaches its cap at 120 units.
      const projDist = Number(build.config.rawInputs?.projectileDistance ?? 40);
      if (Number.isFinite(projDist) && projDist >= 0) {
        let pbMore = 0;
        if (projDist <= 10) pbMore = 30;
        else if (projDist <= 35) pbMore = 30 * (1 - (projDist - 10) / 25);
        else pbMore = -30 * Math.min(1, (projDist - 35) / 85);
        if (pbMore !== 0) {
          skillDb.addMod({
            name: 'Damage',
            type: 'MORE',
            value: pbMore,
            flags: ModFlag.Attack | ModFlag.Hit | ModFlag.Projectile,
            keywordFlags: 0,
            source: 'Point Blank',
          });
        }
      }
    }
  } else if (
    build.game === 'poe2' &&
    isAttack &&
    (flags & ModFlag.Projectile) !== 0 &&
    skillDb.flag('PointBlank', flags, kwFlags)
  ) {
    // PoE 2 Point Blank (`Tree:41875` / Deadeye): up to 20% MORE within 3.5m (35 units), scaling to 0% at 7m (70 units)
    // Skip if already injected via `modParserPoe2` DistanceRamp rule so it never double-counts.
    const alreadyHasPbRamp = skillDb
      .calcStat('Damage', flags, kwFlags)
      .sources.some((s) => s.type === 'MORE' && s.source.toLowerCase().includes('point blank'));
    if (!alreadyHasPbRamp) {
      const dist = Number(
        build.config.rawInputs?.enemyDistance ?? build.config.rawInputs?.projectileDistance ?? 20,
      );
      const d = Number.isFinite(dist) ? dist : 20;
      const pbMore = d <= 35 ? 20 : d >= 70 ? 0 : 20 * (1 - (d - 35) / 35);
      if (pbMore > 0) {
        skillDb.addMod({
          name: 'Damage',
          type: 'MORE',
          value: Math.round(pbMore * 100) / 100,
          flags: ModFlag.Attack | ModFlag.Hit | ModFlag.Projectile,
          keywordFlags: 0,
          source: 'Point Blank',
        });
      }
    }
  }

  // Step E: Crit Chance & Crit Multiplier (PoE 1 additive CritMulti vs PoE 2 scaled CritDamageBonus + Lucky/Bifurcated)
  const neverCrit = skillDb.flag('NeverCrit', flags, kwFlags);
  const isPoe1PerfectAgony = build.game === 'poe1' && skillDb.flag('PerfectAgony', flags, kwFlags);
  const noCritExtra =
    skillDb.flag('NoCritExtraDamage', flags, kwFlags) ||
    skillDb.flag('ElementalOverload', flags, kwFlags) ||
    isPoe1PerfectAgony;
  const hasDiamondShrine = skillDb.flag('DiamondShrineCrit');
  const enemyCritBonus = groupEnemyDb.sum('BASE', ['SelfCritChance', 'CritChance'], flags, kwFlags);
  let flatBaseCrit = skillDb.sum('BASE', ['BaseCritChance', 'CritChance'], flags, kwFlags);
  const enemyCritMulti = groupEnemyDb.sum('BASE', ['SelfCritMultiplier', 'CritMultiplier'], flags, kwFlags);
  const weaponCritOverride = skillDb.override('WeaponBaseCritChance', flags, kwFlags);
  let spellCritOverride =
    skillDb.override('SpellBaseCritOverride', flags, kwFlags) ??
    (skillDb.sum('BASE', 'SpellBaseCritOverride', flags, kwFlags) || null);
  // PoE 1 Sandstorm Visage: Base Spell Critical Strike Chance is equal to Main Hand Weapon Crit Chance
  if (
    build.game === 'poe1' &&
    !isAttack &&
    skillDb.flag('SpellCritChanceFromMainHandWeapon', flags, kwFlags) &&
    mainWeaponStats &&
    mainWeaponStats.critChance > 0
  ) {
    spellCritOverride = mainWeaponStats.critChance;
  }
  // PoE 1 Seething Fury: +OffHandBaseCritPer10ShieldEs & +OffHandCritMultiPer10ShieldEs on off-hand shield attacks
  let seethingFuryCritMulti = 0;
  if (build.game === 'poe1' && isShieldOffHandAttack) {
    const shieldEsVal = skillDb.getEvalContext().stats.ShieldES ?? 0;
    const shieldEs10 = Math.floor(shieldEsVal / 10);
    if (shieldEs10 > 0) {
      const sfCritPer10 = skillDb.sum('BASE', 'OffHandBaseCritPer10ShieldEs', flags, kwFlags);
      const sfMultiPer10 = skillDb.sum('BASE', 'OffHandCritMultiPer10ShieldEs', flags, kwFlags);
      if (sfCritPer10 > 0) flatBaseCrit += shieldEs10 * sfCritPer10;
      if (sfMultiPer10 > 0) seethingFuryCritMulti = shieldEs10 * sfMultiPer10;
    }
  }
  const sdataBaseCrit =
    typeof activeSkillData?.CritChance === 'number' && activeSkillData.CritChance > 0
      ? activeSkillData.CritChance
      : undefined;
  const rawWeaponBaseCrit =
    offHandSetMin !== undefined || isNonWeaponAttack
      ? (sdataBaseCrit ?? activeDef.baseCritChance ?? 5)
      : isUnarmedConcoction
        ? (sdataBaseCrit ?? activeDef.baseCritChance ?? 0)
        : isDualWield && mainWeaponStats && offWeaponStats
          ? (mainWeaponStats.critChance + offWeaponStats.critChance) / 2
          : (weaponStats?.critChance ?? sdataBaseCrit ?? activeDef.baseCritChance ?? 5);
  const weaponBaseCrit = weaponCritOverride !== null ? weaponCritOverride : rawWeaponBaseCrit;
  const resolvedSkillBaseCrit = !isAttack && spellCritOverride !== null
    ? spellCritOverride
    : isAttack
      ? weaponBaseCrit
      : (sdataBaseCrit ?? activeDef.baseCritChance ?? 6);
  const baseCrit = build.game === 'poe2' && ((!isAttack && !isSpell) || activeSkillData?.noDirectHit)
    ? 0 : resolvedSkillBaseCrit + enemyCritBonus + flatBaseCrit;
  // PoE 2 Inexorable Critical I / II (`SecondsSinceInevitableCrit` default 10s + `InevitableCritCap` / `InevitableCritMultCap` clamping)
  if (build.game === 'poe2') {
    const inevCritCap = skillDb.sum('BASE', 'Multiplier:InevitableCritCap', flags, kwFlags);
    if (inevCritCap > 0) {
      const inevMultCap = skillDb.sum('BASE', 'Multiplier:InevitableCritMultCap', flags, kwFlags);
      const rawInevSecs =
        typeof build.config.rawInputs?.SecondsSinceInevitableCrit === 'number'
          ? build.config.rawInputs.SecondsSinceInevitableCrit
          : 10;
      const satSecs = inevMultCap < 0 ? 5 : 10;
      const clampedSecs = Math.max(0, Math.min(rawInevSecs, satSecs));
      skillDb.setMultiplier('SecondsSinceInevitableCrit', clampedSecs);
      if (rawInevSecs < 4) {
        skillDb.setCondition('CritRecently', true);
        skillDb.setCondition('SkillCritRecently', true);
      }
    }
  }
  const critInc = skillDb.sum('INC', 'CritChance', flags, kwFlags) +
    (build.game === 'poe1' ? groupEnemyDb.sum('INC', 'SelfCritChance', flags, kwFlags) : 0);
  const critMore = skillDb.more('CritChance', flags, kwFlags) *
    (build.game === 'poe1' ? groupEnemyDb.more('SelfCritChance', flags, kwFlags) : 1);
  const hasGarukhansResolve = linkedSupportNames.has("garukhan's resolve");
  const hasBifurcatedCrit = hasGarukhansResolve || skillDb.flag('BifurcateCrit', flags, kwFlags);
  const critChanceCapOverride =
    skillDb.override('CritChanceCap', flags, kwFlags) ??
    (hasGarukhansResolve ? 50 : null);
  const effLowLife = Boolean(skillDb.getEvalContext().conditions.LowLife);
  const effFullLife = Boolean(skillDb.getEvalContext().conditions.FullLife);

  let critChance: number;
  let critMultiplier: number;
  let effectiveCritMultiplier: number;
  let rawPoe1CritMulti = 150;

  if (build.game === 'poe2') {
    const flatCritBonus = skillDb.sum('BASE', 'CritDamageBonusFlat', flags, kwFlags);
    const incCritBonus =
      Math.max(0, skillDb.sum('BASE', 'CritMultiplier', flags, kwFlags) - ruleset.baseCritMultiplier) +
      skillDb.sum('INC', 'CritDamageBonusInc', flags, kwFlags) +
      skillDb.sum('INC', 'CritMultiplier', flags, kwFlags);
    const paLowLifeMore =
      effLowLife ? skillDb.sum('BASE', 'CritDamageBonusLowLifeMore', flags, kwFlags) : 0;
    const paFullLifeMore =
      effFullLife ? skillDb.sum('BASE', 'CritDamageBonusFullLifeMore', flags, kwFlags) : 0;
    const moreCritBonusMult =
      skillDb.more('CritDamageBonusInc', flags, kwFlags) *
      skillDb.more('CritMultiplier', flags, kwFlags) *
      (1 + paLowLifeMore / 100) *
      (1 + paFullLifeMore / 100);
    const overridePoe2Bonus =
      skillDb.override('CritDamageBonusOverride', flags, kwFlags) ??
      skillDb.override('CritMultiplier', flags, kwFlags);
    const critChanceOverride = activeSkillData?.noDirectHit ? 0 : skillDb.override('CritChance', flags, kwFlags);
    const hasInevitable = skillDb.flag('InevitableCriticalHits', flags, kwFlags);
    const poe2Crit = computePoe2CritMultiplier({
      baseCritChance: hasDiamondShrine ? 100 : baseCrit,
      incCritChancePct: critInc,
      moreCritChanceMult: critMore,
      ...(critChanceOverride !== null ? { critChanceOverride } : {}),
      ...(critChanceCapOverride !== null ? { critChanceCap: critChanceCapOverride } : {}),
      ...(isAttack ? { accuracyHitChancePct: hitChance } : {}),
      flatBonusPct: flatCritBonus,
      incBonusPct: incCritBonus,
      moreBonusMult: moreCritBonusMult,
      ...(overridePoe2Bonus !== null ? { overrideBonusPct: overridePoe2Bonus } : {}),
      enemyExtraCritFlatPct: enemyCritMulti,
      enemyExtraCritIncPct: groupEnemyDb.sum('INC', 'SelfCritMultiplier', flags, kwFlags),
      luckyCrit:
        skillDb.flag('CritChanceIsLucky', flags, kwFlags) ||
        skillDb.flag('CritChanceLucky', flags, kwFlags),
      bifurcatedCrit: hasBifurcatedCrit,
      inevitableCrits: hasInevitable,
      neverCrit,
      noCritMultiplier: noCritExtra,
    });
    const effPoe2Crit =
      (hasDiamondShrine || (hasInevitable && poe2Crit.effectiveCritChance > 0)) && !neverCrit
        ? 100
        : poe2Crit.effectiveCritChance;
    critChance = hasInevitable && effPoe2Crit >= 100
      ? 100
      : Math.round(effPoe2Crit * 100) / 100;
    critMultiplier = neverCrit ? 0 : Math.round(poe2Crit.critMultiplierPct);
    effectiveCritMultiplier =
      neverCrit || noCritExtra ? 1 : 1 + (critChance / 100) * Math.max(0, poe2Crit.critMultiplierPct / 100 - 1);
  } else {
    let preLuckyCrit: number;
    if (neverCrit) {
      preLuckyCrit = 0;
    } else if (hasDiamondShrine) {
      preLuckyCrit = 100;
    } else if (
      isAttack &&
      isDualWield &&
      mainWeaponStats &&
      offWeaponStats &&
      weaponCritOverride === null &&
      offHandSetMin === undefined &&
      !isUnarmedConcoction
    ) {
      // Upstream PoB1 CalcOffence.lua: dual-wield computes MH & OH crit separately (each with its own weapon-type flags & <=100% clamp), then averages.
      const baseNonWepFlags = flags & ~weaponModFlags;
      const mhFlags = baseNonWepFlags | weaponTypeToModFlags(mainWeaponStats.weaponType, mainWeaponStats.twoHanded);
      const ohFlags = baseNonWepFlags | weaponTypeToModFlags(offWeaponStats.weaponType, offWeaponStats.twoHanded);
      const mhBaseCrit =
        mainWeaponStats.critChance +
        enemyCritBonus +
        skillDb.sum('BASE', ['BaseCritChance', 'CritChance'], mhFlags, kwFlags);
      const ohBaseCrit =
        offWeaponStats.critChance +
        enemyCritBonus +
        skillDb.sum('BASE', ['BaseCritChance', 'CritChance'], ohFlags, kwFlags);
      const mhCrit = Math.min(
        100,
        mhBaseCrit *
          (1 + skillDb.sum('INC', 'CritChance', mhFlags, kwFlags) / 100) *
          skillDb.more('CritChance', mhFlags, kwFlags),
      );
      const ohCrit = Math.min(
        100,
        ohBaseCrit *
          (1 + skillDb.sum('INC', 'CritChance', ohFlags, kwFlags) / 100) *
          skillDb.more('CritChance', ohFlags, kwFlags),
      );
      preLuckyCrit = (mhCrit + ohCrit) / 2;
    } else {
      preLuckyCrit = Math.min(100, baseCrit * (1 + critInc / 100) * critMore);
    }
    const isUnexcitingCrit = skillDb.flag('Unexciting', flags, kwFlags);
    const isLuckyCrit =
      skillDb.flag('CritChanceIsLucky', flags, kwFlags) ||
      skillDb.flag('CritChanceLucky', flags, kwFlags);
    const isUnluckyCrit =
      skillDb.flag('CritChanceIsUnlucky', flags, kwFlags) ||
      skillDb.flag('CritChanceUnlucky', flags, kwFlags);
    const pCrit = preLuckyCrit / 100;
    const preBifurcateCrit =
      !neverCrit && !hasDiamondShrine
        ? isUnexcitingCrit && isLuckyCrit !== isUnluckyCrit
          ? (3 * pCrit * pCrit - 2 * pCrit * pCrit * pCrit) * 100
          : isLuckyCrit && !isUnluckyCrit
            ? (1 - Math.pow(1 - pCrit, 2)) * 100
            : isUnluckyCrit && !isLuckyCrit
              ? pCrit * pCrit * 100
              : preLuckyCrit
        : preLuckyCrit;
    let postUseCrit =
      hasBifurcatedCrit && !neverCrit && !hasDiamondShrine
        ? (1 - Math.pow(1 - preBifurcateCrit / 100, 2)) * 100
        : preBifurcateCrit;
    if (!neverCrit && !hasDiamondShrine) {
      if (skillDb.flag('Every3UseCrit', flags, kwFlags)) {
        postUseCrit = (2 * postUseCrit + 100) / 3;
      }
      if (skillDb.flag('Every5UseCrit', flags, kwFlags)) {
        postUseCrit = (4 * postUseCrit + 100) / 5;
      }
      if (skillDb.flag('Every6UseCrit', flags, kwFlags)) {
        postUseCrit = (5 * postUseCrit + 100) / 6;
      }
    }
    const postBifurcateCrit = postUseCrit;
    critChance = Math.round(postBifurcateCrit * (isAttack ? hitChance / 100 : 1) * 100) / 100;
    const overridePoe1Multi = skillDb.override('CritMultiplierOverride', flags, kwFlags);
    const enemyCritMultiInc = 1 + groupEnemyDb.sum('INC', 'SelfCritMultiplier', flags, kwFlags) / 100;
    const hasSkillQualityCritMulti = skillDb.flag('IceSpearSecondFormQualityApplied') || skillDb
      .calcStat('CritMultiplier', flags, kwFlags)
      .sources.some((s) => /quality/i.test(s.source));
    const iceSpearSecondFormQualMulti =
      !hasSkillQualityCritMulti &&
      (activeNameLower === 'ice spear' || activeNameLower === 'ice spear of splitting') &&
      ((resolvedPartStats?.partIndex ?? chosenActiveInst?.skillPart ?? 1) === 2 ||
        (resolvedPartStats?.partIndex ?? chosenActiveInst?.skillPart ?? 1) === 4)
        ? Math.max(0, activeQuality) * 2
        : 0;
    const baseExtraCritPct =
      overridePoe1Multi !== null
        ? Math.max(0, overridePoe1Multi - 100)
        : Math.max(0, (skillDb.sum('BASE', 'CritMultiplier', flags, kwFlags) + seethingFuryCritMulti + iceSpearSecondFormQualMulti - 100 + enemyCritMulti) * enemyCritMultiInc);
    rawPoe1CritMulti = Math.round(100 + baseExtraCritPct);
    let effPoe1CritMulti = rawPoe1CritMulti;
    if (hasBifurcatedCrit && !neverCrit && !noCritExtra && !hasDiamondShrine && postBifurcateCrit > 0) {
      // PoB1 CalcOffence.lua:3265-3302 (Assassin Spell Critical Strike Chance Bifurcates)
      const bifurcateMultiChance = (preBifurcateCrit * preBifurcateCrit) / 100;
      const conditionalBifurcateChance = Math.min(1, bifurcateMultiChance / postBifurcateCrit);
      effPoe1CritMulti = Math.round(100 + baseExtraCritPct * (1 + conditionalBifurcateChance));
    }
    critMultiplier = neverCrit
      ? 0
      : noCritExtra
        ? 100
        : effPoe1CritMulti;
    effectiveCritMultiplier =
      neverCrit || noCritExtra ? 1 : 1 + (critChance / 100) * Math.max(0, critMultiplier / 100 - 1);

    // PoE 1 Lightning Tendrils / Lightning Tendrils of Eccentricity: Average Pulse Damage (`act_int.lua:12735-12740`)
    if (
      typeof activeSkillData?.pulseDamage === 'number' &&
      activeSkillData.pulseDamage > 0 &&
      typeof activeSkillData?.pulseInterval === 'number' &&
      activeSkillData.pulseInterval > 1
    ) {
      const pulseDmgFrac = activeSkillData.pulseDamage / 100;
      const pulseInt = activeSkillData.pulseInterval;
      const partIdx = resolvedPartStats?.partIndex ?? chosenActiveInst?.skillPart ?? 1;
      const partNameLower = (resolvedPartStats?.partName ?? activeDef.parts?.[partIdx - 1]?.name ?? '').toLowerCase();
      const isStrongerPulsePart =
        partNameLower.includes('stronger') || (!partNameLower && partIdx === 3);
      const isNormalPulsePart =
        partNameLower.includes('normal') || (!partNameLower && partIdx === 2);
      if (isStrongerPulsePart) {
        // Stronger Pulse: guaranteed crit + full pulseDamage MORE
        if (!neverCrit && !hasDiamondShrine) {
          critChance = 100;
          effectiveCritMultiplier = noCritExtra ? 1 : Math.max(1, critMultiplier / 100);
        }
        skillDb.addMod({
          name: 'Damage',
          type: 'MORE',
          value: activeSkillData.pulseDamage,
          flags: 0,
          keywordFlags: KeywordFlag.Hit | KeywordFlag.Ailment,
          source: 'Stronger Pulse Damage',
        });
      } else if (!isNormalPulsePart) {
        // Part 1 ("Average DPS"): exact PoB1 weighted average across (interval - 1) normal pulses + 1 guaranteed-crit stronger pulse
        const cm = noCritExtra || neverCrit ? 1 : Math.max(1, critMultiplier / 100);
        const preC = neverCrit ? 0 : Math.min(1, Math.max(0, preBifurcateCrit / 100));
        const effC = neverCrit ? 0 : Math.min(1, Math.max(0, critChance / 100));
        const denom = pulseInt * (1 - effC + cm * effC);
        const avgPulseMore =
          denom > 0
            ? 100 * (((pulseInt - 1) * (1 + preC * (cm - 1)) + (1 + pulseDmgFrac) * cm) / denom - 1)
            : 0;
        if (avgPulseMore > 0) {
          skillDb.addMod({
            name: 'Damage',
            type: 'MORE',
            value: avgPulseMore,
            flags: 0,
            keywordFlags: KeywordFlag.Hit | KeywordFlag.Ailment,
            source: 'Average Pulse Damage',
          });
        }
      }
    }
  }
  if (
    (specialSkillDmg.canHit || build.game === 'poe1') &&
    !neverCrit &&
    critChance > 0 &&
    (build.game === 'poe1'
      ? build.config.rawInputs?.conditionCritInPast8Sec !== false
      : build.config.rawInputs?.conditionCritInPast8Sec === true)
  ) {
    skillDb.setCondition('CritInPast8Sec', true);
  }
  // PoE 1 Oscillating Sceptre / Foulborn Xoph's Blood / Keystone Elemental Overload:
  // +40% MORE Elemental Hit & Ailment Damage ONLY when CritInPast8Sec is active (and deduped against tree/amulet/item sources).
  // If an unconditional +40% MORE ElementalDamage was emitted by parser despite !CritInPast8Sec (e.g. NeverCrit / Resolute Technique / conditionCritInPast8Sec=false), neutralize it.
  if (build.game === 'poe1' && skillDb.flag('ElementalOverload', flags, kwFlags)) {
    const eoDisabled = neverCrit || build.config.rawInputs?.conditionCritInPast8Sec === false;
    const eoActive = !eoDisabled && Boolean(skillDb.getEvalContext().conditions.CritInPast8Sec);
    const alreadyHasEoHit = skillDb
      .calcStat('ElementalDamage', flags, kwFlags)
      .sources.some(
        (s) =>
          s.type === 'MORE' &&
          Number(s.value) === 40 &&
          /elemental overload|custom|tree|keystone|amulet|item/i.test(s.source),
      );
    const alreadyHasEoAilment = skillDb
      .calcStat('ElementalDamage', ModFlag.Ailment | ModFlag.Dot, KeywordFlag.Ailment)
      .sources.some(
        (s) =>
          s.type === 'MORE' &&
          Number(s.value) === 40 &&
          /elemental overload|custom|tree|keystone|amulet|item/i.test(s.source),
      );
    if (eoActive) {
      if (!alreadyHasEoHit) {
        skillDb.addMod({
          name: 'ElementalDamage',
          type: 'MORE',
          value: 40,
          flags: ModFlag.Hit,
          keywordFlags: 0,
          source: 'Elemental Overload',
        });
      }
      if (!alreadyHasEoAilment) {
        skillDb.addMod({
          name: 'ElementalDamage',
          type: 'MORE',
          value: 40,
          flags: 0,
          keywordFlags: KeywordFlag.Ailment,
          source: 'Elemental Overload',
        });
      }
    } else if (eoDisabled) {
      if (alreadyHasEoHit) {
        skillDb.addMod({
          name: 'ElementalDamage',
          type: 'MORE',
          value: (1 / 1.4 - 1) * 100,
          flags: ModFlag.Hit,
          keywordFlags: 0,
          source: 'Elemental Overload (Inactive: !CritInPast8Sec)',
        });
      }
      if (alreadyHasEoAilment) {
        skillDb.addMod({
          name: 'ElementalDamage',
          type: 'MORE',
          value: (1 / 1.4 - 1) * 100,
          flags: 0,
          keywordFlags: KeywordFlag.Ailment,
          source: 'Elemental Overload (Inactive: !CritInPast8Sec)',
        });
      }
    }
  }

  // Double & Triple Damage including On-Crit chances (PoB1 CalcOffence.lua:3321-3330)
  const critShareForMult = neverCrit ? 0 : Math.min(1, Math.max(0, critChance / 100));
  const ddOnCritPct = Math.min(100, Math.max(0, skillDb.sum('BASE', 'DoubleDamageChanceOnCrit', flags, kwFlags)));
  const tdOnCritPct = Math.min(100, Math.max(0, skillDb.sum('BASE', 'TripleDamageChanceOnCrit', flags, kwFlags)));
  const repeatMode = build.config.rawInputs?.repeatMode;
  const finalRepeatDoubleDamage = build.game === 'poe1' && repeatCountVal > 1 && repeatMode !== 'NONE' &&
    !skillDb.flag('NoRepeatBonuses', repeatQueryFlags, kwFlags) && !skillDb.flag('CannotRepeat', repeatQueryFlags, kwFlags)
    ? skillDb.sum('BASE', 'RepeatFinalDoubleDamageChance', repeatQueryFlags, kwFlags) /
      (repeatMode === 'FINAL' || repeatMode === 'FINAL_DPS' ? 1 : repeatCountVal)
    : 0;
  const doubleDamagePct = Math.min(100, Math.max(0, baseDoubleDamagePct + finalRepeatDoubleDamage + ddOnCritPct * critShareForMult));
  const tripleDamagePct = Math.min(100, Math.max(0, baseTripleDamagePct + tdOnCritPct * critShareForMult));
  const effDoubleDamagePct = Math.max(0, doubleDamagePct * (1 - tripleDamagePct / 100));
  const doubleDamageMult = 1 + effDoubleDamagePct / 100 + (2 * tripleDamagePct) / 100;

  const damageByType: Record<DamageType, DamageRange> = { ...emptyRanges };
  const preMitigationHitByType: Record<DamageType, number> = {
    Physical: 0,
    Lightning: 0,
    Cold: 0,
    Fire: 0,
    Chaos: 0,
  };
  const dealNoPhys = skillDb.flag('DealNoPhysical', flags, kwFlags);
  const dealNoFire = skillDb.flag('DealNoFire', flags, kwFlags);
  const dealNoCold = skillDb.flag('DealNoCold', flags, kwFlags);
  const dealNoLight = skillDb.flag('DealNoLightning', flags, kwFlags);
  const dealNoEle =
    skillDb.flag('DealNoElemental', flags, kwFlags) || (dealNoFire && dealNoCold && dealNoLight);
  const dealNoChaos = skillDb.flag('DealNoChaos', flags, kwFlags);
  const dealNoNonPhys = skillDb.flag('DealNoNonPhysical', flags, kwFlags);
  const dealNoNonFire = skillDb.flag('DealNoNonFire', flags, kwFlags);
  if (build.game === 'poe1' && isAttack) {
    for (const [, mods] of groupEnemyDb.entriesByPrefix('FireDamageTaken')) {
      const ash = mods.filter((mod) => mod.type === 'INC' && /covered in ash/i.test(mod.source));
      const strongest = ash.reduce<Mod | undefined>((best, mod) => !best || Number(mod.value) > Number(best.value) ? mod : best, undefined);
      if (strongest) for (let index = mods.length - 1; index >= 0; index--) {
        if (mods[index] !== strongest && ash.includes(mods[index]!)) mods.splice(index, 1);
      }
    }
  }
  const dealNoNonCold = skillDb.flag('DealNoNonCold', flags, kwFlags);
  const dealNoNonLight = skillDb.flag('DealNoNonLightning', flags, kwFlags);
  const dealNoNonChaos = skillDb.flag('DealNoNonChaos', flags, kwFlags);
  const globalMinMore = skillDb.more('MinDamage', flags, kwFlags);
  const globalMaxMore = skillDb.more('MaxDamage', flags, kwFlags);
  const isUnexcitingDmg = skillDb.flag('Unexciting', flags, kwFlags);
  const hasLuckyHits = !isUnexcitingDmg && (skillDb.flag('LuckyHits', flags | ModFlag.Hit, kwFlags) ||
    (build.game === 'poe1' && skillDb.flag('DamageIsLucky', flags | ModFlag.Hit, kwFlags)));
  const hasUnluckyHits = !isUnexcitingDmg && skillDb.flag('DamageIsUnlucky', flags | ModFlag.Hit, kwFlags);
  const hasLightningNoCritLucky = !isUnexcitingDmg && skillDb.flag('LightningNoCritLucky', flags | ModFlag.Hit, kwFlags);
  let totalAvgHit = 0;

  const poe2ArmourBroken =
    build.game === 'poe2' &&
    Boolean(
      build.config.rawInputs?.conditionEnemyArmourBroken ||
        build.config.rawInputs?.enemyIsArmourBroken ||
        groupEnemyDb.getEvalContext().conditions.ArmourBroken ||
        skillDb.getEvalContext().conditions.EnemyArmourBroken,
    );
  // Upstream PoB 2 CalcPerform.lua:727-741: Fully Broken Armour base 20% scales with FullyBrokenArmourEffect
  // and applies to Physical (or all hits / specific elements via ArmourBreak*DamageTaken flags).
  const poe2ArmourBrokenEffect = poe2ArmourBroken
    ? 20 * Math.max(0, 1 + skillDb.sum('INC', 'FullyBrokenArmourEffect', flags, kwFlags) / 100)
    : 0;
  const poe2ArmourBreakAllHits =
    poe2ArmourBroken && skillDb.flag('FullyBrokenArmourIncreasesAllDamageFromHits', flags, kwFlags);

  for (const dt of DAMAGE_TYPES) {
    const isEle = dt === 'Fire' || dt === 'Cold' || dt === 'Lightning';
    if (
      (dt === 'Physical' && dealNoPhys) ||
      (dt === 'Fire' && dealNoFire) ||
      (dt === 'Cold' && dealNoCold) ||
      (dt === 'Lightning' && dealNoLight) ||
      (isEle && dealNoEle) ||
      (dt === 'Chaos' && dealNoChaos) ||
      (dealNoNonPhys && dt !== 'Physical') ||
      (dealNoNonFire && dt !== 'Fire') ||
      (dealNoNonCold && dt !== 'Cold') ||
      (dealNoNonLight && dt !== 'Lightning') ||
      (dealNoNonChaos && dt !== 'Chaos')
    ) {
      damageByType[dt] = { min: 0, max: 0, average: 0 };
      continue;
    }
    let rawMin = 0;
    let rawMax = 0;
    const typeMinMore =
      globalMinMore * skillDb.more([`${dt}MinDamage`, `Min${dt}Damage`], flags, kwFlags);
    const typeMaxMore =
      globalMaxMore * skillDb.more([`${dt}MaxDamage`, `Max${dt}Damage`], flags, kwFlags);
    for (const [mask, [pMin, pMax]] of packets[dt].entries()) {
      const statNames: string[] = ['Damage'];
      if ((mask & ELE_MASK) !== 0) statNames.push('ElementalDamage');
      for (const srcType of DAMAGE_TYPES) {
        if ((mask & DMG_BIT[srcType]) !== 0) {
          statNames.push(`${srcType}Damage`);
        }
      }
      const inc = skillDb.sum('INC', statNames, flags, kwFlags);
      const more = skillDb.more(statNames, flags, kwFlags);
      const mult = Math.max(0, 1 + inc / 100) * more;
      // Type-specific damage rolls follow the source through conversion, just
      // as increased/more damage does. Each source type is included once.
      const rollTypes = build.game === 'poe1' ? DAMAGE_TYPES.filter(type => (mask & DMG_BIT[type]) !== 0) : [];
      const packetMinMore = build.game === 'poe1' ? globalMinMore * skillDb.more(
        rollTypes.flatMap(type => [`${type}MinDamage`, `Min${type}Damage`]), flags, kwFlags) : typeMinMore;
      const packetMaxMore = build.game === 'poe1' ? globalMaxMore * skillDb.more(
        rollTypes.flatMap(type => [`${type}MaxDamage`, `Max${type}Damage`]), flags, kwFlags) : typeMaxMore;
      rawMin += pMin * mult * packetMinMore;
      rawMax += pMax * mult * packetMaxMore;
    }
    const typeLuckyChance = isUnexcitingDmg
      ? 0
      : hasLuckyHits
        ? 1
        : Math.min(
            1,
            Math.max(
              0,
              skillDb.sum('BASE', ['LuckyHitsChance', `${dt}LuckyHitsChance`], flags, kwFlags) / 100,
            ),
          );
    const rawAvg =
      typeLuckyChance > 0 && !hasUnluckyHits
        ? typeLuckyChance * ((rawMin + 2 * rawMax) / 3) + (1 - typeLuckyChance) * ((rawMin + rawMax) / 2)
        : hasUnluckyHits && typeLuckyChance === 0
          ? rawMin + (rawMax - rawMin) / 3
          : (rawMin + rawMax) / 2;
    preMitigationHitByType[dt] = rawAvg * effectiveCritMultiplier * doubleDamageMult;

    // Enemy mitigation (Resistances + Curses + Penetration; separate Non-Crit & Crit Enemy Armour PDR + Negative PDR)
    let enemyFactor = 1;
    let typeDmgTakenInc = enemyGlobalDmgTakenInc;
    let typeDmgTakenMore = enemyGlobalDmgTakenMore;
    if (dt === 'Physical') {
      typeDmgTakenInc += groupEnemyDb.sum('INC', 'PhysicalDamageTaken', flags, kwFlags);
      typeDmgTakenMore *= groupEnemyDb.more('PhysicalDamageTaken', flags, kwFlags);
      if (poe2ArmourBroken) {
        typeDmgTakenInc += poe2ArmourBrokenEffect;
      }
      const eArm = poe2ArmourBroken
        ? 0
        : Math.max(
            0,
            (build.config.enemyArmour + groupEnemyDb.sum('BASE', 'Armour')) *
              Math.max(0, 1 + groupEnemyDb.sum('INC', 'Armour') / 100) *
              groupEnemyDb.more('Armour'),
          );
      const isEnemyCrushed =
        (skillDb.flag('CrushesEnemiesOnHit', flags, kwFlags) ||
          (build.game === 'poe1' && skillDb.flag('CrushOnFullLifeHit', flags, kwFlags)) ||
          Boolean(build.config.rawInputs?.conditionEnemyCrushed) ||
          Boolean(groupEnemyDb.getEvalContext().conditions.Crushed));
      // Upstream PoB 2 CalcSetup.lua:106: Crushed enemies have -15% Physical Damage Reduction
      const crushedPdr = isEnemyCrushed ? -15 : 0;
      const baseEnemyPdr =
        (groupEnemyDb.sum('BASE', 'PhysicalDamageReduction', flags, kwFlags) +
          skillDb.sum('BASE', 'EnemyPhysicalDamageReduction', flags, kwFlags) +
          crushedPdr) /
        100;
      const pdrFloor = build.game === 'poe2' ? -1.0 : 0;
      const pdrCap = 0.75;
      if ((eArm > 0 || baseEnemyPdr !== 0) && rawAvg > 0) {
        // Fist of War modifies the physical hit before armour is evaluated.
        // Its damage multiplier is applied after this pass, so scale only the
        // hit used by the armour formula here, using the same exert attack rate.
        const armourHit = rawAvg * doubleDamageMult * poe1FistOfWarHitEffect;
        const armPdrNonCrit = eArm > 0 ? eArm / (eArm + ruleset.armourFormulaFactor * armourHit) : 0;
        let ignorePdrChance = build.game === 'poe1'
          ? Math.min(100, Math.max(0, skillDb.sum('BASE',
              ['ChanceToIgnoreEnemyPhysicalDamageReduction', 'EnemyPhysicalDamageReductionIgnoreChance'], flags, kwFlags) +
              groupEnemyDb.sum('BASE', 'PhysicalDamageReductionIgnoreChance', flags, kwFlags)))
          : 0;
        if (build.game === 'poe1' && ignorePdrChance > 0 && ignorePdrChance < 100) {
          const mode = build.config.rawInputs?.ChanceToIgnoreEnemyPhysicalDamageReductionMode;
          if (mode === 'MAX') ignorePdrChance = 100;
          else if (mode === 'MIN') ignorePdrChance = 0;
        }
        const fullyIgnorePdr = build.game === 'poe1' && skillDb.flag('IgnoreEnemyPhysicalDamageReduction', flags, kwFlags);
        const partialIgnore = build.game === 'poe1'
          ? skillDb.sum('BASE', 'PartialIgnoreEnemyPhysicalDamageReduction', flags, kwFlags) : 0;
        const effectivePdr = (armourPdr: number) => {
          if (fullyIgnorePdr || ignorePdrChance >= 100) return 0;
          const pdr = Math.max(pdrFloor, Math.min(pdrCap, armourPdr + baseEnemyPdr));
          return pdr > 0 ? pdr * Math.max(0, 1 - (partialIgnore + ignorePdrChance) / 100) : pdr;
        };
        const pdrNonCrit = effectivePdr(armPdrNonCrit);
        const critFactor = neverCrit || noCritExtra ? 1 : Math.max(1, critMultiplier / 100);
        const critFrac = neverCrit || noCritExtra ? 0 : critChance / 100;
        if (eArm > 0 && critFrac > 0 && critFactor > 1) {
          const armPdrCrit = eArm / (eArm + ruleset.armourFormulaFactor * armourHit * critFactor);
          const pdrCrit = effectivePdr(armPdrCrit);
          const weightedPhys = (1 - critFrac) * (1 - pdrNonCrit) + critFrac * critFactor * (1 - pdrCrit);
          enemyFactor = weightedPhys / effectiveCritMultiplier;
        } else {
          enemyFactor = 1 - pdrNonCrit;
        }
      }
    } else if (dt === 'Fire' || dt === 'Cold' || dt === 'Lightning') {
      typeDmgTakenInc += groupEnemyDb.sum('INC', ['ElementalDamageTaken', `${dt}DamageTaken`], flags, kwFlags);
      typeDmgTakenMore *= groupEnemyDb.more(['ElementalDamageTaken', `${dt}DamageTaken`], flags, kwFlags);
      if (
        poe2ArmourBroken &&
        (poe2ArmourBreakAllHits || skillDb.flag(`ArmourBreak${dt}DamageTaken`, flags, kwFlags))
      ) {
        typeDmgTakenInc += poe2ArmourBrokenEffect;
      }
      const hasRakiata =
        linkedSupportNames.has("rakiata's flow") ||
        linkedSupportNames.has('rakiatas flow') ||
        skillDb.flag('InvertEnemyEleRes', flags, kwFlags);
      const invertEleResChance = hasRakiata
        ? 1
        : Math.min(
            1,
            Math.max(
              0,
              (skillDb.sum(
                'BASE',
                ['InvertEleResChance', 'HitsInvertEleResChance', 'InvertEnemyEleResChance'],
                flags,
                kwFlags,
              ) +
                skillDb.sum('BASE', [`Invert${dt}ResChance`, `HitsInvert${dt}ResChance`], flags, kwFlags)) /
                100,
            ),
          );
      const allEnemyEle = {
        Fire: build.config.enemyFireResist + curseFireRes,
        Cold: build.config.enemyColdResist + curseColdRes,
        Lightning:
          postUniqueRes?.enemyLightningResistOverride !== null &&
          postUniqueRes?.enemyLightningResistOverride !== undefined
            ? postUniqueRes.enemyLightningResistOverride
            : build.config.enemyLightningResist + curseLightRes,
      };
      const baseEnemyRes = allEnemyEle[dt];
      const pen =
        skillDb.sum('BASE', `${dt}Penetration`, flags, kwFlags) +
        skillDb.sum('BASE', 'ElementalPenetration', flags, kwFlags);
      const poe2MinPen =
        build.game === 'poe2'
          ? (skillDb.override('ElementalPenetrationMinimum', flags, kwFlags) ?? 0)
          : undefined;
      const hitsIgnoreEleRes =
        skillDb.flag(`Ignore${dt}Resistance`, flags, kwFlags) ||
        skillDb.flag('IgnoreElementalResistances', flags, kwFlags) ||
        skillDb.flag('IgnoreElementalResistance', flags, kwFlags) ||
        groupEnemyDb.flag(`SelfIgnore${dt}Resistance`, flags, kwFlags);
      const critIgnoresEleRes =
        skillDb.flag('CritIgnoresEleRes', flags, kwFlags) ||
        skillDb.flag(`CritIgnores${dt}Res`, flags, kwFlags);
      const critIgnoresNonNegEleRes = skillDb.flag('CritIgnoresNonNegativeEleRes', flags, kwFlags);
      const hitsIgnoreNonNegEleRes =
        skillDb.flag('HitsIgnoreNonNegativeEleResFrozen', flags, kwFlags) &&
        Boolean(build.config.rawInputs?.conditionEnemyFrozen || build.config.rawInputs?.conditionFrozen ||
          skillDb.getEvalContext().conditions.EnemyFrozen || groupEnemyDb.getEvalContext().conditions.Frozen);
      const effBaseEnemyRes = hitsIgnoreNonNegEleRes ? Math.min(0, baseEnemyRes) : baseEnemyRes;
      const nonCritElePen = skillDb.sum('BASE', 'NonCritElePen', flags, kwFlags);
      const critElePen = build.game === 'poe1' ? skillDb.sum('BASE', [`Crit${dt}Penetration`, 'CritElementalPenetration'], flags, kwFlags) : 0;
      if (hitsIgnoreEleRes) {
        enemyFactor = 1;
      } else if (hasRakiata || invertEleResChance > 0 || uniqueGearResult?.enemyResistLowestElement) {
        const resEval = computeEffectiveEnemyResistance(effBaseEnemyRes, {
          element: dt,
          allElementalResists: allEnemyEle,
          penetrationPct: pen,
          ...(poe2MinPen !== undefined ? { minPenRes: poe2MinPen } : {}),
          invertEnemyEleRes: hasRakiata,
          invertChance: invertEleResChance,
          useLowestEleRes: Boolean(uniqueGearResult?.enemyResistLowestElement),
          // Upstream PoB 2 CalcOffence.lua:3431 (`useThisResist`): Ignore<Type>Resistance on Crit (e.g. Choir of the Storm)
          // still sets enemy resistance to 0% even when Rakiata's Flow is linked.
          ignoreOnCrit: critIgnoresEleRes || (critIgnoresNonNegEleRes && effBaseEnemyRes > 0),
          critChancePct: neverCrit || noCritExtra ? 0 : critChance,
        });
        enemyFactor = resEval.damageMult;
      } else {
        const minPenFloor = poe2MinPen ?? 0;
        const nonCritRes =
          build.game === 'poe2'
            ? (effBaseEnemyRes > minPenFloor ? Math.max(minPenFloor, Math.min(75, effBaseEnemyRes) - pen - nonCritElePen) : effBaseEnemyRes)
            : Math.min(75, effBaseEnemyRes) - pen - nonCritElePen;
        const critRes = critIgnoresEleRes
          ? 0
          : critIgnoresNonNegEleRes
            ? Math.min(0, effBaseEnemyRes)
            : build.game === 'poe2'
              ? (effBaseEnemyRes > minPenFloor ? Math.max(minPenFloor, Math.min(75, effBaseEnemyRes) - pen) : effBaseEnemyRes)
              : Math.min(75, effBaseEnemyRes) - pen - critElePen;
        if (critIgnoresEleRes || critIgnoresNonNegEleRes || nonCritElePen !== 0 || critElePen !== 0) {
          const critFactor = neverCrit || noCritExtra ? 1 : Math.max(1, critMultiplier / 100);
          const critFrac = neverCrit || noCritExtra ? 0 : critChance / 100;
          const nonCritMult = Math.max(0.05, 1 - nonCritRes / 100);
          const critMult = Math.max(0.05, 1 - critRes / 100);
          enemyFactor = ((1 - critFrac) * nonCritMult + critFrac * critFactor * critMult) / effectiveCritMultiplier;
        } else {
          enemyFactor = 1 - nonCritRes / 100;
        }
      }
      const ignoreEleResChance = Math.min(
        1,
        Math.max(0, skillDb.sum('BASE', `ChanceToIgnore${dt}Resistance`, flags, kwFlags) / 100),
      );
      if (ignoreEleResChance > 0) {
        enemyFactor = (1 - ignoreEleResChance) * enemyFactor + ignoreEleResChance;
      }
    } else if (dt === 'Chaos') {
      typeDmgTakenInc += groupEnemyDb.sum('INC', 'ChaosDamageTaken', flags, kwFlags);
      typeDmgTakenMore *= groupEnemyDb.more('ChaosDamageTaken', flags, kwFlags);
      if (poe2ArmourBreakAllHits) {
        typeDmgTakenInc += poe2ArmourBrokenEffect;
      }
      const chaosPen = skillDb.sum('BASE', 'ChaosPenetration', flags, kwFlags);
      const baseChaosEnemyRes =
        preUniqueRes?.enemyChaosResistOverride !== null &&
        preUniqueRes?.enemyChaosResistOverride !== undefined
          ? preUniqueRes.enemyChaosResistOverride
          : Math.min(75, build.config.enemyChaosResist + curseChaosRes);
      const hitsIgnoreChaosRes =
        skillDb.flag('IgnoreChaosResistance', flags, kwFlags) ||
        groupEnemyDb.flag('SelfIgnoreChaosResistance', flags, kwFlags);
      const usesLowestRes =
        build.game === 'poe1' &&
        (skillDb.flag('ChaosDamageUsesLowestResistance', flags, kwFlags) ||
          activeNameLower.startsWith('hexblast'));
      if (hitsIgnoreChaosRes) {
        enemyFactor = 1;
      } else if (usesLowestRes) {
        const candRes: Array<{ el: 'Fire' | 'Cold' | 'Lightning' | 'Chaos'; res: number; pen: number }> = [
          {
            el: 'Fire',
            res: Math.min(75, build.config.enemyFireResist + curseFireRes),
            pen: skillDb.sum('BASE', ['FirePenetration', 'ElementalPenetration'], flags, kwFlags),
          },
          {
            el: 'Cold',
            res: Math.min(75, build.config.enemyColdResist + curseColdRes),
            pen: skillDb.sum('BASE', ['ColdPenetration', 'ElementalPenetration'], flags, kwFlags),
          },
          {
            el: 'Lightning',
            res:
              postUniqueRes?.enemyLightningResistOverride !== null &&
              postUniqueRes?.enemyLightningResistOverride !== undefined
                ? postUniqueRes.enemyLightningResistOverride
                : Math.min(75, build.config.enemyLightningResist + curseLightRes),
            pen: skillDb.sum('BASE', ['LightningPenetration', 'ElementalPenetration'], flags, kwFlags),
          },
          { el: 'Chaos', res: baseChaosEnemyRes, pen: chaosPen },
        ];
        candRes.sort((a, b) => a.res - b.res);
        const lowest = candRes[0]!;
        const effRes = lowest.res - lowest.pen;
        enemyFactor = 1 - effRes / 100;
      } else {
        const effRes = baseChaosEnemyRes - chaosPen;
        enemyFactor = 1 - effRes / 100;
      }
      const ignoreChaosResChance = Math.min(
        1,
        Math.max(0, skillDb.sum('BASE', 'ChanceToIgnoreChaosResistance', flags, kwFlags) / 100),
      );
      if (ignoreChaosResChance > 0) {
        enemyFactor = (1 - ignoreChaosResChance) * enemyFactor + ignoreChaosResChance;
      }
    }

    const finalMult =
      Math.max(0.05, enemyFactor) * Math.max(0, 1 + typeDmgTakenInc / 100) * typeDmgTakenMore;
    const min = rawMin * finalMult;
    const max = rawMax * finalMult;
    let average: number;
    if (typeLuckyChance > 0 && !hasUnluckyHits) {
      average = typeLuckyChance * ((min + 2 * max) / 3) + (1 - typeLuckyChance) * ((min + max) / 2);
    } else if (hasUnluckyHits && typeLuckyChance === 0) {
      average = min + (max - min) / 3;
    } else if (dt === 'Lightning' && hasLightningNoCritLucky) {
      const critFrac = neverCrit || noCritExtra ? 0 : critChance / 100;
      const noCritShare = effectiveCritMultiplier > 0 ? (1 - critFrac) / effectiveCritMultiplier : 1;
      const luckyAvg = (min + 2 * max) / 3;
      const normalAvg = (min + max) / 2;
      average = noCritShare * luckyAvg + (1 - noCritShare) * normalAvg;
    } else {
      average = (min + max) / 2;
    }
    damageByType[dt] = { min: Math.round(min), max: Math.round(max), average: Math.round(average * 100) / 100 };
    totalAvgHit += average;
  }

  // Step F: Attack / Cast Speed (with Dual-Wield harmonic APS, Trap/Mine throw times, Cooldowns & CoC)
  const isTrapSkill =
    effectiveSkillTypeSet.has('trap') ||
    effectiveSkillTypeSet.has('trapped') ||
    activeDef.tags.some((t) => t.toLowerCase() === 'trap');
  const isMineSkill =
    effectiveSkillTypeSet.has('mine') ||
    effectiveSkillTypeSet.has('remotemined') ||
    activeDef.tags.some((t) => t.toLowerCase() === 'mine');
  // PoE 2 Unarmed / Concoction base attack rate is 1.65 (Data/Misc.lua; Concoctions apply -15% -> 1.4025)
  const weaponBaseAps =
    isNonWeaponAttack ? 1 / Math.max(0.001, activeDef.castTime ?? 1)
      : build.game === 'poe2' && isUnarmedConcoction
      ? 1.65
      : forceMainHand && mainWeaponStats
        ? mainWeaponStats.attacksPerSecond
      : build.game === 'poe1' && isDualWield && offWeaponStats && skillDb.flag('UseOffhandAttackSpeed', flags, kwFlags)
        ? offWeaponStats.attacksPerSecond
      : isDualWield && mainWeaponStats && offWeaponStats
        ? 2 / (1 / Math.max(0.1, mainWeaponStats.attacksPerSecond) + 1 / Math.max(0.1, offWeaponStats.attacksPerSecond))
        : (weaponStats?.attacksPerSecond ?? (build.game === 'poe2' ? 1.65 : 1.2));
  const rawFixedAttackTime = activeSkillData?.attackTime ?? activeDef.skillData?.attackTime;
  const skillFixedAttackTimeMs =
    offHandAttackTimeMs ??
    ((build.game !== 'poe2' || isShieldOffHandAttack) && typeof rawFixedAttackTime === 'number' && rawFixedAttackTime > 0
      ? rawFixedAttackTime
      : undefined);
  const sdataAtkSpeedMult =
    activeDef.attackSpeedMultiplier === undefined && typeof activeSkillData?.attackSpeedMultiplier === 'number'
      ? Math.max(0.05, 1 + activeSkillData.attackSpeedMultiplier / 100)
      : undefined;
  const resolvedAtkSpeedMult =
    (usePartOverride ? resolvedPartStats?.attackSpeedMultiplier : undefined) ??
    activeDef.attackSpeedMultiplier ??
    sdataAtkSpeedMult ??
    1;
  // PoE 2 Barrage Repeats buff (`CalcOffence.lua:1114-1127`)
  if (
    build.game === 'poe2' &&
    effectiveSkillTypeSet.has('barrageable') &&
    !skillDb.flag('OneShotProj', flags, kwFlags) &&
    !skillDb.flag('NoAdditionalProjectiles', flags, kwFlags)
  ) {
    let barrageGemQual: number | undefined;
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = getGemById('poe2', gm.gemId);
        if (gd && gd.id === 'poe2_barrage') {
          barrageGemQual = gm.quality ?? 0;
          break;
        }
      }
      if (barrageGemQual !== undefined) break;
    }
    if (barrageGemQual !== undefined) {
      const removableFrenzy = skillDb.flag('CannotConsumeCharges', flags, kwFlags)
        ? 0
        : (skillDb.getEvalContext().multipliers.RemovableFrenzyCharge ?? 0);
      const barrageRepeats = 2 + Math.max(0, removableFrenzy);
      const repeatDmgMod = 0.5 + Math.trunc(Math.max(0, barrageGemQual) * 0.25) / 100;
      const dpsMulti = (1 + barrageRepeats) * repeatDmgMod;
      if (dpsMulti > 0) {
        skillDb.addMod({
          name: 'DPS',
          type: 'MORE',
          value: dpsMulti,
          flags: 0,
          keywordFlags: 0,
          source: 'Barrage Repeats',
        });
      }
    }
  }

  // PoE 2 Hazards `Chance To Rearm` (`CalcOffence.lua:1647-1650`) & `GrenadeActivateTwice` (`CalcOffence.lua:1281-1284`)
  if (build.game === 'poe2' && skillDb.flag('CanCreateHazards', flags, kwFlags)) {
    const rearmChance = Math.min(100, Math.max(0, skillDb.sum('BASE', 'HazardRearmChance', flags, kwFlags)));
    if (rearmChance > 0) {
      skillDb.addMod({
        name: 'DPS',
        type: 'MORE',
        value: rearmChance,
        flags: 0,
        keywordFlags: 0,
        source: 'Chance To Rearm',
      });
    }
  }
  if (
    build.game === 'poe2' &&
    (effectiveSkillTypeSet.has('grenade') || activeDef.tags.some((t) => t.toLowerCase() === 'grenade'))
  ) {
    const grenadeTwice = Math.min(100, Math.max(0, skillDb.sum('BASE', 'GrenadeActivateTwice', flags, kwFlags)));
    if (grenadeTwice > 0) {
      skillDb.addMod({
        name: 'DPS',
        type: 'MORE',
        value: grenadeTwice,
        flags: 0,
        keywordFlags: 0,
        source: 'Repeating Explosives',
      });
    }
  }
  // PoE 2 Dance with Death (`25% more Skill Speed while Off Hand is empty and using a 1H Martial Weapon`)
  if (
    build.game === 'poe2' &&
    !activeWeapons.off &&
    !build.equipped[offSlotLabel] &&
    mainWeaponStats &&
    !mainWeaponStats.twoHanded &&
    mainWeaponStats.weaponType !== 'Wand' &&
    (mainWeaponStats.weaponType as string) !== 'Sceptre' &&
    !/sceptre/i.test(activeWeapons.main?.baseName ?? '')
  ) {
    const dwdMore = skillDb.sum('BASE', 'DanceWithDeathSkillSpeedMore', flags, kwFlags);
    if (dwdMore > 0) {
      skillDb.addMod({
        name: 'Speed',
        type: 'MORE',
        value: dwdMore,
        flags: 0,
        keywordFlags: 0,
        source: 'Dance with Death',
      });
    }
  }

  // PoE 1 sustained Unleash: seals recover independently of cast speed, including
  // Spell Echo's speed bonus. The original cast has a 10% additional time penalty.
  if (build.game === 'poe1' && !isAttack && effectiveSkillTypeSet.has('canrapidfire') &&
    skillDb.flag('HasSeals', flags, kwFlags) && !skillDb.flag('NoRepeatBonuses', flags, kwFlags) &&
    !activeSkillData?.hitTimeOverride && !skillDb.flag('UseMaxUnleash', flags, kwFlags)) {
    const sealFrequency = skillDb.sum('BASE', 'SealGainFrequency', flags, kwFlags);
    const sealGainMod = Math.max(0, 1 + skillDb.sum('INC', ['SealGainFrequency', 'UnleashSealGainFrequency'], flags, kwFlags) / 100) *
      skillDb.more('SealGainFrequency', flags, kwFlags);
    const sealRepeatMod = Math.max(0, 1 + skillDb.sum('INC', 'SealRepeatPenalty', flags, kwFlags) / 100) *
      skillDb.more('SealRepeatPenalty', flags, kwFlags);
    const castSpeedMod = Math.max(0.05, 1 + skillDb.sum('INC', 'Speed', flags, kwFlags) / 100) *
      skillDb.more('Speed', flags, kwFlags);
    const actionSpeed = Math.max(skillDb.max('MinimumActionSpeed', flags, kwFlags) ?? 0,
      100 + skillDb.sum('INC', 'ActionSpeed', flags, kwFlags)) / 100;
    if (sealFrequency > 0 && actionSpeed > 0) {
      const extraHits = sealGainMod / sealFrequency * (activeDef.castTime ?? 0.75) /
        (1.1 * castSpeedMod * actionSpeed) * sealRepeatMod;
      skillDb.addMod({ name: 'DPS', type: 'MORE', value: extraHits * 100,
        flags: 0, keywordFlags: 0, source: 'Unleash seal recovery' });
    }
  }

  // PoE 2 Unleash Seals (`HasSeals` + `DamageSeal`, `CalcOffence.lua:1291-1313`)
  if (
    build.game === 'poe2' &&
    !isAttack &&
    skillDb.flag('HasSeals', flags, kwFlags) &&
    skillDb.flag('DamageSeal', flags, kwFlags) &&
    !skillDb.flag('NoRepeatBonuses', flags, kwFlags) &&
    !(typeof activeSkillData?.hitTimeOverride === 'number' && activeSkillData.hitTimeOverride > 0)
  ) {
    const rawCastTime = activeDef.castTime ?? 0.75;
    const rawCastSpdMult =
      Math.max(0.05, 1 + skillDb.sum('INC', 'Speed', flags, kwFlags) / 100) *
      skillDb.more('Speed', flags, kwFlags);
    const totalCastSpd = rawCastTime > 0 ? (1 / rawCastTime) * rawCastSpdMult : 0;
    const sealFreqBase = skillDb.sum('BASE', 'SealGainFrequency', flags, kwFlags);
    const sealFreqMod =
      Math.max(0.05, 1 + skillDb.sum('INC', 'SealGainFrequency', flags, kwFlags) / 100) *
      skillDb.more('SealGainFrequency', flags, kwFlags);
    const sealCooldown = (rawCastTime * sealFreqBase) / sealFreqMod / 100;
    const sealRepeatMult =
      Math.max(0, 1 + skillDb.sum('INC', 'SealRepeatPenalty', flags, kwFlags) / 100) *
      skillDb.more('SealRepeatPenalty', flags, kwFlags);
    if (sealCooldown > 0 && totalCastSpd > 0) {
      const unleashDpsMore =
        Math.round(((1 / sealCooldown / (totalCastSpd * 1.1)) * sealRepeatMult) * 10000) / 100;
      if (unleashDpsMore > 0) {
        skillDb.addMod({
          name: 'DPS',
          type: 'MORE',
          value: unleashDpsMore,
          flags: 0,
          keywordFlags: 0,
          source: 'Unleash',
        });
      }
    }
  }

  const flatBaseSpeedTime = skillDb.sum('BASE', 'Speed', flags, kwFlags);
  let baseTimeSec: number;
  if (isMineSkill) {
    baseTimeSec = 0.3;
  } else if (isTrapSkill) {
    baseTimeSec = 0.6;
  } else if (isAttack) {
    if (build.game === 'poe2' && Boolean(activeSkillData?.castTimeOverridesAttackTime)) {
      let localWepSpdInc = 0;
      if (activeWeapons.main) {
        const expMain = expandPoe2LocalRunes
          ? expandPoe2LocalRunes(mainSlotLabel, activeWeapons.main)
          : activeWeapons.main;
        for (const rl of [...expMain.implicits, ...expMain.explicits]) {
          const cl = rl.replace(/^\{[^}]*\}/g, '').trim();
          const mSpd = cl.match(/^(\d+)% (increased|reduced) Attack Speed$/i);
          if (mSpd) {
            localWepSpdInc += (mSpd[2]!.toLowerCase() === 'reduced' ? -1 : 1) * Number(mSpd[1]);
          }
        }
      }
      baseTimeSec = (activeDef.castTime ?? 1) / Math.max(0.1, 1 + localWepSpdInc / 100);
    } else if (skillFixedAttackTimeMs !== undefined) {
      baseTimeSec = skillFixedAttackTimeMs / 1000 / Math.max(0.05, resolvedAtkSpeedMult) + flatBaseSpeedTime;
    } else {
      baseTimeSec = 1 / Math.max(0.05, weaponBaseAps * resolvedAtkSpeedMult) + flatBaseSpeedTime;
    }
  } else {
    baseTimeSec = (activeDef.castTime ?? 0.75) + flatBaseSpeedTime;
  }
  const hasMultistrikeSup =
    compatibleSupportNames.has('multistrike') ||
    compatibleSupportNames.has('awakened multistrike') ||
    compatibleSupportNames.has('greater multistrike');
  const baseSpeedQueryFlags =
    isAttack && hasMultistrikeSup && (activeDef.modFlags & ModFlag.Melee) !== 0
      ? flags | ModFlag.Melee
      : flags;
  const speedQueryFlags =
    isAttack && skillDb.flag('CastSpeedAppliesToAttackSpeed', flags, kwFlags)
      ? baseSpeedQueryFlags | ModFlag.Cast | ModFlag.Spell
      : baseSpeedQueryFlags;
  if (build.game === 'poe1' && isAttack && postUniqueRes?.perseveranceGrantedOnslaught) {
    const suppliedOnslaught = skillDb.calcStat('Speed', speedQueryFlags, kwFlags).sources
      .filter((source) => source.type === 'INC' && /perseverance.*onslaught/i.test(source.source))
      .reduce((sum, source) => sum + Number(source.value), 0);
    if (suppliedOnslaught > 0) {
      const scaledOnslaught = Math.floor(20 * Math.max(0,
        1 + skillDb.sum('INC', ['OnslaughtEffect', 'BuffEffectOnSelf'], flags, kwFlags) / 100));
      skillDb.addMod({ name: 'Speed', type: 'INC', value: scaledOnslaught - suppliedOnslaught,
        flags: ModFlag.Attack, keywordFlags: 0, source: 'Onslaught effect' });
    }
  }
  if (build.game === 'poe1' && skillDb.flag('OnslaughtFromRecentSkill', speedQueryFlags, kwFlags) &&
      !skillDb.calcStat('Speed', speedQueryFlags, kwFlags).sources.some(source => /onslaught/i.test(source.source))) {
    const value = Math.floor(20 * Math.max(0,
      1 + skillDb.sum('INC', ['OnslaughtEffect', 'BuffEffectOnSelf']) / 100));
    // Separate attack and cast modifiers let Wilma inherit both increases.
    for (const flag of [ModFlag.Attack, ModFlag.Cast]) {
      skillDb.addMod({ name: 'Speed', type: 'INC', value, flags: flag,
        keywordFlags: 0, source: 'Onslaught' });
    }
  }
  const speedInc =
    (build.game === 'poe1' && isMineSkill
      ? skillDb.sum('INC', 'MineLayingSpeed', speedQueryFlags, kwFlags)
      : build.game === 'poe1' && isTrapSkill
        ? skillDb.sum('INC', 'TrapThrowingSpeed', speedQueryFlags, kwFlags)
        : skillDb.sum('INC', 'Speed', speedQueryFlags, kwFlags) +
          (isMineSkill ? skillDb.sum('INC', 'MineLayingSpeed', speedQueryFlags, kwFlags) : 0) +
          (isTrapSkill ? skillDb.sum('INC', 'TrapThrowingSpeed', speedQueryFlags, kwFlags) : 0)) +
    specialSkillDmg.hitRateIncPct;
  const isPoe2Flicker = build.game === 'poe2' && activeNameLower === 'flicker strike';
  // Wilma redirects increases/reductions, not more/less cast-speed multipliers.
  const speedMoreQueryFlags = build.game === 'poe1' ? baseSpeedQueryFlags : speedQueryFlags;
  const skillTimeDiv = isAttack
    ? Math.max(0.1, skillDb.more('SkillAttackTime', speedQueryFlags, kwFlags))
    : 1;
  const speedMore =
    (build.game === 'poe1' && isMineSkill
      ? skillDb.more('MineLayingSpeed', speedQueryFlags, kwFlags)
      : build.game === 'poe1' && isTrapSkill
        ? skillDb.more('TrapThrowingSpeed', speedQueryFlags, kwFlags)
        : (skillDb.more('Speed', speedMoreQueryFlags, kwFlags) / skillTimeDiv) *
          (isMineSkill ? skillDb.more('MineLayingSpeed', speedQueryFlags, kwFlags) : 1) *
          (isTrapSkill ? skillDb.more('TrapThrowingSpeed', speedQueryFlags, kwFlags) : 1)) *
    (isPoe2Flicker ? 1 : specialSkillDmg.hitRateMoreMult);
  const combinedSpeedMult =
    build.game === 'poe2'
      ? Math.round(Math.max(0.05, 1 + speedInc / 100) * speedMore * 100) / 100
      : Math.max(0.05, 1 + speedInc / 100) * speedMore;
  const extraTotalAttackTime = isAttack ? Math.max(0, skillDb.sum('BASE', 'TotalAttackTime', flags, kwFlags)) : 0;
  const extraTotalCastTime = !isAttack ? Math.max(0, skillDb.sum('BASE', 'TotalCastTime', flags, kwFlags)) : 0;
  const totalUseTimeSec =
    baseTimeSec > 0 && combinedSpeedMult > 0
      ? baseTimeSec / combinedSpeedMult + extraTotalAttackTime + extraTotalCastTime
      : 0;
  // Action Speed (Boots Eldritch implicit + Tailwind + Trickster One Step Ahead 108% floor; PoB1 CalcOffence.lua)
  // Also evaluate conditional Tailwind (e.g. Hunter boots "You have Tailwind if you have dealt a Critical Strike Recently")
  // if it became active once skillDb's combat CritRecently condition is populated.
  if (
    build.game === 'poe1' &&
    skillDb.flag('Condition:Tailwind', flags, kwFlags) &&
    !skillDb.calcStat('ActionSpeed', flags, kwFlags).sources.some((s) => s.source === 'Tailwind')
  ) {
    const twEff = skillDb.sum('INC', 'TailwindEffect', flags, kwFlags);
    const twVal = Math.floor(8 * Math.max(0, 1 + twEff / 100) + 1e-9);
    if (twVal > 0) {
      skillDb.addMod({ name: 'ActionSpeed', type: 'INC', value: twVal, flags: 0, keywordFlags: 0, source: 'Tailwind' });
    }
  }
  const minActionSpeedPct =
    build.game === 'poe1'
      ? (skillDb.max('MinimumActionSpeed', flags, kwFlags) ??
        (skillDb.flag('OneStepAhead', flags, kwFlags) ? 105 : 0))
      : 0;
  const actionSpeedMult = build.game === 'poe1' && (proxyKwFlags & KeywordFlag.Totem) !== 0
    ? Math.max(0.01, 1 + skillDb.sum('INC', 'TotemActionSpeed') / 100)
    : Math.max(minActionSpeedPct, Math.max(1, 100 + skillDb.sum('INC', 'ActionSpeed', flags, kwFlags))) / 100;
  let speedExact = totalUseTimeSec > 0 ? (1 / totalUseTimeSec) * actionSpeedMult : 0;
  if (build.game === 'poe2' && activeDef.castTime === 0 && effectiveSkillTypeSet.has('noattackorcasttime')) {
    speedExact = 0;
  }
  // PoE 1 MineThrowCount (Minefield +4 -> 5 / 1.4 = 3.571x effective mines/sec; PoB1 CalcOffence.lua:1365-1377)
  if (isMineSkill && speedExact > 0) {
    const mineThrowCount = Math.max(1, 1 + skillDb.sum('BASE', 'MineThrowCount', flags, kwFlags));
    if (mineThrowCount > 1) {
      speedExact = (speedExact * mineThrowCount) / (1 + (mineThrowCount - 1) * 0.1);
    }
  }
  let supportAddedCooldown = 0;
  if (build.game === 'poe2') {
    for (const gm of mainGroup.gems) {
      if (!gm.enabled) continue;
      const gd = getGemById('poe2', gm.gemId);
      if (!gd || gd.category !== 'support') continue;
      if (/^poe2_supportmeta/i.test(gd.id)) continue;
      const supCd =
        gd.cooldown ??
        (typeof gd.skillData?.cooldown === 'number' && gd.skillData.cooldown > 0
          ? gd.skillData.cooldown
          : 0);
      if (supCd > 0) supportAddedCooldown += supCd;
    }
  }
  const baseSkillCooldown =
    activeDef.cooldown ??
    (typeof activeSkillData?.cooldown === 'number' && activeSkillData.cooldown > 0
      ? activeSkillData.cooldown
      : 0);
  const rawEffCooldown =
    baseSkillCooldown +
    supportAddedCooldown +
    Math.max(0, skillDb.sum('BASE', 'CooldownTime', flags, kwFlags));
  const effCooldown = rawEffCooldown > 0 ? rawEffCooldown : undefined;
  if (effCooldown && effCooldown > 0 && !specialSkillDmg.bypassCooldown) {
    const cdr = Math.max(0, skillDb.sum('INC', 'CooldownRecovery', flags, kwFlags));
    const cdRepeats = Math.max(1, 1 + skillDb.sum('BASE', 'RepeatCount', flags, kwFlags));
    const rawCooldownTime = effCooldown / ((1 + cdr / 100) *
      (build.game === 'poe1' ? skillDb.more('CooldownRecovery', flags, kwFlags) : 1));
    const cooldownTime = build.game === 'poe1' && Number(activeSkillData?.storedUses ?? 1) <= 1
      ? Math.ceil(rawCooldownTime / 0.033 - 1e-9) * 0.033 : rawCooldownTime;
    const cdRate = cdRepeats / cooldownTime;
    speedExact = Math.min(speedExact, cdRate);
  }
  let triggerRate: number | undefined;

  if (linkedSnipe && linkedSnipeStages > 0) {
    const index = activeCandidates.indexOf(linkedSnipe);
    const source = computeGroupOffence(build, baseBuses, _defence,
      { ...mainGroup, mainActiveSkillIndex: index + 1 }, uniqueGearResult,
      activePowerCharges, squireBridgedSupports, preUniqueRes, postUniqueRes,
      expandPoe2LocalRunes).offence;
    speedExact = source.speed / Math.max(0.5, linkedSnipeStages - 0.5);
    triggerRate = Math.round(speedExact * 100) / 100;
  } else if (build.game === 'poe1' && !isAttack && compatibleSupportNames.has('cast when stunned')) {
    const cdr = skillDb.sum('INC', 'CooldownRecovery', flags, kwFlags);
    speedExact = computeTriggeredSkillRate({ cooldown: 0.1, icdrPct: cdr,
      attackCritRate: Infinity }).triggerCap;
    triggerRate = Math.round(speedExact * 100) / 100;
  } else if (!isAttack && skillDb.flag('CastOnCrit') && triggerAttackDef) {
    const cdr = Math.max(0, skillDb.sum('INC', 'CooldownRecovery', flags, kwFlags));
    const atkFlags = triggerAttackDef.modFlags | ModFlag.Attack | ModFlag.Hit | weaponTypeToModFlags(weaponStats?.weaponType, weaponStats?.twoHanded);
    const atkKw = triggerAttackDef.keywordFlags | KeywordFlag.Attack | KeywordFlag.Hit;
    const trigSkillData = triggerAttackDef.skillData;
    const trigNameLower = triggerAttackDef.name.en.trim().toLowerCase();
    const rawTrigAtkSpdMult =
      triggerAttackDef.attackSpeedMultiplier ??
      (typeof trigSkillData?.attackSpeedMultiplier === 'number'
        ? Math.max(0.05, 1 + trigSkillData.attackSpeedMultiplier / 100)
        : 1);
    const trigAtkSpdMult =
      rawTrigAtkSpdMult === 1 && (trigNameLower === 'cyclone' || trigNameLower === 'vaal cyclone')
        ? 3
        : rawTrigAtkSpdMult;
    const trigStageSpeedMore =
      trigNameLower === 'cyclone of tumult'
        ? 1 + 0.25 * (skillDb.getEvalContext().multipliers.CycloneofTumultStage ?? 5)
        : 1;
    const atkBaseAps = weaponBaseAps * trigAtkSpdMult;
    // Include Attack-only supports (e.g. Faster Attacks socketed or granted by weapon "Supported by Level X Faster Attacks")
    // that were excluded from Spell skillDb when computing Cyclone / trigger attack APS.
    let extraTrigAtkSpeedInc = 0;
    const cocSlotItem = mainGroup.slot ? build.items[build.equipped[mainGroup.slot] ?? ''] : undefined;
    if (cocSlotItem) {
      for (const rawL of [...cocSlotItem.implicits, ...cocSlotItem.explicits]) {
        const cleanL = rawL.replace(/\{[^}]*\}/g, '').trim();
        const mFa = cleanL.match(/^Socketed Gems are Supported by Level (\d+) Faster Attacks$/i);
        if (mFa) {
          const faLv = Math.max(1, Math.min(30, Number(mFa[1])));
          extraTrigAtkSpeedInc += 25 + faLv - 1; // Faster Attacks: 25% at Lv1, +1% per level (44% at Lv20)
        }
      }
    }
    for (const gm of mainGroup.gems) {
      if (!gm.enabled) continue;
      const gd = getGemById('poe1', gm.gemId);
      if (!gd || gd.category !== 'support') continue;
      if (gd.name.en.trim().toLowerCase().replace(/\s+support$/i, '') === 'faster attacks') {
        const faLv = Math.max(1, Math.min(30, gm.level));
        extraTrigAtkSpeedInc += 25 + faLv - 1 + Math.floor((gm.quality ?? 0) * 0.5);
      }
    }
    let atkAps =
      atkBaseAps *
      Math.max(0.05, 1 + (skillDb.sum('INC', 'Speed', atkFlags, atkKw) + extraTrigAtkSpeedInc) / 100) *
      skillDb.more('Speed', atkFlags, atkKw) *
      trigStageSpeedMore *
      actionSpeedMult;
    const trigGemInst = mainGroup.gems.find(
      (g) => g.enabled && getGemById(build.game, g.gemId)?.id === triggerAttackDef.id,
    );
    if (trigNameLower === 'lancing steel of spraying' && trigGemInst?.skillPart === 2) {
      const lancingProj = Math.max(1, 8 + skillDb.sum('BASE', 'ProjectileCount', atkFlags, atkKw));
      atkAps *= lancingProj;
    }

    let atkHitChance = 100;
    if (!skillDb.flag('HitsCantBeEvaded', atkFlags, atkKw) && !skillDb.flag('CannotBeEvaded', atkFlags, atkKw)) {
      const acc = Math.max(1, skillDb.calcStat('Accuracy', atkFlags, atkKw).total);
      const eEva = Math.max(1, build.config.enemyEvasion + groupEnemyDb.sum('BASE', 'Evasion'));
      const rawHit = (acc / (acc + Math.pow(eEva / 5, 0.9))) * 125;
      atkHitChance = Math.min(100, Math.max(5, Math.round(rawHit)));
    }
    const atkNeverCrit = skillDb.flag('NeverCrit', atkFlags, atkKw);
    const atkFlatBaseCrit = skillDb.sum('BASE', 'BaseCritChance', atkFlags, atkKw);
    let atkPreCrit = atkNeverCrit
      ? 0
      : Math.min(
          100,
          (weaponBaseCrit + enemyCritBonus + atkFlatBaseCrit) *
            Math.max(0, 1 + skillDb.sum('INC', 'CritChance', atkFlags, atkKw) / 100) *
            skillDb.more('CritChance', atkFlags, atkKw),
        );
    if (build.game === 'poe1' && (compatibleSupportNames.has('controlled destruction') ||
      compatibleSupportNames.has('awakened controlled destruction') || hasDiamondShrine)) {
      // The trigger attack has its own support eligibility and skill context.
      // Spell-only supports must not change the attack's critical strike chance.
      const triggerIndex = activeCandidates.findIndex((candidate) => candidate.def === triggerAttackDef);
      const attack = computeGroupOffence(build, baseBuses, _defence,
        { ...mainGroup, mainActiveSkillIndex: triggerIndex + 1 }, uniqueGearResult,
        activePowerCharges, squireBridgedSupports, preUniqueRes, postUniqueRes,
        expandPoe2LocalRunes).offence;
      atkAps = attack.speed;
      atkHitChance = attack.hitChance;
      // The reported attack critical chance already contains its accuracy
      // validation; computeTriggeredSkillRate applies that validation below.
      atkPreCrit = attack.hitChance > 0 ? attack.critChance * 100 / attack.hitChance : 0;
    }
    const trigRes = computeTriggeredSkillRate({
      cooldown: 0.15,
      icdrPct: cdr,
      attackAps: atkAps,
      attackHitChancePct: atkHitChance,
      attackCritChancePct: atkPreCrit,
    });
    const effRate = (trigRes.syncedTriggerRate ?? trigRes.effectiveTriggerRate) *
      (build.game === 'poe1' && skillDb.flag('HaveTriggerBots') ? 2 : 1);
    speedExact = effRate;
    triggerRate = Math.round(effRate * 100) / 100;
  } else if (
    build.game === 'poe1' &&
    !isAttack &&
    (compatibleSupportNames.has('cast while channelling') ||
      compatibleSupportNames.has('awakened cast while channelling'))
  ) {
    const cwcGem = mainGroup.gems.find((g) => {
      if (!g.enabled) return false;
      const gd = getGemById('poe1', g.gemId);
      if (!gd) return false;
      const n = gd.name.en.trim().toLowerCase().replace(/\s+support$/i, '');
      return n === 'cast while channelling' || n === 'awakened cast while channelling';
    });
    const isAwk = Boolean(cwcGem && /awakened/i.test(getGemById('poe1', cwcGem.gemId)?.name.en ?? ''));
    const cwcLv = Math.max(1, cwcGem?.level ?? (isAwk ? 5 : 20));
    const interval = isAwk
      ? Math.max(0.28, 0.35 - Math.max(0, cwcLv - 1) * 0.0125)
      : Math.max(0.30, 0.445 - Math.max(0, cwcLv - 1) * 0.005);
    const effRate = 1 / interval;
    speedExact = effRate;
    triggerRate = Math.round(effRate * 100) / 100;
  } else if (
    build.game === 'poe1' &&
    !isAttack &&
    (mainGroup.slot === 'Weapon 1' || mainGroup.slot === 'Weapon 2')
  ) {
    // PoE 1 Weapon-Triggered Spells: Mjolner (0.25s CD on hit, Lightning spells) & Cospri's Malice (0.25s CD on melee crit, Cold spells)
    const sockItemId = build.equipped[mainGroup.slot];
    const sockItem = sockItemId ? build.items[sockItemId] : undefined;
    const sockNameL = (sockItem?.name ?? '').trim().toLowerCase();
    const isMjolner =
      (sockNameL === 'mjolner' || sockNameL === 'mjölner') &&
      ((kwFlags & KeywordFlag.Lightning) !== 0 || activeDef.tags.some((t) => t.toLowerCase() === 'lightning'));
    const isCospris =
      sockNameL === "cospri's malice" &&
      ((kwFlags & KeywordFlag.Cold) !== 0 || activeDef.tags.some((t) => t.toLowerCase() === 'cold'));
    if (isMjolner || isCospris) {
      // Find best enabled melee attack trigger skill in another skill group (e.g. Cyclone)
      let trigAtkDef: GemDefinition | undefined;
      for (const grp of build.skills) {
        if (!grp.enabled || grp.slot === mainGroup.slot) continue;
        for (const gm of grp.gems) {
          if (!gm.enabled) continue;
          const gd = getGemById('poe1', gm.gemId);
          if (!gd || gd.category !== 'active') continue;
          if ((gd.modFlags & ModFlag.Attack) !== 0 && (gd.modFlags & ModFlag.Melee) !== 0) {
            const gn = gd.name.en.trim().toLowerCase();
            if (gn.startsWith('cyclone') || !trigAtkDef) {
              trigAtkDef = gd;
            }
          }
        }
      }
      if (trigAtkDef) {
        const cdr = Math.max(0, skillDb.sum('INC', 'CooldownRecovery', flags, kwFlags));
        const trigWep = mainGroup.slot === 'Weapon 2' ? (offWeaponStats ?? weaponStats) : weaponStats;
        const trigBaseAps = trigWep?.attacksPerSecond ?? 1.2;
        const atkFlags =
          trigAtkDef.modFlags |
          ModFlag.Attack |
          ModFlag.Hit |
          weaponTypeToModFlags(trigWep?.weaponType, trigWep?.twoHanded);
        const atkKw = trigAtkDef.keywordFlags | KeywordFlag.Attack | KeywordFlag.Hit;
        const tNameL = trigAtkDef.name.en.trim().toLowerCase();
        const rawMult =
          trigAtkDef.attackSpeedMultiplier ??
          (typeof trigAtkDef.skillData?.attackSpeedMultiplier === 'number'
            ? Math.max(0.05, 1 + trigAtkDef.skillData.attackSpeedMultiplier / 100)
            : 1);
        const tMult = rawMult === 1 && (tNameL === 'cyclone' || tNameL === 'vaal cyclone') ? 3 : rawMult;
        const atkAps =
          trigBaseAps *
          tMult *
          Math.max(0.05, 1 + skillDb.sum('INC', 'Speed', atkFlags, atkKw) / 100) *
          skillDb.more('Speed', atkFlags, atkKw) *
          actionSpeedMult;
        let atkHitChance = 100;
        if (!skillDb.flag('HitsCantBeEvaded', atkFlags, atkKw) && !skillDb.flag('CannotBeEvaded', atkFlags, atkKw)) {
          const acc = Math.max(1, skillDb.calcStat('Accuracy', atkFlags, atkKw).total);
          const eEva = Math.max(1, build.config.enemyEvasion + groupEnemyDb.sum('BASE', 'Evasion'));
          atkHitChance = Math.min(100, Math.max(5, Math.round((acc / (acc + Math.pow(eEva / 5, 0.9))) * 125)));
        }
        let atkCritChance = 100;
        if (isCospris) {
          const atkNeverCrit = skillDb.flag('NeverCrit', atkFlags, atkKw);
          const atkFlatCrit = skillDb.sum('BASE', 'BaseCritChance', atkFlags, atkKw);
          atkCritChance = atkNeverCrit
            ? 0
            : Math.min(
                100,
                ((trigWep?.critChance ?? 5.5) + enemyCritBonus + atkFlatCrit) *
                  Math.max(0, 1 + skillDb.sum('INC', 'CritChance', atkFlags, atkKw) / 100) *
                  skillDb.more('CritChance', atkFlags, atkKw),
              );
        }
        // Count enabled matching spells socketed in the same trigger weapon (Mjolner/Cospri's rotates through them!)
        const sameSlotSpells = mainGroup.gems.filter((gm) => {
          if (!gm.enabled) return false;
          const gd = getGemById('poe1', gm.gemId);
          if (!gd || gd.category !== 'active' || (gd.modFlags & ModFlag.Spell) === 0) return false;
          return isMjolner
            ? (gd.keywordFlags & KeywordFlag.Lightning) !== 0 || gd.tags.some((t) => t.toLowerCase() === 'lightning')
            : (gd.keywordFlags & KeywordFlag.Cold) !== 0 || gd.tags.some((t) => t.toLowerCase() === 'cold');
        }).length;
        const trigRes = computeTriggeredSkillRate({
          cooldown: 0.25,
          icdrPct: cdr,
          attackAps: atkAps,
          attackHitChancePct: atkHitChance,
          attackCritChancePct: atkCritChance,
          simulateServerTicks: true,
        });
        const effRate = (trigRes.syncedTriggerRate ?? trigRes.effectiveTriggerRate) / Math.max(1, sameSlotSpells);
        speedExact = effRate;
        triggerRate = Math.round(effRate * 100) / 100;
      }
    }
  } else if (
    poe2MetaResolution?.isMetaGroup &&
    poe2MetaResolution.estimatedTriggerRate > 0
  ) {
    speedExact = poe2MetaResolution.estimatedTriggerRate;
    triggerRate = poe2MetaResolution.estimatedTriggerRate;
  }
  // PoE 2 Crossbows: adjust effective firing rate ONLY when skill explicitly defines `reloadTime > 0` (CalcOffence.lua:3020)
  const crossbowBoltCount =
    build.game === 'poe2'
      ? (typeof activeSkillData?.boltCount === 'number' && activeSkillData.boltCount > 0
          ? activeSkillData.boltCount
          : skillDb.sum('BASE', 'CrossbowBoltCount', flags, kwFlags))
      : 0;
  const crossbowBaseReloadTable: Record<string, number> = {
    'makeshift crossbow': 0.8,
    'tense crossbow': 0.85,
    'sturdy crossbow': 0.75,
    'varnished crossbow': 0.8,
    'dyad crossbow': 1.1,
    'alloy crossbow': 0.7,
    'bombard crossbow': 0.75,
    'construct crossbow': 0.8,
    'blackfire crossbow': 0.85,
    'piercing crossbow': 0.85,
    'cumbrous crossbow': 0.9,
    'dedalian crossbow': 0.85,
    'esoteric crossbow': 0.8,
    'taut crossbow': 0.85,
    'robust crossbow': 0.75,
    'painted crossbow': 0.8,
    'twin crossbow': 1.1,
    'cannonade crossbow': 0.75,
    'bleak crossbow': 0.8,
    'runeforged makeshift crossbow': 0.8,
    'runeforged tense crossbow': 0.85,
    'runemastered tense crossbow': 0.6,
    'runeforged sturdy crossbow': 0.85,
    'runeforged dyad crossbow': 1.1,
    'runemastered dyad crossbow': 0.75,
    'runeforged bombard crossbow': 0.75,
    'stout crossbow': 0.75,
    'engraved crossbow': 0.8,
    'flexed crossbow': 0.85,
    'gemini crossbow': 1.1,
    'siege crossbow': 0.75,
    'desolate crossbow': 0.8,
    'elegant crossbow': 0.85,
  };
  const rawWeaponCrossbowReload =
    activeWeapons.main?.baseName
      ? crossbowBaseReloadTable[activeWeapons.main.baseName.trim().toLowerCase()]
      : undefined;
  let weaponCrossbowReload = rawWeaponCrossbowReload;
  if (rawWeaponCrossbowReload && activeWeapons.main && weaponStats) {
    // PoB 2 Classes/Item.lua:2510-2513:
    // weaponData.ReloadSpeedInc = calcLocal(modList, "ReloadSpeed", "INC", ModFlag.Attack) + weaponData.AttackSpeedInc
    // weaponData.ReloadTime = round(ReloadTimeBase / (1 + ReloadSpeedInc / 100), 2)
    const rawBaseAps = getBaseItemStats(activeWeapons.main.baseName, 0, 'poe2')?.weapon?.attacksPerSecond;
    const localAsMult =
      rawBaseAps && rawBaseAps > 0 && weaponStats.attacksPerSecond > 0
        ? weaponStats.attacksPerSecond / rawBaseAps
        : 1;
    if (localAsMult > 0 && Math.abs(localAsMult - 1) > 1e-4) {
      weaponCrossbowReload = Math.round((rawWeaponCrossbowReload / localAsMult) * 100) / 100;
    }
  }
  const crossbowBaseReload =
    build.game === 'poe2' &&
    weaponStats?.weaponType === 'Crossbow' &&
    !effectiveSkillTypeSet.has('grenade')
      ? typeof activeSkillData?.reloadTime === 'number' && activeSkillData.reloadTime > 0
        ? activeSkillData.reloadTime
        : crossbowBoltCount > 0 && activeNameLower !== 'crossbow shot'
          ? (weaponCrossbowReload ?? 0.8)
          : 0
      : 0;
  // A matching ammo effect copies its actual bolt count, including zero.
  // The upstream minimum-one fallback is only for an unmatched ammo effect.
  if (build.game === 'poe2' && weaponStats?.weaponType === 'Crossbow' &&
      activeDef.skillTypes?.includes('CrossbowAmmoSkill') && crossbowBoltCount <= 0 &&
      !effectiveSkillTypeSet.has('grenade')) {
    speedExact = 0;
  }
  if (crossbowBaseReload > 0 && crossbowBoltCount > 0 && speedExact > 0) {
    const noConsumePct = Math.min(
      100,
      Math.max(0, skillDb.sum('BASE', ['ChanceToNotConsumeAmmo', 'CrossbowNoConsumeAmmoChance'], flags, kwFlags)),
    );
    const instantReloadPct = Math.min(
      100,
      Math.max(0, skillDb.sum('BASE', ['InstantReloadChance', 'CrossbowInstantReloadChance'], flags, kwFlags)),
    );
    if (noConsumePct < 100) {
      const effBolts = crossbowBoltCount / Math.max(0.01, 1 - noConsumePct / 100);
      const reloadInc = skillDb.sum('INC', ['ReloadSpeed', 'Speed'], flags, kwFlags);
      const reloadMore =
        skillDb.more('ReloadSpeed', flags, kwFlags) * skillDb.more('Speed', flags, kwFlags);
      const effReloadSec =
        (crossbowBaseReload / Math.max(0.05, (1 + reloadInc / 100) * reloadMore)) *
        (1 - instantReloadPct / 100);
      const totalFiringTime = effBolts / speedExact;
      speedExact = effBolts / Math.max(0.01, totalFiringTime + effReloadSec);
    }
  }
  // The channel spawns parallel one-use clones. Its clock belongs to the meta
  // skill, so neither the payload attack time nor clone speed supports enter it.
  const hollowFormChannel = martialArtistOption(build, 'hollowFormChannelDps') &&
    isMartialArtistSkill(poe2MetaResolution?.metaDef, 'poe2_hollowform', 'MetaHollowFormPlayer');
  if (hollowFormChannel) {
    const channelDb = baseBuses.playerDb.clone();
    const metaDef = poe2MetaResolution!.metaDef!;
    const metaGem = poe2MetaResolution!.metaGem!;
    const channelSupports = resolveCompatibleSupports(metaDef, supportCandidates, { activeInstance: metaGem });
    channelDb.setEvalContext({ ...channelDb.getEvalContext(),
      skillTypes: Object.fromEntries([...channelSupports.effectiveSkillTypes].map(type => [type, true])) });
    for (const support of channelSupports.compatible) {
      const bonus = resolveGemBonuses(support.gem, baseBuses.playerDb, socketedRules);
      const level = Math.max(1, Math.min(40, support.instance.level + bonus.levelBonus));
      const quality = support.instance.quality + bonus.qualityBonus;
      const levelEntry = resolveGemLevelEntry(support.gem, level);
      const mods = (levelEntry?.compiledMods ?? support.gem.compiledMods ?? []).filter(mod =>
        mod.name === 'Speed' || mod.name === 'ActionSpeed');
      const qualityMods = (support.gem.qualityCompiledMods ?? []).filter(mod =>
        mod.name === 'Speed' || mod.name === 'ActionSpeed').map(mod => ({ ...mod,
          value: typeof mod.value === 'number' ? mod.value * quality : mod.value }));
      injectCompiledGemMods(channelDb, groupEnemyDb, groupMinionDb, [...mods, ...qualityMods],
        `Channel support: ${support.gem.name.en}`, { game: build.game });
    }
    const channelFlags = ModFlag.Attack | ModFlag.Melee | weaponModFlags;
    const channelKw = KeywordFlag.Attack;
    const channelSpeedMult = Math.max(0.05, 1 + channelDb.sum('INC', 'Speed', channelFlags, channelKw) / 100) *
      channelDb.more('Speed', channelFlags, channelKw);
    const illusions = (build.config.usePowerCharges && (build.config.powerCharges ?? 0) > 0 ? 3 : 1) *
      Math.max(1, poe2MetaResolution?.metaGem?.count ?? 1);
    const channelActionSpeed = Math.max(0.01, 1 + channelDb.sum('INC', 'ActionSpeed', channelFlags, channelKw) / 100);
    speedExact = 0.7 * channelSpeedMult * channelActionSpeed * illusions;
  }
  const sustainedFocus = martialArtistOption(build, 'hollowBellsTriggerDps') &&
    isMartialArtistSkill(activeDef, 'poe2_hollowfocus', 'HollowFocusPlayer');
  const sustainedResonance = martialArtistOption(build, 'hollowBellsTriggerDps') &&
    isMartialArtistSkill(activeDef, 'poe2_hollowresonance', 'HollowResonancePlayer');
  if (sustainedFocus) speedExact = hollowFocusTriggerRate(activeLevel,
    skillDb.sum('INC', 'CooldownRecovery', flags, kwFlags), hollowBellInput?.hitRate ?? 0);
  if (sustainedResonance) speedExact = hollowResonanceTriggerRate(
    skillDb.sum('INC', 'CooldownRecovery', flags, kwFlags),
    (hollowBellInput?.critRate ?? 0) + (hollowBellInput?.focusCritRate ?? 0));
  const speed = Math.round(speedExact * 100) / 100;

  // Fist of War cooldown-uptime average multiplier (CalcOffence.lua:2812)
  const fowDmgMult = isAttack ? skillDb.sum('BASE', 'FistOfWarDamageMultiplier', flags, kwFlags) : 0;
  let fowAvgMult = 1;
  if (fowDmgMult > 0 && speedExact > 0) {
    const fowCd = Math.max(0.1, skillDb.sum('BASE', 'FistOfWarCooldown', flags, kwFlags) || 1.8);
    const maxFistOfWar = build.game === 'poe1' && Boolean(
      skillDb.getEvalContext().conditions.WarcryMaxHit ||
      String(build.config.rawInputs?.warcryMode ?? '').toUpperCase() === 'MAX',
    );
    const fowUptime = maxFistOfWar ? 1 : Math.min(1, (1 / speedExact) / fowCd);
    fowAvgMult = poe1FistOfWarHitEffect > 1 ? poe1FistOfWarHitEffect : 1 + (fowDmgMult / 100) * fowUptime;
  }

  // Dynamic PoB `preDamageFunc` multi-projectile & sequence `dpsMultiplier` rules
  const partIdxForDps = resolvedPartStats?.partIndex ?? 1;
  let dynamicPreDamageDpsMult = 1;
  const isSequentialProj =
    skillDb.flag('SequentialProjectiles', flags, kwFlags) &&
    !skillDb.flag('OneShotProj', flags, kwFlags) &&
    !skillDb.flag('NoAdditionalProjectiles', flags, kwFlags) &&
    !skillDb.flag('SingleProjectile', flags, kwFlags);
  if (activeNameLower === 'kinetic fusillade' || activeNameLower === 'kinetic fusillade of detonation') {
    if (partIdxForDps === 1) {
      dynamicPreDamageDpsMult *= projCount;
    }
  } else if (isSequentialProj && build.game === 'poe1') {
    dynamicPreDamageDpsMult *= projCount;
  } else if (
    (activeNameLower === 'spark' || activeNameLower === 'spark of the nova') &&
    build.game === 'poe1' &&
    partIdxForDps === 2
  ) {
    // Spark Part 2 ("Maximum Hits"): floor(effDuration / 0.66) + 1 hits per cast (CalcOffence / act_int.lua)
    const baseSparkDur =
      typeof activeSkillData?.duration === 'number' && activeSkillData.duration > 0
        ? activeSkillData.duration
        : 2.0;
    const effSparkDur =
      baseSparkDur *
      Math.max(0.1, 1 + skillDb.sum('INC', 'Duration', flags, kwFlags) / 100) *
      skillDb.more('Duration', flags, kwFlags);
    dynamicPreDamageDpsMult *= Math.max(1, Math.floor(effSparkDur / 0.66) + 1);
  } else if (
    (activeNameLower === 'ice spear' || activeNameLower === 'ice spear of splitting') &&
    build.game === 'poe1' &&
    (partIdxForDps === 3 || partIdxForDps === 4)
  ) {
    dynamicPreDamageDpsMult *= projCount;
  } else if (
    activeNameLower === 'shield crush' &&
    build.game === 'poe1' &&
    partIdxForDps === 2 &&
    !(typeof activeSkillData?.dpsMultiplier === 'number' && activeSkillData.dpsMultiplier > 1)
  ) {
    dynamicPreDamageDpsMult *= 2;
  } else if (
    (activeNameLower === 'lacerate' ||
      activeNameLower === 'lacerate of haemorrhage' ||
      activeNameLower === 'lacerate of butchering') &&
    build.game === 'poe1' &&
    partIdxForDps === 2 &&
    !(typeof activeSkillData?.dpsMultiplier === 'number' && activeSkillData.dpsMultiplier > 1)
  ) {
    dynamicPreDamageDpsMult *= 2;
  } else if (
    activeNameLower === 'ball lightning of orbiting' ||
    activeNameLower === 'ball lightning of static' ||
    (activeNameLower === 'ball lightning' && partIdxForDps >= 2)
  ) {
    if (activeNameLower === 'ball lightning of static' || partIdxForDps >= 2) {
      const strikeInt =
        typeof activeSkillData?.strikeInterval === 'number' && activeSkillData.strikeInterval > 0
          ? activeSkillData.strikeInterval
          : 0.15;
      const ballDur =
        typeof activeSkillData?.duration === 'number' && activeSkillData.duration > 0
          ? activeSkillData.duration
          : 2.0;
      dynamicPreDamageDpsMult *= Math.max(1, Math.floor(ballDur / strikeInt));
    }
  } else if (
    (activeNameLower === 'forbidden rite' ||
      activeNameLower === 'forbidden rite of soul sacrifice') &&
    partIdxForDps === 2
  ) {
    // Official PoB1 Forbidden Rite Part 2 ("All Primary Projectiles"): 1 primary + projCount additional
    dynamicPreDamageDpsMult *= projCount + 1;
  } else if (
    (activeNameLower === 'blazing salvo' ||
      activeNameLower === 'blast rain' ||
      activeNameLower === 'barrage' ||
      activeNameLower === 'barrage of volley fire' ||
      activeNameLower === 'vaal lightning arrow') &&
    partIdxForDps === 2
  ) {
    dynamicPreDamageDpsMult *= projCount;
  } else if (
    (activeNameLower === 'tornado shot' || activeNameLower === 'tornado shot of cloudburst') &&
    partIdxForDps === 2
  ) {
    const secProj = Math.max(0, skillDb.sum('BASE', 'tornadoShotSecondaryProjectiles', flags, kwFlags) || 3);
    const secHitChance = Math.min(1, (20 * secProj) / 100);
    const avgSec =
      projCount +
      Math.max(0, skillDb.sum('BASE', 'SplitCount', flags, kwFlags)) +
      Math.max(0, groupEnemyDb.sum('BASE', 'SelfSplitCount', flags, kwFlags));
    dynamicPreDamageDpsMult *= 1 + secHitChance * avgSec;
  } else if (
    (activeNameLower === 'molten strike' || activeNameLower === 'molten strike of the zenith') &&
    build.game === 'poe1' &&
    (partIdxForDps === 2 || partIdxForDps === 3 || partIdxForDps === 5 || partIdxForDps === 6)
  ) {
    // PoE 1 Molten Strike Q20 additive projectile damage: base -60% + floor(Q * 0.5)% = -50% (0.50x vs 0.40x)
    if (
      activeNameLower === 'molten strike' &&
      (partIdxForDps === 2 || partIdxForDps === 3) &&
      activeQuality > 0 &&
      !(activeDef.qualityCompiledMods && activeDef.qualityCompiledMods.length > 0)
    ) {
      const msQualBonus = Math.trunc(activeQuality * 0.5);
      if (msQualBonus > 0) {
        dynamicPreDamageDpsMult *= (40 + msQualBonus) / 40;
      }
    }
    if (partIdxForDps === 3 || partIdxForDps === 5 || partIdxForDps === 6) {
      // Official PoB1 `act_str.lua:8024-8081` Molten Strike / Zenith ball overlap & 5th-strike weighted average
      const areaMod = (scope: string): number => {
        const names = ['AreaOfEffect', scope];
        const inc = Math.round(100 + skillDb.sum('INC', names, flags, kwFlags));
        const more = Math.round(100 * skillDb.more(names, flags, kwFlags));
        return Math.max(0, Math.trunc(inc * more / 100)) / 100;
      };
      const radiusMod = Math.max(0, 1 + skillDb.sum('INC', 'AreaOfEffectRadius', flags, kwFlags) / 100) *
        skillDb.more('AreaOfEffectRadius', flags, kwFlags);
      const radius = (base: number, area: number): number =>
        Math.floor(base * Math.floor(Math.floor(100 * Math.sqrt(area)) * radiusMod) / 100);
      // ConfigOptions defaults to the Medium preset (3); explicit radius overrides it.
      const radiusInput = build.config.rawInputs?.enemyRadius;
      const numericRadius = Number(radiusInput);
      const presetRadii: Record<string, number> = { Small: 2, Medium: 3, Large: 5, Huge: 11 };
      const presetRadius = presetRadii[String(build.config.rawInputs?.enemySizePreset ?? 'Medium')] ?? 3;
      const enemyRadius = skillDb.override('EnemyRadius', flags, kwFlags) ??
        (radiusInput !== undefined && Number.isFinite(numericRadius) ? Math.max(1, numericRadius) :
          skillDb.sum('BASE', 'EnemyRadius', flags, kwFlags) || presetRadius);
      const extraRadius = Number(activeSkillData?.radiusExtra ?? 0);
      const baseInner = Number(activeSkillData?.radiusSecondary ?? 2);
      const baseOuter = Number(activeSkillData?.radiusTertiary ?? 25) + extraRadius;
      const ballRadius = radius(Number(activeSkillData?.radius ?? 9) + extraRadius +
        skillDb.sum('BASE', 'AreaOfEffect', flags, kwFlags), areaMod('AreaOfEffectPrimary'));
      const innerRadius = radius(baseInner + extraRadius, areaMod('AreaOfEffectSecondary'));
      // Projectile speed changes travel distance after AoE scaling around the deadzone.
      // It does not enlarge the ball explosion or the minimum travel radius.
      const tertiaryArea = areaMod('AreaOfEffectTertiary');
      const speedMod = activeSkillData?.projectileSpeedAppliesToMSAreaOfEffect
        ? Math.round(100 * Math.max(0, 1 + skillDb.sum('INC', 'ProjectileSpeed', flags, kwFlags) / 100) *
          skillDb.more('ProjectileSpeed', flags, kwFlags)) / 100 : 1;
      const maxDistance = Math.sqrt(Math.max(0,
        baseOuter * baseOuter * tertiaryArea - baseInner * baseInner * (tertiaryArea - 1)));
      const outerRadius = Math.max(innerRadius + 1, Math.floor((maxDistance - baseInner) * speedMod + baseInner));
      const overlapChance = Math.min(1, Math.max(0, (enemyRadius + ballRadius - innerRadius) / (outerRadius - innerRadius)));
      if (activeNameLower === 'molten strike of the zenith' && partIdxForDps === 6) {
        // PoB1 `act_str.lua:8060-8062`: 5th strike deals (600 + 10*Q)% MORE damage (800% at Q20, 830% at Q23)
        const rawFifthDmg =
          typeof activeSkillData?.FifthStrikeDamage === 'number' ? activeSkillData.FifthStrikeDamage : 600;
        const fifthDmgPct =
          rawFifthDmg === 600 ? 600 + Math.max(0, activeQuality) * 10 : rawFifthDmg;
        const fifthExtraProj =
          typeof activeSkillData?.FifthStrikeProjectiles === 'number' ? activeSkillData.FifthStrikeProjectiles : 5;
        const fifthMult = 1 + fifthDmgPct / 100;
        dynamicPreDamageDpsMult *=
          overlapChance * (0.8 * projCount + 0.2 * fifthMult * (projCount + fifthExtraProj));
      } else {
        dynamicPreDamageDpsMult *= overlapChance * projCount;
      }
    }
  } else if (build.game === 'poe1' && activeNameLower === 'blade flurry' && partIdxForDps === 2) {
    const stages = Math.max(1, skillDb.getEvalContext().multipliers.BladeFlurryStage ?? 1);
    let channel = 0;
    for (let stage = 1; stage <= stages; stage++) channel += 0.8 + 0.2 * stage;
    dynamicPreDamageDpsMult *= 1 + channel / (0.8 + 0.2 * stages) / stages;
  } else if (build.game === 'poe1' && activeNameLower === 'storm burst' && partIdxForDps === 2) {
    // Official PoB1 `act_int.lua:18119-18126` Storm Burst Part 2 ("Max Channelled Orbs")
    const sbBaseDur = typeof activeSkillData?.duration === 'number' && activeSkillData.duration > 0 ? activeSkillData.duration : 1.2;
    const sbDurMod =
      Math.max(0.1, 1 + skillDb.sum('INC', 'Duration', flags, kwFlags) / 100) *
      skillDb.more('Duration', flags, kwFlags);
    const sbJump =
      typeof activeSkillData?.repeatFrequency === 'number' && activeSkillData.repeatFrequency > 0
        ? activeSkillData.repeatFrequency
        : 0.4;
    const sbOrbMult = 1 + Math.floor((sbBaseDur * sbDurMod * 10) / (sbJump * 10) + 1e-9);
    dynamicPreDamageDpsMult *= Math.max(1, sbOrbMult);
  } else if (
    build.game === 'poe1' &&
    activeNameLower === 'swordstorm' &&
    !(typeof activeSkillData?.dpsMultiplier === 'number' && activeSkillData.dpsMultiplier > 1)
  ) {
    dynamicPreDamageDpsMult *= 8;
  } else if (build.game === 'poe2' && activeNameLower === 'bonestorm') {
    const bsStages = Math.max(1, skillDb.getEvalContext().multipliers.BonestormStage ?? 20);
    dynamicPreDamageDpsMult *= bsStages;
  }

  if (build.game === 'poe1' && activeNameLower === "witchhunter's pyre") {
    skillDb.setMultiplier('WitchhuntersPyreAdditionalBurningDebuff',
      Math.max(0, Number(build.config.rawInputs?.witchhuntersPyreBurningDebuffs ?? 1) - 1));
  }

  const attachedBrandsMult =
    effectiveSkillTypeSet.has('brand') && activeNameLower !== 'wintertide brand'
      ? Math.max(1, Math.round(skillDb.sum('BASE', 'BrandsAttachedLimit', flags, kwFlags)))
      : 1;
  let seismicPulseRate: number | undefined;
  if (build.game === 'poe1' && activeNameLower === 'seismic trap') {
    seismicPulseRate = Math.max(0.01,
      (1 + skillDb.sum('INC', ['TrapThrowingSpeed', 'SeismicPulseFrequency'], flags, kwFlags) / 100) *
      skillDb.more(['TrapThrowingSpeed', 'SeismicPulseFrequency'], flags, kwFlags) / Number(activeSkillData?.repeatInterval ?? 0.9));
    const area = Math.max(0, 1 + skillDb.sum('INC', 'AreaOfEffect', flags, kwFlags) / 100) *
      skillDb.more('AreaOfEffect', flags, kwFlags);
    const radius = (base: number) => Math.floor(base * Math.floor(100 * Math.sqrt(area)) / 100);
    const enemyRadius = skillDb.override('EnemyRadius', flags, kwFlags) ?? Number(build.config.rawInputs?.enemyRadius ?? 3);
    const fullRadius = Math.max(1, radius(Number(activeSkillData?.radius ?? 18)));
    const waveRadius = radius(Number(activeSkillData?.radiusSecondary ?? 9));
    const overlap = Math.min(1, Math.pow((waveRadius + enemyRadius - 1) / fullRadius, 2));
    const waves = Math.max(1, skillDb.sum('BASE', 'MaximumWaves', flags, kwFlags));
    const duration = Number(activeSkillData?.duration ?? 3.5) *
      Math.max(0, 1 + skillDb.sum('INC', 'Duration', flags, kwFlags) / 100) * skillDb.more('Duration', flags, kwFlags);
    const trapCooldown = (effCooldown ?? 8) /
      ((1 + skillDb.sum('INC', ['CooldownRecovery', 'TrapCooldownRecovery'], flags, kwFlags) / 100) * skillDb.more('CooldownRecovery', flags, kwFlags));
    const activeTraps = Math.floor(duration * seismicPulseRate) / seismicPulseRate / Math.max(0.001, trapCooldown);
    dynamicPreDamageDpsMult *= (partIdxForDps >= 4 ? activeTraps : 1) *
      ([2, 5].includes(partIdxForDps) ? waves * overlap : [3, 6].includes(partIdxForDps) ? waves : 1);
  }
  const sdataDpsMult =
    typeof activeSkillData?.dpsMultiplier === 'number' && activeSkillData.dpsMultiplier > 0
      ? activeSkillData.dpsMultiplier
      : undefined;
  const dpsMult =
    (sdataDpsMult ?? activeDef.dpsMultiplier ?? 1) *
    dynamicPreDamageDpsMult *
    attachedBrandsMult *
    skillDb.more('DPS', flags, kwFlags);

  // Separate periodic/pulse hit rate (`hitTimeOverride`, `hitTimeMultiplier`, `hitFrequency`, Brand `repeatFrequency`) from display Cast/Attack `speed`
  let hitRateForDps = speedExact;
  // PoB1 Static Strike beams pulse independently of weapon and action speed.
  if (build.game === 'poe1' && isAttack && activeNameLower === 'static strike' &&
    partIdxForDps === 2 && typeof activeSkillData?.repeatFrequency === 'number' &&
    activeSkillData.repeatFrequency > 0) {
    activeSkillData.hitTimeOverride = activeSkillData.repeatFrequency /
      Math.max(0.01, 1 + skillDb.sum('INC', 'StaticStrikeFrequency', flags, kwFlags) / 100);
  }
  const isShowAvgSkill = Boolean(activeSkillData?.showAverage) && !effCooldown;
  if (seismicPulseRate !== undefined) {
    hitRateForDps = seismicPulseRate;
  } else if (build.game === 'poe1' && /^flameblast(?: of|$)/.test(activeNameLower)) {
    hitRateForDps = speedExact / Math.max(1, declaredMaxStages - skillDb.sum('BASE', 'Multiplier:FlameblastMinimumStage', flags, kwFlags));
  } else if (build.game === 'poe1' && activeNameLower === 'void sphere of rending') {
    hitRateForDps = (1 + skillDb.sum('INC', 'VoidSphereFrequency', flags, kwFlags) / 100) / Number(activeSkillData?.repeatFrequency ?? 0.25);
  } else if (typeof activeSkillData?.hitTimeOverride === 'number' && activeSkillData.hitTimeOverride > 0) {
    hitRateForDps = 1 / activeSkillData.hitTimeOverride;
  } else if (
    typeof activeSkillData?.hitTimeMultiplier === 'number' &&
    activeSkillData.hitTimeMultiplier > 0 &&
    !activeSkillData.triggeredOnDeath &&
    speedExact > 0
  ) {
    const rawHitTime = (1 / speedExact) * activeSkillData.hitTimeMultiplier;
    const minChan =
      typeof activeSkillData.minChannelTime === 'number' && activeSkillData.minChannelTime > 0
        ? activeSkillData.minChannelTime
        : 0;
    hitRateForDps = 1 / Math.max(rawHitTime, minChan);
  } else if (
    build.game === 'poe2' &&
    ['snipe', 'gathering storm', 'perfect strike'].includes(activeNameLower) &&
    typeof activeSkillData?.channelPercentOfAttackTime === 'number' &&
    activeSkillData.channelPercentOfAttackTime > 0 &&
    speedExact > 0
  ) {
    // Upstream PoB 2 CalcOffence.lua:3146-3150 (e.g. Snipe: channelPercentOfAttackTime=1.33, minChannelTime=0.3)
    const minChan =
      typeof activeSkillData.minChannelTime === 'number' && activeSkillData.minChannelTime > 0
        ? activeSkillData.minChannelTime
        : 0;
    hitRateForDps = 1 / Math.max(minChan, activeSkillData.channelPercentOfAttackTime / speedExact);
  } else if (
    build.game === 'poe2' &&
    Boolean(activeSkillData?.channelRelease) &&
    !effCooldown &&
    typeof activeSkillData?.minChannelTime === 'number' &&
    activeSkillData.minChannelTime > 0 &&
    speedExact > 0
  ) {
    const chStages = Math.max(
      1,
      Number(skillDb.getEvalContext().multipliers[`${noSpaceSkill}Stage`] ?? 1),
    );
    hitRateForDps = 1 / Math.max(activeSkillData.minChannelTime, chStages / speedExact);
  } else if (build.game === 'poe2' && activeNameLower === 'bonestorm') {
    const bsStages = Math.max(1, skillDb.getEvalContext().multipliers.BonestormStage ?? 20);
    hitRateForDps = speedExact / Math.max(1, Math.ceil(bsStages / Math.max(1, projCount)));
  } else if (typeof activeSkillData?.hitFrequency === 'number' && activeSkillData.hitFrequency > 0) {
    const perBlade =
      (typeof activeSkillData.hitFrequencyPerBlade === 'number' ? activeSkillData.hitFrequencyPerBlade : 0) +
      (activeNameLower === 'blade vortex' ? Math.max(0, activeQuality) * 0.0025 : 0);
    const bladeStages = Math.max(
      0,
      activeNameLower === 'blade vortex'
        ? (skillDb.getEvalContext().multipliers.BladeVortexBlade ?? declaredMaxStages)
        : declaredMaxStages,
    );
    hitRateForDps = (1 + bladeStages * perBlade) / activeSkillData.hitFrequency;
  } else if (
    build.game === 'poe1' &&
    activeNameLower === 'winter orb' &&
    typeof activeSkillData?.repeatFrequency === 'number' &&
    activeSkillData.repeatFrequency > 0
  ) {
    const woFreqInc = skillDb.sum('INC', ['HitRate', 'Speed'], flags, kwFlags);
    const woFreqMore = skillDb.more('HitRate', flags, kwFlags) * skillDb.more('Speed', flags, kwFlags);
    hitRateForDps =
      (1 / activeSkillData.repeatFrequency) * Math.max(0.05, 1 + woFreqInc / 100) * woFreqMore * actionSpeedMult;
  } else if (
    effectiveSkillTypeSet.has('brand') &&
    typeof activeSkillData?.repeatFrequency === 'number' &&
    activeSkillData.repeatFrequency > 0
  ) {
    const brandFreqInc = skillDb.sum('INC', ['BrandActivationFrequency', 'Speed'], flags, kwFlags);
    const brandFreqMore = skillDb.more('BrandActivationFrequency', flags, kwFlags);
    hitRateForDps =
      (1 / activeSkillData.repeatFrequency) * Math.max(0.05, 1 + brandFreqInc / 100) * brandFreqMore * actionSpeedMult;
  } else if (
    build.game === 'poe1' &&
    (effectiveSkillTypeSet.has('herald') || activeDef.tags.some((t) => t.toLowerCase() === 'herald')) &&
    typeof activeSkillData?.repeatFrequency === 'number' &&
    activeSkillData.repeatFrequency > 0
  ) {
    const heraldFreqInc = skillDb.sum(
      'INC',
      ['HeraldStormFrequency', 'HeraldOfThunderHitFrequency', 'HitRate'],
      flags,
      kwFlags,
    );
    const heraldFreqMore = skillDb.more(
      ['HeraldStormFrequency', 'HeraldOfThunderHitFrequency', 'HitRate'],
      flags,
      kwFlags,
    );
    hitRateForDps =
      (1 / activeSkillData.repeatFrequency) * Math.max(0.05, 1 + heraldFreqInc / 100) * heraldFreqMore;
  }

  const isPoe2PureDotPart =
    build.game === 'poe2' &&
    activeNameLower === 'essence drain' &&
    (resolvedPartStats?.partIndex ?? 1) === 2;
  if (build.game === 'poe2' && typeof activeSkillData?.maxHitRatePerEnemy === 'number' && activeSkillData.maxHitRatePerEnemy > 0) {
    hitRateForDps = Math.min(hitRateForDps, 1 / activeSkillData.maxHitRatePerEnemy);
  }
  const effectiveCanHit = specialSkillDmg.canHit && !isPoe2PureDotPart && !activeSkillData?.noDirectHit &&
    !(build.game === 'poe2' && activeDef.castTime === 0 && !effectiveSkillTypeSet.has('attack') && !effectiveSkillTypeSet.has('spell'));
  const avgHitWithCrit = effectiveCanHit
    ? Math.round(totalAvgHit * effectiveCritMultiplier * doubleDamageMult * fowAvgMult * 100) / 100
    : 0;
  const whirlingStrikes = build.game === 'poe2' &&
    isMartialArtistSkill(activeDef, 'poe2_whirlingassault', 'WhirlingAssaultPlayer')
      ? Math.max(1, chosenActiveInst?.stageCount ?? mainGroup.stageCount ?? 1) : 1;
  const strikesPerUse = hollowFormChannel
    ? Math.max(1, chosenActiveInst?.stageCount ?? mainGroup.stageCount ?? 1) : whirlingStrikes;
  if (hollowFormChannel || sustainedFocus || sustainedResonance) hitRateForDps = speedExact;
  hitRateForDps *= strikesPerUse;
  const hitDps = effectiveCanHit
    ? Math.round(avgHitWithCrit * hitRateForDps * dpsMult * (hitChance / 100) * 100) / 100
    : 0;

  // Impale DPS (PoB 1 CalcOffence.lua:5648-5680: 10% stored PRE-MITIGATION phys hit * (1 + impaleEffect) * impaleStacks,
  // mitigated by enemy armour against the combined impale hit + EnemyImpalePhysicalDamageReduction, capped at 75% PDR)
  const spellCritImpales = build.game === 'poe1' && !isAttack && skillDb.flag('SpellCritInflictsImpale', flags, kwFlags);
  const canImpale = isAttack || spellCritImpales;
  const impaleChanceNonCrit = isAttack
    ? Math.min(100, Math.max(0, skillDb.sum('BASE', 'ImpaleChance', flags, kwFlags)))
    : 0;
  const impaleChanceOnCrit = spellCritImpales ? 100 : isAttack
    ? Math.min(
        100,
        Math.max(
          0,
          impaleChanceNonCrit + skillDb.sum('BASE', 'ImpaleChanceOnCrit', flags, kwFlags),
        ),
      )
    : 0;
  const impaleCritFrac = Math.min(1, Math.max(0, critChance / 100));
  const impaleChance = canImpale
    ? impaleChanceNonCrit * (1 - impaleCritFrac) + impaleChanceOnCrit * impaleCritFrac
    : 0;
  let impaleDps = 0;
  if (canImpale && impaleChance > 0 && preMitigationHitByType.Physical > 0) {
    const bleedChanceForImpale = Math.min(
      1,
      Math.max(0, skillDb.sum('BASE', 'BleedChance', flags, kwFlags) / 100),
    );
    const impaleEffectOnBleed =
      skillDb.sum('INC', 'ImpaleEffectOnBleed', flags, kwFlags) * bleedChanceForImpale;
    const impaleEffectInc =
      skillDb.sum('INC', 'ImpaleEffect', flags, kwFlags) + impaleEffectOnBleed;
    const impaleEffectMore = Math.round(skillDb.more('ImpaleEffect', flags, kwFlags) * 100) / 100;
    const impaleStoredDamage = 0.1 * Math.max(0, 1 + impaleEffectInc / 100) * impaleEffectMore;
    const impaleAddDurMult =
      1 + Math.max(0, skillDb.sum('BASE', build.game === 'poe1' ? ['ImpaleAdditionalDurationChance', 'ImpaleAdditionalHitChance'] : 'ImpaleAdditionalDurationChance', flags, kwFlags)) / 100;
    const rawMaxImpaleHits =
      (5 + skillDb.sum('BASE', 'ImpaleStacksMax', flags, kwFlags)) * impaleAddDurMult;
    const configImpaleStacks = groupEnemyDb.sum('BASE', 'Multiplier:ImpaleStacks');
    const maxImpaleHits =
      configImpaleStacks > 0 ? Math.min(rawMaxImpaleHits, configImpaleStacks) : rawMaxImpaleHits;
    const impaleHitDamageMod = impaleStoredDamage * maxImpaleHits;
    const storedHitAvg = preMitigationHitByType.Physical * fowAvgMult *
      (spellCritImpales && effectiveCritMultiplier > 0
        ? impaleCritFrac * (noCritExtra ? 1 : critMultiplier / 100) / effectiveCritMultiplier : 1);
    const impaleEnemyArmour = Math.max(
      0,
      (build.config.enemyArmour + groupEnemyDb.sum('BASE', 'Armour')) *
        Math.max(0, 1 + groupEnemyDb.sum('INC', 'Armour') / 100) *
        groupEnemyDb.more('Armour'),
    );
    const impaleArmourPdr =
      impaleEnemyArmour > 0 && impaleHitDamageMod * storedHitAvg > 0
        ? impaleEnemyArmour / (impaleEnemyArmour + ruleset.armourFormulaFactor * impaleHitDamageMod * storedHitAvg)
        : 0;
    const impaleBasePdr =
      (groupEnemyDb.sum('BASE', 'PhysicalDamageReduction', flags, kwFlags) +
        skillDb.sum('BASE', 'EnemyImpalePhysicalDamageReduction', flags, kwFlags) +
        (build.game === 'poe1' && (build.config.rawInputs?.conditionEnemyCrushed ||
          skillDb.flag('CrushesEnemiesOnHit', flags, kwFlags) || groupEnemyDb.getEvalContext().conditions.Crushed) ? -15 : 0)) /
      100;
    const impaleResist = skillDb.flag('IgnoreEnemyImpalePhysicalDamageReduction', flags, kwFlags)
      ? 0
      : Math.min(0.75, Math.max(0, impaleBasePdr + impaleArmourPdr));
    // Upstream PoB1 CalcOffence.lua:5670-5672: Impale reflected damage taken uses `ModFlag.Hit` only
    // (excludes Attack/Melee-scoped modifiers like Intimidated's +10% Attack Damage Taken).
    const impalePhysTakenInc = groupEnemyDb.sum(
      'INC',
      ['DamageTaken', 'PhysicalDamageTaken', 'ReflectedDamageTaken'],
      ModFlag.Hit,
      0,
    );
    const impalePhysTakenMore = groupEnemyDb.more(
      ['DamageTaken', 'PhysicalDamageTaken', 'ReflectedDamageTaken'],
      ModFlag.Hit,
      0,
    );
    const impaleEnemyFactor =
      (1 - impaleResist) * Math.max(0, 1 + impalePhysTakenInc / 100) * impalePhysTakenMore;
    const impaleDmgMod = impaleHitDamageMod * impaleEnemyFactor * (impaleChance / 100);
    impaleDps =
      Math.round(storedHitAvg * impaleDmgMod * hitRateForDps * dpsMult * (hitChance / 100) * 100) / 100;
  }

  if (build.game === 'poe2') {
    // PoB 2 CalcOffence explicitly zeros the legacy Impale chance. Its new
    // extraction mechanic does not automatically repeat stored damage on hits.
    impaleDps = 0;
  }

  // Authentic Ailments (Poison stacks, Mamba single-poison, Crimson Dance/Aggravated Bleed, Ignite) & skillData DoTs
  const wintertideAttachedLimit =
    build.game === 'poe1' && activeNameLower === 'wintertide brand'
      ? Math.max(1, Math.round(skillDb.sum('BASE', 'BrandsAttachedLimit', flags, kwFlags)))
      : 0;
  const mergedSkillData: Record<string, unknown> = {
    ...(activeSkillData ?? {}),
    ...(build.game === 'poe1' ? { dotIsArea: Boolean(activeSkillData?.dotIsArea),
      dotIsProjectile: Boolean(activeSkillData?.dotIsProjectile) } : {}),
    ...(wintertideAttachedLimit > 1 ? { dotMaxStacks: wintertideAttachedLimit } : {}),
    ...(Object.keys(specialSkillDmg.baseDotDps).length > 0
      ? {
          dotDamageByType: specialSkillDmg.baseDotDps,
          spellDmgAppliesToDot: specialSkillDmg.spellDmgAppliesToDot,
        }
      : {}),
  };
  if (fowAvgMult > 1) {
    skillDb.addMod({
      name: 'DotDamage',
      type: 'MORE',
      value: (fowAvgMult - 1) * 100,
      flags: ModFlag.Ailment | ModFlag.Dot,
      keywordFlags: 0,
      source: 'Fist of War (Ailment Average)',
    });
  }
  if (specialSkillDmg.ailmentMoreMult !== 1) {
    skillDb.addMod({
      name: 'DotDamage',
      type: 'MORE',
      value: (specialSkillDmg.ailmentMoreMult - 1) * 100,
      flags: ModFlag.Ailment | ModFlag.Dot,
      keywordFlags: 0,
      source: `${activeDef.name.en} Ailment Multiplier`,
    });
  }
  if (specialSkillDmg.dotMoreMult !== 1) {
    skillDb.addMod({
      name: 'DotDamage',
      type: 'MORE',
      value: (specialSkillDmg.dotMoreMult - 1) * 100,
      flags: ModFlag.Dot,
      keywordFlags: 0,
      source: `${activeDef.name.en} DoT Multiplier`,
    });
  }
  // Skills with inherent Ignite keyword in curated gems have at least 25% base ignite chance if none in cmods
  if (
    build.game === 'poe1' &&
    (kwFlags & KeywordFlag.Ignite) !== 0 &&
    skillDb.sum('BASE', 'IgniteChance', flags, kwFlags) === 0
  ) {
    skillDb.addMod({
      name: 'IgniteChance',
      type: 'BASE',
      value: 25,
      flags: ModFlag.Hit,
      keywordFlags: 0,
      source: `Skill: ${activeDef.name.en}`,
    });
  }

  // PoE 1 Assassin: Noxious Strike (`5% increased Poison Duration for each Poison you have inflicted Recently`)
  if (build.game === 'poe1') {
    const perRecentPoison = skillDb.sum('BASE', 'PoisonDurationPerRecentPoison');
    const recentPoisons = Number(build.config.rawInputs?.multiplierPoisonAppliedRecently ?? 0);
    if (perRecentPoison > 0 && Number.isFinite(recentPoisons) && recentPoisons > 0) {
      skillDb.addMod({
        name: 'PoisonDuration',
        type: 'INC',
        value: perRecentPoison * recentPoisons,
        flags: 0,
        keywordFlags: 0,
        source: 'Tree: Noxious Strike',
      });
    }
  }

  const baseRangeByType: Record<DamageType, [number, number]> = {
    Physical: [finalBaseMin.Physical, finalBaseMax.Physical],
    Lightning: [finalBaseMin.Lightning, finalBaseMax.Lightning],
    Cold: [finalBaseMin.Cold, finalBaseMax.Cold],
    Fire: [finalBaseMin.Fire, finalBaseMax.Fire],
    Chaos: [finalBaseMin.Chaos, finalBaseMax.Chaos],
  };
  const hitsPerUseForAilments = Math.max(1, dpsMult * (doubleHitsDualWield ? 2 : 1));
  // Expected value of poison's chance to deal 100% more damage; the chance modifier
  // carries its own condition (e.g. Master Toxicist requires UsingFlask).
  if (build.game === 'poe1') {
    const poisonDoubleChance = Math.min(100, Math.max(0,
      skillDb.sum('BASE', 'PoisonDoubleDamageChance', flags, kwFlags | KeywordFlag.Poison)));
    if (poisonDoubleChance > 0) {
      skillDb.addMod({ name: 'Damage', type: 'MORE', value: poisonDoubleChance,
        flags: 0, keywordFlags: KeywordFlag.Poison, source: 'Poison double damage chance' });
    }
  }
  const dotResult = computeAuthenticAilmentAndSkillDots({
    game: build.game,
    skillDb,
    enemyDb: groupEnemyDb,
    baseDamageByType: finalBaseAvg,
    baseDamageRangeByType: baseRangeByType,
    preMitigationHitByType,
    hitDamageRangeByType: damageByType,
    flags,
    keywordFlags: kwFlags,
    speed: hitRateForDps,
    hitChancePct: hitChance,
    critChancePct: critChance,
    critMultiplierPct: critMultiplier,
    ...(build.game === 'poe1' ? { rawCritMultiplierPct: rawPoe1CritMulti -
      (isPoe1PerfectAgony ? groupEnemyDb.sum('BASE', 'SelfCritMultiplier', flags, kwFlags) : 0) } : {}),
    hitsPerUse: hitsPerUseForAilments,
    isAttack,
    // PoB1 applies generic skill duration to poison only for poisonIsSkillEffect
    // (e.g. Viper Strike), not merely because the skill has a duration (Caustic Arrow).
    skillHasDurationTag: build.game !== 'poe1' && effectiveSkillTypeSet.has('duration'),
    skillData:
      Object.keys(mergedSkillData).length > 0
        ? {
            ...mergedSkillData,
            ...(activeDef.skillData?.dotIsProjectile ? { dotIsProjectile: true } : {}),
            ...(activeDef.skillData?.dotIsArea ? { dotIsArea: true } : {}),
          }
        : undefined,
    enemyConfig: {
      enemyLevel: build.config.enemyLevel,
      enemyFireResist: build.config.enemyFireResist,
      enemyColdResist: build.config.enemyColdResist,
      enemyLightningResist: build.config.enemyLightningResist,
      enemyChaosResist: build.config.enemyChaosResist,
      enemyArmour: build.config.enemyArmour,
      enemyEvasion: build.config.enemyEvasion,
    },
  } as Parameters<typeof computeAuthenticAilmentAndSkillDots>[0]);

  const DOT_DPS_CAP = 35_791_394; // floor((2^31 - 1) / 60), shared by both games
  const capPoe1Dot = (v: number) => Math.min(DOT_DPS_CAP, v);
  const igniteDps = capPoe1Dot(dotResult.ignite.totalDps);
  const bleedDps = capPoe1Dot(dotResult.bleed.totalDps);
  const poisonDps = capPoe1Dot(dotResult.poison.totalDps);
  const spellDotDps = capPoe1Dot(dotResult.skillDot.totalDps);
  const causticGroundDps = capPoe1Dot(dotResult.causticGroundDps ?? 0);
  const burningGroundDps = capPoe1Dot(dotResult.burningGroundDps ?? 0);

  // Mirage Archer, Sacred Wisps & General's Cry CombinedDPS contribution (CalcMirages.lua / CalcOffence.lua)
  let mirageAndWispsDps = 0;
  if (build.game === 'poe1') {
    const mirageableDps = hitDps + impaleDps + poisonDps;
    if (
      mirageableDps > 0 &&
      (skillDb.flag('triggeredByMirageArcher') || compatibleSupportNames.has('mirage archer'))
    ) {
      const maCount = Math.max(1, Math.round(skillDb.sum('BASE', 'MirageArcherMaxCount', flags, kwFlags)));
      const rawMaSpd = skillDb.sum('BASE', 'MirageArcherLessAttackSpeed', flags, kwFlags);
      const rawMaDmg = skillDb.sum('BASE', 'MirageArcherLessDamage', flags, kwFlags);
      const maLessSpd = rawMaSpd !== 0 ? rawMaSpd : -60;
      const maLessDmg = rawMaDmg !== 0 ? rawMaDmg : -31;
      const maMult = maCount * Math.max(0, 1 + maLessSpd / 100) * Math.max(0, 1 + maLessDmg / 100);
      mirageAndWispsDps += mirageableDps * maMult;
    }
    if (
      mirageableDps > 0 &&
      Boolean(activeSkillData?.triggeredBySacredWisps || compatibleSupportNames.has('sacred wisps'))
    ) {
      const swLessDmg = skillDb.sum('BASE', 'SacredWispsLessDamage', flags, kwFlags);
      const swCount = Math.max(1, Math.round((skillDb.sum('BASE', 'SacredWispsMaxCount', flags, kwFlags) || 2) +
        skillDb.sum('BASE', 'SacredWispsAdditionalMaxCount', flags, kwFlags)));
      const swCastChance = build.config.enemyIsBoss !== 'None' ? 0.5 : 0.25;
      const swMult = swCount * swCastChance * Math.max(0, 1 + swLessDmg / 100);
      mirageAndWispsDps += mirageableDps * swMult;
    }
    if (linkedGeneralsCryGem && avgHitWithCrit > 0) {
      const gcDef = getGemById('poe1', linkedGeneralsCryGem.gemId)!;
      const gcQualBonus = Math.floor(Math.max(0, linkedGeneralsCryGem.quality ?? 0) * 0.05);
      const maxWarriors = Math.max(
        1,
        Math.round(5 + gcQualBonus + skillDb.sum('BASE', 'GeneralsCryDoubleMaxCount', flags, kwFlags)),
      );
      const gcBaseCd = typeof gcDef.skillData?.cooldown === 'number' ? gcDef.skillData.cooldown : 3;
      const gcKeywords = KeywordFlag.Warcry;
      let gcCdr = skillDb.sum('INC', ['CooldownRecovery', 'WarcryCooldownRecoveryRate'], 0, gcKeywords);
      if (activeNameLower === 'blade flurry') {
        for (const gem of mainGroup.gems) {
          if (!gem.enabled || !['poe1_autoexertion', 'poe1_supportautoexertion'].includes(gem.gemId)) continue;
          const support = getGemById('poe1', 'poe1_supportautoexertion');
          if (!support) continue;
          for (const mod of resolveGemLevelEntry(support, gem.level)?.compiledMods ?? support.compiledMods ?? []) {
            if (mod.name === 'CooldownRecovery' && mod.type === 'INC' && typeof mod.value === 'number') gcCdr += mod.value;
          }
          for (const mod of support.qualityCompiledMods ?? []) {
            if (mod.name === 'CooldownRecovery' && mod.type === 'INC' && typeof mod.value === 'number') gcCdr += mod.value * gem.quality;
          }
        }
      }
      const gcCooldown = skillDb.override('CooldownRecovery', 0, gcKeywords) ??
        (gcBaseCd + skillDb.sum('BASE', 'CooldownRecovery', 0, gcKeywords)) /
        Math.max(0.001, (1 + gcCdr / 100) * skillDb.more('CooldownRecovery', 0, gcKeywords));
      const gcStoredUses = Number(gcDef.skillData?.storedUses ?? 1) +
        skillDb.sum('BASE', 'AdditionalCooldownUses', 0, gcKeywords);
      const roundedCooldown = gcStoredUses > 1 ? gcCooldown : Math.ceil(gcCooldown / 0.033) * 0.033;
      // CalcMirages caps the cry rate by attack time. ModDB rounds its DPS MORE
      // factor to two decimals before multiplying by the warrior count.
      const effGcCd = Math.max(roundedCooldown, 1 / Math.max(0.001, hitRateForDps));
      const warriorRate = maxWarriors * Math.round(100 / effGcCd) / 100;
      // General's Cry LESS damage is already baked into `skillDb` (and therefore `avgHitWithCrit` & `hitDps`).
      const channelHits = activeNameLower === 'blade flurry' ? speedExact : 1;
      const gcHitDps = avgHitWithCrit * warriorRate * dpsMult * channelHits * (hitChance / 100);
      const gcImpaleDps =
        impaleDps > 0 && hitDps > 0 ? impaleDps * (gcHitDps / hitDps) : 0;
      mirageAndWispsDps += (gcHitDps + gcImpaleDps) - (hitDps + impaleDps);
    }
  }

  // Culling Strike Multiplier (PoB1 CalcOffence.lua:3345-3352 & PoB2 CalcOffence.lua:4069-4079)
  const effHitRateForCull = Math.max(0, hitRateForDps * dpsMult * (hitChance / 100));
  let cullPct = 0;
  if (build.game === 'poe2') {
    const enemyRarityThreshold = build.config.enemyIsBoss !== 'None' ? 5 : 30;
    const critCullOverride = skillDb.override('CriticalCullPercent', flags, kwFlags);
    const hasCritCull =
      skillDb.flag('CritCanCull', flags, kwFlags) ||
      skillDb.flag('CritCullingStrike', flags, kwFlags);
    let critCull = critCullOverride ?? (hasCritCull ? enemyRarityThreshold : 0);
    if (critCull > 0 && effHitRateForCull > 0) {
      critCull = Math.min(critCull, critCull * (1 - Math.pow(Math.max(0, 1 - critChance / 100), effHitRateForCull)));
    }
    const regCullOverride = skillDb.override('CullPercent', flags, kwFlags);
    const attritionCullSecs = skillDb.sum('BASE', 'Multiplier:AttritionCullSeconds', flags, kwFlags);
    const enemyPresenceSecs = Number(build.config.rawInputs?.enemyMultiplierEnemyPresenceSeconds ?? 0);
    let hasValidCanCull = skillDb.flag('CanCull', flags, kwFlags);
    if (hasValidCanCull && attritionCullSecs > 0 && enemyPresenceSecs < attritionCullSecs) {
      // PoE 2 Attrition grants CanCull only once EnemyPresenceSeconds >= AttritionCullSeconds
      const canCullMods = skillDb
        .entriesByPrefix('CanCull')
        .filter(([k]) => k === 'CanCull')
        .flatMap(([, mods]) => mods)
        .filter((m) => m.type === 'FLAG' && m.value === true);
      if (canCullMods.length > 0 && canCullMods.every((m) => /attrition/i.test(m.source ?? ''))) {
        hasValidCanCull = false;
      }
    }
    const hasRegCull =
      hasValidCanCull ||
      skillDb.flag('CullingStrike', flags, kwFlags) ||
      compatibleSupportNames.has('culling strike') ||
      compatibleSupportNames.has('culling strike i') ||
      compatibleSupportNames.has('culling strike ii');
    const regCull = regCullOverride ?? (hasRegCull ? enemyRarityThreshold : 0);
    const incCullMult = Math.max(0, 1 + skillDb.sum('INC', 'CullPercent', flags, kwFlags) / 100);
    cullPct = Math.min(90, Math.max(critCull, regCull) * incCullMult);
  } else {
    const critCullBase = Math.max(
      skillDb.max('CriticalCullPercent', flags, kwFlags) ?? 0,
      skillDb.sum('BASE', 'CriticalCullPercent', flags, kwFlags),
      skillDb.flag('CritCullingStrike', flags, kwFlags) ? 10 : 0,
    );
    const critCull =
      critCullBase > 0 && effHitRateForCull > 0
        ? Math.min(
            critCullBase,
            critCullBase * (1 - Math.pow(Math.max(0, 1 - critChance / 100), effHitRateForCull)),
          )
        : 0;
    const regCull = Math.max(
      skillDb.max('CullPercent', flags, kwFlags) ?? 0,
      skillDb.sum('BASE', 'CullPercent', flags, kwFlags),
      skillDb.sum('BASE', 'CullingStrikeThreshold', flags, kwFlags),
      skillDb.flag('CullingStrike', flags, kwFlags) || compatibleSupportNames.has('culling strike') ||
        /^power siphon(?: of|$)/.test(activeNameLower) ? 10 : 0,
    );
    cullPct = Math.min(90, Math.max(critCull, regCull));
  }
  const cullMult = cullPct > 0 ? 100 / (100 - cullPct) : 1;
  const enemyReservationPct = build.game === 'poe2'
    ? Math.min(99, Math.max(0, groupEnemyDb.sum('BASE', 'LifeReservationPercent', flags, kwFlags)))
    : 0;
  const reservationDpsMult = 100 / (100 - enemyReservationPct);

  const isPoe2CrossbowNonGrenade =
    build.game === 'poe2' &&
    weaponStats?.weaponType === 'Crossbow' &&
    !effectiveSkillTypeSet.has('grenade');
  const hasHitTimeOverride =
    typeof activeSkillData?.hitTimeOverride === 'number' && activeSkillData.hitTimeOverride > 0;
  const selfCastCooldownDisablesAvg =
    Boolean(baseSkillCooldown > 0) &&
    !isTrapSkill &&
    !isMineSkill;
  const warcryMaxHitShowAvg =
    (build.game === 'poe2' || isExertableMelee) &&
    Boolean(
      skillDb.getEvalContext().conditions.WarcryMaxHit ||
        String(build.config.rawInputs?.warcryMode ?? '').toUpperCase() === 'MAX',
    );
  const showAverage =
    !hollowFormChannel && !sustainedFocus && !sustainedResonance &&
    (Boolean(activeSkillData?.showAverage) || warcryMaxHitShowAvg) &&
    triggerRate === undefined &&
    !isPoe2CrossbowNonGrenade &&
    (!hasHitTimeOverride || (build.game === 'poe1' && Boolean(activeSkillData?.requiresManaReservation))) &&
    (!selfCastCooldownDisablesAvg || (build.game === 'poe1' && Boolean(activeSkillData?.requiresManaReservation)));
  const avgDamagePerHit = Math.round(avgHitWithCrit * (hitChance / 100) * 100) / 100;
  const showAvgImpalePerHit =
    showAverage && impaleDps > 0 && speedExact > 0 ? impaleDps / (speedExact * whirlingStrikes) : 0;
  const totalDps = showAverage
    ? Math.round((avgDamagePerHit + showAvgImpalePerHit) * cullMult * reservationDpsMult * whirlingStrikes * 100) / 100
    : Math.round(
        (hitDps +
          impaleDps +
          Math.min(DOT_DPS_CAP, igniteDps +
          bleedDps +
          poisonDps +
          spellDotDps +
          causticGroundDps +
          burningGroundDps) +
          mirageAndWispsDps) *
          cullMult * reservationDpsMult *
          100,
      ) / 100;
  const manaCost = activeLevelEntry?.manaCost ?? activeDef.manaCost ?? 15;
  const manaPerSecond = Math.round(manaCost * speed * 10) / 10;

  return {
    activeCount,
    ...(sustainedFocus ? { bellTriggerRate: speedExact } : {}),
    attackHitRate: isAttack ? hitRateForDps * hitChance / 100 : 0,
    attackCritRate: isAttack ? hitRateForDps * hitChance / 100 * critChance / 100 : 0,
    offence: {
      mainSkillName: activeDef.name,
      mainSkillLevel: activeLevel,
      mainSkillBaseLevel: activeBaseLevel,
      mainSkillQuality: activeQuality,
      skillType: isAttack ? 'Attack' : 'Spell',
      damageByType,
      averageHit: avgHitWithCrit,
      speed,
      critChance,
      critMultiplier,
      hitChance,
      effectiveCritMultiplier: Math.round(effectiveCritMultiplier * 100) / 100,
      hitDps,
      ...(impaleDps > 0 ? { impaleDps } : {}),
      igniteDps,
      bleedDps,
      poisonDps,
      totalDps,
      ...(triggerRate !== undefined ? { triggerRate } : {}),
      manaCost,
      manaPerSecond,
    },
  };
}

/**
 * Simulates toggling a passive skill node (allocating shortest path or removing+pruning)
 * to compute live `NodePowerDelta` (`ΔDPS`, `ΔLife`, `ΔES`, `ΔEHP`) for tree hover tooltips.
 */
export function computeNodePower(
  build: Build,
  nodeId: number,
  baseline?: CalcOutput,
): NodePowerDelta {
  const baseOut = baseline ?? calculateBuild(build);
  const tree = getTreeForGame(build.game, build.tree.treeVersion);
  const startNodeId = tree.classStartNodeIds[build.classId] ?? build.tree.allocatedNodeIds[0] ?? 0;
  const ascStartNodeId = getAscendancyStartNodeId(tree, build.ascendancyId);
  const rootIds = ascStartNodeId ? [startNodeId, ascStartNodeId] : [startNodeId];

  const allAllocated = new Set<number>([
    ...build.tree.allocatedNodeIds,
    ...(build.game === 'poe2'
      ? build.activeWeaponSet === 2
        ? build.tree.weaponSet2NodeIds
        : build.tree.weaponSet1NodeIds
      : []),
  ]);

  const isAllocated = allAllocated.has(nodeId);
  let simulatedBuild: Build;

  if (isAllocated) {
    if (rootIds.includes(nodeId)) {
      return { nodeId, isAllocated: true, dpsDelta: 0, dpsDeltaPct: 0, lifeDelta: 0, esDelta: 0, ehpDelta: 0 };
    }
    const pruned = removeNodeAndPruneDisconnected(tree, [...allAllocated], rootIds, nodeId);
    simulatedBuild = {
      ...build,
      tree: {
        ...build.tree,
        allocatedNodeIds: pruned,
        weaponSet1NodeIds: build.tree.weaponSet1NodeIds.filter((id) => pruned.includes(id)),
        weaponSet2NodeIds: build.tree.weaponSet2NodeIds.filter((id) => pruned.includes(id)),
      },
    };
  } else {
    const path = findShortestPathToNode(tree, allAllocated, nodeId);
    if (path.length === 0) {
      return { nodeId, isAllocated: false, dpsDelta: 0, dpsDeltaPct: 0, lifeDelta: 0, esDelta: 0, ehpDelta: 0 };
    }
    simulatedBuild = {
      ...build,
      tree: {
        ...build.tree,
        allocatedNodeIds: [...build.tree.allocatedNodeIds, ...path],
      },
    };
  }

  const nextOut = calculateBuild(simulatedBuild);
  const dpsDelta = nextOut.offence.totalDps - baseOut.offence.totalDps;
  const dpsDeltaPct =
    baseOut.offence.totalDps > 0
      ? Math.round((dpsDelta / baseOut.offence.totalDps) * 1000) / 10
      : 0;

  return {
    nodeId,
    isAllocated,
    dpsDelta,
    dpsDeltaPct,
    lifeDelta: nextOut.defence.life - baseOut.defence.life,
    esDelta: nextOut.defence.energyShield - baseOut.defence.energyShield,
    ehpDelta: nextOut.defence.effectiveHitPool - baseOut.defence.effectiveHitPool,
  };
}

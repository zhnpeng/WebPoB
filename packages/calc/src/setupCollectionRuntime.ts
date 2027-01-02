/** Equipment, local defences, flask and build-enabling unique setup collection. */
import type {
  BuildConfig,
  CharacterClassDef,
  Poe2RunesDataset,
  SkillGroup,
  WeaponBaseStats,
} from '@webpob/core';
import type { ActiveCharmEvaluation, ActiveFlaskEvaluation } from './equipmentAndFlasks.js';
import { collectCleanItemLines } from './reservationHelpers.js';
import {
  getBaseWeaponSlotName,
  isShieldItemType,
  getWeaponSetForSlot,
  getWeaponSlotsForSet,
  isSlotActiveForWeaponSet,
  isOffHandWeaponSlot,
  isMainHandWeaponSlot,
  isWeaponSlot,
  KeywordFlag,
  ModFlag,
  type Build,
  type EquipmentSlotId,
  type Item,
  type Mod,
  type ModTag,
  type PassiveNode,
  type PassiveTreeData,
} from '@webpob/core';
import { getBaseItemStats, getGemById } from '@webpob/data';
import { itemOrigin } from './modProvenance.js';
import { findBarePoe2Keystone } from './jewelAndTreeSetup.js';
import { normalizeStatLineToPoe2En } from '@webpob/i18n';
import { applyPreStatAscendancyMechanics } from './ascendancyMods.js';
import {
  allowsTwoHandedOffHand,
  normalizeApostrophes,
  countFilledSockets,
  expandPerPlayerLevelMods,
  expandPerSocketFilledMods,
  getActiveEquippedItems,
  isKalandrasTouch,
  resolveItemWeaponHandedness,
  weaponTypeToModFlags,
  matchesModSource,
} from './calcSharedHelpers.js';
import {
  applyEquippedGlovesBootsBonusEffect,
  collectEquippedPoe2Charms,
  collectExtraSocketedEquipment,
  evaluateActiveCharms,
  evaluateActiveFlasks,
  poe2MagebloodLegacyMods,
  evaluateSpecialUniqueGearMechanics,
  resolveActiveFlaskSlots,
  parseScaledItemMods,
  scaleModNumericValue,
  type SpecialUniqueGearResult,
} from './equipmentAndFlasks.js';
import { countPoe2EquipmentAugments, resolveItemEffectiveStats } from './localItem.js';
import { ModDB, evaluateAttributesTwoPass } from './modDb.js';
import { parseModLines } from './modParser.js';
import { publishCombinedAttributes } from './setupConfigAndCharges.js';
import { resolvePoe2HighestLifeFlaskRecovery } from './poe2/poe2GuardAndFlasks.js';
import { countAffinityTags, getActivePoe2ItemAffixes } from './poe2/poe2Sync2854Affinity.js';
import { evaluatePoe2UnbakedSocketedRunes } from './timelessAndTattooRuntime.js';
import {
  evaluateIngenuityAndRingBonuses,
  evaluatePerSocketItemModifiers,
  evaluatePreStatBuildEnablingUniques,
  type PreStatUniqueResult,
} from './uniqueMechanicsRuntime.js';

export interface SetupEquipmentCollectionInput {
  build: Build;
  allAllocatedNodeDefs: PassiveNode[];
  cantUseBodyArmour: boolean;
  cantUseHelmet?: boolean;
  offWeaponSlot: EquipmentSlotId;
  mainWeaponResolved: WeaponBaseStats | undefined;
  mainFitsOneHand: boolean;
  db: ModDB;
  refreshPoe2ItemRunesFromDataset: (item: Item) => Item;
  expandPoe2LocalRunes: (slot: string, rawInItem: Item) => Item;
  isInitialMainUnarmedConcoction: boolean;
  cfg: BuildConfig;
  allJewelItems: Item[];
  poe2RunesDataset: Poe2RunesDataset | null;
  initialMainGroup: SkillGroup | undefined;
  activeTreeNodes: Set<number>;
  tree: PassiveTreeData;
  classDef: CharacterClassDef;
}
export interface SetupEquipmentCollectionResult {
  nonFlaskEquippedForUniques: { slot: string; item: Item; }[];
  necromanticAegisMods: Mod[];
  flaskEval: ActiveFlaskEvaluation;
  charmEval?: ActiveCharmEvaluation;
  bodyArmourEquipped: boolean;
  bodyArmourHasLifeMod: boolean;
  usingShield: boolean;
  focusLocalEs: number;
  shieldLocalArmour: number;
  shieldLocalEvasion: number;
  socketColorTotals: { R: number; G: number; B: number; W: number; };
  totalSocketFilledCount: number;
  bodyArmourFilledRunes: number;
  filledRunesBySlot?: Record<string, number>;
  socketColorBySlot: Record<string, { R: number; G: number; B: number; W: number; }>;
  influenceCounts: Record<string, number>;
  equippedItems: { slot: EquipmentSlotId; item: Item; }[];
  shieldBaseBlock: number;
  bodyLocalEs: number;
  bodyLocalEvasion: number;
  bodyLocalArmour: number;
  helmetLocalEs: number;
  helmetLocalArmour: number;
  helmetLocalEvasion: number;
  glovesLocalArmour: number;
  glovesLocalEvasion: number;
  glovesLocalEs: number;
  bootsLocalArmour: number;
  bootsLocalEvasion: number;
  bootsLocalEs: number;
  shieldLocalEs: number;
  slotAttrReqs: Record<string, { str: number; dex: number; int: number; }>;
  corruptedEquippedCount: number;
  uniqueGearResult: SpecialUniqueGearResult;
  preUniqueRes: PreStatUniqueResult;
  nightgripWardChaosPct: number;
}

function getEquippedPoe2AffinityTags(item: Item): Iterable<string> {
  const structured = Boolean(item.modLines?.length);
  const rawTaggedLines = structured ? [] : (item.rawText ?? '').split(/\r?\n/).filter(line => /\{tags:/i.test(line));
  const affixes = getActivePoe2ItemAffixes(rawTaggedLines.length
    ? { ...item, explicits: [...item.explicits, ...rawTaggedLines] }
    : item);
  const tags = new Set<string>();
  for (const { line, mod } of affixes) {
    const lineTags = structured
      ? mod?.modTags ?? []
      : [...line.matchAll(/\{tags:([^}]+)\}/gi)].flatMap(match => match[1]!.match(/[a-z_]+/gi) ?? []);
    for (const tag of lineTags) {
      const key = tag.trim().toLowerCase();
      if (key) tags.add(key);
    }
  }
  // Share links and older imports can omit all affix tags. Retain the
  // established inference for those items.
  if (tags.size === 0 && !item.modLines?.some(mod => mod.modTags?.length) &&
      ![...item.implicits, ...item.explicits, ...rawTaggedLines].some(line => /\{tags:/i.test(line))) {
    return countAffinityTags([item]).keys();
  }
  return tags;
}

export function collectSetupEquipment(input: SetupEquipmentCollectionInput): SetupEquipmentCollectionResult {
  const {
    build, allAllocatedNodeDefs, cantUseBodyArmour, cantUseHelmet = false, offWeaponSlot,
    mainWeaponResolved, mainFitsOneHand, db, refreshPoe2ItemRunesFromDataset,
    expandPoe2LocalRunes, isInitialMainUnarmedConcoction, cfg, allJewelItems,
    poe2RunesDataset, initialMainGroup, activeTreeNodes, tree,
    classDef,
  } = input;
  db.setStat('Level', build.level);
  const equippedItems = getActiveEquippedItems(build);
  if (build.game === 'poe2') {
    const equipped = build.equipped as Record<string, string | undefined>;
    for (const slot of ['Arm 1', 'Arm 2', 'Leg 1', 'Leg 2', 'Arm', 'Leg'] as const) {
      const item = build.items[equipped[slot] ?? ''];
      if (item && !equippedItems.some(entry => entry.slot === slot)) {
        equippedItems.push({ slot: slot as EquipmentSlotId, item });
      }
    }
  }
  const armourMovementPenalties: Mod[] = [];
  const earlyCustomModLines = build.game === 'poe2' && cfg.customMods
    ? cfg.customMods.split(/\r?\n/).map(line => normalizeStatLineToPoe2En(line).replace(/\{[^}]*\}/g, '').trim()).filter(Boolean)
    : [];
  const customWandEffect = earlyCustomModLines.reduce((acc, line) => {
    const m = line.match(/^(\d+)% (increased|reduced|more|less) bonus(?:es)? gained from (?:equipped )?Wand$/i);
    if (!m) return acc;
    const n = Number(m[1]);
    const dir = m[2]!.toLowerCase();
    if (dir === 'more') acc.more *= Math.max(0, 1 + n / 100);
    else if (dir === 'less') acc.more *= Math.max(0, 1 - n / 100);
    else acc.inc += dir === 'reduced' ? -n : n;
    return acc;
  }, { inc: 0, more: 1 });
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
  let hasEquippedBelt = false;
  let beltEmittedCharmSlotsMod = false;
  let corruptedEquippedCount = 0;
  let nonCorruptedEquippedCount = 0;
  const affinityTagCounts = new Map<string, number>();
  const rarityCounts = { UNIQUE: 0, RARE: 0, MAGIC: 0, NORMAL: 0 };
  let usingShield = false;
  let shieldBaseBlock = 0;
  let bodyArmourEquipped = false;
  let bodyArmourHasLifeMod = false;
  let totalSocketFilledCount = 0;
  let bodyArmourFilledRunes = 0;
  const filledRunesBySlot: Record<string, number> = {};
  const wandScaleBySlot = new Map<string, number>();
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
  const pairedMainSlot = getWeaponSlotsForSet(
    getWeaponSetForSlot(offWeaponSlot) ?? build.activeWeaponSet,
  ).main;
  const pairedMainItem = build.items[build.equipped[pairedMainSlot] ?? ''];
  const mainWeaponHandedness = resolveItemWeaponHandedness(pairedMainItem, build.game, mainWeaponResolved);
  for (const { slot, item: rawItem } of equippedItems) {
    if (cantUseBodyArmour && slot === 'Body Armour') {
      // Disabled by items such as The Bringer of Rain ("Can't use Body Armour" / "Can't use Chest armour")
      continue;
    }
    if (cantUseHelmet && slot === 'Helmet') {
      // Disabled by keystones/items such as Dance with Death ("Can't use Helmets")
      continue;
    }
    // Two-handed main-hand weapons (including PoE 2 caster Staves without attack stats) disable incompatible off-hand equipment.
    if (slot === offWeaponSlot && mainWeaponHandedness && !mainFitsOneHand &&
        !allowsTwoHandedOffHand(build, mainWeaponHandedness, rawItem, allAllocatedNodeDefs, db)) {
      continue;
    }
    if (slot.startsWith('Flask ')) {
      // Flasks are evaluated after equipment & tree via `evaluateActiveFlasks` (supports Mageblood & FlaskEffect scaling)
      continue;
    }
    if (slot.startsWith('Charm ')) {
      // PoE 2 Charms are evaluated via `evaluateActiveCharms` (supports base buffs, CharmEffect, deduplication & charmLimit)
      // and must never enter `nonFlaskEquippedForUniques` or equipment rarity/resist/socket counters.
      continue;
    }
    let item = rawItem;
    let mirroredLabel = '';
    if ((slot === 'Ring 1' || slot === 'Ring 2') && isKalandrasTouch(rawItem, build.game)) {
      const oppositeSlot: EquipmentSlotId = slot === 'Ring 1' ? 'Ring 2' : 'Ring 1';
      const oppositeId = build.equipped[oppositeSlot];
      const oppositeItem = oppositeId ? build.items[oppositeId] : undefined;
      if (oppositeItem && !isKalandrasTouch(oppositeItem, build.game)) {
        item = oppositeItem;
        mirroredLabel = ` → ${oppositeItem.name}`;
      }
    }
    const isJewelSlot = slot.includes('Jewel');
    const rawBaseItemType = getBaseItemStats(rawItem.baseName, 0, build.game)?.itemType;
    const isPoe1NonEquipmentCounterItem =
      build.game === 'poe1' &&
      (slot === 'Graft 1' ||
        slot === 'Graft 2' ||
        slot === 'Head' ||
        slot === 'Body' ||
        slot === 'Arm' ||
        slot === 'Leg' ||
        rawBaseItemType === 'Jewel' ||
        rawBaseItemType === 'Flask' ||
        rawBaseItemType === 'Tincture' ||
        rawBaseItemType === 'Graft' ||
        rawBaseItemType === 'Viscera');
    const countsAsEquipment = !isJewelSlot && !isPoe1NonEquipmentCounterItem;
    const isCorrupted = (build.game === 'poe2' ? item : rawItem).corrupted;
    if (countsAsEquipment) {
      if (build.game === 'poe2') {
        for (const tag of getEquippedPoe2AffinityTags(item)) {
          affinityTagCounts.set(tag, (affinityTagCounts.get(tag) ?? 0) + 1);
        }
      }
      if (isCorrupted) corruptedEquippedCount++;
      else nonCorruptedEquippedCount++;
      const rarityKey = (rawItem.rarity ?? 'NORMAL').toUpperCase() as keyof typeof rarityCounts;
      if (rarityKey in rarityCounts) {
        rarityCounts[rarityKey]++;
      }
      const rarityTitle =
        rarityKey.charAt(0).toUpperCase() + rarityKey.slice(1).toLowerCase();
      const baseSlotForCond = getBaseWeaponSlotName(slot);
      db.setCondition(`${rarityTitle}ItemIn${slot}`, true);
      if (baseSlotForCond !== slot) {
        db.setCondition(`${rarityTitle}ItemIn${baseSlotForCond}`, true);
      }
    }
    const isNecromanticAegisShield =
      hasNecromanticAegis &&
      slot === offWeaponSlot &&
      (Boolean(item.armourStats) || isShieldItemType(getBaseItemStats(item.baseName, 0, build.game)?.itemType) || /shield|buckler|targe/i.test(item.baseName));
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
        ...parseModLines(aegisResolved.globalImplicits, `${aegisSrc} [Implicit]`, { game: build.game }),
        ...parseModLines(aegisResolved.globalExplicits, aegisSrc, { game: build.game }),
      );
      continue;
    }
    if (hasNecromanticTalisman && slot === 'Amulet') {
      const talismanSrc = `Necromantic Talisman (Amulet): ${item.name}`;
      const talismanResolved = resolveItemEffectiveStats(item, build.game, itemModOpts);
      necromanticAegisMods.push(
        ...parseModLines(talismanResolved.globalImplicits, `${talismanSrc} [Implicit]`, { game: build.game }),
        ...parseModLines(talismanResolved.globalExplicits, talismanSrc, { game: build.game }),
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
    const baseSlotName = getBaseWeaponSlotName(slot);
    filledRunesBySlot[slot] = filledSockets;
    db.setMultiplier(`RunesSocketedIn${slot}`, filledSockets);
    if (baseSlotName !== slot) {
      filledRunesBySlot[baseSlotName] = filledSockets;
      db.setMultiplier(`RunesSocketedIn${baseSlotName}`, filledSockets);
    }
    const itemQualityVal = Math.max(0, item.quality ?? 0);
    db.setMultiplier(`QualityOn${slot}`, itemQualityVal);
    const compactSlotName = baseSlotName.replace(/\s+/g, '');
    if (baseSlotName !== slot) {
      db.setMultiplier(`QualityOn${baseSlotName}`, itemQualityVal);
    }
    if (compactSlotName !== slot && compactSlotName !== baseSlotName) {
      db.setMultiplier(`QualityOn${compactSlotName}`, itemQualityVal);
    }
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
    if (item.rawText || build.game === 'poe2') {
      const rt = item.rawText ?? '';
      if (countsAsEquipment) {
        if (/^\s*Shaper Item\s*$/im.test(rt)) influenceCounts.ShaperItem!++;
        if (/^\s*Elder Item\s*$/im.test(rt)) influenceCounts.ElderItem!++;
        if (/^\s*Crusader Item\s*$/im.test(rt)) influenceCounts.CrusaderItem!++;
        if (/^\s*Hunter Item\s*$/im.test(rt)) influenceCounts.HunterItem!++;
        if (/^\s*Redeemer Item\s*$/im.test(rt)) influenceCounts.RedeemerItem!++;
        if (/^\s*Warlord Item\s*$/im.test(rt)) influenceCounts.WarlordItem!++;
        if (/^\s*Searing Exarch Item\s*$/im.test(rt)) influenceCounts.ExarchItem!++;
        if (/^\s*Eater of Worlds Item\s*$/im.test(rt)) influenceCounts.EaterItem!++;
      }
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
      const hasExplicitAttrReqs = mStrHdr || mDexHdr || mIntHdr ||
        /\b(?:Str(?:ength)?|Dex(?:terity)?|Int(?:elligence)?)\b/i.test(mReqLine?.[1] ?? '');
      if (build.game === 'poe2' && !hasExplicitAttrReqs) {
        // Requirement metadata is optional for historical base contracts. Keep
        // explicit clipboard requirements authoritative when they are present.
        const base = getBaseItemStats(item.baseName, 0, build.game) as
          ReturnType<typeof getBaseItemStats> & { requirements?: { str?: number; dex?: number; int?: number } };
        reqStr = base?.requirements?.str ?? 0;
        reqDex = base?.requirements?.dex ?? 0;
        reqInt = base?.requirements?.int ?? 0;
      }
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
      hasEquippedBelt = true;
      for (const bl of [...effectiveImplicits, ...effectiveExplicits]) {
        const mHasCharms = bl.match(/^Has (\d+) Charm Slots?$/i);
        if (mHasCharms) beltCharmSlots = Math.max(beltCharmSlots, Number(mHasCharms[1]));
        const mPlusCharms = bl.match(/^\+(\d+) Charm Slots?$/i);
        if (mPlusCharms) beltCharmSlots += Number(mPlusCharms[1]);
      }
      if (beltCharmSlots === 0 && typeof item.charmSlots === 'number' && item.charmSlots > 0) {
        beltCharmSlots = item.charmSlots;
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
      if (build.game !== 'poe1' && mNightgrip) nightgripWardChaosPct += Number(mNightgrip[1]);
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
    const isShield = isOffHandWeaponSlot(slot) &&
      ((resolved.armourStats?.blockChance ?? 0) > 0 || isShieldItemType(getBaseItemStats(item.baseName, 0, build.game)?.itemType) || /shield|buckler|targe/i.test(item.baseName));
    // No Chance to Block is an ArmourData override on the shield, not a global prohibition.
    const localBlock = build.game === 'poe1' && isShield && collectCleanItemLines(item).some(line => /^No Chance to Block$/i.test(line))
      ? 0 : resolved.armourStats?.blockChance ?? 0;
    const penaltyFreeBase = build.game === 'poe1'
      ? ['Glorious Plate', "Assassin's Garb", 'Golden Mantle'].includes(item.baseName)
      : /buckler|^(?:Rune(?:forged|mastered) )?Garment$|Golden Mantle|Runefather's Grasping Mail/i.test(item.baseName);
    if (!penaltyFreeBase && ((slot === 'Body Armour' && (resolved.armourStats ||
        (build.game === 'poe1' && getBaseItemStats(item.baseName, 0, build.game)))) || isShield)) {
      const baseItemStats = getBaseItemStats(item.baseName, 0, build.game, {
        baseTypeId: item.baseTypeId,
        implicits: item.implicits,
      });
      const resolvedBaseTypeId = item.baseTypeId ?? baseItemStats?.baseTypeId;
      const heavy = slot === 'Body Armour' && effArmour > 0 && effEvasion === 0 &&
        !/\bplate vest\b/i.test(item.baseName);
      const poe2BodyPenalty =
        build.game === 'poe2' && slot === 'Body Armour' && !/\bplate vest\b/i.test(item.baseName)
          ? /(?:^|\/)FourBodyStrDexInt3Verisium[26]$/i.test(resolvedBaseTypeId ?? '')
            ? -3
            : /^(?:(?:Runeforged|Runemastered) )?(?:Grand Regalia|Grasping Mail)$/i.test(item.baseName)
              ? -4
              : /^Golden Plate$/i.test(item.baseName)
                ? -5
                : baseItemStats?.subType === 'Armour'
                  ? -5
                  : baseItemStats?.subType === 'Armour/Evasion' || baseItemStats?.subType === 'Armour/Energy Shield'
                    ? -4
                    : baseItemStats?.subType
                      ? -3
                      : heavy
                        ? -5
                        : -3
          : heavy
            ? -5
            : -3;
      const ignoresPenalty = allAllocatedNodeDefs.some(node =>
        node.name.en === 'Art of the Gladiator' ||
        (node.stats ?? []).some(line => /ignore all movement penalties from armour/i.test(line)));
      if (!ignoresPenalty) {
        armourMovementPenalties.push({ name: 'MovementSpeed', type: build.game === 'poe2' ? 'BASE' : 'INC',
          value: poe2BodyPenalty, flags: 0, keywordFlags: 0, source: `${src} (Movement Penalty)`,
          condition: { type: 'Condition', var: 'IgnoreMovementPenalties', neg: true } });
      }
    }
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
    } else if (isOffHandWeaponSlot(slot) && resolved.armourStats) {
      if (/\bfocus\b/i.test(item.baseName)) {
        focusLocalEs = effEs;
      } else {
        shieldLocalArmour = effArmour;
        shieldLocalEvasion = effEvasion;
        shieldLocalEs = effEs;
      }
      if (isShield) {
        usingShield = true;
        shieldBaseBlock = localBlock;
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
    if (localBlock) {
      db.addMod({ name: 'BlockChance', type: 'BASE', value: localBlock, flags: 0, keywordFlags: 0, source: src });
    }
    // Imported virtual/unknown weapons may have cached local damage text without
    // weaponStats. Bare local damage must not become global added spell damage.
    const unresolvedWeapon = isWeaponSlot(slot) &&
      !resolved.weaponStats && !resolved.armourStats && !/shield|buckler|targe|quiver|focus/i.test(item.baseName);
    const keepGlobalWeaponMod = (mod: Mod): boolean => !(unresolvedWeapon &&
      mod.type === 'BASE' && mod.flags === 0 && mod.keywordFlags === 0 &&
      /^(Physical|Lightning|Cold|Fire|Chaos)(Min|Max)$/.test(mod.name));
    const isOffHandSlot = isOffHandWeaponSlot(slot);
    const isMainHandSlot = isMainHandWeaponSlot(slot);
    const filterAndStripHandSlot = (lines: readonly string[]): string[] => {
      const out: string[] = [];
      for (const line of lines) {
        const clean = line.replace(/\{[^}]*\}/g, '').trim();
        if (findBarePoe2Keystone(tree, clean)) continue;
        if (/\bwhile in (?:your )?Off[-\s]Hand\b/i.test(clean) && !isOffHandSlot) continue;
        if (/\bwhile in (?:your )?Main[-\s]Hand\b/i.test(clean) && !isMainHandSlot) continue;
        out.push(line.replace(/\s+while in (?:your )?(?:Main|Off)[-\s]Hand\b/gi, '').trim());
      }
      return out;
    };
    const collectGlobal = (raw: readonly string[], source: string) => {
      const lines = filterAndStripHandSlot(raw);
      const mods = parseModLines(lines, source, thisItemModOpts).filter(keepGlobalWeaponMod);
      if (build.game === 'poe1') {
        // Preserve the item origin when a legacy affix has no compiled resistance mod.
        for (const [sourceLine, line] of lines.entries()) {
          if (!line.includes('Resistance') || mods.some(mod => mod.sourceLine === sourceLine)) continue;
          const origin = { ...itemOrigin(build.game, slot, item.name), source, sourceLine, flags: 0, keywordFlags: 0 };
          const fixed = /^(Fire|Cold|Lightning|Chaos) Resistance is (-?\d+)%$/.exec(line);
          const per = /^\+(\d+)% to Chaos Resistance per (\d+)% (Fire|Cold|Lightning) Resistance$/.exec(line);
          if (fixed) mods.push({ ...origin, name: fixed[1] + 'Resist', type: 'OVERRIDE', value: Number(fixed[2]) });
          if (line === 'Elemental Resistances are Zero') {
            mods.push({ ...origin, name: 'ZeroElementalResistances', type: 'FLAG', value: true });
          }
          if (per) mods.push({ ...origin, name: 'ChaosResist', type: 'BASE', value: Number(per[1]),
            tags: [{ type: 'PerStat', stat: per[3] + 'Resist', div: Number(per[2]) }] });
        }
      } else {
        for (const mod of mods) {
          // This legacy affix expresses the gain as a fraction of the final pool.
          if (mod.name === 'Armour' && mod.type === 'BASE' && typeof mod.value === 'number' &&
              mod.tags?.[0]?.type === 'PerStat' && mod.tags[0].stat === 'Mana' &&
              /^Gain [\d.]+% of Maximum Mana as Armour$/i.test(lines[mod.sourceLine ?? -1] ?? '')) {
            mod.name = 'ManaGainAsArmour';
            mod.value *= 100;
            mod.tags = undefined;
          }
        }
      }
      return mods;
    };
    const parsedImpMods = collectGlobal(effectiveImplicits, `${src} [Implicit]`);
    const parsedExpMods = collectGlobal(effectiveExplicits, src);
    if (build.game === 'poe2' && slot === 'Belt') {
      const alreadyHasCharmSlotsMod = [...parsedImpMods, ...parsedExpMods].some(
        (mod) => mod.name === 'CharmSlots' && mod.type === 'BASE',
      );
      if (alreadyHasCharmSlotsMod) {
        beltEmittedCharmSlotsMod = true;
      } else {
        const slots =
          typeof rawItem.charmSlots === 'number' && rawItem.charmSlots > 0
            ? rawItem.charmSlots
            : Number(rawItem.rawText?.match(/^\s*Charm Slots\s*:\s*(\d+)/im)?.[1] ?? 0);
        if (slots > 0) {
          parsedImpMods.push({
            name: 'CharmSlots',
            type: 'BASE',
            value: slots,
            flags: 0,
            keywordFlags: 0,
            source: src,
          });
          beltEmittedCharmSlotsMod = true;
        }
      }
    }

    // Auto-scope unconsumed weapon semi-local mods to the weapon's hand so dual-wield
    // MainHand vs OffHand queries remain isolated while single-hand queries still apply.
    if (resolved.weaponStats) {
      const oppositeHandCond = isMainHandSlot ? 'OffHandAttack' : 'MainHandAttack';
      const handAttackCond = isMainHandSlot ? 'MainHandAttack' : 'OffHandAttack';
      const wepScopeFlags =
        ModFlag.Attack |
        weaponTypeToModFlags(resolved.weaponStats.weaponType, resolved.weaponStats.twoHanded, build.game);
      const SEMI_LOCAL_HAND_STATS = new Set([
        'Accuracy',
        'ImpaleChance',
        'LifeOnHit',
        'ManaOnHit',
        'PhysicalDamageLifeLeech',
        'PhysicalDamageManaLeech',
        'PoisonChance',
        'BleedChance',
      ]);
      const ATTACK_ONLY_SEMI_LOCAL_STATS = new Set([
        'ImpaleChance',
        'PhysicalDamageLifeLeech',
        'PhysicalDamageManaLeech',
        'PoisonChance',
        'BleedChance',
      ]);
      for (const mod of [...parsedImpMods, ...parsedExpMods]) {
        // Expand `{Hand}Attack` placeholders in both PoE 1 & PoE 2
        if (mod.tags?.some((tag) => tag.type === 'Condition' && tag.var === '{Hand}Attack')) {
          mod.tags = mod.tags.map((tag) =>
            tag.type === 'Condition' && tag.var === '{Hand}Attack'
              ? { ...tag, var: handAttackCond }
              : tag,
          );
        }
        if (build.game === 'poe1') {
          mod.tags = mod.tags?.map((tag) =>
            tag.type === 'Multiplier' && /^(?:Red|Green|Blue|White)Socket$/.test(tag.var)
              ? { ...tag, var: `${tag.var}In${baseSlotName}` }
              : tag,
          );
        }
        const alreadyHasHandTag = mod.tags?.some(
          (tag) =>
            tag.type === 'Condition' &&
            (tag.var === 'MainHandAttack' || tag.var === 'OffHandAttack'),
        );
        // PoE 2 weapon flat CritMultiplier / CritDamageBonusFlat applies only to attacks with this weapon
        if (
          build.game === 'poe2' &&
          mod.type === 'BASE' &&
          (mod.name === 'CritDamageBonusFlat' || mod.name === 'CritMultiplier') &&
          mod.flags === 0
        ) {
          mod.flags = wepScopeFlags;
          if (!alreadyHasHandTag) {
            mod.tags = [...(mod.tags ?? []), { type: 'Condition', var: oppositeHandCond, neg: true }];
          }
          continue;
        }
        if (build.game === 'poe2' && /^(Physical|Fire|Cold|Lightning|Chaos|Elemental)Damage(Life|Mana|EnergyShield)Leech$/.test(mod.name)
            && !(mod.flags & ModFlag.Spell)) {
          mod.flags |= ModFlag.Attack;
          if (!alreadyHasHandTag) mod.tags = [...(mod.tags ?? []), { type: 'Condition', var: handAttackCond }];
          continue;
        }
        if (
          SEMI_LOCAL_HAND_STATS.has(mod.name) &&
          !(build.game === 'poe1' && mod.name === 'Accuracy' && (mod.type === 'INC' || mod.tags?.length)) &&
          (mod.flags === 0 || (mod.flags & ModFlag.Attack) !== 0) &&
          (mod.keywordFlags === 0 || (mod.keywordFlags & KeywordFlag.Attack) !== 0)
        ) {
          if (mod.flags === 0 && ATTACK_ONLY_SEMI_LOCAL_STATS.has(mod.name)) {
            mod.flags = ModFlag.Attack;
          }
          if (!alreadyHasHandTag) {
            mod.tags = [...(mod.tags ?? []), { type: 'Condition', var: oppositeHandCond, neg: true }];
          }
        }
      }
    }
    const isPoe2QuiverOffensiveStat = (name: string): boolean =>
      /^(?:CritChance|CritDamageBonusInc|CritDamageBonusFlat|CritMultiplier|Speed|Damage|PhysicalDamage|FireDamage|ColdDamage|LightningDamage|ChaosDamage|ElementalDamage|BowDamage|AttackDamage|ProjectileDamage|ProjectileSpeed|Accuracy|PierceChance|(?:Physical|Fire|Cold|Lightning|Chaos)(?:Min|Max))$/.test(
        name,
      );
    // PoE 2 Quiver offensive attack/crit/damage/speed/accuracy mods ONLY apply to Bow attacks (CalcSetup.lua),
    // NOT Unarmed Concoctions (`Shattering/Poisonous/Fulminating Concoction`), while +Level of Projectile Skills stays global.
    // Scope to ModFlag.Bow only when main skill is an Unarmed Concoction so Bow Poison/Ailment queries remain intact.
    if (
      build.game === 'poe2' &&
      isInitialMainUnarmedConcoction &&
      isOffHandWeaponSlot(slot) &&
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
    const slotNumMatch = baseSlotName.match(/ (\d+)$/);
    const slotNum = slotNumMatch ? Number(slotNumMatch[1]) : undefined;
    const otherSlotNum = slotNum === 1 ? 2 : slotNum === 2 ? 1 : undefined;
    const handLabel = isMainHandSlot ? 'MainHand' : isOffHandSlot ? 'OffHand' : '';
    const replaceSlotPlaceholders = (s: string): string =>
      s
        .replace(/\{SlotName\}/g, baseSlotName)
        .replace(/\{Hand\}/g, handLabel)
        .replace(/\{OtherSlotNum\}/g, otherSlotNum !== undefined ? String(otherSlotNum) : '');
    const resolveSlotTags = (mods: typeof parsedImpMods): typeof parsedImpMods => {
      const out: Mod[] = [];
      for (const m of mods) {
        if (!m.tags || m.tags.length === 0) {
          out.push(m);
          continue;
        }
        let dropMod = false;
        const nextTags: ModTag[] = [];
        for (const tag of m.tags) {
          if (tag.type === 'SlotNumber') {
            const match = slotNum !== undefined && slotNum === tag.num;
            if (tag.neg ? match : !match) {
              dropMod = true;
              break;
            }
            continue;
          }
          if (tag.type === 'InSlot') {
            const target = tag.slotName ? replaceSlotPlaceholders(tag.slotName).toLowerCase() : '';
            const match = Boolean(target) && (baseSlotName.toLowerCase() === target || slot.toLowerCase() === target);
            if (tag.neg ? match : !match) {
              dropMod = true;
              break;
            }
            continue;
          }
          if (tag.type === 'SocketedIn') {
            nextTags.push({
              ...tag,
              slotName: tag.slotName ? replaceSlotPlaceholders(tag.slotName) : baseSlotName,
            });
            continue;
          }
          const cloned = { ...tag } as Record<string, unknown>;
          for (const key of ['var', 'slotName', 'itemSlot', 'stat', 'limitVar']) {
            if (typeof cloned[key] === 'string' && /\{(?:SlotName|Hand|OtherSlotNum)\}/.test(cloned[key] as string)) {
              cloned[key] = replaceSlotPlaceholders(cloned[key] as string);
            }
          }
          nextTags.push(cloned as unknown as ModTag);
        }
        if (!dropMod) {
          out.push(nextTags.length > 0 ? { ...m, tags: nextTags } : { ...m, tags: undefined });
        }
      }
      return out;
    };
    const globalImpMods = resolveSlotTags(parsedImpMods);
    const globalExpMods = resolveSlotTags(parsedExpMods);
    const isPoe2Wand =
      build.game === 'poe2' &&
      (resolved.weaponStats?.weaponType === 'Wand' ||
        getBaseItemStats(item.baseName, 0, 'poe2')?.itemType === 'Wand' ||
        /\b(?:wand|runic fork)\b/i.test(item.baseName));
    if (isPoe2Wand) {
      const wandEffectInc = db.sum('INC', 'EffectOfBonusesFromWand') + customWandEffect.inc;
      const wandEffectMore = db.more('EffectOfBonusesFromWand') * customWandEffect.more;
      const scale = Math.max(0, (1 + wandEffectInc / 100) * wandEffectMore);
      if (Math.abs(scale - 1) > 1e-9) {
        wandScaleBySlot.set(slot, scale);
        // Upstream PoB2 CalcSetup.lua + ModStore:ScaleAddMod: merge equivalent numeric
        // modifiers on the Wand first, then scale with stat-specific precision/truncation
        // so integer stats (e.g. +3 Gem Levels, +41 Life) never become fractional (1.5 / 20.5).
        const mergedNumeric = new Map<string, Mod>();
        const passthroughMods: Mod[] = [];
        for (const mod of [...globalImpMods, ...globalExpMods]) {
          if (
            typeof mod.value === 'number' &&
            Number.isFinite(mod.value) &&
            (mod.type === 'BASE' || mod.type === 'INC' || mod.type === 'MORE')
          ) {
            const key = `${mod.name}|${mod.type}|${mod.flags}|${mod.keywordFlags}|${mod.target ?? ''}|${mod.omniDiv ?? ''}|${JSON.stringify(mod.tags ?? [])}`;
            const existing = mergedNumeric.get(key);
            if (existing && typeof existing.value === 'number') {
              existing.value += mod.value;
            } else {
              mergedNumeric.set(key, { ...mod });
            }
          } else {
            passthroughMods.push(mod);
          }
        }
        for (const mod of mergedNumeric.values()) {
          const scaled = scaleModNumericValue(mod.name, mod.type, mod.value as number, scale);
          if (scaled !== 0) db.addMod({ ...mod, value: scaled });
        }
        if (scale > 0) {
          db.addMods(passthroughMods);
        }
      } else {
        db.addMods(globalImpMods);
        db.addMods(globalExpMods);
      }
    } else {
      db.addMods(globalImpMods);
      db.addMods(globalExpMods);
    }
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
      db.addMods(poe2MagebloodLegacyMods(item, `${src} [Mage's Legacy]`));
    }
  }

  // Populate equipment rarity & corruption counters (excludes Flasks, Charms, Jewels & disabled slots)
  db.setMultiplier('UniqueItem', rarityCounts.UNIQUE);
  db.setMultiplier('RareItem', rarityCounts.RARE);
  db.setMultiplier('MagicItem', rarityCounts.MAGIC);
  db.setMultiplier('NormalItem', rarityCounts.NORMAL);
  db.setMultiplier('CorruptedItem', corruptedEquippedCount);
  db.setMultiplier('NonCorruptedItem', nonCorruptedEquippedCount);
  for (const [tag, count] of affinityTagCounts) db.setMultiplier(`AffinityItem${tag}`, count);

  // Count PoE 2 Idols / Non-Idol Augments AFTER disabled slots and Charms have been filtered out
  if (build.game === 'poe2') {
    const augments = countPoe2EquipmentAugments(nonFlaskEquippedForUniques.map(({ item }) => item));
    db.setMultiplier('IdolsInEquipment', augments.idols);
    db.setMultiplier('NonIdolAugmentsInEquipment', augments.nonIdols);
    db.setMultiplier('SocketedRune', augments.runes);
  }

  // Extra socketed equipment. PoE 2 limbs already enter through the ordinary equipment slots above.
  const activeExtraAbyssItems: Item[] = [];
  const activeParentSlots = new Set(nonFlaskEquippedForUniques.map(({ slot }) => slot));
  for (const { slot, item: extraItem, effectMult, parentSlot } of collectExtraSocketedEquipment(build)) {
    if (activeParentSlots.has(slot)) continue;
    if (parentSlot && !activeParentSlots.has(parentSlot)) continue;
    if (cantUseBodyArmour && /^Body Armour\s+(?:Abyssal|Jewel)\s+Socket/i.test(slot)) {
      continue;
    }
    if (cantUseHelmet && /^Helmet\s+(?:Abyssal|Jewel)\s+Socket/i.test(slot)) {
      continue;
    }
    if (
      !isSlotActiveForWeaponSet(slot, build.activeWeaponSet, build.game)
    ) {
      continue;
    }
    activeExtraAbyssItems.push(extraItem);
    const src = `Socketed (${slot}): ${extraItem.name}`;
    db.addMods(parseScaledItemMods(extraItem.implicits, `${src} [Implicit]`, itemModOpts, effectMult));
    db.addMods(parseScaledItemMods(extraItem.explicits, src, itemModOpts, effectMult));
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
      const parsedRuneMods = parseModLines(entry.lines, entry.source, itemModOpts);
      const mSlot = entry.source.match(/\(([^)]+)\):/);
      const wandScale = mSlot?.[1] ? wandScaleBySlot.get(mSlot[1]) : undefined;
      if (wandScale !== undefined && Math.abs(wandScale - 1) > 1e-9) {
        for (const m of parsedRuneMods) {
          if (typeof m.value === 'number' && Number.isFinite(m.value) && (m.type === 'BASE' || m.type === 'INC' || m.type === 'MORE')) {
            const scaled = scaleModNumericValue(m.name, m.type, m.value, wandScale);
            if (scaled !== 0) db.addMod({ ...m, value: scaled });
          } else if (wandScale > 0) {
            db.addMod(m);
          }
        }
      } else {
        db.addMods(parsedRuneMods);
      }
    }
    if (poe2RunesEval.addedMods.length > 0) {
      db.addMods(poe2RunesEval.addedMods);
    }
  }

  // PoE 2 Morior Invictus / per-Socket / per-Empty-Socket & Ingenuity / Ritualist Mystic Attunement Ring+Amulet scaling
  if (build.game === 'poe2') evaluatePerSocketItemModifiers(nonFlaskEquippedForUniques, db, itemModOpts);
  // PoE 2 counts each equipped slot once per resistance granted by its active implicit or explicit affixes.
  if (build.game === 'poe2') {
    const counts = { Fire: 0, Cold: 0, Lightning: 0, Chaos: 0 };
    const elements = ['Fire', 'Cold', 'Lightning', 'Chaos'] as const;
    for (const { slot, item } of nonFlaskEquippedForUniques) {
      const lines = Array.from(getActivePoe2ItemAffixes(item))
        .filter(({ line, enchant }) => !enchant && /resistance|抗性/i.test(line))
        .map(({ line }) => line);
      const names = new Set(parseModLines(lines, `Item (${slot}): ${item.name}`, itemModOpts)
        .filter(mod => mod.type === 'BASE' && (mod.target === undefined || mod.target === 'player') &&
          !mod.tags?.some(tag => tag.type === 'Multiplier' && tag.var.startsWith('EquippedItemWith')))
        .map(mod => mod.name));
      for (const element of elements) {
        if (names.has(`${element}Resist`) || (element !== 'Chaos' && names.has('ElementalResist'))) counts[element]++;
      }
    }
    for (const element of elements) {
      db.setMultiplier(`EquippedItemWith${element}Resist`, counts[element]);
      db.setMultiplier(`${element}ResistModItem`, counts[element]);
    }
  }
  const hasMysticAttunement =
    build.game === 'poe2' &&
    allAllocatedNodeDefs.some((n) => n.name.en.trim().toLowerCase() === 'mystic attunement');
  if (build.game === 'poe2') {
    evaluateIngenuityAndRingBonuses(nonFlaskEquippedForUniques, db, {
      ...itemModOpts,
      allRingsBonusPct: hasMysticAttunement ? 25 : 0,
    });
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
      value:
        build.game === 'poe1'
          ? ((bodyLocalArmour + bodyLocalEvasion) * clampedYndaPct) / 100
          : Math.floor(((bodyLocalArmour + bodyLocalEvasion) * clampedYndaPct) / 100),
      flags: 0,
      keywordFlags: 0,
      source: "Unique: Ynda's Stand",
    });
    if (yndasStandReplacesBodyDef) {
      const removedArm = (bodyLocalArmour * clampedYndaPct) / 100;
      const removedEva = (bodyLocalEvasion * clampedYndaPct) / 100;
      const armourToWard = build.game === 'poe1' ? removedArm : Math.floor(removedArm);
      const evasionToWard = build.game === 'poe1' ? removedEva : Math.floor(removedEva);
      if (armourToWard > 0) {
        db.addMod({
          name: 'Armour',
          type: 'BASE',
          value: -armourToWard,
          flags: 0,
          keywordFlags: 0,
          source: "Unique: Ynda's Stand (Body Armour -> Ward)",
        });
        bodyLocalArmour = Math.max(0, bodyLocalArmour - armourToWard);
      }
      if (evasionToWard > 0) {
        db.addMod({
          name: 'Evasion',
          type: 'BASE',
          value: -evasionToWard,
          flags: 0,
          keywordFlags: 0,
          source: "Unique: Ynda's Stand (Body Armour -> Ward)",
        });
        bodyLocalEvasion = Math.max(0, bodyLocalEvasion - evasionToWard);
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
  const allEnabledSupportColors = { red: 0, green: 0, blue: 0 };
  for (const group of build.skills) {
    if (!group.enabled) continue;
    for (const gm of group.gems) {
      if (!gm.enabled) continue;
      const gd = getGemById(build.game, gm.gemId);
      if (!gd || gd.category !== 'support') continue;
      if (gd.color === 'red') allEnabledSupportColors.red++;
      else if (gd.color === 'green') allEnabledSupportColors.green++;
      else if (gd.color === 'blue') allEnabledSupportColors.blue++;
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
  if (build.game === 'poe2') {
    db.setMultiplier('AllocatedNotable', [...activeTreeNodes].filter(id => tree.nodes[id]?.kind === 'notable').length);
  }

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
    allEnabledSupportColors,
    treeVersion: tree.version,
    overriddenNodeIds: new Set(Object.keys(build.tree.nodeOverrides ?? {}).map(Number)),
    activeAuraCount: 0,
    masteryCount: 0,
  });
  if (build.game === 'poe1') {
    // The parsed notable already supplies these stats; retain the ascendancy
    // fallback only when a tree version does not supply the corresponding mod.
    for (const [, mods] of db.entriesByPrefix('')) {
      for (const mod of mods) {
        if (matchesModSource(mod, 'mech:poe1.commander_of_darkness', 'Ascendancy: Commander of Darkness') &&
            mods.some(other => matchesModSource(other, 'mech:poe1.commander_of_darkness_tree', 'Tree: Commander of Darkness') &&
              other.flags === mod.flags && other.keywordFlags === mod.keywordFlags && other.target === mod.target &&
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
  // Crystallised Omniscience is deferred until after Flasks, Widowhail, Custom Mods, Party Mods, and primeSetupConfig.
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
    deferOmniscience: true,
  });

  if (build.game === 'poe2') {
    // The standalone unique evaluator also counts tags for its direct callers.
    // Restore the equipment totals, including an amulet routed to minions by Necromantic Talisman.
    for (const name of Object.keys(db.getEvalContext().multipliers)) {
      if (name.startsWith('AffinityItem')) {
        db.setMultiplier(name, affinityTagCounts.get(name.slice('AffinityItem'.length)) ?? 0);
      }
    }
  }

  evaluateAttributesTwoPass(db);
  publishCombinedAttributes(db);

  // Custom modifiers can affect flask and tincture activation and effect.
  const customModLines = normalizeApostrophes(cfg.customMods)
    .split(/\r?\n/)
    .flatMap((line) => (build.game === 'poe2' ? normalizeStatLineToPoe2En(line, { target: 'import' }) : line).split(/\r?\n/))
    .map((l) => l.trim())
    .filter((l) => Boolean(l) && !l.startsWith('#') && !l.startsWith('//') && !l.startsWith('--'));
  // The tree supplies the full keystone effect. Parsing its name as an affix can also emit a partial flag.
  const customAffixLines = customModLines.filter(line => !findBarePoe2Keystone(tree, line));
  const parsedCustomAffixMods = parseModLines(customAffixLines, 'Custom Modifiers', { game: build.game }).map((m) => {
    const mGainCase = m.name.match(/^((?:Physical|Fire|Cold|Lightning|Elemental|NonChaos)?DamageGainAs)(physical|fire|cold|lightning|chaos)$/);
    if (mGainCase) {
      const dstCap = mGainCase[2]!.charAt(0).toUpperCase() + mGainCase[2]!.slice(1);
      return { ...m, name: `${mGainCase[1]}${dstCap}` };
    }
    return m;
  });
  db.addMods(parsedCustomAffixMods);

  const flaskActivationOptions = {
    disableUtilityFlasks: db.flag('DisableUtilityFlasks') || db.flag('UtilityFlasksDoNotApplyToPlayer'),
    cannotUseLifeFlasks: db.flag('CannotUseLifeFlasks'),
    nonUniqueLifeFlasksConstant: db.flag('NonUniqueLifeFlasksConstant'),
    cannotUseFlaskInFifthSlot: db.flag('CannotUseFlaskInFifthSlot'),
    tinctureLimit: 1 + Math.max(0, Math.round(db.sum('BASE', ['TinctureLimit', 'MaxActiveTinctures']))),
  };
  const flaskActivation = resolveActiveFlaskSlots(build, flaskActivationOptions);
  const activeTincture = flaskActivation.activeFlasks.some(({ tinctureBase }) => Boolean(tinctureBase));
  if (build.game === 'poe1') {
    const rawInputs = cfg.rawInputs;
    const activeFlask = flaskActivation.activeFlasks.some(({ tinctureBase }) => !tinctureBase);
    if (activeFlask || rawInputs?.conditionUsingFlask === true) {
      db.setCondition('UsingFlask', true);
      db.setCondition('FlaskActive', true);
    }
    if (activeTincture) db.setCondition('ActiveTincture', true);
    db.setMultiplier('EmptyFlaskSlot', flaskActivation.emptyFlaskSlotCount);

    const manaBurnInputs = build.config.rawInputs;
    const configuredStacks = Number(
      manaBurnInputs?.multiplierManaBurnStacks ?? manaBurnInputs?.multiplierManaBurn ??
      manaBurnInputs?.manaBurnStacks ?? manaBurnInputs?.tinctureManaBurn ?? 0,
    );
    if (Number.isFinite(configuredStacks) && configuredStacks > 0) {
      const maxStacks = db.sum('BASE', 'MaxManaBurnStacks');
      const cappedStacks = Math.min(configuredStacks, maxStacks > 0 ? maxStacks : 9999);
      db.setMultiplier('ManaBurn', cappedStacks);
      db.setMultiplier('ManaBurnStacks', cappedStacks);
      const effectiveStacks = Math.max(0, cappedStacks + db.sum('BASE', 'EffectiveManaBurnStacks'));
      const weepingWounds = db.flag('WeepingWoundsInsteadOfManaBurn');
      db.setMultiplier(weepingWounds ? 'WeepingWoundsStacks' : 'EffectiveManaBurnStacks', effectiveStacks);
      db.setMultiplier('ManaBurnAndWeepingWoundsStacks', cappedStacks + (weepingWounds ? effectiveStacks : 0));
    }

    const canHaveAlchemistsGenius = db.flag('CanHaveAlchemistGenius') ||
      db.getEvalContext().conditions.CanHaveAlchemistGenius;
    if (db.flag('AlchemistsGenius') || (rawInputs?.buffAlchemistsGenius === true && canHaveAlchemistsGenius)) {
      const buffMult = Math.max(0, 1 + db.sum('INC', 'BuffEffectOnSelf') / 100);
      for (const [name, base] of [['FlaskEffect', 10], ['FlaskChargesGained', 20]] as const) {
        db.addMod({
          name, type: 'INC', value: Math.floor(base * buffMult + 1e-9),
          flags: 0, keywordFlags: 0, source: "Alchemist's Genius",
        });
      }
    }
  }
  const flaskEval = evaluateActiveFlasks(build, db.sum('INC', 'FlaskEffect'), {
    ...flaskActivationOptions,
    allowBonded,
    magicUtilityFlaskEffectPct: db.sum('INC', 'MagicUtilityFlaskEffect'),
    ironFlaskEffectPct: db.sum('INC', 'IronFlaskEffect'),
    tinctureEffectPct: db.sum('INC', 'TinctureEffect'),
    magicTinctureEffectPct: db.sum('INC', 'MagicTinctureEffect'),
    tinctureAppliesToRangedWeapons: db.flag('TinctureAppliesToRangedWeapons'),
  }, flaskActivation);
  if (build.game === 'poe2') {
    const highestLifeFlaskRecovery = resolvePoe2HighestLifeFlaskRecovery(build);
    if (highestLifeFlaskRecovery > 0) {
      db.setStat('LifeFlaskRecovery', highestLifeFlaskRecovery);
      db.setMultiplier('LifeFlaskRecovery', highestLifeFlaskRecovery);
    }
    // PoE 2 distinguishes recent use from an ongoing recovery effect after custom modifiers.
    if (cfg.rawInputs?.conditionUsingFlask === true) db.setCondition('UsingFlask', true);
    if (activeTincture) db.setCondition('ActiveTincture', true);
  }
  db.addMods(flaskEval.mods);

  // Special Meta Unique Mechanics (Widowhail, Melding of the Flesh, Ralakesh, Prism of Belief, Sacred Flame, Aegis, Svalinn)
  const uniqueGearResult = evaluateSpecialUniqueGearMechanics(
    nonFlaskEquippedForUniques,
    db,
    build.game,
    {
      socketedJewels: allJewelItems,
      skipHeistBaseMagnitudes: true,
      deferShrineBuffs: true,
      deferPostAuraResistSync: true,
    },
  );
  if (parsedCustomAffixMods.length > 0 && build.game === 'poe1') {
    applyEquippedGlovesBootsBonusEffect(db, nonFlaskEquippedForUniques, uniqueGearResult.appliedSources);
  }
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

  if (build.game === 'poe1') {
    const manaBurnInputs = build.config.rawInputs;
    const configuredStacks = Number(
      manaBurnInputs?.multiplierManaBurnStacks ?? manaBurnInputs?.multiplierManaBurn ??
      manaBurnInputs?.manaBurnStacks ?? manaBurnInputs?.tinctureManaBurn ?? 0,
    );
    if (Number.isFinite(configuredStacks) && configuredStacks > 0) {
      const maxStacks = db.sum('BASE', 'MaxManaBurnStacks');
      const cappedStacks = Math.min(configuredStacks, maxStacks > 0 ? maxStacks : 9999);
      db.setMultiplier('ManaBurn', cappedStacks);
      db.setMultiplier('ManaBurnStacks', cappedStacks);
      const effectiveStacks = Math.max(0, cappedStacks + db.sum('BASE', 'EffectiveManaBurnStacks'));
      const weepingWounds = db.flag('WeepingWoundsInsteadOfManaBurn');
      db.setMultiplier(weepingWounds ? 'WeepingWoundsStacks' : 'EffectiveManaBurnStacks', effectiveStacks);
      db.setMultiplier(!weepingWounds ? 'WeepingWoundsStacks' : 'EffectiveManaBurnStacks', 0);
      db.setMultiplier('ManaBurnAndWeepingWoundsStacks', cappedStacks + (weepingWounds ? effectiveStacks : 0));
      db.addMod({
        name: weepingWounds ? 'LifeDegenPercentTincture' : 'ManaDegenPercentTincture',
        type: 'BASE',
        value: effectiveStacks,
        flags: 0,
        keywordFlags: 0,
        source: weepingWounds ? 'Weeping Wounds' : 'Mana Burn',
      });
    }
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
  const existingNodeIds = new Set([...activeTreeNodes, ...allAllocatedNodeDefs.map(node => node.id)]);
  for (const cl of customModLines) {
    const mAlloc = cl.match(/^(?:Allocates\s+|配置\s*|分配\s*)(.+)$/i);
    const bareKeystone = findBarePoe2Keystone(tree, cl);
    if (mAlloc || bareKeystone) {
      const target = mAlloc?.[1]?.trim().toLowerCase();
      const node = bareKeystone ?? Object.values(tree.nodes).find(candidate =>
        [candidate.name.en, candidate.name.zh, candidate.name.zhTw].some(name => name?.trim().toLowerCase() === target));
      if (!node || existingNodeIds.has(node.id)) continue;
      existingNodeIds.add(node.id);
      allAllocatedNodeDefs.push(node);
      const allocStats = node.stats.flatMap(s => s.split(/\r?\n/)).map(s => s.trim()).filter(Boolean);
      const source = `Custom Modifiers (Allocates ${node.name.en})`;
      db.addMods(parseModLines(allocStats, source, { game: build.game }));
      if (allocStats.some(s => /Enemies .* are Covered in Ash/i.test(s))) {
        db.addMod({ name: 'EnemyCoveredInAshAuto', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source });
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
  // Evaluate PoE 2 Active Charms AFTER tree, equipment, ascendancy, and customMods (so CharmEffect / CharmLimit apply)
  let charmEval: ActiveCharmEvaluation | undefined;
  if (build.game === 'poe2') {
    db.setEvalContext({ ...db.getEvalContext(), actor: 'player' });
    db.setStat('Tribute', Math.floor(db.calcStat('Tribute').total));
    const maxCharmCap = /^0[_.]/.test(build.tree.treeVersion || '') ? 3 : 6;
    const cannotUseCharms =
      db.flag('CannotUseCharms') ||
      db.override('CharmLimit') === 0 ||
      db.override('CharmSlots') === 0;
    const explicitCharmOverride = db.override('CharmLimit') ?? db.override('CharmSlots');
    const hasQuestCharms = cfg.rawInputs?.__questCharmSlots !== undefined;
    const questCharms = Number(cfg.rawInputs?.__questCharmSlots ?? 0);
    const dbCharmSlots = db.sum('BASE', ['CharmSlots', 'CharmLimit']);
    const beltFallbackAdd = hasEquippedBelt && !beltEmittedCharmSlotsMod ? beltCharmSlots : 0;
    const resolvedCharmSlots = dbCharmSlots + beltFallbackAdd + questCharms;
    const hasDeclaredCharmMod = db
      .entriesByPrefix('Charm')
      .some(([key, mods]) => (key === 'CharmSlots' || key === 'CharmLimit') && mods.length > 0);
    const hasConqueredCharmPassive =
      hasDeclaredCharmMod ||
      allAllocatedNodeDefs.some((nd) => (nd.stats ?? []).some((st) => /\bCharm Slots?\b/i.test(st))) ||
      [...activeTreeNodes].some((id) =>
        (tree.nodes[id]?.stats ?? []).some((st) => /^\+\d+ Charm Slots?$/i.test(st)),
      );
    const hasExplicitSlotConstraint =
      cannotUseCharms ||
      explicitCharmOverride !== null ||
      hasEquippedBelt ||
      hasQuestCharms ||
      dbCharmSlots > 0 ||
      hasConqueredCharmPassive;
    const charmLimit = Math.min(maxCharmCap, Math.max(0, explicitCharmOverride ?? resolvedCharmSlots));
    const emptyCharms = Math.max(0, charmLimit - collectEquippedPoe2Charms(build).length);
    db.setStat('CharmLimit', charmLimit);
    db.setStat('EmptyCharms', emptyCharms);
    db.setMultiplier('EmptyCharmSlot', emptyCharms);
    db.setMultiplier('EmptyCharms', emptyCharms);
    charmEval = evaluateActiveCharms(
      build,
      cannotUseCharms ? 0 : hasExplicitSlotConstraint ? charmLimit : maxCharmCap,
      db.sum('INC', 'CharmEffect'),
      db.sum('INC', 'MagicCharmEffect'),
    );
    if (charmEval.mods.length > 0) {
      db.addMods(charmEval.mods);
    }
    if (charmEval.usingCharm) {
      db.setCondition('UsingCharm', true);
      db.setCondition('ActiveCharm', true);
      for (const charmCond of charmEval.usingCharmNames) {
        db.setCondition(`Using${charmCond}`, true);
      }
    }
    if (charmEval.grantsOnslaught) {
      db.setCondition('Onslaught', true);
    }
    if (charmEval.grantsConsecratedGround) {
      db.setCondition('OnConsecratedGround', true);
    }
  }
  // Immunity may come from the penalised item itself or a later equipment slot.
  if (!db.flag('NoMoveSpeedPenalty') && !db.flag('NoArmourMovePenalty')) {
    db.addMods(armourMovementPenalties);
  }
  return {
    nonFlaskEquippedForUniques, necromanticAegisMods, flaskEval, charmEval, bodyArmourEquipped,
    bodyArmourHasLifeMod, usingShield, focusLocalEs, shieldLocalArmour,
    shieldLocalEvasion, socketColorTotals, totalSocketFilledCount, bodyArmourFilledRunes,
    filledRunesBySlot,
    socketColorBySlot, influenceCounts, equippedItems, shieldBaseBlock,
    bodyLocalEs, bodyLocalEvasion, bodyLocalArmour, helmetLocalEs,
    helmetLocalArmour, helmetLocalEvasion, glovesLocalArmour, glovesLocalEvasion,
    glovesLocalEs, bootsLocalArmour, bootsLocalEvasion, bootsLocalEs,
    shieldLocalEs, slotAttrReqs, corruptedEquippedCount,
    uniqueGearResult, preUniqueRes, nightgripWardChaosPct,
  };
}

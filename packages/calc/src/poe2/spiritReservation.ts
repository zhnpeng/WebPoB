import { grantsForInstance, reservationEnabled } from '../grantedEffects.js';
import { hasPoe2AdditionalWeaponSet } from './weaponSets.js';
import { resolveBoundPoe2SummonGemId } from './poe2SpectreOffence.js';
import {
  ALL_WEAPON_SETS, getWeaponSetNodeIds, getWeaponSetForSlot, getWeaponSlotsForSet,
  isOffHandWeaponSlot, isSlotActiveForWeaponSet,
  type Build, type GemDefinition, type GemInstance, type SkillGroup,
  type SpiritReservationEntry, type WeaponSetId,
} from '@webpob/core';
import { enduringLegacy, isEnduringLegacy, resolvePoe2LinkedSupportEffects, supportsBanner } from './bannerSupports.js';
import { findGemByName, findSpectreCompanionEntry, getBaseItemStats, getGemById, getPoe2SpectreMonsterData, getTreeForGame } from '@webpob/data';
import { normalizeStatLineToPoe2En } from '@webpob/i18n';
import { ModDB } from '../modDb.js';
import { resolveGemBonuses, parseSocketedGemBonuses } from '../gemBonus.js';
import { injectCompiledGemMods } from '../skillActorRuntime.js';
import { isSkillGroupValidForActiveWeaponSet } from '../skillGroupEligibility.js';
import { discoverGrantedSkills, isTreeOnlyGem, matchesEquippedItemSourceRef } from '../grantedSkills.js';
import { collectCleanItemLines } from '../reservationHelpers.js';
// Skill level tables and alternate quality stats: PoB2 v0.26.0 (3d6df1a6).
import monsterReservations from './poe2MonsterReservations.json';
import reservationLevels from './poe2ReservationLevels.json';
import alternateQuality from './poe2ReservationQuality.json';
import { getPoe2SkillWeaponTypes, matchesPoe2WeaponType } from '../multiPartAndMetaRuntime.js';
import { countPoe2EquipmentAugments } from '../localItem.js';
import {
  canWieldTwoHandedMartialInOneHand,
  getActiveEquippedItems,
  resolveItemWeaponHandedness,
} from '../calcSharedHelpers.js';

const reservationDefaultSets = new WeakMap<Build, WeaponSetId>();
export function setReservationDefaultWeaponSet(build: Build, set: WeaponSetId): void {
  reservationDefaultSets.set(build, set);
}
export function getReservationDefaultWeaponSet(build: Build): WeaponSetId {
  return reservationDefaultSets.get(build) ?? build.activeWeaponSet;
}

function resolvePoe2MonsterReservation(
  skillMinion: string | null | undefined,
  nameSpec?: string | null,
  allowNameSpecFallback = false,
): { spectre?: number; companion?: number; category?: string } | undefined {
  let key = skillMinion?.trim();
  if (!key || /^(?:none|nil)$/i.test(key)) {
    if (!allowNameSpecFallback || !nameSpec?.trim()) return undefined;
    const entry = findSpectreCompanionEntry('poe2', undefined, nameSpec);
    if (!entry) return undefined;
    key = entry.id;
  }
  const official = getPoe2SpectreMonsterData(key);
  if (official) {
    return { spectre: official.sRes, companion: official.cRes, category: official.cat };
  }
  const table = monsterReservations as Record<string, { spectre?: number; companion?: number }>;
  if (Object.hasOwn(table, key)) {
    const entry = findSpectreCompanionEntry('poe2', key);
    return { ...table[key], ...(entry?.monsterCategory ? { category: entry.monsterCategory } : {}) };
  }
  return undefined;
}

function reservationLevel(def: GemDefinition, level: number): { spiritReservationFlat?: number; spiritReservationPercent?: number; reservationMultiplier?: number; minionFreeSpiritCount?: number } {
  const levels = reservationLevels as Record<string, Record<number, { spiritReservationFlat?: number; spiritReservationPercent?: number; reservationMultiplier?: number; minionFreeSpiritCount?: number }>>;
  const id = def.altIds?.find(id => levels[id]);
  const data = id ? levels[id] : undefined;
  if (!data) return {};
  const key = Object.keys(data).map(Number).filter(key => key <= level).sort((a, b) => b - a)[0];
  return key !== undefined ? data[key]! : {};
}

/** Item-granted armies start at their desired free count. Explicit counts always win. */
export function grantedMinionDefault(def: GemDefinition, level: number): number | undefined {
  if (!def.skillTypes?.includes('MultipleReservation')) return undefined;
  const free = reservationLevel(def, level).minionFreeSpiritCount ??
    def.compiledMods?.find(m => m.name === 'MinionFreeSpiritCount')?.value;
  if (typeof free !== 'number' || free <= 0) return undefined;
  const desired = def.skillData?.skill_desired_initial_amount ?? free;
  return Math.min(free, Number(desired));
}

function levelEntry(def: GemDefinition, level: number) {
  if (level === 20) return undefined;
  return def.levelScaling?.[level];
}

function resolvePoe2EquippedWeaponType(weapon: Build['items'][string] | undefined): string {
  if (!weapon) return 'Unarmed';
  const officialType = getBaseItemStats(weapon.baseName, 0, 'poe2')?.itemType;
  let weaponType: string =
    officialType ??
    weapon.weaponStats?.weaponType ??
    (weapon.baseName.includes('Sceptre') ? 'Sceptre' : 'Unarmed');
  if (weaponType === 'Quarterstaff') weaponType = 'Staff';
  if (['Sword', 'Axe', 'Mace'].includes(weaponType)) {
    weaponType = `${weapon.weaponStats?.twoHanded ? 'Two' : 'One'} Hand ${weaponType}`;
  }
  return weaponType;
}

function hasHollowPalm(build: Build, set = build.activeWeaponSet): boolean {
  if (build.equipped[getWeaponSlotsForSet(set).off]) return false;
  const tree = getTreeForGame('poe2', build.tree.treeVersion);
  return [...build.tree.allocatedNodeIds, ...getWeaponSetNodeIds(build.tree, set)]
    .some(id => tree.nodes[id]?.stats.some(line => /Can Attack as though using a Quarterstaff/i.test(line)));
}

function matchesReservationWeapon(build: Build, set: WeaponSetId, requirements: readonly string[]): boolean {
  const slots = getWeaponSlotsForSet(set);
  const main = build.items[build.equipped[slots.main] ?? ''];
  const off = build.items[build.equipped[slots.off] ?? ''];
  const type = resolvePoe2EquippedWeaponType(main);
  if (requirements.includes(type)) return true;
  if ((requirements.includes('Staff') || requirements.includes('Quarterstaff')) &&
      (type === 'Staff' || type === 'Unarmed' && hasHollowPalm(build, set))) return true;
  if (!off) return false;
  const offHandBase = getBaseItemStats(off.baseName, 0, 'poe2');
  return requirements.some(req => /shield|buckler|targe/i.test(req) &&
    matchesPoe2WeaponType(req, { offHandBase, usingShield: Boolean(off.armourStats?.blockChance) }));
}

function selectedWeaponSet(build: Build, group: SkillGroup, gem: GemInstance, def: GemDefinition): WeaponSetId {
  const slotSet = getWeaponSetForSlot(group.slot);
  if (slotSet !== null) return slotSet;
  if (group.weaponSets?.length === 1) return group.weaponSets[0]!;
  const compatible = (set: WeaponSetId) => {
    const item = build.items[build.equipped[getWeaponSlotsForSet(set).main] ?? ''];
    const type = item?.weaponStats?.weaponType;
    if (def.skillTypes?.includes('CrossbowAmmoSkill') && item && [...item.implicits, ...item.explicits].some(line => /Cannot load or fire Ammunition/i.test(line))) return false;
    if (/concoction/i.test(def.id)) return !item;
    if (def.skillTypes?.includes('Spell') && !def.skillTypes.some(t => /^(Shapeshift|Bear|Wolf|Wyvern)$/.test(t)) && type === 'Talisman') return false;
    const req = getPoe2SkillWeaponTypes(def, gem.skillIdAttr);
    if (!req) return true;
    return matchesReservationWeapon(build, set, req);
  };
  const preferred = reservationDefaultSets.get(build) ?? build.activeWeaponSet;
  const thirdSetAllowed = build.activeWeaponSet === 3 || hasPoe2AdditionalWeaponSet(build);
  const availableSets = ALL_WEAPON_SETS.filter(set =>
    (set !== 3 || thirdSetAllowed) &&
    (!group.weaponSets?.length || group.weaponSets.includes(set)),
  );
  if (availableSets.includes(preferred) && compatible(preferred)) return preferred;
  return availableSets.find(compatible) ?? (availableSets.includes(preferred) ? preferred : availableSets[0] ?? preferred);
}

/** Item source groups follow their granting weapon, regardless of saved set checkboxes. */
// Tree grants also mark their primary gem fromItem for support linking.
function isEquipmentGrant(group: SkillGroup, gem: GemInstance) {
  return group.source?.startsWith('Item:') ||
    (gem.fromItem && !/^(?:Ascendancy|Tree|Node):/i.test(group.source ?? ''));
}

export function meetsPoe2SkillWeaponRequirement(
  build: Build,
  group: SkillGroup,
  gem: GemInstance,
  def: GemDefinition,
  weaponSet: WeaponSetId,
  db?: ModDB,
): boolean {
  if (isEquipmentGrant(group, gem)) {
    const sourceId = group.source?.match(/^Item:([^:]+)/)?.[1]?.trim();
    const itemId = group.slot ? build.equipped[group.slot] : undefined;
    // UI-created grants identify their equipped slot; imported PoB XML identifies
    // the item itself (often by a numeric suffix). Both refer to an active item.
    if (!itemId || !build.items[itemId] || !isSlotActiveForWeaponSet(group.slot, weaponSet, 'poe2')) return false;
    if (group.sourceItemId && group.sourceItemId !== itemId) return false;
    if (sourceId && sourceId !== group.slot) {
      if (!matchesEquippedItemSourceRef(build.items, itemId, sourceId)) return false;
    }
    if (isOffHandWeaponSlot(group.slot)) {
      const targetSet = getWeaponSetForSlot(group.slot) ?? weaponSet;
      const mainSlot = getWeaponSlotsForSet(targetSet).main;
      const main = build.items[build.equipped[mainSlot] ?? ''];
      const item = build.items[itemId];
      const mainHandedness = resolveItemWeaponHandedness(main, 'poe2');
      const martialInOneHand = Boolean(
        mainHandedness?.weaponType &&
        ['Axe', 'Mace', 'Sword'].includes(mainHandedness.weaponType) &&
        canWieldTwoHandedMartialInOneHand({ ...build, activeWeaponSet: targetSet }),
      );
      const normalizedCustomLines = (build.config.customMods ?? '')
        .split(/\r?\n/)
        .map(line => normalizeStatLineToPoe2En(line).replace(/\{[^}]*\}/g, '').trim())
        .filter(Boolean);
      const lord = mainHandedness?.weaponType === 'Talisman' &&
        item?.rarity !== 'UNIQUE' && /Sceptre/i.test(item?.baseName ?? '') &&
        Boolean(db?.flag('LordOfTheWilds') || normalizedCustomLines.some(line => /You can equip a non-Unique Sceptre while wielding a Talisman/i.test(line)));
      const instruments = mainHandedness?.weaponType === 'Staff' && /Focus/i.test(item?.baseName ?? '') && (() => {
        if (db?.flag('CanEquipFocusWithStaff')) return true;
        const tree = getTreeForGame('poe2', build.tree.treeVersion);
        const setNodeIds = getWeaponSetNodeIds(build.tree, targetSet);
        const allIds = [...build.tree.allocatedNodeIds, ...setNodeIds];
        if (allIds.some(id => tree.nodes[id]?.name.en.trim().toLowerCase() === 'instruments of power')) return true;
        return normalizedCustomLines.some(line => /You can equip a Focus while wielding a Staff/i.test(line));
      })();
      const arcaneArchery = mainHandedness?.weaponType === 'Bow' &&
        (item?.weaponStats?.weaponType === 'Wand' || /\bwand\b/i.test(item?.baseName ?? '')) &&
        Boolean(db?.flag('ArcaneArchery') || db?.flag('CanEquipWandWithBow') || normalizedCustomLines.some(line => /You can equip a Wand while wielding a Bow/i.test(line)));
      const bowQuiver = mainHandedness?.weaponType === 'Bow' && /\bquiver\b/i.test(item?.baseName ?? '');
      if (mainHandedness?.twoHanded && !martialInOneHand && !lord && !instruments && !arcaneArchery && !bowQuiver) return false;
    }
  }
  const requirements = getPoe2SkillWeaponTypes(def, gem.skillIdAttr);
  return !requirements || matchesReservationWeapon(build, weaponSet, requirements);
}

export function spiritSkillAvailability(build: Build, group: SkillGroup, gem: GemInstance, def: GemDefinition, db?: ModDB, activeTreeGrant = false): SpiritReservationEntry['inactiveReason'] | undefined {
  // Keep the raw selection for share-link fidelity while disabling removed monsters
  // and non-Beast monsters on Companion gems (PoE 2 only allows Beasts to be tamed).
  const isCompanionGem =
    def.skillTypes?.includes('Companion') || def.id === 'poe2_tamebeast' || def.id === 'poe2_summonbeast';
  if (gem.skillMinion?.startsWith('Metadata/Monsters/') &&
    (/spectre/i.test(def.id) || isCompanionGem)) {
    const monster = resolvePoe2MonsterReservation(gem.skillMinion);
    if (!monster) return 'weapon_requirement';
    if (isCompanionGem && monster.category !== undefined && monster.category !== 'Beast') {
      return 'weapon_requirement';
    }
  }
  if (!activeTreeGrant && (/^(?:Ascendancy|Tree|Node):/i.test(group.source ?? '') || (!group.source && isTreeOnlyGem(def))) &&
      !isSkillGroupValidForActiveWeaponSet(build, group, undefined, db)) return 'inactive_weapon_set';
  if (def.skillData?.reservesInAllWeaponSets) return undefined;
  if (!gem.fromItem && !group.source) {
    const granted = build.skills.find(g => g.source?.startsWith('Item:') &&
      g.gems.some(other => other.gemId === gem.gemId && other.level === gem.level));
    const grantedGem = granted?.gems.find(other => other.gemId === gem.gemId);
    if (granted && grantedGem) {
      const reason = spiritSkillAvailability(build, granted, grantedGem, def, db);
      if (reason) return reason;
    }
  }
  if (/^Cast on (Ignite|Freeze|Shock)$/i.test(gem.nameSpec ?? '')) return 'weapon_requirement';
  if (selectedWeaponSet(build, group, gem, def) !== build.activeWeaponSet) return 'inactive_weapon_set';
  const slotSet = getWeaponSetForSlot(group.slot);
  if (slotSet !== null && slotSet !== build.activeWeaponSet) return 'inactive_weapon_set';
  if (group.weaponSets?.length && !group.weaponSets.includes(build.activeWeaponSet)) return 'inactive_weapon_set';
  if (!meetsPoe2SkillWeaponRequirement(build, group, gem, def, build.activeWeaponSet, db)) return 'weapon_requirement';
  return undefined;
}

/** Cadigan's chosen skill is the grant on the selected passive effect, independent of the main skill. */
function chosenWardSkill(build: Build, db: ModDB): string | undefined {
  const source = db.rawMods('SkillHasNoBaseReservation').find(mod => mod.sourceNodeId !== undefined &&
    mod.tags?.some(tag => tag.type === 'Condition' && tag.var === 'ChosenSkill'));
  if (source?.sourceNodeId === undefined) return undefined;
  const grant = discoverGrantedSkills(build).find(g => g.sourceNodeId === source.sourceNodeId);
  return (grant?.gem?.name.en ?? grant?.skillNameRaw)?.toLowerCase();
}

/** PoB2 CalcDefence.doActorLifeManaSpiritReservation, evaluated after the final pool is known. */
export function evaluateSpiritReservations(build: Build, db: ModDB, spirit: number) {
  const chosenSkill = chosenWardSkill(build, db);
  const equipped = getActiveEquippedItems(build).map(({ item }) => item);
  const equippedSkillGrants = new Set<string>();
  for (const item of equipped) {
    for (const line of collectCleanItemLines(item)) {
      const grant = /^Grants Skill:\s*Level \d+ (.+)$/i.exec(normalizeStatLineToPoe2En(line));
      if (grant) equippedSkillGrants.add(grant[1]!.trim().toLowerCase());
    }
  }
  const augments = countPoe2EquipmentAugments(equipped);
  db.setMultiplier('IdolsInEquipment', augments.idols);
  db.setMultiplier('NonIdolAugmentsInEquipment', augments.nonIdols);
  db.setMultiplier('SocketedRune', augments.runes);
  const entries: (SpiritReservationEntry & { exactSpirit?: number; convertedLifePct?: number })[] = [];
  let totalFlat = 0;
  let totalPercent = 0;
  let lifePercent = 0;
  // PoB generates a socket group for each unmounted reservation grant.
  // An existing group (even a disabled one) owns its switches and costs.
  const groups = [...build.skills];
  const defaultWardGrants = new Set<string>();
  const wardNode = db.rawMods('SkillHasNoBaseReservation').find(m => m.sourceNodeId !== undefined)?.sourceNodeId;
  if (build.tree.treeVersion === '1_0' && wardNode !== undefined && !chosenSkill &&
      !build.tree.masteryEffects?.[wardNode] && !build.tree.nodeOverrides?.[wardNode]) {
    // Without a selected variant CalcSetup exposes every grant and none
    // qualifies as ChosenSkill. Feed actual gems through the usual pricing.
    const node = getTreeForGame('poe2', build.tree.treeVersion).nodes[wardNode];
    for (const line of node?.variantEffects?.flatMap(effect => effect.stats) ?? []) {
      const name = /^Grants Skill: (.+)$/i.exec(line)?.[1];
      const def = name && findGemByName('poe2', name);
      if (!def || !def.spiritReservation) continue;
      defaultWardGrants.add(def.id);
      if (groups.some(g => g.gems.some(gem => gem.gemId === def.id))) continue;
      const id = `ward_${wardNode}_${def.id}`;
      groups.push({ id, label: def.name.en, enabled: true, source: `Ascendancy:${node!.name.en}`,
        gems: [{ instanceId: id, gemId: def.id, level: 1, quality: 0, enabled: true }] });
    }
  }
  if (equippedSkillGrants.size && !/^0[._]/.test(build.tree.treeVersion)) {
    for (const grant of discoverGrantedSkills(build)) {
      const { gem, slot, level, sourceTag } = grant;
      // Sceptre implicit auras are free item skills.
      if (!slot || !gem?.spiritReservation || grant.alreadyLinkedGroupId ||
          /\bsceptre$/i.test(build.items[build.equipped[slot] ?? '']?.baseName ?? '') ||
          !equippedSkillGrants.has(gem.name.en.toLowerCase()) ||
          groups.some(g => g.gems.some(instance => instance.gemId === gem.id && instance.level === level))) continue;
      const id = JSON.stringify([sourceTag, gem.id]);
      groups.push({ id, label: grant.skillNameRaw, enabled: true, source: sourceTag, slot, weaponSets: grant.weaponSets,
        gems: [{ instanceId: id, gemId: gem.id, level, quality: 0, enabled: true, fromItem: true,
          noReservation: false, skillIdAttr: grant.skillIdAttr }] });
    }
  }
  for (const group of groups) {
    if (!group.enabled) continue;
    const item = group.slot ? build.items[build.equipped[group.slot] ?? ''] : undefined;
    const rules = item ? parseSocketedGemBonuses([...item.implicits, ...item.explicits]) : [];
    const legacy = enduringLegacy(group, db, rules);
    const primaryLegacyGem = legacy
      ? group.gems.find((g) => {
          if (!g.enabled) return false;
          const d = getGemById('poe2', g.gemId);
          return Boolean(d && isEnduringLegacy(d));
        })
      : undefined;
    const supports = group.gems.flatMap(instance => {
      const gem = instance.enabled && getGemById('poe2', instance.gemId);
      return gem && gem.category === 'support' ? [{ gem, instance }] : [];
    });
    for (const gem of group.gems) {
      if (!gem.enabled) continue;
      const effectiveGemId = resolveBoundPoe2SummonGemId(gem) ?? gem.gemId;
      const def = getGemById('poe2', effectiveGemId) ?? getGemById('poe2', gem.gemId);
      if (!def || def.category !== 'active' || !reservationEnabled(def, gem)) continue;
      if (legacy && supportsBanner(def)) continue;
      if (primaryLegacyGem && isEnduringLegacy(def) && gem !== primaryLegacyGem) continue;
      const types = new Set(def.skillTypes ?? []);
      // The gem catalog encodes Remnant skills as GeneratesRemnants and a remnant tag.
      if (types.has('GeneratesRemnants') || def.tags.includes('remnant')) types.add('Remnant');
      const totem = types.has('SummonsTotem') && (db.flag('AncestralBond') || db.sum('BASE', 'TotemSpiritReservation') > 0);
      const isCompanionGem = types.has('Companion') || def.id === 'poe2_tamebeast' || def.id === 'poe2_summonbeast';
      const isSpectreGem = def.id === 'poe2_summonspectre' || def.id === 'poe2_bindspectre' || /spectre/i.test(def.id);
      const monster = resolvePoe2MonsterReservation(
        gem.skillMinion,
        gem.nameSpec,
        isCompanionGem || isSpectreGem,
      );
      const isNonBeastCompanion = Boolean(
        isCompanionGem && monster && monster.category !== undefined && monster.category !== 'Beast',
      );
      const companion =
        isCompanionGem && !isNonBeastCompanion && Boolean(monster?.companion && monster.companion > 0);
      const spectre = isSpectreGem && Boolean(monster?.spectre && monster.spectre > 0);
      const relevant = types.has('HasReservation') || types.has('Persistent') || types.has('Aura') || types.has('Herald') ||
        types.has('Companion') || isCompanionGem || companion || spectre || totem || (def.spiritReservation ?? 0) > 0;
      if (!relevant) continue;
      const skillDb = db.clone();
      skillDb.setEvalContext({ ...db.getEvalContext(), skillTypes: Object.fromEntries([...types].map(type => [type, true])) });
      if (chosenSkill) skillDb.setCondition('ChosenSkill', def.name.en.toLowerCase() === chosenSkill);
      const bonus = resolveGemBonuses(def, db, rules);
      const compatible = resolvePoe2LinkedSupportEffects(def, gem, group, supports, db, rules);
      let levelBonus = bonus.levelBonus;
      let quality = Math.max(0, gem.quality + bonus.qualityBonus);
      for (const support of compatible) {
        levelBonus += support.levelBonus;
        quality += support.qualityBonus;
      }
      const level = Math.min(40, Math.max(1, gem.level + levelBonus));
      const levelData = levelEntry(def, level);
      const skillData = { ...def.skillData, ...levelData?.skillData };
      const reservationMods = (mods: typeof def.compiledMods) => (mods ?? []).filter(m =>
        /^(?:SpiritReserved|Reserved|SpiritReservationEfficiency|ReservationEfficiency|ReservationMultiplier|ExtraSpirit|MinionFreeSpiritCount|LifeReservePercentPerSpirit)$/.test(m.name));
      const inject = (mods: typeof def.compiledMods) => injectCompiledGemMods(skillDb, new ModDB(), new ModDB(), reservationMods(mods), 'Spirit Reservation', { game: 'poe2' });
      const baseMods = levelData?.compiledMods ?? def.compiledMods;
      inject(baseMods?.filter(m => m.name !== 'MinionFreeSpiritCount'));
      let supportSpirit = 0;
      let supportMultiplier = 1;
      for (const { gem: supportDef, instance: support, level: supLevel, quality: supQuality } of compatible) {
        const supData = levelEntry(supportDef, supLevel);
        supportSpirit += support.spiritReservationOverride ?? supportDef.spiritReservation ?? 0;
        supportMultiplier *= 1 + (reservationLevel(supportDef, supLevel).reservationMultiplier ?? 0) / 100;
        inject(supData?.compiledMods ?? supportDef.compiledMods);
        inject(supportDef.qualityCompiledMods?.map(m => typeof m.value === 'number' ? { ...m, value: Math.trunc(m.value * supQuality + 1e-9) } : m));
      }
      inject(def.qualityCompiledMods?.map(m => typeof m.value === 'number' ? { ...m, value: Math.trunc(m.value * quality + 1e-9) } : m));
      const reservationData = reservationLevel(def, level);
      // Level tables and compiled modifiers describe the same free minions.
      if (reservationData.minionFreeSpiritCount === undefined) inject(baseMods?.filter(m => m.name === 'MinionFreeSpiritCount'));
      const fromItem = isEquipmentGrant(group, gem);
      const defaultCount = fromItem || skillData.requiresItemSource
        ? grantedMinionDefault(def, level) : undefined;
      // Older imports omitted both item-source fields for some grants.
      const inferredFreeGrant = !gem.fromItem && !group.slot && !group.source && !isEnduringLegacy(def) &&
        equippedSkillGrants.has(def.name.en.trim().toLowerCase()) && grantedMinionDefault(def, level) === undefined;
      const chosenNoBaseReservation = skillDb.flag('SkillHasNoBaseReservation');
      const freeBase = chosenNoBaseReservation || gem.noReservation === true || gem.spiritReservationOverride === 0 ||
        gem.noReservation === undefined && defaultCount === undefined && (fromItem || inferredFreeGrant);
      let baseFlat = freeBase ? 0 : (gem.spiritReservationOverride ?? Number(reservationData.spiritReservationFlat ?? skillData.spiritReservationFlat ?? def.spiritReservation ?? 0));
      let basePercent = freeBase ? 0 : Number(skillData.spiritReservationPercent ?? 0);
      if (companion && !freeBase) { baseFlat = 0; basePercent = monster!.companion!; }
      if (spectre && !freeBase) baseFlat = monster!.spectre!;
      if (totem && !chosenNoBaseReservation) baseFlat = db.sum('BASE', 'TotemSpiritReservation');
      // A zero-cost aura can inherit the generic 30 Spirit default from older catalogs.
      if (def.id === 'poe2_ezomytestandard') baseFlat = 0;
      if (isEnduringLegacy(def) && !chosenNoBaseReservation) {
        const banners = group.gems.filter(other => {
          const banner = other.enabled && getGemById('poe2', other.gemId);
          return banner && supportsBanner(banner);
        });
        baseFlat = Number(skillData.enduringLegacyReservationFlatSpirit ?? 60) * banners.length;
      }
      if (types.has('IsBlasphemy') && def.id !== 'poe2_ezomytestandard' && !chosenNoBaseReservation) {
        baseFlat = 60 * group.gems.filter(g => g.enabled && getGemById('poe2', g.gemId)?.category === 'active' && getGemById('poe2', g.gemId)?.tags.includes('curse') &&
          !getGemById('poe2', g.gemId)?.tags.includes('mark')).length;
      }
      baseFlat += supportSpirit + skillDb.sum('BASE', 'ExtraSpirit');
      const count = types.has('MultipleReservation') || spectre || totem ? Math.max(0, gem.count ?? defaultCount ?? 1) : 1;
      const freeCount = skillDb.sum('BASE', 'MinionFreeSpiritCount') + (reservationData.minionFreeSpiritCount ?? 0);
      const multiplier = Math.floor(supportMultiplier * (1 + (reservationData.reservationMultiplier ?? 0) / 100) * skillDb.more('ReservationMultiplier') * 10000 + 1e-8) / 10000;
      const flags = def.modFlags ?? 0;
      const keywords = def.keywordFlags ?? 0;
      const efficiencyNames = ['SpiritReservationEfficiency', 'ReservationEfficiency',
        types.has('Minion') ? 'MinionReservationEfficiency' : 'NonMinionReservationEfficiency',
        types.has('Companion') ? 'CompanionReservationEfficiency' : 'nonCompanionReservationEfficiency',
        ...(types.has('Herald') ? ['HeraldReservationEfficiency'] : []),
        ...(types.has('Aura') ? ['AuraReservationEfficiency'] : [])];
      if (types.has('Meta')) efficiencyNames.push('MetaReservationEfficiency');
      const inc = skillDb.sum('INC', ['SpiritReserved', 'Reserved', ...(types.has('Minion') ? ['MinionManaReserved'] : []),
        ...(types.has('Herald') ? ['HeraldManaReserved'] : [])], flags, keywords);
      const more = skillDb.more(['SpiritReserved', 'Reserved'], flags, keywords);
      const altQualityId = def.altIds?.find(id => id in alternateQuality);
      const altEfficiency = db.flag('GemlingQuality') && altQualityId
        ? Math.trunc(quality * (alternateQuality as Record<string, number>)[altQualityId]!) : 0;
      const efficiency = Math.max(-100, skillDb.sum('INC', efficiencyNames, flags, keywords) +
        skillDb.sum('INC', 'ManaReservationEfficiency', flags, keywords) + altEfficiency);
      const efficiencyMore = skillDb.more(efficiencyNames, flags, keywords);
      const factor = multiplier * (1 + inc / 100) * more / (1 + efficiency / 100) / efficiencyMore;
      const unitFlat = baseFlat > 0 && inc > -100 && more > 0 ? Math.max(0, Math.round(baseFlat * factor)) : 0;
      const reservedPercent = basePercent > 0 ? Math.max(0, Math.round(basePercent * factor * 100) / 100) : 0;
      // The activated buff can have stricter weapon requirements than the
      // reservation itself. Only consult the charging effect's aliases here.
      const grants = grantsForInstance(def, gem);
      const owner = grants.find(g => g.reservationRef === g.effectId);
      // The active passive mod has already established ownership for these
      // unselected variants. The regular grant lookup only sees explicit choices.
      const activeTreeGrant = defaultWardGrants.has(def.id);
      let inactiveReason = owner && grants.length > 1
        ? spiritSkillAvailability(build, group, { ...gem, skillIdAttr: owner.effectId },
          { ...def, altIds: [owner.effectId] }, db, activeTreeGrant)
        : spiritSkillAvailability(build, group, gem, def, db, activeTreeGrant);
      if (isSpectreGem && !monster) inactiveReason ??= 'weapon_requirement';
      if (isNonBeastCompanion) inactiveReason ??= 'weapon_requirement';
      const activeInWeaponSet = !inactiveReason;
      let convertedLifePct = 0;
      const spiritToLife = skillDb.sum('BASE', 'LifeReservePercentPerSpirit');
      if (!inactiveReason && spiritToLife > 0) {
        inactiveReason = 'converted_to_life';
        // Conversion changes the resource, but retains skill-type efficiency
        // (e.g. Efficient Inscriptions on a Blasphemy meta gem).
        const lifeEfficiency = efficiencyNames.map(name => name === 'SpiritReservationEfficiency' ? 'LifeReservationEfficiency' : name);
        const eff = Math.max(-100, skillDb.sum('INC', lifeEfficiency, flags, keywords) + altEfficiency);
        convertedLifePct = Math.round((baseFlat + basePercent) * spiritToLife * multiplier *
          (1 + skillDb.sum('INC', ['LifeReserved', 'Reserved'], flags) / 100) * skillDb.more(['LifeReserved', 'Reserved'], flags) /
          (1 + eff / 100) / skillDb.more(lifeEfficiency, flags, keywords) * 100) / 100;
      }
      lifePercent += convertedLifePct;
      if (!inactiveReason && (multiplier === 0 || freeBase && baseFlat === 0 && basePercent === 0 || count <= freeCount)) inactiveReason = 'no_reservation';
      if (!inactiveReason && def.skillTypes !== undefined && !types.has('HasReservation') && !totem && !companion && !spectre) inactiveReason = 'no_reservation';
      const reserved = inactiveReason ? 0 : unitFlat * Math.max(0, count - freeCount) + Math.ceil(spirit * reservedPercent / 100);
      if (!inactiveReason) { totalFlat += unitFlat * Math.max(0, count - freeCount); totalPercent += reservedPercent; }
      const genericName = (name: string) => name.replace(/\s*[:：]?\s*\{0\}/g, '').trim();
      const skillName = { en: genericName(gem.nameSpec ?? def.name.en), zh: genericName(def.name.zh),
        ...(def.name.zhTw ? { zhTw: genericName(def.name.zhTw) } : {}) };
      entries.push({ groupId: group.id, instanceId: gem.instanceId, gemId: gem.gemId, skillName,
        ...(convertedLifePct ? { convertedLifePct } : {}),
        ...(!inactiveReason && reservedPercent ? {
          exactSpirit: unitFlat * Math.max(0, count - freeCount) + spirit * reservedPercent / 100,
        } : {}),
        enabled: true, activeInWeaponSet, baseFlat, ...(basePercent ? { basePercent } : {}), count,
        ...(freeCount ? { freeCount } : {}), reserved, ...(inactiveReason ? { inactiveReason } : {}) });
    }
  }
  const total = totalFlat + Math.ceil(spirit * totalPercent / 100);
  // Only the top-level Reserved output clamps to the pool; each skill keeps
  // its full effective cost even when the build over-reserves Spirit.
  return { entries, total, lifePercent };
}

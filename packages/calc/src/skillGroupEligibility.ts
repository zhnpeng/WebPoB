import {
  getAllWeaponSetNodeIds,
  getWeaponSetForSlot,
  getWeaponSlotsForSet,
  hasPoe2ExtraRingSlotUnlock,
  isOffHandWeaponSlot,
  isPoe2SquireGem,
  isProsperoCoinSlot,
  isSlotActiveForWeaponSet,
  POE2_EXTRA_RING_SLOT,
  type Build,
  type EquipmentSlotId,
  type GameId,
  type GemDefinition,
  type GemInstance,
  type PassiveNode,
  type SkillGroup,
} from '@webpob/core';
import { getAscendancyStartNodeId, getGemById, getTreeForGame } from '@webpob/data';
import {
  allowsTwoHandedOffHand,
  canWieldTwoHandedMartialInOneHand,
  canWieldWeaponInOneHand,
  hasCantUseBodyArmour,
  hasCantUseHelmet,
  resolveItemWeaponHandedness,
} from './calcSharedHelpers.js';
import { discoverGrantedSkills, hasAllocatedTreeSource, isTreeOnlyGem, manualTreeAlias, matchesEquippedItemSourceRef, type GrantedSkillCandidate } from './grantedSkills.js';
import type { ModDB } from './modDb.js';
import { isPoe2MetaGemDefinition } from './multiPartAndMetaRuntime.js';
import { isPoe2SpectreOrCompanionGemId } from './poe2/poe2SpectreOffence.js';
import { hasPoe2ProsperosCoins } from './poe2/prosperosCoins.js';
import { hasPoe2AdditionalWeaponSet } from './poe2/weaponSets.js';

const NON_ALLY_SKILL_TYPES = new Set([
  'Offering',
  'Mark',
  'AppliesMark',
  'AppliesCurse',
  'CommandsMinions',
]);

const NON_ALLY_GEM_IDS = new Set([
  'poe1_penancemark',
  'poe1_fleshoffering',
  'poe1_boneoffering',
  'poe1_spiritoffering',
  'poe1_bloodoffering',
  'poe1_convocation',
  'poe1_desecrate',
  'poe1_signalprey',
  'poe1_darkpact',
  'poe1_deathwish',
  'poe1_bonearmour',
  'poe1_bodyswapaltx',
  'poe1_affliction',
  'poe1_mistyreflection',
  'poe1_unearth',
  'poe2_wolfpounce',
  'poe2_boneoffering',
  'poe2_painoffering',
  'poe2_souloffering',
  'poe2_castonminiondeath',
  'poe2_grimfeast',
  'poe2_sacrifice',
  'poe2_darkpact',
  'poe2_abyssalpact',
  'poe2_eternalmarch',
  'poe2_covenantofghorr',
  'poe2_hisgravecommand',
  'poe2_dominate',
]);

export const POE1_SPECTRE_GEM_IDS = new Set(['poe1_raisespectre', 'poe1_raisespectrealtx']);

/**
 * Classifies whether an active gem definition creates or maintains an ally entity
 * (minion, companion/beast, spectre, golem, swarm, relic, herald minion, item/ascendancy pet),
 * excluding non-summon utility/offering/mark/command skills.
 */
export function isAllySummonGem(
  game: GameId,
  def: GemDefinition | undefined,
  gemInst?: Pick<GemInstance, 'gemId' | 'skillMinion' | 'nameSpec'>,
): boolean {
  if (!def || def.category !== 'active') return false;
  const idLower = def.id.toLowerCase();
  if (NON_ALLY_GEM_IDS.has(idLower)) return false;
  const skillTypes = def.skillTypes ?? [];
  if (skillTypes.some((t) => NON_ALLY_SKILL_TYPES.has(t))) return false;
  if (def.tags.some((t) => /^(?:mark|offering)$/i.test(t))) return false;
  if (/\boffering\b/i.test(def.name.en)) return false;

  if (game === 'poe2' && gemInst && isPoe2SquireGem(gemInst)) return true;
  if (game === 'poe1' && POE1_SPECTRE_GEM_IDS.has(idLower)) return true;
  if (game === 'poe2' && (isPoe2SpectreOrCompanionGemId(idLower) || isPoe2SpectreOrCompanionGemId(gemInst?.gemId))) {
    return true;
  }
  if (
    skillTypes.includes('CreatesMinion') ||
    skillTypes.includes('CreatesCompanion') ||
    skillTypes.includes('CreatesSentinelMinion')
  ) {
    return true;
  }
  if (
    def.minionBase &&
    (skillTypes.includes('Minion') ||
      skillTypes.includes('Companion') ||
      def.tags.some((t) => /^(?:minion|companion)$/i.test(t)))
  ) {
    return true;
  }
  return false;
}

/**
 * Verifies that an equipped slot is genuinely active on `build.activeWeaponSet`:
 * respects weapon-set swap, disabled Body Armour/Helmet slots, active Flask/Charm toggles,
 * unlocked extra PoE 2 slots, and 2H main-hand displacement of incompatible off-hand items.
 */
export function isEquippedSlotValidForActiveSet(
  build: Build,
  slot: EquipmentSlotId | undefined,
  allocatedNodes?: readonly PassiveNode[],
  db?: ModDB,
): boolean {
  if (!slot) return true;
  if (!isSlotActiveForWeaponSet(slot, build.activeWeaponSet, build.game)) return false;
  if (build.game === 'poe2') {
    const slotSet = getWeaponSetForSlot(slot);
    if (slotSet === 3 && build.activeWeaponSet !== 3 && !hasPoe2AdditionalWeaponSet(build)) {
      return false;
    }
    if (isProsperoCoinSlot(slot) && !hasPoe2ProsperosCoins(build)) return false;
    if (slot === POE2_EXTRA_RING_SLOT && !hasPoe2ExtraRingSlotUnlock(build)) return false;
  }
  if ((slot.startsWith('Flask ') || slot.startsWith('Charm ')) && !build.activeFlaskSlots?.[slot]) {
    return false;
  }
  if (slot === 'Body Armour' && hasCantUseBodyArmour(build)) return false;
  if (slot === 'Helmet' && hasCantUseHelmet(build, allocatedNodes, db)) return false;
  if (isOffHandWeaponSlot(slot)) {
    const targetSet =
      build.game === 'poe2' ? (getWeaponSetForSlot(slot) ?? build.activeWeaponSet) : 1;
    const mainSlot = getWeaponSlotsForSet(targetSet).main;
    const mainItem = build.items[build.equipped[mainSlot] ?? ''];
    const offItem = build.items[build.equipped[slot] ?? ''];
    const mainHandedness = resolveItemWeaponHandedness(mainItem, build.game);
    if (mainHandedness?.twoHanded) {
      const can2HIn1H = canWieldTwoHandedMartialInOneHand(
        { ...build, activeWeaponSet: targetSet },
        allocatedNodes,
      );
      const mainFitsOneHand = canWieldWeaponInOneHand(mainHandedness, can2HIn1H);
      if (!mainFitsOneHand) {
        if (!offItem) return false;
        const nodes =
          allocatedNodes ??
          (() => {
            const tree = getTreeForGame(build.game, build.tree.treeVersion);
            return build.tree.allocatedNodeIds
              .map((id) => tree.nodes[id])
              .filter((n): n is PassiveNode => Boolean(n));
          })();
        if (!allowsTwoHandedOffHand(build, mainHandedness, offItem, nodes, db)) {
          return false;
        }
      }
    }
  }
  return true;
}

export function activeSkillGrants(build: Build, nodes?: readonly PassiveNode[], db?: ModDB) {
  return discoverGrantedSkills(build).filter(grant =>
    (!grant.weaponSets || grant.weaponSets.includes(build.activeWeaponSet)) &&
    isEquippedSlotValidForActiveSet(build, grant.slot, nodes, db));
}

const TREE_SOURCE = /^(?:Ascendancy|Tree|Node):/i;
const ITEM_SOURCE = /^Item:/i;

// A detached preview is only meaningful for incomplete imports. Once the
// ascendancy is rooted, removing its granting node must suspend the alias.
function requiresTreeSource(build: Build, gem: GemDefinition): boolean {
  const tree = getTreeForGame(build.game, build.tree.treeVersion);
  const root = getAscendancyStartNodeId(tree, build.ascendancyId);
  return (root !== undefined && (build.tree.allocatedNodeIds.includes(root) || getAllWeaponSetNodeIds(build.tree).includes(root))) ||
    hasAllocatedTreeSource(build, gem);
}

export function manualTreeGem(group: SkillGroup) {
  if (group.source?.trim() || group.slot || group.sourceItemId) return;
  return group.gems.find(gem => !gem.fromItem && isTreeOnlyGem(getGemById('poe2', gem.gemId)));
}

export function isTreeSkillGroup(group: SkillGroup): boolean {
  return TREE_SOURCE.test(group.source ?? '') || Boolean(manualTreeGem(group));
}

export function findGrantedMetaGem(group: SkillGroup): GemInstance | undefined {
  return group.gems.find(gem => gem.enabled && gem.fromItem &&
    isPoe2MetaGemDefinition(getGemById('poe2', gem.gemId)));
}

// Older imports can mark a socketable companion or mark as fromItem
// without retaining an owner. Explicit sources always require a live grant.
function detachedCompanionOrMark(group: SkillGroup, gem: GemInstance) {
  if (group.source?.trim() || group.slot || group.sourceItemId || !gem.fromItem || !gem.gemId.startsWith('poe2_')) return false;
  const def = getGemById('poe2', gem.gemId);
  return def && !def.skillData?.fromItem && !isTreeOnlyGem(def) &&
    (def.skillTypes?.includes('CreatesCompanion') || def.tags.includes('mark'));
}

export function needsActiveGrant(group: SkillGroup, gem: GemInstance): boolean {
  if (detachedCompanionOrMark(group, gem)) return false;
  return Boolean(gem.fromItem || (
    (TREE_SOURCE.test(group.source ?? '') || ITEM_SOURCE.test(group.source ?? '')) &&
    !findGrantedMetaGem(group)
  ));
}

export function findActiveGrant(
  build: Build,
  group: SkillGroup,
  gem: GemInstance,
  grants: readonly GrantedSkillCandidate[],
): GrantedSkillCandidate | undefined {
  const source = group.source?.trim() ?? '';
  const tree = TREE_SOURCE.test(source);
  const sourceId = source.match(/^Item:([^:]+)/i)?.[1]?.trim();
  return grants.find(grant => {
    if (grant.gem?.id !== gem.gemId && !(gem.skillIdAttr &&
      (grant.skillIdAttr === gem.skillIdAttr || grant.gem?.grantedEffectId === gem.skillIdAttr))) return false;
    if (!source && !group.slot && !group.sourceItemId && !gem.fromItem && isTreeOnlyGem(grant.gem)) {
      return manualTreeAlias(build, grant, grants)?.id === group.id;
    }
    if (tree) {
      // discoverGrantedSkills also canonicalizes numeric and legacy node IDs.
      return grant.sourceKind !== 'item' && (grant.alreadyLinkedGroupId === group.id ||
        grant.sourceTag.toLowerCase() === source.toLowerCase());
    }
    if (grant.sourceKind !== 'item' || !grant.slot || (group.slot && grant.slot !== group.slot)) return false;
    const itemId = build.equipped[grant.slot];
    if (group.sourceItemId && group.sourceItemId !== itemId) return false;
    if (sourceId && sourceId !== grant.slot) {
      return matchesEquippedItemSourceRef(build.items, itemId, sourceId);
    }
    return true;
  });
}

/** Shared by the Allies workspace, mounted summons and Full DPS. */
export function isSkillGroupValidForActiveWeaponSet(
  build: Build,
  group: SkillGroup,
  allocatedNodes?: readonly PassiveNode[],
  db?: ModDB,
  grants?: readonly GrantedSkillCandidate[],
): boolean {
  if (!group.enabled || !isEquippedSlotValidForActiveSet(build, group.slot, allocatedNodes, db)) return false;
  if (build.game === 'poe2' && group.weaponSets?.length && !group.weaponSets.includes(build.activeWeaponSet)) {
    return false;
  }
  const detached = build.game === 'poe2' && group.gems.find(gem => gem.enabled && detachedCompanionOrMark(group, gem));
  if (detached) {
    const owners = discoverGrantedSkills(build, { includeInactive: true }).filter(grant => grant.gem?.id === detached.gemId);
    if (!owners.length) return true;
    if (owners.length > 1 || owners[0]!.alreadyLinkedGroupId) return false;
  }
  const metaGem = build.game === 'poe2' ? findGrantedMetaGem(group) : undefined;
  if (metaGem) {
    return Boolean(findActiveGrant(build, group, metaGem, grants ?? activeSkillGrants(build, allocatedNodes, db)));
  }
  if (build.game === 'poe2') {
    const alias = manualTreeGem(group);
    if (alias && requiresTreeSource(build, getGemById('poe2', alias.gemId)!)) {
      return alias.enabled && Boolean(findActiveGrant(build, group, alias, grants ?? activeSkillGrants(build, allocatedNodes, db)));
    }
  }
  const sourced = ITEM_SOURCE.test(group.source ?? '') || TREE_SOURCE.test(group.source ?? '');
  if (!sourced && !group.gems.some(gem => gem.fromItem)) return true;
  const actives = group.gems.filter(gem => gem.enabled && getGemById(build.game, gem.gemId)?.category !== 'support');
  if (!sourced && !actives.every(gem => gem.fromItem)) return true;
  const active = grants ?? activeSkillGrants(build, allocatedNodes, db);
  return actives.some(gem => findActiveGrant(build, group, gem, active));
}

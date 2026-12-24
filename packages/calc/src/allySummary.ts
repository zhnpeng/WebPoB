/**
 * Active ally detection, smart auto-default `Ally in your Presence` (`NearbyAlly`),
 * and per-ally offence/defence summary computation (`CalcOutput.allies` / `CalcOutput.allyPresence`).
 */
import {
  DAMAGE_TYPES,
  getWeaponSetForSlot,
  getWeaponSlotsForSet,
  hasPoe2ExtraRingSlotUnlock,
  isOffHandWeaponSlot,
  isPoe2SquireGem,
  isProsperoCoinSlot,
  isSlotActiveForWeaponSet,
  POE2_EXTRA_RING_SLOT,
  type Build,
  type CalcAllyKind,
  type CalcAllyPresenceState,
  type CalcAllySummary,
  type CalcOffenceOutput,
  type DamageRange,
  type DamageType,
  type EquipmentSlotId,
  type GameId,
  type GemDefinition,
  type GemInstance,
  type Item,
  type LocalizedText,
  type PassiveNode,
  type SkillGroup,
} from '@webpob/core';
import {
  findSpectreCompanionEntry,
  getGemById,
  getPoe1MinionProfile,
  getPoe1SpectreProfile,
  getPoe2SpectreMonsterData,
  getTreeForGame,
  POE1_MINION_PROFILES,
  type SpectreCompanionEntry,
} from '@webpob/data';
import { clamp, round2 } from './actorRuntimeTypes.js';
import type { CalcDefenceResult } from './calcDefence.js';
import { computeGroupOffence, getMainSkillMinionBreakdownMeta } from './calcOffence.js';
import type { CalcSetupResult } from './calcSetup.js';
import {
  allowsTwoHandedOffHand,
  canWieldTwoHandedMartialInOneHand,
  canWieldWeaponInOneHand,
  getActiveEquippedItems,
  hasCantUseBodyArmour,
  hasCantUseHelmet,
  resolveItemWeaponHandedness,
} from './calcSharedHelpers.js';
import { buildOffenceBaseBuses } from './fullDpsAggregator.js';
import { discoverGrantedSkills, type GrantedSkillCandidate } from './grantedSkills.js';
import type { ModDB } from './modDb.js';
import {
  collectSquireSupportsForMainHand,
  POE1_MONSTER_ALLY_LIFE_TABLE,
} from './multiPartAndMetaRuntime.js';
import { hasPoe2ProsperosCoins } from './poe2/prosperosCoins.js';
import {
  isPoe2CompanionGemId,
  isPoe2DisallowedNonBeastCompanion,
  isPoe2SpectreGemId,
  isPoe2SpectreOrCompanionGemId,
  resolveBoundPoe2SummonGemId,
  resolvePoe2MinionProfile,
} from './poe2/poe2SpectreOffence.js';
import { enumerateGroupActiveSkills } from './poe2/poe2SupportGrantedSkills.js';
import { POE2_ALLY_LIFE_BY_GEM_LEVEL } from './poe2/poe2Sync2779Mechanics.js';
import { grantedMinionDefault } from './poe2/spiritReservation.js';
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

const POE1_SPECTRE_GEM_IDS = new Set(['poe1_raisespectre', 'poe1_raisespectrealtx']);

const POE1_DEFAULT_LIFE_MULT_BY_GEM: Readonly<Record<string, number>> = {
  poe1_raisezombie: 2.75,
  poe1_raisezombiealtx: 2.75,
  poe1_raisezombiealty: 2.75,
  poe1_summonskeletons: 1.05,
  poe1_summonskeletonsaltx: 1.05,
  poe1_summonskeletonsalty: 1.05,
  poe1_vaalsummonskeletons: 1.05,
  poe1_summonragingspirit: 1.0,
  poe1_summonragingspiritaltx: 1.0,
  poe1_summonreaper: 4.5,
  poe1_summonreaperaltx: 4.5,
  poe1_summonreaperalty: 4.5,
  poe1_animateguardian: 5.0,
  poe1_animateguardianaltx: 5.0,
  poe1_heraldofpurity: 2.5,
  poe1_absolution: 2.5,
  poe1_absolutionaltx: 2.5,
  poe1_dominatingblow: 2.5,
  poe1_dominatingblowaltx: 2.5,
  poe1_summoncarriongolem: POE1_MINION_PROFILES.SummonedCarrionGolem?.lifeMult ?? 5.82,
  poe1_summonchaosgolem: POE1_MINION_PROFILES.SummonedChaosGolem?.lifeMult ?? 6.9,
  poe1_summonflamegolem: POE1_MINION_PROFILES.SummonedFlameGolem?.lifeMult ?? 5.82,
  poe1_summonicegolem: POE1_MINION_PROFILES.SummonedIceGolem?.lifeMult ?? 5.82,
  poe1_summonlightninggolem: POE1_MINION_PROFILES.SummonedLightningGolem?.lifeMult ?? 5.82,
  poe1_summonstonegolem: POE1_MINION_PROFILES.SummonedStoneGolem?.lifeMult ?? 7.25,
  poe1_summonholyrelic: POE1_MINION_PROFILES.HolyLivingRelic?.lifeMult ?? 6.0,
  poe1_summonholyrelicaltx: POE1_MINION_PROFILES.HolyLivingRelic?.lifeMult ?? 6.0,
  poe1_heraldofagony: POE1_MINION_PROFILES.HeraldOfAgonySpiderPlated?.lifeMult ?? 1.5,
};

const POE2_DEFAULT_LIFE_MULT_BY_GEM: Readonly<Record<string, number>> = {
  poe2_skeletalwarrior: 1.25,
  poe2_skeletalbrute: 2.5,
  poe2_skeletalreaver: 1.35,
  poe2_skeletalarsonist: 1.1,
  poe2_skeletalsniper: 1.0,
  poe2_skeletalfrostmage: 1.1,
  poe2_skeletalstormmage: 1.1,
  poe2_skeletalcleric: 1.25,
  poe2_raisezombie: 1.8,
  poe2_ascendancysummoninfernalhound: 2.4,
  poe2_rhoamount: 2.5,
  poe2_wolfpack: 1.4,
  poe2_hyenacackle: 1.2,
  poe2_ragingspirits: 0.7,
  poe2_ravenousswarm: 1.0,
  poe2_unearth: 1.0,
};

const POE1_ALLY_MONSTER_LEVEL_BY_GEM_LEVEL: readonly number[] = [
  1, 4, 7, 11, 15, 19, 24, 28, 32, 36,
  40, 44, 48, 52, 56, 60, 63, 66, 68, 70,
  72, 74, 76, 78, 80, 82, 84, 86, 88, 90,
  91, 92, 93, 94, 95, 96, 97, 98, 99, 100,
];

function finiteOrZero(value: unknown): number {
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
}

function localizedItemName(item: Item | undefined): LocalizedText | undefined {
  if (!item) return undefined;
  const en = (item.name || item.baseName || '').trim();
  if (!en) return undefined;
  const zh = (item.nameZh || item.baseNameZh || en).trim();
  const zhTw = (item.nameZhTw || item.baseNameZhTw || '').trim();
  return {
    en,
    zh,
    ...(zhTw ? { zhTw } : {}),
  };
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

function isCompanionAllyGem(
  game: GameId,
  def: GemDefinition,
  gemInst?: Pick<GemInstance, 'gemId' | 'skillMinion' | 'nameSpec'>,
): boolean {
  if (game === 'poe2') {
    if (gemInst && isPoe2SquireGem(gemInst)) return true;
    if (isPoe2CompanionGemId(def.id) || isPoe2CompanionGemId(gemInst?.gemId)) return true;
    if (def.skillTypes?.includes('CreatesCompanion') || def.skillTypes?.includes('Companion')) {
      return true;
    }
    if (def.tags.includes('companion') || def.id === 'poe2_rhoamount') return true;
    return false;
  }
  const lower = def.name.en.toLowerCase();
  return (
    lower.includes('companion') ||
    lower.includes('tame beast') ||
    lower.includes('rhoa mount') ||
    def.tags.some((t) => t.toLowerCase() === 'companion') ||
    (def.skillTypes ?? []).some((t) => t.toLowerCase() === 'companion')
  );
}

function isSpectreAllyGem(game: GameId, def: GemDefinition, rawGemId?: string): boolean {
  if (game === 'poe1') {
    return POE1_SPECTRE_GEM_IDS.has(def.id.toLowerCase());
  }
  return isPoe2SpectreGemId(def.id) || isPoe2SpectreGemId(rawGemId);
}

function isPoe2SpectreOrCompanionConfigured(
  gem: Pick<GemInstance, 'gemId' | 'skillMinion' | 'nameSpec'>,
  def: GemDefinition,
): boolean {
  if (!isPoe2SpectreOrCompanionGemId(gem.gemId) && !isPoe2SpectreOrCompanionGemId(def.id)) {
    return true;
  }
  const rawId = gem.skillMinion?.trim();
  const hasExplicitId = Boolean(rawId && !/^(?:none|nil)$/i.test(rawId));
  if (!hasExplicitId) {
    const byName = gem.nameSpec?.trim()
      ? findSpectreCompanionEntry('poe2', undefined, gem.nameSpec)
      : undefined;
    if (!byName) return false;
  }
  if (isPoe2DisallowedNonBeastCompanion(gem)) return false;
  return Boolean(resolvePoe2MinionProfile(gem, def.minionBase));
}

export interface DetectedAllyCandidate {
  id: string;
  groupId?: string;
  grantKey?: string;
  gemInstanceId?: string;
  rawGemId: string;
  effectiveGemId: string;
  def: GemDefinition;
  gem: GemInstance;
  group: SkillGroup;
  activeSkillIndex: number;
  sourceKind: 'gem' | 'item' | 'ascendancy' | 'passive';
  sourceLabel?: LocalizedText;
  slot?: EquipmentSlotId;
  isMainSkill: boolean;
  includeInFullDps: boolean;
  isSpectre: boolean;
  isCompanion: boolean;
  isConfiguredActive: boolean;
  estimatedCount: number;
}

function resolveGrantSourceLabel(
  build: Build,
  grant: GrantedSkillCandidate,
): LocalizedText | undefined {
  if (grant.sourceKind === 'item' && grant.slot) {
    const itemId = build.equipped[grant.slot];
    const item = itemId ? build.items[itemId] : undefined;
    return localizedItemName(item) ?? { en: grant.sourceLabel, zh: grant.sourceLabel };
  }
  if (grant.sourceNodeId !== undefined) {
    const tree = getTreeForGame(build.game, build.tree.treeVersion);
    const node = tree.nodes[grant.sourceNodeId];
    if (node?.name) return node.name;
  }
  return grant.sourceLabel ? { en: grant.sourceLabel, zh: grant.sourceLabel } : undefined;
}

function estimateQuickAllyCount(
  build: Build,
  gem: GemInstance,
  def: GemDefinition,
  isConfiguredActive: boolean,
): number {
  if (!isConfiguredActive) return 0;
  if (typeof gem.count === 'number' && Number.isFinite(gem.count) && gem.count > 0) {
    return Math.max(1, Math.floor(gem.count));
  }
  if (build.game === 'poe2' && (gem.fromItem || def.skillData?.requiresItemSource)) {
    const granted = grantedMinionDefault(def, gem.level || 20);
    if (granted !== undefined && granted > 0) return Math.floor(granted);
  }
  const idLower = def.id.toLowerCase();
  if (idLower === 'poe1_raisespiders') return 20;
  if (idLower === 'poe1_manifestdancingdervishes') return 2;
  if (idLower === 'poe1_summonskitterbots') return 2;
  if (idLower === 'poe1_heraldofpurity') return 4;
  if (def.minionBase?.baseLimit && def.minionBase.baseLimit > 0) {
    return Math.max(1, Math.floor(def.minionBase.baseLimit));
  }
  return 1;
}

function isMountedGrantSourceActive(
  build: Build,
  group: SkillGroup,
  gem: GemInstance,
  def: GemDefinition,
  activeGrants: readonly GrantedSkillCandidate[],
  allocatedNodes?: readonly PassiveNode[],
  db?: ModDB,
): { active: boolean; matchedGrant?: GrantedSkillCandidate } {
  const matchedGrant = activeGrants.find(
    (g) =>
      g.alreadyLinkedGroupId === group.id &&
      (!g.gem || g.gem.id === def.id || g.gem.id === gem.gemId),
  );
  if (matchedGrant) {
    return { active: true, matchedGrant };
  }

  const isItemGranted = Boolean(gem.fromItem || group.source?.startsWith('Item:'));
  const isTreeGranted = Boolean(
    group.source && /^(?:Ascendancy|Tree|Node):/i.test(group.source.trim()),
  );
  if (!isItemGranted && !isTreeGranted) {
    return { active: true };
  }

  if (isItemGranted) {
    if (group.slot) {
      if (!isEquippedSlotValidForActiveSet(build, group.slot, allocatedNodes, db)) {
        return { active: false };
      }
      const itemId = build.equipped[group.slot];
      if (!itemId || !build.items[itemId]) return { active: false };
      const sourceId = group.source?.match(/^Item:([^:]+)/)?.[1];
      if (
        sourceId &&
        sourceId !== group.slot &&
        sourceId !== itemId &&
        !itemId.endsWith(`_${sourceId}`)
      ) {
        return { active: false };
      }
      const bySlotGrant = activeGrants.find(
        (g) =>
          g.sourceKind === 'item' &&
          g.slot === group.slot &&
          (!g.gem || g.gem.id === def.id || g.gem.id === gem.gemId),
      );
      return { active: true, matchedGrant: bySlotGrant };
    }
    const byGemGrant = activeGrants.find(
      (g) => g.sourceKind === 'item' && (!g.gem || g.gem.id === def.id || g.gem.id === gem.gemId),
    );
    return { active: Boolean(byGemGrant), matchedGrant: byGemGrant };
  }

  // Tree / Ascendancy granted group: verify matching grant is active on current weapon set
  const srcLower = group.source!.trim().toLowerCase();
  const byTreeGrant = activeGrants.find(
    (g) =>
      (g.sourceKind === 'ascendancy' || g.sourceKind === 'passive') &&
      (g.sourceTag.toLowerCase() === srcLower ||
        (g.gem && (g.gem.id === def.id || g.gem.id === gem.gemId))),
  );
  return { active: Boolean(byTreeGrant), matchedGrant: byTreeGrant };
}

/**
 * Discovers all active ally entities on `build.activeWeaponSet` across mounted enabled
 * `SkillGroup`s and unmounted active item/ascendancy/passive grants.
 */
export function detectActiveAllyCandidates(
  build: Build,
  opts?: { allocatedNodes?: readonly PassiveNode[]; db?: ModDB },
): DetectedAllyCandidate[] {
  const allocatedNodes = opts?.allocatedNodes;
  const db = opts?.db;
  const rawGrants = discoverGrantedSkills(build);
  const activeGrants = rawGrants.filter((grant) =>
    grant.sourceKind === 'item'
      ? isEquippedSlotValidForActiveSet(build, grant.slot, allocatedNodes, db)
      : true,
  );

  const candidates: DetectedAllyCandidate[] = [];
  const mountedGrantKeys = new Set<string>();

  for (const group of build.skills) {
    if (!group.enabled) continue;
    if (!isSlotActiveForWeaponSet(group.slot, build.activeWeaponSet, build.game)) continue;
    if (
      build.game === 'poe2' &&
      group.weaponSets?.length &&
      !group.weaponSets.includes(build.activeWeaponSet)
    ) {
      continue;
    }
    if (group.slot && !isEquippedSlotValidForActiveSet(build, group.slot, allocatedNodes, db)) {
      continue;
    }

    const poe2ActiveEntries =
      build.game === 'poe2'
        ? enumerateGroupActiveSkills('poe2', group, (id) => getGemById('poe2', id))
        : undefined;

    let poe1ActiveIdx = 0;
    for (const gem of group.gems) {
      if (!gem.enabled) continue;
      const rawDef = getGemById(build.game, gem.gemId);
      const effectiveGemId =
        build.game === 'poe2' ? (resolveBoundPoe2SummonGemId(gem) ?? gem.gemId) : gem.gemId;
      const def = getGemById(build.game, effectiveGemId) ?? rawDef;
      if (!def || def.category !== 'active') continue;
      poe1ActiveIdx++;

      if (!isAllySummonGem(build.game, def, gem)) continue;

      const grantCheck = isMountedGrantSourceActive(
        build,
        group,
        gem,
        def,
        activeGrants,
        allocatedNodes,
        db,
      );
      if (!grantCheck.active) continue;
      if (grantCheck.matchedGrant) {
        mountedGrantKeys.add(grantCheck.matchedGrant.key);
      }

      let activeSkillIndex = poe1ActiveIdx;
      if (poe2ActiveEntries && poe2ActiveEntries.length > 0) {
        const entryIdx = poe2ActiveEntries.findIndex(
          (entry) =>
            entry.inst.instanceId === gem.instanceId &&
            (entry.def.id === def.id || entry.def.id === gem.gemId),
        );
        if (entryIdx >= 0) {
          activeSkillIndex = entryIdx + 1;
        }
      }

      const isSpectre = isSpectreAllyGem(build.game, def, gem.gemId);
      const isCompanion = isCompanionAllyGem(build.game, def, gem);
      const isConfiguredActive =
        build.game === 'poe2' ? isPoe2SpectreOrCompanionConfigured(gem, def) : true;

      let sourceKind: DetectedAllyCandidate['sourceKind'] = 'gem';
      let sourceLabel: LocalizedText | undefined;
      let grantKey: string | undefined;
      if (grantCheck.matchedGrant) {
        sourceKind = grantCheck.matchedGrant.sourceKind;
        sourceLabel = resolveGrantSourceLabel(build, grantCheck.matchedGrant);
        grantKey = grantCheck.matchedGrant.key;
      } else if (gem.fromItem || group.source?.startsWith('Item:')) {
        sourceKind = 'item';
        const item = group.slot ? build.items[build.equipped[group.slot] ?? ''] : undefined;
        sourceLabel = localizedItemName(item);
      } else if (
        group.source?.startsWith('Ascendancy:') ||
        def.id.toLowerCase().includes('ascendancy')
      ) {
        sourceKind = 'ascendancy';
        if (group.source?.startsWith('Ascendancy:')) {
          const label = group.source.slice('Ascendancy:'.length).trim();
          if (label) sourceLabel = { en: label, zh: label };
        }
      } else if (group.source && /^(?:Tree|Node):/i.test(group.source)) {
        sourceKind = 'passive';
      }

      const estimatedCount = estimateQuickAllyCount(build, gem, def, isConfiguredActive);

      candidates.push({
        id: `${group.id}:${gem.instanceId}`,
        groupId: group.id,
        ...(grantKey ? { grantKey } : {}),
        gemInstanceId: gem.instanceId,
        rawGemId: gem.gemId,
        effectiveGemId: def.id,
        def,
        gem,
        group,
        activeSkillIndex,
        sourceKind,
        ...(sourceLabel ? { sourceLabel } : {}),
        ...(group.slot ? { slot: group.slot } : {}),
        isMainSkill:
          group.id === build.mainSkillGroupId &&
          activeSkillIndex === (group.mainActiveSkillIndex ?? 1),
        includeInFullDps: Boolean(group.includeInFullDps),
        isSpectre,
        isCompanion,
        isConfiguredActive,
        estimatedCount,
      });
    }
  }

  // Unmounted active grants (items, ascendancies, passive nodes)
  for (const grant of activeGrants) {
    if (grant.alreadyLinkedGroupId || mountedGrantKeys.has(grant.key)) continue;
    const def = grant.gem;
    if (!def || !isAllySummonGem(build.game, def)) continue;

    const virtualGem: GemInstance = {
      instanceId: grant.key,
      gemId: def.id,
      level: grant.level,
      quality: 0,
      enabled: true,
      fromItem: grant.sourceKind === 'item',
      ...(grant.skillIdAttr ? { skillIdAttr: grant.skillIdAttr } : {}),
    };
    const virtualGroup: SkillGroup = {
      id: `grant:${grant.key}`,
      label: def.name.en,
      enabled: true,
      ...(grant.slot ? { slot: grant.slot } : {}),
      source: grant.sourceTag,
      ...(grant.weaponSets ? { weaponSets: grant.weaponSets } : {}),
      gems: [virtualGem],
    };
    const isSpectre = isSpectreAllyGem(build.game, def, def.id);
    const isCompanion = isCompanionAllyGem(build.game, def, virtualGem);
    const isConfiguredActive =
      build.game === 'poe2' ? isPoe2SpectreOrCompanionConfigured(virtualGem, def) : true;
    const estimatedCount = estimateQuickAllyCount(build, virtualGem, def, isConfiguredActive);
    const sourceLabel = resolveGrantSourceLabel(build, grant);

    candidates.push({
      id: `grant:${grant.key}`,
      grantKey: grant.key,
      rawGemId: def.id,
      effectiveGemId: def.id,
      def,
      gem: virtualGem,
      group: virtualGroup,
      activeSkillIndex: 1,
      sourceKind: grant.sourceKind,
      ...(sourceLabel ? { sourceLabel } : {}),
      ...(grant.slot ? { slot: grant.slot } : {}),
      isMainSkill: false,
      includeInFullDps: false,
      isSpectre,
      isCompanion,
      isConfiguredActive,
      estimatedCount,
    });
  }

  return candidates;
}

/**
 * Resolves `Ally in your Presence` (`Multiplier:NearbyAlly`) and `CompanionInPresence`
 * during Stage 1 (`runCalcSetup`) so both Stage 2 Defence and Stage 3 Offence see them.
 */
export function resolveAllyPresenceState(
  build: Build,
  db: ModDB,
  allocatedNodes?: readonly PassiveNode[],
): CalcAllyPresenceState {
  const cfg = build.config;
  const candidates = detectActiveAllyCandidates(build, { allocatedNodes, db });

  let autoDetectedAllyCount = 0;
  const autoSources: LocalizedText[] = [];
  const seenSourceNames = new Set<string>();
  const pushSource = (label: LocalizedText) => {
    const key = label.en.trim().toLowerCase();
    if (!key || seenSourceNames.has(key)) return;
    seenSourceNames.add(key);
    autoSources.push(label);
  };

  let hasCompanionActive = false;
  for (const cand of candidates) {
    if (!cand.isConfiguredActive) continue;
    autoDetectedAllyCount += Math.max(1, cand.estimatedCount);
    pushSource(cand.def.name);
    if (cand.isCompanion) {
      hasCompanionActive = true;
    }
  }

  if ((cfg.importedPartyMods?.length ?? 0) > 0) {
    autoDetectedAllyCount += 1;
    pushSource({ en: 'Party Member', zh: '队伍成员', zhTw: '隊伍成員' });
  }

  const rawCfgMinions = Number(
    cfg.rawInputs?.multiplierSummonedMinion ?? cfg.rawInputs?.multiplierMinionsInPresence ?? 0,
  );
  const cfgMinionCount = Number.isFinite(rawCfgMinions) ? Math.max(0, Math.floor(rawCfgMinions)) : 0;
  if (autoDetectedAllyCount === 0 && cfgMinionCount > 0) {
    autoDetectedAllyCount = cfgMinionCount;
    pushSource({ en: 'Summoned Minions', zh: '召唤生物', zhTw: '召喚物' });
  }

  let effectiveNearbyAllies = 0;
  let isAutoDefault = false;
  const rawNearby = cfg.rawInputs?.multiplierNearbyAlly;
  if (typeof rawNearby === 'number' && Number.isFinite(rawNearby)) {
    effectiveNearbyAllies = Math.max(0, Math.floor(rawNearby));
    isAutoDefault = false;
  } else if (typeof cfg.rawInputs?.conditionAllyInPresence === 'boolean') {
    effectiveNearbyAllies = cfg.rawInputs.conditionAllyInPresence
      ? Math.max(1, autoDetectedAllyCount || 1)
      : 0;
    isAutoDefault = false;
  } else if (autoDetectedAllyCount > 0 || autoSources.length > 0) {
    effectiveNearbyAllies = Math.max(1, autoDetectedAllyCount);
    isAutoDefault = true;
  }

  const explicitCompanionFlag =
    cfg.rawInputs?.companionInPresence ?? cfg.rawInputs?.conditionCompanionInPresence;
  const effectiveCompanionInPresence =
    build.game === 'poe2'
      ? hasCompanionActive && explicitCompanionFlag !== false
      : (hasCompanionActive && explicitCompanionFlag !== false) || explicitCompanionFlag === true;
  const isCompanionAutoDefault = hasCompanionActive && explicitCompanionFlag === undefined;

  db.setMultiplier('NearbyAlly', effectiveNearbyAllies);
  db.setStat('NearbyAlly', effectiveNearbyAllies);
  if (build.game === 'poe2') {
    db.setCondition('HaveCompanion', hasCompanionActive);
  }
  db.setCondition('CompanionInPresence', effectiveCompanionInPresence);

  return {
    allyInPresence: effectiveNearbyAllies >= 1,
    effectiveNearbyAllies,
    isAutoDefault,
    autoDetectedAllyCount,
    autoSources,
    hasCompanion: hasCompanionActive,
    companionInPresence: effectiveCompanionInPresence,
    isCompanionAutoDefault,
  };
}

function resolveAllyKind(cand: DetectedAllyCandidate): CalcAllyKind {
  if (cand.isSpectre) return 'spectre';
  if (cand.sourceKind === 'item') return 'itemMinion';
  if (cand.sourceKind === 'ascendancy') return 'ascendancyMinion';
  if (cand.isCompanion) return 'companion';
  return 'minion';
}

function resolveAllyMaxCount(
  build: Build,
  cand: DetectedAllyCandidate,
  playerDb: ModDB,
  minionDb: ModDB,
  activeCount: number,
  effectiveLevel: number,
): number | undefined {
  const idLower = cand.effectiveGemId.toLowerCase();
  if (idLower === 'poe1_raisespiders') return 20;
  if (idLower === 'poe1_manifestdancingdervishes') return 2;
  if (idLower === 'poe1_summonskitterbots') return 2;
  if (idLower === 'poe1_heraldofpurity') return 4;
  if (
    idLower === 'poe1_heraldofagony' ||
    idLower === 'poe1_animateguardian' ||
    idLower === 'poe1_animateguardianaltx' ||
    idLower === 'poe2_ascendancysummoninfernalhound' ||
    idLower === 'poe2_rhoamount' ||
    isPoe2CompanionGemId(cand.rawGemId) ||
    isPoe2CompanionGemId(cand.effectiveGemId)
  ) {
    return 1;
  }

  const baseLimit = cand.def.minionBase?.baseLimit ?? 0;
  const limitStat = cand.def.minionBase?.limitStat;
  let extraLimit = 0;
  let limitIncludesSkillBase = false;
  if (limitStat) {
    const evalPlayer = playerDb.calcStat(limitStat);
    extraLimit += Math.floor(evalPlayer.base);
    if (evalPlayer.sources.some((s) => s.type === 'BASE' && s.source.startsWith('Skill:'))) {
      limitIncludesSkillBase = true;
    }
    if (extraLimit === 0) {
      const evalMinion = minionDb.calcStat(limitStat);
      extraLimit += Math.floor(evalMinion.base);
      if (evalMinion.sources.some((s) => s.type === 'BASE' && s.source.startsWith('Skill:'))) {
        limitIncludesSkillBase = true;
      }
    }
  }
  const combined = limitIncludesSkillBase ? extraLimit : baseLimit + extraLimit;
  if (combined > 0) return Math.max(1, combined);

  if (build.game === 'poe2' && (cand.gem.fromItem || cand.def.skillData?.requiresItemSource)) {
    const free = grantedMinionDefault(cand.def, effectiveLevel);
    if (free !== undefined && free > 0) return Math.max(activeCount, Math.floor(free));
  }
  return undefined;
}

function resolvePoe1ActorLevel(def: GemDefinition, effectiveLevel: number): number {
  const clamped = clamp(Math.floor(effectiveLevel), 1, 40);
  const reqLv = def.reqLevels?.[clamped - 1];
  if (typeof reqLv === 'number' && Number.isFinite(reqLv) && reqLv > 0) {
    return clamp(Math.round(reqLv), 1, 100);
  }
  return POE1_ALLY_MONSTER_LEVEL_BY_GEM_LEVEL[clamped - 1] ?? 70;
}

function computeAllyDefenceStats(
  build: Build,
  cand: DetectedAllyCandidate,
  minionDb: ModDB,
  effectiveLevel: number,
  catalogEntry: SpectreCompanionEntry | undefined,
): {
  life: number;
  energyShield: number;
  armour: number;
  evasion: number;
  physDamageReduction: number;
  blockChance: number;
  spellBlockChance: number;
  fireResist: number;
  fireMaxResist: number;
  coldResist: number;
  coldMaxResist: number;
  lightningResist: number;
  lightningMaxResist: number;
  chaosResist: number;
  chaosMaxResist: number;
  lifeRegen: number;
  movementSpeedPct: number;
  effectiveHitPool: number;
  maxHitTaken: Record<DamageType, number>;
} {
  const clampedGemLevel = clamp(Math.floor(effectiveLevel), 1, 40);
  const idLower = cand.effectiveGemId.toLowerCase();

  let baseTableLife: number;
  let actorLevel: number;
  let lifeMult = 1;
  let esPct = 0;
  let armourMult = 0;
  let evasionMult = 0;
  let baseResists: readonly [number, number, number, number] =
    build.game === 'poe1' ? [40, 40, 40, 20] : [0, 0, 0, 0];

  if (build.game === 'poe2') {
    actorLevel = clamp(clampedGemLevel * 2, 1, 100);
    baseTableLife = POE2_ALLY_LIFE_BY_GEM_LEVEL[clampedGemLevel - 1] ?? 2490;
    const poe2Monster = getPoe2SpectreMonsterData(catalogEntry?.id ?? cand.gem.skillMinion);
    if (poe2Monster) {
      lifeMult = poe2Monster.life > 0 ? poe2Monster.life : 1;
      esPct = poe2Monster.es ?? 0;
      armourMult = poe2Monster.armour ?? 0;
      evasionMult = poe2Monster.evasion ?? 0;
      baseResists =
        cand.isCompanion && poe2Monster.cResists ? poe2Monster.cResists : poe2Monster.res;
    } else if (catalogEntry) {
      lifeMult = catalogEntry.lifeMult > 0 ? catalogEntry.lifeMult : 1;
      esPct = catalogEntry.energyShieldMult ?? 0;
      armourMult = catalogEntry.armourMult ?? 0;
      evasionMult = catalogEntry.evasionMult ?? 0;
      baseResists =
        (cand.isCompanion ? catalogEntry.companionResistances : undefined) ??
        catalogEntry.resistances ??
        baseResists;
    } else {
      lifeMult = POE2_DEFAULT_LIFE_MULT_BY_GEM[idLower] ?? 1.25;
      if (idLower === 'poe2_skeletalbrute' || idLower === 'poe2_skeletalwarrior') {
        armourMult = 1.0;
      }
    }
  } else {
    actorLevel = resolvePoe1ActorLevel(cand.def, clampedGemLevel);
    baseTableLife = POE1_MONSTER_ALLY_LIFE_TABLE[actorLevel - 1] ?? 1478;
    const poe1Spectre = cand.isSpectre ? getPoe1SpectreProfile(cand.gem.skillMinion) : undefined;
    const poe1Profile = getPoe1MinionProfile(cand.gem.skillMinion);
    if (catalogEntry && cand.isSpectre) {
      lifeMult = catalogEntry.lifeMult > 0 ? catalogEntry.lifeMult : (poe1Spectre?.lifeMult ?? 2.0);
      esPct = catalogEntry.energyShieldMult ?? 0;
      armourMult = catalogEntry.armourMult ?? 0;
      evasionMult = catalogEntry.evasionMult ?? 0;
      if (catalogEntry.resistances) {
        baseResists = catalogEntry.resistances;
      }
    } else if (poe1Spectre) {
      lifeMult = poe1Spectre.lifeMult > 0 ? poe1Spectre.lifeMult : 2.0;
    } else if (poe1Profile) {
      lifeMult = poe1Profile.lifeMult > 0 ? poe1Profile.lifeMult : 1.5;
    } else {
      lifeMult = POE1_DEFAULT_LIFE_MULT_BY_GEM[idLower] ?? 1.5;
    }
  }

  const rawBaseLife = Math.max(1, Math.floor(baseTableLife * lifeMult));
  const baseEsFromLife =
    build.game === 'poe2'
      ? Math.floor(rawBaseLife * clamp(esPct, 0, 0.9))
      : Math.floor(rawBaseLife * Math.max(0, esPct));
  const baseLife = build.game === 'poe2' ? Math.max(1, rawBaseLife - baseEsFromLife) : rawBaseLife;

  const lifeFlat = finiteOrZero(minionDb.sum('BASE', 'Life'));
  const lifeInc = finiteOrZero(minionDb.sum('INC', 'Life'));
  const lifeMore = finiteOrZero(minionDb.more('Life'));
  const life = Math.max(
    1,
    Math.round((baseLife + lifeFlat) * Math.max(0.01, 1 + lifeInc / 100) * Math.max(0.01, lifeMore)),
  );

  const lifeAsEsPct = Math.max(
    0,
    finiteOrZero(
      minionDb.sum('BASE', ['LifeGainAsEnergyShield', 'MaximumLifeAsExtraMaximumEnergyShield']),
    ),
  );
  const esFlat =
    baseEsFromLife +
    finiteOrZero(minionDb.sum('BASE', 'EnergyShield')) +
    (life * lifeAsEsPct) / 100;
  const esInc = finiteOrZero(minionDb.sum('INC', 'EnergyShield'));
  const esMore = finiteOrZero(minionDb.more('EnergyShield'));
  const energyShield = Math.max(
    0,
    Math.round(esFlat * Math.max(0, 1 + esInc / 100) * Math.max(0, esMore)),
  );

  const baseArmour = armourMult > 0 ? Math.round((10 + actorLevel * 12) * armourMult) : 0;
  const armourFlat = baseArmour + finiteOrZero(minionDb.sum('BASE', 'Armour'));
  const armourInc = finiteOrZero(minionDb.sum('INC', 'Armour'));
  const armourMore = finiteOrZero(minionDb.more('Armour'));
  const armour = Math.max(
    0,
    Math.round(armourFlat * Math.max(0, 1 + armourInc / 100) * Math.max(0, armourMore)),
  );

  const baseEvasion = evasionMult > 0 ? Math.round((10 + actorLevel * 8) * evasionMult) : 0;
  const evasionFlat = baseEvasion + finiteOrZero(minionDb.sum('BASE', 'Evasion'));
  const evasionInc = finiteOrZero(minionDb.sum('INC', 'Evasion'));
  const evasionMore = finiteOrZero(minionDb.more('Evasion'));
  const evasion = Math.max(
    0,
    Math.round(evasionFlat * Math.max(0, 1 + evasionInc / 100) * Math.max(0, evasionMore)),
  );

  const maxBlock = clamp(75 + finiteOrZero(minionDb.sum('BASE', 'BlockChanceMax')), 0, 90);
  const blockChance = round2(clamp(finiteOrZero(minionDb.sum('BASE', 'BlockChance')), 0, maxBlock));
  const spellBlockChance = round2(
    clamp(finiteOrZero(minionDb.sum('BASE', 'SpellBlockChance')), 0, maxBlock),
  );

  const armourRefHit = 1500;
  const armourFactor = build.game === 'poe2' ? 10 : 5;
  const armourPdr =
    armour > 0 ? (armour / (armour + armourFactor * armourRefHit)) * 100 : 0;
  const extraPdr = finiteOrZero(minionDb.sum('BASE', 'PhysDamageReduction'));
  const physDamageReduction = round2(clamp(armourPdr + extraPdr, 0, 90));

  const fireMaxResist = clamp(
    75 + finiteOrZero(minionDb.sum('BASE', ['ElementalResistMax', 'FireResistMax', 'AllMaxResist'])),
    0,
    90,
  );
  const coldMaxResist = clamp(
    75 + finiteOrZero(minionDb.sum('BASE', ['ElementalResistMax', 'ColdResistMax', 'AllMaxResist'])),
    0,
    90,
  );
  const lightningMaxResist = clamp(
    75 +
      finiteOrZero(
        minionDb.sum('BASE', ['ElementalResistMax', 'LightningResistMax', 'AllMaxResist']),
      ),
    0,
    90,
  );
  const chaosMaxResist = clamp(
    75 + finiteOrZero(minionDb.sum('BASE', ['ChaosResistMax', 'AllMaxResist'])),
    0,
    90,
  );

  const fireResist = round2(
    clamp(
      baseResists[0] + finiteOrZero(minionDb.sum('BASE', ['ElementalResist', 'FireResist'])),
      -200,
      fireMaxResist,
    ),
  );
  const coldResist = round2(
    clamp(
      baseResists[1] + finiteOrZero(minionDb.sum('BASE', ['ElementalResist', 'ColdResist'])),
      -200,
      coldMaxResist,
    ),
  );
  const lightningResist = round2(
    clamp(
      baseResists[2] + finiteOrZero(minionDb.sum('BASE', ['ElementalResist', 'LightningResist'])),
      -200,
      lightningMaxResist,
    ),
  );
  const chaosResist = round2(
    clamp(
      baseResists[3] + finiteOrZero(minionDb.sum('BASE', 'ChaosResist')),
      -200,
      chaosMaxResist,
    ),
  );

  const lifeRegenBase =
    finiteOrZero(minionDb.sum('BASE', 'LifeRegen')) +
    (life * finiteOrZero(minionDb.sum('BASE', 'LifeRegenPercent'))) / 100;
  const lifeRegenScale =
    Math.max(0, 1 + finiteOrZero(minionDb.sum('INC', ['LifeRegen', 'LifeRecoveryRate', 'RecoveryRate'])) / 100) *
    Math.max(0, finiteOrZero(minionDb.more(['LifeRegen', 'LifeRecoveryRate', 'RecoveryRate'])));
  const lifeRegen = round2(Math.max(0, lifeRegenBase * lifeRegenScale));

  const movementSpeedPct = round2(
    Math.max(
      0,
      100 *
        Math.max(0.1, 1 + finiteOrZero(minionDb.sum('INC', 'MovementSpeed')) / 100) *
        Math.max(0.1, finiteOrZero(minionDb.more('MovementSpeed'))),
    ),
  );

  const totalPool = life + energyShield;
  const takenMultFor = (dt: DamageType, mitigationPct: number): number => {
    const names =
      dt === 'Physical'
        ? ['DamageTaken', 'PhysicalDamageTaken']
        : dt === 'Chaos'
          ? ['DamageTaken', 'ChaosDamageTaken']
          : ['DamageTaken', `${dt}DamageTaken`, 'ElementalDamageTaken'];
    const takenInc = finiteOrZero(minionDb.sum('INC', names));
    const takenMore = finiteOrZero(minionDb.more(names));
    const rawMult =
      (1 - mitigationPct / 100) * Math.max(0.1, 1 + takenInc / 100) * Math.max(0.1, takenMore);
    return Math.max(0.05, rawMult);
  };

  const physMult = takenMultFor('Physical', physDamageReduction);
  const fireMult = takenMultFor('Fire', fireResist);
  const coldMult = takenMultFor('Cold', coldResist);
  const lightningMult = takenMultFor('Lightning', lightningResist);
  const chaosMult = takenMultFor('Chaos', chaosResist);

  const maxHitTaken: Record<DamageType, number> = {
    Physical: Math.round(totalPool / physMult),
    Fire: Math.round(totalPool / fireMult),
    Cold: Math.round(totalPool / coldMult),
    Lightning: Math.round(totalPool / lightningMult),
    Chaos: Math.round(totalPool / chaosMult),
  };

  const avgMitigationMult = (physMult + fireMult + coldMult + lightningMult) / 4;
  const avgBlockAvoid = clamp((blockChance * 0.5 + spellBlockChance * 0.5) / 100, 0, 0.75);
  const effectiveHitPool = Math.round(
    totalPool / Math.max(0.05, avgMitigationMult * (1 - avgBlockAvoid)),
  );

  return {
    life,
    energyShield,
    armour,
    evasion,
    physDamageReduction,
    blockChance,
    spellBlockChance,
    fireResist,
    fireMaxResist,
    coldResist,
    coldMaxResist,
    lightningResist,
    lightningMaxResist,
    chaosResist,
    chaosMaxResist,
    lifeRegen,
    movementSpeedPct,
    effectiveHitPool,
    maxHitTaken,
  };
}

/**
 * Computes per-ally offence, defence, reservation, support, and monster-picker summaries
 * for all active ally entities on `build.activeWeaponSet`.
 */
export function computeAllySummaries(
  build: Build,
  setup: CalcSetupResult,
  def: CalcDefenceResult,
  _mainOffence: CalcOffenceOutput,
): CalcAllySummary[] {
  const candidates = detectActiveAllyCandidates(build, {
    allocatedNodes: setup.allAllocatedNodeDefs,
    db: setup.db,
  });
  if (candidates.length === 0) return [];

  const baseBuses = buildOffenceBaseBuses(
    build,
    setup.db,
    setup.auraMinionDb,
    setup.auraEnemyDb,
  );
  const squireEquippedList = getActiveEquippedItems(build);
  const squireBridge = collectSquireSupportsForMainHand(
    build.skills,
    squireEquippedList,
    (id) => getGemById(build.game, id),
  );

  const summaries: CalcAllySummary[] = [];

  for (const cand of candidates) {
    const kind = resolveAllyKind(cand);
    const monsterPickerKind: 'spectre' | 'beast' | undefined = cand.isSpectre
      ? 'spectre'
      : build.game === 'poe2' &&
          (isPoe2CompanionGemId(cand.rawGemId) || isPoe2CompanionGemId(cand.effectiveGemId))
        ? 'beast'
        : undefined;

    const catalogEntry =
      monsterPickerKind || cand.gem.skillMinion
        ? findSpectreCompanionEntry(build.game, cand.gem.skillMinion, cand.gem.nameSpec)
        : undefined;
    const poe2MonsterData =
      build.game === 'poe2'
        ? getPoe2SpectreMonsterData(catalogEntry?.id ?? cand.gem.skillMinion)
        : undefined;

    const minionSkills =
      catalogEntry?.skills && catalogEntry.skills.length > 0
        ? catalogEntry.skills.map((sk, idx) => ({
            index: idx + 1,
            id: sk.id,
            label: {
              en: sk.name || sk.id,
              zh: sk.nameZh || sk.name || sk.id,
              ...(sk.nameZhTw ? { zhTw: sk.nameZhTw } : {}),
            },
          }))
        : undefined;
    const monsterMods = catalogEntry?.monsterMods ?? poe2MonsterData?.mods;

    const supportGems: CalcAllySummary['supportGems'] = [];
    if (cand.groupId) {
      for (const g of cand.group.gems) {
        if (!g.enabled) continue;
        const gDef = getGemById(build.game, g.gemId);
        if (!gDef || gDef.category !== 'support') continue;
        supportGems.push({
          gemId: gDef.id,
          name: gDef.name,
          level: g.level,
          quality: g.quality,
        });
      }
    }

    const idLower = cand.effectiveGemId.toLowerCase();
    const isTemporary =
      Boolean(
        cand.def.skillTypes?.includes('Duration') && !cand.def.skillTypes?.includes('Persistent'),
      ) ||
      idLower === 'poe2_ragingspirits' ||
      idLower === 'poe1_summonragingspirit' ||
      idLower === 'poe1_summonragingspiritaltx' ||
      idLower === 'poe2_raisezombie' ||
      idLower === 'poe2_unearth' ||
      idLower === 'poe1_raisespiders';
    const isUndead = Boolean(
      cand.def.skillTypes?.includes('CreatesUndeadMinion') ||
        cand.def.tags.includes('undead') ||
        /skeleton|skeletal|zombie|spectre|unearth|husk|deadringer/i.test(idLower),
    );

    const spiritEntry =
      build.game === 'poe2' && cand.groupId
        ? def.defence.spiritReservations?.find(
            (e) =>
              e.groupId === cand.groupId &&
              (e.gemId === cand.rawGemId || e.gemId === cand.effectiveGemId),
          )
        : undefined;
    const spiritReserved = spiritEntry ? finiteOrZero(spiritEntry.reserved) : undefined;
    const manaEntry =
      build.game === 'poe1' && cand.groupId
        ? setup.auraEval.manaReservations.find(
            (e) =>
              e.gemName.trim().toLowerCase() === cand.def.name.en.trim().toLowerCase(),
          )
        : undefined;
    const manaReservedPct =
      manaEntry && manaEntry.basePct > 0
        ? round2(manaEntry.basePct)
        : cand.def.manaReservationPct && cand.def.manaReservationPct > 0
          ? round2(cand.def.manaReservationPct)
          : undefined;

    if (!cand.isConfiguredActive) {
      const zeroMaxHit: Record<DamageType, number> = {
        Physical: 0,
        Fire: 0,
        Cold: 0,
        Lightning: 0,
        Chaos: 0,
      };
      summaries.push({
        id: cand.id,
        ...(cand.groupId ? { groupId: cand.groupId } : {}),
        ...(cand.grantKey ? { grantKey: cand.grantKey } : {}),
        ...(cand.gemInstanceId ? { gemInstanceId: cand.gemInstanceId } : {}),
        gemId: cand.rawGemId,
        name: cand.def.name,
        kind,
        isTemporary,
        isUndead,
        level: cand.gem.level,
        effectiveLevel: clamp(Math.floor(cand.gem.level || 1), 1, 40),
        quality: cand.gem.quality,
        sourceKind: cand.sourceKind,
        ...(cand.sourceLabel ? { sourceLabel: cand.sourceLabel } : {}),
        ...(cand.slot ? { slot: cand.slot } : {}),
        activeCount: 0,
        ...(spiritReserved !== undefined ? { spiritReserved } : {}),
        ...(manaReservedPct !== undefined ? { manaReservedPct } : {}),
        includeInFullDps: cand.includeInFullDps,
        isMainSkill: cand.isMainSkill,
        ...(monsterPickerKind ? { monsterPickerKind } : {}),
        ...(catalogEntry ? { selectedMonsterId: catalogEntry.id, selectedMonsterName: catalogEntry.name } : {}),
        ...(minionSkills ? { minionSkillIndex: cand.gem.skillMinionSkill ?? 1, minionSkills } : {}),
        perUnitDps: 0,
        totalDps: 0,
        hitDps: 0,
        dotDps: 0,
        bleedDps: 0,
        igniteDps: 0,
        poisonDps: 0,
        averageHit: 0,
        speed: 0,
        critChance: 0,
        critMultiplier: 0,
        hitChance: 0,
        life: 0,
        energyShield: 0,
        armour: 0,
        evasion: 0,
        physDamageReduction: 0,
        blockChance: 0,
        spellBlockChance: 0,
        fireResist: 0,
        fireMaxResist: 75,
        coldResist: 0,
        coldMaxResist: 75,
        lightningResist: 0,
        lightningMaxResist: 75,
        chaosResist: 0,
        chaosMaxResist: 75,
        lifeRegen: 0,
        movementSpeedPct: 100,
        effectiveHitPool: 0,
        maxHitTaken: zeroMaxHit,
        supportGems,
        ...(monsterMods && monsterMods.length > 0 ? { monsterMods: [...monsterMods] } : {}),
      });
      continue;
    }

    const evalGroup: SkillGroup =
      cand.activeSkillIndex === (cand.group.mainActiveSkillIndex ?? 1)
        ? cand.group
        : { ...cand.group, mainActiveSkillIndex: cand.activeSkillIndex };

    const groupRes = computeGroupOffence(
      build,
      baseBuses,
      def.defence,
      evalGroup,
      setup.uniqueGearResult,
      setup.activePower,
      squireBridge.bridgedSupports,
      setup.preUniqueRes,
      def.postUniqueRes,
      setup.expandPoe2LocalRunes,
      undefined,
      true,
    );

    const minionMeta = getMainSkillMinionBreakdownMeta(groupRes.offence);
    const minionDb = minionMeta?.minionDb ?? baseBuses.minionDb.clone();
    const skillDb = minionMeta?.skillDb ?? baseBuses.playerDb;

    const effectiveLevel = clamp(
      Math.floor(groupRes.offence.mainSkillLevel || cand.gem.level || 20),
      1,
      40,
    );

    const activeCount = minionMeta
      ? Math.max(1, Math.floor(finiteOrZero(groupRes.activeCount) || 1))
      : Math.max(1, cand.estimatedCount);
    const maxCount = resolveAllyMaxCount(
      build,
      cand,
      skillDb,
      minionDb,
      activeCount,
      effectiveLevel,
    );

    const hasMinionOffence = Boolean(minionMeta);
    const perUnitDps = hasMinionOffence ? round2(finiteOrZero(groupRes.offence.totalDps)) : 0;
    const hitDps = hasMinionOffence ? round2(finiteOrZero(groupRes.offence.hitDps)) : 0;
    const bleedDps = hasMinionOffence ? round2(finiteOrZero(groupRes.offence.bleedDps)) : 0;
    const igniteDps = hasMinionOffence ? round2(finiteOrZero(groupRes.offence.igniteDps)) : 0;
    const poisonDps = hasMinionOffence ? round2(finiteOrZero(groupRes.offence.poisonDps)) : 0;
    const impaleDps = hasMinionOffence ? finiteOrZero(groupRes.offence.impaleDps) : 0;
    const dotDps = hasMinionOffence
      ? round2(Math.max(bleedDps + igniteDps + poisonDps, Math.max(0, perUnitDps - hitDps - impaleDps)))
      : 0;
    const totalDps = activeCount > 0 ? round2(perUnitDps * activeCount) : 0;
    const averageHit = hasMinionOffence ? round2(finiteOrZero(groupRes.offence.averageHit)) : 0;
    const speed = hasMinionOffence ? round2(finiteOrZero(groupRes.offence.speed)) : 0;
    const critChance = hasMinionOffence ? round2(finiteOrZero(groupRes.offence.critChance)) : 0;
    const critMultiplier = hasMinionOffence
      ? round2(finiteOrZero(groupRes.offence.critMultiplier))
      : 0;
    const hitChance = hasMinionOffence ? round2(finiteOrZero(groupRes.offence.hitChance)) : 100;
    const damageByType: Record<DamageType, DamageRange> | undefined = hasMinionOffence
      ? Object.fromEntries(
          DAMAGE_TYPES.map((dt) => {
            const r = groupRes.offence.damageByType[dt];
            return [
              dt,
              {
                min: round2(finiteOrZero(r?.min)),
                max: round2(finiteOrZero(r?.max)),
                average: round2(finiteOrZero(r?.average)),
              },
            ];
          }),
        ) as Record<DamageType, DamageRange>
      : undefined;

    const defenceStats = computeAllyDefenceStats(
      build,
      cand,
      minionDb,
      effectiveLevel,
      catalogEntry,
    );

    summaries.push({
      id: cand.id,
      ...(cand.groupId ? { groupId: cand.groupId } : {}),
      ...(cand.grantKey ? { grantKey: cand.grantKey } : {}),
      ...(cand.gemInstanceId ? { gemInstanceId: cand.gemInstanceId } : {}),
      gemId: cand.rawGemId,
      name: cand.def.name,
      kind,
      isTemporary,
      isUndead,
      level: cand.gem.level,
      effectiveLevel,
      quality: cand.gem.quality,
      sourceKind: cand.sourceKind,
      ...(cand.sourceLabel ? { sourceLabel: cand.sourceLabel } : {}),
      ...(cand.slot ? { slot: cand.slot } : {}),
      activeCount,
      ...(maxCount !== undefined ? { maxCount } : {}),
      ...(spiritReserved !== undefined ? { spiritReserved } : {}),
      ...(manaReservedPct !== undefined ? { manaReservedPct } : {}),
      includeInFullDps: cand.includeInFullDps,
      isMainSkill: cand.isMainSkill,
      ...(monsterPickerKind ? { monsterPickerKind } : {}),
      ...(catalogEntry
        ? { selectedMonsterId: catalogEntry.id, selectedMonsterName: catalogEntry.name }
        : {}),
      ...(minionSkills ? { minionSkillIndex: cand.gem.skillMinionSkill ?? 1, minionSkills } : {}),
      perUnitDps,
      totalDps,
      hitDps,
      dotDps,
      bleedDps,
      igniteDps,
      poisonDps,
      averageHit,
      speed,
      critChance,
      critMultiplier,
      hitChance,
      ...(damageByType ? { damageByType } : {}),
      ...defenceStats,
      supportGems,
      ...(monsterMods && monsterMods.length > 0 ? { monsterMods: [...monsterMods] } : {}),
    });
  }

  return summaries;
}

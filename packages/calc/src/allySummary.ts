import { groupActivation } from './triggerActivation.js';
/**
 * Active ally detection, smart auto-default `Ally in your Presence` (`NearbyAlly`),
 * and per-ally offence/defence summary computation (`CalcOutput.allies` / `CalcOutput.allyPresence`).
 */
import {
  DAMAGE_TYPES,
  isPoe2SquireGem,
  KeywordFlag,
  ModFlag,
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
  getLocaleOverlay,
  lookupBaseNameZh,
  lookupBaseNameZhTw,
  lookupUniqueNameZh,
  lookupUniqueNameZhTw,
  getGemById,
  getPoe1MinionProfile,
  getPoe1SpectreProfile,
  getPoe2SpectreMonsterData,
  getTreeForGame,
  POE1_MINION_PROFILES,
  POE2_MONSTER_ARMOUR,
  POE2_MONSTER_EVASION,
  type SpectreCompanionEntry,
} from '@webpob/data';
import { clamp, round2 } from './actorRuntimeTypes.js';
import type { CalcDefenceResult } from './calcDefence.js';
import {
  computeGroupOffence,
  getMainSkillMinionBreakdownMeta,
  isSpellslingerMeta,
  poe2EnergySourceCandidates,
  spellslingerPayloadCosts,
} from './calcOffence.js';
import { activeSquireBridge } from './itemPseudoLinks.js';
import type { CalcSetupResult } from './calcSetup.js';
import { calcActionSpeedMod } from './calcSharedHelpers.js';
import {
  aggregateGroupCombinedDps,
  buildOffenceBaseBuses,
  computeCountAwareGroupCombinedDps,
} from './fullDpsAggregator.js';
import type { GrantedSkillCandidate } from './grantedSkills.js';
import { resolveGemBonuses } from './gemBonus.js';
import type { ModDB } from './modDb.js';
import {
  POE1_MONSTER_ALLY_LIFE_TABLE,
  resolvePoe2MetaGemGroup,
} from './multiPartAndMetaRuntime.js';
import {
  isPoe2CompanionGemId,
  isPoe2DisallowedNonBeastCompanion,
  isPoe2SpectreGemId,
  isPoe2SpectreOrCompanionGemId,
  resolveBoundPoe2SummonGemId,
  resolvePoe2MinionProfile,
  selectedPoe2MinionAction,
  VERISIUM_OCTOPUS,
} from './poe2/poe2SpectreOffence.js';
import { resolveGroupActiveCandidates } from './activeSkillResolver.js';
import { poe2MinionLife } from './poe2/minionLife.js';
import { squirePartLabel } from './poe2/squireRuntime.js';
import { grantedMinionDefault } from './poe2/spiritReservation.js';
import { fixedMinionLimit, resolveMinionLimit } from './minionOffenceEngine.js';
import { isPoe2EnergyMeta, type Poe2EnergyMeta } from './trapMineTotemOffence.js';
import {
  activeSkillGrants,
  findActiveGrant,
  isAllySummonGem,
  isSkillGroupValidForActiveWeaponSet,
  needsActiveGrant,
  POE1_SPECTRE_GEM_IDS,
} from './skillGroupEligibility.js';

export { isAllySummonGem, isEquippedSlotValidForActiveSet, isSkillGroupValidForActiveWeaponSet } from './skillGroupEligibility.js';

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

function localizedItemName(item: Item | undefined, game: GameId): LocalizedText | undefined {
  if (!item) return undefined;
  const name = item.name?.trim();
  const en = name || item.baseName?.trim();
  if (!en) return undefined;
  const unique = item.rarity === 'UNIQUE' && Boolean(name);
  const zh = item.nameZh?.trim() || (unique
    ? lookupUniqueNameZh(en, game)
    : item.baseNameZh?.trim() || lookupBaseNameZh(item.baseName, game)) || en;
  const zhTw = item.nameZhTw?.trim() || (unique
    ? lookupUniqueNameZhTw(en, game) || getLocaleOverlay(game, 'zh-TW')?.uniques?.[en]
    : item.baseNameZhTw?.trim() || lookupBaseNameZhTw(item.baseName, game));
  return {
    en,
    zh,
    ...(zhTw ? { zhTw } : {}),
  };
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

function isAscendancyGemDef(def: GemDefinition): boolean {
  return (
    def.id.toLowerCase().includes('ascendancy') ||
    Boolean(def.altIds?.some((id) => /ascendancy/i.test(id)))
  );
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
    return localizedItemName(item, build.game) ?? { en: grant.sourceLabel, zh: grant.sourceLabel };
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
  db?: ModDB,
): number {
  if (!isConfiguredActive) return 0;
  if (gem.count === 0) return 0;
  const cap = fixedMinionLimit(def.id, db);
  if (gem.count !== undefined && Number.isFinite(gem.count) && gem.count >= 1) {
    return Math.min(Math.floor(gem.count), cap ?? Infinity);
  }
  if (cap !== undefined) return cap;
  if (build.game === 'poe2' && (gem.fromItem || def.skillData?.requiresItemSource)) {
    const granted = grantedMinionDefault(def, gem.level || 20);
    if (granted !== undefined && granted > 0) return Math.floor(granted);
  }
  const limit = def.levelScaling?.[gem.level]?.compiledMods?.find(
    mod => mod.type === 'BASE' && mod.name === def.minionBase?.limitStat,
  )?.value;
  if (typeof limit === 'number' && limit > 0) return Math.max(1, Math.floor(limit));
  if (def.minionBase?.baseLimit && def.minionBase.baseLimit > 0) {
    return Math.max(1, Math.floor(def.minionBase.baseLimit));
  }
  if (def.id === 'poe2_skyfall') {
    const profile = resolvePoe2MinionProfile(gem);
    return Math.max(1, resolveMinionLimit(profile?.baseLimit ?? 0, profile?.limitStat, db));
  }
  return 1;
}

/**
 * Discovers all active ally entities on `build.activeWeaponSet` across mounted enabled
 * `SkillGroup`s and unmounted active item/ascendancy/passive grants.
 */
export function detectActiveAllyCandidates(
  build: Build,
  opts?: {
    allocatedNodes?: readonly PassiveNode[];
    db?: ModDB;
    hasEnergyTrigger?: (group: SkillGroup, index: number) => boolean;
  },
): DetectedAllyCandidate[] {
  const allocatedNodes = opts?.allocatedNodes;
  const db = opts?.db;
  const activeGrants = activeSkillGrants(build, allocatedNodes, db);

  const candidates: DetectedAllyCandidate[] = [];
  const mountedGrantKeys = new Set<string>();

  for (const group of build.skills) {
    if (!isSkillGroupValidForActiveWeaponSet(build, group, allocatedNodes, db, activeGrants)) continue;

    const { effectiveActiveCandidates } = resolveGroupActiveCandidates(build, group);
    let meta: ReturnType<typeof resolvePoe2MetaGemGroup> | undefined;

    for (const gem of group.gems) {
      if (!gem.enabled) continue;
      const rawDef = getGemById(build.game, gem.gemId);
      const effectiveGemId =
        build.game === 'poe2' ? (resolveBoundPoe2SummonGemId(gem) ?? gem.gemId) : gem.gemId;
      const def = getGemById(build.game, effectiveGemId) ?? rawDef;
      if (!def || def.category !== 'active') continue;

      if (!isAllySummonGem(build.game, def, gem)) continue;
      // Address effects in the same order as the offence kernel, including Vaal pairs.
      const activeSkillIndex = effectiveActiveCandidates.findIndex(entry =>
        entry.inst.instanceId === gem.instanceId &&
        (entry.def.id === def.id || entry.def.id === gem.gemId)) + 1;

      if (build.game === 'poe2' && !gem.fromItem) {
        meta ??= resolvePoe2MetaGemGroup(group, id => getGemById('poe2', id), db ? {
          db,
          movementSpeedMod: Math.max(0, db.calcStatTotal('MovementSpeed') / 100),
          actionSpeedMod: calcActionSpeedMod(db, 'poe2'),
        } : undefined);
        if (isPoe2EnergyMeta(meta) && meta.payloadActives.some(({ inst }) => inst === gem)) {
          const hasEnergyTrigger = opts?.hasEnergyTrigger?.(group, activeSkillIndex) ??
            canGenerateEnergyDuringSetup(build, group, meta, db);
          if (!hasEnergyTrigger) continue;
        }
      }

      const granted = needsActiveGrant(group, gem);
      const grant = granted
        ? findActiveGrant(build, group, gem, activeGrants)
        : activeGrants.find(
            (g) =>
              (g.alreadyLinkedGroupId === group.id ||
                (!g.alreadyLinkedGroupId && g.sourceKind === 'ascendancy')) &&
              (g.gem?.id === def.id || g.gem?.id === gem.gemId),
          );
      if (granted && !grant) continue;
      if (grant) mountedGrantKeys.add(grant.key);

      const isSpectre = isSpectreAllyGem(build.game, def, gem.gemId);
      const isCompanion = isCompanionAllyGem(build.game, def, gem);
      const isSquire = build.game === 'poe2' && isPoe2SquireGem(gem);
      const isConfiguredActive =
        build.game === 'poe2' ? isPoe2SpectreOrCompanionConfigured(gem, def) : true;

      const sourceKind = grant?.sourceKind ?? (isAscendancyGemDef(def) ? 'ascendancy' : 'gem');
      const sourceLabel = grant && resolveGrantSourceLabel(build, grant);
      const grantKey = grant?.key;
      const estimatedCount = estimateQuickAllyCount(build, gem, def, isConfiguredActive, db);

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
          (isSquire || activeSkillIndex === (group.mainActiveSkillIndex ?? 1)),
        includeInFullDps: Boolean(group.includeInFullDps) &&
          (build.game === 'poe2' || activeSkillIndex === (group.mainActiveSkillIndex ?? 1)),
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
      ...(grant.sourceItemId ? { sourceItemId: grant.sourceItemId } : {}),
      ...(grant.weaponSets ? { weaponSets: grant.weaponSets } : {}),
      gems: [virtualGem],
    };
    const isSpectre = isSpectreAllyGem(build.game, def, def.id);
    const isCompanion = isCompanionAllyGem(build.game, def, virtualGem);
    const isConfiguredActive =
      build.game === 'poe2' ? isPoe2SpectreOrCompanionConfigured(virtualGem, def) : true;
    const estimatedCount = estimateQuickAllyCount(build, virtualGem, def, isConfiguredActive, db);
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

function canGenerateEnergyDuringSetup(
  build: Build,
  group: SkillGroup,
  meta: Poe2EnergyMeta,
  db?: ModDB,
): boolean {
  const data = meta.metaDef?.skillData;
  const needsMelee = data?.energyPerPowerOnMeleeHit !== undefined;
  const gainsOnCrit = data?.energyPerPowerOnCrit !== undefined;
  const gainsOnShock = data?.energyPerPowerOnShock !== undefined;
  if (gainsOnCrit && !gainsOnShock && !needsMelee && db?.flag('NeverCrit')) return false;
  if (meta.estimatedTriggerRate > 0) return true;
  const spellslinger = isSpellslingerMeta(meta.metaDef);
  const cost = spellslinger ? spellslingerPayloadCosts(meta).reduce((total, cost) => total + cost, 0) :
    meta.energy.energyCostTotal;
  if (cost <= 0 || cost > (meta.energy.capacity ?? Infinity)) return false;
  if (!spellslinger && !needsMelee && !gainsOnCrit && !gainsOnShock) return false;
  // Setup runs before offence, so use eligible source skills here. The final
  // ally pass checks their calculated hit, ailment, or cast rates.
  for (const { def } of poe2EnergySourceCandidates(build, group, spellslinger, db)) {
    if (spellslinger || (def.hit !== false && (def.modFlags & (ModFlag.Attack | ModFlag.Spell)) !== 0 &&
        (!needsMelee || def.skillTypes?.includes('Melee') || def.tags.includes('melee')))) return true;
  }
  return false;
}

export interface DetectedAllyPresence {
  autoDetectedAllyCount: number;
  autoSources: LocalizedText[];
  hasCompanionActive: boolean;
}

export function summarizeAllyPresence(
  build: Build,
  allies: readonly Pick<CalcAllySummary, 'activeCount' | 'name'>[],
  hasCompanionActive: boolean,
  allowConfiguredMinionFallback = true,
): DetectedAllyPresence {
  const cfg = build.config;
  let autoDetectedAllyCount = 0;
  const autoSources: LocalizedText[] = [];
  const seenSourceNames = new Set<string>();
  const pushSource = (label: LocalizedText) => {
    const key = label.en.trim().toLowerCase();
    if (!key || seenSourceNames.has(key)) return;
    seenSourceNames.add(key);
    autoSources.push(label);
  };

  for (const ally of allies) {
    if (ally.activeCount <= 0) continue;
    autoDetectedAllyCount += ally.activeCount;
    pushSource(ally.name);
  }

  if ((cfg.importedPartyMods?.length ?? 0) > 0) {
    autoDetectedAllyCount += 1;
    pushSource({ en: 'Party Member', zh: '队伍成员', zhTw: '隊伍成員' });
  }

  const rawCfgMinions = Number(
    cfg.rawInputs?.multiplierSummonedMinion ?? cfg.rawInputs?.multiplierMinionsInPresence ?? 0,
  );
  const cfgMinionCount = Number.isFinite(rawCfgMinions) ? Math.max(0, Math.floor(rawCfgMinions)) : 0;
  if (allowConfiguredMinionFallback && autoDetectedAllyCount === 0 && cfgMinionCount > 0) {
    autoDetectedAllyCount = cfgMinionCount;
    pushSource({ en: 'Summoned Minions', zh: '召唤生物', zhTw: '召喚物' });
  }
  return { autoDetectedAllyCount, autoSources, hasCompanionActive };
}

export function applyAllyPresenceOverrides(
  build: Build,
  { autoDetectedAllyCount, autoSources, hasCompanionActive }: DetectedAllyPresence,
): CalcAllyPresenceState {
  const cfg = build.config;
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

/** Resolves and publishes the presence conditions used by defence and offence. */
export function resolveAllyPresenceState(
  build: Build,
  db: ModDB,
  allocatedNodes?: readonly PassiveNode[],
  reconciledAllies?: DetectedAllyPresence,
): CalcAllyPresenceState {
  let detected = reconciledAllies;
  if (!detected) {
    const candidates = detectActiveAllyCandidates(build, { allocatedNodes, db });
    const configured = candidates.filter(cand => cand.isConfiguredActive);
    const estimatedAllies = configured.map(cand => ({
      activeCount: Math.max(0, cand.estimatedCount),
      name: cand.def.name,
    }));
    detected = summarizeAllyPresence(build, estimatedAllies, configured.some(cand => cand.isCompanion), candidates.length === 0);
  }
  const presence = applyAllyPresenceOverrides(build, detected);
  db.setMultiplier('NearbyAlly', presence.effectiveNearbyAllies);
  db.setStat('NearbyAlly', presence.effectiveNearbyAllies);
  if (build.game === 'poe2') {
    db.setCondition('HaveCompanion', presence.hasCompanion);
  }
  db.setCondition('CompanionInPresence', presence.companionInPresence);
  return presence;
}

function resolveAllyKind(cand: DetectedAllyCandidate): CalcAllyKind {
  if (cand.isSpectre) return 'spectre';
  if (cand.sourceKind === 'item') return 'itemMinion';
  if (cand.isCompanion) return 'companion';
  if (cand.sourceKind === 'ascendancy') return 'ascendancyMinion';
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
  const cap = fixedMinionLimit(cand.effectiveGemId, playerDb, minionDb);
  if (cap !== undefined) return cap;
  const profile = cand.effectiveGemId === 'poe2_skyfall'
    ? resolvePoe2MinionProfile({ ...cand.gem, gemId: cand.effectiveGemId }, cand.def.minionBase, effectiveLevel)
    : cand.def.minionBase;
  const combined = resolveMinionLimit(profile?.baseLimit ?? 0, profile?.limitStat, playerDb, minionDb);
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
  runicWard?: number;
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
  actorLevel?: number;
  damageTakenModPct?: number;
} {
  const clampedGemLevel = clamp(Math.floor(effectiveLevel), 1, 40);
  const idLower = cand.effectiveGemId.toLowerCase();
  const isSquire = build.game === 'poe2' && isPoe2SquireGem(cand.gem);

  let life: number;
  let baseEsFromLife: number;
  let actorLevel: number;
  let armourMult = 0;
  let evasionMult = 0;
  let baseResists: readonly [number, number, number, number] =
    build.game === 'poe1' ? [40, 40, 40, 20] : [0, 0, 0, 0];

  if (build.game === 'poe2') {
    actorLevel = isSquire ? Math.max(1, build.level - 1) : clamp(clampedGemLevel * 2, 1, 100);
    ({ life, baseEsFromLife } = poe2MinionLife({ ...cand.gem, gemId: idLower }, clampedGemLevel, minionDb));
    const poe2Monster = getPoe2SpectreMonsterData(catalogEntry?.id ?? cand.gem.skillMinion);
    if (poe2Monster) {
      armourMult = poe2Monster.armour ?? 0;
      evasionMult = poe2Monster.evasion ?? 0;
      baseResists =
        cand.isCompanion && poe2Monster.cResists ? poe2Monster.cResists : poe2Monster.res;
    } else if (catalogEntry) {
      armourMult = catalogEntry.armourMult ?? 0;
      evasionMult = catalogEntry.evasionMult ?? 0;
      baseResists =
        (cand.isCompanion ? catalogEntry.companionResistances : undefined) ??
        catalogEntry.resistances ??
        baseResists;
    } else if (idLower === 'poe2_skyfall') {
      const octopus = VERISIUM_OCTOPUS;
      evasionMult = octopus.evasion;
      baseResists = [octopus.fireResist, octopus.coldResist, octopus.lightningResist, octopus.chaosResist];
    } else if (idLower === 'poe2_skeletalbrute' || idLower === 'poe2_skeletalwarrior') {
      armourMult = 1.0;
    }
  } else {
    actorLevel = resolvePoe1ActorLevel(cand.def, clampedGemLevel);
    const baseTableLife = POE1_MONSTER_ALLY_LIFE_TABLE[actorLevel - 1] ?? 1478;
    let lifeMult = 1;
    let esPct = 0;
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
    const baseLife = Math.max(1, Math.floor(baseTableLife * lifeMult));
    baseEsFromLife = Math.floor(baseLife * Math.max(0, esPct));
    const lifeFlat = finiteOrZero(minionDb.sum('BASE', 'Life'));
    const lifeInc = finiteOrZero(minionDb.sum('INC', 'Life'));
    const lifeMore = finiteOrZero(minionDb.more('Life'));
    life = Math.max(
      1,
      Math.round((baseLife + lifeFlat) * Math.max(0.01, 1 + lifeInc / 100) * Math.max(0.01, lifeMore)),
    );
  }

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

  const monsterIndex = clamp(actorLevel, 1, 100) - 1;
  const baseArmour = isSquire ? POE2_MONSTER_ARMOUR[monsterIndex] ?? 0
    : armourMult > 0 ? Math.round((10 + actorLevel * 12) * armourMult) : 0;
  const armourFlat = baseArmour + finiteOrZero(minionDb.sum('BASE', 'Armour'));
  const armourInc = finiteOrZero(minionDb.sum('INC', 'Armour'));
  const armourMore = finiteOrZero(minionDb.more('Armour'));
  const armour = Math.max(
    0,
    Math.round(armourFlat * Math.max(0, 1 + armourInc / 100) * Math.max(0, armourMore)),
  );

  const baseEvasion = isSquire ? POE2_MONSTER_EVASION[monsterIndex] ?? 0
    : evasionMult > 0 ? Math.round((10 + actorLevel * 8) * evasionMult) : 0;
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

  const wardFlat = finiteOrZero(minionDb.sum('BASE', ['Ward', 'RunicWard']));
  const wardInc = finiteOrZero(minionDb.sum('INC', ['Ward', 'RunicWard']));
  const wardMore = finiteOrZero(minionDb.more(['Ward', 'RunicWard']));
  const wardTotalExtra = finiteOrZero(minionDb.sum('BASE', 'WardTotal'));
  const runicWard = build.game === 'poe2'
    ? Math.max(0, Math.round(wardFlat * Math.max(0, 1 + wardInc / 100) * Math.max(0, wardMore) + wardTotalExtra))
    : 0;

  const totalPool = life + energyShield + runicWard;
  const toughnessLifeInc = minionDb.flag('SquireLifeAppliesToToughness') ?
    finiteOrZero(minionDb.sum('INC', 'Life', 0, KeywordFlag.Minion)) : 0;
  const toughnessDamageTakenMult = 1 / Math.max(0.1, 1 + toughnessLifeInc / 100);
  // Keep effective pool/max-hit finite under extreme 100%-less mitigation while
  // letting generic damageTakenModPct report the exact unclamped reduction (-100%).
  const MIN_FINITE_TAKEN_MULT = 0.05;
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
      (1 - mitigationPct / 100) * Math.max(0, 1 + takenInc / 100) * Math.max(0, takenMore) * toughnessDamageTakenMult;
    return Math.max(MIN_FINITE_TAKEN_MULT, rawMult);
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
    totalPool / Math.max(MIN_FINITE_TAKEN_MULT, avgMitigationMult * (1 - avgBlockAvoid)),
  );
  const genericDamageTakenMult =
    Math.max(0, 1 + finiteOrZero(minionDb.sum('INC', 'DamageTaken')) / 100) *
    Math.max(0, finiteOrZero(minionDb.more('DamageTaken'))) *
    toughnessDamageTakenMult;

  return {
    life,
    energyShield,
    ...(runicWard > 0 ? { runicWard } : {}),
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
    ...(isSquire ? {
      actorLevel,
      damageTakenModPct: Math.round((genericDamageTakenMult - 1) * 100),
    } : {}),
  };
}

/**
 * Computes per-ally offence, defence, reservation, support, and monster-picker summaries
 * for all active ally entities on `build.activeWeaponSet`.
 */
export interface AllySummariesResult {
  allies: CalcAllySummary[];
  alliesFullDps: number;
  alliesArmyDps: number;
  hasCompanionActive: boolean;
}

export function computeAllySummaries(
  build: Build,
  setup: CalcSetupResult,
  def: CalcDefenceResult,
  mainOffence?: CalcOffenceOutput,
): CalcAllySummary[] {
  return computeAllySummariesAndAggregates(build, setup, def, mainOffence).allies;
}

export function computeAllySummariesAndAggregates(
  build: Build,
  setup: CalcSetupResult,
  def: CalcDefenceResult,
  _mainOffence?: CalcOffenceOutput,
): AllySummariesResult {
  let offenceContext: {
    baseBuses: ReturnType<typeof buildOffenceBaseBuses>;
    squireBridge: ReturnType<typeof activeSquireBridge>;
  } | undefined;
  const getOffenceContext = () => offenceContext ??= {
    baseBuses: { ...buildOffenceBaseBuses(build, setup.db, setup.auraMinionDb, setup.auraEnemyDb), activation: setup.activation },
    squireBridge: activeSquireBridge(build),
  };
  const candidates = detectActiveAllyCandidates(build, {
    allocatedNodes: setup.allAllocatedNodeDefs,
    db: setup.db,
    hasEnergyTrigger: (group, index) => {
      const activation = groupActivation(setup.activation, group.id, index);
      if (activation?.cadence.kind === 'trigger') return activation.usable && activation.cadence.triggerHz > 0;
      const { baseBuses, squireBridge } = getOffenceContext();
      const { offence } = computeGroupOffence(build, baseBuses, def.defence, { ...group, mainActiveSkillIndex: index },
        setup.uniqueGearResult, setup.activePower, squireBridge.bridgedSupports,
        setup.preUniqueRes, def.postUniqueRes, setup.expandPoe2LocalRunes);
      return (offence.triggerRate ?? 0) > 0;
    },
  });
  if (candidates.length === 0) return { allies: [], alliesFullDps: 0, alliesArmyDps: 0, hasCompanionActive: false };

  const { baseBuses, squireBridge } = getOffenceContext();

  const summaries: CalcAllySummary[] = [];
  const armyEntries: Array<{ res: ReturnType<typeof computeGroupOffence>; activeCount: number }> = [];
  const includedEntries: Array<{ res: ReturnType<typeof computeGroupOffence>; activeCount: number }> = [];
  let hasCompanionActive = false;

  for (const cand of candidates) {
    const isSquire = build.game === 'poe2' && isPoe2SquireGem(cand.gem);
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
      isSquire || cand.activeSkillIndex === (cand.group.mainActiveSkillIndex ?? 1)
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
      false,
      undefined,
      { preferMinionActor: true },
    );

    const minionMeta = getMainSkillMinionBreakdownMeta(groupRes.offence);
    const minionDb = minionMeta?.minionDb ?? baseBuses.minionDb.clone();
    const skillDb = minionMeta?.skillDb ?? baseBuses.playerDb;

    const minionContext = minionDb.getEvalContext();
    const gemLevel = isSquire
      ? minionContext.stats.SquireGemLevel ?? (cand.gem.level + resolveGemBonuses(cand.def, baseBuses.playerDb, []).levelBonus)
      : groupRes.offence.mainSkillLevel || cand.gem.level || 20;
    const effectiveLevel = clamp(
      Math.floor(gemLevel),
      1,
      40,
    );

    const resolvedCount = minionMeta
      ? Math.max(0, Math.floor(finiteOrZero(groupRes.activeCount)))
      : Math.max(0, cand.estimatedCount);
    const activeCount = Math.min(resolvedCount, fixedMinionLimit(cand.effectiveGemId, skillDb, minionDb) ?? Infinity);
    // Item-granted companions can have the display kind 'itemMinion'.
    if (cand.isCompanion && activeCount > 0) hasCompanionActive = true;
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
    const totalDps = hasMinionOffence && activeCount > 0
      ? computeCountAwareGroupCombinedDps(build.game, groupRes, activeCount)
      : 0;
    if (hasMinionOffence && activeCount > 0) {
      armyEntries.push({ res: groupRes, activeCount });
      if (cand.includeInFullDps) {
        includedEntries.push({ res: groupRes, activeCount });
      }
    }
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
    const poe2Action =
      build.game === 'poe2'
        ? selectedPoe2MinionAction({ ...cand.gem, gemId: cand.effectiveGemId }, effectiveLevel)
        : undefined;
    const mounted = isSquire && minionContext.stats.SquireGemLevel
      ? cand.group.gems.find(gem => gem.instanceId === groupRes.offence.mainSkillGemInstanceId && !isPoe2SquireGem(gem))
      : undefined;
    const mountedDef = mounted && (getGemById('poe2', minionContext.skillId ?? '') ?? getGemById('poe2', mounted.gemId));
    const mountedSkillParts = mountedDef?.parts?.map(({ index, name }) => ({
      index, label: squirePartLabel(name, mountedDef.name, index),
    }));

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
      ...(isSquire && minionContext.stats.SquireGemLevel ? {
        str: minionContext.stats.Str,
        dex: minionContext.stats.Dex,
        int: minionContext.stats.Int,
        maxPowerCharges: minionContext.stats.PowerChargesMax,
        maxFrenzyCharges: minionContext.stats.FrenzyChargesMax,
        maxEnduranceCharges: minionContext.stats.EnduranceChargesMax,
      } : {}),
      ...(mounted && mountedDef ? {
        mountedSkillName: groupRes.offence.mainSkillName,
        mountedSkillGemId: mountedDef.id,
        mountedSkillGemInstanceId: mounted.instanceId,
        ...(typeof groupRes.offence.mainSkillLevel === 'number'
          ? { mountedSkillEffectiveLevel: groupRes.offence.mainSkillLevel }
          : {}),
        mountedSkillParts,
        mountedSkillPartIndex: Number(minionContext.skillPart ?? 1),
      } : {}),
      supportGems,
      ...(monsterMods && monsterMods.length > 0 ? { monsterMods: [...monsterMods] } : {}),
      ...(poe2Action?.staticStats
        ? {
            staticStats: poe2Action.staticStats,
            healPerSecond: round2(poe2Action.staticStats.lifeRegenerationPerMinute / 60),
          }
        : {}),
    });
  }

  return {
    allies: summaries,
    alliesFullDps: aggregateGroupCombinedDps(build.game, includedEntries),
    alliesArmyDps: aggregateGroupCombinedDps(build.game, armyEntries),
    hasCompanionActive,
  };
}

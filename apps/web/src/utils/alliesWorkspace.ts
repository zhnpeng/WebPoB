import {
  isSlotActiveForWeaponSet,
  KeywordFlag,
  type Build,
  type CalcAllyKind,
  type CalcAllySummary,
  type CalcOutput,
  type DamageType,
  type EquipmentSlotId,
  type GemDefinition,
  type GemInstance,
  type Locale,
  type LocalizedText,
  type Mod,
  type SkillGroup,
} from '@webpob/core';
import {
  findSpectreCompanionEntry,
  getGemById,
  getGemsForGame,
  getSpectreCompanionCatalog,
} from '@webpob/data';
import {
  discoverGrantedSkills,
  parseModLines,
  reconcileGrantedSkillGroups,
  type GrantedSkillCandidate,
} from '@webpob/calc';
import {
  localizeStatLine,
  localizeText,
  normalizeStatLineToEn,
  uiText,
} from '@webpob/i18n';
import {
  applySpectreOrCompanionSelection,
  getSpectreSelectorKind,
  resolveSelectedSpectreOrCompanion,
} from './skillsDpsAndSpectre';

export interface AllyPresenceUiState {
  explicitNearby: number | undefined;
  autoDetectedCount: number;
  hasPartyMods: boolean;
  isAutoActive: boolean;
  effectiveCount: number;
  checked: boolean;
  canResetToAuto: boolean;
  autoSources: LocalizedText[];
  companionExplicit: boolean | undefined;
  companionChecked: boolean;
  isCompanionAutoDefault: boolean;
}

/**
 * Strips PoE 2 bracketed markup (`[Key|Display]`, `[Key]`, `<tag>{Display}`)
 * from any string before rendering in UI.
 */
export function stripPoEMarkup(text: string): string {
  return text
    .replace(/<[a-z_]+>\{([^}]+)\}/gi, '$1')
    .replace(/\[(?:[^|\]]+\|)([^\]]+)\]/g, '$1')
    .replace(/\[([A-Za-z][A-Za-z0-9_]*)\]/g, '$1')
    .trim();
}

export function localizeCleanText(text: LocalizedText | undefined, locale: Locale): string {
  if (!text) return '';
  return stripPoEMarkup(localizeText(text, locale));
}

export function formatAllyNumber(value: number, decimals = 0): string {
  if (!Number.isFinite(value)) return '0';
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (abs >= 100_000) return `${(value / 1_000).toFixed(1)}k`;
  if (abs >= 10_000 && decimals === 0) return `${(value / 1_000).toFixed(1)}k`;
  if (decimals > 0) return value.toFixed(decimals);
  return Math.round(value).toLocaleString('en-US');
}

export function formatAllyKindLabel(kind: CalcAllyKind, locale: Locale): string {
  switch (kind) {
    case 'companion':
      return uiText(locale, '野兽伙伴', 'Beast Companion', '野獸夥伴');
    case 'spectre':
      return uiText(locale, '灵体', 'Spectre', '幽魂');
    case 'itemMinion':
      return uiText(locale, '装备召唤物', 'Item Minion', '裝備召喚物');
    case 'ascendancyMinion':
      return uiText(locale, '升华召唤物', 'Ascendancy Minion', '昇華召喚物');
    case 'minion':
    default:
      return uiText(locale, '召唤生物', 'Minion', '召喚生物');
  }
}

export function resolveAllyPresenceUiState(
  build: Build,
  calc?: CalcOutput | null,
): AllyPresenceUiState {
  const cfg = build.config;
  const raw = cfg.rawInputs;
  const rawNearby = raw?.multiplierNearbyAlly;
  const explicitNearby =
    typeof rawNearby === 'number' && Number.isFinite(rawNearby)
      ? Math.max(0, Math.floor(rawNearby))
      : undefined;

  const autoDetectedCount =
    calc?.allyPresence?.autoDetectedAllyCount ??
    calc?.allies?.reduce((sum, ally) => sum + Math.max(1, ally.activeCount || 0), 0) ??
    0;
  const hasPartyMods = (cfg.importedPartyMods?.length ?? 0) > 0;

  const isAutoActive =
    explicitNearby === undefined &&
    (Boolean(calc?.allyPresence?.allyInPresence) || autoDetectedCount > 0 || hasPartyMods);

  const effectiveCount =
    explicitNearby !== undefined
      ? explicitNearby
      : (calc?.allyPresence?.effectiveNearbyAllies ??
          (isAutoActive ? Math.max(1, autoDetectedCount || 1) : 0));

  const checked = effectiveCount >= 1;
  const canResetToAuto = explicitNearby !== undefined && (autoDetectedCount > 0 || hasPartyMods);

  const autoSources: LocalizedText[] =
    calc?.allyPresence?.autoSources && calc.allyPresence.autoSources.length > 0
      ? calc.allyPresence.autoSources
      : [
          ...(calc?.allies ?? []).map((a) => a.name),
          ...(hasPartyMods
            ? [{ en: 'Party Buffs', zh: '队友增益', zhTw: '隊友增益' }]
            : []),
        ];

  const companionExplicit =
    typeof raw?.companionInPresence === 'boolean'
      ? raw.companionInPresence
      : typeof raw?.conditionCompanionInPresence === 'boolean'
        ? raw.conditionCompanionInPresence
        : undefined;

  const companionChecked =
    companionExplicit !== undefined
      ? companionExplicit
      : Boolean(calc?.allyPresence?.companionInPresence ?? calc?.allyPresence?.hasCompanion);

  const isCompanionAutoDefault =
    companionExplicit === undefined &&
    Boolean(calc?.allyPresence?.isCompanionAutoDefault ?? calc?.allyPresence?.hasCompanion);

  return {
    explicitNearby,
    autoDetectedCount,
    hasPartyMods,
    isAutoActive,
    effectiveCount,
    checked,
    canResetToAuto,
    autoSources,
    companionExplicit,
    companionChecked,
    isCompanionAutoDefault,
  };
}

export function nextRawInputsForAllyToggle(
  build: Build,
  calc: CalcOutput | null | undefined,
  nextChecked: boolean,
): Record<string, boolean | number | string> {
  const prevRaw = { ...(build.config.rawInputs ?? {}) };
  const state = resolveAllyPresenceUiState(build, calc);
  if (!nextChecked) {
    delete prevRaw.conditionAllyInPresence;
    return { ...prevRaw, multiplierNearbyAlly: 0 };
  }
  if (state.autoDetectedCount > 0 || state.hasPartyMods) {
    delete prevRaw.multiplierNearbyAlly;
    delete prevRaw.conditionAllyInPresence;
    return prevRaw;
  }
  delete prevRaw.conditionAllyInPresence;
  return { ...prevRaw, multiplierNearbyAlly: 1 };
}

export function toggleAllyInPresenceInBuild(
  build: Build,
  calc: CalcOutput | null | undefined,
  nextChecked: boolean,
): Build {
  return {
    ...build,
    config: {
      ...build.config,
      rawInputs: nextRawInputsForAllyToggle(build, calc, nextChecked),
    },
  };
}

export function setNearbyAlliesCountInBuild(build: Build, rawValue: number | string): Build {
  const numeric = Number(rawValue);
  const clamped = Number.isFinite(numeric)
    ? Math.max(0, Math.min(100, Math.floor(numeric)))
    : 0;
  const prevRaw = { ...(build.config.rawInputs ?? {}) };
  delete prevRaw.conditionAllyInPresence;
  return {
    ...build,
    config: {
      ...build.config,
      rawInputs: {
        ...prevRaw,
        multiplierNearbyAlly: clamped,
      },
    },
  };
}

export function resetAllyInPresenceToAutoInBuild(build: Build): Build {
  const prevRaw = { ...(build.config.rawInputs ?? {}) };
  delete prevRaw.multiplierNearbyAlly;
  delete prevRaw.conditionAllyInPresence;
  return {
    ...build,
    config: {
      ...build.config,
      rawInputs: prevRaw,
    },
  };
}

export function toggleCompanionInPresenceInBuild(build: Build, nextChecked: boolean): Build {
  const prevRaw = { ...(build.config.rawInputs ?? {}) };
  delete prevRaw.conditionCompanionInPresence;
  return {
    ...build,
    config: {
      ...build.config,
      rawInputs: {
        ...prevRaw,
        companionInPresence: nextChecked,
      },
    },
  };
}

export function isAllyGemDefinition(def: GemDefinition | undefined): boolean {
  if (!def || def.category !== 'active') return false;
  if ((def.keywordFlags & KeywordFlag.Minion) !== 0 || Boolean(def.minionBase)) {
    return true;
  }
  if (getSpectreSelectorKind(def) !== null) return true;
  const tagsLower = new Set([
    ...def.tags.map((tag) => tag.toLowerCase()),
    ...(def.skillTypes ?? []).map((st) => st.toLowerCase()),
  ]);
  return (
    tagsLower.has('minion') ||
    tagsLower.has('companion') ||
    tagsLower.has('createsminion') ||
    tagsLower.has('createscompanion')
  );
}

function isSkillGroupOnActiveWeaponSet(build: Build, group: SkillGroup): boolean {
  return (
    isSlotActiveForWeaponSet(group.slot, build.activeWeaponSet, build.game) &&
    (!group.weaponSets?.length || group.weaponSets.includes(build.activeWeaponSet))
  );
}

function resolveGemDefForInstance(build: Build, gem: GemInstance): GemDefinition | undefined {
  const direct = getGemById(build.game, gem.gemId, build.tree.treeVersion);
  if (direct) return direct;
  if (gem.nameSpec) {
    const lower = gem.nameSpec.trim().toLowerCase();
    return getGemsForGame(build.game).find((d) => d.name.en.trim().toLowerCase() === lower);
  }
  return undefined;
}

const KNOWN_ALLY_GRANT_NAME_RE =
  /\b(?:raise spiders|ravenous swarm|tame beast|summon beast|summon spectre|bind spectre|raise spectre|summon skeletons?|raise zombie|animate guardian|animate weapon|summon raging spirit|summon phantasm|summon holy relic|summon reaper|summon chaos golem|summon flame golem|summon ice golem|summon lightning golem|summon stone golem|summon carrion golem|herald of purity|herald of agony|summon spectral wolf|summon wolves|summon spectral tiger|blink arrow|mirror arrow|absolution|dominating blow|skeletal|uneart?h)\b/i;

function isGrantedCandidateAlly(candidate: GrantedSkillCandidate): boolean {
  if (candidate.gem) return isAllyGemDefinition(candidate.gem);
  return KNOWN_ALLY_GRANT_NAME_RE.test(candidate.skillNameRaw);
}

/**
 * Fallback detector used during initial worker hydration (before `calc.allies` arrives)
 * so the `Allies` tab does not flicker or vanish on ally builds.
 */
export function hasActiveAllyInBuildFallback(build: Build): boolean {
  for (const grp of build.skills) {
    if (!grp.enabled || !isSkillGroupOnActiveWeaponSet(build, grp)) continue;
    for (const gm of grp.gems) {
      if (!gm.enabled) continue;
      if (isAllyGemDefinition(resolveGemDefForInstance(build, gm))) {
        return true;
      }
    }
  }
  const grants = discoverGrantedSkills(build);
  return grants.some((grant) => isGrantedCandidateAlly(grant));
}

export function hasAlliesWorkspace(build: Build, calc?: CalcOutput | null): boolean {
  return (
    (calc?.allies?.length ?? 0) > 0 ||
    (build.config.importedPartyMods?.length ?? 0) > 0 ||
    hasActiveAllyInBuildFallback(build)
  );
}

const ZERO_MAX_HIT: Record<DamageType, number> = {
  Physical: 0,
  Fire: 0,
  Cold: 0,
  Lightning: 0,
  Chaos: 0,
};

function inferAllyKind(
  def: GemDefinition | undefined,
  sourceKind: 'gem' | 'item' | 'ascendancy' | 'passive',
): CalcAllyKind {
  if (def) {
    const spectreKind = getSpectreSelectorKind(def);
    if (spectreKind === 'poe2-companion') return 'companion';
    if (spectreKind === 'poe2-spectre' || spectreKind === 'poe1-spectre') return 'spectre';
    const tagsLower = new Set([
      ...def.tags.map((tag) => tag.toLowerCase()),
      ...(def.skillTypes ?? []).map((st) => st.toLowerCase()),
    ]);
    if (tagsLower.has('companion') || tagsLower.has('createscompanion')) return 'companion';
  }
  if (sourceKind === 'item') return 'itemMinion';
  if (sourceKind === 'ascendancy') return 'ascendancyMinion';
  return 'minion';
}

function inferMonsterPickerKind(
  game: Build['game'],
  def: GemDefinition | undefined,
): 'spectre' | 'beast' | undefined {
  if (game !== 'poe2' || !def) return undefined;
  const kind = getSpectreSelectorKind(def);
  if (kind === 'poe2-companion') return 'beast';
  if (kind === 'poe2-spectre') return 'spectre';
  return undefined;
}

/**
 * Primary source is `calc.allies`. When `calc.allies` is temporarily empty/undefined
 * (e.g. during initial worker hydration or with `createEmptyCalcOutput`), synthesizes
 * lightweight deterministic placeholder entries from `build.skills` and granted skills.
 */
export function resolveEffectiveAlliesList(
  build: Build,
  calc?: CalcOutput | null,
): CalcAllySummary[] {
  if (calc?.allies && calc.allies.length > 0) {
    return calc.allies;
  }
  const synthesized: CalcAllySummary[] = [];
  const linkedGroupIds = new Set<string>();

  for (const grp of build.skills) {
    if (!grp.enabled || !isSkillGroupOnActiveWeaponSet(build, grp)) continue;
    const supportGems: CalcAllySummary['supportGems'] = [];
    for (const gm of grp.gems) {
      if (!gm.enabled) continue;
      const def = resolveGemDefForInstance(build, gm);
      if (def?.category === 'support') {
        supportGems.push({
          gemId: def.id,
          name: def.name,
          level: gm.level,
          quality: gm.quality,
        });
      }
    }
    for (const gm of grp.gems) {
      if (!gm.enabled) continue;
      const def = resolveGemDefForInstance(build, gm);
      if (!isAllyGemDefinition(def) || !def) continue;
      linkedGroupIds.add(grp.id);
      const sourceKind: CalcAllySummary['sourceKind'] = gm.fromItem
        ? 'item'
        : grp.source?.startsWith('Ascendancy:')
          ? 'ascendancy'
          : grp.source?.startsWith('Tree:')
            ? 'passive'
            : 'gem';
      const selected = resolveSelectedSpectreOrCompanion(build, gm);
      const item = grp.slot ? build.items[build.equipped[grp.slot] ?? ''] : undefined;
      const sourceLabel: LocalizedText | undefined = item
        ? { en: item.name || item.baseName, zh: item.nameZh || item.name || item.baseName }
        : grp.source
          ? { en: grp.source.replace(/^(?:Item:[^:]+:|Ascendancy:|Tree:)/i, ''), zh: grp.source.replace(/^(?:Item:[^:]+:|Ascendancy:|Tree:)/i, '') }
          : undefined;
      synthesized.push({
        id: `${grp.id}:${gm.instanceId}`,
        groupId: grp.id,
        gemInstanceId: gm.instanceId,
        gemId: def.id,
        name: def.name,
        kind: inferAllyKind(def, sourceKind),
        level: gm.level,
        effectiveLevel: gm.level,
        quality: gm.quality,
        sourceKind,
        ...(sourceLabel ? { sourceLabel } : {}),
        ...(grp.slot ? { slot: grp.slot } : {}),
        activeCount: Math.max(1, gm.count ?? 1),
        includeInFullDps: Boolean(grp.includeInFullDps),
        isMainSkill: grp.id === build.mainSkillGroupId,
        ...(inferMonsterPickerKind(build.game, def)
          ? { monsterPickerKind: inferMonsterPickerKind(build.game, def) }
          : {}),
        ...(selected.rawId ? { selectedMonsterId: selected.rawId } : {}),
        ...(selected.entry ? { selectedMonsterName: selected.entry.name } : {}),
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
        critMultiplier: build.game === 'poe2' ? 200 : 150,
        hitChance: 100,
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
        maxHitTaken: ZERO_MAX_HIT,
        supportGems,
      });
    }
  }

  for (const grant of discoverGrantedSkills(build)) {
    if (grant.alreadyLinkedGroupId && linkedGroupIds.has(grant.alreadyLinkedGroupId)) continue;
    if (!isGrantedCandidateAlly(grant)) continue;
    const item = grant.slot ? build.items[build.equipped[grant.slot] ?? ''] : undefined;
    const sourceNameEn = item ? item.name || item.baseName : grant.sourceLabel;
    const sourceNameZh = item ? item.nameZh || item.name || item.baseName : grant.sourceLabel;
    synthesized.push({
      id: `grant:${grant.key}`,
      grantKey: grant.key,
      gemId: grant.gem?.id ?? grant.skillNameRaw,
      name: grant.gem?.name ??
        grant.skillNameLocalized ?? { en: grant.skillNameRaw, zh: grant.skillNameRaw },
      kind: inferAllyKind(grant.gem, grant.sourceKind),
      level: grant.level,
      effectiveLevel: grant.level,
      quality: 0,
      sourceKind: grant.sourceKind,
      sourceLabel: { en: sourceNameEn, zh: sourceNameZh },
      ...(grant.slot ? { slot: grant.slot } : {}),
      activeCount: 1,
      includeInFullDps: false,
      isMainSkill: false,
      ...(inferMonsterPickerKind(build.game, grant.gem)
        ? { monsterPickerKind: inferMonsterPickerKind(build.game, grant.gem) }
        : {}),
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
      critMultiplier: build.game === 'poe2' ? 200 : 150,
      hitChance: 100,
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
      maxHitTaken: ZERO_MAX_HIT,
      supportGems: [],
    });
  }

  return synthesized;
}

export interface MountedAllyRef {
  build: Build;
  groupId: string;
  gemInstanceId: string;
}

/**
 * Ensures an ally (whether already in `build.skills` or an unmounted item/ascendancy/passive grant)
 * has a mounted `SkillGroup` + primary `GemInstance`, without duplicating existing mounted groups.
 */
export function ensureAllySkillGroupMounted(
  cur: Build,
  ally: CalcAllySummary,
): MountedAllyRef | null {
  const build = reconcileGrantedSkillGroups(cur);

  // 1. Already mounted by explicit groupId
  if (ally.groupId) {
    const existingGroup = build.skills.find((g) => g.id === ally.groupId);
    if (existingGroup) {
      const targetGem =
        (ally.gemInstanceId
          ? existingGroup.gems.find((gm) => gm.instanceId === ally.gemInstanceId)
          : undefined) ??
        existingGroup.gems.find((gm) => gm.gemId === ally.gemId) ??
        existingGroup.gems[0];
      if (targetGem) {
        return { build, groupId: existingGroup.id, gemInstanceId: targetGem.instanceId };
      }
    }
  }

  // 2. Look up matching discovered grant (also handles already-linked groups without duplicating!)
  const grants = discoverGrantedSkills(build);
  const matchedGrant =
    (ally.grantKey ? grants.find((g) => g.key === ally.grantKey) : undefined) ??
    grants.find(
      (g) =>
        (g.gem?.id === ally.gemId || g.skillNameRaw.toLowerCase() === ally.name.en.toLowerCase()) &&
        (!ally.slot || g.slot === ally.slot),
    );

  if (matchedGrant?.alreadyLinkedGroupId) {
    const linkedGroup = build.skills.find((g) => g.id === matchedGrant.alreadyLinkedGroupId);
    if (linkedGroup) {
      const targetGem =
        linkedGroup.gems.find(
          (gm) => gm.gemId === (matchedGrant.gem?.id ?? ally.gemId) || gm.fromItem,
        ) ?? linkedGroup.gems[0];
      if (targetGem) {
        return { build, groupId: linkedGroup.id, gemInstanceId: targetGem.instanceId };
      }
    }
  }

  // 3. Also guard against manually mounted group matching sourceTag + gemId
  const sourceTag =
    matchedGrant?.sourceTag ??
    (ally.sourceKind === 'item'
      ? `Item:${ally.slot ?? 'Weapon 1'}:${ally.sourceLabel?.en ?? ally.name.en}`
      : ally.sourceKind === 'ascendancy'
        ? `Ascendancy:${ally.sourceLabel?.en ?? ally.name.en}`
        : `Tree:${ally.sourceLabel?.en ?? ally.name.en}`);

  const duplicateGroup = build.skills.find(
    (g) =>
      g.source?.trim().toLowerCase() === sourceTag.toLowerCase() &&
      g.gems.some((gm) => gm.gemId === (matchedGrant?.gem?.id ?? ally.gemId)),
  );
  if (duplicateGroup) {
    const targetGem =
      duplicateGroup.gems.find((gm) => gm.gemId === (matchedGrant?.gem?.id ?? ally.gemId)) ??
      duplicateGroup.gems[0];
    if (targetGem) {
      return { build, groupId: duplicateGroup.id, gemInstanceId: targetGem.instanceId };
    }
  }

  // 4. Materialize new granted skill group (use `sg_grant_` only when catalog-backed so
  //    `reconcileGrantedSkillGroups` can safely track its level without pruning uncatalogued item pets)
  const slug = (ally.grantKey ?? ally.gemId)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  const idPrefix = matchedGrant?.gem ? 'sg_grant_' : 'sg_ally_';
  let groupId = `${idPrefix}${slug || 'ally'}`;
  let suffix = 1;
  while (build.skills.some((g) => g.id === groupId)) {
    groupId = `${idPrefix}${slug || 'ally'}_${suffix++}`;
  }
  const gemInstanceId = `g_${groupId}_0`;

  const newGem: GemInstance = {
    instanceId: gemInstanceId,
    gemId: matchedGrant?.gem?.id ?? ally.gemId,
    level: Math.max(1, Math.min(40, matchedGrant?.level ?? ally.level ?? 20)),
    quality: Math.max(0, Math.min(30, ally.quality ?? 0)),
    enabled: true,
    fromItem: ally.sourceKind === 'item',
    ...(matchedGrant?.skillIdAttr ? { skillIdAttr: matchedGrant.skillIdAttr } : {}),
    count: Math.max(1, ally.activeCount || 1),
  };

  const newGroup: SkillGroup = {
    id: groupId,
    label: matchedGrant?.skillNameRaw ?? ally.name.en,
    enabled: true,
    source: sourceTag,
    ...(matchedGrant?.slot ?? ally.slot ? { slot: (matchedGrant?.slot ?? ally.slot) as EquipmentSlotId } : {}),
    ...(matchedGrant?.weaponSets ? { weaponSets: matchedGrant.weaponSets } : {}),
    includeInFullDps: ally.includeInFullDps,
    gems: [newGem],
  };

  return {
    build: {
      ...build,
      skills: [...build.skills, newGroup],
    },
    groupId,
    gemInstanceId,
  };
}

export function updateAllyCountInBuild(
  build: Build,
  ally: CalcAllySummary,
  nextCount: number,
): Build {
  const clamped = Math.max(1, Math.min(100, Math.floor(Number.isFinite(nextCount) ? nextCount : 1)));
  const mounted = ensureAllySkillGroupMounted(build, ally);
  if (!mounted) return build;
  return {
    ...mounted.build,
    skills: mounted.build.skills.map((grp) =>
      grp.id !== mounted.groupId
        ? grp
        : {
            ...grp,
            gems: grp.gems.map((gm) =>
              gm.instanceId !== mounted.gemInstanceId ? gm : { ...gm, count: clamped },
            ),
          },
    ),
  };
}

export function toggleAllyFullDpsInBuild(
  build: Build,
  ally: CalcAllySummary,
  include: boolean,
): Build {
  const mounted = ensureAllySkillGroupMounted(build, ally);
  if (!mounted) return build;
  return {
    ...mounted.build,
    skills: mounted.build.skills.map((grp) =>
      grp.id !== mounted.groupId ? grp : { ...grp, includeInFullDps: include },
    ),
  };
}

export function setAllyAsMainSkillInBuild(build: Build, ally: CalcAllySummary): Build {
  const mounted = ensureAllySkillGroupMounted(build, ally);
  if (!mounted) return build;
  return {
    ...mounted.build,
    mainSkillGroupId: mounted.groupId,
  };
}

export function selectAllyMonsterInBuild(
  build: Build,
  ally: CalcAllySummary,
  monsterId: string | null,
): Build {
  const mounted = ensureAllySkillGroupMounted(build, ally);
  if (!mounted) return build;
  const updated = applySpectreOrCompanionSelection(
    mounted.build,
    mounted.groupId,
    mounted.gemInstanceId,
    monsterId,
  );
  // Ensure `skillMinionSkill` is reset cleanly on monster change
  return {
    ...updated,
    skills: updated.skills.map((grp) =>
      grp.id !== mounted.groupId
        ? grp
        : {
            ...grp,
            gems: grp.gems.map((gm) => {
              if (gm.instanceId !== mounted.gemInstanceId) return gm;
              const next = { ...gm };
              delete next.skillMinionSkill;
              return next;
            }),
          },
    ),
  };
}

export function selectAllyMinionSkillIndexInBuild(
  build: Build,
  ally: CalcAllySummary,
  skillIndex: number,
): Build {
  const mounted = ensureAllySkillGroupMounted(build, ally);
  if (!mounted) return build;
  const normalizedIdx = Math.max(1, Math.floor(Number.isFinite(skillIndex) ? skillIndex : 1));
  return {
    ...mounted.build,
    skills: mounted.build.skills.map((grp) =>
      grp.id !== mounted.groupId
        ? grp
        : {
            ...grp,
            gems: grp.gems.map((gm) =>
              gm.instanceId !== mounted.gemInstanceId
                ? gm
                : { ...gm, skillMinionSkill: normalizedIdx },
            ),
          },
    ),
  };
}

export interface AddPartyBuffResult {
  build: Build;
  addedCount: number;
  unrecognizedLines: string[];
}

export function addPartyBuffLinesToBuild(build: Build, rawText: string): AddPartyBuffResult {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) {
    return { build, addedCount: 0, unrecognizedLines: [] };
  }
  const parsedMods: Mod[] = [];
  const unrecognizedLines: string[] = [];

  for (const line of lines) {
    const normalized = normalizeStatLineToEn(line, build.game);
    const mods = parseModLines([normalized], 'Party', { game: build.game });
    if (mods.length === 0) {
      unrecognizedLines.push(line);
      continue;
    }
    for (const mod of mods) {
      parsedMods.push({ ...mod, source: 'Party' });
    }
  }

  if (parsedMods.length === 0) {
    return { build, addedCount: 0, unrecognizedLines };
  }

  return {
    build: {
      ...build,
      config: {
        ...build.config,
        importedPartyMods: [...(build.config.importedPartyMods ?? []), ...parsedMods],
      },
    },
    addedCount: parsedMods.length,
    unrecognizedLines,
  };
}

export function clearPartyBuffsInBuild(build: Build): Build {
  return {
    ...build,
    config: {
      ...build.config,
      importedPartyMods: undefined,
    },
  };
}

const MOD_NAME_LABELS: Readonly<Record<string, readonly [string, string, string]>> = {
  Damage: ['伤害', 'Damage', '傷害'],
  PhysicalDamage: ['物理伤害', 'Physical Damage', '物理傷害'],
  FireDamage: ['火焰伤害', 'Fire Damage', '火焰傷害'],
  ColdDamage: ['冰霜伤害', 'Cold Damage', '冰冷傷害'],
  LightningDamage: ['闪电伤害', 'Lightning Damage', '閃電傷害'],
  ChaosDamage: ['混沌伤害', 'Chaos Damage', '混沌傷害'],
  ElementalDamage: ['元素伤害', 'Elemental Damage', '元素傷害'],
  Speed: ['攻击与施法速度', 'Attack & Cast Speed', '攻擊與施放速度'],
  AttackSpeed: ['攻击速度', 'Attack Speed', '攻擊速度'],
  CastSpeed: ['施法速度', 'Cast Speed', '施放速度'],
  MovementSpeed: ['移动速度', 'Movement Speed', '移動速度'],
  CritChance: ['暴击率', 'Critical Strike Chance', '暴擊率'],
  CritMultiplier: ['暴击伤害加成', 'Critical Multiplier', '暴擊傷害加成'],
  Accuracy: ['命中值', 'Accuracy Rating', '命中值'],
  Life: ['最大生命', 'Maximum Life', '最大生命'],
  LifeRegen: ['每秒生命回复', 'Life Regeneration', '每秒生命回復'],
  LifeRegenPercent: ['每秒生命回复 %', 'Life Regeneration %', '每秒生命回復 %'],
  EnergyShield: ['能量护盾', 'Energy Shield', '能量護盾'],
  Armour: ['护甲', 'Armour', '護甲'],
  Evasion: ['闪避值', 'Evasion Rating', '閃避值'],
  FireResist: ['火焰抗性', 'Fire Resistance', '火焰抗性'],
  ColdResist: ['冰霜抗性', 'Cold Resistance', '冰冷抗性'],
  LightningResist: ['闪电抗性', 'Lightning Resistance', '閃電抗性'],
  ChaosResist: ['混沌抗性', 'Chaos Resistance', '混沌抗性'],
  ElementalResist: ['全元素抗性', 'All Elemental Resistances', '全部元素抗性'],
  FireResistMax: ['最大火焰抗性', 'Max Fire Resistance', '最大火焰抗性'],
  ColdResistMax: ['最大冰霜抗性', 'Max Cold Resistance', '最大冰冷抗性'],
  LightningResistMax: ['最大闪电抗性', 'Max Lightning Resistance', '最大閃電抗性'],
  ChaosResistMax: ['最大混沌抗性', 'Max Chaos Resistance', '最大混沌抗性'],
  PhysicalDamageReduction: ['物理伤害减免', 'Physical Damage Reduction', '物理傷害減免'],
  AreaOfEffect: ['效果区域', 'Area of Effect', '範圍效果'],
  Str: ['力量', 'Strength', '力量'],
  Dex: ['敏捷', 'Dexterity', '敏捷'],
  Int: ['智慧', 'Intelligence', '智慧'],
};

export function formatPartyModSummary(mod: Mod, locale: Locale, game: Build['game'] = 'poe2'): string {
  const mapped = MOD_NAME_LABELS[mod.name];
  const statLabel = mapped
    ? uiText(locale, mapped[0], mapped[1], mapped[2])
    : localizeStatLine(mod.name.replace(/([a-z])([A-Z])/g, '$1 $2'), locale, game);

  if (mod.type === 'FLAG') {
    return `${statLabel}: ${mod.value ? uiText(locale, '启用', 'Enabled', '啟用') : uiText(locale, '关闭', 'Disabled', '關閉')}`;
  }
  const numVal = typeof mod.value === 'number' ? mod.value : Number(mod.value);
  const signed = Number.isFinite(numVal) ? `${numVal >= 0 ? '+' : ''}${numVal}` : String(mod.value);
  if (mod.type === 'INC') {
    return uiText(
      locale,
      `${statLabel} 提高 ${signed}%`,
      `${signed}% increased ${statLabel}`,
      `${statLabel} 增加 ${signed}%`,
    );
  }
  if (mod.type === 'MORE') {
    return uiText(
      locale,
      `${statLabel} 总增 ${signed}%`,
      `${signed}% more ${statLabel}`,
      `${statLabel} 更多 ${signed}%`,
    );
  }
  if (mod.type === 'OVERRIDE') {
    return `${statLabel} = ${String(mod.value)}`;
  }
  return `${signed} ${statLabel}`;
}

export function resolveMonsterDisplayName(
  game: Build['game'],
  monsterId: string | undefined,
  fallback: LocalizedText | undefined,
  locale: Locale,
): string {
  if (fallback) return localizeCleanText(fallback, locale);
  if (!monsterId) return '';
  const entry = findSpectreCompanionEntry(game, monsterId);
  if (entry) return localizeCleanText(entry.name, locale);
  const cat = getSpectreCompanionCatalog(game).find((e) => e.id === monsterId);
  if (cat) return localizeCleanText(cat.name, locale);
  return stripPoEMarkup(monsterId);
}

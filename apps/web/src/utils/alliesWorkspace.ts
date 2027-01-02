import {
  isPoe2SquireGem,
  type Build,
  type CalcAllyKind,
  type CalcAllySummary,
  type CalcOutput,
  type DamageType,
  type Locale,
  type LocalizedText,
  type Mod,
  type SkillGroup,
} from '@webpob/core';
import {
  findSpectreCompanionEntry,
  getGemById,
  getLocalizedBaseName,
  getLocalizedUniqueName,
  getSpectreCompanionCatalog,
} from '@webpob/data';
import {
  detectActiveAllyCandidates,
  enumerateGroupActiveSkills,
  parseModLines,
  reconcileGrantedSkillGroups,
  resolveGroupActiveCandidates,
} from '@webpob/calc';
import {
  getSlotLabel,
  localizeStatLine,
  localizeText,
  normalizeStatLineToEn,
  uiText,
} from '@webpob/i18n';
import { localizeSkillPartLabel, resolveEffectiveSkillPart } from './combatControls';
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

export function formatAllyOriginLabel(build: Build, ally: CalcAllySummary, locale: Locale): string {
  const label = ally.sourceLabel;
  let sourceName = localizeCleanText(label, locale);
  if (ally.sourceKind === 'item') {
    const slotName = ally.slot ? getSlotLabel(locale, ally.slot) : '';
    const item = ally.slot ? build.items[build.equipped[ally.slot] ?? ''] : undefined;
    const translation = locale === 'zh-TW' ? label?.zhTw : label?.zh;
    if (locale !== 'en' && item?.rarity === 'UNIQUE' && item.name?.trim()) {
      // A worker with only base data may have supplied a translated base as the title.
      const name = item.name.trim();
      const explicit = (locale === 'zh-TW' ? item.nameZhTw : item.nameZh)?.trim();
      const localized = explicit || getLocalizedUniqueName(name, locale, build.game);
      if (localized !== name) sourceName = stripPoEMarkup(localized);
      else if (!translation || translation === item.baseNameZh || translation === item.baseNameZhTw) {
        sourceName = stripPoEMarkup(name);
      }
    } else if (locale !== 'en' && (!translation || translation === label?.en)) {
      const name = label?.en || item?.name || '';
      const base = item?.baseName || name;
      const uniqueName = getLocalizedUniqueName(name, locale, build.game);
      const baseName = getLocalizedBaseName(base, locale, build.game);
      if (uniqueName !== name) sourceName = stripPoEMarkup(uniqueName);
      else if (baseName !== base) sourceName = stripPoEMarkup(baseName);
    }
    const parts = [sourceName, slotName].filter(Boolean).join(' · ');
    return parts
      ? uiText(locale, `来自 ${parts}`, `From ${parts}`, `來自 ${parts}`)
      : uiText(locale, '来自装备', 'From Item', '來自裝備');
  }
  if (ally.sourceKind === 'ascendancy') {
    return sourceName
      ? uiText(locale, `来自升华 · ${sourceName}`, `Ascendancy · ${sourceName}`, `來自昇華 · ${sourceName}`)
      : uiText(locale, '来自升华', 'From Ascendancy', '來自昇華');
  }
  if (ally.sourceKind === 'passive') {
    return sourceName
      ? uiText(locale, `来自天赋 · ${sourceName}`, `Passive · ${sourceName}`, `來自天賦 · ${sourceName}`)
      : uiText(locale, '来自天赋', 'From Passive', '來自天賦');
  }
  return '';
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

export function formatAllyKindLabel(
  kind: CalcAllyKind,
  locale: Locale,
  ally?: Pick<CalcAllySummary, 'monsterPickerKind' | 'sourceKind'>,
): string {
  switch (kind) {
    case 'companion':
      if (ally?.monsterPickerKind === 'beast') {
        return uiText(locale, '野兽伙伴', 'Beast Companion', '野獸夥伴');
      }
      if (ally?.sourceKind === 'ascendancy') {
        return uiText(locale, '升华伙伴', 'Ascendancy Companion', '昇華夥伴');
      }
      return uiText(locale, '伙伴', 'Companion', '夥伴');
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

export function hasAlliesWorkspace(build: Build, calc?: CalcOutput | null): boolean {
  if (build.config.importedPartyMods?.length) return true;
  return Array.isArray(calc?.allies)
    ? calc.allies.length > 0
    : detectActiveAllyCandidates(build).length > 0;
}

const ZERO_MAX_HIT: Record<DamageType, number> = {
  Physical: 0,
  Fire: 0,
  Cold: 0,
  Lightning: 0,
  Chaos: 0,
};

/** An empty array is a completed calculation. Only synthesize cards before it arrives. */
export function resolveWorkspaceAllies(build: Build, calc?: CalcOutput | null): CalcAllySummary[] {
  if (Array.isArray(calc?.allies)) return calc.allies;

  return detectActiveAllyCandidates(build).map((candidate): CalcAllySummary => {
    const { group, gem, sourceKind, isCompanion, isSpectre } = candidate;
    const supportGems: CalcAllySummary['supportGems'] = [];
    for (const support of group.gems) {
      if (!support.enabled) continue;
      const def = getGemById(build.game, support.gemId);
      if (def?.category === 'support') {
        supportGems.push({
          gemId: def.id,
          name: def.name,
          level: support.level,
          quality: support.quality,
        });
      }
    }
    const selected = resolveSelectedSpectreOrCompanion(build, gem);
    const picker = getSpectreSelectorKind(candidate.def);
    const squireSkills = build.game === 'poe2' && isPoe2SquireGem(gem)
      ? resolveGroupActiveCandidates(build, group)
      : undefined;
    const payload = squireSkills?.poe2MetaResolution?.payloadActives.length
      ? squireSkills.primary
      : undefined;
    const kind: CalcAllyKind = isSpectre ? 'spectre'
      : sourceKind === 'item' ? 'itemMinion'
      : isCompanion ? 'companion'
      : sourceKind === 'ascendancy' ? 'ascendancyMinion'
      : 'minion';
    return {
      id: candidate.id,
      groupId: candidate.groupId,
      grantKey: candidate.grantKey,
      gemInstanceId: candidate.gemInstanceId,
      gemId: candidate.rawGemId,
      name: candidate.def.name,
      kind,
      level: gem.level,
      effectiveLevel: gem.level,
      quality: gem.quality,
      sourceKind,
      sourceLabel: candidate.sourceLabel,
      slot: candidate.slot,
      activeCount: candidate.estimatedCount,
      includeInFullDps: candidate.includeInFullDps &&
        (build.game !== 'poe1' || candidate.activeSkillIndex === (group.mainActiveSkillIndex ?? 1)),
      isMainSkill: payload ? group.id === build.mainSkillGroupId : candidate.isMainSkill,
      ...(payload ? {
        mountedSkillName: payload.def.name,
        mountedSkillGemId: payload.inst.gemId,
        mountedSkillGemInstanceId: payload.inst.instanceId,
        mountedSkillParts: payload.def.parts?.map((part) => {
          const cleanPart = { ...part, name: stripPoEMarkup(part.name) };
          return {
            index: part.index,
            label: {
              en: localizeSkillPartLabel(payload.def, cleanPart, 'en'),
              zh: localizeSkillPartLabel(payload.def, cleanPart, 'zh-CN'),
              zhTw: localizeSkillPartLabel(payload.def, cleanPart, 'zh-TW'),
            },
          };
        }),
        mountedSkillPartIndex: resolveEffectiveSkillPart(payload.inst, group),
      } : {}),
      monsterPickerKind: picker === 'poe2-spectre' ? 'spectre' : picker === 'poe2-companion' ? 'beast' : undefined,
      selectedMonsterId: selected.rawId,
      selectedMonsterName: selected.entry?.name,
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
    };
  });
}

export { resolveWorkspaceAllies as resolveEffectiveAlliesList };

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

  // A stale card may refer to a now-displaced item or an inactive weapon set.
  // Reuse the detector's virtual group so only current grants can be mounted.
  const virtualTree = ally.groupId && ally.grantKey &&
    !cur.skills.some(group => group.id === ally.groupId) &&
    (ally.sourceKind === 'ascendancy' || ally.sourceKind === 'passive');
  const matches = detectActiveAllyCandidates(build).filter((entry) => {
    if (virtualTree) {
      return Boolean(ally.grantKey && !entry.groupId && entry.grantKey === ally.grantKey &&
        entry.sourceKind === ally.sourceKind && entry.rawGemId === ally.gemId);
    }
    if (ally.groupId) {
      return entry.groupId === ally.groupId && (ally.gemInstanceId
        ? entry.gemInstanceId === ally.gemInstanceId
        : entry.rawGemId === ally.gemId);
    }
    if (ally.grantKey) return entry.grantKey === ally.grantKey;
    return entry.grantKey && entry.rawGemId === ally.gemId &&
      entry.sourceKind === ally.sourceKind && entry.slot === ally.slot;
  });
  const candidate = matches.length === 1 ? matches[0] : undefined;
  if (!candidate) return null;
  if (candidate.groupId && candidate.gemInstanceId) {
    return { build, groupId: candidate.groupId, gemInstanceId: candidate.gemInstanceId };
  }
  if (!candidate.grantKey) return null;

  const slug = candidate.grantKey
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  const baseId = `sg_grant_${slug || 'ally'}`;
  let groupId = baseId;
  let suffix = 1;
  while (build.skills.some((g) => g.id === groupId)) {
    groupId = `${baseId}_${suffix++}`;
  }
  const gemInstanceId = `g_${groupId}_0`;
  const newGroup: SkillGroup = {
    ...candidate.group,
    id: groupId,
    includeInFullDps: ally.includeInFullDps,
    gems: [{ ...candidate.gem, instanceId: gemInstanceId, count: clampAllyCount(ally, ally.activeCount) }],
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

function clampAllyCount(ally: CalcAllySummary, value: number): number {
  const limit = ally.maxCount && ally.maxCount >= 1 ? ally.maxCount : 100;
  return Math.max(1, Math.min(limit, Number.isFinite(value) ? Math.floor(value) : 1));
}

export function updateAllyCountInBuild(
  build: Build,
  ally: CalcAllySummary,
  nextCount: number,
): Build {
  const clamped = clampAllyCount(ally, nextCount);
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

function resolveGemActiveSkillIndex(
  game: Build['game'],
  group: SkillGroup,
  gemInstanceId: string,
): number | undefined {
  const actives = game === 'poe2'
    ? enumerateGroupActiveSkills('poe2', group, (id) => getGemById('poe2', id)).map(({ inst }) => inst)
    : group.gems.filter((gem) => gem.enabled && getGemById('poe1', gem.gemId)?.category === 'active');
  const index = actives.findIndex((gem) => gem.instanceId === gemInstanceId);
  return index < 0 ? undefined : index + 1;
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
    skills: mounted.build.skills.map((group) => {
      if (group.id !== mounted.groupId) return group;
      const index = build.game === 'poe1' && include
        ? resolveGemActiveSkillIndex(build.game, group, mounted.gemInstanceId)
        : undefined;
      return {
        ...group,
        includeInFullDps: include,
        ...(index ? { mainActiveSkillIndex: index } : {}),
      };
    }),
  };
}

export function setAllyAsMainSkillInBuild(build: Build, ally: CalcAllySummary): Build {
  const mounted = ensureAllySkillGroupMounted(build, ally);
  if (!mounted) return build;
  return {
    ...mounted.build,
    mainSkillGroupId: mounted.groupId,
    skills: mounted.build.skills.map((group) => {
      if (group.id !== mounted.groupId) return group;
      if (build.game === 'poe2' && (ally.mountedSkillGemInstanceId ||
          isPoe2SquireGem({ gemId: ally.gemId, nameSpec: ally.name.en }))) {
        const { effectiveActiveCandidates, poe2MetaResolution } = resolveGroupActiveCandidates(mounted.build, group);
        if (poe2MetaResolution?.isSquireMeta && !poe2MetaResolution.payloadActives.length) return group;
        const current = effectiveActiveCandidates[(group.mainActiveSkillIndex ?? 1) - 1];
        if (current && (!ally.mountedSkillGemInstanceId || current.inst.instanceId === ally.mountedSkillGemInstanceId)) {
          return group;
        }
        const index = effectiveActiveCandidates.findIndex(({ inst }) =>
          inst.instanceId === ally.mountedSkillGemInstanceId);
        if (index >= 0) return { ...group, mainActiveSkillIndex: index + 1 };
        return !current && effectiveActiveCandidates.length ? { ...group, mainActiveSkillIndex: 1 } : group;
      }
      const index = resolveGemActiveSkillIndex(build.game, group, mounted.gemInstanceId);
      return index ? { ...group, mainActiveSkillIndex: index } : group;
    }),
  };
}

export function selectAllyMountedSkillPartInBuild(
  build: Build,
  ally: CalcAllySummary,
  partIndex: number,
): Build {
  if (build.game !== 'poe2') return build;
  const existing = build.skills.find((group) => group.id === ally.groupId);
  const mounted = existing ? undefined : ensureAllySkillGroupMounted(build, ally);
  const next = mounted?.build ?? build;
  const group = existing ?? next.skills.find((entry) => entry.id === mounted?.groupId);
  if (!group?.enabled) return build;

  const enabled = group.gems.filter((gem) => gem.enabled && !isPoe2SquireGem(gem));
  let payload = enabled.find((gem) => gem.instanceId === ally.mountedSkillGemInstanceId);
  if (!payload) {
    const actives = enabled.filter((gem) => getGemById(build.game, gem.gemId)?.category === 'active');
    payload = actives.find((gem) => gem.gemId === ally.mountedSkillGemId) ?? actives[0];
  }
  if (!payload) return build;

  const normalizedIdx = Math.max(1, Math.floor(Number.isFinite(partIndex) ? partIndex : 1));
  return {
    ...next,
    skills: next.skills.map((entry) => entry !== group ? entry : {
      ...group,
      gems: group.gems.map((gem) => gem !== payload ? gem : {
        ...gem,
        skillPart: normalizedIdx,
        skillPartCalcs: normalizedIdx,
        ...(gem.statSetIndex !== undefined ? {
          statSetIndex: normalizedIdx,
          statSetIndexCalcs: normalizedIdx,
        } : {}),
      }),
    }),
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

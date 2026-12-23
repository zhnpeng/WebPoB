import type { Build, GemDefinition, GemInstance, Locale, SkillGroup } from '@webpob/core';
import {
  canSupportActiveSkill,
  isPoe2LineageSupport,
  parseSupportFamily,
  resolveBoundPoe2SummonGemId,
  resolveCompatibleSupports,
  type CompatibleSupportsResult,
  type SkillGemDef,
} from '@webpob/calc';
import { getPoe2ItemTriggeredSkillById } from '@webpob/data';
import { localizeText, uiText } from '@webpob/i18n';
import { formatSkillGroupLabel } from './buildDisplayLabels';

export type SupportCompatibilityKind =
  | 'compatible'
  | 'skill_type_mismatch'
  | 'support_gems_only'
  | 'duplicate_family'
  | 'lineage_conflict';

export interface SupportCompatibilityStatus {
  kind: SupportCompatibilityKind;
  /** True when the support can legally support at least one active skill in the group (ignoring family/lineage conflicts). */
  typeCompatible: boolean;
  /** True when the support is fully valid with no incompatibility, duplicate family, or Lineage conflict. */
  ok: boolean;
  /** Active skill definitions evaluated in the target group (for tooltip context). */
  activeSkillNames: string[];
  /** Winning or already-socketed support gem causing a `duplicate_family` conflict. */
  conflictingGem?: GemDefinition;
  /** Other enabled skill group labels causing a PoE 2 `lineage_conflict`. */
  otherGroupLabels?: string[];
}

interface ActiveContext {
  instance: GemInstance;
  def: GemDefinition;
  activeIsFromItem: boolean;
  effectiveSkillTypeProfiles: CompatibleSupportsResult['effectiveSkillTypeProfiles'];
  compatibleInstanceIds: Set<string>;
  rejectedReasons: Map<string, string>;
}

function matchesAnyEffect(support: GemDefinition, ctx: ActiveContext): boolean {
  return ctx.effectiveSkillTypeProfiles.some(profile =>
    canSupportActiveSkill(support, ctx.def, { ...profile, activeIsFromItem: ctx.activeIsFromItem }));
}

export interface SkillGroupSupportAnalysis {
  hasActiveSkills: boolean;
  activeSkillDefs: GemDefinition[];
  /** Compatibility status for each socketed support gem in the group, keyed by `instanceId`. */
  socketedStatusByInstanceId: Map<string, SupportCompatibilityStatus>;
  /** Evaluates a candidate support gem before socketing or replacing `replaceInstanceId`. */
  evaluateCandidate: (
    candidate: GemDefinition,
    replaceInstanceId?: string,
  ) => SupportCompatibilityStatus;
}

function getGroupDisplayLabel(group: SkillGroup, index: number, locale: Locale, game?: Build['game']): string {
  return formatSkillGroupLabel(group.label, index + 1, locale, { game, group });
}

function sameSupportConflictFamily(a: GemDefinition, b: GemDefinition): boolean {
  if (a.id === b.id) return true;
  if (a.game !== b.game) return false;
  const fa = parseSupportFamily(a);
  const fb = parseSupportFamily(b);
  if (a.game === 'poe2') {
    return fa.familyKey === fb.familyKey;
  }
  return fa.familyKey === fb.familyKey && (fa.isAwakened || fb.isAwakened);
}

function compareSupportPrecedence(
  a: { def: GemDefinition; instance: GemInstance; index: number },
  b: { def: GemDefinition; instance: GemInstance; index: number },
): number {
  const fa = parseSupportFamily(a.def);
  const fb = parseSupportFamily(b.def);
  if (fa.isAwakened !== fb.isAwakened) return fa.isAwakened ? 1 : -1;
  if (fa.tier !== fb.tier) return fa.tier - fb.tier;
  if (a.instance.level !== b.instance.level) return a.instance.level - b.instance.level;
  if (a.instance.quality !== b.instance.quality) return a.instance.quality - b.instance.quality;
  return b.index - a.index;
}

function findOtherLineageGroupLabels(
  build: Build,
  targetGroupId: string,
  lineageGem: GemDefinition,
  gemById: ReadonlyMap<string, GemDefinition>,
  locale: Locale,
): string[] {
  if (build.game !== 'poe2' || !isPoe2LineageSupport(lineageGem)) return [];
  const targetFamily = parseSupportFamily(lineageGem).familyKey;
  const labels: string[] = [];
  for (let i = 0; i < build.skills.length; i++) {
    const otherGroup = build.skills[i]!;
    if (otherGroup.id === targetGroupId || !otherGroup.enabled) continue;
    const hasMatch = otherGroup.gems.some((inst) => {
      if (!inst.enabled) return false;
      const def = gemById.get(inst.gemId);
      if (!def || !isPoe2LineageSupport(def)) return false;
      return def.id === lineageGem.id || parseSupportFamily(def).familyKey === targetFamily;
    });
    if (hasMatch) {
      labels.push(getGroupDisplayLabel(otherGroup, i, locale, build.game));
    }
  }
  return labels;
}

/**
 * Evaluates support gem compatibility, same-family mutual exclusion, and PoE 2 Lineage
 * 1-per-character limits for a skill group using `@webpob/calc`'s exact two-pass RPN rules.
 */
export function analyzeSkillGroupSupportStatus(
  build: Build,
  group: SkillGroup | undefined,
  gemsCatalog: readonly GemDefinition[],
  locale: Locale,
): SkillGroupSupportAnalysis {
  const gemById = new Map<string, GemDefinition>();
  for (const gem of gemsCatalog) {
    if (gem.game === build.game) gemById.set(gem.id, gem);
  }

  if (!group) {
    return {
      hasActiveSkills: false,
      activeSkillDefs: [],
      socketedStatusByInstanceId: new Map(),
      evaluateCandidate: () => ({
        kind: 'compatible',
        typeCompatible: true,
        ok: true,
        activeSkillNames: [],
      }),
    };
  }

  const allActives = group.gems
    .map((instance) => {
      const resolvedId =
        build.game === 'poe2'
          ? (resolveBoundPoe2SummonGemId(instance) ?? instance.gemId)
          : instance.gemId;
      return {
        instance,
        def:
          gemById.get(resolvedId) ??
          gemById.get(instance.gemId) ??
          (build.game === 'poe2' ? getPoe2ItemTriggeredSkillById(instance.gemId) : undefined),
      };
    })
    .filter(
      (entry): entry is { instance: GemInstance; def: GemDefinition } =>
        Boolean(entry.def && entry.def.category === 'active'),
    );
  const enabledActives = allActives.filter((entry) => entry.instance.enabled);
  const targetActives = enabledActives.length > 0 ? enabledActives : allActives;
  const activeSkillDefs = targetActives.map((entry) => entry.def);
  const activeSkillNames = activeSkillDefs.map((def) => localizeText(def.name, locale));

  const groupSupports = group.gems
    .map((instance, index) => ({ instance, def: gemById.get(instance.gemId), index }))
    .filter(
      (entry): entry is { instance: GemInstance; def: GemDefinition; index: number } =>
        Boolean(entry.def && entry.def.category === 'support'),
    );

  const buildActiveContexts = (
    supports: ReadonlyArray<{ instance: GemInstance; def: GemDefinition }>,
  ): ActiveContext[] => {
    const candidates = supports.map((entry) => ({
      gem: entry.def,
      instance: entry.instance,
      enabled: entry.instance.enabled,
    }));
    return targetActives.map((active) => {
      const activeIsFromItem = Boolean(
        active.instance.fromItem ||
          (active.def as SkillGemDef).fromItem ||
          group.source?.startsWith('Item:'),
      );
      const resolution = resolveCompatibleSupports(active.def, candidates, {
        activeInstance: active.instance,
        activeIsFromItem,
      });
      const compatibleInstanceIds = new Set(
        resolution.compatible.map((entry) => entry.instance.instanceId),
      );
      const rejectedReasons = new Map<string, string>();
      for (const rej of resolution.rejected) {
        rejectedReasons.set(rej.entry.instance.instanceId, rej.reason);
      }
      return {
        instance: active.instance,
        def: active.def,
        activeIsFromItem,
        effectiveSkillTypeProfiles: resolution.effectiveSkillTypeProfiles,
        compatibleInstanceIds,
        rejectedReasons,
      };
    });
  };

  const activeContexts = buildActiveContexts(groupSupports);

  // Determine winning enabled support per conflict family among type-compatible (or no-active-group) supports.
  const isSocketedTypeCompatible = (
    entry: { instance: GemInstance; def: GemDefinition },
  ): { ok: boolean; onlyFromItemBlocked: boolean } => {
    if (activeContexts.length === 0) return { ok: true, onlyFromItemBlocked: false };
    let anyCompatible = false;
    let allFromItemBlocked = true;
    for (const ctx of activeContexts) {
      let compat = false;
      if (entry.instance.enabled) {
        compat = ctx.compatibleInstanceIds.has(entry.instance.instanceId);
        if (!compat && ctx.rejectedReasons.get(entry.instance.instanceId) !== 'support_gems_only') {
          allFromItemBlocked = false;
        }
      } else {
        compat = matchesAnyEffect(entry.def, ctx);
        if (!compat && !((entry.def as SkillGemDef).supportGemsOnly && ctx.activeIsFromItem)) {
          allFromItemBlocked = false;
        }
      }
      if (compat) {
        anyCompatible = true;
        break;
      }
    }
    return { ok: anyCompatible, onlyFromItemBlocked: !anyCompatible && allFromItemBlocked };
  };

  const typeCompatById = new Map<string, { ok: boolean; onlyFromItemBlocked: boolean }>();
  for (const entry of groupSupports) {
    typeCompatById.set(entry.instance.instanceId, isSocketedTypeCompatible(entry));
  }

  // Pick single winner per conflict family among enabled supports that passed type compatibility.
  const enabledCompatibleSupports = groupSupports.filter(
    (entry) => entry.instance.enabled && (typeCompatById.get(entry.instance.instanceId)?.ok ?? false),
  );
  const winners: Array<{ instance: GemInstance; def: GemDefinition; index: number }> = [];
  const supersededBy = new Map<string, GemDefinition>();
  for (const entry of enabledCompatibleSupports) {
    let matchedIdx = -1;
    for (let i = 0; i < winners.length; i++) {
      if (sameSupportConflictFamily(entry.def, winners[i]!.def)) {
        matchedIdx = i;
        break;
      }
    }
    if (matchedIdx === -1) {
      winners.push(entry);
    } else {
      const prev = winners[matchedIdx]!;
      if (compareSupportPrecedence(entry, prev) > 0) {
        supersededBy.set(prev.instance.instanceId, entry.def);
        winners[matchedIdx] = entry;
      } else {
        supersededBy.set(entry.instance.instanceId, prev.def);
      }
    }
  }

  const socketedStatusByInstanceId = new Map<string, SupportCompatibilityStatus>();
  for (const entry of groupSupports) {
    const typeCheck = typeCompatById.get(entry.instance.instanceId) ?? {
      ok: true,
      onlyFromItemBlocked: false,
    };
    if (!typeCheck.ok) {
      socketedStatusByInstanceId.set(entry.instance.instanceId, {
        kind: typeCheck.onlyFromItemBlocked ? 'support_gems_only' : 'skill_type_mismatch',
        typeCompatible: false,
        ok: false,
        activeSkillNames,
      });
      continue;
    }

    const winnerDef = supersededBy.get(entry.instance.instanceId);
    if (winnerDef) {
      socketedStatusByInstanceId.set(entry.instance.instanceId, {
        kind: 'duplicate_family',
        typeCompatible: true,
        ok: false,
        activeSkillNames,
        conflictingGem: winnerDef,
      });
      continue;
    }

    if (group.enabled && entry.instance.enabled) {
      const otherLabels = findOtherLineageGroupLabels(
        build,
        group.id,
        entry.def,
        gemById,
        locale,
      );
      if (otherLabels.length > 0) {
        socketedStatusByInstanceId.set(entry.instance.instanceId, {
          kind: 'lineage_conflict',
          typeCompatible: true,
          ok: false,
          activeSkillNames,
          otherGroupLabels: otherLabels,
        });
        continue;
      }
    }

    socketedStatusByInstanceId.set(entry.instance.instanceId, {
      kind: 'compatible',
      typeCompatible: true,
      ok: true,
      activeSkillNames,
    });
  }

  const evaluateCandidate = (
    candidate: GemDefinition,
    replaceInstanceId?: string,
  ): SupportCompatibilityStatus => {
    if (candidate.category !== 'support') {
      return { kind: 'compatible', typeCompatible: true, ok: true, activeSkillNames };
    }

    const retainedSupports = replaceInstanceId
      ? groupSupports.filter((entry) => entry.instance.instanceId !== replaceInstanceId)
      : groupSupports;
    const contexts = replaceInstanceId ? buildActiveContexts(retainedSupports) : activeContexts;

    if (contexts.length > 0) {
      let anyCompatible = false;
      let allFromItemBlocked = true;
      for (const ctx of contexts) {
        const ok = matchesAnyEffect(candidate, ctx);
        if (ok) {
          anyCompatible = true;
          break;
        }
        if (!((candidate as SkillGemDef).supportGemsOnly && ctx.activeIsFromItem)) {
          allFromItemBlocked = false;
        }
      }
      if (!anyCompatible) {
        return {
          kind: allFromItemBlocked ? 'support_gems_only' : 'skill_type_mismatch',
          typeCompatible: false,
          ok: false,
          activeSkillNames,
        };
      }
    }

    const conflicting = retainedSupports.find(
      (entry) => entry.instance.enabled && sameSupportConflictFamily(candidate, entry.def),
    );
    if (conflicting) {
      return {
        kind: 'duplicate_family',
        typeCompatible: true,
        ok: false,
        activeSkillNames,
        conflictingGem: conflicting.def,
      };
    }

    const otherLabels = findOtherLineageGroupLabels(build, group.id, candidate, gemById, locale);
    if (otherLabels.length > 0) {
      return {
        kind: 'lineage_conflict',
        typeCompatible: true,
        ok: false,
        activeSkillNames,
        otherGroupLabels: otherLabels,
      };
    }

    return { kind: 'compatible', typeCompatible: true, ok: true, activeSkillNames };
  };

  return {
    hasActiveSkills: activeSkillDefs.length > 0,
    activeSkillDefs,
    socketedStatusByInstanceId,
    evaluateCandidate,
  };
}

/** Concise badge label for socketed support rows and candidate pickers. */
export function formatSupportStatusBadge(
  status: SupportCompatibilityStatus,
  locale: Locale,
  context: 'socketed' | 'picker' = 'socketed',
): string | null {
  switch (status.kind) {
    case 'compatible':
      return null;
    case 'skill_type_mismatch':
      return context === 'socketed'
        ? uiText(locale, '不兼容当前技能', 'Incompatible', '不相容目前技能')
        : uiText(locale, '不兼容', 'Incompatible', '不相容');
    case 'support_gems_only':
      return context === 'socketed'
        ? uiText(locale, '无法辅助装备技能', 'Gems Only', '無法輔助裝備技能')
        : uiText(locale, '仅辅助宝石', 'Gems Only', '僅輔助寶石');
    case 'duplicate_family':
      return context === 'socketed'
        ? uiText(locale, '同系列不叠加', 'Duplicate Family', '同系列不疊加')
        : uiText(locale, '同系列已插', 'Family Used', '同系列已插');
    case 'lineage_conflict':
      return context === 'socketed'
        ? uiText(locale, '血脉限 1 颗', 'Lineage Limit', '血脈限 1 顆')
        : uiText(locale, '血脉已用', 'Lineage Used', '血脈已用');
  }
}

/** Detailed player-facing explanation tooltip / callout text for a non-compatible status. */
export function formatSupportStatusTooltip(
  status: SupportCompatibilityStatus,
  locale: Locale,
): string | null {
  const skillsLabel = status.activeSkillNames.join(' / ');
  switch (status.kind) {
    case 'compatible':
      return null;
    case 'skill_type_mismatch':
      return skillsLabel
        ? uiText(
            locale,
            `此辅助宝石无法辅助当前技能（${skillsLabel}），不会参与伤害或保留计算`,
            `Cannot support active skill (${skillsLabel}); ignored in DPS and reservation calculations`,
            `此輔助寶石無法輔助目前技能（${skillsLabel}），不會參與傷害或保留計算`,
          )
        : uiText(
            locale,
            '此辅助宝石不兼容当前技能，不会参与计算',
            'Incompatible with active skill; ignored in calculations',
            '此輔助寶石不相容目前技能，不會參與計算',
          );
    case 'support_gems_only':
      return uiText(
        locale,
        '此辅助宝石仅可辅助技能宝石，无法辅助装备赋予的技能',
        'This support can only support skill gems, not item-granted skills',
        '此輔助寶石僅可輔助技能寶石，無法輔助裝備賦予的技能',
      );
    case 'duplicate_family': {
      const otherName = status.conflictingGem ? localizeText(status.conflictingGem.name, locale) : '';
      return otherName
        ? uiText(
            locale,
            `同一技能组内同系列辅助不叠加，已由「${otherName}」生效`,
            `Supports from the same family do not stack in one group; superseded by "${otherName}"`,
            `同一技能組內同系列輔助不疊加，已由「${otherName}」生效`,
          )
        : uiText(
            locale,
            '同一技能组内同系列辅助不叠加，仅最高阶/最高级生效',
            'Supports from the same family do not stack in one group',
            '同一技能組內同系列輔助不疊加，僅最高階/最高級生效',
          );
    }
    case 'lineage_conflict': {
      const groupsText = (status.otherGroupLabels ?? []).join('、');
      return groupsText
        ? uiText(
            locale,
            `流放之路 2 血脉辅助全角色限插 1 颗（已在「${groupsText}」启用）`,
            `PoE 2 Lineage Supports are limited to 1 per character (already enabled in: ${groupsText})`,
            `流亡黯道 2 血脈輔助全角色限插 1 顆（已在「${groupsText}」啟用）`,
          )
        : uiText(
            locale,
            '流放之路 2 血脉辅助全角色限插 1 颗',
            'PoE 2 Lineage Supports are limited to 1 per character',
            '流亡黯道 2 血脈輔助全角色限插 1 顆',
          );
    }
  }
}

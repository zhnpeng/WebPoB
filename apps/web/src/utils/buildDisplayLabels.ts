import type { EquipmentSlotId, GameId, GemDefinition, Locale, LocalizedText, SkillGroup } from '@webpob/core';
import { findPoe2ItemTriggeredSkill, getClassesForGame, getGemById } from '@webpob/data';
import { getSlotLabel, localizeText, uiText } from '@webpob/i18n';

const SPEC_NUM_RE = /^Spec\s+(\d+)$/i;
const ITEM_SET_NUM_RE = /^(?:Item\s+)?Set\s+(\d+)$/i;
const SKILL_SET_NUM_RE = /^(?:Skill\s+)?Set\s+(\d+)$/i;
const SKILL_GROUP_NUM_RE = /^Skill Group\s+(\d+)$/i;
const CLASS_WITH_LEVEL_RE = /^([A-Za-z][A-Za-z\s'-]*?)\s*\(Lv\.(\d+)\)$/;
const NEW_POE_BUILD_RE = /^New PoE\s*([12]) Build$/i;

// Strip only linked display text. Plain bracketed labels can be player-authored.
function displayTitle(title: unknown): string {
  return typeof title === 'string' ? title.replace(/\[[^\[\]|]+\|([^\[\]]+)\]/g, '$1').trim() : '';
}

function findLocalizedClassOrAscendancy(
  candidate: string,
  game: GameId,
  locale: Locale,
): string | null {
  const key = candidate.trim().toLowerCase();
  if (!key) return null;
  const classes = getClassesForGame(game);
  for (const cls of classes) {
    if (cls.id.toLowerCase() === key || cls.name.en.toLowerCase() === key) {
      return localizeText(cls.name, locale);
    }
    for (const asc of cls.ascendancies) {
      if (asc.id.toLowerCase() === key || asc.name.en.toLowerCase() === key) {
        return localizeText(asc.name, locale);
      }
    }
  }
  return null;
}

/**
 * Display-only formatter for passive tree spec titles.
 * Never mutates canonical English PoB XML values such as `"Default"` or `"Spec 2"`.
 */
export function formatTreeSpecTitle(title: string | undefined, locale: Locale): string {
  const trimmed = displayTitle(title);
  if (!trimmed || /^Default$/i.test(trimmed)) {
    return uiText(locale, '默认', 'Default', '預設');
  }
  const specMatch = SPEC_NUM_RE.exec(trimmed);
  if (specMatch) {
    const num = specMatch[1]!;
    return uiText(locale, `方案 ${num}`, `Spec ${num}`, `方案 ${num}`);
  }
  return trimmed;
}

/** Display-only formatter for allocated passive points next to a tree spec title. */
export function formatTreeSpecPoints(points: number, locale: Locale): string {
  return uiText(locale, `${points}点`, `${points}p`, `${points}點`);
}

/**
 * Display-only formatter for item set titles.
 * Never mutates canonical English PoB XML values such as `"Default"` or `"Item Set 2"`.
 */
export function formatItemSetTitle(title: string | undefined, locale: Locale): string {
  const trimmed = displayTitle(title);
  if (!trimmed || /^Default(?:\s+Set)?$/i.test(trimmed)) {
    return uiText(locale, '默认', 'Default', '預設');
  }
  const setMatch = ITEM_SET_NUM_RE.exec(trimmed);
  if (setMatch) {
    const num = setMatch[1]!;
    return uiText(locale, `配装方案 ${num}`, `Item Set ${num}`, `配裝方案 ${num}`);
  }
  return trimmed;
}

/**
 * Display-only formatter for skill set titles.
 * Never mutates canonical English PoB XML values such as `"Default"` or `"Skill Set 2"`.
 */
export function formatSkillSetTitle(title: string | undefined, locale: Locale): string {
  const trimmed = displayTitle(title);
  if (!trimmed || /^Default$/i.test(trimmed)) {
    return uiText(locale, '默认', 'Default', '預設');
  }
  const setMatch = SKILL_SET_NUM_RE.exec(trimmed);
  if (setMatch) {
    const num = setMatch[1]!;
    return uiText(locale, `技能方案 ${num}`, `Skill Set ${num}`, `技能方案 ${num}`);
  }
  return trimmed;
}

export interface SkillGroupLabelContext {
  game?: GameId;
  group?: Pick<SkillGroup, 'slot' | 'gems'>;
}

function resolveGroupActiveDefs(
  group: Pick<SkillGroup, 'slot' | 'gems'>,
  game: GameId,
): GemDefinition[] {
  const defs: GemDefinition[] = [];
  for (const gem of group.gems) {
    const def =
      getGemById(game, gem.gemId) ??
      (game === 'poe2'
        ? findPoe2ItemTriggeredSkill(gem.skillIdAttr ?? gem.nameSpec ?? gem.gemId)
        : undefined);
    if (def?.category === 'active') defs.push(def);
  }
  return defs;
}

/**
 * Display-only formatter for default skill group labels.
 * Preserves custom user labels (including custom labels matching other gems) while localizing
 * built-in placeholders and this group's own importer-generated default label.
 */
export function formatSkillGroupLabel(
  label: string | undefined,
  fallbackIndex: number,
  locale: Locale,
  context?: SkillGroupLabelContext,
): string {
  const trimmed = label?.trim() ?? '';
  if (!trimmed) {
    return uiText(
      locale,
      `技能组 ${fallbackIndex}`,
      `Skill Group ${fallbackIndex}`,
      `技能組 ${fallbackIndex}`,
    );
  }
  const groupMatch = SKILL_GROUP_NUM_RE.exec(trimmed);
  if (groupMatch) {
    const num = groupMatch[1]!;
    return uiText(locale, `技能组 ${num}`, `Skill Group ${num}`, `技能組 ${num}`);
  }
  if (/^Main Skill$/i.test(trimmed)) {
    return uiText(locale, '主技能', 'Main Skill', '主技能');
  }
  if (/^Auras$/i.test(trimmed)) {
    return uiText(locale, '光环', 'Auras', '光環');
  }
  if (/^Spirit Buffs$/i.test(trimmed)) {
    return uiText(locale, '精魂增益', 'Spirit Buffs', '精魂增益');
  }
  if (locale !== 'en' && context?.group) {
    const game: GameId = context.game ?? 'poe2';
    const actives = resolveGroupActiveDefs(context.group, game);
    const lower = trimmed.toLowerCase();
    const slot = context.group.slot as EquipmentSlotId | undefined;
    if (slot) {
      for (const def of actives) {
        const generated = `${slot} (${def.name.en.trim()})`.toLowerCase();
        if (lower === generated) {
          return `${getSlotLabel(locale, slot)} (${localizeText(def.name, locale)})`;
        }
      }
    } else {
      for (const def of actives) {
        if (lower === def.name.en.trim().toLowerCase()) {
          return localizeText(def.name, locale);
        }
      }
    }
  }
  return trimmed;
}

/**
 * Display-only formatter for default English build names (e.g. `"Shadow"`, `"Stormweaver (Lv.95)"`,
 * `"New PoE 2 Build"`). Leaves custom player names completely untouched.
 */
export function formatDefaultBuildName(
  name: string | undefined,
  classId: string,
  game: GameId,
  locale: Locale,
): string {
  const trimmed = name?.trim() ?? '';
  if (!trimmed) {
    if (!classId.trim()) {
      return uiText(locale, '构筑', 'Build', '流派');
    }
    return findLocalizedClassOrAscendancy(classId, game, locale)
      ?? uiText(locale, '未知职业', 'Unknown Class', '未知職業');
  }
  if (locale === 'en') return trimmed;

  const newBuildMatch = NEW_POE_BUILD_RE.exec(trimmed);
  if (newBuildMatch) {
    const ver = newBuildMatch[1]!;
    return uiText(locale, `新建 PoE ${ver} 构筑`, `New PoE ${ver} Build`, `新建 PoE ${ver} 流派`);
  }

  const exactClassOrAsc = findLocalizedClassOrAscendancy(trimmed, game, locale);
  if (exactClassOrAsc) {
    return exactClassOrAsc;
  }

  const classLevelMatch = CLASS_WITH_LEVEL_RE.exec(trimmed);
  if (classLevelMatch) {
    const localized = findLocalizedClassOrAscendancy(classLevelMatch[1]!, game, locale);
    if (localized) {
      return `${localized} (Lv.${classLevelMatch[2]!})`;
    }
  }

  return trimmed;
}

export type { LocalizedText };

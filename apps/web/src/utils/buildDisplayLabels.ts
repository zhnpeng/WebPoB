import type { EquipmentSlotId, GameId, Locale, LocalizedText } from '@webpob/core';
import { findGemByName, findPoe2ItemTriggeredSkill, getClassesForGame, getGemsForGame } from '@webpob/data';
import { getSlotLabel, localizeText, uiText } from '@webpob/i18n';

const SPEC_NUM_RE = /^Spec\s+(\d+)$/i;
const ITEM_SET_NUM_RE = /^(?:Item\s+)?Set\s+(\d+)$/i;
const SKILL_SET_NUM_RE = /^(?:Skill\s+)?Set\s+(\d+)$/i;
const SKILL_GROUP_NUM_RE = /^Skill Group\s+(\d+)$/i;
const CLASS_WITH_LEVEL_RE = /^([A-Za-z][A-Za-z\s'-]*?)\s*\(Lv\.(\d+)\)$/;
const NEW_POE_BUILD_RE = /^New PoE\s*([12]) Build$/i;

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
  const trimmed = title?.trim() ?? '';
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
  const trimmed = title?.trim() ?? '';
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
  const trimmed = title?.trim() ?? '';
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

const CANONICAL_EQUIPMENT_SLOTS: ReadonlyMap<string, EquipmentSlotId> = new Map(
  ([
    'Weapon 1',
    'Weapon 2',
    'Weapon 1 Swap',
    'Weapon 2 Swap',
    'Weapon 1 Set 3',
    'Weapon 2 Set 3',
    'Helmet',
    'Body Armour',
    'Gloves',
    'Boots',
    'Amulet',
    'Ring 1',
    'Ring 2',
    'Ring 3',
    'Belt',
    'Flask 1',
    'Flask 2',
    'Flask 3',
    'Flask 4',
    'Flask 5',
    'Charm 1',
    'Charm 2',
    'Charm 3',
    'Charm 4',
    'Charm 5',
    'Charm 6',
    'Graft 1',
    'Graft 2',
    "Prospero's Coin 1",
    "Prospero's Coin 2",
    'Squire Weapon 1',
    'Squire Weapon 2',
    'Squire Helmet',
    'Squire Body Armour',
    'Squire Gloves',
    'Squire Boots',
  ] as const).map((slot) => [slot.toLowerCase(), slot]),
);

const AUTO_SLOT_SKILL_LABEL_RE = /^([A-Za-z][A-Za-z0-9 ']+?)\s*\(([^()]+)\)$/;

function resolveLocalizedAutoSkillName(skillName: string, locale: Locale, game?: GameId): string | null {
  const key = skillName.trim().toLowerCase();
  if (!key) return null;
  const candidateGames: readonly GameId[] = game ? [game] : ['poe2', 'poe1'];
  for (const g of candidateGames) {
    if (g === 'poe2') {
      const triggered = findPoe2ItemTriggeredSkill(skillName);
      if (triggered && triggered.name.en.trim().toLowerCase() === key) {
        return localizeText(triggered.name, locale);
      }
    }
    const exactActive = getGemsForGame(g).find(
      (def) => def.category === 'active' && def.name.en.trim().toLowerCase() === key,
    );
    if (exactActive) return localizeText(exactActive.name, locale);
    const byName = findGemByName(g, skillName);
    if (byName && byName.name.en.trim().toLowerCase() === key) {
      return localizeText(byName.name, locale);
    }
  }
  return null;
}

/**
 * Display-only formatter for default skill group labels.
 * Preserves custom user labels while localizing built-in English defaults and importer-generated `<Slot> (<Skill>)` labels.
 */
export function formatSkillGroupLabel(
  label: string | undefined,
  fallbackIndex: number,
  locale: Locale,
  game?: GameId,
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
  if (locale !== 'en') {
    const slotSkillMatch = AUTO_SLOT_SKILL_LABEL_RE.exec(trimmed);
    if (slotSkillMatch) {
      const slot = CANONICAL_EQUIPMENT_SLOTS.get(slotSkillMatch[1]!.trim().toLowerCase());
      const localizedSkill = slot ? resolveLocalizedAutoSkillName(slotSkillMatch[2]!, locale, game) : null;
      if (slot && localizedSkill) {
        return `${getSlotLabel(locale, slot)} (${localizedSkill})`;
      }
    }
    const bareSkill = resolveLocalizedAutoSkillName(trimmed, locale, game);
    if (bareSkill) return bareSkill;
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

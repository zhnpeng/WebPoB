import type { CharacterClassDef, PassiveNodeVariantEffect, PassiveTreeData } from '@webpob/core';
import { normalizeStatLineToPoe2En, toSimplifiedZh } from '@webpob/i18n';

/**
 * Official PoB 2 0.5 tree.lua class indices (`classes[1..8]`) & internal integer IDs (`integerId`).
 */
export const POE2_CLASS_META: Record<string, { treeClassId: number; internalId: number }> = {
  Ranger: { treeClassId: 1, internalId: 2 },
  Huntress: { treeClassId: 2, internalId: 8 },
  Warrior: { treeClassId: 3, internalId: 6 },
  Mercenary: { treeClassId: 4, internalId: 9 },
  Druid: { treeClassId: 5, internalId: 11 },
  Witch: { treeClassId: 6, internalId: 1 },
  Sorceress: { treeClassId: 7, internalId: 7 },
  Monk: { treeClassId: 8, internalId: 10 },
};

/**
 * Official PoB 2 0.5 tree.lua ascendancy indices (`ascendancies[1..4]`) & internal IDs (`internalId`).
 */
export const POE2_ASCENDANCY_META: Record<string, { classId: string; ascendClassId: number; internalId: string }> = {
  Deadeye: { classId: 'Ranger', ascendClassId: 1, internalId: 'Ranger1' },
  Pathfinder: { classId: 'Ranger', ascendClassId: 2, internalId: 'Ranger3' },
  Amazon: { classId: 'Huntress', ascendClassId: 1, internalId: 'Huntress1' },
  'Spirit Walker': { classId: 'Huntress', ascendClassId: 2, internalId: 'Huntress2' },
  Ritualist: { classId: 'Huntress', ascendClassId: 3, internalId: 'Huntress3' },
  Titan: { classId: 'Warrior', ascendClassId: 1, internalId: 'Warrior1' },
  Warbringer: { classId: 'Warrior', ascendClassId: 2, internalId: 'Warrior2' },
  'Smith of Kitava': { classId: 'Warrior', ascendClassId: 3, internalId: 'Warrior3' },
  Tactician: { classId: 'Mercenary', ascendClassId: 1, internalId: 'Mercenary1' },
  Witchhunter: { classId: 'Mercenary', ascendClassId: 2, internalId: 'Mercenary2' },
  'Gemling Legionnaire': { classId: 'Mercenary', ascendClassId: 3, internalId: 'Mercenary3' },
  Oracle: { classId: 'Druid', ascendClassId: 1, internalId: 'Druid1' },
  Shaman: { classId: 'Druid', ascendClassId: 2, internalId: 'Druid2' },
  Infernalist: { classId: 'Witch', ascendClassId: 1, internalId: 'Witch1' },
  'Blood Mage': { classId: 'Witch', ascendClassId: 2, internalId: 'Witch2' },
  Lich: { classId: 'Witch', ascendClassId: 3, internalId: 'Witch3' },
  'Abyssal Lich': { classId: 'Witch', ascendClassId: 4, internalId: 'Witch3b' },
  Stormweaver: { classId: 'Sorceress', ascendClassId: 1, internalId: 'Sorceress1' },
  Chronomancer: { classId: 'Sorceress', ascendClassId: 2, internalId: 'Sorceress2' },
  'Disciple of Varashta': { classId: 'Sorceress', ascendClassId: 3, internalId: 'Sorceress3' },
  'Martial Artist': { classId: 'Monk', ascendClassId: 1, internalId: 'Monk1' },
  Invoker: { classId: 'Monk', ascendClassId: 2, internalId: 'Monk2' },
  'Acolyte of Chayula': { classId: 'Monk', ascendClassId: 3, internalId: 'Monk3' },
};

/**
 * GGG poe2-skilltree-export tag 1.0.0 (73854d1d3484e99dac5a4f82f3b6e0ab9ee45c18).
 * Class integer IDs are zero-based indices in data.json.classes; PoB's
 * PassiveTree rekeys classes by integerId. Ascendancies are the named entries
 * in official order (passivetree_ggg.lua skips unnamed placeholders).
 */
export const POE2_V1_CLASSES: Record<string, { treeClassId: number; internalId: number }> =
  Object.fromEntries(Object.entries({ Witch: 1, Ranger: 2, Duelist: 3, Shadow: 4,
    Warrior: 6, Sorceress: 7, Huntress: 8, Mercenary: 9, Monk: 10, Druid: 11 })
    .map(([name, id]) => [name, { treeClassId: id, internalId: id }]));

export const POE2_V1_NEW_ASCENDANCIES: Record<string, { classId: string; ascendClassId: number; internalId: string }> = {
  'Master at Arms': { classId: 'Duelist', ascendClassId: 1, internalId: 'Duelist1' },
  Knight: { classId: 'Duelist', ascendClassId: 2, internalId: 'Duelist2' },
  Assassin: { classId: 'Shadow', ascendClassId: 1, internalId: 'Shadow1' },
  Infiltrator: { classId: 'Shadow', ascendClassId: 2, internalId: 'Shadow2' },
};

export const POE2_ALL_ASCENDANCY_META: Record<string, { classId: string; ascendClassId: number; internalId: string }> = {
  ...POE2_ASCENDANCY_META,
  ...POE2_V1_NEW_ASCENDANCIES,
};

/**
 * Matches upstream PathOfBuilding-PoE2 `TreeData/1_0/tree.lua` `jewelSlots[1..68]`
 * (0-indexed `item.x` / `PassiveJewel_<index>`, including index 50 -> 53779 and index 51 -> 32671).
 */
export const POE2_V1_JEWEL_SLOTS = [
  26725, 36634, 33989, 41263, 60735, 61834, 31683, 28475,
  6230, 48768, 34483, 7960, 46882, 55190, 61419, 2491,
  54127, 32763, 26196, 33631, 21984, 59740, 63132, 36044,
  17788, 62152, 26178, 23960, 39087, 3367, 11184, 36578,
  20785, 42961, 11753, 23788, 54258, 39047, 45196, 40415,
  58953, 19598, 15484, 24912, 22613, 42747, 51396, 47055,
  17820, 38296, 53779, 32671, 25809, 15438, 28544, 36130,
  50864, 29123, 13511, 25970, 344, 60028, 38615, 60234,
  57242, 27860, 16878, 43398,
] as const;

/** Tencent 1.0 names and historical WeGame/CN aliases for PoE 2 classes & ascendancies. */
export const POE2_CLASS_ZH_ALIASES: Readonly<Record<string, string>> = {
  魔巫: 'Sorceress', 行者: 'Monk', 武僧: 'Monk', 游侠: 'Ranger',
  战士: 'Warrior', 佣兵: 'Mercenary', 女巫: 'Witch', 女猎手: 'Huntress', 德鲁伊: 'Druid',
  决斗者: 'Duelist', 暗影: 'Shadow', 暗影刺客: 'Shadow', 影武者: 'Shadow',
  风暴编织者: 'Stormweaver', 塑时术师: 'Chronomancer', 时空法师: 'Chronomancer',
  瓦拉煞的门徒: 'Disciple of Varashta', 瓦拉什塔门徒: 'Disciple of Varashta',
  武圣: 'Martial Artist', 武术家: 'Martial Artist', 祈求者: 'Invoker',
  夏乌拉追随者: 'Acolyte of Chayula', 夏乌拉侍僧: 'Acolyte of Chayula',
  锐眼: 'Deadeye', 追猎者: 'Pathfinder', 泰坦: 'Titan', 战争使者: 'Warbringer',
  奇塔弗匠师: 'Smith of Kitava', 奇塔弗铁匠: 'Smith of Kitava', 战术家: 'Tactician',
  猎巫人: 'Witchhunter', 古灵使徒斗士: 'Gemling Legionnaire', 宝石军团: 'Gemling Legionnaire', 宝石军团长: 'Gemling Legionnaire',
  驱炎使: 'Infernalist', 炼狱师: 'Infernalist', 命源法师: 'Blood Mage', 血法师: 'Blood Mage',
  巫妖: 'Lich', 深渊巫妖: 'Abyssal Lich', 亚马逊: 'Amazon', 灵魂行者: 'Spirit Walker',
  仪祭师: 'Ritualist', 仪式师: 'Ritualist', 神谕者: 'Oracle', 萨满: 'Shaman',
  武器大师: 'Master at Arms', 骑士: 'Knight', 刺客: 'Assassin', 潜行者: 'Infiltrator', 潜入者: 'Infiltrator',
};

export function isPoe2V1Tree(version: string): boolean {
  return /^1[_.]0(?:[_.]|$)/.test(version);
}

const POE2_CLASS_BY_INTERNAL_ID = new Map<number, string>(
  Object.entries(POE2_V1_CLASSES).map(([name, meta]) => [meta.internalId, name]),
);

const POE2_V1_CLASS_BY_TREE_ID = new Map<number, string>(
  Object.entries(POE2_V1_CLASSES).map(([name, meta]) => [meta.treeClassId, name]),
);

const POE2_V0_CLASS_BY_TREE_ID = new Map<number, string>(
  Object.entries(POE2_CLASS_META).map(([name, meta]) => [meta.treeClassId, name]),
);

const POE2_ASC_BY_INTERNAL_ID = new Map<string, { classId: string; ascendancyId: string }>(
  Object.entries(POE2_ALL_ASCENDANCY_META).map(([ascName, meta]) => [
    meta.internalId.toLowerCase(),
    { classId: meta.classId, ascendancyId: ascName },
  ]),
);

/** Reverse-lookup a PoE 2 class by stable `internalId` (GGG `integerId`). */
export function resolvePoe2ClassByInternalId(internalId: number | string | undefined): string | undefined {
  if (internalId === undefined || internalId === '') return undefined;
  const num = Number(internalId);
  return Number.isInteger(num) ? POE2_CLASS_BY_INTERNAL_ID.get(num) : undefined;
}

/** Reverse-lookup a PoE 2 class by tree-version-scoped numeric `classId`. */
export function resolvePoe2ClassByTreeId(
  treeClassId: number | string | undefined,
  treeVersion?: string,
): string | undefined {
  if (treeClassId === undefined || treeClassId === '') return undefined;
  const num = Number(treeClassId);
  if (!Number.isInteger(num)) return undefined;
  const table = isPoe2V1Tree(treeVersion ?? '') ? POE2_V1_CLASS_BY_TREE_ID : POE2_V0_CLASS_BY_TREE_ID;
  return table.get(num);
}

/** Reverse-lookup a PoE 2 `(classId, ascendancyId)` by `ascendancyInternalId` (e.g. `"Shadow1"`). */
export function resolvePoe2AscendancyByInternalId(
  internalId: string | undefined,
): { classId: string; ascendancyId: string } | undefined {
  const clean = internalId?.trim().toLowerCase();
  if (!clean || clean === 'none') return undefined;
  return POE2_ASC_BY_INTERNAL_ID.get(clean);
}

/** Reverse-lookup a PoE 2 ascendancy by `(classId, ascendClassId)`. */
export function resolvePoe2AscendancyByTreeId(
  classId: string | undefined,
  ascendClassId: number | string | undefined,
): string | undefined {
  if (!classId || ascendClassId === undefined || ascendClassId === '') return undefined;
  const num = Number(ascendClassId);
  if (!Number.isInteger(num) || num <= 0) return undefined;
  for (const [ascName, meta] of Object.entries(POE2_ALL_ASCENDANCY_META)) {
    if (meta.classId === classId && meta.ascendClassId === num) {
      return ascName;
    }
  }
  return undefined;
}

/**
 * Resolves PoE 2 `classId` and `ascendancyId` from `<Spec>` attributes
 * (`ascendancyInternalId`, `classInternalId`, `classId`, `ascendClassId`).
 */
export function resolvePoe2ClassFromSpecAttrs(attrs: {
  treeVersion?: string;
  classId?: string;
  ascendClassId?: string;
  classInternalId?: string;
  ascendancyInternalId?: string;
  knownClassId?: string;
}): { classId?: string; ascendancyId?: string } {
  const byAscInternal = resolvePoe2AscendancyByInternalId(attrs.ascendancyInternalId);
  const byClassInternal = resolvePoe2ClassByInternalId(attrs.classInternalId);
  const byTreeClass = resolvePoe2ClassByTreeId(attrs.classId, attrs.treeVersion);

  const resolvedClassId = byAscInternal?.classId ?? byClassInternal ?? byTreeClass;
  const effectiveClassId = resolvedClassId ?? attrs.knownClassId;
  const resolvedAscendancyId =
    byAscInternal?.ascendancyId ??
    resolvePoe2AscendancyByTreeId(effectiveClassId, attrs.ascendClassId);

  return {
    ...(resolvedClassId ? { classId: resolvedClassId } : {}),
    ...(resolvedAscendancyId ? { ascendancyId: resolvedAscendancyId } : {}),
  };
}

/**
 * Infers `(classId, ascendancyId)` from allocated official tree ascendancy nodes
 * (ignoring PoE 1 `bloodline_*` secondary ascendancy nodes).
 */
export function inferClassAndAscendancyFromNodes(
  tree: PassiveTreeData,
  classes: readonly CharacterClassDef[],
  nodeIds: Iterable<number>,
): { classId: string; ascendancyId: string } | undefined {
  const ascOwnerMap = new Map<string, { classId: string; ascendancyId: string }>();
  for (const c of classes) {
    for (const a of c.ascendancies) {
      ascOwnerMap.set(a.id.toLowerCase(), { classId: c.id, ascendancyId: a.id });
    }
  }
  const counts = new Map<string, { classId: string; ascendancyId: string; count: number }>();
  const shadowOverridesBase = new Map<string, Set<string>>();
  for (const id of nodeIds) {
    const node = tree.nodes[id];
    const rawAsc = node?.ascendancyId?.trim();
    if (!rawAsc || rawAsc.toLowerCase().startsWith('bloodline_')) continue;
    const owner = ascOwnerMap.get(rawAsc.toLowerCase());
    if (!owner) continue;
    const prev = counts.get(owner.ascendancyId);
    if (prev) prev.count += 1;
    else counts.set(owner.ascendancyId, { ...owner, count: 1 });
    if (node?.shadowOfNodeId !== undefined) {
      const baseRawAsc = tree.nodes[node.shadowOfNodeId]?.ascendancyId?.trim();
      const baseOwner = baseRawAsc ? ascOwnerMap.get(baseRawAsc.toLowerCase()) : undefined;
      if (baseOwner && baseOwner.ascendancyId !== owner.ascendancyId) {
        let bases = shadowOverridesBase.get(owner.ascendancyId);
        if (!bases) {
          bases = new Set<string>();
          shadowOverridesBase.set(owner.ascendancyId, bases);
        }
        bases.add(baseOwner.ascendancyId);
      }
    }
  }
  // A base ascendancy (e.g. Lich) can never allocate an overriding shadow ascendancy's nodes
  // (e.g. Abyssal Lich), while the shadow ascendancy always allocates shared base nodes.
  const overriddenBases = new Set<string>();
  for (const [shadowAsc, bases] of shadowOverridesBase) {
    const shadowEntry = counts.get(shadowAsc);
    if (!shadowEntry) continue;
    for (const baseAsc of bases) {
      const baseEntry = counts.get(baseAsc);
      if (baseEntry) {
        shadowEntry.count += baseEntry.count;
        overriddenBases.add(baseAsc);
      }
    }
  }
  let best: { classId: string; ascendancyId: string; count: number } | undefined;
  for (const entry of counts.values()) {
    if (overriddenBases.has(entry.ascendancyId)) continue;
    if (!best || entry.count > best.count) best = entry;
  }
  return best ? { classId: best.classId, ascendancyId: best.ascendancyId } : undefined;
}

// Only consult aliases for effects actually offered by the imported node.
const questAliases: Partial<Record<number, { flag?: string; names?: string[] }>> = {
  53229: { flag: 'QuestFlagRewardPassiveMedallionHyenaActive', names: ['烈日部族遗物'] },
  59392: { names: ['卡巴拉部族遗物'] },
  51539: { flag: 'QuestFlagRewardPassiveSnakeLadyPotionUsed1', names: ['岩石之蛇毒饮剂'] },
  1322: { flag: 'QuestFlagRewardPassiveSnakeLadyPotionUsed2' },
  28411: { flag: 'QuestFlagRewardPassiveTattoo3Used', names: ['努葛玛呼的力量文身'] },
  29191: { flag: 'QuestFlagRewardPassiveTattoo2Used', names: ['塔萨里奥的智慧文身'] },
  27836: { flag: 'QuestFlagRewardPassiveTattoo1Used', names: ['塔赫亚的敏捷文身'] },
  53541: { flag: 'QuestFlagRewardPassiveAct4KaomTotemUsed', names: ['岗姆的训诫', '冈姆的训诫'] },
  28333: { names: ['拉奇亚塔的训诫', '拉奇塔的训诫'] },
  37114: { flag: 'QuestFlagRewardPassiveJusticeScaleActive1_' },
};

// Campaign descriptions differ between the character API and the passive tree.
const questStatRules: [RegExp, string][] = [
  [/^\+(\d+)\s*咒符栏$/, '+$1 Charm Slot'],
  [/^咒符效果的?持续时间(?:延长|提高|增加)\s*([+-]?\d+(?:\.\d+)?)%$/, '$1% increased Charm Effect Duration'],
  [/^(?:获得的?)?咒符充能(?:获取量)?(?:提高|增加)\s*([+-]?\d+(?:\.\d+)?)%$/, '$1% increased Charm Charges gained'],
  [/^魔力(?:回复|恢复|再生)(?:速度|率)(?:加快|提高|增加)\s*([+-]?\d+(?:\.\d+)?)%$/, '$1% increased Mana Regeneration Rate'],
  [/^药剂的生命(?:回复|恢复)量?(?:提高|增加)\s*([+-]?\d+(?:\.\d+)?)%$/, '$1% increased Life Recovery from Flasks'],
  [/^药剂的魔力(?:回复|恢复)量?(?:提高|增加)\s*([+-]?\d+(?:\.\d+)?)%$/, '$1% increased Mana Recovery from Flasks'],
  [/^元素异常状态(?:门槛|阈值)(?:提高|增加)\s*(\d+)%$/, '$1% increased Elemental Ailment Threshold'],
  [/^(?:额外\s*)?\+?(\d+)%\s*的?护甲(?:也|同样)?(?:作用|套用)于元素伤害$/, '+$1% of Armour also applies to Elemental Damage'],
  [/^获得(?:等同|相当)于闪避值?\s*(\d+)%\s*的偏(?:斜|转)值$/, 'Gain Deflection Rating equal to $1% of Evasion Rating'],
  [/^能量护盾充能提(?:前|早)\s*(\d+)%\s*开始$/, '$1% faster start of Energy Shield Recharge'],
];

export function normalizeQuestStat(line: string): string {
  const en = normalizeStatLineToPoe2En(line, { target: 'import', item: true });
  if (!/[\u4e00-\u9fff]/.test(en)) return en;
  const simplified = toSimplifiedZh(en);
  for (const [pattern, replacement] of questStatRules) {
    if (pattern.test(simplified)) return simplified.replace(pattern, replacement);
  }
  return en;
}

export function questOverrideExplicitStats(override: {
  stats?: readonly unknown[];
}): string[] {
  return (override.stats ?? [])
    .filter((line): line is string => typeof line === 'string')
    .flatMap(line => line.split(/\r?\n/))
    .map(normalizeQuestStat)
    .filter(Boolean);
}

export function questOverrideFallbackStats(override: {
  grantedStrength?: number; grantedDexterity?: number; grantedIntelligence?: number;
}): string[] {
  const stats: string[] = [];
  for (const [attribute, value] of [
    ['Strength', override.grantedStrength], ['Dexterity', override.grantedDexterity], ['Intelligence', override.grantedIntelligence],
  ] as const) {
    if (value && value > 0) stats.push('+' + value + ' to ' + attribute);
  }
  return stats;
}

export function questOverrideStats(override: {
  stats?: readonly unknown[]; grantedStrength?: number; grantedDexterity?: number; grantedIntelligence?: number;
}): string[] {
  const explicit = questOverrideExplicitStats(override);
  return explicit.length ? explicit : questOverrideFallbackStats(override);
}

export function parseBrokenBossFaces(line: unknown): number | undefined {
  if (typeof line !== 'string') return undefined;
  const match = line.trim().match(/^(\d+)\s*(?:[个個]\s*)?(?:\[BrokenFace\|[^\]]+\]|Broken\s+Boss\s+Faces?|毁面首领|毀面首領)$/i);
  if (!match) return undefined;
  const count = Number(match[1]);
  return Number.isSafeInteger(count) ? count : undefined;
}

function normalizeVariantLine(text: string): string {
  return text
    .replace(/<[a-z_]+>\{([^}]+)\}/gi, '$1')
    .replace(/\[(?:[^|\]]+\|)?([^\]]+)\]/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:[•·]|[-–—](?!\d))\s*/, '')
    .replace(/^获得(技能|物品)\s*[:：]\s*/, '赋予$1：')
    .replace(/^獲得(技能|物品)\s*[:：]\s*/, '賦予$1：')
    .replace(/^(赋予|賦予)(技能|物品)\s*[:：]\s*/, '$1$2：')
    .toLowerCase();
}

function splitVariantLines(lines: readonly unknown[]): { raw: Set<string>; sim: Set<string> } {
  const raw = new Set<string>();
  const sim = new Set<string>();
  for (const entry of lines) {
    if (typeof entry !== 'string') continue;
    for (const part of entry.split(/\r?\n/)) {
      const cleaned = normalizeVariantLine(part);
      if (!cleaned) continue;
      raw.add(cleaned);
      sim.add(toSimplifiedZh(cleaned).toLowerCase());
    }
  }
  return { raw, sim };
}

/**
 * Shared PoE 2 multi-choice passive variant matcher across PoB XML, WeGame, and GGG/OAuth importers.
 * Resolution order: exact ID or quest flag -> unique explicit stat-line set/subset/distinguishing match
 * (narrowed by ambiguous multi-match name when applicable, splitting embedded newlines and stripping markup) ->
 * unique localized name or alias -> unique `grantedSkill` token match ->
 * fallback synthesized stat lists (only when no explicit stat lines were provided).
 */
export function matchPassiveVariantEffect(
  variantEffects: readonly PassiveNodeVariantEffect[] | undefined,
  override: {
    id?: string | number;
    name?: string;
    grantedSkill?: string;
    statLists?: ReadonlyArray<readonly unknown[]>;
    fallbackStatLists?: ReadonlyArray<readonly unknown[]>;
  },
): PassiveNodeVariantEffect | undefined {
  if (!variantEffects?.length) return undefined;

  const rawId = override.id !== undefined ? String(override.id).trim() : '';
  if (rawId) {
    const byId = variantEffects.find((effect) => String(effect.id) === rawId || questAliases[effect.id]?.flag === rawId);
    if (byId) return byId;
  }

  const rawName = override.name ? normalizeVariantLine(override.name) : '';
  const simName = rawName ? toSimplifiedZh(rawName).toLowerCase() : '';
  const nameMatches = rawName
    ? variantEffects.filter((effect) =>
        [effect.name.en, effect.name.zh, effect.name.zhTw, ...questAliases[effect.id]?.names ?? []].some((candidate) => {
          const norm = candidate ? normalizeVariantLine(candidate) : '';
          return Boolean(norm) && (norm === rawName || toSimplifiedZh(norm).toLowerCase() === simName);
        }),
      )
    : [];
  const candidates = nameMatches.length > 1 ? nameMatches : variantEffects;

  const matchByStatLists = (
    lists: ReadonlyArray<{ raw: Set<string>; sim: Set<string> }>,
  ): PassiveNodeVariantEffect | undefined => {
    if (lists.length === 0) return undefined;
    const effectLineSets = (effect: PassiveNodeVariantEffect) =>
      [effect.stats, effect.statsZh, effect.statsZhTw]
        .filter((arr): arr is string[] => Array.isArray(arr) && arr.length > 0)
        .map((arr) => splitVariantLines(arr))
        .filter((sets) => sets.raw.size > 0);

    const isSetEqual = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean =>
      a.size === b.size && [...a].every((item) => b.has(item));
    const isSubset = (sub: ReadonlySet<string>, sup: ReadonlySet<string>): boolean =>
      sub.size > 0 && [...sub].every((item) => sup.has(item));

    for (const { raw: ovRawSet, sim: ovSimSet } of lists) {
      const exactMatches = candidates.filter((effect) =>
        effectLineSets(effect).some(
          ({ raw, sim }) => isSetEqual(ovRawSet, raw) || isSetEqual(ovSimSet, sim),
        ),
      );
      if (exactMatches.length === 1) return exactMatches[0];

      const ovSubsetMatches = candidates.filter((effect) =>
        effectLineSets(effect).some(
          ({ raw, sim }) => isSubset(ovRawSet, raw) || isSubset(ovSimSet, sim),
        ),
      );
      if (ovSubsetMatches.length === 1) return ovSubsetMatches[0];

      const effSubsetMatches = candidates.filter((effect) =>
        effectLineSets(effect).some(
          ({ raw, sim }) => isSubset(raw, ovRawSet) || isSubset(sim, ovSimSet),
        ),
      );
      if (effSubsetMatches.length === 1) return effSubsetMatches[0];
    }

    if (candidates.length > 1) {
      const candidateSets = candidates.map((effect) => {
        const raw = new Set<string>();
        const sim = new Set<string>();
        for (const sets of effectLineSets(effect)) {
          for (const line of sets.raw) raw.add(line);
          for (const line of sets.sim) sim.add(line);
        }
        return { effect, raw, sim };
      });

      const uniqueRawLines = new Set<string>();
      const uniqueSimLines = new Set<string>();
      for (const { raw, sim } of lists) {
        for (const line of raw) uniqueRawLines.add(line);
        for (const line of sim) uniqueSimLines.add(line);
      }

      const distinguished = new Set<PassiveNodeVariantEffect>();
      for (const line of uniqueRawLines) {
        const matching = candidateSets.filter((c) => c.raw.has(line));
        if (matching.length === 1) distinguished.add(matching[0]!.effect);
      }
      for (const line of uniqueSimLines) {
        const matching = candidateSets.filter((c) => c.sim.has(line));
        if (matching.length === 1) distinguished.add(matching[0]!.effect);
      }
      if (distinguished.size === 1) {
        return [...distinguished][0];
      }
    }
    return undefined;
  };

  const statLists = (override.statLists ?? [])
    .map((list) => splitVariantLines(list))
    .filter((sets) => sets.raw.size > 0);
  const byExplicitStats = matchByStatLists(statLists);
  if (byExplicitStats) return byExplicitStats;

  if (nameMatches.length === 1) {
    return nameMatches[0];
  }

  const rawGrantedSkill = override.grantedSkill?.trim() ?? '';
  if (rawGrantedSkill && candidates.length > 1) {
    const skillToken = rawGrantedSkill
      .replace(/^.*\//, '')
      .replace(/^SkillGem(?:Ascendancy)?/i, '')
      .replace(/[^a-z0-9]/gi, '')
      .toLowerCase();
    if (skillToken) {
      const grantMatches = candidates.filter((effect) =>
        (effect.stats ?? []).some((line) =>
          line.split(/\r?\n/).some((part) => {
            const m = normalizeVariantLine(part).match(/^grants (?:skill|item):\s*(.+)$/i);
            if (!m) return false;
            return m[1]!.replace(/[^a-z0-9]/gi, '').toLowerCase() === skillToken;
          }),
        ),
      );
      if (grantMatches.length === 1) return grantMatches[0];
    }
  }

  if (statLists.length === 0) {
    const fallbackStatLists = (override.fallbackStatLists ?? [])
      .map((list) => splitVariantLines(list))
      .filter((sets) => sets.raw.size > 0);
    const byFallbackStats = matchByStatLists(fallbackStatLists);
    if (byFallbackStats) return byFallbackStats;
  }

  return undefined;
}

/**
 * Returns true if `candidateStartNodeId` differs from `realStartNodeId` and has no
 * adjacent allocated nodes in `tree` (safe to prune as a stray default start node).
 */
export function isDisconnectedWrongStartNode(
  tree: PassiveTreeData,
  candidateStartNodeId: number | undefined,
  realStartNodeId: number | undefined,
  allocatedNodeSet: ReadonlySet<number>,
): boolean {
  if (!candidateStartNodeId || !realStartNodeId || candidateStartNodeId === realStartNodeId) {
    return false;
  }
  const node = tree.nodes[candidateStartNodeId];
  if (!node) return false;
  return !node.adjacent.some((adj) => allocatedNodeSet.has(adj));
}

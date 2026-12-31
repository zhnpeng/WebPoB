import { identifyItemGrant } from './poe2/itemSkillEffects.js';
import { getCleanItemModLines, isShieldItemType } from '@webpob/core';
import type {
  ArmourBaseStats,
  EquipmentSlotId,
  GameId,
  Item,
  ItemGrantedSkillRef,
  ItemModBucket,
  ItemModLine,
  ItemRarity,
  WeaponBaseStats,
} from '@webpob/core';
import {
  getPoe2RunesData, isPoe2RenamedOldBase, getBaseItemStats, getUniquesForGame, listBaseItemsForGame,
  lookupUniqueNameEnFromZh, resolveBaseItemName, resolvePoe2RuneNameToEn,
} from '@webpob/data';
import {
  normalizeNumericRangeSeparators,
  normalizeStatLineToEn,
  normalizeStatLineToPoe2En,
  stripRolledValueRanges,
  toSimplifiedZh,
  UNSCALABLE_VALUE_SUFFIX,
} from '@webpob/i18n';
import {
  extractModRanges,
  interpolateModRanges,
  parseModLineRangeTag,
  parseModLineVariantTag,
  resolveMagicUtilityFlaskBase,
  shouldIncludeVariantLine,
  type ItemVariantSelection,
} from './pobXmlHelpers.js';

export interface ParseItemOptions {
  /** Selected primary unique variant index from `<Item variant="N">`. */
  variant?: number;
  /** Additional selected alt variant indices from `<Item variantAlt="N" ...>`. */
  variantAlts?: number[];
  /** Explicit effect IDs for PoE 2 grant lines with ambiguous names. */
  grantSkillIds?: ReadonlyMap<string, string>;
  /** Keep inline crafting tags in addition to structured modifier metadata. */
  preserveCraftTags?: boolean;
}

// PoB2 recognizes "player maximum Life" on a minion modifier. Keep the client
// wording in the item model and preserve tags and unrolled values on export.
export function normalizePoe2MinionLife(line: string, target: 'import' | 'export'): string {
  return line.replace(
    /^((?:\{[^}]+\})*Minions (?:deal [\d().-]+% increased Damage|have [\d().-]+% increased Critical Hit Chance) per \d+) (?:of your|player) maximum Life$/gim,
    target === 'export' ? '$1 player maximum Life' : '$1 of your maximum Life',
  );
}

const GRANTED_SKILL_LINE = /^(?:Grants\s+Skill|授予技能|获得技能|獲得技能|赋予技能|賦予技能)\s*[:：]/i;
const ITEM_CLASS_HEADER = /^(?:Item Class|物品类别|物品种类|物品类型)\s*[:：]\s*(.+)$/i;
const RARITY_HEADER = /^(?:Rarity|稀\s*[有缺]\s*度)\s*[:：]\s*(.+)$/i;
const FLASK_OR_CHARM_STATE_LINE = /^(?:(?:Recovers\s+.+\s+over\s+.+\s+Seconds?|Lasts\s+\d+(?:\.\d+)?(?:\s*\([^)]*\))?\s+Seconds?|Consumes\s+\d+.*\s+of\s+\d+.*\s+Charges?\s+on\s+use|Currently\s+has\s+\d+.*\s+Charges?|持续\s*\d+(?:\.\d+)?(?:\s*[（(][^）)]*[）)])?\s*秒)(?:\s*[（(][^）)]*[）)])?\s*$|在\s*\d+(?:\.\d+)?\s*秒[内內]\s*回[复復]|(?:使用时|每次使用)\s*消耗\s*\d+.*充能|(?:当前|目前)\s*拥有\s*\d+.*充能)/i;
const ITEM_PROPERTY_LABELS = [
  'Quality|品质|Implicits|Sockets|插槽|Rune|符文|Item ?Level|物品等级|LevelReq|Level|等级|Requires|Requirements|需求|需求等级',
  'Radius|范围|半径|影响范围|Limited to|仅限|Catalyst|CatalystQuality|Charm Slots|咒符栏位?|护符栏位?',
  String.raw`Base Variant|Base Type Id|Selected Base Variant|Variant|Version|Selected Variant|Selected Version|Selected Variant Group|(?:Selected|Has) Alt Variant(?:\s*(?:Two|Three|Four|Five|[2-5]))?`,
  'Allow Duplicate Variants|Prefix|Suffix|Crafted|Unique ID|League|Note|备注|ModRange',
  'Armour|护甲值?|Evasion Rating|Evasion|闪避值?|Energy Shield|能量护盾|Runic Ward|Ward|符文结界|符文保护|结界',
  'Block Chance|Chance to Block|Block|格挡(?:几率|机率|率)|Deflection(?: Rating)?|偏转(?:值|率)?|偏斜(?:值|率)?|Spirit|精魂',
  'Physical Damage|物理伤害|Fire Damage|火焰伤害|Cold Damage|冰霜伤害|冰冷伤害|Lightning Damage|闪电伤害|Chaos Damage|混沌伤害|Elemental Damage|元素伤害',
  'Critical Strike Chance|Critical Hit Chance|(?:击中|攻击)?暴击(?:几率|机率|率)|Attacks per Second|每秒攻击次数|攻击速度',
  'Weapon Range|武器范围|攻击范围|Reload Time|装填时间',
];
const ITEM_PROPERTY_LINE = new RegExp(String.raw`^(?:${ITEM_PROPERTY_LABELS.join('|')})\s*[:：]`, 'i');
const ITEM_STATE_LINE = /^(?:Corrupted|Twice Corrupted|Mirrored|Unidentified|Split|Sanctified|Desecrated (?:Prefix|Suffix)|Fractured Item|Synthesised Item|(?:Shaper|Elder|Crusader|Hunter|Redeemer|Warlord) Item|(?:已|双[重倍])(?:腐化|[汙污]染)|已复制|未鉴定|已分裂|已圣化|(?:分裂|破溃|追忆)物品|(?:渎灵|亵渎)(?:前缀|后缀)|-{4,})$/i;

/** Match metadata after Chinese phrase and character normalization. */
export function isItemHeaderOrMetaLine(line: string): boolean {
  return ITEM_CLASS_HEADER.test(line) || RARITY_HEADER.test(line) || ITEM_PROPERTY_LINE.test(line) ||
    /^(?:Quality|品质)\s*[（(][^)）]+[)）]\s*[:：]/i.test(line) ||
    ITEM_STATE_LINE.test(line) || FLASK_OR_CHARM_STATE_LINE.test(line) ||
    POE1_EXARCH_HEADER_LINE_RE.test(line) || POE1_EATER_HEADER_LINE_RE.test(line) || /^<ModRange\b/i.test(line);
}

export function isStructuredItemHeader(line: string): boolean {
  return ITEM_CLASS_HEADER.test(line) || RARITY_HEADER.test(line) || /^(?:Implicits\s*[:：]|-{4,}$)/i.test(line);
}

const CLIPBOARD_MOD_SOURCES = {
  implicit: '基底|固有|固定', enchant: '附魔', crafted: '工艺|工藝',
  fractured: '分裂|破溃|破潰|已锁定|已鎖定|锁定|鎖定',
  desecrated: '渎灵|瀆靈|亵渎|亵瀆|褻瀆|褻渎|深渊|深淵',
  rune: 'augment|符文|增幅|镶嵌物|鑲嵌物', mutated: '变异|變異',
  bloodforged: '血锻|血鍛|血铸|血鑄', veiled: 'unveiled|加密|隐匿|隱匿',
} as const;
type ModSource = keyof typeof CLIPBOARD_MOD_SOURCES;
const MOD_SOURCE_BY_ALIAS = new Map<string, ModSource>(Object.entries(CLIPBOARD_MOD_SOURCES)
  .flatMap(([source, aliases]) => [source, ...aliases.split('|')].map(alias => [alias, source as ModSource])));
const MOD_SOURCE_TOKENS = [...MOD_SOURCE_BY_ALIAS.keys()].join('|');
// The parentheses in the localized Trigger Craft support name are part of the name.
const CLIPBOARD_MOD_SOURCE_SUFFIX = String.raw`[（(]\s*(${MOD_SOURCE_TOKENS})\s*[）)](?!辅助|輔助)`;
const CLIPBOARD_MOD_SOURCE_RE = new RegExp(String.raw`\s*${CLIPBOARD_MOD_SOURCE_SUFFIX}`, 'gi');
export const ITEM_MOD_SOURCE_TAG_RE = new RegExp(
  String.raw`\{(${Object.keys(CLIPBOARD_MOD_SOURCES).join('|')}|unveiled)\}|${CLIPBOARD_MOD_SOURCE_SUFFIX}|\{forgemark:([^}\s]+)\}|\{forgemarkside:([PS])\}`, 'gi',
);
export function canonicalItemModSource(token: string): ModSource | undefined {
  return MOD_SOURCE_BY_ALIAS.get(token.toLowerCase());
}

const ADVANCED_ZH_MOD_TYPES: Readonly<Record<string, string>> = {
  前缀: 'Prefix', 后缀: 'Suffix', 传奇: 'Unique', 暗金: 'Unique',
  基底: 'Implicit', 固有: 'Implicit', 固定: 'Implicit', 附魔: 'Enchant',
  符文: 'Rune', 增幅: 'Rune', 镶嵌物: 'Rune', 工艺: 'Crafted',
  分裂: 'Fractured', 破溃: 'Fractured', 亵渎: 'Desecrated', 渎灵: 'Desecrated',
  瓦尔传奇: 'Mutated', 瓦尔暗金: 'Mutated', 培育: 'Mutated', 栽培: 'Mutated', 变异: 'Mutated',
  血锻: 'Bloodforged', 血铸: 'Bloodforged', 加密: 'Veiled', 隐匿: 'Veiled',
};
const ADVANCED_ZH_MOD_TYPE_PATTERN = String.raw`(${Object.keys(ADVANCED_ZH_MOD_TYPES).join('|')})\s*(?:词缀|词条)`;
const ADVANCED_ZH_MOD_TYPE = new RegExp(`^${ADVANCED_ZH_MOD_TYPE_PATTERN}`);
export const ADVANCED_MOD_HEADER_LINE = new RegExp(
  String.raw`^\{\s*(?:(?:Prefix|Suffix|Unique|Implicit|Explicit|Crafted|Fractured|Desecrated|Corrupted|Enchant|Mutated|Bloodforged|Veiled|Unveiled|Vaal|Runic|Rune|Master)\b|${ADVANCED_ZH_MOD_TYPE_PATTERN}|[^}]*\bEnhancement\b)[^}]*\}$`, 'i',
);
const MODIFIER_LINE_SIGNAL = /[\d%+]|\b(?:You|Your|Grants?|Gain|Cannot|Can|Skills?|Hits?|Damage|Converts?|Socketed|Allocates|Has|Have|Counts|Always|Never|Immune|Unaffected|Enemies|Allies|Minions?|Companions?|Nearby|While|When|Adds?|Deals?|Inflict|Trigger|Spells?|Attacks?|Projectiles?|Critical|Armour|Evasion|Energy Shield|Life|Mana|Spirit|Resistances?|Ailments?|Curses?|Flasks?|Charms?|Charges?|Block|Dodge|Stun|Freeze|Chill|Shock|Ignite|Bleed|Poison|Wither|Lucky|Unlucky)\b|技能|伤害|傷害|获得|獲得|无法|無法|不能|可以|抗性|生命|魔力|精魂|护盾|護盾|护甲|護甲|闪避|閃避|暴击|暴擊/i;
const FLAVOUR_SENTENCE_PUNCTUATION = /[.!?…—"”「」『』。！？]/;
const EXPLICIT_FLAVOUR_PLACEHOLDER = /\bflavou?r\s+text\b/i;

interface AdvancedModHeaderMeta {
  prefix?: boolean;
  suffix?: boolean;
  crafted?: boolean;
  fractured?: boolean;
  desecrated?: boolean;
  mutated?: boolean;
  bloodforged?: boolean;
  veiled?: boolean;
  enchant?: boolean;
  implicit?: boolean;
  rune?: boolean;
  modTags?: string[];
}

function parseAdvancedModHeader(line: string): AdvancedModHeaderMeta | undefined {
  const trimmed = line.trim();
  if (!ADVANCED_MOD_HEADER_LINE.test(trimmed)) return undefined;
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return undefined;
  const parts = inner.split(/\s+[—–-]\s+/);
  const rawHead = parts[0] ?? '';
  const meta: AdvancedModHeaderMeta = {};
  if (/\bEnhancement\b/i.test(rawHead)) {
    meta.enchant = true;
  }
  const normalizedHead = rawHead
    .replace(ADVANCED_ZH_MOD_TYPE, (_, kind: string) => `${ADVANCED_ZH_MOD_TYPES[kind]} Modifier`)
    .replace(/\bVaal\s+Unique\b/gi, 'Mutated');
  const flagSource = normalizedHead.match(/^(.*?)\bModifier\b/i)?.[1] ?? normalizedHead;
  for (const word of flagSource.match(/[A-Za-z]+/g) ?? []) {
    const w = word.toLowerCase();
    if (w === 'prefix') meta.prefix = true;
    else if (w === 'suffix') meta.suffix = true;
    else if (w === 'crafted') meta.crafted = true;
    else if (w === 'fractured') meta.fractured = true;
    else if (w === 'desecrated') meta.desecrated = true;
    else if (w === 'mutated') meta.mutated = true;
    else if (w === 'bloodforged') meta.bloodforged = true;
    else if (w === 'veiled' || w === 'unveiled') meta.veiled = true;
    else if (w === 'enchant') meta.enchant = true;
    else if (w === 'implicit') meta.implicit = true;
    else if (w === 'rune' || w === 'runic') meta.rune = true;
  }
  const tagsCandidate = parts[1]?.trim();
  if (tagsCandidate && !/^\d+%\s*(?:increased|reduced)/i.test(tagsCandidate)) {
    const tags = tagsCandidate
      .split(/[,，、]/)
      .map((t) => t.trim().toLowerCase().replace(/\s+/g, '_'))
      .filter(Boolean);
    if (tags.length > 0) {
      meta.modTags = tags;
    }
  }
  return meta;
}

// Clipboard flavour has no marker of its own. Only discard a positively identified
// trailing prose section after explicits have started, never sections carrying
// advanced-copy modifier headers or unpunctuated modifier/keystone text.
function isTrailingClipboardFlavourSection(
  section: readonly string[],
  hasAdvancedModHeader: boolean,
): boolean {
  if (hasAdvancedModHeader || section.length === 0) return false;
  if (section.some(line => MODIFIER_LINE_SIGNAL.test(line))) return false;
  return section.some((line) => {
    const trimmed = line.trim();
    return FLAVOUR_SENTENCE_PUNCTUATION.test(trimmed) || EXPLICIT_FLAVOUR_PLACEHOLDER.test(trimmed);
  });
}

/** Shield tags take precedence over names and defences, including Ward-only bases. */
function resolveShieldRuneKey(
  baseName: string,
  craftTags: readonly string[] | undefined,
  armour: { armour?: number; evasion?: number; energyShield?: number } | undefined,
): string {
  if (craftTags?.includes('dex_shield') || craftTags?.includes('buckler')) return 'buckler';
  if (craftTags?.includes('str_dex_shield')) return 'targe';
  if (craftTags?.includes('str_int_shield')) return 'crest shield';
  if (craftTags?.includes('str_shield')) return 'tower shield';
  if (/\bbuckler\b/i.test(baseName)) return 'buckler';
  if (/\btarge\b/i.test(baseName)) return 'targe';
  if (/\bcrest\s+shield\b/i.test(baseName)) return 'crest shield';
  if (/\btower\s+shield\b/i.test(baseName)) return 'tower shield';
  if (armour?.evasion && !armour.armour && !armour.energyShield) return 'buckler';
  if (armour?.armour && armour.evasion) return 'targe';
  if (armour?.armour && armour.energyShield) return 'crest shield';
  return 'tower shield';
}

/** Recover a bounded multiset of augments from the totals on a game clipboard item. */
function inferPastedPoe2Runes(baseName: string, socketCount: number, runeLines: string[], mods: string[]): string[] {
  const dataset = getPoe2RunesData() as import('@webpob/core').Poe2RunesDataset | null;
  if (!dataset?.runes || socketCount < 1 || socketCount > 10 || !runeLines.length) return [];
  const base = getBaseItemStats(baseName, 0, 'poe2');
  const type = (base?.itemType ?? baseName).toLowerCase();
  const keys = /wand|runic fork/.test(type) ? ['wand', 'caster']
    : /sceptre/.test(type) ? ['sceptre', 'caster']
    : type === 'staff' ? ['staff', 'caster']
    : base?.weapon ? [type, 'weapon']
    : /shield|buckler|targe/.test(type) || /\b(?:shield|buckler|targe)\b/i.test(baseName)
      ? [resolveShieldRuneKey(baseName, base?.craftTags, base?.armour), 'shield', 'armour'] : [type, 'armour'];
  const signature = (line: string) =>
    normalizeStatLineToPoe2En(line.replace(/\{[^}]+\}/g, ''), { target: 'import', item: true })
      .toLowerCase()
      .replace(/[+-]?\d+(?:\.\d+)?/g, '#');
  const numbers = (line: string) => [...line.matchAll(/[+-]?\d+(?:\.\d+)?/g)].map(m => Number(m[0]));
  const targets = runeLines.map(line => ({ key: signature(line), nums: numbers(line) }));
  const remaining = targets.flatMap(t => t.nums);
  const candidates: Array<{ name: string; values: number[]; limit: number }> = [];
  const effect = (kind: string) => 1 + mods.reduce((sum, line) => {
    const m = line.match(/^(\d+)% increased effect of Socketed (Runes|Soul Cores|Runes and Soul Cores|Augment Items)$/i);
    return sum + (m && (m[2] === 'Augment Items' || m[2] === 'Runes and Soul Cores' || m[2] === (kind === 'SoulCore' ? 'Soul Cores' : 'Runes')) ? Number(m[1]) : 0);
  }, 0) / 100;
  for (const [name, rawSlots] of Object.entries(dataset.runes)) {
    if (name !== resolvePoe2RuneNameToEn(name)) continue;
    const slots = rawSlots as Record<string, { lines?: string[]; type?: string; limit?: number }>;
    const sub = keys.map(key => slots[key]).find(Boolean);
    if (!sub?.lines?.length) continue;
    const values = remaining.map(() => 0);
    let valid = true;
    for (const line of sub.lines) {
      const index = targets.findIndex(t => t.key === signature(line));
      const nums = numbers(line);
      if (index < 0 || nums.length !== targets[index]!.nums.length) { valid = false; break; }
      const offset = targets.slice(0, index).reduce((n, t) => n + t.nums.length, 0);
      nums.forEach((n, i) => { values[offset + i]! += Math.trunc(n * effect(sub.type ?? 'Rune') * 1000) / 1000; });
    }
    if (valid && values.some(n => n !== 0) && values.every((n, i) => n >= 0 && n <= remaining[i]! + 1e-6)) {
      candidates.push({ name, values, limit: sub.limit ?? socketCount });
    }
  }
  let best: string[] = [], bestKinds = Infinity, attempts = 0;
  const search = (start: number, rest: number[], chosen: string[], kinds: number) => {
    if (++attempts > 50000 || kinds > bestKinds) return;
    if (rest.every(n => Math.abs(n) < 1e-6)) {
      if (kinds < bestKinds || (kinds === bestKinds && chosen.length < best.length)) { best = chosen; bestKinds = kinds; }
      return;
    }
    if (chosen.length >= socketCount) return;
    for (let i = start; i < candidates.length; i++) {
      const c = candidates[i]!;
      for (let count = Math.min(c.limit, socketCount - chosen.length); count > 0; count--) {
        const next = rest.map((n, j) => n - c.values[j]! * count);
        if (next.some(n => n < -1e-6)) continue;
        search(i + 1, next, [...chosen, ...Array<string>(count).fill(c.name)], kinds + 1);
      }
    }
  };
  search(0, remaining, [], 0);
  return best;
}

const CATALYST_KINDS_ZH: ReadonlyMap<string, string> = new Map(Object.entries({
  闪电: 'Lightning', 火焰: 'Fire', 冰霜: 'Cold', 冰冷: 'Cold', 混沌: 'Chaos',
  物理与混沌: 'Physical and Chaos', 物理和混沌: 'Physical and Chaos',
  物理: 'Physical', 元素: 'Elemental', 攻击: 'Attack', 施法: 'Caster', 施法者: 'Caster', 法术: 'Caster',
  速度: 'Speed', 生命与魔力: 'Life and Mana', 生命和魔力: 'Life and Mana', '生命、魔力': 'Life and Mana',
  生命: 'Life', 魔力: 'Mana', 防御: 'Defence', 防禦: 'Defence',
  '护甲、闪避和能量护盾': 'Defence', '护甲、闪避与能量护盾': 'Defence',
  属性: 'Attribute', 抗性: 'Resistance', 暴击: 'Critical',
  召唤生物: 'Minion', 召唤物: 'Minion', 召唤: 'Minion', 前缀: 'Prefix', 后缀: 'Suffix',
}));

const POE2_CATALYST_CANONICAL_MAP: Readonly<Record<string, string>> = {
  life: 'Flesh',
  flesh: 'Flesh',
  mana: 'Neural',
  neural: 'Neural',
  defence: 'Carapace',
  defences: 'Carapace',
  carapace: 'Carapace',
  physical: "Uul-Netol's",
  'physical damage': "Uul-Netol's",
  'uul-netol': "Uul-Netol's",
  "uul-netol's": "Uul-Netol's",
  fire: "Xoph's",
  'fire damage': "Xoph's",
  xoph: "Xoph's",
  "xoph's": "Xoph's",
  cold: "Tul's",
  'cold damage': "Tul's",
  tul: "Tul's",
  "tul's": "Tul's",
  lightning: "Esh's",
  'lightning damage': "Esh's",
  esh: "Esh's",
  "esh's": "Esh's",
  chaos: "Chayula's",
  'chaos damage': "Chayula's",
  chayula: "Chayula's",
  "chayula's": "Chayula's",
  attack: 'Reaver',
  reaver: 'Reaver',
  caster: 'Sibilant',
  sibilant: 'Sibilant',
  speed: 'Skittering',
  skittering: 'Skittering',
  attribute: 'Adaptive',
  attributes: 'Adaptive',
  adaptive: 'Adaptive',
  minion: 'Necrotic',
  necrotic: 'Necrotic',
  prefix: 'Sinistral',
  sinistral: 'Sinistral',
  suffix: 'Dextral',
  dextral: 'Dextral',
};

/** Maps PoE 2 clipboard Catalyst display names (e.g. `Life Modifiers`) to canonical PoB2 catalyst keys (`Flesh`). */
export function canonicalizePoe2Catalyst(raw: string): string {
  const trimmed = raw.trim();
  const key = trimmed.toLowerCase().replace(/\s+modifiers$/i, '').trim();
  return POE2_CATALYST_CANONICAL_MAP[key] ?? trimmed;
}

export function getCatalystTags(game: GameId, catalyst?: string, catalystQuality?: number): readonly string[] | undefined {
  if (!catalyst || !catalystQuality || catalystQuality <= 0) return;
  const POE1_CATALYST_TAG_GROUPS: Readonly<Record<string, readonly string[]>> = {
    'physical and chaos damage': ['physical_damage', 'chaos_damage', 'physical', 'chaos'],
    'elemental damage': ['jewellery_elemental', 'elemental_damage', 'elemental'],
    'defences': ['jewellery_defense', 'defences', 'armour', 'evasion', 'energyshield'],
    'resistances': ['jewellery_resistance', 'elemental_resistance', 'chaos_resistance', 'resistance'],
    'attributes': ['jewellery_attribute', 'attribute'],
    'lightning damage': ['lightning_damage', 'lightning'],
    'fire damage': ['fire_damage', 'fire'],
    'cold damage': ['cold_damage', 'cold'],
    'chaos damage': ['chaos_damage', 'chaos'],
    'physical damage': ['physical_damage', 'physical'],
    abrasive: ['attack'],
    attack: ['attack'],
    accelerating: ['speed'],
    speed: ['speed'],
    dextral: ['suffix'],
    suffix: ['suffix'],
    fertile: ['resource', 'life', 'mana'],
    'life and mana': ['resource', 'life', 'mana'],
    imbued: ['caster'],
    caster: ['caster'],
    intrinsic: ['jewellery_attribute', 'attribute'],
    attribute: ['jewellery_attribute', 'attribute'],
    noxious: ['physical_damage', 'chaos_damage', 'physical', 'chaos'],
    'physical and chaos': ['physical_damage', 'chaos_damage', 'physical', 'chaos'],
    prismatic: ['jewellery_resistance', 'elemental_resistance', 'chaos_resistance', 'resistance'],
    resistance: ['jewellery_resistance', 'elemental_resistance', 'chaos_resistance', 'resistance'],
    sinistral: ['prefix'],
    prefix: ['prefix'],
    tempering: ['jewellery_defense', 'defences', 'armour', 'evasion', 'energyshield'],
    defence: ['jewellery_defense', 'defences', 'armour', 'evasion', 'energyshield'],
    turbulent: ['jewellery_elemental', 'elemental_damage', 'elemental'],
    elemental: ['jewellery_elemental', 'elemental_damage', 'elemental'],
    unstable: ['critical'],
    critical: ['critical'],
  };
  const POE2_CATALYST_TAG_GROUPS: Readonly<Record<string, readonly string[]>> = {
    'physical and chaos damage': ['physical_damage', 'chaos_damage', 'physical', 'chaos'],
    'elemental damage': ['jewellery_elemental', 'elemental_damage', 'elemental'],
    'defences': ['jewellery_defense', 'defences', 'armour', 'evasion', 'energyshield', 'energy_shield'],
    'resistances': ['jewellery_resistance', 'elemental_resistance', 'chaos_resistance', 'resistance'],
    'attributes': ['jewellery_attribute', 'attribute'],
    'lightning damage': ['lightning_damage', 'lightning'],
    'fire damage': ['fire_damage', 'fire'],
    'cold damage': ['cold_damage', 'cold'],
    'chaos damage': ['chaos_damage', 'chaos'],
    'physical damage': ['physical_damage', 'physical'],
    flesh: ['life'],
    life: ['life'],
    neural: ['mana'],
    mana: ['mana'],
    carapace: ['defences', 'armour', 'evasion', 'energyshield', 'energy_shield'],
    defence: ['defences', 'armour', 'evasion', 'energyshield', 'energy_shield'],
    "uul-netol's": ['physical'],
    'uul-netol': ['physical'],
    physical: ['physical'],
    "xoph's": ['fire'],
    xoph: ['fire'],
    fire: ['fire'],
    "tul's": ['cold'],
    tul: ['cold'],
    cold: ['cold'],
    "esh's": ['lightning'],
    esh: ['lightning'],
    lightning: ['lightning'],
    "chayula's": ['chaos'],
    chayula: ['chaos'],
    chaos: ['chaos'],
    reaver: ['attack'],
    attack: ['attack'],
    sibilant: ['caster'],
    caster: ['caster'],
    skittering: ['speed', 'caster_speed'],
    speed: ['speed', 'caster_speed'],
    adaptive: ['attribute'],
    attribute: ['attribute'],
    necrotic: ['minion'],
    minion: ['minion'],
    sinistral: ['prefix'],
    prefix: ['prefix'],
    dextral: ['suffix'],
    suffix: ['suffix'],
  };
  const key = catalyst.trim().toLowerCase().replace(/\s*modifiers\s*$/i, '');
  return (game === 'poe2' ? POE2_CATALYST_TAG_GROUPS : POE1_CATALYST_TAG_GROUPS)[key];
}

/** Shared clipboard/API catalyst property decoder; ordinary quality is deliberately excluded. */
export function parseCatalystQualityProperty(
  name: string,
  value: string | number | undefined,
  game?: GameId,
): {
  catalyst: string;
  catalystQuality: number;
} | undefined {
  const clean = toSimplifiedZh(name.replace(/<<[^>]+>>/g, '')
    .replace(/\[(?:[^|\]]+\|)?([^\]]+)\]/g, '$1')).trim();
  const en = clean.match(/^Quality\s*[（(]\s*(.+?\s+Modifiers)\s*[)）]$/i);
  const zh = clean.match(/^品质\s*[（(]\s*(.+?)(?:词缀|属性)?\s*[)）]$/);
  const kind = zh ? CATALYST_KINDS_ZH.get(zh[1]!.trim().replace(/伤害$/, '')) : undefined;
  const rawCatalyst = en?.[1]?.trim() ?? (kind ? `${kind} Modifiers` : undefined);
  const catalyst = rawCatalyst && game === 'poe2' ? canonicalizePoe2Catalyst(rawCatalyst) : rawCatalyst;
  const match = String(value ?? '').match(/[+-]?\d+(?:\.\d+)?/);
  const quality = match ? Math.round(Number(match[0])) : 0;
  return catalyst && quality > 0 ? { catalyst, catalystQuality: quality } : undefined;
}

/** Shared canonical base resolution for clipboard imports and Desktop PoB XML. */
export function resolveItemBaseName(baseName: string, game: GameId, itemClassHint?: string): string {
  return resolveBaseItemName(baseName, game, itemClassHint) ?? baseName;
}

/** An unknown generic offhand still needs a real base for Desktop PoB to retain it. */
function resolveGenericPoe2ExportBase(item: Item): string {
  const kind = item.baseName;
  if (!isShieldItemType(kind) && kind !== 'Quiver' && kind !== 'Focus') return kind;
  if (kind === 'Quiver') return 'Blunt Quiver';
  const expected = item.armourStats ?? {};
  const fields = ['armour', 'evasion', 'energyShield', 'ward'] as const;
  const flat = { armour: 0, evasion: 0, energyShield: 0, ward: 0 };
  const increased = { ...flat };
  const labels = { armour: 'Armour', evasion: 'Evasion(?: Rating)?', energyShield: '(?:maximum )?Energy Shield', ward: '(?:Runic )?Ward' };
  for (const raw of [...item.implicits, ...item.explicits]) {
    const line = normalizeStatLineToEn(raw);
    for (const field of fields) {
      const label = labels[field];
      const added = line.match(new RegExp(`^\\+(\\d+) to ${label}$`, 'i'));
      if (added) flat[field] += Number(added[1]);
      const inc = line.match(/^(\d+)% (increased|reduced) (.+)$/i);
      if (inc && !/Global/i.test(inc[3]!) && new RegExp(label, 'i').test(inc[3]!)) {
        increased[field] += Number(inc[1]) * (inc[2]!.toLowerCase() === 'reduced' ? -1 : 1);
      }
    }
  }
  const candidates = listBaseItemsForGame('poe2').filter(({ name, entry }) => {
    if (!entry.armour || /^(?:Advanced|Expert) /.test(name)) return false;
    return kind === 'Shield' ? /(?:Shield|Targe)$/.test(name) : name.endsWith(kind);
  });
  let best: { name: string; score: number } | undefined;
  for (const { name, entry } of candidates) {
    let score = 0;
    for (const field of fields) {
      const actual = expected[field] ?? 0;
      const base = entry.armour?.[field] ?? 0;
      if (Boolean(actual) !== Boolean(base)) score += 100;
      const projected = Math.round((base + flat[field]) * (1 + increased[field] / 100) * (1 + item.quality / 100));
      score += Math.abs(projected - actual) / Math.max(1, actual);
    }
    if (expected.blockChance) score += Math.abs((entry.armour?.blockChance ?? 0) - expected.blockChance) / 100;
    if (!best || score < best.score) best = { name, score };
  }
  return best?.name ?? ({
    Focus: 'Antler Focus', Buckler: 'Aegis Buckler', Targe: 'Hardwood Targe', 'Tower Shield': 'Aged Tower Shield',
  } as Record<string, string>)[kind] ?? 'Blacksteel Crest Shield';
}

const RARITY_MAP: Record<string, ItemRarity> = {
  normal: 'NORMAL',
  magic: 'MAGIC',
  rare: 'RARE',
  unique: 'UNIQUE',
  relic: 'UNIQUE',
  foil: 'UNIQUE',
  'foil unique': 'UNIQUE',
  普通: 'NORMAL',
  魔法: 'MAGIC',
  稀有: 'RARE',
  传奇: 'UNIQUE',
  传奇暗金: 'UNIQUE',
  暗金: 'UNIQUE',
  古物: 'UNIQUE',
  圣物: 'UNIQUE',
};

function parseRarity(label: string): ItemRarity {
  const key = label.replace(/\s*[（(]\s*(?:foil|relic|古物|圣物)\s*[）)]\s*$/i, '').trim().toLowerCase();
  return Object.hasOwn(RARITY_MAP, key) ? RARITY_MAP[key]! : 'RARE';
}

const VISCERA_SUBTITLES: Readonly<Record<string, EquipmentSlotId>> = {
  head: 'Head', '头部': 'Head', '頭部': 'Head', torso: 'Body', '躯干': 'Body', '軀幹': 'Body',
  'upper limb': 'Arm', '上肢': 'Arm', 'lower limb': 'Leg', '下肢': 'Leg',
};
const WICKERMAN_ATTACHMENT = /^(?:Take this to the Wickerman in a town or hideout to attach it\.|将此物带到城镇或藏身处的柳条人处安装。|將此物帶到城鎮或藏身處的柳條人處安裝。)$/i;

const VISCERA_BASE_SLOT_OVERRIDES: Readonly<Record<string, EquipmentSlotId>> = {
  'coagulated essence': 'Leg',
  'elemental essence': 'Body',
  'voltaic apparatus': 'Head',
  'defaced bust': 'Head',
  'broken bust': 'Head',
  'terrifying maw': 'Head',
  'spectral hood': 'Head',
  'necromancer\'s mask': 'Head',
  'arachnid fangs': 'Head',
  'gelid fangs': 'Head',
  'chimeral eye': 'Head',
  'engorged eye': 'Head',
  'bat\'s wings': 'Body',
  'diseased wing': 'Body',
  'nightmarish wings of catarina': 'Body',
  'nightmarish wings of lycia': 'Body',
  'golemic stone': 'Body',
  'maven\'s orrery': 'Body',
  'hallowed descry': 'Body',
  'searing exarch\'s descry': 'Body',
  'flaming furnace': 'Body',
  'ursine flesh': 'Body',
  'vulture\'s gut': 'Body',
  'sun-bleached breastplate': 'Body',
  'skeleton wheel': 'Leg',
  'carved haunches': 'Leg',
  'lithic haunches': 'Leg',
  'golden ankh': 'Arm',
  'flaming ribbon': 'Arm',
  'flesh-fused lantern': 'Arm',
  'devourer\'s antenna': 'Arm',
  'heretical tome': 'Arm',
  'incarnation of neglect\'s cube': 'Arm',
  'nightmarish book of depravity': 'Arm',
  'venarius\' scripture': 'Arm',
  'overseer\'s whip': 'Arm',
  'resplendent sceptre': 'Arm',
  'scarecrow\'s pitchfork': 'Arm',
  'ancestor\'s club': 'Arm',
  'osseous talon': 'Arm',
  'osseous scythe': 'Arm',
  'desert sword': 'Arm',
  'lunar bow': 'Arm',
  'scout\'s bow': 'Arm',
};

function inferVisceraSlot(baseName: string): EquipmentSlotId {
  const normalized = baseName.trim().toLowerCase().replace(/^(?:greater|lesser)\s+/i, '');
  const exact = VISCERA_BASE_SLOT_OVERRIDES[normalized];
  if (exact) return exact;
  if (/\b(?:Visage|Head|Horn|Tricorne|Crown|Skull|Eyes?|Brain|Cranial|Fangs?|Bust|Hood|Helm|Mask|Maw|Apparatus)\b|头部|頭部|头|頭|颅|顱|脑|腦|面具|兜帽|王冠|头冠|頭冠|眼|牙/i.test(baseName)) return 'Head';
  if (/\b(?:Torso|Essence|Carapace|Heart|Husk|Pelt|Wings?|Lungs?|Ribcage|Banner|Core|Stomach|Egg\s+Sac|Furnace|Descry|Orrery|Stinger|Breastplate|Flesh|Gut|Stone)\b|躯干|軀幹|胸|心|肺|胃|腹|翼|翅|壳|殼|肋|核|旗/i.test(baseName)) return 'Body';
  if (/\b(?:Arm|Claws?|Hand|Shield|Fist|Blade|Club|Appendage|Sword|Antenna|Ribbon|Lantern|Ankh|Tome|Cube|Bow|Book|Scythe|Talon|Whip|Sceptre|Pitchfork|Scripture)\b|上肢|臂|爪|手|拳|刃|剑|劍|盾|棍|鞭|弓|杖|镰|鐮|书|書|典/i.test(baseName)) return 'Arm';
  if (/\b(?:Leg|Tentacle|Hoof|Foot|Tail|Roots|Haunches|Wheel)\b|下肢|腿|足|脚|腳|蹄|尾|触手|觸手|根|轮|輪/i.test(baseName)) return 'Leg';
  return 'Body';
}

const SLOT_KEYWORDS: Array<{ pattern: RegExp; slot: EquipmentSlotId | 'Any'; weaponType?: WeaponBaseStats['weaponType']; twoHanded?: boolean }> = [
  { pattern: /\bjewel\b|珠宝/i, slot: 'Any' },
  { pattern: /\bgraft\b|uulgraft|eshgraft|xophgraft|tulgraft|chayulagraft/i, slot: 'Graft 1' },
  { pattern: /\b(?:flask|tincture)\b|药剂|酊剂/i, slot: 'Flask 1' },
  { pattern: /\bcharm\b|咒符|护符/i, slot: 'Charm 1' },
  // Jewellery & specific armour slots BEFORE Body Armour (so "Plate Greaves", "Leather Belt", "Chainmail Gauntlets" never match "Plate"/"Leather"/"Mail")
  { pattern: /\b(?:belt|vise|sash|obi)\b|腰带|束带/i, slot: 'Belt' },
  { pattern: /\b(?:ring|signet)\b|戒指|指环/i, slot: 'Ring 1' },
  { pattern: /\b(?:amulet|talisman)\b|项链|护颈|护身符/i, slot: 'Amulet' },
  { pattern: /\b(?:gloves|gauntlets|mitts|bracers|wraps|cuffs|manchettes|handwraps|vambraces|knuckles|gages|fists of stone)\b|手套|护手|手甲|护腕|石拳/i, slot: 'Gloves' },
  { pattern: /\b(?:boots|greaves|sandals|shoes|slippers|sabatons|leggings|sollerets|calkins|buskins|treads|moccasins|footwraps|striders)\b|鞋子|长靴|战靴|便鞋|行靴|护胫|靴/i, slot: 'Boots' },
  { pattern: /\b(?:helmet|circlet|crown|tiara|helm|mask|hood|cap|burgonet|pelt|bascinet|sallet|coif|visage|casque|tricorne|cage|greathelm|barbute|guise|veil|diadem|hat|skullcap)\b|头盔|头环|王冠|冠冕|头冠|之冠|帽|面具|兜帽/i, slot: 'Helmet' },
  { pattern: /\b(?:shield|buckler|focus|quiver|targe|aegis)\b|盾|法器|箭袋/i, slot: 'Weapon 2' },
  // Weapons (strict English word boundaries so "Daggerfoot Shoes" or "Ornate Ringmail" never collide)
  { pattern: /\b(?:wands?|horns?)\b|法杖|魔杖/i, slot: 'Weapon 1', weaponType: 'Wand', twoHanded: false },
  { pattern: /\bquartersta(?:ff|ves)\b|节杖|细杖/i, slot: 'Weapon 1', weaponType: 'Quarterstaff', twoHanded: true },
  { pattern: /\b(?:staff|staves|warstaff|warstaves|runic fork|lathi|gnarled branch|rods?)\b|长杖|符文之叉/i, slot: 'Weapon 1', weaponType: 'Staff', twoHanded: true },
  { pattern: /\b(?:crossbows?|arbalests?|cannons?)\b|战弩|十字弓|弩/i, slot: 'Weapon 1', weaponType: 'Crossbow', twoHanded: true },
  { pattern: /\b(?:bows?|longbow|shortbow|recurve)\b|长弓|弓/i, slot: 'Weapon 1', weaponType: 'Bow', twoHanded: true },
  { pattern: /\btraps?\b|陷阱工具/i, slot: 'Weapon 1', weaponType: 'Trap', twoHanded: true },
  { pattern: /\bspears?\b|\bglaives?\b|\bpikes?\b|\blances?\b|\bharpoons?\b|\btridents?\b|\bpartisans?\b|战矛|长矛/i, slot: 'Weapon 1', weaponType: 'Spear', twoHanded: false },
  { pattern: /\b(?:daggers?|ambushers?|kris|sai|poignard|stiletto|dirk|skean|knife|trisula)\b|匕首/i, slot: 'Weapon 1', weaponType: 'Dagger', twoHanded: false },
  { pattern: /\b(?:claws?|paws?|stabbers?|fists?|katar|talon|awl|gouger|ripper)\b|爪/i, slot: 'Weapon 1', weaponType: 'Claw', twoHanded: false },
  { pattern: /\b(?:two[\s-]hand(?:ed)? sword|greatsword|longsword|claymore|bastard sword|exquisite blade)\b|双手剑/i, slot: 'Weapon 1', weaponType: 'Sword', twoHanded: true },
  { pattern: /\b(?:swords?|rapier|foil|estoc|sabre|cutlass|scimitar|gladius|falchion|blade|spiritblade|spike)\b|剑/i, slot: 'Weapon 1', weaponType: 'Sword', twoHanded: false },
  { pattern: /\b(?:two[\s-]hand(?:ed)? axe|greataxe|chopper|labrys|fleshripper|poleaxe|halberd|bardiche|woodsplitter)\b|双手斧/i, slot: 'Weapon 1', weaponType: 'Axe', twoHanded: true },
  { pattern: /\b(?:axes?|cleaver|hatchet|tomahawk)\b|斧/i, slot: 'Weapon 1', weaponType: 'Axe', twoHanded: false },
  { pattern: /\b(?:flails?|veridical chain)\b|连枷/i, slot: 'Weapon 1', weaponType: 'Flail', twoHanded: false },
  { pattern: /\b(?:two[\s-]hand(?:ed)? mace|greatmace|greatclub|greathammer|maul|sledgehammer|sledge|piledriver|meatgrinder)\b|双手锤/i, slot: 'Weapon 1', weaponType: 'Mace', twoHanded: true },
  { pattern: /\b(?:maces?|sceptres?|hammers?|clubs?|gavel|cudgel|bludgeon|morning\s*star|fetish|sekhem)\b|权杖|短杖|锤/i, slot: 'Weapon 1', weaponType: 'Mace', twoHanded: false },
  // Body Armour (checked after Gloves/Boots/Helmet/Belt/Shield/Weapons)
  { pattern: /\b(?:body armour|robe|garb|plate|regalia|vestments?|vest|coat|tunic|brigandine|doublet|jacket|cuirass|armour|hauberk|lamellar|lamellae|chainmail|ringmail|scalemail|mail|mantle|raiment|leather|dragonscale|wyrmscale|wyvernscale|garment|markings|jerkin|silks|corselet|breastplate|kaftan|shroud|toga|surcoat)\b|胸甲|长袍|战甲|法衣|背心|外衣|护胸|盔甲|束衣/i, slot: 'Body Armour' },
];

function inferSlotAndWeapon(hintText: string, game: GameId = 'poe1'): {
  slotType: EquipmentSlotId | 'Any';
  weaponType?: WeaponBaseStats['weaponType'];
  twoHanded?: boolean;
} {
  const normalizedHint = toSimplifiedZh(hintText);
  if (game === 'poe2' && /Prospero's Coin|普洛斯彼罗的硬币/i.test(normalizedHint)) {
    return { slotType: "Prospero's Coin 1" };
  }
  if (game === 'poe2' && /\btalisman\b|魔符/i.test(normalizedHint) && !/\bamulet\b|项链/i.test(normalizedHint)) {
    return {
      slotType: 'Weapon 1',
      weaponType: 'Talisman',
      twoHanded: true,
    };
  }
  for (const entry of SLOT_KEYWORDS) {
    if (entry.pattern.test(normalizedHint)) {
      return {
        slotType: entry.slot,
        weaponType: entry.weaponType,
        twoHanded: entry.twoHanded,
      };
    }
  }
  return { slotType: 'Any' };
}

function stripAugmented(val: string): string {
  return val.replace(/\s*[（(]\s*(?:augmented|unmet|fractured|fire|cold|lightning|chaos|已增强|已强化|未满足|分裂|破溃)\s*[）)]/gi, '').trim();
}

function parseDamageRange(val: string): [number, number] | null {
  const m = stripAugmented(val).match(/(\d+)\s*(?:-|–|~|至|到)\s*(\d+)/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2])];
}

const DAMAGE_TYPE_BY_LABEL = {
  fire: 'Fire', cold: 'Cold', lightning: 'Lightning', chaos: 'Chaos',
  火焰: 'Fire', 冰霜: 'Cold', 冰冷: 'Cold', 闪电: 'Lightning', 混沌: 'Chaos',
} as const;

type Poe2SocketSource = Pick<Item, 'implicits' | 'explicits' | 'runes'> & Partial<Pick<Item, 'baseName'>>;

// A resolved number cannot be inverted reliably after rounding. Retain
// the corresponding PoB input so an unchanged roll can still be edited.
interface CorruptionSource {
  body: string;
  range?: number | number[];
  affixTags?: string;
  resolved: string;
  catalyst?: string;
  catalystQuality?: number;
}

const ROLL_RANGE = /\([+-]?\d+(?:\.\d+)?-[+-]?\d+(?:\.\d+)?\)/;

function roundScaledRoll(value: number): number {
  // Round the magnitude first so a negative half roll such as -30.5 becomes -31.
  return Math.sign(value) * Math.floor(Math.abs(value) + 0.5 + 1e-9);
}

/** The Rune header can arrive before PoB expands the socket conversion modifier. */
function hasPoe2SocketConversionRune(item: Poe2SocketSource): boolean {
  return Array.isArray(item.runes) && item.runes.some(rune => /^Cadigan['’]s Epiphany$/i.test(resolvePoe2RuneNameToEn(rune)));
}

export function convertsPoe2AugmentSockets(item: Poe2SocketSource): boolean {
  return hasPoe2SocketConversionRune(item) ||
    getCleanItemModLines(item).some(line => /^Destroys all Augment Sockets on (?:the|this) item to create a Jewel Socket$/i.test(line));
}

/** Use resolved lines only. Inactive variant lines remain in rawText. */
export function inferPoe2AugmentSockets(item: Poe2SocketSource): number | undefined {
  if (hasPoe2SocketConversionRune(item)) return 0;
  let fixedCount: number | undefined;
  let maxBonus = 0;
  let impersonatesArmour = false;
  for (const line of getCleanItemModLines(item)) {
    if (/^Destroys all Augment Sockets\b/i.test(line)) return 0;
    const match = line.match(/^Has (\d+) (?:Augment )?Sockets?$/i);
    if (match) fixedCount = Math.min(6, (fixedCount ?? 0) + Number(match[1]));
    const bonusMatch = line.match(/^\+(\d+) to maximum Sockets$/i);
    if (bonusMatch) maxBonus += Number(bonusMatch[1]);
    if (/as though it (?:was|were) (?:a )?(?:Helmet|Gloves|Boots)\b/i.test(line)) {
      impersonatesArmour = true;
    }
  }
  if (fixedCount !== undefined) return Math.min(6, fixedCount + maxBonus);
  if (maxBonus > 0) {
    const base = item.baseName ? getBaseItemStats(item.baseName, 0, 'poe2') : undefined;
    const cls = base?.itemClass ?? base?.itemType ?? '';
    const baseDefault =
      /^(Body Armour|Two Hand .*|Bow|Crossbow|Quarterstaff|Warstaff|Staff)$/.test(cls) ||
      base?.weapon?.twoHanded
        ? 2
        : 1;
    return Math.min(6, baseDefault + maxBonus);
  }
  if (impersonatesArmour) return 1;
  return undefined;
}

export function inferPoe2JewelSockets(item: Poe2SocketSource): number | undefined {
  let count: number | undefined;
  for (const line of getCleanItemModLines(item)) {
    const match = line.match(/^Has (\d+) Jewel Sockets?$/i);
    if (match) {
      count = Math.min(6, (count ?? 0) + Number(match[1]));
    }
  }
  return convertsPoe2AugmentSockets(item) ? Math.max(count ?? 0, 1) : count;
}

/**
 * Parses both English and Chinese Path of Exile 1/2 in-game `Ctrl+C` item text
 * as well as Path of Building XML `<Item>` text blocks into a normalized `Item`.
 */
export function parseItemText(
  rawText: string,
  idOverride?: string,
  game: GameId = 'poe1',
  options?: ParseItemOptions,
): Item | null {
  const trimmed = rawText
    .trim()
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, '&');
  if (!trimmed) return null;

  const modRanges = extractModRanges(trimmed);
  const lines = trimmed
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length === 0) return null;

  let rarity: ItemRarity = 'RARE';
  let itemClassHint = '';
  let quality = 0;
  let sockets: string | undefined;
  let socketCount: number | undefined;
  let jewelSocketCount: number | undefined;
  const runes: string[] = [];
  let catalyst: string | undefined;
  let catalystQuality: number | undefined;
  let levelReq: number | undefined;
  let itemLevel: number | undefined;
  let charmSlots: number | undefined;
  let spiritBase: number | undefined;
  let implicitCountHint: number | null = null;
  let variantListCount = 0;
  let versionListCount = 0;
  let baseVariantCount = 0;
  let baseTypeId: string | undefined;
  const variantBaseIds = new Map<number, string>();
  let hasBaseVariants = false;
  let usesVariantGroups = false;
  let allowDuplicateVariants = false;
  let selectedVersion: number | undefined;
  let selectedBaseVariant: number | undefined;
  let selectedVariantFromText: number | undefined;
  const selectedAltVariantsFromText: number[] = [];
  let league: string | undefined;
  const altNames = ['', 'Two', 'Three', 'Four', 'Five'];
  const variantGroupSelections = new Map<number, number>();
  // groupId -> variantId -> Set of eligible versions (0 = all versions)
  const variantGroups = new Map<number, Map<number, Set<number>>>();

  const armourStats: ArmourBaseStats = {};
  let hasArmourStats = false;
  let physDamage: [number, number] | null = null;
  let critChance: number | null = null;
  let augmentedPhysical = false;
  let augmentedCrit = false;
  let aps: number | null = null;
  let reloadTime: number | null = null;
  const eleDamage: NonNullable<WeaponBaseStats['elementalDamage']> = {};

  // Split by PoE clipboard separator "--------" if present
  const hasSeparators = lines.some((l) => /^-{4,}$/.test(l));
  const sections: string[][] = [];
  if (hasSeparators) {
    let current: string[] = [];
    for (const line of lines) {
      if (/^-{4,}$/.test(line)) {
        if (current.length > 0) sections.push(current);
        current = [];
      } else {
        current.push(line);
      }
    }
    if (current.length > 0) sections.push(current);
  } else {
    sections.push(lines);
  }

  // Extract header info (Section 0)
  const headerLines = sections[0] ?? [];
  const nameCandidates: string[] = [];
  let bodyStartIdxInFlatLines = 0;
  let baseLocaleHint: 'zh-CN' | undefined;

  let idx = 0;
  for (; idx < headerLines.length; idx++) {
    const line = headerLines[idx]!;
    const simplified = toSimplifiedZh(line);
    const classMatch = simplified.match(ITEM_CLASS_HEADER);
    if (classMatch) {
      itemClassHint = classMatch[1]!.trim();
      continue;
    }
    const rarityMatch = simplified.match(RARITY_HEADER);
    if (rarityMatch) {
      rarity = parseRarity(rarityMatch[1]!);
      if (/^稀\s*缺\s*度/.test(simplified)) baseLocaleHint = 'zh-CN';
      continue;
    }
    if (!hasSeparators) break;
    nameCandidates.push(line);
  }
  if (!hasSeparators) {
    // Flat PoB text places one or two title lines between rarity and properties.
    const expectedHeaderLines = rarity === 'NORMAL' || rarity === 'MAGIC' ? 1 : 2;
    for (let k = 0; k < expectedHeaderLines && idx < lines.length; k++) {
      const candidate = lines[idx]!;
      if (isItemHeaderOrMetaLine(toSimplifiedZh(candidate))) break;
      nameCandidates.push(candidate);
      idx++;
    }
    bodyStartIdxInFlatLines = idx;
  }

  const isViscera = game === 'poe1' && (/^(?:Viscera|脏器|臟器)$/i.test(itemClassHint) || lines.some(line => WICKERMAN_ATTACHMENT.test(line)));
  const visceraSubtitle = isViscera ? lines.find(line => VISCERA_SUBTITLES[line.toLowerCase()]) : undefined;
  if (isViscera) {
    for (let i = nameCandidates.length - 1; i >= 0; i--) {
      if (VISCERA_SUBTITLES[nameCandidates[i]!.toLowerCase()] || WICKERMAN_ATTACHMENT.test(nameCandidates[i]!)) nameCandidates.splice(i, 1);
    }
  }

  let name = nameCandidates[0] ?? 'Custom Item';
  let baseName = nameCandidates.length >= 2 ? nameCandidates[1]! : name;
  if (rarity === 'NORMAL' || rarity === 'MAGIC') {
    baseName = name;
    if (rarity === 'MAGIC') {
      const canonicalFlaskBase = resolveMagicUtilityFlaskBase(name);
      if (canonicalFlaskBase) {
        baseName = canonicalFlaskBase;
      }
    }
  }
  if (game === 'poe2' && /Prospero's Coin|普洛斯彼[罗羅]的硬[币幣]/i.test(`${itemClassHint} ${baseName}`)) {
    baseName = "Prospero's Coin";
  }
  let unresolvedBaseName = baseName;
  // Wait for defenses, requirements and implicit lines before resolving a shared label.
  let ambiguousBases: readonly string[] | undefined;
  const resolveHeaderBase = (raw: string): string => {
    ambiguousBases = undefined;
    return resolveBaseItemName(raw, game, itemClassHint, candidates => {
      ambiguousBases = candidates;
      return undefined;
    }, baseLocaleHint) ?? raw;
  };
  baseName = resolveHeaderBase(baseName);

  interface RawCollectedLine {
    rawLine: string;
    headerMeta?: AdvancedModHeaderMeta;
    rawModIndex?: number;
  }
  interface RawCollectedSection {
    entries: RawCollectedLine[];
    hasAdvancedModHeader: boolean;
  }

  const rawStatCandidates: RawCollectedLine[] = [];
  const rawTaggedImplicits: RawCollectedLine[] = [];
  const implicits: string[] = [];
  const explicits: string[] = [];
  const modLines: ItemModLine[] = [];
  const grantedSkills: ItemGrantedSkillRef[] = [];

  // Process all lines for property metadata & stat lines
  const bodyLines = hasSeparators
    ? sections.slice(1).flatMap((sec, idx) => (idx > 0 ? ['__SEC__', ...sec] : sec))
    : lines.slice(bodyStartIdxInFlatLines);

  // Pre-scan variant / version / base-variant / variant-group metadata so tagged base-swap
  // lines and default version/group selections match upstream PoB2 `Item.lua:418-459,618-691`.
  for (const rawLine of bodyLines) {
    if (rawLine === '__SEC__') continue;
    const line = toSimplifiedZh(rawLine);
    if (/^Variant\s*[:：]\s*/i.test(line)) {
      variantListCount++;
      continue;
    }
    if (/^Version\s*[:：]\s*/i.test(line)) {
      versionListCount++;
      usesVariantGroups = true;
      continue;
    }
    const baseId = game === 'poe2' && rawLine.match(/^Base Type Id\s*[:：]\s*(?:(\d+)\s*=\s*)?([^=]+)$/i);
    if (baseId) {
      if (baseId[1]) variantBaseIds.set(Number(baseId[1]), baseId[2]!.trim());
      else baseTypeId ??= baseId[2]!.trim();
      continue;
    }
    if (/^Base Variant\s*[:：]\s*/i.test(line)) {
      baseVariantCount++;
      hasBaseVariants = true;
      continue;
    }
    const selVariantMatch = line.match(/^Selected Variant\s*[:：]\s*(\d+)$/i);
    if (selVariantMatch) {
      selectedVariantFromText = Number(selVariantMatch[1]);
      continue;
    }
    const sourceLeague = line.match(/^League\s*[:：]\s*(.+)$/i);
    if (sourceLeague) league = sourceLeague[1];
    const selAltVariantMatch = line.match(
      /^(Selected|Has) Alt Variant\s*(Two|Three|Four|Five|[2-5])?\s*[:：]\s*(\d+|true|false)$/i,
    );
    if (selAltVariantMatch) {
      const index = selAltVariantMatch[2] ?? '';
      const slot = Number(index) ? Number(index) - 1 : altNames.findIndex(n => n.toLowerCase() === index.toLowerCase());
      if (selAltVariantMatch[1]!.toLowerCase() === 'selected' && Number(selAltVariantMatch[3]) > 0) {
        selectedAltVariantsFromText[slot] = Number(selAltVariantMatch[3]);
      }
      continue;
    }
    const selVersionMatch = line.match(/^Selected Version\s*[:：]\s*(\d+)$/i);
    if (selVersionMatch) {
      selectedVersion = Number(selVersionMatch[1]);
      usesVariantGroups = true;
      continue;
    }
    const selBaseMatch = line.match(/^Selected Base Variant\s*[:：]\s*(\d+)$/i);
    if (selBaseMatch) {
      selectedBaseVariant = Number(selBaseMatch[1]);
      hasBaseVariants = true;
      continue;
    }
    const selVariantGroupMatch = line.match(/^Selected Variant Group\s*[:：]\s*(\d+)\s*=\s*(\d+)$/i);
    if (selVariantGroupMatch) {
      variantGroupSelections.set(Number(selVariantGroupMatch[1]), Number(selVariantGroupMatch[2]));
      usesVariantGroups = true;
      continue;
    }
    const dupVarMatch = line.match(/^Allow Duplicate Variants\s*[:：]\s*(true|false)$/i);
    if (dupVarMatch) {
      allowDuplicateVariants = dupVarMatch[1]!.toLowerCase() === 'true';
      continue;
    }
    // Auto-detect `{group:N}` definitions so omitted `Selected Variant Group:` gets valid defaults
    const groupMatch = line.match(/\{group:([\d,\s]+)\}/i);
    if (groupMatch) {
      usesVariantGroups = true;
      const vIds = parseModLineVariantTag(line);
      if (vIds && vIds.length > 0) {
        const gIds = groupMatch[1]!
          .split(',')
          .map((s) => Number(s.trim()))
          .filter((n) => Number.isFinite(n) && n > 0);
        const verMatch = line.match(/\{version:([\d,\s]+)\}/i);
        const verIds = verMatch
          ? verMatch[1]!
              .split(',')
              .map((s) => Number(s.trim()))
              .filter((n) => Number.isFinite(n) && n > 0)
          : [0];
        for (const gid of gIds) {
          let groupMap = variantGroups.get(gid);
          if (!groupMap) {
            groupMap = new Map<number, Set<number>>();
            variantGroups.set(gid, groupMap);
          }
          for (const vid of vIds) {
            let versions = groupMap.get(vid);
            if (!versions) {
              versions = new Set<number>();
              groupMap.set(vid, versions);
            }
            for (const verId of verIds) {
              versions.add(verId);
            }
          }
        }
      }
    }
  }

  // Normalise version & variant-group selections (matching upstream PoB2 `ItemClass:NormaliseVariantSelections`)
  if (versionListCount > 0) {
    selectedVersion = Math.max(1, Math.min(versionListCount, selectedVersion ?? versionListCount));
  }
  if (variantGroups.size > 0) {
    const isGroupOptionEligible = (groupId: number, variantId: number): boolean => {
      const versions = variantGroups.get(groupId)?.get(variantId);
      if (!versions) return false;
      return versions.has(0) || (selectedVersion !== undefined && versions.has(selectedVersion));
    };
    const usedVariants = new Set<number>();
    const sortedGroupIds = [...variantGroups.keys()].sort((a, b) => a - b);
    // Old share codes store one primary and ordered alts even for newly grouped items.
    const saved = [options?.variant ?? selectedVariantFromText, ...(options?.variantAlts ?? selectedAltVariantsFromText)];
    sortedGroupIds.forEach((gid, index) => {
      const id = saved[index];
      if (id !== undefined && isGroupOptionEligible(gid, id)) variantGroupSelections.set(gid, id);
    });
    const needsSelection: number[] = [];
    for (const gid of sortedGroupIds) {
      const existing = variantGroupSelections.get(gid);
      if (existing !== undefined && isGroupOptionEligible(gid, existing) && !usedVariants.has(existing)) {
        usedVariants.add(existing);
      } else {
        needsSelection.push(gid);
      }
    }
    for (const gid of needsSelection) {
      const groupMap = variantGroups.get(gid)!;
      const eligibleIds = [...groupMap.keys()]
        .filter((vid) => isGroupOptionEligible(gid, vid))
        .sort((a, b) => a - b);
      const chosen = eligibleIds.find((vid) => !usedVariants.has(vid)) ?? eligibleIds[0];
      if (chosen !== undefined) {
        variantGroupSelections.set(gid, chosen);
        usedVariants.add(chosen);
      }
    }
  }

  // Resolve active unique variants (PoB `<Item variant="...">` / `Selected Variant: N` / `Variant:` list)
  const groupChoices = [...variantGroupSelections].sort(([a], [b]) => a - b).map(([, value]) => value);
  const resolvedPrimaryVariant =
    (variantGroups.size ? groupChoices[0] : undefined) ?? options?.variant ??
    selectedVariantFromText ?? groupChoices[0] ??
    (variantListCount > 0 ? variantListCount : undefined);
  const resolvedAltVariants =
    variantGroups.size ? groupChoices.slice(1) : options?.variantAlts ?? (selectedAltVariantsFromText.length
      ? selectedAltVariantsFromText.filter(Number.isFinite) : groupChoices.slice(1));
  const selectedVariantList: number[] = [];
  if (resolvedPrimaryVariant !== undefined && Number.isFinite(resolvedPrimaryVariant)) {
    selectedVariantList.push(resolvedPrimaryVariant);
  }
  for (const alt of resolvedAltVariants) {
    if (Number.isFinite(alt) && alt > 0) {
      selectedVariantList.push(alt);
    }
  }
  const activeVariants = new Set<number>(selectedVariantList);
  const resolvedSelectedBase =
    selectedBaseVariant !== undefined
      ? Math.max(1, baseVariantCount > 0 ? Math.min(baseVariantCount, selectedBaseVariant) : selectedBaseVariant)
      : hasBaseVariants
        ? 1
        : undefined;
  if (resolvedSelectedBase !== undefined) baseTypeId ??= variantBaseIds.get(resolvedSelectedBase);
  const variantSelection: ItemVariantSelection = {
    activeVariants,
    usesVariantGroups,
    selectedVersion,
    variantGroupSelections,
    ...(resolvedSelectedBase !== undefined ? { selectedBase: resolvedSelectedBase } : {}),
    ...(hasBaseVariants ? { hasBaseVariants: true } : {}),
  };

  let afterImplicitsMarker = false;
  let corrupted = false;
  let doubleCorrupted = false;
  let sanctified = false;
  let mirrored = false;
  let fracturedItem = false;
  let synthesised = false;
  let searingExarch = false;
  let eaterOfWorlds = false;
  const parsedInfluences: string[] = [];
  let inReminderBlock = false;
  let pendingAdvancedHeader: AdvancedModHeaderMeta | undefined;
  const rawCollectedSections: RawCollectedSection[] = [{ entries: [], hasAdvancedModHeader: false }];
  // Catalog lookups need the original TW grammar and spelling, including after PoB tags.
  const catalogModStart = /^(?:\{[^}]+\}\s*)*(?:(?:授予|获得|獲得|赋予|賦予)技能[：:]|獲得等級|此物品插槽中的寶石受到等級|已配置|配置|分配|設定|设定)/;

  for (const rawLine of bodyLines) {
    if (rawLine === '__SEC__') {
      inReminderBlock = false;
      pendingAdvancedHeader = undefined;
      if (rawCollectedSections[rawCollectedSections.length - 1]!.entries.length > 0) {
        rawCollectedSections.push({ entries: [], hasAdvancedModHeader: false });
      }
      continue;
    }

    if (isViscera && (VISCERA_SUBTITLES[rawLine.toLowerCase()] || WICKERMAN_ATTACHMENT.test(rawLine))) continue;
    const line = toSimplifiedZh(rawLine);

    // Strip clipboard parenthetical reminder text `(...)` (single-line or multi-line within section)
    if (inReminderBlock) {
      if (/[)）]$/.test(line)) {
        inReminderBlock = false;
      }
      continue;
    }
    if ((hasSeparators || !afterImplicitsMarker) && /^[（(](?:[A-Za-z]|[\u3400-\u9fff])/.test(line)) {
      if (!/[)）]$/.test(line)) {
        inReminderBlock = true;
      }
      continue;
    }

    // Strip Flask / Charm clipboard state lines so they never pollute implicits[] / explicits[]
    if ((hasSeparators || !afterImplicitsMarker) && FLASK_OR_CHARM_STATE_LINE.test(line)) {
      continue;
    }

    // Parse Ctrl+Alt+C advanced copy headers (`{ Prefix/Suffix/Fractured/Desecrated/Vaal Unique Modifier ... }`)
    const advHeader = parseAdvancedModHeader(line);
    if (advHeader) {
      pendingAdvancedHeader = advHeader;
      rawCollectedSections[rawCollectedSections.length - 1]!.hasAdvancedModHeader = true;
      continue;
    }

    // Metadata properties
    const qualMatch = line.match(/^(?:Quality|品质)\s*[:：]\s*\+?(\d+)%?/i);
    if (qualMatch) {
      quality = Number(qualMatch[1]);
      continue;
    }

    const sockMatch = line.match(/^(?:Sockets|插槽)\s*[:：]\s*(.+)$/i);
    if (sockMatch) {
      const rawSockVal = sockMatch[1]!.trim();
      const tokens = rawSockVal
        .split(/[\s-]+/)
        .map((t) => t.trim())
        .filter((t) => t.length > 0);
      if (game === 'poe2') {
        const sTokens = tokens.filter((t) => /^S$/i.test(t));
        const jTokens = tokens.filter((t) => /^J$/i.test(t));
        const otherTokens = tokens.filter((t) => !/^[SJ]$/i.test(t));
        if (jTokens.length > 0) {
          jewelSocketCount = (jewelSocketCount ?? 0) + jTokens.length;
        }
        if (sTokens.length > 0) {
          socketCount = (socketCount ?? 0) + sTokens.length;
          sockets = Array(socketCount).fill('S').join(' ');
        } else if (otherTokens.length > 0) {
          sockets = sockets ? `${sockets} ${rawSockVal}` : rawSockVal;
          socketCount = (socketCount ?? 0) + otherTokens.length;
        }
      } else {
        sockets = rawSockVal;
        if (tokens.length > 0) {
          socketCount = tokens.length;
        }
      }
      continue;
    }

    const runeMatch = line.match(/^(?:Rune|符文)\s*[:：]\s*(.+)$/i);
    if (runeMatch) {
      const runeName = runeMatch[1]!
        .trim()
        .replace(/&apos;|&#39;/gi, "'")
        .replace(/&quot;/gi, '"')
        .replace(/&amp;/gi, '&');
      if (runeName && !/^(?:none|无|無)$/i.test(runeName)) {
        runes.push(game === 'poe2' ? resolvePoe2RuneNameToEn(runeName) : runeName);
      }
      continue;
    }

    const catalystMatch = line.match(/^Catalyst\s*[:：]\s*(.+)$/i);
    if (catalystMatch) {
      const catName = catalystMatch[1]!.trim();
      if (catName && catName !== '0') {
        catalyst = game === 'poe2' ? canonicalizePoe2Catalyst(catName) : catName;
      }
      continue;
    }

    const catalystQualMatch = line.match(/^CatalystQuality\s*[:：]\s*\+?(\d+)%?$/i);
    if (catalystQualMatch) {
      catalystQuality = Number(catalystQualMatch[1]);
      continue;
    }

    const charmSlotsMatch = line.match(/^(?:Charm Slots|咒符栏位?|护符栏位?)\s*[:：]\s*(\d+)/i);
    if (charmSlotsMatch) {
      const parsedSlots = Number(charmSlotsMatch[1]);
      if (Number.isFinite(parsedSlots) && parsedSlots >= 0) {
        charmSlots = parsedSlots;
      }
      continue;
    }

    const itemLvlMatch = line.match(/^(?:Item Level|ItemLevel|物品等级|物品等級)\s*[:：]\s*(\d+)/i);
    if (itemLvlMatch) {
      const parsedIlvl = Number(itemLvlMatch[1]);
      if (Number.isFinite(parsedIlvl) && parsedIlvl > 0) itemLevel = parsedIlvl;
      continue;
    }

    const lvlMatch = line.match(/^(?:(?:LevelReq|Level|等级)\s*[:：]\s*|Requires\s*:?\s*Level\s+)(\d+)/i);
    if (lvlMatch) {
      levelReq = Number(lvlMatch[1]);
      continue;
    }

    const impCountMatch = line.match(/^Implicits\s*[:：]\s*(\d+)$/i);
    if (impCountMatch) {
      implicitCountHint = Number(impCountMatch[1]);
      afterImplicitsMarker = true;
      continue;
    }

    // PoB Variant / Version / Runeforging Base Variant headers (already processed in pre-scan)
    if (
      /^(?:Variant|Version|Base Variant|Base Type Id|Selected Variant|Selected Alt Variant(?:\s*(?:Two|Three|Four|Five|[2-5]))?|Selected Version|Selected Variant Group|Selected Base Variant|Allow Duplicate Variants)\s*[:：]/i.test(
        line,
      )
    ) {
      continue;
    }

    // Tagged base-swap lines before `Implicits:` (e.g. `{base:2}Runeforged Iron Gauntlets`, `{base:1}Iron Gauntlets`)
    if (!afterImplicitsMarker && /^\{(?:base|variant|version|group):[^}]+\}/i.test(line)) {
      const strippedBase = line.replace(/\{[^}]+\}/g, '').replace(/^Superior\s+/i, '').trim();
      const isBaseSwapLine =
        Boolean(strippedBase) &&
        (Boolean(getBaseItemStats(strippedBase, 0, game)) ||
          resolveBaseItemName(strippedBase, game, itemClassHint) !== undefined ||
          /^(?:Runeforged|Runemastered|Runefather's)\s+/i.test(strippedBase) ||
          (hasBaseVariants && /^\{base:/i.test(line) && !MODIFIER_LINE_SIGNAL.test(strippedBase)));
      if (isBaseSwapLine) {
        if (shouldIncludeVariantLine(line, variantSelection)) {
          unresolvedBaseName = strippedBase;
          baseName = resolveHeaderBase(strippedBase);
        }
        continue;
      }
    }

    // Item state flags
    // line has already passed through toSimplifiedZh (including 雙, 聖 and 複製).
    if (/^(?:Twice Corrupted|[双雙][重倍](?:腐化|[汙污]染))$/i.test(line)) {
      corrupted = true;
      doubleCorrupted = true;
      continue;
    }
    if (/^(?:Corrupted|已腐化|已[汙污]染)$/i.test(line)) {
      corrupted = true;
      continue;
    }
    if (/^(?:Sanctified|已圣化)$/i.test(line)) {
      sanctified = true;
      continue;
    }
    if (/^(?:Mirrored|已复制)$/i.test(line)) {
      mirrored = true;
      continue;
    }
    if (/^(?:Fractured Item|分裂物品|破溃物品|破潰物品)$/i.test(line)) {
      fracturedItem = true;
      continue;
    }
    if (/^(?:Synthesised Item|追忆物品|追憶物品)$/i.test(line)) {
      synthesised = true;
      continue;
    }
    if (POE1_EXARCH_HEADER_LINE_RE.test(line)) {
      searingExarch = true;
      continue;
    }
    if (POE1_EATER_HEADER_LINE_RE.test(line)) {
      eaterOfWorlds = true;
      continue;
    }
    if (/^(?:Desecrated\s+(?:Prefix|Suffix)|(?:渎灵|亵渎)(?:前缀|后缀))$/i.test(line)) {
      continue;
    }

    const qualModMatch = line.match(/^((?:Quality|品质)\s*[（(][^)）]+[)）])\s*[:：]\s*(.*)$/i);
    if (qualModMatch) {
      const parsed = parseCatalystQualityProperty(qualModMatch[1]!, qualModMatch[2], game);
      if (parsed) {
        catalyst ??= parsed.catalyst;
        catalystQuality ??= parsed.catalystQuality;
      } else {
        const fallbackQ = qualModMatch[2]?.match(/\+?(\d+)/);
        if (fallbackQ && !quality) quality = Number(fallbackQ[1]);
      }
      continue;
    }

    const influenceMap: ReadonlyArray<[RegExp, string]> = [
      [/^(?:Shaper Item|塑界者物品|塑界之物)$/i, 'shaper'],
      [/^(?:Elder Item|裂界者物品|裂界之物|尊师物品)$/i, 'elder'],
      [/^(?:Crusader Item|圣战者物品|圣战物品|圣战军王物品)$/i, 'crusader'],
      [/^(?:Hunter Item|狩猎者物品|狩猎物品)$/i, 'hunter'],
      [/^(?:Redeemer Item|救赎者物品|救赎物品)$/i, 'redeemer'],
      [/^(?:Warlord Item|督军物品|总督军物品)$/i, 'warlord'],
    ];
    const matchedInf = influenceMap.find(([re]) => re.test(line))?.[1];
    if (matchedInf) {
      if (!parsedInfluences.includes(matchedInf)) parsedInfluences.push(matchedInf);
      continue;
    }

    if (
      /^Requires\s*(?::|Level\b|(?:\d+\s+)?(?:Str|Dex|Int|Strength|Dexterity|Intelligence)\b)/i.test(line) ||
      /^(?:范围|範圍|半径|半徑)\s*[:：]/.test(line) ||
      /^(?:Unique ID|Requirements|需求|Item Level|物品等级|需求等级|Note|备注|Limited to|仅限|Radius|影响范围|ArmourBasePercentile|EvasionBasePercentile|EnergyShieldBasePercentile|WardBasePercentile|<ModRange\b)/i.test(line) ||
      /^(?:Rune|符文|Crafted|Prefix|Suffix|League|Source|Upgrade|Unreleased|Catalyst|CatalystQuality|Cluster Jewel Skill|Cluster Jewel Node Count|Talisman Tier|Memory Strands|Graftblood|Intangibility|Charm Slots|Has Alt Variant(?:\s*(?:Two|Three|Four|Five|[2-5]))?|Allow Duplicate Variants|Has Variants|Selected Variants)\s*[:：]/i.test(line) ||
      /^(?:Str|Dex|Int|Strength|Dexterity|Intelligence|力量|敏捷|智慧|Class|职业)\s*[:：]\s*\d+/i.test(line) ||
      /^(?:Unidentified|未鉴定|未鑑定|Split|已分裂|Historic|Foulborn Unique|Foil Unique(?:\s*\([^)]*\))?|Synthesised Item|追忆物品|追憶物品|Fractured Item|分裂物品|破溃物品|破潰物品|Searing Exarch Item|Eater of Worlds Item|炙阳物品|熾陽物品|焚界者物品|灭界物品|滅界物品|吞噬天地物品|Shaper Item|Elder Item|Crusader Item|Hunter Item|Redeemer Item|Warlord Item)$/i.test(line)
    ) {
      continue;
    }

    // Defensive base stats (header properties before `Implicits:` only; skip stray post-Implicits
    // summary lines such as `Runic Ward: 106` on Runeforged Fists of Stone so they do not double-count)
    const armMatch = line.match(/^(?:Armour|护甲值|护甲)\s*[:：]\s*(\d+)/i);
    if (armMatch) {
      if (!afterImplicitsMarker) {
        armourStats.armour = Number(armMatch[1]);
        hasArmourStats = true;
      }
      continue;
    }
    const evaMatch = line.match(/^(?:Evasion Rating|Evasion|闪避值|闪避)\s*[:：]\s*(\d+)/i);
    if (evaMatch) {
      if (!afterImplicitsMarker) {
        armourStats.evasion = Number(evaMatch[1]);
        hasArmourStats = true;
      }
      continue;
    }
    const esMatch = line.match(/^(?:Energy Shield|能量护盾)\s*[:：]\s*(\d+)/i);
    if (esMatch) {
      if (!afterImplicitsMarker) {
        armourStats.energyShield = Number(esMatch[1]);
        hasArmourStats = true;
      }
      continue;
    }
    const wardMatch = line.match(/^(?:Runic Ward|Ward|符文结界|符文保护|结界)\s*[:：]\s*(\d+)/i);
    if (wardMatch) {
      if (!afterImplicitsMarker) {
        armourStats.ward = Number(wardMatch[1]);
        hasArmourStats = true;
      }
      continue;
    }
    const blkMatch = line.match(/^(?:Chance to Block|Block Chance|Block|格挡几率|格挡机率|格挡率)\s*[:：]\s*(\d+(?:\.\d+)?)\s*%/i);
    if (blkMatch) {
      if (!afterImplicitsMarker) {
        armourStats.blockChance = Number(blkMatch[1]);
        hasArmourStats = true;
      }
      continue;
    }
    const spiritPropMatch = line.match(/^(?:Spirit|精魂)\s*[:：]\s*\+?(\d+)/i);
    if (spiritPropMatch) {
      if (!afterImplicitsMarker) {
        const spiritVal = Number(spiritPropMatch[1]);
        const isSceptre = /\bSceptres?\b/i.test(`${itemClassHint} ${baseName}`) || /权杖/.test(`${itemClassHint} ${baseName}`);
        if (isSceptre) {
          spiritBase = spiritVal;
          implicits.push(`+${spiritVal} to Spirit`);
        }
      }
      continue;
    }

    // Weapon base stats
    const physMatch = line.match(/^(?:Physical Damage|物理伤害)\s*[:：]\s*(.+)$/i);
    if (physMatch) {
      physDamage = parseDamageRange(physMatch[1]!);
      augmentedPhysical = stripAugmented(line) !== line;
      continue;
    }
    const fireDmgMatch = line.match(/^(?:Fire Damage|火焰伤害)\s*[:：]\s*(.+)$/i);
    if (fireDmgMatch) {
      const range = parseDamageRange(fireDmgMatch[1]!);
      if (range) eleDamage.Fire = range;
      continue;
    }
    const coldDmgMatch = line.match(/^(?:Cold Damage|冰霜伤害|冰冷伤害)\s*[:：]\s*(.+)$/i);
    if (coldDmgMatch) {
      const range = parseDamageRange(coldDmgMatch[1]!);
      if (range) eleDamage.Cold = range;
      continue;
    }
    const lightDmgMatch = line.match(/^(?:Lightning Damage|闪电伤害)\s*[:：]\s*(.+)$/i);
    if (lightDmgMatch) {
      const range = parseDamageRange(lightDmgMatch[1]!);
      if (range) eleDamage.Lightning = range;
      continue;
    }
    const chaosDmgMatch = line.match(/^(?:Chaos Damage|混沌伤害)\s*[:：]\s*(.+)$/i);
    if (chaosDmgMatch) {
      const range = parseDamageRange(chaosDmgMatch[1]!);
      if (range) eleDamage.Chaos = range;
      continue;
    }
    const eleMatch = line.match(/^(?:Elemental Damage|元素伤害)\s*[:：]\s*(.+)$/i);
    if (eleMatch) {
      const slots = ['Fire', 'Cold', 'Lightning'] as const;
      const ranges = [...eleMatch[1]!.matchAll(/(\d+)\s*(?:-|–|~|至|到)\s*(\d+)((?:\s*[（(][^）)]*[）)])*)/g)];
      ranges.forEach(([, min, max, suffix], idx) => {
        const label = suffix?.match(/[（(]\s*(fire|cold|lightning|chaos|火焰|冰霜|冰冷|闪电|混沌)\s*[）)]/i)?.[1]?.toLowerCase();
        const target = DAMAGE_TYPE_BY_LABEL[label as keyof typeof DAMAGE_TYPE_BY_LABEL] ?? slots[idx] ?? 'Lightning';
        const prev = eleDamage[target];
        eleDamage[target] = [(prev?.[0] ?? 0) + Number(min), (prev?.[1] ?? 0) + Number(max)];
      });
      continue;
    }
    const critMatch = line.match(/^(?:Critical Strike Chance|Critical Hit Chance|(?:击中|攻击)?暴击(?:几率|机率|率))\s*[:：]\s*(\d+(?:\.\d+)?)\s*%/i);
    if (critMatch) {
      critChance = Number(critMatch[1]);
      augmentedCrit = stripAugmented(line) !== line;
      continue;
    }
    const apsMatch = line.match(/^(?:Attacks per Second|每秒攻击次数|攻击速度)\s*[:：]\s*(\d+(?:\.\d+)?)/i);
    if (apsMatch) {
      aps = Number(apsMatch[1]);
      continue;
    }
    const reloadMatch = stripAugmented(line).match(/^(?:Reload Time|装填时间)\s*[:：]\s*(\d+(?:\.\d+)?)\s*(?:seconds?|secs?|s|秒)?$/i);
    if (reloadMatch) {
      reloadTime = Number(reloadMatch[1]);
      continue;
    }
    if (ITEM_PROPERTY_LINE.test(line)) continue;

    // Skip standalone weapon class lines like "Wand" or "One Handed Sword" (only before Implicits marker!)
    if (
      !afterImplicitsMarker &&
      /^(?:(?:One Handed|Two Handed)\s+(?:Sword|Axe|Mace|Staff)|Bow|Bows|Wand|Wands|Staff|Staves|Warstaff|Warstaves|Quarterstaff|Quarterstaves|Crossbow|Crossbows|Spear|Spears|Sceptre|Sceptres|Flail|Flails|Trap|Traps|Dagger|Daggers|Rune Dagger|Claw|Claws|Talisman|Talismans|单手剑|单手斧|单手锤|双手剑|双手斧|双手锤|弓|法杖|魔杖|细杖|长杖|权杖|战矛|战弩|十字弓|连枷|陷阱|爪|匕首|魔符)$/i.test(
        line.trim(),
      )
    ) {
      itemClassHint = itemClassHint || line.trim();
      continue;
    }

    // Preserve section boundaries here; clipboard flavour is handled after grouping.
    const isImplicitTag = pendingAdvancedHeader?.implicit || pendingAdvancedHeader?.enchant || pendingAdvancedHeader?.rune ||
      [...line.matchAll(ITEM_MOD_SOURCE_TAG_RE)].some(([, inline, suffix]) => {
        const source = canonicalItemModSource(inline ?? suffix ?? '');
        return source === 'implicit' || source === 'enchant' || source === 'rune';
      });
    const modText = catalogModStart.test(rawLine) ? rawLine : line;
    const collectedEntry: RawCollectedLine = pendingAdvancedHeader
      ? { rawLine: modText, headerMeta: pendingAdvancedHeader }
      : { rawLine: modText };

    if (afterImplicitsMarker && implicitCountHint !== null) {
      rawStatCandidates.push(collectedEntry);
    } else if (isImplicitTag) {
      rawTaggedImplicits.push(collectedEntry);
    } else {
      rawCollectedSections[rawCollectedSections.length - 1]!.entries.push(collectedEntry);
    }
  }

  // Default catalystQuality to 20 when Catalyst is set without explicit CatalystQuality (upstream PoB2 Item.lua:41-43)
  if (!catalyst) catalystQuality = undefined;
  if (catalyst && catalystQuality === undefined) {
    catalystQuality = 20;
  }

  const getDuplicateVariantRepeatCount = (rawLine: string): number => {
    if (!allowDuplicateVariants || selectedVariantList.length <= 1) return 1;
    const m = rawLine.match(/\{variant:([\d,\s]+)\}/i);
    if (!m?.[1]) return 1;
    const lineVariants = new Set(
      m[1]
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n)),
    );
    let matches = 0;
    for (const v of selectedVariantList) {
      if (lineVariants.has(v)) matches++;
    }
    return Math.max(1, matches);
  };

  let runeImplicitsCount = 0;
  const activeCatalystTags = getCatalystTags(game, catalyst, catalystQuality);

  interface ResolvedModEntry {
    texts: string[];
    modLines: ItemModLine[];
  }

  const recordGrantedSkill = (cleanLine: string): void => {
    const mGrantLvl =
      cleanLine.match(/^Grants Skill:\s*Level\s+(\d+)\s+(.+)$/i) ??
      cleanLine.match(/^Grants Level\s+(\d+)\s+(.+?)\s+Skill$/i);
    if (mGrantLvl) {
      grantedSkills.push({ name: mGrantLvl[2]!.trim(), level: Number(mGrantLvl[1]) });
      return;
    }
    const mGrantBare = cleanLine.match(/^Grants Skill:\s*(.+)$/i);
    if (mGrantBare) {
      grantedSkills.push({ name: mGrantBare[1]!.trim(), level: 1 });
    }
  };

  const resolveAndNormalizeModEntry = (
    entry: RawCollectedLine,
    defaultBucket: ItemModBucket,
    rawModIndex?: number,
  ): ResolvedModEntry | null => {
    let rawLine = entry.rawLine;
    const headerMeta = entry.headerMeta;
    if (/\{disabled\}/i.test(rawLine) || /^\s*\/\//.test(rawLine)) {
      return null;
    }
    if (!shouldIncludeVariantLine(rawLine, variantSelection)) {
      return null;
    }
    const sources = new Set([...rawLine.matchAll(ITEM_MOD_SOURCE_TAG_RE)]
      .map(([, inline, suffix]) => canonicalItemModSource(inline ?? suffix ?? '')));
    const isRune = sources.has('rune') || Boolean(headerMeta?.rune);
    const isEnchant = sources.has('enchant') || Boolean(headerMeta?.enchant);
    const isImplicitFlag = sources.has('implicit') || Boolean(headerMeta?.implicit);
    const isBuffFlag = /\{buff\}/i.test(rawLine);
    const isCrafted = sources.has('crafted') || Boolean(headerMeta?.crafted);
    const isFractured = sources.has('fractured') || Boolean(headerMeta?.fractured);
    const isDesecrated = sources.has('desecrated') || Boolean(headerMeta?.desecrated);
    const isMutated = sources.has('mutated') || Boolean(headerMeta?.mutated);
    const isBloodforged = sources.has('bloodforged') || Boolean(headerMeta?.bloodforged);
    const forgemarkId = rawLine.match(/\{forgemark:([^}\s]+)\}/i)?.[1];
    const forgemarkSide = rawLine.match(/\{forgemarkside:([PS])\}/i)?.[1]?.toUpperCase() as ItemModLine['forgemarkSide'];
    const eldritch: ItemModLine['eldritch'] = /\{exarch\}/i.test(rawLine)
      ? 'exarch'
      : /\{eater\}/i.test(rawLine)
        ? 'eater'
        : undefined;
    const eldritchTierRaw = rawLine.match(/\{eldritch_tier:([1-6])\}/i)?.[1];
    const eldritchTier = eldritchTierRaw ? Number(eldritchTierRaw) : undefined;
    const eldritchModId = rawLine.match(/\{eldritch_mod:([^}\s]+)\}/i)?.[1];
    const isVeiled = sources.has('veiled') || Boolean(headerMeta?.veiled);

    if (isRune) {
      runeImplicitsCount++;
    }
    const isUnscalable = /\{unscalable\}|\bunscalable value\b/i.test(rawLine) || UNSCALABLE_VALUE_SUFFIX.test(rawLine);
    rawLine = rawLine.replace(UNSCALABLE_VALUE_SUFFIX, '');
    const inlineRanges = parseModLineRangeTag(rawLine);
    const modRangeOverride =
      inlineRanges ?? (rawModIndex !== undefined ? modRanges.get(rawModIndex) : undefined);

    // Collect modTags from inline `{tags:...}` + advanced copy header metadata
    const mTags = rawLine.match(/\{tags:([^}]*)\}/i);
    const inlineModTags = mTags?.[1]
      ? mTags[1]
          .toLowerCase()
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
      : [];
    const catalystLineTags = [...inlineModTags];
    if (/\{prefix\}/i.test(rawLine)) catalystLineTags.push('prefix');
    if (/\{suffix\}/i.test(rawLine)) catalystLineTags.push('suffix');
    const mergedModTags = new Set([
      ...(game === 'poe1' ? catalystLineTags : inlineModTags),
      ...(headerMeta?.modTags ?? []),
    ]);
    if (game === 'poe1') {
      if (headerMeta?.prefix || /^\s*\{\s*Prefix\b/i.test(rawLine)) mergedModTags.add('prefix');
      if (headerMeta?.suffix || /^\s*\{\s*Suffix\b/i.test(rawLine)) mergedModTags.add('suffix');
      if (isVeiled || /\bunveiled\b/i.test(rawLine) || mergedModTags.has('veiled')) {
        mergedModTags.add('unveiled');
      }
    }

    // PoE 2 `{corruptedRange:X}` (upstream PoB2 ItemTools.lua baseValueScalar) and
    // PoE 1/2 Catalyst scaling (upstream PoB Item.lua:1198 `itemLib.applyRange`):
    // - `{corruptedRange:X}` applies on BOTH ranged `(min-max)` lines and fixed-value lines
    //   (unless `{unscalable}`).
    // - Catalyst scaling strictly requires inline PoB `{tags:...}` / `{prefix}` / `{suffix}`
    //   (never rescaling already-baked in-game clipboard copies or advanced copy headers).
    const normalizedRangeLine = normalizeNumericRangeSeparators(stripRolledValueRanges(rawLine));
    const corruptedRangeMatch = rawLine.match(/\{corruptedRange:([+-]?\d+(?:\.\d+)?)\}/i);
    const corruptedRangeScalar = corruptedRangeMatch ? Number(corruptedRangeMatch[1]) : undefined;
    const applyCorruptedScale =
      !isUnscalable &&
      corruptedRangeScalar !== undefined &&
      Number.isFinite(corruptedRangeScalar) &&
      corruptedRangeScalar > 0 &&
      corruptedRangeScalar !== 1;
    const appliedCatalystQuality = !isUnscalable && catalystQuality &&
      activeCatalystTags?.some(tag => catalystLineTags.includes(tag)) ? catalystQuality : 0;
    const catMult = 1 + appliedCatalystQuality / 100;
    let interpolated: string;
    if (applyCorruptedScale || catMult !== 1) {
      // Scale both unrolled `(min-max)` ranges and fixed/explicitly-rolled endpoints in a single pass
      // after stripping `{...}` tags and rolled-range annotations, while protecting EN and CN/TW
      // unsigned divisors, durations, distances, and limits (never blocking signed `+N` skill bonuses).
      const ranges =
        typeof modRangeOverride === 'number' && Number.isFinite(modRangeOverride)
          ? [modRangeOverride]
          : Array.isArray(modRangeOverride) && modRangeOverride.length > 0
            ? modRangeOverride
            : [0.5];
      const tagPrefixMatch = normalizedRangeLine.match(/^((?:\{[^}]+\}\s*)+)/);
      const tagPrefix = tagPrefixMatch ? tagPrefixMatch[1]! : '';
      const body = normalizedRangeLine.slice(tagPrefix.length);
      const roundRoll = game === 'poe2' ? roundScaledRoll : Math.round;
      const scaleNumericValue = (rawVal: number, decimals: number, sign: string): string => {
        const factor = Math.pow(10, decimals);
        let val = rawVal;
        if (applyCorruptedScale && corruptedRangeScalar !== undefined) {
          val = roundRoll(val * corruptedRangeScalar * factor) / factor;
        }
        if (catMult !== 1) {
          val = Math.trunc(val * catMult * factor + Math.sign(val) * 1e-9) / factor;
        }
        const formatted = decimals > 0 ? val.toFixed(decimals).replace(/\.?0+$/, '') : String(val);
        return sign === '+' && val > 0 ? `+${formatted}` : formatted;
      };
      const getCollapsedContextBefore = (text: string, end: number, limit = 32): string => {
        let out = '';
        let i = end - 1;
        let inSpace = false;
        while (i >= 0 && out.length < limit) {
          const ch = text[i]!;
          if (/\s/.test(ch)) {
            if (!inSpace) {
              out = ' ' + out;
              inSpace = true;
            }
          } else {
            out = ch + out;
            inSpace = false;
          }
          i--;
        }
        if (i >= 0 && /\w/.test(text[i]!)) {
          out = 'a' + out;
        }
        return out;
      };
      const getCollapsedContextAfter = (text: string, start: number, limit = 24): string => {
        let out = '';
        let i = start;
        let inSpace = false;
        while (i < text.length && out.length < limit) {
          const ch = text[i]!;
          if (/\s/.test(ch)) {
            if (!inSpace) {
              out += ' ';
              inSpace = true;
            }
          } else {
            out += ch;
            inSpace = false;
          }
          i++;
        }
        if (i < text.length && /\w/.test(text[i]!)) {
          out += 'a';
        }
        return out;
      };
      let rangeIdx = 0;
      const scaledBody = body.replace(
        /([+-]?)\(([+-]?\d+(?:\.\d+)?)\s*-\s*([+-]?\d+(?:\.\d+)?)\)|([+-]?)(\d+(?:\.\d+)?)/g,
        (
          full,
          rangeSign: string | undefined,
          minStr: string | undefined,
          maxStr: string | undefined,
          numSign: string | undefined,
          numStr: string | undefined,
          offset: number,
          src: string,
        ) => {
          if (minStr !== undefined && maxStr !== undefined) {
            const r = ranges[rangeIdx] ?? ranges[0] ?? 0.5;
            rangeIdx++;
            const min = Number(minStr);
            const max = Number(maxStr);
            const minDec = minStr.includes('.') ? minStr.length - minStr.indexOf('.') - 1 : 0;
            const maxDec = maxStr.includes('.') ? maxStr.length - maxStr.indexOf('.') - 1 : 0;
            const decimals = Math.max(minDec, maxDec);
            const factor = Math.pow(10, decimals);
            let val = roundRoll((min + (max - min) * r) * factor) / factor;
            if (rangeSign === '-') val = -val;
            return scaleNumericValue(val, decimals, rangeSign ?? '');
          }
          const sign = numSign ?? '';
          const before = getCollapsedContextBefore(src, offset);
          const after = getCollapsedContextAfter(src, offset + full.length);
          if (
            /\b(?:per|every|for each|up to|for|within|over|last|past|at least|at most|maximum of) $/i.test(before) ||
            /^ ?(?:seconds?|metres?|meters?|stacks?|times?|enemies|allies)\b/i.test(after) ||
            (sign === '' && (
              /\b(?:level|above|below|under) $/i.test(before) ||
              /(?:每(?:有|隔|达到|達到|消耗|累计消耗|累計消耗|累计|累計|配置|移动|移動|升|超过|超過|拥有|擁有|花费|花費|使用|击中|擊中|承受|受到|损失|損失)?|持续|持續|过去|過去|最近|至少|最多|至多|不超过|不超過|超过|超過|达到|達到|高于|高於|低于|低於|等级|等級|触发|觸發) ?$/.test(before) ||
              /^ ?(?:秒|米|公尺|码|碼|级|級)/.test(after)
            ))
          ) {
            return full;
          }
          const decimals = numStr!.includes('.') ? numStr!.length - numStr!.indexOf('.') - 1 : 0;
          let val = Number(numStr);
          if (sign === '-') val = -val;
          return scaleNumericValue(val, decimals, sign);
        },
      );
      interpolated = interpolateModRanges(tagPrefix + scaledBody, modRangeOverride);
    } else {
      interpolated = interpolateModRanges(rawLine, modRangeOverride);
    }

    let prefixTags = '';
    if (options?.preserveCraftTags) {
      if (isFractured) prefixTags += '{fractured}';
      if (isCrafted) prefixTags += '{crafted}';
      if (isDesecrated) prefixTags += '{desecrated}';
      if (isMutated) prefixTags += '{mutated}';
      if (isBloodforged) prefixTags += '{bloodforged}';
      if (forgemarkId) prefixTags += `{forgemark:${forgemarkId}}`;
      if (forgemarkSide) prefixTags += `{forgemarkside:${forgemarkSide}}`;
      if (eldritch === 'exarch') prefixTags += '{exarch}';
      if (eldritch === 'eater') prefixTags += '{eater}';
      if (eldritchTier) prefixTags += `{eldritch_tier:${eldritchTier}}`;
      if (eldritchModId) prefixTags += `{eldritch_mod:${eldritchModId}}`;
      if (isVeiled) prefixTags += '{veiled}';
    }
    const stripModAnnotations = (line: string): string => line
      .replace(/<[a-z_]+>\{([^}]+)\}/gi, '$1')
      .replace(/\{[^}]+\}/g, '')
      .replace(CLIPBOARD_MOD_SOURCE_RE, '')
      .trim();
    interpolated = stripModAnnotations(interpolated);

    const normalized =
      game === 'poe2'
        ? normalizePoe2MinionLife(normalizeStatLineToPoe2En(interpolated, { target: 'import', item: true }), 'import')
        : normalizeStatLineToEn(interpolated, game);
    if (!normalized) return null;

    const cleanParts = normalized.split(/\r?\n/).filter(Boolean);
    const unscaledCatalystParts = game === 'poe1' && appliedCatalystQuality > 0 && !applyCorruptedScale
      ? normalizeStatLineToEn(stripModAnnotations(interpolateModRanges(rawLine, modRangeOverride)), game)
          .split(/\r?\n/).filter(Boolean)
      : undefined;
    // Keep the original roll before interpolation and scaling. Rolled clipboard
    // annotations were stripped above and must never become editable ranges.
    const keepSource = game === 'poe2' && !isUnscalable && cleanParts.length === 1 &&
      !/[\u3400-\u9fff]/.test(rawLine) && (modRangeOverride !== undefined ||
        ROLL_RANGE.test(normalizedRangeLine) || Number.isFinite(corruptedRangeScalar) || catMult !== 1);
    const resolvedModLines: ItemModLine[] = cleanParts.map((cleanLine, index) => {
      const isClassReq = /^Requires Class\b/i.test(cleanLine);
      const isBonded = /^Bonded:\s*/i.test(cleanLine);
      const bucket: ItemModBucket = isBuffFlag
        ? 'buff'
        : isRune
          ? 'rune'
          : isEnchant
            ? 'enchant'
            : isClassReq
              ? 'classRequirement'
              : defaultBucket === 'implicit' || isImplicitFlag
                ? 'implicit'
                : 'explicit';
      return {
        line: cleanLine,
        bucket,
        ...(isCrafted ? { crafted: true } : {}),
        ...(isFractured ? { fractured: true } : {}),
        ...(isDesecrated ? { desecrated: true } : {}),
        ...(isMutated ? { mutated: true } : {}),
        ...(isBloodforged ? { bloodforged: true } : {}),
        ...(forgemarkId ? { forgemarkId } : {}),
        ...(forgemarkSide ? { forgemarkSide } : {}),
        ...(eldritch ? { eldritch } : {}),
        ...(eldritchTier ? { eldritchTier } : {}),
        ...(eldritchModId ? { eldritchModId } : {}),
        ...(isVeiled ? { veiled: true } : {}),
        ...(isBonded ? { bonded: true } : {}),
        ...(isUnscalable ? { unscalable: true } : {}),
        ...(mergedModTags.size > 0 ? { modTags: [...mergedModTags] } : {}),
        ...(game === 'poe1' && appliedCatalystQuality > 0 ? {
          appliedCatalystQuality,
          ...(unscaledCatalystParts?.length === cleanParts.length
            ? { unscaledCatalystLine: unscaledCatalystParts[index] }
            : {}),
        } : {}),
        ...(corruptedRangeScalar !== undefined && Number.isFinite(corruptedRangeScalar)
          ? { corruptedRange: corruptedRangeScalar }
          : {}),
        ...(keepSource
          ? { corruptionSource: {
              body: normalizedRangeLine.replace(/\{[^}]+\}/g, '').trim(), range: modRangeOverride,
              affixTags: rawLine.match(/\{(?:prefix|suffix)\}/gi)?.join(''),
              resolved: cleanLine, catalyst, catalystQuality,
            } satisfies CorruptionSource }
          : {}),
      };
    });
    // Each Affinity is an independent modifier. Keep other multiline descriptions grouped.
    const separateGrants = game === 'poe2' && cleanParts.length > 1 &&
      cleanParts.every(line => /^Grants .+ Affinity$/.test(line));
    const parts = prefixTags ? cleanParts.map(l => prefixTags + l) : cleanParts;
    return { texts: separateGrants ? parts : [parts.join('\n')], modLines: resolvedModLines };
  };

  const danglingEndRe =
    /\b(?:for|per|between|while|among|with|from|into|of|to|an|or|and|is|are|as|than|their|your|if|when|until|without|containing|instead grants \d+(?:\.\d+)?% increased Melee)$/i;
  const cjkDanglingEndRe =
    /(?:[，、]|(?:每有|每|若|当|当你|使|为|的|与|和|及|或|并|并使|以|由|对|向|于|在|至|到|从|被|将|把|额外获得一个|的几率))$/;
  const cjkNewModStartRe =
    /^(?:[+-]|Grants\s+Skill:|Allocates\s|Requires\s|获得技能|赋予技能|限定|(?:已|[双雙][重倍])(?:腐化|[汙污]染)|已复制|已圣化)/i;
  const isCjkOrPunct = (ch: string): boolean => /[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/.test(ch);
  const shouldMergeBodies = (prevBody: string, curBody: string): { merge: boolean; space: string } => {
    if (!curBody) return { merge: false, space: ' ' };
    // The last character of 亲和 completes the Affinity name.
    if (game === 'poe2' && /[亲親]和$/.test(prevBody)) return { merge: false, space: ' ' };
    if (/^[a-z]/.test(curBody) || danglingEndRe.test(prevBody)) {
      return { merge: true, space: ' ' };
    }
    if (cjkDanglingEndRe.test(prevBody) && !cjkNewModStartRe.test(curBody)) {
      // Some translated templates retain a trailing comma but are individually
      // reversible. Joining them loses the separate rolled values on export.
      if (prevBody.endsWith('，') && !/[\u3400-\u9fff]/.test(normalizeStatLineToEn(prevBody, game))) {
        return { merge: false, space: ' ' };
      }
      const joiner = isCjkOrPunct(prevBody.slice(-1)) ? '' : ' ';
      return { merge: true, space: joiner };
    }
    return { merge: false, space: ' ' };
  };
  const tryMergeWrappedPair = (prevRawLine: string, curRawLine: string): string | null => {
    const trimmedLine = curRawLine.trim();
    if (
      !trimmedLine ||
      trimmedLine.startsWith('<') ||
      catalogModStart.test(trimmedLine) ||
      /^(?:Corrupted|Twice Corrupted|Mirrored|Sanctified|Split|Unidentified|Fractured|Synthesised|Grants\s+Skill:|Allocates\s)/i.test(
        trimmedLine,
      )
    ) {
      return null;
    }
    if (!trimmedLine.startsWith('{')) {
      const decision = shouldMergeBodies(prevRawLine.replace(/\s+$/, ''), trimmedLine);
      if (decision.merge) {
        return `${prevRawLine.replace(/\s+$/, '')}${decision.space}${trimmedLine}`;
      }
      return null;
    }
    // Handle PoB wrapped rune/enchant lines where both halves carry the identical leading tag prefix
    // (e.g. `{enchant}{rune}Bonded: ... to gain an` + `{enchant}{rune}additional Elemental Infusion...`)
    const prevTagPrefix = prevRawLine.match(/^((?:\{[^}]+\})+)/)?.[1] ?? '';
    const curTagPrefix = trimmedLine.match(/^((?:\{[^}]+\})+)/)?.[1] ?? '';
    if (prevTagPrefix && curTagPrefix === prevTagPrefix) {
      const prevBody = prevRawLine.slice(prevTagPrefix.length).replace(/\s+$/, '');
      const curBody = trimmedLine.slice(curTagPrefix.length).trim();
      const decision = shouldMergeBodies(prevBody, curBody);
      if (decision.merge) {
        const continuation = /\{rune\}/i.test(prevTagPrefix) && /^Bonded:/i.test(prevBody)
          ? curBody.replace(/^Bonded:\s*/i, '')
          : curBody;
        return `${prevTagPrefix}${prevBody}${decision.space}${continuation}`;
      }
    }
    return null;
  };
  const mergeWrappedModEntries = (rawEntries: readonly RawCollectedLine[]): RawCollectedLine[] => {
    const merged: RawCollectedLine[] = [];
    for (const entry of rawEntries) {
      const trimmedLine = entry.rawLine.trim();
      if (!trimmedLine) continue;
      if (merged.length > 0) {
        const prevEntry = merged[merged.length - 1]!;
        const combined = tryMergeWrappedPair(prevEntry.rawLine, trimmedLine);
        if (combined !== null) {
          prevEntry.rawLine = combined;
          continue;
        }
      }
      merged.push({ ...entry });
    }
    return merged;
  };

  for (const rawImp of rawTaggedImplicits) {
    const resolved = resolveAndNormalizeModEntry(rawImp, 'implicit');
    if (!resolved) continue;
    const count = getDuplicateVariantRepeatCount(rawImp.rawLine);
    for (let r = 0; r < count; r++) {
      implicits.push(...resolved.texts);
      for (const ml of resolved.modLines) {
        modLines.push(ml);
        recordGrantedSkill(ml.line);
      }
    }
  }

  if (implicitCountHint !== null) {
    // Slice by `implicitCountHint` BEFORE merging unrelated entries, while keeping wrapped
    // continuations attached to their preceding implicit without consuming an extra implicit slot,
    // and guard `Requires Class ...` from consuming implicit slots (matching PoB2 `Item.lua:1377-1383`).
    const rawClassReqCandidates: RawCollectedLine[] = [];
    const rawImplicitSlice: RawCollectedLine[] = [];
    const rawExplicitSlice: RawCollectedLine[] = [];
    let consumedImplicits = 0;
    for (let idx = 0; idx < rawStatCandidates.length; idx++) {
      const entry = { ...rawStatCandidates[idx]!, rawModIndex: idx + 1 };
      const strippedClassCheck = entry.rawLine
        .replace(/\{[^}]*\}/g, '')
        .replace(/\s*[（(][^）)]*[）)]/g, '')
        .trim();
      const isClassReqLine =
        /^Requires Class\b/i.test(strippedClassCheck) ||
        /^限定.+?职业$/.test(toSimplifiedZh(strippedClassCheck)) ||
        /^(?:需求职业|需要职业)[：:]/.test(toSimplifiedZh(strippedClassCheck));
      if (isClassReqLine) {
        rawClassReqCandidates.push(entry);
        continue;
      }
      if (
        rawExplicitSlice.length === 0 &&
        rawImplicitSlice.length > 0 &&
        tryMergeWrappedPair(rawImplicitSlice[rawImplicitSlice.length - 1]!.rawLine, entry.rawLine) !== null
      ) {
        rawImplicitSlice.push(entry);
        // Count the physical continuation line toward `implicitCountHint` when slots remain
        // (matching PoB2's raw-line `Implicits: N`), while still attaching an extra wrapped
        // continuation line if `Implicits: N` counted logical mods instead.
        if (consumedImplicits < implicitCountHint) {
          consumedImplicits++;
        }
        continue;
      }
      if (consumedImplicits < implicitCountHint) {
        rawImplicitSlice.push(entry);
        consumedImplicits++;
      } else {
        rawExplicitSlice.push(entry);
      }
    }

    for (const entry of mergeWrappedModEntries(rawImplicitSlice)) {
      const resolved = resolveAndNormalizeModEntry(entry, 'implicit', entry.rawModIndex);
      if (!resolved) continue;
      const count = getDuplicateVariantRepeatCount(entry.rawLine);
      for (let r = 0; r < count; r++) {
        implicits.push(...resolved.texts);
        for (const ml of resolved.modLines) {
          modLines.push(ml);
          recordGrantedSkill(ml.line);
        }
      }
    }
    for (const entry of rawClassReqCandidates) {
      const resolved = resolveAndNormalizeModEntry(entry, 'classRequirement', entry.rawModIndex);
      if (!resolved) continue;
      const count = getDuplicateVariantRepeatCount(entry.rawLine);
      for (let r = 0; r < count; r++) {
        explicits.push(...resolved.texts);
        for (const ml of resolved.modLines) {
          modLines.push({ ...ml, bucket: 'classRequirement' });
        }
      }
    }
    for (const entry of mergeWrappedModEntries(rawExplicitSlice)) {
      const resolved = resolveAndNormalizeModEntry(entry, 'explicit', entry.rawModIndex);
      if (!resolved) continue;
      const count = getDuplicateVariantRepeatCount(entry.rawLine);
      for (let r = 0; r < count; r++) {
        explicits.push(...resolved.texts);
        for (const ml of resolved.modLines) {
          modLines.push(ml);
          recordGrantedSkill(ml.line);
        }
      }
    }
  } else {
    let modIdx = 1;
    interface ClassifiedSection {
      lines: string[];
      modLines: ItemModLine[];
      hasAdvancedModHeader: boolean;
    }
    const nonEmptySections: ClassifiedSection[] = rawCollectedSections
      .map((sec) => {
        const out: string[] = [];
        const secModLines: ItemModLine[] = [];
        const sectionEntries = game === 'poe2' && hasSeparators
          ? sec.entries.filter((e) => e.rawLine.replace(/\{[^}]+\}/g, '').trim())
          : sec.entries;
        for (const entry of mergeWrappedModEntries(sectionEntries)) {
          const resolved = resolveAndNormalizeModEntry(entry, 'explicit', modIdx++);
          if (!resolved) continue;
          const count = getDuplicateVariantRepeatCount(entry.rawLine);
          for (let r = 0; r < count; r++) {
            out.push(...resolved.texts);
            secModLines.push(...resolved.modLines);
          }
        }
        return { lines: out, modLines: secModLines, hasAdvancedModHeader: sec.hasAdvancedModHeader };
      })
      .filter((s) => s.lines.length > 0);

    const pushSection = (sec: ClassifiedSection, target: 'implicit' | 'explicit') => {
      if (target === 'implicit') {
        implicits.push(...sec.lines);
      } else {
        explicits.push(...sec.lines);
      }
      for (const ml of sec.modLines) {
        const bucket: ItemModBucket =
          ml.bucket === 'buff' || ml.bucket === 'rune' || ml.bucket === 'enchant' || ml.bucket === 'classRequirement'
            ? ml.bucket
            : target;
        modLines.push(bucket === ml.bucket ? ml : { ...ml, bucket });
        recordGrantedSkill(ml.line);
      }
    };

    if (game === 'poe2' && hasSeparators) {
      let explicitStarted = false;
      const lastIndex = nonEmptySections.length - 1;
      for (let i = 0; i < nonEmptySections.length; i++) {
        const sec = nonEmptySections[i]!;
        const isLast = i === lastIndex;
        const nextSection = nonEmptySections[i + 1];
        const nextIsTrailingFlavour =
          i + 1 === lastIndex &&
          Boolean(nextSection) &&
          isTrailingClipboardFlavourSection(nextSection!.lines, nextSection!.hasAdvancedModHeader);
        if (!explicitStarted && sec.lines.every(line => GRANTED_SKILL_LINE.test(line))) {
          // Sceptre Spirit and rune implicits may already exist. A dedicated
          // skill section is still implicit; a mixed section stays explicit.
          pushSection(sec, 'implicit');
        } else if (explicitStarted && isLast && isTrailingClipboardFlavourSection(sec.lines, sec.hasAdvancedModHeader)) {
          continue;
        } else if (
          !explicitStarted && implicits.length === 0 && i === 0 && sec.lines.length <= 2 && !sec.hasAdvancedModHeader &&
          nextSection && !nextIsTrailingFlavour &&
          !sec.lines.some(line => GRANTED_SKILL_LINE.test(line))
        ) {
          // Retain the existing untagged implicit-section heuristic, but do not
          // mistake a lone explicit followed by trailing flavour for an implicit.
          pushSection(sec, 'implicit');
        } else {
          pushSection(sec, 'explicit');
          explicitStarted = true;
        }
      }
    } else if (nonEmptySections.length >= 2 && implicits.length === 0) {
      // Heuristic: if first mod section has <= 2 lines, treat as implicits and last as explicits
      if (nonEmptySections[0]!.lines.length <= 2 && !nonEmptySections[0]!.hasAdvancedModHeader) {
        pushSection(nonEmptySections[0]!, 'implicit');
        for (let i = 1; i < nonEmptySections.length; i++) {
          pushSection(nonEmptySections[i]!, 'explicit');
        }
      } else {
        for (const sec of nonEmptySections) {
          pushSection(sec, 'explicit');
        }
      }
    } else {
      for (const sec of nonEmptySections) {
        pushSection(sec, 'explicit');
      }
    }
  }

  if (ambiguousBases && (baseName === unresolvedBaseName || baseTypeId ||
      (game === 'poe2' && (physDamage || critChance !== null || hasArmourStats || levelReq || implicits.length)))) {
    const candidates = ambiguousBases.map(en => ({ en, stats: getBaseItemStats(en, quality, game) }));
    const uniqueBases = new Set<string>();
    if (rarity === 'UNIQUE') {
      for (const { en } of candidates) {
        const title = (lookupUniqueNameEnFromZh(name, game, en) ?? name).replace(/^Foulborn /i, '');
        if (getUniquesForGame(game).some(u => u.en === title && u.b === en)) uniqueBases.add(en);
      }
    }
    const defenses = ['armour', 'evasion', 'energyShield'] as const;
    const implicitKey = (line: string) => line.replace(/\{[^}]*\}|\(\d+-\d+\)|\d+/g, '').trim().toLowerCase();
    // Normalized implicit text has already lost its rune tags. Only intrinsic
    // modifiers can identify a base or rule out a base with no implicit.
    const implicitKeys = new Set(modLines.filter(mod => mod.bucket === 'implicit').map(mod => implicitKey(mod.line)));
    const strength = bodyLines.map(line => line.match(/^(?:Str(?:ength)?|力量)\s*[:：]\s*(\d+)/i))
      .find(Boolean)?.[1];
    const matches = candidates.filter(({ en, stats }) => {
      if (uniqueBases.size) return uniqueBases.has(en);
      if (!stats) return false;
      if (hasArmourStats && defenses.some(key => Boolean(armourStats[key]) !== Boolean(stats.armour?.[key]))) return false;
      if (strength && stats.requirements?.str && Number(strength) !== stats.requirements.str) return false;
      if (levelReq && stats.requirements?.level && levelReq < stats.requirements.level) return false;
      return true;
    });
    const byImplicit = matches.filter(({ stats }) => stats?.implicit && implicitKeys.has(implicitKey(stats.implicit)));
    // Weapon headers include local rolls and rune effects. Only compare clean
    // fields, and require them to agree when both are available.
    const cleanDamage = game === 'poe2' && (quality || augmentedPhysical ||
      modLines.some(mod => /Physical Damage|物理[伤傷]害/i.test(mod.line))) ? null : physDamage;
    const cleanCrit = game === 'poe2' && !augmentedCrit &&
      !modLines.some(mod => /Critical (?:Hit |Strike )?Chance|暴[击擊](?:率|几率|機率)/i.test(mod.line)) ? critChance : null;
    const byWeapon = matches.filter(({ stats }) => stats?.weapon && (cleanDamage || cleanCrit !== null) &&
      (!cleanDamage || (stats.weapon.physicalMin === cleanDamage[0] && stats.weapon.physicalMax === cleanDamage[1])) &&
      (cleanCrit === null || Math.abs(stats.weapon.critChance - cleanCrit) < 0.01));
    const byLevel = matches.filter(({ stats }) => levelReq && levelReq === stats?.requirements?.level);
    const byName = matches.filter(({ en }) => name === en);
    const byNoImplicit = implicitCountHint !== null && implicitKeys.size === 0
      ? matches.filter(({ stats }) => !stats?.implicit) : [];
    const byId = candidates.filter(({ stats }) => baseTypeId && stats?.baseTypeId === baseTypeId);
    const evidence = game === 'poe2' ? [byImplicit, byWeapon, byName] : [byName, byImplicit, byWeapon];
    const resolved = [byId, matches, ...evidence, byLevel, byNoImplicit].find(group => group.length === 1);
    if (resolved) baseName = resolved[0]!.en;
  }

  // Prioritize official Item Class + Base Name before item display Name so rare random titles
  // containing words like "Shield" or "Focus" never misclassify Helmets/Body Armours/Gloves/Boots.
  const primarySlotHint = `${itemClassHint} ${baseName}`.trim();
  let inferred = isViscera
    ? { slotType: visceraSubtitle ? VISCERA_SUBTITLES[visceraSubtitle.toLowerCase()]! : inferVisceraSlot(baseName) }
    : inferSlotAndWeapon(primarySlotHint, game);
  if (inferred.slotType === 'Any' && name && name !== baseName) {
    inferred = inferSlotAndWeapon(name, game);
  }
  const explicitWeaponInHeader = Boolean(
    physDamage || Object.keys(eleDamage).length > 0 || aps !== null || critChance !== null || reloadTime !== null,
  );
  const explicitArmourInHeader = hasArmourStats;
  const baseOptions = { baseTypeId, implicits };
  const lookupBaseStats = (qual: number) => {
    const direct = getBaseItemStats(baseName, qual, game, baseOptions);
    if (direct) return direct;
    const stripped = baseName.replace(/^(?:Superior|Synthesised|Fractured)\s+/i, '').trim();
    if (stripped && stripped !== baseName) {
      return getBaseItemStats(stripped, qual, game, baseOptions);
    }
    return undefined;
  };
  const directRawOfficialBase = getBaseItemStats(baseName, 0, game, baseOptions);
  const rawOfficialBase = lookupBaseStats(0);
  // Only recompute PoE 2 XML local stats when `localItem.ts` can resolve the exact `baseName` directly
  // (e.g. `Superior Soldier Cuirass` carries precomputed `Armour: 961` and cannot be looked up verbatim in localItem.ts).
  const recomputePoe2XmlLocal =
    game === 'poe2' && !hasSeparators && (unresolvedBaseName === baseName || isPoe2RenamedOldBase(unresolvedBaseName)) && Boolean(directRawOfficialBase?.armour || directRawOfficialBase?.weapon);
  const localStatsPrecomputed = recomputePoe2XmlLocal
    ? false
    : explicitWeaponInHeader || explicitArmourInHeader;
  const officialBase = localStatsPrecomputed ? lookupBaseStats(quality) : rawOfficialBase;

  if (officialBase?.weapon) {
    inferred = {
      slotType: inferred.slotType === 'Any' ? 'Weapon 1' : inferred.slotType,
      weaponType: officialBase.weapon.weaponType ?? inferred.weaponType,
      twoHanded: officialBase.weapon.twoHanded ?? inferred.twoHanded,
    };
  } else if (officialBase?.armour?.blockChance !== undefined && inferred.slotType === 'Any') {
    inferred = { slotType: 'Weapon 2' };
  }

  let weaponStats: WeaponBaseStats | undefined;
  if (explicitWeaponInHeader) {
    const resolvedReloadTime = reloadTime ?? officialBase?.weapon?.reloadTime;
    weaponStats = {
      physicalMin: physDamage?.[0] ?? officialBase?.weapon?.physicalMin ?? 10,
      physicalMax: physDamage?.[1] ?? officialBase?.weapon?.physicalMax ?? 20,
      elementalDamage: Object.keys(eleDamage).length > 0 ? eleDamage : undefined,
      attacksPerSecond: aps ?? officialBase?.weapon?.attacksPerSecond ?? 1.2,
      critChance: critChance ?? officialBase?.weapon?.critChance ?? 6,
      weaponType: officialBase?.weapon?.weaponType ?? inferred.weaponType ?? 'Sword',
      twoHanded: officialBase?.weapon?.twoHanded ?? inferred.twoHanded ?? false,
      ...(resolvedReloadTime !== undefined ? { reloadTime: resolvedReloadTime } : {}),
    };
  } else if (officialBase?.weapon) {
    weaponStats = { ...officialBase.weapon };
  }

  // Merge official base armour/evasion/ES stats if item text omitted explicit defense lines.
  // Also preserve shield base `blockChance` when XML provides Armour/Evasion/ES without `Chance to Block:`.
  if (!hasArmourStats && officialBase?.armour) {
    Object.assign(armourStats, officialBase.armour);
    hasArmourStats = true;
  } else if (
    hasArmourStats &&
    armourStats.blockChance === undefined &&
    officialBase?.armour?.blockChance !== undefined
  ) {
    armourStats.blockChance = officialBase.armour.blockChance;
  }

  if (game === 'poe2' && convertsPoe2AugmentSockets({ implicits, explicits, runes })) {
    // A pre-conversion S header describes the consumed socket.
    socketCount = 0;
    sockets = undefined;
    jewelSocketCount = Math.max(jewelSocketCount ?? 0, inferPoe2JewelSockets({ implicits, explicits, runes }) ?? 1);
  } else if (game === 'poe2' && socketCount === undefined && jewelSocketCount === undefined) {
    // Only Bejewelled bases or jewel-creating modifiers guarantee sockets without a header.
    jewelSocketCount = inferPoe2JewelSockets({ implicits, explicits });
    socketCount = inferPoe2AugmentSockets({ implicits, explicits, baseName });
    if (socketCount === undefined && jewelSocketCount === undefined && officialBase?.jewelSocketLimit) {
      socketCount = officialBase.socketLimit;
      jewelSocketCount = officialBase.jewelSocketLimit;
    }
    if (socketCount === undefined && /\{variant:[^}]+\}.*Has \d+ Augment Sockets?/i.test(trimmed)) socketCount = 0;
  }
  if (game === 'poe2' && runes.length === 0 && socketCount && hasSeparators) {
    const pastedRunes = modLines.filter(mod => mod.bucket === 'rune').map(mod => mod.line);
    runes.push(...inferPastedPoe2Runes(baseName, socketCount, pastedRunes, [...implicits, ...explicits]));
  }
  baseTypeId ??= officialBase?.baseTypeId;
  const isChineseName = /[\u3400-\u9fff]/.test(name);
  const rawFilledSockets = Math.max(runes.length, runeImplicitsCount);
  const filledSocketCount =
    socketCount !== undefined
      ? Math.min(rawFilledSockets, socketCount)
      : rawFilledSockets > 0
        ? rawFilledSockets
        : undefined;

  return {
    id: idOverride ?? `item_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: rarity === 'UNIQUE' && isChineseName ? lookupUniqueNameEnFromZh(name, game, baseName) ?? name : name,
    nameZh: isChineseName ? name : undefined,
    baseName,
    ...(baseTypeId ? { baseTypeId } : {}),
    baseNameZh: /[\u4e00-\u9fff]/.test(baseName) ? baseName : undefined,
    rarity,
    slotType: inferred.slotType,
    quality,
    sockets,
    ...(socketCount !== undefined ? { socketCount } : {}),
    ...(jewelSocketCount !== undefined ? { jewelSocketCount } : {}),
    ...(filledSocketCount !== undefined ? { filledSocketCount } : {}),
    ...(runes.length > 0 ? { runes } : {}),
    ...(catalyst ? { catalyst } : {}),
    ...(catalystQuality !== undefined ? { catalystQuality } : {}),
    levelReq,
    ...(itemLevel !== undefined ? { itemLevel } : {}),
    ...(spiritBase !== undefined ? { spiritBase } : {}),
    ...(charmSlots !== undefined ? { charmSlots } : {}),
    weaponStats,
    armourStats: hasArmourStats ? armourStats : undefined,
    implicits: implicits.flatMap(line => line.split(/\r?\n/).filter(Boolean)),
    explicits: explicits.flatMap(line => line.split(/\r?\n/).filter(Boolean)),
    ...(modLines.length > 0 ? { modLines } : {}),
    ...(grantedSkills.length > 0 ? {
      grantedSkills: game === 'poe2' ? grantedSkills.map(g => identifyItemGrant(g, options?.grantSkillIds)) : grantedSkills,
    } : {}),
    rawText: trimmed,
    ...(parsedInfluences.length > 0 ? { influences: parsedInfluences } : {}),
    ...(corrupted ? { corrupted: true } : {}),
    ...(doubleCorrupted ? { doubleCorrupted: true } : {}),
    ...(sanctified ? { sanctified: true } : {}),
    ...(mirrored ? { mirrored: true } : {}),
    ...(fracturedItem ? { fractured: true } : {}),
    ...(synthesised ? { synthesised: true } : {}),
    ...(searingExarch ? { searingExarch: true } : {}),
    ...(eaterOfWorlds ? { eaterOfWorlds: true } : {}),
    ...(league ? { league } : {}),
    ...(resolvedAltVariants.length ? { variantAlts: resolvedAltVariants } : {}),
    ...(resolvedPrimaryVariant !== undefined ? { variant: resolvedPrimaryVariant } : {}),
    ...(selectedVariantFromText !== undefined ? { selectedVariant: selectedVariantFromText } : {}),
    localStatsPrecomputed,
  };
}

function coerceItemModStrings(input: unknown, depth = 0): string[] {
  if (depth > 4 || input === null || input === undefined) return [];
  if (typeof input === 'string') return input ? [input] : [];
  if (Array.isArray(input)) {
    const out: string[] = [];
    for (const entry of input) {
      out.push(...coerceItemModStrings(entry, depth + 1));
    }
    return out;
  }
  if (typeof input === 'object') {
    const obj = input as Record<string, unknown>;
    for (const key of ['description', 'text', 'mod', 'value'] as const) {
      const candidate = obj[key];
      if (typeof candidate === 'string' && candidate.trim()) {
        return [candidate];
      }
    }
    for (const key of ['mods', 'stats', 'values'] as const) {
      const candidate = obj[key];
      if (Array.isArray(candidate)) {
        return coerceItemModStrings(candidate, depth + 1);
      }
    }
  }
  return [];
}

/** Catalog suffixes distinguish same-name bases in the picker only. */
export function poe2BaseHeader(baseName: string, baseTypeId?: string) {
  const displayName = baseName.replace(/\s+\(.+\)$/, '');
  const id = baseTypeId ?? (displayName !== baseName ? getBaseItemStats(baseName, 0, 'poe2')?.baseTypeId : undefined);
  return { displayName, id };
}

const POE1_EXARCH_HEADER_RE = /^\s*(?:Searing Exarch Item|炙阳物品|炙陽物品|炽阳物品|熾陽物品|焚界者物品|焚界物品|炙灼主教物品)\s*$/im;
const POE1_EATER_HEADER_RE = /^\s*(?:Eater of Worlds Item|灭界物品|滅界物品|吞噬天地物品|灭世物品|滅世物品|吞噬者物品)\s*$/im;

const POE1_EXARCH_HEADER_LINE_RE = /^(?:Searing Exarch Item|炙阳物品|炙陽物品|炽阳物品|熾陽物品|焚界者物品|焚界物品|炙灼主教物品)$/i;
const POE1_EATER_HEADER_LINE_RE = /^(?:Eater of Worlds Item|灭界物品|滅界物品|吞噬天地物品|灭世物品|滅世物品|吞噬者物品)$/i;

/**
 * Formats a normalized Item into Path of Building's canonical `<Item>` text format.
 */
export function formatItemToPobText(item: Item, game: GameId = 'poe1'): string {
  const safeBaseName = typeof item.baseName === 'string' ? item.baseName : '';
  const safeName = typeof item.name === 'string' ? item.name : safeBaseName;
  const safeRarity = item.rarity ?? 'NORMAL';
  const safeRunes = Array.isArray(item.runes)
    ? item.runes.filter((rune): rune is string => typeof rune === 'string' && rune.length > 0)
    : [];
  const resolvedBase = game === 'poe2'
    ? resolveGenericPoe2ExportBase({ ...item, name: safeName, baseName: resolveItemBaseName(safeBaseName, game) })
    : safeBaseName;
  const header = game === 'poe2' ? poe2BaseHeader(resolvedBase, item.baseTypeId) : undefined;
  const canonicalBase = header?.displayName ?? resolvedBase;
  const canonicalName = safeRarity === 'UNIQUE' && /[\u3400-\u9fff]/.test(safeName)
    ? lookupUniqueNameEnFromZh(safeName, game, canonicalBase) ?? safeName
    : safeName;
  const rawImplicits = coerceItemModStrings(item.implicits);
  const rawExplicits = coerceItemModStrings(item.explicits);
  // Match structured provenance to each occurrence, including identical modifier rolls.
  const modLineTagKey = (raw: string): string => {
    const stripped = raw.replace(/\{[^}]+\}/g, '').replace(CLIPBOARD_MOD_SOURCE_RE, '')
      .replace(UNSCALABLE_VALUE_SUFFIX, '').trim();
    const norm = game === 'poe2'
      ? normalizeStatLineToPoe2En(stripped, { target: 'import', item: true })
      : normalizeStatLineToEn(stripped, game);
    return norm.toLowerCase().replace(/\s+/g, ' ').trim();
  };
  const rawLinesForSources = game === 'poe2' ? (item.rawText ?? '').split(/\r?\n/) : [];
  const fromClipboard = rawLinesForSources.some(line => /^-{4,}$/.test(line.trim()));
  const exportedRuneTags = new Map<string, string[]>();
  for (const line of rawLinesForSources) {
    const sources = [...line.matchAll(ITEM_MOD_SOURCE_TAG_RE)];
    if (!sources.some(([, inline, suffix]) => canonicalItemModSource(inline ?? suffix ?? '') === 'rune')) continue;
    const key = modLineTagKey(line);
    const queue = exportedRuneTags.get(key) ?? [];
    queue.push(/\{rune\}/i.test(line) && !/\{enchant\}/i.test(line) ? '{rune}' : '{enchant}{rune}');
    exportedRuneTags.set(key, queue);
  }
  const catalystTags = getCatalystTags(game, item.catalyst, item.catalystQuality ?? 20);
  const modLineTagQueues = new Map<string, Array<{ tags: string; template?: string; catalogRoll?: boolean }>>();
  if (Array.isArray(item.modLines)) {
    for (const ml of item.modLines) {
      if (!ml || typeof ml.line !== 'string') continue;
      let t = '';
      if (ml.bucket === 'enchant') t += '{enchant}';
      if (ml.bucket === 'rune') t += '{rune}';
      if (ml.fractured) t += '{fractured}';
      if (ml.crafted) t += '{crafted}';
      if (ml.desecrated) t += '{desecrated}';
      if (ml.mutated) t += '{mutated}';
      if (ml.bloodforged) t += '{bloodforged}';
      if (ml.forgemarkId) t += `{forgemark:${ml.forgemarkId}}`;
      if (ml.forgemarkSide) t += `{forgemarkside:${ml.forgemarkSide}}`;
      if (ml.eldritch === 'exarch') t += '{exarch}';
      if (ml.eldritch === 'eater') t += '{eater}';
      if (ml.eldritchTier) t += `{eldritch_tier:${ml.eldritchTier}}`;
      if (ml.eldritchModId) t += `{eldritch_mod:${ml.eldritchModId}}`;
      if (ml.veiled) t += '{veiled}';
      // Flat lines contain the final roll. PoB1/PoB2 Catalyst scaling honors
      // {unscalable} so already-baked rolls never double-scale on re-import,
      // while PoE 2 retains {tags:...} used by Affinity.
      // Catalog rolls have not yet been through the parser. Only freeze
      // resolved values on re-export, keeping corruption metadata intact.
      const catalogRoll = 'rawTaggedLine' in ml && typeof ml.rawTaggedLine === 'string';
      const tags =
        (game === 'poe2' || (catalogRoll && Boolean(catalystTags))) && ml.modTags?.length
          ? '{tags:' + ml.modTags.join(',') + '}'
          : '';
      const source = (ml as ItemModLine & { corruptionSource?: CorruptionSource }).corruptionSource;
      let template: string | undefined;
      const sourceCat = source?.catalyst ? canonicalizePoe2Catalyst(source.catalyst) : undefined;
      const itemCat = item.catalyst ? canonicalizePoe2Catalyst(item.catalyst) : undefined;
      if (game === 'poe2' && source && !ml.unscalable && source.resolved === ml.line &&
          sourceCat === itemCat && source.catalystQuality === item.catalystQuality) {
        // Desktop PoB still applies corruptedRange on {unscalable} lines.
        // Pair it only with the original base value, never the baked number.
        template = source.body;
        t += (source.affixTags ?? '') + tags;
        if (ml.corruptedRange !== undefined) t += `{corruptedRange:${ml.corruptedRange}}`;
        if (source.range !== undefined) {
          const ratios = Array.isArray(source.range) ? source.range.join(',') : String(source.range);
          t += `{range:${ratios}}`;
        }
      } else if (!catalogRoll && ml.modTags?.some(tag => catalystTags?.includes(tag))) {
        // Keep the source marker immediately before the resolved stat.
        t = tags + '{unscalable}' + t;
      } else {
        t += (ml.unscalable ? '{unscalable}' : '') + tags;
      }
      const key = modLineTagKey(ml.line);
      const q = modLineTagQueues.get(key) ?? [];
      q.push({ tags: t, template, catalogRoll });
      modLineTagQueues.set(key, q);
    }
  }
  const mergeUniqueTags = (existing: string, extra: string): string => {
    if (!extra) return existing;
    const seen = new Set((existing.match(/\{[^}]+\}/g) ?? []).map((t) => t.toLowerCase()));
    let out = existing;
    for (const tag of extra.match(/\{[^}]+\}/g) ?? []) {
      if (!seen.has(tag.toLowerCase())) {
        seen.add(tag.toLowerCase());
        out += tag;
      }
    }
    return out;
  };
  const canonicalMods = (mods: readonly string[]): string[] => mods.flatMap(raw => {
    let tags = raw.match(/\{[^}]+\}/g)?.join('') ?? '';
    const key = modLineTagKey(raw);
    const queued = modLineTagQueues.get(key)?.shift();
    const queuedTags = queued?.tags ?? '';
    if (game === 'poe2' && (!queued || /\{rune\}/i.test(queuedTags))) {
      const rawRuneTags = exportedRuneTags.get(key)?.shift();
      const clipboardRuneTags = fromClipboard && /\{rune\}/i.test(queuedTags) ? '{enchant}{rune}' : '';
      tags = mergeUniqueTags(tags, rawRuneTags ?? clipboardRuneTags);
    }
    if (queuedTags) {
      tags = mergeUniqueTags(tags, queuedTags);
    }
    if (queued?.template) return [normalizePoe2MinionLife(tags + queued.template, 'export')];
    // Protect already-resolved inline `{tags:...}` lines against Catalyst double-scaling even if `modLines` is omitted.
    if (!queued?.catalogRoll && catalystTags && !/\{unscalable\}/i.test(tags) && !ROLL_RANGE.test(raw)) {
      const rawTagsMatch = tags.match(/\{tags:([^}]*)\}/i);
      const inlineTags = rawTagsMatch?.[1]
        ? rawTagsMatch[1].toLowerCase().split(',').map((s) => s.trim()).filter(Boolean)
        : [];
      if (/\{prefix\}/i.test(tags)) inlineTags.push('prefix');
      if (/\{suffix\}/i.test(tags)) inlineTags.push('suffix');
      if (inlineTags.some((tag) => catalystTags.includes(tag))) {
        tags = mergeUniqueTags(tags, '{unscalable}');
      }
    }
    // PoB rebuilds Bonded rune modifiers from Rune headers instead of parsing
    // the display prefix as an unconditional modifier.
    if (game === 'poe2' && safeRunes.length > 0 && /^(?:\{[^}]+\})*Bonded:/i.test(raw) && !/\{rune\}/i.test(tags)) tags += '{rune}';
    const body = raw.replace(/\{[^}]+\}/g, '').replace(UNSCALABLE_VALUE_SUFFIX, '');
    const normalized = game === 'poe2'
      ? normalizePoe2MinionLife(normalizeStatLineToPoe2En(tags + body, { item: true }), 'export')
      : normalizeStatLineToEn(raw, game).split(/\r?\n/).map(line => tags + line).join('\n');
    return normalized.split(/\r?\n/).filter(Boolean);
  });
  const canonicalImplicits = canonicalMods(rawImplicits);
  const canonicalExplicits = canonicalMods(rawExplicits);
  // Preserve the selectable rows, including the empty Greater Affinity option.
  // Flattening to the current mods makes subsequent variant changes ineffective.
  const rawLines = game === 'poe2' && item.variant ? item.rawText?.split(/\r?\n/).map(line => line.trim()) ?? [] : [];
  const variantLabels = rawLines.filter(line => /^Variant: /i.test(line));
  const hasAffinityGroups = variantLabels.includes('Variant: No Greater Affinity') && item.variantAlts?.length === 2;
  const variantRows = rawLines.filter(line => /^\{variant:\d+\}Has \d+ Augment Sockets?$/i.test(line));
  if (hasAffinityGroups) {
    // Legacy codes list the same ordered names but lack group tags on their mods.
    variantLabels.forEach((label, index) => {
      const affinity = label.slice('Variant: '.length);
      const group = affinity.startsWith('Lesser ') ? 1 : affinity.startsWith('Moderate ') ? 2 : 3;
      const grant = affinity === 'No Greater Affinity' ? '' : 'Grants ' + affinity;
      variantRows.push('{variant:' + (index + 1) + '}{group:' + group + '}' + grant);
    });
  }
  const variantMods = new Set(variantRows.map(line => line.replace(/\{[^}]+\}/g, '')));
  const lines: string[] = [];
  lines.push(`Rarity: ${safeRarity}`);
  const preservePoe2MagicName =
    game === 'poe2' &&
    safeRarity === 'MAGIC' &&
    safeName !== safeBaseName &&
    /^[\x20-\x7E]+$/.test(safeName) &&
    Boolean(canonicalBase) &&
    safeName.includes(canonicalBase);
  const isSingleLineTitle = safeRarity === 'NORMAL' || safeRarity === 'MAGIC';
  const useBaseTitle = isSingleLineTitle && (game === 'poe2'
    ? !preservePoe2MagicName
    : /[\u3400-\u9fff]/.test(canonicalName) && !/[\u3400-\u9fff]/.test(canonicalBase));
  lines.push(
    useBaseTitle ? canonicalBase : preservePoe2MagicName ? canonicalName.replace(resolvedBase, canonicalBase) : canonicalName,
  );
  if (!isSingleLineTitle && canonicalBase) {
    lines.push(canonicalBase);
  }
  if (game === 'poe2') {
    if (header?.id) lines.push('Base Type Id: ' + header.id);
    if (item.league) lines.push('League: ' + item.league);
    if (variantRows.length) lines.push(...variantLabels);
    if (item.variant && (hasAffinityGroups || /^Selected Variant Group:/im.test(item.rawText ?? ''))) {
      [item.variant, ...(item.variantAlts ?? [])].forEach((id, index) =>
        lines.push('Selected Variant Group: ' + (index + 1) + '=' + id));
    } else if (variantRows.length && !item.variantAlts?.length) {
      lines.push('Selected Variant: ' + item.variant);
    } else if (item.variantAlts?.length) {
      lines.push('Selected Variant: ' + (item.selectedVariant ?? item.variant ?? 1));
      item.variantAlts.forEach((v, i) => {
        const suffix = ['', ' Two', ' Three', ' Four', ' Five'][i] ?? '';
        lines.push('Has Alt Variant' + suffix + ': true', 'Selected Alt Variant' + suffix + ': ' + v);
      });
    }
  }
  const selectedVersion =
    item.variant === undefined && item.selectedVariant === undefined
      ? item.rawText?.match(/^\s*Selected Version\s*[:：]\s*(\d+)\s*$/im)?.[1]
      : undefined;
  if (selectedVersion) {
    lines.push(`Selected Version: ${selectedVersion}`);
  }
  if (item.quality > 0) {
    lines.push(`Quality: ${item.quality}`);
  }
  if (item.catalyst) {
    lines.push(`Catalyst: ${game === 'poe2' ? canonicalizePoe2Catalyst(item.catalyst) : item.catalyst}`);
    // An omitted quality defaults to 20 on import, even when the user set it to zero.
    const quality = item.catalystQuality;
    if (quality !== undefined && quality >= 0) {
      lines.push(`CatalystQuality: ${quality}`);
    }
  }
  if (game === 'poe2') {
    const rawTokens = item.sockets
      ? item.sockets
          .split(/[\s-]+/)
          .map((t) => t.trim())
          .filter(Boolean)
      : [];
    const existingJ = rawTokens.filter((t) => /^j$/i.test(t)).length;
    const existingS = rawTokens.filter((t) => !/^j$/i.test(t)).length;
    const converted = convertsPoe2AugmentSockets(item);
    const targetJ = Math.max(
      converted ? 1 : 0,
      existingJ,
      item.jewelSocketCount && item.jewelSocketCount > 0 ? Math.trunc(item.jewelSocketCount) : 0,
    );
    const targetS = converted ? 0 : existingS || (safeRunes.length || targetJ ? Math.max(item.socketCount ?? 0, safeRunes.length) : 0);
    if (targetS > 0 || targetJ > 0) {
      const mergedTokens =
        existingS > 0 && !converted
          ? [...rawTokens, ...Array<string>(Math.max(0, targetJ - existingJ)).fill('J')]
          : [...Array<string>(targetS).fill('S'), ...Array<string>(targetJ).fill('J')];
      lines.push(`Sockets: ${mergedTokens.join(' ')}`);
    }
  } else if (item.sockets) {
    lines.push(`Sockets: ${item.sockets}`);
  }
  if (safeRunes.length > 0) {
    for (const rune of safeRunes) {
      lines.push(`Rune: ${game === 'poe2' ? resolvePoe2RuneNameToEn(rune) : rune}`);
    }
  }
  if (game === 'poe2' && item.charmSlots !== undefined && item.charmSlots > 0) {
    lines.push(`Charm Slots: ${item.charmSlots}`);
  }
  if (item.levelReq) {
    lines.push(`LevelReq: ${item.levelReq}`);
  }
  if (item.itemLevel) {
    lines.push(`ItemLevel: ${item.itemLevel}`);
  }
  // Emit PoB1/PoB2 jewel `Limited to:` and `Radius:` headers so share-code XML round-trips
  // preserve unique jewel equip limits and radius connectivity in WebPoB and Desktop PoB.
  const allItemLines = [...rawImplicits, ...rawExplicits, ...canonicalImplicits, ...canonicalExplicits];
  const explicitLimit =
    allItemLines.find((line) => /^(?:Limited to|仅限|僅限)\s*[:：]\s*\d+/i.test(line.trim())) ??
    item.rawText?.split(/\r?\n/).find((line) => /^(?:Limited to|仅限|僅限)\s*[:：]\s*\d+/i.test(line.trim()));
  if (
    explicitLimit &&
    !canonicalExplicits.some((line) => /^(?:Limited to|仅限|僅限)\s*[:：]\s*\d+/i.test(line.trim()))
  ) {
    lines.push(
      explicitLimit
        .trim()
        .replace(/^(?:Limited to|仅限|僅限)\s*[:：]\s*/i, 'Limited to: '),
    );
  }
  const explicitRadius = allItemLines.find(line => /^Radius\s*:/i.test(line)) ?? item.rawText?.split(/\r?\n/).find(line => /^Radius\s*:/i.test(line));
  if (explicitRadius) {
    lines.push(explicitRadius);
  } else if (/^(?:From Nothing|无根之源|無根之源|从无到有|從無到有|无中生有|無中生有)$/i.test(safeName)) {
    lines.push('Radius: Small');
  } else if (/^Controlled Metamorphosis$/i.test(safeName) || allItemLines.some((l) => /Only affects Passives in .* Ring/i.test(l))) {
    lines.push('Radius: Variable');
  } else if (/^Undying Hate$/i.test(safeName)) {
    lines.push('Radius: Very Large');
  } else if (/^Heroic Tragedy$/i.test(safeName)) {
    lines.push(game === 'poe2' ? 'Radius: Very Large' : 'Radius: Large');
  } else if (/^(?:Lethal Pride|Brutal Restraint|Glorious Vanity|Militant Faith|Elegant Hubris)$/i.test(safeName)) {
    lines.push('Radius: Large');
  } else if (/^(?:Against the Darkness|抗衡黑暗)$/i.test(safeName)) {
    lines.push('Radius: Small');
  } else if (/^Time-Lost /i.test(safeBaseName) || allItemLines.some((l) => /Passive Skills in Radius/i.test(l))) {
    const mUp = allItemLines.map((l) => l.match(/^(?:\{[^}]+\})*Upgrades radius to (Medium|Large|Very Large)$/i)).find(Boolean);
    lines.push(`Radius: ${mUp ? mUp[1] : 'Small'}`);
  }
  // Only emit precomputed armour/weapon header lines when `localStatsPrecomputed !== false`.
  // Crafted items and items whose local runes were edited mark `localStatsPrecomputed = false`
  // so WebPoB and Desktop PoB1/PoB2 recompute local stats from base + Quality + local affixes/runes
  // instead of treating stale/uncomputed base numbers as final precomputed panels.
  if (item.localStatsPrecomputed !== false) {
    if (item.armourStats?.armour) {
      lines.push(`Armour: ${item.armourStats.armour}`);
    }
    if (item.armourStats?.evasion) {
      lines.push(`Evasion: ${item.armourStats.evasion}`);
    }
    if (item.armourStats?.energyShield) {
      lines.push(`Energy Shield: ${item.armourStats.energyShield}`);
    }
    if (item.armourStats?.ward) {
      lines.push(`Ward: ${item.armourStats.ward}`);
    }
    if (item.armourStats?.blockChance) {
      lines.push(`Chance to Block: ${item.armourStats.blockChance}%`);
    }
    if (item.weaponStats) {
      lines.push(`Physical Damage: ${item.weaponStats.physicalMin}-${item.weaponStats.physicalMax}`);
      if (item.weaponStats.elementalDamage) {
        for (const dt of ['Fire', 'Cold', 'Lightning', 'Chaos'] as const) {
          const range = item.weaponStats.elementalDamage[dt];
          if (range && (range[0] > 0 || range[1] > 0)) {
            lines.push(`${dt} Damage: ${range[0]}-${range[1]}`);
          }
        }
      }
      lines.push(`Critical Strike Chance: ${item.weaponStats.critChance}%`);
      lines.push(`Attacks per Second: ${item.weaponStats.attacksPerSecond}`);
      if (item.weaponStats.reloadTime !== undefined) {
        lines.push(`Reload Time: ${item.weaponStats.reloadTime}`);
      }
    }
  }
  // PoE 2 Sceptres carry total Spirit as a `Spirit: <N>` header property rather than an implicit line
  // so Desktop PoB 2 / LuaJIT does not double-add the Sceptre's inherent +100 base Spirit.
  let exportImplicits = canonicalImplicits;
  if (/\bSceptre\b/i.test(canonicalBase) || /权杖/.test(item.baseNameZh ?? '')) {
    const spiritImpIdx = canonicalImplicits.findIndex((imp) => /^\+\d+ to Spirit$/i.test(imp.trim()));
    if (spiritImpIdx >= 0) {
      const mSp = canonicalImplicits[spiritImpIdx]!.trim().match(/^\+(\d+) to Spirit$/i);
      if (mSp) {
        lines.push(`Spirit: ${mSp[1]}`);
        exportImplicits = canonicalImplicits.filter((_, idx) => idx !== spiritImpIdx);
        if (game === 'poe2') {
          // The API supplies total Spirit and may omit the local roll. Desktop
          // PoB recalculates Spirit from the native 100 base, ignoring the total.
          const localLines = [...exportImplicits, ...canonicalExplicits].map(line => line.replace(/\{[^}]+\}/g, ''));
          const flat = localLines.reduce((sum, line) => sum + Number(line.match(/^\+(\d+) to Spirit$/i)?.[1] ?? 0), 0);
          const increased = localLines.reduce((sum, line) => {
            const match = line.match(/^(\d+(?:\.\d+)?)% (increased|reduced) Spirit$/i);
            return sum + (match ? Number(match[1]) * (match[2]!.toLowerCase() === 'reduced' ? -1 : 1) : 0);
          }, 0);
          const target = Number(mSp[1]);
          if (Math.round((100 + flat) * (1 + increased / 100)) !== target) {
            const delta = (target / (100 + flat) - 1) * 100 - increased;
            canonicalExplicits.push(`${Number(Math.abs(delta).toFixed(6))}% ${delta < 0 ? 'reduced' : 'increased'} Spirit`);
          }
        }
      }
    } else if (item.spiritBase !== undefined && item.spiritBase > 0) {
      lines.push(`Spirit: ${item.spiritBase}`);
    }
  }
  lines.push(`Implicits: ${exportImplicits.length}`);
  for (const imp of exportImplicits) {
    lines.push(imp);
  }
  for (const exp of canonicalExplicits) {
    if (!variantMods.has(exp)) lines.push(exp);
  }
  lines.push(...variantRows);
  if (game === 'poe1') {
    const infHeaderByKey: Record<string, string> = {
      shaper: 'Shaper Item',
      elder: 'Elder Item',
      crusader: 'Crusader Item',
      hunter: 'Hunter Item',
      redeemer: 'Redeemer Item',
      warlord: 'Warlord Item',
    };
    const specialHeaders = [
      'Shaper Item',
      'Elder Item',
      'Crusader Item',
      'Hunter Item',
      'Redeemer Item',
      'Warlord Item',
      'Searing Exarch Item',
      'Eater of Worlds Item',
      'Synthesised Item',
      'Fractured Item',
    ];
    const activeHeaders = new Set<string>();
    for (const inf of item.influences ?? []) {
      const h = infHeaderByKey[inf.toLowerCase()];
      if (h) activeHeaders.add(h);
    }
    if (item.synthesised) activeHeaders.add('Synthesised Item');
    if (item.fractured) activeHeaders.add('Fractured Item');
    if (
      item.searingExarch ||
      item.modLines?.some((ml) => ml.eldritch === 'exarch') ||
      canonicalImplicits.some((l) => /\{exarch\}/i.test(l)) ||
      (item.rawText && POE1_EXARCH_HEADER_RE.test(item.rawText))
    ) {
      activeHeaders.add('Searing Exarch Item');
    }
    if (
      item.eaterOfWorlds ||
      item.modLines?.some((ml) => ml.eldritch === 'eater') ||
      canonicalImplicits.some((l) => /\{eater\}/i.test(l)) ||
      (item.rawText && POE1_EATER_HEADER_RE.test(item.rawText))
    ) {
      activeHeaders.add('Eater of Worlds Item');
    }
    if (item.rawText) {
      for (const header of specialHeaders) {
        if (new RegExp(`^\\s*${header}\\s*$`, 'im').test(item.rawText)) {
          activeHeaders.add(header);
        }
      }
    }
    for (const header of specialHeaders) {
      if (activeHeaders.has(header)) lines.push(header);
    }
  } else if (item.fractured) {
    lines.push('Fractured Item');
  }
  if (item.mirrored) {
    lines.push('Mirrored');
  }
  if (item.sanctified) {
    lines.push('Sanctified');
  }
  if (item.doubleCorrupted) {
    lines.push('Twice Corrupted');
  } else if (item.corrupted) {
    lines.push('Corrupted');
  }
  return lines.join('\n');
}

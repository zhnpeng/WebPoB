import type { GameId, ItemRarity } from '@webpob/core';
import { toSimplifiedZh } from './traditional.js';

export const CLIENT_RARITY_ALIASES = {
  normal: 'NORMAL', magic: 'MAGIC', rare: 'RARE', unique: 'UNIQUE',
  relic: 'UNIQUE', foil: 'UNIQUE', 'foil unique': 'UNIQUE', 'unique (foil)': 'UNIQUE', 'unique (relic)': 'UNIQUE',
  普通: 'NORMAL', 魔法: 'MAGIC', 稀有: 'RARE',
  传奇: 'UNIQUE', 傳奇: 'UNIQUE', 传奇暗金: 'UNIQUE', 傳奇暗金: 'UNIQUE', 暗金: 'UNIQUE', 古物: 'UNIQUE', 圣物: 'UNIQUE', 聖物: 'UNIQUE',
  '传奇 (古物)': 'UNIQUE', '傳奇 (古物)': 'UNIQUE',
  '传奇 (圣物)': 'UNIQUE', '傳奇 (聖物)': 'UNIQUE',
} as const satisfies Record<string, ItemRarity>;

// Desktop PoB writes these suffixes, while older share codes also use digits.
export const CLIENT_ALT_VARIANT_SUFFIXES = ['', ' Two', ' Three', ' Four', ' Five'] as const;

function altVariantLabels(label: string): string[] {
  return [label, ...CLIENT_ALT_VARIANT_SUFFIXES.slice(1).flatMap((suffix, i) =>
    [label + suffix, label + ' ' + (i + 2), label + suffix.trim(), label + (i + 2)])];
}

/** Labels from the English, Mainland Chinese and Taiwan clients, plus Desktop PoB fields. */
export const CLIENT_HEADER_KEY_ALIASES = {
  itemClass: ['Item Class', '物品类别', '物品類別', '物品种类', '物品種類', '物品类型', '物品類型'],
  rarity: ['Rarity', '稀有度', '稀缺度'],
  quality: ['Quality', '品质', '品質'],
  sockets: ['Sockets', '插槽'],
  rune: ['Rune', '符文'],
  catalyst: ['Catalyst', '催化剂', '催化劑'],
  catalystQuality: ['CatalystQuality', 'Catalyst Quality', '催化剂品质', '催化劑品質'],
  charmSlots: ['Charm Slots', '咒符栏', '咒符栏位', '咒符欄', '咒符欄位', '护符栏', '护符栏位', '護符欄', '護符欄位'],
  itemLevel: ['Item Level', 'ItemLevel', '物品等级', '物品等級'],
  levelReq: ['LevelReq', 'Level', '等级', '等級', '需求等级', '需求等級'],
  requires: ['Requires', 'Requirements', '需求'],
  implicits: ['Implicits', 'Implicit'],
  armour: ['Armour', '护甲', '護甲', '护甲值', '護甲值'],
  evasion: ['Evasion', 'Evasion Rating', '闪避', '閃避', '闪避值', '閃避值'],
  energyShield: ['Energy Shield', '能量护盾', '能量護盾'],
  ward: ['Runic Ward', 'Ward', '符文结界', '符文結界', '符文保护', '符文保護', '结界', '結界'],
  blockChance: ['Chance to Block', 'Block Chance', 'Block', '格挡几率', '格挡机率', '格擋機率', '格挡率', '格擋率'],
  deflection: ['Deflection', 'Deflection Rating', '偏转', '偏轉', '偏转值', '偏轉值', '偏转率', '偏轉率', '偏斜', '偏斜值', '偏斜率'],
  spirit: ['Spirit', '精魂'],
  physicalDamage: ['Physical Damage', '物理伤害', '物理傷害'],
  fireDamage: ['Fire Damage', '火焰伤害', '火焰傷害'],
  coldDamage: ['Cold Damage', '冰霜伤害', '冰霜傷害', '冰冷伤害', '冰冷傷害'],
  lightningDamage: ['Lightning Damage', '闪电伤害', '閃電傷害'],
  chaosDamage: ['Chaos Damage', '混沌伤害', '混沌傷害'],
  elementalDamage: ['Elemental Damage', '元素伤害', '元素傷害'],
  critChance: [
    'Critical Strike Chance', 'Critical Hit Chance',
    ...['', '攻击', '攻擊', '击中', '擊中'].flatMap(prefix =>
      ['暴击率', '暴擊率', '暴击几率', '暴击机率', '暴擊機率'].map(suffix => prefix + suffix)),
  ],
  attacksPerSecond: ['Attacks per Second', '每秒攻击次数', '每秒攻擊次數', '攻击速度', '攻擊速度'],
  weaponRange: ['Weapon Range', '攻击范围', '攻擊範圍', '武器范围', '武器範圍'],
  reloadTime: ['Reload Time', '装填时间', '裝填時間'],
  baseTypeId: ['Base Type Id'],
  uniqueId: ['Unique ID'],
  league: ['League'],
  variant: ['Variant'],
  version: ['Version'],
  baseVariant: ['Base Variant'],
  selectedVariant: ['Selected Variant'],
  selectedVersion: ['Selected Version'],
  selectedBaseVariant: ['Selected Base Variant'],
  selectedVariantGroup: ['Selected Variant Group'],
  selectedAltVariant: altVariantLabels('Selected Alt Variant'),
  hasAltVariant: altVariantLabels('Has Alt Variant'),
  hasVariants: ['Has Variants'],
  selectedVariants: ['Selected Variants'],
  allowDuplicateVariants: ['Allow Duplicate Variants'],
  prefix: ['Prefix', 'Prefixes', '前缀', '前綴'],
  suffix: ['Suffix', 'Suffixes', '后缀', '後綴'],
  crafted: ['Crafted', '工艺', '工藝'],
  radius: ['Radius', '范围', '範圍', '半径', '半徑', '影响范围', '影響範圍'],
  limitedTo: ['Limited to', '仅限', '僅限'],
  talismanTier: ['Talisman Tier', '魔符阶级', '魔符階級'],
  clusterJewel: ['Cluster Jewel', 'Cluster Jewel Skill', 'Cluster Jewel Node Count', '星团珠宝', '星團珠寶'],
  note: ['Note', '备注', '備註'],
  source: ['Source'],
  upgrade: ['Upgrade'],
  unreleased: ['Unreleased'],
  modRange: ['ModRange'],
  basePercentile: ['ArmourBasePercentile', 'EvasionBasePercentile', 'EnergyShieldBasePercentile', 'WardBasePercentile'],
  attributeReq: ['Str', 'Dex', 'Int', 'Strength', 'Dexterity', 'Intelligence', '力量', '敏捷', '智慧'],
  classReq: ['Class', '职业', '職業'],
  memoryStrands: ['Memory Strands', '记忆丝线', '記憶絲線'],
  graftblood: ['Graftblood'],
  intangibility: ['Intangibility'],
} as const;

export type ClientItemHeaderKey = keyof typeof CLIENT_HEADER_KEY_ALIASES;

export const CLIENT_STATE_AND_INFLUENCE_LINES = {
  corrupted: ['Corrupted', '已腐化', '已污染', '已汙染'],
  doubleCorrupted: [
    'Twice Corrupted',
    ...['双重', '雙重', '双倍', '雙倍'].flatMap(prefix => ['腐化', '污染', '汙染'].map(suffix => prefix + suffix)),
  ],
  mirrored: ['Mirrored', '已复制', '已複製'],
  unidentified: ['Unidentified', '未鉴定', '未鑑定', '未鑒定'],
  split: ['Split', '已分裂'],
  sanctified: ['Sanctified', '已圣化', '已聖化'],
  fracturedItem: ['Fractured Item', '分裂物品', '破溃物品', '破潰物品'],
  synthesised: ['Synthesised Item', 'Synthesized Item', '追忆物品', '追憶物品'],
  searingExarch: ['Searing Exarch Item', '炙阳物品', '炙陽物品', '炽阳物品', '熾陽物品', '焚界者物品', '焚界物品', '炙灼主教物品'],
  eaterOfWorlds: ['Eater of Worlds Item', '灭界物品', '滅界物品', '吞噬天地物品', '灭世物品', '滅世物品', '吞噬者物品'],
  shaper: ['Shaper Item', '塑界者物品', '塑界之物'],
  elder: ['Elder Item', '裂界者物品', '裂界之物', '尊师物品', '尊師物品'],
  crusader: ['Crusader Item', '圣战者物品', '聖戰者物品', '圣战物品', '聖戰物品', '圣战军王物品', '聖戰軍王物品'],
  hunter: ['Hunter Item', '狩猎者物品', '狩獵者物品', '狩猎物品', '狩獵物品'],
  redeemer: ['Redeemer Item', '救赎者物品', '救贖者物品', '救赎物品', '救贖物品'],
  warlord: ['Warlord Item', '督军物品', '督軍物品', '总督军物品', '總督軍物品'],
  desecratedAffix: ['Desecrated Prefix', 'Desecrated Suffix', '渎灵前缀', '渎灵后缀', '瀆靈前綴', '瀆靈後綴', '亵渎前缀', '亵渎后缀', '褻瀆前綴', '褻瀆後綴'],
  foulbornUnique: ['Foulborn Unique', '秽生暗金', '秽生传奇', '穢生傳奇'],
  foilUnique: ['Foil Unique', '烫金传奇', '燙金傳奇'],
  historic: ['Historic', '历史', '歷史', '历史物品', '歷史物品'],
} as const;

export type ClientItemState = keyof typeof CLIENT_STATE_AND_INFLUENCE_LINES;

export const CLIENT_EPHEMERAL_FLASK_LINES = {
  recovery: {
    en: /^Recovers\s+.+\s+over\s+.+\s+Seconds?(?:\s*[（(][^）)]*[）)])?$/i,
    'zh-CN': /^在\s*.+\s*秒内\s*回复/,
    'zh-TW': /^在\s*.+\s*秒內\s*回[復覆]/,
  },
  chargeCost: {
    en: /^Consumes\s+\d+.*\s+of\s+\d+.*\s+Charges?\s+on\s+use(?:\s*[（(][^）)]*[）)])?$/i,
    'zh-CN': /^(?:使用时|每次使用)\s*消耗\s*\d+.*充能/,
    'zh-TW': /^(?:使用時|每次使用)\s*消耗\s*\d+.*充能/,
  },
  currentCharges: {
    en: /^Currently\s+has\s+\d+.*\s+Charges?(?:\s*[（(][^）)]*[）)])?$/i,
    'zh-CN': /^(?:当前|目前)\s*拥有\s*\d+.*充能/,
    'zh-TW': /^(?:當前|目前)\s*擁有\s*\d+.*充能/,
  },
  duration: {
    en: /^Lasts\s+\d+(?:\.\d+)?(?:\s*\([^)]*\))?\s+Seconds?(?:\s*[（(][^）)]*[）)])?$/i,
    'zh-CN': /^持续\s*\d+(?:\.\d+)?(?:\s*[（(][^）)]*[）)])?\s*秒(?:\s*[（(][^）)]*[）)])?$/,
    'zh-TW': /^持續\s*\d+(?:\.\d+)?(?:\s*[（(][^）)]*[）)])?\s*秒(?:\s*[（(][^）)]*[）)])?$/,
  },
} as const;

function aliasKey(alias: string): string {
  return alias.trim().toLowerCase().replace(/\s+/g, ' ');
}

function lookupAlias<Key extends string>(lookup: ReadonlyMap<string, Key>, label: string): Key | undefined {
  return lookup.get(label) ?? (/[\u3400-\u9fff]/.test(label) ? lookup.get(toSimplifiedZh(label)) : undefined);
}

function aliasLookup<Key extends string>(table: Record<Key, readonly string[]>): Map<string, Key> {
  const lookup = new Map<string, Key>();
  for (const key in table) {
    for (const alias of table[key]) {
      lookup.set(aliasKey(alias), key);
      lookup.set(aliasKey(toSimplifiedZh(alias)), key);
    }
  }
  return lookup;
}

const rarityLookup = new Map(Object.entries(CLIENT_RARITY_ALIASES));

export function parseClientRarity(value: string): ItemRarity | undefined {
  const key = aliasKey(value).replace(/\s*[（(]\s*/g, ' (').replace(/\s*[）)]/g, ')');
  const simplified = toSimplifiedZh(key);
  return rarityLookup.get(key) ?? rarityLookup.get(simplified) ??
    rarityLookup.get(simplified.replace(/ \((?:foil|relic|古物|圣物)\)$/, ''));
}

const headerLookup = aliasLookup(CLIENT_HEADER_KEY_ALIASES);
const stateLookup = aliasLookup(CLIENT_STATE_AND_INFLUENCE_LINES);
const flaskPatterns = Object.values(CLIENT_EPHEMERAL_FLASK_LINES).flatMap(row => Object.values(row));
const keyValuePattern = /^([^:：\r\n]+)[:：][ \t]*(.*)$/;
const separatorPattern = /^-{4,}$/;
const xmlModRangePattern = /^<ModRange\b/i;
const bareRequirementsPattern = /^Requires\s+(?:Level\b|(?:\d+\s+)?(?:Str|Dex|Int|Strength|Dexterity|Intelligence)\b)/i;

export function matchClientKeyValueHeader(line: string): { key: ClientItemHeaderKey; rawKey: string; value: string } | undefined {
  const match = keyValuePattern.exec(line.trim());
  if (!match) return undefined;
  const rawKey = match[1]!.trim();
  const value = match[2]!.trim();
  const label = aliasKey(rawKey).replace(/^稀\s*([有缺])\s*度$/, '稀$1度');
  const key = lookupAlias(headerLookup, label);
  if (key) return { key, rawKey, value };
  const qualified = /^(.+?)\s*[（(][^)）]+[)）]$/.exec(label)?.[1];
  if (qualified && lookupAlias(headerLookup, qualified) === 'quality') return { key: 'catalystQuality', rawKey, value };
  return undefined;
}

export function matchClientStateOrInfluenceLine(line: string): ClientItemState | undefined {
  const label = aliasKey(line);
  const key = lookupAlias(stateLookup, label);
  if (key) return key;
  const qualified = /^(.+?)\s*[（(][^)）]*[)）]$/.exec(label)?.[1];
  return qualified && lookupAlias(stateLookup, qualified) === 'foilUnique' ? 'foilUnique' : undefined;
}

export function isClientEphemeralFlaskLine(line: string): boolean {
  const trimmed = line.trim();
  if (flaskPatterns.some(pattern => pattern.test(trimmed))) return true;
  if (!/[\u3400-\u9fff]/.test(trimmed)) return false;
  const simplified = toSimplifiedZh(trimmed);
  return simplified !== trimmed && flaskPatterns.some(pattern => pattern.test(simplified));
}

export function isClientBareRequirementsLine(line: string): boolean {
  return bareRequirementsPattern.test(line.trim());
}

export function isClientModRangeLine(line: string): boolean {
  return xmlModRangePattern.test(line.trim());
}

export function isClientItemHeaderOrMetaLine(line: string): boolean {
  const trimmed = line.trim();
  return !trimmed || separatorPattern.test(trimmed) || Boolean(matchClientKeyValueHeader(trimmed)) ||
    Boolean(matchClientStateOrInfluenceLine(trimmed)) || isClientModRangeLine(trimmed) ||
    isClientBareRequirementsLine(trimmed) || isClientEphemeralFlaskLine(trimmed);
}

export function isStructuredClientItemHeader(line: string): boolean {
  const key = matchClientKeyValueHeader(line)?.key;
  return key === 'itemClass' || key === 'rarity' || key === 'implicits' || separatorPattern.test(line.trim());
}

/** The zero-based Desktop PoB selection slot after matching a Selected/Has Alt Variant header. */
export function clientAltVariantSlot(rawKey: string): number {
  const label = rawKey.match(/(Two|Three|Four|Five|[2-5])$/i)?.[1];
  if (!label) return 0;
  return /^\d$/.test(label) ? Number(label) - 1 : CLIENT_ALT_VARIANT_SUFFIXES.findIndex(s => aliasKey(s) === aliasKey(label));
}

export const MOD_PROVENANCE_TAG_TABLE = {
  enchant: { token: '{enchant}', aliases: ['附魔'] },
  desecrated: { token: '{desecrated}', aliases: ['亵渎', '褻瀆', '亵瀆', '褻渎', '渎灵', '瀆靈', '深渊', '深淵'] },
  crafted: { token: '{crafted}', aliases: ['工艺', '工藝'] },
  fractured: { token: '{fractured}', aliases: ['分裂', '破溃', '破潰', '已锁定', '已鎖定', '锁定', '鎖定'] },
  mutated: { token: '{mutated}', aliases: ['变异', '變異', '变異', '變异'] },
  bloodforged: { token: '{bloodforged}', aliases: ['血锻', '血鍛', '血铸', '血鑄'] },
  veiled: { token: '{veiled}', aliases: ['unveiled', '加密', '隐匿', '隱匿'] },
  implicit: { token: '{implicit}', aliases: ['基底', '固有', '固定'] },
  rune: {
    token: '{rune}',
    aliases: ['scourge', 'augment', '符文', '镶嵌物', '鑲嵌物'],
    poe2ClipboardAliases: ['增幅'],
  },
} as const;

type ModProvenanceKind = keyof typeof MOD_PROVENANCE_TAG_TABLE;
type ForgeMarkSide = 'P' | 'S';
type EldritchSource = 'exarch' | 'eater';

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const provenanceLookup = new Map<string, ModProvenanceKind>();
for (const kind of Object.keys(MOD_PROVENANCE_TAG_TABLE) as ModProvenanceKind[]) {
  const row = MOD_PROVENANCE_TAG_TABLE[kind];
  const aliases = 'poe2ClipboardAliases' in row ? [...row.aliases, ...row.poe2ClipboardAliases] : row.aliases;
  for (const alias of [kind, ...aliases]) {
    provenanceLookup.set(alias, kind);
    provenanceLookup.set(toSimplifiedZh(alias), kind);
  }
}
const provenanceAliases = [...provenanceLookup.keys()].map(escapeRegExp).join('|');
const supportNameSuffix = '(?!辅助|輔助)';
export function canonicalItemModSource(token: string): ModProvenanceKind | undefined {
  return provenanceLookup.get(aliasKey(token));
}

// Keep the codec's original four leading capture groups for existing consumers.
export const ITEM_MOD_SOURCE_TAG_RE = new RegExp(
  `\\{(?<inline>${provenanceAliases})\\}|` +
  `[ \\t]*[（(][ \\t]*(?<parenthetical>${provenanceAliases})[ \\t]*[）)]${supportNameSuffix}|` +
  /\{(?:forgemark:(?<markId>[^}\s]+)|forgemarkside:(?<markSide>[PS])|(?<eldritch>exarch|eater)|eldritch_tier:(?<tier>[1-6])|eldritch_mod:(?<eldritchId>[^}\s]+))\}/.source,
  'gi',
);

/** Inspect tags before resolving numeric rolls. Other PoB annotations are kept in strippedLine. */
export function inspectModProvenanceTags(line: string, game?: GameId) {
  const kinds = new Set<ModProvenanceKind>();
  const canonical = new Set<string>();
  let forgemarkId: string | undefined;
  let forgemarkSide: ForgeMarkSide | undefined;
  let eldritch: EldritchSource | undefined;
  let eldritchTier: number | undefined;
  let eldritchModId: string | undefined;
  const strippedLine = line.replace(ITEM_MOD_SOURCE_TAG_RE, (...args) => {
    const { inline, parenthetical, markId, markSide, eldritch: source, tier, eldritchId } = args.at(-1) as Record<string, string | undefined>;
    const kind = canonicalItemModSource(inline ?? parenthetical ?? '');
    // The Mainland PoE 1 client uses this suffix for an augmented property.
    if (game === 'poe1' && kind === 'rune' && parenthetical &&
        MOD_PROVENANCE_TAG_TABLE.rune.poe2ClipboardAliases.some(alias => alias === parenthetical)) {
      return '';
    }
    if (kind) {
      kinds.add(kind);
      canonical.add(MOD_PROVENANCE_TAG_TABLE[kind].token);
    } else if (markId) {
      forgemarkId ??= markId;
      canonical.add(`{forgemark:${markId}}`);
    } else if (markSide) {
      const side = markSide.toUpperCase() as ForgeMarkSide;
      forgemarkSide ??= side;
      canonical.add(`{forgemarkside:${side}}`);
    } else if (source) {
      const normalized = source.toLowerCase() as EldritchSource;
      if (normalized === 'exarch' || !eldritch) eldritch = normalized;
      canonical.add(`{${normalized}}`);
    } else if (tier) {
      eldritchTier ??= Number(tier);
      canonical.add(`{eldritch_tier:${tier}}`);
    } else if (eldritchId) {
      eldritchModId ??= eldritchId;
      canonical.add(`{eldritch_mod:${eldritchId}}`);
    }
    return '';
  }).trim();
  const isRune = kinds.has('rune');
  return {
    hasNonRuneSourceTag: canonical.size > Number(isRune),
    isRune,
    isEnchant: kinds.has('enchant'),
    isImplicit: kinds.has('implicit'),
    isCrafted: kinds.has('crafted'),
    isFractured: kinds.has('fractured'),
    isDesecrated: kinds.has('desecrated'),
    isMutated: kinds.has('mutated'),
    isBloodforged: kinds.has('bloodforged'),
    isVeiled: kinds.has('veiled'),
    forgemarkId,
    forgemarkSide,
    eldritch,
    eldritchTier,
    eldritchModId,
    canonicalSourceTagString: [...canonical].join(''),
    strippedLine,
  };
}

type AdvancedModFlag = ModProvenanceKind | 'prefix' | 'suffix';
export type ClientAdvancedModHeader = Partial<Record<AdvancedModFlag, boolean>> & { modTags?: string[] };

function chineseModifierLabels(...kinds: string[]): string[] {
  return kinds.flatMap(kind => ['词缀', '詞綴', '词条', '詞條'].map(suffix => kind + suffix));
}

export const CLIENT_ADVANCED_MOD_HEADER_ALIASES = {
  prefix: ['Prefix', ...chineseModifierLabels('前缀', '前綴')],
  suffix: ['Suffix', ...chineseModifierLabels('后缀', '後綴')],
  implicit: ['Implicit', ...chineseModifierLabels('基底', '固有', '固定')],
  enchant: ['Enchant', ...chineseModifierLabels('附魔')],
  crafted: ['Crafted', ...chineseModifierLabels('工艺', '工藝')],
  fractured: ['Fractured', ...chineseModifierLabels('分裂', '破溃', '破潰', '锁定', '鎖定')],
  desecrated: ['Desecrated', ...chineseModifierLabels('亵渎', '褻瀆', '渎灵', '瀆靈', '深渊', '深淵')],
  mutated: [
    'Vaal Unique', 'Mutated',
    ...chineseModifierLabels('瓦尔传奇', '瓦爾傳奇', '瓦尔暗金', '瓦爾暗金', '培育', '栽培', '变异', '變異'),
  ],
  bloodforged: ['Bloodforged', ...chineseModifierLabels('血锻', '血鍛', '血铸', '血鑄')],
  veiled: ['Veiled', 'Unveiled', ...chineseModifierLabels('加密', '隐匿', '隱匿')],
  rune: ['Rune', 'Runic', ...chineseModifierLabels('符文', '增幅', '镶嵌物', '鑲嵌物')],
  unclassified: ['Unique', 'Explicit', 'Corrupted', 'Vaal', 'Master',
    ...chineseModifierLabels('传奇', '傳奇', '暗金', '显性', '顯性', '腐化', '污染')],
} as const satisfies Record<AdvancedModFlag | 'unclassified', readonly string[]>;

const advancedHeaderLookup = aliasLookup(CLIENT_ADVANCED_MOD_HEADER_ALIASES);
const advancedLabelPattern = [...advancedHeaderLookup.keys()].sort((a, b) => b.length - a.length)
  .map(label => escapeRegExp(label).replaceAll(' ', '\\s+')
    .replace(/(词缀|詞綴|词条|詞條)$/, '\\s*$1') + (/[a-z]$/i.test(label) ? '\\b' : ''))
  .join('|');
const enhancementPattern = /\bEnhancement\b/i;
const advancedFlagPattern = new RegExp(`^(?:${advancedLabelPattern})`, 'i');

/** Retained for consumers of the codec's previously exported expression. */
export const ADVANCED_MOD_HEADER_LINE = new RegExp(
  `^\\{\\s*(?:${advancedLabelPattern}|[^}]*${enhancementPattern.source})[^}]*\\}$`,
  'i',
);

export function isClientAdvancedModHeaderLine(line: string): boolean {
  const trimmed = line.trim();
  return ADVANCED_MOD_HEADER_LINE.test(trimmed) ||
    (trimmed.startsWith('{') && /[\u3400-\u9fff]/.test(trimmed) && ADVANCED_MOD_HEADER_LINE.test(toSimplifiedZh(trimmed)));
}

export function parseClientAdvancedModHeader(line: string): ClientAdvancedModHeader | undefined {
  const trimmed = line.trim();
  if (!isClientAdvancedModHeaderLine(trimmed)) return undefined;
  const normalized = ADVANCED_MOD_HEADER_LINE.test(trimmed) ? trimmed : toSimplifiedZh(trimmed);

  const [head = '', tagsCandidate] = normalized.slice(1, -1).trim().split(/\s+[—–-]\s+/);
  const meta: ClientAdvancedModHeader = {};
  if (enhancementPattern.test(head)) meta.enchant = true;
  // Flag names precede the affix name and tier. Those can contain words like "Crafted".
  let flagSource = head;
  for (let match = advancedFlagPattern.exec(flagSource); match; match = advancedFlagPattern.exec(flagSource)) {
    const flag = advancedHeaderLookup.get(aliasKey(match[0]).replace(/\s+(?=词缀|詞綴|词条|詞條)/g, ''));
    if (flag && flag !== 'unclassified') meta[flag] = true;
    flagSource = flagSource.slice(match[0].length).trimStart();
  }
  if (tagsCandidate && !/^\d+%\s*(?:increased|reduced)/i.test(tagsCandidate.trim())) {
    const tags = tagsCandidate.split(/[,，、]/).map(tag => aliasKey(tag).replaceAll(' ', '_')).filter(Boolean);
    if (tags.length) meta.modTags = tags;
  }
  return meta;
}

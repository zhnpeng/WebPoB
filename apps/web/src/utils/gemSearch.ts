import type { GameId, GemDefinition, Locale } from '@webpob/core';
import { localizeText, toSimplifiedZh } from '@webpob/i18n';
import type { GemClassFilterId, GemClassFilterOption } from './gemClassContract';

export type { GemClassFilterId, GemClassFilterOption } from './gemClassContract';

export type GemCategoryFilter = 'all' | 'active' | 'support';

export interface GemSearchResult {
  items: GemDefinition[];
  totalMatched: number;
  totalActive: number;
  totalSupport: number;
  /** Per-class matching counts (after text query + category filter), keyed by `'all'` and canonical class IDs. */
  classCounts: Record<string, number>;
  /** Total gems matching the query + category across `'all'` classes (useful when an active classFilter yields 0 results). */
  totalAcrossClasses: number;
}

type LocalizedLabel = readonly [string, string, string];
interface ClassDefinition {
  id: string;
  name: LocalizedLabel;
  archetype: LocalizedLabel;
  colors: GemClassFilterOption['colors'];
  aliases: string;
}

const CLASS_DEFINITIONS: Record<GameId, ClassDefinition[]> = {
  poe2: [
    { id: 'Sorceress', name: ['魔巫', 'Sorceress', '魔巫'], archetype: ['元素', 'Elemental', '元素'], colors: ['blue'], aliases: '风暴编织者 風暴編織者 时空术士 時空術士 stormweaver chronomancer 塑时术师 瓦拉煞的门徒 时空法师 瓦拉什塔门徒' },
    { id: 'Witch', name: ['女巫', 'Witch', '女巫'], archetype: ['秘术', 'Occult', '秘術'], colors: ['blue'], aliases: '狱术师 獄術師 血法师 血法師 巫妖 infernalist bloodmage lich 驱炎使 命源法师 深渊巫妖 炼狱师' },
    { id: 'Druid', name: ['德鲁伊', 'Druid', '德魯伊'], archetype: ['原始', 'Primal', '原始'], colors: ['red', 'blue'], aliases: '萨满 薩滿 变形 變形 护符 護符 shaman shapeshift talisman 神谕者' },
    { id: 'Warrior', name: ['战士', 'Warrior', '戰士'], archetype: ['重锤', 'Mace', '重錘'], colors: ['red'], aliases: '泰坦 战争使者 戰爭使者 古铁匠 古鐵匠 单手锤 單手錘 双手锤 雙手錘 盾牌 titan warbringer smithofkitava shield 奇塔弗匠师 奇塔弗铁匠' },
    { id: 'Duelist', name: ['决斗者', 'Duelist', '決鬥者'], archetype: ['剑术', 'Sword', '劍術'], colors: ['red', 'green'], aliases: '剑 劍 单手剑 單手劍 双手剑 雙手劍 骑士 騎士 角斗士 鬥士 武器大师 武器大師 盾牌 sword gladiator paladin masteratarms warband' },
    { id: 'Monk', name: ['行者', 'Monk', '武僧'], archetype: ['细杖', 'Quarterstaff', '細杖'], colors: ['green', 'blue'], aliases: '祈求者 夏乌拉 夏烏拉 节杖 節杖 掌法 空手 invoker chayula unarmed 武圣 夏乌拉追随者 武僧 武术家 夏乌拉侍僧' },
    { id: 'Shadow', name: ['暗影', 'Shadow', '暗影'], archetype: ['匕首/陷阱', 'Dagger & Trap', '匕首/陷阱'], colors: ['green', 'blue'], aliases: '刺客 匕首 陷阱 诡计 詭計 欺诈师 詐欺師 破坏者 破壞者 毒素 毒药 毒藥 assassin trickster saboteur dagger trap 潜行者 暗影刺客 潜入者' },
    { id: 'Ranger', name: ['游侠', 'Ranger', '遊俠'], archetype: ['弓箭', 'Bow', '弓箭'], colors: ['green'], aliases: '锐眼 銳眼 追猎者 追獵者 deadeye pathfinder' },
    { id: 'Mercenary', name: ['佣兵', 'Mercenary', '傭兵'], archetype: ['十字弓', 'Crossbow', '十字弓'], colors: ['red', 'green'], aliases: '猎巫人 獵巫人 古灵使徒 古靈使徒 战术家 戰術家 弩 榴弹 榴彈 弹药 彈藥 战旗 戰旗 witchhunter gemling tactician grenade ammunition banner 古灵使徒斗士 宝石军团' },
    { id: 'Huntress', name: ['女猎手', 'Huntress', '女獵手'], archetype: ['长矛', 'Spear', '長矛'], colors: ['green'], aliases: '亚马逊 亞馬遜 仪祭师 儀祭師 枪矛 槍矛 amazon ritualist 灵魂行者 仪式师' },
  ],
  poe1: [
    { id: 'Marauder', name: ['野蛮人', 'Marauder', '野蠻人'], archetype: ['力', 'Str', '力'], colors: ['red'], aliases: '暴徒 酋长 酋長 勇士 berserker chieftain juggernaut' },
    { id: 'Duelist', name: ['决斗者', 'Duelist', '決鬥者'], archetype: ['力敏', 'Str/Dex', '力敏'], colors: ['red', 'green'], aliases: '处刑者 處刑者 卫士 衛士 冠军 冠軍 slayer gladiator champion' },
    { id: 'Ranger', name: ['游侠', 'Ranger', '遊俠'], archetype: ['敏', 'Dex', '敏'], colors: ['green'], aliases: '锐眼 銳眼 侠客 俠客 追猎者 追獵者 守林人 deadeye raider warden pathfinder' },
    { id: 'Shadow', name: ['暗影', 'Shadow', '暗影'], archetype: ['敏智', 'Dex/Int', '敏智'], colors: ['green', 'blue'], aliases: '暗影刺客 刺客 欺诈师 欺詐師 破坏者 破壞者 assassin trickster saboteur' },
    { id: 'Witch', name: ['女巫', 'Witch', '女巫'], archetype: ['智', 'Int', '智'], colors: ['blue'], aliases: '死灵师 死靈師 元素使 秘术家 秘術家 necromancer elementalist occultist' },
    { id: 'Templar', name: ['圣堂', 'Templar', '聖堂'], archetype: ['力智', 'Str/Int', '力智'], colors: ['red', 'blue'], aliases: '圣堂武僧 聖堂武僧 判官 圣宗 聖宗 守护者 守護者 inquisitor hierophant guardian' },
    { id: 'Scion', name: ['贵族', 'Scion', '貴族'], archetype: ['全系', 'All', '全系'], colors: ['white'], aliases: '升华使徒 昇華使徒 升華使徒 ascendant' },
  ],
};

function localized(label: LocalizedLabel, locale: Locale): string {
  return label[locale === 'en' ? 1 : locale === 'zh-TW' ? 2 : 0];
}

const CLASS_ALIASES = Object.fromEntries(
  Object.entries(CLASS_DEFINITIONS).map(([game, definitions]) => {
    const aliases = new Map<string, string[]>();
    for (const definition of definitions) {
      for (const alias of [definition.id, ...definition.name,
        ...(game === 'poe2' ? definition.archetype : []), ...definition.aliases.split(' ')]) {
        const key = toSimplifiedZh(alias.toLowerCase());
        const classes = aliases.get(key) ?? [];
        const id = definition.id.toLowerCase();
        if (!classes.includes(id)) classes.push(id);
        aliases.set(key, classes);
      }
    }
    return [game, aliases];
  }),
) as Record<GameId, Map<string, string[]>>;

export function getGemClassFilterOptions(game: GameId, locale: Locale): GemClassFilterOption[] {
  return [
    { id: 'all', label: localized(['全部流派', 'All Classes', '全部流派'], locale), shortLabel: localized(['全部', 'All', '全部'], locale), colors: ['white'] },
    ...CLASS_DEFINITIONS[game].map(({ id, name, archetype, colors }) => {
      const shortLabel = localized(name, locale);
      const archetypeLabel = localized(archetype, locale);
      return { id, shortLabel, archetypeLabel, colors, label: `${shortLabel}${locale === 'en' ? ' · ' : '·'}${archetypeLabel}` };
    }),
  ];
}

function hasAffirmativeTalismanRequirement(weaponReq: string): boolean {
  return /(?:^|[\s,])talisman\b/i.test(weaponReq);
}

/** Mirrors sync-data/enrichGemArchetypes for curated gems without hydrated class metadata. */
function resolveEffectiveGemClasses(gem: GemDefinition, game: GameId = gem.game): string[] {
  if (gem.gemClasses !== undefined) return gem.gemClasses;
  let [str, dex, int] = gem.attrWeights ?? [0, 0, 0];
  const tags = new Set(gem.tags.map((tag) => tag.toLowerCase()));
  const ordered = (ids: string[]) => CLASS_DEFINITIONS[game].map(({ id }) => id).filter((id) => ids.includes(id));
  const all = () => CLASS_DEFINITIONS[game].map(({ id }) => id);
  if (game === 'poe1') {
    if (str === 0 && dex === 0 && int === 0) {
      if (tags.has('strength') || gem.color === 'red') str = 100;
      if (tags.has('dexterity') || gem.color === 'green') dex = 100;
      if (tags.has('intelligence') || gem.color === 'blue') int = 100;
    }
    if (str === 0 && dex === 0 && int === 0) return gem.category === 'support' ? all() : ['Scion'];
    if (str > 0 && dex > 0 && int > 0) return all();
    const classes = ['Scion'];
    if (str >= 60) classes.push('Marauder');
    if ((str > 0 && dex > 0) || str >= 75 || dex >= 75) classes.push('Duelist');
    if (dex >= 60) classes.push('Ranger');
    if ((dex > 0 && int > 0) || dex >= 75 || int >= 75) classes.push('Shadow');
    if (int >= 60) classes.push('Witch');
    if ((str > 0 && int > 0) || str >= 75 || int >= 75) classes.push('Templar');
    return ordered(classes);
  }

  const hasAttr = str > 0 || dex > 0 || int > 0;
  const cuttable = (gem.uncutTier ?? 0) > 0;
  const weapon = (gem.weaponRequirements ?? '').toLowerCase();
  const type = (gem.gemType ?? '').toLowerCase();
  const name = gem.name.en.trim();
  const id = gem.id.toLowerCase();
  if (id.includes('concoction') || /\bConcoction$/i.test(name)) return ['Ranger'];
  if (/^Archon of Chayula$|^Into the Breach$/i.test(name) || id.includes('chayula')) return ['Monk'];
  if (/^Ancestral Spirits$/i.test(name)) return ['Warrior'];
  if (/^Apocalypse$/i.test(name)) return ['Druid'];

  const newWeaponFamily = weapon.includes('sword') || weapon.includes('dagger') || weapon.includes('trap') || tags.has('sword') || tags.has('trap');
  if (cuttable || hasAttr || gem.category === 'support' || gem.color !== 'white' || newWeaponFamily) {
    const weapons: string[] = [];
    if (hasAffirmativeTalismanRequirement(weapon) || type === 'shapeshift' || tags.has('talisman') || tags.has('shapeshift')) weapons.push('Druid');
    if (weapon.includes('mace') || weapon.includes('shield')) weapons.push('Warrior');
    if (weapon.includes('quarterstaff') || (weapon === 'unarmed' && (cuttable || hasAttr)) || tags.has('quarterstaff')) weapons.push('Monk');
    if (/\bbow\b/.test(weapon) || tags.has('bow')) weapons.push('Ranger');
    if (weapon.includes('crossbow') || type === 'banner' || tags.has('crossbow') || tags.has('ammunition') || tags.has('grenade')) weapons.push('Mercenary');
    if (weapon.includes('spear') || tags.has('spear')) weapons.push('Huntress');
    if (weapon.includes('sword') || tags.has('sword')) weapons.push('Duelist');
    if (weapon.includes('dagger') || weapon.includes('trap') || tags.has('trap')) weapons.push('Shadow');
    if (weapons.length > 0) return ordered(weapons);
  }

  if (gem.category === 'support') {
    const classes: string[] = [];
    if (str > 0 || tags.has('strength') || (!hasAttr && gem.color === 'red')) classes.push('Warrior', 'Mercenary', 'Druid', 'Duelist');
    if (dex > 0 || tags.has('dexterity') || (!hasAttr && gem.color === 'green')) classes.push('Ranger', 'Huntress', 'Mercenary', 'Monk', 'Duelist', 'Shadow');
    if (int > 0 || tags.has('intelligence') || (!hasAttr && gem.color === 'blue')) classes.push('Sorceress', 'Witch', 'Monk', 'Druid', 'Shadow');
    return classes.length ? ordered(classes) : all();
  }
  if (!cuttable && !hasAttr && gem.color === 'white') return [];
  if (/^Firestorm$/i.test(name)) return ['Sorceress'];
  if ((str > 0 && dex === 0 && int === 0) || type === 'warcry') return ['Warrior'];
  if (str > 0 && dex > 0 && int === 0) return ['Duelist', 'Mercenary'];
  if (str === 0 && dex > 0 && int > 0) return ['Monk', 'Shadow'];
  if (str > 0 && dex === 0 && int > 0) {
    if (str > int) return ['Warrior', 'Druid'];
    return int > str ? ['Sorceress', 'Witch'] : ['Druid'];
  }
  if (str === 0 && dex > 0 && int === 0) {
    if (/^Bloodhound's Mark$/i.test(name) || (tags.has('companion') && !/^Rhoa Mount$/i.test(name))) return ['Huntress'];
    if (/^(?:Sniper's Mark|Voltaic Mark|Rhoa Mount|Alchemist's Boon)$/i.test(name)) return ['Ranger'];
    return ['Ranger', 'Huntress'];
  }
  const elemental = tags.has('fire') || tags.has('cold') || tags.has('lightning');
  if (str === 0 && dex === 0 && int > 0) {
    if (type === 'minion' || tags.has('minion') || tags.has('chaos') || (tags.has('physical') && !elemental) || /^(?:Temporal Chains|Enfeeble|Blasphemy|Vulnerability)$/i.test(name)) return ['Witch'];
    return elemental ? ['Sorceress'] : ['Sorceress', 'Witch'];
  }
  if (gem.color === 'red') return ['Warrior'];
  if (gem.color === 'green') return tags.has('spear') || tags.has('melee') ? ['Huntress'] : ['Ranger', 'Huntress'];
  if (gem.color === 'blue') {
    if (tags.has('minion') || tags.has('chaos')) return ['Witch'];
    return elemental ? ['Sorceress'] : ['Sorceress', 'Witch'];
  }
  return [];
}

export function gemMatchesClassFilter(
  gem: GemDefinition,
  classFilter: GemClassFilterId,
  game?: GameId,
): boolean {
  if (!classFilter || classFilter.toLowerCase() === 'all') return true;
  return resolveEffectiveGemClasses(gem, game).some((id) => id.toLowerCase() === classFilter.toLowerCase());
}

export function resolveGemArchetypeBadge(gem: GemDefinition, locale: Locale): string | null {
  if (gem.game !== 'poe2') return null;
  const tier = (gem.uncutTier ?? 0) > 0 ? `T${gem.uncutTier}` : null;
  if (gem.category === 'support') return tier;
  const classes = resolveEffectiveGemClasses(gem);
  if (!tier && classes.length === 0) return null;
  const weapon = (gem.weaponRequirements ?? '').toLowerCase();
  const tags = new Set(gem.tags.map((tag) => tag.toLowerCase()));
  const schools: Array<[boolean, LocalizedLabel]> = [
    [weapon.includes('sword') || tags.has('sword'), ['剑术', 'Sword', '劍術']],
    [weapon.includes('dagger') || tags.has('dagger'), ['匕首', 'Dagger', '匕首']],
    [weapon.includes('trap') || tags.has('trap'), ['陷阱', 'Trap', '陷阱']],
    [weapon.includes('quarterstaff') || tags.has('quarterstaff'), ['细杖', 'Quarterstaff', '細杖']],
    [weapon.includes('spear') || tags.has('spear'), ['长矛', 'Spear', '長矛']],
    [weapon.includes('crossbow') || tags.has('crossbow'), ['十字弓', 'Crossbow', '十字弓']],
    [/\bbow\b/.test(weapon) || tags.has('bow'), ['弓箭', 'Bow', '弓箭']],
    [weapon.includes('mace'), ['重锤', 'Mace', '重錘']],
    [weapon.includes('shield'), ['盾牌', 'Shield', '盾牌']],
    [classes.length === 1 && classes[0] === 'Duelist', ['剑术', 'Sword', '劍術']],
    [classes.length === 1 && classes[0] === 'Shadow', ['匕首/陷阱', 'Dagger & Trap', '匕首/陷阱']],
    [classes.length === 1 && classes[0] === 'Witch', ['秘术', 'Occult', '秘術']],
    [classes.length === 1 && classes[0] === 'Sorceress', ['元素', 'Elemental', '元素']],
    [hasAffirmativeTalismanRequirement(weapon) || tags.has('talisman') || ((tags.has('shapeshift') || gem.gemType?.toLowerCase() === 'shapeshift') && (classes.length === 0 || classes.includes('Druid'))) || (classes.length === 1 && classes[0] === 'Druid'), ['原始', 'Primal', '原始']],
  ];
  const school = schools.find(([matches]) => matches)?.[1];
  return [tier, school ? localized(school, locale) : null].filter(Boolean).join(' · ') || null;
}

const ZH_TAG_ALIASES: Record<string, string[]> = {
  '剑': ['sword'],
  '单手剑': ['sword'],
  '双手剑': ['sword'],
  '匕首': ['dagger'],
  '法术': ['spell'],
  '攻击': ['attack'],
  '投射物': ['projectile'],
  '火焰': ['fire'],
  '冰霜': ['cold'],
  '闪电': ['lightning'],
  '混沌': ['chaos'],
  '物理': ['physical'],
  '元素': ['elemental', 'fire', 'cold', 'lightning'],
  '召唤': ['minion'],
  '图腾': ['totem'],
  '光环': ['aura'],
  '诅咒': ['curse', 'hex', 'mark'],
  '近战': ['melee'],
  '弓': ['bow'],
  '弓箭': ['bow'],
  '十字弓': ['crossbow'],
  '弩': ['crossbow'],
  '榴弹': ['grenade'],
  '弹药': ['ammunition'],
  '细杖': ['quarterstaff'],
  '节杖': ['quarterstaff'],
  '长矛': ['spear'],
  '枪矛': ['spear'],
  '重锤': ['mace'],
  '锤': ['mace'],
  '护符': ['talisman'],
  '变形': ['shapeshift'],
  '战旗': ['banner'],
  '印记': ['mark'],
  '盾牌': ['shield'],
  '法杖': ['wand'],
  '范围': ['aoe', 'area'],
  '持续': ['duration', 'dot'],
  '触发': ['trigger', 'meta'],
  '位移': ['movement', 'travel'],
  '战吼': ['warcry'],
  '暴击': ['critical'],
  '陷阱': ['trap'],
  '地雷': ['mine'],
  '捷': ['herald'],
  '精魂': ['spirit', 'persistent'],
  '灵体': ['minion', 'spectre'],
  '幽魂': ['minion', 'spectre'],
  '伙伴': ['companion', 'minion'],
  '盟友': ['companion', 'minion'],
  '野兽': ['companion', 'minion'],
};

const GEM_SEARCH_SYNONYMS: Record<string, string[]> = {
  poe2_summonspectre: ['bind spectre', '绑定灵体', '束缚幽魂'],
  poe2_summonbeast: ['companion', 'beast companion', 'tame beast', '野兽伙伴', '驯服伙伴'],
  poe2_tamebeast: ['companion', 'beast companion', '野兽伙伴'],
  poe1_raisespectre: ['spectre', '灵体', '幽魂'],
};

function expandToken(token: string) {
  const simplified = toSimplifiedZh(token);
  const aliases = ZH_TAG_ALIASES[token] ?? ZH_TAG_ALIASES[simplified];
  const base = simplified !== token ? [token, simplified] : [token];
  return { simplified, candidates: aliases ? [...base, ...aliases] : base };
}

interface LocalizedGemSearch {
  label: string;
  primary: string;
  secondaries: string[];
}

interface GemSearchMetadata {
  en: string;
  zh: string;
  zhTw?: string;
  names: string[];
  tagsLower: string[];
  localized: Partial<Record<Locale, LocalizedGemSearch>>;
  classes: Partial<Record<GameId, string[]>>;
}

const gemSearchCache = new WeakMap<GemDefinition, GemSearchMetadata>();

function getGemSearchMetadata(gem: GemDefinition): GemSearchMetadata {
  const cached = gemSearchCache.get(gem);
  // Locale overlays populate zhTw in place; also check en/zh without reading tags getters on cache hits.
  if (
    cached &&
    cached.en === gem.name.en &&
    cached.zh === gem.name.zh &&
    cached.zhTw === gem.name.zhTw
  ) {
    return cached;
  }
  const metadata: GemSearchMetadata = {
    en: gem.name.en,
    zh: gem.name.zh,
    zhTw: gem.name.zhTw,
    names: [
      gem.name.en.toLowerCase(),
      toSimplifiedZh(gem.name.zh.toLowerCase()),
      toSimplifiedZh((gem.name.zhTw ?? '').toLowerCase()),
      ...(GEM_SEARCH_SYNONYMS[gem.id] ?? []).map((s) => s.toLowerCase()),
    ],
    tagsLower: [...gem.tags, gem.weaponRequirements ?? '', gem.gemType ?? ''].map((tag) => tag.toLowerCase()),
    localized: {},
    classes: {},
  };
  gemSearchCache.set(gem, metadata);
  return metadata;
}

function localizeGemSearch(gem: GemDefinition, locale: Locale, names: string[]): LocalizedGemSearch {
  const label = localizeText(gem.name, locale);
  const primary = toSimplifiedZh(label.toLowerCase());
  return { label, primary, secondaries: names.filter((s) => s && s !== primary) };
}

function scoreGemMatch(
  gem: GemDefinition,
  rawQuery: string,
  tokens: ReturnType<typeof expandToken>[],
  { primary, secondaries }: LocalizedGemSearch,
  tagsLower: string[],
  preferActive: boolean,
  game: GameId,
  classes: string[],
): number | null {
  if (tokens.length === 0) {
    // Unfiltered default order: optionally prioritize active skills first, then alphabetical/primary
    const catScore = preferActive ? (gem.category === 'active' ? 0 : 100) : gem.category === 'active' ? 0 : 10;
    return catScore;
  }

  // Every token must match name (ZH-CN / ZH-TW / EN) or tag (including Chinese tag alias)
  let tokenScore = 0;
  for (const { simplified, candidates } of tokens) {
    const classIds = CLASS_ALIASES[game].get(simplified);
    let bestTok = classIds?.some(classId => classes.includes(classId)) ? 30 : Infinity;
    for (const c of candidates) {
      if (primary === c) bestTok = Math.min(bestTok, 0);
      else if (secondaries.some((s) => s === c)) bestTok = Math.min(bestTok, 2);
      else if (primary.startsWith(c)) bestTok = Math.min(bestTok, 5);
      else if (secondaries.some((s) => s.startsWith(c))) bestTok = Math.min(bestTok, 8);
      else if (primary.includes(c)) bestTok = Math.min(bestTok, 15);
      else if (secondaries.some((s) => s.includes(c))) bestTok = Math.min(bestTok, 20);
      else if (tagsLower.some((t) => t === c)) bestTok = Math.min(bestTok, 30);
      else if (tagsLower.some((t) => t.includes(c))) bestTok = Math.min(bestTok, 40);
    }
    if (bestTok === Infinity) return null;
    tokenScore += bestTok;
  }

  // Bonus for matching the full query string directly
  if (primary === rawQuery || secondaries.some((s) => s === rawQuery)) tokenScore -= 50;
  else if (primary.startsWith(rawQuery) || secondaries.some((s) => s.startsWith(rawQuery))) tokenScore -= 20;
  else if (primary.includes(rawQuery) || secondaries.some((s) => s.includes(rawQuery))) tokenScore -= 8;

  // Mild tie-breaker favoring active skills when the group has no active gem yet
  if (preferActive && gem.category === 'active') tokenScore -= 3;
  return tokenScore;
}

const COMPOUND_QUERY_PHRASES: ReadonlyArray< readonly [RegExp, string] > = [
  [/\bwitch\s+hunter\b/gi, 'witchhunter'],
  [/\bblood\s+mage\b/gi, 'bloodmage'],
  [/\bstorm\s+weaver\b/gi, 'stormweaver'],
  [/\bgemling\s+legionnaire\b/gi, 'gemling'],
  [/\bacolyte\s+of\s+chayula\b/gi, 'chayula'],
  [/\bsmith\s+of\s+kitava\b/gi, 'smithofkitava'],
  [/\bquarter\s+staff\b/gi, 'quarterstaff'],
  [/奇塔弗[铁鐵]匠|奇塔弗之匠/g, '古铁匠'],
  [/夏[乌烏]拉僧[侣侶]|夏[乌烏]拉之手/g, '夏乌拉'],
  [/古[灵靈][军軍][团團]/g, '古灵使徒'],
];

function normalizeCompoundSearchPhrases(query: string): string {
  let out = query;
  for (const [pattern, replacement] of COMPOUND_QUERY_PHRASES) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function searchGemsCatalog(
  gems: GemDefinition[],
  query: string,
  options: {
    category?: GemCategoryFilter;
    classFilter?: GemClassFilterId;
    game?: GameId;
    locale?: Locale;
    limit?: number;
    preferActive?: boolean;
  } = {},
): GemSearchResult {
  const {
    category = 'all',
    classFilter = 'all',
    game,
    locale = 'zh-CN',
    limit = 80,
    preferActive = false,
  } = options;
  const rawQuery = query.trim().toLowerCase();
  const normalizedForTokens = normalizeCompoundSearchPhrases(rawQuery);
  const tokens = normalizedForTokens ? normalizedForTokens.split(/\s+/).filter(Boolean).map(expandToken) : [];
  const simplifiedQuery = toSimplifiedZh(rawQuery);
  const classKey = classFilter.toLowerCase();
  const filterByClass = !!classKey && classKey !== 'all';

  const matched: Array<{ gem: GemDefinition; score: number; label: string }> = [];
  let totalActive = 0;
  let totalSupport = 0;
  let totalAcrossClasses = 0;
  const activeGame = game ?? gems[0]?.game ?? 'poe1';
  const classKeys = CLASS_DEFINITIONS[activeGame].map(({ id }) => ({ id, key: id.toLowerCase() }));
  const classCounts: Record<string, number> = { all: 0 };
  for (const { id } of classKeys) classCounts[id] = 0;

  for (const gem of gems) {
    const gemGame = game ?? gem.game;
    const metadata = getGemSearchMetadata(gem);
    const classes = metadata.classes[gemGame] ??= resolveEffectiveGemClasses(gem, gemGame).map(id => id.toLowerCase());
    const names = metadata.localized[locale] ??= localizeGemSearch(gem, locale, metadata.names);
    let score = scoreGemMatch(gem, simplifiedQuery, tokens, names, metadata.tagsLower, preferActive, gemGame, classes);
    if (score === null) continue;
    if (tokens.length === 0 && filterByClass && gemGame === 'poe2' && (gem.uncutTier ?? 0) > 0) score -= 1;
    const catMatches = category === 'all' || gem.category === category;
    if (catMatches) {
      totalAcrossClasses++;
      classCounts.all = (classCounts.all ?? 0) + 1;
      for (const { id, key } of classKeys) {
        if (classes.includes(key)) classCounts[id] = (classCounts[id] ?? 0) + 1;
      }
    }
    if (filterByClass && !classes.includes(classKey)) continue;
    if (gem.category === 'active') totalActive++;
    else totalSupport++;
    if (catMatches) {
      matched.push({ gem, score, label: names.label });
    }
  }

  matched.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    return a.label.localeCompare(b.label, locale);
  });

  return {
    items: matched.slice(0, limit).map((m) => m.gem),
    totalMatched: matched.length,
    totalActive,
    totalSupport,
    classCounts,
    totalAcrossClasses,
  };
}

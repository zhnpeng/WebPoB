import { isShieldItemType, type EquipmentSlotId, type Locale } from '@webpob/core';
import type { SavedCraftPlanRecord } from '../../storage/craftStorage';
import type {
  CompactEssenceEntry,
  CraftBoneDef,
  CraftCatalystDef,
  CraftCurrencyDef,
  CraftFluxDef,
  CraftMarkDef,
  ModWeightConfidence,
  CompactItemModEntry,
  CraftOmenDef,
} from '@webpob/data';
import {
  evaluateModSpawnTag, getCraftMetaForGame, lookupBaseNameZh, lookupBaseNameZhTw, lookupPoe2LegacyRuneName,
  modBelongsToPool, POE2_RUNE_ZH_CN_NAMES,
} from '@webpob/data';
import {
  CRAFT_RUNE_CATALOG,
  computePoolProbabilities, createRouteBase, instantiateRolledMod, normalizeCraftSockets,
  resolvePrimaryModPool, solveCraftingRoutes, type CraftRouteGoal, type SolvedCraftRoute,
  buildPoolReport,
  getActiveItemTags,
  getMaterialPriceEx,
  DEFAULT_CRAFT_PRICES,
  type CraftPriceTable,
  resolveEssenceConcreteMod,
  type PoolQueryOptions,
  getCatalystMaxQuality,
  getEligibleMarkTargets,
  listAvailableGoalGroups,
  type AvailableGoalGroupOption,
  validateCraftAction,
  stripPoe2Markup,
  type CraftDataContext,
  type CraftedAffixInstance,
  type CraftingItemState,
} from '@webpob/craft';
import { getSlotLabel, t, toTraditionalZh, uiText } from '@webpob/i18n';
import { anointReagents } from '../anointPlanner';

export type InspectableMaterialRef =
  | { kind: 'currency'; id: string }
  | { kind: 'omen'; id: string }
  | { kind: 'essence'; id: string; previewText?: string }
  | { kind: 'bone'; id: string }
  | { kind: 'catalyst'; id: string }
  | { kind: 'flux'; id: string }
  | { kind: 'mark'; id: string; targetUid?: string };

export interface MaterialInspectorDetail {
  ref: InspectableMaterialRef;
  name: string;
  categoryLabel: string;
  triggerOrTierBadge: string;
  description: string;
  proTip?: string;
  synergyText?: string;
  whittlingTargets?: string[];
  disabledReason?: string;
  isValidAction: boolean;
  isActiveOmen?: boolean;
}

export function formatRarityLabel(rarity: CraftingItemState['rarity'], locale: Locale): string {
  switch (rarity) {
    case 'UNIQUE':
      return uiText(locale, '传奇', 'Unique', '傳奇');
    case 'NORMAL':
      return uiText(locale, '普通（白装）', 'Normal', '普通（白裝）');
    case 'MAGIC':
      return uiText(locale, '魔法（蓝装）', 'Magic', '魔法（藍裝）');
    case 'RARE':
      return uiText(locale, '稀有（黄装）', 'Rare', '稀有（黃裝）');
  }
}

const ITEM_CLASS_LABELS: Record<string, [zh: string, en: string, zhTw: string]> = {
  Wand: ['法杖', 'Wand', '法杖'],
  Sceptre: ['短杖', 'Sceptre', '權杖'],
  Staff: ['长杖', 'Staff', '長杖'],
  Warstaff: ['细杖', 'Quarterstaff', '細杖'],
  Quarterstaff: ['细杖', 'Quarterstaff', '細杖'],
  Trap: ['陷阱', 'Trap', '陷阱'],
  Bow: ['弓', 'Bow', '弓'],
  Crossbow: ['战弩', 'Crossbow', '十字弓'],
  Spear: ['长锋', 'Spear', '長鋒'],
  'One Hand Mace': ['单手锤', 'One Hand Mace', '單手錘'],
  'Two Hand Mace': ['双手锤', 'Two Hand Mace', '雙手錘'],
  'One Hand Sword': ['单手剑', 'One Hand Sword', '單手劍'],
  'Two Hand Sword': ['双手剑', 'Two Hand Sword', '雙手劍'],
  'One Hand Axe': ['单手斧', 'One Hand Axe', '單手斧'],
  'Two Hand Axe': ['双手斧', 'Two Hand Axe', '雙手斧'],
  Dagger: ['匕首', 'Dagger', '匕首'],
  Claw: ['爪', 'Claw', '爪'],
  Flail: ['链锤', 'Flail', '鏈錘'],
  Talisman: ['魔符武器', 'Talisman', '魔符武器'],
  Helmet: ['头盔', 'Helmet', '頭盔'],
  'Body Armour': ['胸甲', 'Body Armour', '胸甲'],
  Gloves: ['手套', 'Gloves', '手套'],
  Boots: ['鞋子', 'Boots', '鞋子'],
  Shield: ['盾牌', 'Shield', '盾牌'],
  Targe: ['圆盾', 'Targe', '圓盾'],
  'Crest Shield': ['纹章盾', 'Crest Shield', '紋章盾'],
  'Tower Shield': ['塔盾', 'Tower Shield', '塔盾'],
  Buckler: ['轻盾', 'Buckler', '輕盾'],
  Focus: ['法器', 'Focus', '法器'],
  Quiver: ['箭袋', 'Quiver', '箭袋'],
  "Prospero's Coin": ['普洛斯彼罗的硬币', "Prospero's Coin", '普洛斯彼羅的硬幣'],
  Ring: ['戒指', 'Ring', '戒指'],
  Amulet: ['项链', 'Amulet', '項鍊'],
  Belt: ['腰带', 'Belt', '腰帶'],
  Jewel: ['珠宝', 'Jewel', '珠寶'],
  Flask: ['药剂', 'Flask', '藥劑'],
  'Life Flask': ['生命药剂', 'Life Flask', '生命藥劑'],
  'Mana Flask': ['魔力药剂', 'Mana Flask', '魔力藥劑'],
  Charm: ['咒符', 'Charm', '護符'],
  Limb: ['肢体', 'Limb', '肢體'],
  'Transcendent Limb': ['超凡义肢', 'Transcendent Limb', '超凡義肢'],
};

export function formatItemClassLabel(itemClass: string, locale: Locale): string {
  const hit = ITEM_CLASS_LABELS[itemClass];
  if (!hit) return getSlotLabel(locale, itemClass);
  return uiText(locale, hit[0], hit[1], hit[2]);
}

export function formatEssenceTierLabel(tier: CompactEssenceEntry['tier'], locale: Locale): string {
  switch (tier) {
    case 'lesser':
      return uiText(locale, '次级 · 蓝升黄', 'Lesser · Magic→Rare', '次級 · 藍升黃');
    case 'normal':
      return uiText(locale, '普通 · 蓝升黄', 'Normal · Magic→Rare', '普通 · 藍升黃');
    case 'greater':
      return uiText(locale, '高阶 · 蓝升黄', 'Greater · Magic→Rare', '高階 · 藍升黃');
    case 'perfect':
      return uiText(locale, '完美 · 黄装置换', 'Perfect · Rare Swap', '完美 · 黃裝置換');
    case 'corrupted':
      return uiText(locale, '腐化 · 黄装置换', 'Corrupted · Rare Swap', '腐化 · 黃裝置換');
    default:
      return tier ?? '';
  }
}

export function formatBoneTargetLabel(targetGroup: CraftBoneDef['targetGroup'], locale: Locale): string {
  switch (targetGroup) {
    case 'weapon':
      return uiText(locale, '武器 / 箭袋', 'Weapon / Quiver', '武器 / 箭袋');
    case 'armour':
      return uiText(locale, '护甲 / 盾 / 法器', 'Armour / Offhand', '護甲 / 盾 / 法器');
    case 'accessory':
      return uiText(locale, '戒指 / 项链 / 腰带', 'Ring / Amulet / Belt', '戒指 / 項鍊 / 腰帶');
    case 'jewel':
      return uiText(locale, '珠宝专属', 'Jewel', '珠寶專屬');
  }
}

export function formatResistTypeLabel(targetResist: CraftFluxDef['targetResist'], locale: Locale): string {
  switch (targetResist) {
    case 'fire':
      return uiText(locale, '转为火焰抗性', '→ Fire Resist', '轉為火焰抗性');
    case 'cold':
      return uiText(locale, '转为冰霜抗性', '→ Cold Resist', '轉為冰冷抗性');
    case 'lightning':
      return uiText(locale, '转为闪电抗性', '→ Lightning Resist', '轉為閃電抗性');
    case 'chaos':
      return uiText(locale, '转为混沌抗性', '→ Chaos Resist', '轉為混沌抗性');
  }
}

const CATALYST_QUALITY_LABELS: Record<string, [zh: string, en: string, zhTw: string]> = {
  life: ['生命词缀品质', 'Life Modifiers', '生命詞綴品質'],
  mana: ['魔力词缀品质', 'Mana Modifiers', '魔力詞綴品質'],
  defences: ['防御词缀品质', 'Defence Modifiers', '防禦詞綴品質'],
  physical: ['物理词缀品质', 'Physical Modifiers', '物理詞綴品質'],
  fire: ['火焰词缀品质', 'Fire Modifiers', '火焰詞綴品質'],
  cold: ['冰霜词缀品质', 'Cold Modifiers', '冰冷詞綴品質'],
  lightning: ['闪电词缀品质', 'Lightning Modifiers', '閃電詞綴品質'],
  chaos: ['混沌词缀品质', 'Chaos Modifiers', '混沌詞綴品質'],
  attack: ['攻击词缀品质', 'Attack Modifiers', '攻擊詞綴品質'],
  caster: ['施法词缀品质', 'Caster Modifiers', '施法詞綴品質'],
  speed: ['速度词缀品质', 'Speed Modifiers', '速度詞綴品質'],
  attribute: ['属性词缀品质', 'Attribute Modifiers', '屬性詞綴品質'],
  minion: ['召唤词缀品质', 'Minion Modifiers', '召喚詞綴品質'],
};

export function formatCatalystQualityLabel(qualityTag: string, locale: Locale): string {
  const hit = CATALYST_QUALITY_LABELS[qualityTag];
  if (!hit) return uiText(locale, '词缀品质', 'Modifier quality', '詞綴品質');
  return uiText(locale, hit[0], hit[1], hit[2]);
}

export const getCatalystMaxCap = getCatalystMaxQuality;

function omenNames(locale: Locale, omens = getCraftMetaForGame('poe2')?.omens) {
  return (id: string) => {
    const entry = omens?.find(omen => omen.id === id);
    return entry ? uiText(locale, entry.zh, entry.en, entry.zhTw) : uiText(locale, '预兆', 'Omen', '預兆');
  };
}

export function getCatalystDescription(cat: CraftCatalystDef, locale: Locale, cap = 20, omens?: CraftOmenDef[]): string {
  const tagName = formatCatalystQualityLabel(cat.qualityTag, locale);
  if (cat.targetCategory === 'jewel') return uiText(
    locale,
    `为珠宝添加「${tagName}」，上限 ${cap}%。${getCraftingSystemGuide('refined_catalysts', locale).hint}`,
    `Adds ${tagName} Quality to Jewels up to ${cap}%. ${getCraftingSystemGuide('refined_catalysts', locale).hint}`,
    `為珠寶添加「${tagName}」，上限 ${cap}%。${getCraftingSystemGuide('refined_catalysts', locale).hint}`,
  );
  const catalystOmen = omenNames(locale, omens)('OmenofCatalysingExaltation');
  return uiText(
    locale,
    `为戒指或项链添加「${tagName}」，上限 ${cap}%。${catalystOmen}会消耗该品质，每 1% 品质提高 10% 匹配词缀权重。`,
    `Adds ${tagName} Quality to a Ring or Amulet up to ${cap}%. ${catalystOmen} consumes this Quality for +10% matching modifier weight per 1% Quality.`,
    `為戒指或項鍊添加「${tagName}」，上限 ${cap}%。${catalystOmen}會消耗該品質，每 1% 品質提高 10% 匹配詞綴權重。`,
  );
}

const cultivationCurrency: CraftCurrencyDef = {
  id: 'VaalCultivationOrb', operation: 'vaal_cultivate' as CraftCurrencyDef['operation'], minLevel: 0, tier: 'special',
  en: 'Vaal Cultivation Orb', zh: '瓦尔培育宝珠', zhTw: '瓦爾栽培寶珠',
  descEn: 'Replace one or two explicit modifiers on a Corrupted Vaal Unique with cultivated modifiers. Can only be used once.',
  descZh: '将腐化瓦尔传奇物品的一到两条外延词缀替换为培育词缀。只能培育一次。',
  descZhTw: '將已汙染瓦爾傳奇物品的一至兩條變動詞綴替換為栽培詞綴。只能栽培一次。',
};

export function craftingCurrencies(ctx: CraftDataContext) {
  const currencies = ctx.meta.currencies;
  return currencies.some(c => c.id === cultivationCurrency.id) ? currencies : [...currencies, cultivationCurrency];
}

export function cultivationWarning(locale: Locale) {
  return uiText(locale,
    '注意！若物品未腐化或不是瓦尔传奇，整件物品将被替换为同类别的随机腐化传奇物品。',
    'Warning! An uncorrupted or non-Vaal Unique will be replaced entirely by a random Corrupted Unique of the same item class.',
    '注意！若物品未汙染或不是瓦爾傳奇，整件物品將被替換為同類別的隨機已汙染傳奇物品。');
}

export function getCurrencyBriefTag(cur: CraftCurrencyDef, locale: Locale): string {
  switch (cur.operation) {
    case 'transmute':
      return uiText(locale, '白→蓝 (+1词)', 'Norm→Mag (+1)', '白→藍 (+1詞)');
    case 'augment':
      return uiText(locale, '蓝装 +1词', 'Magic +1 mod', '藍裝 +1詞');
    case 'regal':
      return uiText(locale, '蓝→黄 (+1词)', 'Mag→Rare (+1)', '藍→黃 (+1詞)');
    case 'exalt':
      return uiText(locale, '黄装 +1词', 'Rare +1 mod', '黃裝 +1詞');
    case 'chaos':
      return uiText(locale, '黄装 拆1加1', 'Rare -1 / +1', '黃裝 拆1加1');
    case 'alchemy':
      return uiText(locale, '白→黄 (4词)', 'Norm→Rare (4)', '白→黃 (4詞)');
    case 'annul':
      return uiText(locale, '蓝/黄 -1词', 'Remove 1 mod', '藍/黃 -1詞');
    case 'divine':
      return uiText(locale, '重骰数值', 'Reroll values', '重骰數值');
    case 'fracture':
      return uiText(locale, '4+词 锁1词', '4+ mods Lock', '4+詞 鎖1詞');
    case 'chance':
      return uiText(locale, '机会传奇', 'Chance Unique', '機會傳奇');
    case 'vaal':
      return uiText(locale, '腐化改造', 'Corrupt', '腐化改造');
    case 'socket':
      return uiText(locale, '+1 镶嵌孔', '+1 Socket', '+1 鑲嵌孔');
    case 'quality':
      return uiText(locale, '品质→20%', 'Quality 20%', '品質→20%');
    default:
      return cur.operation === cultivationCurrency.operation ? uiText(locale, '培育传奇', 'Cultivate Unique', '栽培傳奇') : '';
  }
}

export function formatOmenOperationTrigger(operation: CraftOmenDef['operation'], locale: Locale): string {
  switch (operation) {
    case 'exalt':
      return uiText(locale, '崇高石', 'Exalt', '崇高石');
    case 'regal':
      return uiText(locale, '富豪石', 'Regal', '富豪石');
    case 'chaos':
      return uiText(locale, '混沌石', 'Chaos', '混沌石');
    case 'annul':
      return uiText(locale, '剥离石', 'Annul', '剝離石');
    case 'alchemy':
      return uiText(locale, '点金石', 'Alchemy', '點金石');
    case 'divine':
      return uiText(locale, '神圣石', 'Divine', '神聖石');
    case 'vaal':
      return uiText(locale, '瓦尔宝珠', 'Vaal Orb', '瓦爾寶珠');
    case 'perfect_essence':
      return uiText(locale, '完美精髓/合金', 'Perf. Essence / Alloy', '完美精髓/合金');
    case 'desecrate':
      return uiText(locale, '深渊骸骨', 'Desecrate', '深淵骸骨');
    case 'reveal':
      return uiText(locale, '灵魂之井', 'Reveal', '靈魂之井');
    case 'recombine':
      return uiText(locale, '重组台', 'Recombinator', '重組台');
  }
}

export function getOmenTriggerAndBrief(
  omen: CraftOmenDef,
  locale: Locale,
  omens?: CraftOmenDef[],
): { triggerLabel: string; briefEffect: string; proTip?: string } {
  const triggerLabel = formatOmenOperationTrigger(omen.operation, locale);
  const systemId = NEW_OMEN_GUIDES[omen.id];
  if (systemId) {
    const guide = getCraftingSystemGuide(systemId, locale);
    const side = omen.id.includes('Sinistral') ? 'P' : omen.id.includes('Dextral') ? 'S' : undefined;
    return {
      triggerLabel,
      briefEffect: systemId === 'alchemy_omens'
        ? side === 'P' ? uiText(locale, '前缀最大化', 'Max prefixes', '前綴最大化') : uiText(locale, '后缀最大化', 'Max suffixes', '後綴最大化')
        : side === 'P'
        ? uiText(locale, '定向前缀', 'Prefix only', '定向前綴')
        : side === 'S' ? uiText(locale, '定向后缀', 'Suffix only', '定向後綴') : guide.title,
      proTip: `${guide.description} ${guide.hint}`,
    };
  }

  const omenName = omenNames(locale, omens);
  switch (omen.id) {
    case 'OmenofSinistralExaltation':
      return {
        triggerLabel,
        briefEffect: uiText(locale, '仅加【前缀】', 'Add Prefix only', '僅加【前綴】'),
        proTip: uiText(
          locale,
          `口诀：左旋 = 前缀；可与【${omenName('OmenofGreaterExaltation')}】【${omenName('OmenofCatalysingExaltation')}】同时激活叠加。`,
          `Mnemonic: Sinistral = Prefix. Stacks orthogonally with ${omenName('OmenofGreaterExaltation')} and ${omenName('OmenofCatalysingExaltation')}.`,
          `口訣：左旋 = 前綴；可與【${omenName('OmenofGreaterExaltation')}】【${omenName('OmenofCatalysingExaltation')}】同時啟用疊加。`,
        ),
      };
    case 'OmenofDextralExaltation':
      return {
        triggerLabel,
        briefEffect: uiText(locale, '仅加【后缀】', 'Add Suffix only', '僅加【後綴】'),
        proTip: uiText(
          locale,
          `口诀：右旋 = 后缀；可与【${omenName('OmenofGreaterExaltation')}】【${omenName('OmenofCatalysingExaltation')}】同时激活叠加。`,
          `Mnemonic: Dextral = Suffix. Stacks orthogonally with ${omenName('OmenofGreaterExaltation')} and ${omenName('OmenofCatalysingExaltation')}.`,
          `口訣：右旋 = 後綴；可與【${omenName('OmenofGreaterExaltation')}】【${omenName('OmenofCatalysingExaltation')}】同時啟用疊加。`,
        ),
      };
    case 'OmenofGreaterExaltation':
      return {
        triggerLabel,
        briefEffect: uiText(locale, '一次连加 2 条', 'Add 2 mods', '一次連加 2 條'),
        proTip: uiText(
          locale,
          `一颗完美崇高石同时掷出 2 条 Lv≥50 高阶词缀，配合${omenName('OmenofSinistralExaltation')}／${omenName('OmenofDextralExaltation')}可一次填满单侧 2 空位。`,
          `Lets 1 Perfect Exalted Orb roll 2 Lv≥50 mods at once; pair with ${omenName('OmenofSinistralExaltation')} or ${omenName('OmenofDextralExaltation')} to fill 2 prefix/suffix slots.`,
          `一顆完美崇高石同時擲出 2 條 Lv≥50 高階詞綴，配合${omenName('OmenofSinistralExaltation')}／${omenName('OmenofDextralExaltation')}可一次填滿單側 2 空位。`,
        ),
      };
    case 'OmenofCatalysingExaltation':
      return {
        triggerLabel,
        briefEffect: uiText(locale, '催化品质加权', 'Catalyst boost', '催化品質加權'),
        proTip: uiText(
          locale,
          '先给戒指/项链添加 20% 对应催化品质，再开此预兆点完美崇高石，目标标签权重变为 3.0 倍。',
          'Apply +20% Catalyst to Ring/Amulet first, then Perfect Exalt with this Omen for 3.0x tag weight.',
          '先給戒指/項鍊添加 20% 對應催化品質，再開此預兆點完美崇高石，目標標籤權重變為 3.0 倍。',
        ),
      };
    case 'OmenofWhittling':
      return {
        triggerLabel,
        briefEffect: uiText(locale, '必拆最低级词缀', 'Snipe lowest Lv', '必拆最低級詞綴'),
        proTip: uiText(
          locale,
          `终局修装核心：不拆高阶 T1 词缀，精准狙击需求等级（Lv.）最低的废词；可与【${omenName('OmenofSinistralErasure')}／${omenName('OmenofDextralErasure')}】叠加只拆前/后缀最低级！`,
          `Endgame staple: protects high-level T1 mods and deterministically removes the lowest-level mod. Stacks with ${omenName('OmenofSinistralErasure')} or ${omenName('OmenofDextralErasure')}!`,
          `終局修裝核心：不拆高階 T1 詞綴，精準狙擊需求等級（Lv.）最低的廢詞；可與【${omenName('OmenofSinistralErasure')}／${omenName('OmenofDextralErasure')}】疊加只拆前/後綴最低級！`,
        ),
      };
    case 'OmenofSinistralErasure':
      return {
        triggerLabel,
        briefEffect: uiText(locale, '仅拆【前缀】', 'Remove Prefix', '僅拆【前綴】'),
        proTip: uiText(
          locale,
          `锁死完美后缀不动，用高阶/完美混沌石洗前缀；可与【${omenName('OmenofWhittling')}】同时激活。`,
          `Protects finished Suffixes while Chaos rolling; stacks with ${omenName('OmenofWhittling')}.`,
          `鎖死完美後綴不動，用高階/完美混沌石洗前綴；可與【${omenName('OmenofWhittling')}】同時啟用。`,
        ),
      };
    case 'OmenofDextralErasure':
      return {
        triggerLabel,
        briefEffect: uiText(locale, '仅拆【后缀】', 'Remove Suffix', '僅拆【後綴】'),
        proTip: uiText(
          locale,
          `锁死完美前缀不动，用高阶/完美混沌石洗后缀；可与【${omenName('OmenofWhittling')}】同时激活。`,
          `Protects finished Prefixes while Chaos rolling; stacks with ${omenName('OmenofWhittling')}.`,
          `鎖死完美前綴不動，用高階/完美混沌石洗後綴；可與【${omenName('OmenofWhittling')}】同時啟用。`,
        ),
      };
    case 'OmenofSinistralAnnulment':
      return {
        triggerLabel,
        briefEffect: uiText(locale, '仅拆【前缀】', 'Annul Prefix', '僅拆【前綴】'),
        proTip: uiText(
          locale,
          `使用剥离石时 100% 保护所有后缀不被误删；可与【${omenName('OmenofLight')}】叠加。`,
          `100% protects all Suffixes when using an Orb of Annulment; stacks with ${omenName('OmenofLight')}.`,
          `使用剝離石時 100% 保護所有後綴不被誤刪；可與【${omenName('OmenofLight')}】疊加。`,
        ),
      };
    case 'OmenofDextralAnnulment':
      return {
        triggerLabel,
        briefEffect: uiText(locale, '仅拆【后缀】', 'Annul Suffix', '僅拆【後綴】'),
        proTip: uiText(
          locale,
          `使用剥离石时 100% 保护所有前缀不被误删；可与【${omenName('OmenofLight')}】叠加。`,
          `100% protects all Prefixes when using an Orb of Annulment; stacks with ${omenName('OmenofLight')}.`,
          `使用剝離石時 100% 保護所有前綴不被誤刪；可與【${omenName('OmenofLight')}】疊加。`,
        ),
      };
    case 'OmenofLight':
      return {
        triggerLabel,
        briefEffect: uiText(locale, '仅拆渎灵词缀', 'Annul Abyss mod', '僅拆褻瀆詞綴'),
        proTip: uiText(
          locale,
          `灵魂之井三选一没揭露到心仪深渊词缀时，开【${omenName('OmenofLight')}】+【剥离石】可零风险无损擦除渎灵词缀重做！`,
          `Missed your Well of Souls reveal? ${omenName('OmenofLight')} + Annulment safely wipes ONLY the Desecrated mod so you can retry!`,
          `靈魂之井三選一沒揭露到心儀深淵詞綴時，開【${omenName('OmenofLight')}】+【剝離石】可零風險無損擦除褻瀆詞綴重做！`,
        ),
      };
    case 'OmenofSinistralCrystallisation':
      return {
        triggerLabel,
        briefEffect: uiText(locale, '仅拆【前缀】', 'Swap Prefix', '僅拆【前綴】'),
        proTip: uiText(
          locale,
          '点完美/腐化精髓时只献祭一条前缀，100% 保护已做好的三条毕业后缀（反之亦然）。',
          'Forces Perfect/Corrupted Essences to sacrifice a Prefix, keeping finished Suffixes 100% safe.',
          '點完美/腐化精髓時只獻祭一條前綴，100% 保護已做好的三條畢業後綴（反之亦然）。',
        ),
      };
    case 'OmenofDextralCrystallisation':
      return {
        triggerLabel,
        briefEffect: uiText(locale, '仅拆【后缀】', 'Swap Suffix', '僅拆【後綴】'),
        proTip: uiText(
          locale,
          '点完美/腐化精髓时只献祭一条后缀，100% 保护已做好的三条毕业前缀。',
          'Forces Perfect/Corrupted Essences to sacrifice a Suffix, keeping finished Prefixes 100% safe.',
          '點完美/腐化精髓時只獻祭一條後綴，100% 保護已做好的三條畢業前綴。',
        ),
      };
    case 'OmenofSinistralNecromancy':
      return {
        triggerLabel,
        briefEffect: uiText(locale, '仅出【前缀】', 'Abyss Prefix', '僅出【前綴】'),
        proTip: uiText(
          locale,
          '打入深渊骸骨时必定落入前缀位；可与【封君 / 主宰 / 黑血预兆】同时激活定向狙击深渊领主专属前缀。',
          'Guarantees a Prefix Desecration; stacks with Liege / Sovereign / Blackblooded Omens.',
          '打入深淵骸骨時必定落入前綴位；可與【封君 / 主宰 / 黑血預兆】同時啟用定向狙擊深淵領主專屬前綴。',
        ),
      };
    case 'OmenofDextralNecromancy':
      return {
        triggerLabel,
        briefEffect: uiText(locale, '仅出【后缀】', 'Abyss Suffix', '僅出【後綴】'),
        proTip: uiText(
          locale,
          '打入深渊骸骨时必定落入后缀位；可与【封君 / 主宰 / 黑血预兆】同时激活定向狙击深渊领主专属后缀。',
          'Guarantees a Suffix Desecration; stacks with Liege / Sovereign / Blackblooded Omens.',
          '打入深淵骸骨時必定落入後綴位；可與【封君 / 主宰 / 黑血預兆】同時啟用定向狙擊深淵領主專屬後綴。',
        ),
      };
    case 'OmenofAbyssalEchoes':
      return {
        triggerLabel,
        briefEffect: uiText(locale, '三选一可重抽', 'Reroll Reveal', '三選一可重抽'),
        proTip: uiText(
          locale,
          '在点击【灵魂之井揭露】前激活，可在三选一面板额外获得 1 次不重复重抽（合计看 6 个选项）。',
          'Activate before clicking Reveal at the Well of Souls to unlock 1 extra reroll of the 3 choices.',
          '在點擊【靈魂之井揭露】前啟用，可在三選一面板額外獲得 1 次不重複重抽（合計看 6 個選項）。',
        ),
      };
    case 'OmenoftheLiege':
      return {
        triggerLabel,
        briefEffect: uiText(locale, '必出阿曼娜姆', 'Amanamu mod', '必出阿曼娜姆'),
        proTip: uiText(
          locale,
          '仅限武器、箭袋或饰品：将深渊池锁定为【阿曼娜姆】领主专属词缀池（可在右侧切至「深渊池」预览）。',
          'Weapons & Jewellery only: restricts Desecration to Amanamu boss modifiers.',
          '僅限武器、箭袋或飾品：將深淵池鎖定為【阿曼娜姆】領主專屬詞綴池（可在右側切至「深淵池」預覽）。',
        ),
      };
    case 'OmenoftheSovereign':
      return {
        triggerLabel,
        briefEffect: uiText(locale, '必出乌拉曼', 'Ulaman mod', '必出烏拉曼'),
        proTip: uiText(
          locale,
          '仅限武器、箭袋或饰品：将深渊池锁定为【乌拉曼】领主专属词缀池。',
          'Weapons & Jewellery only: restricts Desecration to Ulaman boss modifiers.',
          '僅限武器、箭袋或飾品：將深淵池鎖定為【烏拉曼】領主專屬詞綴池。',
        ),
      };
    case 'OmenoftheBlackblooded':
      return {
        triggerLabel,
        briefEffect: uiText(locale, '必出古加尔', 'Kurgal mod', '必出古加爾'),
        proTip: uiText(
          locale,
          '仅限武器、箭袋或饰品：将深渊池锁定为【古加尔】领主专属词缀池。',
          'Weapons & Jewellery only: restricts Desecration to Kurgal boss modifiers.',
          '僅限武器、箭袋或飾品：將深淵池鎖定為【古加爾】領主專屬詞綴池。',
        ),
      };
    case 'OmenofHomogenisingExaltation':
      return {
        triggerLabel,
        briefEffect: uiText(locale, '仅加同标签词缀', 'Same-tag mod', '僅加同標籤詞綴'),
        proTip: uiText(
          locale,
          '标准服遗产预兆：仅从现有词缀已携带的标签（如施法/火焰/生命）中抽取下一条崇高词缀。',
          'Legacy Standard Omen: filters Exalted pool to modifiers sharing a tag with existing affixes.',
          '標準服遺產預兆：僅從現有詞綴已攜帶的標籤（如施法/火焰/生命）中抽取下一條崇高詞綴。',
        ),
      };
    case 'OmenofHomogenisingCoronation':
      return {
        triggerLabel,
        briefEffect: uiText(locale, '仅加同标签词缀', 'Same-tag mod', '僅加同標籤詞綴'),
        proTip: uiText(
          locale,
          '标准服遗产预兆：蓝装升黄装使用富豪石时，仅从现有魔法词缀标签中抽取新词缀。',
          'Legacy Standard Omen: filters Regal pool to modifiers sharing a tag with existing Magic affixes.',
          '標準服遺產預兆：藍裝升黃裝使用富豪石時，僅從現有魔法詞綴標籤中抽取新詞綴。',
        ),
      };
    default:
      return {
        triggerLabel,
        briefEffect: omen.addSide === 'P'
          ? uiText(locale, '定向前缀', 'Prefix', '定向前綴')
          : omen.addSide === 'S'
            ? uiText(locale, '定向后缀', 'Suffix', '定向後綴')
            : triggerLabel,
      };
  }
}

/**
 * Computes which exact affix(es) on `state` would currently be removed by `Omen of Whittling`
 * (respecting `Omen of Sinistral / Dextral Erasure` if active alongside Whittling).
 */
export function findWhittlingTargetAffixes(
  state: CraftingItemState,
  activeOmenIds: readonly string[],
  ctx: CraftDataContext,
): CraftedAffixInstance[] {
  const sideOmen = activeOmenIds
    .map((id) => ctx.meta.omens.find((o) => o.id === id))
    .find((o) => o?.operation === 'chaos' && o.removeSide);
  let candidates = [...state.prefixes, ...state.suffixes].filter((a) => !a.isFractured);
  if (sideOmen?.removeSide) {
    candidates = candidates.filter((a) => a.side === sideOmen.removeSide);
  }
  if (candidates.length === 0) return [];
  const minLv = Math.min(...candidates.map((a) => a.level));
  return candidates.filter((a) => a.level === minLv);
}

function formatAffixPreviewLine(aff: CraftedAffixInstance, locale: Locale): string {
  const sideLabel =
    aff.side === 'P'
      ? uiText(locale, '前缀', 'P', '前綴')
      : uiText(locale, '后缀', 'S', '後綴');
  const lines = locale === 'en' ? aff.enLines : locale === 'zh-TW' ? aff.zhTwLines : aff.zhLines;
  return `[${sideLabel}·Lv.${aff.level}] ${formatCraftText(lines[0] ?? uiText(locale, '词缀译文待补充', 'Modifier description unavailable', '詞綴譯文待補充'), locale)}`;
}

function getCurrencyProTip(cur: CraftCurrencyDef, locale: Locale, omenName: (id: string) => string): string | undefined {
  if (cur.id === cultivationCurrency.id) return cultivationWarning(locale);
  if (cur.operation === 'vaal') {
    const guide = getCraftingSystemGuide('vaal', locale);
    return `${guide.description} ${guide.hint}`;
  }
  if (cur.operation === 'fracture') {
    return uiText(
      locale,
      '用法技巧：在拥有 4 条词缀的黄装上使用有 1/4（25%）概率永久锁死核心 T1 词缀，随后可放心用混沌石/剥离石重塑其余词缀。',
      'Tip: 1-in-4 (25%) chance on a 4-mod Rare item to permanently lock your chase T1 affix against Chaos & Annulment.',
      '用法技巧：在擁有 4 條詞綴的黃裝上使用有 1/4（25%）機率永久鎖死核心 T1 詞綴，隨後可放心用混沌石/剝離石重塑其餘詞綴。',
    );
  }
  if (cur.minLevel > 0) {
    return uiText(
      locale,
      `高阶截断：排除低于 Lv.${cur.minLevel} 的低阶词缀；若某词缀族最高阶仍低于下限，则保留该族最高阶（悬浮时右侧概率池会自动切换至 Lv≥${cur.minLevel} 真实出货率）。`,
      `Tier Cutoff: Excludes tiers below Lv.${cur.minLevel}, except the highest tier of a family whose top tier is below the cutoff (hovering automatically previews Lv≥${cur.minLevel} odds on the right).`,
      `高階截斷：排除低於 Lv.${cur.minLevel} 的低階詞綴；若某詞綴族最高階仍低於下限，則保留該族最高階（懸浮時右側機率池會自動切換至 Lv≥${cur.minLevel} 真實出貨率）。`,
    );
  }
  if (cur.operation === 'chaos') {
    return uiText(
      locale,
      `可联动预兆：【${omenName('OmenofWhittling')}】（必拆最低级）+【${omenName('OmenofSinistralErasure')}／${omenName('OmenofDextralErasure')}】（仅拆前/后缀）。`,
      `Pairs with Omens: ${omenName('OmenofWhittling')} (lowest Lv) + ${omenName('OmenofSinistralErasure')} or ${omenName('OmenofDextralErasure')} (Prefix/Suffix only).`,
      `可連動預兆：【${omenName('OmenofWhittling')}】（必拆最低級）+【${omenName('OmenofSinistralErasure')}／${omenName('OmenofDextralErasure')}】（僅拆前/後綴）。`,
    );
  }
  if (cur.operation === 'exalt') {
    return uiText(
      locale,
      `可联动预兆：【${omenName('OmenofSinistralExaltation')}／${omenName('OmenofDextralExaltation')}】（定向前/后缀）+【${omenName('OmenofGreaterExaltation')}】（连加 2 条）+【${omenName('OmenofCatalysingExaltation')}】（饰品标签加权）。`,
      `Pairs with Omens: ${omenName('OmenofSinistralExaltation')} or ${omenName('OmenofDextralExaltation')} (side) + ${omenName('OmenofGreaterExaltation')} (+2 mods) + ${omenName('OmenofCatalysingExaltation')} (tag weight).`,
      `可連動預兆：【${omenName('OmenofSinistralExaltation')}／${omenName('OmenofDextralExaltation')}】（定向前/後綴）+【${omenName('OmenofGreaterExaltation')}】（連加 2 條）+【${omenName('OmenofCatalysingExaltation')}】（飾品標籤加權）。`,
    );
  }
  if (cur.operation === 'annul') {
    return uiText(
      locale,
      `可联动预兆：【${omenName('OmenofSinistralAnnulment')}／${omenName('OmenofDextralAnnulment')}】（仅拆前/后缀）+【${omenName('OmenofLight')}】（仅无损擦除深渊渎灵词缀）。`,
      `Pairs with Omens: ${omenName('OmenofSinistralAnnulment')} or ${omenName('OmenofDextralAnnulment')} (side) + ${omenName('OmenofLight')} (Desecrated mod only).`,
      `可連動預兆：【${omenName('OmenofSinistralAnnulment')}／${omenName('OmenofDextralAnnulment')}】（僅拆前/後綴）+【${omenName('OmenofLight')}】（僅無損擦除深淵褻瀆詞綴）。`,
    );
  }
  return undefined;
}

export function buildMaterialInspectorDetail(
  ref: InspectableMaterialRef,
  state: CraftingItemState,
  activeOmenIds: readonly string[],
  ctx: CraftDataContext,
  locale: Locale,
): MaterialInspectorDetail | null {
  const omenName = omenNames(locale, ctx.meta.omens);

  if (ref.kind === 'mark') {
    const mark = (ctx.meta.marks ?? []).find((m) => m.id === ref.id);
    if (!mark) return null;
    const target = ref.targetUid ?? getEligibleMarkTargets(state, mark, ctx)[0]?.uid;
    const check = target ? validateCraftAction(state, { kind: 'mark', id: mark.id, targetUid: target }, activeOmenIds, ctx) : null;
    const guide = getCraftingSystemGuide(mark.kind, locale);
    return {
      ref,
      name: formatCraftText(locale === 'en' ? mark.en : locale === 'zh-TW' ? mark.zhTw : mark.zh, locale),
      categoryLabel: t(locale, 'craft.marks'),
      triggerOrTierBadge: formatMarkKindLabel(mark.kind, locale),
      description: formatCraftText(locale === 'en' ? mark.descEn : locale === 'zh-TW' ? mark.descZhTw : mark.descZh, locale),
      proTip: guide.description,
      disabledReason: check?.valid ? undefined : formatCraftText(
        (locale === 'en' ? check?.reasonEn : locale === 'zh-TW' ? check?.reasonZhTw : check?.reasonZh) ?? guide.hint, locale),
      isValidAction: check?.valid ?? false,
    };
  }

  if (ref.kind === 'currency') {
    const cur = craftingCurrencies(ctx).find((c) => c.id === ref.id);
    if (!cur) return null;
    const check = validateCraftAction(state, { kind: 'currency', id: cur.id }, activeOmenIds, ctx);
    const name = formatCraftText(locale === 'en' ? cur.en : locale === 'zh-TW' ? cur.zhTw : cur.zh, locale);
    const details = cur.id === cultivationCurrency.id ? cultivationCurrency : cur;
    const description = formatCraftText(locale === 'en' ? details.descEn : locale === 'zh-TW' ? details.descZhTw : details.descZh, locale);
    const reason = formatCraftText((locale === 'en' ? check.reasonEn : locale === 'zh-TW' ? check.reasonZhTw : check.reasonZh) ?? '', locale);
    const consumedNames = check.consumedOmenIds.map(omenName);
    const whittlingActive =
      cur.operation === 'chaos' && activeOmenIds.includes('OmenofWhittling');
    const whittlingTargets = whittlingActive
      ? findWhittlingTargetAffixes(state, activeOmenIds, ctx).map((a) => formatAffixPreviewLine(a, locale))
      : undefined;

    return {
      ref,
      name,
      categoryLabel: uiText(locale, '基础与高阶通货', 'Currency Orb', '基礎與高階通貨'),
      triggerOrTierBadge:
        cur.minLevel > 0
          ? `${getCurrencyBriefTag(cur, locale)} · Lv≥${cur.minLevel}`
          : getCurrencyBriefTag(cur, locale),
      description,
      proTip: getCurrencyProTip(cur, locale, omenName),
      ...(consumedNames.length > 0
        ? {
            synergyText: uiText(
              locale,
              `点击将触发并消耗已激活预兆：${consumedNames.join(' + ')}`,
              `Will trigger & consume active Omens: ${consumedNames.join(' + ')}`,
              `點擊將觸發並消耗已啟用預兆：${consumedNames.join(' + ')}`,
            ),
          }
        : {}),
      ...(whittlingTargets && whittlingTargets.length > 0 ? { whittlingTargets } : {}),
      ...(!check.valid && reason ? { disabledReason: reason } : {}),
      isValidAction: check.valid,
    };
  }

  if (ref.kind === 'omen') {
    const omen = ctx.meta.omens.find((o) => o.id === ref.id);
    if (!omen) return null;
    const isActive = activeOmenIds.includes(omen.id);
    const name = formatCraftText(locale === 'en' ? omen.en : locale === 'zh-TW' ? omen.zhTw : omen.zh, locale);
    const description = formatCraftText(locale === 'en' ? omen.descEn : locale === 'zh-TW' ? omen.descZhTw : omen.descZh, locale);
    const { triggerLabel, briefEffect, proTip } = getOmenTriggerAndBrief(omen, locale, ctx.meta.omens);
    const whittlingTargets =
      omen.id === 'OmenofWhittling'
        ? findWhittlingTargetAffixes(state, activeOmenIds, ctx).map((a) => formatAffixPreviewLine(a, locale))
        : undefined;

    return {
      ref,
      name,
      categoryLabel: uiText(locale, '做装预兆', 'Crafting Omen', '做裝預兆'),
      triggerOrTierBadge: uiText(
        locale,
        `联动【${triggerLabel}】· ${briefEffect}`,
        `Pairs with ${triggerLabel} · ${briefEffect}`,
        `連動【${triggerLabel}】· ${briefEffect}`,
      ),
      description,
      proTip,
      synergyText: isActive
        ? uiText(
            locale,
            `✓ 已激活待命：下次执行【${triggerLabel}】操作时自动生效并消耗。`,
            `✓ Active: Will apply automatically on your next ${triggerLabel} action.`,
            `✓ 已啟用待命：下次執行【${triggerLabel}】操作時自動生效並消耗。`,
          )
        : uiText(
            locale,
            `点击开关即可挂起待命；与不同维度的【${triggerLabel}】预兆可同时叠加。`,
            `Click to toggle ON; stacks with orthogonal ${triggerLabel} Omens.`,
            `點擊開關即可掛起待命；與不同維度的【${triggerLabel}】預兆可同時疊加。`,
          ),
      ...(whittlingTargets && whittlingTargets.length > 0 ? { whittlingTargets } : {}),
      isValidAction: true,
      isActiveOmen: isActive,
    };
  }

  if (ref.kind === 'essence') {
    const ess = ctx.essenceById.get(ref.id);
    if (!ess) return null;
    const check = validateCraftAction(state, { kind: 'essence', id: ess.id }, activeOmenIds, ctx);
    const name = formatCraftText(
      locale === 'en'
        ? ess.en
        : locale === 'zh-TW'
          ? ess.zhTw ?? (ess.zh ? toTraditionalZh(ess.zh) : ess.en)
          : ess.zh ?? ess.en,
      locale,
    );
    const reason = formatCraftText((locale === 'en' ? check.reasonEn : locale === 'zh-TW' ? check.reasonZhTw : check.reasonZh) ?? '', locale);
    const isReplace = ess.tier === 'perfect' || ess.tier === 'corrupted';
    const modEffectZh = ref.previewText ? `「${ref.previewText}」` : '';
    const modEffectEn = ref.previewText ? `"${ref.previewText}"` : '';
    const description = isReplace
      ? uiText(
          locale,
          `在稀有（黄装）物品上随机移除 1 条非破溃词缀，并必定植入专属词缀${modEffectZh}。`,
          `Removes 1 random non-fractured modifier from a Rare item and guarantees ${modEffectEn || 'its Essence modifier'}.`,
          `在稀有（黃裝）物品上隨機移除 1 條非分裂詞綴，並必定植入專屬詞綴${modEffectZh}。`,
        )
      : uiText(
          locale,
          `将魔法（蓝装）物品升级为稀有（黄装）物品，保留原有蓝装词缀并必定新增${modEffectZh}。`,
          `Upgrades a Magic item to a Rare item, preserving existing Magic mods and guaranteeing ${modEffectEn || 'its Essence modifier'}.`,
          `將魔法（藍裝）物品升級為稀有（黃裝）物品，保留原有藍裝詞綴並必定新增${modEffectZh}。`,
        );
    const consumedNames = check.consumedOmenIds.map(omenName);

    return {
      ref,
      name,
      categoryLabel: uiText(locale, '流放之路 2 精髓', 'PoE 2 Essence', '流亡黯道 2 精髓'),
      triggerOrTierBadge: formatEssenceTierLabel(ess.tier, locale),
      description,
      proTip: isReplace
        ? uiText(
            locale,
            `可配合【${omenName('OmenofSinistralCrystallisation')}】或【${omenName('OmenofDextralCrystallisation')}】定向献祭前/后缀，100% 保护另一侧词缀！`,
            `Pair with ${omenName('OmenofSinistralCrystallisation')} or ${omenName('OmenofDextralCrystallisation')} to choose whether a Prefix or Suffix is removed!`,
            `可配合【${omenName('OmenofSinistralCrystallisation')}】或【${omenName('OmenofDextralCrystallisation')}】定向獻祭前/後綴，100% 保護另一側詞綴！`,
          )
        : uiText(
            locale,
            'PoE 2 精髓新规：次级/普通/高阶精髓相当于「定向富豪石」，必须对魔法（蓝）装备使用。',
            'PoE 2 Rule: Lesser/Normal/Greater Essences act as deterministic Regal Orbs on Magic items.',
            'PoE 2 精髓新規：次級/普通/高階精髓相當於「定向富豪石」，必須對魔法（藍）裝備使用。',
          ),
      ...(consumedNames.length > 0
        ? {
            synergyText: uiText(
              locale,
              `点击将触发并消耗已激活预兆：${consumedNames.join(' + ')}`,
              `Will trigger & consume active Omens: ${consumedNames.join(' + ')}`,
              `點擊將觸發並消耗已啟用預兆：${consumedNames.join(' + ')}`,
            ),
          }
        : {}),
      ...(!check.valid && reason ? { disabledReason: reason } : {}),
      isValidAction: check.valid,
    };
  }

  if (ref.kind === 'bone') {
    const bone = ctx.meta.bones.find((b) => b.id === ref.id);
    if (!bone) return null;
    const check = validateCraftAction(state, { kind: 'bone', id: bone.id }, activeOmenIds, ctx);
    const name = formatCraftText(locale === 'en' ? bone.en : locale === 'zh-TW' ? bone.zhTw : bone.zh, locale);
    const description = formatCraftText(locale === 'en' ? bone.descEn : locale === 'zh-TW' ? bone.descZhTw : bone.descZh, locale);
    const reason = formatCraftText((locale === 'en' ? check.reasonEn : locale === 'zh-TW' ? check.reasonZhTw : check.reasonZh) ?? '', locale);
    const consumedNames = check.consumedOmenIds.map(omenName);

    return {
      ref,
      name,
      categoryLabel: uiText(locale, '深渊渎灵骸骨', 'Abyssal Bone', '深淵褻瀆骸骨'),
      triggerOrTierBadge: `${formatBoneTargetLabel(bone.targetGroup, locale)}${
        bone.minLevel > 0 ? ` · Lv≥${bone.minLevel}` : bone.maxItemLevel ? ` · iLvl≤${bone.maxItemLevel}` : ''
      }`,
      description,
      proTip: getCraftingSystemGuide('desecration', locale).description,
      ...(consumedNames.length > 0
        ? {
            synergyText: uiText(
              locale,
              `点击将触发并消耗已激活预兆：${consumedNames.join(' + ')}`,
              `Will trigger & consume active Omens: ${consumedNames.join(' + ')}`,
              `點擊將觸發並消耗已啟用預兆：${consumedNames.join(' + ')}`,
            ),
          }
        : {}),
      ...(!check.valid && reason ? { disabledReason: reason } : {}),
      isValidAction: check.valid,
    };
  }

  if (ref.kind === 'catalyst') {
    const cat = ctx.meta.catalysts.find((c) => c.id === ref.id);
    if (!cat) return null;
    const cap = getCatalystMaxCap(state);
    const check = validateCraftAction(state, { kind: 'catalyst', id: cat.id, amount: cap }, activeOmenIds, ctx);
    const name = formatCraftText(locale === 'en' ? cat.en : locale === 'zh-TW' ? cat.zhTw : cat.zh, locale);
    const reason = formatCraftText((locale === 'en' ? check.reasonEn : locale === 'zh-TW' ? check.reasonZhTw : check.reasonZh) ?? '', locale);

    return {
      ref,
      name,
      categoryLabel: uiText(locale, cat.targetCategory === 'jewel' ? '精炼催化剂' : '饰品催化剂', cat.targetCategory === 'jewel' ? 'Refined Catalyst' : 'Jewellery Catalyst', cat.targetCategory === 'jewel' ? '精煉催化劑' : '飾品催化劑'),
      triggerOrTierBadge: `${formatCatalystQualityLabel(cat.qualityTag, locale)} (${state.catalystId === cat.id ? state.catalystQuality : 0}/${cap}%)`,
      description: getCatalystDescription(cat, locale, cap, ctx.meta.omens),
      ...(!check.valid && reason ? { disabledReason: reason } : {}),
      isValidAction: check.valid,
    };
  }

  const fl = ctx.meta.fluxes.find((f) => f.id === ref.id);
  if (!fl) return null;
  const check = validateCraftAction(state, { kind: 'flux', id: fl.id }, activeOmenIds, ctx);
  const name = formatCraftText(locale === 'en' ? fl.en : locale === 'zh-TW' ? fl.zhTw : fl.zh, locale);
  const description = formatCraftText(locale === 'en' ? fl.descEn : locale === 'zh-TW' ? fl.descZhTw : fl.descZh, locale);
  const reason = formatCraftText((locale === 'en' ? check.reasonEn : locale === 'zh-TW' ? check.reasonZhTw : check.reasonZh) ?? '', locale);

  return {
    ref,
    name,
    categoryLabel: uiText(locale, '抗性转换溶剂', 'Resistance Flux', '抗性轉換溶劑'),
    triggerOrTierBadge: formatResistTypeLabel(fl.targetResist, locale),
    description,
    proTip: uiText(
      locale,
      '无损保阶转抗：例如装备出了 T1 冰霜抗性但配装缺混沌抗性，使用【虚空溶剂】可直接将其转为同阶 T1 混沌抗性！',
      'Tier-preserving resist swap: e.g. turn a rolled T1 Cold Resistance suffix directly into equivalent-tier Chaos Resistance via Void Flux!',
      '無損保階轉抗：例如裝備出了 T1 冰冷抗性但配裝缺混沌抗性，使用【虛空溶劑】可直接將其轉為同階 T1 混沌抗性！',
    ),
    ...(!check.valid && reason ? { disabledReason: reason } : {}),
    isValidAction: check.valid,
  };
}

export interface ActiveOmenSummaryItem {
  id: string;
  name: string;
  triggerLabel: string;
  description: string;
}

export function buildActiveOmensSummary(
  activeOmenIds: readonly string[],
  state: CraftingItemState,
  ctx: CraftDataContext,
  locale: Locale,
): {
  items: ActiveOmenSummaryItem[];
  whittlingTargets: string[];
} {
  const items: ActiveOmenSummaryItem[] = [];
  for (const id of activeOmenIds) {
    const omen = ctx.meta.omens.find((o) => o.id === id);
    if (!omen) continue;
    items.push({
      id: omen.id,
      name: formatCraftText(locale === 'en' ? omen.en : locale === 'zh-TW' ? omen.zhTw : omen.zh, locale),
      triggerLabel: formatOmenOperationTrigger(omen.operation, locale),
      description: formatCraftText(locale === 'en' ? omen.descEn : locale === 'zh-TW' ? omen.descZhTw : omen.descZh, locale),
    });
  }
  const whittlingTargets = activeOmenIds.includes('OmenofWhittling')
    ? findWhittlingTargetAffixes(state, activeOmenIds, ctx).map((a) => formatAffixPreviewLine(a, locale))
    : [];
  return { items, whittlingTargets };
}

/** Clean localized copy. Convert CN fallbacks only where the source locale is known. */
export function formatCraftText(text: string, locale: Locale): string {
  const clean = stripPoe2Markup(text);
  return locale === 'zh-CN'
    ? clean.replace(/分裂石|分裂宝珠|破溃石|破裂石/g, '破溃宝珠').replace(/亵渎/g, '渎灵').replace(/分裂/g, '破溃').replace(/之兆/g, '预兆')
    : clean;
}

export function formatMarkKindLabel(kind: CraftMarkDef['kind'], locale: Locale): string {
  return t(locale, kind === 'bloodmark' ? 'craft.bloodmark' : kind === 'upgrading_forgemark' ? 'craft.upgradingForgemark' : 'craft.forgemark');
}

export function formatWeightConfidenceLabel(confidence: ModWeightConfidence, locale: Locale): string {
  return t(locale, `craft.confidence.${confidence}`);
}

export function getAffixStateBadges(aff: CraftedAffixInstance, locale: Locale): string[] {
  const badges: string[] = [];
  if (aff.forgemark) badges.push(formatMarkKindLabel(aff.forgemark.kind, locale));
  if (aff.isBloodforged || aff.pool === 'bloodforged') badges.push(t(locale, 'craft.bloodforged'));
  if (aff.isMarkOfAbyssalLord || aff.group === 'MarkOfTheAbyssalLord') badges.push(t(locale, 'craft.abyssalLord'));
  if (aff.sanctifiedMultiplier !== undefined) badges.push(`${t(locale, 'craft.sanctified')} ×${aff.sanctifiedMultiplier.toFixed(2)}`);
  return badges;
}

export function getItemStateBadges(state: CraftingItemState, locale: Locale): string[] {
  const badges = [...new Set([...state.prefixes, ...state.suffixes].flatMap((aff) =>
    getAffixStateBadges({ ...aff, sanctifiedMultiplier: undefined }, locale)))];
  if (state.sanctified) badges.push(t(locale, 'craft.sanctified'));
  if (state.unstableDesecrationCount) badges.push(`${t(locale, 'craft.unstableDesecration')} ×${state.unstableDesecrationCount}`);
  if (state.destroyed) badges.push(t(locale, 'craft.destroyed'));
  if (state.doubleCorrupted) badges.push(uiText(locale, '双倍腐化', 'Twice Corrupted', '雙倍腐化'));
  else if (state.corrupted) badges.push(uiText(locale, '已腐化', 'Corrupted', '已腐化'));
  if (state.corruptedImplicits?.length) badges.push(t(locale, 'craft.corruptedImplicits'));
  return badges;
}

type CatalystTargetItem = {
  implicits?: readonly string[];
  explicits?: readonly string[];
  prefixes?: readonly CraftedAffixInstance[];
  suffixes?: readonly CraftedAffixInstance[];
  uniqueImplicits?: readonly { line: string }[];
  uniqueExplicits?: readonly { line: string }[];
};

function itemAllowsCatalystsByMod(item?: CatalystTargetItem): boolean {
  if (!item) return false;
  const lines = [
    ...(item.implicits ?? []),
    ...(item.explicits ?? []),
    ...(item.prefixes?.flatMap((a) => a.enLines) ?? []),
    ...(item.suffixes?.flatMap((a) => a.enLines) ?? []),
    ...(item.uniqueImplicits?.map((m) => m.line) ?? []),
    ...(item.uniqueExplicits?.map((m) => m.line) ?? []),
  ];
  return lines.some((line) => /CatalystsCanBeApplied|Catalysts can be applied/i.test(line));
}

export function getApplicableCatalysts(
  itemClass: string,
  catalysts: readonly CraftCatalystDef[],
  item?: CatalystTargetItem,
): CraftCatalystDef[] {
  if (itemClass === 'Jewel') {
    return catalysts.filter((cat) => cat.targetCategory === 'jewel');
  }
  const eligibleJewellery = itemClass === 'Ring' || itemClass === 'Amulet' || itemAllowsCatalystsByMod(item);
  return eligibleJewellery
    ? catalysts.filter((cat) => (cat.targetCategory ?? 'jewellery') === 'jewellery')
    : [];
}

export { getEligibleMarkTargets };

const AVERAGE_PRICES = [
  { id: 'essence:greater', zh: '高阶精髓（均价）', en: 'Greater Essence (avg)', zhTw: '高階精髓（均價）' },
  { id: 'essence:perfect', zh: '完美精髓（均价）', en: 'Perfect Essence (avg)', zhTw: '完美精髓（均價）' },
  { id: 'essence:corrupted', zh: '腐化精髓（均价）', en: 'Corrupted Essence (avg)', zhTw: '汙染精髓（均價）' },
  { id: 'alloy:default', zh: '维里西姆合金（均价）', en: 'Verisium Alloy (avg)', zhTw: '維里西姆合金（均價）' },
];

const EDITABLE_CURRENCIES = [
  'FracturingOrb', 'DivineOrb', 'ChaosOrb', 'ExaltedOrb', 'OrbofAlchemy', 'CurrencyCorrupt',
  'ArchitectsOrb', 'VaalCultivationOrb', 'PerfectOrbofTransmutation', 'PerfectOrbofAugmentation',
  ...['VaalInfuser', 'HinekorasLock'].filter(id => Object.hasOwn(DEFAULT_CRAFT_PRICES.materials, id)),
  'PerfectExaltedOrb', 'GreaterExaltedOrb', 'PerfectChaosOrb', 'GreaterChaosOrb', 'PerfectRegalOrb', 'OrbofAnnulment',
];

export function getRoutePlannerEditableMaterials(baseClass: string, ctx: CraftDataContext, locale: Locale) {
  const { omens, marks, bones, fluxes, catalysts } = ctx.meta;
  const materials = [
    ...omens,
    ...AVERAGE_PRICES,
    ...(marks ?? []),
    ...bones,
    ...fluxes,
    ...getApplicableCatalysts(baseClass, catalysts),
  ];
  return [
    ...EDITABLE_CURRENCIES.map(id => ({ id, label: getCraftMaterialLabel(id, ctx, locale) })),
    ...materials.map(({ id, zh, en, zhTw }) => ({ id, label: uiText(locale, zh, en, zhTw) })),
  ];
}

export function computeCraftConsumptionSummary(
  consumption: Readonly<Record<string, number>>, prices: CraftPriceTable, ctx: CraftDataContext,
) {
  const breakdown = Object.entries(consumption)
    .filter(([, count]) => Number.isFinite(count) && count > 0)
    .map(([materialId, count]) => {
      const unitPriceEx = getMaterialPriceEx(materialId, prices, ctx);
      return { materialId, count, unitPriceEx, costEx: count * unitPriceEx };
    })
    .sort((a, b) => b.costEx - a.costEx);
  const totalEx = breakdown.reduce((sum, row) => sum + row.costEx, 0);
  const totalDiv = prices.divineToExalt > 0 ? totalEx / prices.divineToExalt : 0;
  return { totalEx, totalDiv, breakdown };
}

/** One catalog lookup for workbench consumption, route steps, and the shopping list. */
export function getCraftMaterialLabel(id: string, ctx: CraftDataContext, locale: Locale): string {
  if (id === cultivationCurrency.id) return t(locale, 'bench.cultivation');
  if (id === 'ArchitectsOrb') return uiText(locale, '建筑师宝珠', "Architect's Orb", '建築師寶珠');
  if (id === 'HinekorasLock') return uiText(locale, '辛格拉的发辫', "Hinekora's Lock", '辛格拉的髮辮');
  if (id === 'VaalInfuser') return uiText(locale, '瓦尔助能装置', 'Vaal Infuser', '瓦爾助能裝置');
  const material = [...AVERAGE_PRICES, ...ctx.meta.currencies, ...ctx.meta.omens, ...ctx.meta.bones, ...ctx.meta.catalysts, ...ctx.meta.fluxes, ...(ctx.meta.marks ?? [])].find((m) => m.id === id);
  if (material) return formatCraftText(locale === 'en' ? material.en : locale === 'zh-TW' ? material.zhTw : material.zh, locale);
  const reagent = anointReagents[id];
  if (reagent?.[locale]) return reagent[locale];
  // Accept both snake_case and PascalCase rune IDs in consumption entries.
  const runeId = id.replaceAll('_', '').toLowerCase();
  const rune = CRAFT_RUNE_CATALOG.find(r => r.en === id || r.id.replaceAll('_', '').toLowerCase() === runeId);
  if (rune) return formatCraftText(uiText(locale, rune.zh, rune.en, rune.zhTw), locale);
  const runeZh = lookupPoe2LegacyRuneName(id, 'zh-CN') ?? POE2_RUNE_ZH_CN_NAMES[id];
  if (typeof runeZh === 'string') {
    return formatCraftText(uiText(locale, runeZh, id, lookupPoe2LegacyRuneName(id, 'zh-TW') ?? runeZh), locale);
  }
  const essence = ctx.essenceById.get(id);
  if (essence) {
    return formatCraftText(
      locale === 'en'
        ? essence.en
        : locale === 'zh-TW'
          ? essence.zhTw ?? (essence.zh ? toTraditionalZh(essence.zh) : uiText(locale, '精髓', 'Essence', '精髓'))
          : essence.zh ?? '精髓',
      locale,
    );
  }
  const mod = ctx.modById.get(id.replace(/^alloy:/, ''));
  if (mod) return getCraftModLines(mod, locale).join(' / ');
  if (id === 'Verisium' || id.toLowerCase() === 'verisium') return uiText(locale, '维里西姆', 'Verisium', '維里西姆');
  if (id === 'reforge_marks' || /reforge.*mark|reforging.?bench/i.test(id)) return t(locale, 'craft.reforgeMarks');
  if (id.startsWith('essence:')) return uiText(locale, '精髓（均价）', 'Essence (average)', '精髓（均價）');
  if (id.startsWith('catalyst:')) return uiText(locale, '催化剂（均价）', 'Catalyst (average)', '催化劑（均價）');
  return uiText(locale, '其他材料', 'Other material', '其他材料');
}

// The first 13 Verisium Alloy currencies, grouped by their guaranteed effects.
// Keep the lookup usable with older craft metadata that lacks currency names.
const alloyFamilies = [
  ['Runic Alloy', '符文合金', '符文合金', ['MaximumRunicWard1', 'MaximumRunicWardPercent1', 'RunicWardRechargeRate1']],
  ['Adaptive Alloy', '适应合金', '適應合金', ['DamageAsExtraFireWhileMissingRunicWard1', 'DamageAsExtraFireTwoHandWhileMissingRunicWard1', 'AttackSpeedIfMissingWardRecently1']],
  ['Protective Alloy', '防护合金', '防護合金', ['RunicWardOnBlock1', 'RecoverRunicWardOnCharmUse1', 'MaximumRunicWardWeapon1']],
  ['Expansive Alloy', '扩张合金', '延展合金', ['RemnantPickupRange1', 'PresenceAreaOfEffect1', 'ManaCostEfficiency1', 'TemporaryMinionSkillLimit1']],
  ['Swift Alloy', '迅捷合金', '迅捷合金', ['CastSpeedGloves1', 'AttackSpeedRing1', 'TotemPlacementSpeed1']],
  ['Cyclonic Alloy', '旋风合金', '氣旋合金', ['ReducedSlowPotency1', 'SkillEffectDuration1', 'DamagingAilmentDuration1', 'ArchonDuration1']],
  ['Prismatic Alloy', '棱镜合金', '煥彩合金', ['ElementalPenetration1', 'AilmentMagnitude1', 'ExposureEffect1', 'MinionDamagingAilmentMagnitude1']],
  ['Mystic Alloy', '神秘合金', '秘能合金', ['SpellAreaOfEffect1', 'AttackAreaOfEffect1', 'SpiritOnBoots1', 'ChanceToChain1', 'MaximumElementalInfusions1']],
  ['Sovereign Alloy', '君王合金', '君主合金', ['EffectOfSocketedAugments1', 'LocalWardIncreasePercent1', 'EffectOfResistanceMods1']],
  ['Celestial Alloy', '天体合金', '星界合金', ['SpellLevelManaHybrid1', 'AccuracyCritChanceHybrid1']],
  ['Transcendent Alloy', '超越合金', '超凡合金', ['CastSpeedDamageAsExtraColdHybrid1', 'CastSpeedDamageAsExtraColdHybridOneHand1', 'AttributeIncreasedLocalPhysicalDamageHybrid1']],
  ["The Runebinder's Alloy", '缚符者合金', '符文縛者的合金', ['NaturesArchon1', 'ElementalSkillLimit1', 'PuppeteerStacks1', 'BallistaLimit1', 'MarkEffect']],
  ["The Runefather's Alloy", '符文之父的合金', '符文之父的合金', ['RetainGlory1', 'BellLimit1', 'MeleeStrikeRange1', 'LightningDamageIgnites1']],
] as const;

export function alloyCurrencyName(id: string, locale: Locale) {
  const currency = getCraftMetaForGame('poe2')?.alloyCurrencies?.find(c => c.mods.includes(id));
  if (currency) return uiText(locale, currency.zh, currency.en, currency.zhTw);
  const family = alloyFamilies.find(([, , , ids]) => ids.some(key => 'Alloy' + key === id));
  return family ? uiText(locale, family[1], family[0], family[2]) : uiText(locale, '维里西姆合金', 'Verisium Alloy', '維里西姆合金');
}

/** Guaranteed Essence effects usually have zero natural weight. Resolve them
 * by class, including shared natural tiers, before adding eligible Alloys. */
export function essencePoolPreview(state: CraftingItemState, ctx: CraftDataContext, side: 'ALL' | 'P' | 'S', minLevel: number) {
  const query: PoolQueryOptions = { pool: 'essence', minLevel, allowedSides: side === 'ALL' ? ['P', 'S'] : [side] };
  const tierWeight: Record<string, number> = { lesser: 1, normal: 2, greater: 3, perfect: 4, corrupted: 5 };
  const maxNumber = (mod: CompactItemModEntry) => {
    let best = 0;
    for (const line of mod.s) {
      for (const m of line.matchAll(/-?\d+(?:\.\d+)?/g)) best = Math.max(best, Math.abs(Number(m[0])));
    }
    return best;
  };
  const mods = new Map<string, { mod: CompactItemModEntry; tierScore: number }>();
  const record = (key: string, mod: CompactItemModEntry, tierScore: number) => {
    const prev = mods.get(key);
    if (!prev || tierScore > prev.tierScore) mods.set(key, { mod, tierScore });
  };
  const preview = { ...state, rarity: 'RARE' as const, prefixes: [], suffixes: [] };
  for (const essence of ctx.essences) {
    const score = tierWeight[essence.tier ?? ''] ?? 0;
    const resolved = resolveEssenceConcreteMod(essence, preview, ctx);
    if (resolved) {
      if (/^EssenceDisplayAttributes\d+$/i.test(resolved.mod.id)) {
        for (let idx = 0; idx < 3; idx++) {
          const choice = resolveEssenceConcreteMod(essence, preview, ctx, () => idx / 3);
          if (choice) record(`${choice.mod.id}:${choice.mod.g}`, { ...choice.mod, t: choice.side }, score);
        }
      } else {
        record(resolved.mod.id, { ...resolved.mod, t: resolved.side }, score);
      }
    }
    if (essence.id === 'CurrencyCorruptedEssenceAbyss') {
      const prefix = ctx.modById.get('EssenceAbyssPrefix');
      if (prefix) record(prefix.id, prefix, score);
    }
  }
  const tags = getActiveItemTags(state, ctx);
  for (const mod of ctx.mods) {
    if (mod.p === 'alloy' && evaluateModSpawnTag(mod, tags).canSpawn) record(mod.id, mod, 4);
  }
  const eligible = [...mods.values()]
    .filter(({ mod }) => mod.lv >= minLevel && mod.lv <= state.itemLevel && (side === 'ALL' || mod.t === side))
    .sort((a, b) => (b.mod.lv - a.mod.lv) || (b.tierScore - a.tierScore) || (maxNumber(b.mod) - maxNumber(a.mod)));
  const groups = new Map<string, number>();
  const report = buildPoolReport('essence', eligible.map(({ mod }) => {
    const rank = (groups.get(mod.g) ?? 0) + 1;
    groups.set(mod.g, rank);
    return { mod, side: mod.t === 'S' ? 'S' : 'P', tierRank: rank,
      baseWeight: 1, effectiveWeight: 1, confidence: 'unverified_1_0' };
  }));
  return { query, report };
}

export function getCraftModLines(mod: CompactItemModEntry, locale: Locale): string[] {
  const lines = locale === 'en' ? mod.s : locale === 'zh-TW' ? mod.stw ?? mod.sz?.map(line => toTraditionalZh(line)) : mod.sz;
  return (lines?.length ? lines : [uiText(locale, '词缀译文待补充', 'Modifier description unavailable', '詞綴譯文待補充')]).map((line) => formatCraftText(line, locale));
}

export function isGuidedSessionCompatible(
  session: { goal: { baseName: string; itemLevel: number } } | null | undefined,
  item: Pick<CraftingItemState, 'baseName' | 'itemLevel'> | null | undefined,
): boolean {
  return Boolean(
    session &&
      item &&
      item.baseName === session.goal.baseName &&
      item.itemLevel === session.goal.itemLevel,
  );
}

export function createGuidedBase(goal: CraftRouteGoal, route: SolvedCraftRoute, ctx: CraftDataContext): CraftingItemState | null {
  if (!ctx.bases[goal.baseName]) return null;
  const fracIdx = route.fracturedTargetIndex;
  const fracMeta = fracIdx !== undefined ? route.policy.targetMeta[fracIdx] : undefined;
  const fresh = createRouteBase(goal, ctx, fracMeta ? 'RARE' : 'NORMAL');
  if (fracIdx === undefined) return fresh;
  if (!fracMeta) return null;
  const { target } = fracMeta;
  const candidateGroups = target.groups?.length ? target.groups : [target.group];
  const pool = computePoolProbabilities(fresh, ctx, {
    pool: resolvePrimaryModPool(fresh.itemClass),
    minLevel: 0,
    ignoreSlotCapacity: true,
  });
  const grpList = target.side === 'P' ? pool.prefixGroups : pool.suffixGroups;
  const hitGrp = grpList.find(g => candidateGroups.includes(g.group) && g.tiers.some(t => t.tierRank <= target.maxTierRank));
  const bestTier = hitGrp?.tiers.find(t => t.tierRank <= target.maxTierRank);
  if (!bestTier) return null;
  const affixes = target.side === 'P' ? fresh.prefixes : fresh.suffixes;
  affixes.push(instantiateRolledMod(bestTier.mod, target.side, Math.random, {
    tierRank: bestTier.tierRank,
    isFractured: true,
  }));
  return fresh;
}

function solveSavedRoute(goal: CraftRouteGoal, ctx: CraftDataContext, prices: CraftPriceTable, strategyId?: SolvedCraftRoute['strategyId']) {
  const { routes } = solveCraftingRoutes(goal, ctx, prices);
  return routes.find(r => r.strategyId === strategyId) ?? routes.find(r => r.recommended) ?? routes[0];
}

export interface PreparedCraftPlan {
  plan: SavedCraftPlanRecord;
  item: CraftingItemState;
  session: { goal: CraftRouteGoal; route: SolvedCraftRoute } | null;
}

// Resolve the actual starter before asking to replace a build. Reuse it on Load so
// a shared route is solved (and any fractured starter rolled) exactly once.
export function prepareCraftPlan(plan: SavedCraftPlanRecord, ctx: CraftDataContext, prices: CraftPriceTable): PreparedCraftPlan | null {
  if (!Object.hasOwn(ctx.bases, plan.baseName)) return null;
  try {
    if (plan.mode === 'workbench') {
      if (plan.workbenchState?.baseName !== plan.baseName) return null;
      const item = normalizeCraftSockets(plan.workbenchState);
      return { plan, item, session: restoreGuidedSessionWithPrices(plan.guidedSession, item, ctx, prices) };
    }
    const goal = plan.goal;
    if (goal?.baseName !== plan.baseName || (goal.startingItem && !isGuidedSessionCompatible({ goal }, goal.startingItem))) return null;
    const route = solveSavedRoute(goal, ctx, prices, plan.routeSummary?.strategyId);
    if (!route) return null;
    const item = route.strategyId === 'current_item_start' ? goal.startingItem : createGuidedBase(goal, route, ctx);
    if (!item || !isGuidedSessionCompatible({ goal }, item)) return null;
    return { plan, item, session: { goal, route } };
  } catch { return null; }
}

export function restoreGuidedSessionWithPrices(
  ref: SavedCraftPlanRecord['guidedSession'], item: CraftingItemState, ctx: CraftDataContext, prices: CraftPriceTable,
) {
  if (!ref || !isGuidedSessionCompatible(ref, item)) return null;
  try {
    const route = solveSavedRoute(ref.goal, ctx, prices, ref.strategyId);
    return route ? { goal: ref.goal, route } : null;
  } catch {
    // A removed mod or obsolete strategy must not prevent recovery of the item.
    return null;
  }
}

type GuideCopy = readonly [title: string, description: string, hint: string];
const SYSTEM_GUIDES = {
  forgemark: [
    ['熔炉印记', '可标记魔法或稀有物品的词缀。标记渎灵词缀会立即清除渎灵标签，无需重铸或光明预兆即可再次渎灵。在重铸台揭示印记时才会重掷词缀。', '重铸后魔法物品仍为魔法物品。检查底材、物等和前后缀限制。破溃或已标记的词缀不可选。'],
    ['Forgemarks', 'Mark a modifier on a Magic or Rare item. Marking a Desecrated modifier immediately clears its tag, so you can Desecrate again without reforging or using an Omen of Light. Reveal the mark at the Reforging Bench to reroll the modifier.', 'Magic items stay Magic after reforging. Check the base, item level and modifier side. Fractured or already marked modifiers are ineligible.'],
    ['熔爐印記', '可標記魔法或稀有物品的詞綴。標記褻瀆詞綴會立即清除褻瀆標籤，無需重鑄或光明之兆即可再次褻瀆。在重鑄台揭示印記時才會重擲詞綴。', '重鑄後魔法物品仍為魔法物品。檢查基底、物等和前後綴限制。分裂或已標記的詞綴不可選。'],
  ],
  upgrading_forgemark: [
    ['升阶熔炉印记', '可在物品等级 ≤ 35 的魔法或稀有物品上标记可升阶的词缀，包括渎灵词缀。在重铸台揭示时，词缀可升至超出当前物品等级限制的阶级。', '重铸后魔法物品仍为魔法物品。破溃、已标记或已达最高阶的词缀不可选。'],
    ['Upgrading Forgemarks', 'On a Magic or Rare item (item level ≤ 35), mark an upgradable modifier, including a Desecrated one. The Reforging Bench can raise its tier beyond the usual item level limit.', 'Magic items stay Magic after reforging. Fractured, already marked or top-tier modifiers are ineligible.'],
    ['升階熔爐印記', '可在物品等級 ≤ 35 的魔法或稀有物品上標記可升階的詞綴，包括褻瀆詞綴。在重鑄台揭示時，詞綴可升至超出目前物品等級限制的階級。', '重鑄後魔法物品仍為魔法物品。分裂、已標記或已達最高階的詞綴不可選。'],
  ],
  bloodmark: [
    ['鲜血印记与鲜血词缀', '可标记魔法或稀有物品的一条后缀。标记渎灵后缀会立即清除渎灵标签，无需重铸或光明预兆即可再次渎灵。在重铸台揭示对应阵营的鲜血词缀。', '重铸后魔法物品仍为魔法物品。破溃、已标记或鲜血词缀不可选。鲜血词缀按均权模拟，实际概率未知。'],
    ['Bloodmarks & Bloodforged', 'Mark one suffix on a Magic or Rare item. Marking a Desecrated suffix immediately clears its tag, so you can Desecrate again without reforging or using an Omen of Light. Reveal a faction-specific Bloodforged suffix at the Reforging Bench.', 'Magic items stay Magic after reforging. Fractured, already marked or Bloodforged modifiers are ineligible. The simulator assumes equal Bloodforged weights. Actual odds are unknown.'],
    ['鮮血印記與鮮血詞綴', '可標記魔法或稀有物品的一條後綴。標記褻瀆後綴會立即清除褻瀆標籤，無需重鑄或光明之兆即可再次褻瀆。在重鑄台揭示對應陣營的鮮血詞綴。', '重鑄後魔法物品仍為魔法物品。分裂、已標記或鮮血詞綴不可選。鮮血詞綴按均權模擬，實際機率未知。'],
  ],
  refined_catalysts: [
    ['精炼催化剂（珠宝）', '精炼催化剂用于珠宝，提升对应标签词缀的品质；普通饰品催化剂用于戒指和项链。模拟器会按类别自动筛选。', '更换催化剂类型会改变品质标签；先检查品质上限与腐化状态，再决定是否消耗材料。'],
    ['Refined Catalysts (Jewels)', 'Refined Catalysts apply matching modifier quality to Jewels. Ordinary jewellery Catalysts apply to Rings and Amulets. The tray filters automatically by item class.', 'Changing Catalyst type changes the quality tag. Check the quality cap and corruption state before spending materials.'],
    ['精煉催化劑（珠寶）', '精煉催化劑用於珠寶，提升對應標籤詞綴的品質；普通飾品催化劑用於戒指和項鍊。模擬器會按類別自動篩選。', '更換催化劑類型會改變品質標籤；先檢查品質上限與腐化狀態，再決定是否消耗材料。'],
  ],
  alchemy_omens: [
    ['左旋 / 右旋点金预兆', '点金预兆随点金石触发：左旋使前缀数量最大化，右旋使后缀数量最大化；不是让全部词缀都落在同一侧。', '先激活预兆，再对普通物品使用点金石；仍受装备词缀位上限限制。'],
    ['Sinistral / Dextral Alchemy', 'Alchemy Omens trigger with an Orb of Alchemy: Sinistral maximises prefixes and Dextral maximises suffixes; they do not put every modifier on one side.', 'Activate before using Alchemy on a Normal item. Item affix capacities still apply.'],
    ['左旋 / 右旋點金預兆', '點金預兆隨點金石觸發：左旋使前綴數量最大化，右旋使後綴數量最大化；不是讓全部詞綴都落在同一側。', '先啟用預兆，再對普通物品使用點金石；仍受裝備詞綴位上限限制。'],
  ],
  coronation_omens: [
    ['左旋 / 右旋加冕预兆', '加冕预兆随富豪石触发，保留魔法物品的原有词缀：左旋新增前缀，右旋新增后缀。', '目标侧必须有空位；预兆在对应操作成功时消耗。'],
    ['Sinistral / Dextral Coronation', 'Coronation Omens trigger with a Regal Orb, keeping the Magic item’s existing modifiers: Sinistral adds a prefix and Dextral adds a suffix.', 'Leave an open slot on the selected side. The Omen is consumed by the matching successful action.'],
    ['左旋 / 右旋加冕預兆', '加冕預兆隨富豪石觸發，保留魔法物品的原有詞綴：左旋新增前綴，右旋新增後綴。', '目標側必須有空位；預兆在對應操作成功時消耗。'],
  ],
  greater_annulment: [
    ['强效剥离预兆', '配合剥离石一次移除两条可移除词缀；可结合方向预兆限制目标侧。', '可能同时失去两条核心词缀；检查非破溃候选数量与方向限制。'],
    ['Greater Annulment', 'Use with an Orb of Annulment to remove two eligible modifiers. Directional Omens can restrict the target side.', 'Two valuable modifiers may be lost at once. Check removable non-fractured candidates and side restrictions.'],
    ['強效剝離預兆', '配合剝離石一次移除兩條可移除詞綴；可結合方向預兆限制目標側。', '可能同時失去兩條核心詞綴；檢查非分裂候選數量與方向限制。'],
  ],
  blessed: [
    ['祝福预兆', '配合神圣石，仅重掷基底词缀数值，保留外延词缀数值。', '不会添加新的基底词缀；先确认物品有可重掷的基底数值。'],
    ['Blessed', 'Use with a Divine Orb to reroll implicit values only, preserving explicit modifier values.', 'Does not add an implicit. Check that the item has rerollable implicit values.'],
    ['祝福預兆', '配合神聖石，僅重擲固定詞綴數值，保留外延詞綴數值。', '不會添加新的固定詞綴；先確認物品有可重擲的固定數值。'],
  ],
  sanctification: [
    ['圣化预兆', '配合神圣石圣化物品，各条词缀分别获得 0.78–1.22 倍的圣化系数；卡片显示已圣化与各词缀系数。', '圣化可能降低数值，也会限制后续工艺；完成其他制作后再考虑。'],
    ['Sanctification', 'Use with a Divine Orb to Sanctify the item. Each modifier receives its own 0.78–1.22 multiplier, shown on the item card.', 'Sanctification can lower values and restrict further crafting. Finish other crafting first.'],
    ['聖化預兆', '配合神聖石聖化物品，各條詞綴分別獲得 0.78–1.22 倍的聖化係數；卡片顯示已聖化與各詞綴係數。', '聖化可能降低數值，也會限制後續工藝；完成其他製作後再考慮。'],
  ],
  putrefaction: [
    ['腐烂预兆', '使用深渊骸骨进行渎灵时触发，腐化物品并将未破溃的词缀替换为最多六条待揭示的渎灵词缀。', '腐化后仍可在灵魂之井依次揭示这些词缀。请先完成其他常规工艺。'],
    ['Omen of Putrefaction', 'Triggers with Abyssal Desecration Bones. Corrupts the item and replaces unfractured modifiers with up to six unrevealed Desecrated modifiers.', 'You can still reveal these modifiers in order at the Well of Souls after corruption. Finish other ordinary crafting first.'],
    ['腐敗之兆', '使用深淵骸骨進行褻瀆時觸發，腐化物品並將未分裂的詞綴替換為最多六條待揭示的褻瀆詞綴。', '腐化後仍可在靈魂之井依次揭示這些詞綴。請先完成其他常規工藝。'],
  ],
  corruption: [
    ['腐化预兆', '随瓦尔宝珠触发，移除「无变化」这一结果；并不保证得到想要的腐化基底词缀。', '仍可能出现其他不利结果；腐化前先完成品质、印记与其他工艺。'],
    ['Corruption', 'Triggers with a Vaal Orb and removes the do-nothing outcome. It does not guarantee a desired corrupted implicit.', 'Other unwanted outcomes remain possible. Complete quality, marks and other crafting before corrupting.'],
    ['腐化之兆', '隨瓦爾寶珠觸發，移除「無變化」這一結果；並不保證得到想要的腐化固定詞綴。', '仍可能出現其他不利結果；腐化前先完成品質、印記與其他工藝。'],
  ],
  vaal: [
    ['瓦尔宝珠', '腐化物品，可能改变词缀或获得腐化基底词缀；结果不是必定增强。可搭配腐化预兆。', '腐化通常会锁定常规制作；检查所有待揭示状态，完成其他工艺后再使用。'],
    ['Vaal Orb', 'Corrupts an item, potentially changing modifiers or granting corrupted implicits; an upgrade is not guaranteed. Can pair with the Omen of Corruption.', 'Corruption usually locks ordinary crafting. Resolve pending reveals and finish other crafting first.'],
    ['瓦爾寶珠', '腐化物品，可能改變詞綴或獲得腐化固定詞綴；結果不是必定增強。可搭配腐化之兆。', '腐化通常會鎖定常規製作；檢查所有待揭示狀態，完成其他工藝後再使用。'],
  ],
  runeforging: [
    ['合金与维金符文锻造', '合金以专属词缀替换可移除词缀，可联动结晶预兆控制移除侧。维金符文锻造仅展示当前底材可转换的目标底材。', '检查合金适用标签、互斥词缀族与空位；底材转换会改变可用工艺，不能任选任意底材。'],
    ['Alloy / Verisium Runeforging', 'Alloys replace eligible modifiers with exclusive modifiers; Crystallisation Omens can control the removed side. Verisium Runeforging lists only transformations supported by the current base.', 'Check Alloy tags, conflicting families and capacity. Base transformations change available crafts and cannot target arbitrary bases.'],
    ['合金與維里西姆符文鍛造', '合金以專屬詞綴替換可移除詞綴，可連動結晶預兆控制移除側。維里西姆符文鍛造僅展示目前基底可轉換的目標基底。', '檢查合金適用標籤、互斥詞綴族與空位；基底轉換會改變可用工藝，不能任選任意基底。'],
  ],
  desecration: [
    ['满词缀物品渎灵', '普通渎灵通常保留一条渎灵词缀；满词缀物品可通过替换可移除词缀进行渎灵，再于灵魂之井三选一揭示。腐烂预兆与不稳定渎灵另有例外。', '词缀已满不等于必定失败；检查目标侧是否有可替换词缀、骸骨类别与等级，以及待揭示队列。'],
    ['Full-item Desecration', 'Ordinary Desecration normally allows one Desecrated modifier. A full item can replace an eligible modifier, then reveal one of three options at the Well of Souls. Putrefaction and Unstable Desecration have separate exceptions.', 'A full item is not automatically ineligible. Check replaceable modifiers on the target side, bone category and level, and the pending reveal queue.'],
    ['滿詞綴物品褻瀆', '普通褻瀆通常保留一條褻瀆詞綴；滿詞綴物品可透過替換可移除詞綴進行褻瀆，再於靈魂之井三選一揭示。腐敗之兆與不穩定褻瀆另有例外。', '詞綴已滿不等於必定失敗；檢查目標側是否有可替換詞綴、骸骨類別與等級，以及待揭示佇列。'],
  ],
  abyssal_lord: [
    ['深渊领主印记', '深渊专属精髓赋予深渊领主印记。之后以渎灵替换该印记，可获得更高阶的揭示结果。', '它是特殊词缀，不等同于征服者熔炉印记；使用匹配装备类别的骸骨。'],
    ['Mark of the Abyssal Lord', 'The Abyss-specific Essence grants the Mark of the Abyssal Lord. Replacing that mark through Desecration upgrades the revealed modifier tier.', 'This special modifier is distinct from Conqueror Forgemarks. Use a bone matching the item category.'],
    ['深淵領主印記', '深淵專屬精髓賦予深淵領主印記。之後以褻瀆替換該印記，可獲得更高階的揭示結果。', '它是特殊詞綴，不等同於征服者熔爐印記；使用匹配裝備類別的骸骨。'],
  ],
  unstable_desecration: [
    ['不稳定渎灵（珠宝）', '珠宝可重复进行不稳定渎灵，卡片记录次数；随着重复次数增加，物品损毁风险上升。', '损毁会使物品无法继续制作；不要把重复尝试当作无风险重抽。先完成当前揭示。'],
    ['Unstable Desecration (Jewels)', 'Jewels can undergo repeated Unstable Desecration. The item card tracks the count; destruction risk increases with repeated attempts.', 'Destroyed items cannot be crafted further. Repeated attempts are not risk-free rerolls. Complete the current reveal first.'],
    ['不穩定褻瀆（珠寶）', '珠寶可重複進行不穩定褻瀆，卡片記錄次數；隨著重複次數增加，物品損毀風險上升。', '損毀會使物品無法繼續製作；不要把重複嘗試當作無風險重抽。先完成目前揭示。'],
  ],
  minimum_modifier_level: [
    ['最低词缀等级例外', '高阶、完美通货按最低词缀等级筛选阶级，而不是保证 T1。若某词缀族的最高阶仍低于下限，该族最高阶仍可出现。', '物等、底材适用标签、互斥词缀族与词缀位仍须满足；概率池中的阶级与权重来源需一起查看。'],
    ['Minimum Modifier Level exception', 'Greater and Perfect currencies filter tiers by Minimum Modifier Level rather than guaranteeing T1. If a family’s highest tier is below the cutoff, that highest tier remains eligible.', 'Item level, base tags, conflicting families and affix capacity still apply. Read tier eligibility together with the weight confidence badge.'],
    ['最低詞綴等級例外', '高階、完美通貨按最低詞綴等級篩選階級，而不是保證 T1。若某詞綴族的最高階仍低於下限，該族最高階仍可出現。', '物等、基底適用標籤、互斥詞綴族與詞綴位仍須滿足；機率池中的階級與權重來源需一起查看。'],
  ],
} as const satisfies Record<string, readonly [GuideCopy, GuideCopy, GuideCopy]>;

export type CraftingSystemGuideId = keyof typeof SYSTEM_GUIDES;
export const CRAFTING_SYSTEM_GUIDE_IDS = Object.keys(SYSTEM_GUIDES) as CraftingSystemGuideId[];

export function getCraftingSystemGuide(id: CraftingSystemGuideId, locale: Locale): { id: CraftingSystemGuideId; title: string; description: string; hint: string } {
  const copy = SYSTEM_GUIDES[id][locale === 'en' ? 1 : locale === 'zh-TW' ? 2 : 0];
  return { id, title: copy[0], description: copy[1], hint: copy[2] };
}

const NEW_OMEN_GUIDES: Record<string, CraftingSystemGuideId> = {
  OmenofSinistralAlchemy: 'alchemy_omens',
  OmenofDextralAlchemy: 'alchemy_omens',
  OmenofSinistralCoronation: 'coronation_omens',
  OmenofDextralCoronation: 'coronation_omens',
  OmenofGreaterAnnulment: 'greater_annulment',
  OmenoftheBlessed: 'blessed',
  OmenofSanctification: 'sanctification',
  OmenofPutrefaction: 'putrefaction',
  OmenofCorruption: 'corruption',
};


export type CraftGoalGroupOption = Omit<AvailableGoalGroupOption, 'origin'> & {
  origin: AvailableGoalGroupOption['origin'] | 'bloodforged' | 'alloy';
  /** Absolute best tier attainable at the chosen item level; lower tiers keep their real rank. */
  bestTierRank?: number;
};

/** Extend the picker without requiring a wider solver API; preserve the actual source pool. */
export function listCraftGuideGoalGroups(baseName: string, itemLevel: number, ctx: CraftDataContext): CraftGoalGroupOption[] {
  if (!ctx.bases[baseName]) return [];
  const existing: CraftGoalGroupOption[] = listAvailableGoalGroups(baseName, itemLevel, ctx);
  const base = ctx.bases[baseName];
  const tags = new Set([...(base.tags ?? base.craftTags ?? []), 'default']);
  const families = new Map<string, CompactItemModEntry[]>();
  for (const mod of ctx.mods) {
    const pool = modBelongsToPool(mod, 'bloodforged') ? 'bloodforged' : modBelongsToPool(mod, 'alloy') ? 'alloy' : undefined;
    if (!pool || (mod.t !== 'P' && mod.t !== 'S') || (pool === 'bloodforged' && mod.t !== 'S') || !evaluateModSpawnTag(mod, tags).canSpawn) continue;
    const key = `${pool}:${mod.t}:${mod.g}`;
    const family = families.get(key) ?? [];
    family.push(mod);
    families.set(key, family);
  }
  for (const [key, family] of families) {
    family.sort((a, b) => b.lv - a.lv || a.id.localeCompare(b.id));
    const bestTierIndex = family.findIndex((mod) => mod.lv <= itemLevel);
    if (bestTierIndex < 0) continue;
    const top = family[bestTierIndex]!;
    const origin = key.startsWith('bloodforged:') ? 'bloodforged' : 'alloy';
    if (existing.some((g) => g.origin === origin && g.side === top.t && g.group === top.g)) continue;
    existing.push({
      side: top.t as 'P' | 'S', group: top.g, origin, totalTiers: family.length,
      bestModId: top.id, bestModLevel: top.lv, bestWeight: 0, bestTierRank: bestTierIndex + 1,
      sampleEn: getCraftModLines(top, 'en').join(' / '),
      sampleZh: getCraftModLines(top, 'zh-CN').join(' / '),
      sampleZhTw: getCraftModLines(top, 'zh-TW').join(' / '),
    });
  }
  return existing;
}

export interface CraftBaseSearchResult {
  enName: string;
  entry: CraftDataContext['bases'][string];
  displayName: string;
  itemClass: string;
  itemClassLabel: string;
  inCurrentScope: boolean;
}

/**
 * Search PoE 2 crafting bases with clean display names (never gluing `(Lv.xx)` onto base names).
 * - Empty query: stays scoped to the currently chosen category/slot filter.
 * - Non-empty query: searches globally across all bases by EN / ZH-CN / ZH-TW names AND localized item class,
 *   ranking exact/prefix and current-scope matches first.
 */
export function searchCraftBases(
  ctx: CraftDataContext,
  locale: Locale,
  query: string,
  matchesCurrentScope: (itemClass: string) => boolean,
  limit = 120,
): CraftBaseSearchResult[] {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const scored: Array<{ result: CraftBaseSearchResult; rank: number; reqLevel: number }> = [];

  for (const [enName, entry] of Object.entries(ctx.bases)) {
    const itemClass = entry.itemClass ?? entry.itemType ?? '';
    if (!itemClass) continue;
    const inCurrentScope = matchesCurrentScope(itemClass);
    if (tokens.length === 0 && !inCurrentScope) continue;

    const extra = ctx.meta.extraBases?.[enName];
    const zhName = lookupBaseNameZh(enName, 'poe2') ?? extra?.zh ?? enName;
    const twName = lookupBaseNameZhTw(enName, 'poe2') ?? extra?.zhTw ?? toTraditionalZh(zhName);
    const displayName = locale === 'en' ? enName : locale === 'zh-TW' ? twName : zhName;
    const itemClassLabel = formatItemClassLabel(itemClass, locale);

    let rank = inCurrentScope ? 0 : 10;
    if (tokens.length > 0) {
      const enLower = enName.toLowerCase();
      const zhLower = zhName.toLowerCase();
      const twLower = twName.toLowerCase();
      const clsEnLower = itemClass.toLowerCase();
      const clsZhLower = formatItemClassLabel(itemClass, 'zh-CN').toLowerCase();
      const clsTwLower = formatItemClassLabel(itemClass, 'zh-TW').toLowerCase();
      const haystack = `${enLower} ${zhLower} ${twLower} ${clsEnLower} ${clsZhLower} ${clsTwLower}`;
      if (!tokens.every((tok) => haystack.includes(tok))) continue;

      const joined = tokens.join(' ');
      const primary = displayName.toLowerCase();
      if (primary === joined || enLower === joined || zhLower === joined || twLower === joined) {
        rank = inCurrentScope ? 0 : 1;
      } else if (primary.startsWith(joined) || enLower.startsWith(joined) || zhLower.startsWith(joined) || twLower.startsWith(joined)) {
        rank = inCurrentScope ? 2 : 3;
      } else if (primary.includes(joined) || enLower.includes(joined) || zhLower.includes(joined) || twLower.includes(joined)) {
        rank = inCurrentScope ? 4 : 5;
      } else {
        rank = inCurrentScope ? 6 : 7;
      }
    }

    scored.push({
      result: { enName, entry, displayName, itemClass, itemClassLabel, inCurrentScope },
      rank,
      reqLevel: entry.req?.level ?? 0,
    });
  }

  scored.sort(
    (a, b) =>
      a.rank - b.rank ||
      b.reqLevel - a.reqLevel ||
      a.result.displayName.localeCompare(b.result.displayName),
  );
  return scored.slice(0, limit).map((s) => s.result);
}

export interface CraftItemIconSpec {
  slotHint: EquipmentSlotId | 'Jewel';
  cardWidth: number;
  cardHeight: number;
}

/**
 * Resolve the `<ItemIcon>` slot hint and authentic inventory-proportioned card frame
 * dimensions for any PoE 2 craftable item class.
 */
export function getCraftItemIconSpec(
  itemClass?: string,
  fallbackSlot: EquipmentSlotId = 'Weapon 1',
): CraftItemIconSpec {
  const cls = (itemClass ?? '').trim();
  if (cls === 'Jewel') return { slotHint: 'Jewel', cardWidth: 68, cardHeight: 68 };
  if (cls === 'Ring') return { slotHint: 'Ring 1', cardWidth: 68, cardHeight: 68 };
  if (cls === 'Amulet') return { slotHint: 'Amulet', cardWidth: 68, cardHeight: 68 };
  if (cls === 'Charm') return { slotHint: 'Charm 1', cardWidth: 68, cardHeight: 68 };
  if (cls === 'Belt') return { slotHint: 'Belt', cardWidth: 108, cardHeight: 58 };
  if (cls === 'Life Flask' || cls === 'Mana Flask' || cls === 'Flask') {
    return { slotHint: 'Flask 1', cardWidth: 68, cardHeight: 104 };
  }
  if (cls === 'Helmet') return { slotHint: 'Helmet', cardWidth: 84, cardHeight: 84 };
  if (cls === 'Gloves') return { slotHint: 'Gloves', cardWidth: 84, cardHeight: 84 };
  if (cls === 'Boots') return { slotHint: 'Boots', cardWidth: 84, cardHeight: 84 };
  if (cls === 'Focus' || cls === 'Buckler') return { slotHint: 'Weapon 2', cardWidth: 84, cardHeight: 84 };
  if (isShieldItemType(cls) || cls === 'Quiver') return { slotHint: 'Weapon 2', cardWidth: 84, cardHeight: 112 };
  if (cls === 'Body Armour') return { slotHint: 'Body Armour', cardWidth: 88, cardHeight: 116 };
  if (
    cls === 'Wand' ||
    cls === 'Sceptre' ||
    cls === 'Dagger' ||
    cls === 'Claw' ||
    cls === 'Flail' ||
    cls === 'One Hand Mace' ||
    cls === 'One Hand Sword' ||
    cls === 'One Hand Axe' ||
    cls === 'Spear'
  ) {
    return { slotHint: 'Weapon 1', cardWidth: 74, cardHeight: 106 };
  }
  if (
    cls === 'Bow' ||
    cls === 'Crossbow' ||
    cls === 'Staff' ||
    cls === 'Warstaff' ||
    cls === 'Quarterstaff' ||
    cls === 'Two Hand Mace' ||
    cls === 'Two Hand Sword' ||
    cls === 'Two Hand Axe' ||
    cls === 'Trap' ||
    cls === 'Talisman'
  ) {
    return { slotHint: 'Weapon 1', cardWidth: 88, cardHeight: 116 };
  }
  if (cls === 'Limb') return { slotHint: 'Gloves', cardWidth: 84, cardHeight: 84 };
  return { slotHint: fallbackSlot, cardWidth: 82, cardHeight: 106 };
}

export function matchesCraftGuideOmenQuery(
  omen: CraftOmenDef,
  locale: Locale,
  query: string,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const info = getOmenTriggerAndBrief(omen, locale);
  const hay = `${omen.en} ${omen.zh} ${omen.zhTw} ${omen.descEn} ${omen.descZh} ${omen.descZhTw} ${info.triggerLabel} ${info.briefEffect} ${info.proTip ?? ''}`.toLowerCase();
  return hay.includes(q);
}

export interface CraftingReferenceComboCopy {
  precisionRepairTitle: string;
  abyssResetTitle: string;
  abyssResetBody: string;
  jewelleryTripleTitle: string;
  perfectEssenceTitle: string;
  perfectEssenceBody: string;
  referencedOmenIds: readonly string[];
  referencedOmenNames: readonly string[];
}

const REFERENCE_COMBO_OMEN_IDS = [
  'OmenofWhittling',
  'OmenofSinistralErasure',
  'OmenofDextralErasure',
  'OmenofLight',
  'OmenofCatalysingExaltation',
  'OmenofSinistralExaltation',
  'OmenofDextralExaltation',
  'OmenofGreaterExaltation',
  'OmenofSinistralCrystallisation',
  'OmenofDextralCrystallisation',
] as const;

export function getCraftingReferenceComboCopy(
  omens: readonly CraftOmenDef[],
  locale: Locale,
): CraftingReferenceComboCopy {
  const omenName = (id: string): string => {
    const found = omens.find((o) => o.id === id);
    if (!found) return id;
    return formatCraftText(
      locale === 'en' ? found.en : locale === 'zh-TW' ? found.zhTw : found.zh,
      locale,
    );
  };

  const whittling = omenName('OmenofWhittling');
  const sinistralErasure = omenName('OmenofSinistralErasure');
  const dextralErasure = omenName('OmenofDextralErasure');
  const light = omenName('OmenofLight');
  const catalysing = omenName('OmenofCatalysingExaltation');
  const sinistralExalt = omenName('OmenofSinistralExaltation');
  const dextralExalt = omenName('OmenofDextralExaltation');
  const greaterExalt = omenName('OmenofGreaterExaltation');
  const sinistralCrystal = omenName('OmenofSinistralCrystallisation');
  const dextralCrystal = omenName('OmenofDextralCrystallisation');

  return {
    precisionRepairTitle: uiText(
      locale,
      `② 精准修装：${whittling} + ${sinistralErasure} / ${dextralErasure} + 高阶/完美混沌石`,
      `② Precision Repair: ${whittling} + ${sinistralErasure} / ${dextralErasure} + Chaos`,
      `② 精準修裝：${whittling} + ${sinistralErasure} / ${dextralErasure} + 高階/完美混沌石`,
    ),
    abyssResetTitle: uiText(
      locale,
      `③ 深渊无损重做：${light} + 剥离石`,
      `③ Safe Abyss Reset: ${light} + Orb of Annulment`,
      `③ 深淵無損重做：${light} + 剝離石`,
    ),
    abyssResetBody: uiText(
      locale,
      `灵魂之井三选一没出核心词缀？激活【${light}】点剥离石，只会精确擦除那条深渊渎灵词缀，随后可再次打入骸骨重抽。`,
      `Bad Well of Souls reveal? ${light} + Annulment removes ONLY the Desecrated mod with zero risk to your regular affixes.`,
      `靈魂之井三選一沒出核心詞綴？啟用【${light}】點剝離石，只會精確擦除那條深淵褻瀆詞綴，隨後可再次打入骸骨重抽。`,
    ),
    jewelleryTripleTitle: uiText(
      locale,
      `④ 饰品三联爆发：+20% 催化剂 + ${catalysing} + ${sinistralExalt} / ${dextralExalt} + ${greaterExalt}`,
      `④ Jewellery Triple Stack: +20% Catalyst + ${catalysing} + ${sinistralExalt} / ${dextralExalt} + ${greaterExalt}`,
      `④ 飾品三聯爆發：+20% 催化劑 + ${catalysing} + ${sinistralExalt} / ${dextralExalt} + ${greaterExalt}`,
    ),
    perfectEssenceTitle: uiText(
      locale,
      '完美 / 腐化精髓 → 只能点【稀有黄装】（可配结晶预兆）',
      'Perfect / Corrupted Essences → Rare Items Only (+ Crystallisation)',
      '完美 / 腐化精髓 → 只能點【稀有黃裝】（可配結晶之兆）',
    ),
    perfectEssenceBody: uiText(
      locale,
      `相当于「定向混沌置换」：随机移除黄装上 1 条非破溃词缀并植入 T0/专属精髓词缀。激活【${sinistralCrystal}】或【${dextralCrystal}】可限定只移除前缀或只移除后缀！`,
      `Removes 1 random non-fractured mod on a Rare item and implants the Perfect/Corrupted Essence mod. Pair with ${sinistralCrystal} or ${dextralCrystal} to restrict removal to Prefix or Suffix!`,
      `相當於「定向混沌置換」：隨機移除黃裝上 1 條非破裂詞綴並植入 T0/專屬精髓詞綴。啟用【${sinistralCrystal}】或【${dextralCrystal}】可限定只移除前綴或只移除後綴！`,
    ),
    referencedOmenIds: REFERENCE_COMBO_OMEN_IDS,
    referencedOmenNames: REFERENCE_COMBO_OMEN_IDS.map((id) => omenName(id)),
  };
}

import type { Poe1ConquerorInfluence, Poe1CurrencyId, Poe1EldritchCurrencyId, Poe1FossilDef, Poe1HarvestTag, Poe1InfluenceType } from './types.js';

export const POE1_INFLUENCE_LABELS: Record<Poe1InfluenceType, { en: string; zh: string; zhTw: string }> = {
  shaper: { en: 'Shaper', zh: '塑界者', zhTw: '塑界者' },
  elder: { en: 'Elder', zh: '裂界者', zhTw: '尊師' },
  crusader: { en: 'Crusader', zh: '圣战者', zhTw: '聖戰軍王' },
  warlord: { en: 'Warlord', zh: '督军', zhTw: '總督軍' },
  hunter: { en: 'Hunter', zh: '狩猎者', zhTw: '狩獵者' },
  redeemer: { en: 'Redeemer', zh: '救赎者', zhTw: '救贖者' },
};

export const POE1_CURRENCY_DEFS: readonly {
  id: Poe1CurrencyId;
  en: string;
  zh: string;
  zhTw: string;
  descEn: string;
  descZh: string;
  descZhTw: string;
}[] = [
  { id: 'transmute', en: 'Orb of Transmutation', zh: '蜕变石', zhTw: '蛻變石', descEn: 'Upgrades a Normal item to Magic (1–2 mods).', descZh: '将普通物品升级为魔法物品（1–2 条词缀）。', descZhTw: '將普通物品升級為魔法物品（1–2 條詞綴）。' },
  { id: 'augment', en: 'Orb of Augmentation', zh: '增幅石', zhTw: '增幅石', descEn: 'Adds a modifier to a 1-mod Magic item.', descZh: '为仅有 1 条词缀的魔法物品添加 1 条新词缀。', descZhTw: '為僅有 1 條詞綴的魔法物品添加 1 條新詞綴。' },
  { id: 'alteration', en: 'Orb of Alteration', zh: '改造石', zhTw: '改造石', descEn: 'Reforges a Magic item with 1–2 new random modifiers.', descZh: '重铸魔法物品为 1–2 条随机新词缀。', descZhTw: '重鑄魔法物品為 1–2 條隨機新詞綴。' },
  { id: 'regal', en: 'Regal Orb', zh: '富豪石', zhTw: '富豪石', descEn: 'Upgrades a Magic item to Rare and adds 1 modifier.', descZh: '将魔法物品升级为稀有物品并新增 1 条词缀。', descZhTw: '將魔法物品升級為稀有物品並新增 1 條詞綴。' },
  { id: 'alchemy', en: 'Orb of Alchemy', zh: '点金石', zhTw: '點金石', descEn: 'Upgrades a Normal item to Rare (4–6 modifiers).', descZh: '将普通物品升级为稀有物品（4–6 条词缀）。', descZhTw: '將普通物品升級為稀有物品（4–6 條詞綴）。' },
  { id: 'scour', en: 'Orb of Scouring', zh: '重铸石', zhTw: '重鑄石', descEn: 'Removes all modifiable affixes (respects Prefixes/Suffixes Cannot Be Changed & Fractured).', descZh: '清除可移除词缀（遵循锁前/锁后工艺与分裂锁定）。', descZhTw: '清除可移除詞綴（遵循鎖前/鎖後工藝與分裂鎖定）。' },
  { id: 'chaos', en: 'Chaos Orb', zh: '混沌石', zhTw: '混沌石', descEn: 'Reforges a Rare item with 4–6 random modifiers (respects lock metamods).', descZh: '重铸稀有物品为 4–6 条新词缀（遵循锁前/锁后工艺）。', descZhTw: '重鑄稀有物品為 4–6 條新詞綴（遵循鎖前/鎖後工藝）。' },
  { id: 'exalt', en: 'Exalted Orb', zh: '崇高石', zhTw: '崇高石', descEn: 'Adds 1 random modifier to a Rare item (respects Cannot roll Attack/Caster).', descZh: '为稀有物品新增 1 条随机词缀（遵循无法骰出攻击/法术）。', descZhTw: '為稀有物品新增 1 條隨機詞綴（遵循無法骰出攻擊/法術）。' },
  { id: 'annul', en: 'Orb of Annulment', zh: '剥离石', zhTw: '剝離石', descEn: 'Removes 1 random modifier (respects lock & Cannot roll metamods).', descZh: '随机移除 1 条词缀（遵循锁前/锁后与无法骰出工艺）。', descZhTw: '隨機移除 1 條詞綴（遵循鎖前/鎖後與無法骰出工藝）。' },
  { id: 'divine', en: 'Divine Orb', zh: '神圣石', zhTw: '神聖石', descEn: 'Randomises numerical values of explicit modifiers (respects lock metamods).', descZh: '重掷未锁定外延词缀的数值区间。', descZhTw: '重擲未鎖定外延詞綴的數值區間。' },
  { id: 'blessed', en: 'Blessed Orb', zh: '祝福石', zhTw: '祝福石', descEn: 'Randomises numerical values of implicit modifiers.', descZh: '重掷物品基底固定词缀的数值。', descZhTw: '重擲物品基底固定詞綴的數值。' },
  { id: 'fracture', en: 'Fracturing Orb', zh: '破裂石', zhTw: '破裂石', descEn: 'Locks 1 random modifier permanently on a 4+ mod uninfluenced Rare item.', descZh: '在无势力且至少 4 条词缀的稀有物品上永久分裂锁定 1 条词缀。', descZhTw: '在無勢力且至少 4 條詞綴的稀有物品上永久分裂鎖定 1 條詞綴。' },
  { id: 'veiled_orb', en: 'Veiled Orb', zh: '隐匿宝珠', zhTw: '隱匿寶珠', descEn: 'Removes 1 random modifier and unveils 3 Veiled choices (respects lock metamods).', descZh: '移除 1 条可移除词缀并触发 3 选 1 隐匿揭露（遵循锁前/锁后）。', descZhTw: '移除 1 條可移除詞綴並觸發 3 選 1 隱匿揭露（遵循鎖前/鎖後）。' },
  { id: 'vaal', en: 'Vaal Orb', zh: '瓦尔宝珠', zhTw: '瓦爾寶珠', descEn: 'Unpredictably corrupts the item (corrupted implicit, no change, or brick rare).', descZh: '腐化物品，可能赋予瓦尔基底、无变化或砖化重铸。', descZhTw: '腐化物品，可能賦予瓦爾基底、無變化或磚化重鑄。' },
];

export const POE1_CONQUEROR_EXALT_DEFS: readonly {
  id: `${Poe1ConquerorInfluence}_exalt`;
  influence: Poe1ConquerorInfluence;
  en: string;
  zh: string;
  zhTw: string;
  descEn: string;
  descZh: string;
  descZhTw: string;
}[] = [
  { id: 'crusader_exalt', influence: 'crusader', en: "Crusader's Exalted Orb", zh: '圣战者的崇高石', zhTw: '聖戰軍王的崇高石', descEn: 'Adds Crusader influence and a new Crusader modifier to an uninfluenced Rare item.', descZh: '为无势力稀有物品赋予圣战者势力并新增 1 条圣战者词缀。', descZhTw: '為無勢力稀有物品賦予聖戰軍王勢力並新增 1 條聖戰軍王詞綴。' },
  { id: 'warlord_exalt', influence: 'warlord', en: "Warlord's Exalted Orb", zh: '督军的崇高石', zhTw: '總督軍的崇高石', descEn: 'Adds Warlord influence and a new Warlord modifier to an uninfluenced Rare item.', descZh: '为无势力稀有物品赋予督军势力并新增 1 条督军词缀。', descZhTw: '為無勢力稀有物品賦予總督軍勢力並新增 1 條總督軍詞綴。' },
  { id: 'hunter_exalt', influence: 'hunter', en: "Hunter's Exalted Orb", zh: '狩猎者的崇高石', zhTw: '狩獵者的崇高石', descEn: 'Adds Hunter influence and a new Hunter modifier to an uninfluenced Rare item.', descZh: '为无势力稀有物品赋予狩猎者势力并新增 1 条狩猎者词缀。', descZhTw: '為無勢力稀有物品賦予狩獵者勢力並新增 1 條狩獵者詞綴。' },
  { id: 'redeemer_exalt', influence: 'redeemer', en: "Redeemer's Exalted Orb", zh: '救赎者的崇高石', zhTw: '救贖者的崇高石', descEn: 'Adds Redeemer influence and a new Redeemer modifier to an uninfluenced Rare item.', descZh: '为无势力稀有物品赋予救赎者势力并新增 1 条救赎者词缀。', descZhTw: '為無勢力稀有物品賦予救贖者勢力並新增 1 條救贖者詞綴。' },
];

export const POE1_ELDRITCH_CURRENCY_DEFS: readonly {
  id: Poe1EldritchCurrencyId;
  en: string;
  zh: string;
  zhTw: string;
  descEn: string;
  descZh: string;
  descZhTw: string;
}[] = [
  { id: 'eldritch_chaos', en: 'Eldritch Chaos Orb', zh: '古灵混沌石', zhTw: '古靈混沌石', descEn: 'Reforges Prefixes if Exarch is dominant, or Suffixes if Eater is dominant.', descZh: '炙阳主导时重铸前缀，灭界主导时重铸后缀。', descZhTw: '熾陽主導時重鑄前綴，滅界主導時重鑄後綴。' },
  { id: 'eldritch_exalt', en: 'Eldritch Exalted Orb', zh: '古灵崇高石', zhTw: '古靈崇高石', descEn: 'Adds a Prefix if Exarch is dominant, or a Suffix if Eater is dominant.', descZh: '炙阳主导时新增 1 条前缀，灭界主导时新增 1 条后缀。', descZhTw: '熾陽主導時新增 1 條前綴，滅界主導時新增 1 條後綴。' },
  { id: 'eldritch_annul', en: 'Eldritch Orb of Annulment', zh: '古灵剥离石', zhTw: '古靈剝離石', descEn: 'Removes a Prefix if Exarch is dominant, or a Suffix if Eater is dominant.', descZh: '炙阳主导时移除 1 条前缀，灭界主导时移除 1 条后缀。', descZhTw: '熾陽主導時移除 1 條前綴，滅界主導時移除 1 條後綴。' },
  { id: 'orb_of_conflict', en: 'Orb of Conflict', zh: '冲突宝珠', zhTw: '衝突寶珠', descEn: 'Raises one Eldritch implicit tier and lowers the other (up to Exceptional T6).', descZh: '随机提升一侧古灵基底阶位（最高 T6 卓越）并降低另一侧。', descZhTw: '隨機提升一側古靈基底階位（最高 T6 卓越）並降低另一側。' },
];

export const POE1_HARVEST_TAGS: readonly { id: Poe1HarvestTag; en: string; zh: string; zhTw: string }[] = [
  { id: 'life', en: 'Life', zh: '生命', zhTw: '生命' },
  { id: 'defences', en: 'Defences', zh: '防御', zhTw: '防禦' },
  { id: 'physical', en: 'Physical', zh: '物理', zhTw: '物理' },
  { id: 'fire', en: 'Fire', zh: '火焰', zhTw: '火焰' },
  { id: 'cold', en: 'Cold', zh: '冰霜', zhTw: '冰冷' },
  { id: 'lightning', en: 'Lightning', zh: '闪电', zhTw: '閃電' },
  { id: 'chaos', en: 'Chaos', zh: '混沌', zhTw: '混沌' },
  { id: 'attack', en: 'Attack', zh: '攻击', zhTw: '攻擊' },
  { id: 'caster', en: 'Caster', zh: '法术', zhTw: '法術' },
  { id: 'speed', en: 'Speed', zh: '速度', zhTw: '速度' },
  { id: 'critical', en: 'Critical', zh: '暴击', zhTw: '暴擊' },
];

export const POE1_FOSSIL_DEFS: readonly Poe1FossilDef[] = [
  { id: 'Pristine', en: 'Pristine Fossil', zh: '原始化石', zhTw: '原始化石', moreTags: ['life'], noTags: ['defences'], moreMultiplier: 10, descEn: 'More Life modifiers (10×), No Defence modifiers.', descZh: '更多生命词缀（10×），无防御词缀。', descZhTw: '更多生命詞綴（10×），無防禦詞綴。' },
  { id: 'Dense', en: 'Dense Fossil', zh: '致密化石', zhTw: '緻密化石', moreTags: ['defences'], noTags: ['life'], moreMultiplier: 10, descEn: 'More Defence modifiers (10×), No Life modifiers.', descZh: '更多防御词缀（10×），无生命词缀。', descZhTw: '更多防禦詞綴（10×），無生命詞綴。' },
  { id: 'Scorched', en: 'Scorched Fossil', zh: '炽炎化石', zhTw: '熾炎化石', moreTags: ['fire'], noTags: ['cold'], moreMultiplier: 10, descEn: 'More Fire modifiers (10×), No Cold modifiers.', descZh: '更多火焰词缀（10×），无冰霜词缀。', descZhTw: '更多火焰詞綴（10×），無冰冷詞綴。' },
  { id: 'Frigid', en: 'Frigid Fossil', zh: '冰冷化石', zhTw: '冰冷化石', moreTags: ['cold'], noTags: ['fire'], moreMultiplier: 10, descEn: 'More Cold modifiers (10×), No Fire modifiers.', descZh: '更多冰霜词缀（10×），无火焰词缀。', descZhTw: '更多冰冷詞綴（10×），無火焰詞綴。' },
  { id: 'Metallic', en: 'Metallic Fossil', zh: '金属化石', zhTw: '金屬化石', moreTags: ['lightning'], noTags: ['physical'], moreMultiplier: 10, descEn: 'More Lightning modifiers (10×), No Physical modifiers.', descZh: '更多闪电词缀（10×），无物理词缀。', descZhTw: '更多閃電詞綴（10×），無物理詞綴。' },
  { id: 'Aberrant', en: 'Aberrant Fossil', zh: '畸变化石', zhTw: '畸變化石', moreTags: ['chaos'], noTags: ['lightning'], moreMultiplier: 10, descEn: 'More Chaos modifiers (10×), No Lightning modifiers.', descZh: '更多混沌词缀（10×），无闪电词缀。', descZhTw: '更多混沌詞綴（10×），無閃電詞綴。' },
  { id: 'Jagged', en: 'Jagged Fossil', zh: '锯齿化石', zhTw: '鋸齒化石', moreTags: ['physical'], noTags: ['chaos'], moreMultiplier: 10, descEn: 'More Physical modifiers (10×), No Chaos modifiers.', descZh: '更多物理词缀（10×），无混沌词缀。', descZhTw: '更多物理詞綴（10×），無混沌詞綴。' },
  { id: 'Serrated', en: 'Serrated Fossil', zh: '狼牙化石', zhTw: '狼牙化石', moreTags: ['attack'], noTags: ['caster'], moreMultiplier: 10, descEn: 'More Attack modifiers (10×), No Caster modifiers.', descZh: '更多攻击词缀（10×），无法术词缀。', descZhTw: '更多攻擊詞綴（10×），無法術詞綴。' },
  { id: 'Aetheric', en: 'Aetheric Fossil', zh: '以太化石', zhTw: '以太化石', moreTags: ['caster'], noTags: ['attack'], moreMultiplier: 10, descEn: 'More Caster modifiers (10×), No Attack modifiers.', descZh: '更多法术词缀（10×），无攻击词缀。', descZhTw: '更多法術詞綴（10×），無攻擊詞綴。' },
  { id: 'Shuddering', en: 'Shuddering Fossil', zh: '震颤化石', zhTw: '震顫化石', moreTags: ['speed'], noTags: ['mana'], moreMultiplier: 10, descEn: 'More Speed modifiers (10×), No Mana modifiers.', descZh: '更多速度词缀（10×），无魔力词缀。', descZhTw: '更多速度詞綴（10×），無魔力詞綴。' },
  { id: 'Lucent', en: 'Lucent Fossil', zh: '明晰化石', zhTw: '明晰化石', moreTags: ['mana'], noTags: ['speed'], moreMultiplier: 10, descEn: 'More Mana modifiers (10×), No Speed modifiers.', descZh: '更多魔力词缀（10×），无速度词缀。', descZhTw: '更多魔力詞綴（10×），無速度詞綴。' },
  { id: 'Deft', en: 'Deft Fossil', zh: '灵巧化石', zhTw: '靈巧化石', moreTags: ['critical'], noTags: ['attribute'], moreMultiplier: 10, descEn: 'More Critical modifiers (10×), No Attribute modifiers.', descZh: '更多暴击词缀（10×），无属性词缀。', descZhTw: '更多暴擊詞綴（10×），無屬性詞綴。' },
  { id: 'Fundamental', en: 'Fundamental Fossil', zh: '根本化石', zhTw: '根本化石', moreTags: ['attribute'], noTags: ['critical'], moreMultiplier: 10, descEn: 'More Attribute modifiers (10×), No Critical modifiers.', descZh: '更多属性词缀（10×），无暴击词缀。', descZhTw: '更多屬性詞綴（10×），無暴擊詞綴。' },
  { id: 'Corroded', en: 'Corroded Fossil', zh: '腐蚀化石', zhTw: '腐蝕化石', moreTags: ['poison', 'bleed', 'ailment'], noTags: ['elemental'], moreMultiplier: 10, descEn: 'More Poison/Bleeding modifiers (10×), No Elemental modifiers.', descZh: '更多中毒/流血词缀（10×），无元素词缀。', descZhTw: '更多中毒/流血詞綴（10×），無元素詞綴。' },
  { id: 'Bound', en: 'Bound Fossil', zh: '绑定化石', zhTw: '綁定化石', moreTags: ['minion', 'aura', 'curse'], noTags: [], moreMultiplier: 10, descEn: 'More Minion, Aura and Curse modifiers (10×).', descZh: '更多召唤生物、光环与诅咒词缀（10×）。', descZhTw: '更多召喚生物、光環與詛咒詞綴（10×）。' },
  { id: 'Prismatic', en: 'Prismatic Fossil', zh: '棱光化石', zhTw: '稜光化石', moreTags: ['elemental'], noTags: ['poison', 'bleed'], moreMultiplier: 10, descEn: 'More Elemental modifiers (10×), No Poison or Bleeding modifiers.', descZh: '更多元素词缀（10×），无中毒或流血词缀。', descZhTw: '更多元素詞綴（10×），無中毒或流血詞綴。' },
];

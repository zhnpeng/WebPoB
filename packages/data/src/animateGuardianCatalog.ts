import type { Build, EquipmentSlotId, GemInstance, ItemSetSpec, LocalizedText } from '@webpob/core';

export type Poe1AnimateGuardianSlot = 'weapon' | 'helmet' | 'body' | 'gloves' | 'boots';

export type Poe1AnimateGuardianExclusiveGroup =
  | 'weapon'
  | 'helmet'
  | 'body'
  | 'gloves_debuff'
  | 'gloves_exposure'
  | 'boots';

export const POE1_ANIMATE_GUARDIAN_EQUIP_SLOTS: readonly EquipmentSlotId[] = [
  'Weapon 1',
  'Weapon 2',
  'Helmet',
  'Body Armour',
  'Gloves',
  'Boots',
];

export interface Poe1AnimateGuardianPreset {
  id: string;
  slot: Poe1AnimateGuardianSlot;
  /** Presets sharing an `exclusiveGroup` replace each other when toggled ON (e.g. one Weapon / one Helmet). */
  exclusiveGroup: Poe1AnimateGuardianExclusiveGroup;
  /** Additional exclusive groups blocked by this item (e.g. Unique gloves cannot carry Eldritch Exposure implicits). */
  blocksExclusiveGroups?: readonly Poe1AnimateGuardianExclusiveGroup[];
  /** Canonical PoB English item name when representing a specific unique item (used to dedupe with bound ItemSets). */
  canonicalItemName?: string;
  name: LocalizedText;
  summary: LocalizedText;
  searchKeywords: string[];
  tags: readonly ('offence' | 'defence' | 'utility')[];
}

export const POE1_ANIMATE_GUARDIAN_SLOTS: ReadonlyArray<{
  id: Poe1AnimateGuardianSlot;
  label: LocalizedText;
}> = [
  { id: 'weapon', label: { en: 'Weapon', zh: '武器', zhTw: '武器' } },
  { id: 'helmet', label: { en: 'Helmet', zh: '头盔', zhTw: '頭盔' } },
  { id: 'body', label: { en: 'Body Armour', zh: '胸甲', zhTw: '胸甲' } },
  { id: 'gloves', label: { en: 'Gloves', zh: '手套', zhTw: '手套' } },
  { id: 'boots', label: { en: 'Boots', zh: '鞋子', zhTw: '鞋子' } },
];

/**
 * Curated PoE 1 Animate Guardian equipment & buff presets mirroring verbatim upstream PoB 1 unique / influence modifiers.
 * Organized by AG's 5 buff-bearing equipment slots so players can toggle their AG loadout in one click even when
 * importing from poe.ninja / GGG API (which does not include a separate AG ItemSet).
 */
export const POE1_ANIMATE_GUARDIAN_PRESETS: readonly Poe1AnimateGuardianPreset[] = [
  // ── Weapon ──
  {
    id: 'kingmaker',
    slot: 'weapon',
    exclusiveGroup: 'weapon',
    canonicalItemName: 'Kingmaker',
    name: { en: 'Kingmaker', zh: '王者之刃', zhTw: '王者之刃' },
    summary: {
      en: '+50% Crit Multiplier · Culling Strike (10%) · +10 Fortification · +30% Item Rarity',
      zh: '+50% 暴击伤害加成 · 终结（10%）· +10 护体（-10% 击中承伤）· +30% 物品稀有度',
      zhTw: '+50% 暴擊傷害加成 · 撲殺（10%）· +10 護體（-10% 擊中承傷）· +30% 物品稀有度',
    },
    searchKeywords: ['kingmaker', 'crit', 'culling', 'fortify', 'fortification', 'rarity', '王者之刃', '暴伤', '终结', '护体'],
    tags: ['offence', 'defence', 'utility'],
  },
  {
    id: 'dying_breath',
    slot: 'weapon',
    exclusiveGroup: 'weapon',
    canonicalItemName: 'Dying Breath',
    name: { en: 'Dying Breath', zh: '幽魂之息', zhTw: '幽魂之息' },
    summary: {
      en: '+18% increased Damage · +18% increased Curse Effect on Nearby Enemies',
      zh: '友军伤害提高 18% · 周围敌人身上的诅咒效果提高 18%',
      zhTw: '友軍傷害提高 18% · 周圍敵人身上的詛咒效果提高 18%',
    },
    searchKeywords: ['dying breath', 'curse', 'damage', 'staff', '幽魂之息', '垂死之息', '诅咒效果', '增伤'],
    tags: ['offence'],
  },
  {
    id: 'sign_of_the_sin_eater',
    slot: 'weapon',
    exclusiveGroup: 'weapon',
    canonicalItemName: 'Sign of the Sin Eater',
    name: { en: 'Sign of the Sin Eater', zh: '罪恶吞噬者的叹息', zhTw: '罪惡吞噬者的嘆息' },
    summary: {
      en: 'Elemental Ailment Immunity for Nearby Allies (transferred to AG)',
      zh: '周围友军免疫元素异常状态（由幻化守卫代为承受）',
      zhTw: '周圍友軍免疫元素異常狀態（由幻化守衛代為承受）',
    },
    searchKeywords: ['sign of the sin eater', 'ailment', 'immune', '罪恶吞噬者的叹息', '噬罪之印', '免异常', '元素异常'],
    tags: ['defence', 'utility'],
  },

  // ── Helmet ──
  {
    id: 'crown_of_the_tyrant_green',
    slot: 'helmet',
    exclusiveGroup: 'helmet',
    canonicalItemName: 'Crown of the Tyrant',
    name: {
      en: 'Crown of the Tyrant (Green · Cold)',
      zh: '暴君王冠（绿槽 · 冰霜点伤）',
      zhTw: '暴君王冠（綠槽 · 冰冷點傷）',
    },
    summary: {
      en: '-10% All Enemy Resistances · Adds 56–88 Cold Damage to Attacks & Spells',
      zh: '周围敌人全抗性 -10% · 攻击与法术附加 56–88 点冰霜伤害',
      zhTw: '周圍敵人全抗性 -10% · 攻擊與法術附加 56–88 點冰冷傷害',
    },
    searchKeywords: ['crown of the tyrant', 'tyrant', 'green', 'cold', 'resist', '暴君王冠', '绿槽', '冰伤', '降抗'],
    tags: ['offence'],
  },
  {
    id: 'crown_of_the_tyrant_red',
    slot: 'helmet',
    exclusiveGroup: 'helmet',
    canonicalItemName: 'Crown of the Tyrant',
    name: {
      en: 'Crown of the Tyrant (Red · Fire)',
      zh: '暴君王冠（红槽 · 火焰点伤）',
      zhTw: '暴君王冠（紅槽 · 火焰點傷）',
    },
    summary: {
      en: '-10% All Enemy Resistances · Adds 64–96 Fire Damage to Attacks & Spells',
      zh: '周围敌人全抗性 -10% · 攻击与法术附加 64–96 点火焰伤害',
      zhTw: '周圍敵人全抗性 -10% · 攻擊與法術附加 64–96 點火焰傷害',
    },
    searchKeywords: ['crown of the tyrant', 'tyrant', 'red', 'fire', 'resist', '暴君王冠', '红槽', '火伤', '降抗'],
    tags: ['offence'],
  },
  {
    id: 'crown_of_the_tyrant_blue',
    slot: 'helmet',
    exclusiveGroup: 'helmet',
    canonicalItemName: 'Crown of the Tyrant',
    name: {
      en: 'Crown of the Tyrant (Blue · Lightning)',
      zh: '暴君王冠（蓝槽 · 闪电点伤）',
      zhTw: '暴君王冠（藍槽 · 閃電點傷）',
    },
    summary: {
      en: '-10% All Enemy Resistances · Adds 16–144 Lightning Damage to Attacks & Spells',
      zh: '周围敌人全抗性 -10% · 攻击与法术附加 16–144 点闪电伤害',
      zhTw: '周圍敵人全抗性 -10% · 攻擊與法術附加 16–144 點閃電傷害',
    },
    searchKeywords: ['crown of the tyrant', 'tyrant', 'blue', 'lightning', 'resist', '暴君王冠', '蓝槽', '电伤', '降抗'],
    tags: ['offence'],
  },
  {
    id: 'crown_of_the_tyrant_white',
    slot: 'helmet',
    exclusiveGroup: 'helmet',
    canonicalItemName: 'Crown of the Tyrant',
    name: {
      en: 'Crown of the Tyrant (White · Chaos)',
      zh: '暴君王冠（白槽 · 混沌点伤）',
      zhTw: '暴君王冠（白槽 · 混沌點傷）',
    },
    summary: {
      en: '-10% All Enemy Resistances · Adds 47–61 Chaos Damage to Attacks & Spells',
      zh: '周围敌人全抗性 -10% · 攻击与法术附加 47–61 点混沌伤害',
      zhTw: '周圍敵人全抗性 -10% · 攻擊與法術附加 47–61 點混沌傷害',
    },
    searchKeywords: ['crown of the tyrant', 'tyrant', 'white', 'chaos', 'resist', '暴君王冠', '白槽', '混沌', '降抗'],
    tags: ['offence'],
  },
  {
    id: 'leer_cast',
    slot: 'helmet',
    exclusiveGroup: 'helmet',
    canonicalItemName: 'Leer Cast',
    name: { en: 'Leer Cast', zh: '共鸣之面', zhTw: '共鳴之面' },
    summary: {
      en: 'You and Nearby Allies gain 50% increased Damage',
      zh: '你和周围友军伤害提高 50%',
      zhTw: '你和周圍友軍傷害提高 50%',
    },
    searchKeywords: ['leer cast', 'damage', 'mask', '共鸣之面', '邪眼之冠', '增伤'],
    tags: ['offence'],
  },
  {
    id: 'helm_minus_fire_res',
    slot: 'helmet',
    exclusiveGroup: 'helmet',
    name: {
      en: 'Influence Helmet (-9% Fire Res)',
      zh: '势力头盔（-9% 火焰抗性）',
      zhTw: '勢力頭盔（-9% 火焰抗性）',
    },
    summary: {
      en: 'Nearby Enemies have -9% to Fire Resistance',
      zh: '周围敌人的火焰抗性 -9%',
      zhTw: '周圍敵人的火焰抗性 -9%',
    },
    searchKeywords: ['helmet', 'influence', 'fire', 'resist', '势力头盔', '减火抗', '降抗'],
    tags: ['offence'],
  },
  {
    id: 'helm_minus_cold_res',
    slot: 'helmet',
    exclusiveGroup: 'helmet',
    name: {
      en: 'Influence Helmet (-9% Cold Res)',
      zh: '势力头盔（-9% 冰霜抗性）',
      zhTw: '勢力頭盔（-9% 冰冷抗性）',
    },
    summary: {
      en: 'Nearby Enemies have -9% to Cold Resistance',
      zh: '周围敌人的冰霜抗性 -9%',
      zhTw: '周圍敵人的冰冷抗性 -9%',
    },
    searchKeywords: ['helmet', 'influence', 'cold', 'resist', '势力头盔', '减冰抗', '降抗'],
    tags: ['offence'],
  },
  {
    id: 'helm_minus_lightning_res',
    slot: 'helmet',
    exclusiveGroup: 'helmet',
    name: {
      en: 'Influence Helmet (-9% Lightning Res)',
      zh: '势力头盔（-9% 闪电抗性）',
      zhTw: '勢力頭盔（-9% 閃電抗性）',
    },
    summary: {
      en: 'Nearby Enemies have -9% to Lightning Resistance',
      zh: '周围敌人的闪电抗性 -9%',
      zhTw: '周圍敵人的閃電抗性 -9%',
    },
    searchKeywords: ['helmet', 'influence', 'lightning', 'resist', '势力头盔', '减电抗', '降抗'],
    tags: ['offence'],
  },
  {
    id: 'helm_minus_chaos_res',
    slot: 'helmet',
    exclusiveGroup: 'helmet',
    name: {
      en: 'Influence Helmet (-9% Chaos Res)',
      zh: '势力头盔（-9% 混沌抗性）',
      zhTw: '勢力頭盔（-9% 混沌抗性）',
    },
    summary: {
      en: 'Nearby Enemies have -9% to Chaos Resistance',
      zh: '周围敌人的混沌抗性 -9%',
      zhTw: '周圍敵人的混沌抗性 -9%',
    },
    searchKeywords: ['helmet', 'influence', 'chaos', 'resist', '势力头盔', '减混抗', '降抗'],
    tags: ['offence'],
  },

  // ── Body Armour ──
  {
    id: 'garb_of_the_ephemeral',
    slot: 'body',
    exclusiveGroup: 'body',
    canonicalItemName: 'Garb of the Ephemeral',
    name: { en: 'Garb of the Ephemeral', zh: '无常法袍', zhTw: '無常法袍' },
    summary: {
      en: 'Nearby Allies Action Speed cannot drop below base · Nearby Enemies cannot Crit',
      zh: '周围友军行动速度无法低于基础值 · 周围敌人无法造成暴击',
      zhTw: '周圍友軍行動速度無法低於基礎值 · 周圍敵人無法造成暴擊',
    },
    searchKeywords: ['garb of the ephemeral', 'ephemeral', 'action speed', 'crit', '无常法袍', '无常法衣', '幻衣', '免暴', '免减速'],
    tags: ['defence', 'utility'],
  },

  // ── Gloves (Debuff + Eldritch Exposure can coexist!) ──
  {
    id: 'gloves_intimidate',
    slot: 'gloves',
    exclusiveGroup: 'gloves_debuff',
    name: {
      en: 'Intimidate on Hit Gloves',
      zh: '威吓手套（击中威吓）',
      zhTw: '威嚇手套（擊中威嚇）',
    },
    summary: {
      en: 'Intimidates Enemies (+10% Attack Damage Taken; no double-count)',
      zh: '使敌人处于威吓状态（承受攻击伤害提高 10%，不与配置重复叠加）',
      zhTw: '使敵人處於威嚇狀態（承受攻擊傷害提高 10%，不與配置重複疊加）',
    },
    searchKeywords: ['gloves', 'intimidate', 'attack', 'eldritch', '威吓', '手套', '击中威吓', '攻击易伤'],
    tags: ['offence'],
  },
  {
    id: 'gloves_unnerve',
    slot: 'gloves',
    exclusiveGroup: 'gloves_debuff',
    name: {
      en: 'Unnerve on Hit Gloves',
      zh: '惊恐手套（击中惊恐）',
      zhTw: '驚恐手套（擊中驚恐）',
    },
    summary: {
      en: 'Unnerves Enemies (+10% Spell Damage Taken; no double-count)',
      zh: '使敌人处于惊恐状态（承受法术伤害提高 10%，不与配置重复叠加）',
      zhTw: '使敵人處於驚恐狀態（承受法術傷害提高 10%，不與配置重複疊加）',
    },
    searchKeywords: ['gloves', 'unnerve', 'spell', 'eldritch', '惊恐', '恐吓', '手套', '法术易伤'],
    tags: ['offence'],
  },
  {
    id: 'asenaths_gentle_touch',
    slot: 'gloves',
    exclusiveGroup: 'gloves_debuff',
    blocksExclusiveGroups: ['gloves_debuff', 'gloves_exposure'],
    canonicalItemName: "Asenath's Gentle Touch",
    name: {
      en: "Asenath's Gentle Touch",
      zh: '安赛娜丝的安抚之语',
      zhTw: '安賽娜絲的安撫之語',
    },
    summary: {
      en: 'Temporal Chains on Hit · Nearby Cursed Enemies are Blinded + Corpse Explosion',
      zh: '击中施加时空锁链 · 周围被诅咒敌人致盲 + 尸体爆炸',
      zhTw: '擊中施加時空鎖鏈 · 周圍被詛咒敵人致盲 + 屍體爆炸',
    },
    searchKeywords: ['asenath', 'gentle touch', 'temporal chains', 'blind', '安赛娜丝', '安抚之语', '致盲', '时空锁链'],
    tags: ['defence', 'utility'],
  },
  {
    id: 'gloves_fire_exposure',
    slot: 'gloves',
    exclusiveGroup: 'gloves_exposure',
    name: {
      en: 'Eldritch Gloves (-11% Fire Exposure)',
      zh: '古灵手套（火焰曝露 -11%）',
      zhTw: '古靈手套（火焰曝曬 -11%）',
    },
    summary: {
      en: 'Inflicts Fire Exposure on Hit (-11% Fire Res; strongest Exposure wins)',
      zh: '击中施加火焰曝露（敌人火抗 -11%，与自身曝露取最高值）',
      zhTw: '擊中施加火焰曝曬（敵人火抗 -11%，與自身曝曬取最高值）',
    },
    searchKeywords: ['exposure', 'fire', 'eldritch', 'gloves', '火焰曝露', '古灵手套', '火抗'],
    tags: ['offence'],
  },
  {
    id: 'gloves_cold_exposure',
    slot: 'gloves',
    exclusiveGroup: 'gloves_exposure',
    name: {
      en: 'Eldritch Gloves (-11% Cold Exposure)',
      zh: '古灵手套（冰霜曝露 -11%）',
      zhTw: '古靈手套（冰冷曝曬 -11%）',
    },
    summary: {
      en: 'Inflicts Cold Exposure on Hit (-11% Cold Res; strongest Exposure wins)',
      zh: '击中施加冰霜曝露（敌人冰抗 -11%，与自身曝露取最高值）',
      zhTw: '擊中施加冰冷曝曬（敵人冰抗 -11%，與自身曝曬取最高值）',
    },
    searchKeywords: ['exposure', 'cold', 'eldritch', 'gloves', '冰霜曝露', '古灵手套', '冰抗'],
    tags: ['offence'],
  },
  {
    id: 'gloves_lightning_exposure',
    slot: 'gloves',
    exclusiveGroup: 'gloves_exposure',
    name: {
      en: 'Eldritch Gloves (-11% Lightning Exposure)',
      zh: '古灵手套（闪电曝露 -11%）',
      zhTw: '古靈手套（閃電曝曬 -11%）',
    },
    summary: {
      en: 'Inflicts Lightning Exposure on Hit (-11% Lightning Res; strongest Exposure wins)',
      zh: '击中施加闪电曝露（敌人电抗 -11%，与自身曝露取最高值）',
      zhTw: '擊中施加閃電曝曬（敵人電抗 -11%，與自身曝曬取最高值）',
    },
    searchKeywords: ['exposure', 'lightning', 'eldritch', 'gloves', '闪电曝露', '古灵手套', '电抗'],
    tags: ['offence'],
  },

  // ── Boots ──
  {
    id: 'legacy_of_fury',
    slot: 'boots',
    exclusiveGroup: 'boots',
    canonicalItemName: 'Legacy of Fury',
    name: { en: 'Legacy of Fury', zh: '愤恨遗产', zhTw: '憤恨遺產' },
    summary: {
      en: 'Nearby Enemies are Scorched (-14% All Elemental Res at 40% Scorch Effect)',
      zh: '周围敌人被烧灼（40% 效果中位值：全元素抗性 -14%，不重复叠加）',
      zhTw: '周圍敵人被燒灼（40% 效果中位值：全元素抗性 -14%，不重複疊加）',
    },
    searchKeywords: ['legacy of fury', 'scorch', 'boots', 'resist', '愤恨遗产', '狂怒遗产', '烧灼', '降抗'],
    tags: ['offence'],
  },
  {
    id: 'windscream',
    slot: 'boots',
    exclusiveGroup: 'boots',
    canonicalItemName: 'Windscream',
    name: { en: 'Windscream', zh: '恶风足迹', zhTw: '惡風足跡' },
    summary: {
      en: '+1 Animate Guardian Curse Limit (pairs with Asenath / Curse-on-Hit Gloves)',
      zh: '幻化守卫诅咒上限 +1（配合安赛娜丝或击中诅咒手套）',
      zhTw: '幻化守衛詛咒上限 +1（配合安賽娜絲或擊中詛咒手套）',
    },
    searchKeywords: ['windscream', 'curse', 'boots', '恶风足迹', '风啸', '诅咒上限'],
    tags: ['utility'],
  },
];

const PRESET_BY_ID = new Map<string, Poe1AnimateGuardianPreset>(
  POE1_ANIMATE_GUARDIAN_PRESETS.map((p) => [p.id.toLowerCase(), p]),
);

export function getPoe1AnimateGuardianPresets(): readonly Poe1AnimateGuardianPreset[] {
  return POE1_ANIMATE_GUARDIAN_PRESETS;
}

export function findPoe1AnimateGuardianPreset(id: string): Poe1AnimateGuardianPreset | undefined {
  return PRESET_BY_ID.get(id.trim().toLowerCase());
}

/**
 * Returns true if two Animate Guardian presets physically conflict (same slot/exclusive group,
 * or one is a Unique item that precludes Eldritch implicits on the same slot such as Asenath's Gentle Touch).
 */
export function animateGuardianPresetsConflict(
  a: Poe1AnimateGuardianPreset,
  b: Poe1AnimateGuardianPreset,
): boolean {
  if (a.id === b.id || a.exclusiveGroup === b.exclusiveGroup) return true;
  if (a.blocksExclusiveGroups?.includes(b.exclusiveGroup)) return true;
  if (b.blocksExclusiveGroups?.includes(a.exclusiveGroup)) return true;
  return false;
}

export interface ResolvedActivePoe1AnimateGuardian {
  activeGem?: GemInstance;
  boundItemSet?: ItemSetSpec;
  /** Physical AG slots occupied by any item in `boundItemSet`. */
  occupiedSlots: Set<Poe1AnimateGuardianSlot>;
  /** Exclusive groups blocked because the corresponding physical slot is occupied in `boundItemSet`. */
  occupiedExclusiveGroups: Set<Poe1AnimateGuardianExclusiveGroup>;
  /** Canonical lowercase names of items equipped in `boundItemSet`. */
  boundItemNamesLower: Set<string>;
  /** Display names of items equipped in the 6 AG slots of `boundItemSet`. */
  boundItemNames: string[];
}

function equipSlotToAgSlot(slot: EquipmentSlotId): Poe1AnimateGuardianSlot | undefined {
  if (slot === 'Weapon 1' || slot === 'Weapon 2') return 'weapon';
  if (slot === 'Helmet') return 'helmet';
  if (slot === 'Body Armour') return 'body';
  if (slot === 'Gloves') return 'gloves';
  if (slot === 'Boots') return 'boots';
  return undefined;
}

function agSlotToExclusiveGroups(
  slot: Poe1AnimateGuardianSlot,
): readonly Poe1AnimateGuardianExclusiveGroup[] {
  switch (slot) {
    case 'weapon':
      return ['weapon'];
    case 'helmet':
      return ['helmet'];
    case 'body':
      return ['body'];
    case 'gloves':
      return ['gloves_debuff', 'gloves_exposure'];
    case 'boots':
      return ['boots'];
  }
}

/**
 * Shared active `Animate Guardian` gem & bound `<ItemSet>` resolver used by both `@webpob/calc`
 * and `apps/web` UI so weapon-swap gating, main-skill priority, and physical slot occupancy never diverge.
 */
export function resolveActivePoe1AnimateGuardian(build: Build): ResolvedActivePoe1AnimateGuardian {
  const empty: ResolvedActivePoe1AnimateGuardian = {
    occupiedSlots: new Set(),
    occupiedExclusiveGroups: new Set(),
    boundItemNamesLower: new Set(),
    boundItemNames: [],
  };
  if (build.game !== 'poe1') return empty;

  let activeGem: GemInstance | undefined;
  for (const grp of build.skills) {
    if (!grp.enabled) continue;
    if (grp.slot) {
      const isSwapSlot = grp.slot === 'Weapon 1 Swap' || grp.slot === 'Weapon 2 Swap';
      const isMainWeaponSlot = grp.slot === 'Weapon 1' || grp.slot === 'Weapon 2';
      if (build.activeWeaponSet === 1 && isSwapSlot) continue;
      if (build.activeWeaponSet === 2 && isMainWeaponSlot) continue;
    }
    const isMain = grp.id === build.mainSkillGroupId;
    for (const gm of grp.gems) {
      if (!gm.enabled || !/^poe1_animateguardian/i.test(gm.gemId)) continue;
      if (isMain) {
        activeGem = gm;
        break;
      }
      if (!activeGem) activeGem = gm;
    }
    if (activeGem && isMain) break;
  }
  if (!activeGem) return empty;

  const activePlayerSetId = build.itemSets?.[build.activeItemSetIndex ?? 0]?.id;
  const boundSetId = activeGem.skillMinionItemSet?.trim();
  const boundItemSet =
    boundSetId && build.itemSets && boundSetId !== activePlayerSetId
      ? build.itemSets.find((s) => s.id === boundSetId)
      : undefined;

  const occupiedSlots = new Set<Poe1AnimateGuardianSlot>();
  const occupiedExclusiveGroups = new Set<Poe1AnimateGuardianExclusiveGroup>();
  const boundItemNamesLower = new Set<string>();
  const boundItemNames: string[] = [];

  if (boundItemSet) {
    for (const slot of POE1_ANIMATE_GUARDIAN_EQUIP_SLOTS) {
      const itemId = boundItemSet.equipped[slot];
      const item = itemId ? build.items[itemId] : undefined;
      if (!item) continue;
      const agSlot = equipSlotToAgSlot(slot);
      if (agSlot) {
        occupiedSlots.add(agSlot);
        for (const eg of agSlotToExclusiveGroups(agSlot)) {
          occupiedExclusiveGroups.add(eg);
        }
      }
      const disp = (item.name && item.name !== 'New Item' ? item.name : item.baseName).trim();
      if (disp) boundItemNames.push(disp);
      if (item.name?.trim()) boundItemNamesLower.add(item.name.trim().toLowerCase());
    }
  }

  return {
    activeGem,
    boundItemSet,
    occupiedSlots,
    occupiedExclusiveGroups,
    boundItemNamesLower,
    boundItemNames,
  };
}

export interface ResolvedPoe1AnimateGuardianPresets extends ResolvedActivePoe1AnimateGuardian {
  selectedPresetIds: string[];
  effectivePresetIds: string[];
  /** Selected presets skipped because their physical slot is occupied by `boundItemSet` or conflicts with an earlier preset. */
  overriddenPresetIds: string[];
}

/**
 * Shared preset reconciliation used by both `@webpob/calc` and `apps/web` UI:
 * resolves which selected presets actually apply vs which are overridden by a bound `<ItemSet>` slot
 * or physical item conflict (e.g. Asenath's Gentle Touch vs Eldritch Exposure Gloves).
 */
export function resolveEffectivePoe1AnimateGuardianPresets(
  build: Build,
): ResolvedPoe1AnimateGuardianPresets {
  const base = resolveActivePoe1AnimateGuardian(build);
  const raw = build.config.rawInputs?.activeAnimateGuardianItems;
  const selectedPresetIds =
    typeof raw === 'string'
      ? raw
          .split(',')
          .map((s) => s.trim())
          .filter((id) => Boolean(findPoe1AnimateGuardianPreset(id)))
      : [];

  const effectivePresetIds: string[] = [];
  const overriddenPresetIds: string[] = [];
  const acceptedPresets: Poe1AnimateGuardianPreset[] = [];

  for (const rawId of selectedPresetIds) {
    const preset = findPoe1AnimateGuardianPreset(rawId);
    if (!preset) continue;
    const blockedByBoundSlot =
      base.occupiedSlots.has(preset.slot) ||
      base.occupiedExclusiveGroups.has(preset.exclusiveGroup) ||
      (preset.canonicalItemName
        ? base.boundItemNamesLower.has(preset.canonicalItemName.toLowerCase())
        : false);
    const blockedByEarlierPreset = acceptedPresets.some((prev) =>
      animateGuardianPresetsConflict(prev, preset),
    );
    if (blockedByBoundSlot || blockedByEarlierPreset) {
      overriddenPresetIds.push(preset.id);
      continue;
    }
    acceptedPresets.push(preset);
    effectivePresetIds.push(preset.id);
  }

  return {
    ...base,
    selectedPresetIds,
    effectivePresetIds,
    overriddenPresetIds,
  };
}

import { isOffHandWeaponSlot } from '@webpob/core';
import type { Build, CalcOutput, EquipmentSlotId, GameId, Item } from '@webpob/core';
import { getBaseItemStats, resolveBaseItemName } from '@webpob/data';
import { calculateBuildInWorker } from '../workers/calcWorkerClient';
import { getSubSocketParentSlot, isSubSocketKey, requiredJewelBase, type SubSocketKey } from './itemSubSockets';
import {
  estimatePoe2TradeQueryComplexity,
  MAX_POE2_TRADE_QUERY_COMPLEXITY,
  POE2_TRADE_FILTER_COMPLEXITY,
} from './poe2/poe2TimelessJewelFinder';

export type TradeSlot = EquipmentSlotId | 'Jewel' | SubSocketKey;

export function equippedTradeItem(build: Build, slot: TradeSlot): Item | undefined {
  const equipped: Record<string, string | undefined> = build.equipped;
  return build.items[equipped[slot] ?? ''];
}

export type WeightMode = 'dps' | 'ehp' | 'balanced';
export type TradeRealm = 'intl' | 'tencent';
export interface StatWeight {
  statId: string;
  en: string;
  zh: string;
  weight: number;
  enabled: boolean;
  dpsPct: number;
  ehpPct: number;
}
interface Candidate {
  statId: string;
  en: string;
  zh: string;
  mod: string;
  slots?: string[];
  game?: GameId;
  units?: number;
}
const weapons = ['weapon'];
export const DEFENSIVE_OFFHAND_CATEGORIES = [
  'armour.shield', 'armour.towershield', 'armour.targe', 'armour.crestshield', 'armour.buckler', 'armour.focus',
] as const;
const armour = ['armour.chest', 'armour.helmet', 'armour.gloves', 'armour.boots', ...DEFENSIVE_OFFHAND_CATEGORIES];
const jewels = ['jewel', 'jewel.abyss'];
const defensiveSlots = [...jewels, ...armour, 'armour.quiver', 'accessory.amulet', 'accessory.ring', 'accessory.belt'];
const casterOffhands = ['armour.shield', 'armour.focus'];
const attackOffhands = ['armour.quiver'];
// IDs from the official /api/trade{,2}/data/stats dictionaries. Each probe adds one unit.
const candidates: Candidate[] = [
  {
    statId: 'explicit.stat_3299347043',
    en: 'Maximum Life',
    zh: '最大生命',
    mod: '+1 to maximum Life',
    slots: defensiveSlots,
  },
  {
    statId: 'explicit.stat_3489782002',
    en: 'Maximum Energy Shield',
    zh: '最大能量护盾',
    mod: '+1 to maximum Energy Shield',
    slots: defensiveSlots,
  },
  { statId: 'explicit.stat_4080418644', en: 'Strength', zh: '力量', mod: '+1 to Strength' },
  { statId: 'explicit.stat_3261801346', en: 'Dexterity', zh: '敏捷', mod: '+1 to Dexterity' },
  { statId: 'explicit.stat_328541901', en: 'Intelligence', zh: '智慧', mod: '+1 to Intelligence' },
  {
    statId: 'pseudo.pseudo_total_elemental_resistance',
    en: 'Total Elemental Resistance',
    zh: '元素抗性总和',
    mod: '+1% to all Elemental Resistances',
    units: 3,
  },
  {
    statId: 'explicit.stat_2923486259',
    en: 'Chaos Resistance',
    zh: '混沌抗性',
    mod: '+1% to Chaos Resistance',
  },
  { statId: 'explicit.stat_809229260', en: 'Armour', zh: '护甲', mod: '+1 to Armour', slots: armour },
  {
    statId: 'explicit.stat_2144192055',
    en: 'Evasion Rating',
    zh: '闪避值',
    mod: '+1 to Evasion Rating',
    slots: armour,
  },
  {
    statId: 'explicit.stat_2250533757',
    en: 'Movement Speed',
    zh: '移动速度',
    mod: '1% increased Movement Speed',
    slots: ['armour.boots'],
  },
  {
    statId: 'explicit.stat_2974417149',
    en: 'Spell Damage',
    zh: '法术伤害',
    mod: '1% increased Spell Damage',
    slots: [...jewels, ...weapons, ...casterOffhands, 'accessory.amulet'],
  },
  {
    statId: 'explicit.stat_1509134228',
    en: 'Physical Damage',
    zh: '物理伤害',
    mod: '1% increased Physical Damage',
    slots: [...jewels, ...weapons, ...attackOffhands],
  },
  {
    statId: 'explicit.stat_681332047',
    en: 'Attack Speed',
    zh: '攻击速度',
    mod: '1% increased Attack Speed',
    slots: [...jewels, ...weapons, ...attackOffhands, 'armour.gloves', 'accessory.ring'],
  },
  {
    statId: 'explicit.stat_2891184298',
    en: 'Cast Speed',
    zh: '施法速度',
    mod: '1% increased Cast Speed',
    slots: [...jewels, ...weapons, ...casterOffhands, 'accessory.ring', 'accessory.amulet'],
  },
  {
    statId: 'explicit.stat_587431675',
    en: 'Global Critical Strike Chance',
    zh: '全局暴击率',
    mod: '1% increased Global Critical Strike Chance',
    slots: [...jewels, ...weapons, ...casterOffhands, ...attackOffhands, 'accessory.amulet'],
  },
  {
    statId: 'explicit.stat_3556824919',
    en: 'Critical Strike Multiplier',
    zh: '暴击伤害加成',
    mod: '+1% to Global Critical Strike Multiplier',
    game: 'poe1',
    slots: [...jewels, ...weapons, ...casterOffhands, ...attackOffhands, 'accessory.amulet'],
  },
  {
    statId: 'explicit.stat_4283407333',
    en: 'Level of all Skill Gems',
    zh: '所有技能宝石等级',
    mod: '+1 to Level of all Skill Gems',
    game: 'poe1',
    slots: ['accessory.amulet'],
  },
  {
    statId: 'explicit.stat_124131830',
    en: 'Level of all Spell Skill Gems',
    zh: '所有法术技能宝石等级',
    mod: '+1 to Level of all Spell Skill Gems',
    game: 'poe1',
    slots: [...weapons, ...casterOffhands],
  },
  {
    statId: 'explicit.stat_1940865751',
    en: 'Added Physical Damage',
    zh: '附加物理伤害',
    mod: 'Adds 1 to 1 Physical Damage',
    slots: ['jewel.abyss', ...weapons, ...attackOffhands],
  },
  {
    statId: 'explicit.stat_2831165374',
    en: 'Added Lightning Damage to Spells',
    zh: '法术附加闪电伤害',
    mod: 'Adds 1 to 1 Lightning Damage to Spells',
    game: 'poe1',
    slots: ['jewel.abyss', ...weapons, ...casterOffhands, 'accessory.ring'],
  },
  {
    statId: 'explicit.stat_3141070085',
    en: 'Elemental Damage',
    zh: '元素伤害',
    mod: '1% increased Elemental Damage',
    slots: [...jewels, ...weapons, ...attackOffhands, 'accessory.amulet'],
  },
  {
    statId: 'explicit.stat_124131830',
    en: 'Level of all Spell Skills',
    zh: '所有法术技能等级',
    mod: '+1 to Level of all Spell Skills',
    game: 'poe2',
    slots: [...weapons, ...casterOffhands, 'accessory.amulet'],
  },
  {
    statId: 'explicit.stat_3981240776',
    en: 'Spirit',
    zh: '精魂',
    mod: '+1 to Spirit',
    game: 'poe2',
    slots: ['armour.chest', 'accessory.amulet', 'weapon'],
  },
  {
    statId: 'explicit.stat_3556824919',
    en: 'Critical Damage Bonus',
    zh: '暴击伤害加成',
    mod: '1% increased Critical Damage Bonus',
    game: 'poe2',
    slots: [...jewels, ...weapons, ...casterOffhands, ...attackOffhands, 'accessory.amulet'],
  },
];

export const TRADE_SLOTS: EquipmentSlotId[] = [
  'Weapon 1',
  'Weapon 2',
  'Body Armour',
  'Helmet',
  'Gloves',
  'Boots',
  'Amulet',
  'Ring 1',
  'Ring 2',
  'Belt',
];
export const OFFHAND_TRADE_CATEGORIES: ReadonlyArray<{
  value: string;
  en: string;
  zh: string;
  game?: GameId;
}> = [
  { value: 'weapon', en: 'Weapon (Offhand)', zh: '副手武器' },
  { value: 'armour.shield', en: 'Shield', zh: '盾牌' },
  { value: 'armour.towershield', en: 'Tower Shield', zh: '塔盾', game: 'poe2' },
  { value: 'armour.targe', en: 'Targe', zh: '圆盾', game: 'poe2' },
  { value: 'armour.crestshield', en: 'Crest Shield', zh: '纹章盾', game: 'poe2' },
  { value: 'armour.buckler', en: 'Buckler', zh: '轻盾', game: 'poe2' },
  { value: 'armour.focus', en: 'Focus', zh: '法器', game: 'poe2' },
  { value: 'armour.quiver', en: 'Quiver', zh: '箭袋' },
];

type WeaponCategoryItem = Pick<Item, 'baseName'> &
  Partial<Pick<Item, 'baseNameZh' | 'baseNameZhTw' | 'weaponStats'>>;

export function getTradeBaseStats(item: WeaponCategoryItem, game: GameId) {
  for (const name of [item.baseName, item.baseNameZh, item.baseNameZhTw]) {
    if (!name) continue;
    const direct = getBaseItemStats(name, 0, game);
    if (direct) return direct;
    const resolved = resolveBaseItemName(name, game);
    const stats = resolved && getBaseItemStats(resolved, 0, game);
    if (stats) return stats;
  }
}

/** Both equipped and loose offhands can have bases with no shield keyword. */
export function inferOffhandTradeCategory(
  item: WeaponCategoryItem,
  game: GameId,
  hint = [item.baseName, item.baseNameZh, item.baseNameZhTw].filter(Boolean).join(' '),
): string | undefined {
  const base = getTradeBaseStats(item, game);
  const tags = new Set([...(base?.tags ?? []), ...(base?.craftTags ?? [])]);
  if (base?.itemType === 'Quiver' || tags.has('quiver')) return 'armour.quiver';
  // PoE 1 Spirit Shields also carry the focus tag.
  if (game === 'poe2' && (base?.itemType === 'Focus' || tags.has('focus'))) return 'armour.focus';
  if (base?.itemType === 'Shield' || tags.has('shield')) {
    if (game === 'poe1') return 'armour.shield';
    if (tags.has('buckler') || tags.has('dex_shield') || base?.subType === 'Evasion') return 'armour.buckler';
    if (tags.has('targe') || tags.has('str_dex_shield') || base?.subType === 'Armour/Evasion') return 'armour.targe';
    if (tags.has('crest') || tags.has('str_int_shield') || base?.subType === 'Armour/Energy Shield') return 'armour.crestshield';
    if (tags.has('str_shield') || base?.subType === 'Armour') return 'armour.towershield';
    return 'armour.shield';
  }
  // A known non-shield can include 盾 in its localized name (e.g. Aegis Quarterstaff).
  if (base?.itemType) return undefined;

  if (/\bquiver\b|箭袋/i.test(hint)) return 'armour.quiver';
  if (/\bfocus\b|法器/i.test(hint)) return 'armour.focus';
  if (game === 'poe2') {
    if (/\bbuckler\b|轻盾|輕盾/i.test(hint)) return 'armour.buckler';
    if (/\b(?:targe|venerable\s+defender)\b|圆盾|圓盾|庄严护卫|古老護衛盾/i.test(hint)) return 'armour.targe';
    if (/\bcrest\s*shield\b|纹章盾|紋章盾/i.test(hint)) return 'armour.crestshield';
    if (/\b(?:tower\s*shield|glacial\s+fortress)\b|塔盾|冰川要塞|冰川堡壘/i.test(hint)) return 'armour.towershield';
    if (/\bgolden\s+flame\b|黄金圣炎|黃金聖炎/i.test(hint)) return 'armour.shield';
  }
  if (/\b(?:shield|buckler|targe)\b|盾/i.test(hint)) return 'armour.shield';
}

/** Resolve weapon identity before handedness: PoE 2 Traps have used both hand flags. */
export function inferWeaponTradeCategory(item: WeaponCategoryItem, game: GameId): string | undefined {
  const baseStats = getTradeBaseStats(item, game);
  const names = [item.baseName, item.baseNameZh, item.baseNameZhTw].filter(
    (name): name is string => Boolean(name),
  );
  if (game === 'poe2' && (
    baseStats?.itemType === 'Trap' || item.weaponStats?.weaponType === 'Trap' ||
    names.some((name) => /\btrap$|陷阱$/i.test(name.trim()))
  )) return 'weapon.trap';

  const categoryForType = (type: string | undefined, twoHanded?: boolean): string | undefined => {
    const normalized = type?.toLowerCase().replace(/handed/g, 'hand');
    if (!normalized) return undefined;
    if (/^(?:thrusting )?one hand sword$/.test(normalized)) return 'weapon.onesword';
    if (/^two hand sword$/.test(normalized)) return 'weapon.twosword';
    if (/^(?:one|two) hand (?:axe|mace)$/.test(normalized)) {
      return `weapon.${normalized.startsWith('two') ? 'two' : 'one'}${normalized.split(' ').at(-1)}`;
    }
    if (/^(?:sword|axe|mace)$/.test(normalized) && twoHanded !== undefined) {
      return `weapon.${twoHanded ? 'two' : 'one'}${normalized}`;
    }
    if (normalized === 'rune dagger') return 'weapon.dagger';
    if (normalized === 'quarterstaff' || normalized === 'warstaff') {
      return game === 'poe2' ? 'weapon.warstaff' : 'weapon.staff';
    }
    if (normalized === 'talisman') return game === 'poe2' ? 'weapon.talisman' : undefined;
    if (/^(?:dagger|claw|bow|crossbow|wand|staff|sceptre|spear|flail)$/.test(normalized)) {
      return `weapon.${normalized}`;
    }
    return undefined;
  };
  // Staff base types can carry a more precise Quarterstaff weapon header.
  const weapon = item.weaponStats ?? baseStats?.weapon;
  if (weapon?.weaponType === 'Quarterstaff') return categoryForType(weapon.weaponType);
  const quarterstaff = /\b(?:quarterstaff|warstaff)\b|节杖|细杖|細杖/i;
  if (game === 'poe2' && !baseStats?.itemType && weapon?.weaponType === 'Staff' &&
    names.some(name => quarterstaff.test(name))) return 'weapon.warstaff';
  const fromType = categoryForType(baseStats?.itemType, baseStats?.weapon?.twoHanded) ??
    categoryForType(weapon?.weaponType, weapon?.twoHanded);
  if (fromType) return fromType;

  const patterns: [RegExp, string][] = [
    [quarterstaff, game === 'poe2' ? 'warstaff' : 'staff'],
    [/\bcrossbow\b|弩/i, 'crossbow'],
    [/\bbow\b|弓/i, 'bow'],
    [/\bwand\b|法杖/i, 'wand'],
    [/\bstaff\b|长杖|長杖/i, 'staff'],
    [/\bsceptre\b|短杖/i, 'sceptre'],
    [/\b(?:dagger|kris|sai)\b|匕首/i, 'dagger'],
    [/\bclaw\b|爪/i, 'claw'],
    [/\bspear\b|长矛|長矛/i, 'spear'],
    [/\bflail\b|连枷|連枷/i, 'flail'],
    [/\b(?:two hand(?:ed)? sword|claymore)\b|双手剑|雙手劍/i, 'twosword'],
    [/\b(?:one hand(?:ed)? sword|foil|rapier|kopis)\b|单手剑|單手劍/i, 'onesword'],
    [/\btwo hand(?:ed)? axe\b|双手斧|雙手斧/i, 'twoaxe'],
    [/\bone hand(?:ed)? axe\b|单手斧|單手斧/i, 'oneaxe'],
    [/\btwo hand(?:ed)? mace\b|双手锤|雙手錘/i, 'twomace'],
    [/\bone hand(?:ed)? mace\b|单手锤|單手錘/i, 'onemace'],
  ];
  if (game === 'poe2') patterns.push([/\btalisman$|魔符$/i, 'talisman']);
  for (const [pattern, category] of patterns) {
    if (names.some((name) => pattern.test(name.trim()))) return `weapon.${category}`;
  }
  return weapon || names.some((name) => /\b(?:sword|axe|mace|maul|club|hammer|chopper|cleaver|hatchet)\b|剑|劍|斧|锤|錘/i.test(name))
    ? 'weapon' : undefined;
}

export function slotTradeCategory(
  slot: TradeSlot,
  equippedItem?: WeaponCategoryItem & Pick<Item, 'armourStats'>,
  game?: GameId,
): string {
  if (/\bAbyssal Socket \d+$/i.test(slot)) return 'jewel.abyss';
  if (slot === 'Jewel' || /\bJewel Socket \d+$/i.test(slot)) return 'jewel';
  if (isOffHandWeaponSlot(slot)) {
    if (equippedItem) {
      const offhand = inferOffhandTradeCategory(equippedItem, game ?? 'poe1');
      if (offhand) return offhand;
      if (
        equippedItem.armourStats?.blockChance !== undefined ||
        (!equippedItem.weaponStats && Boolean(equippedItem.armourStats))
      ) {
        return 'armour.shield';
      }
    }
    return equippedItem ? (inferWeaponTradeCategory(equippedItem, game ?? 'poe1') ?? 'weapon') : 'weapon';
  }
  if (slot.startsWith('Weapon')) {
    return equippedItem ? (inferWeaponTradeCategory(equippedItem, game ?? 'poe1') ?? 'weapon') : 'weapon';
  }
  if (slot.startsWith('Ring')) return 'accessory.ring';
  return (
    (
      {
        'Body Armour': 'armour.chest',
        Helmet: 'armour.helmet',
        Gloves: 'armour.gloves',
        Boots: 'armour.boots',
        Amulet: 'accessory.amulet',
        Belt: 'accessory.belt',
      } as Record<string, string>
    )[slot] ?? 'jewel'
  );
}

export async function computeSlotStatWeights(
  build: Build,
  slot: TradeSlot,
  calcOutput: CalcOutput,
  mode: WeightMode,
  workerCalcFn: (build: Build) => Promise<CalcOutput> = calculateBuildInWorker,
  itemCategory?: string,
): Promise<StatWeight[]> {
  const existing = equippedTradeItem(build, slot);
  const category = itemCategory ?? slotTradeCategory(slot, existing, build.game);
  const parentSlot = getSubSocketParentSlot(slot);
  const isJewel = jewels.includes(category);
  const jewelBase = parentSlot && requiredJewelBase(equippedTradeItem(build, parentSlot));
  const probeBase = jewelBase || (category === 'jewel.abyss' ? 'Murderous Eye Jewel' :
    build.game === 'poe2' ? 'Ruby' : 'Crimson Jewel');
  const weaponCategory = category === 'weapon' && existing
    ? inferWeaponTradeCategory(existing, build.game) ?? category : category;
  const isWeapon = category === 'weapon' || category.startsWith('weapon.');
  const isPoe2Martial = build.game === 'poe2' && isWeapon &&
    !['weapon', 'weapon.wand', 'weapon.staff', 'weapon.sceptre'].includes(weaponCategory);
  const baseDps = calcOutput.offence.fullDps ?? calcOutput.offence.totalDps;
  const baseEhp = calcOutput.defence.effectiveHitPool;
  const result: StatWeight[] = [];
  for (const stat of candidates.filter(
    (s) => (!s.game || s.game === build.game) &&
      (!s.slots || s.slots.includes(category) || (isWeapon && s.slots.includes('weapon'))),
  )) {
    if (stat.en === 'Spirit' && isWeapon && weaponCategory !== 'weapon.sceptre') continue;
    if (isPoe2Martial && ['Cast Speed', 'Spell Damage', 'Level of all Spell Skills'].includes(stat.en)) continue;
    const item: Item = {
      ...(existing ?? {
        id: '__trade_probe',
        name: '',
        baseName: isJewel ? probeBase : '',
        rarity: 'RARE',
        slotType: isSubSocketKey(slot) || slot === 'Jewel' ? 'Any' : slot,
        quality: 0,
        implicits: [],
        explicits: [],
      }),
      explicits: [...(existing?.explicits ?? []), stat.mod],
    };
    // Clipboard headers already include local affixes; changing only their text
    // would be discarded by the local-item resolver. Perturb the header as well.
    if (existing?.localStatsPrecomputed) {
      const lines = [...existing.implicits, ...existing.explicits];
      const localIncrease = (name: string) =>
        lines.reduce(
          (sum, line) =>
            sum + Number(line.match(new RegExp(`^([\\d.]+)% increased ${name}$`, 'i'))?.[1] ?? 0),
          0,
        );
      if (existing.weaponStats) {
        const weapon = { ...existing.weaponStats };
        if (stat.en === 'Physical Damage') {
          const scale = 1 + 1 / (100 + localIncrease('Physical Damage'));
          weapon.physicalMin *= scale;
          weapon.physicalMax *= scale;
        } else if (stat.en === 'Added Physical Damage') {
          const delta = (1 + localIncrease('Physical Damage') / 100) * (1 + existing.quality / 100);
          weapon.physicalMin += delta;
          weapon.physicalMax += delta;
        } else if (stat.en === 'Attack Speed')
          weapon.attacksPerSecond *= 1 + 1 / (100 + localIncrease('Attack Speed'));
        item.weaponStats = weapon;
      }
      if (existing.armourStats) {
        const key =
          stat.en === 'Maximum Energy Shield'
            ? 'energyShield'
            : stat.en === 'Armour'
              ? 'armour'
              : stat.en === 'Evasion Rating'
                ? 'evasion'
                : undefined;
        if (key) {
          const name =
            key === 'energyShield' ? 'Energy Shield' : key === 'armour' ? 'Armour' : 'Evasion Rating';
          item.armourStats = {
            ...existing.armourStats,
            [key]:
              (existing.armourStats[key] ?? 0) +
              (1 + localIncrease(name) / 100) * (1 + existing.quality / 100),
          };
        }
      }
    }
    const next = await workerCalcFn({
      ...build,
      items: { ...build.items, [item.id]: item },
      equipped: { ...build.equipped, [slot]: item.id },
    });
    const dpsPct =
      baseDps > 0
        ? ((((next.offence.fullDps ?? next.offence.totalDps) - baseDps) / baseDps) * 100) / (stat.units ?? 1)
        : 0;
    const ehpPct =
      baseEhp > 0
        ? (((next.defence.effectiveHitPool - baseEhp) / baseEhp) * 100) / (stat.units ?? 1)
        : 0;
    const weight = mode === 'dps' ? dpsPct : mode === 'ehp' ? ehpPct : (dpsPct + ehpPct) / 2;
    if (Number.isFinite(weight) && weight > 0)
      result.push({ ...stat, weight, dpsPct, ehpPct, enabled: true });
  }
  const max = Math.max(...result.map((s) => s.weight), 1e-12);
  return result
    .map((s) => ({ ...s, weight: Math.max(0.01, Math.round((s.weight / max) * 1000) / 100) }))
    .sort((a, b) => b.weight - a.weight);
}

export function buildWeightedSumTradeQuery({
  game,
  realm,
  slot,
  league = '',
  status,
  weights,
  minSum,
  itemCategory,
  equippedItem,
}: {
  game: GameId;
  realm: TradeRealm;
  slot: TradeSlot;
  league?: string;
  status?: 'any' | 'securable' | 'online';
  weights: (Pick<StatWeight, 'statId' | 'weight'> & { enabled?: boolean })[];
  minSum: number;
  itemCategory?: string;
  equippedItem?: Item;
}) {
  const effectiveStatus = status ?? (realm === 'tencent' ? 'securable' : 'any');
  const filters = weights
    .filter((s) => s.enabled !== false && Number.isFinite(s.weight) && s.weight > 0)
    .map((s) => ({ id: s.statId, value: { weight: s.weight } }));
  const weightGroup = {
    type: 'weight',
    value: { min: Number.isFinite(minSum) ? minSum : 0 },
    filters: [] as typeof filters,
  };
  const query = {
    status: { option: effectiveStatus },
    filters: {
      type_filters: { filters: { category: { option: itemCategory ?? slotTradeCategory(slot, equippedItem, game) } } },
    },
    stats: [weightGroup],
  };
  if (game === 'poe2') {
    const budget = MAX_POE2_TRADE_QUERY_COMPLEXITY - estimatePoe2TradeQueryComplexity(query);
    weightGroup.filters = filters.slice(0, Math.max(0, Math.floor(budget / POE2_TRADE_FILTER_COMPLEXITY)));
  } else {
    weightGroup.filters = filters;
  }
  const queryJson = JSON.stringify({ query, sort: { 'statgroup.0': 'desc' } });
  const base =
    game === 'poe2'
      ? realm === 'tencent'
        ? 'https://poe.game.qq.com/trade2/search/poe2'
        : 'https://www.pathofexile.com/trade2/search/poe2'
      : realm === 'tencent'
        ? 'https://poe.game.qq.com/trade/search'
        : 'https://www.pathofexile.com/trade/search';
  const rawLeague = league.trim();
  const normalizedLeague =
    realm === 'tencent' && rawLeague.toLowerCase() === 'standard'
      ? '永久'
      : rawLeague;
  const leagueSegment = normalizedLeague ? `/${encodeURIComponent(normalizedLeague)}` : '';
  return {
    tradeUrl: `${base}${leagueSegment}?q=${encodeURIComponent(queryJson)}`,
    queryJson,
    activeStatCount: weightGroup.filters.length,
  };
}

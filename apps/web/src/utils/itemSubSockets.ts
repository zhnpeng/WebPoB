import { getCleanItemModLines, type Build, type EquipmentSlotId, type GameId, type Item, type Locale } from '@webpob/core';
import { getPoe2ItemSockets } from './poe2/poe2ItemSockets';
import { isPoE2JewelItem } from './poe2/poe2JewelSockets';
import { toTraditionalZh } from '@webpob/i18n';

export type SubSocketKind = 'abyssal' | 'jewel';

export type SubSocketKey = `${EquipmentSlotId} ${'Abyssal' | 'Jewel'} Socket ${number}`;

export interface ItemSubSocketInfo {
  slotKey: SubSocketKey;
  parentSlot: EquipmentSlotId;
  kind: SubSocketKind;
  index: number;
  equippedItemId?: string;
  equippedItem?: Item;
  effectPct: number;
}

export interface SubSocketJewelPreset {
  id: string;
  kind: SubSocketKind;
  game?: GameId;
  name: string;
  nameZh: string;
  baseName: string;
  baseNameZh: string;
  explicits: string[];
}

const SUB_SOCKET_PARENT_SLOTS = new Set<string>([
  'Ring 1',
  'Ring 2',
  'Ring 3',
  'Amulet',
  'Belt',
  'Body Armour',
  'Boots',
  'Gloves',
  'Helmet',
  'Weapon 1',
  'Weapon 2',
  'Weapon 1 Swap',
  'Weapon 2 Swap',
  'Weapon 1 Set 3',
  'Weapon 2 Set 3',
]);

const ABYSSAL_SLOT_RE =
  /^(Belt|Body Armour|Boots|Gloves|Helmet|Weapon 1|Weapon 2|Weapon 1 Swap|Weapon 2 Swap|Weapon 1 Set 3|Weapon 2 Set 3) Abyssal Socket (\d+)$/i;

const JEWEL_SLOT_RE =
  /^(Ring [123]|Amulet|Belt|Body Armour|Boots|Gloves|Helmet|Weapon 1|Weapon 2|Weapon 1 Swap|Weapon 2 Swap|Weapon 1 Set 3|Weapon 2 Set 3) Jewel Socket (\d+)$/i;

export function requiredJewelBase(parent?: Item) {
  if (!parent) return undefined;
  return getCleanItemModLines(parent).join('\n').match(/You can only Socket (Sapphire|Ruby|Emerald) Jewels in this item/i)?.[1];
}

export function acceptsSocketJewel(parent: Item, jewel: Pick<Item, 'baseName'>) {
  const required = requiredJewelBase(parent)?.toLowerCase();
  if (!required) return true;
  const base = jewel.baseName.trim().toLowerCase().replace(/^(?:time-lost |失落的|时迭|時迭)/, '');
  if (required === 'sapphire') return /^(?:sapphire|蓝玉|藍玉|蓝宝石|藍寶石)$/.test(base);
  if (required === 'ruby') return /^(?:ruby|红玉|紅玉|红宝石|紅寶石)$/.test(base);
  return /^(?:emerald|翡翠|翠绿|翠綠|绿宝石|綠寶石)$/.test(base);
}

export function isSubSocketKey(slotKey: string): slotKey is SubSocketKey {
  return ABYSSAL_SLOT_RE.test(slotKey) || JEWEL_SLOT_RE.test(slotKey);
}

export function getSubSocketParentSlot(slotKey: string): EquipmentSlotId | null {
  const m = slotKey.match(ABYSSAL_SLOT_RE) ?? slotKey.match(JEWEL_SLOT_RE);
  return m ? (m[1] as EquipmentSlotId) : null;
}

export function extractSocketedJewelEffectPct(item?: Item | null): number {
  if (!item) return 0;
  let pct = 0;
  for (const line of getCleanItemModLines(item)) {
    const m = line.match(
      /^(\d+)% increased Effect of Socketed (?:Abyss(?:al)? Jewels|Jewels|Items)$/i,
    );
    if (m) pct += Number(m[1]);
  }
  return pct;
}

function getRawSocketString(item: Item): string {
  if (item.sockets) return item.sockets;
  return item.rawText?.match(/^\s*Sockets\s*[:：]\s*(.+)$/im)?.[1]?.trim() ?? '';
}

function countModMentionedAbyssalSockets(item: Item): number {
  let count = 0;
  for (const line of getCleanItemModLines(item)) {
    const enMatch = line.match(/^Has\s+(\d+)\s+Abyssal\s+Sockets?$/i);
    if (enMatch) {
      count = Math.max(count, Number(enMatch[1]));
      continue;
    }
    const zhMatch = line.match(/(?:拥有|擁有)\s*(\d+)\s*(?:个|個)深(?:渊|淵)插槽/);
    if (zhMatch) {
      count = Math.max(count, Number(zhMatch[1]));
    }
  }
  return count;
}

function countModMentionedJewelSockets(item: Item): number {
  let count = 0;
  for (const line of getCleanItemModLines(item)) {
    const enMatch = line.match(/^Has\s+(\d+)\s+Jewel\s+Sockets?$/i);
    if (enMatch) {
      count = Math.max(count, Number(enMatch[1]));
      continue;
    }
    if (/Destroys all Augment Sockets on (?:the|this) item to create a Jewel Socket/i.test(line)) {
      count = Math.max(count, 1);
    }
  }
  return count;
}

function getInherentAbyssalSocketCount(item: Item, game: GameId): number {
  if (game !== 'poe1') return 0;
  const baseLower = item.baseName.trim().toLowerCase();
  const nameLower = item.name.trim().toLowerCase();
  if (baseLower === 'stygian vise') return 1;
  if (nameLower === 'darkness enthroned') return 2;
  if (nameLower === 'shroud of the lightless') return 2;
  if (
    nameLower === 'bubonic trail' ||
    nameLower === 'tombfist' ||
    nameLower === 'lightpoacher' ||
    nameLower === 'hale negator' ||
    nameLower === 'command of the pit'
  ) {
    return 1;
  }
  return 0;
}

/**
 * Detects all Abyssal Sockets and Equipment Jewel Sub-Sockets belonging to `parentSlot`
 * from: (1) parent item's `sockets` (`A` / `J`), (2) parent item's mods (`Has N Abyssal Sockets`, etc.),
 * (3) known Abyssal bases/uniques (Stygian Vise, Darkness Enthroned, Shroud of the Lightless),
 * and (4) any already-populated `build.equipped` sub-socket keys.
 */
export function detectParentItemSubSockets(
  parentSlot: EquipmentSlotId,
  item: Item | undefined,
  build: Build,
): ItemSubSocketInfo[] {
  if (!SUB_SOCKET_PARENT_SLOTS.has(parentSlot) || (build.game !== 'poe2' && (parentSlot.startsWith('Ring ') || parentSlot === 'Amulet'))) return [];

  const equippedMap = build.equipped as Record<string, string | undefined>;
  const effectPct = extractSocketedJewelEffectPct(item);

  let abyssalCount = 0;
  let jewelCount = 0;
  const poe2Sockets = item && build.game === 'poe2' ? getPoe2ItemSockets(item) : undefined;

  if (item) {
    const socketStr = poe2Sockets?.sockets ?? getRawSocketString(item);
    const socketACount = (socketStr.match(/A/gi) ?? []).length;
    const socketJCount = (socketStr.match(/J/gi) ?? []).length;
    const modAbyssCount = countModMentionedAbyssalSockets(item);
    const modJewelCount = countModMentionedJewelSockets(item);
    const inherentAbyss =
      socketACount > 0 || modAbyssCount > 0 ? 0 : getInherentAbyssalSocketCount(item, build.game);

    abyssalCount = Math.max(socketACount, modAbyssCount, inherentAbyss);
    jewelCount = Math.max(socketJCount, modJewelCount, poe2Sockets?.jewelSocketCount ?? item.jewelSocketCount ?? 0);
  }

  // Also include any existing sub-socket keys already present in `build.equipped`
  for (const [slotKey, itemId] of Object.entries(equippedMap)) {
    if (!itemId) continue;
    const mAbyss = slotKey.match(ABYSSAL_SLOT_RE);
    if (mAbyss && mAbyss[1]!.toLowerCase() === parentSlot.toLowerCase()) {
      abyssalCount = Math.max(abyssalCount, Number(mAbyss[2]));
      continue;
    }
    const mJewel = slotKey.match(JEWEL_SLOT_RE);
    if (!poe2Sockets?.hasLayout && mJewel && mJewel[1]!.toLowerCase() === parentSlot.toLowerCase()) {
      jewelCount = Math.max(jewelCount, Number(mJewel[2]));
    }
  }

  const result: ItemSubSocketInfo[] = [];

  for (let i = 1; i <= abyssalCount; i++) {
    const slotKey: SubSocketKey = `${parentSlot} Abyssal Socket ${i}`;
    const equippedItemId = equippedMap[slotKey];
    result.push({
      slotKey,
      parentSlot,
      kind: 'abyssal',
      index: i,
      equippedItemId,
      equippedItem: equippedItemId ? build.items[equippedItemId] : undefined,
      effectPct,
    });
  }

  for (let i = 1; i <= jewelCount; i++) {
    const slotKey: SubSocketKey = `${parentSlot} Jewel Socket ${i}`;
    const equippedItemId = equippedMap[slotKey];
    result.push({
      slotKey,
      parentSlot,
      kind: 'jewel',
      index: i,
      equippedItemId,
      equippedItem: equippedItemId ? build.items[equippedItemId] : undefined,
      effectPct,
    });
  }

  return result;
}

/** PoE 2 keeps jewel sockets separate from augment sockets. PoE 1 counts socket tokens together. */
export function ensureParentSocketsForSubSocket(
  parentItem: Item,
  kind: SubSocketKind,
  socketIdx: number,
  game?: GameId,
): Item {
  if (kind === 'jewel' && (game === 'poe2' || parentItem.jewelSocketCount !== undefined ||
      /^(?:S[\s-]*)+$/i.test(parentItem.sockets ?? ''))) {
    const jewelSocketCount = Math.max(parentItem.jewelSocketCount ?? 0, socketIdx);
    // Fresh uniques have no socket fields. Preserve explicit layouts, including J-only imports.
    const layout = game === 'poe2' && !parentItem.sockets ? getPoe2ItemSockets(parentItem) : undefined;
    const socketCount = layout?.modAugments === 0 ? 0 : parentItem.socketCount ??
      (layout?.sockets ? layout.explicitS : layout?.modAugments ?? layout?.catalogBase?.socketLimit);
    const baseTypeId = parentItem.baseTypeId ?? layout?.catalogBase?.baseTypeId;
    const sockets = parentItem.sockets || (socketCount && socketCount > 0
      ? Array<string>(socketCount).fill('S').join(' ') : undefined);
    if (jewelSocketCount === parentItem.jewelSocketCount && sockets === parentItem.sockets &&
        socketCount === parentItem.socketCount && baseTypeId === parentItem.baseTypeId) return parentItem;
    return { ...parentItem, jewelSocketCount, sockets, socketCount, baseTypeId };
  }
  if (!parentItem.sockets) return parentItem;
  const token = kind === 'abyssal' ? 'A' : 'J';
  const existingCount = (parentItem.sockets.match(new RegExp(token, 'gi')) ?? []).length;
  if (existingCount >= socketIdx) return parentItem;
  const missing = socketIdx - existingCount;
  const nextSockets = `${parentItem.sockets} ${Array<string>(missing).fill(token).join(' ')}`.trim();
  const nextSocketCount = nextSockets.split(/[\s-]+/).filter(Boolean).length;
  return {
    ...parentItem,
    sockets: nextSockets,
    socketCount: nextSocketCount,
  };
}

export function isAbyssalJewelItem(item: Item): boolean {
  return /\b(?:murderous|searching|hypnotic|ghastly)\s+eye\s+jewel\b/i.test(item.baseName) ||
    /(?:凶残|锐利|催眠|苍白)之凝珠宝/.test(item.baseNameZh ?? '');
}

export function isAnyJewelItem(item: Item): boolean {
  return /\bjewel\b/i.test(item.baseName) || /珠宝|珠寶/.test(item.baseNameZh ?? item.nameZh ?? '');
}

export function listStashJewelsForSubSocket(build: Build, kind: SubSocketKind): Item[] {
  return Object.values(build.items).filter((item) => {
    if (kind === 'abyssal') return isAbyssalJewelItem(item);
    return build.game === 'poe2' ? isPoE2JewelItem(item) : isAnyJewelItem(item);
  });
}

export const SUB_SOCKET_JEWEL_PRESETS: readonly SubSocketJewelPreset[] = [
  {
    id: 'abyss_spell_lightning',
    kind: 'abyssal',
    game: 'poe1',
    name: 'Storm Gaze',
    nameZh: '风暴凝视',
    baseName: 'Hypnotic Eye Jewel',
    baseNameZh: '催眠之凝珠宝',
    explicits: [
      '+38 to maximum Life',
      'Adds 10 to 32 Lightning Damage to Spells',
      '+15% to Global Critical Strike Multiplier',
      '+14% to Cold and Lightning Resistances',
    ],
  },
  {
    id: 'abyss_attack_phys',
    kind: 'abyssal',
    game: 'poe1',
    name: 'Rending Eye',
    nameZh: '裂伤之眼',
    baseName: 'Murderous Eye Jewel',
    baseNameZh: '凶残之凝珠宝',
    explicits: [
      '+40 to maximum Life',
      'Adds 12 to 20 Physical Damage to Attacks',
      '6% increased Attack Speed',
      '+14% to Fire and Cold Resistances',
    ],
  },
  {
    id: 'abyss_bow_ele',
    kind: 'abyssal',
    game: 'poe1',
    name: 'Tempest Sight',
    nameZh: '狂风之瞳',
    baseName: 'Searching Eye Jewel',
    baseNameZh: '锐利之凝珠宝',
    explicits: [
      '+38 to maximum Life',
      'Adds 14 to 28 Cold Damage to Bow Attacks',
      'Adds 4 to 42 Lightning Damage to Bow Attacks',
      '+12% to Chaos Resistance',
    ],
  },
  {
    id: 'abyss_es_defence',
    kind: 'abyssal',
    game: 'poe1',
    name: 'Aegis Eye',
    nameZh: '圣盾之眼',
    baseName: 'Hypnotic Eye Jewel',
    baseNameZh: '催眠之凝珠宝',
    explicits: [
      '+40 to maximum Energy Shield',
      '+35 to maximum Life',
      '+12% to all Elemental Resistances',
      '4% increased Cast Speed',
    ],
  },
  {
    id: 'jewel_poe2_sapphire',
    kind: 'jewel',
    name: 'Astral Prism',
    nameZh: '星界棱镜',
    baseName: 'Sapphire',
    baseNameZh: '蓝玉',
    explicits: [
      '15% increased maximum Energy Shield',
      '12% increased Spell Damage',
      '15% increased Critical Hit Chance for Spells',
      '+10% to Lightning Resistance',
    ],
  },
  {
    id: 'jewel_poe2_ruby',
    kind: 'jewel',
    name: 'Crimson Heart',
    nameZh: '绯红之心',
    baseName: 'Ruby',
    baseNameZh: '红玉',
    explicits: [
      '15% increased Armour',
      '15% increased Melee Damage',
      '+2% to maximum Fire Resistance',
      '10% increased Attack Damage',
    ],
  },
  {
    id: 'jewel_poe2_emerald',
    kind: 'jewel',
    name: 'Gale Shard',
    nameZh: '疾风碎片',
    baseName: 'Emerald',
    baseNameZh: '翡翠',
    explicits: [
      '15% increased Evasion Rating',
      '12% increased Projectile Damage',
      '6% increased Attack Speed',
      '12% increased Critical Damage Bonus',
    ],
  },
];

export function instantiateSubSocketPresetJewel(
  preset: SubSocketJewelPreset,
  locale: Locale,
): Item {
  return {
    id: `subjewel_${preset.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: preset.name,
    nameZh: preset.nameZh,
    nameZhTw: toTraditionalZh(preset.nameZh),
    baseName: preset.baseName,
    baseNameZh: preset.baseNameZh,
    baseNameZhTw: toTraditionalZh(preset.baseNameZh),
    rarity: 'RARE',
    slotType: 'Any',
    quality: 0,
    implicits: [],
    explicits: [...preset.explicits],
    ...(locale ? {} : {}),
  };
}

import type { Build, ClusterJewelSize, Item, Locale, PassiveTreeData } from '@webpob/core';
import { localizeText, uiText } from '@webpob/i18n';

export const POE2_VOICES_SINISTER_SOCKET_IDS = [62152, 26178, 23960, 39087] as const;
export const POE2_ALL_SINISTER_SOCKET_IDS = [62152, 26178, 23960, 39087, 3367, 11184] as const;

export interface Poe2JewelSocketEntry {
  nodeId: number;
  depth: 0 | 1 | 2;
  parentSocketId?: number;
  label: string;
  allocated: boolean;
  /** PoE 2 passive tree jewel sockets do not use PoE 1 Cluster Jewels (`null`). */
  maxClusterSize: ClusterJewelSize | null;
  item?: Item;
  sinisterOnlyNonUnique?: boolean;
  basicJewelOnly?: boolean;
}

export function isPoe2SinisterJewelSocketId(nodeId: number): boolean {
  return (POE2_ALL_SINISTER_SOCKET_IDS as readonly number[]).includes(nodeId);
}

export function isPoe2BasicOnlyJewelSocket(nodeId: number, tree?: PassiveTreeData): boolean {
  if (nodeId === 17788) return true;
  const node = tree?.nodes[nodeId];
  return Boolean(
    node &&
      ((node as PassiveNodeLike).containJewelSocket ||
        (node.stats ?? []).some((line) => /bonuses gained from Socketed Jewel|Effect of the Socketed Jewel/i.test(line))),
  );
}

interface PassiveNodeLike {
  containJewelSocket?: boolean;
}

/**
 * Validates whether `item` is eligible to be socketed into `nodeId` on the PoE 2 passive tree:
 * - Sinister sockets (`Voices` `62152..39087` and `Zarokh's Gift` `11184`/`3367`): non-Unique / non-Relic only.
 * - Lich `Crystalline Phylactery` (`17788`): basic non-Unique, non-Time-Lost, non-Timeless jewels only.
 */
export function canSocketPoe2JewelInNode(
  nodeId: number,
  item: Item | undefined | null,
  tree?: PassiveTreeData,
): boolean {
  if (!item) return true;
  const isUniqueOrRelic = item.rarity === 'UNIQUE' || String(item.rarity) === 'RELIC';
  if (isPoe2SinisterJewelSocketId(nodeId)) {
    return !isUniqueOrRelic;
  }
  if (isPoe2BasicOnlyJewelSocket(nodeId, tree)) {
    if (isUniqueOrRelic) return false;
    if (/time-lost|timeless|失落的|时迭|時迭|永恒|永恆/i.test(item.baseName)) return false;
  }
  return true;
}

/**
 * Classifies PoE 2 passive tree jewels (Ruby, Emerald, Sapphire, Diamond, Time-Lost *,
 * or explicit Jewel bases) while avoiding false positives on rings/flasks/gear.
 */
export function isPoE2JewelItem(item: Item | undefined | null): boolean {
  if (!item) return false;
  const base = item.baseName.trim();
  if (/^(?:Timeless Jewel|永恒珠宝|永恆珠寶)$/i.test(base)) return true;
  if (/\bjewel\b/i.test(base)) return true;
  return (
    !/\b(?:ring|flask|amulet|belt|buckler|shield|sceptre|wand)\b/i.test(base) &&
    /^(?:(?:Time-Lost|失落的|时迭|時迭)\s*)?(?:Diamond|Emerald|Ruby|Sapphire|宝钻|翡翠|翠绿|翠綠|红玉|蓝玉|寶鑽|紅玉|藍玉|红宝石|绿宝石|蓝宝石|钻石)$/i.test(base)
  );
}

const POE2_ZAROKH_GIFT_LINE_RE =
  /^(?:Allocates|配置|涂油\s*[:：]|塗油\s*[:：]|已涂油|已塗油)\s*(?:Zarokh['’]?s\s+Gift|扎洛卡之[赠贈])|(?:Zarokh['’]?s\s+Gift|扎洛卡之[赠贈])\s*[:：]\s*(?:涂油|塗油)$/i;

function itemGrantsPoe2ZarokhGift(item: Item | undefined): boolean {
  if (!item) return false;
  const lines = [
    ...item.implicits,
    ...item.explicits,
    ...(item.rawText ? item.rawText.split(/\r?\n/) : []),
  ];
  for (const raw of lines) {
    const plain = raw.replace(/\{[^}]+\}/g, '').trim();
    if (plain && POE2_ZAROKH_GIFT_LINE_RE.test(plain)) return true;
  }
  return false;
}

function isPoe2ZarokhGiftActiveInBuild(
  build: Build,
  tree: PassiveTreeData,
  activeNodeSet: ReadonlySet<number>,
): boolean {
  if (activeNodeSet.has(11184)) return true;
  const inactiveSlots =
    build.activeWeaponSet === 2
      ? new Set(['Weapon 1', 'Weapon 1 Swap'])
      : new Set(['Weapon 2', 'Weapon 2 Swap']);
  for (const [slot, itemId] of Object.entries(build.equipped ?? {})) {
    if (!itemId || inactiveSlots.has(slot)) continue;
    if (itemGrantsPoe2ZarokhGift(build.items[itemId])) return true;
  }
  const socketed = build.tree.socketedJewels ?? {};
  for (const id of [...activeNodeSet].sort((a, b) => a - b)) {
    if (id === 11184 || id === 3367 || id === 17788) continue;
    if (tree.nodes[id]?.kind !== 'jewel') continue;
    const jewel = build.items[socketed[id] ?? ''];
    if (itemGrantsPoe2ZarokhGift(jewel)) return true;
  }
  return false;
}

/**
 * Returns the ordered list of allocated or occupied PoE 2 passive tree jewel sockets
 * (respecting active Weapon Set 1/2 passive allocations, EN / `zh-CN` / `zh-TW`).
 */
export function listPoe2JewelSocketEntries(
  build: Build,
  tree: PassiveTreeData,
  locale: Locale,
): Poe2JewelSocketEntry[] {
  const socketed = build.tree.socketedJewels ?? {};
  const activeNodeSet = new Set<number>([
    ...build.tree.allocatedNodeIds,
    ...(build.activeWeaponSet === 2
      ? build.tree.weaponSet2NodeIds
      : build.tree.weaponSet1NodeIds),
  ]);
  const zarokhActive = isPoe2ZarokhGiftActiveInBuild(build, tree, activeNodeSet);

  const poe2SocketIds = new Set<number>();
  for (const id of activeNodeSet) {
    if (tree.nodes[id]?.kind === 'jewel' || id === 17788 || id === 11184) poe2SocketIds.add(id);
  }
  if (zarokhActive) {
    poe2SocketIds.add(11184);
  }
  for (const idStr of Object.keys(socketed)) {
    const id = Number(idStr);
    if (Number.isFinite(id) && socketed[id]) poe2SocketIds.add(id);
  }

  const sinisterIds = [62152, 26178, 23960, 39087];
  let voicesParent: number | undefined;
  let sinisterCount = 0;
  for (const id of [...activeNodeSet].sort((a, b) => a - b)) {
    if (tree.nodes[id]?.kind !== 'jewel') continue;
    const jewel = build.items[socketed[id] ?? ''];
    if (!jewel || !/^(?:Voices|天神之音)$/i.test(jewel.name)) continue;
    const match = [...jewel.implicits, ...jewel.explicits, jewel.rawText ?? ''].join('\n').match(/Allocates ([234]) Sinister Jewel sockets/i);
    if (!match) continue;
    voicesParent = id;
    sinisterCount = Number(match[1]);
    for (const socketId of sinisterIds.slice(0, sinisterCount)) poe2SocketIds.add(socketId);
    break;
  }
  const sortedPoe2 = [...poe2SocketIds].sort((a, b) => {
    const aSinister = sinisterIds.includes(a), bSinister = sinisterIds.includes(b);
    if (aSinister !== bSinister) return aSinister ? 1 : -1;
    if (aSinister && bSinister) return sinisterIds.indexOf(a) - sinisterIds.indexOf(b);
    const aOcc = socketed[a] ? 0 : 1;
    const bOcc = socketed[b] ? 0 : 1;
    if (aOcc !== bOcc) return aOcc - bOcc;
    return a - b;
  });

  const entries: Poe2JewelSocketEntry[] = [];
  for (const id of sortedPoe2) {
    const itemId = socketed[id];
    const item = itemId ? build.items[itemId] : undefined;
    const node = tree.nodes[id];
    const sinisterIndex = sinisterIds.indexOf(id);
    const sinisterActive = sinisterIndex >= 0 && sinisterIndex < sinisterCount;
    const isSinister = isPoe2SinisterJewelSocketId(id);
    const isBasicOnly = isPoe2BasicOnlyJewelSocket(id, tree);
    const baseLabel = node
      ? localizeText(node.name, locale)
      : uiText(locale, '珠宝插槽', 'Jewel Socket', '珠寶插槽');
    entries.push({
      nodeId: id,
      depth: 0,
      label: sinisterIndex >= 0 ? uiText(locale, `恶劣珠宝插槽 #${sinisterIndex + 1}`, `Sinister Jewel Socket #${sinisterIndex + 1}`, `惡劣珠寶插槽 #${sinisterIndex + 1}`) : `${baseLabel} #${id}`,
      ...(isSinister ? { sinisterOnlyNonUnique: true } : {}),
      ...(sinisterIndex >= 0 ? { parentSocketId: voicesParent } : {}),
      ...(isBasicOnly ? { basicJewelOnly: true } : {}),
      allocated:
        sinisterIndex >= 0
          ? sinisterActive
          : id === 11184
            ? zarokhActive
            : id === 3367
              ? zarokhActive && !socketed[11184]
              : activeNodeSet.has(id),
      maxClusterSize: null,
      item,
    });
  }

  return entries;
}

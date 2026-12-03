import type { Build, ClusterJewelSize, Item, Locale, PassiveTreeData } from '@webpob/core';
import { localizeText, uiText } from '@webpob/i18n';

export interface Poe2JewelSocketEntry {
  nodeId: number;
  depth: 0 | 1 | 2;
  parentSocketId?: number;
  label: string;
  allocated: boolean;
  /** PoE 2 passive tree jewel sockets do not use PoE 1 Cluster Jewels (`null`). */
  maxClusterSize: ClusterJewelSize | null;
  item?: Item;
}

/**
 * Classifies PoE 2 passive tree jewels (Ruby, Emerald, Sapphire, Diamond, Time-Lost *,
 * or explicit Jewel bases) while avoiding false positives on rings/flasks/gear.
 */
export function isPoE2JewelItem(item: Item | undefined | null): boolean {
  if (!item) return false;
  const base = item.baseName.trim();
  if (/\bjewel\b/i.test(base)) return true;
  return (
    !/\b(?:ring|flask|amulet|belt|buckler|shield|sceptre|wand)\b/i.test(base) &&
    /^(?:(?:Time-Lost|失落的)\s*)?(?:Diamond|Emerald|Ruby|Sapphire|宝钻|翡翠|红玉|蓝玉|寶鑽|紅玉|藍玉)$/i.test(base)
  );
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

  const poe2SocketIds = new Set<number>();
  for (const id of activeNodeSet) {
    if (tree.nodes[id]?.kind === 'jewel') poe2SocketIds.add(id);
  }
  for (const idStr of Object.keys(socketed)) {
    const id = Number(idStr);
    if (Number.isFinite(id) && socketed[id]) poe2SocketIds.add(id);
  }

  const sortedPoe2 = [...poe2SocketIds].sort((a, b) => {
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
    const baseLabel = node
      ? localizeText(node.name, locale)
      : uiText(locale, '珠宝插槽', 'Jewel Socket', '珠寶插槽');
    entries.push({
      nodeId: id,
      depth: 0,
      label: `${baseLabel} #${id}`,
      allocated: activeNodeSet.has(id),
      maxClusterSize: null,
      item,
    });
  }

  return entries;
}

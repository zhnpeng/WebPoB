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
  sinisterOnlyNonUnique?: boolean;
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
    if (tree.nodes[id]?.kind === 'jewel' || id === 17788 || id === 11184) poe2SocketIds.add(id);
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
    const baseLabel = node
      ? localizeText(node.name, locale)
      : uiText(locale, '珠宝插槽', 'Jewel Socket', '珠寶插槽');
    entries.push({
      nodeId: id,
      depth: 0,
      label: sinisterIndex >= 0 ? uiText(locale, `恶劣珠宝插槽 #${sinisterIndex + 1}`, `Sinister Jewel Socket #${sinisterIndex + 1}`, `惡劣珠寶插槽 #${sinisterIndex + 1}`) : `${baseLabel} #${id}`,
      ...(sinisterIndex >= 0 ? { sinisterOnlyNonUnique: true, parentSocketId: voicesParent } : {}),
      allocated: sinisterActive || activeNodeSet.has(id),
      maxClusterSize: null,
      item,
    });
  }

  return entries;
}

import type { Build, GameId, Item, Locale, PassiveTreeData } from '@webpob/core';
import {
  isPoE1JewelItem,
  listPoE1JewelSocketEntries,
  type BuildJewelSocketEntry,
} from './poe1/clusterSubgraphLayout';
import { canSocketPoe2JewelInNode, isPoE2JewelItem, listPoe2JewelSocketEntries } from './poe2/poe2JewelSockets';

export { canSocketPoe2JewelInNode };
export type { BuildJewelSocketEntry };

/**
 * Thin dual-game dispatcher for passive tree jewel classification.
 * When `game` is provided, delegates strictly to the active game's domain helper.
 */
export function isJewelItem(item: Item | undefined | null, game?: GameId): boolean {
  if (game === 'poe2') return isPoE2JewelItem(item);
  if (game === 'poe1') return isPoE1JewelItem(item);
  return isPoE1JewelItem(item) || isPoE2JewelItem(item);
}

/**
 * Thin dual-game dispatcher for passive tree jewel socket entries consumed by
 * `ItemsTab` and `GearSummaryDrawer` (delegates PoE 1 -> `poe1/`, PoE 2 -> `poe2/`).
 */
export function listBuildJewelSocketEntries(
  build: Build,
  tree: PassiveTreeData,
  locale: Locale,
): BuildJewelSocketEntry[] {
  if (build.game === 'poe2') {
    return listPoe2JewelSocketEntries(build, tree, locale);
  }
  return listPoE1JewelSocketEntries(build, tree, locale);
}

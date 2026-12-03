import type { Build, Locale, PassiveTreeData } from '@webpob/core';
import { listPoE1JewelSocketEntries, type BuildJewelSocketEntry } from './poe1/clusterSubgraphLayout';
import { listPoe2JewelSocketEntries } from './poe2/poe2JewelSockets';

export type { BuildJewelSocketEntry };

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

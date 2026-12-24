import { inferPoe2AugmentSockets, inferPoe2JewelSockets } from '@webpob/codec';
import type { Item } from '@webpob/core';
import { getBaseItemStats } from '@webpob/data';

/** A parsed S-only layout or augment override replaces the base's default jewel socket. */
export function getPoe2ItemSockets(item: Item) {
  const catalogBase = getBaseItemStats(item.baseName, 0, 'poe2', item);
  const sockets = item.sockets || item.rawText?.match(/^\s*(?:Sockets|插槽)\s*[:：][ \t]*(.+)$/im)?.[1]?.trim();
  const tokens = sockets?.split(/[\s-]+/) ?? [];
  const explicitS = tokens.filter(t => /^S$/i.test(t)).length;
  const explicitJ = tokens.filter(t => /^J$/i.test(t)).length;
  const modAugments = inferPoe2AugmentSockets(item);
  const modJewels = inferPoe2JewelSockets(item);
  const hasLayout = Boolean(sockets) || modAugments !== undefined || modJewels !== undefined || item.jewelSocketCount !== undefined;
  const jewelSocketCount = hasLayout
    ? Math.max(explicitJ, modJewels ?? 0, item.jewelSocketCount ?? 0)
    : catalogBase?.jewelSocketLimit ?? 0;
  return { catalogBase, sockets, explicitS, modAugments, hasLayout, jewelSocketCount };
}

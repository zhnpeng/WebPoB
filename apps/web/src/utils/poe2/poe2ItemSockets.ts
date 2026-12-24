import { inferPoe2AugmentSockets, inferPoe2JewelSockets } from '@webpob/codec';
import type { Item } from '@webpob/core';
import { getBaseItemStats, getUniquesForGame, lookupUniqueNameEnFromZh } from '@webpob/data';

export function uniqueSocketLayout(item: Item) {
  if (item.rarity !== 'UNIQUE') return undefined;
  const name = lookupUniqueNameEnFromZh(item.name, 'poe2') ?? item.name;
  return getUniquesForGame('poe2').find(u => u.en === name)?.sk;
}

export function convertsAugmentsToJewel(item: Item) {
  return item.runes?.some(name => /^Cadigan['’]s Epiphany$/i.test(name)) ||
    /^Rune:\s*Cadigan['’]s Epiphany\s*$/im.test(item.rawText ?? '') ||
    inferPoe2AugmentSockets(item) === 0 && !!inferPoe2JewelSockets(item);
}

/** A parsed S-only layout or augment override replaces the base's default jewel socket. */
export function getPoe2ItemSockets(item: Item) {
  const catalogBase = getBaseItemStats(item.baseName, 0, 'poe2', item);
  if (convertsAugmentsToJewel(item)) {
    return { catalogBase, sockets: 'J', explicitS: 0, modAugments: 0, hasLayout: true, jewelSocketCount: 1 };
  }
  const sockets = item.sockets || item.rawText?.match(/^\s*(?:Sockets|插槽)\s*[:：][ \t]*(.+)$/im)?.[1]?.trim() || uniqueSocketLayout(item);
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

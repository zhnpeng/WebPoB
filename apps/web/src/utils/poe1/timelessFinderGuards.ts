import type { Build } from '@webpob/core';
import { parseTimelessJewel, type TimelessFinderJewelId, type TimelessFinderSocket } from '@webpob/calc';

export function evaluateTimelessSearchGuard({ desired, minimum, exactSeed, requiredAscendancy }: {
  desired: ReadonlyArray<{ modId: number; weight: number; minCount: number }>;
  minimum: number;
  exactSeed: string;
  requiredAscendancy: string;
}): { allowed: true; effectiveMinTotalWeight: number } | { allowed: false; reason: 'missing_desired_mods' | 'no_positive_weight_for_minimum' } {
  const safeMin = Number.isFinite(minimum) ? minimum : 0;
  if (exactSeed.trim()) return { allowed: true, effectiveMinTotalWeight: desired.length ? safeMin : 0 };
  if (!desired.length) {
    return requiredAscendancy.trim()
      ? { allowed: true, effectiveMinTotalWeight: Math.min(safeMin, 0) }
      : { allowed: false, reason: 'missing_desired_mods' };
  }
  if (safeMin > 0 && !desired.some(mod => Number.isFinite(mod.weight) && mod.weight > 0)) {
    return { allowed: false, reason: 'no_positive_weight_for_minimum' };
  }
  return { allowed: true, effectiveMinTotalWeight: safeMin };
}

const jewelKeys: Record<string, TimelessFinderJewelId> = {
  'Lethal Pride': 'lethalPride',
  'Brutal Restraint': 'brutalRestraint',
  'Militant Faith': 'militantFaith',
  'Elegant Hubris': 'elegantHubris',
  'Heroic Tragedy': 'heroicTragedy',
  'Glorious Vanity': 'gloriousVanity',
  'Festering Vengeance': 'festeringVengeance',
  'Extinguishing Grasp': 'extinguishingGrasp',
  'Baleful Dominion': 'balefulDominion',
  'Destructive Aspiration': 'destructiveAspiration',
  'Reclaimed Malevolence': 'reclaimedMalevolence',
};

export function detectEquippedTimelessJewel(build: Build, sockets: readonly TimelessFinderSocket[], requestedSocketId?: number):
  { socketNodeId: number; jewelKey: TimelessFinderJewelId; conqueror?: string } | null {
  const requested = sockets.find(socket => socket.nodeId === requestedSocketId);
  const candidates = requested ? [requested] : sockets.filter(socket => socket.allocated);
  for (const socket of candidates) {
    const itemId = build.tree.socketedJewels?.[socket.nodeId];
    const item = itemId && build.items[itemId];
    const parsed = item && parseTimelessJewel(item);
    const jewelKey = parsed && jewelKeys[parsed.jewelType];
    if (parsed && jewelKey) return { socketNodeId: socket.nodeId, jewelKey, conqueror: parsed.conqueror };
  }
  return null;
}

export function isTimelessSmallNodeMod(mod: { id: number; rawId: string }): boolean {
  return mod.id >= 0 && !/_notable(?:_|$)/.test(mod.rawId);
}

export function hasSmallPassiveTimelessChanges(jewelKey: TimelessFinderJewelId): boolean {
  return ['gloriousVanity', 'festeringVengeance', 'extinguishingGrasp', 'balefulDominion',
    'destructiveAspiration', 'reclaimedMalevolence'].includes(jewelKey);
}

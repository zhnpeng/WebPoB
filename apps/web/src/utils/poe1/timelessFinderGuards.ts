import type { Build } from '@webpob/core';
import {
  parseTimelessJewel,
  type TimelessFinderJewel,
  type TimelessFinderJewelId,
  type TimelessFinderSocket,
} from '@webpob/calc';

export type TimelessSearchGuardResult =
  | { allowed: true; effectiveMinTotalWeight: number; overriddenMinimum?: number }
  | { allowed: false; reason: 'missing_desired_mods' | 'no_positive_weight_for_minimum' };

export function evaluateTimelessSearchGuard({ desired, minimum, exactSeed, requiredAscendancy }: {
  desired: ReadonlyArray<{ modId: number; weight: number; minCount: number }>;
  minimum: number;
  exactSeed: string;
  requiredAscendancy: string;
}): TimelessSearchGuardResult {
  const safeMin = Number.isFinite(minimum) ? minimum : 0;
  if (exactSeed.trim()) {
    if (!desired.length && safeMin > 0) {
      return { allowed: true, effectiveMinTotalWeight: 0, overriddenMinimum: safeMin };
    }
    return { allowed: true, effectiveMinTotalWeight: safeMin };
  }
  if (!desired.length) {
    if (requiredAscendancy.trim()) {
      return safeMin > 0
        ? { allowed: false, reason: 'no_positive_weight_for_minimum' }
        : { allowed: true, effectiveMinTotalWeight: safeMin };
    }
    return { allowed: false, reason: 'missing_desired_mods' };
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

export interface DetectedEquippedTimelessJewel {
  socketNodeId: number;
  jewelKey: TimelessFinderJewelId;
  conqueror: string;
  legacyConqueror?: string;
}

export function detectEquippedTimelessJewel(
  build: Build,
  sockets: readonly TimelessFinderSocket[],
  requestedSocketId?: number,
  jewels?: readonly Pick<TimelessFinderJewel, 'id' | 'conquerors'>[],
): DetectedEquippedTimelessJewel | null {
  const requested = sockets.find(socket => socket.nodeId === requestedSocketId);
  const candidates = requested ? [requested] : sockets.filter(socket => socket.allocated);
  for (const socket of candidates) {
    const itemId = build.tree.socketedJewels?.[socket.nodeId];
    const item = itemId && build.items[itemId];
    const parsed = item && parseTimelessJewel(item);
    const jewelKey = parsed && jewelKeys[parsed.jewelType];
    if (!parsed || !jewelKey) continue;
    const jewelMeta = jewels?.find(entry => entry.id === jewelKey);
    if (jewelMeta) {
      const matched = jewelMeta.conquerors.find(
        entry => entry.id.toLowerCase() === parsed.conqueror.toLowerCase(),
      );
      if (matched) {
        return { socketNodeId: socket.nodeId, jewelKey, conqueror: matched.id };
      }
      return {
        socketNodeId: socket.nodeId,
        jewelKey,
        conqueror: jewelMeta.conquerors.length > 1 ? 'any' : (jewelMeta.conquerors[0]?.id ?? ''),
        ...(parsed.conqueror ? { legacyConqueror: parsed.conqueror } : {}),
      };
    }
    return { socketNodeId: socket.nodeId, jewelKey, conqueror: parsed.conqueror };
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

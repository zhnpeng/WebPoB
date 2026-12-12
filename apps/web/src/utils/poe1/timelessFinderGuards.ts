import type { Build, Item } from '@webpob/core';
import { findShortestPathToNode, getTreeForGame, resolvePassiveUnlockSet } from '@webpob/data';
import { normalizeActiveBuildSets, socketJewelInBuild } from '../itemBuildTransition';
import {
  parseTimelessJewel,
  resolveActiveAlternateClassStartIds,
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

const LEGACY_FINDER_PATTERNS: ReadonlyArray<{
  pattern: RegExp;
  jewelKey: TimelessFinderJewelId;
}> = [
  { pattern: /Bathed in the blood of \d+ sacrificed in the name of (Zerphi)\b/i, jewelKey: 'gloriousVanity' },
  { pattern: /Commanded leadership over \d+ warriors under (Kiloava)\b/i, jewelKey: 'lethalPride' },
  { pattern: /Denoted service of \d+ dekhara in the akhara of (Deshret)\b/i, jewelKey: 'brutalRestraint' },
  { pattern: /Commissioned \d+ coins to commemorate (Chitus)\b/i, jewelKey: 'elegantHubris' },
];

function detectLegacyTimelessText(item: Build['items'][string]): { jewelKey: TimelessFinderJewelId; conqueror: string } | null {
  const lines = [
    ...item.implicits,
    ...item.explicits,
    ...(item.rawText ? item.rawText.split(/\r?\n/) : []),
  ];
  for (const raw of lines) {
    for (const part of raw.split(/\r?\n/)) {
      for (const { pattern, jewelKey } of LEGACY_FINDER_PATTERNS) {
        const m = part.match(pattern);
        if (m?.[1]) {
          const cap = m[1][0]!.toUpperCase() + m[1].slice(1).toLowerCase();
          return { jewelKey, conqueror: cap };
        }
      }
    }
  }
  return null;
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
    if (!item) continue;
    const parsed = parseTimelessJewel(item);
    const parsedJewelKey = parsed && jewelKeys[parsed.jewelType];
    const legacy = !parsed || !parsedJewelKey ? detectLegacyTimelessText(item) : null;
    const detected = parsed && parsedJewelKey
      ? { jewelKey: parsedJewelKey, conqueror: parsed.conqueror, fromLegacy: false }
      : legacy
        ? { ...legacy, fromLegacy: true }
        : null;
    if (!detected) continue;
    const { jewelKey, conqueror, fromLegacy } = detected;
    const jewelMeta = jewels?.find(entry => entry.id === jewelKey);
    if (jewelMeta) {
      const matched = jewelMeta.conquerors.find(
        entry => entry.id.toLowerCase() === conqueror.toLowerCase(),
      );
      if (matched) {
        return { socketNodeId: socket.nodeId, jewelKey, conqueror: matched.id };
      }
      return {
        socketNodeId: socket.nodeId,
        jewelKey,
        conqueror: jewelMeta.conquerors.length > 1 ? 'any' : (jewelMeta.conquerors[0]?.id ?? ''),
        ...(conqueror ? { legacyConqueror: conqueror } : {}),
      };
    }
    return fromLegacy
      ? { socketNodeId: socket.nodeId, jewelKey, conqueror: 'any', legacyConqueror: conqueror }
      : { socketNodeId: socket.nodeId, jewelKey, conqueror };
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

export function equipTimelessFinderItem(build: Build, socketNodeId: number, item: Item): Build {
  const tree = getTreeForGame(build.game, build.tree.treeVersion);
  const socket = tree.nodes[socketNodeId];
  if (build.game !== 'poe1' || socket?.kind !== 'jewel' || socket.ascendancyId || socketNodeId >= 65536) {
    throw new RangeError('Invalid Timeless Jewel socket');
  }
  const allocated = new Set(build.tree.allocatedNodeIds);
  if (!allocated.has(socketNodeId)) {
    const starts = resolveActiveAlternateClassStartIds(build, tree, { mode: 'all' });
    const unlocked = resolvePassiveUnlockSet(tree, new Set([...allocated, ...starts]), build.tree.masteryEffects, build.ascendancyId);
    const path = findShortestPathToNode(tree, new Set(unlocked), socketNodeId);
    if (!path.length) throw new RangeError('Unreachable Timeless Jewel socket');
    for (const id of path) allocated.add(id);
  }
  const candidate = { ...build, tree: { ...build.tree, allocatedNodeIds: [...allocated] } };
  return normalizeActiveBuildSets(socketJewelInBuild(candidate, socketNodeId, item, tree));
}

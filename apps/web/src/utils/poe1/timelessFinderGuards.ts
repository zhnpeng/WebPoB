import type { Build, Item } from '@webpob/core';
import { formatItemToPobText } from '@webpob/codec';
import { getTimelessJewelData, getTreeForGame } from '@webpob/data';
import { allocateAndSocketJewelInBuild, isPoe1InvalidHistoricJewelSocket, normalizeActiveBuildSets, resolveReusableSocketJewelId } from '../itemBuildTransition';
import { getPoe1TimelessSessionDraft } from '../jewelWorkshopSession';
import {
  listMilitantFaithDevotionMods,
  listZorathAscendancyNotables,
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
  seed?: number;
  devotionVariant1?: number;
  devotionVariant2?: number;
  requiredAscendancy?: string;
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

function detectLegacyTimelessText(item: Item) {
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
          const seed = m[0].match(/\b(\d{2,6})\b/)?.[1];
          return { jewelKey, conqueror: cap, seed: seed ? Number(seed) : undefined };
        }
      }
    }
  }
  return null;
}

function parseFinderJewel(item: Item) {
  const parsed = parseTimelessJewel(item);
  const parsedKey = parsed && jewelKeys[parsed.jewelType];
  const legacy = parsedKey ? null : detectLegacyTimelessText(item);
  return { parsed, legacy, jewelKey: parsedKey ?? legacy?.jewelKey };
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
    const detected = detectTimelessItem(item, socket.nodeId, jewels);
    if (detected) return detected;
  }
  return null;
}

function detectTimelessItem(
  item: Item,
  socketNodeId: number,
  jewels?: readonly Pick<TimelessFinderJewel, 'id' | 'conquerors'>[],
): DetectedEquippedTimelessJewel | null {
  const { parsed, legacy, jewelKey } = parseFinderJewel(item);
  const conqueror = legacy?.conqueror ?? parsed?.conqueror;
  if (!jewelKey || !conqueror) return null;
  const jewelMeta = jewels?.find(entry => entry.id === jewelKey);
  const matched = jewelMeta?.conquerors.find(entry => entry.id.toLowerCase() === conqueror.toLowerCase());
  const detected: DetectedEquippedTimelessJewel = {
    socketNodeId, jewelKey, conqueror: matched?.id ?? conqueror,
    seed: legacy?.seed ?? parsed?.seed,
  };
  if (!matched && (legacy || jewelMeta)) {
    detected.legacyConqueror = conqueror;
    detected.conqueror = jewelMeta?.conquerors.length === 1 ? jewelMeta.conquerors[0]!.id : 'any';
  }
  if (getTimelessJewelData('poe1')) {
    if (jewelKey === 'militantFaith' && parsed?.devotionLines.length) {
      const variants = listMilitantFaithDevotionMods('en');
      const ids = parsed.devotionLines.map(line =>
        variants.find(mod => mod.statLine.toLowerCase() === line.trim().toLowerCase())?.id);
      [detected.devotionVariant1, detected.devotionVariant2] = ids;
    }
    if (conqueror === 'Zorath') {
      const text = [...item.implicits, ...item.explicits, item.rawText ?? ''].join('\n').toLowerCase();
      for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
        const notable = listZorathAscendancyNotables(locale).find(mod =>
          text.includes(mod.name.toLowerCase()) || text.includes(mod.id));
        if (notable) {
          detected.requiredAscendancy = notable.id;
          break;
        }
      }
    }
  }
  return detected;
}

export function resolveTimelessFinderState(
  socketNodeId: number,
  equipped: DetectedEquippedTimelessJewel | null,
  jewels: readonly TimelessFinderJewel[],
  opts?: { hydrateExactSeed?: boolean; buildId?: string },
) {
  if (equipped) {
    const hydrateExactSeed = opts?.hydrateExactSeed ?? true;
    return {
      ...equipped,
      exactSeed: hydrateExactSeed && equipped.seed ? String(equipped.seed) : '',
      desired: [],
      minimum: 0,
    };
  }
  const draft = getPoe1TimelessSessionDraft(socketNodeId, opts?.buildId);
  const jewel = jewels.find(entry => entry.id === draft?.jewelKey);
  return draft && jewel ? { ...draft, jewelKey: jewel.id, legacyConqueror: undefined } : null;
}

export function canApplyExactTimelessSeed(jewel: TimelessFinderJewel | undefined, conqueror: string, exactSeed: string): boolean {
  const seed = Number(exactSeed.trim());
  return Boolean(jewel && conqueror !== 'any' && jewel.conquerors.some(entry => entry.id === conqueror)
    && /^\d+$/.test(exactSeed.trim()) && seed >= jewel.minSeed && seed <= jewel.maxSeed
    && (seed - jewel.minSeed) % jewel.seedStep === 0);
}

export function isTimelessSmallNodeMod(mod: { id: number; rawId: string }): boolean {
  return mod.id >= 0 && !/_notable(?:_|$)/.test(mod.rawId);
}

export function hasSmallPassiveTimelessChanges(jewelKey: TimelessFinderJewelId): boolean {
  return ['gloriousVanity', 'festeringVengeance', 'extinguishingGrasp', 'balefulDominion',
    'destructiveAspiration', 'reclaimedMalevolence'].includes(jewelKey);
}

function mergeTimelessItemWithSource(current: Item, item: Item, id: string): Item {
  const merged: Item = {
    ...current, id,
    implicits: [...current.implicits],
    explicits: [...item.explicits],
    modLines: [
      ...(current.modLines?.filter(mod => mod.bucket !== 'explicit')
        ?? current.implicits.map(line => ({ bucket: 'implicit' as const, line }))),
      ...(item.modLines?.filter(mod => mod.bucket === 'explicit')
        ?? item.explicits.map(line => ({ bucket: 'explicit' as const, line }))),
    ],
  };
  const formattedRaw = formatItemToPobText(merged, 'poe1');
  merged.rawText = /^(?:Limited to|仅限|僅限)\s*[:：]/im.test(formattedRaw)
    ? formattedRaw
    : formattedRaw.replace(/^Implicits:/m, 'Limited to: 1 Historic\nImplicits:');
  return merged;
}

export function equipTimelessFinderItem(build: Build, socketNodeId: number, item: Item): Build {
  const tree = getTreeForGame(build.game, build.tree.treeVersion);
  const socket = tree.nodes[socketNodeId];
  if (build.game !== 'poe1' || socket?.kind !== 'jewel' || socket.ascendancyId || isPoe1InvalidHistoricJewelSocket(socketNodeId)) {
    throw new RangeError('Invalid Timeless Jewel socket');
  }
  const currentId = build.tree.socketedJewels?.[socketNodeId];
  const current = currentId && build.items[currentId];
  const source = current && detectTimelessItem(current, socketNodeId);
  const incoming = detectTimelessItem(item, socketNodeId);
  let replacement = item;
  if (current && source && incoming && source.jewelKey === incoming.jewelKey) {
    const id = resolveReusableSocketJewelId(build, socketNodeId, 'timeless');
    const unchanged = source.conqueror === incoming.conqueror && source.legacyConqueror === incoming.legacyConqueror
      && source.seed === incoming.seed && source.devotionVariant1 === incoming.devotionVariant1
      && source.devotionVariant2 === incoming.devotionVariant2 && source.requiredAscendancy === incoming.requiredAscendancy;
    replacement = unchanged ? { ...current, id } : mergeTimelessItemWithSource(current, item, id);
  } else if (current || build.items[item.id]) {
    replacement = { ...item, id: `timeless-${crypto.randomUUID()}` };
  }
  const next = allocateAndSocketJewelInBuild(build, socketNodeId, replacement, tree);
  if (next === build) throw new RangeError('Unreachable Timeless Jewel socket');
  return normalizeActiveBuildSets(next);
}

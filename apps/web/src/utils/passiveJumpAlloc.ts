import type { Build, Item, PassiveTreeData } from '@webpob/core';
import { getJewelRadiusPx, resolveActiveAlternateClassStartIds } from '@webpob/calc';
import { areNodeUnlockConstraintsMet, resolvePassiveUnlockSet } from '@webpob/data';
import { normalizeStatLineToEn } from '@webpob/i18n';
import { resolveJewelRadiusSpec, type JewelRadiusSpec } from './jewelRadius';

const JUMP_JEWEL_NAME_RE =
  /^(From Nothing|无根之源|無根之源|从无到有|從無到有|无中生有|無中生有|Controlled Metamorphosis|可控变形|可控變形|Thread of Hope|Intuitive Leap|Impossible Escape)$/i;
const JUMP_JEWEL_MOD_RE = /can be Allocated without being connected/i;
const REMOTE_KEYSTONE_MOD_RE =
  /(?:Passive Skills|Passives) in Radius of (.+?) can be Allocated without/i;
const ENTWINED_REALITIES_MOD_RE =
  /Non-Keystone Passive Skills in Medium Radius of allocated Keystone Passive Skills can be allocated without being connected/i;

function isJumpCapableJewel(item: Item): { capable: boolean; allowKeystones: boolean; isRemoteKeystone: boolean } {
  const lines = [...item.implicits, ...item.explicits, item.rawText ?? '']
    .map((line) => normalizeStatLineToEn(line.replace(/\{[^}]+\}/g, '')))
    .join('\n');
  const isRemoteKeystone =
    REMOTE_KEYSTONE_MOD_RE.test(lines) || /^(From Nothing|无根之源|無根之源|从无到有|從無到有|无中生有|無中生有|Impossible Escape)$/i.test(item.name);
  const capable = JUMP_JEWEL_NAME_RE.test(item.name) || JUMP_JEWEL_MOD_RE.test(lines);
  // Thread of Hope and Controlled Metamorphosis allow passives inside their ring; remote keystone jewels
  // (From Nothing / Impossible Escape) and Non-Keystone rules do not grant the center Keystone itself.
  const allowKeystones =
    capable &&
    !isRemoteKeystone &&
    !/Non-Keystone/i.test(lines) &&
    /^(Thread of Hope|Controlled Metamorphosis|可控变形|可控變形)$/i.test(item.name);
  return { capable, allowKeystones, isRemoteKeystone };
}

function getEffectiveAllocatedSet(build: Build, overrideSet?: ReadonlySet<number>): ReadonlySet<number> {
  if (overrideSet) return overrideSet;
  return build.game === 'poe2'
    ? new Set<number>([
        ...build.tree.allocatedNodeIds,
        ...build.tree.weaponSet1NodeIds,
        ...build.tree.weaponSet2NodeIds,
        ...(build.tree.weaponSet3NodeIds ?? []),
      ])
    : new Set<number>(build.tree.allocatedNodeIds);
}

/**
 * Returns whether the PoE 2 Oracle ascendancy notable `Entwined Realities` (纠缠实相) is allocated.
 */
export function hasEntwinedRealitiesAllocated(
  build: Build,
  tree: PassiveTreeData,
  allocatedSet?: ReadonlySet<number>,
): boolean {
  if (build.game !== 'poe2') return false;
  const effective = getEffectiveAllocatedSet(build, allocatedSet);
  for (const id of effective) {
    const node = tree.nodes[id];
    if (!node) continue;
    if (
      node.name.en === 'Entwined Realities' ||
      node.stats.some((stat) => ENTWINED_REALITIES_MOD_RE.test(stat))
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Returns whether the PoE 2 Oracle ascendancy notable `The Unseen Path` (无踪之道) is allocated.
 */
export function hasTheUnseenPathAllocated(
  build: Build,
  tree: PassiveTreeData,
  allocatedSet?: ReadonlySet<number>,
): boolean {
  if (build.game !== 'poe2') return false;
  const effective = getEffectiveAllocatedSet(build, allocatedSet);
  for (const id of effective) {
    const node = tree.nodes[id];
    if (!node) continue;
    if (
      node.name.en === 'The Unseen Path' ||
      node.stats.some((stat) => /Walk the Paths Not Taken/i.test(stat))
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Computes canvas radius rings granted by PoE 2 Oracle's `Entwined Realities` around every allocated Keystone.
 */
export function resolveEntwinedRealitiesRings(
  build: Build,
  tree: PassiveTreeData,
  allocatedSet?: ReadonlySet<number>,
): Array<JewelRadiusSpec & { nodeId: number }> {
  const effective = getEffectiveAllocatedSet(build, allocatedSet);
  if (!hasEntwinedRealitiesAllocated(build, tree, effective)) return [];
  const outerRadius = getJewelRadiusPx('Medium', 'poe2', tree.version);
  const rings: Array<JewelRadiusSpec & { nodeId: number }> = [];
  for (const id of effective) {
    const ks = tree.nodes[id];
    if (!ks || ks.kind !== 'keystone' || ks.ascendancyId) continue;
    const affectedNodeIds = Object.values(tree.nodes)
      .filter((node) => {
        if (node.isClassOptionShadow || node.id === ks.id || node.ascendancyId) return false;
        if (node.kind !== 'small' && node.kind !== 'notable') return false;
        return Math.hypot(node.x - ks.x, node.y - ks.y) <= outerRadius;
      })
      .map((node) => node.id);
    rings.push({
      nodeId: ks.id,
      centerX: ks.x,
      centerY: ks.y,
      outerRadius,
      color: '#38bdf8',
      label: `Entwined Realities (${ks.name.en})`,
      affectedNodeIds,
    });
  }
  return rings;
}

/**
 * Determines whether clicking an unallocated `nodeId` should directly allocate `[nodeId]`
 * (1-point disconnected jump allocation) rather than pathing via `findShortestPathToNode`.
 *
 * Covers:
 * - Jump-capable socketed jewels (`From Nothing`, `Controlled Metamorphosis`, `Thread of Hope`,
 *   `Intuitive Leap`, `Impossible Escape`, or any jewel with `can be Allocated without being connected`)
 * - PoE 2 Oracle `Entwined Realities` (non-Keystone passives in Medium Radius of allocated Keystones)
 * - PoE 2 Oracle `The Unseen Path` (unconnected / hidden non-ascendancy passives)
 */
function isJumpAuthorizedNode(
  build: Build,
  tree: PassiveTreeData,
  nodeId: number,
  effective: ReadonlySet<number>,
  options?: { graphUnreachable?: boolean; socketReachable?: ReadonlySet<number> },
): boolean {
  const target = tree.nodes[nodeId];
  if (!target || target.ascendancyId) return false;
  if (target.kind !== 'small' && target.kind !== 'notable' && target.kind !== 'keystone') {
    return false;
  }
  const socketPool = options?.socketReachable ?? effective;

  // 1. Socketed jump-capable jewels (PoE 1 & PoE 2)
  const activeLimited = new Set<string>();
  for (const [socketIdStr, itemId] of Object.entries(build.tree.socketedJewels ?? {}).sort((a, b) => Number(a[0]) - Number(b[0]))) {
    const socketNodeId = Number(socketIdStr);
    if (!socketPool.has(socketNodeId)) continue;
    const socketNode = tree.nodes[socketNodeId];
    const item = build.items[itemId];
    if (!socketNode || !item) continue;
    const jump = isJumpCapableJewel(item);
    if (!jump.capable) continue;
    if (build.game === 'poe2') {
      const key = /^(?:From Nothing|无根之源|無根之源|从无到有|從無到有|无中生有|無中生有)$/i.test(item.name) ? 'From Nothing' : /^(?:Controlled Metamorphosis|可控变形|可控變形)$/i.test(item.name) ? 'Controlled Metamorphosis' : '';
      if (key && activeLimited.has(key)) continue;
      if (key) activeLimited.add(key);
    }
    const remoteAllowsKeystones = build.game === 'poe2' && /^(?:From Nothing|无根之源|無根之源|从无到有|從無到有|无中生有|無中生有)$/i.test(item.name);
    if (target.kind === 'keystone' && !jump.allowKeystones && !remoteAllowsKeystones) continue;
    const spec = resolveJewelRadiusSpec(item, build.game, tree, socketNode, effective);
    if (!spec) continue;
    if (spec.affectedNodeIds.includes(nodeId)) return true;
  }

  // 2. PoE 2 Oracle ascendancy: Entwined Realities (Medium Radius of any allocated Keystone)
  if (target.kind !== 'keystone' && hasEntwinedRealitiesAllocated(build, tree, effective)) {
    const mediumRadius = getJewelRadiusPx('Medium', 'poe2', tree.version);
    for (const id of effective) {
      const ks = tree.nodes[id];
      if (!ks || ks.kind !== 'keystone' || ks.ascendancyId) continue;
      if (Math.hypot(target.x - ks.x, target.y - ks.y) <= mediumRadius) {
        return true;
      }
    }
  }

  // 3. PoE 2 Oracle ascendancy: The Unseen Path (isolated/unseen main-tree nodes with no graph path)
  if (options?.graphUnreachable && target.kind !== 'keystone' && hasTheUnseenPathAllocated(build, tree, effective)) {
    return true;
  }

  return false;
}

export function canAllocateDisconnectedNode(
  build: Build,
  tree: PassiveTreeData,
  nodeId: number,
  allocatedSet?: ReadonlySet<number>,
  options?: { graphUnreachable?: boolean },
): boolean {
  const effective = getEffectiveAllocatedSet(build, allocatedSet);
  if (effective.has(nodeId)) return false;
  return isJumpAuthorizedNode(build, tree, nodeId, effective, options);
}

function bfsReachable(
  tree: PassiveTreeData,
  allocatedSet: ReadonlySet<number>,
  seeds: Iterable<number>,
  constraintCheck?: (nodeId: number) => boolean,
): Set<number> {
  const visited = new Set<number>();
  const queue: number[] = [];
  for (const s of seeds) {
    if (
      (allocatedSet.has(s) || tree.nodes[s]?.kind === 'start') &&
      !visited.has(s) &&
      (!constraintCheck || constraintCheck(s))
    ) {
      visited.add(s);
      queue.push(s);
    }
  }
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const node = tree.nodes[cur];
    if (!node) continue;
    for (const adj of node.adjacent) {
      if (allocatedSet.has(adj) && !visited.has(adj) && (!constraintCheck || constraintCheck(adj))) {
        visited.add(adj);
        queue.push(adj);
      }
    }
  }
  return visited;
}

function canonicalizeNodeSet(tree: PassiveTreeData, ids: Iterable<number>): Set<number> {
  const out = new Set<number>();
  for (const id of ids) {
    out.add(tree.nodes[id]?.shadowOfNodeId ?? id);
  }
  return out;
}

/**
 * Computes forward-reachable supported nodes for a single pathing mode without allowing
 * disconnected jump jewels or disconnected alternate-start sockets to self-bootstrap.
 */
function computeForwardModeSupported(
  build: Build,
  tree: PassiveTreeData,
  rootIds: number[],
  mode: 0 | 1 | 2 | 3 | 'all',
  validSharedOverride?: ReadonlySet<number>,
): Set<number> {
  const shared = canonicalizeNodeSet(tree, build.tree.allocatedNodeIds);
  const ws1 = build.game === 'poe2' ? canonicalizeNodeSet(tree, build.tree.weaponSet1NodeIds) : new Set<number>();
  const ws2 = build.game === 'poe2' ? canonicalizeNodeSet(tree, build.tree.weaponSet2NodeIds) : new Set<number>();
  const ws3 = build.game === 'poe2' ? canonicalizeNodeSet(tree, build.tree.weaponSet3NodeIds ?? []) : new Set<number>();

  const traversable = new Set<number>();
  if (build.game !== 'poe2' || mode === 'all') {
    for (const id of shared) traversable.add(id);
    for (const id of ws1) traversable.add(id);
    for (const id of ws2) traversable.add(id);
    for (const id of ws3) traversable.add(id);
  } else if (mode === 0) {
    for (const id of shared) traversable.add(id);
  } else {
    const baseShared = validSharedOverride ?? shared;
    for (const id of baseShared) traversable.add(id);
    for (const id of mode === 1 ? ws1 : mode === 2 ? ws2 : ws3) traversable.add(id);
  }

  const canonicalBuild: Build = {
    ...build,
    tree: {
      ...build.tree,
      allocatedNodeIds: [...(validSharedOverride && mode !== 0 ? validSharedOverride : shared)],
      weaponSet1NodeIds: mode === 0 ? [] : [...ws1],
      weaponSet2NodeIds: mode === 0 ? [] : [...ws2],
      weaponSet3NodeIds: mode === 0 ? [] : [...ws3],
    },
  };

  const activeSeedRoots = [
    ...rootIds.filter((r) => traversable.has(r)),
    ...[...traversable].filter((id) => Boolean(tree.nodes[id]?.ascendancyId)),
  ];
  const supported = new Set<number>();
  let supportedSize = -1;
  let unlocks: ReadonlySet<number> = supported;
  const isConstraintMet = (id: number): boolean => {
    if (supported.size !== supportedSize) {
      unlocks = resolvePassiveUnlockSet(tree, supported, build.tree.masteryEffects, build.ascendancyId);
      supportedSize = supported.size;
    }
    return areNodeUnlockConstraintsMet(tree.nodes[id], unlocks, build.ascendancyId);
  };
  for (const id of bfsReachable(tree, traversable, activeSeedRoots, isConstraintMet)) {
    supported.add(id);
  }
  if (supported.size === 0) return supported;

  for (;;) {
    const sizeBefore = supported.size;
    // Re-expand graph reachability once newly-supported prerequisites unlock constrained notables.
    for (const id of bfsReachable(tree, traversable, [...activeSeedRoots, ...supported], isConstraintMet)) {
      supported.add(id);
    }
    // Only sockets/passives reachable from already-validated roots can grant alternate starts.
    const altStarts = resolveActiveAlternateClassStartIds(canonicalBuild, tree, { mode });
    if (altStarts.size > 0) {
      for (const id of bfsReachable(tree, traversable, altStarts, isConstraintMet)) {
        supported.add(id);
      }
    }
    // Only jewel sockets already in `supported` may authorize jump seeds (preventing
    // disconnected From Nothing / Thread of Hope cycles from self-sustaining).
    const jumpSeeds = new Set<number>();
    for (const id of traversable) {
      if (id >= 65536 || supported.has(id) || !isConstraintMet(id)) continue;
      if (
        isJumpAuthorizedNode(canonicalBuild, tree, id, traversable, {
          graphUnreachable: true,
          socketReachable: supported,
        })
      ) {
        jumpSeeds.add(id);
      }
    }
    if (jumpSeeds.size > 0) {
      for (const id of bfsReachable(tree, traversable, jumpSeeds, isConstraintMet)) {
        supported.add(id);
      }
    }
    if (supported.size === sizeBefore) break;
  }

  return supported;
}

function computeSupportedByMode(
  build: Build,
  tree: PassiveTreeData,
  rootIds: number[],
): { shared: Set<number>; set1: Set<number>; set2: Set<number>; set3: Set<number> } {
  if (build.game !== 'poe2') {
    const shared = computeForwardModeSupported(build, tree, rootIds, 'all');
    return { shared, set1: shared, set2: shared, set3: shared };
  }
  const shared = computeForwardModeSupported(build, tree, rootIds, 0);
  const set1 = computeForwardModeSupported(build, tree, rootIds, 1, shared);
  const set2 = computeForwardModeSupported(build, tree, rootIds, 2, shared);
  const set3 = computeForwardModeSupported(build, tree, rootIds, 3, shared);
  return { shared, set1, set2, set3 };
}

/**
 * Incrementally prunes disconnected jump-allocated or alternate-start nodes (and any branches
 * hanging exclusively off them) when a jump/alternate-start jewel is unsocketed/replaced or
 * when a jewel socket / Oracle ascendancy / Keystone is unallocated.
 *
 * Unrelated pre-existing orphans (such as anointed notables or cluster jewel nodes >= 65536) were never in
 * `prevSupported`, so they are strictly preserved.
 */
export function pruneInvalidJumpNodes(
  prevBuild: Build,
  nextBuild: Build,
  tree: PassiveTreeData,
  rootIds: number[],
): {
  allocatedNodeIds: number[];
  weaponSet1NodeIds: number[];
  weaponSet2NodeIds: number[];
  weaponSet3NodeIds?: number[];
} {
  const prev = computeSupportedByMode(prevBuild, tree, rootIds);
  let curAllocated = nextBuild.tree.allocatedNodeIds;
  let curSet1 = nextBuild.tree.weaponSet1NodeIds;
  let curSet2 = nextBuild.tree.weaponSet2NodeIds;
  let curSet3 = nextBuild.tree.weaponSet3NodeIds ?? [];
  const canonicalId = (rawId: number) => tree.nodes[rawId]?.shadowOfNodeId ?? rawId;
  const shouldPrune = (rawId: number, prevMode: ReadonlySet<number>, nextMode: ReadonlySet<number>): boolean => {
    const id = canonicalId(rawId);
    if (id >= 65536) return false;
    const node = tree.nodes[id];
    if (!node || node.kind === 'start' || node.ascendancyId) return false;
    return prevMode.has(id) && !nextMode.has(id);
  };

  for (let pass = 0; pass < 6; pass++) {
    const candidateBuild: Build = {
      ...nextBuild,
      tree: {
        ...nextBuild.tree,
        allocatedNodeIds: curAllocated,
        weaponSet1NodeIds: curSet1,
        weaponSet2NodeIds: curSet2,
        weaponSet3NodeIds: curSet3,
      },
    };
    const next = computeSupportedByMode(candidateBuild, tree, rootIds);
    const nextAllocated = curAllocated.filter((id) => !shouldPrune(id, prev.shared, next.shared));
    const nextSet1 = curSet1.filter((id) => !shouldPrune(id, prev.set1, next.set1));
    const nextSet2 = curSet2.filter((id) => !shouldPrune(id, prev.set2, next.set2));
    const nextSet3 = curSet3.filter((id) => !shouldPrune(id, prev.set3, next.set3));
    if (
      nextAllocated.length === curAllocated.length &&
      nextSet1.length === curSet1.length &&
      nextSet2.length === curSet2.length &&
      nextSet3.length === curSet3.length
    ) {
      break;
    }
    curAllocated = nextAllocated;
    curSet1 = nextSet1;
    curSet2 = nextSet2;
    curSet3 = nextSet3;
  }

  return {
    allocatedNodeIds: curAllocated,
    weaponSet1NodeIds: curSet1,
    weaponSet2NodeIds: curSet2,
    ...(prevBuild.tree.weaponSet3NodeIds !== undefined || nextBuild.tree.weaponSet3NodeIds !== undefined ? { weaponSet3NodeIds: curSet3 } : {}),
  };
}

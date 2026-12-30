import type { Build, Item, PassiveTreeData } from '@webpob/core';
import { resolveEntwinedRealitiesRadiusPx, resolveActiveAlternateClassStartIds } from '@webpob/calc';
import { areNodeUnlockConstraintsMet, resolvePassiveUnlockSet } from '@webpob/data';
import { normalizeStatLineToEn } from '@webpob/i18n';
import { resolveJewelRadiusSpec, type JewelRadiusSpec } from './jewelRadius';

const JUMP_JEWEL_NAME_RE =
  /^(From Nothing|无根之源|無根之源|从无到有|從無到有|无中生有|無中生有|Controlled Metamorphosis|可控变形|可控變形|Thread of Hope|Intuitive Leap|Impossible Escape)$/i;
const JUMP_JEWEL_MOD_RE = /can be Allocated without being connected/i;
const REMOTE_KEYSTONE_MOD_RE =
  /(?:Passive Skills|Passives) in Radius of (.+?) can be Allocated without/i;

const jumpJewelInfoCache = new WeakMap<Item, Map<string, { capable: boolean; allowKeystones: boolean; isRemoteKeystone: boolean }>>();
const mainTreeNodesCache = new WeakMap<PassiveTreeData, ReadonlySet<number>>();

function getMainTreeNodes(tree: PassiveTreeData): ReadonlySet<number> {
  const cached = mainTreeNodesCache.get(tree);
  if (cached) return cached;
  const connected = new Set(Object.values(tree.classStartNodeIds));
  const queue = [...connected];
  for (let index = 0; index < queue.length; index++) {
    for (const id of tree.nodes[queue[index]!]?.adjacent ?? []) {
      if (connected.has(id)) continue;
      connected.add(id);
      queue.push(id);
    }
  }
  if (tree.isOfficialFull) mainTreeNodesCache.set(tree, connected);
  return connected;
}

function isJumpCapableJewel(item: Item, game: Build['game']): { capable: boolean; allowKeystones: boolean; isRemoteKeystone: boolean } {
  const cacheKey = `${game}\0${item.name}\0${item.implicits.join('\n')}\0${item.explicits.join('\n')}\0${item.rawText ?? ''}`;
  let byKey = jumpJewelInfoCache.get(item);
  if (!byKey) {
    byKey = new Map();
    jumpJewelInfoCache.set(item, byKey);
  }
  const hit = byKey.get(cacheKey);
  if (hit) return hit;
  const lines = [...item.implicits, ...item.explicits, item.rawText ?? '']
    .map((line) => normalizeStatLineToEn(line.replace(/\{[^}]+\}/g, ''), game))
    .join('\n');
  const isRemoteKeystone =
    REMOTE_KEYSTONE_MOD_RE.test(lines) || /^(From Nothing|无根之源|無根之源|从无到有|從無到有|无中生有|無中生有|Impossible Escape)$/i.test(item.name);
  // An Entwined grant on a jewel creates keystone discs only, never a disc at its socket.
  const capable = JUMP_JEWEL_NAME_RE.test(item.name) || lines.split('\n').some(line =>
    JUMP_JEWEL_MOD_RE.test(line) && (game !== 'poe2' || !/Radius of allocated Keystone Passive Skills/i.test(line)));
  // Thread of Hope and Controlled Metamorphosis allow passives inside their ring; remote keystone jewels
  // (From Nothing / Impossible Escape) and Non-Keystone rules do not grant the center Keystone itself.
  const allowKeystones =
    capable &&
    !isRemoteKeystone &&
    !/Non-Keystone/i.test(lines) &&
    /^(Thread of Hope|Controlled Metamorphosis|可控变形|可控變形)$/i.test(item.name);
  const result = { capable, allowKeystones, isRemoteKeystone };
  byKey.set(cacheKey, result);
  return result;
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
  return resolveEntwinedRealitiesRadiusPx(build, tree, getEffectiveAllocatedSet(build, allocatedSet)) > 0;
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
  const outerRadius = resolveEntwinedRealitiesRadiusPx(build, tree, effective);
  if (!outerRadius) return [];
  const rings: Array<JewelRadiusSpec & { nodeId: number }> = [];
  for (const id of effective) {
    const ks = tree.nodes[id];
    if (!ks || ks.kind !== 'keystone' || ks.ascendancyId) continue;
    rings.push({
      nodeId: ks.id,
      centerX: ks.x,
      centerY: ks.y,
      outerRadius,
      color: '#38bdf8',
      label: `Entwined Realities (${ks.name.en})`,
      affectedNodeIds: [],
    });
  }
  if (!rings.length) return rings;
  for (const node of Object.values(tree.nodes)) {
    if (node.isClassOptionShadow || node.ascendancyId || (node.kind !== 'small' && node.kind !== 'notable')) continue;
    for (const ring of rings) {
      if (Math.hypot(node.x - ring.centerX, node.y - ring.centerY) <= outerRadius) {
        ring.affectedNodeIds.push(node.id);
      }
    }
  }
  return rings;
}

/** Keep socket order, limited-jewel precedence and keystone rules identical for queries and snapshots. */
function* activeJumpJewels(
  build: Build,
  tree: PassiveTreeData,
  effective: ReadonlySet<number>,
  socketPool = effective,
  keystoneOnly = false,
) {
  const activeLimited = new Set<string>();
  for (const [socketIdStr, itemId] of Object.entries(build.tree.socketedJewels ?? {}).sort((a, b) => Number(a[0]) - Number(b[0]))) {
    const socketNodeId = Number(socketIdStr);
    if (!socketPool.has(socketNodeId)) continue;
    const socketNode = tree.nodes[socketNodeId];
    const item = build.items[itemId];
    if (!socketNode || !item) continue;
    const jump = isJumpCapableJewel(item, build.game);
    if (!jump.capable) continue;
    if (build.game === 'poe2') {
      const key = /^(?:From Nothing|无根之源|無根之源|从无到有|從無到有|无中生有|無中生有)$/i.test(item.name) ? 'From Nothing' : /^(?:Controlled Metamorphosis|可控变形|可控變形)$/i.test(item.name) ? 'Controlled Metamorphosis' : '';
      if (key && activeLimited.has(key)) continue;
      if (key) activeLimited.add(key);
    }
    const remoteAllowsKeystones = build.game === 'poe2' && /^(?:From Nothing|无根之源|無根之源|从无到有|從無到有|无中生有|無中生有)$/i.test(item.name);
    const allowKeystones = jump.allowKeystones || remoteAllowsKeystones;
    if (keystoneOnly && !allowKeystones) continue;
    const spec = resolveJewelRadiusSpec(item, build.game, tree, socketNode, effective);
    if (spec) yield { affectedNodeIds: spec.affectedNodeIds, allowKeystones };
  }
}

/** Precompute radius grants for one allocation snapshot. The Unseen Path checks the main tree graph. */
export function buildJumpAuthorizedNodeSet(
  build: Build,
  tree: PassiveTreeData,
  allocatedSet: ReadonlySet<number>,
): ReadonlySet<number> {
  const authorized = new Set<number>();
  for (const { affectedNodeIds, allowKeystones } of activeJumpJewels(build, tree, allocatedSet)) {
    for (const id of affectedNodeIds) {
      if (!allocatedSet.has(id) && (allowKeystones || tree.nodes[id]?.kind !== 'keystone')) authorized.add(id);
    }
  }
  for (const ring of resolveEntwinedRealitiesRings(build, tree, allocatedSet)) {
    for (const id of ring.affectedNodeIds) {
      if (!allocatedSet.has(id)) authorized.add(id);
    }
  }
  return authorized;
}

interface JumpOptions {
  graphUnreachable?: boolean;
  precomputedJumpSet?: ReadonlySet<number>;
}

function isJumpAuthorizedNode(
  build: Build,
  tree: PassiveTreeData,
  nodeId: number,
  effective: ReadonlySet<number>,
  options?: JumpOptions & { socketReachable?: ReadonlySet<number> },
): boolean {
  const target = tree.nodes[nodeId];
  if (!target || target.ascendancyId) return false;
  if (target.kind !== 'small' && target.kind !== 'notable' && target.kind !== 'keystone') return false;
  const canUseUnseenPath = () => options?.graphUnreachable && target.kind !== 'keystone' &&
    hasTheUnseenPathAllocated(build, tree, effective) && !getMainTreeNodes(tree).has(nodeId);
  if (options?.precomputedJumpSet) {
    return options.precomputedJumpSet.has(nodeId) || Boolean(canUseUnseenPath());
  }

  // 1. Socketed jump-capable jewels (PoE 1 & PoE 2)
  for (const jewel of activeJumpJewels(build, tree, effective, options?.socketReachable, target.kind === 'keystone')) {
    if (jewel.affectedNodeIds.includes(nodeId)) return true;
  }

  // 2. PoE 2 Oracle ascendancy: Entwined Realities
  const radius = target.kind !== 'keystone' && !target.isClassOptionShadow
    ? resolveEntwinedRealitiesRadiusPx(build, tree, effective) : 0;
  if (radius) {
    for (const id of effective) {
      const ks = tree.nodes[id];
      if (!ks || ks.kind !== 'keystone' || ks.ascendancyId) continue;
      if (Math.hypot(target.x - ks.x, target.y - ks.y) <= radius) {
        return true;
      }
    }
  }

  // 3. PoE 2 Oracle ascendancy: The Unseen Path (isolated/unseen main-tree nodes with no graph path)
  return Boolean(canUseUnseenPath());
}

export function canAllocateDisconnectedNode(
  nodeId: number,
  build: Build,
  tree: PassiveTreeData,
  allocatedSet?: ReadonlySet<number>,
  precomputedJumpSet?: ReadonlySet<number>,
): boolean;
export function canAllocateDisconnectedNode(
  build: Build,
  tree: PassiveTreeData,
  nodeId: number,
  allocatedSet?: ReadonlySet<number>,
  options?: JumpOptions | ReadonlySet<number>,
): boolean;
export function canAllocateDisconnectedNode(
  first: Build | number,
  second: PassiveTreeData | Build,
  third: number | PassiveTreeData,
  allocatedSet?: ReadonlySet<number>,
  options?: JumpOptions | ReadonlySet<number>,
): boolean {
  const [build, tree, nodeId] = (typeof first === 'number'
    ? [second, third, first] : [first, second, third]) as [Build, PassiveTreeData, number];
  const effective = getEffectiveAllocatedSet(build, allocatedSet);
  if (effective.has(nodeId)) return false;
  if (options && 'has' in options) return options.has(nodeId);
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
  const isWeaponSetMode = build.game === 'poe2' && (mode === 1 || mode === 2 || mode === 3);
  const sharedBase = validSharedOverride ?? shared;

  const traversable = new Set<number>();
  if (build.game !== 'poe2' || mode === 'all') {
    for (const id of shared) traversable.add(id);
    for (const id of ws1) traversable.add(id);
    for (const id of ws2) traversable.add(id);
    for (const id of ws3) traversable.add(id);
  } else if (mode === 0) {
    for (const id of shared) traversable.add(id);
  } else {
    for (const id of sharedBase) traversable.add(id);
    for (const id of mode === 1 ? ws1 : mode === 2 ? ws2 : ws3) traversable.add(id);
  }

  // Greatest-fixed-point contraction loop: allows cyclic unlock-bridge notables (e.g. PoE 2
  // 48549 Aspect of the Sisters, 27512 Viridi's Boon, 22247 Vial of Tainted Blood, 55483 Master
  // of the Arena) to remain supported while their prerequisites are reachable through them, yet
  // iteratively drops unreachable prerequisites and any constrained notables depending on them.
  let active = new Set<number>(traversable);
  for (;;) {
    const sharedActive = isWeaponSetMode
      ? new Set<number>([...active].filter((id) => sharedBase.has(id)))
      : active;
    const sharedUnlocks = resolvePassiveUnlockSet(
      tree,
      sharedActive,
      build.tree.masteryEffects,
      build.ascendancyId,
    );
    const modeUnlocks =
      sharedActive === active
        ? sharedUnlocks
        : resolvePassiveUnlockSet(tree, active, build.tree.masteryEffects, build.ascendancyId);
    const isConstraintMet = (id: number): boolean => {
      const unlockSet = isWeaponSetMode && sharedBase.has(id) ? sharedUnlocks : modeUnlocks;
      return areNodeUnlockConstraintsMet(tree.nodes[id], unlockSet, build.ascendancyId);
    };

    const activeSeedRoots = [
      ...rootIds.filter((r) => active.has(r)),
      ...[...active].filter((id) => Boolean(tree.nodes[id]?.ascendancyId) && isConstraintMet(id)),
    ];
    const supported = bfsReachable(tree, active, activeSeedRoots, isConstraintMet);
    if (supported.size === 0) return supported;

    const iterBuild: Build = {
      ...build,
      tree: {
        ...build.tree,
        allocatedNodeIds: [...sharedActive],
        weaponSet1NodeIds: mode === 'all' || mode === 1 ? [...ws1].filter((id) => active.has(id)) : [],
        weaponSet2NodeIds: mode === 'all' || mode === 2 ? [...ws2].filter((id) => active.has(id)) : [],
        weaponSet3NodeIds: mode === 'all' || mode === 3 ? [...ws3].filter((id) => active.has(id)) : [],
      },
    };
    // Only sockets/passives reachable from already-validated roots can grant alternate starts.
    const altStarts = resolveActiveAlternateClassStartIds(iterBuild, tree, { mode });

    for (;;) {
      const sizeBefore = supported.size;
      if (altStarts.size > 0) {
        for (const id of bfsReachable(tree, active, altStarts, isConstraintMet)) {
          supported.add(id);
        }
      }
      // Only jewel sockets already in `supported` may authorize jump seeds (preventing
      // disconnected From Nothing / Thread of Hope cycles from self-sustaining).
      const jumpSeeds = new Set<number>();
      for (const id of active) {
        if (id >= 65536 || supported.has(id) || !isConstraintMet(id)) continue;
        if (
          isJumpAuthorizedNode(iterBuild, tree, id, supported, {
            graphUnreachable: true,
            socketReachable: supported,
          })
        ) {
          jumpSeeds.add(id);
        }
      }
      if (jumpSeeds.size > 0) {
        for (const id of bfsReachable(tree, active, jumpSeeds, isConstraintMet)) {
          supported.add(id);
        }
      }
      if (supported.size === sizeBefore) break;
    }

    const nextActive = new Set<number>();
    for (const id of active) {
      if (supported.has(id)) nextActive.add(id);
    }
    if (nextActive.size === active.size) return supported;
    active = nextActive;
  }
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
 * Validates new allocations and prunes disconnected jump-allocated or alternate-start nodes
 * (and branches hanging off them) when their source is removed.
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
  const prevAllocated = canonicalizeNodeSet(tree, prevBuild.tree.allocatedNodeIds);
  const prevSet1 = canonicalizeNodeSet(tree, prevBuild.tree.weaponSet1NodeIds);
  const prevSet2 = canonicalizeNodeSet(tree, prevBuild.tree.weaponSet2NodeIds);
  const prevSet3 = canonicalizeNodeSet(tree, prevBuild.tree.weaponSet3NodeIds ?? []);
  let curAllocated = nextBuild.tree.allocatedNodeIds;
  let curSet1 = nextBuild.tree.weaponSet1NodeIds;
  let curSet2 = nextBuild.tree.weaponSet2NodeIds;
  let curSet3 = nextBuild.tree.weaponSet3NodeIds ?? [];
  const canonicalId = (rawId: number) => tree.nodes[rawId]?.shadowOfNodeId ?? rawId;
  const shouldPrune = (
    rawId: number,
    previous: ReadonlySet<number>,
    prevMode: ReadonlySet<number>,
    nextMode: ReadonlySet<number>,
  ): boolean => {
    const id = canonicalId(rawId);
    if (id >= 65536) return false;
    const node = tree.nodes[id];
    if (!node || node.kind === 'start' || node.ascendancyId) return false;
    return !nextMode.has(id) && (prevMode.has(id) || (nextBuild.game === 'poe2' && !previous.has(id)));
  };

  for (let pass = 0; pass < 32; pass++) {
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
    const nextAllocated = curAllocated.filter((id) => !shouldPrune(id, prevAllocated, prev.shared, next.shared));
    const nextSet1 = curSet1.filter((id) => !shouldPrune(id, prevSet1, prev.set1, next.set1));
    const nextSet2 = curSet2.filter((id) => !shouldPrune(id, prevSet2, prev.set2, next.set2));
    const nextSet3 = curSet3.filter((id) => !shouldPrune(id, prevSet3, prev.set3, next.set3));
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

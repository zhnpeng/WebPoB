import type { Build, Item, PassiveTreeData } from '@webpob/core';
import { getJewelRadiusPx } from '@webpob/calc';
import { normalizeStatLineToEn } from '@webpob/i18n';
import { resolveJewelRadiusSpec, type JewelRadiusSpec } from './jewelRadius';

const JUMP_JEWEL_NAME_RE =
  /^(From Nothing|Controlled Metamorphosis|Thread of Hope|Intuitive Leap|Impossible Escape)$/i;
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
    REMOTE_KEYSTONE_MOD_RE.test(lines) || /^(From Nothing|Impossible Escape)$/i.test(item.name);
  const capable = JUMP_JEWEL_NAME_RE.test(item.name) || JUMP_JEWEL_MOD_RE.test(lines);
  // Thread of Hope and Controlled Metamorphosis allow passives inside their ring; remote keystone jewels
  // (From Nothing / Impossible Escape) and Non-Keystone rules do not grant the center Keystone itself.
  const allowKeystones =
    capable &&
    !isRemoteKeystone &&
    !/Non-Keystone/i.test(lines) &&
    /^(Thread of Hope|Controlled Metamorphosis)$/i.test(item.name);
  return { capable, allowKeystones, isRemoteKeystone };
}

function getEffectiveAllocatedSet(build: Build, overrideSet?: ReadonlySet<number>): ReadonlySet<number> {
  if (overrideSet) return overrideSet;
  return build.game === 'poe2'
    ? new Set<number>([
        ...build.tree.allocatedNodeIds,
        ...build.tree.weaponSet1NodeIds,
        ...build.tree.weaponSet2NodeIds,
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
        if (node.id === ks.id || node.ascendancyId) return false;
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
export function canAllocateDisconnectedNode(
  build: Build,
  tree: PassiveTreeData,
  nodeId: number,
  allocatedSet?: ReadonlySet<number>,
  options?: { graphUnreachable?: boolean },
): boolean {
  const target = tree.nodes[nodeId];
  if (!target || target.ascendancyId) return false;
  if (target.kind !== 'small' && target.kind !== 'notable' && target.kind !== 'keystone') {
    return false;
  }

  const effective = getEffectiveAllocatedSet(build, allocatedSet);
  if (effective.has(nodeId)) return false;

  // 1. Socketed jump-capable jewels (PoE 1 & PoE 2)
  for (const [socketIdStr, itemId] of Object.entries(build.tree.socketedJewels ?? {})) {
    const socketNodeId = Number(socketIdStr);
    if (!effective.has(socketNodeId)) continue;
    const socketNode = tree.nodes[socketNodeId];
    const item = build.items[itemId];
    if (!socketNode || !item) continue;
    const jump = isJumpCapableJewel(item);
    if (!jump.capable) continue;
    if (target.kind === 'keystone' && !jump.allowKeystones) continue;
    const spec = resolveJewelRadiusSpec(item, build.game, tree, socketNode);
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

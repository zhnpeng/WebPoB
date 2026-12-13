import type { Build, PassiveTreeData } from '@webpob/core';
import { areNodeUnlockConstraintsMet, getSelectedPassiveVariantEffect, inferPassiveVariantEffects, normalizeAscendancyTreeKey, resolvePassiveUnlockSet } from '@webpob/data';
import { resolveActiveTreeReachability } from '@webpob/calc';
import { isWarbandPreviewNode } from './warbandChoices';

/** Keep effect choices and their dependent branches valid after every store transition. */
export function reconcilePoe2Unlocks(previous: Build, candidate: Build, tree: PassiveTreeData): Build {
  if (candidate.game !== 'poe2') return candidate;
  const variantParents = Object.values(tree.nodes).filter(n => n.variantEffects?.length);
  if (!variantParents.length) return candidate;
  const shared = new Set(candidate.tree.allocatedNodeIds);
  let masteryEffects = { ...candidate.tree.masteryEffects };
  let changed = false;
  for (const parent of variantParents) {
    const value = masteryEffects[parent.id];
    if (value === undefined) continue;
    if (!shared.has(parent.id) || (parent.ascendancyId && normalizeAscendancyTreeKey(parent.ascendancyId) !== normalizeAscendancyTreeKey(candidate.ascendancyId)) ||
        !getSelectedPassiveVariantEffect(parent, value)) {
      delete masteryEffects[parent.id];
      changed = true;
    }
  }
  const sameActiveTreeSpec = previous.id === candidate.id &&
    previous.tree.treeVersion === candidate.tree.treeVersion &&
    (previous.activeTreeSpecIndex ?? 0) === (candidate.activeTreeSpecIndex ?? 0) &&
    (previous.treeSpecs?.length ?? 0) === (candidate.treeSpecs?.length ?? 0);
  const explicitlyClearedParents = new Set<number>();
  if (sameActiveTreeSpec) {
    for (const parent of variantParents) {
      if (previous.tree.masteryEffects[parent.id] !== undefined && candidate.tree.masteryEffects[parent.id] === undefined) {
        explicitlyClearedParents.add(parent.id);
      }
    }
  }
  const inferred = inferPassiveVariantEffects(tree,
    [...candidate.tree.allocatedNodeIds, ...candidate.tree.weaponSet1NodeIds, ...candidate.tree.weaponSet2NodeIds, ...(candidate.tree.weaponSet3NodeIds ?? [])],
    masteryEffects, candidate.ascendancyId);
  for (const [id, value] of Object.entries(inferred)) {
    const parentId = Number(id);
    if (explicitlyClearedParents.has(parentId)) continue;
    if (masteryEffects[parentId] !== value) {
      masteryEffects[parentId] = value;
      changed = true;
    }
  }
  const unlocks = resolvePassiveUnlockSet(tree, shared, masteryEffects, candidate.ascendancyId);
  const warbandSelected = variantParents.some(parent => parent.variantEffects?.some(effect =>
    [19007, 19993, 20051].includes(effect.id)) && Boolean(getSelectedPassiveVariantEffect(parent, masteryEffects[parent.id])));
  const effectIds = new Set(variantParents.flatMap(n => n.variantEffects!.map(effect => effect.id)));
  const keep = (id: number) => (!effectIds.has(id) || Boolean(tree.nodes[id])) &&
    !(warbandSelected && isWarbandPreviewNode(tree.nodes[id]?.name.en ?? '')) &&
    areNodeUnlockConstraintsMet(tree.nodes[id], unlocks, candidate.ascendancyId);
  const allocatedNodeIds = candidate.tree.allocatedNodeIds.filter(keep);
  const weaponSet1NodeIds = candidate.tree.weaponSet1NodeIds.filter(keep);
  const weaponSet2NodeIds = candidate.tree.weaponSet2NodeIds.filter(keep);
  const weaponSet3NodeIds = candidate.tree.weaponSet3NodeIds?.filter(keep);
  changed ||= (weaponSet3NodeIds?.length ?? 0) !== (candidate.tree.weaponSet3NodeIds?.length ?? 0) || allocatedNodeIds.length !== candidate.tree.allocatedNodeIds.length ||
    weaponSet1NodeIds.length !== candidate.tree.weaponSet1NodeIds.length || weaponSet2NodeIds.length !== candidate.tree.weaponSet2NodeIds.length;
  // A choice change can remove an alternate class root even if no directly gated node was allocated.
  const choiceChanged = sameActiveTreeSpec && variantParents.some(n => previous.tree.masteryEffects[n.id] !== masteryEffects[n.id]);
  const allocationsRemoved = sameActiveTreeSpec && [previous.tree.allocatedNodeIds, previous.tree.weaponSet1NodeIds, previous.tree.weaponSet2NodeIds, previous.tree.weaponSet3NodeIds ?? []]
    .some((ids, index) => ids.some(id => ![allocatedNodeIds, weaponSet1NodeIds, weaponSet2NodeIds, weaponSet3NodeIds ?? []][index]!.includes(id)));
  if (!changed && !choiceChanged && !allocationsRemoved) return candidate;
  let next: Build = { ...candidate, tree: { ...candidate.tree, masteryEffects, allocatedNodeIds, weaponSet1NodeIds, weaponSet2NodeIds, weaponSet3NodeIds } };
  if (sameActiveTreeSpec) {
    const before = [0, 1, 2, 3].map(mode => resolveActiveTreeReachability(previous, tree, { mode: mode as 0 | 1 | 2 | 3 }).reachable);
    const after = [0, 1, 2, 3].map(mode => resolveActiveTreeReachability(next, tree, { mode: mode as 0 | 1 | 2 | 3 }).reachable);
    const connected = (id: number, mode: number) => !before[mode]!.has(id) || after[mode]!.has(id);
    next = { ...next, tree: { ...next.tree,
      allocatedNodeIds: next.tree.allocatedNodeIds.filter(id => connected(id, 0)),
      weaponSet1NodeIds: next.tree.weaponSet1NodeIds.filter(id => connected(id, 1)),
      weaponSet2NodeIds: next.tree.weaponSet2NodeIds.filter(id => connected(id, 2)),
      weaponSet3NodeIds: next.tree.weaponSet3NodeIds?.filter(id => connected(id, 3)),
    } };
  }
  const removed = new Set([...candidate.tree.allocatedNodeIds, ...candidate.tree.weaponSet1NodeIds, ...candidate.tree.weaponSet2NodeIds, ...(candidate.tree.weaponSet3NodeIds ?? [])]);
  for (const id of [...next.tree.allocatedNodeIds, ...next.tree.weaponSet1NodeIds, ...next.tree.weaponSet2NodeIds, ...(next.tree.weaponSet3NodeIds ?? [])]) removed.delete(id);
  const prune = <T,>(record: Record<number, T> | undefined) => record && Object.fromEntries(Object.entries(record).filter(([id]) => !removed.has(Number(id))));
  return { ...next, tree: { ...next.tree,
    masteryEffects: prune(next.tree.masteryEffects) ?? {}, attributeOverrides: prune(next.tree.attributeOverrides),
    socketedJewels: prune(next.tree.socketedJewels), nodeOverrides: prune(next.tree.nodeOverrides),
  } };
}

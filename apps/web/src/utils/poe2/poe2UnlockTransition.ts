import type { Build, PassiveTreeData } from '@webpob/core';
import {
  areNodeUnlockConstraintsMet,
  getSelectedPassiveVariantEffect,
  inferPassiveVariantEffects,
  promoteExplicitPassiveVariantNodes,
  normalizeAscendancyTreeKey,
  resolveCanonicalPassiveNodeId,
  resolvePassiveUnlockSet,
} from '@webpob/data';
import { resolveActiveTreeReachability } from '@webpob/calc';
import { isWarbandPreviewNode } from './warbandChoices';

/** Keep effect choices and their dependent branches valid after every store transition. */
export function reconcilePoe2Unlocks(previous: Build, candidate: Build, tree: PassiveTreeData): Build {
  if (candidate.game !== 'poe2') return candidate;
  const variantParents = Object.values(tree.nodes).filter(n => n.variantEffects?.length);
  if (!variantParents.length) return candidate;
  const initialShared = new Set(candidate.tree.allocatedNodeIds);
  let masteryEffects = { ...candidate.tree.masteryEffects };
  let changed = false;
  for (const parent of variantParents) {
    const value = masteryEffects[parent.id];
    if (value === undefined) continue;
    if (!initialShared.has(parent.id) || (parent.ascendancyId && normalizeAscendancyTreeKey(parent.ascendancyId) !== normalizeAscendancyTreeKey(candidate.ascendancyId)) ||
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
  const allNodes = [...initialShared, ...candidate.tree.weaponSet1NodeIds, ...candidate.tree.weaponSet2NodeIds,
    ...(candidate.tree.weaponSet3NodeIds ?? [])];
  const promoted = promoteExplicitPassiveVariantNodes(tree, initialShared, allNodes, masteryEffects, candidate.ascendancyId);
  const inferred = inferPassiveVariantEffects(tree, allNodes, promoted, candidate.ascendancyId);
  for (const [id, value] of Object.entries(inferred)) {
    const parentId = Number(id);
    if (explicitlyClearedParents.has(parentId)) continue;
    if (masteryEffects[parentId] !== value) {
      masteryEffects[parentId] = value;
      changed = true;
    }
  }

  const effectIds = new Set(variantParents.flatMap(n => n.variantEffects!.map(effect => effect.id)));
  let curAllocated = candidate.tree.allocatedNodeIds;
  let curSet1 = candidate.tree.weaponSet1NodeIds;
  let curSet2 = candidate.tree.weaponSet2NodeIds;
  let curSet3 = candidate.tree.weaponSet3NodeIds;
  let firstPass = true;
  let before: Set<number>[] | null = null;

  // Greatest-fixed-point convergence over per-mode unlock constraints and reachability:
  // keeps cyclic bridge notables (e.g. Aspect of the Sisters) intact while immediately
  // cascading indirect prerequisite loss (e.g. 60239 -> 49356 -> 42078).
  for (;;) {
    const sharedSet = new Set(curAllocated);
    const sharedUnlocks = resolvePassiveUnlockSet(tree, sharedSet, masteryEffects, candidate.ascendancyId);
    const ws1Unlocks = curSet1.length
      ? resolvePassiveUnlockSet(tree, new Set([...sharedSet, ...curSet1]), masteryEffects, candidate.ascendancyId)
      : sharedUnlocks;
    const ws2Unlocks = curSet2.length
      ? resolvePassiveUnlockSet(tree, new Set([...sharedSet, ...curSet2]), masteryEffects, candidate.ascendancyId)
      : sharedUnlocks;
    const ws3Unlocks = curSet3?.length
      ? resolvePassiveUnlockSet(tree, new Set([...sharedSet, ...curSet3]), masteryEffects, candidate.ascendancyId)
      : sharedUnlocks;
    const warbandSelected = variantParents.some(parent => sharedSet.has(parent.id) && parent.variantEffects?.some(effect =>
      [19007, 19993, 20051].includes(effect.id)) && Boolean(getSelectedPassiveVariantEffect(parent, masteryEffects[parent.id])));
    const keepFor = (unlocks: ReadonlySet<number>) => (id: number) =>
      (!effectIds.has(id) || Boolean(tree.nodes[id])) &&
      !(warbandSelected && isWarbandPreviewNode(tree.nodes[id]?.name.en ?? '')) &&
      areNodeUnlockConstraintsMet(tree.nodes[id], unlocks, candidate.ascendancyId);

    let nextAllocated = curAllocated.filter(keepFor(sharedUnlocks));
    let nextSet1 = curSet1.filter(keepFor(ws1Unlocks));
    let nextSet2 = curSet2.filter(keepFor(ws2Unlocks));
    let nextSet3 = curSet3?.filter(keepFor(ws3Unlocks));

    const unlockDropped =
      (nextSet3?.length ?? 0) !== (curSet3?.length ?? 0) ||
      nextAllocated.length !== curAllocated.length ||
      nextSet1.length !== curSet1.length ||
      nextSet2.length !== curSet2.length;
    changed ||= unlockDropped;

    if (firstPass) {
      firstPass = false;
      // A choice change can remove an alternate class root even if no directly gated node was allocated.
      const choiceChanged = sameActiveTreeSpec && variantParents.some(n => previous.tree.masteryEffects[n.id] !== masteryEffects[n.id]);
      const allocationsRemoved = sameActiveTreeSpec && [previous.tree.allocatedNodeIds, previous.tree.weaponSet1NodeIds, previous.tree.weaponSet2NodeIds, previous.tree.weaponSet3NodeIds ?? []]
        .some((ids, index) => ids.some(id => ![nextAllocated, nextSet1, nextSet2, nextSet3 ?? []][index]!.includes(id)));
      if (!changed && !choiceChanged && !allocationsRemoved) return candidate;
    }

    if (sameActiveTreeSpec) {
      before ??= [0, 1, 2, 3].map(mode => resolveActiveTreeReachability(previous, tree, { mode: mode as 0 | 1 | 2 | 3 }).reachable);
      const iterBuild: Build = {
        ...candidate,
        tree: {
          ...candidate.tree,
          masteryEffects,
          allocatedNodeIds: nextAllocated,
          weaponSet1NodeIds: nextSet1,
          weaponSet2NodeIds: nextSet2,
          weaponSet3NodeIds: nextSet3,
        },
      };
      const after = [0, 1, 2, 3].map(mode => resolveActiveTreeReachability(iterBuild, tree, { mode: mode as 0 | 1 | 2 | 3 }).reachable);
      const connected = (id: number, mode: number) => {
        const cid = resolveCanonicalPassiveNodeId(tree, id);
        return !before![mode]!.has(cid) || after[mode]!.has(cid);
      };
      nextAllocated = nextAllocated.filter(id => connected(id, 0));
      nextSet1 = nextSet1.filter(id => connected(id, 1));
      nextSet2 = nextSet2.filter(id => connected(id, 2));
      nextSet3 = nextSet3?.filter(id => connected(id, 3));
    }

    const iterChanged =
      (nextSet3?.length ?? 0) !== (curSet3?.length ?? 0) ||
      nextAllocated.length !== curAllocated.length ||
      nextSet1.length !== curSet1.length ||
      nextSet2.length !== curSet2.length;
    curAllocated = nextAllocated;
    curSet1 = nextSet1;
    curSet2 = nextSet2;
    curSet3 = nextSet3;
    if (!iterChanged) break;
  }

  const next: Build = {
    ...candidate,
    tree: {
      ...candidate.tree,
      masteryEffects,
      allocatedNodeIds: curAllocated,
      weaponSet1NodeIds: curSet1,
      weaponSet2NodeIds: curSet2,
      weaponSet3NodeIds: curSet3,
    },
  };
  const removed = new Set([...candidate.tree.allocatedNodeIds, ...candidate.tree.weaponSet1NodeIds, ...candidate.tree.weaponSet2NodeIds, ...(candidate.tree.weaponSet3NodeIds ?? [])]);
  for (const id of [...next.tree.allocatedNodeIds, ...next.tree.weaponSet1NodeIds, ...next.tree.weaponSet2NodeIds, ...(next.tree.weaponSet3NodeIds ?? [])]) removed.delete(id);
  const prune = <T,>(record: Record<number, T> | undefined) => record && Object.fromEntries(Object.entries(record).filter(([id]) => !removed.has(Number(id))));
  return { ...next, tree: { ...next.tree,
    masteryEffects: prune(next.tree.masteryEffects) ?? {}, attributeOverrides: prune(next.tree.attributeOverrides),
    socketedJewels: prune(next.tree.socketedJewels), nodeOverrides: prune(next.tree.nodeOverrides),
  } };
}

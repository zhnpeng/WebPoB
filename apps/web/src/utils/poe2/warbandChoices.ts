import type { Build, PassiveTreeData } from '@webpob/core';
import { getSelectedPassiveVariantEffect, normalizeAscendancyTreeKey } from '@webpob/data';

/** Persist the official effect ID, keeping effect IDs out of graph allocations. */
export function selectWarbandChoice(build: Build, tree: PassiveTreeData, parentId: number, value: string): Build {
  const parent = tree.nodes[parentId];
  if (build.game !== 'poe2' || !parent?.variantEffects ||
      build.tree.treeVersion.replace(/\./g, '_') !== tree.version.replace(/\./g, '_') ||
      (!parent.isQuestReward && normalizeAscendancyTreeKey(parent.ascendancyId) !== normalizeAscendancyTreeKey(build.ascendancyId)) ||
      !build.tree.allocatedNodeIds.includes(parentId) ||
      (value !== '' && !getSelectedPassiveVariantEffect(parent, value))) return build;
  const masteryEffects = { ...build.tree.masteryEffects };
  if (value) masteryEffects[parentId] = value;
  else delete masteryEffects[parentId];
  // Store transformBuild validates/prunes the dependent branches centrally for all mutations.
  const withoutPreviews = (ids: number[]) => ids.filter(id => !isWarbandPreviewNode(tree.nodes[id]?.name.en ?? ''));
  return { ...build, tree: { ...build.tree, masteryEffects,
    allocatedNodeIds: withoutPreviews(build.tree.allocatedNodeIds),
    weaponSet1NodeIds: withoutPreviews(build.tree.weaponSet1NodeIds),
    weaponSet2NodeIds: withoutPreviews(build.tree.weaponSet2NodeIds),
    ...(build.tree.weaponSet3NodeIds ? { weaponSet3NodeIds: withoutPreviews(build.tree.weaponSet3NodeIds) } : {}),
  } };
}

/** Blank official previews share coordinates with the selected branch. */
export function isWarbandPreviewNode(name: string): boolean {
  return /^Warband: (Introduction|Training|Fighting|Mastery)$/.test(name);
}

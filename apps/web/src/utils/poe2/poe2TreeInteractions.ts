import type { GameId, PassiveTreeData, WeaponSetId } from '@webpob/core';

type ClickTreePaintMode = 'shared' | 'ws1' | 'ws2' | 'ws3';

/** Index visible, allocatable nodes by their canonical English name. */
export function buildSameNameNodeIndex(tree: PassiveTreeData): Map<string, number[]> {
  const index = new Map<string, number[]>();
  const classStarts = new Set(Object.values(tree.classStartNodeIds));
  for (const node of Object.values(tree.nodes)) {
    if (node.kind === 'start' || node.kind === 'mastery' || node.kind === 'jewel'
      || node.classStartId || classStarts.has(node.id) || node.isClassOptionShadow) continue;
    const name = node.name.en.trim().toLowerCase();
    if (!name) continue;
    const ids = index.get(name);
    if (ids) ids.push(node.id);
    else index.set(name, [node.id]);
  }
  for (const [name, ids] of index) {
    if (ids.length < 2) index.delete(name);
  }
  return index;
}

export function getSameNameSiblingIds(
  tree: PassiveTreeData,
  index: Map<string, number[]>,
  hoveredNodeId: number | null,
): ReadonlySet<number> {
  const node = hoveredNodeId === null ? undefined : tree.nodes[hoveredNodeId];
  if (!node) return new Set<number>();
  const ids = index.get(node.name.en.trim().toLowerCase());
  if (!ids || !ids.includes(node.id)) return new Set<number>();
  return new Set(ids.filter(id => id !== hoveredNodeId));
}

export function resolveClickTreePaintMode(opts: {
  game: GameId;
  currentPaintMode: ClickTreePaintMode;
  activeWeaponSet: WeaponSetId;
  ctrlOrMetaKey: boolean;
  shiftKey: boolean;
}): ClickTreePaintMode {
  if (opts.game === 'poe2' && opts.ctrlOrMetaKey && opts.shiftKey) {
    return opts.activeWeaponSet === 3 ? 'ws3' : opts.activeWeaponSet === 2 ? 'ws2' : 'ws1';
  }
  return opts.currentPaintMode;
}

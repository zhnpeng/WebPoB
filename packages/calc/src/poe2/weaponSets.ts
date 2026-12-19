import { MANIFOLD_MASTER_NODE_ID, getWeaponSetNodeIds, type Build } from '@webpob/core';
import { getTreeForGame } from '@webpob/data';
import { parseModLines } from '../modParser.js';

const ADDITIONAL_WEAPON_SET_HINT_RE = /weapon\s+set|武器组|武器組/i;

/** GetWeaponSetCount unlock, distinct from merely storing inactive Set III gear. */
export function hasPoe2AdditionalWeaponSet(build: Build): boolean {
  if (build.game !== 'poe2') return false;
  const tree = getTreeForGame('poe2', build.tree.treeVersion);
  const ids = [...build.tree.allocatedNodeIds, ...getWeaponSetNodeIds(build.tree, build.activeWeaponSet)];
  if (ids.includes(MANIFOLD_MASTER_NODE_ID)) return true;
  const lines = [build.config.customMods ?? '', ...ids.flatMap(id =>
    build.tree.nodeOverrides?.[id]?.stats ?? tree.nodes[id]?.stats ?? [],
  )].filter(line => ADDITIONAL_WEAPON_SET_HINT_RE.test(line));
  if (lines.length === 0) return false;
  return parseModLines(lines, 'Weapon Set Unlock', { game: 'poe2' })
    .some(mod => mod.name === 'AdditionalWeaponSet' && mod.type === 'FLAG' && mod.value === true);
}

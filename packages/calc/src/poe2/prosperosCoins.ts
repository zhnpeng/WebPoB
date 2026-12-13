import { getWeaponSetNodeIds, hasProsperosBladeUnlock, type Build, type PassiveTreeData } from '@webpob/core';
import { getTreeForGame } from '@webpob/data';
import { parseModLines } from '../modParser.js';

/** Coin contents remain stored when their passive unlock is inactive. */
export function hasPoe2ProsperosCoins(build: Build, tree?: PassiveTreeData): boolean {
  if (build.game !== 'poe2') return false;
  if (hasProsperosBladeUnlock(build)) return true;
  const activeTree = tree ?? getTreeForGame('poe2', build.tree.treeVersion);
  const ids = [...build.tree.allocatedNodeIds, ...getWeaponSetNodeIds(build.tree, build.activeWeaponSet)];
  const lines = [build.config.customMods ?? '', ...ids.flatMap(id =>
    build.tree.nodeOverrides?.[id]?.stats ?? activeTree.nodes[id]?.stats ?? [],
  )].flatMap(line => line.split(/\r?\n/));
  return hasProsperosBladeUnlock(build, parseModLines(lines, 'Coin Unlock', { game: 'poe2' })
    .some(mod => mod.name === 'EnableProsperosCoins' && mod.type === 'FLAG' && mod.value === true));
}

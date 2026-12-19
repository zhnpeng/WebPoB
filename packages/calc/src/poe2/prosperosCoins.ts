import { getWeaponSetNodeIds, hasProsperosBladeUnlock, type Build, type PassiveTreeData } from '@webpob/core';
import { getTreeForGame } from '@webpob/data';
import { parseModLines } from '../modParser.js';

const PROSPEROS_COIN_HINT_RE = /prospero|硬币|硬幣|钱币|錢幣|币|幣/i;

/** Coin contents remain stored when their passive unlock is inactive. */
export function hasPoe2ProsperosCoins(build: Build, tree?: PassiveTreeData): boolean {
  if (build.game !== 'poe2') return false;
  if (hasProsperosBladeUnlock(build)) return true;
  const activeTree = tree ?? getTreeForGame('poe2', build.tree.treeVersion);
  const ids = [...build.tree.allocatedNodeIds, ...getWeaponSetNodeIds(build.tree, build.activeWeaponSet)];
  const lines = [build.config.customMods ?? '', ...ids.flatMap(id =>
    build.tree.nodeOverrides?.[id]?.stats ?? activeTree.nodes[id]?.stats ?? [],
  )].flatMap(line => line.split(/\r?\n/)).filter(line => PROSPEROS_COIN_HINT_RE.test(line));
  if (lines.length === 0) return false;
  return hasProsperosBladeUnlock(build, parseModLines(lines, 'Coin Unlock', { game: 'poe2' })
    .some(mod => mod.name === 'EnableProsperosCoins' && mod.type === 'FLAG' && mod.value === true));
}

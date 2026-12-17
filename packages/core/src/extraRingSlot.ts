import type { Build } from './types.js';
import { getWeaponSetNodeIds } from './weaponSets.js';

export const POE2_UNFURLED_FINGER_NODE_ID = 34785;

export const POE2_EXTRA_RING_SLOT = 'Ring 3' as const;

const EXTRA_RING_SLOT_MOD_RES = [
  /^\+?1\s+Ring\s+Slot$/i,
  /^You can equip an additional Ring$/i,
  /^\+?1\s*戒指[栏欄]位$/,
  /^戒指[栏欄]位\s*\+?1$/,
] as const;

export function hasExtraRingSlotText(lines: readonly string[] | undefined): boolean {
  if (!lines || lines.length === 0) return false;
  for (const raw of lines) {
    if (typeof raw !== 'string') continue;
    for (const part of raw.split(/\r?\n/)) {
      const trimmed = part.trim();
      if (trimmed && EXTRA_RING_SLOT_MOD_RES.some((re) => re.test(trimmed))) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Returns true when PoE 2's extra ring slot (`Ring 3`) is actively unlocked by
 * Ritualist's Unfurled Finger (node 34785 on the active passive tree / active weapon set,
 * or an equivalent custom mod / flag).
 */
export function hasPoe2ExtraRingSlotUnlock(
  build: Pick<Build, 'game' | 'activeWeaponSet' | 'tree' | 'config'>,
  hasEnableFlag = false,
): boolean {
  if (build.game !== 'poe2') return false;
  if (hasEnableFlag) return true;
  if ((build.tree.allocatedNodeIds ?? []).includes(POE2_UNFURLED_FINGER_NODE_ID)) return true;
  const activeWs = build.activeWeaponSet ?? 1;
  if (getWeaponSetNodeIds(build.tree, activeWs).includes(POE2_UNFURLED_FINGER_NODE_ID)) return true;
  if (hasExtraRingSlotText(build.config?.customMods ? [build.config.customMods] : undefined)) {
    return true;
  }
  return false;
}

/**
 * Returns true when `Ring 3` should be visible in the UI:
 * - PoE 2: either actively unlocked by Unfurled Finger or already holding an equipped Ring 3
 *   (so unallocating node 34785 keeps imported/equipped rings visible and recoverable).
 * - PoE 1: whenever `Ring 3` is equipped on the active item set or any item set.
 */
export function hasExtraRingSlotUiState(
  build: Pick<Build, 'game' | 'activeWeaponSet' | 'equipped' | 'tree' | 'itemSets' | 'config'>,
  hasEnableFlag = false,
): boolean {
  if (build.game === 'poe2' && hasPoe2ExtraRingSlotUnlock(build, hasEnableFlag)) {
    return true;
  }
  if (build.equipped[POE2_EXTRA_RING_SLOT]) return true;
  if (build.itemSets?.some((setSpec) => Boolean(setSpec.equipped[POE2_EXTRA_RING_SLOT]))) {
    return true;
  }
  return false;
}

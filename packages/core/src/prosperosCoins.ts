import type { Build, EquipmentSlotId } from './types.js';
import { getWeaponSetNodeIds } from './weaponSets.js';

export const PROSPEROS_BLADE_NODE_ID = 1053;

export const POE2_PROSPERO_COIN_SLOTS = [
  "Prospero's Coin 1",
  "Prospero's Coin 2",
] as const;

export type ProsperoCoinSlotId = (typeof POE2_PROSPERO_COIN_SLOTS)[number];

const PROSPEROS_COINS_MOD_RE = /^You can equip up to (\d+) Prospero's Coins?$/i;

export function isProsperoCoinSlot(slot?: string | EquipmentSlotId | null): slot is ProsperoCoinSlotId {
  return slot === "Prospero's Coin 1" || slot === "Prospero's Coin 2";
}

export function hasProsperosCoinsText(lines: readonly string[] | undefined): boolean {
  if (!lines || lines.length === 0) return false;
  for (const raw of lines) {
    if (typeof raw !== 'string') continue;
    for (const part of raw.split(/\r?\n/)) {
      const trimmed = part.trim();
      if (trimmed && PROSPEROS_COINS_MOD_RE.test(trimmed)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Returns true when Prospero's Coin slots are actively unlocked by Prospero's Blade
 * (node 1053 on the active passive tree / active weapon set, or an equivalent custom mod / flag).
 */
export function hasProsperosBladeUnlock(
  build: Pick<Build, 'game' | 'activeWeaponSet' | 'tree' | 'config'>,
  hasEnableFlag = false,
): boolean {
  if (build.game !== 'poe2') return false;
  if (hasEnableFlag) return true;
  if ((build.tree.allocatedNodeIds ?? []).includes(PROSPEROS_BLADE_NODE_ID)) return true;
  const activeWs = build.activeWeaponSet ?? 1;
  if (getWeaponSetNodeIds(build.tree, activeWs).includes(PROSPEROS_BLADE_NODE_ID)) return true;
  if (hasProsperosCoinsText(build.config?.customMods ? [build.config.customMods] : undefined)) {
    return true;
  }
  return false;
}

/**
 * Returns true when Prospero's Coin slots should be visible in the UI: either actively unlocked
 * by Prospero's Blade or already holding an equipped coin (so unallocating node 1053 keeps
 * imported/equipped coins visible and recoverable).
 */
export function hasProsperosCoinsUiState(
  build: Pick<Build, 'game' | 'activeWeaponSet' | 'equipped' | 'tree' | 'itemSets' | 'config'>,
  hasEnableFlag = false,
): boolean {
  if (build.game !== 'poe2') return false;
  if (hasProsperosBladeUnlock(build, hasEnableFlag)) return true;
  if (build.equipped["Prospero's Coin 1"] || build.equipped["Prospero's Coin 2"]) return true;
  if (
    build.itemSets?.some((setSpec) =>
      Boolean(setSpec.equipped["Prospero's Coin 1"] || setSpec.equipped["Prospero's Coin 2"]),
    )
  ) {
    return true;
  }
  return false;
}

import type { WeaponSetId } from '@webpob/core';

export type Poe2WeaponSetPaletteKey = 'set1' | 'set2' | 'set3';

export interface Poe2WeaponSetColorTokens {
  /** Active canvas stroke / ring / dot hex color (matches PoE 2 in-game & PoB2 Global.lua). */
  readonly stroke: string;
  /** Inactive weapon-set connector edge rgba color. */
  readonly inactiveEdge: string;
  /** Inactive sprite-mode outer ring rgba color. */
  readonly inactiveRing: string;
  /** Inactive vector-mode node stroke rgba color. */
  readonly inactiveVectorStroke: string;
  /** Active vector-mode node fill hex color. */
  readonly vectorFill: string;
  /** Inactive vector-mode node fill rgba color. */
  readonly inactiveVectorFill: string;
  /** Allocation-order badge border & text hex colors. */
  readonly badgeBorder: string;
  readonly badgeText: string;
  /** Build-card minimap edge rgba, notable/start fill, and small node fill. */
  readonly cardEdge: string;
  readonly cardNode: string;
  readonly cardSmallNode: string;
  /** Build-card banner badge styling. */
  readonly cardBannerBg: string;
  readonly cardBannerBorder: string;
  readonly cardBannerText: string;
  /** Static Tailwind classes (kept literal so Tailwind JIT extracts every utility). */
  readonly pillActiveClass: string;
  readonly pillIdleHoverClass: string;
  readonly sidebarTextClass: string;
  readonly diffTextClass: string;
}

/**
 * Single source of truth for PoE 2 Weapon Set I / II / III palette:
 * - Generic / Shared passives remain Gold (`#e8bc72` / `#fbbf24` / `amber`).
 * - Weapon Set I   = Red   (matches in-game PoE 2 & upstream PoB2 `WEAPONSET1`)
 * - Weapon Set II  = Green (matches in-game PoE 2 & upstream PoB2 `WEAPONSET2`)
 * - Weapon Set III = Blue  (matches in-game PoE 2 & upstream PoB2 `WEAPONSET3` `#40A0FF`)
 *
 * Uses Tailwind `red` / `green` / `blue` to stay distinct from `rose` (over-cap / diff-removed),
 * `emerald` (jewels / diff-added), and `cyan`/`sky` (quick-jump / heatmap).
 */
export const POE2_WEAPON_SET_PALETTE: Readonly<Record<Poe2WeaponSetPaletteKey, Poe2WeaponSetColorTokens>> = {
  set1: {
    stroke: '#f87171',
    inactiveEdge: 'rgba(248, 113, 113, 0.34)',
    inactiveRing: 'rgba(248, 113, 113, 0.38)',
    inactiveVectorStroke: 'rgba(248, 113, 113, 0.35)',
    vectorFill: '#4c1414',
    inactiveVectorFill: 'rgba(76, 20, 20, 0.42)',
    badgeBorder: '#f87171',
    badgeText: '#fee2e2',
    cardEdge: 'rgba(248, 113, 113, 0.80)',
    cardNode: '#f87171',
    cardSmallNode: '#fca5a5',
    cardBannerBg: 'rgba(239, 68, 68, 0.16)',
    cardBannerBorder: 'rgba(248, 113, 113, 0.42)',
    cardBannerText: '#fecaca',
    pillActiveClass: 'bg-red-500/25 text-red-200 border-red-400/45',
    pillIdleHoverClass: 'hover:text-red-200',
    sidebarTextClass: 'text-red-300/90',
    diffTextClass: 'text-red-300',
  },
  set2: {
    stroke: '#4ade80',
    inactiveEdge: 'rgba(74, 222, 128, 0.34)',
    inactiveRing: 'rgba(74, 222, 128, 0.38)',
    inactiveVectorStroke: 'rgba(74, 222, 128, 0.35)',
    vectorFill: '#123d22',
    inactiveVectorFill: 'rgba(18, 61, 34, 0.42)',
    badgeBorder: '#4ade80',
    badgeText: '#dcfce7',
    cardEdge: 'rgba(74, 222, 128, 0.80)',
    cardNode: '#4ade80',
    cardSmallNode: '#86efac',
    cardBannerBg: 'rgba(34, 197, 94, 0.16)',
    cardBannerBorder: 'rgba(74, 222, 128, 0.42)',
    cardBannerText: '#bbf7d0',
    pillActiveClass: 'bg-green-500/25 text-green-200 border-green-400/45',
    pillIdleHoverClass: 'hover:text-green-200',
    sidebarTextClass: 'text-green-300/90',
    diffTextClass: 'text-green-300',
  },
  set3: {
    stroke: '#60a5fa',
    inactiveEdge: 'rgba(96, 165, 250, 0.34)',
    inactiveRing: 'rgba(96, 165, 250, 0.38)',
    inactiveVectorStroke: 'rgba(96, 165, 250, 0.35)',
    vectorFill: '#122b52',
    inactiveVectorFill: 'rgba(18, 43, 82, 0.42)',
    badgeBorder: '#60a5fa',
    badgeText: '#dbeafe',
    cardEdge: 'rgba(96, 165, 250, 0.80)',
    cardNode: '#60a5fa',
    cardSmallNode: '#93c5fd',
    cardBannerBg: 'rgba(59, 130, 246, 0.16)',
    cardBannerBorder: 'rgba(96, 165, 250, 0.42)',
    cardBannerText: '#bfdbfe',
    pillActiveClass: 'bg-blue-500/25 text-blue-200 border-blue-400/45',
    pillIdleHoverClass: 'hover:text-blue-200',
    sidebarTextClass: 'text-blue-300/90',
    diffTextClass: 'text-blue-300',
  },
} as const;

export function getPoe2WeaponSetTokens(weaponSet: WeaponSetId | Poe2WeaponSetPaletteKey): Poe2WeaponSetColorTokens {
  if (weaponSet === 1 || weaponSet === 'set1') return POE2_WEAPON_SET_PALETTE.set1;
  if (weaponSet === 2 || weaponSet === 'set2') return POE2_WEAPON_SET_PALETTE.set2;
  return POE2_WEAPON_SET_PALETTE.set3;
}

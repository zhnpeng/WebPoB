import { describe, expect, it } from 'vitest';
import { getPoe2WeaponSetTokens, POE2_WEAPON_SET_PALETTE } from './weaponSetPalette';

describe('POE2_WEAPON_SET_PALETTE (Issue #46 — Red / Green / Blue parity)', () => {
  it('maps Weapon Set I to Red, II to Green, and III to Blue matching in-game PoE 2 & PoB2', () => {
    expect(getPoe2WeaponSetTokens(1)).toBe(POE2_WEAPON_SET_PALETTE.set1);
    expect(getPoe2WeaponSetTokens(2)).toBe(POE2_WEAPON_SET_PALETTE.set2);
    expect(getPoe2WeaponSetTokens(3)).toBe(POE2_WEAPON_SET_PALETTE.set3);
    expect(getPoe2WeaponSetTokens('set1').stroke).toBe('#f87171');
    expect(getPoe2WeaponSetTokens('set2').stroke).toBe('#4ade80');
    expect(getPoe2WeaponSetTokens('set3').stroke).toBe('#60a5fa');
  });

  it('uses distinct Tailwind red / green / blue classes for pills and sidebar without legacy cyan/fuchsia', () => {
    expect(POE2_WEAPON_SET_PALETTE.set1.pillActiveClass).toContain('bg-red-500/25');
    expect(POE2_WEAPON_SET_PALETTE.set2.pillActiveClass).toContain('bg-green-500/25');
    expect(POE2_WEAPON_SET_PALETTE.set3.pillActiveClass).toContain('bg-blue-500/25');
    for (const tokens of Object.values(POE2_WEAPON_SET_PALETTE)) {
      expect(tokens.pillActiveClass).not.toMatch(/cyan|fuchsia|emerald/);
      expect(tokens.sidebarTextClass).not.toMatch(/cyan|fuchsia|emerald/);
    }
  });
});

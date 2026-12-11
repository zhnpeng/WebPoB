import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Poe2RunesDataset } from '@webpob/core';
import {
  baseMatchesEquipmentSlot,
  registerBaseItems,
  getBaseItemStats,
  type CompactBaseItemsPayload,
} from './baseItems.js';
import { registerGemsData, type CompactGemsPayload } from './treeLoader.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../../../apps/web/public/data');

function readJson<T>(name: string): T {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, name), 'utf8')) as T;
}

describe('PoE 2 1.0.0.1 official content contract (gems, bases, runes, i18n)', () => {
  const gemsPayload = readJson<CompactGemsPayload>('poe2-gems.json');
  const basesPayload = readJson<CompactBaseItemsPayload>('poe2-bases.json');
  const runesPayload = readJson<Poe2RunesDataset>('poe2-runes.json');
  const twOverlay = readJson<{ bases: Record<string, string>; gems: Record<string, string> }>('poe2-i18n-zh-TW.json');

  it('includes playable PoE 2 1.0 active & support gems with clean trilingual names and zero DNT/WIP leaks', () => {
    const hydrated = registerGemsData('poe2', gemsPayload);
    expect(hydrated.length).toBe(1365);

    const byEn = new Map(hydrated.map((g) => [g.name.en, g]));
    for (const expectedName of [
      'Viper Strike',
      'Earthrend',
      'Blade Plunge',
      'Sword Slash',
      'Dagger Stab',
      'Shield Throw',
      'Demon Magus',
      'Soul Extraction',
      'Dark Pact',
      'Pure Brutality',
      'Surprise Attack',
      'Elemental Penetration',
      'Heavy Projectiles I',
      'Inexorable Critical',
    ]) {
      const gem = byEn.get(expectedName);
      expect(gem, expectedName).toBeDefined();
      expect(gem!.name.zh, `${expectedName}:zh`).toMatch(/[\u4e00-\u9fff]/);
      expect(gem!.name.zhTw, `${expectedName}:zhTw`).toMatch(/[\u4e00-\u9fff]/);
      expect(twOverlay.gems[gem!.id], `${expectedName}:twOverlay`).toMatch(/[\u4e00-\u9fff]/);
    }

    for (const gem of hydrated) {
      expect(gem.name.en).not.toMatch(/^\[DNT|\bDNT\b|UNUSED|\bWIP\b|Coming Soon|^Playtest\b/i);
    }

    // Regression: preserve explicit 100% attackDamageMultiplierPct entries in levelScaling (never fall back to Lv20 am!)
    const viper = byEn.get('Viper Strike')!;
    expect(viper.levelScaling?.[6]?.attackDamageMultiplierPct).toBe(93);
    expect(viper.levelScaling?.[7]?.attackDamageMultiplierPct).toBe(100);
    expect(viper.levelScaling?.[8]?.attackDamageMultiplierPct).toBe(106);

    const forge = byEn.get('Forge of the Molten One')!;
    expect(forge.levelScaling?.[11]?.attackDamageMultiplierPct).toBe(94);
    expect(forge.levelScaling?.[12]?.attackDamageMultiplierPct).toBe(100);
    expect(forge.levelScaling?.[13]?.attackDamageMultiplierPct).toBe(106);

    for (const lv1Name of ['Sword Slash', 'Dagger Stab', 'Chargedflame', 'Perfect Squall', "Viper's Bite"]) {
      const gem = byEn.get(lv1Name)!;
      expect(gem.levelScaling?.[1]?.attackDamageMultiplierPct, `${lv1Name} lv=1`).toBe(100);
      expect(gem.levelScaling?.[2]?.attackDamageMultiplierPct, `${lv1Name} lv=2`).toBe(110);
    }

    // Every new 1.0 attack gem with levelScaling must start at level 1 and keep explicit am across 1..maxLv
    for (const compact of gemsPayload.gems.slice(986)) {
      if (compact.am == null || !compact.ls) continue;
      const levels = Object.keys(compact.ls).map(Number).sort((a, b) => a - b);
      expect(levels[0], `${compact.id} must include level 1`).toBe(1);
      for (let lv = 1; lv <= levels[levels.length - 1]!; lv++) {
        if (lv === 20) continue;
        expect(compact.ls[lv]?.am, `${compact.id} lv=${lv} missing explicit am`).toBeTypeOf('number');
      }
    }
  });

  it('includes PoE 2 1.0 Swords, Daggers, and Trap Tools with 100% zh-CN coverage and slot equippability', () => {
    registerBaseItems(basesPayload);
    expect(Object.keys(basesPayload.bases).length).toBe(1856);

    const checks: Array<[string, string, 'Weapon 1' | 'Weapon 2']> = [
      ['Kopis', 'One Hand Sword', 'Weapon 1'],
      ['Sabre', 'One Hand Sword', 'Weapon 2'],
      ['Claymore', 'Two Hand Sword', 'Weapon 1'],
      ['Twilight Longsword', 'Two Hand Sword', 'Weapon 1'],
      ['Basket Trap', 'Trap', 'Weapon 1'],
      ['Bladed Trap', 'Trap', 'Weapon 2'],
    ];

    for (const [baseName, expectedType, slot] of checks) {
      const stats = getBaseItemStats(baseName, 0, 'poe2');
      expect(stats, baseName).toBeDefined();
      expect(stats!.itemType, baseName).toBe(expectedType);
      expect(basesPayload.bases[baseName]?.zh, `${baseName}:zh`).toMatch(/[\u4e00-\u9fff]/);
      expect(twOverlay.bases[baseName], `${baseName}:tw`).toMatch(/[\u4e00-\u9fff]/);
      expect(baseMatchesEquipmentSlot(slot, stats!, 'poe2', baseName), `${baseName} -> ${slot}`).toBe(true);
    }

    // Two-handed swords must not equip in offhand Weapon 2
    const claymore = getBaseItemStats('Claymore', 0, 'poe2')!;
    expect(baseMatchesEquipmentSlot('Weapon 2', claymore, 'poe2', 'Claymore')).toBe(false);
  });

  it('includes PoE 2 1.0 Runes and Legacy Soul Cores with rendered English lines and TW overlay', () => {
    const runes = runesPayload.runes ?? {};
    expect(Object.keys(runes).length).toBe(322);
    for (const runeName of [
      'Rune of Liberation',
      'Ancient Rune of Blades',
      'Ancient Rune of Extraction',
      'Ancient Rune of Mechanism',
      'Legacy of Mjölner',
      'Legacy of Aegis Aurora',
      'Legacy of Redbeak',
    ]) {
      const def = runes[runeName];
      expect(def, runeName).toBeDefined();
      const firstSlot = Object.values(def!)[0];
      expect(firstSlot?.lines?.length ?? 0, runeName).toBeGreaterThan(0);
      expect(twOverlay.bases[runeName], `${runeName}:tw`).toMatch(/[\u4e00-\u9fff]/);
    }
  });
});

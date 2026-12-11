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

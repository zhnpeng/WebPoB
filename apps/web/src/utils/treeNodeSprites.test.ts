import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  getNodeSpriteScales,
  resolveAnointOilArtKey,
  resolveAnointOilCssStyle,
  resolveNodeFrameKey,
  resolveSocketedJewelArtKey,
  type TreeNodeSpriteManifest,
} from './treeNodeSprites';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DATA = path.resolve(__dirname, '../../public/data');

function readManifest(game: 'poe1' | 'poe2'): TreeNodeSpriteManifest {
  const filePath = path.join(PUBLIC_DATA, 'sprites', `${game}-tree-sprites.json`);
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as TreeNodeSpriteManifest;
}

describe('Official Passive Tree Node Sprite Manifests (PoE 1 & PoE 2)', () => {
  for (const game of ['poe1', 'poe2'] as const) {
    it(`ships valid ${game} sprite manifest, sheets on disk, and 3-state metallic frames`, () => {
      const manifest = readManifest(game);
      expect(manifest.schemaVersion).toBe(1);
      expect(manifest.game).toBe(game);

      // Every referenced sprite sheet must exist under apps/web/public/data/
      for (const relPath of Object.values(manifest.sheets)) {
        const abs = path.join(PUBLIC_DATA, relPath);
        expect(fs.existsSync(abs), `missing sheet ${relPath}`).toBe(true);
        expect(fs.statSync(abs).size).toBeGreaterThan(1024);
      }

      // All 4 base node kinds + Ascendancy Small/Large must have all 3 official frame states
      for (const tier of ['normal', 'notable', 'keystone', 'jewel', 'ascSmall', 'ascLarge']) {
        for (const state of ['unallocated', 'canAllocate', 'allocated'] as const) {
          const rect = manifest.frames[`${tier}_${state}`];
          expect(rect, `${game} missing frame ${tier}_${state}`).toBeDefined();
          expect(manifest.sheets[rect!.s]).toBeDefined();
          expect(rect!.w).toBeGreaterThan(16);
          expect(rect!.h).toBeGreaterThan(16);
        }
      }

      // Thousands of passive nodes must be mapped to both active and inactive icons
      const nodeEntries = Object.entries(manifest.nodeIcons);
      expect(nodeEntries.length).toBeGreaterThan(game === 'poe1' ? 2800 : 4000);
      for (const [, iconId] of nodeEntries.slice(0, 100)) {
        expect(manifest.activeIcons[iconId]).toBeDefined();
        expect(manifest.inactiveIcons[iconId]).toBeDefined();
      }
    });
  }

  it('includes PoE 1 official 3-state mastery icons', () => {
    const manifest = readManifest('poe1');
    const masteries = Object.entries(manifest.masteryIcons ?? {});
    expect(masteries.length).toBeGreaterThan(300);
    for (const [, entry] of masteries.slice(0, 30)) {
      expect(manifest.activeIcons[entry.i]).toBeDefined();
      expect(manifest.activeIcons[entry.c]).toBeDefined();
      expect(manifest.activeIcons[entry.a]).toBeDefined();
    }
  });

  it('includes PoE 2 per-ascendancy frames and socketed jewel artwork', () => {
    const manifest = readManifest('poe2');
    expect(manifest.frames['ascSmall:Abyssal Lich_allocated']).toBeDefined();
    expect(manifest.frames['ascLarge:Deadeye_canAllocate']).toBeDefined();
    expect(Object.keys(manifest.jewelArt ?? {}).length).toBeGreaterThanOrEqual(15);
    expect(resolveSocketedJewelArtKey(manifest, { name: 'Against the Darkness', baseName: 'Time-Lost Diamond' })).toBe(
      'Against the Darkness',
    );
    expect(resolveSocketedJewelArtKey(manifest, { name: 'Blight Heart', baseName: 'Sapphire' })).toBe('Sapphire');
    expect(resolveSocketedJewelArtKey(manifest, { name: 'Heroic Tragedy', baseName: 'Timeless Jewel' })).toBe(
      'Heroic Tragedy',
    );
  });

  it('resolves semantic 3-state frame keys cleanly for both games', () => {
    const p1 = readManifest('poe1');
    const p2 = readManifest('poe2');

    expect(resolveNodeFrameKey(p1, { kind: 'small' }, 'unallocated')).toBe('normal_unallocated');
    expect(resolveNodeFrameKey(p1, { kind: 'notable' }, 'canAllocate')).toBe('notable_canAllocate');
    expect(resolveNodeFrameKey(p1, { kind: 'keystone' }, 'allocated')).toBe('keystone_allocated');
    expect(resolveNodeFrameKey(p1, { kind: 'jewel' }, 'allocated')).toBe('jewel_allocated');
    expect(resolveNodeFrameKey(p1, { kind: 'notable', ascendancyId: 'Elementalist' }, 'allocated')).toBe(
      'ascLarge_allocated',
    );
    expect(resolveNodeFrameKey(p1, { kind: 'mastery' }, 'allocated')).toBeNull();
    expect(resolveNodeFrameKey(p1, { kind: 'start' }, 'allocated')).toBeNull();

    expect(resolveNodeFrameKey(p2, { kind: 'small', ascendancyId: 'Abyssal Lich' }, 'allocated')).toBe(
      'ascSmall:Abyssal Lich_allocated',
    );
    expect(resolveNodeFrameKey(p2, { kind: 'notable', ascendancyId: 'UnknownAsc' }, 'canAllocate')).toBe(
      'ascLarge_canAllocate',
    );
  });

  it('provides sane sprite scale ratios for all node kinds', () => {
    for (const game of ['poe1', 'poe2'] as const) {
      for (const kind of ['small', 'notable', 'keystone', 'jewel', 'mastery'] as const) {
        const scales = getNodeSpriteScales(game, { kind });
        expect(scales.iconRadiusScale).toBeGreaterThan(0.7);
        expect(scales.frameDiameterScale).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('ships official oil & distilled emotion bottle icons covering all PoE 2 and PoE 1 anoint reagents', () => {
    const p1 = readManifest('poe1');
    const p2 = readManifest('poe2');

    expect(Object.keys(p1.oilArt ?? {}).length).toBe(14);
    expect(p1.oilSheetSize?.w).toBeGreaterThan(100);
    expect(resolveAnointOilArtKey(p1, 'GoldenOil')).toBe('GoldenOil');
    expect(resolveAnointOilCssStyle(p1, 'GoldenOil', 16)?.backgroundImage).toContain('poe1-oils.png');

    expect(Object.keys(p2.oilArt ?? {}).length).toBe(13);
    expect(p2.oilSheetSize?.w).toBeGreaterThan(100);
    expect(resolveAnointOilArtKey(p2, 'LiquidParanoia')).toBe('Paranoia');
    expect(resolveAnointOilArtKey(p2, 'DilutedLiquidGreed')).toBe('Greed');
    expect(resolveAnointOilArtKey(p2, 'ConcentratedLiquidIsolation')).toBe('Isolation');
    expect(resolveAnointOilArtKey(p2, 'PotentLiquidFear')).toBe('Fear');
    expect(resolveAnointOilCssStyle(p2, 'ConcentratedLiquidIsolation', 16)?.backgroundImage).toContain('poe2-oils.png');

    // Every reagent used across all 875 real PoE 2 anoint recipes must resolve to a valid emotion bottle icon
    const poe2Recipes = JSON.parse(
      fs.readFileSync(path.join(PUBLIC_DATA, 'poe2-anoint-recipes.json'), 'utf8'),
    ) as Record<string, [string, string, string]>;
    const uniqueReagents = new Set(Object.values(poe2Recipes).flat());
    expect(uniqueReagents.size).toBe(13);
    for (const reagentId of uniqueReagents) {
      expect(resolveAnointOilArtKey(p2, reagentId), `missing PoE 2 oil icon for ${reagentId}`).not.toBeNull();
    }

    // Every reagent used across all real PoE 1 anoint recipes must resolve to a valid Blight oil icon
    const poe1Recipes = JSON.parse(
      fs.readFileSync(path.join(PUBLIC_DATA, 'poe1-anoint-recipes.json'), 'utf8'),
    ) as Record<string, [string, string, string]>;
    const poe1Unique = new Set(Object.values(poe1Recipes).flat());
    expect(poe1Unique.size).toBeGreaterThanOrEqual(12);
    for (const reagentId of poe1Unique) {
      expect(resolveAnointOilArtKey(p1, reagentId), `missing PoE 1 oil icon for ${reagentId}`).not.toBeNull();
    }
  });
});

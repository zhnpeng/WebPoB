import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { CompactItemModsPayload, CraftMetaPayload } from '@webpob/data';
import {
  getCraftIconTierVisual,
  resolveCraftIconSprite,
  type CraftIconCatalog,
} from './craftIcons';

const DATA_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../public/data');

describe('PoE 2 1.0 crafting material icons catalog', () => {
  it('ships valid in-bounds sprite coordinates and SHA-256 for every crafting material', () => {
    const catalog = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'craft-icons/poe2.json'), 'utf8')) as CraftIconCatalog;
    const webpBytes = fs.readFileSync(path.join(DATA_DIR, 'craft-icons/poe2.webp'));
    const meta = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-craft-meta.json'), 'utf8')) as CraftMetaPayload;
    const mods = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-item-mods.json'), 'utf8')) as CompactItemModsPayload;

    expect(catalog.schemaVersion).toBe(1);
    expect(catalog.game).toBe('poe2');
    expect(catalog.iconSize).toBe(64);
    expect(catalog.sheet.url).toBe('/data/craft-icons/poe2.webp');
    expect(createHash('sha256').update(webpBytes).digest('hex')).toBe(catalog.sheet.sha256);

    const allIds = [
      ...meta.currencies.map((x) => x.id),
      ...(meta.alloyCurrencies ?? []).map((x) => x.id),
      ...meta.omens.map((x) => x.id),
      ...meta.bones.map((x) => x.id),
      ...meta.catalysts.map((x) => x.id),
      ...meta.fluxes.map((x) => x.id),
      ...(meta.marks ?? []).map((x) => x.id),
      ...mods.essences.map((x) => x.id),
    ];

    expect(allIds.length).toBeGreaterThanOrEqual(194);
    for (const id of allIds) {
      const sprite = resolveCraftIconSprite(catalog, id);
      expect(sprite, `missing sprite for ${id}`).not.toBeNull();
      const [x, y, w, h] = sprite!.tuple;
      expect(x).toBeGreaterThanOrEqual(0);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(w).toBe(64);
      expect(h).toBe(64);
      expect(x + w).toBeLessThanOrEqual(catalog.sheet.w);
      expect(y + h).toBeLessThanOrEqual(catalog.sheet.h);
    }
  });

  it('distinguishes Greater and Perfect core orbs with tier badges while leaving base orbs plain', () => {
    expect(getCraftIconTierVisual('ExaltedOrb')).toBeNull();
    expect(getCraftIconTierVisual('GreaterExaltedOrb')).toEqual({ tier: 'greater', badge: 'II' });
    expect(getCraftIconTierVisual('PerfectExaltedOrb')).toEqual({ tier: 'perfect', badge: 'III' });
    expect(getCraftIconTierVisual('CurrencyCorrupt')).toBeNull();
  });
});

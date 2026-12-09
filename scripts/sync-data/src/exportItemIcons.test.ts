import { describe, expect, it } from 'vitest';
import {
  buildCatalogMappings,
  candidateMirrorUrls,
  computeThumbnailDimensions,
  foldItemIconKey,
  isValidImageBuffer,
  multiSheetShelfPack,
} from './exportItemIcons';

describe('exportItemIcons helpers', () => {
  it('folds diacritics, smart apostrophes, and whitespace deterministically', () => {
    expect(foldItemIconKey('  Maelström   Staff ')).toBe('maelstrom staff');
    expect(foldItemIconKey('Kalandra’s Touch')).toBe("kalandra's touch");
  });

  it('preserves inventory grid proportions when computing thumbnail dimensions', () => {
    const amulet = computeThumbnailDimensions('poe2', 108, 108, 1, 1);
    expect(amulet).toEqual({ width: 38, height: 38, cellsW: 1, cellsH: 1 });

    const twoHandMace = computeThumbnailDimensions('poe2', 212, 420, 2, 4);
    expect(twoHandMace.cellsW).toBe(2);
    expect(twoHandMace.cellsH).toBe(4);
    expect(twoHandMace.height).toBeLessThanOrEqual(132);
    expect(twoHandMace.width).toBeGreaterThanOrEqual(60);

    const poe1Amulet = computeThumbnailDimensions('poe1', 78, 78);
    expect(poe1Amulet).toEqual({ width: 38, height: 38, cellsW: 1, cellsH: 1 });
  });

  it('packs variable sprites deterministically and splits sheets before exceeding maxHeight', () => {
    const items = Array.from({ length: 10 }, (_, idx) => ({
      key: `tex_${idx}`,
      width: 60,
      height: 80,
      cellsW: 2,
      cellsH: 3,
    }));
    const sheets = multiSheetShelfPack(items, 200, 180, 2);
    expect(sheets.length).toBeGreaterThan(1);
    const seen = new Set<string>();
    for (const s of sheets) {
      expect(s.width).toBeLessThanOrEqual(200);
      expect(s.height).toBeLessThanOrEqual(180);
      for (const p of s.placements) {
        expect(p.x + p.w).toBeLessThanOrEqual(s.width);
        expect(p.y + p.h).toBeLessThanOrEqual(s.height);
        seen.add(p.key);
      }
    }
    expect(seen.size).toBe(10);
  });

  it('validates WebP and PNG magic headers', () => {
    const webp = Buffer.from('52494646240000005745425056503858', 'hex');
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
    const html = Buffer.from('<!doctype html><html></html>', 'utf8');
    expect(isValidImageBuffer(webp)).toBe(true);
    expect(isValidImageBuffer(png)).toBe(true);
    expect(isValidImageBuffer(html)).toBe(false);
  });

  it('resolves base variants, non-alt-art uniques, and Traditional Chinese aliases', () => {
    const mappings = buildCatalogMappings({
      game: 'poe2',
      baseItemTypes: [
        {
          Id: 'Metadata/Items/Weapons/OneHandWeapons/Sceptres/Sceptre1',
          Name: 'Shrine Sceptre',
          Width: 2,
          Height: 3,
          ItemVisualIdentity: 0,
        },
        {
          Id: 'Metadata/Items/Flasks/FlaskLife10',
          Name: 'Ultimate Life Flask',
          Width: 1,
          Height: 2,
          ItemVisualIdentity: 1,
        },
        {
          Id: 'Metadata/Items/Currency/CurrencyChaos',
          Name: 'Chaos Orb',
          Width: 1,
          Height: 1,
          ItemVisualIdentity: 2,
        },
      ],
      baseItemTypesZhTw: [
        { Id: '1', Name: '神殿權杖' },
        { Id: '2', Name: '終極生命藥劑' },
        { Id: '3', Name: '混沌石' },
      ],
      uniqueLayout: [
        { WordsKey: 0, ItemVisualIdentityKey: 3, IsAlternateArt: false },
        { WordsKey: 0, ItemVisualIdentityKey: 4, IsAlternateArt: true },
      ],
      words: [{ Text2: 'Astramentis' }],
      wordsZhTw: [{ Text2: '群星之灰' }],
      ivi: [
        { dds: 'Art/2DItems/Weapons/Sceptre1.dds' },
        { dds: 'Art/2DItems/Flasks/Life10.dds' },
        { dds: 'Art/2DItems/Currency/Chaos.dds' },
        { dds: 'Art/2DItems/Amulets/Uniques/Astramentis.dds' },
        { dds: 'Art/2DItems/Amulets/Uniques/AstramentisAlt.dds' },
      ],
      webBaseNames: ['Shrine Sceptre (Purity of Fire)'],
      webUniques: [{ en: 'Astramentis', b: 'Stellar Amulet' }],
    });

    expect(mappings.baseToDds.get('shrine sceptre (purity of fire)')).toBe(
      'art/2ditems/weapons/sceptre1.dds',
    );
    expect(mappings.baseToDds.get('ultimate life flask')).toBe('art/2ditems/flasks/life10.dds');
    // Non-equippable currency excluded unless explicitly requested
    expect(mappings.baseToDds.has('chaos orb')).toBe(false);
    // Non-alt-art unique selected; alternate art skipped
    expect(mappings.uniqueToDds.get('astramentis')).toBe(
      'art/2ditems/amulets/uniques/astramentis.dds',
    );
    expect(mappings.zhAliases.get('終極生命藥劑')).toBe('b:ultimate life flask');
    expect(mappings.zhAliases.get('群星之灰')).toBe('u:astramentis');
    expect(candidateMirrorUrls('poe2', 'Art/2DItems/Amulets/Uniques/Astramentis.dds')).toEqual([
      'https://cdn.poe2db.tw/image/Art/2DItems/Amulets/Uniques/Astramentis.webp',
    ]);
  });
});

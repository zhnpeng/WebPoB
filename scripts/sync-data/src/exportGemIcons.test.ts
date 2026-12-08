import fs from 'node:fs';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { isWebP, matchGemIcons, parseGemIconPage, sha256, type IconCatalog } from './exportGemIcons';
import { extractBc1Icon } from './gemIconDds';
import { POE1_GEMS, POE2_GEMS } from '../../../packages/data/src/gems';

describe('verified gem artwork export', () => {
  const page = 'https://poedb.tw/us/Support_Gems';
  const row = (name: string, url: string) => `<tr><td><a class="gem_blue"><img src="${url}"></a><td><a class="gem_blue">${name}</a>`;
  const art = 'https://cdn.poedb.tw/image/Art/2DItems/Gems/Support/AddedColdDamage.webp';
  it('takes explicit gem links, decodes names, and rejects non-gem or foreign artwork', () => {
    expect(parseGemIconPage(row('Added Cold Damage Support', art) + row('Fake', 'https://example.test/gem.webp') + row('Passive', 'https://cdn.poedb.tw/image/Art/2DArt/PassiveSkillIcons/Node.webp'), page, 'support'))
      .toEqual([{ name: 'Added Cold Damage Support', url: art, category: 'support', page }]);
    expect(parseGemIconPage(row('A &amp; B', art), page, 'support')[0]!.name).toBe('A & B');
  });
  it('maps canonical IDs at generation time, normalizes support suffixes, and fails closed on collisions', () => {
    const source = { name: 'Added Cold Damage Support', url: art, category: 'support' as const, page };
    const gems = [{ id: 'poe1_supportaddedcold', en: 'Added Cold Damage', cat: 'support' as const }, { id: 'poe1_addedcold', en: 'Added Cold Damage', cat: 'active' as const }];
    expect([...matchGemIcons(gems, [source]).keys()]).toEqual(['poe1_supportaddedcold']);
    expect(matchGemIcons(gems, [source, { ...source, url: art.replace('AddedCold', 'Other') }]).size).toBe(0);
    expect(matchGemIcons([{ id: 'poe2_addedcold', en: 'Added Cold Damage', cat: 'support' }], [{ ...source, page: 'https://poe2db.tw/us/Support_Gems' }]).has('poe2_addedcold')).toBe(true);
    expect(matchGemIcons([{ id: 'poe1_vaalfireball', en: 'Vaal Fireball', cat: 'active' }], [{ ...source, name: 'Fireball', category: 'active' }]).size).toBe(0);
  });
  it.each(['poe1', 'poe2'] as const)('%s catalog references real deduplicated files, canonical IDs, hashes and source provenance', (game) => {
    const publicDir = path.resolve('apps/web/public');
    const catalog = JSON.parse(fs.readFileSync(path.join(publicDir, `data/gem-icons/${game}.json`), 'utf8')) as IconCatalog;
    const { gems } = JSON.parse(fs.readFileSync(path.join(publicDir, `data/${game}-gems.json`), 'utf8')) as { gems: Array<{ id: string; cat: 'active' | 'support' }> };
    expect(catalog.game).toBe(game);
    expect(catalog.attribution).toContain('Grinding Gear Games');
    expect(catalog.sources.length).toBeGreaterThanOrEqual(2);
    expect(catalog.failures).toEqual([]);
    for (const [src, asset] of Object.entries(catalog.assets)) {
      expect(src).toMatch(/^\/data\/gem-icons\/art\/[a-f0-9]{24}\.(webp|png)$/);
      const bytes = fs.readFileSync(path.join(publicDir, src));
      expect(sha256(bytes)).toBe(asset.sha256);
      expect(src).toContain(asset.sha256.slice(0, 24));
      if (src.endsWith('.webp')) expect(isWebP(bytes)).toBe(true);
      else expect(bytes.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      expect(asset.pages.length).toBeGreaterThan(0);
      expect(asset.url).toMatch(/^https:\/\/(cdn\.poe(?:2)?db\.tw|github\.com)\//);
    }
    for (const [id, src] of Object.entries(catalog.icons)) {
      expect([...gems, ...(game === 'poe1' ? POE1_GEMS : POE2_GEMS)].some((gem) => gem.id === id)).toBe(true);
      expect(catalog.assets[src]).toBeDefined();
    }
    for (const category of ['active', 'support'] as const) {
      const ids = gems.filter((gem) => gem.cat === category).map((gem) => gem.id);
      const coverage = catalog.coverage[category];
      expect(coverage.total).toBe(ids.length);
      expect(coverage.mapped).toBe(ids.filter((id) => catalog.icons[id]).length);
      expect(coverage.unmapped.sort()).toEqual(ids.filter((id) => !catalog.icons[id]).sort());
    }
    const bundled = (game === 'poe1' ? POE1_GEMS : POE2_GEMS).filter((gem) => !gems.some((primary) => primary.id === gem.id));
    for (const [id, primaryId] of Object.entries(catalog.compatibilityIds)) expect(catalog.icons[id]).toBe(catalog.icons[primaryId]);
    for (const category of ['active', 'support'] as const) {
      const ids = bundled.filter((gem) => gem.category === category).map((gem) => gem.id);
      expect(catalog.bundledCompatibility[category].total).toBe(ids.length);
      expect(catalog.bundledCompatibility[category].mapped).toBe(ids.filter((id) => catalog.icons[id]).length);
    }
  });
  it('decodes the requested one-based DDS array slice including mip stride and rejects invalid slices', () => {
    const stride = 2048 + 512;
    const dds = Buffer.alloc(148 + stride * 2);
    dds.write('DDS '); dds.write('DX10', 84);
    dds.writeUInt32LE(64, 12); dds.writeUInt32LE(64, 16);
    dds.writeUInt32LE(2, 28); dds.writeUInt32LE(71, 128); dds.writeUInt32LE(2, 140);
    for (let i = 148 + stride; i < 148 + stride + 2048; i += 8) dds.writeUInt16LE(0xf800, i);
    const png = extractBc1Icon(dds, 2);
    const idat = png.indexOf(Buffer.from('IDAT'));
    const bytes = inflateSync(png.subarray(idat + 4, idat + 4 + png.readUInt32BE(idat - 4)));
    expect([...bytes.subarray(1, 5)]).toEqual([255, 0, 0, 255]);
    expect(() => extractBc1Icon(dds, 0)).toThrow('slice');
    expect(() => extractBc1Icon(dds.subarray(0, 200), 2)).toThrow('Truncated');
  });
});

import fs from 'node:fs';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { isWebP, matchGemIcons, parseGemIconPage, sha256, type IconCatalog } from './exportGemIcons';
import { extractBc1Icon } from './gemIconDds';
import { POE1_GEMS, POE2_GEMS } from '../../../packages/data/src/gems';

describe('verified gem artwork export', () => {
  const page = 'https://poedb.tw/us/Support_Gems';
  const cells = (name: string, url: string, imageTarget = '/us/Gem', nameTarget = imageTarget, className = 'gem_blue') =>
    `<td><a class="${className}" href="${imageTarget}"><img src="${url}"></a><td><a class="${className}" href="${nameTarget}">${name}</a>`;
  const row = (name: string, url: string) => `<table><tr>${cells(name, url)}</table>`;
  const art = 'https://cdn.poedb.tw/image/Art/2DItems/Gems/Support/AddedColdDamage.webp';
  it('takes explicit gem links, decodes names, and rejects non-gem or foreign artwork', () => {
    expect(parseGemIconPage(row('Added Cold Damage Support', art) + row('Fake', 'https://example.test/gem.webp') + row('Passive', 'https://cdn.poedb.tw/image/Art/2DArt/PassiveSkillIcons/Node.webp'), page, 'support'))
      .toEqual([{ name: 'Added Cold Damage Support', url: art, category: 'support', page }]);
    expect(parseGemIconPage(row('A &amp; B', art), page, 'support')[0]!.name).toBe('A & B');
    expect(parseGemIconPage(row('Invalid', 'not an image URL'), page, 'support')).toEqual([]);
    expect(parseGemIconPage(row('Foreign page', art), 'https://example.test/us/Support_Gems', 'support')).toEqual([]);
  });
  it('bounds anchors to their actual row and table, including implicit row endings and nested tables', () => {
    const image = `<a class="gem_blue" href="/us/Gem"><img src="${art}"></a>`;
    const name = '<a class="gem_blue" href="/us/Gem">Unrelated</a>';
    const html = `<tr>${cells('Outside table', art)}</tr><table><tr>${image}</table><div>${name}</div><table><tr>${name}</table>`
      + `<table><tr>${image}<tr>${name}</table>`
      + `<table><tr>${image}<table><tr>${name}</table></table>`
      + row('Valid', art);
    expect(parseGemIconPage(html, page, 'support').map((entry) => entry.name)).toEqual(['Valid']);
  });
  it('accepts published gemitem rows for white gems', () => {
    const activePage = 'https://poedb.tw/us/Skill_Gems';
    const convocation = 'https://cdn.poedb.tw/image/Art/2DItems/Gems/ConvocationWhite.webp';
    const portal = 'https://cdn.poedb.tw/image/Art/2DItems/Gems/Portal.webp';
    const html = `<table><tr>${cells('Convocation', convocation, '/us/Convocation', '/us/Convocation', 'gemitem')}`
      + `<tr>${cells('Portal', portal, '/us/Portal', '/us/Portal', 'gemitem extra-class')}</table>`;
    expect(parseGemIconPage(html, activePage, 'active')).toEqual([
      { name: 'Convocation', category: 'active', url: convocation, page: activePage },
      { name: 'Portal', category: 'active', url: portal, page: activePage },
    ]);
  });
  it('pairs equivalent relative and absolute hrefs after URL normalization, preserving query identity', () => {
    const html = `<table><tr>${cells('Valid', art, './Gem#image', 'https://poedb.tw:443/us/./Gem#name')}`
      + `<tr>${cells('Different variant', art, '/us/Gem?variant=1', '/us/Gem?variant=2')}</table>`;
    expect(parseGemIconPage(html, page, 'support').map((entry) => entry.name)).toEqual(['Valid']);
  });
  it('rejects conflicting image/name targets and foreign targets even within the same row', () => {
    const html = `<table><tr>${cells('Wrong name', art, '/us/Image_Gem', '/us/Other_Gem')}`
      + `<tr>${cells('Foreign target', art, 'https://example.test/us/Gem')}`
      + `<tr>${cells('No target', art, '')}</table>`;
    expect(parseGemIconPage(html, page, 'support')).toEqual([]);
  });
  it('preserves ambiguity rejection for genuine same-name mappings with conflicting artwork', () => {
    const html = row('Added Cold Damage Support', art) + row('Added Cold Damage Support', art.replace('AddedCold', 'Other'));
    const sources = parseGemIconPage(html, page, 'support');
    expect(sources).toHaveLength(2);
    expect(matchGemIcons([{ id: 'poe1_supportaddedcold', en: 'Added Cold Damage', cat: 'support' }], sources).size).toBe(0);
  });
  it('exports the verified ordinary PoE 1 skills without unrelated cross-table artwork', () => {
    const catalog = JSON.parse(fs.readFileSync('apps/web/public/data/gem-icons/poe1.json', 'utf8')) as IconCatalog;
    for (const [id, artName] of [['poe1_leapslam', 'LeapSlam'], ['poe1_convocation', 'ConvocationWhite'], ['poe1_portal', 'Portal']]) {
      const src = catalog.icons[id!]!;
      expect(src).toBeDefined();
      expect(catalog.assets[src]!.url).toBe(`https://cdn.poedb.tw/image/Art/2DItems/Gems/${artName}.webp`);
    }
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
  it('covers 100% of cuttable (tier > 0) PoE 2 1.0 gems and flagship 1.0 skills in the exported catalog', () => {
    const publicDir = path.resolve('apps/web/public');
    const catalog = JSON.parse(fs.readFileSync(path.join(publicDir, 'data/gem-icons/poe2.json'), 'utf8')) as IconCatalog;
    const { gems } = JSON.parse(fs.readFileSync(path.join(publicDir, 'data/poe2-gems.json'), 'utf8')) as { gems: Array<{ id: string; tier?: number }> };
    const missingCuttable = gems.filter((g) => (g.tier ?? 0) > 0 && !catalog.icons[g.id]).map((g) => g.id);
    expect(missingCuttable).toEqual([]);
    for (const id of [
      'poe2_earthrend', 'poe2_bladeplunge', 'poe2_cyclone', 'poe2_viperstrike',
      'poe2_concussivetrap', 'poe2_shieldthrow', 'poe2_purebrutalitysupport',
      'poe2_elementalpenetrationsupport', 'poe2_inexorablecriticalsupport',
    ]) {
      expect(catalog.icons[id]).toBeDefined();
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

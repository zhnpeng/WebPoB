import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerDataManifest, type DataManifest } from '@webpob/data';
import { GemIcon } from '../components/GemIcon';
import { resolveGemIcon, shouldShowGemIcon, type GemIconCatalog } from './gemIcons';

const src = '/data/gem-icons/art/111111111111111111111111.webp';
describe('optional game-specific gem icons', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    registerDataManifest(null);
  });
  it('uses canonical IDs and keeps identical gem names isolated by game', () => {
    const catalog: GemIconCatalog = { schemaVersion: 1, game: 'poe1', icons: { poe1_fireball: src } };
    expect(resolveGemIcon(catalog, 'poe1', 'poe1_fireball')).toBe(src);
    expect(resolveGemIcon(catalog, 'poe2', 'poe1_fireball')).toBeUndefined();
    expect(resolveGemIcon(catalog, 'poe1', 'Fireball')).toBeUndefined();
    expect(resolveGemIcon(catalog, 'poe1', 'poe1_vaalfireball')).toBeUndefined();
    expect(resolveGemIcon(catalog, 'poe1', 'toString')).toBeUndefined();
    expect(resolveGemIcon(null, 'poe1', 'poe1_fireball')).toBeUndefined();
    expect(resolveGemIcon({ ...catalog, icons: { poe1_fireball: 'https://example.test/guess.png' } }, 'poe1', 'poe1_fireball')).toBeUndefined();
  });
  it('suppresses a failed resource and allows a changed source to display', () => {
    expect(shouldShowGemIcon(undefined, null)).toBe(false);
    expect(shouldShowGemIcon(src, src)).toBe(false);
    expect(shouldShowGemIcon(src.replace('111', '222'), src)).toBe(true);
    expect(shouldShowGemIcon(src, null)).toBe(true);
  });
  it.each(['Fireball', '火球', '火球術'])('keeps an accessible, fixed-size localized fallback for %s', (name) => {
    const html = renderToStaticMarkup(createElement(GemIcon, { game: 'poe1', gemId: 'unknown', color: 'blue', name }));
    expect(html).toContain(`aria-label="${name}"`);
    expect(html).toContain('role="img"');
    expect(html).toContain('width:32px;height:32px');
    expect(html).toContain('data-icon-state="fallback"');
    expect(html).not.toContain('<img');
    const decorative = renderToStaticMarkup(createElement(GemIcon, { game: 'poe1', gemId: 'unknown', name, decorative: true, size: 24 }));
    expect(decorative).toContain('aria-hidden="true"');
    expect(decorative).not.toContain('aria-label');
  });
  it('fetches versioned catalog URLs from manifest, shares concurrent requests, and recovers from transient failures', async () => {
    vi.resetModules();
    const { registerDataManifest: registerFreshManifest } = await import('@webpob/data');
    registerFreshManifest({
      schemaVersion: 2,
      generatedAt: '2026-12-15T00:00:00Z',
      games: {},
      hashes: { 'gem-icons/poe2.json': 'abc1234567' },
    } as unknown as DataManifest);
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ ok: true, headers: new Headers({ 'content-type': 'application/json' }), json: async () => ({ schemaVersion: 1, game: 'poe2', icons: { poe2_fireball: src } }) });
    vi.stubGlobal('fetch', fetcher);
    const { loadGemIconCatalog } = await import('./gemIcons');
    const first = loadGemIconCatalog('poe2');
    expect(loadGemIconCatalog('poe2')).toBe(first);
    expect(await first).toBeNull();
    expect((await loadGemIconCatalog('poe2'))?.icons.poe2_fireball).toBe(src);
    await loadGemIconCatalog('poe2');
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher).toHaveBeenNthCalledWith(1, '/data/gem-icons/poe2.json?v=abc1234567');
    expect(fetcher).toHaveBeenNthCalledWith(2, '/data/gem-icons/poe2.json?v=abc1234567');
    registerFreshManifest(null);
  });
  it('still loads gem icon catalog when manifest.json is unavailable', async () => {
    vi.resetModules();
    const { registerDataManifest: registerFreshManifest } = await import('@webpob/data');
    registerFreshManifest(null);
    const fetcher = vi.fn(async (url: string) => {
      if (url.includes('manifest.json')) throw new Error('manifest unavailable');
      return { ok: true, headers: new Headers({ 'content-type': 'application/json' }), json: async () => ({ schemaVersion: 1, game: 'poe2', icons: { poe2_fireball: src } }) };
    });
    vi.stubGlobal('fetch', fetcher);
    const { loadGemIconCatalog } = await import('./gemIcons');
    expect((await loadGemIconCatalog('poe2'))?.icons.poe2_fireball).toBe(src);
    expect(fetcher).toHaveBeenCalledWith('/data/gem-icons/poe2.json');
  });
});

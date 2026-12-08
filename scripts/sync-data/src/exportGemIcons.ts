/**
 * Export GGG gem artwork published by PoEDB, with an auditable mapping to our
 * canonical IDs. Run: pnpm exec tsx scripts/sync-data/src/exportGemIcons.ts
 * Optional: --source-dir <HTML cache> --data-dir <data> --output <gem-icons>.
 * WEBPOB_GEM_ICON_SOURCES supplies a source cache; portable defaults use .cache.
 * Artwork remains copyright Grinding Gear Games, separate from the MIT code.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { zstdDecompressSync } from 'node:zlib';
import { parseLuaTable } from './luaParser';
import { extractBc1Icon } from './gemIconDds';
import { POE1_GEMS, POE2_GEMS } from '../../../packages/data/src/gems';

type Game = 'poe1' | 'poe2';
type Category = 'active' | 'support';
interface Gem { id: string; en: string; cat: Category; altIds?: string[] }
export interface SourceIcon { name: string; category: Category; url: string; page: string }
export interface IconCatalog {
  schemaVersion: 1;
  game: Game;
  attribution: string;
  sources: Array<{ url: string; sha256: string }>;
  icons: Record<string, string>;
  assets: Record<string, { sha256: string; url: string; pages: string[]; artPath?: string; slice?: number; skillId?: string }>;
  coverage: Record<Category, { mapped: number; total: number; unmapped: string[] }>;
  bundledCompatibility: Record<Category, { mapped: number; total: number; unmapped: string[] }>;
  compatibilityIds: Record<string, string>;
  failures: Array<{ url: string; reason: string }>;
}
export const sha256 = (bytes: string | Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const decode = (s: string) => s.replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ');

/** Only take explicit gem table links, never construct image URLs from names. */
export function parseGemIconPage(html: string, page: string, category: Category): SourceIcon[] {
  const allowedHost = new URL(page).hostname === 'poedb.tw' ? 'cdn.poedb.tw' : 'cdn.poe2db.tw';
  const result: SourceIcon[] = [];
  for (const row of html.split(/<tr\b/i).slice(1)) {
    const image = row.match(/<img\b[^>]*\bsrc="([^"]+)"/i);
    const name = row.match(/<a\b[^>]*class="gem_(?:red|green|blue|white)"[^>]*>([^<]+)<\/a>/i);
    if (!image || !name) continue;
    const url = new URL(decode(image[1]!));
    if (url.protocol !== 'https:' || url.hostname !== allowedHost || !/^\/image\/Art\/(?:2DItems\/Gems|2DArt\/SkillIcons)\/.+\.webp$/i.test(url.pathname)) continue;
    result.push({ name: decode(name[1]!).trim(), category, url: url.href, page });
  }
  return result;
}

/** Ambiguous same-name art fails closed. Game and category are selected first. */
export function matchGemIcons(gems: Gem[], sources: SourceIcon[]): Map<string, SourceIcon> {
  const matches = new Map<string, SourceIcon>();
  for (const gem of gems) {
    const name = (value: string) => gem.cat === 'support' ? value.replace(/ Support$/, '') : value;
    const candidates = sources.filter((s) => s.category === gem.cat && name(s.name) === name(gem.en));
    if (new Set(candidates.map((s) => s.url)).size === 1) matches.set(gem.id, candidates[0]!);
  }
  return matches;
}

export function isWebP(bytes: Uint8Array): boolean {
  return bytes.length > 20 && Buffer.from(bytes.subarray(0, 4)).toString() === 'RIFF'
    && Buffer.from(bytes.subarray(8, 12)).toString() === 'WEBP';
}

async function download(url: string): Promise<Buffer> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) { lastError = error; }
  }
  // Do not record host-specific network errors or local paths in public output.
  throw new Error(lastError instanceof Error && /^HTTP \d+$/.test(lastError.message) ? lastError.message : 'Download failed');
}

export async function exportGemIcons(options: { sourceDir: string; dataDir: string; output: string; upstreamPoe2?: string }): Promise<void> {
  await fs.mkdir(path.join(options.output, 'art'), { recursive: true });
  await fs.mkdir(options.sourceDir, { recursive: true });
  for (const game of ['poe1', 'poe2'] as const) {
    const host = game === 'poe1' ? 'poedb.tw' : 'poe2db.tw';
    const sources: SourceIcon[] = [];
    const catalog: IconCatalog = {
      schemaVersion: 1, game,
      attribution: 'Game artwork © Grinding Gear Games. Explicit gem/artwork mappings and image copies from PoEDB (poedb.tw / poe2db.tw), a community game-data mirror. Artwork is not licensed under this repository’s MIT license.',
      sources: [], icons: {}, assets: {},
      coverage: { active: { mapped: 0, total: 0, unmapped: [] }, support: { mapped: 0, total: 0, unmapped: [] } }, failures: [],
      bundledCompatibility: { active: { mapped: 0, total: 0, unmapped: [] }, support: { mapped: 0, total: 0, unmapped: [] } },
      compatibilityIds: {},
    };
    for (const [pageName, category] of [['Skill_Gems', 'active'], ['Support_Gems', 'support']] as const) {
      const url = `https://${host}/us/${pageName}`;
      const cache = path.join(options.sourceDir, `${game}-${pageName}.html`);
      let html: string;
      try { html = await fs.readFile(cache, 'utf8'); }
      catch { html = (await download(url)).toString('utf8'); await fs.writeFile(cache, html); }
      catalog.sources.push({ url, sha256: sha256(html) });
      sources.push(...parseGemIconPage(html, url, category));
    }
    const { gems: primaryGems } = JSON.parse(await fs.readFile(path.join(options.dataDir, `${game}-gems.json`), 'utf8')) as { gems: Gem[] };
    // The loader deliberately retains curated IDs for historical/sample builds.
    // Export those stable IDs too, rather than matching names in the browser.
    const bundled = (game === 'poe1' ? POE1_GEMS : POE2_GEMS)
      .filter((gem) => !primaryGems.some((primary) => primary.id === gem.id))
      .map((gem): Gem => ({ id: gem.id, en: gem.name.en, cat: gem.category, altIds: gem.altIds }));
    const gems = [...primaryGems, ...bundled];
    const primaryIds = new Set(primaryGems.map((gem) => gem.id));
    const coverageFor = (gem: Gem) => (primaryIds.has(gem.id) ? catalog.coverage : catalog.bundledCompatibility)[gem.cat];
    const mappings = matchGemIcons(gems, sources);
    const urls = [...new Set([...mappings.values()].map((s) => s.url))].sort();
    const downloaded = new Map<string, { src: string; hash: string }>();
    let next = 0;
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (next < urls.length) {
        const url = urls[next++]!;
        try {
          const cache = path.join(options.sourceDir, `${sha256(url)}.webp`);
          let bytes: Buffer;
          try { bytes = await fs.readFile(cache); } catch { bytes = await download(url); }
          if (!isWebP(bytes)) throw new Error('Invalid WebP image');
          if (bytes.length > 250_000) throw new Error('Image exceeds 250 KB limit');
          await fs.writeFile(cache, bytes);
          const hash = sha256(bytes);
          const name = `${hash.slice(0, 24)}.webp`;
          await fs.writeFile(path.join(options.output, 'art', name), bytes);
          downloaded.set(url, { src: `/data/gem-icons/art/${name}`, hash });
        } catch (error) {
          catalog.failures.push({ url, reason: error instanceof Error ? error.message : 'Export failed' });
        }
      }
    }));
    for (const gem of [...gems].sort((a, b) => a.id.localeCompare(b.id))) {
      const source = mappings.get(gem.id);
      const asset = source && downloaded.get(source.url);
      const coverage = coverageFor(gem);
      coverage.total++;
      if (!source || !asset) { coverage.unmapped.push(gem.id); continue; }
      catalog.icons[gem.id] = asset.src;
      const entry = catalog.assets[asset.src] ?? { sha256: asset.hash, url: source.url, pages: [] };
      if (!entry.pages.includes(source.page)) entry.pages.push(source.page);
      catalog.assets[asset.src] = entry;
      coverage.mapped++;
    }
    if (game === 'poe2' && options.upstreamPoe2) {
      const skillsDir = path.join(options.upstreamPoe2, 'src/Data/Skills');
      // A missing optional checkout is valid; a malformed existing export fails.
      const available = await fs.stat(skillsDir).then(() => true).catch(() => false);
      if (available) {
        const revision = execFileSync('git', ['-C', options.upstreamPoe2, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
        if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error('Invalid upstream revision');
        const base = `https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/${revision}/src/Data/Skills/`;
        const assetFile = 'SkillAssets.lua';
        const assetText = await fs.readFile(path.join(skillsDir, assetFile), 'utf8');
        const atlasName = 'gem-icons_64_64_BC1.dds.zst';
        const coords = (parseLuaTable(assetText) as { ddsCoords: Record<string, Record<string, number>> }).ddsCoords[atlasName]!;
        const compressed = await fs.readFile(path.join(skillsDir, atlasName));
        const dds = Buffer.from(zstdDecompressSync(compressed));
        catalog.sources.push({ url: base + assetFile, sha256: sha256(assetText) }, { url: base + atlasName, sha256: sha256(compressed) });
        const skillIcons = new Map<string, { artPath: string; file: string }>();
        for (const file of (await fs.readdir(skillsDir)).filter((name) => name.endsWith('.lua') && name !== assetFile).sort()) {
          const text = await fs.readFile(path.join(skillsDir, file), 'utf8');
          catalog.sources.push({ url: base + file, sha256: sha256(text) });
          const blocks = text.split(/skills\["([^"]+)"\]\s*=\s*\{/);
          for (let i = 1; i < blocks.length; i += 2) {
            const icon = blocks[i + 1]?.match(/\bicon\s*=\s*"([^"]+)"/);
            if (icon && coords[icon[1]!]) skillIcons.set(blocks[i]!, { artPath: icon[1]!, file });
          }
        }
        for (const gem of gems) {
          if (catalog.icons[gem.id]) continue;
          const candidates = (gem.altIds ?? []).flatMap((id) => {
            const icon = skillIcons.get(id);
            return icon ? [{ id, ...icon }] : [];
          });
          if (new Set(candidates.map((entry) => entry.artPath)).size !== 1) continue;
          const candidate = candidates[0]!;
          const slice = coords[candidate.artPath]!;
          const png = extractBc1Icon(dds, slice);
          const hash = sha256(png), name = `${hash.slice(0, 24)}.png`;
          const src = `/data/gem-icons/art/${name}`;
          await fs.writeFile(path.join(options.output, 'art', name), png);
          catalog.icons[gem.id] = src;
          catalog.assets[src] = { sha256: hash, url: base + atlasName, pages: [base + assetFile, base + candidate.file], artPath: candidate.artPath, slice, skillId: candidate.id };
          const coverage = coverageFor(gem);
          coverage.mapped++;
          coverage.unmapped = coverage.unmapped.filter((id) => id !== gem.id);
        }
      }
    }
    for (const gem of bundled) {
      const normalize = (name: string) => gem.cat === 'support' ? name.replace(/ Support$/, '') : name;
      const candidates = primaryGems.filter((primary) => primary.cat === gem.cat && normalize(primary.en) === normalize(gem.en) && catalog.icons[primary.id]);
      if (new Set(candidates.map((primary) => catalog.icons[primary.id])).size !== 1) continue;
      const primaryId = candidates[0]!.id;
      catalog.compatibilityIds[gem.id] = primaryId;
      if (catalog.icons[gem.id]) continue;
      catalog.icons[gem.id] = catalog.icons[primaryId]!;
      const coverage = coverageFor(gem);
      coverage.mapped++;
      coverage.unmapped = coverage.unmapped.filter((id) => id !== gem.id);
    }
    catalog.failures.sort((a, b) => a.url.localeCompare(b.url));
    await fs.writeFile(path.join(options.output, `${game}.json`), JSON.stringify(catalog, null, 2) + '\n');
    console.log(game, JSON.stringify(catalog.coverage), `download failures: ${catalog.failures.length}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
  const arg = (name: string, fallback: string) => {
    const index = process.argv.indexOf(`--${name}`);
    return index >= 0 ? path.resolve(process.argv[index + 1]!) : fallback;
  };
  void exportGemIcons({
    sourceDir: arg('source-dir', process.env.WEBPOB_GEM_ICON_SOURCES || path.join(root, '.cache/gem-icon-sources')),
    dataDir: arg('data-dir', path.join(root, 'apps/web/public/data')),
    output: arg('output', path.join(root, 'apps/web/public/data/gem-icons')),
    upstreamPoe2: arg('upstream-poe2', process.env.WEBPOB_UPSTREAM_POE2 || path.join(root, '.cache/upstream-pob2')),
  }).catch((error) => { console.error(error); process.exitCode = 1; });
}

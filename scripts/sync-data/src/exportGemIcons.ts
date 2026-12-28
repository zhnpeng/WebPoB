/**
 * Export GGG gem artwork published by PoEDB, with an auditable mapping to our
 * canonical IDs. Run: pnpm exec tsx scripts/sync-data/src/exportGemIcons.ts
 * Optional: --source-dir <HTML cache> --data-dir <data> --output <gem-icons>.
 * WEBPOB_GEM_ICON_SOURCES supplies a source cache; portable defaults use .cache.
 * Artwork remains copyright Grinding Gear Games, separate from the Apache-2.0 code.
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
import { POE2_ITEM_TRIGGERED_SKILLS } from '../../../packages/data/src/poe2/poe2ItemTriggeredSkills';

type Game = 'poe1' | 'poe2';
type Category = 'active' | 'support';
interface Gem { id: string; en: string; cat: Category; altIds?: string[]; geid?: string }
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

function attribute(tag: string, name: string): string | undefined {
  const match = tag.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'<>]+))`, 'i'));
  const value = match?.[1] ?? match?.[2] ?? match?.[3];
  return value === undefined ? undefined : decode(value).trim();
}

const normalizeMatchName = (value: string, category: Category): string =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(category === 'support' ? / Support$/ : /$^/, '')
    .trim();

const ALLOWED_ART_PATH_RE = /^\/image\/Art\/(?:2DItems\/Gems|2DArt\/SkillIcons|2DArt\/BuffIcons)\/.+\.webp$/i;
const ALLOWED_DDS_PATH_RE = /^Art\/(?:2DItems\/Gems|2DArt\/SkillIcons|2DArt\/BuffIcons)\//i;
const POE2_ATLAS_URL_RE = /^https:\/\/github\.com\/PathOfBuildingCommunity\/PathOfBuilding-PoE2\/blob\/[a-f0-9]{40}\/src\/Data\/Skills\/gem-icons_64_64_BC1\.dds\.zst$/;

/** Generated tables omit </tr>; a new row or table end still closes the row. */
function* gemTableRows(html: string): Generator<string> {
  const source = html.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  const tables: Array<{ rowStart?: number }> = [];
  for (const match of source.matchAll(/<(\/?)(table|tr)\b[^>]*>/gi)) {
    const closing = match[1] === '/', table = match[2]!.toLowerCase() === 'table';
    const current = tables.at(-1);
    if (table && !closing) {
      // A nested table cannot supply anchors for its surrounding row.
      if (current) current.rowStart = undefined;
      tables.push({});
    } else if (current) {
      if (current.rowStart !== undefined) {
        yield source.slice(current.rowStart, match.index);
        current.rowStart = undefined;
      }
      if (table) tables.pop();
      else if (!closing) current.rowStart = match.index! + match[0].length;
    }
  }
}

/** PoE2DB renders newer 1.0 support/skill entries in self-contained Bootstrap flex cards. */
function* gemFlexCards(html: string): Generator<string> {
  const source = html.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  let cardStart: number | undefined;
  let cardDepth = 0;
  for (const match of source.matchAll(/<(\/?)div\b([^>]*)>/gi)) {
    const closing = match[1] === '/';
    if (cardStart === undefined) {
      if (closing) continue;
      const cls = attribute(match[2]!, 'class') ?? '';
      const tokens = new Set(cls.split(/\s+/));
      if (tokens.has('d-flex') && tokens.has('border-top')) {
        cardStart = match.index! + match[0].length;
        cardDepth = 1;
      }
    } else {
      cardDepth += closing ? -1 : 1;
      if (cardDepth === 0) {
        yield source.slice(cardStart, match.index);
        cardStart = undefined;
      }
    }
  }
}

/** Only take explicit gem table/card links, never construct image URLs from names. */
export function parseGemIconPage(html: string, page: string, category: Category): SourceIcon[] {
  const pageUrl = new URL(page);
  const allowedHost = pageUrl.hostname === 'poedb.tw' ? 'cdn.poedb.tw'
    : pageUrl.hostname === 'poe2db.tw' ? 'cdn.poe2db.tw' : undefined;
  if (!allowedHost || pageUrl.protocol !== 'https:' || pageUrl.username || pageUrl.password || pageUrl.port) return [];
  const target = (href: string | undefined): string | undefined => {
    if (!href) return undefined;
    try {
      const url = new URL(href, pageUrl);
      if (url.origin !== pageUrl.origin || url.username || url.password) return undefined;
      url.hash = '';
      return url.href;
    } catch { return undefined; }
  };
  const result: SourceIcon[] = [];
  const seen = new Set<string>();
  const tableNames = new Set<string>();
  const extractFromContainer = (container: string, fromCard: boolean): void => {
    const images: Array<{ target: string; url: string }> = [];
    const names: Array<{ target: string; name: string }> = [];
    for (const anchor of container.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
      if (!attribute(anchor[1]!, 'class')?.split(/\s+/).some((name) => /^(?:gem_(?:red|green|blue|white)|gemitem)$/i.test(name))) continue;
      const href = target(attribute(anchor[1]!, 'href'));
      if (!href) continue;
      const content = anchor[2]!;
      if (content.trim() && !/[<>]/.test(content)) names.push({ target: href, name: decode(content).trim() });
      for (const image of content.matchAll(/<img\b([^>]*)>/gi)) {
        const src = attribute(image[1]!, 'src');
        if (!src) continue;
        try {
          const url = new URL(src, pageUrl);
          if (url.protocol !== 'https:' || url.hostname !== allowedHost || url.username || url.password || url.port
            || !ALLOWED_ART_PATH_RE.test(url.pathname)) continue;
          images.push({ target: href, url: url.href });
        } catch { /* Malformed links never become export candidates. */ }
      }
    }
    for (const image of images) for (const name of names) {
      if (image.target === name.target) {
        const normalized = normalizeMatchName(name.name, category);
        // Primary gem tables hold item icons; Bootstrap flex cards are used as a fallback
        // for newer PoE 2 entries that are not listed in the main table yet.
        if (fromCard && tableNames.has(normalized)) continue;
        if (!fromCard) tableNames.add(normalized);
        const dedupKey = `${name.name}\0${image.url}`;
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);
        result.push({ name: name.name, category, url: image.url, page });
      }
    }
  };
  for (const row of gemTableRows(html)) extractFromContainer(row, false);
  for (const card of gemFlexCards(html)) extractFromContainer(card, true);
  return result;
}

/** Ambiguous same-name art fails closed. Game and category are selected first. */
export function matchGemIcons(gems: Gem[], sources: SourceIcon[]): Map<string, SourceIcon> {
  const matches = new Map<string, SourceIcon>();
  for (const gem of gems) {
    const gemName = normalizeMatchName(gem.en, gem.cat);
    const candidates = sources.filter((s) => s.category === gem.cat && normalizeMatchName(s.name, gem.cat) === gemName);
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

export async function exportGemIcons(options: { sourceDir: string; dataDir: string; output: string; upstreamPoe2?: string; upstreamPoe2Rev?: string; datDir?: string; refreshHtml?: boolean; games?: readonly Game[] }): Promise<void> {
  await fs.mkdir(path.join(options.output, 'art'), { recursive: true });
  await fs.mkdir(options.sourceDir, { recursive: true });
  for (const game of (options.games ?? (['poe1', 'poe2'] as const))) {
    const previous = await fs.readFile(path.join(options.dataDir, `gem-icons/${game}.json`), 'utf8')
      .then((text) => JSON.parse(text) as IconCatalog).catch(() => null);
    const host = game === 'poe1' ? 'poedb.tw' : 'poe2db.tw';
    const sources: SourceIcon[] = [];
    const catalog: IconCatalog = {
      schemaVersion: 1, game,
      attribution: 'Game artwork © Grinding Gear Games. Explicit gem/artwork mappings and image copies from PoEDB (poedb.tw / poe2db.tw), a community game-data mirror. Artwork is not licensed under this repository’s Apache-2.0 license.',
      sources: [], icons: {}, assets: {},
      coverage: { active: { mapped: 0, total: 0, unmapped: [] }, support: { mapped: 0, total: 0, unmapped: [] } }, failures: [],
      bundledCompatibility: { active: { mapped: 0, total: 0, unmapped: [] }, support: { mapped: 0, total: 0, unmapped: [] } },
      compatibilityIds: {},
    };
    const pages: ReadonlyArray<readonly [string, Category]> = game === 'poe2'
      ? [['Skill_Gems', 'active'], ['Spirit_Gems', 'active'], ['Support_Gems', 'support']]
      : [['Skill_Gems', 'active'], ['Support_Gems', 'support']];
    for (const [pageName, category] of pages) {
      const url = `https://${host}/us/${pageName}`;
      const cache = path.join(options.sourceDir, `${game}-${pageName}.html`);
      let html: string;
      if (options.refreshHtml) {
        html = (await download(url)).toString('utf8');
        await fs.writeFile(cache, html);
      } else {
        try { html = await fs.readFile(cache, 'utf8'); }
        catch { html = (await download(url)).toString('utf8'); await fs.writeFile(cache, html); }
      }
      catalog.sources.push({ url, sha256: sha256(html) });
      sources.push(...parseGemIconPage(html, url, category));
    }
    const { gems: primaryGems } = JSON.parse(await fs.readFile(path.join(options.dataDir, `${game}-gems.json`), 'utf8')) as { gems: Gem[] };
    // The loader deliberately retains curated IDs for historical/sample builds.
    // Export those stable IDs too, rather than matching names in the browser.
    const bundled = (game === 'poe1' ? POE1_GEMS : POE2_GEMS)
      .filter((gem) => !primaryGems.some((primary) => primary.id === gem.id))
      .map((gem): Gem => ({ id: gem.id, en: gem.name.en, cat: gem.category, altIds: gem.altIds }));
    const itemTriggered = game === 'poe2'
      ? POE2_ITEM_TRIGGERED_SKILLS.map((gem): Gem => ({
        id: gem.id, en: gem.name.en, cat: gem.category, altIds: gem.altIds, geid: gem.grantedEffectId,
      }))
      : [];
    const gems = [...primaryGems, ...bundled, ...itemTriggered];
    const primaryIds = new Set(primaryGems.map((gem) => gem.id));
    const coverageFor = (gem: Gem) => (primaryIds.has(gem.id) ? catalog.coverage : catalog.bundledCompatibility)[gem.cat];
    const mappings = matchGemIcons([...primaryGems, ...bundled], sources);
    // Keep already-published atlas artwork instead of downloading equivalent
    // mirror images. It is regenerated and verified below from the upstream PoB
    // revision, not copied from the previous output or resolved by runtime name.
    if (game === 'poe2' && options.upstreamPoe2) {
      const available = await fs.stat(path.join(options.upstreamPoe2, '.git')).then(() => true).catch(() => false);
      if (available && previous?.schemaVersion === 1 && previous.game === game) {
        const atlasIds = new Set(gems.filter((gem) => {
          const asset = previous.assets[previous.icons[gem.id]!];
          return Boolean(asset?.url && POE2_ATLAS_URL_RE.test(asset.url) && asset.artPath && Number.isInteger(asset.slice));
        }).map((gem) => gem.id));
        for (const [id, canonical] of Object.entries(previous.compatibilityIds)) if (atlasIds.has(canonical)) atlasIds.add(id);
        for (const id of atlasIds) mappings.delete(id);
      }
    }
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
      const useGitRev = Boolean(options.upstreamPoe2Rev);
      // A missing optional checkout is valid; a malformed existing export fails.
      const available = await fs.stat(useGitRev ? path.join(options.upstreamPoe2, '.git') : skillsDir).then(() => true).catch(() => false);
      if (available) {
        const revision = execFileSync('git', ['-C', options.upstreamPoe2, 'rev-parse', options.upstreamPoe2Rev ?? 'HEAD'], { encoding: 'utf8' }).trim();
        if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error('Invalid upstream revision');
        const readSkillText = async (file: string): Promise<string> => useGitRev
          ? execFileSync('git', ['-C', options.upstreamPoe2!, 'show', `${revision}:src/Data/Skills/${file}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
          : await fs.readFile(path.join(skillsDir, file), 'utf8');
        const readSkillBytes = async (file: string): Promise<Buffer> => useGitRev
          ? execFileSync('git', ['-C', options.upstreamPoe2!, 'show', `${revision}:src/Data/Skills/${file}`], { maxBuffer: 64 * 1024 * 1024 })
          : await fs.readFile(path.join(skillsDir, file));
        const listSkillFiles = async (): Promise<string[]> => useGitRev
          ? execFileSync('git', ['-C', options.upstreamPoe2!, 'ls-tree', '--name-only', `${revision}:src/Data/Skills`], { encoding: 'utf8' }).trim().split('\n')
          : await fs.readdir(skillsDir);
        const base = `https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/${revision}/src/Data/Skills/`;
        const assetFile = 'SkillAssets.lua';
        const assetText = await readSkillText(assetFile);
        const atlasName = 'gem-icons_64_64_BC1.dds.zst';
        const coords = (parseLuaTable(assetText) as { ddsCoords: Record<string, Record<string, number>> }).ddsCoords[atlasName]!;
        const compressed = await readSkillBytes(atlasName);
        const dds = Buffer.from(zstdDecompressSync(compressed));
        catalog.sources.push({ url: base + assetFile, sha256: sha256(assetText) }, { url: base + atlasName, sha256: sha256(compressed) });
        const skillIcons = new Map<string, { artPath: string; file: string; slice?: number }>();
        for (const file of (await listSkillFiles()).filter((name) => name.endsWith('.lua') && name !== assetFile).sort()) {
          const text = await readSkillText(file);
          catalog.sources.push({ url: base + file, sha256: sha256(text) });
          const blocks = text.split(/skills\["([^"]+)"\]\s*=\s*\{/);
          for (let i = 1; i < blocks.length; i += 2) {
            const icon = blocks[i + 1]?.match(/\bicon\s*=\s*"([^"]+)"/);
            if (!icon) continue;
            const artPath = icon[1]!;
            const slice = coords[artPath];
            if (slice !== undefined || ALLOWED_DDS_PATH_RE.test(artPath)) {
              skillIcons.set(blocks[i]!, { artPath, file, slice });
            }
          }
        }
        const mirrorFallbackTargets: Array<{ gem: Gem; candidate: { id: string; artPath: string; file: string }; url: string }> = [];
        for (const gem of gems) {
          if (catalog.icons[gem.id]) continue;
          const candidates = [gem.geid, gem.id, ...(gem.altIds ?? [])].flatMap((id) => {
            if (!id) return [];
            const icon = skillIcons.get(id);
            return icon ? [{ id, ...icon }] : [];
          });
          const candidate = candidates.find(({ id }) => id === gem.geid || id === gem.id) ??
            (new Set(candidates.map((entry) => entry.artPath)).size === 1 ? candidates[0] : undefined);
          if (!candidate) continue;
          if (candidate.slice !== undefined) {
            const slice = candidate.slice;
            const png = extractBc1Icon(dds, slice);
            const hash = sha256(png), name = `${hash.slice(0, 24)}.png`;
            const src = `/data/gem-icons/art/${name}`;
            await fs.writeFile(path.join(options.output, 'art', name), png);
            catalog.icons[gem.id] = src;
            catalog.assets[src] ??= { sha256: hash, url: base + atlasName, pages: [base + assetFile, base + candidate.file], artPath: candidate.artPath, slice, skillId: candidate.id };
            const coverage = coverageFor(gem);
            coverage.mapped++;
            coverage.unmapped = coverage.unmapped.filter((id) => id !== gem.id);
          } else {
            const clean = candidate.artPath.replace(/^\/+/, '').replace(/\.dds$/i, '');
            mirrorFallbackTargets.push({ gem, candidate, url: `https://cdn.poe2db.tw/image/${clean}.webp` });
          }
        }
        const mirrorUrls = [...new Set(mirrorFallbackTargets.map((t) => t.url))].sort();
        const mirrorDownloaded = new Map<string, { src: string; hash: string }>();
        let mirrorNext = 0;
        await Promise.all(Array.from({ length: 6 }, async () => {
          while (mirrorNext < mirrorUrls.length) {
            const url = mirrorUrls[mirrorNext++]!;
            try {
              const cache = path.join(options.sourceDir, `${sha256(url)}.webp`);
              let bytes: Buffer;
              try { bytes = await fs.readFile(cache); } catch { bytes = await download(url); }
              if (!isWebP(bytes) || bytes.length > 250_000) continue;
              await fs.writeFile(cache, bytes);
              const hash = sha256(bytes);
              const name = `${hash.slice(0, 24)}.webp`;
              await fs.writeFile(path.join(options.output, 'art', name), bytes);
              mirrorDownloaded.set(url, { src: `/data/gem-icons/art/${name}`, hash });
            } catch { /* Missing mirror texture stays unmapped without failing catalog invariants. */ }
          }
        }));
        for (const { gem, candidate, url } of mirrorFallbackTargets) {
          const asset = mirrorDownloaded.get(url);
          if (!asset) continue;
          catalog.icons[gem.id] = asset.src;
          const entry = catalog.assets[asset.src] ?? { sha256: asset.hash, url, pages: [], artPath: candidate.artPath, skillId: candidate.id };
          const pageRef = base + candidate.file;
          if (!entry.pages.includes(pageRef)) entry.pages.push(pageRef);
          catalog.assets[asset.src] = entry;
          const coverage = coverageFor(gem);
          coverage.mapped++;
          coverage.unmapped = coverage.unmapped.filter((id) => id !== gem.id);
        }
      }
    }
    if (game === 'poe2' && options.datDir) {
      const readRows = async <T>(file: string): Promise<T[]> => {
        const raw = await fs.readFile(path.join(options.datDir!, file), 'utf8').then((t) => JSON.parse(t)).catch(() => null);
        return Array.isArray(raw) ? raw : (raw?.rows ?? []);
      };
      const [activeSkills, baseItems, ivi] = await Promise.all([
        readRows<{ Id?: string; DisplayedName?: string; Icon_DDSFile?: string }>('ActiveSkills.json'),
        readRows<{ Id?: string; Name?: string; ItemVisualIdentity?: number | null }>('BaseItemTypes.json'),
        readRows<{ DDSFile?: string; dds?: string }>('ItemVisualIdentity.json'),
      ]);
      const ddsByIvi = ivi.map((r) => r.DDSFile ?? r.dds ?? '');
      const iconById = new Map<string, string>();
      const iconByName = new Map<string, string>();
      const acceptDds = (dds: string | undefined): string | null => {
        if (!dds || /BlankGem\.dds$/i.test(dds) || !ALLOWED_DDS_PATH_RE.test(dds)) return null;
        return dds.trim();
      };
      for (const a of activeSkills) {
        const dds = acceptDds(a.Icon_DDSFile);
        if (!dds) continue;
        if (a.Id) iconById.set(a.Id.toLowerCase(), dds);
        if (a.DisplayedName) iconByName.set(a.DisplayedName.toLowerCase(), dds);
      }
      for (const b of baseItems) {
        if (!b.Id || !/\/Gems?\//i.test(b.Id) || b.ItemVisualIdentity == null) continue;
        const dds = acceptDds(ddsByIvi[b.ItemVisualIdentity]);
        if (!dds) continue;
        iconById.set(b.Id.toLowerCase(), dds);
        if (b.Name) iconByName.set(b.Name.toLowerCase(), dds);
      }
      const datTargets: Array<{ gem: Gem; dds: string; url: string }> = [];
      for (const gem of gems) {
        if (catalog.icons[gem.id]) continue;
        let dds: string | undefined;
        for (const aid of (gem.altIds ?? [])) {
          const hit = iconById.get(aid.toLowerCase());
          if (hit) { dds = hit; break; }
        }
        if (!dds) dds = iconByName.get(gem.en.toLowerCase());
        if (!dds) continue;
        const clean = dds.replace(/^\/+/, '').replace(/\.dds$/i, '');
        datTargets.push({ gem, dds, url: `https://cdn.poe2db.tw/image/${clean}.webp` });
      }
      const datUrls = [...new Set(datTargets.map((t) => t.url))].sort();
      const datDownloaded = new Map<string, { src: string; hash: string }>();
      let datNext = 0;
      await Promise.all(Array.from({ length: 6 }, async () => {
        while (datNext < datUrls.length) {
          const url = datUrls[datNext++]!;
          try {
            const cache = path.join(options.sourceDir, `${sha256(url)}.webp`);
            let bytes: Buffer;
            try { bytes = await fs.readFile(cache); } catch { bytes = await download(url); }
            if (!isWebP(bytes) || bytes.length > 250_000) continue;
            await fs.writeFile(cache, bytes);
            const hash = sha256(bytes);
            const name = `${hash.slice(0, 24)}.webp`;
            await fs.writeFile(path.join(options.output, 'art', name), bytes);
            datDownloaded.set(url, { src: `/data/gem-icons/art/${name}`, hash });
          } catch { /* Missing mirror texture stays unmapped without failing catalog invariants. */ }
        }
      }));
      for (const { gem, dds, url } of datTargets) {
        const asset = datDownloaded.get(url);
        if (!asset) continue;
        catalog.icons[gem.id] = asset.src;
        const pageUrl = gem.cat === 'support' ? 'https://poe2db.tw/us/Support_Gems' : 'https://poe2db.tw/us/Skill_Gems';
        const entry = catalog.assets[asset.src] ?? { sha256: asset.hash, url, pages: [], artPath: dds };
        if (!entry.pages.includes(pageUrl)) entry.pages.push(pageUrl);
        catalog.assets[asset.src] = entry;
        const coverage = coverageFor(gem);
        coverage.mapped++;
        coverage.unmapped = coverage.unmapped.filter((id) => id !== gem.id);
      }
    }
    // Preserve verified historical icons from the previous catalog if live mirror dropped renamed/retired entries.
    if (previous?.schemaVersion === 1 && previous.game === game) {
      for (const gem of gems) {
        if (catalog.icons[gem.id]) continue;
        const prevSrc = previous.icons[gem.id];
        const prevAsset = prevSrc ? previous.assets[prevSrc] : undefined;
        if (!prevSrc || !prevAsset) continue;
        const localFile = path.join(options.output, 'art', path.basename(prevSrc));
        const bytes = await fs.readFile(localFile).catch(() => null);
        if (!bytes || sha256(bytes) !== prevAsset.sha256) continue;
        catalog.icons[gem.id] = prevSrc;
        if (!catalog.assets[prevSrc]) catalog.assets[prevSrc] = prevAsset;
        const coverage = coverageFor(gem);
        coverage.mapped++;
        coverage.unmapped = coverage.unmapped.filter((id) => id !== gem.id);
      }
    }
    for (const gem of bundled) {
      const normalize = (name: string) => gem.cat === 'support' ? name.replace(/ Support$/, '') : name;
      const candidates = primaryGems.filter((primary) => primary.cat === gem.cat && normalize(primary.en) === normalize(gem.en) && catalog.icons[primary.id]);
      if (new Set(candidates.map((primary) => catalog.icons[primary.id])).size !== 1) continue;
      const primaryId = candidates[0]!.id;
      catalog.compatibilityIds[gem.id] = primaryId;
      const wasMapped = Boolean(catalog.icons[gem.id]);
      catalog.icons[gem.id] = catalog.icons[primaryId]!;
      if (!wasMapped) {
        const coverage = coverageFor(gem);
        coverage.mapped++;
        coverage.unmapped = coverage.unmapped.filter((id) => id !== gem.id);
      }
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
  const gameIdx = process.argv.indexOf('--game');
  const gameVal = gameIdx >= 0 ? process.argv[gameIdx + 1] : undefined;
  const games: readonly Game[] = gameVal === 'poe1' || gameVal === 'poe2' ? [gameVal] : ['poe1', 'poe2'];
  const datIdx = process.argv.indexOf('--dat-dir');
  const datDir = datIdx >= 0 ? path.resolve(process.argv[datIdx + 1]!) : undefined;
  const revIdx = process.argv.indexOf('--upstream-poe2-rev');
  const upstreamPoe2Rev = revIdx >= 0 ? process.argv[revIdx + 1] : undefined;
  const refreshHtml = process.argv.includes('--refresh-html');
  void exportGemIcons({
    sourceDir: arg('source-dir', process.env.WEBPOB_GEM_ICON_SOURCES || path.join(root, '.cache/gem-icon-sources')),
    dataDir: arg('data-dir', path.join(root, 'apps/web/public/data')),
    output: arg('output', path.join(root, 'apps/web/public/data/gem-icons')),
    upstreamPoe2: arg('upstream-poe2', process.env.WEBPOB_UPSTREAM_POE2 || path.join(root, '.cache/upstream-pob2')),
    upstreamPoe2Rev,
    datDir,
    refreshHtml,
    games,
  }).catch((error) => { console.error(error); process.exitCode = 1; });
}

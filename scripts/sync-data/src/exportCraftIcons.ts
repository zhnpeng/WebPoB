#!/usr/bin/env node
/**
 * Builds the self-hosted PoE 2 1.0 crafting material icon sprite sheet
 * (`apps/web/public/data/craft-icons/poe2.webp` + `poe2.json`).
 *
 * Maps every currency, essence, omen, abyssal bone, catalyst (ordinary + refined jewel),
 * resistance flux, Verisium Alloy, and Conqueror mark in `poe2-craft-meta.json` + `poe2-item-mods.json`
 * to its official PoE 2 1.0 `ItemVisualIdentity.DDSFile` artwork, packs all unique icons
 * at 64x64 into a single WebP sprite sheet, and emits deterministic coordinates.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../..');

export type CraftIconTuple = [x: number, y: number, w: number, h: number];

export interface CraftIconCatalog {
  schemaVersion: 1;
  game: 'poe2';
  iconSize: number;
  sheet: {
    url: string;
    w: number;
    h: number;
    sha256: string;
  };
  icons: Record<string, CraftIconTuple>;
}

interface BaseItemTypeRow {
  Id: string;
  Name: string;
  ItemVisualIdentity?: number | null;
}

interface ItemVisualIdentityRow {
  DDSFile?: string;
  dds?: string;
}

function isValidImageBuffer(buf: Uint8Array): boolean {
  if (buf.byteLength < 16) return false;
  // WebP
  if (
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
    buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
  ) return true;
  // PNG
  if (
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) return true;
  return false;
}

function findChromeBinary(): string {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].filter(Boolean) as string[];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error('Could not find Chrome/Chromium binary. Set CHROME_PATH.');
}

function parseArgs(argv: string[]) {
  let cdnDir = process.env.WEBPOB_POE2_CDN_DIR ?? '';
  let dataDir = path.resolve(ROOT, 'apps/web/public/data');
  let iconSize = 64;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--cdn-dir' && argv[i + 1]) cdnDir = path.resolve(argv[++i]!);
    else if (a === '--data-dir' && argv[i + 1]) dataDir = path.resolve(argv[++i]!);
    else if (a === '--icon-size' && argv[i + 1]) iconSize = Number(argv[++i]);
  }
  if (!cdnDir) {
    throw new Error('Required: --cdn-dir <decoded BaseItemTypes.json & ItemVisualIdentity.json dir> or WEBPOB_POE2_CDN_DIR');
  }
  return { cdnDir, dataDir, iconSize };
}

async function downloadIcon(ddsPath: string, cacheDir: string): Promise<string> {
  const clean = ddsPath.replace(/^\/+/, '').replace(/\.dds$/i, '');
  const hash = createHash('sha1').update(clean.toLowerCase()).digest('hex');
  const cached = path.join(cacheDir, `${hash}.webp`);
  if (fs.existsSync(cached) && isValidImageBuffer(fs.readFileSync(cached))) {
    return cached;
  }
  const url = `https://cdn.poe2db.tw/image/${clean}.webp`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (!isValidImageBuffer(bytes)) throw new Error(`Invalid image payload from ${url}`);
  fs.writeFileSync(cached, bytes);
  return cached;
}

async function packSpriteSheet(
  filesByKey: Map<string, string>,
  iconSize: number,
): Promise<{ width: number; height: number; webp: Buffer; placements: Record<string, CraftIconTuple> }> {
  const keys = [...filesByKey.keys()].sort();
  const cols = Math.ceil(Math.sqrt(keys.length));
  const rows = Math.ceil(keys.length / cols);
  const padding = 2;
  const cell = iconSize + padding;
  const sheetW = cols * cell + padding;
  const sheetH = rows * cell + padding;

  const packerHtml = `<!doctype html><meta charset="utf-8"><script>
(async () => {
  try {
    const meta = await (await fetch('/meta.json')).json();
    const canvas = new OffscreenCanvas(meta.sheetW, meta.sheetH);
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const placements = {};
    for (let i = 0; i < meta.keys.length; i++) {
      const key = meta.keys[i];
      const res = await fetch('/img/' + i);
      const blob = await res.blob();
      const bmp = await createImageBitmap(blob);
      const col = i % meta.cols;
      const row = Math.floor(i / meta.cols);
      const x = meta.padding + col * meta.cell;
      const y = meta.padding + row * meta.cell;
      // Preserve aspect ratio centered inside iconSize x iconSize
      const scale = Math.min(meta.iconSize / Math.max(1, bmp.width), meta.iconSize / Math.max(1, bmp.height));
      const dw = Math.max(1, Math.round(bmp.width * scale));
      const dh = Math.max(1, Math.round(bmp.height * scale));
      const dx = x + Math.floor((meta.iconSize - dw) / 2);
      const dy = y + Math.floor((meta.iconSize - dh) / 2);
      ctx.drawImage(bmp, dx, dy, dw, dh);
      bmp.close();
      placements[key] = [x, y, meta.iconSize, meta.iconSize];
    }
    const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.9 });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    await fetch('/result', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ok: true, width: meta.sheetW, height: meta.sheetH, webpBase64: btoa(bin), placements }),
    });
  } catch (err) {
    await fetch('/result', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ok: false, error: String(err && err.stack || err) }),
    });
  }
})();
</script>`;

  let resolveDone!: (value: { width: number; height: number; webp: Buffer; placements: Record<string, CraftIconTuple> }) => void;
  let rejectDone!: (err: unknown) => void;
  const done = new Promise<{ width: number; height: number; webp: Buffer; placements: Record<string, CraftIconTuple> }>((res, rej) => {
    resolveDone = res;
    rejectDone = rej;
  });

  const server = http.createServer((req, res) => {
    const url = req.url ?? '/';
    if (req.method === 'GET' && url === '/packer.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(packerHtml);
      return;
    }
    if (req.method === 'GET' && url === '/meta.json') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ keys, cols, rows, padding, cell, iconSize, sheetW, sheetH }));
      return;
    }
    if (req.method === 'GET' && url.startsWith('/img/')) {
      const idx = Number(url.slice(5));
      const fp = filesByKey.get(keys[idx]!);
      if (!fp || !fs.existsSync(fp)) {
        res.writeHead(404);
        res.end();
        return;
      }
      const buf = fs.readFileSync(fp);
      res.writeHead(200, { 'content-type': buf[0] === 0x89 ? 'image/png' : 'image/webp' });
      res.end(buf);
      return;
    }
    if (req.method === 'POST' && url === '/result') {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        res.writeHead(200);
        res.end('ok');
        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (!parsed.ok) rejectDone(new Error(parsed.error || 'Packer error'));
          else resolveDone({
            width: parsed.width,
            height: parsed.height,
            webp: Buffer.from(parsed.webpBase64, 'base64'),
            placements: parsed.placements,
          });
        } catch (err) {
          rejectDone(err);
        }
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((res) => server.listen(0, '127.0.0.1', res));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webpob-craft-pack-'));
  const chrome = spawn(findChromeBinary(), [
    '--headless=new',
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    `http://127.0.0.1:${port}/packer.html`,
  ], { stdio: 'ignore' });

  try {
    return await Promise.race([
      done,
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('Sprite packer timeout')), 60_000)),
    ]);
  } finally {
    chrome.kill('SIGKILL');
    server.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

async function main() {
  const { cdnDir, dataDir, iconSize } = parseArgs(process.argv.slice(2));
  const meta = JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-craft-meta.json'), 'utf8'));
  const mods = JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-item-mods.json'), 'utf8'));
  const bases: BaseItemTypeRow[] = JSON.parse(fs.readFileSync(path.join(cdnDir, 'BaseItemTypes.json'), 'utf8'));
  const ivi: ItemVisualIdentityRow[] = JSON.parse(fs.readFileSync(path.join(cdnDir, 'ItemVisualIdentity.json'), 'utf8'));

  const byTail = new Map<string, string>();
  const byName = new Map<string, string>();
  for (const b of bases) {
    const tail = b.Id.split('/').at(-1) ?? '';
    const dds = typeof b.ItemVisualIdentity === 'number'
      ? (ivi[b.ItemVisualIdentity]?.DDSFile ?? ivi[b.ItemVisualIdentity]?.dds ?? '')
      : '';
    if (!dds) continue;
    byTail.set(tail, dds);
    byTail.set(tail.toLowerCase(), dds);
    if (b.Name) byName.set(b.Name.toLowerCase(), dds);
  }

  // Fallback mapping for generic QualityCurrency (+20%) -> Blacksmith's Whetstone art
  const fallbackDdsById: Record<string, string> = {
    QualityCurrency: byTail.get('CurrencyWeaponQuality') ?? 'Art/2DItems/Currency/CurrencyWeaponQuality.dds',
  };

  const materialToDds = new Map<string, string>();
  const allEntries: Array<{ id: string; en?: string }> = [
    ...(meta.currencies ?? []),
    ...(meta.alloyCurrencies ?? []),
    ...(meta.omens ?? []),
    ...(meta.bones ?? []),
    ...(meta.catalysts ?? []),
    ...(meta.fluxes ?? []),
    ...(meta.marks ?? []),
    ...(mods.essences ?? []),
  ];

  const missing: string[] = [];
  for (const entry of allEntries) {
    const dds =
      byTail.get(entry.id) ??
      byTail.get(entry.id.toLowerCase()) ??
      (entry.en ? byName.get(entry.en.toLowerCase()) : undefined) ??
      fallbackDdsById[entry.id];
    if (!dds) missing.push(`${entry.id} (${entry.en ?? ''})`);
    else materialToDds.set(entry.id, dds);
  }
  if (missing.length > 0) {
    throw new Error(`Unmapped crafting icons (${missing.length}): ${missing.join(', ')}`);
  }

  const uniqueDds = [...new Set(materialToDds.values())].sort();
  console.log(`Mapped ${materialToDds.size} crafting materials -> ${uniqueDds.length} unique DDS textures`);

  const cacheDir = path.join(os.tmpdir(), 'webpob-craft-icon-cache');
  fs.mkdirSync(cacheDir, { recursive: true });
  const filesByDds = new Map<string, string>();

  const concurrency = 12;
  for (let i = 0; i < uniqueDds.length; i += concurrency) {
    const slice = uniqueDds.slice(i, i + concurrency);
    await Promise.all(slice.map(async (dds) => {
      const fp = await downloadIcon(dds, cacheDir);
      filesByDds.set(dds, fp);
    }));
  }

  const packed = await packSpriteSheet(filesByDds, iconSize);
  const outDir = path.join(dataDir, 'craft-icons');
  fs.mkdirSync(outDir, { recursive: true });
  const webpPath = path.join(outDir, 'poe2.webp');
  const jsonPath = path.join(outDir, 'poe2.json');
  fs.writeFileSync(webpPath, packed.webp);
  const sha256 = createHash('sha256').update(packed.webp).digest('hex');

  const icons: Record<string, CraftIconTuple> = {};
  for (const [matId, dds] of [...materialToDds.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    icons[matId] = packed.placements[dds]!;
  }

  const catalog: CraftIconCatalog = {
    schemaVersion: 1,
    game: 'poe2',
    iconSize,
    sheet: {
      url: '/data/craft-icons/poe2.webp',
      w: packed.width,
      h: packed.height,
      sha256,
    },
    icons,
  };
  fs.writeFileSync(jsonPath, JSON.stringify(catalog));
  console.log(`Wrote ${webpPath} (${(packed.webp.byteLength / 1024).toFixed(1)} KB, ${packed.width}x${packed.height}) & ${jsonPath} (${Object.keys(icons).length} materials)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

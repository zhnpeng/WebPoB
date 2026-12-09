#!/usr/bin/env node
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../..');

export type GameId = 'poe1' | 'poe2';

export type ItemSpriteTuple = [
  sheetIdx: number,
  x: number,
  y: number,
  w: number,
  h: number,
  cellsW: number,
  cellsH: number,
];

export interface ItemIconSheetMeta {
  url: string;
  w: number;
  h: number;
  sha256: string;
}

export interface ItemIconCatalog {
  schemaVersion: 1;
  game: GameId;
  sheets: ItemIconSheetMeta[];
  sprites: Record<string, ItemSpriteTuple>;
  uniques: Record<string, string>;
  bases: Record<string, string>;
  zhAliases?: Record<string, string>;
}

export interface BaseItemTypeRow {
  Id: string;
  Name: string;
  Width?: number;
  Height?: number;
  ItemVisualIdentity?: number | null;
}

export interface UniqueStashLayoutRow {
  WordsKey: number;
  ItemVisualIdentityKey: number;
  OverrideWidth?: number;
  OverrideHeight?: number;
  IsAlternateArt?: boolean;
}

export interface WordRow {
  Text?: string;
  Text2?: string;
}

export interface ItemVisualIdentityRow {
  i?: number;
  id?: string;
  dds?: string;
  Id?: string;
  DDSFile?: string;
}

export interface PackableSpriteInput {
  key: string;
  width: number;
  height: number;
  cellsW: number;
  cellsH: number;
}

export interface PackedSheetPlan {
  sheetIndex: number;
  width: number;
  height: number;
  placements: Array<{
    key: string;
    x: number;
    y: number;
    w: number;
    h: number;
    cellsW: number;
    cellsH: number;
  }>;
}

const EQUIP_METADATA_ID_RE =
  /^Metadata\/Items\/(?:Weapons|Armours|Rings|Amulets|Amulet|Belts|Quivers|Flasks|Jewels|SoulCores|Runes|Tinctures|AnimalCharms|Trinkets|Brequel|Chayula|Relics)\//i;

/** Canonical ASCII/diacritic/apostrophe fold used by both exporter and runtime lookup. */
export function foldItemIconKey(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’`]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function clampGridCells(cellsW: number, cellsH: number): [number, number] {
  const w = Math.max(1, Math.min(2, Math.round(cellsW) || 1));
  const h = Math.max(1, Math.min(4, Math.round(cellsH) || 1));
  return [w, h];
}

export function computeThumbnailDimensions(
  game: GameId,
  natW: number,
  natH: number,
  hintCellsW = 0,
  hintCellsH = 0,
): { width: number; height: number; cellsW: number; cellsH: number } {
  const nativeCellPx = game === 'poe2' ? 106 : 78;
  const inferredW = hintCellsW > 0 ? hintCellsW : Math.round(natW / nativeCellPx);
  const inferredH = hintCellsH > 0 ? hintCellsH : Math.round(natH / nativeCellPx);
  const [cellsW, cellsH] = clampGridCells(inferredW, inferredH);
  const cellTargetPx = 38;
  const maxW = cellsW * cellTargetPx;
  const maxH = Math.min(132, cellsH * cellTargetPx);
  const safeNatW = Math.max(1, natW);
  const safeNatH = Math.max(1, natH);
  const scale = Math.min(maxW / safeNatW, maxH / safeNatH, 1);
  return {
    width: Math.max(12, Math.round(safeNatW * scale)),
    height: Math.max(12, Math.round(safeNatH * scale)),
    cellsW,
    cellsH,
  };
}

/** Deterministic multi-sheet shelf packer keeping every atlas <= maxWidth x maxHeight. */
export function multiSheetShelfPack(
  items: PackableSpriteInput[],
  maxWidth = 2048,
  maxHeight = 2048,
  padding = 2,
): PackedSheetPlan[] {
  if (items.length === 0) return [];
  const sorted = [...items].sort(
    (a, b) => b.height - a.height || b.width - a.width || a.key.localeCompare(b.key),
  );

  const sheets: PackedSheetPlan[] = [];
  let curPlacements: PackedSheetPlan['placements'] = [];
  let curX = padding;
  let curY = padding;
  let shelfH = 0;
  let usedW = 0;

  const flushSheet = () => {
    if (curPlacements.length === 0) return;
    const width = Math.max(4, Math.ceil(usedW / 2) * 2);
    const height = Math.max(4, Math.ceil((curY + shelfH + padding) / 2) * 2);
    sheets.push({
      sheetIndex: sheets.length,
      width,
      height,
      placements: curPlacements,
    });
    curPlacements = [];
    curX = padding;
    curY = padding;
    shelfH = 0;
    usedW = 0;
  };

  for (const item of sorted) {
    if (curX + item.width + padding > maxWidth && curX > padding) {
      curX = padding;
      curY += shelfH + padding;
      shelfH = 0;
    }
    if (curY + item.height + padding > maxHeight && curPlacements.length > 0) {
      flushSheet();
    }
    curPlacements.push({
      key: item.key,
      x: curX,
      y: curY,
      w: item.width,
      h: item.height,
      cellsW: item.cellsW,
      cellsH: item.cellsH,
    });
    usedW = Math.max(usedW, curX + item.width + padding);
    shelfH = Math.max(shelfH, item.height);
    curX += item.width + padding;
  }
  flushSheet();
  return sheets;
}

export function isValidImageBuffer(buf: Uint8Array): boolean {
  if (buf.byteLength < 16) return false;
  // WebP: "RIFF" .... "WEBP"
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return true;
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return true;
  }
  return false;
}

export function candidateMirrorUrls(game: GameId, ddsPath: string): string[] {
  const clean = ddsPath.replace(/^\/+/, '').replace(/\.dds$/i, '');
  if (game === 'poe2') {
    return [`https://cdn.poe2db.tw/image/${clean}.webp`];
  }
  return [
    `https://cdn.poedb.tw/image/${clean}.webp`,
    `https://web.poecdn.com/image/${clean}.png?scale=1`,
  ];
}

interface ResolvedCatalogMappings {
  /** ddsKey (lowercase) -> exact-case DDSFile + optional grid cells hint */
  textures: Map<string, { ddsPath: string; cellsW: number; cellsH: number }>;
  /** folded unique name -> ddsKey */
  uniqueToDds: Map<string, string>;
  /** folded base name -> ddsKey */
  baseToDds: Map<string, string>;
  /** CJK name -> "u:<folded>" | "b:<folded>" */
  zhAliases: Map<string, string>;
}

export function buildCatalogMappings(params: {
  game: GameId;
  baseItemTypes: BaseItemTypeRow[];
  baseItemTypesZhTw?: BaseItemTypeRow[];
  uniqueLayout: UniqueStashLayoutRow[];
  words: WordRow[];
  wordsZhTw?: WordRow[];
  ivi: ItemVisualIdentityRow[];
  webBaseNames: string[];
  webUniques: Array<{ en: string; b?: string; zh?: string; zhTw?: string }>;
  extraBaseNames?: string[];
}): ResolvedCatalogMappings {
  const {
    baseItemTypes,
    baseItemTypesZhTw,
    uniqueLayout,
    words,
    wordsZhTw,
    ivi,
    webBaseNames,
    webUniques,
    extraBaseNames = [],
  } = params;

  const ddsByIndex = ivi.map((row) => row.dds ?? row.DDSFile ?? '');
  const textures = new Map<string, { ddsPath: string; cellsW: number; cellsH: number }>();
  const uniqueToDds = new Map<string, string>();
  const baseToDds = new Map<string, string>();
  const zhAliases = new Map<string, string>();

  const registerTexture = (ddsPath: string, cellsW = 0, cellsH = 0): string => {
    const key = ddsPath.trim().toLowerCase();
    const existing = textures.get(key);
    if (!existing) {
      textures.set(key, { ddsPath: ddsPath.trim(), cellsW, cellsH });
    } else if (existing.cellsW === 0 && cellsW > 0) {
      existing.cellsW = cellsW;
      existing.cellsH = cellsH;
    }
    return key;
  };

  const allDatBases = new Map<
    string,
    { ddsPath: string; w: number; h: number; rowIndex: number }
  >();
  for (let idx = 0; idx < baseItemTypes.length; idx++) {
    const row = baseItemTypes[idx]!;
    if (!row.Name || row.ItemVisualIdentity == null) continue;
    const ddsPath = ddsByIndex[row.ItemVisualIdentity];
    if (!ddsPath) continue;
    const folded = foldItemIconKey(row.Name);
    if (!folded) continue;
    const isEquipClass = EQUIP_METADATA_ID_RE.test(row.Id ?? '');
    if (!allDatBases.has(folded) || isEquipClass) {
      if (!allDatBases.has(folded)) {
        allDatBases.set(folded, {
          ddsPath,
          w: row.Width ?? 0,
          h: row.Height ?? 0,
          rowIndex: idx,
        });
      }
    }
    if (isEquipClass && !baseToDds.has(folded)) {
      const texKey = registerTexture(ddsPath, row.Width ?? 0, row.Height ?? 0);
      baseToDds.set(folded, texKey);
      const zhTwName = baseItemTypesZhTw?.[idx]?.Name?.trim();
      if (zhTwName && /[\u3400-\u9fff]/.test(zhTwName) && !zhAliases.has(zhTwName)) {
        zhAliases.set(zhTwName, `b:${folded}`);
      }
    }
  }

  // Ensure every base in poe*-bases.json and poe2-runes.json is mapped (including parenthesized variants).
  for (const rawBase of [...webBaseNames, ...extraBaseNames]) {
    const foldedFull = foldItemIconKey(rawBase);
    const stripped = foldItemIconKey(rawBase.replace(/\s*\([^)]+\)\s*$/, ''));
    const hit = allDatBases.get(foldedFull) ?? allDatBases.get(stripped);
    if (!hit) continue;
    const texKey = registerTexture(hit.ddsPath, hit.w, hit.h);
    if (foldedFull) baseToDds.set(foldedFull, texKey);
    if (stripped && !baseToDds.has(stripped)) baseToDds.set(stripped, texKey);
    const zhTwName = baseItemTypesZhTw?.[hit.rowIndex]?.Name?.trim();
    if (zhTwName && /[\u3400-\u9fff]/.test(zhTwName) && !zhAliases.has(zhTwName)) {
      zhAliases.set(zhTwName, `b:${foldedFull}`);
    }
  }

  // Map base grid hints for uniques via webUniques base name.
  const uniqueBaseGrid = new Map<string, { w: number; h: number }>();
  for (const u of webUniques) {
    if (!u.en || !u.b) continue;
    const bHit =
      allDatBases.get(foldItemIconKey(u.b)) ??
      allDatBases.get(foldItemIconKey(u.b.replace(/\s*\([^)]+\)\s*$/, '')));
    if (bHit && bHit.w > 0 && bHit.h > 0) {
      uniqueBaseGrid.set(foldItemIconKey(u.en), { w: bHit.w, h: bHit.h });
    }
  }

  // Export all non-alternate-art uniques from UniqueStashLayout (covers weapons, armour, flasks, charms, jewels).
  for (const row of uniqueLayout) {
    if (row.IsAlternateArt) continue;
    const wordRow = words[row.WordsKey];
    const enName = (wordRow?.Text2 || wordRow?.Text || '').trim();
    const ddsPath = ddsByIndex[row.ItemVisualIdentityKey];
    if (!enName || !ddsPath) continue;
    const folded = foldItemIconKey(enName);
    if (!folded || uniqueToDds.has(folded)) continue;
    const baseGrid = uniqueBaseGrid.get(folded);
    const w = (row.OverrideWidth && row.OverrideWidth > 0 ? row.OverrideWidth : baseGrid?.w) ?? 0;
    const h = (row.OverrideHeight && row.OverrideHeight > 0 ? row.OverrideHeight : baseGrid?.h) ?? 0;
    const texKey = registerTexture(ddsPath, w, h);
    uniqueToDds.set(folded, texKey);

    const wordZhTw = wordsZhTw?.[row.WordsKey];
    const zhTwName = (wordZhTw?.Text2 || wordZhTw?.Text || '').trim();
    if (zhTwName && /[\u3400-\u9fff]/.test(zhTwName) && !zhAliases.has(zhTwName)) {
      zhAliases.set(zhTwName, `u:${folded}`);
    }
  }

  return { textures, uniqueToDds, baseToDds, zhAliases };
}

function findChromeExecutable(): string {
  if (process.env.CHROME_BIN && fs.existsSync(process.env.CHROME_BIN)) {
    return process.env.CHROME_BIN;
  }
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error('Could not find Chrome/Chromium binary (set CHROME_BIN).');
}

function cacheFileForDds(imagesDir: string, ddsKey: string): string {
  const hash = createHash('sha256').update(ddsKey).digest('hex').slice(0, 28);
  return path.join(imagesDir, `${hash}.img`);
}

async function ensureCachedImages(
  game: GameId,
  textures: Map<string, { ddsPath: string; cellsW: number; cellsH: number }>,
  imagesDir: string,
): Promise<{ available: Map<string, string>; failures: Array<{ ddsPath: string; reason: string }> }> {
  fs.mkdirSync(imagesDir, { recursive: true });
  const entries = [...textures.entries()];
  const available = new Map<string, string>();
  const failures: Array<{ ddsPath: string; reason: string }> = [];
  let cursor = 0;
  let downloaded = 0;
  let cachedHits = 0;

  const concurrency = 18;
  const workers = Array.from({ length: concurrency }, async () => {
    while (cursor < entries.length) {
      const idx = cursor++;
      const [ddsKey, meta] = entries[idx]!;
      const filePath = cacheFileForDds(imagesDir, ddsKey);
      if (fs.existsSync(filePath)) {
        const buf = fs.readFileSync(filePath);
        if (isValidImageBuffer(buf)) {
          available.set(ddsKey, filePath);
          cachedHits++;
          continue;
        }
      }
      const urls = candidateMirrorUrls(game, meta.ddsPath);
      let lastReason = 'no candidate URL';
      let saved = false;
      for (const url of urls) {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 20_000);
          const res = await fetch(url, {
            headers: { 'user-agent': 'webpob-sync/0.7 (+https://github.com/zhnpeng/WebPoB)' },
            signal: controller.signal,
          }).finally(() => clearTimeout(timer));
          if (!res.ok) {
            lastReason = `HTTP ${res.status} (${url})`;
            continue;
          }
          const bytes = new Uint8Array(await res.arrayBuffer());
          if (!isValidImageBuffer(bytes) || bytes.byteLength > 512 * 1024) {
            lastReason = `invalid image payload (${bytes.byteLength}B from ${url})`;
            continue;
          }
          fs.writeFileSync(filePath, bytes);
          available.set(ddsKey, filePath);
          downloaded++;
          saved = true;
          break;
        } catch (err) {
          lastReason = err instanceof Error ? err.message : String(err);
        }
      }
      if (!saved) {
        failures.push({ ddsPath: meta.ddsPath, reason: lastReason });
      }
    }
  });
  await Promise.all(workers);
  console.log(
    `[${game}] textures: ${available.size}/${entries.length} ready (${cachedHits} cached, ${downloaded} downloaded, ${failures.length} unavailable)`,
  );
  return { available, failures };
}

interface ChromePackedSheetOutput {
  width: number;
  height: number;
  webpBase64: string;
  placements: PackedSheetPlan['placements'];
}

async function packAndEncodeSheetsInChrome(
  game: GameId,
  textures: Map<string, { ddsPath: string; cellsW: number; cellsH: number }>,
  availableFiles: Map<string, string>,
): Promise<ChromePackedSheetOutput[]> {
  const orderedKeys = [...availableFiles.keys()].sort((a, b) => a.localeCompare(b));
  const keyById = orderedKeys;
  const manifestItems = orderedKeys.map((ddsKey, id) => {
    const meta = textures.get(ddsKey)!;
    return { id, key: ddsKey, cellsW: meta.cellsW, cellsH: meta.cellsH };
  });

  const chromeBin = findChromeExecutable();
  const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), `webpob-item-pack-${game}-`));

  return new Promise<ChromePackedSheetOutput[]>((resolve, reject) => {
    let settled = false;
    let chromeProc: ReturnType<typeof spawn> | null = null;

    const cleanup = () => {
      try {
        chromeProc?.kill('SIGKILL');
      } catch {
        // ignore
      }
      try {
        server.close();
      } catch {
        // ignore
      }
      try {
        fs.rmSync(tmpProfile, { recursive: true, force: true });
      } catch {
        // ignore
      }
    };

    const finishOk = (sheets: ChromePackedSheetOutput[]) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(sheets);
    };

    const finishErr = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const packerHtml = `<!doctype html><meta charset="utf-8"><script>
(async () => {
  try {
    const game = ${JSON.stringify(game)};
    const items = await (await fetch('/manifest.json')).json();
    const nativeCellPx = game === 'poe2' ? 106 : 78;
    const bitmaps = new Map();
    const packInputs = [];
    const batchSize = 48;
    for (let i = 0; i < items.length; i += batchSize) {
      const slice = items.slice(i, i + batchSize);
      await Promise.all(slice.map(async (entry) => {
        const res = await fetch('/img/' + entry.id);
        const blob = await res.blob();
        const bmp = await createImageBitmap(blob);
        const infW = entry.cellsW > 0 ? entry.cellsW : Math.round(bmp.width / nativeCellPx);
        const infH = entry.cellsH > 0 ? entry.cellsH : Math.round(bmp.height / nativeCellPx);
        const cellsW = Math.max(1, Math.min(2, infW || 1));
        const cellsH = Math.max(1, Math.min(4, infH || 1));
        const maxW = cellsW * 38;
        const maxH = Math.min(132, cellsH * 38);
        const scale = Math.min(maxW / Math.max(1, bmp.width), maxH / Math.max(1, bmp.height), 1);
        const width = Math.max(12, Math.round(bmp.width * scale));
        const height = Math.max(12, Math.round(bmp.height * scale));
        bitmaps.set(entry.key, bmp);
        packInputs.push({ key: entry.key, width, height, cellsW, cellsH });
      }));
    }

    packInputs.sort((a, b) => b.height - a.height || b.width - a.width || a.key.localeCompare(b.key));
    const maxWidth = 2048, maxHeight = 2048, padding = 2;
    const plans = [];
    let cur = [], curX = padding, curY = padding, shelfH = 0, usedW = 0;
    const flush = () => {
      if (!cur.length) return;
      plans.push({
        width: Math.max(4, Math.ceil(usedW / 2) * 2),
        height: Math.max(4, Math.ceil((curY + shelfH + padding) / 2) * 2),
        placements: cur,
      });
      cur = []; curX = padding; curY = padding; shelfH = 0; usedW = 0;
    };
    for (const item of packInputs) {
      if (curX + item.width + padding > maxWidth && curX > padding) {
        curX = padding;
        curY += shelfH + padding;
        shelfH = 0;
      }
      if (curY + item.height + padding > maxHeight && cur.length > 0) {
        flush();
      }
      cur.push({ key: item.key, x: curX, y: curY, w: item.width, h: item.height, cellsW: item.cellsW, cellsH: item.cellsH });
      usedW = Math.max(usedW, curX + item.width + padding);
      shelfH = Math.max(shelfH, item.height);
      curX += item.width + padding;
    }
    flush();

    const outputs = [];
    for (const plan of plans) {
      const canvas = new OffscreenCanvas(plan.width, plan.height);
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      for (const p of plan.placements) {
        const bmp = bitmaps.get(p.key);
        ctx.drawImage(bmp, p.x, p.y, p.w, p.h);
      }
      const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.86 });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = '';
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
      }
      outputs.push({
        width: plan.width,
        height: plan.height,
        webpBase64: btoa(bin),
        placements: plan.placements,
      });
    }
    for (const bmp of bitmaps.values()) bmp.close();
    await fetch('/result', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ok: true, sheets: outputs }),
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

    const server = http.createServer((req, res) => {
      const url = req.url ?? '/';
      if (req.method === 'GET' && url === '/packer.html') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(packerHtml);
        return;
      }
      if (req.method === 'GET' && url === '/manifest.json') {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(manifestItems));
        return;
      }
      if (req.method === 'GET' && url.startsWith('/img/')) {
        const id = Number(url.slice(5));
        const key = keyById[id];
        const fp = key ? availableFiles.get(key) : undefined;
        if (!fp || !fs.existsSync(fp)) {
          res.writeHead(404);
          res.end();
          return;
        }
        const buf = fs.readFileSync(fp);
        const isPng = buf[0] === 0x89;
        res.writeHead(200, { 'content-type': isPng ? 'image/png' : 'image/webp' });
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
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
              ok: boolean;
              sheets?: ChromePackedSheetOutput[];
              error?: string;
            };
            if (!parsed.ok || !parsed.sheets) {
              finishErr(new Error(parsed.error || 'Chrome packer returned error'));
            } else {
              finishOk(parsed.sheets);
            }
          } catch (e) {
            finishErr(e instanceof Error ? e : new Error(String(e)));
          }
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const timeout = setTimeout(() => {
      finishErr(new Error(`Chrome sprite packer timed out for ${game}`));
    }, 120_000);
    timeout.unref?.();

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        clearTimeout(timeout);
        finishErr(new Error('Failed to bind local packer server'));
        return;
      }
      const targetUrl = `http://127.0.0.1:${addr.port}/packer.html`;
      chromeProc = spawn(
        chromeBin,
        [
          '--headless=new',
          '--disable-gpu',
          '--no-first-run',
          '--no-default-browser-check',
          '--disable-extensions',
          `--user-data-dir=${tmpProfile}`,
          targetUrl,
        ],
        { stdio: 'ignore' },
      );
      chromeProc.on('error', (err) => {
        clearTimeout(timeout);
        finishErr(err);
      });
    });
  });
}

async function exportGameItemIcons(
  game: GameId,
  sourceDir: string,
  dataDir: string,
  outDir: string,
): Promise<void> {
  const tablesDir = path.join(sourceDir, 'tables', game);
  const readTable = <T>(fileName: string, optional = false): T[] => {
    const p = path.join(tablesDir, fileName);
    if (!fs.existsSync(p)) {
      if (optional) return [];
      throw new Error(`Missing required source table: ${path.relative(ROOT, p)}`);
    }
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
    return (Array.isArray(parsed) ? parsed : parsed.rows ?? []) as T[];
  };

  const baseItemTypes = readTable<BaseItemTypeRow>('BaseItemTypes.json');
  const baseItemTypesZhTw = readTable<BaseItemTypeRow>('BaseItemTypes.Traditional Chinese.json', true);
  const uniqueLayout = readTable<UniqueStashLayoutRow>('UniqueStashLayout.json');
  const words = readTable<WordRow>('Words.json');
  const wordsZhTw = readTable<WordRow>('Words.Traditional Chinese.json', true);
  const ivi = readTable<ItemVisualIdentityRow>('ItemVisualIdentity.json');

  const webBasesJson = JSON.parse(
    fs.readFileSync(path.join(dataDir, `${game}-bases.json`), 'utf8'),
  ) as { bases: Record<string, unknown> };
  const webUniquesJson = JSON.parse(
    fs.readFileSync(path.join(dataDir, `${game}-uniques.json`), 'utf8'),
  ) as { uniques: Array<{ en: string; b?: string; zh?: string; zhTw?: string }> };

  const extraBaseNames: string[] = [];
  if (game === 'poe2') {
    const runesPath = path.join(dataDir, 'poe2-runes.json');
    if (fs.existsSync(runesPath)) {
      const runesJson = JSON.parse(fs.readFileSync(runesPath, 'utf8')) as {
        runes?: Record<string, unknown>;
      };
      extraBaseNames.push(...Object.keys(runesJson.runes ?? {}));
    }
  }

  const mappings = buildCatalogMappings({
    game,
    baseItemTypes,
    baseItemTypesZhTw,
    uniqueLayout,
    words,
    wordsZhTw,
    ivi,
    webBaseNames: Object.keys(webBasesJson.bases),
    webUniques: webUniquesJson.uniques,
    extraBaseNames,
  });

  const imagesDir = path.join(sourceDir, 'images', game);
  const { available } = await ensureCachedImages(game, mappings.textures, imagesDir);
  const packedSheets = await packAndEncodeSheetsInChrome(game, mappings.textures, available);

  fs.mkdirSync(outDir, { recursive: true });
  // Remove stale sheets for this game before writing fresh ones
  for (const existing of fs.readdirSync(outDir)) {
    if (new RegExp(`^${game}-\\d+\\.webp$`).test(existing)) {
      fs.unlinkSync(path.join(outDir, existing));
    }
  }

  const sheetsMeta: ItemIconSheetMeta[] = [];
  const ddsToSpriteId = new Map<string, string>();
  const sprites: Record<string, ItemSpriteTuple> = {};
  let nextSpriteId = 0;

  for (let sIdx = 0; sIdx < packedSheets.length; sIdx++) {
    const sheet = packedSheets[sIdx]!;
    const fileName = `${game}-${sIdx}.webp`;
    const webpBytes = Buffer.from(sheet.webpBase64, 'base64');
    fs.writeFileSync(path.join(outDir, fileName), webpBytes);
    const sha256 = createHash('sha256').update(webpBytes).digest('hex');
    sheetsMeta.push({
      url: `/data/item-icons/${fileName}`,
      w: sheet.width,
      h: sheet.height,
      sha256,
    });
    for (const p of sheet.placements) {
      const spriteId = String(nextSpriteId++);
      ddsToSpriteId.set(p.key, spriteId);
      sprites[spriteId] = [sIdx, p.x, p.y, p.w, p.h, p.cellsW, p.cellsH];
    }
  }

  const uniques: Record<string, string> = {};
  for (const [uKey, ddsKey] of [...mappings.uniqueToDds.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const sp = ddsToSpriteId.get(ddsKey);
    if (sp !== undefined) uniques[uKey] = sp;
  }

  const bases: Record<string, string> = {};
  for (const [bKey, ddsKey] of [...mappings.baseToDds.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const sp = ddsToSpriteId.get(ddsKey);
    if (sp !== undefined) bases[bKey] = sp;
  }

  const zhAliases: Record<string, string> = {};
  for (const [zhName, target] of [...mappings.zhAliases.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const isUnique = target.startsWith('u:');
    const key = target.slice(2);
    if ((isUnique && uniques[key]) || (!isUnique && bases[key])) {
      zhAliases[zhName] = target;
    }
  }

  const catalog: ItemIconCatalog = {
    schemaVersion: 1,
    game,
    sheets: sheetsMeta,
    sprites,
    uniques,
    bases,
    ...(Object.keys(zhAliases).length > 0 ? { zhAliases } : {}),
  };

  const catalogPath = path.join(outDir, `${game}.json`);
  fs.writeFileSync(catalogPath, `${JSON.stringify(catalog)}\n`);

  const totalWebpKb = sheetsMeta.reduce((acc, s) => {
    const f = path.join(outDir, path.basename(s.url));
    return acc + fs.statSync(f).size / 1024;
  }, 0);

  console.log(
    `[${game}] wrote ${sheetsMeta.length} WebP sheet(s) (${totalWebpKb.toFixed(1)} KB), ` +
      `${Object.keys(sprites).length} sprites, ${Object.keys(uniques).length} uniques, ` +
      `${Object.keys(bases).length} bases, ${Object.keys(zhAliases).length} CJK aliases -> ${path.relative(ROOT, catalogPath)} (${(fs.statSync(catalogPath).size / 1024).toFixed(1)} KB)`,
  );
}

function parseCliArgs(argv: string[]): {
  sourceDir: string;
  dataDir: string;
  outDir: string;
  games: GameId[];
} {
  let sourceDir = path.resolve(ROOT, process.env.WEBPOB_ITEM_ICON_SOURCES || '.cache/item-icon-sources');
  let dataDir = path.resolve(ROOT, 'apps/web/public/data');
  let outDir = path.resolve(dataDir, 'item-icons');
  let games: GameId[] = ['poe1', 'poe2'];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--source-dir' && argv[i + 1]) {
      sourceDir = path.resolve(argv[++i]!);
    } else if (arg === '--data-dir' && argv[i + 1]) {
      dataDir = path.resolve(argv[++i]!);
    } else if (arg === '--output' && argv[i + 1]) {
      outDir = path.resolve(argv[++i]!);
    } else if (arg === '--game' && argv[i + 1]) {
      const g = argv[++i]!;
      if (g !== 'poe1' && g !== 'poe2') throw new Error('--game must be poe1 or poe2');
      games = [g];
    }
  }
  return { sourceDir, dataDir, outDir, games };
}

async function main(): Promise<void> {
  const { sourceDir, dataDir, outDir, games } = parseCliArgs(process.argv.slice(2));
  for (const game of games) {
    await exportGameItemIcons(game, sourceDir, dataDir, outDir);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.stack ?? err.message : String(err));
    process.exitCode = 1;
  });
}

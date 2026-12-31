import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../..');
const ORACLE_ROOT = path.resolve(process.env.WEBPOB_ORACLE_ROOT ?? ROOT);
const OUT_DATA = path.join(ROOT, 'apps/web/public/data');
const OUT_SPRITES = path.join(OUT_DATA, 'sprites');

interface SpriteRect {
  s: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface TreeNodeSpriteManifest {
  schemaVersion: 1;
  game: 'poe1' | 'poe2';
  treeVersion: string;
  supportedVersions?: string[];
  sheets: Record<string, string>;
  activeIcons: Record<string, SpriteRect>;
  inactiveIcons: Record<string, SpriteRect>;
  nodeIcons: Record<string, string>;
  versionNodeIcons?: Record<string, Record<string, string>>;
  variantEffectIcons?: Record<string, string>;
  questChoiceNumbers?: Record<string, SpriteRect>;
  masteryIcons?: Record<string, { i: string; c: string; a: string }>;
  frames: Record<string, SpriteRect>;
  jewelArt?: Record<string, SpriteRect>;
  /** Official anointing oil / distilled emotion bottle icons keyed by reagent base name. */
  oilArt?: Record<string, SpriteRect>;
  /** Natural pixel dimensions of the `oils` sprite sheet for crisp CSS background-size scaling. */
  oilSheetSize?: { w: number; h: number };
  /** Official PoE 2 Timeless Jewel (Kalguur / Abyssal) active passive icons keyed by DDS basename. */
  timelessActiveIcons?: Record<string, SpriteRect>;
  /** Official PoE 2 Timeless Jewel (Kalguur / Abyssal) inactive passive icons keyed by DDS basename. */
  timelessInactiveIcons?: Record<string, SpriteRect>;
  /** Natural pixel dimensions of the `timelessIcons` sprite sheet for crisp CSS background-size scaling. */
  timelessSheetSize?: { w: number; h: number };
}

interface RgbaImage {
  width: number;
  height: number;
  rgba: Uint8Array;
}

/** Decode a single DXGI_FORMAT_BC1_UNORM (DXT1) mip0 slice into tightly packed RGBA pixels. */
export function decodeBc1ToRgba(src: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  const blocksX = Math.ceil(width / 4);
  const blocksY = Math.ceil(height / 4);
  const view = new DataView(src.buffer, src.byteOffset, src.byteLength);

  const expand565 = (c: number): [number, number, number] => [
    ((c >> 11) & 0x1f) * 255 / 31,
    ((c >> 5) & 0x3f) * 255 / 63,
    (c & 0x1f) * 255 / 31,
  ];

  let offset = 0;
  for (let by = 0; by < blocksY; by++) {
    for (let bx = 0; bx < blocksX; bx++) {
      const c0 = view.getUint16(offset, true);
      const c1 = view.getUint16(offset + 2, true);
      const bits = view.getUint32(offset + 4, true);
      offset += 8;

      const [r0, g0, b0] = expand565(c0);
      const [r1, g1, b1] = expand565(c1);
      const palette: Array<[number, number, number, number]> = [
        [Math.round(r0), Math.round(g0), Math.round(b0), 255],
        [Math.round(r1), Math.round(g1), Math.round(b1), 255],
        c0 > c1
          ? [Math.round((2 * r0 + r1) / 3), Math.round((2 * g0 + g1) / 3), Math.round((2 * b0 + b1) / 3), 255]
          : [Math.round((r0 + r1) / 2), Math.round((g0 + g1) / 2), Math.round((b0 + b1) / 2), 255],
        c0 > c1
          ? [Math.round((r0 + 2 * r1) / 3), Math.round((g0 + 2 * g1) / 3), Math.round((b0 + 2 * b1) / 3), 255]
          : [0, 0, 0, 0],
      ];

      for (let py = 0; py < 4; py++) {
        const y = by * 4 + py;
        if (y >= height) continue;
        for (let px = 0; px < 4; px++) {
          const x = bx * 4 + px;
          if (x >= width) continue;
          const idx = (bits >>> (2 * (py * 4 + px))) & 0x3;
          const [r, g, b, a] = palette[idx]!;
          const dst = (y * width + x) * 4;
          out[dst] = r;
          out[dst + 1] = g;
          out[dst + 2] = b;
          out[dst + 3] = a;
        }
      }
    }
  }
  return out;
}

function resizeBilinear(src: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array {
  if (sw === dw && sh === dh) return src;
  const out = new Uint8Array(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    const sy = ((y + 0.5) * sh) / dh - 0.5;
    const y0 = Math.max(0, Math.min(sh - 1, Math.floor(sy)));
    const y1 = Math.max(0, Math.min(sh - 1, y0 + 1));
    const fy = Math.max(0, sy - y0);
    for (let x = 0; x < dw; x++) {
      const sx = ((x + 0.5) * sw) / dw - 0.5;
      const x0 = Math.max(0, Math.min(sw - 1, Math.floor(sx)));
      const x1 = Math.max(0, Math.min(sw - 1, x0 + 1));
      const fx = Math.max(0, sx - x0);
      const dst = (y * dw + x) * 4;
      for (let c = 0; c < 4; c++) {
        const v00 = src[(y0 * sw + x0) * 4 + c]!;
        const v10 = src[(y0 * sw + x1) * 4 + c]!;
        const v01 = src[(y1 * sw + x0) * 4 + c]!;
        const v11 = src[(y1 * sw + x1) * 4 + c]!;
        const top = v00 + (v10 - v00) * fx;
        const bot = v01 + (v11 - v01) * fx;
        out[dst + c] = Math.round(top + (bot - top) * fy);
      }
    }
  }
  return out;
}

function desaturateAndDim(rgba: Uint8Array): Uint8Array {
  const out = new Uint8Array(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i]!;
    const g = rgba[i + 1]!;
    const b = rgba[i + 2]!;
    const lum = Math.round((0.299 * r + 0.587 * g + 0.114 * b) * 0.58);
    out[i] = Math.round(lum * 0.85 + r * 0.15 * 0.5);
    out[i + 1] = Math.round(lum * 0.85 + g * 0.15 * 0.5);
    out[i + 2] = Math.round(lum * 0.85 + b * 0.15 * 0.5);
    out[i + 3] = rgba[i + 3]!;
  }
  return out;
}

function decodeImageViaFfmpeg(filePath: string): RgbaImage {
  const probe = spawnSync(
    'ffprobe',
    ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0:s=x', filePath],
    { encoding: 'utf8' },
  );
  if (probe.status !== 0) {
    throw new Error(`ffprobe failed on ${filePath}: ${probe.stderr}`);
  }
  const [wStr, hStr] = probe.stdout.trim().split('x');
  const width = Number(wStr);
  const height = Number(hStr);
  const raw = spawnSync(
    'ffmpeg',
    ['-v', 'error', '-i', filePath, '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'],
    { maxBuffer: 128 * 1024 * 1024 },
  );
  if (raw.status !== 0) {
    throw new Error(`ffmpeg decode failed on ${filePath}: ${raw.stderr?.toString('utf8') ?? ''}`);
  }
  return { width, height, rgba: new Uint8Array(raw.stdout) };
}

function cropRgba(img: RgbaImage, sx: number, sy: number, sw: number, sh: number): RgbaImage {
  const out = new Uint8Array(sw * sh * 4);
  for (let y = 0; y < sh; y++) {
    const srcOff = ((sy + y) * img.width + sx) * 4;
    const dstOff = y * sw * 4;
    out.set(img.rgba.subarray(srcOff, srcOff + sw * 4), dstOff);
  }
  return { width: sw, height: sh, rgba: out };
}

function encodeRgba(rgba: Uint8Array, width: number, height: number, outPath: string, format: 'png' | 'jpg'): number {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const codecArgs =
    format === 'png'
      ? ['-c:v', 'png', '-compression_level', '9']
      : ['-pix_fmt', 'yuvj420p', '-c:v', 'mjpeg', '-q:v', '5'];
  const ff = spawnSync(
    'ffmpeg',
    [
      '-y',
      '-v', 'error',
      '-f', 'rawvideo',
      '-pix_fmt', 'rgba',
      '-s', `${width}x${height}`,
      '-i', 'pipe:0',
      ...codecArgs,
      outPath,
    ],
    { input: Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength), maxBuffer: 128 * 1024 * 1024 },
  );
  if (ff.status !== 0) {
    throw new Error(`ffmpeg encode failed for ${outPath}: ${ff.stderr?.toString('utf8') ?? ''}`);
  }
  return fs.statSync(outPath).size;
}

interface PackItem {
  id: string;
  width: number;
  height: number;
  rgba: Uint8Array;
}

/** Shelf-packs variable-sized RGBA sprites with 1px transparent padding to prevent canvas bleeding. */
function shelfPack(
  items: PackItem[],
  sheetKey: string,
  maxWidth: number,
  padding = 2,
): { width: number; height: number; rgba: Uint8Array; rects: Record<string, SpriteRect> } {
  const sorted = [...items].sort((a, b) => b.height - a.height || b.width - a.width || a.id.localeCompare(b.id));
  const placements: Array<{ item: PackItem; x: number; y: number }> = [];
  let curX = padding;
  let curY = padding;
  let shelfH = 0;
  let usedW = 0;

  for (const item of sorted) {
    if (curX + item.width + padding > maxWidth && curX > padding) {
      curX = padding;
      curY += shelfH + padding;
      shelfH = 0;
    }
    placements.push({ item, x: curX, y: curY });
    usedW = Math.max(usedW, curX + item.width + padding);
    shelfH = Math.max(shelfH, item.height);
    curX += item.width + padding;
  }
  const width = Math.max(4, Math.ceil(usedW / 2) * 2);
  const height = Math.max(4, Math.ceil((curY + shelfH + padding) / 2) * 2);
  const canvas = new Uint8Array(width * height * 4);
  const rects: Record<string, SpriteRect> = {};

  for (const { item, x, y } of placements) {
    for (let py = 0; py < item.height; py++) {
      const srcOff = py * item.width * 4;
      const dstOff = ((y + py) * width + x) * 4;
      canvas.set(item.rgba.subarray(srcOff, srcOff + item.width * 4), dstOff);
    }
    rects[item.id] = { s: sheetKey, x, y, w: item.width, h: item.height };
  }
  return { width, height, rgba: canvas, rects };
}

function parsePoe1CategoryCoords(spritesLua: string, category: string): Record<string, { x: number; y: number; w: number; h: number }> {
  const marker = `["${category}"]=`;
  const idx = spritesLua.indexOf(marker);
  if (idx < 0) return {};
  const coordsIdx = spritesLua.indexOf('["coords"]=', idx);
  if (coordsIdx < 0) return {};
  const blockEnd = spritesLua.indexOf('\n            }', coordsIdx);
  const slice = spritesLua.slice(coordsIdx, blockEnd > coordsIdx ? blockEnd : coordsIdx + 200000);
  const re = /\["([^"]+)"\]=\s*\{\s*\["x"\]=\s*(\d+),\s*\["y"\]=\s*(\d+),\s*\["w"\]=\s*(\d+),\s*\["h"\]=\s*(\d+)\s*\}/g;
  const out: Record<string, { x: number; y: number; w: number; h: number }> = {};
  let m: RegExpExecArray | null;
  while ((m = re.exec(slice)) !== null) {
    out[m[1]!] = { x: Number(m[2]), y: Number(m[3]), w: Number(m[4]), h: Number(m[5]) };
  }
  return out;
}

function exportPoe1(): void {
  const treeVersion = '3_30';
  const treeDir = path.join(ORACLE_ROOT, '.cache/upstream-pob/src/TreeData', treeVersion);
  const spritesLua = fs.readFileSync(path.join(treeDir, 'sprites.lua'), 'utf8');
  const treeLua = fs.readFileSync(path.join(treeDir, 'tree.lua'), 'utf8');

  // Copy official PoE 1 skills sheets + frame sheet directly (compact & pixel-exact).
  const activeSheetRel = 'sprites/poe1-skills-active.jpg';
  const inactiveSheetRel = 'sprites/poe1-skills-inactive.jpg';
  const frameSheetRel = 'sprites/poe1-frames.png';
  const masterySheetRel = 'sprites/poe1-mastery.png';

  fs.mkdirSync(OUT_SPRITES, { recursive: true });
  fs.copyFileSync(path.join(treeDir, 'skills-3.jpg'), path.join(OUT_DATA, activeSheetRel));
  fs.copyFileSync(path.join(treeDir, 'skills-disabled-3.jpg'), path.join(OUT_DATA, inactiveSheetRel));
  fs.copyFileSync(path.join(treeDir, 'frame-3.png'), path.join(OUT_DATA, frameSheetRel));

  const normalActive = parsePoe1CategoryCoords(spritesLua, 'normalActive');
  const notableActive = parsePoe1CategoryCoords(spritesLua, 'notableActive');
  const keystoneActive = parsePoe1CategoryCoords(spritesLua, 'keystoneActive');
  const normalInactive = parsePoe1CategoryCoords(spritesLua, 'normalInactive');
  const notableInactive = parsePoe1CategoryCoords(spritesLua, 'notableInactive');
  const keystoneInactive = parsePoe1CategoryCoords(spritesLua, 'keystoneInactive');

  const frameCoords = parsePoe1CategoryCoords(spritesLua, 'frame');
  const ascCoords = parsePoe1CategoryCoords(spritesLua, 'ascendancy');
  const masteryInactiveCoords = parsePoe1CategoryCoords(spritesLua, 'masteryInactive');
  const masteryConnectedCoords = parsePoe1CategoryCoords(spritesLua, 'masteryConnected');
  const masterySelectedCoords = parsePoe1CategoryCoords(spritesLua, 'masteryActiveSelected');
  const masteryDefaultCoords = parsePoe1CategoryCoords(spritesLua, 'mastery');

  // Parse PoE 1 nodes from tree.lua (top-level `\n\t["nodes"] = {`).
  const nodesStart = treeLua.indexOf('\n\t["nodes"] = {');
  if (nodesStart < 0) throw new Error('Could not locate top-level ["nodes"] table in PoE 1 tree.lua');
  const nextTopSection = treeLua.slice(nodesStart + 16).search(/\n\t\["[a-zA-Z0-9_]+"\]\s*=\s*\{/);
  const nodesSlice =
    nextTopSection >= 0 ? treeLua.slice(nodesStart, nodesStart + 16 + nextTopSection) : treeLua.slice(nodesStart);

  const activeIcons: Record<string, SpriteRect> = {};
  const inactiveIcons: Record<string, SpriteRect> = {};
  const nodeIcons: Record<string, string> = {};
  const masteryIcons: Record<string, { i: string; c: string; a: string }> = {};
  const iconKeyToId = new Map<string, string>();
  let nextIconId = 0;

  // Track unique mastery sprites actually used by tree.lua so mastery atlas stays tiny.
  const usedMasteryIcons = new Map<string, { state: 'i' | 'c' | 'a'; path: string; rect: { x: number; y: number; w: number; h: number } }>();

  const registerSkillIcon = (
    iconPath: string,
    tier: 'normal' | 'notable' | 'keystone',
  ): string | undefined => {
    const compositeKey = `${tier}:${iconPath}`;
    const existing = iconKeyToId.get(compositeKey);
    if (existing !== undefined) return existing;

    const activeMaps =
      tier === 'keystone'
        ? [keystoneActive, notableActive, normalActive]
        : tier === 'notable'
          ? [notableActive, keystoneActive, normalActive]
          : [normalActive, notableActive, keystoneActive];
    const inactiveMaps =
      tier === 'keystone'
        ? [keystoneInactive, notableInactive, normalInactive]
        : tier === 'notable'
          ? [notableInactive, keystoneInactive, normalInactive]
          : [normalInactive, notableInactive, keystoneInactive];

    let aRect: { x: number; y: number; w: number; h: number } | undefined;
    for (const mp of activeMaps) {
      if (mp[iconPath]) {
        aRect = mp[iconPath];
        break;
      }
    }
    let iRect: { x: number; y: number; w: number; h: number } | undefined;
    for (const mp of inactiveMaps) {
      if (mp[iconPath]) {
        iRect = mp[iconPath];
        break;
      }
    }
    if (!aRect && !iRect) return undefined;
    const id = String(nextIconId++);
    iconKeyToId.set(compositeKey, id);
    if (aRect) activeIcons[id] = { s: 'active', ...aRect };
    if (iRect) inactiveIcons[id] = { s: 'inactive', ...iRect };
    else if (aRect) inactiveIcons[id] = { s: 'active', ...aRect };
    if (!aRect && iRect) activeIcons[id] = { s: 'inactive', ...iRect };
    return id;
  };

  // Split tree.lua node blocks cleanly by tab indentation (`\n\t\t[12345] = {` or `\n\t\t["12345"] = {`).
  const nodeHeaderRe = /\n\t\t\[(?:"(\d+)"|(\d+))\]\s*=\s*\{/g;
  const headerMatches: Array<{ id: string; start: number }> = [];
  let hm: RegExpExecArray | null;
  while ((hm = nodeHeaderRe.exec(nodesSlice)) !== null) {
    headerMatches.push({ id: (hm[1] ?? hm[2])!, start: hm.index });
  }

  let matchedSkillNodes = 0;
  let matchedMasteryNodes = 0;
  for (let idx = 0; idx < headerMatches.length; idx++) {
    const cur = headerMatches[idx]!;
    const end = idx + 1 < headerMatches.length ? headerMatches[idx + 1]!.start : nodesSlice.length;
    const block = nodesSlice.slice(cur.start, end);
    const skillMatch = block.match(/\["skill"\]\s*=\s*(\d+)/);
    const skillId = skillMatch ? skillMatch[1]! : cur.id;
    const isMastery = /\["isMastery"\]\s*=\s*true/.test(block);
    const isKeystone = /\["isKeystone"\]\s*=\s*true/.test(block);
    const isNotable = /\["isNotable"\]\s*=\s*true/.test(block);

    if (isMastery) {
      const inactPath =
        block.match(/\["inactiveIcon"\]\s*=\s*"([^"]+)"/)?.[1] ?? block.match(/\["icon"\]\s*=\s*"([^"]+)"/)?.[1];
      const actPath = block.match(/\["activeIcon"\]\s*=\s*"([^"]+)"/)?.[1] ?? inactPath;
      if (inactPath && actPath) {
        const iRect = masteryInactiveCoords[inactPath] ?? masteryDefaultCoords[inactPath];
        const cRect = masteryConnectedCoords[inactPath] ?? masteryDefaultCoords[inactPath] ?? iRect;
        const aRect = masterySelectedCoords[actPath] ?? masteryDefaultCoords[actPath] ?? cRect;
        if (iRect && cRect && aRect) {
          const iKey = `mi:${inactPath}`;
          const cKey = `mc:${inactPath}`;
          const aKey = `ma:${actPath}`;
          usedMasteryIcons.set(iKey, { state: 'i', path: inactPath, rect: iRect });
          usedMasteryIcons.set(cKey, { state: 'c', path: inactPath, rect: cRect });
          usedMasteryIcons.set(aKey, { state: 'a', path: actPath, rect: aRect });
          masteryIcons[skillId] = { i: iKey, c: cKey, a: aKey };
          matchedMasteryNodes++;
        }
      }
      continue;
    }

    const iconPath = block.match(/\["icon"\]\s*=\s*"([^"]+)"/)?.[1];
    if (!iconPath) continue;
    const tier = isKeystone ? 'keystone' : isNotable ? 'notable' : 'normal';
    const iconId = registerSkillIcon(iconPath, tier);
    if (iconId !== undefined) {
      nodeIcons[skillId] = iconId;
      matchedSkillNodes++;
    }
  }

  // Pack ONLY the used PoE 1 mastery icons into a single compact 64x64 sprite sheet.
  const mInactiveImg = decodeImageViaFfmpeg(path.join(treeDir, 'mastery-disabled-3.png'));
  const mConnectedImg = decodeImageViaFfmpeg(path.join(treeDir, 'mastery-connected-3.png'));
  const mSelectedImg = decodeImageViaFfmpeg(path.join(treeDir, 'mastery-active-selected-3.png'));
  const mDefaultImg = decodeImageViaFfmpeg(path.join(treeDir, 'mastery-3.png'));

  const masteryPackItems: PackItem[] = [];
  const masteryKeyToShortId = new Map<string, string>();
  const masteryTargetSize = 56;
  for (const [mKey, info] of usedMasteryIcons.entries()) {
    const srcSheet =
      info.state === 'i'
        ? (masteryInactiveCoords[info.path] ? mInactiveImg : mDefaultImg)
        : info.state === 'c'
          ? (masteryConnectedCoords[info.path] ? mConnectedImg : mDefaultImg)
          : (masterySelectedCoords[info.path] ? mSelectedImg : mDefaultImg);
    const cropped = cropRgba(srcSheet, info.rect.x, info.rect.y, info.rect.w, info.rect.h);
    const resized = resizeBilinear(cropped.rgba, cropped.width, cropped.height, masteryTargetSize, masteryTargetSize);
    const shortId = `m${masteryKeyToShortId.size}`;
    masteryKeyToShortId.set(mKey, shortId);
    masteryPackItems.push({ id: shortId, width: masteryTargetSize, height: masteryTargetSize, rgba: resized });
  }
  const masteryPacked = shelfPack(masteryPackItems, 'mastery', 1024, 1);
  const masteryBytes = encodeRgba(
    masteryPacked.rgba,
    masteryPacked.width,
    masteryPacked.height,
    path.join(OUT_DATA, masterySheetRel),
    'png',
  );
  // Register mastery sprites into activeIcons/inactiveIcons and remap masteryIcons to short IDs.
  for (const [shortId, rect] of Object.entries(masteryPacked.rects)) {
    activeIcons[shortId] = rect;
    inactiveIcons[shortId] = rect;
  }
  for (const [nodeId, entry] of Object.entries(masteryIcons)) {
    masteryIcons[nodeId] = {
      i: masteryKeyToShortId.get(entry.i)!,
      c: masteryKeyToShortId.get(entry.c)!,
      a: masteryKeyToShortId.get(entry.a)!,
    };
  }

  // Official PoE 1 3-state frames from frame-3.png + poe1-ascendancy.webp (already in /data/).
  const frames: Record<string, SpriteRect> = {};
  const addFrame = (semanticKey: string, sheetKey: string, rect?: { x: number; y: number; w: number; h: number }) => {
    if (rect) frames[semanticKey] = { s: sheetKey, ...rect };
  };
  addFrame('normal_unallocated', 'frames', frameCoords['PSSkillFrame']);
  addFrame('normal_canAllocate', 'frames', frameCoords['PSSkillFrameHighlighted']);
  addFrame('normal_allocated', 'frames', frameCoords['PSSkillFrameActive']);
  addFrame('notable_unallocated', 'frames', frameCoords['NotableFrameUnallocated']);
  addFrame('notable_canAllocate', 'frames', frameCoords['NotableFrameCanAllocate']);
  addFrame('notable_allocated', 'frames', frameCoords['NotableFrameAllocated']);
  addFrame('keystone_unallocated', 'frames', frameCoords['KeystoneFrameUnallocated']);
  addFrame('keystone_canAllocate', 'frames', frameCoords['KeystoneFrameCanAllocate']);
  addFrame('keystone_allocated', 'frames', frameCoords['KeystoneFrameAllocated']);
  addFrame('jewel_unallocated', 'frames', frameCoords['JewelFrameUnallocated']);
  addFrame('jewel_canAllocate', 'frames', frameCoords['JewelFrameCanAllocate']);
  addFrame('jewel_allocated', 'frames', frameCoords['JewelFrameAllocated']);
  addFrame('clusterJewel_unallocated', 'frames', frameCoords['JewelSocketAltNormal']);
  addFrame('clusterJewel_canAllocate', 'frames', frameCoords['JewelSocketAltCanAllocate']);
  addFrame('clusterJewel_allocated', 'frames', frameCoords['JewelSocketAltActive']);
  addFrame('blightedNotable_unallocated', 'frames', frameCoords['BlightedNotableFrameUnallocated']);
  addFrame('blightedNotable_canAllocate', 'frames', frameCoords['BlightedNotableFrameCanAllocate']);
  addFrame('blightedNotable_allocated', 'frames', frameCoords['BlightedNotableFrameAllocated']);
  addFrame('ascSmall_unallocated', 'ascFrames', ascCoords['AscendancyFrameSmallNormal']);
  addFrame('ascSmall_canAllocate', 'ascFrames', ascCoords['AscendancyFrameSmallCanAllocate']);
  addFrame('ascSmall_allocated', 'ascFrames', ascCoords['AscendancyFrameSmallAllocated']);
  addFrame('ascLarge_unallocated', 'ascFrames', ascCoords['AscendancyFrameLargeNormal']);
  addFrame('ascLarge_canAllocate', 'ascFrames', ascCoords['AscendancyFrameLargeCanAllocate']);
  addFrame('ascLarge_allocated', 'ascFrames', ascCoords['AscendancyFrameLargeAllocated']);

  // Official PoE 1 Blight Oil bottle icons from TreeData/*Oil.png (40x40 RGBA atlas).
  const poe1OilDir = path.join(ORACLE_ROOT, '.cache/upstream-pob/src/TreeData');
  const poe1OilSheetRel = 'sprites/poe1-oils.png';
  const poe1OilNames = [
    'ClearOil', 'SepiaOil', 'AmberOil', 'VerdantOil', 'TealOil', 'AzureOil', 'IndigoOil',
    'VioletOil', 'CrimsonOil', 'BlackOil', 'OpalescentOil', 'SilverOil', 'GoldenOil', 'PrismaticOil',
  ];
  const poe1OilItems: PackItem[] = [];
  for (const oilName of poe1OilNames) {
    const filePath = path.join(poe1OilDir, `${oilName}.png`);
    if (!fs.existsSync(filePath)) continue;
    const img = decodeImageViaFfmpeg(filePath);
    const resized = resizeBilinear(img.rgba, img.width, img.height, 40, 40);
    poe1OilItems.push({ id: oilName, width: 40, height: 40, rgba: resized });
  }
  const poe1OilsPacked = shelfPack(poe1OilItems, 'oils', 640, 2);
  const poe1OilsBytes = encodeRgba(
    poe1OilsPacked.rgba,
    poe1OilsPacked.width,
    poe1OilsPacked.height,
    path.join(OUT_DATA, poe1OilSheetRel),
    'png',
  );

  const manifest: TreeNodeSpriteManifest = {
    schemaVersion: 1,
    game: 'poe1',
    treeVersion,
    sheets: {
      active: activeSheetRel,
      inactive: inactiveSheetRel,
      frames: frameSheetRel,
      ascFrames: 'poe1-ascendancy.webp',
      mastery: masterySheetRel,
      oils: poe1OilSheetRel,
    },
    activeIcons,
    inactiveIcons,
    nodeIcons,
    masteryIcons,
    frames,
    oilArt: poe1OilsPacked.rects,
    oilSheetSize: { w: poe1OilsPacked.width, h: poe1OilsPacked.height },
  };

  const manifestPath = path.join(OUT_SPRITES, 'poe1-tree-sprites.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));

  console.log(`PoE 1 (${treeVersion}) sprite export complete:`);
  console.log(`  skills active:   ${(fs.statSync(path.join(OUT_DATA, activeSheetRel)).size / 1024).toFixed(1)} kB`);
  console.log(`  skills inactive: ${(fs.statSync(path.join(OUT_DATA, inactiveSheetRel)).size / 1024).toFixed(1)} kB`);
  console.log(`  frames:          ${(fs.statSync(path.join(OUT_DATA, frameSheetRel)).size / 1024).toFixed(1)} kB (${Object.keys(frames).length} frames)`);
  console.log(`  mastery:         ${(masteryBytes / 1024).toFixed(1)} kB (${masteryPackItems.length} sprites, ${matchedMasteryNodes} mastery nodes)`);
  console.log(`  oils:            ${(poe1OilsBytes / 1024).toFixed(1)} kB (${poe1OilItems.length} oil icons)`);
  console.log(`  manifest:        ${(fs.statSync(manifestPath).size / 1024).toFixed(1)} kB (${matchedSkillNodes} skill nodes mapped)`);
}

function readBc1Sheet(filePath: string, entries: Record<string, number | number[]>): Map<string, RgbaImage> {
  const buf = zlib.zstdDecompressSync(fs.readFileSync(filePath));
  const height = buf.readUInt32LE(12);
  const width = buf.readUInt32LE(16);
  const fourCC = buf.subarray(84, 88).toString('ascii');
  const hdrLen = fourCC === 'DX10' ? 148 : 128;
  const arraySize = fourCC === 'DX10' ? buf.readUInt32LE(140) : 1;
  const perSlice = (buf.length - hdrLen) / arraySize;
  const mip0Bytes = Math.ceil(width / 4) * Math.ceil(height / 4) * 8;
  const out = new Map<string, RgbaImage>();
  for (const [key, sliceIdx] of Object.entries(entries)) {
    if (typeof sliceIdx !== 'number' || sliceIdx < 1 || sliceIdx > arraySize) continue;
    const start = hdrLen + (sliceIdx - 1) * perSlice;
    const rgba = decodeBc1ToRgba(buf.subarray(start, start + mip0Bytes), width, height);
    out.set(key, { width, height, rgba });
  }
  return out;
}

function readRgbaDdsSheet(filePath: string, entries: Record<string, number | number[]>): Map<string, RgbaImage> {
  const buf = zlib.zstdDecompressSync(fs.readFileSync(filePath));
  const height = buf.readUInt32LE(12);
  const width = buf.readUInt32LE(16);
  const fourCC = buf.subarray(84, 88).toString('ascii');
  const hdrLen = fourCC === 'DX10' ? 148 : 128;
  const arraySize = fourCC === 'DX10' ? buf.readUInt32LE(140) : 1;
  const perSlice = (buf.length - hdrLen) / arraySize;
  const mip0Bytes = width * height * 4;
  const out = new Map<string, RgbaImage>();
  for (const [key, sliceIdx] of Object.entries(entries)) {
    if (typeof sliceIdx !== 'number' || sliceIdx < 1 || sliceIdx > arraySize) continue;
    const start = hdrLen + (sliceIdx - 1) * perSlice;
    out.set(key, { width, height, rgba: new Uint8Array(buf.subarray(start, start + mip0Bytes)) });
  }
  return out;
}

export function validateBc7Crop(
  key: string,
  crop: readonly [number, number, number, number],
  sheetWidth: number,
  sheetHeight: number,
): void {
  const [cx, cy, cw, ch] = crop;
  if (
    !Number.isSafeInteger(cx) ||
    !Number.isSafeInteger(cy) ||
    !Number.isSafeInteger(cw) ||
    !Number.isSafeInteger(ch) ||
    cx < 0 ||
    cy < 0 ||
    cw <= 0 ||
    ch <= 0 ||
    cx + cw > sheetWidth ||
    cy + ch > sheetHeight
  ) {
    throw new Error(
      `Invalid BC7 crop [${cx}, ${cy}, ${cw}, ${ch}] for ${key} within ${sheetWidth}x${sheetHeight}`,
    );
  }
}

function validateDdsCoordEntry(
  sheetFile: string,
  key: string,
  rawEntry: number | number[] | undefined,
): void {
  const dimMatch = sheetFile.match(/_(\d+)_(\d+)_BC7\.dds\.zst$/i);
  const maxW = dimMatch ? Number(dimMatch[1]) : undefined;
  const maxH = dimMatch ? Number(dimMatch[2]) : undefined;
  if (typeof rawEntry === 'number') {
    if (!Number.isSafeInteger(rawEntry) || rawEntry < 1) {
      throw new Error(`Invalid BC7 slice index ${String(rawEntry)} for ${key} in ${sheetFile}`);
    }
    return;
  }
  if (Array.isArray(rawEntry) && rawEntry.length >= 5) {
    const [cx, cy, cw, ch, sliceIdx] = rawEntry;
    if (typeof sliceIdx !== 'number' || !Number.isSafeInteger(sliceIdx) || sliceIdx < 1) {
      throw new Error(`Invalid BC7 slice index ${String(sliceIdx)} for ${key} in ${sheetFile}`);
    }
    if (
      typeof cx !== 'number' ||
      typeof cy !== 'number' ||
      typeof cw !== 'number' ||
      typeof ch !== 'number'
    ) {
      throw new Error(`Invalid BC7 crop coordinates for ${key} in ${sheetFile}`);
    }
    validateBc7Crop(key, [cx, cy, cw, ch], maxW ?? Number.MAX_SAFE_INTEGER, maxH ?? Number.MAX_SAFE_INTEGER);
    return;
  }
  throw new Error(`Invalid BC7 ddsCoords entry for ${key} in ${sheetFile}`);
}

function readBc7Sheet(
  filePath: string,
  entries: Record<string, number | number[]>,
  wantedKeys: string[],
  tmpDir: string,
): Map<string, RgbaImage> {
  const buf = zlib.zstdDecompressSync(fs.readFileSync(filePath));
  const height = buf.readUInt32LE(12);
  const width = buf.readUInt32LE(16);
  const arraySize = buf.readUInt32LE(140);
  const perSlice = (buf.length - 148) / arraySize;
  const mip0Bytes = Math.ceil(width / 4) * Math.ceil(height / 4) * 16;
  const hdr = Buffer.from(buf.subarray(0, 148));
  hdr.writeUInt32LE(1, 28); // mipCount = 1
  hdr.writeUInt32LE(1, 140); // arraySize = 1

  const out = new Map<string, RgbaImage>();
  const tmpDds = path.join(tmpDir, 'slice.dds');
  const tmpPng = path.join(tmpDir, 'slice.png');

  for (const key of wantedKeys) {
    const rawEntry = entries[key];
    let sliceIdx: number | undefined;
    let crop: [number, number, number, number] | null = null;
    if (typeof rawEntry === 'number') {
      sliceIdx = rawEntry;
    } else if (Array.isArray(rawEntry) && rawEntry.length >= 5) {
      crop = [rawEntry[0]!, rawEntry[1]!, rawEntry[2]!, rawEntry[3]!];
      sliceIdx = rawEntry[4]!;
    }
    if (typeof sliceIdx !== 'number' || !Number.isSafeInteger(sliceIdx) || sliceIdx < 1 || sliceIdx > arraySize) continue;
    if (crop) {
      validateBc7Crop(key, crop, width, height);
    }
    const start = 148 + (sliceIdx - 1) * perSlice;
    fs.writeFileSync(tmpDds, Buffer.concat([hdr, buf.subarray(start, start + mip0Bytes)]));
    execFileSync('sips', ['-s', 'format', 'png', tmpDds, '--out', tmpPng], { stdio: 'ignore' });
    let decoded = decodeImageViaFfmpeg(tmpPng);
    if (crop) {
      validateBc7Crop(key, crop, decoded.width, decoded.height);
      const [cx, cy, cw, ch] = crop;
      decoded = cropRgba(decoded, cx, cy, cw, ch);
    }
    out.set(key, decoded);
  }
  return out;
}

interface RawPoe2Tree {
  nodes: Record<string, {
    skill?: number;
    icon?: string;
    isNotable?: boolean;
    isKeystone?: boolean;
    isQuestReward?: boolean;
    ascendancyName?: string;
    options?: Array<{ effectId?: number; icon?: string }>;
  }>;
  ddsCoords: Record<string, Record<string, number | number[]>>;
}

interface QuestRewardExportPlan {
  skillsSheet: string;
  discsSheet: string;
  numbersSheet: string;
  icons: string[];
  discs: Record<string, string>;
  numbers: string[];
  nextQuestNodeIcons: Record<string, string>;
  nextVariantEffectIcons: Record<string, string>;
}

const QUEST_REWARD_BASE = 'art/textures/interface/2d/2dart/uiimages/ingame/passivetree/';
const QUEST_REWARD_SKILLS_SHEET = 'skills_168_168_BC7.dds.zst';
const QUEST_REWARD_DISCS_SHEET = 'group-background_188_188_BC7.dds.zst';
const QUEST_REWARD_NUMBERS_SHEET = 'group-background_108_108_BC7.dds.zst';

function validatePoe2QuestRewardTree(rawTree: RawPoe2Tree): QuestRewardExportPlan {
  const rewardNodes = Object.values(rawTree.nodes ?? {}).filter((node) => Boolean(node?.isQuestReward));
  if (rewardNodes.length === 0) {
    throw new Error('Upstream PoE 2 1_0 tree.json contains zero isQuestReward nodes');
  }
  const ddsCoords = rawTree.ddsCoords ?? {};
  const skillsCoords = ddsCoords[QUEST_REWARD_SKILLS_SHEET];
  if (!skillsCoords) {
    throw new Error(`Missing ddsCoords entry for ${QUEST_REWARD_SKILLS_SHEET}`);
  }
  const icons = Object.keys(skillsCoords).filter((key) => key.startsWith(QUEST_REWARD_BASE + 'bonusicons/')).sort();
  if (icons.length !== 24) {
    throw new Error(`Expected 24 quest icons, got ${icons.length}`);
  }
  for (const key of icons) {
    validateDdsCoordEntry(QUEST_REWARD_SKILLS_SHEET, key, skillsCoords[key]);
  }
  const discs = {
    quest_allocated: QUEST_REWARD_BASE + 'bonusbgbuttonhover.dds',
    quest_canAllocate: QUEST_REWARD_BASE + 'bonusbgbuttonnormal.dds',
    quest_unallocated: QUEST_REWARD_BASE + 'bonusbg.dds',
  };
  const discCoords = ddsCoords[QUEST_REWARD_DISCS_SHEET];
  if (!discCoords) {
    throw new Error(`Missing ddsCoords entry for ${QUEST_REWARD_DISCS_SHEET}`);
  }
  for (const key of Object.values(discs)) {
    if (discCoords[key] === undefined) {
      throw new Error(`Missing quest disc coord ${key} in ${QUEST_REWARD_DISCS_SHEET}`);
    }
    validateDdsCoordEntry(QUEST_REWARD_DISCS_SHEET, key, discCoords[key]);
  }
  const numbers = ['1', '2', '3'];
  const numberCoords = ddsCoords[QUEST_REWARD_NUMBERS_SHEET];
  if (!numberCoords) {
    throw new Error(`Missing ddsCoords entry for ${QUEST_REWARD_NUMBERS_SHEET}`);
  }
  for (const n of numbers) {
    const badgeKey = 'GoldenNumber' + n;
    if (numberCoords[badgeKey] === undefined) {
      throw new Error(`Missing quest choice badge ${badgeKey} in ${QUEST_REWARD_NUMBERS_SHEET}`);
    }
    validateDdsCoordEntry(QUEST_REWARD_NUMBERS_SHEET, badgeKey, numberCoords[badgeKey]);
  }

  const iconIds = new Map<string, string>();
  for (const [index, key] of icons.entries()) {
    iconIds.set(key.toLowerCase(), `qr_${index}`);
  }
  const iconId = (key: string | undefined) => {
    const id = typeof key === 'string' ? iconIds.get(key.toLowerCase()) : undefined;
    if (!id) throw new Error(`Unknown quest icon ${String(key)}`);
    return id;
  };
  const nextVariantEffectIcons: Record<string, string> = {};
  const nextQuestNodeIcons: Record<string, string> = {};
  for (const node of rewardNodes) {
    if (typeof node.skill !== 'number' || !Number.isSafeInteger(node.skill)) {
      throw new Error(`Invalid quest reward node skill ID: ${String(node.skill)}`);
    }
    nextQuestNodeIcons[String(node.skill)] = iconId(node.icon);
    for (const option of node.options ?? []) {
      if (!option || typeof option.effectId !== 'number' || !Number.isSafeInteger(option.effectId)) {
        throw new Error(`Invalid quest option effectId on node ${node.skill}: ${String(option?.effectId)}`);
      }
      nextVariantEffectIcons[String(option.effectId)] = iconId(option.icon);
    }
  }
  if (Object.keys(nextVariantEffectIcons).length === 0) {
    throw new Error('Upstream PoE 2 1_0 tree.json contains zero quest reward variant options');
  }
  return {
    skillsSheet: QUEST_REWARD_SKILLS_SHEET,
    discsSheet: QUEST_REWARD_DISCS_SHEET,
    numbersSheet: QUEST_REWARD_NUMBERS_SHEET,
    icons,
    discs,
    numbers,
    nextQuestNodeIcons,
    nextVariantEffectIcons,
  };
}

function packPoe2QuestRewards(treeDir: string, rawTree: RawPoe2Tree, plan: QuestRewardExportPlan, tmpDir: string) {
  const items: PackItem[] = [];
  const packSheet = (file: string, keys: string[], size: number) => {
    const coords = rawTree.ddsCoords[file];
    if (!coords) throw new Error(`Missing ddsCoords entry for ${file}`);
    const images = readBc7Sheet(path.join(treeDir, file), coords, keys, tmpDir);
    for (const id of keys) {
      const img = images.get(id);
      if (!img) throw new Error(`Missing quest sprite ${id} in ${file}`);
      const rgba = resizeBilinear(img.rgba, img.width, img.height, size, size);
      items.push({ id, width: size, height: size, rgba });
    }
  };

  packSheet(plan.skillsSheet, plan.icons, 72);
  // The disabled BC7 sheet is identical. Dim RGB only so the disc shows through.
  items.push(...items.map((item) => ({ ...item, id: 'dim:' + item.id, rgba: desaturateAndDim(item.rgba) })));
  packSheet(plan.discsSheet, Object.values(plan.discs), 84);
  packSheet(plan.numbersSheet, plan.numbers.map((n) => 'GoldenNumber' + n), 48);

  return { itemsCount: items.length, packed: shelfPack(items, 'questRewards', 640) };
}

function applyPoe2QuestRewards(
  manifest: TreeNodeSpriteManifest,
  plan: QuestRewardExportPlan,
  packed: ReturnType<typeof shelfPack>,
  stageSheetPath: string,
): number {
  for (const [index, key] of plan.icons.entries()) {
    const id = `qr_${index}`;
    manifest.activeIcons[id] = packed.rects[key]!;
    manifest.inactiveIcons[id] = packed.rects['dim:' + key]!;
  }
  Object.assign(manifest.nodeIcons, plan.nextQuestNodeIcons);
  manifest.variantEffectIcons = plan.nextVariantEffectIcons;
  for (const [key, disc] of Object.entries(plan.discs)) manifest.frames[key] = packed.rects[disc]!;
  manifest.frames.questChoice_unallocated = manifest.frames.quest_canAllocate!;
  manifest.questChoiceNumbers = Object.fromEntries(plan.numbers.map((n) => [n, packed.rects['GoldenNumber' + n]!]));
  manifest.sheets.questRewards = 'sprites/poe2-quest-rewards.png';
  return encodeRgba(packed.rgba, packed.width, packed.height, stageSheetPath, 'png');
}

/**
 * Stages encoded sheets and manifest JSON inside a sibling temporary directory on the same
 * filesystem, backs up any replaced targets via copy-on-write, and rolls back completed
 * renames if any move fails.
 */
export function publishStagedSpriteOutputs<T>(
  outSpritesDir: string,
  stage: (stageDir: string) => { moves: Array<{ stagedPath: string; finalPath: string }>; result: T },
  options?: { renameSync?: typeof fs.renameSync },
): T {
  const rename = options?.renameSync ?? fs.renameSync;
  fs.mkdirSync(outSpritesDir, { recursive: true });
  const stageDir = fs.mkdtempSync(path.join(outSpritesDir, '.stage-'));
  const committed: Array<{ finalPath: string; backupPath: string | null }> = [];
  try {
    const { moves, result } = stage(stageDir);
    for (let index = 0; index < moves.length; index++) {
      const { stagedPath, finalPath } = moves[index]!;
      let backupPath: string | null = null;
      if (fs.existsSync(finalPath)) {
        backupPath = path.join(stageDir, `.backup-${index}-${path.basename(finalPath)}`);
        fs.copyFileSync(finalPath, backupPath);
      }
      rename(stagedPath, finalPath);
      committed.push({ finalPath, backupPath });
    }
    return result;
  } catch (error) {
    for (let index = committed.length - 1; index >= 0; index--) {
      const entry = committed[index]!;
      try {
        if (entry.backupPath && fs.existsSync(entry.backupPath)) {
          fs.renameSync(entry.backupPath, entry.finalPath);
        } else {
          fs.rmSync(entry.finalPath, { force: true });
        }
      } catch {
        // Best-effort rollback of earlier moves so the original failure is preserved.
      }
    }
    throw error;
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

export function exportPoe2(options?: {
  oracleRoot?: string;
  outDataDir?: string;
  includeQuestRewards?: boolean;
}): void {
  const oracleRoot = options?.oracleRoot ? path.resolve(options.oracleRoot) : ORACLE_ROOT;
  const outDataDir = options?.outDataDir ? path.resolve(options.outDataDir) : OUT_DATA;
  const includeQuestRewards = options?.includeQuestRewards ?? true;
  const outSpritesDir = path.join(outDataDir, 'sprites');
  const treeVersion = '1_0';
  const legacyVersion = '0_5';
  const treeDir = path.join(oracleRoot, '.cache/upstream-pob2/src/TreeData', treeVersion);
  const legacyDir = path.join(oracleRoot, '.cache/upstream-pob2/src/TreeData', legacyVersion);
  const treeJson = JSON.parse(fs.readFileSync(path.join(treeDir, 'tree.json'), 'utf8')) as RawPoe2Tree;
  // Fail fast on malformed 1_0 quest reward metadata before touching any published sheets or manifest.
  const questPlan = includeQuestRewards ? validatePoe2QuestRewardTree(treeJson) : null;
  const legacyTreeJson = fs.existsSync(path.join(legacyDir, 'tree.json'))
    ? (JSON.parse(fs.readFileSync(path.join(legacyDir, 'tree.json'), 'utf8')) as RawPoe2Tree)
    : null;

  // 1. Decode active & disabled PoE 2 BC1 skill icon sheets (1_0 first, plus any 0_5-only icons).
  const activePairs: Array<{ active: string; disabled?: string; cellSize: number }> = [
    { active: 'skills_128_128_BC1.dds.zst', disabled: 'skills-disabled_128_128_BC1.dds.zst', cellSize: 64 },
    { active: 'skills_172_172_BC1.dds.zst', disabled: 'skills-disabled_172_172_BC1.dds.zst', cellSize: 64 },
    { active: 'skills_176_176_BC1.dds.zst', disabled: 'skills-disabled_176_176_BC1.dds.zst', cellSize: 64 },
    { active: 'legion_128_128_BC1.dds.zst', cellSize: 64 },
    { active: 'skills_64_64_BC1.dds.zst', disabled: 'skills-disabled_64_64_BC1.dds.zst', cellSize: 44 },
    { active: 'legion_64_64_BC1.dds.zst', cellSize: 44 },
  ];

  const activePackItems: PackItem[] = [];
  const inactivePackItems: PackItem[] = [];
  const iconKeyToId = new Map<string, string>();
  let nextId = 0;

  const packBc1Version = (srcDir: string, srcTree: RawPoe2Tree) => {
    for (const spec of activePairs) {
      const activePath = path.join(srcDir, spec.active);
      if (!fs.existsSync(activePath)) continue;
      const activeMap = readBc1Sheet(activePath, srcTree.ddsCoords[spec.active] ?? {});
      const disabledMap =
        spec.disabled && fs.existsSync(path.join(srcDir, spec.disabled))
          ? readBc1Sheet(path.join(srcDir, spec.disabled), srcTree.ddsCoords[spec.disabled] ?? {})
          : new Map<string, RgbaImage>();

      for (const [iconKey, img] of activeMap.entries()) {
        const normKey = iconKey.toLowerCase();
        if (iconKeyToId.has(normKey)) continue;
        const id = String(nextId++);
        iconKeyToId.set(normKey, id);
        const actResized = resizeBilinear(img.rgba, img.width, img.height, spec.cellSize, spec.cellSize);
        activePackItems.push({ id, width: spec.cellSize, height: spec.cellSize, rgba: actResized });

        const disImg = disabledMap.get(iconKey);
        const disResized = disImg
          ? resizeBilinear(disImg.rgba, disImg.width, disImg.height, spec.cellSize, spec.cellSize)
          : desaturateAndDim(actResized);
        inactivePackItems.push({ id, width: spec.cellSize, height: spec.cellSize, rgba: disResized });
      }
    }
  };
  packBc1Version(treeDir, treeJson);
  if (legacyTreeJson) packBc1Version(legacyDir, legacyTreeJson);

  const activeSheetRel = 'sprites/poe2-skills-active.jpg';
  const inactiveSheetRel = 'sprites/poe2-skills-inactive.jpg';
  const framesSheetRel = 'sprites/poe2-frames.png';

  const activePacked = shelfPack(activePackItems, 'active', 1536, 0);
  const inactivePacked = shelfPack(inactivePackItems, 'inactive', 1536, 0);

  // Map every PoE 2 1_0 node skill ID -> short icon ID, plus 0_5 version delta for reused IDs.
  const nodeIcons: Record<string, string> = {};
  let totalWithIcon = 0;
  let matchedNodes = 0;
  for (const node of Object.values(treeJson.nodes)) {
    if (!node || typeof node.skill !== 'number' || !node.icon) continue;
    totalWithIcon++;
    const iconId = iconKeyToId.get(node.icon.toLowerCase());
    if (iconId !== undefined) {
      nodeIcons[String(node.skill)] = iconId;
      matchedNodes++;
    }
  }
  const versionNodeIcons: Record<string, Record<string, string>> = {};
  if (legacyTreeJson) {
    const legacyDelta: Record<string, string> = {};
    for (const node of Object.values(legacyTreeJson.nodes)) {
      if (!node || typeof node.skill !== 'number' || !node.icon) continue;
      const iconId = iconKeyToId.get(node.icon.toLowerCase());
      if (iconId !== undefined && nodeIcons[String(node.skill)] !== iconId) {
        legacyDelta[String(node.skill)] = iconId;
      }
    }
    if (Object.keys(legacyDelta).length > 0) versionNodeIcons[legacyVersion] = legacyDelta;
  }

  // 2. Decode PoE 2 official BC7 node frames + deduplicated Ascendancy frames + socketed jewel art.
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webpob-poe2-frames-'));
  try {
    const framePackItems: PackItem[] = [];
    const hashToPackId = new Map<string, string>();
    const semanticToPackId = new Map<string, string>();
    const jewelToPackId = new Map<string, string>();

    const registerDeduplicated = (
      img: RgbaImage,
      targetW: number,
      targetH: number,
      mapTarget: Map<string, string>,
      semanticKey: string,
    ) => {
      const resized = resizeBilinear(img.rgba, img.width, img.height, targetW, targetH);
      const hash = createHash('sha256').update(resized).digest('hex').slice(0, 16);
      let packId = hashToPackId.get(hash);
      if (!packId) {
        packId = `f${hashToPackId.size}`;
        hashToPackId.set(hash, packId);
        framePackItems.push({ id: packId, width: targetW, height: targetH, rgba: resized });
      }
      mapTarget.set(semanticKey, packId);
    };

    // Normal 3-state frames (112x112 -> 72x72)
    const normalSheet = 'group-background_112_112_BC7.dds.zst';
    const normalImgs = readBc7Sheet(
      path.join(treeDir, normalSheet),
      treeJson.ddsCoords[normalSheet] ?? {},
      ['PSSkillFrame', 'PSSkillFrameHighlighted', 'PSSkillFrameActive'],
      tmpDir,
    );
    if (normalImgs.has('PSSkillFrame')) registerDeduplicated(normalImgs.get('PSSkillFrame')!, 72, 72, semanticToPackId, 'normal_unallocated');
    if (normalImgs.has('PSSkillFrameHighlighted')) registerDeduplicated(normalImgs.get('PSSkillFrameHighlighted')!, 72, 72, semanticToPackId, 'normal_canAllocate');
    if (normalImgs.has('PSSkillFrameActive')) registerDeduplicated(normalImgs.get('PSSkillFrameActive')!, 72, 72, semanticToPackId, 'normal_allocated');

    // Notable + Jewel 3-state frames (160x164 -> 96x98)
    const notableSheet = 'group-background_160_164_BC7.dds.zst';
    const notableImgs = readBc7Sheet(
      path.join(treeDir, notableSheet),
      treeJson.ddsCoords[notableSheet] ?? {},
      [
        'NotableFrameUnallocated', 'NotableFrameCanAllocate', 'NotableFrameAllocated',
        'JewelFrameUnallocated', 'JewelFrameCanAllocate', 'JewelFrameAllocated',
      ],
      tmpDir,
    );
    for (const [rawKey, semKey] of [
      ['NotableFrameUnallocated', 'notable_unallocated'],
      ['NotableFrameCanAllocate', 'notable_canAllocate'],
      ['NotableFrameAllocated', 'notable_allocated'],
      ['JewelFrameUnallocated', 'jewel_unallocated'],
      ['JewelFrameCanAllocate', 'jewel_canAllocate'],
      ['JewelFrameAllocated', 'jewel_allocated'],
    ] as const) {
      if (notableImgs.has(rawKey)) registerDeduplicated(notableImgs.get(rawKey)!, 96, 98, semanticToPackId, semKey);
    }

    // Keystone 3-state frames (228x232 -> 128x130)
    const keystoneSheet = 'group-background_228_232_BC7.dds.zst';
    const keystoneImgs = readBc7Sheet(
      path.join(treeDir, keystoneSheet),
      treeJson.ddsCoords[keystoneSheet] ?? {},
      ['KeystoneFrameUnallocated', 'KeystoneFrameCanAllocate', 'KeystoneFrameAllocated'],
      tmpDir,
    );
    for (const [rawKey, semKey] of [
      ['KeystoneFrameUnallocated', 'keystone_unallocated'],
      ['KeystoneFrameCanAllocate', 'keystone_canAllocate'],
      ['KeystoneFrameAllocated', 'keystone_allocated'],
    ] as const) {
      if (keystoneImgs.has(rawKey)) registerDeduplicated(keystoneImgs.get(rawKey)!, 128, 130, semanticToPackId, semKey);
    }

    // Ascendancy Small (168x172 -> 72x74) & Large (216x216 -> 96x96) 3-state frames — deduplicated by pixel hash!
    const ascSmallSheet = 'group-background_168_172_BC7.dds.zst';
    const ascSmallCoords = treeJson.ddsCoords[ascSmallSheet] ?? {};
    const ascSmallKeys = Object.keys(ascSmallCoords).filter((k) => /FrameSmall(?:Normal|CanAllocate|Allocated)$/.test(k));
    const ascSmallImgs = readBc7Sheet(path.join(treeDir, ascSmallSheet), ascSmallCoords, ascSmallKeys, tmpDir);
    let setDefaultAscSmall = false;
    for (const [rawKey, img] of ascSmallImgs.entries()) {
      const m = rawKey.match(/^(.+)FrameSmall(Normal|CanAllocate|Allocated)$/);
      if (!m) continue;
      const ascName = m[1]!;
      const st = m[2] === 'Normal' ? 'unallocated' : m[2] === 'CanAllocate' ? 'canAllocate' : 'allocated';
      registerDeduplicated(img, 72, 74, semanticToPackId, `ascSmall:${ascName}_${st}`);
      if (!setDefaultAscSmall && ascName === 'Deadeye') {
        registerDeduplicated(img, 72, 74, semanticToPackId, `ascSmall_${st}`);
      }
    }
    setDefaultAscSmall = semanticToPackId.has('ascSmall_allocated');
    if (!setDefaultAscSmall) {
      for (const st of ['unallocated', 'canAllocate', 'allocated'] as const) {
        const first = [...semanticToPackId.entries()].find(([k]) => k.startsWith('ascSmall:') && k.endsWith(`_${st}`));
        if (first) semanticToPackId.set(`ascSmall_${st}`, first[1]);
      }
    }

    const ascLargeSheet = 'group-background_216_216_BC7.dds.zst';
    const ascLargeCoords = treeJson.ddsCoords[ascLargeSheet] ?? {};
    const ascLargeKeys = Object.keys(ascLargeCoords).filter((k) => /FrameLarge(?:Normal|CanAllocate|Allocated)$/.test(k));
    const ascLargeImgs = readBc7Sheet(path.join(treeDir, ascLargeSheet), ascLargeCoords, ascLargeKeys, tmpDir);
    for (const [rawKey, img] of ascLargeImgs.entries()) {
      const m = rawKey.match(/^(.+)FrameLarge(Normal|CanAllocate|Allocated)$/);
      if (!m) continue;
      const ascName = m[1]!;
      const st = m[2] === 'Normal' ? 'unallocated' : m[2] === 'CanAllocate' ? 'canAllocate' : 'allocated';
      registerDeduplicated(img, 96, 96, semanticToPackId, `ascLarge:${ascName}_${st}`);
      if (ascName === 'Deadeye') {
        registerDeduplicated(img, 96, 96, semanticToPackId, `ascLarge_${st}`);
      }
    }
    if (!semanticToPackId.has('ascLarge_allocated')) {
      for (const st of ['unallocated', 'canAllocate', 'allocated'] as const) {
        const first = [...semanticToPackId.entries()].find(([k]) => k.startsWith('ascLarge:') && k.endsWith(`_${st}`));
        if (first) semanticToPackId.set(`ascLarge_${st}`, first[1]);
      }
    }

    // Socketed Jewel artwork (160x164 -> 76x78)
    const jewelSheet = 'jewel-sockets_160_164_BC7.dds.zst';
    const jewelCoords = treeJson.ddsCoords[jewelSheet] ?? {};
    const jewelImgs = readBc7Sheet(path.join(treeDir, jewelSheet), jewelCoords, Object.keys(jewelCoords), tmpDir);
    for (const [jewelName, img] of jewelImgs.entries()) {
      registerDeduplicated(img, 76, 78, jewelToPackId, jewelName);
    }

    const framesPacked = shelfPack(framePackItems, 'frames', 1024, 2);
    const frames: Record<string, SpriteRect> = {};
    for (const [semKey, packId] of semanticToPackId.entries()) {
      frames[semKey] = framesPacked.rects[packId]!;
    }
    const jewelArt: Record<string, SpriteRect> = {};
    for (const [jewelName, packId] of jewelToPackId.entries()) {
      jewelArt[jewelName] = framesPacked.rects[packId]!;
    }

    // 3. Official PoE 2 Distilled / Liquid Emotion bottle icons from oils_108_108_RGBA.dds.zst (44x44 RGBA atlas).
    const oilSheet = 'oils_108_108_RGBA.dds.zst';
    const poe2OilSheetRel = 'sprites/poe2-oils.png';
    const poe2OilItems: PackItem[] = [];
    const oilFilePath = path.join(treeDir, oilSheet);
    if (fs.existsSync(oilFilePath)) {
      const oilImgs = readRgbaDdsSheet(oilFilePath, treeJson.ddsCoords[oilSheet] ?? {});
      for (const [emotionName, img] of oilImgs.entries()) {
        const resized = resizeBilinear(img.rgba, img.width, img.height, 44, 44);
        poe2OilItems.push({ id: emotionName, width: 44, height: 44, rgba: resized });
      }
    }
    const poe2OilsPacked = shelfPack(poe2OilItems, 'oils', 640, 2);

    // 4. Decode and pack PoE 2 1_0 campaign quest reward icons, discs, and choice numbers before publishing any files.
    const questPacked = questPlan ? packPoe2QuestRewards(treeDir, treeJson, questPlan, tmpDir) : null;
    const timelessPacked = packPoe2TimelessIcons(treeDir, treeJson);

    const manifestPath = path.join(outSpritesDir, 'poe2-tree-sprites.json');
    const { actBytes, inactBytes, framesBytes, poe2OilsBytes, questBytes } = publishStagedSpriteOutputs(
      outSpritesDir,
      (stageDir) => {
        const stagedActive = path.join(stageDir, path.basename(activeSheetRel));
        const stagedInactive = path.join(stageDir, path.basename(inactiveSheetRel));
        const stagedFrames = path.join(stageDir, path.basename(framesSheetRel));
        const stagedOils = path.join(stageDir, path.basename(poe2OilSheetRel));
        const stagedManifest = path.join(stageDir, 'poe2-tree-sprites.json');

        const actB = encodeRgba(activePacked.rgba, activePacked.width, activePacked.height, stagedActive, 'jpg');
        const inactB = encodeRgba(inactivePacked.rgba, inactivePacked.width, inactivePacked.height, stagedInactive, 'jpg');
        const framesB = encodeRgba(framesPacked.rgba, framesPacked.width, framesPacked.height, stagedFrames, 'png');
        const oilsB = encodeRgba(poe2OilsPacked.rgba, poe2OilsPacked.width, poe2OilsPacked.height, stagedOils, 'png');

        const manifest: TreeNodeSpriteManifest = {
          schemaVersion: 1,
          game: 'poe2',
          treeVersion,
          supportedVersions: legacyTreeJson ? [treeVersion, legacyVersion] : [treeVersion],
          sheets: {
            active: activeSheetRel,
            inactive: inactiveSheetRel,
            frames: framesSheetRel,
            oils: poe2OilSheetRel,
          },
          activeIcons: activePacked.rects,
          inactiveIcons: inactivePacked.rects,
          nodeIcons,
          ...(Object.keys(versionNodeIcons).length > 0 ? { versionNodeIcons } : {}),
          frames,
          jewelArt,
          oilArt: poe2OilsPacked.rects,
          oilSheetSize: { w: poe2OilsPacked.width, h: poe2OilsPacked.height },
        };
        const moves = [
          { stagedPath: stagedActive, finalPath: path.join(outDataDir, activeSheetRel) },
          { stagedPath: stagedInactive, finalPath: path.join(outDataDir, inactiveSheetRel) },
          { stagedPath: stagedFrames, finalPath: path.join(outDataDir, framesSheetRel) },
          { stagedPath: stagedOils, finalPath: path.join(outDataDir, poe2OilSheetRel) },
        ];
        let questB: number | null = null;
        if (questPlan && questPacked) {
          const stagedQuest = path.join(stageDir, 'poe2-quest-rewards.png');
          questB = applyPoe2QuestRewards(manifest, questPlan, questPacked.packed, stagedQuest);
          moves.push({ stagedPath: stagedQuest, finalPath: path.join(outDataDir, manifest.sheets.questRewards!) });
        }
        const stagedTimeless = path.join(stageDir, 'poe2-timeless-icons.jpg');
        applyPoe2TimelessIcons(manifest, timelessPacked.names, timelessPacked.packed, stagedTimeless);
        moves.push({ stagedPath: stagedTimeless, finalPath: path.join(outDataDir, manifest.sheets.timelessIcons!) });
        fs.writeFileSync(stagedManifest, JSON.stringify(manifest));
        // Always commit the manifest last so readers never see a manifest referencing missing sheets.
        moves.push({ stagedPath: stagedManifest, finalPath: manifestPath });
        return {
          moves,
          result: { actBytes: actB, inactBytes: inactB, framesBytes: framesB, poe2OilsBytes: oilsB, questBytes: questB },
        };
      },
    );

    console.log(`PoE 2 (${treeVersion}) sprite export complete:`);
    console.log(`  skills active:   ${(actBytes / 1024).toFixed(1)} kB (${activePacked.width}x${activePacked.height}, ${activePackItems.length} icons)`);
    console.log(`  skills inactive: ${(inactBytes / 1024).toFixed(1)} kB (${inactivePacked.width}x${inactivePacked.height}, ${inactivePackItems.length} icons)`);
    console.log(`  frames + jewels: ${(framesBytes / 1024).toFixed(1)} kB (${framesPacked.width}x${framesPacked.height}, ${framePackItems.length} unique sprites -> ${Object.keys(frames).length} frames + ${Object.keys(jewelArt).length} jewels)`);
    console.log(`  oils:            ${(poe2OilsBytes / 1024).toFixed(1)} kB (${poe2OilItems.length} emotion bottle icons)`);
    if (questBytes !== null && questPacked) {
      console.log(`  quest rewards:   ${(questBytes / 1024).toFixed(1)} kB (${questPacked.packed.width}x${questPacked.packed.height}, ${questPacked.itemsCount} sprites)`);
    }
    console.log(`  manifest:        ${(fs.statSync(manifestPath).size / 1024).toFixed(1)} kB (${matchedNodes}/${totalWithIcon} nodes mapped)`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

const POE2_TIMELESS_ICON_SPECS: ReadonlyArray<{ sheet: string; cellSize: number; keys: readonly string[] }> = [
  {
    sheet: 'legion_128_128_BC1.dds.zst',
    cellSize: 64,
    keys: [
      'Art/2DArt/SkillIcons/passives/KalguuranStrKeystone.dds',
      'Art/2DArt/SkillIcons/passives/KalguuranDexKeystone.dds',
      'Art/2DArt/SkillIcons/passives/KalguuranIntKeystone.dds',
      'Art/2DArt/SkillIcons/passives/KalguuranStrNotable.dds',
      'Art/2DArt/SkillIcons/passives/KalguuranDexNotable.dds',
      'Art/2DArt/SkillIcons/passives/KalguuranIntNotable.dds',
      'Art/2DArt/SkillIcons/passives/AmanamusDefiance.dds',
      'Art/2DArt/SkillIcons/passives/KulemaksSovereignty.dds',
      'Art/2DArt/SkillIcons/passives/KurgasAmbition.dds',
      'Art/2DArt/SkillIcons/passives/TecrodsBrutality.dds',
      'Art/2DArt/SkillIcons/passives/UlamansVision.dds',
      'Art/2DArt/SkillIcons/passives/AbyssStrNotable.dds',
      'Art/2DArt/SkillIcons/passives/AbyssDexNotable.dds',
      'Art/2DArt/SkillIcons/passives/AbyssIntNotable.dds',
    ],
  },
  {
    sheet: 'legion_64_64_BC1.dds.zst',
    cellSize: 44,
    keys: [
      'Art/2DArt/SkillIcons/passives/AbyssJewelNode.dds',
    ],
  },
];

function timelessIconBasename(rawPath: string): string {
  return path.basename(rawPath).replace(/\.dds$/i, '');
}

function packPoe2TimelessIcons(treeDir: string, rawTree: RawPoe2Tree) {
  const items: PackItem[] = [];
  const names: string[] = [];
  for (const spec of POE2_TIMELESS_ICON_SPECS) {
    const filePath = path.join(treeDir, spec.sheet);
    const coords = rawTree.ddsCoords[spec.sheet];
    if (!fs.existsSync(filePath) || !coords) {
      throw new Error(`Missing PoE 2 legion icon sheet ${spec.sheet}`);
    }
    const decoded = readBc1Sheet(filePath, coords);
    for (const key of spec.keys) {
      const img = decoded.get(key);
      if (!img) throw new Error(`Missing PoE 2 timeless icon ${key} in ${spec.sheet}`);
      const name = timelessIconBasename(key);
      const act = resizeBilinear(img.rgba, img.width, img.height, spec.cellSize, spec.cellSize);
      const inact = desaturateAndDim(act);
      names.push(name);
      items.push({ id: `act:${name}`, width: spec.cellSize, height: spec.cellSize, rgba: act });
      items.push({ id: `inact:${name}`, width: spec.cellSize, height: spec.cellSize, rgba: inact });
    }
  }
  return { names, packed: shelfPack(items, 'timelessIcons', 512, 2) };
}

function applyPoe2TimelessIcons(
  manifest: TreeNodeSpriteManifest,
  names: readonly string[],
  packed: ReturnType<typeof shelfPack>,
  stageSheetPath: string,
): number {
  const active: Record<string, SpriteRect> = {};
  const inactive: Record<string, SpriteRect> = {};
  for (const name of names) {
    active[name] = packed.rects[`act:${name}`]!;
    inactive[name] = packed.rects[`inact:${name}`]!;
  }
  manifest.sheets.timelessIcons = 'sprites/poe2-timeless-icons.jpg';
  manifest.timelessActiveIcons = active;
  manifest.timelessInactiveIcons = inactive;
  manifest.timelessSheetSize = { w: packed.width, h: packed.height };
  return encodeRgba(packed.rgba, packed.width, packed.height, stageSheetPath, 'jpg');
}

/** Augment the versioned catalog without regenerating the legacy BC1/JPEG sheets. */
export function exportPoe2TimelessIcons(options?: { oracleRoot?: string; outDataDir?: string }): void {
  const oracleRoot = options?.oracleRoot ? path.resolve(options.oracleRoot) : ORACLE_ROOT;
  const outDataDir = options?.outDataDir ? path.resolve(options.outDataDir) : OUT_DATA;
  const outSpritesDir = path.join(outDataDir, 'sprites');
  const manifestPath = path.join(outSpritesDir, 'poe2-tree-sprites.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as TreeNodeSpriteManifest;
  if (manifest.game !== 'poe2' || manifest.treeVersion !== '1_0') {
    throw new Error('Timeless icon artwork requires the PoE 2 1_0 sprite catalog');
  }
  const treeDir = path.join(oracleRoot, '.cache/upstream-pob2/src/TreeData/1_0');
  const rawTree = JSON.parse(fs.readFileSync(path.join(treeDir, 'tree.json'), 'utf8')) as RawPoe2Tree;
  const { names, packed } = packPoe2TimelessIcons(treeDir, rawTree);
  const bytes = publishStagedSpriteOutputs(outSpritesDir, (stageDir) => {
    const stagedSheet = path.join(stageDir, 'poe2-timeless-icons.jpg');
    const stagedManifest = path.join(stageDir, 'poe2-tree-sprites.json');
    const sheetBytes = applyPoe2TimelessIcons(manifest, names, packed, stagedSheet);
    fs.writeFileSync(stagedManifest, JSON.stringify(manifest));
    return {
      moves: [
        { stagedPath: stagedSheet, finalPath: path.join(outDataDir, manifest.sheets.timelessIcons!) },
        { stagedPath: stagedManifest, finalPath: manifestPath },
      ],
      result: sheetBytes,
    };
  });
  console.log(`PoE 2 timeless icons: ${names.length} active + ${names.length} inactive sprites, ${packed.width}x${packed.height}, ${bytes} bytes`);
}

/** Augment the versioned catalog without regenerating the legacy BC1/JPEG sheets. */
export function exportPoe2QuestRewards(options?: { oracleRoot?: string; outDataDir?: string }): void {
  const oracleRoot = options?.oracleRoot ? path.resolve(options.oracleRoot) : ORACLE_ROOT;
  const outDataDir = options?.outDataDir ? path.resolve(options.outDataDir) : OUT_DATA;
  const outSpritesDir = path.join(outDataDir, 'sprites');
  const manifestPath = path.join(outSpritesDir, 'poe2-tree-sprites.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as TreeNodeSpriteManifest;
  if (manifest.game !== 'poe2' || manifest.treeVersion !== '1_0') {
    throw new Error('Quest artwork requires the PoE 2 1_0 sprite catalog');
  }
  const treeDir = path.join(oracleRoot, '.cache/upstream-pob2/src/TreeData/1_0');
  const rawTree = JSON.parse(fs.readFileSync(path.join(treeDir, 'tree.json'), 'utf8')) as RawPoe2Tree;
  const plan = validatePoe2QuestRewardTree(rawTree);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webpob-poe2-quests-'));
  try {
    const { itemsCount, packed } = packPoe2QuestRewards(treeDir, rawTree, plan, tmpDir);
    const bytes = publishStagedSpriteOutputs(outSpritesDir, (stageDir) => {
      const stagedQuest = path.join(stageDir, 'poe2-quest-rewards.png');
      const stagedManifest = path.join(stageDir, 'poe2-tree-sprites.json');
      const questBytes = applyPoe2QuestRewards(manifest, plan, packed, stagedQuest);
      fs.writeFileSync(stagedManifest, JSON.stringify(manifest));
      return {
        moves: [
          { stagedPath: stagedQuest, finalPath: path.join(outDataDir, manifest.sheets.questRewards!) },
          { stagedPath: stagedManifest, finalPath: manifestPath },
        ],
        result: questBytes,
      };
    });
    console.log(`PoE 2 quest rewards: ${itemsCount} sprites, ${packed.width}x${packed.height}, ${bytes} bytes`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function main() {
  if (process.argv.includes('--poe2-quest-rewards')) return exportPoe2QuestRewards();
  if (process.argv.includes('--poe2-timeless-icons')) return exportPoe2TimelessIcons();
  exportPoe1();
  exportPoe2();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}

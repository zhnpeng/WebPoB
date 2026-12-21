import { deflateRaw, Inflate } from 'pako';

export interface ZipEntryInput {
  path: string;
  data: Uint8Array | string;
  mtime?: Date;
}

export interface ZipEntryOutput {
  path: string;
  data: Uint8Array;
  uncompressedSize: number;
  compressedSize: number;
}

export interface ZipReadLimits {
  maxFiles?: number;
  maxFileBytes?: number;
  maxTotalBytes?: number;
}

export const DEFAULT_ZIP_READ_LIMITS: Required<ZipReadLimits> = {
  maxFiles: 500,
  maxFileBytes: 4 * 1024 * 1024,
  maxTotalBytes: 64 * 1024 * 1024,
};

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const UTF8 = 0x0800;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let i = 0; i < 8; i++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value;
});

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255]!;
  return (crc ^ 0xffffffff) >>> 0;
}

export function sanitizeArchiveFilename(rawName: string, fallback = 'build'): string {
  const clean = (name: string) => name.replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, '')
    .replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '');
  let name = clean(rawName) || clean(fallback) || 'build';
  if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9]) *(?:\.|$)/i.test(name)) name = '_' + name;
  return [...name].slice(0, 80).join('').replace(/[. ]+$/, '');
}

function safePath(raw: string): string {
  const path = raw.replace(/\\/g, '/');
  if (/^\/|[\x00-\x1f\x7f]|(?:^|\/)(?:\.\.(?:\/|$)|[a-z]:)/i.test(path)) {
    throw new Error('Unsafe ZIP entry path');
  }
  const normalized = path.split('/').filter(segment => segment && segment !== '.').join('/');
  if (!normalized) throw new Error('Empty ZIP entry path');
  return normalized + (path.endsWith('/') ? '/' : '');
}

export function makeUniqueArchivePath(
  dir: string, baseName: string, ext: string, usedPaths: Set<string>,
): string {
  const folder = dir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const prefix = folder ? safePath(folder) + '/' : '';
  const stem = sanitizeArchiveFilename(baseName);
  const extension = ext ? '.' + ext.replace(/^\.+/, '') : '';
  const used = new Set(Array.from(usedPaths, p => p.normalize().toLowerCase()));
  for (let i = 1; ; i++) {
    const path = safePath(prefix + stem + (i > 1 ? ` (${i})` : '') + extension);
    if (!used.has(path.normalize().toLowerCase())) {
      usedPaths.add(path);
      return path;
    }
  }
}

export function createZipArchive(entries: readonly ZipEntryInput[]): Uint8Array {
  if (entries.length >= 0xffff) throw new Error('ZIP64 is unsupported');
  const seen = new Set<string>();
  const localParts: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  let size = 0;
  for (const entry of entries) {
    const path = safePath(entry.path);
    const key = path.normalize().toLowerCase();
    if (seen.has(key)) throw new Error('Duplicate ZIP entry path');
    seen.add(key);
    const name = encoder.encode(path);
    if (name.length > 0xffff) throw new Error('ZIP entry path too long');
    const raw = typeof entry.data === 'string' ? encoder.encode(entry.data) : entry.data;
    if (raw.length >= 0xffffffff) throw new Error('ZIP64 is unsupported');
    const deflated = deflateRaw(raw);
    const data = deflated.length < raw.length ? deflated : raw;
    const date = entry.mtime ?? new Date();
    if (!Number.isFinite(date.getTime())) throw new Error('Invalid ZIP entry date');
    const year = Math.min(2107, Math.max(1980, date.getFullYear()));

    const header = new Uint8Array(30 + name.length);
    const h = new DataView(header.buffer);
    h.setUint32(0, LOCAL, true);
    h.setUint16(4, 20, true);
    h.setUint16(6, UTF8, true);
    h.setUint16(8, data === raw ? 0 : 8, true);
    h.setUint16(10, date.getHours() << 11 | date.getMinutes() << 5 | date.getSeconds() >> 1, true);
    h.setUint16(12, (year - 1980) << 9 | (date.getMonth() + 1) << 5 | date.getDate(), true);
    h.setUint32(14, crc32(raw), true);
    h.setUint32(18, data.length, true);
    h.setUint32(22, raw.length, true);
    h.setUint16(26, name.length, true);
    header.set(name, 30);
    localParts.push(header, data);

    const central = new Uint8Array(46 + name.length);
    const c = new DataView(central.buffer);
    c.setUint32(0, CENTRAL, true);
    c.setUint16(4, 20, true);
    central.set(header.subarray(4, 30), 6); // shared fields through extra length
    if (path.endsWith('/')) c.setUint32(38, 0x10, true);
    c.setUint32(42, offset, true);
    central.set(name, 46);
    directory.push(central);
    offset += header.length + data.length;
    size += central.length;
    if (offset + size >= 0xffffffff) throw new Error('ZIP64 is unsupported');
  }

  const result = new Uint8Array(offset + size + 22);
  let pos = 0;
  for (const part of [...localParts, ...directory]) {
    result.set(part, pos);
    pos += part.length;
  }
  const end = new DataView(result.buffer, pos);
  end.setUint32(0, END, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  return result;
}

function inflateBounded(data: Uint8Array, checkSize: (size: number) => void): Uint8Array {
  const stream = new Inflate({ raw: true, chunkSize: 16384 });
  const chunks: Uint8Array[] = [];
  let size = 0;
  let complete = false;
  stream.onData = (chunk: Uint8Array | ArrayBuffer | string) => {
    const buf = typeof chunk === 'string' ? encoder.encode(chunk)
      : chunk instanceof ArrayBuffer ? new Uint8Array(chunk) : chunk;
    size += buf.length;
    checkSize(size);
    chunks.push(buf.slice());
  };
  stream.onEnd = status => { complete = status === 0; };
  if (!stream.push(data, true) || !complete) throw new Error('Invalid ZIP deflate stream');
  const output = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

export function readZipArchive(bytes: Uint8Array, limits: ZipReadLimits = {}): ZipEntryOutput[] {
  const { maxFiles = DEFAULT_ZIP_READ_LIMITS.maxFiles,
    maxFileBytes = DEFAULT_ZIP_READ_LIMITS.maxFileBytes,
    maxTotalBytes = DEFAULT_ZIP_READ_LIMITS.maxTotalBytes } = limits;
  if (![maxFiles, maxFileBytes, maxTotalBytes].every(n => Number.isSafeInteger(n) && n >= 0)) {
    throw new Error('Invalid ZIP read limits');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const u16 = (p: number) => view.getUint16(p, true);
  const u32 = (p: number) => view.getUint32(p, true);
  const first = Math.max(0, bytes.length - 22 - 0xffff);
  let end = bytes.length - 22;
  while (end >= first && (u32(end) !== END || end + 22 + u16(end + 20) !== bytes.length)) end--;
  if (end < first) throw new Error('Missing ZIP end of central directory');
  const count = u16(end + 10);
  const size = u32(end + 12);
  let pos = u32(end + 16);
  if (count === 0xffff || size === 0xffffffff || pos === 0xffffffff) throw new Error('ZIP64 is unsupported');
  if (u32(end + 4) || u16(end + 8) !== count) throw new Error('Multi-disk ZIP is unsupported');
  const cdStart = pos;
  if (pos + size !== end) throw new Error('Invalid ZIP central directory bounds');

  const output: ZipEntryOutput[] = [];
  const seenPaths = new Set<string>();
  let total = 0;
  const checkSize = (length: number) => {
    if (length > maxFileBytes) throw new Error('ZIP entry exceeds maxFileBytes');
    if (total + length > maxTotalBytes) throw new Error('ZIP exceeds maxTotalBytes');
  };
  for (let i = 0; i < count; i++) {
    const cd = pos;
    if (cd + 46 > end || u32(cd) !== CENTRAL) throw new Error('Invalid ZIP central directory header');
    const flags = u16(cd + 8);
    const method = u16(cd + 10);
    const crc = u32(cd + 16);
    const compressedSize = u32(cd + 20);
    const uncompressedSize = u32(cd + 24);
    const nameEnd = cd + 46 + u16(cd + 28);
    const local = u32(cd + 42);
    pos = nameEnd + u16(cd + 30) + u16(cd + 32);
    if ([compressedSize, uncompressedSize, local].includes(0xffffffff)) throw new Error('ZIP64 is unsupported');
    if (pos > end || u16(cd + 34)) throw new Error('Invalid ZIP directory entry');
    const path = safePath(decoder.decode(bytes.subarray(cd + 46, nameEnd)));
    if (local + 30 > cdStart || u32(local) !== LOCAL) throw new Error('Invalid ZIP local header');
    const localEnd = local + 30 + u16(local + 26);
    const start = localEnd + u16(local + 28);
    if (start + compressedSize > cdStart) throw new Error('Invalid ZIP entry bounds');
    if ((flags | u16(local + 6)) & 1) throw new Error('Encrypted ZIP entries are unsupported');
    if (method !== 0 && method !== 8) throw new Error('Unsupported ZIP compression method');
    if (method !== u16(local + 8) || path !== safePath(decoder.decode(bytes.subarray(local + 30, localEnd)))) {
      throw new Error('Mismatched ZIP local header');
    }
    if (path.endsWith('/') || /(?:^|\/)(?:__MACOSX\/|\.DS_Store$|\._)/i.test(path)) continue;
    const pathKey = path.normalize().toLowerCase();
    if (seenPaths.has(pathKey)) throw new Error('Duplicate ZIP entry path');
    seenPaths.add(pathKey);
    if (output.length >= maxFiles) throw new Error('ZIP exceeds maxFiles');
    checkSize(uncompressedSize);
    // Bit 3 permits a data descriptor in place of local sizes and CRC.
    if (!(flags & 8)) {
      if (u32(local + 14) !== crc) throw new Error('ZIP CRC-32 mismatch');
      if (u32(local + 18) !== compressedSize || u32(local + 22) !== uncompressedSize) {
        throw new Error('Mismatched ZIP entry size');
      }
    }
    const payload = bytes.subarray(start, start + compressedSize);
    if (!method && compressedSize !== uncompressedSize) throw new Error('Invalid stored ZIP size');
    const data = method ? inflateBounded(payload, checkSize) : payload.slice();
    if (data.length !== uncompressedSize) throw new Error('Incorrect ZIP uncompressed size');
    if (crc32(data) !== crc) throw new Error('ZIP CRC-32 mismatch');
    output.push({ path, data, compressedSize, uncompressedSize });
    total += data.length;
  }
  if (pos !== end) throw new Error('Invalid ZIP directory count');
  return output;
}

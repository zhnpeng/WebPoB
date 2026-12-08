/** Minimal BC1 DDS-array reader for PoB2's official 64px skill icon export. */
import { deflateSync } from 'node:zlib';

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type), data]);
  const size = Buffer.alloc(4); size.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([size, body, crc]);
}

export function encodePng(width: number, height: number, rgba: Buffer): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4);
  header[8] = 8; header[9] = 6;
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) rgba.copy(rows, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

/** DDS DX10 array indices are one-based in SkillAssets.lua. Includes mip stride. */
export function extractBc1Icon(dds: Buffer, slice: number): Buffer {
  if (dds.toString('ascii', 0, 4) !== 'DDS ' || dds.toString('ascii', 84, 88) !== 'DX10' || ![71, 72].includes(dds.readUInt32LE(128))) throw new Error('Expected DX10 BC1 DDS');
  const width = dds.readUInt32LE(16), height = dds.readUInt32LE(12);
  const count = dds.readUInt32LE(140), mips = Math.max(1, dds.readUInt32LE(28));
  if (width !== 64 || height !== 64 || !Number.isInteger(slice) || slice < 1 || slice > count) throw new Error('Invalid 64px icon slice');
  let stride = 0;
  for (let mip = 0; mip < mips; mip++) stride += Math.ceil(Math.max(1, width >> mip) / 4) * Math.ceil(Math.max(1, height >> mip) / 4) * 8;
  const start = 148 + (slice - 1) * stride;
  if (start + 2048 > dds.length) throw new Error('Truncated DDS array');
  const rgba = Buffer.alloc(width * height * 4);
  const rgb565 = (n: number) => [Math.round(((n >> 11) & 31) * 255 / 31), Math.round(((n >> 5) & 63) * 255 / 63), Math.round((n & 31) * 255 / 31), 255];
  for (let by = 0; by < height / 4; by++) for (let bx = 0; bx < width / 4; bx++) {
    const offset = start + (by * (width / 4) + bx) * 8;
    const c0 = dds.readUInt16LE(offset), c1 = dds.readUInt16LE(offset + 2);
    const a = rgb565(c0), b = rgb565(c1);
    const mix = (aw: number, bw: number, divisor: number) => [0, 1, 2].map((k) => Math.floor((a[k]! * aw + b[k]! * bw) / divisor)).concat(255);
    const palette = c0 > c1 ? [a, b, mix(2, 1, 3), mix(1, 2, 3)] : [a, b, mix(1, 1, 2), [0, 0, 0, 0]];
    const bits = dds.readUInt32LE(offset + 4);
    for (let i = 0; i < 16; i++) {
      const pixel = palette[(bits >>> (2 * i)) & 3]!;
      const target = ((by * 4 + (i >> 2)) * width + bx * 4 + (i & 3)) * 4;
      for (let k = 0; k < 4; k++) rgba[target + k] = pixel[k]!;
    }
  }
  return encodePng(width, height, rgba);
}

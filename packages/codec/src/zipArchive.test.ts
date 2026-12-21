import { describe, expect, it } from 'vitest';
import {
  createZipArchive, readZipArchive, crc32, makeUniqueArchivePath, sanitizeArchiveFilename,
} from './zipArchive.js';

function fixture(data = new Uint8Array([1, 2, 3])) {
  const bytes = createZipArchive([{ path: 'sample.xml', data }]);
  const view = new DataView(bytes.buffer);
  const cd = view.getUint32(bytes.length - 6, true);
  return { bytes, view, cd };
}

describe('PKZIP', () => {
  it('stores small binary and deflates Unicode text with UTF-8 flags in both headers', () => {
    const binary = new Uint8Array([255, 0, 9, 1]);
    const data = '繁體中文'.repeat(5000);
    const bytes = createZipArchive([
      { path: '简体\\測試🌳', data: binary, mtime: new Date(1970, 1, 1) },
      { path: '計畫.xml', data },
    ]);
    const view = new DataView(bytes.buffer);
    expect(view.getUint16(6, true)).toBe(0x800);
    expect(view.getUint16(12, true) >> 9).toBe(0);
    expect(view.getUint16(view.getUint32(bytes.length - 6, true) + 8, true)).toBe(0x800);
    const [first, second] = readZipArchive(bytes);
    expect(first).toEqual({ path: '简体/測試🌳', data: binary, compressedSize: 4, uncompressedSize: 4 });
    expect(second!.compressedSize).toBeLessThan(second!.uncompressedSize);
    expect(second!.path).toBe('計畫.xml');
    expect(new TextDecoder().decode(second!.data)).toBe(data);
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    expect(readZipArchive(createZipArchive([]))).toEqual([]);
  });

  it('accepts a maximum length archive comment and nonzero byteOffset', () => {
    const { bytes } = fixture();
    const padded = new Uint8Array(bytes.length + 65535 + 3);
    padded.set(bytes, 3);
    padded.fill(255, 3 + bytes.length - 2);
    expect(readZipArchive(padded.subarray(3))).toHaveLength(1);
    expect(() => readZipArchive(padded.subarray(3, padded.length - 1))).toThrow(/directory/);
  });

  it('checks payload CRC even when both headers agree', () => {
    const { bytes } = fixture();
    bytes[40] = 8;
    expect(() => readZipArchive(bytes)).toThrow(/CRC/);
  });

  it.each([
    ['Encrypted', 8, 1], ['compression', 10, 12], ['ZIP64', 20, 0xffffffff],
    ['ZIP64', 42, 0xffffffff], ['bounds', 20, 5000],
  ] as const)('rejects %s at CD offset %i', (message, offset, value) => {
    const { bytes, view, cd } = fixture();
    view.setUint32(cd + offset, value, true);
    expect(() => readZipArchive(bytes)).toThrow(message);
  });

  it('rejects ZIP64 counts and damaged local headers', () => {
    const { bytes, view } = fixture();
    view.setUint16(bytes.length - 12, 65535, true);
    expect(() => readZipArchive(bytes)).toThrow(/ZIP64/);
    view.setUint16(bytes.length - 12, 1, true);
    bytes[0] = 0;
    expect(() => readZipArchive(bytes)).toThrow(/local header/);
  });

  it.each(['../evil.xml', '/abs/path.xml', 'C:\\evil.xml', 'a\0b', 'a\\..\\x', '\\abs'])(
    'rejects unsafe paths on write and in either header (%s)', path => {
      expect(() => createZipArchive([{ path, data: '' }])).toThrow(/Unsafe/);
      for (const local of [true, false]) {
        const bytes = createZipArchive([{ path: 'a'.repeat(path.length), data: '' }]);
        const cd = new DataView(bytes.buffer).getUint32(bytes.length - 6, true);
        bytes.set(new TextEncoder().encode(path), local ? 30 : cd + 46);
        expect(() => readZipArchive(bytes)).toThrow(/Unsafe/);
      }
    });

  it('enforces streaming limits even when both headers understate the length', () => {
    const { bytes, view, cd } = fixture(new Uint8Array(200_000));
    expect(bytes.length).toBeLessThan(500);
    view.setUint32(22, 50, true);
    view.setUint32(cd + 24, 50, true);
    expect(() => readZipArchive(bytes, { maxFileBytes: 10_000 })).toThrow(/maxFileBytes/);
    expect(() => readZipArchive(bytes, { maxTotalBytes: 10_000 })).toThrow(/maxTotalBytes/);
    expect(() => readZipArchive(bytes)).toThrow(/size/);
  });

  it('skips directories and Mac files and limits actual files and cumulative size', () => {
    const bytes = createZipArchive(['dir/', '__MACOSX/x', '.DS_Store', 'dir/._foo.xml', 'a', 'b', 'c']
      .map(path => ({ path, data: 'xx' })));
    expect(readZipArchive(bytes).map(x => x.path)).toEqual(['a', 'b', 'c']);
    expect(() => readZipArchive(bytes, { maxFiles: 2 })).toThrow(/maxFiles/);
    expect(() => readZipArchive(bytes, { maxTotalBytes: 5 })).toThrow(/maxTotalBytes/);
  });

  it('creates portable unique paths', () => {
    expect(sanitizeArchiveFilename(' .<>:"/\\|?* 中文  計畫. ')).toBe('中文 計畫');
    expect(sanitizeArchiveFilename('... ', '匿名')).toBe('匿名');
    expect(sanitizeArchiveFilename('CON')).toBe('_CON');
    expect(sanitizeArchiveFilename('nul.txt')).toBe('_nul.txt');
    expect(sanitizeArchiveFilename('a'.repeat(100))).toHaveLength(80);
    const used = new Set(['X/Test.xml']);
    expect(makeUniqueArchivePath('/x/', 'test', 'xml', used)).toBe('x/test (2).xml');
    expect(makeUniqueArchivePath('x', 'TEST', '.xml', used)).toBe('x/TEST (3).xml');
    expect(() => createZipArchive([...used, 'x/test.xml'].map(path => ({ path, data: '' })))).toThrow(/Duplicate/);
  });

  it('rejects case-insensitive duplicate paths on read (a.xml and A.xml)', () => {
    const bytes = createZipArchive([
      { path: 'a.xml', data: 'one' },
      { path: 'b.xml', data: 'two' },
    ]);
    // Patch 'b.xml' -> 'A.xml' in both local header and central directory (same byte length, CRC unchanged)
    const text = new TextDecoder('latin1').decode(bytes);
    const patched = bytes.slice();
    let idx = text.indexOf('b.xml');
    while (idx !== -1) {
      patched[idx] = 'A'.charCodeAt(0);
      idx = text.indexOf('b.xml', idx + 1);
    }
    expect(() => readZipArchive(patched)).toThrow(/Duplicate/);
  });

  it('rejects Unicode NFC/NFD case-folded duplicate paths on read (É.xml and e+combining acute)', () => {
    // 'É.xml' = [0xC3, 0x89, '.xml'] (6 bytes), 'e\u0301.xml' = [0x65, 0xCC, 0x81, '.xml'] (7 bytes)
    // Build with distinct same-byte-length placeholders 'xx.xml' (6 bytes) and 'yyy.xml' (7 bytes), then patch UTF-8 bytes
    const nfcBytes = new TextEncoder().encode('\u00C9.xml');
    const nfdBytes = new TextEncoder().encode('e\u0301.xml');
    expect(nfcBytes.length).toBe(6);
    expect(nfdBytes.length).toBe(7);
    const raw = createZipArchive([
      { path: 'xx.xml', data: 'one' },
      { path: 'yyy.xml', data: 'two' },
    ]);
    const patched = raw.slice();
    const replaceAll = (needle: Uint8Array, replacement: Uint8Array) => {
      for (let i = 0; i <= patched.length - needle.length; i++) {
        let match = true;
        for (let j = 0; j < needle.length; j++) {
          if (patched[i + j] !== needle[j]) { match = false; break; }
        }
        if (match) patched.set(replacement, i);
      }
    };
    replaceAll(new TextEncoder().encode('xx.xml'), nfcBytes);
    replaceAll(new TextEncoder().encode('yyy.xml'), nfdBytes);
    expect(() => readZipArchive(patched)).toThrow(/Duplicate/);
  });
});

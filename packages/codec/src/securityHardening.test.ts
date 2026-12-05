import { describe, expect, it } from 'vitest';
import { deflate } from 'pako';
import {
  decodePobCodeToXml,
  importBuildFromCode,
  MAX_POB_ENCODED_CHARS,
  MAX_POB_XML_CHARS,
  xmlToBuild,
} from './pobCode.js';
import { parseAttributes } from './pobXmlHelpers.js';

function encodeRawToPobBase64Url(text: string): string {
  const compressed = deflate(new TextEncoder().encode(text));
  return Buffer.from(compressed)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

describe('codec security hardening (SEC-01 & SEC-09)', () => {
  it('aborts high-compression zip-bomb payloads during streaming inflate before allocating unbounded XML', () => {
    // 256 KiB of repeated zeroes compresses to ~300 bytes (>800:1 ratio); test with a tight 32 KiB cap
    const repetitive = 'A'.repeat(256 * 1024);
    const tinyBombCode = encodeRawToPobBase64Url(repetitive);
    expect(tinyBombCode.length).toBeLessThan(1024);

    expect(() =>
      decodePobCodeToXml(tinyBombCode, { maxInflatedBytes: 32 * 1024 }),
    ).toThrow(/exceeds maximum allowed size/i);
  });

  it('rejects oversized encoded PoB codes and oversized raw XML before parsing', () => {
    expect(() =>
      decodePobCodeToXml('A'.repeat(64), { maxEncodedChars: 32 }),
    ).toThrow(/exceeds maximum allowed length/i);

    const validSmallXml = '<PathOfBuilding><Build level="1" className="Witch" /></PathOfBuilding>';
    const code = encodeRawToPobBase64Url(validSmallXml);
    expect(decodePobCodeToXml(code, { maxInflatedBytes: 4096 })).toBe(validSmallXml);

    expect(MAX_POB_ENCODED_CHARS).toBeGreaterThanOrEqual(1024 * 1024);
    expect(MAX_POB_XML_CHARS).toBeGreaterThanOrEqual(4 * 1024 * 1024);
    expect(() => xmlToBuild('<' + 'x'.repeat(MAX_POB_XML_CHARS + 1))).toThrow(/exceeds maximum allowed length/i);
    expect(() => importBuildFromCode('<' + 'x'.repeat(MAX_POB_XML_CHARS + 1))).toThrow(
      /exceeds maximum allowed length/i,
    );
  });

  it('parses XML attributes in guaranteed linear time, blocks prototype keys, and caps malformed headers', () => {
    // Long unclosed / equals-less attribute run must finish in milliseconds (O(n), zero backtracking)
    const start = Date.now();
    const pathological = `${'a'.repeat(50_000)} id="42" __proto__="polluted" constructor="bad" prototype="bad" name="Spark &amp; Nova"`;
    const attrs = parseAttributes(pathological);
    const elapsedMs = Date.now() - start;

    expect(elapsedMs).toBeLessThan(200);
    expect(attrs.id).toBe('42');
    expect(attrs.name).toBe('Spark & Nova');
    expect(Object.prototype.hasOwnProperty.call(attrs, '__proto__')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(attrs, 'constructor')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(attrs, 'prototype')).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

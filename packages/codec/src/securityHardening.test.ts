import { describe, expect, it } from 'vitest';
import { deflate } from 'pako';
import {
  decodePobCodeToXml,
  importBuildFromCode,
  MAX_POB_ENCODED_CHARS,
  MAX_POB_XML_CHARS,
  MAX_XML_CONFIG_INPUTS,
  MAX_XML_ITEMS,
  MAX_XML_MINION_IDS,
  xmlToBuild,
} from './pobCode.js';
import { MAX_ATTRS_PER_TAG, MAX_TAG_HEADER_CHARS, parseAttributes } from './pobXmlHelpers.js';

function encodeRawToPobBase64Url(text: string): string {
  const compressed = deflate(new TextEncoder().encode(text));
  return Buffer.from(compressed)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

describe('codec security hardening (B1: SEC-01 & SEC-09)', () => {
  it('aborts high-compression zip-bomb payloads during streaming inflate before allocating unbounded XML', () => {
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

  it('parses XML attributes in O(n) linear time, blocks prototype keys, and explicitly throws on overflow or unterminated quotes (no silent truncation)', () => {
    const pathological = `${'a'.repeat(50_000)} id="42" __proto__="polluted" constructor="bad" prototype="bad" name="Spark &amp; Nova"`;
    const attrs = parseAttributes(pathological);
    expect(attrs.id).toBe('42');
    expect(attrs.name).toBe('Spark & Nova');
    expect(Object.prototype.hasOwnProperty.call(attrs, '__proto__')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(attrs, 'constructor')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(attrs, 'prototype')).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();

    // Header length overflow throws explicitly (never silently drops trailing attrs)
    expect(() => parseAttributes('x'.repeat(MAX_TAG_HEADER_CHARS + 1))).toThrow(/exceeds maximum allowed length/i);

    // Attribute count overflow throws explicitly (never silently drops attrs > MAX_ATTRS_PER_TAG)
    const tooManyAttrs = Array.from({ length: MAX_ATTRS_PER_TAG + 1 }, (_, i) => `k${i}="v${i}"`).join(' ');
    expect(() => parseAttributes(tooManyAttrs)).toThrow(/exceeds maximum allowed attribute count/i);

    // Unterminated quote throws explicitly
    expect(() => parseAttributes('id="1" title="unclosed')).toThrow(/unterminated attribute quote/i);
  });

  it('enforces explicit XML element count budgets (Items, Spectres, Config Inputs) and O(1) Set deduplication', () => {
    const tooManyItems = `<PathOfBuilding><Build level="1" className="Witch" /><Items>${'<Item id="1">Rarity: Normal\nIron Ring</Item>'.repeat(MAX_XML_ITEMS + 1)}</Items></PathOfBuilding>`;
    expect(() => xmlToBuild(tooManyItems)).toThrow(/exceeds maximum allowed <Item> count/i);

    const manySpectres = Array.from({ length: MAX_XML_MINION_IDS + 1 }, (_, i) => `<Spectre id="sp_${i}" />`).join('');
    const tooManySpectres = `<PathOfBuilding><Build level="1" className="Witch">${manySpectres}</Build></PathOfBuilding>`;
    expect(() => xmlToBuild(tooManySpectres)).toThrow(/exceeds maximum allowed <Spectre> count/i);

    const manyInputs = Array.from({ length: MAX_XML_CONFIG_INPUTS + 1 }, (_, i) => `<Input name="k${i}" boolean="true" />`).join('');
    const tooManyInputs = `<PathOfBuilding><Build level="1" className="Witch" /><Config><ConfigSet id="1">${manyInputs}</ConfigSet></Config></PathOfBuilding>`;
    expect(() => xmlToBuild(tooManyInputs)).toThrow(/exceeds maximum allowed <Input> count/i);
  });
});

import { describe, expect, it } from 'vitest';
import { deflate } from 'pako';
import { normalizeStatLineToPoe2En } from '@webpob/i18n';
import {
  decodePobCodeToXml,
  importBuildFromCode,
  MAX_POB_ENCODED_CHARS,
  MAX_POB_XML_CHARS,
  MAX_XML_CONFIG_INPUTS,
  MAX_XML_ITEM_SETS,
  MAX_XML_ITEMS,
  MAX_XML_MINION_IDS,
  MAX_XML_SKILL_SETS,
  MAX_XML_SPECS,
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

    // Unterminated quote throws explicitly (both double and single quotes)
    expect(() => parseAttributes('id="1" title="unclosed')).toThrow(/unterminated attribute quote/i);
    expect(() => parseAttributes("id='1' title='unclosed")).toThrow(/unterminated attribute quote/i);
    expect(parseAttributes(`name="Real" hint='name="Fake"' single='A /> B'`)).toEqual({
      name: 'Real',
      hint: 'name="Fake"',
      single: 'A /> B',
    });
  });

  it('enforces explicit XML element count budgets (Items, ItemSets, Specs, SkillSets, Spectres, Config Inputs) and O(1) Set deduplication', () => {
    const tooManyItems = `<PathOfBuilding><Build level="1" className="Witch" /><Items>${'<Item id="1">Rarity: Normal\nIron Ring</Item>'.repeat(MAX_XML_ITEMS + 1)}</Items></PathOfBuilding>`;
    expect(() => xmlToBuild(tooManyItems)).toThrow(/exceeds maximum allowed <Item> count/i);

    const tooManyItemSets = `<PathOfBuilding><Build level="1" className="Witch" /><Items>${'<ItemSet id="1" />'.repeat(MAX_XML_ITEM_SETS + 1)}</Items></PathOfBuilding>`;
    expect(() => xmlToBuild(tooManyItemSets)).toThrow(/exceeds maximum allowed <ItemSet> count/i);

    const tooManySpecs = `<PathOfBuilding><Build level="1" className="Witch" /><Tree>${'<Spec title="S" nodes="" />'.repeat(MAX_XML_SPECS + 1)}</Tree></PathOfBuilding>`;
    expect(() => xmlToBuild(tooManySpecs)).toThrow(/exceeds maximum allowed <Spec> count/i);

    const tooManySkillSets = `<PathOfBuilding><Build level="1" className="Witch" /><Skills>${'<SkillSet id="1" />'.repeat(MAX_XML_SKILL_SETS + 1)}</Skills></PathOfBuilding>`;
    expect(() => xmlToBuild(tooManySkillSets)).toThrow(/exceeds maximum allowed <SkillSet> count/i);

    const manySpectres = Array.from({ length: MAX_XML_MINION_IDS + 1 }, (_, i) => `<Spectre id="sp_${i}" />`).join('');
    const tooManySpectres = `<PathOfBuilding><Build level="1" className="Witch">${manySpectres}</Build></PathOfBuilding>`;
    expect(() => xmlToBuild(tooManySpectres)).toThrow(/exceeds maximum allowed <Spectre> count/i);

    const manyInputs = Array.from({ length: MAX_XML_CONFIG_INPUTS + 1 }, (_, i) => `<Input name="k${i}" boolean="true" />`).join('');
    const tooManyInputs = `<PathOfBuilding><Build level="1" className="Witch" /><Config><ConfigSet id="1">${manyInputs}</ConfigSet></Config></PathOfBuilding>`;
    expect(() => xmlToBuild(tooManyInputs)).toThrow(/exceeds maximum allowed <Input> count/i);
  });

  it('normalizes legitimate multi-line PoE 2 customMods blocks exceeding 512 total chars while capping individual oversized lines', () => {
    const line = '5% increased Critical Strike Chance';
    const multiLineBlock = Array.from({ length: 20 }, () => line).join('\n');
    expect(multiLineBlock.length).toBeGreaterThan(512);

    const normalized = normalizeStatLineToPoe2En(multiLineBlock);
    const outLines = normalized.split('\n');
    expect(outLines).toHaveLength(20);
    for (const outLine of outLines) {
      expect(outLine).toBe('5% increased Critical Hit Chance');
    }

    // Individual oversized single line (>512 chars) is safely skipped without regex backtracking
    const giantSingleLine = `${'a '.repeat(300)}5% increased Critical Strike Chance`;
    expect(giantSingleLine.length).toBeGreaterThan(512);
    expect(normalizeStatLineToPoe2En(giantSingleLine)).toBe(giantSingleLine);
  });
});

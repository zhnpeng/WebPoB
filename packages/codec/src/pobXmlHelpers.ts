import type { GameId, PassiveTreeData, TreeSpec, WeaponSetId } from '@webpob/core';
import { normalizeNumericRangeSeparators, stripRolledValueRanges } from '@webpob/i18n';

export function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function unescapeXml(str: string): string {
  return str
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

const FORBIDDEN_ATTR_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
export const MAX_TAG_HEADER_CHARS = 256 * 1024;
export const MAX_ATTRS_PER_TAG = 256;

function isAttrNameChar(code: number): boolean {
  return (
    (code >= 97 && code <= 122) || // a-z
    (code >= 65 && code <= 90) || // A-Z
    (code >= 48 && code <= 57) || // 0-9
    code === 95 || // _
    code === 58 || // :
    code === 45 || // -
    code === 46 || // .
    code === 0xb7 ||
    (code >= 0xc0 && code !== 0xd7 && code !== 0xf7 && code !== 0x3000)
  );
}

// W3C XML 1.0 (Fifth Edition) §2.3 Productions [4] NameStartChar & [4a] NameChar
const XML_NAME_START_CLASS =
  ':A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF' +
  '\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD\\u{10000}-\\u{EFFFF}';
const XML_NAME_CHAR_CLASS =
  `${XML_NAME_START_CLASS}\\-.0-9\\u00B7\\u0300-\\u036F\\u203F-\\u2040`;
const XML_OPEN_NAME_RE = new RegExp(`<([${XML_NAME_START_CLASS}][${XML_NAME_CHAR_CLASS}]*)`, 'uy');
const XML_CLOSE_TAG_RE = new RegExp(`<\\/([${XML_NAME_START_CLASS}][${XML_NAME_CHAR_CLASS}]*)[ \\t\\r\\n]*>`, 'uy');

export interface XmlOpenTagMatch {
  tagName: string;
  tagLower: string;
  attrText: string;
  selfClosing: boolean;
  startIndex: number;
  nextIndex: number;
}

export interface XmlElementMatch {
  tagName: string;
  tagLower: string;
  attrText: string;
  innerXml: string;
  selfClosing: boolean;
  startIndex: number;
  nextIndex: number;
}

export function skipXmlSpecial(src: string, lt: number): number | null {
  if (src.startsWith('<!--', lt)) {
    const end = src.indexOf('-->', lt + 4);
    return end === -1 ? src.length : end + 3;
  }
  if (src.startsWith('<![CDATA[', lt)) {
    const end = src.indexOf(']]>', lt + 9);
    return end === -1 ? src.length : end + 3;
  }
  if (src.startsWith('<?', lt)) {
    const end = src.indexOf('?>', lt + 2);
    return end === -1 ? src.length : end + 2;
  }
  return null;
}

export function matchXmlCloseTag(src: string, lt: number): { tagLower: string; nextIndex: number } | null {
  XML_CLOSE_TAG_RE.lastIndex = lt;
  const match = XML_CLOSE_TAG_RE.exec(src);
  if (!match) return null;
  return { tagLower: match[1]!.toLowerCase(), nextIndex: XML_CLOSE_TAG_RE.lastIndex };
}

export function pushXmlTagStack(stack: string[], counts: Map<string, number>, tagLower: string): void {
  stack.push(tagLower);
  counts.set(tagLower, (counts.get(tagLower) ?? 0) + 1);
}

export function popXmlTagStack(stack: string[], counts: Map<string, number>, closeTagLower: string): boolean {
  if (!counts.get(closeTagLower)) return false;
  while (stack.length > 0) {
    const popped = stack.pop()!;
    const remaining = (counts.get(popped) ?? 1) - 1;
    if (remaining <= 0) {
      counts.delete(popped);
    } else {
      counts.set(popped, remaining);
    }
    if (popped === closeTagLower) return true;
  }
  return false;
}

/**
 * Quote-aware O(n) XML opening tag scanner supporting full XML 1.0 NameStartChar/NameChar names
 * and single/double-quoted attributes containing `>` or `/>`, aborting on unquoted `<` to
 * guarantee linear-time worst-case scanning on malformed input.
 */
export function readXmlOpenTag(src: string, lt: number): XmlOpenTagMatch | null {
  XML_OPEN_NAME_RE.lastIndex = lt;
  const nameMatch = XML_OPEN_NAME_RE.exec(src);
  if (!nameMatch) return null;
  const tagName = nameMatch[1]!;
  let pos = XML_OPEN_NAME_RE.lastIndex;
  if (pos >= src.length) return null;
  const boundary = src[pos]!;
  if (boundary === '/') {
    if (src[pos + 1] !== '>') return null;
  } else if (!/[ \t\r\n>]/.test(boundary)) {
    return null;
  }

  const attrStart = pos;
  let quote: '"' | "'" | null = null;
  while (pos < src.length) {
    const ch = src[pos]!;
    if (quote) {
      if (ch === quote) quote = null;
      pos += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      pos += 1;
      continue;
    }
    if (ch === '<') {
      return null;
    }
    if (ch === '>') {
      const selfClosing = pos > attrStart && src[pos - 1] === '/';
      const attrEnd = selfClosing ? pos - 1 : pos;
      return {
        tagName,
        tagLower: tagName.toLowerCase(),
        attrText: src.slice(attrStart, attrEnd),
        selfClosing,
        startIndex: lt,
        nextIndex: pos + 1,
      };
    }
    pos += 1;
  }
  return null;
}

export function findMatchingXmlClose(
  src: string,
  startIndex: number,
  openTagLower: string,
): { contentEnd: number; nextIndex: number } | null {
  const stack: string[] = [];
  const counts = new Map<string, number>();
  pushXmlTagStack(stack, counts, openTagLower);
  let j = startIndex;
  while (j < src.length) {
    const nextLt = src.indexOf('<', j);
    if (nextLt === -1) return null;
    const skipped = skipXmlSpecial(src, nextLt);
    if (skipped !== null) {
      j = skipped;
      continue;
    }
    if (src.startsWith('</', nextLt)) {
      const close = matchXmlCloseTag(src, nextLt);
      if (!close) {
        j = nextLt + 2;
        continue;
      }
      popXmlTagStack(stack, counts, close.tagLower);
      if (stack.length === 0) {
        return { contentEnd: nextLt, nextIndex: close.nextIndex };
      }
      j = close.nextIndex;
      continue;
    }
    const nested = readXmlOpenTag(src, nextLt);
    if (!nested) {
      j = nextLt + 1;
      continue;
    }
    if (!nested.selfClosing) {
      pushXmlTagStack(stack, counts, nested.tagLower);
    }
    j = nested.nextIndex;
  }
  return null;
}

export function* iterateXmlElements(
  src: string,
  tagNames: string | readonly string[],
  options?: { headerOnly?: boolean; pairedOnly?: boolean },
): Generator<XmlElementMatch> {
  const names = typeof tagNames === 'string' ? [tagNames] : tagNames;
  const targets = new Set(names.map((n) => n.toLowerCase()));
  let i = 0;
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt === -1) break;
    const skipped = skipXmlSpecial(src, lt);
    if (skipped !== null) {
      i = skipped;
      continue;
    }
    if (src.startsWith('</', lt)) {
      const close = matchXmlCloseTag(src, lt);
      i = close ? close.nextIndex : lt + 2;
      continue;
    }
    const open = readXmlOpenTag(src, lt);
    if (!open) {
      i = lt + 1;
      continue;
    }
    if (!targets.has(open.tagLower)) {
      i = open.nextIndex;
      continue;
    }
    if (options?.headerOnly) {
      yield { ...open, innerXml: '' };
      i = open.nextIndex;
      continue;
    }
    if (open.selfClosing) {
      if (!options?.pairedOnly) {
        yield { ...open, innerXml: '' };
      }
      i = open.nextIndex;
      continue;
    }
    const matched = findMatchingXmlClose(src, open.nextIndex, open.tagLower);
    if (!matched) {
      break;
    }
    yield {
      ...open,
      innerXml: src.slice(open.nextIndex, matched.contentEnd),
      nextIndex: matched.nextIndex,
    };
    i = matched.nextIndex;
  }
}

export function findFirstXmlElement(
  src: string,
  tagNames: string | readonly string[],
  options?: { headerOnly?: boolean; pairedOnly?: boolean },
): XmlElementMatch | null {
  for (const el of iterateXmlElements(src, tagNames, options)) {
    return el;
  }
  return null;
}

function isAsciiWhitespace(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13;
}

/**
 * Linear-time O(n) XML attribute parser with strict header/attribute caps
 * (throws explicitly on overflow instead of silently truncating) and prototype-key guards.
 */
export function parseAttributes(tagHeader: string): Record<string, string> {
  if (tagHeader.length > MAX_TAG_HEADER_CHARS) {
    throw new Error(`XML tag header exceeds maximum allowed length (${MAX_TAG_HEADER_CHARS} chars).`);
  }
  const attrs: Record<string, string> = {};
  const len = tagHeader.length;
  let i = 0;
  let count = 0;

  while (i < len) {
    // Advance to the start of the next candidate attribute name, skipping any stray quoted strings
    while (i < len && !isAttrNameChar(tagHeader.charCodeAt(i))) {
      const chCode = tagHeader.charCodeAt(i);
      if (chCode === 34 || chCode === 39) {
        const close = tagHeader.indexOf(chCode === 34 ? '"' : "'", i + 1);
        if (close !== -1) {
          i = close + 1;
          continue;
        }
      }
      i++;
    }
    if (i >= len) break;

    const nameStart = i;
    while (i < len && isAttrNameChar(tagHeader.charCodeAt(i))) {
      i++;
    }
    const nameEnd = i;

    // Skip optional whitespace before '='
    while (i < len && isAsciiWhitespace(tagHeader.charCodeAt(i))) {
      i++;
    }
    if (i >= len || tagHeader.charCodeAt(i) !== 61 /* '=' */) {
      continue;
    }
    i++; // consume '='

    // Skip optional whitespace after '='
    while (i < len && isAsciiWhitespace(tagHeader.charCodeAt(i))) {
      i++;
    }
    if (i >= len) {
      continue;
    }
    const quoteCode = tagHeader.charCodeAt(i);
    if (quoteCode !== 34 /* '"' */ && quoteCode !== 39 /* "'" */) {
      continue;
    }
    const quoteChar = quoteCode === 34 ? '"' : "'";
    i++; // consume opening quote

    const valStart = i;
    const closeQuote = tagHeader.indexOf(quoteChar, valStart);
    if (closeQuote === -1) {
      throw new Error('Malformed XML tag header: unterminated attribute quote.');
    }
    const key = tagHeader.slice(nameStart, nameEnd);
    const rawVal = tagHeader.slice(valStart, closeQuote);
    i = closeQuote + 1;

    if (!FORBIDDEN_ATTR_KEYS.has(key)) {
      count++;
      if (count > MAX_ATTRS_PER_TAG) {
        throw new Error(`XML tag exceeds maximum allowed attribute count (${MAX_ATTRS_PER_TAG}).`);
      }
      attrs[key] = unescapeXml(rawVal);
    }
  }

  return attrs;
}

/**
 * Parses PoB1 `<Spec masteryEffects="{nodeId,effectId},...">` into `TreeSpec.masteryEffects`.
 * Resolves `effectId` against `tree.nodes[nodeId]?.masteryEffects` (with global mastery lookup fallback)
 * to produce `stats.join('\n')`, falling back to `String(effectId)` when the tree is not hydrated.
 */
export function parseMasteryEffectsAttr(
  raw: string | undefined,
  tree?: PassiveTreeData,
): Record<number, string> {
  const result: Record<number, string> = {};
  if (!raw) return result;

  let globalEffectLookup: Map<number, string[]> | null = null;
  const pairRegex = /\{(\d+)\s*,\s*(\d+)\}/g;
  let match: RegExpExecArray | null;
  while ((match = pairRegex.exec(raw)) !== null) {
    const nodeId = Number(match[1]);
    const effectId = Number(match[2]);
    if (!Number.isFinite(nodeId) || !Number.isFinite(effectId) || nodeId <= 0 || effectId <= 0) {
      continue;
    }

    const node = tree?.nodes[nodeId];
    const directEffect = node?.masteryEffects?.find((eff) => eff.id === effectId);
    if (directEffect && directEffect.stats.length > 0) {
      result[nodeId] = directEffect.stats.join('\n');
      continue;
    }

    if (tree) {
      if (!globalEffectLookup) {
        globalEffectLookup = new Map<number, string[]>();
        for (const treeNode of Object.values(tree.nodes)) {
          if (!treeNode.masteryEffects) continue;
          for (const eff of treeNode.masteryEffects) {
            if (!globalEffectLookup.has(eff.id) && eff.stats.length > 0) {
              globalEffectLookup.set(eff.id, eff.stats);
            }
          }
        }
      }
      const fallbackStats = globalEffectLookup.get(effectId);
      if (fallbackStats && fallbackStats.length > 0) {
        result[nodeId] = fallbackStats.join('\n');
        continue;
      }
    }

    result[nodeId] = String(effectId);
  }

  return result;
}

/**
 * Serializes `TreeSpec.masteryEffects` back into PoB1's `{nodeId,effectId},...` attribute format.
 */
export function serializeMasteryEffectsAttr(
  masteryEffects: Record<number, string> | undefined,
  tree?: PassiveTreeData,
): string {
  if (!masteryEffects) return '';

  const entries = Object.entries(masteryEffects)
    .map(([nodeIdStr, value]) => ({ nodeId: Number(nodeIdStr), value: value?.trim() ?? '' }))
    .filter((entry) => Number.isFinite(entry.nodeId) && entry.nodeId > 0 && entry.value.length > 0)
    .sort((a, b) => a.nodeId - b.nodeId);

  if (entries.length === 0) return '';

  let globalStatsToId: Map<string, number> | null = null;
  const normalizeStats = (text: string): string =>
    text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .join('\n')
      .toLowerCase();

  const pairs: string[] = [];
  for (const { nodeId, value } of entries) {
    if (/^\d+$/.test(value)) {
      pairs.push(`{${nodeId},${value}}`);
      continue;
    }

    const normalizedTarget = normalizeStats(value);
    const node = tree?.nodes[nodeId];
    const directMatch = node?.masteryEffects?.find(
      (eff) => normalizeStats(eff.stats.join('\n')) === normalizedTarget,
    );
    if (directMatch) {
      pairs.push(`{${nodeId},${directMatch.id}}`);
      continue;
    }

    if (tree) {
      if (!globalStatsToId) {
        globalStatsToId = new Map<string, number>();
        for (const treeNode of Object.values(tree.nodes)) {
          if (!treeNode.masteryEffects) continue;
          for (const eff of treeNode.masteryEffects) {
            const key = normalizeStats(eff.stats.join('\n'));
            if (key && !globalStatsToId.has(key)) {
              globalStatsToId.set(key, eff.id);
            }
          }
        }
      }
      const globalMatch = globalStatsToId.get(normalizedTarget);
      if (globalMatch !== undefined) {
        pairs.push(`{${nodeId},${globalMatch}}`);
      }
    }
  }

  return pairs.join(',');
}

/**
 * Parses `<Overrides><Override nodeId="..." dn="...">stat lines</Override></Overrides>`
 * (Tattoos, Runegrafts and conquered Notables) into `TreeSpec.nodeOverrides`.
 */
export function parseNodeOverrides(
  specInner: string,
): NonNullable<TreeSpec['nodeOverrides']> {
  const overrides: NonNullable<TreeSpec['nodeOverrides']> = {};
  for (const el of iterateXmlElements(specInner, 'Override')) {
    const attrs = parseAttributes(el.attrText);
    const nodeId = Number(attrs.nodeId);
    if (!Number.isFinite(nodeId) || nodeId <= 0) continue;
    const name = attrs.dn?.trim() || undefined;
    const conqueredBy = attrs.conqueredBy?.trim();
    const rawBody = unescapeXml(el.innerXml);
    const stats = rawBody
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    overrides[nodeId] = {
      ...(name ? { name } : {}),
      ...(conqueredBy ? { conqueredBy } : {}),
      stats,
    };
  }
  return overrides;
}

/**
 * Serializes `TreeSpec.nodeOverrides` into PoB `<Override ...>` XML lines (indented for `<Overrides>`).
 */
export function serializeNodeOverrides(
  nodeOverrides: TreeSpec['nodeOverrides'],
): string[] {
  if (!nodeOverrides) return [];
  const entries = Object.entries(nodeOverrides)
    .map(([nodeIdStr, data]) => ({ nodeId: Number(nodeIdStr), data }))
    .filter((entry) => Number.isFinite(entry.nodeId) && entry.nodeId > 0)
    .sort((a, b) => a.nodeId - b.nodeId);

  const lines: string[] = [];
  for (const { nodeId, data } of entries) {
    const dnAttr = data.name ? ` dn="${escapeXml(data.name)}"` : '';
    const ownerAttr = data.conqueredBy?.trim() ? ` conqueredBy="${escapeXml(data.conqueredBy.trim())}"` : '';
    const stats = data.stats.map((s) => s.trim()).filter(Boolean);
    if (stats.length > 0) {
      lines.push(`        <Override nodeId="${nodeId}"${dnAttr}${ownerAttr}>`);
      for (const stat of stats) {
        lines.push(`          ${escapeXml(stat)}`);
      }
      lines.push(`        </Override>`);
    } else {
      lines.push(`        <Override nodeId="${nodeId}"${dnAttr}${ownerAttr} />`);
    }
  }
  return lines;
}

/**
 * Extracts `<ModRange id="N" range="X"/>` entries from raw PoB `<Item>` inner XML/text.
 */
export function extractModRanges(rawText: string): Map<number, number> {
  const ranges = new Map<number, number>();
  for (const el of iterateXmlElements(rawText, 'ModRange', { headerOnly: true })) {
    const attrs = parseAttributes(el.attrText);
    const id = Number(attrs.id);
    const range = Number(attrs.range);
    if (Number.isFinite(id) && id > 0 && Number.isFinite(range)) {
      ranges.set(id, range);
    }
  }
  return ranges;
}

export interface ItemVariantSelection {
  activeVariants: Set<number>;
  usesVariantGroups: boolean;
  selectedVersion?: number;
  variantGroupSelections: Map<number, number>;
  /** Selected Runeforging base variant index (`Selected Base Variant: N`, default `1`). */
  selectedBase?: number;
  /** Whether the item declares `Base Variant:` / `Selected Base Variant:` entries. */
  hasBaseVariants?: boolean;
}

/**
 * Extracts variant IDs from `{variant:1,2,3}` tag on a PoB mod line.
 */
export function parseModLineVariantTag(line: string): number[] | null {
  const match = line.match(/\{variant:([\d,\s]+)\}/i);
  if (!match) return null;
  const ids = match[1]!
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
  return ids.length > 0 ? ids : null;
}

/**
 * Extracts base variant IDs from `{base:1,2}` tag on a PoB2 Runeforging mod/base line.
 */
export function parseModLineBaseTag(line: string): number[] | null {
  const match = line.match(/\{base:([\d,\s]+)\}/i);
  if (!match) return null;
  const ids = match[1]!
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
  return ids.length > 0 ? ids : null;
}

/**
 * Extracts range number(s) from `{range:0.5}` (or comma-separated `{range:0.5,1}`) tag on a PoB mod line.
 */
export function parseModLineRangeTag(line: string): number[] | null {
  const match = line.match(/\{range:([^}]+)\}/i);
  if (!match) return null;
  const values = match[1]!
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n));
  return values.length > 0 ? values : null;
}

/**
 * Evaluates whether a PoB item mod line should be kept given the item's active variant/version/base selection.
 * Mirrors upstream PoB `ItemClass:CheckModLineVariant`.
 */
export function shouldIncludeVariantLine(line: string, selection: ItemVariantSelection): boolean {
  const variantIds = parseModLineVariantTag(line);
  const baseIds = parseModLineBaseTag(line);
  const versionMatch = line.match(/\{version:([\d,\s]+)\}/i);
  const groupMatch = line.match(/\{group:([\d,\s]+)\}/i);

  if (baseIds) {
    const effectiveBase = selection.selectedBase ?? (selection.hasBaseVariants ? 1 : 1);
    if (!baseIds.includes(effectiveBase)) {
      return false;
    }
  }

  if (selection.usesVariantGroups) {
    if (versionMatch) {
      const versionIds = versionMatch[1]!
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n));
      if (selection.selectedVersion === undefined || !versionIds.includes(selection.selectedVersion)) {
        return false;
      }
    }
    if (groupMatch) {
      if (!variantIds) return false;
      const groupIds = groupMatch[1]!
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n) && n > 0);
      for (const gid of groupIds) {
        const selectedForGroup = selection.variantGroupSelections.get(gid);
        if (selectedForGroup !== undefined && variantIds.includes(selectedForGroup)) {
          return true;
        }
      }
      return false;
    }
    if (!variantIds) return true;
    return variantIds.some((id) => selection.activeVariants.has(id));
  }

  if (!variantIds) return true;
  return variantIds.some((id) => selection.activeVariants.has(id));
}

const ANTONYM_WORDS: Record<string, string> = {
  increased: 'reduced',
  reduced: 'increased',
  more: 'less',
  less: 'more',
};

function decimalPlaces(numStr: string): number {
  const dotIdx = numStr.indexOf('.');
  return dotIdx >= 0 ? numStr.length - dotIdx - 1 : 0;
}

function roundInterpolatedValue(rawValue: number, decimals: number): number {
  if (decimals <= 0) {
    // Match PoB `math.floor(min + (max - min) * r + 0.5)` (symmetric for negative numbers)
    return rawValue >= 0 ? Math.floor(rawValue + 0.5) : Math.ceil(rawValue - 0.5);
  }
  const scale = 10 ** decimals;
  return Math.round(rawValue * scale) / scale;
}

function formatInterpolatedNumber(value: number, decimals: number): string {
  if (Object.is(value, -0)) return '0';
  if (decimals <= 0) return String(value);
  return String(Number(value.toFixed(decimals)));
}

/**
 * Interpolates PoB `(min-max)` ranges on a mod line using `{range:X}` / `<ModRange>` (default `0.5`).
 * Also handles in-game Alt+Ctrl+C advanced copy `current(min-max)` by keeping `current`.
 * MUST be invoked BEFORE stripping `{...}` tags.
 */
export function interpolateModRanges(line: string, rangeValues?: number | number[]): string {
  let processed = normalizeNumericRangeSeparators(stripRolledValueRanges(line));

  // Strip non-numeric advanced copy enum ranges like `Fire(Fire-Cold)` -> `Fire`
  processed = processed.replace(
    /([A-Za-z\u3400-\u9fff]+)\s*[（(]([A-Za-z\u3400-\u9fff][A-Za-z\u3400-\u9fff\s']*(?:-|–|~|至)[A-Za-z\u3400-\u9fff][A-Za-z\u3400-\u9fff\s']*)[）)]/g,
    '$1',
  );

  // Determine range array: explicit param > inline {range:...} > default 0.5
  let ranges: number[];
  if (typeof rangeValues === 'number' && Number.isFinite(rangeValues)) {
    ranges = [rangeValues];
  } else if (Array.isArray(rangeValues) && rangeValues.length > 0) {
    ranges = rangeValues;
  } else {
    ranges = parseModLineRangeTag(processed) ?? [0.5];
  }

  let rangeIdx = 0;
  processed = processed.replace(
    /([+-]?)\(([+-]?\d+(?:\.\d+)?)-([+-]?\d+(?:\.\d+)?)\)/g,
    (_full, sign: string, minStr: string, maxStr: string) => {
      const r = ranges[rangeIdx] ?? ranges[0] ?? 0.5;
      rangeIdx++;
      const min = Number(minStr);
      const max = Number(maxStr);
      const decimals = Math.max(decimalPlaces(minStr), decimalPlaces(maxStr));
      let val = roundInterpolatedValue(min + (max - min) * r, decimals);
      if (sign === '-') {
        val = -val;
      }
      const formatted = formatInterpolatedNumber(val, decimals);
      if (sign === '+' && val > 0) {
        return `+${formatted}`;
      }
      return formatted;
    },
  );

  // Convert negative percentage + antonym word (`-10% increased` -> `10% reduced`) matching PoB ItemTools.lua
  processed = processed.replace(
    /-(\d+(?:\.\d+)?%)\s+(increased|reduced|more|less)\b/gi,
    (_full, pct: string, word: string) => {
      const antonym = ANTONYM_WORDS[word.toLowerCase()];
      return antonym ? `${pct} ${antonym}` : `-${pct} ${word}`;
    },
  );

  return processed;
}

/**
 * Canonical PoE 1 Utility Flask base names for resolving MAGIC flasks like
 * `"Alchemist's Granite Flask of the Armadillo"` -> `"Granite Flask"`.
 */
export const CANONICAL_UTILITY_FLASK_BASES: readonly string[] = [
  'Granite Flask',
  'Jade Flask',
  'Quicksilver Flask',
  'Silver Flask',
  'Diamond Flask',
  'Amethyst Flask',
  'Ruby Flask',
  'Sapphire Flask',
  'Topaz Flask',
  'Bismuth Flask',
  'Quartz Flask',
  'Sulphur Flask',
  'Basalt Flask',
  'Stibnite Flask',
  'Aquamarine Flask',
  'Corundum Flask',
  'Gold Flask',
  'Iron Flask',
] as const;

const UTILITY_FLASK_PATTERNS: Array<{ base: string; regex: RegExp }> =
  CANONICAL_UTILITY_FLASK_BASES.map((base) => ({
    base,
    regex: new RegExp(`\\b${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i'),
  }));

/**
 * Extracts the canonical Utility Flask base name from a MAGIC (or NORMAL) flask display name.
 * Returns `null` if the item name does not match a known utility flask base.
 */
export function resolveMagicUtilityFlaskBase(name: string): string | null {
  if (!name || !/flask/i.test(name)) return null;
  for (const entry of UTILITY_FLASK_PATTERNS) {
    if (entry.regex.test(name)) {
      return entry.base;
    }
  }
  return null;
}

/**
 * Extracts ONLY the active `<ConfigSet>` inner XML matching `<Config activeConfigSet="...">`.
 * Falls back to legacy direct `<Config>` children when no `<ConfigSet>` blocks are present.
 */
export function extractActiveConfigSetXml(xml: string): string {
  const configMatch = findFirstXmlElement(xml, 'Config');
  if (!configMatch) return '';

  const configAttrs = parseAttributes(configMatch.attrText);
  const configInner = configMatch.innerXml;
  if (!configInner.trim()) return '';

  const requestedId = configAttrs.activeConfigSet || '1';
  const sets: Array<{ id: string; inner: string }> = [];
  for (const setEl of iterateXmlElements(configInner, 'ConfigSet')) {
    const setAttrs = parseAttributes(setEl.attrText);
    const id = setAttrs.id || String(sets.length + 1);
    sets.push({ id, inner: setEl.innerXml });
  }

  if (sets.length === 0) {
    // Legacy PoB XML without <ConfigSet> wrappers
    return configInner;
  }

  const exactMatch = sets.find((s) => s.id === requestedId);
  if (exactMatch) return exactMatch.inner;

  const numericIdx = Number(requestedId) - 1;
  if (Number.isFinite(numericIdx) && numericIdx >= 0 && numericIdx < sets.length) {
    return sets[numericIdx]!.inner;
  }

  return sets[0]!.inner;
}

/**
 * Extracts enabled `<CustomModifierBlock>` text lines from an active `<ConfigSet>` XML snippet.
 * Matches PoB `ConfigTab.lua` semantics: enabled unless `enabled="false"`.
 */
export function extractCustomModifierBlocks(configXml: string): string[] {
  const results: string[] = [];
  for (const blockEl of iterateXmlElements(configXml, 'CustomModifierBlock')) {
    const attrs = parseAttributes(blockEl.attrText);
    if (attrs.enabled === 'false') continue;
    const text = unescapeXml(blockEl.innerXml)
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .join('\n');
    if (text) {
      results.push(text);
    }
  }
  return results;
}

/**
 * Parses official PoB2 `set1`/`set2`/`set3` flags and WebPoB `weaponSets="1,2,3"`.
 */
export function parseSkillWeaponSets(
  attrs: Record<string, string>,
  game: GameId,
): WeaponSetId[] | undefined {
  const hasSet1Attr = attrs.set1 !== undefined;
  const hasSet2Attr = attrs.set2 !== undefined;
  const hasSet3Attr = attrs.set3 !== undefined;

  if (hasSet1Attr || hasSet2Attr || hasSet3Attr) {
    const sets: WeaponSetId[] = [];
    if (attrs.set1 === 'true') sets.push(1);
    if (attrs.set2 === 'true') sets.push(2);
    // Pre-v0.25 unrestricted skills also apply to the newly introduced third set.
    if (hasSet3Attr ? attrs.set3 === 'true' : attrs.set1 === 'true' && attrs.set2 === 'true') sets.push(3);
    return sets;
  }

  if (attrs.weaponSets) {
    const parsed = attrs.weaponSets
      .split(',')
      .map((v) => Number(v.trim()))
      .filter((v): v is WeaponSetId => v === 1 || v === 2 || v === 3);
    return [...new Set(parsed)];
  }

  return game === 'poe2' ? [1, 2, 3] : undefined;
}

import type {
  EquipmentSlotId,
  Poe2BuildPlannerMetadata,
  Poe2BuildPlannerRichTextSegment,
  Poe2PlannerSlotNote,
  Poe2PlannerSlotNoteMode,
} from './types.js';

export const POE2_PLANNER_MAX_META_LENGTH = 160;
export const POE2_PLANNER_MAX_TEXT_LENGTH = 4_000;
/**
 * Upper bound for combined/imported per-slot hints (e.g. an equipped item's auto-generated
 * summary plus a full 4,000-char custom note) so `.build` export -> re-import stays lossless.
 */
export const POE2_PLANNER_MAX_SLOT_TEXT_LENGTH = 8_000;
export const POE2_PLANNER_MAX_SLOT_NOTES = 32;

/**
 * All PoE 2 equipment, flask, charm, and weapon-swap slots exportable to official `.build`
 * `inventory_slots[]` entries (ordered for clean UI presentation: main gear -> flasks/charms -> swap sets).
 */
export const POE2_PLANNER_SLOTS: readonly EquipmentSlotId[] = [
  'Weapon 1',
  'Weapon 2',
  'Helmet',
  'Body Armour',
  'Gloves',
  'Boots',
  'Amulet',
  'Ring 1',
  'Ring 2',
  'Ring 3',
  'Belt',
  'Flask 1',
  'Flask 2',
  'Charm 1',
  'Charm 2',
  'Charm 3',
  'Charm 4',
  'Charm 5',
  'Charm 6',
  'Weapon 1 Swap',
  'Weapon 2 Swap',
  'Weapon 1 Set 3',
  'Weapon 2 Set 3',
];

const POE2_PLANNER_SLOT_SET = new Set<string>(POE2_PLANNER_SLOTS);

export const POE2_PLANNER_SLOT_NOTE_MODES: readonly Poe2PlannerSlotNoteMode[] = [
  'prepend',
  'append',
  'replace',
];

const NAMED_GGG_STYLE_TAGS = new Set<string>([
  'b',
  'm',
  'gold',
  'red',
  'blue',
  'orange',
  'grey',
  'gray',
  'silver',
  'white',
  'green',
  'cyan',
  'yellow',
  'purple',
  'pink',
  'default',
  'normal',
  'magic',
  'rare',
  'unique',
  'crafted',
  'enchanted',
  'corrupted',
  'augmented',
]);

const GGG_TAG_OPEN_RE = /^<([a-zA-Z][a-zA-Z0-9_-]*(?:\([^)]*\))?|#[0-9a-fA-F]{3,8})>\{/;
const GGG_RGB_RE = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i;
const GGG_HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const POE2_CLIENT_KEY_MARKUP_RE = /\[[A-Za-z0-9_]+\|([^\]]+)\]/g;

export function isValidPoe2PlannerSlot(slot: unknown): slot is EquipmentSlotId {
  return typeof slot === 'string' && POE2_PLANNER_SLOT_SET.has(slot);
}

export function normalizePoe2PlannerSlotNoteMode(mode: unknown): Poe2PlannerSlotNoteMode {
  return mode === 'append' || mode === 'replace' ? mode : 'prepend';
}

function normalizeAllowedGggTag(rawTag: string): { normalizedTag: string; color?: string; bold?: boolean } | null {
  const trimmed = rawTag.trim();
  const lower = trimmed.toLowerCase();
  if (NAMED_GGG_STYLE_TAGS.has(lower)) {
    if (lower === 'b') return { normalizedTag: 'b', bold: true };
    if (lower === 'm') return { normalizedTag: 'm' };
    const color =
      lower === 'gray'
        ? 'grey'
        : lower === 'rare'
          ? 'gold'
          : lower === 'unique'
            ? 'orange'
            : lower === 'magic' || lower === 'crafted' || lower === 'augmented'
              ? 'blue'
              : lower === 'corrupted'
                ? 'red'
                : lower === 'normal' || lower === 'default'
                  ? 'white'
                  : lower === 'enchanted'
                    ? 'cyan'
                    : lower;
    return { normalizedTag: lower, color };
  }
  const rgbMatch = GGG_RGB_RE.exec(trimmed);
  if (rgbMatch) {
    const r = Number(rgbMatch[1]);
    const g = Number(rgbMatch[2]);
    const b = Number(rgbMatch[3]);
    if (r <= 255 && g <= 255 && b <= 255) {
      const rgb = `rgb(${r}, ${g}, ${b})`;
      return { normalizedTag: rgb, color: rgb };
    }
    return null;
  }
  if (GGG_HEX_RE.test(trimmed)) {
    return { normalizedTag: lower, color: lower };
  }
  return null;
}

/**
 * Sanitizes user-authored PoE 2 BuildPlanner rich text in O(n):
 * - Normalizes line endings (`\r\n` / `\r` -> `\n`) and strips client `[Key|Display]` syntax to `Display`.
 * - Preserves valid official GGG markup tags (`<red>{...}`, `<gold>{...}`, `<blue>{...}`, `<orange>{...}`,
 *   `<grey>{...}`, `<b>{...}`, `<rgb(r,g,b)>{...}`, `<#RRGGBB>{...}`), auto-closing any dangling tags.
 * - Replaces stray literal `{` / `}` outside GGG markup with `(` / `)` so the in-game client parser never breaks.
 */
export function sanitizePoe2BuildPlannerRichText(raw: string): string {
  if (!raw) return '';
  const input = String(raw)
    .replace(/\r\n?/g, '\n')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
    .replace(POE2_CLIENT_KEY_MARKUP_RE, '$1');

  const out: string[] = [];
  const stack: Array<'tag' | 'literal'> = [];

  for (let i = 0; i < input.length; ) {
    const ch = input[i]!;
    if (ch === '<') {
      const match = GGG_TAG_OPEN_RE.exec(input.slice(i));
      if (match) {
        const allowed = normalizeAllowedGggTag(match[1]!);
        if (allowed) {
          out.push(`<${allowed.normalizedTag}>{`);
          stack.push('tag');
          i += match[0].length;
          continue;
        }
      }
    }
    if (ch === '{') {
      out.push('(');
      stack.push('literal');
      i += 1;
      continue;
    }
    if (ch === '}') {
      const top = stack.pop();
      if (top === 'tag') {
        out.push('}');
      } else {
        out.push(')');
      }
      i += 1;
      continue;
    }
    out.push(ch);
    i += 1;
  }

  // Auto-close any dangling GGG markup tags so exported `.build` files are always syntactically balanced.
  while (stack.length > 0) {
    const top = stack.pop();
    if (top === 'tag') {
      out.push('}');
    }
  }

  return out.join('');
}

/**
 * Parses PoE 2 BuildPlanner rich text into XSS-safe styled segments for live in-game tooltip preview.
 */
export function parsePoe2BuildPlannerRichText(raw: string): Poe2BuildPlannerRichTextSegment[] {
  if (!raw) return [];
  const sanitized = sanitizePoe2BuildPlannerRichText(raw);
  const segments: Poe2BuildPlannerRichTextSegment[] = [];
  const styleStack: Array<{ color?: string; bold?: boolean }> = [{}];
  let buffer = '';

  const flush = () => {
    if (!buffer) return;
    const current = styleStack[styleStack.length - 1]!;
    const prev = segments[segments.length - 1];
    if (prev && prev.color === current.color && prev.bold === current.bold) {
      prev.text += buffer;
    } else {
      segments.push({
        text: buffer,
        ...(current.color ? { color: current.color } : {}),
        ...(current.bold ? { bold: true } : {}),
      });
    }
    buffer = '';
  };

  for (let i = 0; i < sanitized.length; ) {
    const ch = sanitized[i]!;
    if (ch === '<') {
      const match = GGG_TAG_OPEN_RE.exec(sanitized.slice(i));
      if (match) {
        const allowed = normalizeAllowedGggTag(match[1]!);
        if (allowed) {
          flush();
          const parent = styleStack[styleStack.length - 1]!;
          styleStack.push({
            color: allowed.color ?? parent.color,
            bold: allowed.bold || parent.bold || undefined,
          });
          i += match[0].length;
          continue;
        }
      }
    }
    if (ch === '}' && styleStack.length > 1) {
      flush();
      styleStack.pop();
      i += 1;
      continue;
    }
    buffer += ch;
    i += 1;
  }
  flush();
  return segments;
}

export function stripPoe2ClientKeyMarkup(text: string): string {
  return text ? String(text).replace(POE2_CLIENT_KEY_MARKUP_RE, '$1') : '';
}

/**
 * Truncates a string to at most `maxLength` UTF-16 code units without splitting a surrogate pair
 * (never leaves a trailing lone high surrogate that UTF-8 encoding would turn into U+FFFD).
 */
export function sliceUtf16Safe(text: string, maxLength: number): string {
  if (!text || maxLength <= 0) return '';
  if (text.length <= maxLength) return text;
  let end = maxLength;
  const lastCode = text.charCodeAt(end - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    end -= 1;
  }
  return text.slice(0, end);
}

/**
 * Sanitizes and truncates PoE 2 BuildPlanner rich text to at most `maxLength` UTF-16 code units
 * without splitting GGG `<tag>{` prefixes, leaving unbalanced braces, splitting surrogate pairs,
 * or emitting empty trailing `<tag>{}` wrappers.
 */
export function truncatePoe2PlannerRichText(
  raw: string,
  maxLength = POE2_PLANNER_MAX_TEXT_LENGTH,
): string {
  const text = sanitizePoe2BuildPlannerRichText(raw).trim();
  if (text.length <= maxLength) return text;
  if (maxLength <= 0) return '';

  const openTagStarts: number[] = [];
  let out = '';
  let i = 0;

  while (i < text.length) {
    const ch = text[i]!;
    if (ch === '<') {
      const match = GGG_TAG_OPEN_RE.exec(text.slice(i));
      if (match && normalizeAllowedGggTag(match[1]!)) {
        const token = match[0];
        const nextDepth = openTagStarts.length + 1;
        // Require room for the opening tag, at least one content unit, and closing braces.
        if (out.length + token.length + nextDepth > maxLength) break;
        openTagStarts.push(out.length);
        out += token;
        i += token.length;
        continue;
      }
    }
    if (ch === '}' && openTagStarts.length > 0) {
      const nextDepth = openTagStarts.length - 1;
      if (out.length + 1 + nextDepth > maxLength) break;
      openTagStarts.pop();
      out += '}';
      i += 1;
      continue;
    }
    const cp = text.codePointAt(i)!;
    const token = String.fromCodePoint(cp);
    if (out.length + token.length + openTagStarts.length > maxLength) break;
    out += token;
    i += token.length;
  }

  // Drop any trailing open tags that received zero inner content before truncation.
  while (openTagStarts.length > 0) {
    const tagStart = openTagStarts[openTagStarts.length - 1]!;
    const afterTag = out.slice(tagStart);
    const match = GGG_TAG_OPEN_RE.exec(afterTag);
    if (match && match[0].length === afterTag.length) {
      out = out.slice(0, tagStart);
      openTagStarts.pop();
    } else {
      break;
    }
  }

  return out + '}'.repeat(openTagStarts.length);
}

/**
 * Combines an optional auto-generated item hint with an optional personalized per-slot note
 * using the single shared merge rule (`prepend` / `append` / `replace`) for both `.build` export and UI preview.
 */
export function combinePoe2PlannerSlotHint(
  autoHint: string | undefined,
  customNote: Poe2PlannerSlotNote | undefined,
): string | undefined {
  const cleanAuto = autoHint?.trim() ?? '';
  const cleanCustom = customNote?.text ? sanitizePoe2BuildPlannerRichText(customNote.text).trim() : '';
  if (!cleanCustom) {
    return cleanAuto ? truncatePoe2PlannerRichText(cleanAuto, POE2_PLANNER_MAX_SLOT_TEXT_LENGTH) : undefined;
  }
  if (!cleanAuto) return truncatePoe2PlannerRichText(cleanCustom, POE2_PLANNER_MAX_SLOT_TEXT_LENGTH);
  const mode = normalizePoe2PlannerSlotNoteMode(customNote?.mode);
  const combined =
    mode === 'replace'
      ? cleanCustom
      : mode === 'append'
        ? `${cleanAuto}\n\n${cleanCustom}`
        : `${cleanCustom}\n\n${cleanAuto}`;
  return truncatePoe2PlannerRichText(combined, POE2_PLANNER_MAX_SLOT_TEXT_LENGTH);
}

/**
 * Validates and normalizes `Build.poe2Planner` metadata safely (drops unknown/prototype keys,
 * clamps lengths without splitting UTF-16 surrogates, and omits empty sections).
 * Returns `undefined` when nothing meaningful remains.
 */
export function sanitizePoe2BuildPlannerMetadata(raw: unknown): Poe2BuildPlannerMetadata | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  const next: Poe2BuildPlannerMetadata = {};

  if (typeof rec.name === 'string') {
    const name = sliceUtf16Safe(
      stripPoe2ClientKeyMarkup(rec.name).replace(/\r\n?/g, ' ').trim(),
      POE2_PLANNER_MAX_META_LENGTH,
    ).trim();
    if (name) next.name = name;
  }
  if (typeof rec.author === 'string') {
    const author = sliceUtf16Safe(
      stripPoe2ClientKeyMarkup(rec.author).replace(/\r\n?/g, ' ').trim(),
      POE2_PLANNER_MAX_META_LENGTH,
    ).trim();
    if (author) next.author = author;
  }
  if (typeof rec.description === 'string') {
    const rawDesc = rec.description
      .replace(/\r\n?/g, '\n')
      .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
      .trim();
    const description =
      rawDesc.length > POE2_PLANNER_MAX_TEXT_LENGTH
        ? truncatePoe2PlannerRichText(rawDesc, POE2_PLANNER_MAX_TEXT_LENGTH)
        : rawDesc;
    if (description) next.description = description;
  }
  if (rec.slotNotes && typeof rec.slotNotes === 'object' && !Array.isArray(rec.slotNotes)) {
    const cleanSlots: Partial<Record<EquipmentSlotId, Poe2PlannerSlotNote>> = {};
    let count = 0;
    for (const [slotKey, entry] of Object.entries(rec.slotNotes as Record<string, unknown>)) {
      if (count >= POE2_PLANNER_MAX_SLOT_NOTES) break;
      if (!isValidPoe2PlannerSlot(slotKey)) continue;
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const entryRec = entry as Record<string, unknown>;
      if (typeof entryRec.text !== 'string') continue;
      const rawText = entryRec.text
        .replace(/\r\n?/g, '\n')
        .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
        .trim();
      const text =
        rawText.length > POE2_PLANNER_MAX_SLOT_TEXT_LENGTH
          ? truncatePoe2PlannerRichText(rawText, POE2_PLANNER_MAX_SLOT_TEXT_LENGTH)
          : rawText;
      if (!text) continue;
      const mode = normalizePoe2PlannerSlotNoteMode(entryRec.mode);
      cleanSlots[slotKey] = mode === 'prepend' ? { text } : { text, mode };
      count += 1;
    }
    if (count > 0) next.slotNotes = cleanSlots;
  }

  return Object.keys(next).length > 0 ? next : undefined;
}

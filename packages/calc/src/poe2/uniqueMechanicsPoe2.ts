import { KeywordFlag, isOffHandWeaponSlot } from '@webpob/core';
import type { Build, Item, Mod, ModType, PassiveNode } from '@webpob/core';
import { normalizeStatLineToEn } from '@webpob/i18n';
import { isKalandrasTouch } from '../calcSharedHelpers.js';
import type { ModDB } from '../modDb.js';
import { parseModLines, type ParseModOptions } from '../modParser.js';
import type { EquippedItemEntry, ItemWithSocketCounts } from '../uniqueMechanicsRuntime.js';

function mkMod(
  name: string,
  type: ModType,
  value: number | boolean | string,
  source: string,
  flags = 0,
  keywordFlags = 0,
): Mod {
  return { name, type, value, flags, keywordFlags, source };
}

/**
 * Strips PoB XML brace tags (`{enchant}`, `{rune}`, `{crafted}`, `{fractured}`, `{range:0.5}`)
 * and normalizes localized lines to canonical English.
 */
function cleanModLine(raw: string): string {
  const stripped = raw.replace(/\{[^}]*\}/g, '').trim();
  return normalizeStatLineToEn(stripped).trim();
}

function collectCleanItemLines(item: Item): string[] {
  const out: string[] = [];
  for (const raw of [...item.implicits, ...item.explicits]) {
    for (const part of raw.split(/\r?\n/)) {
      const cleaned = cleanModLine(part);
      if (cleaned) out.push(cleaned);
    }
  }
  return out;
}

/**
 * PoB-authentic integer truncation with IEEE-754 epsilon guard
 * (prevents e.g. `1.5 * 1.2 * 100 = 179.99999999999997` truncating to `179` instead of `180`).
 */
function truncPoB(n: number): number {
  return Math.trunc(n + Math.sign(n) * 1e-9);
}

function normalizeName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

function getRawModsForStat(db: ModDB, statName: string): readonly Mod[] {
  for (const [key, list] of db.entriesByPrefix(statName)) {
    if (key === statName) return list;
  }
  return [];
}

// CalcOffence.lua floors each conversion individually and preserves its scope.
export function applyPoe2LightRadiusToArea(db: ModDB): void {
  const area = db.sum('BASE', 'LightRadiusAppliesToAreaOfEffect');
  const ignite = db.flag('LightRadiusAppliesToIgniteMagnitude');
  if (!area && !ignite) return;
  for (const mod of getRawModsForStat(db, 'LightRadius')) {
    if (mod.type === 'INC' && typeof mod.value === 'number') {
      if (area) db.addMod({ ...mod, name: 'AreaOfEffect', value: Math.floor(mod.value * area / 100) });
      if (ignite) db.addMod({ ...mod, name: 'AilmentMagnitude', keywordFlags: mod.keywordFlags | KeywordFlag.Ignite });
    }
  }
}

function hasStatSource(
  db: ModDB,
  statName: string,
  type: ModType,
  sourceSubstr: string,
  expectedValue?: number,
): boolean {
  const needle = sourceSubstr.toLowerCase();
  return getRawModsForStat(db, statName).some((m) => {
    if (m.type !== type) return false;
    if (!m.source.toLowerCase().includes(needle)) return false;
    if (expectedValue !== undefined && typeof m.value === 'number') {
      return Math.abs(m.value - expectedValue) < 1e-6;
    }
    return true;
  });
}

function isBuildLike(
  input: Build | ReadonlyArray<EquippedItemEntry>,
): input is Build {
  return !Array.isArray(input) && typeof input === 'object' && input !== null && 'equipped' in input && 'items' in input;
}

function extractEquippedEntries(
  input: Build | ReadonlyArray<EquippedItemEntry>,
): EquippedItemEntry[] {
  if (!isBuildLike(input)) {
    return [...input];
  }
  const out: EquippedItemEntry[] = [];
  const equippedMap = input.equipped as Record<string, string | undefined>;
  for (const [slot, itemId] of Object.entries(equippedMap)) {
    if (!itemId) continue;
    const item = input.items[itemId];
    if (item) {
      out.push({ slot, item });
    }
  }
  return out;
}

function formatNumberTrimmed(val: number, decimals: number): string {
  if (decimals <= 0) return String(Math.round(val));
  const fixed = val.toFixed(decimals);
  return fixed.replace(/\.?0+$/, '');
}

/**
 * Computes a signed delta-scaled modifier line for a target multiplier `totalMult` on top of
 * an already-ingested 1.0x item line. Preserves integer vs decimal precision and `+`/`-` signs.
 *
 * When `totalMult < 1` (e.g. `reduced bonuses gained from Equipped Rings`), returns
 * `negateParsed = true` with positive magnitude deltas so `parseModLines` parses them cleanly
 * and the caller negates the resulting numeric mod values.
 */
function buildSignedDeltaLine(
  line: string,
  totalMult: number,
): { line: string; negateParsed: boolean } | null {
  if (!Number.isFinite(totalMult) || Math.abs(totalMult - 1) < 1e-9) return null;
  const isReduction = totalMult < 1;
  let anyNonZero = false;

  const out = line.replace(/([+-]?)(\d+(?:\.\d+)?)/g, (_match, sign: string, numStr: string) => {
    const raw = Number(numStr);
    const dotIdx = numStr.indexOf('.');
    const decimals = dotIdx === -1 ? 0 : numStr.length - dotIdx - 1;

    let totalVal: number;
    let delta: number;
    if (decimals === 0) {
      totalVal = truncPoB(raw * totalMult);
      delta = totalVal - raw;
    } else {
      const factor = Math.pow(10, decimals);
      totalVal = truncPoB(raw * totalMult * factor) / factor;
      delta = Math.round((totalVal - raw) * factor) / factor;
    }

    const mag = isReduction ? -delta : delta;
    if (mag !== 0) anyNonZero = true;
    return `${sign}${formatNumberTrimmed(Math.max(0, mag), decimals)}`;
  });

  if (!anyNonZero) return null;
  return { line: out, negateParsed: isReduction };
}

function negateNumericMods(mods: readonly Mod[]): Mod[] {
  return mods.map((m) =>
    typeof m.value === 'number' && (m.type === 'BASE' || m.type === 'INC' || m.type === 'MORE')
      ? { ...m, value: -m.value }
      : m,
  );
}

// ============================================================================
// 1. PoE 2 `Ingenuity` Utility Belt Ring Bonus Scaler
// ============================================================================

const INGENUITY_SKIP_LINE_RE =
  /(?:Modifier magnitudes|Reflects (?:your other|opposite) Ring|^Has \d+ (?:Extra )?Sockets?$|^Grants Skill:|^Corrupted$|^Mirrored$|^Unidentified$|^Requires Level|bonuses gained from (?:your )?(?:(?:left|right) )?Equipped (?:(?:Left|Right) )?Rings?$)/i;

export interface IngenuityRingEvaluation {
  slot: 'Ring 1' | 'Ring 2';
  itemName: string;
  bonusPct: number;
  multiplier: number;
  deltaLines: string[];
  mods: Mod[];
}

export interface IngenuityEvaluationResult {
  allRingsBonusPct: number;
  leftRingBonusPct: number;
  rightRingBonusPct: number;
  rings: IngenuityRingEvaluation[];
  mods: Mod[];
  appliedSources: string[];
}

/**
 * Evaluates PoE 2 `Ingenuity` Utility Belt (and any item granting increased/reduced bonuses
 * gained from Equipped Rings / Left Ring / Right Ring), computing PoB-authentic integer/decimal
 * truncation deltas on `Ring 1` and `Ring 2` implicits & explicits and injecting them into `db`.
 */
export function evaluateIngenuityAndRingBonuses(
  equippedOrBuild: Build | ReadonlyArray<EquippedItemEntry>,
  db: ModDB,
  opts?: ParseModOptions,
): IngenuityEvaluationResult {
  const entries = extractEquippedEntries(equippedOrBuild);

  let allRingsBonusPct = 0;
  let leftRingBonusPct = 0;
  let rightRingBonusPct = 0;
  const beltSourceNames: string[] = [];
  const beltSourceSlots = new Set<string>();

  for (const { slot, item } of entries) {
    let matchedItem = false;
    for (const line of collectCleanItemLines(item)) {
      const mBoth = line.match(
        /^(\d+)% (increased|reduced) bonuses gained from (?:your )?Equipped Rings$/i,
      );
      if (mBoth) {
        const sign = mBoth[2]!.toLowerCase() === 'reduced' ? -1 : 1;
        allRingsBonusPct += sign * Number(mBoth[1]);
        matchedItem = true;
        continue;
      }

      const mLeft = line.match(
        /^(\d+)% (increased|reduced) bonuses gained from (?:your )?(?:Equipped Left|left Equipped) Ring$/i,
      );
      if (mLeft) {
        const sign = mLeft[2]!.toLowerCase() === 'reduced' ? -1 : 1;
        leftRingBonusPct += sign * Number(mLeft[1]);
        matchedItem = true;
        continue;
      }

      const mRight = line.match(
        /^(\d+)% (increased|reduced) bonuses gained from (?:your )?(?:Equipped Right|right Equipped) Ring$/i,
      );
      if (mRight) {
        const sign = mRight[2]!.toLowerCase() === 'reduced' ? -1 : 1;
        rightRingBonusPct += sign * Number(mRight[1]);
        matchedItem = true;
      }
    }
    if (matchedItem) {
      beltSourceNames.push(item.name);
      beltSourceSlots.add(slot.toLowerCase());
    }
  }

  // Also consume non-item `Ring1Effect` / `Ring2Effect` INC modifiers parsed into `db`
  // (e.g. PoE 2 passive tree / ascendancy / jewel ring-effect bonuses) without double-counting
  // lines already scanned from equipped items like `Ingenuity` (whose ModDB source is the slot name e.g. 'Belt').
  const beltSourceLower = new Set(beltSourceNames.map((n) => n.toLowerCase()));
  const extraDbRingEffect = (statName: 'Ring1Effect' | 'Ring2Effect'): number => {
    let extra = 0;
    for (const s of db.calcStat(statName).sources) {
      if (s.type !== 'INC' || typeof s.value !== 'number') continue;
      const srcLower = s.source.toLowerCase();
      let fromScannedItem = false;
      for (const slotL of beltSourceSlots) {
        if (srcLower === slotL || srcLower.startsWith(`${slotL}:`) || srcLower.includes(`(${slotL})`)) {
          fromScannedItem = true;
          break;
        }
      }
      if (!fromScannedItem) {
        for (const bName of beltSourceLower) {
          if (bName && srcLower.includes(bName)) {
            fromScannedItem = true;
            break;
          }
        }
      }
      if (!fromScannedItem) extra += s.value;
    }
    return extra;
  };
  leftRingBonusPct += extraDbRingEffect('Ring1Effect');
  rightRingBonusPct += extraDbRingEffect('Ring2Effect');

  const ring1Entry = entries.find((e) => e.slot === 'Ring 1');
  const ring2Entry = entries.find((e) => e.slot === 'Ring 2');
  const beltLabel = beltSourceNames.length > 0 ? beltSourceNames.join(' + ') : 'Ingenuity';

  const rings: IngenuityRingEvaluation[] = [];
  const allMods: Mod[] = [];
  const appliedSources: string[] = [];

  const ringSpecs: Array<{
    slot: 'Ring 1' | 'Ring 2';
    entry: EquippedItemEntry | undefined;
    opposite: EquippedItemEntry | undefined;
    bonusPct: number;
  }> = [
    {
      slot: 'Ring 1',
      entry: ring1Entry,
      opposite: ring2Entry,
      bonusPct: allRingsBonusPct + leftRingBonusPct,
    },
    {
      slot: 'Ring 2',
      entry: ring2Entry,
      opposite: ring1Entry,
      bonusPct: allRingsBonusPct + rightRingBonusPct,
    },
  ];

  for (const spec of ringSpecs) {
    if (!spec.entry || spec.bonusPct === 0) continue;

    // Resolve Kalandra's Touch reflection if applicable
    let effectiveItem = spec.entry.item;
    if (isKalandrasTouch(effectiveItem) && spec.opposite && !isKalandrasTouch(spec.opposite.item)) {
      effectiveItem = spec.opposite.item;
    }

    const multiplier = Math.max(0, 1 + spec.bonusPct / 100);
    const signLabel = spec.bonusPct >= 0 ? `+${spec.bonusPct}%` : `${spec.bonusPct}%`;
    const src = `${beltLabel} (${signLabel} ${spec.slot}: ${spec.entry.item.name})`;
    const deltaLines: string[] = [];
    const ringMods: Mod[] = [];

    for (const raw of [...effectiveItem.implicits, ...effectiveItem.explicits]) {
      for (const part of raw.split(/\r?\n/)) {
        const line = cleanModLine(part);
        if (!line || INGENUITY_SKIP_LINE_RE.test(line)) continue;
        const built = buildSignedDeltaLine(line, multiplier);
        if (!built) continue;
        const parsed = parseModLines([built.line], src, opts);
        if (parsed.length === 0) continue;
        const finalMods = built.negateParsed ? negateNumericMods(parsed) : parsed;
        deltaLines.push(built.negateParsed ? `-(${built.line})` : built.line);
        ringMods.push(...finalMods);
      }
    }

    if (ringMods.length > 0) {
      db.addMods(ringMods);
      allMods.push(...ringMods);
      appliedSources.push(src);
    }

    rings.push({
      slot: spec.slot,
      itemName: spec.entry.item.name,
      bonusPct: spec.bonusPct,
      multiplier,
      deltaLines,
      mods: ringMods,
    });
  }

  return {
    allRingsBonusPct,
    leftRingBonusPct,
    rightRingBonusPct,
    rings,
    mods: allMods,
    appliedSources,
  };
}

// ============================================================================
// 1b. PoE 2 Equipped Focus Bonus Scaler (e.g. Disciple of Varashta `Instruments of Power`)
// ============================================================================

const FOCUS_SCALE_SKIP_LINE_RE =
  /^(?:\+\d+ to maximum Energy Shield$|\d+% (?:increased|reduced) (?:maximum )?Energy Shield$|Grants Skill:|Corrupted$|Mirrored$|Unidentified$|Requires Level)/i;

export interface FocusScalingOptions extends ParseModOptions {
  /** Explicit signed bonus percentage override (e.g. `-50` for Instruments of Power); defaults to `FocusEffect` / `EffectOfBonusesFromFocus` in `db` + allocated nodes. */
  focusEffectPct?: number;
  /** Optional allocated passive nodes to auto-detect `"N% (increased|reduced) bonuses gained from Equipped Focus"`. */
  allocatedNodes?: readonly PassiveNode[];
}

export interface FocusScalingResult {
  focusEffectPct: number;
  multiplier: number;
  slot: string | null;
  itemName: string | null;
  deltaLines: string[];
  mods: Mod[];
  appliedSources: string[];
}

/**
 * Evaluates PoE 2 Equipped Focus bonus scaling (e.g. Disciple of Varashta `Instruments of Power`:
 * `"50% reduced bonuses gained from Equipped Focus"`), computing PoB 2 `CalcSetup.lua:1625-1636` +
 * `ModStore.lua:114` (`m_modf(round(value * scale, 2))`) signed deltas on the equipped Focus's
 * non-local implicit & explicit mods and injecting them into `db` (guarded by `FocusEffectApplied`).
 */
export function evaluateEquippedFocusScaling(
  equippedOrBuild: Build | ReadonlyArray<EquippedItemEntry>,
  db: ModDB,
  opts?: FocusScalingOptions,
): FocusScalingResult {
  const entries = extractEquippedEntries(equippedOrBuild);
  let focusEffectPct =
    opts?.focusEffectPct ?? db.sum('INC', ['FocusEffect', 'EffectOfBonusesFromFocus']);

  if (opts?.focusEffectPct === undefined && focusEffectPct === 0 && opts?.allocatedNodes) {
    for (const node of opts.allocatedNodes) {
      for (const raw of node?.stats ?? []) {
        for (const part of raw.split(/\r?\n/)) {
          const line = cleanModLine(part);
          const m = line.match(/^(\d+)% (increased|reduced) bonuses gained from Equipped Focus$/i);
          if (m) {
            const sign = m[2]!.toLowerCase() === 'reduced' ? -1 : 1;
            focusEffectPct += sign * Number(m[1]);
          }
        }
      }
    }
  }

  const multiplier = Math.max(0, 1 + focusEffectPct / 100);
  const scale = multiplier - 1;
  const focusEntry = entries.find(
    ({ slot, item }) =>
      isOffHandWeaponSlot(slot) && /\bfocus\b/i.test(item.baseName),
  );

  if (!focusEntry || Math.abs(scale) < 1e-9 || db.flag('FocusEffectApplied')) {
    return {
      focusEffectPct,
      multiplier,
      slot: focusEntry?.slot ?? null,
      itemName: focusEntry?.item.name ?? null,
      deltaLines: [],
      mods: [],
      appliedSources: [],
    };
  }

  const isReduction = scale < 0;
  const signLabel = focusEffectPct >= 0 ? `+${focusEffectPct}%` : `${focusEffectPct}%`;
  const src = `Focus Effect (${signLabel} ${focusEntry.slot}: ${focusEntry.item.name})`;
  const deltaLines: string[] = [];
  const mods: Mod[] = [];
  const parseOpts: ParseModOptions = { ...opts };

  for (const raw of [...focusEntry.item.implicits, ...focusEntry.item.explicits]) {
    for (const part of raw.split(/\r?\n/)) {
      const line = cleanModLine(part);
      if (!line || FOCUS_SCALE_SKIP_LINE_RE.test(line)) continue;
      let anyNonZero = false;
      const deltaLine = line.replace(
        /([+-]?)(\d+(?:\.\d+)?)/g,
        (_match, sign: string, numStr: string) => {
          const rawNum = Number(numStr);
          const dotIdx = numStr.indexOf('.');
          const decimals = dotIdx === -1 ? 0 : numStr.length - dotIdx - 1;
          let delta: number;
          if (decimals === 0) {
            delta = Math.trunc(Math.round(rawNum * scale * 100) / 100);
          } else {
            const factor = Math.pow(10, decimals);
            delta = Math.trunc(Math.round(rawNum * scale * factor * 100) / 100) / factor;
          }
          const mag = isReduction ? -delta : delta;
          if (mag !== 0) anyNonZero = true;
          return `${sign}${formatNumberTrimmed(Math.max(0, mag), decimals)}`;
        },
      );
      if (!anyNonZero) continue;
      const parsed = parseModLines([deltaLine], src, parseOpts);
      if (parsed.length === 0) continue;
      const finalMods = isReduction ? negateNumericMods(parsed) : parsed;
      deltaLines.push(isReduction ? `-(${deltaLine})` : deltaLine);
      mods.push(...finalMods);
    }
  }

  const appliedSources: string[] = [];
  if (mods.length > 0) {
    db.addMods(mods);
    db.addMod(mkMod('FocusEffectApplied', 'FLAG', true, src));
    appliedSources.push(src);
  }

  return {
    focusEffectPct,
    multiplier,
    slot: focusEntry.slot,
    itemName: focusEntry.item.name,
    deltaLines,
    mods,
    appliedSources,
  };
}

// ============================================================================
// 2. PoE 2 `Morior Invictus` & Socket-Count Item Modifiers
// ============================================================================

export interface ItemSocketCounts {
  totalSockets: number;
  filledSockets: number;
  emptySockets: number;
}

const PER_SOCKET_FILLED_RE =
  /^([+-]?\d+(?:\.\d+)?)(%?)\s+(.+?)\s+per Socket filled$/i;
const PER_SOCKETED_RUNE_RE =
  /^([+-]?\d+(?:\.\d+)?)(%?)\s+(.+?)\s+per Socketed (?:Rune or Soul Core|Soul Core or Rune|Rune,\s*Soul Core or Idol|Augment|Item)$/i;
const PER_EMPTY_SOCKET_RE =
  /^([+-]?\d+(?:\.\d+)?)(%?)\s+(.+?)\s+per Empty Socket$/i;

function extractSocketTokenCount(item: ItemWithSocketCounts): number {
  if (typeof item.totalSocketCount === 'number' && Number.isFinite(item.totalSocketCount)) {
    return Math.max(0, Math.floor(item.totalSocketCount));
  }
  if (item.sockets) {
    const tokens = item.sockets.match(/[RGBWSAD]/gi);
    if (tokens && tokens.length > 0) return tokens.length;
  }
  if (item.rawText) {
    const m = item.rawText.match(/^\s*Sockets\s*:\s*(.+)$/im);
    if (m) {
      const tokens = m[1]!.match(/[RGBWSAD]/gi);
      if (tokens && tokens.length > 0) return tokens.length;
    }
  }
  return 0;
}

/**
 * Counts total, filled, and empty sockets on an equipped item from:
 * 1. Explicit `filledSocketCount` property (if present),
 * 2. `Rune:` lines in `item.rawText`,
 * 3. `{rune}` lines in `item.implicits`,
 * 4. Fallback to socket tokens in `item.sockets` / `Sockets: S S S S S` when the item has
 *    `{rune}` or `per Socket filled` / `per Socketed Rune or Soul Core` lines.
 */
export function countItemSockets(item: ItemWithSocketCounts): ItemSocketCounts {
  const socketTokens = extractSocketTokenCount(item);

  // 1. Explicit filledSocketCount property
  if (typeof item.filledSocketCount === 'number' && Number.isFinite(item.filledSocketCount)) {
    const filled = Math.max(0, Math.floor(item.filledSocketCount));
    const total = Math.max(socketTokens, filled);
    return {
      totalSockets: total,
      filledSockets: filled,
      emptySockets: Math.max(0, total - filled),
    };
  }

  // 2. Count non-empty `Rune:` lines in rawText (ignoring placeholder `Rune: None`)
  if (item.rawText) {
    const runeRe = /^\s*Rune\s*[:：]\s*(.+?)\s*$/gim;
    let filled = 0;
    let anyRuneHeader = false;
    let rm: RegExpExecArray | null;
    while ((rm = runeRe.exec(item.rawText)) !== null) {
      anyRuneHeader = true;
      const val = rm[1]!.trim();
      if (val && !/^none$/i.test(val)) {
        filled++;
      }
    }
    if (anyRuneHeader) {
      const total = Math.max(socketTokens, filled);
      return {
        totalSockets: total,
        filledSockets: filled,
        emptySockets: Math.max(0, total - filled),
      };
    }
  }

  // 3. Count `{rune}` lines in implicits
  const runeImplicitCount = item.implicits.filter((l) => /\{rune\}/i.test(l)).length;
  if (runeImplicitCount > 0) {
    const total = Math.max(socketTokens, runeImplicitCount);
    return {
      totalSockets: total,
      filledSockets: runeImplicitCount,
      emptySockets: Math.max(0, total - runeImplicitCount),
    };
  }

  // 4. Fallback to socket tokens when item has `per Socket filled` / `per Socketed Rune or Soul Core`
  const allClean = collectCleanItemLines(item);
  const hasFilledMod = allClean.some(
    (l) => PER_SOCKET_FILLED_RE.test(l) || PER_SOCKETED_RUNE_RE.test(l),
  );
  if (hasFilledMod && socketTokens > 0) {
    return {
      totalSockets: socketTokens,
      filledSockets: socketTokens,
      emptySockets: 0,
    };
  }

  return {
    totalSockets: socketTokens,
    filledSockets: 0,
    emptySockets: socketTokens,
  };
}

function parseDirectPerSocketFallback(
  scaledVal: number,
  pctSign: string,
  body: string,
  source: string,
): Mod[] {
  const lower = body.trim().toLowerCase();
  if (lower === 'to spirit') {
    return [mkMod('Spirit', 'BASE', scaledVal, source)];
  }
  if (
    lower === 'increased global defences' ||
    lower === 'increased global armour, evasion and energy shield'
  ) {
    return [
      mkMod('Armour', 'INC', scaledVal, source),
      mkMod('Evasion', 'INC', scaledVal, source),
      mkMod('EnergyShield', 'INC', scaledVal, source),
      mkMod('Ward', 'INC', scaledVal, source),
    ];
  }
  if (lower === 'increased attributes' || lower === 'increased all attributes') {
    return [
      mkMod('Str', 'INC', scaledVal, source),
      mkMod('Dex', 'INC', scaledVal, source),
      mkMod('Int', 'INC', scaledVal, source),
    ];
  }
  if (lower === 'to all attributes') {
    return [
      mkMod('Str', 'BASE', scaledVal, source),
      mkMod('Dex', 'BASE', scaledVal, source),
      mkMod('Int', 'BASE', scaledVal, source),
    ];
  }
  if (lower === 'increased rarity of items found') {
    return [mkMod('ItemRarity', 'INC', scaledVal, source)];
  }
  if (lower === 'to all elemental resistances' && pctSign === '%') {
    return [
      mkMod('FireResist', 'BASE', scaledVal, source),
      mkMod('ColdResist', 'BASE', scaledVal, source),
      mkMod('LightningResist', 'BASE', scaledVal, source),
    ];
  }
  const mRes = lower.match(/^to (fire|cold|lightning|chaos) resistance$/);
  if (mRes && pctSign === '%') {
    const el = mRes[1]!.charAt(0).toUpperCase() + mRes[1]!.slice(1);
    return [mkMod(`${el}Resist`, 'BASE', scaledVal, source)];
  }
  const mMaxPool = lower.match(/^to maximum (life|mana|energy shield)$/);
  if (mMaxPool) {
    const stat =
      mMaxPool[1] === 'energy shield'
        ? 'EnergyShield'
        : mMaxPool[1]!.charAt(0).toUpperCase() + mMaxPool[1]!.slice(1);
    return [mkMod(stat, 'BASE', scaledVal, source)];
  }
  return [];
}

export interface EvaluatedPerSocketItemEntry {
  slot: string;
  itemName: string;
  counts: ItemSocketCounts;
  scaledLines: string[];
  mods: Mod[];
}

export interface PerSocketEvaluationResult {
  entries: EvaluatedPerSocketItemEntry[];
  mods: Mod[];
  appliedSources: string[];
}

/**
 * Evaluates PoE 2 `Morior Invictus` and all `per Socket filled` / `per Socketed Rune or Soul Core`
 * / `per Empty Socket` item modifiers across equipped items, injecting scaled canonical mods into `db`
 * while guarding against double-counting lines already parsed into `db`.
 */
export function evaluatePerSocketItemModifiers(
  equippedOrBuild: Build | ReadonlyArray<EquippedItemEntry>,
  db: ModDB,
  opts?: ParseModOptions & { skipDuplicateCheck?: boolean },
): PerSocketEvaluationResult {
  const entries = extractEquippedEntries(equippedOrBuild);
  const results: EvaluatedPerSocketItemEntry[] = [];
  const allMods: Mod[] = [];
  const appliedSources: string[] = [];

  for (const { slot, item } of entries) {
    const counts = countItemSockets(item as ItemWithSocketCounts);
    const cleanLines = collectCleanItemLines(item);
    const scaledLines: string[] = [];
    const itemMods: Mod[] = [];
    const src = `Per-Socket (${slot}): ${item.name}`;

    for (const line of cleanLines) {
      let match: RegExpMatchArray | null = null;
      let count = 0;

      if ((match = line.match(PER_SOCKET_FILLED_RE))) {
        count = counts.filledSockets;
      } else if ((match = line.match(PER_SOCKETED_RUNE_RE))) {
        count = counts.filledSockets;
      } else if ((match = line.match(PER_EMPTY_SOCKET_RE))) {
        count = counts.emptySockets;
      } else {
        continue;
      }

      if (count <= 0) continue;

      const rawStr = match[1]!;
      const rawVal = Number(rawStr);
      const hasPlus = rawStr.startsWith('+');
      const pctSign = match[2] ?? '';
      const body = match[3]!.trim();

      const dotIdx = rawStr.indexOf('.');
      const decimals = dotIdx === -1 ? 0 : rawStr.length - dotIdx - 1;
      const factor = Math.pow(10, decimals);
      const scaledVal =
        decimals === 0 ? rawVal * count : Math.round(rawVal * count * factor) / factor;

      const prefix = hasPlus && scaledVal >= 0 ? '+' : '';
      const canonicalLine = `${prefix}${formatNumberTrimmed(scaledVal, decimals)}${pctSign} ${body}`;

      let parsed = parseModLines([canonicalLine], src, opts);
      if (parsed.length === 0) {
        parsed = parseDirectPerSocketFallback(scaledVal, pctSign, body, src);
      }
      if (parsed.length === 0) continue;

      // Guard against double-counting if engine/parseModLines already injected this exact scaled mod from this item
      const filtered = opts?.skipDuplicateCheck
        ? parsed
        : parsed.filter((m) => {
            if (typeof m.value !== 'number') return true;
            return !hasStatSource(db, m.name, m.type, item.name, m.value);
          });

      if (filtered.length > 0) {
        scaledLines.push(canonicalLine);
        itemMods.push(...filtered);
      }
    }

    if (itemMods.length > 0) {
      db.addMods(itemMods);
      allMods.push(...itemMods);
      appliedSources.push(src);
      results.push({
        slot,
        itemName: item.name,
        counts,
        scaledLines,
        mods: itemMods,
      });
    }
  }

  return {
    entries: results,
    mods: allMods,
    appliedSources,
  };
}

// ============================================================================
// 3. PoE 2 Heart of the Well (Diamond) Line Evaluator
// ============================================================================

export function applyPoe2HeartOfTheWellLine(
  db: ModDB,
  item: Item,
  line: string,
  src: string,
  isHeartOfTheWell: boolean,
  appliedSources: string[],
): { matched: boolean; heartOfTheWellActive: boolean } {
  const mRandElem = line.match(
    /^Gain (\d+(?:\.\d+)?)% of Damage as Extra (?:Elemental )?Damage of a random Element$/i,
  );
  if (mRandElem) {
    const perElem = Number(mRandElem[1]) / 3;
    if (!hasStatSource(db, 'DamageGainAsFire', 'BASE', `${item.name} [Random`)) {
      const randSrc = `${src} [Random Element Expected]`;
      db.addMod(mkMod('DamageGainAsFire', 'BASE', perElem, randSrc));
      db.addMod(mkMod('DamageGainAsCold', 'BASE', perElem, randSrc));
      db.addMod(mkMod('DamageGainAsLightning', 'BASE', perElem, randSrc));
      appliedSources.push(randSrc);
    }
    return { matched: true, heartOfTheWellActive: true };
  }

  if (isHeartOfTheWell) {
    const mGain = line.match(
      /^Gain (\d+(?:\.\d+)?)% of Damage as Extra (Fire|Cold|Lightning|Chaos) Damage$/i,
    );
    if (mGain) {
      const val = Number(mGain[1]);
      const stat = `DamageGainAs${mGain[2]!.charAt(0).toUpperCase()}${mGain[2]!.slice(1).toLowerCase()}`;
      if (!hasStatSource(db, stat, 'BASE', item.name, val)) {
        db.addMod(mkMod(stat, 'BASE', val, src));
        appliedSources.push(src);
      }
      return { matched: true, heartOfTheWellActive: true };
    }
    const mPen = line.match(
      /^(?:Damage )?Penetrates? (\d+)% (?:of Enemy )?(Fire|Cold|Lightning|Elemental) Resistances?$/i,
    );
    if (mPen) {
      const val = Number(mPen[1]);
      const el = mPen[2]!.charAt(0).toUpperCase() + mPen[2]!.slice(1).toLowerCase();
      if (el === 'Elemental') {
        for (const target of ['FirePenetration', 'ColdPenetration', 'LightningPenetration']) {
          if (!hasStatSource(db, target, 'BASE', item.name, val)) {
            db.addMod(mkMod(target, 'BASE', val, src));
          }
        }
      } else {
        const target = `${el}Penetration`;
        if (!hasStatSource(db, target, 'BASE', item.name, val)) {
          db.addMod(mkMod(target, 'BASE', val, src));
        }
      }
      appliedSources.push(src);
      return { matched: true, heartOfTheWellActive: true };
    }
    return { matched: false, heartOfTheWellActive: true };
  }

  return { matched: false, heartOfTheWellActive: false };
}

// ============================================================================
// 4. PoE 2 Eldritch Battery Conversion
// ============================================================================

export function applyPoe2EldritchBatteryConversion(
  db: ModDB,
  allLines: readonly string[],
  hasNode: (name: string) => boolean,
  hasLine: (re: RegExp) => boolean,
  appliedRules: string[],
): { poe2EldritchBattery: boolean; convertedEsToManaBase: number } {
  if (
    !(
      hasNode('eldritch battery') ||
      hasLine(/^Converts all Energy Shield to Mana$/i) ||
      hasLine(/^Convert \d+% of maximum Energy Shield to maximum Mana$/i) ||
      db.flag('Poe2EldritchBattery')
    )
  ) {
    return { poe2EldritchBattery: false, convertedEsToManaBase: 0 };
  }

  let convertedEsToManaBase = 0;
  const src = 'Keystone: Eldritch Battery (PoE 2)';
  if (!db.flag('Poe2EldritchBatteryApplied')) {
    let convPct = 100;
    for (const line of allLines) {
      const m = line.match(/^Convert (\d+)% of maximum Energy Shield to maximum Mana$/i);
      if (m) {
        convPct = Number(m[1]);
        break;
      }
    }
    const baseEs = Math.max(0, db.calcStat('EnergyShield').base);
    convertedEsToManaBase = Math.round((baseEs * convPct) / 100);
    if (convertedEsToManaBase > 0) {
      db.addMod(mkMod('Mana', 'BASE', convertedEsToManaBase, src));
      db.addMod(mkMod('EnergyShield', 'BASE', -convertedEsToManaBase, src));
    }
    db.addMod(mkMod('Poe2EldritchBattery', 'FLAG', true, src));
    db.addMod(mkMod('Poe2EldritchBatteryApplied', 'FLAG', true, src));
  }
  appliedRules.push('PoE2:EldritchBattery');
  return { poe2EldritchBattery: true, convertedEsToManaBase };
}

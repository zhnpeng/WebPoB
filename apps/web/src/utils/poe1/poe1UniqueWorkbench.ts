import { stripItemModTags, type EquipmentSlotId, type Item, type ItemModLine, type Locale } from '@webpob/core';
import { formatItemToPobText } from '@webpob/codec';
import {
  inferUniqueRolls,
  numericField,
  resolveUniqueVariant,
  sameStatShape,
  uniqueModShape,
  uniqueVariantOptions,
  type CraftedCoreItem,
} from '@webpob/craft';
import {
  getBaseItemStats,
  findUniqueTemplate,
  hasOfficialCraftModsLoaded,
  matchItemModLineToCraftFamily,
  queryCraftModFamilies,
  type CompactUniqueEntry,
  type CompactUniqueVariant,
  type CraftModFamily,
} from '@webpob/data';
import {
  appendPoe1InfluenceHeaders,
  clampRollPct,
  countSockets,
  extractPoe1Influences,
  extractPoe1SpecialFlags,
  getCatalystScaleForTags,
  inferPoe1ImplicitCatalystTags,
  interpolateAffixTemplate,
  isCatalystSlot,
  isPoe1QualityEditableSlot,
  localizeWorkbenchPreview,
  templateHasRollRange,
  type ActiveCorruptedImplicit,
  type Poe1InfluenceId,
  type WorkbenchSlotId,
} from '../rareWorkbench';

export interface Poe1UniqueRollRow {
  implicit: boolean;
  template: string;
  text: string;
  /** Roll percentage 0..100 when template has a numeric range; undefined for fixed lines. */
  roll?: number;
  tags: string[];
  anoint: boolean;
  corruptedImplicit: boolean;
  familyId?: string;
  tierId?: string;
  group?: string;
}

export interface Poe1UniqueVariantOptionState {
  entry: CompactUniqueEntry;
  variants: CompactUniqueVariant[];
  currentVariantId?: string;
  devotion?: {
    variants: CompactUniqueVariant[];
    selected: (CompactUniqueVariant | undefined)[];
  };
}

const TIMELESS_SEED_RE = /^(?:Commanded leadership over|Denoted service of|Bathed in the blood of|Carved to glorify|Commissioned|Remembrancing) (\d+)\b/i;
const DEVOTION_RE = /\bper \d+ Devotion\b/i;

function devotionSelections(lines: string[], variants: CompactUniqueVariant[]) {
  return lines.filter(line => DEVOTION_RE.test(line))
    .map(line => variants.find(v => v.e.some(template => sameStatShape(template, line))));
}

const ANOINT_LINE_RE = /^(?:\{[^}]+\})*Allocates\s+(?!\d+\s+.*jewel\s+sockets?)(.+)$/i;

function plainLine(line: string): string {
  return stripItemModTags(line).trim();
}

function isAnointLine(line: string): boolean {
  return ANOINT_LINE_RE.test(line.trim());
}

function findTemplateIndex(sources: readonly string[] | undefined, line: string): number {
  if (!sources?.length) return -1;
  const exact = sources.findIndex((src) => uniqueModShape(src) === uniqueModShape(line));
  if (exact >= 0) return exact;
  return sources.findIndex((src) => sameStatShape(src, line));
}

function findExactRollPct(template: string, actualClean: string, scale: number): number | undefined {
  if (interpolateAffixTemplate(template, 50, scale) === actualClean) return 50;
  let closest: number | undefined;
  for (let roll = 0; roll <= 100; roll++) {
    if (interpolateAffixTemplate(template, roll, scale) === actualClean) {
      if (closest === undefined || Math.abs(roll - 50) < Math.abs(closest - 50)) {
        closest = roll;
      }
    }
  }
  return closest;
}

function inferRollPct(template: string, actualClean: string, scale: number): number {
  if (scale > 1) {
    const exactScaled = findExactRollPct(template, actualClean, scale);
    if (exactScaled !== undefined) return exactScaled;
  }
  const exactUnscaled = findExactRollPct(template, actualClean, 1);
  if (exactUnscaled !== undefined) return exactUnscaled;
  const ratios = inferUniqueRolls(template, actualClean);
  if (ratios?.length && Number.isFinite(ratios[0])) {
    return clampRollPct(ratios[0]! * 100);
  }
  return 50;
}

/** Finds the official PoE 1 catalog entry matching an equipped or stashed Unique item. */
export function findPoe1UniqueEntry(item: Item): CompactUniqueEntry | undefined {
  return findUniqueTemplate('poe1', item.name, item.baseName) ?? findUniqueTemplate('poe1', item.name);
}

/** Returns selectable variants for a PoE 1 Unique when `poe1-uniques.json` exposes multiple variants. */
export function getPoe1UniqueVariantState(item: Item, entry = findPoe1UniqueEntry(item)): Poe1UniqueVariantOptionState | null {
  if (item.rarity !== 'UNIQUE' || !entry) return null;
  const options = uniqueVariantOptions(entry, item, true);
  if (!options) return null;
  if (entry.b === 'Timeless Jewel') {
    // Militant Faith has independent seed and Devotion choices in one flat catalog.
    // Match the seed line itself since any Devotion line can also imply a variant.
    const seedLine = item.explicits.map(plainLine).find(line => TIMELESS_SEED_RE.test(line));
    const conqueror = options.variants.find(v => seedLine && v.e.some(line => sameStatShape(line, seedLine)));
    const variants = options.variants.filter(v => v.e.some(line => DEVOTION_RE.test(line)));
    return {
      ...options,
      currentVariantId: conqueror?.id,
      ...(variants.length ? { devotion: { variants, selected: devotionSelections(item.explicits, variants) } } : {}),
    };
  }
  // Some historical templates differ only by roll range. Retain the workbench's
  // version selection separately from PoB's numbered variant attribute.
  const version = item.rawText?.match(/^Selected Version:\s*(\d+)$/im)?.[1];
  const legacy = version && entry.legacyVersions?.find(v => v.id === `version-${version}`);
  return legacy ? { ...options, currentVariantId: legacy.id } : options;
}

function getNativeBaseImplicits(item: Item, selection?: CompactUniqueEntry | CompactUniqueVariant): string[] {
  const fromSelection = selection?.ir ?? selection?.i;
  if (fromSelection && fromSelection.length > 0) return [...fromSelection];
  const entry = findPoe1UniqueEntry(item);
  const fromEntry = entry?.ir ?? entry?.i;
  if (fromEntry && fromEntry.length > 0) return [...fromEntry];
  const baseImplicit = getBaseItemStats(item.baseName, 0, 'poe1')?.implicit;
  if (!baseImplicit) return [];
  return baseImplicit
    .replace(/\\n/g, '\n')
    .split(/\r?\n/)
    .map((line) => plainLine(line))
    .filter(Boolean);
}

function resolveRowTags(
  template: string,
  catalogLine: string | undefined,
  cleanLine: string,
  selection: CompactUniqueEntry | CompactUniqueVariant | undefined,
  entry: CompactUniqueEntry | undefined,
  modLineTags: readonly string[] | undefined,
  implicit: boolean,
): string[] {
  const rawTagStr =
    selection?.modTags?.[template] ??
    (catalogLine ? selection?.modTags?.[catalogLine] : undefined) ??
    selection?.modTags?.[cleanLine] ??
    entry?.modTags?.[template] ??
    (catalogLine ? entry?.modTags?.[catalogLine] : undefined) ??
    entry?.modTags?.[cleanLine];
  if (rawTagStr) {
    return rawTagStr
      .split(',')
      .map((tag) => tag.trim())
      .filter(Boolean);
  }
  if (modLineTags?.length) return [...modLineTags];
  return implicit ? inferPoe1ImplicitCatalystTags(template) : inferPoe1ImplicitCatalystTags(cleanLine);
}

/** Extracts editable Divine roll rows, corrupted implicits, and anoints for a PoE 1 Unique. */
export function extractPoe1UniqueRolls(
  item: Item,
  slot?: WorkbenchSlotId,
): {
  rows: Poe1UniqueRollRow[];
  corruptedImplicits: ActiveCorruptedImplicit[];
  variantState: Poe1UniqueVariantOptionState | null;
  selection?: CompactUniqueEntry;
} {
  const effectiveSlot: WorkbenchSlotId = slot ?? (item.slotType === 'Any' ? 'Jewel' : item.slotType);
  const baseEntry = getBaseItemStats(item.baseName, 0, 'poe1');
  const entry = findPoe1UniqueEntry(item);
  const variantState = entry ? getPoe1UniqueVariantState(item, entry) : null;
  const selection = entry && resolveUniqueVariant(entry, variantState?.currentVariantId);
  const activeCatalyst = isCatalystSlot(effectiveSlot, 'poe1') ? (item.catalyst ?? '') : '';
  const activeCatQual = activeCatalyst ? Math.max(0, Math.min(20, Math.round(item.catalystQuality ?? 0))) : 0;

  const rawRangeTemplates = (item.rawText ?? '')
    .split(/\r?\n/)
    .map((line) => plainLine(line))
    .filter((line) => templateHasRollRange(line));

  const metaQueue = [...(item.modLines ?? [])];
  const popMeta = (clean: string, implicit: boolean): ItemModLine | undefined => {
    const idx = metaQueue.findIndex(
      (ml) => plainLine(ml.line) === clean && (ml.bucket === 'explicit' || ml.bucket === 'classRequirement') !== implicit,
    );
    return idx >= 0 ? metaQueue.splice(idx, 1)[0] : undefined;
  };

  const rows: Poe1UniqueRollRow[] = [];
  const corruptedImplicits: ActiveCorruptedImplicit[] = [];
  const officialLoaded = hasOfficialCraftModsLoaded('poe1');

  for (let idx = 0; idx < item.implicits.length; idx++) {
    const rawLine = item.implicits[idx]!;
    const clean = plainLine(rawLine);
    const meta = popMeta(clean, true);
    if (isAnointLine(rawLine)) {
      rows.push({
        implicit: true,
        template: clean,
        text: clean,
        tags: [],
        anoint: true,
        corruptedImplicit: false,
      });
      continue;
    }

    if (item.corrupted && corruptedImplicits.length < 2 && officialLoaded) {
      let matchedText = clean;
      let consumedPair = false;
      let matched: ReturnType<typeof matchItemModLineToCraftFamily> | undefined;
      if (idx + 1 < item.implicits.length && !isAnointLine(item.implicits[idx + 1]!)) {
        const nextClean = plainLine(item.implicits[idx + 1]!);
        const pairText = `${clean}\n${nextClean}`;
        const pairMatch = matchItemModLineToCraftFamily(pairText, {
          game: 'poe1',
          slot: effectiveSlot as EquipmentSlotId,
          baseEntry,
          kind: 'corrupted',
        });
        if (pairMatch && pairMatch.family.pool === 'corrupted' && pairMatch.tier.template.includes('\n')) {
          matched = pairMatch;
          matchedText = pairText;
          consumedPair = true;
        }
      }
      if (!matched) {
        matched = matchItemModLineToCraftFamily(clean, {
          game: 'poe1',
          slot: effectiveSlot as EquipmentSlotId,
          baseEntry,
          kind: 'corrupted',
        });
      }
      if (matched && matched.family.pool === 'corrupted') {
        if (consumedPair) {
          popMeta(plainLine(item.implicits[idx + 1]!), true);
          idx++;
        }
        const impScale = getCatalystScaleForTags(matched.family.modTags, activeCatalyst, activeCatQual);
        let resolvedTier = matched.tier;
        let roll: number;
        if (impScale > 1 && matched.family.tiers.length > 1) {
          // Prefer the tier whose catalyst-scaled range actually contains the active roll
          // so max-rolled T2+ implicits under a Catalyst never snap upward to T1.
          const scaledHit = matched.family.tiers
            .map((tier) => ({
              tier,
              exact: templateHasRollRange(tier.template)
                ? findExactRollPct(tier.template, matchedText, impScale)
                : interpolateAffixTemplate(tier.template, 50, impScale) === matchedText
                  ? 50
                  : undefined,
            }))
            .find((entry) => entry.exact !== undefined);
          if (scaledHit && scaledHit.exact !== undefined) {
            resolvedTier = scaledHit.tier;
            roll = scaledHit.exact;
          } else {
            roll = templateHasRollRange(resolvedTier.template)
              ? inferRollPct(resolvedTier.template, matchedText, impScale)
              : clampRollPct(matched.roll);
          }
        } else {
          roll = templateHasRollRange(resolvedTier.template)
            ? inferRollPct(resolvedTier.template, matchedText, impScale)
            : clampRollPct(matched.roll);
        }
        corruptedImplicits.push({
          familyId: matched.family.id,
          tierId: resolvedTier.id,
          group: matched.family.group,
          template: resolvedTier.template,
          tags: matched.family.modTags,
          roll,
          ilvl: resolvedTier.ilvl,
        });
        rows.push({
          implicit: true,
          template: resolvedTier.template,
          text: matchedText,
          ...(templateHasRollRange(resolvedTier.template) ? { roll } : {}),
          tags: [...matched.family.modTags],
          anoint: false,
          corruptedImplicit: true,
          familyId: matched.family.id,
          tierId: resolvedTier.id,
          group: matched.family.group,
        });
        continue;
      }
    }

    const catalogList = selection?.i ?? entry?.i ?? [];
    const rangedList = selection ? selection.ir : entry?.ir;
    const baseImpList = baseEntry?.implicit
      ? baseEntry.implicit.replace(/\\n/g, '\n').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
      : [];
    const ci =
      catalogList[idx] && uniqueModShape(catalogList[idx]!) === uniqueModShape(clean)
        ? idx
        : findTemplateIndex(catalogList, clean);
    const catalogLine = ci >= 0 ? catalogList[ci] : undefined;
    const rawIdx = findTemplateIndex(rawRangeTemplates, clean);
    const alignedRanged =
      ci >= 0 && rangedList?.[ci] && sameStatShape(rangedList[ci]!, clean)
        ? rangedList[ci]
        : undefined;
    const rangedTemplate =
      alignedRanged ??
      rangedList?.[findTemplateIndex(rangedList, clean)] ??
      baseImpList[findTemplateIndex(baseImpList, clean)] ??
      (rawIdx >= 0 ? rawRangeTemplates.splice(rawIdx, 1)[0] : undefined);
    const template =
      rangedTemplate && templateHasRollRange(rangedTemplate)
        ? plainLine(rangedTemplate)
        : catalogLine
          ? plainLine(catalogLine)
          : clean;
    const tags = resolveRowTags(template, catalogLine, clean, selection, entry, meta?.modTags, true);
    const impScale = getCatalystScaleForTags(tags, activeCatalyst, activeCatQual);
    const hasRange = templateHasRollRange(template);
    const roll = hasRange ? inferRollPct(template, clean, impScale) : undefined;
    // Recover unscaled base text for non-catalog fixed implicits (e.g. Synthesised implicits on Circle of Guilt)
    // using the exact inverse of Math.trunc(val * scale) so repeated saves never double-scale.
    let resolvedTemplate = template;
    if (!hasRange && !catalogLine && impScale > 1) {
      const candidate = clean.replace(/([+-]?)(\d+(?:\.\d+)?)/g, (_m, sign: string, numStr: string) => {
        const decimals = numStr.includes('.') ? numStr.length - numStr.indexOf('.') - 1 : 0;
        const factor = Math.pow(10, decimals);
        const rawVal = Math.ceil((Number(numStr) / impScale) * factor - 1e-9) / factor;
        const formatted = decimals > 0 ? rawVal.toFixed(decimals).replace(/\.?0+$/, '') : String(rawVal);
        return `${sign}${formatted}`;
      });
      if (interpolateAffixTemplate(candidate, 50, impScale) === clean) {
        resolvedTemplate = candidate;
      }
    }
    rows.push({
      implicit: true,
      template: resolvedTemplate,
      text: clean,
      ...(roll !== undefined ? { roll } : {}),
      tags,
      anoint: false,
      corruptedImplicit: false,
    });
  }

  for (const [idx, rawLine] of item.explicits.entries()) {
    const clean = plainLine(rawLine);
    const meta = popMeta(clean, false);
    const catalogList = selection?.e ?? entry?.e ?? [];
    const rangedList = selection ? selection.er : entry?.er;
    const ci =
      catalogList[idx] && uniqueModShape(catalogList[idx]!) === uniqueModShape(clean)
        ? idx
        : findTemplateIndex(catalogList, clean);
    const catalogLine = ci >= 0 ? catalogList[ci] : undefined;
    const rawIdx = findTemplateIndex(rawRangeTemplates, clean);
    const alignedRanged =
      ci >= 0 && rangedList?.[ci] && sameStatShape(rangedList[ci]!, clean)
        ? rangedList[ci]
        : undefined;
    const rangedTemplate =
      alignedRanged ??
      rangedList?.[findTemplateIndex(rangedList, clean)] ??
      (rawIdx >= 0 ? rawRangeTemplates.splice(rawIdx, 1)[0] : undefined);
    const isTimelessSeed = TIMELESS_SEED_RE.test(clean);
    const template = isTimelessSeed
      ? clean
      : rangedTemplate && templateHasRollRange(rangedTemplate)
        ? plainLine(rangedTemplate)
        : catalogLine
          ? plainLine(catalogLine)
          : clean;
    const tags = resolveRowTags(template, catalogLine, clean, selection, entry, meta?.modTags, false);
    const expScale = getCatalystScaleForTags(tags, activeCatalyst, activeCatQual);
    const hasRange = !isTimelessSeed && templateHasRollRange(template);
    const roll = hasRange ? inferRollPct(template, clean, expScale) : undefined;
    let resolvedTemplate = template;
    if (!hasRange && !catalogLine && expScale > 1) {
      const candidate = clean.replace(/([+-]?)(\d+(?:\.\d+)?)/g, (_m, sign: string, numStr: string) => {
        const decimals = numStr.includes('.') ? numStr.length - numStr.indexOf('.') - 1 : 0;
        const factor = Math.pow(10, decimals);
        const rawVal = Math.ceil((Number(numStr) / expScale) * factor - 1e-9) / factor;
        const formatted = decimals > 0 ? rawVal.toFixed(decimals).replace(/\.?0+$/, '') : String(rawVal);
        return `${sign}${formatted}`;
      });
      if (interpolateAffixTemplate(candidate, 50, expScale) === clean) {
        resolvedTemplate = candidate;
      }
    }
    rows.push({
      implicit: false,
      template: resolvedTemplate,
      text: clean,
      ...(roll !== undefined ? { roll } : {}),
      tags,
      anoint: false,
      corruptedImplicit: false,
    });
  }

  return { rows, corruptedImplicits, variantState, selection };
}

/** Queries available PoE 1 corrupted implicit families for a Unique item's slot and base. */
export function getPoe1UniqueCorruptedChoices(
  item: Item,
  slot: WorkbenchSlotId,
  query = '',
  locale: Locale = 'en',
): CraftModFamily[] {
  if (!hasOfficialCraftModsLoaded('poe1')) return [];
  const baseEntry = getBaseItemStats(item.baseName, 0, 'poe1');
  const families = queryCraftModFamilies({
    game: 'poe1',
    slot: slot as EquipmentSlotId,
    baseEntry,
    kind: 'corrupted',
    pool: 'corrupted',
  });
  const q = query.trim().toLocaleLowerCase();
  if (!q) return families;
  return families.filter((family) => {
    const tier = family.tiers[0];
    if (!tier) return false;
    const localized = localizeWorkbenchPreview(tier.template, locale, 'poe1', tier.id);
    return `${tier.template} ${localized} ${family.group}`.toLocaleLowerCase().includes(q);
  });
}

export interface SavePoe1UniquePatch {
  slot?: WorkbenchSlotId;
  rows?: readonly Poe1UniqueRollRow[];
  quality?: number;
  catalyst?: string;
  catalystQuality?: number;
  corrupted?: boolean;
  corruptedImplicits?: readonly (ActiveCorruptedImplicit | null)[];
  influences?: readonly Poe1InfluenceId[];
  sockets?: string;
}

/**
 * Rebuilds a PoE 1 Unique item after workbench edits.
 * Strictly guarantees `rarity: 'UNIQUE'` and `name` are NEVER overwritten or converted to RARE.
 */
export function savePoe1UniqueItem(item: Item, patch: SavePoe1UniquePatch = {}): CraftedCoreItem {
  const effectiveSlot: WorkbenchSlotId = patch.slot ?? (item.slotType === 'Any' ? 'Jewel' : item.slotType);
  const baseEntry = getBaseItemStats(item.baseName, 0, 'poe1');
  const extracted = extractPoe1UniqueRolls(item, effectiveSlot);
  const rows = patch.rows ?? extracted.rows;
  const activeCorruptedImplicits = (patch.corruptedImplicits ?? extracted.corruptedImplicits).filter(
    (c): c is ActiveCorruptedImplicit => Boolean(c),
  ).slice(0, 2);

  const canQuality = isPoe1QualityEditableSlot(effectiveSlot, item.baseName, baseEntry);
  const nextQuality = canQuality
    ? Math.max(0, Math.min(30, Math.round(patch.quality ?? item.quality ?? 0)))
    : 0;

  const canCatalyst = isCatalystSlot(effectiveSlot, 'poe1');
  const prevCatalyst = canCatalyst ? (item.catalyst ?? '') : '';
  const prevCatalystQuality = prevCatalyst ? Math.max(0, Math.min(20, Math.round(item.catalystQuality ?? 20))) : 0;
  const nextCatalyst = canCatalyst ? (patch.catalyst !== undefined ? patch.catalyst : prevCatalyst) : '';
  const nextCatalystQuality = nextCatalyst
    ? Math.max(0, Math.min(20, Math.round(patch.catalystQuality ?? item.catalystQuality ?? 20)))
    : 0;
  const renderRow = (row: Poe1UniqueRollRow, prevRow?: Poe1UniqueRollRow) => {
    const prevScale = getCatalystScaleForTags(row.tags, prevCatalyst, prevCatalystQuality);
    const nextScale = getCatalystScaleForTags(row.tags, nextCatalyst, nextCatalystQuality);
    // A 101-position slider cannot reproduce every imported wide-range roll.
    if (prevScale === nextScale && prevRow?.roll === row.roll && prevRow?.text === row.text) return row.text;
    return interpolateAffixTemplate(row.template, row.roll ?? 50, nextScale);
  };

  const nextInfluences = (patch.influences ?? extractPoe1Influences(item.rawText)).slice(0, 2);
  const nextSockets = patch.sockets !== undefined ? (patch.sockets.trim() || undefined) : item.sockets;
  const nextSocketCount = nextSockets ? countSockets(nextSockets) : undefined;
  const nextCorrupted = Boolean(activeCorruptedImplicits.length > 0 || (patch.corrupted ?? item.corrupted));

  const anointRows = rows.filter((r) => r.implicit && r.anoint);
  const nativeImplicitRows = rows.filter((r) => r.implicit && !r.anoint && !r.corruptedImplicit);
  const explicitRows = rows.filter((r) => !r.implicit);
  const extractedNativeImplicits = extracted.rows.filter((r) => r.implicit && !r.anoint && !r.corruptedImplicit);
  const extractedExplicits = extracted.rows.filter((r) => !r.implicit);

  const implicits: string[] = [];
  const modLines: ItemModLine[] = [];

  if (activeCorruptedImplicits.length > 0) {
    // Corrupted implicits replace native base implicits in PoE 1 while retaining Grants Skill & Anoints.
    for (const row of nativeImplicitRows) {
      if (/^Grants Skill:/i.test(row.text)) {
        implicits.push(row.text);
        modLines.push({ line: row.text, bucket: 'implicit' });
      }
    }
    for (const ci of activeCorruptedImplicits) {
      const impScale = getCatalystScaleForTags(ci.tags, nextCatalyst, nextCatalystQuality);
      const rendered = interpolateAffixTemplate(ci.template, ci.roll, impScale);
      for (const line of rendered.split(/\r?\n/).filter(Boolean)) {
        implicits.push(line);
        modLines.push({
          line,
          bucket: 'implicit',
          ...(ci.tags.length > 0 ? { modTags: [...ci.tags] } : {}),
          ...(nextCatalyst ? { unscalable: true } : {}),
        });
      }
    }
  } else {
    const restoredFromNative = nativeImplicitRows.length === 0;
    const sourceNativeImplicits: Poe1UniqueRollRow[] =
      !restoredFromNative
        ? nativeImplicitRows
        : getNativeBaseImplicits(item, extracted.selection).map((tmpl) => ({
            implicit: true,
            template: tmpl,
            text: interpolateAffixTemplate(tmpl, 50),
            ...(templateHasRollRange(tmpl) ? { roll: 50 } : {}),
            tags: inferPoe1ImplicitCatalystTags(tmpl),
            anoint: false,
            corruptedImplicit: false,
          }));
    for (const [idx, row] of sourceNativeImplicits.entries()) {
      const rendered = renderRow(row, restoredFromNative ? undefined : extractedNativeImplicits[idx]);
      implicits.push(rendered);
      modLines.push({
        line: rendered,
        bucket: 'implicit',
        ...(row.tags.length > 0 ? { modTags: [...row.tags] } : {}),
        ...(nextCatalyst ? { unscalable: true } : {}),
      });
    }
  }

  for (const row of anointRows) {
    implicits.push(row.text);
    modLines.push({ line: row.text, bucket: 'enchant' });
  }

  const explicits: string[] = [];
  for (const [idx, row] of explicitRows.entries()) {
    const rendered = renderRow(row, extractedExplicits[idx]);
    explicits.push(rendered);
    modLines.push({
      line: rendered,
      bucket: /^Requires Class\b/i.test(rendered) ? 'classRequirement' : 'explicit',
      ...(row.tags.length > 0 ? { modTags: [...row.tags] } : {}),
      ...(nextCatalyst ? { unscalable: true } : {}),
    });
  }

  const { variantState } = extracted;
  const isVersionedOrCurrent =
    variantState?.currentVariantId === 'current' ||
    Boolean(variantState?.currentVariantId?.startsWith('version-'));
  const resolvedVariantNum = isVersionedOrCurrent
    ? undefined
    : item.selectedVariant ??
      item.variant ??
      variantState?.variants.find((v) => v.id === variantState.currentVariantId)?.variant;
  const existingFlags = extractPoe1SpecialFlags(item.rawText);

  const next: CraftedCoreItem = {
    ...item,
    craftState: undefined,
    rawText: undefined,
    id: item.id,
    name: item.name,
    nameZh: item.nameZh,
    nameZhTw: item.nameZhTw,
    baseName: item.baseName,
    baseNameZh: item.baseNameZh,
    baseNameZhTw: item.baseNameZhTw,
    rarity: 'UNIQUE',
    slotType: item.slotType,
    variant: resolvedVariantNum,
    selectedVariant: resolvedVariantNum,
    quality: nextQuality,
    ...(nextCatalyst
      ? { catalyst: nextCatalyst, catalystQuality: nextCatalystQuality }
      : { catalyst: undefined, catalystQuality: undefined }),
    sockets: nextSockets,
    socketCount: nextSocketCount,
    corrupted: nextCorrupted ? true : undefined,
    armourStats: baseEntry?.armour ? { ...baseEntry.armour } : item.armourStats,
    weaponStats: baseEntry?.weapon ? { ...baseEntry.weapon } : item.weaponStats,
    implicits,
    explicits,
    modLines,
    localStatsPrecomputed: false,
  };

  const existingRadius = item.rawText?.match(/^\s*Radius:\s*.+$/im)?.[0]?.trim();
  const version = variantState?.currentVariantId?.match(/^version-(\d+)$/)?.[1];
  const seedHeaders = [existingRadius, version ? `Selected Version: ${version}` : undefined]
    .filter(Boolean)
    .join('\n');
  let rawText = formatItemToPobText({ ...next, rawText: seedHeaders || undefined }, 'poe1');
  rawText = appendPoe1InfluenceHeaders(rawText, nextInfluences, {
    synthesised: existingFlags.synthesised,
    exarch: existingFlags.exarch,
    eater: existingFlags.eater,
  });
  if (nextCorrupted && !/^\s*Corrupted\s*$/im.test(rawText)) {
    rawText = `${rawText}\nCorrupted`;
  }
  next.rawText = rawText;

  return next;
}

/** A different fixed number (e.g. Voices) or an incompatible legacy range is a real change. */
function acceptsRoll(template: string, text: string, scale: number): boolean {
  if (!sameStatShape(template, text)) return false;
  if (!templateHasRollRange(template)) return interpolateAffixTemplate(template, 50, scale) === text;
  const values = (line: string) => (line.match(numericField) ?? []).map(Number);
  const low = values(interpolateAffixTemplate(template, 0, scale));
  const high = values(interpolateAffixTemplate(template, 100, scale));
  return values(text).every((n, i) => n >= Math.min(low[i]!, high[i]!) && n <= Math.max(low[i]!, high[i]!));
}

/** Switches the active variant of a PoE 1 Unique while preserving identity, sockets, influences, anoints & corruption. */
export function applyPoe1UniqueVariant(
  item: Item,
  variantId: string,
  slot?: WorkbenchSlotId,
  devotionIndex = 0,
): CraftedCoreItem {
  const state = getPoe1UniqueVariantState(item);
  const variant = state?.variants.find(candidate => candidate.id === variantId);
  if (!state || !variant) return savePoe1UniqueItem(item, { slot });

  if (state.entry.b === 'Timeless Jewel') {
    const explicits = item.explicits.map(plainLine);
    const target = variant.e.find(line => TIMELESS_SEED_RE.test(line));
    const devotion = variant.e.find(line => DEVOTION_RE.test(line));
    if (target) {
      const index = explicits.findIndex(line => TIMELESS_SEED_RE.test(line));
      if (index < 0) explicits.unshift(target);
      else {
        const seed = explicits[index]!.match(TIMELESS_SEED_RE)![1]!;
        explicits[index] = target.replace(/\d+/, seed);
      }
    } else if (devotion) {
      const indices = explicits.flatMap((line, i) => DEVOTION_RE.test(line) ? [i] : []);
      const index = indices[devotionIndex] ?? explicits.length;
      if (!explicits.some((line, i) => i !== index && sameStatShape(line, devotion))) {
        explicits[index] = devotion;
      }
    }
    const conquered = variant.e.find(line => /^Passives in radius are Conquered by/i.test(line));
    if (conquered && !explicits.includes(conquered)) explicits.push(conquered);
    const primary = target ? variant : state.variants.find(v => v.id === state.currentVariantId);
    const alts = state.devotion && devotionSelections(explicits, state.devotion.variants)
      .map((v, index) => v?.variant ?? item.variantAlts?.[index])
      .filter((id): id is number => id !== undefined);
    return savePoe1UniqueItem({
      ...item, explicits, variant: primary?.variant, selectedVariant: primary?.variant,
      variantAlts: alts?.length ? alts : item.variantAlts,
    }, { slot });
  }

  const selection = resolveUniqueVariant(state.entry, variantId);
  const { rows, corruptedImplicits } = extractPoe1UniqueRolls(item, slot);
  const available = rows.filter(row => !row.anoint && !row.corruptedImplicit);
  const render = (implicit: boolean, templates: string[], catalog?: string[]) => templates.map((tmpl, i) => {
    const clean = plainLine(tmpl);
    const tags = resolveRowTags(clean, catalog?.[i], clean, selection, state.entry, undefined, implicit);
    const scale = getCatalystScaleForTags(tags, item.catalyst ?? '', item.catalystQuality ?? 20);
    // Consume matches once, even when templates move or a stat occurs twice.
    const index = available.findIndex(row => row.implicit === implicit && acceptsRoll(clean, row.text, scale));
    if (index >= 0) return available.splice(index, 1)[0]!.text;
    return interpolateAffixTemplate(clean, 50, scale);
  });
  const implicits = corruptedImplicits.length ? item.implicits : [
    ...render(true, selection.ir ?? selection.i ?? [], selection.i),
    ...rows.filter(row => row.anoint).map(row => row.text),
  ];
  const explicits = render(false, selection.er ?? selection.e, selection.e);
  const version = variantId.match(/^version-(\d+)$/)?.[1];
  const rawText = (item.rawText ?? '').replace(/^Selected Version:.*$/gim, '');
  return savePoe1UniqueItem({
    ...item,
    variant: variant.variant,
    selectedVariant: variant.variant,
    variantAlts: variant.variantAlts,
    baseName: selection.b,
    rawText: version ? `${rawText}\nSelected Version: ${version}` : rawText,
    implicits,
    explicits,
  }, { slot, corruptedImplicits });
}

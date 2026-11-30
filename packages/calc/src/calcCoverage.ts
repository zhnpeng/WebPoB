/**
 * Transparent Modifier Coverage & Unparsed-Mod Auditor.
 *
 * Scans active passive tree nodes, equipped items, socketed jewels, active flasks,
 * and custom config lines to report exact parser coverage (`parsedLines / totalLines`)
 * and honestly list modifiers that are not yet modeled by the calculation engine.
 */
import type {
  Build,
  ModParseCoverage,
  UnparsedModCategory,
  UnparsedModEntry,
} from '@webpob/core';
import { normalizeStatLineToEn } from '@webpob/i18n';
import { parseModLineWithProvenance, type ModParserLayer } from './modParser.js';
import { getStructuredPassiveMods } from './statMatcher.js';
import { resolveItemEffectiveStats } from './localItem.js';
import {
  countFilledSockets,
  expandPerPlayerLevelMods,
  expandPerSocketFilledMods,
} from './calcSharedHelpers.js';
import type { CalcSetupResult } from './calcSetup.js';

const NON_STAT_METADATA_RE =
  /^(?:-{3,}|corrupted|twice corrupted|mirrored|unidentified|split|sanctified|desecrated|foil|relic|synthesised|fractured|sockets?\s*:|rune\s*:|item level\s*:|level\s*:|requires?\b|allocates?\b|grants?\s+skill\s*:|triggers?\s+level\b|adds?\s+\d+\s+passive\s+skills?|added\s+small\s+passive\s+skills?\s+(?:grant|also\s+grant)|1\s+added\s+passive\s+skill\s+is\b|limited\s+to\s*:\s*\d+|radius\s*:|note\s*:|quality\s*:|<modrange\b|cannot\s+be\s+modified|has\s+\d+\s+(?:abyssal\s+)?sockets?|only\s+affects\s+passives\s+in\s+|passives\s+in\s+radius\b|small\s+passive\s+skills\s+in\s+radius\b|notable\s+passive\s+skills\s+in\s+radius\b|notable\s+passive\s+skills\s+in\s+radius\s+of\b|socketed\s+gems\s+are\s+supported\s+by\b|\+\d+\s+to\s+level\s+of\s+socketed\b|quality\s+does\s+not\s+increase\b)/i;

const KNOWN_SPECIAL_ENGINE_LINE_RE =
  /^(?:your\s+action\s+speed\s+is\s+at\s+least\s+\d+%|energy\s+shield\s+leech\s+effects.*not\s+removed|impales\s+you\s+inflict\s+last\s+\d+|(?:you\s+and\s+nearby\s+allies\s+)?deal\s+\d+\s+to\s+\d+\s+added\s+physical\s+damage\s+for\s+each\s+impale|\d+%\s+more\s+armour\s+and\s+evasion\s+rating\s+per\s+fortification|chaos\s+inoculation|eldritch\s+battery|mind\s+over\s+matter|iron\s+reflexes|acrobatics|pain\s+attunement|elemental\s+overload|resolute\s+technique|ancestral\s+bond|blood\s+magic|crimson\s+power|giant's\s+blood|hollow\s+palm\s+technique|unwavering\s+stance|zealot's\s+oath|ghost\s+reaver|ghost\s+dance|eternal\s+youth|supreme\s+ostentation|avatar\s+of\s+fire|call\s+to\s+arms|wicked\s+ward|mageblood|headhunter|ingenuity|gain\s+the\s+benefits\s+of\s+(?:their\s+)?bonded\s+modifiers|legacy\s+of\s+|can\s+wield\s+two-handed|cannot\s+use\s+body\s+armour)/i;

function splitStatLines(lines: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of lines) {
    for (const part of raw.replace(/\r?\n(?=[a-z])/g, ' ').split(/\r?\n/)) {
      const trimmed = part.trim();
      if (trimmed) out.push(trimmed);
    }
  }
  return out;
}

function isSkippableMetadata(rawLine: string, canonicalEn: string): boolean {
  if (!canonicalEn) return true;
  if (NON_STAT_METADATA_RE.test(canonicalEn)) return true;
  if (NON_STAT_METADATA_RE.test(rawLine.trim())) return true;
  // Pure PoE 2 class-selection or "+5 to any Attribute" travel prompt before override
  if (/^\+\d+\s+to\s+any\s+attribute$/i.test(canonicalEn)) return true;
  return false;
}

/**
 * Computes transparent parser coverage & unparsed-modifier diagnostics for a build.
 */
export interface ModParseCoverageWithProvenance extends ModParseCoverage {
  layerCounts?: Partial<Record<ModParserLayer, number>>;
}
export function collectBuildModCoverage(
  build: Build,
  setup: CalcSetupResult,
): ModParseCoverageWithProvenance {
  const { tree, equippedItems, allJewelItems, activeTreeNodes, nodeOverrides, expandPoe2LocalRunes } = setup;
  const allowBonded =
    build.game === 'poe2' &&
    setup.allAllocatedNodeDefs.some(
      (n) =>
        n.name.en.trim().toLowerCase() === 'wisdom of the maji' ||
        (n.stats ?? []).some((s) => /gain the benefits of bonded modifiers/i.test(s)),
    );

  let totalLines = 0;
  let parsedLines = 0;
  const layerCounts: Partial<Record<ModParserLayer, number>> = {};
  const unparsedMods: UnparsedModEntry[] = [];
  const seenUnparsed = new Set<string>();

  const recordLine = (
    category: UnparsedModCategory,
    source: string,
    rawLine: string,
    opts?: { allowBonded?: boolean; preParsed?: boolean },
  ) => {
    const canonicalEn = normalizeStatLineToEn(rawLine);
    if (isSkippableMetadata(rawLine, canonicalEn)) return;

    // Inactive Bonded lines on non-Shaman PoE 2 characters are intentionally gated, not unparsed bugs.
    if (/^Bonded\s*:/i.test(canonicalEn) && !(opts?.allowBonded ?? allowBonded)) {
      return;
    }

    totalLines++;
    if (opts?.preParsed || KNOWN_SPECIAL_ENGINE_LINE_RE.test(canonicalEn)) {
      parsedLines++;
      return;
    }

    const parsed = parseModLineWithProvenance(rawLine, source, {
      game: build.game,
      allowBonded: opts?.allowBonded ?? allowBonded,
    });
    if (parsed.status === 'ignored') {
      totalLines--;
      return;
    }
    if (parsed.status === 'matched') {
      if (parsed.layer) layerCounts[parsed.layer] = (layerCounts[parsed.layer] ?? 0) + 1;
      parsedLines++;
      return;
    }

    const display = rawLine
      .replace(/^\{[^}]+\}\s*/g, '')
      .replace(/\{[^}]+\}/g, '')
      .replace(/\[(?:[^|\]]+\|)?([^\]]+)\]/g, '$1')
      .trim();
    if (!display) return;
    const dedupKey = `${category}|${source}|${display.toLowerCase()}`;
    if (!seenUnparsed.has(dedupKey)) {
      seenUnparsed.add(dedupKey);
      unparsedMods.push({ category, source, text: display });
    }
  };

  // 1. Active Passive Tree Nodes
  const attrOverrides = build.tree.attributeOverrides ?? {};
  for (const nodeId of activeTreeNodes) {
    const node = tree.nodes[nodeId];
    if (!node || node.kind === 'start' || node.kind === 'jewel') continue;
    const tattooOverride = nodeOverrides[nodeId];
    const source = tattooOverride?.name ?? node.name.en;
    const rawStats = tattooOverride ? tattooOverride.stats : node.stats;
    const lines = splitStatLines(rawStats);
    if (lines.length === 0) continue;

    // Keystones are primarily evaluated by dedicated semantic handlers across calcSetup/calcDefence/calcOffence
    const isKeystone = node.kind === 'keystone';
    const hasStructured =
      !tattooOverride &&
      !attrOverrides[nodeId] &&
      Boolean(getStructuredPassiveMods(build.game, nodeId, source)?.mods.length);

    for (const line of lines) {
      const chosen = attrOverrides[nodeId];
      const effectiveLine =
        chosen && /^\+(\d+) to any Attribute$/i.test(line)
          ? `+${line.match(/\d+/)![0]} to ${chosen === 'str' ? 'Strength' : chosen === 'dex' ? 'Dexterity' : 'Intelligence'}`
          : line;
      recordLine('tree', source, effectiveLine, { preParsed: isKeystone || hasStructured });
    }
  }

  // 2. Equipped Items & Active Flasks
  for (const { slot, item: rawItem } of equippedItems) {
    const isFlask = slot.startsWith('Flask ');
    if (isFlask && !build.activeFlaskSlots?.[slot]) continue;

    const item = expandPoe2LocalRunes(slot, rawItem);
    const allRawLines = splitStatLines([...item.implicits, ...item.explicits]);
    const itemAllowBonded =
      allowBonded ||
      allRawLines.some((l) => /gain the benefits of their bonded modifiers/i.test(normalizeStatLineToEn(l)));
    const localResolved = resolveItemEffectiveStats(item, build.game, { allowBonded: itemAllowBonded });
    const globalLines = splitStatLines([
      ...localResolved.globalImplicits,
      ...localResolved.globalExplicits,
    ]);
    const globalSet = new Set(globalLines.map((l) => l.toLowerCase()));
    const filledSockets = countFilledSockets(item);
    const source = `${slot}: ${item.name || item.baseName}`;

    // Local lines consumed by resolveItemEffectiveStats count as parsed!
    // Skip Bonded lines whose prefix was stripped into globalLines by unlockSocketedIdolBondedLines.
    for (const line of allRawLines) {
      const lower = line.toLowerCase();
      if (globalSet.has(lower)) continue;
      if (itemAllowBonded && /^Bonded\s*:/i.test(normalizeStatLineToEn(line))) continue;
      recordLine(isFlask ? 'flask' : 'item', source, line, { preParsed: true, allowBonded: itemAllowBonded });
    }

    const expandedGlobals = expandPerPlayerLevelMods(
      expandPerSocketFilledMods(globalLines, filledSockets),
      build.level,
    );
    for (const line of expandedGlobals) {
      recordLine(isFlask ? 'flask' : 'item', source, line, { allowBonded: itemAllowBonded });
    }
  }

  // 3. Socketed Jewels
  for (const jewel of allJewelItems) {
    const source = jewel.name || jewel.baseName || 'Jewel';
    for (const line of splitStatLines([...jewel.implicits, ...jewel.explicits])) {
      recordLine('jewel', source, line);
    }
  }

  // 4. Custom Configuration Modifiers
  if (build.config.customMods?.trim()) {
    for (const line of splitStatLines([build.config.customMods])) {
      if (line.startsWith('#') || line.startsWith('//')) continue;
      recordLine('custom', 'Custom Config', line);
    }
  }

  const order: Record<UnparsedModCategory, number> = {
    item: 0,
    tree: 1,
    jewel: 2,
    flask: 3,
    custom: 4,
  };
  unparsedMods.sort((a, b) => order[a.category] - order[b.category] || a.source.localeCompare(b.source));

  return {
    totalLines,
    parsedLines,
    unparsedMods,
    layerCounts,
  };
}

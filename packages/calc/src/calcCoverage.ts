/**
 * Transparent Modifier Coverage & Unparsed-Mod Auditor.
 *
 * Scans active passive tree nodes, equipped items, socketed jewels, active flasks,
 * and custom config lines to report legacy parser/route counts (`parsedLines / totalLines`)
 * and lists scan evidence. Recognition is not proof of engine application or accuracy.
 */
import type {
  Build,
  ModParseCoverage,
  ModCoverageEvidence,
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
    const joined = raw
      .replace(/\r?\n(?=[a-z])/g, ' ')
      .replace(/(?:,\s*up to|\bup to)\r?\n(?=\d)/gi, (m) => m.replace(/\r?\n/, ' '));
    for (const part of joined.split(/\r?\n/)) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      if (out.length > 0 && /\bup to$/i.test(out[out.length - 1]!) && /^\d/.test(trimmed)) {
        out[out.length - 1] = `${out[out.length - 1]} ${trimmed}`;
      } else {
        out.push(trimmed);
      }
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
  const evidence = new Map<string, ModCoverageEvidence>();
  let sourceId = '';
  const addEvidence = (entry: Omit<ModCoverageEvidence, 'occurrences'>) => {
    const key = JSON.stringify([entry.sourceId, entry.original, entry.effective, entry.status, entry.textOrigin]);
    const previous = evidence.get(key);
    if (previous) previous.occurrences++;
    else evidence.set(key, { ...entry, occurrences: 1 });
  };

  const recordLine = (
    category: UnparsedModCategory,
    source: string,
    rawLine: string,
    opts?: { allowBonded?: boolean; preParsed?: boolean; route?: ModCoverageEvidence['status']; original?: string; reason?: string; evidenceOnly?: boolean; textOrigin?: ModCoverageEvidence['textOrigin'] },
  ) => {
    const canonicalEn = normalizeStatLineToEn(rawLine);
    const parserSource = category === 'tree' && !source.startsWith('Timeless') ? `Tree: ${source}` : source;
    const parsed = parseModLineWithProvenance(rawLine, parserSource, {
      game: build.game,
      allowBonded: opts?.allowBonded ?? allowBonded,
    });
    const entry = {
      category, source, sourceId, original: opts?.original ?? rawLine,
      textOrigin: opts?.textOrigin ?? 'input',
      canonical: opts?.original !== undefined && opts.original !== rawLine ? normalizeStatLineToEn(opts.original) : parsed.normalizedLine,
      ...(opts?.original !== undefined && opts.original !== rawLine ? { effective: rawLine } : {}),
      parserStatus: parsed.status, ...(parsed.layer ? { layer: parsed.layer } : {}),
    };
    const emit = (status: ModCoverageEvidence['status'], reason: string) => addEvidence({ ...entry, status, reason });
    if (opts?.evidenceOnly) {
      emit(opts.route ?? 'context-limited', opts.reason ?? 'outside-scan');
      return;
    }
    if (isSkippableMetadata(rawLine, canonicalEn)) {
      emit('context-limited', 'metadata-or-dedicated-route');
      return;
    }

    // Inactive Bonded lines on non-Shaman PoE 2 characters are intentionally gated, not unparsed bugs.
    if (/^Bonded\s*:/i.test(canonicalEn) && !(opts?.allowBonded ?? allowBonded)) {
      emit('inactive', 'bonded-locked');
      return;
    }

    totalLines++;
    if (opts?.preParsed || KNOWN_SPECIAL_ENGINE_LINE_RE.test(canonicalEn)) {
      parsedLines++;
      emit(opts?.route ?? 'special-route', opts?.reason ?? 'dedicated-route-unverified');
      return;
    }
    if (parsed.status === 'ignored') {
      totalLines--;
      emit('ignored', 'parser-ignored');
      return;
    }
    if (parsed.status === 'matched') {
      if (parsed.layer) layerCounts[parsed.layer] = (layerCounts[parsed.layer] ?? 0) + 1;
      parsedLines++;
      const contextual = parsed.mods.some(m => m.condition || m.tags?.length || m.flags || m.keywordFlags || m.target);
      emit(contextual ? 'context-limited' : 'recognized', contextual ? 'parser-context-unverified' : 'parser-recognized');
      return;
    }
    emit('unknown', 'parser-unsupported-not-exclusion-proof');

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
    const classOption = build.game === 'poe2' && !tattooOverride
      ? node.classOptions?.[build.ascendancyId ?? ''] ?? node.classOptions?.[build.classId]
      : undefined;
    const source = tattooOverride?.name ?? classOption?.name ?? node.name.en;
    const rawStats = tattooOverride?.stats ?? classOption?.stats ?? node.stats;
    sourceId = `tree:${nodeId}`;
    const lines = splitStatLines(rawStats);
    if (lines.length === 0) continue;

    // Keystones are primarily evaluated by dedicated semantic handlers across calcSetup/calcDefence/calcOffence
    const isKeystone = node.kind === 'keystone';
    const hasStructured =
      !tattooOverride &&
      !classOption &&
      !attrOverrides[nodeId] &&
      Boolean(getStructuredPassiveMods(build.game, nodeId, source, tree.version)?.mods.length);

    for (const line of lines) {
      const chosen = attrOverrides[nodeId];
      const effectiveLine =
        chosen && /^\+(\d+) to any Attribute$/i.test(line)
          ? `+${line.match(/\d+/)![0]} to ${chosen === 'str' ? 'Strength' : chosen === 'dex' ? 'Dexterity' : 'Intelligence'}`
          : line;
      const suppressed = setup.timelessEval.suppressedNodeIds.has(nodeId);
      const effectiveNode = setup.allAllocatedNodeDefs.some(n => n.id === nodeId);
      recordLine('tree', source, effectiveLine, {
        preParsed: isKeystone || hasStructured,
        route: suppressed ? 'inactive' : !effectiveNode ? 'context-limited' : hasStructured ? 'structured' : 'special-route',
        reason: suppressed ? 'timeless-suppressed-base' : !effectiveNode ? 'tree-route-unverified' : hasStructured ? 'structured-node-not-line-proof' : 'dedicated-route-unverified',
        evidenceOnly: suppressed || !effectiveNode,
        original: line,
        textOrigin: tattooOverride || classOption ? 'effective' : 'input',
      });
    }
    if (tattooOverride || classOption) for (const line of splitStatLines(node.stats)) {
      recordLine('tree', node.name.en, line, { route: 'inactive', reason: 'overridden-base', evidenceOnly: true });
    }
  }

  // 2. Equipped Items & Active Flasks
  for (const { slot, item: rawItem } of equippedItems) {
    sourceId = `item:${slot}:${rawItem.id}`;
    const isFlask = slot.startsWith('Flask ');
    if (isFlask && !build.activeFlaskSlots?.[slot]) {
      for (const line of splitStatLines([...rawItem.implicits, ...rawItem.explicits])) recordLine('flask', `${slot}: ${rawItem.name || rawItem.baseName}`, line, { route: 'inactive', reason: 'flask-off', evidenceOnly: true });
      continue;
    }

    const item = expandPoe2LocalRunes(slot, rawItem);
    const inputLines = splitStatLines([...rawItem.implicits, ...rawItem.explicits]);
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
    for (const line of inputLines) {
      if (!allRawLines.includes(line)) recordLine(isFlask ? 'flask' : 'item', source, line, { evidenceOnly: true, route: 'context-limited', reason: 'rune-refresh-original' });
    }

    // Local lines consumed by resolveItemEffectiveStats count as parsed!
    // Skip Bonded lines whose prefix was stripped into globalLines by unlockSocketedIdolBondedLines.
    for (const line of allRawLines) {
      const lower = line.toLowerCase();
      if (globalSet.has(lower)) continue;
      if (itemAllowBonded && /^Bonded\s*:/i.test(normalizeStatLineToEn(line))) {
        recordLine(isFlask ? 'flask' : 'item', source, line, { evidenceOnly: true, route: 'context-limited', reason: 'local-resolution-not-line-proof', allowBonded: itemAllowBonded, textOrigin: inputLines.includes(line) ? 'input' : 'effective' });
        continue;
      }
      recordLine(isFlask ? 'flask' : 'item', source, line, { preParsed: true, route: 'local', reason: 'local-resolution-not-line-proof', allowBonded: itemAllowBonded, textOrigin: inputLines.includes(line) ? 'input' : 'effective' });
    }

    for (const original of globalLines) {
      const expandedGlobals = expandPerPlayerLevelMods(expandPerSocketFilledMods([original], filledSockets), build.level);
      for (const line of expandedGlobals) recordLine(isFlask ? 'flask' : 'item', source, line, { allowBonded: itemAllowBonded, original, textOrigin: inputLines.includes(original) ? 'input' : 'effective' });
    }
  }

  // 3. Socketed Jewels
  for (const [index, jewel] of allJewelItems.entries()) {
    const sockets = Object.entries(build.tree.socketedJewels ?? {}).filter(([, id]) => id === jewel.id).map(([id]) => id).sort();
    // The setup exposes item occurrences, not per-socket scaling provenance.
    // Keep occurrences distinct even if an imported build reuses an item ID.
    sourceId = `jewel:${sockets.join(',') || 'unresolved'}:${index}:${jewel.id}`;
    const source = jewel.name || jewel.baseName || 'Jewel';
    for (const line of splitStatLines([...jewel.implicits, ...jewel.explicits])) {
      recordLine('jewel', source, line);
    }
  }

  // 4. Custom Configuration Modifiers
  if (build.config.customMods?.trim()) {
    sourceId = 'custom';
    for (const line of splitStatLines([build.config.customMods])) {
      if (line.startsWith('#') || line.startsWith('//')) continue;
      recordLine('custom', 'Custom Config', line);
    }
  }

  // Expose actual generated text separately from raw base-node/jewel descriptions.
  // Direct Mod objects, scaling and other radius/tattoo routes are explicitly outside this scan.
  for (const [index, generated] of setup.timelessEval.addedStatLines.entries()) {
    sourceId = `timeless:${index}:${generated.source}`;
    for (const line of splitStatLines(generated.lines)) recordLine('tree', generated.source, line, { evidenceOnly: true, route: 'context-limited', reason: 'timeless-generated-text', textOrigin: 'generated' });
  }
  for (const [slot, id] of Object.entries(build.equipped)) {
    const item = id ? build.items[id] : undefined;
    if (!item || equippedItems.some(e => e.slot === slot && e.item.id === id)) continue;
    sourceId = `item:${slot}:${id}`;
    for (const line of splitStatLines([...item.implicits, ...item.explicits])) recordLine('item', `${slot}: ${item.name || item.baseName}`, line, { evidenceOnly: true, route: 'context-limited', reason: 'outside-selected-equipment' });
  }

  const order: Record<UnparsedModCategory, number> = {
    item: 0,
    tree: 1,
    jewel: 2,
    flask: 3,
    custom: 4,
  };
  unparsedMods.sort((a, b) => order[a.category] - order[b.category] || a.source.localeCompare(b.source));

  const allEvidence = [...evidence.values()];
  const actionable = (e: ModCoverageEvidence) => e.status === 'unknown' || (e.status === 'context-limited' && e.parserStatus === 'unsupported');
  const unknown = allEvidence.filter(actionable);
  const known = allEvidence.filter(e => !actionable(e));
  return {
    totalLines,
    parsedLines,
    unparsedMods,
    layerCounts,
    details: {
      entries: [...unknown, ...known.slice(0, 400)],
      omittedKnownEntries: Math.max(0, known.length - 400),
      limitations: ['recognition-not-application', 'raw-effective-scope', 'structured-node-not-line-proof', 'timeless-tattoo-radius-partial', 'skills-config-actors-partial'],
    },
  };
}

/**
 * Transparent Modifier Coverage & Unparsed-Mod Auditor.
 *
 * Scans active passive tree nodes, equipped items, socketed jewels, active flasks,
 * and custom config lines to report legacy parser/route counts (`parsedLines / totalLines`)
 * and lists scan evidence. Recognition is not proof of engine application or accuracy.
 */
import {
  isMainHandWeaponSlot,
  isOffHandWeaponSlot,
  type Build,
  type GameId,
  type Item,
  type ModParseCoverage,
  type ModCoverageEvidence,
  type UnparsedModCategory,
  type UnparsedModEntry,
} from '@webpob/core';
import { getBaseItemStats } from '@webpob/data';
import { normalizeStatLineToEn } from '@webpob/i18n';
import { parseModLineWithProvenance, type ModParserLayer } from './modParser.js';
import { evaluateModTags } from './modTagEval.js';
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

const POE2_UNMODELED_UTILITIES = new Map([
  ['ThornsNonMeleeRetaliationChance', 'unmodeled-non-melee-thorns-retaliation'],
  ['RemnantCollectRange', 'unmodeled-remnant-collection-range'],
  ['CharmChargesPerSecond', 'unmodeled-charm-charge-regeneration'],
]);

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

const HAND_SLOT_SUFFIX_RE = /\s+while\s+in\s+(?:your\s+)?(?:Main|Off)[-\s]Hand\b/gi;
const OFF_HAND_CLAUSE_RE = /\bwhile\s+in\s+(?:your\s+)?Off[-\s]Hand\b/i;
const MAIN_HAND_CLAUSE_RE = /\bwhile\s+in\s+(?:your\s+)?Main[-\s]Hand\b/i;

const ARMOUR_BASE_NAME_RE =
  /\b(?:plate|cuirass|garb|vestment|regalia|robe|brigandine|doublet|jacket|coat|tunic|mail|raiment|mantle|garment|helmet|helm|crown|tiara|circlet|cap|hood|mask|burgonet|bascinet|greathelm|gloves|gauntlets|mitts|bracers|wraps|cuffs|boots|greaves|sandals|shoes|slippers|sabatons|leggings|shield|buckler|targe|focus)\b/i;

const POE2_LOCAL_PER_LEVEL_ARMOUR_RE =
  /^(?:Has )?\+(\d+(?:\.\d+)?) to (?:maximum )?(Armour|Evasion Rating|Energy Shield|Runic Ward) per (?:(\d+) player levels|(?:player )?level)$/i;

/**
 * Mirrors `localItem.ts`'s local stat consumption predicates so `calcCoverage` only
 * classifies lines as `route: 'local'` when `resolveItemEffectiveStats` genuinely
 * consumes them into `armourStats`/`weaponStats`/sceptre local Spirit — never when a
 * line is merely transformed (augment scaling, explicit magnitude scaling, Idol Bonded
 * unlock, or quality-grant expansion).
 */
function isConsumedLocalItemLine(
  rawLine: string,
  item: Item,
  game: GameId,
  allowBonded: boolean,
  playerLevel: number,
): boolean {
  let clean = normalizeStatLineToEn(rawLine.replace(/\{[^}]*\}/g, '').trim());
  if (!clean) return false;
  if (/^Bonded\s*:/i.test(clean)) {
    if (!allowBonded) return false;
    clean = clean.replace(/^Bonded\s*:\s*/i, '').trim();
    if (!clean) return false;
  }

  const lazyPoe2Base =
    game === 'poe2' && !item.weaponStats && !item.armourStats
      ? getBaseItemStats(item.baseName, 0, 'poe2')
      : undefined;
  const needsPoe2LocalArmour =
    game === 'poe2' &&
    !item.weaponStats &&
    !lazyPoe2Base?.weapon &&
    [...item.implicits, ...item.explicits].some((l) => {
      const c = normalizeStatLineToEn(l.replace(/\{[^}]*\}/g, '').trim());
      return /^Has no Energy Shield$/i.test(c) || POE2_LOCAL_PER_LEVEL_ARMOUR_RE.test(c);
    });

  if (
    item.localStatsPrecomputed === undefined &&
    !item.weaponStats &&
    !item.armourStats &&
    !lazyPoe2Base?.weapon &&
    !lazyPoe2Base?.armour &&
    !needsPoe2LocalArmour &&
    !(game === 'poe2' && (/\bsceptre\b/i.test(item.baseName) || (typeof item.spiritBase === 'number' && item.spiritBase > 0)))
  ) {
    return false;
  }

  const hasPrecomputedSpiritHeader = Boolean(
    item.rawText && /^(?:Spirit|精魂)\s*[:：]\s*\+?\d+/im.test(item.rawText),
  );
  const isPoe2Sceptre = game === 'poe2' && /\bsceptre\b/i.test(item.baseName);
  const hasInherentSpiritBase =
    isPoe2Sceptre || (game === 'poe2' && typeof item.spiritBase === 'number' && item.spiritBase > 0);
  const hasImplicitFlatSpirit = item.implicits.some((l) =>
    /^\+\d+\s+to\s+Spirit$/i.test(normalizeStatLineToEn(l.replace(/\{[^}]*\}/g, '').trim())),
  );
  const injectSceptreBaseSpirit = hasInherentSpiritBase && (Boolean(item.rawText) || !hasImplicitFlatSpirit);
  if (hasInherentSpiritBase && (hasPrecomputedSpiritHeader || injectSceptreBaseSpirit)) {
    if (/^\d+%\s+(?:increased|reduced)\s+Spirit$/i.test(clean)) return true;
    if (injectSceptreBaseSpirit && /^\+\d+\s+to\s+Spirit$/i.test(clean)) return true;
  }

  const isWeapon = Boolean(item.weaponStats || lazyPoe2Base?.weapon);
  const isArmour =
    !isWeapon &&
    (Boolean(item.armourStats || lazyPoe2Base?.armour) ||
      needsPoe2LocalArmour ||
      item.slotType === 'Body Armour' ||
      item.slotType === 'Helmet' ||
      item.slotType === 'Gloves' ||
      item.slotType === 'Boots' ||
      ARMOUR_BASE_NAME_RE.test(item.baseName));

  if (isWeapon) {
    if (/^No Physical Damage$/i.test(clean)) return true;
    if (/^Quality does not increase Physical Damage$/i.test(clean)) return true;
    if (/^(?:Grants\s+)?\d+% increased (?:Critical (?:Strike|Hit) Chance|Attack Speed) per \d+% Quality$/i.test(clean)) {
      return true;
    }
    if (/^(?:Grants\s+)?\+\d+(?:\.\d+)?\s*(?:metres?\s+to\s+|to\s+)?Weapon Range per \d+% Quality$/i.test(clean)) {
      return true;
    }
    if (/\b(?:with\s+Attacks?|with\s+Attack\s+Skills?|to\s+Attacks?|to\s+Spells?|for\s+Spells?|Global)\b/i.test(clean)) {
      return false;
    }
    if (/^Adds \d+ to \d+ (?:Physical|Fire|Cold|Lightning|Chaos) Damage$/i.test(clean)) return true;
    if (/^Has \d+(?:\.\d+)?% (?:increased|reduced) Elemental Damage$/i.test(clean)) return true;
    if (/^(?:Has \d+(?:\.\d+)?% (?:increased|reduced) (?:Local )?|\d+(?:\.\d+)?% (?:increased|reduced) Local )(?:Fire|Cold|Lightning) Damage$/i.test(clean)) {
      return true;
    }
    if (/^\d+(?:\.\d+)?% (?:increased|reduced) Local Elemental Damage$/i.test(clean)) return true;
    if (/^\d+(?:\.\d+)?% (?:increased|reduced) (?:Physical Damage|Attack Speed|Critical (?:Strike|Hit) Chance)$/i.test(clean)) {
      return true;
    }
    if (/^\+\d+(?:\.\d+)?% to Critical (?:Strike|Hit) Chance$/i.test(clean)) return true;
    const isCrossbow =
      (item.weaponStats?.weaponType ?? lazyPoe2Base?.weapon?.weaponType) === 'Crossbow' ||
      /\bcrossbow\b/i.test(item.baseName);
    if (isCrossbow && /^\d+(?:\.\d+)?% (?:increased|reduced) Reload Speed$/i.test(clean)) {
      return true;
    }
    return false;
  }

  if (isArmour) {
    if (game === 'poe2' && playerLevel >= 0 && POE2_LOCAL_PER_LEVEL_ARMOUR_RE.test(clean)) return true;
    if (/^(?:Has no Energy Shield|Quality does not increase Defences)$/i.test(clean)) return true;
    if (/^\+\d+ to (?:Armour|Evasion Rating|maximum Energy Shield|Armour and Evasion(?: Rating)?|Armour and Energy Shield|Evasion(?: Rating)? and Energy Shield|Armour, Evasion(?: Rating)? and Energy Shield|(?:maximum )?(?:Runic )?Ward)$/i.test(clean)) {
      return true;
    }
    if (/^\d+% (?:increased|reduced) (?:Armour|Evasion Rating|Armour and Evasion(?: Rating)?|Armour and Energy Shield|Evasion(?: Rating)? and Energy Shield|Armour, Evasion(?: Rating)? and Energy Shield|Defences|(?:maximum )?(?:Runic )?Ward)$/i.test(clean)) {
      return true;
    }
    if (/^\d+% (?:increased|reduced) (?:maximum )?Energy Shield$/i.test(clean)) {
      return !(game === 'poe1' && /maximum Energy Shield$/i.test(clean));
    }
    const baseBlockFromDb = getBaseItemStats(item.baseName, 0, game)?.armour?.blockChance;
    const isShield =
      /\b(?:shield|buckler|targe)\b/i.test(item.baseName) ||
      Boolean(baseBlockFromDb || item.armourStats?.blockChance);
    if (isShield) {
      if (/^\+\d+% Chance to Block$/i.test(clean)) return true;
      if (/^\d+% (?:increased|reduced) (?:Block Chance|Chance to Block)$/i.test(clean)) return true;
    }
  }

  return false;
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

    const utility = build.game === 'poe2' && parsed.mods.length === 1 ? parsed.mods[0] : undefined;
    const unmodeledReason = utility && POE2_UNMODELED_UTILITIES.get(utility.name);
    if (utility && unmodeledReason) {
      const active = evaluateModTags(utility, setup.db.getEvalContext()).active;
      emit(active ? 'ignored' : 'inactive', unmodeledReason);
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

  const recordLineSequence = (
    category: UnparsedModCategory,
    source: string,
    items: ReadonlyArray<{ text: string; original?: string; textOrigin?: ModCoverageEvidence['textOrigin'] }>,
    opts?: { allowBonded?: boolean },
  ) => {
    const parserSource = category === 'tree' && !source.startsWith('Timeless') ? `Tree: ${source}` : source;
    const effectiveAllowBonded = opts?.allowBonded ?? allowBonded;
    const isIndependentOrMatched = (rawLine: string): boolean => {
      const canonicalEn = normalizeStatLineToEn(rawLine);
      if (isSkippableMetadata(rawLine, canonicalEn)) return true;
      if (/^Bonded\s*:/i.test(canonicalEn) && !effectiveAllowBonded) return true;
      if (KNOWN_SPECIAL_ENGINE_LINE_RE.test(canonicalEn)) return true;
      const prov = parseModLineWithProvenance(rawLine, parserSource, {
        game: build.game,
        allowBonded: effectiveAllowBonded,
      });
      return prov.status !== 'unsupported';
    };

    for (let i = 0; i < items.length; i++) {
      const cur = items[i]!;
      if (i + 1 < items.length && !isIndependentOrMatched(cur.text)) {
        const next = items[i + 1]!;
        if (!isIndependentOrMatched(next.text)) {
          const joined = `${cur.text} ${next.text}`;
          const joinedProv = parseModLineWithProvenance(joined, parserSource, {
            game: build.game,
            allowBonded: effectiveAllowBonded,
          });
          if (joinedProv.status === 'matched') {
            recordLine(category, source, joined, {
              allowBonded: effectiveAllowBonded,
              original: cur.original && next.original ? `${cur.original} ${next.original}` : joined,
              textOrigin: cur.textOrigin,
            });
            i += 1;
            continue;
          }
        }
      }
      recordLine(category, source, cur.text, {
        allowBonded: effectiveAllowBonded,
        ...(cur.original !== undefined ? { original: cur.original } : {}),
        ...(cur.textOrigin !== undefined ? { textOrigin: cur.textOrigin } : {}),
      });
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

  // 2. Equipped Items, Active Flasks & Active Charms
  for (const { slot, item: rawItem } of equippedItems) {
    sourceId = `item:${slot}:${rawItem.id}`;
    const isFlask = slot.startsWith('Flask ');
    const isCharm = slot.startsWith('Charm ');
    if ((isFlask || isCharm) && !build.activeFlaskSlots?.[slot]) {
      for (const line of splitStatLines([...rawItem.implicits, ...rawItem.explicits])) {
        recordLine(isFlask ? 'flask' : 'item', `${slot}: ${rawItem.name || rawItem.baseName}`, line, {
          route: 'inactive',
          reason: isFlask ? 'flask-off' : 'charm-off',
          evidenceOnly: true,
        });
      }
      continue;
    }

    const item = expandPoe2LocalRunes(slot, rawItem);
    const inputLines = splitStatLines([...rawItem.implicits, ...rawItem.explicits]);
    const allRawLines = splitStatLines([...item.implicits, ...item.explicits]);
    // Match `setupCollectionRuntime.ts`: Idol Bonded unlocking is scoped per-Idol inside
    // `resolveItemEffectiveStats` (`unlockSocketedIdolBondedLines`); do NOT set item-wide
    // `allowBonded = true`, or unrelated non-Idol Bonded runes falsely appear active.
    const localResolved = resolveItemEffectiveStats(item, build.game, {
      allowBonded,
      playerLevel: build.level,
    });
    const globalLines = splitStatLines([
      ...localResolved.globalImplicits,
      ...localResolved.globalExplicits,
    ]);
    const globalSet = new Set(globalLines.map((l) => l.toLowerCase()));
    const filledSockets = countFilledSockets(item, build.game);
    const source = `${slot}: ${item.name || item.baseName}`;
    for (const line of inputLines) {
      if (!allRawLines.includes(line)) {
        recordLine(isFlask ? 'flask' : 'item', source, line, {
          evidenceOnly: true,
          route: 'context-limited',
          reason: 'rune-refresh-original',
        });
      }
    }

    // Only lines genuinely consumed as local stats by `resolveItemEffectiveStats` get `route: 'local'`.
    // Transformed lines (augment scaling, explicit magnitude scaling, Idol Bonded unlock, quality-grant
    // expansion) are recorded as evidence-only without inflating `parsedLines` or false `local` status.
    for (const line of allRawLines) {
      const lower = line.toLowerCase();
      if (globalSet.has(lower)) continue;
      const textOrigin: ModCoverageEvidence['textOrigin'] = inputLines.includes(line) ? 'input' : 'effective';
      if (isConsumedLocalItemLine(line, item, build.game, allowBonded, build.level)) {
        if (allowBonded && /^Bonded\s*:/i.test(normalizeStatLineToEn(line))) {
          recordLine(isFlask ? 'flask' : 'item', source, line, {
            evidenceOnly: true,
            route: 'context-limited',
            reason: 'local-resolution-not-line-proof',
            allowBonded,
            textOrigin,
          });
          continue;
        }
        recordLine(isFlask ? 'flask' : 'item', source, line, {
          preParsed: true,
          route: 'local',
          reason: 'local-resolution-not-line-proof',
          allowBonded,
          textOrigin,
        });
        continue;
      }
      recordLine(isFlask ? 'flask' : 'item', source, line, {
        evidenceOnly: true,
        route: 'context-limited',
        reason: 'item-resolution-transformed',
        allowBonded,
        textOrigin,
      });
    }

    const isOffHandSlot = isOffHandWeaponSlot(slot);
    const isMainHandSlot = isMainHandWeaponSlot(slot);
    const activeGlobalEntries: Array<{ text: string; original: string; textOrigin: ModCoverageEvidence['textOrigin'] }> = [];
    for (const original of globalLines) {
      const textOrigin: ModCoverageEvidence['textOrigin'] = inputLines.includes(original) ? 'input' : 'effective';
      const expandedGlobals = expandPerPlayerLevelMods(
        expandPerSocketFilledMods([original], filledSockets),
        build.level,
      );
      for (const line of expandedGlobals) {
        const clean = line.replace(/\{[^}]*\}/g, '').trim();
        if (OFF_HAND_CLAUSE_RE.test(clean) && !isOffHandSlot) {
          recordLine(isFlask ? 'flask' : 'item', source, line, {
            evidenceOnly: true,
            route: 'inactive',
            reason: 'wrong-hand-slot',
            allowBonded,
            original,
            textOrigin,
          });
          continue;
        }
        if (MAIN_HAND_CLAUSE_RE.test(clean) && !isMainHandSlot) {
          recordLine(isFlask ? 'flask' : 'item', source, line, {
            evidenceOnly: true,
            route: 'inactive',
            reason: 'wrong-hand-slot',
            allowBonded,
            original,
            textOrigin,
          });
          continue;
        }
        const handStripped = line.replace(HAND_SLOT_SUFFIX_RE, '').trim();
        activeGlobalEntries.push({ text: handStripped, original, textOrigin });
      }
    }
    recordLineSequence(isFlask ? 'flask' : 'item', source, activeGlobalEntries, { allowBonded });
  }

  // 3. Socketed Jewels
  for (const [index, jewel] of allJewelItems.entries()) {
    const sockets = Object.entries(build.tree.socketedJewels ?? {}).filter(([, id]) => id === jewel.id).map(([id]) => id).sort();
    // The setup exposes item occurrences, not per-socket scaling provenance.
    // Keep occurrences distinct even if an imported build reuses an item ID.
    sourceId = `jewel:${sockets.join(',') || 'unresolved'}:${index}:${jewel.id}`;
    const source = jewel.name || jewel.baseName || 'Jewel';
    recordLineSequence(
      'jewel',
      source,
      splitStatLines([...jewel.implicits, ...jewel.explicits]).map((text) => ({ text })),
    );
  }

  // 4. Custom Configuration Modifiers
  if (build.config.customMods?.trim()) {
    sourceId = 'custom';
    const customEntries = splitStatLines([build.config.customMods])
      .filter((line) => !line.startsWith('#') && !line.startsWith('//'))
      .map((text) => ({ text }));
    recordLineSequence('custom', 'Custom Config', customEntries);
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

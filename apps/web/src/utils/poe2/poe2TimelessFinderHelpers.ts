import {
  getWeaponSetNodeIds,
  stripItemModTags,
  stripPoe2ClientKeyMarkup,
  type Build,
  type Item,
  type ItemModLine,
  type Locale,
  type PassiveTreeData,
  type TimelessJewelDataset,
} from '@webpob/core';
import {
  buildPoe2TimelessJewelItemText,
  extractActiveItemRawLines,
  extractPoe2DesecratedOverrideNames,
  getPoe2TimelessTreeSolverData,
  listPoe2TimelessFinderJewels,
  listPoe2TimelessJewelSockets,
  parseTimelessJewel,
  poe2TimelessJewelKeyFromType,
  resolveRawItemVariantSelection,
  shouldIncludeRawVariantLine,
  type Poe2SearchableTimelessMod,
  type Poe2TimelessFinderJewel,
  type Poe2TimelessFinderJewelId,
  type Poe2TimelessFinderSocket,
  type Poe2TimelessSeedMatch,
} from '@webpob/calc';
import { interpolateModRanges, parseItemText } from '@webpob/codec';
import { getTimelessJewelData, getTreeForGame } from '@webpob/data';
import { localizeText, matchClientKeyValueHeader, normalizeStatLineToPoe2En, toSimplifiedZh, uiText } from '@webpob/i18n';
import {
  allocateAndSocketJewelInBuild,
  computeJewelSocketPointCost,
  normalizeActiveBuildSets,
  resolveReusableSocketJewelId,
} from '../itemBuildTransition';
import { findJewelSocketNearestLandmark, formatJewelSocketLandmarkLabel } from '../jewelSocketDiscovery';
import { canSocketPoe2JewelInNode } from './poe2JewelSockets';
import { matchPoe2TimelessDesecratedPassiveGrant } from './poe2ConqueredNotables';

export interface Poe2TimelessFinderSocketOption extends Poe2TimelessFinderSocket {
  pointsToAllocate: number;
  nearestLandmarkName?: string;
}

export type Poe2SocketFilterMode = 'all' | 'allocated' | 'nearby';

export interface FilteredPoe2FinderSocketOption {
  option: Poe2TimelessFinderSocketOption;
  matchedNotableName?: string;
}

export function filterPoe2FinderSocketOptions(
  sockets: readonly Poe2TimelessFinderSocketOption[],
  query: string,
  mode: Poe2SocketFilterMode,
  tree: PassiveTreeData | null,
  locale: Locale,
  dataset?: TimelessJewelDataset | null,
): FilteredPoe2FinderSocketOption[] {
  const modeFiltered = sockets.filter(option => {
    if (mode === 'allocated') return option.allocated;
    if (mode === 'nearby') return option.allocated || option.pointsToAllocate <= 8;
    return true;
  });
  const tokens = toSimplifiedZh(query.trim())
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (!tokens.length) {
    return modeFiltered.map(option => ({ option }));
  }
  const solverSockets = tree ? getPoe2TimelessTreeSolverData(tree.version, dataset)?.sockets : undefined;
  const results: FilteredPoe2FinderSocketOption[] = [];
  for (const option of modeFiltered) {
    const baseHaystack = toSimplifiedZh(
      `#${option.nodeId} ${option.nodeId} ${option.label} ${option.nearestLandmarkName ?? ''} ${
        option.allocated ? 'allocated 已点亮 已分配' : ''
      }`,
    ).toLowerCase();
    const candidateIds = solverSockets?.[String(option.nodeId)]?.candidates ?? [];
    let matchedNotableName: string | undefined;
    let allTokensMatched = true;
    for (const token of tokens) {
      const hashIdMatch = /^#(\d+)$/.exec(token);
      if (hashIdMatch) {
        if (!String(option.nodeId).includes(hashIdMatch[1]!)) {
          allTokensMatched = false;
          break;
        }
        continue;
      }
      const bareToken = token.startsWith('#') ? token.slice(1) : token;
      if (baseHaystack.includes(token) || (bareToken && baseHaystack.includes(bareToken))) continue;
      let foundNotable: string | undefined;
      if (tree) {
        for (const nodeId of candidateIds) {
          const node = tree.nodes[nodeId];
          if (!node) continue;
          const nodeHaystack = toSimplifiedZh(
            `${node.name.en} ${node.name.zh ?? ''} ${node.name.zhTw ?? ''}`,
          ).toLowerCase();
          if (nodeHaystack.includes(token)) {
            foundNotable = localizeText(node.name, locale);
            break;
          }
        }
      }
      if (!foundNotable) {
        allTokensMatched = false;
        break;
      }
      if (!matchedNotableName) matchedNotableName = foundNotable;
    }
    if (allTokensMatched) {
      results.push(matchedNotableName ? { option, matchedNotableName } : { option });
    }
  }
  return results;
}

export interface ParsedPoe2TimelessJewelPaste {
  jewelKey: Poe2TimelessFinderJewelId;
  conqueror: string;
  seed: number;
  desecratedOverrideNames: string[];
  desecratedPassiveGrants: string[];
}

export const POE2_TIMELESS_CONQUERED_GRANT = /^Conquered (?:(Attribute|Small|Notable)\s+)?Passive Skills also grant\s+(.+)$/i;

export function normalizePoe2TimelessGrantLine(line: string): string {
  const clean = stripPoe2ClientKeyMarkup(stripItemModTags(interpolateModRanges(line)))
    .replace(/^【(?:渎灵|瀆靈|亵渎|褻瀆)】\s*/, '').trim();
  return normalizeStatLineToPoe2En(clean, { target: 'import' });
}

export function poe2TimelessModProvenance(mod: ItemModLine): string[] {
  const flags = ['crafted', 'fractured', 'mutated', 'veiled', 'unscalable', 'desecrated'] as const;
  const tags = flags.filter(flag => mod[flag]).map(flag => '{' + flag + '}');
  if (mod.bucket === 'enchant' || mod.bucket === 'rune') tags.push('{' + mod.bucket + '}');
  const range = (mod as ItemModLine & { corruptionSource?: { range?: number | number[] } }).corruptionSource?.range;
  if (range !== undefined) tags.push('{range:' + range + '}');
  return tags;
}

export const POE2_TIMELESS_SELECTOR_TAGS = /\{(?:variant|group|version|base|disabled)(?::[^}]*)?\}/gi;
const finderGrantTags = /\{(?:crafted|fractured|mutated|veiled|unscalable|enchant|range:[^}]+)\}/gi;
const grantTags = (line: string) => (line.match(finderGrantTags) ?? []).map(tag => tag.toLowerCase().replace(/\s+/g, ''));
const selectorKey = (line: string) => (line.match(POE2_TIMELESS_SELECTOR_TAGS) ?? []).map(tag => tag.replace(/\s+/g, '').toLowerCase()).sort().join('');

export function extractPoe2TimelessDesecratedPassiveGrantsRaw(item: Item): string[] {
  const selection = resolveRawItemVariantSelection(item);
  const bodyKey = (line: string) => normalizePoe2TimelessGrantLine(line).toLowerCase().replace(/\s+/g, ' ').trim();
  const records = (item.modLines ?? [])
    .filter(mod => shouldIncludeRawVariantLine(mod.line, selection))
    .map(mod => ({
      body: bodyKey(mod.line),
      selectors: selectorKey(mod.line),
      tags: [...new Set([...grantTags(mod.line), ...poe2TimelessModProvenance(mod).filter(tag => tag !== '{desecrated}' && tag !== '{rune}')])],
    }));
  const grants: string[] = [];
  for (const line of extractActiveItemRawLines(item)) {
    const matched = matchPoe2TimelessDesecratedPassiveGrant(interpolateModRanges(line));
    const bodies = matched
      ? [matched.grant.en.replace('{0}', String(matched.value))]
      : normalizePoe2TimelessGrantLine(line).split(/\r?\n/).map(part => part.trim()).filter(part => POE2_TIMELESS_CONQUERED_GRANT.test(part));
    if (!bodies.length) continue;

    const inline = grantTags(line);
    const body = bodyKey(line);
    const selectors = selectorKey(line);
    const comparableTags = inline.filter(tag => !tag.startsWith('{range:'));
    const candidates = records.filter(record => record.body === body &&
      comparableTags.every(tag => record.tags.includes(tag)) &&
      (!record.selectors || !selectors || record.selectors === selectors));
    const record = candidates.find(entry => selectors && entry.selectors === selectors)
      ?? candidates.find(entry => comparableTags.length === entry.tags.filter(tag => !tag.startsWith('{range:')).length)
      ?? candidates[0];
    if (record) records.splice(records.indexOf(record), 1);
    const tags = [...new Set([...inline, ...(record?.tags ?? [])])].sort().join('');
    for (const canonicalBody of bodies) {
      grants.push(tags + canonicalBody);
    }
  }
  return grants;
}

export function extractPoe2TimelessDesecratedPassiveGrants(item: Item): string[] {
  const seen = new Set<string>();
  return extractPoe2TimelessDesecratedPassiveGrantsRaw(item).filter(grant => {
    const key = grant.toLowerCase().replace(/\s+/g, ' ');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export interface DetectedEquippedPoe2TimelessJewel extends ParsedPoe2TimelessJewelPaste {
  socketNodeId: number;
}

export interface Poe2TimelessRadiusNotable {
  nodeId: number;
  name: string;
  allocated: boolean;
}

export type Poe2TimelessFinderMode = 'best_dps' | 'best_ehp' | 'effects' | 'exact';

export type Poe2TimelessSearchGuardResult =
  | { allowed: true; effectiveMinTotalWeight: number; overriddenMinimum?: number }
  | { allowed: false; reason: 'missing_desired_mods' | 'no_positive_weight_for_minimum' | 'missing_exact_seed' };

export interface Poe2TimelessMatchedSummaryPill {
  passiveId: string;
  displayName: string;
  count: number;
  statLines: string[];
  icon?: string;
  requested: boolean;
}

export function resolveInitialPoe2FinderMode(initialExactSeed?: number): Poe2TimelessFinderMode {
  return initialExactSeed !== undefined ? 'exact' : 'effects';
}

export function parsePoe2TimelessJewelPaste(
  rawText: string,
  dataset?: TimelessJewelDataset | null,
): ParsedPoe2TimelessJewelPaste | null {
  const item = parseItemText(rawText, 'poe2-timeless-paste', 'poe2');
  if (!item || item.rarity !== 'UNIQUE') return null;
  const parsed = parseTimelessJewel(item, 'poe2');
  if (!parsed) return null;
  const jewelKey = poe2TimelessJewelKeyFromType(parsed.jewelType);
  if (!jewelKey) return null;
  // Heroic Tragedy shares seed lines with PoE 1. Its PoE 2 clipboard radius is Very Large.
  if (jewelKey === 'heroicTragedy' && rawText.split(/\r?\n/).some(line => {
    const header = matchClientKeyValueHeader(line);
    return header?.key === 'radius' && /^(?:Large|大型?|大範圍|大范围)$/i.test(header.value.trim());
  })) return null;

  const data = dataset === undefined ? getTimelessJewelData('poe2') : dataset;
  const jewel = listPoe2TimelessFinderJewels('en', data ?? {}).find(entry => entry.id === jewelKey);
  if (!jewel || parsed.seed < jewel.minSeed || parsed.seed > jewel.maxSeed) return null;
  const conqueror = jewel.conquerors.find(entry => entry.id === parsed.conqueror);
  if (!conqueror) return null;

  return {
    jewelKey,
    conqueror: conqueror.id,
    seed: parsed.seed,
    desecratedOverrideNames: jewelKey === 'undyingHate' ? extractPoe2DesecratedOverrideNames(item) : [],
    desecratedPassiveGrants: jewelKey === 'undyingHate' ? extractPoe2TimelessDesecratedPassiveGrants(item) : [],
  };
}

export function summarizePoe2TimelessMatchedEffects(
  match: Pick<Poe2TimelessSeedMatch, 'matchedCounts'>,
  mods: readonly Poe2SearchableTimelessMod[],
  requestedPassiveIds: readonly string[],
): Poe2TimelessMatchedSummaryPill[] {
  const modById = new Map(mods.map(mod => [mod.id, mod]));
  const requestedSet = new Set(requestedPassiveIds);
  const pills: Poe2TimelessMatchedSummaryPill[] = [];

  for (const [passiveId, count] of Object.entries(match.matchedCounts)) {
    if (!Number.isFinite(count) || count <= 0) continue;
    if (requestedSet.size > 0 && !requestedSet.has(passiveId)) continue;
    const mod = modById.get(passiveId);
    if (!mod) continue;
    pills.push({
      passiveId,
      displayName: mod.displayName,
      count,
      statLines: mod.statLines,
      ...(mod.icon ? { icon: mod.icon } : {}),
      requested: requestedSet.has(passiveId),
    });
  }

  return pills.sort(
    (a, b) =>
      Number(b.requested) - Number(a.requested) ||
      b.count - a.count ||
      a.displayName.localeCompare(b.displayName),
  );
}

export function getPoe2ActiveAllocatedNodeSet(build: Build): Set<number> {
  return new Set<number>([
    ...build.tree.allocatedNodeIds,
    ...getWeaponSetNodeIds(build.tree, build.activeWeaponSet),
  ]);
}

export function listPoe2FinderSocketOptions(
  build: Build,
  tree: PassiveTreeData,
  locale: Locale,
  dataset?: TimelessJewelDataset | null,
): Poe2TimelessFinderSocketOption[] {
  if (build.game !== 'poe2' || tree.game !== 'poe2') return [];
  const allocated = getPoe2ActiveAllocatedNodeSet(build);
  const rawSockets = listPoe2TimelessJewelSockets(tree, allocated, build.tree.socketedJewels, locale, dataset);
  const ptsWord = uiText(locale, '点', 'pts', '點');
  const notablesWord = uiText(locale, '核心天赋', 'notables', '核心天賦');
  const allocWord = uiText(locale, '已点亮', 'Allocated', '已點亮');

  return rawSockets.flatMap(entry => {
    const cost = computeJewelSocketPointCost(build, entry.nodeId, tree);
    if (cost.points === null) return [];
    const landmark = findJewelSocketNearestLandmark(tree, entry.nodeId, locale) ?? entry.nearbyKeystoneName;
    const baseLabel = formatJewelSocketLandmarkLabel(`#${entry.nodeId}`, landmark, locale);
    const statusPart =
      cost.points > 0
        ? ` · +${cost.points} ${ptsWord}`
        : entry.allocated
          ? ` · ${allocWord}`
          : '';
    return [
      {
        ...entry,
        pointsToAllocate: cost.points,
        ...(landmark ? { nearestLandmarkName: landmark } : {}),
        label: `${baseLabel}${statusPart} (${entry.allocatedNotableCount}/${entry.totalNotableCount} ${notablesWord})`,
      },
    ];
  });
}

export function choosePoe2TimelessFinderSocket(
  sockets: readonly Poe2TimelessFinderSocketOption[],
  requestedSocketId?: number,
): { socketNodeId: number; scope: 'allocated' | 'all_in_radius' } | null {
  const selected =
    sockets.find(entry => entry.nodeId === requestedSocketId) ??
    [...sockets].sort(
      (a, b) =>
        Number(b.allocated) - Number(a.allocated) ||
        b.allocatedNotableCount - a.allocatedNotableCount ||
        a.pointsToAllocate - b.pointsToAllocate ||
        a.nodeId - b.nodeId,
    )[0];
  if (!selected) return null;
  return {
    socketNodeId: selected.nodeId,
    scope: selected.allocatedNotableCount > 0 ? 'allocated' : 'all_in_radius',
  };
}

export function detectEquippedPoe2TimelessJewel(
  build: Build,
  sockets: readonly Pick<Poe2TimelessFinderSocket, 'nodeId' | 'allocated'>[],
  requestedSocketId?: number,
): DetectedEquippedPoe2TimelessJewel | null {
  if (build.game !== 'poe2') return null;
  const requested = sockets.find(s => s.nodeId === requestedSocketId);
  const candidates = requested
    ? [requested]
    : [...sockets].sort((a, b) => Number(b.allocated) - Number(a.allocated) || a.nodeId - b.nodeId);

  for (const socket of candidates) {
    const itemId = build.tree.socketedJewels?.[socket.nodeId];
    const item = itemId ? build.items[itemId] : undefined;
    if (!item) continue;
    const parsed = parseTimelessJewel(item, 'poe2');
    if (!parsed) continue;
    const jewelKey = poe2TimelessJewelKeyFromType(parsed.jewelType);
    if (!jewelKey) continue;
    const desecratedOverrideNames =
      jewelKey === 'undyingHate' ? extractPoe2DesecratedOverrideNames(item) : [];
    return {
      socketNodeId: socket.nodeId,
      jewelKey,
      conqueror: parsed.conqueror,
      seed: parsed.seed,
      desecratedOverrideNames,
      desecratedPassiveGrants: jewelKey === 'undyingHate' ? extractPoe2TimelessDesecratedPassiveGrants(item) : [],
    };
  }
  return null;
}

export function listPoe2TimelessRadiusNotables(
  tree: PassiveTreeData,
  socketNodeId: number,
  allocatedNodeIds: ReadonlySet<number>,
  locale: Locale,
  dataset?: TimelessJewelDataset | null,
): Poe2TimelessRadiusNotable[] {
  const data = dataset !== undefined ? dataset : getTimelessJewelData('poe2');
  const solverData = getPoe2TimelessTreeSolverData(tree.version, data);
  const meta = solverData?.sockets[String(socketNodeId)];
  if (!meta) return [];

  return meta.candidates
    .flatMap(nodeId => {
      const node = tree.nodes[nodeId];
      if (!node) return [];
      return [
        {
          nodeId,
          name: localizeText(node.name, locale),
          allocated: allocatedNodeIds.has(nodeId),
        },
      ];
    })
    .sort((a, b) => Number(b.allocated) - Number(a.allocated) || a.name.localeCompare(b.name, locale) || a.nodeId - b.nodeId);
}

export function evaluatePoe2TimelessSearchGuard(params: {
  mode?: Poe2TimelessFinderMode;
  jewelKey: Poe2TimelessFinderJewelId;
  desired: ReadonlyArray<{ passiveId: string; weight: number; minCount: number }>;
  minimum: number;
  exactSeed: string;
  desecratedOverrideNames?: readonly string[];
  requireDesecratedOverrideOnTarget?: boolean;
}): Poe2TimelessSearchGuardResult {
  if (params.mode === 'best_dps' || params.mode === 'best_ehp') {
    return { allowed: true, effectiveMinTotalWeight: -Infinity };
  }
  const safeMin = Number.isFinite(params.minimum) ? params.minimum : 0;
  if (params.mode === 'exact') {
    if (!params.exactSeed.trim()) {
      return { allowed: false, reason: 'missing_exact_seed' };
    }
    if (!params.desired.length && safeMin > 0) {
      return { allowed: true, effectiveMinTotalWeight: 0, overriddenMinimum: safeMin };
    }
    return { allowed: true, effectiveMinTotalWeight: safeMin };
  }
  if (params.mode !== 'effects' && params.exactSeed.trim()) {
    if (!params.desired.length && safeMin > 0) {
      return { allowed: true, effectiveMinTotalWeight: 0, overriddenMinimum: safeMin };
    }
    return { allowed: true, effectiveMinTotalWeight: safeMin };
  }
  const hasOverrideTargetFilter =
    params.jewelKey === 'undyingHate' &&
    Boolean(params.requireDesecratedOverrideOnTarget) &&
    Boolean(params.desecratedOverrideNames?.some(name => name.trim().length > 0));

  if (!params.desired.length) {
    if (hasOverrideTargetFilter) {
      return safeMin > 0
        ? { allowed: false, reason: 'no_positive_weight_for_minimum' }
        : { allowed: true, effectiveMinTotalWeight: safeMin };
    }
    return { allowed: false, reason: 'missing_desired_mods' };
  }
  if (safeMin > 0 && !params.desired.some(mod => Number.isFinite(mod.weight) && mod.weight > 0)) {
    return { allowed: false, reason: 'no_positive_weight_for_minimum' };
  }
  return { allowed: true, effectiveMinTotalWeight: safeMin };
}

export function canApplyExactPoe2TimelessSeed(
  jewel: Poe2TimelessFinderJewel | undefined,
  conqueror: string,
  exactSeed: string,
): boolean {
  const trimmed = exactSeed.trim();
  if (!jewel || !/^\d+$/.test(trimmed)) return false;
  if (!conqueror || conqueror === 'any') return false;
  if (!jewel.conquerors.some(c => c.id === conqueror)) return false;
  const seed = Number(trimmed);
  return Number.isInteger(seed) && seed >= jewel.minSeed && seed <= jewel.maxSeed;
}

export function filterPoe2TimelessMods(
  mods: readonly Poe2SearchableTimelessMod[],
  rawQuery: string,
): Poe2SearchableTimelessMod[] {
  const tokens = toSimplifiedZh(rawQuery.trim())
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (!tokens.length) return [...mods];
  return mods.filter(mod => tokens.every(token => mod.searchText.includes(token)));
}

type Poe2FinderItemParams = {
  jewelKey: Poe2TimelessFinderJewelId;
  seed: number;
  conqueror: string;
  desecratedOverrideNames?: readonly string[];
  desecratedPassiveGrants?: readonly string[];
  id?: string;
  dataset?: TimelessJewelDataset | null;
};

export function buildPoe2FinderItemText(params: Poe2FinderItemParams): string {
  return buildPoe2TimelessJewelItemText(params);
}

export function createPoe2TimelessJewelItem(params: Poe2FinderItemParams): Item {
  const itemId = params.id ?? `poe2-timeless-${params.jewelKey}-${params.seed}`;
  const rawText = buildPoe2FinderItemText(params);
  const parsed = parseItemText(rawText, itemId, 'poe2');
  if (!parsed) {
    throw new Error('Unable to build PoE 2 Timeless Jewel item');
  }
  const isUndying = params.jewelKey === 'undyingHate';
  return {
    ...parsed,
    id: itemId,
    name: isUndying ? 'Undying Hate' : 'Heroic Tragedy',
    nameZh: isUndying ? '不朽之恨' : '英雄的悲歌',
    nameZhTw: isUndying ? '不朽恨意' : '英雄悲劇',
    baseName: 'Timeless Jewel',
    baseNameZh: '永恒珠宝',
    baseNameZhTw: '永恆珠寶',
  };
}

const STANDARD_POE2_TIMELESS_LINE_PATTERNS: readonly RegExp[] = [
  /^Limited to\s*[:：]\s*1\s+Historic$/i,
  /^Remembrancing \d+ songworthy deeds by the line of (?:Vorana|Medved|Olroth)$/i,
  /^Glorifying the defilement of \d+ souls in tribute to (?:Amanamu|Kulemak|Kurgal|Tecrod|Ulaman)$/i,
  /^Honouring \d+ souls desecrated in the name of (?:Amanamu|Kulemak|Kurgal|Tecrod|Ulaman)$/i,
  /^Passives in radius are Conquered by the (?:Kalguur|Abyss(?:als)?)$/i,
  /^One Conquered Notable Passive Skill becomes .+$/i,
  /^Historic$/i,
];

export const POE2_TIMELESS_VARIANT_HEADER = /^(?:(?:Selected\s+)?(?:Variant(?:\s+Group)?|Alt\s+Variant(?:\s*(?:Two|Three|Four|Five|\d+))?|Version|Base\s+Variant)|Has\s+Alt\s+Variant(?:\s*(?:Two|Three|Four|Five|\d+))?|Allow\s+Duplicate\s+Variants)\s*[:：]/i;
const timelessMetadataTag = /\{(?:variant|group|version|base|disabled|crafted|fractured|mutated|veiled|unscalable|enchant|range)(?::[^}]*)?\}/i;
const timelessRawHeader = /^(?:Undying Hate|Heroic Tragedy|Timeless Jewel|Historic|史[实實]|-{4,})$/i;
const timelessRawHeaderKeys = new Set(['itemClass', 'rarity', 'radius', 'limitedTo', 'implicits', 'itemLevel', 'quality', 'levelReq', 'baseTypeId']);

function hasCustomPoe2TimelessMetadata(item: Item): boolean {
  if (item.corrupted || item.implicits.length > 0) return true;
  if (item.variant !== undefined || item.selectedVariant !== undefined || Boolean(item.variantAlts?.length) ||
    (item as Item & { variantAlt?: number }).variantAlt !== undefined) return true;
  if (item.explicits.length === 0 && Boolean(item.rawText?.trim())) return true;
  if (item.modLines?.some(mod => mod.bucket !== 'explicit' || mod.crafted || mod.fractured || mod.mutated || mod.veiled || mod.unscalable)) return true;

  const rawLines = item.rawText?.split(/\r?\n/).map(line => line.trim()) ?? [];
  if (rawLines.some(line => POE2_TIMELESS_VARIANT_HEADER.test(line) || timelessMetadataTag.test(line) ||
    /^(?:Corrupted|Mirrored|Split|已腐化|已汙染|已污染)\s*$/i.test(line))) return true;
  const titles = new Set([item.name, item.nameZh, item.nameZhTw, item.baseName, item.baseNameZh, item.baseNameZhTw]);
  const lines = [
    ...item.explicits, ...item.implicits, ...(item.modLines ?? []).map(mod => mod.line),
    ...rawLines.filter(line => !timelessRawHeader.test(line) && !titles.has(line) &&
      !timelessRawHeaderKeys.has(matchClientKeyValueHeader(line)?.key ?? '')),
  ];
  return lines.some(entry => entry.split(/\r?\n/).some(line => {
    if (timelessMetadataTag.test(line)) return true;
    const clean = normalizePoe2TimelessGrantLine(line).trim().replace(/(\d),(?=\d{3}\b)/g, '$1');
    return clean.split(/\r?\n/).some(part =>
      part.trim() && !STANDARD_POE2_TIMELESS_LINE_PATTERNS.some(pattern => pattern.test(part.trim())));
  }));
}

function sameModifierList(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((name, index) => name.trim().toLowerCase() === b[index]!.trim().toLowerCase());
}

export function equipPoe2TimelessFinderItem(
  build: Build,
  socketNodeId: number,
  item: Item,
  dataset?: TimelessJewelDataset | null,
  treeOverride?: PassiveTreeData,
): Build {
  if (build.game !== 'poe2') {
    throw new RangeError('PoE 2 Timeless Jewel equip requires a PoE 2 build');
  }
  const tree = treeOverride ?? getTreeForGame('poe2', build.tree.treeVersion);
  const socket = tree.nodes[socketNodeId];
  if (!socket || socket.kind !== 'jewel' || socket.ascendancyId || !canSocketPoe2JewelInNode(socketNodeId, item, tree)) {
    throw new RangeError('Invalid PoE 2 Timeless Jewel socket');
  }
  const data = dataset !== undefined ? dataset : getTimelessJewelData('poe2');
  const currentId = build.tree.socketedJewels?.[socketNodeId];
  const current = currentId ? build.items[currentId] : undefined;
  const currentParsed = current ? parseTimelessJewel(current, 'poe2') : null;
  const incomingParsed = parseTimelessJewel(item, 'poe2');

  let replacement = item;
  if (current && currentParsed && incomingParsed && currentParsed.jewelType === incomingParsed.jewelType) {
    const unchanged =
      currentParsed.conqueror.toLowerCase() === incomingParsed.conqueror.toLowerCase() &&
      currentParsed.seed === incomingParsed.seed &&
      sameModifierList(extractPoe2DesecratedOverrideNames(current), extractPoe2DesecratedOverrideNames(item)) &&
      sameModifierList(extractPoe2TimelessDesecratedPassiveGrantsRaw(current).sort(), extractPoe2TimelessDesecratedPassiveGrantsRaw(item).sort());
    if (unchanged) {
      const id = resolveReusableSocketJewelId(build, socketNodeId, 'poe2-timeless');
      replacement = { ...current, id };
    } else if (hasCustomPoe2TimelessMetadata(current)) {
      // Preserve imported corrupted/implicit/custom jewels safely in Build Stash by giving the trial jewel a fresh ID.
      replacement = { ...item, id: `poe2-timeless-${crypto.randomUUID()}` };
    } else {
      const id = resolveReusableSocketJewelId(build, socketNodeId, 'poe2-timeless');
      replacement = { ...item, id };
    }
  } else if (current || build.items[item.id]) {
    replacement = { ...item, id: `poe2-timeless-${crypto.randomUUID()}` };
  }

  const next = allocateAndSocketJewelInBuild(build, socketNodeId, replacement, tree, data);
  if (next === build) {
    throw new RangeError('Unreachable PoE 2 Timeless Jewel socket');
  }
  return normalizeActiveBuildSets(next);
}

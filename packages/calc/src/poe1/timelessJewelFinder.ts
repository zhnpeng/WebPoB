import type { Locale, PassiveNode, PassiveTreeData } from '@webpob/core';
import { getTimelessJewelData, getTimelessLutBuffer } from '@webpob/data';
import { localizeStatLine, localizeText, t, type MessageKey } from '@webpob/i18n';
import { createBinaryDatasetTimelessLutLookup, getTimelessAscendancyNodes, indexTimelessShard, resolveTimelessZorathPath,
  visitTimelessAbyssSeed, type TimelessShardIndex } from '../timelessAndTattooRuntime.js';

export type SearchableTimelessJewelKey = 'gloriousVanity' | 'lethalPride' | 'brutalRestraint' | 'militantFaith' | 'elegantHubris' | 'heroicTragedy'
  | 'festeringVengeance' | 'extinguishingGrasp' | 'balefulDominion' | 'destructiveAspiration' | 'reclaimedMalevolence';
export type TimelessFinderJewelId = SearchableTimelessJewelKey;
interface LegionPassive { id: string; dn: string; sd: string[]; ks?: boolean; kind?: 'addition' | 'replace' }
interface JewelLut { name: string; file?: string; storage?: string; shardTemplate?: string; socketIds?: number[]; ascendancyShard?: string; regionShardTemplate?: string;
  minSeed: number; maxSeed: number; seedStep: number; numSeeds: number; numNodes: number; localToGlobal: Record<string, number> }
interface Conqueror { jewel: string; conqueror: string; name: string; stats: string[]; legacy?: boolean }
interface FinderDataset { radius: number; reachableNodeIds: number[]; legionPassives: Record<string, LegionPassive>; jewels: Record<SearchableTimelessJewelKey, JewelLut>; conquerorKeystones: Conqueror[];
  zorathNodeRegions: Record<string, number>; devotionVariants: Array<{ id: number; label: string; statLine: string; tradeStatId: string; legacy?: boolean }>;
  abyssAscendancyNotables: Array<{ id: string; globalId: number; name: string; stats: string[] }> }
export interface TimelessFinderConqueror { id: string; name: string; keystoneName: string; stats: string[] }
export interface TimelessFinderJewel {
  id: TimelessFinderJewelId; name: string; minSeed: number; maxSeed: number; seedStep: number;
  lutFile?: string; supportsSeedSearch: boolean; unsupportedReason?: string; conquerors: TimelessFinderConqueror[];
}
export interface TimelessFinderSocket {
  nodeId: number; label: string; allocated: boolean; socketedItemId?: string;
  nearbyKeystoneName?: string; allocatedNotableCount: number; totalNotableCount: number;
}
export interface SearchableTimelessMod {
  id: number; rawId: string; tier?: 'notable' | 'small' | 'pseudo'; mode: 'add' | 'replace'; displayName: string; statLines: string[]; searchText: string;
}
export interface TimelessSeedSearchParams {
  tree: PassiveTreeData; allocatedNodeIds: ReadonlySet<number> | number[]; socketNodeId: number;
  jewelKey: SearchableTimelessJewelKey; conqueror?: string; scope: 'allocated' | 'all_in_radius';
  /** Optional explicit subset of target passive node IDs (e.g. Thread of Hope ring + manual checkboxes). */
  selectedNodeIds?: readonly number[];
  /** Missing minCount means zero; weights rank preferences without requiring each modifier. */
  desiredMods: ReadonlyArray<{ modId: number; weight: number; minCount?: number }>;
  minTotalWeight?: number; exactSeed?: number; limit?: number; locale?: Locale;
  classId?: string; ascendancyId?: string; requiredAscendancyNotableId?: number | string;
}
export interface TimelessSeedMatch {
  seed: number; totalScore: number; matchedCounts: Record<number, number>;
  totalMatchedNotables: number; allocatedMatchedNotables: number;
  notableChanges: Array<{ nodeId: number; nodeName: string; nodeKind?: 'notable' | 'small'; allocated: boolean; mode: 'add' | 'replace'; replacementName?: string; stats: string[]; matchedModId?: number }>;
  keystoneReplaces?: Array<{ targetKeystoneNodeId: number; targetKeystoneName: string; newKeystoneName: string; stats: string[] }>;
  keystoneReplace?: { targetKeystoneNodeId: number; targetKeystoneName: string; newKeystoneName: string; stats: string[] };
}

const KEYS: TimelessFinderJewelId[] = ['lethalPride', 'brutalRestraint', 'militantFaith', 'elegantHubris', 'heroicTragedy', 'gloriousVanity'];
KEYS.push('festeringVengeance', 'extinguishingGrasp', 'balefulDominion', 'destructiveAspiration', 'reclaimedMalevolence');
const EN_NAMES: Record<TimelessFinderJewelId, string> = {
  lethalPride: 'Lethal Pride', brutalRestraint: 'Brutal Restraint', militantFaith: 'Militant Faith',
  elegantHubris: 'Elegant Hubris', heroicTragedy: 'Heroic Tragedy', gloriousVanity: 'Glorious Vanity',
  festeringVengeance: 'Festering Vengeance', extinguishingGrasp: 'Extinguishing Grasp', balefulDominion: 'Baleful Dominion',
  destructiveAspiration: 'Destructive Aspiration', reclaimedMalevolence: 'Reclaimed Malevolence',
};
function dataset(): FinderDataset {
  const data = getTimelessJewelData('poe1') as unknown as FinderDataset | null;
  if (!data?.jewels || !data.reachableNodeIds || !data.legionPassives) throw new Error('Timeless Jewel metadata has not been loaded');
  return data;
}
const message = (locale: Locale, key: string): string => t(locale, `timeless.${key}` as MessageKey);
const mode = (entry: LegionPassive): 'add' | 'replace' => entry.kind === 'replace' ? 'replace' : 'add';
const isNotable = (entry: LegionPassive | undefined): entry is LegionPassive => Boolean(entry && !entry.ks && entry.sd.length && /_notable(?:_|$)/.test(entry.id));
const distance = (a: PassiveNode, b: PassiveNode): number => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
const searchCache = new WeakMap<PassiveTreeData, Map<string, { data: FinderDataset; buffers: WeakRef<Uint8Array>[]; result: TimelessSeedMatch[] }>>();
function conquerorFor(key: TimelessFinderJewelId, requested?: string): Conqueror {
  if (key === 'reclaimedMalevolence' && (!requested || requested.toLowerCase() === 'zorath')) return { jewel: EN_NAMES[key], conqueror: 'Zorath', name: 'Ascendancy Notable', stats: [] };
  const options = dataset().conquerorKeystones.filter(c => c.jewel === EN_NAMES[key] && !c.legacy);
  const chosen = requested ? options.find(c => c.conqueror.toLowerCase() === requested.trim().toLowerCase()) : options[0];
  if (!chosen) throw new RangeError(`Unsupported conqueror for ${EN_NAMES[key]}`);
  return chosen;
}
function localizedConqueror(c: Conqueror, locale: Locale): TimelessFinderConqueror {
  return { id: c.conqueror, name: message(locale, `conqueror.${c.conqueror}`),
    keystoneName: message(locale, `keystone.${c.conqueror}`), stats: c.stats.map(line => localizeStatLine(line, locale)) };
}
export function listTimelessFinderJewels(locale: Locale): TimelessFinderJewel[] {
  const data = dataset();
  return KEYS.map(id => {
    const desc = data.jewels[id];
    return { id, name: message(locale, `jewel.${id}`), minSeed: desc?.minSeed ?? 100, maxSeed: desc?.maxSeed ?? 8000,
      seedStep: desc?.seedStep ?? 1, lutFile: desc?.file, supportsSeedSearch: Boolean(desc),
      ...(desc ? {} : { unsupportedReason: message(locale, 'gloriousVanityExplanation') }),
      conquerors: (id === 'reclaimedMalevolence' ? [conquerorFor(id)] : data.conquerorKeystones.filter(c => c.jewel === EN_NAMES[id] && !c.legacy)).map(c => localizedConqueror(c, locale)) };
  });
}
function inRadius(tree: PassiveTreeData, socket: PassiveNode): PassiveNode[] {
  const data = dataset();
  return data.reachableNodeIds.map(id => tree.nodes[id]).filter((node): node is PassiveNode => Boolean(
    node && node.id < 65536 && node.kind === 'notable' && !node.ascendancyId && distance(node, socket) <= data.radius ** 2));
}
function nearbyKeystones(tree: PassiveTreeData, socket: PassiveNode, allocated: ReadonlySet<number>): PassiveNode[] {
  return Object.values(tree.nodes).filter(n => n.kind === 'keystone' && !n.ascendancyId && n.id < 65536 && distance(n, socket) <= dataset().radius ** 2)
    .sort((a, b) => Number(allocated.has(b.id)) - Number(allocated.has(a.id)) || distance(a, socket) - distance(b, socket) || a.id - b.id);
}
export function listTimelessJewelSockets(tree: PassiveTreeData, allocatedNodeIds: ReadonlySet<number>, socketedJewels?: Record<number, string>, locale: Locale = 'en'): TimelessFinderSocket[] {
  if (tree.game !== 'poe1') return [];
  const keystones = Object.values(tree.nodes).filter(n => n.kind === 'keystone' && !n.ascendancyId && n.id < 65536);
  return Object.values(tree.nodes).filter(n => n.kind === 'jewel' && n.id < 65536 && !n.ascendancyId).flatMap(socket => {
    const nodes = inRadius(tree, socket);
    if (!nodes.length) return [];
    const nearest = keystones.reduce<PassiveNode | undefined>((best, node) => !best || distance(node, socket) < distance(best, socket) ? node : best, undefined);
    const name = nearest ? localizeText(nearest.name, locale) : message(locale, 'passiveTree');
    return [{ nodeId: socket.id, label: `#${socket.id} · ${message(locale, 'near')} ${name} (${nodes.length} ${message(locale, 'notables')})`,
      allocated: allocatedNodeIds.has(socket.id), socketedItemId: socketedJewels?.[socket.id], nearbyKeystoneName: name,
      allocatedNotableCount: nodes.filter(n => allocatedNodeIds.has(n.id)).length, totalNotableCount: nodes.length }];
  }).sort((a, b) => Number(b.allocated) - Number(a.allocated) || (a.nearbyKeystoneName ?? '').localeCompare(b.nearbyKeystoneName ?? '', locale) || a.nodeId - b.nodeId);
}
function modDescription(id: number, entry: LegionPassive, locale: Locale): SearchableTimelessMod {
  const statLines = entry.sd.map(line => localizeStatLine(line, locale));
  const statLinesZhCn = entry.sd.map(line => localizeStatLine(line, 'zh-CN'));
  const statLinesZhTw = entry.sd.map(line => localizeStatLine(line, 'zh-TW'));
  // Descriptive translated stats are clearer than untranslated internal "Add ..." labels.
  const translatedName = localizeStatLine(entry.dn, locale);
  const translatedNameZhCn = localizeStatLine(entry.dn, 'zh-CN');
  const translatedNameZhTw = localizeStatLine(entry.dn, 'zh-TW');
  const displayName = locale === 'en' ? entry.dn.trim() : /[\u3400-\u9fff]/.test(translatedName) ? translatedName : statLines.join(' · ');
  return { id, rawId: entry.id, tier: isNotable(entry) ? 'notable' : 'small', mode: mode(entry), displayName, statLines,
    searchText: [entry.dn, entry.id, ...entry.sd, displayName, translatedNameZhCn, translatedNameZhTw, ...statLines, ...statLinesZhCn, ...statLinesZhTw]
      .join(' ').toLocaleLowerCase(locale) };
}
export function listSearchableTimelessMods(jewelKey: SearchableTimelessJewelKey, locale: Locale): SearchableTimelessMod[] {
  const data = dataset();
  const r2 = data.jewels[jewelKey].storage === 'r2';
  const mods = [...new Set(Object.values(data.jewels[jewelKey].localToGlobal))].flatMap(id => {
    const entry = data.legionPassives[String(id)];
    return entry && !entry.ks && entry.sd.length && (r2 || isNotable(entry)) ? [modDescription(id, entry, locale)] : [];
  });
  mods.sort((a, b) => Number(b.tier === 'notable') - Number(a.tier === 'notable'));
  const pseudo = jewelKey === 'lethalPride' ? [-2, 'totalStrength'] : jewelKey === 'brutalRestraint' ? [-3, 'totalDexterity'] : jewelKey === 'militantFaith' ? [-4, 'totalDevotion'] : null;
  if (pseudo) {
    const key = String(pseudo[1]);
    const label = message(locale, key);
    mods.unshift({
      id: Number(pseudo[0]), rawId: key, tier: 'pseudo', mode: 'add', displayName: label, statLines: [label],
      searchText: [key, message('en', key), message('zh-CN', key), message('zh-TW', key)].join(' ').toLocaleLowerCase(locale),
    });
  }
  return mods;
}
const PRESETS: Partial<Record<SearchableTimelessJewelKey, number[]>> = {
  lethalPride: [44, 40, 41, 64, 62, 63], brutalRestraint: [83, 76, 89, 91, 67, 90],
  militantFaith: [93, 438, 434, 432, 431], elegantHubris: [467, 469, 481, 448, 450, 453],
  heroicTragedy: [507, 511, 509, 499, 512, 505],
  gloriousVanity: [407, 396, 401, 388, 393, 412],
};
function dataStatLines(id: number): string[] { return dataset().legionPassives[String(id)]?.sd ?? []; }
export function getPopularTimelessModPresets(jewelKey: SearchableTimelessJewelKey, locale: Locale): SearchableTimelessMod[] {
  const mods = listSearchableTimelessMods(jewelKey, locale);
  const presets = PRESETS[jewelKey];
  if (presets) return presets.flatMap(id => mods.find(mod => mod.id === id) ?? []);
  const notables = mods.filter(m => m.tier === 'notable');
  const priority = notables.filter(m => /damage|life|resistance|armour|energy[_ ]shield|ascendancy/i.test([m.rawId, ...dataStatLines(m.id)].join(' ')));
  return [...priority, ...notables.filter(m => !priority.includes(m)), ...mods.filter(m => m.tier === 'small')].slice(0, 6);
}

export function resolveTimelessJewelLutFiles(params: { jewelKey: TimelessFinderJewelId; socketNodeId: number; tree?: PassiveTreeData; classId?: string; allocatedNodeIds?: Iterable<number>; requireAllocatedPath?: boolean }): string[] {
  const data = dataset(), desc = data.jewels[params.jewelKey];
  if (desc.file) return [desc.file];
  if (desc.ascendancyShard) {
    const nodes = params.tree ? resolveTimelessZorathPath(params.tree, params.socketNodeId, params.classId, params.allocatedNodeIds, { requireAllocatedPath: params.requireAllocatedPath }) : [];
    const regions = [...new Set(nodes.map(id => data.zorathNodeRegions[String(id)]).filter((r): r is number => r !== undefined && r >= 0))].sort();
    return [`r2:${desc.ascendancyShard}`, ...regions.map(r => `r2:${desc.regionShardTemplate!.replace('{region}', String(r))}`)];
  }
  return desc.socketIds?.includes(params.socketNodeId) && desc.shardTemplate ? [`r2:${desc.shardTemplate.replace('{socketId}', String(params.socketNodeId))}`] : [];
}
export function listMilitantFaithDevotionMods(locale: Locale) {
  return dataset().devotionVariants.map(mod => ({ ...mod, label: locale === 'en' ? mod.label : localizeStatLine(mod.statLine, locale), localizedStatLine: localizeStatLine(mod.statLine, locale) }));
}
export function listZorathAscendancyNotables(locale: Locale) {
  return dataset().abyssAscendancyNotables.map(mod => ({ ...mod, name: message(locale, `abyssAscendancy.${mod.id}`), stats: mod.stats.map(line => localizeStatLine(line, locale)) }));
}

/** Counts are matching nodes, while Total Attribute/Devotion pseudo-mods count points.
 * Variable rolls do not silently change the meaning of Minimum count or Weight. */
export function searchTimelessJewelSeeds(params: TimelessSeedSearchParams): TimelessSeedMatch[] {
  const { tree, jewelKey, socketNodeId, desiredMods, scope } = params;
  if (tree.game !== 'poe1') return [];
  const data = dataset(), desc = data.jewels[jewelKey], locale = params.locale ?? 'en';
  if (!desc) throw new RangeError('Unknown Timeless Jewel');
  const socket = tree.nodes[socketNodeId];
  if (!socket || socket.kind !== 'jewel' || socketNodeId >= 65536 || socket.ascendancyId) return [];
  if (!['allocated', 'all_in_radius'].includes(scope)) throw new RangeError('Invalid search scope');
  const conqueror = localizedConqueror(conquerorFor(jewelKey, params.conqueror === 'any' ? undefined : params.conqueror), locale);
  const allocated = new Set(params.allocatedNodeIds), r2 = desc.storage === 'r2';
  const requireAllocatedZorathPath = scope === 'allocated';
  const files = resolveTimelessJewelLutFiles({ ...params, requireAllocatedPath: requireAllocatedZorathPath });
  if (!files.length) return [];
  const buffers = files.map(file => getTimelessLutBuffer(file));
  if (buffers.some(b => !b)) throw new Error('The Timeless Jewel seed table has not been loaded');
  const selectedList = params.selectedNodeIds ? [...new Set(params.selectedNodeIds)].sort((a, b) => a - b) : null;
  const selectedSet = selectedList ? new Set(selectedList) : null;
  const cacheKey = JSON.stringify([jewelKey, socketNodeId, [...allocated].sort((a, b) => a - b), scope, selectedList, desiredMods, params.minTotalWeight,
    params.exactSeed, params.limit, locale, params.classId, params.ascendancyId, params.requiredAscendancyNotableId, params.conqueror,
    Object.values(tree.nodes).map(n => [n.id, n.x, n.y, n.kind, n.ascendancyId, n.name, n.adjacent])]);
  const cached = searchCache.get(tree)?.get(cacheKey);
  if (cached && cached.data === data && buffers.every((buffer, i) => buffer === cached.buffers[i]?.deref())) return structuredClone(cached.result);
  const shards = r2 ? buffers.map(b => indexTimelessShard(b!)) : [];
  const lut = buffers[0]!;
  const path = jewelKey === 'reclaimedMalevolence'
    ? new Set(resolveTimelessZorathPath(tree, socketNodeId, params.classId, allocated, { requireAllocatedPath: requireAllocatedZorathPath }))
    : undefined;
  const asc = shards.find(s => s.magic === 'ABZA');
  const possible = new Set(r2 ? shards.flatMap(s => s.nodes) : data.reachableNodeIds);
  const nodes = [...possible].map(id => tree.nodes[id]).filter((n): n is PassiveNode => Boolean(n && n.id < 65536 && !['start', 'jewel', 'mastery', 'keystone'].includes(n.kind)
    && (r2 ? true : n.kind === 'notable') && (r2 || distance(n, socket) <= data.radius ** 2)
    && (jewelKey === 'reclaimedMalevolence' ? path!.has(n.id) || Boolean(n.ascendancyId) : !n.ascendancyId)
    // The checkbox list contains notables only. Small passives still follow the search scope.
    && (selectedSet && n.kind !== 'small'
      ? selectedSet.has(n.id) || (jewelKey === 'reclaimedMalevolence' && Boolean(n.ascendancyId))
      : (scope === 'all_in_radius' || allocated.has(n.id) || (jewelKey === 'reclaimedMalevolence' && Boolean(n.ascendancyId))))));
  const nodeSet = new Set(nodes.map(n => n.id)), indices = new Map(data.reachableNodeIds.map((id, i) => [id, i]));
  const globalIds = new Int32Array(256), valid = new Uint8Array(256);
  for (let byte = 0; byte < 256; byte++) {
    const id = desc.localToGlobal[String(byte)] ?? byte; globalIds[byte] = id;
    const entry = data.legionPassives[String(id)]; valid[byte] = Number(entry && !entry.ks && entry.sd.length && (r2 || isNotable(entry)));
  }
  const available = new Set(listSearchableTimelessMods(jewelKey, 'en').map(m => m.id));
  const requested = desiredMods.map(mod => {
    if (!available.has(mod.modId) || !Number.isFinite(mod.weight) || !Number.isInteger(mod.minCount ?? 0) || (mod.minCount ?? 0) < 0) throw new RangeError('Invalid desired modifier');
    return { ...mod, minCount: mod.minCount ?? 0 };
  });
  if (new Set(requested.map(m => m.modId)).size !== requested.length) throw new RangeError('Duplicate desired modifier');
  const weights = new Map(requested.map(m => [m.modId, m.weight]));
  const limit = params.limit ?? 50;
  if (!Number.isInteger(limit) || limit < 0 || !Number.isFinite(params.minTotalWeight ?? 0)) throw new RangeError('Invalid limit or minimum score');
  const exact = params.exactSeed === undefined ? undefined : (params.exactSeed - desc.minSeed) / desc.seedStep;
  if (exact !== undefined && (!Number.isInteger(exact) || exact < 0 || exact >= desc.numSeeds)) return [];
  if (!limit || selectedList?.length === 0) return [];
  const requiredAsc = params.requiredAscendancyNotableId === undefined ? undefined : data.abyssAscendancyNotables.find(n => n.id === params.requiredAscendancyNotableId || n.globalId === Number(params.requiredAscendancyNotableId))?.globalId;
  if (params.requiredAscendancyNotableId !== undefined && (requiredAsc === undefined || !asc || !params.ascendancyId)) return [];
  const pseudoId: number | null = jewelKey === 'lethalPride' ? -2 : jewelKey === 'brutalRestraint' ? -3 : jewelKey === 'militantFaith' ? -4 : null;
  const countPoints = pseudoId !== null && weights.has(pseudoId);
  const matchPoints = pseudoId !== null && (weights.get(pseudoId) ?? 0) > 0;
  let smallPoints = 0;
  if (countPoints || (pseudoId !== null && exact !== undefined)) for (const n of Object.values(tree.nodes)) {
    if (n.kind !== 'small' || n.ascendancyId || n.id >= 65536 || distance(n, socket) > data.radius ** 2) continue;
    // Small-passive pseudo-stat contributions (Total Strength / Dexterity / Devotion) follow `scope`:
    // only `all_in_radius` counts unallocated small passives; `allocated` (including Thread of Hope
    // and per-notable custom subsets) counts strictly allocated small passives so unallocated small
    // nodes never inflate pseudo-stat scores or minCount thresholds.
    if (scope !== 'all_in_radius' && !allocated.has(n.id)) continue;
    const attribute = /^(?:Strength|Dexterity|Intelligence)$/.test(n.name.en);
    smallPoints += pseudoId === -4 ? attribute ? 10 : 5 : attribute ? 2 : 4;
  }
  if (!nodes.length && !smallPoints) return [];
  const maxId = Math.max(...Object.values(desc.localToGlobal), ...data.abyssAscendancyNotables.map(n => n.globalId)) + 1;
  const counts = new Uint16Array(maxId), touched: number[] = [], nodeMatches = new Set<number>();
  const pointValues = new Uint16Array(maxId);
  if (countPoints) {
    const attr = pseudoId === -2 ? 'Strength' : pseudoId === -3 ? 'Dexterity' : 'Devotion';
    for (const id of Object.values(desc.localToGlobal)) pointValues[id] = Number(data.legionPassives[String(id)]?.sd.join(' ').match(new RegExp(`^\\+(\\d+) to ${attr}$`))?.[1] ?? 0);
  }
  let points = 0, matching = 0, allocatedMatching = 0, ascMatched = false;
  const record = (node: number, id: number) => {
    if (!nodeSet.has(node)) return;
    if (counts[id] === 0) touched.push(id);
    counts[id]!++;
    if (id === requiredAsc) ascMatched = true;
    if (countPoints) points += pointValues[id]!;
    if ((weights.has(id) || !requested.length || (matchPoints && pointValues[id]! > 0)) && !nodeMatches.has(node)) { nodeMatches.add(node); matching++; if (allocated.has(node)) allocatedMatching++; }
  };

  const visit = (seed: number) => {
    if (!r2) { for (const n of nodes) { const byte = lut[indices.get(n.id)! * desc.numSeeds + seed]!; if (valid[byte]) record(n.id, globalIds[byte]!); } return; }
    if (shards[0]!.magic === 'GVS1') {
      const index = shards[0]!;
      for (const n of nodes) {
        const offsets = index.nodeOffsets.get(n.id); if (!offsets) continue;
        const p = offsets[seed]!, size = offsets[seed + 1]! - p;
        if (size <= 3) record(n.id, globalIds[index.bytes[p]!]!);
        else {
          const half = size / 2; let bias = 0;
          for (let i = 0; i < half; i++) {
            const id = globalIds[index.bytes[p + i]!]!;
            let duplicate = false;
            for (let j = 0; j < i; j++) if (globalIds[index.bytes[p + j]!] === id) duplicate = true;
            if (!duplicate) record(n.id, id);
            bias += id <= 21 ? 1 : -1;
          }
          record(n.id, bias >= 0 ? 413 : 414);
        }
      }
      return;
    }
    const selected = path ? new Set([...path, ...(asc ? getTimelessAscendancyNodes(asc, seed, params.ascendancyId) : [])]) : nodeSet;
    for (const shard of shards) visitTimelessAbyssSeed(shard, seed, desc.localToGlobal, (node, id) => record(node, id), selected);
  };
  type Ranked = { index: number; score: number; matched: number; allocated: number };
  const compare = (a: Ranked, b: Ranked) => b.score - a.score || b.matched - a.matched || b.allocated - a.allocated || a.index - b.index;
  const winners: Ranked[] = [];
  for (let s = exact ?? 0, end = exact === undefined ? desc.numSeeds : exact + 1; s < end; s++) {
    points = smallPoints; matching = 0; allocatedMatching = 0; ascMatched = false; nodeMatches.clear();
    visit(s);
    let score = 0, acceptable = requiredAsc === undefined || ascMatched;
    for (const mod of requested) { const count = pseudoId !== null && mod.modId === pseudoId ? points : counts[mod.modId] ?? 0; score += count * mod.weight; if (count < mod.minCount) acceptable = false; }
    for (const id of touched) counts[id] = 0; touched.length = 0;
    if (!acceptable || score < (params.minTotalWeight ?? -Infinity)) continue;
    const row = { index: s, score, matched: matching, allocated: allocatedMatching };
    if (winners.length === limit && compare(row, winners[winners.length - 1]!) >= 0) continue;
    let low = 0, high = winners.length;
    while (low < high) { const middle = (low + high) >>> 1; if (compare(row, winners[middle]!) < 0) high = middle; else low = middle + 1; }
    winners.splice(low, 0, row); if (winners.length > limit) winners.pop();
  }
  const lookup = createBinaryDatasetTimelessLutLookup(getTimelessJewelData('poe1'), getTimelessLutBuffer)!;
  const keystoneReplaces = (jewelKey === 'reclaimedMalevolence' ? [] : nearbyKeystones(tree, socket, allocated)).map(keystone => ({
    targetKeystoneNodeId: keystone.id, targetKeystoneName: localizeText(keystone.name, locale), newKeystoneName: conqueror.keystoneName, stats: conqueror.stats,
  }));
  const result = winners.map(row => {
    points = smallPoints; nodeMatches.clear(); visit(row.index);
    const matchedCounts: Record<number, number> = {};
    for (const mod of requested) matchedCounts[mod.modId] = pseudoId !== null && mod.modId === pseudoId ? points : counts[mod.modId] ?? 0;
    if (!requested.length) for (const id of touched) matchedCounts[id] = counts[id]!;
    for (const id of touched) counts[id] = 0; touched.length = 0;
    const selected = path ? new Set([...path, ...(asc ? getTimelessAscendancyNodes(asc, row.index, params.ascendancyId) : [])]) : nodeSet;
    const seed = desc.minSeed + row.index * desc.seedStep;
    const notableChanges = nodes.flatMap(node => {
      if (!selected.has(node.id)) return [];
      const hit = lookup.lookupNode!(desc.name, seed, node.id, socketNodeId); if (!hit || !hit.stats.length) return [];
      const id = !r2 ? globalIds[lut[indices.get(node.id)! * desc.numSeeds + row.index]!]! : hit.components?.find(c => weights.has(c.id))?.id;
      const name = hit.name ? localizeStatLine(hit.name, locale) : undefined;
      return [{ nodeId: node.id, nodeKind: node.kind === 'small' ? 'small' as const : 'notable' as const, nodeName: localizeText(node.name, locale), allocated: allocated.has(node.id), mode: hit.mode,
        ...(hit.mode === 'replace' ? { replacementName: locale !== 'en' && !/[\u3400-\u9fff]/.test(name ?? '') ? hit.stats.map(l => localizeStatLine(l, locale)).join(' · ') : name } : {}),
        stats: hit.stats.map(line => localizeStatLine(line, locale)), ...(id !== undefined && weights.has(id) ? { matchedModId: id } : {}) }];
    });
    return { seed, totalScore: row.score, matchedCounts, totalMatchedNotables: row.matched, allocatedMatchedNotables: row.allocated, notableChanges,
      ...(keystoneReplaces.length ? { keystoneReplace: keystoneReplaces[0], keystoneReplaces } : {}) };
  });
  const cache = searchCache.get(tree) ?? new Map();
  cache.delete(cacheKey); cache.set(cacheKey, { data, buffers: buffers.map(b => new WeakRef(b!)), result: structuredClone(result) });
  if (cache.size > 8) cache.delete(cache.keys().next().value!);
  searchCache.set(tree, cache);
  return result;
}

export interface TimelessJewelItemParams { jewelKey: TimelessFinderJewelId; seed: number; conqueror: string; devotionMod1?: string; devotionMod2?: string; devotionVariant1?: number; devotionVariant2?: number }
function validateSeed(key: TimelessFinderJewelId, seed: number): void {
  const meta = listTimelessFinderJewels('en').find(jewel => jewel.id === key);
  if (!meta || !Number.isInteger(seed) || seed < meta.minSeed || seed > meta.maxSeed || (seed - meta.minSeed) % meta.seedStep !== 0) throw new RangeError('Invalid Timeless Jewel seed');
}
export function buildTimelessJewelItemText(params: TimelessJewelItemParams): string {
  const { jewelKey, seed } = params;
  validateSeed(jewelKey, seed);
  const conqueror = conquerorFor(jewelKey, params.conqueror).conqueror;
  const lines: Partial<Record<TimelessFinderJewelId, string>> = {
    lethalPride: `Commanded leadership over ${seed} warriors under ${conqueror}`,
    brutalRestraint: `Denoted service of ${seed} dekhara in the akhara of ${conqueror}`,
    militantFaith: `Carved to glorify ${seed} new faithful converted by High Templar ${conqueror}`,
    elegantHubris: `Commissioned ${seed} coins to commemorate ${conqueror}`,
    heroicTragedy: `Remembrancing ${seed} songworthy deeds by the line of ${conqueror}`,
    gloriousVanity: `Bathed in the blood of ${seed} sacrificed in the name of ${conqueror}`,
  };
  const variantLine = (id?: number): string | undefined => {
    if (id === undefined || id === 1) return undefined;
    const mod = dataset().devotionVariants.find(v => v.id === id);
    if (!mod) throw new RangeError('Invalid Devotion variant');
    return mod.statLine;
  };
  const devotion = jewelKey === 'militantFaith' ? [params.devotionMod1 ?? variantLine(params.devotionVariant1), params.devotionMod2 ?? variantLine(params.devotionVariant2)].filter((s): s is string => Boolean(s)) : [];
  if (devotion.some(line => /[\r\n]/.test(line) || !/per \d+ Devotion/i.test(line))) throw new RangeError('Invalid Devotion modifier');
  const cultures: Partial<Record<TimelessFinderJewelId, string>> = { lethalPride: 'Karui', brutalRestraint: 'Maraketh',
    militantFaith: 'Templars', elegantHubris: 'Eternal Empire', heroicTragedy: 'Kalguur', gloriousVanity: 'Vaal' };
  const bases: Partial<Record<TimelessFinderJewelId, string>> = { festeringVengeance: 'Murderous Eye Jewel', extinguishingGrasp: 'Searching Eye Jewel',
    balefulDominion: 'Hypnotic Eye Jewel', destructiveAspiration: 'Ghastly Eye Jewel', reclaimedMalevolence: 'Assembled Eye Jewel' };
  const abyssal = Boolean(bases[jewelKey]);
  const seedLine = lines[jewelKey] ?? (jewelKey === 'reclaimedMalevolence' ? `Binding ${seed} souls to phylacteries to sustain Zorath` : `Subjugating ${seed} souls in the thrall of ${conqueror}`);
  return ['Rarity: UNIQUE', EN_NAMES[jewelKey], bases[jewelKey] ?? 'Timeless Jewel', 'Limited to: 1 Historic', ...(abyssal ? [] : ['Radius: Large']), 'Implicits: 0',
    seedLine, ...devotion, abyssal ? 'Passives affected are Conquered by the Abyssal' : `Passives in radius are Conquered by the ${cultures[jewelKey]}`, 'Historic'].join('\n');
}
export type TimelessTradeLeague = 'current' | 'standard';
export type TimelessTradeStatus = 'any' | 'securable' | 'online';

const TIMELESS_BASE_EN: Partial<Record<TimelessFinderJewelId, string>> = {
  festeringVengeance: 'Murderous Eye Jewel',
  extinguishingGrasp: 'Searching Eye Jewel',
  balefulDominion: 'Hypnotic Eye Jewel',
  destructiveAspiration: 'Ghastly Eye Jewel',
  reclaimedMalevolence: 'Assembled Eye Jewel',
};

const TIMELESS_BASE_ZH_CN: Partial<Record<TimelessFinderJewelId, string>> = {
  festeringVengeance: '凶残之凝珠宝',
  extinguishingGrasp: '锐利之凝珠宝',
  balefulDominion: '安睡之凝珠宝',
  destructiveAspiration: '苍白之凝珠宝',
  reclaimedMalevolence: '聚合之凝珠宝',
};

export const TENCENT_TRADE_URL_MAX_LEN = 4600;

export function buildTimelessTradeQueryJson(params: {
  jewelKey: TimelessFinderJewelId;
  seeds: number[];
  conqueror?: string;
  realm?: 'intl' | 'tencent';
  league?: TimelessTradeLeague;
  status?: TimelessTradeStatus;
  devotionVariantIds?: number[];
}): { tradeBaseUrl: string; tradeUrl: string; queryJson: string; includedSeedCount: number } {
  const seeds = [...new Set(params.seeds)];
  if (!seeds.length) throw new RangeError('At least one seed is required');
  seeds.forEach(seed => validateSeed(params.jewelKey, seed));
  const conquerors = params.conqueror === 'any' ? listTimelessFinderJewels('en').find(j => j.id === params.jewelKey)!.conquerors.map(c => c.id)
    : [conquerorFor(params.jewelKey, params.conqueror).conqueror];
  const tencent = params.realm === 'tencent';
  const league: TimelessTradeLeague = params.league ?? 'current';
  const statusOption: TimelessTradeStatus = params.status ?? (tencent ? 'securable' : 'any');
  const rootUrl = tencent ? 'https://poe.game.qq.com/trade/search' : 'https://www.pathofexile.com/trade/search';
  const leaguePath = league === 'standard' ? (tencent ? '/%E6%B0%B8%E4%B9%85' : '/Standard') : '';
  const tradeBaseUrl = `${rootUrl}${leaguePath}`;
  const devotionGroup =
    params.jewelKey === 'militantFaith' && params.devotionVariantIds?.length
      ? [{
          type: 'and',
          filters: [...new Set(params.devotionVariantIds)].map(id => {
            const mod = dataset().devotionVariants.find(v => v.id === id);
            if (!mod) throw new RangeError('Invalid Devotion variant');
            return { id: mod.tradeStatId, disabled: false };
          }),
        }]
      : [];

  const maxSeedsByFilterCap = Math.max(1, Math.min(seeds.length, Math.floor(180 / Math.max(1, conquerors.length))));
  const buildForSeedCount = (count: number) => {
    const slice = seeds.slice(0, count);
    // Official Trade /api/trade/data/stats provides these conqueror-specific numeric seed filters.
    const filters = slice
      .flatMap(seed => conquerors.map(c => ({ id: `explicit.pseudo_timeless_jewel_${c.toLowerCase()}`, value: { min: seed, max: seed }, disabled: false })))
      .slice(0, 180);
    const query = {
      query: {
        status: { option: statusOption },
        name: tencent ? message('zh-CN', `jewel.${params.jewelKey}`) : EN_NAMES[params.jewelKey],
        type: tencent ? (TIMELESS_BASE_ZH_CN[params.jewelKey] ?? '永恒珠宝') : (TIMELESS_BASE_EN[params.jewelKey] ?? 'Timeless Jewel'),
        stats: [{ type: 'count', value: { min: 1 }, filters }, ...devotionGroup],
      },
      sort: { price: 'asc' },
    };
    const queryJson = JSON.stringify(query);
    const tradeUrl = `${tradeBaseUrl}?q=${encodeURIComponent(queryJson)}`;
    return { queryJson, tradeUrl, includedSeedCount: slice.length };
  };

  let built = buildForSeedCount(maxSeedsByFilterCap);
  if (tencent && built.tradeUrl.length > TENCENT_TRADE_URL_MAX_LEN && maxSeedsByFilterCap > 1) {
    // Dynamically pack the maximum number of seeds within Tencent CN's URL length safety budget.
    let lo = 1;
    let hi = maxSeedsByFilterCap;
    let best = buildForSeedCount(1);
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      const candidate = buildForSeedCount(mid);
      if (candidate.tradeUrl.length <= TENCENT_TRADE_URL_MAX_LEN) {
        best = candidate;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    built = best;
  }

  return { tradeBaseUrl, tradeUrl: built.tradeUrl, queryJson: built.queryJson, includedSeedCount: built.includedSeedCount };
}

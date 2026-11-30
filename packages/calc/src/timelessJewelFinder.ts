import type { Locale, PassiveNode, PassiveTreeData } from '@webpob/core';
import { getTimelessJewelData, getTimelessLutBuffer } from '@webpob/data';
import { localizeStatLine, localizeText, t, type MessageKey } from '@webpob/i18n';

export type SearchableTimelessJewelKey = 'lethalPride' | 'brutalRestraint' | 'militantFaith' | 'elegantHubris' | 'heroicTragedy';
export type TimelessFinderJewelId = SearchableTimelessJewelKey | 'gloriousVanity';
interface LegionPassive { id: string; dn: string; sd: string[]; ks?: boolean; kind?: 'addition' | 'replace' }
interface JewelLut { name: string; file: string; minSeed: number; maxSeed: number; seedStep: number; numSeeds: number; numNodes: number; localToGlobal: Record<string, number> }
interface Conqueror { jewel: string; conqueror: string; name: string; stats: string[]; legacy?: boolean }
interface FinderDataset { radius: number; reachableNodeIds: number[]; legionPassives: Record<string, LegionPassive>; jewels: Record<SearchableTimelessJewelKey, JewelLut>; conquerorKeystones: Conqueror[] }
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
  id: number; rawId: string; mode: 'add' | 'replace'; displayName: string; statLines: string[]; searchText: string;
}
export interface TimelessSeedSearchParams {
  tree: PassiveTreeData; allocatedNodeIds: ReadonlySet<number> | number[]; socketNodeId: number;
  jewelKey: SearchableTimelessJewelKey; conqueror?: string; scope: 'allocated' | 'all_in_radius';
  /** Missing minCount means zero; weights rank preferences without requiring each modifier. */
  desiredMods: ReadonlyArray<{ modId: number; weight: number; minCount?: number }>;
  minTotalWeight?: number; exactSeed?: number; limit?: number; locale?: Locale;
}
export interface TimelessSeedMatch {
  seed: number; totalScore: number; matchedCounts: Record<number, number>;
  totalMatchedNotables: number; allocatedMatchedNotables: number;
  notableChanges: Array<{ nodeId: number; nodeName: string; allocated: boolean; mode: 'add' | 'replace'; replacementName?: string; stats: string[]; matchedModId?: number }>;
  keystoneReplace?: { targetKeystoneNodeId: number; targetKeystoneName: string; newKeystoneName: string; stats: string[] };
}

const KEYS: TimelessFinderJewelId[] = ['lethalPride', 'brutalRestraint', 'militantFaith', 'elegantHubris', 'heroicTragedy', 'gloriousVanity'];
const EN_NAMES: Record<TimelessFinderJewelId, string> = {
  lethalPride: 'Lethal Pride', brutalRestraint: 'Brutal Restraint', militantFaith: 'Militant Faith',
  elegantHubris: 'Elegant Hubris', heroicTragedy: 'Heroic Tragedy', gloriousVanity: 'Glorious Vanity',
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
function conquerorFor(key: TimelessFinderJewelId, requested?: string): Conqueror {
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
    const desc = id === 'gloriousVanity' ? undefined : data.jewels[id];
    return { id, name: message(locale, `jewel.${id}`), minSeed: desc?.minSeed ?? 100, maxSeed: desc?.maxSeed ?? 8000,
      seedStep: desc?.seedStep ?? 1, lutFile: desc?.file, supportsSeedSearch: Boolean(desc),
      ...(desc ? {} : { unsupportedReason: message(locale, 'gloriousVanityExplanation') }),
      conquerors: data.conquerorKeystones.filter(c => c.jewel === EN_NAMES[id] && !c.legacy).map(c => localizedConqueror(c, locale)) };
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
  // Descriptive translated stats are clearer than untranslated internal "Add ..." labels.
  const translatedName = localizeStatLine(entry.dn, locale);
  const displayName = locale === 'en' ? entry.dn.trim() : /[\u3400-\u9fff]/.test(translatedName) ? translatedName : statLines.join(' · ');
  return { id, rawId: entry.id, mode: mode(entry), displayName, statLines,
    searchText: [entry.dn, entry.id, ...entry.sd, displayName, ...statLines].join(' ').toLocaleLowerCase(locale) };
}
export function listSearchableTimelessMods(jewelKey: SearchableTimelessJewelKey, locale: Locale): SearchableTimelessMod[] {
  const data = dataset();
  return [...new Set(Object.values(data.jewels[jewelKey].localToGlobal))].flatMap(id => {
    const entry = data.legionPassives[String(id)];
    return isNotable(entry) ? [modDescription(id, entry, locale)] : [];
  });
}
const PRESETS: Record<SearchableTimelessJewelKey, number[]> = {
  lethalPride: [44, 40, 41, 64, 62, 63], brutalRestraint: [83, 76, 89, 91, 67, 90],
  militantFaith: [93, 438, 434, 432, 431], elegantHubris: [467, 469, 481, 448, 450, 453],
  heroicTragedy: [507, 511, 509, 499, 512, 505],
};
export function getPopularTimelessModPresets(jewelKey: SearchableTimelessJewelKey, locale: Locale): SearchableTimelessMod[] {
  const mods = listSearchableTimelessMods(jewelKey, locale);
  return PRESETS[jewelKey].flatMap(id => mods.find(mod => mod.id === id) ?? []);
}

/** Typed byte decoding and scalar ranking stay in the hot path; only winning rows are localized. */
export function searchTimelessJewelSeeds(params: TimelessSeedSearchParams): TimelessSeedMatch[] {
  const { tree, jewelKey, socketNodeId, desiredMods, scope } = params;
  if (tree.game !== 'poe1') return [];
  const data = dataset(), desc = data.jewels[jewelKey], locale = params.locale ?? 'en';
  if (!desc) throw new RangeError('This jewel does not support seed search');
  const socket = tree.nodes[socketNodeId];
  if (!socket || socket.kind !== 'jewel' || socket.id >= 65536 || socket.ascendancyId) return [];
  if (scope !== 'allocated' && scope !== 'all_in_radius') throw new RangeError('Invalid search scope');
  const conqueror = localizedConqueror(conquerorFor(jewelKey, params.conqueror), locale);
  const allocated = new Set(params.allocatedNodeIds);
  const lut = getTimelessLutBuffer(desc.file);
  if (!lut || lut.length < desc.numNodes * desc.numSeeds) throw new Error('The Timeless Jewel seed table has not been loaded');
  const indices = new Map(data.reachableNodeIds.map((id, index) => [id, index]));
  const nodes = inRadius(tree, socket).filter(n => scope === 'all_in_radius' || allocated.has(n.id));
  const rows = nodes.map(n => indices.get(n.id)! * desc.numSeeds);
  const isAllocated = nodes.map(n => allocated.has(n.id));
  const globalIds = new Int32Array(256).fill(-1), valid = new Uint8Array(256);
  for (let byte = 0; byte < 256; byte++) {
    const id = desc.localToGlobal[String(byte)] ?? byte;
    globalIds[byte] = id;
    valid[byte] = Number(isNotable(data.legionPassives[String(id)]));
  }
  const available = new Set(listSearchableTimelessMods(jewelKey, 'en').map(m => m.id));
  const desired = new Map<number, { weight: number; minCount: number }>();
  for (const mod of desiredMods) {
    if (!available.has(mod.modId) || !Number.isFinite(mod.weight) || !Number.isInteger(mod.minCount ?? 0) || (mod.minCount ?? 0) < 0 || desired.has(mod.modId)) throw new RangeError('Invalid or duplicate desired modifier');
    desired.set(mod.modId, { weight: mod.weight, minCount: mod.minCount ?? 0 });
  }
  const limit = params.limit ?? 50;
  if (!Number.isInteger(limit) || limit < 0 || !Number.isFinite(params.minTotalWeight ?? 0)) throw new RangeError('Invalid search limit or minimum score');
  if (!limit || !nodes.length) return [];
  const exactIndex = params.exactSeed === undefined ? undefined : (params.exactSeed - desc.minSeed) / desc.seedStep;
  if (exactIndex !== undefined && (!Number.isInteger(exactIndex) || exactIndex < 0 || exactIndex >= desc.numSeeds)) return [];
  type RankedSeed = { index: number; score: number; matched: number; allocated: number };
  const compare = (a: RankedSeed, b: RankedSeed): number => b.score - a.score || b.matched - a.matched || b.allocated - a.allocated || a.index - b.index;
  const requested = [...desired];
  const top: RankedSeed[] = [], counts = new Uint16Array(Math.max(...globalIds) + 1);
  for (let seed = exactIndex ?? 0, end = exactIndex === undefined ? desc.numSeeds : exactIndex + 1; seed < end; seed++) {
    // Count at most the candidate notables; clearing only touched IDs avoids a large per-seed fill.
    let score = 0, matched = 0, allocatedMatched = 0;
    for (let n = 0; n < rows.length; n++) {
      const byte = lut[rows[n]! + seed]!;
      if (!valid[byte]) continue;
      const id = globalIds[byte]!, wanted = desired.get(id);
      counts[id]!++;
      if (wanted || desired.size === 0) {
        matched++;
        if (isAllocated[n]) allocatedMatched++;
      }
    }
    for (const [id, mod] of requested) score += counts[id]! * mod.weight;
    const accept = score >= (params.minTotalWeight ?? -Infinity) && requested.every(([id, mod]) => counts[id]! >= mod.minCount);
    for (const row of rows) counts[globalIds[lut[row + seed]!]!] = 0;
    if (!accept) continue;
    const candidate = { index: seed, score, matched, allocated: allocatedMatched };
    if (top.length === limit && compare(candidate, top[top.length - 1]!) >= 0) continue;
    let low = 0, high = top.length;
    while (low < high) { const middle = (low + high) >>> 1; if (compare(candidate, top[middle]!) < 0) high = middle; else low = middle + 1; }
    top.splice(low, 0, candidate);
    if (top.length > limit) top.pop();
  }
  const keystone = nearbyKeystones(tree, socket, allocated)[0];
  return top.map(winner => {
    const matchedCounts: Record<number, number> = Object.fromEntries([...desired.keys()].map(id => [id, 0]));
    const notableChanges = nodes.flatMap(node => {
      const byte = lut[indices.get(node.id)! * desc.numSeeds + winner.index]!;
      if (!valid[byte]) return [];
      const id = globalIds[byte]!, entry = data.legionPassives[String(id)]!;
      if (desired.has(id) || desired.size === 0) matchedCounts[id] = (matchedCounts[id] ?? 0) + 1;
      const mod = modDescription(id, entry, locale);
      return [{ nodeId: node.id, nodeName: localizeText(node.name, locale), allocated: allocated.has(node.id), mode: mod.mode,
        ...(mod.mode === 'replace' ? { replacementName: mod.displayName } : {}), stats: mod.statLines,
        ...(desired.has(id) ? { matchedModId: id } : {}) }];
    });
    return { seed: desc.minSeed + winner.index * desc.seedStep, totalScore: winner.score, matchedCounts,
      totalMatchedNotables: winner.matched, allocatedMatchedNotables: winner.allocated, notableChanges,
      ...(keystone ? { keystoneReplace: { targetKeystoneNodeId: keystone.id, targetKeystoneName: localizeText(keystone.name, locale),
        newKeystoneName: conqueror.keystoneName, stats: conqueror.stats } } : {}) };
  });
}

export interface TimelessJewelItemParams { jewelKey: TimelessFinderJewelId; seed: number; conqueror: string; devotionMod1?: string; devotionMod2?: string }
function validateSeed(key: TimelessFinderJewelId, seed: number): void {
  const meta = listTimelessFinderJewels('en').find(jewel => jewel.id === key);
  if (!meta || !Number.isInteger(seed) || seed < meta.minSeed || seed > meta.maxSeed || (seed - meta.minSeed) % meta.seedStep !== 0) throw new RangeError('Invalid Timeless Jewel seed');
}
export function buildTimelessJewelItemText(params: TimelessJewelItemParams): string {
  const { jewelKey, seed } = params;
  validateSeed(jewelKey, seed);
  const conqueror = conquerorFor(jewelKey, params.conqueror).conqueror;
  const lines: Record<TimelessFinderJewelId, string> = {
    lethalPride: `Commanded leadership over ${seed} warriors under ${conqueror}`,
    brutalRestraint: `Denoted service of ${seed} dekhara in the akhara of ${conqueror}`,
    militantFaith: `Carved to glorify ${seed} new faithful converted by High Templar ${conqueror}`,
    elegantHubris: `Commissioned ${seed} coins to commemorate ${conqueror}`,
    heroicTragedy: `Remembrancing ${seed} songworthy deeds by the line of ${conqueror}`,
    gloriousVanity: `Bathed in the blood of ${seed} sacrificed in the name of ${conqueror}`,
  };
  const devotion = jewelKey === 'militantFaith' ? [params.devotionMod1, params.devotionMod2].filter((s): s is string => Boolean(s)) : [];
  if (devotion.some(line => /[\r\n]/.test(line) || !/per \d+ Devotion/i.test(line))) throw new RangeError('Invalid Devotion modifier');
  const cultures: Record<TimelessFinderJewelId, string> = { lethalPride: 'Karui', brutalRestraint: 'Maraketh',
    militantFaith: 'Templars', elegantHubris: 'Eternal Empire', heroicTragedy: 'Kalguur', gloriousVanity: 'Vaal' };
  return ['Rarity: UNIQUE', EN_NAMES[jewelKey], 'Timeless Jewel', 'Limited to: 1 Historic', 'Radius: Large', 'Implicits: 0',
    lines[jewelKey], ...devotion, `Passives in radius are Conquered by the ${cultures[jewelKey]}`, 'Historic'].join('\n');
}
export function buildTimelessTradeQueryJson(params: { jewelKey: TimelessFinderJewelId; seeds: number[]; conqueror?: string; realm?: 'intl' | 'tencent' }): { tradeBaseUrl: string; queryJson: string } {
  const seeds = [...new Set(params.seeds)];
  if (!seeds.length) throw new RangeError('At least one seed is required');
  seeds.forEach(seed => validateSeed(params.jewelKey, seed));
  const conqueror = conquerorFor(params.jewelKey, params.conqueror).conqueror;
  // Official Trade /api/trade/data/stats provides these conqueror-specific numeric seed filters.
  const statId = `explicit.pseudo_timeless_jewel_${conqueror.toLowerCase()}`;
  const tencent = params.realm === 'tencent';
  const query = { query: { status: { option: 'online' }, name: tencent ? message('zh-CN', `jewel.${params.jewelKey}`) : EN_NAMES[params.jewelKey],
    type: tencent ? '永恒珠宝' : 'Timeless Jewel', stats: [{ type: 'count', value: { min: 1 },
      filters: seeds.map(seed => ({ id: statId, value: { min: seed, max: seed }, disabled: false })) }] }, sort: { price: 'asc' } };
  return { tradeBaseUrl: tencent ? 'https://poe.game.qq.com/trade/search' : 'https://www.pathofexile.com/trade/search', queryJson: JSON.stringify(query) };
}

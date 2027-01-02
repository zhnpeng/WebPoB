import type {
  Locale,
  PassiveNode,
  PassiveTreeData,
  Poe2TimelessDesecratedOverride,
  Poe2TimelessPoolEntry,
  Poe2TimelessSocketMeta,
  TimelessJewelDataset,
} from '@webpob/core';
import { getTimelessJewelData } from '@webpob/data';
import { localizeStatLine, localizeText, toSimplifiedZh, uiText } from '@webpob/i18n';
import { getJewelRadiusPx } from '../jewelAndTreeSetup.js';
import {
  getPoe2TimelessTreeSolverData,
  normalizePoe2SolverTreeVersion,
  POE2_TIMELESS_SEED_BOUNDS,
  type Poe2TimelessAlternateTreeVersion,
  type Poe2TimelessJewelType,
} from './poe2TimelessSolver.js';

export type Poe2TimelessFinderJewelId = 'heroicTragedy' | 'undyingHate';
export type Poe2TimelessTradeLeague = 'current' | 'standard';
export type Poe2TimelessTradeStatus = 'any' | 'securable' | 'online';
export type Poe2TimelessTradeRealm = 'intl' | 'tencent';

export interface Poe2TimelessTradeBatch {
  index: number;
  total: number;
  seeds: number[];
  tradeBaseUrl: string;
  tradeUrl: string;
  queryJson: string;
}

export interface Poe2TimelessModRawStatEntry {
  id: string;
  nameEn: string;
  rawStatsEn: string[];
}

export const POE2_TENCENT_TRADE_URL_MAX_LEN = 4600;
const TRADE_FILTER_CAP = 180;

/**
 * Verified official PoE 2 Trade2 stat filter IDs (identical on both pathofexile.com/trade2
 * and poe.game.qq.com/trade2, cross-checked against official `/api/trade2/data/stats` and PoB2).
 */
export const POE2_TIMELESS_TRADE_STAT_IDS: Readonly<Record<string, string>> = {
  Vorana: 'explicit.stat_3418580811|21',
  Medved: 'explicit.stat_3418580811|22',
  Olroth: 'explicit.stat_3418580811|23',
  Amanamu: 'explicit.stat_3418580811|24',
  Kulemak: 'explicit.stat_3418580811|25',
  Kurgal: 'explicit.stat_3418580811|26',
  Tecrod: 'explicit.stat_3418580811|27',
  Ulaman: 'explicit.stat_3418580811|28',
};

const POE2_JEWEL_KEYS: readonly Poe2TimelessFinderJewelId[] = ['heroicTragedy', 'undyingHate'];

const POE2_JEWEL_META: Record<
  Poe2TimelessFinderJewelId,
  {
    jewelType: Poe2TimelessJewelType;
    version: Poe2TimelessAlternateTreeVersion;
    poolKey: '6' | '7';
    minSeed: number;
    maxSeed: number;
    nameZh: string;
    nameZhTw: string;
    conquerors: readonly string[];
  }
> = {
  heroicTragedy: {
    jewelType: 'Heroic Tragedy',
    version: 6,
    poolKey: '6',
    minSeed: POE2_TIMELESS_SEED_BOUNDS['Heroic Tragedy'].min,
    maxSeed: POE2_TIMELESS_SEED_BOUNDS['Heroic Tragedy'].max,
    nameZh: '英雄的悲歌',
    nameZhTw: '英雄悲劇',
    conquerors: ['Vorana', 'Medved', 'Olroth'],
  },
  undyingHate: {
    jewelType: 'Undying Hate',
    version: 7,
    poolKey: '7',
    minSeed: POE2_TIMELESS_SEED_BOUNDS['Undying Hate'].min,
    maxSeed: POE2_TIMELESS_SEED_BOUNDS['Undying Hate'].max,
    nameZh: '不朽之恨',
    nameZhTw: '不朽恨意',
    conquerors: ['Amanamu', 'Kulemak', 'Kurgal', 'Tecrod', 'Ulaman'],
  },
};

const POE2_CONQUEROR_LABELS: Readonly<Record<string, { zhCn: string; zhTw: string }>> = {
  Vorana: { zhCn: '沃拉娜', zhTw: '沃拉娜' },
  Medved: { zhCn: '梅德维德', zhTw: '梅德韋德' },
  Olroth: { zhCn: '欧罗什', zhTw: '歐羅什' },
  Amanamu: { zhCn: '阿曼娜姆', zhTw: '阿姆納姆' },
  Kulemak: { zhCn: '库勒马克', zhTw: '庫勒馬克' },
  Kurgal: { zhCn: '古加尔', zhTw: '古加爾' },
  Tecrod: { zhCn: '特克罗', zhTw: '特克羅德' },
  Ulaman: { zhCn: '乌拉曼', zhTw: '烏拉曼' },
};

const POE2_POPULAR_PRESET_IDS: Record<Poe2TimelessFinderJewelId, readonly string[]> = {
  heroicTragedy: [
    'kalguur_notable35', // Natural Energies: 40% ES + 10% Lightning Res
    'kalguur_notable16', // Mercenary's Lot: 10% Attack Speed
    'kalguur_notable26', // Forceful Energies: 10% Cast Speed
    'kalguur_notable25', // Steel Bastion: 40% Elemental Damage + 20% Shield Defences
    'kalguur_notable31', // Corrupted Vision: 30% Spell Crit
    'kalguur_notable3',  // Kalguuran Forged: +2% Max Fire Res
  ],
  undyingHate: [
    'abyss_notable_7',   // Unfiltered Brutality: 8% Attack Damage per 10 Tribute
    'abyss_notable_8',   // Derogatory Gaze: 5% Attack Crit per 10 Tribute
    'abyss_notable_25',  // Ancient Bastion: 4% ES per 10 Tribute
    'abyss_notable_11',  // Confined Exaltation: 1% Spirit Reservation Efficiency per 20 Tribute
    'abyss_notable_4',   // Quickened Corpses: Minion Damage & Speed per Tribute
    'abyss_notable_1',   // Disciple of Darkness: 20% increased Tribute
  ],
};

export interface Poe2TimelessFinderConqueror {
  id: string;
  name: string;
  keystoneName: string;
  stats: string[];
  tradeStatId: string;
  icon?: string;
}

export interface Poe2TimelessFinderJewel {
  id: Poe2TimelessFinderJewelId;
  jewelType: Poe2TimelessJewelType;
  name: string;
  minSeed: number;
  maxSeed: number;
  seedStep: 1;
  conquerors: Poe2TimelessFinderConqueror[];
}

export interface Poe2TimelessFinderSocket {
  nodeId: number;
  slotIndex: number;
  label: string;
  allocated: boolean;
  socketedItemId?: string;
  nearbyKeystoneName?: string;
  allocatedNotableCount: number;
  totalNotableCount: number;
  candidateNodeIds: readonly number[];
}

export interface Poe2SearchableTimelessMod {
  id: string;
  nameEn: string;
  nameZh?: string;
  nameZhTw?: string;
  displayName: string;
  statLines: string[];
  weight: number;
  searchText: string;
  icon?: string;
}

export interface Poe2DesecratedOverrideOption {
  id: string;
  hash: number;
  nameEn: string;
  nameZh: string;
  nameZhTw: string;
  displayName: string;
  statLines: string[];
  searchText: string;
  icon?: string;
}

export interface Poe2TimelessDesiredMod {
  passiveId: string;
  weight: number;
  minCount?: number;
}

export interface Poe2TimelessSeedSearchParams {
  tree: PassiveTreeData;
  allocatedNodeIds: ReadonlySet<number> | readonly number[];
  socketNodeId: number;
  jewelKey: Poe2TimelessFinderJewelId;
  conqueror?: string;
  scope: 'allocated' | 'all_in_radius';
  /** Optional explicit subset of target notable node IDs inside the socket's Very Large radius. */
  selectedNodeIds?: readonly number[];
  /** Missing minCount defaults to 0; weights rank seeds without requiring each notable. */
  desiredMods: readonly Poe2TimelessDesiredMod[];
  minTotalWeight?: number;
  exactSeed?: number;
  limit?: number;
  locale?: Locale;
  /** Optional 0–2 Undying Hate desecrated overrides (canonical EN, zh-CN, zh-TW, or passive ID). */
  desecratedOverrideNames?: readonly string[];
  /** When true (Undying Hate only), every selected desecrated override must land on a target node. */
  requireDesecratedOverrideOnTarget?: boolean;
  dataset?: TimelessJewelDataset | null;
}

export interface Poe2TimelessNotableChange {
  nodeId: number;
  nodeName: string;
  allocated: boolean;
  passiveId: string;
  replacementName: string;
  stats: string[];
  icon?: string;
  source: 'conquered' | 'desecrated_override';
  overrideSlot?: 1 | 2;
  matchedPassiveId?: string;
}

export interface Poe2TimelessDesecratedOverrideHit {
  slot: 1 | 2;
  targetNodeId: number;
  targetNodeName: string;
  allocated: boolean;
  inTargetScope: boolean;
  overrideId: string;
  overrideName: string;
  stats: string[];
  icon?: string;
}

export interface Poe2TimelessSeedMatch {
  seed: number;
  totalScore: number;
  matchedCounts: Record<string, number>;
  totalMatchedNotables: number;
  allocatedMatchedNotables: number;
  notableChanges: Poe2TimelessNotableChange[];
  desecratedOverrideHits?: Poe2TimelessDesecratedOverrideHit[];
  keystoneReplace?: {
    targetKeystoneNodeId: number;
    targetKeystoneName: string;
    newKeystoneName: string;
    stats: string[];
  };
  keystoneReplaces?: Array<{
    targetKeystoneNodeId: number;
    targetKeystoneName: string;
    newKeystoneName: string;
    stats: string[];
  }>;
}

export interface Poe2TimelessJewelItemParams {
  jewelKey: Poe2TimelessFinderJewelId;
  seed: number;
  conqueror: string;
  desecratedOverrideNames?: readonly string[];
  desecratedPassiveGrants?: readonly string[];
  dataset?: TimelessJewelDataset | null;
}

interface LegionPassiveRow {
  id: string;
  dn: string;
  dnZh?: string;
  dnZhTw?: string;
  dnZhAliases?: string[];
  sd: string[];
  icon?: string;
}

interface ConquerorKeystoneRow {
  jewel: string;
  conqueror: string;
  name: string;
  nameZh?: string;
  nameZhTw?: string;
  stats: string[];
  icon?: string;
}

interface SocketSeedTable {
  minSeed: number;
  numSeeds: number;
  candidateIds: readonly number[];
  breakValues: Int16Array;
  poolIndices: Uint8Array;
}

const UINT32_RANGE = 0x1_0000_0000;
const MAT1 = 0x8f7011ee;
const MAT2 = 0xfc78ff1f;
const TMAT = 0x3793fdff;
const MAX_SOCKET_TABLE_CACHE = 4;

function normalizeScore(raw: number): number {
  return Number.isFinite(raw) ? Math.round(raw * 1e9) / 1e9 : raw;
}

const socketTableCache = new WeakMap<TimelessJewelDataset, Map<string, SocketSeedTable>>();

function resolveDataset(dataset?: TimelessJewelDataset | null): TimelessJewelDataset {
  const resolved = dataset !== undefined ? dataset : getTimelessJewelData('poe2');
  if (!resolved) {
    throw new Error('PoE 2 Timeless Jewel metadata has not been loaded');
  }
  return resolved;
}

function cleanMarkup(line: string): string {
  return line.replace(/\[(?:[^|\]\r\n]+\|)?([^\]\r\n]+)\]/g, '$1').trim();
}

export function localizePoe2FinderStat(raw: string, locale: Locale): string {
  const line = cleanMarkup(raw);
  if (locale === 'en') return line;
  const tw = locale === 'zh-TW';
  const tribute = tw ? '貢禮' : '贡品';
  const localized = cleanMarkup(localizeStatLine(line, locale, 'poe2'))
    .replace(/貢品/g, tribute)
    .replace(/^该装备的/, '');
  if (!/[a-z]/i.test(localized)) return localized;

  const per = line.match(/^(.+) per (\d+) Tribute( you have when following Commands)?$/i);
  if (per) {
    const prefix = `每有 ${per[2]} ${tribute}，`;
    return prefix + localizePoe2FinderStat(per[1]!, locale);
  }
  const exposure = line.match(/^(\d+)% increased (Cold|Fire|Lightning) Exposure Effect$/i);
  if (exposure) {
    const element = exposure[2]!.toLowerCase();
    const label = element === 'cold' ? '冰冷' : element === 'fire' ? '火焰' : (tw ? '閃電' : '闪电');
    return tw ? `增加 ${exposure[1]}% ${label}曝曬效果` : `${label}曝露效果提高 ${exposure[1]}%`;
  }
  return line
    .replace(/^\+(\d+) to Tribute$/i, tw ? '+$1貢禮' : '+$1 贡品')
    .replace(/^(\d+)% increased Tribute$/i, tw ? '增加 $1% 貢禮' : '贡品提高 $1%')
    .replace(/^(\d+)% increased Flask and Charm Charges gained$/i, tw ? '增加 $1% 藥劑和護符充能獲取量' : '药剂和咒符充能获取量提高 $1%')
    .replace(/^Minions lose (\d+)% Life$/i, tw ? '召喚物遵循指令時失去 $1% 生命' : '召唤生物执行命令时失去 $1% 生命')
    .replace(/^(\d+)% increased Attack Critical Hit Chance$/i, tw ? '增加 $1% 攻擊暴擊率' : '攻击暴击几率提高 $1%')
    .replace(/^Inherent loss of Rage is (\d+)% slower$/i, tw ? '盛怒的固有流失速度減慢 $1%' : '怒火的固有流失速度减慢 $1%')
    .replace(/^(\d+)% reduced Duration of Damaging Ailments$/i, tw ? '減少 $1% 傷害型異常狀態持續時間' : '伤害性异常状态持续时间缩短 $1%');
}

function getLegionById(dataset: TimelessJewelDataset): Map<string, LegionPassiveRow> {
  const map = new Map<string, LegionPassiveRow>();
  const raw = dataset.legionPassives as Record<string, LegionPassiveRow> | undefined;
  if (raw && typeof raw === 'object') {
    for (const row of Object.values(raw)) {
      if (row && typeof row.id === 'string') {
        map.set(row.id, row);
      }
    }
  }
  return map;
}

function getConquerorLabel(conqueror: string, locale: Locale): string {
  if (locale === 'en') return conqueror;
  const entry = POE2_CONQUEROR_LABELS[conqueror];
  if (!entry) return conqueror;
  return locale === 'zh-TW' ? entry.zhTw : entry.zhCn;
}

function resolveCanonicalConqueror(jewelKey: Poe2TimelessFinderJewelId, requested?: string): string {
  const meta = POE2_JEWEL_META[jewelKey];
  if (!meta) throw new RangeError(`Unknown PoE 2 Timeless Jewel: ${String(jewelKey)}`);
  if (!requested) return meta.conquerors[0]!;
  const needle = requested.trim().toLowerCase();
  const matched = meta.conquerors.find(c => c.toLowerCase() === needle);
  if (!matched) {
    throw new RangeError(`Unsupported conqueror "${requested}" for ${meta.jewelType}`);
  }
  return matched;
}

export function poe2TimelessJewelKeyFromType(jewelType: string | undefined): Poe2TimelessFinderJewelId | null {
  const normalized = String(jewelType ?? '').trim().toLowerCase();
  if (normalized === 'heroic tragedy' || normalized === 'heroictragedy') return 'heroicTragedy';
  if (normalized === 'undying hate' || normalized === 'undyinghate') return 'undyingHate';
  return null;
}

export function hasPoe2TimelessSolverSupport(
  treeVersion?: string,
  dataset: TimelessJewelDataset | null | undefined = getTimelessJewelData('poe2'),
): boolean {
  return Boolean(getPoe2TimelessTreeSolverData(treeVersion, dataset));
}

export function listPoe2TimelessFinderJewels(
  locale: Locale = 'en',
  dataset?: TimelessJewelDataset | null,
): Poe2TimelessFinderJewel[] {
  const data = resolveDataset(dataset);
  const keystones = (Array.isArray(data.conquerorKeystones) ? data.conquerorKeystones : []) as ConquerorKeystoneRow[];
  return POE2_JEWEL_KEYS.map(id => {
    const meta = POE2_JEWEL_META[id];
    const name = locale === 'zh-CN' ? meta.nameZh : locale === 'zh-TW' ? meta.nameZhTw : meta.jewelType;
    const conquerors: Poe2TimelessFinderConqueror[] = meta.conquerors.map(conquerorId => {
      const row = keystones.find(
        k => k.jewel === meta.jewelType && k.conqueror.toLowerCase() === conquerorId.toLowerCase(),
      );
      const keystoneName =
        locale === 'zh-TW'
          ? (row?.nameZhTw ?? row?.nameZh ?? row?.name ?? conquerorId)
          : locale === 'zh-CN'
            ? (row?.nameZh ?? row?.name ?? conquerorId)
            : (row?.name ?? conquerorId);
      const stats = (row?.stats ?? []).map(line => localizePoe2FinderStat(line, locale));
      return {
        id: conquerorId,
        name: getConquerorLabel(conquerorId, locale),
        keystoneName,
        stats,
        tradeStatId: POE2_TIMELESS_TRADE_STAT_IDS[conquerorId]!,
        ...(row?.icon ? { icon: row.icon } : {}),
      };
    });
    return {
      id,
      jewelType: meta.jewelType,
      name,
      minSeed: meta.minSeed,
      maxSeed: meta.maxSeed,
      seedStep: 1,
      conquerors,
    };
  });
}

function sqDist(a: PassiveNode, b: PassiveNode): number {
  return (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
}

export function countAllocatedPoe2SocketTribute(
  tree: PassiveTreeData,
  socketNodeId: number,
  allocatedNodeIds: ReadonlySet<number> | readonly number[],
): number {
  const socket = tree.nodes[socketNodeId];
  if (tree.game !== 'poe2' || socket?.kind !== 'jewel' || socket.ascendancyId) return 0;

  const radiusSquared = getJewelRadiusPx('Very Large', 'poe2', tree.version) ** 2;
  let tribute = 0;
  for (const id of new Set(allocatedNodeIds)) {
    const node = tree.nodes[id];
    if (node?.kind !== 'small' || node.ascendancyId || node.isQuestReward || sqDist(socket, node) > radiusSquared) continue;
    const isAttributeTravel = /^(?:Attribute|Strength|Dexterity|Intelligence)$/i.test(node.name.en.trim()) ||
      (node.stats.length === 1 && /^\+5 to (?:Strength|Dexterity|Intelligence|any Attribute)$/i.test(cleanMarkup(node.stats[0]!)));
    tribute += isAttributeTravel ? 3 : 5;
  }
  return tribute;
}

export function estimatePoe2SocketTribute(
  tree: PassiveTreeData,
  socketNodeId: number,
  allocatedNodeIds: ReadonlySet<number> | readonly number[],
): number {
  const socket = tree.nodes[socketNodeId];
  if (tree.game !== 'poe2' || socket?.kind !== 'jewel' || socket.ascendancyId) return 0;
  return countAllocatedPoe2SocketTribute(tree, socketNodeId, allocatedNodeIds) || 40;
}

export function listPoe2TimelessJewelSockets(
  tree: PassiveTreeData,
  allocatedNodeIds: ReadonlySet<number> | readonly number[],
  socketedJewels?: Record<number, string>,
  locale: Locale = 'en',
  dataset?: TimelessJewelDataset | null,
): Poe2TimelessFinderSocket[] {
  if (tree.game !== 'poe2') return [];
  const data = dataset !== undefined ? dataset : getTimelessJewelData('poe2');
  const solverData = getPoe2TimelessTreeSolverData(tree.version, data);
  if (!solverData) return [];

  const allocated = allocatedNodeIds instanceof Set ? allocatedNodeIds : new Set(allocatedNodeIds);
  const keystones = Object.values(tree.nodes).filter(
    n => n.kind === 'keystone' && !n.ascendancyId && !n.isClassOptionShadow,
  );
  const nearWord = uiText(locale, '邻近', 'near', '鄰近');
  const notablesWord = uiText(locale, '核心天赋', 'notables', '核心天賦');
  const fallbackArea = uiText(locale, '天赋树', 'Passive Tree', '天賦樹');

  const sockets: Poe2TimelessFinderSocket[] = [];
  for (const [idStr, meta] of Object.entries(solverData.sockets)) {
    const nodeId = Number(idStr);
    const socketNode = tree.nodes[nodeId];
    if (!socketNode || socketNode.kind !== 'jewel' || socketNode.ascendancyId) continue;
    const validCandidates = meta.candidates.filter(cid => Boolean(tree.nodes[cid]));
    if (!validCandidates.length) continue;

    let nearest: PassiveNode | undefined;
    let bestDist = Infinity;
    for (const ks of keystones) {
      const d = sqDist(ks, socketNode);
      if (d < bestDist) {
        bestDist = d;
        nearest = ks;
      }
    }
    const nearbyKeystoneName = nearest ? localizeText(nearest.name, locale) : fallbackArea;
    const allocatedNotableCount = validCandidates.filter(cid => allocated.has(cid)).length;
    sockets.push({
      nodeId,
      slotIndex: meta.slot,
      label: `#${nodeId} · ${nearWord} ${nearbyKeystoneName} (${validCandidates.length} ${notablesWord})`,
      allocated: allocated.has(nodeId),
      ...(socketedJewels?.[nodeId] ? { socketedItemId: socketedJewels[nodeId] } : {}),
      nearbyKeystoneName,
      allocatedNotableCount,
      totalNotableCount: validCandidates.length,
      candidateNodeIds: validCandidates,
    });
  }

  return sockets.sort(
    (a, b) =>
      Number(b.allocated) - Number(a.allocated) ||
      b.allocatedNotableCount - a.allocatedNotableCount ||
      (a.nearbyKeystoneName ?? '').localeCompare(b.nearbyKeystoneName ?? '', locale) ||
      a.nodeId - b.nodeId,
  );
}

export function listPoe2SearchableTimelessMods(
  jewelKey: Poe2TimelessFinderJewelId,
  locale: Locale = 'en',
  treeVersion = '1_0',
  dataset?: TimelessJewelDataset | null,
): Poe2SearchableTimelessMod[] {
  const meta = POE2_JEWEL_META[jewelKey];
  if (!meta) throw new RangeError(`Unknown PoE 2 Timeless Jewel: ${String(jewelKey)}`);
  const data = resolveDataset(dataset);
  const solverData = getPoe2TimelessTreeSolverData(treeVersion, data) ?? getPoe2TimelessTreeSolverData('1_0', data);
  if (!solverData) return [];

  const pool = solverData.pools[meta.poolKey] ?? [];
  const legionById = getLegionById(data);
  const mods: Poe2SearchableTimelessMod[] = [];
  for (const entry of pool) {
    const row = legionById.get(entry.id);
    if (!row) continue;
    const statLines = row.sd.map(line => localizePoe2FinderStat(line, locale));
    const statLinesZhCn = row.sd.map(line => localizePoe2FinderStat(line, 'zh-CN'));
    const statLinesZhTw = row.sd.map(line => localizePoe2FinderStat(line, 'zh-TW'));
    const displayName =
      locale === 'zh-TW'
        ? (row.dnZhTw ?? row.dnZh ?? row.dn)
        : locale === 'zh-CN'
          ? (row.dnZh ?? row.dn)
          : row.dn;
    const searchParts = [
      row.id,
      row.dn,
      row.dnZh ?? '',
      row.dnZhTw ?? '',
      ...(row.dnZhAliases ?? []),
      ...row.sd,
      ...statLines,
      ...statLinesZhCn,
      ...statLinesZhTw,
    ];
    mods.push({
      id: row.id,
      nameEn: row.dn,
      ...(row.dnZh ? { nameZh: row.dnZh } : {}),
      ...(row.dnZhTw ? { nameZhTw: row.dnZhTw } : {}),
      displayName,
      statLines,
      weight: entry.weight,
      searchText: toSimplifiedZh(searchParts.join(' ')).toLowerCase(),
      ...(row.icon ? { icon: row.icon } : {}),
    });
  }
  return mods;
}

export function listPoe2TimelessModRawStats(
  jewelKey: Poe2TimelessFinderJewelId,
  treeVersion = '1_0',
  dataset?: TimelessJewelDataset | null,
): Poe2TimelessModRawStatEntry[] {
  const meta = POE2_JEWEL_META[jewelKey];
  if (!meta) throw new RangeError(`Unknown PoE 2 Timeless Jewel: ${String(jewelKey)}`);
  const data = resolveDataset(dataset);
  const solverData = getPoe2TimelessTreeSolverData(treeVersion, data) ?? getPoe2TimelessTreeSolverData('1_0', data);
  const legionById = getLegionById(data);
  return (solverData?.pools[meta.poolKey] ?? []).flatMap(({ id }) => {
    const row = legionById.get(id);
    return row ? [{ id, nameEn: row.dn, rawStatsEn: row.sd.map(cleanMarkup) }] : [];
  });
}

export function getPopularPoe2TimelessModPresets(
  jewelKey: Poe2TimelessFinderJewelId,
  locale: Locale = 'en',
  treeVersion = '1_0',
  dataset?: TimelessJewelDataset | null,
): Poe2SearchableTimelessMod[] {
  const mods = listPoe2SearchableTimelessMods(jewelKey, locale, treeVersion, dataset);
  const byId = new Map(mods.map(m => [m.id, m]));
  const presets = POE2_POPULAR_PRESET_IDS[jewelKey]
    .map(id => byId.get(id))
    .filter((m): m is Poe2SearchableTimelessMod => Boolean(m));
  return presets.length > 0 ? presets : mods.slice(0, 6);
}

export function listPoe2DesecratedOverrideOptions(
  locale: Locale = 'en',
  treeVersion = '1_0',
  dataset?: TimelessJewelDataset | null,
): Poe2DesecratedOverrideOption[] {
  const data = resolveDataset(dataset);
  const solverData = getPoe2TimelessTreeSolverData(treeVersion, data) ?? getPoe2TimelessTreeSolverData('1_0', data);
  if (!solverData) return [];

  return solverData.desecratedOverrides.map(ov => {
    const displayName = locale === 'zh-TW' ? ov.dnZhTw : locale === 'zh-CN' ? ov.dnZh : ov.dn;
    const statLines = (locale === 'zh-TW' ? ov.sdZhTw : locale === 'zh-CN' ? ov.sdZh : ov.sd).map(cleanMarkup);
    const searchText = toSimplifiedZh(
      [ov.id, ov.dn, ov.dnZh, ov.dnZhTw, ...ov.sd, ...ov.sdZh, ...ov.sdZhTw].join(' '),
    ).toLowerCase();
    return {
      id: ov.id,
      hash: ov.hash,
      nameEn: ov.dn,
      nameZh: ov.dnZh,
      nameZhTw: ov.dnZhTw,
      displayName,
      statLines,
      searchText,
      ...(ov.icon ? { icon: ov.icon } : {}),
    };
  });
}

function matchDesecratedOverride(
  rawName: string,
  overrides: readonly Poe2TimelessDesecratedOverride[],
): Poe2TimelessDesecratedOverride | undefined {
  const needle = toSimplifiedZh(rawName.trim()).toLowerCase();
  if (!needle) return undefined;
  return overrides.find(ov =>
    [ov.dn, ov.dnZh, ov.dnZhTw, ov.id].some(v => toSimplifiedZh(v.trim()).toLowerCase() === needle),
  );
}

function resolveUniqueDesecratedOverrides(
  rawNames: readonly string[] | undefined,
  overrides: readonly Poe2TimelessDesecratedOverride[],
): Poe2TimelessDesecratedOverride[] {
  if (!rawNames?.length) return [];
  const resolved: Poe2TimelessDesecratedOverride[] = [];
  const seen = new Set<string>();
  for (const raw of rawNames) {
    if (!raw?.trim()) continue;
    const ov = matchDesecratedOverride(raw, overrides);
    if (!ov || seen.has(ov.id)) continue;
    seen.add(ov.id);
    resolved.push(ov);
    if (resolved.length >= 2) break;
  }
  return resolved;
}

// ---------------------------------------------------------------------------
// Zero-allocation inline TinyMT32 matching `poe2TimelessSolver.ts` bit-for-bit
// ---------------------------------------------------------------------------

function mix32(x: number, mult: number): number {
  return Math.imul((x ^ (x >>> 27)) >>> 0, mult) >>> 0;
}

/**
 * Exact zero-allocation Step 1: `new Poe2TinyMt32([seed, version, 1, slotIndex, 0]).roll(65536) - 32768`.
 * Note: `65536` divides `2^32` evenly (`limit === 2^32`), so rejection loop never retries.
 */
function fastComputeBreakValue(seed: number, version: number, slotIndex: number): number {
  let s0 = 0;
  let s1 = MAT1;
  let s2 = MAT2;
  let s3 = TMAT;

  // count = 5, initRounds = 8 -> j = 0..6
  let r = mix32((s0 ^ s1 ^ s3) >>> 0, 1664525);
  s1 = (s1 + r) >>> 0;
  r = (r + 5) >>> 0;
  s2 = (s2 + r) >>> 0;
  s0 = r;

  // j = 0, i = 1, key = seed
  r = mix32((s1 ^ s2 ^ s0) >>> 0, 1664525);
  s2 = (s2 + r) >>> 0;
  r = (r + (seed >>> 0) + 1) >>> 0;
  s3 = (s3 + r) >>> 0;
  s1 = r;

  // j = 1, i = 2, key = version
  r = mix32((s2 ^ s3 ^ s1) >>> 0, 1664525);
  s3 = (s3 + r) >>> 0;
  r = (r + (version >>> 0) + 2) >>> 0;
  s0 = (s0 + r) >>> 0;
  s2 = r;

  // j = 2, i = 3, key = 1
  r = mix32((s3 ^ s0 ^ s2) >>> 0, 1664525);
  s0 = (s0 + r) >>> 0;
  r = (r + 1 + 3) >>> 0;
  s1 = (s1 + r) >>> 0;
  s3 = r;

  // j = 3, i = 0, key = slotIndex
  r = mix32((s0 ^ s1 ^ s3) >>> 0, 1664525);
  s1 = (s1 + r) >>> 0;
  r = (r + (slotIndex >>> 0) + 0) >>> 0;
  s2 = (s2 + r) >>> 0;
  s0 = r;

  // j = 4, i = 1, key = 0
  r = mix32((s1 ^ s2 ^ s0) >>> 0, 1664525);
  s2 = (s2 + r) >>> 0;
  r = (r + 1) >>> 0;
  s3 = (s3 + r) >>> 0;
  s1 = r;

  // j = 5, i = 2, key = 0 (j >= count)
  r = mix32((s2 ^ s3 ^ s1) >>> 0, 1664525);
  s3 = (s3 + r) >>> 0;
  r = (r + 2) >>> 0;
  s0 = (s0 + r) >>> 0;
  s2 = r;

  // j = 6, i = 3, key = 0 (j >= count)
  r = mix32((s3 ^ s0 ^ s2) >>> 0, 1664525);
  s0 = (s0 + r) >>> 0;
  r = (r + 3) >>> 0;
  s1 = (s1 + r) >>> 0;
  s3 = r;

  // k = 0, i = 0
  r = mix32((s0 + s1 + s3) >>> 0, 1566083941);
  s1 = (s1 ^ r) >>> 0;
  s2 = (s2 ^ r) >>> 0;
  s0 = r;

  // k = 1, i = 1
  r = mix32((s1 + s2 + s0) >>> 0, 1566083941);
  s2 = (s2 ^ r) >>> 0;
  r = (r - 1) >>> 0;
  s3 = (s3 ^ r) >>> 0;
  s1 = r;

  // k = 2, i = 2
  r = mix32((s2 + s3 + s1) >>> 0, 1566083941);
  s3 = (s3 ^ r) >>> 0;
  r = (r - 2) >>> 0;
  s0 = (s0 ^ r) >>> 0;
  s2 = r;

  // k = 3, i = 3
  r = mix32((s3 + s0 + s2) >>> 0, 1566083941);
  s0 = (s0 ^ r) >>> 0;
  r = (r - 3) >>> 0;
  s1 = (s1 ^ r) >>> 0;
  s3 = r;

  // 8 warmup transitions + 1 draw transition = 9 advances
  for (let w = 0; w < 9; w++) {
    const a = (s3 ^ (s3 << 1)) >>> 0;
    let b = ((s0 & 0x7fffffff) ^ s1 ^ s2) >>> 0;
    b = (b ^ (b >>> 1) ^ a) >>> 0;
    const oddMask = (b & 1) !== 0 ? 0xffffffff : 0;
    s0 = s1;
    s1 = (s2 ^ (MAT1 & oddMask)) >>> 0;
    s2 = (a ^ (b << 10) ^ (MAT2 & oddMask)) >>> 0;
    s3 = b;
  }

  const outB = (s0 + (s2 >>> 8)) >>> 0;
  const val = (s3 ^ outB ^ ((outB & 1) !== 0 ? TMAT : 0)) >>> 0;
  return (val & 0xffff) - 32768;
}

const ROLL_101_LIMIT = UINT32_RANGE - (UINT32_RANGE % 101);

interface PreparedPool {
  len: number;
  indices: Uint16Array;
  weights: Uint32Array;
  totals: Uint32Array;
  limits: Float64Array;
}

function preparePool(pool: readonly Poe2TimelessPoolEntry[]): PreparedPool {
  let count = 0;
  for (let i = 0; i < pool.length; i++) {
    if (pool[i]!.weight > 0) count++;
  }
  const indices = new Uint16Array(count);
  const weights = new Uint32Array(count);
  const totals = new Uint32Array(count);
  const limits = new Float64Array(count);
  let total = 0;
  let pos = 0;
  for (let i = 0; i < pool.length; i++) {
    const w = pool[i]!.weight;
    if (w <= 0) continue;
    total += w;
    indices[pos] = i;
    weights[pos] = w;
    totals[pos] = total;
    limits[pos] = total <= 1 ? 0 : UINT32_RANGE - (UINT32_RANGE % total);
    pos++;
  }
  return { len: count, indices, weights, totals, limits };
}

/**
 * Exact zero-allocation Step 2 matching `rollPoe2ConqueredNotablePoolIndex`.
 */
function fastRollPoolIndex(
  notableNodeId: number,
  breakValueU16: number,
  prep: PreparedPool,
): number {
  let s0 = 0;
  let s1 = MAT1;
  let s2 = MAT2;
  let s3 = TMAT;

  // count = 3, keys = [notableNodeId, breakValueU16, 12345], initRounds = 8 -> j = 0..6
  let r = mix32((s0 ^ s1 ^ s3) >>> 0, 1664525);
  s1 = (s1 + r) >>> 0;
  r = (r + 3) >>> 0;
  s2 = (s2 + r) >>> 0;
  s0 = r;

  // j = 0, i = 1, key = notableNodeId
  r = mix32((s1 ^ s2 ^ s0) >>> 0, 1664525);
  s2 = (s2 + r) >>> 0;
  r = (r + (notableNodeId >>> 0) + 1) >>> 0;
  s3 = (s3 + r) >>> 0;
  s1 = r;

  // j = 1, i = 2, key = breakValueU16
  r = mix32((s2 ^ s3 ^ s1) >>> 0, 1664525);
  s3 = (s3 + r) >>> 0;
  r = (r + (breakValueU16 >>> 0) + 2) >>> 0;
  s0 = (s0 + r) >>> 0;
  s2 = r;

  // j = 2, i = 3, key = 12345
  r = mix32((s3 ^ s0 ^ s2) >>> 0, 1664525);
  s0 = (s0 + r) >>> 0;
  r = (r + 12345 + 3) >>> 0;
  s1 = (s1 + r) >>> 0;
  s3 = r;

  // j = 3, i = 0, key = 0
  r = mix32((s0 ^ s1 ^ s3) >>> 0, 1664525);
  s1 = (s1 + r) >>> 0;
  s2 = (s2 + r) >>> 0;
  s0 = r;

  // j = 4, i = 1, key = 0
  r = mix32((s1 ^ s2 ^ s0) >>> 0, 1664525);
  s2 = (s2 + r) >>> 0;
  r = (r + 1) >>> 0;
  s3 = (s3 + r) >>> 0;
  s1 = r;

  // j = 5, i = 2, key = 0
  r = mix32((s2 ^ s3 ^ s1) >>> 0, 1664525);
  s3 = (s3 + r) >>> 0;
  r = (r + 2) >>> 0;
  s0 = (s0 + r) >>> 0;
  s2 = r;

  // j = 6, i = 3, key = 0
  r = mix32((s3 ^ s0 ^ s2) >>> 0, 1664525);
  s0 = (s0 + r) >>> 0;
  r = (r + 3) >>> 0;
  s1 = (s1 + r) >>> 0;
  s3 = r;

  // k = 0..3
  r = mix32((s0 + s1 + s3) >>> 0, 1566083941);
  s1 = (s1 ^ r) >>> 0;
  s2 = (s2 ^ r) >>> 0;
  s0 = r;

  r = mix32((s1 + s2 + s0) >>> 0, 1566083941);
  s2 = (s2 ^ r) >>> 0;
  r = (r - 1) >>> 0;
  s3 = (s3 ^ r) >>> 0;
  s1 = r;

  r = mix32((s2 + s3 + s1) >>> 0, 1566083941);
  s3 = (s3 ^ r) >>> 0;
  r = (r - 2) >>> 0;
  s0 = (s0 ^ r) >>> 0;
  s2 = r;

  r = mix32((s3 + s0 + s2) >>> 0, 1566083941);
  s0 = (s0 ^ r) >>> 0;
  r = (r - 3) >>> 0;
  s1 = (s1 ^ r) >>> 0;
  s3 = r;

  // 8 warmup transitions
  for (let w = 0; w < 8; w++) {
    const a = (s3 ^ (s3 << 1)) >>> 0;
    let b = ((s0 & 0x7fffffff) ^ s1 ^ s2) >>> 0;
    b = (b ^ (b >>> 1) ^ a) >>> 0;
    const oddMask = (b & 1) !== 0 ? 0xffffffff : 0;
    s0 = s1;
    s1 = (s2 ^ (MAT1 & oddMask)) >>> 0;
    s2 = (a ^ (b << 10) ^ (MAT2 & oddMask)) >>> 0;
    s3 = b;
  }

  // Discard initial rng.roll(101)
  for (;;) {
    const a = (s3 ^ (s3 << 1)) >>> 0;
    let b = ((s0 & 0x7fffffff) ^ s1 ^ s2) >>> 0;
    b = (b ^ (b >>> 1) ^ a) >>> 0;
    const oddMask = (b & 1) !== 0 ? 0xffffffff : 0;
    s0 = s1;
    s1 = (s2 ^ (MAT1 & oddMask)) >>> 0;
    s2 = (a ^ (b << 10) ^ (MAT2 & oddMask)) >>> 0;
    s3 = b;
    const outB = (s0 + (s2 >>> 8)) >>> 0;
    const val = (s3 ^ outB ^ ((outB & 1) !== 0 ? TMAT : 0)) >>> 0;
    if (val < ROLL_101_LIMIT) break;
  }

  let pick = 0;
  const { len, indices, weights, totals, limits } = prep;
  for (let i = 0; i < len; i++) {
    const total = totals[i]!;
    const weight = weights[i]!;
    if (total <= 1) {
      if (0 < weight) pick = indices[i]!;
      continue;
    }
    const limit = limits[i]!;
    let val = 0;
    for (;;) {
      const a = (s3 ^ (s3 << 1)) >>> 0;
      let b = ((s0 & 0x7fffffff) ^ s1 ^ s2) >>> 0;
      b = (b ^ (b >>> 1) ^ a) >>> 0;
      const oddMask = (b & 1) !== 0 ? 0xffffffff : 0;
      s0 = s1;
      s1 = (s2 ^ (MAT1 & oddMask)) >>> 0;
      s2 = (a ^ (b << 10) ^ (MAT2 & oddMask)) >>> 0;
      s3 = b;
      const outB = (s0 + (s2 >>> 8)) >>> 0;
      val = (s3 ^ outB ^ ((outB & 1) !== 0 ? TMAT : 0)) >>> 0;
      if (val < limit) break;
    }
    if (val % total < weight) {
      pick = indices[i]!;
    }
  }
  return pick;
}

/**
 * Exact zero-allocation Step 3 first-override index roll matching `resolvePoe2DesecratedOverrideNodeIds`.
 */
function fastRollFirstDesecratedIndex(
  acc1: number,
  breakValueU16: number,
  key3: number,
  n: number,
  limitN: number,
): number {
  if (n <= 1) return 0;
  let s0 = 0;
  let s1 = MAT1;
  let s2 = MAT2;
  let s3 = TMAT;

  let r = mix32((s0 ^ s1 ^ s3) >>> 0, 1664525);
  s1 = (s1 + r) >>> 0;
  r = (r + 3) >>> 0;
  s2 = (s2 + r) >>> 0;
  s0 = r;

  r = mix32((s1 ^ s2 ^ s0) >>> 0, 1664525);
  s2 = (s2 + r) >>> 0;
  r = (r + (acc1 >>> 0) + 1) >>> 0;
  s3 = (s3 + r) >>> 0;
  s1 = r;

  r = mix32((s2 ^ s3 ^ s1) >>> 0, 1664525);
  s3 = (s3 + r) >>> 0;
  r = (r + (breakValueU16 >>> 0) + 2) >>> 0;
  s0 = (s0 + r) >>> 0;
  s2 = r;

  r = mix32((s3 ^ s0 ^ s2) >>> 0, 1664525);
  s0 = (s0 + r) >>> 0;
  r = (r + (key3 >>> 0) + 3) >>> 0;
  s1 = (s1 + r) >>> 0;
  s3 = r;

  r = mix32((s0 ^ s1 ^ s3) >>> 0, 1664525);
  s1 = (s1 + r) >>> 0;
  s2 = (s2 + r) >>> 0;
  s0 = r;

  r = mix32((s1 ^ s2 ^ s0) >>> 0, 1664525);
  s2 = (s2 + r) >>> 0;
  r = (r + 1) >>> 0;
  s3 = (s3 + r) >>> 0;
  s1 = r;

  r = mix32((s2 ^ s3 ^ s1) >>> 0, 1664525);
  s3 = (s3 + r) >>> 0;
  r = (r + 2) >>> 0;
  s0 = (s0 + r) >>> 0;
  s2 = r;

  r = mix32((s3 ^ s0 ^ s2) >>> 0, 1664525);
  s0 = (s0 + r) >>> 0;
  r = (r + 3) >>> 0;
  s1 = (s1 + r) >>> 0;
  s3 = r;

  r = mix32((s0 + s1 + s3) >>> 0, 1566083941);
  s1 = (s1 ^ r) >>> 0;
  s2 = (s2 ^ r) >>> 0;
  s0 = r;

  r = mix32((s1 + s2 + s0) >>> 0, 1566083941);
  s2 = (s2 ^ r) >>> 0;
  r = (r - 1) >>> 0;
  s3 = (s3 ^ r) >>> 0;
  s1 = r;

  r = mix32((s2 + s3 + s1) >>> 0, 1566083941);
  s3 = (s3 ^ r) >>> 0;
  r = (r - 2) >>> 0;
  s0 = (s0 ^ r) >>> 0;
  s2 = r;

  r = mix32((s3 + s0 + s2) >>> 0, 1566083941);
  s0 = (s0 ^ r) >>> 0;
  r = (r - 3) >>> 0;
  s1 = (s1 ^ r) >>> 0;
  s3 = r;

  for (let w = 0; w < 8; w++) {
    const a = (s3 ^ (s3 << 1)) >>> 0;
    let b = ((s0 & 0x7fffffff) ^ s1 ^ s2) >>> 0;
    b = (b ^ (b >>> 1) ^ a) >>> 0;
    const oddMask = (b & 1) !== 0 ? 0xffffffff : 0;
    s0 = s1;
    s1 = (s2 ^ (MAT1 & oddMask)) >>> 0;
    s2 = (a ^ (b << 10) ^ (MAT2 & oddMask)) >>> 0;
    s3 = b;
  }

  for (;;) {
    const a = (s3 ^ (s3 << 1)) >>> 0;
    let b = ((s0 & 0x7fffffff) ^ s1 ^ s2) >>> 0;
    b = (b ^ (b >>> 1) ^ a) >>> 0;
    const oddMask = (b & 1) !== 0 ? 0xffffffff : 0;
    s0 = s1;
    s1 = (s2 ^ (MAT1 & oddMask)) >>> 0;
    s2 = (a ^ (b << 10) ^ (MAT2 & oddMask)) >>> 0;
    s3 = b;
    const outB = (s0 + (s2 >>> 8)) >>> 0;
    const val = (s3 ^ outB ^ ((outB & 1) !== 0 ? TMAT : 0)) >>> 0;
    if (val < limitN) return val % n;
  }
}

function getOrBuildSocketSeedTable(
  dataset: TimelessJewelDataset,
  treeKey: string,
  jewelKey: Poe2TimelessFinderJewelId,
  socketNodeId: number,
  socketMeta: Poe2TimelessSocketMeta,
  pool: readonly Poe2TimelessPoolEntry[],
): SocketSeedTable {
  const cacheKey = `${treeKey}:${jewelKey}:${socketNodeId}`;
  let perDataset = socketTableCache.get(dataset);
  if (!perDataset) {
    perDataset = new Map();
    socketTableCache.set(dataset, perDataset);
  }
  const existing = perDataset.get(cacheKey);
  if (existing) {
    perDataset.delete(cacheKey);
    perDataset.set(cacheKey, existing);
    return existing;
  }

  const meta = POE2_JEWEL_META[jewelKey];
  const minSeed = meta.minSeed;
  const numSeeds = meta.maxSeed - meta.minSeed + 1;
  const candidates = socketMeta.candidates;
  const numCandidates = candidates.length;
  const prep = preparePool(pool);

  const breakValues = new Int16Array(numSeeds);
  const poolIndices = new Uint8Array(numSeeds * numCandidates);

  // Cache per-notable roll across repeated 16-bit break values (birthday paradox saves ~38% on 30,899 seeds)
  const breakMemo = new Int16Array(65536);

  for (let s = 0; s < numSeeds; s++) {
    breakValues[s] = fastComputeBreakValue(minSeed + s, meta.version, socketMeta.slot);
  }

  for (let c = 0; c < numCandidates; c++) {
    const nodeId = candidates[c]!;
    breakMemo.fill(-1);
    for (let s = 0; s < numSeeds; s++) {
      const bvU16 = breakValues[s]! & 0xffff;
      let pick = breakMemo[bvU16]!;
      if (pick < 0) {
        pick = fastRollPoolIndex(nodeId, bvU16, prep);
        breakMemo[bvU16] = pick;
      }
      poolIndices[s * numCandidates + c] = pick;
    }
  }

  const table: SocketSeedTable = {
    minSeed,
    numSeeds,
    candidateIds: candidates,
    breakValues,
    poolIndices,
  };
  perDataset.set(cacheKey, table);
  if (perDataset.size > MAX_SOCKET_TABLE_CACHE) {
    const oldestKey = perDataset.keys().next().value;
    if (oldestKey !== undefined) perDataset.delete(oldestKey);
  }
  return table;
}

function nearbyKeystonesForSocket(
  tree: PassiveTreeData,
  socket: PassiveNode,
  allocated: ReadonlySet<number>,
): PassiveNode[] {
  const radiusPx = getJewelRadiusPx('Very Large', 'poe2', tree.version);
  const r2 = radiusPx * radiusPx;
  return Object.values(tree.nodes)
    .filter(n => n.kind === 'keystone' && !n.ascendancyId && !n.isClassOptionShadow && sqDist(n, socket) <= r2)
    .sort((a, b) => Number(allocated.has(b.id)) - Number(allocated.has(a.id)) || sqDist(a, socket) - sqDist(b, socket) || a.id - b.id);
}

/**
 * Search all valid PoE 2 Timeless Jewel seeds (`7,901` Heroic Tragedy / `30,899` Undying Hate)
 * directly from `poe2SolverByTree` metadata with 100% parity against `solvePoe2TimelessSocket`.
 */
export function searchPoe2TimelessJewelSeeds(params: Poe2TimelessSeedSearchParams): Poe2TimelessSeedMatch[] {
  const { tree, jewelKey, socketNodeId, desiredMods, scope } = params;
  if (tree.game !== 'poe2') return [];
  const meta = POE2_JEWEL_META[jewelKey];
  if (!meta) throw new RangeError(`Unknown PoE 2 Timeless Jewel: ${String(jewelKey)}`);
  if (scope !== 'allocated' && scope !== 'all_in_radius') {
    throw new RangeError(`Invalid search scope: ${String(scope)}`);
  }

  const socketNode = tree.nodes[socketNodeId];
  if (!socketNode || socketNode.kind !== 'jewel' || socketNode.ascendancyId) return [];

  const data = params.dataset !== undefined ? params.dataset : getTimelessJewelData('poe2');
  const treeKey = normalizePoe2SolverTreeVersion(tree.version);
  const solverData = getPoe2TimelessTreeSolverData(treeKey, data);
  if (!data || !solverData) return [];

  const socketKey = String(socketNodeId);
  if (!Object.prototype.hasOwnProperty.call(solverData.sockets, socketKey)) return [];
  const socketMeta = solverData.sockets[socketKey];
  if (!socketMeta?.candidates.length) return [];

  const pool = solverData.pools[meta.poolKey];
  if (!pool?.length) return [];

  const locale = params.locale ?? 'en';
  const limit = params.limit ?? 50;
  const minTotalWeight = params.minTotalWeight ?? -Infinity;
  if (!Number.isInteger(limit) || limit < 0 || (!Number.isFinite(minTotalWeight) && minTotalWeight !== -Infinity)) {
    throw new RangeError('Invalid limit or minimum score');
  }
  if (limit === 0) return [];

  const specificConqueror =
    params.conqueror && params.conqueror !== 'any'
      ? resolveCanonicalConqueror(jewelKey, params.conqueror)
      : undefined;

  if (params.exactSeed !== undefined) {
    if (!Number.isInteger(params.exactSeed) || params.exactSeed < meta.minSeed || params.exactSeed > meta.maxSeed) {
      return [];
    }
  }

  const poolIndexByPassiveId = new Map<string, number>();
  for (let i = 0; i < pool.length; i++) {
    poolIndexByPassiveId.set(pool[i]!.id, i);
  }

  const requestedPoolIndices: number[] = [];
  const requestedWeights: number[] = [];
  const requestedMinCounts: number[] = [];
  const requestedIds: string[] = [];
  const seenDesired = new Set<string>();
  const isDesiredPoolIdx = new Uint8Array(pool.length);

  for (const mod of desiredMods) {
    const pIdx = poolIndexByPassiveId.get(mod.passiveId);
    const minCount = mod.minCount ?? 0;
    if (
      pIdx === undefined ||
      !Number.isFinite(mod.weight) ||
      !Number.isInteger(minCount) ||
      minCount < 0
    ) {
      throw new RangeError(`Invalid desired PoE 2 Timeless modifier: ${mod.passiveId}`);
    }
    if (seenDesired.has(mod.passiveId)) {
      throw new RangeError(`Duplicate desired PoE 2 Timeless modifier: ${mod.passiveId}`);
    }
    seenDesired.add(mod.passiveId);
    requestedPoolIndices.push(pIdx);
    requestedWeights.push(mod.weight);
    requestedMinCounts.push(minCount);
    requestedIds.push(mod.passiveId);
    isDesiredPoolIdx[pIdx] = 1;
  }

  const allocated = params.allocatedNodeIds instanceof Set
    ? params.allocatedNodeIds
    : new Set(params.allocatedNodeIds);

  const selectedSet = params.selectedNodeIds ? new Set(params.selectedNodeIds) : null;
  if (selectedSet && selectedSet.size === 0) return [];

  const allCandidates = socketMeta.candidates;
  const nCandidates = allCandidates.length;
  const targetCandidateIndices: number[] = [];
  const targetCandidateMask = new Uint8Array(nCandidates);
  const allocatedCandidateMask = new Uint8Array(nCandidates);

  for (let c = 0; c < nCandidates; c++) {
    const nodeId = allCandidates[c]!;
    if (!tree.nodes[nodeId]) continue;
    const isAlloc = allocated.has(nodeId);
    if (isAlloc) allocatedCandidateMask[c] = 1;
    const included = selectedSet
      ? selectedSet.has(nodeId)
      : scope === 'all_in_radius' || isAlloc;
    if (included) {
      targetCandidateIndices.push(c);
      targetCandidateMask[c] = 1;
    }
  }
  if (!targetCandidateIndices.length) return [];

  const activeOverrides =
    jewelKey === 'undyingHate'
      ? resolveUniqueDesecratedOverrides(params.desecratedOverrideNames, solverData.desecratedOverrides)
      : [];
  const requireOverridesOnTarget = Boolean(
    jewelKey === 'undyingHate' && params.requireDesecratedOverrideOnTarget && activeOverrides.length > 0,
  );
  const hasOverrides = activeOverrides.length > 0;
  const ovAcc1 = hasOverrides ? ((activeOverrides[0]!.hash + socketMeta.hashBase) >>> 0) : 0;
  const ovKey3 = hasOverrides ? ((allCandidates[0]! & 1) === 1 ? allCandidates[nCandidates - 1]! : socketNodeId) : 0;
  const ovLimitN = nCandidates > 1 ? UINT32_RANGE - (UINT32_RANGE % nCandidates) : 0;
  const ovSecondOffset =
    activeOverrides.length > 1 && nCandidates >= 2
      ? nCandidates === 2
        ? 1
        : (((activeOverrides[1]!.hash + ovAcc1) >>> 0) % (nCandidates - 2)) + 1
      : -1;

  const hasDesired = requestedPoolIndices.length > 0;
  const poolCount = pool.length;
  const counts = new Uint16Array(poolCount);

  type Ranked = {
    seed: number;
    score: number;
    matched: number;
    allocatedMatched: number;
    overrideTargetHits: number;
    overrideAllocHits: number;
    ovIdx1: number;
    ovIdx2: number;
  };

  const compare = (a: Ranked, b: Ranked) =>
    b.score - a.score ||
    b.overrideTargetHits - a.overrideTargetHits ||
    b.overrideAllocHits - a.overrideAllocHits ||
    b.matched - a.matched ||
    b.allocatedMatched - a.allocatedMatched ||
    a.seed - b.seed;

  const winners: Ranked[] = [];
  const tLen = targetCandidateIndices.length;
  const reqLen = requestedPoolIndices.length;

  if (params.exactSeed !== undefined) {
    // Direct single-seed evaluation (no full socket table build required)
    const seed = params.exactSeed;
    const prep = preparePool(pool);
    const bv = fastComputeBreakValue(seed, meta.version, socketMeta.slot);
    const bvU16 = bv & 0xffff;
    const ovIdx1 = hasOverrides
      ? fastRollFirstDesecratedIndex(ovAcc1, bvU16, ovKey3, nCandidates, ovLimitN)
      : -1;
    const ovIdx2 = ovIdx1 >= 0 && ovSecondOffset >= 0 ? (ovIdx1 + ovSecondOffset) % nCandidates : -1;

    let ovTargetHits = 0;
    let ovAllocHits = 0;
    if (ovIdx1 >= 0) {
      if (targetCandidateMask[ovIdx1]) ovTargetHits++;
      if (allocatedCandidateMask[ovIdx1]) ovAllocHits++;
    }
    if (ovIdx2 >= 0) {
      if (targetCandidateMask[ovIdx2]) ovTargetHits++;
      if (allocatedCandidateMask[ovIdx2]) ovAllocHits++;
    }
    const expectedOverrides = activeOverrides.length > 1 && nCandidates >= 2 ? 2 : activeOverrides.length > 0 ? 1 : 0;
    const overrideOk = !requireOverridesOnTarget || ovTargetHits === expectedOverrides;

    let matched = 0;
    let allocatedMatched = 0;
    counts.fill(0);
    for (let i = 0; i < tLen; i++) {
      const c = targetCandidateIndices[i]!;
      if (c === ovIdx1 || c === ovIdx2) continue;
      const pIdx = fastRollPoolIndex(allCandidates[c]!, bvU16, prep);
      counts[pIdx]!++;
      if (!hasDesired || isDesiredPoolIdx[pIdx]) {
        matched++;
        if (allocatedCandidateMask[c]) allocatedMatched++;
      }
    }
    let score = 0;
    let acceptable = overrideOk;
    for (let r = 0; r < reqLen; r++) {
      const cnt = counts[requestedPoolIndices[r]!]!;
      score += cnt * requestedWeights[r]!;
      if (cnt < requestedMinCounts[r]!) acceptable = false;
    }
    score = normalizeScore(score);
    if (acceptable && score >= minTotalWeight) {
      winners.push({
        seed,
        score,
        matched,
        allocatedMatched,
        overrideTargetHits: ovTargetHits,
        overrideAllocHits: ovAllocHits,
        ovIdx1,
        ovIdx2,
      });
    }
  } else {
    const table = getOrBuildSocketSeedTable(data, treeKey, jewelKey, socketNodeId, socketMeta, pool);
    const { minSeed, numSeeds, breakValues, poolIndices } = table;
    const expectedOverrides = activeOverrides.length > 1 && nCandidates >= 2 ? 2 : activeOverrides.length > 0 ? 1 : 0;
    const ovMemo = hasOverrides ? new Int16Array(65536).fill(-1) : null;

    for (let s = 0; s < numSeeds; s++) {
      let ovIdx1 = -1;
      let ovIdx2 = -1;
      let ovTargetHits = 0;
      let ovAllocHits = 0;

      if (ovMemo) {
        const bvU16 = breakValues[s]! & 0xffff;
        ovIdx1 = ovMemo[bvU16]!;
        if (ovIdx1 < 0) {
          ovIdx1 = fastRollFirstDesecratedIndex(ovAcc1, bvU16, ovKey3, nCandidates, ovLimitN);
          ovMemo[bvU16] = ovIdx1;
        }
        if (ovSecondOffset >= 0) {
          ovIdx2 = (ovIdx1 + ovSecondOffset) % nCandidates;
        }
        if (targetCandidateMask[ovIdx1]) ovTargetHits++;
        if (allocatedCandidateMask[ovIdx1]) ovAllocHits++;
        if (ovIdx2 >= 0) {
          if (targetCandidateMask[ovIdx2]) ovTargetHits++;
          if (allocatedCandidateMask[ovIdx2]) ovAllocHits++;
        }
        if (requireOverridesOnTarget && ovTargetHits < expectedOverrides) continue;
      }

      const rowBase = s * nCandidates;
      let matched = 0;
      let allocatedMatched = 0;

      for (let i = 0; i < tLen; i++) {
        const c = targetCandidateIndices[i]!;
        if (c === ovIdx1 || c === ovIdx2) continue;
        const pIdx = poolIndices[rowBase + c]!;
        counts[pIdx]!++;
        if (!hasDesired || isDesiredPoolIdx[pIdx]) {
          matched++;
          if (allocatedCandidateMask[c]) allocatedMatched++;
        }
      }

      let score = 0;
      let acceptable = true;
      for (let r = 0; r < reqLen; r++) {
        const cnt = counts[requestedPoolIndices[r]!]!;
        if (cnt < requestedMinCounts[r]!) {
          acceptable = false;
          break;
        }
        score += cnt * requestedWeights[r]!;
      }
      score = normalizeScore(score);
      if (acceptable && score < minTotalWeight) {
        acceptable = false;
      }

      // Reset touched counts cleanly
      for (let i = 0; i < tLen; i++) {
        const c = targetCandidateIndices[i]!;
        if (c === ovIdx1 || c === ovIdx2) continue;
        counts[poolIndices[rowBase + c]!] = 0;
      }

      if (!acceptable) continue;

      const row: Ranked = {
        seed: minSeed + s,
        score,
        matched,
        allocatedMatched,
        overrideTargetHits: ovTargetHits,
        overrideAllocHits: ovAllocHits,
        ovIdx1,
        ovIdx2,
      };
      if (winners.length === limit && compare(row, winners[winners.length - 1]!) >= 0) continue;
      let lo = 0;
      let hi = winners.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (compare(row, winners[mid]!) < 0) hi = mid;
        else lo = mid + 1;
      }
      winners.splice(lo, 0, row);
      if (winners.length > limit) winners.pop();
    }
  }

  if (!winners.length) return [];

  // Hydrate detailed results ONLY for the Top-K winners
  const legionById = getLegionById(data);
  const prepForExact = params.exactSeed !== undefined ? preparePool(pool) : null;
  const cachedTable =
    params.exactSeed === undefined
      ? getOrBuildSocketSeedTable(data, treeKey, jewelKey, socketNodeId, socketMeta, pool)
      : null;

  let keystoneReplaces: Poe2TimelessSeedMatch['keystoneReplaces'];
  if (specificConqueror) {
    const jewelInfo = listPoe2TimelessFinderJewels(locale, data).find(j => j.id === jewelKey);
    const conquerorInfo = jewelInfo?.conquerors.find(c => c.id === specificConqueror);
    if (conquerorInfo) {
      const ksList = nearbyKeystonesForSocket(tree, socketNode, allocated).map(ks => ({
        targetKeystoneNodeId: ks.id,
        targetKeystoneName: localizeText(ks.name, locale),
        newKeystoneName: conquerorInfo.keystoneName,
        stats: conquerorInfo.stats,
      }));
      if (ksList.length > 0) keystoneReplaces = ksList;
    }
  }

  const localizePoolPassive = (row: LegionPassiveRow) => ({
    name:
      locale === 'zh-TW'
        ? (row.dnZhTw ?? row.dnZh ?? row.dn)
        : locale === 'zh-CN'
          ? (row.dnZh ?? row.dn)
          : row.dn,
    stats: row.sd.map(line => localizePoe2FinderStat(line, locale)),
  });

  const localizeOverride = (ov: Poe2TimelessDesecratedOverride) => ({
    name: locale === 'zh-TW' ? ov.dnZhTw : locale === 'zh-CN' ? ov.dnZh : ov.dn,
    stats: (locale === 'zh-TW' ? ov.sdZhTw : locale === 'zh-CN' ? ov.sdZh : ov.sd).map(cleanMarkup),
  });

  return winners.map(row => {
    const matchedCounts: Record<string, number> = {};
    for (const id of requestedIds) matchedCounts[id] = 0;

    const exactBvU16 =
      prepForExact ? fastComputeBreakValue(row.seed, meta.version, socketMeta.slot) & 0xffff : 0;
    const rowBase = cachedTable ? (row.seed - cachedTable.minSeed) * nCandidates : 0;

    const notableChanges: Poe2TimelessNotableChange[] = [];
    for (let i = 0; i < tLen; i++) {
      const c = targetCandidateIndices[i]!;
      const nodeId = allCandidates[c]!;
      const node = tree.nodes[nodeId]!;
      const isAlloc = Boolean(allocatedCandidateMask[c]);
      const nodeName = localizeText(node.name, locale);

      if (c === row.ovIdx1 || c === row.ovIdx2) {
        const slot = (c === row.ovIdx1 ? 1 : 2) as 1 | 2;
        const ov = activeOverrides[slot - 1]!;
        const loc = localizeOverride(ov);
        notableChanges.push({
          nodeId,
          nodeName,
          allocated: isAlloc,
          passiveId: ov.id,
          replacementName: loc.name,
          stats: loc.stats,
          ...(ov.icon ? { icon: ov.icon } : {}),
          source: 'desecrated_override',
          overrideSlot: slot,
        });
        continue;
      }

      const pIdx = cachedTable
        ? cachedTable.poolIndices[rowBase + c]!
        : fastRollPoolIndex(nodeId, exactBvU16, prepForExact!);
      const poolEntry = pool[pIdx]!;
      const passiveRow = legionById.get(poolEntry.id);
      if (!passiveRow) continue;
      if (hasDesired) {
        if (isDesiredPoolIdx[pIdx]) {
          matchedCounts[poolEntry.id] = (matchedCounts[poolEntry.id] ?? 0) + 1;
        }
      } else {
        matchedCounts[poolEntry.id] = (matchedCounts[poolEntry.id] ?? 0) + 1;
      }
      const loc = localizePoolPassive(passiveRow);
      notableChanges.push({
        nodeId,
        nodeName,
        allocated: isAlloc,
        passiveId: poolEntry.id,
        replacementName: loc.name,
        stats: loc.stats,
        ...(passiveRow.icon ? { icon: passiveRow.icon } : {}),
        source: 'conquered',
        ...(isDesiredPoolIdx[pIdx] ? { matchedPassiveId: poolEntry.id } : {}),
      });
    }

    notableChanges.sort(
      (a, b) =>
        Number(b.source === 'desecrated_override') - Number(a.source === 'desecrated_override') ||
        Number(Boolean(b.matchedPassiveId)) - Number(Boolean(a.matchedPassiveId)) ||
        Number(b.allocated) - Number(a.allocated) ||
        a.nodeId - b.nodeId,
    );

    let desecratedOverrideHits: Poe2TimelessDesecratedOverrideHit[] | undefined;
    if (hasOverrides && row.ovIdx1 >= 0) {
      desecratedOverrideHits = [];
      const pushHit = (slot: 1 | 2, candIdx: number) => {
        const targetNodeId = allCandidates[candIdx]!;
        const targetNode = tree.nodes[targetNodeId];
        const ov = activeOverrides[slot - 1]!;
        const loc = localizeOverride(ov);
        desecratedOverrideHits!.push({
          slot,
          targetNodeId,
          targetNodeName: targetNode ? localizeText(targetNode.name, locale) : `#${targetNodeId}`,
          allocated: Boolean(allocatedCandidateMask[candIdx]),
          inTargetScope: Boolean(targetCandidateMask[candIdx]),
          overrideId: ov.id,
          overrideName: loc.name,
          stats: loc.stats,
          ...(ov.icon ? { icon: ov.icon } : {}),
        });
      };
      pushHit(1, row.ovIdx1);
      if (row.ovIdx2 >= 0 && activeOverrides[1]) pushHit(2, row.ovIdx2);
    }

    return {
      seed: row.seed,
      totalScore: row.score,
      matchedCounts,
      totalMatchedNotables: row.matched,
      allocatedMatchedNotables: row.allocatedMatched,
      notableChanges,
      ...(desecratedOverrideHits ? { desecratedOverrideHits } : {}),
      ...(keystoneReplaces?.length ? { keystoneReplace: keystoneReplaces[0], keystoneReplaces } : {}),
    };
  });
}

function validatePoe2Seed(jewelKey: Poe2TimelessFinderJewelId, seed: number): void {
  const meta = POE2_JEWEL_META[jewelKey];
  if (!meta || !Number.isInteger(seed) || seed < meta.minSeed || seed > meta.maxSeed) {
    throw new RangeError(`Invalid PoE 2 Timeless Jewel seed: ${String(seed)}`);
  }
}

/**
 * Build PoB2 item text for Heroic Tragedy or Undying Hate, including optional
 * Undying Hate desecrated notable overrides and passive grants.
 */
export function buildPoe2TimelessJewelItemText(params: Poe2TimelessJewelItemParams): string {
  const { jewelKey, seed } = params;
  validatePoe2Seed(jewelKey, seed);
  const meta = POE2_JEWEL_META[jewelKey];
  const conqueror = resolveCanonicalConqueror(jewelKey, params.conqueror);
  const seedLine =
    jewelKey === 'undyingHate'
      ? `Glorifying the defilement of ${seed} souls in tribute to ${conqueror}`
      : `Remembrancing ${seed} songworthy deeds by the line of ${conqueror}`;
  const factionLine =
    jewelKey === 'undyingHate'
      ? 'Passives in radius are Conquered by the Abyssals'
      : 'Passives in radius are Conquered by the Kalguur';

  const overrideLines: string[] = [];
  if (jewelKey === 'undyingHate' && params.desecratedOverrideNames?.length) {
    const data = params.dataset !== undefined ? params.dataset : getTimelessJewelData('poe2');
    const solverData = getPoe2TimelessTreeSolverData('1_0', data);
    if (solverData) {
      for (const ov of resolveUniqueDesecratedOverrides(params.desecratedOverrideNames, solverData.desecratedOverrides)) {
        overrideLines.push(`{desecrated}One Conquered Notable Passive Skill becomes ${ov.dn}`);
      }
    } else {
      const seen = new Set<string>();
      for (const raw of params.desecratedOverrideNames) {
        const clean = raw.trim();
        if (!clean || /[\r\n]/.test(clean) || seen.has(clean.toLowerCase())) continue;
        seen.add(clean.toLowerCase());
        overrideLines.push(`{desecrated}One Conquered Notable Passive Skill becomes ${clean}`);
        if (overrideLines.length >= 2) break;
      }
    }
  }

  const grantLines: string[] = [];
  if (jewelKey === 'undyingHate') {
    const seenGrants = new Set<string>();
    for (const grant of params.desecratedPassiveGrants ?? []) {
      for (const line of grant.split(/\r?\n/)) {
        const tags = new Map<string, string>();
        const body = line.replace(/\{([^{}]+)\}/g, (tag: string, name: string) => {
          if (/^(?:(?:variant|group|version|base):|disabled$)/i.test(name)) return '';
          const lowerTag = tag.toLowerCase();
          if (!tags.has(lowerTag)) tags.set(lowerTag, tag);
          return '';
        }).trim();
        if (!body) continue;
        tags.set('{desecrated}', '{desecrated}');
        const key = `${[...tags.keys()].sort().join('')}|${body.replace(/\s+/g, ' ').toLowerCase()}`;
        if (seenGrants.has(key)) continue;
        seenGrants.add(key);
        grantLines.push(`${[...tags.values()].join('')}${body}`);
      }
    }
  }

  return [
    'Rarity: UNIQUE',
    meta.jewelType,
    'Timeless Jewel',
    'Limited to: 1 Historic',
    'Radius: Very Large',
    'Implicits: 0',
    seedLine,
    factionLine,
    ...overrideLines,
    ...grantLines,
    'Historic',
  ].join('\n');
}

interface Poe2TimelessTradeQueryParams {
  jewelKey: Poe2TimelessFinderJewelId;
  seeds: readonly number[];
  conqueror?: string;
  realm?: Poe2TimelessTradeRealm;
  league?: Poe2TimelessTradeLeague;
  status?: Poe2TimelessTradeStatus;
}

export const MAX_POE2_TRADE_QUERY_COMPLEXITY = 250;
export const POE2_TRADE_FILTER_COMPLEXITY = 5;

export interface Poe2TradeQueryShape {
  stats?: readonly { type: string; filters: readonly unknown[] }[];
  filters?: Record<string, unknown>;
  name?: unknown;
  type?: unknown;
}

/** Mirrors upstream PoB2 `TradeHelpers.getQueryComplexity` (HTTP 400 above 250). */
export function estimatePoe2TradeQueryComplexity(query: Poe2TradeQueryShape): number {
  let complexity = 20;
  for (const group of query.stats ?? []) {
    complexity += (group.type === 'weight' ? 40 : 5) + group.filters.length * POE2_TRADE_FILTER_COMPLEXITY;
  }
  for (const section of Object.values(query.filters ?? {})) {
    if (section === null || typeof section !== 'object') continue;
    complexity += 5;
    if ('filters' in section) {
      const inner = (section as { filters?: Record<string, unknown> }).filters;
      for (const key of Object.keys(inner ?? {})) {
        complexity += key === 'account' ? 150 : key === 'price' ? 0 : POE2_TRADE_FILTER_COMPLEXITY;
      }
    }
  }
  if (query.name) complexity += POE2_TRADE_FILTER_COMPLEXITY;
  if (query.type) complexity += POE2_TRADE_FILTER_COMPLEXITY;
  return complexity;
}

/**
 * Build an official PoE 2 Trade2 query JSON & direct search URL for either International
 * (`pathofexile.com/trade2/search/poe2`) or Tencent CN (`poe.game.qq.com/trade2/search/poe2`),
 * enforcing both the official 250-complexity ceiling and the 4,600-character URL safety budget.
 */
export function buildPoe2TimelessTradeQueryJson(params: Poe2TimelessTradeQueryParams): {
  tradeBaseUrl: string;
  tradeUrl: string;
  queryJson: string;
  includedSeedCount: number;
  truncated: boolean;
} {
  const seeds = [...new Set(params.seeds)];
  if (!seeds.length) throw new RangeError('At least one seed is required');
  for (const seed of seeds) validatePoe2Seed(params.jewelKey, seed);

  const meta = POE2_JEWEL_META[params.jewelKey];
  const conquerors =
    !params.conqueror || params.conqueror === 'any'
      ? [...meta.conquerors]
      : [resolveCanonicalConqueror(params.jewelKey, params.conqueror)];

  const tencent = params.realm === 'tencent';
  const league: Poe2TimelessTradeLeague = params.league ?? 'current';
  // Tencent CN Trade2 `/api/trade2/data/filters` exclusively accepts `securable` ("立即购买").
  const statusOption: Poe2TimelessTradeStatus = tencent ? 'securable' : (params.status ?? 'any');
  const rootUrl = tencent
    ? 'https://poe.game.qq.com/trade2/search/poe2'
    : 'https://www.pathofexile.com/trade2/search/poe2';
  const leaguePath = league === 'standard' ? (tencent ? '/%E6%B0%B8%E4%B9%85' : '/Standard') : '';
  const tradeBaseUrl = `${rootUrl}${leaguePath}`;

  const maxSeedsByFilterCap = Math.max(
    1,
    Math.min(seeds.length, Math.floor(TRADE_FILTER_CAP / Math.max(1, conquerors.length))),
  );

  const buildForSeedCount = (count: number) => {
    const slice = seeds.slice(0, count);
    const filters = slice
      .flatMap(seed =>
        conquerors.map(c => ({
          id: POE2_TIMELESS_TRADE_STAT_IDS[c]!,
          value: { min: seed, max: seed },
          disabled: false,
        })),
      )
      .slice(0, TRADE_FILTER_CAP);
    const query = {
      query: {
        status: { option: statusOption },
        name: tencent ? meta.nameZh : meta.jewelType,
        type: tencent ? '永恒珠宝' : 'Timeless Jewel',
        stats: [{ type: 'count', value: { min: 1 }, filters }],
      },
      sort: { price: 'asc' },
    };
    const complexity = estimatePoe2TradeQueryComplexity(query.query);
    const queryJson = JSON.stringify(query);
    const tradeUrl = `${tradeBaseUrl}?q=${encodeURIComponent(queryJson)}`;
    return { queryJson, tradeUrl, includedSeedCount: slice.length, complexity };
  };

  const fitsLimits = (candidate: { tradeUrl: string; complexity: number }) =>
    candidate.complexity <= MAX_POE2_TRADE_QUERY_COMPLEXITY &&
    (!tencent || candidate.tradeUrl.length <= POE2_TENCENT_TRADE_URL_MAX_LEN);

  let built = buildForSeedCount(maxSeedsByFilterCap);
  if (!fitsLimits(built) && maxSeedsByFilterCap > 1) {
    let lo = 1;
    let hi = maxSeedsByFilterCap - 1;
    let best = buildForSeedCount(1);
    if (!fitsLimits(best)) {
      throw new RangeError('A Timeless Jewel seed exceeds the Trade2 query limits');
    }
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      const candidate = buildForSeedCount(mid);
      if (fitsLimits(candidate)) {
        best = candidate;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    built = best;
  } else if (!fitsLimits(built)) {
    throw new RangeError('A Timeless Jewel seed exceeds the Trade2 query limits');
  }

  return {
    tradeBaseUrl,
    tradeUrl: built.tradeUrl,
    queryJson: built.queryJson,
    includedSeedCount: built.includedSeedCount,
    truncated: built.includedSeedCount < seeds.length,
  };
}

export function buildPoe2TimelessTradeBatches(params: Poe2TimelessTradeQueryParams): {
  batches: Poe2TimelessTradeBatch[];
  totalSeeds: number;
} {
  const seeds = [...new Set(params.seeds)];
  for (const seed of seeds) validatePoe2Seed(params.jewelKey, seed);

  const batches: Poe2TimelessTradeBatch[] = [];
  for (let offset = 0; offset < seeds.length;) {
    const built = buildPoe2TimelessTradeQueryJson({ ...params, seeds: seeds.slice(offset, offset + TRADE_FILTER_CAP) });
    const end = offset + Math.max(1, built.includedSeedCount);
    batches.push({
      index: batches.length,
      total: 0,
      seeds: seeds.slice(offset, end),
      tradeBaseUrl: built.tradeBaseUrl,
      tradeUrl: built.tradeUrl,
      queryJson: built.queryJson,
    });
    offset = end;
  }
  for (const batch of batches) batch.total = batches.length;
  return { batches, totalSeeds: seeds.length };
}

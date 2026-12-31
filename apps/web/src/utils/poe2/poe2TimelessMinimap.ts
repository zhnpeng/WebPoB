import {
  getJewelRadiusPx,
  getPoe2TimelessTreeSolverData,
  localizePoe2FinderStat,
  type Poe2TimelessFinderConqueror,
  type Poe2TimelessFinderJewelId,
  type Poe2TimelessSeedMatch,
} from '@webpob/calc';
import { stripPoe2ClientKeyMarkup, type Locale, type PassiveNode, type PassiveTreeData, type TimelessJewelDataset } from '@webpob/core';
import { localizeStatLine, localizeText, toTraditionalZh, uiText } from '@webpob/i18n';

export interface Poe2TimelessMinimapNode {
  nodeId: number;
  kind: 'socket' | 'notable' | 'keystone' | 'small';
  /** Normalized viewport coordinates in [0, 320]. */
  x: number;
  y: number;
  /** Percentage coordinates in [0, 100] for HTML overlay placement. */
  xPct: number;
  yPct: number;
  allocated: boolean;
  /** True when this notable is included in the active search target set. */
  selected: boolean;
  originalName: string;
  originalStats: string[];
  replacementName?: string;
  replacementStats?: string[];
  iconKey?: string;
  source?: 'conquered' | 'desecrated_override' | 'keystone' | 'tribute';
  overrideSlot?: 1 | 2;
  matched?: boolean;
}

export interface Poe2TimelessMinimapEdge {
  fromId: number;
  toId: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  allocated: boolean;
}

export interface Poe2TimelessMinimapModel {
  size: number;
  centerX: number;
  centerY: number;
  radiusPx: number;
  socketNodeId: number;
  nodes: Poe2TimelessMinimapNode[];
  edges: Poe2TimelessMinimapEdge[];
  notableCount: number;
  selectedNotableCount: number;
  allocatedNotableCount: number;
}

export interface Poe2TimelessMinimapParams {
  tree: PassiveTreeData;
  socketNodeId: number;
  allocatedNodeIds: ReadonlySet<number>;
  selectedNodeIds: ReadonlySet<number>;
  jewelKey: Poe2TimelessFinderJewelId;
  locale: Locale;
  match?: Pick<Poe2TimelessSeedMatch, 'notableChanges' | 'desecratedOverrideHits' | 'keystoneReplaces'> | null;
  conquerorInfo?: Poe2TimelessFinderConqueror | null;
  dataset?: TimelessJewelDataset | null;
}

const size = 320;
const center = size / 2;
const radiusPx = 142;
const layer = { small: 0, socket: 1, notable: 2, keystone: 3 };

function originalStats(node: PassiveNode, locale: Locale): string[] {
  if (locale === 'zh-TW') {
    if (node.statsZhTw?.length) return node.statsZhTw.map(stripPoe2ClientKeyMarkup);
    if (node.statsZh?.length) return node.statsZh.map(line => toTraditionalZh(stripPoe2ClientKeyMarkup(line)));
  }
  if (locale === 'zh-CN' && node.statsZh?.length) return node.statsZh.map(stripPoe2ClientKeyMarkup);
  return node.stats.map(line => localizeStatLine(line, locale, 'poe2'));
}

function isAttributeTravelSmall(node: PassiveNode): boolean {
  return node.name.en.trim().toLowerCase() === 'attribute'
    || (node.stats.length === 1 && /^\+5\s+to\s+(?:Strength|Dexterity|Intelligence|any Attribute)$/i.test(node.stats[0]!.trim()));
}

export function buildPoe2TimelessMinimapModel({
  tree, socketNodeId, allocatedNodeIds, selectedNodeIds, jewelKey, locale,
  match, conquerorInfo, dataset,
}: Poe2TimelessMinimapParams): Poe2TimelessMinimapModel | null {
  const socket = tree.nodes[socketNodeId];
  if (socket?.kind !== 'jewel') return null;

  const worldRadius = getJewelRadiusPx('Very Large', 'poe2', tree.version);
  const scale = radiusPx / worldRadius;
  const candidates = new Set(getPoe2TimelessTreeSolverData(tree.version, dataset ?? null)?.sockets[socketNodeId]?.candidates);
  const changes = new Map(match?.notableChanges.map(change => [change.nodeId, change]));
  const overrides = new Map(match?.desecratedOverrideHits?.map(hit => [hit.targetNodeId, hit]));
  const keystones = new Map(match?.keystoneReplaces?.map(change => [change.targetKeystoneNodeId, change]));
  const nodes: Poe2TimelessMinimapNode[] = [];

  for (const node of Object.values(tree.nodes)) {
    let kind: Poe2TimelessMinimapNode['kind'];
    if (node.id === socketNodeId) {
      kind = 'socket';
    } else {
      if (node.ascendancyId || node.isQuestReward) continue;
      if (node.kind !== 'notable' && node.kind !== 'keystone' && node.kind !== 'small') continue;
      const isSolverCandidate = node.kind === 'notable' && candidates.has(node.id);
      if (Math.hypot(node.x - socket.x, node.y - socket.y) > worldRadius && !isSolverCandidate) continue;
      kind = node.kind;
    }

    const x = center + (node.x - socket.x) * scale;
    const y = center + (node.y - socket.y) * scale;
    const projected: Poe2TimelessMinimapNode = {
      nodeId: node.id, kind, x, y, xPct: x / size * 100, yPct: y / size * 100,
      allocated: allocatedNodeIds.has(node.id),
      selected: kind === 'notable' && selectedNodeIds.has(node.id),
      originalName: localizeText(node.name, locale),
      originalStats: originalStats(node, locale),
    };

    if (kind === 'notable') {
      const change = changes.get(node.id);
      const override = overrides.get(node.id);
      if (override || change) {
        projected.replacementName = stripPoe2ClientKeyMarkup(override?.overrideName ?? change!.replacementName);
        projected.replacementStats = (override?.stats ?? change!.stats).map(line => localizePoe2FinderStat(line, locale));
        projected.iconKey = override?.icon ?? change?.icon;
        projected.source = override ? 'desecrated_override' : change!.source;
        projected.overrideSlot = override?.slot ?? change?.overrideSlot;
        projected.matched = Boolean(change?.matchedPassiveId || projected.source === 'desecrated_override');
      }
    } else if (kind === 'keystone') {
      const replacement = keystones.get(node.id);
      if (conquerorInfo || replacement) {
        projected.replacementName = stripPoe2ClientKeyMarkup(conquerorInfo?.keystoneName ?? replacement!.newKeystoneName);
        projected.replacementStats = (conquerorInfo?.stats ?? replacement!.stats).map(line => localizePoe2FinderStat(line, locale));
        projected.iconKey = conquerorInfo?.icon;
        projected.source = 'keystone';
      }
    } else if (kind === 'small' && match && jewelKey === 'undyingHate') {
      projected.source = 'tribute';
      if (isAttributeTravelSmall(node)) {
        projected.replacementName = `${projected.originalName} (${uiText(locale, '+3 贡品', '+3 Tribute', '+3 貢品')})`;
        projected.replacementStats = [...projected.originalStats, uiText(locale, '+3 贡品', '+3 to Tribute', '+3 貢品')];
      } else {
        projected.iconKey = 'AbyssJewelNode';
        projected.replacementName = uiText(locale, '贡品', 'Tribute', '貢品');
        projected.replacementStats = [uiText(locale, '+5 贡品', '+5 to Tribute', '+5 貢品')];
      }
    }
    nodes.push(projected);
  }

  nodes.sort((a, b) => layer[a.kind] - layer[b.kind] || a.nodeId - b.nodeId);
  const nodesById = new Map(nodes.map(node => [node.nodeId, node]));
  const edges = new Map<string, Poe2TimelessMinimapEdge>();
  for (const node of nodes) {
    for (const adjacentId of tree.nodes[node.nodeId]!.adjacent) {
      const other = nodesById.get(adjacentId);
      if (!other || other.nodeId === node.nodeId) continue;
      const [from, to] = node.nodeId < other.nodeId ? [node, other] : [other, node];
      const key = `${from.nodeId}:${to.nodeId}`;
      if (!edges.has(key)) {
        edges.set(key, {
          fromId: from.nodeId, toId: to.nodeId, x1: from.x, y1: from.y, x2: to.x, y2: to.y,
          allocated: from.allocated && to.allocated,
        });
      }
    }
  }
  const notables = nodes.filter(node => node.kind === 'notable');
  return {
    size, centerX: center, centerY: center, radiusPx, socketNodeId, nodes,
    edges: [...edges.values()].sort((a, b) => a.fromId - b.fromId || a.toId - b.toId),
    notableCount: notables.length,
    selectedNotableCount: notables.filter(node => node.selected).length,
    allocatedNotableCount: notables.filter(node => node.allocated).length,
  };
}

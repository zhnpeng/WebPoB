/** Shared Timeless/Tattoo item normalization, radius and path graph primitives. */
import {
  type Item,
  type Mod,
  type ModTag,
  type ModType,
  type PassiveNode,
  type PassiveTreeData,
} from '@webpob/core';
import { normalizeStatLineToEn } from '@webpob/i18n';
import { type JewelRadiusLabel } from './jewelAndTreeSetup.js';

export function mkMod(
  name: string,
  type: ModType,
  value: number | boolean | string,
  source: string,
  flags = 0,
  keywordFlags = 0,
  tags?: ModTag[],
): Mod {
  return tags && tags.length > 0
    ? { name, type, value, flags, keywordFlags, source, tags }
    : { name, type, value, flags, keywordFlags, source };
}

export function stripPobTags(line: string): string {
  return normalizeStatLineToEn(line.replace(/\{[^}]*\}/g, '').trim()).trim();
}

function normalizeRadiusLabel(raw: string): JewelRadiusLabel {
  const lower = raw.trim().toLowerCase();
  if (lower === 'small') return 'Small';
  if (lower === 'medium') return 'Medium';
  if (lower === 'large') return 'Large';
  if (lower === 'very large') return 'Very Large';
  if (lower === 'massive') return 'Massive';
  return 'Large';
}

export function resolveRadiusLabelFromItem(
  item: Item,
  defaultLabel: JewelRadiusLabel,
): JewelRadiusLabel {
  const allLines = [...item.implicits, ...item.explicits].map(stripPobTags);
  for (const line of allLines) {
    const m = line.match(
      /^Upgrades Radius to (Small|Medium|Large|Very Large|Massive)$/i,
    );
    if (m) return normalizeRadiusLabel(m[1]!);
    const mZh = line.match(/^将范围升级为(小型|中型|大型|极大型|巨型)$/);
    if (mZh) {
      const zhMap: Record<string, JewelRadiusLabel> = {
        小型: 'Small',
        中型: 'Medium',
        大型: 'Large',
        极大型: 'Very Large',
        巨型: 'Massive',
      };
      return zhMap[mZh[1]!] ?? defaultLabel;
    }
  }
  if (item.rawText) {
    const m = item.rawText.match(
      /^\s*Radius\s*:\s*(Small|Medium|Large|Very Large|Massive)\b/im,
    );
    if (m) return normalizeRadiusLabel(m[1]!);
  }
  return defaultLabel;
}

export function scaleStatLineDelta(line: string, mult: number): string | null {
  if (mult === 1 || !Number.isFinite(mult)) return null;
  let anyNonZero = false;
  const out = line.replace(
    /([+-]?)(\d+(?:\.\d+)?)/g,
    (_full, sign: string, numStr: string) => {
      const val = Number(numStr);
      const dotIdx = numStr.indexOf('.');
      if (dotIdx === -1) {
        const delta = Math.trunc(val * mult) - val;
        if (delta !== 0) anyNonZero = true;
        return `${sign}${delta}`;
      }
      const decimals = numStr.length - dotIdx - 1;
      const factor = Math.pow(10, decimals);
      const scaled = Math.trunc(val * mult * factor) / factor;
      const delta = Math.round((scaled - val) * factor) / factor;
      if (delta !== 0) anyNonZero = true;
      return `${sign}${delta}`;
    },
  );
  return anyNonZero ? out : null;
}

export function getAllocatedNodesInRadius(
  socketNode: PassiveNode,
  tree: PassiveTreeData,
  activeTreeNodes: Set<number>,
  radiusPx: number,
  excludeAscendancy = true,
): PassiveNode[] {
  const rSq = radiusPx * radiusPx;
  const out: PassiveNode[] = [];
  for (const id of activeTreeNodes) {
    if (id === socketNode.id) continue;
    const node = tree.nodes[id];
    if (!node) continue;
    if (node.kind === 'mastery' || node.kind === 'start' || node.kind === 'jewel') {
      continue;
    }
    if (excludeAscendancy && node.ascendancyId) continue;
    const dx = node.x - socketNode.x;
    const dy = node.y - socketNode.y;
    if (dx * dx + dy * dy <= rSq) {
      out.push(node);
    }
  }
  return out;
}

/** Upstream path ignores jewel/keystone/class roots. An allocated connection wins over an unallocated shortcut. */
export function resolveTimelessZorathPath(tree: PassiveTreeData, socketNodeId: number, classId?: string, allocatedNodeIds?: Iterable<number>, options?: { requireAllocatedPath?: boolean }): number[] {
  const starts = Object.values(tree.nodes).filter(n => n.kind === 'start' && !n.ascendancyId && (!classId || n.classStartId?.toLowerCase() === classId.toLowerCase()));
  const roots = new Set(starts.map(n => n.id));
  const allocated = new Set(allocatedNodeIds ?? []);
  const walk = (restricted: boolean): number[] | null => {
    const parents = new Map<number, number>([[socketNodeId, -1]]), queue = [socketNodeId];
    for (let i = 0; i < queue.length; i++) {
      const id = queue[i]!;
      if (roots.has(id)) {
        const result: number[] = []; let current = id;
        while (current !== -1) { const node = tree.nodes[current]; if (node && !['start', 'jewel', 'keystone', 'mastery'].includes(node.kind)) result.push(current); current = parents.get(current) ?? -1; }
        return result;
      }
      for (const next of tree.nodes[id]?.adjacent ?? []) {
        const node = tree.nodes[next];
        if (!node || node.ascendancyId || next >= 65536 || parents.has(next) || (restricted && !allocated.has(next) && !roots.has(next))) continue;
        parents.set(next, id); queue.push(next);
      }
    }
    return null;
  };
  if (options?.requireAllocatedPath) return allocated.has(socketNodeId) ? (walk(true) ?? []) : [];
  return (allocated.has(socketNodeId) ? walk(true) : null) ?? walk(false) ?? [];
}

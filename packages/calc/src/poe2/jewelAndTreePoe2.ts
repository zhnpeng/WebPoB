import type { Build, Item, PassiveNode, PassiveTreeData } from '@webpob/core';
import { getAscendancyStartNodeId } from '@webpob/data';
import { normalizeStatLineToEn } from '@webpob/i18n';
import type { JewelRadiusLabel, RadiusAndDistanceJewelDetail, RadiusJewelStatLines } from '../jewelAndTreeSetup.js';

function stripPobTags(line: string): string {
  return normalizeStatLineToEn(
    line.replace(/\{[^}]+\}/g, '').trim(),
  ).trim();
}

function normalizeRadiusLabelPoe2(raw: string): JewelRadiusLabel {
  const lower = raw.trim().toLowerCase();
  if (lower === 'small') return 'Small';
  if (lower === 'large') return 'Large';
  if (lower === 'very large') return 'Very Large';
  if (lower === 'massive') return 'Massive';
  return 'Medium';
}

export function getPoe2JewelRadiusPx(label: JewelRadiusLabel): number {
  switch (label) {
    case 'Small':
      return 1200; // 1000 * 1.2
    case 'Medium':
      return 1380; // 1150 * 1.2
    case 'Large':
      return 1560; // 1300 * 1.2
    case 'Very Large':
    case 'Massive':
      return 1800; // 1500 * 1.2
  }
}

function resolvePoe2JewelRadiusLabel(jewel: Item): JewelRadiusLabel {
  const allLines = [...jewel.implicits, ...jewel.explicits].map(stripPobTags);

  for (const line of allLines) {
    const m = line.match(
      /^Upgrades Radius to (Small|Medium|Large|Very Large|Massive)$/i,
    );
    if (m) {
      return normalizeRadiusLabelPoe2(m[1]!);
    }
    const mZh = line.match(/^将范围升级为(小型|中型|大型|极大型|巨型)$/);
    if (mZh) {
      const zhMap: Record<string, JewelRadiusLabel> = {
        小型: 'Small',
        中型: 'Medium',
        大型: 'Large',
        极大型: 'Very Large',
        巨型: 'Massive',
      };
      return zhMap[mZh[1]!] ?? 'Medium';
    }
  }

  if (jewel.rawText) {
    const m = jewel.rawText.match(
      /^\s*Radius\s*:\s*(Small|Medium|Large|Very Large|Massive)\b/im,
    );
    if (m) {
      return normalizeRadiusLabelPoe2(m[1]!);
    }
  }

  const lowerName = jewel.name.toLowerCase();
  const lowerBase = jewel.baseName.toLowerCase();
  if (lowerName === 'unnatural instinct' || lowerName === 'from nothing' || lowerName === '从无到有' || lowerName === '无中生有' || lowerName === '无根之源') {
    return 'Small';
  }
  if (
    lowerName === 'undying hate' ||
    lowerName === 'heroic tragedy' ||
    lowerName === '不朽之恨' ||
    lowerName === '不朽恨意' ||
    lowerName === '英雄的悲歌' ||
    lowerName === '英雄悲剧' ||
    lowerName === '英雄悲劇'
  ) {
    return 'Very Large';
  }
  if (lowerName === 'against the darkness' || lowerName === '抗击黑暗' || lowerName === '抗衡黑暗') {
    return 'Large';
  }
  if (lowerBase.includes('time-lost') || lowerBase.includes('失落的')) {
    return 'Medium';
  }
  return 'Medium';
}

function scaleStatLineNumericLocal(line: string, mult: number): string {
  if (mult === 1 || !Number.isFinite(mult)) return line;
  return line.replace(
    /([+-]?)(\d+(?:\.\d+)?)/g,
    (_full, sign: string, numStr: string, offset: number) => {
      if (/(?:\bper|\bfor every|\bfor each)\s*$/i.test(line.slice(0, offset))) {
        return `${sign}${numStr}`;
      }
      const val = Number(numStr);
      const dotIdx = numStr.indexOf('.');
      if (dotIdx === -1) {
        const scaled = Math.trunc(val * mult);
        return `${sign}${scaled}`;
      }
      const decimals = numStr.length - dotIdx - 1;
      const factor = Math.pow(10, decimals);
      const scaled = Math.trunc(val * mult * factor) / factor;
      return `${sign}${scaled}`;
    },
  );
}

function scaleStatLineDeltaLocal(line: string, mult: number): string | null {
  if (mult === 1 || !Number.isFinite(mult)) return null;
  const isBaseCritLine = /\+\d+(?:\.\d+)?%\s+to\s+Critical\s+(?:Hit|Strike)\s+Chance/i.test(line);
  let anyNonZero = false;
  const out = line.replace(
    /([+-]?)(\d+(?:\.\d+)?)/g,
    (_full, sign: string, numStr: string) => {
      const val = Number(numStr);
      const dotIdx = numStr.indexOf('.');
      if (dotIdx === -1 && !isBaseCritLine) {
        const delta = Math.trunc(val * mult) - val;
        if (delta !== 0) anyNonZero = true;
        return `${sign}${delta}`;
      }
      const decimals = dotIdx === -1 ? 2 : numStr.length - dotIdx - 1;
      const factor = Math.pow(10, decimals);
      const scaled = Math.trunc(val * mult * factor + 1e-9) / factor;
      const delta = Math.round((scaled - val) * factor) / factor;
      if (delta !== 0) anyNonZero = true;
      return `${sign}${delta}`;
    },
  );
  return anyNonZero ? out : null;
}

function getAllocatedNodesInRadiusLocal(
  socketNode: PassiveNode,
  tree: PassiveTreeData,
  activeTreeNodes: Set<number>,
  radiusPx: number,
): PassiveNode[] {
  const rSq = radiusPx * radiusPx;
  const out: PassiveNode[] = [];
  for (const id of activeTreeNodes) {
    if (id === socketNode.id) continue;
    const node = tree.nodes[id];
    if (!node) continue;
    if (node.kind === 'mastery' || node.kind === 'start' || node.ascendancyId) continue;
    const dx = node.x - socketNode.x;
    const dy = node.y - socketNode.y;
    if (dx * dx + dy * dy <= rSq) {
      out.push(node);
    }
  }
  return out;
}

/** PoB 2 ring radii are annuli, rather than the ordinary jewel discs. */
export function getPoe2JewelRadiusBounds(jewel: Item): { inner: number; outer: number } {
  const ring = [...jewel.implicits, ...jewel.explicits, jewel.rawText ?? ''].join('\n').match(/(?:Radius\s*:\s*|Only affects Passives in )(Very Small|Small|Medium-Small|Medium|Medium-Large|Large|Very Large|Massive) Ring\b/i);
  if (ring) {
    const bounds: Record<string, [number, number]> = {
      'very small': [650, 950], small: [800, 1100], medium: [1100, 1400],
      'medium-small': [950, 1250], 'medium-large': [1250, 1550], large: [1400, 1700], 'very large': [1650, 1950], massive: [1800, 2100],
    };
    const [inner, outer] = bounds[ring[1]!.toLowerCase()]!;
    return { inner: inner * 1.2, outer: outer * 1.2 };
  }
  return { inner: 0, outer: getPoe2JewelRadiusPx(resolvePoe2JewelRadiusLabel(jewel)) };
}

/**
 * Official PoE 2 0.5 off-tree (`orbit = 0`) Distilled Emotion anoint-only notables
 * omitted from `poe2-tree-0_5.json`.
 * Source: upstream PathOfBuilding-PoE2 `src/TreeData/0_5/tree.lua`.
 */
export const POE2_OFF_TREE_NOTABLES: Readonly<
  Record<string, { id: number; name: string; stats: readonly string[] }>
> = {
  paragon: {
    id: 20686,
    name: 'Paragon',
    stats: ['+5% to Quality of all Skills', '+5 to all Attributes'],
  },
  'grace of the ancestors': {
    id: 27704,
    name: 'Grace of the Ancestors',
    stats: ['10% increased Attack Speed', 'Every Rage also grants 1% increased Evasion Rating'],
  },
  dominion: {
    id: 26214,
    name: 'Dominion',
    stats: [
      '50% reduced effect of Archon Buffs on you',
      'Archon Buffs have no recovery period after you lose one',
    ],
  },
  "zarokh's gift": {
    id: 11184,
    name: "Zarokh's Gift",
    stats: ['Sinister Jewel Socket'],
  },
  unfettered: {
    id: 10169,
    name: 'Unfettered',
    stats: ['50% increased Armour while Bleeding', '10% increased Movement Speed while Sprinting'],
  },
  'growing peril': {
    id: 13844,
    name: 'Growing Peril',
    stats: ['1% increased Chaos Damage over Time per Volatility'],
  },
  'augmented flesh': {
    id: 17696,
    name: 'Augmented Flesh',
    stats: ['Grants 2 additional Skill Slots'],
  },
  'dark entropy': {
    id: 20495,
    name: 'Dark Entropy',
    stats: ['Withered also causes enemies to deal 1% reduced Damage'],
  },
  "kaom's blessing": {
    id: 3663,
    name: "Kaom's Blessing",
    stats: ['The next Fire Spell you cast yourself after using a Warcry is Ancestrally Boosted'],
  },
  'replenishing horde': {
    id: 21251,
    name: 'Replenishing Horde',
    stats: [
      '25% Chance to revive a random Permanent Minion whenever you use a Command Skill',
      '25% Surpassing Chance to gain a Puppet Master stack whenever you use a Command Skill',
    ],
  },
  "storm's rebuke": {
    id: 22726,
    name: "Storm's Rebuke",
    stats: ['Fully Broken Armour you inflict also increases Cold and Lightning Damage Taken from Hits'],
  },
  'lord of the squall': {
    id: 27779,
    name: 'Lord of the Squall',
    stats: ['Grant Elemental Archon to your Minions for 5 seconds when they Revive'],
  },
  'mystic avalanche': {
    id: 35046,
    name: 'Mystic Avalanche',
    stats: ['Final Echo of Cascadable Spells also Cascades to either side of the targeted Area along a random axis'],
  },
  'bastion of light': {
    id: 37846,
    name: 'Bastion of Light',
    stats: [
      'Blind Enemies 3 metres in front of you every 0.25 seconds while your Shield is raised',
      'Raise Shield inflicts Parried for 2 seconds on Hit',
    ],
  },
  "desert's scorn": {
    id: 37967,
    name: "Desert's Scorn",
    stats: [
      'Enemies standing on Chilled Ground take 25% increased Fire Damage',
      'Enemies standing on Ignited Ground take 25% increased Cold Damage',
    ],
  },
  'magnum opus': {
    id: 39568,
    name: 'Magnum Opus',
    stats: ['Charms applied to you have 100% increased Effect per empty Charm slot'],
  },
  'thaumaturgic generator': {
    id: 56666,
    name: 'Thaumaturgic Generator',
    stats: ['Grants Thaumaturgical Dynamism'],
  },
};

/**
 * Tracks PoE 2 `Voices` Sinister Jewel socket items resolved by `resolveActiveSocketedJewels`.
 * Per official PoB 2 `Modules/CalcSetup.lua:120-126` (`getCorruptedJewelEffect`), `The Adorned`
 * does NOT scale Corrupted Jewels socketed into Sinister Jewel sockets.
 */
const poe2SinisterSocketJewels = new WeakSet<Item>();
// CalcSetup scales socketed jewels from parsed SocketedJewelEffect modifiers,
// not from every description mentioning jewel effect. In particular, the
// "bonuses gained from" wording has no such modifier in PoB 2's ModParser.
const poe2SocketJewelEffects = new WeakMap<Item, number>();

export function markPoe2SinisterSocketJewel(jewel: Item): void {
  poe2SinisterSocketJewels.add(jewel);
}

export function isPoe2SinisterSocketJewel(jewel: Item): boolean {
  return poe2SinisterSocketJewels.has(jewel);
}

export function setPoe2SocketJewelEffect(jewel: Item, effect: number): void {
  poe2SocketJewelEffects.set(jewel, effect);
}

export function getPoe2SocketJewelEffect(jewel: Item): number | undefined {
  return poe2SocketJewelEffects.get(jewel);
}

/** PassiveSpec:BuildAllDependsAndPaths prunes orphan allocations per allocMode.
 * Shared passives must reach a start through shared passives; a path that only
 * exists in a weapon set does not make a shared allocation valid.
 */
export function prunePoe2OrphanAllocations(build: Build, tree: PassiveTreeData, active: Set<number>): void {
  if (build.game !== 'poe2') return;
  const sets = [new Set(build.tree.weaponSet1NodeIds), new Set(build.tree.weaponSet2NodeIds)];
  const all = new Set([...build.tree.allocatedNodeIds, ...sets[0]!, ...sets[1]!]);
  const allocationLines = [
    ...Object.values(build.items).flatMap((item) => [...item.implicits, ...item.explicits]),
    ...[...all].flatMap((id) => tree.nodes[id]?.stats ?? []),
  ].map(normalizeStatLineToEn);
  const rootIds = new Set<number>();
  const classRoot = tree.classStartNodeIds[build.classId];
  // An allocation without its class start is a partial modifier selection,
  // not a complete saved tree whose connectivity can be validated.
  if (classRoot === undefined || !all.has(classRoot)) return;
  rootIds.add(classRoot);
  const addRadiusRoots = (center: PassiveNode, inner: number, outer: number, nonKeystone = false) => {
    for (const id of all) {
      const node = tree.nodes[id];
      if (!node || (nonKeystone && node.kind === 'keystone')) continue;
      const distance = Math.hypot(node.x - center.x, node.y - center.y);
      if (distance >= inner && distance <= outer) rootIds.add(id);
    }
  };
  for (const [socket, itemId] of Object.entries(build.tree.socketedJewels ?? {})) {
    if (!all.has(Number(socket))) continue;
    const jewel = build.items[itemId];
    if (!jewel) continue;
    const bounds = getPoe2JewelRadiusBounds(jewel);
    for (const line of [...jewel.implicits, ...jewel.explicits].map(normalizeStatLineToEn)) {
      const fromNothing = line.match(/^Passives in Radius of (.+?) can be Allocated without/i);
      if (fromNothing) {
        const center = Object.values(tree.nodes).find((node) => node.kind === 'keystone' &&
          node.name.en.toLowerCase() === fromNothing[1]!.toLowerCase());
        if (center) addRadiusRoots(center, bounds.inner, bounds.outer);
      } else if (/^(?:Passive Skills|Passives) in Radius can be Allocated without/i.test(line)) {
        const center = tree.nodes[Number(socket)];
        if (center) addRadiusRoots(center, bounds.inner, bounds.outer);
      }
      const allocates = line.match(/^Allocates (.+)$/i);
      if (allocates) for (const id of all) {
        if (tree.nodes[id]?.name.en.toLowerCase() === allocates[1]!.toLowerCase()) rootIds.add(id);
      }
    }
  }
  if (allocationLines.some((line) => /Non-Keystone Passive Skills in Medium Radius of allocated Keystone Passive Skills can be Allocated/i.test(line))) {
    for (const id of all) {
      const node = tree.nodes[id];
      if (node?.kind === 'keystone') addRadiusRoots(node, 0, getPoe2JewelRadiusPx('Medium'), true);
    }
  }
  const unrootedAscendancies = new Set<string>();
  for (const asc of new Set([build.ascendancyId,
    ...[...all].map((id) => tree.nodes[id]?.ascendancyId).filter(Boolean)])) {
    const root = getAscendancyStartNodeId(tree, asc);
    if (root !== undefined && all.has(root)) rootIds.add(root);
    else if (asc) unrootedAscendancies.add(asc);
  }
  for (const line of allocationLines) {
    const match = line.match(/^Can Allocate (?:Passive Skills|Passives) from (?:the )?(.+?)(?:'s)? starting point$/i);
    if (!match) continue;
    const root = Object.entries(tree.classStartNodeIds).find(([name]) =>
      name.toLowerCase() === match[1]!.toLowerCase())?.[1];
    if (root !== undefined) rootIds.add(root);
  }
  const roots = [...rootIds].map((id) => tree.nodes[id]).filter((node): node is PassiveNode => Boolean(node));
  if (roots.length === 0) return;
  const reachable = [0, 1, 2].map((mode) => {
    const seen = new Set<number>();
    const queue = roots.map((node) => node.id);
    for (let index = 0; index < queue.length; index++) {
      const id = queue[index]!;
      if (seen.has(id)) continue;
      seen.add(id);
      for (const adjacent of tree.nodes[id]?.adjacent ?? []) {
        if (!all.has(adjacent) || seen.has(adjacent)) continue;
        const nodeMode = sets[1]!.has(adjacent) ? 2 : sets[0]!.has(adjacent) ? 1 : 0;
        if (nodeMode === 0 || nodeMode === mode) queue.push(adjacent);
      }
    }
    return seen;
  });
  for (const id of active) {
    if (!tree.nodes[id] || !all.has(id)) continue;
    const ascendancy = tree.nodes[id]!.ascendancyId;
    if (ascendancy && unrootedAscendancies.has(ascendancy)) continue;
    const mode = sets[1]!.has(id) ? 2 : sets[0]!.has(id) ? 1 : 0;
    if (!reachable[mode]!.has(id)) active.delete(id);
  }
}

export function isPoe2AttributeTravelSmall(node: PassiveNode): boolean {
  if (node.kind !== 'small' || node.ascendancyId) return false;
  if (node.stats.length === 1) {
    const st = node.stats[0]!.trim();
    if (/^\+\d+\s+to\s+(?:Strength|Dexterity|Intelligence|any Attribute)$/i.test(st)) {
      return true;
    }
  }
  return node.name.en.trim().toLowerCase() === 'attribute';
}

export interface Poe2TimeLostEvalParams {
  nodeId: number;
  jewel: Item;
  radiusLabel: JewelRadiusLabel;
  radiusPx: number;
  inRadius: readonly PassiveNode[];
  notables: readonly PassiveNode[];
  smalls: readonly PassiveNode[];
  attrSmalls: readonly PassiveNode[];
  notableAlsoGrants: readonly string[];
  smallAlsoGrants: readonly string[];
  attrAlsoGrants: readonly string[];
  notableEffectPct: number;
  smallEffectPct: number;
  notableEffectByNodeId: ReadonlyMap<number, number>;
  smallEffectByNodeId: ReadonlyMap<number, number>;
  globalSmallPassiveEffect: number;
  addedStatLines: RadiusJewelStatLines[];
  details: RadiusAndDistanceJewelDetail[];
}

export function evaluatePoe2TimeLostJewel(params: Poe2TimeLostEvalParams): void {
  const {
    nodeId,
    jewel,
    radiusLabel,
    radiusPx,
    inRadius,
    notables,
    smalls,
    attrSmalls,
    notableAlsoGrants,
    smallAlsoGrants,
    attrAlsoGrants,
    notableEffectPct,
    smallEffectPct,
    notableEffectByNodeId,
    smallEffectByNodeId,
    globalSmallPassiveEffect,
    addedStatLines,
    details,
  } = params;

  const lines: string[] = [];

  for (const grantLine of notableAlsoGrants) {
    for (const n of notables) {
      const effPct = notableEffectByNodeId.get(n.id) ?? 0;
      lines.push(effPct > 0 ? scaleStatLineNumericLocal(grantLine, 1 + effPct / 100) : grantLine);
    }
  }
  for (const grantLine of smallAlsoGrants) {
    for (const n of smalls) {
      const effPct = (smallEffectByNodeId.get(n.id) ?? 0) + (n.ascendancyId ? 0 : globalSmallPassiveEffect);
      lines.push(effPct > 0 ? scaleStatLineNumericLocal(grantLine, 1 + effPct / 100) : grantLine);
    }
  }
  for (const grantLine of attrAlsoGrants) {
    for (let i = 0; i < attrSmalls.length; i++) {
      lines.push(grantLine);
    }
  }

  const source = `Radius Jewel (${nodeId}): ${jewel.name}`;
  if (lines.length > 0) addedStatLines.push({ source, lines });

  for (const [nodes, effectPct] of [[notables, notableEffectPct], [smalls, smallEffectPct]] as const) {
    if (effectPct <= 0) continue;
    const mult = 1 + effectPct / 100;
    for (const n of nodes) {
      const deltas = n.stats.map(st => scaleStatLineDeltaLocal(st, mult)).filter((delta): delta is string => Boolean(delta));
      if (deltas.length > 0) {
        addedStatLines.push({ source, lines: deltas, nodeId: n.id, isPreConquestEffectDelta: true });
      }
    }
  }

  details.push({
    nodeId,
    jewelName: jewel.name,
    kind: 'time-lost',
    radiusLabel,
    radiusPx,
    nodesInRadius: inRadius.length,
    notablesInRadius: notables.length,
    smallsInRadius: smalls.length,
  });
}

export interface Poe2FromNothingEvalParams {
  nodeId: number;
  jewel: Item;
  fromNothingKeystone: string;
  tree: PassiveTreeData;
  activeTreeNodes: Set<number>;
  radiusLabel: JewelRadiusLabel;
  radiusPx: number;
  details: RadiusAndDistanceJewelDetail[];
}

export function evaluatePoe2FromNothingJewel(params: Poe2FromNothingEvalParams): void {
  const {
    nodeId,
    jewel,
    fromNothingKeystone,
    tree,
    activeTreeNodes,
    radiusLabel,
    radiusPx,
    details,
  } = params;

  const ksKey = fromNothingKeystone.toLowerCase();
  const ksNode = Object.values(tree.nodes).find(
    (n) => n.kind === 'keystone' && n.name.en.trim().toLowerCase() === ksKey,
  );
  const ksAllocated = ksNode
    ? getAllocatedNodesInRadiusLocal(ksNode, tree, activeTreeNodes, radiusPx)
    : [];
  details.push({
    nodeId,
    jewelName: jewel.name,
    kind: 'from-nothing',
    radiusLabel,
    radiusPx,
    nodesInRadius: ksAllocated.length,
    notablesInRadius: ksAllocated.filter((n) => n.kind === 'notable').length,
    smallsInRadius: ksAllocated.filter((n) => n.kind === 'small').length,
  });
}

import type { Build, Item, PassiveNode, PassiveTreeData } from '@webpob/core';
import { getAscendancyStartNodeId } from '@webpob/data';
import { normalizeStatLineToEn } from '@webpob/i18n';
import { resolveActiveTreeReachability } from '../alternateClassStart.js';
import { scaleStatLineNumeric } from '../jewelAndTreeSetup.js';
import type { JewelRadiusLabel, RadiusAndDistanceJewelDetail, RadiusJewelStatLines } from '../jewelAndTreeSetup.js';
import { isHistoricTimelessJewel } from '../timelessTreeRuntime.js';

export function isPoe2NoRadiusSocket(nodeId: number, jewel: Item, game: Build['game']): boolean {
  return game === 'poe2' &&
    (isPoe2SinisterSocketJewel(jewel) || nodeId === 11184 || nodeId === 17788 || nodeId === 3367);
}

function stripPobTags(line: string): string {
  return normalizeStatLineToEn(
    line.replace(/\{[^}]+\}/g, '').trim(),
  ).trim();
}

function isPoe2TimeLostBase(jewel: Item): boolean {
  return /time-lost|失落的|时迭|時迭/i.test(jewel.baseName);
}

function normalizeRadiusLabelPoe2(raw: string): JewelRadiusLabel {
  const lower = raw.trim().toLowerCase();
  if (lower === 'small') return 'Small';
  if (lower === 'large') return 'Large';
  if (lower === 'very large') return 'Very Large';
  if (lower === 'massive') return 'Massive';
  return 'Medium';
}

/**
 * PoE 2 `PassiveTreeJewelDistanceMultiplier` by tree version:
 * - Pre-1.0 (`0_1` .. `0_5`): `1.2` (Small 1200, Medium 1380, Large 1560, Very Large 1800)
 * - `1_0+` (and default when omitted): `0.84` (Small 840, Medium 966, Large 1092, Very Large 1260)
 */
export function getPoe2JewelDistanceMultiplier(treeVersion?: string): number {
  if (treeVersion) {
    const m = treeVersion.match(/^(\d+)_(\d+)/);
    if (m && Number(m[1]) < 1) {
      return 1.2;
    }
  }
  return 0.84;
}

function scalePoe2Radius(baseRadius: number, treeVersion?: string): number {
  return Math.round(baseRadius * getPoe2JewelDistanceMultiplier(treeVersion) * 100) / 100;
}

export function getPoe2JewelRadiusPx(label: JewelRadiusLabel, treeVersion?: string): number {
  switch (label) {
    case 'Small':
      return scalePoe2Radius(1000, treeVersion);
    case 'Medium':
      return scalePoe2Radius(1150, treeVersion);
    case 'Large':
      return scalePoe2Radius(1300, treeVersion);
    case 'Very Large':
    case 'Massive':
      return scalePoe2Radius(1500, treeVersion);
  }
}

const POE2_CONTROLLED_METAMORPHOSIS_RE = /Controlled Metamorphosis|可控变形|可控變形|受控蜕变|受控蛻變/i;

const POE2_ZH_DISC_RADIUS_MAP: Record<string, JewelRadiusLabel> = {
  小: 'Small',
  小型: 'Small',
  中: 'Medium',
  中型: 'Medium',
  大: 'Large',
  大型: 'Large',
  极大: 'Very Large',
  極大: 'Very Large',
  非常大: 'Very Large',
  极大型: 'Very Large',
  極大型: 'Very Large',
  非常大型: 'Very Large',
  巨型: 'Massive',
  巨大: 'Massive',
};

export function resolvePoe2JewelRadiusLabel(jewel: Item): JewelRadiusLabel {
  const allLines = [...jewel.implicits, ...jewel.explicits, ...(jewel.rawText?.split(/\r?\n/) ?? [])].map(stripPobTags);

  // Explicit radius upgrades always override the base Radius header regardless of line order.
  for (const line of allLines) {
    const m = line.match(
      /^Upgrades Radius to (Small|Medium|Large|Very Large|Massive)$/i,
    );
    if (m) {
      return normalizeRadiusLabelPoe2(m[1]!);
    }
    const mZh = line.match(/^(?:将|將)(?:范围|範圍)(?:升级为|升級為)(小型|小|中型|中|大型|大|极大型|極大型|非常大型|非常大|极大|極大|巨型|巨大)$/);
    if (mZh) {
      return POE2_ZH_DISC_RADIUS_MAP[mZh[1]!] ?? 'Medium';
    }
  }

  for (const line of allLines) {
    const header = line.match(/^(?:Radius|影响范围|影響範圍|范围|範圍)\s*[:：]\s*(Small|Medium|Large|Very Large|Massive|极大型|極大型|非常大型|非常大|极大|極大|巨型|巨大|小型|小|中型|中|大型|大)$/i);
    if (header) {
      return POE2_ZH_DISC_RADIUS_MAP[header[1]!] ?? normalizeRadiusLabelPoe2(header[1]!);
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
  if (lowerName === 'unnatural instinct' || /^(?:From Nothing|无根之源|無根之源|从无到有|從無到有|无中生有|無中生有)$/i.test(lowerName)) {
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
    return 'Small';
  }
  if (isPoe2TimeLostBase(jewel)) {
    return 'Small';
  }
  return 'Medium';
}

function scaleStatLineDeltaLocal(line: string, totalMult: number, baseMult = 1): string | null {
  const combined = scaleStatLineNumeric(line, totalMult);
  const numberPattern = /[+-]?\d+(?:\.\d+)?/g;
  const baseNumbers = scaleStatLineNumeric(line, baseMult).match(numberPattern) ?? [];
  let index = 0;
  let anyNonZero = false;
  const out = combined.replace(
    numberPattern,
    (full, offset: number) => {
      const base = Number(baseNumbers[index++]);
      if (/(?:\bper|\bfor every|\bfor each|\bin the past|\bat least)\s*$/i.test(combined.slice(0, offset))) {
        return full;
      }
      const delta = Math.round((Number(full) - base) * 100) / 100;
      anyNonZero ||= delta !== 0;
      return delta >= 0 && /^[+-]/.test(full) ? `+${delta}` : String(delta);
    },
  );
  return anyNonZero ? out : null;
}

function isPoe2RadiusPassive(node: PassiveNode): boolean {
  return node.kind !== 'mastery' && node.kind !== 'start' && node.kind !== 'jewel'
    && !node.ascendancyId && !node.isClassOptionShadow;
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
    if (!isPoe2RadiusPassive(node)) continue;
    const dx = node.x - socketNode.x;
    const dy = node.y - socketNode.y;
    if (dx * dx + dy * dy <= rSq) {
      out.push(node);
    }
  }
  return out;
}

/** PoB 2 ring radii are annuli, rather than the ordinary jewel discs. */
export function getPoe2JewelRadiusBounds(jewel: Item, treeVersion?: string): { inner: number; outer: number } {
  const ringText = [...jewel.implicits, ...jewel.explicits, ...(jewel.rawText?.split(/\r?\n/) ?? [])].map(stripPobTags).join('\n');
  const identity = [jewel.name, jewel.nameZh, jewel.baseName].filter(Boolean).join(' ');
  const isRingJewel = POE2_CONTROLLED_METAMORPHOSIS_RE.test(identity);
  const localizedExplicitRing = ringText.match(/(?:范围|範圍|影响范围|影響範圍)\s*[:：]\s*(?:(极小型|極小型|极小|中小型|中小|中大型|中大|极大型|極大型|非常大型|小型|中型|大型|巨型|巨大)\s*(?:圆环|圓環|环|環|圈)|(特大圈|小圈|中圈|大圈))/);
  const localizedControlledRing = isRingJewel
    ? ringText.match(/(?:范围|範圍|影响范围|影響範圍)\s*[:：]\s*(极小型|極小型|极小|中小型|中小|中大型|中大|极大型|極大型|非常大型|特大圈|小型|小圈|中型|中圈|大型|大圈|巨型|巨大)/)
    : null;
  const localizedSize = localizedExplicitRing?.[1] ?? localizedExplicitRing?.[2] ?? localizedControlledRing?.[1];
  const ringNames: Record<string, string> = { 极小型: "Very Small", 極小型: "Very Small", 极小: "Very Small", 小型: "Small", 小圈: "Small", 中小型: "Medium-Small", 中小: "Medium-Small", 中型: "Medium", 中圈: "Medium", 中大型: "Medium-Large", 中大: "Medium-Large", 大型: "Large", 大圈: "Large", 极大型: "Very Large", 極大型: "Very Large", 非常大型: "Very Large", 特大圈: "Very Large", 巨型: "Massive", 巨大: "Massive" };
  const ring = localizedSize ? [localizedSize, ringNames[localizedSize]!] : ringText.match(/(?:Radius\s*:\s*|(?:Only )?affects Passives in )(Very Small|Small|Medium-Small|Medium|Medium-Large|Large|Very Large|Massive) Ring\b/i);
  if (ring) {
    const bounds: Record<string, [number, number]> = {
      'very small': [650, 950], small: [800, 1100], medium: [1100, 1400],
      'medium-small': [950, 1250], 'medium-large': [1250, 1550], large: [1400, 1700], 'very large': [1650, 1950], massive: [1800, 2100],
    };
    const [inner, outer] = bounds[ring[1]!.toLowerCase()]!;
    return { inner: scalePoe2Radius(inner, treeVersion), outer: scalePoe2Radius(outer, treeVersion) };
  }
  return { inner: 0, outer: getPoe2JewelRadiusPx(resolvePoe2JewelRadiusLabel(jewel), treeVersion) };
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
// Resolved socket effect is shared by raw modifier and radius evaluation.
const poe2SocketJewelEffects = new WeakMap<Item, number>();

export function markPoe2SinisterSocketJewel(jewel: Item, active = true): void {
  if (active) poe2SinisterSocketJewels.add(jewel);
  else poe2SinisterSocketJewels.delete(jewel);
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
  let curShared = [...build.tree.allocatedNodeIds];
  let curWs1 = [...build.tree.weaponSet1NodeIds];
  let curWs2 = [...build.tree.weaponSet2NodeIds];
  let curWs3 = [...(build.tree.weaponSet3NodeIds ?? [])];
  const initialAll = new Set([...curShared, ...curWs1, ...curWs2, ...curWs3]);
  const classRoot = tree.classStartNodeIds[build.classId];
  // Partial modifier-only fixtures deliberately have no allocated class root.
  if (classRoot === undefined || !initialAll.has(classRoot)) return;
  const unrootedAscendancies = new Set<string>();
  for (const asc of new Set([build.ascendancyId,
    ...[...initialAll].map((id) => tree.nodes[id]?.ascendancyId).filter(Boolean)])) {
    const root = getAscendancyStartNodeId(tree, asc);
    if (asc && (root === undefined || !initialAll.has(root))) unrootedAscendancies.add(asc);
  }
  const isPreservedUnrootedAsc = (id: number) => {
    const asc = tree.nodes[id]?.ascendancyId;
    return Boolean(asc && unrootedAscendancies.has(asc));
  };

  // Iterate mode pruning to convergence so rejecting an invalid shared grant
  // source (e.g. a shared jewel socket bridged only by a weapon set) revokes
  // any weapon-set branch that depended on its grant.
  for (;;) {
    const sets = [new Set(curWs1), new Set(curWs2), new Set(curWs3)];
    const all = new Set([...curShared, ...curWs1, ...curWs2, ...curWs3]);
    const iterBuild: Build = {
      ...build,
      tree: {
        ...build.tree,
        allocatedNodeIds: curShared,
        weaponSet1NodeIds: curWs1,
        weaponSet2NodeIds: curWs2,
        weaponSet3NodeIds: curWs3,
      },
    };
    const reachable = ([0, 1, 2, 3] as const).map((mode) =>
      resolveActiveTreeReachability(iterBuild, tree, { mode }).reachable,
    );
    const keep = (id: number) => {
      if (!tree.nodes[id] || !all.has(id) || isPreservedUnrootedAsc(id)) return true;
      const mode = sets[2]!.has(id) ? 3 : sets[1]!.has(id) ? 2 : sets[0]!.has(id) ? 1 : 0;
      return reachable[mode]!.has(id);
    };
    const nextShared = curShared.filter(keep);
    const nextWs1 = curWs1.filter(keep);
    const nextWs2 = curWs2.filter(keep);
    const nextWs3 = curWs3.filter(keep);
    if (
      nextShared.length === curShared.length &&
      nextWs1.length === curWs1.length &&
      nextWs2.length === curWs2.length &&
      nextWs3.length === curWs3.length
    ) {
      const surviving = new Set([...curShared, ...curWs1, ...curWs2, ...curWs3]);
      for (const id of [...active]) {
        if (!tree.nodes[id] || !initialAll.has(id) || isPreservedUnrootedAsc(id)) continue;
        if (!surviving.has(id)) active.delete(id);
      }
      break;
    }
    curShared = nextShared;
    curWs1 = nextWs1;
    curWs2 = nextWs2;
    curWs3 = nextWs3;
  }
}

export function isPoe2AttributeTravelSmall(node: PassiveNode): boolean {
  if (node.kind !== 'small' || node.ascendancyId) return false;
  if (node.stats.length === 1) {
    const st = node.stats[0]!.trim();
    if (/^\+5\s+to\s+(?:Strength|Dexterity|Intelligence|any Attribute)$/i.test(st)) {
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
  replacedNativeNodeStats?: Map<number, string[]>;
  details: RadiusAndDistanceJewelDetail[];
  appliedNativeEffects?: Set<number>;
}

export function evaluatePoe2TimeLostJewel(params: Poe2TimeLostEvalParams): void {
  const {
    nodeId,
    jewel,
    radiusLabel,
    radiusPx,
    inRadius: collectedInRadius,
    notables: collectedNotables,
    smalls: collectedSmalls,
    attrSmalls: collectedAttrSmalls,
    notableAlsoGrants,
    smallAlsoGrants,
    attrAlsoGrants,
    notableEffectPct,
    smallEffectPct,
    notableEffectByNodeId,
    smallEffectByNodeId,
    globalSmallPassiveEffect,
    addedStatLines,
    replacedNativeNodeStats,
    details,
  } = params;

  // Shared setup also dispatches PoE 1 radius grants here. Time-Lost bases
  // (including Against the Darkness) are PoE 2 only; retain PoE 1 diagnostics.
  const eligible = (node: PassiveNode) => !isPoe2TimeLostBase(jewel) || isPoe2RadiusPassive(node);
  const inRadius = collectedInRadius.filter(eligible);
  const notables = collectedNotables.filter(eligible);
  const smalls = collectedSmalls.filter(eligible);
  const attrSmalls = collectedAttrSmalls.filter(eligible);
  const lines: string[] = [];

  for (const grantLine of notableAlsoGrants) {
    for (const n of notables) {
      const effPct = notableEffectByNodeId.get(n.id) ?? 0;
      lines.push(scaleStatLineNumeric(grantLine, Math.max(0, 1 + effPct / 100)));
    }
  }
  for (const grantLine of smallAlsoGrants) {
    for (const n of smalls) {
      const effPct = (smallEffectByNodeId.get(n.id) ?? 0) + (n.ascendancyId ? 0 : globalSmallPassiveEffect);
      lines.push(scaleStatLineNumeric(grantLine, Math.max(0, 1 + effPct / 100)));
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
    if (effectPct === 0) continue;
    for (const n of nodes) {
      if (params.appliedNativeEffects?.has(n.id)) continue;
      params.appliedNativeEffects?.add(n.id);
      const global = n.kind === 'small' ? globalSmallPassiveEffect : 0;
      const totalEffect = (n.kind === 'small' ? smallEffectByNodeId : notableEffectByNodeId).get(n.id) ?? effectPct;
      if (totalEffect === 0) continue;
      const totalMult = Math.max(0, 1 + (global + totalEffect) / 100);
      const baseMult = Math.max(0, 1 + global / 100);
      if (totalEffect < 0 && replacedNativeNodeStats) {
        // Apply the final once-scaled positive native line directly in setupTreeCollection so
        // unsigned-only parser rules and PercentStat/PerStat tags (e.g. ES-to-Stun Threshold,
        // Projectile Speed, Penetration) preserve exact tags, conditions, and rounding.
        replacedNativeNodeStats.set(
          n.id,
          n.stats.map((st) => scaleStatLineNumeric(st, totalMult)),
        );
        continue;
      }
      // The tree already includes global small effect; add the delta of the combined, once-truncated value.
      const deltas = n.stats.map(st => scaleStatLineDeltaLocal(
        st, totalMult, baseMult,
      )).filter((delta): delta is string => Boolean(delta));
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
    (n) => n.kind === 'keystone' && [n.name.en, n.name.zh, n.name.zhTw].some(name => name?.trim().toLowerCase() === ksKey),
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

/** Apply limits before any socket effects, anoints, radius grants or jump allocation. */
export function filterPoe2LimitedJewels<T extends { nodeId: number; jewel: Item }>(entries: readonly T[]): T[] {
  const groups = [
    /^(?:The Adorned|浮华|浮華|朝氣之靈|朝气之灵)$/i, /^(?:Controlled Metamorphosis|可控变形|可控變形|受控的蛻變|受控的蜕变)$/i,
    /^(?:Split Personality|人格分裂)$/i, /^(?:Voices|天神之音|嗓音)$/i, /^(?:Against the Darkness|抗衡黑暗|抗击黑暗|力抗黑暗)$/i,
    /^(?:From Nothing|无根之源|無根之源|从无到有|從無到有|无中生有|無中生有)$/i, /^(?:Prism of Belief|信念的棱镜|信念的稜鏡|信仰棱鏡|信仰棱镜)$/i,
    /^(?:Megalomaniac|妄想症)$/i, /^(?:Flesh Crucible|血肉玄炉|血肉玄爐|血肉熔炉|血肉熔爐|血肉坩堝|血肉坩埚)$/i, /^(?:Heart of the Well|泉井之心|深井之心|水井之心)$/i,
    /^(?:Grand Spectrum|聚光之石|巨光譜|巨光谱)$/i,
    /^(?:Pale Sovereign's Demand|Conqueror's Demand|苍白王谕|蒼白君主的號令|苍白君主的号令|蒼白王諭|苍白君王的苛求|蒼白君王的苛求)$/i,
  ];
  const counts = new Map<string, number>();
  return [...entries].sort((a, b) => a.nodeId - b.nodeId).filter(({ jewel }) => {
    const group = groups.findIndex(pattern => pattern.test(jewel.name.trim()));
    const explicit = [...jewel.implicits, ...jewel.explicits, jewel.rawText ?? ''].join('\n').match(/(?:Limited to|仅限|僅限)\s*[:：]\s*(\d+)/i);
    const limit = group === 10 ? 3 : group >= 0 ? 1 : explicit ? Number(explicit[1]) : Infinity;
    // The shared Historic filter applies the global limit and its configuration bypass.
    if (!Number.isFinite(limit) || isHistoricTimelessJewel(jewel, 'poe2')) return true;
    const key = group >= 0 ? `group:${group}` : jewel.name.trim().toLowerCase();
    const count = counts.get(key) ?? 0;
    counts.set(key, count + 1);
    return count < limit;
  });
}

export function getPoe2TimeLostRadiusScale(jewel: Item, nodes: readonly PassiveNode[]): number {
  if (jewel.rarity === "UNIQUE" || String(jewel.rarity) === "RELIC" || !isPoe2TimeLostBase(jewel)) return 1;
  return 1 + nodes.flatMap(node => node.stats).reduce((sum, line) => sum + Number(stripPobTags(line).match(/^Non-Unique Time-Lost Jewels have (\d+)% increased radius$/i)?.[1] ?? 0), 0) / 100;
}

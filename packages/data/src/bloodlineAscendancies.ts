import type { LocalizedText, PassiveNode, PassiveTreeData } from '@webpob/core';

export interface BloodlineAscendancyDef {
  /** Internal tree `ascendancyId` key in GGG / PoB1 tree JSON (e.g. `bloodline_aul`). */
  id: string;
  /** Official PathOfBuilding 1 `<Spec secondaryAscendClassId="N">` numeric ID (1–16). */
  pobId: number;
  /** Canonical English name matching upstream PoB1 / tree start node. */
  pobName: string;
  /** Exact start node ID in PoE 1 3.27+ / 3.30 passive tree. */
  startNodeId: number;
  /** Active PoE 1 Bloodline (IDs 4–16) vs legacy Wildwood Affliction (IDs 1–3). */
  group: 'bloodline' | 'wildwood';
  name: LocalizedText;
  nameZhTw: string;
}

/**
 * Official Path of Exile 1 Bloodline & Wildwood Secondary Ascendancies.
 * Numeric `pobId` matches upstream PathOfBuilding `<Spec secondaryAscendClassId="...">`.
 */
export const POE1_BLOODLINE_ASCENDANCIES: readonly BloodlineAscendancyDef[] = [
  // Active PoE 1 Bloodlines (IDs 4–16)
  {
    id: 'bloodline_aul',
    pobId: 8,
    pobName: 'Aul Bloodline',
    startNodeId: 542,
    group: 'bloodline',
    name: { en: 'Aul Bloodline', zh: '奥尔血脉', zhTw: '奧爾血脈' },
    nameZhTw: '奧爾血脈',
  },
  {
    id: 'bloodline_lycia',
    pobId: 9,
    pobName: 'Lycia Bloodline',
    startNodeId: 31958,
    group: 'bloodline',
    name: { en: 'Lycia Bloodline', zh: '莉西娅血脉', zhTw: '莉西婭血脈' },
    nameZhTw: '莉西婭血脈',
  },
  {
    id: 'bloodline_farrul',
    pobId: 11,
    pobName: 'Farrul Bloodline',
    startNodeId: 10861,
    group: 'bloodline',
    name: { en: 'Farrul Bloodline', zh: '法瑞尔血脉', zhTw: '法瑞爾血脈' },
    nameZhTw: '法瑞爾血脈',
  },
  {
    id: 'bloodline_oshabi',
    pobId: 5,
    pobName: 'Oshabi Bloodline',
    startNodeId: 41389,
    group: 'bloodline',
    name: { en: 'Oshabi Bloodline', zh: '欧莱娜血脉', zhTw: '歐莎比血脈' },
    nameZhTw: '歐莎比血脈',
  },
  {
    id: 'bloodline_kinginthemists',
    pobId: 6,
    pobName: 'Nameless Bloodline',
    startNodeId: 9920,
    group: 'bloodline',
    name: { en: 'Nameless Bloodline', zh: '无名血脉', zhTw: '無名血脈' },
    nameZhTw: '無名血脈',
  },
  {
    id: 'bloodline_catarina',
    pobId: 7,
    pobName: 'Catarina Bloodline',
    startNodeId: 9086,
    group: 'bloodline',
    name: { en: 'Catarina Bloodline', zh: '卡塔莉娜血脉', zhTw: '卡塔莉娜血脈' },
    nameZhTw: '卡塔莉娜血脈',
  },
  {
    id: 'bloodline_olroth',
    pobId: 10,
    pobName: 'Olroth Bloodline',
    startNodeId: 37815,
    group: 'bloodline',
    name: { en: 'Olroth Bloodline', zh: '欧罗什血脉', zhTw: '歐羅什血脈' },
    nameZhTw: '歐羅什血脈',
  },
  {
    id: 'bloodline_trialmaster',
    pobId: 4,
    pobName: 'Chaos Bloodline',
    startNodeId: 17297,
    group: 'bloodline',
    name: { en: 'Chaos Bloodline', zh: '混沌血脉', zhTw: '混沌血脈' },
    nameZhTw: '混沌血脈',
  },
  {
    id: 'bloodline_delirious',
    pobId: 12,
    pobName: 'Delirious',
    startNodeId: 9939,
    group: 'bloodline',
    name: { en: 'Delirious Bloodline', zh: '亢奋血脉', zhTw: '譫妄血脈' },
    nameZhTw: '譫妄血脈',
  },
  {
    id: 'bloodline_breachlord',
    pobId: 13,
    pobName: 'Breachlord',
    startNodeId: 63630,
    group: 'bloodline',
    name: { en: 'Breachlord Bloodline', zh: '裂隙领主血脉', zhTw: '裂痕領主血脈' },
    nameZhTw: '裂痕領主血脈',
  },
  {
    id: 'bloodline_necromantic',
    pobId: 14,
    pobName: 'Necromantic',
    startNodeId: 8133,
    group: 'bloodline',
    name: { en: 'Necromantic Bloodline', zh: '死灵血脉', zhTw: '死靈血脈' },
    nameZhTw: '死靈血脈',
  },
  {
    id: 'bloodline_brinerot',
    pobId: 15,
    pobName: 'Velka Bloodline',
    startNodeId: 7600,
    group: 'bloodline',
    name: { en: 'Velka Bloodline', zh: '维尔卡血脉', zhTw: '維爾卡血脈' },
    nameZhTw: '維爾卡血脈',
  },
  {
    id: 'bloodline_abyssal',
    pobId: 16,
    pobName: 'Abyssal Bloodline',
    startNodeId: 35214,
    group: 'bloodline',
    name: { en: 'Abyssal Bloodline', zh: '深渊血脉', zhTw: '深淵血脈' },
    nameZhTw: '深淵血脈',
  },
  // Legacy Wildwood Secondary Ascendancies (IDs 1–3)
  {
    id: 'bloodline_warden',
    pobId: 1,
    pobName: 'Warden of the Maji',
    startNodeId: 9414,
    group: 'wildwood',
    name: { en: 'Warden of the Maji', zh: '众神守望者', zhTw: '眾神守望者' },
    nameZhTw: '眾神守望者',
  },
  {
    id: 'bloodline_warlock',
    pobId: 2,
    pobName: 'Warlock of the Mists',
    startNodeId: 42328,
    group: 'wildwood',
    name: { en: 'Warlock of the Mists', zh: '迷雾术士', zhTw: '迷霧術士' },
    nameZhTw: '迷霧術士',
  },
  {
    id: 'bloodline_primalist',
    pobId: 3,
    pobName: 'Wildwood Primalist',
    startNodeId: 10622,
    group: 'wildwood',
    name: { en: 'Wildwood Primalist', zh: '荒林原初者', zhTw: '荒林原初者' },
    nameZhTw: '荒林原初者',
  },
];

const BLOODLINE_BY_ID = new Map<string, BloodlineAscendancyDef>();
const BLOODLINE_BY_POB_ID = new Map<number, BloodlineAscendancyDef>();
const BLOODLINE_ALIAS_LOOKUP = new Map<string, BloodlineAscendancyDef>();

for (const def of POE1_BLOODLINE_ASCENDANCIES) {
  BLOODLINE_BY_ID.set(def.id.toLowerCase(), def);
  BLOODLINE_BY_POB_ID.set(def.pobId, def);
  const aliases = [
    def.id,
    def.id.replace(/^bloodline_/, ''),
    def.pobName,
    def.name.en,
    def.name.zh,
    def.nameZhTw,
  ];
  for (const alias of aliases) {
    BLOODLINE_ALIAS_LOOKUP.set(alias.toLowerCase().trim(), def);
  }
}

export function isBloodlineAscendancyId(id?: string): boolean {
  if (!id) return false;
  const key = id.toLowerCase().trim();
  return key.startsWith('bloodline_') || BLOODLINE_BY_ID.has(key);
}

export function getBloodlineById(id?: string): BloodlineAscendancyDef | undefined {
  if (!id) return undefined;
  return BLOODLINE_BY_ID.get(id.toLowerCase().trim());
}

export function getBloodlineByPobId(pobId?: number): BloodlineAscendancyDef | undefined {
  if (pobId === undefined || !Number.isFinite(pobId) || pobId <= 0) return undefined;
  return BLOODLINE_BY_POB_ID.get(Math.trunc(pobId));
}

export function resolveBloodlineAscendancyId(raw?: string | number | null): string {
  if (raw === undefined || raw === null) return '';
  if (typeof raw === 'number') {
    return getBloodlineByPobId(raw)?.id ?? '';
  }
  const trimmed = raw.trim();
  if (!trimmed || /^0|none|nil$/i.test(trimmed)) return '';
  if (/^\d+$/.test(trimmed)) {
    return getBloodlineByPobId(Number(trimmed))?.id ?? '';
  }
  return BLOODLINE_ALIAS_LOOKUP.get(trimmed.toLowerCase())?.id ?? '';
}

/**
 * Returns Bloodline / Secondary Ascendancies whose passive nodes actually exist
 * in the currently loaded passive tree (empty for PoE 2 or pre-Bloodline PoE 1 trees).
 */
export function getAvailableBloodlinesForTree(tree: PassiveTreeData): BloodlineAscendancyDef[] {
  if (tree.game !== 'poe1') return [];
  const presentKeys = new Set<string>();
  for (const node of Object.values(tree.nodes)) {
    if (node.ascendancyId && node.ascendancyId.toLowerCase().startsWith('bloodline_')) {
      presentKeys.add(node.ascendancyId.toLowerCase());
    }
  }
  if (presentKeys.size === 0) return [];
  return POE1_BLOODLINE_ASCENDANCIES.filter((def) => presentKeys.has(def.id));
}

/**
 * Official GGG / PoB 1 `TreeData/3_30/tree.lua` orbit radii and skills-per-orbit tables
 * (`orbit` 0..6) used to project collapsed Bloodline / Wildwood orbit nodes without modifying
 * historical static `poe1-tree-*.json` files or `manifest.json`.
 */
const POE1_ORBIT_RADII = [0, 82, 162, 335, 493, 662, 846] as const;
const POE1_SKILLS_PER_ORBIT = [1, 6, 16, 16, 40, 72, 72] as const;
const POE1_ORBIT_ANGLES_16_DEG = [
  0, 30, 45, 60, 90, 120, 135, 150, 180, 210, 225, 240, 270, 300, 315, 330,
] as const;
const POE1_ORBIT_ANGLES_40_DEG = [
  0, 10, 20, 30, 40, 45, 50, 60, 70, 80, 90, 100, 110, 120, 130, 135, 140, 150, 160, 170,
  180, 190, 200, 210, 220, 225, 230, 240, 250, 260, 270, 280, 290, 300, 310, 315, 320, 330, 340, 350,
] as const;

/**
 * Upstream PoB 1 `TreeData/3_30/tree.lua` `orbitIndex` values for all 16 PoE 1 Bloodline &
 * Wildwood Secondary Ascendancy orbit nodes (`orbit > 0`) whose `r`/`a` were collapsed to `0`
 * in compact `poe1-tree-3_27..3_30.json`.
 */
const POE1_BLOODLINE_ORBIT_INDEX: Readonly<Record<number, number>> = {
  // bloodline_abyssal
  2643: 4, 25703: 13, 57472: 4, 58999: 11,
  // bloodline_aul
  9437: 5, 10696: 11, 16350: 11, 41464: 5,
  // bloodline_breachlord
  6344: 3, 35069: 4, 48406: 7, 48711: 12, 52855: 6, 53398: 12,
  // bloodline_brinerot
  13362: 12, 19078: 11, 34977: 2, 39381: 5, 51685: 4,
  // bloodline_catarina
  14190: 6, 17309: 2, 17570: 12, 38886: 7, 44848: 1, 59826: 12,
  // bloodline_delirious
  30061: 13, 33670: 4, 34442: 12, 39486: 8, 46704: 4, 52408: 9,
  // bloodline_farrul
  15739: 9, 31878: 11, 34952: 14, 35011: 7, 41387: 8, 48251: 12,
  // bloodline_kinginthemists
  12354: 3, 43902: 10, 44903: 4, 46649: 5, 48836: 12, 52553: 12,
  // bloodline_lycia
  3872: 9, 8638: 5, 27869: 13, 32740: 9, 36020: 13, 47767: 5,
  // bloodline_necromantic
  5452: 0, 12860: 1, 38740: 12, 43660: 4, 60686: 4,
  // bloodline_olroth
  10916: 4, 13988: 12, 25187: 4, 32265: 8, 58438: 12, 63020: 8,
  // bloodline_oshabi
  12542: 6, 18519: 11, 32216: 3, 36393: 13, 47543: 13, 63834: 3,
  // bloodline_primalist
  4245: 23, 10539: 5, 18060: 0, 22174: 30, 24462: 8, 29914: 33, 34229: 5, 43670: 27, 54139: 37, 63623: 8,
  // bloodline_trialmaster
  7403: 4, 57290: 3, 60118: 12, 61092: 11,
  // bloodline_warden
  5220: 12, 8243: 8, 20772: 11, 24764: 9, 29212: 13, 29259: 13, 32605: 4, 33897: 8,
  34637: 30, 34814: 17, 41197: 11, 48606: 12, 53414: 20, 63362: 23,
  // bloodline_warlock
  699: 17, 8982: 27, 19689: 5, 20931: 22, 23155: 13, 24924: 24, 26596: 11,
  30632: 11, 39142: 29, 45727: 8, 52780: 31, 57850: 4, 58281: 13, 60511: 8,
};

function calcPoe1OrbitAngleRad(orbit: number, orbitIndex: number): number {
  const skillsInOrbit = POE1_SKILLS_PER_ORBIT[orbit] ?? 16;
  let deg: number;
  if (skillsInOrbit === 16) {
    deg = POE1_ORBIT_ANGLES_16_DEG[orbitIndex] ?? (360 * orbitIndex) / skillsInOrbit;
  } else if (skillsInOrbit === 40) {
    deg = POE1_ORBIT_ANGLES_40_DEG[orbitIndex] ?? (360 * orbitIndex) / skillsInOrbit;
  } else {
    deg = (360 * orbitIndex) / skillsInOrbit;
  }
  return (deg * Math.PI) / 180;
}

function normalizeAngleRad(rad: number): number {
  const twoPi = Math.PI * 2;
  return ((rad % twoPi) + twoPi) % twoPi;
}

/**
 * Unfolds collapsed PoE 1 `bloodline_*` orbit nodes (`orbit > 0`, `orbitRadius === 0`, `angle === 0`)
 * onto their upstream orbit radii and radial branch angles during tree hydration so all 16 Bloodline /
 * Wildwood panels render with zero overlapping coordinates and authentic same-orbit arcs.
 *
 * Uses exact upstream PoB `orbitIndex` angles for known official Bloodline nodes, and falls back
 * to a deterministic topological radial layout (anchored to satellite multi-choice nodes when present)
 * for any future or synthetic Bloodline panel.
 */
export function unfoldCollapsedPoe1BloodlineNodes(
  nodes: Record<number, PassiveNode>,
  groups: Record<number, { x: number; y: number }>,
): void {
  const byAsc = new Map<string, PassiveNode[]>();
  for (const node of Object.values(nodes)) {
    if (!node.ascendancyId || !isBloodlineAscendancyId(node.ascendancyId)) continue;
    if (node.x <= -90000 || node.y <= -90000) continue;
    const key = node.ascendancyId.toLowerCase();
    let list = byAsc.get(key);
    if (!list) {
      list = [];
      byAsc.set(key, list);
    }
    list.push(node);
  }

  for (const ascNodes of byAsc.values()) {
    const byGroup = new Map<number, PassiveNode[]>();
    for (const node of ascNodes) {
      if (node.group === undefined) continue;
      let list = byGroup.get(node.group);
      if (!list) {
        list = [];
        byGroup.set(node.group, list);
      }
      list.push(node);
    }

    for (const [groupId, groupNodes] of byGroup) {
      const hub = groupNodes.find((n) => (n.orbit ?? 0) === 0);
      const center = groups[groupId] ?? (hub ? { x: hub.x, y: hub.y } : undefined);
      if (!center) continue;

      const collapsed = groupNodes.filter(
        (n) =>
          (n.orbit ?? 0) > 0 &&
          !(n.orbitRadius && n.orbitRadius > 0) &&
          !(n.angle && n.angle !== 0) &&
          Math.hypot(n.x - center.x, n.y - center.y) < 1,
      );
      if (collapsed.length === 0) continue;

      // Register group center so same-orbit edges can render curved arcs
      if (!groups[groupId]) {
        groups[groupId] = { x: center.x, y: center.y };
      }

      const fallbackNodes: PassiveNode[] = [];
      for (const node of collapsed) {
        const orbit = node.orbit ?? 2;
        const radius = POE1_ORBIT_RADII[orbit] ?? orbit * 160;
        const oidx = POE1_BLOODLINE_ORBIT_INDEX[node.id];
        if (oidx !== undefined) {
          const angle = calcPoe1OrbitAngleRad(orbit, oidx);
          node.orbitRadius = radius;
          node.angle = angle;
          node.x = Math.round(center.x + Math.sin(angle) * radius);
          node.y = Math.round(center.y - Math.cos(angle) * radius);
        } else {
          fallbackNodes.push(node);
        }
      }

      if (fallbackNodes.length === 0) continue;

      // Deterministic radial-topology fallback for any unknown/synthetic collapsed Bloodline nodes.
      const fallbackSet = new Set(fallbackNodes.map((n) => n.id));
      const groupNodeById = new Map(groupNodes.map((n) => [n.id, n]));
      const occupiedKeys = new Set<string>(
        ascNodes
          .filter((n) => !fallbackSet.has(n.id))
          .map((n) => `${Math.round(n.x / 40)}:${Math.round(n.y / 40)}`),
      );

      // Build BFS parent tree from hub across fallback nodes first, then seed disconnected components.
      const parentOf = new Map<number, number>();
      const childrenOf = new Map<number, number[]>();
      const drainBfsQueue = (queue: number[]): void => {
        while (queue.length > 0) {
          const cur = queue.shift()!;
          const node = groupNodeById.get(cur);
          if (!node) continue;
          for (const adjId of [...node.adjacent].sort((a, b) => a - b)) {
            if (fallbackSet.has(adjId) && !parentOf.has(adjId)) {
              parentOf.set(adjId, cur);
              let kids = childrenOf.get(cur);
              if (!kids) {
                kids = [];
                childrenOf.set(cur, kids);
              }
              kids.push(adjId);
              queue.push(adjId);
            }
          }
        }
      };

      const initialQueue: number[] = [];
      if (hub) {
        for (const adjId of [...hub.adjacent].sort((a, b) => a - b)) {
          if (fallbackSet.has(adjId) && !parentOf.has(adjId)) {
            parentOf.set(adjId, hub.id);
            initialQueue.push(adjId);
          }
        }
      }
      drainBfsQueue(initialQueue);

      for (const n of [...fallbackNodes].sort((a, b) => a.id - b.id)) {
        if (!parentOf.has(n.id)) {
          parentOf.set(n.id, hub?.id ?? -1);
          drainBfsQueue([n.id]);
        }
      }

      const roots = [...fallbackNodes]
        .filter((n) => parentOf.get(n.id) === (hub?.id ?? -1))
        .sort((a, b) => a.id - b.id);

      // Anchor each top-level branch toward any satellite node it reaches; otherwise space evenly.
      const branchAngles = new Map<number, number>();
      const unanchoredRoots: PassiveNode[] = [];
      for (const root of roots) {
        const subIds = new Set<number>();
        const stack = [root.id];
        while (stack.length > 0) {
          const cur = stack.pop()!;
          if (subIds.has(cur)) continue;
          subIds.add(cur);
          for (const k of childrenOf.get(cur) ?? []) stack.push(k);
        }
        let satSumX = 0;
        let satSumY = 0;
        let satCount = 0;
        for (const sid of subIds) {
          const sn = groupNodeById.get(sid);
          if (!sn) continue;
          for (const adjId of sn.adjacent) {
            const neighbor = nodes[adjId];
            if (
              neighbor &&
              neighbor.id !== hub?.id &&
              !fallbackSet.has(neighbor.id) &&
              Math.hypot(neighbor.x - center.x, neighbor.y - center.y) >= 40
            ) {
              satSumX += neighbor.x - center.x;
              satSumY += neighbor.y - center.y;
              satCount++;
            }
          }
        }
        if (satCount > 0) {
          branchAngles.set(root.id, normalizeAngleRad(Math.atan2(satSumX / satCount, -(satSumY / satCount))));
        } else {
          unanchoredRoots.push(root);
        }
      }

      const step = (Math.PI * 2) / Math.max(1, roots.length);
      unanchoredRoots.forEach((root, idx) => {
        let candidate = normalizeAngleRad((idx + 0.5) * step);
        for (let tries = 0; tries < 16; tries++) {
          const tooClose = [...branchAngles.values()].some((a) => {
            const diff = Math.abs(normalizeAngleRad(candidate - a));
            return Math.min(diff, Math.PI * 2 - diff) < Math.PI / 8;
          });
          if (!tooClose) break;
          candidate = normalizeAngleRad(candidate + Math.PI / 8);
        }
        branchAngles.set(root.id, candidate);
      });

      const placeSubtree = (nodeId: number, baseAngle: number): void => {
        const node = groupNodeById.get(nodeId);
        if (!node) return;
        const orbit = node.orbit ?? 2;
        const radius = POE1_ORBIT_RADII[orbit] ?? orbit * 160;
        let angle = normalizeAngleRad(baseAngle);
        for (let attempt = 0; attempt < 24; attempt++) {
          const x = Math.round(center.x + Math.sin(angle) * radius);
          const y = Math.round(center.y - Math.cos(angle) * radius);
          const cellKey = `${Math.round(x / 40)}:${Math.round(y / 40)}`;
          if (!occupiedKeys.has(cellKey)) {
            occupiedKeys.add(cellKey);
            node.orbitRadius = radius;
            node.angle = angle;
            node.x = x;
            node.y = y;
            break;
          }
          const delta = Math.ceil((attempt + 1) / 2) * (Math.PI / 12) * (attempt % 2 === 0 ? 1 : -1);
          angle = normalizeAngleRad(baseAngle + delta);
        }
        const kids = childrenOf.get(nodeId) ?? [];
        const fanStep = Math.PI / 8;
        kids.forEach((childId, i) => {
          const child = groupNodeById.get(childId);
          const sameOrbit = child && (child.orbit ?? 2) === orbit;
          const offset =
            kids.length === 1
              ? sameOrbit
                ? fanStep
                : 0
              : (i - (kids.length - 1) / 2) * fanStep;
          placeSubtree(childId, angle + offset);
        });
      };

      for (const root of roots) {
        placeSubtree(root.id, branchAngles.get(root.id) ?? 0);
      }
    }
  }
}

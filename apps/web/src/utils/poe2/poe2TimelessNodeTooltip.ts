import type { Build, PassiveNode, PassiveTreeData } from '@webpob/core';
import { getJewelRadiusPx, parseTimelessJewel } from '@webpob/calc';
import { getTimelessJewelData } from '@webpob/data';
import type { TimelessNodeAnnotation } from '../timelessNodeTooltipTypes';

const POE2_TIMELESS_JEWEL_ZH: Readonly<Record<string, string>> = {
  'Heroic Tragedy': '英雄的悲歌',
  'Undying Hate': '不朽之恨',
};

interface Poe2ConquerorKeystoneInfo {
  nameEn: string;
  nameZh: string;
  stats: string[];
}

const POE2_CONQUEROR_KEYSTONES: Readonly<Record<string, Poe2ConquerorKeystoneInfo>> = {
  'heroic tragedy:vorana': {
    nameEn: 'Black Scythe Training',
    nameZh: '黑镰训练',
    stats: [
      'Strength provides no inherent bonus to Maximum Life',
      '1% increased maximum Energy Shield per 2 Strength',
    ],
  },
  'heroic tragedy:medved': {
    nameEn: 'Circular Teachings',
    nameZh: '循环教诲',
    stats: [
      'Gain no inherent bonus from Dexterity',
      '1% increased Armour per 2 Dexterity',
    ],
  },
  'heroic tragedy:olroth': {
    nameEn: 'Knightly Tenets',
    nameZh: '骑士信条',
    stats: [
      'Gain no inherent bonus from Intelligence',
      '1% increased Evasion Rating per 2 Intelligence',
    ],
  },
  'undying hate:amanamu': {
    nameEn: 'Sacrifice of Flesh',
    nameZh: '血肉献祭',
    stats: [
      'When taking damage from Hits, 20% of Life Loss is prevented, then 150% of Life Loss prevented this way is Lost over 4 seconds',
    ],
  },
  'undying hate:kulemak': {
    nameEn: 'Sacrifice of Loyalty',
    nameZh: '忠诚献祭',
    stats: [
      'You deal 1% more Damage per 2 total Power of your Undead Minions',
      'Undead Minions have 25% less maximum Life',
    ],
  },
  'undying hate:kurgal': {
    nameEn: 'Sacrifice of Mind',
    nameZh: '心智献祭',
    stats: [
      'Mana Recovery from Regeneration Overflows maximum Mana',
      '50% less Mana Regeneration Rate',
    ],
  },
  'undying hate:tecrod': {
    nameEn: 'Sacrifice of Blood',
    nameZh: '鲜血献祭',
    stats: [
      'Regenerate 1 Life per second per 16 Life spent in the past 4 seconds',
      '20% more Life Cost of Skills',
    ],
  },
  'undying hate:ulaman': {
    nameEn: 'Sacrifice of Sight',
    nameZh: '视野献祭',
    stats: [
      'Projectiles do one of the following at random: Fork an additional time, Chain an additional time, Chain from Terrain an additional time, Cannot collide with targets',
    ],
  },
};

const POE2_KEYSTONE_ID_ZH: Readonly<Record<string, string>> = {
  kalguur_keystone_1: '黑镰训练',
  kalguur_keystone_2: '循环教诲',
  kalguur_keystone_3: '骑士信条',
  abyss_keystone_1: '血肉献祭',
  abyss_keystone_2: '忠诚献祭',
  abyss_keystone_3: '心智献祭',
  abyss_keystone_4: '鲜血献祭',
  abyss_keystone_5: '视野献祭',
};

function isPoe2AttributeTravelSmall(node: PassiveNode): boolean {
  if (node.kind !== 'small' || node.ascendancyId) return false;
  if (node.name.en.trim().toLowerCase() === 'attribute') return true;
  if (node.stats.length !== 1) return false;
  const cleaned = node.stats[0]!.replace(/\{[^}]*\}/g, '').trim();
  return /^\+(?:5|10) to (?:Strength|Dexterity|Intelligence|any Attribute)$/i.test(cleaned);
}

function getAllPoe2NodesInRadius(
  socketNode: PassiveNode,
  tree: PassiveTreeData,
  radiusPx: number,
): PassiveNode[] {
  const rSq = radiusPx * radiusPx;
  const out: PassiveNode[] = [];
  for (const node of Object.values(tree.nodes)) {
    if (node.id === socketNode.id) continue;
    if (node.ascendancyId || node.kind === 'mastery' || node.kind === 'start' || node.kind === 'jewel') {
      continue;
    }
    const dx = node.x - socketNode.x;
    const dy = node.y - socketNode.y;
    if (dx * dx + dy * dy <= rSq) {
      out.push(node);
    }
  }
  return out;
}

/**
 * Resolves per-node PoE 2 Timeless Jewel (`Heroic Tragedy` / `Undying Hate`) annotations
 * within any socketed jewel's radius:
 * - Replaced Conqueror Keystones
 * - Configured `nodeOverrides` inside the jewel's radius
 * - Deterministic `Undying Hate` small-node Tribute transformations (+5 replace / +3 attribute add)
 */
export function buildPoe2TimelessNodeAnnotations(
  build: Build,
  tree: PassiveTreeData,
): Map<number, TimelessNodeAnnotation> {
  const map = new Map<number, TimelessNodeAnnotation>();
  if (build.game !== 'poe2') return map;

  const socketed = build.tree.socketedJewels ?? {};
  const timelessData = getTimelessJewelData('poe2');
  const overrides = build.tree.nodeOverrides ?? {};

  for (const [nodeIdStr, itemId] of Object.entries(socketed)) {
    const socketNodeId = Number(nodeIdStr);
    const jewel = build.items[itemId];
    const socketNode = tree.nodes[socketNodeId];
    if (!jewel || !socketNode) continue;

    const parsed = parseTimelessJewel(jewel, 'poe2');
    if (!parsed) continue;

    const jewelNameZh = jewel.nameZh ?? POE2_TIMELESS_JEWEL_ZH[parsed.jewelType];
    const baseMeta = {
      jewelNodeId: socketNodeId,
      jewelName: jewel.name || parsed.jewelType,
      jewelNameZh,
      jewelType: parsed.jewelType,
      conqueror: parsed.conqueror,
      seed: parsed.seed,
    };

    const radiusPx = getJewelRadiusPx(parsed.radiusLabel, 'poe2', tree.version);
    const nodesInRadius = getAllPoe2NodesInRadius(socketNode, tree, radiusPx);

    // Prefer loaded official PoE 2 timeless metadata when available, falling back to built-in table
    const ksKey = `${parsed.jewelType.toLowerCase()}:${parsed.conqueror.toLowerCase()}`;
    const builtInKs = POE2_CONQUEROR_KEYSTONES[ksKey];
    const rawConquerors = (timelessData as { conquerorKeystones?: unknown } | undefined)?.conquerorKeystones;
    const conquerorList = Array.isArray(rawConquerors)
      ? (rawConquerors as Array<{ jewel: string; conqueror: string; name: string; stats: string[]; keystoneId: string }>)
      : [];
    const dataKs = conquerorList.find(
      (entry) =>
        entry.jewel.toLowerCase() === parsed.jewelType.toLowerCase() &&
        entry.conqueror.toLowerCase() === parsed.conqueror.toLowerCase(),
    );
    const resolvedKs: Poe2ConquerorKeystoneInfo | undefined = dataKs
      ? {
          nameEn: dataKs.name,
          nameZh: POE2_KEYSTONE_ID_ZH[dataKs.keystoneId] ?? builtInKs?.nameZh ?? dataKs.name,
          stats: [...dataKs.stats],
        }
      : builtInKs;

    for (const node of nodesInRadius) {
      // 1. Explicit node override configured inside radius takes precedence
      const override = overrides[node.id];
      if (override && override.stats.length > 0) {
        map.set(node.id, {
          ...baseMeta,
          mode: 'replace',
          isKeystone: node.kind === 'keystone',
          newNameEn: override.name || node.name.en,
          stats: [...override.stats],
        });
        continue;
      }

      // 2. Conqueror Keystone replacement
      if (node.kind === 'keystone' && resolvedKs) {
        map.set(node.id, {
          ...baseMeta,
          mode: 'replace',
          isKeystone: true,
          newNameEn: resolvedKs.nameEn,
          newNameZh: resolvedKs.nameZh,
          stats: [...resolvedKs.stats],
        });
        continue;
      }

      // 3. Undying Hate deterministic small-node Tribute transformations
      if (parsed.jewelType === 'Undying Hate' && node.kind === 'small') {
        if (isPoe2AttributeTravelSmall(node)) {
          map.set(node.id, {
            ...baseMeta,
            mode: 'add',
            stats: ['+3 to Tribute'],
            statsZh: ['+3 贡品'],
          });
        } else {
          map.set(node.id, {
            ...baseMeta,
            mode: 'replace',
            newNameEn: 'Tribute',
            newNameZh: '贡品',
            stats: ['+5 to Tribute'],
            statsZh: ['+5 贡品'],
          });
        }
      }
    }
  }

  return map;
}

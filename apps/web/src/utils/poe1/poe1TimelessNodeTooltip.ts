import type { Build, PassiveNode, PassiveTreeData } from '@webpob/core';
import {
  createBinaryDatasetTimelessLutLookup,
  getJewelRadiusPx,
  parseTimelessJewel,
  resolveTimelessJewelLutFiles,
  type TimelessJewelType,
} from '@webpob/calc';
import { getTimelessJewelData, getTimelessLutBuffer } from '@webpob/data';
import type { TimelessNodeAnnotation } from '../timelessNodeTooltipTypes';

const POE1_TIMELESS_JEWEL_ZH: Readonly<Record<string, string>> = {
  'Glorious Vanity': '光彩夺目',
  'Lethal Pride': '致命的骄傲',
  'Brutal Restraint': '残酷的纪律',
  'Militant Faith': '好战的信仰',
  'Elegant Hubris': '优雅的狂妄',
  'Heroic Tragedy': '英雄的悲歌',
  'Festering Vengeance': '溃烂复仇',
  'Extinguishing Grasp': '湮灭之握',
  'Baleful Dominion': '祸害统治',
  'Destructive Aspiration': '毁灭之志',
  'Reclaimed Malevolence': '重塑怨毒',
};

type Poe1TimelessJewelKey = Parameters<typeof resolveTimelessJewelLutFiles>[0]['jewelKey'];

const POE1_JEWEL_TYPE_TO_KEY: Readonly<Record<string, Poe1TimelessJewelKey>> = {
  'Glorious Vanity': 'gloriousVanity',
  'Lethal Pride': 'lethalPride',
  'Brutal Restraint': 'brutalRestraint',
  'Militant Faith': 'militantFaith',
  'Elegant Hubris': 'elegantHubris',
  'Heroic Tragedy': 'heroicTragedy',
  'Festering Vengeance': 'festeringVengeance',
  'Extinguishing Grasp': 'extinguishingGrasp',
  'Baleful Dominion': 'balefulDominion',
  'Destructive Aspiration': 'destructiveAspiration',
  'Reclaimed Malevolence': 'reclaimedMalevolence',
};

interface Poe1ConquerorKeystoneInfo {
  nameEn: string;
  nameZh: string;
  stats: string[];
}

const POE1_CONQUEROR_KEYSTONES: Readonly<Record<string, Poe1ConquerorKeystoneInfo>> = {
  'glorious vanity:doryani': {
    nameEn: 'Corrupted Soul',
    nameZh: '腐化之魂',
    stats: [
      '50% of Non-Chaos Damage taken bypasses Energy Shield',
      'Gain 15% of Maximum Life as Extra Maximum Energy Shield',
    ],
  },
  'glorious vanity:xibaqua': {
    nameEn: 'Divine Flesh',
    nameZh: '神圣血肉',
    stats: [
      'All Damage taken bypasses Energy Shield',
      '50% of Elemental Damage taken as Chaos Damage',
      '+5% to maximum Chaos Resistance',
    ],
  },
  'glorious vanity:ahuana': {
    nameEn: 'Immortal Ambition',
    nameZh: '不朽野望',
    stats: [
      'Energy Shield starts at zero',
      'Cannot Recharge or Regenerate Energy Shield',
      'Lose 5% of Energy Shield per second',
      'Life Leech effects are not removed at Full Life',
      'Life Leech effects Recover Energy Shield instead while on Full Life',
    ],
  },
  'lethal pride:kaom': {
    nameEn: 'Strength of Blood',
    nameZh: '血之力量',
    stats: [
      'Life Recovery from Non-Instant Leech is not applied',
      '2% additional Physical Damage Reduction for every 3% Life Recovery per second from Leech',
    ],
  },
  'lethal pride:rakiata': {
    nameEn: 'Tempered by War',
    nameZh: '战火淬炼',
    stats: [
      '50% of Cold and Lightning Damage taken as Fire Damage',
      '50% less Cold Resistance',
      '50% less Lightning Resistance',
    ],
  },
  'lethal pride:akoya': {
    nameEn: 'Chainbreaker',
    nameZh: '破链者',
    stats: [
      'Mana Recovery from Regeneration is not applied',
      '1 Rage Regenerated for every 25 Mana Regeneration per Second',
      'Does not delay Inherent Loss of Rage',
      'Skills Cost +3 Rage',
    ],
  },
  'brutal restraint:balbala': {
    nameEn: 'The Traitor',
    nameZh: '叛徒',
    stats: ['Flasks Gain 4 Charges per empty Flask Slot every 5 seconds'],
  },
  'brutal restraint:asenath': {
    nameEn: 'Dance with Death',
    nameZh: '与死共舞',
    stats: [
      "Can't use Helmets",
      'Your Critical Strike Chance is Lucky',
      'Your Damage with Critical Strikes is Lucky',
      "Enemies' Damage with Critical Strikes against you is Lucky",
    ],
  },
  'brutal restraint:nasima': {
    nameEn: 'Second Sight',
    nameZh: '第二视界',
    stats: [
      'You are Blind',
      'Blind does not affect your Light Radius',
      '25% more Melee Critical Strike Chance while Blinded',
    ],
  },
  'militant faith:dominus': {
    nameEn: 'Inner Conviction',
    nameZh: '内在信念',
    stats: [
      '3% more Spell Damage per Power Charge',
      'Gain Power Charges instead of Frenzy Charges',
    ],
  },
  'militant faith:maxarius': {
    nameEn: 'Transcendence',
    nameZh: '超脱',
    stats: [
      'Armour applies to Fire, Cold and Lightning Damage taken from Hits instead of Physical Damage',
      '-15% to all maximum Elemental Resistances',
    ],
  },
  'militant faith:avarius': {
    nameEn: 'Power of Purpose',
    nameZh: '信念之力',
    stats: ['80% of Maximum Mana is converted to twice that much Armour'],
  },
  'elegant hubris:cadiro': {
    nameEn: 'Supreme Decadence',
    nameZh: '极致奢靡',
    stats: [
      'Life Recovery from Flasks also applies to Energy Shield',
      '30% less Life Recovery from Flasks',
    ],
  },
  'elegant hubris:victario': {
    nameEn: 'Supreme Grandstanding',
    nameZh: '极致炫耀',
    stats: [
      'Nearby Allies and Enemies Share Charges with you',
      'Enemies Hitting you have 10% chance to gain an Endurance, Frenzy or Power Charge',
    ],
  },
  'elegant hubris:caspiro': {
    nameEn: 'Supreme Ostentation',
    nameZh: '极致浮夸',
    stats: ['Ignore Attribute Requirements', 'Gain no inherent bonuses from Attributes'],
  },
  'heroic tragedy:vorana': {
    nameEn: 'Black Scythe Training',
    nameZh: '黑镰训练',
    stats: [
      'Removes all Energy Shield',
      'Chance to Evade Hits is based off of 200% of your Ward instead of your Evasion Rating',
      'Physical Damage Reduction from Hits is based off of 200% of your Ward instead of your Armour',
    ],
  },
  'heroic tragedy:medved': {
    nameEn: 'Unbreaking',
    nameZh: '不破之志',
    stats: ['40% less Ward', 'Ward has a 60% chance to not Break'],
  },
  'heroic tragedy:olroth': {
    nameEn: 'Knightly Vow',
    nameZh: '骑士誓言',
    stats: ['Knightly Vow'],
  },
  'heroic tragedy:uhtred': {
    nameEn: 'Celestial Mathematics',
    nameZh: '星界算术',
    stats: ['Celestial Mathematics'],
  },
  'festering vengeance:tecrod': {
    nameEn: 'Overwhelming Hate',
    nameZh: '压倒性仇恨',
    stats: [
      '20% less maximum Life',
      'Increases and reductions to Maximum Life also apply to Maximum Rage at 20% Value',
    ],
  },
  'extinguishing grasp:ulaman': {
    nameEn: 'Weighted Exchange',
    nameZh: '权重交换',
    stats: [
      'Take 15% more damage from Non-Critical Strikes',
      'Take 30% less damage from Critical Strikes',
    ],
  },
  'baleful dominion:kurgal': {
    nameEn: 'Reconstructed Essence',
    nameZh: '重构精华',
    stats: ['Life Recoup also recovers Mana', '50% less recovery from Recoup'],
  },
  'destructive aspiration:amanamu': {
    nameEn: 'The Loyal Few',
    nameZh: '忠诚少数',
    stats: [
      'Minions take 10% less Damage while you have a Zombie',
      'Minions deal 10% more Damage while you have a Skeleton',
      'Minions gain 10% of Non-Chaos Damage as extra Chaos Damage while you have a Spectre',
      'Maximum number of raised Spectres, Skeletons and Zombies is 1',
    ],
  },
};

const ABYSSAL_POE1_TYPES = new Set<TimelessJewelType>([
  'Festering Vengeance',
  'Extinguishing Grasp',
  'Baleful Dominion',
  'Destructive Aspiration',
  'Reclaimed Malevolence',
]);

function isPoe1AttributeTravelSmall(node: PassiveNode): boolean {
  if (node.kind !== 'small' || node.ascendancyId) return false;
  if (node.name.en.trim().toLowerCase() === 'attribute') return true;
  if (node.stats.length !== 1) return false;
  const cleaned = node.stats[0]!.replace(/\{[^}]*\}/g, '').trim();
  return /^\+(?:5|10) to (?:Strength|Dexterity|Intelligence|any Attribute)$/i.test(cleaned);
}

function getAllTreeNodesInRadius(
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
 * Returns the binary LUT shard filenames required to resolve all socketed PoE 1 Timeless Jewels
 * in `build` so the Canvas can preload them on demand.
 */
export function collectPoe1TimelessLutFilesForBuild(
  build: Build,
  tree: PassiveTreeData,
): string[] {
  const files = new Set<string>();
  const socketed = build.tree.socketedJewels ?? {};
  for (const [nodeIdStr, itemId] of Object.entries(socketed)) {
    const socketNodeId = Number(nodeIdStr);
    const jewel = build.items[itemId];
    if (!jewel || !Number.isFinite(socketNodeId) || !tree.nodes[socketNodeId]) continue;
    const parsed = parseTimelessJewel(jewel, 'poe1');
    if (!parsed) continue;
    const jewelKey = POE1_JEWEL_TYPE_TO_KEY[parsed.jewelType];
    if (!jewelKey) continue;
    try {
      const resolved = resolveTimelessJewelLutFiles({
        jewelKey,
        socketNodeId,
        tree,
        classId: build.classId,
        allocatedNodeIds: build.tree.allocatedNodeIds,
      });
      for (const f of resolved) files.add(f);
    } catch {
      // Metadata not yet loaded; caller will re-run after loadOfficialTimelessJewels('poe1').
    }
  }
  return [...files];
}

/**
 * Resolves per-node PoE 1 Timeless Jewel transformation annotations (replacements & additions)
 * for every passive node within any socketed PoE 1 Timeless Jewel's area of influence.
 */
export function buildPoe1TimelessNodeAnnotations(
  build: Build,
  tree: PassiveTreeData,
): Map<number, TimelessNodeAnnotation> {
  const map = new Map<number, TimelessNodeAnnotation>();
  if (build.game !== 'poe1') return map;

  const socketed = build.tree.socketedJewels ?? {};
  const timelessData = getTimelessJewelData('poe1');
  const lutLookup = timelessData
    ? createBinaryDatasetTimelessLutLookup(timelessData, getTimelessLutBuffer)
    : undefined;
  const allocatedSet = new Set<number>(build.tree.allocatedNodeIds);

  for (const [nodeIdStr, itemId] of Object.entries(socketed)) {
    const socketNodeId = Number(nodeIdStr);
    const jewel = build.items[itemId];
    const socketNode = tree.nodes[socketNodeId];
    if (!jewel || !socketNode) continue;

    const parsed = parseTimelessJewel(jewel, 'poe1');
    if (!parsed) continue;

    const jewelNameZh = jewel.nameZh ?? POE1_TIMELESS_JEWEL_ZH[parsed.jewelType];
    const baseMeta = {
      jewelNodeId: socketNodeId,
      jewelName: jewel.name || parsed.jewelType,
      jewelNameZh,
      jewelType: parsed.jewelType,
      conqueror: parsed.conqueror,
      seed: parsed.seed,
    };

    const isAbyssal = ABYSSAL_POE1_TYPES.has(parsed.jewelType);
    const radiusPx = getJewelRadiusPx(parsed.radiusLabel, 'poe1', tree.version);
    const nodesInScope: PassiveNode[] = isAbyssal
      ? (
          lutLookup?.affectedNodes?.(
            parsed.jewelType,
            parsed.seed,
            socketNodeId,
            tree,
            allocatedSet,
            build.classId,
            build.ascendancyId,
          ) ?? []
        )
          .map((id) => tree.nodes[id])
          .filter((n): n is PassiveNode => Boolean(n))
      : getAllTreeNodesInRadius(socketNode, tree, radiusPx);

    const ksKey = `${parsed.jewelType.toLowerCase()}:${parsed.conqueror.toLowerCase()}`;
    const conquerorKs = POE1_CONQUEROR_KEYSTONES[ksKey];

    for (const node of nodesInScope) {
      // 1. Keystones are always replaced by the Conqueror's Keystone
      if (node.kind === 'keystone' && conquerorKs) {
        map.set(node.id, {
          ...baseMeta,
          mode: 'replace',
          isKeystone: true,
          newNameEn: conquerorKs.nameEn,
          newNameZh: conquerorKs.nameZh,
          stats: [...conquerorKs.stats],
        });
        continue;
      }

      const hit = lutLookup?.lookupNode?.(parsed.jewelType, parsed.seed, node.id, socketNodeId) ?? null;

      if (parsed.jewelType === 'Glorious Vanity') {
        if (hit && hit.stats.length > 0) {
          map.set(node.id, {
            ...baseMeta,
            mode: 'replace',
            newNameEn: hit.name || 'Vaal Passive',
            stats: [...hit.stats],
          });
        } else {
          map.set(node.id, {
            ...baseMeta,
            mode: 'replace',
            newNameEn: 'Conquered by the Vaal',
            newNameZh: '瓦尔征服天赋',
            stats: ['Replaced by Vaal passive (seed roll)'],
            statsZh: ['已由光彩夺目替换为瓦尔天赋词缀'],
          });
        }
        continue;
      }

      if (parsed.jewelType === 'Elegant Hubris') {
        if (node.kind === 'small') {
          map.set(node.id, {
            ...baseMeta,
            mode: 'replace',
            newNameEn: 'Commissioned Passive',
            newNameZh: '已失效小点',
            stats: ['Grants nothing'],
            statsZh: ['无任何效果（优雅的狂妄）'],
          });
        } else if (hit && hit.stats.length > 0) {
          map.set(node.id, {
            ...baseMeta,
            mode: 'replace',
            newNameEn: hit.name || 'Eternal Notable',
            stats: [...hit.stats],
          });
        }
        continue;
      }

      if (parsed.jewelType === 'Lethal Pride') {
        const added: string[] = [];
        if (node.kind === 'small') {
          added.push(isPoe1AttributeTravelSmall(node) ? '+2 to Strength' : '+4 to Strength');
        }
        if (hit && hit.stats.length > 0) {
          added.push(...hit.stats);
        }
        if (added.length > 0) {
          map.set(node.id, {
            ...baseMeta,
            mode: hit?.mode === 'replace' ? 'replace' : 'add',
            ...(hit?.mode === 'replace' && hit.name ? { newNameEn: hit.name } : {}),
            stats: added,
          });
        }
        continue;
      }

      if (parsed.jewelType === 'Brutal Restraint') {
        const added: string[] = [];
        if (node.kind === 'small') {
          added.push(isPoe1AttributeTravelSmall(node) ? '+2 to Dexterity' : '+4 to Dexterity');
        }
        if (hit && hit.stats.length > 0) {
          added.push(...hit.stats);
        }
        if (added.length > 0) {
          map.set(node.id, {
            ...baseMeta,
            mode: hit?.mode === 'replace' ? 'replace' : 'add',
            ...(hit?.mode === 'replace' && hit.name ? { newNameEn: hit.name } : {}),
            stats: added,
          });
        }
        continue;
      }

      if (parsed.jewelType === 'Militant Faith') {
        if (node.kind === 'small') {
          if (isPoe1AttributeTravelSmall(node)) {
            map.set(node.id, {
              ...baseMeta,
              mode: 'replace',
              newNameEn: 'Devotion',
              newNameZh: '奉献',
              stats: ['+10 to Devotion', ...(hit?.stats ?? [])],
              statsZh: hit?.stats?.length ? undefined : ['+10 奉献'],
            });
          } else {
            const extra = hit?.stats ?? [];
            map.set(node.id, {
              ...baseMeta,
              mode: 'add',
              stats: ['+5 to Devotion', ...extra],
              statsZh: extra.length ? undefined : ['+5 奉献'],
            });
          }
        } else if (node.kind === 'notable') {
          if (hit && hit.stats.length > 0) {
            map.set(node.id, {
              ...baseMeta,
              mode: hit.mode,
              ...(hit.mode === 'replace' && hit.name ? { newNameEn: hit.name } : {}),
              stats: [...hit.stats],
            });
          } else {
            map.set(node.id, {
              ...baseMeta,
              mode: 'add',
              stats: ['+10 to Devotion'],
              statsZh: ['+10 奉献'],
            });
          }
        }
        continue;
      }

      if (parsed.jewelType === 'Heroic Tragedy') {
        const added: string[] = [];
        if (node.kind === 'small') {
          added.push(isPoe1AttributeTravelSmall(node) ? '1% increased Ward' : '2% increased Ward');
        }
        if (hit && hit.stats.length > 0) {
          added.push(...hit.stats);
        }
        if (added.length > 0) {
          map.set(node.id, {
            ...baseMeta,
            mode: hit?.mode === 'replace' ? 'replace' : 'add',
            ...(hit?.mode === 'replace' && hit.name ? { newNameEn: hit.name } : {}),
            stats: added,
          });
        }
        continue;
      }

      if (isAbyssal && hit && hit.stats.length > 0) {
        map.set(node.id, {
          ...baseMeta,
          mode: hit.mode,
          ...(hit.mode === 'replace' && hit.name ? { newNameEn: hit.name } : {}),
          stats: [...hit.stats],
        });
      }
    }
  }

  return map;
}

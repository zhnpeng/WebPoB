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
  'Reclaimed Malevolence': '再造恶意',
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

export interface Poe1ConquerorKeystoneInfo {
  nameEn: string;
  nameZh: string;
  stats: string[];
  statsZh: string[];
}

export const POE1_CONQUEROR_KEYSTONES: Readonly<Record<string, Poe1ConquerorKeystoneInfo>> = {
  'glorious vanity:doryani': {
    nameEn: 'Corrupted Soul',
    nameZh: '腐化之魂',
    stats: [
      '50% of Non-Chaos Damage taken bypasses Energy Shield',
      'Gain 15% of Maximum Life as Extra Maximum Energy Shield',
    ],
    statsZh: [
      '受到的 50% 非混沌伤害无视能量护盾',
      '获得等同于 15% 最大生命的额外最大能量护盾',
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
    statsZh: [
      '受到的所有伤害无视能量护盾',
      '受到的元素伤害有 50% 转为混沌伤害',
      '+5% 最大混沌抗性',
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
    statsZh: [
      '能量护盾初始值为 0',
      '无法充能或再生能量护盾',
      '每秒损失 5% 能量护盾',
      '满血时生命偷取效果不会移除',
      '满血时生命偷取改为回复能量护盾',
    ],
  },
  'lethal pride:kaom': {
    nameEn: 'Strength of Blood',
    nameZh: '血之力量',
    stats: [
      'Life Recovery from Non-Instant Leech is not applied',
      '2% additional Physical Damage Reduction for every 3% Life Recovery per second from Leech',
    ],
    statsZh: [
      '非瞬发偷取提供的生命回复不生效',
      '每有 3% 来自偷取的每秒生命回复，获得 2% 额外物理伤害减免',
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
    statsZh: [
      '受到的冰霜和闪电伤害有 50% 转为火焰伤害',
      '冰霜抗性总降 50%',
      '闪电抗性总降 50%',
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
    statsZh: [
      '魔力再生提供的魔力回复不生效',
      '每有 25 点每秒魔力再生，每秒再生 1 点盛怒',
      '不会延迟盛怒的固有衰减',
      '技能消耗 +3 盛怒',
    ],
  },
  'brutal restraint:balbala': {
    nameEn: 'The Traitor',
    nameZh: '叛徒',
    stats: ['Flasks Gain 4 Charges per empty Flask Slot every 5 seconds'],
    statsZh: ['每空置一个药剂栏，每 5 秒为药剂回复 4 点充能'],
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
    statsZh: [
      '无法装备头部护甲',
      '你的暴击率变为幸运',
      '你的暴击伤害变为幸运',
      '敌人对你造成的暴击伤害变为幸运',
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
    statsZh: [
      '你处于致盲状态',
      '致盲不再影响你的照亮范围',
      '处于致盲状态时近战暴击率总增 25%',
    ],
  },
  'militant faith:dominus': {
    nameEn: 'Inner Conviction',
    nameZh: '内在信念',
    stats: [
      '3% more Spell Damage per Power Charge',
      'Gain Power Charges instead of Frenzy Charges',
    ],
    statsZh: [
      '每个暴击球使法术伤害总增 3%',
      '获得暴击球而非狂怒球',
    ],
  },
  'militant faith:maxarius': {
    nameEn: 'Transcendence',
    nameZh: '超脱',
    stats: [
      'Armour applies to Fire, Cold and Lightning Damage taken from Hits instead of Physical Damage',
      '-15% to all maximum Elemental Resistances',
    ],
    statsZh: [
      '护甲改为应用于承受的击中火焰、冰霜和闪电伤害，而非物理伤害',
      '-15% 所有最大元素抗性',
    ],
  },
  'militant faith:avarius': {
    nameEn: 'Power of Purpose',
    nameZh: '信念之力',
    stats: ['80% of Maximum Mana is converted to twice that much Armour'],
    statsZh: ['80% 最大魔力转化为其两倍数值的护甲'],
  },
  'elegant hubris:cadiro': {
    nameEn: 'Supreme Decadence',
    nameZh: '极致奢靡',
    stats: [
      'Life Recovery from Flasks also applies to Energy Shield',
      '30% less Life Recovery from Flasks',
    ],
    statsZh: [
      '药剂的生命回复同时作用于能量护盾',
      '药剂的生命回复总降 30%',
    ],
  },
  'elegant hubris:victario': {
    nameEn: 'Supreme Grandstanding',
    nameZh: '极致炫耀',
    stats: [
      'Nearby Allies and Enemies Share Charges with you',
      'Enemies Hitting you have 10% chance to gain an Endurance, Frenzy or Power Charge',
    ],
    statsZh: [
      '周围的友军和敌人与你共享充能球',
      '击中你的敌人有 10% 几率获得耐力球、狂怒球或暴击球',
    ],
  },
  'elegant hubris:caspiro': {
    nameEn: 'Supreme Ostentation',
    nameZh: '极致浮夸',
    stats: ['Ignore Attribute Requirements', 'Gain no inherent bonuses from Attributes'],
    statsZh: ['无视属性需求', '不再获得属性提供的固有加成'],
  },
  'heroic tragedy:vorana': {
    nameEn: 'Black Scythe Training',
    nameZh: '黑镰的训练',
    stats: [
      'Removes all Energy Shield',
      'Chance to Evade Hits is based off of 200% of your Ward instead of your Evasion Rating',
      'Physical Damage Reduction from Hits is based off of 200% of your Ward instead of your Armour',
    ],
    statsZh: [
      '移除所有能量护盾',
      '闪避击中几率改为基于 200% 结界而非闪避值',
      '击中物理伤害减免改为基于 200% 结界而非护甲',
    ],
  },
  'heroic tragedy:medved': {
    nameEn: 'Unbreaking',
    nameZh: '不破之志',
    stats: ['40% less Ward', 'Ward has a 60% chance to not Break'],
    statsZh: ['结界总降 40%', '结界有 60% 几率不会破碎'],
  },
  'heroic tragedy:olroth': {
    nameEn: 'Knightly Vow',
    nameZh: '骑士誓言',
    stats: ['Knightly Vow'],
    statsZh: ['骑士誓言'],
  },
  'heroic tragedy:uhtred': {
    nameEn: 'Celestial Mathematics',
    nameZh: '星界算术',
    stats: [
      'While you have Unbroken Ward, your next non-channelling Attack you Use yourself breaks your Ward to gain Added Cold Damage equal to 15% of Ward',
    ],
    statsZh: [
      '拥有未破碎的结界时，你亲自使用的下一次非引导攻击会击碎结界，获得等同于 15% 结界的附加冰霜伤害',
    ],
  },
  'festering vengeance:tecrod': {
    nameEn: 'Overwhelming Hate',
    nameZh: '压倒性仇恨',
    stats: [
      '20% less maximum Life',
      'Increases and reductions to Maximum Life also apply to Maximum Rage at 20% Value',
    ],
    statsZh: [
      '最大生命总降 20%',
      '最大生命的提高与降低同样以 20% 效用作用于盛怒上限',
    ],
  },
  'extinguishing grasp:ulaman': {
    nameEn: 'Weighted Exchange',
    nameZh: '权重交换',
    stats: [
      'Take 15% more damage from Non-Critical Strikes',
      'Take 30% less damage from Critical Strikes',
    ],
    statsZh: [
      '承受非暴击伤害总增 15%',
      '承受暴击伤害总降 30%',
    ],
  },
  'baleful dominion:kurgal': {
    nameEn: 'Reconstructed Essence',
    nameZh: '重构精华',
    stats: ['Life Recoup also recovers Mana', '50% less recovery from Recoup'],
    statsZh: ['生命补偿同样回复魔力', '补偿提供的回复总降 50%'],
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
    statsZh: [
      '拥有魔卫时，召唤生物承受伤害总降 10%',
      '拥有魔侍时，召唤生物造成伤害总增 10%',
      '拥有灵体时，召唤生物获得等同于 10% 非混沌伤害的额外混沌伤害',
      '魔卫、魔侍与灵体的召唤数量上限均为 1',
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
          statsZh: [...conquerorKs.statsZh],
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

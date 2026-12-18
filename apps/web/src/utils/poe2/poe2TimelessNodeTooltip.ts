import { getWeaponSetNodeIds } from '@webpob/core';
import type { Build, Item, PassiveNode, PassiveTreeData } from '@webpob/core';
import {
  filterActiveHistoricJewels,
  getJewelRadiusPx,
  parseTimelessJewel,
  prunePoe2OrphanAllocations,
  resolveActiveSocketedJewels,
} from '@webpob/calc';
import { getTimelessJewelData } from '@webpob/data';
import { localizeStatLine, normalizeStatLineToEn } from '@webpob/i18n';
import type { TimelessNodeAnnotation } from '../timelessNodeTooltipTypes';

const POE2_TIMELESS_JEWEL_ZH: Readonly<Record<string, string>> = {
  'Heroic Tragedy': '英雄的悲歌',
  'Undying Hate': '不朽之恨',
};

export interface Poe2ConquerorKeystoneInfo {
  nameEn: string;
  nameZh: string;
  stats: string[];
  statsZh: string[];
}

export const POE2_CONQUEROR_KEYSTONES: Readonly<Record<string, Poe2ConquerorKeystoneInfo>> = {
  'heroic tragedy:vorana': {
    nameEn: 'Black Scythe Training',
    nameZh: '黑镰的训练',
    stats: [
      'Strength provides no inherent bonus to Maximum Life',
      '1% increased maximum Energy Shield per 2 Strength',
    ],
    statsZh: [
      '力量不再提供最大生命的固有加成',
      '每 2 点力量使最大能量护盾提高 1%',
    ],
  },
  'heroic tragedy:medved': {
    nameEn: 'Circular Teachings',
    nameZh: '循证的训诫',
    stats: [
      'Gain no inherent bonus from Dexterity',
      '1% increased Armour per 2 Dexterity',
    ],
    statsZh: [
      '敏捷不再提供固有加成',
      '每 2 点敏捷使护甲提高 1%',
    ],
  },
  'heroic tragedy:olroth': {
    nameEn: 'Knightly Tenets',
    nameZh: '骑士信条',
    stats: [
      'Gain no inherent bonus from Intelligence',
      '1% increased Evasion Rating per 2 Intelligence',
    ],
    statsZh: [
      '智慧不再提供固有加成',
      '每 2 点智慧使闪避值提高 1%',
    ],
  },
  'undying hate:amanamu': {
    nameEn: 'Sacrifice of Flesh',
    nameZh: '血肉牺牲',
    stats: [
      'When taking damage from Hits, 20% of Life Loss is prevented, then 150% of Life Loss prevented this way is Lost over 4 seconds',
    ],
    statsZh: [
      '承受击中伤害时，阻止 20% 生命损失，随后在 4 秒内逐渐失去等同于被阻止生命损失 150% 的生命',
    ],
  },
  'undying hate:kulemak': {
    nameEn: 'Sacrifice of Loyalty',
    nameZh: '忠诚牺牲',
    stats: [
      'You deal 1% more Damage per 2 total Power of your Undead Minions',
      'Undead Minions have 25% less maximum Life',
    ],
    statsZh: [
      '你的亡灵召唤生物每有 2 点总强度，你造成的伤害总增 1%',
      '亡灵召唤生物的最大生命总降 25%',
    ],
  },
  'undying hate:kurgal': {
    nameEn: 'Sacrifice of Mind',
    nameZh: '心智牺牲',
    stats: [
      'Mana Recovery from Regeneration Overflows maximum Mana',
      '50% less Mana Regeneration Rate',
    ],
    statsZh: [
      '魔力再生提供的魔力回复可溢出最大魔力',
      '魔力再生速度总降 50%',
    ],
  },
  'undying hate:tecrod': {
    nameEn: 'Sacrifice of Blood',
    nameZh: '鲜血牺牲',
    stats: [
      'Regenerate 1 Life per second per 16 Life spent in the past 4 seconds',
      '20% more Life Cost of Skills',
    ],
    statsZh: [
      '过去 4 秒内每消耗 16 点生命，每秒再生 1 点生命',
      '技能的生命消耗总增 20%',
    ],
  },
  'undying hate:ulaman': {
    nameEn: 'Sacrifice of Sight',
    nameZh: '视觉牺牲',
    stats: [
      'Projectiles do one of the following at random: Fork an additional time, Chain an additional time, Chain from Terrain an additional time, Cannot collide with targets',
    ],
    statsZh: [
      '投射物随机触发以下效果之一：额外分裂 1 次、额外连锁 1 次、从地形额外连锁 1 次、无法与目标碰撞',
    ],
  },
};

const POE2_KEYSTONE_ID_ZH: Readonly<Record<string, string>> = {
  kalguur_keystone_1: '黑镰的训练',
  kalguur_keystone_2: '循证的训诫',
  kalguur_keystone_3: '骑士信条',
  abyss_keystone_1: '血肉牺牲',
  abyss_keystone_2: '忠诚牺牲',
  abyss_keystone_3: '心智牺牲',
  abyss_keystone_4: '鲜血牺牲',
  abyss_keystone_5: '视觉牺牲',
};

function isPoe2AttributeTravelSmall(node: PassiveNode): boolean {
  if (node.kind !== 'small' || node.ascendancyId) return false;
  if (node.name.en.trim().toLowerCase() === 'attribute') return true;
  if (node.stats.length !== 1) return false;
  const cleaned = node.stats[0]!.replace(/\{[^}]*\}/g, '').trim();
  return /^\+(?:5|8|10|12) to (?:Strength|Dexterity|Intelligence|any Attribute)$/i.test(cleaned);
}

function getAllPoe2NodesInRadius(
  socketNode: PassiveNode,
  tree: PassiveTreeData,
  radiusPx: number,
): PassiveNode[] {
  const rSq = radiusPx * radiusPx;
  const out: PassiveNode[] = [];
  for (const node of Object.values(tree.nodes)) {
    if (node.isClassOptionShadow || node.id === socketNode.id) continue;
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

const HAS_CJK_RE = /[\u3400-\u9fff]/;

function buildPoe2TreeNameZhIndex(tree: PassiveTreeData): Map<string, string> {
  const index = new Map<string, string>();
  for (const node of Object.values(tree.nodes)) {
    const en = node.name?.en?.trim().toLowerCase();
    const zh = node.name?.zh?.trim();
    if (en && zh && HAS_CJK_RE.test(zh) && !index.has(en)) {
      index.set(en, zh);
    }
  }
  return index;
}

function resolvePoe2OverrideNameZh(
  overrideName: string | undefined,
  fallbackNode: PassiveNode,
  treeNameIndex: Map<string, string>,
): string {
  const trimmed = overrideName?.trim();
  if (!trimmed) return fallbackNode.name.zh || fallbackNode.name.en;
  if (HAS_CJK_RE.test(trimmed)) return trimmed;
  const fromTree = treeNameIndex.get(trimmed.toLowerCase());
  if (fromTree) return fromTree;
  const localized = localizeStatLine(trimmed, 'zh-CN', 'poe2');
  if (HAS_CJK_RE.test(localized)) return localized;
  return `永恒替换天赋（${trimmed}）`;
}

function resolvePoe2ActiveTreeNodes(build: Build, tree: PassiveTreeData): Set<number> {
  const activeTreeNodes = new Set<number>(build.tree.allocatedNodeIds);
  const activeSetIds = getWeaponSetNodeIds(build.tree, build.activeWeaponSet);
  for (const id of activeSetIds ?? []) {
    activeTreeNodes.add(id);
  }
  if (Object.keys(tree.nodes).length > 50) {
    prunePoe2OrphanAllocations(build, tree, activeTreeNodes);
  }
  return activeTreeNodes;
}

function sanitizeOverrideStatLines(lines: readonly string[]): string[] {
  return lines
    .map((line) => line.replace(/\[(?:[^|\]\r\n]+\|)?([^\]\r\n]+)\]/g, '$1').trim())
    .filter((line) => line.length > 0 && !/\{\d+\}/.test(line));
}

function extractDesecratedConqueredGrants(jewel: Item): {
  attrGrants: string[];
  smallGrants: string[];
  notableGrants: string[];
  allGrants: string[];
} {
  const attrGrants: string[] = [];
  const smallGrants: string[] = [];
  const notableGrants: string[] = [];
  const allGrants: string[] = [];

  const sourceLines =
    jewel.implicits.length + jewel.explicits.length > 0
      ? [...jewel.implicits, ...jewel.explicits]
      : (jewel.rawText ?? '').split(/\r?\n/);
  const seen = new Set<string>();

  for (const raw of sourceLines) {
    const stripped = raw.replace(/\{[^}]+\}/g, '').trim();
    if (!stripped) continue;
    const normalized = normalizeStatLineToEn(stripped);
    for (const line of normalized.split(/\r?\n/)) {
      const clean = line.trim();
      if (!clean || seen.has(clean.toLowerCase())) continue;
      let m = clean.match(/^Conquered\s+Attribute\s+Passive Skills(?:\s+in Radius)?\s+also grant[: ]+(.+)$/i);
      if (m) {
        seen.add(clean.toLowerCase());
        attrGrants.push(m[1]!.trim());
        continue;
      }
      m = clean.match(/^Conquered\s+Small\s+Passive Skills(?:\s+in Radius)?\s+also grant[: ]+(.+)$/i);
      if (m) {
        seen.add(clean.toLowerCase());
        smallGrants.push(m[1]!.trim());
        continue;
      }
      m = clean.match(/^Conquered\s+Notable\s+Passive Skills(?:\s+in Radius)?\s+also grant[: ]+(.+)$/i);
      if (m) {
        seen.add(clean.toLowerCase());
        notableGrants.push(m[1]!.trim());
        continue;
      }
      m = clean.match(/^Conquered\s+Passive Skills(?:\s+in Radius)?\s+also grant[: ]+(.+)$/i);
      if (m) {
        seen.add(clean.toLowerCase());
        allGrants.push(m[1]!.trim());
      }
    }
  }

  return { attrGrants, smallGrants, notableGrants, allGrants };
}

/**
 * Resolves per-node PoE 2 Timeless Jewel (`Heroic Tragedy` / `Undying Hate`) annotations
 * within the single ACTIVE Historic socketed jewel's radius (`Limited to: 1 Historic`):
 * - Replaced Conqueror Keystones (conquest takes precedence over `nodeOverrides`, matching runtime)
 * - Deterministic `Undying Hate` small-node Tribute transformations (+5 replace / +3 attribute add)
 * - Desecrated `Conquered (Attribute|Small|Notable) Passive Skills also grant ...` additions
 * - Configured materialized `nodeOverrides` on unconquered passives inside radius
 */
export function buildPoe2TimelessNodeAnnotations(
  build: Build,
  tree: PassiveTreeData,
): Map<number, TimelessNodeAnnotation> {
  const map = new Map<number, TimelessNodeAnnotation>();
  if (build.game !== 'poe2') return map;

  const activeTreeNodes = resolvePoe2ActiveTreeNodes(build, tree);
  const activeJewels = filterActiveHistoricJewels(
    resolveActiveSocketedJewels(build, tree, activeTreeNodes),
    'poe2',
  );
  if (activeJewels.length === 0) return map;

  const timelessData = getTimelessJewelData('poe2');
  const overrides = build.tree.nodeOverrides ?? {};
  const treeNameIndex = buildPoe2TreeNameZhIndex(tree);

  for (const { nodeId: socketNodeId, jewel } of activeJewels) {
    const socketNode = tree.nodes[socketNodeId];
    if (!socketNode) continue;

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
    const desecrated =
      parsed.jewelType === 'Undying Hate'
        ? extractDesecratedConqueredGrants(jewel)
        : { attrGrants: [], smallGrants: [], notableGrants: [], allGrants: [] };
    const localizeGrantZh = (stat: string) =>
      /^\+(\d+)\s+to\s+Tribute$/i.test(stat)
        ? stat.replace(/^\+(\d+)\s+to\s+Tribute$/i, '+$1 贡品')
        : localizeStatLine(stat, 'zh-CN', 'poe2');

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
          statsZh: builtInKs ? [...builtInKs.statsZh] : dataKs.stats.map((s) => localizeStatLine(s, 'zh-CN', 'poe2')),
        }
      : builtInKs;

    for (const node of nodesInRadius) {
      // 1. Conqueror Keystone replacement (takes priority over nodeOverrides, matching runtime suppression)
      if (node.kind === 'keystone' && resolvedKs) {
        map.set(node.id, {
          ...baseMeta,
          mode: 'replace',
          isKeystone: true,
          newNameEn: resolvedKs.nameEn,
          newNameZh: resolvedKs.nameZh,
          stats: [...resolvedKs.stats],
          ...(resolvedKs.statsZh.length > 0 ? { statsZh: [...resolvedKs.statsZh] } : {}),
        });
        continue;
      }

      // 2. Undying Hate deterministic small-node Tribute transformations (+ desecrated grants)
      if (parsed.jewelType === 'Undying Hate' && node.kind === 'small') {
        if (isPoe2AttributeTravelSmall(node)) {
          const override = overrides[node.id];
          const cleanOverrideStats = override ? sanitizeOverrideStatLines(override.stats) : [];
          const bonusEn = ['+3 to Tribute', ...desecrated.attrGrants, ...desecrated.smallGrants, ...desecrated.allGrants];
          const bonusZh = bonusEn.map(localizeGrantZh);
          if (cleanOverrideStats.length > 0) {
            const overrideNameEn = override?.name || node.name.en;
            map.set(node.id, {
              ...baseMeta,
              mode: 'replace',
              isKeystone: false,
              newNameEn: overrideNameEn,
              newNameZh: resolvePoe2OverrideNameZh(override?.name, node, treeNameIndex),
              stats: [...cleanOverrideStats, ...bonusEn],
              statsZh: [...cleanOverrideStats.map((s) => localizeStatLine(s, 'zh-CN', 'poe2')), ...bonusZh],
            });
          } else {
            map.set(node.id, {
              ...baseMeta,
              mode: 'add',
              stats: bonusEn,
              statsZh: bonusZh,
            });
          }
        } else {
          // Non-attribute small passives are conquered & replaced (suppressing original node & any pre-conquest override)
          const statsEn = ['+5 to Tribute', ...desecrated.smallGrants, ...desecrated.allGrants];
          map.set(node.id, {
            ...baseMeta,
            mode: 'replace',
            newNameEn: 'Tribute',
            newNameZh: '贡品',
            stats: statsEn,
            statsZh: statsEn.map(localizeGrantZh),
          });
        }
        continue;
      }

      // 3. Unconquered nodes (Heroic Tragedy small/notable or Undying Hate notable): materialized nodeOverrides + desecrated grants
      const extraNotableGrants =
        parsed.jewelType === 'Undying Hate' && node.kind === 'notable'
          ? [...desecrated.notableGrants, ...desecrated.allGrants]
          : parsed.jewelType === 'Undying Hate'
            ? [...desecrated.allGrants]
            : [];
      const override = overrides[node.id];
      const cleanOverrideStats = override ? sanitizeOverrideStatLines(override.stats) : [];
      if (cleanOverrideStats.length > 0) {
        const overrideNameEn = override?.name || node.name.en;
        const mergedStats = [...cleanOverrideStats, ...extraNotableGrants];
        map.set(node.id, {
          ...baseMeta,
          mode: 'replace',
          isKeystone: node.kind === 'keystone',
          newNameEn: overrideNameEn,
          newNameZh: resolvePoe2OverrideNameZh(override?.name, node, treeNameIndex),
          stats: mergedStats,
          statsZh: mergedStats.map(localizeGrantZh),
        });
        continue;
      }

      if (extraNotableGrants.length > 0) {
        map.set(node.id, {
          ...baseMeta,
          mode: 'add',
          stats: extraNotableGrants,
          statsZh: extraNotableGrants.map(localizeGrantZh),
        });
      }
    }

    // Limited to: 1 Historic — stop after the first active Historic Timeless jewel
    break;
  }

  return map;
}

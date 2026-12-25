import type { Build, Item, PassiveNode, PassiveTreeData } from '@webpob/core';
import { localizeText, normalizeStatLineToEn } from '@webpob/i18n';
import type { TimelessNodeAnnotation } from '../timelessNodeTooltipTypes';
import {
  cleanPoe2OverrideStats, cleanPoe2TimelessText, localizePoe2TimelessStat, lookupPoe2TimelessPassiveByName,
  poe2KeystoneTable, poe2TimelessJewelLabel, resolveActivePoe2TimelessContext,
} from './poe2ConqueredNotables';

export const POE2_CONQUEROR_KEYSTONES = poe2KeystoneTable();
export type Poe2ConquerorKeystoneInfo = typeof POE2_CONQUEROR_KEYSTONES[string];

function isPoe2AttributeTravelSmall(node: PassiveNode): boolean {
  if (node.kind !== 'small' || node.ascendancyId) return false;
  if (/^(attribute|all attributes)$/i.test(node.name.en.trim())) return true;
  if (node.stats.length !== 1) return false;
  const cleaned = cleanPoe2TimelessText(node.stats[0]!.replace(/\{[^}]*\}/g, ''));
  return /^\+(?:5|8|10|12) to (?:Strength|Dexterity|Intelligence|any Attribute)$/i.test(cleaned)
    || /^\+\d+\s+to\s+all\s+Attributes$/i.test(cleaned);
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
      const clean = cleanPoe2TimelessText(line);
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

function localizedStats(stats: string[]) {
  return {
    stats,
    statsZh: stats.map(line => localizePoe2TimelessStat(line, 'zh-CN')),
    statsZhTw: stats.map(line => localizePoe2TimelessStat(line, 'zh-TW')),
  };
}

export function buildPoe2TimelessNodeAnnotations(
  build: Build,
  tree: PassiveTreeData,
  context = resolveActivePoe2TimelessContext(build, tree),
): Map<number, TimelessNodeAnnotation> {
  const map = new Map<number, TimelessNodeAnnotation>();
  if (!context) return map;
  const { jewel, socketNodeId, parsed, nodesInRadius, keystone } = context;
  const { jewelType, conqueror, seed } = parsed;
  const base = {
    jewelNodeId: socketNodeId, jewelName: jewelType, jewelType, conqueror, seed,
    jewelNameZh: poe2TimelessJewelLabel(jewelType, 'zh-CN'),
    jewelNameZhTw: poe2TimelessJewelLabel(jewelType, 'zh-TW'),
  };
  const grants = jewelType === 'Undying Hate' ? extractDesecratedConqueredGrants(jewel) : null;
  const notableGrants = grants ? [...grants.notableGrants, ...grants.allGrants] : [];
  const smallGrants = grants ? [...grants.smallGrants, ...grants.allGrants] : [];
  let treeNames: Map<string, PassiveNode> | undefined;
  for (const node of nodesInRadius) {
    // Deterministic conquest takes precedence over stale imported overrides.
    if (node.kind === 'keystone' && keystone) {
      map.set(node.id, {
        ...base, mode: 'replace', isKeystone: true,
        newNameEn: keystone.nameEn, newNameZh: keystone.nameZh, newNameZhTw: keystone.nameZhTw,
        stats: keystone.stats, statsZh: keystone.statsZh, statsZhTw: keystone.statsZhTw,
      });
      continue;
    }
    let bonus = node.kind === 'notable' ? notableGrants : [];
    if (grants && node.kind === 'small') {
      if (!isPoe2AttributeTravelSmall(node)) {
        map.set(node.id, {
          ...base, mode: 'replace', newNameEn: 'Tribute', newNameZh: '贡品', newNameZhTw: '貢禮',
          ...localizedStats(['+5 to Tribute', ...smallGrants]),
        });
        continue;
      }
      bonus = ['+3 to Tribute', ...grants.attrGrants, ...smallGrants];
    }
    const override = build.tree.nodeOverrides?.[node.id];
    const stats = cleanPoe2OverrideStats(override?.stats);
    if (stats.length) {
      const name = override?.name?.trim() || node.name.en;
      const known = lookupPoe2TimelessPassiveByName(name);
      if (!known) treeNames ??= new Map(Object.values(tree.nodes).map(n => [n.name.en.toLowerCase(), n]));
      const fromTree = treeNames?.get(name.toLowerCase());
      const fallback = (locale: 'zh-CN' | 'zh-TW') => {
        if (fromTree) return localizeText(fromTree.name, locale);
        if (/[\u3400-\u9fff]/.test(name)) return name;
        return locale === 'zh-TW' ? '自訂轉化天賦' : '自定义转化天赋';
      };
      map.set(node.id, {
        ...base, mode: 'replace', isKeystone: false, newNameEn: known?.en ?? name,
        newNameZh: known?.zhCn ?? fallback('zh-CN'), newNameZhTw: known?.zhTw ?? fallback('zh-TW'),
        ...localizedStats([...stats, ...bonus]),
      });
    } else if (node.kind === 'notable') {
      map.set(node.id, { ...base, mode: 'conquered_pending', ...localizedStats(bonus) });
    } else if (bonus.length) {
      map.set(node.id, { ...base, mode: 'add', ...localizedStats(bonus) });
    }
  }
  return map;
}

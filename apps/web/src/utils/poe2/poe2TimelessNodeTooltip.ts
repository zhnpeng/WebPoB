import { stripItemModTags, type Build, type Item, type PassiveNode, type PassiveTreeData } from '@webpob/core';
import { extractActiveItemRawLines } from '@webpob/calc';
import { interpolateModRanges } from '@webpob/codec';
import { localizeText, normalizeStatLineToEn } from '@webpob/i18n';
import type { TimelessNodeAnnotation } from '../timelessNodeTooltipTypes';
import {
  cleanPoe2OverrideStats, cleanPoe2TimelessText, isPoe2NodeOverrideActiveForContext,
  formatPoe2TimelessPassiveStats, localizePoe2TimelessStat, lookupPoe2TimelessPassiveByName,
  matchPoe2TimelessDesecratedPassiveGrant,
  poe2KeystoneTable, poe2TimelessJewelLabel, resolveActivePoe2TimelessContexts,
  resolvePoe2TimelessPassive, type Poe2TimelessContext,
} from './poe2ConqueredNotables';

export const POE2_CONQUEROR_KEYSTONES = poe2KeystoneTable();
export type Poe2ConquerorKeystoneInfo = typeof POE2_CONQUEROR_KEYSTONES[string];

function isPoe2AttributeTravelSmall(node: PassiveNode): boolean {
  if (node.kind !== 'small' || node.ascendancyId) return false;
  return /^(?:Attribute|Strength|Dexterity|Intelligence)$/i.test(node.name.en.trim());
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

  for (const raw of extractActiveItemRawLines(jewel)) {
    const stripped = stripItemModTags(interpolateModRanges(raw));
    const matched = matchPoe2TimelessDesecratedPassiveGrant(stripped);
    if (matched) {
      const grants = matched.grant.scope === 'attribute' ? attrGrants : smallGrants;
      grants.push(matched.grant.grantEn.replace('{0}', String(matched.value)));
      continue;
    }
    const normalized = normalizeStatLineToEn(stripped, 'poe2');
    for (const line of normalized.split(/\r?\n/)) {
      const clean = cleanPoe2TimelessText(line);
      if (!clean) continue;
      let m = clean.match(/^Conquered\s+Attribute\s+Passive Skills(?:\s+in Radius)?\s+also grant[: ]+(.+)$/i);
      if (m) {
        attrGrants.push(m[1]!.trim());
        continue;
      }
      m = clean.match(/^Conquered\s+Small\s+Passive Skills(?:\s+in Radius)?\s+also grant[: ]+(.+)$/i);
      if (m) {
        smallGrants.push(m[1]!.trim());
        continue;
      }
      m = clean.match(/^Conquered\s+Notable\s+Passive Skills(?:\s+in Radius)?\s+also grant[: ]+(.+)$/i);
      if (m) {
        notableGrants.push(m[1]!.trim());
        continue;
      }
      m = clean.match(/^Conquered\s+Passive Skills(?:\s+in Radius)?\s+also grant[: ]+(.+)$/i);
      if (m) {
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

function replacementStats(passive: Parameters<typeof formatPoe2TimelessPassiveStats>[0], bonus: string[]) {
  const grants = localizedStats(bonus);
  return {
    stats: [...formatPoe2TimelessPassiveStats(passive, 'en'), ...grants.stats],
    statsZh: [...formatPoe2TimelessPassiveStats(passive, 'zh-CN'), ...grants.statsZh],
    statsZhTw: [...formatPoe2TimelessPassiveStats(passive, 'zh-TW'), ...grants.statsZhTw],
  };
}

export function buildPoe2TimelessNodeAnnotations(
  build: Build,
  tree: PassiveTreeData,
  contextsOrContext: readonly Poe2TimelessContext[] | Poe2TimelessContext | null = resolveActivePoe2TimelessContexts(build, tree),
): Map<number, TimelessNodeAnnotation> {
  const map = new Map<number, TimelessNodeAnnotation>();
  if (!contextsOrContext) return map;
  const contexts = 'socketNodeId' in contextsOrContext ? [contextsOrContext] : contextsOrContext;
  const ownedNodeIds = new Set<number>();
  let treeNames: Map<string, PassiveNode> | undefined;
  for (const context of [...contexts].sort((a, b) => a.socketNodeId - b.socketNodeId)) {
    const { jewel, socketNodeId, parsed, nodesInRadius, keystone, solved } = context;
    const { jewelType, conqueror, seed } = parsed;
    const base = {
      jewelNodeId: socketNodeId, jewelName: jewelType, jewelType, conqueror, seed,
      jewelNameZh: poe2TimelessJewelLabel(jewelType, 'zh-CN'),
      jewelNameZhTw: poe2TimelessJewelLabel(jewelType, 'zh-TW'),
    };
    const grants = jewelType === 'Undying Hate' ? extractDesecratedConqueredGrants(jewel) : null;
    const notableGrants = grants ? [...grants.notableGrants, ...grants.allGrants] : [];
    for (const node of nodesInRadius) {
      if (ownedNodeIds.has(node.id)) continue;
      ownedNodeIds.add(node.id);
      // Deterministic conquest takes precedence over stale imported overrides.
      if (node.kind === 'keystone' && keystone) {
        map.set(node.id, {
          ...base, mode: 'replace', isKeystone: true,
          newNameEn: keystone.nameEn, newNameZh: keystone.nameZh, newNameZhTw: keystone.nameZhTw,
          ...(keystone.icon ? { iconKey: keystone.icon } : {}),
          stats: keystone.stats, statsZh: keystone.statsZh, statsZhTw: keystone.statsZhTw,
        });
        continue;
      }
      let bonus = node.kind === 'notable' ? notableGrants : [];
      if (grants && node.kind === 'small') {
        if (!isPoe2AttributeTravelSmall(node)) {
          map.set(node.id, {
            ...base, mode: 'replace', newNameEn: 'Tribute', newNameZh: '贡品', newNameZhTw: '貢禮',
            iconKey: 'AbyssJewelNode',
            ...localizedStats(['+5 to Tribute', ...grants.smallGrants, ...grants.allGrants]),
          });
          continue;
        }
        bonus = ['+3 to Tribute', ...grants.attrGrants, ...grants.allGrants];
      }
      const override = build.tree.nodeOverrides?.[node.id];
      const solvedNotable = solved?.notables.get(node.id);
      if (override && isPoe2NodeOverrideActiveForContext(node.id, override, context)) {
        const stats = cleanPoe2OverrideStats(override.stats);
        const name = override.name?.trim() || node.name.en;
        const known = resolvePoe2TimelessPassive({ name: override.name, stats });
        if (!known) treeNames ??= new Map(Object.values(tree.nodes).map(n => [n.name.en.toLowerCase(), n]));
        const fromTree = treeNames?.get(name.toLowerCase());
        const fallback = (locale: 'zh-CN' | 'zh-TW') => {
          if (fromTree) return localizeText(fromTree.name, locale);
          if (/[\u3400-\u9fff]/.test(name)) return name;
          return locale === 'zh-TW' ? '自訂轉化天賦' : '自定义转化天赋';
        };
        map.set(node.id, {
          ...base, mode: 'replace', isKeystone: false, newNameEn: known?.en ?? name,
          ...(node.kind === 'notable' ? { resolutionSource: 'manual_override' } : {}),
          ...(known?.icon ? { iconKey: known.icon } : {}),
          newNameZh: known?.zhCn ?? fallback('zh-CN'), newNameZhTw: known?.zhTw ?? fallback('zh-TW'),
          ...replacementStats(known && JSON.stringify(cleanPoe2OverrideStats(known.stats)) === JSON.stringify(stats) ? known : { stats }, bonus),
        });
      } else if (solvedNotable) {
        const known = lookupPoe2TimelessPassiveByName(solvedNotable.nameEn);
        const resolvedIcon = solvedNotable.icon ?? known?.icon;
        map.set(node.id, {
          ...base, mode: 'replace', isKeystone: false,
          resolutionSource: solvedNotable.source === 'desecrated_override' ? 'desecrated_override' : 'solved',
          ...(resolvedIcon ? { iconKey: resolvedIcon } : {}),
          newNameEn: solvedNotable.nameEn,
          newNameZh: solvedNotable.nameZh ?? known?.zhCn,
          newNameZhTw: solvedNotable.nameZhTw ?? known?.zhTw,
          ...replacementStats(solvedNotable, notableGrants),
        });
      } else if (node.kind === 'notable') {
        map.set(node.id, { ...base, mode: 'conquered_pending', ...localizedStats(bonus) });
      } else if (bonus.length) {
        map.set(node.id, { ...base, mode: 'add', ...localizedStats(bonus) });
      }
    }
  }
  return map;
}

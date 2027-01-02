import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { getPoe2WeaponSetTokens } from '../utils/poe2/weaponSetPalette';
import {
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Crosshair,
  Gem,
  GitCompare,
  Trash2,
  Flame,
  ListTree,
  Loader2,
  Maximize2,
  Minimize2,
  Plus,
  RotateCcw,
  Scan,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  getWeaponSetNodeIds,
  hasThirdWeaponSetState,
  type Build,
  getCleanItemModLines,
  stripItemModTags,
  type Item,
  type NodePowerDelta,
  type PassiveNode,
  type GameId,
  type Locale,
} from '@webpob/core';
import { formatItemToPobText } from '@webpob/codec';
import { allocateJewelSocketInBuild, computeJewelSocketPointCost } from '../utils/itemBuildTransition';
import { describeJewelEvictionConflict } from '../utils/jewelSocketDiscovery';
import {
  allowsUniqueJewels, canOpenPoe1EndgameForSocket, canOpenPoe1TimelessForSocket, compareTreeJewelRows, jewelTitle, matchesTreeJewelRow,
  parseTreeJewelEdit, socketItem, TREE_JEWEL_PRESETS, treeJewelEditor, treeJewelHint,
  treeJewelRow, treeStashJewels,
} from '../utils/passiveTreeJewelRouting';
import { resolveJewelRadiusSpec } from '../utils/jewelRadius';
import { formatTreeSpecPoints, formatTreeSpecTitle } from '../utils/buildDisplayLabels';
import { buildSameNameNodeIndex, getSameNameSiblingIds, resolveClickTreePaintMode } from '../utils/poe2/poe2TreeInteractions';
import { computePoe2PassivePoints } from '../utils/poe2/poe2PassivePoints';
import { isWarbandPreviewNode, selectWarbandChoice } from '../utils/poe2/warbandChoices';
import { Poe2QuestFlagWarning } from './poe2/Poe2QuestFlagWarning';
import { Poe2PassivePointsBar } from './poe2/Poe2PassivePointsBar';
import {
  AscendancyChoicePopover,
  MobileAscendancyChoiceList,
  computeAnchoredPopoverPosition,
  getPoe2AscendancyChoiceParents,
} from './poe2/WarbandChoiceSelector';
import { buildJumpAuthorizedNodeSet, canAllocateDisconnectedNode, resolveEntwinedRealitiesRings } from '../utils/passiveJumpAlloc';
import {
  type PassiveSearchEntry,
  buildPassiveSearchIndex,
  compilePassiveSearchQuery,
  filterPassiveSearchIndex,
  matchesCompiledPassiveSearch,
} from '../utils/passiveTreeSearch';
import {
  findShortestPathToNode,
  getAllClusterNotables,
  type ClusterNotableDef,
  getAscendancyStartNodeId,
  getBloodlineById,
  getClassesForGame,
  getDataManifest,
  getTreeForGame,
  getUniquesForGame,
  instantiateUniqueItem,
  getTimelessJewelData,
  loadOfficialTimelessJewels,
  loadOfficialUniques,
  loadTimelessLutBuffer,
  isBloodlineAscendancyId,
  isUnallocatablePlaceholderNode,
  isWeaponSetDisallowedNode,
  normalizeAscendancyTreeKey,
  resolveCanonicalPassiveNodeId,
  resolvePassiveNodeForClass,
  resolvePassiveUnlockSet,
  getSelectedPassiveVariantEffect,
} from '@webpob/data';
import { computePoe2BuildTribute, getJewelRadiusPx, parseTimelessJewel, resolveActiveSocketedJewels, resolveActiveAlternateClassStarts, resolveActiveAlternateClassStartIds, POE2_SPLIT_PERSONALITY_VARIANTS, createPoe2SplitPersonalityItem, isPoe2SplitPersonalityJewel, type Poe2TimelessFinderJewelId } from '@webpob/calc';
import { isChineseLocale, localizeStatLine, localizeText, t, toTraditionalZh, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../store/useWebPobStore';
import { getDesktopTreeTopDrawerClass, getTreeCameraControlsRightClass, resolveActiveTreeRightDrawer } from '../utils/passiveTreeLayout';
import { computeHeatmapInWorker, computeNodePowerInWorker } from '../workers/calcWorkerClient';
import type { NodePowerHeatItem } from '../workers/calc.worker';
import {
  getCachedArtImage,
  getCachedCircularMedallionCanvas,
  loadAscendancyArtManifest,
  resolvePoe1SpriteRect,
  resolvePoe2AscBgMeta,
  resolvePoe2PortraitFile,
  type AscendancyArtManifest,
} from '../utils/ascendancyArt';
import { loadAnointRecipes, type AnointRecipes } from '../utils/anointPlanner';
import { HOVER_NODE_POWER_DEBOUNCE_MS, resolveCanvasHoverMoveAction } from '../utils/canvasHoverPolicy';
import { AnointRecipeChips } from './AnointRecipeChips';
import {
  getLoadedTreeNodeSprites,
  loadTreeNodeSprites,
  resolveNodeSpriteDrawPlan,
  shouldRenderNodeSpritesAtZoom,
  type NodeVisualState,
  type SpriteDrawSlice,
  type TreeNodeSpriteManifest,
  type AttributeChoice,
} from '../utils/treeNodeSprites';

import { ErrorBoundary } from './ErrorBoundary';
import { collectCanonicalSpecNodeSet, computeTreeSpecNodeDiff, resolveTreeSpecCompareIndex } from '../utils/treeSpecCompare';
import { resolveLocalizedItemDisplay } from '../utils/itemDisplayName';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import { overrideLabel, overrideStatLabel } from '../utils/poe1/tattooEditor';
import {
  buildTimelessNodeAnnotations,
  collectTimelessLutFilesForBuild,
  type TimelessNodeAnnotation,
} from '../utils/timelessNodeTooltip';
import {
  findPoe2TimelessContextForNode, isPoe2NodeOverrideActiveForContext, resolveActivePoe2TimelessContexts, resolvePoe2TimelessPassive,
  type Poe2TimelessContext,
} from '../utils/poe2/poe2ConqueredNotables';
import { buildPoe2TimelessNodeAnnotations } from '../utils/poe2/poe2TimelessNodeTooltip';
import {
  buildPoe2TimelessPreviewBuild,
  computeDockedTimelessCamera,
  resolvePoe2TimelessPreviewRing,
  type Poe2TimelessCanvasPreview,
  type Poe2TimelessTreeHandoff,
} from '../utils/poe2/poe2TimelessCanvasPreview';
import {
  drawPoe2TimelessNodeGlow,
  drawPoe2TimelessRadiusRing,
  drawPoe2TimelessSocketAura,
  getPoe2TimelessSocketMetadataLines,
  getSocketedJewelTitleClass,
  getTimelessTooltipTokens,
  resolvePoe2TimelessVisualTheme,
  stripPoe2PassiveEquipmentWording,
  type Poe2TimelessVisualTheme,
} from '../utils/poe2/poe2TimelessVisuals';
import { plannerText } from './PlannerDialog';
import {
  POE1_EXPANSION_SOCKET_PROXIES,
  computeClusterGeometryMetrics,
  fallbackClusterStat,
  isClusterJewelItem,
  shouldHideStaticPassiveTreeProxyNode,
  synthesizePoE1ClusterSubgraphs,
  type VisualClusterNode,
} from '../utils/poe1/clusterSubgraphLayout';
import {
  computeAllocatedCamera,
  computeMainTreeCenterCamera,
  shouldAutoPanToAscendancy,
} from '../utils/treeCameraFocus';
import {
  accumulateWheelZoomTarget,
  circleIntersectsCullBounds,
  computeAnchoredCameraForZoom,
  computeViewportCenteredZoom,
  computeViewportCullBounds,
  stepDampedWheelZoom,
  type TreeCameraState,
  type WheelZoomTarget,
} from '../utils/treeCameraController';
import {
  buildTreeEdgeBatches,
  computeDuplicateVisibleCoordMetrics,
  precomputePoe2AnyAttributeNodeIds,
  type TreeRenderEdge,
} from '../utils/treeRenderCache';

export function formatPassiveNodeKindLabel(kind: string, locale: Locale): string {
  switch (kind) {
    case 'keystone':
      return t(locale, 'tree.keystone');
    case 'notable':
      return t(locale, 'tree.notable');
    case 'small':
      return t(locale, 'tree.small');
    case 'start':
      return t(locale, 'tree.start');
    case 'jewel':
      return uiText(locale, '珠宝插槽', 'Jewel Socket', '珠寶插槽');
    case 'mastery':
      return uiText(locale, '专精', 'Mastery', '專精');
    case 'ascendancy':
      return uiText(locale, '升华天赋', 'Ascendancy', '昇華天賦');
    default:
      return kind;
  }
}

export function formatClusterNodeKindLabel(
  kind: VisualClusterNode['kind'],
  locale: Locale,
): string {
  switch (kind) {
    case 'keystone':
      return uiText(locale, '星团基石', 'Cluster Keystone', '星團關鍵天賦');
    case 'notable':
      return uiText(locale, '星团核心', 'Cluster Notable', '星團核心天賦');
    case 'jewel':
      return uiText(locale, '星团插槽', 'Cluster Socket', '星團插槽');
    case 'small':
    default:
      return uiText(locale, '星团小点', 'Cluster Passive', '星團小天賦');
  }
}

/**
 * Whether a passive node counts as an active shared anchor when highlighting edges
 * (allocated shared passives, active alternate class starts, or the selected class /
 * ascendancy / bloodline root hub even if an imported PoB omitted that zero-point hub ID).
 */
export function isPassiveTreeEdgeAnchor(
  id: number,
  sharedSet: ReadonlySet<number>,
  activeAlternateStartSet: ReadonlySet<number>,
  ascStartNodeId?: number,
  secondaryAscStartNodeId?: number,
  classStartNodeId?: number,
): boolean {
  return (
    sharedSet.has(id) ||
    activeAlternateStartSet.has(id) ||
    id === ascStartNodeId ||
    id === secondaryAscStartNodeId ||
    id === classStartNodeId
  );
}

/** Hidden connectors still participate in pathing and dependency pruning. */
export function isPassiveTreeConnectionVisible(
  a: Pick<PassiveNode, 'isHideConnection'>,
  b: Pick<PassiveNode, 'isHideConnection'>,
): boolean {
  return !a.isHideConnection && !b.isHideConnection;
}

/** Shared canvas/search/hit-test visibility gate, including the Oracle hover preview. */
export function isPassiveNodeUnlockedForDisplay(
  node: Pick<PassiveNode, 'unlockConstraint'>,
  allocatedSet: ReadonlySet<number>,
  ascendancyTreeKey: string,
  previewUnlockNodeId: number | null,
): boolean {
  const constraint = node.unlockConstraint;
  if (!constraint) return true;
  if (constraint.ascendancy && normalizeAscendancyTreeKey(constraint.ascendancy) !== ascendancyTreeKey) return false;
  return constraint.nodes.every(id => allocatedSet.has(id) || id === previewUnlockNodeId);
}

const AnointSelectorModal = lazyWithRetry(() => import('./AnointSelectorModal'));
const TattooNodeModal = lazyWithRetry(() => import('./poe1/TattooNodeModal'));

const TreeSpecManagerModal = lazyWithRetry(() => import('./TreeSpecManagerModal').then(m => ({ default: m.TreeSpecManagerModal })));
const TreeSpecCompareDrawer = lazyWithRetry(() => import('./TreeSpecCompareDrawer').then(m => ({ default: m.TreeSpecCompareDrawer })));

const SPATIAL_CELL_SIZE = 320;
const ATTRIBUTE_CHOICES: AttributeChoice[] = ['str', 'dex', 'int'];
const ATTRIBUTE_TEXT_CLASS = { str: 'text-rose-300', dex: 'text-emerald-300', int: 'text-sky-300' };
const ATTRIBUTE_COLORS = { str: ['#f87171', '#4c1d1d'], dex: ['#4ade80', '#143d29'], int: ['#38bdf8', '#172e4d'] } as const;
const nodeAttributeStatIndex = (node: Pick<PassiveNode, 'stats'>) => Math.max(0, node.stats.findIndex(s => /^\+\d+\s+to\s+any\s+Attribute$/i.test(s.trim())));

export function isPoe2SelectableAttributeNode(
  node: Pick<PassiveNode, 'kind' | 'stats'> | undefined | null,
  game: GameId,
): boolean {
  return game === 'poe2' && node?.kind === 'small' && node.stats.some(s => /^\+\d+\s+to\s+any\s+Attribute$/i.test(s.trim()));
}

export function formatPoe2ChosenAttributeDisplay(
  node: Pick<PassiveNode, 'name' | 'stats' | 'statsZh' | 'statsZhTw'>,
  choice: AttributeChoice | undefined,
  locale: Locale,
): { title: string; secondaryTitle: string | null; stats: string[] } {
  const labels = { str: uiText(locale, '力量', 'Strength', '力量'), dex: uiText(locale, '敏捷', 'Dexterity', '敏捷'), int: uiText(locale, '智慧', 'Intelligence', '智慧') };
  const localized = locale === 'zh-TW' && node.statsZhTw?.length ? node.statsZhTw
    : locale !== 'en' && node.statsZh?.length ? node.statsZh : node.stats;
  const stats = localized.map((line, index) => {
    const match = line.trim().match(/^\+(\d+)\s+(?:to\s+any\s+Attribute|任意属性|任意屬性)$/i)
      ?? node.stats[index]?.trim().match(/^\+(\d+)\s+to\s+any\s+Attribute$/i);
    if (choice && match) return locale === 'en' ? `+${match[1]} to ${labels[choice]}` : `+${match[1]} ${labels[choice]}`;
    return locale === 'zh-TW' && /[\u4e00-\u9fff]/.test(line) ? toTraditionalZh(line) : localizeStatLine(line, locale, 'poe2');
  });
  return {
    title: choice ? labels[choice] : localizeText(node.name, locale),
    secondaryTitle: choice ? uiText(locale, `原天赋：${localizeText(node.name, locale)}`, `Original: ${localizeText(node.name, locale)}`, `原天賦：${localizeText(node.name, locale)}`) : null,
    stats,
  };
}
export function formatPassiveEffectStats(
  effect: Pick<PassiveNode, 'stats' | 'statsZh' | 'statsZhTw'>,
  locale: Locale,
  game: GameId,
): string[] {
  return effect.stats.map((line, index) => {
    const cleanPoe2 = (text: string) =>
      game === 'poe2' ? stripPoe2PassiveEquipmentWording(text, locale) : text;
    const translated = locale === 'zh-TW' ? effect.statsZhTw?.[index] : effect.statsZh?.[index];
    if (isChineseLocale(locale) && translated && /[\u3400-\u9fff]/.test(translated)) return cleanPoe2(translated);
    const cn = effect.statsZh?.[index];
    if (locale === 'zh-TW' && cn && /[\u3400-\u9fff]/.test(cn)) return cleanPoe2(toTraditionalZh(cn));
    const text = cleanPoe2(localizeStatLine(stripItemModTags(line), locale, game));
    return game === 'poe1' && isChineseLocale(locale) && /[a-z]/i.test(text)
      ? fallbackClusterStat(text, locale)
      : text;
  });
}

// Older cluster catalogs omit these names even when the corresponding stats exist.
const clusterNameFallbacks: Record<string, [string, string]> = {
  'Disciple of Kitava': ['奇塔弗门徒', '奇塔弗之律'],
  Kineticism: ['万物皆动', '動力學'],
  'Lone Messenger': ['独行使者', '孤獨信使'],
  "Nature's Patience": ['造化自然', '自然之耐'],
  Pitfighter: ['深渊斗士', '地獄鬥士'],
  'Secrets of Suffering': ['苦难秘辛', '磨難秘辛'],
  "Veteran's Awareness": ['百战老兵', '老鳥意識'],
};

function clusterLabel(en: string, zh: string | undefined, zhTw: string | undefined, locale: Locale): string {
  const fallback = clusterNameFallbacks[en];
  return localizeText({ en, zh: zh || fallback?.[0] || en, zhTw: zhTw || fallback?.[1] }, locale);
}

export function formatClusterNotable(n: ClusterNotableDef, locale: Locale) {
  const label = clusterLabel(n.en, n.zh, n.zhTw, locale);
  const stats = formatPassiveEffectStats({ stats: n.st, statsZh: n.sz, statsZhTw: n.szTw }, locale, 'poe1');
  const searchText = [label, ...stats, n.en, n.zh, n.zhTw, ...n.st, ...(n.sz ?? []), ...(n.szTw ?? [])].join(' ').toLowerCase();
  return { en: n.en, label, stats, searchText };
}

export function formatTimelessNodeTitle(name: PassiveNode['name'], ann: TimelessNodeAnnotation, locale: Locale): string {
  if (ann.mode !== 'replace') return localizeText(name, locale);
  if (locale === 'zh-TW' && ann.newNameZhTw) return ann.newNameZhTw;
  if (locale === 'en') return ann.newNameEn || name.en;
  if (ann.newNameZh) return locale === 'zh-TW' ? toTraditionalZh(ann.newNameZh) : ann.newNameZh;
  return localizeText(name, locale);
}

export function formatTimelessJewelLabel(ann: TimelessNodeAnnotation, locale: Locale): string {
  if (locale === 'zh-TW') return ann.jewelNameZhTw || (ann.jewelNameZh ? toTraditionalZh(ann.jewelNameZh) : ann.jewelName);
  return locale === 'zh-CN' ? ann.jewelNameZh ?? ann.jewelName : ann.jewelName;
}

export function ConqueredNotableNotice({ ann, locale, count, onOpen }: {
  ann: TimelessNodeAnnotation; locale: Locale; count: number; onOpen: () => void;
}) {
  const pending = ann.mode === 'conquered_pending';
  const kalguur = ann.jewelType === 'Heroic Tragedy';
  const theme = resolvePoe2TimelessVisualTheme(ann.jewelType);
  const tokens = getTimelessTooltipTokens(theme);
  const jewel = formatTimelessJewelLabel(ann, locale);
  const group = uiText(locale, kalguur ? '卡古兰' : '深渊', kalguur ? 'Kalguur' : 'Abyssals', kalguur ? '卡爾葛' : '深淵');
  const badgeClass = `rounded border px-2 py-1 text-xs font-semibold ${tokens.badge}`;
  return <div className="space-y-1">
    {ann.resolutionSource === 'desecrated_override' && <div data-testid="timeless-desecrated-override-badge" className={badgeClass}>
      {uiText(locale, `✦ 渎灵覆盖落点 · ${jewel}`, `✦ Desecrated Override · ${jewel}`, `✦ 褻瀆覆蓋落點 · ${jewel}`)}
    </div>}
    {ann.resolutionSource === 'solved' && <div data-testid="timeless-auto-solved-badge" className={badgeClass}>
      {uiText(locale, `✦ 种子 ${ann.seed} 实时推算 · ${jewel}`, `✦ Auto-solved (Seed ${ann.seed}) · ${jewel}`, `✦ 種子 ${ann.seed} 即時推算 · ${jewel}`)}
    </div>}
    {ann.resolutionSource === 'manual_override' && <div data-testid="timeless-manual-override-badge" className="text-xs text-slate-300">
      {uiText(locale, `手动覆盖 · ${jewel}`, `Manual override · ${jewel}`, `手動覆蓋 · ${jewel}`)}
    </div>}
    {pending && <>
      <div data-testid="timeless-conquered-pending-badge" className={`rounded border px-2 py-1 font-semibold ${tokens.pendingBadge}`}>
        {uiText(locale, `✦ ${group}征服核心天赋（待指定）· ${jewel}`, `✦ Conquered by ${group} (Unassigned) · ${jewel}`, `✦ ${group}征服核心天賦（待指定）· ${jewel}`)}
      </div>
      <p data-testid="timeless-conquered-pending-hint" className="leading-relaxed text-slate-300">
        {uiText(locale,
          '当前天赋树版本缺少推算数据，或数据尚未加载。你可以导入角色，或指定游戏中的转化天赋。',
          'Solver data is unavailable for this tree version or has yet to load. Import your character or select your in-game replacement.',
          '目前的天賦樹版本缺少推算資料，或資料尚未載入。你可以匯入角色，或指定遊戲中的轉化天賦。',
        )}
      </p>
      {ann.stats.length > 0 && <div className="text-amber-200">
        <p>{uiText(locale, '固定加成', 'Guaranteed bonuses', '固定加成')}</p>
        {formatPassiveEffectStats(ann, locale, 'poe2').map((stat, i) => <p key={i}>• {stat}</p>)}
      </div>}
    </>}
    <button type="button" data-testid="open-conquered-notable-picker-btn" className={tokens.button} onClick={onOpen}>
      {pending
        ? uiText(locale, `指定游戏内转化核心天赋（${count} 选 1）`, `Select In-Game Conquered Notable (${count})`, `指定遊戲內轉化核心天賦（${count} 選 1）`)
        : uiText(locale, '查看 / 自定义转化核心天赋', 'Inspect / Customize Conquered Notable', '檢視 / 自訂轉化核心天賦')}
    </button>
    {pending && <p className="border-t border-slate-700 pt-1 text-zinc-400">{uiText(locale, '原天赋（征服前）', 'Original stats before conquest', '原天賦（征服前）')}</p>}
  </div>;
}

export function TimelessSocketSummary({ context, locale, annotations, onOpen }: {
  context: Poe2TimelessContext; locale: Locale; annotations: Map<number, TimelessNodeAnnotation>; onOpen: () => void;
}) {
  const { keystones, notables, parsed, solved } = context;
  const theme = resolvePoe2TimelessVisualTheme(parsed.jewelType);
  const tokens = getTimelessTooltipTokens(theme);
  const assigned = notables.filter(node => annotations.get(node.id)?.mode === 'replace').length;
  const progress = `${assigned} / ${notables.length}`;
  return <div data-testid="timeless-socket-summary" className={`mt-2 space-y-1 rounded border p-2 ${tokens.summaryBox}`}>
    {keystones.length ? keystones.map(node => <p key={node.id} className="text-amber-200">
      {uiText(locale, '基石转化：', 'Keystone: ', '基石轉化：')}{localizeText(node.name, locale)} → {formatTimelessNodeTitle(node.name, annotations.get(node.id)!, locale)}
    </p>) : <p>{uiText(locale, '范围内无基石天赋', 'No keystones in radius', '範圍內無基石天賦')}</p>}
    <p>{solved
      ? uiText(locale, `受抑制核心天赋：已实时推算 ${notables.length} 个`, `Conquered Notables: ${notables.length} auto-solved`, `受抑制核心天賦：已即時推算 ${notables.length} 個`)
      : uiText(locale, `受抑制核心天赋：已指定 ${progress} 个`, `Conquered Notables: ${progress} assigned`, `受抑制核心天賦：已指定 ${progress} 個`)}</p>
    {solved?.desecratedOverrides.map(({ targetNodeId, override, slot }) => {
      const node = notables.find(notable => notable.id === targetNodeId);
      if (!node) return null;
      return <p key={slot} className={tokens.desecratedLine}>
        {uiText(locale, '渎灵覆盖：', 'Desecrated override: ', '褻瀆覆蓋：')}
        {uiText(locale, override.dnZh, override.dn, override.dnZhTw)} → {localizeText(node.name, locale)}
      </p>;
    })}
    {notables.length > 0 && <button type="button" className={tokens.button} onClick={onOpen}>
      {uiText(locale, '查看全部转化核心天赋', 'View conquered Notables', '檢視全部轉化核心天賦')}
    </button>}
    <p>{parsed.jewelType === 'Heroic Tragedy'
      ? uiText(locale, '小型/属性天赋：保持原效果（英雄的悲歌不改变小点）', 'Small and Attribute passives stay unchanged.', '小型/屬性天賦：保持原效果（英雄悲劇不改變小點）')
      : uiText(locale, '小型/属性天赋：属性小点 +3 贡品，其余小点替换为 +5 贡品', 'Attribute passives gain +3 Tribute. Other small passives are replaced with +5 Tribute.', '小型/屬性天賦：屬性小點 +3 貢禮，其餘小點替換為 +5 貢禮')}</p>
  </div>;
}

/** Display-only lines shared by the desktop tooltip and mobile inspector. */
export function formatPassiveNodeDisplayStats(
  node: PassiveNode,
  locale: Locale,
  game: GameId,
  selectedChoice?: string,
): string[] {
  if (node.kind === 'mastery' && selectedChoice) {
    const matched = node.masteryEffects?.find(
      (effect) => effect.stats.join('\n') === selectedChoice || effect.stats.includes(selectedChoice),
    );
    return formatPassiveEffectStats(matched ?? { stats: selectedChoice.split('\n') }, locale, game);
  }
  const formatLine = (line: string, en: string | undefined, tw: string | undefined) => {
    if (locale === 'zh-TW' && tw) {
      // The overlay already uses game terminology (配置 means allocation here).
      const clean = tw.replace(/\[(?:[^|\]\r\n]+\|)?([^\]\r\n]+)\]/g, '$1');
      if (/\p{Script=Han}/u.test(clean) && !/[a-z]/i.test(clean)) return clean;
    }
    const text = isChineseLocale(locale) && !/[\u4e00-\u9fff]/.test(line) ? en ?? line : line;
    return localizeStatLine(text, locale, game);
  };
  const formatLocalizedStatLines = (stats: string[], statsZh?: string[], statsZhTw?: string[]): string[] => {
    const localized = locale === 'zh-TW' && statsZhTw?.length ? statsZhTw
      : isChineseLocale(locale) && statsZh?.length ? statsZh : stats;
    return localized.flatMap((line, index) => {
      return formatLine(line, stats[index], statsZhTw?.[index]).split('\n').map(part => part.trim()).filter(Boolean);
    });
  };
  const baseLines = formatLocalizedStatLines(node.stats, node.statsZh, node.statsZhTw);
  if (game !== 'poe2' || !node.variantEffects?.length) return baseLines;
  const stripBullet = (line: string) => line.replace(/^(?:[•·]\s*|-\s+)/, '').trim();
  const normalizedBase = new Set(baseLines.map(stripBullet));
  const normalizedBaseEn = new Set(
    node.stats.flatMap(line => localizeStatLine(line, 'en', game).split('\n').map(stripBullet).filter(Boolean)),
  );
  const selectedVariant = getSelectedPassiveVariantEffect(node, selectedChoice);
  const uniqueLines = (effect: NonNullable<PassiveNode['variantEffects']>[number]) => {
    const localized = locale === 'zh-TW' && effect.statsZhTw?.length ? effect.statsZhTw
      : isChineseLocale(locale) && effect.statsZh?.length ? effect.statsZh : effect.stats;
    const out: string[] = [];
    for (let index = 0; index < localized.length; index++) {
      const enRaw = effect.stats[index];
      if (enRaw) {
        const enParts = localizeStatLine(enRaw, 'en', game).split('\n').map(stripBullet).filter(Boolean);
        if (enParts.length > 0 && enParts.every(part => normalizedBaseEn.has(part))) continue;
      }
      const line = localized[index]!;
      for (const part of formatLine(line, enRaw, effect.statsZhTw?.[index]).split('\n').map(p => p.trim()).filter(Boolean)) {
        if (!normalizedBase.has(stripBullet(part)) && !out.includes(part)) out.push(part);
      }
    }
    return out;
  };
  // The selected option name already appears in the tooltip/inspector title.
  if (selectedVariant) return [...baseLines, ...uniqueLines(selectedVariant)];
  return [
    ...baseLines,
    uiText(locale, '可选效果：', 'Available options:', '可選效果：'),
    ...node.variantEffects.flatMap(effect => [localizeText(effect.name, locale), ...uniqueLines(effect)]),
  ];
}

const TimelessFinder = lazyWithRetry(() => import('./poe1/TimelessJewelFinderModal').then(module => ({ default: module.TimelessJewelFinderModal })));
const ConqueredNotableModal = lazyWithRetry(() => import('./poe2/Poe2ConqueredNotableModal').then(module => ({ default: module.Poe2ConqueredNotableModal })));
const Poe2Workshop = lazyWithRetry(() => import('./poe2/Poe2JewelWorkshopModal').then(module => ({ default: module.Poe2JewelWorkshopModal })));
const Poe2TimelessFinder = lazyWithRetry(() =>
  import('./poe2/Poe2TimelessJewelFinderModal').then(module => ({ default: module.Poe2TimelessJewelFinderModal })),
);
const EndgameJewelBuilder = lazyWithRetry(() => import('./EndgameJewelBuilderModal').then(module => ({ default: module.EndgameJewelBuilderModal })));

function getNodeRadius(kind: PassiveNode['kind'], isFullOfficial: boolean): number {
  const scale = isFullOfficial ? 2.4 : 1;
  switch (kind) {
    case 'start':
      return 34 * scale;
    case 'keystone':
      return 30 * scale;
    case 'mastery':
      return 24 * scale;
    case 'jewel':
      return 22 * scale;
    case 'notable':
      return 21 * scale;
    default:
      return 13 * scale;
  }
}

function cameraMetrics(camera: TreeCameraState) {
  const safeZoom = Math.max(1e-6, camera.zoom);
  return {
    ...camera,
    viewWorldX: Math.round(-camera.x / safeZoom),
    viewWorldY: Math.round(-camera.y / safeZoom),
  };
}

function nodeTooltipPosition(x: number, y: number, width: number, height: number, tooltipHeight: number) {
  const maxHeight = Math.max(180, height - 24);
  const clamped = Math.min(tooltipHeight, maxHeight);
  return {
    left: Math.max(12, Math.min(x + 18, width - 332)),
    top: y + 18 + clamped <= height - 12 ? y + 18 : Math.max(12, Math.min(y - clamped - 12, height - clamped - 12)),
    maxHeight,
  };
}

// A failed shard must not discard annotations already available from metadata or other shards.
export async function loadTimelessAnnotations(
  game: 'poe1' | 'poe2',
  files: () => readonly string[],
): Promise<boolean> {
  try {
    if (!await loadOfficialTimelessJewels(game, '/data')) return false;
    if (game === 'poe2') return true;
    const results = await Promise.allSettled(files().map(file => loadTimelessLutBuffer(file, '/data')));
    return results.every(result => result.status === 'fulfilled' && Boolean(result.value));
  } catch {
    return false;
  }
}

const EMPTY_SEARCH_INDEX: readonly PassiveSearchEntry[] = [];
const EMPTY_SEARCH_ENTRY_MAP: ReadonlyMap<number, PassiveSearchEntry> = new Map();
const EMPTY_TIMELESS_ANNOTATIONS = new Map<number, TimelessNodeAnnotation>();

function usePassiveSearchIndex(
  visibleNodes: readonly PassiveNode[] | null,
  build: Build,
  activeNodeOverrides: Build['tree']['nodeOverrides'],
  locale: Locale,
  treeRevision: number,
) {
  const searchIndex = useMemo(() => {
    if (!visibleNodes) return EMPTY_SEARCH_INDEX;
    void treeRevision;
    return buildPassiveSearchIndex(visibleNodes, locale, {
      nodeOverrides: activeNodeOverrides,
      attributeOverrides: build.tree.attributeOverrides,
      masteryEffects: build.tree.masteryEffects,
      resolveOverrideNames: (override) => {
        const passive = build.game === 'poe2' && resolvePoe2TimelessPassive(override);
        if (passive) {
          const sameEn = override.name?.trim().toLowerCase() === passive.en.trim().toLowerCase();
          return [...(sameEn ? [] : [passive.en]), passive.zhCn, passive.zhTw, ...(passive.aliases ?? [])];
        }
        return [overrideLabel(override, 'zh-CN'), overrideLabel(override, 'zh-TW')];
      },
    });
  }, [
    visibleNodes,
    treeRevision,
    locale,
    activeNodeOverrides,
    build.game,
    build.tree.attributeOverrides,
    build.tree.masteryEffects,
  ]);

  const searchEntryById = useMemo(
    () => searchIndex.length ? new Map(searchIndex.map((entry) => [entry.node.id, entry])) : EMPTY_SEARCH_ENTRY_MAP,
    [searchIndex],
  );

  return { searchIndex, searchEntryById };
}

function SocketJewelTextEditor({ build, tree, nodeId, locale, onSave }: {
  build: Build;
  tree: ReturnType<typeof getTreeForGame>;
  nodeId: number;
  locale: Locale;
  onSave: (item: Item) => void;
}) {
  const item = socketItem(build, nodeId);
  const [jewelRawText, setJewelRawText] = useState(() => item ? formatItemToPobText(item, build.game) : '');
  const [jewelEditError, setJewelEditError] = useState(false);
  return (
    <details open={Boolean(item)} className="space-y-1.5 text-xs">
      <summary className="cursor-pointer text-sky-200">
        {uiText(locale, '编辑或粘贴珠宝文本', 'Edit or paste jewel text', '編輯或貼上珠寶文字')}
      </summary>
      <textarea data-testid="tree-socket-jewel-text" value={jewelRawText} rows={5}
        aria-label={uiText(locale, '珠宝文本', 'Jewel text', '珠寶文字')}
        className="pob-input w-full min-w-0 resize-y rounded p-2 font-mono text-[11px]"
        onChange={event => { setJewelRawText(event.target.value); setJewelEditError(false); }} />
      {jewelEditError && <p role="alert" className="text-rose-300">
        {uiText(locale, '请粘贴适用于此插槽的普通、魔法或稀有珠宝文本。',
          'Paste a Normal, Magic or Rare jewel that fits this socket.', '請貼上適用於此插槽的一般、魔法或稀有珠寶文字。')}
      </p>}
      <button type="button" data-testid="tree-socket-save-jewel-text" disabled={!jewelRawText.trim()}
        className="rounded border border-sky-500/50 bg-sky-500/15 px-3 py-1.5 text-sky-200 disabled:opacity-50"
        onClick={() => {
          const edited = parseTreeJewelEdit(build, tree, nodeId, jewelRawText);
          if (!edited) { setJewelEditError(true); return; }
          onSave(edited);
        }}>
        {uiText(locale, '保存并镶嵌', 'Save & socket', '儲存並鑲嵌')}
      </button>
    </details>

  );
}

export function PassiveTreeCanvas() {
  const {
    locale,
    experiments,
    buildSessionEpoch,
    build,
    calc,
    calcReady,
    calcError,
    dataLoading,
    treeRevision,
    treePaintMode,
    treeFocusMode,
    pendingFocusNodeId,
    pendingPoe2TimelessFinder,
    clearPendingPoe2TimelessFinder,
    toggleTreeFocusMode,
    setTreeFocusMode,
    setTreePaintMode,
    setTreeVersion,
    togglePassiveNode,
    unallocatePassiveNode,
    setAttributeOverride,
    setMasteryEffect,
    socketJewel,
    resetPassiveTree,
    switchTreeSpec,
    addTreeSpec,
    deleteTreeSpec,
    transformBuild,
  } = useWebPobStore();

  const treeCompareEnabled = Boolean(experiments['tree-compare']);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [anointOpen, setAnointOpen] = useState(false);
  const [tattooOpen, setTattooOpen] = useState(false);
  const closeAnoint = useCallback(() => setAnointOpen(false), []);
  const closeTattoo = useCallback(() => setTattooOpen(false), []);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [camera, setCamera] = useState({ x: 0, y: 0, zoom: 0.08 });
  const [searchQuery, setSearchQuery] = useState('');
  const [searchIdx, setSearchIdx] = useState(0);
  const [hoveredNodeId, setHoveredNodeId] = useState<number | null>(null);
  const [mobileInspectedNodeId, setMobileInspectedNodeId] = useState<number | null>(null);
  const [timelessDataTick, setTimelessDataTick] = useState(0);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const clusterTooltipRef = useRef<HTMLDivElement | null>(null);
  const tooltipHoverRef = useRef(false);
  const tooltipLeaveTimerRef = useRef<number | null>(null);
  const [tooltipHeight, setTooltipHeight] = useState(280);
  const [tooltipOverflowing, setTooltipOverflowing] = useState(false);
  const [masteryModalNodeId, setMasteryModalNodeId] = useState<number | null>(null);
  const [attrModalNodeId, setAttrModalNodeId] = useState<number | null>(null);
  useEffect(() => {
    if (attrModalNodeId === null) return;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setAttrModalNodeId(null); };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [attrModalNodeId]);
  const [choiceModalNodeId, setChoiceModalNodeId] = useState<number | null>(null);
  useEffect(() => {
    if (choiceModalNodeId === null) return;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setChoiceModalNodeId(null); };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [choiceModalNodeId]);
  useEffect(() => {
    setChoiceModalNodeId(null);
  }, [build.game, build.ascendancyId, build.tree.treeVersion]);
  const [jewelModalNodeId, setJewelModalNodeId] = useState<number | null>(null);
  const [jewelModalTab, setJewelModalTab] = useState<'standard' | 'cluster' | 'timeless'>('standard');
  const [finderSocket, setFinderSocket] = useState<number | null>(null);
  const [endgameBuilderSocket, setEndgameBuilderSocket] = useState<number | null>(null);
  const closeEndgameBuilder = useCallback(() => setEndgameBuilderSocket(null), []);
  const [workshopSocket, setWorkshopSocket] = useState<number | null>(null);
  const [rawPoe2FinderTarget, setRawPoe2FinderTarget] = useState<(Omit<Poe2TimelessTreeHandoff, 'focusNodeId'> & { initialFocusNodeId?: number; sessionEpoch: number }) | null>(null);
  const [rawPoe2FinderPreview, setPoe2FinderPreview] = useState<Poe2TimelessCanvasPreview | null>(null);
  const poe2FinderTarget =
    build.game === 'poe2' && rawPoe2FinderTarget !== null && rawPoe2FinderTarget.sessionEpoch === buildSessionEpoch
      ? rawPoe2FinderTarget
      : null;
  const poe2FinderPreview = poe2FinderTarget !== null ? rawPoe2FinderPreview : null;
  const [dockedDrawerEdgePx, setDockedDrawerEdgePx] = useState(0);
  const poe2FinderToggleNodeRef = useRef<((nodeId: number) => void) | null>(null);
  const activeFinderFocusRef = useRef<{ nodeId: number; mode: 'socket_radius' | 'node_focus'; userMoved: boolean } | null>(null);
  const poe2FinderReturnFocusRef = useRef<HTMLElement | null>(null);
  const wasPoe2FinderOpenRef = useRef(false);
  const isPoe2FinderOpen = poe2FinderTarget !== null;
  const poe2FinderOpenRef = useRef(false);
  poe2FinderOpenRef.current = isPoe2FinderOpen;
  const registerPoe2FinderCanvasToggle = useCallback((fn: ((nodeId: number) => void) | null) => {
    poe2FinderToggleNodeRef.current = fn;
  }, []);
  const openPoe2Finder = useCallback(
    (
      target: Omit<Poe2TimelessTreeHandoff, 'focusNodeId'> & { initialFocusNodeId?: number },
      triggerEl?: HTMLElement | null,
    ) => {
      poe2FinderReturnFocusRef.current =
        triggerEl ?? (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement ? document.activeElement : null);
      setRawPoe2FinderTarget({ ...target, sessionEpoch: useWebPobStore.getState().buildSessionEpoch });
    },
    [],
  );
  const closePoe2Finder = useCallback(() => {
    if (tooltipLeaveTimerRef.current !== null) {
      window.clearTimeout(tooltipLeaveTimerRef.current);
      tooltipLeaveTimerRef.current = null;
    }
    tooltipHoverRef.current = false;
    activeFinderFocusRef.current = null;
    setRawPoe2FinderTarget(null);
    setPoe2FinderPreview(null);
    setDockedDrawerEdgePx(0);
    setHighlightedNodeId(null);
    setHoveredNodeId(null);
    setHoveredClusterNode(null);
  }, []);
  useEffect(() => {
    if (
      (build.game !== 'poe2' || (rawPoe2FinderTarget !== null && rawPoe2FinderTarget.sessionEpoch !== buildSessionEpoch)) &&
      (rawPoe2FinderTarget !== null || rawPoe2FinderPreview !== null)
    ) {
      poe2FinderReturnFocusRef.current = null;
      closePoe2Finder();
    }
  }, [build.game, buildSessionEpoch, rawPoe2FinderTarget, rawPoe2FinderPreview, closePoe2Finder]);
  useEffect(() => {
    if (wasPoe2FinderOpenRef.current && !isPoe2FinderOpen) {
      const target = poe2FinderReturnFocusRef.current;
      poe2FinderReturnFocusRef.current = null;
      if (target && target.isConnected) target.focus();
    }
    wasPoe2FinderOpenRef.current = isPoe2FinderOpen;
  }, [isPoe2FinderOpen]);
  const [windowWidth, setWindowWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1440,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    const onResize = () => setWindowWidth(window.innerWidth);
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const showDesktopTributePill = windowWidth >= 1280 || (isPoe2FinderOpen && windowWidth >= 1024);

  const poe2FinderEligibleSet = useMemo(
    () => new Set(poe2FinderTarget !== null && poe2FinderPreview?.eligibleNodeIds ? poe2FinderPreview.eligibleNodeIds : []),
    [poe2FinderTarget, poe2FinderPreview],
  );
  const poe2FinderTargetSet = useMemo(
    () => new Set(poe2FinderTarget !== null && poe2FinderPreview ? poe2FinderPreview.targetNodeIds : []),
    [poe2FinderTarget, poe2FinderPreview],
  );
  const poe2FinderMatchedSet = useMemo(
    () => new Set(poe2FinderTarget !== null && poe2FinderPreview?.matchedNodeIds ? poe2FinderPreview.matchedNodeIds : []),
    [poe2FinderTarget, poe2FinderPreview],
  );
  const [conqueredFocus, setConqueredFocus] = useState<{ nodeId: number | undefined; socketNodeId: number } | null>(null);
  const closeConquered = useCallback(() => setConqueredFocus(null), []);
  const closeWorkshop = useCallback(() => setWorkshopSocket(null), []);
  const [pickerPreview, setPickerPreview] = useState<Item | null>(null);
  const closeFinder = useCallback(() => setFinderSocket(null), []);
  const [hoveredClusterNode, setHoveredClusterNode] = useState<VisualClusterNode | null>(null);
  const [jewelSearch, setJewelSearch] = useState('');
  const [clusterSize, setClusterSize] = useState<'Large' | 'Medium' | 'Small'>('Large');
  const [clusterSmallGrant, setClusterSmallGrant] = useState('12% increased Lightning Damage');
  const [clusterEffectPct, setClusterEffectPct] = useState(0);
  const [clusterSelectedNotables, setClusterSelectedNotables] = useState<string[]>([
    'Storm Drinker',
    'Prismatic Heart',
  ]);
  const [clusterNotableSearch, setClusterNotableSearch] = useState('');
  const [mousePos, setMousePos] = useState({ x: 0, y: 0 });
  const [heatmapEnabled, setHeatmapEnabled] = useState(false);
  const [heatmapLoading, setHeatmapLoading] = useState(false);
  const [heatmapMap, setHeatmapMap] = useState<Map<number, NodePowerHeatItem>>(new Map());
  const [heatmapSort, setHeatmapSort] = useState<'dpsPerPoint' | 'dps' | 'ehpPerPoint' | 'ehp'>('dpsPerPoint');
  const [powerDrawerOpen, setPowerDrawerOpen] = useState(true);
  const [jumpDrawerOpen, setJumpDrawerOpen] = useState(false);
  const [jumpFilter, setJumpFilter] = useState<'keystone' | 'jewel' | 'allocated'>('keystone');
  const [jumpQuery, setJumpQuery] = useState('');
  const [allocatedDrawerOpen, setAllocatedDrawerOpen] = useState(false);
  const [allocatedCopied, setAllocatedCopied] = useState(false);
  const [highlightedNodeId, setHighlightedNodeId] = useState<number | null>(null);
  const [compareSpecIdx, setCompareSpecIdx] = useState<number | null>(null);
  const [specManagerOpen, setSpecManagerOpen] = useState(false);
  const [compareDrawerOpen, setCompareDrawerOpen] = useState(false);
  const closeSpecManager = useCallback(() => setSpecManagerOpen(false), []);
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const toolsMenuRef = useRef<HTMLDivElement | null>(null);
  const toolsMenuButtonRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!toolsMenuOpen) return;
    const closeOnOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !toolsMenuRef.current?.contains(event.target)) setToolsMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setToolsMenuOpen(false);
        toolsMenuButtonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', closeOnOutside);
    document.addEventListener('keydown', closeOnEscape, true);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutside);
      document.removeEventListener('keydown', closeOnEscape, true);
    };
  }, [toolsMenuOpen]);
  useEffect(() => { setToolsMenuOpen(false); setMobileToolsOpen(false); }, [build.game, buildSessionEpoch]);
  const [artManifest, setArtManifest] = useState<AscendancyArtManifest | null>(null);
  const [nodeSprites, setNodeSprites] = useState<TreeNodeSpriteManifest | null>(() =>
    getLoadedTreeNodeSprites(build.game),
  );
  const [anointRecipes, setAnointRecipes] = useState<AnointRecipes>({});
  const cameraRef = useRef(camera);
  const wheelZoomTargetRef = useRef<WheelZoomTarget | null>(null);
  const lastWheelFrameRef = useRef(0);
  const isZoomInteractingRef = useRef(false);
  const cameraAnimRef = useRef<{
    start: TreeCameraState; target: TreeCameraState; startTime: number; durationMs: number;
  } | null>(null);
  const drawFrameRef = useRef<number | null>(null);
  const drawCanvasRef = useRef<((camera: TreeCameraState, fullQuality?: boolean) => void) | null>(null);
  const viewportRef = useRef<DOMRect | null>(null);
  const choiceOpenRef = useRef(false);
  useLayoutEffect(() => {
    choiceOpenRef.current = choiceModalNodeId !== null;
  }, [choiceModalNodeId]);

  const measureViewport = useCallback(() => {
    const rect = canvasRef.current?.getBoundingClientRect() ?? null;
    viewportRef.current = rect;
    return rect;
  }, []);

  const updateCamera = useCallback((next: TreeCameraState, settled = false) => {
    cameraRef.current = next;
    const metrics = typeof window !== 'undefined' && (window as Window & {
      __WEBPOB_TREE_METRICS__?: { camera: ReturnType<typeof cameraMetrics> };
    }).__WEBPOB_TREE_METRICS__;
    if (metrics) metrics.camera = cameraMetrics(next);
    if (settled || choiceOpenRef.current) setCamera(next);
  }, []);

  const cancelCameraAnimation = useCallback(() => {
    cameraAnimRef.current = null;
    wheelZoomTargetRef.current = null;
    isZoomInteractingRef.current = false;
  }, []);

  // Wheel damping, focus animation, input and data changes share one pending frame.
  const scheduleCanvasDraw = useCallback(() => {
    if (drawFrameRef.current !== null || typeof requestAnimationFrame === 'undefined') return;
    const frame = (now: number) => {
      drawFrameRef.current = null;
      const wheel = wheelZoomTargetRef.current;
      const animation = cameraAnimRef.current;
      const rect = viewportRef.current;
      if (wheel && rect) {
        const step = stepDampedWheelZoom({
          currentCamera: cameraRef.current, target: wheel,
          width: rect.width, height: rect.height, dtMs: now - lastWheelFrameRef.current,
        });
        lastWheelFrameRef.current = now;
        if (step.settled) cancelCameraAnimation();
        updateCamera(step.camera, step.settled);
      } else if (animation) {
        const { start, target, startTime, durationMs } = animation;
        const progress = Math.min(1, Math.max(0, (now - startTime) / durationMs));
        const eased = 1 - (1 - progress) ** 3;
        if (progress === 1) cancelCameraAnimation();
        updateCamera({
          x: start.x + (target.x - start.x) * eased,
          y: start.y + (target.y - start.y) * eased,
          zoom: start.zoom + (target.zoom - start.zoom) * eased,
        }, progress === 1);
      }
      drawCanvasRef.current?.(cameraRef.current);
      if (isZoomInteractingRef.current) drawFrameRef.current = requestAnimationFrame(frame);
    };
    drawFrameRef.current = requestAnimationFrame(frame);
  }, [cancelCameraAnimation, updateCamera]);

  const settleCamera = useCallback((next: TreeCameraState) => {
    cancelCameraAnimation();
    updateCamera(next, true);
    scheduleCanvasDraw();
  }, [cancelCameraAnimation, scheduleCanvasDraw, updateCamera]);

  useEffect(() => () => {
    cancelCameraAnimation();
    if (drawFrameRef.current !== null) cancelAnimationFrame(drawFrameRef.current);
    drawFrameRef.current = null;
  }, [cancelCameraAnimation]);

  const initialTreeSpecIdx = Math.max(
    0,
    Math.min((build.treeSpecs?.length ?? 1) - 1, build.activeTreeSpecIndex ?? 0),
  );
  const prevBuildContextRef = useRef<string>(`${buildSessionEpoch}:${build.game}:${initialTreeSpecIdx}`);
  const prevAscRef = useRef<string>(build.ascendancyId);
  const prevSecondaryAscRef = useRef<string>(build.secondaryAscendancyId ?? '');
  const lastAutoFrameKeyRef = useRef<string>('');

  const [, setUniquesLoadedTick] = useState(0);
  useEffect(() => {
    if (jewelModalNodeId === null) return;
    let alive = true;
    void useWebPobStore.getState().ensureBuildCodecDataLoaded(build.game);
    void loadOfficialUniques(build.game, '/data').then(() => {
      if (alive) setUniquesLoadedTick((n) => n + 1);
    });
    return () => {
      alive = false;
    };
  }, [jewelModalNodeId, build.game]);

  useEffect(() => {
    let alive = true;
    void loadAscendancyArtManifest().then((m) => {
      if (alive && m) setArtManifest(m);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const cached = getLoadedTreeNodeSprites(build.game);
    setNodeSprites(cached);
    void loadTreeNodeSprites(build.game, scheduleCanvasDraw).then((m) => {
      if (alive && m) setNodeSprites(m);
    });
    setAnointRecipes({});
    void loadAnointRecipes(build.game)
      .then((recipes) => {
        if (alive && recipes) setAnointRecipes(recipes);
      })
      .catch(() => {
        /* anoint recipes are optional tooltip metadata */
      });
    return () => {
      alive = false;
    };
  }, [build.game, scheduleCanvasDraw]);

  const treeSpecs = useMemo(
    () => (build.treeSpecs && build.treeSpecs.length > 0 ? build.treeSpecs : [build.tree]),
    [build.treeSpecs, build.tree],
  );
  const activeTreeSpecIdx = Math.max(0, Math.min(treeSpecs.length - 1, build.activeTreeSpecIndex ?? 0));

  const effectiveCompareIdx = resolveTreeSpecCompareIndex(treeSpecs.length, activeTreeSpecIdx, compareSpecIdx);
  const effectiveCompareSpec = effectiveCompareIdx === null ? null : treeSpecs[effectiveCompareIdx]!;
  useEffect(() => {
    setCompareSpecIdx(null);
    setCompareDrawerOpen(false);
    setSpecManagerOpen(false);
  }, [buildSessionEpoch, build.game, treeCompareEnabled]);
  const selectCompare = (index: number | null) => {
    setCompareSpecIdx(index);
    setCompareDrawerOpen(index !== null);
    if (index !== null) { setJumpDrawerOpen(false); setAllocatedDrawerOpen(false); setHeatmapEnabled(false); }
  };
  useEffect(() => {
    if (jumpDrawerOpen || allocatedDrawerOpen || heatmapEnabled) setCompareDrawerOpen(false);
  }, [jumpDrawerOpen, allocatedDrawerOpen, heatmapEnabled]);
  const dragRef = useRef<{
    active: boolean;
    ctrlOrMeta: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    camX: number;
    camY: number;
  }>({
    active: false,
    ctrlOrMeta: false,
    moved: false,
    startX: 0,
    startY: 0,
    camX: 0,
    camY: 0,
  });

  // Re-evaluate whenever game switches or official full JSON finishes loading
  const tree = useMemo(() => {
    void treeRevision;
    return getTreeForGame(build.game, build.tree.treeVersion);
  }, [build.game, build.tree.treeVersion, treeRevision]);
  const poe2Points = useMemo(
    () => (build.game === 'poe2' ? computePoe2PassivePoints(build, tree) : null),
    [build, tree],
  );
  const treeVersions = [...new Set([tree.version, ...Object.keys(getDataManifest()?.games?.[build.game]?.trees ?? {})])]
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  const versionSelect = (mobile = false) => (
    <select
      data-testid={mobile ? 'tree-version-select-mobile' : 'tree-version-select'}
      aria-label={uiText(locale, '切换天赋树版本', 'Switch passive tree version', '切換天賦樹版本')}
      title={uiText(locale, '切换天赋树版本', 'Switch passive tree version', '切換天賦樹版本')}
      value={tree.version}
      disabled={dataLoading}
      onChange={(event) => { void setTreeVersion(event.target.value).catch(error => console.warn('[WebPoB] Tree version switch failed:', error)); }}
      className="min-w-0 max-w-28 rounded border border-[#2a3147] bg-[#141824] px-1 py-1 text-[10px] font-mono text-zinc-300 cursor-pointer disabled:opacity-50"
    >
      {treeVersions.map(version => <option key={version} value={version}>v{version.replaceAll('_', '.')}</option>)}
    </select>
  );

  const sameNameNodeIndex = useMemo(() => buildSameNameNodeIndex(tree), [tree]);
  const sameNameHighlightSet = useMemo(
    () => getSameNameSiblingIds(tree, sameNameNodeIndex, hoveredNodeId ?? mobileInspectedNodeId),
    [tree, sameNameNodeIndex, hoveredNodeId, mobileInspectedNodeId],
  );

  const poe2TimelessData = build.game === 'poe2' ? getTimelessJewelData('poe2') : null;
  const isPoe2FinderPreviewActive = build.game === 'poe2' && poe2FinderTarget !== null && Boolean(poe2FinderPreview?.previewSeed);
  const {
    equippedPoe2Contexts,
    equippedTimelessAnnotations,
    poe2Contexts,
    timelessAnnotations,
    effectiveTributeBuild,
    previewForcedSocketIds,
  } = useMemo(() => {
    void timelessDataTick;
    void poe2TimelessData;
    let equippedContexts: Poe2TimelessContext[] = [];
    if (build.game === 'poe2' && Object.keys(build.tree.socketedJewels ?? {}).length) {
      equippedContexts = resolveActivePoe2TimelessContexts(build, tree);
    }
    const baseAnnotations = buildTimelessNodeAnnotations(build, tree);
    const equippedAnnotations: Map<number, TimelessNodeAnnotation> = baseAnnotations.size
      ? baseAnnotations
      : EMPTY_TIMELESS_ANNOTATIONS;

    if (build.game === 'poe2' && poe2FinderTarget !== null && poe2FinderPreview?.previewSeed) {
      const previewed = buildPoe2TimelessPreviewBuild(build, poe2FinderPreview, tree, poe2TimelessData);
      if (previewed) {
        const forcedIds = [poe2FinderPreview.socketNodeId];
        const previewContexts = resolveActivePoe2TimelessContexts(previewed.previewBuild, tree, {
          forceSocketNodeIds: forcedIds,
        });
        const annotations = buildPoe2TimelessNodeAnnotations(previewed.previewBuild, tree, previewContexts);
        return {
          equippedPoe2Contexts: equippedContexts,
          equippedTimelessAnnotations: equippedAnnotations,
          poe2Contexts: previewContexts,
          timelessAnnotations: annotations.size ? annotations : EMPTY_TIMELESS_ANNOTATIONS,
          effectiveTributeBuild: previewed.previewBuild,
          previewForcedSocketIds: forcedIds,
        };
      }
    }
    return {
      equippedPoe2Contexts: equippedContexts,
      equippedTimelessAnnotations: equippedAnnotations,
      poe2Contexts: equippedContexts,
      timelessAnnotations: equippedAnnotations,
      effectiveTributeBuild: build,
      previewForcedSocketIds: undefined as readonly number[] | undefined,
    };
  }, [build, tree, timelessDataTick, poe2TimelessData, poe2FinderTarget, poe2FinderPreview]);

  // Keep dormant assignments in the spec, but omit them from sprites, rings, search and tooltips.
  const previousOverrides = useRef<Build['tree']['nodeOverrides']>(undefined);
  const activeNodeOverrides = useMemo(() => {
    const overrides = build.tree.nodeOverrides;
    const active = build.game === 'poe2' && overrides
      ? Object.fromEntries(Object.entries(overrides).filter(([id, override]) => {
          const nodeId = Number(id);
          const context = findPoe2TimelessContextForNode(poe2Contexts, nodeId);
          return isPoe2NodeOverrideActiveForContext(nodeId, override, context);
        }))
      : overrides;
    const prev = previousOverrides.current;
    if (active === prev) return prev;
    const ids = Object.keys(active ?? {});
    if (ids.length === Object.keys(prev ?? {}).length &&
        ids.every(id => active?.[Number(id)] === prev?.[Number(id)])) return prev;
    previousOverrides.current = active;
    return active;
  }, [build.game, build.tree.nodeOverrides, poe2Contexts]);

  const previousSearchOverrides = useRef<Build['tree']['nodeOverrides']>(undefined);
  const searchNodeOverrides = useMemo(() => {
    let merged = activeNodeOverrides;
    if (build.game === 'poe2' && timelessAnnotations.size > 0) {
      const copy: NonNullable<Build['tree']['nodeOverrides']> = { ...(activeNodeOverrides ?? {}) };
      let added = false;
      for (const [nodeId, ann] of timelessAnnotations) {
        if (!ann.resolutionSource || copy[nodeId]) continue;
        copy[nodeId] = {
          name: ann.newNameEn,
          stats: [
            ...[ann.newNameZh, ann.newNameZhTw].filter((n): n is string => Boolean(n)),
            ...ann.stats,
            ...(ann.statsZh ?? []),
            ...(ann.statsZhTw ?? []),
          ],
        };
        added = true;
      }
      if (added) merged = copy;
    }
    const prev = previousSearchOverrides.current;
    if (merged === prev) return prev;
    const ids = Object.keys(merged ?? {});
    if (
      ids.length === Object.keys(prev ?? {}).length &&
      ids.every((id) => {
        const a = merged?.[Number(id)];
        const b = prev?.[Number(id)];
        return a === b || (
          a?.name === b?.name &&
          a?.stats.length === b?.stats.length &&
          a?.stats.every((st, idx) => st === b?.stats[idx])
        );
      })
    ) {
      return prev;
    }
    previousSearchOverrides.current = merged;
    return merged;
  }, [build.game, activeNodeOverrides, timelessAnnotations]);

  const contextForSocket = (id: number | undefined) => equippedPoe2Contexts.find(context => context.socketNodeId === id);
  const contextForConqueredNotable = (id: number) => {
    if (isPoe2FinderPreviewActive) return undefined;
    const ann = equippedTimelessAnnotations.get(id);
    return tree.nodes[id]?.kind === 'notable' ? contextForSocket(ann?.jewelNodeId) : undefined;
  };
  const openConquered = (nodeId: number | undefined, socketNodeId: number) => {
    if (isPoe2FinderPreviewActive || !contextForSocket(socketNodeId)) return;
    setHoveredNodeId(null);
    setConqueredFocus({ nodeId, socketNodeId });
  };
  useEffect(() => {
    if (isPoe2FinderPreviewActive) setConqueredFocus(null);
  }, [isPoe2FinderPreviewActive]);
  const interactiveTooltip = !isPoe2FinderPreviewActive && hoveredNodeId !== null &&
    Boolean(contextForSocket(hoveredNodeId) || contextForConqueredNotable(hoveredNodeId));
  const showConqueredAction = (id: number) => {
    if (isPoe2FinderPreviewActive) return null;
    const context = contextForConqueredNotable(id);
    return context ? <ConqueredNotableNotice ann={equippedTimelessAnnotations.get(id)!} locale={locale}
      count={context.candidates.length + context.desecratedOverrides.length}
      onOpen={() => openConquered(id, context.socketNodeId)} /> : null;
  };
  const socketSummary = (id: number) => {
    if (isPoe2FinderPreviewActive) return null;
    const context = contextForSocket(id);
    return context ? <TimelessSocketSummary context={context} locale={locale} annotations={equippedTimelessAnnotations}
      onOpen={() => openConquered(undefined, context.socketNodeId)} /> : null;
  };

  useEffect(() => {
    setMobileInspectedNodeId(null);
  }, [build.game, build.id, mobileToolsOpen, specManagerOpen, compareDrawerOpen, anointOpen, tattooOpen, jewelModalNodeId, finderSocket, poe2FinderTarget]);

  // Auto-load official Timeless Jewel metadata & required PoE 1 binary LUT shards in background
  // whenever any ACTIVE socketed Timeless Jewel is present on the active tree.
  useEffect(() => {
    if (build.game === 'poe2') {
      if (!poe2Contexts.length || poe2TimelessData) return;
    } else {
      const activeNodes = new Set([...build.tree.allocatedNodeIds, ...(build.tree.clusterNodeIds ?? [])]);
      const activeJewels = resolveActiveSocketedJewels(build, tree, activeNodes);
      if (!activeJewels.some(({ jewel }) => parseTimelessJewel(jewel, build.game))) return;
    }
    let alive = true;
    void loadTimelessAnnotations(build.game, () => alive ? collectTimelessLutFilesForBuild(build, tree) : []).then(complete => {
      if (!alive) return;
      if (!complete) console.warn('Timeless Jewel annotations are incomplete');
      if (!complete && build.game === 'poe2') return;
      setTimelessDataTick((n) => n + 1);
    });
    return () => {
      alive = false;
    };
  }, [
    build.game,
    build.items,
    build.activeWeaponSet,
    build.tree.socketedJewels,
    build.tree.allocatedNodeIds,
    build.tree.clusterNodeIds,
    poe2Contexts.length,
    poe2TimelessData,
    build.tree.weaponSet1NodeIds,
    build.tree.weaponSet2NodeIds,
    build.tree.weaponSet3NodeIds,
    build.classId,
    tree,
  ]);

  const specDiff = useMemo(() => computeTreeSpecNodeDiff(build.tree, effectiveCompareSpec ?? build.tree, tree), [build.tree, effectiveCompareSpec, tree]);
  const { added: diffAddedSet, removed: diffRemovedSet } = specDiff;

  const isOfficialFull = Boolean(tree.isOfficialFull);

  const ascTreeKey = useMemo(
    () => normalizeAscendancyTreeKey(build.ascendancyId),
    [build.ascendancyId],
  );
  const secondaryAscTreeKey = useMemo(
    () => (build.game === 'poe1' ? normalizeAscendancyTreeKey(build.secondaryAscendancyId) : ''),
    [build.game, build.secondaryAscendancyId],
  );
  const choiceParents = useMemo(
    () => build.game === 'poe2' ? getPoe2AscendancyChoiceParents(tree, build.ascendancyId) : [],
    [build.game, build.ascendancyId, tree],
  );
  const warbandParent = choiceParents.find(node => node.id === 635);

  // In PoE 2, project the active Ascendancy sub-tree directly into the center (0, 0) medallion (matching in-game PoE 2!).
  // Derive the exact translation from live tree geometry: the ascendancy start hub anchors on the inner medallion rim
  // (radius 1332) along the character class's radial direction — pixel-accurate across all GGG patch versions (0.5.0 / 0.5.2+).
  const ascOffset = useMemo(() => {
    if (build.game !== 'poe2' || !isOfficialFull || !ascTreeKey) {
      return { dx: 0, dy: 0 };
    }
    const ascStartId = getAscendancyStartNodeId(tree, build.ascendancyId);
    const ascStart = ascStartId !== undefined ? tree.nodes[ascStartId] : undefined;
    const clsStartId = tree.classStartNodeIds[build.classId];
    const clsStart = clsStartId !== undefined ? tree.nodes[clsStartId] : undefined;
    if (ascStart && clsStart) {
      const cr = Math.hypot(clsStart.x, clsStart.y);
      if (cr > 1) {
        const MEDALLION_RIM_RADIUS = 1332;
        const targetX = (clsStart.x / cr) * MEDALLION_RIM_RADIUS;
        const targetY = (clsStart.y / cr) * MEDALLION_RIM_RADIUS;
        return { dx: targetX - ascStart.x, dy: targetY - ascStart.y };
      }
    }

    // Fallback: compute live ascendancy bounding-box center (only trust art manifest if within 2200 units of actual nodes)
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let count = 0;
    for (const n of Object.values(tree.nodes)) {
      if (n.ascendancyId && n.ascendancyId.toLowerCase() === ascTreeKey) {
        if (n.x < minX) minX = n.x;
        if (n.x > maxX) maxX = n.x;
        if (n.y < minY) minY = n.y;
        if (n.y > maxY) maxY = n.y;
        count++;
      }
    }
    if (count === 0) return { dx: 0, dy: 0 };
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const bgMeta = resolvePoe2AscBgMeta(artManifest, build.ascendancyId);
    if (bgMeta && Math.hypot(cx - bgMeta.x, cy - bgMeta.y) < 2200) {
      return { dx: -bgMeta.x, dy: -bgMeta.y };
    }
    return { dx: -cx, dy: -cy };
  }, [build.game, build.classId, build.ascendancyId, isOfficialFull, ascTreeKey, artManifest, tree]);

  // Filter visible nodes: main passive tree + selected primary Ascendancy + PoE 1 Bloodline Secondary Ascendancy.
  // Hide PoE 1 nested cluster proxy placeholders (`Medium Jewel Socket` / unallocated `Charm Socket`) and
  // PoE 2 same-coordinate class-option shadow nodes (`isClassOptionShadow`); project PoE 2 switchable nodes
  // onto the active `ascendancyId` / `classId` so canvas labels, search, hit-test, and tooltips never overlap.
  // Project once per layout. Recreating shifted and switchable nodes on each click
  // would invalidate every consumer of visibleNodes even when membership is unchanged.
  const projectedNodes = useMemo(() => {
    const out: PassiveNode[] = [];
    const shiftAsc = ascOffset.dx !== 0 || ascOffset.dy !== 0;
    for (const n of Object.values(tree.nodes)) {
      if (n.isClassOptionShadow) continue;
      const resolved = resolvePassiveNodeForClass(n, build.game, build.classId, build.ascendancyId);
      const key = resolved.ascendancyId?.toLowerCase();
      if (key && key !== ascTreeKey && key !== secondaryAscTreeKey) continue;
      out.push(shiftAsc && key && key === ascTreeKey
        ? { ...resolved, x: resolved.x + ascOffset.dx, y: resolved.y + ascOffset.dy }
        : resolved);
    }
    return out;
  }, [tree, treeRevision, locale, build.game, build.classId, build.ascendancyId, ascTreeKey, secondaryAscTreeKey, ascOffset.dx, ascOffset.dy]);

  const previousVisibleNodes = useRef<PassiveNode[]>([]);
  const previewUnlockNodeId = build.game === 'poe2' && ascTreeKey === 'oracle' &&
    (hoveredNodeId === 5571 || mobileInspectedNodeId === 5571) ? 5571 : null;
  const visibleNodes = useMemo(() => {
    const out: PassiveNode[] = [];
    const sharedCanonical = new Set<number>(
      build.tree.allocatedNodeIds.map((id) => resolveCanonicalPassiveNodeId(tree, id)),
    );
    const allocatedSet = resolvePassiveUnlockSet(tree, sharedCanonical, build.tree.masteryEffects, build.ascendancyId);
    const ws1Canonical = build.game === 'poe2'
      ? build.tree.weaponSet1NodeIds.map((id) => resolveCanonicalPassiveNodeId(tree, id))
      : [];
    const ws2Canonical = build.game === 'poe2'
      ? build.tree.weaponSet2NodeIds.map((id) => resolveCanonicalPassiveNodeId(tree, id))
      : [];
    const ws3Canonical = build.game === 'poe2'
      ? (build.tree.weaponSet3NodeIds ?? []).map((id) => resolveCanonicalPassiveNodeId(tree, id))
      : [];
    const allWeaponSetNodes = build.game === 'poe2'
      ? new Set<number>([...ws1Canonical, ...ws2Canonical, ...ws3Canonical])
      : null;
    const activeWeaponSetNodes =
      build.game !== 'poe2'
        ? null
        : treePaintMode === 'set1'
          ? ws1Canonical
          : treePaintMode === 'set2'
            ? ws2Canonical
            : treePaintMode === 'set3'
              ? ws3Canonical
              : null;
    const activePaintUnlockSet =
      activeWeaponSetNodes && activeWeaponSetNodes.length > 0
        ? resolvePassiveUnlockSet(
            tree,
            new Set<number>([...sharedCanonical, ...activeWeaponSetNodes]),
            build.tree.masteryEffects,
            build.ascendancyId,
          )
        : null;
    const warbandSelected = build.game === 'poe2' && allocatedSet.has(635) &&
      Boolean(getSelectedPassiveVariantEffect(tree.nodes[635], build.tree.masteryEffects[635]));
    for (const n of projectedNodes) {
      if (warbandSelected && isWarbandPreviewNode(tree.nodes[n.id]!.name.en)) continue;
      const unlockedForDisplay =
        isPassiveNodeUnlockedForDisplay(n, allocatedSet, ascTreeKey, previewUnlockNodeId) ||
        (build.game === 'poe2' &&
          !n.ascendancyId &&
          Boolean(n.unlockConstraint) &&
          (!n.unlockConstraint?.ascendancy ||
            normalizeAscendancyTreeKey(n.unlockConstraint.ascendancy) === ascTreeKey) &&
          (Boolean(allWeaponSetNodes?.has(n.id)) ||
            (activePaintUnlockSet !== null &&
              isPassiveNodeUnlockedForDisplay(n, activePaintUnlockSet, ascTreeKey, previewUnlockNodeId))));
      if (!unlockedForDisplay) continue;
      if (shouldHideStaticPassiveTreeProxyNode(n, build.game, isOfficialFull, allocatedSet)) continue;
      out.push(n);
    }
    const prev = previousVisibleNodes.current;
    if (out.length === prev.length && out.every((node, i) => node === prev[i])) return prev;
    previousVisibleNodes.current = out;
    return out;
  }, [
    projectedNodes,
    tree,
    build.game,
    build.ascendancyId,
    build.tree.allocatedNodeIds,
    build.tree.weaponSet1NodeIds,
    build.tree.weaponSet2NodeIds,
    build.tree.weaponSet3NodeIds,
    build.tree.masteryEffects,
    treePaintMode,
    previewUnlockNodeId,
    treeRevision,
    locale,
    isOfficialFull,
    ascTreeKey,
  ]);

  const visibleNodeMap = useMemo(() => {
    const map = new Map<number, PassiveNode>();
    for (const n of visibleNodes) map.set(n.id, n);
    return map;
  }, [visibleNodes]);

  const ascStartNodeId = useMemo(
    () => getAscendancyStartNodeId(tree, build.ascendancyId),
    [tree, build.ascendancyId],
  );
  const secondaryAscStartNodeId = useMemo(
    () => (build.game === 'poe1' ? getAscendancyStartNodeId(tree, build.secondaryAscendancyId) : undefined),
    [build.game, tree, build.secondaryAscendancyId],
  );

  const ascendancyCenter = useMemo(() => {
    if (build.game === 'poe2' && isOfficialFull) {
      const ascCount = ascTreeKey
        ? visibleNodes.filter((n) => n.ascendancyId && n.ascendancyId.toLowerCase() === ascTreeKey).length
        : 0;
      return { x: 0, y: 0, radius: 1355, count: ascCount };
    }
    if (!ascTreeKey) return null;
    const ascNodes = visibleNodes.filter(
      (n) => n.ascendancyId && n.ascendancyId.toLowerCase() === ascTreeKey,
    );
    if (ascNodes.length === 0) return null;
    let sumX = 0;
    let sumY = 0;
    for (const n of ascNodes) {
      sumX += n.x;
      sumY += n.y;
    }
    const cx = sumX / ascNodes.length;
    const cy = sumY / ascNodes.length;
    let maxDist = 300;
    for (const n of ascNodes) {
      const d = Math.hypot(n.x - cx, n.y - cy);
      if (d > maxDist) maxDist = d;
    }
    return { x: cx, y: cy, radius: maxDist + 180, count: ascNodes.length };
  }, [visibleNodes, build.game, isOfficialFull, ascTreeKey]);

  const secondaryAscendancyCenter = useMemo(() => {
    if (build.game !== 'poe1' || !secondaryAscTreeKey) return null;
    const secNodes = visibleNodes.filter(
      (n) => n.ascendancyId && n.ascendancyId.toLowerCase() === secondaryAscTreeKey,
    );
    if (secNodes.length === 0) return null;
    let sumX = 0;
    let sumY = 0;
    for (const n of secNodes) {
      sumX += n.x;
      sumY += n.y;
    }
    const cx = sumX / secNodes.length;
    const cy = sumY / secNodes.length;
    let maxDist = 260;
    for (const n of secNodes) {
      const d = Math.hypot(n.x - cx, n.y - cy);
      if (d > maxDist) maxDist = d;
    }
    return { x: cx, y: cy, radius: maxDist + 180, count: secNodes.length };
  }, [visibleNodes, build.game, secondaryAscTreeKey]);

  // Synthesize PoE 1 Cluster Jewel sub-graphs recursively (Large -> Medium -> Small) with exact PoB 1 proxy geometry
  const clusterSubGraphs = useMemo(
    () => synthesizePoE1ClusterSubgraphs(build, tree, isOfficialFull),
    [build, tree, isOfficialFull],
  );

  const freeNodeCostPill = (node: PassiveNode) => {
    const isWeaponSetPaint =
      build.game === 'poe2' &&
      (treePaintMode === 'set1' || treePaintMode === 'set2' || treePaintMode === 'set3');
    const isBlockedGlobalInWeaponSet =
      isWeaponSetPaint &&
      !sharedSet.has(node.id) &&
      !set1Set.has(node.id) &&
      !set2Set.has(node.id) &&
      !set3Set.has(node.id) &&
      !node.ascendancyId &&
      (node.kind === 'keystone' || node.kind === 'jewel');
    if (isBlockedGlobalInWeaponSet) {
      return (
        <div
          data-testid="poe2-weapon-set-global-hint"
          className="mb-1.5 inline-flex items-center gap-1 rounded border border-amber-400/45 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200 max-w-full truncate"
        >
          {uiText(
            locale,
            '基石与珠宝插槽仅限通用天赋点分配',
            'Keystones & Jewel Sockets require Shared points',
            '關鍵天賦與珠寶插槽僅限共用天賦點配置',
          )}
        </div>
      );
    }
    if (node.isFreeAllocate) {
      return (
        <div
          data-testid="poe2-free-node-badge"
          className="mb-1.5 inline-flex flex-wrap items-center gap-1 rounded border border-emerald-400/45 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-200 max-w-full"
        >
          {uiText(
            locale,
            '免费配置 · 不消耗天赋点',
            'Free Allocation · 0 pts',
            '免費配置 · 不消耗天賦點',
          )}
          {node.isOnlyWeaponSet && (
            <span data-testid="poe2-weapon-set-only-hint" className={isWeaponSetPaint ? '' : 'text-amber-200'}>
              {uiText(locale, '仅限武器组分配', 'Weapon sets only', '僅限武器組配置')}
            </span>
          )}
        </div>
      );
    }
    if (node.isMultipleChoiceOption) {
      return (
        <div
          data-testid="poe2-free-choice-badge"
          className="mb-1.5 inline-flex items-center gap-1 rounded border border-emerald-400/45 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-200 max-w-full truncate"
        >
          {uiText(
            locale,
            '多选一免费 · 不消耗升华点',
            'Free Choice · 0 Asc pts',
            '多選一免費 · 不消耗昇華點',
          )}
        </div>
      );
    }
    return null;
  };

  const coordMetrics = useMemo(
    () => computeDuplicateVisibleCoordMetrics(visibleNodes, ascendancyCenter),
    [visibleNodes, ascendancyCenter],
  );
  const ascNodeCount = useMemo(() => visibleNodes.filter(n => n.ascendancyId).length, [visibleNodes]);
  const attributeNodeIds = useMemo(() => precomputePoe2AnyAttributeNodeIds(visibleNodes, build.game), [visibleNodes, build.game]);

  const timelessAnnotatedCount = timelessAnnotations.size;
  const sampleTimelessNodeId = timelessAnnotations.keys().next().value ?? null;

  // Expose geometry once per tree change. The camera stays live even between React commits.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    (window as unknown as Record<string, unknown>).__WEBPOB_TREE_METRICS__ = {
      game: build.game,
      classId: build.classId,
      ascendancyId: build.ascendancyId,
      secondaryAscendancyId: build.secondaryAscendancyId ?? '',
      visibleNodeCount: visibleNodes.length,
      ...coordMetrics,
      ascNodeCount,
      ascOffset,
      secondaryAscendancyCenter,
      camera: cameraMetrics(cameraRef.current),
      timelessAnnotatedCount,
      sampleTimelessNodeId,
      getVisibleNodeInfo: (nodeId: number) => {
        const n = visibleNodes.find((item) => item.id === nodeId);
        return n
          ? {
              id: n.id,
              en: n.name.en,
              zh: n.name.zh,
              zhTw: n.name.zhTw ?? null,
              stats: n.stats,
              statsZh: n.statsZh ?? null,
            }
          : null;
      },
      inspectNode: (nodeId: number | null) => {
        setHoveredNodeId(nodeId);
        setMobileInspectedNodeId(nodeId);
      },
      centerOnNode: (nodeId: number) => {
        const n = visibleNodes.find((item) => item.id === nodeId);
        if (!n) return false;
        const targetZoom = isOfficialFull ? 0.25 : 1.0;
        settleCamera({ x: -n.x * targetZoom, y: -n.y * targetZoom, zoom: targetZoom });
        return true;
      },
      getNodeClientPos: (nodeId: number) => {
        const n = visibleNodes.find((item) => item.id === nodeId);
        const canvas = canvasRef.current;
        if (!n || !canvas) return null;
        const rect = measureViewport();
        if (!rect) return null;
        const camera = cameraRef.current;
        const cx = rect.width / 2;
        const cy = rect.height / 2;
        return {
          x: rect.left + cx + camera.x + n.x * camera.zoom,
          y: rect.top + cy + camera.y + n.y * camera.zoom,
        };
      },
    };
  }, [
    build.game,
    build.classId,
    build.ascendancyId,
    build.secondaryAscendancyId,
    visibleNodes,
    ascOffset,
    secondaryAscendancyCenter,
    timelessAnnotatedCount,
    sampleTimelessNodeId,
    coordMetrics,
    ascNodeCount,
    measureViewport,
    settleCamera,
    isOfficialFull,
  ]);

  const bloodlineDef = useMemo(
    () => (build.game === 'poe1' ? getBloodlineById(build.secondaryAscendancyId) : undefined),
    [build.game, build.secondaryAscendancyId],
  );

  const bloodlineAllocatedCount = useMemo(() => {
    if (!secondaryAscTreeKey) return 0;
    let count = 0;
    for (const id of build.tree.allocatedNodeIds) {
      if (id === secondaryAscStartNodeId) continue;
      const n = tree.nodes[id];
      if (n?.ascendancyId && n.ascendancyId.toLowerCase() === secondaryAscTreeKey) {
        count++;
      }
    }
    return count;
  }, [build.tree.allocatedNodeIds, secondaryAscTreeKey, secondaryAscStartNodeId, tree]);

  // Expose live Canvas cluster geometry & binding invariants for deterministic browser E2E verification
  useEffect(() => {
    if (typeof window === 'undefined') return;
    (window as unknown as Record<string, unknown>).__WEBPOB_CLUSTER_METRICS__ =
      computeClusterGeometryMetrics(clusterSubGraphs, visibleNodes, build, isOfficialFull);
  }, [clusterSubGraphs, visibleNodes, build, isOfficialFull]);

  const clusterNodeById = useMemo(() => {
    const map = new Map<number, VisualClusterNode>();
    for (const sg of clusterSubGraphs) {
      for (const cn of sg.nodes) {
        map.set(cn.id, cn);
      }
    }
    return map;
  }, [clusterSubGraphs]);

  // Build spatial hash grid for O(1) hover & click hit-testing across 4,500+ nodes
  const spatialGrid = useMemo(() => {
    const grid = new Map<string, PassiveNode[]>();
    for (const node of visibleNodes) {
      const cx = Math.floor(node.x / SPATIAL_CELL_SIZE);
      const cy = Math.floor(node.y / SPATIAL_CELL_SIZE);
      const key = `${cx},${cy}`;
      let bucket = grid.get(key);
      if (!bucket) {
        bucket = [];
        grid.set(key, bucket);
      }
      bucket.push(node);
    }
    return grid;
  }, [visibleNodes]);

  // Deduplicate connections before batching so hidden connectors never enter a path.
  const edgeList = useMemo(() => {
    const seen = new Set<string>();
    const edges: TreeRenderEdge[] = [];
    const groups = tree.groups ?? {};

    for (const a of visibleNodes) {
      for (const bId of a.adjacent) {
        const b = visibleNodeMap.get(bId);
        if (!b || !isPassiveTreeConnectionVisible(a, b)) continue;
        const key = a.id < bId ? `${a.id}-${bId}` : `${bId}-${a.id}`;
        if (seen.has(key)) continue;
        seen.add(key);

        let arc: TreeRenderEdge['arc'] = null;
        if (
          a.group !== undefined &&
          a.group === b.group &&
          a.orbit !== undefined &&
          a.orbit > 0 &&
          a.orbit === b.orbit &&
          a.orbitRadius &&
          groups[a.group]
        ) {
          const g = groups[a.group]!;
          const isAscGroup = Boolean(a.ascendancyId && b.ascendancyId);
          const cx = g.x + (isAscGroup ? ascOffset.dx : 0);
          const cy = g.y + (isAscGroup ? ascOffset.dy : 0);
          const r = a.orbitRadius;
          const angA = Math.atan2(a.y - cy, a.x - cx);
          const angB = Math.atan2(b.y - cy, b.x - cx);
          let diff = angB - angA;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          // Draw curved arc only if span is <= 180 deg
          if (Math.abs(diff) < Math.PI - 0.05) {
            arc = { cx, cy, radius: r, startAngle: angA, endAngle: angB, anticlockwise: diff < 0 };
          }
        }
        edges.push({ a, b, arc, isAscEdge: Boolean(a.ascendancyId && b.ascendancyId) });
      }
    }
    return edges;
  }, [visibleNodes, visibleNodeMap, tree, ascOffset]);

  const sharedSet = useMemo(
    () => new Set(build.tree.allocatedNodeIds.map((id) => resolveCanonicalPassiveNodeId(tree, id))),
    [build.tree.allocatedNodeIds, tree],
  );
  const set1Set = useMemo(
    () => new Set(build.tree.weaponSet1NodeIds.map((id) => resolveCanonicalPassiveNodeId(tree, id))),
    [build.tree.weaponSet1NodeIds, tree],
  );
  const set2Set = useMemo(
    () => new Set(build.tree.weaponSet2NodeIds.map((id) => resolveCanonicalPassiveNodeId(tree, id))),
    [build.tree.weaponSet2NodeIds, tree],
  );
  const set3Set = useMemo(
    () => new Set((build.tree.weaponSet3NodeIds ?? []).map((id) => resolveCanonicalPassiveNodeId(tree, id))),
    [build.tree.weaponSet3NodeIds, tree],
  );

  const activeAlternateGrants = useMemo(() => resolveActiveAlternateClassStarts(build, tree), [build, tree]);
  const activeAlternateStartSet = useMemo(() => new Set(activeAlternateGrants.map(g => g.startNodeId)), [activeAlternateGrants]);

  // Nodes directly adjacent to any allocated passive or unlocked starting point.
  const classStartNodeId = useMemo(
    () => tree.classStartNodeIds[build.classId],
    [tree, build.classId],
  );
  const allocatedWithSharedRootSet = useMemo(() => {
    const roots = new Set([...sharedSet, ...activeAlternateStartSet]);
    for (const id of [classStartNodeId, ascStartNodeId, secondaryAscStartNodeId]) {
      if (id !== undefined) roots.add(id);
    }
    return roots;
  }, [sharedSet, activeAlternateStartSet, classStartNodeId, ascStartNodeId, secondaryAscStartNodeId]);

  const isPoe2 = build.game === 'poe2';
  const { activeWeaponSet } = build;
  const { poe2SocketThemeById, timelessOwnerByNode } = useMemo(() => {
    const socketThemes = new Map<number, Poe2TimelessVisualTheme>();
    const nodeOwners = new Map<number, { ownerSocketId: number; theme: Poe2TimelessVisualTheme }>();
    if (!isPoe2) return { poe2SocketThemeById: socketThemes, timelessOwnerByNode: nodeOwners };
    for (const ctx of [...poe2Contexts].sort((a, b) => a.socketNodeId - b.socketNodeId)) {
      const theme = resolvePoe2TimelessVisualTheme(ctx.parsed.jewelType);
      if (!theme) continue;
      socketThemes.set(ctx.socketNodeId, theme);
      if (!nodeOwners.has(ctx.socketNodeId)) {
        nodeOwners.set(ctx.socketNodeId, { ownerSocketId: ctx.socketNodeId, theme });
      }
      for (const node of ctx.nodesInRadius) {
        if (!nodeOwners.has(node.id)) {
          nodeOwners.set(node.id, { ownerSocketId: ctx.socketNodeId, theme });
        }
      }
    }
    if (poe2FinderTarget !== null && poe2FinderPreview) {
      const previewTheme: Poe2TimelessVisualTheme = poe2FinderPreview.jewelKey === 'undyingHate' ? 'abyss' : 'kalguur';
      socketThemes.set(poe2FinderPreview.socketNodeId, previewTheme);
      if (!nodeOwners.has(poe2FinderPreview.socketNodeId)) {
        nodeOwners.set(poe2FinderPreview.socketNodeId, { ownerSocketId: poe2FinderPreview.socketNodeId, theme: previewTheme });
      }
    }
    return { poe2SocketThemeById: socketThemes, timelessOwnerByNode: nodeOwners };
  }, [isPoe2, poe2Contexts, poe2FinderTarget, poe2FinderPreview]);

  const allocatedTribute = useMemo(() => {
    void timelessDataTick;
    void poe2TimelessData;
    if (!isPoe2) return { active: false, total: 0 };
    return computePoe2BuildTribute(
      effectiveTributeBuild,
      tree,
      previewForcedSocketIds ? { forceSocketNodeIds: previewForcedSocketIds } : undefined,
    );
  }, [isPoe2, effectiveTributeBuild, tree, previewForcedSocketIds, timelessDataTick, poe2TimelessData]);

  const edgeBatches = useMemo(() => buildTreeEdgeBatches({
    edges: edgeList, allocatedSet: allocatedWithSharedRootSet,
    set1Set, set2Set, set3Set, activeWeaponSet, isPoe2, timelessOwnerByNode,
  }), [edgeList, allocatedWithSharedRootSet, set1Set, set2Set, set3Set, activeWeaponSet, isPoe2, timelessOwnerByNode]);

  const canAllocateSet = useMemo(() => {
    const out = new Set<number>();
    const allocatedAll = new Set<number>([...sharedSet, ...set1Set, ...set2Set, ...set3Set]);
    const roots = new Set([...allocatedWithSharedRootSet, ...allocatedAll]);
    for (const id of roots) {
      const node = tree.nodes[id];
      if (!node) continue;
      for (const adjId of node.adjacent) {
        const canonical = resolveCanonicalPassiveNodeId(tree, adjId);
        if (treePaintMode === 'shared' && tree.nodes[canonical]?.isOnlyWeaponSet) continue;
        if (!allocatedAll.has(canonical) && tree.nodes[canonical]?.kind !== 'start') out.add(canonical);
      }
    }
    return out;
  }, [sharedSet, set1Set, set2Set, set3Set, tree, treePaintMode, allocatedWithSharedRootSet]);

  // PoE 1 Mastery nodes whose cluster has at least one allocated notable (receive lit "masteryConnected" icon).
  const connectedMasterySet = useMemo(() => {
    const out = new Set<number>();
    if (build.game !== 'poe1') return out;
    const allocatedGroups = new Set<number>();
    for (const id of sharedSet) {
      const node = tree.nodes[id];
      if (node && node.kind === 'notable' && node.group !== undefined) {
        allocatedGroups.add(node.group);
      }
    }
    if (allocatedGroups.size === 0) return out;
    for (const node of visibleNodes) {
      if (node.kind === 'mastery' && node.group !== undefined && allocatedGroups.has(node.group)) {
        out.add(node.id);
      }
    }
    return out;
  }, [build.game, sharedSet, tree, visibleNodes]);

  const centerOnBuild = useCallback(() => {
    settleCamera(
      computeMainTreeCenterCamera({
        tree,
        game: build.game,
        classId: build.classId,
        allocatedNodeIds: build.tree.allocatedNodeIds,
        weaponSet1NodeIds: build.tree.weaponSet1NodeIds,
        weaponSet2NodeIds: build.tree.weaponSet2NodeIds,
        weaponSet3NodeIds: build.tree.weaponSet3NodeIds,
        isOfficialFull,
      }),
    );
  }, [
    settleCamera,
    tree,
    build.classId,
    build.tree.allocatedNodeIds,
    build.tree.weaponSet1NodeIds,
    build.tree.weaponSet2NodeIds,
    build.tree.weaponSet3NodeIds,
    build.game,
    isOfficialFull,
  ]);

  const fitWholeTree = useCallback(() => {
    const container = containerRef.current;
    const w = container?.clientWidth ?? 1000;
    const h = container?.clientHeight ?? 700;
    if (tree.bounds) {
      const spanX = Math.max(1000, tree.bounds.maxX - tree.bounds.minX);
      const spanY = Math.max(1000, tree.bounds.maxY - tree.bounds.minY);
      const zoom = Math.min(w / spanX, h / spanY) * 0.9;
      const midX = (tree.bounds.minX + tree.bounds.maxX) / 2;
      const midY = (tree.bounds.minY + tree.bounds.maxY) / 2;
      settleCamera({ x: -midX * zoom, y: -midY * zoom, zoom });
    } else {
      settleCamera({ x: 0, y: 0, zoom: 0.6 });
    }
  }, [settleCamera, tree]);

  const animateCamera = useCallback((target: TreeCameraState, durationMs = 380) => {
    cancelCameraAnimation();
    cameraAnimRef.current = { start: cameraRef.current, target, startTime: performance.now(), durationMs };
    isZoomInteractingRef.current = true;
    scheduleCanvasDraw();
  }, [cancelCameraAnimation, scheduleCanvasDraw]);

  const zoomAtCenter = (factor: number) => {
    if (activeFinderFocusRef.current) activeFinderFocusRef.current.userMoved = true;
    const current = cameraRef.current;
    settleCamera(computeViewportCenteredZoom(
      current, current.zoom * factor, isOfficialFull ? 0.025 : 0.3, isOfficialFull ? 0.75 : 2.2,
    ));
  };

  const panToNode = useCallback(
    (nodeId: number) => {
      const clusterTarget = clusterNodeById.get(nodeId);
      const target = clusterTarget ?? visibleNodeMap.get(nodeId) ?? tree.nodes[nodeId];
      if (!target) return;
      const targetZoom = isOfficialFull ? 0.28 : 1.1;
      animateCamera({
        x: -target.x * targetZoom,
        y: -target.y * targetZoom,
        zoom: targetZoom,
      });
      setHighlightedNodeId(nodeId);
      if (clusterTarget) {
        setHoveredNodeId(null);
        setHoveredClusterNode(clusterTarget);
      } else {
        setHoveredClusterNode(null);
        setHoveredNodeId(nodeId);
      }
    },
    [clusterNodeById, visibleNodeMap, tree, isOfficialFull, animateCamera],
  );

  // Frame only the player's allocated passives (shared + PoE 2 weapon sets + PoE 1 cluster subgraphs)
  const fitAllocated = useCallback(() => {
    const container = containerRef.current;
    const extraAllocatedCoords: Array<{ x: number; y: number }> = [];
    for (const sg of clusterSubGraphs) {
      for (const cn of sg.nodes) {
        if (cn.allocated) extraAllocatedCoords.push({ x: cn.x, y: cn.y });
      }
    }
    const target = computeAllocatedCamera({
      tree,
      visibleNodeMap,
      game: build.game,
      allocatedNodeIds: build.tree.allocatedNodeIds,
      weaponSet1NodeIds: build.tree.weaponSet1NodeIds,
      weaponSet2NodeIds: build.tree.weaponSet2NodeIds,
      weaponSet3NodeIds: build.tree.weaponSet3NodeIds,
      extraAllocatedCoords,
      secondaryAscStartNodeId,
      bloodlineAllocatedCount,
      viewportWidth: container?.clientWidth ?? 1000,
      viewportHeight: container?.clientHeight ?? 700,
      isOfficialFull,
    });
    if (!target) {
      centerOnBuild();
      return;
    }
    animateCamera(target, 420);
  }, [
    build.tree,
    build.game,
    visibleNodeMap,
    clusterSubGraphs,
    tree,
    secondaryAscStartNodeId,
    bloodlineAllocatedCount,
    isOfficialFull,
    centerOnBuild,
    animateCamera,
  ]);

  const focusAscendancy = useCallback(() => {
    if (!ascendancyCenter) return;
    const container = containerRef.current;
    const minDim = Math.min(container?.clientWidth ?? 900, container?.clientHeight ?? 700);
    const idealZoom = isOfficialFull
      ? Math.max(0.14, Math.min(0.28, (minDim * 0.72) / (ascendancyCenter.radius * 2)))
      : 0.9;
    animateCamera(
      {
        x: -ascendancyCenter.x * idealZoom,
        y: -ascendancyCenter.y * idealZoom,
        zoom: idealZoom,
      },
      380,
    );
  }, [ascendancyCenter, isOfficialFull, animateCamera]);

  // Auto-center whenever game, build, or official tree loads.
  // Always prioritize main passive tree (never drift to unallocated/isolated Bloodline panels).
  // On mobile (< 768px), auto-frame allocated main-tree passives so imported builds are immediately readable.
  const hasAllocatedNodes =
    build.tree.allocatedNodeIds.length > 1 ||
    (build.game === 'poe2' &&
      (build.tree.weaponSet1NodeIds.length > 0 || build.tree.weaponSet2NodeIds.length > 0 || (build.tree.weaponSet3NodeIds?.length ?? 0) > 0));

  const buildFocusContextKey = `${buildSessionEpoch}:${build.game}:${activeTreeSpecIdx}`;

  useEffect(() => {
    const frameKey = `${buildFocusContextKey}:${treeRevision}:${hasAllocatedNodes ? 'alloc' : 'empty'}`;
    if (lastAutoFrameKeyRef.current === frameKey) return;
    lastAutoFrameKeyRef.current = frameKey;

    const container = containerRef.current;
    const isMobileViewport = Boolean(
      (container && container.clientWidth > 0 && container.clientWidth < 768) ||
        (typeof window !== 'undefined' && window.innerWidth < 768),
    );
    if (isMobileViewport && hasAllocatedNodes) {
      const extraAllocatedCoords: Array<{ x: number; y: number }> = [];
      for (const sg of clusterSubGraphs) {
        for (const cn of sg.nodes) {
          if (cn.allocated) extraAllocatedCoords.push({ x: cn.x, y: cn.y });
        }
      }
      const mobileTarget = computeAllocatedCamera({
        tree,
        visibleNodeMap,
        game: build.game,
        allocatedNodeIds: build.tree.allocatedNodeIds,
        weaponSet1NodeIds: build.tree.weaponSet1NodeIds,
        weaponSet2NodeIds: build.tree.weaponSet2NodeIds,
        weaponSet3NodeIds: build.tree.weaponSet3NodeIds,
        extraAllocatedCoords,
        secondaryAscStartNodeId,
        bloodlineAllocatedCount,
        preferMainTreeOnly: true,
        viewportWidth: container?.clientWidth || window.innerWidth || 390,
        viewportHeight: container?.clientHeight || Math.max(400, window.innerHeight - 100),
        isOfficialFull,
        padWorld: isOfficialFull ? 640 : 160,
      });
      if (mobileTarget) {
        settleCamera(mobileTarget);
        return;
      }
    }
    centerOnBuild();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buildFocusContextKey, treeRevision, hasAllocatedNodes]);

  const focusSecondaryAscendancy = useCallback(() => {
    if (!secondaryAscendancyCenter) return;
    const container = containerRef.current;
    const minDim = Math.min(container?.clientWidth ?? 900, container?.clientHeight ?? 700);
    const idealZoom = isOfficialFull
      ? Math.max(0.14, Math.min(0.28, (minDim * 0.72) / (secondaryAscendancyCenter.radius * 2)))
      : 0.9;
    animateCamera(
      {
        x: -secondaryAscendancyCenter.x * idealZoom,
        y: -secondaryAscendancyCenter.y * idealZoom,
        zoom: idealZoom,
      },
      380,
    );
  }, [secondaryAscendancyCenter, isOfficialFull, animateCamera]);

  // Smoothly pan to the Ascendancy / Bloodline medallion ONLY when the user manually switches
  // the selector within the same build/game/spec — never on initial open, import, or build switch.
  useEffect(() => {
    const prevContext = prevBuildContextRef.current;
    const prevAsc = prevAscRef.current;
    const prevSec = prevSecondaryAscRef.current;
    const nextAsc = build.ascendancyId;
    const nextSec = build.secondaryAscendancyId ?? '';

    prevBuildContextRef.current = buildFocusContextKey;
    prevAscRef.current = nextAsc;
    prevSecondaryAscRef.current = nextSec;

    if (shouldAutoPanToAscendancy(prevContext, buildFocusContextKey, prevSec, nextSec)) {
      if (secondaryAscendancyCenter) {
        focusSecondaryAscendancy();
      }
      return;
    }
    if (shouldAutoPanToAscendancy(prevContext, buildFocusContextKey, prevAsc, nextAsc)) {
      if (ascendancyCenter) {
        focusAscendancy();
      }
    }
  }, [
    buildFocusContextKey,
    build.ascendancyId,
    build.secondaryAscendancyId,
    ascendancyCenter,
    secondaryAscendancyCenter,
    focusAscendancy,
    focusSecondaryAscendancy,
  ]);

  // Background Web Worker batch Node Power Heatmap when enabled (debounced & gated on settled build calc)
  useEffect(() => {
    if (!heatmapEnabled) {
      setHeatmapMap(new Map());
      setHeatmapLoading(false);
      return;
    }
    if (!calcReady || dataLoading) {
      return;
    }
    let cancelled = false;
    setHeatmapLoading(true);

    const timerId = window.setTimeout(() => {
      if (cancelled) return;
      // Pick unallocated Notable & Keystone nodes closest to currently allocated nodes (cap 300)
      const allocCoords: Array<{ x: number; y: number }> = [];
      for (const id of build.tree.allocatedNodeIds) {
        const n = tree.nodes[id];
        if (n) allocCoords.push({ x: n.x, y: n.y });
      }
      const candidates = visibleNodes
        .filter((n) => (n.kind === 'notable' || n.kind === 'keystone') && !sharedSet.has(n.id))
        .map((n) => {
          let minDist = Infinity;
          for (const c of allocCoords) {
            const d = Math.hypot(n.x - c.x, n.y - c.y);
            if (d < minDist) minDist = d;
          }
          return { id: n.id, dist: minDist };
        })
        .sort((a, b) => a.dist - b.dist)
        .slice(0, 300)
        .map((c) => c.id);

      computeHeatmapInWorker(build, candidates)
        .then(({ items }) => {
          if (cancelled) return;
          const next = new Map<number, NodePowerHeatItem>();
          for (const it of items) next.set(it.nodeId, it);
          setHeatmapMap(next);
          setHeatmapLoading(false);
        })
        .catch(() => {
          if (!cancelled) setHeatmapLoading(false);
        });
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
    };
  }, [heatmapEnabled, calcReady, dataLoading, build, tree, visibleNodes, sharedSet]);

  const hasActiveSearch = searchQuery.trim().length > 0 || jumpQuery.trim().length > 0;
  const { searchIndex, searchEntryById } = usePassiveSearchIndex(
    hasActiveSearch ? visibleNodes : null, build, searchNodeOverrides, locale, treeRevision,
  );

  const compiledSearch = useMemo(
    () => compilePassiveSearchQuery(searchQuery),
    [searchQuery],
  );

  const matchedSearchList = useMemo(() => {
    void treeRevision;
    void locale;
    return filterPassiveSearchIndex(searchIndex, searchQuery);
  }, [searchIndex, searchQuery, treeRevision, locale]);

  const matchedSearchIds = useMemo(
    () => new Set(matchedSearchList.map((n) => n.id)),
    [matchedSearchList],
  );

  const measureDockedDrawerEdgePx = useCallback((fallbackViewportWidth: number) => {
    if (typeof window === 'undefined' || window.innerWidth < 1024) return 0;
    const container = containerRef.current;
    if (container) {
      const cRect = container.getBoundingClientRect();
      const dialog = container.querySelector<HTMLElement>('[data-testid="poe2-timeless-finder-modal"]');
      if (dialog) {
        const dRect = dialog.getBoundingClientRect();
        const edge = Math.round(dRect.right - cRect.left);
        if (edge > 0 && cRect.width - edge >= 120) return edge;
        return 0;
      }
    }
    const isXl = window.innerWidth >= 1280;
    const estimatedWidth = isXl
      ? Math.min(500, Math.max(0, fallbackViewportWidth - 360))
      : Math.min(440, Math.max(0, fallbackViewportWidth - 280));
    return estimatedWidth > 0 ? estimatedWidth + 8 : 0;
  }, []);

  const focusPoe2FinderCanvas = useCallback(
    (nodeId: number, mode: 'socket_radius' | 'node_focus', opts?: { immediate?: boolean }) => {
      const target = visibleNodeMap.get(nodeId) ?? tree.nodes[nodeId];
      if (!target) return;
      const rect = measureViewport();
      const viewportWidth = rect?.width || (typeof window !== 'undefined' ? window.innerWidth : 1200);
      const viewportHeight = rect?.height || (typeof window !== 'undefined' ? window.innerHeight : 800);
      const drawerWidthPx = measureDockedDrawerEdgePx(viewportWidth);
      setDockedDrawerEdgePx(drawerWidthPx);
      const worldRadiusPx = getJewelRadiusPx('Very Large', 'poe2', tree.version);
      const nextCamera = computeDockedTimelessCamera({
        targetX: target.x,
        targetY: target.y,
        viewportWidth,
        viewportHeight,
        drawerWidthPx,
        mode,
        worldRadiusPx,
        isOfficialFull,
      });
      if (opts?.immediate) {
        settleCamera(nextCamera);
      } else {
        animateCamera(nextCamera, 320);
      }
      activeFinderFocusRef.current = { nodeId, mode, userMoved: false };
      setHighlightedNodeId(nodeId);
      if (tooltipLeaveTimerRef.current !== null) {
        window.clearTimeout(tooltipLeaveTimerRef.current);
        tooltipLeaveTimerRef.current = null;
      }
      if (mode === 'node_focus') {
        if (tooltipRef.current) tooltipRef.current.style.visibility = '';
        setHoveredClusterNode(null);
        setHoveredNodeId(nodeId);
        const safeDrawer = Math.max(0, Math.min(drawerWidthPx, Math.max(0, viewportWidth - 120)));
        setMousePos({
          x: Math.round(safeDrawer + (viewportWidth - safeDrawer) / 2),
          y: Math.round(viewportHeight / 2),
        });
      } else {
        setHoveredClusterNode(null);
        setHoveredNodeId(null);
      }
    },
    [visibleNodeMap, tree, measureViewport, measureDockedDrawerEdgePx, isOfficialFull, animateCamera, settleCamera],
  );
  const focusPoe2FinderCanvasRef = useRef(focusPoe2FinderCanvas);
  focusPoe2FinderCanvasRef.current = focusPoe2FinderCanvas;

  // Apply a Calcs jump after initial framing and cluster layout are ready.
  useEffect(() => {
    if (pendingFocusNodeId == null || dataLoading) return;
    if (clusterNodeById.has(pendingFocusNodeId) || tree.nodes[pendingFocusNodeId]) {
      panToNode(pendingFocusNodeId);
      if (window.innerWidth < 768) setMobileInspectedNodeId(pendingFocusNodeId);
    }
    useWebPobStore.setState({ pendingFocusNodeId: null });
  }, [pendingFocusNodeId, dataLoading, clusterNodeById, tree, panToNode]);

  // Apply an ItemsTab -> Tree docked Timeless Jewel Finder handoff once the tree is ready.
  useEffect(() => {
    if (!pendingPoe2TimelessFinder) return;
    if (pendingPoe2TimelessFinder.sessionEpoch !== undefined && pendingPoe2TimelessFinder.sessionEpoch !== buildSessionEpoch) {
      clearPendingPoe2TimelessFinder();
      return;
    }
    if (dataLoading || build.game !== 'poe2') return;
    const handoff = pendingPoe2TimelessFinder;
    setRawPoe2FinderTarget({
      socketNodeId: handoff.socketNodeId,
      initialMode: handoff.initialMode,
      initialJewelKey: handoff.initialJewelKey,
      initialConqueror: handoff.initialConqueror,
      initialScope: handoff.initialScope,
      initialSelectedNodes: handoff.initialSelectedNodes,
      initialExactSeed: handoff.initialExactSeed,
      initialDesecratedOverrides: handoff.initialDesecratedOverrides,
      initialDesecratedPassiveGrants: handoff.initialDesecratedPassiveGrants,
      initialResults: handoff.initialResults,
      initialActiveSeed: handoff.initialActiveSeed,
      initialLastSearchMode: handoff.initialLastSearchMode,
      initialFocusNodeId: handoff.focusNodeId,
      sessionEpoch: buildSessionEpoch,
    });
    clearPendingPoe2TimelessFinder();
  }, [pendingPoe2TimelessFinder, dataLoading, build.game, buildSessionEpoch, clearPendingPoe2TimelessFinder]);

  const jumpToNodeId = useCallback(
    (nodeId: number) => {
      panToNode(nodeId);
    },
    [panToNode],
  );

  const allocatedTreeSet = useMemo(
    () =>
      new Set<number>([
        ...sharedSet,
        ...set1Set,
        ...set2Set,
        ...set3Set,
      ]),
    [sharedSet, set1Set, set2Set, set3Set],
  );

  const jewelNodes = useMemo(() => {
    const nodes = visibleNodes.filter(node => node.kind === 'jewel');
    for (const cn of clusterNodeById.values()) {
      if (cn.kind === 'jewel' && (cn.allocated || cn.socketedItem) && !visibleNodeMap.has(cn.id)) {
        nodes.push({ ...cn, name: { en: cn.name, zh: cn.nameZh ?? cn.name, zhTw: cn.nameZhTw }, adjacent: [] });
      }
    }
    return nodes;
  }, [visibleNodes, visibleNodeMap, clusterNodeById]);

  const jewelCounts = useMemo(() => {
    let occupied = 0, allocated = 0;
    for (const { id } of jewelNodes) {
      if (allocatedTreeSet.has(id) || clusterNodeById.get(id)?.allocated) allocated++;
      if (build.tree.socketedJewels?.[id]) occupied++;
    }
    return { occupied, allocated };
  }, [jewelNodes, allocatedTreeSet, clusterNodeById, build.tree.socketedJewels]);

  // Only traverse the graph when the socket list is open, and reuse it while typing.
  const jewelRows = useMemo(() => {
    const rows = new Map<number, ReturnType<typeof treeJewelRow>>();
    if (jumpDrawerOpen && jumpFilter === 'jewel') {
      for (const node of jewelNodes) {
        const allocated = allocatedTreeSet.has(node.id) || Boolean(clusterNodeById.get(node.id)?.allocated);
        rows.set(node.id, treeJewelRow(build, tree, node, allocated, locale));
      }
    }
    return rows;
  }, [jumpDrawerOpen, jumpFilter, jewelNodes, allocatedTreeSet, clusterNodeById, build, tree, locale, treeRevision]);

  const jumpDrawerNodes = useMemo(() => {
    void treeRevision;
    const compiledJump = compilePassiveSearchQuery(jumpQuery);
    if (jumpFilter === 'jewel') {
      return [...jewelRows.values()].filter(row => {
        const entry = searchEntryById.get(row.node.id);
        return matchesTreeJewelRow(row, compiledJump) || (entry && matchesCompiledPassiveSearch(entry, compiledJump));
      }).sort(compareTreeJewelRows).map(row => row.node);
    }
    const pool = visibleNodes.filter((node) => {
      if (jumpFilter === 'keystone') return node.kind === 'keystone';
      return (
        (node.kind === 'notable' || node.kind === 'keystone') && allocatedTreeSet.has(node.id)
      );
    });
    const filtered =
      compiledJump.mode !== 'empty'
        ? pool.filter((node) => {
            const entry = searchEntryById.get(node.id);
            return entry ? matchesCompiledPassiveSearch(entry, compiledJump) : false;
          })
        : pool;
    return filtered
      .slice()
      .sort((a, b) => {
        const aAlloc = allocatedTreeSet.has(a.id) ? 0 : 1;
        const bAlloc = allocatedTreeSet.has(b.id) ? 0 : 1;
        if (aAlloc !== bAlloc) return aAlloc - bAlloc;
        return localizeText(a.name, locale).localeCompare(localizeText(b.name, locale));
      })
      .slice(0, 120);
  }, [jewelRows, visibleNodes, jumpFilter, jumpQuery, allocatedTreeSet, searchEntryById, locale, treeRevision]);

  const allocatedSummary = useMemo(() => {
    const allocatedNodes = [...allocatedTreeSet]
      .map((id) => {
        const visible = visibleNodeMap.get(id);
        if (visible) return visible;
        const raw = tree.nodes[id];
        return raw ? resolvePassiveNodeForClass(raw, build.game, build.classId, build.ascendancyId) : undefined;
      })
      .filter((node): node is PassiveNode => Boolean(node));

    const keystones = allocatedNodes.filter((node) => node.kind === 'keystone');
    const ascendancyNotables = allocatedNodes.filter(
      (node) => node.kind === 'notable' && Boolean(node.ascendancyId),
    );
    const notables = allocatedNodes.filter(
      (node) => node.kind === 'notable' && !node.ascendancyId,
    );
    const jewelSockets = allocatedNodes.filter((node) => node.kind === 'jewel');
    const masteries = allocatedNodes.filter((node) => node.kind === 'mastery');
    const smallPassives = allocatedNodes.filter((node) => node.kind === 'small');

    const byName = (a: PassiveNode, b: PassiveNode) =>
      localizeText(a.name, locale).localeCompare(localizeText(b.name, locale));
    keystones.sort(byName);
    ascendancyNotables.sort(byName);
    notables.sort(byName);
    masteries.sort(byName);

    const modifierCounts = new Map<string, number>();
    const addLine = (line: string, alreadyLocalized = false) => {
      const localized = (
        alreadyLocalized && /[\u4e00-\u9fff]/.test(line)
          ? line.replace(/\[(?:[^|\]\r\n]+\|)?([^\]\r\n]+)\]/g, '$1')
          : localizeStatLine(line, locale, build.game)
      ).trim();
      if (!localized) return;
      modifierCounts.set(localized, (modifierCounts.get(localized) ?? 0) + 1);
    };
    for (const node of allocatedNodes) {
      const choice = build.tree.attributeOverrides?.[node.id];
      if (choice && isPoe2SelectableAttributeNode(node, build.game) && timelessAnnotations.get(node.id)?.mode !== 'replace' && !activeNodeOverrides?.[node.id]) {
        for (const stat of formatPoe2ChosenAttributeDisplay(node, choice, locale).stats) addLine(stat, true);
        continue;
      }
      if (node.kind === 'mastery') {
        const chosen = build.tree.masteryEffects[node.id];
        if (chosen) {
          for (const line of formatPassiveNodeDisplayStats(node, locale, build.game, chosen)) addLine(line, true);
        }
        continue;
      }
      if (locale === 'zh-TW' && node.statsZhTw && node.statsZhTw.length > 0) {
        for (const stat of node.statsZhTw) addLine(stat, true);
      } else if (locale === 'zh-TW' && node.statsZh && node.statsZh.length > 0) {
        for (const stat of node.statsZh) addLine(toTraditionalZh(stat), true);
      } else if (locale === 'zh-CN' && node.statsZh && node.statsZh.length > 0) {
        for (const stat of node.statsZh) addLine(stat, true);
      } else {
        for (const stat of node.stats) addLine(stat);
      }
    }
    const modifiers = [...modifierCounts.entries()]
      .map(([line, count]) => ({ line, count }))
      .sort((a, b) => b.count - a.count || a.line.localeCompare(b.line));

    return {
      allocatedNodes,
      keystones,
      ascendancyNotables,
      notables,
      jewelSockets,
      masteries,
      smallPassives,
      modifiers,
    };
  }, [
    allocatedTreeSet,
    build.tree.attributeOverrides,
    activeNodeOverrides,
    timelessAnnotations,
    visibleNodeMap,
    tree.nodes,
    build.game,
    build.classId,
    build.ascendancyId,
    build.tree.masteryEffects,
    locale,
  ]);

  const copyAllocatedSummary = useCallback(async () => {
    const sections: string[] = [];
    if (allocatedSummary.keystones.length > 0) {
      sections.push(
        `${uiText(locale, '基石', 'Keystones', '關鍵天賦')}:\n${allocatedSummary.keystones
          .map((node) => `- ${localizeText(node.name, locale)}`)
          .join('\n')}`,
      );
    }
    const notables = [...allocatedSummary.ascendancyNotables, ...allocatedSummary.notables];
    if (notables.length > 0) {
      sections.push(
        `${uiText(locale, '大点', 'Notables', '核心天賦')}:\n${notables
          .map((node) => `- ${localizeText(node.name, locale)}`)
          .join('\n')}`,
      );
    }
    if (allocatedSummary.masteries.length > 0) {
      sections.push(
        `${uiText(locale, '专精', 'Masteries')}:\n${allocatedSummary.masteries
          .map((node) => {
            const chosen = build.tree.masteryEffects[node.id];
            return `- ${localizeText(node.name, locale)}${chosen ? `: ${formatPassiveNodeDisplayStats(node, locale, build.game, chosen).join(' / ')}` : ''}`;
          })
          .join('\n')}`,
      );
    }
    const text =
      sections.join('\n\n') ||
      (uiText(locale, '尚未分配任何天赋', 'No passives allocated yet'));
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement('textarea');
        area.value = text;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        document.body.removeChild(area);
      }
      setAllocatedCopied(true);
      window.setTimeout(() => setAllocatedCopied(false), 1500);
    } catch {
      // Clipboard unavailable; leave the button state unchanged.
    }
  }, [allocatedSummary, build.tree.masteryEffects, build.game, locale]);

  const topPowerNodes = useMemo(() => {
    if (!heatmapEnabled || heatmapMap.size === 0) return [];
    const items = [...heatmapMap.values()]
      .map((item) => {
        const visible = visibleNodeMap.get(item.nodeId);
        if (visible) return { item, node: visible };
        const raw = tree.nodes[item.nodeId];
        return {
          item,
          node: raw ? resolvePassiveNodeForClass(raw, build.game, build.classId, build.ascendancyId) : undefined,
        };
      })
      .filter((x): x is { item: NodePowerHeatItem; node: PassiveNode } => Boolean(x.node));
    items.sort((a, b) => {
      if (heatmapSort === 'dpsPerPoint') return b.item.dpsPerPoint - a.item.dpsPerPoint || b.item.dpsDeltaPct - a.item.dpsDeltaPct;
      if (heatmapSort === 'dps') return b.item.dpsDeltaPct - a.item.dpsDeltaPct;
      if (heatmapSort === 'ehpPerPoint') return b.item.ehpPerPoint - a.item.ehpPerPoint || b.item.ehpDeltaPct - a.item.ehpDeltaPct;
      return b.item.ehpDeltaPct - a.item.ehpDeltaPct;
    });
    return items.slice(0, 12);
  }, [heatmapEnabled, heatmapMap, heatmapSort, visibleNodeMap, tree, build.game, build.classId, build.ascendancyId]);

  const jumpToSearchMatch = (nextIndex: number) => {
    if (matchedSearchList.length === 0) return;
    const idx = ((nextIndex % matchedSearchList.length) + matchedSearchList.length) % matchedSearchList.length;
    setSearchIdx(idx);
    const target = matchedSearchList[idx]!;
    const targetZoom = isOfficialFull ? 0.22 : 1.0;
    settleCamera({ x: -target.x * targetZoom, y: -target.y * targetZoom, zoom: targetZoom });
  };

  const allocatedSet = isPoe2 ? allocatedTreeSet : sharedSet;
  const precomputedJumpSet = useMemo(
    () => buildJumpAuthorizedNodeSet(build, tree, allocatedSet),
    [build, tree, allocatedSet],
  );
  // Ignore hover while moving, even if a data update triggers a render mid-gesture.
  const previewSuspended = dragRef.current.moved || isZoomInteractingRef.current;
  const previewPathSet = useMemo(() => {
    if (previewSuspended || hoveredNodeId === null) return new Set<number>();
    const hovered = tree.nodes[hoveredNodeId];
    if (!hovered || hovered.kind === 'mastery' || hovered.kind === 'start' || isUnallocatablePlaceholderNode(hovered)) {
      return new Set<number>();
    }
    const isWeaponSetPaint =
      build.game === 'poe2' &&
      (treePaintMode === 'set1' || treePaintMode === 'set2' || treePaintMode === 'set3') &&
      (!hovered.ascendancyId || hovered.isOnlyWeaponSet);
    if (hovered.isOnlyWeaponSet && !isWeaponSetPaint) return new Set<number>();
    if (isWeaponSetPaint && !sharedSet.has(hoveredNodeId) && isWeaponSetDisallowedNode(hovered)) {
      return new Set<number>();
    }
    const baseAllocated =
      build.game === 'poe2' && treePaintMode === 'set1'
        ? new Set([...sharedSet, ...set1Set])
        : build.game === 'poe2' && treePaintMode === 'set2'
          ? new Set([...sharedSet, ...set2Set])
          : build.game === 'poe2' && treePaintMode === 'set3'
            ? new Set([...sharedSet, ...set3Set])
            : new Set(sharedSet);
    for (const id of resolveActiveAlternateClassStartIds(build, tree, {
      mode: build.game === 'poe2' ? (treePaintMode === 'set1' ? 1 : treePaintMode === 'set2' ? 2 : treePaintMode === 'set3' ? 3 : 0) : 'all',
    })) baseAllocated.add(id);
    if (hovered.ascendancyId) {
      const targetStart = isBloodlineAscendancyId(hovered.ascendancyId)
        ? secondaryAscStartNodeId
        : ascStartNodeId;
      if (targetStart) {
        baseAllocated.add(targetStart);
      }
    }
    if (baseAllocated.has(hoveredNodeId)) return new Set<number>();
    if (precomputedJumpSet.has(hoveredNodeId)) {
      return new Set([hoveredNodeId]);
    }
    const path = findShortestPathToNode(
      tree,
      new Set(resolvePassiveUnlockSet(tree, baseAllocated, build.tree.masteryEffects, build.ascendancyId)),
      hoveredNodeId,
      isWeaponSetPaint ? { forbidUnallocatedGlobalNodes: true } : undefined,
    );
    if (path.length === 0 && canAllocateDisconnectedNode(build, tree, hoveredNodeId, allocatedSet, { graphUnreachable: true, precomputedJumpSet })) {
      return new Set([hoveredNodeId]);
    }
    return new Set(path);
  }, [hoveredNodeId, previewSuspended, allocatedSet, precomputedJumpSet, build, treePaintMode, sharedSet, set1Set, set2Set, set3Set, ascStartNodeId, secondaryAscStartNodeId, tree]);

  const previewEdges = useMemo(() => {
    if (!previewPathSet.size) return [];
    const touchesPath = (id: number) => previewPathSet.has(id) || allocatedWithSharedRootSet.has(id) || allocatedTreeSet.has(id);
    return edgeList.filter(({ a, b }) =>
      (previewPathSet.has(a.id) || previewPathSet.has(b.id)) && touchesPath(a.id) && touchesPath(b.id) &&
      !(a.kind === 'start' && b.kind === 'start'));
  }, [edgeList, previewPathSet, allocatedWithSharedRootSet, allocatedTreeSet]);

  const comparisonEdges = useMemo(() => {
    if (!treeCompareEnabled || !effectiveCompareSpec) return [];
    const current = collectCanonicalSpecNodeSet(build.tree, tree);
    const baseline = collectCanonicalSpecNodeSet(effectiveCompareSpec, tree);
    for (const id of [classStartNodeId, ascStartNodeId, secondaryAscStartNodeId]) {
      if (id !== undefined) {
        current.add(id);
        baseline.add(id);
      }
    }
    return edgeList.flatMap(edge => {
      const a = edge.a.id, b = edge.b.id;
      const added = current.has(a) && current.has(b) && (diffAddedSet.has(a) || diffAddedSet.has(b));
      const removed = baseline.has(a) && baseline.has(b) && (diffRemovedSet.has(a) || diffRemovedSet.has(b));
      return added || removed ? [{ edge, added }] : [];
    });
  }, [edgeList, treeCompareEnabled, effectiveCompareSpec, build.tree, tree, classStartNodeId,
    ascStartNodeId, secondaryAscStartNodeId, diffAddedSet, diffRemovedSet]);

  const jewelRings = useMemo(() => {
    const activeSet = build.game === 'poe2'
      ? new Set([...sharedSet, ...getWeaponSetNodeIds(build.tree, build.activeWeaponSet).map(id => resolveCanonicalPassiveNodeId(tree, id))])
      : sharedSet;
    const entries = Object.entries(build.tree.socketedJewels ?? {}).flatMap(([id, itemId]) => {
      const nodeId = Number(id), socket = tree.nodes[nodeId], item = build.items[itemId];
      if (!socket || !item || !activeSet.has(nodeId)) return [];
      if (build.game === 'poe2' && !contextForSocket(nodeId) && parseTimelessJewel(item, 'poe2')) return [];
      const spec = resolveJewelRadiusSpec(item, build.game, tree, socket, activeSet);
      return spec ? [{ ...spec, nodeId, socket }] : [];
    });
    if (build.game === 'poe2') {
      const effectiveAll = new Set([...sharedSet, ...set1Set, ...set2Set, ...set3Set]);
      for (const ring of resolveEntwinedRealitiesRings(build, tree, effectiveAll)) {
        const ks = tree.nodes[ring.nodeId];
        if (ks) entries.push({ ...ring, socket: ks });
      }
    }
    if (pickerPreview && jewelModalNodeId !== null) {
      const socket = tree.nodes[jewelModalNodeId];
      const spec = resolveJewelRadiusSpec(pickerPreview, build.game, tree, socket, activeSet);
      if (socket && spec) entries.push({ ...spec, nodeId: jewelModalNodeId, socket });
    }
    if (build.game === 'poe2' && poe2FinderTarget !== null && poe2FinderPreview) {
      const previewRing = resolvePoe2TimelessPreviewRing(tree, poe2FinderPreview);
      if (previewRing) {
        const filtered = entries.filter(entry => entry.nodeId !== previewRing.nodeId);
        filtered.push({
          nodeId: previewRing.nodeId,
          socket: previewRing.socket,
          centerX: previewRing.socket.x,
          centerY: previewRing.socket.y,
          outerRadius: previewRing.radius,
          color: previewRing.color,
          timelessTheme: previewRing.timelessTheme,
          label: previewRing.label,
          affectedNodeIds: [...poe2FinderPreview.targetNodeIds],
        });
        return filtered;
      }
    }
    return entries;
  }, [build, tree, sharedSet, set1Set, set2Set, set3Set, pickerPreview, jewelModalNodeId, poe2Contexts, poe2FinderTarget, poe2FinderPreview]);

  // Live Node Power Delta calculation on hover (computed in background Web Worker to keep Canvas 60fps)
  const [hoveredPower, setHoveredPower] = useState<NodePowerDelta | null>(null);
  useEffect(() => {
    if (hoveredNodeId === null) {
      setHoveredPower(null);
      return;
    }
    if (!calcReady || dataLoading) {
      return;
    }
    const node = tree.nodes[hoveredNodeId];
    if (!node || node.kind === 'start' || node.kind === 'mastery') {
      setHoveredPower(null);
      return;
    }
    let cancelled = false;
    setHoveredPower((prev) => (prev?.nodeId === hoveredNodeId ? prev : null));
    const timerId = window.setTimeout(() => {
      void computeNodePowerInWorker(build, hoveredNodeId, locale)
        .then((delta) => {
          if (!cancelled) setHoveredPower(delta);
        })
        .catch(() => {
          if (!cancelled) setHoveredPower(null);
        });
    }, HOVER_NODE_POWER_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
    };
  }, [hoveredNodeId, calcReady, dataLoading, tree, build, locale]);

  const hoverPathNodeCount = useMemo(() => {
    let cost = 0;
    for (const id of previewPathSet) {
      const n = tree.nodes[id];
      if (!n || n.kind === 'start' || n.isFreeAllocate || (n.ascendancyId && n.isMultipleChoiceOption)) continue;
      cost++;
    }
    return cost;
  }, [previewPathSet, tree]);
  const hoverEhpDeltaPct =
    hoveredPower && calc.defence.effectiveHitPool > 0
      ? (hoveredPower.ehpDelta / calc.defence.effectiveHitPool) * 100
      : 0;
  const hoverDpsPerPoint =
    hoveredPower && hoverPathNodeCount > 1 ? hoveredPower.dpsDeltaPct / hoverPathNodeCount : null;
  const hoverEhpPerPoint =
    hoveredPower && hoverPathNodeCount > 1 ? hoverEhpDeltaPct / hoverPathNodeCount : null;
  const isHighEfficiencyHover = hoverDpsPerPoint !== null && hoverDpsPerPoint >= 2;

  const screenToWorld = useCallback((sx: number, sy: number) => {
    const rect = viewportRef.current ?? measureViewport();
    if (!rect) return { x: 0, y: 0 };
    const camera = cameraRef.current;
    return {
      x: (sx - rect.width / 2 - camera.x) / camera.zoom,
      y: (sy - rect.height / 2 - camera.y) / camera.zoom,
    };
  }, [measureViewport]);

  const { localizedClassName, localizedAscendancyName } = useMemo(() => {
    const classDef = getClassesForGame(build.game).find((c) => c.id === build.classId);
    const ascDef =
      build.ascendancyId && build.ascendancyId !== 'None'
        ? classDef?.ascendancies.find((a) => a.id === build.ascendancyId)
        : undefined;
    return {
      localizedClassName: classDef ? localizeText(classDef.name, locale) : build.classId,
      localizedAscendancyName:
        build.ascendancyId && build.ascendancyId !== 'None'
          ? ascDef
            ? localizeText(ascDef.name, locale)
            : build.ascendancyId
          : '',
    };
  }, [build.game, build.classId, build.ascendancyId, locale]);

  const clusterPickerOpen = jewelModalNodeId !== null && jewelModalTab === 'cluster' && build.game === 'poe1';
  const clusterNotables = useMemo(() => {
    if (!clusterPickerOpen) return [];
    return getAllClusterNotables().map(n => formatClusterNotable(n, locale));
  }, [clusterPickerOpen, locale, treeRevision]);
  const clusterQuery = clusterNotableSearch.trim().toLowerCase();

  const exportTreePng = useCallback(() => {
    const srcCanvas = canvasRef.current;
    if (srcCanvas && (isZoomInteractingRef.current || dragRef.current.moved || drawFrameRef.current !== null)) {
      drawCanvasRef.current?.(cameraRef.current, true);
    }
    if (!srcCanvas || srcCanvas.width === 0 || srcCanvas.height === 0) return;
    const out = document.createElement('canvas');
    out.width = srcCanvas.width;
    out.height = srcCanvas.height;
    const ctx = out.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(srcCanvas, 0, 0);

    // Subtle build header watermark overlay (HiDPI aware)
    const dpr = window.devicePixelRatio || 1;
    ctx.save();
    ctx.scale(dpr, dpr);
    const pad = 14;
    const boxW = Math.min(460, srcCanvas.width / dpr - pad * 2);
    ctx.fillStyle = 'rgba(11, 14, 22, 0.86)';
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(pad, pad, boxW, 52, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#fde68a';
    ctx.font = 'bold 14px system-ui, -apple-system, sans-serif';
    ctx.fillText(`WebPoB · ${build.name}`, pad + 12, pad + 21, boxW - 24);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '11px ui-monospace, SFMono-Regular, monospace';
    const dps = Math.round(calc.offence.fullDps ?? calc.offence.totalDps).toLocaleString();
    const gameLabel = build.game === 'poe2' ? 'PoE 2' : 'PoE 1';
    const ascSuffix = localizedAscendancyName ? ` (${localizedAscendancyName})` : '';
    const pointsText = uiText(
      locale,
      `${calc.allocatedPoints} 点`,
      `${calc.allocatedPoints} pts`,
      `${calc.allocatedPoints} 點`,
    );
    ctx.fillText(
      `${gameLabel} Lv.${build.level} ${localizedClassName}${ascSuffix} · ${pointsText} · DPS ${dps}`,
      pad + 12,
      pad + 40,
      boxW - 24,
    );
    ctx.restore();

    const a = document.createElement('a');
    a.href = out.toDataURL('image/png');
    const safeName = build.name.replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]+/g, '_').slice(0, 48) || 'tree';
    a.download = `WebPoB-Tree-${safeName}.png`;
    a.click();
  }, [build.name, build.game, build.level, calc, locale, localizedClassName, localizedAscendancyName]);

  // Install a fresh renderer only when the tree or its overlays change.
  useEffect(() => {
    let portraitFallback: CanvasGradient | undefined;
    let bloodlineGradient: CanvasGradient | undefined;

    const drawCanvas = (camera: TreeCameraState, fullQuality = false) => {
      const canvas = canvasRef.current;
      const rect = viewportRef.current ?? measureViewport();
      if (!canvas || !rect || !rect.width || !rect.height) return;
      const { width, height } = rect;
      const interacting = !fullQuality && (dragRef.current.moved || isZoomInteractingRef.current);
      const dpr = window.devicePixelRatio || 1;
      const targetW = Math.max(1, Math.round(width * dpr));
      const targetH = Math.max(1, Math.round(height * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#0b0e14';
      ctx.fillRect(0, 0, targetW / dpr, targetH / dpr);

      const bounds = computeViewportCullBounds(camera, width, height);
      const { minX: viewMinX, maxX: viewMaxX, minY: viewMinY, maxY: viewMaxY } = bounds;
      ctx.translate(width / 2 + camera.x, height / 2 + camera.y);
      ctx.scale(camera.zoom, camera.zoom);

      // Radius overlays live in world coordinates; PoE 2 Timeless Jewels use faction-authentic rings.
      for (const ring of jewelRings) {
        if (!circleIntersectsCullBounds(ring.centerX, ring.centerY, ring.outerRadius, bounds)) continue;
        const socketHovered = !interacting && hoveredNodeId === ring.nodeId;
        const emphasized = socketHovered ||
          jewelModalNodeId === ring.nodeId ||
          (poe2FinderTarget !== null && poe2FinderPreview?.socketNodeId === ring.nodeId);
        if (build.game === 'poe2' && (ring.timelessTheme === 'abyss' || ring.timelessTheme === 'kalguur') && !ring.innerRadius) {
          drawPoe2TimelessRadiusRing(ctx, {
            centerX: ring.centerX,
            centerY: ring.centerY,
            outerRadius: ring.outerRadius,
            theme: ring.timelessTheme,
            socketHovered,
            emphasized,
            zoom: camera.zoom,
            isOfficialFull,
            interacting,
          });
          continue;
        }
        ctx.save();
        ctx.strokeStyle = ring.color;
        ctx.fillStyle = ring.color;
        ctx.lineWidth = (emphasized ? 1.8 : 1) / camera.zoom;
        ctx.globalAlpha = emphasized ? 0.13 : 0.045;
        ctx.beginPath();
        ctx.arc(ring.centerX, ring.centerY, ring.outerRadius, 0, Math.PI * 2);
        if (ring.innerRadius) {
          ctx.moveTo(ring.centerX + ring.innerRadius, ring.centerY);
          ctx.arc(ring.centerX, ring.centerY, ring.innerRadius, 0, Math.PI * 2, true);
        }
        ctx.fill('evenodd');
        ctx.globalAlpha = emphasized ? 0.85 : 0.32;
        ctx.stroke();
        if (emphasized && (ring.centerX !== ring.socket.x || ring.centerY !== ring.socket.y)) {
          ctx.setLineDash([5 / camera.zoom, 5 / camera.zoom]);
          ctx.beginPath(); ctx.moveTo(ring.socket.x, ring.socket.y); ctx.lineTo(ring.centerX, ring.centerY); ctx.stroke();
        }
        ctx.restore();
      }

      const invZoom = 1 / camera.zoom;
      const drawEmptySocketHalo = (x: number, y: number, radius: number) => {
        ctx.save();
        ctx.beginPath();
        ctx.arc(x, y, radius + 4 * invZoom, 0, Math.PI * 2);
        ctx.setLineDash([4 * invZoom, 2.5 * invZoom]);
        ctx.lineWidth = 2 * invZoom;
        ctx.strokeStyle = '#fbbf24';
        ctx.stroke();
        ctx.restore();
      };
      const baseLineWidth = Math.max(isOfficialFull ? 10 : 2, 1.5 * invZoom);
      const activeLineWidth = Math.max(isOfficialFull ? 18 : 4, 3.2 * invZoom);

      // 0. Draw authentic Ascendancy / Class portrait medallion backdrop
      const centralPortrait = build.game === 'poe2' && isOfficialFull;
      const ringHalf = 1805;
      if (ascendancyCenter && circleIntersectsCullBounds(ascendancyCenter.x, ascendancyCenter.y,
        centralPortrait ? ringHalf : ascendancyCenter.radius, bounds)) {
        const { x: cx, y: cy, radius: r } = ascendancyCenter;
        const sprite = centralPortrait ? null : resolvePoe1SpriteRect(artManifest, build.ascendancyId);
        const file = centralPortrait
          ? resolvePoe2PortraitFile(artManifest, build.ascendancyId, build.classId)
          : sprite && artManifest?.poe1.sheet;
        const image = file ? getCachedArtImage(`/data/${file}`, scheduleCanvasDraw) : null;
        const portrait = image ? getCachedCircularMedallionCanvas(image, centralPortrait ? 1024 : 512, sprite ?? undefined) : null;
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fillStyle = centralPortrait ? '#090b12' : '#0b0e17';
        ctx.fill();
        if (portrait) {
          ctx.drawImage(portrait, cx - r, cy - r, r * 2, r * 2);
        } else {
          if (!portraitFallback) {
            portraitFallback = ctx.createRadialGradient(cx, cy, r * 0.15, cx, cy, r);
            portraitFallback.addColorStop(0, 'rgba(217, 155, 45, 0.16)');
            if (!centralPortrait) portraitFallback.addColorStop(0.75, 'rgba(180, 120, 30, 0.08)');
            portraitFallback.addColorStop(1, centralPortrait ? 'rgba(12, 15, 24, 0.85)' : 'rgba(180, 120, 30, 0)');
          }
          ctx.fillStyle = portraitFallback;
          ctx.fill();
        }
        if (centralPortrait) {
          const ringImg = artManifest?.poe2.ring
            ? getCachedArtImage(`/data/${artManifest.poe2.ring}`, scheduleCanvasDraw)
            : null;
          // Official 6-clasp ornate gothic ring frame (aligned with the 6 class starts at radius ~1465)
          if (ringImg) {
            ctx.drawImage(ringImg, -ringHalf, -ringHalf, ringHalf * 2, ringHalf * 2);
          } else {
            ctx.beginPath();
            ctx.arc(0, 0, r, 0, Math.PI * 2);
            ctx.strokeStyle = 'rgba(229, 188, 114, 0.5)';
            ctx.lineWidth = Math.max(18, 2.2 * invZoom);
            ctx.stroke();
          }
        } else {
          // Ornamental double golden bezel around PoE 1 Ascendancy portrait
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(229, 188, 114, 0.55)';
          ctx.lineWidth = Math.max(isOfficialFull ? 18 : 2.5, 2.2 * invZoom);
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(cx, cy, r + (isOfficialFull ? 28 : 5), 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(180, 134, 62, 0.28)';
          ctx.lineWidth = Math.max(isOfficialFull ? 10 : 1.5, 1.2 * invZoom);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 0b. PoE 1 Bloodline / Secondary Ascendancy crimson medallion backdrop
      if (secondaryAscendancyCenter && bloodlineDef && circleIntersectsCullBounds(
        secondaryAscendancyCenter.x, secondaryAscendancyCenter.y, secondaryAscendancyCenter.radius, bounds,
      )) {
        const { x: cx, y: cy, radius: r } = secondaryAscendancyCenter;
        ctx.save();
        if (!bloodlineGradient) {
          bloodlineGradient = ctx.createRadialGradient(cx, cy, r * 0.12, cx, cy, r);
          bloodlineGradient.addColorStop(0, 'rgba(159, 18, 57, 0.26)');
          bloodlineGradient.addColorStop(0.68, 'rgba(69, 10, 28, 0.34)');
          bloodlineGradient.addColorStop(1, 'rgba(12, 10, 18, 0.85)');
        }
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fillStyle = bloodlineGradient;
        ctx.fill();

        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(244, 63, 94, 0.58)';
        ctx.lineWidth = Math.max(isOfficialFull ? 18 : 2.5, 2.2 * invZoom);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(cx, cy, r + (isOfficialFull ? 28 : 5), 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(229, 188, 114, 0.32)';
        ctx.lineWidth = Math.max(isOfficialFull ? 10 : 1.5, 1.2 * invZoom);
        ctx.stroke();

        const labelText = locale === 'zh-TW' ? bloodlineDef.nameZhTw : localizeText(bloodlineDef.name, locale);
        ctx.fillStyle = 'rgba(253, 164, 175, 0.92)';
        ctx.font = `600 ${Math.max(isOfficialFull ? 96 : 14, 14 * invZoom)}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(labelText, cx, cy - r - (isOfficialFull ? 48 : 10));
        ctx.restore();
      }

      // 1. Stroke cached world-space geometry. Older canvases can replay the same edge indices.
      const traceEdge = ({ a, b, arc }: TreeRenderEdge) => {
        ctx.moveTo(a.x, a.y);
        if (arc) ctx.arc(arc.cx, arc.cy, arc.radius, arc.startAngle, arc.endAngle, arc.anticlockwise);
        else ctx.lineTo(b.x, b.y);
      };
      const strokeIndices = (indices: number[]) => {
        ctx.beginPath();
        for (const index of indices) traceEdge(edgeList[index]!);
        ctx.stroke();
      };
      const { inactiveMainChunks, inactiveAsc, inactiveThemedBatches, activeBatches } = edgeBatches;
      ctx.strokeStyle = '#2c3549';
      ctx.lineWidth = baseLineWidth;
      for (const chunk of inactiveMainChunks) {
        if (chunk.maxX < viewMinX || chunk.minX > viewMaxX || chunk.maxY < viewMinY || chunk.minY > viewMaxY) continue;
        if (chunk.path !== null) ctx.stroke(chunk.path);
        else strokeIndices(chunk.edgeIndices);
      }
      if (inactiveAsc.edgeIndices.length) {
        ctx.strokeStyle = inactiveAsc.strokeStyle;
        if (inactiveAsc.path !== null) ctx.stroke(inactiveAsc.path);
        else strokeIndices(inactiveAsc.edgeIndices);
      }
      for (const batch of inactiveThemedBatches) {
        ctx.strokeStyle = batch.strokeStyle;
        if (batch.path !== null) ctx.stroke(batch.path);
        else strokeIndices(batch.edgeIndices);
      }

      ctx.lineWidth = activeLineWidth;
      ctx.save();
      if (!interacting) ctx.shadowBlur = 5 * dpr;
      for (const batch of activeBatches) {
        ctx.strokeStyle = batch.strokeStyle;
        if (!interacting) ctx.shadowColor = batch.dashPattern ? 'transparent' : (batch.glowColor ?? batch.strokeStyle);
        ctx.setLineDash(batch.dashPattern?.map(px => px * invZoom) ?? []);
        if (batch.path !== null) ctx.stroke(batch.path);
        else strokeIndices(batch.edgeIndices);
      }
      ctx.restore();
      if (!interacting && previewEdges.length) {
        ctx.strokeStyle = '#fbbf24';
        ctx.setLineDash([7 * invZoom, 5 * invZoom]);
        ctx.beginPath();
        for (const edge of previewEdges) traceEdge(edge);
        ctx.stroke();
      }
      if (comparisonEdges.length) {
        ctx.lineWidth = activeLineWidth * 1.4;
        ctx.setLineDash([7 * invZoom, 5 * invZoom]);
        for (const { edge, added } of comparisonEdges) {
          ctx.strokeStyle = added ? 'rgba(52,211,153,0.55)' : 'rgba(251,113,133,0.55)';
          ctx.beginPath();
          traceEdge(edge);
          ctx.stroke();
        }
      }
      ctx.setLineDash([]);

      // 2. Draw visible nodes with LOD
      const showKeystoneLabels = isOfficialFull ? camera.zoom >= 0.055 : true;
      const showNotableLabels = isOfficialFull ? camera.zoom >= 0.14 : true;
      const showSmallLabels = isOfficialFull ? camera.zoom >= 0.34 : camera.zoom >= 0.95;
      const pendingLabels: Array<{
        text: string;
        x: number;
        y: number;
        font: string;
        fillStyle: string;
      }> = [];

      for (const node of visibleNodes) {
        if (
          node.x < viewMinX ||
          node.x > viewMaxX ||
          node.y < viewMinY ||
          node.y > viewMaxY
        ) {
          continue;
        }

        const r = getNodeRadius(node.kind, isOfficialFull);
        const isShared = sharedSet.has(node.id);
        const isSet1 = build.game === 'poe2' && set1Set.has(node.id);
        const isSet2 = build.game === 'poe2' && set2Set.has(node.id);
        const isSet3 = build.game === 'poe2' && set3Set.has(node.id);
        const nodeSet = isSet1 ? 1 : isSet2 ? 2 : isSet3 ? 3 : null;
        const setColors = nodeSet ? getPoe2WeaponSetTokens(nodeSet) : null;
        const activeSet = nodeSet === build.activeWeaponSet;
        const isMasteryChosen = node.kind === 'mastery' && Boolean(build.tree.masteryEffects[node.id]);
        const isPreview = !interacting && previewPathSet.has(node.id);
        const isHovered = !interacting && hoveredNodeId === node.id;
        const isSearchHit = matchedSearchIds.has(node.id);
        const isJumpHighlighted = highlightedNodeId === node.id;
        const timelessAnn = timelessAnnotations.get(node.id);
        if (node.kind === 'start' && activeAlternateStartSet.has(node.id)) {
          ctx.beginPath();
          ctx.arc(node.x, node.y, r + 18 * (isOfficialFull ? 2 : 0.85), 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(251, 191, 36, 0.22)';
          ctx.fill();
          ctx.strokeStyle = '#fbbf24';
          ctx.lineWidth = Math.max(5, 2.8 * invZoom);
          ctx.stroke();
        }
        // Persistent cyan highlight ring for Quick-Jump Drawer selections
        if (isJumpHighlighted) {
          ctx.beginPath();
          ctx.arc(node.x, node.y, r + 24 * (isOfficialFull ? 2.2 : 0.85), 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(34, 211, 238, 0.2)';
          ctx.fill();
          ctx.strokeStyle = '#22d3ee';
          ctx.lineWidth = Math.max(6, 3 * invZoom);
          ctx.stroke();
          ctx.beginPath();
          ctx.setLineDash([8 * invZoom * 0.5, 7 * invZoom * 0.5]);
          ctx.arc(node.x, node.y, r + 36 * (isOfficialFull ? 2.4 : 0.95), 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(103, 232, 249, 0.75)';
          ctx.lineWidth = Math.max(4, 1.8 * invZoom);
          ctx.stroke();
          ctx.setLineDash([]);
        } else if (poe2FinderMatchedSet.has(node.id)) {
          ctx.beginPath();
          ctx.arc(node.x, node.y, r + 20 * (isOfficialFull ? 2.1 : 0.85), 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(245, 208, 138, 0.24)';
          ctx.fill();
          ctx.strokeStyle = '#f5d08a';
          ctx.lineWidth = Math.max(6, 2.8 * invZoom);
          ctx.stroke();
        } else if (poe2FinderTargetSet.has(node.id)) {
          ctx.beginPath();
          ctx.arc(node.x, node.y, r + 14 * (isOfficialFull ? 1.8 : 0.75), 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(200, 166, 96, 0.78)';
          ctx.lineWidth = Math.max(4, 2 * invZoom);
          ctx.stroke();
        }

        // Spec Diff Overlay Rings (+ emerald added, - rose dashed removed)
        if (diffAddedSet.has(node.id)) {
          ctx.beginPath();
          ctx.arc(node.x, node.y, r + 15 * (isOfficialFull ? 2 : 0.7), 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(52, 211, 153, 0.22)';
          ctx.fill();
          ctx.strokeStyle = '#34d399';
          ctx.lineWidth = Math.max(5, 2.4 * invZoom);
          ctx.stroke();
        } else if (diffRemovedSet.has(node.id)) {
          ctx.beginPath();
          ctx.setLineDash([10 * invZoom * 0.5, 8 * invZoom * 0.5]);
          ctx.arc(node.x, node.y, r + 15 * (isOfficialFull ? 2 : 0.7), 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(251, 113, 133, 0.16)';
          ctx.fill();
          ctx.strokeStyle = '#fb7185';
          ctx.lineWidth = Math.max(5, 2.2 * invZoom);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // Search glow ring
        if (isSearchHit) {
          ctx.beginPath();
          ctx.arc(node.x, node.y, r + 14 * (isOfficialFull ? 2 : 0.7), 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(250, 204, 21, 0.25)';
          ctx.fill();
          ctx.strokeStyle = '#facc15';
          ctx.lineWidth = Math.max(4, 2.2 * invZoom);
          ctx.stroke();
        } else if (heatmapEnabled) {
          const heat = heatmapMap.get(node.id);
          if (heat) {
            const dpsIntensity = Math.min(1, heat.dpsDeltaPct / 12);
            const ehpIntensity = Math.min(1, heat.ehpDeltaPct / 12);
            const isDpsDominant = heat.dpsDeltaPct >= heat.ehpDeltaPct;
            const alpha = Math.max(0.22, Math.max(dpsIntensity, ehpIntensity) * 0.72);
            ctx.beginPath();
            ctx.arc(node.x, node.y, r + 18 * (isOfficialFull ? 2.2 : 0.8), 0, Math.PI * 2);
            ctx.fillStyle = isDpsDominant
              ? `rgba(249, 115, 22, ${alpha * 0.45})`
              : `rgba(56, 189, 248, ${alpha * 0.45})`;
            ctx.fill();
            ctx.strokeStyle = isDpsDominant
              ? `rgba(251, 146, 60, ${alpha})`
              : `rgba(56, 189, 248, ${alpha})`;
            ctx.lineWidth = Math.max(5, 2.5 * invZoom);
            ctx.stroke();
          }
        }

        // Official GGG Sprite & Metallic Frame Rendering (with seamless vector fallback when loading or ultra-zoomed-out)
        const isAllocatedNode = isShared || isSet1 || isSet2 || isSet3 || isMasteryChosen;
        const visualState: NodeVisualState = isAllocatedNode
          ? 'allocated'
          : canAllocateSet.has(node.id) || isPreview || isHovered
            ? 'canAllocate'
            : 'unallocated';
        const socketedJewelItem =
          node.kind === 'jewel' && build.tree.socketedJewels?.[node.id]
            ? build.items[build.tree.socketedJewels[node.id]!] ?? null
            : null;
        // Keep the lit frontier legible at overview zoom, including alternate class starts.
        const useOfficialSprites = isOfficialFull && (shouldRenderNodeSpritesAtZoom(node.kind, r, camera.zoom) ||
          (visualState === 'canAllocate' && r * camera.zoom >= 2.2));
        const chosenAttr = timelessAnn?.mode !== 'replace' && !activeNodeOverrides?.[node.id] && attributeNodeIds.has(node.id)
          ? build.tree.attributeOverrides?.[node.id] : undefined;
        const poe2TimelessNodeTheme = build.game === 'poe2' && timelessAnn
          ? resolvePoe2TimelessVisualTheme(timelessAnn.jewelType) ?? undefined
          : undefined;
        const poe2SocketTheme = node.kind === 'jewel' ? poe2SocketThemeById.get(node.id) : undefined;
        const spritePlan = useOfficialSprites
          ? resolveNodeSpriteDrawPlan({
              manifest: nodeSprites,
              treeVersion: tree.version,
              replaced: build.game === 'poe2' && timelessAnn
                ? timelessAnn.mode === 'replace'
                : timelessAnn?.mode === 'replace' || Boolean(activeNodeOverrides?.[node.id]),
              timelessIconKey: build.game === 'poe2' && timelessAnn?.mode === 'replace'
                ? timelessAnn.iconKey
                : undefined,
              timelessTheme: timelessAnn?.mode === 'replace' ? poe2TimelessNodeTheme : undefined,
              node,
              attributeChoice: chosenAttr,
              selectedVariantEffectId: node.isQuestReward && isAllocatedNode ? build.tree.masteryEffects[node.id] : undefined,
              treeNodes: tree.nodes,
              state: visualState,
              masteryConnected: connectedMasterySet.has(node.id),
              socketedJewel: socketedJewelItem,
              onSheetReady: scheduleCanvasDraw,
            })
          : null;

        if (poe2SocketTheme) {
          drawPoe2TimelessSocketAura(ctx, {
            x: node.x,
            y: node.y,
            nodeRadius: r,
            theme: poe2SocketTheme,
            invZoom,
            interacting,
          });
        }

        if (poe2TimelessNodeTheme && timelessAnn?.mode === 'replace') {
          drawPoe2TimelessNodeGlow(ctx, {
            x: node.x,
            y: node.y,
            visualRadius: r * (spritePlan?.frame ? spritePlan.frameDiameterScale : 1),
            theme: poe2TimelessNodeTheme,
            isAllocated: isAllocatedNode,
            isKeystone: node.kind === 'keystone',
            mode: timelessAnn.mode,
            hasSpriteFrame: Boolean(spritePlan?.frame),
            invZoom,
            interacting,
          });
        }

        if (spritePlan) {
          if (isShared && node.ascendancyId) {
            // Subtle outer golden glow so allocated Ascendancy nodes stand out vividly over artwork
            ctx.save();
            ctx.beginPath();
            ctx.arc(node.x, node.y, r * 1.48, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(251, 191, 36, 0.16)';
            ctx.fill();
            ctx.restore();
          }

          if (spritePlan.frameBelowIcon && spritePlan.frame && spritePlan.icon) {
            // Quest icons have transparent edges and sit on top of a solid disc.
            const drawLayer = (slice: SpriteDrawSlice, scale: number, offset = 0) => {
              const { image, sx, sy, sw, sh } = slice;
              const w = 2 * r * scale;
              const h = w * (sh / sw);
              ctx.drawImage(image, sx, sy, sw, sh, node.x + offset - w / 2, node.y + offset - h / 2, w, h);
            };
            drawLayer(spritePlan.frame, spritePlan.frameDiameterScale);
            drawLayer(spritePlan.icon, spritePlan.iconRadiusScale);
            if (isAllocatedNode) {
              ctx.save();
              ctx.beginPath();
              ctx.arc(node.x, node.y, r * spritePlan.frameDiameterScale * 0.98, 0, Math.PI * 2);
              ctx.strokeStyle = 'rgba(243, 204, 130, 0.72)';
              ctx.lineWidth = Math.max(4, 1.5 * invZoom);
              ctx.stroke();
              ctx.restore();
            }
            if (spritePlan.badge && spritePlan.badgeDiameterScale) {
              // Place the golden choice number cleanly at the lower-right corner of the disc.
              drawLayer(spritePlan.badge, spritePlan.badgeDiameterScale, 0.82 * r);
            }
            if (node.isQuestReward && isAllocatedNode && node.variantEffects?.length &&
                !getSelectedPassiveVariantEffect(node, build.tree.masteryEffects[node.id])) {
              ctx.save();
              ctx.beginPath();
              ctx.arc(node.x, node.y, r * spritePlan.frameDiameterScale + 4 * invZoom, 0, Math.PI * 2);
              ctx.setLineDash([4 * invZoom, 3 * invZoom]);
              ctx.strokeStyle = 'rgba(251, 191, 36, 0.9)';
              ctx.lineWidth = Math.max(4, 1.7 * invZoom);
              ctx.stroke();
              ctx.restore();
            }
          } else if (node.kind === 'mastery' && spritePlan.icon) {
            const ic = spritePlan.icon;
            const mSize = 2 * r * spritePlan.iconRadiusScale;
            ctx.drawImage(ic.image, ic.sx, ic.sy, ic.sw, ic.sh, node.x - mSize / 2, node.y - mSize / 2, mSize, mSize);
            if (isMasteryChosen || isHovered) {
              ctx.beginPath();
              ctx.arc(node.x, node.y, mSize * 0.46, 0, Math.PI * 2);
              ctx.strokeStyle = isMasteryChosen ? 'rgba(56, 189, 248, 0.85)' : 'rgba(243, 204, 130, 0.78)';
              ctx.lineWidth = Math.max(5, 1.8 * invZoom);
              ctx.stroke();
            }
          } else if (node.kind === 'jewel') {
            if (spritePlan.frame) {
              const fr = spritePlan.frame;
              const fw = 2 * r * spritePlan.frameDiameterScale;
              const fh = fw * (fr.sh / fr.sw);
              ctx.drawImage(fr.image, fr.sx, fr.sy, fr.sw, fr.sh, node.x - fw / 2, node.y - fh / 2, fw, fh);
            }
            if (spritePlan.jewel) {
              const jw = 2 * r * spritePlan.jewelDiameterScale;
              const jh = jw * (spritePlan.jewel.sh / spritePlan.jewel.sw);
              ctx.drawImage(
                spritePlan.jewel.image,
                spritePlan.jewel.sx,
                spritePlan.jewel.sy,
                spritePlan.jewel.sw,
                spritePlan.jewel.sh,
                node.x - jw / 2,
                node.y - jh / 2,
                jw,
                jh,
              );
            } else if (socketedJewelItem) {
              const isCluster = isClusterJewelItem(socketedJewelItem);
              const d = r * 0.62;
              ctx.beginPath();
              ctx.moveTo(node.x, node.y - d);
              ctx.lineTo(node.x + d, node.y);
              ctx.lineTo(node.x, node.y + d);
              ctx.lineTo(node.x - d, node.y);
              ctx.closePath();
              ctx.fillStyle = isCluster ? '#fbbf24' : '#34d399';
              ctx.fill();
              ctx.strokeStyle = isCluster ? '#fef08a' : '#a7f3d0';
              ctx.lineWidth = Math.max(3, 1.2 * invZoom);
              ctx.stroke();
            }
          } else {
            // The baked atlas includes the dark backing and circular alpha mask.
            if (spritePlan.icon) {
              const ic = spritePlan.icon;
              const iconR = r * spritePlan.iconRadiusScale;
              if (!ic.preClippedCircle) {
                ctx.save();
                ctx.beginPath();
                ctx.arc(node.x, node.y, iconR, 0, Math.PI * 2);
                ctx.fillStyle = '#0b0f19';
                ctx.fill();
                ctx.clip();
              }
              const iconAlpha = (nodeSet !== null && !activeSet)
                ? 0.52
                : (spritePlan.dimIconAlpha ?? 1);
              if (iconAlpha < 1) {
                if (ic.preClippedCircle) {
                  ctx.beginPath();
                  ctx.arc(node.x, node.y, iconR * 0.96, 0, Math.PI * 2);
                  ctx.fillStyle = '#080c0a';
                  ctx.fill();
                }
                ctx.globalAlpha = iconAlpha;
              }
              ctx.drawImage(ic.image, ic.sx, ic.sy, ic.sw, ic.sh, node.x - iconR, node.y - iconR, 2 * iconR, 2 * iconR);
              if (iconAlpha < 1) ctx.globalAlpha = 1;
              if (!ic.preClippedCircle) ctx.restore();
            }

            if (spritePlan.frame) {
              const fr = spritePlan.frame;
              const fw = 2 * r * spritePlan.frameDiameterScale;
              const fh = fw * (fr.sh / fr.sw);
              ctx.drawImage(fr.image, fr.sx, fr.sy, fr.sw, fr.sh, node.x - fw / 2, node.y - fh / 2, fw, fh);
            }
          }

          // Preserve semantic rings for all PoE 2 weapon sets, hover, and path preview.
          if (setColors) {
            const accentR = r * (spritePlan.frameDiameterScale * 0.52);
            ctx.beginPath();
            ctx.arc(node.x, node.y, accentR, 0, Math.PI * 2);
            ctx.strokeStyle = activeSet ? setColors.stroke : setColors.inactiveRing;
            ctx.lineWidth = Math.max(7, (activeSet ? 2.2 : 1.3) * invZoom);
            ctx.stroke();
          } else if (isPreview || isHovered) {
            const accentR = spritePlan.frameBelowIcon
              ? r * spritePlan.frameDiameterScale
              : r * (spritePlan.frameDiameterScale * 0.52);
            ctx.beginPath();
            ctx.arc(node.x, node.y, accentR, 0, Math.PI * 2);
            ctx.strokeStyle = isPreview ? 'rgba(251, 191, 36, 0.92)' : 'rgba(243, 204, 130, 0.85)';
            ctx.lineWidth = Math.max(6, (isPreview ? 2.1 : 1.7) * invZoom);
            ctx.stroke();
          }
        } else {
          // Fallback crisp vector node rendering (used before sprites finish loading, for class starts, or ultra-zoom-out)
          ctx.beginPath();
          if (node.kind === 'jewel') {
            // Hexagonal jewel socket
            for (let i = 0; i < 6; i++) {
              const ang = (Math.PI / 3) * i - Math.PI / 6;
              const px = node.x + r * Math.cos(ang);
              const py = node.y + r * Math.sin(ang);
              if (i === 0) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
            }
            ctx.closePath();
          } else {
            ctx.arc(node.x, node.y, r, 0, Math.PI * 2);
          }

          if (isShared || isMasteryChosen) {
            if (node.ascendancyId) {
              // Bright outer golden halo so allocated Ascendancy nodes stand out vividly over artwork
              ctx.save();
              ctx.beginPath();
              ctx.arc(node.x, node.y, r + 14 * (isOfficialFull ? 1.8 : 0.6), 0, Math.PI * 2);
              ctx.fillStyle = 'rgba(251, 191, 36, 0.22)';
              ctx.fill();
              ctx.strokeStyle = 'rgba(251, 191, 36, 0.72)';
              ctx.lineWidth = Math.max(4, 1.8 * invZoom);
              ctx.stroke();
              ctx.restore();
              ctx.beginPath();
              ctx.arc(node.x, node.y, r, 0, Math.PI * 2);
            }
            ctx.fillStyle =
              node.kind === 'keystone'
                ? '#7c2d12'
                : node.kind === 'mastery'
                  ? '#1e3a5f'
                  : node.kind === 'notable'
                    ? '#5c4119'
                    : '#3e3018';
            ctx.strokeStyle = isMasteryChosen ? '#38bdf8' : node.ascendancyId ? '#ffe2a3' : '#b99156';
            ctx.lineWidth = Math.max(isOfficialFull ? 10 : 2.5, (node.ascendancyId ? 2.8 : 2.2) * invZoom);
          } else if (setColors) {
            ctx.fillStyle = activeSet ? setColors.vectorFill : setColors.inactiveVectorFill;
            ctx.strokeStyle = activeSet ? setColors.stroke : setColors.inactiveVectorStroke;
            ctx.lineWidth = Math.max(isOfficialFull ? 10 : 2.5, (activeSet ? 2.4 : 1.5) * invZoom);
          } else if (isPreview) {
            ctx.fillStyle = '#332812';
            ctx.strokeStyle = '#fbbf24';
            ctx.lineWidth = Math.max(isOfficialFull ? 9 : 2.5, 2 * invZoom);
          } else {
            ctx.fillStyle =
              node.kind === 'keystone'
                ? '#22182b'
                : node.kind === 'mastery'
                  ? '#12192b'
                  : node.kind === 'jewel'
                    ? '#0f2220'
                    : node.kind === 'notable'
                      ? '#1a2033'
                      : '#111520';
            ctx.strokeStyle = isHovered
              ? '#ffe2a3'
              : node.kind === 'keystone'
                ? '#b99156'
                : node.kind === 'notable'
                  ? '#5c6687'
                  : node.kind === 'jewel'
                    ? '#2f7a71'
                    : node.kind === 'mastery'
                      ? '#385780'
                      : '#323a52';
            ctx.lineWidth = Math.max(isOfficialFull ? 6 : 1.8, (isHovered ? 2.5 : 1.4) * invZoom);
          }

          if (isAllocatedNode && chosenAttr) {
            ctx.fillStyle = ATTRIBUTE_COLORS[chosenAttr][1];
            ctx.strokeStyle = ATTRIBUTE_COLORS[chosenAttr][0];
          }
          ctx.fill();
          ctx.stroke();

          // Inner emblem for Keystone / Notable / Mastery / Start
          if (node.kind === 'keystone') {
            const d = r * 0.45;
            ctx.beginPath();
            ctx.moveTo(node.x, node.y - d);
            ctx.lineTo(node.x + d, node.y);
            ctx.lineTo(node.x, node.y + d);
            ctx.lineTo(node.x - d, node.y);
            ctx.closePath();
            ctx.fillStyle = isShared ? '#fbbf24' : '#9c7134';
            ctx.fill();
          } else if (node.kind === 'mastery') {
            ctx.beginPath();
            ctx.arc(node.x, node.y, r * 0.35, 0, Math.PI * 2);
            ctx.fillStyle = isMasteryChosen ? '#38bdf8' : '#3a5d8a';
            ctx.fill();
          } else if (node.kind === 'jewel' && socketedJewelItem) {
            const isCluster = isClusterJewelItem(socketedJewelItem);
            const d = r * 0.56;
            ctx.beginPath();
            ctx.moveTo(node.x, node.y - d);
            ctx.lineTo(node.x + d, node.y);
            ctx.lineTo(node.x, node.y + d);
            ctx.lineTo(node.x - d, node.y);
            ctx.closePath();
            ctx.fillStyle = isCluster ? '#fbbf24' : '#34d399';
            ctx.fill();
          } else if (node.kind === 'start' && isShared) {
            ctx.beginPath();
            ctx.arc(node.x, node.y, r * 1.34, 0, Math.PI * 2);
            ctx.strokeStyle = '#b99156';
            ctx.lineWidth = invZoom;
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(node.x, node.y - r * 0.72);
            ctx.lineTo(node.x + r * 0.48, node.y);
            ctx.lineTo(node.x, node.y + r * 0.72);
            ctx.lineTo(node.x - r * 0.48, node.y);
            ctx.closePath();
            ctx.fillStyle = '#ffe2a3';
            ctx.fill();
          } else if (node.kind === 'notable' || node.kind === 'start') {
            ctx.beginPath();
            ctx.arc(node.x, node.y, r * 0.38, 0, Math.PI * 2);
            ctx.fillStyle = isShared ? '#ffe2a3' : setColors?.stroke ?? '#4a5575';
            ctx.fill();
          }
        }

        // Transformation markers stay above the official artwork and outside its frame.
        const visualRadius = r * (spritePlan?.frame ? spritePlan.frameDiameterScale : 1);
        if (node.kind === 'jewel' && isAllocatedNode && !socketedJewelItem) {
          drawEmptySocketHalo(node.x, node.y, visualRadius);
        }
        if (timelessAnn) {
          if (poe2TimelessNodeTheme) {
            if (timelessAnn.mode !== 'replace') {
              drawPoe2TimelessNodeGlow(ctx, {
                x: node.x,
                y: node.y,
                visualRadius,
                theme: poe2TimelessNodeTheme,
                isAllocated: isAllocatedNode,
                isKeystone: node.kind === 'keystone',
                mode: timelessAnn.mode,
                invZoom,
                interacting,
              });
            }
          } else {
            const pending = timelessAnn.mode === 'conquered_pending';
            const purple = timelessAnn.mode !== 'add';
            const haloR = visualRadius + 10 * (isOfficialFull ? 2 : 1);
            ctx.beginPath();
            ctx.arc(node.x, node.y, haloR, 0, Math.PI * 2);
            ctx.fillStyle = purple ? 'rgba(192, 132, 252, 0.16)' : 'rgba(251, 191, 36, 0.14)';
            ctx.fill();
            ctx.strokeStyle = pending ? '#c4a0ff' : purple ? 'rgba(192, 132, 252, 0.92)' : 'rgba(251, 191, 36, 0.82)';
            ctx.lineWidth = Math.max(3, 1.6 * invZoom);
            if (pending) {
              ctx.save();
              ctx.setLineDash([4 * invZoom, 2.5 * invZoom]);
              ctx.stroke();
              ctx.restore();
            } else ctx.stroke();

            // Subtle corner diamond spark indicating Timeless Jewel transformation
            const dx = node.x + visualRadius * 0.82;
            const dy = node.y - visualRadius * 0.82;
            const dSize = Math.max(pending ? 3.5 * invZoom : 5, r * 0.28);
            ctx.beginPath();
            ctx.moveTo(dx, dy - dSize);
            ctx.lineTo(dx + dSize, dy);
            ctx.lineTo(dx, dy + dSize);
            ctx.lineTo(dx - dSize, dy);
            ctx.closePath();
            ctx.fillStyle = pending ? '#581c87' : purple ? '#e9d5ff' : '#fde68a';
            ctx.fill();
            ctx.strokeStyle = pending ? '#fde68a' : purple ? '#7e22ce' : '#b45309';
            ctx.lineWidth = Math.max(1.5, 0.9 * invZoom);
            ctx.stroke();
          }
        }
        if ((build.game === 'poe1' || !timelessAnn) && activeNodeOverrides?.[node.id]) {
          ctx.beginPath();
          ctx.arc(node.x, node.y, visualRadius + 12 * (isOfficialFull ? 2 : 1), 0, Math.PI * 2);
          ctx.strokeStyle = /Runegraft/.test(activeNodeOverrides[node.id]!.name ?? '') ? '#c084fc' : '#2dd4bf';
          ctx.lineWidth = Math.max(4, 2 * invZoom);
          ctx.stroke();
        }

        // A thin outer ring keeps same-name siblings distinct from search and allocation.
        if (!interacting && sameNameHighlightSet.has(node.id)) {
          ctx.beginPath();
          ctx.arc(node.x, node.y, visualRadius + 4 * invZoom, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(8, 12, 24, 0.95)';
          ctx.lineWidth = 3.5 * invZoom;
          ctx.stroke();
          ctx.strokeStyle = '#a5b4fc';
          ctx.lineWidth = 1.7 * invZoom;
          ctx.stroke();
        }

        // LOD Text Labels
        const shouldLabel =
          isHovered ||
          isJumpHighlighted ||
          (isSearchHit && (matchedSearchIds.size <= 64 || node.kind !== 'small' || camera.zoom >= 0.14)) ||
          (node.kind === 'start' && (isShared || !isOfficialFull || camera.zoom >= 0.085)) ||
          (node.kind === 'keystone' && showKeystoneLabels) ||
          (node.kind === 'notable' && showNotableLabels) ||
          (node.kind === 'small' && showSmallLabels);

        if (shouldLabel) {
          const fontPx = Math.round(
            (node.kind === 'keystone' || node.kind === 'start' ? 12.5 : 11) * invZoom,
          );
          const labelRadius = spritePlan?.frame ? r * spritePlan.frameDiameterScale : r;
          pendingLabels.push({
            text: timelessAnn ? formatTimelessNodeTitle(node.name, timelessAnn, locale) : localizeText(node.name, locale),
            x: node.x,
            y: node.y + labelRadius * (node.kind === 'start' && isShared ? 1.34 : 1) + 4 * invZoom,
            font: `${node.kind === 'keystone' || node.kind === 'start' ? '700' : '600'} ${fontPx}px sans-serif`,
            fillStyle:
              isShared || isSet1 || isSet2 || isSet3 || isHovered || isSearchHit || isJumpHighlighted
                ? '#fef3c7'
                : '#9ca7c2',
          });
        }
      }

      // Render node labels in a top pass with subtle dark halo so adjacent node circles never occlude text
      if (pendingLabels.length > 0) {
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(11, 13, 18, 0.88)';
        ctx.lineWidth = Math.max(2, 3 * invZoom);
        for (const lbl of pendingLabels) {
          ctx.font = lbl.font;
          if (!interacting) ctx.strokeText(lbl.text, lbl.x, lbl.y);
          ctx.fillStyle = lbl.fillStyle;
          ctx.fillText(lbl.text, lbl.x, lbl.y);
        }
      }

      // 3. Draw PoE 1 Cluster Jewel Sub-Graphs (Outer Large -> Nested Medium -> Nested Small)
      for (const sg of clusterSubGraphs) {
        const cullPad = sg.ringRadius + (isOfficialFull ? 240 : 60);
        if (
          sg.cx + cullPad < viewMinX ||
          sg.cx - cullPad > viewMaxX ||
          sg.cy + cullPad < viewMinY ||
          sg.cy - cullPad > viewMaxY
        ) {
          continue;
        }

        ctx.save();
        // Proportional subtle cluster aura matching Large (335) / Medium (162) / Small (82) orbit radius
        const haloRadius = sg.ringRadius + (isOfficialFull ? 68 : 16);
        const cGrad = ctx.createRadialGradient(sg.cx, sg.cy, haloRadius * 0.08, sg.cx, sg.cy, haloRadius);
        cGrad.addColorStop(0, sg.depth === 0 ? 'rgba(245, 158, 11, 0.14)' : 'rgba(52, 211, 153, 0.12)');
        cGrad.addColorStop(0.72, sg.depth === 0 ? 'rgba(217, 119, 6, 0.06)' : 'rgba(16, 185, 129, 0.05)');
        cGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.beginPath();
        ctx.arc(sg.cx, sg.cy, haloRadius, 0, Math.PI * 2);
        ctx.fillStyle = cGrad;
        ctx.fill();

        // Draw entrance bridge & orbital arc connectors (unallocated first, active golden on top)
        for (const passActive of [false, true]) {
          for (const conn of sg.connectors) {
            if (conn.active !== passActive) continue;
            ctx.beginPath();
            if (
              conn.isArc &&
              conn.angle1 !== undefined &&
              conn.angle2 !== undefined &&
              sg.ringRadius > 0
            ) {
              const ca1 = conn.angle1 - Math.PI / 2;
              const ca2 = conn.angle2 - Math.PI / 2;
              if (sg.closeLoop) {
                const cwDiff =
                  (((ca2 - ca1) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
                ctx.arc(sg.cx, sg.cy, sg.ringRadius, ca1, ca1 + cwDiff, false);
              } else {
                let diff = ca2 - ca1;
                while (diff > Math.PI) diff -= Math.PI * 2;
                while (diff < -Math.PI) diff += Math.PI * 2;
                ctx.arc(sg.cx, sg.cy, sg.ringRadius, ca1, ca1 + diff, diff < 0);
              }
            } else {
              ctx.moveTo(conn.x1, conn.y1);
              ctx.lineTo(conn.x2, conn.y2);
            }
            ctx.strokeStyle = conn.active ? '#f59e0b' : 'rgba(148, 163, 184, 0.42)';
            ctx.lineWidth = conn.active ? activeLineWidth : baseLineWidth;
            ctx.stroke();
          }
        }

        // Draw sub-graph nodes (Small / Notable / Keystone / Child Jewel Socket)
        for (const cn of sg.nodes) {
          const cr = getNodeRadius(cn.kind, isOfficialFull);
          const isClusterHovered = (!interacting && hoveredClusterNode?.id === cn.id) || highlightedNodeId === cn.id;

          if (isClusterHovered) {
            ctx.beginPath();
            ctx.arc(cn.x, cn.y, cr + 10 * invZoom, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(251, 191, 36, 0.22)';
            ctx.fill();
          }

          ctx.beginPath();
          if (cn.kind === 'jewel') {
            for (let i = 0; i < 6; i++) {
              const ang = (Math.PI / 3) * i - Math.PI / 6;
              const px = cn.x + cr * Math.cos(ang);
              const py = cn.y + cr * Math.sin(ang);
              if (i === 0) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
            }
            ctx.closePath();
            const hasJewel = Boolean(cn.socketedItem);
            ctx.fillStyle = cn.allocated ? (hasJewel ? '#12352e' : '#1b2c2a') : '#0f1c1b';
            ctx.strokeStyle = isClusterHovered
              ? '#fef08a'
              : cn.allocated
                ? hasJewel
                  ? '#34d399'
                  : '#f3cc82'
                : '#2f7a71';
          } else if (cn.kind === 'keystone') {
            ctx.arc(cn.x, cn.y, cr, 0, Math.PI * 2);
            ctx.fillStyle = cn.allocated ? '#7c2d12' : '#22182b';
            ctx.strokeStyle = isClusterHovered ? '#fef08a' : cn.allocated ? '#fbbf24' : '#a3773c';
          } else if (cn.kind === 'notable') {
            ctx.arc(cn.x, cn.y, cr, 0, Math.PI * 2);
            ctx.fillStyle = cn.allocated ? '#6b4214' : '#1a2033';
            ctx.strokeStyle = isClusterHovered ? '#fef08a' : cn.allocated ? '#fbbf24' : '#5c6687';
          } else {
            ctx.arc(cn.x, cn.y, cr, 0, Math.PI * 2);
            ctx.fillStyle = cn.allocated ? '#3d2c15' : '#111520';
            ctx.strokeStyle = isClusterHovered ? '#fef08a' : cn.allocated ? '#f3cc82' : '#3a435e';
          }
          ctx.lineWidth = Math.max(
            isOfficialFull ? (cn.allocated ? 10 : 6) : cn.allocated ? 2.2 : 1.6,
            (isClusterHovered ? 2.6 : cn.allocated ? 2.1 : 1.4) * invZoom,
          );
          ctx.fill();
          ctx.stroke();

          if (cn.kind === 'jewel' && cn.allocated && !cn.socketedItem) drawEmptySocketHalo(cn.x, cn.y, cr);
          // Inner emblem: jewel diamond when occupied, keystone diamond, or notable core + label
          if (cn.kind === 'jewel' && cn.socketedItem) {
            const isChildCluster = isClusterJewelItem(cn.socketedItem);
            const d = cr * 0.56;
            ctx.beginPath();
            ctx.moveTo(cn.x, cn.y - d);
            ctx.lineTo(cn.x + d, cn.y);
            ctx.lineTo(cn.x, cn.y + d);
            ctx.lineTo(cn.x - d, cn.y);
            ctx.closePath();
            ctx.fillStyle = isChildCluster ? '#fbbf24' : '#34d399';
            ctx.fill();
          } else if (cn.kind === 'keystone') {
            const d = cr * 0.45;
            ctx.beginPath();
            ctx.moveTo(cn.x, cn.y - d);
            ctx.lineTo(cn.x + d, cn.y);
            ctx.lineTo(cn.x, cn.y + d);
            ctx.lineTo(cn.x - d, cn.y);
            ctx.closePath();
            ctx.fillStyle = cn.allocated ? '#fbbf24' : '#9c7134';
            ctx.fill();
          } else if (cn.kind === 'notable') {
            ctx.beginPath();
            ctx.arc(cn.x, cn.y, cr * 0.38, 0, Math.PI * 2);
            ctx.fillStyle = cn.allocated ? '#fde68a' : '#4a5575';
            ctx.fill();
          }

          if (
            (cn.kind === 'notable' || cn.kind === 'keystone' || isClusterHovered) &&
            (showNotableLabels || camera.zoom >= 0.09 || isClusterHovered)
          ) {
            const fontPx = Math.round((cn.kind === 'keystone' ? 12 : 11) * invZoom);
            ctx.font = `700 ${fontPx}px sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'top';
            ctx.fillStyle = cn.allocated || isClusterHovered ? '#fde68a' : '#9ca7c2';
            const label = clusterLabel(cn.name, cn.nameZh, cn.nameZhTw, locale);
            ctx.fillText(label, cn.x, cn.y + cr + 4 * invZoom);
          }
        }
        ctx.restore();
      }

      ctx.restore();
    };
    drawCanvasRef.current = drawCanvas;
    if (typeof requestAnimationFrame === 'undefined') drawCanvas(camera);
    else scheduleCanvasDraw();
    return () => { drawCanvasRef.current = null; };
  }, [
    scheduleCanvasDraw,
    measureViewport,
    jewelRings,
    jewelModalNodeId,
    visibleNodes,
    edgeList,
    edgeBatches,
    previewEdges,
    comparisonEdges,
    attributeNodeIds,
    sharedSet,
    set1Set,
    set2Set,
    set3Set,
    canAllocateSet,
    activeAlternateStartSet,
    classStartNodeId,
    ascStartNodeId,
    secondaryAscStartNodeId,
    connectedMasterySet,
    previewPathSet,
    hoveredNodeId,
    sameNameHighlightSet,
    matchedSearchIds,
    build.game,
    build.classId,
    build.ascendancyId,
    build.secondaryAscendancyId,
    build.items,
    activeNodeOverrides,
    build.tree.attributeOverrides,
    build.activeWeaponSet,
    build.tree.masteryEffects,
    build.tree.socketedJewels,
    timelessAnnotations,
    poe2SocketThemeById,
    poe2FinderTarget,
    poe2FinderPreview,
    poe2FinderTargetSet,
    poe2FinderMatchedSet,
    locale,
    isOfficialFull,
    ascendancyCenter,
    secondaryAscendancyCenter,
    bloodlineDef,
    artManifest,
    nodeSprites,
    clusterSubGraphs,
    hoveredClusterNode,
    heatmapEnabled,
    heatmapMap,
    effectiveCompareSpec,
    treeCompareEnabled,
    diffAddedSet,
    diffRemovedSet,
    highlightedNodeId,
  ]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      const rect = measureViewport();
      scheduleCanvasDraw();
      if (choiceOpenRef.current) setCamera({ ...cameraRef.current });
      if (poe2FinderOpenRef.current) {
        const edge = measureDockedDrawerEdgePx(rect?.width ?? 0);
        setDockedDrawerEdgePx(edge);
        const focus = activeFinderFocusRef.current;
        if (focus && !focus.userMoved) {
          focusPoe2FinderCanvasRef.current(focus.nodeId, focus.mode, { immediate: true });
        }
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [measureViewport, measureDockedDrawerEdgePx, scheduleCanvasDraw]);

  // O(1) spatial hash hit-test
  const hitTestNode = (sx: number, sy: number): number | null => {
    const world = screenToWorld(sx, sy);
    const gx = Math.floor(world.x / SPATIAL_CELL_SIZE);
    const gy = Math.floor(world.y / SPATIAL_CELL_SIZE);

    let bestId: number | null = null;
    let bestDistSq = Infinity;
    const extraPad = 10 / Math.max(0.03, cameraRef.current.zoom);

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = spatialGrid.get(`${gx + dx},${gy + dy}`);
        if (!bucket) continue;
        for (const node of bucket) {
          const hitR = getNodeRadius(node.kind, isOfficialFull) + extraPad;
          const distX = world.x - node.x;
          const distY = world.y - node.y;
          const dSq = distX * distX + distY * distY;
          if (dSq <= hitR * hitR && dSq < bestDistSq) {
            bestDistSq = dSq;
            bestId = node.id;
          }
        }
      }
    }
    return bestId;
  };

  const hitTestClusterNode = (sx: number, sy: number): VisualClusterNode | null => {
    if (clusterSubGraphs.length === 0) return null;
    const world = screenToWorld(sx, sy);
    const pad = 10 / Math.max(0.03, cameraRef.current.zoom);
    let best: VisualClusterNode | null = null;
    let bestDistSq = Infinity;
    for (let gi = clusterSubGraphs.length - 1; gi >= 0; gi--) {
      const sg = clusterSubGraphs[gi]!;
      for (const cn of sg.nodes) {
        const hitR = getNodeRadius(cn.kind, isOfficialFull) + pad;
        const dx = world.x - cn.x;
        const dy = world.y - cn.y;
        const dSq = dx * dx + dy * dy;
        if (dSq <= hitR * hitR && dSq < bestDistSq) {
          bestDistSq = dSq;
          best = cn;
        }
      }
    }
    return best;
  };

  const pickerItem = jewelModalNodeId === null ? undefined : socketItem(build, jewelModalNodeId);
  const allowTimeless = build.game === 'poe1' && jewelModalNodeId !== null && canOpenPoe1TimelessForSocket(jewelModalNodeId);
  const allowEndgame = build.game === 'poe1' && jewelModalNodeId !== null && canOpenPoe1EndgameForSocket(build, jewelModalNodeId);
  const pickerDisplay = pickerItem && resolveLocalizedItemDisplay(pickerItem, locale, build.game);
  const stashJewels = useMemo(() => jewelModalNodeId === null ? [] : treeStashJewels(build, tree, jewelModalNodeId),
    [jewelModalNodeId, build, tree]);

  const openJewelPicker = (nodeId: number) => {
    setWorkshopSocket(null);
    setJewelSearch('');
    setJewelModalTab('standard');
    if (build.game === 'poe1') {
      const size = POE1_EXPANSION_SOCKET_PROXIES[nodeId]?.socketSize;
      if (size === 1 && clusterSize === 'Large') setClusterSize('Medium');
      if (size === 0) setClusterSize('Small');
    }
    setJewelModalNodeId(nodeId);
  };

  const openJewelSocketModal = (nodeId: number, directEdit = false) => {
    setHoveredNodeId(null);
    setHoveredClusterNode(null);
    const editor = treeJewelEditor(build, tree, nodeId);
    if (editor === 'workshop') setWorkshopSocket(nodeId);
    else if (directEdit && editor === 'timeless') setFinderSocket(nodeId);
    else if (directEdit && editor === 'endgame') setEndgameBuilderSocket(nodeId);
    else openJewelPicker(nodeId);
  };

  const allocateJewelSocket = (nodeId: number) => {
    transformBuild(cur => allocateJewelSocketInBuild(cur, nodeId, tree));
  };

  const allocateAndManageJewel = (nodeId: number) => {
    allocateJewelSocket(nodeId);
    const next = useWebPobStore.getState().build.tree;
    if (!next.allocatedNodeIds.includes(resolveCanonicalPassiveNodeId(tree, nodeId))) return;
    setHoveredNodeId(null);
    setMobileInspectedNodeId(null);
    if (build.game === 'poe2' && allowsUniqueJewels(build, tree, nodeId)) setWorkshopSocket(nodeId);
    else openJewelPicker(nodeId);
  };

  const handleClusterNodeActivate = (cn: VisualClusterNode, isMobileViewport = false) => {
    if (cn.kind === 'jewel' && (cn.allocated || Boolean(cn.socketedItem))) {
      openJewelSocketModal(cn.id);
      return;
    }
    if (!cn.allocated) togglePassiveNode(cn.id);
    else if (!isMobileViewport) unallocatePassiveNode(cn.id);
  };

  type CanvasPointer = Pick<React.MouseEvent<HTMLCanvasElement>,
    'currentTarget' | 'clientX' | 'clientY' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'button'> & {
    pointerId?: number; pointerType?: string;
  };
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{ distance: number; zoom: number; world: { x: number; y: number } } | null>(null);
  const pinchGeometry = (rect: DOMRect) => {
    const [a, b] = pointersRef.current.values();
    if (!a || !b) return null;
    return {
      sx: (a.x + b.x) / 2 - rect.left, sy: (a.y + b.y) / 2 - rect.top,
      distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
    };
  };

  const beginDrag = (canvas: HTMLCanvasElement) => {
    dragRef.current.moved = true;
    if (activeFinderFocusRef.current) activeFinderFocusRef.current.userMoved = true;
    if (canvas.style) canvas.style.cursor = 'grabbing';
    if (tooltipLeaveTimerRef.current !== null) {
      window.clearTimeout(tooltipLeaveTimerRef.current);
      tooltipLeaveTimerRef.current = null;
    }
    if (tooltipRef.current) tooltipRef.current.style.visibility = 'hidden';
    if (clusterTooltipRef.current) clusterTooltipRef.current.style.visibility = 'hidden';
  };

  const handlePointerDown = (e: CanvasPointer) => {
    const pointers = pointersRef.current;
    if (pointers.size >= 2) return;
    const rect = measureViewport();
    if (!rect) return;
    if (e.pointerId !== undefined && e.currentTarget.setPointerCapture) {
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    pointers.set(e.pointerId ?? 0, { x: e.clientX, y: e.clientY });
    if (isZoomInteractingRef.current) settleCamera(cameraRef.current);
    const { x, y, zoom } = cameraRef.current;
    const pinch = pinchGeometry(rect);
    if (pinch) {
      beginDrag(e.currentTarget);
      pinchRef.current = { distance: pinch.distance, zoom, world: screenToWorld(pinch.sx, pinch.sy) };
      return;
    }
    dragRef.current = {
      active: true,
      ctrlOrMeta: Boolean(e.ctrlKey || e.metaKey),
      moved: false,
      startX: e.clientX, startY: e.clientY, camX: x, camY: y,
    };
  };

  const handlePointerMove = (e: CanvasPointer) => {
    const rect = viewportRef.current ?? measureViewport();
    if (!rect) return;
    const drag = dragRef.current;
    if (drag.active) {
      const point = pointersRef.current.get(e.pointerId ?? 0);
      if (!point) return;
      point.x = e.clientX;
      point.y = e.clientY;
      const pinch = pinchRef.current;
      if (pinch) {
        const next = pinchGeometry(rect);
        if (!next) return;
        updateCamera(computeAnchoredCameraForZoom({
          zoom: pinch.zoom * next.distance / pinch.distance,
          width: rect.width, height: rect.height, anchorSx: next.sx, anchorSy: next.sy,
          anchorWorldX: pinch.world.x, anchorWorldY: pinch.world.y,
          minZoom: isOfficialFull ? 0.025 : 0.3, maxZoom: isOfficialFull ? 0.75 : 2.2,
        }));
      } else {
        const dx = e.clientX - drag.startX;
        const dy = e.clientY - drag.startY;
        const threshold = e.pointerType === 'touch' ? 5 : 4;
        if (!drag.moved && Math.abs(dx) <= threshold && Math.abs(dy) <= threshold) return;
        if (!drag.moved) beginDrag(e.currentTarget);
        updateCamera({ ...cameraRef.current, x: drag.camX + dx, y: drag.camY + dy });
      }
      scheduleCanvasDraw();
      return;
    }

    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const isZooming = isZoomInteractingRef.current;
    const clusterHit = isZooming ? null : hitTestClusterNode(sx, sy);
    const hit = isZooming || clusterHit ? null : hitTestNode(sx, sy);
    const action = resolveCanvasHoverMoveAction({
      isDragging: false,
      isZooming,
      hasClusterHit: Boolean(clusterHit),
      hitNodeId: hit,
      tooltipOverflowing: tooltipOverflowing || interactiveTooltip,
      currentHoveredNodeId: hoveredNodeId,
    });

    if (action.mode === 'zoom') return;
    if (action.mode === 'cluster' && clusterHit) {
      if (hoveredClusterNode?.id === clusterHit.id) {
        if (clusterTooltipRef.current) {
          clusterTooltipRef.current.style.left = `${Math.min(sx + 18, rect.width - 335)}px`;
          clusterTooltipRef.current.style.top = `${Math.min(sy + 18, rect.height - 220)}px`;
        }
        return;
      }
      if (action.updateMousePos) setMousePos({ x: sx, y: sy });
      if (action.clearHoveredNode) setHoveredNodeId(null);
      setHoveredClusterNode(clusterHit);
      return;
    }

    if (hoveredClusterNode !== null) setHoveredClusterNode(null);
    if (action.mode === 'node' && hit !== null) {
      if (tooltipLeaveTimerRef.current !== null) {
        window.clearTimeout(tooltipLeaveTimerRef.current);
        tooltipLeaveTimerRef.current = null;
      }
      if (hit === hoveredNodeId) {
        if (tooltipRef.current && !interactiveTooltip) {
          const { left, top } = nodeTooltipPosition(sx, sy, rect.width, rect.height, tooltipHeight);
          tooltipRef.current.style.left = `${left}px`;
          tooltipRef.current.style.top = `${top}px`;
        }
        return;
      }
      if (action.updateMousePos) setMousePos({ x: sx, y: sy });
      setHoveredNodeId(hit);
    } else if (action.mode === 'grace') {
      // Freeze tooltip position during the brief grace window so the pointer can enter and scroll it
      if (tooltipLeaveTimerRef.current === null) {
        tooltipLeaveTimerRef.current = window.setTimeout(() => {
          tooltipLeaveTimerRef.current = null;
          if (!tooltipHoverRef.current) {
            setHoveredNodeId(null);
          }
        }, interactiveTooltip ? 450 : 180);
      }
    } else if (action.clearHoveredNode) {
      setHoveredNodeId((prev) => (prev === null ? prev : null));
    }
  };

  const finishPointer = (e: CanvasPointer, cancelled = false) => {
    const pointers = pointersRef.current;
    if (!pointers.delete(e.pointerId ?? 0)) return;
    if (e.pointerId !== undefined && e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    pinchRef.current = null;
    const remaining = pointers.values().next().value;
    const drag = dragRef.current;
    if (remaining) {
      // Continue a two-finger pinch as a pan without turning the last release into a tap.
      drag.startX = remaining.x;
      drag.startY = remaining.y;
      drag.camX = cameraRef.current.x;
      drag.camY = cameraRef.current.y;
      return;
    }
    drag.active = false;
    if (drag.moved) {
      drag.moved = false;
      if (e.currentTarget.style) e.currentTarget.style.cursor = '';
      if (hoveredNodeId !== null) setHoveredNodeId(null);
      if (hoveredClusterNode !== null) setHoveredClusterNode(null);
      settleCamera(cameraRef.current);
      return;
    }
    if (!cancelled) {
      const isCtrlUnalloc = Boolean(e.ctrlKey || e.metaKey || dragRef.current.ctrlOrMeta);
      const isWeaponSetShortcut = build.game === 'poe2' && isCtrlUnalloc && e.shiftKey;
      if (e.button !== 0 && e.button !== 2) return;
      const isMobileViewport = e.pointerType === 'touch' || (typeof window !== 'undefined' && window.innerWidth < 768);
      const rect = viewportRef.current ?? measureViewport();
      if (!rect) return;
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      if (e.button === 2 && !isCtrlUnalloc) {
        if (e.shiftKey || isPoe2FinderPreviewActive) return;
        const id = hitTestNode(sx, sy);
        const context = id === null ? undefined : contextForConqueredNotable(id);
        if (id !== null && context) openConquered(id, context.socketNodeId);
        else if (id !== null && tree.nodes[id]?.kind === 'jewel' && socketItem(build, id)) openJewelSocketModal(id, true);
        return;
      }
      if (isPoe2FinderPreviewActive) {
        const previewHitId = hitTestNode(sx, sy);
        if (previewHitId !== null) {
          setHighlightedNodeId(previewHitId);
          setHoveredNodeId(previewHitId);
          setMousePos({ x: sx, y: sy });
        }
        return;
      }
      const clickedCluster = hitTestClusterNode(sx, sy);
      if (clickedCluster) {
        if (isCtrlUnalloc) {
          if (clickedCluster.allocated) unallocatePassiveNode(clickedCluster.id);
          return;
        }
        if (isMobileViewport && !(clickedCluster.kind === 'jewel' && (clickedCluster.allocated || Boolean(clickedCluster.socketedItem)))) {
          setMobileInspectedNodeId(clickedCluster.id);
        }
        handleClusterNodeActivate(clickedCluster, isMobileViewport);
        return;
      }
      const clickedId = hitTestNode(sx, sy);
      if (clickedId !== null) {
        const clickedNode = tree.nodes[clickedId];
        if (build.game === 'poe2' && poe2FinderTarget !== null && poe2FinderPreview && clickedNode) {
          if (poe2FinderEligibleSet.has(clickedId) && poe2FinderToggleNodeRef.current) {
            poe2FinderToggleNodeRef.current(clickedId);
            setHighlightedNodeId(clickedId);
            setHoveredNodeId(clickedId);
            setMousePos({ x: sx, y: sy });
            return;
          }
          const previewSocket = tree.nodes[poe2FinderPreview.socketNodeId];
          const previewRadius = getJewelRadiusPx('Very Large', 'poe2', tree.version);
          const inPreviewRadius = previewSocket &&
            Math.hypot(clickedNode.x - previewSocket.x, clickedNode.y - previewSocket.y) <= previewRadius + 1;
          if (inPreviewRadius) {
            setHighlightedNodeId(clickedId);
            setHoveredNodeId(clickedId);
            setMousePos({ x: sx, y: sy });
            return;
          }
        }
        if (warbandParent && isWarbandPreviewNode(clickedNode?.name.en ?? '')) {
          if (!build.tree.allocatedNodeIds.includes(warbandParent.id)) togglePassiveNode(warbandParent.id);
          const afterTree = useWebPobStore.getState().build.tree;
          if (afterTree.allocatedNodeIds.includes(warbandParent.id)) {
            if (isMobileViewport) setMobileInspectedNodeId(warbandParent.id);
            else {
              setChoiceModalNodeId(warbandParent.id);
              setAttrModalNodeId(null);
              setMasteryModalNodeId(null);
            }
          }
          return;
        }
        const isAllocated = sharedSet.has(clickedId) || set1Set.has(clickedId) || set2Set.has(clickedId) || set3Set.has(clickedId);
        const isSelectableAttr = isPoe2SelectableAttributeNode(clickedNode, build.game) && timelessAnnotations.get(clickedId)?.mode !== 'replace' && !activeNodeOverrides?.[clickedId];
        const isPoe2VariantChoice = build.game === 'poe2' && Boolean(clickedNode?.variantEffects?.length);
        if (isWeaponSetShortcut) {
          const previousMode = useWebPobStore.getState().treePaintMode;
          const clickMode = resolveClickTreePaintMode({
            game: build.game,
            currentPaintMode: previousMode === 'set1' ? 'ws1' : previousMode === 'set2' ? 'ws2' : previousMode === 'set3' ? 'ws3' : 'shared',
            activeWeaponSet: build.activeWeaponSet,
            ctrlOrMetaKey: isCtrlUnalloc,
            shiftKey: e.shiftKey,
          });
          const targetMode = clickMode === 'ws1' ? 'set1' : clickMode === 'ws2' ? 'set2' : clickMode === 'ws3' ? 'set3' : 'shared';
          // The store keeps ordinary ascendancy nodes shared and routes Weapon Masteries to the chosen set.
          try {
            setTreePaintMode(targetMode);
            togglePassiveNode(clickedId);
          } finally {
            const postBuild = useWebPobStore.getState().build;
            setTreePaintMode(
              previousMode === 'set3' && !hasThirdWeaponSetState(postBuild) ? 'shared' : previousMode,
            );
          }
          if (isMobileViewport) setMobileInspectedNodeId(clickedId);
          const afterTree = useWebPobStore.getState().build.tree;
          if (isSelectableAttr && !isMobileViewport && (afterTree.allocatedNodeIds.includes(clickedId) || afterTree.weaponSet1NodeIds.includes(clickedId) || afterTree.weaponSet2NodeIds.includes(clickedId) || (afterTree.weaponSet3NodeIds ?? []).includes(clickedId))) setAttrModalNodeId(clickedId);
          return;
        }
        if (isCtrlUnalloc) {
          if (choiceModalNodeId === clickedId) setChoiceModalNodeId(null);
          if (clickedNode?.kind === 'mastery') {
            if (build.tree.masteryEffects[clickedId]) setMasteryEffect(clickedId, null);
          } else if (isAllocated) unallocatePassiveNode(clickedId);
          return;
        }
        if (choiceModalNodeId !== null && choiceModalNodeId !== clickedId) setChoiceModalNodeId(null);
        if (isMobileViewport) setMobileInspectedNodeId(clickedId);
        if (clickedNode?.kind === 'mastery' && clickedNode.masteryEffects?.length) {
          setMasteryModalNodeId(clickedId);
        } else if (clickedNode?.kind === 'jewel') {
          // Touch users confirm on the detail card. Mouse clicks retain the direct picker flow.
          if (isMobileViewport && window.innerWidth < 768 &&
              (e.pointerType === 'touch' || contextForSocket(clickedId) || !isAllocated)) return;
          if (isAllocated || socketItem(build, clickedId)) openJewelSocketModal(clickedId);
          // Direct clicks respect weapon-set paint mode. Explicit Allocate & Socket uses shared points.
          else if (build.game !== 'poe2' || treePaintMode === 'shared' || clickedNode.ascendancyId) {
            allocateJewelSocket(clickedId);
          }
        } else if (isPoe2VariantChoice) {
          if (!isAllocated) togglePassiveNode(clickedId);
          const afterTree = useWebPobStore.getState().build.tree;
          if (!isMobileViewport && afterTree.allocatedNodeIds.includes(clickedId)) {
            setChoiceModalNodeId(clickedId);
            setAttrModalNodeId(null);
            setMasteryModalNodeId(null);
          }
        } else if (isSelectableAttr) {
          if (!isAllocated) togglePassiveNode(clickedId);
          const afterTree = useWebPobStore.getState().build.tree;
          if (!isMobileViewport && (afterTree.allocatedNodeIds.includes(clickedId) || afterTree.weaponSet1NodeIds.includes(clickedId) || afterTree.weaponSet2NodeIds.includes(clickedId) || (afterTree.weaponSet3NodeIds ?? []).includes(clickedId))) setAttrModalNodeId(clickedId);
        } else if (!isAllocated) {
          togglePassiveNode(clickedId);
        } else if (!isMobileViewport) {
          unallocatePassiveNode(clickedId);
        }
      } else if (choiceModalNodeId !== null) {
        setChoiceModalNodeId(null);
      }
    }
  };

  const handlePointerLeave = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (dragRef.current.active) return;
    setHoveredClusterNode(null);
    if (e.relatedTarget instanceof Node && tooltipRef.current?.contains(e.relatedTarget)) return;
    if (!tooltipHoverRef.current) setHoveredNodeId(null);
  };

  // Older browsers without Pointer Events use the same gesture state machine.
  const adaptTouch = (e: React.TouchEvent<HTMLCanvasElement>, handle: (pointer: CanvasPointer) => void) => {
    for (const touch of Array.from(e.changedTouches)) {
      handle({
        currentTarget: e.currentTarget, clientX: touch.clientX, clientY: touch.clientY,
        pointerId: touch.identifier, pointerType: 'touch', button: 0,
        ctrlKey: false, metaKey: false, shiftKey: false,
      });
    }
  };

  // React delegates wheel events passively. Bind directly so cursor-centered
  // zoom can prevent page scrolling without a browser intervention error.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (dragRef.current.active || !e.deltaY) return;
      if (activeFinderFocusRef.current) activeFinderFocusRef.current.userMoved = true;
      const target = wheelZoomTargetRef.current;
      const rect = target ? viewportRef.current : measureViewport();
      if (!rect) return;
      if (!target) {
        cameraAnimRef.current = null;
        lastWheelFrameRef.current = performance.now();
      }
      wheelZoomTargetRef.current = accumulateWheelZoomTarget({
        currentCamera: cameraRef.current, currentTarget: target,
        width: rect.width, height: rect.height,
        cursorSx: e.clientX - rect.left, cursorSy: e.clientY - rect.top,
        deltaY: e.deltaY, deltaMode: e.deltaMode,
        minZoom: isOfficialFull ? 0.025 : 0.3, maxZoom: isOfficialFull ? 0.75 : 2.2,
      });
      isZoomInteractingRef.current = true;
      scheduleCanvasDraw();
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [isOfficialFull, measureViewport, scheduleCanvasDraw]);

  const resolveDisplayNodeById = (nodeId: number | null): PassiveNode | null => {
    if (nodeId === null) return null;
    const canonicalId = resolveCanonicalPassiveNodeId(tree, nodeId);
    const visible = visibleNodeMap.get(canonicalId);
    if (visible) return visible;
    const raw = tree.nodes[canonicalId];
    if (raw) return resolvePassiveNodeForClass(raw, build.game, build.classId, build.ascendancyId);
    const cluster = clusterNodeById.get(nodeId);
    return cluster ? {
      id: cluster.id, kind: cluster.kind,
      name: {
        en: cluster.name,
        zh: clusterLabel(cluster.name, cluster.nameZh, cluster.nameZhTw, 'zh-CN'),
        zhTw: clusterLabel(cluster.name, cluster.nameZh, cluster.nameZhTw, 'zh-TW'),
      },
      stats: cluster.stats, statsZh: cluster.statsZh,
      statsZhTw: cluster.statsZhTw,
      x: cluster.x, y: cluster.y, adjacent: [],
    } : null;
  };
  const hoveredNode = resolveDisplayNodeById(hoveredNodeId);
  const mobileInspectedNode = resolveDisplayNodeById(mobileInspectedNodeId);
  const masteryModalNode = resolveDisplayNodeById(masteryModalNodeId);
  const attrModalNode = resolveDisplayNodeById(attrModalNodeId);
  const choiceModalNode = resolveDisplayNodeById(choiceModalNodeId);
  const isNodeAllocated = (node: PassiveNode) => sharedSet.has(node.id) || set1Set.has(node.id) || set2Set.has(node.id) || set3Set.has(node.id) || (build.tree.clusterNodeIds ?? []).includes(node.id) || Boolean(clusterNodeById.get(node.id)?.allocated) || (node.kind === 'mastery' && Boolean(build.tree.masteryEffects[node.id]));
  const inspectedJewel = useMemo(() => {
    const node = mobileInspectedNode?.kind === 'jewel' ? mobileInspectedNode : hoveredNode;
    if (node?.kind !== 'jewel') return null;
    const points = isNodeAllocated(node) ? 0 : computeJewelSocketPointCost(build, node.id, tree).points;
    return { id: node.id, points, occupied: Boolean(socketItem(build, node.id)) };
  }, [mobileInspectedNode, hoveredNode, build, tree, allocatedTreeSet, clusterNodeById]);
  const activeChoiceModalNode =
    build.game === 'poe2' && choiceModalNode && choiceModalNode.variantEffects?.length && isNodeAllocated(choiceModalNode)
      ? choiceModalNode
      : null;
  useEffect(() => {
    if (choiceModalNodeId !== null && !activeChoiceModalNode) {
      setChoiceModalNodeId(null);
    }
  }, [choiceModalNodeId, activeChoiceModalNode]);
  const effectiveAttributeChoice = (node: PassiveNode) => isPoe2SelectableAttributeNode(node, build.game) && timelessAnnotations.get(node.id)?.mode !== 'replace' && !activeNodeOverrides?.[node.id]
    ? build.tree.attributeOverrides?.[node.id] : undefined;

  const formatTimelessStats = (ann: TimelessNodeAnnotation) => formatPassiveEffectStats(ann, locale, build.game);

  const getDisplayStats = (node: PassiveNode): string[] => {
    const choice = effectiveAttributeChoice(node);
    if (choice) return formatPoe2ChosenAttributeDisplay(node, choice, locale).stats;
    const cluster = clusterNodeById.get(node.id);
    if (cluster) return formatPassiveEffectStats(cluster, locale, 'poe1');
    return formatPassiveNodeDisplayStats(node, locale, build.game, build.tree.masteryEffects?.[node.id]);
  };

  const resolveEffectiveNodeDisplay = (node: PassiveNode) => {
    const timelessAnn = timelessAnnotations.get(node.id);
    const isTimelessReplace = timelessAnn?.mode === 'replace';
    const override = !isTimelessReplace && timelessAnn?.mode !== 'conquered_pending'
      ? activeNodeOverrides?.[node.id] : undefined;
    const chosenAttr = effectiveAttributeChoice(node);
    const attributeDisplay = chosenAttr ? formatPoe2ChosenAttributeDisplay(node, chosenAttr, locale) : undefined;
    const selectedVariant =
      !isTimelessReplace && !override && !chosenAttr && build.game === 'poe2'
        ? getSelectedPassiveVariantEffect(node, build.tree.masteryEffects?.[node.id])
        : undefined;
    const title = isTimelessReplace
      ? formatTimelessNodeTitle(node.name, timelessAnn, locale)
      : override
        ? overrideLabel(override, locale)
        : selectedVariant
          ? `${localizeText(node.name, locale)} — ${localizeText(selectedVariant.name, locale)}`
          : localizeText(node.name, locale);
    const secondaryTitle = !isTimelessReplace && override
      ? uiText(
          locale,
          `原天赋：${localizeText(node.name, locale)}`,
          `Original: ${localizeText(node.name, locale)}`,
          `原天賦：${localizeText(node.name, locale)}`,
        )
      : null;
    return {
      timelessAnn,
      isTimelessReplace,
      override,
      chosenAttr,
      title: attributeDisplay?.title ?? title,
      secondaryTitle: attributeDisplay?.secondaryTitle ?? secondaryTitle,
    };
  };

  useLayoutEffect(() => {
    if (!hoveredNodeId) {
      setTooltipOverflowing(false);
      tooltipHoverRef.current = false;
      return;
    }
    const el = tooltipRef.current;
    if (!el) return;
    const measured = el.offsetHeight;
    if (measured > 0) {
      setTooltipHeight(measured);
    }
    setTooltipOverflowing(el.scrollHeight > el.clientHeight + 1);
  }, [hoveredNodeId, timelessAnnotations, hoveredPower, locale, activeNodeOverrides, build.tree.attributeOverrides, build.tree.masteryEffects]);

  useEffect(() => {
    return () => {
      if (tooltipLeaveTimerRef.current !== null) {
        window.clearTimeout(tooltipLeaveTimerRef.current);
      }
    };
  }, []);

  const activeRightDrawer = resolveActiveTreeRightDrawer({
    heatmapEnabled, powerDrawerOpen, jumpDrawerOpen, allocatedDrawerOpen,
    compareDrawerOpen: treeCompareEnabled && compareDrawerOpen,
    hasCompareSpec: Boolean(effectiveCompareSpec),
  });
  const cameraButtonClass = 'flex h-8 w-8 items-center justify-center rounded text-zinc-300 hover:bg-[#252d42] hover:text-amber-200';
  const toolItemClass = 'flex w-full items-center gap-2 rounded px-2 py-2 text-left hover:bg-[#252d42]';
  const closeTreeTools = () => { setToolsMenuOpen(false); setMobileToolsOpen(false); };
  const firstTimelessContext = equippedPoe2Contexts[0];
  const craftTools = (menu = false) => (
    <div className="space-y-1 border-b border-[#2d3650] pb-1">
      <div className="px-2 py-1 text-[10px] text-zinc-400">{uiText(locale, '工艺与珠宝', 'Craft & Jewels', '工藝與珠寶')}</div>
      {firstTimelessContext && <button type="button" role={menu ? 'menuitem' : undefined} data-testid="open-poe2-conquered-notables-btn"
        onClick={() => { closeTreeTools(); openConquered(undefined, firstTimelessContext.socketNodeId); }} className={toolItemClass + ' text-purple-200'}>
        {uiText(locale, '永恒珠宝征服核心天赋', 'Timeless Conquered Notables', '永恆珠寶征服核心天賦')}
      </button>}
      {build.game === 'poe2' && <button type="button" role={menu ? 'menuitem' : undefined} data-testid="open-poe2-jewel-workshop-btn" onClick={() => { closeTreeTools(); setWorkshopSocket(0); }} className={toolItemClass + ' text-purple-200'}>{uiText(locale, 'PoE 2 特殊珠宝工坊', 'PoE 2 Jewel Workshop', 'PoE 2 特殊珠寶工坊')}</button>}
      {build.game === 'poe2' && <button type="button" role={menu ? 'menuitem' : undefined} data-testid="open-poe2-timeless-finder-btn"
        onClick={event => { closeTreeTools(); openPoe2Finder({ socketNodeId: firstTimelessContext?.socketNodeId ?? 0 }, event?.currentTarget); }}
        className={toolItemClass + ' text-purple-200'}>
        {uiText(locale, '永恒珠宝种子查找', 'Timeless Jewel Finder', '永恆珠寶種子搜尋')}
      </button>}
      {build.game === 'poe1' && <button type="button" role={menu ? 'menuitem' : undefined} data-testid="open-timeless-finder-btn" onClick={() => { closeTreeTools(); setFinderSocket(0); }} className={toolItemClass + ' text-amber-200'}>{t(locale, 'timeless.open')}</button>}
      <button type="button" role={menu ? 'menuitem' : undefined} data-testid="tree-open-anoint-btn" onClick={() => { closeTreeTools(); setAnointOpen(true); }} className={toolItemClass + ' text-amber-200'}>{plannerText(locale, 'Anoint', '涂油', '塗油')}</button>
      {build.game === 'poe1' && <button type="button" role={menu ? 'menuitem' : undefined} data-testid="open-tattoo-modal-btn" onClick={() => { closeTreeTools(); setTattooOpen(true); }} className={toolItemClass + ' text-teal-200'}>{plannerText(locale, 'Tattoo / Runegraft', '纹身 / 符文嫁接', '紋身 / 符文嫁接')}</button>}
    </div>
  );

  const canvasCursorClass = hoveredNodeId !== null || hoveredClusterNode !== null ? 'cursor-pointer' : 'cursor-default';
  const conqueredContext = contextForSocket(conqueredFocus?.socketNodeId);

  return (
    <div ref={containerRef} className="pob-tree relative flex-1 w-full h-full overflow-hidden select-none">
      {conqueredFocus && conqueredContext && !isPoe2FinderPreviewActive && <Suspense fallback={null}>
        <ConqueredNotableModal key={`${conqueredFocus.socketNodeId}:${conqueredFocus.nodeId ?? ''}`}
          context={conqueredContext} annotations={equippedTimelessAnnotations} initialNodeId={conqueredFocus.nodeId} onClose={closeConquered} />
      </Suspense>}
      {workshopSocket !== null && build.game === 'poe2' && <Suspense fallback={null}>
        <Poe2Workshop socketNodeId={workshopSocket || undefined} onClose={closeWorkshop} onOpenPicker={openJewelPicker}
          hidden={poe2FinderTarget !== null}
          onOpenTimelessFinder={opts => {
            setRawPoe2FinderTarget({
              socketNodeId: opts.socketNodeId,
              initialJewelKey: opts.jewelKey,
              initialConqueror: opts.conqueror,
              initialExactSeed: opts.seed,
              initialDesecratedOverrides: opts.desecratedOverrides,
              initialDesecratedPassiveGrants: opts.desecratedPassiveGrants,
              sessionEpoch: buildSessionEpoch,
            });
          }} />
      </Suspense>}
      {poe2FinderTarget !== null && build.game === 'poe2' && <Suspense fallback={null}>
        <Poe2TimelessFinder
          key={poe2FinderTarget.sessionEpoch}
          {...poe2FinderTarget}
          dockedToTree
          onPreviewChange={setPoe2FinderPreview}
          onLocateNode={focusPoe2FinderCanvas}
          onRegisterCanvasNodeToggle={registerPoe2FinderCanvasToggle}
          onClose={closePoe2Finder}
        />
      </Suspense>}
      {poe2FinderTarget !== null && poe2FinderPreview && build.game === 'poe2' && (
        <div
          style={dockedDrawerEdgePx > 0 ? { left: `${dockedDrawerEdgePx + 12}px` } : undefined}
          className="pointer-events-none hidden lg:flex items-center justify-center absolute top-3 left-[460px] xl:left-[520px] right-3 z-20"
        >
          <div
            data-testid="poe2-timeless-canvas-hud"
            className="pointer-events-auto inline-flex max-w-full items-center gap-2 rounded-[var(--radius)] border border-[var(--hair)] bg-[color-mix(in_srgb,var(--plate)_92%,transparent)] px-3 py-1.5 text-xs text-[var(--ink)] shadow-[0_8px_24px_rgba(0,0,0,0.55)] backdrop-blur-sm"
          >
            <Sparkles size={13} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
            <span className="min-w-0 truncate font-medium text-[var(--lit)]">
              {poe2FinderPreview.previewSeed
                ? uiText(
                    locale,
                    `大画布实时预览 · 种子 #${poe2FinderPreview.previewSeed.seed}（悬停节点看词缀，点「装备」前不改构筑）`,
                    `Live Canvas Preview · Seed #${poe2FinderPreview.previewSeed.seed} (hover nodes to inspect; build unchanged until Equip)`,
                    `大畫布即時預覽 · 種子 #${poe2FinderPreview.previewSeed.seed}（懸停節點看詞綴，點「裝備」前不改構築）`,
                  )
                : uiText(
                    locale,
                    `插槽 #${poe2FinderPreview.socketNodeId} 大圈 · 点击圆圈内核心天赋可直接增减目标`,
                    `Socket #${poe2FinderPreview.socketNodeId} radius · Click notables in circle to toggle targets`,
                    `插槽 #${poe2FinderPreview.socketNodeId} 大圈 · 點擊圓圈內核心天賦可直接增減目標`,
                  )}
            </span>
            <button
              type="button"
              data-testid="poe2-timeless-canvas-center-btn"
              onClick={() => focusPoe2FinderCanvas(poe2FinderPreview.socketNodeId, 'socket_radius')}
              className="shrink-0 rounded-[var(--small)] border border-[var(--hair)] bg-[var(--fade)] px-2 py-0.5 text-[11px] font-semibold text-[var(--lit)] hover:border-[var(--accent)]"
            >
              {uiText(locale, '居中大圈', 'Center Socket', '置中大圈')}
            </button>
          </div>
        </div>
      )}
      {anointOpen && <Suspense fallback={null}><AnointSelectorModal onClose={closeAnoint} /></Suspense>}
      {tattooOpen && build.game === 'poe1' && <Suspense fallback={null}><TattooNodeModal onClose={closeTattoo} /></Suspense>}
      {finderSocket !== null && build.game === 'poe1' && <Suspense fallback={null}><TimelessFinder socketNodeId={finderSocket || undefined} onClose={closeFinder} /></Suspense>}
      {endgameBuilderSocket !== null && build.game === 'poe1' && <Suspense fallback={null}><EndgameJewelBuilder socketNodeId={endgameBuilderSocket || undefined} onClose={closeEndgameBuilder} /></Suspense>}
      <canvas
        ref={canvasRef}
        onContextMenu={e => {
          if (e.ctrlKey || e.metaKey) { e.preventDefault(); return; }
          if (e.shiftKey) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const id = hitTestNode(e.clientX - rect.left, e.clientY - rect.top);
          if (id !== null && (contextForConqueredNotable(id) || (tree.nodes[id]?.kind === 'jewel' && socketItem(build, id)))) e.preventDefault();
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishPointer}
        onPointerCancel={e => finishPointer(e, true)}
        onLostPointerCapture={e => finishPointer(e, true)}
        onPointerLeave={handlePointerLeave}
        {...(typeof PointerEvent === 'undefined' && {
          onMouseDown: handlePointerDown,
          onMouseMove: handlePointerMove,
          onMouseUp: finishPointer,
          onMouseLeave: (e: React.MouseEvent<HTMLCanvasElement>) => {
            finishPointer(e, true);
            handlePointerLeave(e);
          },
          onTouchStart: (e: React.TouchEvent<HTMLCanvasElement>) => adaptTouch(e, handlePointerDown),
          onTouchMove: (e: React.TouchEvent<HTMLCanvasElement>) => adaptTouch(e, handlePointerMove),
          onTouchEnd: (e: React.TouchEvent<HTMLCanvasElement>) => adaptTouch(e, finishPointer),
          onTouchCancel: (e: React.TouchEvent<HTMLCanvasElement>) => adaptTouch(e, p => finishPointer(p, true)),
        })}
        className={`w-full h-full block touch-none ${canvasCursorClass}`}
      />

      {/* Mobile & Compact Tablet Top Overlay (< xl) */}
      <div data-testid="mobile-tree-top-overlay" className={`flex xl:hidden flex-col gap-1.5 absolute top-2 left-2 right-2 z-20 pointer-events-none ${isPoe2FinderOpen ? 'lg:hidden' : ''}`}>
        <div className="pob-tree-search flex items-center gap-1.5 pointer-events-auto">
          <div className="relative flex-1 min-w-0">
            <Search className="pob-search-icon w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              data-testid="mobile-tree-search-input"
              aria-label={t(locale, 'tree.searchMobilePlaceholder')}
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setSearchIdx(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') jumpToSearchMatch(searchIdx + 1);
              }}
              placeholder={t(locale, 'tree.searchMobilePlaceholder')}
              style={
                compiledSearch.mode === 'regex-fallback'
                  ? { borderColor: 'rgba(245, 158, 11, 0.6)' }
                  : undefined
              }
              className={`pob-input rounded-md pl-8 ${
                compiledSearch.mode === 'regex' || compiledSearch.mode === 'regex-fallback'
                  ? 'pr-16'
                  : searchQuery.trim()
                    ? 'pr-10'
                    : 'pr-2.5'
              } py-1.5 text-xs w-full shadow-lg`}
            />
            {searchQuery.trim() && (
              <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                {compiledSearch.mode === 'regex' && (
                  <span
                    data-testid="mobile-tree-search-regex-badge"
                    title={t(locale, 'tree.searchRegexActive')}
                    className="text-[9px] font-mono leading-none px-1 py-0.5 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/35 select-none"
                  >
                    .*
                  </span>
                )}
                {compiledSearch.mode === 'regex-fallback' && (
                  <span
                    data-testid="mobile-tree-search-regex-fallback"
                    title={t(locale, 'tree.searchRegexFallback')}
                    className="text-[9px] font-mono leading-none px-1 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 select-none"
                  >
                    Aa
                  </span>
                )}
                <span className="text-[10px] text-amber-300 font-mono tabular-nums pointer-events-none">
                  {matchedSearchList.length}
                </span>
              </div>
            )}
          </div>
          {matchedSearchList.length > 0 && (
            <button
              type="button"
              data-testid="tree-search-next-btn"
              onClick={() => jumpToSearchMatch(searchIdx + 1)}
              className="p-1.5 rounded bg-amber-500/20 border border-amber-500/40 text-amber-200 cursor-pointer shrink-0"
              title={uiText(locale, '跳转下一个匹配', 'Jump to next match', '跳轉下一個匹配')}
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            data-testid="mobile-tree-quick-timeless-finder-btn"
            aria-label={uiText(locale, '永恒珠宝', 'Timeless', '永恆珠寶')}
            onClick={event => {
              closeTreeTools();
              setJumpDrawerOpen(false);
              setPowerDrawerOpen(false);
              setAllocatedDrawerOpen(false);
              if (build.game === 'poe2') openPoe2Finder({ socketNodeId: firstTimelessContext?.socketNodeId ?? 0 }, event?.currentTarget);
              else setFinderSocket(0);
            }}
            title={uiText(locale, '打开永恒珠宝种子查找', 'Open Timeless Jewel Finder', '開啟永恆珠寶種子搜尋')}
            className="flex items-center justify-center gap-1 px-2 py-1.5 rounded border border-[var(--hair)] bg-[var(--fade)] text-xs font-semibold text-[var(--lit)] hover:border-[var(--accent)] cursor-pointer shrink-0 whitespace-nowrap transition"
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0 text-[var(--accent)]" />
            <span className="hidden sm:inline">{uiText(locale, '永恒珠宝', 'Timeless', '永恆珠寶')}</span>
          </button>
          <button
            type="button"
            data-testid="mobile-tree-tools-btn"
            onClick={() => setMobileToolsOpen((v) => !v)}
            className={`flex items-center gap-1 px-2 py-1.5 rounded border text-xs font-semibold cursor-pointer shrink-0 whitespace-nowrap transition ${
              mobileToolsOpen
                ? 'bg-amber-500/25 border-amber-400/50 text-amber-200'
                : 'bg-[#141824]/92 border-[#2a3147] text-zinc-200'
            }`}
            aria-expanded={mobileToolsOpen}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>{uiText(locale, '工具', 'Tools')}</span>
          </button>
          {treeFocusMode && (
            <button
              type="button"
              data-testid="tree-exit-focus-btn"
              onClick={() => setTreeFocusMode(false)}
              title={uiText(locale, '退出专注 (F)', 'Exit Focus (F)', '退出專注 (F)')}
              aria-label={uiText(locale, '退出专注 (F)', 'Exit Focus (F)', '退出專注 (F)')}
              className="flex items-center gap-1 px-2 py-1.5 rounded border border-amber-400/60 bg-amber-500/20 text-xs font-semibold text-amber-200 cursor-pointer shrink-0 whitespace-nowrap"
            >
              <Minimize2 className="w-3.5 h-3.5" />
              <span>{uiText(locale, '退出专注', 'Exit Focus', '退出專注')}</span>
            </button>
          )}
        </div>

        {build.game === 'poe2' && (poe2Points || (allocatedTribute.active && !showDesktopTributePill)) && (
          <div className="flex items-center gap-1.5 min-w-0">
            {poe2Points && (
              <div className="min-w-0 flex-1">
                <Poe2PassivePointsBar
                  variant="mobile-strip"
                  locale={locale}
                  summary={poe2Points}
                  paintMode={treePaintMode}
                  onSelectPaintMode={setTreePaintMode}
                  showAscendancyBadge={Boolean(ascendancyCenter)}
                  onFocusAscendancy={ascendancyCenter ? focusAscendancy : undefined}
                />
              </div>
            )}
            {allocatedTribute.active && !showDesktopTributePill && (
              <div
                data-testid="poe2-tribute-hud-pill"
                className="pointer-events-auto shrink-0 inline-flex items-center gap-1.5 rounded-md border border-lime-400/50 bg-[#0b150f]/95 px-2 py-1 text-[11px] leading-none shadow-lg whitespace-nowrap"
                aria-label={uiText(locale, `贡品 ${allocatedTribute.total}`, `Tribute ${allocatedTribute.total}`, `貢禮 ${allocatedTribute.total}`)}
              >
                <span className="font-semibold text-lime-200/90">
                  {uiText(locale, '贡品', 'Tribute', '貢禮')}
                </span>
                <span className="font-mono font-bold tabular-nums text-lime-100">
                  {allocatedTribute.total}
                </span>
              </div>
            )}
          </div>
        )}

        {mobileToolsOpen && (
          <div className="pointer-events-auto rounded-lg bg-[#0e121c]/95 border border-[#2a3147] p-2.5 shadow-2xl space-y-2 text-xs max-h-[calc(100dvh-12rem)] overflow-y-auto">
            {craftTools()}

            {build.game === 'poe2' && poe2Points && (
              <div className="flex flex-wrap items-center justify-between gap-1.5 pb-1.5 border-b border-[#20263a]">
                <span title={t(locale, 'tree.pointsShortcutHint')} className="text-[11px] text-zinc-400 shrink-0">{t(locale, 'tree.paintMode')}</span>
                <Poe2PassivePointsBar
                  variant="mobile-drawer"
                  locale={locale}
                  summary={poe2Points}
                  paintMode={treePaintMode}
                  onSelectPaintMode={setTreePaintMode}
                />
              </div>
            )}

            <div className="grid grid-cols-3 gap-1.5">
              <button type="button" onClick={() => { fitAllocated(); setMobileToolsOpen(false); }} className="flex items-center justify-center gap-1 px-2 py-1.5 rounded border border-cyan-500/45 bg-cyan-500/15 text-cyan-200">
                <Scan className="w-3.5 h-3.5" />{uiText(locale, '框选', 'Fit', '框選')}
              </button>
              {ascendancyCenter && (
                <button
                  type="button"
                  onClick={() => {
                    focusAscendancy();
                    setMobileToolsOpen(false);
                  }}
                  className={`flex items-center justify-center gap-1 px-2 py-1.5 rounded border cursor-pointer whitespace-nowrap ${
                    poe2Points?.isAscendancyOverCap
                      ? 'bg-rose-500/25 border-rose-500/60 text-rose-200'
                      : 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {poe2Points
                      ? uiText(
                          locale,
                          `升华 ${poe2Points.ascendancyUsed}/${poe2Points.ascendancyBudget}`,
                          `Asc ${poe2Points.ascendancyUsed}/${poe2Points.ascendancyBudget}`,
                          `昇華 ${poe2Points.ascendancyUsed}/${poe2Points.ascendancyBudget}`,
                        )
                      : uiText(locale, `升华 ${calc.ascendancyPoints ?? 0}/8`, `Asc ${calc.ascendancyPoints ?? 0}/8`)}
                  </span>
                </button>
              )}
              {secondaryAscendancyCenter && bloodlineDef && (
                <button
                  type="button"
                  data-testid="mobile-focus-bloodline-btn"
                  onClick={() => {
                    focusSecondaryAscendancy();
                    setMobileToolsOpen(false);
                  }}
                  className="flex items-center justify-center gap-1 px-2 py-1.5 rounded bg-rose-500/15 border border-rose-500/45 text-rose-200 cursor-pointer whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span>{uiText(locale, `血脉 ${bloodlineAllocatedCount}`, `Bloodline ${bloodlineAllocatedCount}`, `血脈 ${bloodlineAllocatedCount}`)}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  centerOnBuild();
                  setMobileToolsOpen(false);
                }}
                className="flex items-center justify-center gap-1 px-2 py-1.5 rounded bg-[#141824] border border-[#2a3147] text-zinc-200 cursor-pointer whitespace-nowrap"
              >
                <Crosshair className="w-3.5 h-3.5 shrink-0" />
                <span>{uiText(locale, '定位BD', 'Focus')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  fitWholeTree();
                  setMobileToolsOpen(false);
                }}
                className="flex items-center justify-center gap-1 px-2 py-1.5 rounded bg-[#141824] border border-[#2a3147] text-zinc-200 cursor-pointer whitespace-nowrap"
              >
                <Maximize2 className="w-3.5 h-3.5 shrink-0" />
                <span>{uiText(locale, '全景', 'Fit All')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setHeatmapEnabled((v) => {
                    const next = !v;
                    if (next) {
                      setJumpDrawerOpen(false);
                      setAllocatedDrawerOpen(false);
                      setPowerDrawerOpen(true);
                    }
                    return next;
                  });
                  setMobileToolsOpen(false);
                }}
                className={`flex items-center justify-center gap-1 px-2 py-1.5 rounded border cursor-pointer whitespace-nowrap ${
                  heatmapEnabled
                    ? 'bg-orange-500/25 border-orange-400/60 text-orange-200'
                    : 'bg-[#141824] border-[#2a3147] text-zinc-200'
                }`}
              >
                <Flame className="w-3.5 h-3.5 shrink-0" />
                <span>{uiText(locale, '热力图', 'Power')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setJumpDrawerOpen((open) => {
                    const next = !open;
                    if (next) {
                      setPowerDrawerOpen(false);
                      setAllocatedDrawerOpen(false);
                    }
                    return next;
                  });
                  setMobileToolsOpen(false);
                }}
                className={`flex items-center justify-center gap-1 px-2 py-1.5 rounded border cursor-pointer whitespace-nowrap ${
                  jumpDrawerOpen
                    ? 'bg-cyan-500/25 border-cyan-400/60 text-cyan-200'
                    : 'bg-[#141824] border-[#2a3147] text-zinc-200'
                }`}
              >
                <Gem className="w-3.5 h-3.5 shrink-0" />
                <span>{uiText(locale, '基石/槽', 'Keystones', '關鍵天賦')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setAllocatedDrawerOpen((open) => {
                    const next = !open;
                    if (next) {
                      setPowerDrawerOpen(false);
                      setJumpDrawerOpen(false);
                    }
                    return next;
                  });
                  setMobileToolsOpen(false);
                }}
                className={`flex items-center justify-center gap-1 px-2 py-1.5 rounded border cursor-pointer whitespace-nowrap ${
                  allocatedDrawerOpen
                    ? 'bg-emerald-500/25 border-emerald-400/60 text-emerald-200'
                    : 'bg-[#141824] border-[#2a3147] text-zinc-200'
                }`}
              >
                <ListTree className="w-3.5 h-3.5 shrink-0" />
                <span>{uiText(locale, '已点总览', 'Allocated')}</span>
              </button>
              <button
                type="button"
                onClick={() => zoomAtCenter(1.25)}
                className="flex items-center justify-center gap-1 px-2 py-1.5 rounded bg-[#141824] border border-[#2a3147] text-zinc-200 cursor-pointer whitespace-nowrap"
              >
                <ZoomIn className="w-3.5 h-3.5 shrink-0" />
                <span>{uiText(locale, '放大', 'Zoom +')}</span>
              </button>
              <button
                type="button"
                onClick={() => zoomAtCenter(0.8)}
                className="flex items-center justify-center gap-1 px-2 py-1.5 rounded bg-[#141824] border border-[#2a3147] text-zinc-200 cursor-pointer whitespace-nowrap"
              >
                <ZoomOut className="w-3.5 h-3.5 shrink-0" />
                <span>{uiText(locale, '缩小', 'Zoom -')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  exportTreePng();
                  setMobileToolsOpen(false);
                }}
                className="flex items-center justify-center gap-1 px-2 py-1.5 rounded bg-[#141824] border border-sky-500/35 text-sky-300 cursor-pointer whitespace-nowrap"
              >
                <Camera className="w-3.5 h-3.5 shrink-0" />
                <span>{uiText(locale, '导出PNG', 'PNG')}</span>
              </button>
            </div>

            <div className="flex items-center justify-between pt-1 border-t border-[#20263a]">
              <span className="min-w-0 flex items-center gap-1 text-[10px] font-mono text-zinc-500">
                {versionSelect(true)}
                {dataLoading
                  ? uiText(locale, '加载官方天赋树中...', 'Loading official tree...')
                  : `${visibleNodes.length.toLocaleString()} ${uiText(locale, '节点', 'nodes', '節點')}`}
              </span>
              <button
                type="button"
                onClick={() => {
                  resetPassiveTree();
                  setMobileToolsOpen(false);
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#141824] border border-rose-500/30 text-[11px] text-rose-300 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                {t(locale, 'tree.resetTree')}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Desktop Top Overlay Controls (xl+) */}
      <div data-testid="tree-top-bar" style={toolsMenuOpen ? { zIndex: 40 } : undefined} className={`${isPoe2FinderOpen ? 'hidden' : 'hidden xl:flex'} absolute top-2.5 left-2.5 right-2.5 z-20 items-center justify-between gap-1.5 flex-nowrap pointer-events-none max-h-10`}>
        {/* Bilingual Search with Jump-to-Match */}
        <div className="pob-tree-search flex items-center gap-1.5 min-w-0 shrink pointer-events-auto">
          <div className="relative shrink-0">
            <Search className="pob-search-icon w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              data-testid="tree-search-input"
              aria-label={t(locale, 'tree.searchPlaceholder')}
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setSearchIdx(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') jumpToSearchMatch(searchIdx + 1);
              }}
              placeholder={t(locale, 'tree.searchPlaceholder')}
              style={
                compiledSearch.mode === 'regex-fallback'
                  ? { borderColor: 'rgba(245, 158, 11, 0.6)' }
                  : undefined
              }
              className={`pob-input rounded-md pl-8 ${
                compiledSearch.mode === 'regex' || compiledSearch.mode === 'regex-fallback'
                  ? 'pr-[4.5rem]'
                  : searchQuery.trim()
                    ? 'pr-10'
                    : 'pr-3'
              } py-1.5 text-xs w-52 lg:w-56 ${
                poe2Points && (poe2Points.hasThirdWeaponSet || poe2Points.weaponSet3Used > 0 || treePaintMode === 'set3')
                  ? 'xl:w-48 2xl:w-64'
                  : 'xl:w-64'
              } shadow-lg`}
            />
            {searchQuery.trim() && (
              <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
                {compiledSearch.mode === 'regex' && (
                  <span
                    data-testid="tree-search-regex-badge"
                    title={t(locale, 'tree.searchRegexActive')}
                    className="text-[9px] font-mono leading-none px-1 py-0.5 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/35 select-none"
                  >
                    .*
                  </span>
                )}
                {compiledSearch.mode === 'regex-fallback' && (
                  <span
                    data-testid="tree-search-regex-fallback"
                    title={t(locale, 'tree.searchRegexFallback')}
                    className="text-[9px] font-mono leading-none px-1 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 select-none"
                  >
                    Aa
                  </span>
                )}
                <span className="text-[10px] text-amber-300 font-mono tabular-nums pointer-events-none">
                  {matchedSearchList.length}
                </span>
              </div>
            )}
          </div>
          {matchedSearchList.length > 0 && (
            <button
              type="button"
              data-testid="tree-search-next-btn"
              onClick={() => jumpToSearchMatch(searchIdx + 1)}
              className="flex items-center gap-0.5 px-2 py-1.5 rounded bg-amber-500/20 border border-amber-500/40 text-amber-200 text-xs hover:bg-amber-500/30 cursor-pointer"
              title={uiText(locale, '跳转下一个匹配', 'Jump to next match', '跳轉下一個匹配')}
              aria-label={uiText(locale, '跳转下一个匹配', 'Jump to next match', '跳轉下一個匹配')}
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          )}
          <span className="inline-flex shrink-0 items-center gap-1 rounded bg-[#111521]/90 text-[10px] font-mono text-zinc-400 whitespace-nowrap">
            {versionSelect()}
            {dataLoading && <Loader2 className="w-3 h-3 animate-spin text-amber-300" aria-label={uiText(locale, '加载官方天赋树中...', 'Loading official tree...', '載入官方天賦樹中...')} />}
            <span className="hidden 2xl:inline">{visibleNodes.length.toLocaleString()} {uiText(locale, '节点', 'nodes', '節點')}</span>
          </span>
        </div>

        <div className="shrink-0 pointer-events-auto">
          {build.game === 'poe2' && poe2Points && (
            <Poe2PassivePointsBar
              variant="desktop"
              locale={locale}
              summary={poe2Points}
              paintMode={treePaintMode}
              onSelectPaintMode={setTreePaintMode}
            />
          )}
        </div>
        <div className="pob-tree-tools flex items-center gap-1 p-0.5 border shrink-0 pointer-events-auto">
          {ascendancyCenter && (
            <button
              type="button"
              onClick={focusAscendancy}
              title={localizedAscendancyName || build.ascendancyId}
              className={`flex items-center gap-1 px-2 py-1.5 rounded border text-xs cursor-pointer whitespace-nowrap shrink-0 ${
                poe2Points?.isAscendancyOverCap
                  ? 'bg-rose-500/25 border-rose-500/60 text-rose-200 hover:bg-rose-500/35'
                  : 'bg-amber-500/15 border-amber-500/40 text-amber-200 hover:bg-amber-500/25'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              {poe2Points
                ? uiText(
                    locale,
                    `升华 ${poe2Points.ascendancyUsed}/${poe2Points.ascendancyBudget}`,
                    `Asc ${poe2Points.ascendancyUsed}/${poe2Points.ascendancyBudget}`,
                    `昇華 ${poe2Points.ascendancyUsed}/${poe2Points.ascendancyBudget}`,
                  )
                : uiText(locale, `升华 ${calc.ascendancyPoints ?? 0}/8`, `Asc ${calc.ascendancyPoints ?? 0}/8`, `昇華 ${calc.ascendancyPoints ?? 0}/8`)}
            </button>
          )}
          {secondaryAscendancyCenter && bloodlineDef && (
            <button
              type="button"
              data-testid="focus-bloodline-btn"
              onClick={focusSecondaryAscendancy}
              title={locale === 'zh-TW' ? bloodlineDef.nameZhTw : localizeText(bloodlineDef.name, locale)}
              className="flex items-center gap-1 px-2 py-1.5 rounded bg-rose-500/15 border border-rose-500/45 text-xs text-rose-200 hover:bg-rose-500/25 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {uiText(
                locale,
                `血脉 (${bloodlineAllocatedCount})`,
                `Bloodline (${bloodlineAllocatedCount})`,
                `血脈 (${bloodlineAllocatedCount})`,
              )}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if ((jumpDrawerOpen || allocatedDrawerOpen) && heatmapEnabled) {
                setJumpDrawerOpen(false);
                setAllocatedDrawerOpen(false);
                setPowerDrawerOpen(true);
                return;
              }
              setHeatmapEnabled((v) => {
                const next = !v;
                if (next) {
                  setPowerDrawerOpen(true);
                  setJumpDrawerOpen(false);
                  setAllocatedDrawerOpen(false);
                }
                return next;
              });
            }}
            aria-label={uiText(locale, '热力图', 'Power', '熱力圖')}
            title={
              uiText(locale, '后台 Web Worker 计算高收益大点热力图（橙=DPS / 蓝=EHP）', 'Background Web Worker Node Power Heatmap (Orange=DPS / Blue=EHP)', '背景 Web Worker 計算高收益核心天賦熱力圖（橙=DPS / 藍=EHP）')
            }
            className={`flex h-[30px] min-w-[30px] justify-center items-center gap-1 px-1.5 2xl:px-2 rounded border text-xs cursor-pointer transition whitespace-nowrap shrink-0 ${
              heatmapEnabled
                ? 'bg-orange-500/25 border-orange-400/60 text-orange-200'
                : 'bg-[#141824]/90 border-[#2a3147] text-zinc-300 hover:text-orange-200'
            }`}
          >
            {heatmapLoading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Flame className="w-3.5 h-3.5" />
            )}
            <span className="hidden 2xl:inline">{uiText(locale, '热力图', 'Power', '熱力圖')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setJumpDrawerOpen((open) => {
                const next = !open;
                if (next) {
                  setPowerDrawerOpen(false);
                  setAllocatedDrawerOpen(false);
                }
                return next;
              });
            }}
            aria-label={uiText(locale, '基石/插槽', 'Keystones', '關鍵天賦/插槽')}
            title={
              uiText(locale, '快速跳转基石、珠宝插槽与已点大点', 'Quick-jump to Keystones, Jewel Sockets & allocated Notables', '快速跳至關鍵天賦、珠寶插槽與已配置的核心天賦')
            }
            className={`flex h-[30px] min-w-[30px] justify-center items-center gap-1 px-1.5 2xl:px-2 rounded border text-xs cursor-pointer transition whitespace-nowrap shrink-0 ${
              jumpDrawerOpen
                ? 'bg-cyan-500/25 border-cyan-400/60 text-cyan-200'
                : 'bg-[#141824]/90 border-[#2a3147] text-zinc-300 hover:text-cyan-200'
            }`}
          >
            <Gem className="w-3.5 h-3.5" />
            <span className="hidden 2xl:inline">{uiText(locale, '基石/插槽', 'Keystones', '關鍵天賦/插槽')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setAllocatedDrawerOpen((open) => {
                const next = !open;
                if (next) {
                  setPowerDrawerOpen(false);
                  setJumpDrawerOpen(false);
                }
                return next;
              });
            }}
            aria-label={uiText(locale, '已点总览', 'Allocated', '已點總覽')}
            title={
              uiText(locale, '查看已点天赋与聚合词缀总览', 'Allocated passives and aggregated modifiers overview')
            }
            className={`flex h-[30px] min-w-[30px] justify-center items-center gap-1 px-1.5 2xl:px-2 rounded border text-xs cursor-pointer transition whitespace-nowrap shrink-0 ${
              allocatedDrawerOpen
                ? 'bg-emerald-500/25 border-emerald-400/60 text-emerald-200'
                : 'bg-[#141824]/90 border-[#2a3147] text-zinc-300 hover:text-emerald-200'
            }`}
          >
            <ListTree className="w-3.5 h-3.5" />
            <span className="hidden 2xl:inline">{uiText(locale, '已点总览', 'Allocated', '已點總覽')}</span>
          </button>
          <button
            type="button"
            data-testid="tree-quick-timeless-finder-btn"
            aria-label={uiText(locale, '永恒珠宝', 'Timeless', '永恆珠寶')}
            onClick={event => {
              closeTreeTools();
              setJumpDrawerOpen(false);
              setPowerDrawerOpen(false);
              setAllocatedDrawerOpen(false);
              if (build.game === 'poe2') openPoe2Finder({ socketNodeId: firstTimelessContext?.socketNodeId ?? 0 }, event?.currentTarget);
              else setFinderSocket(0);
            }}
            title={build.game === 'poe2'
              ? uiText(locale, '一键打开永恒珠宝种子查找（支持最高秒伤/最高生存/大画布实时预览）', 'Open Timeless Jewel Finder (Best DPS / Best EHP / Live Canvas Preview)', '一鍵開啟永恆珠寶種子搜尋（支援最高秒傷/最高生存/大畫布即時預覽）')
              : uiText(locale, '打开永恒珠宝种子查找', 'Open Timeless Jewel Finder', '開啟永恆珠寶種子搜尋')}
            className="flex h-[30px] min-w-[30px] justify-center items-center gap-1 rounded border border-[var(--hair)] bg-[var(--fade)] px-1.5 2xl:px-2 text-xs font-semibold text-[var(--lit)] shadow-[0_0_10px_var(--halo)] hover:border-[var(--accent)] cursor-pointer whitespace-nowrap shrink-0 transition"
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0 text-[var(--accent)]" />
            <span className="hidden 2xl:inline">{uiText(locale, '永恒珠宝', 'Timeless', '永恆珠寶')}</span>
          </button>
          <div ref={toolsMenuRef} className="relative">
            <button
              ref={toolsMenuButtonRef}
              type="button"
              data-testid="tree-tools-menu-btn"
              aria-expanded={toolsMenuOpen}
              aria-haspopup="menu"
              onClick={() => setToolsMenuOpen(open => !open)}
              className="flex h-[30px] items-center gap-1 rounded border border-[#2a3147] bg-[#141824]/95 px-2 text-xs text-zinc-200 whitespace-nowrap"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              {uiText(locale, '工具', 'Tools', '工具')}
              <ChevronDown className="w-3 h-3" />
            </button>
            {toolsMenuOpen && (
              <div data-testid="tree-tools-popover" role="menu" aria-label={uiText(locale, '工具', 'Tools', '工具')} className="absolute right-0 top-full mt-1.5 w-60 z-30 rounded-lg bg-[#0e121c]/98 border border-[#2d3650] shadow-2xl p-1.5 space-y-1 text-xs">
                {craftTools(true)}
                <div className="border-t border-[#2d3650] pt-1 space-y-1">
                  <button type="button" role="menuitem" onClick={() => { exportTreePng(); setToolsMenuOpen(false); }} className={toolItemClass}>
                    <Camera className="w-3.5 h-3.5" />{uiText(locale, '导出树图', 'Export PNG', '匯出樹圖')}
                  </button>
                  <button type="button" role="menuitem" onClick={() => { resetPassiveTree(); setToolsMenuOpen(false); }} className={toolItemClass + ' text-rose-300'}>
                    <RotateCcw className="w-3.5 h-3.5" />{t(locale, 'tree.resetTree')}
                  </button>
                </div>
              </div>
            )}
          </div>
          {treeFocusMode ? (
            <button type="button" data-testid="tree-exit-focus-btn" onClick={() => setTreeFocusMode(false)} title={uiText(locale, '退出专注 (F)', 'Exit Focus (F)', '退出專注 (F)')} aria-label={uiText(locale, '退出专注 (F)', 'Exit Focus (F)', '退出專注 (F)')} className="flex h-[30px] items-center gap-1 whitespace-nowrap rounded border border-amber-400/60 bg-amber-500/20 px-2 text-xs text-amber-200">
              <Minimize2 className="w-3.5 h-3.5" />{uiText(locale, '退出专注 (F)', 'Exit Focus (F)', '退出專注 (F)')}
            </button>
          ) : (
            <button type="button" data-testid="tree-focus-mode-btn" onClick={toggleTreeFocusMode} title={uiText(locale, '专注画布 (F)', 'Focus Canvas (F)', '專注畫布 (F)')} aria-label={uiText(locale, '专注画布 (F)', 'Focus Canvas (F)', '專注畫布 (F)')} className="flex h-[30px] w-[30px] items-center justify-center rounded border border-[#2a3147] bg-[#141824]/95 text-zinc-200 hover:text-amber-200">
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {build.game === 'poe2' && allocatedTribute.active && showDesktopTributePill && (
        <div
          data-testid="poe2-tribute-hud-pill"
          className={`flex items-center justify-between gap-4 absolute ${windowWidth >= 1280 ? 'top-14' : 'top-3'} z-10 pointer-events-none transition-[right] duration-150 rounded border border-lime-400/45 bg-[#0b150f]/92 px-3 py-1.5 text-xs shadow-lg ${getTreeCameraControlsRightClass(activeRightDrawer)}`}
          aria-label={uiText(locale, `贡品 ${allocatedTribute.total}`, `Tribute ${allocatedTribute.total}`, `貢禮 ${allocatedTribute.total}`)}
        >
          <span className="font-semibold text-lime-200/90">
            {uiText(locale, '贡品', 'Tribute', '貢禮')}
          </span>
          <span className="font-mono font-bold tabular-nums text-lime-100">
            {allocatedTribute.total}
          </span>
        </div>
      )}

      <div data-testid="tree-camera-controls" className={`pob-tree-dock hidden md:flex flex-col gap-1 absolute bottom-14 z-10 pointer-events-auto transition-[right] duration-150 border p-1 ${getTreeCameraControlsRightClass(activeRightDrawer)}`}>
        <button type="button" onClick={() => zoomAtCenter(1.25)} title={t(locale, 'tree.zoomIn')} aria-label={t(locale, 'tree.zoomIn')} className={cameraButtonClass}><ZoomIn className="w-4 h-4" /></button>
        <button type="button" onClick={() => zoomAtCenter(0.8)} title={t(locale, 'tree.zoomOut')} aria-label={t(locale, 'tree.zoomOut')} className={cameraButtonClass}><ZoomOut className="w-4 h-4" /></button>
        <div className="border-t border-[#2a3147]" />
        <button type="button" onClick={centerOnBuild} title={uiText(locale, '定位BD', 'Center on Build', '定位BD')} aria-label={uiText(locale, '定位BD', 'Center on Build', '定位BD')} className={cameraButtonClass}><Crosshair className="w-4 h-4" /></button>
        <button type="button" onClick={fitAllocated} title={uiText(locale, '框选已点', 'Fit Allocated', '框選已點')} aria-label={uiText(locale, '框选已点', 'Fit Allocated', '框選已點')} className={cameraButtonClass}><Scan className="w-4 h-4" /></button>
        <button type="button" onClick={fitWholeTree} title={t(locale, 'tree.resetView')} aria-label={t(locale, 'tree.resetView')} className={cameraButtonClass}><Maximize2 className="w-4 h-4" /></button>
      </div>

      <div
        data-testid="tree-hud-jewel-pill"
        className="absolute bottom-14 left-2 md:left-3 z-10 inline-flex max-w-[calc(100%-1rem)] items-stretch overflow-hidden rounded-full border border-amber-400/60 bg-[#221c12]/95 text-xs font-semibold shadow-lg"
      >
        <button
          type="button"
          data-testid="tree-hud-jewel-sockets-btn"
          aria-expanded={jumpDrawerOpen && jumpFilter === 'jewel'}
          title={uiText(locale,
            `珠宝孔（已镶 ${jewelCounts.occupied} / 已点 ${jewelCounts.allocated}）`,
            `Jewel sockets (${jewelCounts.occupied} filled / ${jewelCounts.allocated} allocated)`,
            `珠寶孔（已鑲 ${jewelCounts.occupied} / 已點 ${jewelCounts.allocated}）`)}
          aria-label={uiText(locale,
            `珠宝孔（已镶 ${jewelCounts.occupied} / 已点 ${jewelCounts.allocated}）`,
            `Jewel sockets (${jewelCounts.occupied} filled / ${jewelCounts.allocated} allocated)`,
            `珠寶孔（已鑲 ${jewelCounts.occupied} / 已點 ${jewelCounts.allocated}）`)}
          onClick={() => {
            closeTreeTools();
            setHoveredNodeId(null);
            setHoveredClusterNode(null);
            setMobileInspectedNodeId(null);
            setPowerDrawerOpen(false);
            setAllocatedDrawerOpen(false);
            setJumpQuery('');
            setJumpFilter('jewel');
            setJumpDrawerOpen(true);
          }}
          className="flex min-w-0 items-center gap-1.5 px-2.5 py-1.5 text-amber-200 hover:bg-amber-900/80 cursor-pointer transition"
        >
          <Gem className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate tabular-nums">
            {uiText(locale,
              `珠宝孔 ${jewelCounts.occupied}/${jewelCounts.allocated}`,
              `Jewels ${jewelCounts.occupied}/${jewelCounts.allocated}`,
              `珠寶孔 ${jewelCounts.occupied}/${jewelCounts.allocated}`)}
          </span>
        </button>
        <span aria-hidden="true" className="my-1.5 w-px shrink-0 bg-amber-400/35" />
        <button
          type="button"
          data-testid="tree-hud-timeless-finder-btn"
          title={uiText(locale, '打开永恒珠宝种子查找', 'Open Timeless Jewel Finder', '開啟永恆珠寶種子搜尋')}
          onClick={event => {
            closeTreeTools();
            setHoveredNodeId(null);
            setHoveredClusterNode(null);
            setMobileInspectedNodeId(null);
            setPowerDrawerOpen(false);
            setAllocatedDrawerOpen(false);
            setJumpDrawerOpen(false);
            if (build.game === 'poe2') openPoe2Finder({ socketNodeId: firstTimelessContext?.socketNodeId ?? 0 }, event?.currentTarget);
            else setFinderSocket(0);
          }}
          className="flex shrink-0 items-center gap-1.5 bg-amber-400/12 px-2.5 py-1.5 text-[var(--lit)] hover:bg-amber-400/22 cursor-pointer transition"
        >
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
          <span>{uiText(locale, '查珠宝', 'Find Jewel', '查珠寶')}</span>
        </button>
      </div>

      {/* Bottom Hint Bar */}
      <div className="hidden md:block absolute bottom-3 left-3 pointer-events-none rounded bg-[#0d1018]/85 border border-[#252b3d] px-3 py-1 text-[11px] text-zinc-400">
        {t(locale, 'tree.hint')}
      </div>

      {treeCompareEnabled ? <>
      <div data-testid="tree-spec-bar" className="pob-tree-dock absolute bottom-2 left-2 right-2 md:left-auto md:bottom-3 md:right-3 z-10 pointer-events-auto flex items-center gap-1.5 border px-2 py-1.5 text-xs md:max-w-[600px]">
        <select data-testid="tree-spec-select" value={activeTreeSpecIdx} onChange={e => switchTreeSpec(Number(e.target.value))} className="pob-input rounded px-1 py-0.5 min-w-0 flex-1 md:max-w-[160px]" aria-label={uiText(locale, '天赋方案', 'Tree Spec', '天賦方案')}>
          {treeSpecs.map((spec, idx) => <option key={idx} value={idx}>{formatTreeSpecTitle(spec.title, locale)}</option>)}
        </select>
        <button data-testid="tree-spec-manage-btn" type="button" className="shrink-0 text-amber-200 px-1" onClick={() => setSpecManagerOpen(true)}>{uiText(locale, '管理…', 'Manage…', '管理…')}</button>
        {treeSpecs.length > 1 && <>
          <select data-testid="tree-spec-compare-select" value={effectiveCompareIdx ?? ''} onChange={e => selectCompare(e.target.value === '' ? null : Number(e.target.value))} aria-label={uiText(locale, '对比方案', 'Compare Spec', '對比方案')} className="pob-input rounded px-1 py-0.5 min-w-0 flex-1 md:max-w-[160px]">
            <option value="">{uiText(locale, '对比: 关', 'Compare: Off', '對比: 關')}</option>
            {treeSpecs.map((spec, idx) => idx === activeTreeSpecIdx ? null : <option key={idx} value={idx}>{uiText(locale, '对比', 'vs', '對比')} {formatTreeSpecTitle(spec.title, locale)}</option>)}
          </select>
          {effectiveCompareSpec && <button data-testid="tree-spec-compare-toggle" aria-expanded={compareDrawerOpen} aria-label={uiText(locale, '展开或收起属性对比', 'Expand or collapse stat comparison', '展開或收起屬性對比')} onClick={() => { const next = !compareDrawerOpen; setCompareDrawerOpen(next); if (next) { setJumpDrawerOpen(false); setAllocatedDrawerOpen(false); setHeatmapEnabled(false); } }} className="shrink-0 rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px]"><span className="text-emerald-400">+{diffAddedSet.size}</span> <span className="text-rose-400">−{diffRemovedSet.size}</span> {compareDrawerOpen ? '▾' : '▴'}</button>}
        </>}
      </div>
      {specManagerOpen && <ErrorBoundary scope="workspace" locale={locale} resetKeys={[specManagerOpen]}><Suspense fallback={null}><TreeSpecManagerModal onClose={closeSpecManager} onCompare={selectCompare} beforeStructureChange={() => selectCompare(null)} /></Suspense></ErrorBoundary>}
      {effectiveCompareSpec && (
        <ErrorBoundary scope="workspace" locale={locale} resetKeys={[effectiveCompareIdx]}>
          <Suspense fallback={null}>
            <TreeSpecCompareDrawer
              build={build}
              baseline={effectiveCompareSpec}
              calc={calc}
              calcReady={calcReady}
              dataLoading={dataLoading}
              calcError={calcError}
              locale={locale}
              treeRevision={treeRevision}
              diff={specDiff}
              open={compareDrawerOpen && !jumpDrawerOpen && !allocatedDrawerOpen && !heatmapEnabled}
              hasCompactWarband={false}
              onCollapse={() => setCompareDrawerOpen(false)}
              onClose={() => selectCompare(null)}
              onSwitch={() => { switchTreeSpec(effectiveCompareIdx!); selectCompare(activeTreeSpecIdx); }}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      </> : <>
      {/* Bottom-Right Multi-Spec Tree Switcher & Visual Diff Bar */}
      <div data-testid="tree-spec-bar" className="pob-tree-dock absolute bottom-2 left-2 right-2 md:left-auto md:bottom-3 md:right-3 z-10 pointer-events-auto flex items-center gap-1.5 border px-2 md:px-2.5 py-1.5 text-xs">
        <span className="hidden sm:inline text-[10px] uppercase tracking-wider text-zinc-400 font-semibold shrink-0">
          {uiText(locale, '天赋方案', 'Spec', '天賦方案')}
        </span>
        <select
          value={activeTreeSpecIdx}
          onChange={(e) => switchTreeSpec(Number(e.target.value))}
          className="pob-input rounded px-1.5 md:px-2 py-0.5 text-xs min-w-0 flex-1 md:flex-none md:max-w-[140px]"
          aria-label={uiText(locale, '天赋方案', 'Tree Spec', '天賦方案')}
        >
          {treeSpecs.map((spec, idx) => (
            <option key={`${spec.title}_${idx}`} value={idx}>
              {formatTreeSpecTitle(spec.title, locale)} ({formatTreeSpecPoints(Math.max(0, spec.allocatedNodeIds.length - 1), locale)})
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() =>
            addTreeSpec(
              uiText(locale, `方案 ${treeSpecs.length + 1}`, `Spec ${treeSpecs.length + 1}`, `方案 ${treeSpecs.length + 1}`),
              true,
            )
          }
          title={uiText(locale, '复制当前天赋树为新方案', 'Clone active tree into a new Spec', '複製目前天賦樹為新方案')}
          className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#161c2b] hover:bg-[#1e263a] border border-[#2e364f] text-[11px] text-amber-200 cursor-pointer shrink-0"
        >
          <Copy className="w-3 h-3" />
          {uiText(locale, '新方案', 'Clone', '新方案')}
        </button>
        {treeSpecs.length > 1 && (
          <>
            <button
              type="button"
              onClick={() => {
                deleteTreeSpec(activeTreeSpecIdx);
                setCompareSpecIdx(null);
              }}
              title={uiText(locale, '删除当前天赋方案', 'Delete active Tree Spec', '刪除目前天賦方案')}
              className="hidden sm:inline-block p-1 rounded text-zinc-400 hover:text-rose-400 border border-[#2e364f] cursor-pointer shrink-0"
            >
              <Trash2 className="w-3 h-3" />
            </button>
            <span className="h-4 w-px bg-[#2a3147] mx-0.5 shrink-0" />
            <GitCompare className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <select
              value={compareSpecIdx === null ? '' : String(compareSpecIdx)}
              onChange={(e) =>
                setCompareSpecIdx(e.target.value === '' ? null : Number(e.target.value))
              }
              className="pob-input rounded px-1.5 md:px-2 py-0.5 text-xs min-w-0 flex-1 md:flex-none max-w-[130px]"
              title={uiText(locale, '叠加高亮对比另一套天赋方案的增减节点', 'Highlight node diff against another Spec', '疊加醒目顯示另一套天賦方案的增減節點')}
            >
              <option value="">{uiText(locale, '对比差异: 关闭', 'Diff: Off', '對比差異: 關閉')}</option>
              {treeSpecs.map((spec, idx) =>
                idx === activeTreeSpecIdx ? null : (
                  <option key={`cmp_${idx}`} value={idx}>
                    {uiText(locale, '对比', 'vs', '對比')} {formatTreeSpecTitle(spec.title, locale)}
                  </option>
                ),
              )}
            </select>
            {compareSpecIdx !== null && compareSpecIdx !== activeTreeSpecIdx && (
              <span className="font-mono text-[11px] flex items-center gap-1 pl-0.5 shrink-0">
                <span className="text-emerald-400 font-semibold">+{diffAddedSet.size}</span>
                <span className="text-rose-400 font-semibold">-{diffRemovedSet.size}</span>
              </span>
            )}
          </>
        )}
      </div>

      </>}

      {/* Floating Top Power Nodes Efficiency Drawer (when Heatmap is active) */}
      {heatmapEnabled && !jumpDrawerOpen && !allocatedDrawerOpen && (
        <div data-testid="tree-power-drawer" className={`absolute ${getDesktopTreeTopDrawerClass({ hasCompactWarband: false })} z-20 w-[calc(100%-1rem)] sm:w-72 flex flex-col rounded-lg bg-[#0e121c]/95 border border-orange-500/40 shadow-2xl overflow-hidden pointer-events-auto`}>
          <div className="flex items-center justify-between px-3 py-2 border-b border-[#252b3d] bg-[#131826]/90">
            <div className="flex items-center gap-1.5 text-xs font-bold text-orange-300">
              <Flame className="w-3.5 h-3.5" />
              {uiText(locale, '高收益天赋大点排行', 'Top Power Notables', '高收益核心天賦排行')}
              {heatmapLoading && <Loader2 className="w-3 h-3 animate-spin text-amber-300" />}
            </div>
            <button
              type="button"
              onClick={() => {
                setPowerDrawerOpen((v) => {
                  const next = !v;
                  if (next) {
                    setJumpDrawerOpen(false);
                    setAllocatedDrawerOpen(false);
                  }
                  return next;
                });
              }}
              className="text-[10px] text-zinc-400 hover:text-zinc-200 cursor-pointer px-1"
            >
              {powerDrawerOpen
                ? uiText(locale, '收起', 'Hide')
                : uiText(locale, '展开', 'Show')}
            </button>
          </div>
          {powerDrawerOpen && (
            <>
              <div className="grid grid-cols-4 gap-1 p-1.5 bg-[#0a0d14] border-b border-[#1e2436] text-[10px]">
                {(
                  [
                    ['dpsPerPoint', uiText(locale, 'DPS/点', 'DPS/Pt')],
                    ['dps', uiText(locale, '总 DPS', 'Total DPS')],
                    ['ehpPerPoint', uiText(locale, 'EHP/点', 'EHP/Pt')],
                    ['ehp', uiText(locale, '总 EHP', 'Total EHP')],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setHeatmapSort(mode)}
                    className={`py-1 rounded font-semibold cursor-pointer transition ${
                      heatmapSort === mode
                        ? mode.startsWith('dps')
                          ? 'bg-orange-500/25 text-orange-200 border border-orange-400/50'
                          : 'bg-sky-500/25 text-sky-200 border border-sky-400/50'
                        : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="overflow-y-auto divide-y divide-[#1b2030]">
                {heatmapLoading && topPowerNodes.length === 0 ? (
                  <div className="p-4 text-center text-[11px] text-zinc-400">
                    {uiText(locale, '后台 Web Worker 正在模拟 300 个周边大点...', 'Web Worker simulating 300 nearby notables...', '正在背景模擬附近的 300 個核心天賦…')}
                  </div>
                ) : topPowerNodes.length === 0 ? (
                  <div className="p-4 text-center text-[11px] text-zinc-500">
                    {uiText(locale, '未发现正收益大点', 'No positive power notables found.', '找不到有正收益的核心天賦。')}
                  </div>
                ) : (
                  topPowerNodes.map(({ item, node }, idx) => {
                    const isDpsMode = heatmapSort === 'dps' || heatmapSort === 'dpsPerPoint';
                    const primaryPct = isDpsMode ? item.dpsDeltaPct : item.ehpDeltaPct;
                    const perPt = isDpsMode ? item.dpsPerPoint : item.ehpPerPoint;
                    return (
                      <div
                        key={node.id}
                        className="flex items-center justify-between gap-1.5 px-2.5 py-1.5 hover:bg-[#161c2c] transition"
                      >
                        <button
                          type="button"
                          onClick={() => jumpToNodeId(node.id)}
                          className="min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] font-mono text-zinc-500 w-4 shrink-0">
                              #{idx + 1}
                            </span>
                            <span className="text-xs font-semibold text-zinc-100 truncate">
                              {localizeText(node.name, locale)}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 pl-5 mt-0.5 text-[10px] font-mono">
                            <span className={isDpsMode ? 'text-orange-300 font-semibold' : 'text-sky-300 font-semibold'}>
                              +{primaryPct.toFixed(1)}% {isDpsMode ? 'DPS' : 'EHP'}
                            </span>
                            <span className="text-zinc-400">
                              {item.pathCost} {uiText(locale, '点', 'pts', '點')}
                            </span>
                            <span className="text-emerald-300">
                              (+{perPt.toFixed(1)}{uiText(locale, '%/点', '%/pt', '%/點')})
                            </span>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => togglePassiveNode(node.id)}
                          title={
                            uiText(locale, `一键沿最短路径分配 (${item.pathCost} 点)`, `Allocate shortest path (${item.pathCost} pts)`)
                          }
                          className="p-1 rounded bg-amber-500/15 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 shrink-0 cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* Floating Keystone / Jewel Socket / Allocated Notable Quick-Jump Drawer */}
      {jumpDrawerOpen && (
        <div data-testid="tree-jump-drawer" className={`absolute ${getDesktopTreeTopDrawerClass({ hasCompactWarband: false })} z-20 w-[calc(100%-1rem)] sm:w-80 flex flex-col rounded-lg bg-[#0e121c]/95 border border-cyan-500/40 shadow-2xl overflow-hidden pointer-events-auto`}>
          <div className="flex items-center justify-between px-3 py-2 border-b border-[#252b3d] bg-[#131826]/90">
            <div className="flex items-center gap-1.5 text-xs font-bold text-cyan-300">
              <Gem className="w-3.5 h-3.5" />
              {uiText(locale, '基石 / 珠宝槽 快速跳转', 'Keystone & Socket Jump', '關鍵天賦 / 珠寶插槽快速跳轉')}
              <span className="rounded bg-cyan-500/15 border border-cyan-500/30 px-1 text-[10px] font-mono text-cyan-200">
                {jumpDrawerNodes.length}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setJumpDrawerOpen(false)}
              className="text-zinc-400 hover:text-zinc-200 cursor-pointer p-0.5"
              title={uiText(locale, '关闭', 'Close')}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="space-y-1.5 p-1.5 bg-[#0a0d14] border-b border-[#1e2436]">
            <div className="grid grid-cols-3 gap-1 text-[10px]">
              {(
                [
                  ['keystone', uiText(locale, '基石', 'Keystones', '關鍵天賦')],
                  ['jewel', uiText(locale, '珠宝槽', 'Jewel Sockets')],
                  ['allocated', uiText(locale, '已点大点', 'Allocated Notables', '已配置的核心天賦')],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  title={label}
                  onClick={() => setJumpFilter(mode)}
                  className={`py-1 px-1 rounded font-semibold cursor-pointer transition truncate ${
                    jumpFilter === mode
                      ? 'bg-cyan-500/25 text-cyan-200 border border-cyan-400/50'
                      : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="relative">
              <Search className="w-3 h-3 text-zinc-500 absolute left-2 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={jumpQuery}
                onChange={(e) => setJumpQuery(e.target.value)}
                placeholder={
                  uiText(locale, '搜索名称或词缀…', 'Search name or stats…')
                }
                className="pob-input rounded pl-7 pr-7 py-1 text-[11px] w-full"
              />
              {jumpQuery && (
                <button
                  type="button"
                  onClick={() => setJumpQuery('')}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
          <div className="overflow-y-auto divide-y divide-[#1b2030]">
            {jumpDrawerNodes.length === 0 ? (
              <div className="p-4 text-center text-[11px] text-zinc-500">
                {uiText(locale, '没有匹配的节点', 'No matching nodes.')}
              </div>
            ) : (
              jumpDrawerNodes.map((node) => {
                const allocated = allocatedTreeSet.has(node.id);
                const isHighlighted = highlightedNodeId === node.id;
                const row = jewelRows.get(node.id);
                if (row) {
                  const { points, occupied } = row;
                  const manage = row.allocated || occupied;
                  return (
                    <div key={node.id} className={`p-2 space-y-1.5 ${isHighlighted ? 'bg-cyan-500/15' : 'hover:bg-[#161c2c]'}`}>
                      <button type="button" className="block w-full text-left text-xs font-semibold text-zinc-100 [overflow-wrap:anywhere]"
                        onClick={() => {
                          panToNode(node.id);
                          if (window.innerWidth < 768) {
                            setJumpDrawerOpen(false);
                            setHoveredNodeId(null);
                            setMobileInspectedNodeId(node.id);
                          }
                        }}>
                        {row.label}
                      </button>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className={`rounded px-1.5 py-1 [overflow-wrap:anywhere] ${occupied
                          ? 'bg-emerald-500/15 text-emerald-200'
                          : row.allocated ? 'bg-amber-500/20 text-amber-200 font-semibold'
                          : points ? 'bg-cyan-500/15 text-cyan-200' : 'text-zinc-400'}`}>
                          {row.status}
                        </span>
                        <div className="ml-auto flex items-center gap-1">
                          {(build.game === 'poe1' || allowsUniqueJewels(build, tree, node.id)) && (
                            <button
                              type="button"
                              data-testid={`tree-jump-timeless-finder-${node.id}`}
                              className="inline-flex items-center gap-1 rounded border border-[var(--hair)] bg-[var(--fade)] px-2 py-1.5 font-semibold text-[var(--lit)] hover:border-[var(--accent)]"
                              onClick={event => {
                                setJumpDrawerOpen(false);
                                if (build.game === 'poe2') openPoe2Finder({ socketNodeId: node.id }, event?.currentTarget);
                                else setFinderSocket(node.id);
                              }}
                            >
                              <Sparkles className="w-3 h-3 text-[var(--accent)]" />
                              <span>{uiText(locale, '查种子', 'Timeless', '查種子')}</span>
                            </button>
                          )}
                          <button type="button" data-testid={`tree-jump-jewel-action-${node.id}`}
                            disabled={!manage && !points}
                            className="rounded border border-cyan-400/40 bg-cyan-500/10 px-2 py-1.5 text-cyan-100 hover:bg-cyan-500/20 disabled:opacity-40"
                            onClick={() => {
                              setJumpDrawerOpen(false);
                              panToNode(node.id);
                              if (manage) openJewelSocketModal(node.id);
                              else allocateAndManageJewel(node.id);
                            }}>
                            {manage ? uiText(locale, '选配珠宝', 'Manage', '選配珠寶')
                              : points ? uiText(locale, `点亮并选配 (+${points}点)`, `Allocate & Socket (+${points})`, `點亮並選配 (+${points}點)`)
                              : uiText(locale, '不可选配', 'Unavailable', '不可選配')}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                }
                const firstStat = getDisplayStats(node)[0] ?? uiText(locale, '未提供词缀', 'No stat text', '未提供詞綴');
                return (
                  <button
                    key={node.id}
                    type="button"
                    onClick={() => panToNode(node.id)}
                    className={`w-full text-left px-2.5 py-1.5 transition cursor-pointer ${
                      isHighlighted ? 'bg-cyan-500/15' : 'hover:bg-[#161c2c]'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          allocated
                            ? 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.8)]'
                            : 'bg-zinc-600'
                        }`}
                        title={
                          allocated
                            ? uiText(locale, '已点', 'Allocated')
                            : uiText(locale, '未点', 'Unallocated')
                        }
                      />
                      <span className="text-xs font-semibold text-zinc-100 truncate">
                        {localizeText(node.name, locale)}
                      </span>
                    </div>
                    <div className="pl-3 mt-0.5 text-[10px] text-zinc-400 truncate font-mono">
                      {firstStat}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Floating Allocated Passives Summary Drawer */}
      {allocatedDrawerOpen && (
        <div data-testid="tree-allocated-drawer" className={`absolute ${getDesktopTreeTopDrawerClass({ hasCompactWarband: false })} z-20 w-[calc(100%-1rem)] sm:w-80 flex flex-col rounded-lg bg-[#0e121c]/95 border border-emerald-500/40 shadow-2xl overflow-hidden pointer-events-auto`}>
          <div className="flex items-center justify-between px-3 py-2 border-b border-[#252b3d] bg-[#131826]/90">
            <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-300">
              <ListTree className="w-3.5 h-3.5" />
              {uiText(locale, '已点天赋总览', 'Allocated Passives')}
              <span className="rounded bg-emerald-500/15 border border-emerald-500/30 px-1 text-[10px] font-mono text-emerald-200">
                {allocatedSummary.allocatedNodes.length}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setAllocatedDrawerOpen(false)}
              className="text-zinc-400 hover:text-zinc-200 cursor-pointer p-0.5"
              title={uiText(locale, '关闭', 'Close')}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Summary counters */}
          <div className="grid grid-cols-3 gap-1 p-1.5 bg-[#0a0d14] border-b border-[#1e2436] text-center">
            {(
              [
                [uiText(locale, '基石', 'Keystones', '關鍵天賦'), allocatedSummary.keystones.length, 'text-orange-300'],
                [uiText(locale, '升华大点', 'Asc Notables', '昇華核心天賦'), allocatedSummary.ascendancyNotables.length, 'text-amber-300'],
                [uiText(locale, '大点', 'Notables', '核心天賦'), allocatedSummary.notables.length, 'text-sky-300'],
                [uiText(locale, '珠宝槽', 'Jewel Sockets'), allocatedSummary.jewelSockets.length, 'text-emerald-300'],
                [uiText(locale, '专精', 'Masteries'), allocatedSummary.masteries.length, 'text-violet-300'],
                [uiText(locale, '小点', 'Small Passives'), allocatedSummary.smallPassives.length, 'text-zinc-300'],
              ] as const
            ).map(([label, count, tone]) => (
              <div key={label} className="rounded bg-[#10141f] border border-[#1f2638] px-1 py-1">
                <div className={`font-mono font-bold text-xs ${tone}`}>{count}</div>
                <div className="text-[9px] text-zinc-500 leading-tight truncate">{label}</div>
              </div>
            ))}
          </div>

          <div className="overflow-y-auto divide-y divide-[#1b2030]">
            {(
              [
                [uiText(locale, '基石', 'Keystones', '關鍵天賦'), allocatedSummary.keystones, 'text-orange-300'],
                [uiText(locale, '升华大点', 'Ascendancy Notables', '昇華核心天賦'), allocatedSummary.ascendancyNotables, 'text-amber-300'],
                [uiText(locale, '大点', 'Notables', '核心天賦'), allocatedSummary.notables, 'text-sky-300'],
                [uiText(locale, '已点专精', 'Allocated Masteries'), allocatedSummary.masteries, 'text-violet-300'],
              ] as const
            ).map(([label, nodes, tone]) => (
              <div key={label} className="px-2 py-1.5 space-y-1">
                <div className={`text-[10px] font-semibold uppercase tracking-wider ${tone}`}>
                  {label} <span className="text-zinc-500 font-mono">({nodes.length})</span>
                </div>
                {nodes.length === 0 ? (
                  <div className="text-[10px] text-zinc-600 pl-1">
                    {uiText(locale, '无', 'None')}
                  </div>
                ) : (
                  nodes.map((node) => {
                    const isHighlighted = highlightedNodeId === node.id;
                    const masteryLine =
                      node.kind === 'mastery' ? build.tree.masteryEffects[node.id] : undefined;
                    const hasVariantChoices = build.game === 'poe2' && Boolean(node.variantEffects?.length);
                    const selectedVariant = hasVariantChoices
                      ? getSelectedPassiveVariantEffect(node, build.tree.masteryEffects[node.id])
                      : undefined;
                    return (
                      <div
                        key={node.id}
                        className={`flex items-start justify-between gap-1.5 rounded px-1.5 py-1 transition ${
                          isHighlighted ? 'bg-emerald-500/15' : 'hover:bg-[#161c2c]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => panToNode(node.id)}
                          className="min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                            <span className="text-xs font-semibold text-zinc-100 truncate">
                              {localizeText(node.name, locale)}
                            </span>
                          </div>
                          {masteryLine && (
                            <div className="pl-3 mt-0.5 text-[10px] text-violet-200/80 truncate font-mono">
                              {formatPassiveNodeDisplayStats(node, locale, build.game, masteryLine).join(' / ')}
                            </div>
                          )}
                          {hasVariantChoices && (
                            <div className="pl-3 mt-0.5 text-[10px] text-amber-200/85 truncate">
                              {selectedVariant
                                ? localizeText(selectedVariant.name, locale)
                                : uiText(locale, '未选择效果', 'No option selected', '未選擇效果')}
                            </div>
                          )}
                        </button>
                        {hasVariantChoices && (
                          <button
                            type="button"
                            data-testid={`allocated-ascendancy-choice-btn-${node.id}`}
                            onClick={() => {
                              panToNode(node.id);
                              const isMobileViewport = typeof window !== 'undefined' && window.innerWidth < 768;
                              if (isMobileViewport) setMobileInspectedNodeId(node.id);
                              else {
                                setChoiceModalNodeId(node.id);
                                setAttrModalNodeId(null);
                                setMasteryModalNodeId(null);
                              }
                            }}
                            className="shrink-0 rounded border border-amber-500/45 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-200 hover:bg-amber-500/25 cursor-pointer"
                          >
                            {selectedVariant
                              ? uiText(locale, '切换效果', 'Switch', '切換效果')
                              : uiText(locale, '选择效果', 'Choose', '選擇效果')}
                          </button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            ))}

            {/* Aggregated Tree Modifiers */}
            <div className="px-2 py-1.5 space-y-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                {uiText(locale, '天赋词缀汇总', 'Aggregated Tree Modifiers')}{' '}
                <span className="text-zinc-500 font-mono">({allocatedSummary.modifiers.length})</span>
              </div>
              {allocatedSummary.modifiers.length === 0 ? (
                <div className="text-[10px] text-zinc-600 pl-1">
                  {uiText(locale, '无', 'None')}
                </div>
              ) : (
                <div className="space-y-0.5 max-h-56 overflow-y-auto pr-0.5">
                  {allocatedSummary.modifiers.map((modifier) => (
                    <div
                      key={modifier.line}
                      className="flex items-start justify-between gap-1.5 rounded bg-[#0c0e15] border border-[#1f2436] px-1.5 py-0.5"
                    >
                      <span className="text-[10px] text-zinc-300 leading-snug">{modifier.line}</span>
                      {modifier.count > 1 && (
                        <span className="shrink-0 rounded bg-emerald-500/15 border border-emerald-500/35 px-1 text-[9px] font-mono font-semibold text-emerald-300">
                          ×{modifier.count}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="p-1.5 border-t border-[#1e2436] bg-[#0a0d14]">
            <button
              type="button"
              onClick={() => void copyAllocatedSummary()}
              className={`w-full inline-flex items-center justify-center gap-1.5 rounded border px-2 py-1 text-[11px] font-semibold cursor-pointer transition ${
                allocatedCopied
                  ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                  : 'bg-[#161c2b] hover:bg-[#1e263a] border-[#2e364f] text-emerald-200'
              }`}
            >
              {allocatedCopied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              {allocatedCopied
                ? uiText(locale, '已复制天赋清单', 'Tree summary copied')
                : uiText(locale, '复制天赋清单', 'Copy Tree Summary')}
            </button>
          </div>
        </div>
      )}

      {/* Jewel Socket Picker Modal */}
      {jewelModalNodeId !== null && (
        <div className="absolute inset-0 z-40 bg-black/60 flex items-center justify-center p-4">
          <div data-testid="tree-jewel-socket-manager" className="pob-panel rounded-lg min-w-0 w-full max-w-xl p-3 sm:p-4 space-y-3 shadow-2xl border-emerald-500/40 max-h-full overflow-y-auto [overflow-wrap:anywhere]">
            <div className="flex items-center justify-between border-b border-[#252b3d] pb-2">
              <div className="flex items-center gap-2 text-emerald-300 font-bold text-sm">
                <Sparkles className="w-4 h-4" />
                {(() => {
                  const proxy = build.game === 'poe1' ? POE1_EXPANSION_SOCKET_PROXIES[jewelModalNodeId] : undefined;
                  if (proxy?.socketSize === 1) {
                    return uiText(
                      locale,
                      `星团子插槽 · 中型 #${jewelModalNodeId}`,
                      `Medium Cluster Sub-Socket #${jewelModalNodeId}`,
                      `星團子插槽 · 中型 #${jewelModalNodeId}`,
                    );
                  }
                  if (proxy?.socketSize === 0) {
                    return uiText(
                      locale,
                      `星团子插槽 · 小型 #${jewelModalNodeId}`,
                      `Small Cluster Sub-Socket #${jewelModalNodeId}`,
                      `星團子插槽 · 小型 #${jewelModalNodeId}`,
                    );
                  }
                  if (proxy?.socketSize === 2) {
                    return uiText(
                      locale,
                      `外圈大型星团插槽 #${jewelModalNodeId}`,
                      `Outer Cluster Jewel Socket #${jewelModalNodeId}`,
                      `外圈大型星團插槽 #${jewelModalNodeId}`,
                    );
                  }
                  return uiText(locale, `珠宝插槽 #${jewelModalNodeId}`, `Jewel Socket #${jewelModalNodeId}`, `珠寶插槽 #${jewelModalNodeId}`);
                })()}
              </div>
              <button
                type="button"
                onClick={() => setJewelModalNodeId(null)}
                className="text-zinc-400 hover:text-zinc-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {build.game === 'poe1' && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => setJewelModalTab('standard')}
                  className={`px-3 py-1 rounded border cursor-pointer ${
                    jewelModalTab === 'standard'
                      ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200 font-semibold'
                      : 'bg-[#121623] border-[#262d40] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {uiText(locale, '普通与传奇珠宝', 'Standard & Unique')}
                </button>
                <button
                  type="button"
                  onClick={() => setJewelModalTab('cluster')}
                  className={`px-3 py-1 rounded border cursor-pointer ${
                    jewelModalTab === 'cluster'
                      ? 'bg-amber-500/20 border-amber-400/60 text-amber-200 font-semibold'
                      : 'bg-[#121623] border-[#262d40] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {uiText(locale, '星团珠宝工坊 (308)', 'Cluster Jewel (308)')}
                </button>
                {allowTimeless && <button
                  type="button"
                  data-testid="jewel-modal-timeless-tab"
                  onClick={() => setJewelModalTab('timeless')}
                  className={`px-3 py-1 rounded border cursor-pointer ${
                    jewelModalTab === 'timeless'
                      ? 'bg-purple-500/20 border-purple-400/60 text-purple-200 font-semibold'
                      : 'bg-[#121623] border-[#262d40] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {uiText(locale, '永恒珠宝 (军团基石)', 'Timeless Jewels', '永恆珠寶 (軍團關鍵天賦)')}
                </button>}
              </div>
            )}

            {(allowTimeless || allowEndgame) && (
              <div className="flex flex-wrap gap-2 text-xs font-medium">
                {allowTimeless && jewelModalTab !== 'timeless' && (
                  <button type="button" data-testid="tree-socket-open-timeless-finder"
                    onClick={() => { setFinderSocket(jewelModalNodeId); setJewelModalNodeId(null); }}
                    className="flex-1 rounded border border-amber-500/50 bg-amber-500/10 p-2 text-amber-200">
                    {uiText(locale, '编辑永恒珠宝编号 / 词缀', 'Edit Timeless seed / modifiers', '編輯永恆珠寶編號 / 詞綴')}
                  </button>
                )}
                {allowEndgame && <button type="button" data-testid="tree-socket-open-endgame-builder"
                  onClick={() => { setEndgameBuilderSocket(jewelModalNodeId); setJewelModalNodeId(null); }}
                  className="flex-1 rounded border border-rose-500/50 bg-rose-500/10 p-2 text-rose-200">
                  <span data-testid="jewel-modal-open-endgame-builder-btn" className="block">
                    {uiText(locale, '打开守望之眼 / 禁断珠宝工坊', "Open Watcher's Eye / Forbidden builder", '開啟看守之眼 / 禁斷珠寶工坊')}
                  </span>
                </button>}
              </div>
            )}

            {build.game === 'poe2' && allowsUniqueJewels(build, tree, jewelModalNodeId) && (
              <div className="flex min-w-0 flex-wrap gap-2 text-xs font-semibold">
                <button type="button" data-testid="tree-socket-open-poe2-workshop"
                  onClick={() => { setWorkshopSocket(jewelModalNodeId); setJewelModalNodeId(null); }}
                  className="min-w-0 max-w-full flex-1 rounded border border-cyan-500/50 bg-cyan-950/50 px-3 py-2 text-left text-cyan-200 hover:bg-cyan-900/40">
                  {uiText(locale, '✦ 打开 PoE 2 特殊珠宝工坊（传奇 / 永恒 / 失落）',
                    '✦ Open PoE 2 Jewel Workshop (Unique / Timeless / Time-Lost)', '✦ 開啟 PoE 2 特殊珠寶工坊（傳奇 / 永恆 / 失落）')}
                </button>
                <button type="button" data-testid="socket-open-poe2-timeless-finder-btn"
                  onClick={() => { openPoe2Finder({ socketNodeId: jewelModalNodeId }); setJewelModalNodeId(null); }}
                  className="inline-flex min-w-0 max-w-full flex-1 items-center gap-1.5 rounded border border-[var(--hair)] bg-[var(--fade)] px-3 py-2 text-left text-[var(--lit)] hover:border-[var(--accent)]">
                  <Sparkles className="w-3.5 h-3.5 shrink-0 text-[var(--accent)]" />
                  <span>{uiText(locale, '永恒珠宝种子查找', 'Timeless Jewel Finder', '永恆珠寶種子搜尋')}</span>
                </button>
              </div>
            )}

            {pickerItem && pickerDisplay && (
                <div className="rounded bg-emerald-950/25 border border-emerald-500/40 p-2.5 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-bold text-emerald-200 block truncate">
                        {pickerDisplay.listTitle}
                      </span>
                      {pickerDisplay.listSecondary && (
                        <span className="text-[10px] text-zinc-400 block truncate">
                          {pickerDisplay.listSecondary}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => socketJewel(jewelModalNodeId, null)}
                      className="text-[11px] text-rose-300 hover:text-rose-200 cursor-pointer shrink-0"
                    >
                      {uiText(locale, '取下珠宝', 'Unsocket')}
                    </button>
                  </div>
                  {getCleanItemModLines(pickerItem).map((l, i) => (
                    <div key={i} className="text-indigo-200/90">
                      • {localizeStatLine(l, locale, build.game)}
                    </div>
                  ))}
                  {isPoe2SplitPersonalityJewel(pickerItem, build.game) && <div className="flex flex-wrap gap-1">
                    {POE2_SPLIT_PERSONALITY_VARIANTS.map(v => <button key={v.id} type="button"
                      data-testid={`socketed-split-personality-variant-${v.id.toLowerCase()}`}
                      className="rounded border border-amber-500/40 px-2 py-1 text-xs text-amber-200"
                      onClick={() => socketJewel(jewelModalNodeId, createPoe2SplitPersonalityItem(v.id))}>
                      {uiText(locale, v.zh, v.en, v.zhTw)}
                    </button>)}
                  </div>}
                </div>
            )}

            {jewelModalTab === 'timeless' && allowTimeless ? (
              <div className="space-y-2 text-xs">
                <button type="button" data-testid="jewel-modal-open-timeless-btn" onClick={() => { setFinderSocket(jewelModalNodeId); setJewelModalNodeId(null); }} className="max-w-full rounded border border-amber-500/40 px-3 py-2 text-amber-200">{t(locale, 'timeless.open')}</button>
                <div className="text-[11px] text-zinc-400">
                  {uiText(locale, '选择经典军团永恒珠宝与征服者核心基石（直接生效于当前计算）:', 'Choose an iconic Timeless Jewel & Conqueror Keystone (applies live to calculations):', '選擇經典軍團永恆珠寶與征服者關鍵天賦（直接生效於當前計算）:')}
                </div>
                <div className="space-y-1.5 max-h-72 overflow-y-auto">
                  {[
                    {
                      name: 'Glorious Vanity (Doryani)',
                      nameZh: '荣耀幻景 · 多里亚尼 (堕落之魂)',
                      desc: 'Corrupted Soul — Gain 15% of Maximum Life as Extra Maximum Energy Shield',
                      descZh: '堕落之魂 — 获得等同于最大生命 15% 的额外最大能量护盾',
                      explicits: ['Corrupted Soul'],
                    },
                    {
                      name: 'Glorious Vanity (Xibaqua)',
                      nameZh: '荣耀幻景 · 希巴夸 (血肉神圣)',
                      desc: 'Divine Flesh — +5% max Chaos Res, 50% Elemental Damage taken as Chaos',
                      descZh: '血肉神圣 — 混沌抗性上限 +5%，50% 元素承伤转为混沌伤害',
                      explicits: ['Divine Flesh'],
                    },
                    {
                      name: 'Militant Faith (Dominus)',
                      nameZh: '军团信仰 · 多米纳斯 (内在信念)',
                      desc: 'Inner Conviction — 3% more Spell Damage per Power Charge',
                      descZh: '内在信念 — 每个暴击球使法术伤害总增 3%',
                      explicits: ['Inner Conviction'],
                    },
                    {
                      name: 'Lethal Pride (Kaom)',
                      nameZh: '致命骄傲 · 卡鲁 (力量与双倍伤害)',
                      desc: '+20 Strength, 10% chance to deal Double Damage, 10% increased maximum Life',
                      descZh: '+20 力量、10% 几率造成双倍伤害、最大生命提高 10%',
                      explicits: [
                        '+20 to Strength',
                        '10% chance to deal Double Damage',
                        '10% increased maximum Life',
                      ],
                    },
                    {
                      name: 'Brutal Restraint (Balbala)',
                      nameZh: '残酷约束 · 巴尔巴拉 (敏捷与速度)',
                      desc: '+20 Dexterity, 8% increased Movement Speed, 12% increased Attack and Cast Speed',
                      descZh: '+20 敏捷、移动速度提高 8%、攻击与施法速度提高 12%',
                      explicits: [
                        '+20 to Dexterity',
                        '8% increased Movement Speed',
                        '12% increased Attack and Cast Speed',
                      ],
                    },
                  ].map((tj) => (
                    <button
                      key={tj.name}
                      type="button"
                      onClick={() => {
                        socketJewel(jewelModalNodeId, {
                          id: `timeless_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                          name: tj.name,
                          nameZh: tj.nameZh,
                          baseName: 'Timeless Jewel',
                          rarity: 'UNIQUE',
                          slotType: 'Any',
                          quality: 0,
                          implicits: [],
                          explicits: tj.explicits,
                        });
                        setJewelModalNodeId(null);
                      }}
                      className="w-full text-left rounded p-2.5 bg-[#110e1c] hover:bg-[#1a152c] border border-purple-500/35 cursor-pointer"
                    >
                      <div className="font-semibold text-purple-200">
                        {uiText(locale, tj.nameZh, tj.name)}
                      </div>
                      <div className="text-[11px] text-indigo-200/80 mt-0.5">
                        {uiText(locale, tj.descZh, tj.desc)}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            ) : jewelModalTab === 'cluster' && build.game === 'poe1' ? (
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <label className="space-y-1">
                    <span className="text-[11px] text-zinc-400">
                      {uiText(locale, '星团尺寸', 'Cluster Size')}
                    </span>
                    <select
                      value={clusterSize}
                      onChange={(e) => setClusterSize(e.target.value as 'Large' | 'Medium' | 'Small')}
                      className="pob-input w-full rounded px-2 py-1 text-xs"
                    >
                      {(POE1_EXPANSION_SOCKET_PROXIES[jewelModalNodeId]?.socketSize ?? 2) >= 2 && (
                        <option value="Large">
                          {uiText(locale, '大型星团 (8天赋 / 2插槽)', 'Large (8 Passives, 2 Sockets)')}
                        </option>
                      )}
                      {(POE1_EXPANSION_SOCKET_PROXIES[jewelModalNodeId]?.socketSize ?? 2) >= 1 && (
                        <option value="Medium">
                          {uiText(locale, '中型星团 (4天赋 / 1插槽)', 'Medium (4 Passives, 1 Socket)')}
                        </option>
                      )}
                      <option value="Small">
                        {uiText(locale, '小型星团 (2天赋)', 'Small (2 Passives)')}
                      </option>
                    </select>
                  </label>
                  <label className="space-y-1 sm:col-span-2">
                    <span className="text-[11px] text-zinc-400">
                      {uiText(locale, '小天赋基础附魔', 'Small Passive Enchant')}
                    </span>
                    <select
                      value={clusterSmallGrant}
                      onChange={(e) => setClusterSmallGrant(e.target.value)}
                      className="pob-input w-full rounded px-2 py-1 text-xs"
                    >
                      <option value="12% increased Lightning Damage">
                        {uiText(locale, '闪电伤害提高 12%', '12% increased Lightning Damage', '增加 12% 閃電傷害')}
                      </option>
                      <option value="12% increased Fire Damage">
                        {uiText(locale, '火焰伤害提高 12%', '12% increased Fire Damage', '增加 12% 火焰傷害')}
                      </option>
                      <option value="12% increased Cold Damage">
                        {uiText(locale, '冰霜伤害提高 12%', '12% increased Cold Damage', '增加 12% 冰冷傷害')}
                      </option>
                      <option value="12% increased Physical Damage">
                        {uiText(locale, '物理伤害提高 12%', '12% increased Physical Damage', '增加 12% 物理傷害')}
                      </option>
                      <option value="12% increased Chaos Damage">
                        {uiText(locale, '混沌伤害提高 12%', '12% increased Chaos Damage', '增加 12% 混沌傷害')}
                      </option>
                      <option value="10% increased Elemental Damage">
                        {uiText(locale, '元素伤害提高 10%', '10% increased Elemental Damage', '增加 10% 元素傷害')}
                      </option>
                      <option value="10% increased Spell Damage">
                        {uiText(locale, '法术伤害提高 10%', '10% increased Spell Damage', '增加 10% 法術傷害')}
                      </option>
                      <option value="10% increased Attack Damage">
                        {uiText(locale, '攻击伤害提高 10%', '10% increased Attack Damage', '增加 10% 攻擊傷害')}
                      </option>
                      <option value="4% increased maximum Life">
                        {uiText(locale, '最大生命提高 4%', '4% increased maximum Life', '增加 4% 最大生命')}
                      </option>
                      <option value="6% increased maximum Energy Shield">
                        {uiText(locale, '最大能量护盾提高 6%', '6% increased maximum Energy Shield', '增加 6% 最大能量護盾')}
                      </option>
                      <option value="15% increased Armour">
                        {uiText(locale, '护甲提高 15%', '15% increased Armour', '增加 15% 護甲')}
                      </option>
                      <option value="15% increased Evasion Rating">
                        {uiText(locale, '闪避值提高 15%', '15% increased Evasion Rating', '增加 15% 閃避值')}
                      </option>
                    </select>
                  </label>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-zinc-400">
                    {uiText(locale, '小天赋效果提高', 'Increased Small Passive Effect')}:
                  </span>
                  <div className="flex items-center gap-1">
                    {[0, 25, 35].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setClusterEffectPct(pct)}
                        className={`px-2 py-0.5 rounded border text-[11px] font-mono cursor-pointer ${
                          clusterEffectPct === pct
                            ? 'bg-amber-500/25 border-amber-400 text-amber-200'
                            : 'bg-[#121623] border-[#252c40] text-zinc-400'
                        }`}
                      >
                        +{pct}%
                      </button>
                    ))}
                  </div>
                </div>

                {/* Selected Notables Chips */}
                <div className="space-y-1">
                  <div className="text-[11px] text-zinc-400">
                    {uiText(locale, `已选核心天赋 (${clusterSelectedNotables.length}/3):`, `Selected Cluster Notables (${clusterSelectedNotables.length}/3):`)}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {clusterSelectedNotables.map((name) => (
                      <span
                        key={name}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-amber-200 text-[11px]"
                      >
                        {clusterNotables.find(n => n.en === name)?.label ?? name}
                        <button
                          type="button"
                          onClick={() =>
                            setClusterSelectedNotables((prev) => prev.filter((n) => n !== name))
                          }
                          className="text-amber-300/80 hover:text-rose-300 cursor-pointer"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                </div>

                {/* Searchable 308 Official Cluster Notables */}
                <div className="space-y-1.5">
                  <input
                    type="text"
                    value={clusterNotableSearch}
                    onChange={(e) => setClusterNotableSearch(e.target.value)}
                    placeholder={uiText(
                      locale,
                      '搜索 308 个官方星团核心天赋（如 风暴痛饮 / 棱光之心）...',
                      'Search 308 official Cluster Notables (e.g. Storm Drinker, Prismatic Heart)...',
                      '搜尋 308 個官方星團核心天賦（如 風暴飲者 / 稜光之心）...',
                    )}
                    className="pob-input w-full rounded px-2.5 py-1.5 text-xs"
                  />
                  <div className="max-h-40 overflow-y-auto space-y-1">
                    {clusterNotables
                      .filter(n => n.searchText.includes(clusterQuery))
                      .slice(0, 30)
                      .map((n) => {
                        const picked = clusterSelectedNotables.includes(n.en);
                        return (
                          <button
                            key={n.en}
                            type="button"
                            onClick={() =>
                              setClusterSelectedNotables((prev) =>
                                prev.includes(n.en)
                                  ? prev.filter((x) => x !== n.en)
                                  : prev.length < 3
                                    ? [...prev, n.en]
                                    : prev,
                              )
                            }
                            className={`w-full text-left rounded px-2.5 py-1.5 border text-xs cursor-pointer ${
                              picked
                                ? 'bg-amber-500/20 border-amber-400/60'
                                : 'bg-[#0e111b] hover:bg-[#171c2b] border-[#252c40]'
                            }`}
                          >
                            <div className="font-semibold text-amber-200">
                              {n.label}
                            </div>
                            <div className="text-[10px] text-indigo-200/80 break-words">
                              {n.stats.join(' · ')}
                            </div>
                          </button>
                        );
                      })}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    const addedPassives = clusterSize === 'Large' ? 8 : clusterSize === 'Medium' ? 4 : 2;
                    const sockets = clusterSize === 'Large' ? 2 : clusterSize === 'Medium' ? 1 : 0;
                    const implicits = [
                      `Adds ${addedPassives} Passive Skills`,
                      ...(sockets > 0
                        ? [`${sockets} Added Passive Skill${sockets > 1 ? 's are Jewel Sockets' : ' is a Jewel Socket'}`]
                        : []),
                      `Added Small Passive Skills grant: ${clusterSmallGrant}`,
                    ];
                    const explicits = [
                      ...(clusterEffectPct > 0
                        ? [`Added Small Passive Skills have ${clusterEffectPct}% increased effect`]
                        : []),
                      ...clusterSelectedNotables.map((n) => `1 Added Passive Skill is ${n}`),
                    ];
                    socketJewel(jewelModalNodeId, {
                      id: `cluster_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                      name: `${clusterSize} Cluster (${clusterSelectedNotables.join(' + ') || 'Custom'})`,
                      nameZh: `${clusterSize === 'Large' ? '大型' : clusterSize === 'Medium' ? '中型' : '小型'}星团珠宝`,
                      baseName: `${clusterSize} Cluster Jewel`,
                      rarity: 'RARE',
                      slotType: 'Any',
                      quality: 0,
                      implicits,
                      explicits,
                    });
                    setJewelModalNodeId(null);
                  }}
                  className="w-full py-2 rounded font-semibold bg-amber-500/25 hover:bg-amber-500/35 text-amber-200 border border-amber-400/60 cursor-pointer"
                >
                  {uiText(locale, '制作并镶嵌此星团珠宝', 'Craft & Socket Cluster Jewel')}
                </button>
              </div>
            ) : (
              <>
                {(!pickerItem || ['RARE', 'MAGIC', 'NORMAL'].includes(pickerItem.rarity)) && (
                  <SocketJewelTextEditor key={pickerItem?.id ?? 'empty'} build={build} tree={tree}
                    nodeId={jewelModalNodeId} locale={locale}
                    onSave={edited => { socketJewel(jewelModalNodeId, edited); setJewelModalNodeId(null); }} />
                )}

                <section data-testid="tree-socket-stash-jewels" className="space-y-1.5 text-xs">
                  <h3 className="font-semibold text-emerald-200">
                    {uiText(locale, '构筑仓库中的珠宝', 'Build Stash Jewels', '配置倉庫中的珠寶')} ({stashJewels.length})
                  </h3>
                  <div className="max-h-44 space-y-1.5 overflow-y-auto">
                    {!stashJewels.length && <p className="text-zinc-400">
                      {uiText(locale, '没有可用的闲置珠宝', 'No compatible unused jewels', '沒有可用的閒置珠寶')}
                    </p>}
                    {stashJewels.map(item => {
                      const conflict = describeJewelEvictionConflict(build, tree, jewelModalNodeId, item, locale);
                      return (
                        <div key={item.id} className="rounded border border-emerald-500/25 bg-emerald-950/20 p-2">
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-medium text-emerald-100">{jewelTitle(item, build.game, locale)}</div>
                              <div className="text-[11px] text-indigo-200">
                                {getCleanItemModLines(item).slice(0, 2).map(line => localizeStatLine(line, locale, build.game)).join(' · ')}
                              </div>
                            </div>
                            <button type="button" data-testid={`tree-socket-equip-stash-${item.id}`}
                              className="shrink-0 rounded border border-emerald-500/50 bg-emerald-500/15 px-2 py-2 text-emerald-200"
                              onClick={() => { socketJewel(jewelModalNodeId, item); setJewelModalNodeId(null); }}>
                              {uiText(locale, '镶嵌此珠宝', 'Socket', '鑲嵌此珠寶')}
                            </button>
                          </div>
                          {conflict && <p className="mt-1 text-amber-200">{conflict.message}</p>}
                        </div>
                      );
                    })}
                  </div>
                </section>

                <div className="space-y-1">
                  <div className="text-[11px] text-zinc-400 font-semibold">
                    {uiText(locale, '快捷镶嵌珠宝', 'Quick socket', '快速鑲嵌珠寶')}
                  </div>
                  <div className={`grid grid-cols-2 gap-1.5 text-xs ${build.game === 'poe2' ? 'sm:grid-cols-4' : 'sm:grid-cols-3'}`}>
                    {TREE_JEWEL_PRESETS[build.game].map(preset => (
                      <button key={preset.name} type="button"
                        onClick={() => {
                          socketJewel(jewelModalNodeId, {
                            ...preset, id: `tree-jewel-${crypto.randomUUID()}`, slotType: 'Any', quality: 0, implicits: [],
                          });
                          setJewelModalNodeId(null);
                        }}
                        className={`rounded p-2 text-left bg-[#121623] hover:bg-[#1a2033] border ${preset.rarity === 'MAGIC'
                          ? 'border-indigo-500/40 text-indigo-200' : 'border-yellow-500/30 text-yellow-200'}`}
                      >
                        <div className="font-semibold text-[11px]">
                          {uiText(locale, preset.nameZh, build.game === 'poe2' ? preset.baseName : preset.name, preset.nameZhTw)}
                        </div>
                        {build.game === 'poe2' && <div className="text-[10px]">
                          {preset.rarity === 'MAGIC' ? uiText(locale, '魔法', 'Magic', '魔法') : uiText(locale, '稀有', 'Rare', '稀有')}
                        </div>}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Official Unique Jewels Search */}
                {allowsUniqueJewels(build, tree, jewelModalNodeId) && <div className="space-y-1.5">
                  <input
                    type="text"
                    data-testid="socket-unique-search"
                    value={jewelSearch}
                    onChange={(e) => setJewelSearch(e.target.value)}
                    placeholder={build.game === 'poe2'
                      ? uiText(locale, '搜索传奇珠宝…', 'Search unique jewels…', '搜尋傳奇珠寶…')
                      : uiText(locale, '搜索官方传奇珠宝（如 守望之眼）...',
                        "Search official Unique Jewels (e.g. Watcher's Eye)...", '搜尋官方傳奇珠寶（如 看守之眼）...')}
                    className="pob-input w-full rounded px-2.5 py-1.5 text-xs"
                  />
                  <div className="max-h-44 overflow-y-auto space-y-1">
                    {getUniquesForGame(build.game)
                      .filter((u) => {
                        if (u.s !== 'Jewel') return false;
                        const q = jewelSearch.trim().toLowerCase();
                        if (!q) return true;
                        const variants = u.variants ?? (build.game === 'poe2' && u.en === 'Split Personality' ? POE2_SPLIT_PERSONALITY_VARIANTS.map(v => ({ ...v, e: [v.explicit] })) : []);
                        return `${u.en} ${u.zh ?? ''} ${u.zhTw ?? ''} ${u.e.join(' ')} ${variants.map(v => `${v.en} ${v.zh ?? ''} ${v.zhTw ?? ''} ${v.e.join(' ')}`).join(' ')}`.toLowerCase().includes(q);
                      })
                      .slice(0, 25)
                      .map((u) => (
                        <div key={u.en}>
                        <button
                          key={u.en}
                          type="button"
                          onMouseEnter={() => setPickerPreview(instantiateUniqueItem(build.game, u, 0))}
                          onFocus={() => setPickerPreview(instantiateUniqueItem(build.game, u, 0))}
                          onMouseLeave={() => setPickerPreview(null)}
                          onBlur={() => setPickerPreview(null)}
                          onClick={() => {
                            socketJewel(jewelModalNodeId, instantiateUniqueItem(build.game, u, 0));
                            setJewelModalNodeId(null);
                          }}
                          className="w-full text-left rounded px-2.5 py-1.5 bg-[#0e111b] hover:bg-[#171c2b] border border-orange-500/25 text-xs cursor-pointer"
                        >
                          <div className="font-semibold text-orange-300">
                            {locale === 'zh-TW' && (u.zhTw || u.zh)
                              ? u.zhTw || toTraditionalZh(u.zh!)
                              : locale === 'zh-CN' && u.zh
                                ? u.zh
                                : u.en}
                          </div>
                          {u.e.length > 0 && (
                            <div className="text-[10px] text-indigo-200/80 truncate">
                              {u.e.slice(0, 2).map((l) => localizeStatLine(l, locale, build.game)).join(' · ')}
                            </div>
                          )}
                        </button>
                        {((u.variants?.length ?? 0) > 1 || (build.game === 'poe2' && u.en === 'Split Personality')) && <div className="flex flex-wrap gap-1 py-1">
                          {(u.variants ?? POE2_SPLIT_PERSONALITY_VARIANTS.map(v => ({ ...v, e: [v.explicit] }))).map(v => <button key={v.id} type="button"
                            data-testid={`socket-unique-variant-${u.en.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${v.id.toLowerCase()}`}
                            className="rounded border border-amber-500/40 px-2 py-1 text-xs text-amber-200"
                            onClick={() => {
                              const fallback = POE2_SPLIT_PERSONALITY_VARIANTS.find(variant => variant.id === v.id);
                              socketJewel(jewelModalNodeId, !u.variants?.length && fallback
                                ? createPoe2SplitPersonalityItem(fallback.id) : instantiateUniqueItem(build.game, u, 0, v.id));
                              setJewelModalNodeId(null);
                            }}>
                            {uiText(locale, v.zh ?? v.en, v.en, v.zhTw ?? toTraditionalZh(v.zh ?? v.en))}
                          </button>)}
                        </div>}
                        </div>
                      ))}
                  </div>
                </div>}
              </>
            )}

            <div className="flex justify-end pt-1 border-t border-[#252b3d]">
              <button
                type="button"
                onClick={() => {
                  const nid = jewelModalNodeId;
                  setJewelModalNodeId(null);
                  unallocatePassiveNode(nid);
                }}
                className="px-2.5 py-1 rounded text-xs text-rose-300 hover:bg-rose-950/40 border border-rose-500/35 cursor-pointer"
              >
                {uiText(locale, '取消点亮此插槽', 'Unallocate Socket Node')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mastery Picker Modal (PoE 1) */}
      {masteryModalNode && masteryModalNode.masteryEffects && (
        <div className="absolute inset-0 z-40 bg-black/60 flex items-center justify-center p-4">
          <div className="pob-panel rounded-lg w-full max-w-lg p-4 space-y-3 shadow-2xl border-sky-500/40">
            <div className="flex items-center justify-between border-b border-[#252b3d] pb-2">
              <div className="flex items-center gap-2 text-sky-300 font-bold text-sm">
                <Sparkles className="w-4 h-4" />
                {localizeText(masteryModalNode.name, locale)}
              </div>
              <button
                type="button"
                onClick={() => setMasteryModalNodeId(null)}
                className="text-zinc-400 hover:text-zinc-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-1.5 max-h-80 overflow-y-auto">
              {masteryModalNode.masteryEffects.map((effect) => {
                const rawEn = effect.stats.join('\n');
                const isSelected = build.tree.masteryEffects[masteryModalNode.id] === rawEn;
                const display = formatPassiveEffectStats(effect, locale, build.game);
                return (
                  <button
                    key={effect.id}
                    type="button"
                    onClick={() => {
                      setMasteryEffect(masteryModalNode.id, isSelected ? null : rawEn);
                      setMasteryModalNodeId(null);
                    }}
                    className={`w-full text-left rounded p-2.5 text-xs border transition cursor-pointer ${
                      isSelected
                        ? 'bg-sky-500/20 border-sky-400 text-sky-100'
                        : 'bg-[#0b0e15] border-[#23293a] text-zinc-200 hover:border-amber-500/40'
                    }`}
                  >
                    {display.map((line, i) => (
                      <div key={i}>{line}</div>
                    ))}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Hover Tooltip for PoE 1 Cluster Jewel Sub-Graph Nodes (including nested child Jewel Sockets!) */}
      {hoveredClusterNode && !hoveredNode && !masteryModalNode && !activeChoiceModalNode && jewelModalNodeId === null && (
        <div
          ref={clusterTooltipRef}
          className="pointer-events-none absolute z-30 w-80 rounded-md border border-amber-400/55 bg-[#0e111a]/98 shadow-2xl p-3 text-xs"
          style={{
            left: Math.min(mousePos.x + 18, (viewportRef.current?.width ?? 800) - 335),
            top: Math.min(mousePos.y + 18, (viewportRef.current?.height ?? 600) - 220),
          }}
        >
          <div className="flex items-center justify-between gap-2 border-b border-[#262d40] pb-1.5 mb-2">
            <div className="min-w-0">
              <div className="font-bold text-amber-200 text-sm truncate">
                {clusterLabel(hoveredClusterNode.name, hoveredClusterNode.nameZh, hoveredClusterNode.nameZhTw, locale)}
              </div>
            </div>
            <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-400/40 shrink-0">
              {hoveredClusterNode.allocated
                ? formatClusterNodeKindLabel(hoveredClusterNode.kind, locale)
                : uiText(locale, '未点亮', 'Unallocated', '未點亮')}
            </span>
          </div>

          {hoveredClusterNode.kind === 'jewel' && hoveredClusterNode.socketedItem ? (
            (() => {
              const j = hoveredClusterNode.socketedItem;
              const jewelDisplay = resolveLocalizedItemDisplay(j, locale, build.game);
              return (
                <div className="space-y-1">
                  <div className="text-emerald-300 font-semibold">{jewelDisplay.displayName}</div>
                  {jewelDisplay.subtitle && jewelDisplay.subtitle !== jewelDisplay.displayName && (
                    <div className="text-[10px] text-zinc-400">{jewelDisplay.subtitle}</div>
                  )}
                  {getCleanItemModLines(j).map((line, idx) => (
                      <div key={idx} className="text-indigo-200">
                        • {localizeStatLine(line, locale, build.game)}
                      </div>
                    ))}
                </div>
              );
            })()
          ) : (
            <div className="space-y-1 text-sky-200/95">
              {formatPassiveEffectStats(hoveredClusterNode, locale, 'poe1').map((s, idx) => (
                <div key={idx}>• {s}</div>
              ))}
            </div>
          )}
          {!isPoe2FinderPreviewActive && hoveredClusterNode.kind === 'jewel' && hoveredClusterNode.allocated && (
            <div className="pt-1 text-amber-200">{treeJewelHint(locale, Boolean(hoveredClusterNode.socketedItem), 0)}</div>
          )}
        </div>
      )}

      {/* Rich Bilingual Hover Tooltip with Live Node Power Delta & Timeless Jewel Annotations */}
      {hoveredNode && !masteryModalNode && !activeChoiceModalNode && (() => {
        const {
          timelessAnn,
          isTimelessReplace,
          override,
          chosenAttr,
          title: displayTitle,
          secondaryTitle: displaySecondaryTitle,
        } = resolveEffectiveNodeDisplay(hoveredNode);
        const { width, height } = viewportRef.current ?? { width: 800, height: 600 };
        const desktopTimelessTheme = build.game === 'poe2'
          ? resolvePoe2TimelessVisualTheme(timelessAnn?.jewelType ?? contextForSocket(hoveredNode.id)?.parsed.jewelType)
          : null;
        const desktopTimelessTokens = getTimelessTooltipTokens(desktopTimelessTheme);
        return (
        <div
          ref={tooltipRef}
          data-testid="tree-node-tooltip"
          onMouseEnter={() => {
            tooltipHoverRef.current = true;
            if (tooltipLeaveTimerRef.current !== null) {
              window.clearTimeout(tooltipLeaveTimerRef.current);
              tooltipLeaveTimerRef.current = null;
            }
          }}
          onMouseLeave={() => {
            tooltipHoverRef.current = false;
            setHoveredNodeId(null);
          }}
          onWheel={(e) => {
            if (tooltipOverflowing) {
              e.stopPropagation();
            }
          }}
          className={`${tooltipOverflowing || interactiveTooltip ? 'pointer-events-auto' : 'pointer-events-none'} hidden md:block absolute z-30 w-80 max-w-[calc(100%-1.5rem)] overflow-y-auto break-words [overflow-wrap:anywhere] whitespace-pre-line rounded-md border bg-[#0e111a]/98 shadow-2xl p-3 text-xs ${
            (isTimelessReplace || timelessAnn?.mode === 'conquered_pending')
              ? desktopTimelessTokens.cardBorder
              : timelessAnn
                ? (desktopTimelessTheme ? desktopTimelessTokens.cardBorder : 'border-amber-400/65')
                : desktopTimelessTheme
                  ? desktopTimelessTokens.cardBorder
                  : 'border-amber-500/45'
          }`}
          style={nodeTooltipPosition(mousePos.x, mousePos.y, width, height, tooltipHeight)}
        >
          {freeNodeCostPill(hoveredNode)}
          <Poe2QuestFlagWarning game={build.game} node={hoveredNode} locale={locale} />
          {timelessAnn && isTimelessReplace && !timelessAnn.resolutionSource && (
            <div
              data-testid="timeless-tooltip-badge"
              className={`mb-1.5 inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold max-w-full truncate ${desktopTimelessTokens.badge}`}
            >
              <span>
                {uiText(
                  locale,
                  `✦ 永恒珠宝替换 · ${formatTimelessJewelLabel(timelessAnn, locale)}`,
                  `✦ Timeless Replaced · ${formatTimelessJewelLabel(timelessAnn, locale)}`,
                  `✦ 永恆珠寶替換 · ${formatTimelessJewelLabel(timelessAnn, locale)}`,
                )}
              </span>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 border-b border-[#262d40] pb-1.5 mb-2">
            <div className="min-w-0">
              <div
                className={`font-bold text-sm truncate ${
                  isTimelessReplace ? desktopTimelessTokens.title : chosenAttr ? ATTRIBUTE_TEXT_CLASS[chosenAttr] : 'text-amber-200'
                }`}
              >
                {displayTitle}
              </div>
              {displaySecondaryTitle && (
                <div className="text-[10px] text-zinc-400 truncate">{displaySecondaryTitle}</div>
              )}
            </div>
            <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 shrink-0">
              {formatPassiveNodeKindLabel(hoveredNode.kind, locale)}
            </span>
          </div>

          <div className={`space-y-1 ${chosenAttr ? ATTRIBUTE_TEXT_CLASS[chosenAttr] : 'text-sky-200/95'}`}>
            {timelessAnn?.mode === 'conquered_pending' && showConqueredAction(hoveredNode.id)}
            {timelessAnn && isTimelessReplace ? (
              <div data-testid="timeless-tooltip-section" className="space-y-2">
                <div className={`space-y-1 font-medium ${desktopTimelessTokens.statText}`}>
                  {formatTimelessStats(timelessAnn).map((stat, idx) => (
                    <div key={idx}>• {stat}</div>
                  ))}
                </div>
                <div className="pt-1.5 border-t border-[#262d40]/80 text-[11px] text-zinc-400 space-y-0.5">
                  <div className="text-[10px] text-zinc-500">
                    {uiText(
                      locale,
                      `原天赋：${localizeText(hoveredNode.name, locale)}`,
                      `Original: ${localizeText(hoveredNode.name, locale)}`,
                      `原天賦：${localizeText(hoveredNode.name, locale)}`,
                    )}
                  </div>
                  {getDisplayStats(hoveredNode).map((stat, idx) => (
                    <div key={idx} className="line-through decoration-zinc-600/70">
                      • {stat}
                    </div>
                  ))}
                </div>
              </div>
            ) : override ? (
              <div className="text-teal-200 space-y-0.5"><p className="font-medium">{overrideLabel(override, locale)}</p>{override.stats.map((stat, index) => <p key={index}>• {overrideStatLabel(stat, locale)}</p>)}</div>
            ) : hoveredNode.kind === 'mastery' ? (
              <div className="text-sky-300">
                {build.tree.masteryEffects[hoveredNode.id]
                  ? getDisplayStats(hoveredNode).join(' / ')
                  : isPoe2FinderPreviewActive
                    ? uiText(locale, '专精节点', 'Mastery', '專精節點')
                    : uiText(locale, '点击选择专精词缀效果', 'Click to choose a Mastery effect')}
              </div>
            ) : hoveredNode.kind === 'jewel' && build.tree.socketedJewels?.[hoveredNode.id] ? (
              (() => {
                const j = build.items[build.tree.socketedJewels![hoveredNode.id]!];
                if (!j) return <div className="text-zinc-400 italic">{uiText(locale, '珠宝插槽', 'Jewel Socket', '珠寶插槽')}</div>;
                const jewelDisplay = resolveLocalizedItemDisplay(j, locale, build.game);
                const socketTheme = build.game === 'poe2'
                  ? resolvePoe2TimelessVisualTheme(contextForSocket(hoveredNode.id)?.parsed.jewelType ?? j.name)
                  : null;
                const metaLines = build.game === 'poe2' ? getPoe2TimelessSocketMetadataLines(socketTheme, locale) : [];
                const titleClass = build.game === 'poe2' ? getSocketedJewelTitleClass(j.rarity) : 'text-emerald-300';
                const rawLines = getCleanItemModLines(j);
                const cleanLines = metaLines.length > 0
                  ? rawLines.filter(line => !/^Limited to\s*[:：]\s*1\s+Historic$/i.test(line.trim()))
                  : rawLines;
                return (
                  <div className="space-y-0.5">
                    <div className={`font-semibold ${titleClass}`}>
                      {jewelDisplay.displayName}
                    </div>
                    {jewelDisplay.subtitle && jewelDisplay.subtitle !== jewelDisplay.displayName && (
                      <div className="text-[10px] text-zinc-400">{jewelDisplay.subtitle}</div>
                    )}
                    {metaLines.length > 0 && (
                      <div className="text-[10px] text-zinc-400">
                        {metaLines.join(' · ')}
                      </div>
                    )}
                    {cleanLines.map((line, idx) => (
                        <div key={idx} className="text-indigo-200">
                          • {localizeStatLine(line, locale, build.game)}
                        </div>
                      ))}
                  </div>
                );
              })()
            ) : (() => {
              const displayStats = getDisplayStats(hoveredNode);
              return displayStats.length === 0 ? (
                hoveredNode.kind === 'jewel' ? null : <div className="text-zinc-400 italic">{t(locale, 'tree.start')}</div>
              ) : (
                displayStats.map((stat, idx) => (
                  <div key={idx}>• {stat}</div>
                ))
              );
            })()}

            {!isPoe2FinderPreviewActive && hoveredNode.kind === 'jewel' && inspectedJewel?.id === hoveredNode.id && (
              <div className="pt-1 text-amber-200">{treeJewelHint(locale, inspectedJewel.occupied, inspectedJewel.points)}</div>
            )}
            {isTimelessReplace && showConqueredAction(hoveredNode.id)}
            {socketSummary(hoveredNode.id)}
            {timelessAnn && timelessAnn.mode === 'add' && (
              <div
                data-testid="timeless-tooltip-section"
                className={`mt-2 rounded border px-2 py-1.5 space-y-0.5 ${desktopTimelessTokens.addedBox}`}
              >
                <div className={`text-[10px] font-semibold ${desktopTimelessTokens.addedTitle}`}>
                  {uiText(
                    locale,
                    `✦ 永恒珠宝附加效果 · ${formatTimelessJewelLabel(timelessAnn, locale)}`,
                    `✦ Timeless Added · ${formatTimelessJewelLabel(timelessAnn, locale)}`,
                    `✦ 永恆珠寶附加效果 · ${formatTimelessJewelLabel(timelessAnn, locale)}`,
                  )}
                </div>
                {formatTimelessStats(timelessAnn).map((stat, idx) => (
                  <div key={idx} className={desktopTimelessTokens.addedStat}>
                    + {stat}
                  </div>
                ))}
              </div>
            )}

            {hoveredNode.kind === 'start' && activeAlternateStartSet.has(hoveredNode.id) && <p
              data-testid="alternate-class-start-unlocked" className="rounded border border-amber-500/50 bg-amber-950/30 p-2 text-xs text-amber-200">
              {isPoe2FinderPreviewActive
                ? uiText(locale, '已解锁异职业起点', 'Alternate Class Start Unlocked', '已解鎖異職業起點')
                : uiText(locale, '已解锁异职业起点（可直接从此处点亮天赋）',
                    'Alternate Class Start Unlocked (allocate passives directly from here)',
                    '已解鎖異職業起點（可直接從此處點亮天賦）')}
            </p>}
            {hoveredNode.kind === 'notable' && anointRecipes[String(hoveredNode.id)] && (
              <div
                data-testid="tree-node-anoint-recipe"
                className="mt-2 pt-2 border-t border-[#262d40] space-y-1"
              >
                <div className="text-[10px] font-semibold text-amber-300/90">
                  {build.game === 'poe2'
                    ? uiText(locale, '涂油配方（精炼情绪）', 'Anoint Recipe (Distilled Emotions)', '塗油配方（精煉情緒）')
                    : uiText(locale, '涂油配方（圣油）', 'Anoint Recipe (Oils)', '塗油配方（聖油）')}
                </div>
                <AnointRecipeChips
                  recipe={anointRecipes[String(hoveredNode.id)]!}
                  locale={locale}
                  sprites={nodeSprites}
                  iconSize={16}
                  compact
                />
              </div>
            )}
          </div>

          {hoveredPower && (
            <div className="mt-2.5 pt-2 border-t border-[#262d40] space-y-1">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[10px] uppercase tracking-wider text-zinc-400 font-semibold">
                  {t(locale, 'tree.nodePower')}{' '}
                  {hoverPathNodeCount > 1 &&
                    uiText(
                      locale,
                      `(+${hoverPathNodeCount} 点)`,
                      `(+${hoverPathNodeCount} pts)`,
                      `(+${hoverPathNodeCount} 點)`,
                    )}
                </div>
                {isHighEfficiencyHover && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/50 bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-mono font-semibold text-emerald-300">
                    <Sparkles className="w-2.5 h-2.5" />
                    {uiText(locale, '高效', 'High Eff.')}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-1 font-mono text-[11px]">
                <div className={hoveredPower.dpsDelta >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                  DPS: {hoveredPower.dpsDelta >= 0 ? '+' : ''}
                  {Math.round(hoveredPower.dpsDelta).toLocaleString()} (
                  {hoveredPower.dpsDeltaPct >= 0 ? '+' : ''}
                  {hoveredPower.dpsDeltaPct}%)
                </div>
                <div className={hoveredPower.lifeDelta >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                  {uiText(locale, '生命', 'Life', '生命')}: {hoveredPower.lifeDelta >= 0 ? '+' : ''}
                  {hoveredPower.lifeDelta}
                </div>
                <div className={hoveredPower.esDelta >= 0 ? 'text-sky-300' : 'text-rose-400'}>
                  {uiText(locale, '护盾', 'ES', '護盾')}: {hoveredPower.esDelta >= 0 ? '+' : ''}
                  {hoveredPower.esDelta}
                </div>
                <div className={hoveredPower.ehpDelta >= 0 ? 'text-emerald-300' : 'text-rose-400'}>
                  EHP: {hoveredPower.ehpDelta >= 0 ? '+' : ''}
                  {Math.round(hoveredPower.ehpDelta).toLocaleString()}
                </div>
              </div>
              {(hoverDpsPerPoint !== null || hoverEhpPerPoint !== null) && (
                <div className="space-y-0.5 rounded bg-[#0a0d14]/70 border border-[#252b3d] px-2 py-1 font-mono text-[10px]">
                  <div className="text-[9px] uppercase tracking-wider text-zinc-500 font-sans font-semibold">
                    {uiText(locale, '每点收益效率', 'Per-Point Efficiency')}
                  </div>
                  {hoverDpsPerPoint !== null && (
                    <div
                      className={
                        isHighEfficiencyHover ? 'text-emerald-300 font-semibold' : 'text-zinc-300'
                      }
                    >
                      DPS {hoveredPower.dpsDeltaPct >= 0 ? '+' : ''}
                      {hoveredPower.dpsDeltaPct}%{' '}
                      <span className="text-zinc-400">
                        {uiText(locale, `(每点 ${hoverDpsPerPoint >= 0 ? '+' : ''}${hoverDpsPerPoint.toFixed(1)}%)`, `(${hoverDpsPerPoint >= 0 ? '+' : ''}${hoverDpsPerPoint.toFixed(1)}%/pt)`)}
                      </span>
                    </div>
                  )}
                  {hoverEhpPerPoint !== null && (
                    <div className="text-sky-300">
                      EHP {hoverEhpDeltaPct >= 0 ? '+' : ''}
                      {hoverEhpDeltaPct.toFixed(1)}%{' '}
                      <span className="text-zinc-400">
                        {uiText(locale, `(每点 ${hoverEhpPerPoint >= 0 ? '+' : ''}${hoverEhpPerPoint.toFixed(1)}%)`, `(${hoverEhpPerPoint >= 0 ? '+' : ''}${hoverEhpPerPoint.toFixed(1)}%/pt)`)}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
          {isPoe2FinderPreviewActive ? (
            <div data-testid="timeless-preview-tooltip-note" className="text-[10px] text-[var(--accent)]/90 pt-1.5 border-t border-[#262d40]/80">
              {uiText(locale, '种子预览中：仅查看词缀，点击「装备」后生效', 'Seed preview: inspect only; click Equip to apply', '種子預覽中：僅查看詞綴，點擊「裝備」後生效')}
            </div>
          ) : isNodeAllocated(hoveredNode) && hoveredNode.kind !== 'start' ? (
            <div className="text-[10px] text-zinc-400 pt-1.5 border-t border-[#262d40]/80">
              {build.game === 'poe2' && hoveredNode.variantEffects?.length
                ? uiText(locale, '点击选择升华效果 · Ctrl/⌘ + 点击取消分配', 'Click to choose ascendancy option · Ctrl/⌘ + Click to unallocate', '點擊選擇昇華效果 · Ctrl/⌘ + 點擊取消配置')
                : isPoe2SelectableAttributeNode(hoveredNode, build.game) && !isTimelessReplace && !override
                  ? uiText(locale, '点击切换力量/敏捷/智慧 · Ctrl/⌘ + 点击取消分配', 'Click to switch Str/Dex/Int · Ctrl/⌘ + Click to unallocate', '點擊切換力量/敏捷/智慧 · Ctrl/⌘ + 點擊取消配置')
                  : hoveredNode.kind === 'jewel'
                    ? uiText(locale, 'Ctrl/⌘ + 点击取消分配', 'Ctrl/⌘ + Click to unallocate', 'Ctrl/⌘ + 點擊取消配置')
                  : hoveredNode.kind === 'mastery'
                    ? uiText(locale, '点击打开配置 · Ctrl/⌘ + 点击取消分配', 'Click to configure · Ctrl/⌘ + Click to unallocate', '點擊開啟配置 · Ctrl/⌘ + 點擊取消配置')
                    : uiText(locale, '点击取消分配此天赋', 'Click to unallocate passive', '點擊取消配置此天賦')}
            </div>
          ) : build.game === 'poe2' && hoveredNode.variantEffects?.length ? (
            <div className="text-[10px] text-amber-300/85 pt-1.5 border-t border-[#262d40]/80">
              {uiText(locale, '点击分配并在节点旁选择升华效果', 'Click to allocate and choose option', '點擊配置並於節點旁選擇昇華效果')}
            </div>
          ) : null}
        </div>
        );
      })()}

      {/* Mobile Tap Node Detail Card (shares effective override + Timeless Jewel resolution with Desktop) */}
      {attrModalNode && isPoe2SelectableAttributeNode(attrModalNode, build.game) && timelessAnnotations.get(attrModalNode.id)?.mode !== 'replace' && !activeNodeOverrides?.[attrModalNode.id] && (
        <div className="fixed inset-0 z-50 hidden md:flex items-center justify-center bg-black/65 p-4" onClick={() => setAttrModalNodeId(null)}>
          <div role="dialog" aria-modal="true" aria-labelledby="poe2-attribute-picker-title" data-testid="poe2-attribute-picker-modal" className="w-full max-w-sm rounded-lg border border-amber-500/40 bg-[#10141f] p-4 shadow-2xl" onClick={event => event.stopPropagation()}>
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 id="poe2-attribute-picker-title" className="font-semibold text-amber-200">{uiText(locale, '选择属性', 'Choose Attribute', '選擇屬性')}</h2>
              <button type="button" data-testid="poe2-attr-modal-close" aria-label={uiText(locale, '关闭', 'Close', '關閉')} onClick={() => setAttrModalNodeId(null)} className="rounded p-1 text-zinc-300 hover:bg-white/10"><X className="h-4 w-4" /></button>
            </div>
            <div className="flex flex-col gap-2">
              {ATTRIBUTE_CHOICES.map(choice => (
                <button key={choice} type="button" data-testid={`poe2-attr-option-${choice}`} aria-pressed={build.tree.attributeOverrides?.[attrModalNode.id] === choice} onClick={() => { setAttributeOverride(attrModalNode.id, choice); setAttrModalNodeId(null); }} className={`rounded border border-current/30 px-3 py-2 text-left hover:bg-white/10 ${ATTRIBUTE_TEXT_CLASS[choice]}`}>
                  {formatPoe2ChosenAttributeDisplay(attrModalNode, choice, locale).stats[nodeAttributeStatIndex(attrModalNode)]}
                </button>
              ))}
            </div>
            {isNodeAllocated(attrModalNode) && <button type="button" data-testid="poe2-attr-unallocate-btn" className="mt-4 w-full rounded border border-rose-500/40 px-3 py-2 text-sm text-rose-300 hover:bg-rose-950/40" onClick={() => { unallocatePassiveNode(attrModalNode.id); setAttrModalNodeId(null); }}>{uiText(locale, '取消分配此节点', 'Unallocate Passive Node', '取消配置此節點')}</button>}
          </div>
        </div>
      )}
      {activeChoiceModalNode && (() => {
        const containerW = viewportRef.current?.width ?? containerRef.current?.clientWidth ?? 1024;
        const containerH = viewportRef.current?.height ?? containerRef.current?.clientHeight ?? 768;
        const anchorX = containerW / 2 + activeChoiceModalNode.x * camera.zoom + camera.x;
        const anchorY = containerH / 2 + activeChoiceModalNode.y * camera.zoom + camera.y;
        const estHeight = Math.min(460, 140 + (activeChoiceModalNode.variantEffects?.length ?? 0) * 104);
        const pos = computeAnchoredPopoverPosition({
          anchorX,
          anchorY,
          containerWidth: containerW,
          containerHeight: containerH,
          popoverWidth: 312,
          popoverHeight: estHeight,
        });
        const selectedId = getSelectedPassiveVariantEffect(activeChoiceModalNode, build.tree.masteryEffects[activeChoiceModalNode.id])?.id.toString();
        return (
          <AscendancyChoicePopover
            parent={activeChoiceModalNode}
            selectedId={selectedId}
            allocated={isNodeAllocated(activeChoiceModalNode)}
            locale={locale}
            left={pos.left}
            top={pos.top}
            maxHeight={pos.maxHeight}
            onSelect={value => {
              transformBuild(current => selectWarbandChoice(current, tree, activeChoiceModalNode.id, value));
              if (value) setChoiceModalNodeId(null);
            }}
            onUnallocate={() => {
              unallocatePassiveNode(activeChoiceModalNode.id);
              setChoiceModalNodeId(null);
            }}
            onClose={() => setChoiceModalNodeId(null)}
          />
        );
      })()}
      {mobileInspectedNode && !masteryModalNode && jewelModalNodeId === null && (() => {
        const {
          timelessAnn,
          isTimelessReplace,
          override,
          chosenAttr,
          title: displayTitle,
          secondaryTitle: displaySecondaryTitle,
        } = resolveEffectiveNodeDisplay(mobileInspectedNode);
        const mobileTimelessTheme = build.game === 'poe2'
          ? resolvePoe2TimelessVisualTheme(timelessAnn?.jewelType ?? contextForSocket(mobileInspectedNode.id)?.parsed.jewelType)
          : null;
        const mobileTimelessTokens = getTimelessTooltipTokens(mobileTimelessTheme);
        return (
          <div
            data-testid="mobile-node-detail-card"
            className={`md:hidden absolute left-2 right-2 ${treeCompareEnabled ? 'bottom-14' : 'bottom-2'} z-30 max-h-[calc(100%-6rem)] overflow-y-auto max-w-full rounded-lg border bg-[#0e111a]/98 p-3 text-xs shadow-2xl space-y-1.5 ${
              (isTimelessReplace || timelessAnn?.mode === 'conquered_pending')
                ? mobileTimelessTokens.cardBorder
                : timelessAnn
                  ? (mobileTimelessTheme ? mobileTimelessTokens.cardBorder : 'border-amber-400/65')
                  : mobileTimelessTheme
                    ? mobileTimelessTokens.cardBorder
                    : override
                      ? 'border-teal-400/60'
                      : 'border-amber-500/45'
            }`}
          >
            {freeNodeCostPill(mobileInspectedNode)}
            <Poe2QuestFlagWarning game={build.game} node={mobileInspectedNode} locale={locale} />
            {timelessAnn && isTimelessReplace && !timelessAnn.resolutionSource && (
              <div className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold max-w-full truncate ${mobileTimelessTokens.badge}`}>
                {uiText(
                  locale,
                  `✦ 永恒珠宝替换 · ${formatTimelessJewelLabel(timelessAnn, locale)}`,
                  `✦ Timeless Replaced · ${formatTimelessJewelLabel(timelessAnn, locale)}`,
                  `✦ 永恆珠寶替換 · ${formatTimelessJewelLabel(timelessAnn, locale)}`,
                )}
              </div>
            )}
            <div className="flex items-start justify-between gap-2 border-b border-[#262d40] pb-1">
              <div className="min-w-0">
                <div className={`font-bold text-sm truncate ${isTimelessReplace ? mobileTimelessTokens.title : override ? 'text-teal-200' : chosenAttr ? ATTRIBUTE_TEXT_CLASS[chosenAttr] : 'text-amber-200'}`}>
                  {displayTitle}
                </div>
                {isTimelessReplace ? (
                  <div className="text-[10px] text-zinc-400 truncate">
                    {uiText(
                      locale,
                      `原天赋：${localizeText(mobileInspectedNode.name, locale)}`,
                      `Original: ${localizeText(mobileInspectedNode.name, locale)}`,
                      `原天賦：${localizeText(mobileInspectedNode.name, locale)}`,
                    )}
                  </div>
                ) : displaySecondaryTitle ? (
                  <div className="text-[10px] text-zinc-400 truncate">{displaySecondaryTitle}</div>
                ) : null}
              </div>
              <button
                type="button"
                aria-label={uiText(locale, '关闭节点详情', 'Close node details', '關閉節點詳情')}
                onClick={() => setMobileInspectedNodeId(null)}
                className="p-1 rounded text-zinc-400 hover:text-zinc-100 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className={`${build.game === 'poe2' && (mobileInspectedNode.variantEffects?.length || timelessAnn || contextForSocket(mobileInspectedNode.id)) ? 'max-h-[45dvh]' : 'max-h-40'} overflow-y-auto break-words [overflow-wrap:anywhere] whitespace-pre-line space-y-1 ${chosenAttr ? ATTRIBUTE_TEXT_CLASS[chosenAttr] : 'text-sky-200/95'}`}>
              {timelessAnn?.mode === 'conquered_pending' && showConqueredAction(mobileInspectedNode.id)}
              {timelessAnn && isTimelessReplace ? (
                <div data-testid="mobile-timeless-tooltip-section" className="space-y-1.5">
                  <div className={`space-y-0.5 font-medium ${mobileTimelessTokens.statText}`}>
                    {formatTimelessStats(timelessAnn).map((stat, idx) => (
                      <div key={idx} className="break-words">• {stat}</div>
                    ))}
                  </div>
                  {getDisplayStats(mobileInspectedNode).length > 0 && (
                    <div className="pt-1 border-t border-[#262d40]/80 text-[11px] text-zinc-400 space-y-0.5">
                      {getDisplayStats(mobileInspectedNode).map((stat, idx) => (
                        <div key={idx} className="line-through decoration-zinc-600/70 break-words">
                          • {stat}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <>
                  {override ? (
                    <div data-testid="mobile-node-override-section" className="text-teal-200 space-y-0.5">
                      {override.stats.map((stat, idx) => (
                        <div key={idx} className="break-words">• {overrideStatLabel(stat, locale)}</div>
                      ))}
                    </div>
                  ) : build.game === 'poe2' && mobileInspectedNode.kind === 'jewel' && build.tree.socketedJewels?.[mobileInspectedNode.id] ? (
                    (() => {
                      const j = build.items[build.tree.socketedJewels![mobileInspectedNode.id]!];
                      if (!j) return null;
                      const jewelDisplay = resolveLocalizedItemDisplay(j, locale, build.game);
                      const socketTheme = resolvePoe2TimelessVisualTheme(
                        contextForSocket(mobileInspectedNode.id)?.parsed.jewelType ?? j.name,
                      );
                      const metaLines = getPoe2TimelessSocketMetadataLines(socketTheme, locale);
                      const rawLines = getCleanItemModLines(j);
                      const cleanLines = metaLines.length > 0
                        ? rawLines.filter(line => !/^Limited to\s*[:：]\s*1\s+Historic$/i.test(line.trim()))
                        : rawLines;
                      return (
                        <div className="space-y-0.5">
                          <div className={`font-semibold ${getSocketedJewelTitleClass(j.rarity)}`}>
                            {jewelDisplay.displayName}
                          </div>
                          {jewelDisplay.subtitle && jewelDisplay.subtitle !== jewelDisplay.displayName && (
                            <div className="text-[10px] text-zinc-400">{jewelDisplay.subtitle}</div>
                          )}
                          {metaLines.length > 0 && (
                            <div className="text-[10px] text-zinc-400">
                              {metaLines.join(' · ')}
                            </div>
                          )}
                          {cleanLines.map((line, idx) => (
                            <div key={idx} className="text-indigo-200 break-words">
                              • {localizeStatLine(line, locale, build.game)}
                            </div>
                          ))}
                        </div>
                      );
                    })()
                  ) : (
                    (build.game === 'poe2' && isNodeAllocated(mobileInspectedNode) && mobileInspectedNode.variantEffects?.length && !getSelectedPassiveVariantEffect(mobileInspectedNode, build.tree.masteryEffects[mobileInspectedNode.id])
                      ? formatPassiveNodeDisplayStats({ ...mobileInspectedNode, variantEffects: undefined }, locale, build.game)
                      : getDisplayStats(mobileInspectedNode)
                    ).map((stat, idx) => (
                      <div key={idx} className="break-words">• {stat}</div>
                    ))
                  )}
                  {timelessAnn && timelessAnn.mode === 'add' && (
                    <div
                      data-testid="mobile-timeless-tooltip-section"
                      className={`mt-1.5 rounded border px-2 py-1 space-y-0.5 ${mobileTimelessTokens.addedBox}`}
                    >
                      <div className={`text-[10px] font-semibold ${mobileTimelessTokens.addedTitle}`}>
                        {uiText(
                          locale,
                          `✦ 永恒珠宝附加效果 · ${formatTimelessJewelLabel(timelessAnn, locale)}`,
                          `✦ Timeless Added · ${formatTimelessJewelLabel(timelessAnn, locale)}`,
                          `✦ 永恆珠寶附加效果 · ${formatTimelessJewelLabel(timelessAnn, locale)}`,
                        )}
                      </div>
                      {formatTimelessStats(timelessAnn).map((stat, idx) => (
                        <div key={idx} className={`${mobileTimelessTokens.addedStat} break-words`}>
                          + {stat}
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
              {isTimelessReplace && showConqueredAction(mobileInspectedNode.id)}
              {socketSummary(mobileInspectedNode.id)}
              {mobileInspectedNode.kind === 'jewel' && inspectedJewel && (
                inspectedJewel.occupied || inspectedJewel.points === 0 ? (
                  <button type="button" className={mobileTimelessTokens.button} data-testid="mobile-manage-jewel-socket-btn"
                    onClick={() => openJewelSocketModal(mobileInspectedNode.id)}>
                    {inspectedJewel.occupied
                      ? uiText(locale, '调整 / 更换珠宝', 'Edit / replace jewel', '調整 / 更換珠寶')
                      : uiText(locale, '镶嵌 / 管理珠宝', 'Socket / manage jewel', '鑲嵌 / 管理珠寶')}
                  </button>
                ) : inspectedJewel.points !== null && (
                  <button type="button" className={mobileTimelessTokens.button} data-testid="mobile-allocate-jewel-socket-btn"
                    onClick={() => allocateAndManageJewel(mobileInspectedNode.id)}>
                    {uiText(locale, `点亮并配置珠宝 (+${inspectedJewel.points} 点)`,
                      `Allocate & socket (+${inspectedJewel.points} pts)`, `點亮並配置珠寶 (+${inspectedJewel.points} 點)`)}
                  </button>
                )
              )}
              {build.game === 'poe2' && isNodeAllocated(mobileInspectedNode) && mobileInspectedNode.variantEffects?.length && (
                <MobileAscendancyChoiceList
                  parent={mobileInspectedNode}
                  selectedId={getSelectedPassiveVariantEffect(mobileInspectedNode, build.tree.masteryEffects[mobileInspectedNode.id])?.id.toString()}
                  locale={locale}
                  onSelect={value => transformBuild(current => selectWarbandChoice(current, tree, mobileInspectedNode.id, value))}
                />
              )}
              {isNodeAllocated(mobileInspectedNode) && !isTimelessReplace && !override && isPoe2SelectableAttributeNode(mobileInspectedNode, build.game) && (
                <div className="flex flex-wrap gap-1.5 pt-2">
                  {ATTRIBUTE_CHOICES.map(choice => (
                    <button key={choice} type="button" data-testid={`mobile-attr-choice-${choice}`} aria-pressed={chosenAttr === choice} onClick={() => setAttributeOverride(mobileInspectedNode.id, choice)} className={`rounded-full border border-current/30 px-2 py-1 hover:bg-white/10 ${ATTRIBUTE_TEXT_CLASS[choice]}`}>
                      {formatPoe2ChosenAttributeDisplay(mobileInspectedNode, choice, locale).stats[nodeAttributeStatIndex(mobileInspectedNode)]}
                    </button>
                  ))}
                </div>
              )}
              {isNodeAllocated(mobileInspectedNode) && mobileInspectedNode.kind !== 'start' && (
                <button type="button" data-testid="mobile-node-unallocate-btn" className="mt-2 rounded border border-rose-500/40 px-2 py-1 text-rose-300 hover:bg-rose-950/40" onClick={() => {
                  if (mobileInspectedNode.kind === 'mastery') setMasteryEffect(mobileInspectedNode.id, null);
                  else unallocatePassiveNode(mobileInspectedNode.id);
                  setMobileInspectedNodeId(null);
                }}>{uiText(locale, '取消分配此节点', 'Unallocate Node', '取消配置此節點')}</button>
              )}
              {mobileInspectedNode.kind === 'notable' && anointRecipes[String(mobileInspectedNode.id)] && (
                <div
                  data-testid="mobile-node-anoint-recipe"
                  className="mt-1.5 pt-1.5 border-t border-[#262d40] space-y-1"
                >
                  <div className="text-[10px] font-semibold text-amber-300/90">
                    {build.game === 'poe2'
                      ? uiText(locale, '涂油配方（精炼情绪）', 'Anoint Recipe (Distilled Emotions)', '塗油配方（精煉情緒）')
                      : uiText(locale, '涂油配方（圣油）', 'Anoint Recipe (Oils)', '塗油配方（聖油）')}
                  </div>
                  <AnointRecipeChips
                    recipe={anointRecipes[String(mobileInspectedNode.id)]!}
                    locale={locale}
                    sprites={nodeSprites}
                    iconSize={16}
                    compact
                  />
                </div>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
}

import type {
  Build,
  CalcOutput,
  DamageType,
  GameId,
  GemDefinition,
  Item,
  Locale,
  PassiveTreeData,
} from '@webpob/core';
import {
  getClassesForGame,
  getDataManifest,
  getGemById,
  resolveGemFromPobRef,
  getLatestTreeVersion,
  getTreeForGame,
  resolveSameOriginDataUrl,
  resolveVersionedDataUrl,
} from '@webpob/data';
import { localizeText, uiText } from '@webpob/i18n';
import {
  loadAscendancyArtManifest,
  resolvePoe1SpriteRect,
  resolvePoe2AscBgMeta,
  resolvePoe2PortraitFile,
  type AscendancyArtManifest,
  type Poe1SpriteRect,
} from './ascendancyArt';
import { loadGemIconCatalog, resolveGemIcon, type GemIconCatalog } from './gemIcons';
import {
  loadItemIconCatalog,
  resolveItemIcon,
  type ItemIconCatalog,
  type ResolvedItemIcon,
} from './itemIcons';
import { resolveLocalizedItemDisplay } from './itemDisplayName';
import { getPoe2WeaponSetTokens, POE2_WEAPON_SET_PALETTE } from './poe2/weaponSetPalette';

const CARD_TREE_COLORS = {
  main: { cardEdge: 'rgba(245, 191, 90, 0.68)', cardNode: '#fde68a', cardSmallNode: '#f59e0b' },
  asc: { cardEdge: 'rgba(244, 114, 182, 0.72)', cardNode: '#f472b6', cardSmallNode: '#f9a8d4' },
  ws1: POE2_WEAPON_SET_PALETTE.set1,
  ws2: POE2_WEAPON_SET_PALETTE.set2,
  ws3: POE2_WEAPON_SET_PALETTE.set3,
};

export type BuildCardLayout = 'landscape' | 'portrait';

export interface BuildCardDamageSegment {
  type: DamageType;
  label: string;
  value: number;
  share: number;
  color: string;
}

export interface BuildCardSkillGem {
  gemId: string;
  name: string;
  level: number;
  quality: number;
  isSupport: boolean;
  color: 'red' | 'green' | 'blue' | 'white';
  iconUrl?: string;
}

export interface BuildCardHighlightItem {
  id: string;
  slot: string;
  name: string;
  baseName: string;
  rarity: Item['rarity'];
  icon: ResolvedItemIcon | null;
}

export interface BuildCardPassivePreview {
  bounds: { minX: number; maxX: number; minY: number; maxY: number };
  backdropDots: Array<{ x: number; y: number }>;
  edges: Array<{
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    kind: 'main' | 'ws1' | 'ws2' | 'ws3' | 'asc';
  }>;
  nodes: Array<{
    id: number;
    x: number;
    y: number;
    kind: 'small' | 'notable' | 'keystone' | 'jewel' | 'start';
    set: 'main' | 'ws1' | 'ws2' | 'ws3' | 'asc';
    socketed: boolean;
  }>;
  allocatedCount: number;
  ascendancyCount: number;
  jewelCount: number;
}

export interface BuildCardViewModel {
  game: GameId;
  gameShortLabel: string;
  gameFullLabel: string;
  treeVersionRaw: string;
  versionDisplay: string;
  buildName: string;
  classLabel: string;
  ascendancyLabel: string;
  level: number;
  activeWeaponSet: 1 | 2 | 3;
  mainSkillName: string;
  mainSkillLevel?: number;
  mainSkillQuality?: number;
  headlineKind: 'fullDps' | 'averageDamage' | 'totalDps';
  headlineLabel: string;
  headlineValue: number;
  damageSegments: BuildCardDamageSegment[];
  ailmentBadges: Array<{ label: string; value: number; color: string }>;
  mainSkillGems: BuildCardSkillGem[];
  highlightedItems: BuildCardHighlightItem[];
  highlightedItemsAreUniques: boolean;
  keystones: string[];
  ascendancyNotables: string[];
  notables: string[];
  passivePreview: BuildCardPassivePreview;
}

interface LoadedCardAssets {
  heroBgImage: HTMLImageElement | null;
  heroBgCrop?: Poe1SpriteRect;
  portraitImage: HTMLImageElement | null;
  portraitCrop?: Poe1SpriteRect;
  gemImages: Map<string, HTMLImageElement>;
  itemSheetImages: Map<string, HTMLImageElement>;
}

const FONT_SANS =
  '"Inter", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", system-ui, -apple-system, sans-serif';
const FONT_MONO = '"JetBrains Mono", "SF Mono", "Menlo", "Consolas", monospace';

const DAMAGE_META: Record<
  DamageType,
  { color: string; zh: string; zhTw: string; en: string }
> = {
  Physical: { color: '#d6d3d1', zh: '物理', zhTw: '物理', en: 'Phys' },
  Fire: { color: '#f97316', zh: '火焰', zhTw: '火焰', en: 'Fire' },
  Cold: { color: '#38bdf8', zh: '冰霜', zhTw: '冰冷', en: 'Cold' },
  Lightning: { color: '#facc15', zh: '闪电', zhTw: '閃電', en: 'Lightning' },
  Chaos: { color: '#c084fc', zh: '混沌', zhTw: '混沌', en: 'Chaos' },
};

const GEM_COLOR_HEX: Record<'red' | 'green' | 'blue' | 'white', string> = {
  red: '#ef4444',
  green: '#22c55e',
  blue: '#3b82f6',
  white: '#cbd5e1',
};

function fmtInt(n: number): string {
  if (!Number.isFinite(n)) return '0';
  return Math.round(n).toLocaleString('en-US');
}

export function fmtCompactMetric(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 100_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (abs >= 10_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (abs >= 100_000) return `${(n / 1_000).toFixed(1)}K`;
  return Math.round(n).toLocaleString('en-US');
}

export function formatTreeVersionLabel(rawVersion: string | undefined, game: GameId): string {
  const fallback = getLatestTreeVersion(game) ?? (game === 'poe2' ? '1_0' : '3_30');
  const clean = (rawVersion || fallback).trim();
  if (!clean) return game === 'poe2' ? '1.0' : '3.30';
  if (/alternate$/i.test(clean)) {
    const base = clean.replace(/_?alternate$/i, '').replace(/_/g, '.');
    return `${base} Alt`;
  }
  return clean.replace(/_/g, '.');
}

function escapeMarkdownInline(raw: string): string {
  return raw
    .replace(/\r?\n/g, ' ')
    .replace(/([\\`*_{}[\]()#+\-.!|<>])/g, '\\$1')
    .replace(/@([A-Za-z0-9-]+)/g, '@\u200b$1')
    .trim();
}

function isGemDisplayName(value: string | undefined | false): value is string {
  if (!value || !value.trim()) return false;
  const name = value.trim();
  return !/^(?:SkillGem|SupportGem)|[\\/_]/i.test(name) && !/^Support[A-Z][A-Za-z0-9]*$/.test(name);
}

function extractMainSkillGems(
  build: Build,
  calc: CalcOutput,
  locale: Locale,
  gemIconCatalog: GemIconCatalog | null,
): BuildCardSkillGem[] {
  const mainGroup =
    build.skills.find((sg) => sg.id === build.mainSkillGroupId) ??
    build.skills.find((sg) => sg.enabled && sg.gems.some((g) => g.enabled)) ??
    build.skills[0];
  if (!mainGroup) return [];

  const enabledGems = mainGroup.gems.filter((g) => g.enabled);
  const targetActiveId = calc.offence.mainSkillGemInstanceId;
  const resolveGem = (inst: typeof enabledGems[number]): GemDefinition | undefined =>
    getGemById(build.game, inst.gemId, build.tree.treeVersion) ??
    resolveGemFromPobRef(build.game, {
      gemId: inst.gemId,
      skillId: inst.skillIdAttr,
      nameSpec: inst.nameSpec,
    });

  const activeGem =
    (targetActiveId ? enabledGems.find((g) => g.instanceId === targetActiveId) : undefined) ??
    enabledGems.find((g) => {
      const def = resolveGem(g);
      return def ? def.category !== 'support' : true;
    }) ??
    enabledGems[0];

  const ordered = activeGem
    ? [activeGem, ...enabledGems.filter((g) => g.instanceId !== activeGem.instanceId)]
    : enabledGems;

  const result: BuildCardSkillGem[] = [];
  for (let i = 0; i < ordered.length; i++) {
    const inst = ordered[i]!;
    const def = resolveGem(inst);
    const isSupport = i > 0 ? (def ? def.category === 'support' : true) : false;
    const rawName = [
      def && localizeText(def.name, locale),
      i === 0 && localizeText(calc.offence.mainSkillName, locale),
      inst.nameSpec,
    ].find(isGemDisplayName)?.trim();
    const cleanName = isSupport
      ? rawName?.replace(/\s+Support$/i, '') ?? uiText(locale, '未知辅助宝石', 'Unknown Support', '未知輔助寶石')
      : rawName ?? uiText(locale, '未知技能', 'Unknown Skill', '未知技能');
    const effLevel =
      i === 0 && calc.offence.mainSkillLevel !== undefined
        ? calc.offence.mainSkillLevel
        : inst.level;
    const effQuality =
      i === 0 && calc.offence.mainSkillQuality !== undefined
        ? calc.offence.mainSkillQuality
        : inst.quality;
    const canonicalGemId = def?.id ?? inst.gemId;
    result.push({
      gemId: canonicalGemId,
      name: cleanName,
      level: effLevel,
      quality: effQuality,
      isSupport,
      color: def?.color ?? 'white',
      iconUrl: resolveGemIcon(gemIconCatalog, build.game, canonicalGemId),
    });
  }
  return result.slice(0, 7);
}

const EQUIP_PRIORITY_SLOTS = [
  'Weapon 1',
  'Weapon 2',
  'Body Armour',
  'Helmet',
  'Amulet',
  'Gloves',
  'Boots',
  'Belt',
  'Ring 1',
  'Ring 2',
  'Ring 3',
  'Weapon 1 Swap',
  'Weapon 2 Swap',
] as const;

function extractHighlightedItems(
  build: Build,
  locale: Locale,
  itemIconCatalog: ItemIconCatalog | null,
): { items: BuildCardHighlightItem[]; areUniques: boolean } {
  const seen = new Set<string>();
  const uniques: BuildCardHighlightItem[] = [];
  const fallbacks: BuildCardHighlightItem[] = [];

  const pushItem = (slot: string, item: Item | undefined) => {
    if (!item || seen.has(item.id)) return;
    seen.add(item.id);
    const display = resolveLocalizedItemDisplay(item, locale, build.game);
    const entry: BuildCardHighlightItem = {
      id: item.id,
      slot,
      name: item.rarity === 'UNIQUE' ? display.displayName : display.listTitle,
      baseName: display.displayBase,
      rarity: item.rarity,
      icon: resolveItemIcon(itemIconCatalog, build.game, item, slot as never),
    };
    if (item.rarity === 'UNIQUE') {
      uniques.push(entry);
    } else if (!slot.startsWith('Flask') && !slot.startsWith('Charm')) {
      fallbacks.push(entry);
    }
  };

  for (const slot of EQUIP_PRIORITY_SLOTS) {
    const id = build.equipped[slot];
    if (id) pushItem(slot, build.items[id]);
  }
  for (const [slot, id] of Object.entries(build.equipped)) {
    if (id) pushItem(slot, build.items[id]);
  }
  for (const id of Object.values(build.tree.socketedJewels ?? {})) {
    const item = build.items[id];
    if (item?.rarity === 'UNIQUE') pushItem('Jewel', item);
  }

  if (uniques.length > 0) {
    // Prioritize equipped Uniques, then top off remaining slots (up to 4) with key Rare/Magic gear
    const combined = [...uniques, ...fallbacks].slice(0, 4);
    return { items: combined, areUniques: true };
  }
  return { items: fallbacks.slice(0, 4), areUniques: false };
}

function extractPassivePreview(
  build: Build,
  tree: PassiveTreeData,
  locale: Locale,
): {
  preview: BuildCardPassivePreview;
  keystones: string[];
  ascendancyNotables: string[];
  notables: string[];
} {
  const ws1Set = new Set(build.tree.weaponSet1NodeIds ?? []);
  const ws2Set = new Set(build.tree.weaponSet2NodeIds ?? []);
  const ws3Set = new Set(build.tree.weaponSet3NodeIds ?? []);
  const mainSet = new Set(build.tree.allocatedNodeIds);
  const allAllocated = new Set<number>([
    ...build.tree.allocatedNodeIds,
    ...(build.tree.weaponSet1NodeIds ?? []),
    ...(build.tree.weaponSet2NodeIds ?? []),
    ...(build.tree.weaponSet3NodeIds ?? []),
  ]);
  const socketedSet = new Set(
    Object.keys(build.tree.socketedJewels ?? {})
      .map(Number)
      .filter((id) => Number.isFinite(id)),
  );

  const keystones: string[] = [];
  const ascendancyNotables: string[] = [];
  const notables: string[] = [];
  const mainNodesForBounds: Array<{ x: number; y: number }> = [];
  const previewNodes: BuildCardPassivePreview['nodes'] = [];
  let ascendancyCount = 0;

  for (const id of allAllocated) {
    const node = tree.nodes[id];
    if (!node || !Number.isFinite(node.x) || !Number.isFinite(node.y)) continue;
    const isAsc = Boolean(node.ascendancyId);
    if (isAsc) {
      ascendancyCount++;
      if (node.kind === 'notable') {
        const label = localizeText(node.name, locale);
        if (label && !ascendancyNotables.includes(label)) {
          ascendancyNotables.push(label);
        }
      }
      // Keep PoE 1 ascendancy islands out of main-tree bounding box so main tree stays large & legible
      if (build.game === 'poe1') continue;
    }

    if (node.kind === 'keystone') {
      const label = localizeText(node.name, locale);
      if (label && !keystones.includes(label)) {
        keystones.push(label);
      }
    } else if (node.kind === 'notable' && !isAsc) {
      const label = localizeText(node.name, locale);
      if (label && !notables.includes(label)) {
        notables.push(label);
      }
    }

    const set: BuildCardPassivePreview['nodes'][number]['set'] =
      ws1Set.has(id) && !mainSet.has(id)
        ? 'ws1'
        : ws2Set.has(id) && !mainSet.has(id)
          ? 'ws2'
          : ws3Set.has(id) && !mainSet.has(id)
            ? 'ws3'
            : isAsc
              ? 'asc'
              : 'main';

    const kind: BuildCardPassivePreview['nodes'][number]['kind'] =
      node.kind === 'keystone'
        ? 'keystone'
        : node.kind === 'notable'
          ? 'notable'
          : node.kind === 'jewel'
            ? 'jewel'
            : node.kind === 'start'
              ? 'start'
              : 'small';

    mainNodesForBounds.push({ x: node.x, y: node.y });
    previewNodes.push({
      id,
      x: node.x,
      y: node.y,
      kind,
      set,
      socketed: socketedSet.has(id),
    });
  }

  // Fallback to full tree bounds if build has < 3 allocated nodes
  const allTreeNodes = Object.values(tree.nodes).filter(
    (n) =>
      Number.isFinite(n.x) &&
      Number.isFinite(n.y) &&
      (build.game === 'poe2' || !n.ascendancyId),
  );
  const boundSource = mainNodesForBounds.length >= 3 ? mainNodesForBounds : allTreeNodes;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const pt of boundSource) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }
  if (!Number.isFinite(minX) || !Number.isFinite(maxX)) {
    minX = -1000;
    maxX = 1000;
    minY = -1000;
    maxY = 1000;
  }
  const spanX = Math.max(maxX - minX, 800);
  const spanY = Math.max(maxY - minY, 800);
  const padX = spanX * 0.14;
  const padY = spanY * 0.14;
  const bounds = {
    minX: minX - padX,
    maxX: maxX + padX,
    minY: minY - padY,
    maxY: maxY + padY,
  };

  // Sample faint unallocated nodes inside viewport bounds for authentic starfield context
  const inBoundsBackdrop = allTreeNodes.filter(
    (n) =>
      !allAllocated.has(n.id) &&
      n.x >= bounds.minX &&
      n.x <= bounds.maxX &&
      n.y >= bounds.minY &&
      n.y <= bounds.maxY,
  );
  const stride = Math.max(1, Math.ceil(inBoundsBackdrop.length / 420));
  const backdropDots: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < inBoundsBackdrop.length; i += stride) {
    const n = inBoundsBackdrop[i]!;
    backdropDots.push({ x: n.x, y: n.y });
  }

  // Build allocated edges
  const nodeById = new Map(previewNodes.map((n) => [n.id, n]));
  const seenEdges = new Set<string>();
  const edges: BuildCardPassivePreview['edges'] = [];
  for (const pn of previewNodes) {
    const raw = tree.nodes[pn.id];
    if (!raw) continue;
    for (const adjId of raw.adjacent) {
      const target = nodeById.get(adjId);
      if (!target) continue;
      const a = Math.min(pn.id, adjId);
      const b = Math.max(pn.id, adjId);
      const key = `${a}-${b}`;
      if (seenEdges.has(key)) continue;
      seenEdges.add(key);
      const edgeKind =
        pn.set === 'ws1' || target.set === 'ws1'
          ? 'ws1'
          : pn.set === 'ws2' || target.set === 'ws2'
            ? 'ws2'
            : pn.set === 'ws3' || target.set === 'ws3'
              ? 'ws3'
              : pn.set === 'asc' || target.set === 'asc'
                ? 'asc'
                : 'main';
      edges.push({
        x1: pn.x,
        y1: pn.y,
        x2: target.x,
        y2: target.y,
        kind: edgeKind,
      });
    }
  }

  return {
    preview: {
      bounds,
      backdropDots,
      edges,
      nodes: previewNodes,
      allocatedCount: build.tree.allocatedNodeIds.length,
      ascendancyCount,
      jewelCount: Object.keys(build.tree.socketedJewels ?? {}).length,
    },
    keystones: keystones.slice(0, 5),
    ascendancyNotables: ascendancyNotables.slice(0, 5),
    notables: notables.slice(0, 5),
  };
}

export function buildCardViewModel(
  build: Build,
  calc: CalcOutput,
  locale: Locale,
  catalogs?: {
    gemIconCatalog?: GemIconCatalog | null;
    itemIconCatalog?: ItemIconCatalog | null;
  },
): BuildCardViewModel {
  const classes = getClassesForGame(build.game);
  const cls = classes.find((c) => c.id === build.classId);
  const asc = build.ascendancyId !== 'None' && cls?.ascendancies.find((a) => a.id === build.ascendancyId);
  const classLabel = cls ? localizeText(cls.name, locale) : uiText(locale, '未知职业', 'Unknown Class', '未知職業');
  const ascLabel = asc ? localizeText(asc.name, locale) : '';
  const versionDisplay = formatTreeVersionLabel(build.tree.treeVersion, build.game);
  const gameShortLabel =
    build.game === 'poe2' ? `PoE 2 (v${versionDisplay})` : `PoE 1 (v${versionDisplay})`;
  const gameTitle = uiText(locale, '流放之路', 'PATH OF EXILE', '流亡黯道');
  const gameFullLabel = `${gameTitle} ${build.game === 'poe2' ? 2 : 1} · v${versionDisplay}`;

  const o = calc.offence;
  const hasFullDps = Boolean(o.fullDps && o.fullDps > 0);
  const headlineKind: BuildCardViewModel['headlineKind'] = hasFullDps
    ? 'fullDps'
    : o.showAverage
      ? 'averageDamage'
      : 'totalDps';
  const headlineLabel =
    headlineKind === 'fullDps'
      ? uiText(locale, '全技能总 DPS', 'FULL DPS', '全技能總 DPS')
      : headlineKind === 'averageDamage'
        ? uiText(locale, '平均单次伤害', 'AVG DAMAGE', '平均單次傷害')
        : uiText(locale, '主技能总 DPS', 'TOTAL DPS', '主技能總 DPS');
  const headlineValue = hasFullDps ? o.fullDps! : o.totalDps;

  const damageOrder: DamageType[] = ['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos'];
  const rawTotals = damageOrder.map((type) => ({
    type,
    value: Math.max(0, o.damageByType?.[type]?.average ?? 0),
  }));
  const sumDamage = rawTotals.reduce((acc, row) => acc + row.value, 0);
  const damageSegments: BuildCardDamageSegment[] =
    sumDamage > 0
      ? rawTotals
          .filter((row) => row.value / sumDamage >= 0.01)
          .map((row) => ({
            type: row.type,
            label: uiText(
              locale,
              DAMAGE_META[row.type].zh,
              DAMAGE_META[row.type].en,
              DAMAGE_META[row.type].zhTw,
            ),
            value: row.value,
            share: row.value / sumDamage,
            color: DAMAGE_META[row.type].color,
          }))
      : [];

  const ailmentBadges: Array<{ label: string; value: number; color: string }> = [];
  if (o.igniteDps > 0) {
    ailmentBadges.push({
      label: uiText(locale, '点燃', 'Ignite', '點燃'),
      value: o.igniteDps,
      color: '#fb923c',
    });
  }
  if (o.bleedDps > 0) {
    ailmentBadges.push({
      label: uiText(locale, '流血', 'Bleed', '流血'),
      value: o.bleedDps,
      color: '#f87171',
    });
  }
  if (o.poisonDps > 0) {
    ailmentBadges.push({
      label: uiText(locale, '中毒', 'Poison', '中毒'),
      value: o.poisonDps,
      color: '#a3e635',
    });
  }
  if ((o.impaleDps ?? 0) > 0) {
    ailmentBadges.push({
      label: uiText(locale, '穿刺', 'Impale', '穿刺'),
      value: o.impaleDps!,
      color: '#fbbf24',
    });
  }

  const mainSkillGems = extractMainSkillGems(
    build,
    calc,
    locale,
    catalogs?.gemIconCatalog ?? null,
  );
  const mainSkillName = localizeText(o.mainSkillName, locale);
  const { items: highlightedItems, areUniques } = extractHighlightedItems(
    build,
    locale,
    catalogs?.itemIconCatalog ?? null,
  );
  const tree = getTreeForGame(build.game, build.tree.treeVersion);
  const { preview: passivePreview, keystones, ascendancyNotables, notables } = extractPassivePreview(
    build,
    tree,
    locale,
  );

  return {
    game: build.game,
    gameShortLabel,
    gameFullLabel,
    treeVersionRaw: build.tree.treeVersion || getLatestTreeVersion(build.game) || '',
    versionDisplay,
    buildName: build.name?.trim() || uiText(locale, '未命名构筑', 'Untitled Build', '未命名流派'),
    classLabel,
    ascendancyLabel: ascLabel,
    level: build.level,
    activeWeaponSet: build.activeWeaponSet,
    mainSkillName: isGemDisplayName(mainSkillName)
      ? mainSkillName
      : mainSkillGems[0]?.name ?? uiText(locale, '未知技能', 'Unknown Skill', '未知技能'),
    mainSkillLevel: o.mainSkillLevel,
    mainSkillQuality: o.mainSkillQuality,
    headlineKind,
    headlineLabel,
    headlineValue,
    damageSegments,
    ailmentBadges,
    mainSkillGems,
    highlightedItems,
    highlightedItemsAreUniques: areUniques,
    keystones,
    ascendancyNotables,
    notables,
    passivePreview,
  };
}

export function buildSummaryToMarkdown(
  build: Build,
  calc: CalcOutput,
  locale: Locale,
  shareUrl?: string,
): string {
  const vm = buildCardViewModel(build, calc, locale);
  const classLabel = escapeMarkdownInline(vm.classLabel);
  const ascLabel = escapeMarkdownInline(
    vm.ascendancyLabel || uiText(locale, '无升华', 'None', '無昇華'),
  );
  const safeBuildName = escapeMarkdownInline(vm.buildName);
  const safeMainSkill = escapeMarkdownInline(vm.mainSkillName);
  const o = calc.offence;
  const d = calc.defence;

  const lines: string[] = [
    `### ${safeBuildName} — ${vm.gameShortLabel}`,
    `**${classLabel} (${ascLabel}) Lv.${build.level}** · ${safeMainSkill}`,
    '',
    `| ${uiText(locale, '进攻指标', 'Offence', '進攻指標')} | ${uiText(locale, '数值', 'Value', '數值')} | ${uiText(locale, '防御指标', 'Defence', '防禦指標')} | ${uiText(locale, '数值', 'Value', '數值')} |`,
    '| --- | ---: | --- | ---: |',
    `| ${uiText(locale, '总 DPS', 'Total DPS', '總 DPS')} | **${fmtInt(o.totalDps)}** | ${uiText(locale, '生命 / 护盾', 'Life / ES', '生命 / 護盾')} | ${fmtInt(d.life)} / ${fmtInt(d.energyShield)} |`,
    ...(o.fullDps
      ? [
          `| ${uiText(locale, '全技能总 DPS', 'Full DPS', '全技能總 DPS')} | **${fmtInt(o.fullDps)}** | ${uiText(locale, '有效血池', 'Effective HP', '有效血池')} | **${fmtInt(d.effectiveHitPool)}** |`,
        ]
      : [
          `| ${uiText(locale, '击中 DPS', 'Hit DPS', '擊中 DPS')} | ${fmtInt(o.hitDps)} | ${uiText(locale, '有效血池', 'Effective HP', '有效血池')} | **${fmtInt(d.effectiveHitPool)}** |`,
        ]),
    `| ${uiText(locale, '攻速/施速', 'Speed', '攻速/施速')} | ${o.speed.toFixed(2)} /s | ${uiText(locale, '护甲 / 闪避', 'Armour / Evasion', '護甲 / 閃避')} | ${fmtInt(d.armour)} / ${fmtInt(d.evasion)} |`,
    `| ${uiText(locale, '暴击率 / 暴击伤害加成', 'Crit / Multi', '暴擊率 / 暴擊加成')} | ${o.critChance.toFixed(1)}% / ${o.critMultiplier}% | ${uiText(locale, '元素 / 混沌抗', 'Ele / Chaos Res', '元素 / 混沌抗')} | ${d.fireResist}/${d.coldResist}/${d.lightningResist}/${d.chaosResist}% |`,
    `| ${uiText(locale, '命中率', 'Hit Chance', '命中率')} | ${o.hitChance}% | ${uiText(locale, '力 / 敏 / 智', 'Str / Dex / Int', '力 / 敏 / 智')} | ${d.str} / ${d.dex} / ${d.int} |`,
  ];

  if (vm.mainSkillGems.length > 1) {
    const chain = vm.mainSkillGems.map((g) => escapeMarkdownInline(g.name)).join(' + ');
    lines.push('', `**${uiText(locale, '主技能连法', 'Main Links', '主技能連法')}**: ${chain}`);
  }
  if (vm.keystones.length > 0) {
    lines.push(
      `**${uiText(locale, '基石天赋', 'Keystones', '關鍵天賦')}**: ${vm.keystones.map(escapeMarkdownInline).join(' · ')}`,
    );
  }

  if (shareUrl) {
    const safeShareUrl = shareUrl.replace(/[\r\n<>]/g, '').trim();
    if (/^https?:\/\//i.test(safeShareUrl)) {
      lines.push(
        '',
        `> ${uiText(locale, 'WebPoB 分享链接', 'WebPoB Share Link', 'WebPoB 分享連結')}: <${safeShareUrl}>`,
      );
    }
  }
  return lines.join('\n');
}

function loadImageWithTimeout(rawUrl: string, timeoutMs = 2400): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined' || !rawUrl) return Promise.resolve(null);
  const isDataAsset = rawUrl.startsWith('/data/');
  const relFile = isDataAsset ? rawUrl.slice('/data/'.length) : '';
  const manifest = isDataAsset ? getDataManifest() : null;
  const fallbackUrl = isDataAsset ? resolveSameOriginDataUrl('/data', relFile, manifest) : rawUrl;
  const primaryUrl = isDataAsset ? resolveVersionedDataUrl('/data', relFile, manifest) : rawUrl;

  return new Promise((resolve) => {
    let settled = false;
    let triedFallback = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';

    const finish = (result: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);

    img.onload = () => finish(img.naturalWidth > 0 ? img : null);
    img.onerror = () => {
      if (!triedFallback && fallbackUrl !== primaryUrl) {
        triedFallback = true;
        img.src = fallbackUrl;
        return;
      }
      finish(null);
    };
    img.src = primaryUrl;
  });
}

async function loadCardAssets(
  build: Build,
  vm: BuildCardViewModel,
  artManifest: AscendancyArtManifest | null,
): Promise<LoadedCardAssets> {
  const gemUrls = [...new Set(vm.mainSkillGems.map((g) => g.iconUrl).filter((u): u is string => Boolean(u)))];
  const sheetUrls = [
    ...new Set(vm.highlightedItems.map((i) => i.icon?.sheetUrl).filter((u): u is string => Boolean(u))),
  ];

  let heroBgPromise: Promise<HTMLImageElement | null> = Promise.resolve(null);
  let portraitPromise: Promise<HTMLImageElement | null> = Promise.resolve(null);
  let heroBgCrop: Poe1SpriteRect | undefined;
  let portraitCrop: Poe1SpriteRect | undefined;

  if (artManifest) {
    if (build.game === 'poe2') {
      const portraitFile = resolvePoe2PortraitFile(artManifest, build.ascendancyId, build.classId);
      const ascBg = resolvePoe2AscBgMeta(artManifest, build.ascendancyId);
      const bgFile = ascBg?.file ?? portraitFile;
      if (bgFile) heroBgPromise = loadImageWithTimeout(`/data/${bgFile}`);
      if (portraitFile) {
        portraitPromise =
          portraitFile === bgFile ? heroBgPromise : loadImageWithTimeout(`/data/${portraitFile}`);
      }
    } else {
      const sprite = resolvePoe1SpriteRect(artManifest, build.ascendancyId);
      if (sprite && artManifest.poe1.sheet) {
        heroBgCrop = sprite;
        portraitCrop = sprite;
        heroBgPromise = loadImageWithTimeout(`/data/${artManifest.poe1.sheet}`);
        portraitPromise = heroBgPromise;
      }
    }
  }

  const [heroBgImage, portraitImage, gemEntries, sheetEntries] =
    await Promise.all([
      heroBgPromise,
      portraitPromise,
      Promise.all(
        gemUrls.map(async (url) => [url, await loadImageWithTimeout(url, 1800)] as const),
      ),
      Promise.all(
        sheetUrls.map(async (url) => [url, await loadImageWithTimeout(url, 2200)] as const),
      ),
    ]);

  const gemImages = new Map<string, HTMLImageElement>();
  for (const [url, img] of gemEntries) {
    if (img) gemImages.set(url, img);
  }
  const itemSheetImages = new Map<string, HTMLImageElement>();
  for (const [url, img] of sheetEntries) {
    if (img) itemSheetImages.set(url, img);
  }

  return {
    heroBgImage,
    heroBgCrop,
    portraitImage,
    portraitCrop,
    gemImages,
    itemSheetImages,
  };
}

// ---------------------------------------------------------------------------
// Canvas 2D Drawing Primitives
// ---------------------------------------------------------------------------

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (!text || maxWidth <= 0) return '';
  if (ctx.measureText(text).width <= maxWidth) return text;
  const ellipsis = '…';
  const ellW = ctx.measureText(ellipsis).width;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(text.slice(0, mid)).width + ellW <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo > 0 ? text.slice(0, lo).trimEnd() + ellipsis : ellipsis;
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  crop?: Poe1SpriteRect,
  focalY = 0.28,
): void {
  const sx = crop?.x ?? 0;
  const sy = crop?.y ?? 0;
  const sw = crop?.w ?? img.naturalWidth;
  const sh = crop?.h ?? img.naturalHeight;
  if (sw <= 0 || sh <= 0) return;

  const srcAspect = sw / sh;
  const dstAspect = dw / dh;
  let rx = sx;
  let ry = sy;
  let rw = sw;
  let rh = sh;
  if (srcAspect > dstAspect) {
    rw = sh * dstAspect;
    rx = sx + (sw - rw) * 0.5;
  } else {
    rh = sw / dstAspect;
    ry = sy + (sh - rh) * focalY;
  }
  ctx.drawImage(img, rx, ry, rw, rh, dx, dy, dw, dh);
}

function drawPanel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  title: string,
  accentColor = '#d9a441',
  rightNote?: string,
): void {
  // Translucent dark obsidian surface
  roundRectPath(ctx, x, y, w, h, 12);
  const grad = ctx.createLinearGradient(x, y, x, y + h);
  grad.addColorStop(0, 'rgba(18, 24, 40, 0.90)');
  grad.addColorStop(1, 'rgba(11, 15, 26, 0.94)');
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Subtle top bevel shine
  ctx.save();
  roundRectPath(ctx, x + 1, y + 1, w - 2, 24, 11);
  const sheen = ctx.createLinearGradient(x, y, x, y + 24);
  sheen.addColorStop(0, 'rgba(255, 255, 255, 0.045)');
  sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = sheen;
  ctx.fill();
  ctx.restore();

  // Accent bar + section header
  roundRectPath(ctx, x + 14, y + 14, 3, 13, 1.5);
  ctx.fillStyle = accentColor;
  ctx.fill();

  ctx.fillStyle = '#f3d28c';
  ctx.font = `700 12px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.fillText(title, x + 24, y + 25);

  if (rightNote) {
    ctx.fillStyle = '#94a3b8';
    ctx.font = `600 11px ${FONT_MONO}`;
    ctx.textAlign = 'right';
    ctx.fillText(rightNote, x + w - 14, y + 25);
    ctx.textAlign = 'left';
  }

  // Hairline header separator
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
  ctx.beginPath();
  ctx.moveTo(x + 14, y + 36);
  ctx.lineTo(x + w - 14, y + 36);
  ctx.stroke();
}

function drawPillBadge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  options: {
    bg: string;
    border: string;
    color: string;
    font?: string;
    padX?: number;
    height?: number;
  },
): number {
  const padX = options.padX ?? 9;
  const height = options.height ?? 22;
  ctx.font = options.font ?? `700 11px ${FONT_MONO}`;
  const tw = ctx.measureText(text).width;
  const w = tw + padX * 2;
  roundRectPath(ctx, x, y, w, height, height / 2);
  ctx.fillStyle = options.bg;
  ctx.fill();
  ctx.strokeStyle = options.border;
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = options.color;
  ctx.textAlign = 'left';
  ctx.fillText(text, x + padX, y + height * 0.68);
  return w;
}

function drawOuterGildedFrame(ctx: CanvasRenderingContext2D, w: number, h: number, game: GameId): void {
  // Deep obsidian atmospheric base
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#0d1322');
  bg.addColorStop(0.52, '#090d17');
  bg.addColorStop(1, '#06080f');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Warm gold glow top-left + subtle arcane/crimson glow bottom-right
  const glow1 = ctx.createRadialGradient(w * 0.16, h * 0.08, 10, w * 0.16, h * 0.08, w * 0.45);
  glow1.addColorStop(0, game === 'poe2' ? 'rgba(56, 189, 248, 0.11)' : 'rgba(245, 158, 11, 0.12)');
  glow1.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow1;
  ctx.fillRect(0, 0, w, h);

  const glow2 = ctx.createRadialGradient(w * 0.85, h * 0.88, 10, w * 0.85, h * 0.88, w * 0.42);
  glow2.addColorStop(0, 'rgba(217, 164, 65, 0.09)');
  glow2.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow2;
  ctx.fillRect(0, 0, w, h);

  // Outer gilded double border
  roundRectPath(ctx, 12, 12, w - 24, h - 24, 16);
  ctx.strokeStyle = 'rgba(217, 164, 65, 0.42)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  roundRectPath(ctx, 18, 18, w - 36, h - 36, 12);
  ctx.strokeStyle = 'rgba(217, 164, 65, 0.14)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Ornate PoE corner filigree brackets
  const corners: Array<[number, number, number, number]> = [
    [12, 12, 1, 1],
    [w - 12, 12, -1, 1],
    [12, h - 12, 1, -1],
    [w - 12, h - 12, -1, -1],
  ];
  ctx.strokeStyle = '#f3cc7a';
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  for (const [cx, cy, sx, sy] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx + sx * 4, cy + sy * 22);
    ctx.lineTo(cx + sx * 4, cy + sy * 6);
    ctx.quadraticCurveTo(cx + sx * 4, cy + sy * 4, cx + sx * 6, cy + sy * 4);
    ctx.lineTo(cx + sx * 22, cy + sy * 4);
    ctx.stroke();
  }
}

function drawPortraitMedallion(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  assets: LoadedCardAssets,
  fallbackLetter: string,
): void {
  // Subtle outer halo
  const halo = ctx.createRadialGradient(cx, cy, radius * 0.7, cx, cy, radius * 1.45);
  halo.addColorStop(0, 'rgba(245, 191, 90, 0.28)');
  halo.addColorStop(1, 'rgba(245, 191, 90, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 1.45, 0, Math.PI * 2);
  ctx.fill();

  // Clipped circular portrait
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.clip();

  const innerBg = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
  innerBg.addColorStop(0, '#1e293b');
  innerBg.addColorStop(1, '#090d16');
  ctx.fillStyle = innerBg;
  ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);

  if (assets.portraitImage) {
    drawCoverImage(
      ctx,
      assets.portraitImage,
      cx - radius,
      cy - radius,
      radius * 2,
      radius * 2,
      assets.portraitCrop,
      0.22,
    );
  } else {
    ctx.fillStyle = '#f3cc7a';
    ctx.font = `700 ${Math.round(radius * 0.85)}px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.fillText(fallbackLetter, cx, cy + radius * 0.3);
    ctx.textAlign = 'left';
  }
  ctx.restore();

  // Gilded double ring
  ctx.strokeStyle = '#f3cc7a';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 243, 199, 0.45)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(cx, cy, radius + 3.5, 0, Math.PI * 2);
  ctx.stroke();
}

function drawMiniPassiveTree(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  preview: BuildCardPassivePreview,
  locale: Locale,
  game: GameId,
): void {
  const pad = 12;
  const innerX = x + pad;
  const innerY = y + 42;
  const innerW = w - pad * 2;
  const innerH = h - 72;

  // Inner dark cosmos inset
  roundRectPath(ctx, innerX, innerY, innerW, innerH, 8);
  const bg = ctx.createRadialGradient(
    innerX + innerW * 0.5,
    innerY + innerH * 0.5,
    12,
    innerX + innerW * 0.5,
    innerY + innerH * 0.5,
    Math.max(innerW, innerH) * 0.68,
  );
  bg.addColorStop(0, '#10182b');
  bg.addColorStop(1, '#060912');
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
  ctx.lineWidth = 1;
  ctx.stroke();

  const { minX, maxX, minY, maxY } = preview.bounds;
  const bw = Math.max(maxX - minX, 1);
  const bh = Math.max(maxY - minY, 1);
  const drawPad = 14;
  const scale = Math.min((innerW - drawPad * 2) / bw, (innerH - drawPad * 2) / bh);
  const offsetX = innerX + (innerW - bw * scale) / 2 - minX * scale;
  const offsetY = innerY + (innerH - bh * scale) / 2 - minY * scale;

  const px = (nx: number) => offsetX + nx * scale;
  const py = (ny: number) => offsetY + ny * scale;

  ctx.save();
  roundRectPath(ctx, innerX + 1, innerY + 1, innerW - 2, innerH - 2, 7);
  ctx.clip();

  // Unallocated constellation starfield
  ctx.fillStyle = 'rgba(148, 163, 184, 0.19)';
  for (const dot of preview.backdropDots) {
    ctx.beginPath();
    ctx.arc(px(dot.x), py(dot.y), 1.05, 0, Math.PI * 2);
    ctx.fill();
  }

  // Allocated edges
  ctx.lineCap = 'round';
  for (const edge of preview.edges) {
    ctx.strokeStyle = CARD_TREE_COLORS[edge.kind].cardEdge;
    ctx.lineWidth = edge.kind === 'main' ? 1.5 : 1.35;
    ctx.beginPath();
    ctx.moveTo(px(edge.x1), py(edge.y1));
    ctx.lineTo(px(edge.x2), py(edge.y2));
    ctx.stroke();
  }

  // Allocated nodes
  for (const node of preview.nodes) {
    const cx = px(node.x);
    const cy = py(node.y);
    if (node.kind === 'keystone') {
      const r = 4.6;
      ctx.fillStyle = 'rgba(251, 191, 36, 0.28)';
      ctx.beginPath();
      ctx.arc(cx, cy, r * 1.9, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.moveTo(cx, cy - r);
      ctx.lineTo(cx + r, cy);
      ctx.lineTo(cx, cy + r);
      ctx.lineTo(cx - r, cy);
      ctx.closePath();
      ctx.fill();
    } else if (node.kind === 'jewel') {
      const r = node.socketed ? 4.2 : 3.2;
      ctx.fillStyle = node.socketed ? '#34d399' : '#64748b';
      ctx.beginPath();
      ctx.moveTo(cx, cy - r);
      ctx.lineTo(cx + r, cy);
      ctx.lineTo(cx, cy + r);
      ctx.lineTo(cx - r, cy);
      ctx.closePath();
      ctx.fill();
      if (node.socketed) {
        ctx.strokeStyle = '#a7f3d0';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    } else if (node.kind === 'notable' || node.kind === 'start') {
      const r = node.kind === 'start' ? 3.8 : 3.0;
      ctx.fillStyle = CARD_TREE_COLORS[node.set].cardNode;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = CARD_TREE_COLORS[node.set].cardSmallNode;
      ctx.beginPath();
      ctx.arc(cx, cy, 1.85, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  // Compact footer stats
  const footerY = y + h - 11;
  ctx.font = `600 11px ${FONT_SANS}`;
  ctx.fillStyle = '#94a3b8';
  const parts = [
    uiText(
      locale,
      `天赋 ${preview.allocatedCount} 点`,
      `${preview.allocatedCount} Passives`,
      `天賦 ${preview.allocatedCount} 點`,
    ),
    ...(preview.ascendancyCount > 0
      ? [
          uiText(
            locale,
            `升华 ${preview.ascendancyCount}`,
            `Asc ${preview.ascendancyCount}`,
            `昇華 ${preview.ascendancyCount}`,
          ),
        ]
      : []),
    ...(preview.jewelCount > 0
      ? [
          uiText(
            locale,
            `珠宝 ${preview.jewelCount}`,
            `${preview.jewelCount} Jewels`,
            `珠寶 ${preview.jewelCount}`,
          ),
        ]
      : []),
    ...(game === 'poe2' && preview.edges.some((e) => e.kind === 'ws1' || e.kind === 'ws2' || e.kind === 'ws3')
      ? [uiText(locale, '含武器组', 'Weapon Sets', '含武器組')]
      : []),
  ];
  ctx.fillText(truncateText(ctx, parts.join('  ·  '), w - 28), x + 14, footerY);
}

function drawDamageBreakdownBar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  segments: BuildCardDamageSegment[],
  locale: Locale,
): void {
  ctx.fillStyle = '#94a3b8';
  ctx.font = `600 11px ${FONT_SANS}`;
  ctx.fillText(uiText(locale, '伤害构成', 'Damage Mix', '傷害構成'), x, y);

  const barY = y + 8;
  const barH = 9;
  roundRectPath(ctx, x, barY, w, barH, 4.5);
  ctx.fillStyle = 'rgba(30, 41, 59, 0.9)';
  ctx.fill();

  if (segments.length > 0) {
    ctx.save();
    roundRectPath(ctx, x, barY, w, barH, 4.5);
    ctx.clip();
    let cx = x;
    const totalShare = segments.reduce((acc, s) => acc + s.share, 0) || 1;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i]!;
      const sw = i === segments.length - 1 ? x + w - cx : (seg.share / totalShare) * w;
      ctx.fillStyle = seg.color;
      ctx.fillRect(cx, barY, Math.max(sw, 1), barH);
      cx += sw;
    }
    ctx.restore();

    // Legend row
    let lx = x;
    const ly = barY + 23;
    ctx.font = `600 11px ${FONT_SANS}`;
    for (const seg of segments.slice(0, 4)) {
      const pct = `${Math.round(seg.share * 100)}%`;
      const text = `${seg.label} ${pct}`;
      const tw = ctx.measureText(text).width + 18;
      if (lx + tw > x + w + 4) break;
      ctx.fillStyle = seg.color;
      ctx.beginPath();
      ctx.arc(lx + 4, ly - 3.5, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText(text, lx + 12, ly);
      lx += tw + 4;
    }
  } else {
    ctx.fillStyle = '#64748b';
    ctx.font = `500 11px ${FONT_SANS}`;
    ctx.fillText(uiText(locale, '暂无直伤数据', 'No hit breakdown', '暫無直傷數據'), x, barY + 23);
  }
}

function drawMetricTile(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  value: string,
  valueColor = '#f8fafc',
  subValue?: string,
): void {
  roundRectPath(ctx, x, y, w, h, 8);
  ctx.fillStyle = 'rgba(10, 14, 24, 0.78)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
  ctx.lineWidth = 1;
  ctx.stroke();

  const compact = !subValue;
  ctx.fillStyle = '#94a3b8';
  ctx.font = `600 10.5px ${FONT_SANS}`;
  ctx.fillText(truncateText(ctx, label, w - 16), x + 10, y + (compact ? 18 : 16));

  ctx.fillStyle = valueColor;
  ctx.font = `700 ${compact ? 16 : 15}px ${FONT_MONO}`;
  ctx.fillText(truncateText(ctx, value, w - 16), x + 10, y + (compact ? 40 : 35));

  if (subValue) {
    ctx.fillStyle = '#7c8ba1';
    ctx.font = `600 10px ${FONT_MONO}`;
    ctx.fillText(truncateText(ctx, subValue, w - 16), x + 10, y + h - 7);
  }
}

function drawResistBadges(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  calc: CalcOutput,
  locale: Locale,
): void {
  const d = calc.defence;
  const items = [
    {
      label: uiText(locale, '火抗', 'Fire', '火抗'),
      val: d.fireResist,
      max: d.fireMaxResist,
      accent: '#fb923c',
      capped: d.fireResist >= d.fireMaxResist,
    },
    {
      label: uiText(locale, '冰抗', 'Cold', '冰抗'),
      val: d.coldResist,
      max: d.coldMaxResist,
      accent: '#38bdf8',
      capped: d.coldResist >= d.coldMaxResist,
    },
    {
      label: uiText(locale, '电抗', 'Ltng.', '電抗'),
      val: d.lightningResist,
      max: d.lightningMaxResist,
      accent: '#facc15',
      capped: d.lightningResist >= d.lightningMaxResist,
    },
    {
      label: uiText(locale, '混抗', 'Chaos', '混抗'),
      val: d.chaosResist,
      max: d.chaosMaxResist,
      accent: '#c084fc',
      capped: d.chaosResist >= Math.min(d.chaosMaxResist, 50),
    },
  ];
  const gap = 8;
  const bw = (w - gap * 3) / 4;
  for (let i = 0; i < items.length; i++) {
    const it = items[i]!;
    const bx = x + i * (bw + gap);
    roundRectPath(ctx, bx, y, bw, h, 8);
    ctx.fillStyle = it.capped ? 'rgba(15, 23, 42, 0.92)' : 'rgba(69, 10, 20, 0.44)';
    ctx.fill();
    ctx.strokeStyle = it.capped ? `${it.accent}66` : 'rgba(244, 63, 94, 0.55)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Small colored dot + label
    ctx.fillStyle = it.accent;
    ctx.beginPath();
    ctx.arc(bx + 10, y + 14, 3, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#cbd5e1';
    ctx.font = `600 10.5px ${FONT_SANS}`;
    ctx.fillText(it.label, bx + 17, y + 18);

    // Value + Cap
    ctx.fillStyle = it.capped ? '#f8fafc' : '#fda4af';
    ctx.font = `700 14px ${FONT_MONO}`;
    ctx.fillText(`${it.val}%`, bx + 9, y + h - 18);

    ctx.fillStyle = '#64748b';
    ctx.font = `600 10px ${FONT_MONO}`;
    ctx.textAlign = 'right';
    ctx.fillText(`/${it.max}`, bx + bw - 8, y + h - 18);
    ctx.textAlign = 'left';

    // Mini cap progress bar at bottom of badge
    const barX = bx + 9;
    const barY = y + h - 11;
    const barW = bw - 18;
    const barH = 4;
    roundRectPath(ctx, barX, barY, barW, barH, 2);
    ctx.fillStyle = 'rgba(30, 41, 59, 0.95)';
    ctx.fill();

    const ratio = it.max > 0 ? Math.max(0, Math.min(1, it.val / it.max)) : 0;
    if (ratio > 0) {
      roundRectPath(ctx, barX, barY, Math.max(4, barW * ratio), barH, 2);
      ctx.fillStyle = it.capped ? it.accent : '#fb7185';
      ctx.fill();
    }
  }
}

function drawGemChip(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  gem: BuildCardSkillGem,
  assets: LoadedCardAssets,
  highlighted: boolean,
): void {
  roundRectPath(ctx, x, y, w, h, 8);
  ctx.fillStyle = highlighted ? 'rgba(245, 158, 11, 0.14)' : 'rgba(13, 18, 32, 0.88)';
  ctx.fill();
  ctx.strokeStyle = highlighted ? 'rgba(245, 158, 11, 0.55)' : 'rgba(148, 163, 184, 0.16)';
  ctx.lineWidth = highlighted ? 1.2 : 1;
  ctx.stroke();

  const iconSize = highlighted ? 24 : 20;
  const ix = x + 8;
  const iy = y + (h - iconSize) / 2;
  const img = gem.iconUrl ? assets.gemImages.get(gem.iconUrl) : undefined;
  if (img) {
    ctx.drawImage(img, ix, iy, iconSize, iconSize);
  } else {
    const attrColor = GEM_COLOR_HEX[gem.color];
    ctx.fillStyle = `${attrColor}33`;
    ctx.beginPath();
    ctx.arc(ix + iconSize / 2, iy + iconSize / 2, iconSize * 0.46, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = attrColor;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.fillStyle = attrColor;
    ctx.beginPath();
    ctx.arc(ix + iconSize / 2, iy + iconSize / 2, iconSize * 0.2, 0, Math.PI * 2);
    ctx.fill();
  }

  const textX = ix + iconSize + 7;
  const rightMeta = `Lv.${gem.level}${gem.quality > 0 ? `/${gem.quality}%` : ''}`;
  ctx.font = `600 10px ${FONT_MONO}`;
  const metaW = highlighted ? ctx.measureText(rightMeta).width + 10 : 0;

  ctx.fillStyle = highlighted ? '#fef3c7' : '#e2e8f0';
  ctx.font = `${highlighted ? '700 12.5px' : '600 11.5px'} ${FONT_SANS}`;
  ctx.fillText(
    truncateText(ctx, gem.name, w - (textX - x) - metaW - 8),
    textX,
    y + h * 0.62,
  );

  if (highlighted) {
    ctx.fillStyle = '#fbbf24';
    ctx.font = `700 10.5px ${FONT_MONO}`;
    ctx.textAlign = 'right';
    ctx.fillText(rightMeta, x + w - 9, y + h * 0.62);
    ctx.textAlign = 'left';
  }
}

function drawItemChip(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  item: BuildCardHighlightItem,
  assets: LoadedCardAssets,
): void {
  const isUnique = item.rarity === 'UNIQUE';
  roundRectPath(ctx, x, y, w, h, 8);
  ctx.fillStyle = isUnique ? 'rgba(175, 96, 37, 0.14)' : 'rgba(15, 22, 38, 0.85)';
  ctx.fill();
  ctx.strokeStyle = isUnique ? 'rgba(234, 148, 69, 0.45)' : 'rgba(148, 163, 184, 0.16)';
  ctx.lineWidth = 1;
  ctx.stroke();

  const iconBox = 24;
  const ix = x + 7;
  const iy = y + (h - iconBox) / 2;
  const sheetImg = item.icon ? assets.itemSheetImages.get(item.icon.sheetUrl) : undefined;
  if (sheetImg && item.icon && item.icon.width > 0 && item.icon.height > 0) {
    const scale = Math.min(iconBox / item.icon.width, iconBox / item.icon.height);
    const dw = item.icon.width * scale;
    const dh = item.icon.height * scale;
    ctx.drawImage(
      sheetImg,
      item.icon.x,
      item.icon.y,
      item.icon.width,
      item.icon.height,
      ix + (iconBox - dw) / 2,
      iy + (iconBox - dh) / 2,
      dw,
      dh,
    );
  } else {
    ctx.fillStyle = isUnique ? '#ea9445' : '#94a3b8';
    const cx = ix + iconBox / 2;
    const cy = iy + iconBox / 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 6);
    ctx.lineTo(cx + 6, cy);
    ctx.lineTo(cx, cy + 6);
    ctx.lineTo(cx - 6, cy);
    ctx.closePath();
    ctx.fill();
  }

  const tx = ix + iconBox + 7;
  ctx.fillStyle = isUnique ? '#f6b26b' : '#e2e8f0';
  ctx.font = `700 11.5px ${FONT_SANS}`;
  ctx.fillText(truncateText(ctx, item.name, w - (tx - x) - 8), tx, y + h * 0.62);
}

function drawKeystoneTag(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  label: string,
  maxWidth: number,
  isAscendancy: boolean,
): number {
  ctx.font = `600 11px ${FONT_SANS}`;
  const clean = truncateText(ctx, label, Math.max(40, maxWidth - 28));
  const w = ctx.measureText(clean).width + 26;
  const h = 24;
  roundRectPath(ctx, x, y, w, h, 6);
  ctx.fillStyle = isAscendancy ? 'rgba(244, 114, 182, 0.12)' : 'rgba(250, 204, 21, 0.11)';
  ctx.fill();
  ctx.strokeStyle = isAscendancy ? 'rgba(244, 114, 182, 0.38)' : 'rgba(250, 204, 21, 0.35)';
  ctx.lineWidth = 1;
  ctx.stroke();

  const dx = x + 10;
  const dy = y + h / 2;
  ctx.fillStyle = isAscendancy ? '#f472b6' : '#fde047';
  ctx.beginPath();
  ctx.moveTo(dx, dy - 4);
  ctx.lineTo(dx + 4, dy);
  ctx.lineTo(dx, dy + 4);
  ctx.lineTo(dx - 4, dy);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = isAscendancy ? '#fbcfe8' : '#fef08a';
  ctx.fillText(clean, x + 19, y + 16);
  return w;
}

// ---------------------------------------------------------------------------
// Layout Renderers: Landscape (1200x675) & Portrait (750x1200)
// ---------------------------------------------------------------------------

function renderLandscapeCard(
  ctx: CanvasRenderingContext2D,
  build: Build,
  calc: CalcOutput,
  locale: Locale,
  vm: BuildCardViewModel,
  assets: LoadedCardAssets,
): void {
  const W = 1200;
  const H = 675;
  drawOuterGildedFrame(ctx, W, H, build.game);

  // ---- Hero Banner (y: 26..178) ----
  const bannerX = 28;
  const bannerY = 26;
  const bannerW = W - 56;
  const bannerH = 150;

  ctx.save();
  roundRectPath(ctx, bannerX, bannerY, bannerW, bannerH, 12);
  ctx.clip();

  const bannerBase = ctx.createLinearGradient(bannerX, bannerY, bannerX + bannerW, bannerY);
  bannerBase.addColorStop(0, '#101627');
  bannerBase.addColorStop(0.55, '#131b30');
  bannerBase.addColorStop(1, '#0c111e');
  ctx.fillStyle = bannerBase;
  ctx.fillRect(bannerX, bannerY, bannerW, bannerH);

  // Atmospheric Ascendancy Backdrop on right half
  if (assets.heroBgImage) {
    ctx.save();
    ctx.globalAlpha = 0.52;
    drawCoverImage(
      ctx,
      assets.heroBgImage,
      bannerX + bannerW * 0.34,
      bannerY,
      bannerW * 0.66,
      bannerH,
      assets.heroBgCrop,
      0.24,
    );
    ctx.restore();

    const fadeLeft = ctx.createLinearGradient(
      bannerX + bannerW * 0.32,
      0,
      bannerX + bannerW * 0.72,
      0,
    );
    fadeLeft.addColorStop(0, '#12192c');
    fadeLeft.addColorStop(0.55, 'rgba(18, 25, 44, 0.48)');
    fadeLeft.addColorStop(1, 'rgba(12, 17, 30, 0.38)');
    ctx.fillStyle = fadeLeft;
    ctx.fillRect(bannerX + bannerW * 0.32, bannerY, bannerW * 0.68, bannerH);
  }
  ctx.restore();

  roundRectPath(ctx, bannerX, bannerY, bannerW, bannerH, 12);
  ctx.strokeStyle = 'rgba(217, 164, 65, 0.30)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Left circular ascendancy medallion
  drawPortraitMedallion(
    ctx,
    bannerX + 66,
    bannerY + bannerH / 2,
    44,
    assets,
    vm.classLabel.slice(0, 1).toUpperCase(),
  );

  // Header metadata pills & title
  const textX = bannerX + 128;
  const kpiBoxW = 360;
  const kpiBoxX = bannerX + bannerW - kpiBoxW - 18;
  const titleMaxW = kpiBoxX - textX - 20;

  let pillX = textX;
  pillX +=
    drawPillBadge(ctx, pillX, bannerY + 20, vm.gameFullLabel, {
      bg: build.game === 'poe2' ? 'rgba(14, 165, 233, 0.18)' : 'rgba(245, 158, 11, 0.18)',
      border: build.game === 'poe2' ? 'rgba(56, 189, 248, 0.45)' : 'rgba(251, 191, 36, 0.48)',
      color: build.game === 'poe2' ? '#7dd3fc' : '#fcd34d',
    }) + 8;

  pillX +=
    drawPillBadge(ctx, pillX, bannerY + 20, `Lv.${vm.level}`, {
      bg: 'rgba(30, 41, 59, 0.85)',
      border: 'rgba(148, 163, 184, 0.3)',
      color: '#e2e8f0',
    }) + 8;

  if (build.game === 'poe2') {
    const wsLabel =
      vm.activeWeaponSet === 3
        ? uiText(locale, '武器组 III', 'Set III', '武器組 III')
        : vm.activeWeaponSet === 2
          ? uiText(locale, '武器组 II', 'Set II', '武器組 II')
          : uiText(locale, '武器组 I', 'Set I', '武器組 I');
    const colors = getPoe2WeaponSetTokens(vm.activeWeaponSet);
    drawPillBadge(ctx, pillX, bannerY + 20, wsLabel, {
      bg: colors.cardBannerBg,
      border: colors.cardBannerBorder,
      color: colors.cardBannerText,
    });
  }

  ctx.fillStyle = '#fef3c7';
  ctx.font = `700 28px ${FONT_SANS}`;
  ctx.fillText(truncateText(ctx, vm.buildName, titleMaxW), textX, bannerY + 84);

  const classSubtitle = [
    vm.classLabel,
    ...(vm.ascendancyLabel ? [vm.ascendancyLabel] : []),
    `${vm.mainSkillName}${vm.mainSkillLevel ? ` (Lv.${vm.mainSkillLevel}${vm.mainSkillQuality ? `/${vm.mainSkillQuality}%` : ''})` : ''}`,
  ].join('  ·  ');
  ctx.fillStyle = '#cbd5e1';
  ctx.font = `500 14px ${FONT_SANS}`;
  ctx.fillText(truncateText(ctx, classSubtitle, titleMaxW), textX, bannerY + 114);

  // Right Hero KPI Box (DPS + EHP)
  roundRectPath(ctx, kpiBoxX, bannerY + 18, kpiBoxW, bannerH - 36, 10);
  ctx.fillStyle = 'rgba(7, 10, 19, 0.82)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(217, 164, 65, 0.38)';
  ctx.lineWidth = 1;
  ctx.stroke();

  const o = calc.offence;
  const d = calc.defence;

  // Left half of KPI box: DPS
  const kpiMidX = kpiBoxX + 216;
  ctx.fillStyle = vm.headlineKind === 'fullDps' ? '#34d399' : '#fbbf24';
  ctx.font = `700 11px ${FONT_SANS}`;
  ctx.fillText(vm.headlineLabel, kpiBoxX + 16, bannerY + 40);

  ctx.fillStyle = vm.headlineKind === 'fullDps' ? '#6ee7b7' : '#fde68a';
  ctx.font = `700 32px ${FONT_MONO}`;
  ctx.fillText(
    truncateText(ctx, fmtCompactMetric(vm.headlineValue), 192),
    kpiBoxX + 16,
    bannerY + 80,
  );

  const dpsSub =
    vm.ailmentBadges.length > 0
      ? `${vm.ailmentBadges[0]!.label} ${fmtCompactMetric(vm.ailmentBadges[0]!.value)}`
      : `${uiText(locale, '击中', 'Hit', '擊中')} ${fmtCompactMetric(o.hitDps)} · ${o.speed.toFixed(2)}/s`;
  ctx.fillStyle = '#94a3b8';
  ctx.font = `600 11px ${FONT_MONO}`;
  ctx.fillText(truncateText(ctx, dpsSub, 192), kpiBoxX + 16, bannerY + 104);

  // Divider inside KPI box
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.beginPath();
  ctx.moveTo(kpiMidX, bannerY + 30);
  ctx.lineTo(kpiMidX, bannerY + bannerH - 30);
  ctx.stroke();

  // Right half of KPI box: EHP
  ctx.fillStyle = '#34d399';
  ctx.font = `700 11px ${FONT_SANS}`;
  ctx.fillText(uiText(locale, '有效血池 EHP', 'EFFECTIVE HP', '有效血池 EHP'), kpiMidX + 14, bannerY + 40);

  ctx.fillStyle = '#ecfdf5';
  ctx.font = `700 24px ${FONT_MONO}`;
  ctx.fillText(
    truncateText(ctx, fmtCompactMetric(d.effectiveHitPool), kpiBoxW - 234),
    kpiMidX + 14,
    bannerY + 76,
  );

  ctx.fillStyle = '#94a3b8';
  ctx.font = `600 10.5px ${FONT_MONO}`;
  ctx.fillText(
    truncateText(
      ctx,
      `${uiText(locale, '物', 'P', '物')}${fmtCompactMetric(d.maxPhysHitTaken)} / ${uiText(locale, '元', 'E', '元')}${fmtCompactMetric(d.maxEleHitTaken)}`,
      kpiBoxW - 234,
    ),
    kpiMidX + 14,
    bannerY + 104,
  );

  // ---- Middle 3-Column Row (y: 190..446, h: 256) ----
  const midY = 190;
  const midH = 256;
  const colW = 372;
  const gap = 14;
  const col1X = 28;
  const col2X = col1X + colW + gap;
  const col3X = col2X + colW + gap;

  // Col 1: OFFENCE
  const skillTypeBadge =
    o.skillType === 'Attack'
      ? uiText(locale, '攻击', 'ATTACK', '攻擊')
      : o.skillType === 'Spell'
        ? uiText(locale, '法术', 'SPELL', '法術')
        : undefined;
  drawPanel(
    ctx,
    col1X,
    midY,
    colW,
    midH,
    uiText(locale, '进攻核心', 'OFFENCE', '進攻核心'),
    '#f59e0b',
    skillTypeBadge,
  );
  const tileW = (colW - 28 - 10) / 2;
  const tileH = 58;
  const offTiles: Array<[string, string, string?, string?]> = [
    [
      uiText(locale, '击中 DPS', 'Hit DPS', '擊中 DPS'),
      fmtCompactMetric(o.hitDps),
      '#fde68a',
      `${uiText(locale, '均伤', 'Avg', '均傷')} ${fmtCompactMetric(o.averageHit)}`,
    ],
    [
      uiText(locale, '攻击 / 施法速度', 'Speed', '攻擊 / 施法速度'),
      `${o.speed.toFixed(2)} /s`,
      '#f8fafc',
      `${uiText(locale, '命中', 'Hit', '命中')} ${o.hitChance}%`,
    ],
    [
      uiText(locale, '暴击率 / 暴击伤害加成', 'Crit / Multi', '暴擊率 / 暴擊加成'),
      `${o.critChance.toFixed(1)}%`,
      '#fde047',
      `${uiText(locale, '暴击伤害加成', 'Multi', '暴擊加成')} ${o.critMultiplier}%`,
    ],
    vm.ailmentBadges.length > 0
      ? [
          `${vm.ailmentBadges[0]!.label} DPS`,
          fmtCompactMetric(vm.ailmentBadges[0]!.value),
          vm.ailmentBadges[0]!.color,
          vm.ailmentBadges[1]
            ? `${vm.ailmentBadges[1]!.label} ${fmtCompactMetric(vm.ailmentBadges[1]!.value)}`
            : `${uiText(locale, '消耗', 'Cost', '消耗')} ${Math.round(o.manaCost)}`,
        ]
      : [
          uiText(locale, '技能消耗', 'Skill Cost', '技能消耗'),
          o.lifeCost && o.lifeCost > 0
            ? `${Math.round(o.lifeCost)} ${uiText(locale, '生命', 'HP', '生命')}`
            : o.energyShieldCost && o.energyShieldCost > 0
              ? `${Math.round(o.energyShieldCost)} ${uiText(locale, '护盾', 'ES', '護盾')}`
              : `${Math.round(o.manaCost)} ${uiText(locale, '魔力', 'MP', '魔力')}`,
          '#93c5fd',
          `${o.manaPerSecond.toFixed(1)} /s`,
        ],
  ];
  for (let i = 0; i < offTiles.length; i++) {
    const [lbl, val, color, sub] = offTiles[i]!;
    const tx = col1X + 14 + (i % 2) * (tileW + 10);
    const ty = midY + 46 + Math.floor(i / 2) * (tileH + 8);
    drawMetricTile(ctx, tx, ty, tileW, tileH, lbl, val, color, sub);
  }
  drawDamageBreakdownBar(ctx, col1X + 14, midY + 194, colW - 28, vm.damageSegments, locale);

  // Col 2: DEFENCE & RESISTS
  drawPanel(
    ctx,
    col2X,
    midY,
    colW,
    midH,
    uiText(locale, '防御与抗性', 'DEFENCE & RESISTS', '防禦與抗性'),
    '#34d399',
    `${d.str}/${d.dex}/${d.int}`,
  );
  const poolW = (colW - 28 - 16) / 3;
  const thirdPool: [string, string, string] =
    build.game === 'poe2' && d.spirit > 0
      ? [
          uiText(locale, '精魂', 'Spirit', '精魂'),
          `${d.spiritUnreserved}/${d.spirit}`,
          '#fbbf24',
        ]
      : (d.ward ?? 0) > 0
        ? [uiText(locale, '结界', 'Ward', '結界'), fmtCompactMetric(d.ward!), '#a5b4fc']
        : [uiText(locale, '魔力', 'Mana', '魔力'), fmtCompactMetric(d.mana), '#60a5fa'];

  drawMetricTile(
    ctx,
    col2X + 14,
    midY + 46,
    poolW,
    58,
    uiText(locale, '最大生命', 'Life', '最大生命'),
    fmtCompactMetric(d.life),
    '#fb7185',
    d.lifeRegen > 0 ? `+${Math.round(d.lifeRegen)}/s` : undefined,
  );
  drawMetricTile(
    ctx,
    col2X + 14 + poolW + 8,
    midY + 46,
    poolW,
    58,
    uiText(locale, '能量护盾', 'Energy Shield', '能量護盾'),
    fmtCompactMetric(d.energyShield),
    '#38bdf8',
    d.esRegen > 0 ? `+${Math.round(d.esRegen)}/s` : undefined,
  );
  drawMetricTile(
    ctx,
    col2X + 14 + (poolW + 8) * 2,
    midY + 46,
    poolW,
    58,
    thirdPool[0],
    thirdPool[1],
    thirdPool[2],
  );

  // Second row of Defence: Armour/Evasion + Block/Suppress/MoveSpeed
  const defSubW = (colW - 28 - 10) / 2;
  drawMetricTile(
    ctx,
    col2X + 14,
    midY + 112,
    defSubW,
    58,
    uiText(locale, '护甲 / 闪避', 'Armour / Eva', '護甲 / 閃避'),
    `${fmtCompactMetric(d.armour)} / ${fmtCompactMetric(d.evasion)}`,
    '#e2e8f0',
    `${uiText(locale, '物减', 'PDR', '物減')} ${d.physDamageReduction}% · ${uiText(locale, '闪避', 'Eva', '閃避')} ${d.evadeChance}%`,
  );
  const moveStr = `${d.movementSpeedPct >= 0 ? '+' : ''}${Math.round(d.movementSpeedPct)}%`;
  const hasSecondaryMit =
    (build.game === 'poe1' && d.spellSuppressionChance > 0) ||
    d.blockChance > 0 ||
    (d.deflectChance ?? 0) > 0;
  const mitigationVal =
    build.game === 'poe1' && d.spellSuppressionChance > 0
      ? `${uiText(locale, '压制', 'Supp', '壓制')} ${d.spellSuppressionChance}%`
      : d.blockChance > 0
        ? `${uiText(locale, '格挡', 'Block', '格擋')} ${d.blockChance}%`
        : (d.deflectChance ?? 0) > 0
          ? `${uiText(locale, '偏斜', 'Defl', '偏斜')} ${d.deflectChance}%`
          : `${uiText(locale, '移速', 'Move', '移速')} ${moveStr}`;
  const mitigationSub = hasSecondaryMit
    ? `${uiText(locale, '移速', 'Move', '移速')} ${moveStr}${d.spellBlockChance > 0 ? ` · ${uiText(locale, '法格', 'SB', '法格')} ${d.spellBlockChance}%` : ''}`
    : `${uiText(locale, '魔力', 'Mana', '魔力')} ${fmtCompactMetric(d.mana)}${d.manaRegen > 0 ? ` (+${Math.round(d.manaRegen)}/s)` : ''}`;
  drawMetricTile(
    ctx,
    col2X + 14 + defSubW + 10,
    midY + 112,
    defSubW,
    58,
    uiText(locale, '减伤与机动', 'Mitigation', '減傷與機動'),
    mitigationVal,
    '#a7f3d0',
    mitigationSub,
  );

  // Resistance 4-pill bar
  drawResistBadges(ctx, col2X + 14, midY + 180, colW - 28, 62, calc, locale);

  // Col 3: MINI PASSIVE TREE
  drawPanel(
    ctx,
    col3X,
    midY,
    colW,
    midH,
    uiText(locale, '天赋星图', 'PASSIVE TREE', '天賦星圖'),
    '#38bdf8',
    uiText(
      locale,
      `${vm.passivePreview.allocatedCount} 点`,
      `${vm.passivePreview.allocatedCount} pts`,
      `${vm.passivePreview.allocatedCount} 點`,
    ),
  );
  drawMiniPassiveTree(ctx, col3X, midY, colW, midH, vm.passivePreview, locale, build.game);

  // ---- Bottom Showcase Row (y: 458..626, h: 168) ----
  const botY = 458;
  const botH = 168;
  const botLeftW = 566;
  const botRightX = 28 + botLeftW + 14;
  const botRightW = W - 28 - botRightX;

  // Left: Main Skill Links
  drawPanel(
    ctx,
    28,
    botY,
    botLeftW,
    botH,
    uiText(locale, '主技能连法', 'MAIN SKILL LINKS', '主技能連法'),
    '#fbbf24',
    vm.mainSkillGems.length > 0
      ? uiText(
          locale,
          `${vm.mainSkillGems.length} 颗宝石`,
          `${vm.mainSkillGems.length} Gems`,
          `${vm.mainSkillGems.length} 顆寶石`,
        )
      : undefined,
  );
  if (vm.mainSkillGems.length > 0) {
    const active = vm.mainSkillGems[0]!;
    drawGemChip(ctx, 42, botY + 46, botLeftW - 28, 36, active, assets, true);
    const supports = vm.mainSkillGems.slice(1, 7);
    const supCols = 3;
    const supGapX = 8;
    const supGapY = 8;
    const supW = (botLeftW - 28 - supGapX * (supCols - 1)) / supCols;
    const supH = 30;
    for (let i = 0; i < supports.length; i++) {
      const col = i % supCols;
      const row = Math.floor(i / supCols);
      drawGemChip(
        ctx,
        42 + col * (supW + supGapX),
        botY + 90 + row * (supH + supGapY),
        supW,
        supH,
        supports[i]!,
        assets,
        false,
      );
    }
    if (supports.length === 0) {
      ctx.fillStyle = '#64748b';
      ctx.font = `500 12px ${FONT_SANS}`;
      ctx.fillText(
        uiText(locale, '无启用辅助宝石', 'No enabled support gems', '無啟用輔助寶石'),
        44,
        botY + 112,
      );
    }
  } else {
    ctx.fillStyle = '#64748b';
    ctx.font = `500 12px ${FONT_SANS}`;
    ctx.fillText(
      uiText(locale, '未配置技能组', 'No skill group configured', '未配置技能組'),
      44,
      botY + 74,
    );
  }

  // Right: Uniques / Core Gear + Keystones / Ascendancy Notables
  drawPanel(
    ctx,
    botRightX,
    botY,
    botRightW,
    botH,
    vm.highlightedItemsAreUniques
      ? uiText(locale, '核心传奇与关键天赋', 'KEY UNIQUES & PASSIVES', '核心傳奇與關鍵天賦')
      : uiText(locale, '核心装备与关键天赋', 'CORE GEAR & PASSIVES', '核心裝備與關鍵天賦'),
    '#ea9445',
  );

  const itemW = (botRightW - 28 - 8) / 2;
  const itemH = 32;
  if (vm.highlightedItems.length > 0) {
    for (let i = 0; i < Math.min(4, vm.highlightedItems.length); i++) {
      const col = i % 2;
      const row = Math.floor(i / 2);
      drawItemChip(
        ctx,
        botRightX + 14 + col * (itemW + 8),
        botY + 46 + row * (itemH + 7),
        itemW,
        itemH,
        vm.highlightedItems[i]!,
        assets,
      );
    }
  } else {
    ctx.fillStyle = '#64748b';
    ctx.font = `500 12px ${FONT_SANS}`;
    ctx.fillText(
      uiText(locale, '暂未装备核心物品', 'No core items equipped', '暫未裝備核心物品'),
      botRightX + 16,
      botY + 72,
    );
  }

  // Keystones, Ascendancy Notables, or Top Allocated Notables tag row
  const passiveTags =
    vm.keystones.length > 0
      ? vm.keystones
      : vm.ascendancyNotables.length > 0
        ? vm.ascendancyNotables
        : vm.notables;
  const tagsAreAsc = vm.keystones.length === 0 && vm.ascendancyNotables.length > 0;
  let tagX = botRightX + 14;
  const tagY = botY + 128;
  const maxTagRight = botRightX + botRightW - 14;
  if (passiveTags.length > 0) {
    for (const label of passiveTags) {
      const remaining = maxTagRight - tagX;
      if (remaining < 76) break;
      const used = drawKeystoneTag(ctx, tagX, tagY, label, remaining, tagsAreAsc);
      tagX += used + 6;
    }
  } else {
    ctx.fillStyle = '#64748b';
    ctx.font = `500 11.5px ${FONT_SANS}`;
    ctx.fillText(
      uiText(locale, '暂未分配核心天赋节点', 'No notable passives allocated', '暫未分配關鍵天賦節點'),
      botRightX + 16,
      tagY + 16,
    );
  }

  // ---- Footer (y: 642..656) ----
  const dateStr = new Date().toISOString().slice(0, 10);
  ctx.fillStyle = '#d9a441';
  ctx.font = `700 12px ${FONT_MONO}`;
  ctx.fillText('WebPoB', 32, H - 27);

  ctx.fillStyle = '#64748b';
  ctx.font = `500 11.5px ${FONT_SANS}`;
  ctx.fillText(
    ` · webpob.pages.dev · ${uiText(locale, '开源网页版 Path of Building (PoE 1 & PoE 2)', 'Open-Source Web Path of Building (PoE 1 & PoE 2)', '開源網頁版 Path of Building (PoE 1 & PoE 2)')}`,
    84,
    H - 27,
  );

  ctx.textAlign = 'right';
  ctx.fillStyle = '#64748b';
  ctx.font = `600 11px ${FONT_MONO}`;
  ctx.fillText(`${vm.gameShortLabel} · ${dateStr}`, W - 32, H - 27);
  ctx.textAlign = 'left';
}

function renderPortraitCard(
  ctx: CanvasRenderingContext2D,
  build: Build,
  calc: CalcOutput,
  locale: Locale,
  vm: BuildCardViewModel,
  assets: LoadedCardAssets,
): void {
  const W = 750;
  const H = 1200;
  drawOuterGildedFrame(ctx, W, H, build.game);

  const padX = 28;
  const contentW = W - padX * 2;
  const o = calc.offence;
  const d = calc.defence;

  // ---- Hero Header (y: 26..244, h: 218) ----
  const bannerY = 26;
  const bannerH = 218;
  ctx.save();
  roundRectPath(ctx, padX, bannerY, contentW, bannerH, 12);
  ctx.clip();

  const baseGrad = ctx.createLinearGradient(padX, bannerY, padX, bannerY + bannerH);
  baseGrad.addColorStop(0, '#141c31');
  baseGrad.addColorStop(1, '#0b101d');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(padX, bannerY, contentW, bannerH);

  if (assets.heroBgImage) {
    ctx.save();
    ctx.globalAlpha = 0.36;
    drawCoverImage(ctx, assets.heroBgImage, padX, bannerY, contentW, bannerH, assets.heroBgCrop, 0.22);
    ctx.restore();
    const vignette = ctx.createLinearGradient(0, bannerY, 0, bannerY + bannerH);
    vignette.addColorStop(0, 'rgba(11, 16, 29, 0.45)');
    vignette.addColorStop(0.55, 'rgba(11, 16, 29, 0.72)');
    vignette.addColorStop(1, 'rgba(9, 13, 24, 0.96)');
    ctx.fillStyle = vignette;
    ctx.fillRect(padX, bannerY, contentW, bannerH);
  }
  ctx.restore();

  roundRectPath(ctx, padX, bannerY, contentW, bannerH, 12);
  ctx.strokeStyle = 'rgba(217, 164, 65, 0.34)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Portrait medallion + titles
  drawPortraitMedallion(ctx, padX + 58, bannerY + 64, 38, assets, vm.classLabel.slice(0, 1).toUpperCase());

  const titleX = padX + 114;
  let px = titleX;
  px +=
    drawPillBadge(ctx, px, bannerY + 20, vm.gameFullLabel, {
      bg: build.game === 'poe2' ? 'rgba(14, 165, 233, 0.2)' : 'rgba(245, 158, 11, 0.2)',
      border: build.game === 'poe2' ? 'rgba(56, 189, 248, 0.5)' : 'rgba(251, 191, 36, 0.5)',
      color: build.game === 'poe2' ? '#7dd3fc' : '#fcd34d',
    }) + 8;
  drawPillBadge(ctx, px, bannerY + 20, `Lv.${vm.level}`, {
    bg: 'rgba(30, 41, 59, 0.85)',
    border: 'rgba(148, 163, 184, 0.3)',
    color: '#e2e8f0',
  });

  ctx.fillStyle = '#fef3c7';
  ctx.font = `700 25px ${FONT_SANS}`;
  ctx.fillText(truncateText(ctx, vm.buildName, contentW - 130), titleX, bannerY + 76);

  const subLine = [
    vm.classLabel,
    ...(vm.ascendancyLabel ? [vm.ascendancyLabel] : []),
    vm.mainSkillName,
  ].join(' · ');
  ctx.fillStyle = '#cbd5e1';
  ctx.font = `500 13.5px ${FONT_SANS}`;
  ctx.fillText(truncateText(ctx, subLine, contentW - 130), titleX, bannerY + 102);

  // Hero KPI Trio strip inside bottom of banner
  const kpiY = bannerY + 124;
  const kpiH = 78;
  const kpiGap = 10;
  const kpiW = (contentW - 28 - kpiGap * 2) / 3;
  const drawHeroKpi = (
    x: number,
    label: string,
    val: string,
    sub: string,
    accent: string,
  ) => {
    roundRectPath(ctx, x, kpiY, kpiW, kpiH, 9);
    ctx.fillStyle = 'rgba(7, 10, 19, 0.84)';
    ctx.fill();
    ctx.strokeStyle = `${accent}55`;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = accent;
    ctx.font = `700 10.5px ${FONT_SANS}`;
    ctx.fillText(truncateText(ctx, label, kpiW - 16), x + 12, kpiY + 20);

    ctx.fillStyle = '#f8fafc';
    ctx.font = `700 24px ${FONT_MONO}`;
    ctx.fillText(truncateText(ctx, val, kpiW - 16), x + 12, kpiY + 50);

    ctx.fillStyle = '#94a3b8';
    ctx.font = `600 10.5px ${FONT_MONO}`;
    ctx.fillText(truncateText(ctx, sub, kpiW - 16), x + 12, kpiY + 68);
  };

  drawHeroKpi(
    padX + 14,
    vm.headlineLabel,
    fmtCompactMetric(vm.headlineValue),
    `${o.speed.toFixed(2)}/s · ${o.critChance.toFixed(1)}% ${uiText(locale, '暴击率', 'Crit', '暴擊率')}`,
    vm.headlineKind === 'fullDps' ? '#34d399' : '#fbbf24',
  );
  drawHeroKpi(
    padX + 14 + kpiW + kpiGap,
    uiText(locale, '有效血池 EHP', 'EFFECTIVE HP', '有效血池 EHP'),
    fmtCompactMetric(d.effectiveHitPool),
    `${uiText(locale, '生命', 'HP', '生命')} ${fmtCompactMetric(d.life)} · ${uiText(locale, '护盾', 'ES', '護盾')} ${fmtCompactMetric(d.energyShield)}`,
    '#34d399',
  );
  drawHeroKpi(
    padX + 14 + (kpiW + kpiGap) * 2,
    uiText(locale, '最大单次承伤', 'MAX HIT TAKEN', '最大單次承傷'),
    fmtCompactMetric(d.maxPhysHitTaken),
    `${uiText(locale, '元素最大', 'Ele', '元素最大')} ${fmtCompactMetric(d.maxEleHitTaken)}`,
    '#38bdf8',
  );

  // ---- Offence Panel (y: 256..460, h: 204) ----
  const offY = 256;
  const offH = 204;
  const portraitSkillTypeBadge =
    o.skillType === 'Attack'
      ? uiText(locale, '攻击', 'ATTACK', '攻擊')
      : o.skillType === 'Spell'
        ? uiText(locale, '法术', 'SPELL', '法術')
        : undefined;
  drawPanel(
    ctx,
    padX,
    offY,
    contentW,
    offH,
    uiText(locale, '进攻与伤害构成', 'OFFENCE & DAMAGE MIX', '進攻與傷害構成'),
    '#f59e0b',
    portraitSkillTypeBadge,
  );
  const offTileW = (contentW - 28 - 16) / 3;
  const offMetrics: Array<[string, string, string, string?]> = [
    [
      uiText(locale, '击中 DPS', 'Hit DPS', '擊中 DPS'),
      fmtCompactMetric(o.hitDps),
      '#fde68a',
      `${uiText(locale, '均伤', 'Avg', '均傷')} ${fmtCompactMetric(o.averageHit)}`,
    ],
    [
      uiText(locale, '暴击率 / 暴击伤害加成', 'Crit / Multi', '暴擊率 / 暴擊加成'),
      `${o.critChance.toFixed(1)}%`,
      '#fde047',
      `${o.critMultiplier}% · ${uiText(locale, '命中', 'Hit', '命中')} ${o.hitChance}%`,
    ],
    vm.ailmentBadges.length > 0
      ? [
          `${vm.ailmentBadges[0]!.label} DPS`,
          fmtCompactMetric(vm.ailmentBadges[0]!.value),
          vm.ailmentBadges[0]!.color,
          vm.ailmentBadges[1]
            ? `${vm.ailmentBadges[1]!.label} ${fmtCompactMetric(vm.ailmentBadges[1]!.value)}`
            : `${uiText(locale, '攻速', 'Speed', '攻速')} ${o.speed.toFixed(2)}/s`,
        ]
      : [
          uiText(locale, '攻击 / 施法速度', 'Speed', '攻擊 / 施法速度'),
          `${o.speed.toFixed(2)} /s`,
          '#f8fafc',
          `${uiText(locale, '消耗', 'Cost', '消耗')} ${
            o.lifeCost && o.lifeCost > 0
              ? `${Math.round(o.lifeCost)} ${uiText(locale, '生命', 'HP', '生命')}`
              : o.energyShieldCost && o.energyShieldCost > 0
                ? `${Math.round(o.energyShieldCost)} ${uiText(locale, '护盾', 'ES', '護盾')}`
                : `${Math.round(o.manaCost)} ${uiText(locale, '魔力', 'MP', '魔力')}`
          }`,
        ],
  ];
  for (let i = 0; i < offMetrics.length; i++) {
    const [lbl, val, color, sub] = offMetrics[i]!;
    drawMetricTile(ctx, padX + 14 + i * (offTileW + 8), offY + 46, offTileW, 56, lbl, val, color, sub);
  }
  drawDamageBreakdownBar(ctx, padX + 14, offY + 126, contentW - 28, vm.damageSegments, locale);

  // ---- Defence & Resistances Panel (y: 472..696, h: 224) ----
  const defY = 472;
  const defH = 224;
  drawPanel(
    ctx,
    padX,
    defY,
    contentW,
    defH,
    uiText(locale, '防御与抗性', 'DEFENCE & RESISTS', '防禦與抗性'),
    '#34d399',
    `${uiText(locale, '力/敏/智', 'Str/Dex/Int', '力/敏/智')} ${d.str}/${d.dex}/${d.int}`,
  );
  const defTileW = (contentW - 28 - 24) / 4;
  const thirdLabel =
    build.game === 'poe2' && d.spirit > 0
      ? [uiText(locale, '精魂', 'Spirit', '精魂'), `${d.spiritUnreserved}/${d.spirit}`, '#fbbf24']
      : (d.ward ?? 0) > 0
        ? [uiText(locale, '结界', 'Ward', '結界'), fmtCompactMetric(d.ward!), '#a5b4fc']
        : [uiText(locale, '魔力', 'Mana', '魔力'), fmtCompactMetric(d.mana), '#60a5fa'];

  drawMetricTile(
    ctx,
    padX + 14,
    defY + 46,
    defTileW,
    56,
    uiText(locale, '最大生命', 'Life', '最大生命'),
    fmtCompactMetric(d.life),
    '#fb7185',
    d.lifeRegen > 0 ? `+${Math.round(d.lifeRegen)}/s` : undefined,
  );
  drawMetricTile(
    ctx,
    padX + 14 + (defTileW + 8),
    defY + 46,
    defTileW,
    56,
    uiText(locale, '能量护盾', 'ES', '能量護盾'),
    fmtCompactMetric(d.energyShield),
    '#38bdf8',
    d.esRegen > 0 ? `+${Math.round(d.esRegen)}/s` : undefined,
  );
  drawMetricTile(
    ctx,
    padX + 14 + (defTileW + 8) * 2,
    defY + 46,
    defTileW,
    56,
    thirdLabel[0]!,
    thirdLabel[1]!,
    thirdLabel[2]!,
  );
  drawMetricTile(
    ctx,
    padX + 14 + (defTileW + 8) * 3,
    defY + 46,
    defTileW,
    56,
    uiText(locale, '护甲 / 闪避', 'Arm / Eva', '護甲 / 閃避'),
    `${fmtCompactMetric(d.armour)}/${fmtCompactMetric(d.evasion)}`,
    '#e2e8f0',
    `${uiText(locale, '移速', 'MS', '移速')} ${d.movementSpeedPct >= 0 ? '+' : ''}${Math.round(d.movementSpeedPct)}%`,
  );

  drawResistBadges(ctx, padX + 14, defY + 118, contentW - 28, 66, calc, locale);

  // ---- Main Skill Links Panel (y: 708..876, h: 168) ----
  const skY = 708;
  const skH = 168;
  drawPanel(
    ctx,
    padX,
    skY,
    contentW,
    skH,
    uiText(locale, '主技能连法', 'MAIN SKILL LINKS', '主技能連法'),
    '#fbbf24',
    vm.mainSkillGems.length > 0
      ? uiText(
          locale,
          `${vm.mainSkillGems.length} 颗宝石`,
          `${vm.mainSkillGems.length} Gems`,
          `${vm.mainSkillGems.length} 顆寶石`,
        )
      : undefined,
  );
  if (vm.mainSkillGems.length > 0) {
    drawGemChip(ctx, padX + 14, skY + 46, contentW - 28, 36, vm.mainSkillGems[0]!, assets, true);
    const supports = vm.mainSkillGems.slice(1, 7);
    const supW = (contentW - 28 - 16) / 3;
    for (let i = 0; i < supports.length; i++) {
      const col = i % 3;
      const row = Math.floor(i / 3);
      drawGemChip(
        ctx,
        padX + 14 + col * (supW + 8),
        skY + 90 + row * 38,
        supW,
        30,
        supports[i]!,
        assets,
        false,
      );
    }
  } else {
    ctx.fillStyle = '#64748b';
    ctx.font = `500 12px ${FONT_SANS}`;
    ctx.fillText(
      uiText(locale, '暂无启用的主技能连接', 'No active main skill links', '尚無啟用的主技能連線'),
      padX + 14,
      skY + 72,
    );
  }

  // ---- Bottom Split: Passive Tree (left) + Uniques & Keystones (right) (y: 888..1148, h: 260) ----
  const botY = 888;
  const botH = 260;
  const leftW = 342;
  const rightX = padX + leftW + 14;
  const rightW = contentW - leftW - 14;

  drawPanel(
    ctx,
    padX,
    botY,
    leftW,
    botH,
    uiText(locale, '天赋星图', 'PASSIVE TREE', '天賦星圖'),
    '#38bdf8',
    uiText(
      locale,
      `${vm.passivePreview.allocatedCount} 点`,
      `${vm.passivePreview.allocatedCount} pts`,
      `${vm.passivePreview.allocatedCount} 點`,
    ),
  );
  drawMiniPassiveTree(ctx, padX, botY, leftW, botH, vm.passivePreview, locale, build.game);

  drawPanel(
    ctx,
    rightX,
    botY,
    rightW,
    botH,
    vm.highlightedItemsAreUniques
      ? uiText(locale, '核心传奇与天赋', 'UNIQUES & PASSIVES', '核心傳奇與天賦')
      : uiText(locale, '核心装备与天赋', 'GEAR & PASSIVES', '核心裝備與天賦'),
    '#ea9445',
  );
  const itemRowH = 30;
  if (vm.highlightedItems.length > 0) {
    for (let i = 0; i < Math.min(4, vm.highlightedItems.length); i++) {
      drawItemChip(
        ctx,
        rightX + 14,
        botY + 44 + i * (itemRowH + 6),
        rightW - 28,
        itemRowH,
        vm.highlightedItems[i]!,
        assets,
      );
    }
  } else {
    ctx.fillStyle = '#64748b';
    ctx.font = `500 11.5px ${FONT_SANS}`;
    ctx.fillText(
      uiText(locale, '尚未穿戴高亮装备', 'No highlighted gear equipped', '尚未穿戴亮點裝備'),
      rightX + 14,
      botY + 66,
    );
  }
  const passiveTags =
    vm.keystones.length > 0
      ? vm.keystones
      : vm.ascendancyNotables.length > 0
        ? vm.ascendancyNotables
        : vm.notables;
  const tagsAreAsc = vm.keystones.length === 0 && vm.ascendancyNotables.length > 0;
  let tx = rightX + 14;
  let ty = botY + 194;
  for (const label of passiveTags.slice(0, 4)) {
    const remaining = rightX + rightW - 14 - tx;
    ctx.font = `600 11px ${FONT_SANS}`;
    const need = Math.min(ctx.measureText(label).width + 26, rightW - 28);
    if (remaining < need && tx > rightX + 14) {
      tx = rightX + 14;
      ty += 28;
      if (ty > botY + botH - 28) break;
    }
    const used = drawKeystoneTag(ctx, tx, ty, label, rightX + rightW - 14 - tx, tagsAreAsc);
    tx += used + 6;
  }

  // ---- Footer (y: 1166..1182) ----
  const dateStr = new Date().toISOString().slice(0, 10);
  ctx.fillStyle = '#d9a441';
  ctx.font = `700 12px ${FONT_MONO}`;
  ctx.fillText('WebPoB', 32, H - 26);

  ctx.fillStyle = '#64748b';
  ctx.font = `500 11.5px ${FONT_SANS}`;
  ctx.fillText(' · webpob.pages.dev', 84, H - 26);

  ctx.textAlign = 'right';
  ctx.font = `600 11px ${FONT_MONO}`;
  ctx.fillText(`${vm.gameShortLabel} · ${dateStr}`, W - 32, H - 26);
  ctx.textAlign = 'left';
}

export async function renderBuildCardCanvas(
  build: Build,
  calc: CalcOutput,
  locale: Locale,
  options?: { layout?: BuildCardLayout },
): Promise<HTMLCanvasElement | null> {
  if (typeof document === 'undefined') return null;
  const layout: BuildCardLayout = options?.layout ?? 'landscape';
  const width = layout === 'portrait' ? 750 : 1200;
  const height = layout === 'portrait' ? 1200 : 675;
  const dpr = 2;

  const [artManifest, gemIconCatalog, itemIconCatalog] = await Promise.all([
    loadAscendancyArtManifest().catch(() => null),
    loadGemIconCatalog(build.game).catch(() => null),
    loadItemIconCatalog(build.game).catch(() => null),
  ]);

  const vm = buildCardViewModel(build, calc, locale, {
    gemIconCatalog,
    itemIconCatalog,
  });
  const assets = await loadCardAssets(build, vm, artManifest);

  const canvas = document.createElement('canvas');
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.scale(dpr, dpr);
  if (layout === 'portrait') {
    renderPortraitCard(ctx, build, calc, locale, vm, assets);
  } else {
    renderLandscapeCard(ctx, build, calc, locale, vm, assets);
  }
  return canvas;
}

export async function renderBuildCardDataUrl(
  build: Build,
  calc: CalcOutput,
  locale: Locale,
  options?: { layout?: BuildCardLayout },
): Promise<string | null> {
  const canvas = await renderBuildCardCanvas(build, calc, locale, options);
  if (!canvas) return null;
  try {
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

export async function copyBuildCardToClipboard(
  build: Build,
  calc: CalcOutput,
  locale: Locale,
  options?: { layout?: BuildCardLayout },
): Promise<boolean> {
  const canvas = await renderBuildCardCanvas(build, calc, locale, options);
  if (!canvas || typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
    return false;
  }
  try {
    const blob = await new Promise<Blob | null>((resolve, reject) => {
      try {
        canvas.toBlob((b) => resolve(b), 'image/png');
      } catch (err) {
        reject(err);
      }
    });
    if (!blob) return false;
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch {
    return false;
  }
}

export async function downloadBuildSummaryPng(
  build: Build,
  calc: CalcOutput,
  locale: Locale,
  options?: { layout?: BuildCardLayout },
): Promise<void> {
  const layout: BuildCardLayout = options?.layout ?? 'landscape';
  const dataUrl = await renderBuildCardDataUrl(build, calc, locale, { layout });
  if (!dataUrl) return;
  const link = document.createElement('a');
  const safeName =
    (build.name || '').replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, '_').slice(0, 40) || 'WebPoB_Build';
  link.download = `WebPoB_${safeName}${layout === 'portrait' ? '_portrait' : ''}.png`;
  link.href = dataUrl;
  link.click();
}

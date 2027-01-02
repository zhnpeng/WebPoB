import type { GameId, Item, PassiveNode } from '@webpob/core';
import {
  fetchVersionedDataJson,
  getDataManifest,
  loadDataManifest,
  resolveSameOriginDataUrl,
  resolveVersionedDataUrl,
} from '@webpob/data';
import { getArtImageCacheRevision, getCachedArtImage } from './ascendancyArt';

export interface SpriteRect {
  s: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TreeNodeSpriteManifest {
  schemaVersion: 1;
  game: GameId;
  treeVersion: string;
  supportedVersions?: string[];
  sheets: Record<string, string>;
  activeIcons: Record<string, SpriteRect>;
  inactiveIcons: Record<string, SpriteRect>;
  nodeIcons: Record<string, string>;
  /** Optional per-tree-version icon overrides for reused historical node IDs (e.g. PoE 2 `0_5`). */
  versionNodeIcons?: Record<string, Record<string, string>>;
  variantEffectIcons?: Record<string, string>;
  questChoiceNumbers?: Record<string, SpriteRect>;
  masteryIcons?: Record<string, { i: string; c: string; a: string }>;
  frames: Record<string, SpriteRect>;
  jewelArt?: Record<string, SpriteRect>;
  oilArt?: Record<string, SpriteRect>;
  oilSheetSize?: { w: number; h: number };
  timelessActiveIcons?: Record<string, SpriteRect>;
  timelessInactiveIcons?: Record<string, SpriteRect>;
  timelessSheetSize?: { w: number; h: number };
}

export type NodeVisualState = 'allocated' | 'canAllocate' | 'unallocated';
export type AttributeChoice = 'str' | 'dex' | 'int';

type AttributeNodes = Record<number, Pick<PassiveNode, 'id' | 'kind' | 'stats'>>;
const emptyAttributeIcons: Partial<Record<AttributeChoice, string>> = {};
const attributeIconCache = new WeakMap<TreeNodeSpriteManifest, {
  nodes?: AttributeNodes;
  icons: Partial<Record<AttributeChoice, string>>;
}>();

export function resolvePoe2AttributeChoiceIconIds(
  manifest: TreeNodeSpriteManifest | null,
  nodes?: AttributeNodes,
): Partial<Record<AttributeChoice, string>> {
  if (!manifest || manifest.game !== 'poe2') return emptyAttributeIcons;
  const cached = attributeIconCache.get(manifest);
  if (cached && (!nodes || cached.nodes === nodes)) return cached.icons;
  const icons: Partial<Record<AttributeChoice, string>> = {};
  const choices = { Strength: 'str', Dexterity: 'dex', Intelligence: 'int' } as const;
  if (nodes) {
    for (const node of Object.values(nodes)) {
      if (node.kind !== 'small' || node.stats.length !== 1) continue;
      const stat = node.stats[0]!.trim();
      const icon = manifest.nodeIcons[String(node.id)];
      if (!icon || !manifest.activeIcons[icon]) continue;
      for (const [name, choice] of Object.entries(choices)) {
        if (new RegExp(`^\\+\\d+\\s+to\\s+${name}$`, 'i').test(stat)) icons[choice] ??= icon;
      }
    }
  }
  for (const [choice, candidates] of Object.entries({ str: ['235', '557'], dex: ['35', '555'], int: ['221', '556'] }) as [AttributeChoice, string[]][]) {
    const fallback = candidates.find(icon => Boolean(manifest.activeIcons[icon]));
    if (!icons[choice] && fallback) icons[choice] = fallback;
  }
  attributeIconCache.set(manifest, { nodes, icons });
  return icons;
}

export interface SpriteDrawSlice {
  image: HTMLImageElement | HTMLCanvasElement;
  preClippedCircle?: boolean;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

export function shouldRenderNodeSpritesAtZoom(kind: PassiveNode['kind'], worldRadius: number, zoom: number): boolean {
  return worldRadius * zoom >= (kind === 'small' ? 3 : 2.2);
}

export interface NodeSpriteDrawPlan {
  icon?: SpriteDrawSlice;
  /** Optional opacity override for color-preserving dimmed unallocated PoE 2 Timeless icons. */
  dimIconAlpha?: number;
  frame?: SpriteDrawSlice;
  frameBelowIcon?: boolean;
  badge?: SpriteDrawSlice;
  badgeDiameterScale?: number;
  jewel?: SpriteDrawSlice;
  iconRadiusScale: number;
  frameDiameterScale: number;
  jewelDiameterScale: number;
}

const manifestCache = new Map<GameId, TreeNodeSpriteManifest | null>();
const manifestPromises = new Map<GameId, Promise<TreeNodeSpriteManifest | null>>();

/**
 * Lazily loads the game-specific official passive tree node sprite manifest (`sprites/<game>-tree-sprites.json`)
 * and begins warming its sheet images via `getCachedArtImage` (CDN + hash + same-origin fallback).
 */
export function loadTreeNodeSprites(
  game: GameId,
  onSheetReady?: () => void,
): Promise<TreeNodeSpriteManifest | null> {
  const existing = manifestCache.get(game);
  if (existing !== undefined) {
    if (existing && onSheetReady) {
      warmManifestSheets(existing, onSheetReady);
    }
    return Promise.resolve(existing);
  }
  let task = manifestPromises.get(game);
  if (task) {
    return onSheetReady
      ? task.then((data) => {
          if (data) warmManifestSheets(data, onSheetReady);
          return data;
        })
      : task;
  }
  const file = `sprites/${game}-tree-sprites.json`;
  task = loadDataManifest('/data')
    .then((manifest) => fetchVersionedDataJson<TreeNodeSpriteManifest>('/data', file, manifest))
    .then((data) => {
      if (!data || data.schemaVersion !== 1 || !data.sheets || !data.frames) {
        manifestCache.set(game, null);
        return null;
      }
      manifestCache.set(game, data);
      if (onSheetReady) warmManifestSheets(data, onSheetReady);
      return data;
    })
    .catch(() => {
      manifestCache.set(game, null);
      return null;
    });
  manifestPromises.set(game, task);
  return task;
}

export function getLoadedTreeNodeSprites(game: GameId): TreeNodeSpriteManifest | null {
  return manifestCache.get(game) ?? null;
}

function warmManifestSheets(manifest: TreeNodeSpriteManifest, onLoad: () => void): void {
  for (const relPath of Object.values(manifest.sheets)) {
    if (!relPath) continue;
    getCachedArtImage(`/data/${relPath}`, onLoad);
  }
}

type RectSlices = { raw?: SpriteDrawSlice; circle?: SpriteDrawSlice };
let circularAtlases = new WeakMap<HTMLImageElement, WeakMap<TreeNodeSpriteManifest, Map<string, HTMLCanvasElement | null>>>();
let spriteSlices = new WeakMap<TreeNodeSpriteManifest, WeakMap<SpriteRect, RectSlices>>();
let spritePlans = new WeakMap<TreeNodeSpriteManifest, Map<string, NodeSpriteDrawPlan>>();
let spriteImageRevision = 0;

export function clearCircularSpriteCache(): void {
  circularAtlases = new WeakMap();
  spriteSlices = new WeakMap();
  spritePlans = new WeakMap();
}

function getCircularAtlas(
  image: HTMLImageElement,
  manifest: TreeNodeSpriteManifest,
  sheetKey: string,
): HTMLCanvasElement | null {
  if (typeof document === 'undefined' || !image.complete || !image.naturalWidth) return null;
  let manifests = circularAtlases.get(image);
  if (!manifests) circularAtlases.set(image, manifests = new WeakMap());
  let sheets = manifests.get(manifest);
  if (!sheets) manifests.set(manifest, sheets = new Map());
  const cached = sheets.get(sheetKey);
  if (cached !== undefined) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    // Avoid trying to allocate another full sheet for every node on this image.
    sheets.set(sheetKey, null);
    return null;
  }
  const seen = new Set<string>();
  ctx.fillStyle = '#0b0f19';
  for (const icons of [
    manifest.activeIcons,
    manifest.inactiveIcons,
    manifest.timelessActiveIcons ?? {},
    manifest.timelessInactiveIcons ?? {},
  ]) {
    for (const { s, x, y, w, h } of Object.values(icons)) {
      if (s !== sheetKey) continue;
      const key = `${x},${y},${w},${h}`;
      if (seen.has(key)) continue;
      seen.add(key);
      ctx.save();
      ctx.beginPath();
      ctx.arc(x + w / 2, y + h / 2, Math.min(w, h) / 2, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillRect(x, y, w, h);
      ctx.drawImage(image, x, y, w, h, x, y, w, h);
      ctx.restore();
    }
  }
  sheets.set(sheetKey, canvas);
  return canvas;
}

function resolveSlice(
  manifest: TreeNodeSpriteManifest,
  rect: SpriteRect | undefined,
  onLoad?: () => void,
  circularIcon = false,
): SpriteDrawSlice | undefined {
  if (!rect) return undefined;
  let slices = spriteSlices.get(manifest);
  let pair = slices?.get(rect);
  const key = circularIcon ? 'circle' : 'raw';
  const cached = pair?.[key];
  if (cached) return cached;
  const relPath = manifest.sheets[rect.s];
  if (!relPath) return undefined;
  const img = getCachedArtImage(`/data/${relPath}`, onLoad);
  if (!img) return undefined;
  const slice: SpriteDrawSlice = { image: img, sx: rect.x, sy: rect.y, sw: rect.w, sh: rect.h };
  if (circularIcon) {
    const atlas = getCircularAtlas(img, manifest, rect.s);
    slice.image = atlas ?? img;
    slice.preClippedCircle = atlas !== null;
    if (!atlas) return slice;
  }
  if (!slices) spriteSlices.set(manifest, slices = new WeakMap());
  if (!pair) slices.set(rect, pair = {});
  pair[key] = slice;
  return slice;
}

/**
 * Pure semantic frame key selector aligned with GGG official PoE 1 & PoE 2 passive tree overlays.
 */
export function resolveNodeFrameKey(
  manifest: TreeNodeSpriteManifest,
  node: Pick<PassiveNode, 'kind' | 'ascendancyId' | 'isQuestReward' | 'variantEffects'>,
  state: NodeVisualState,
  timelessTheme?: 'abyss' | 'kalguur',
): string | null {
  if (node.kind === 'start' || node.kind === 'mastery') return null;

  if (manifest.game === 'poe2' && node.isQuestReward) {
    if (state === 'unallocated' && node.variantEffects?.length && manifest.frames.questChoice_unallocated) {
      return 'questChoice_unallocated';
    }
    const key = `quest_${state}`;
    return manifest.frames[key] ? key : null;
  }

  if (node.ascendancyId) {
    const tier = node.kind === 'notable' || node.kind === 'keystone' ? 'ascLarge' : 'ascSmall';
    const perAsc = `${tier}:${node.ascendancyId}_${state}`;
    if (manifest.frames[perAsc]) return perAsc;
    const genericAsc = `${tier}_${state}`;
    if (manifest.frames[genericAsc]) return genericAsc;
  }

  if (manifest.game === 'poe2' && timelessTheme === 'abyss' && (node.kind === 'notable' || node.kind === 'small')) {
    const abyssKey = `${node.kind === 'notable' ? 'ascLarge' : 'ascSmall'}:Abyssal Lich_${state}`;
    if (manifest.frames[abyssKey]) return abyssKey;
  }

  const baseTier =
    node.kind === 'keystone'
      ? 'keystone'
      : node.kind === 'notable'
        ? 'notable'
        : node.kind === 'jewel'
          ? 'jewel'
          : 'normal';
  const key = `${baseTier}_${state}`;
  return manifest.frames[key] ? key : null;
}

const PALE_SOVEREIGN_JEWEL_ART_KEY = "Pale Sovereign's Demand";
const PALE_SOVEREIGN_JEWEL_ART_NAMES = /^(?:Pale Sovereign's Demand|Conqueror's Demand|苍白王谕|蒼白君主的號令|苍白君主的号令|蒼白王諭|苍白君王的苛求|蒼白君王的苛求)$/i;
const LOCALIZED_POE2_JEWEL_ART_ALIASES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^(?:不朽之恨|不朽恨意)$/, 'Undying Hate'],
  [/^(?:英雄的悲歌|英雄悲剧|英雄悲劇|英勇悲剧|英勇的悲劇)$/, 'Heroic Tragedy'],
  [/^(?:抗衡黑暗|力抗黑暗|抗击黑暗)$/, 'Against the Darkness'],
  [/^(?:可控变形|可控變形)$/, 'Controlled Metamorphosis'],
  [/^(?:无根之源|無根之源|无中生有|無中生有|从无到有|從無到有)$/, 'From Nothing'],
  [/^(?:信念的棱镜|信仰稜鏡|信念棱镜|信念的稜鏡)$/, 'Prism of Belief'],
  [/^(?:血肉玄炉|血肉熔炉|血肉熔爐)$/, 'Flesh Crucible'],
  [/^(?:泉井之心|深井之心)$/, 'Heart of the Well'],
  [PALE_SOVEREIGN_JEWEL_ART_NAMES, PALE_SOVEREIGN_JEWEL_ART_KEY],
  [/^(?:妄想症)$/, 'Megalomaniac'],
  [/^(?:浮华|浮華)$/, 'The Adorned'],
  [/^(?:天神之音)$/, 'Voices'],
  [/^(?:永恒珠宝|永恆珠寶)$/, 'Timeless Jewel'],
  [/^(?:时迭钻石|時迭鑽石|失落的钻石|失落的鑽石)$/, 'Time-Lost Diamond'],
  [/^(?:时迭红玉|時迭紅玉|失落的红玉|失落的紅玉)$/, 'Time-Lost Ruby'],
  [/^(?:时迭翠玉|時迭翠玉|失落的翠玉)$/, 'Time-Lost Emerald'],
  [/^(?:时迭蓝玉|時迭藍玉|失落的蓝玉|失落的藍玉)$/, 'Time-Lost Sapphire'],
  [/^(?:钻石|鑽石|宝钻|寶鑽)$/, 'Diamond'],
  [/^(?:红玉|紅玉)$/, 'Ruby'],
  [/^(?:翠玉)$/, 'Emerald'],
  [/^(?:蓝玉|藍玉)$/, 'Sapphire'],
];

/**
 * Resolves the PoE 2 socketed jewel artwork key from an equipped jewel item's name / base name
 * (supporting both English and CN/TW localized jewel names).
 */
export function resolveSocketedJewelArtKey(
  manifest: TreeNodeSpriteManifest,
  item?: Pick<Item, 'name' | 'baseName' | 'nameZh' | 'nameZhTw' | 'baseNameZh' | 'baseNameZhTw'> | null,
): string | null {
  if (!manifest.jewelArt || !item) return null;
  const artMap = manifest.jewelArt;
  const candidates = [item.name, item.nameZh, item.nameZhTw, item.baseName, item.baseNameZh, item.baseNameZhTw]
    .filter((v): v is string => Boolean(v && v.trim()));
  for (const raw of candidates) {
    const trimmed = raw.trim();
    if (artMap[trimmed]) return trimmed;
    const lower = trimmed.toLowerCase();
    for (const key of Object.keys(artMap)) {
      if (key.toLowerCase() === lower) return key;
    }
    for (const [pattern, artKey] of LOCALIZED_POE2_JEWEL_ART_ALIASES) {
      if (pattern.test(trimmed) && artMap[artKey]) return artKey;
    }
  }
  const combined = candidates.join(' ').toLowerCase();
  if (artMap.Diamond && candidates.some(raw => PALE_SOVEREIGN_JEWEL_ART_NAMES.test(raw.trim()))) return 'Diamond';
  if (combined.includes('timeless') || /永恒珠宝|永恆珠寶/.test(combined)) {
    return artMap['Timeless Jewel'] ? 'Timeless Jewel' : null;
  }
  for (const base of ['Time-Lost Diamond', 'Time-Lost Ruby', 'Time-Lost Emerald', 'Time-Lost Sapphire', 'Diamond', 'Ruby', 'Emerald', 'Sapphire']) {
    if (combined.includes(base.toLowerCase()) && artMap[base]) return base;
  }
  return null;
}

/**
 * Returns calibrated world-space scale multipliers so the circular clipped icon fills the exact
 * inner aperture of the official metallic frame with zero gap and clean outer silhouette.
 */
export function getNodeSpriteScales(
  game: GameId,
  node: Pick<PassiveNode, 'kind' | 'ascendancyId' | 'isQuestReward'>,
  timelessTheme?: 'abyss' | 'kalguur',
): { iconRadiusScale: number; frameDiameterScale: number; jewelDiameterScale: number } {
  if (node.kind === 'mastery') {
    return { iconRadiusScale: 1.18, frameDiameterScale: 1, jewelDiameterScale: 1 };
  }
  if (game === 'poe1') {
    if (node.ascendancyId) {
      return node.kind === 'notable' || node.kind === 'keystone'
        ? { iconRadiusScale: 0.94, frameDiameterScale: 1.50, jewelDiameterScale: 1 }
        : { iconRadiusScale: 0.94, frameDiameterScale: 1.46, jewelDiameterScale: 1 };
    }
    switch (node.kind) {
      case 'keystone':
        return { iconRadiusScale: 0.94, frameDiameterScale: 1.56, jewelDiameterScale: 1 };
      case 'notable':
        return { iconRadiusScale: 0.94, frameDiameterScale: 1.50, jewelDiameterScale: 1 };
      case 'jewel':
        return { iconRadiusScale: 0.90, frameDiameterScale: 1.38, jewelDiameterScale: 1 };
      default:
        return { iconRadiusScale: 0.94, frameDiameterScale: 1.44, jewelDiameterScale: 1 };
    }
  }
  if (node.isQuestReward) {
    // Match upstream PoB2 PassiveTree.lua quest proportions (icon 72 / overlay 80 = 0.90).
    return { iconRadiusScale: 1.33, frameDiameterScale: 1.48, jewelDiameterScale: 1 };
  }
  // PoE 2 calibrated to BC7 cropped frames (normal 102px, notable/jewel 151px, keystone 217px, asc 168/216px)
  if (node.ascendancyId) {
    return node.kind === 'notable' || node.kind === 'keystone'
      ? { iconRadiusScale: 0.86, frameDiameterScale: 1.50, jewelDiameterScale: 1 }
      : { iconRadiusScale: 0.86, frameDiameterScale: 1.44, jewelDiameterScale: 1 };
  }
  if (timelessTheme === 'abyss') {
    if (node.kind === 'notable') return { iconRadiusScale: 0.88, frameDiameterScale: 1.54, jewelDiameterScale: 1 };
    if (node.kind === 'small') return { iconRadiusScale: 0.84, frameDiameterScale: 1.48, jewelDiameterScale: 1 };
  }
  switch (node.kind) {
    case 'keystone':
      return { iconRadiusScale: 0.86, frameDiameterScale: 1.54, jewelDiameterScale: 1 };
    case 'notable':
      return { iconRadiusScale: 0.88, frameDiameterScale: 1.42, jewelDiameterScale: 1 };
    case 'jewel':
      return { iconRadiusScale: 0.86, frameDiameterScale: 1.34, jewelDiameterScale: 1.06 };
    default:
      return { iconRadiusScale: 0.88, frameDiameterScale: 1.36, jewelDiameterScale: 1 };
  }
}

/**
 * Resolves all ready-to-draw official sprite slices (icon + 3-state frame + optional socketed jewel)
 * for a passive tree node. Returns `null` when sprites are not yet ready so the caller falls back cleanly.
 */
export function resolveNodeSpriteDrawPlan(params: {
  manifest: TreeNodeSpriteManifest | null;
  treeVersion: string;
  node: Pick<PassiveNode, 'id' | 'kind' | 'ascendancyId' | 'isQuestReward' | 'variantEffects'>;
  selectedVariantEffectId?: string | number;
  state: NodeVisualState;
  /** Replaced passives have effective art unavailable in the base-tree catalog unless `timelessIconKey` is provided. */
  replaced?: boolean;
  /** Optional official Timeless passive icon key (e.g. `AbyssStrNotable`, `AmanamusDefiance`, `AbyssJewelNode`). */
  timelessIconKey?: string;
  /** Optional PoE 2 Timeless visual theme (`abyss` = Undying Hate thorny frames, `kalguur` = Heroic Tragedy). */
  timelessTheme?: 'abyss' | 'kalguur';
  attributeChoice?: AttributeChoice;
  treeNodes?: AttributeNodes;
  masteryConnected?: boolean;
  socketedJewel?: Pick<Item, 'name' | 'baseName' | 'nameZh' | 'nameZhTw' | 'baseNameZh' | 'baseNameZhTw'> | null;
  onSheetReady?: () => void;
}): NodeSpriteDrawPlan | null {
  const { manifest, treeVersion, node, state, replaced = false, timelessIconKey, timelessTheme, masteryConnected = false, socketedJewel, onSheetReady } = params;
  // Node IDs can be reused; share sprites only across explicitly supported versions.
  if (
    !manifest ||
    !(manifest.treeVersion === treeVersion || manifest.supportedVersions?.includes(treeVersion)) ||
    (replaced && !timelessIconKey) ||
    node.kind === 'start'
  ) {
    return null;
  }

  const revision = getArtImageCacheRevision();
  if (revision !== spriteImageRevision) {
    clearCircularSpriteCache();
    spriteImageRevision = revision;
  }

  // Quest selections and socketed items can change independently of allocation.
  const isQuest = manifest.game === 'poe2' && node.isQuestReward;
  const attrOverrideIcon =
    !isQuest && manifest.game === 'poe2' && params.attributeChoice
      ? resolvePoe2AttributeChoiceIconIds(manifest, params.treeNodes)[params.attributeChoice]
      : undefined;
  let plans: Map<string, NodeSpriteDrawPlan> | undefined;
  let planKey = '';
  if (node.kind !== 'jewel' && !isQuest) {
    plans = spritePlans.get(manifest);
    if (!plans) spritePlans.set(manifest, plans = new Map());
    planKey = `${treeVersion}|${node.id}|${node.kind}|${node.ascendancyId ?? ''}|${state}|${timelessIconKey ?? ''}|${timelessTheme ?? ''}|${attrOverrideIcon ?? params.attributeChoice ?? ''}|${masteryConnected ? 1 : 0}`;
    const cached = plans.get(planKey);
    if (cached) return cached;
  }
  const scales = getNodeSpriteScales(manifest.game, node, timelessTheme);

  if (node.kind === 'mastery') {
    const masteryEntry = manifest.masteryIcons?.[String(node.id)];
    if (!masteryEntry) return null;
    const iconId =
      state === 'allocated'
        ? masteryEntry.a
        : masteryConnected
          ? masteryEntry.c
          : masteryEntry.i;
    const icon = resolveSlice(manifest, manifest.activeIcons[iconId], onSheetReady);
    if (!icon) return null;
    const plan = { icon, ...scales };
    plans?.set(planKey, plan);
    return plan;
  }

  const frameKey = resolveNodeFrameKey(manifest, node, state, timelessTheme);
  const frame = frameKey ? resolveSlice(manifest, manifest.frames[frameKey], onSheetReady) : undefined;

  if (node.kind === 'jewel') {
    const jewelKey = resolveSocketedJewelArtKey(manifest, socketedJewel);
    const jewel = jewelKey ? resolveSlice(manifest, manifest.jewelArt?.[jewelKey], onSheetReady) : undefined;
    if (!frame && !jewel) return null;
    return { frame, jewel, ...scales };
  }

  let overrideIcon: string | undefined;
  let badge: SpriteDrawSlice | undefined;
  if (isQuest) {
    if (state === 'allocated' && params.selectedVariantEffectId !== undefined) {
      const effectId = String(params.selectedVariantEffectId);
      const index = node.variantEffects?.findIndex(effect => String(effect.id) === effectId) ?? -1;
      if (index >= 0) {
        overrideIcon = manifest.variantEffectIcons?.[effectId];
        badge = resolveSlice(manifest, manifest.questChoiceNumbers?.[String(index + 1)], onSheetReady);
      }
    }
  } else {
    overrideIcon = attrOverrideIcon;
  }
  let iconRect: SpriteRect | undefined;
  let dimIconAlpha: number | undefined;
  if (timelessIconKey) {
    if (state === 'allocated') {
      iconRect = manifest.timelessActiveIcons?.[timelessIconKey] ?? manifest.timelessInactiveIcons?.[timelessIconKey];
    } else if (manifest.game === 'poe2' && timelessTheme && manifest.timelessActiveIcons?.[timelessIconKey]) {
      // Preserve muted Str/Dex/Int rune hues on unallocated PoE 2 Timeless nodes (matching in-game visuals).
      iconRect = manifest.timelessActiveIcons[timelessIconKey];
      dimIconAlpha = state === 'canAllocate' ? 0.76 : 0.56;
    } else {
      iconRect = manifest.timelessInactiveIcons?.[timelessIconKey] ?? manifest.timelessActiveIcons?.[timelessIconKey];
    }
  } else {
    const iconId = overrideIcon ?? manifest.versionNodeIcons?.[treeVersion]?.[String(node.id)] ?? manifest.nodeIcons[String(node.id)];
    iconRect =
      iconId !== undefined
        ? state === 'allocated'
          ? manifest.activeIcons[iconId] ?? manifest.inactiveIcons[iconId]
          : manifest.inactiveIcons[iconId] ?? manifest.activeIcons[iconId]
        : undefined;
  }
  // Quest and mastery art already has its own alpha silhouette.
  const icon = resolveSlice(manifest, iconRect, onSheetReady, !isQuest);

  // Keep a complete vector node while either required sheet is loading or unavailable.
  if (!icon || !frame) return null;
  if (isQuest) return { icon, frame, ...scales, frameBelowIcon: true, badge, badgeDiameterScale: 0.72 };
  const plan = { icon, ...(dimIconAlpha !== undefined ? { dimIconAlpha } : {}), frame, ...scales };
  if (icon.preClippedCircle) plans?.set(planKey, plan);
  return plan;
}

/**
 * Resolves the oil / distilled emotion sprite key inside `manifest.oilArt` for a given anoint reagent ID
 * (e.g. PoE 1 `GoldenOil` -> `GoldenOil`; PoE 2 `ConcentratedLiquidIsolation` -> `Isolation`).
 */
export function resolveAnointOilArtKey(
  manifest: TreeNodeSpriteManifest | null,
  reagentId: string,
): string | null {
  if (!manifest?.oilArt || !reagentId) return null;
  if (manifest.oilArt[reagentId]) return reagentId;
  // PoE 2 emotion reagents follow `[Diluted|Concentrated|Potent]Liquid<Emotion>`
  const stripped = reagentId.replace(/^(?:Diluted|Concentrated|Potent)?Liquid/, '');
  if (stripped !== reagentId && manifest.oilArt[stripped]) return stripped;
  return null;
}

export interface OilSpriteCssStyle {
  backgroundImage: string;
  backgroundPosition: string;
  backgroundSize: string;
  width: number;
  height: number;
}

/**
 * Computes crisp CSS sprite-sheet styles for rendering a PoE 1 oil vial or PoE 2 distilled emotion bottle
 * at `displayPx x displayPx` using the versioned/CDN-resolved `oils` sprite sheet.
 */
export function resolveAnointOilCssStyle(
  manifest: TreeNodeSpriteManifest | null,
  reagentId: string,
  displayPx = 18,
): OilSpriteCssStyle | null {
  if (!manifest?.oilSheetSize) return null;
  const key = resolveAnointOilArtKey(manifest, reagentId);
  if (!key) return null;
  const rect = manifest.oilArt?.[key];
  if (!rect) return null;
  const sheetRel = manifest.sheets[rect.s];
  if (!sheetRel) return null;
  const url = resolveVersionedDataUrl('/data', sheetRel, getDataManifest());
  const scaleX = displayPx / rect.w;
  const scaleY = displayPx / rect.h;
  return {
    backgroundImage: `url("${url}")`,
    backgroundPosition: `-${(rect.x * scaleX).toFixed(2)}px -${(rect.y * scaleY).toFixed(2)}px`,
    backgroundSize: `${(manifest.oilSheetSize.w * scaleX).toFixed(2)}px ${(manifest.oilSheetSize.h * scaleY).toFixed(2)}px`,
    width: displayPx,
    height: displayPx,
  };
}

/**
 * Computes crisp CSS sprite-sheet styles for rendering an official PoE 2 Timeless passive icon
 * (Kalguur / Abyssal notable, keystone, or Tribute node) at `displayPx x displayPx`, honoring
 * the shared CDN -> same-origin fallback image cache.
 */
export function resolveTimelessIconCssStyle(
  manifest: TreeNodeSpriteManifest | null,
  iconKey: string | undefined,
  displayPx = 28,
  inactive = false,
  onSheetReady?: () => void,
): OilSpriteCssStyle | null {
  if (!manifest?.timelessSheetSize || !iconKey) return null;
  const rect = inactive
    ? manifest.timelessInactiveIcons?.[iconKey] ?? manifest.timelessActiveIcons?.[iconKey]
    : manifest.timelessActiveIcons?.[iconKey] ?? manifest.timelessInactiveIcons?.[iconKey];
  if (!rect) return null;
  const sheetRel = manifest.sheets[rect.s];
  if (!sheetRel) return null;
  const dataManifest = getDataManifest();
  const rawUrl = `/data/${sheetRel}`;
  const loaded = typeof Image !== 'undefined' ? getCachedArtImage(rawUrl, onSheetReady) : null;
  const resolvedLoadedSrc = loaded?.currentSrc || loaded?.src;
  const sameOriginUrl = resolveSameOriginDataUrl('/data', sheetRel, dataManifest);
  const primaryUrl = resolveVersionedDataUrl('/data', sheetRel, dataManifest);
  const backgroundImage = resolvedLoadedSrc
    ? `url("${resolvedLoadedSrc}")`
    : onSheetReady && typeof Image !== 'undefined'
      ? `url("${primaryUrl}")`
      : primaryUrl !== sameOriginUrl
        ? `url("${primaryUrl}"), url("${sameOriginUrl}")`
        : `url("${sameOriginUrl}")`;
  const scaleX = displayPx / rect.w;
  const scaleY = displayPx / rect.h;
  return {
    backgroundImage,
    backgroundPosition: `-${(rect.x * scaleX).toFixed(2)}px -${(rect.y * scaleY).toFixed(2)}px`,
    backgroundSize: `${(manifest.timelessSheetSize.w * scaleX).toFixed(2)}px ${(manifest.timelessSheetSize.h * scaleY).toFixed(2)}px`,
    width: displayPx,
    height: displayPx,
  };
}

/** Test-only helper to reset in-memory manifest cache. */
export function __resetTreeNodeSpritesCacheForTest(): void {
  clearCircularSpriteCache();
  manifestCache.clear();
  manifestPromises.clear();
}

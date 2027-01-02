import type { Item, Locale } from '@webpob/core';
import type { TimelessNodeAnnotation } from '../timelessNodeTooltipTypes';

/** Visual faction theme for PoE 2 Timeless Jewels (Undying Hate = Abyss, Heroic Tragedy = Kalguur). */
export type Poe2TimelessVisualTheme = 'abyss' | 'kalguur';

const UNDYING_HATE_RE = /^(?:Undying Hate|不朽之恨|不朽恨意)$/i;
const HEROIC_TRAGEDY_RE = /^(?:Heroic Tragedy|英雄的悲歌|英雄悲剧|英雄悲劇|英勇悲剧|英勇的悲劇)$/i;

/** Resolves the PoE 2 visual theme (`abyss` / `kalguur`) from a jewel type or localized name. */
export function resolvePoe2TimelessVisualTheme(
  jewelTypeOrName?: string | null,
  extraLines?: string,
): Poe2TimelessVisualTheme | null {
  const name = (jewelTypeOrName ?? '').trim();
  if (name) {
    if (UNDYING_HATE_RE.test(name)) return 'abyss';
    if (HEROIC_TRAGEDY_RE.test(name)) return 'kalguur';
  }
  if (extraLines) {
    if (/(?:Glorifying the defilement of \d+ souls|Honouring \d+ souls desecrated|Conquered by the Abyss|被深渊抑制|被深淵抑制)/i.test(extraLines)) {
      return 'abyss';
    }
    if (/(?:Remembrancing \d+ songworthy deeds|Conquered by the Kalguur|被卡古兰抑制|被卡爾葛抑制)/i.test(extraLines)) {
      return 'kalguur';
    }
  }
  return null;
}

/** Computes live allocated Tribute from active PoE 2 Undying Hate annotations (mirrors in-game top-right Tribute counter). */
export function computePoe2AllocatedTribute(
  annotations: ReadonlyMap<number, TimelessNodeAnnotation>,
  allocatedNodeIds: ReadonlySet<number>,
): { active: boolean; total: number } {
  let hasAbyss = false;
  let flatTribute = 0;
  let incTribute = 0;

  for (const [nodeId, ann] of annotations) {
    if (ann.jewelType !== 'Undying Hate') continue;
    hasAbyss = true;
    if (!allocatedNodeIds.has(nodeId)) continue;
    for (const stat of ann.stats) {
      const addMatch = stat.match(/^\+(\d+)\s+to\s+Tribute$/i);
      if (addMatch) {
        flatTribute += Number(addMatch[1]);
        continue;
      }
      const incMatch = stat.match(/^(\d+)%\s+(increased|reduced)\s+Tribute$/i);
      if (incMatch) {
        const amount = Number(incMatch[1]);
        incTribute += incMatch[2]!.toLowerCase() === 'reduced' ? -amount : amount;
      }
    }
  }

  if (!hasAbyss) return { active: false, total: 0 };
  const total = Math.max(0, Math.floor(flatTribute * (1 + incTribute / 100)));
  return { active: true, total };
}

export interface TimelessTooltipThemeTokens {
  cardBorder: string;
  badge: string;
  pendingBadge: string;
  title: string;
  statText: string;
  summaryBox: string;
  button: string;
  desecratedLine: string;
  addedBox: string;
  addedTitle: string;
  addedStat: string;
}

const ABYSS_TOOLTIP_TOKENS: TimelessTooltipThemeTokens = {
  cardBorder: 'border-lime-400/55',
  badge: 'border-lime-400/50 bg-emerald-950/70 text-lime-200',
  pendingBadge: 'border-dashed border-lime-400/70 bg-emerald-950/60 text-lime-200',
  title: 'text-lime-200',
  statText: 'text-lime-100',
  summaryBox: 'border-lime-400/40 bg-[#0b1610]/90 text-slate-200',
  button: 'mt-1 w-full rounded border border-lime-400/50 bg-emerald-500/20 px-2 py-2 font-semibold text-lime-100 hover:bg-emerald-500/35',
  desecratedLine: 'text-emerald-300',
  addedBox: 'border-lime-400/45 bg-emerald-950/45',
  addedTitle: 'text-lime-300',
  addedStat: 'text-lime-100',
};

const KALGUUR_TOOLTIP_TOKENS: TimelessTooltipThemeTokens = {
  cardBorder: 'border-sky-400/55',
  badge: 'border-sky-400/50 bg-sky-950/70 text-sky-200',
  pendingBadge: 'border-dashed border-sky-400/70 bg-sky-950/60 text-sky-200',
  title: 'text-sky-200',
  statText: 'text-sky-100',
  summaryBox: 'border-sky-400/40 bg-[#0b1420]/90 text-slate-200',
  button: 'mt-1 w-full rounded border border-sky-400/50 bg-sky-500/20 px-2 py-2 font-semibold text-sky-100 hover:bg-sky-500/35',
  desecratedLine: 'text-sky-200',
  addedBox: 'border-sky-400/45 bg-sky-950/45',
  addedTitle: 'text-sky-300',
  addedStat: 'text-sky-100',
};

const LEGION_TOOLTIP_TOKENS: TimelessTooltipThemeTokens = {
  cardBorder: 'border-purple-400/60',
  badge: 'border-purple-400/50 bg-purple-500/20 text-purple-200',
  pendingBadge: 'border-dashed border-purple-400/70 bg-purple-500/15 text-purple-200',
  title: 'text-purple-200',
  statText: 'text-purple-200',
  summaryBox: 'border-purple-400/40 bg-purple-950/30 text-slate-200',
  button: 'mt-1 w-full rounded border border-purple-400/50 bg-purple-500/20 px-2 py-2 font-semibold text-purple-100 hover:bg-purple-500/35',
  desecratedLine: 'text-purple-200',
  addedBox: 'border-amber-400/45 bg-amber-500/12',
  addedTitle: 'text-amber-300',
  addedStat: 'text-amber-100',
};

export function getTimelessTooltipTokens(theme: Poe2TimelessVisualTheme | null): TimelessTooltipThemeTokens {
  if (theme === 'abyss') return ABYSS_TOOLTIP_TOKENS;
  if (theme === 'kalguur') return KALGUUR_TOOLTIP_TOKENS;
  return LEGION_TOOLTIP_TOKENS;
}

/** Rarity-authentic text color class for socketed jewel titles in tree tooltips. */
export function getSocketedJewelTitleClass(rarity: Item['rarity']): string {
  switch (rarity) {
    case 'UNIQUE':
      return 'text-[#e89149]';
    case 'RARE':
      return 'text-amber-300';
    case 'MAGIC':
      return 'text-sky-300';
    default:
      return 'text-zinc-200';
  }
}

/**
 * Strips equipment-local phrasing (`该装备的` / `該裝備的`) from localized PoE 2 passive stat lines,
 * including Traditional Chinese templates where it follows a numeric phrase (`增加 9% 該裝備的能量護盾`).
 */
export function stripPoe2PassiveEquipmentWording(line: string, locale: Locale): string {
  if (locale === 'en') return line;
  const cleaned = locale === 'zh-TW'
    ? line.replace(/該裝備的/g, '')
    : line.replace(/该装备的/g, '');
  return cleaned.replace(/\s{2,}/g, ' ').trim();
}

/** Extracts localized radius/limit metadata lines for PoE 2 socketed Timeless Jewel tooltips. */
export function getPoe2TimelessSocketMetadataLines(
  theme: Poe2TimelessVisualTheme | null,
  locale: Locale,
): string[] {
  if (!theme) return [];
  if (locale === 'zh-CN') return ['仅限: 1 史实', '范围: 极大'];
  if (locale === 'zh-TW') return ['僅限: 1 歷史', '範圍: 極大'];
  return ['Limited to: 1 Historic', 'Radius: Very Large'];
}

/**
 * Draws the in-game-inspired PoE 2 Timeless Jewel radius ring:
 * - Abyss (Undying Hate): crisp luminous yellow-green multi-layered rune ring with crystal-clear interior;
 *   switches to metallic silver-white highlight when hovering the jewel socket (matching in-game behavior).
 * - Kalguur (Heroic Tragedy): refined arcane ice-blue multi-layered ring; silver-ice highlight on socket hover.
 */
export function drawPoe2TimelessRadiusRing(
  ctx: CanvasRenderingContext2D,
  params: {
    centerX: number;
    centerY: number;
    outerRadius: number;
    theme: Poe2TimelessVisualTheme;
    socketHovered: boolean;
    emphasized: boolean;
    zoom: number;
    isOfficialFull: boolean;
    interacting: boolean;
  },
): void {
  const { centerX, centerY, outerRadius, theme, socketHovered, emphasized, zoom, isOfficialFull, interacting } = params;
  const invZoom = 1 / zoom;
  const worldScale = isOfficialFull ? 1 : 0.16;
  const bandW = Math.max(22 * worldScale, (emphasized ? 5.2 : 3.8) * invZoom);

  ctx.save();

  if (socketHovered) {
    // In-game behavior: hovering the socket turns the Abyssal/Kalguuran ring into a bright silver-white boundary ring.
    ctx.beginPath();
    ctx.arc(centerX, centerY, outerRadius, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.24)';
    ctx.lineWidth = bandW * 2.2;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(centerX, centerY, outerRadius, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(241, 245, 249, 0.92)';
    ctx.lineWidth = bandW;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(centerX, centerY, outerRadius - bandW * 0.48, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.85)';
    ctx.lineWidth = Math.max(5 * worldScale, 1.2 * invZoom);
    ctx.setLineDash([Math.max(26 * worldScale, 7 * invZoom), Math.max(16 * worldScale, 4.5 * invZoom)]);
    ctx.stroke();
    ctx.restore();
    return;
  }

  const isAbyss = theme === 'abyss';
  const rimGlow = isAbyss ? 'rgba(132, 204, 22, 0.22)' : 'rgba(56, 189, 248, 0.20)';
  const deepBand = isAbyss ? 'rgba(63, 98, 18, 0.86)' : 'rgba(12, 74, 110, 0.82)';
  const runeTicks = isAbyss ? 'rgba(217, 249, 157, 0.88)' : 'rgba(186, 230, 253, 0.84)';
  const outerRim = isAbyss ? 'rgba(163, 230, 53, 0.92)' : 'rgba(56, 189, 248, 0.90)';
  const innerRim = isAbyss ? 'rgba(190, 242, 100, 0.72)' : 'rgba(125, 211, 252, 0.70)';

  // Subtle narrow inner edge vignette right next to the rim — interior stays crisp & clear (no murky full-disc wash).
  if (!interacting) {
    const grad = ctx.createRadialGradient(
      centerX,
      centerY,
      Math.max(0, outerRadius - bandW * 4.5),
      centerX,
      centerY,
      outerRadius + bandW * 1.4,
    );
    grad.addColorStop(0, 'rgba(0, 0, 0, 0)');
    grad.addColorStop(0.72, rimGlow);
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.beginPath();
    ctx.arc(centerX, centerY, outerRadius + bandW * 1.4, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();
  }

  // Soft outer aura stroke
  ctx.beginPath();
  ctx.arc(centerX, centerY, outerRadius, 0, Math.PI * 2);
  ctx.strokeStyle = rimGlow;
  ctx.lineWidth = bandW * 2.4;
  ctx.stroke();

  // Thick textured base ring band
  ctx.beginPath();
  ctx.arc(centerX, centerY, outerRadius, 0, Math.PI * 2);
  ctx.strokeStyle = deepBand;
  ctx.lineWidth = bandW;
  ctx.stroke();

  // Corrupted/runic broken segments embedded along the ring band
  ctx.beginPath();
  ctx.arc(centerX, centerY, outerRadius, 0, Math.PI * 2);
  ctx.strokeStyle = runeTicks;
  ctx.lineWidth = bandW * 0.56;
  ctx.setLineDash([
    Math.max(38 * worldScale, 9 * invZoom),
    Math.max(22 * worldScale, 5.5 * invZoom),
    Math.max(14 * worldScale, 3.5 * invZoom),
    Math.max(26 * worldScale, 6.5 * invZoom),
  ]);
  ctx.stroke();
  ctx.setLineDash([]);

  // Crisp bright outer & inner metallic rims
  const rimWidth = Math.max(5.5 * worldScale, 1.3 * invZoom);
  ctx.beginPath();
  ctx.arc(centerX, centerY, outerRadius + bandW * 0.45, 0, Math.PI * 2);
  ctx.strokeStyle = outerRim;
  ctx.lineWidth = rimWidth;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(centerX, centerY, outerRadius - bandW * 0.45, 0, Math.PI * 2);
  ctx.strokeStyle = innerRim;
  ctx.lineWidth = rimWidth * 0.85;
  ctx.stroke();

  ctx.restore();
}

/**
 * Draws the luminous Abyssal/Kalguuran arcane magic circle behind a socketed PoE 2 Timeless Jewel
 * (mirrors the concentric emerald-lime rune aura around Undying Hate in-game).
 */
export function drawPoe2TimelessSocketAura(
  ctx: CanvasRenderingContext2D,
  params: {
    x: number;
    y: number;
    nodeRadius: number;
    theme: Poe2TimelessVisualTheme;
    invZoom: number;
    interacting: boolean;
  },
): void {
  const { x, y, nodeRadius, theme, invZoom, interacting } = params;
  const isAbyss = theme === 'abyss';
  const outerR = nodeRadius * 3.15;
  const midR = nodeRadius * 2.25;
  const innerR = nodeRadius * 1.58;

  ctx.save();

  // Ethereal radial mist behind the socket
  const mist = ctx.createRadialGradient(x, y, nodeRadius * 0.4, x, y, outerR * 1.25);
  if (isAbyss) {
    mist.addColorStop(0, 'rgba(163, 230, 53, 0.50)');
    mist.addColorStop(0.45, 'rgba(16, 185, 129, 0.30)');
    mist.addColorStop(0.78, 'rgba(6, 78, 59, 0.14)');
    mist.addColorStop(1, 'rgba(0, 0, 0, 0)');
  } else {
    mist.addColorStop(0, 'rgba(125, 211, 252, 0.44)');
    mist.addColorStop(0.5, 'rgba(14, 165, 233, 0.24)');
    mist.addColorStop(0.8, 'rgba(12, 74, 110, 0.12)');
    mist.addColorStop(1, 'rgba(0, 0, 0, 0)');
  }
  ctx.beginPath();
  ctx.arc(x, y, outerR * 1.25, 0, Math.PI * 2);
  ctx.fillStyle = mist;
  ctx.fill();

  if (!interacting) {
    // Soft glowing halo under the arcane rune bands
    ctx.beginPath();
    ctx.arc(x, y, outerR * 0.96, 0, Math.PI * 2);
    ctx.strokeStyle = isAbyss ? 'rgba(52, 211, 153, 0.24)' : 'rgba(56, 189, 248, 0.22)';
    ctx.lineWidth = Math.max(nodeRadius * 0.65, 5 * invZoom);
    ctx.stroke();

    // Outer arcane glyph ring (broken rune arcs)
    ctx.beginPath();
    ctx.arc(x, y, outerR, 0, Math.PI * 2);
    ctx.strokeStyle = isAbyss ? 'rgba(163, 230, 53, 0.66)' : 'rgba(125, 211, 252, 0.62)';
    ctx.lineWidth = Math.max(nodeRadius * 0.20, 1.8 * invZoom);
    ctx.setLineDash([nodeRadius * 0.72, nodeRadius * 0.26, nodeRadius * 0.22, nodeRadius * 0.22]);
    ctx.stroke();

    // Middle concentric arcane sigil band
    ctx.beginPath();
    ctx.arc(x, y, midR, 0, Math.PI * 2);
    ctx.strokeStyle = isAbyss ? 'rgba(74, 222, 128, 0.56)' : 'rgba(56, 189, 248, 0.54)';
    ctx.lineWidth = Math.max(nodeRadius * 0.14, 1.4 * invZoom);
    ctx.setLineDash([nodeRadius * 0.45, nodeRadius * 0.22, nodeRadius * 0.16, nodeRadius * 0.18]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Crisp luminous inner halo right around the socket frame
  ctx.beginPath();
  ctx.arc(x, y, innerR, 0, Math.PI * 2);
  ctx.strokeStyle = isAbyss ? 'rgba(217, 249, 157, 0.88)' : 'rgba(186, 230, 253, 0.85)';
  ctx.lineWidth = Math.max(nodeRadius * 0.14, 1.6 * invZoom);
  ctx.stroke();

  ctx.restore();
}

/**
 * Draws subtle in-game-aligned Abyssal/Kalguuran aura behind or around a conquered passive node
 * without burying official Abyssal thorny frames and rune icons under heavy purple overlays.
 */
export const POE2_TIMELESS_MARKER_COLORS = {
  abyss: {
    pending: 'rgba(163, 230, 53, 0.78)',
    converted: 'rgba(163, 230, 53, 0.92)',
    additiveAllocated: 'rgba(163, 230, 53, 0.85)',
    additiveUnallocated: 'rgba(74, 222, 128, 0.48)',
  },
  kalguur: {
    pending: 'rgba(56, 189, 248, 0.78)',
    converted: 'rgba(56, 189, 248, 0.92)',
    additiveAllocated: 'rgba(56, 189, 248, 0.85)',
    additiveUnallocated: 'rgba(56, 189, 248, 0.48)',
  },
} as const;

export function drawPoe2TimelessNodeGlow(
  ctx: CanvasRenderingContext2D,
  params: {
    x: number;
    y: number;
    visualRadius: number;
    theme: Poe2TimelessVisualTheme;
    isAllocated: boolean;
    isKeystone: boolean;
    mode: TimelessNodeAnnotation['mode'];
    hasSpriteFrame?: boolean;
    invZoom: number;
    interacting: boolean;
  },
): void {
  const { x, y, visualRadius, theme, isAllocated, isKeystone, mode, hasSpriteFrame = true, invZoom, interacting } = params;
  const isAbyss = theme === 'abyss';
  const palette = POE2_TIMELESS_MARKER_COLORS[theme];

  ctx.save();
  if (mode === 'conquered_pending') {
    ctx.beginPath();
    ctx.arc(x, y, visualRadius + Math.max(8, 2.5 * invZoom), 0, Math.PI * 2);
    ctx.strokeStyle = palette.pending;
    ctx.lineWidth = Math.max(3, 1.5 * invZoom);
    ctx.setLineDash([4 * invZoom, 2.5 * invZoom]);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (mode === 'add') {
    // Attribute travel node gaining +3 Tribute: subtle emerald/lime ring without covering attribute icon.
    ctx.beginPath();
    ctx.arc(x, y, visualRadius + Math.max(6, 2 * invZoom), 0, Math.PI * 2);
    ctx.strokeStyle = isAllocated ? palette.additiveAllocated : palette.additiveUnallocated;
    ctx.lineWidth = Math.max(3, 1.4 * invZoom);
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Replaced Abyssal / Kalguuran node:
  // Allocated nodes and conquered keystones radiate a soft yellow-green (or arcane ice-blue) glow.
  if (isAllocated || isKeystone) {
    const glowR = visualRadius * (isKeystone ? 1.58 : 1.42);
    if (!interacting) {
      const grad = ctx.createRadialGradient(x, y, visualRadius * 0.45, x, y, glowR);
      if (isAbyss) {
        grad.addColorStop(0, isAllocated ? 'rgba(190, 242, 100, 0.42)' : 'rgba(163, 230, 53, 0.24)');
        grad.addColorStop(0.65, isAllocated ? 'rgba(101, 163, 13, 0.20)' : 'rgba(63, 98, 18, 0.10)');
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      } else {
        grad.addColorStop(0, isAllocated ? 'rgba(125, 211, 252, 0.40)' : 'rgba(56, 189, 248, 0.22)');
        grad.addColorStop(0.65, isAllocated ? 'rgba(14, 165, 233, 0.18)' : 'rgba(12, 74, 110, 0.10)');
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      }
      ctx.beginPath();
      ctx.arc(x, y, glowR, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
    }
    if (isKeystone && hasSpriteFrame) {
      // Ornate subtle Abyssal/Kalguuran rim around conquered Keystone frame (matches Sacrifice of Flesh in-game).
      ctx.beginPath();
      ctx.arc(x, y, visualRadius * 0.92, 0, Math.PI * 2);
      ctx.strokeStyle = isAbyss
        ? (isAllocated ? 'rgba(190, 242, 100, 0.85)' : 'rgba(163, 230, 53, 0.58)')
        : (isAllocated ? 'rgba(125, 211, 252, 0.85)' : 'rgba(56, 189, 248, 0.58)');
      ctx.lineWidth = Math.max(4, 1.6 * invZoom);
      ctx.stroke();
    }
  }
  if (!hasSpriteFrame) {
    // Fallback vector mode (before sprite sheets finish loading): preserve clear faction-colored outer marker.
    ctx.beginPath();
    ctx.arc(x, y, visualRadius + Math.max(8, 2.5 * invZoom), 0, Math.PI * 2);
    ctx.strokeStyle = palette.converted;
    ctx.lineWidth = Math.max(3, 1.6 * invZoom);
    ctx.stroke();
  }
  ctx.restore();
}

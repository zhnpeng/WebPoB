import { describe, expect, it, vi } from 'vitest';
import type { TimelessNodeAnnotation } from '../timelessNodeTooltipTypes';
import {
  computePoe2AllocatedTribute,
  drawPoe2TimelessNodeGlow,
  drawPoe2TimelessRadiusRing,
  drawPoe2TimelessSocketAura,
  getPoe2TimelessSocketMetadataLines,
  getSocketedJewelTitleClass,
  getTimelessTooltipTokens,
  POE2_TIMELESS_MARKER_COLORS,
  resolvePoe2TimelessVisualTheme,
  stripPoe2PassiveEquipmentWording,
} from './poe2TimelessVisuals';

function mockCanvas2d() {
  const strokes: Array<{ style: string; dash: number[]; width: number }> = [];
  const fills: Array<{ style: unknown }> = [];
  let dash: number[] = [];
  const stack: Array<{ strokeStyle: string; fillStyle: unknown; lineWidth: number; dash: number[] }> = [];
  const ctx = {
    strokeStyle: '',
    fillStyle: '' as unknown,
    lineWidth: 1,
    save() {
      stack.push({
        strokeStyle: this.strokeStyle,
        fillStyle: this.fillStyle,
        lineWidth: this.lineWidth,
        dash: [...dash],
      });
    },
    restore() {
      const prev = stack.pop();
      if (!prev) return;
      this.strokeStyle = prev.strokeStyle;
      this.fillStyle = prev.fillStyle;
      this.lineWidth = prev.lineWidth;
      dash = prev.dash;
    },
    setLineDash(next: number[]) {
      dash = [...next];
    },
    beginPath: vi.fn(),
    arc: vi.fn(),
    stroke() {
      strokes.push({ style: this.strokeStyle, dash: [...dash], width: this.lineWidth });
    },
    fill() {
      fills.push({ style: this.fillStyle });
    },
    createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, strokes, fills };
}

function makeAnn(partial: Partial<TimelessNodeAnnotation>): TimelessNodeAnnotation {
  return {
    jewelNodeId: 100,
    jewelName: 'Undying Hate',
    jewelType: 'Undying Hate',
    conqueror: 'Amanamu',
    seed: 18850,
    mode: 'replace',
    stats: [],
    ...partial,
  };
}

describe('PoE 2 Timeless Visuals & Tribute HUD', () => {
  it('resolves Abyss and Kalguur visual themes from EN/CN/TW names and explicit lines', () => {
    for (const name of ['Undying Hate', '不朽之恨', '不朽恨意']) {
      expect(resolvePoe2TimelessVisualTheme(name), name).toBe('abyss');
    }
    for (const name of ['Heroic Tragedy', '英雄的悲歌', '英雄悲剧', '英雄悲劇']) {
      expect(resolvePoe2TimelessVisualTheme(name), name).toBe('kalguur');
    }
    expect(resolvePoe2TimelessVisualTheme('', 'Glorifying the defilement of 18850 souls in tribute to Amanamu')).toBe('abyss');
    expect(resolvePoe2TimelessVisualTheme('', '范围内的天赋被深渊抑制')).toBe('abyss');
    expect(resolvePoe2TimelessVisualTheme('', 'Remembrancing 2500 songworthy deeds by the line of Medved')).toBe('kalguur');
    expect(resolvePoe2TimelessVisualTheme('From Nothing', 'Passives in Radius of Chaos Inoculation')).toBeNull();
  });

  it('computes live allocated Tribute across attribute smalls, replaced smalls, desecrated bonuses, and % increased Tribute', () => {
    expect(computePoe2AllocatedTribute(new Map(), new Set([1]))).toEqual({ active: false, total: 0 });

    const kalguurOnly = new Map<number, TimelessNodeAnnotation>([
      [10, makeAnn({ jewelName: 'Heroic Tragedy', jewelType: 'Heroic Tragedy', stats: ['+5 to Strength'] })],
    ]);
    expect(computePoe2AllocatedTribute(kalguurOnly, new Set([10]))).toEqual({ active: false, total: 0 });

    const abyssMap = new Map<number, TimelessNodeAnnotation>([
      [1, makeAnn({ mode: 'add', stats: ['+3 to Tribute'] })],
      [2, makeAnn({ mode: 'add', stats: ['+3 to Tribute', '+4 to Tribute'] })],
      [3, makeAnn({ mode: 'replace', stats: ['+5 to Tribute'] })],
      [4, makeAnn({ mode: 'replace', stats: ['+5 to Tribute'] })],
      [5, makeAnn({ mode: 'replace', stats: ['20% increased Tribute'] })],
      [6, makeAnn({ mode: 'replace', stats: ['+5 to Tribute'] })], // unallocated
    ]);

    expect(computePoe2AllocatedTribute(abyssMap, new Set())).toEqual({ active: true, total: 0 });
    // Allocated 1 (+3) + 3 (+5) + 4 (+5) = 13; + 2 (+7) = 20; with Disciple of Darkness (+20%) => floor(20 * 1.2) = 24
    expect(computePoe2AllocatedTribute(abyssMap, new Set([1, 3, 4]))).toEqual({ active: true, total: 13 });
    expect(computePoe2AllocatedTribute(abyssMap, new Set([1, 2, 3, 4, 5]))).toEqual({ active: true, total: 24 });
    // Non-multiple floor check: 13 * 1.2 = 15.6 -> 15
    expect(computePoe2AllocatedTribute(abyssMap, new Set([1, 3, 4, 5]))).toEqual({ active: true, total: 15 });
  });

  it('returns faction tooltip tokens, rarity title classes, and trilingual historic metadata lines', () => {
    expect(getTimelessTooltipTokens('abyss').cardBorder).toContain('lime');
    expect(getTimelessTooltipTokens('kalguur').cardBorder).toContain('sky');
    expect(getTimelessTooltipTokens(null).cardBorder).toContain('purple');

    expect(getSocketedJewelTitleClass('UNIQUE')).toBe('text-[#e89149]');
    expect(getSocketedJewelTitleClass('RARE')).toBe('text-amber-300');
    expect(getSocketedJewelTitleClass('MAGIC')).toBe('text-sky-300');
    expect(getSocketedJewelTitleClass('NORMAL')).toBe('text-zinc-200');

    expect(getPoe2TimelessSocketMetadataLines('abyss', 'zh-CN')).toEqual(['仅限: 1 史实', '范围: 极大']);
    expect(getPoe2TimelessSocketMetadataLines('kalguur', 'zh-TW')).toEqual(['僅限: 1 歷史', '範圍: 極大']);
    expect(getPoe2TimelessSocketMetadataLines('abyss', 'en')).toEqual(['Limited to: 1 Historic', 'Radius: Very Large']);
    expect(getPoe2TimelessSocketMetadataLines(null, 'zh-CN')).toEqual([]);

    expect(stripPoe2PassiveEquipmentWording('该装备的护甲提高 85%', 'zh-CN')).toBe('护甲提高 85%');
    expect(stripPoe2PassiveEquipmentWording('該裝備的護甲提高 85%', 'zh-TW')).toBe('護甲提高 85%');
    expect(stripPoe2PassiveEquipmentWording('增加 9% 該裝備的能量護盾', 'zh-TW')).toBe('增加 9% 能量護盾');
    expect(stripPoe2PassiveEquipmentWording('85% increased Armour', 'en')).toBe('85% increased Armour');
  });

  it('draws Abyss yellow-green radius ring by default and silver-white highlight when hovering socket', () => {
    const def = mockCanvas2d();
    drawPoe2TimelessRadiusRing(def.ctx, {
      centerX: 0,
      centerY: 0,
      outerRadius: 1850,
      theme: 'abyss',
      socketHovered: false,
      emphasized: false,
      zoom: 0.2,
      isOfficialFull: true,
      interacting: false,
    });
    expect(def.strokes.some(s => s.style.includes('163, 230, 53'))).toBe(true);
    expect(def.strokes.some(s => s.dash.length > 0)).toBe(true);

    const hovered = mockCanvas2d();
    drawPoe2TimelessRadiusRing(hovered.ctx, {
      centerX: 0,
      centerY: 0,
      outerRadius: 1850,
      theme: 'abyss',
      socketHovered: true,
      emphasized: true,
      zoom: 0.2,
      isOfficialFull: true,
      interacting: false,
    });
    expect(hovered.strokes.some(s => s.style === 'rgba(241, 245, 249, 0.92)')).toBe(true);
    expect(hovered.strokes.some(s => s.style.includes('163, 230, 53'))).toBe(false);
  });

  it('draws socket magic circle aura and mode-specific node glows cleanly across sprite and vector fallback modes', () => {
    const aura = mockCanvas2d();
    drawPoe2TimelessSocketAura(aura.ctx, {
      x: 10,
      y: 20,
      nodeRadius: 56,
      theme: 'abyss',
      invZoom: 5,
      interacting: false,
    });
    expect(aura.fills.length).toBe(1);
    expect(aura.strokes.length).toBe(4);

    const spriteReplaced = mockCanvas2d();
    drawPoe2TimelessNodeGlow(spriteReplaced.ctx, {
      x: 0,
      y: 0,
      visualRadius: 60,
      theme: 'abyss',
      isAllocated: false,
      isKeystone: false,
      mode: 'replace',
      hasSpriteFrame: true,
      invZoom: 5,
      interacting: false,
    });
    expect(spriteReplaced.strokes).toEqual([]);

    const vectorFallbackReplaced = mockCanvas2d();
    drawPoe2TimelessNodeGlow(vectorFallbackReplaced.ctx, {
      x: 0,
      y: 0,
      visualRadius: 60,
      theme: 'abyss',
      isAllocated: false,
      isKeystone: false,
      mode: 'replace',
      hasSpriteFrame: false,
      invZoom: 5,
      interacting: false,
    });
    expect(vectorFallbackReplaced.strokes.map(s => s.style)).toEqual([POE2_TIMELESS_MARKER_COLORS.abyss.converted]);

    const pending = mockCanvas2d();
    drawPoe2TimelessNodeGlow(pending.ctx, {
      x: 0,
      y: 0,
      visualRadius: 60,
      theme: 'kalguur',
      isAllocated: false,
      isKeystone: false,
      mode: 'conquered_pending',
      invZoom: 5,
      interacting: false,
    });
    expect(pending.strokes[0]?.style).toBe(POE2_TIMELESS_MARKER_COLORS.kalguur.pending);
    expect(pending.strokes[0]?.dash.length).toBeGreaterThan(0);
  });
});

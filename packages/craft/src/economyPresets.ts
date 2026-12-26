import type { CraftEconomyPreset, CraftEconomyPresetId } from './types.js';
import { DEFAULT_CRAFT_PRICES, type CraftPriceTable } from './solver.js';

export const CRAFT_ECONOMY_PRESETS: readonly CraftEconomyPreset[] = [
  {
    id: 'mid_league',
    labelEn: 'Mid-League Trade (Default)',
    labelZh: '赛季中交易（默认）',
    labelZhTw: '賽季中交易（預設）',
    descEn: 'Balanced mid-league trade ratios (1 Div ≈ 120 Ex).',
    descZh: '赛季中期均衡物价（1 神圣 ≈ 120 崇高）。',
    descZhTw: '賽季中期均衡物價（1 神聖 ≈ 120 崇高）。',
    divineToExalt: 120,
    whiteBaseCost: 1,
    fracturedBaseCost: 160,
    materialMultipliers: {},
    materialOverrides: {},
  },
  {
    id: 'league_start',
    labelEn: 'League Start',
    labelZh: '开荒前期',
    labelZhTw: '拓荒前期',
    descEn: 'Lower Div:Ex ratio (1 Div ≈ 45 Ex) with cheaper low-tier orbs and scarcer endgame omens.',
    descZh: '开荒期低神圣汇率（1 神圣 ≈ 45 崇高），基础通货充足、高阶预兆相对偏贵。',
    descZhTw: '拓荒期低神聖匯率（1 神聖 ≈ 45 崇高），基礎通貨充足、高階預兆相對偏貴。',
    divineToExalt: 45,
    whiteBaseCost: 2,
    fracturedBaseCost: 75,
    materialMultipliers: {},
    materialOverrides: {
      DivineOrb: 45,
      ChaosOrb: 1.5,
      PerfectExaltedOrb: 20,
      PerfectChaosOrb: 25,
      FracturingOrb: 95,
      OmenofWhittling: 80,
      OmenofSinistralErasure: 55,
      OmenofDextralErasure: 55,
      OmenofLight: 45,
      OmenofSanctification: 90,
      ArchitectsOrb: 65,
      VaalCultivationOrb: 50,
      HinekorasLock: 180,
    },
  },
  {
    id: 'cn_server',
    labelEn: 'CN Server Trade',
    labelZh: '国服交易参考',
    labelZhTw: '國服交易參考',
    descEn: 'Higher Exalt supply (1 Div ≈ 180 Ex) with elevated endgame Omen & Fracture pricing.',
    descZh: '崇高产出偏高（1 神圣 ≈ 180 崇高），终局预兆与破裂石相对昂贵。',
    descZhTw: '崇高產出偏高（1 神聖 ≈ 180 崇高），終局預兆與破裂石相對昂貴。',
    divineToExalt: 180,
    whiteBaseCost: 2,
    fracturedBaseCost: 260,
    materialMultipliers: {},
    materialOverrides: {
      DivineOrb: 180,
      ChaosOrb: 3,
      PerfectExaltedOrb: 55,
      PerfectChaosOrb: 68,
      FracturingOrb: 280,
      OmenofWhittling: 220,
      OmenofSinistralErasure: 145,
      OmenofDextralErasure: 145,
      OmenofSinistralAnnulment: 130,
      OmenofDextralAnnulment: 130,
      OmenofLight: 120,
      OmenofSanctification: 240,
      ArchitectsOrb: 180,
      VaalCultivationOrb: 135,
      HinekorasLock: 540,
    },
  },
  {
    id: 'ssf',
    labelEn: 'SSF (Self-Found Weighting)',
    labelZh: '独狼模式（自刷稀缺度）',
    labelZhTw: '獨狼模式（自刷稀缺度）',
    descEn: 'Values drops by farmability: common orbs cheap, rare Omens/Fractures heavily penalized.',
    descZh: '按自刷获取难度折算成本：常规通货极低、稀有预兆与破裂石高惩罚。',
    descZhTw: '依自刷取得難度折算成本：常規通貨極低、稀有預兆與破裂石高懲罰。',
    divineToExalt: 100,
    whiteBaseCost: 0.5,
    fracturedBaseCost: 900,
    materialMultipliers: {},
    materialOverrides: {
      DivineOrb: 100,
      ExaltedOrb: 0.5,
      ChaosOrb: 1,
      OrbofAlchemy: 0.2,
      FracturingOrb: 600,
      OmenofWhittling: 500,
      OmenofSinistralErasure: 400,
      OmenofDextralErasure: 400,
      OmenofLight: 350,
      OmenofSanctification: 600,
      HinekorasLock: 1500,
    },
  },
];

export function applyCraftEconomyPreset(presetId: CraftEconomyPresetId): CraftPriceTable {
  const preset = CRAFT_ECONOMY_PRESETS.find((p) => p.id === presetId) ?? CRAFT_ECONOMY_PRESETS[0]!;
  const materials: Record<string, number> = { ...DEFAULT_CRAFT_PRICES.materials };
  for (const [k, mult] of Object.entries(preset.materialMultipliers)) {
    if (typeof materials[k] === 'number' && Number.isFinite(mult) && mult >= 0) {
      materials[k] = Math.round(materials[k]! * mult * 100) / 100;
    }
  }
  for (const [k, val] of Object.entries(preset.materialOverrides)) {
    if (Number.isFinite(val) && val >= 0) materials[k] = val;
  }
  materials.DivineOrb = preset.divineToExalt;
  return {
    divineToExalt: preset.divineToExalt,
    whiteBaseCost: preset.whiteBaseCost,
    fracturedBaseCost: preset.fracturedBaseCost,
    materials,
  };
}

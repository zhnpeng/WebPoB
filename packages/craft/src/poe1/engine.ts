import type { Item } from '@webpob/core';
import type { CompactItemModEntry } from '@webpob/data';
import type { CraftRng, PoolProbabilityReport } from '../types.js';
import type {
  Poe1BlankItemOptions,
  Poe1CraftActionPayload,
  Poe1CraftDataContext,
  Poe1CraftExecutionResult,
  Poe1CraftingItemState,
  Poe1CraftValidationResult,
  Poe1PoolQueryOptions,
} from './types.js';

// Contract stubs — full implementation owned by Wave 3-B (`craft-w3-poe1-data-engine`).
export function buildPoe1CraftDataContext(): Poe1CraftDataContext | null {
  return null;
}

export function createBlankPoe1CraftingItem(
  baseName: string,
  _ctx: Poe1CraftDataContext,
  opts?: Poe1BlankItemOptions,
): Poe1CraftingItemState {
  return {
    id: `poe1_craft_${Date.now()}`,
    name: `Crafted ${baseName}`,
    baseName,
    itemClass: 'Ring',
    slotType: opts?.slotType ?? 'Any',
    itemLevel: opts?.itemLevel ?? 86,
    rarity: opts?.rarity ?? 'NORMAL',
    quality: 0,
    influences: opts?.influences ? [...opts.influences] : [],
    implicits: [],
    prefixes: [],
    suffixes: [],
  };
}

export function importCoreItemToPoe1Crafting(item: Item, ctx: Poe1CraftDataContext): Poe1CraftingItemState {
  return createBlankPoe1CraftingItem(item.baseName, ctx, {
    itemLevel: item.itemLevel ?? 86,
    rarity: item.rarity === 'MAGIC' || item.rarity === 'RARE' ? item.rarity : 'NORMAL',
    slotType: item.slotType,
  });
}

export function exportPoe1CraftingItemToCore(state: Poe1CraftingItemState): Item {
  return {
    id: state.id,
    name: state.name,
    baseName: state.baseName,
    rarity: state.rarity,
    slotType: state.slotType,
    itemLevel: state.itemLevel,
    quality: state.quality,
    implicits: [...state.implicits],
    explicits: [...state.prefixes, ...state.suffixes].flatMap((a) => a.enLines),
    ...(state.corrupted ? { corrupted: true } : {}),
  };
}

export function computePoe1PoolProbabilities(
  _state: Poe1CraftingItemState,
  _ctx: Poe1CraftDataContext,
  opts?: Poe1PoolQueryOptions,
): PoolProbabilityReport {
  return {
    pool: opts?.pool ?? 'item',
    totalWeight: 0,
    prefixWeight: 0,
    suffixWeight: 0,
    prefixProbability: 0,
    suffixProbability: 0,
    prefixGroups: [],
    suffixGroups: [],
  };
}

export function listPoe1BenchCrafts(_state: Poe1CraftingItemState, _ctx: Poe1CraftDataContext): CompactItemModEntry[] {
  return [];
}

export function validatePoe1CraftAction(
  _state: Poe1CraftingItemState,
  _action: Poe1CraftActionPayload,
  _ctx: Poe1CraftDataContext,
): Poe1CraftValidationResult {
  return { valid: false, reasonCode: 'not_implemented' };
}

export function applyPoe1CraftAction(
  state: Poe1CraftingItemState,
  action: Poe1CraftActionPayload,
  ctx: Poe1CraftDataContext,
  _rng: CraftRng = Math.random,
): Poe1CraftExecutionResult {
  const validation = validatePoe1CraftAction(state, action, ctx);
  return {
    ok: false,
    nextState: state,
    validation,
    logEn: validation.reasonEn ?? 'Action unavailable.',
    logZh: validation.reasonZh ?? '操作不可用。',
    logZhTw: validation.reasonZhTw ?? '操作不可用。',
    addedAffixes: [],
    removedAffixes: [],
    consumedMaterials: {},
  };
}

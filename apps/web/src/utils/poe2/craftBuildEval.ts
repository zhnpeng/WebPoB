import type { Build, EquipmentSlotId, Item, Locale, PassiveTreeData } from '@webpob/core';
import {
  computePoolProbabilities, exportCraftingItemToCore, getExistingModCategoryTags, getMaterialPriceEx,
  validateCraftAction, type CraftDataContext, type CraftedAffixInstance, type CraftedCoreItem,
  type CraftingItemState, type CraftPriceTable, type PoolProbabilityReport, type PoolQueryOptions,
  type RecombineInput,
} from '@webpob/craft';
import { getTreeForGame } from '@webpob/data';
import { calculateBatchInWorker } from '../../workers/calcWorkerClient';
import { addItemToBuild, normalizeActiveBuildSets, socketJewelInBuild } from '../itemBuildTransition';
import { isPoE2JewelItem, listPoe2JewelSocketEntries } from './poe2JewelSockets';

export function listAllocatedPoe2JewelSockets(build: Build, tree: PassiveTreeData, locale: Locale = 'en') {
  if (build.game !== 'poe2') return [];
  return listPoe2JewelSocketEntries(build, tree, locale)
    .filter(entry => entry.allocated)
    .map(({ nodeId, label, item }) => ({
      nodeId, label,
      currentItemName: (locale === 'zh-TW' ? item?.nameZhTw : locale === 'zh-CN' ? item?.nameZh : undefined)
        || item?.name || item?.baseName,
    }));
}

/** Return the original build if there is no eligible socket. Never replace a shared inventory entry. */
export function buildCraftComparisonBuild(
  baseline: Build, slot: EquipmentSlotId, coreItem: Item, jewelSocketNodeId?: number, tree?: PassiveTreeData,
): Build {
  let id = coreItem.id || 'craft-preview';
  while (baseline.items[id]) id += '_';
  const item = { ...coreItem, id };
  const itemClass = (coreItem as CraftedCoreItem).craftState?.itemClass;
  if (itemClass ? itemClass === 'Jewel' : isPoE2JewelItem(item)) {
    if (jewelSocketNodeId == null) return baseline;
    const data = tree ?? getTreeForGame('poe2', baseline.tree.treeVersion);
    if (!listAllocatedPoe2JewelSockets(baseline, data).some(s => s.nodeId === jewelSocketNodeId)) return baseline;
    const next = socketJewelInBuild(baseline, jewelSocketNodeId, item, data);
    return next.tree.socketedJewels?.[jewelSocketNodeId] === id ? normalizeActiveBuildSets(next) : baseline;
  }
  return normalizeActiveBuildSets(addItemToBuild(baseline, { ...item, slotType: slot }, slot));
}

export interface CraftBuildDelta {
  dpsDelta: number;
  dpsDeltaPct: number;
  ehpDelta: number;
  ehpDeltaPct: number;
}

export interface CraftEndgameBuildDeltaContext {
  baseline: Build;
  slot: EquipmentSlotId;
  isSlotCompatible: boolean;
  jewelSocketNodeId?: number;
  tree?: PassiveTreeData;
}

export async function calculateCraftBuildDeltas(
  { baseline, slot, isSlotCompatible, jewelSocketNodeId, tree }: CraftEndgameBuildDeltaContext,
  candidates: readonly { key: string; item: CraftingItemState }[], locale: Locale,
): Promise<Record<string, CraftBuildDelta>> {
  const batch = candidates.flatMap(({ key, item }) => {
    if (item.destroyed || (item.itemClass !== 'Jewel' && !isSlotCompatible)) return [];
    const build = buildCraftComparisonBuild(baseline, slot, exportCraftingItemToCore(item), jewelSocketNodeId, tree);
    return build === baseline ? [] : [{ key, build }];
  });
  if (!batch.length) return {};
  const outputs = await calculateBatchInWorker([{ key: 'baseline', build: baseline }, ...batch], locale);
  const base = outputs.baseline;
  if (!base) return {};
  const dps = base.offence.fullDps ?? base.offence.totalDps;
  const ehp = base.defence.effectiveHitPool;
  const deltas: Record<string, CraftBuildDelta> = {};
  for (const { key } of batch) {
    const result = outputs[key];
    if (!result) continue;
    const dpsDelta = (result.offence.fullDps ?? result.offence.totalDps) - dps;
    const ehpDelta = result.defence.effectiveHitPool - ehp;
    deltas[key] = { dpsDelta, ehpDelta,
      dpsDeltaPct: dps > 0 ? dpsDelta / dps * 100 : 0,
      ehpDeltaPct: ehp > 0 ? ehpDelta / ehp * 100 : 0 };
  }
  return deltas;
}

export function buildSingleAddDraftState(
  craftState: CraftingItemState,
  affix: CraftedAffixInstance,
  slot: EquipmentSlotId,
  targetRarity: CraftingItemState['rarity'],
  consumesCatalyst: boolean,
): CraftingItemState {
  const next: CraftingItemState = {
    ...craftState,
    rarity: targetRarity,
    slotType: slot,
    prefixes: affix.side === 'P' ? [...craftState.prefixes, affix] : craftState.prefixes,
    suffixes: affix.side === 'S' ? [...craftState.suffixes, affix] : craftState.suffixes,
  };
  if (consumesCatalyst) {
    next.catalystQuality = 0;
    delete next.catalystId;
    delete next.catalystTag;
  }
  return next;
}

export function computeSingleAddStepCostEx(
  currencyId: string,
  consumedOmenIds: readonly string[],
  prices: CraftPriceTable,
  ctx: CraftDataContext,
): number {
  let total = getMaterialPriceEx(currencyId, prices, ctx);
  for (const omenId of consumedOmenIds) {
    total += getMaterialPriceEx(omenId, prices, ctx);
  }
  return total;
}

/**
 * Returns the exact pool report for pure single-addition currencies (1 draw, no removal):
 * Transmutation, Augmentation, Regal (promoting Magic -> Rare), and single-draw Exalted Orbs.
 * Returns null for multi-draw actions (Alchemy, Greater Exaltation Omen), remove+add (Chaos),
 * Desecration Bones, or invalid actions.
 */
export function computeSingleAddStepPoolReport(
  state: CraftingItemState,
  currencyId: string,
  activeOmenIds: readonly string[],
  ctx: CraftDataContext,
): {
  report: PoolProbabilityReport;
  targetRarity: 'MAGIC' | 'RARE';
  consumesCatalyst: boolean;
  consumedOmenIds: string[];
} | null {
  const cur = ctx.meta.currencies.find(c => c.id === currencyId);
  if (!cur) return null;
  const op = cur.operation;
  if (op !== 'transmute' && op !== 'augment' && op !== 'regal' && op !== 'exalt') return null;
  const validation = validateCraftAction(state, { kind: 'currency', id: currencyId }, activeOmenIds, ctx);
  if (!validation.valid) return null;
  const omens = op === 'transmute' || op === 'augment'
    ? []
    : activeOmenIds.flatMap(id => ctx.meta.omens.filter(o => o.id === id && o.operation === op));
  const draws = omens.find(o => o.addCount)?.addCount ?? 1;
  if (draws !== 1) return null;
  const targetRarity: 'MAGIC' | 'RARE' = op === 'transmute' || op === 'augment' ? 'MAGIC' : 'RARE';
  const side = omens.find(o => o.addSide)?.addSide;
  const cat = omens.find(o => o.catalystWeightPerPct);
  const def = state.catalystQuality > 0 ? ctx.meta.catalysts.find(c => c.id === state.catalystId) : undefined;
  const consumesCatalyst = Boolean(op === 'exalt' && cat && state.catalystQuality > 0);
  const options: PoolQueryOptions = {
    minLevel: cur.minLevel,
    allowedSides: side ? [side] : undefined,
    catalystMatchTags: cat && def?.matchTags,
    catalystMultiplier: cat && def ? 1 + state.catalystQuality * (cat.catalystWeightPerPct ?? 0.1) : undefined,
    homogenisingTags: omens.some(o => o.homogenising) ? getExistingModCategoryTags(state) : undefined,
  };
  const report = computePoolProbabilities({ ...state, rarity: targetRarity }, ctx, options);
  return report.totalWeight > 0
    ? { report, targetRarity, consumesCatalyst, consumedOmenIds: validation.consumedOmenIds }
    : null;
}

/**
 * Missing entries contribute zero without renormalizing the measured portion of the pool.
 * When `tierDeltas` (`${side}:${group}:${modId}`) is provided, weights every tier by its exact
 * draw probability instead of approximating each family by its top tier.
 */
export function computeSingleStepExpectedValue(
  poolReport: PoolProbabilityReport,
  familyDeltas: Record<string, CraftBuildDelta>,
  actionCostEx: number,
  tierDeltas?: Record<string, CraftBuildDelta>,
) {
  let expectedDpsDelta = 0, expectedDpsDeltaPct = 0, expectedEhpDelta = 0, expectedEhpDeltaPct = 0;
  let dpsUpgradeChance = 0, ehpUpgradeChance = 0, evaluatedWeight = 0;
  for (const family of [...poolReport.prefixGroups, ...poolReport.suffixGroups]) {
    if (tierDeltas) {
      for (const tier of family.tiers) {
        const delta = tierDeltas[`${family.side}:${family.group}:${tier.mod.id}`];
        if (!delta) continue;
        const p = tier.probability;
        expectedDpsDelta += p * delta.dpsDelta;
        expectedDpsDeltaPct += p * delta.dpsDeltaPct;
        expectedEhpDelta += p * delta.ehpDelta;
        expectedEhpDeltaPct += p * delta.ehpDeltaPct;
        if (delta.dpsDelta > 0) dpsUpgradeChance += p;
        if (delta.ehpDelta > 0) ehpUpgradeChance += p;
        evaluatedWeight += tier.effectiveWeight;
      }
      continue;
    }
    const delta = familyDeltas[`${family.side}:${family.group}`];
    if (!delta) continue;
    const p = family.motherProbability;
    expectedDpsDelta += p * delta.dpsDelta;
    expectedDpsDeltaPct += p * delta.dpsDeltaPct;
    expectedEhpDelta += p * delta.ehpDelta;
    expectedEhpDeltaPct += p * delta.ehpDeltaPct;
    if (delta.dpsDelta > 0) dpsUpgradeChance += p;
    if (delta.ehpDelta > 0) ehpUpgradeChance += p;
    evaluatedWeight += family.totalWeight;
  }
  return {
    expectedDpsDelta, expectedDpsDeltaPct, expectedEhpDelta, expectedEhpDeltaPct, dpsUpgradeChance, ehpUpgradeChance,
    dpsPctPerEx: actionCostEx > 0 ? expectedDpsDeltaPct / actionCostEx : 0,
    ehpPctPerEx: actionCostEx > 0 ? expectedEhpDeltaPct / actionCostEx : 0,
    evaluatedWeightPct: poolReport.totalWeight > 0 ? evaluatedWeight / poolReport.totalWeight * 100 : 0,
  };
}

/** Success branch of executeRecombine for an already validated selection. */
export function synthesizeRecombinePreviewItem(input: RecombineInput): CraftingItemState {
  const { itemA, itemB, selectedAUids, selectedBUids } = input;
  const base = input.chosenBase === 'B' ? itemB : itemA;
  const selected = [
    ...[...itemA.prefixes, ...itemA.suffixes].filter(a => selectedAUids.includes(a.uid)),
    ...[...itemB.prefixes, ...itemB.suffixes].filter(a => selectedBUids.includes(a.uid)),
  ];
  return structuredClone({
    id: `recombined_${itemA.id}_${itemB.id}`, name: `Crafted ${base.baseName}`,
    baseName: base.baseName, itemClass: base.itemClass, subType: base.subType, slotType: base.slotType,
    rarity: 'RARE', itemLevel: Math.floor((itemA.itemLevel + itemB.itemLevel) / 2),
    quality: base.quality, catalystQuality: 0, socketLimit: base.socketLimit, baseSocketMax: base.baseSocketMax,
    socketCount: base.socketCount, jewelSocketCount: base.jewelSocketCount, jewelSocketLimit: base.jewelSocketLimit,
    socketsBeforeConversion: base.socketsBeforeConversion, runes: base.runes, lockedRunes: base.lockedRunes,
    implicits: base.implicits, prefixLimitBonus: base.prefixLimitBonus, suffixLimitBonus: base.suffixLimitBonus,
    craftedLimitBonus: base.craftedLimitBonus,
    prefixes: selected.filter(a => a.side === 'P'), suffixes: selected.filter(a => a.side === 'S'),
  });
}

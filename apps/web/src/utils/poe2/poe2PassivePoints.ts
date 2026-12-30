import { extractActiveItemLines, resolveActiveSocketedJewels } from '@webpob/calc';
import {
  ADDITIONAL_WEAPON_SET_MOD_RE,
  hasThirdWeaponSetState,
  getWeaponSetNodeIds,
  type Build,
  type EquipmentSlotId,
  type PassiveTreeData,
  type WeaponSetId,
} from '@webpob/core';
import {
  getAscendancyStartNodeId,
  getSelectedPassiveVariantEffect,
  isPoe2Pre1Tree,
  resolveCanonicalPassiveNodeId,
  resolvePassiveNodeForClass,
} from '@webpob/data';
import { normalizeStatLineToEn } from '@webpob/i18n';
import { isPoe2NodeOverrideActiveForContext } from './poe2ConqueredNotables';
import { buildPoe2TimelessNodeAnnotations } from './poe2TimelessNodeTooltip';

export const POE2_MAX_QUEST_POINTS = 24;
export const POE2_MARTYR_PASSIVE_POINT = 1;
export const POE2_MARTYR_MIN_LEVEL = 65;
export const POE2_MAX_ASCENDANCY_POINTS = 8;

export interface Poe2QuestMilestone {
  readonly act: number;
  readonly areaLevel: number;
  readonly questPoints: number; // cumulative quest points at/above areaLevel
}

export const POE2_CAMPAIGN_QUEST_MILESTONES: readonly Poe2QuestMilestone[] = [
  { act: 1, areaLevel: 1, questPoints: 0 },
  { act: 2, areaLevel: 16, questPoints: 4 },
  { act: 3, areaLevel: 33, questPoints: 8 },
  { act: 4, areaLevel: 46, questPoints: 12 },
  { act: 5, areaLevel: 54, questPoints: 16 },
  { act: 6, areaLevel: 61, questPoints: 20 },
  { act: 7, areaLevel: 65, questPoints: 24 },
];

export interface Poe2PassivePointSummary {
  level: number;
  levelPoints: number;
  questPoints: number;
  martyrPoints: number;
  extraPassivePoints: number;
  extraWeaponSetPoints: number;
  sharedUsed: number;
  normalUsed: number;
  totalBudget: number;
  maxEndgameTotal: number;
  weaponSet1Used: number;
  weaponSet2Used: number;
  weaponSet3Used: number;
  hasThirdWeaponSet: boolean;
  weaponSetBudget: number;
  ascendancyUsed: number;
  ascendancyBudget: number;
  requiredLevel: number;
  spareWeaponSet: { set: WeaponSetId; count: number } | null;
  spareWeaponSets: Array<{ set: WeaponSetId; count: number }>;
  isNormalOverCap: boolean;
  isWeaponSet1OverCap: boolean;
  isWeaponSet2OverCap: boolean;
  isWeaponSet3OverCap: boolean;
  isAscendancyOverCap: boolean;
  isAnyOverCap: boolean;
}

const EXTRA_PASSIVE_POINTS_RE = /^Grants (\d+) Passive Skill Points?$/i;
const EXTRA_WEAPON_SET_POINTS_RE = /^(\d+) Passive Skill Points? become Weapon Set Skill Points?$/i;

function clampPoe2Level(level: number): number {
  return Math.max(1, Math.min(100, Math.floor(Number.isFinite(level) ? level : 1)));
}

export function getPoe2QuestPointsForLevel(level: number): number {
  const clamped = clampPoe2Level(level);
  let questPoints = 0;
  for (const milestone of POE2_CAMPAIGN_QUEST_MILESTONES) {
    if (clamped >= milestone.areaLevel) {
      questPoints = milestone.questPoints;
    } else {
      break;
    }
  }
  return questPoints;
}

export function getPoe2MartyrPassivePoints(build: Build, treeVersion?: string): number {
  if (isPoe2Pre1Tree(treeVersion ?? build.tree.treeVersion)) {
    return 0;
  }
  if (build.config?.poe2MartyrPassivePoint === false) {
    return 0;
  }
  if (build.config?.poe2MartyrPassivePoint === true) {
    return POE2_MARTYR_PASSIVE_POINT;
  }
  return clampPoe2Level(build.level) >= POE2_MARTYR_MIN_LEVEL ? POE2_MARTYR_PASSIVE_POINT : 0;
}

export function estimatePoe2RequiredLevel(
  normalUsed: number,
  extraPassivePoints = 0,
  includeMartyr = false,
): number {
  if (!Number.isFinite(normalUsed) || normalUsed <= 0) {
    return 1;
  }
  const extra = Number.isFinite(extraPassivePoints) ? Math.max(0, Math.floor(extraPassivePoints)) : 0;
  for (let level = 1; level <= 100; level++) {
    const martyr = includeMartyr && level >= POE2_MARTYR_MIN_LEVEL ? POE2_MARTYR_PASSIVE_POINT : 0;
    const budget = level - 1 + getPoe2QuestPointsForLevel(level) + martyr + extra;
    if (budget >= normalUsed) {
      return level;
    }
  }
  return 100;
}

export function computePoe2PassivePoints(build: Build, tree: PassiveTreeData): Poe2PassivePointSummary {
  const level = clampPoe2Level(build.level);
  const levelPoints = level - 1;
  const questPoints = getPoe2QuestPointsForLevel(level);

  const startNodeId = tree.classStartNodeIds[build.classId];
  const ascStartNodeId = getAscendancyStartNodeId(tree, build.ascendancyId);

  const sharedNormalSet = new Set<number>();
  const ascendancySet = new Set<number>();
  const allActiveNodeIds = new Set<number>();

  for (const rawId of build.tree.allocatedNodeIds ?? []) {
    const id = resolveCanonicalPassiveNodeId(tree, rawId);
    const node = tree.nodes[id];
    if (node?.isQuestReward || (node?.stringId?.startsWith('QuestFlagRewardPassive') && !node.adjacent.length)) continue;
    if (!node || id === startNodeId || node.kind === 'start' || node.isClassOptionShadow) {
      continue;
    }
    if (node.ascendancyId) {
      if (id === ascStartNodeId) continue;
      if (!node.isFreeAllocate && !node.isMultipleChoiceOption) {
        ascendancySet.add(id);
      }
      allActiveNodeIds.add(id);
    } else {
      if (!node.isFreeAllocate) {
        sharedNormalSet.add(id);
      }
      allActiveNodeIds.add(id);
    }
  }

  const weaponSet1Set = new Set<number>();
  for (const rawId of build.tree.weaponSet1NodeIds ?? []) {
    const id = resolveCanonicalPassiveNodeId(tree, rawId);
    const node = tree.nodes[id];
    if (
      !node ||
      id === startNodeId ||
      id === ascStartNodeId ||
      node.kind === 'start' ||
      node.isClassOptionShadow ||
      node.isFreeAllocate || node.isQuestReward ||
      node.ascendancyId ||
      sharedNormalSet.has(id)
    ) {
      continue;
    }
    weaponSet1Set.add(id);
    allActiveNodeIds.add(id);
  }

  const weaponSet2Set = new Set<number>();
  for (const rawId of build.tree.weaponSet2NodeIds ?? []) {
    const id = resolveCanonicalPassiveNodeId(tree, rawId);
    const node = tree.nodes[id];
    if (
      !node ||
      id === startNodeId ||
      id === ascStartNodeId ||
      node.kind === 'start' ||
      node.isClassOptionShadow ||
      node.isFreeAllocate || node.isQuestReward ||
      node.ascendancyId ||
      sharedNormalSet.has(id)
    ) {
      continue;
    }
    weaponSet2Set.add(id);
    allActiveNodeIds.add(id);
  }

  const weaponSet3Set = new Set<number>();
  for (const rawId of build.tree.weaponSet3NodeIds ?? []) {
    const id = resolveCanonicalPassiveNodeId(tree, rawId);
    const node = tree.nodes[id];
    if (
      !node ||
      id === startNodeId ||
      id === ascStartNodeId ||
      node.kind === 'start' ||
      node.isClassOptionShadow ||
      node.isFreeAllocate || node.isQuestReward ||
      node.ascendancyId ||
      sharedNormalSet.has(id)
    ) {
      continue;
    }
    weaponSet3Set.add(id);
    allActiveNodeIds.add(id);
  }

  let extraPassivePoints = 0;
  let extraWeaponSetPoints = 0;
  let hasAdditionalWeaponSetMod = false;

  for (const id of allActiveNodeIds) {
    const rawNode = tree.nodes[id];
    if (!rawNode) continue;
    const resolved = resolvePassiveNodeForClass(rawNode, 'poe2', build.classId, build.ascendancyId);
    const variantStats = getSelectedPassiveVariantEffect(rawNode, build.tree.masteryEffects?.[id])?.stats ?? [];
    for (const rawLine of [...(resolved.stats ?? []), ...variantStats]) {
      for (const line of rawLine.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        if (ADDITIONAL_WEAPON_SET_MOD_RE.test(trimmed)) {
          hasAdditionalWeaponSetMod = true;
          continue;
        }
        const extraPassiveMatch = trimmed.match(EXTRA_PASSIVE_POINTS_RE);
        if (extraPassiveMatch) {
          extraPassivePoints += Number(extraPassiveMatch[1]);
          continue;
        }
        const extraWeaponSetMatch = trimmed.match(EXTRA_WEAPON_SET_POINTS_RE);
        if (extraWeaponSetMatch) {
          extraWeaponSetPoints += Number(extraWeaponSetMatch[1]);
        }
      }
    }
  }

  const sharedUsed = sharedNormalSet.size;
  const weaponSet1Used = weaponSet1Set.size;
  const weaponSet2Used = weaponSet2Set.size;
  const weaponSet3Used = weaponSet3Set.size;
  const hasThirdWeaponSet = hasThirdWeaponSetState(build, hasAdditionalWeaponSetMod);
  const normalUsed = sharedUsed + Math.max(weaponSet1Used, weaponSet2Used, weaponSet3Used);
  const ascendancyUsed = ascendancySet.size;

  const treeVersion = tree.version || build.tree.treeVersion;
  const isPre1 = isPoe2Pre1Tree(treeVersion);
  const martyrPoints = getPoe2MartyrPassivePoints(build, treeVersion);
  const martyrAtEndgame =
    isPre1 || build.config?.poe2MartyrPassivePoint === false ? 0 : POE2_MARTYR_PASSIVE_POINT;

  const totalBudget = levelPoints + questPoints + martyrPoints + extraPassivePoints;
  const maxEndgameTotal = 99 + POE2_MAX_QUEST_POINTS + martyrAtEndgame + extraPassivePoints;
  const weaponSetBudget = questPoints + extraWeaponSetPoints;
  const ascendancyBudget = POE2_MAX_ASCENDANCY_POINTS;
  const requiredLevel =
    !isPre1 && build.config?.poe2MartyrPassivePoint === true
      ? estimatePoe2RequiredLevel(normalUsed, extraPassivePoints + POE2_MARTYR_PASSIVE_POINT, false)
      : estimatePoe2RequiredLevel(
          normalUsed,
          extraPassivePoints,
          !isPre1 && build.config?.poe2MartyrPassivePoint === undefined,
        );

  const isNormalOverCap = normalUsed > totalBudget;
  const isWeaponSet1OverCap = weaponSet1Used > weaponSetBudget;
  const isWeaponSet2OverCap = weaponSet2Used > weaponSetBudget;
  const isWeaponSet3OverCap = weaponSet3Used > weaponSetBudget;
  const isAscendancyOverCap = ascendancyUsed > ascendancyBudget;
  const isAnyOverCap =
    isNormalOverCap ||
    isWeaponSet1OverCap ||
    isWeaponSet2OverCap ||
    isWeaponSet3OverCap ||
    isAscendancyOverCap;

  const activeSetCount = hasThirdWeaponSet || weaponSet3Used > 0 ? 3 : 2;
  const usedBySet: Record<WeaponSetId, number> = {
    1: weaponSet1Used,
    2: weaponSet2Used,
    3: weaponSet3Used,
  };
  const anyWsOverCap =
    isWeaponSet1OverCap || isWeaponSet2OverCap || (activeSetCount === 3 && isWeaponSet3OverCap);
  const maxActiveWsUsed =
    activeSetCount === 3
      ? Math.max(weaponSet1Used, weaponSet2Used, weaponSet3Used)
      : Math.max(weaponSet1Used, weaponSet2Used);
  const spareWeaponSets: Array<{ set: WeaponSetId; count: number }> = [];
  if (!anyWsOverCap && maxActiveWsUsed > 0) {
    for (const setId of activeSetCount === 3 ? ([1, 2, 3] as const) : ([1, 2] as const)) {
      const diff = maxActiveWsUsed - usedBySet[setId];
      if (diff > 0) {
        spareWeaponSets.push({ set: setId, count: diff });
      }
    }
  }
  const spareWeaponSet = spareWeaponSets[0] ?? null;

  return {
    level,
    levelPoints,
    questPoints,
    martyrPoints,
    extraPassivePoints,
    extraWeaponSetPoints,
    sharedUsed,
    normalUsed,
    totalBudget,
    maxEndgameTotal,
    weaponSet1Used,
    weaponSet2Used,
    weaponSet3Used,
    hasThirdWeaponSet,
    weaponSetBudget,
    ascendancyUsed,
    ascendancyBudget,
    requiredLevel,
    spareWeaponSet,
    spareWeaponSets,
    isNormalOverCap,
    isWeaponSet1OverCap,
    isWeaponSet2OverCap,
    isWeaponSet3OverCap,
    isAscendancyOverCap,
    isAnyOverCap,
  };
}

// Local draft metadata follows undo/redo and item-set switches. Only the
// normal equipped map is exported as slots to PoB.
type CharmOverflow = Partial<Record<EquipmentSlotId, { id: string; active: boolean }>>;
type CharmDraft = Build & { charmOverflow?: Record<string, CharmOverflow> };
const charmSlots = ['Charm 1', 'Charm 2', 'Charm 3', 'Charm 4', 'Charm 5', 'Charm 6'] as const;

function normalizePoe2CharmStatLine(raw: string): string {
  const clean = raw.replace(/\{[^}]*\}/g, '').trim();
  if (!clean) return '';
  return /[^\x00-\x7f]/.test(clean) ? normalizeStatLineToEn(clean, 'poe2').trim() : clean;
}

export function computePoe2CharmCapacity(build: Build, tree: PassiveTreeData): number {
  const belt = build.equipped.Belt && build.items[build.equipped.Belt];
  let slots = 0;
  const conditionalGrants: Array<{ mode: 'Has ' | '+'; amount: number; threshold: number }> = [];
  const activePassiveLines: string[] = [];
  const count = (lines: readonly string[], collectForTribute = false) => {
    for (const raw of lines) {
      const line = normalizePoe2CharmStatLine(raw);
      if (!line) continue;
      if (collectForTribute) activePassiveLines.push(line);
      const match = line.match(/^(Has |\+)(\d+) Charm Slots?$/i);
      if (match) {
        slots = match[1]!.toLowerCase().startsWith('has') ? Math.max(slots, Number(match[2])) : slots + Number(match[2]);
        continue;
      }
      const suffix = line.match(/^(Has |\+)(\d+) Charm Slots?\s+(?:if|while) you have at least (\d+) Tribute$/i);
      if (suffix) {
        conditionalGrants.push({
          mode: suffix[1]!.toLowerCase().startsWith('has') ? 'Has ' : '+',
          amount: Number(suffix[2]),
          threshold: Number(suffix[3]),
        });
        continue;
      }
      const prefix = line.match(/^(?:if|while) you have at least (\d+) Tribute,\s*(Has |\+)(\d+) Charm Slots?$/i);
      if (prefix) {
        conditionalGrants.push({
          mode: prefix[2]!.toLowerCase().startsWith('has') ? 'Has ' : '+',
          amount: Number(prefix[3]),
          threshold: Number(prefix[1]),
        });
      }
    }
  };
  if (belt) {
    count(extractActiveItemLines(belt));
    slots ||= belt.charmSlots || Number(belt.rawText?.match(/^\s*Charm Slots\s*:\s*(\d+)/im)?.[1]) || 1;
  }
  const activeIds = new Set([...build.tree.allocatedNodeIds, ...getWeaponSetNodeIds(build.tree, build.activeWeaponSet)]);
  const timelessAnnotations = buildPoe2TimelessNodeAnnotations(build, tree);
  for (const id of activeIds) {
    const node = tree.nodes[id];
    if (!node) continue;
    const annotation = timelessAnnotations.get(id);
    if (annotation) {
      if (annotation.mode === 'replace' || annotation.mode === 'conquered_pending') {
        count(annotation.stats, true);
      } else {
        const baseStats = getSelectedPassiveVariantEffect(node, build.tree.masteryEffects[id])?.stats ?? node.stats;
        count([...baseStats, ...annotation.stats], true);
      }
      continue;
    }
    const override = build.tree.nodeOverrides?.[id];
    if (override && isPoe2NodeOverrideActiveForContext(id, override, null)) {
      count(override.stats, true);
      continue;
    }
    count(getSelectedPassiveVariantEffect(node, build.tree.masteryEffects[id])?.stats ?? node.stats, true);
  }
  const customLines = (build.config.customMods ?? '').split(/\r?\n/);
  count(customLines, true);
  if (conditionalGrants.length > 0) {
    let tributeBase = 0;
    let tributeInc = 0;
    const addTribute = (rawLines: readonly string[]) => {
      for (const raw of rawLines) {
        const line = normalizePoe2CharmStatLine(raw);
        if (!line) continue;
        const flat = line.match(/^\+(\d+) to Tribute$/i);
        if (flat) {
          tributeBase += Number(flat[1]);
          continue;
        }
        const inc = line.match(/^(\d+)% (increased|reduced) Tribute$/i);
        if (inc) tributeInc += (inc[2]!.toLowerCase() === 'reduced' ? -1 : 1) * Number(inc[1]);
      }
    };
    addTribute(activePassiveLines);
    for (const itemId of Object.values(build.equipped)) {
      const item = itemId ? build.items[itemId] : undefined;
      if (item && !item.slotType?.startsWith('Charm ') && !item.slotType?.startsWith('Flask ')) {
        addTribute(extractActiveItemLines(item));
      }
    }
    for (const { jewel } of resolveActiveSocketedJewels(build, tree, new Set(activeIds))) {
      addTribute(extractActiveItemLines(jewel));
    }
    const totalTribute = Math.floor(tributeBase * (1 + tributeInc / 100));
    for (const grant of conditionalGrants) {
      if (totalTribute >= grant.threshold) {
        slots = grant.mode === 'Has ' ? Math.max(slots, grant.amount) : slots + grant.amount;
      }
    }
  }
  const legacySlots = build.tree.allocatedNodeIds.includes(22820) ? 0 : Number(build.config.rawInputs?.__questCharmSlots ?? 0);
  const maxCap = isPoe2Pre1Tree(tree.version) ? 3 : 6;
  return Math.min(maxCap, Math.max(0, slots + legacySlots));
}

export function reconcilePoe2CharmSlots(previous: Build, next: CharmDraft, tree: PassiveTreeData): CharmDraft {
  const setId = (b: Build) => b.itemSets?.[b.activeItemSetIndex ?? 0]?.id ?? '1';
  const key = setId(next);
  const saved = next.charmOverflow?.[key];
  if (!saved && !charmSlots.some(slot => next.equipped[slot])) return next;
  const limit = computePoe2CharmCapacity(next, tree);
  // The first three slots remain available for planning until capacity drops.
  const dropped = previous.id === next.id && setId(previous) === key && computePoe2CharmCapacity(previous, tree) > limit;
  const keep = dropped ? limit : Math.max(3, limit);
  const equipped = { ...next.equipped };
  const activeFlaskSlots = { ...next.activeFlaskSlots };
  const overflow = { ...saved };
  let changed = false;
  for (const [index, slot] of charmSlots.entries()) {
    const itemId = equipped[slot];
    const old = overflow[slot];
    if (itemId && index >= keep) {
      overflow[slot] = { id: itemId, active: !!activeFlaskSlots[slot] };
      delete equipped[slot];
      delete activeFlaskSlots[slot];
      changed = true;
    } else if (old && (index < limit || itemId || !next.items[old.id])) {
      if (!itemId && next.items[old.id] && !Object.values(equipped).includes(old.id)) {
        equipped[slot] = old.id;
        activeFlaskSlots[slot] = old.active;
      }
      delete overflow[slot];
      changed = true;
    }
  }
  if (!changed) return next;
  const charmOverflow = { ...next.charmOverflow };
  if (Object.keys(overflow).length) charmOverflow[key] = overflow;
  else delete charmOverflow[key];
  return { ...next, equipped, activeFlaskSlots, charmOverflow };
}

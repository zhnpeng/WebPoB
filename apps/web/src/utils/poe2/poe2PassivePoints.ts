import {
  ADDITIONAL_WEAPON_SET_MOD_RE,
  hasThirdWeaponSetState,
  type Build,
  type PassiveTreeData,
  type WeaponSetId,
} from '@webpob/core';
import {
  getAscendancyStartNodeId,
  getSelectedPassiveVariantEffect,
  resolveCanonicalPassiveNodeId,
  resolvePassiveNodeForClass,
} from '@webpob/data';

export const POE2_MAX_QUEST_POINTS = 24;
export const POE2_MAX_ASCENDANCY_POINTS = 8;

export interface Poe2QuestMilestone {
  readonly act: number;
  readonly areaLevel: number;
  readonly questPoints: number; // cumulative quest points at/above areaLevel
}

export const POE2_CAMPAIGN_QUEST_MILESTONES: readonly Poe2QuestMilestone[] = [
  { act: 1, areaLevel: 10, questPoints: 2 },
  { act: 1, areaLevel: 12, questPoints: 4 },
  { act: 2, areaLevel: 25, questPoints: 6 },
  { act: 2, areaLevel: 28, questPoints: 8 },
  { act: 3, areaLevel: 34, questPoints: 10 },
  { act: 3, areaLevel: 44, questPoints: 12 },
  { act: 4, areaLevel: 51, questPoints: 16 },
  { act: 5, areaLevel: 61, questPoints: 18 },
  { act: 5, areaLevel: 62, questPoints: 22 },
  { act: 5, areaLevel: 64, questPoints: 24 },
];

export interface Poe2PassivePointSummary {
  level: number;
  levelPoints: number;
  questPoints: number;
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

export function estimatePoe2RequiredLevel(normalUsed: number, extraPassivePoints = 0): number {
  if (!Number.isFinite(normalUsed) || normalUsed <= 0) {
    return 1;
  }
  const extra = Number.isFinite(extraPassivePoints) ? Math.max(0, Math.floor(extraPassivePoints)) : 0;
  for (let level = 1; level <= 100; level++) {
    const budget = level - 1 + getPoe2QuestPointsForLevel(level) + extra;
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

  const totalBudget = levelPoints + questPoints + extraPassivePoints;
  const maxEndgameTotal = 99 + POE2_MAX_QUEST_POINTS + extraPassivePoints;
  const weaponSetBudget = questPoints + extraWeaponSetPoints;
  const ascendancyBudget = POE2_MAX_ASCENDANCY_POINTS;
  const requiredLevel = estimatePoe2RequiredLevel(normalUsed, extraPassivePoints);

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

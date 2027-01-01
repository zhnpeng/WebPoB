import { passiveLineKey, semanticStat, sourceIds } from './modProvenance.js';
import { refreshPoe2ItemRunesFromDataset } from './poe2/poe2RuneRuntime.js';
/** Character, passive tree, cluster and socketed-jewel setup collection. */
import type {
  BuildConfig,
  CharacterClassDef,
  LocalizedText,
  Poe2RunesDataset,
  SkillGroup,
  WeaponBaseStats,
} from '@webpob/core';
import type { ActiveSocketedJewel } from './jewelAndTreeSetup.js';
import { applyPoe1TribeTattooMultipliers } from './poe1/tattooAndRunegraftRuntime.js';
import { hydratePoe1NodeOverrides } from './poe1/tattooPassivesData.js';
import {
  type EquipmentSlotId,
  getWeaponSetNodeIds,
  getWeaponSlotsForSet,
  ModFlag,
  type Build,
  type CalcOutput,
  type GameRuleset,
  type Item,
  type Mod,
  type PassiveNode,
  type PassiveTreeData,
} from '@webpob/core';
import {
  areNodeUnlockConstraintsMet,
  getClassDef,
  getSelectedPassiveVariantEffect,
  resolvePassiveUnlockSet,
  getClusterNotable,
  getGemById,
  getPoe2RunesData,
  getRuleset,
  getTimelessJewelData,
  getTimelessLutBuffer,
  getTreeForGame,
  resolveCanonicalPassiveNodeId,
  resolvePoe2RuneNameToEn,
} from '@webpob/data';
import { normalizeStatLineToPoe2En } from '@webpob/i18n';
import { computeSmallPassiveEffectMultiplier, scaleSmallPassiveMods } from './ascendancyMods.js';
import {
  canWieldTwoHandedMartialInOneHand,
  canWieldWeaponInOneHand,
  resolveItemWeaponHandedness,
  getActiveWeapons,
  hasCantUseBodyArmour,
  hasCantUseHelmet,
} from './calcSharedHelpers.js';
import {
  buildClusterSubgraphAdjacency,
  createTreeClusterNotableLookup,
  evaluateAllocatedClusterJewels,
} from './clusterAndReservation.js';
import {
  collectAllocatedAnointNodes,
  findBarePoe2Keystone,
  evaluateRadiusAndDistanceJewels,
  getSocketJewelEffectPct,
  prunePoe2OrphanAllocations,
  resolveActiveSocketedJewels,
  getJewelRadiusPx,
  resolveJewelRadiusLabel,
  scaleMergedPoe1JewelMods,
  scaleJewelModLines,
} from './jewelAndTreeSetup.js';
import { resolveItemEffectiveStats } from './localItem.js';
import { ModDB } from './modDb.js';
import { parseModLines, poe2PassiveMods } from './modParser.js';
import { getStructuredPassiveMods } from './statMatcher.js';
import { resolveActiveTreeReachability } from './alternateClassStart.js';
import {
  createBinaryDatasetTimelessLutLookup,
  evaluateTattoosAndRunegrafts,
  evaluateTimelessJewels,
  resolvePoe2ItemLocalRuneLines,
} from './timelessAndTattooRuntime.js';

import { filterActiveHistoricJewels, parseTimelessJewel, resolveEffectivePoe2NodeOverrides } from './timelessTreeRuntime.js';
import { stripPobTags } from './timelessRuntimeHelpers.js';
import { getPoe2TimelessTreeSolverData } from './poe2/poe2TimelessSolver.js';
export { filterActiveHistoricJewels };

const POE1_JEWEL_LUCKY_HIT_CONDITIONS = [
  [/^you(?:'ve| have) blocked (?:an attack|attack damage) recently$/i, 'BlockedAttackRecently'],
  [/^you(?:'ve| have) suppressed spell damage recently$/i, 'SuppressedRecently'],
  [/^you(?:'ve| have) blocked (?:a spell|spell damage) recently$/i, 'BlockedSpellRecently'],
  [/^you(?:'ve| have) blocked recently$/i, 'BlockedRecently'],
] as const;

export interface SetupTreeCollectionInput {
  build: Build;
}
export interface SetupTreeCollectionResult {
  allAllocatedNodeDefs: PassiveNode[];
  cantUseBodyArmour: boolean;
  cantUseHelmet: boolean;
  offWeaponSlot: EquipmentSlotId;
  mainWeaponResolved: WeaponBaseStats | undefined;
  mainFitsOneHand: boolean;
  db: ModDB;
  refreshPoe2ItemRunesFromDataset: (item: Item) => Item;
  expandPoe2LocalRunes: (slot: string, rawInItem: Item) => Item;
  isInitialMainUnarmedConcoction: boolean;
  cfg: BuildConfig;
  allJewelItems: Item[];
  poe2RunesDataset: Poe2RunesDataset | null;
  initialMainGroup: SkillGroup | undefined;
  activeTreeNodes: Set<number>;
  tree: PassiveTreeData;
  classDef: CharacterClassDef;
  activeSocketedJewels: ActiveSocketedJewel[];
  ruleset: GameRuleset;
  activeWeapons: { main?: Item; off?: Item; };
  isDualWielding: boolean;
  warnings: { code: string; message: LocalizedText; }[];
  nodeOverrides: Record<number, { name?: string; stats: string[]; }>;
  timelessEval: ReturnType<typeof evaluateTimelessJewels>;
}
/** Shared existing allocation view for engine setup and worker dependency observation. */
export function resolveActiveTreeNodes(build: Build, tree: PassiveTreeData): Set<number> {
  if (build.game === 'poe2') {
    const canonicalIds = (ids: number[]) => [...new Set(ids.map(id => resolveCanonicalPassiveNodeId(tree, id)))];
    // Reachability and orphan pruning must traverse the same primary IDs as calc.
    build = { ...build, tree: { ...build.tree,
      allocatedNodeIds: canonicalIds(build.tree.allocatedNodeIds),
      weaponSet1NodeIds: canonicalIds(build.tree.weaponSet1NodeIds),
      weaponSet2NodeIds: canonicalIds(build.tree.weaponSet2NodeIds),
      ...(build.tree.weaponSet3NodeIds ? { weaponSet3NodeIds: canonicalIds(build.tree.weaponSet3NodeIds) } : {}),
    } };
  }
  const activeTreeNodes = new Set<number>(
    build.tree.allocatedNodeIds.map((id) => resolveCanonicalPassiveNodeId(tree, id)),
  );
  for (const cid of build.tree.clusterNodeIds ?? []) {
    activeTreeNodes.add(resolveCanonicalPassiveNodeId(tree, cid));
  }
  if (getRuleset(build.game).supportsWeaponSetPassives) {
    const setNodes =
      getWeaponSetNodeIds(build.tree, build.activeWeaponSet);
    for (const id of setNodes) {
      activeTreeNodes.add(resolveCanonicalPassiveNodeId(tree, id));
    }
  }

  if (build.game === 'poe2' && Object.keys(tree.nodes).length > 50) {
    prunePoe2OrphanAllocations(build, tree, activeTreeNodes);
  }
  if (build.game === 'poe2') {
    // Quest rewards are independent roots. Older exports without the flag
    // still rely on the built-in campaign bonuses.
    for (const id of build.tree.allocatedNodeIds) {
      const node = tree.nodes[id];
      if (node?.isQuestReward) activeTreeNodes.add(id);
      else if (node?.stringId?.startsWith('QuestFlagRewardPassive') && !node.adjacent.length) activeTreeNodes.delete(id);
    }
    // Partial legacy fixtures preserve unrooted ascendancy nodes without a
    // selected choice, while any variant selection or unlock requires a real path.
    let unlockCandidates = activeTreeNodes;
    if ([...activeTreeNodes].some(id => tree.nodes[id]?.variantEffects?.length)) {
      const reachable = resolveActiveTreeReachability(build, tree).reachable;
      unlockCandidates = new Set(activeTreeNodes);
      for (const id of activeTreeNodes) {
        if (tree.nodes[id]?.variantEffects?.length && !tree.nodes[id]?.isQuestReward && !reachable.has(id)) {
          unlockCandidates.delete(id);
          if (build.tree.masteryEffects?.[id]) activeTreeNodes.delete(id);
        }
      }
    }
    const shared = resolvePassiveUnlockSet(tree, unlockCandidates, build.tree.masteryEffects, build.ascendancyId);
    for (const id of activeTreeNodes) {
      if (!areNodeUnlockConstraintsMet(tree.nodes[id], shared, build.ascendancyId)) activeTreeNodes.delete(id);
    }
  }
  return activeTreeNodes;
}

function recoverPassiveMods(
  parsed: Mod[], game: Build['game'], nodeId: number, source: string, version: string,
): void {
  const sameScope = (a: Mod, b: Mod) => semanticStat(a.name) === semanticStat(b.name) && a.type === b.type &&
    a.flags === b.flags && a.keywordFlags === b.keywordFlags;
  if (game !== 'poe2' || !/^1[._]0(?:$|[._])/.test(version)) {
    // Historical tables have no condition evidence. Prefer a live grant in the same scope.
    const legacy = getStructuredPassiveMods(game, nodeId, source, version)?.mods ?? [];
    parsed.push(...legacy.filter(mod => !parsed.some(other => sameScope(mod, other))));
    return;
  }
  const structured = poe2PassiveMods(nodeId, source, version);
  // Subtract occurrences, not just names. A conditional grant and an unconditional
  // grant can legitimately have the same name, value and flags on a single node.
  const remaining = parsed.map(passiveLineKey);
  for (const mod of structured) {
    const index = remaining.indexOf(passiveLineKey(mod));
    if (index < 0) parsed.push(mod);
    else remaining.splice(index, 1);
  }
}

function splitTreeStatLines(
  lines: readonly string[],
  transform?: (line: string) => string,
): string[] {
  const out: string[] = [];
  for (const raw of lines) {
    const joined = raw
      .replace(/\r?\n(?=[a-z])/g, ' ')
      .replace(/(?:,\s*up to|\bup to)\r?\n(?=\d)/gi, (m) => m.replace(/\r?\n/, ' '));
    for (const part of joined.split(/\r?\n/)) {
      const trimmed = transform ? transform(part.trim()) : part.trim();
      if (!trimmed) continue;
      if (out.length > 0 && /\bup to$/i.test(out[out.length - 1]!) && /^\d/.test(trimmed)) {
        out[out.length - 1] = `${out[out.length - 1]} ${trimmed}`;
      } else {
        out.push(trimmed);
      }
    }
  }
  return out;
}

export function collectSetupTree(input: SetupTreeCollectionInput): SetupTreeCollectionResult {
  const { build } = input;
  const initialMainGroup =
    build.skills.find((g) => g.id === build.mainSkillGroupId) ??
    build.skills.find((g) => g.enabled);
  const isInitialMainUnarmedConcoction =
    build.game === 'poe2' &&
    Boolean(
      initialMainGroup?.gems.some((gm) => {
        if (!gm.enabled) return false;
        const gd = getGemById('poe2', gm.gemId);
        return Boolean(gd && gd.category === 'active' && /\bconcoction\b/i.test(gd.name.en));
      }),
    );
  const ruleset = getRuleset(build.game);
  const classDef = getClassDef(build.game, build.classId);
  const tree = getTreeForGame(build.game, build.tree.treeVersion);
  const db = new ModDB();
  const warnings: CalcOutput['warnings'] = [];
  let cfg = build.config;
  if (build.game === 'poe1' && cfg.rawInputs &&
      ('multiplierManaBurnStacks' in cfg.rawInputs || 'multiplierManaBurn' in cfg.rawInputs)) {
    // Equipment setup reads these from the build and registers the capped multipliers.
    // Keep the generic config pass from replacing them with the raw inputs.
    const { multiplierManaBurnStacks, multiplierManaBurn, ...rawInputs } = cfg.rawInputs;
    cfg = { ...cfg, rawInputs };
  }
  const poe2RunesDataset = build.game === 'poe2' ? getPoe2RunesData() : null;
  const expandPoe2LocalRunes = (slot: string, rawInItem: Item): Item => {
    if (build.game !== 'poe2') return rawInItem;
    const item = refreshPoe2ItemRunesFromDataset(rawInItem, poe2RunesDataset);
    const localRuneLines = resolvePoe2ItemLocalRuneLines(slot, item, poe2RunesDataset);
    return localRuneLines.length > 0
      ? {
          ...item,
          localStatsPrecomputed: item.localStatsPrecomputed ?? false,
          implicits: [...localRuneLines, ...item.implicits],
        }
      : item;
  };

  const activeTreeNodes = resolveActiveTreeNodes(build, tree);
  // A spec with explicit rewards describes campaign progress itself. Legacy
  // specs assume all fixed rewards and may subtract individual ones via config.
  const explicitRewards = build.game === 'poe2' && [...activeTreeNodes].some(id => tree.nodes[id]?.isQuestReward);

  if (explicitRewards && cfg.rawInputs) {
    // Only remove lines identified by the importer. Identical user-entered
    // modifiers remain valid even if the reward was allocated after import.
    const lines = cfg.customMods.split(/\r?\n/);
    for (const [key, value] of Object.entries(cfg.rawInputs)) {
      const id = key.match(/^__questMods(\d+)$/)?.[1];
      if (!id || typeof value !== 'string') continue;
      if (!activeTreeNodes.has(Number(id)) && !/^(-|5% reduced maximum)/.test(value)) continue;
      for (const line of value.split('\n')) {
        const index = lines.lastIndexOf(line);
        if (index >= 0) lines.splice(index, 1);
      }
    }
    const rawInputs = { ...cfg.rawInputs };
    if (activeTreeNodes.has(22820)) delete rawInputs.__questCharmSlots;
    cfg = { ...cfg, customMods: lines.join('\n'), rawInputs };
  }

  // 1. Character base stats & level scaling
  db.setMultiplier('Level', build.level);
  db.addMod({ name: 'Str', type: 'BASE', value: classDef.baseStr, flags: 0, keywordFlags: 0, source: `Class: ${classDef.name.en}` });
  db.addMod({ name: 'Dex', type: 'BASE', value: classDef.baseDex, flags: 0, keywordFlags: 0, source: `Class: ${classDef.name.en}` });
  db.addMod({ name: 'Int', type: 'BASE', value: classDef.baseInt, flags: 0, keywordFlags: 0, source: `Class: ${classDef.name.en}` });

  db.addMod({
    name: 'Life',
    type: 'BASE',
    value: ruleset.baseLife + build.level * ruleset.lifePerLevel + (explicitRewards ? 0 : ruleset.campaignLifeFlat),
    flags: 0,
    keywordFlags: 0,
    source: `Level ${build.level}`,
  });
  if (!explicitRewards && ruleset.campaignLifeIncPct > 0) {
    db.addMod({
      name: 'Life',
      type: 'INC',
      value: ruleset.campaignLifeIncPct,
      flags: 0,
      keywordFlags: 0,
      source: 'Campaign Quest Bonus',
    });
  }
  db.addMod({
    name: 'Mana',
    type: 'BASE',
    value: ruleset.baseMana + build.level * ruleset.manaPerLevel,
    flags: 0,
    keywordFlags: 0,
    source: `Level ${build.level}`,
  });
  if (!explicitRewards && ruleset.campaignManaIncPct > 0) {
    db.addMod({
      name: 'Mana',
      type: 'INC',
      value: ruleset.campaignManaIncPct,
      flags: 0,
      keywordFlags: 0,
      source: 'Campaign Quest Bonus',
    });
  }
  db.addMod({
    name: 'Evasion',
    type: 'BASE',
    value: ruleset.baseEvasion,
    flags: 0,
    keywordFlags: 0,
    source: 'Base', sourceId: sourceIds.base,
  });
  db.addMod({
    name: 'Accuracy',
    type: 'BASE',
    value: Math.max(0, build.level - 1) * ruleset.accuracyPerLevel,
    flags: 0,
    keywordFlags: 0,
    source: `Level ${build.level}`,
  });
  if (!explicitRewards && ruleset.supportsSpirit) {
    db.addMod({
      name: 'Spirit',
      type: 'BASE',
      value: ruleset.baseSpirit,
      flags: 0,
      keywordFlags: 0,
      source: 'Campaign Base Spirit',
    });
  }

  // Endgame campaign resistance penalties (upstream PoB1 CalcSetup.lua:617-620 honors configInput.resistancePenalty)
  const rawPoe1ResistPenalty = build.game === 'poe1' ? build.config.rawInputs?.resistancePenalty : undefined;
  const poe1ResistPenalty =
    typeof rawPoe1ResistPenalty === 'number' && Number.isFinite(rawPoe1ResistPenalty)
      ? rawPoe1ResistPenalty
      : ruleset.endgameResistPenalty;
  if (build.game === 'poe2' && ruleset.endgameResistPenalty === -50) {
    // PoB 2 CalcSetup.lua: -60% Campaign Penalty + +10% per-element Act 1-3 Quest Bonus (net -50%)
    // Splitting them lets Smith of Kitava: Coal Stoker convert the +10% Fire quest bonus (+5% Cold/Lightning)
    db.addMod({ name: 'FireResist', type: 'BASE', value: -60, flags: 0, keywordFlags: 0, source: 'Campaign Penalty', sourceId: sourceIds.campaign });
    db.addMod({ name: 'ColdResist', type: 'BASE', value: -60, flags: 0, keywordFlags: 0, source: 'Campaign Penalty', sourceId: sourceIds.campaign });
    db.addMod({ name: 'LightningResist', type: 'BASE', value: -60, flags: 0, keywordFlags: 0, source: 'Campaign Penalty', sourceId: sourceIds.campaign });
    if (!explicitRewards) {
      db.addMod({ name: 'FireResist', type: 'BASE', value: 10, flags: 0, keywordFlags: 0, source: 'Campaign Quest: Fire' });
      db.addMod({ name: 'ColdResist', type: 'BASE', value: 10, flags: 0, keywordFlags: 0, source: 'Campaign Quest: Cold' });
      db.addMod({ name: 'LightningResist', type: 'BASE', value: 10, flags: 0, keywordFlags: 0, source: 'Campaign Quest: Lightning' });
    }
  } else {
    const elePenalty = build.game === 'poe1' ? poe1ResistPenalty : ruleset.endgameResistPenalty;
    if (elePenalty !== 0) {
      db.addMod({ name: 'FireResist', type: 'BASE', value: elePenalty, flags: 0, keywordFlags: 0, source: 'Campaign Penalty', sourceId: sourceIds.campaign });
      db.addMod({ name: 'ColdResist', type: 'BASE', value: elePenalty, flags: 0, keywordFlags: 0, source: 'Campaign Penalty', sourceId: sourceIds.campaign });
      db.addMod({ name: 'LightningResist', type: 'BASE', value: elePenalty, flags: 0, keywordFlags: 0, source: 'Campaign Penalty', sourceId: sourceIds.campaign });
    }
  }
  const chaosPenalty =
    build.game === 'poe1' ? poe1ResistPenalty : ruleset.endgameChaosResistPenalty;
  if (chaosPenalty !== 0) {
    db.addMod({ name: 'ChaosResist', type: 'BASE', value: chaosPenalty, flags: 0, keywordFlags: 0, source: 'Campaign Penalty', sourceId: sourceIds.campaign });
  }

  // Base max resists & crit multi
  db.addMod({ name: 'FireResistMax', type: 'BASE', value: ruleset.defaultMaxResist, flags: 0, keywordFlags: 0, source: 'Base', sourceId: sourceIds.base });
  db.addMod({ name: 'ColdResistMax', type: 'BASE', value: ruleset.defaultMaxResist, flags: 0, keywordFlags: 0, source: 'Base', sourceId: sourceIds.base });
  db.addMod({ name: 'LightningResistMax', type: 'BASE', value: ruleset.defaultMaxResist, flags: 0, keywordFlags: 0, source: 'Base', sourceId: sourceIds.base });
  db.addMod({ name: 'ChaosResistMax', type: 'BASE', value: ruleset.defaultMaxResist, flags: 0, keywordFlags: 0, source: 'Base', sourceId: sourceIds.base });
  db.addMod({ name: 'CritMultiplier', type: 'BASE', value: ruleset.baseCritMultiplier, flags: 0, keywordFlags: 0, source: 'Base', sourceId: sourceIds.base });
  db.addMod({ name: 'MovementSpeed', type: 'BASE', value: 100, flags: 0, keywordFlags: 0, source: 'Base', sourceId: sourceIds.base });

  // PoE 1 Bandit bonuses
  if (build.game === 'poe1' && build.bandit) {
    const source = `Bandit: ${build.bandit}`;
    const bonus = (name: string, type: 'BASE' | 'INC', value: number): Mod =>
      ({ name, type, value, flags: 0, keywordFlags: 0, source });
    if (build.bandit === 'Alira') {
      db.addMods(['FireResist', 'ColdResist', 'LightningResist'].map(name => bonus(name, 'BASE', 15)));
    } else if (build.bandit === 'Oak') {
      db.addMod(bonus('Life', 'BASE', 40));
    } else if (build.bandit === 'Kraityn') {
      db.addMod(bonus('MovementSpeed', 'INC', 8));
    }
  }

  // 2. Passive Skill Tree (Shared + PoE 1 cluster subgraph IDs + PoE 2 active weapon set nodes + Anoints + Jewels + Radius/Tattoos)
  const socketedJewels = resolveActiveSocketedJewels(build, tree, activeTreeNodes);
  const timelessDataset = getTimelessJewelData(build.game);
  const ignoreJewelLimits = Boolean(build.config.rawInputs?.ignoreJewelLimits) &&
    (build.game === 'poe1' || Boolean(getPoe2TimelessTreeSolverData(tree.version, timelessDataset)));
  const activeSocketedJewels = filterActiveHistoricJewels(socketedJewels, build.game, ignoreJewelLimits);
  const anointNodes = collectAllocatedAnointNodes(build, tree, activeTreeNodes,
    build.game === 'poe1' ? activeSocketedJewels : socketedJewels);
  const allJewelItems = activeSocketedJewels.map((j) => j.jewel);
  const clusterEval =
    build.game === 'poe1'
      ? evaluateAllocatedClusterJewels(activeSocketedJewels, activeTreeNodes, createTreeClusterNotableLookup(tree.nodes, getClusterNotable, build.tree.treeVersion))
      : null;
  if (clusterEval) {
    const clusterNotables = new Set(clusterEval.entries.flatMap(entry => entry.grantedNotableNames)
      .map(name => name.trim().toLowerCase()));
    for (let index = anointNodes.length - 1; index >= 0; index--) {
      // A unique cluster's "Adds <Notable>" fallback and its allocated
      // expansion node describe one passive, so grant its stats once.
      if (clusterNotables.has(anointNodes[index]!.name.en.trim().toLowerCase())) anointNodes.splice(index, 1);
    }
  }

  // Build synthetic Cluster Jewel subgraph adjacency so Split Personality inside expansion sockets computes exact BFS distance
  const clusterAdjacency =
    clusterEval && clusterEval.entries.length > 0
      ? buildClusterSubgraphAdjacency(clusterEval.entries, activeTreeNodes)
      : new Map<number, number[]>();

  const classStartIdForRadius =
    tree.classStartNodeIds[build.classId] ?? build.tree.allocatedNodeIds[0] ?? 0;
  const scaledRadiusJewels = activeSocketedJewels.map(({ nodeId, jewel }) => {
    if (build.game === 'poe1' && /split personality/i.test(jewel.name)) {
      return { nodeId, jewel };
    }
    const sockNode = tree.nodes[nodeId];
    const socketEffectPct = getSocketJewelEffectPct(sockNode);
    const scaled = scaleJewelModLines(jewel, allJewelItems, build.game, socketEffectPct);
    if (
      scaled.scale.globalScale === 1 &&
      scaled.scale.prefixScale === 1 &&
      scaled.scale.suffixScale === 1
    ) {
      return { nodeId, jewel };
    }
    return {
      nodeId,
      jewel: {
        ...jewel,
        implicits: scaled.implicits,
        explicits: scaled.explicits,
      },
    };
  });
  const activeTreeNodesForRadius =
    anointNodes.length > 0
      ? new Set<number>([...activeTreeNodes, ...anointNodes.map((n) => n.id)])
      : activeTreeNodes;
  const timelessLutLookup = createBinaryDatasetTimelessLutLookup(
    timelessDataset,
    getTimelessLutBuffer,
  );
  // Unnatural Instinct grants conquered passives through the same Timeless evaluation
  // as allocated nodes. Evaluate Timeless conquest first (`PassiveSpec.lua`) so PoE 1 `Other`-type
  // radius jewels (`Might of the Meek`, `Unnatural Instinct` allocated-small disable, `The Light of Meaning`)
  // never modify conquered passives (`ModParser.lua:6689-6697`).
  const grantedNodeIds = new Set<number>();
  const instinctSources = new Set<string>();
  if (build.game === 'poe1' && activeSocketedJewels.some(({ jewel }) => parseTimelessJewel(jewel, build.game))) {
    for (const { nodeId, jewel } of scaledRadiusJewels) {
      const socket = tree.nodes[nodeId];
      if (!socket || ![...jewel.implicits, ...jewel.explicits].some(line =>
        /^Grants all (?:bonuses|Effects) of Unallocated Small Passive Skills in Radius$/i.test(stripPobTags(line)))) continue;
      instinctSources.add(`Unnatural Instinct (${nodeId}): ${jewel.name}`);
      const radius = getJewelRadiusPx(resolveJewelRadiusLabel(jewel, build.game), build.game, tree.version);
      for (const node of Object.values(tree.nodes)) {
        if (node.kind === 'small' && !node.ascendancyId && !activeTreeNodesForRadius.has(node.id) &&
          (node.x - socket.x) ** 2 + (node.y - socket.y) ** 2 <= radius ** 2) {
          grantedNodeIds.add(node.id);
        }
      }
    }
  }
  const timelessEval = evaluateTimelessJewels(activeSocketedJewels, tree,
    build.game === 'poe1' ? activeTreeNodesForRadius : activeTreeNodes, {
    game: build.game,
    lutLookup: timelessLutLookup,
    useOfficialSmallNodeRules: Boolean(timelessDataset),
    classId: build.classId,
    ascendancyId: build.ascendancyId,
    ignoreJewelLimits,
    grantedNodeIds,
  });
  const nodeOverrides = build.game === 'poe1'
    ? hydratePoe1NodeOverrides(build.tree.nodeOverrides)
    : resolveEffectivePoe2NodeOverrides(build.tree.nodeOverrides, activeSocketedJewels, tree,
      timelessEval.poe2SolvedNotables, timelessEval.poe2ConquestOwners);
  const radiusJewelEval = evaluateRadiusAndDistanceJewels(
    scaledRadiusJewels,
    tree,
    activeTreeNodesForRadius,
    classStartIdForRadius,
    clusterAdjacency.size > 0 ? clusterAdjacency : undefined,
    nodeOverrides,
    build.game === 'poe1' ? timelessEval.conqueredNodeIds : undefined,
    { classId: build.classId, ascendancyId: build.ascendancyId, ignoreJewelLimits, poe2ConquestOwners: timelessEval.poe2ConquestOwners },
  );
  const suppressedPassiveNodeIds = new Set([...radiusJewelEval.suppressedNodeIds, ...timelessEval.suppressedNodeIds]);
  const tattooEval = evaluateTattoosAndRunegrafts(build, tree, activeTreeNodes, {
    socketedJewels: activeSocketedJewels,
    skipNativelyParsedRunegraftStats: true,
    suppressedNodeIds: suppressedPassiveNodeIds,
  });

  const allAllocatedNodeDefs = [
    ...[...activeTreeNodes]
      .filter(
        (id) =>
          !radiusJewelEval.suppressedNodeIds.has(id) && !timelessEval.suppressedNodeIds.has(id),
      )
      .map((id) => tree.nodes[id])
      .filter((n): n is NonNullable<typeof n> => Boolean(n)),
    ...anointNodes.filter((node) => build.game !== 'poe1' || !suppressedPassiveNodeIds.has(node.id)),
  ];
  const smallPassiveMult = computeSmallPassiveEffectMultiplier(allAllocatedNodeDefs.filter(node => !node.isQuestReward));

  const attrOverrides = build.tree.attributeOverrides ?? {};
  const resolvePoe2ClassOption = (node: { classOptions?: Record<string, { name: string; stats: string[] }> }) => {
    if (build.game !== 'poe2' || !node.classOptions) return undefined;
    return (
      (build.ascendancyId ? node.classOptions[build.ascendancyId] : undefined) ??
      (build.classId ? node.classOptions[build.classId] : undefined)
    );
  };
  const applyPoe1SpecialPassiveLines = (
    statsToScan: readonly string[],
    parsedNodeMods: readonly Mod[],
    nodeSrc: string,
    sourceNodeId: number,
  ) => {
    for (const st of statsToScan) {
      const cleanSt = st.replace(/\s+/g, ' ').trim();
      const mMinAs = cleanSt.match(/^Your Action Speed is at least (\d+)% of base value$/i);
      if (mMinAs) {
        db.addMod({ name: 'MinimumActionSpeed', type: 'MAX', value: Number(mMinAs[1]), flags: 0, keywordFlags: 0, source: nodeSrc, sourceNodeId });
        continue;
      }
      if (/^Energy Shield Leech effects(?: from Attacks)? are not removed (?:when Energy Shield is Filled|at Full Energy Shield)$/i.test(cleanSt)) {
        db.addMod({ name: 'CanLeechEnergyShieldOnFullEnergyShield', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: nodeSrc, sourceNodeId });
        continue;
      }
      // Champion: Master of Metal (`Impales you inflict last 1 additional Hit`, `6 to 12 added Physical Damage for each Impale on Enemy`)
      const mImpLast = cleanSt.match(/^Impales you inflict last (\d+) additional Hits?$/i);
      if (mImpLast && !parsedNodeMods.some((m) => m.name === 'ImpaleStacksMax')) {
        db.addMod({ name: 'ImpaleStacksMax', type: 'BASE', value: Number(mImpLast[1]), flags: 0, keywordFlags: 0, source: nodeSrc, sourceNodeId });
        continue;
      }
      const mImpPhys = cleanSt.match(
        /^(?:You and nearby Allies )?deal (\d+) to (\d+) added Physical Damage for each Impale on Enemy$/i,
      );
      if (mImpPhys) {
        db.addMod({ name: 'MasterOfMetalPhysMinPerImpale', type: 'BASE', value: Number(mImpPhys[1]), flags: 0, keywordFlags: 0, source: nodeSrc, sourceNodeId });
        db.addMod({ name: 'MasterOfMetalPhysMaxPerImpale', type: 'BASE', value: Number(mImpPhys[2]), flags: 0, keywordFlags: 0, source: nodeSrc, sourceNodeId });
        continue;
      }
      // Champion: Unstoppable Hero (`3% more Armour and Evasion Rating per Fortification above 20`, `3% increased Attack Speed per Fortification above 20`)
      const mFortDef = cleanSt.match(/^(\d+)% more Armour and Evasion Rating per Fortification above (\d+)$/i);
      if (mFortDef) {
        db.addMod({ name: 'MoreArmourEvasionPerFortAbove', type: 'BASE', value: Number(mFortDef[1]), flags: 0, keywordFlags: 0, source: nodeSrc, sourceNodeId });
        db.addMod({ name: 'FortAboveThreshold', type: 'MAX', value: Number(mFortDef[2]), flags: 0, keywordFlags: 0, source: nodeSrc, sourceNodeId });
        continue;
      }
      const mFortAs = cleanSt.match(/^(\d+)% increased Attack Speed per Fortification above (\d+)$/i);
      if (mFortAs) {
        db.addMod({ name: 'AttackSpeedPerFortAbove', type: 'BASE', value: Number(mFortAs[1]), flags: 0, keywordFlags: 0, source: nodeSrc, sourceNodeId });
        db.addMod({ name: 'FortAboveThreshold', type: 'MAX', value: Number(mFortAs[2]), flags: 0, keywordFlags: 0, source: nodeSrc, sourceNodeId });
        continue;
      }
      // Assassin: Ambush and Assassinate / Knife in the Back (`Critical Strikes have Culling Strike`)
      if (/^Critical Strikes have Culling Strike$/i.test(cleanSt) && !parsedNodeMods.some((m) => m.name === 'CritCullingStrike' || m.name === 'CritCanCull')) {
        db.addMod({ name: 'CritCullingStrike', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: nodeSrc, sourceNodeId });
        continue;
      }
      // Elementalist: Mastermind of Discord (`Exposure you inflict applies an extra -25% to the affected Resistance`)
      const mMastermindExp = cleanSt.match(/^Exposure you inflict applies an extra -(\d+)% to the affected Resistance$/i);
      if (mMastermindExp && !parsedNodeMods.some((m) => m.name === 'ExtraExposure')) {
        db.addMod({ name: 'ExtraExposure', type: 'BASE', value: Number(mMastermindExp[1]), flags: 0, keywordFlags: 0, source: nodeSrc, sourceNodeId });
        continue;
      }
      // Assassin: Noxious Strike (`5% increased Poison Duration for each Poison you have inflicted Recently`)
      const mNoxDur = cleanSt.match(/^(\d+)% increased Poison Duration for each Poison you have inflicted Recently$/i);
      if (mNoxDur) {
        db.addMod({ name: 'PoisonDurationPerRecentPoison', type: 'BASE', value: Number(mNoxDur[1]), flags: 0, keywordFlags: 0, source: nodeSrc, sourceNodeId });
        continue;
      }
      // Mark the Prey (`Marked Enemy takes 10% increased Damage`)
      const mMarkPrey = cleanSt.match(/^Marked Enemy takes (\d+)% increased Damage$/i);
      if (mMarkPrey && !parsedNodeMods.some((m) => m.name === 'EnemyDamageTaken' || m.name === 'DamageTaken')) {
        db.addMod({ name: 'MarkedEnemyDamageTaken', type: 'BASE', value: Number(mMarkPrey[1]), flags: 0, keywordFlags: 0, source: nodeSrc, sourceNodeId });
        continue;
      }
      // Runegraft of Stability: "Your Lucky or Unlucky effects are instead Unexciting" (`CalcOffence.lua:3157-3160`, `3516-3519`)
      if (/^Your Lucky or Unlucky effects are instead Unexciting$/i.test(cleanSt)) {
        db.addMod({ name: 'Unexciting', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: nodeSrc, sourceNodeId });
        continue;
      }
      // PoE 1 Dual Wield Mastery & Consecrated Ground Accuracy (`CalcSetup.lua:648`, `CalcPerform.lua:823`)
      if (/^Inherent Attack Speed bonus from Dual Wielding is Doubled/i.test(cleanSt)) {
        db.addMod({ name: 'DoubledInherentDualWieldingSpeed', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: nodeSrc, sourceNodeId });
        continue;
      }
      const mConsAcc = cleanSt.match(/^Consecrated Ground you create grants (\d+)% increased Accuracy Rating/i);
      if (mConsAcc) {
        db.addMod({ name: 'ConsecratedGroundAlsoAccuracy', type: 'INC', value: Number(mConsAcc[1]), flags: 0, keywordFlags: 0, source: nodeSrc, sourceNodeId });
        continue;
      }
    }
  };

  for (const nodeId of activeTreeNodes) {
    if (radiusJewelEval.suppressedNodeIds.has(nodeId) || timelessEval.suppressedNodeIds.has(nodeId)) {
      continue;
    }
    const node = tree.nodes[nodeId];
    if (!node) continue;
    const sourceNodeId = node.id;
    const tattooOverride = nodeOverrides[nodeId];
    const poe2ClassOpt = !tattooOverride ? resolvePoe2ClassOption(node) : undefined;
    const selectedVariant = build.game === 'poe2' && (!node.ascendancyId || node.ascendancyId === build.ascendancyId)
      ? getSelectedPassiveVariantEffect(node, build.tree.masteryEffects?.[nodeId]) : undefined;
    const replacedRadiusStats =
      !selectedVariant && !poe2ClassOpt && (!tattooOverride || (build.game === 'poe2' && node.kind === 'notable'))
        ? radiusJewelEval.replacedNativeNodeStats?.get(nodeId)
        : undefined;
    const rawNodeStats = selectedVariant?.stats ?? poe2ClassOpt?.stats ??
      replacedRadiusStats ?? tattooOverride?.stats ?? node.stats;
    const chosenAttr = attrOverrides[nodeId];
    const rawEffectiveStats = chosenAttr
      ? rawNodeStats.map((line) => {
          const m = line.match(/^\+(\d+) to any Attribute$/i);
          if (!m) return line;
          const attrName =
            chosenAttr === 'str' ? 'Strength' : chosenAttr === 'dex' ? 'Dexterity' : 'Intelligence';
          return `+${m[1]} to ${attrName}`;
        })
      : rawNodeStats;
    const stripLeadingBullet = (line: string): string =>
      line.replace(/^(?:[•·]\s+|-\s+)/, '').trim();
    const splitEffectiveStats = splitTreeStatLines(rawEffectiveStats, stripLeadingBullet);
    const effectiveStats =
      build.game === 'poe2' &&
      splitEffectiveStats.length >= 2 &&
      /^(?:Storm and Plant|Plant and Storm) Spells(?:\s+you cast yourself)?:$/i.test(splitEffectiveStats[0]!)
        ? splitEffectiveStats.slice(1).map((sub) => `${splitEffectiveStats[0]} ${stripLeadingBullet(sub)}`)
        : splitEffectiveStats;
    const nodeSource = `Tree: ${tattooOverride?.name ?? poe2ClassOpt?.name ?? node.name.en}`;
    const commander = build.game === 'poe1' && node.name.en === 'Commander of Darkness' && !tattooOverride;
    const sourceId = commander ? 'mech:poe1.commander_of_darkness_tree' :
      sourceIds.tree(build.game, tree.version, nodeId, build.tree.masteryEffects?.[nodeId],
        tattooOverride?.name ?? poe2ClassOpt?.name ?? node.name.en);
    const parserOptions = { game: build.game, origin: { sourceId } };
    const parsedNodeMods = parseModLines(effectiveStats, nodeSource, parserOptions);
    if (build.game === 'poe1') {
      // These tattoo/keystone lines can be absent in older compiled passive tables.
      for (const [sourceLine, line] of effectiveStats.entries()) {
        const base = line.match(/^Base Ignite Duration is ([\d.]+) seconds?$/i);
        const extra = /^You can inflict an additional Ignite on each Enemy$/i.test(line);
        if (!base && !extra) continue;
        const name = base ? 'IgniteDurationBase' : 'AdditionalIgniteStack';
        if (!parsedNodeMods.some(mod => mod.name === name)) {
          parsedNodeMods.push({ name, type: base ? 'OVERRIDE' : 'BASE', value: base ? Number(base[1]) : 1,
            flags: 0, keywordFlags: 0, source: nodeSource, sourceId, sourceLine });
        }
      }
    }
    if (!selectedVariant && !tattooOverride && !poe2ClassOpt && !chosenAttr && !replacedRadiusStats &&
        effectiveStats.some(line => parseModLines([line], nodeSource, parserOptions).length === 0)) {
      recoverPassiveMods(parsedNodeMods, build.game, nodeId, nodeSource, tree.version);
    }
    if (
      build.game === 'poe1' &&
      node.kind === 'keystone' &&
      (tattooOverride?.name ?? node.name.en).trim().toLowerCase() === 'elemental overload' &&
      !parsedNodeMods.some((m) => m.name === 'ElementalOverload')
    ) {
      db.addMod({
        name: 'ElementalOverload',
        type: 'FLAG',
        value: true,
        flags: 0,
        keywordFlags: 0,
        sourceNodeId,
        source: `Tree: ${tattooOverride?.name ?? node.name.en}`,
      });
    }
    const isAttributeTravelSmall =
      node.kind === 'small' &&
      !node.ascendancyId &&
      effectiveStats.length === 1 &&
      /^\+\d+\s+to\s+(?:Strength|Dexterity|Intelligence|any Attribute)$/i.test(effectiveStats[0]!.trim());
    // PoE 2 Titan Hulking Form scales attribute travel nodes too (+5 -> +7, +8 -> +12)
    const isRegularSmall =
      node.kind === 'small' && !node.isQuestReward && !node.ascendancyId && (build.game === 'poe2' || !isAttributeTravelSmall);
    const treeMods = isRegularSmall && !replacedRadiusStats && smallPassiveMult !== 1
        ? scaleSmallPassiveMods(parsedNodeMods, smallPassiveMult)
        : parsedNodeMods;
    db.addMods(treeMods.map(mod => ({ sourceId, ...mod, sourceNodeId })));
    if (build.game === 'poe1') {
      const nodeSrc = `Tree: ${tattooOverride?.name ?? node.name.en}`;
      applyPoe1SpecialPassiveLines(effectiveStats, parsedNodeMods, nodeSrc, node.id);
    } else if (build.game === 'poe2') {
      const nodeSrc = `Tree: ${tattooOverride?.name ?? node.name.en}`;
      for (const st of effectiveStats) {
        const cleanSt = st.trim();
        // PoE 2 Stormweaver Scouring Winds & Exposure extra penetration notables
        const mExtraAllExp = cleanSt.match(
          /^Exposure you inflict lowers the affected Resistance by an additional (\d+)%$/i,
        );
        if (mExtraAllExp) {
          db.addMod({ name: 'ExtraExposure', type: 'BASE', value: Number(mExtraAllExp[1]), flags: 0, keywordFlags: 0, source: nodeSrc, sourceNodeId });
          continue;
        }
        const mExtraElExp = cleanSt.match(
          /^(Fire|Cold|Lightning) Exposure you inflict lowers Total \1 Resistance by an extra (\d+)%$/i,
        );
        if (mExtraElExp) {
          const elCap = mExtraElExp[1]!.charAt(0).toUpperCase() + mExtraElExp[1]!.slice(1).toLowerCase();
          db.addMod({ name: `Extra${elCap}Exposure`, type: 'BASE', value: Number(mExtraElExp[2]), flags: 0, keywordFlags: 0, source: nodeSrc, sourceNodeId });
          continue;
        }
        const mCurseMag = cleanSt.match(/^(\d+)% increased (?:Magnitude of Curses you inflict|Curse Magnitudes?)$/i);
        if (mCurseMag && !parsedNodeMods.some((m) => m.name === 'CurseEffect')) {
          db.addMod({ name: 'CurseEffect', type: 'INC', value: Number(mCurseMag[1]), flags: 0, keywordFlags: 0, source: nodeSrc, sourceNodeId });
          continue;
        }
        const mShockMag = cleanSt.match(/^(\d+)% increased (?:Magnitude of Shock you inflict|Shock Magnitudes?)$/i);
        if (mShockMag && !parsedNodeMods.some((m) => m.name === 'ShockEffect' || m.name === 'ShockMagnitude' || m.name === 'EnemyShockMagnitude')) {
          db.addMod({ name: 'ShockEffect', type: 'INC', value: Number(mShockMag[1]), flags: 0, keywordFlags: 0, source: nodeSrc, sourceNodeId });
          continue;
        }
        const mWitherMag = cleanSt.match(/^(\d+)% increased (?:Withered Magnitudes?|Magnitude of Withered you inflict)$/i);
        if (mWitherMag && !parsedNodeMods.some((m) => m.name === 'WitherEffect')) {
          db.addMod({ name: 'WitherEffect', type: 'INC', value: Number(mWitherMag[1]), flags: 0, keywordFlags: 0, source: nodeSrc, sourceNodeId });
          continue;
        }
        const mLuckyEl = cleanSt.match(/^(\d+)% chance for (Lightning|Fire|Cold|Physical|Chaos) Damage with Hits to be Lucky$/i);
        if (mLuckyEl && !parsedNodeMods.some((m) => /LuckyHits/i.test(m.name))) {
          const elCap = mLuckyEl[2]!.charAt(0).toUpperCase() + mLuckyEl[2]!.slice(1).toLowerCase();
          db.addMod({ name: `${elCap}LuckyHitsChance`, type: 'BASE', value: Number(mLuckyEl[1]), flags: 0, keywordFlags: 0, source: nodeSrc, sourceNodeId });
          continue;
        }
        const mSpellCritDmg = cleanSt.match(/^(\d+)% increased Critical Spell Damage Bonus$/i);
        if (mSpellCritDmg && !parsedNodeMods.some((m) => m.name === 'CritDamageBonusInc' || m.name === 'CritMultiplier')) {
          db.addMod({ name: 'CritDamageBonusInc', type: 'INC', value: Number(mSpellCritDmg[1]), flags: ModFlag.Spell, keywordFlags: 0, source: nodeSrc, sourceNodeId });
          continue;
        }
        // PoE 2 Guardian of the Wilds / Random Element extra damage (`Gain 5% of Damage as Extra Damage of a random Element`)
        const mRandEle = cleanSt.match(/^Gain (\d+)% of Damage as Extra Damage of a random Element$/i);
        if (mRandEle && !parsedNodeMods.some((m) => m.name === 'DamageGainAsFire' || m.name === 'DamageGainAsCold' || m.name === 'DamageGainAsLightning')) {
          const third = Number(mRandEle[1]) / 3;
          for (const el of ['Fire', 'Cold', 'Lightning'] as const) {
            db.addMod({ name: `DamageGainAs${el}`, type: 'BASE', value: third, flags: 0, keywordFlags: 0, source: nodeSrc, sourceNodeId });
          }
          continue;
        }
        // PoE 2 Inspiring Ally: "Increases and Reductions to Companion Damage also apply to you"
        // (Note: `Companions deal X% increased Damage` & `while your Companion is in your Presence` are already parsed by modParserPoe2)
        if (/^Increases and Reductions to Companion Damage also apply to you$/i.test(cleanSt)) {
          db.addMod({ name: 'CompanionDamageAppliesToPlayer', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: nodeSrc, sourceNodeId });
          continue;
        }
        // PoE 2 Warbringer Greatwolf's Howl: "Ignore Warcry Cooldowns"
        if (/^Ignore Warcry Cooldowns$/i.test(cleanSt)) {
          db.addMod({ name: 'WarcryNoCooldown', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: nodeSrc, sourceNodeId });
          continue;
        }
        // PoE 2 Dynamism: "X% increased Damage if you've Triggered a Skill Recently"
        const mTrigRec = cleanSt.match(/^(\d+)% increased Damage if you've Triggered a Skill Recently$/i);
        if (mTrigRec && !parsedNodeMods.some((m) => m.name === 'Damage' && m.tags?.some((t) => t.type === 'Condition' && t.var === 'TriggeredSkillRecently'))) {
          db.addMod({
            name: 'Damage',
            type: 'INC',
            value: Number(mTrigRec[1]),
            flags: 0,
            keywordFlags: 0,
            source: nodeSrc, sourceNodeId,
            tags: [{ type: 'Condition', var: 'TriggeredSkillRecently' }],
          });
          continue;
        }
      }
    }
  }

  // Allocated Anoint / Megalomaniac / Forbidden Flame+Flesh Notables
  for (const anointNode of anointNodes) {
    if (build.game === 'poe1' && suppressedPassiveNodeIds.has(anointNode.id)) continue;
    const anointSource = `Anoint: ${anointNode.name.en}`;
    const splitAnointStats = splitTreeStatLines(anointNode.stats);
    const sourceId = sourceIds.tree(build.game, tree.version, anointNode.id, 'anoint', anointNode.name.en);
    const parsedAnointMods = parseModLines(splitAnointStats, anointSource, { game: build.game, origin: { sourceId } });
    if (splitAnointStats.some(line => parseModLines([line], anointSource, { game: build.game }).length === 0)) {
      recoverPassiveMods(parsedAnointMods, build.game, anointNode.id, anointSource, tree.version);
    }
    db.addMods(parsedAnointMods.map(mod => ({ sourceId, ...mod, sourceNodeId: anointNode.id })));
    if (build.game === 'poe1') {
      applyPoe1SpecialPassiveLines(splitAnointStats, parsedAnointMods, anointSource, anointNode.id);
    }
  }

  // Mastery effects chosen on PoE 1 mastery nodes
  for (const [nodeIdStr, statText] of Object.entries(build.tree.masteryEffects ?? {})) {
    if (!statText || (build.game === 'poe2' && tree.nodes[Number(nodeIdStr)]?.variantEffects?.length)) continue;
    // Runegrafts replace the node's chosen mastery; its original effect no
    // longer applies alongside the replacement stats parsed above.
    if (build.game === 'poe1' && build.tree.nodeOverrides?.[Number(nodeIdStr)]) continue;
    const node = tree.nodes[Number(nodeIdStr)];
    const sourceNodeId = node?.id;
    const label = node ? node.name.en : `Mastery ${nodeIdStr}`;
    const masterySrc = `Mastery: ${label}`;
    // Historical imports can resolve mastery ids through the latest data when
    // their exact tree is unavailable. This mastery was nerfed in PoE 1 3.26.
    const importedTreeVersion = build.tree.treeVersion?.match(/^3[_.](\d+)/);
    const effectiveMasteryText = build.game === 'poe1' && importedTreeVersion && Number(importedTreeVersion[1]) <= 25
      ? statText.replace(/^Hits have 15% chance to treat Enemy Monster Elemental Resistance values as inverted$/m,
          'Hits have 25% chance to treat Enemy Monster Elemental Resistance values as inverted')
      : statText;
    const masteryLines = effectiveMasteryText.replace(/,\s*\r?\n\s*/g, ', ').split('\n');
    const sourceId = sourceIds.tree(build.game, tree.version, Number(nodeIdStr), effectiveMasteryText, label);
    const passthroughMasteryLines: string[] = [];
    for (const [sourceLine, ml] of masteryLines.entries()) {
      const cleanMl = ml.trim();
      if (build.game === 'poe1') {
        const mNbCrit = cleanMl.match(
          /^Elusive also grants \+(\d+)% to Critical Strike Multiplier for Skills Supported by Nightblade$/i,
        );
        if (mNbCrit) {
          db.addMod({ name: 'NightbladeElusiveCritMultiplier', type: 'BASE', value: Number(mNbCrit[1]), flags: 0, keywordFlags: 0, source: masterySrc, sourceNodeId, sourceId, sourceLine });
          continue;
        }
        const mNbEff = cleanMl.match(
          /^Skills Supported by Nightblade have (\d+)% increased Effect of Elusive$/i,
        );
        if (mNbEff) {
          db.addMod({ name: 'NightbladeSupportedElusiveEffect', type: 'INC', value: Number(mNbEff[1]), flags: 0, keywordFlags: 0, source: masterySrc, sourceNodeId, sourceId, sourceLine });
          continue;
        }
        const mExpMin = cleanMl.match(
          /^Exposure you inflict applies at least -(\d+)% to the affected Resistance$/i,
        );
        if (mExpMin) {
          // Emit ExposureMin OVERRIDE directly (do NOT pass to parseModLines, which misparses this as ExtraExposure +18!)
          db.addMod({ name: 'ExposureMin', type: 'OVERRIDE', value: -Number(mExpMin[1]), flags: 0, keywordFlags: 0, source: masterySrc, sourceNodeId, sourceId, sourceLine });
          continue;
        }
        // Wand Mastery: "Wand Attacks fire an additional Projectile"
        if (/^Wand Attacks fire an additional Projectile$/i.test(cleanMl)) {
          db.addMod({ name: 'ProjectileCount', type: 'BASE', value: 1, flags: ModFlag.Wand, keywordFlags: 0, source: masterySrc, sourceNodeId, sourceId, sourceLine });
          continue;
        }
        // Shield Mastery: "+1% to Critical Strike Multiplier per 10 Maximum Energy Shield on Shield"
        const mShieldEsCrit = cleanMl.match(
          /^\+(\d+)% to Critical Strike Multiplier per (\d+) Maximum Energy Shield on Shield$/i,
        );
        if (mShieldEsCrit) {
          db.addMod({
            name: 'CritMultiplier',
            type: 'BASE',
            value: Number(mShieldEsCrit[1]),
            flags: 0,
            keywordFlags: 0,
            source: masterySrc, sourceNodeId, sourceId, sourceLine,
            tags: [{ type: 'PerStat', stat: 'EnergyShieldOnWeapon 2', div: Number(mShieldEsCrit[2]) }],
          });
          continue;
        }
        // Energy Shield Mastery: "100% increased Energy Shield from Equipped Helmet"
        const mHelmEs = cleanMl.match(/^(\d+)% increased Energy Shield from Equipped Helmet$/i);
        if (mHelmEs) {
          db.addMod({ name: 'EnergyShieldFromHelmet', type: 'INC', value: Number(mHelmEs[1]), flags: 0, keywordFlags: 0, source: masterySrc, sourceNodeId, sourceId, sourceLine });
          continue;
        }
        // Critical Mastery: "+3 to Level of all Critical Support Gems"
        const mCritSupLv = cleanMl.match(/^\+(\d+) to Level of all Critical Support Gems$/i);
        if (mCritSupLv) {
          db.addMod({ name: 'GemLevelSup:critical', type: 'BASE', value: Number(mCritSupLv[1]), flags: 0, keywordFlags: 0, source: masterySrc, sourceNodeId, sourceId, sourceLine });
          continue;
        }
        // Critical Mastery: "+25% to Critical Strike Multiplier against Unique Enemies"
        const mUniqCrit = cleanMl.match(/^\+(\d+)% to Critical Strike Multiplier against Unique Enemies$/i);
        if (mUniqCrit) {
          db.addMod({
            name: 'CritMultiplier',
            type: 'BASE',
            value: Number(mUniqCrit[1]),
            flags: 0,
            keywordFlags: 0,
            source: masterySrc, sourceNodeId, sourceId, sourceLine,
            tags: [{ type: 'Condition', var: 'EnemyRareOrUnique' }],
          });
          continue;
        }
        // Mine Mastery: "Each Mine applies 2% increased Damage taken to Enemies near it, up to 10%"
        const mMineTaken = cleanMl.match(
          /^Each Mine applies (\d+)% increased Damage taken to Enemies near it, up to (\d+)%$/i,
        );
        if (mMineTaken) {
          db.addMod({ name: 'MineNearbyEnemyDmgTakenCap', type: 'BASE', value: Number(mMineTaken[2]), flags: 0, keywordFlags: 0, source: masterySrc, sourceNodeId, sourceId, sourceLine });
          continue;
        }
        // Stun/Mace Mastery: "Hits that Stun Enemies have Culling Strike"
        if (/^Hits that Stun Enemies have Culling Strike$/i.test(cleanMl)) {
          db.addMod({
            name: 'CullingStrike',
            type: 'FLAG',
            value: true,
            flags: 0,
            keywordFlags: 0,
            source: masterySrc, sourceNodeId, sourceId, sourceLine,
            tags: [{ type: 'Condition', var: 'HitsAlwaysStun' }],
          });
          continue;
        }
        // Physical Mastery: "10% more Maximum Physical Attack Damage"
        const mMoreMaxPhys = cleanMl.match(/^(\d+)% more Maximum (Physical|Fire|Cold|Lightning|Chaos|Elemental) Attack Damage$/i);
        if (mMoreMaxPhys) {
          const dtCap = mMoreMaxPhys[2]!.charAt(0).toUpperCase() + mMoreMaxPhys[2]!.slice(1).toLowerCase();
          db.addMod({
            name: `${dtCap}MaxDamage`,
            type: 'MORE',
            value: Number(mMoreMaxPhys[1]),
            flags: ModFlag.Attack,
            keywordFlags: 0,
            source: masterySrc, sourceNodeId, sourceId, sourceLine,
          });
          continue;
        }
        // Caster Mastery: "6% increased Cast Speed for each different Non-Instant Spell you've Cast Recently"
        const mNonInstCast = cleanMl.match(
          /^(\d+)% increased Cast Speed for each different Non-Instant Spell you've Cast Recently$/i,
        );
        if (mNonInstCast) {
          db.addMod({
            name: 'Speed',
            type: 'INC',
            value: Number(mNonInstCast[1]),
            flags: ModFlag.Cast,
            keywordFlags: 0,
            source: masterySrc, sourceNodeId, sourceId, sourceLine,
            tags: [{ type: 'Multiplier', var: 'NonInstantSpellCastRecently' }],
          });
          continue;
        }
        // Chaos Mastery: "Deal 10% more Chaos Damage to enemies which have Energy Shield"
        const mVsEs = cleanMl.match(
          /^Deal (\d+)% more (Chaos|Physical|Fire|Cold|Lightning|Elemental) Damage to enemies which have Energy Shield$/i,
        );
        if (mVsEs) {
          const dtCap = mVsEs[2]!.charAt(0).toUpperCase() + mVsEs[2]!.slice(1).toLowerCase();
          db.addMod({
            name: `${dtCap}Damage`,
            type: 'MORE',
            value: Number(mVsEs[1]),
            flags: 0,
            keywordFlags: 0,
            source: masterySrc, sourceNodeId, sourceId, sourceLine,
            tags: [{ type: 'Condition', var: 'EnemyHaveEnergyShield' }],
          });
          continue;
        }
      }
      passthroughMasteryLines.push(ml);
    }
    if (passthroughMasteryLines.length > 0) {
      db.addMods(parseModLines(passthroughMasteryLines, masterySrc, { game: build.game, origin: { sourceId } }).map(mod => ({ ...mod, sourceNodeId })));
    }
  }

  // Socketed Passive Tree Jewels (Exact PoE 1 >=65536 Cluster Subgraphs, Standard, Voices, The Adorned & Prefix/Suffix scaled)
  if (clusterEval && clusterEval.mods.length > 0) {
    db.addMods(clusterEval.mods);
  }
  const evaluatedClusterSocketIds = new Set<number>(
    clusterEval ? clusterEval.entries.map((e) => e.nodeId) : [],
  );
  for (const { nodeId, jewel } of activeSocketedJewels) {
    const src = `Jewel (${nodeId}): ${jewel.name}`;
    const sockNode = tree.nodes[nodeId];
    const socketEffectPct = getSocketJewelEffectPct(sockNode);
    const scaled = scaleJewelModLines(jewel, allJewelItems, build.game, socketEffectPct);
    const isGrandSpectrumLine = (l: string): boolean =>
      build.game === 'poe2' && /\bper\s+(?:socketed\s+)?Grand\s+Spectrum$/i.test(l.replace(/\{[^}]*\}/g, '').trim());
    const bareKeystone = (line: string) => findBarePoe2Keystone(tree, line.replace(/\{[^}]*\}/g, ''));
    const normalizeJewelLines = (lines: readonly string[]): string[] =>
      build.game === 'poe2'
        ? lines.flatMap((l) => normalizeStatLineToPoe2En(l, { target: 'import' }).split(/\r?\n/))
        : [...lines];
    const jewelImpsForParse = normalizeJewelLines((scaled.mergeBeforeScaling ? jewel.implicits : scaled.implicits)
      .filter((l) => !isGrandSpectrumLine(l) && !bareKeystone(l)));
    const jewelExpsForParse = normalizeJewelLines((scaled.mergeBeforeScaling ? jewel.explicits : scaled.explicits)
      .filter((l) => !isGrandSpectrumLine(l) && !bareKeystone(l)));
    const parsedJewelImps = parseModLines(jewelImpsForParse, `${src} [Implicit]`, { game: build.game });
    const parsedJewelExps = !evaluatedClusterSocketIds.has(nodeId) ? parseModLines(jewelExpsForParse, src, { game: build.game }) : [];
    const parsedJewelAll = [...parsedJewelImps, ...parsedJewelExps];
    db.addMods(scaled.mergeBeforeScaling
      ? scaleMergedPoe1JewelMods(parsedJewelAll, scaled.scale.globalScale)
      : parsedJewelAll);
    if (build.game === 'poe1' && !evaluatedClusterSocketIds.has(nodeId)) {
      for (const rawLine of [...jewel.implicits, ...jewel.explicits]) {
        const cleanLine = rawLine.replace(/\{[^}]*\}/g, '').trim();
        const mLuckyJewel = cleanLine.match(
          /^(Lightning|Fire|Cold|Physical|Chaos)?\s*Damage with Hits is Lucky(?:\s+if\s+(.+))?$/i,
        );
        if (mLuckyJewel && !parsedJewelAll.some((m) => /LuckyHits/i.test(m.name))) {
          const condText = mLuckyJewel[2]?.trim() ?? '';
          const conditionName = POE1_JEWEL_LUCKY_HIT_CONDITIONS.find(([pattern]) => pattern.test(condText))?.[1];
          if (condText && !conditionName) continue;
          const tags = conditionName ? [{ type: 'Condition' as const, var: conditionName }] : undefined;
          if (mLuckyJewel[1]) {
            const element = mLuckyJewel[1][0]!.toUpperCase() + mLuckyJewel[1].slice(1).toLowerCase();
            db.addMod({ name: `${element}LuckyHitsChance`, type: 'BASE', value: 100, flags: 0, keywordFlags: 0, source: src, tags });
          } else {
            db.addMod({ name: 'LuckyHits', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: src, tags });
          }
        }
      }
    }
  }

  // Radius & Distance Jewel synthetic grants (Time-Lost, Against the Darkness, Light of Meaning, Might of the Meek, Split Personality, Attr Conversion)
  for (const id of grantedNodeIds) {
    if (timelessEval.suppressedNodeIds.has(id)) continue;
    const override = nodeOverrides[id]?.stats;
    const lines = override?.length ? override : tree.nodes[id]!.stats;
    db.addMods(parseModLines(lines, 'Unnatural Instinct', { game: build.game }).map(mod => ({ ...mod, sourceNodeId: id })));
  }
  for (const entry of radiusJewelEval.addedStatLines) {
    if (instinctSources.has(entry.source)) continue;
    if (
      entry.isPreConquestEffectDelta &&
      entry.nodeId !== undefined &&
      (tree.nodes[entry.nodeId]?.isQuestReward || suppressedPassiveNodeIds.has(entry.nodeId) || (build.game === 'poe1' && timelessEval.conqueredNodeIds.has(entry.nodeId)))
    ) {
      continue;
    }
    const radiusLines = build.game === 'poe2'
      ? entry.lines.flatMap((l) => normalizeStatLineToPoe2En(l, { target: 'import' }).split(/\r?\n/))
      : entry.lines;
    db.addMods(parseModLines(radiusLines, entry.source, { game: build.game })
      .map(mod => ({ ...mod, sourceNodeId: entry.nodeId })));
  }
  if (radiusJewelEval.addedMods.length > 0) {
    db.addMods(radiusJewelEval.addedMods.filter(mod => !instinctSources.has(mod.source ?? '')));
  }
  // Timeless Jewel synthetic grants & Conqueror Keystones + Tattoos & Runegrafts
  for (const entry of timelessEval.addedStatLines) {
    const radiusLines = build.game === 'poe2'
      ? entry.lines.flatMap((l) => normalizeStatLineToPoe2En(l, { target: 'import' }).split(/\r?\n/))
      : entry.lines;
    db.addMods(parseModLines(radiusLines, entry.source, { game: build.game }));
  }
  if (timelessEval.addedMods.length > 0) {
    db.addMods(timelessEval.addedMods);
  }
  if (timelessEval.totalDevotion > 0) {
    db.setStat('Devotion', timelessEval.totalDevotion);
  }
  if (build.game === 'poe2') {
    db.setStat('Tribute', Math.floor(db.calcStat('Tribute').total));
  }
  if (build.game === 'poe1') {
    applyPoe1TribeTattooMultipliers(db, tattooEval.counts.byTribe);
    db.addMods(tattooEval.addedMods);
  }

  // Dual-Wielding inherent PoE 1 bonuses (10% more Attack Speed + 20% Attack Block)
  const hasHollowPalm =
    build.game === 'poe2' &&
    allAllocatedNodeDefs.some((n) => n.name.en.trim().toLowerCase() === 'hollow palm technique');
  const activeWeapons = getActiveWeapons(build);
  const hollowPalmActive = hasHollowPalm && !activeWeapons.main && !activeWeapons.off;
  if (hollowPalmActive) {
    db.setCondition('HollowPalm', true);
  }
  const canWield2HIn1H = canWieldTwoHandedMartialInOneHand(build, allAllocatedNodeDefs, activeSocketedJewels);
  const cantUseBodyArmour = hasCantUseBodyArmour(build);
  const cantUseHelmet = hasCantUseHelmet(build, allAllocatedNodeDefs, db);
  const mainWeaponSlot = getWeaponSlotsForSet(build.game === 'poe2' ? build.activeWeaponSet : 1).main;
  const offWeaponSlot = getWeaponSlotsForSet(build.game === 'poe2' ? build.activeWeaponSet : 1).off;
  const mainWeaponResolved = activeWeapons.main
    ? resolveItemEffectiveStats(expandPoe2LocalRunes(mainWeaponSlot, activeWeapons.main), build.game).weaponStats
    : undefined;
  const offWeaponResolved = activeWeapons.off
    ? resolveItemEffectiveStats(expandPoe2LocalRunes(offWeaponSlot, activeWeapons.off), build.game).weaponStats
    : undefined;
  const mainWeaponHandedness = resolveItemWeaponHandedness(activeWeapons.main, build.game, mainWeaponResolved);
  const mainFitsOneHand = canWieldWeaponInOneHand(mainWeaponHandedness, canWield2HIn1H);
  const offFitsOneHand = canWieldWeaponInOneHand(offWeaponResolved, canWield2HIn1H);
  const isDualWielding = Boolean(
    mainWeaponResolved &&
      offWeaponResolved &&
      mainFitsOneHand &&
      offFitsOneHand,
  );
  if (isDualWielding && build.game === 'poe1') {
    const hasDoubledDwBonuses = db.flag('DualWieldBonusesDoubled');
    const bothClaws =
      mainWeaponResolved?.weaponType === 'Claw' &&
      offWeaponResolved?.weaponType === 'Claw';
    const matchesDoubledDwMastery = (st: string): boolean => {
      if (!/Inherent Attack Speed bonus from Dual Wielding is Doubled/i.test(st)) return false;
      if (/while wielding two Claws/i.test(st)) return bothClaws;
      return true;
    };
    const hasDoubledDwSpeed =
      hasDoubledDwBonuses ||
      db.flag('DoubledInherentDualWieldingSpeed') ||
      Object.entries(build.tree.masteryEffects ?? {}).some(([nodeIdStr, effVal]) => {
        if (build.game === 'poe1' && build.tree.nodeOverrides?.[Number(nodeIdStr)]) return false;
        if (typeof effVal === 'string' && matchesDoubledDwMastery(effVal)) {
          return true;
        }
        const mNode = tree.nodes[Number(nodeIdStr)];
        const eff = mNode?.masteryEffects?.find((e) => e.id === Number(effVal));
        return Boolean(eff?.stats.some(matchesDoubledDwMastery));
      });
    db.addMod({
      name: 'Speed',
      type: 'MORE',
      value: hasDoubledDwSpeed ? 20 : 10,
      flags: ModFlag.Attack,
      keywordFlags: 0,
      source: hasDoubledDwSpeed ? 'Dual Wielding (Doubled)' : 'Dual Wielding',
    });
    if (!db.flag('NoInherentBlock')) {
      const hasDoubledDwBlock = hasDoubledDwBonuses || db.flag('DoubledInherentDualWieldingBlock');
      db.addMod({
        name: 'BlockChance',
        type: 'BASE',
        value: hasDoubledDwBlock ? 40 : 20,
        flags: 0,
        keywordFlags: 0,
        source: hasDoubledDwBlock ? 'Dual Wielding (Doubled)' : 'Dual Wielding',
      });
    }
  }
  return {
    allAllocatedNodeDefs, cantUseBodyArmour, cantUseHelmet, offWeaponSlot, mainWeaponResolved,
    mainFitsOneHand, db, refreshPoe2ItemRunesFromDataset: item => refreshPoe2ItemRunesFromDataset(item, poe2RunesDataset), expandPoe2LocalRunes,
    isInitialMainUnarmedConcoction, cfg, allJewelItems, poe2RunesDataset,
    initialMainGroup, activeTreeNodes, tree, classDef,
    activeSocketedJewels, ruleset, activeWeapons, isDualWielding,
    warnings, nodeOverrides, timelessEval,
  };
}

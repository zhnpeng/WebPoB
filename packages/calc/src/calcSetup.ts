/**
 * Stage 1 — CalcSetup:
 *   Collects character base stats, passive tree + cluster/jewel/timeless/tattoo mods,
 *   equipped items + local armour/weapon/rune resolution + flasks,
 *   pool-zeroing keystones + global auras/curses/buffs + Watcher's Eye,
 *   and build configuration (charges, onslaught, rage, custom mods) into a typed `CalcSetupResult`.
 */
import {
  KeywordFlag,
  ModFlag,
  type Build,
  type CalcOutput,
  type EquipmentSlotId,
  type GemDefinition,
  type Item,
  type Mod,
  type PassiveNode,
  type GameRuleset,
  type PassiveTreeData,
} from '@webpob/core';
import {
  getClassDef,
  getClusterNotable,
  getGemById,
  getPoe2RunesData,
  getRuleset,
  getTimelessJewelData,
  getTimelessLutBuffer,
  getTreeForGame,
} from '@webpob/data';
import { normalizeStatLineToEn, normalizeStatLineToPoe2En } from '@webpob/i18n';
import {
  applyPreStatAscendancyMechanics,
  computeSmallPassiveEffectMultiplier,
  scaleSmallPassiveMods,
} from './ascendancyMods.js';
import {
  applyPoolZeroingAndKeystoneRules,
  buildClusterSubgraphAdjacency,
  createTreeClusterNotableLookup,
  evaluateAllocatedClusterJewels,
  evaluateAurasAndWatchersEye,
} from './clusterAndReservation.js';
import {
  collectExtraSocketedEquipment,
  evaluateActiveFlasks,
  evaluatePoe2MagebloodLegacies,
  evaluateSpecialUniqueGearMechanics,
  scaleModLineByMultiplier,
  type SpecialUniqueGearResult,
} from './equipmentAndFlasks.js';
import { parseSocketedGemBonuses, resolveGemBonuses } from './gemBonus.js';
import {
  collectAllocatedAnointNodes,
  evaluateRadiusAndDistanceJewels,
  prunePoe2OrphanAllocations,
  resolveActiveSocketedJewels,
  scaleJewelModLines,
} from './jewelAndTreeSetup.js';
import { resolveItemEffectiveStats } from './localItem.js';
import { applyMountainsTeachings } from './martialArtistRuntime.js';
import { ModDB, evaluateAttributesTwoPass } from './modDb.js';
import { parseModLines } from './modParser.js';
import {
  evaluatePersistentBuffAndStanceSkills,
  isPoe2MetaGemDefinition,
  resolveEffectiveBuffGemLevel,
  resolveWarcryBuffTiming,
} from './multiPartAndMetaRuntime.js';
import { computePoe2BlasphemyCurseMultiplier, resolveEffectiveChargesAndRage } from './offenceUpgrade.js';
import { hasConfiguredPoe2Companion, injectCompiledGemMods } from './skillActorRuntime.js';
import {
  createBinaryDatasetTimelessLutLookup,
  evaluatePoe2UnbakedSocketedRunes,
  evaluateTattoosAndRunegrafts,
  evaluateTimelessJewels,
  resolvePoe2ItemLocalRuneLines,
} from './timelessAndTattooRuntime.js';
import {
  evaluateIngenuityAndRingBonuses,
  evaluatePerSocketItemModifiers,
  evaluatePreStatBuildEnablingUniques,
  type PreStatUniqueResult,
} from './uniqueMechanicsRuntime.js';
import {
  canWieldTwoHandedMartialInOneHand,
  canWieldWeaponInOneHand,
  countFilledSockets,
  expandPerPlayerLevelMods,
  expandPerSocketFilledMods,
  getActiveEquippedItems,
  getActiveWeapons,
  hasCantUseBodyArmour,
  injectChargeScaling,
  isKalandrasTouch,
  resolveGemLevelEntry,
  weaponTypeToModFlags,
} from './calcSharedHelpers.js';
import { getStructuredPassiveMods } from './statMatcher.js';
import { spiritSkillAvailability } from './spiritReservation.js';

export interface CalcSetupResult {
  attackShrines: boolean;
  db: ModDB;
  ruleset: GameRuleset;
  tree: PassiveTreeData;
  cfg: Build['config'];
  warnings: CalcOutput['warnings'];
  equippedItems: Array<{ slot: EquipmentSlotId; item: Item }>;
  nonFlaskEquippedForUniques: Array<{ slot: string; item: Item }>;
  allJewelItems: Item[];
  activeTreeNodes: Set<number>;
  allAllocatedNodeDefs: PassiveNode[];
  nodeOverrides: Record<number, { name?: string; stats: string[]; replaced?: boolean }>;
  expandPoe2LocalRunes: (slot: string, rawInItem: Item) => Item;
  bodyLocalArmour: number;
  bodyLocalEvasion: number;
  bodyLocalEs: number;
  helmetLocalArmour: number;
  helmetLocalEvasion: number;
  helmetLocalEs: number;
  glovesLocalArmour: number;
  glovesLocalEvasion: number;
  glovesLocalEs: number;
  bootsLocalArmour: number;
  bootsLocalEvasion: number;
  bootsLocalEs: number;
  shieldLocalArmour: number;
  shieldLocalEvasion: number;
  shieldLocalEs: number;
  focusLocalEs: number;
  usingShield: boolean;
  usingTwoHanded: boolean;
  timelessEval: ReturnType<typeof evaluateTimelessJewels>;
  uniqueGearResult: SpecialUniqueGearResult;
  preUniqueRes: PreStatUniqueResult;
  keystonePoolResult: ReturnType<typeof applyPoolZeroingAndKeystoneRules>;
  auraEval: ReturnType<typeof evaluateAurasAndWatchersEye>;
  auraMinionDb: ModDB;
  auraEnemyDb: ModDB;
  totalSpiritReserved: number;
  maxPower: number;
  maxFrenzy: number;
  maxEndurance: number;
  activePower: number;
  effEnemyDist: number;
  nightgripWardChaosPct: number;
}

export function runCalcSetup(build: Build): CalcSetupResult {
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
  const cfg = build.config;
  const poe2RunesDataset = build.game === 'poe2' ? getPoe2RunesData() : null;
  const refreshPoe2ItemRunesFromDataset = (item: Item): Item => {
    if (build.game !== 'poe2' || !poe2RunesDataset?.runes || !item.rawText || !/\{rune\}/i.test(item.rawText)) {
      return item;
    }
    const rawRuneMatches = [...item.rawText.matchAll(/^\s*Rune\s*[:：]\s*(.+?)\s*$/gim)]
      .map((m) => m[1]!.trim())
      .filter((r) => Boolean(r) && !/^none$/i.test(r));
    if (rawRuneMatches.length === 0) return item;
    const lowerDatasetKeys = new Set(Object.keys(poe2RunesDataset.runes).map((k) => k.trim().toLowerCase()));
    if (!rawRuneMatches.every((r) => lowerDatasetKeys.has(r.toLowerCase()))) {
      return item;
    }
    const staleRuneCounts = new Map<string, number>();
    for (const l of item.rawText.split(/\r?\n/)) {
      if (!/\{rune\}/i.test(l)) continue;
      const cleaned = l.replace(/\{[^}]*\}/g, '').trim().toLowerCase();
      if (!cleaned) continue;
      staleRuneCounts.set(cleaned, (staleRuneCounts.get(cleaned) ?? 0) + 1);
    }
    if (staleRuneCounts.size === 0) return item;
    const cleanedImplicits: string[] = [];
    for (const imp of item.implicits) {
      const key = imp.replace(/\{[^}]*\}/g, '').trim().toLowerCase();
      const rem = staleRuneCounts.get(key) ?? 0;
      if (rem > 0) {
        staleRuneCounts.set(key, rem - 1);
      } else {
        cleanedImplicits.push(imp);
      }
    }
    const cleanedRawText = item.rawText
      .split(/\r?\n/)
      .filter((l) => !/\{rune\}/i.test(l))
      .join('\n');
    return {
      ...item,
      implicits: cleanedImplicits,
      rawText: cleanedRawText,
      __poe2RunesRefreshed: true,
    } as Item;
  };
  const expandPoe2LocalRunes = (slot: string, rawInItem: Item): Item => {
    if (build.game !== 'poe2') return rawInItem;
    const item = refreshPoe2ItemRunesFromDataset(rawInItem);
    const localRuneLines = resolvePoe2ItemLocalRuneLines(slot, item, poe2RunesDataset);
    return localRuneLines.length > 0
      ? { ...item, implicits: [...localRuneLines, ...item.implicits] }
      : item;
  };

  // 1. Character base stats & level scaling
  db.setMultiplier('Level', build.level);
  db.addMod({ name: 'Str', type: 'BASE', value: classDef.baseStr, flags: 0, keywordFlags: 0, source: `Class: ${classDef.name.en}` });
  db.addMod({ name: 'Dex', type: 'BASE', value: classDef.baseDex, flags: 0, keywordFlags: 0, source: `Class: ${classDef.name.en}` });
  db.addMod({ name: 'Int', type: 'BASE', value: classDef.baseInt, flags: 0, keywordFlags: 0, source: `Class: ${classDef.name.en}` });

  db.addMod({
    name: 'Life',
    type: 'BASE',
    value: ruleset.baseLife + build.level * ruleset.lifePerLevel + ruleset.campaignLifeFlat,
    flags: 0,
    keywordFlags: 0,
    source: `Level ${build.level}`,
  });
  if (ruleset.campaignLifeIncPct > 0) {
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
  if (ruleset.campaignManaIncPct > 0) {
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
    source: 'Base',
  });
  db.addMod({
    name: 'Accuracy',
    type: 'BASE',
    value: Math.max(0, build.level - 1) * ruleset.accuracyPerLevel,
    flags: 0,
    keywordFlags: 0,
    source: `Level ${build.level}`,
  });
  if (ruleset.supportsSpirit) {
    db.addMod({
      name: 'Spirit',
      type: 'BASE',
      value: ruleset.baseSpirit,
      flags: 0,
      keywordFlags: 0,
      source: 'Campaign Base Spirit',
    });
  }

  // Endgame campaign resistance penalties
  if (build.game === 'poe2' && ruleset.endgameResistPenalty === -50) {
    // PoB 2 CalcSetup.lua: -60% Campaign Penalty + +10% per-element Act 1-3 Quest Bonus (net -50%)
    // Splitting them lets Smith of Kitava: Coal Stoker convert the +10% Fire quest bonus (+5% Cold/Lightning)
    db.addMod({ name: 'FireResist', type: 'BASE', value: -60, flags: 0, keywordFlags: 0, source: 'Campaign Penalty' });
    db.addMod({ name: 'ColdResist', type: 'BASE', value: -60, flags: 0, keywordFlags: 0, source: 'Campaign Penalty' });
    db.addMod({ name: 'LightningResist', type: 'BASE', value: -60, flags: 0, keywordFlags: 0, source: 'Campaign Penalty' });
    db.addMod({ name: 'FireResist', type: 'BASE', value: 10, flags: 0, keywordFlags: 0, source: 'Campaign Quest: Fire' });
    db.addMod({ name: 'ColdResist', type: 'BASE', value: 10, flags: 0, keywordFlags: 0, source: 'Campaign Quest: Cold' });
    db.addMod({ name: 'LightningResist', type: 'BASE', value: 10, flags: 0, keywordFlags: 0, source: 'Campaign Quest: Lightning' });
  } else {
    db.addMod({ name: 'FireResist', type: 'BASE', value: ruleset.endgameResistPenalty, flags: 0, keywordFlags: 0, source: 'Campaign Penalty' });
    db.addMod({ name: 'ColdResist', type: 'BASE', value: ruleset.endgameResistPenalty, flags: 0, keywordFlags: 0, source: 'Campaign Penalty' });
    db.addMod({ name: 'LightningResist', type: 'BASE', value: ruleset.endgameResistPenalty, flags: 0, keywordFlags: 0, source: 'Campaign Penalty' });
  }
  if (ruleset.endgameChaosResistPenalty !== 0) {
    db.addMod({ name: 'ChaosResist', type: 'BASE', value: ruleset.endgameChaosResistPenalty, flags: 0, keywordFlags: 0, source: 'Campaign Penalty' });
  }

  // Base max resists & crit multi
  db.addMod({ name: 'FireResistMax', type: 'BASE', value: ruleset.defaultMaxResist, flags: 0, keywordFlags: 0, source: 'Base' });
  db.addMod({ name: 'ColdResistMax', type: 'BASE', value: ruleset.defaultMaxResist, flags: 0, keywordFlags: 0, source: 'Base' });
  db.addMod({ name: 'LightningResistMax', type: 'BASE', value: ruleset.defaultMaxResist, flags: 0, keywordFlags: 0, source: 'Base' });
  db.addMod({ name: 'ChaosResistMax', type: 'BASE', value: ruleset.defaultMaxResist, flags: 0, keywordFlags: 0, source: 'Base' });
  db.addMod({ name: 'CritMultiplier', type: 'BASE', value: ruleset.baseCritMultiplier, flags: 0, keywordFlags: 0, source: 'Base' });
  db.addMod({ name: 'MovementSpeed', type: 'BASE', value: 100, flags: 0, keywordFlags: 0, source: 'Base' });

  // PoE 1 Bandit bonuses
  if (build.game === 'poe1' && build.bandit) {
    if (build.bandit === 'Alira') {
      db.addMods(parseModLines(['+15% to all Elemental Resistances'], 'Bandit: Alira'));
    } else if (build.bandit === 'Oak') {
      db.addMods(parseModLines(['+40 to maximum Life'], 'Bandit: Oak'));
    } else if (build.bandit === 'Kraityn') {
      db.addMods(parseModLines(['8% increased Movement Speed'], 'Bandit: Kraityn'));
    }
  }

  // 2. Passive Skill Tree (Shared + PoE 1 cluster subgraph IDs + PoE 2 active weapon set nodes + Anoints + Jewels + Radius/Tattoos)
  const activeTreeNodes = new Set<number>(build.tree.allocatedNodeIds);
  for (const cid of build.tree.clusterNodeIds ?? []) {
    activeTreeNodes.add(cid);
  }
  if (ruleset.supportsWeaponSetPassives) {
    const setNodes =
      build.activeWeaponSet === 2
        ? build.tree.weaponSet2NodeIds
        : build.tree.weaponSet1NodeIds;
    for (const id of setNodes) {
      activeTreeNodes.add(id);
    }
  }

  if (build.game === 'poe2' && Object.keys(tree.nodes).length > 50) {
    prunePoe2OrphanAllocations(build, tree, activeTreeNodes);
  }
  const anointNodes = collectAllocatedAnointNodes(build, tree, activeTreeNodes);
  const activeSocketedJewels = resolveActiveSocketedJewels(build, tree, activeTreeNodes);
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
    if (/split personality/i.test(jewel.name)) {
      return { nodeId, jewel };
    }
    let socketEffectPct = 0;
    const sockNode = tree.nodes[nodeId];
    if (sockNode) {
      for (const st of sockNode.stats ?? []) {
        const mSockEff = st.match(
          /^(\d+)% increased Effect of (?:bonuses gained from |the )?Socketed Jewel$/i,
        );
        if (mSockEff) socketEffectPct += Number(mSockEff[1]);
      }
    }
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
  const radiusJewelEval = evaluateRadiusAndDistanceJewels(
    scaledRadiusJewels,
    tree,
    activeTreeNodesForRadius,
    classStartIdForRadius,
    clusterAdjacency.size > 0 ? clusterAdjacency : undefined,
    build.tree.nodeOverrides,
  );
  const timelessDataset = getTimelessJewelData(build.game);
  const timelessLutLookup = createBinaryDatasetTimelessLutLookup(
    timelessDataset,
    getTimelessLutBuffer,
  );
  const timelessEval = evaluateTimelessJewels(activeSocketedJewels, tree,
    build.game === 'poe1' ? activeTreeNodesForRadius : activeTreeNodes, {
    game: build.game,
    lutLookup: timelessLutLookup,
    useOfficialSmallNodeRules: Boolean(timelessDataset),
    classId: build.classId,
    ascendancyId: build.ascendancyId,
  });
  const tattooEval = evaluateTattoosAndRunegrafts(build, tree, activeTreeNodes, {
    socketedJewels: activeSocketedJewels,
    skipNativelyParsedRunegraftStats: true,
  });

  const allAllocatedNodeDefs = [
    ...[...activeTreeNodes]
      .filter(
        (id) =>
          !radiusJewelEval.suppressedNodeIds.has(id) && !timelessEval.suppressedNodeIds.has(id),
      )
      .map((id) => tree.nodes[id])
      .filter((n): n is NonNullable<typeof n> => Boolean(n)),
    ...anointNodes.filter((node) => build.game !== 'poe1' || !timelessEval.suppressedNodeIds.has(node.id)),
  ];
  const smallPassiveMult = computeSmallPassiveEffectMultiplier(allAllocatedNodeDefs);

  const attrOverrides = build.tree.attributeOverrides ?? {};
  const nodeOverrides = build.tree.nodeOverrides ?? {};
  const resolvePoe2ClassOption = (node: { classOptions?: Record<string, { name: string; stats: string[] }> }) => {
    if (build.game !== 'poe2' || !node.classOptions) return undefined;
    return (
      (build.ascendancyId ? node.classOptions[build.ascendancyId] : undefined) ??
      (build.classId ? node.classOptions[build.classId] : undefined)
    );
  };
  for (const nodeId of activeTreeNodes) {
    if (radiusJewelEval.suppressedNodeIds.has(nodeId) || timelessEval.suppressedNodeIds.has(nodeId)) {
      continue;
    }
    const node = tree.nodes[nodeId];
    if (!node) continue;
    const tattooOverride = nodeOverrides[nodeId];
    const poe2ClassOpt = !tattooOverride ? resolvePoe2ClassOption(node) : undefined;
    const rawNodeStats = tattooOverride
      ? tattooOverride.stats
      : poe2ClassOpt
        ? poe2ClassOpt.stats
        : node.stats;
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
    const splitEffectiveStats = rawEffectiveStats.flatMap((line) =>
      line
        .replace(/\r?\n(?=[a-z])/g, ' ')
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean),
    );
    const effectiveStats =
      build.game === 'poe2' &&
      splitEffectiveStats.length >= 2 &&
      /^(?:Storm and Plant|Plant and Storm) Spells(?:\s+you cast yourself)?:$/i.test(splitEffectiveStats[0]!)
        ? splitEffectiveStats.slice(1).map((sub) => `${splitEffectiveStats[0]} ${sub}`)
        : splitEffectiveStats;
    // Supply game context only for the changed speed/burning rules, preserving
    // legacy passive parsing for unrelated game-exclusive phrasing.
    const gameAwareStats = effectiveStats.filter((line) => (build.game === 'poe2' && /Reservation|Spirit/i.test(line)) || /^\d+% (?:increased|more|less) (?:Attack and Cast Speed|Burning Damage|Effect of your Mark Skills)$/i.test(normalizeStatLineToEn(line)));
    const nodeSource = `Tree: ${tattooOverride?.name ?? node.name.en}`;
    let parsedNodeMods = [
      ...parseModLines(effectiveStats.filter((line) => !gameAwareStats.includes(line)), nodeSource),
      ...parseModLines(gameAwareStats, nodeSource, { game: build.game }),
    ];
    // Use structured passive data only when the explicit parser found no mods.
    if (parsedNodeMods.length === 0 && !tattooOverride && !poe2ClassOpt && !chosenAttr) {
      const structured = getStructuredPassiveMods(build.game, nodeId, nodeSource);
      if (structured && structured.mods.length > 0) {
        parsedNodeMods = structured.mods;
      }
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
      node.kind === 'small' && !node.ascendancyId && (build.game === 'poe2' || !isAttributeTravelSmall);
    db.addMods(
      isRegularSmall && smallPassiveMult !== 1
        ? scaleSmallPassiveMods(parsedNodeMods, smallPassiveMult)
        : parsedNodeMods,
    );
    if (build.game === 'poe1') {
      const nodeSrc = `Tree: ${tattooOverride?.name ?? node.name.en}`;
      for (const st of effectiveStats) {
        const cleanSt = st.replace(/\s+/g, ' ').trim();
        const mMinAs = cleanSt.match(/^Your Action Speed is at least (\d+)% of base value$/i);
        if (mMinAs) {
          db.addMod({ name: 'MinimumActionSpeed', type: 'MAX', value: Number(mMinAs[1]), flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        if (/^Energy Shield Leech effects(?: from Attacks)? are not removed (?:when Energy Shield is Filled|at Full Energy Shield)$/i.test(cleanSt)) {
          db.addMod({ name: 'CanLeechEnergyShieldOnFullEnergyShield', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        // Champion: Master of Metal (`Impales you inflict last 1 additional Hit`, `6 to 12 added Physical Damage for each Impale on Enemy`)
        const mImpLast = cleanSt.match(/^Impales you inflict last (\d+) additional Hits?$/i);
        if (mImpLast && !parsedNodeMods.some((m) => m.name === 'ImpaleStacksMax')) {
          db.addMod({ name: 'ImpaleStacksMax', type: 'BASE', value: Number(mImpLast[1]), flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        const mImpPhys = cleanSt.match(
          /^(?:You and nearby Allies )?deal (\d+) to (\d+) added Physical Damage for each Impale on Enemy$/i,
        );
        if (mImpPhys) {
          db.addMod({ name: 'MasterOfMetalPhysMinPerImpale', type: 'BASE', value: Number(mImpPhys[1]), flags: 0, keywordFlags: 0, source: nodeSrc });
          db.addMod({ name: 'MasterOfMetalPhysMaxPerImpale', type: 'BASE', value: Number(mImpPhys[2]), flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        // Champion: Unstoppable Hero (`3% more Armour and Evasion Rating per Fortification above 20`, `3% increased Attack Speed per Fortification above 20`)
        const mFortDef = cleanSt.match(/^(\d+)% more Armour and Evasion Rating per Fortification above (\d+)$/i);
        if (mFortDef) {
          db.addMod({ name: 'MoreArmourEvasionPerFortAbove', type: 'BASE', value: Number(mFortDef[1]), flags: 0, keywordFlags: 0, source: nodeSrc });
          db.addMod({ name: 'FortAboveThreshold', type: 'MAX', value: Number(mFortDef[2]), flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        const mFortAs = cleanSt.match(/^(\d+)% increased Attack Speed per Fortification above (\d+)$/i);
        if (mFortAs) {
          db.addMod({ name: 'AttackSpeedPerFortAbove', type: 'BASE', value: Number(mFortAs[1]), flags: 0, keywordFlags: 0, source: nodeSrc });
          db.addMod({ name: 'FortAboveThreshold', type: 'MAX', value: Number(mFortAs[2]), flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        // Assassin: Ambush and Assassinate / Knife in the Back (`Critical Strikes have Culling Strike`)
        if (/^Critical Strikes have Culling Strike$/i.test(cleanSt) && !parsedNodeMods.some((m) => m.name === 'CritCullingStrike' || m.name === 'CritCanCull')) {
          db.addMod({ name: 'CritCullingStrike', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        // Elementalist: Mastermind of Discord (`Exposure you inflict applies an extra -25% to the affected Resistance`)
        const mMastermindExp = cleanSt.match(/^Exposure you inflict applies an extra -(\d+)% to the affected Resistance$/i);
        if (mMastermindExp && !parsedNodeMods.some((m) => m.name === 'ExtraExposure')) {
          db.addMod({ name: 'ExtraExposure', type: 'BASE', value: Number(mMastermindExp[1]), flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        // Assassin: Noxious Strike (`5% increased Poison Duration for each Poison you have inflicted Recently`)
        const mNoxDur = cleanSt.match(/^(\d+)% increased Poison Duration for each Poison you have inflicted Recently$/i);
        if (mNoxDur) {
          db.addMod({ name: 'PoisonDurationPerRecentPoison', type: 'BASE', value: Number(mNoxDur[1]), flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        // Mark the Prey (`Marked Enemy takes 10% increased Damage`)
        const mMarkPrey = cleanSt.match(/^Marked Enemy takes (\d+)% increased Damage$/i);
        if (mMarkPrey && !parsedNodeMods.some((m) => m.name === 'EnemyDamageTaken' || m.name === 'DamageTaken')) {
          db.addMod({ name: 'MarkedEnemyDamageTaken', type: 'BASE', value: Number(mMarkPrey[1]), flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        // Runegraft of Stability: "Your Lucky or Unlucky effects are instead Unexciting" (`CalcOffence.lua:3157-3160`, `3516-3519`)
        if (/^Your Lucky or Unlucky effects are instead Unexciting$/i.test(cleanSt)) {
          db.addMod({ name: 'Unexciting', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        // PoE 1 Dual Wield Mastery & Consecrated Ground Accuracy (`CalcSetup.lua:648`, `CalcPerform.lua:823`)
        if (/^Inherent Attack Speed bonus from Dual Wielding is Doubled/i.test(cleanSt)) {
          db.addMod({ name: 'DoubledInherentDualWieldingSpeed', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        const mConsAcc = cleanSt.match(/^Consecrated Ground you create grants (\d+)% increased Accuracy Rating/i);
        if (mConsAcc) {
          db.addMod({ name: 'ConsecratedGroundAlsoAccuracy', type: 'INC', value: Number(mConsAcc[1]), flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
      }
    } else if (build.game === 'poe2') {
      const nodeSrc = `Tree: ${tattooOverride?.name ?? node.name.en}`;
      for (const st of effectiveStats) {
        const cleanSt = st.trim();
        // PoE 2 Stormweaver Scouring Winds & Exposure extra penetration notables
        const mExtraAllExp = cleanSt.match(
          /^Exposure you inflict lowers the affected Resistance by an additional (\d+)%$/i,
        );
        if (mExtraAllExp) {
          db.addMod({ name: 'ExtraExposure', type: 'BASE', value: Number(mExtraAllExp[1]), flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        const mExtraElExp = cleanSt.match(
          /^(Fire|Cold|Lightning) Exposure you inflict lowers Total \1 Resistance by an extra (\d+)%$/i,
        );
        if (mExtraElExp) {
          const elCap = mExtraElExp[1]!.charAt(0).toUpperCase() + mExtraElExp[1]!.slice(1).toLowerCase();
          db.addMod({ name: `Extra${elCap}Exposure`, type: 'BASE', value: Number(mExtraElExp[2]), flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        const mCurseMag = cleanSt.match(/^(\d+)% increased (?:Magnitude of Curses you inflict|Curse Magnitudes?)$/i);
        if (mCurseMag && !parsedNodeMods.some((m) => m.name === 'CurseEffect')) {
          db.addMod({ name: 'CurseEffect', type: 'INC', value: Number(mCurseMag[1]), flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        const mShockMag = cleanSt.match(/^(\d+)% increased (?:Magnitude of Shock you inflict|Shock Magnitudes?)$/i);
        if (mShockMag && !parsedNodeMods.some((m) => m.name === 'ShockEffect' || m.name === 'ShockMagnitude' || m.name === 'EnemyShockMagnitude')) {
          db.addMod({ name: 'ShockEffect', type: 'INC', value: Number(mShockMag[1]), flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        const mWitherMag = cleanSt.match(/^(\d+)% increased (?:Withered Magnitudes?|Magnitude of Withered you inflict)$/i);
        if (mWitherMag && !parsedNodeMods.some((m) => m.name === 'WitherEffect')) {
          db.addMod({ name: 'WitherEffect', type: 'INC', value: Number(mWitherMag[1]), flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        const mLuckyEl = cleanSt.match(/^(\d+)% chance for (Lightning|Fire|Cold|Physical|Chaos) Damage with Hits to be Lucky$/i);
        if (mLuckyEl && !parsedNodeMods.some((m) => /LuckyHits/i.test(m.name))) {
          const elCap = mLuckyEl[2]!.charAt(0).toUpperCase() + mLuckyEl[2]!.slice(1).toLowerCase();
          db.addMod({ name: `${elCap}LuckyHitsChance`, type: 'BASE', value: Number(mLuckyEl[1]), flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        const mSpellCritDmg = cleanSt.match(/^(\d+)% increased Critical Spell Damage Bonus$/i);
        if (mSpellCritDmg && !parsedNodeMods.some((m) => m.name === 'CritDamageBonusInc' || m.name === 'CritMultiplier')) {
          db.addMod({ name: 'CritDamageBonusInc', type: 'INC', value: Number(mSpellCritDmg[1]), flags: ModFlag.Spell, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        // PoE 2 Guardian of the Wilds / Random Element extra damage (`Gain 5% of Damage as Extra Damage of a random Element`)
        const mRandEle = cleanSt.match(/^Gain (\d+)% of Damage as Extra Damage of a random Element$/i);
        if (mRandEle && !parsedNodeMods.some((m) => m.name === 'DamageGainAsFire' || m.name === 'DamageGainAsCold' || m.name === 'DamageGainAsLightning')) {
          const third = Number(mRandEle[1]) / 3;
          for (const el of ['Fire', 'Cold', 'Lightning'] as const) {
            db.addMod({ name: `DamageGainAs${el}`, type: 'BASE', value: third, flags: 0, keywordFlags: 0, source: nodeSrc });
          }
          continue;
        }
        // PoE 2 Inspiring Ally: "Increases and Reductions to Companion Damage also apply to you"
        // (Note: `Companions deal X% increased Damage` & `while your Companion is in your Presence` are already parsed by modParserPoe2)
        if (/^Increases and Reductions to Companion Damage also apply to you$/i.test(cleanSt)) {
          db.addMod({ name: 'CompanionDamageAppliesToPlayer', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: nodeSrc });
          continue;
        }
        // PoE 2 Warbringer Greatwolf's Howl: "Ignore Warcry Cooldowns"
        if (/^Ignore Warcry Cooldowns$/i.test(cleanSt)) {
          db.addMod({ name: 'WarcryNoCooldown', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: nodeSrc });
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
            source: nodeSrc,
            tags: [{ type: 'Condition', var: 'TriggeredSkillRecently' }],
          });
          continue;
        }
      }
    }
  }

  // Allocated Anoint / Megalomaniac / Forbidden Flame+Flesh Notables
  for (const anointNode of anointNodes) {
    if (build.game === 'poe1' && timelessEval.suppressedNodeIds.has(anointNode.id)) continue;
    db.addMods(parseModLines(anointNode.stats, `Anoint: ${anointNode.name.en}`));
  }

  // Mastery effects chosen on PoE 1 mastery nodes
  for (const [nodeIdStr, statText] of Object.entries(build.tree.masteryEffects ?? {})) {
    if (!statText) continue;
    // Runegrafts replace the node's chosen mastery; its original effect no
    // longer applies alongside the replacement stats parsed above.
    if (build.game === 'poe1' && build.tree.nodeOverrides?.[Number(nodeIdStr)]) continue;
    const node = tree.nodes[Number(nodeIdStr)];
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
    const passthroughMasteryLines: string[] = [];
    for (const ml of masteryLines) {
      const cleanMl = ml.trim();
      if (build.game === 'poe1') {
        const mNbCrit = cleanMl.match(
          /^Elusive also grants \+(\d+)% to Critical Strike Multiplier for Skills Supported by Nightblade$/i,
        );
        if (mNbCrit) {
          db.addMod({ name: 'NightbladeElusiveCritMultiplier', type: 'BASE', value: Number(mNbCrit[1]), flags: 0, keywordFlags: 0, source: masterySrc });
          continue;
        }
        const mNbEff = cleanMl.match(
          /^Skills Supported by Nightblade have (\d+)% increased Effect of Elusive$/i,
        );
        if (mNbEff) {
          db.addMod({ name: 'NightbladeSupportedElusiveEffect', type: 'INC', value: Number(mNbEff[1]), flags: 0, keywordFlags: 0, source: masterySrc });
          continue;
        }
        const mExpMin = cleanMl.match(
          /^Exposure you inflict applies at least -(\d+)% to the affected Resistance$/i,
        );
        if (mExpMin) {
          // Emit ExposureMin OVERRIDE directly (do NOT pass to parseModLines, which misparses this as ExtraExposure +18!)
          db.addMod({ name: 'ExposureMin', type: 'OVERRIDE', value: -Number(mExpMin[1]), flags: 0, keywordFlags: 0, source: masterySrc });
          continue;
        }
        // Wand Mastery: "Wand Attacks fire an additional Projectile"
        if (/^Wand Attacks fire an additional Projectile$/i.test(cleanMl)) {
          db.addMod({ name: 'ProjectileCount', type: 'BASE', value: 1, flags: ModFlag.Wand, keywordFlags: 0, source: masterySrc });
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
            source: masterySrc,
            tags: [{ type: 'PerStat', stat: 'EnergyShieldOnWeapon 2', div: Number(mShieldEsCrit[2]) }],
          });
          continue;
        }
        // Energy Shield Mastery: "100% increased Energy Shield from Equipped Helmet"
        const mHelmEs = cleanMl.match(/^(\d+)% increased Energy Shield from Equipped Helmet$/i);
        if (mHelmEs) {
          db.addMod({ name: 'EnergyShieldFromHelmet', type: 'INC', value: Number(mHelmEs[1]), flags: 0, keywordFlags: 0, source: masterySrc });
          continue;
        }
        // Critical Mastery: "+3 to Level of all Critical Support Gems"
        const mCritSupLv = cleanMl.match(/^\+(\d+) to Level of all Critical Support Gems$/i);
        if (mCritSupLv) {
          db.addMod({ name: 'GemLevelSup:critical', type: 'BASE', value: Number(mCritSupLv[1]), flags: 0, keywordFlags: 0, source: masterySrc });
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
            source: masterySrc,
            tags: [{ type: 'Condition', var: 'EnemyRareOrUnique' }],
          });
          continue;
        }
        // Mine Mastery: "Each Mine applies 2% increased Damage taken to Enemies near it, up to 10%"
        const mMineTaken = cleanMl.match(
          /^Each Mine applies (\d+)% increased Damage taken to Enemies near it, up to (\d+)%$/i,
        );
        if (mMineTaken) {
          db.addMod({ name: 'MineNearbyEnemyDmgTakenCap', type: 'BASE', value: Number(mMineTaken[2]), flags: 0, keywordFlags: 0, source: masterySrc });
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
            source: masterySrc,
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
            source: masterySrc,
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
            source: masterySrc,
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
            source: masterySrc,
            tags: [{ type: 'Condition', var: 'EnemyHaveEnergyShield' }],
          });
          continue;
        }
      }
      passthroughMasteryLines.push(ml);
    }
    if (passthroughMasteryLines.length > 0) {
      db.addMods(parseModLines(passthroughMasteryLines, masterySrc));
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
    let socketEffectPct = 0;
    const sockNode = tree.nodes[nodeId];
    if (sockNode) {
      for (const st of sockNode.stats ?? []) {
        const mSockEff = st.match(
          /^(\d+)% increased Effect of (?:bonuses gained from |the )?Socketed Jewel$/i,
        );
        if (mSockEff) socketEffectPct += Number(mSockEff[1]);
      }
    }
    const scaled = scaleJewelModLines(jewel, allJewelItems, build.game, socketEffectPct);
    const isGrandSpectrumLine = (l: string): boolean =>
      build.game === 'poe2' && /\bper\s+(?:socketed\s+)?Grand\s+Spectrum$/i.test(l.replace(/\{[^}]*\}/g, '').trim());
    const jewelImpsForParse = scaled.implicits.filter((l) => !isGrandSpectrumLine(l));
    const jewelExpsForParse = scaled.explicits.filter((l) => !isGrandSpectrumLine(l));
    const parsedJewelImps = parseModLines(jewelImpsForParse, `${src} [Implicit]`, { game: build.game });
    const parsedJewelExps = !evaluatedClusterSocketIds.has(nodeId) ? parseModLines(jewelExpsForParse, src, { game: build.game }) : [];
    db.addMods(parsedJewelImps);
    if (parsedJewelExps.length > 0) {
      db.addMods(parsedJewelExps);
    }
    if (build.game === 'poe1' && !evaluatedClusterSocketIds.has(nodeId)) {
      const parsedJewelAll = [...parsedJewelImps, ...parsedJewelExps];
      for (const rawLine of [...jewel.implicits, ...jewel.explicits]) {
        const cleanLine = rawLine.replace(/\{[^}]*\}/g, '').trim();
        const mLuckyJewel = cleanLine.match(
          /^(Lightning|Fire|Cold|Physical|Chaos)?\s*Damage with Hits is Lucky(?:\s+if\s+(.+))?$/i,
        );
        if (mLuckyJewel && !parsedJewelAll.some((m) => /LuckyHits/i.test(m.name))) {
          const condText = mLuckyJewel[2]?.trim() ?? '';
          const condActive =
            !condText ||
            /\{mutated\}/i.test(rawLine) ||
            (/blocked.*recently/i.test(condText) && Boolean(cfg.rawInputs?.conditionBlockedSpellRecently || cfg.rawInputs?.conditionBlockedRecently));
          if (condActive) {
            if (mLuckyJewel[1]) {
              const elCap = mLuckyJewel[1].charAt(0).toUpperCase() + mLuckyJewel[1].slice(1).toLowerCase();
              db.addMod({ name: `${elCap}LuckyHitsChance`, type: 'BASE', value: 100, flags: 0, keywordFlags: 0, source: src });
            } else {
              db.addMod({ name: 'LuckyHits', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: src });
            }
          }
        }
      }
    }
  }

  // Radius & Distance Jewel synthetic grants (Time-Lost, Against the Darkness, Light of Meaning, Might of the Meek, Split Personality, Attr Conversion)
  for (const entry of radiusJewelEval.addedStatLines) {
    db.addMods(parseModLines(entry.lines, entry.source));
  }
  if (radiusJewelEval.addedMods.length > 0) {
    db.addMods(radiusJewelEval.addedMods);
  }
  // Timeless Jewel synthetic grants & Conqueror Keystones + Tattoos & Runegrafts
  for (const entry of timelessEval.addedStatLines) {
    db.addMods(parseModLines(entry.lines, entry.source));
  }
  if (timelessEval.addedMods.length > 0) {
    db.addMods(timelessEval.addedMods);
  }
  for (const entry of tattooEval.addedStatLines) {
    db.addMods(parseModLines(entry.lines, entry.source));
  }
  if (tattooEval.addedMods.length > 0) {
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
  const canWield2HIn1H = canWieldTwoHandedMartialInOneHand(build, allAllocatedNodeDefs);
  const cantUseBodyArmour = hasCantUseBodyArmour(build);
  const mainWeaponSlot = build.game === 'poe2' && build.activeWeaponSet === 2 ? 'Weapon 1 Swap' : 'Weapon 1';
  const offWeaponSlot = build.game === 'poe2' && build.activeWeaponSet === 2 ? 'Weapon 2 Swap' : 'Weapon 2';
  const mainWeaponResolved = activeWeapons.main
    ? resolveItemEffectiveStats(expandPoe2LocalRunes(mainWeaponSlot, activeWeapons.main), build.game).weaponStats
    : undefined;
  const offWeaponResolved = activeWeapons.off
    ? resolveItemEffectiveStats(expandPoe2LocalRunes(offWeaponSlot, activeWeapons.off), build.game).weaponStats
    : undefined;
  const mainFitsOneHand = canWieldWeaponInOneHand(mainWeaponResolved, canWield2HIn1H);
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
    db.addMod({
      name: 'BlockChance',
      type: 'BASE',
      value: hasDoubledDwBonuses ? 40 : 20,
      flags: 0,
      keywordFlags: 0,
      source: hasDoubledDwBonuses ? 'Dual Wielding (Doubled)' : 'Dual Wielding',
    });
  }

  // 3. Equipped Items & Active Utility Flasks (with PoB-authentic Local Armour/Weapon resolution)
  const equippedItems = getActiveEquippedItems(build);
  // PoE 2 Shaman ascendancy ("Shaman" / 萨满) unlocks Bonded ("Bonded:" / "羁绊：") modifiers on all items.
  // Items with "gain the benefits of their Bonded modifiers" unlock Bonded modifiers locally on that item only.
  // Per PoB2 CalcSetup.lua:1143 (`canUseBonded = nodesModsList:Flag(nil, "CanUseBonded")`), global Bonded
  // modifiers require Druid Shaman's `Wisdom of the Maji` notable (not merely choosing the Shaman ascendancy).
  const allowBonded =
    build.game === 'poe2' &&
    allAllocatedNodeDefs.some(
      (n) =>
        n.name.en.trim().toLowerCase() === 'wisdom of the maji' ||
        (n.stats ?? []).some((s) => /gain the benefits of bonded modifiers/i.test(s)),
    );
  const importedTreeVersion = build.tree.treeVersion.match(/^(\d+)[_.](\d+)/);
  const legacyAdditiveQuality = build.game === 'poe1' && importedTreeVersion !== null &&
    Number(importedTreeVersion[1]) === 3 && Number(importedTreeVersion[2]) < 25;
  const itemModOpts = { allowBonded, game: build.game, legacyAdditiveQuality, playerLevel: build.level };
  const hasNecromanticAegis =
    build.game === 'poe1' &&
    allAllocatedNodeDefs.some((n) => n.name.en.trim().toLowerCase() === 'necromantic aegis');
  const hasNecromanticTalisman =
    build.game === 'poe2' &&
    allAllocatedNodeDefs.some((n) => n.name.en.trim().toLowerCase() === 'necromantic talisman');
  const necromanticAegisMods: Mod[] = [];
  const nonFlaskEquippedForUniques: Array<{ slot: string; item: Item }> = [];
  let bodyLocalArmour = 0;
  let bodyLocalEvasion = 0;
  let bodyLocalEs = 0;
  let bodyArmourRarity: Item['rarity'] | undefined;
  let helmetLocalArmour = 0;
  let helmetLocalEvasion = 0;
  let helmetLocalEs = 0;
  let glovesLocalArmour = 0;
  let glovesLocalEvasion = 0;
  let glovesLocalEs = 0;
  let bootsLocalArmour = 0;
  let bootsLocalEvasion = 0;
  let bootsLocalEs = 0;
  let shieldLocalArmour = 0;
  let shieldLocalEvasion = 0;
  let shieldLocalEs = 0;
  let focusLocalEs = 0;
  let beltCharmSlots = 0;
  let corruptedEquippedCount = 0;
  let usingShield = false;
  let shieldBaseBlock = 0;
  let bodyArmourEquipped = false;
  let bodyArmourHasLifeMod = false;
  let totalSocketFilledCount = 0;
  let bodyArmourFilledRunes = 0;
  const socketColorTotals = { R: 0, G: 0, B: 0, W: 0 };
  const socketColorBySlot: Record<string, { R: number; G: number; B: number; W: number }> = {};
  const influenceCounts: Record<string, number> = {
    ShaperItem: 0,
    ElderItem: 0,
    CrusaderItem: 0,
    HunterItem: 0,
    RedeemerItem: 0,
    WarlordItem: 0,
    ExarchItem: 0,
    EaterItem: 0,
  };
  const slotAttrReqs: Record<string, { str: number; dex: number; int: number }> = {};
  let yndasStandWardPct = 0;
  let yndasStandReplacesBodyDef = false;
  let nightgripWardChaosPct = 0;
  for (const { slot, item: rawItem } of equippedItems) {
    if (cantUseBodyArmour && slot === 'Body Armour') {
      // Disabled by items such as The Bringer of Rain ("Can't use Body Armour" / "Can't use Chest armour")
      continue;
    }
    // Two-handed main-hand weapons disable off-hand shields/foci/weapons (except Bow + Quiver or Giant's Blood 1H wield)
    if (slot === offWeaponSlot && mainWeaponResolved && !mainFitsOneHand) {
      const offIsQuiver = /quiver/i.test(rawItem.baseName);
      const lordAllowsSceptre = build.game === 'poe2' && mainWeaponResolved.weaponType === 'Talisman' &&
        db.flag('LordOfTheWilds') && /Sceptre/i.test(rawItem.baseName) && rawItem.rarity !== 'UNIQUE';
      const instrumentsAllowsFocus = build.game === 'poe2' && mainWeaponResolved.weaponType === 'Staff' &&
        /Focus/i.test(rawItem.baseName) && allAllocatedNodeDefs.some(node => node.name.en === 'Instruments of Power');
      if (!(mainWeaponResolved.weaponType === 'Bow' && offIsQuiver) && !lordAllowsSceptre && !instrumentsAllowsFocus) {
        continue;
      }
    }
    if (!slot.startsWith('Flask ') && !slot.startsWith('Charm ') && rawItem.corrupted) {
      corruptedEquippedCount++;
    }
    let item = rawItem;
    let mirroredLabel = '';
    if ((slot === 'Ring 1' || slot === 'Ring 2') && isKalandrasTouch(rawItem)) {
      const oppositeSlot: EquipmentSlotId = slot === 'Ring 1' ? 'Ring 2' : 'Ring 1';
      const oppositeId = build.equipped[oppositeSlot];
      const oppositeItem = oppositeId ? build.items[oppositeId] : undefined;
      if (oppositeItem && !isKalandrasTouch(oppositeItem)) {
        item = oppositeItem;
        mirroredLabel = ` → ${oppositeItem.name}`;
      }
    }
    if (slot.startsWith('Flask ')) {
      // Flasks are evaluated after equipment & tree via `evaluateActiveFlasks` (supports Mageblood & FlaskEffect scaling)
      continue;
    }
    if (slot.startsWith('Charm ')) {
      // PoE 2 Charms only grant combat effects when explicitly toggled active; equipped charms do not passively apply
      if (!build.activeFlaskSlots?.[slot]) {
        continue;
      }
    }
    const isNecromanticAegisShield =
      hasNecromanticAegis &&
      slot === 'Weapon 2' &&
      (Boolean(item.armourStats) || /shield|buckler/i.test(item.baseName));
    if (isNecromanticAegisShield) {
      const aegisSrc = `Necromantic Aegis (Shield): ${item.name}`;
      const aegisResolved = resolveItemEffectiveStats(item, build.game);
      if (aegisResolved.armourStats?.armour) {
        necromanticAegisMods.push({ name: 'Armour', type: 'BASE', value: aegisResolved.armourStats.armour, flags: 0, keywordFlags: 0, source: aegisSrc });
      }
      if (aegisResolved.armourStats?.evasion) {
        necromanticAegisMods.push({ name: 'Evasion', type: 'BASE', value: aegisResolved.armourStats.evasion, flags: 0, keywordFlags: 0, source: aegisSrc });
      }
      if (aegisResolved.armourStats?.energyShield) {
        necromanticAegisMods.push({ name: 'EnergyShield', type: 'BASE', value: aegisResolved.armourStats.energyShield, flags: 0, keywordFlags: 0, source: aegisSrc });
      }
      if (aegisResolved.armourStats?.blockChance) {
        necromanticAegisMods.push({ name: 'BlockChance', type: 'BASE', value: aegisResolved.armourStats.blockChance, flags: 0, keywordFlags: 0, source: aegisSrc });
      }
      necromanticAegisMods.push(
        ...parseModLines(aegisResolved.globalImplicits, `${aegisSrc} [Implicit]`),
        ...parseModLines(aegisResolved.globalExplicits, aegisSrc),
      );
      continue;
    }
    if (hasNecromanticTalisman && slot === 'Amulet') {
      const talismanSrc = `Necromantic Talisman (Amulet): ${item.name}`;
      const talismanResolved = resolveItemEffectiveStats(item, build.game, itemModOpts);
      necromanticAegisMods.push(
        ...parseModLines(talismanResolved.globalImplicits, `${talismanSrc} [Implicit]`),
        ...parseModLines(talismanResolved.globalExplicits, talismanSrc),
      );
      continue;
    }
    const refreshedItem = refreshPoe2ItemRunesFromDataset(item);
    nonFlaskEquippedForUniques.push({ slot, item: refreshedItem });
    const src = `Item (${slot}): ${rawItem.name}${mirroredLabel}`;
    const runeExpandedItem = expandPoe2LocalRunes(slot, refreshedItem);
    const levelExpandedItem: Item = {
      ...runeExpandedItem,
      implicits: expandPerPlayerLevelMods(runeExpandedItem.implicits, build.level),
      explicits: expandPerPlayerLevelMods(runeExpandedItem.explicits, build.level),
    };
    // Upstream PoB 2 Item.lua:2232-2240: `Idols socketed in this item gain the benefits of their Bonded modifiers`
    // is handled per-Idol inside `resolveItemEffectiveStats` (`unlockSocketedIdolBondedLines`); do NOT set
    // `allowBonded: true` for the whole item, otherwise non-Idol Bonded runes also leak onto non-Shaman builds.
    const thisItemModOpts = itemModOpts;
    const resolved = resolveItemEffectiveStats(levelExpandedItem, build.game, thisItemModOpts);
    const filledSockets = countFilledSockets(item, build.game);
    totalSocketFilledCount += filledSockets;
    if (slot === 'Body Armour') {
      bodyArmourEquipped = true;
      bodyArmourFilledRunes = filledSockets;
      if (item.rawText && /\{tags:[^}]*\blife\b/i.test(item.rawText)) {
        bodyArmourHasLifeMod = true;
      } else {
        for (const bl of [...item.implicits, ...item.explicits]) {
          const cleanBl = bl.replace(/\{[^}]*\}/g, '').trim();
          if (
            /\blife\b/i.test(cleanBl) &&
            !/no life modifiers|their maximum life|enemy'?s maximum life|corpse'?s maximum life/i.test(
              cleanBl,
            )
          ) {
            bodyArmourHasLifeMod = true;
            break;
          }
        }
      }
    }
    if (item.sockets) {
      const slotCols = { R: 0, G: 0, B: 0, W: 0 };
      for (const ch of item.sockets.toUpperCase()) {
        if (ch === 'R') {
          socketColorTotals.R++;
          slotCols.R++;
        } else if (ch === 'G') {
          socketColorTotals.G++;
          slotCols.G++;
        } else if (ch === 'B') {
          socketColorTotals.B++;
          slotCols.B++;
        } else if (ch === 'W') {
          socketColorTotals.W++;
          slotCols.W++;
        }
      }
      socketColorBySlot[slot] = slotCols;
    }
    if (item.rawText) {
      const rt = item.rawText;
      if (/^\s*Shaper Item\s*$/im.test(rt)) influenceCounts.ShaperItem!++;
      if (/^\s*Elder Item\s*$/im.test(rt)) influenceCounts.ElderItem!++;
      if (/^\s*Crusader Item\s*$/im.test(rt)) influenceCounts.CrusaderItem!++;
      if (/^\s*Hunter Item\s*$/im.test(rt)) influenceCounts.HunterItem!++;
      if (/^\s*Redeemer Item\s*$/im.test(rt)) influenceCounts.RedeemerItem!++;
      if (/^\s*Warlord Item\s*$/im.test(rt)) influenceCounts.WarlordItem!++;
      if (/^\s*Searing Exarch Item\s*$/im.test(rt)) influenceCounts.ExarchItem!++;
      if (/^\s*Eater of Worlds Item\s*$/im.test(rt)) influenceCounts.EaterItem!++;
      let reqStr = 0;
      let reqDex = 0;
      let reqInt = 0;
      const mReqLine = rt.match(/^\s*Requires\s*:\s*(.+)$/im);
      if (mReqLine?.[1]) {
        const rl = mReqLine[1];
        const ms = rl.match(/(\d+)\s*Str(?:ength)?\b/i);
        const md = rl.match(/(\d+)\s*Dex(?:terity)?\b/i);
        const mi = rl.match(/(\d+)\s*Int(?:elligence)?\b/i);
        if (ms) reqStr = Number(ms[1]);
        if (md) reqDex = Number(md[1]);
        if (mi) reqInt = Number(mi[1]);
      }
      const mStrHdr = rt.match(/^\s*(?:Str|Strength)\s*:\s*(\d+)/im);
      const mDexHdr = rt.match(/^\s*(?:Dex|Dexterity)\s*:\s*(\d+)/im);
      const mIntHdr = rt.match(/^\s*(?:Int|Intelligence)\s*:\s*(\d+)/im);
      if (mStrHdr) reqStr = Math.max(reqStr, Number(mStrHdr[1]));
      if (mDexHdr) reqDex = Math.max(reqDex, Number(mDexHdr[1]));
      if (mIntHdr) reqInt = Math.max(reqInt, Number(mIntHdr[1]));
      if (
        build.game === 'poe2' &&
        reqStr === 0 &&
        reqDex === 0 &&
        reqInt === 0 &&
        item.levelReq &&
        item.levelReq > 0 &&
        resolved.armourStats
      ) {
        const hasArm = (resolved.armourStats.armour ?? 0) > 0;
        const hasEva = (resolved.armourStats.evasion ?? 0) > 0;
        const hasEs = (resolved.armourStats.energyShield ?? 0) > 0;
        const defKinds = (hasArm ? 1 : 0) + (hasEva ? 1 : 0) + (hasEs ? 1 : 0);
        const factor =
          defKinds === 1
            ? slot === 'Gloves'
              ? 1.23
              : slot === 'Boots'
                ? 1.35
                : 1.41
            : defKinds === 2
              ? 0.78
              : 0.55;
        if (hasArm) reqStr = Math.round(item.levelReq * factor);
        if (hasEva) reqDex = Math.round(item.levelReq * factor);
        if (hasEs) reqInt = Math.round(item.levelReq * factor);
      }
      slotAttrReqs[slot] = { str: reqStr, dex: reqDex, int: reqInt };
    }
    const effectiveImplicits = expandPerSocketFilledMods(resolved.globalImplicits, filledSockets);
    const effectiveExplicits = expandPerSocketFilledMods(resolved.globalExplicits, filledSockets);
    if (slot === 'Belt' && build.game === 'poe2') {
      for (const bl of [...effectiveImplicits, ...effectiveExplicits]) {
        const mHasCharms = bl.match(/^Has (\d+) Charm Slots?$/i);
        if (mHasCharms) beltCharmSlots = Math.max(beltCharmSlots, Number(mHasCharms[1]));
        const mPlusCharms = bl.match(/^\+(\d+) Charm Slots?$/i);
        if (mPlusCharms) beltCharmSlots += Number(mPlusCharms[1]);
      }
      if (beltCharmSlots === 0 && item.rawText) {
        const mHeader = item.rawText.match(/^\s*Charm Slots\s*:\s*(\d+)/im);
        if (mHeader) beltCharmSlots = Number(mHeader[1]);
      }
      if (beltCharmSlots === 0) beltCharmSlots = 1;
    }
    for (const checkLine of [...effectiveImplicits, ...effectiveExplicits]) {
      const mYnda = checkLine.match(
        /^Gain Ward (equal to|instead of) (\d+)% of Armour and Evasion Rating (?:on|from) Equipped Body Armour$/i,
      );
      if (mYnda) {
        yndasStandWardPct += Number(mYnda[2]);
        if (mYnda[1]!.toLowerCase() === 'instead of') {
          yndasStandReplacesBodyDef = true;
        }
      }
      const mNightgrip = checkLine.match(
        /^(?:Gain|Adds) Chaos Damage equal to (\d+)% of Ward$/i,
      );
      if (mNightgrip) nightgripWardChaosPct += Number(mNightgrip[1]);
    }
    const hasStalkingPanther =
      build.game === 'poe2' &&
      allAllocatedNodeDefs.some((n) => n.name.en.trim().toLowerCase() === 'stalking panther');
    const slotEvaMult = hasStalkingPanther
      ? slot === 'Body Armour'
        ? 0.5
        : slot === 'Helmet' || slot === 'Gloves' || slot === 'Boots'
          ? 2
          : 1
      : 1;
    const effArmour = resolved.armourStats?.armour ?? 0;
    const effEvasion = Math.round((resolved.armourStats?.evasion ?? 0) * slotEvaMult);
    const effEs = resolved.armourStats?.energyShield ?? 0;
    if (slot === 'Body Armour') {
      bodyLocalArmour = effArmour;
      bodyLocalEvasion = effEvasion;
      bodyLocalEs = effEs;
      bodyArmourRarity = item.rarity;
    } else if (slot === 'Helmet') {
      helmetLocalArmour = effArmour;
      helmetLocalEvasion = effEvasion;
      helmetLocalEs = effEs;
    } else if (slot === 'Gloves') {
      glovesLocalArmour = effArmour;
      glovesLocalEvasion = effEvasion;
      glovesLocalEs = effEs;
    } else if (slot === 'Boots') {
      bootsLocalArmour = effArmour;
      bootsLocalEvasion = effEvasion;
      bootsLocalEs = effEs;
    } else if ((slot === 'Weapon 2' || slot === 'Weapon 2 Swap') && resolved.armourStats) {
      if (/\bfocus\b/i.test(item.baseName)) {
        focusLocalEs = effEs;
      } else {
        shieldLocalArmour = effArmour;
        shieldLocalEvasion = effEvasion;
        shieldLocalEs = effEs;
      }
      if ((resolved.armourStats.blockChance ?? 0) > 0 || /shield|buckler/i.test(item.baseName)) {
        usingShield = true;
        shieldBaseBlock = resolved.armourStats.blockChance ?? 0;
      }
    }
    if (effArmour) {
      db.addMod({ name: 'Armour', type: 'BASE', value: effArmour, flags: 0, keywordFlags: 0, source: src });
    }
    if (effEvasion) {
      db.addMod({ name: 'Evasion', type: 'BASE', value: effEvasion, flags: 0, keywordFlags: 0, source: src });
    }
    if (effEs) {
      db.addMod({ name: 'EnergyShield', type: 'BASE', value: effEs, flags: 0, keywordFlags: 0, source: src });
    }
    if (resolved.armourStats?.ward) {
      db.addMod({ name: 'Ward', type: 'BASE', value: resolved.armourStats.ward, flags: 0, keywordFlags: 0, source: src });
    }
    if (resolved.armourStats?.blockChance) {
      db.addMod({ name: 'BlockChance', type: 'BASE', value: resolved.armourStats.blockChance, flags: 0, keywordFlags: 0, source: src });
    }
    // Imported virtual/unknown weapons may have cached local damage text without
    // weaponStats. Bare local damage must not become global added spell damage.
    const unresolvedWeapon = /^Weapon [12](?: Swap)?$/.test(slot) &&
      !resolved.weaponStats && !resolved.armourStats && !/shield|buckler|quiver|focus/i.test(item.baseName);
    const keepGlobalWeaponMod = (mod: Mod): boolean => !(unresolvedWeapon &&
      mod.type === 'BASE' && mod.flags === 0 && mod.keywordFlags === 0 &&
      /^(Physical|Lightning|Cold|Fire|Chaos)(Min|Max)$/.test(mod.name));
    const parsedImpMods = parseModLines(effectiveImplicits, `${src} [Implicit]`, thisItemModOpts).filter(keepGlobalWeaponMod);
    const parsedExpMods = parseModLines(effectiveExplicits, src, thisItemModOpts).filter(keepGlobalWeaponMod);
    if (build.game === 'poe1' && resolved.weaponStats) {
      for (const mod of [...parsedImpMods, ...parsedExpMods]) {
        mod.tags = mod.tags?.map((tag) => tag.type === 'Multiplier' &&
          /^(?:Red|Green|Blue|White)Socket$/.test(tag.var)
          ? { ...tag, var: `${tag.var}In${slot}` } : tag);
      }
    }
    const isPoe2QuiverOffensiveStat = (name: string): boolean =>
      /^(?:CritChance|CritDamageBonusInc|CritDamageBonusFlat|CritMultiplier|Speed|Damage|PhysicalDamage|FireDamage|ColdDamage|LightningDamage|ChaosDamage|ElementalDamage|BowDamage|AttackDamage|ProjectileDamage|ProjectileSpeed|Accuracy|PierceChance|(?:Physical|Fire|Cold|Lightning|Chaos)(?:Min|Max))$/.test(
        name,
      );
    if (build.game === 'poe2' && resolved.weaponStats) {
      const wepScopeFlags =
        ModFlag.Attack | weaponTypeToModFlags(resolved.weaponStats.weaponType, resolved.weaponStats.twoHanded);
      for (const m of [...parsedImpMods, ...parsedExpMods]) {
        if (m.name === 'CritDamageBonusFlat' && m.flags === 0) {
          m.flags = wepScopeFlags;
        }
      }
    }
    // PoE 2 Quiver offensive attack/crit/damage/speed/accuracy mods ONLY apply to Bow attacks (CalcSetup.lua),
    // NOT Unarmed Concoctions (`Shattering/Poisonous/Fulminating Concoction`), while +Level of Projectile Skills stays global.
    // Scope to ModFlag.Bow only when main skill is an Unarmed Concoction so Bow Poison/Ailment queries remain intact.
    if (
      build.game === 'poe2' &&
      isInitialMainUnarmedConcoction &&
      (slot === 'Weapon 2' || slot === 'Weapon 2 Swap') &&
      /\bquiver\b/i.test(item.baseName)
    ) {
      for (const m of [...parsedImpMods, ...parsedExpMods]) {
        if (isPoe2QuiverOffensiveStat(m.name)) {
          m.flags |= ModFlag.Bow;
        }
      }
    }
    if (build.game === 'poe2') {
      const parsedItemModsAll = [...parsedImpMods, ...parsedExpMods];
      for (const rawLine of [...effectiveImplicits, ...effectiveExplicits]) {
        const cleanLine = rawLine.replace(/\{[^}]*\}/g, '').trim();
        const mItemExp = cleanLine.match(
          /^Inflict Elemental Exposure on Hit,\s*lowering Total Elemental Resistances by (\d+)%$/i,
        );
        if (mItemExp) {
          db.addMod({
            name: 'ItemEleExposureOnHit',
            type: 'MAX',
            value: Number(mItemExp[1]),
            flags: 0,
            keywordFlags: 0,
            source: src,
          });
          continue;
        }
        const mCursedTaken = cleanLine.match(/^Enemies you Curse take (\d+)% increased Damage$/i);
        if (mCursedTaken && !parsedItemModsAll.some((m) => m.name === 'EnemyDamageTaken' || m.name === 'DamageTaken')) {
          db.addMod({
            name: 'EnemyCursedDamageTaken',
            type: 'BASE',
            value: Number(mCursedTaken[1]),
            flags: 0,
            keywordFlags: 0,
            source: src,
          });
          continue;
        }
        const mCursedRes = cleanLine.match(
          /^Enemies you Curse have -(\d+)% to (Fire|Cold|Lightning|Chaos|Elemental) Resistances?$/i,
        );
        if (mCursedRes) {
          const elCap = mCursedRes[2]!.charAt(0).toUpperCase() + mCursedRes[2]!.slice(1).toLowerCase();
          const alreadyParsedRes =
            elCap === 'Elemental'
              ? parsedItemModsAll.some((m) => m.name === 'EnemyElementalResist' || m.name === 'EnemyFireResist')
              : parsedItemModsAll.some((m) => m.name === `Enemy${elCap}Resist`);
          if (!alreadyParsedRes) {
            db.addMod({
              name: `EnemyCursed${elCap}Resist`,
              type: 'BASE',
              value: -Number(mCursedRes[1]),
              flags: 0,
              keywordFlags: 0,
              source: src,
            });
          }
          continue;
        }
        const mItemWither = cleanLine.match(/^(\d+)% increased (?:Withered Magnitudes?|Magnitude of Withered you inflict)$/i);
        if (mItemWither && !parsedItemModsAll.some((m) => m.name === 'WitherEffect' && Number(m.value) === Number(mItemWither[1]))) {
          db.addMod({ name: 'WitherEffect', type: 'INC', value: Number(mItemWither[1]), flags: 0, keywordFlags: 0, source: src });
          continue;
        }
        const mItemShock = cleanLine.match(/^(\d+)% increased (?:Magnitude of Shock you inflict|Shock Magnitudes?)$/i);
        if (
          mItemShock &&
          !parsedItemModsAll.some(
            (m) =>
              (m.name === 'ShockEffect' || m.name === 'ShockMagnitude' || m.name === 'EnemyShockMagnitude') &&
              Number(m.value) === Number(mItemShock[1]),
          )
        ) {
          db.addMod({ name: 'ShockEffect', type: 'INC', value: Number(mItemShock[1]), flags: 0, keywordFlags: 0, source: src });
          continue;
        }
        const mItemSpellCritDmg = cleanLine.match(/^(\d+)% increased Critical Spell Damage Bonus$/i);
        if (
          mItemSpellCritDmg &&
          !parsedItemModsAll.some(
            (m) => (m.name === 'CritDamageBonusInc' || m.name === 'CritMultiplier') && Number(m.value) === Number(mItemSpellCritDmg[1]),
          )
        ) {
          db.addMod({
            name: 'CritDamageBonusInc',
            type: 'INC',
            value: Number(mItemSpellCritDmg[1]),
            flags: ModFlag.Spell,
            keywordFlags: 0,
            source: src,
          });
          continue;
        }
      }
    }
    const globalImpMods = parsedImpMods.filter((m) => !m.tags?.some((t) => t.type === 'SocketedIn' && !t.slotName));
    const globalExpMods = parsedExpMods.filter((m) => !m.tags?.some((t) => t.type === 'SocketedIn' && !t.slotName));
    db.addMods(globalImpMods);
    db.addMods(globalExpMods);
    if (build.game === 'poe1') {
      const itemQual = Math.max(0, item.quality ?? 0);
      const parsedPoe1ItemMods = [...parsedImpMods, ...parsedExpMods];
      for (const rawLine of [...effectiveImplicits, ...effectiveExplicits]) {
        const cleanLine = rawLine.replace(/\{[^}]*\}/g, '').trim();
        if (!cleanLine) continue;
        // PoE 1 Lucky Damage with Hits on items (including 3.27/3.28 Foulborn `{mutated}Lightning Damage with Hits is Lucky...`)
        const mLuckyItem = cleanLine.match(
          /^(Lightning|Fire|Cold|Physical|Chaos)?\s*Damage with Hits is Lucky(?:\s+if\s+(.+))?$/i,
        );
        if (mLuckyItem && !parsedPoe1ItemMods.some((m) => /LuckyHits/i.test(m.name))) {
          const condText = mLuckyItem[2]?.trim() ?? '';
          const condActive =
            !condText ||
            /\{mutated\}/i.test(rawLine) ||
            (/blocked.*recently/i.test(condText) && Boolean(cfg.rawInputs?.conditionBlockedSpellRecently || cfg.rawInputs?.conditionBlockedRecently));
          if (condActive) {
            if (mLuckyItem[1]) {
              const elCap = mLuckyItem[1].charAt(0).toUpperCase() + mLuckyItem[1].slice(1).toLowerCase();
              db.addMod({ name: `${elCap}LuckyHitsChance`, type: 'BASE', value: 100, flags: 0, keywordFlags: 0, source: src });
            } else {
              db.addMod({ name: 'LuckyHits', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: src });
            }
          }
          continue;
        }
        // PoE 1 Weapon Harvest Quality Enchants (global ones only; Attack Speed / Crit Chance per Quality are local and handled in localItem.ts)
        if (itemQual > 0 && /per\s+\d+%\s+Quality/i.test(cleanLine)) {
          const mQEle = cleanLine.match(/^(?:Grants )?(\d+)% increased Elemental Damage per (\d+)% Quality$/i);
          if (mQEle) {
            const v = Math.floor(itemQual / Number(mQEle[2])) * Number(mQEle[1]);
            if (v > 0) db.addMod({ name: 'ElementalDamage', type: 'INC', value: v, flags: 0, keywordFlags: 0, source: `${src} (Quality Enchant)` });
            continue;
          }
          const mQAoe = cleanLine.match(/^(?:Grants )?(\d+)% increased Area of Effect per (\d+)% Quality$/i);
          if (mQAoe) {
            const v = Math.floor(itemQual / Number(mQAoe[2])) * Number(mQAoe[1]);
            if (v > 0) db.addMod({ name: 'AreaOfEffect', type: 'INC', value: v, flags: 0, keywordFlags: 0, source: `${src} (Quality Enchant)` });
            continue;
          }
        }
        // Enmity's Embrace: Damage Penetrates Fire Resistance equal to Overcapped Fire Resistance, up to a maximum of X%
        const mEnmity = cleanLine.match(
          /^Damage Penetrates Fire Resistance equal to your Overcapped Fire Resistance(?:,\s*up to a maximum of (\d+)%)?$/i,
        );
        if (mEnmity) {
          const cap = mEnmity[1] ? Number(mEnmity[1]) : 200;
          db.addMod({ name: 'OvercappedFireResAsFirePenCap', type: 'MAX', value: cap, flags: 0, keywordFlags: 0, source: src });
          continue;
        }
        // Replica Heatshiver: Gain X% of Lightning Damage as Extra Cold Damage per Y% Shock on Enemy
        const mRepHs = cleanLine.match(
          /^Gain (\d+)% of Lightning Damage as Extra Cold Damage per (\d+)% Shock on Enemy$/i,
        );
        if (mRepHs) {
          db.addMod({
            name: 'ReplicaHeatshiverGainPerShock',
            type: 'BASE',
            value: Number(mRepHs[1]) / Math.max(1, Number(mRepHs[2])),
            flags: 0,
            keywordFlags: 0,
            source: src,
          });
          continue;
        }
        // Warlord Helmet: "Gain Accuracy Rating equal to your Strength"
        if (/^Gain Accuracy Rating equal to your Strength$/i.test(cleanLine)) {
          const alreadyHasStrAcc = [...globalImpMods, ...globalExpMods].some(
            (m) =>
              m.name === 'AccuracyRatingPerAttr:Strength' ||
              (m.name === 'Accuracy' && m.type === 'BASE' && m.tags?.some((t) => t.type === 'PerStat' && t.stat === 'Str')),
          );
          if (!alreadyHasStrAcc) {
            db.addMod({
              name: 'Accuracy',
              type: 'BASE',
              value: 1,
              flags: 0,
              keywordFlags: 0,
              source: src,
              tags: [{ type: 'PerStat', stat: 'Str', div: 1 }],
            });
          }
          continue;
        }
        // Hunter Boots: "You have Tailwind if you have dealt a Critical Strike Recently"
        if (/^You have Tailwind if you have dealt a Critical Strike Recently$/i.test(cleanLine)) {
          const alreadyHasTw = [...globalImpMods, ...globalExpMods].some((m) => m.name === 'Condition:Tailwind');
          if (!alreadyHasTw) {
            db.addMod({
              name: 'Condition:Tailwind',
              type: 'FLAG',
              value: true,
              flags: 0,
              keywordFlags: 0,
              source: src,
              tags: [{ type: 'Condition', var: 'CritRecently' }],
            });
          }
          continue;
        }
        // Venarius' Astrolabe: "+X to Level of all Elemental Skill/Support Gems if the stars are aligned"
        const mAstrolabe = cleanLine.match(
          /^\+(\d+) to Level of all Elemental (Skill|Support) Gems if the stars are aligned$/i,
        );
        if (mAstrolabe) {
          const kind = mAstrolabe[2]!.toLowerCase();
          const val = Number(mAstrolabe[1]);
          if (kind === 'support') {
            db.addMod({ name: 'GemLevelSup:elemental', type: 'BASE', value: val, flags: 0, keywordFlags: 0, source: src });
          } else {
            db.addMod({ name: 'GemLevel:elemental', type: 'BASE', value: val, flags: 0, keywordFlags: 0, source: src });
          }
          continue;
        }
      }
    }
    if (build.game === 'poe2') {
      const legacyLines = evaluatePoe2MagebloodLegacies(item);
      if (legacyLines.length > 0) {
        db.addMods(parseModLines(legacyLines, `${src} [Mage's Legacy]`, itemModOpts));
      }
    }
  }

  // Extra Socketed Equipment: PoE 1 Abyssal Sockets / Grafts & PoE 2 0.5 Grafted Limbs / Equipment Jewel Sockets
  const activeExtraAbyssItems: Item[] = [];
  for (const { slot, item: extraItem, effectMult } of collectExtraSocketedEquipment(build)) {
    if (cantUseBodyArmour && /^Body Armour\s+(?:Abyssal|Jewel)\s+Socket/i.test(slot)) {
      continue;
    }
    if (
      (build.activeWeaponSet === 1 && /^Weapon [12] Swap\s+Abyssal\s+Socket/i.test(slot)) ||
      (build.activeWeaponSet === 2 && /^Weapon [12]\s+Abyssal\s+Socket/i.test(slot))
    ) {
      continue;
    }
    activeExtraAbyssItems.push(extraItem);
    const src = `Socketed (${slot}): ${extraItem.name}`;
    const imps =
      effectMult !== 1
        ? extraItem.implicits.map((l) => scaleModLineByMultiplier(l, effectMult))
        : extraItem.implicits;
    const exps =
      effectMult !== 1
        ? extraItem.explicits.map((l) => scaleModLineByMultiplier(l, effectMult))
        : extraItem.explicits;
    db.addMods(parseModLines(imps, `${src} [Implicit]`, itemModOpts));
    db.addMods(parseModLines(exps, src, itemModOpts));
  }
  if (build.game === 'poe1') {
    let abyssCount = 0;
    let murderousCount = 0;
    let searchingCount = 0;
    let hypnoticCount = 0;
    let ghastlyCount = 0;
    for (const jItem of [...allJewelItems, ...activeExtraAbyssItems]) {
      const bn = jItem.baseName.toLowerCase();
      if (/\bmurderous\s+eye\s+jewel\b/.test(bn)) {
        abyssCount++;
        murderousCount++;
      } else if (/\bsearching\s+eye\s+jewel\b/.test(bn)) {
        abyssCount++;
        searchingCount++;
      } else if (/\bhypnotic\s+eye\s+jewel\b/.test(bn)) {
        abyssCount++;
        hypnoticCount++;
      } else if (/\bghastly\s+eye\s+jewel\b/.test(bn)) {
        abyssCount++;
        ghastlyCount++;
      }
    }
    if (abyssCount > 0 && cfg.rawInputs?.multiplierAbyssJewel === undefined) {
      db.setMultiplier('AbyssJewel', abyssCount);
    }
    if (murderousCount > 0 && cfg.rawInputs?.multiplierMurderousEyeJewel === undefined) {
      db.setMultiplier('MurderousEyeJewel', murderousCount);
    }
    if (searchingCount > 0 && cfg.rawInputs?.multiplierSearchingEyeJewel === undefined) {
      db.setMultiplier('SearchingEyeJewel', searchingCount);
    }
    if (hypnoticCount > 0 && cfg.rawInputs?.multiplierHypnoticEyeJewel === undefined) {
      db.setMultiplier('HypnoticEyeJewel', hypnoticCount);
    }
    if (ghastlyCount > 0 && cfg.rawInputs?.multiplierGhastlyEyeJewel === undefined) {
      db.setMultiplier('GhastlyEyeJewel', ghastlyCount);
    }
  }

  // PoE 2 Unbaked Runes, Soul Cores, Idols & Abyssal Eyes (`Rune:` headers without `{rune}` implicits)
  if (build.game === 'poe2') {
    const poe2RunesEval = evaluatePoe2UnbakedSocketedRunes(
      nonFlaskEquippedForUniques,
      build.game,
      { datasetRunes: poe2RunesDataset, allowBonded },
    );
    for (const entry of poe2RunesEval.addedStatLines) {
      db.addMods(parseModLines(entry.lines, entry.source, itemModOpts));
    }
    if (poe2RunesEval.addedMods.length > 0) {
      db.addMods(poe2RunesEval.addedMods);
    }
  }

  // PoE 2 Morior Invictus / per-Socket / per-Empty-Socket & Ingenuity / Ritualist Mystic Attunement Ring+Amulet scaling
  evaluatePerSocketItemModifiers(nonFlaskEquippedForUniques, db, itemModOpts);
  // PoE 2 Estra's Path ("+X% to Fire and Cold Resistances per Equipped Item with a Lightning Resistance Modifier")
  for (const { slot, item } of nonFlaskEquippedForUniques) {
    for (const rawLine of [...item.implicits, ...item.explicits]) {
      const mEstra = rawLine
        .trim()
        .match(
          /^\+(\d+)% to (Fire|Cold|Lightning|Chaos) and (Fire|Cold|Lightning|Chaos) Resistances per Equipped Item with a (Fire|Cold|Lightning|Chaos) Resistance Modifier$/i,
        );
      if (!mEstra) continue;
      const perItemVal = Number(mEstra[1]);
      const target1 = mEstra[2]!.charAt(0).toUpperCase() + mEstra[2]!.slice(1).toLowerCase();
      const target2 = mEstra[3]!.charAt(0).toUpperCase() + mEstra[3]!.slice(1).toLowerCase();
      const condEl = mEstra[4]!.charAt(0).toUpperCase() + mEstra[4]!.slice(1).toLowerCase();
      const isCondEle = condEl !== 'Chaos';
      const condRe = new RegExp(
        isCondEle
          ? `(?:\\b${condEl}(?:\\s+and\\s+\\w+|\\s+or\\s+\\w+)?\\s+Resistances?\\b|\\ball\\s+Elemental\\s+Resistances\\b)`
          : `\\bChaos\\s+Resistances?\\b`,
        'i',
      );
      let matchingCount = 0;
      for (const eq of nonFlaskEquippedForUniques) {
        const lines = [...eq.item.implicits, ...eq.item.explicits];
        const hasCond = lines.some(
          (l) =>
            condRe.test(l) &&
            !/per Equipped Item|maximum|Minions? have|Enemies|Companion|Allies/i.test(l),
        );
        if (hasCond) matchingCount++;
      }
      if (matchingCount > 0) {
        const totalBonus = perItemVal * matchingCount;
        const src = `${slot}: ${item.name} (${matchingCount}x ${condEl} Res items)`;
        db.addMod({ name: `${target1}Resist`, type: 'BASE', value: totalBonus, flags: 0, keywordFlags: 0, source: src });
        db.addMod({ name: `${target2}Resist`, type: 'BASE', value: totalBonus, flags: 0, keywordFlags: 0, source: src });
      }
    }
  }
  const hasMysticAttunement =
    build.game === 'poe2' &&
    allAllocatedNodeDefs.some((n) => n.name.en.trim().toLowerCase() === 'mystic attunement');
  const ringBonusEvalInput = hasMysticAttunement
    ? [
        ...nonFlaskEquippedForUniques,
        {
          slot: 'Ascendancy',
          item: {
            id: '__mystic_attunement__',
            name: 'Mystic Attunement',
            baseName: 'Ascendancy',
            rarity: 'UNIQUE' as const,
            slotType: 'Any' as const,
            quality: 0,
            implicits: [],
            explicits: ['25% increased bonuses gained from Equipped Rings'],
          },
        },
      ]
    : nonFlaskEquippedForUniques;
  const ingenuityRes = evaluateIngenuityAndRingBonuses(ringBonusEvalInput, db, itemModOpts);
  // Also apply Ingenuity/Mystic Attunement ring bonus to Ring 3 and Mystic Attunement +25% to Amulet
  const ring3Entry = nonFlaskEquippedForUniques.find((e) => e.slot === 'Ring 3');
  if (ring3Entry && ingenuityRes.allRingsBonusPct !== 0) {
    evaluateIngenuityAndRingBonuses(
      [
        { slot: 'Ring 1', item: ring3Entry.item },
        {
          slot: 'Belt',
          item: {
            id: '__ring3_scaler__',
            name: 'Ring Bonus Scaler',
            baseName: 'Belt',
            rarity: 'UNIQUE',
            slotType: 'Belt',
            quality: 0,
            implicits: [],
            explicits: [
              `${Math.abs(ingenuityRes.allRingsBonusPct)}% ${ingenuityRes.allRingsBonusPct >= 0 ? 'increased' : 'reduced'} bonuses gained from Equipped Left Ring`,
            ],
          },
        },
      ],
      db,
      itemModOpts,
    );
  }
  // PoE 1 4-Slot Armour / Evasion Mastery conditions (Helmet, Body Armour, Gloves, and Boots)
  if (build.game === 'poe1') {
    if (helmetLocalArmour > 0 && bodyLocalArmour > 0 && glovesLocalArmour > 0 && bootsLocalArmour > 0) {
      db.setCondition('AllFourArmourSlotsHaveArmour', true);
    }
    if (helmetLocalEvasion > 0 && bodyLocalEvasion > 0 && glovesLocalEvasion > 0 && bootsLocalEvasion > 0) {
      db.setCondition('AllFourArmourSlotsHaveEvasion', true);
    }
    if (
      helmetLocalArmour > 0 &&
      helmetLocalEs > 0 &&
      glovesLocalArmour > 0 &&
      glovesLocalEs > 0 &&
      bootsLocalArmour > 0 &&
      bootsLocalEs > 0
    ) {
      db.setCondition('HelmetGlovesBootsHaveArmourAndES', true);
    }
  }
  // Amulet +25% from Mystic Attunement is already applied via `AmuletEffect INC 25` (ascendancyMods.ts -> equipmentAndFlasks.ts).
  if (yndasStandWardPct > 0 && bodyLocalArmour + bodyLocalEvasion > 0) {
    const clampedYndaPct = Math.min(100, Math.max(0, yndasStandWardPct));
    db.addMod({
      name: 'Ward',
      type: 'BASE',
      value: Math.floor(((bodyLocalArmour + bodyLocalEvasion) * clampedYndaPct) / 100),
      flags: 0,
      keywordFlags: 0,
      source: "Unique: Ynda's Stand",
    });
    if (yndasStandReplacesBodyDef) {
      const removedArm = Math.floor((bodyLocalArmour * clampedYndaPct) / 100);
      const removedEva = Math.floor((bodyLocalEvasion * clampedYndaPct) / 100);
      if (removedArm > 0) {
        db.addMod({
          name: 'Armour',
          type: 'BASE',
          value: -removedArm,
          flags: 0,
          keywordFlags: 0,
          source: "Unique: Ynda's Stand (Body Armour -> Ward)",
        });
        bodyLocalArmour = Math.max(0, bodyLocalArmour - removedArm);
      }
      if (removedEva > 0) {
        db.addMod({
          name: 'Evasion',
          type: 'BASE',
          value: -removedEva,
          flags: 0,
          keywordFlags: 0,
          source: "Unique: Ynda's Stand (Body Armour -> Ward)",
        });
        bodyLocalEvasion = Math.max(0, bodyLocalEvasion - removedEva);
      }
    }
  }

  // Count main skill support colors (for Gemling Legionnaire) & Smith's Masterwork connected notables BEFORE Flasks & Auras
  const mainSupportColors = { red: 0, green: 0, blue: 0 };
  if (initialMainGroup) {
    for (const gm of initialMainGroup.gems) {
      if (!gm.enabled) continue;
      const gd = getGemById(build.game, gm.gemId);
      if (!gd || gd.category !== 'support') continue;
      if (gd.color === 'red') mainSupportColors.red++;
      else if (gd.color === 'green') mainSupportColors.green++;
      else if (gd.color === 'blue') mainSupportColors.blue++;
    }
  }
  const smithMasterworkNode = allAllocatedNodeDefs.find(
    (n) => n.name.en.trim().toLowerCase() === "smith's masterwork",
  );
  const connectedNotableCount = smithMasterworkNode
    ? smithMasterworkNode.adjacent.filter(
        (adjId) => activeTreeNodes.has(adjId) && tree.nodes[adjId]?.kind === 'notable',
      ).length
    : 0;
  db.setMultiplier('AllocatedConnectedNotable', connectedNotableCount);

  // Pre-stat Ascendancy Mechanics BEFORE Flasks & Auras so Nature's Boon (+30% FlaskEffect) & Inspirational (+30% AuraEffect) apply!
  // PoE 2 Lich `Eldritch Empowerment` only grants 30% more Spell Damage when `eldritchEmpowermentSacrifice` config is enabled (PoB2 ConfigOptions.lua:229).
  const preStatAllocatedNodes =
    build.game === 'poe2' && !cfg.rawInputs?.eldritchEmpowermentSacrifice
      ? allAllocatedNodeDefs.filter((n) => n.name.en.trim().toLowerCase() !== 'eldritch empowerment')
      : allAllocatedNodeDefs;
  applyPreStatAscendancyMechanics({
    game: build.game,
    db,
    allocatedNodes: preStatAllocatedNodes,
    config: cfg,
    bodyArmourStats: {
      armour: bodyLocalArmour,
      evasion: bodyLocalEvasion,
      energyShield: bodyLocalEs,
    },
    bodyArmourRarity,
    connectedNotableCount,
    mainSkillSupportColors: mainSupportColors,
    activeAuraCount: 0,
    masteryCount: 0,
  });
  if (build.game === 'poe1') {
    // The parsed notable already supplies these stats; retain the ascendancy
    // fallback only when a tree version does not supply the corresponding mod.
    for (const [, mods] of db.entriesByPrefix('')) {
      for (const mod of mods) {
        if (mod.source === 'Ascendancy: Commander of Darkness' &&
            mods.some(other => other.source === 'Tree: Commander of Darkness' &&
              other.type === mod.type && other.value === mod.value)) mod.value = 0;
      }
    }
  }

  if (build.game === 'poe1') {
    // Attribute conversion must observe mastery-scaled attributes before Omniscience resolves.
    db.setMultiplier('AllocatedMastery', Object.keys(build.tree.masteryEffects ?? {}).filter(
      id => !build.tree.nodeOverrides?.[Number(id)]).length);
  }

  // Pre-stat Build-Enabling Uniques BEFORE Auras so Ashes of the Stars (+GemLevel/+GemQuality) scales Aura Gems too!
  const preUniqueRes: PreStatUniqueResult = evaluatePreStatBuildEnablingUniques({
    db,
    equippedItems: nonFlaskEquippedForUniques,
    socketedJewels: allJewelItems,
    classBaseAttributes: {
      str: classDef.baseStr,
      dex: classDef.baseDex,
      int: classDef.baseInt,
    },
    game: build.game,
  });

  evaluateAttributesTwoPass(db);

  // Evaluate Active Flasks & Tinctures (PoE 1 Mageblood auto-activation, magic utility flask base buffs, Enkindling/Alchemist + global FlaskEffect scaling)
  const alchemistsGeniusEffect = build.game === 'poe1' && cfg.rawInputs?.buffAlchemistsGenius === true ? 10 : 0;
  const flaskEval = evaluateActiveFlasks(build, db.sum('INC', 'FlaskEffect') + alchemistsGeniusEffect, {
    magicUtilityFlaskEffectPct: db.sum('INC', 'MagicUtilityFlaskEffect'),
    ironFlaskEffectPct: db.sum('INC', 'IronFlaskEffect'),
    tinctureEffectPct: db.sum('INC', 'TinctureEffect'),
    disableUtilityFlasks:
      db.flag('DisableUtilityFlasks') || db.flag('UtilityFlasksDoNotApplyToPlayer'),
  });
  if (flaskEval.activeSlots.length > 0 || cfg.rawInputs?.conditionUsingFlask === true) {
    db.setCondition('UsingFlask', true);
  }
  if (flaskEval.modLines.length > 0) {
    for (let index = 0; index < flaskEval.modLines.length; index++) {
      db.addMods(parseModLines([flaskEval.modLines[index]!], flaskEval.sources[index] ?? 'Active Flask', itemModOpts));
    }
  }

  // Special Meta Unique Mechanics (Widowhail, Melding of the Flesh, Ralakesh, Prism of Belief, Sacred Flame, Aegis, Svalinn)
  const uniqueGearResult = evaluateSpecialUniqueGearMechanics(
    nonFlaskEquippedForUniques,
    db,
    build.game,
    { socketedJewels: allJewelItems, skipHeistBaseMagnitudes: true, deferShrineBuffs: true },
  );
  if (build.game === 'poe1' && db.flag('EnemyCoveredInAshOnHitYou') &&
      !cfg.rawInputs?.conditionEnemyCoveredInAsh) {
    // Being able to cover an attacker does not establish that the configured enemy hit us.
    for (const [, mods] of db.entriesByPrefix('EnemyFireDamageTaken')) {
      for (const mod of mods) {
        if (mod.source.endsWith('(Covered in Ash)')) mod.value = 0;
      }
    }
  }
  // Scope PoE 2 Widowhail / Quiver Effect scaled offensive mods to ModFlag.Bow only for Unarmed Concoctions
  if (build.game === 'poe2' && isInitialMainUnarmedConcoction) {
    for (const [statName, modList] of db.entriesByPrefix('')) {
      if (
        !/^(?:CritChance|CritDamageBonusInc|CritDamageBonusFlat|CritMultiplier|Speed|Damage|PhysicalDamage|FireDamage|ColdDamage|LightningDamage|ChaosDamage|ElementalDamage|BowDamage|AttackDamage|ProjectileDamage|ProjectileSpeed|Accuracy|PierceChance|(?:Physical|Fire|Cold|Lightning|Chaos)(?:Min|Max))$/.test(
          statName,
        )
      ) {
        continue;
      }
      for (const m of modList) {
        if (m.source.startsWith('Quiver Effect (')) {
          m.flags |= ModFlag.Bow;
        }
      }
    }
  }

  // Parse & apply Custom Modifiers BEFORE keystone pool conversions, auras, and Pain Attunement (62dfba0)
  const customModLines = cfg.customMods
    .split(/\r?\n/)
    .flatMap((line) => (build.game === 'poe2' ? normalizeStatLineToPoe2En(line, { target: 'import' }) : line).split(/\r?\n/))
    .map((l) => l.trim())
    .filter((l) => Boolean(l) && !l.startsWith('#') && !l.startsWith('//') && !l.startsWith('--'));
  const parsedCustomAffixMods = parseModLines(customModLines, 'Custom Modifiers', { game: build.game }).map((m) => {
    const mGainCase = m.name.match(/^((?:Physical|Fire|Cold|Lightning|Elemental|NonChaos)?DamageGainAs)(physical|fire|cold|lightning|chaos)$/);
    if (mGainCase) {
      const dstCap = mGainCase[2]!.charAt(0).toUpperCase() + mGainCase[2]!.slice(1);
      return { ...m, name: `${mGainCase[1]}${dstCap}` };
    }
    return m;
  });
  if (parsedCustomAffixMods.length > 0) {
    db.addMods(parsedCustomAffixMods);
  }
  // PoE 1 Oath of the Maji: "Defences from Equipped Body Armour are doubled if it has no Socketed Gems"
  if (
    build.game === 'poe1' &&
    db.flag('OathOfTheMajiBodyArmour') &&
    !build.skills.some((g) => g.enabled && g.slot === 'Body Armour' && g.gems.some((gm) => gm.enabled))
  ) {
    if (bodyLocalArmour > 0) {
      db.addMod({ name: 'Armour', type: 'BASE', value: bodyLocalArmour, flags: 0, keywordFlags: 0, source: 'Oath of the Maji (Body Armour)' });
      bodyLocalArmour *= 2;
    }
    if (bodyLocalEvasion > 0) {
      db.addMod({ name: 'Evasion', type: 'BASE', value: bodyLocalEvasion, flags: 0, keywordFlags: 0, source: 'Oath of the Maji (Body Armour)' });
      bodyLocalEvasion *= 2;
    }
    if (bodyLocalEs > 0) {
      db.addMod({ name: 'EnergyShield', type: 'BASE', value: bodyLocalEs, flags: 0, keywordFlags: 0, source: 'Oath of the Maji (Body Armour)' });
      bodyLocalEs *= 2;
    }
  }
  // Custom modifier shorthand: "Allocates <Notable>" + "X% increased/reduced Defences" (global Armour, Evasion, Energy Shield)
  const customAllocatedNodeIds = new Set<number>();
  for (const cl of customModLines) {
    const mAlloc = cl.match(/^Allocates\s+(.+)$/i);
    if (mAlloc) {
      const targetLower = mAlloc[1]!.trim().toLowerCase();
      for (const node of Object.values(tree.nodes)) {
        if (
          node.name.en.trim().toLowerCase() === targetLower &&
          !activeTreeNodes.has(node.id) &&
          !customAllocatedNodeIds.has(node.id)
        ) {
          customAllocatedNodeIds.add(node.id);
          const allocStats = (node.stats ?? []).flatMap((s) => s.split(/\r?\n/)).map((s) => s.trim()).filter(Boolean);
          if (allocStats.length > 0) {
            db.addMods(parseModLines(allocStats, `Custom Modifiers (Allocates ${node.name.en})`));
            if (allocStats.some((s) => /Enemies .* are Covered in Ash/i.test(s))) {
              db.addMod({
                name: 'EnemyCoveredInAshAuto',
                type: 'FLAG',
                value: true,
                flags: 0,
                keywordFlags: 0,
                source: `Custom Modifiers (Allocates ${node.name.en})`,
              });
            }
          }
          break;
        }
      }
      continue;
    }
    if (/^Your Lucky or Unlucky effects are instead Unexciting$/i.test(cl)) {
      db.addMod({ name: 'Unexciting', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: 'Custom Modifiers' });
      continue;
    }
    const mDef = cl.match(/^(\d+)% (increased|reduced) (?:global )?defences$/i);
    if (mDef) {
      const alreadyHas = parsedCustomAffixMods.some(
        (m) => m.name === 'EnergyShield' && m.type === 'INC' && Math.abs(Number(m.value)) === Number(mDef[1]),
      );
      if (!alreadyHas) {
        const v = (mDef[2]!.toLowerCase() === 'reduced' ? -1 : 1) * Number(mDef[1]);
        db.addMod({ name: 'Armour', type: 'INC', value: v, flags: 0, keywordFlags: 0, source: 'Custom Modifiers' });
        db.addMod({ name: 'Evasion', type: 'INC', value: v, flags: 0, keywordFlags: 0, source: 'Custom Modifiers' });
        db.addMod({ name: 'EnergyShield', type: 'INC', value: v, flags: 0, keywordFlags: 0, source: 'Custom Modifiers' });
      }
    }
  }

  // 4. Pool-Zeroing Keystones/Uniques + Global Auras, Curses/Marks, Persistent Buffs & Watcher's Eye
  const keystonePoolResult = applyPoolZeroingAndKeystoneRules({
    game: build.game,
    db,
    allocatedNodes: allAllocatedNodeDefs,
    equippedItems: nonFlaskEquippedForUniques,
    socketedJewels: activeSocketedJewels,
    baseMaxBlockChance: ruleset.maxBlockChance,
  });

  const customAuraEffect = 0;
  const customCurseEffect = 0;

  const auraMinionDb = new ModDB();
  const auraEnemyDb = new ModDB();
  const mainActiveDefs = initialMainGroup?.gems.filter((gem) => gem.enabled)
    .map((gem) => getGemById(build.game, gem.gemId))
    .filter((def): def is NonNullable<typeof def> => def?.category === 'active') ?? [];
  const mainHitDef = mainActiveDefs[(initialMainGroup?.mainActiveSkillIndex ?? 1) - 1] ?? mainActiveDefs[0];
  db.setEvalContext({ ...db.getEvalContext(), skillName: mainHitDef?.name.en,
    skillId: mainHitDef?.altIds?.find(id => id.endsWith('Player')) ?? mainHitDef?.altIds?.find(id => !/^(?:Metadata\/|SkillGem|SupportGem)/.test(id)) ?? mainHitDef?.id,
    skillPart: initialMainGroup?.gems.find(g => g.enabled)?.skillPart,
    slotName: initialMainGroup?.slot,
    items: Object.fromEntries(nonFlaskEquippedForUniques.map(({ slot, item }) => [slot, {
      name: item.name, rarity: item.rarity, corrupted: item.corrupted,
      modifierLines: [...item.implicits, ...item.explicits],
    }])),
  });
  evaluateAttributesTwoPass(db);
  if (mainHitDef && (mainHitDef.modFlags & ModFlag.Hit) !== 0 &&
    !mainHitDef.tags.some((tag) => /^(minion|totem|trap|mine|trigger|meta)$/i.test(tag))) {
    // Upstream combat calculations assume a self-used main skill has hit
    // recently; the explicit configuration below can still override it.
    db.setCondition('HitRecently', true);
  }
  if (necromanticAegisMods.length > 0) {
    auraMinionDb.addMods(necromanticAegisMods);
  }
  if (cfg.importedPartyMods && cfg.importedPartyMods.length > 0) {
    for (const pm of cfg.importedPartyMods) {
      if (pm.target === 'enemy') {
        auraEnemyDb.addMod(pm);
      } else {
        db.addMod(pm);
      }
    }
  }
  // Boss & Pinnacle enemy context conditions + PoE 2 Unique Boss curse/exposure penalties
  if (cfg.enemyIsBoss !== 'None') {
    auraEnemyDb.setCondition('RareOrUnique', true);
    db.setCondition('EnemyRareOrUnique', true);
    db.setCondition('EnemyUnique', true);
    db.setMultiplier('EnemyPower', 20);
    if (cfg.enemyIsBoss === 'Pinnacle') {
      auraEnemyDb.setCondition('PinnacleBoss', true);
      db.setCondition('EnemyPinnacleBoss', true);
    }
    if (build.game === 'poe2') {
      auraEnemyDb.setCondition('Unique', true);
      auraEnemyDb.addMod({
        name: 'CurseEffectOnSelf',
        type: 'MORE',
        value: -50,
        flags: 0,
        keywordFlags: 0,
        source: 'Unique Boss',
      });
      auraEnemyDb.addMod({
        name: 'ExposureEffectOnSelf',
        type: 'MORE',
        value: -50,
        flags: 0,
        keywordFlags: 0,
        source: 'Unique Boss',
      });
    }
    if (cfg.rawInputs?.__enemyIsUber) {
      auraEnemyDb.addMod({
        name: 'DamageTaken',
        type: 'MORE',
        value: -70,
        flags: 0,
        keywordFlags: 0,
        source: 'Uber Pinnacle Boss',
      });
    }
  }

  // Populate generic PoB <ConfigSet><Input> Conditions & Multipliers BEFORE Aura/Buff & Stat evaluation
  if (build.game === 'poe1' && cfg.rawInputs?.bloodSandStance !== 'SAND') {
    db.setCondition('BloodStance', true);
    auraEnemyDb.setCondition('BloodStance', true);
  } else if (build.game === 'poe1' && cfg.rawInputs?.bloodSandStance === 'SAND') {
    db.setCondition('SandStance', true);
    auraEnemyDb.setCondition('SandStance', true);
  }
  if (cfg.rawInputs?.bannerPlanted) {
    db.setCondition('BannerPlanted', true);
    if (build.game === 'poe1') {
      const maxValour = 50 + db.sum('BASE', ['MaximumValour', 'MaxValour']);
      const rawValour =
        typeof cfg.rawInputs.bannerValour === 'number' ? cfg.rawInputs.bannerValour : maxValour;
      const effValour = Math.max(0, Math.min(maxValour, rawValour));
      db.setMultiplier('ValourStacks', effValour);
      db.setMultiplier('BannerValour', effValour);
    }
  }
  if (build.game === 'poe1') {
    if (cfg.rawInputs?.Unbound) {
      db.setCondition('Unbound', true);
    }
    if (cfg.rawInputs?.bladestormInBloodstorm) {
      db.setCondition('BladestormInBloodstorm', true);
    }
    if (cfg.rawInputs?.bladestormInSandstorm) {
      db.setCondition('BladestormInSandstorm', true);
    }
    if (typeof cfg.rawInputs?.barkskinStacks === 'number') {
      const bs = Math.max(0, Math.min(10, cfg.rawInputs.barkskinStacks));
      db.setMultiplier('BarkskinStacks', bs);
      db.setMultiplier('MissingBarkskinStacks', 10 - bs);
    }
  }
  if (build.game === 'poe1' && Number(cfg.rawInputs?.multiplierLinkedTargets ?? 0) > 0 &&
      initialMainGroup?.gems.some((gem) => gem.enabled &&
        ((getGemById('poe1', gem.gemId)?.modFlags ?? 0) & ModFlag.Attack))) {
    db.setCondition('HaveLinkedTarget', true);
  }
  if (build.game === 'poe1' && Number(cfg.rawInputs?.multiplierNearbyAlly ?? 0) > 0 &&
      initialMainGroup?.gems.some((gem) => gem.enabled &&
        ((getGemById('poe1', gem.gemId)?.modFlags ?? 0) & ModFlag.Attack))) {
    db.setCondition('HaveNearbyAlly', true);
  }
  const prideMaxEffect = cfg.rawInputs?.prideEffect === 'MAX';
  if (build.game === 'poe1') {
    // PoB1 CalcPerform publishes active minion limits before evaluating
    // per-minion player modifiers (including the Umbral Army bloodline).
    const neededLimits = new Set<string>();
    for (const [, mods] of db.entriesByPrefix('')) {
      for (const mod of mods) {
        for (const tag of mod.tags ?? []) {
          if (tag.type === 'PerStat' && /^Active(?:RagingSpirit|Skeleton|Zombie|Spectre|Phantasm)Limit$/.test(tag.stat)) {
            neededLimits.add(tag.stat);
          }
        }
      }
    }
    const activeLimits = new Map<string, number>();
    if (neededLimits.size > 0) {
      for (const group of build.skills) {
        if (!group.enabled) continue;
        if (group.slot?.includes('Weapon') && group.slot.includes('Swap') !== (build.activeWeaponSet === 2)) continue;
        const item = group.slot && build.equipped[group.slot] ? build.items[build.equipped[group.slot]!] : undefined;
        const socketed = item ? parseSocketedGemBonuses([...item.implicits, ...item.explicits]) : [];
        for (const gem of group.gems) {
          if (!gem.enabled) continue;
          const def = getGemById('poe1', gem.gemId);
          if (!def) continue;
          const bonus = resolveGemBonuses(def, db, socketed);
          const level = Math.max(1, Math.min(40, gem.level + bonus.levelBonus));
          const compiled = resolveGemLevelEntry(def, level)?.compiledMods ?? def.compiledMods ?? [];
          const limitMods = compiled.filter((m) => neededLimits.has(m.name));
          if (limitMods.length === 0) continue;
          const limitDb = db.clone();
          for (const support of group.gems) {
            if (!support.enabled) continue;
            const supportDef = getGemById('poe1', support.gemId);
            if (!supportDef || supportDef.category !== 'support') continue;
            const supportBonus = resolveGemBonuses(supportDef, db, socketed);
            const supportLevel = Math.max(1, Math.min(40, support.level + supportBonus.levelBonus));
            const supportMods = (resolveGemLevelEntry(supportDef, supportLevel)?.compiledMods ?? supportDef.compiledMods ?? [])
              .filter((m) => m.name === 'ActiveMinionLimit');
            injectCompiledGemMods(limitDb, new ModDB(), new ModDB(), supportMods, 'Minion Limit Support', { game: 'poe1' });
          }
          const quality = Math.max(0, gem.quality + bonus.qualityBonus);
          const qualityMods = (def.qualityCompiledMods ?? [])
            .filter((m) => neededLimits.has(m.name) && typeof m.value === 'number')
            .map((m) => ({ ...m, value: Number(m.value) * quality }));
          injectCompiledGemMods(limitDb, new ModDB(), new ModDB(), [...limitMods, ...qualityMods], 'Active Minion Limits', { game: 'poe1' });
          for (const stat of new Set(limitMods.map((m) => m.name))) {
            const count = Math.max(0, Math.floor(limitDb.calcStat(stat).total * limitDb.more('ActiveMinionLimit')));
            activeLimits.set(stat, Math.max(activeLimits.get(stat) ?? 0, count));
          }
        }
      }
      for (const stat of neededLimits) db.setStat(stat, activeLimits.get(stat) ?? 0);
    }
  }
  db.setCondition('PrideMaxEffect', prideMaxEffect);
  auraEnemyDb.setCondition('PrideMaxEffect', prideMaxEffect);
  if (db.sum('BASE', 'FewerEnemiesToBeSurrounded') >= 5) {
    db.setCondition('Surrounded', true);
  }
  if (cfg.rawInputs) {
    let risingTempestCount = 0;
    for (const [rawKey, rawVal] of Object.entries(cfg.rawInputs)) {
      if (typeof rawVal === 'boolean') {
        if (rawKey.startsWith('conditionEnemy') && rawKey.length > 'conditionEnemy'.length) {
          const enemyVar = rawKey.slice('conditionEnemy'.length);
          // PoE 2 Exposure conditions are gated on CanApply<El>Exposure in applyPoe2ExposureCfg (CalcPerform.lua:472-485)
          if (
            build.game === 'poe2' &&
            (enemyVar === 'FireExposure' || enemyVar === 'ColdExposure' || enemyVar === 'LightningExposure')
          ) {
            continue;
          }
          db.setCondition(`Enemy${enemyVar}`, rawVal);
          auraEnemyDb.setCondition(enemyVar, rawVal);
          if (enemyVar === 'OnProfaneGround' && rawVal && build.game === 'poe1') {
            auraEnemyDb.addMod({
              name: 'CurseEffectOnSelf', type: 'INC', value: 10,
              flags: 0, keywordFlags: 0, source: 'Profane Ground',
              tags: [{ type: 'Condition', var: 'OnProfaneGround' }],
            });
            auraEnemyDb.addMod({
              name: 'SelfCritChance', type: 'INC', value: 100,
              flags: 0, keywordFlags: 0, source: 'Profane Ground',
              tags: [{ type: 'Condition', var: 'OnProfaneGround' }],
            });
          } else if (enemyVar === 'Ignited' && rawVal) {
            db.setCondition('EnemyBurning', true);
            auraEnemyDb.setCondition('Burning', true);
          } else if (enemyVar === 'CriticalWeakness' && rawVal && build.game === 'poe2') {
            const cwStacks =
              typeof cfg.rawInputs.enemyCriticalWeaknessStacks === 'number'
                ? cfg.rawInputs.enemyCriticalWeaknessStacks
                : 20;
            const cwCrit = Math.max(0, Math.min(20, cwStacks)) / 2;
            if (cwCrit > 0) {
              auraEnemyDb.addMod({
                name: 'SelfCritChance',
                type: 'BASE',
                value: cwCrit,
                flags: 0,
                keywordFlags: 0,
                source: 'Critical Weakness',
              });
            }
          } else if (enemyVar === 'CoveredInAsh' && rawVal && !(build.game === 'poe1' &&
              initialMainGroup?.gems.some((gem) => gem.enabled &&
                ((getGemById('poe1', gem.gemId)?.modFlags ?? 0) & ModFlag.Attack)) &&
              auraEnemyDb.calcStat('FireDamageTaken').sources.some((source) => /covered in ash/i.test(source.source)))) {
            auraEnemyDb.addMod({
              name: 'FireDamageTaken',
              type: 'INC',
              value: 20,
              flags: 0,
              keywordFlags: 0,
              source: 'Covered in Ash',
            });
          } else if (enemyVar === 'CoveredInFrost' && rawVal) {
            auraEnemyDb.addMod({
              name: 'ColdDamageTaken',
              type: 'INC',
              value: 20,
              flags: 0,
              keywordFlags: 0,
              source: 'Covered in Frost',
            });
          } else if (enemyVar === 'Brittle' && rawVal && build.game === 'poe1') {
            const brittleVal =
              typeof cfg.rawInputs.conditionBrittleEffect === 'number'
                ? Math.max(0, Math.min(6, cfg.rawInputs.conditionBrittleEffect))
                : 6;
            if (brittleVal > 0) {
              auraEnemyDb.addMod({
                name: 'SelfCritChance',
                type: 'BASE',
                value: brittleVal,
                flags: 0,
                keywordFlags: 0,
                source: 'Brittle',
              });
            }
          } else if (enemyVar === 'OnBrittleGround' && rawVal && build.game === 'poe1') {
            auraEnemyDb.setCondition('Brittle', true);
            db.setCondition('EnemyBrittle', true);
            if (!cfg.rawInputs.conditionEnemyBrittle) {
              auraEnemyDb.addMod({
                name: 'SelfCritChance',
                type: 'BASE',
                value: 2,
                flags: 0,
                keywordFlags: 0,
                source: 'Brittle Ground',
              });
            }
          } else if (enemyVar === 'Scorched' && rawVal && build.game === 'poe1') {
            const scorchVal =
              typeof cfg.rawInputs.conditionScorchedEffect === 'number'
                ? Math.max(0, Math.min(30, cfg.rawInputs.conditionScorchedEffect))
                : 30;
            if (scorchVal > 0) {
              for (const r of ['FireResist', 'ColdResist', 'LightningResist'] as const) {
                auraEnemyDb.addMod({
                  name: r,
                  type: 'BASE',
                  value: -scorchVal,
                  flags: 0,
                  keywordFlags: 0,
                  source: 'Scorched',
                });
              }
            }
          } else if (enemyVar === 'OnScorchedGround' && rawVal && build.game === 'poe1') {
            auraEnemyDb.setCondition('Scorched', true);
            db.setCondition('EnemyScorched', true);
            if (!cfg.rawInputs.conditionEnemyScorched) {
              for (const r of ['FireResist', 'ColdResist', 'LightningResist'] as const) {
                auraEnemyDb.addMod({
                  name: r,
                  type: 'BASE',
                  value: -10,
                  flags: 0,
                  keywordFlags: 0,
                  source: 'Scorched Ground',
                });
              }
            }
          }
        } else if (rawKey === 'conditionOldSpear' && rawVal) {
          db.setCondition('SpearOlderThanHalfSecond', true);
        } else if (rawKey.startsWith('condition') && rawKey.length > 'condition'.length) {
          // Charge-consumption bonuses require the matching enabled flask;
          // obsolete presence checkboxes alone must not grant those bonuses.
          if (!(build.game === 'poe1' && initialMainGroup?.gems.some((gem) =>
            gem.enabled && ((getGemById('poe1', gem.gemId)?.modFlags ?? 0) & ModFlag.Attack)) &&
            /^conditionHave(?:Diamond|Bismuth|Amethyst)Flask$/.test(rawKey))) {
            db.setCondition(rawKey.slice('condition'.length), rawVal);
          } else {
            const flaskType = rawKey.slice('conditionHave'.length).replace(/Flask$/, ' Flask');
            db.setCondition(rawKey.slice('condition'.length), Object.entries(build.equipped).some(([slot, id]) =>
              /^Flask \d$/.test(slot) && build.activeFlaskSlots?.[slot as EquipmentSlotId] === true &&
              build.items[id!]?.baseName === flaskType));
          }
          if (rawKey === 'conditionHitMeleeRecently') {
            db.setCondition('HitWithMeleeAttackRecently', rawVal);
          }
        } else if (
          (rawKey === 'risingTempestLightning' ||
            rawKey === 'risingTempestCold' ||
            rawKey === 'risingTempestFire') &&
          rawVal
        ) {
          risingTempestCount += 1;
        } else if (rawKey === 'momentumDamage' && rawVal) {
          db.setCondition('Moved2m', true);
        } else if (rawKey === 'parryActive' && rawVal) {
          db.setCondition('ParryActive', true);
        } else if (rawKey === 'onLeyline' && rawVal) {
          db.setCondition('OnLeyline', true);
        } else if (rawKey.startsWith('buff') && rawKey.length > 'buff'.length) {
          db.setCondition(rawKey.slice('buff'.length), rawVal);
          if (rawKey === 'buffUnholyMight' && rawVal) {
            if (build.game === 'poe1') {
              db.addMod({
                name: 'PhysicalDamageConvertToChaos',
                type: 'BASE',
                value: 100,
                flags: 0,
                keywordFlags: 0,
                source: 'Unholy Might',
              });
            } else {
              db.addMod({
                name: 'DamageGainAsChaos',
                type: 'BASE',
                value: 30,
                flags: 0,
                keywordFlags: 0,
                source: 'Chaotic Might',
              });
            }
          } else if (rawKey === 'buffDiamondShrine' && rawVal) {
            db.addMod({
              name: 'DiamondShrineCrit',
              type: 'FLAG',
              value: true,
              flags: 0,
              keywordFlags: 0,
              source: 'Diamond Shrine',
            });
          } else if (rawKey === 'buffMassiveShrine' && rawVal) {
            db.addMod({ name: 'ShrineBuff:Massive', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, source: 'Massive Shrine' });
          } else if (rawKey === 'buffBrutalShrine' && rawVal) {
            db.addMod({ name: 'ShrineBuff:Brutal', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, source: 'Brutal Shrine' });
          } else if (rawKey === 'buffAccelerationShrine' && rawVal) {
            db.addMod({ name: 'ShrineBuff:Acceleration', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, source: 'Acceleration Shrine' });
          } else if (rawKey === 'buffImpenetrableShrine' && rawVal) {
            db.addMod({ name: 'ShrineBuff:Impenetrable', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, source: 'Impenetrable Shrine' });
          } else if (rawKey === 'buffResistanceShrine' && rawVal) {
            db.addMod({ name: 'ShrineBuff:Resistance', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, source: 'Resistance Shrine' });
          } else if (rawKey === 'buffAdrenaline' && rawVal) {
            db.addMod({ name: 'Damage', type: 'INC', value: 100, flags: 0, keywordFlags: 0, source: 'Adrenaline' });
            db.addMod({ name: 'Speed', type: 'INC', value: 25, flags: ModFlag.Attack, keywordFlags: 0, source: 'Adrenaline' });
            db.addMod({ name: 'Speed', type: 'INC', value: 25, flags: ModFlag.Spell, keywordFlags: 0, source: 'Adrenaline' });
            db.addMod({ name: 'MovementSpeed', type: 'INC', value: 25, flags: 0, keywordFlags: 0, source: 'Adrenaline' });
            db.addMod({ name: 'PhysDamageReduction', type: 'BASE', value: 10, flags: 0, keywordFlags: 0, source: 'Adrenaline' });
          }
        } else if (rawKey === 'brandAttachedToEnemy' && rawVal) {
          db.setCondition('TargetingBrandedEnemy', true);
        } else if (rawKey === 'infusedChannellingInfusion' && rawVal) {
          db.setCondition('InfusionActive', true);
        } else if (rawKey === 'arcaneCloakUsedRecentlyCheck' && rawVal) {
          db.setCondition('ArcaneCloakUsedRecently', true);
        }
      } else if (typeof rawVal === 'number') {
        if (rawKey.startsWith('multiplier') && rawKey.length > 'multiplier'.length) {
          const multVar = rawKey.slice('multiplier'.length);
          db.setMultiplier(multVar, rawVal);
          db.setStat(multVar, rawVal);
          if (multVar.endsWith('Count') && multVar.length > 5) {
            const baseVar = multVar.slice(0, -5);
            db.setMultiplier(baseVar, rawVal);
            db.setStat(baseVar, rawVal);
          }
          if (multVar === 'PoisonOnEnemy') {
            db.setMultiplier('PoisonStacks', rawVal);
          } else if (multVar === 'IncisionStackCount' || multVar === 'IncisionStack') {
            const clampedIncision = Math.min(10, Math.max(0, rawVal));
            db.setMultiplier('IncisionStack', clampedIncision);
            auraEnemyDb.setMultiplier('IncisionStack', clampedIncision);
          } else if (multVar === 'NearbyEnemies' && rawVal === 1) {
            db.setCondition('OnlyOneNearbyEnemy', true);
            db.setCondition('AtMostOneNearbyRareOrUniqueEnemy', true);
          } else if (multVar === 'StationarySeconds' && rawVal > 0) {
            db.setCondition('Stationary', true);
          } else if (multVar === 'NonVaalSummonedMinion') {
            if (cfg.rawInputs?.multiplierSummonedMinion === undefined) {
              db.setMultiplier('SummonedMinion', rawVal);
              db.setStat('SummonedMinion', rawVal);
            }
          }
        } else if (rawKey === 'enemyMultiplierEnemyPresenceSeconds') {
          db.setMultiplier('PresenceSeconds', rawVal);
          db.setStat('PresenceSeconds', rawVal);
          auraEnemyDb.setMultiplier('EnemyPresenceSeconds', rawVal);
        } else if (rawKey === 'conditionEnemyChilledEffect') {
          db.setMultiplier('EnemyChillEffect', rawVal);
        } else if (rawKey === 'aspectOfTheSpiderWebStacks') {
          auraEnemyDb.setMultiplier('SpiderWeb', rawVal);
        } else if (rawKey === 'frostShieldStages') {
          db.setMultiplier('FrostShieldStage', rawVal);
        } else if (rawKey === 'sigilOfPowerStages') {
          db.setMultiplier('SigilOfPowerStage', rawVal);
        } else if (rawKey === 'intensifyIntensity') {
          db.setMultiplier('Intensity', rawVal);
        } else if (rawKey === 'overrideCruelty') {
          db.setMultiplier('Cruelty', Math.min(40, Math.max(0, rawVal)));
        } else if (rawKey === 'configResonanceCount') {
          const effRes =
            build.game === 'poe2'
              ? Math.floor(Math.max(0, Math.min(300, Number.isFinite(rawVal) ? rawVal : 0)) / 30)
              : Math.max(0, Math.min(50, rawVal));
          if (build.game === 'poe2') {
            db.setStat('HasExplicitRawResonance', 1);
            db.setStat('RawResonanceCount', Math.max(0, Math.min(300, Number.isFinite(rawVal) ? rawVal : 0)));
            db.setCondition('MultiplierThreshold:ResonanceCount:250', Number.isFinite(rawVal) && rawVal >= 250);
          }
          db.setMultiplier('ResonanceCount', effRes);
          db.setStat('ResonanceCount', effRes);
        } else if (rawKey === 'configUnholyResonanceCount') {
          const effURes = Math.max(0, Math.min(50, rawVal));
          db.setMultiplier('UnholyResonanceCount', effURes);
          db.setStat('UnholyResonanceCount', effURes);
          db.setMultiplier('ResonanceCount', effURes);
          db.setStat('ResonanceCount', effURes);
        } else if (rawKey === 'BrandsAttachedToEnemy') {
          db.setMultiplier('BrandsAttachedToEnemy', rawVal);
          if (rawVal > 0) db.setCondition('TargetingBrandedEnemy', true);
        } else if (rawKey === 'SecondsSinceInevitableCrit') {
          db.setMultiplier('SecondsSinceInevitableCrit', rawVal);
          if (rawVal < 4) {
            db.setCondition('CritRecently', true);
            db.setCondition('SkillCritRecently', true);
          }
        } else if (rawKey === 'incisionConsumedRecently') {
          db.setMultiplier('IncisionConsumedRecently', rawVal);
        } else if (rawKey === 'windDancerStacks') {
          db.setMultiplier('WindDancerStacks', rawVal);
        } else if (rawKey === 'purpleFlameStacks') {
          db.setMultiplier('PurpleFlamesCount', Math.min(10, Math.max(0, rawVal)));
        } else if (rawKey === 'TotemsSummoned') {
          db.setMultiplier('SummonedTotem', rawVal);
          db.setMultiplier('TotemsSummoned', rawVal);
        }
      } else if (typeof rawVal === 'string') {
        if (rawKey === 'prideEffect' && rawVal.toUpperCase() === 'MAX') {
          db.setCondition('PrideMaxEffect', true);
          auraEnemyDb.setCondition('PrideMaxEffect', true);
        } else if (rawKey === 'warcryMode' && rawVal.toUpperCase() === 'MAX') {
          db.setCondition('WarcryMaxHit', true);
        } else if (rawKey === 'bloodSandStance') {
          if (rawVal.toUpperCase() === 'SAND') {
            db.setCondition('SandStance', true);
            db.setCondition('BloodStance', false);
          } else if (rawVal.toUpperCase() === 'BLOOD') {
            db.setCondition('BloodStance', true);
            db.setCondition('SandStance', false);
          }
        }
      }
    }
    if (risingTempestCount > 0) {
      db.setMultiplier('DifferentElementalSkillUsedRecently', risingTempestCount);
    }
  }
  // PoB 1 ConfigOptions.lua:342: `targetBrandedEnemy` (`Condition:TargetingBrandedEnemy`) has `defaultState = true`.
  if (
    build.game === 'poe1' &&
    cfg.rawInputs?.targetBrandedEnemy !== false &&
    cfg.rawInputs?.brandAttachedToEnemy !== false
  ) {
    db.setCondition('TargetingBrandedEnemy', true);
  }
  // Pre-set stance & stage multipliers from enabled persistent skills before evaluateAurasAndWatchersEye
  for (const grp of build.skills) {
    if (!grp.enabled) continue;
    for (const gm of grp.gems) {
      if (!gm.enabled) continue;
      const gd = getGemById(build.game, gm.gemId);
      if (!gd) continue;
      const gn = gd.name.en.trim().toLowerCase();
      if (gn === 'blood and sand' || gn === 'flesh and stone') {
        const sp = gm.skillPart ?? grp.skillPart ?? 1;
        if (sp === 2) {
          db.setCondition('SandStance', true);
          db.setCondition('BloodStance', false);
        } else {
          db.setCondition('BloodStance', true);
          db.setCondition('SandStance', false);
        }
      } else if (gn === 'wind dancer' && build.game === 'poe2') {
        const rawWd = Number(
          cfg.rawInputs?.windDancerStacks ??
            cfg.rawInputs?.multiplierWindDancerStacks ??
            cfg.rawInputs?.multiplierWindDancerStage ??
            (gm.count !== undefined ? gm.count : 0),
        );
        const wdStacks = Number.isFinite(rawWd) ? Math.min(6, Math.max(0, Math.round(rawWd))) : 0;
        db.setMultiplier('WindDancerStage', wdStacks);
        db.setMultiplier('WindDancerStacks', wdStacks);
      } else if (gn === 'scavenged plating' && build.game === 'poe2') {
        const rawSp = Number(
          cfg.rawInputs?.scavengedPlatingStacks ??
            cfg.rawInputs?.multiplierScavengedPlatingStacks ??
            cfg.rawInputs?.multiplierScavengedPlatingStack ??
            (gm.count !== undefined ? gm.count : 0),
        );
        const spStacks = Number.isFinite(rawSp) ? Math.min(12, Math.max(0, Math.round(rawSp))) : 0;
        db.setMultiplier('ScavengedPlatingStack', spStacks);
        db.setMultiplier('ScavengedPlatingStacks', spStacks);
      } else if (gn === 'trinity') {
        const defaultRes = build.game === 'poe2' ? 0 : 50;
        const rawRes = Number(cfg.rawInputs?.configResonanceCount ?? defaultRes);
        const effRes =
          build.game === 'poe2'
            ? Math.floor(Math.max(0, Math.min(300, Number.isFinite(rawRes) ? rawRes : 0)) / 30)
            : Math.max(0, Math.min(50, Number.isFinite(rawRes) ? rawRes : defaultRes));
        if (build.game === 'poe2') {
          db.setStat('HasExplicitRawResonance', 1);
          db.setStat('RawResonanceCount', Math.max(0, Math.min(300, Number.isFinite(rawRes) ? rawRes : 0)));
          db.setCondition('MultiplierThreshold:ResonanceCount:250', Number.isFinite(rawRes) && rawRes >= 250);
        }
        db.setMultiplier('ResonanceCount', effRes);
        db.setStat('ResonanceCount', effRes);
      } else if (gn === 'demon form' && build.game === 'poe2' && cfg.rawInputs?.inDemonForm !== false) {
        db.setCondition('DemonForm', true);
        db.setCondition('Shapeshifted', true);
        const dfStacks = Number(cfg.rawInputs?.demonFormStacks ?? 10);
        db.setMultiplier('DemonFlameStacks', Number.isFinite(dfStacks) && dfStacks > 0 ? dfStacks : 10);
      } else if (build.game === 'poe1' && gn === 'ambush' && gm.enableGlobal1 !== false) {
        const buffItem = grp.slot && build.equipped[grp.slot] ? build.items[build.equipped[grp.slot]!] : undefined;
        const buffLevel = resolveEffectiveBuffGemLevel(gd, gm, grp, db,
          (id) => getGemById('poe1', id), buffItem);
        const buffMods = resolveGemLevelEntry(gd, buffLevel)?.compiledMods ?? gd.compiledMods ?? [];
        let quality = gm.quality + db.sum('BASE', 'GemQuality');
        for (const support of grp.gems) {
          if (!support.enabled) continue;
          const supportDef = getGemById('poe1', support.gemId);
          if (supportDef?.name.en !== 'Enhance') continue;
          for (const mod of resolveGemLevelEntry(supportDef, support.level)?.compiledMods ?? []) {
            if (mod.name === 'SupportedGemQuality' && typeof mod.value === 'number') quality += mod.value;
          }
        }
        const effect = Math.max(0, 1 + db.sum('INC', ['BuffEffect', 'BuffEffectOnSelf']) / 100) *
          db.more(['BuffEffect', 'BuffEffectOnSelf']);
        for (const mod of buffMods) {
          if ((mod.name !== 'CritChance' && mod.name !== 'CritMultiplier') || typeof mod.value !== 'number') continue;
          db.addMod({ name: mod.name, type: 'BASE',
            value: (mod.value + (mod.name === 'CritChance' ? quality * 0.5 : 0)) * effect,
            flags: ModFlag.Attack | ModFlag.Melee, keywordFlags: 0, source: 'Skill: Ambush' });
        }
      } else if (
        build.game === 'poe1' &&
        gn === 'frost shield' &&
        Number(cfg.rawInputs?.frostShieldStages ?? 0) > 0
      ) {
        const fsStages = Math.min(4, Math.max(0, Math.round(Number(cfg.rawInputs?.frostShieldStages ?? 0))));
        const buffItem = grp.slot && build.equipped[grp.slot] ? build.items[build.equipped[grp.slot]!] : undefined;
        const fsLvl = resolveGemLevelEntry(gd, resolveEffectiveBuffGemLevel(gd, gm, grp, db,
          (id) => getGemById('poe1', id), buffItem));
        const fsCmods = fsLvl?.compiledMods ?? gd.compiledMods ?? [];
        const critMod = fsCmods.find((m) => m.name === 'CritChance' && m.type === 'BASE' && typeof m.value === 'number');
        if (critMod && typeof critMod.value === 'number' && fsStages > 0) {
          db.addMod({
            name: 'BaseCritChance',
            type: 'BASE',
            value: critMod.value * fsStages,
            flags: ModFlag.Spell,
            keywordFlags: 0,
            source: `Skill: Frost Shield (${fsStages} stages)`,
          });
        }
      } else if (
        build.game === 'poe1' &&
        gn === 'sigil of power' &&
        Number(cfg.rawInputs?.sigilOfPowerStages ?? 0) > 0
      ) {
        const spStages = Math.min(4, Math.max(0, Math.round(Number(cfg.rawInputs?.sigilOfPowerStages ?? 0))));
        const buffItem = grp.slot && build.equipped[grp.slot] ? build.items[build.equipped[grp.slot]!] : undefined;
        const spLvl = resolveGemLevelEntry(gd, resolveEffectiveBuffGemLevel(gd, gm, grp, db,
          (id) => getGemById('poe1', id), buffItem));
        const spCmods = spLvl?.compiledMods ?? gd.compiledMods ?? [];
        const lMinMod = spCmods.find((m) => m.name === 'LightningMin' && m.type === 'BASE' && typeof m.value === 'number');
        const lMaxMod = spCmods.find((m) => m.name === 'LightningMax' && m.type === 'BASE' && typeof m.value === 'number');
        if (lMinMod && lMaxMod && typeof lMinMod.value === 'number' && typeof lMaxMod.value === 'number' && spStages > 0) {
          db.addMod({
            name: 'LightningMin',
            type: 'BASE',
            value: lMinMod.value * spStages,
            flags: 0,
            keywordFlags: 0,
            source: `Skill: Sigil of Power (${spStages} stages)`,
          });
          db.addMod({
            name: 'LightningMax',
            type: 'BASE',
            value: lMaxMod.value * spStages,
            flags: 0,
            keywordFlags: 0,
            source: `Skill: Sigil of Power (${spStages} stages)`,
          });
        }
      } else if (
        build.game === 'poe1' &&
        (gn === 'molten shell' || gn === 'vaal molten shell') &&
        (gm.enableGlobal1 !== false || (gn === 'vaal molten shell' && gm.enableGlobal2 !== false))
      ) {
        // The base Molten Shell buff is the second global effect of the Vaal
        // gem, and receives the same socketed gem levels as other buffs.
        const msDef = gn === 'vaal molten shell' && gm.enableGlobal1 === false
          ? getGemById('poe1', 'poe1_moltenshell') ?? gd
          : gd;
        const buffItem = grp.slot && build.equipped[grp.slot] ? build.items[build.equipped[grp.slot]!] : undefined;
        const msLevel = resolveEffectiveBuffGemLevel(msDef, gm, grp, db,
          (id) => getGemById('poe1', id), buffItem);
        const msLvl = resolveGemLevelEntry(msDef, Math.max(1, Math.min(40, msLevel)));
        const msCmods = msLvl?.compiledMods ?? msDef.compiledMods ?? [];
        const flatArmMod = msCmods.find((m) => m.name === 'Armour' && m.type === 'BASE' && typeof m.value === 'number');
        if (flatArmMod && typeof flatArmMod.value === 'number' && flatArmMod.value > 0) {
          const buffEffMult = Math.max(0, 1 + db.sum('INC', 'BuffEffect') / 100) * db.more('BuffEffect');
          db.addMod({
            name: 'Armour',
            type: 'BASE',
            value: Math.floor(flatArmMod.value * buffEffMult + 1e-9),
            flags: 0,
            keywordFlags: 0,
            source: `Skill: ${gd.name.en}`,
          });
        }
      }
    }
  }

  // PoE 1 Warcry Player Buffs (when enabled and NOT linked to Autoexertion — aligned with PoB1 CalcPerform.lua:2476)
  if (build.game === 'poe1' && !db.flag('CannotGainWarcryBuffs')) {
    const appliedWarcryBuffs = new Set<string>();
    const hasRedbladeBanner = nonFlaskEquippedForUniques.some(
      (e) => e.item.name.trim().toLowerCase() === 'redblade banner',
    );
    const minWarcryPower = db.sum('BASE', 'MinimumWarcryPower');
    const baseEnemyPower = cfg.enemyIsBoss !== 'None' ? 20 : 5;
    const configuredPower = typeof cfg.rawInputs?.multiplierWarcryPower === 'number'
      ? cfg.rawInputs.multiplierWarcryPower
      : baseEnemyPower + db.sum('BASE', 'WarcryPower');
    const warcryPower = hasRedbladeBanner || db.flag('WarcryInfinitePower')
      ? Infinity
      : Math.max(configuredPower * Math.max(0, 1 + db.sum('INC', 'WarcryPower') / 100), minWarcryPower);
    const globalDurInc = db.sum('INC', 'Duration') + db.sum('INC', 'WarcryDuration');
    const globalDurMore = db.more('Duration') * db.more('WarcryDuration');
    const globalCdrInc = db.sum('INC', 'CooldownRecovery') + db.sum('INC', 'WarcryCooldownRecoveryRate');
    const warcryBuffEffMult =
      Math.max(0, 1 + db.sum('INC', ['BuffEffect', 'BuffEffectOnSelf', 'WarcryBuffEffect']) / 100) *
      db.more(['BuffEffect', 'BuffEffectOnSelf']);

    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      const hasAutoexertion = grp.gems.some((gm) => {
        if (!gm.enabled) return false;
        const d = getGemById('poe1', gm.gemId);
        return Boolean(d && d.name.en.trim().toLowerCase() === 'autoexertion');
      });
      if (hasAutoexertion) continue;

      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = getGemById('poe1', gm.gemId);
        if (!gd || gd.category !== 'active') continue;
        const gn = gd.name.en.trim().toLowerCase();
        if (appliedWarcryBuffs.has(gn)) continue;
        if (
          gn !== 'seismic cry' &&
          gn !== 'ancestral cry' &&
          gn !== 'infernal cry' &&
          gn !== 'intimidating cry' &&
          !(gn === 'vengeful cry' && initialMainGroup?.gems.some((gem) =>
            gem.enabled && (getGemById('poe1', gem.gemId)?.modFlags ?? 0) & ModFlag.Attack)) &&
          gn !== "battlemage's cry"
        ) {
          continue;
        }
        appliedWarcryBuffs.add(gn);
        const slotItem = grp.slot && build.equipped[grp.slot] ? build.items[build.equipped[grp.slot]!] : undefined;
        const timing = resolveWarcryBuffTiming(gd, gm, grp, db, (id) => getGemById('poe1', id), slotItem);
        const fullDur = timing.duration * Math.max(0, 1 + (globalDurInc + timing.durationInc) / 100) * globalDurMore * timing.durationMore;
        const actualCd = timing.cooldown / Math.max(0.1, 1 + (globalCdrInc + timing.cooldownInc) / 100) / timing.cooldownMore;
        const uptime =
          cfg.rawInputs?.warcryMode === 'MAX' ||
          (gn === 'vengeful cry' && db.getEvalContext().conditions.WarcryMaxHit)
            ? 1
            : Math.min(1, fullDur / Math.max(0.1, actualCd));
        const powerCap = gn === 'ancestral cry' ? 15 : gn === "battlemage's cry" ? 30 : 25;
        const powerBonus = Math.floor(Math.min(warcryPower, powerCap) / 5);
        const mult = warcryBuffEffMult * powerBonus * uptime;
        if (mult <= 0) continue;

        if (gn === 'vengeful cry') {
          db.addMod({ name: 'MaximumRage', type: 'BASE', value: Math.floor(25 * warcryBuffEffMult * uptime),
            flags: 0, keywordFlags: 0, source: 'Skill: Vengeful Cry' });
          db.addMod({ name: 'RageRegen', type: 'BASE', value: 3 * mult,
            flags: 0, keywordFlags: 0, source: 'Skill: Vengeful Cry' });
          db.addMod({ name: 'Condition:CanGainRage', type: 'FLAG', value: true,
            flags: 0, keywordFlags: 0, source: 'Skill: Vengeful Cry' });
        } else if (gn === 'seismic cry') {
          const armMore = Math.floor(5 * mult + 1e-9);
          if (armMore > 0) {
            db.addMod({ name: 'Armour', type: 'MORE', value: armMore, flags: 0, keywordFlags: 0, source: 'Skill: Seismic Cry' });
          }
        } else if (gn === 'ancestral cry') {
          const maxRes = Math.floor(1 * mult + 1e-9);
          const eleRes = Math.floor(5 * mult + 1e-9);
          if (maxRes > 0) {
            for (const mr of ['FireResistMax', 'ColdResistMax', 'LightningResistMax'] as const) {
              db.addMod({ name: mr, type: 'BASE', value: maxRes, flags: 0, keywordFlags: 0, source: 'Skill: Ancestral Cry' });
            }
          }
          if (eleRes > 0) {
            for (const er of ['FireResist', 'ColdResist', 'LightningResist'] as const) {
              db.addMod({ name: er, type: 'BASE', value: eleRes, flags: 0, keywordFlags: 0, source: 'Skill: Ancestral Cry' });
            }
          }
        } else if (gn === 'infernal cry') {
          const physAsFire = Math.floor(5 * mult + 1e-9);
          if (physAsFire > 0) {
            db.addMod({ name: 'PhysicalDamageGainAsFire', type: 'BASE', value: physAsFire, flags: 0, keywordFlags: 0, source: 'Skill: Infernal Cry' });
          }
        } else if (gn === 'intimidating cry') {
          const msInc = Math.floor(3 * mult + 1e-9);
          if (msInc > 0) {
            db.addMod({ name: 'MovementSpeed', type: 'INC', value: msInc, flags: 0, keywordFlags: 0, source: 'Skill: Intimidating Cry' });
          }
        } else if (gn === "battlemage's cry") {
          const baseCrit = Math.round(0.5 * mult * 100) / 100;
          if (baseCrit > 0) {
            db.addMod({ name: 'BaseCritChance', type: 'BASE', value: baseCrit, flags: ModFlag.Attack, keywordFlags: 0, source: "Skill: Battlemage's Cry" });
          }
        }
      }
    }
  }

  // PoE 2 Shapeshift Form inherent player buffs (Bear / Wolf / Wyvern on active main skill)
  if (build.game === 'poe2') {
    db.setCondition('BeenHitRecently', Boolean(cfg.rawInputs?.conditionBeenHitRecently));
  }
  if (build.game === 'poe2' && initialMainGroup) {
    for (const gm of initialMainGroup.gems) {
      if (!gm.enabled) continue;
      const gd = getGemById('poe2', gm.gemId);
      if (!gd || gd.category !== 'active') continue;
      const stLower = new Set((gd.skillTypes ?? []).map((t) => t.toLowerCase()));
      const nmLower = gd.name.en.trim().toLowerCase();
      if (
        stLower.has('bear') ||
        nmLower === 'maul' ||
        nmLower === 'walking calamity' ||
        nmLower === 'furious slam' ||
        nmLower === 'ferocious roar' ||
        nmLower === 'rampage'
      ) {
        db.setCondition('Shapeshifted', true);
        db.setCondition('BearForm', true);
        db.addMod({
          name: 'Armour',
          type: 'BASE',
          value: 10 + 10 * build.level,
          flags: 0,
          keywordFlags: 0,
          source: 'Bear Form',
        });
        db.addMod({
          name: 'ArmourAppliesToEle',
          type: 'BASE',
          value: 30,
          flags: 0,
          keywordFlags: 0,
          source: 'Bear Form',
        });
        break;
      } else if (
        stLower.has('wolf') ||
        nmLower === 'shred' ||
        nmLower === 'pounce' ||
        nmLower === 'lunar assault'
      ) {
        db.setCondition('Shapeshifted', true);
        db.setCondition('WolfForm', true);
        db.addMod({
          name: 'MovementSpeed',
          type: 'INC',
          value: 30,
          flags: 0,
          keywordFlags: 0,
          source: 'Wolf Form',
        });
        break;
      } else if (stLower.has('wyvern') || nmLower === 'rend' || nmLower === 'wing blast') {
        db.setCondition('Shapeshifted', true);
        db.setCondition('WyvernForm', true);
        break;
      }
    }
  }

  // PoB 1 XML maps Vaal aura/buff gems as enableGlobal1 = Vaal active, enableGlobal2 = Base aura (Data/Gems.lua),
  // whereas clusterAndReservation & multiPartAndMetaRuntime expect enableGlobal1 = Base, enableGlobal2 = Vaal.
  // Also deduplicate identical enabled Curse gems (keep highest level/quality) so duplicate copies (e.g. Lv20 + Lv1 Temporal Chains)
  // never double-stack on the enemy.
  const VAAL_DUAL_GLOBAL_NAMES = new Set([
    'vaal haste',
    'vaal grace',
    'vaal discipline',
    'vaal righteous fire',
    'vaal molten shell',
  ]);
  const bestCurseByName = new Map<string, { score: number; grpIdx: number; gemIdx: number }>();
  build.skills.forEach((grp, grpIdx) => {
    if (!grp.enabled) return;
    if (grp.weaponSets && grp.weaponSets.length > 0 && !grp.weaponSets.includes(build.activeWeaponSet)) return;
    grp.gems.forEach((gm, gemIdx) => {
      if (!gm.enabled) return;
      const gd = getGemById(build.game, gm.gemId);
      if (!gd || gd.category !== 'active') return;
      const tagsLower = new Set(gd.tags.map((t) => t.toLowerCase()));
      if (!tagsLower.has('curse') || tagsLower.has('mark')) return;
      const key = gd.name.en.trim().toLowerCase();
      const score = gm.level * 1000 + (gm.quality ?? 0);
      const prev = bestCurseByName.get(key);
      if (!prev || score > prev.score) {
        bestCurseByName.set(key, { score, grpIdx, gemIdx });
      }
    });
  });
  const normalizedSkillsForAuras = build.skills.map((grp, grpIdx) => ({
    ...grp,
    gems: grp.gems.map((gm, gemIdx) => {
      let nextGm = gm;
      if (gm.enabled) {
        const gd = getGemById(build.game, gm.gemId);
        if (gd && gd.category === 'active') {
          if (build.game === 'poe2' && (gd.skillTypes?.includes('HasReservation') || gd.skillTypes?.includes('Persistent')) && spiritSkillAvailability(build, grp, gm, gd, db)) nextGm = { ...nextGm, enabled: false };
          const tagsLower = new Set(gd.tags.map((t) => t.toLowerCase()));
          if (tagsLower.has('curse') && !tagsLower.has('mark')) {
            const best = bestCurseByName.get(gd.name.en.trim().toLowerCase());
            if (best && (best.grpIdx !== grpIdx || best.gemIdx !== gemIdx)) {
              nextGm = { ...nextGm, enabled: false };
            }
          }
          if (
            build.game === 'poe1' &&
            nextGm.enableGlobal1 !== undefined &&
            (nextGm.enableGlobal2 !== undefined || initialMainGroup?.gems.some((gem) =>
              gem.enabled && (getGemById('poe1', gem.gemId)?.modFlags ?? 0) & ModFlag.Attack)) &&
            VAAL_DUAL_GLOBAL_NAMES.has(gd.name.en.trim().toLowerCase())
          ) {
            nextGm = {
              ...nextGm,
              enableGlobal1: nextGm.enableGlobal2 ?? false,
              enableGlobal2: nextGm.enableGlobal1,
            };
          }
        }
      }
      return nextGm;
    }),
  }));
  const attackAuraMain = build.game === 'poe1' && Boolean(initialMainGroup?.gems.some((gem) =>
    gem.enabled && ((getGemById('poe1', gem.gemId)?.modFlags ?? 0) & ModFlag.Attack)));
  const attackAuraSkills = attackAuraMain ? normalizedSkillsForAuras.map((group) => {
    const swapped = group.slot?.endsWith('Swap') && build.activeWeaponSet === 1 ||
      (group.slot === 'Weapon 1' || group.slot === 'Weapon 2') && build.activeWeaponSet === 2;
    return { ...group, enabled: group.enabled && !swapped };
  }) : normalizedSkillsForAuras;
  if (attackAuraMain && Object.values(build.items).some((item) =>
      item.explicits.some((line) => /^Offering Skills Triggered this way also affect you$/i.test(line)))) {
    db.addMod({ name: 'OfferingsAffectPlayer', type: 'FLAG', value: true, flags: 0, keywordFlags: 0,
      source: 'Triggered Offerings affect you' });
  }
  if (build.game === 'poe2') db.setCondition('GemlingQuality', db.flag('GemlingQuality'));
  const auraEval = evaluateAurasAndWatchersEye({
    build: { ...build, skills: attackAuraSkills.filter((g) => g.source !== 'Mercenary') },
    playerDb: db,
    minionDb: auraMinionDb,
    enemyDb: auraEnemyDb,
    socketedJewels: activeSocketedJewels,
    extraAuraEffectPct: customAuraEffect,
    extraCurseEffectPct: customCurseEffect,
    mainWeaponType: mainWeaponResolved?.weaponType,
  });
  const totalSpiritReserved = auraEval.totalSpiritReserved;
  // Elemental Relics use monster-level aura gems, capped at minion level 85.
  // Their auras originate from the minion, so the player's outgoing aura effect does not apply.
  if (build.game === 'poe1' && initialMainGroup?.gems.some((gem) => gem.enabled &&
      ((getGemById('poe1', gem.gemId)?.modFlags ?? 0) & ModFlag.Attack))) {
    const relic = build.skills.filter((group) => group.enabled).flatMap((group) => group.gems)
      .find((gem) => gem.enabled && gem.gemId === 'poe1_summonelementalrelic' && gem.enableGlobal1 !== false);
    if (relic) {
      const minionLevel = Math.min(85, build.level);
      const auraLevel = Math.max(1, Math.floor((minionLevel - 30) / 2));
      const effect = Math.max(0, 1 + db.sum('INC', ['MinionAuraEffect', 'AuraEffectOnSelf']) / 100);
      const selected = relic.skillMinion ?? 'GuardianRelicAll';
      for (const [element, name] of [['Fire', 'Anger'], ['Cold', 'Hatred'], ['Lightning', 'Wrath']] as const) {
        if (selected !== 'GuardianRelicAll' && selected !== `GuardianRelic${element}`) continue;
        if (db.getEvalContext().conditions[`AffectedBy${name}`]) continue;
        const def = getGemById('poe1', `poe1_${name.toLowerCase()}`);
        if (!def) continue;
        for (const mod of resolveGemLevelEntry(def, auraLevel)?.compiledMods ?? def.compiledMods ?? []) {
          if (typeof mod.value !== 'number' || mod.target !== 'player') continue;
          const nextMod = (resolveGemLevelEntry(def, auraLevel + 1)?.compiledMods ?? [])
            .find((candidate) => candidate.name === mod.name && candidate.type === mod.type &&
              candidate.keywordFlags === mod.keywordFlags && candidate.flags === mod.flags);
          const value = mod.type === 'BASE' && /(?:Min|Max)$/.test(mod.name) &&
              typeof nextMod?.value === 'number' && minionLevel >= 30 && minionLevel % 2 === 1
            ? (mod.value + nextMod.value) / 2 : mod.value;
          db.addMod({ name: mod.name, type: mod.type, value: Math.floor(value * effect),
            flags: mod.flags ?? 0, keywordFlags: mod.keywordFlags ?? 0, source: `Elemental Relic: ${name}` });
        }
        db.setCondition(`AffectedBy${name}`, true);
      }
    }
  }


  // PoE 2 Item-granted Elemental Exposure on Hit (e.g. The Whispering Ice: 60% Exposure -> -30% on Boss)
  if (build.game === 'poe2') {
    const itemEleExp = db.max('ItemEleExposureOnHit') ?? 0;
    if (itemEleExp > 0) {
      for (const el of ['Fire', 'Cold', 'Lightning'] as const) {
        auraEnemyDb.addMod({
          name: `${el}Exposure`,
          type: 'MAX',
          value: itemEleExp,
          flags: 0,
          keywordFlags: 0,
          source: 'Item: Elemental Exposure on Hit',
        });
      }
    }
    // PoE 2 Pounce (Predator's Mark):
    // Neutralize when Pounce shares its skill group with another ACTIVE Mark skill (e.g. Freezing Mark,
    // NOT Mark of Siphoning II support!). MinionPresenceCount itself is computed directly in
    // clusterAndReservation.ts following PoB 2 CalcPerform.lua:1352-1356.
    const pounceGroups = build.skills.filter(
      (grp) =>
        grp.enabled &&
        (!grp.weaponSets || grp.weaponSets.length === 0 || grp.weaponSets.includes(build.activeWeaponSet)) &&
        grp.gems.some((gm) => gm.enabled && getGemById('poe2', gm.gemId)?.name.en.trim().toLowerCase() === 'pounce'),
    );
    if (pounceGroups.length > 0) {
      const pounceHasActiveOverrideMark = pounceGroups.every((grp) =>
        grp.gems.some((gm) => {
          if (!gm.enabled) return false;
          const gd = getGemById('poe2', gm.gemId);
          if (!gd || gd.category !== 'active') return false;
          const gn = gd.name.en.trim().toLowerCase();
          return gn !== 'pounce' && /\bmark\b/i.test(gn);
        }),
      );
      if (pounceHasActiveOverrideMark) {
        const predSources = auraEnemyDb
          .calcStat('DamageTaken')
          .sources.filter((s) => s.type === 'INC' && typeof s.value === 'number' && s.source.startsWith("Predator's Mark (Pounce"));
        for (const s of predSources) {
          const applied = s.value as number;
          auraEnemyDb.addMod({
            name: 'DamageTaken',
            type: 'INC',
            value: -applied,
            flags: 0,
            keywordFlags: 0,
            source: 'Pounce Active Mark Override Adjustment',
          });
        }
      }
    }
    // PoE 2 Freezing Mark (Buff: Gain 30% of Damage as Extra Cold Damage) & Active-Skill Exposure (e.g. Primal Strikes -50%)
    let hasPoe2FreezingMark = false;
    let hasAnyPoe2Curse = false;
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      if (grp.weaponSets && grp.weaponSets.length > 0 && !grp.weaponSets.includes(build.activeWeaponSet)) continue;
      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = getGemById('poe2', gm.gemId);
        if (!gd) continue;
        const gn = gd.name.en.trim().toLowerCase();
        if (gn === 'freezing mark') hasPoe2FreezingMark = true;
        if (gd.tags.some((t) => t.toLowerCase() === 'curse') && !gd.tags.some((t) => t.toLowerCase() === 'mark')) {
          hasAnyPoe2Curse = true;
        }
        // Propagate enemy Exposure from enabled active skills (e.g. Primal Strikes `Fire/Cold/LightningExposure: 50`)
        for (const cm of gd.compiledMods ?? []) {
          if (
            cm.target === 'enemy' &&
            typeof cm.value === 'number' &&
            cm.value > 0 &&
            (cm.name === 'FireExposure' || cm.name === 'ColdExposure' || cm.name === 'LightningExposure')
          ) {
            auraEnemyDb.addMod({
              name: cm.name,
              type: 'MAX',
              value: cm.value,
              flags: 0,
              keywordFlags: 0,
              source: `Skill: ${gd.name.en}`,
            });
          }
        }
      }
    }
    if (
      hasPoe2FreezingMark &&
      !db.calcStat('DamageGainAsCold').sources.some((s) => /freezing mark/i.test(s.source))
    ) {
      db.addMod({
        name: 'DamageGainAsCold',
        type: 'BASE',
        value: 30,
        flags: 0,
        keywordFlags: 0,
        source: 'Buff: Freezing Mark',
      });
    }
    if (hasAnyPoe2Curse) {
      const cursedTaken = db.sum('BASE', 'EnemyCursedDamageTaken');
      if (cursedTaken !== 0) {
        auraEnemyDb.addMod({
          name: 'DamageTaken',
          type: 'INC',
          value: cursedTaken,
          flags: 0,
          keywordFlags: 0,
          source: 'Enemies you Curse',
        });
      }
      for (const el of ['Fire', 'Cold', 'Lightning', 'Chaos', 'Elemental'] as const) {
        const cRes = db.sum('BASE', `EnemyCursed${el}Resist`);
        if (cRes !== 0) {
          if (el === 'Elemental') {
            for (const sub of ['Fire', 'Cold', 'Lightning'] as const) {
              auraEnemyDb.addMod({ name: `${sub}Resist`, type: 'BASE', value: cRes, flags: 0, keywordFlags: 0, source: 'Enemies you Curse' });
            }
          } else {
            auraEnemyDb.addMod({ name: `${el}Resist`, type: 'BASE', value: cRes, flags: 0, keywordFlags: 0, source: 'Enemies you Curse' });
          }
        }
      }
    }
    // PoE 2 Sigil of Power effective level scaling (includes +Spell / +All Skill levels from gear, e.g. Whispering Ice +9)
    let bestSigilGem: { level: number } | undefined;
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      if (grp.weaponSets && grp.weaponSets.length > 0 && !grp.weaponSets.includes(build.activeWeaponSet)) continue;
      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = getGemById('poe2', gm.gemId);
        if (gd && gd.name.en.trim().toLowerCase() === 'sigil of power') {
          if (!bestSigilGem || gm.level > bestSigilGem.level) bestSigilGem = { level: gm.level };
        }
      }
    }
    if (bestSigilGem) {
      const sigilStages = Math.min(
        4,
        Math.max(1, Math.round(Number(cfg.rawInputs?.sigilOfPowerStages ?? 1) || 1)),
      );
      const effSigilLv = Math.min(
        40,
        Math.max(
          1,
          bestSigilGem.level +
            Math.round(db.sum('BASE', ['GemLevel:all', 'GemLevel:spell', 'AllSkillGemLevel', 'SpellSkillGemLevel'])),
        ),
      );
      const perStageMore = 10 + Math.floor((effSigilLv - 1) / 4);
      const desiredSigilMore = perStageMore * sigilStages;
      const existingSigilMore = db
        .calcStat('Damage', ModFlag.Spell)
        .sources.filter((s) => s.type === 'MORE' && typeof s.value === 'number' && /sigil of power/i.test(s.source))
        .reduce((acc, s) => acc + (s.value as number), 0);
      if (desiredSigilMore > existingSigilMore) {
        const deltaMore = ((100 + desiredSigilMore) / Math.max(1, 100 + existingSigilMore) - 1) * 100;
        db.addMod({
          name: 'Damage',
          type: 'MORE',
          value: deltaMore,
          flags: ModFlag.Spell,
          keywordFlags: 0,
          source: `Sigil of Power (Lv.${effSigilLv} Stage ${sigilStages} Scaling)`,
        });
      }
    }
  }
  // PoE 1 Bonechill Support on chilling active skills (gated on Chilled/ChillingArea)
  // + Bear Trap (+25% Trap/Mine Damage Taken) + Mark the Prey + Temporal Chains Boss CurseEffect scaling (`CalcPerform.lua:3283`)
  if (build.game === 'poe1') {
    const alreadyHasBonechill = auraEnemyDb
      .calcStat('ColdDamageTaken')
      .sources.some((s) => s.type === 'INC' && /bonechill/i.test(s.source));
    const enemyChilledForBonechill = Boolean(
      cfg.enemyChilled ||
        cfg.rawInputs?.conditionEnemyChilled ||
        Number(cfg.rawInputs?.conditionEnemyChilledEffect ?? 0) > 0,
    );
    if (!alreadyHasBonechill) {
      let bestBonechillChillEff = 0;
      for (const grp of build.skills) {
        if (!grp.enabled) continue;
        let hasBonechillSup = false;
        let hasNonSkitterActive = false;
        let hasChillingAreaSkill = false;
        let groupChillEffInc = 0;
        for (const gm of grp.gems) {
          if (!gm.enabled) continue;
          const gd = getGemById('poe1', gm.gemId);
          if (!gd) continue;
          const gn = gd.name.en.trim().toLowerCase().replace(/\s+support$/i, '');
          if (gn === 'bonechill') {
            hasBonechillSup = true;
            groupChillEffInc += 25 + Math.max(0, gm.level - 1);
          } else if (gn === 'unbound ailments' || gn === 'awakened unbound ailments') {
            groupChillEffInc += 35 + Math.max(0, gm.level - 1);
          } else if (gd.category === 'active' && gn !== 'summon skitterbots') {
            hasNonSkitterActive = true;
            if (/^(?:vortex|creeping frost|cold snap|vaal cold snap|arctic armour|skitterbots)/i.test(gn)) {
              hasChillingAreaSkill = true;
            }
          }
        }
        if (hasBonechillSup && hasNonSkitterActive && (enemyChilledForBonechill || hasChillingAreaSkill)) {
          const cfgChill =
            typeof cfg.rawInputs?.conditionEnemyChilledEffect === 'number' && cfg.rawInputs.conditionEnemyChilledEffect > 0
              ? cfg.rawInputs.conditionEnemyChilledEffect
              : 0;
          const defaultChill = Math.floor(
            10 * Math.max(0, 1 + (groupChillEffInc + db.sum('INC', ['EnemyChillEffect', 'ChillEffect'])) / 100) + 1e-9,
          );
          const chillEff = Math.min(30, Math.max(cfgChill, defaultChill));
          if (chillEff > bestBonechillChillEff) bestBonechillChillEff = chillEff;
        }
      }
      if (bestBonechillChillEff > 0) {
        auraEnemyDb.addMod({
          name: 'ColdDamageTaken',
          type: 'INC',
          value: bestBonechillChillEff,
          flags: 0,
          keywordFlags: 0,
          source: 'Support: Bonechill',
        });
      }
    }
    // PoE 1 Bear Trap debuff: Enemies take 25% increased Damage from Trap or Mine Hits
    const hasBearTrap = build.skills.some(
      (grp) =>
        grp.enabled &&
        grp.gems.some((gm) => gm.enabled && getGemById('poe1', gm.gemId)?.name.en.trim().toLowerCase() === 'bear trap'),
    );
    if (
      hasBearTrap &&
      !auraEnemyDb.calcStat('DamageTaken').sources.some((s) => /bear trap/i.test(s.source))
    ) {
      auraEnemyDb.addMod({
        name: 'DamageTaken',
        type: 'INC',
        value: 25,
        flags: 0,
        keywordFlags: KeywordFlag.Trap,
        source: 'Debuff: Bear Trap',
      });
      auraEnemyDb.addMod({
        name: 'DamageTaken',
        type: 'INC',
        value: 25,
        flags: 0,
        keywordFlags: KeywordFlag.Mine,
        source: 'Debuff: Bear Trap',
      });
    }
    // PoE 1 Aspect of the Spider: 5% increased Damage Taken per Spider's Web stack (default 3, cap 4 with Fenumus' Weave)
    const hasAspectSpider = build.skills.some(
      (grp) =>
        grp.enabled &&
        grp.gems.some((gm) => gm.enabled && getGemById('poe1', gm.gemId)?.name.en.trim().toLowerCase() === 'aspect of the spider'),
    );
    const rawSpiderWebs = Number(cfg.rawInputs?.aspectOfTheSpiderWebStacks ?? 0);
    if (
      (hasAspectSpider || rawSpiderWebs > 0) &&
      !auraEnemyDb.calcStat('DamageTaken').sources.some((s) => /spider/i.test(s.source))
    ) {
      const stacks = Math.min(4, Math.max(1, Number.isFinite(rawSpiderWebs) && rawSpiderWebs > 0 ? Math.floor(rawSpiderWebs) : 3));
      auraEnemyDb.addMod({
        name: 'DamageTaken',
        type: 'INC',
        value: stacks * 5,
        flags: 0,
        keywordFlags: 0,
        source: `Debuff: Aspect of the Spider (${stacks} Webs)`,
      });
    }
    // PoE 1 Summon Skitterbots: 10% more Trap and Mine Damage (at Lv20: 10%, scales +0.5%/lv above 20)
    let bestSkitterLv = 0;
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = getGemById('poe1', gm.gemId);
        if (gd && gd.name.en.trim().toLowerCase() === 'summon skitterbots') {
          if (gm.level > bestSkitterLv) bestSkitterLv = gm.level;
        }
      }
    }
    if (
      bestSkitterLv > 0 &&
      !db.calcStat('Damage', 0, KeywordFlag.Mine).sources.some((s) => s.type === 'MORE' && /skitterbots/i.test(s.source))
    ) {
      const skitterMore = Math.min(19, Math.max(1, bestSkitterLv <= 20 ? Math.floor(bestSkitterLv * 0.5) : 10 + Math.floor((bestSkitterLv - 20) * 0.5)));
      db.addMod({ name: 'Damage', type: 'MORE', value: skitterMore, flags: 0, keywordFlags: KeywordFlag.Trap, source: 'Summon Skitterbots' });
      db.addMod({ name: 'Damage', type: 'MORE', value: skitterMore, flags: 0, keywordFlags: KeywordFlag.Mine, source: 'Summon Skitterbots' });
    }
    // PoE 1 Mark the Prey: Marked Enemy takes X% increased Damage
    const markPreyTaken = db.sum('BASE', 'MarkedEnemyDamageTaken');
    if (markPreyTaken > 0) {
      const hasMarkActive = build.skills.some(
        (grp) =>
          grp.enabled &&
          grp.gems.some((gm) => {
            if (!gm.enabled) return false;
            const gd = getGemById('poe1', gm.gemId);
            return Boolean(gd && (gd.tags.some((t) => t.toLowerCase() === 'mark') || /\bmark$/i.test(gd.name.en)));
          }),
      );
      if (hasMarkActive) {
        auraEnemyDb.addMod({
          name: 'DamageTaken',
          type: 'INC',
          value: markPreyTaken,
          flags: 0,
          keywordFlags: 0,
          source: 'Tree: Mark the Prey',
        });
      }
    }
    if (cfg.enemyIsBoss !== 'None') {
      const tcSources = auraEnemyDb
        .calcStat('BuffExpireFaster')
        .sources.filter((s) => s.type === 'MORE' && typeof s.value === 'number' && s.value < 0 && /temporal chains/i.test(s.source));
      if (tcSources.length > 0) {
        const bossCurseScale = cfg.enemyIsBoss === 'Pinnacle' ? 0.67 : 0.67;
        for (const s of tcSources) {
          const curVal = s.value as number; // negative, e.g. -25
          // Neutralize excess negative MORE so effective multiplier becomes 1 + curVal * bossCurseScale / 100
          const targetMult = Math.max(0.25, 1 + (curVal * bossCurseScale) / 100);
          const curMult = Math.max(0.25, 1 + curVal / 100);
          const corrMore = (targetMult / curMult - 1) * 100;
          if (Math.abs(corrMore) > 0.1) {
            auraEnemyDb.addMod({
              name: 'BuffExpireFaster',
              type: 'MORE',
              value: corrMore,
              flags: 0,
              keywordFlags: 0,
              source: 'Temporal Chains (Boss Curse Effect)',
            });
          }
        }
      }
    }
  }

  // PoE 2 Exposure & Blasphemy Normalization (PoB2 CalcPerform.lua:3478-3509 & act_int.lua:1062-1155):
  // 1. Move Exposure-granting skill raw Fire/Cold/LightningResist mods (e.g. Frost Bomb -20, Primal Strikes -50)
  //    into Fire/Cold/LightningExposure MAX so only the strongest source applies and Boss -50% ExposureEffectOnSelf scales them!
  // 2. Neutralize Support: Potent Exposure if it came from a skill group with no enabled active skill.
  // 3. Apply Blasphemy's `-(50 - floor((lv - 1) / 2))%` less Curse Effect to PoE 2 curses socketed with Blasphemy.
  if (build.game === 'poe2') {
    // Marks (including Predator's Mark applied by Pounce) are curses. Some mark
    // skill handlers return after their buff, so synchronize the shared curse
    // condition before evaluating passives such as Decrepifying Curse.
    if (db.getEvalContext().conditions.EnemyMarked || auraEnemyDb.getEvalContext().conditions.Marked) {
      db.setCondition('EnemyCursed', true);
      db.setCondition('Cursed', true);
      auraEnemyDb.setCondition('Cursed', true);
    }
    const exposureSkillSources = new Map<string, Set<'Fire' | 'Cold' | 'Lightning'>>();
    const poe2CurseScalingBySource = new Map<string, { multiplier: number; baseMods: NonNullable<GemDefinition['compiledMods']>; relative?: boolean }>();
    let hasLinkedPotentExposure = false;
    let hasUnlinkedPotentExposure = false;
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      if (grp.weaponSets && grp.weaponSets.length > 0 && !grp.weaponSets.includes(build.activeWeaponSet)) continue;
      const enabledDefs = grp.gems
        .filter((g) => g.enabled)
        .map((g) => ({ inst: g, def: getGemById('poe2', g.gemId) }))
        .filter((x): x is { inst: typeof grp.gems[number]; def: NonNullable<ReturnType<typeof getGemById>> } => Boolean(x.def));
      const hasActiveInGroup = enabledDefs.some((x) => x.def.category === 'active');
      if (enabledDefs.some((x) => x.def.name.en.trim().toLowerCase() === 'potent exposure')) {
        if (hasActiveInGroup) hasLinkedPotentExposure = true;
        else hasUnlinkedPotentExposure = true;
      }
      const blasphemyGem = enabledDefs.find((x) => x.def.id === 'poe2_blasphemy');
      // Collect PoE 2 curse-effect support gems (e.g. Heightened Curse +25% CurseEffect) not handled by clusterAndReservation
      let groupExtraCurseInc = 0;
      for (const { def } of enabledDefs) {
        if (def.category !== 'support') continue;
        for (const cm of def.compiledMods ?? []) {
          if (cm.name === 'CurseEffect' && cm.type === 'INC' && typeof cm.value === 'number') {
            groupExtraCurseInc += cm.value;
          }
        }
      }
      for (const { def, inst } of enabledDefs) {
        const lowerName = def.name.en.trim().toLowerCase();
        const cmods = def.compiledMods ?? [];
        const isKnownAllEleExposure = lowerName === 'frost bomb' || lowerName === 'primal strikes';
        for (const el of ['Fire', 'Cold', 'Lightning'] as const) {
          // Quality augments this skill's exposure before competing with other
          // sources; it is not a separate exposure whose magnitude is MAXed.
          const qualityExposure = (def.qualityCompiledMods ?? []).filter((m) =>
            m.name === `${el}Exposure` && m.type === 'BASE' && m.target === 'enemy' && typeof m.value === 'number');
          if (qualityExposure.length > 0) {
            const bonus = resolveGemBonuses(def, db, []);
            const levelMods = resolveGemLevelEntry(def, Math.min(40, Math.max(1, inst.level + bonus.levelBonus)))?.compiledMods ?? cmods;
            const base = levelMods.filter((m) => m.name === `${el}Exposure` && m.type === 'BASE' && m.target === 'enemy')
              .reduce((sum, m) => sum + Number(m.value), 0);
            const quality = Math.max(0, inst.quality + bonus.qualityBonus);
            const magnitude = base + Math.trunc(qualityExposure.reduce((sum, m) => sum + Number(m.value), 0) * quality);
            auraEnemyDb.addMod({ name: `${el}Exposure`, type: 'MAX', value: magnitude,
              flags: 0, keywordFlags: 0, source: `Skill: ${def.name.en}` });
          }
          if (
            isKnownAllEleExposure ||
            cmods.some((m) => m.name === `${el}Exposure` && m.target === 'enemy')
          ) {
            let set = exposureSkillSources.get(lowerName);
            if (!set) {
              set = new Set();
              exposureSkillSources.set(lowerName, set);
            }
            set.add(el);
          }
        }
        const isHex = def.tags.some((t) => t.toLowerCase() === 'curse') && !def.tags.some((t) => t.toLowerCase() === 'mark');
        if (isHex) {
          if (blasphemyGem) {
            const bBonus = resolveGemBonuses(blasphemyGem.def, db, []);
            const bLv = Math.max(1, Math.min(40, Math.round(blasphemyGem.inst.level + bBonus.levelBonus)));
            const curseBonus = resolveGemBonuses(def, db, []);
            const quality = Math.max(0, inst.quality + curseBonus.qualityBonus);
            const curseLevel = Math.min(40, Math.max(1, inst.level + curseBonus.levelBonus));
            poe2CurseScalingBySource.set(lowerName, {
              multiplier: computePoe2BlasphemyCurseMultiplier(build.game, {
                level: bLv, quality: blasphemyGem.inst.quality + bBonus.qualityBonus,
                curseEffectIncPct: db.sum('INC', 'CurseEffect', ModFlag.Spell, KeywordFlag.Curse) + Math.trunc(quality * 0.5) + groupExtraCurseInc,
                auraMagnitudeIncPct: db.sum('INC', 'AuraMagnitude'),
                bossMultiplier: cfg.enemyIsBoss === 'None' ? 1 : 0.5,
              }),
              baseMods: resolveGemLevelEntry(def, curseLevel)?.compiledMods ?? def.compiledMods ?? [],
            });
          } else if (groupExtraCurseInc !== 0) {
            const baseCurseInc = db.sum('INC', 'CurseEffect', ModFlag.Spell, KeywordFlag.Curse);
            poe2CurseScalingBySource.set(lowerName, {
              multiplier: (100 + baseCurseInc + groupExtraCurseInc) / Math.max(1, 100 + baseCurseInc),
              baseMods: [], relative: true,
            });
          }
        }
      }
    }
    if (hasUnlinkedPotentExposure && !hasLinkedPotentExposure) {
      const peSources = auraEnemyDb
        .calcStat('ExposureEffect')
        .sources.filter((s) => s.type === 'INC' && s.source === 'Support: Potent Exposure');
      const peSum = peSources.reduce((acc, s) => acc + (typeof s.value === 'number' ? s.value : 0), 0);
      if (peSum > 0) {
        auraEnemyDb.addMod({ name: 'ExposureEffect', type: 'INC', value: -peSum, flags: 0, keywordFlags: 0, source: 'Unlinked Potent Exposure Guard' });
      }
    }
    for (const el of ['Fire', 'Cold', 'Lightning'] as const) {
      const statName = `${el}Resist`;
      const resSources = auraEnemyDb.calcStat(statName).sources;
      for (const s of resSources) {
        if (s.type !== 'BASE' || typeof s.value !== 'number' || s.value >= 0) continue;
        const mSrc = s.source.match(/^Aura\/Buff:\s*(.+?)(?:\s*\(Lv\.\d+\))?$/i);
        if (!mSrc) continue;
        const skillLower = mSrc[1]!.trim().toLowerCase();
        if (exposureSkillSources.get(skillLower)?.has(el)) {
          auraEnemyDb.addMod({ name: statName, type: 'BASE', value: -s.value, flags: 0, keywordFlags: 0, source: `Normalize Exposure (${mSrc[1]})` });
          auraEnemyDb.addMod({ name: `${el}Exposure`, type: 'MAX', value: Math.abs(s.value), flags: 0, keywordFlags: 0, source: s.source });
        }
      }
    }
    if (poe2CurseScalingBySource.size > 0) {
      for (const resStat of ['ChaosResist', 'FireResist', 'ColdResist', 'LightningResist', 'ElementalResist'] as const) {
        const resSources = auraEnemyDb.calcStat(resStat).sources;
        for (const s of resSources) {
          if (s.type !== 'BASE' || typeof s.value !== 'number' || s.value >= 0) continue;
          const mSrc = s.source.match(/^Aura\/Buff:\s*(.+?)(?:\s*\(Lv\.\d+\))?$/i);
          if (!mSrc) continue;
          const curseKey = mSrc[1]!.trim().toLowerCase();
          const scaling = poe2CurseScalingBySource.get(curseKey);
          if (!scaling) continue;
          const baseValue = scaling.baseMods.find((m) => m.name === resStat && m.type === 'BASE' && typeof m.value === 'number')?.value;
          if (typeof baseValue !== 'number' && !scaling.relative) continue;
          const scaledVal = -Math.floor(Math.abs(scaling.relative ? s.value : baseValue as number) * scaling.multiplier + 1e-9);
          const delta = scaledVal - s.value;
          if (delta !== 0) {
            auraEnemyDb.addMod({
              name: resStat,
              type: 'BASE',
              value: delta,
              flags: 0,
              keywordFlags: 0,
              source: `PoE2 Curse Scaling (${mSrc[1]})`,
            });
          }
        }
      }
      for (const s of auraEnemyDb.calcStat('BuffExpireFaster').sources) {
        if (s.type !== 'MORE' || typeof s.value !== 'number' || s.value >= 0) continue;
        const curseKey = s.source.match(/^Aura\/Buff:\s*(.+?)(?:\s*\(Lv\.\d+\))?$/i)?.[1]?.trim().toLowerCase();
        const scaling = curseKey ? poe2CurseScalingBySource.get(curseKey) : undefined;
        if (!scaling || scaling.relative) continue;
        const target = -Math.floor(Math.abs(s.value) * scaling.multiplier + 1e-9);
        const correction = ((1 + target / 100) / (1 + s.value / 100) - 1) * 100;
        auraEnemyDb.addMod({ name: 'BuffExpireFaster', type: 'MORE', value: correction,
          flags: 0, keywordFlags: 0, source: `PoE2 Curse Scaling (${curseKey})` });
      }
    }
  }

  // Evaluate Vaal active buffs, Herald of Agony Virulence, & Plague Bearer (skipping skills already handled by auraEval)
  const auraHandledNames = new Set(auraEval.auras.map((a) => a.gemName.trim().toLowerCase()));
  const nonOverlappingPersistentGroups = normalizedSkillsForAuras.map((grp) => ({
    ...grp,
    gems: grp.gems.filter((gm) => {
      const gd = getGemById(build.game, gm.gemId);
      if (!gd) return false;
      const gn = gd.name.en.trim().toLowerCase();
      if (gn.startsWith('vaal ')) return true;
      return !auraHandledNames.has(gn);
    }),
  }));
  evaluatePersistentBuffAndStanceSkills(
    nonOverlappingPersistentGroups,
    build.activeWeaponSet,
    build.game,
    db,
    auraEnemyDb,
    (id) => getGemById(build.game, id),
  );

  // 5. Build Configuration (Charges, Onslaught, Custom Mods)
  if (build.game === 'poe1') {
    const pantheonMajor = cfg.pantheonMajor ?? 'None';
    if (pantheonMajor === 'Solaris') {
      db.addMod({ name: 'PhysDamageReduction', type: 'BASE', value: 6, flags: 0, keywordFlags: 0, source: 'Pantheon: Soul of Solaris' });
    } else if (pantheonMajor === 'Lunaris') {
      db.addMod({ name: 'PhysDamageReduction', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, source: 'Pantheon: Soul of Lunaris' });
      db.addMod({ name: 'MovementSpeed', type: 'INC', value: 1, flags: 0, keywordFlags: 0, source: 'Pantheon: Soul of Lunaris' });
    } else if (pantheonMajor === 'BrineKing') {
      db.addMod({ name: 'ColdResist', type: 'BASE', value: 0, flags: 0, keywordFlags: 0, source: 'Pantheon: Soul of the Brine King' });
    }

    const pantheonMinor = cfg.pantheonMinor ?? 'None';
    if (pantheonMinor === 'Shakari') {
      db.addMod({ name: 'ChaosResist', type: 'BASE', value: 5, flags: 0, keywordFlags: 0, source: 'Pantheon: Soul of Shakari' });
    } else if (pantheonMinor === 'Gruthkul') {
      db.addMod({ name: 'PhysDamageReduction', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, source: 'Pantheon: Soul of Gruthkul' });
    } else if (pantheonMinor === 'Tukohama') {
      db.addMod({ name: 'PhysDamageReduction', type: 'BASE', value: 3, flags: 0, keywordFlags: 0, source: 'Pantheon: Soul of Tukohama' });
    } else if (pantheonMinor === 'Garukhan') {
      db.addMod({ name: 'MovementSpeed', type: 'INC', value: 5, flags: 0, keywordFlags: 0, source: 'Pantheon: Soul of Garukhan' });
    }
  }

  const hasExistingOnslaught =
    db.flag('Onslaught') ||
    db
      .calcStat('MovementSpeed')
      .sources.some((s) => s.type === 'INC' && /onslaught|thrillsteel/i.test(s.source));
  const onslaughtEffInc = db.sum('INC', ['OnslaughtEffect', 'BuffEffectOnSelf']);
  if (cfg.onslaught && !hasExistingOnslaught) {
    const silverFlaskForCfg = flaskEval.perFlask.find((f) => f.baseName === 'Silver Flask');
    const flaskEffBonusPct = silverFlaskForCfg ? Math.round((silverFlaskForCfg.effectMult - 1) * 100) : 0;
    const onslaughtVal = Math.floor(20 * Math.max(0, 1 + (flaskEffBonusPct + onslaughtEffInc) / 100) + 1e-9);
    if (onslaughtVal > 0) {
      db.addMod({ name: 'Speed', type: 'INC', value: onslaughtVal, flags: ModFlag.Attack, keywordFlags: 0, source: 'Onslaught' });
      db.addMod({ name: 'Speed', type: 'INC', value: onslaughtVal, flags: ModFlag.Spell, keywordFlags: 0, source: 'Onslaught' });
      db.addMod({ name: 'MovementSpeed', type: 'INC', value: onslaughtVal, flags: 0, keywordFlags: 0, source: 'Onslaught' });
    }
  }
  if (build.game === 'poe1' && cfg.conditionLowLife && db.flag('PainAttunement')) {
    db.addMod({
      name: 'Damage',
      type: 'MORE',
      value: 30,
      flags: ModFlag.Spell,
      keywordFlags: 0,
      source: 'Pain Attunement (Low Life)',
    });
  }
  if (
    cfg.buffArcaneSurge ||
    db.getEvalContext().conditions.AffectedByArcaneSurge ||
    db.flag('Condition:ArcaneSurge') ||
    db.flag('Condition:AffectedByArcaneSurge')
  ) {
    db.setCondition('AffectedByArcaneSurge', true);
  }
  if (build.game === 'poe1' && (cfg.buffTailwind || db.flag('Condition:Tailwind'))) {
    // PoE 1 3.25+ Tailwind: 8% increased Action Speed scaled by TailwindEffect (Deadeye Gathering Winds: +10% per Gale Force, cap 10 -> 16%)
    // Added directly into `ActionSpeed INC` so it combines additively with Boots Action Speed (PoB1 CalcOffence.lua)
    const rawGaleForce = Number(cfg.rawInputs?.multiplierGaleForce ?? db.getEvalContext().multipliers.GaleForce ?? 0);
    const hasGatheringWinds = allAllocatedNodeDefs.some(
      (n) => n.name.en.trim().toLowerCase() === 'gathering winds',
    );
    const galeForceEff =
      hasGatheringWinds && Number.isFinite(rawGaleForce) && rawGaleForce > 0
        ? Math.min(10, Math.floor(rawGaleForce)) * 10
        : 0;
    const tailwindEffInc = db.sum('INC', 'TailwindEffect') + galeForceEff;
    const tailwindActionSpd = Math.floor(8 * Math.max(0, 1 + tailwindEffInc / 100) + 1e-9);
    if (tailwindActionSpd > 0) {
      db.addMod({ name: 'ActionSpeed', type: 'INC', value: tailwindActionSpd, flags: 0, keywordFlags: 0, source: 'Tailwind' });
      db.addMod({ name: 'MovementSpeed', type: 'MORE', value: tailwindActionSpd, flags: 0, keywordFlags: 0, source: 'Tailwind' });
    }
  } else if (build.game === 'poe2') {
    const rawTw = Number(cfg.rawInputs?.multiplierTailwind ?? db.getEvalContext().multipliers.Tailwind ?? 0);
    const twStacks = Number.isFinite(rawTw) ? Math.min(10, Math.max(0, Math.floor(rawTw))) : 0;
    if (twStacks > 0) {
      // PoE 2 Tailwind (CalcSetup.lua:1013-1017): +2% Attack/Cast Speed, +1% MoveSpeed, +1% DeflectEffect, +10% Evasion per stack (cap 10)
      db.addMod({ name: 'Speed', type: 'INC', value: 2 * twStacks, flags: ModFlag.Attack, keywordFlags: 0, source: `Tailwind (${twStacks})` });
      db.addMod({ name: 'Speed', type: 'INC', value: 2 * twStacks, flags: ModFlag.Cast, keywordFlags: 0, source: `Tailwind (${twStacks})` });
      db.addMod({ name: 'MovementSpeed', type: 'INC', value: twStacks, flags: 0, keywordFlags: 0, source: `Tailwind (${twStacks})` });
      db.addMod({ name: 'DeflectEffect', type: 'INC', value: twStacks, flags: 0, keywordFlags: 0, source: `Tailwind (${twStacks})` });
      db.addMod({ name: 'Evasion', type: 'INC', value: 10 * twStacks, flags: 0, keywordFlags: 0, source: `Tailwind (${twStacks})` });
    }
  }
  if (cfg.enemyIntimidated) {
    db.addMod({ name: 'EnemyDamageTaken', type: 'INC', value: 10, flags: ModFlag.Attack, keywordFlags: 0, source: 'Intimidated' });
  }
  if (
    build.game === 'poe1' &&
    db.flag('EnemyCoveredInAshAuto') &&
    !cfg.rawInputs?.conditionEnemyCoveredInAsh &&
    !auraEnemyDb.calcStat('FireDamageTaken').sources.some((s) => /ash/i.test(s.source))
  ) {
    auraEnemyDb.addMod({
      name: 'FireDamageTaken',
      type: 'INC',
      value: 20,
      flags: 0,
      keywordFlags: 0,
      source: 'Covered in Ash (Settling Ash)',
    });
  }
  if (cfg.enemyUnnerved) {
    db.addMod({ name: 'EnemyDamageTaken', type: 'INC', value: 10, flags: ModFlag.Spell, keywordFlags: 0, source: 'Unnerved' });
  }
  if (cfg.witheredStacks && cfg.witheredStacks > 0) {
    const maxWither = build.game === 'poe2' ? 10 : 15;
    const stacks = Math.min(maxWither, Math.max(0, Math.round(cfg.witheredStacks)));
    const basePerStack = build.game === 'poe2' ? 5 : 6;
    const perStack = Math.floor(basePerStack * Math.max(0, 1 + db.sum('INC', 'WitherEffect') / 100) + 1e-9);
    const witherInc = stacks * perStack;
    if (witherInc > 0) {
      auraEnemyDb.addMod({
        name: 'ChaosDamageTaken',
        type: 'INC',
        value: witherInc,
        flags: 0,
        keywordFlags: 0,
        source: `Withered (${stacks})`,
      });
    }
  }
  // Upstream PoB 2 CalcPerform.lua:718-721: Incision stacks grant +10% * (1 + IncisionEffect/100) SelfBleedChance per stack (up to 10)
  if (build.game === 'poe2') {
    const rawIncisionStacks = Number(
      auraEnemyDb.getEvalContext().multipliers.IncisionStack ??
        db.getEvalContext().multipliers.IncisionStack ??
        cfg.rawInputs?.multiplierIncisionStackCount ??
        0,
    );
    const incisionStacks = Number.isFinite(rawIncisionStacks)
      ? Math.min(10, Math.max(0, Math.floor(rawIncisionStacks)))
      : 0;
    if (incisionStacks > 0) {
      const incisionPerStack = 10 * Math.max(0, 1 + db.sum('INC', 'IncisionEffect') / 100);
      const incisionBleedChance = incisionPerStack * incisionStacks;
      if (incisionBleedChance > 0) {
        auraEnemyDb.addMod({
          name: 'SelfBleedChance',
          type: 'BASE',
          value: incisionBleedChance,
          flags: 0,
          keywordFlags: 0,
          source: `Incision (${incisionStacks})`,
        });
      }
    }
  }
  if (build.game === 'poe2') {
    // Upstream PoB 2 `ConfigOptions.lua:1885-1892` & `CalcPerform.lua:472-485`:
    // Gate `conditionEnemy<El>Exposure` on `CanApply<El>Exposure` (requires Exposure source on player/skills/items).
    const applyPoe2ExposureCfg = (el: 'Fire' | 'Cold' | 'Lightning', cfgEnabled: boolean) => {
      const hasSource =
        db.sum('BASE', `${el}ExposureChance`) > 0 ||
        db.flag('InflictExposure') ||
        db.flag('ExposureInPresence') ||
        auraEnemyDb.sum('BASE', `${el}Exposure`) > 0 ||
        (auraEnemyDb.max(`${el}Exposure`) ?? 0) > 0 ||
        build.skills.some((grp) => {
          if (!grp.enabled) return false;
          return grp.gems.some((gm) => {
            if (!gm.enabled) return false;
            const gd = getGemById('poe2', gm.gemId);
            if (!gd) return false;
            const ln = gd.name.en.trim().toLowerCase();
            if (ln === 'frost bomb' || ln === 'primal strikes') return true;
            if (ln.includes('exposure')) return true;
            return (gd.compiledMods ?? []).some(
              (m) =>
                m.name === `${el}Exposure` ||
                m.name === `${el}ExposureChance` ||
                m.name === 'InflictExposure',
            );
          });
        });
      db.setCondition(`CanApply${el}Exposure`, hasSource);
      if (cfgEnabled && hasSource) {
        auraEnemyDb.addMod({ name: `${el}Exposure`, type: 'BASE', value: 20, flags: 0, keywordFlags: 0, source: `${el} Exposure` });
        db.setCondition(`Enemy${el}Exposure`, true);
        db.setCondition('EnemyExposure', true);
        auraEnemyDb.setCondition(`${el}Exposure`, true);
        auraEnemyDb.setCondition('Exposure', true);
      }
    };
    applyPoe2ExposureCfg('Fire', Boolean(cfg.enemyFireExposure));
    applyPoe2ExposureCfg('Cold', Boolean(cfg.enemyColdExposure));
    applyPoe2ExposureCfg('Lightning', Boolean(cfg.enemyLightningExposure));
  } else {
    const extraExposure = db.sum('BASE', 'ExtraExposure');
    const exposureEffMult = Math.max(0, 1 + db.sum('INC', 'ExposureEffect') / 100);
    const exposureMinFloor = db.override('ExposureMin'); // e.g. -18 from Elemental Mastery
    const rawWocType = typeof cfg.rawInputs?.waveOfConvictionExposureType === 'string'
      ? cfg.rawInputs.waveOfConvictionExposureType.trim()
      : '';
    const hasEnabledWoc = build.skills.some(
      (grp) =>
        grp.enabled &&
        grp.gems.some((gm) => gm.enabled && getGemById('poe1', gm.gemId)?.name.en.trim().toLowerCase() === 'wave of conviction'),
    );
    const hasEnabledFrostBomb = build.skills.some(
      (grp) =>
        grp.enabled &&
        (!attackAuraMain || !grp.slot?.endsWith('Swap') || build.activeWeaponSet === 2) &&
        grp.gems.some((gm) => gm.enabled && getGemById('poe1', gm.gemId)?.name.en.trim().toLowerCase() === 'frost bomb'),
    );
    const wocExposureEl =
      hasEnabledWoc && (rawWocType === 'Fire' || rawWocType === 'Cold' || rawWocType === 'Lightning')
        ? rawWocType
        : '';
    const applyPoe1Exposure = (el: 'Fire' | 'Cold' | 'Lightning', cfgEnabled: boolean) => {
      const statName = `Enemy${el}Resist`;
      const auraStatName = `${el}Resist`;
      // Check existing item/skill exposure mods in db (e.g. Eldritch Gloves "-11% Fire Exposure on Hit")
      // AND exposure mods already placed on auraEnemyDb (e.g. Wave of Conviction / Hydrosphere / Frost Bomb)
      const existingExpVal = db
        .calcStat(statName)
        .sources.filter(
          (s) =>
            s.type === 'BASE' &&
            typeof s.value === 'number' &&
            s.value < 0 &&
            (/exposure/i.test(s.source) || /item \(gloves\)/i.test(s.source)),
        )
        .reduce((acc, s) => acc + (s.value as number), 0);
      const auraExpVal = auraEnemyDb
        .calcStat(auraStatName)
        .sources.filter(
          (s) =>
            s.type === 'BASE' &&
            typeof s.value === 'number' &&
            s.value < 0 &&
            /exposure/i.test(s.source),
        )
        .reduce((acc, s) => acc + (s.value as number), 0);
      const isWocEl = wocExposureEl === el;
      const isFrostBombCold = el === 'Cold' && hasEnabledFrostBomb;
      const hasAnyExposure = cfgEnabled || isWocEl || isFrostBombCold || existingExpVal < 0 || auraExpVal < 0;
      if (!hasAnyExposure) return;
      // PoB 1 never stacks two Exposures of the same element; auraExpVal from clusterAndReservation
      // already includes ExtraExposure & ExposureEffect, so compute dbTarget separately and take the strongest.
      const baseDbExpMag = Math.max(cfgEnabled ? 10 : 0, isWocEl ? 15 : 0, isFrostBombCold ? 15 : 0, Math.abs(existingExpVal));
      let effBaseExp = baseDbExpMag;
      if (effBaseExp > 0 && exposureMinFloor !== null && exposureMinFloor < 0) {
        effBaseExp = Math.max(effBaseExp, Math.abs(exposureMinFloor));
      }
      const dbTargetExp =
        effBaseExp > 0
          ? -Math.floor((effBaseExp + extraExposure) * exposureEffMult + 1e-9)
          : 0;
      const targetExp = Math.min(dbTargetExp, auraExpVal,
        auraExpVal < 0 && exposureMinFloor !== null ? exposureMinFloor : 0);
      const currentCombinedExp = existingExpVal + auraExpVal;
      const delta = targetExp - currentCombinedExp;
      if (delta !== 0) {
        db.addMod({ name: statName, type: 'BASE', value: delta, flags: 0, keywordFlags: 0, source: isWocEl ? `Wave of Conviction (${el} Exposure)` : `${el} Exposure` });
      }
      db.setCondition(`Enemy${el}Exposure`, true);
      db.setCondition('EnemyExposure', true);
    };
    applyPoe1Exposure('Fire', Boolean(cfg.enemyFireExposure));
    applyPoe1Exposure('Cold', Boolean(cfg.enemyColdExposure));
    applyPoe1Exposure('Lightning', Boolean(cfg.enemyLightningExposure));
  }

  // Grant Onslaught from Silver Flask if not already active via config or unique (scaled by Silver Flask + OnslaughtEffect!)
  if (!cfg.onslaught && !hasExistingOnslaught && flaskEval.grantsOnslaught) {
    const silverFlask = flaskEval.perFlask.find((f) => f.baseName === 'Silver Flask');
    const flaskEffPct = silverFlask ? Math.round((silverFlask.effectMult - 1) * 100) : 0;
    const onslaughtVal = Math.floor(20 * Math.max(0, 1 + (flaskEffPct + onslaughtEffInc) / 100) + 1e-9);
    if (onslaughtVal > 0) {
      db.addMod({ name: 'Speed', type: 'INC', value: onslaughtVal, flags: ModFlag.Attack, keywordFlags: 0, source: 'Silver Flask (Onslaught)' });
      db.addMod({ name: 'Speed', type: 'INC', value: onslaughtVal, flags: ModFlag.Spell, keywordFlags: 0, source: 'Silver Flask (Onslaught)' });
      db.addMod({ name: 'MovementSpeed', type: 'INC', value: onslaughtVal, flags: 0, keywordFlags: 0, source: 'Silver Flask (Onslaught)' });
    }
  }

  // Populate ModDB Tag Evaluation Context (Conditions, Multipliers, Equipment Stats)
  const wtMain = mainWeaponResolved?.weaponType;
  const usingStaff = wtMain === 'Staff' || wtMain === 'Quarterstaff';
  const usingTwoHanded = Boolean(mainWeaponResolved?.twoHanded);
  const usingOneHanded = Boolean(mainWeaponResolved && !mainWeaponResolved.twoHanded);
  const activeHeraldCount = auraEval.auras.filter((a) => a.isHerald).length;
  const hasActiveHerald = activeHeraldCount > 0;
  for (const a of auraEval.auras) {
    if (!a.isHerald) continue;
    const hKey = a.gemName.replace(/[^A-Za-z]/g, '');
    if (hKey) {
      db.setCondition(`AffectedBy${hKey}`, true);
    }
  }
  const activeAuraCount = auraEval.auraCountAffectingPlayer;
  const hasLifeResActive = auraEval.lifeReservations.some(
    (r) => !r.zeroedByBlessing && (r.basePct > 0 || r.baseFlat > 0),
  );
  const hasManaResActive = auraEval.manaReservations.some(
    (r) => !r.zeroedByBlessing && (r.basePct > 0 || r.baseFlat > 0),
  );
  if (!bodyArmourEquipped || !bodyArmourHasLifeMod) {
    db.setCondition('NoLifeModOnBodyArmour', true);
  }
  if (hasLifeResActive && hasManaResActive) {
    db.setCondition('ReservedLifeAndMana', true);
  }
  const surroundedEnemiesReq = 5 - db.sum('BASE', 'SurroundedEnemyReduction');
  const cfgEnemyCount = Number(cfg.rawInputs?.enemyCount ?? cfg.rawInputs?.multiplierNearbyEnemyCount ?? 1);
  if (
    surroundedEnemiesReq <= (Number.isFinite(cfgEnemyCount) && cfgEnemyCount > 0 ? cfgEnemyCount : 1) ||
    cfg.rawInputs?.conditionSurrounded === true
  ) {
    db.setCondition('Surrounded', true);
  }
  const hasCompanionActive = build.game === 'poe2'
    ? hasConfiguredPoe2Companion(build.skills, build.activeWeaponSet, (id) => getGemById('poe2', id))
    : build.skills.some(
    (grp) =>
      grp.enabled &&
      grp.gems.some((gm) => {
        if (!gm.enabled) return false;
        const gd = getGemById(build.game, gm.gemId);
        if (!gd) return false;
        const n = gd.name.en.toLowerCase();
        return (
          n.includes('companion') ||
          n.includes('tame beast') ||
          n.includes('rhoa mount') ||
          gd.tags.some((t) => t.toLowerCase() === 'companion') ||
          (gd.skillTypes ?? []).some((t) => t.toLowerCase() === 'companion')
        );
      }),
  );
  // Upstream PoB 2 ConfigOptions.lua:1032-1034 (`companionInPresence`, `defaultState = true` when
  // `SkillType.CreatesCompanion` is active, gated on `HaveCompanion`) unless explicitly unchecked.
  const explicitCompanionFlag =
    cfg.rawInputs?.companionInPresence ?? cfg.rawInputs?.conditionCompanionInPresence;
  if (build.game === 'poe2') db.setCondition('HaveCompanion', hasCompanionActive);
  if (build.game === 'poe2'
    ? hasCompanionActive && explicitCompanionFlag !== false
    : (hasCompanionActive && explicitCompanionFlag !== false) || explicitCompanionFlag === true) {
    db.setCondition('CompanionInPresence', true);
  }
  const isBloodMageAsc =
    build.game === 'poe2' && (build.ascendancyId ?? '').trim().toLowerCase() === 'blood mage';
  if (isBloodMageAsc || db.flag('BloodMagic') || db.sum('BASE', 'ManaCostConvertToLife') > 0) {
    db.setCondition('SpellCostsLife', true);
  }
  const mainOccupiesBothHands = Boolean(mainWeaponResolved?.twoHanded && !mainFitsOneHand);
  const offHandEmpty = !activeWeapons.off && !usingShield && focusLocalEs === 0 && !mainOccupiesBothHands;
  db.setCondition('OffHandIsEmpty', offHandEmpty);
  // Automatic PoB CalcPerform combat conditions derived from main skill group (active + linked totem/meta supports)
  if (initialMainGroup) {
    let seenPrimaryActive = false;
    for (const gm of initialMainGroup.gems) {
      if (!gm.enabled) continue;
      const gd = getGemById(build.game, gm.gemId);
      if (!gd) continue;
      const tagsL = new Set([
        ...gd.tags.map((t) => t.toLowerCase()),
        ...(gd.skillTypes ?? []).map((t) => t.toLowerCase()),
      ]);
      const isTotemGem =
        tagsL.has('totem') ||
        tagsL.has('summonsattacktotem') ||
        tagsL.has('summonstotem') ||
        tagsL.has('usedbytotem') ||
        gd.name.en.toLowerCase().includes('totem');
      if (isTotemGem) {
        db.setCondition('HaveTotem', true);
      }
      if (gd.category === 'active' && !seenPrimaryActive) {
        seenPrimaryActive = true;
        if (tagsL.has('channelling') || tagsL.has('channel')) {
          db.setCondition('Channelling', true);
        }
      }
    }
  }
  db.setCondition('LowLife', Boolean(cfg.conditionLowLife));
  db.setCondition(
    'FullLife',
    build.game === 'poe2'
      ? Boolean(cfg.rawInputs?.conditionFullLife) || db.flag('ChaosInoculation')
      : !cfg.conditionLowLife,
  );
  db.setCondition('FullMana', cfg.rawInputs?.conditionFullMana !== false && !hasManaResActive);
  db.setCondition('DualWielding', isDualWielding);
  db.setCondition('UsingShield', usingShield);
  db.setCondition('UsingStaff', usingStaff);
  db.setCondition('UsingTwoHandedWeapon', usingTwoHanded);
  db.setCondition('UsingOneHandedWeapon', usingOneHanded);
  db.setCondition('UsingBow', wtMain === 'Bow');
  db.setCondition('UsingWand', wtMain === 'Wand');
  db.setCondition('UsingClaw', wtMain === 'Claw');
  db.setCondition('UsingDagger', wtMain === 'Dagger');
  db.setCondition('UsingSword', wtMain === 'Sword');
  db.setCondition('UsingAxe', wtMain === 'Axe');
  db.setCondition('UsingMace', wtMain === 'Mace');
  db.setCondition('UsingQuarterstaff', wtMain === 'Quarterstaff');
  db.setCondition('UsingCrossbow', wtMain === 'Crossbow');
  const mainHandItemForCond = nonFlaskEquippedForUniques.find((e) => e.slot === 'Weapon 1')?.item;
  db.setCondition(
    'UsingSpear',
    (wtMain as string | undefined) === 'Spear' || Boolean(mainHandItemForCond && /spear/i.test(mainHandItemForCond.baseName)),
  );
  const rawCfgEnemyDist = Number(
    cfg.rawInputs?.enemyDistance ??
      cfg.rawInputs?.projectileDistance ??
      (build.game === 'poe2' ? cfg.rawInputs?.enemyDistancePlaceholder : undefined) ??
      20,
  );
  const effEnemyDist = Number.isFinite(rawCfgEnemyDist) && rawCfgEnemyDist >= 0 ? rawCfgEnemyDist : 20;
  db.setStat('EnemyDistance', effEnemyDist);
  db.setMultiplier('enemyDistance', effEnemyDist);
  if (shieldLocalArmour > 0) db.setStat('ShieldArmour', shieldLocalArmour);
  if (shieldLocalEvasion > 0) db.setStat('ShieldEvasion', shieldLocalEvasion);
  if (
    cfg.rawInputs?.conditionEnemyHeavyStunned ||
    cfg.rawInputs?.conditionEnemyPinned ||
    cfg.rawInputs?.conditionEnemyFrozen ||
    cfg.rawInputs?.conditionEnemyElectrocuted
  ) {
    if (cfg.rawInputs?.conditionEnemyHeavyStunned) {
      db.setCondition('EnemyHeavyStunned', true);
      auraEnemyDb.setCondition('HeavyStunned', true);
    }
    db.setCondition('EnemyImmobilised', true);
    auraEnemyDb.setCondition('Immobilised', true);
  }
  if (typeof cfg.rawInputs?.multiplierMinionsInPresence === 'number') {
    const mpc = Math.max(0, cfg.rawInputs.multiplierMinionsInPresence);
    db.setMultiplier('MinionPresenceCount', mpc);
    auraEnemyDb.setMultiplier('MinionPresenceCount', mpc);
  }
  // PoE 2 `Inspiring Ally` (`CompanionDamageAppliesToPlayer`): apply CompanionDamage INC to player Damage INC
  if (build.game === 'poe2' && db.flag('CompanionDamageAppliesToPlayer')) {
    const compInc = db.sum('INC', 'CompanionDamage');
    if (compInc !== 0) {
      db.addMod({
        name: 'Damage',
        type: 'INC',
        value: compInc,
        flags: 0,
        keywordFlags: 0,
        source: 'Inspiring Ally (Companion Damage)',
      });
    }
  }
  db.setCondition('EnemyShocked', Boolean(cfg.enemyShocked));
  db.setCondition('EnemyChilled', Boolean(cfg.enemyChilled));
  db.setCondition('EnemyTaunted', Boolean(cfg.enemyTaunted));
  const anyEleAilmentOnEnemy = Boolean(
    cfg.enemyShocked ||
      cfg.enemyChilled ||
      cfg.rawInputs?.conditionEnemyShocked ||
      cfg.rawInputs?.conditionEnemyChilled ||
      cfg.rawInputs?.conditionEnemyIgnited ||
      cfg.rawInputs?.conditionEnemyFrozen ||
      cfg.rawInputs?.conditionEnemyBurning,
  );
  if (anyEleAilmentOnEnemy) {
    db.setCondition('EnemyAffectedByElementalAilment', true);
  }
  db.setCondition('AffectedByHerald', hasActiveHerald);
  const onConsGround = Boolean(flaskEval.grantsConsecratedGround || cfg.rawInputs?.conditionOnConsecratedGround);
  db.setCondition('OnConsecratedGround', onConsGround);
  if (build.game === 'poe1' && onConsGround) {
    const consAccBase = db.sum('INC', 'ConsecratedGroundAlsoAccuracy');
    if (consAccBase > 0) {
      const consEffMult = Math.max(0, 1 + db.sum('INC', 'ConsecratedGroundEffect') / 100);
      const consAccInc = Math.floor(consAccBase * consEffMult + 1e-9);
      if (consAccInc > 0) {
        db.addMod({
          name: 'Accuracy',
          type: 'INC',
          value: consAccInc,
          flags: 0,
          keywordFlags: 0,
          source: 'Consecrated Ground',
        });
      }
    }
  }
  db.setMultiplier('Herald', activeHeraldCount);
  db.setMultiplier('AuraAffectingSelf', activeAuraCount);
  db.setMultiplier('AuraOrHeraldAffectingSelf', activeAuraCount + activeHeraldCount);
  db.setMultiplier('RedSocket', socketColorTotals.R);
  db.setMultiplier('GreenSocket', socketColorTotals.G);
  db.setMultiplier('BlueSocket', socketColorTotals.B);
  db.setMultiplier('WhiteSocket', socketColorTotals.W);
  db.setMultiplier('SocketFilled', totalSocketFilledCount);
  const grandSpectrumCount = allJewelItems.filter((j) => /grand spectrum/i.test(j.name)).length;
  if (grandSpectrumCount > 0) {
    db.setMultiplier('GrandSpectrum', grandSpectrumCount);
  }
  db.setMultiplier('RunesSocketedInBody Armour', bodyArmourFilledRunes);
  for (const [slotKey, cols] of Object.entries(socketColorBySlot)) {
    db.setMultiplier(`RedSocketIn${slotKey}`, cols.R);
    db.setMultiplier(`GreenSocketIn${slotKey}`, cols.G);
    db.setMultiplier(`BlueSocketIn${slotKey}`, cols.B);
    db.setMultiplier(`WhiteSocketIn${slotKey}`, cols.W);
  }
  if (
    usingStaff &&
    (socketColorBySlot['Weapon 1']?.R ?? 0) >= 1 &&
    (socketColorBySlot['Weapon 1']?.B ?? 0) >= 1
  ) {
    db.setCondition('StaffHasRedAndBlueSocket', true);
  }
  for (const [infKey, infVal] of Object.entries(influenceCounts)) {
    if (infVal > 0) db.setMultiplier(infKey, infVal);
  }
  // Empty coloured sockets on equipped gear (for The Untouched Soul)
  if (build.game === 'poe1') {
    const socketedGemCountBySlot: Record<string, number> = {};
    for (const grp of build.skills) {
      if (!grp.enabled || !grp.slot || grp.source) continue;
      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = getGemById('poe1', gm.gemId);
        if (!gd) continue;
        socketedGemCountBySlot[grp.slot] = (socketedGemCountBySlot[grp.slot] ?? 0) + 1;
      }
    }
    const empty = { R: 0, G: 0, B: 0, W: 0 };
    for (const { slot, item } of equippedItems) {
      if (!socketColorBySlot[slot] || !item.sockets) continue;
      // CalcSetup assigns gems to socket positions in order, independently of
      // their colours. Item-granted skills do not occupy a socket.
      const sockets = item.sockets.toUpperCase().match(/[RGBWA]/g) ?? [];
      const used = socketedGemCountBySlot[slot] ?? 0;
      sockets.forEach((color, index) => {
        if (index >= used && color in empty) empty[color as keyof typeof empty]++;
      });
    }
    const emptyR = Number(cfg.rawInputs?.overrideEmptyRedSockets ?? empty.R);
    const emptyG = Number(cfg.rawInputs?.overrideEmptyGreenSockets ?? empty.G);
    const emptyB = Number(cfg.rawInputs?.overrideEmptyBlueSockets ?? empty.B);
    const emptyW = Number(cfg.rawInputs?.overrideEmptyWhiteSockets ?? empty.W);
    db.setMultiplier('EmptyRedSocketsInAnySlot', emptyR);
    db.setMultiplier('EmptyGreenSocketsInAnySlot', emptyG);
    db.setMultiplier('EmptyBlueSocketsInAnySlot', emptyB);
    db.setMultiplier('EmptyWhiteSocketsInAnySlot', emptyW);
    const lifePerEmptyR = db.sum('BASE', 'LifePerEmptyRedSocket');
    if (lifePerEmptyR > 0 && emptyR > 0) {
      db.addMod({ name: 'Life', type: 'BASE', value: lifePerEmptyR * emptyR, flags: 0, keywordFlags: 0, source: 'The Untouched Soul (Empty Red Sockets)' });
    }
    const accPerEmptyG = db.sum('BASE', 'AccuracyPerEmptyGreenSocket');
    if (accPerEmptyG > 0 && emptyG > 0) {
      db.addMod({ name: 'Accuracy', type: 'BASE', value: accPerEmptyG * emptyG, flags: 0, keywordFlags: 0, source: 'The Untouched Soul (Empty Green Sockets)' });
    }
    const manaPerEmptyB = db.sum('BASE', 'ManaPerEmptyBlueSocket');
    if (manaPerEmptyB > 0 && emptyB > 0) {
      db.addMod({ name: 'Mana', type: 'BASE', value: manaPerEmptyB * emptyB, flags: 0, keywordFlags: 0, source: 'The Untouched Soul (Empty Blue Sockets)' });
    }
    const resPerEmptyW = db.sum('BASE', 'AllEleResPerEmptyWhiteSocket');
    if (resPerEmptyW > 0 && emptyW > 0) {
      for (const rs of ['FireResist', 'ColdResist', 'LightningResist'] as const) {
        db.addMod({ name: rs, type: 'BASE', value: resPerEmptyW * emptyW, flags: 0, keywordFlags: 0, source: 'The Untouched Soul (Empty White Sockets)' });
      }
    }
  }
  // Shrine buffs granted by items (Blunderbore, The Gull) & Config (CalcPerform.lua:142-235)
  // A regular shrine suppresses the corresponding lesser shrine (CalcSetup).
  // Their magnitudes scale with ShrineBuffEffect + BuffEffectOnSelf.
  const attackShrines = build.game === 'poe1' && Boolean(initialMainGroup?.gems.some((gem) =>
    gem.enabled && ((getGemById('poe1', gem.gemId)?.modFlags ?? 0) & ModFlag.Attack)));
  const shrineEffMult = Math.max(0, 1 + db.sum('INC', ['ShrineBuffEffect', 'BuffEffectOnSelf']) / 100);
  if (db.sum('BASE', 'ShrineBuff:LesserMassive') > 0 && db.sum('BASE', 'ShrineBuff:Massive') <= 0) {
    const pct = Math.floor(20 * shrineEffMult + 1e-9);
    db.addMod({ name: 'Life', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Lesser Massive Shrine' });
    db.addMod({ name: 'AreaOfEffect', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Lesser Massive Shrine' });
  }
  if (db.sum('BASE', 'ShrineBuff:Massive') > 0) {
    const pct = Math.floor(40 * shrineEffMult + 1e-9);
    db.addMod({ name: 'Life', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Massive Shrine' });
    db.addMod({ name: 'AreaOfEffect', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Massive Shrine' });
  }
  if (db.sum('BASE', 'ShrineBuff:LesserBrutal') > 0 && db.sum('BASE', 'ShrineBuff:Brutal') <= 0) {
    const pct = Math.floor(20 * shrineEffMult + 1e-9);
    db.addMod({ name: 'Damage', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Lesser Brutal Shrine' });
  }
  if (db.sum('BASE', 'ShrineBuff:Brutal') > 0) {
    const pct = Math.floor((attackShrines ? 50 : 40) * shrineEffMult + 1e-9);
    db.addMod({ name: 'Damage', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Brutal Shrine' });
  }
  if (db.sum('BASE', 'ShrineBuff:LesserAcceleration') > 0 && db.sum('BASE', 'ShrineBuff:Acceleration') <= 0) {
    const pct = Math.floor((attackShrines ? 10 : 15) * shrineEffMult + 1e-9);
    db.addMod({ name: attackShrines ? 'ActionSpeed' : 'Speed', type: 'INC', value: pct, flags: attackShrines ? 0 : ModFlag.Attack, keywordFlags: 0, source: 'Lesser Acceleration Shrine' });
    if (!attackShrines) db.addMod({ name: 'Speed', type: 'INC', value: pct, flags: ModFlag.Spell, keywordFlags: 0, source: 'Lesser Acceleration Shrine' });
  }
  if (db.sum('BASE', 'ShrineBuff:Acceleration') > 0) {
    const pct = Math.floor(50 * shrineEffMult + 1e-9);
    db.addMod({ name: attackShrines ? 'ActionSpeed' : 'Speed', type: 'INC', value: pct, flags: attackShrines ? 0 : ModFlag.Attack, keywordFlags: 0, source: 'Acceleration Shrine' });
    if (!attackShrines) db.addMod({ name: 'Speed', type: 'INC', value: pct, flags: ModFlag.Spell, keywordFlags: 0, source: 'Acceleration Shrine' });
    db.addMod({ name: 'ProjectileSpeed', type: 'INC', value: Math.floor(80 * shrineEffMult + 1e-9), flags: 0, keywordFlags: 0, source: 'Acceleration Shrine' });
  }
  if (attackShrines && Number(cfg.rawInputs?.playerCursedWithTemporalChains ?? 0) > 0) {
    const temporal = getGemById('poe1', 'poe1_temporalchains');
    const level = Number(cfg.rawInputs?.playerCursedWithTemporalChains);
    const mods = temporal ? resolveGemLevelEntry(temporal, level)?.compiledMods ?? temporal.compiledMods ?? [] : [];
    const slow = mods.find((mod) => mod.name === 'TemporalChainsActionSpeed' &&
      mod.tags?.some((tag) => tag.type === 'Condition' && tag.var === 'RareOrUnique' && tag.neg));
    if (typeof slow?.value === 'number') db.addMod({ name: 'ActionSpeed', type: 'INC',
      value: Math.ceil(slow.value * 0.5 * Math.max(0, 1 + db.sum('INC', 'CurseEffectOnSelf') / 100)),
      flags: 0, keywordFlags: 0, source: 'Temporal Chains on Self' });
  }
  if (attackShrines && cfg.rawInputs?.buffEchoingShrine) {
    db.addMod({ name: 'Speed', type: 'MORE', value: Math.floor(100 * shrineEffMult),
      flags: ModFlag.Attack, keywordFlags: 0, source: 'Echoing Shrine' });
    db.addMod({ name: 'RepeatCount', type: 'BASE', value: Math.floor(shrineEffMult),
      flags: ModFlag.Attack, keywordFlags: 0, source: 'Echoing Shrine' });
  }
  if (attackShrines && cfg.rawInputs?.buffResonatingShrine) {
    for (const charge of ['Power', 'Frenzy', 'Endurance']) db.addMod({ name: `Max${charge}Charges`,
      type: 'BASE', value: Math.floor(shrineEffMult), flags: 0, keywordFlags: 0, source: 'Resonating Shrine' });
  }
  if (db.sum('BASE', 'ShrineBuff:LesserImpenetrable') > 0 && db.sum('BASE', 'ShrineBuff:Impenetrable') <= 0) {
    const pct = Math.floor(50 * shrineEffMult + 1e-9);
    db.addMod({ name: 'Armour', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Lesser Impenetrable Shrine' });
    db.addMod({ name: 'Evasion', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Lesser Impenetrable Shrine' });
    db.addMod({ name: 'EnergyShield', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Lesser Impenetrable Shrine' });
  }
  if (db.sum('BASE', 'ShrineBuff:Impenetrable') > 0) {
    const pct = Math.floor(100 * shrineEffMult + 1e-9);
    db.addMod({ name: 'Armour', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Impenetrable Shrine' });
    db.addMod({ name: 'Evasion', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Impenetrable Shrine' });
    db.addMod({ name: 'EnergyShield', type: 'INC', value: pct, flags: 0, keywordFlags: 0, source: 'Impenetrable Shrine' });
  }
  if (db.sum('BASE', 'ShrineBuff:LesserResistance') > 0 && db.sum('BASE', 'ShrineBuff:Resistance') <= 0) {
    const resPct = Math.floor(25 * shrineEffMult + 1e-9);
    const maxResPct = Math.floor(2 * shrineEffMult + 1e-9);
    for (const r of ['FireResist', 'ColdResist', 'LightningResist'] as const) {
      db.addMod({ name: r, type: 'BASE', value: resPct, flags: 0, keywordFlags: 0, source: 'Lesser Resistance Shrine' });
    }
    for (const mr of ['FireResistMax', 'ColdResistMax', 'LightningResistMax', 'ChaosResistMax'] as const) {
      db.addMod({ name: mr, type: 'BASE', value: maxResPct, flags: 0, keywordFlags: 0, source: 'Lesser Resistance Shrine' });
    }
  }
  if (db.sum('BASE', 'ShrineBuff:Resistance') > 0) {
    const resPct = Math.floor(50 * shrineEffMult + 1e-9);
    const maxResPct = Math.floor(10 * shrineEffMult + 1e-9);
    for (const r of ['FireResist', 'ColdResist', 'LightningResist'] as const) {
      db.addMod({ name: r, type: 'BASE', value: resPct, flags: 0, keywordFlags: 0, source: 'Resistance Shrine' });
    }
    for (const mr of ['FireResistMax', 'ColdResistMax', 'LightningResistMax', 'ChaosResistMax'] as const) {
      db.addMod({ name: mr, type: 'BASE', value: maxResPct, flags: 0, keywordFlags: 0, source: 'Resistance Shrine' });
    }
  }
  db.setStat('ShieldBlock', shieldBaseBlock);
  db.setStat('BodyArmourES', bodyLocalEs);
  db.setStat('BodyArmourEvasion', bodyLocalEvasion);
  db.setStat('BodyArmourArmour', bodyLocalArmour);
  db.setStat('EnergyShieldOnBody Armour', bodyLocalEs);
  db.setStat('EvasionOnBody Armour', bodyLocalEvasion);
  db.setStat('ArmourOnBody Armour', bodyLocalArmour);
  db.setStat('HelmetES', helmetLocalEs);
  db.setStat('HelmetArmour', helmetLocalArmour);
  db.setStat('HelmetEvasion', helmetLocalEvasion);
  db.setStat('EnergyShieldOnHelmet', helmetLocalEs);
  db.setStat('ArmourOnHelmet', helmetLocalArmour);
  db.setStat('EvasionOnHelmet', helmetLocalEvasion);
  db.setStat('GlovesArmour', glovesLocalArmour);
  db.setStat('GlovesEvasion', glovesLocalEvasion);
  db.setStat('GlovesES', glovesLocalEs);
  db.setStat('ArmourOnGloves', glovesLocalArmour);
  db.setStat('EvasionOnGloves', glovesLocalEvasion);
  db.setStat('EnergyShieldOnGloves', glovesLocalEs);
  db.setStat('BootsArmour', bootsLocalArmour);
  db.setStat('BootsEvasion', bootsLocalEvasion);
  db.setStat('BootsES', bootsLocalEs);
  db.setStat('ArmourOnBoots', bootsLocalArmour);
  db.setStat('EvasionOnBoots', bootsLocalEvasion);
  db.setStat('EnergyShieldOnBoots', bootsLocalEs);
  db.setStat('FocusES', focusLocalEs);
  db.setStat('ShieldES', shieldLocalEs);
  db.setStat('ShieldArmour', shieldLocalArmour);
  db.setStat('ShieldEvasion', shieldLocalEvasion);
  db.setStat('ArmourOnWeapon 2', shieldLocalArmour);
  db.setStat('EvasionOnWeapon 2', shieldLocalEvasion);
  db.setStat('ArmourOrEvasionOnWeapon 2', shieldLocalArmour + shieldLocalEvasion);
  db.setStat('ArmourEvasionOnWeapon 2', shieldLocalArmour + shieldLocalEvasion);
  db.setStat('EnergyShieldOnWeapon 2', shieldLocalEs + focusLocalEs);
  applyMountainsTeachings(build, db);
  const attrReqMult = Math.max(0, 1 + db.sum('INC', 'AttributeRequirements') / 100);
  for (const sName of ['Helmet', 'Body Armour', 'Gloves', 'Boots'] as const) {
    const rq = slotAttrReqs[sName];
    if (rq) {
      db.setStat(`StrRequirementsOn${sName}`, Math.round(rq.str * attrReqMult));
      db.setStat(`DexRequirementsOn${sName}`, Math.round(rq.dex * attrReqMult));
      db.setStat(`IntRequirementsOn${sName}`, Math.round(rq.int * attrReqMult));
    }
  }
  const heavyArmourPct = db.sum('BASE', 'ArmourPerStrReqBootsGlovesHelmetPct');
  if (heavyArmourPct > 0) {
    const strReqTotal =
      Math.round((slotAttrReqs.Helmet?.str ?? 0) * attrReqMult) +
      Math.round((slotAttrReqs.Gloves?.str ?? 0) * attrReqMult) +
      Math.round((slotAttrReqs.Boots?.str ?? 0) * attrReqMult);
    const bonusArmour = Math.floor((strReqTotal * heavyArmourPct) / 100);
    if (bonusArmour > 0) {
      db.addMod({
        name: 'Armour',
        type: 'BASE',
        value: bonusArmour,
        flags: 0,
        keywordFlags: 0,
        source: 'Tree: Heavy Armour (Strength Requirements)',
      });
    }
  }
  db.setStat(
    'EvasionOnAllArmourItems',
    bodyLocalEvasion + helmetLocalEvasion + glovesLocalEvasion + bootsLocalEvasion + shieldLocalEvasion,
  );
  db.setStat(
    'EnergyShieldOnAllArmourItems',
    bodyLocalEs + helmetLocalEs + glovesLocalEs + bootsLocalEs + shieldLocalEs + focusLocalEs,
  );
  // PoE 2 Gemling Legionnaire Virtuous Barrier (`CalcSetup.lua:1839,2270-2285`) & Support-Gem Socket Counts (`CalcSetup.lua:2545-2601`):
  // - `StrengthMoteSkillCount / DexterityMoteSkillCount / IntelligenceMoteSkillCount` start at 3 each and add +2 for single-attribute
  //   active skill gems (+1 per required attribute for hybrid active gems), skipping Tree/Item/Default/VirtuousBarrier granted skills.
  // - `RedSupportGems / GreenSupportGems / BlueSupportGems` count enabled support gems only (for Thaumaturgical Infusion, Gem Studded, Unnatural Resilience).
  let totalStrMoteGems = build.game === 'poe2' ? 3 : 0;
  let totalDexMoteGems = build.game === 'poe2' ? 3 : 0;
  let totalIntMoteGems = build.game === 'poe2' ? 3 : 0;
  let redSupportGems = 0;
  let greenSupportGems = 0;
  let blueSupportGems = 0;
  let hasVirtuousBarrierSkill = false;
  let virtuousBarrierEnabled = false;
  for (const grp of build.skills) {
    const grpIsGranted = Boolean(grp.source && /^(?:Tree|Item):/i.test(grp.source));
    for (const gm of grp.gems) {
      if (/virtuousbarrier/i.test(gm.gemId)) {
        hasVirtuousBarrierSkill = true;
        if (grp.enabled && gm.enabled && gm.enableGlobal1 !== false) {
          virtuousBarrierEnabled = true;
        }
      }
    }
    if (!grp.enabled) continue;
    for (const gm of grp.gems) {
      if (!gm.enabled) continue;
      const gd = getGemById(build.game, gm.gemId);
      if (!gd) continue;
      if (gd.category === 'support') {
        if (gd.color === 'red') redSupportGems++;
        else if (gd.color === 'green') greenSupportGems++;
        else if (gd.color === 'blue') blueSupportGems++;
        // A support can also grant an active skill (for example a triggered
        // warcry). That active effect still contributes a Virtuous Barrier mote.
        if (!gd.tags.includes('grants_active_skill')) continue;
      }
      if (build.game === 'poe2') {
        if (grpIsGranted || Boolean(grp.slot) || /^poe2_playerdefault/i.test(gd.id) || /virtuousbarrier/i.test(gd.id)) {
          continue;
        }
        if (gm.enableGlobal1 === false && (gd.tags.includes('aura') || gd.tags.includes('persistent'))) {
          continue;
        }
        const reqAttrs: Array<'Str' | 'Dex' | 'Int'> = [];
        if (gd.tags.includes('strength')) reqAttrs.push('Str');
        if (gd.tags.includes('dexterity')) reqAttrs.push('Dex');
        if (gd.tags.includes('intelligence')) reqAttrs.push('Int');
        if (reqAttrs.length === 0 && gd.category === 'support') {
          if (gd.color === 'red') reqAttrs.push('Str');
          else if (gd.color === 'green') reqAttrs.push('Dex');
          else if (gd.color === 'blue') reqAttrs.push('Int');
        }
        if (reqAttrs.length === 0) {
          continue;
        }
        const moteValue = reqAttrs.length === 1 ? 2 : 1;
        for (const attr of reqAttrs) {
          if (attr === 'Str') totalStrMoteGems += moteValue;
          else if (attr === 'Dex') totalDexMoteGems += moteValue;
          else if (attr === 'Int') totalIntMoteGems += moteValue;
        }
      }
    }
  }
  db.setMultiplier('StrengthMoteSkillCount', totalStrMoteGems);
  db.setMultiplier('DexterityMoteSkillCount', totalDexMoteGems);
  db.setMultiplier('IntelligenceMoteSkillCount', totalIntMoteGems);
  db.setMultiplier('RedSupportGems', redSupportGems);
  db.setMultiplier('GreenSupportGems', greenSupportGems);
  db.setMultiplier('BlueSupportGems', blueSupportGems);
  if (build.game === 'poe2') {
    if (redSupportGems > greenSupportGems && redSupportGems > blueSupportGems) {
      db.setCondition('MajorityRedSocketedSupports', true);
    } else if (greenSupportGems > redSupportGems && greenSupportGems > blueSupportGems) {
      db.setCondition('MajorityGreenSocketedSupports', true);
    } else if (blueSupportGems > redSupportGems && blueSupportGems > greenSupportGems) {
      db.setCondition('MajorityBlueSocketedSupports', true);
    }
    if (redSupportGems >= greenSupportGems && redSupportGems >= blueSupportGems) {
      db.setCondition('MostNumerousRedSocketedSupports', true);
    }
    if (greenSupportGems >= redSupportGems && greenSupportGems >= blueSupportGems) {
      db.setCondition('MostNumerousGreenSocketedSupports', true);
    }
    if (blueSupportGems >= redSupportGems && blueSupportGems >= greenSupportGems) {
      db.setCondition('MostNumerousBlueSocketedSupports', true);
    }
    // Gemling Legionnaire `Essence of Virtue` -> `Virtuous Barrier` (`other.lua:19687-19716`):
    // 2% inc Life per Str Mote; 5% inc Armour/Evasion/ES per Dex Mote; 5% inc Life/Mana Regen per Int Mote.
    const hasEssenceOfVirtue = allAllocatedNodeDefs.some(
      (n) => n.name.en.trim().toLowerCase() === 'essence of virtue',
    );
    const compiledVirtuousBarrier = db.calcStat('Life').sources.some((mod) => mod.source.startsWith('Aura/Buff: Virtuous Barrier'));
    if (!compiledVirtuousBarrier && ((hasEssenceOfVirtue && (!hasVirtuousBarrierSkill || virtuousBarrierEnabled)) || virtuousBarrierEnabled)) {
      const vbSrc = 'Skill: Virtuous Barrier (Essence of Virtue)';
      if (totalStrMoteGems > 0) {
        db.addMod({ name: 'Life', type: 'INC', value: totalStrMoteGems * 2, flags: 0, keywordFlags: 0, source: vbSrc });
      }
      if (totalDexMoteGems > 0) {
        db.addMod({ name: 'Armour', type: 'INC', value: totalDexMoteGems * 5, flags: 0, keywordFlags: 0, source: vbSrc });
        db.addMod({ name: 'Evasion', type: 'INC', value: totalDexMoteGems * 5, flags: 0, keywordFlags: 0, source: vbSrc });
        db.addMod({ name: 'EnergyShield', type: 'INC', value: totalDexMoteGems * 5, flags: 0, keywordFlags: 0, source: vbSrc });
      }
      if (totalIntMoteGems > 0) {
        db.addMod({ name: 'LifeRegen', type: 'INC', value: totalIntMoteGems * 5, flags: 0, keywordFlags: 0, source: vbSrc });
        db.addMod({ name: 'ManaRegen', type: 'INC', value: totalIntMoteGems * 5, flags: 0, keywordFlags: 0, source: vbSrc });
      }
    }
  }
  if (build.game === 'poe2' && db.flag('UmbralWell')) {
    for (const grp of build.skills) {
      if (!grp.enabled || (grp.weaponSets?.length && !grp.weaponSets.includes(build.activeWeaponSet))) continue;
      for (const gem of grp.gems) {
        if (!gem.enabled || gem.enableGlobal1 === false) continue;
        const def = getGemById('poe2', gem.gemId);
        if (!def || def.name.en !== 'Skeletal Frost Mage') continue;
        const level = resolveEffectiveBuffGemLevel(def, gem, grp, db, (id) => getGemById('poe2', id));
        const mods = resolveGemLevelEntry(def, level)?.compiledMods ?? def.compiledMods ?? [];
        const buff = mods.find((mod) => mod.name === 'UmbralWellBuffValue' && typeof mod.value === 'number');
        if (buff && typeof buff.value === 'number') {
          db.addMod({ name: 'EnergyShield', type: 'INC', value: buff.value * Math.max(0, gem.count ?? 1),
            flags: 0, keywordFlags: 0, source: 'Umbral Well (Skeletal Frost Mage)' });
        }
      }
    }
  }
  if (build.game === 'poe2') {
    let passiveCharmSlots = 0;
    for (const nd of allAllocatedNodeDefs) {
      for (const st of nd.stats ?? []) {
        const mCh = st.match(/^\+(\d+) Charm Slots?$/i);
        if (mCh) passiveCharmSlots += Number(mCh[1]);
      }
    }
    const questCharms = Number(cfg.rawInputs?.__questCharmSlots ?? 0);
    const totalCharmSlots = db.flag('CannotUseCharms')
      ? 0
      : Math.min(3, Math.max(0, beltCharmSlots + questCharms + passiveCharmSlots));
    const activeCharms = (['Charm 1', 'Charm 2', 'Charm 3'] as const).filter(
      (s) => Boolean(build.activeFlaskSlots?.[s] && build.equipped[s]),
    ).length;
    const emptyCharmCount = Math.max(0, totalCharmSlots - activeCharms);
    db.setStat('EmptyCharms', emptyCharmCount);
    db.setMultiplier('EmptyCharmSlot', emptyCharmCount);
  }
  db.setMultiplier('CorruptedItem', corruptedEquippedCount);
  const distinctMasteryTypes = new Set<string>();
  let allocatedLifeMasteryCount = 0;
  const activeMasteryEntries = Object.entries(build.tree.masteryEffects ?? {}).filter(([id]) =>
    build.game !== 'poe1' || !build.tree.nodeOverrides?.[Number(id)]);
  // An unresolved description still represents a selected mastery; use its
  // node id when the historical mastery type is unavailable.
  for (const [mIdStr, mText] of activeMasteryEntries) {
    if (build.game !== 'poe1' && !mText) continue;
    const mn = tree.nodes[Number(mIdStr)]?.name.en ?? mIdStr;
    distinctMasteryTypes.add(mn);
    if (mn.toLowerCase().includes('life mastery')) {
      allocatedLifeMasteryCount++;
    }
  }
  db.setMultiplier('AllocatedMastery', activeMasteryEntries.length);
  db.setMultiplier('AllocatedMasteryType', distinctMasteryTypes.size);
  db.setMultiplier('AllocatedLifeMastery', allocatedLifeMasteryCount);
  db.setCondition('AtLeast6LifeMasteries', allocatedLifeMasteryCount >= 6);

  // PoE 1 pre-defence Warcry Power (`Warning Call`) & Default Non-Vaal Summoned Minion count (`Bonemeld`)
  if (build.game === 'poe1') {
    const hasEnabledWarcrySkill = build.skills.some(
      (grp) =>
        grp.enabled &&
        grp.gems.some((gm) => {
          if (!gm.enabled) return false;
          const gd = getGemById('poe1', gm.gemId);
          return Boolean(
            gd &&
              gd.category === 'active' &&
              (gd.tags.includes('warcry') || (gd.skillTypes ?? []).some((t) => /warcry/i.test(t))),
          );
        }),
    );
    if (
      hasEnabledWarcrySkill &&
      cfg.rawInputs?.conditionUsedWarcryRecently !== false &&
      cfg.rawInputs?.conditionUsedWarcryInPast8Seconds !== false
    ) {
      db.setCondition('UsedWarcryInPast8Seconds', true);
    }
    const minWcPower = Math.max(
      db.sum('BASE', ['WarcryMinimumPower', 'MinimumWarcryPower']),
      db.sum('BASE', ['WarcryMinimumPower', 'MinimumWarcryPower'], 0, KeywordFlag.Warcry),
    );
    const defaultWcPower = Math.max(minWcPower, cfg.enemyIsBoss && cfg.enemyIsBoss !== 'None' ? 20 : 5);
    const effWcPower =
      typeof cfg.rawInputs?.multiplierWarcryPower === 'number'
        ? cfg.rawInputs.multiplierWarcryPower
        : defaultWcPower;
    db.setStat('WarcryPower', effWcPower);
    if (db.getEvalContext().multipliers.WarcryPower === undefined) {
      db.setMultiplier('WarcryPower', effWcPower);
    }

    if (
      db.getEvalContext().multipliers.NonVaalSummonedMinion === undefined ||
      db.getEvalContext().multipliers.SummonedMinion === undefined
    ) {
      let darkMonarchOnlyType: string | null = null;
      let hasDarkMonarchPhantasmDouble = false;
      let soulwrestTrigLv = 0;
      for (const { item } of nonFlaskEquippedForUniques) {
        for (const rawLine of [...item.implicits, ...item.explicits]) {
          const clean = rawLine.replace(/\{[^}]*\}/g, '').trim();
          const mOnly = clean.match(/^Cannot have Minions other than (.+)$/i);
          if (mOnly) {
            darkMonarchOnlyType = mOnly[1]!.trim().toLowerCase();
          }
          if (/Maximum number of Summoned Phantasms.*is Doubled/i.test(clean)) {
            hasDarkMonarchPhantasmDouble = true;
          }
          const mSw = clean.match(/Trigger Level (\d+) Summon Phantasm Skill/i);
          if (mSw) {
            soulwrestTrigLv = Math.max(soulwrestTrigLv, Number(mSw[1]) || 25);
          }
        }
      }
      const allowsType = (kind: string): boolean => {
        if (!darkMonarchOnlyType) return true;
        return darkMonarchOnlyType.includes(kind);
      };
      const evalLim = (base: number, statName: string): number => {
        const ov = db.override(statName);
        if (ov !== null) return Math.max(0, Math.floor(ov));
        return Math.max(0, Math.floor((base + db.sum('BASE', statName)) * db.more(statName) + 1e-9));
      };
      const phantasmLimByLv = (lv: number): number =>
        lv <= 3 ? 5 : lv <= 6 ? 6 : lv <= 9 ? 7 : lv <= 12 ? 8 : lv <= 16 ? 9 : lv <= 20 ? 10 : lv <= 25 ? 11 : lv <= 31 ? 12 : 13;
      const CONG_MORES = [30, 34, 38, 42, 44, 46, 48, 50];
      let totalNonVaalMinions = 0;
      let basePhantasmSum = 0;
      let hasTriggeredPhantasm = false;
      let bestPhantasmCong = 0;
      let distinctGolems = 0;
      const seenMinionSkills = new Set<string>();
      for (const grp of build.skills) {
        if (!grp.enabled) continue;
        if (grp.slot) {
          if (build.activeWeaponSet === 1 && (grp.slot === 'Weapon 1 Swap' || grp.slot === 'Weapon 2 Swap')) continue;
          if (build.activeWeaponSet === 2 && (grp.slot === 'Weapon 1' || grp.slot === 'Weapon 2')) continue;
        }
        let grpCongMore = 0;
        for (const gm of grp.gems) {
          if (!gm.enabled) continue;
          const gd = getGemById('poe1', gm.gemId);
          const nm = (gd?.name.en ?? gm.gemId).toLowerCase();
          if (nm === 'congregation' || /congregation/i.test(gm.gemId)) {
            const cLv = Math.max(1, Math.min(CONG_MORES.length, gm.level || 1));
            grpCongMore = Math.max(grpCongMore, CONG_MORES[cLv - 1] ?? 30);
          }
        }
        for (const gm of grp.gems) {
          if (!gm.enabled) continue;
          const gd = getGemById('poe1', gm.gemId);
          const nm = (gd?.name.en ?? gm.gemId).toLowerCase().trim();
          if (/^vaal\s+/.test(nm)) continue;
          const effLv = Math.max(1, (gm.level || 20) + Math.floor(db.sum('BASE', ['GemLevel:all', 'GemLevel:minion']) + 1e-9));
          const isTrigPhant = nm === 'triggered summon phantasm' || /triggered.*(?:phantasm|ghost)/i.test(gm.gemId);
          const isSupPhant = !isTrigPhant && (nm === 'summon phantasm' || nm === 'summon phantasm support' || /summon(?:phantasm|ghostonkill)/i.test(gm.gemId));
          if (isTrigPhant || isSupPhant) {
            if (isTrigPhant) hasTriggeredPhantasm = true;
            basePhantasmSum += phantasmLimByLv(gm.level || 20);
            bestPhantasmCong = Math.max(bestPhantasmCong, grpCongMore);
            continue;
          }
          if (!gd || gd.category !== 'active') continue;
          if (/^summon .*golem/.test(nm)) {
            if (allowsType('golem') && !seenMinionSkills.has(nm)) {
              seenMinionSkills.add(nm);
              distinctGolems++;
            }
          } else if (/^raise spectre/.test(nm) && allowsType('spectre') && !seenMinionSkills.has('spectre')) {
            seenMinionSkills.add('spectre');
            const baseSpec = effLv < 13 ? 1 : effLv < 25 ? 2 : 3;
            totalNonVaalMinions += evalLim(baseSpec, 'ActiveSpectreLimit');
          } else if (/^raise zombie/.test(nm) && allowsType('zombie') && !seenMinionSkills.has('zombie')) {
            seenMinionSkills.add('zombie');
            const baseZom = effLv < 4 ? 3 : effLv < 8 ? 4 : effLv < 12 ? 5 : effLv < 16 ? 6 : effLv < 21 ? 7 : effLv < 26 ? 8 : effLv < 31 ? 9 : 10;
            totalNonVaalMinions += evalLim(baseZom, 'ActiveZombieLimit');
          } else if (/^summon skeletons/.test(nm) && allowsType('skeleton') && !seenMinionSkills.has('skeleton')) {
            seenMinionSkills.add('skeleton');
            const baseSkel = effLv < 6 ? 5 : effLv < 11 ? 6 : effLv < 21 ? 7 : effLv < 31 ? 8 : 9;
            totalNonVaalMinions += evalLim(baseSkel, 'ActiveSkeletonLimit');
          } else if (/^summon raging spirit/.test(nm) && allowsType('raging spirit') && !seenMinionSkills.has('srs')) {
            seenMinionSkills.add('srs');
            totalNonVaalMinions += evalLim(20, 'ActiveRagingSpiritLimit');
          } else if (/^animate guardian/.test(nm) && allowsType('animated guardian') && !seenMinionSkills.has('ag')) {
            seenMinionSkills.add('ag');
            totalNonVaalMinions += 1;
          } else if (/^summon holy relic/.test(nm) && allowsType('holy relic') && !seenMinionSkills.has('holy_relic')) {
            seenMinionSkills.add('holy_relic');
            totalNonVaalMinions += evalLim(1, 'ActiveHolyRelicLimit');
          } else if (/^summon skitterbots/.test(nm) && gm.enableGlobal1 !== false && allowsType('skitterbot') && !seenMinionSkills.has('skitterbots')) {
            seenMinionSkills.add('skitterbots');
            totalNonVaalMinions += 2;
          } else if (/^herald of purity/.test(nm) && gm.enableGlobal1 !== false && allowsType('sentinel of purity') && !seenMinionSkills.has('hop')) {
            seenMinionSkills.add('hop');
            totalNonVaalMinions += evalLim(4, 'ActiveSentinelOfPurityLimit');
          } else if (/^dominating blow/.test(nm) && allowsType('sentinel of dominance') && !seenMinionSkills.has('dom_blow')) {
            seenMinionSkills.add('dom_blow');
            // Normal (9) + Magic (3) + Rare (1) Sentinels of Dominance in PoB1 act_str.lua
            totalNonVaalMinions += gm.count ?? evalLim(9, 'ActiveSentinelOfDominanceLimit') + 4;
          } else if (/^absolution/.test(nm) && allowsType('sentinel of absolution') && !seenMinionSkills.has('absolution')) {
            seenMinionSkills.add('absolution');
            totalNonVaalMinions += gm.count ?? 3;
          }
        }
      }
      if (!hasTriggeredPhantasm && soulwrestTrigLv > 0) {
        basePhantasmSum += phantasmLimByLv(soulwrestTrigLv);
      }
      if (basePhantasmSum > 0 && allowsType('phantasm')) {
        let phMore = db.more('ActivePhantasmLimit');
        if (hasDarkMonarchPhantasmDouble && phMore < 1.99) phMore *= 2;
        if (bestPhantasmCong > 0) phMore *= 1 + bestPhantasmCong / 100;
        totalNonVaalMinions += Math.floor((basePhantasmSum + db.sum('BASE', 'ActivePhantasmLimit')) * phMore + 1e-9);
      }
      if (distinctGolems > 0) {
        const golemCap = evalLim(1, 'ActiveGolemLimit');
        let explicitGolemCount = 0;
        for (const grp of build.skills) {
          if (!grp.enabled) continue;
          for (const gm of grp.gems) {
            if (!gm.enabled || !gm.count) continue;
            const gd = getGemById('poe1', gm.gemId);
            if (gd && /^summon .*golem/i.test(gd.name.en)) {
              explicitGolemCount += gm.count;
            }
          }
        }
        totalNonVaalMinions += Math.min(golemCap, Math.max(distinctGolems, explicitGolemCount));
      }
      if (totalNonVaalMinions > 0) {
        if (db.getEvalContext().multipliers.NonVaalSummonedMinion === undefined) {
          db.setMultiplier('NonVaalSummonedMinion', totalNonVaalMinions);
          db.setStat('NonVaalSummonedMinion', totalNonVaalMinions);
        }
        if (db.getEvalContext().multipliers.SummonedMinion === undefined) {
          db.setMultiplier('SummonedMinion', totalNonVaalMinions);
          db.setStat('SummonedMinion', totalNonVaalMinions);
        }
      }
    }
  }

  // Necromancer Commander of Darkness per-aura speed bonus (now that activeAuraCount is resolved)
  if (
    build.game === 'poe1' &&
    activeAuraCount > 0 &&
    allAllocatedNodeDefs.some((n) => n.name.en.trim().toLowerCase() === 'commander of darkness')
  ) {
    const speedBonus = activeAuraCount * 3;
    let hasParsedCommanderSpeed = false;
    for (const [key, list] of db.entriesByPrefix('Speed')) {
      if (key !== 'Speed') continue;
      if (list.some((m) => m.source.toLowerCase().includes('commander of darkness'))) {
        hasParsedCommanderSpeed = true;
        break;
      }
    }
    if (!hasParsedCommanderSpeed) {
      db.addMod({ name: 'Speed', type: 'INC', value: speedBonus, flags: ModFlag.Attack, keywordFlags: 0, source: 'Ascendancy: Commander of Darkness' });
      db.addMod({ name: 'Speed', type: 'INC', value: speedBonus, flags: ModFlag.Spell, keywordFlags: 0, source: 'Ascendancy: Commander of Darkness' });
    }
    db.addMod({ name: 'MinionSpeed', type: 'INC', value: speedBonus, flags: 0, keywordFlags: 0, source: 'Ascendancy: Commander of Darkness' });
  }

  const hasMasterfulForm = allAllocatedNodeDefs.some(
    (n) => n.name.en.trim().toLowerCase() === 'masterful form',
  );
  const hasBadgeOfBrotherhood = (build.game === 'poe1' && db.flag('BadgeOfTheBrotherhood')) || nonFlaskEquippedForUniques.some(
    (e) => e.item.name.trim().toLowerCase() === 'badge of the brotherhood',
  );
  const attackChargeOverride = (charge: 'Power' | 'Frenzy' | 'Endurance', value: number): number | undefined => {
    const override = build.game === 'poe2' || attackShrines ? Number(cfg.rawInputs?.[`override${charge}Charges`]) : NaN;
    return Number.isFinite(override) ? Math.max(0, override) : value !== 3 ? value : undefined;
  };
  const chargesAndRage = resolveEffectiveChargesAndRage({
    baseMaxPower: 3,
    extraMaxPower: db.sum('BASE', 'MaxPowerCharges'),
    baseMaxFrenzy: 3,
    extraMaxFrenzy: db.sum('BASE', 'MaxFrenzyCharges'),
    baseMaxEndurance: 3,
    extraMaxEndurance: db.sum('BASE', 'MaxEnduranceCharges'),
    masterfulForm: hasMasterfulForm,
    badgeOfTheBrotherhood: hasBadgeOfBrotherhood,
    usePowerCharges: cfg.usePowerCharges,
    countAsMaxPower: uniqueGearResult.ralakeshCharges.power || db.flag('CountAsMaxPowerCharges'),
    explicitPowerCharges: attackChargeOverride('Power', cfg.powerCharges),
    useFrenzyCharges: cfg.useFrenzyCharges,
    countAsMaxFrenzy: uniqueGearResult.ralakeshCharges.frenzy || db.flag('CountAsMaxFrenzyCharges'),
    explicitFrenzyCharges: attackChargeOverride('Frenzy', cfg.frenzyCharges),
    useEnduranceCharges: cfg.useEnduranceCharges,
    countAsMaxEndurance: uniqueGearResult.ralakeshCharges.endurance || db.flag('CountAsMaxEnduranceCharges'),
    explicitEnduranceCharges: attackChargeOverride('Endurance', cfg.enduranceCharges),
    baseMaxRage: 30,
    extraMaxRage: db.sum('BASE', 'MaximumRage'),
    useRage: Boolean(
      (cfg.rage && cfg.rage > 0) ||
        (typeof cfg.rawInputs?.multiplierRage === 'number' && cfg.rawInputs.multiplierRage > 0),
    ),
    explicitRage:
      cfg.rage && cfg.rage > 0
        ? cfg.rage
        : typeof cfg.rawInputs?.multiplierRage === 'number' && Number.isFinite(cfg.rawInputs.multiplierRage)
          ? cfg.rawInputs.multiplierRage
          : cfg.rage,
  });

  const extraMaxPowerVal = db.sum('BASE', 'MaxPowerCharges');
  const extraMaxFrenzyVal = db.sum('BASE', 'MaxFrenzyCharges');
  const extraMaxEnduranceVal = db.sum('BASE', 'MaxEnduranceCharges');
  const maxPower =
    cfg.usePowerCharges && cfg.powerCharges > 3 && extraMaxPowerVal === 0
      ? Math.round(cfg.powerCharges)
      : chargesAndRage.maxPower;
  const maxFrenzy =
    cfg.useFrenzyCharges && cfg.frenzyCharges > 3 && extraMaxFrenzyVal === 0
      ? Math.round(cfg.frenzyCharges)
      : chargesAndRage.maxFrenzy;
  const maxEndurance =
    cfg.useEnduranceCharges && cfg.enduranceCharges > 3 && extraMaxEnduranceVal === 0
      ? Math.round(cfg.enduranceCharges)
      : chargesAndRage.maxEndurance;
  const minPower = Math.min(maxPower, Math.max(0, Math.round(db.sum('BASE', 'MinPowerCharges'))));
  const minFrenzy = Math.min(maxFrenzy, Math.max(0, Math.round(db.sum('BASE', 'MinFrenzyCharges'))));
  const minEndurance = Math.min(maxEndurance, Math.max(0, Math.round(db.sum('BASE', 'MinEnduranceCharges'))));
  const activePower = Math.max(
    cfg.usePowerCharges && cfg.powerCharges > 3 && extraMaxPowerVal === 0
      ? Math.round(cfg.powerCharges)
      : chargesAndRage.power,
    minPower,
  );
  const activeFrenzy = Math.max(
    cfg.useFrenzyCharges && cfg.frenzyCharges > 3 && extraMaxFrenzyVal === 0
      ? Math.round(cfg.frenzyCharges)
      : chargesAndRage.frenzy,
    minFrenzy,
  );
  const activeEndurance = Math.max(
    cfg.useEnduranceCharges && cfg.enduranceCharges > 3 && extraMaxEnduranceVal === 0
      ? Math.round(cfg.enduranceCharges)
      : chargesAndRage.endurance,
    minEndurance,
  );

  db.setMultiplier('PowerCharge', activePower);
  db.setMultiplier('FrenzyCharge', activeFrenzy);
  db.setMultiplier('EnduranceCharge', activeEndurance);
  db.setStat('PowerCharges', activePower);
  db.setStat('FrenzyCharges', activeFrenzy);
  db.setStat('EnduranceCharges', activeEndurance);
  db.setMultiplier('RemovablePowerCharge', Math.max(0, activePower - minPower));
  db.setMultiplier('RemovableFrenzyCharge', Math.max(0, activeFrenzy - minFrenzy));
  db.setMultiplier('RemovableEnduranceCharge', Math.max(0, activeEndurance - minEndurance));
  if (build.game === 'poe2') {
    if (activePower - minPower >= 1 && cfg.rawInputs?.conditionConsumedPowerChargeRecently !== false) {
      db.setCondition('ConsumedPowerChargeRecently', true);
    }
    if (activeFrenzy - minFrenzy >= 1 && cfg.rawInputs?.conditionConsumedFrenzyChargeRecently !== false) {
      db.setCondition('ConsumedFrenzyChargeRecently', true);
    }
    if (activeEndurance - minEndurance >= 1 && cfg.rawInputs?.conditionConsumedEnduranceChargeRecently !== false) {
      db.setCondition('ConsumedEnduranceChargeRecently', true);
    }
  }
  db.setMultiplier('Rage', chargesAndRage.rage);
  db.setStat('Rage', chargesAndRage.rage);
  // PoE 1 Berserk gem (`poe1_berserk`) grants `40 + (lv - 1) + floor(qual * 0.5)%` increased Rage Effect
  // (must be injected BEFORE effRageEffect & Crave the Slaughter so both MORE Attack Damage and Attack Speed scale!).
  if (build.game === 'poe1' && chargesAndRage.rage > 0) {
    let bestPoe1Berserk: { level: number; quality: number } | undefined;
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = getGemById('poe1', gm.gemId);
        if (gd && gd.name.en.trim().toLowerCase() === 'berserk') {
          if (!bestPoe1Berserk || gm.level > bestPoe1Berserk.level) {
            bestPoe1Berserk = { level: gm.level, quality: gm.quality ?? 0 };
          }
        }
      }
    }
    if (bestPoe1Berserk) {
      const alreadyHasBerserkRageEff = db
        .calcStat('RageEffect')
        .sources.some((s) => s.type === 'INC' && /\bberserk\b/i.test(s.source));
      if (!alreadyHasBerserkRageEff) {
        const bLv = Math.min(40, Math.max(1, bestPoe1Berserk.level));
        const attackMain = initialMainGroup?.gems.some((gem) => gem.enabled &&
          (getGemById('poe1', gem.gemId)?.modFlags ?? 0) & ModFlag.Attack);
        const bEff = 40 + (bLv - 1) + (attackMain ? 0 : Math.floor(Math.max(0, bestPoe1Berserk.quality) * 0.5));
        db.addMod({
          name: 'RageEffect',
          type: 'INC',
          value: bEff,
          flags: 0,
          keywordFlags: 0,
          source: `Skill: Berserk (Lv.${bLv})`,
        });
      }
    }
  }
  // PoE 2 Berserk persistent buff (`poe2_berserk`): inject RageEffect INC BEFORE effRageEffect & Defence
  // so `Every Rage also grants 1% increased Armour / Evasion` scales accurately on Defence too!
  if (build.game === 'poe2' && chargesAndRage.rage > 0) {
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      if (grp.weaponSets && grp.weaponSets.length > 0 && !grp.weaponSets.includes(build.activeWeaponSet)) {
        continue;
      }
      const bGem = grp.gems.find(
        (gm) => gm.enabled && gm.enableGlobal1 !== false && getGemById('poe2', gm.gemId)?.id === 'poe2_berserk',
      );
      if (!bGem) continue;
      const bDef = getGemById('poe2', bGem.gemId)!;
      const globalGemLv = Math.floor(db.sum('BASE', 'GemLevel:all') + 1e-9);
      let extraSupLv = 0;
      const bSupportNames = grp.gems
        .filter((gm) => gm.enabled && gm !== bGem)
        .map((gm) => getGemById('poe2', gm.gemId))
        .filter((d): d is NonNullable<typeof d> => Boolean(d && d.category === 'support'))
        .map((d) => d.name.en.trim().toLowerCase());
      const otherNonUhtred = bSupportNames.filter((n) => !/^uhtred's\b/.test(n)).length;
      for (const sn of bSupportNames) {
        if (sn === "uhtred's exodus" && otherNonUhtred === 0) extraSupLv += 3;
        else if (sn === "uhtred's omen" && otherNonUhtred <= 1) extraSupLv += 2;
        else if (sn === "uhtred's augury" && otherNonUhtred <= 2) extraSupLv += 1;
      }
      const bLv = Math.min(40, Math.max(1, bGem.level + globalGemLv + extraSupLv));
      const bQual = Math.max(0, (bGem.quality ?? 0) + Math.floor(db.sum('BASE', 'GemQuality:all') + 1e-9));
      const bCmods = resolveGemLevelEntry(bDef, bLv)?.compiledMods ?? bDef.compiledMods ?? [];
      const rawEff =
        (bCmods.find((m) => m.name === 'RageEffect' && typeof m.value === 'number')?.value as number | undefined) ??
        (bLv <= 30 ? 39 + bLv : 69 + Math.floor((bLv - 30) / 2));
      const desiredEff = rawEff + Math.floor(bQual * 0.5);
      const alreadyHas = db
        .calcStat('RageEffect')
        .sources.some((s) => s.type === 'INC' && /\bberserk\b/i.test(s.source));
      if (!alreadyHas && desiredEff > 0) {
        db.addMod({
          name: 'RageEffect',
          type: 'INC',
          value: desiredEff,
          flags: 0,
          keywordFlags: 0,
          source: `Skill: Berserk (Lv.${bLv})`,
        });
      }
      break;
    }
  }
  const rageEffScale =
    Math.max(0, 1 + db.sum('INC', 'RageEffect') / 100) * db.more('RageEffect');
  const rageEffOverride = db.override('RageEffect');
  // Legacy parser entries retain the gain stat instead of PoB's capability
  // flag. Their weapon flags must not hide the existence of a Rage source.
  const legacyCanGainRage = db.entriesByPrefix('RageOn').some(([, mods]) =>
    mods.some((mod) => mod.type === 'BASE' && typeof mod.value === 'number' && mod.value > 0));
  const supportProvidesRage = build.game === 'poe1' && build.skills.some((group) => group.enabled &&
    (!group.weaponSets?.length || group.weaponSets.includes(build.activeWeaponSet)) &&
    group.gems.some((gem) => {
      const def = gem.enabled ? getGemById('poe1', gem.gemId) : undefined;
      return def?.category === 'active' && (def.modFlags & ModFlag.Attack) !== 0 && (def.modFlags & ModFlag.Melee) !== 0;
    }) && group.gems.some((gem) => {
      const def = gem.enabled ? getGemById('poe1', gem.gemId) : undefined;
      return def?.category === 'support' && def.compiledMods?.some((mod) =>
        mod.name === 'Condition:CanGainRage' && mod.type === 'FLAG' && mod.value === true && mod.target === 'player');
    }));
  const effRageEffect =
    build.game === 'poe1' && !db.flag('Condition:CanGainRage') && !supportProvidesRage && !legacyCanGainRage && db.sum('BASE', 'RageRegen') <= 0
      ? 0
      : rageEffOverride !== null
      ? Math.floor(rageEffOverride + 1e-9)
      : Math.floor(chargesAndRage.rage * rageEffScale + 1e-9);
  db.setMultiplier('RageEffect', effRageEffect);
  if (build.game === 'poe2' && effRageEffect > chargesAndRage.rage) {
    db.setStat('Rage', effRageEffect);
  }
  // PoE 2 Pre-Defence Combat & Totem Conditions (`CalcSetup.lua:717-735`):
  // Auto-populate `HitRecently`, `HitWithMeleeAttackRecently`, and `SummonedTotem` when main skill matches.
  if (build.game === 'poe2') {
    db.setCondition('BeenHitRecently', Boolean(cfg.rawInputs?.conditionBeenHitRecently));
  }
  if (build.game === 'poe2' && initialMainGroup) {
    const mainActiveForDef = initialMainGroup.gems
      .filter((gm) => gm.enabled)
      .map((gm) => getGemById('poe2', gm.gemId))
      .find((d) => d && d.category === 'active' && !isPoe2MetaGemDefinition(d));
    const hasTotemSupport = initialMainGroup.gems.some((gm) => {
      if (!gm.enabled) return false;
      const gd = getGemById('poe2', gm.gemId);
      return Boolean(gd && gd.category === 'support' && (gd.tags.includes('totem') || /totem/i.test(gd.name.en)));
    });
    const isTotemMain = Boolean(
      mainActiveForDef &&
        (hasTotemSupport || initialMainGroup.gems.some((gem) => {
          const def = gem.enabled ? getGemById('poe2', gem.gemId) : undefined;
          return def?.skillTypes?.some((type) => /Summons(?:Attack)?Totem/i.test(type));
        }) ||
          mainActiveForDef.tags.includes('totem') ||
          (mainActiveForDef.skillTypes ?? []).some((t) => /^(?:Totem|Summons(?:Attack)?Totem|UsedByTotem)$/i.test(t)) ||
          /mortar cannon|ballista|ancestral warrior|shockwave totem|dark effigy/i.test(mainActiveForDef.name.en)),
    );
    if (isTotemMain && cfg.rawInputs?.conditionSummonedTotemRecently !== false) {
      db.setCondition('SummonedTotemRecently', true);
    }
    if (
      isTotemMain &&
      cfg.rawInputs?.totemsSummoned === undefined &&
      cfg.rawInputs?.multiplierSummonedTotem === undefined
    ) {
      const totemLim = Math.max(1, 1 + Math.floor(db.sum('BASE', ['ActiveTotemLimit', 'ActiveBallistaTotemsLimit'])));
      db.setCondition('HaveTotem', true);
      db.setMultiplier('SummonedTotem', totemLim);
      db.setMultiplier('ActiveTotem', totemLim);
      db.setMultiplier('TotemsSummoned', totemLim);
    }
    const isDirectPlayerHit = Boolean(
      mainActiveForDef &&
        !mainActiveForDef.minionBase &&
        !isTotemMain &&
        ((mainActiveForDef.modFlags & ModFlag.Hit) !== 0 ||
          mainActiveForDef.tags.includes('attack') ||
          (mainActiveForDef.tags.includes('spell') && Boolean(mainActiveForDef.baseDamage))),
    );
    if (isDirectPlayerHit && cfg.rawInputs?.conditionHitRecently !== false) {
      db.setCondition('HitRecently', true);
      if (
        mainActiveForDef &&
        (mainActiveForDef.modFlags & (ModFlag.Attack | ModFlag.Melee)) === (ModFlag.Attack | ModFlag.Melee) &&
        cfg.rawInputs?.conditionHitWithMeleeAttackRecently !== false
      ) {
        db.setCondition('HitWithMeleeAttackRecently', true);
      }
    }
  }
  if (chargesAndRage.maxRage > 0 && chargesAndRage.rage >= chargesAndRage.maxRage) {
    db.setCondition('HaveMaximumRage', true);
  }
  if (effRageEffect > 0 && !db.flag('NoRageEffect')) {
    const grantsSpell =
      db.flag('Condition:RageSpellDamage') || db.flag('RageSpellDamage');
    db.addMod({
      name: 'Damage',
      type: 'MORE',
      value: effRageEffect,
      flags: grantsSpell ? ModFlag.Spell : ModFlag.Attack,
      keywordFlags: 0,
      source: `Rage (${chargesAndRage.rage})`,
    });
  }
  db.setCondition('WeaponSet1', build.activeWeaponSet === 1);
  db.setCondition('WeaponSet2', build.activeWeaponSet === 2);

  if (build.game === 'poe1' && activePower > 0) {
    db.addMod({
      name: 'CritChance',
      type: 'INC',
      value: activePower * 50,
      flags: 0,
      keywordFlags: 0,
      source: `Power Charges (${activePower})`,
    });
    if (db.flag('InnerConviction')) {
      db.addMod({
        name: 'Damage',
        type: 'MORE',
        value: activePower * 3,
        flags: ModFlag.Spell,
        keywordFlags: 0,
        source: `Inner Conviction (${activePower} Power Charges)`,
      });
    }
  }
  const convertsFrenzyToAffliction = build.game === 'poe1' && db.flag('AfflictionChargesInsteadOfFrenzy');
  const countsAsMaxFrenzy = uniqueGearResult.ralakeshCharges.frenzy || db.flag('CountAsMaxFrenzyCharges');
  const ordinaryFrenzy = convertsFrenzyToAffliction && !countsAsMaxFrenzy ? 0 : activeFrenzy;
  if (build.game === 'poe1' && activeFrenzy > 0) {
    // Gaining alternate charges is independent of Ralakesh's counted ordinary charges.
    if (convertsFrenzyToAffliction && cfg.useFrenzyCharges) {
      db.setMultiplier('AfflictionCharge', activeFrenzy);
      db.addMod({
        name: 'Damage',
        type: 'MORE',
        value: activeFrenzy * 8,
        flags: 0,
        keywordFlags: KeywordFlag.Ailment,
        source: `Affliction Charges (${activeFrenzy})`,
      });
    }
    if (ordinaryFrenzy > 0) {
      db.addMod({ name: 'Speed', type: 'INC', value: ordinaryFrenzy * 4, flags: ModFlag.Attack, keywordFlags: 0, source: `Frenzy Charges (${ordinaryFrenzy})` });
      db.addMod({ name: 'Speed', type: 'INC', value: ordinaryFrenzy * 4, flags: ModFlag.Spell, keywordFlags: 0, source: `Frenzy Charges (${ordinaryFrenzy})` });
      db.addMod({ name: 'Damage', type: 'MORE', value: ordinaryFrenzy * 4, flags: 0, keywordFlags: 0, source: `Frenzy Charges (${ordinaryFrenzy})` });
    }
    db.setMultiplier('FrenzyCharge', ordinaryFrenzy);
    db.setStat('FrenzyCharges', ordinaryFrenzy);
  }
  if (build.game === 'poe1' && activeEndurance > 0) {
    // Official PoE 1 3.25+ / 3.30 Endurance Charges: +4% Phys & Ele Damage Reduction per charge (no longer +4% Ele Res)
    db.addMod({ name: 'PhysDamageReduction', type: 'BASE', value: activeEndurance * 4, flags: 0, keywordFlags: 0, source: `Endurance Charges (${activeEndurance})` });
  }
  injectChargeScaling(db, 'Power', activePower);
  injectChargeScaling(db, 'Frenzy', ordinaryFrenzy);
  injectChargeScaling(db, 'Endurance', activeEndurance);

  if (cfg.enemyTaunted) {
    const tauntDmg = db.sum('BASE', 'TauntedEnemyDamageTaken');
    if (tauntDmg > 0) {
      db.addMod({
        name: 'EnemyDamageTaken',
        type: 'INC',
        value: tauntDmg,
        flags: 0,
        keywordFlags: 0,
        source: 'Worthy Foe (Taunted Enemy)',
      });
    }
    if (db.flag('TauntedHitsCantBeEvaded')) {
      db.addMod({
        name: 'HitsCantBeEvaded',
        type: 'FLAG',
        value: true,
        flags: ModFlag.Attack,
        keywordFlags: 0,
        source: 'Worthy Foe (Taunted Enemy)',
      });
    }
  }

  // Phase 17 endgame ascendancy / defence mechanics (after tree, items & custom mods load)
  if (db.flag('BodyArmourDoubled') && bodyLocalArmour > 0) {
    db.addMod({
      name: 'Armour',
      type: 'BASE',
      value: bodyLocalArmour,
      flags: 0,
      keywordFlags: 0,
      source: 'Unbreakable (Body Armour doubled)',
    });
  }
  const esPerBodyEvasion = db.sum('BASE', 'EsPerBodyEvasion');
  if (esPerBodyEvasion > 0 && bodyLocalEvasion > 0) {
    db.addMod({
      name: 'EnergyShield',
      type: 'BASE',
      value: Math.floor(bodyLocalEvasion * esPerBodyEvasion),
      flags: 0,
      keywordFlags: 0,
      source: 'Escape Artist (Body Armour Evasion)',
    });
  }
  const evasionPerHelmetEs = db.sum('BASE', 'EvasionPerHelmetEs');
  if (evasionPerHelmetEs > 0 && helmetLocalEs > 0) {
    db.addMod({
      name: 'Evasion',
      type: 'BASE',
      value: Math.floor(helmetLocalEs * evasionPerHelmetEs),
      flags: 0,
      keywordFlags: 0,
      source: 'Escape Artist (Helmet Energy Shield)',
    });
  }
  const lifePerBodyEsPct = db.sum('BASE', 'LifePerBodyEsPct');
  if (lifePerBodyEsPct > 0 && bodyLocalEs > 0) {
    db.addMod({
      name: 'Life',
      type: 'BASE',
      value: Math.floor((bodyLocalEs * lifePerBodyEsPct) / 100),
      flags: 0,
      keywordFlags: 0,
      source: 'Crimson Power (Body Armour Energy Shield)',
    });
  }
  const lifeIncPerCorrupted = db.sum('BASE', 'LifeIncPerCorruptedItem');
  if (lifeIncPerCorrupted > 0 && corruptedEquippedCount > 0) {
    db.addMod({
      name: 'Life',
      type: 'INC',
      value: lifeIncPerCorrupted * corruptedEquippedCount,
      flags: 0,
      keywordFlags: 0,
      source: `Corrupted Items Equipped (${corruptedEquippedCount})`,
    });
  }
  const moreDamagePerMastery = db.sum('BASE', 'MoreDamagePerMastery');
  if (moreDamagePerMastery > 0) {
    const masteryCount = build.game === 'poe1'
      ? distinctMasteryTypes.size
      : Object.keys(build.tree.masteryEffects ?? {}).length;
    if (masteryCount > 0) {
      db.addMod({
        name: 'Damage',
        type: 'MORE',
        value: masteryCount * moreDamagePerMastery,
        flags: 0,
        keywordFlags: 0,
        source: `Polymath (${masteryCount} Masteries)`,
      });
    }
  }
  // Crave the Slaughter: Every Rage also grants X% increased Attack Speed (scaled by RageEffect)
  if (cfg.rage && cfg.rage > 0) {
    const maxRage = Math.max(0, 30 + Math.round(db.sum('BASE', 'MaximumRage')));
    const rageStacks = Math.min(maxRage, Math.max(0, Math.round(cfg.rage)));
    const rageAsPerStack = db.sum('BASE', 'RageGrantsAttackSpeed');
    const rageEffMult = Math.max(0, 1 + db.sum('INC', 'RageEffect') / 100);
    const effRageAs = Math.floor(rageStacks * rageAsPerStack * rageEffMult + 1e-9);
    if (effRageAs > 0) {
      db.addMod({
        name: 'Speed',
        type: 'INC',
        value: effRageAs,
        flags: ModFlag.Attack,
        keywordFlags: 0,
        source: `Crave the Slaughter (${rageStacks} Rage)`,
      });
    }
  }

  return {
    attackShrines,
    db,
    ruleset,
    tree,
    cfg,
    warnings,
    equippedItems,
    nonFlaskEquippedForUniques,
    allJewelItems,
    activeTreeNodes,
    allAllocatedNodeDefs,
    nodeOverrides,
    expandPoe2LocalRunes,
    bodyLocalArmour,
    bodyLocalEvasion,
    bodyLocalEs,
    helmetLocalArmour,
    helmetLocalEvasion,
    helmetLocalEs,
    glovesLocalArmour,
    glovesLocalEvasion,
    glovesLocalEs,
    bootsLocalArmour,
    bootsLocalEvasion,
    bootsLocalEs,
    shieldLocalArmour,
    shieldLocalEvasion,
    shieldLocalEs,
    focusLocalEs,
    usingShield,
    usingTwoHanded,
    timelessEval,
    uniqueGearResult,
    preUniqueRes,
    keystonePoolResult,
    auraEval,
    auraMinionDb,
    auraEnemyDb,
    totalSpiritReserved,
    maxPower,
    maxFrenzy,
    maxEndurance,
    activePower,
    effEnemyDist,
    nightgripWardChaosPct,
  };
}

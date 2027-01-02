import { synthesizeUnmountedTreeSkillGroups } from './grantedSkills.js';
import { isSkillGroupValidForActiveWeaponSet } from './skillGroupEligibility.js';
import { activeGrants, grantDefinition, hasEnabledEffect } from './grantedEffects.js';
import { activeSquireBridge, siblingSupports } from './itemPseudoLinks.js';
import { resolveCompatibleSupports } from './skillActorRuntime.js';
import { collectSetupEquipment, getEquippedPoe2AffinityTags } from './setupCollectionRuntime.js';
import { primePreCurseCharges, primeCombatStancesAndResources, primeSetupConfig } from './setupConfigAndCharges.js';
import { evaluateModTags } from './modTagEval.js';
import { primePoe1GemTags, publishCrabBarriers, waveExposure } from './poe1/gemTagProducersPoe1.js';
import { confluxOption, primePoe2GemTags } from './poe2/gemTagProducersPoe2.js';
import { normalizeEnemyStat } from './actorBusRuntime.js';
import { parseModLines } from './modParser.js';
import { collectSetupTree } from './setupTreeCollection.js';
/**
 * Stage 1 — CalcSetup:
 *   Collects character base stats, passive tree + cluster/jewel/timeless/tattoo mods,
 *   equipped items + local armour/weapon/rune resolution + flasks,
 *   pool-zeroing keystones + global auras/curses/buffs + Watcher's Eye,
 *   and build configuration (charges, onslaught, rage, custom mods) into a typed `CalcSetupResult`.
 */
import {
  DAMAGE_TYPES,
  derivePoe2TrinityStacksFromRaw,
  FESTERING_WOUNDS_CONFIG_SPEC,
  CONFIG_FIELDS,
  CONFIG_NUMERIC_FIELDS,
  findBossSkillPreset,
  getBaseWeaponSlotName,
  isSlotActiveForWeaponSet, getWeaponSlotsForSet,
  KeywordFlag,
  ModFlag,
  type Build,
  type CalcAllyPresenceState,
  type CalcOutput,
  type EquipmentSlotId,
  type GameRuleset,
  type GemDefinition,
  type Item,
  type PassiveNode,
  type PassiveTreeData,
  type WeaponSetId,
} from '@webpob/core';
import { getBaseItemStats, getGemById, resolveGemFromPobRef } from '@webpob/data';
import { resolveAllyPresenceState, type DetectedAllyPresence } from './allySummary.js';
import { getActiveEquippedItems, isKalandrasTouch, resolveGemLevelEntry } from './calcSharedHelpers.js';
import {
  buildInactiveWeaponSetGemBonusDb,
  inspectSlotItemAuraModifiers,
  resolveConfiguredSigilOfPowerStages,
  resolvePoe2BannerSourceWeaponSet,
  resolvePoe2SkillGroupSourceWeaponSet,
} from './auraAndBuffRuntime.js';
import { applyPoolZeroingAndKeystoneRules, evaluateAurasAndWatchersEye } from './clusterAndReservation.js';
import { collectExtraSocketedEquipment, collectEquippedPoe2Charms, type SpecialUniqueGearResult } from './equipmentAndFlasks.js';
import { parseSocketedGemBonuses, resolveGemBonuses } from './gemBonus.js';
import { countPoe2EquipmentAugments } from './localItem.js';
import { MECHANIC_SOURCE, ModDB, evaluateAttributesTwoPass } from './modDb.js';
import { collectCleanItemLines } from './reservationHelpers.js';
import {
  evaluatePersistentBuffAndStanceSkills,
  resolveEffectiveBuffGemLevel, resolvePoe1TotemLimit,
  resolveWarcryBuffTiming,
} from './multiPartAndMetaRuntime.js';
import { computePoe2BlasphemyCurseMultiplier } from './offenceUpgrade.js';
import { injectCompiledGemMods } from './skillActorRuntime.js';
import { canSupportActiveSkill } from './supportCompatibility.js';
import { isEnduringLegacy, supportsBanner } from './poe2/bannerSupports.js';
import {
  getReservationDefaultWeaponSet,
  meetsPoe2SkillWeaponRequirement,
  setReservationDefaultWeaponSet,
  spiritSkillAvailability,
} from './poe2/spiritReservation.js';
import { evaluateTimelessJewels, resolvePoe2ItemLocalRuneLines } from './timelessAndTattooRuntime.js';
import {
  resolveCrystallisedOmniscience,
  type PreStatUniqueResult,
} from './uniqueMechanicsRuntime.js';

// Foreign and tree-disabled aliases stay opaque. Never infer a multiplier from one.
const numericAliases = new Set(CONFIG_NUMERIC_FIELDS.flatMap(spec => spec.rawAliases));

export interface CalcSetupResult {
  activation?: import('./triggerActivation.js').TriggerActivationSummary;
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
  allyPresence: CalcAllyPresenceState;
}

export function runCalcSetup(build: Build, options?: { reconciledAllies?: DetectedAllyPresence }): CalcSetupResult {
  return prepareCalcSetup(build)(options?.reconciledAllies);
}

/** Resolve paired slots before weapon, granted skill and socketed support discovery.
 * Use a calculation view so switching sets never loses the suppressed equipment. */
function resolvePairedSlotExclusions(build: Build): Build {
  const { main, off } = getWeaponSlotsForSet(build.activeWeaponSet);
  const disabled = new Set<EquipmentSlotId>();
  for (const pair of [[main, off], ['Ring 1', 'Ring 2']] as const) {
    for (const index of [0, 1] as const) {
      const slot = pair[index];
      const opposite = pair[index === 0 ? 1 : 0];
      const item = build.items[build.equipped[slot] ?? ''];
      if (!item || disabled.has(slot) || !build.equipped[opposite]) continue;
      const mods = parseModLines(collectCleanItemLines(item), item.name, { game: build.game });
      if (mods.some(mod => {
        if (mod.type !== 'FLAG' || !mod.value) return false;
        if (mod.name !== 'CanNotUseItem') return false;
        const number = mod.tags?.find(tag => tag.type === 'SlotNumber');
        if (!number || number.num !== index + 1) return false;
        const target = mod.tags?.find(tag => tag.type === 'DisablesItem');
        return target && !target.neg && target.slotName === getBaseWeaponSlotName(opposite);
      })) disabled.add(opposite);
    }
  }
  if (!disabled.size) return build;
  const equipped = { ...build.equipped };
  for (const slot of disabled) delete equipped[slot];
  const suppressedIds = new Set([...disabled].map(slot => build.equipped[slot]));
  const skills = build.skills.map(group => (group.slot && disabled.has(group.slot)) ||
    (group.sourceItemId && suppressedIds.has(group.sourceItemId))
    ? { ...group, enabled: false } : group);
  return { ...build, equipped, skills };
}

/** The tree, equipment and configuration above the first presence read are
 * invariant for a weapon set. Each replay starts with clean actor databases. */
export function prepareCalcSetup(build: Build) {
  if (!build.activeWeaponSet) build = { ...build, activeWeaponSet: 1 };
  if (build.game === 'poe1') build = resolvePairedSlotExclusions(build);
  const virtual = synthesizeUnmountedTreeSkillGroups(build);
  const prepared = virtual.length ? { ...build, skills: [...build.skills, ...virtual] } : build;
  const seed = collectSetupSeed(prepared);
  const evaluate = (allies?: DetectedAllyPresence, companionLife?: number) => evaluatePresence(seed, allies, companionLife);
  return Object.assign(evaluate, { build: prepared });
}

function collectSetupSeed(build: Build) {
  let {
    allAllocatedNodeDefs, cantUseBodyArmour, cantUseHelmet, offWeaponSlot, mainWeaponResolved,
    mainFitsOneHand, db, refreshPoe2ItemRunesFromDataset, expandPoe2LocalRunes,
    isInitialMainUnarmedConcoction, cfg, allJewelItems, poe2RunesDataset,
    initialMainGroup, activeTreeNodes, tree, classDef,
    activeSocketedJewels, ruleset, activeWeapons, isDualWielding,
    warnings, nodeOverrides, timelessEval,
  } = collectSetupTree({ build });
  if (build.game === 'poe1') offWeaponSlot = getWeaponSlotsForSet(build.activeWeaponSet).off;
  if (build.game === 'poe2') {
    const lunaris = { source: 'Lunaris Boost', flags: 0, keywordFlags: 0,
      tags: [{ type: 'Condition' as const, var: 'LunarisBoosted' }] };
    db.addMods([
      { ...lunaris, name: 'PhysicalDamageConvertToCold', type: 'BASE', value: 100 },
      { ...lunaris, name: 'EnemyFreezeBuildup', type: 'INC', value: 100 },
      { ...lunaris, name: 'Condition:Empowered', type: 'FLAG', value: true },
      { ...lunaris, name: 'MaxEmpoweredUptimeRatio', type: 'FLAG', value: true },
    ]);
  }

  // Assign identity to the legacy tree seed before equipment can contribute similar lines.
  if (build.game === 'poe1' && isDualWielding) {
    for (const [name, mods] of db.entriesByPrefix('BlockChance')) {
      if (name !== 'BlockChance') continue;
      for (const mod of mods) {
        if (mod.type === 'BASE' && mod.sourceId === undefined &&
            (mod.source === 'Dual Wielding' || mod.source === 'Dual Wielding (Doubled)')) {
          mod.sourceId = MECHANIC_SOURCE.dualWieldBlock;
        }
      }
    }
  }

  // Unlock local Bonded rune modifiers when Wisdom of the Maji / global Bonded is allocated,
  // so both equipment setup and calcOffence receive bonded local weapon/armour runes.
  const allowBondedLocalRunes =
    build.game === 'poe2' &&
    allAllocatedNodeDefs.some(
      (n) =>
        n.name.en.trim().toLowerCase() === 'wisdom of the maji' ||
        (n.stats ?? []).some((s) => /gain the benefits of bonded modifiers/i.test(s)),
    );
  if (allowBondedLocalRunes) {
    expandPoe2LocalRunes = (slot: string, rawInItem: Item): Item => {
      const item = refreshPoe2ItemRunesFromDataset(rawInItem);
      const localRuneLines = resolvePoe2ItemLocalRuneLines(slot, item, poe2RunesDataset, {
        allowBonded: true,
      });
      return localRuneLines.length > 0
        ? {
            ...item,
            localStatsPrecomputed: item.localStatsPrecomputed ?? false,
            implicits: [...localRuneLines, ...item.implicits],
          }
        : item;
    };
  }

  // 3. Equipped Items & Active Utility Flasks (with PoB-authentic Local Armour/Weapon resolution)
  let {
    nonFlaskEquippedForUniques, necromanticAegisMods, flaskEval, charmEval, bodyArmourEquipped,
    bodyArmourHasLifeMod, usingShield, focusLocalEs, shieldLocalArmour,
    shieldLocalEvasion, socketColorTotals, totalSocketFilledCount, bodyArmourFilledRunes,
    socketColorBySlot, influenceCounts, equippedItems, shieldBaseBlock,
    bodyLocalEs, bodyLocalEvasion, bodyLocalArmour, helmetLocalEs,
    helmetLocalArmour, helmetLocalEvasion, glovesLocalArmour, glovesLocalEvasion,
    glovesLocalEs, bootsLocalArmour, bootsLocalEvasion, bootsLocalEs,
    shieldLocalEs, slotAttrReqs, corruptedEquippedCount,
    uniqueGearResult, preUniqueRes, nightgripWardChaosPct,
  } = collectSetupEquipment({
    build, allAllocatedNodeDefs, cantUseBodyArmour, cantUseHelmet, offWeaponSlot,
    mainWeaponResolved, mainFitsOneHand, db, refreshPoe2ItemRunesFromDataset,
    expandPoe2LocalRunes, isInitialMainUnarmedConcoction, cfg, allJewelItems,
    poe2RunesDataset, initialMainGroup, activeTreeNodes, tree,
    classDef,
  });

  // The tree and equipment collectors share a standalone ModDB. Move explicit
  // enemy targets once, before player pools, defences or replay clones read them.
  // Enemy-prefixed stats already occupy a separate namespace. The actor bus
  // splits those into the enemy DB after evaluating player-side conditions.
  const auraEnemyDb = new ModDB();
  for (const [, mods] of db.entriesByPrefix('')) {
    for (let i = 0; i < mods.length;) {
      const mod = mods[i]!;
      if (mod.target !== 'enemy' || mod.name.startsWith('Enemy')) {
        i++;
        continue;
      }
      auraEnemyDb.addMods(normalizeEnemyStat(mod, build.game));
      mods.splice(i, 1);
    }
  }

  if (build.game === 'poe1') {
    if (build.equipped['Graft 1'] || build.equipped['Graft 2']) {
      // Grafts now have normal equipment sources. The legacy extra-socket
      // collector also emits their raw affixes under Socketed sources.
      for (const [, mods] of db.entriesByPrefix('')) {
        for (let i = mods.length - 1; i >= 0; i--) {
          if (/^Socketed \(Graft [12]\): /.test(mods[i]!.source)) mods.splice(i, 1);
        }
      }
    }
    db.setCondition('Poe1', true);
    for (const { slot, item } of nonFlaskEquippedForUniques) {
      const { costAndReservationMultiplier, zeroReservation } = inspectSlotItemAuraModifiers(item);
      const source = `Item (${slot}): ${item.name}`;
      if (costAndReservationMultiplier !== 1) {
        db.addMod({ name: 'SupportManaMultiplier', type: 'MORE', value: (costAndReservationMultiplier - 1) * 100,
          flags: 0, keywordFlags: 0, source, tags: [{ type: 'SocketedIn', slotName: slot }] });
      }
      if (!zeroReservation) continue;
      for (const line of collectCleanItemLines(item)) {
        // The item parser already supplies the Mana half for unprefixed modifiers.
        const legacyReservation = line.match(/^(Your Skills have )?(\d+)% (increased|reduced) Reservation(?: of Skills)?$/i);
        if (legacyReservation) {
          const value = Number(legacyReservation[2]) * (legacyReservation[3]!.toLowerCase() === 'reduced' ? -1 : 1);
          db.addMod({ name: legacyReservation[1] ? 'Reserved' : 'LifeReserved', type: 'INC', value, flags: 0, keywordFlags: 0, source });
        }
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
  // PassiveSpec.lua (1c42e596) retains native notable modifiers unless
  // the saved spec explicitly replaces them. Project that curse magnitude
  // for PoB's curse pass without changing the editor's seed predictions.
  let customCurseEffect = 0;
  if (build.game === 'poe2') {
    for (const [id, solved] of timelessEval.poe2SolvedNotables) {
      const node = tree.nodes[id];
      if (!node || !activeTreeNodes.has(id) || build.tree.nodeOverrides?.[id]) continue;
      const magnitude = (lines: readonly string[]) => {
        const mods = new ModDB();
        mods.addMods(parseModLines([...lines], 'Tree: ' + node.name.en, { game: 'poe2' }));
        return mods.sum('INC', 'CurseEffect', ModFlag.Spell, KeywordFlag.Curse);
      };
      customCurseEffect += magnitude(node.stats) - magnitude(solved.stats);
    }
  }

  const auraMinionDb = new ModDB();
  if (build.game === 'poe2') {
    auraEnemyDb.addMod({ name: 'SelfIgniteChance', type: 'INC', value: 100, flags: 0, keywordFlags: 0,
      source: 'Covered in Ash', sourceId: MECHANIC_SOURCE.coveredInAsh, tags: [{ type: 'Condition', var: 'CoveredInAsh' }] });
  }
  if (build.game === 'poe2' && typeof cfg.rawInputs?.multiplierSecondsShapeshifted === 'number') {
    db.setMultiplier('SecondsShapeshifted', cfg.rawInputs.multiplierSecondsShapeshifted);
  }
  const mainActiveDefs = initialMainGroup?.gems.filter((gem) => gem.enabled)
    .map((gem) => getGemById(build.game, gem.gemId))
    .filter((def): def is NonNullable<typeof def> => def?.category === 'active') ?? [];
  const mainHitDef = mainActiveDefs[(initialMainGroup?.mainActiveSkillIndex ?? 1) - 1] ?? mainActiveDefs[0];
  db.setEvalContext({ ...db.getEvalContext(), skillName: mainHitDef?.name.en,
    skillId: mainHitDef?.altIds?.find(id => id.endsWith('Player')) ?? mainHitDef?.altIds?.find(id => !/^(?:Metadata\/|SkillGem|SupportGem)/.test(id)) ?? mainHitDef?.id,
    skillPart: initialMainGroup?.gems.find(g => g.enabled)?.skillPart,
    slotName: initialMainGroup?.slot ? getBaseWeaponSlotName(initialMainGroup.slot) : undefined,
    // The active skill resolver supplies the socket group separately from the item-context slot.
    ...(build.game === 'poe1' ? { socketedIn: '' } : {}),
    items: Object.fromEntries(nonFlaskEquippedForUniques.map(({ slot, item }) => {
      const normalizedSlot = getBaseWeaponSlotName(slot);
      const baseMeta = getBaseItemStats(item.baseName, 0, build.game);
      const itemType =
        item.weaponStats?.weaponType ??
        baseMeta?.itemType ??
        (slot.includes('Jewel')
          ? 'Jewel'
          : slot === 'Arm' ||
              slot === 'Leg' ||
              slot.startsWith('Arm ') ||
              slot.startsWith('Leg ') ||
              slot.startsWith('Graft')
            ? 'Graft'
            : item.slotType);
      const rawText = item.rawText ?? '';
      return [normalizedSlot, {
        name: item.name,
        rarity: item.rarity,
        corrupted: item.corrupted,
        shaper: /^\s*Shaper Item\s*$/im.test(rawText),
        elder: /^\s*Elder Item\s*$/im.test(rawText),
        type: itemType,
        modifierLines: [...item.implicits, ...item.explicits],
        explicitLines: [...item.explicits],
      }];
    })),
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
        if (pm.source.startsWith('Party (Aura):')) {
          auraMinionDb.addMod({ ...pm, target: 'minion' });
        }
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
      const isPinnacleOrUber =
        cfg.enemyIsBoss === 'Pinnacle' ||
        Boolean(cfg.rawInputs?.__enemyIsUber) ||
        cfg.rawInputs?.enemyIsBoss === 'Pinnacle' ||
        cfg.rawInputs?.enemyIsBoss === 'Uber';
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
      // Upstream PoB2 ConfigOptions.lua:2070-2154: Boss Poise/Freeze threshold multipliers.
      auraEnemyDb.addMod({
        name: 'PoiseThreshold',
        type: 'MORE',
        value: 500,
        flags: 0,
        keywordFlags: 0,
        source: 'Unique Boss',
      });
      auraEnemyDb.addMod({
        name: 'PoiseThreshold',
        type: 'MORE',
        value: isPinnacleOrUber ? 838 : 213,
        flags: 0,
        keywordFlags: 0,
        source: isPinnacleOrUber ? 'Pinnacle Boss' : 'Map Boss',
      });
    }
    const activeNativeForSetup = findBossSkillPreset(
      build.game,
      typeof cfg.rawInputs?.bossSkillPreset === 'string' ? cfg.rawInputs.bossSkillPreset : undefined,
    );
    if (
      Boolean(activeNativeForSetup?.isUber) ||
      (cfg.enemyIsBoss === 'Pinnacle' &&
        (Boolean(cfg.rawInputs?.__enemyIsUber) || cfg.rawInputs?.enemyIsBoss === 'Uber'))
    ) {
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
  const numeric = CONFIG_FIELDS[build.game];
  if (cfg.rawInputs?.bannerPlanted) {
    db.setCondition('BannerPlanted', true);
    if (build.game === 'poe1') {
      const maxValour = 50 + db.sum('BASE', ['MaximumValour', 'MaxValour']);
      const effValour = numeric.bannerValour.resolve(cfg, { maxOverride: maxValour }).value;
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
  if (build.game === 'poe1') {
    const linkedTargets = Math.max(0, Number(
      cfg.rawInputs?.multiplierLinkedTargets ?? (cfg.rawInputs?.linkedToMinion === true ? 1 : 0),
    ));
    db.setMultiplier('LinkedTargets', linkedTargets);
    if (linkedTargets > 0) db.setCondition('HaveLinkedTarget', true);
  }
  // A storm skill alone does not put the target inside its area. PoB2
  // 1c42e596 has no automatic producer for this enemy condition.
  if (build.game === 'poe2' && cfg.rawInputs?.conditionEnemyInYourStorm === true && build.skills.some(group =>
      group.gems.some(gem => gem.enabled && getGemById(build.game, gem.gemId)?.skillTypes?.includes('Storm')) &&
      isSkillGroupValidForActiveWeaponSet(build, group, allAllocatedNodeDefs, db))) {
    db.setCondition('EnemyInYourStorm', true);
    auraEnemyDb.setCondition('EnemyInYourStorm', true);
  }
  return { db, auraEnemyDb, auraMinionDb, warnings,
    build, allAllocatedNodeDefs, cantUseBodyArmour, cantUseHelmet, mainWeaponResolved,
    mainFitsOneHand, expandPoe2LocalRunes, cfg, allJewelItems, initialMainGroup,
    activeTreeNodes, tree, classDef, activeSocketedJewels, ruleset,
    activeWeapons, isDualWielding, nodeOverrides, timelessEval, nonFlaskEquippedForUniques,
    flaskEval, charmEval, bodyArmourEquipped, bodyArmourHasLifeMod, usingShield,
    focusLocalEs, shieldLocalArmour, shieldLocalEvasion, socketColorTotals, totalSocketFilledCount,
    bodyArmourFilledRunes, socketColorBySlot, influenceCounts, equippedItems, shieldBaseBlock,
    bodyLocalEs, bodyLocalEvasion, bodyLocalArmour, helmetLocalEs, helmetLocalArmour,
    helmetLocalEvasion, glovesLocalArmour, glovesLocalEvasion, glovesLocalEs, bootsLocalArmour,
    bootsLocalEvasion, bootsLocalEs, shieldLocalEs, slotAttrReqs,
    corruptedEquippedCount, uniqueGearResult, preUniqueRes, nightgripWardChaosPct, keystonePoolResult,
    customAuraEffect, customCurseEffect, mainHitDef, numeric,
  };
}

function evaluatePresence(seed: ReturnType<typeof collectSetupSeed>, reconciledAllies?: DetectedAllyPresence,
  companionLife?: number): CalcSetupResult {
  const {
    build, allAllocatedNodeDefs, cantUseBodyArmour, cantUseHelmet, mainWeaponResolved,
    mainFitsOneHand, expandPoe2LocalRunes, cfg, allJewelItems, initialMainGroup,
    activeTreeNodes, tree, classDef, activeSocketedJewels, ruleset,
    activeWeapons, isDualWielding, nodeOverrides, timelessEval, nonFlaskEquippedForUniques,
    flaskEval, charmEval, bodyArmourEquipped, bodyArmourHasLifeMod, usingShield,
    focusLocalEs, shieldLocalArmour, shieldLocalEvasion, socketColorTotals, totalSocketFilledCount,
    bodyArmourFilledRunes, socketColorBySlot, influenceCounts, equippedItems, shieldBaseBlock,
    bodyLocalEs, bodyLocalEvasion, bodyLocalArmour, helmetLocalEs, helmetLocalArmour,
    helmetLocalEvasion, glovesLocalArmour, glovesLocalEvasion, glovesLocalEs, bootsLocalArmour,
    bootsLocalEvasion, bootsLocalEs, shieldLocalEs, slotAttrReqs,
    corruptedEquippedCount, uniqueGearResult, preUniqueRes, nightgripWardChaosPct, keystonePoolResult,
    customAuraEffect, customCurseEffect, mainHitDef, numeric,
  } = seed;
  const db = seed.db.clone();
  const auraEnemyDb = seed.auraEnemyDb.clone();
  const auraMinionDb = seed.auraMinionDb.clone();
  const warnings = [...seed.warnings];
  if (companionLife !== undefined) db.setStat('TotalMinionLife', companionLife);
  const allyPresence = resolveAllyPresenceState(build, db, allAllocatedNodeDefs, reconciledAllies);
  if (build.game === 'poe1' && allyPresence.effectiveNearbyAllies > 0 &&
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
        if (!isSlotActiveForWeaponSet(group.slot, build.activeWeaponSet, build.game)) continue;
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
  const trinity = numeric.trinityResonance;
  function applyTrinityResonance() {
    const raw = trinity.resolve(cfg).value;
    const count = build.game === 'poe2' ? derivePoe2TrinityStacksFromRaw(raw) : raw;
    if (build.game === 'poe2') {
      db.setStat('HasExplicitRawResonance', 1);
      db.setStat('RawResonanceCount', raw);
      db.setStat('TrinityResonanceStacks', count);
      db.setCondition('MultiplierThreshold:ResonanceCount:250', raw >= 250);
    }
    // Compiled PoE 2 tags already strip the divisor of 30, so this multiplier counts stacks.
    db.setMultiplier('ResonanceCount', count);
    db.setStat('ResonanceCount', count);
  }
  if (cfg.rawInputs) {
    const rawInputs = cfg.rawInputs;
    let risingTempestCount = 0;
    if (rawInputs[trinity.canonicalRawKey] !== undefined) applyTrinityResonance();
    const spent = numeric.lifeSpentRecently.storedValue(cfg);
    if (spent !== undefined) {
      db.setMultiplier('LifeSpentRecently', spent);
      db.setStat('LifeSpentRecently', spent);
    }
    if (build.game === 'poe1') {
      const { unholyResonance, cruelty } = CONFIG_FIELDS.poe1;
      const unholy = unholyResonance.resolve(cfg).value;
      db.setMultiplier('UnholyResonanceCount', unholy);
      db.setStat('UnholyResonanceCount', unholy);
      if (cruelty.storedValue(cfg) !== undefined) db.setMultiplier('Cruelty', cruelty.resolve(cfg).value);
    } else {
      const { combo, purpleFlameStacks } = CONFIG_FIELDS.poe2;
      const consumed = combo.parseValue(rawInputs.multiplierComboConsumed);
      const stacks = combo.parseValue(rawInputs.multiplierComboStacks);
      const count = combo.storedValue(cfg) ?? consumed ?? stacks;
      if (count !== undefined) {
        for (const [name, value] of [['Combo', count], ['ComboCount', count], ['ComboConsumed', consumed ?? count],
          ['ComboStacks', stacks ?? count]] as const) {
          const active = rawInputs.conditionCombat === false ? 0 : value;
          db.setMultiplier(name, active);
          db.setStat(name, active);
        }
      }
      db.setMultiplier('PurpleFlamesCount', purpleFlameStacks.resolve(cfg).value);
    }
    const wounds = FESTERING_WOUNDS_CONFIG_SPEC.resolve(cfg, { game: build.game, treeVersion: build.tree?.treeVersion });
    if (wounds.state === 'valid' || wounds.state === 'explicit_zero') db.setMultiplier('FesteringWounds', wounds.value);
    for (const [rawKey, rawVal] of Object.entries(rawInputs)) {
      if (build.game === 'poe1' && (rawKey === 'conditionEnemyInFrostGlobe' || rawKey === 'conditionEnemyMaimed')) continue;
      if (numericAliases.has(rawKey) || rawKey === 'multiplierComboConsumed' || rawKey === 'multiplierComboStacks') continue;
      if (typeof rawVal === 'boolean') {
        if (rawKey.startsWith('conditionEnemy') && rawKey.length > 'conditionEnemy'.length) {
          const enemyVar = rawKey.slice('conditionEnemy'.length);
          if (build.game === 'poe2' && enemyVar === 'InYourStorm') continue;
          if (build.game === 'poe2' && enemyVar === 'Intimidated' && cfg.enemyIntimidated !== undefined) continue;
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
                : 10;
            const cwCrit = Math.max(0, Math.min(10, cwStacks));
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
          } else if (build.game === 'poe1' && enemyVar === 'CoveredInAsh' && rawVal && !(
              initialMainGroup?.gems.some((gem) => gem.enabled &&
                ((getGemById('poe1', gem.gemId)?.modFlags ?? 0) & ModFlag.Attack)) &&
              auraEnemyDb.calcStat('FireDamageTaken').sources.some(source => source.type === 'INC' &&
                (source.sourceId === undefined ? /covered in ash/i.test(source.source) : source.sourceId === MECHANIC_SOURCE.coveredInAsh)))) {
            auraEnemyDb.addMod({
              name: 'FireDamageTaken',
              type: 'INC',
              value: 20,
              flags: 0,
              keywordFlags: 0,
              source: 'Covered in Ash', sourceId: MECHANIC_SOURCE.coveredInAsh,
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
            if (db.flag('DropsBrittleGround')) {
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
            }
          } else if (enemyVar === 'Scorched' && rawVal && build.game === 'poe1') {
            const scorchVal =
              typeof cfg.rawInputs.conditionScorchedEffect === 'number'
                ? Math.max(0, Math.min(30, cfg.rawInputs.conditionScorchedEffect))
                : 30;
            if (scorchVal > 0) {
              auraEnemyDb.addMod({
                name: 'ScorchOverride',
                type: 'MAX',
                value: scorchVal,
                flags: 0,
                keywordFlags: 0,
                source: 'Scorched',
              });
            }
          } else if (enemyVar === 'OnScorchedGround' && rawVal && build.game === 'poe1') {
            if (db.flag('DropsScorchedGround')) {
              auraEnemyDb.setCondition('Scorched', true);
              db.setCondition('EnemyScorched', true);
              auraEnemyDb.addMod({
                name: 'ScorchOverride',
                type: 'MAX',
                value: 10,
                flags: 0,
                keywordFlags: 0,
                source: 'Scorched Ground',
              });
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
          if (build.game === 'poe2' && rawVal &&
            (rawKey === 'conditionHitMeleeRecently' || rawKey === 'conditionHitProjectileRecently')) {
            db.setCondition('HitRecently', true);
          }
          if (rawKey === 'conditionHitMeleeRecently') {
            db.setCondition('HitWithMeleeAttackRecently', rawVal);
          } else if (rawKey === 'conditionLeechedRecently' && rawVal) {
            for (const condition of ['Leeching', 'LeechingLife', 'LeechingMana', 'LeechingEnergyShield']) {
              if (rawInputs[`condition${condition}`] !== false) db.setCondition(condition, true);
            }
          } else if (rawKey === 'conditionOnChilledGround' && rawVal) {
            db.setCondition('Chilled', true);
          } else if (rawKey === 'conditionSelfChill') {
            db.setCondition('ChilledSelf', rawVal);
          } else if (rawKey === 'conditionStationary' && rawVal && cfg.rawInputs.multiplierStationarySeconds === undefined) {
            db.setMultiplier('StationarySeconds', 1);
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
        } else if (build.game === 'poe2' && (rawKey === 'parryActive' || rawKey === 'enemyParried')) {
          db.setCondition('ParryActive', rawVal);
        } else if (rawKey === 'onLeyline' && rawVal) {
          db.setCondition('OnLeyline', true);
        } else if (rawKey.startsWith('buff') && rawKey.length > 'buff'.length) {
          if (rawKey !== 'buffOnslaught' || rawVal || !(charmEval?.grantsOnslaught || flaskEval.grantsOnslaught)) {
            db.setCondition(rawKey.slice('buff'.length), rawVal);
          }
          if (rawKey === 'buffUnholyMight' && rawVal && build.game === 'poe1') {
            db.addMod({
              name: 'PhysicalDamageConvertToChaos',
              type: 'BASE',
              value: 100,
              flags: 0,
              keywordFlags: 0,
              source: 'Unholy Might',
            });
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
          } else if (rawKey === 'buffLesserMassiveShrine' && rawVal) {
            db.addMod({ name: 'ShrineBuff:LesserMassive', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, source: 'Lesser Massive Shrine' });
          } else if (rawKey === 'buffBrutalShrine' && rawVal) {
            db.addMod({ name: 'ShrineBuff:Brutal', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, source: 'Brutal Shrine' });
          } else if (rawKey === 'buffLesserBrutalShrine' && rawVal) {
            db.addMod({ name: 'ShrineBuff:LesserBrutal', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, source: 'Lesser Brutal Shrine' });
          } else if (rawKey === 'buffAccelerationShrine' && rawVal) {
            db.addMod({ name: 'ShrineBuff:Acceleration', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, source: 'Acceleration Shrine' });
          } else if (rawKey === 'buffLesserAccelerationShrine' && rawVal) {
            db.addMod({ name: 'ShrineBuff:LesserAcceleration', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, source: 'Lesser Acceleration Shrine' });
          } else if (rawKey === 'buffImpenetrableShrine' && rawVal) {
            db.addMod({ name: 'ShrineBuff:Impenetrable', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, source: 'Impenetrable Shrine' });
          } else if (rawKey === 'buffLesserImpenetrableShrine' && rawVal) {
            db.addMod({ name: 'ShrineBuff:LesserImpenetrable', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, source: 'Lesser Impenetrable Shrine' });
          } else if (rawKey === 'buffResistanceShrine' && rawVal) {
            db.addMod({ name: 'ShrineBuff:Resistance', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, source: 'Resistance Shrine' });
          } else if (rawKey === 'buffLesserResistanceShrine' && rawVal) {
            db.addMod({ name: 'ShrineBuff:LesserResistance', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, source: 'Lesser Resistance Shrine' });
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
          if (build.game === 'poe2' && rawVal > 0 && /^(Frozen|Chilled)ByYouSeconds$/.test(multVar)) {
            auraEnemyDb.setMultiplier(multVar, rawVal);
            auraEnemyDb.setCondition(multVar.slice(0, -7), true);
          }
          db.setStat(multVar, rawVal);
          if (multVar.endsWith('Count') && multVar.length > 5) {
            const baseVar = multVar.slice(0, -5);
            db.setMultiplier(baseVar, rawVal);
            db.setStat(baseVar, rawVal);
          }
          if (multVar === 'PoisonOnEnemy' || multVar === 'PoisonStacks') {
            db.setMultiplier('PoisonStacks', rawVal);
            if (build.game === 'poe2') auraEnemyDb.setMultiplier('PoisonStacks', rawVal);
          } else if (multVar === 'IncisionStackCount' || multVar === 'IncisionStack') {
            const clampedIncision = Math.min(10, Math.max(0, rawVal));
            db.setMultiplier('IncisionStack', clampedIncision);
            auraEnemyDb.setMultiplier('IncisionStack', clampedIncision);
          } else if (multVar === 'NearbyEnemies' && rawVal === 1) {
            db.setCondition('OnlyOneNearbyEnemy', true);
            if (cfg.rawInputs?.multiplierNearbyRareOrUniqueEnemies === undefined) {
              db.setCondition('AtMostOneNearbyRareOrUniqueEnemy', true);
            }
          } else if (multVar === 'NearbyRareOrUniqueEnemies') {
            db.setCondition('AtMostOneNearbyRareOrUniqueEnemy', rawVal <= 1);
          } else if (multVar === 'StationarySeconds' && rawVal > 0) {
            db.setCondition('Stationary', true);
          } else if (multVar === 'BeenHitRecently' && rawVal > 0) {
            db.setCondition('BeenHitRecently', true);
          } else if (multVar === 'NonVaalSummonedMinion') {
            if (cfg.rawInputs?.multiplierSummonedMinion === undefined) {
              db.setMultiplier('SummonedMinion', rawVal);
              db.setStat('SummonedMinion', rawVal);
            }
          }
        } else if (rawKey === 'conditionStationary') {
          const secs = Math.max(0, rawVal);
          db.setMultiplier('StationarySeconds', secs);
          if (secs > 0) db.setCondition('Stationary', true);
        } else if (rawKey === 'conditionEnemyChilledEffect') {
          db.setMultiplier('EnemyChillEffect', rawVal);
        } else if (rawKey === 'frostShieldStages') {
          db.setMultiplier('FrostShieldStage', rawVal);
        } else if (rawKey === 'sigilOfPowerStages') {
          db.setMultiplier('SigilOfPowerStage', rawVal);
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
  // Keep resolved ally/companion presence authoritative after rawInputs ingestion.
  if (build.game === 'poe2' && cfg.rawInputs?.multiplierSummonedMinion === undefined) {
    db.setMultiplier('SummonedMinion', allyPresence.autoDetectedAllyCount);
  }
  db.setMultiplier('NearbyAlly', allyPresence.effectiveNearbyAllies);
  db.setStat('NearbyAlly', allyPresence.effectiveNearbyAllies);
  if (build.game === 'poe2') {
    db.setCondition('HaveCompanion', allyPresence.hasCompanion);
  }
  db.setCondition('CompanionInPresence', allyPresence.companionInPresence);
  // PoB 1 ConfigOptions.lua:342: `targetBrandedEnemy` (`Condition:TargetingBrandedEnemy`) has `defaultState = true`.
  if (
    build.game === 'poe1' &&
    cfg.rawInputs?.targetBrandedEnemy !== false &&
    cfg.rawInputs?.brandAttachedToEnemy !== false
  ) {
    db.setCondition('TargetingBrandedEnemy', true);
  }
  if (build.game === 'poe1') {
    // Evaluate the attacker's grant before publishing the debuff on the enemy.
    for (const [name, mods] of auraEnemyDb.entriesByPrefix('Condition:Maimed')) {
      if (name !== 'Condition:Maimed') continue;
      for (const { parentSlot, item } of collectExtraSocketedEquipment(build)) {
        if (parentSlot && item.baseName === 'Searching Eye Jewel') {
          db.setCondition('HaveSearchingEyeJewelIn' + getBaseWeaponSlotName(parentSlot), true);
        }
      }
      for (let i = mods.length - 1; i >= 0; i--) {
        const mod = mods[i]!;
        const attack = ((mainHitDef?.modFlags ?? 0) & ModFlag.Attack) !== 0;
        if ((mod.flags & ModFlag.Attack && !attack) || !evaluateModTags(mod, db.getEvalContext()).active) {
          mods.splice(i, 1);
        } else {
          mods[i] = { ...mod, flags: 0, tags: [{ type: 'Condition', var: 'Effective' }] };
        }
      }
    }
    primePoe1GemTags(db, auraMinionDb, cfg.rawInputs, auraEnemyDb);
    db.setMultiplier('AllocatedKeystone', [...activeTreeNodes].filter(id => tree.nodes[id]?.kind === 'keystone').length);
    const limit = db.getEvalContext().multipliers.IntensityLimit;
    const intensity = CONFIG_FIELDS.poe1.intensity;
    if (intensity.storedValue(cfg) !== undefined) {
      db.setMultiplier('Intensity', intensity.resolve(cfg, { maxOverride: limit }).value);
    }
  } else {
    primePoe2GemTags(db, auraEnemyDb, cfg.rawInputs, build);
  }
  let demonFormActive = false;
  // Pre-set stance & stage multipliers from enabled persistent skills before evaluateAurasAndWatchersEye
  for (const grp of build.skills) {
    if (!grp.enabled) continue;
    for (const gm of grp.gems) {
      if (!gm.enabled) continue;
      const gd = getGemById(build.game, gm.gemId);
      if (!gd) continue;
      const enabledGrants = gd.grants?.length ? activeGrants(gd, gm) : undefined;
      if (enabledGrants && !enabledGrants.length && gd.category === 'active') continue;
      const gn = gd.name.en.trim().toLowerCase();
      if (gn === 'blood and sand' || gn === 'flesh and stone') {
        const explicitSp = gm.skillPart ?? grp.skillPart;
        if (explicitSp !== undefined || cfg.rawInputs?.bloodSandStance === undefined) {
          const sp = explicitSp ?? 1;
          if (sp === 2) {
            db.setCondition('SandStance', true);
            db.setCondition('BloodStance', false);
          } else {
            db.setCondition('BloodStance', true);
            db.setCondition('SandStance', false);
          }
        }
      } else if (gn === 'wind dancer' && build.game === 'poe2') {
        const spec = CONFIG_FIELDS.poe2.windDancerStacks;
        const wdStacks = spec.storedValue(cfg) ?? spec.parseValue(gm.count) ?? spec.defaultValue;
        db.setMultiplier('WindDancerStage', wdStacks);
        db.setMultiplier('WindDancerStacks', wdStacks);
      } else if (gn === 'scavenged plating' && build.game === 'poe2') {
        const spec = CONFIG_FIELDS.poe2.scavengedPlatingStacks;
        const spStacks = spec.storedValue(cfg) ?? spec.parseValue(gm.count) ?? spec.defaultValue;
        db.setMultiplier('ScavengedPlatingStack', spStacks);
        db.setMultiplier('ScavengedPlatingStacks', spStacks);
      } else if (gn === 'trinity') {
        applyTrinityResonance();
      } else if (gn === 'demon form' && build.game === 'poe2' && !demonFormActive &&
          (!grp.weaponSets?.length || grp.weaponSets.includes(build.activeWeaponSet)) && cfg.rawInputs?.inDemonForm !== false) {
        db.setCondition('DemonForm', true);
        db.setCondition('Shapeshifted', true);
        demonFormActive = true;
        // ModDB exposes BASE as a dynamic multiplier. Multiple sockets still represent one form.
        const stacks = CONFIG_FIELDS.poe2.demonFormStacks.resolve(cfg).value;
        db.addMod({ name: 'Multiplier:DemonFlameStacks', type: 'BASE', value: stacks,
          flags: 0, keywordFlags: 0, source: 'Config' });
      } else if (build.game === 'poe1' && gn === 'ambush' && (enabledGrants || gm.enableGlobal1 !== false)) {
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
        !gm.fromItem && !/^Item:/i.test(grp.source ?? '') &&
        (enabledGrants || gm.enableGlobal1 !== false || (gn === 'vaal molten shell' && gm.enableGlobal2 !== false))
      ) {
        // The base Molten Shell buff is the second global effect of the Vaal
        // gem, and receives the same socketed gem levels as other buffs.
        const msDef = enabledGrants?.[0]
          ? grantDefinition(gd, enabledGrants[0], id => getGemById('poe1', id)) ?? gd
          : gn === 'vaal molten shell' && gm.enableGlobal1 === false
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
      if (grp.weaponSets?.length && !grp.weaponSets.includes(build.activeWeaponSet)) continue;
      if (!isSlotActiveForWeaponSet(grp.slot, build.activeWeaponSet, build.game)) continue;
      if ((cantUseBodyArmour && grp.slot === 'Body Armour') || (cantUseHelmet && grp.slot === 'Helmet')) continue;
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
          gn !== 'rallying cry' &&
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

        // CalcPerform scales shared buffs with the caster's buff effect and the
        // recipient's self effect. Rallying Cry uses up to 30 power and adds
        // damage from the main-hand weapon only to attacks.
        const allyEffect = Math.max(0, 1 + (db.sum('INC', ['BuffEffect', 'WarcryBuffEffect']) +
          auraMinionDb.sum('INC', 'BuffEffectOnSelf')) / 100);
        if (gn === 'rallying cry' && mainWeaponResolved) {
          const base = (name: string) => Number(gd.compiledMods?.find(m => m.name === name)?.value ?? 0);
          const percent = Math.floor(base('RallyingCryAllyDamageBonusPer5Power') * Math.floor(Math.min(30, warcryPower) / 5));
          const scale = percent / 100 * allyEffect * (1 + base('RallyingCryMinionDamageBonusMultiplier')) * uptime;
          for (const type of DAMAGE_TYPES) {
            const range = type === 'Physical' ? [mainWeaponResolved.physicalMin, mainWeaponResolved.physicalMax]
              : mainWeaponResolved.elementalDamage?.[type];
            if (!range) continue;
            for (const [i, suffix] of ['Min', 'Max'].entries()) {
              auraMinionDb.addMod({ name: type + suffix, type: 'BASE', value: Math.floor(range[i]! * scale * 10 + 1e-9) / 10,
                flags: 0, keywordFlags: KeywordFlag.Attack, source: 'Skill: Rallying Cry' });
            }
          }
        } else if (gn === 'vengeful cry') {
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
          const sharedFire = Math.floor(5 * allyEffect * db.more('BuffEffect') * powerBonus * uptime + 1e-9);
          auraMinionDb.addMod({ name: 'PhysicalDamageGainAsFire', type: 'BASE', value: sharedFire,
            flags: 0, keywordFlags: 0, source: 'Skill: Infernal Cry' });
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

  // Compete only after socket and support bonuses in the aura collector.
  const isBannerPlantedExplicit =
    build.game === 'poe2' &&
    Boolean(cfg.rawInputs?.bannerPlanted === true || db.getEvalContext().conditions.BannerPlanted);
  const normalizedSkillsForAuras = build.skills.map((grp) => {
    const inactiveBannerSourceSet =
      isBannerPlantedExplicit && grp.enabled
        ? resolvePoe2BannerSourceWeaponSet(build, grp)
        : null;
    const groupHasInactivePlantedBanner =
      inactiveBannerSourceSet !== null &&
      inactiveBannerSourceSet !== build.activeWeaponSet &&
      grp.gems.some((gm) => {
        if (!gm.enabled || gm.enableGlobal1 === false) return false;
        const gd = getGemById('poe2', gm.gemId);
        return Boolean(
          gd &&
            supportsBanner(gd) &&
            spiritSkillAvailability(build, grp, gm, gd, db) === 'inactive_weapon_set' &&
            meetsPoe2SkillWeaponRequirement(build, grp, gm, gd, inactiveBannerSourceSet, db),
        );
      });
    return {
      ...grp,
      gems: grp.gems.map((gm) => {
        let nextGm = gm;
        if (gm.enabled) {
          const gd = getGemById(build.game, gm.gemId);
          if (gd && gd.category === 'active') {
            if (gd.id === 'poe1_waveofconviction' && !waveExposure(cfg.rawInputs)) {
              nextGm = { ...nextGm, enabled: false };
            }
            if (build.game === 'poe2' && (gd.skillTypes?.includes('HasReservation') || gd.skillTypes?.includes('Persistent'))) {
              const unavailableReason = spiritSkillAvailability(build, grp, gm, gd, db);
              const allowInactivePlantedBanner =
                unavailableReason === 'inactive_weapon_set' &&
                groupHasInactivePlantedBanner &&
                ((supportsBanner(gd) &&
                  inactiveBannerSourceSet !== null &&
                  meetsPoe2SkillWeaponRequirement(build, grp, gm, gd, inactiveBannerSourceSet, db)) ||
                  isEnduringLegacy(gd));
              if (unavailableReason && !allowInactivePlantedBanner) {
                nextGm = { ...nextGm, enabled: false };
              }
            }
          }
        }
        return nextGm;
      }),
    };
  });
  // Mount passive grants only for the buff/curse pass. A saved group owns its
  // enable state. These grants must not displace the selected damage skill.
  if (build.game === 'poe1') {
    for (const mod of db.rawMods('GrantedSkill')) {
      if (mod.sourceNodeId === undefined || typeof mod.value !== 'string') continue;
      const def = resolveGemFromPobRef('poe1', { nameSpec: mod.value });
      if (!def || (def.id !== 'poe1_summonelementalrelic' && !def.skillTypes?.includes('Mark'))) continue;
      if (normalizedSkillsForAuras.some(group => group.gems.some(gem => gem.gemId === def.id))) continue;
      const node = allAllocatedNodeDefs.find(n => n.id === mod.sourceNodeId);
      const line = node?.stats?.[mod.sourceLine ?? 0];
      const level = Number(line?.match(/^Grants Level (\d+) /i)?.[1]);
      if (!level) continue;
      const id = `tree_${mod.sourceNodeId}_${def.id}`;
      normalizedSkillsForAuras.push({ id, enabled: true, label: def.name.en, source: `Tree:${mod.sourceNodeId}`,
        gems: [{ instanceId: id, gemId: def.id, level, quality: 0, enabled: true, fromItem: true }] });
    }
  }
  // Player movement is evaluated before the individual totem's offence.
  if (build.game === 'poe1' && initialMainGroup?.enabled && mainHitDef &&
      isSkillGroupValidForActiveWeaponSet(build, initialMainGroup) &&
      (mainHitDef.tags.includes('totem') || initialMainGroup.gems.some(gem => {
        const def = gem.enabled && getGemById('poe1', gem.gemId);
        return def && def.category === 'support' && def.tags.includes('totem') &&
          (def.name.en === 'Spell Totem' ? mainHitDef.tags.includes('spell') : mainHitDef.tags.includes('attack'));
      }))) {
    const configured = cfg.rawInputs?.TotemsSummoned ?? cfg.rawInputs?.totemsSummoned ?? cfg.rawInputs?.multiplierSummonedTotem;
    const limit = resolvePoe1TotemLimit(db, mainHitDef.modFlags, mainHitDef.keywordFlags, mainHitDef.tags.includes('ballista'));
    const count = typeof configured === 'number' ? Math.max(0, configured) : limit;
    for (const key of ['SummonedTotem', 'ActiveTotem', 'TotemsSummoned']) db.setMultiplier(key, count);
  }
  const attackAuraMain = build.game === 'poe1' && Boolean(initialMainGroup?.gems.some((gem) =>
    gem.enabled && ((getGemById('poe1', gem.gemId)?.modFlags ?? 0) & ModFlag.Attack)));
  const attackAuraSkills = attackAuraMain ? normalizedSkillsForAuras.map((group) => {
    const swapped = !isSlotActiveForWeaponSet(group.slot, build.activeWeaponSet, build.game);
    return { ...group, enabled: group.enabled && !swapped };
  }) : normalizedSkillsForAuras;
  if (attackAuraMain && Object.values(build.items).some((item) =>
      item.explicits.some((line) => /^Offering Skills Triggered this way also affect you$/i.test(line)))) {
    db.addMod({ name: 'OfferingsAffectPlayer', type: 'FLAG', value: true, flags: 0, keywordFlags: 0,
      source: 'Triggered Offerings affect you' });
  }
  if (build.game === 'poe2') db.setCondition('GemlingQuality', db.flag('GemlingQuality'));
  primeCombatStancesAndResources(cfg, db, auraEnemyDb);
  if (build.game === 'poe2') {
    const combat = db.getEvalContext().conditions.Combat !== false;
    const usedGlory = Boolean(mainHitDef?.skillTypes?.includes('CanGainGlory') ||
      cfg.rawInputs?.bannerPlanted || db.getEvalContext().conditions.BannerPlanted ||
      cfg.conditionUsedGlorySkillInPast20Sec || cfg.rawInputs?.conditionUsedGlorySkillInPast20Sec);
    db.setCondition('UsedGlorySkillInPast20Sec', combat && usedGlory);
    const canHaveSoulEater = db.flag('Condition:CanHaveSoulEater') || db.flag('CanHaveSoulEater') ||
      Boolean(db.getEvalContext().conditions.CanHaveSoulEater);
    const souls = canHaveSoulEater ? Number(cfg.rawInputs?.multiplierSoulEater ?? cfg.rawInputs?.SoulEater ?? 0) : 0;
    const maxSouls = db.override('SoulEaterMax') ?? (50 + db.sum('BASE', 'SoulEaterMax'));
    db.setMultiplier('SoulEater', combat && Number.isFinite(souls) ? Math.max(0, Math.min(maxSouls, Math.floor(souls))) : 0);
    db.addMod({ name: 'MaximumSatiated', type: 'BASE', value: 10, flags: 0, keywordFlags: 0, source: 'Base' });
    const maxSatiated = Math.max(0, Math.floor(db.calcStat('MaximumSatiated').total));
    const canGainSatiated = combat && db.flag('Condition:CanGainSatiated');
    const satiated = canGainSatiated ? CONFIG_FIELDS.poe2.satiated.resolve(cfg, { maxOverride: maxSatiated }).value : 0;
    db.setMultiplier('SatiatedStack', satiated);
    db.setCondition('HaveMaximumSatiated', false);
    if (canGainSatiated && maxSatiated > 0 && satiated >= maxSatiated) {
      db.addMod({ name: 'Condition:HaveMaximumSatiated', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: 'Satiated' });
    }
    if (satiated > 0) {
      db.addMod({ name: 'Life', type: 'INC', value: satiated, flags: 0, keywordFlags: 0, source: 'Satiated' });
      db.addMod({ name: 'DamageGainAsPhysical', type: 'BASE', value: 2 * satiated, flags: 0, keywordFlags: 0, source: 'Satiated' });
    }
    db.setMultiplier('EnemyFrozenPast8s', combat ? CONFIG_FIELDS.poe2.enemyFrozenPast8s.resolve(cfg).value : 0);
    if (!combat) db.setMultiplier('IgniteAppliedRecently', 0);
    if (cfg.enemyChilled || cfg.rawInputs?.conditionEnemyChilled) auraEnemyDb.setCondition('Chilled', true);
    // Defence runs before the offence buses split. Publish enemy conditions
    // and allied thresholds on their receiving actors.
    for (const name of ['Condition:Blinded', 'Condition:CoveredInAsh', 'StunThreshold', 'AilmentThreshold']) {
      for (const [stat, mods] of db.entriesByPrefix(name)) {
        if (stat !== name) continue;
        for (let i = mods.length - 1; i >= 0; i--) {
          const mod = mods[i]!;
          if (mod.target === 'enemy') {
            auraEnemyDb.addMod(mod);
          } else if (mod.target === 'minion') {
            // Affinity thresholds count the equipped items of the source actor.
            for (const tag of mod.tags ?? []) {
              if (tag.type === 'MultiplierThreshold' && tag.var?.startsWith('AffinityItem')) {
                auraMinionDb.setMultiplier(tag.var, db.getEvalContext().multipliers[tag.var] ?? 0);
              }
            }
            auraMinionDb.addMod(mod);
          } else continue;
          mods.splice(i, 1);
        }
      }
    }
    const ctx = auraEnemyDb.getEvalContext();
    auraEnemyDb.setEvalContext({ ...ctx, actorConditions: { ...ctx.actorConditions, enemy: ctx.conditions } });
    if (auraEnemyDb.flag('Condition:Blinded') && !auraEnemyDb.flag('CannotBeBlinded')) {
      db.setCondition('EnemyBlinded', true);
      auraEnemyDb.setCondition('Blinded', true);
    }
  }
  if (build.game === 'poe2') {
    db.setCondition('BlazingCritical', cfg.conditionBlazingCritical ?? Boolean(cfg.rawInputs?.conditionBlazingCritical));
    const valour = numeric.bannerValour.storedValue(cfg) ?? db.getEvalContext().multipliers.ValourStacks ?? 0;
    db.setMultiplier('BannerValour', valour);
    db.setMultiplier('ValourStacks', Number.isFinite(valour) ? Math.max(0, valour) : 0);
  } else {
    const raw = cfg.rawInputs;
    for (const [name, pobInput] of [
      ['FreshMeatActive', 'freshMeatBuffs'],
      ['InnervationActive', 'innervateInnervation'],
      ['HolyRelicBoonActive', 'summonHolyRelicEnableHolyRelicBoon'],
    ] as const) db.setCondition(name, Boolean(raw?.[`condition${name}`] ?? raw?.[pobInput]));
    const siphoningTargets = Number(raw?.multiplierEnemyAffectedBySiphoningTrap ?? raw?.siphoningTrapAffectedEnemies ?? 0);
    db.setMultiplier('EnemyAffectedBySiphoningTrap', Number.isFinite(siphoningTargets) ? Math.max(0, siphoningTargets) : 0);
    db.setCondition('SiphoningTrapSiphoning', Boolean(raw?.conditionSiphoningTrapSiphoning ?? siphoningTargets > 0));
  }
  const refreshChargeLimits = primePreCurseCharges({
    build, cfg, db, allAllocatedNodeDefs, nonFlaskEquippedForUniques, initialMainGroup, uniqueGearResult,
  });
  // Reservation consumes native PoB keys directly. Normalize aliases on a private copy.
  const auraInputs = { ...cfg.rawInputs };
  const bannerValour = numeric.bannerValour.storedValue(cfg);
  if (bannerValour !== undefined) auraInputs.bannerValour = bannerValour;
  if (build.game === 'poe2' && auraInputs.elementalConfluxElement !== undefined) {
    auraInputs.elementalConfluxElement = confluxOption(auraInputs);
  }
  const auraBuild: Build = {
    ...build,
    config: { ...cfg, rawInputs: auraInputs },
    skills: attackAuraSkills.filter((g) => g.source !== 'Mercenary'),
  };
  if (build.game === 'poe2') {
    setReservationDefaultWeaponSet(auraBuild, getReservationDefaultWeaponSet(build));
  }
  const auraEval = evaluateAurasAndWatchersEye({
    refreshChargeLimits,
    build: auraBuild,
    activeFlaskSlots: flaskEval.activeSlots,
    companionPresenceGroups: build.game === 'poe2' ? build.skills : undefined,
    playerDb: db,
    minionDb: auraMinionDb,
    enemyDb: auraEnemyDb,
    socketedJewels: activeSocketedJewels,
    extraAuraEffectPct: customAuraEffect,
    extraCurseEffectPct: customCurseEffect,
    mainWeaponType: mainWeaponResolved?.weaponType,
  });
  if (build.game === 'poe1') {
    publishCrabBarriers(db, cfg.rawInputs);
    const enemyConditions = auraEnemyDb.getEvalContext().conditions;
    const equipmentLines = nonFlaskEquippedForUniques.flatMap(({ item }) => collectCleanItemLines(item));
    const hasEquipmentLine = (pattern: RegExp) => equipmentLines.some((line) => pattern.test(line));
    const blinded = enemyConditions.Blinded || cfg.enemyBlinded || cfg.rawInputs?.conditionEnemyBlinded ||
      db.flag(['BlindOnHit', 'BlindsOnHit', 'NearbyEnemiesBlinded'], ModFlag.Hit) ||
      db.sum('BASE', 'BlindChance', ModFlag.Hit) > 0 || hasEquipmentLine(/^[1-9]\d*% Global chance to Blind Enemies on Hit$/i);
    const onProfaneGround = enemyConditions.OnProfaneGround || db.getEvalContext().conditions.OnProfaneGround;
    const ignited = enemyConditions.Ignited || (cfg as { enemyIgnited?: boolean }).enemyIgnited;
    const flaskSources = new Set(flaskEval.sources.filter((source) => /\(Malediction\)$/i.test(source)));
    const hasMalediction = enemyConditions.Malediction || auraEnemyDb.flag('HasMalediction') || flaskSources.size > 0 ||
      db.flag('NearbyEnemiesHaveMalediction') || hasEquipmentLine(/^Nearby Enemies have Malediction$/i) ||
      (blinded && (db.flag('MaledictionOnBlind') || hasEquipmentLine(/^Enemies Blinded by you have Malediction$/i))) ||
      (onProfaneGround && db.flag('ProfaneGroundInflictsMalediction')) ||
      (ignited && db.flag('MaledictionOnIgnite'));
    if (hasMalediction) {
      auraEnemyDb.setCondition('Malediction', true);
      // The flask collector emits the damage-taken half in the player DB.
      for (const [name, mods] of db.entriesByPrefix('EnemyDamageTaken')) {
        if (name !== 'EnemyDamageTaken') continue;
        for (let i = mods.length - 1; i >= 0; i--) {
          const mod = mods[i]!;
          if (mod.type === 'INC' && (mod.sourceId === undefined ? flaskSources.has(mod.source)
              : mod.sourceId === MECHANIC_SOURCE.malediction)) mods.splice(i, 1);
        }
      }
      for (const [name, value] of [['DamageTaken', 10], ['Damage', -10]] as const) {
        if (!auraEnemyDb.calcStat(name).sources.some((mod) => mod.type === 'INC' &&
            (mod.sourceId === undefined ? mod.source === 'Malediction' || flaskSources.has(mod.source)
              : mod.sourceId === MECHANIC_SOURCE.malediction))) {
          auraEnemyDb.addMod({ name, type: 'INC', value, flags: 0, keywordFlags: 0, source: 'Malediction', sourceId: MECHANIC_SOURCE.malediction });
        }
      }
    }
  }
  const totalSpiritReserved = auraEval.totalSpiritReserved;
  // Re-sync PoE 2 equipment augment counters from filtered active equipment so
  // reservation helpers cannot overwrite them with disabled slots (e.g. Bringer of Rain).
  if (build.game === 'poe2') {
    const activeAugments = countPoe2EquipmentAugments(
      nonFlaskEquippedForUniques.map(({ item }) => item),
    );
    db.setMultiplier('IdolsInEquipment', activeAugments.idols);
    db.setMultiplier('NonIdolAugmentsInEquipment', activeAugments.nonIdols);
    db.setMultiplier('SocketedRune', activeAugments.runes);
    db.setMultiplier('EquippedCharm', collectEquippedPoe2Charms(build).length);
  }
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
    const itemEleExp = Math.max(db.max('ItemEleExposureOnHit') ?? 0, db.sum('BASE', 'ElementalExposureOnHit'));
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
    const hasAnyPoe2Curse = auraEnemyDb.getEvalContext().conditions.Cursed;
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      if (!isSlotActiveForWeaponSet(grp.slot, build.activeWeaponSet, build.game)) continue;
      if (grp.weaponSets && grp.weaponSets.length > 0 && !grp.weaponSets.includes(build.activeWeaponSet)) continue;
      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = getGemById('poe2', gm.gemId);
        if (!gd) continue;
        const gn = gd.name.en.trim().toLowerCase();
        if (gn === 'freezing mark') hasPoe2FreezingMark = true;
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
    }
    // PoE 2 Sigil of Power effective level scaling (includes +Spell / +All Skill levels from its source
    // weapon set, including cross-weapon-set Chiming Staff in Weapon Set 2 while casting from Weapon Set 1).
    let bestSigilEffLevel = 0;
    for (const grant of db.rawMods('GrantedSkill')) {
      if (grant.value !== 'Sigil of Power' || !grant.sourceSlot) continue;
      const item = build.items[build.equipped[grant.sourceSlot as EquipmentSlotId] ?? ''];
      if (!item || build.skills.some(group => (group.slot === grant.sourceSlot || group.sourceItemId === item.id) &&
          group.gems.some(gem => gem.gemId === 'poe2_sigilofpower'))) continue;
      const match = collectCleanItemLines(item).join('\n').match(/Grants Skill: Level (\d+) Sigil of Power/i);
      if (match) bestSigilEffLevel = Math.max(bestSigilEffLevel, Number(match[1]));
    }
    const swapSigilBonusCache = new Map<WeaponSetId, ModDB>();
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      const sourceWeaponSet = resolvePoe2SkillGroupSourceWeaponSet(grp, build.activeWeaponSet);
      const slotItem =
        grp.slot && build.equipped[grp.slot] ? build.items[build.equipped[grp.slot]!] : undefined;
      const groupSocketedRules = slotItem
        ? parseSocketedGemBonuses([...slotItem.implicits, ...slotItem.explicits])
        : [];
      let groupSupportLevelBonus = 0;
      const groupSupportTagBonus = new Map<string, number>();
      for (const sup of grp.gems) {
        if (!sup.enabled) continue;
        const supDef = getGemById('poe2', sup.gemId);
        if (!supDef || supDef.category !== 'support' || !supDef.compiledMods) continue;
        for (const cm of supDef.compiledMods) {
          if (cm.type !== 'BASE' || typeof cm.value !== 'number') continue;
          if (cm.name === 'SupportedGemLevel') {
            groupSupportLevelBonus += cm.value;
          } else if (cm.name.startsWith('SupportedGemLevel:')) {
            const reqTag = cm.name.slice('SupportedGemLevel:'.length).trim().toLowerCase();
            if (reqTag) {
              groupSupportTagBonus.set(reqTag, (groupSupportTagBonus.get(reqTag) ?? 0) + cm.value);
            }
          }
        }
      }
      for (const gm of grp.gems) {
        const gd = getGemById('poe2', gm.gemId);
        if (!gd || !hasEnabledEffect(gd, gm)) continue;
        if (gd && gd.name.en.trim().toLowerCase() === 'sigil of power') {
          let gemBonusDb = db;
          if (sourceWeaponSet !== build.activeWeaponSet) {
            let cached = swapSigilBonusCache.get(sourceWeaponSet);
            if (!cached) {
              cached = buildInactiveWeaponSetGemBonusDb(build, db, sourceWeaponSet);
              swapSigilBonusCache.set(sourceWeaponSet, cached);
            }
            gemBonusDb = cached;
          }
          const gemBon = resolveGemBonuses(gd, gemBonusDb, groupSocketedRules);
          const legacyBonus = Math.round(
            gemBonusDb.sum('BASE', ['AllSkillGemLevel', 'SpellSkillGemLevel']),
          );
          const tags = new Set(gd.tags.map((t) => t.toLowerCase()));
          let tagBonus = 0;
          for (const [reqTag, val] of groupSupportTagBonus.entries()) {
            if (tags.has(reqTag)) tagBonus += val;
          }
          const effLv = Math.min(
            40,
            Math.max(1, gm.level + gemBon.levelBonus + legacyBonus + groupSupportLevelBonus + tagBonus),
          );
          if (effLv > bestSigilEffLevel) bestSigilEffLevel = effLv;
        }
      }
    }
    if (bestSigilEffLevel > 0) {
      const sigilStages = resolveConfiguredSigilOfPowerStages(cfg.rawInputs) ?? 1;
      db.setMultiplier('SigilOfPowerStage', sigilStages);
      if (sigilStages > 0) {
        const effSigilLv = bestSigilEffLevel;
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
    // The stack input is an ExtraSkillMod. Only the active Aspect in the
    // aura pass may apply it. Other enemy web sources are independent.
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
  // 2. Apply Blasphemy's `-(50 - floor((lv - 1) / 2))%` less Curse Effect to PoE 2 curses socketed with Blasphemy.
  if (build.game === 'poe2') {
    const exposureSkillSources = new Map<string, Set<'Fire' | 'Cold' | 'Lightning'>>();
    const poe2CurseScalingBySource = new Map<string, { multiplier: number; baseMods: NonNullable<GemDefinition['compiledMods']>; relative?: boolean }>();
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      if (!isSlotActiveForWeaponSet(grp.slot, build.activeWeaponSet, build.game)) continue;
      if (grp.weaponSets && grp.weaponSets.length > 0 && !grp.weaponSets.includes(build.activeWeaponSet)) continue;
      const enabledDefs = grp.gems
        .filter((g) => g.enabled)
        .map((g) => ({ inst: g, def: getGemById('poe2', g.gemId) }))
        .filter((x): x is { inst: typeof grp.gems[number]; def: NonNullable<ReturnType<typeof getGemById>> } => Boolean(x.def));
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
                level: bLv, quality: blasphemyGem.def.qualityCompiledMods?.some(m => m.name === 'ReservationEfficiency') &&
                  !db.flag('GemlingQuality') ? 0 : blasphemyGem.inst.quality + bBonus.qualityBonus,
                curseEffectIncPct: db.sum('INC', 'CurseEffect', ModFlag.Spell, KeywordFlag.Curse) + customCurseEffect + Math.trunc(quality * 0.5) + groupExtraCurseInc,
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
      if (gd.grants?.some(g => g.vaal) ?? gn.startsWith('vaal ')) return true;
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

  // CalcPerform.lua builds WitherEffectStack from active skills and their linked supports.
  // A requested stack count alone does not grant the ability to inflict Withered.
  const canWither = () => {
    if (cfg.rawInputs?.conditionEnemyWithered || cfg.rawInputs?.buffUnholyMight || cfg.rawInputs?.minionbuffUnholyMight ||
        db.flag(['Condition:CanWither', 'CanWither', 'WitherOnHit', 'WitheredOnNearbyEnemies',
          'UnholyMight', 'Condition:UnholyMight', 'MinionUnholyMight']) ||
        db.flag('WitherOnHit', ModFlag.Melee) || db.sum('BASE', 'WitherOnHitChance') > 0 ||
        db.sum('BASE', 'MinionWitherOnHitChance', 0, KeywordFlag.Minion) > 0 ||
        db.getEvalContext().conditions.CanWither || auraMinionDb.flag(['Condition:CanWither', 'UnholyMight'])) return true;
    const { main } = getWeaponSlotsForSet(build.activeWeaponSet);
    const bridge = activeSquireBridge(build);
    return build.skills.some(group => {
      if (!isSkillGroupValidForActiveWeaponSet(build, group, allAllocatedNodeDefs, db)) return false;
      const slotItem = group.slot ? build.items[build.equipped[group.slot] ?? ''] : undefined;
      const gems = [...group.gems, ...siblingSupports(build, group, slotItem),
        ...(group.slot === main ? bridge.bridgedSupports : [])].flatMap(instance => {
        const gem = instance.enabled && getGemById('poe1', instance.gemId);
        return gem ? [{ gem, instance, enabled: true }] : [];
      });
      const sources = gems.filter(({ gem }) => gem.compiledMods?.some(mod =>
        mod.name === 'Condition:CanWither' || mod.name === 'CanWither') ||
        ['poe1_wither', 'poe1_witheringstep'].includes(gem.id));
      if (!sources.length) return false;
      if (sources.some(({ gem }) => gem.category === 'active')) return true;
      return gems.some(({ gem, instance }) => gem.category === 'active' &&
        resolveCompatibleSupports(gem, sources, { activeInstance: instance }).compatible.length > 0);
    });
  };
  if (build.game === 'poe1') {
    if (cfg.rawInputs?.conditionLowMana) db.setCondition('LowMana', true);
    if (cfg.rawInputs?.conditionBlockedRecently) db.setCondition('BlockedRecently', true);
    if (cfg.rawInputs?.conditionCursed) db.setCondition('Cursed', true);
    if (db.flag('MaxBlockIfNotBlockedRecently')) {
      const cap = db.override('BlockChanceMax') ?? ruleset.maxBlockChance + db.sum('BASE', 'BlockChanceMax');
      const current = db.sum('BASE', 'BlockChance');
      const mod = db.rawMods('MaxBlockIfNotBlockedRecently')[0]!;
      db.addMod({ name: 'BlockChance', type: 'BASE', value: Math.max(0, cap - current),
        flags: 0, keywordFlags: 0, source: mod.source, sourceId: mod.sourceId });
    }
  }
  const configForEffects = build.game === 'poe1' && CONFIG_FIELDS.poe1.witheredStacks.resolve(cfg).value > 0 &&
    !canWither() ? { ...cfg, witheredStacks: 0, rawInputs: { ...cfg.rawInputs, multiplierWitheredStackCount: 0 } } : cfg;

  // 5. Build Configuration (Charges, Onslaught, Custom Mods)
  let { attackShrines, usingTwoHanded, maxPower, maxFrenzy, maxEndurance, activePower, effEnemyDist } = primeSetupConfig({
    build, cfg: configForEffects, db, flaskEval,
    allAllocatedNodeDefs, auraEnemyDb, attackAuraMain, mainWeaponResolved,
    auraEval, bodyArmourEquipped, bodyArmourHasLifeMod, mainFitsOneHand,
    activeWeapons, usingShield, focusLocalEs, initialMainGroup,
    isDualWielding, nonFlaskEquippedForUniques, shieldLocalArmour, shieldLocalEvasion,
    socketColorTotals, totalSocketFilledCount, allJewelItems, bodyArmourFilledRunes,
    socketColorBySlot, influenceCounts, equippedItems, shieldBaseBlock,
    bodyLocalEs, bodyLocalEvasion, bodyLocalArmour, helmetLocalEs,
    helmetLocalArmour, helmetLocalEvasion, glovesLocalArmour, glovesLocalEvasion,
    glovesLocalEs, bootsLocalArmour, bootsLocalEvasion, bootsLocalEs,
    shieldLocalEs, slotAttrReqs, charmEval, corruptedEquippedCount,
    tree, uniqueGearResult,
  });
  if (build.game === 'poe1' && (cfg.rawInputs?.conditionOnlyMinion || attackAuraSkills.some(group =>
    group.enabled && group.gems.some(gem => gem.enabled && (gem.gemId === 'poe1_supportcompanionship' ||
      gem.gemId === 'poe1_supportdivinesentinel'))))) {
    const minionCounts = new Map<string, number>();
    const playerBuffs = new Map<string, { gem: GemDefinition; level: number }>();
    for (const group of attackAuraSkills) {
      if (!group.enabled || (group.weaponSets?.length && !group.weaponSets.includes(build.activeWeaponSet)) ||
          !isSlotActiveForWeaponSet(group.slot, build.activeWeaponSet, build.game)) continue;
      const minionGems = group.gems.flatMap(gem => {
        const def = getGemById('poe1', gem.gemId);
        if (!def || !hasEnabledEffect(def, gem)) return [];
        return def && (def.minionBase || def.skillTypes?.includes('CreatesMinion')) ? [{ gem, def }] : [];
      });
      if (minionGems.length === 0) continue;
      const item = group.slot ? build.items[build.equipped[group.slot] ?? ''] : undefined;
      const socketed = item ? parseSocketedGemBonuses([...item.implicits, ...item.explicits]) : [];
      for (const linked of group.gems) {
        if (!linked.enabled || !['poe1_supportcompanionship', 'poe1_supportdivinesentinel'].includes(linked.gemId)) continue;
        const support = getGemById('poe1', linked.gemId);
        if (!support || !minionGems.some(({ def }) => canSupportActiveSkill(support, def))) continue;
        const level = linked.level + resolveGemBonuses(support, db, socketed).levelBonus;
        if (level > (playerBuffs.get(support.id)?.level ?? 0)) playerBuffs.set(support.id, { gem: support, level });
      }
      for (const { gem, def } of minionGems) {
        const stat = def.minionBase?.limitStat;
        const key = stat ?? def.id;
        const bonus = resolveGemBonuses(def, db, socketed);
        const level = Math.max(1, Math.min(40, gem.level + bonus.levelBonus));
        const mods = resolveGemLevelEntry(def, level)?.compiledMods ?? def.compiledMods ?? [];
        const gemLimit = Number(mods.find(mod => mod.name === stat && mod.type === 'BASE')?.value ?? def.minionBase?.baseLimit ?? 1);
        const qualityLimit = Number(def.qualityCompiledMods?.find(mod => mod.name === stat && mod.type === 'BASE')?.value ?? 0) *
          (gem.quality + bonus.qualityBonus);
        const count = stat ? db.override(stat) ?? Math.max(0, Math.floor(gemLimit + qualityLimit + db.calcStat(stat).total)) : 1;
        minionCounts.set(key, Math.max(count, minionCounts.get(key) ?? 0));
      }
    }
    const total = [...minionCounts.values()].reduce((sum, count) => sum + count, 0);
    const configured = Number(cfg.rawInputs?.multiplierSummonedMinion ?? 0);
    const only = Boolean(cfg.rawInputs?.conditionOnlyMinion) || (configured > 0 ? configured : total) === 1;
    db.setCondition('OnlyMinion', only);
    auraMinionDb.setCondition('OnlyMinion', only);
    for (const { gem, level } of playerBuffs.values()) {
      const mods = resolveGemLevelEntry(gem, level)?.compiledMods ?? gem.compiledMods ?? [];
      injectCompiledGemMods(db, auraEnemyDb, auraMinionDb, mods.filter(mod => mod.target === 'player'),
        `Support Buff: ${gem.name.en}`, { game: 'poe1' });
    }
  }

  if (preUniqueRes.crystallisedOmniscienceActive) {
    resolveCrystallisedOmniscience(db, preUniqueRes, {
      str: classDef.baseStr,
      dex: classDef.baseDex,
      int: classDef.baseInt,
    });
    evaluateAttributesTwoPass(db);
  }

  // Upstream PoB 1 CalcSetup.lua:90 & CalcPerform.lua:873-883: self-Blind (`You are Blind` / `conditionBlinded`)
  // sets `Condition:Blinded` and applies `-20% MORE` Accuracy & Evasion (scaled by `BlindEffect` / `BuffEffectOnSelf`).
  if (cfg.rawInputs?.conditionLeeching === true ||
      (cfg.rawInputs?.conditionLeechingLife === true && cfg.rawInputs.conditionLeeching !== false)) {
    db.setCondition('Leeching', true);
    if (cfg.rawInputs?.conditionLeechingLife === true) {
      db.setCondition('LeechingLife', true);
    }
  }
  const cannotBeBlinded =
    db.flag(['CannotBeBlinded', 'Condition:CannotBeBlinded', 'BlindImmune']) ||
    cfg.rawInputs?.conditionCannotBeBlinded === true;
  if (cannotBeBlinded) {
    db.setCondition('CannotBeBlinded', true);
  } else if (
    cfg.rawInputs?.conditionBlinded === true ||
    db.flag('Blind') ||
    db.flag('Condition:Blinded') ||
    Boolean(db.getEvalContext().conditions.Blinded)
  ) {
    db.setCondition('Blinded', true);
    if (!db.flag('UnaffectedByBlind')) {
      let blindEffect = 1 + db.sum('INC', ['BlindEffect', 'BuffEffectOnSelf']) / 100;
      const blindOverride = db.override('BlindEffect');
      if (blindOverride !== null) {
        blindEffect = Math.min(blindOverride / 100, blindEffect);
      }
      const reversed = db.flag(['BlindEffectReversed', 'ReverseBlindEffect']);
      const penalty = Math.floor((reversed ? 20 : -20) * blindEffect);
      db.addMod({ name: 'Accuracy', type: 'MORE', value: penalty, flags: 0, keywordFlags: 0, source: 'Blind' });
      db.addMod({ name: 'Evasion', type: 'MORE', value: penalty, flags: 0, keywordFlags: 0, source: 'Blind' });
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
    allyPresence,
  };
}

/**
 * Authoritative PoE 2 `AffinityItem<tag>` equipment counter shared between the calculation engine
 * and UI previews (Jewel Workshop / ItemsTab), guaranteeing 100% slot-eligibility parity across
 * semantic Prospero's Coin unlocks, retired two-handed bows/off-hands, Bringer of Rain, Dance with Death,
 * Giant's Blood / Zarokh's Gift, Kalandra's Touch, Necromantic Talisman, and active Weapon Sets.
 */
interface Poe2AffinityTagCountCacheEntry {
  items: Build['items'];
  tree: Build['tree'];
  allocated: Build['tree']['allocatedNodeIds'];
  socketedJewels: Build['tree']['socketedJewels'];
  weaponSet: number;
  ascendancyId: Build['ascendancyId'];
  config: Build['config'];
  equippedSig: string;
  counts: Record<string, number>;
}
const poe2AffinityTagCountCache = new WeakMap<Build['equipped'], Poe2AffinityTagCountCacheEntry>();

export function countBuildEquippedPoe2AffinityTags(build: Build): Record<string, number> {
  if (build.game !== 'poe2') return {};
  const equippedEntriesRaw = Object.entries(build.equipped);
  if (!equippedEntriesRaw.some(([, id]) => Boolean(id && build.items[id]))) return {};
  const weaponSet = build.activeWeaponSet ?? 1;
  const equippedSig = equippedEntriesRaw.map(([s, id]) => `${s}=${id ?? ''}`).join('|');
  const cached = poe2AffinityTagCountCache.get(build.equipped);
  if (
    cached &&
    cached.items === build.items &&
    cached.tree === build.tree &&
    cached.allocated === build.tree.allocatedNodeIds &&
    cached.socketedJewels === build.tree.socketedJewels &&
    cached.weaponSet === weaponSet &&
    cached.ascendancyId === build.ascendancyId &&
    cached.config === build.config &&
    cached.equippedSig === equippedSig
  ) {
    return { ...cached.counts };
  }
  const normalizedBuild: Build = build.activeWeaponSet ? build : { ...build, activeWeaponSet: 1 };
  let result: Record<string, number>;
  try {
    const { multipliers } = runCalcSetup(normalizedBuild).db.getEvalContext();
    const counts: Record<string, number> = {};
    for (const [key, value] of Object.entries(multipliers)) {
      if (key.startsWith('AffinityItem') && typeof value === 'number' && value > 0) {
        counts[key.slice('AffinityItem'.length)] = value;
      }
    }
    result = counts;
  } catch {
    const counts = new Map<string, number>();
    const equippedEntries = getActiveEquippedItems(normalizedBuild);
    const equippedRecord = normalizedBuild.equipped as Record<string, string | undefined>;
    for (const slot of ['Arm 1', 'Arm 2', 'Leg 1', 'Leg 2', 'Arm', 'Leg'] as const) {
      const limbItem = normalizedBuild.items[equippedRecord[slot] ?? ''];
      if (limbItem && !equippedEntries.some(entry => entry.slot === slot)) {
        equippedEntries.push({ slot: slot as EquipmentSlotId, item: limbItem });
      }
    }
    for (const { slot, item: rawItem } of equippedEntries) {
      if (slot.startsWith('Flask ') || slot.startsWith('Charm ') || slot.includes('Jewel')) continue;
      let item: Item | undefined = rawItem;
      if ((slot === 'Ring 1' || slot === 'Ring 2') && isKalandrasTouch(rawItem, 'poe2')) {
        const oppositeId = normalizedBuild.equipped[slot === 'Ring 1' ? 'Ring 2' : 'Ring 1'];
        item = oppositeId ? normalizedBuild.items[oppositeId] : undefined;
        if (!item || isKalandrasTouch(item, 'poe2')) continue;
      }
      for (const tag of getEquippedPoe2AffinityTags(item)) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    result = Object.fromEntries(counts);
  }
  poe2AffinityTagCountCache.set(build.equipped, {
    items: build.items,
    tree: build.tree,
    allocated: build.tree.allocatedNodeIds,
    socketedJewels: build.tree.socketedJewels,
    weaponSet,
    ascendancyId: build.ascendancyId,
    config: build.config,
    equippedSig,
    counts: result,
  });
  return { ...result };
}

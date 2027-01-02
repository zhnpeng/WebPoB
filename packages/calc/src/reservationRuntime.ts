import { poe1CostMultiplier, precisionManaReservation, spiderWebStacks as resolveSpiderWebStacks } from './poe1/gemTagProducersPoe1.js';
import { canSupportActiveSkill } from './supportCompatibility.js';
import { activeGrants, grantSourceId, identifyGrantLine } from './grantedEffects.js';
import { applyItemCurse } from './poe2/itemCurses.js';
/** Ordered aura, curse and Watcher's Eye application and reservation accounting. */
import {
  getBaseWeaponSlotName,
  isSlotActiveForWeaponSet,
  KeywordFlag,
  ModFlag,
  type Mod,
  type CompiledGemMod,
  type EquipmentSlotId,
} from '@webpob/core';
import {
  findSpectreCompanionEntry,
  getRuleset,
  resolveGemFromPobRef,
  resolvePoe1SpectreTailKey,
} from '@webpob/data';
import { injectCompiledGemMods, isReaperMinionPenalty } from './actorBusRuntime.js';
import {
  buildInactiveWeaponSetBannerEffectSnapshot,
  collectModsFromDb,
  computeReservationAmounts,
  hasSocketedNoReservation,
  inspectSlotItemAuraModifiers,
  parseWatchersEyeCondition,
  parseWatchersEyeEffectLine,
  prepareAuraAndBuffs,
  publishGrantedAura,
  resolveAuraLevelCompiledMods,
  resolveAuraLevelStats,
  resolveAuraQuality,
  queryBannerAuraEffectPct,
  resolveAuraSkillSpecificEffectPct,
  selectBestPoe2BannerCandidate,
  stripSupportSuffix,
  WATCHERS_EYE_AURA_BY_LOWER,
  type AuraAndWatchersEyeContext,
  type AuraAndWatchersEyeResult,
  type AuraReservationEntry,
  type CandidateAura,
  type EvaluatedAuraEntry,
  type InactiveBannerEffectSnapshot,
  type WatchersEyeEvaluatedLine,
} from './auraAndBuffRuntime.js';
import { calcActionSpeedMod, resolveGemLevelEntry } from './calcSharedHelpers.js';
import { isPoe2BannerActive } from './poe2/bannerSupports.js';
import { isSingleLevelSkill, parseSocketedGemBonuses, resolveGemBonuses } from './gemBonus.js';
import { ModDB } from './modDb.js';
import { parseModLines } from './modParser.js';
import { applyPoe1PlayerResistancesToMinions, poe1GolemType, poe1MonsterSpellDamage, reconcilePoe1StrongestScorch } from './poe1/poe1MinionRuntime.js';
import { collectCleanItemLines, hasStatSource, mkMod, scaleNumericMods } from './reservationHelpers.js';
import { evaluateSpiritReservations } from './poe2/spiritReservation.js';
import { primePoe1GolemCounts } from './setupConfigAndCharges.js';

const RECEIVED_BUFF_EFFECT = ['BuffEffect', 'BuffEffectOnSelf'];

function truncateReservationMultiplier(multiplier: number): number {
  return Math.floor(multiplier * 10000 + 1e-9) / 10000;
}

function enemyCurseMods(mods: readonly CompiledGemMod[], enemyDb: ModDB): CompiledGemMod[] {
  const enemyMods = mods.filter((mod) => mod.target === 'enemy');
  if (!enemyDb.getEvalContext().conditions.LowLife) return enemyMods;
  return enemyMods.map((mod) => {
    const tags = mod.tags?.filter((tag) => !(tag.type === 'Condition' && tag.var === 'LowLife' && !tag.neg));
    return tags?.length === mod.tags?.length ? mod : { ...mod, tags: tags?.length ? tags : undefined };
  });
}

/**
 * Resolves all active Auras, Curses/Marks, Persistent Buffs, `Generosity` / `Awakened Generosity`,
 * `The Hand of Phrecia`, `Eternal/Divine/Guardian's Blessing`, `Arrogance`, `Prism Guardian`,
 * `Blood Magic` life reservations, and `Watcher's Eye` conditional lines.
 *
 * - Generosity-supported non-curse auras reserve normally and grant scaled stats to eligible allies.
 * - The Hand of Phrecia's link restriction treats a linked minion as an eligible recipient.
 * - `Watcher's Eye` lines activate ONLY when their required aura is active AND affecting the player.
 */
export function evaluateAurasAndWatchersEye(ctx: AuraAndWatchersEyeContext): AuraAndWatchersEyeResult {
  if (ctx.build.game === 'poe1') primePoe1GolemCounts(ctx.build, ctx.playerDb);
  const prepared = prepareAuraAndBuffs(ctx);
  const {
    build,
    playerDb,
    minionDb,
    enemyDb,
    lookupGem,
    equipped,
    auraRestrict,
    globalBloodMagic,
    supremeEgo,
    jewelsToScan,
    perSkillEffectPct,
    perSkillEffectScannedSources,
    perSkillResEffPct,
    perSkillResEffScannedSources,
    sublimeOnlyAuraLower,
    curseOnHitEntries,
    itemExposureBase,
    baseAuraEffectPct,
    selfOnlyAuraEffectPct,
    globalManaResEff,
    globalLifeResEff,
    baseCurseEffectPct,
    baseMarkEffectPct,
    hasCombustionGroup,
    nonSkitterBonechillFound,
    nonSkitterBonechillHasChillingArea,
    nonSkitterBonechillLevel,
    nonSkitterBonechillAilmentInc,
    mainGroupHasMaim,
    secondaryGroupMaimBonus,
    hasFeedingFrenzyMinionGroup,
    skillExposureBase,
    activePacts,
    mainGroupIndex,
    allCandidates, reservationOnly,
    maxMana,
    maxLife,
  } = prepared;
  const linkedToMinion = build.game === 'poe1' && build.config.rawInputs?.linkedToMinion === true;
  const aurasOnlyAffectYouAndLinked = auraRestrict.onlyYouAndLinked ||
    (build.game === 'poe1' && playerDb.flag('SelfAurasAffectYouAndLinkedTarget'));
  let { skitterbotAppliedBonechill } = prepared;
  const activeAurasAffectingPlayer = new Set<string>();
  const activeAurasAffectingMinions = new Set<string>();
  const activeAurasAll = new Set<string>();
  const auras: EvaluatedAuraEntry[] = [];
  const manaReservations: AuraReservationEntry[] = [];
  const lifeReservations: AuraReservationEntry[] = [];
  let totalManaReservedPct = 0;
  let totalManaReservedFlat = 0;
  let totalLifeReservedPct = 0;
  let totalLifeReservedFlat = 0;
  let totalSpiritReserved = 0;

  let appliedHexCount = 0;
  let appliedMarkCount = 0;
  const appliedCurseNamesLower = new Set<string>();
  const globalReservationInc = (reservesLife: boolean) => build.game === 'poe1'
    ? playerDb.sum('INC', ['Reserved', reservesLife ? 'LifeReserved' : 'ManaReserved']) : 0;
  const hexproofBlocks = () => (enemyDb.flag(['Hexproof', 'Condition:Hexproof']) || enemyDb.getEvalContext().conditions.Hexproof) &&
    !playerDb.flag(['CursesIgnoreHexproof', 'HexesCanAffectHexproofEnemies', 'IgnoreHexproof'], ModFlag.Spell, KeywordFlag.Curse);
  const curseMore = (name: string, isMark: boolean) =>
    (isMark ? 1 : playerDb.more('HexCurseEffect')) *
    playerDb.more('CurseEffect', ModFlag.Spell, KeywordFlag.Curse) *
    playerDb.more(`CurseEffect:${name}`) * enemyDb.more('CurseEffectOnSelf');

  // Upstream PoB Data.lua:328-355 & CalcPerform.lua:601-631 exact curse priority (higher wins).
  const CURSE_BASE_PRIORITY: Record<string, number> = {
    'temporal chains': 1,
    enfeeble: 2,
    vulnerability: 3,
    'elemental weakness': 4,
    flammability: 5,
    frostbite: 6,
    conductivity: 7,
    despair: 8,
    punishment: 9,
    "warlord's mark": 10,
    "assassin's mark": 11,
    "sniper's mark": 12,
    "poacher's mark": 13,
  };
  const CURSE_SLOT_PRIORITY: Record<string, number> = {
    'Weapon 1': 1000,
    Amulet: 2000,
    Helmet: 3000,
    'Weapon 2': 4000,
    'Body Armour': 5000,
    Gloves: 6000,
    Boots: 7000,
    'Ring 1': 8000,
    'Ring 2': 9000,
    'Ring 3': 10000,
  };
  const determineCursePriority = (cand: CandidateAura): number => {
    const nm = cand.def.name.en.trim().toLowerCase();
    const basePrio = CURSE_BASE_PRIORITY[nm] ?? 0;
    const socketPrio = (build.game === 'poe2' && nm === 'pounce' ? 1 : cand.socketIndex) * 100;
    const cleanSlot = (cand.slotName ?? '').replace(/ \(Swap\)$/i, '');
    const slotPrio = CURSE_SLOT_PRIORITY[cleanSlot] ?? 0;
    const sourcePrio = cand.isAuraCurse ? 20000 : 0;
    return basePrio + socketPrio + slotPrio + sourcePrio;
  };
  const rawNonCurseCandidates = allCandidates.filter((c) => !c.isCurseOrMark);
  // Deduplicate Sigil of Power candidates (e.g. Chiming Staff item-granted + gem slot in PoE 2):
  // keep only the single highest-level Sigil of Power so its MORE Spell Damage is never double-counted.
  let bestSigilIdx = -1;
  let bestSigilLv = -1;
  for (let i = 0; i < rawNonCurseCandidates.length; i++) {
    const c = rawNonCurseCandidates[i]!;
    if (c.def.name.en.trim().toLowerCase() === 'sigil of power') {
      if (c.effLevel > bestSigilLv) {
        bestSigilLv = c.effLevel;
        bestSigilIdx = i;
      }
    }
  }
  const nonCurseCandidates = rawNonCurseCandidates.filter(
    (c, idx) => c.def.name.en.trim().toLowerCase() !== 'sigil of power' || idx === bestSigilIdx,
  );
  const curseCandidates = allCandidates
    .filter((c) => c.isCurseOrMark)
    .sort((a, b) => determineCursePriority(b) - determineCursePriority(a));

  let curseLimit = 1;

  let remainingStormblastEffect = 150;
  const evaluateCandidate = (rawCand: CandidateAura) => {
    let cand = rawCand;
    let precomputedLiveBannerSnap: InactiveBannerEffectSnapshot | undefined;
    if (build.game === 'poe2' && rawCand.poe2BannerAlternates && rawCand.poe2BannerAlternates.length > 1) {
      const selected = selectBestPoe2BannerCandidate(
        rawCand.poe2BannerAlternates,
        build,
        playerDb,
        baseAuraEffectPct,
        selfOnlyAuraEffectPct,
        perSkillEffectPct,
        perSkillEffectScannedSources,
      );
      cand = selected.best;
      precomputedLiveBannerSnap = selected.liveBannerSnap;
    }
    const {
      def,
      gemInst,
      effLevel,
      effQuality,
      isAura: candidateIsAura,
      isCurseOrMark,
      isMark,
      isHerald,
      isGolemBuff,
      isEnemyOnlyAura,
    } = cand;
    const lowerAuraName = def.name.en.trim().toLowerCase();
    const golemType = isGolemBuff ? poe1GolemType(lowerAuraName) : undefined;
    const grantsGolemBuff = Boolean(golemType) &&
      (!lowerAuraName.includes(' of ') || lowerAuraName === 'summon stone golem of safeguarding');
    const isBannerAura = lowerAuraName === 'war banner' || lowerAuraName === 'dread banner' ||
      lowerAuraName === 'defiance banner' || Boolean(def.skillTypes?.includes('Banner'));
    // PoE 2 War Banner is also collected as a global buff because its mods target the player.
    const isAura = candidateIsAura || isBannerAura;
    const isPoe2Banner = build.game === 'poe2' && isBannerAura;
    const bannerActive = isPoe2Banner && (
      cand.inactiveBannerEffect
        ? Boolean(build.config.rawInputs?.bannerPlanted === true || playerDb.getEvalContext().conditions.BannerPlanted)
        : isPoe2BannerActive(
            cand.enduringLegacyAuraMore, build.config.rawInputs?.bannerPlanted, playerDb.getEvalContext().conditions.BannerPlanted,
          )
    );
    const isStormblastMine = build.game === 'poe1' && lowerAuraName === 'stormblast mine';
    const critMine = build.game === 'poe1' && def.skillTypes?.includes('RemoteMined') &&
      def.compiledMods?.some(mod => mod.name === 'SelfCritChance');
    const mineCount = isStormblastMine || critMine ? Math.max(0, gemInst.mineCount ?? 0) : 1;

    // Sublime Vision: Aura Skills other than <X> are Disabled (applies strictly to gems with the `aura` tag,
    // never disabling Arctic Armour / Tempest Shield / Petrified Blood / Heralds / Aspects / Stances,
    // and permitting Vaal <X> alongside base <X>).
    const gemHasAuraTag = def.tags.some((t) => t.toLowerCase() === 'aura');
    if (
      sublimeOnlyAuraLower &&
      gemHasAuraTag &&
      !isCurseOrMark &&
      !isHerald &&
      lowerAuraName !== sublimeOnlyAuraLower &&
      lowerAuraName !== `vaal ${sublimeOnlyAuraLower}`
    ) {
      return;
    }

    if (isCurseOrMark && !cand.reservationOnly) {
      const lowerCurseMark = lowerAuraName;
      if (build.game === 'poe1' && !isMark && hexproofBlocks()) return;
      // PoE 2 Freezing Mark / Voltaic Mark grant a 10s player buff on activation; Pounce (Predator's Mark) stacks with utility marks
      const isPoe2SecondaryMarkBuff =
        build.game === 'poe2' &&
        (lowerCurseMark === 'freezing mark' ||
          lowerCurseMark === 'voltaic mark' ||
          lowerCurseMark === 'pounce');
      if (build.game === 'poe1' && !cand.ignoresCurseLimit && appliedHexCount + appliedMarkCount >= curseLimit) return;
      if (appliedCurseNamesLower.has(lowerCurseMark) && build.game === 'poe1') return;
      if (isMark) {
        if (appliedMarkCount >= 1 && !isPoe2SecondaryMarkBuff) return;
        if (!isPoe2SecondaryMarkBuff) appliedMarkCount++;
      } else if (!cand.ignoresCurseLimit) {
        if (appliedHexCount >= curseLimit) return;
        appliedHexCount++;
      }
      appliedCurseNamesLower.add(lowerCurseMark);
      if (build.game === 'poe2' && lowerCurseMark === 'pounce') {
        const pouncePriority = determineCursePriority(cand);
        if (curseCandidates.some((other) => other.isMark && determineCursePriority(other) > pouncePriority)) return;
        const capVal = 45 + Math.floor(Math.max(0, effQuality) * 0.75);
        const perVal = 3 + Math.trunc(Math.max(0, effQuality) * 0.05);
        // Upstream PoB 2 CalcPerform.lua:1352-1356 (`Multiplier:MinionPresenceCount`):
        // Sum active minion limits across enabled non-Pounce minion skills (`WolfLimit` on Pounce itself is 0).
        let rawMinions: number;
        if (typeof build.config.rawInputs?.multiplierMinionsInPresence === 'number') {
          rawMinions = build.config.rawInputs.multiplierMinionsInPresence;
        } else if (typeof build.config.rawInputs?.multiplierSummonedMinion === 'number') {
          rawMinions = build.config.rawInputs.multiplierSummonedMinion;
        } else {
          const limitByKind = new Map<string, number>();
          // Shared companion groups can include the same grant as a local
          // group. Give a limit-bearing grant one owner in both passes.
          const seen = new Set<string>();
          const recordHyenas = (groupId: string, gm: typeof gemInst, gd: typeof def) => {
            if (!gd.compiledMods?.some(mod => mod.name === 'HyenaLimit')) return false;
            const primary = activeGrants(gd, gm).find(grant => grant.origin === 'primary');
            if (!primary) return true;
            const key = JSON.stringify([groupId, primary.effectId, grantSourceId(gm, primary.slot)]);
            if (seen.has(key)) return true;
            seen.add(key);
            const level = gm.level + (gm.fromItem && isSingleLevelSkill(gd) ? 0 : resolveGemBonuses(gd, playerDb, []).levelBonus);
            const mods = resolveGemLevelEntry(gd, level)?.compiledMods ?? gd.compiledMods;
            const limit = mods.find(mod => mod.name === 'HyenaLimit');
            if (typeof limit?.value === 'number') {
              limitByKind.set('hyena', Math.max(limitByKind.get('hyena') ?? 0, limit.value));
            }
            return true;
          };
          for (const grp of build.skills) {
            if (!grp.enabled) continue;
            if (grp.weaponSets && grp.weaponSets.length > 0 && !grp.weaponSets.includes(build.activeWeaponSet)) {
              continue;
            }
            for (const gm of grp.gems) {
              if (!gm.enabled) continue;
              const gd = lookupGem('poe2', gm.gemId);
              if (!gd) continue;
              const gn = gd.name.en.trim().toLowerCase();
              if (recordHyenas(grp.id, gm, gd)) continue;
              if (gn === 'pounce' || gn === 'summon wolf') continue;
              if (gn.includes('living lightning')) {
                limitByKind.set('living_lightning', Math.max(limitByKind.get('living_lightning') ?? 0, gn.endsWith(' ii') ? 8 : 5));
              } else if (gn.includes('wolf pack')) {
                limitByKind.set('wolf_pack', Math.max(limitByKind.get('wolf_pack') ?? 0, 4));
              } else if (gn.includes('ancestral spirits')) {
                limitByKind.set('ancestral_spirits', Math.max(limitByKind.get('ancestral_spirits') ?? 0, 2));
              } else if (gn.includes('raging spirits')) {
                limitByKind.set('srs', Math.max(limitByKind.get('srs') ?? 0, 10));
              } else if (gn.includes('unearth')) {
                limitByKind.set('unearth', Math.max(limitByKind.get('unearth') ?? 0, 12));
              } else if (gn.includes('raise zombie')) {
                limitByKind.set('zombie', Math.max(limitByKind.get('zombie') ?? 0, 6));
              } else if (
                gn.includes('skeletal') ||
                gn.includes('skeleton') ||
                gn.includes('spectre') ||
                gn.includes('arsonist') ||
                gn.includes('sniper') ||
                gn.includes('reaver') ||
                gn.includes('brute') ||
                gn.includes('cleric') ||
                gn.includes('frost mage') ||
                gn.includes('storm mage')
              ) {
                const cnt = typeof gm.count === 'number' && gm.count > 0 ? gm.count : 4;
                limitByKind.set(gn, Math.max(limitByKind.get(gn) ?? 0, cnt));
              } else if (
                gn.includes('companion') ||
                gn.includes('tame beast') ||
                gn.includes('rhoa mount') ||
                gd.tags.some((t) => t.toLowerCase() === 'companion')
              ) {
                limitByKind.set('companion', Math.max(limitByKind.get('companion') ?? 0, 1));
              }
            }
          }
          // A shared companion can supply presence across the selected weapon set.
          for (const grp of ctx.companionPresenceGroups ?? []) {
            if (!grp.enabled || (grp.weaponSets?.length && !grp.weaponSets.includes(build.activeWeaponSet))) continue;
            for (const gm of grp.gems) {
              if (!gm.enabled) continue;
              const gd = lookupGem('poe2', gm.gemId);
              if (gd) recordHyenas(grp.id, gm, gd);
            }
          }
          rawMinions = 0;
          for (const v of limitByKind.values()) rawMinions += v;
        }
        const markEffInc =
          baseMarkEffectPct + cand.groupCurseEffectInc + playerDb.sum('INC', 'MarkEffect');
        const markEffect = Math.max(0, 1 + markEffInc / 100);
        const scaledPredTaken = Math.min(Math.round(capVal * markEffect), rawMinions * Math.round(perVal * markEffect));
        if (scaledPredTaken > 0) {
          enemyDb.addMod({
            name: 'DamageTaken',
            type: 'INC',
            value: scaledPredTaken,
            flags: 0,
            keywordFlags: 0,
            source: `Predator's Mark (Pounce Q${effQuality})`,
          });
        }
        enemyDb.setCondition('Marked', true);
        playerDb.setCondition('EnemyMarked', true);
        return;
      }
      if (!isMark || build.game === 'poe1') {
        enemyDb.setCondition('Cursed', true);
        playerDb.setCondition('EnemyCursed', true);
      }
      if (isMark) {
        enemyDb.setCondition('Marked', true);
        playerDb.setCondition('EnemyMarked', true);
      }
    }
    const baseAuraNameLower = lowerAuraName.replace(/^vaal\s+/, '');
    const dbSkillSpecificResEffPct = (() => {
      const targetLower = new Set(
        baseAuraNameLower !== lowerAuraName
          ? [lowerAuraName, baseAuraNameLower]
          : [lowerAuraName],
      );
      let sum = 0;
      const collectStat = (statName: string, skillKeyLower: string) => {
        const res = playerDb.calcStat(statName);
        for (const s of res.sources) {
          if (s.type !== 'INC' || typeof s.value !== 'number') continue;
          const normSrc = s.source.replace(/\s*\[Implicit\]$/i, '');
          if (perSkillResEffScannedSources.has(`${skillKeyLower}|${normSrc}`)) continue;
          sum += s.value;
        }
      };
      for (const k of targetLower) {
        collectStat(`SkillManaReservationEfficiency:${k}`, k);
      }
      for (const [statName] of playerDb.entriesByPrefix('ManaReservationEfficiency:')) {
        const suffixLower = statName.slice('ManaReservationEfficiency:'.length).trim().toLowerCase();
        if (targetLower.has(suffixLower)) {
          collectStat(statName, suffixLower);
        }
      }
      return sum;
    })();
    const skillSpecificResEffPct =
      (perSkillResEffPct.get(lowerAuraName) ?? 0) +
      (baseAuraNameLower !== lowerAuraName ? (perSkillResEffPct.get(baseAuraNameLower) ?? 0) : 0) +
      dbSkillSpecificResEffPct;
    const skillSpecificResIncPct =
      playerDb.sum('INC', `SkillReservationInc:${lowerAuraName}`) +
      (baseAuraNameLower !== lowerAuraName
        ? playerDb.sum('INC', `SkillReservationInc:${baseAuraNameLower}`)
        : 0);

    // Reservation calculation (Generosity & The Hand of Phrecia STILL reserve Mana/Life!)
    // Legacy synthesized aura definitions can carry a default 35% charge.
    // For Vaal pairs only the effect with an actual upstream cost reserves.
    const ownsCost = !cand.grant?.baseEffectId || cand.grant.reservationRef === cand.grant.effectId;
    const inferredAura = build.game === 'poe1' && def.manaReservationPct === 35 &&
      def.skillTypes?.length && !def.skillTypes.includes('HasReservation');
    const basePct = ownsCost && !inferredAura ? def.manaReservationPct ?? 0 : 0;
    const flat = build.game === 'poe1' && def.id === 'poe1_precision'
      ? precisionManaReservation[effLevel - 1] ?? def.manaReservationFlat : def.manaReservationFlat;
    const baseFlat = ownsCost ? (flat ?? 0) * mineCount : 0;
    const hasManaOrLifeRes = basePct > 0 || baseFlat > 0;
    const zeroedByBlessing = isAura && cand.groupHasBlessing;

    let reservesPool: 'Mana' | 'Life' | 'None' = 'None';
    let reservationMult = 1;
    let effectiveReservedPctForSupremeEgo = 0;

    if (hasManaOrLifeRes) {
      if (zeroedByBlessing) {
        reservesPool = 'None';
        reservationMult = 0;
        manaReservations.push({
          sourceId: cand.sourceId,
          gemId: def.id,
          gemName: def.name.en,
          pool: 'Mana',
          basePct,
          baseFlat,
          multiplier: 0,
          localEfficiencyPct: cand.localResEffPct + skillSpecificResEffPct,
          effectivePct: 0,
          effectiveFlat: 0,
          zeroedByBlessing: true,
          blessingName: cand.blessingName,
        });
      } else {
        const reservesLife =
          cand.groupHasArrogance || cand.groupHasPrismGuardian || globalBloodMagic;
        reservesPool = reservesLife ? 'Life' : 'Mana';
        reservationMult =
          cand.enlightenMult *
          (cand.groupHasArrogance ? cand.arroganceResMult : 1) *
          (supremeEgo && isAura ? 1.4 : 1);
        if (build.game === 'poe1') {
          const free = !def.skillTypes?.includes('Blessing') && playerDb.flag(
            [`NoReservation:${lowerAuraName}`, `NoReservation:${baseAuraNameLower}`]);
          reservationMult = cand.zeroSocketedReservation || free ? 0 : truncateReservationMultiplier(reservationMult);
        }

        const totalEff =
          (reservesLife ? globalLifeResEff : globalManaResEff) +
          cand.localResEffPct +
          skillSpecificResEffPct;
        const reservationIncPct = skillSpecificResIncPct + globalReservationInc(reservesLife);
        const { effectivePct, effectiveFlat } = computeReservationAmounts(
          basePct,
          baseFlat,
          reservationMult,
          totalEff,
          reservesLife ? maxLife : maxMana,
          reservationIncPct,
        );
        if (!reservesLife) {
          effectiveReservedPctForSupremeEgo = effectivePct;
        }

        const entry: AuraReservationEntry = {
          sourceId: cand.sourceId,
          gemId: def.id,
          gemName: def.name.en,
          pool: reservesPool,
          basePct,
          baseFlat,
          multiplier: build.game === 'poe1' ? reservationMult : Math.round(reservationMult * 1000) / 1000,
          localEfficiencyPct: cand.localResEffPct + skillSpecificResEffPct,
          ...(reservationIncPct !== 0 ? { reservationIncPct } : {}),
          effectivePct,
          effectiveFlat,
          zeroedByBlessing: false,
        };

        if (reservesLife) {
          lifeReservations.push(entry);
          totalLifeReservedPct += effectivePct;
          totalLifeReservedFlat += effectiveFlat;
        } else {
          manaReservations.push(entry);
          totalManaReservedPct += effectivePct;
          totalManaReservedFlat += effectiveFlat;
        }
      }
    }

    if (cand.reservationOnly) return;

    const rawStats = resolveAuraLevelStats(def, effLevel);
    const { baseCompiledMods, rawCombinedMods, qualCurseEffInc, qualGolemBuffEffInc,
      qualArcaneCloakBuffEffInc, qualOfferingBuffEffInc, isOfferingBuff, isArcaneCloakCand } = resolveAuraQuality(cand, playerDb);
    let compiledMods =
      rawCombinedMods && lowerAuraName === 'sigil of power'
        ? rawCombinedMods.filter((m, idx, arr) => {
            const sig = `${m.name}|${m.type}|${m.value}|${m.flags ?? 0}|${m.keywordFlags ?? 0}|${m.target ?? ''}|${JSON.stringify(m.tags ?? [])}`;
            return (
              arr.findIndex(
                (x) =>
                  `${x.name}|${x.type}|${x.value}|${x.flags ?? 0}|${x.keywordFlags ?? 0}|${x.target ?? ''}|${JSON.stringify(x.tags ?? [])}` ===
                  sig,
              ) === idx
            );
          })
        : rawCombinedMods?.map(identifyGrantLine);
    if (bannerActive) {
      // Older exports carry the planting condition on individual modifiers and omit
      // the new stat mappings. Prefer compiled values when the catalog supplies them.
      // Resolve the planting condition on the source aura, before passing its mods to receivers.
      const bannerDb = playerDb.createChild();
      const bannerCtx = bannerDb.getEvalContext();
      bannerDb.setEvalContext({
        ...bannerCtx,
        conditions: { ...bannerCtx.conditions, BannerPlanted: true },
        skillTypes: { ...bannerCtx.skillTypes, Banner: true },
      });
      const effects: CompiledGemMod[] = (compiledMods ?? [])
        .filter(m => m.target === 'player' && !m.tags?.some(t => t.type === 'Condition' && t.var === 'BannerPlanted' && t.neg))
        .map(m => ({ ...m, tags: m.tags?.filter(t => t.type !== 'Condition' || t.var !== 'BannerPlanted') }));
      const addEffect = (name: string, type: 'BASE' | 'INC' | 'MORE', value: number, flags = 0) => {
        if (value && !effects.some(m => m.name === name)) {
          effects.push({ name, type, value, flags, keywordFlags: 0, target: 'player' });
        }
      };
      if (lowerAuraName === 'war banner') {
        addEffect('Damage', 'MORE', 25, ModFlag.Attack);
        addEffect('Accuracy', 'INC', 50);
        addEffect('Speed', 'INC', 25, ModFlag.Attack);
      } else if (lowerAuraName === 'dread banner') {
        addEffect('AilmentThreshold', 'MORE', 60);
        addEffect('ElementalResistMax', 'BASE', 4);
      }
      addEffect('ElementalResist', 'BASE', bannerDb.sum('BASE', 'BannerBonusAllEleResist'));
      addEffect('LifeRegenPercent', 'BASE', bannerDb.sum('BASE', 'BannerBonusLifeRegenPercent'));
      compiledMods = effects.flatMap(m => /^ElementalResist(Max)?$/.test(m.name)
        ? ['Fire', 'Cold', 'Lightning'].map(element => ({ ...m, name: m.name.replace('Elemental', element) }))
        : [m]);
    } else if (isPoe2Banner) {
      compiledMods = [];
    }
    if (build.game === 'poe2' && lowerAuraName === 'charged staff' && compiledMods) {
      const group = build.skills.find((group) => group.gems.includes(gemInst));
      let linkedEffect = 0;
      for (const support of group?.gems ?? []) {
        if (!support.enabled) continue;
        const supportDef = lookupGem(build.game, support.gemId);
        if (supportDef?.category !== 'support') continue;
        for (const mod of resolveAuraLevelCompiledMods(supportDef, support.level) ?? []) {
          if (mod.name === 'Multiplier:ConsumedPowerChargeEffect' && mod.type === 'BASE' && typeof mod.value === 'number') {
            linkedEffect += mod.value;
          }
        }
      }
      const consumedEffect = Math.max(0, 1 + (linkedEffect + playerDb.sum('INC', 'ConsumedPowerChargeEffect') +
        playerDb.sum('BASE', 'Multiplier:ConsumedPowerChargeEffect')) / 100);
      compiledMods = compiledMods.map((mod) => {
        // Older/custom exports may omit the Quarterstaff attack scope. Hollow Palm
        // also uses Quarterstaff flags; caster Staves and spells must not gain this damage.
        const scoped = mod.name === 'LightningMin' || mod.name === 'LightningMax'
          ? { ...mod, flags: (mod.flags || 0) | ModFlag.Attack | ModFlag.Quarterstaff }
          : mod;
        return typeof scoped.value === 'number' &&
          scoped.tags?.some((tag) => tag.type === 'Multiplier' && tag.var === 'RemovablePowerCharge')
          ? { ...scoped, value: scoped.value * consumedEffect } : scoped;
      });
    }
    const sourceLabel = `Aura/Buff: ${def.name.en}${effLevel !== gemInst.level ? ` (Lv.${effLevel})` : ''}`;
    if (build.game === 'poe1' && lowerAuraName === 'aspect of the avian') {
      const effect = Math.max(0, 1 + playerDb.sum('INC', 'AspectOfTheAvianBuffEffect') / 100);
      compiledMods = compiledMods?.map((mod) => typeof mod.value === 'number'
        ? { ...mod, value: mod.value * effect } : mod);
      for (const db of [playerDb, minionDb]) {
        db.setCondition('AviansMightActive', Boolean(build.config.rawInputs?.aspectOfTheAvianAviansMight));
        db.setCondition('AviansFlightActive', Boolean(build.config.rawInputs?.aspectOfTheAvianAviansFlight));
      }
      if (playerDb.flag('AspectOfTheAvianBuffsAffectAllies') && compiledMods) {
        injectCompiledGemMods(playerDb, enemyDb, minionDb, compiledMods.filter((mod) => mod.target === 'player')
          .map((mod) => ({ ...mod, target: 'minion' as const })), `${sourceLabel} (Nearby allies)`, { game: build.game });
      }
    }
    const parsedBaseMods = (compiledMods && compiledMods.length > 0) || (isGolemBuff && !grantsGolemBuff)
      ? [] : parseModLines(rawStats, sourceLabel, { game: build.game });

    // PoE 1 Flame Surge (3.25+): creates Burning Ground dealing 30% of Ignite DPS (unscalable global buff)
    if (build.game === 'poe1' && lowerAuraName === 'flame surge') {
      enemyDb.addMod({
        name: 'IgniteDpsAsBurningGround',
        type: 'MAX',
        value: 30,
        flags: 0,
        keywordFlags: 0,
        source: sourceLabel,
      });
    }
    // PoE 1 Alchemist's Mark: Caustic Ground (% of single Poison DPS) & Burning Ground (% of Ignite DPS)
    if (build.game === 'poe1' && lowerAuraName === "alchemist's mark") {
      const clampedLv = Math.min(40, Math.max(1, effLevel));
      const baseCausticPct = 59 + clampedLv;
      const baseBurningPct =
        clampedLv >= 36 ? 31 : clampedLv >= 30 ? 30 : 20 + Math.floor(clampedLv / 3);
      const effectiveMarkQualInc =
        qualCurseEffInc !== 0 ? qualCurseEffInc : Math.trunc(Math.max(0, effQuality) * 0.5);
      const totalMarkEffInc =
        baseMarkEffectPct +
        cand.groupCurseEffectInc +
        effectiveMarkQualInc +
        (perSkillEffectPct.get("alchemist's mark") ?? 0);
      const markEffMult = Math.max(0, 1 + totalMarkEffInc / 100);
      const causticPct = Math.floor(baseCausticPct * markEffMult + 1e-9);
      const burningPct = Math.floor(baseBurningPct * markEffMult + 1e-9);
      if (causticPct > 0) {
        enemyDb.addMod({
          name: 'PoisonDpsAsCausticGround',
          type: 'MAX',
          value: causticPct,
          flags: 0,
          keywordFlags: 0,
          source: sourceLabel,
        });
      }
      if (burningPct > 0) {
        enemyDb.addMod({
          name: 'IgniteDpsAsBurningGround',
          type: 'MAX',
          value: burningPct,
          flags: 0,
          keywordFlags: 0,
          source: sourceLabel,
        });
      }
    }
    // PoE 2 Elemental Conflux (act_int.lua:5652, ConfigOptions.lua:401-419): Average divides by 3 (`invert = true`)
    if (build.game === 'poe2' && lowerAuraName === 'elemental conflux') {
      const clampedLv = Math.min(40, Math.max(1, effLevel));
      const lvBase =
        clampedLv <= 30 ? 39 + clampedLv : 69 + Math.floor((clampedLv - 30) / 2);
      const qualMore = Math.trunc(Math.max(0, effQuality) * 0.5);
      const fullMore = lvBase + qualMore;
      const confluxMode = Number(build.config.rawInputs?.elementalConfluxElement ?? 1);
      if (confluxMode === 2) {
        playerDb.addMod({ name: 'LightningDamage', type: 'MORE', value: fullMore, flags: 0, keywordFlags: 0, source: sourceLabel });
      } else if (confluxMode === 3) {
        playerDb.addMod({ name: 'ColdDamage', type: 'MORE', value: fullMore, flags: 0, keywordFlags: 0, source: sourceLabel });
      } else if (confluxMode === 4) {
        playerDb.addMod({ name: 'FireDamage', type: 'MORE', value: fullMore, flags: 0, keywordFlags: 0, source: sourceLabel });
      } else {
        const avgMore = Math.round((fullMore / 3) * 100) / 100;
        playerDb.addMod({ name: 'LightningDamage', type: 'MORE', value: avgMore, flags: 0, keywordFlags: 0, source: sourceLabel });
        playerDb.addMod({ name: 'ColdDamage', type: 'MORE', value: avgMore, flags: 0, keywordFlags: 0, source: sourceLabel });
        playerDb.addMod({ name: 'FireDamage', type: 'MORE', value: avgMore, flags: 0, keywordFlags: 0, source: sourceLabel });
      }
    }
    if (build.game === 'poe1' && lowerAuraName === 'summon skitterbots') {
      const skitterShockInc =
        (baseCompiledMods?.find((m) => m.name === 'EnemyShockEffect' && typeof m.value === 'number')?.value as number | undefined) ??
        Math.min(20, Math.floor(effLevel));
      const skitterChillInc =
        (baseCompiledMods?.find((m) => m.name === 'EnemyChillEffect' && typeof m.value === 'number')?.value as number | undefined) ??
        Math.min(20, Math.floor(effLevel));
      const totalSkitterAilInc =
        playerDb.sum('INC', ['SkitterbotAilmentEffect', 'SkitterbotsAilmentEffect']) + cand.groupSkitterbotAilmentEffectInc;
      if (playerDb.flag('ScorchingSkitterbot')) {
        const scorchEff = Math.min(30, Math.floor(10 * Math.max(0, 1 + totalSkitterAilInc / 100)));
        if (scorchEff > 0) {
          enemyDb.addMod({
            name: 'ScorchOverride',
            type: 'MAX',
            value: scorchEff,
            flags: 0,
            keywordFlags: 0,
            source: 'Scorching Skitterbot',
          });
        }
        playerDb.setCondition('EnemyScorched', true);
        enemyDb.setCondition('Scorched', true);
      }
      const shockEff = Math.floor(15 * Math.max(0, 1 + (skitterShockInc + totalSkitterAilInc) / 100));
      const bonechillChillEffInc = cand.groupHasBonechill ? cand.groupBonechillColdTakenInc : 0;
      const chillEff = Math.floor(
        10 * Math.max(0, 1 + (skitterChillInc + totalSkitterAilInc + bonechillChillEffInc) / 100),
      );
      if (shockEff > 0) {
        playerDb.addMod({
          name: 'ShockOverride',
          type: 'BASE',
          value: shockEff,
          flags: 0,
          keywordFlags: 0,
          source: 'Summon Skitterbots',
        });
        playerDb.setCondition('EnemyShocked', true);
        enemyDb.setCondition('Shocked', true);
      }
      if (chillEff > 0) {
        playerDb.setCondition('EnemyChilled', true);
        enemyDb.setCondition('Chilled', true);
        if (cand.groupHasBonechill) {
          skitterbotAppliedBonechill = true;
          const rawChillCfg = build.config.rawInputs?.conditionEnemyChilledEffect;
          const effectiveBonechill =
            typeof rawChillCfg === 'number' && rawChillCfg > 0
              ? Math.max(chillEff, Math.min(40, Math.floor(rawChillCfg)))
              : Math.min(30, chillEff);
          enemyDb.addMod({
            name: 'ColdDamageTaken',
            type: 'INC',
            value: effectiveBonechill,
            flags: 0,
            keywordFlags: 0,
            source: 'Summon Skitterbots (Bonechill)',
          });
        }
      }
    }

    const blockedFromPlayerBy: EvaluatedAuraEntry['blockedFromPlayerBy'] = [];
    const affectedByGenerosity = isAura && !isEnemyOnlyAura && cand.groupHasGenerosity;
    const affectedByPhrecia = isAura && !isEnemyOnlyAura && auraRestrict.onlyAllies;
    if (affectedByGenerosity) blockedFromPlayerBy.push('Generosity');
    if (affectedByPhrecia) blockedFromPlayerBy.push('The Hand of Phrecia');
    if (isEnemyOnlyAura) blockedFromPlayerBy.push('EnemyOnlyAura');

    const inactiveBanner = isPoe2Banner && !bannerActive;
    const appliesToPlayer = inactiveBanner || cand.skipPlayer ? false : isOfferingBuff && build.game === 'poe1' ? playerDb.flag('OfferingsAffectPlayer') : isAura
      ? !affectedByGenerosity && !affectedByPhrecia && !isEnemyOnlyAura
      : true;
    const appliesToMinions =
      (isOfferingBuff && build.game === 'poe1') || (isAura && !cand.skipMinion && !inactiveBanner && !isEnemyOnlyAura && !supremeEgo &&
        (!aurasOnlyAffectYouAndLinked || linkedToMinion));
    const offeringEffectKeys = ['OfferingEffect'];
    if (isOfferingBuff && def.name.en) {
      const trimmedName = def.name.en.trim();
      offeringEffectKeys.push(`OfferingEffect:${trimmedName}`);
      if (/^vaal\s+/i.test(trimmedName)) {
        offeringEffectKeys.push(`OfferingEffect:${trimmedName.replace(/^vaal\s+/i, '')}`);
      }
    }
    const offeringEffectMult = Math.max(0, 1 + (qualOfferingBuffEffInc + playerDb.sum('INC', offeringEffectKeys)) / 100);

    // Re-evaluate Banner-specific (`BannerAuraEffect` / skill-specific) source-set deltas against
    // the live `playerDb` at Banner application time (e.g., after an earlier Herald sets
    // `AffectedByHerald`), while preserving the early-captured generic `AuraEffect` /
    // `AuraEffectOnSelf` deltas that match `baseAuraEffectPct` / `selfOnlyAuraEffectPct`.
    const savedBannerSnap = isPoe2Banner ? cand.inactiveBannerEffect : undefined;
    const inactiveBannerSnap =
      savedBannerSnap && bannerActive
        ? (precomputedLiveBannerSnap ?? (() => {
            const liveSnap = buildInactiveWeaponSetBannerEffectSnapshot(
              build,
              playerDb,
              savedBannerSnap.sourceWeaponSet,
              perSkillEffectScannedSources,
            );
            return {
              ...liveSnap,
              auraEffectDelta: savedBannerSnap.auraEffectDelta,
              selfOnlyAuraEffectDelta: savedBannerSnap.selfOnlyAuraEffectDelta,
            };
          })())
        : savedBannerSnap;
    const bannerAuraEffInc = isBannerAura
      ? queryBannerAuraEffectPct(
          playerDb,
          isPoe2Banner
            ? bannerActive
            : Boolean(build.config.rawInputs?.bannerPlanted || playerDb.getEvalContext().conditions.BannerPlanted),
        ) + (inactiveBannerSnap?.bannerAuraEffDelta ?? 0)
      : 0;

    const skillSpecificCurseEffectPct = (() => {
      if (!isCurseOrMark) return 0;
      const curseKeys: string[] = [];
      const curseLabel = def.name.en;
      if (curseLabel) {
        curseKeys.push(`CurseEffect:${curseLabel}`);
        const noSpace = curseLabel.replace(/[^A-Za-z0-9]/g, '');
        if (noSpace && noSpace !== curseLabel) {
          curseKeys.push(`CurseEffect:${noSpace}`);
        }
        if (noSpace) {
          curseKeys.push(`${noSpace}CurseEffect`);
          if (isMark) {
            curseKeys.push(`MarkEffect:${curseLabel}`);
            curseKeys.push(`MarkEffect:${noSpace}`);
            curseKeys.push(`${noSpace}MarkEffect`);
          }
        }
      }
      let dbCurseEff = 0;
      for (const ck of curseKeys) {
        const res = playerDb.calcStat(ck);
        for (const s of res.sources) {
          if (s.type !== 'INC' || typeof s.value !== 'number') continue;
          const normSrc = s.source.replace(/\s*\[Implicit\]$/i, '');
          if (perSkillEffectScannedSources.has(`${lowerAuraName}|${normSrc}`)) continue;
          dbCurseEff += s.value;
        }
      }
      return (perSkillEffectPct.get(lowerAuraName) ?? 0) + dbCurseEff;
    })();
    const skillSpecificEffectPct = resolveAuraSkillSpecificEffectPct(
      playerDb,
      def,
      cand.canonicalAuraName,
      perSkillEffectPct,
      perSkillEffectScannedSources,
      inactiveBannerSnap,
    );
    const legacyAuraMore = cand.enduringLegacyAuraMore;
    const auraEffect = (inc: number) => legacyAuraMore === undefined ? inc : (100 + inc) * (100 + legacyAuraMore) / 100 - 100;
    const effBaseAuraEffectPct = baseAuraEffectPct + (inactiveBannerSnap?.auraEffectDelta ?? 0);
    const effSelfOnlyAuraEffectPct = selfOnlyAuraEffectPct + (inactiveBannerSnap?.selfOnlyAuraEffectDelta ?? 0);
    const auraEffectPctForPlayer = isAura
      ? auraEffect(effBaseAuraEffectPct +
        effSelfOnlyAuraEffectPct +
        cand.arroganceEffectPct +
        cand.blessingEffectPct +
        bannerAuraEffInc +
        skillSpecificEffectPct)
      : 0;
    const auraEffectPctForMinions = isAura
      ? auraEffect(effBaseAuraEffectPct +
        cand.generosityEffectPct +
        cand.arroganceEffectPct +
        cand.blessingEffectPct +
        bannerAuraEffInc +
        skillSpecificEffectPct)
      : 0;

    if (build.game === 'poe1') {
      if (appliesToPlayer) publishGrantedAura(cand.grant, playerDb);
      if (appliesToMinions) publishGrantedAura(cand.grant, minionDb);
    }

    const supremeEgoMoreMult =
      supremeEgo && isAura && effectiveReservedPctForSupremeEgo > 0
        ? 1 + Math.floor(effectiveReservedPctForSupremeEgo / 2) / 100
        : 1;

    if (build.game === 'poe1' && isAura && appliesToPlayer) {
      // Aura-granted speed is magnified by each aura's effect before it reaches
      // the player. The generic per-aura multiplier already supplies the base.
      for (const [, mods] of playerDb.entriesByPrefix('Speed')) {
        for (const mod of [...mods]) {
          if (mod.name !== 'Speed' || mod.type !== 'INC' || typeof mod.value !== 'number' ||
            !mod.tags?.some((tag) => tag.type === 'Multiplier' && tag.var === 'AuraAffectingSelf')) continue;
          const scaled = Math.floor(mod.value * (1 + auraEffectPctForPlayer / 100) * supremeEgoMoreMult + 1e-9);
          const delta = scaled - mod.value;
          if (delta !== 0) playerDb.addMod({ ...mod, value: delta,
            tags: mod.tags.filter((tag) => !(tag.type === 'Multiplier' && tag.var === 'AuraAffectingSelf')),
            source: `${mod.source} (${def.name.en} Aura Effect)` });
        }
      }
    }

    let playerMods: Mod[] = [];
    let minionMods: Mod[] = [];
    const golemBuffInc = grantsGolemBuff
      ? qualGolemBuffEffInc + skillSpecificEffectPct + playerDb.sum('INC',
        ['GolemBuffEffect', `GolemBuffEffect:${golemType}`, `${golemType}GolemBuffEffect`])
      : 0;
    const playerGolemBuffMult = grantsGolemBuff
      ? Math.max(0, 1 + (golemBuffInc + playerDb.sum('INC', [...RECEIVED_BUFF_EFFECT, 'BuffEffectOnPlayer'])) / 100) *
        playerDb.more(RECEIVED_BUFF_EFFECT)
      : 1;

    if (compiledMods && compiledMods.length > 0) {
      if (grantsGolemBuff && golemType === 'Carrion') {
        const buff = compiledMods.filter((m) => m.target === 'minion' && /^Physical(?:Min|Max)$/.test(m.name));
        injectCompiledGemMods(playerDb, enemyDb, minionDb, buff, sourceLabel, {
          game: build.game, sourceId: cand.sourceId,
          effectMultiplier: Math.max(0, 1 + (golemBuffInc + playerDb.sum('INC', 'BuffEffect') +
            minionDb.sum('INC', RECEIVED_BUFF_EFFECT)) / 100) * playerDb.more('BuffEffect') * minionDb.more(RECEIVED_BUFF_EFFECT),
        });
      }
      const enemyCmods = enemyCurseMods(compiledMods, enemyDb);
      const minionBuffCmods = compiledMods.filter((m) => m.target === 'minion');
      if (build.game === 'poe1') {
        // These effects apply to minions in every socket group. Keep their tags for the receiving actor.
        const sharedMinionBuffs = minionBuffCmods.filter(mod => isReaperMinionPenalty(mod) ||
          mod.tags?.some(tag => tag.type === 'Condition' && tag.var === 'HolyRelicBoonActive'));
        injectCompiledGemMods(playerDb, enemyDb, minionDb, sharedMinionBuffs, sourceLabel, { game: 'poe1' });
      }
      // Only `target === 'player'` modifiers are global aura/buff grants; `target === undefined` or `'skill'`
      // on Heralds / Tempest Shield are local to that skill's own secondary hit/orb.
      const attritionCull = lowerAuraName === 'attrition'
        ? compiledMods.find(mod => mod.name === 'Multiplier:AttritionCullSeconds')?.value : undefined;
      const allyCmods = compiledMods.filter((m) => m.target === 'player' &&
        !(build.game === 'poe2' && def.id === 'poe2_scavengedplating' &&
          (m.name === 'PhysicalMin' || m.name === 'PhysicalMax')) &&
        (!isGolemBuff || grantsGolemBuff || (m.type === 'FLAG' && m.name.startsWith('Condition:Have'))))
        .map(mod => mod.name === 'CanCull' && typeof attritionCull === 'number' ? {
          ...mod, tags: mod.tags?.map(tag => tag.type === 'Condition' && tag.var === 'MultiplierThreshold:EnemyPresenceSeconds:0'
            ? { ...tag, var: `MultiplierThreshold:EnemyPresenceSeconds:${attritionCull}` } : tag),
        } : mod);
      if (build.game === 'poe1' && /^poe1_vaalcleave(?:altx)?$/.test(def.id)) {
        // Vaal Cleave grants this unscalable buff in its baseMods, outside the stat map.
        allyCmods.push({ name: 'CullPercent', type: 'MAX', value: 10, target: 'player', flags: 0, keywordFlags: 0,
          tags: [{ type: 'Condition', var: 'SkillName:Cleave' }] });
      }
      if (isGolemBuff) {
        for (const mod of allyCmods) {
          if (mod.type === 'FLAG' && mod.value === true && mod.name.startsWith('Condition:Have')) {
            playerDb.setCondition(mod.name.slice('Condition:'.length), true);
          }
        }
      }

      if (enemyCmods.length > 0 && !(isEnemyOnlyAura && aurasOnlyAffectYouAndLinked)) {
        const poe2BossHexMult =
          build.game === 'poe2' && isCurseOrMark && !isMark && build.config.enemyIsBoss !== 'None'
            ? 0.5
            : 1;
        // Standard Blasphemy quality grants reservation efficiency. Only
        // the alternate quality of its hidden support increases curse effect.
        const group = build.game === 'poe2' && cand.isAuraCurse && isCurseOrMark
          ? build.skills.find(g => g.gems.some(gem => gem.instanceId === gemInst.instanceId)) : undefined;
        const blasphemy = group?.gems.find(gem => gem.enabled && gem.gemId === 'poe2_blasphemy');
        const blasphemyDef = blasphemy && lookupGem('poe2', blasphemy.gemId);
        const standardQuality = blasphemyDef?.qualityCompiledMods?.some(m => m.name === 'ReservationEfficiency');
        const reservationQuality = standardQuality && blasphemy && blasphemyDef && !playerDb.flag('GemlingQuality')
          ? Math.max(0, blasphemy.quality + resolveGemBonuses(blasphemyDef, playerDb, []).qualityBonus) : 0;
        const totalCurseInc =
          (isMark ? baseMarkEffectPct : baseCurseEffectPct) +
          cand.groupCurseEffectInc +
          cand.groupMarkEffectInc - reservationQuality +
          qualCurseEffInc +
          skillSpecificCurseEffectPct;
        const spiderWebStacks =
          build.game === 'poe1' && lowerAuraName === 'aspect of the spider'
            ? resolveSpiderWebStacks(playerDb, build.config, enemyDb.getEvalContext().multipliers.SpiderWeb)
            : 1;
        if (build.game === 'poe1' && lowerAuraName === 'aspect of the spider') {
          enemyDb.setMultiplier('SpiderWeb', spiderWebStacks);
          enemyDb.setCondition('EnemySpiderWeb', spiderWebStacks > 0 ||
            Boolean(enemyDb.getEvalContext().conditions.EnemySpiderWeb));
        }
        const baneHexMoreMult = isCurseOrMark && !isMark ? cand.groupCurseEffectMoreMult : 1;
        const auraDebuffDb = playerDb.clone();
        auraDebuffDb.setEvalContext({
          ...playerDb.getEvalContext(),
          skillName: def.name.en,
          skillTypes: Object.fromEntries(
            (def.skillTypes ?? []).flatMap((type) => [
              [type, true],
              [type.toLowerCase(), true],
            ]),
          ),
        });
        const auraDebuffMult =
          Math.max(
            0,
            1 +
              (baseAuraEffectPct +
                cand.arroganceEffectPct +
                cand.blessingEffectPct +
                bannerAuraEffInc +
                skillSpecificEffectPct +
                auraDebuffDb.sum('INC', ['BuffEffect', 'DebuffEffect'])) /
                100,
          ) * auraDebuffDb.more(['AuraEffect', 'BuffEffect', 'DebuffEffect']);
        const enemyMult = isCurseOrMark
          ? Math.max(0, 1 + totalCurseInc / 100) * baneHexMoreMult * poe2BossHexMult *
            (build.game === 'poe1' ? curseMore(lowerAuraName, isMark) : playerDb.more(`CurseEffect:${lowerAuraName}`))
          : lowerAuraName === 'aspect of the spider'
            ? spiderWebStacks
            : build.game === 'poe1' && isEnemyOnlyAura
              ? auraDebuffMult
              : (1 + auraEffectPctForPlayer / 100) * supremeEgoMoreMult;
        const stackedEnemyCmods = critMine
          ? enemyCmods.map(mod => mod.name === 'SelfCritChance' && typeof mod.value === 'number'
            ? { ...mod, value: Math.trunc(mod.value * mineCount * enemyMult) } : mod)
          : isStormblastMine
          ? enemyCmods.map(mod => {
              if (typeof mod.value !== 'number' || mod.name !== 'DamageTaken') return mod;
              const value = Math.min(remainingStormblastEffect, Math.trunc(mod.value * mineCount * enemyMult));
              remainingStormblastEffect -= value;
              return { ...mod, value };
            })
          // ModStore:ScaleAddList(..., true) rounds signed integer hex stats symmetrically.
          : standardQuality ? enemyCmods.map(mod => typeof mod.value === 'number' && Number.isInteger(mod.value) &&
              (mod.type === 'BASE' || mod.type === 'INC')
            ? { ...mod, value: Math.sign(mod.value) * Math.round(Math.abs(mod.value * enemyMult)) } : mod)
          : enemyCmods;
        injectCompiledGemMods(playerDb, enemyDb, minionDb, stackedEnemyCmods, sourceLabel, {
          game: build.game, sourceId: cand.sourceId,
          effectMultiplier: isStormblastMine || critMine || standardQuality ? 1 : enemyMult,
          scaleMore: build.game === 'poe1' || !isCurseOrMark,
        });
      }

      const isPoe2MinionOffering =
        build.game === 'poe2' && (lowerAuraName === 'pain offering' || lowerAuraName === "covenant of k'tash");
      if ((allyCmods.length > 0 || minionBuffCmods.length > 0) && isPoe2MinionOffering) {
        const forcedMinionOffering = [...allyCmods, ...minionBuffCmods].map((m) => ({
          ...m,
          target: 'player' as const,
        }));
        const tmpMin = new ModDB();
        const tmpUnused = new ModDB();
        injectCompiledGemMods(tmpMin, tmpUnused, tmpUnused, forcedMinionOffering, `${sourceLabel} [Minion Offering]`, {
          game: build.game,
        });
        minionMods = collectModsFromDb(tmpMin);
        minionDb.addMods(minionMods);
      } else if (allyCmods.length > 0 && appliesToPlayer) {
        const tmpPlayer = new ModDB();
        const tmpEnemy = new ModDB();
        const tmpMinion = new ModDB();
        tmpPlayer.setEvalContext(playerDb.getEvalContext());
        const poe2BossHexMult =
          build.game === 'poe2' && isCurseOrMark && !isMark && build.config.enemyIsBoss !== 'None'
            ? 0.5
            : 1;
        const totalCurseInc =
          (isMark ? baseMarkEffectPct : baseCurseEffectPct) +
          cand.groupCurseEffectInc +
          qualCurseEffInc +
          skillSpecificCurseEffectPct;
        let dbPerHeraldBuffEffPct = 0;
        if (isHerald && def.name.en) {
          const heraldStatRes = playerDb.calcStat(`HeraldBuffEffect:${def.name.en}`);
          for (const s of heraldStatRes.sources) {
            if (s.type !== 'INC' || typeof s.value !== 'number') continue;
            const normSrc = s.source.replace(/\s*\[Implicit\]$/i, '');
            if (perSkillEffectScannedSources.has(`${lowerAuraName}|${normSrc}`)) continue;
            dbPerHeraldBuffEffPct += s.value;
          }
        }
        const heraldEffectMult = isHerald
          ? Math.max(
              0,
              1 +
                (playerDb.sum('INC', ['HeraldBuffEffect', 'BuffEffectOnSelf']) +
                  dbPerHeraldBuffEffPct +
                  skillSpecificEffectPct) /
                  100,
            )
          : 1;
        let bannerValourMult = 1;
        if (isBannerAura && build.game === 'poe1') {
          const isPlanted = Boolean(
            playerDb.getEvalContext().conditions.BannerPlanted ||
              build.config.rawInputs?.bannerPlanted,
          );
          if (isPlanted) {
            const maxValour = 50 + playerDb.sum('BASE', ['MaximumValour', 'MaxValour']);
            const rawCfgValour = build.config.rawInputs?.bannerValour;
            const rawValour =
              typeof rawCfgValour === 'number'
                ? rawCfgValour
                : Math.max(maxValour, playerDb.getEvalContext().multipliers.BannerValour ?? 0);
            const effValour = Math.max(0, Math.min(maxValour, rawValour));
            playerDb.setCondition('BannerPlanted', true);
            playerDb.setMultiplier('BannerValour', effValour);
            playerDb.setMultiplier('ValourStacks', effValour);
            const valourMorePerStack =
              (baseCompiledMods?.find(
                (m) =>
                  m.name === 'AuraEffect' &&
                  m.type === 'MORE' &&
                  typeof m.value === 'number' &&
                  m.tags?.some((t) => t.type === 'Multiplier' && t.var === 'BannerValour'),
              )?.value as number | undefined) ?? 10;
            bannerValourMult = 1 + (valourMorePerStack / 100) * effValour;
          } else {
            bannerValourMult = 0;
          }
        }
        const playerMult = isOfferingBuff
          ? Math.max(0, offeringEffectMult + (build.game === 'poe1' ? playerDb.sum('INC', 'OfferingEffectOnSelf') / 100 : 0))
          : build.game === 'poe1' && lowerAuraName === 'summon skitterbots'
          ? Math.max(0, 1 + playerDb.sum('INC', 'BuffEffectOnSelf') / 100)
          : isAura
          ? (1 + auraEffectPctForPlayer / 100) * supremeEgoMoreMult * bannerValourMult
          : isHerald
            ? heraldEffectMult
            : isGolemBuff
              ? playerGolemBuffMult
              : isCurseOrMark
                ? Math.max(0, 1 + totalCurseInc / 100) * poe2BossHexMult
                : 1;
        const shouldScaleMore =
          (isAura || isHerald) &&
          lowerAuraName !== 'righteous fire' &&
          lowerAuraName !== 'righteous fire of arcane devotion';
        if (isArcaneCloakCand) {
          // Upstream PoB1 act_int.lua: Arcane Cloak's LightningMin/LightningMax are scalable Buff mods
          // (scaled by gem quality `+1% BuffEffect` per 1% Q, `BuffEffectOnSelf`, and skill-specific buff effect),
          // while GuardAbsorbRate, GuardAbsorbLimit, ArcaneCloakConsumedMana, and ManaSpentRecently are `unscalable = true`.
          const arcaneCloakBuffMult = Math.max(
            0,
            1 +
              (qualArcaneCloakBuffEffInc +
                playerDb.sum('INC', 'BuffEffectOnSelf') +
                skillSpecificEffectPct) /
                100,
          );
          const scalableCloakMods = allyCmods.filter(
            (m) => m.name === 'LightningMin' || m.name === 'LightningMax',
          );
          const unscalableCloakMods = allyCmods.filter(
            (m) => m.name !== 'LightningMin' && m.name !== 'LightningMax',
          );
          if (unscalableCloakMods.length > 0) {
            injectCompiledGemMods(tmpPlayer, tmpEnemy, tmpMinion, unscalableCloakMods, sourceLabel, {
              game: build.game, sourceId: cand.sourceId,
              effectMultiplier: 1,
              scaleMore: false,
            });
          }
          if (scalableCloakMods.length > 0 && arcaneCloakBuffMult > 0) {
            injectCompiledGemMods(tmpPlayer, tmpEnemy, tmpMinion, scalableCloakMods, sourceLabel, {
              game: build.game, sourceId: cand.sourceId,
              effectMultiplier: arcaneCloakBuffMult,
              scaleMore: false,
            });
          }
        } else if (playerMult > 0) {
          injectCompiledGemMods(tmpPlayer, tmpEnemy, tmpMinion, allyCmods, sourceLabel, {
            game: build.game, sourceId: cand.sourceId,
            effectMultiplier: playerMult,
            scaleMore: shouldScaleMore,
          });
        }
        playerMods = collectModsFromDb(tmpPlayer);
        playerDb.addMods(playerMods);
        // Rallying Icon: "Banners also grant +5% to all Elemental Resistances to you and Allies"
        // Upstream PoB1 scales banner-granted mods by the planted Banner aura's playerMult (AuraEffect * Valour).
        if (build.game === 'poe1' && isBannerAura && playerMult > 0) {
          const bannerEleResBase = playerDb.sum('BASE', 'BannerBonusAllEleResist');
          if (bannerEleResBase > 0) {
            const scaledBannerEleRes = Math.floor(bannerEleResBase * playerMult + 1e-9);
            if (scaledBannerEleRes > 0) {
              const bannerResSrc = `${sourceLabel} (Rallying Icon)`;
              const bonusMods: Mod[] = [
                mkMod('FireResist', 'BASE', scaledBannerEleRes, bannerResSrc),
                mkMod('ColdResist', 'BASE', scaledBannerEleRes, bannerResSrc),
                mkMod('LightningResist', 'BASE', scaledBannerEleRes, bannerResSrc),
              ];
              playerDb.addMods(bonusMods);
              playerMods.push(...bonusMods);
            }
          }
        }
        // Propagate Condition:* flags set by allyCmods (e.g. HaveFireGolem / HaveLightningGolem) onto playerDb
        const tmpConds = tmpPlayer.getEvalContext().conditions;
        for (const [ck, cv] of Object.entries(tmpConds)) {
          if (cv && !playerDb.getEvalContext().conditions[ck]) {
            playerDb.setCondition(ck, true);
          }
        }
        // Propagate PoE 1 Herald of Agony VirulenceStack multiplier (clamped by VirulenceStacksMax)
        if (build.game === 'poe1' && lowerAuraName === 'herald of agony') {
          const rawVir = Number(
            build.config.rawInputs?.heraldOfAgonyVirulenceStack ??
              playerDb.getEvalContext().multipliers.VirulenceStack ??
              0,
          );
          if (Number.isFinite(rawVir) && rawVir > 0) {
            const baseMaxVir =
              tmpPlayer.getEvalContext().multipliers.VirulenceStacksMax ??
              playerDb.getEvalContext().multipliers.VirulenceStacksMax ??
              40;
            const bonusMaxVir = playerDb.sum('BASE', ['VirulenceStacksMax', 'MaxVirulenceStacks']);
            const effVir = Math.max(0, Math.min(Math.max(40, baseMaxVir + bonusMaxVir), rawVir));
            playerDb.setMultiplier('VirulenceStack', effVir);
            minionDb.setMultiplier('VirulenceStack', effVir);
          }
        }
        enemyDb.addMods(collectModsFromDb(tmpEnemy));
        minionDb.addMods(collectModsFromDb(tmpMinion));
      }

      if (allyCmods.length > 0 && appliesToMinions) {
        const minionSource = `${sourceLabel} [Minion Aura]`;
        const tmpMinion = new ModDB();
        const tmpUnused = new ModDB();
        const forcedMinionTarget = allyCmods.map((m) => ({
          ...m,
          target: 'player' as const,
        }));
        injectCompiledGemMods(tmpMinion, tmpUnused, tmpUnused, forcedMinionTarget, minionSource, {
          game: build.game, sourceId: cand.sourceId,
          effectMultiplier: isOfferingBuff ? offeringEffectMult : 1 + auraEffectPctForMinions / 100,
          scaleMore: true,
        });
        minionMods = collectModsFromDb(tmpMinion).map(m => ({ ...m, actor: 'minion' }));
        minionDb.addMods(minionMods);
      }
    } else {
      if (appliesToPlayer) {
        if (isAura && (auraEffectPctForPlayer > 0 || legacyAuraMore !== undefined || supremeEgoMoreMult !== 1)) {
          const totalMult = (1 + auraEffectPctForPlayer / 100) * supremeEgoMoreMult;
          playerMods = scaleNumericMods(parsedBaseMods, totalMult, true);
        } else if (grantsGolemBuff) {
          playerMods = scaleNumericMods(parsedBaseMods, playerGolemBuffMult, false);
        } else if (isCurseOrMark && baseCurseEffectPct + skillSpecificCurseEffectPct > 0) {
          playerMods = scaleNumericMods(
            parsedBaseMods,
            1 + (baseCurseEffectPct + skillSpecificCurseEffectPct) / 100,
            false,
          );
        } else {
          playerMods = [...parsedBaseMods];
        }
        playerDb.addMods(playerMods);
      }

      if (appliesToMinions) {
        const minionSource = `${sourceLabel} [Minion Aura]`;
        const baseMinionMods = parsedBaseMods.map((m) => ({ ...m, source: minionSource }));
        minionMods =
          auraEffectPctForMinions > 0 || legacyAuraMore !== undefined
            ? scaleNumericMods(baseMinionMods, 1 + auraEffectPctForMinions / 100, true)
            : baseMinionMods;
        minionDb.addMods(minionMods);
      }
    }

    if (build.game === 'poe1' && isAura && appliesToMinions && playerDb.flag('AllyAurasAffectEnemies')) {
      enemyDb.addMods(minionMods);
    }

    // Track active canonical aura names for Watcher's Eye & condition evaluation (incl. Heralds for Coming Calamity!)
    const auraKey = cand.canonicalAuraName ?? (isAura || isHerald ? def.name.en : null);
    if (auraKey) {
      activeAurasAll.add(auraKey);
      // Pride triggers "while using Pride" on Watcher's Eye when active on the player's skills;
      // all other auras & heralds trigger "while affected by <Aura/Herald>" when affecting the player.
      if (appliesToPlayer || isEnemyOnlyAura || isHerald) {
        activeAurasAffectingPlayer.add(auraKey);
        const noSpace = auraKey.replace(/\s+/g, '');
        playerDb.setCondition(`AffectedBy${noSpace}`, true);
        // Normalize preposition casing (`PurityofElements` <-> `PurityOfElements`, `HeraldofIce` <-> `HeraldOfIce`)
        const pascalOf = noSpace.replace(/of/g, 'Of');
        const lowerOf = noSpace.replace(/Of/g, 'of');
        if (pascalOf !== noSpace) playerDb.setCondition(`AffectedBy${pascalOf}`, true);
        if (lowerOf !== noSpace) playerDb.setCondition(`AffectedBy${lowerOf}`, true);
        if (isHerald) {
          playerDb.setCondition('AffectedByHerald', true);
        }
      }
      if (appliesToMinions) {
        activeAurasAffectingMinions.add(auraKey);
        minionDb.setCondition(`AffectedBy${auraKey.replace(/\s+/g, '')}`, true);
      }
    }

    auras.push({
      gemId: def.id,
      gemName: def.name.en,
      canonicalAuraName: cand.canonicalAuraName,
      level: effLevel,
      isAura,
      isCurseOrMark,
      isHerald,
      appliesToPlayer,
      appliesToMinions,
      blockedFromPlayerBy,
      auraEffectPctForPlayer,
      auraEffectPctForMinions,
      generosityEffectPct: affectedByGenerosity ? cand.generosityEffectPct : 0,
      arroganceEffectPct: cand.arroganceEffectPct,
      blessingEffectPct: cand.blessingEffectPct,
      reservesPool,
      reservationMult: Math.round(reservationMult * 1000) / 1000,
      localReservationEfficiencyPct: cand.localResEffPct + skillSpecificResEffPct,
      zeroedByBlessing,
      playerMods,
      minionMods,
      ...(build.game === 'poe2' && isBannerAura ? { partyMods: minionMods.map(m => ({ ...m, source: `Party (Aura): ${def.name.en}` })) } : {}),
    });
  };

  // PASS 1: Non-curse Auras, Heralds, Golems, Stances, Aspects, and Global Buffs
  for (const cand of reservationOnly) evaluateCandidate(cand);
  for (const cand of nonCurseCandidates) {
    evaluateCandidate(cand);
  }

  // Propagate canonical aura names from imported Party / Mercenary auras (`<Party><ImportedBuffs name="Aura">`)
  // so Watcher's Eye `while affected by <Aura>` mods activate for party-granted auras (note: Sublime Vision only
  // restricts "Auras from your Skills", so party-granted auras still affect the player).
  if (build.config.importedPartyMods && build.config.importedPartyMods.length > 0) {
    for (const pm of build.config.importedPartyMods) {
      if (pm.target === 'enemy') continue;
      const mPartyAura = pm.source.match(/^Party\s*\(Aura\):\s*(.+)$/i);
      if (!mPartyAura) continue;
      const canonical = WATCHERS_EYE_AURA_BY_LOWER.get(mPartyAura[1]!.trim().toLowerCase());
      if (!canonical || canonical === 'Pride') continue;
      activeAurasAll.add(canonical);
      activeAurasAffectingPlayer.add(canonical);
      const noSpace = canonical.replace(/\s+/g, '');
      playerDb.setCondition(`AffectedBy${noSpace}`, true);
      const pascalOf = noSpace.replace(/of/g, 'Of');
      const lowerOf = noSpace.replace(/Of/g, 'of');
      if (pascalOf !== noSpace) playerDb.setCondition(`AffectedBy${pascalOf}`, true);
      if (lowerOf !== noSpace) playerDb.setCondition(`AffectedBy${lowerOf}`, true);
    }
  }

  // PoE 1 Non-Vaal Guard Skill condition (Veteran's Awareness: "+10% to all Elemental Resistances and
  // maximum Elemental Resistances while affected by a Non-Vaal Guard Skill") & Spellslinger mana reservation.
  if (build.game === 'poe1') {
    const NON_VAAL_GUARD_SKILLS = new Set([
      'molten shell',
      'steelskin',
      'immortal call',
      'arcane cloak',
      'bone armour',
    ]);
    const globalBloodMagicSlinger = playerDb.flag('BloodMagic');
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      if (grp.slot) {
        if (!isSlotActiveForWeaponSet(grp.slot, build.activeWeaponSet, build.game)) continue;
      }
      // 1. Non-Vaal Guard Skill condition
      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = lookupGem('poe1', gm.gemId);
        const gName = (gd?.name.en ?? gm.nameSpec ?? '').trim().toLowerCase();
        if (gd?.grants?.length) {
          if (activeGrants(gd, gm).some(g => !g.vaal && (['MoltenShell', 'ImmortalCall', 'Steelskin', 'ArcaneCloak', 'BoneArmour'].includes(g.effectId) || NON_VAAL_GUARD_SKILLS.has(gName)))) {
            playerDb.setCondition('AffectedByNonVaalGuardSkill', true);
          }
        } else if (NON_VAAL_GUARD_SKILLS.has(gName) && gm.enableGlobal1 !== false) {
          playerDb.setCondition('AffectedByNonVaalGuardSkill', true);
        } else if (gName === 'vaal molten shell' && gm.enableGlobal2 !== false) {
          playerDb.setCondition('AffectedByNonVaalGuardSkill', true);
        }
      }
      // 2. Spellslinger Mana Reservation (upstream PoB1 act_int.lua SupportSpellslinger: 20% base * support multipliers)
      const hasSpellslinger = grp.gems.some((gm) => {
        if (!gm.enabled) return false;
        const gd = lookupGem('poe1', gm.gemId);
        const gName = (gd?.name.en ?? gm.nameSpec ?? '').trim().toLowerCase();
        return gd?.grants?.some(g => g.effectId === 'SupportSpellslinger') ??
          (gName === 'spellslinger' || gName === 'spellslinger support');
      });
      if (hasSpellslinger) {
        const slotItem = grp.slot ? build.items[build.equipped[grp.slot] ?? ''] : undefined;
        const slotAuraMods = inspectSlotItemAuraModifiers(slotItem);
        const socketedRules = slotItem ? parseSocketedGemBonuses(collectCleanItemLines(slotItem)) : [];
        let groupMult = slotAuraMods.costAndReservationMultiplier;
        let groupHasArrogance = false;
        for (const gm of grp.gems) {
          if (!gm.enabled) continue;
          const gd = lookupGem('poe1', gm.gemId);
          if (!gd || gd.category !== 'support') continue;
          const sName = stripSupportSuffix(gd.name.en);
          if (sName === 'spellslinger') continue;
          if (sName.startsWith('arrogance')) {
            groupHasArrogance = true;
          }
          const level = Math.max(1, Math.min(40, gm.level + resolveGemBonuses(gd, playerDb, socketedRules).levelBonus));
          const costMult = gd.levelScaling?.[level]?.skillData?.supportCostMultiplier ?? gd.skillData?.supportCostMultiplier ??
            poe1CostMultiplier(gd.id, level);
          if (Number.isFinite(costMult) && costMult > 0 && costMult !== 1) {
            groupMult *= costMult;
          }
        }
        const reservesLife = groupHasArrogance || slotAuraMods.reservesLifeInsteadOfMana || globalBloodMagicSlinger;
        const multiplier = slotAuraMods.zeroReservation || hasSocketedNoReservation(playerDb, grp.slot)
          ? 0 : truncateReservationMultiplier(groupMult);
        const reservationIncPct = globalReservationInc(reservesLife);
        for (const gm of grp.gems) {
          if (!gm.enabled) continue;
          const gd = lookupGem('poe1', gm.gemId);
          if (!gd || gd.category !== 'active') continue;
          const isSpell =
            (gd.modFlags & ModFlag.Spell) !== 0 ||
            gd.tags.some((t) => t.toLowerCase() === 'spell');
          const alreadyHasRes =
            (gd.manaReservationPct ?? 0) > 0 ||
            (gd.manaReservationFlat ?? 0) > 0 ||
            Boolean(gd.skillTypes?.some((t) => /^(?:HasReservation|Trapped|RemoteMined|SummonsTotem)$/i.test(t)));
          if (!isSpell || alreadyHasRes) continue;
          const effTotal = (reservesLife ? globalLifeResEff : globalManaResEff) + slotAuraMods.localReservationEfficiencyPct;
          const { effectivePct, effectiveFlat } = computeReservationAmounts(
            20,
            0,
            multiplier,
            effTotal,
            reservesLife ? maxLife : maxMana,
            reservationIncPct,
          );
          const entry: AuraReservationEntry = {
            gemId: gd.id,
            gemName: `${gd.name.en} (Spellslinger)`,
            pool: reservesLife ? 'Life' : 'Mana',
            basePct: 20,
            baseFlat: 0,
            multiplier,
            localEfficiencyPct: slotAuraMods.localReservationEfficiencyPct,
            ...(reservationIncPct !== 0 ? { reservationIncPct } : {}),
            effectivePct,
            effectiveFlat,
            zeroedByBlessing: false,
          };
          if (reservesLife) {
            lifeReservations.push(entry);
            totalLifeReservedPct += effectivePct;
            totalLifeReservedFlat += effectiveFlat;
          } else {
            manaReservations.push(entry);
            totalManaReservedPct += effectivePct;
            totalManaReservedFlat += effectiveFlat;
          }
        }
      }
    }
    if (build.config.activeGuardSkill && build.config.activeGuardSkill !== 'None') {
      playerDb.setCondition('AffectedByNonVaalGuardSkill', true);
    }
  }

  if (build.game === 'poe1') {
    if (build.config.rawInputs?.feedingFrenzyFeedingFrenzyActive && playerDb.flag('SpiritualCommand')) {
      playerDb.addMod(mkMod('Speed', 'INC', 10, 'Feeding Frenzy (Spiritual Command)', ModFlag.Attack));
    }
    if (build.config.rawInputs?.summonLightningGolemEnableWrath === true) {
      const lightningGolems = allCandidates.filter(({ def }) =>
        def.id === 'poe1_summonlightninggolem' || def.id === 'poe1_summonlightninggolemaltx');
      const monsterLevel = Math.max(0, ...lightningGolems.map(({ def, effLevel }) =>
        Number(resolveGemLevelEntry(def, effLevel)?.skillData?.minionLevel ?? def.skillData?.minionLevel ?? 70)));
      if (monsterLevel > 0) {
        const damage = poe1MonsterSpellDamage(monsterLevel, 0.16249999403954, 0.019999999552965);
        for (const db of [playerDb, minionDb]) {
          db.addMods([mkMod('LightningMin', 'BASE', Math.round(damage * 0.2), 'Minion aura: Lightning Golem', ModFlag.Attack),
            mkMod('LightningMax', 'BASE', Math.round(damage * 1.8), 'Minion aura: Lightning Golem', ModFlag.Attack),
            mkMod('LightningMin', 'BASE', Math.round(damage * 0.12), 'Minion aura: Lightning Golem', ModFlag.Spell),
            mkMod('LightningMax', 'BASE', Math.round(damage * 1.08), 'Minion aura: Lightning Golem', ModFlag.Spell)]);
        }
      }
    }
  }

  // Elemental Relics cast their auras at their monster level (capped at 85).
  const relicMainGroup = build.skills.find((g) => g.id === build.mainSkillGroupId) ?? build.skills[0];
  const isRelicMainGroup = Boolean(
    relicMainGroup?.gems.some((gem) => gem.enabled && gem.gemId === 'poe1_summonelementalrelic'),
  );
  const activeRelicGem = build.game === 'poe1'
    ? build.skills
        .filter((group) => group.enabled)
        .flatMap((group) => group.gems)
        .find((gem) => gem.enabled && gem.gemId === 'poe1_summonelementalrelic' && gem.enableGlobal1 !== false)
    : undefined;
  if (activeRelicGem) {
    const selectedRelic = isRelicMainGroup ? 'GuardianRelicAll' : (activeRelicGem.skillMinion ?? 'GuardianRelicAll');
    const level = Math.min(85, build.level);
    const damage = poe1MonsterSpellDamage(level, 2.25, 0.023000000044703);
    const addAura = (name: string, mods: Mod[]) => {
      if (activeAurasAffectingPlayer.has(name)) return;
      activeAurasAll.add(name);
      activeAurasAffectingPlayer.add(name);
      playerDb.setCondition(`AffectedBy${name}`, true);
      minionDb.setCondition(`AffectedBy${name}`, true);
      playerDb.addMods(mods);
      minionDb.addMods(mods);
    };
    if (selectedRelic === 'GuardianRelicAll' || selectedRelic === 'GuardianRelicFire') {
      addAura('Anger', [mkMod('FireMin', 'BASE', Math.round(damage * 0.35), 'Minion aura: Anger'),
        mkMod('FireMax', 'BASE', Math.round(damage * 0.5), 'Minion aura: Anger')]);
    }
    if (selectedRelic === 'GuardianRelicAll' || selectedRelic === 'GuardianRelicLightning') {
      addAura('Wrath', [mkMod('LightningMin', 'BASE', Math.round(damage * 0.05), 'Minion aura: Wrath', ModFlag.Attack),
        mkMod('LightningMax', 'BASE', Math.round(damage * 0.8), 'Minion aura: Wrath', ModFlag.Attack),
        mkMod('LightningDamage', 'MORE', 23, 'Minion aura: Wrath', ModFlag.Spell)]);
    }
    if (selectedRelic === 'GuardianRelicAll' || selectedRelic === 'GuardianRelicCold') {
      addAura('Hatred', [mkMod('PhysicalDamageGainAsCold', 'BASE', 43, 'Minion aura: Hatred')]);
    }
  }

  // PoE 1 Support Spectre Auras (`gem.skillMinion`, `<Build><Spectre id="..."/>` -> `rawInputs.spectreIds`,
  // and per-Spectre independent buff toggles `rawInputs.activeSpectreBuffs` / `rawInputs.disabledSpectreBuffs`):
  // Only activate when an enabled `Raise Spectre` active gem is present in an active skill group,
  // respect upstream PoB 1 `raiseSpectreEnableBuffs !== false`, and never double-count a canonical aura
  // already affecting the player from their own skills or Party.
  if (build.game === 'poe1' && build.config.rawInputs?.raiseSpectreEnableBuffs !== false) {
    const parseCsvIds = (raw: unknown): string[] =>
      typeof raw === 'string'
        ? raw
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
    const resolveSpectreTailKey = resolvePoe1SpectreTailKey;
    const poe1LinearInterp = (
      actorLevel: number,
      req1: number,
      val1: number,
      req2: number,
      val2: number,
    ): number => {
      if (req2 === req1) return Math.round(val1);
      return Math.round(val1 + ((val2 - val1) * (actorLevel - req1)) / (req2 - req1));
    };

    const bankSpectreIds = parseCsvIds(build.config.rawInputs?.spectreIds);
    const activeSpectreBuffIds = parseCsvIds(build.config.rawInputs?.activeSpectreBuffs);
    const disabledSpectreKeys = new Set(
      parseCsvIds(build.config.rawInputs?.disabledSpectreBuffs).map(resolveSpectreTailKey),
    );
    const activeRaiseSpectreGems: Array<{
      skillMinion?: string;
      enableGlobal1?: boolean;
      enableGlobal2?: boolean;
      monsterLevel: number;
    }> = [];
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      if (grp.slot) {
        if (!isSlotActiveForWeaponSet(grp.slot, build.activeWeaponSet, build.game)) continue;
      }
      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = lookupGem('poe1', gm.gemId);
        if (gd && /^raise spectre/i.test(gd.name.en)) {
          const item = grp.slot ? build.items[build.equipped[grp.slot] ?? ''] : undefined;
          const rules = item ? parseSocketedGemBonuses([...item.implicits, ...item.explicits]) : [];
          const level = Math.min(40, gm.level + resolveGemBonuses(gd, playerDb, rules).levelBonus);
          // Upstream PoB1 Data/Skills/act_int.lua RaiseSpectre levels[1..40] raised_spectre_level table
          const RAISE_SPECTRE_MINION_LEVELS: ReadonlyArray<number> = [
            0, 28, 31, 34, 37, 40, 42, 44, 46, 48, 50,
            52, 54, 56, 58, 60, 62, 64, 66, 68, 70,
            72, 73, 75, 76, 78, 79, 81, 82, 84, 85,
            86, 87, 88, 89, 90, 91, 92, 93, 94, 95,
          ];
          const fallbackMinionLevel = RAISE_SPECTRE_MINION_LEVELS[Math.max(1, Math.min(40, level))] ?? 70;
          activeRaiseSpectreGems.push({
            skillMinion:
              gm.skillMinion && !/^(?:none|nil)$/i.test(gm.skillMinion.trim())
                ? gm.skillMinion.trim()
                : undefined,
            // Legacy spectre toggles are unrelated to the non-global
            // Raise Spectre grant. A missing XML slot 2 must not mute curses.
            enableGlobal1: gd.grants?.length ? undefined : gm.enableGlobal1,
            enableGlobal2: gd.grants?.length ? undefined : gm.enableGlobal2,
            monsterLevel: Number(gd.levelScaling?.[level]?.skillData?.minionLevel ?? fallbackMinionLevel),
          });
        }
      }
    }
    const resolvedSpectrePairs: Array<{
      sid: string;
      specGem: (typeof activeRaiseSpectreGems)[number];
    }> = [];
    let bankCursor = 0;
    for (const specGem of activeRaiseSpectreGems) {
      if (specGem.skillMinion) {
        resolvedSpectrePairs.push({ sid: specGem.skillMinion, specGem });
      } else if (bankCursor < bankSpectreIds.length) {
        resolvedSpectrePairs.push({ sid: bankSpectreIds[bankCursor++]!, specGem });
      }
    }
    if (activeRaiseSpectreGems.length > 0 && activeSpectreBuffIds.length > 0) {
      const bestSpecGem = activeRaiseSpectreGems.reduce((best, cur) =>
        cur.monsterLevel > best.monsterLevel ? cur : best,
      );
      for (const extraSid of activeSpectreBuffIds) {
        resolvedSpectrePairs.push({ sid: extraSid, specGem: bestSpecGem });
      }
    }
    if (resolvedSpectrePairs.length > 0) {
      const applySpectreAura = (canonicalAura: string, source: string, mods: Mod[]) => {
        if (activeAurasAffectingPlayer.has(canonicalAura)) return;
        activeAurasAll.add(canonicalAura);
        activeAurasAffectingPlayer.add(canonicalAura);
        const noSpace = canonicalAura.replace(/\s+/g, '');
        playerDb.setCondition(`AffectedBy${noSpace}`, true);
        playerDb.addMods(mods.map((m) => ({ ...m, source })));
        minionDb.addMods(mods.map((m) => ({ ...m, source })));
      };
      const seenSpectreKeys = new Set<string>();
      for (const { sid, specGem } of resolvedSpectrePairs) {
        const key = resolveSpectreTailKey(sid);
        if (!key || seenSpectreKeys.has(key) || disabledSpectreKeys.has(key)) continue;
        seenSpectreKeys.add(key);
        const mLv = specGem?.monsterLevel ?? 70;
        if (key === 'admiralhigh_' || key === 'admiralhigh' || key === 'admiralmid__' || key === 'admiralmid') {
          // Perfect Naval Officer / Naval Officer: AzmeriAdmiralPrecision (upstream Data/Skills/spectre.lua)
          const isPerfect = key === 'admiralhigh_' || key === 'admiralhigh';
          const label = isPerfect ? 'Perfect Naval Officer' : 'Naval Officer';
          const precEff = poe1MonsterSpellDamage(mLv, 15, 0.0070000002160668);
          const precAcc = Math.round(precEff * 0.55150002241135);
          const precCritInc = Math.round(precEff * 0.054299999028444);
          applySpectreAura('Precision', `Spectre: Precision (${label})`, [
            { name: 'Accuracy', type: 'BASE', value: precAcc, flags: 0, keywordFlags: 0, source: '' },
            { name: 'CritChance', type: 'INC', value: precCritInc, flags: 0, keywordFlags: 0, source: '' },
          ]);
          if (isPerfect) {
            const coldMod: Mod = {
              name: 'ColdDamageTaken',
              type: 'INC',
              value: -5,
              flags: 0,
              keywordFlags: 0,
              source: 'Spectre: Perfect Naval Officer',
            };
            playerDb.addMod(coldMod);
            minionDb.addMod(coldMod);
          }
        } else if (key === 'casterdemonhigh' || key === 'casterdemonmid') {
          const isPerfect = key === 'casterdemonhigh';
          const label = isPerfect ? 'Perfect Pain Artist' : 'Pain Artist';
          const critMultiMod: Mod = {
            name: 'CritMultiplier',
            type: 'BASE',
            value: 30,
            flags: 0,
            keywordFlags: 0,
            source: `Spectre: ${label}`,
          };
          playerDb.addMod(critMultiMod);
          minionDb.addMod(critMultiMod);
          if (isPerfect) {
            // Perfect Pain Artist: AzmeriCasterDemonSpellDamageAura (Zealotry, linear interp Lv 0..80)
            const spellMore = poe1LinearInterp(mLv, 0, 10, 80, 12);
            const spellCritInc = poe1LinearInterp(mLv, 0, 20, 80, 29);
            applySpectreAura('Zealotry', 'Spectre: Zealotry (Perfect Pain Artist)', [
              { name: 'Damage', type: 'MORE', value: spellMore, flags: ModFlag.Spell, keywordFlags: 0, source: '' },
              { name: 'CritChance', type: 'INC', value: spellCritInc, flags: ModFlag.Spell, keywordFlags: 0, source: '' },
            ]);
          }
        } else if (key === 'robotargusmid' || key === 'robotargushigh' || key === 'robotargushigh__') {
          minionDb.addMods([
            { ...mkMod('Damage', 'INC', 100, 'Spectre: Hulking Miscreation'), tags: [{ type: 'Condition' as const, var: 'MinionConstruct' }] },
            { ...mkMod('Speed', 'INC', 30, 'Spectre: Hulking Miscreation'), tags: [{ type: 'Condition' as const, var: 'MinionConstruct' }] },
          ]);
        } else if (key === 'geofrihigh' || key === 'geofrimid_' || key === 'geofrilow') {
          const blasLabel =
            key === 'geofrihigh'
              ? 'Perfect Blasphemer'
              : key === 'geofrimid_'
                ? 'Blasphemer'
                : 'Imperfect Blasphemer';
          if (key !== 'geofrilow') {
            const damage = poe1MonsterSpellDamage(mLv, 1.5, 0.028000000864267);
            applySpectreAura('Smite', `Spectre: Smite (${blasLabel})`, [
              ...['Min', 'Max'].map((suffix, i) => ({
                ...mkMod('Lightning' + suffix, 'BASE', Math.round(damage * (i ? 1.9 : 0.1)), ''),
                tags: [{ type: 'Condition' as const, var: 'AffectedByVaalSmite', neg: true }],
              })),
            ]);
          }
          // Upstream Data/Spectres.lua + Data/Skills/spectre.lua `TalismanT1Vulnerability`:
          // 25% PhysicalDamageTaken INC & 25% BleedChance across Low/Mid/High Blasphemer when curses enabled.
          if (
            build.config.rawInputs?.raiseSpectreEnableCurses !== false &&
            specGem?.enableGlobal2 !== false &&
            !activeAurasAll.has('Vulnerability')
          ) {
            activeAurasAll.add('Vulnerability');
            enemyDb.addMod(mkMod('PhysicalDamageTaken', 'INC', 25, `Spectre: Vulnerability (${blasLabel})`));
            playerDb.addMod(mkMod('BleedChance', 'BASE', 25, `Spectre: Vulnerability (${blasLabel})`));
            minionDb.addMod(mkMod('BleedChance', 'BASE', 25, `Spectre: Vulnerability (${blasLabel})`));
          }
        } else if (key === 'kudukuhigh' || key === 'kudukumid') {
          // Perfect Spirit of Fortune / Spirit of Fortune: AzmeriKudukuWrath (monster-level scaled)
          const isPerfect = key === 'kudukuhigh';
          const label = isPerfect ? 'Perfect Spirit of Fortune' : 'Spirit of Fortune';
          const wrathEff = poe1MonsterSpellDamage(mLv, 2, 0.028500000014901);
          const wrathMin = Math.round(wrathEff * 0.019999999552965);
          const wrathMax = Math.round(wrathEff * 0.28000000119209);
          applySpectreAura('Wrath', `Spectre: Wrath (${label})`, [
            { name: 'LightningDamage', type: 'MORE', value: 18, flags: ModFlag.Spell, keywordFlags: 0, source: '' },
            { name: 'LightningMin', type: 'BASE', value: wrathMin, flags: ModFlag.Attack, keywordFlags: 0, source: '' },
            { name: 'LightningMax', type: 'BASE', value: wrathMax, flags: ModFlag.Attack, keywordFlags: 0, source: '' },
          ]);
          if (isPerfect && playerDb.sum('BASE', 'LightningLuckyHitsChance') < 100) {
            playerDb.addMod({
              name: 'LightningLuckyHitsChance',
              type: 'BASE',
              value: 100,
              flags: 0,
              keywordFlags: 0,
              source: 'Spectre: Perfect Spirit of Fortune (Lucky Lightning)',
            });
          }
        } else if (key === 'vikinghigh') {
          // Perfect Forest Warrior: AllyModifier Condition:Onslaught (+20% Attack/Cast/Move Speed, unscalable).
          const hasActiveOnslaught = playerDb
            .calcStat('MovementSpeed')
            .sources.some((s) => s.type === 'INC' && /onslaught/i.test(s.source));
          playerDb.setCondition('Onslaught', true);
          if (!hasActiveOnslaught) {
            const src = 'Spectre: Onslaught (Perfect Forest Warrior)';
            playerDb.addMods([
              { name: 'Speed', type: 'INC', value: 20, flags: ModFlag.Attack, keywordFlags: 0, source: src },
              { name: 'Speed', type: 'INC', value: 20, flags: ModFlag.Cast, keywordFlags: 0, source: src },
              { name: 'MovementSpeed', type: 'INC', value: 20, flags: 0, keywordFlags: 0, source: src },
            ]);
          }
        } else if (key === 'turtlehigh' || key === 'turtlemid_' || key === 'turtlemid') {
          const isPerfect = key === 'turtlehigh';
          if (isPerfect) {
            // Perfect Guardian Turtle: AzmeriTurtleDetermination (44% MORE Armour + monster-level scaled BASE Armour)
            // Upstream PoB1 Data/Skills/spectre.lua:12252 & CalcTools.lua:207-214
            const turtleBaseArmour = Math.round(
              poe1MonsterSpellDamage(mLv, 15, 0.025000000372529) * 0.31400001049042,
            );
            if (!specGem || specGem.enableGlobal1 !== false) {
              applySpectreAura('Determination', 'Spectre: Determination (Perfect Guardian Turtle)', [
                { name: 'Armour', type: 'MORE', value: 44, flags: 0, keywordFlags: 0, source: '' },
                { name: 'Armour', type: 'BASE', value: turtleBaseArmour, flags: 0, keywordFlags: 0, source: '' },
              ]);
            }
          }
          if (!specGem || specGem.enableGlobal1 !== false) {
            playerDb.addMod({
              name: 'PhysicalDamageReduction',
              type: 'BASE',
              value: isPerfect ? 5 : 3,
              flags: 0,
              keywordFlags: 0,
              source: isPerfect ? 'Spectre: Perfect Guardian Turtle' : 'Spectre: Guardian Turtle',
            });
          }
        } else if (key === 'tigerhigh') {
          // Perfect Forest Tiger: Haste (19% INC Attack/Cast Speed, 13% INC Movement Speed)
          applySpectreAura('Haste', 'Spectre: Haste (Perfect Forest Tiger)', [
            { name: 'Speed', type: 'INC', value: 19, flags: ModFlag.Attack, keywordFlags: 0, source: '' },
            { name: 'Speed', type: 'INC', value: 19, flags: ModFlag.Cast, keywordFlags: 0, source: '' },
            { name: 'MovementSpeed', type: 'INC', value: 13, flags: 0, keywordFlags: 0, source: '' },
          ]);
        } else if (key === 'hydrahigh_' || key === 'hydrahigh') {
          // Perfect Hydra: Hatred (20% Phys as Extra Cold, 16% MORE Cold Damage)
          applySpectreAura('Hatred', 'Spectre: Hatred (Perfect Hydra)', [
            { name: 'PhysicalDamageGainAsCold', type: 'BASE', value: 20, flags: 0, keywordFlags: 0, source: '' },
            { name: 'ColdDamage', type: 'MORE', value: 16, flags: 0, keywordFlags: 0, source: '' },
          ]);
        } else if (key === 'harvestbirdhigh' || key === 'harvestbirdmid') {
          // Perfect Primal Thunderbird: AzmeriBirdGrace (30% MORE Evasion + monster-level BASE Evasion) + Screech (-20% Lightning Exposure)
          if (key === 'harvestbirdhigh') {
            const graceBaseEva = Math.round(poe1MonsterSpellDamage(mLv, 15, 0.025000000372529));
            applySpectreAura('Grace', 'Spectre: Grace (Perfect Primal Thunderbird)', [
              { name: 'Evasion', type: 'MORE', value: 30, flags: 0, keywordFlags: 0, source: '' },
              { name: 'Evasion', type: 'BASE', value: graceBaseEva, flags: 0, keywordFlags: 0, source: '' },
            ]);
          }
          enemyDb.addMod({
            name: 'LightningExposure',
            type: 'BASE',
            value: -20,
            flags: 0,
            keywordFlags: 0,
            source: 'Spectre: Screech (Primal Thunderbird)',
          });
          enemyDb.setCondition('LightningExposure', true);
          playerDb.setCondition('EnemyLightningExposure', true);
        } else if (key === 'oakhigh' || key === 'oakmid') {
          // Perfect Warlord / Warlord: AzmeriOakVitality (monster-level scaled Life Regen/s, matching PoB1 LuaJIT)
          const label = key === 'oakhigh' ? 'Perfect Warlord' : 'Warlord';
          const vitPerMin = Math.round(
            poe1MonsterSpellDamage(mLv, 315, 0.0070000002160668) * 0.2301000058651,
          );
          applySpectreAura('Vitality', `Spectre: Vitality (${label})`, [
            { name: 'LifeRegen', type: 'BASE', value: vitPerMin / 60, flags: 0, keywordFlags: 0, source: '' },
          ]);
        } else if (key === 'goddesshigh') {
          // Perfect Judgemental Spirit: AzmeriGoddessDiscipline (monster-level scaled ES + 30% ES Recharge)
          const discBaseEs = Math.round(poe1MonsterSpellDamage(mLv, 5, 0.0089999996125698));
          applySpectreAura('Discipline', 'Spectre: Discipline (Perfect Judgemental Spirit)', [
            { name: 'EnergyShield', type: 'BASE', value: discBaseEs, flags: 0, keywordFlags: 0, source: '' },
            { name: 'EnergyShieldRecharge', type: 'INC', value: 30, flags: 0, keywordFlags: 0, source: '' },
          ]);
        } else if (key === 'hailrakehigh') {
          // Perfect Frozen Cannibal: AzmeriHailrakeColdResistAura (Purity of Ice, linear interp Lv 1..80)
          const coldRes = poe1LinearInterp(mLv, 1, 20, 80, 31);
          const coldResMax = poe1LinearInterp(mLv, 1, 0, 80, 1);
          applySpectreAura('Purity of Ice', 'Spectre: Purity of Ice (Perfect Frozen Cannibal)', [
            { name: 'ColdResist', type: 'BASE', value: coldRes, flags: 0, keywordFlags: 0, source: '' },
            ...(coldResMax > 0
              ? [{ name: 'ColdResistMax', type: 'BASE' as const, value: coldResMax, flags: 0, keywordFlags: 0, source: '' }]
              : []),
          ]);
        } else if (key === 'firefuryhigh_' || key === 'firefuryhigh') {
          // Perfect Fiery Cannibal: AzmeriFirefuryFireResistAura (Purity of Fire, linear interp Lv 1..80)
          const fireRes = poe1LinearInterp(mLv, 1, 20, 80, 31);
          const fireResMax = poe1LinearInterp(mLv, 1, 0, 80, 1);
          applySpectreAura('Purity of Fire', 'Spectre: Purity of Fire (Perfect Fiery Cannibal)', [
            { name: 'FireResist', type: 'BASE', value: fireRes, flags: 0, keywordFlags: 0, source: '' },
            ...(fireResMax > 0
              ? [{ name: 'FireResistMax', type: 'BASE' as const, value: fireResMax, flags: 0, keywordFlags: 0, source: '' }]
              : []),
          ]);
        } else if (key === 'tentacleminionhigh') {
          // Perfect Eldritch Eye: AzmeriTentacleMinionLightningResistAura (Purity of Lightning, linear interp Lv 1..80)
          const lightRes = poe1LinearInterp(mLv, 1, 20, 80, 31);
          const lightResMax = poe1LinearInterp(mLv, 1, 0, 80, 1);
          applySpectreAura('Purity of Lightning', 'Spectre: Purity of Lightning (Perfect Eldritch Eye)', [
            { name: 'LightningResist', type: 'BASE', value: lightRes, flags: 0, keywordFlags: 0, source: '' },
            ...(lightResMax > 0
              ? [{ name: 'LightningResistMax', type: 'BASE' as const, value: lightResMax, flags: 0, keywordFlags: 0, source: '' }]
              : []),
          ]);
        } else if (key === 'manaphantasmhigh' || key === 'manaphantasmmid') {
          // Perfect Primal Demiurge / Primal Demiurge: AzmeriPhantasmClarity (1139/min = 18.98/s Mana Regen)
          const label = key === 'manaphantasmhigh' ? 'Perfect Primal Demiurge' : 'Primal Demiurge';
          applySpectreAura('Clarity', `Spectre: Clarity (${label})`, [
            { name: 'ManaRegen', type: 'BASE', value: 1139 / 60, flags: 0, keywordFlags: 0, source: '' },
          ]);
        } else if (key === 'animatedswordhigh_' || key === 'animatedswordhigh' || key === 'animatedswordmid') {
          // Perfect Dancing Sword / Dancing Sword: +20% Impale Chance (+30% Impale Effect for Perfect)
          const isPerfect = key !== 'animatedswordmid';
          const src = isPerfect ? 'Spectre: Perfect Dancing Sword' : 'Spectre: Dancing Sword';
          const mods: Mod[] = [
            mkMod('ImpaleChance', 'BASE', 20, src),
            ...(isPerfect ? [mkMod('ImpaleEffect', 'INC', 30, src)] : []),
          ];
          playerDb.addMods(mods);
          minionDb.addMods(mods);
        } else if (key === 'megaskeletonhigh') {
          // Perfect Runic Skeleton: PlayerModifier 5% More Attack Physical Damage
          playerDb.addMod({
            name: 'PhysicalDamage',
            type: 'MORE',
            value: 5,
            flags: ModFlag.Attack,
            keywordFlags: 0,
            source: 'Spectre: Perfect Runic Skeleton',
          });
        } else if (key === 'dualstrikedemonhigh') {
          // Perfect Slashing Horror: PlayerModifier 5% Physical Damage as Extra Fire
          playerDb.addMod(mkMod('PhysicalDamageGainAsFire', 'BASE', 5, 'Spectre: Perfect Slashing Horror'));
        } else if (key === 'minerlargecommanderbreachspectre') {
          // They of Tul: Snow Cloak (+15% Chance to Avoid All Damage)
          const src = 'Spectre: Snow Cloak (They of Tul)';
          const avoidMods = [
            mkMod('AvoidPhysicalDamageChance', 'BASE', 15, src),
            mkMod('AvoidFireDamageChance', 'BASE', 15, src),
            mkMod('AvoidColdDamageChance', 'BASE', 15, src),
            mkMod('AvoidLightningDamageChance', 'BASE', 15, src),
            mkMod('AvoidChaosDamageChance', 'BASE', 15, src),
          ];
          playerDb.addMods(avoidMods);
          minionDb.addMods(avoidMods);
        } else if (key === 'hellionbreachhowlspectre') {
          // Xoph's Favoured: Empowering Howl (+20% Physical Damage as Extra Fire)
          const src = "Spectre: Empowering Howl (Xoph's Favoured)";
          playerDb.addMod(mkMod('PhysicalDamageGainAsFire', 'BASE', 20, src));
          minionDb.addMod(mkMod('PhysicalDamageGainAsFire', 'BASE', 20, src));
        } else if (key === 'monkeychiefbloodenrage') {
          // Carnage Chieftain: Mass Frenzy (3 Frenzy Charges to minions, and to player if not already enabled)
          if (!build.config.rawInputs?.minionsUseFrenzyCharges) {
            minionDb.addMods([
              mkMod('Speed', 'INC', 12, 'Spectre: Mass Frenzy (Carnage Chieftain)'),
              mkMod('Damage', 'MORE', 12, 'Spectre: Mass Frenzy (Carnage Chieftain)'),
            ]);
          }
          if (!build.config.useFrenzyCharges) {
            playerDb.addMods([
              mkMod('Speed', 'INC', 12, 'Spectre: Mass Frenzy (Carnage Chieftain)', ModFlag.Attack | ModFlag.Cast),
              mkMod('Damage', 'MORE', 12, 'Spectre: Mass Frenzy (Carnage Chieftain)'),
            ]);
          }
        } else if (key === 'monkeychiefpowerenrage') {
          // Host Chieftain: Mass Power (3 Power Charges to minions, and to player if not already enabled)
          if (!build.config.rawInputs?.minionsUsePowerCharges) {
            minionDb.addMod(mkMod('CritChance', 'INC', 150, 'Spectre: Mass Power (Host Chieftain)'));
          }
          if (!build.config.usePowerCharges) {
            playerDb.addMod(mkMod('CritChance', 'INC', 150, 'Spectre: Mass Power (Host Chieftain)'));
          }
        } else if (
          key === 'crusaderarenamaster' ||
          key === 'adjudicatorgrandmasterspectre' ||
          key === 'arenamaster'
        ) {
          // Arena Master: Arena Master's Presence (+20% Attack/Cast/Move Speed & +20% Increased Damage to Allies)
          const src = 'Spectre: Arena Master';
          playerDb.addMods([
            mkMod('Speed', 'INC', 20, src, ModFlag.Attack),
            mkMod('Speed', 'INC', 20, src, ModFlag.Cast),
            mkMod('MovementSpeed', 'INC', 20, src),
            mkMod('Damage', 'INC', 20, src),
          ]);
          minionDb.addMods([
            mkMod('Speed', 'INC', 20, src),
            mkMod('MovementSpeed', 'INC', 20, src),
            mkMod('Damage', 'INC', 20, src),
          ]);
        } else if (key === 'hellscapepaleelite1' || key === 'hellscapepaleelite2spectre') {
          // Pale Seraphim: Thunder Web Debuff (+15% increased Damage Taken on Enemies)
          enemyDb.addMod(mkMod('DamageTaken', 'INC', 15, 'Spectre: Pale Seraphim'));
        } else if (key === 'demonbosshigh') {
          // Perfect Blood Demon: AzmeriDemonPhysicalDamageAura (Pride, linear interp Lv 1..80: min 15..17, max 30..34)
          if (!activeAurasAll.has('Pride')) {
            activeAurasAll.add('Pride');
            const prideEffCfg = String(build.config.rawInputs?.prideEffect ?? '').toLowerCase();
            const prideVal =
              prideEffCfg === 'initial' || prideEffCfg === 'min'
                ? poe1LinearInterp(mLv, 1, 15, 80, 17)
                : poe1LinearInterp(mLv, 1, 30, 80, 34);
            enemyDb.addMod(mkMod('PhysicalDamageTaken', 'MORE', prideVal, 'Spectre: Pride (Perfect Blood Demon)'));
          }
        }
      }
    }
  }

  // PoE 2 Spectres & Companions: upstream PoB2 does not grant fabricated innate
  // player aura buffs by monster species (rare Beast Companion mods are rolled separately).

  // PoE 1 Phantasmal Might (`The Black Cane` / Reliquarian ascendancy: `Each Summoned Phantasm grants you Phantasmal Might`):
  // Matches upstream PoB 1 `Data/Skills/sup_int.lua` (`SupportSummonPhantasm`) & `other.lua` (`TriggeredSummonGhostOnKill`):
  // Each active Summon Phantasm / Triggered Summon Phantasm source grants Spell PhysicalMin/PhysicalMax per ActivePhantasmLimit,
  // scaled by BuffEffectOnSelf, with Congregation (`ActiveMinionLimit MORE`) & The Dark Monarch (`ActivePhantasmLimit MORE 100`).
  if (build.game === 'poe1' && playerDb.flag('PhantasmalMight')) {
    const PHANTASM_TABLE: ReadonlyArray<readonly [limit: number, min: number, max: number]> = [
      [5, 2, 3],    // L1
      [5, 3, 5],    // L2
      [5, 5, 8],    // L3
      [6, 6, 11],   // L4
      [6, 9, 14],   // L5
      [6, 12, 18],  // L6
      [7, 14, 21],  // L7
      [7, 17, 26],  // L8
      [7, 20, 29],  // L9
      [8, 21, 33],  // L10
      [8, 24, 36],  // L11
      [8, 26, 41],  // L12
      [9, 29, 44],  // L13
      [9, 32, 48],  // L14
      [9, 33, 51],  // L15
      [9, 35, 53],  // L16
      [10, 36, 56], // L17
      [10, 39, 59], // L18
      [10, 41, 62], // L19
      [10, 42, 65], // L20
      [11, 44, 66], // L21
      [11, 45, 68], // L22
      [11, 47, 69], // L23
      [11, 47, 72], // L24
      [11, 48, 74], // L25
      [12, 50, 75], // L26
      [12, 51, 77], // L27
      [12, 53, 80], // L28
      [12, 54, 81], // L29
      [12, 54, 83], // L30
      [12, 56, 84], // L31
      [13, 56, 84], // L32
      [13, 57, 86], // L33
      [13, 57, 87], // L34
    ];
    const CONGREGATION_MORE_BY_LV = [30, 34, 38, 42, 44, 46, 48, 50];
    let basePhantasmLimit = 0;
    let totalMinPerPhantasm = 0;
    let totalMaxPerPhantasm = 0;
    let hasTriggeredPhantasmGem = false;
    const phantasmSlots = new Set<string>();
    const congregationBySlot = new Map<string, number>();

    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      if (grp.slot) {
        if (!isSlotActiveForWeaponSet(grp.slot, build.activeWeaponSet, build.game)) continue;
      }
      const slotKey = grp.slot ?? grp.id;
      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = lookupGem('poe1', gm.gemId);
        const nameLower = (gd?.name.en ?? gm.gemId).toLowerCase();
        if (nameLower === 'congregation' || /congregation/i.test(gm.gemId)) {
          const cLv = Math.max(1, Math.min(CONGREGATION_MORE_BY_LV.length, gm.level || 1));
          const cMore = CONGREGATION_MORE_BY_LV[cLv - 1] ?? 30;
          congregationBySlot.set(slotKey, Math.max(congregationBySlot.get(slotKey) ?? 0, cMore));
        }
        const isTriggered =
          nameLower === 'triggered summon phantasm' || /triggered.*(?:phantasm|ghost)/i.test(gm.gemId);
        const isSupportPhantasm =
          !isTriggered &&
          (nameLower === 'summon phantasm' ||
            nameLower === 'summon phantasm support' ||
            /summon(?:phantasm|ghostonkill)/i.test(gm.gemId));
        if (isTriggered || isSupportPhantasm) {
          if (isTriggered) hasTriggeredPhantasmGem = true;
          const lv = Math.max(1, Math.min(PHANTASM_TABLE.length, gm.level || 20));
          const [lim, pMin, pMax] = PHANTASM_TABLE[lv - 1]!;
          basePhantasmLimit += lim;
          totalMinPerPhantasm += pMin;
          totalMaxPerPhantasm += pMax;
          phantasmSlots.add(slotKey);
        }
      }
    }

    // Fallback: Soulwrest equipped item line (`Trigger Level 25 Summon Phantasm Skill...`) if no explicit skill group was decoded
    let hasDarkMonarchDouble = false;
    for (const [slot, itemId] of Object.entries(build.equipped)) {
      if (!itemId) continue;
      if (!isSlotActiveForWeaponSet(slot, build.activeWeaponSet, build.game)) continue;
      const item = build.items[itemId];
      if (!item) continue;
      for (const line of collectCleanItemLines(item)) {
        if (/Maximum number of Summoned Phantasms is Doubled/i.test(line)) {
          hasDarkMonarchDouble = true;
        }
        if (!hasTriggeredPhantasmGem) {
          const mTrig = line.match(/Trigger Level (\d+) Summon Phantasm Skill/i);
          if (mTrig) {
            hasTriggeredPhantasmGem = true;
            const lv = Math.max(1, Math.min(PHANTASM_TABLE.length, Number(mTrig[1]) || 25));
            const [lim, pMin, pMax] = PHANTASM_TABLE[lv - 1]!;
            basePhantasmLimit += lim;
            totalMinPerPhantasm += pMin;
            totalMaxPerPhantasm += pMax;
            phantasmSlots.add(slot);
          }
        }
      }
    }

    if (basePhantasmLimit > 0 && totalMaxPerPhantasm > 0) {
      const dbBaseLim = playerDb.sum('BASE', 'ActivePhantasmLimit');
      let moreMult = playerDb.more('ActivePhantasmLimit');
      if (hasDarkMonarchDouble && moreMult < 1.99) {
        moreMult *= 2;
      }
      let bestCongMore = 0;
      for (const sk of phantasmSlots) {
        bestCongMore = Math.max(bestCongMore, congregationBySlot.get(sk) ?? 0);
      }
      if (bestCongMore > 0) {
        moreMult *= 1 + bestCongMore / 100;
      }
      const activePhantasmLimit = Math.floor((basePhantasmLimit + dbBaseLim) * moreMult + 1e-9);
      if (activePhantasmLimit > 0) {
        playerDb.setCondition('PhantasmalMight', true);
        playerDb.setStat('ActivePhantasmLimit', activePhantasmLimit);
        const buffEffect =
          Math.max(0, 1 + playerDb.sum('INC', 'BuffEffectOnSelf') / 100) *
          playerDb.more('BuffEffectOnSelf');
        const addedMin = Math.floor(totalMinPerPhantasm * activePhantasmLimit * buffEffect + 1e-9);
        const addedMax = Math.floor(totalMaxPerPhantasm * activePhantasmLimit * buffEffect + 1e-9);
        playerDb.addMods([
          {
            name: 'PhysicalMin',
            type: 'BASE',
            value: addedMin,
            flags: ModFlag.Spell,
            keywordFlags: 0,
            source: 'Phantasmal Might',
          },
          {
            name: 'PhysicalMax',
            type: 'BASE',
            value: addedMax,
            flags: ModFlag.Spell,
            keywordFlags: 0,
            source: 'Phantasmal Might',
          },
        ]);
      }
    }
  }

  // PASS 2: Watcher's Eye & Sublime Vision conditional jewel lines BEFORE CurseLimit resolution
  const watchersEyeLines: WatchersEyeEvaluatedLine[] = [];
  const watchersEyeMods: Mod[] = [];

  for (const jewel of jewelsToScan) {
    const lines = collectCleanItemLines(jewel);
    for (const line of lines) {
      const parsedCond = parseWatchersEyeCondition(line);
      if (!parsedCond) continue;

      const condKey = `AffectedBy${parsedCond.requiredAura.replace(/\s+/g, '')}`;
      const active =
        activeAurasAffectingPlayer.has(parsedCond.requiredAura) ||
        Boolean(playerDb.getEvalContext().conditions[condKey]) ||
        playerDb.flag(condKey);
      const mods = active
        ? parseWatchersEyeEffectLine(
            parsedCond.strippedModLine,
            `${jewel.name} (${parsedCond.requiredAura})`,
            build.game,
          )
        : [];

      if (active && mods.length > 0) {
        const jewelNameLower = jewel.name.trim().toLowerCase();
        const dedupedMods = mods.filter((m) => {
          const existingEntry = playerDb.entriesByPrefix(m.name).find(([k]) => k === m.name);
          const existing = existingEntry ? existingEntry[1] : [];
          return !existing.some(
            (em) =>
              em.type === m.type &&
              em.value === m.value &&
              em.source.toLowerCase().includes(jewelNameLower),
          );
        });
        if (dedupedMods.length > 0) {
          playerDb.addMods(dedupedMods);
          watchersEyeMods.push(...dedupedMods);
        }
      }

      watchersEyeLines.push({
        jewelName: jewel.name,
        rawLine: line,
        requiredAura: parsedCond.requiredAura,
        strippedModLine: parsedCond.strippedModLine,
        active,
        mods,
      });
    }
  }

  // PASS 3: Resolve CurseLimit (including EnemyCurseLimit from Whispers of Doom / Sublime Vision / gear) and evaluate Curses/Marks
  if (curseCandidates.length || curseOnHitEntries.length) ctx.refreshChargeLimits?.();
  curseLimit = playerDb.flag('CurseLimitIsMaximumPowerCharges')
    ? playerDb.getEvalContext().stats.PowerChargesMax ?? 3
    : Math.max(0, Math.round(playerDb.override('EnemyCurseLimit') ??
        (1 + playerDb.sum('BASE', ['AdditionalCurse', 'CurseLimit', 'EnemyCurseLimit']))));
  playerDb.setStat('EnemyCurseLimit', curseLimit);

  for (const cand of curseCandidates) {
    evaluateCandidate(cand);
  }

  // Gem curses have already claimed their slots. Item curses fill the remaining slots once per hex.
  if (build.game === 'poe2') {
    for (const entry of curseOnHitEntries) {
      const name = entry.curseName.toLowerCase();
      if (appliedHexCount >= curseLimit || appliedCurseNamesLower.has(name)) continue;
      const inc = baseCurseEffectPct + entry.effectPct + (perSkillEffectPct.get(name) ?? 0) +
        playerDb.sum('INC', ['CurseEffect:' + name, 'CurseEffect:' + entry.curseName]);
      // CalcSetup already includes the unique boss penalty in CurseEffectOnSelf.
      const mult = (1 + inc / 100) * playerDb.more('CurseEffect:' + name) *
        playerDb.more('CurseEffect', ModFlag.Spell, KeywordFlag.Curse) * enemyDb.more('CurseEffectOnSelf');
      if (!applyItemCurse(enemyDb, entry, mult)) continue;
      appliedHexCount++;
      appliedCurseNamesLower.add(name);
      enemyDb.setCondition('Cursed', true);
      playerDb.setCondition('EnemyCursed', true);
    }
  }

  // PoB gives the second and third rings lower priority than other equipment.
  if (build.game === 'poe1' && curseOnHitEntries.length > 0) {
    const itemCursePriority = (slot: string | undefined) => /^Ring [23]$/.test(slot ?? '') ? 8000 : 11000;
    const equipmentSlots = getRuleset('poe1').equipmentSlots;
    const slotOrder = (slot: EquipmentSlotId | undefined) => {
      const index = equipmentSlots.findIndex((candidate) => slot && candidate === getBaseWeaponSlotName(slot));
      return index < 0 ? equipmentSlots.length : index;
    };
    curseOnHitEntries.sort((a, b) => itemCursePriority(b.slot) - itemCursePriority(a.slot) ||
      (b.level ?? 1) - (a.level ?? 1) || b.effectPct - a.effectPct || slotOrder(a.slot) - slotOrder(b.slot));
    for (const entry of curseOnHitEntries) {
      const lowerCurse = entry.curseName.trim().toLowerCase();
      if (appliedCurseNamesLower.has(lowerCurse)) continue;
      if (appliedHexCount + appliedMarkCount >= curseLimit) continue;
      const cDef = resolveGemFromPobRef('poe1', { nameSpec: entry.curseName });
      if (!cDef) continue;
      const isMark = cDef.tags.some((t) => t.toLowerCase() === 'mark');
      if (!isMark && hexproofBlocks()) continue;
      if (isMark) {
        if (appliedMarkCount >= 1) continue;
        appliedMarkCount++;
      } else {
        if (appliedHexCount >= curseLimit) continue;
        appliedHexCount++;
      }
      appliedCurseNamesLower.add(lowerCurse);
      enemyDb.setCondition('Cursed', true);
      playerDb.setCondition('EnemyCursed', true);
      if (isMark) {
        enemyDb.setCondition('Marked', true);
        playerDb.setCondition('EnemyMarked', true);
      }
      const cmods = resolveAuraLevelCompiledMods(cDef, entry.level ?? 1);
      if (cmods && cmods.length > 0) {
        const enemyCmods = enemyCurseMods(cmods, enemyDb);
        const curseSpecificHitEff = (() => {
          const curseKeys: string[] = [];
          const curseLabel = cDef.name.en;
          if (curseLabel) {
            curseKeys.push(`CurseEffect:${curseLabel}`);
            const noSpace = curseLabel.replace(/[^A-Za-z0-9]/g, '');
            if (noSpace && noSpace !== curseLabel) curseKeys.push(`CurseEffect:${noSpace}`);
            if (noSpace) {
              curseKeys.push(`${noSpace}CurseEffect`);
              if (isMark) {
                curseKeys.push(`MarkEffect:${curseLabel}`);
                curseKeys.push(`MarkEffect:${noSpace}`);
                curseKeys.push(`${noSpace}MarkEffect`);
              }
            }
          }
          let dbCurseEff = 0;
          for (const ck of curseKeys) {
            const res = playerDb.calcStat(ck);
            for (const s of res.sources) {
              if (s.type !== 'INC' || typeof s.value !== 'number') continue;
              const normSrc = s.source.replace(/\s*\[Implicit\]$/i, '');
              if (perSkillEffectScannedSources.has(`${lowerCurse}|${normSrc}`)) continue;
              dbCurseEff += s.value;
            }
          }
          return (perSkillEffectPct.get(lowerCurse) ?? 0) + dbCurseEff;
        })();
        const totalEff =
          (isMark ? baseMarkEffectPct : baseCurseEffectPct) +
          entry.effectPct +
          curseSpecificHitEff;
        const mult = Math.max(0, 1 + totalEff / 100) * curseMore(lowerCurse, isMark);
        if (enemyCmods.length > 0) {
          injectCompiledGemMods(playerDb, enemyDb, minionDb, enemyCmods, `${entry.source} (${cDef.name.en})`, {
            game: 'poe1',
            effectMultiplier: mult,
            scaleMore: true,
          });
        }
      }
    }
  }

  if (appliedHexCount + appliedMarkCount > 0) {
    playerDb.setMultiplier('CurseOnEnemy', build.game === 'poe2' ? appliedHexCount : appliedHexCount + appliedMarkCount);
    enemyDb.setMultiplier('CurseOnSelf', appliedHexCount + appliedMarkCount);
  }

  // POST-PASS PoE 1 Global Utility Skills, Exposure, Combustion, Bonechill, Maim, Feeding Frenzy, and Pacts
  if (build.game === 'poe1') {
    // Non-aura GlobalEffects still apply when a different skill is selected.
    const published = new Set<string>();
    for (const group of build.skills) {
      if (!group.enabled || !isSlotActiveForWeaponSet(group.slot, build.activeWeaponSet, build.game)) continue;
      for (const gem of group.gems) {
        if (!gem.enabled || gem.enableGlobal1 === false || published.has(gem.gemId)) continue;
        if (!['poe1_mistyreflection', 'poe1_shatteringsteelaltx', 'poe1_supportmomentum',
          'poe1_bloodsacramentunique'].includes(gem.gemId)) continue;
        const def = lookupGem('poe1', gem.gemId);
        if (!def) continue;
        if (def.category === 'support' && !group.gems.some(other => {
          const active = other.enabled && lookupGem('poe1', other.gemId);
          return active && canSupportActiveSkill(def, active);
        })) continue;
        published.add(def.id);
        const mods = resolveGemLevelEntry(def, gem.level)?.compiledMods ?? def.compiledMods ?? [];
        if (def.id === 'poe1_bloodsacramentunique') {
          if (lifeReservations.some(entry => entry.gemId === def.id)) continue;
          // other.lua:716 reserves 2% per stage, missing from compact item skills.
          const maxStages = Number(mods.find(mod => mod.name === 'Multiplier:BloodSacramentMaxStages')?.value ?? 1);
          const stages = Math.max(1, gem.stageCount ?? group.stageCount ?? maxStages);
          const multiplier = group.gems.reduce((product, other) => {
            const support = other.enabled && lookupGem('poe1', other.gemId);
            if (!support || !canSupportActiveSkill(support, def)) return product;
            return product * Number(resolveGemLevelEntry(support, other.level)?.skillData?.supportCostMultiplier ??
              support.skillData?.supportCostMultiplier ?? poe1CostMultiplier(support.id, other.level));
          }, 1);
          const reservationIncPct = globalReservationInc(true);
          const basePct = 2 * stages;
          const amounts = computeReservationAmounts(basePct, 0, multiplier, globalLifeResEff, maxLife, reservationIncPct);
          lifeReservations.push({ gemId: def.id, gemName: def.name.en, pool: 'Life', basePct, baseFlat: 0,
            multiplier, localEfficiencyPct: 0, reservationIncPct, ...amounts, zeroedByBlessing: false });
          totalLifeReservedPct += amounts.effectivePct;
          totalLifeReservedFlat += amounts.effectiveFlat;
          continue;
        }
        const globals = mods.map(identifyGrantLine).filter(mod => mod.target === 'enemy' || mod.target === 'player');
        injectCompiledGemMods(playerDb, enemyDb, minionDb, globals, `Aura/Buff: ${def.name.en}`, {
          game: 'poe1', sourceId: grantSourceId(gem),
        });
      }
    }
    // 1. PoE 1 Exposure (strongest base per element across items, skills, and Heraldry; deduplicated with cfg.enemy*Exposure)
    const extraExposure = playerDb.sum('BASE', 'ExtraExposure');
    const exposureEffMult = Math.max(0, 1 + playerDb.sum('INC', 'ExposureEffect') / 100);
    const heraldryMap: Record<'Fire' | 'Cold' | 'Lightning', string> = {
      Fire: 'AffectedByHeraldOfAsh',
      Cold: 'AffectedByHeraldOfIce',
      Lightning: 'AffectedByHeraldOfThunder',
    };
    for (const el of ['Fire', 'Cold', 'Lightning'] as const) {
      const heraldryBase =
        playerDb.flag(`HeraldryExposure:${el}`) &&
        (playerDb.getEvalContext().conditions[heraldryMap[el]] ||
          playerDb.getEvalContext().conditions[heraldryMap[el].replace('Of', 'of')])
          ? 10
          : 0;
      const masterBase = playerDb.flag(`MasterOfElementExposure:${el}`) ? 10 : 0;
      const bestBase = Math.max(
        itemExposureBase[el],
        ...enemyDb
          .calcStat(`${el}Exposure`)
          .sources.filter((s) => s.type === 'BASE')
          .map((s) => Math.abs(Number(s.value))),
        ...playerDb
          .calcStat(`${el}Exposure`)
          .sources.filter((s) => s.type === 'BASE')
          .map((s) => Math.abs(Number(s.value))),
        skillExposureBase[el],
        heraldryBase,
        masterBase,
      );
      if (bestBase <= 0) continue;
      const cfgAlreadySet =
        el === 'Fire'
          ? Boolean(build.config.enemyFireExposure)
          : el === 'Cold'
            ? Boolean(build.config.enemyColdExposure)
            : Boolean(build.config.enemyLightningExposure);
      const elExtraExposure = extraExposure + playerDb.sum('BASE', `Extra${el}Exposure`);
      const fullPen = Math.floor((bestBase + elExtraExposure) * exposureEffMult + 1e-9);
      const base10Pen = Math.floor((10 + elExtraExposure) * exposureEffMult + 1e-9);
      const penToAdd = cfgAlreadySet ? Math.max(0, fullPen - base10Pen) : fullPen;
      if (penToAdd > 0) {
        enemyDb.addMod(
          mkMod(`${el}Resist`, 'BASE', -penToAdd, `${el} Exposure (${bestBase}% base)`),
        );
      }
      if (!cfgAlreadySet) {
        playerDb.setCondition(`Enemy${el}Exposure`, true);
        playerDb.setCondition('EnemyExposure', true);
        enemyDb.setCondition(`${el}Exposure`, true);
        enemyDb.setCondition('Exposure', true);
      }
    }

    // 2. Combustion Support (-10% Enemy Fire Resistance strictly when enemy is Ignited, CalcPerform.lua:2863-2873)
    const enemyIgnitedForCombustion = Boolean(
      build.config.rawInputs?.conditionEnemyIgnited ||
        (build.config as { enemyIgnited?: boolean }).enemyIgnited,
    );
    if (hasCombustionGroup && enemyIgnitedForCombustion) {
      enemyDb.addMod(mkMod('FireResist', 'BASE', -10, 'Support: Combustion'));
    }

    // 3. Non-Skitterbots Bonechill Support (PoE 3.25+: Cold Damage Taken increased by Chill Effect,
    // including Bonechill's own (24 + level)% increased Chill Effect from sup_int.lua:566)
    if (nonSkitterBonechillFound && !skitterbotAppliedBonechill) {
      const rawChillInput = build.config.rawInputs?.conditionEnemyChilledEffect;
      const chillEffMult = Math.max(
        0,
        1 +
          (playerDb.sum('INC', 'EnemyChillEffect') +
            nonSkitterBonechillAilmentInc +
            nonSkitterBonechillLevel) /
            100,
      );
      const areaChillVal = Math.min(30, Math.floor(10 * chillEffMult + 1e-9));
      const chillVal =
        typeof rawChillInput === 'number' && rawChillInput > 0
          ? Math.max(nonSkitterBonechillHasChillingArea ? areaChillVal : 0, Math.min(40, Math.floor(rawChillInput)))
          : areaChillVal;
      if (
        chillVal > 0 &&
        (nonSkitterBonechillHasChillingArea ||
          (typeof rawChillInput === 'number' && rawChillInput > 0) ||
          Boolean(build.config.rawInputs?.conditionEnemyChilled))
      ) {
        enemyDb.addMod(mkMod('ColdDamageTaken', 'INC', chillVal, 'Support: Bonechill'));
        playerDb.setCondition('EnemyChilled', true);
        enemyDb.setCondition('Chilled', true);
      }
    }

    // 4. Secondary-skill Maim Support (+10% Enemy Physical Damage Taken when Maimed)
    if (!mainGroupHasMaim && secondaryGroupMaimBonus > 0) {
      enemyDb.addMod({
        ...mkMod('PhysicalDamageTaken', 'INC', secondaryGroupMaimBonus, 'Support: Maim'),
        tags: [{ type: 'Condition', var: 'Maimed' }],
      });
    }

    // 5. Feeding Frenzy Support on minion groups (+10% more Minion Damage, +10% inc Minion Speed)
    if (
      hasFeedingFrenzyMinionGroup &&
      build.config.rawInputs?.buffFeedingFrenzy === true &&
      !hasStatSource(minionDb, 'Damage', 'MORE', 'Feeding Frenzy')
    ) {
      minionDb.addMod(mkMod('Damage', 'MORE', 10, 'Buff: Feeding Frenzy'));
      minionDb.addMod(mkMod('Speed', 'INC', 10, 'Buff: Feeding Frenzy', ModFlag.Attack));
      minionDb.addMod(mkMod('Speed', 'INC', 10, 'Buff: Feeding Frenzy', ModFlag.Spell));
    }

    // 6. Pact of Beidat / Ghorr / K'Tash / Lycia (CalcOffence.lua:2922-2969 uptime-scaled MORE Damage)
    if (activePacts.length > 0) {
      const mainGrp = build.skills[mainGroupIndex];
      const mainActiveInst = mainGrp?.gems.find((g) => {
        if (!g.enabled) return false;
        const d = lookupGem('poe1', g.gemId);
        return Boolean(d && d.category === 'active');
      });
      const mainActiveDef = mainActiveInst ? lookupGem('poe1', mainActiveInst.gemId) : undefined;
      if (mainActiveDef) {
        const mTags = new Set(mainActiveDef.tags.map((t) => t.toLowerCase()));
        const isMainSpell = mTags.has('spell') && !mTags.has('brand');
        if (isMainSpell) {
          const isMainVaal = mTags.has('vaal') || /^vaal\s+/i.test(mainActiveDef.name.en);
          const isMainChannel = mTags.has('channelling') || mTags.has('channeling');
          const isMainProjOrChainOrArea =
            mTags.has('projectile') || mTags.has('chaining') || mTags.has('area');
          const isMainDot =
            mTags.has('damage_over_time') ||
            mTags.has('dot') ||
            mainActiveDef.skillTypes?.some(type => /^DamageOverTime$/i.test(type)) ||
            Boolean(mainActiveDef.skillData?.baseDotDamage);

          // Estimate main spell cast speed & repeats for PoB Pact uptime calculation
          // (CalcOffence.lua:2940 includes ActionSpeed + Onslaught/Frenzy cast speed)
          const baseCastTime = Math.max(0.1, mainActiveDef.castTime ?? 0.7);
          let spellSpdInc = playerDb.sum('INC', 'Speed', ModFlag.Spell, KeywordFlag.Spell);
          const spellSpdMore = playerDb.more('Speed', ModFlag.Spell, KeywordFlag.Spell);
          const actionSpeedMult = calcActionSpeedMod(playerDb, build.game);
          const hasOnslaughtSpeedAlready = hasStatSource(playerDb, 'Speed', 'INC', 'Onslaught');
          if (!hasOnslaughtSpeedAlready) {
            const hasSilverFlask = Object.entries(build.equipped).some(([slot, itemId]) => {
              if (!itemId || !/^Flask\s+\d$/i.test(slot)) return false;
              const it = build.items[itemId];
              return Boolean(it && /\bsilver flask\b/i.test(`${it.name} ${it.baseName}`));
            });
            if (build.config.onslaught || playerDb.getEvalContext().conditions.Onslaught || hasSilverFlask) {
              const onslaughtEff = Math.max(0, 1 + playerDb.sum('INC', 'OnslaughtEffect') / 100);
              spellSpdInc += Math.floor(20 * onslaughtEff + 1e-9);
            }
          }
          if (!hasStatSource(playerDb, 'Speed', 'INC', 'Frenzy')) {
            spellSpdInc += (playerDb.getEvalContext().stats.FrenzyCharges ?? 0) * 4;
          }
          let echoSpeedMult = 1;
          let repeats = 1;
          for (const gem of mainGrp?.gems ?? []) {
            if (!gem.enabled) continue;
            const def = lookupGem('poe1', gem.gemId);
            const name = def ? stripSupportSuffix(def.name.en) : '';
            if (!def || !['spell echo', 'awakened spell echo', 'greater spell echo'].includes(name)) continue;
            const level = gem.level + resolveGemBonuses(def, playerDb, []).levelBonus;
            const mods = resolveAuraLevelCompiledMods(def, level) ?? [];
            const speed = mods.filter((m) => m.name === 'Speed' && m.type === 'MORE' && typeof m.value === 'number');
            echoSpeedMult *= speed.length ? speed.reduce((mult, m) => mult * (1 + Number(m.value) / 100), 1) : 1.54;
            const count = mods.find((m) => m.name === 'RepeatCount' && m.type === 'BASE');
            repeats += typeof count?.value === 'number' ? count.value : name === 'greater spell echo' ? 2 : 1;
          }
          const estMainSpeed =
            (1 / baseCastTime) *
            Math.max(0.1, 1 + spellSpdInc / 100) *
            spellSpdMore *
            actionSpeedMult *
            echoSpeedMult;
          const empoweredUseRate = estMainSpeed / repeats;
          const pactMaxHit = Boolean(build.config.rawInputs?.conditionPactMaxHit) || build.config.rawInputs?.pactMode === 'MAX';

          const appliedPactKeys = new Set<string>();
          for (const pact of activePacts) {
            if (appliedPactKeys.has(pact.key)) continue;
            const applies =
              (pact.key === 'Beidat' && !isMainVaal && !isMainChannel && isMainProjOrChainOrArea) ||
              (pact.key === 'Ghorr' && !isMainVaal && isMainDot) ||
              (pact.key === 'Ktash' && isMainVaal) ||
              (pact.key === 'Lycia' && !isMainVaal && isMainChannel);
            if (!applies) continue;
            appliedPactKeys.add(pact.key);

            const baseCd = pact.key === 'Ktash' ? 6 : 4;
            const qualCdr = pact.key === 'Ktash' ? Math.floor(pact.effQuality * 0.5) : 0;
            const totalCdr = Math.max(
              -50,
              playerDb.sum('INC', 'CooldownRecovery') + pact.groupCdrInc + qualCdr,
            );
            const cooldown = baseCd / Math.max(0.1, 1 + totalCdr / 100);
            const pactCastRate =
              (1 / 0.8) * Math.max(0.1, 1 + spellSpdInc / 100) * spellSpdMore * actionSpeedMult;
            const pactCastTime = 1 / Math.min(pactCastRate, 30.303);
            const count =
              pact.key === 'Beidat'
                ? 6 + Math.floor(pact.effQuality * 0.1 + 1e-9)
                : pact.key === 'Ktash'
                  ? 1
                  : 3;
            const uptime =
              empoweredUseRate <= 0
                ? 1
                : Math.min(1, count / empoweredUseRate / (cooldown + pactCastTime));
            const effectMult = pactMaxHit ? 1 : uptime;
            if (pact.key === 'Beidat') {
              playerDb.addMod(mkMod('BeidatPactEffect', 'BASE', effectMult, 'Pact of Beidat uptime'));
            }
            const rawMore =
              pact.key === 'Beidat'
                ? 15 + pact.effLevel
                : pact.key === 'Ktash'
                  ? 9 + pact.effLevel
                  : 40;
            const scaledMore = Math.round(rawMore * effectMult * 100) / 100;
            if (scaledMore > 0) {
              const modFlags = pact.key === 'Ghorr' ? ModFlag.Dot : 0;
              const modKw = pact.key === 'Beidat' ? KeywordFlag.Hit | KeywordFlag.Ailment : 0;
              const modTags =
                pact.key === 'Ktash'
                  ? [{ type: 'SkillType' as const, skillType: 'Vaal' }]
                  : undefined;
              playerDb.addMod({
                ...mkMod('Damage', 'MORE', scaledMore, `Uptime Scaled ${pact.name}`, modFlags, modKw),
                ...(modTags ? { tags: modTags } : {}),
              });
            }
          }
        }
      }
    }
  }

  const countedAuraNames = new Set(auras.filter((aura) => {
    if (!aura.isAura || !aura.appliesToPlayer) return false;
    const def = lookupGem(build.game, aura.gemId);
    return build.game !== 'poe1' || !def?.skillTypes?.length ||
      def.skillTypes.some((type) => type.toLowerCase() === 'aura');
  }).map((aura) => (aura.canonicalAuraName ?? aura.gemName).replace(/^Vaal\s+/i, '').toLowerCase()));

  if (build.game === 'poe1') {
    reconcilePoe1StrongestScorch(build, playerDb, enemyDb);
    applyPoe1PlayerResistancesToMinions(playerDb, minionDb);
  }

  return {
    playerDb,
    minionDb,
    enemyDb,
    hasHandOfPhrecia: auraRestrict.onlyAllies || aurasOnlyAffectYouAndLinked,
    activeAurasAffectingPlayer,
    activeAurasAffectingMinions,
    activeAurasAll,
    auras,
    auraCountAffectingPlayer: countedAuraNames.size,
    manaReservations,
    lifeReservations,
    totalManaReservedPct: Math.round(totalManaReservedPct * 100) / 100,
    totalManaReservedFlat,
    totalLifeReservedPct: Math.round(totalLifeReservedPct * 100) / 100,
    totalLifeReservedFlat,
    totalSpiritReserved: build.game === 'poe2'
      ? evaluateSpiritReservations(build, playerDb, Math.round(playerDb.calcStat('Spirit').total)).total
      : totalSpiritReserved,
    watchersEyeLines,
    watchersEyeMods,
  };
}

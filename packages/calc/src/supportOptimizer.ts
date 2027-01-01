import { type Build, type CalcOutput, type GameId, type GemDefinition, type GemInstance } from '@webpob/core';
import { getGemById, getGemsForGame } from '@webpob/data';
import { resolveGemLevelEntry } from './calcSharedHelpers.js';
import { AdvisorResultCache, prepareBuildOffenceRunner } from './engine.js';
import { canSupportActiveSkill, resolveCompatibleSupports } from './supportCompatibility.js';

export interface RankSupportGemsOptions {
  /** Optional socketed support `instanceId` to simulate replacing in-place instead of adding a new link. */
  replaceInstanceId?: string;
  /** Include compatible supports with zero or negative DPS change (for full support picker sorting). */
  includeNonPositive?: boolean;
}

export interface RankedSupportRecommendation {
  gem: GemDefinition;
  simulatedLevel: number;
  dpsDelta: number;
  dpsDeltaPct: number;
  newTotalDps: number;
  manaCostDelta: number;
  spiritCostDelta: number;
}

export function normalizeSupportFamily(enName: string): string {
  return enName
    .replace(/^(?:Awakened|Greater|Vaal|Anomalous|Divergent|Phantasmal)\s+/i, '')
    .replace(/\s+Support$/i, '')
    .replace(/\s+(?:I|II|III|IV|V)$/i, '')
    .trim()
    .toLowerCase();
}

export function defaultSupportGemLevel(gem: GemDefinition): number {
  if (gem.game === 'poe2') return 1;
  const tagsLower = gem.tags.map((t) => t.toLowerCase());
  if (tagsLower.includes('awakened') || /^Awakened\s+/i.test(gem.name.en)) return 5;
  if (tagsLower.includes('exceptional')) return 3;
  return 20;
}

function isSocketableSupportCandidate(sup: GemDefinition): boolean {
  if (sup.category !== 'support') return false;
  // Exclude internal unspaced engine pseudo-supports (e.g. SupportMetaCastOnBlockPlayer)
  if (!/\s/.test(sup.name.en) && /(?:Support|Player)$/.test(sup.name.en)) {
    return false;
  }
  // When official PoB altIds are present, require a real socketable SupportGem / SkillGem identifier
  // (excludes item-only triggers like Asenath's Chant, Cospri's Malice, Mjolner, Poet's Pen).
  if (sup.altIds && sup.altIds.length > 0) {
    if (!sup.altIds.some((id) => /(?:SupportGem|SkillGem)/i.test(id))) {
      return false;
    }
  }
  const supTags = new Set(sup.tags.map((t) => t.toLowerCase()));
  if (supTags.has('exceptional') || supTags.has('low_max_level') || supTags.has('vaal')) {
    return false;
  }
  const hasPayload =
    sup.stats.length > 0 ||
    (sup.compiledMods?.length ?? 0) > 0 ||
    Boolean(sup.levelScaling && Object.keys(sup.levelScaling).length > 0) ||
    (sup.spiritReservation ?? 0) > 0;
  return hasPayload;
}

function isPureBuffActive(def: GemDefinition): boolean {
  if (def.isAuraOrBuff) return true;
  const types = def.skillTypes ?? [];
  if (types.includes('Buff') && types.includes('Persistent')) {
    const dealsDirectDamage =
      Boolean(def.baseDamage && Object.keys(def.baseDamage).length > 0) ||
      (def.attackDamageMultiplierPct ?? 0) > 0 ||
      Boolean(def.minionBase) ||
      (def.parts?.length ?? 0) > 0 ||
      /^poe1_raisespectre|^poe2_(?:summonspectre|summonbeast|tamebeast)/i.test(def.id);
    if (!dealsDirectDamage) return true;
  }
  return false;
}

function getTotalSpiritCost(out: CalcOutput): number {
  if (out.game !== 'poe2') return 0;
  if (out.defence.spiritReservations) {
    return out.defence.spiritReservations.reduce((sum, entry) => sum + entry.reserved, 0);
  }
  return Math.max(out.defence.spiritReserved, out.defence.spirit - out.defence.spiritUnreserved);
}

function estimateLinkedManaCost(
  game: GameId,
  activeDef: GemDefinition,
  activeLevel: number,
  compatibleSupports: ReadonlyArray<{ gem: GemDefinition; level: number }>,
): number {
  if (
    activeDef.isAuraOrBuff ||
    activeDef.manaReservationPct ||
    activeDef.manaReservationFlat ||
    (activeDef.spiritReservation ?? 0) > 0
  ) {
    return 0;
  }
  const lvEntry = resolveGemLevelEntry(activeDef, activeLevel);
  const rawBaseMana = lvEntry?.manaCost ?? activeDef.manaCost ?? 0;
  if (rawBaseMana <= 0) return 0;
  const scaledBase =
    lvEntry?.manaCost !== undefined
      ? rawBaseMana
      : rawBaseMana * Math.pow(1.09, Math.max(0, activeLevel - 20));

  let mult = 1;
  let incPct = 0;
  for (const sup of compatibleSupports) {
    const supLv = resolveGemLevelEntry(sup.gem, sup.level);
    const cmods = supLv?.compiledMods ?? sup.gem.compiledMods ?? [];
    let hasExplicitCostMore = false;
    for (const cm of cmods) {
      if (typeof cm.value !== 'number' || (cm.tags && cm.tags.length > 0)) continue;
      if (cm.name === 'Cost' || cm.name === 'ManaCost') {
        if (cm.type === 'MORE') {
          mult *= Math.max(0, 1 + cm.value / 100);
          hasExplicitCostMore = true;
        } else if (cm.type === 'INC') {
          incPct += cm.value;
        }
      }
    }
    if (game === 'poe1') {
      const supMult = Number(
        supLv?.skillData?.supportCostMultiplier ?? sup.gem.skillData?.supportCostMultiplier ?? 1,
      );
      if (Number.isFinite(supMult) && supMult > 0) {
        mult *= supMult;
      }
    } else if (!hasExplicitCostMore) {
      mult *= 1.12;
    }
  }
  return Math.max(0, Math.round(scaledBase * mult * Math.max(0, 1 + incPct / 100)));
}

const supportRankings = new AdvisorResultCache<RankedSupportRecommendation>();

/**
 * Ranks compatible support gems for a target skill group by live simulated Total DPS gain
 * (inspired by desktop Path of Building's "Sort gems by DPS" dropdown).
 * Supports both PoE 1 (normal + Lv.5 Awakened supports) and PoE 2 (tiered + Spirit supports),
 * as well as both "Add new support" and "Replace existing support" (`options.replaceInstanceId`).
 */
export function rankSupportGemsForGroup(
  build: Build,
  groupId: string,
  limit = 10,
  options: RankSupportGemsOptions = {},
): RankedSupportRecommendation[] {
  return supportRankings.rank(build, { groupId, options }, limit, () => evaluateSupports(build, groupId, options));
}

function evaluateSupports(build: Build, groupId: string, options: RankSupportGemsOptions): RankedSupportRecommendation[] {
  const group = build.skills.find((g) => g.id === groupId);
  if (!group) return [];

  const enabledGemsWithDefs = group.gems
    .filter((gi) => gi.enabled)
    .map((gi) => ({ inst: gi, def: getGemById(build.game, gi.gemId) }))
    .filter((x): x is { inst: GemInstance; def: GemDefinition } => Boolean(x.def));

  const damagingActives = enabledGemsWithDefs.filter(
    (x) => x.def.category === 'active' && !isPureBuffActive(x.def),
  );
  const buffActives = enabledGemsWithDefs.filter(
    (x) => x.def.category === 'active' && isPureBuffActive(x.def),
  );

  const activePool = damagingActives.length > 0 ? damagingActives : buffActives;
  if (activePool.length === 0) return [];

  const pickIdx = Math.max(
    0,
    Math.min(activePool.length - 1, (group.mainActiveSkillIndex ?? 1) - 1),
  );
  const chosenActive = activePool[pickIdx]!;
  const activeDef = chosenActive.def;
  const activeInst = chosenActive.inst;
  const activeIsFromItem = Boolean(activeInst.fromItem || group.source?.startsWith('Item:'));

  const replaceId = options.replaceInstanceId;
  const retainedGroupGems = replaceId
    ? group.gems.filter((g) => g.instanceId !== replaceId)
    : group.gems;

  const existingIds = new Set(retainedGroupGems.map((g) => g.gemId));
  const existingFamilies = new Set(
    retainedGroupGems
      .map((g) => getGemById(build.game, g.gemId))
      .filter((def): def is GemDefinition => Boolean(def && def.category === 'support'))
      .map((def) => normalizeSupportFamily(def.name.en)),
  );

  // Resolve Pass-1 effective SkillTypes & MinionSkillTypes (including Spectre/Companion types)
  const retainedSupports = retainedGroupGems
    .filter((g) => g.enabled)
    .map((g) => ({ instance: g, gem: getGemById(build.game, g.gemId) }))
    .filter((x): x is { instance: GemInstance; gem: GemDefinition } =>
      Boolean(x.gem && x.gem.category === 'support'),
    );

  const compatState = resolveCompatibleSupports(activeDef, retainedSupports, {
    activeInstance: activeInst,
    activeIsFromItem,
  });

  // Evaluate baseline: if the group has a damaging active skill, evaluate this group as mainSkillGroupId;
  // otherwise (pure aura / Spirit buff group), evaluate its impact on the build's mainSkillGroupId.
  const evalMainGroupId = damagingActives.length > 0 ? groupId : build.mainSkillGroupId;
  const baseBuild: Build =
    build.mainSkillGroupId === evalMainGroupId
      ? build
      : { ...build, mainSkillGroupId: evalMainGroupId };
  const runner = prepareBuildOffenceRunner(baseBuild);
  const baseOut = runner.baseline;
  // Align DPS objective with itemOptimizer (`fullDps ?? totalDps`) whenever Full DPS is active
  // and this group contributes to Full DPS (either marked `includeInFullDps` or a pure buff/aura
  // group evaluated against the build's overall offence). Standalone damaging groups excluded
  // from Full DPS fall back to their own `totalDps` so support deltas remain responsive.
  const useFullDpsObjective =
    baseOut.offence.fullDps !== undefined &&
    (Boolean(group.includeInFullDps) || damagingActives.length === 0);
  const readDps = (out: CalcOutput): number =>
    useFullDpsObjective ? (out.offence.fullDps ?? out.offence.totalDps) : out.offence.totalDps;
  const baseDps = readDps(baseOut);
  const baseSpiritCost = getTotalSpiritCost(baseOut);

  const baselineAllSupports = group.gems
    .filter((g) => g.enabled)
    .map((g) => ({ instance: g, gem: getGemById(build.game, g.gemId) }))
    .filter((x): x is { instance: GemInstance; gem: GemDefinition } =>
      Boolean(x.gem && x.gem.category === 'support'),
    );
  const baselineCompatSupports = resolveCompatibleSupports(activeDef, baselineAllSupports, {
    activeInstance: activeInst,
    activeIsFromItem,
  }).compatible.map((x) => ({ gem: x.gem, level: x.instance.level }));
  const baseManaCost =
    damagingActives.length > 0
      ? estimateLinkedManaCost(build.game, activeDef, activeInst.level, baselineCompatSupports)
      : baseOut.offence.manaCost;

  const candidates = getGemsForGame(build.game).filter(
    (g) =>
      isSocketableSupportCandidate(g) &&
      !existingIds.has(g.id) &&
      !existingFamilies.has(normalizeSupportFamily(g.name.en)) &&
      canSupportActiveSkill(g, activeDef, {
        effectiveSkillTypes: compatState.effectiveSkillTypes,
        effectiveMinionSkillTypes: compatState.effectiveMinionSkillTypes,
        activeIsFromItem,
      }),
  );

  const seenNames = new Set<string>();
  const results: RankedSupportRecommendation[] = [];

  for (const sup of candidates) {
    const normName = sup.name.en.replace(/\s+Support$/i, '').toLowerCase();
    if (seenNames.has(normName)) continue;
    seenNames.add(normName);

    const simLevel = defaultSupportGemLevel(sup);
    const simGemInst: GemInstance = {
      instanceId: replaceId ?? '__sim_sup__',
      gemId: sup.id,
      level: simLevel,
      quality: 0,
      enabled: true,
    };

    const nextSkills = baseBuild.skills.map((sg) => {
      if (sg.id !== groupId) return sg;
      if (replaceId && sg.gems.some((g) => g.instanceId === replaceId)) {
        return {
          ...sg,
          gems: sg.gems.map((g) => (g.instanceId === replaceId ? simGemInst : g)),
        };
      }
      return {
        ...sg,
        gems: [...sg.gems, simGemInst],
      };
    });

    const nextOut = runner.evaluateSkills(nextSkills);
    const nextDps = readDps(nextOut);
    const dpsDelta = nextDps - baseDps;
    if (!options.includeNonPositive && dpsDelta <= 0.5) continue;

    const dpsDeltaPct =
      baseDps > 0 ? Math.round((dpsDelta / baseDps) * 1000) / 10 : dpsDelta > 0 ? 100 : 0;
    const simCompatSupports = [
      ...compatState.compatible.map((x) => ({ gem: x.gem, level: x.instance.level })),
      { gem: sup, level: simLevel },
    ];
    const nextManaCost =
      damagingActives.length > 0
        ? estimateLinkedManaCost(build.game, activeDef, activeInst.level, simCompatSupports)
        : nextOut.offence.manaCost;
    const manaCostDelta = Math.round((nextManaCost - baseManaCost) * 100) / 100;
    const spiritCostDelta = Math.round((getTotalSpiritCost(nextOut) - baseSpiritCost) * 100) / 100;

    results.push({
      gem: sup,
      simulatedLevel: simLevel,
      dpsDelta: Math.round(dpsDelta * 100) / 100,
      dpsDeltaPct,
      newTotalDps: nextDps,
      manaCostDelta,
      spiritCostDelta,
    });
  }

  results.sort((a, b) => {
    if (b.dpsDelta !== a.dpsDelta) return b.dpsDelta - a.dpsDelta;
    return a.gem.name.en.localeCompare(b.gem.name.en);
  });
  return results;
}

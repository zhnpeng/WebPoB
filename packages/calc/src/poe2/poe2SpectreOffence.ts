/** PoE 2 Spectre, Beast Companion, and special summoned minion offence resolution. */
import {
  type DamageType,
  type GemDefinition,
  type GemInstance,
  type SkillGroup,
  type WeaponSetId,
  DAMAGE_TYPES,
  KeywordFlag,
  ModFlag,
  isSlotActiveForWeaponSet,
  isPoe2SquireGem,
} from '@webpob/core';
import {
  findSpectreCompanionEntry,
  getPoe2SpectreMonsterData,
  hasOfficialPoe2SpectresLoaded,
  type Poe2SpectreSkillData,
  type Poe2SpectreSkillLevelTier,
  type SpectreCompanionEntry,
} from '@webpob/data';
import {
  type MinionBaseProfile,
  clamp,
  POB_SERVER_TICK_SEC,
} from '../actorRuntimeTypes.js';
import { selectMinionAction, selectedSummonAction, type Poe2MinionAction } from './commandCadencePoe2.js';
import type { ModDB } from '../modDb.js';
import monsterReservations from './poe2MonsterReservations.json';

export const POE2_MINION_DAMAGE = [
  3.1099998950958, 4.4200000762939, 5.8200001716614, 7.3099999427795, 8.9200000762939, 10.630000114441, 12.460000038147, 14.420000076294,
  16.510000228882, 18.729999542236, 21.10000038147, 23.620000839233, 26.309999465942, 29.159999847412, 32.189998626709, 35.419998168945,
  38.830001831055, 42.459999084473, 46.310001373291, 50.389999389648, 54.709999084473, 59.290000915527, 64.139999389648, 69.269996643066,
  74.690002441406, 80.430000305176, 86.5, 92.910003662109, 99.690002441406, 106.83999633789, 114.40000152588, 122.37000274658,
  130.78999328613, 139.66999816895, 149.03999328613, 158.91000366211, 169.32000732422, 180.28999328613, 191.86000061035, 204.03999328613,
  216.86000061035, 230.36999511719, 244.60000610352, 259.57000732422, 275.32000732422, 291.89999389648, 309.33999633789, 327.69000244141,
  346.98001098633, 367.26998901367, 388.58999633789, 411.01000976562, 434.57000732422, 459.32000732422, 485.32998657227, 512.65997314453,
  541.34997558594, 571.48999023438, 603.14001464844, 636.36999511719, 671.26000976562, 707.86999511719, 746.29998779297, 786.63000488281,
  828.94000244141, 873.34002685547, 919.90997314453, 968.76000976562, 1019.9899902344, 1073.7199707031, 1130.0600585938, 1189.1300048828,
  1251.0600585938, 1315.9799804688, 1384.0300292969, 1455.3399658203, 1530.0799560547, 1608.4000244141, 1690.4599609375, 1776.4300537109,
  1866.5, 1960.8399658203, 2059.6599121094, 2163.1599121094, 2271.5600585938, 2385.0600585938, 2503.9099121094, 2628.3601074219,
  2758.6398925781, 2895.0300292969, 3037.8000488281, 3187.2399902344, 3343.6599121094, 3507.3500976562, 3678.6599121094, 3857.9299316406,
  4045.5100097656, 4241.7700195312, 4447.1098632812, 4661.9301757812,
] as const;

export function poe2MinionDamageAtLevel(gemLevel: number): number {
  return POE2_MINION_DAMAGE[Math.max(1, Math.min(40, Math.floor(gemLevel))) * 2 - 1]!;
}

// Hostile Spectre/Beast profiles retain the monster table before the allied damage fixup.
export const POE2_MONSTER_DAMAGE = [
  9.1599998474121, 10.260000228882, 11.390000343323, 12.569999694824, 13.779999732971, 15.029999732971, 16.319999694824, 17.64999961853,
  19.020000457764, 20.440000534058, 21.89999961853, 23.409999847412, 24.969999313354, 26.569999694824, 28.229999542236, 29.930000305176,
  31.690000534058, 33.5, 35.369998931885, 37.290000915527, 39.270000457764, 41.310001373291, 43.409999847412, 45.569999694824,
  47.799999237061, 50.090000152588, 52.450000762939, 54.880001068115, 57.369998931885, 59.939998626709, 62.590000152588, 65.309997558594,
  68.099998474121, 70.980003356934, 73.940002441406, 76.980003356934, 80.110000610352, 83.319999694824, 86.629997253418, 90.019996643066,
  93.51000213623, 97.099998474121, 100.79000091553, 104.56999969482, 108.45999908447, 112.45999908447, 116.56999969482, 120.7799987793,
  125.12000274658, 129.55999755859, 134.13000488281, 138.82000732422, 143.63999938965, 148.58000183105, 153.66000366211, 158.86999511719,
  164.21000671387, 169.69999694824, 175.33999633789, 181.11999511719, 187.05000305176, 193.13999938965, 199.38000488281, 205.78999328613,
  212.36000061035, 219.11000061035, 226.0299987793, 233.11999511719, 240.39999389648, 247.86000061035, 255.52000427246, 263.36999511719,
  271.42001342773, 279.67999267578, 288.14001464844, 296.82000732422, 305.7200012207, 314.83999633789, 324.19000244141, 333.7799987793,
  343.60000610352, 353.67001342773, 364.0, 374.57998657227, 385.42001342773, 396.5299987793, 407.92001342773, 419.57998657227,
  431.54000854492, 443.79000854492, 456.33999633789, 469.20001220703, 482.38000488281, 495.86999511719, 509.70001220703, 523.85998535156,
  538.36999511719, 553.22998046875, 568.46002197266, 584.04998779297,
] as const;

// Upstream PoB 2 calcLib actor-level snapshots, gem levels 1 through 40.
export const POE2_NAVIRA_DAMAGE = [
  [58, 86], [88, 131], [122, 183], [162, 243], [208, 311],
  [260, 390], [319, 479], [387, 581], [464, 696], [551, 827],
  [650, 975], [762, 1143], [887, 1331], [1029, 1544], [1188, 1782],
  [1367, 2050], [1568, 2351], [1792, 2688], [2044, 3066], [2325, 3488],
  [2639, 3959], [2990, 4485], [3382, 5072], [3818, 5727], [4304, 6456],
  [4844, 7267], [5446, 8169], [6115, 9172], [6858, 10286], [7682, 11524],
  [8598, 12897], [9613, 14420], [10739, 16108], [11986, 17980], [13368, 20052],
  [14898, 22347], [16591, 24887], [18464, 27696], [20536, 30803], [22825, 34238],
] as const;

// Upstream PoB 2 calcLib actor-level snapshots, gem levels 1 through 40.
export const POE2_KELARI_DAMAGE = [
  [20, 30], [31, 46], [43, 64], [57, 85], [73, 109],
  [91, 137], [112, 168], [136, 204], [163, 245], [194, 291],
  [229, 343], [268, 402], [312, 468], [362, 543], [418, 627],
  [481, 721], [551, 827], [630, 945], [719, 1078], [817, 1226],
  [928, 1392], [1051, 1577], [1189, 1783], [1342, 2013], [1513, 2270],
  [1703, 2555], [1915, 2872], [2150, 3225], [2411, 3616], [2701, 4051],
  [3023, 4534], [3380, 5070], [3776, 5663], [4214, 6321], [4700, 7050],
  [5238, 7857], [5833, 8750], [6492, 9737], [7220, 10830], [8025, 12037],
] as const;

// Upstream PoB 2 calcLib actor-level snapshots, gem levels 1 through 40.
export const POE2_STORM_MAGE_DAMAGE = [
  [1, 11], [1, 17], [1, 24], [2, 32], [2, 40],
  [3, 50], [3, 61], [4, 74], [5, 88], [5, 103],
  [6, 121], [7, 141], [9, 163], [10, 188], [11, 216],
  [13, 246], [15, 281], [17, 319], [19, 361], [21, 408],
  [24, 460], [27, 517], [31, 581], [34, 652], [38, 730],
  [43, 816], [48, 911], [53, 1016], [60, 1132], [66, 1260],
  [74, 1400], [82, 1555], [91, 1726], [101, 1913], [112, 2119],
  [123, 2346], [137, 2595], [151, 2869], [167, 3169], [184, 3499],
] as const;

const POE2_SPECTRE_GEM_RE = /^poe2_(?:summonspectre|bindspectre)$/i;
const POE2_COMPANION_GEM_RE = /^poe2_(?:summonbeast|tamebeast)$/i;
const POE2_SPECTRE_COMPANION_GEM_RE = /^poe2_(?:summonspectre|bindspectre|summonbeast|tamebeast)$/i;
// Upstream PoB2 `Data/Misc.lua` `data.gameConstants["SkillDamageBaseEffectiveness"]`.
const POE2_SKILL_DAMAGE_BASE_EFFECTIVENESS = 3.885209;

// ApplyTangmazuSwarmAuraPlayer (Winged Entropy) is the flock's default
// action. CalcTools interpolates each per-minute amount before division.
export function wingedEntropy(level: number, count: number) {
  const actor = clamp(level * 2, 1, 100) - 1;
  const effectiveness = POE2_SKILL_DAMAGE_BASE_EFFECTIVENESS * 7.1999998092651 *
    (1 + 0.25 * actor) * Math.pow(1 + 0.041499998420477, actor);
  const perSecond = (base: number) => Math.round(effectiveness * base) / 60 * (1 + clamp(count, 0, 30) * 0.05);
  return { ChaosDot: perSecond(26.666667660077), PhysicalDot: perSecond(6.6666669150194) };
}

export type Poe2MinionGemHint = Partial<
  Pick<
    GemInstance,
    'gemId' | 'count' | 'level' | 'quality' | 'spiritReservationOverride' | 'skillMinion' | 'skillMinionSkill' | 'nameSpec'
  >
>;

export interface Poe2SpellDamageBreakdown {
  physicalMin: number;
  physicalMax: number;
  elementalDamage?: Partial<Record<'Fire' | 'Cold' | 'Lightning' | 'Chaos', [number, number]>>;
}

export function isPoe2SpectreGemId(gemId?: string): boolean {
  return Boolean(gemId && POE2_SPECTRE_GEM_RE.test(gemId.trim()));
}

export function isPoe2CompanionGemId(gemId?: string): boolean {
  return Boolean(gemId && POE2_COMPANION_GEM_RE.test(gemId.trim()));
}

export function isPoe2SpectreOrCompanionGemId(gemId?: string): boolean {
  return Boolean(gemId && POE2_SPECTRE_COMPANION_GEM_RE.test(gemId.trim()));
}

/**
 * Returns `true` when a Companion gem (`poe2_tamebeast` / `poe2_summonbeast`) targets
 * a non-Beast monster (or an unknown category when official `poe2-spectres.json` is loaded).
 */
export function isPoe2DisallowedNonBeastCompanion(
  gem: Poe2MinionGemHint | undefined,
  resolvedEntry?: SpectreCompanionEntry,
): boolean {
  if (!gem || !isPoe2CompanionGemId(gem.gemId)) return false;
  const entry = resolvedEntry ?? findSpectreCompanionEntry('poe2', gem.skillMinion, gem.nameSpec);
  const official = getPoe2SpectreMonsterData(entry?.id ?? gem.skillMinion);
  if (official) {
    return official.cat !== 'Beast';
  }
  const category = entry?.monsterCategory;
  if (category !== undefined) {
    return category !== 'Beast';
  }
  if (hasOfficialPoe2SpectresLoaded()) {
    const rawId = gem.skillMinion?.trim();
    const hasExplicitSelection =
      Boolean(rawId && !/^(?:none|nil)$/i.test(rawId)) || Boolean(gem.nameSpec?.trim());
    if (hasExplicitSelection) return true;
  }
  return false;
}

export function selectPoe2SpectreSkill(
  catalogEntry: SpectreCompanionEntry,
  skillMinionSkill?: number,
): Poe2SpectreSkillData | undefined {
  const skills = catalogEntry.skills;
  if (!skills || skills.length === 0) return undefined;
  return selectMinionAction(skills, skillMinionSkill);
}

export function selectedPoe2MinionAction(
  gem?: Poe2MinionGemHint,
  effLevel?: number,
): Poe2MinionAction | undefined {
  if (!gem?.gemId) return undefined;
  if (!isPoe2SpectreOrCompanionGemId(gem.gemId)) {
    const effectiveGemLevel = effLevel ?? gem.level;
    return selectedSummonAction(
      gem.gemId,
      gem.skillMinionSkill,
      effectiveGemLevel === undefined ? undefined : clamp(Math.floor(effectiveGemLevel) * 2, 1, 100),
    );
  }
  const monster = findSpectreCompanionEntry('poe2', gem.skillMinion, gem.nameSpec);
  const skill = monster && selectPoe2SpectreSkill(monster, gem.skillMinionSkill);
  return skill && {
    id: skill.id,
    commandable: skill.stats?.includes('is_commandable_skill') ?? false,
    damaging: !isPoe2NonDamagingMonsterSkill(skill),
    cooldown: undefined, // Profile resolution uses the selected level tier.
  };
}

/**
 * Mirrors upstream PoB2 `CalcActiveSkill.lua:1201-1209`:
 * walks `grantedEffect.levels` and selects the highest tier with `levelRequirement <= minion.level`
 * (`actorLevel = clamp(gemLevel * 2, 1, 100)`).
 */
export function resolvePoe2SpectreSkillTier(
  skill: Poe2SpectreSkillData | undefined,
  gemLevel: number,
): Poe2SpectreSkillLevelTier | undefined {
  if (!skill?.levels?.length) return undefined;
  const actorLevel = clamp(Math.floor(gemLevel) * 2, 1, 100);
  let chosen = skill.levels[0];
  for (const tier of skill.levels) {
    if (tier.req > actorLevel) break;
    chosen = tier;
  }
  return chosen;
}

export function isPoe2NonDamagingMonsterSkill(skill: Poe2SpectreSkillData | undefined): boolean {
  if (!skill) return false;
  if (skill.dealsNoDamage || skill.isAura) return true;
  if (skill.isSpell && !skill.isAttack) {
    const hasSpellDamagesMap = Boolean(
      skill.spellDamages && Object.keys(skill.spellDamages).length > 0,
    );
    const hasExplicitSpellRoll =
      (skill.spellStaticMin !== undefined && skill.spellStaticMin > 0) ||
      (skill.spellStaticMax !== undefined && skill.spellStaticMax > 0) ||
      (skill.spellBaseEffectiveness !== undefined &&
        skill.spellBaseEffectiveness > 0 &&
        ((skill.spellMinRoll !== undefined && skill.spellMinRoll > 0) ||
          (skill.spellMaxRoll !== undefined && skill.spellMaxRoll > 0)));
    const hasHitOrDamageType = skill.skillTypes.some(
      (t) => t === 'Hit' || t === 'Damage' || t === 'DamageOverTime',
    );
    if (!hasSpellDamagesMap && !hasExplicitSpellRoll && !hasHitOrDamageType) return true;
  }
  return false;
}

/**
 * Computes PoE 2 monster spell base hit damage across all elements (`spellDamages`),
 * matching upstream PoB2 `CalcTools.lua:188-194`.
 * Never invents default `[0.8, 1.2]` rolls when a spell defines no damage rolls.
 */
export function computePoe2MonsterSpellDamage(
  skill: Poe2SpectreSkillData,
  gemLevel: number,
): Poe2SpellDamageBreakdown | undefined {
  const actorLevel = clamp(Math.floor(gemLevel) * 2, 1, 100);
  const linearEff = skill.spellLinearEffectiveness ?? skill.spellIncrementalEffectiveness ?? 0;
  // Never fall back expEff to spellIncrementalEffectiveness; upstream skills without
  // `damageIncrementalEffectiveness` scale linearly only.
  const expEff = skill.spellDamageIncrementalEffectiveness ?? 0;
  const availableEffectiveness =
    skill.spellBaseEffectiveness !== undefined && skill.spellBaseEffectiveness > 0
      ? POE2_SKILL_DAMAGE_BASE_EFFECTIVENESS *
        skill.spellBaseEffectiveness *
        (1 + linearEff * (actorLevel - 1)) *
        Math.pow(1 + expEff, actorLevel - 1)
      : 0;

  let physicalMin = 0;
  let physicalMax = 0;
  let elementalDamage:
    | Partial<Record<'Fire' | 'Cold' | 'Lightning' | 'Chaos', [number, number]>>
    | undefined;
  let hasAny = false;

  const addRoll = (dt: DamageType, minVal: number, maxVal: number) => {
    const mn = Math.max(0, Math.round(minVal));
    const mx = Math.max(0, Math.round(maxVal));
    hasAny = true;
    if (dt === 'Physical') {
      physicalMin += mn;
      physicalMax += mx;
    } else {
      elementalDamage ??= {};
      const prev = elementalDamage[dt];
      elementalDamage[dt] = prev ? [prev[0] + mn, prev[1] + mx] : [mn, mx];
    }
  };

  if (skill.spellDamages && Object.keys(skill.spellDamages).length > 0) {
    for (const dt of DAMAGE_TYPES) {
      const roll = skill.spellDamages[dt];
      if (!roll) continue;
      if (roll.staticMin !== undefined || roll.staticMax !== undefined) {
        addRoll(dt, roll.staticMin ?? roll.staticMax ?? 0, roll.staticMax ?? roll.staticMin ?? 0);
      } else if (
        availableEffectiveness > 0 &&
        (roll.minRoll !== undefined || roll.maxRoll !== undefined)
      ) {
        const minFactor = roll.minRoll ?? 0;
        const maxFactor = roll.maxRoll ?? minFactor;
        addRoll(dt, availableEffectiveness * minFactor, availableEffectiveness * maxFactor);
      }
    }
    return hasAny ? { physicalMin, physicalMax, elementalDamage } : undefined;
  }

  // Legacy single-element fallback (requires explicit static or roll factors; never invents [0.8, 1.2])
  const elem: DamageType = skill.spellElement ?? 'Cold';
  if (skill.spellStaticMin !== undefined || skill.spellStaticMax !== undefined) {
    addRoll(
      elem,
      skill.spellStaticMin ?? skill.spellStaticMax ?? 0,
      skill.spellStaticMax ?? skill.spellStaticMin ?? 0,
    );
    return { physicalMin, physicalMax, elementalDamage };
  }
  if (
    availableEffectiveness > 0 &&
    (skill.spellMinRoll !== undefined || skill.spellMaxRoll !== undefined)
  ) {
    const minFactor = skill.spellMinRoll ?? 0;
    const maxFactor = skill.spellMaxRoll ?? minFactor;
    addRoll(elem, availableEffectiveness * minFactor, availableEffectiveness * maxFactor);
    return { physicalMin, physicalMax, elementalDamage };
  }
  return undefined;
}

export function resolvePoe2MinionDpsMultiplier(gem: Poe2MinionGemHint | undefined): number {
  if (!gem || !isPoe2SpectreOrCompanionGemId(gem.gemId)) return 1;
  const catalogEntry = findSpectreCompanionEntry('poe2', gem.skillMinion, gem.nameSpec);
  if (!catalogEntry) return 1;
  if (isPoe2DisallowedNonBeastCompanion(gem, catalogEntry)) return 0;
  const selectedSkill = selectPoe2SpectreSkill(catalogEntry, gem.skillMinionSkill);
  if (isPoe2NonDamagingMonsterSkill(selectedSkill)) return 0;
  const mult = selectedSkill?.dpsMultiplier ?? catalogEntry.dpsMultiplier;
  return typeof mult === 'number' && Number.isFinite(mult) && mult > 0 ? mult : 1;
}

/**
 * Applies PoE 2 Spectre/Companion monster combat mods (`mMods`) and selected skill combat mods
 * (`damageMorePct`, `speedMorePct`, `speedIncPct`, `gainAs`, and non-damaging `DealNo*` flags)
 * onto the cloned `minionDb`.
 */
export function applyPoe2SpectreCombatMods(
  minionDb: ModDB,
  gem: Poe2MinionGemHint | undefined,
): void {
  if (!gem || !isPoe2SpectreOrCompanionGemId(gem.gemId)) return;
  const catalogEntry = findSpectreCompanionEntry('poe2', gem.skillMinion, gem.nameSpec);
  if (!catalogEntry) return;
  if (isPoe2DisallowedNonBeastCompanion(gem, catalogEntry)) return;

  const selectedSkill = selectPoe2SpectreSkill(catalogEntry, gem.skillMinionSkill);
  const skillLabel = selectedSkill?.name || selectedSkill?.id || catalogEntry.name.en;

  if (isPoe2NonDamagingMonsterSkill(selectedSkill)) {
    for (const dt of DAMAGE_TYPES) {
      minionDb.addMod({
        name: `DealNo${dt}`,
        type: 'FLAG',
        value: true,
        flags: 0,
        keywordFlags: 0,
        source: `Minion: Non-damaging skill (${skillLabel})`,
      });
    }
    return;
  }

  // Inherent monster modList offensive combat mods (`Spectres.lua`)
  if (catalogEntry.mMods?.length) {
    for (const cm of catalogEntry.mMods) {
      minionDb.addMod({
        name: cm.n,
        type: cm.t,
        value: cm.v,
        flags: cm.f ?? 0,
        keywordFlags: 0,
        source: `Monster: ${catalogEntry.name.en}`,
      });
    }
  }

  if (!selectedSkill) return;

  if (selectedSkill.damageMorePct !== undefined && selectedSkill.damageMorePct !== 0) {
    minionDb.addMod({
      name: 'Damage',
      type: 'MORE',
      value: selectedSkill.damageMorePct,
      flags: 0,
      keywordFlags: 0,
      source: `Monster Skill: ${skillLabel}`,
    });
  }
  if (selectedSkill.speedMorePct !== undefined && selectedSkill.speedMorePct !== 0) {
    minionDb.addMod({
      name: 'Speed',
      type: 'MORE',
      value: selectedSkill.speedMorePct,
      flags: 0,
      keywordFlags: 0,
      source: `Monster Skill: ${skillLabel}`,
    });
  }
  if (selectedSkill.speedIncPct !== undefined && selectedSkill.speedIncPct !== 0) {
    minionDb.addMod({
      name: 'Speed',
      type: 'INC',
      value: selectedSkill.speedIncPct,
      flags: 0,
      keywordFlags: 0,
      source: `Monster Skill: ${skillLabel}`,
    });
  }
  if (selectedSkill.gainAs) {
    for (const [key, value] of Object.entries(selectedSkill.gainAs)) {
      if (typeof value !== 'number' || !Number.isFinite(value) || value === 0) continue;
      const match = key.match(
        /^(Physical|Fire|Cold|Lightning|Chaos)As(Physical|Fire|Cold|Lightning|Chaos)$/,
      );
      if (!match) continue;
      minionDb.addMod({
        name: `${match[1]}DamageGainAs${match[2]}`,
        type: 'BASE',
        value,
        flags: 0,
        keywordFlags: 0,
        source: `Monster Skill: ${skillLabel}`,
      });
    }
  }
}

export const SKITTERING_STONE = {
  life: 1.5, armour: 0.6, fireResist: 30, coldResist: 0, lightningResist: 0, chaosResist: 0,
  damage: 1, damageSpread: 0.2, attackTime: 0.67, attackRange: 10, accuracy: 1, critChance: 5,
  baseDamageIgnoresAttackSpeed: true, limit: 'ActiveSkitteringStoneLimit', stunDuration: 2.444,
  skillList: ['MeleeAtAnimationSpeed'], minionSkillTypes: ['Attack', 'Hit', 'Area', 'Physical', 'Strike'],
} as const;

// OctopusParasiteExpedition in PoB 2 Data/Spectres.lua.
export const VERISIUM_OCTOPUS = {
  life: 1.2, evasion: 0.33, fireResist: 0, coldResist: 75, lightningResist: 0, chaosResist: 0,
  damage: 1.2, damageSpread: 0.2, attackTime: 1.5, attackRange: 14, accuracy: 1, critChance: 5,
  baseDamageIgnoresAttackSpeed: true, minionSkillTypes: ['Attack', 'Hit', 'Melee', 'Area', 'Cold'],
} as const;

interface Poe2MinionBaseProfile extends MinionBaseProfile {
  hitTimeOverride?: number;
}

/** Selected monster identity takes precedence over the summoning gem's default actor. */
export function resolvePoe2MinionProfile(
  gem: Poe2MinionGemHint | undefined,
  fallback?: MinionBaseProfile,
  effectiveLevel = 20,
): Poe2MinionBaseProfile | undefined {
  const isSpectreOrCompanionGem = isPoe2SpectreOrCompanionGemId(gem?.gemId);
  // Retain historical selections in build data, but never create an actor for
  // an explicit monster removed from the current upstream Spectres table.
  if (
    gem?.skillMinion?.startsWith('Metadata/Monsters/') &&
    isSpectreOrCompanionGem &&
    !getPoe2SpectreMonsterData(gem.skillMinion) &&
    !Object.hasOwn(monsterReservations, gem.skillMinion)
  ) {
    return undefined;
  }

  const level = clamp(Math.floor(effectiveLevel), 1, 40);
  if (gem?.gemId === 'poe2_skyfall') {
    const octopus = VERISIUM_OCTOPUS;
    const damage = Math.floor(poe2MinionDamageAtLevel(level)) * octopus.damage;
    return {
      ...octopus,
      physicalMin: 0,
      physicalMax: 0,
      elementalDamage: {
        Cold: [Math.floor(damage * (1 - octopus.damageSpread)), Math.floor(damage * (1 + octopus.damageSpread))],
      },
      attacksPerSecond: 1 / octopus.attackTime, critMultiplier: 200, baseLevel: level,
      limitStat: 'ActiveVerisiumOctopusLimit', baseLimit: 12,
      modFlags: ModFlag.Attack | ModFlag.Hit | ModFlag.Melee | ModFlag.Area,
      keywordFlags: KeywordFlag.Attack | KeywordFlag.Hit | KeywordFlag.Cold | KeywordFlag.Minion,
    };
  }
  if (gem?.gemId === 'poe2_wardboundminions') {
    // GSWardboundMinionBlast uses the minion's actor level for spell effectiveness.
    const levelsAboveOne = 2 * level - 1;
    const effectiveness = 3.885209 * 2 * (1 + 0.25 * levelsAboveOne) * Math.pow(1.041499998420477, levelsAboveOne);
    return {
      physicalMin: 0, physicalMax: 0,
      elementalDamage: { Cold: [Math.round(0.8 * effectiveness), Math.round(1.2 * effectiveness)] },
      isSpell: true, castTime: 1, attacksPerSecond: 0, critChance: 7, critMultiplier: 200, baseLevel: level,
      limitStat: 'WardboundLimit', baseLimit: 24,
      minionSkillTypes: ['Spell', 'Hit', 'Area', 'Cold'],
      modFlags: ModFlag.Spell | ModFlag.Cast | ModFlag.Hit | ModFlag.Area,
    };
  }
  const stoneId = gem?.gemId ?? '';
  if (/^poe2_(?:skitteringstonesupport(?:two)?|triggeredskitteringstone(?:onslam)?(?:player)?(?:two)?)$/i.test(stoneId)) {
    const stone = SKITTERING_STONE;
    // The animation sets the attack interval, but does not scale the base weapon damage.
    const damage = Math.floor(poe2MinionDamageAtLevel(level)) * stone.damage;
    return {
      ...stone, physicalMin: Math.floor(damage * (1 - stone.damageSpread)),
      physicalMax: Math.floor(damage * (1 + stone.damageSpread)),
      attacksPerSecond: 1 / stone.attackTime, critMultiplier: 200, baseLevel: level,
      limitStat: stone.limit, baseLimit: /two|onslam/i.test(stoneId) ? 12 : 8,
      modFlags: ModFlag.Attack | ModFlag.Hit | ModFlag.Melee,
    };
  }
  const action = selectedSummonAction(stoneId, gem?.skillMinionSkill);
  const water = gem?.gemId === 'poe2_ascendancysummonwaterdjinn';
  const sand = gem?.gemId === 'poe2_ascendancysummonsanddjinn';
  const stormMage = gem?.gemId === 'poe2_skeletalstormmage';
  if (water || (sand && action?.id === 'ExplosiveTeleportSandDjinn') || stormMage) {
    const table = water ? POE2_NAVIRA_DAMAGE : sand ? POE2_KELARI_DAMAGE : POE2_STORM_MAGE_DAMAGE;
    const range = table[level - 1]!;
    const dealsDamage = !water || action?.id === 'ChilledGroundBurstWaterDjinn';
    const damage: [number, number] = dealsDamage ? [range[0], range[1]] : [0, 0];
    return {
      ...fallback,
      physicalMin: sand ? damage[0] : 0,
      physicalMax: sand ? damage[1] : 0,
      elementalDamage: sand ? undefined : { [water ? 'Cold' : 'Lightning']: damage },
      baseLevel: level,
      attacksPerSecond: 0,
      castTime: water ? 1.2 : sand ? 0.8 : 1.25,
      cooldown: water || sand ? 5 : undefined,
      critChance: dealsDamage ? (water ? 12 : sand ? 15 : 9) : 0,
      critMultiplier: 200,
      isSpell: true,
      minionSkillTypes: water
        ? ['Spell', 'Area', 'Cold', 'Damage', 'Cooldown', 'AttackInPlace']
        : sand
          ? ['Spell', 'Area', 'Physical', 'Damage', 'Cooldown']
          : ['Spell', 'Area', 'AreaSpell', 'Lightning', 'Damage', 'Chains', 'Triggerable', 'Multicastable', 'Unleashable'],
      modFlags: ModFlag.Spell | ModFlag.Cast | ModFlag.Hit | ModFlag.Area,
    };
  }

  if (gem?.gemId === 'poe2_wildprotector' || gem?.gemId === 'poe2_skeletalbrute' || gem?.gemId === 'poe2_skeletalarsonist' || gem?.gemId === 'poe2_skeletalsniper') {
    let damage: number;
    let attackTime: number;
    let spread = 0.2;
    if (gem.gemId === 'poe2_wildprotector') {
      damage = 4.5;
      attackTime = 0.8 / 1.2;
    } else if (gem.gemId === 'poe2_skeletalbrute') {
      damage = 2.4;
      attackTime = 1.75;
      spread = 0.3;
    } else if (gem.gemId === 'poe2_skeletalarsonist') {
      damage = 0.7;
      attackTime = 1;
      spread = 0.3;
    } else {
      damage = 1.15;
      attackTime = 1.5;
      spread = 0.3;
    }
    const baseDamage = Math.floor(poe2MinionDamageAtLevel(level)) * damage;
    return {
      ...fallback,
      physicalMin: Math.floor(baseDamage * (1 - spread)),
      physicalMax: Math.floor(baseDamage * (1 + spread)),
      elementalDamage: undefined,
      baseDamage: undefined,
      attacksPerSecond: 1 / attackTime,
      critChance: 5,
      critMultiplier: 200,
      damageEffectivenessPct: damage * 100,
      baseLevel: level,
      poe2MonsterDamage: false,
      isSpell: false,
      minionSkillTypes:
        gem.gemId === 'poe2_skeletalarsonist'
          ? ['Attack', 'Projectile', 'Area', 'Grenade', 'Duration', 'Damage']
          : gem.gemId === 'poe2_skeletalsniper'
            ? ['Attack', 'Projectile', 'RangedAttack', 'Damage']
            : ['Attack', 'Melee', 'MeleeSingleTarget', 'Damage'],
      ...(gem.gemId === 'poe2_skeletalsniper'
        ? { modFlags: ModFlag.Attack | ModFlag.Projectile | ModFlag.Hit }
        : {}),
      ...(gem.gemId === 'poe2_skeletalarsonist'
        ? { conversions: { PhysicalToFire: 70 }, modFlags: ModFlag.Attack | ModFlag.Projectile | ModFlag.Area | ModFlag.Hit }
        : {}),
    };
  }

  if (!isSpectreOrCompanionGem) {
    return fallback;
  }

  const catalogEntry = findSpectreCompanionEntry('poe2', gem?.skillMinion, gem?.nameSpec);
  if (isPoe2DisallowedNonBeastCompanion(gem, catalogEntry)) {
    return undefined;
  }
  if (!catalogEntry) {
    return undefined;
  }

  const officialMonster = getPoe2SpectreMonsterData(catalogEntry.id);
  const rawMonsterAtkTime = officialMonster ? officialMonster.atkTime : catalogEntry.attackTime;
  const selectedSkill = selectPoe2SpectreSkill(catalogEntry, gem?.skillMinionSkill);
  const skillTier = resolvePoe2SpectreSkillTier(selectedSkill, level);
  const isSpell = selectedSkill
    ? Boolean(selectedSkill.isSpell && !selectedSkill.isAttack)
    : Boolean(catalogEntry.isSpell);
  const nonDamaging = isPoe2NonDamagingMonsterSkill(selectedSkill);
  const monsterSpread = catalogEntry.damageSpread ?? 0.2;

  const tierBaseMult = skillTier?.bm ?? selectedSkill?.baseMultiplier;
  const tierCrit = skillTier?.cc ?? selectedSkill?.critChance;
  const tierCooldown =
    skillTier?.cd !== undefined
      ? skillTier.cd > 0
        ? skillTier.cd
        : undefined
      : selectedSkill?.cooldown && selectedSkill.cooldown > 0
        ? selectedSkill.cooldown
        : undefined;
  const tierAspd =
    skillTier?.aspd !== undefined ? skillTier.aspd : selectedSkill?.attackSpeedMultiplier;

  let physicalMin = 0;
  let physicalMax = 0;
  let elementalDamage:
    | Partial<Record<'Fire' | 'Cold' | 'Lightning' | 'Chaos', [number, number]>>
    | undefined;

  if (!nonDamaging) {
    if (isSpell && selectedSkill) {
      const spellDmg = computePoe2MonsterSpellDamage(selectedSkill, level);
      if (spellDmg) {
        physicalMin = spellDmg.physicalMin;
        physicalMax = spellDmg.physicalMax;
        elementalDamage = spellDmg.elementalDamage;
      }
    } else if (!isSpell) {
      // Upstream PoB2 `CalcActiveSkill.lua:1016-1019, 1045-1046`:
      // Floor weapon PhysicalMin/PhysicalMax BEFORE applying skill `baseMultiplier`.
      let monsterBase = Math.floor(POE2_MONSTER_DAMAGE[level * 2 - 1]!) * catalogEntry.damageMult;
      if (catalogEntry.atkSpdDmg && rawMonsterAtkTime > 0) {
        monsterBase *= rawMonsterAtkTime;
      }
      const weaponMin = Math.floor(monsterBase * (1 - monsterSpread));
      const weaponMax = Math.floor(monsterBase * (1 + monsterSpread));
      const skillDamageMult =
        tierBaseMult !== undefined && tierBaseMult > 0 ? tierBaseMult : 1;
      physicalMin = weaponMin * skillDamageMult;
      physicalMax = weaponMax * skillDamageMult;
    }
  }

  // Spells never inherit monster attack critChance (e.g. 5%) when the spell itself has no critChance.
  const resolvedCrit = nonDamaging
    ? 0
    : isSpell
      ? selectedSkill
        ? (tierCrit ?? 0)
        : catalogEntry.critChance
      : (tierCrit ?? catalogEntry.critChance);

  const resolvedEffectivenessPct = nonDamaging
    ? 0
    : Math.round(
        (selectedSkill?.damageEffectiveness && selectedSkill.damageEffectiveness > 0
          ? selectedSkill.damageEffectiveness
          : !isSpell && tierBaseMult !== undefined && tierBaseMult > 0
            ? tierBaseMult
            : 1) * 100,
      );

  const resolvedSkillTypes =
    selectedSkill?.skillTypes?.length
      ? [...selectedSkill.skillTypes]
      : [...catalogEntry.minionSkillTypes];

  const resolvedModFlags =
    selectedSkill?.modFlags
      ? selectedSkill.modFlags
      : isSpell
        ? catalogEntry.isSpell
          ? catalogEntry.modFlags
          : ModFlag.Spell | ModFlag.Cast | ModFlag.Hit
        : !catalogEntry.isSpell
          ? catalogEntry.modFlags
          : ModFlag.Attack | ModFlag.Melee | ModFlag.Hit;

  const resolvedKeywordFlags =
    selectedSkill?.keywordFlags
      ? selectedSkill.keywordFlags
      : isSpell
        ? catalogEntry.isSpell
          ? catalogEntry.keywordFlags
          : KeywordFlag.Minion | KeywordFlag.Spell | KeywordFlag.Hit
        : !catalogEntry.isSpell
          ? catalogEntry.keywordFlags
          : KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Hit;

  const resolvedConversions = selectedSkill ? selectedSkill.conversions : catalogEntry.conversions;
  const hitTimeOverride = selectedSkill?.hitTimeOverride;

  if (isSpell) {
    const castTime =
      selectedSkill?.castTime && selectedSkill.castTime > 0
        ? selectedSkill.castTime
        : rawMonsterAtkTime > 0
          ? rawMonsterAtkTime
          : 1;
    return {
      ...fallback,
      physicalMin,
      physicalMax,
      elementalDamage,
      baseDamage: undefined,
      attacksPerSecond: 0,
      castTime,
      ...(tierCooldown !== undefined ? { cooldown: tierCooldown } : {}),
      ...(hitTimeOverride !== undefined ? { hitTimeOverride } : {}),
      critChance: resolvedCrit,
      critMultiplier: 200,
      damageEffectivenessPct: resolvedEffectivenessPct,
      baseLevel: level,
      poe2MonsterDamage: true,
      isSpell: true,
      minionSkillTypes: resolvedSkillTypes,
      modFlags: resolvedModFlags,
      keywordFlags: resolvedKeywordFlags,
      ...(resolvedConversions ? { conversions: resolvedConversions } : {}),
    };
  }

  // Upstream PoB2 `CalcActiveSkill.lua:1043` + `CalcOffence.lua:3186`:
  // attackTime === 0 yields 1/0 = inf, clamped by ServerTickRate (1 / 0.033 = 30.303 APS).
  const resolvedAttackTime =
    rawMonsterAtkTime === 0
      ? POB_SERVER_TICK_SEC
      : rawMonsterAtkTime > 0
        ? rawMonsterAtkTime
        : selectedSkill?.castTime && selectedSkill.castTime > 0
          ? selectedSkill.castTime
          : 1.5;

  return {
    ...fallback,
    physicalMin,
    physicalMax,
    elementalDamage: undefined,
    baseDamage: undefined,
    attacksPerSecond: 1 / resolvedAttackTime,
    ...(tierAspd !== undefined && tierAspd !== 0 ? { moreAttackSpeedPct: tierAspd } : {}),
    castTime: undefined,
    ...(tierCooldown !== undefined ? { cooldown: tierCooldown } : {}),
    ...(hitTimeOverride !== undefined ? { hitTimeOverride } : {}),
    critChance: resolvedCrit,
    critMultiplier: 200,
    damageEffectivenessPct: resolvedEffectivenessPct,
    baseLevel: level,
    poe2MonsterDamage: true,
    isSpell: false,
    minionSkillTypes: resolvedSkillTypes,
    modFlags: resolvedModFlags,
    keywordFlags: resolvedKeywordFlags,
    ...(resolvedConversions ? { conversions: resolvedConversions } : {}),
  };
}

export function resolveBoundPoe2SummonGemId(gem: GemInstance | undefined): string | undefined {
  if (!gem) return undefined;
  const target =
    gem.gemId === 'poe2_tamebeast'
      ? 'poe2_summonbeast'
      : gem.gemId === 'poe2_bindspectre'
        ? 'poe2_summonspectre'
        : undefined;
  if (!target) return undefined;
  const rawId = gem.skillMinion?.trim();
  const hasExplicitId = Boolean(rawId && !/^(?:none|nil)$/i.test(rawId));
  if (hasExplicitId) return target;
  if (gem.nameSpec?.trim() && findSpectreCompanionEntry('poe2', undefined, gem.nameSpec)) {
    return target;
  }
  return undefined;
}

/** Mirrors the upstream active-skill list: an unconfigured Spectre or non-Beast Companion creates no actor. */
export function hasConfiguredPoe2Companion(
  groups: readonly SkillGroup[],
  activeWeaponSet: WeaponSetId,
  lookup: (id: string) => GemDefinition | undefined,
): boolean {
  return groups.some(
    (group) =>
      group.enabled &&
      (!group.weaponSets?.length || group.weaponSets.includes(activeWeaponSet)) &&
      group.gems.some((gem) => {
        if (!gem.enabled) return false;
        if (isPoe2SquireGem(gem)) return true;
        const def = lookup(gem.gemId);
        const isTameBeast = gem.gemId === 'poe2_tamebeast';
        const isCompanionGem = isPoe2CompanionGemId(gem.gemId);
        if (!def?.skillTypes?.includes('CreatesCompanion') && !isTameBeast && !isCompanionGem) {
          return false;
        }
        if (isPoe2SpectreOrCompanionGemId(gem.gemId)) {
          const rawId = gem.skillMinion?.trim();
          const hasExplicitId = Boolean(rawId && !/^(?:none|nil)$/i.test(rawId));
          if (!hasExplicitId) {
            const byName = gem.nameSpec?.trim()
              ? findSpectreCompanionEntry('poe2', undefined, gem.nameSpec)
              : undefined;
            if (!byName) return false;
          }
          if (isPoe2DisallowedNonBeastCompanion(gem)) return false;
          return Boolean(resolvePoe2MinionProfile(gem, def?.minionBase));
        }
        return Boolean(resolvePoe2MinionProfile(gem, def?.minionBase));
      }),
  );
}

export function resolvePoe2PersistentMinionTypes(
  groups: SkillGroup[],
  activeWeaponSet: WeaponSetId,
  lookup: (id: string) => GemDefinition | undefined,
): number {
  return new Set(
    groups
      .filter(
        (group) =>
          group.enabled && (!group.weaponSets?.length || group.weaponSets.includes(activeWeaponSet)),
      )
      .flatMap((group) =>
        group.gems
          .filter((gem) => {
            const effectiveGemId = resolveBoundPoe2SummonGemId(gem) ?? gem.gemId;
            const def = lookup(effectiveGemId) ?? lookup(gem.gemId);
            if (!gem.enabled || def?.category !== 'active') return false;
            if (isPoe2SpectreOrCompanionGemId(gem.gemId)) {
              const rawId = gem.skillMinion?.trim();
              const hasExplicitId = Boolean(rawId && !/^(?:none|nil)$/i.test(rawId));
              if (!hasExplicitId) {
                const byName = gem.nameSpec?.trim()
                  ? findSpectreCompanionEntry('poe2', undefined, gem.nameSpec)
                  : undefined;
                if (!byName) return false;
              }
              if (isPoe2DisallowedNonBeastCompanion(gem)) return false;
              if (
                rawId?.startsWith('Metadata/Monsters/') &&
                !resolvePoe2MinionProfile(gem, def.minionBase)
              ) {
                return false;
              }
            }
            return (
              def.skillTypes?.includes('Minion') &&
              (def.skillTypes.includes('Persistent') ||
                gem.gemId === 'poe2_tamebeast' ||
                gem.gemId === 'poe2_bindspectre')
            );
          })
          .map((gem) => resolveBoundPoe2SummonGemId(gem) ?? gem.gemId),
      ),
  ).size;
}

/** Muster counts distinct persistent undead effects, excluding companions and temporary undead. */
export function resolvePoe2PersistentUndeadMinionTypes(
  groups: SkillGroup[],
  activeWeaponSet: WeaponSetId,
  lookup: (id: string) => GemDefinition | undefined,
): number {
  const undeadGroups = groups.map((group) => ({
    ...group,
    gems: group.gems.filter((gem) => {
      const effectiveGemId = resolveBoundPoe2SummonGemId(gem) ?? gem.gemId;
      const types = (lookup(effectiveGemId) ?? lookup(gem.gemId))?.skillTypes ?? [];
      return (
        types.includes('Minion') &&
        types.includes('Persistent') &&
        types.includes('CreatesUndeadMinion')
      );
    }),
  }));
  return resolvePoe2PersistentMinionTypes(undeadGroups, activeWeaponSet, lookup);
}

/** Active undead minion count for per-Undead-Minion scaling (e.g. Bonemeld), distinct from Muster's unique types. */
export function resolvePoe2ActiveUndeadMinionCount(
  groups: SkillGroup[],
  activeWeaponSet: WeaponSetId,
  lookup: (id: string) => GemDefinition | undefined,
): number {
  let total = 0;
  for (const group of groups) {
    if (!group.enabled) continue;
    if (group.weaponSets?.length && !group.weaponSets.includes(activeWeaponSet)) continue;
    if (group.slot && !isSlotActiveForWeaponSet(group.slot, activeWeaponSet)) continue;
    for (const gem of group.gems) {
      if (!gem.enabled) continue;
      const effectiveGemId = resolveBoundPoe2SummonGemId(gem) ?? gem.gemId;
      const def = lookup(effectiveGemId) ?? lookup(gem.gemId);
      if (def?.category !== 'active') continue;
      const types = def.skillTypes ?? [];
      if (!types.includes('Minion') || !types.includes('CreatesUndeadMinion')) continue;
      if (isPoe2SpectreOrCompanionGemId(gem.gemId)) {
        const rawId = gem.skillMinion?.trim();
        const hasExplicitId = Boolean(rawId && !/^(?:none|nil)$/i.test(rawId));
        if (!hasExplicitId) {
          const byName = gem.nameSpec?.trim()
            ? findSpectreCompanionEntry('poe2', undefined, gem.nameSpec)
            : undefined;
          if (!byName) continue;
        }
        if (isPoe2DisallowedNonBeastCompanion(gem)) continue;
        if (
          rawId?.startsWith('Metadata/Monsters/') &&
          !resolvePoe2MinionProfile(gem, def.minionBase)
        ) {
          continue;
        }
      }
      const rawCount = gem.count === undefined ? 1 : Number(gem.count);
      if (Number.isFinite(rawCount) && rawCount > 0) {
        total += Math.floor(rawCount);
      }
    }
  }
  return total;
}

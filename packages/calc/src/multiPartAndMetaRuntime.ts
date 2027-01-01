import { activeGrants } from './grantedEffects.js';
import { explosiveConcoctionParts } from './poe2/acidicConcoction.js';
import { damageRestrictionFlags } from './poe2/poe2V027Track3Mods.js';
import { applyPoe2PartTiming } from './poe2/skillPartTiming.js';
import {
  derivePoe2TrinityStacksFromRaw,
  POE2_TRINITY_RESONANCE_CONFIG_SPEC,
  getWeaponSetForSlot,
  isShieldItemType, SHIELD_ITEM_TYPES,
  isPoe2SquireGem,
  DAMAGE_TYPES,
  KeywordFlag,
  ModFlag,
  type CompiledGemMod,
  type DamageType,
  type EquipmentSlotId,
  type GameId,
  type GemDefinition,
  type GemInstance,
  type GemLevelStats,
  type Item,
  type Mod,
  type SkillGroup,
  type SkillPartDefinition,
  type WeaponBaseStats,
  type WeaponSetId,
} from '@webpob/core';
import { getBaseItemStats } from '@webpob/data';
import { ModDB } from './modDb.js';
import { parseSocketedGemBonuses, resolveGemBonuses, resolveSupportGemLevelBonus } from './gemBonus.js';
import { getPoe2MonsterLife } from './offenceUpgrade.js';
import { resolveCompatibleSupports } from './skillActorRuntime.js';
import { resolvePoe2EnergyTrigger, type Poe2EnergyResult } from './poe2/poe2MetaTriggers.js';
import { enumerateGroupActiveSkills, resolvePoe2SupportGrantedEffects } from './poe2/poe2SupportGrantedSkills.js';

export type GemDefLookup = (gemId: string) => GemDefinition | undefined;

// ============================================================================
// 1. Multi-Part Skill & PoE 2 StatSet Resolver
// ============================================================================

/**
 * Reference PoE 1 base normal-monster life breakpoints aligned with PoB1 `Data/Misc.lua`.
 * Used for PoE 1 `Detonate Dead` / `Detonate Dead of Scavenging` corpse explosion hits.
 */
const POE1_MONSTER_LIFE_ANCHORS: ReadonlyArray<[number, number]> = [
  [1, 52],
  [20, 443],
  [40, 1298],
  [60, 3198],
  [68, 4734],
  [70, 5289],
  [75, 7572],
  [78, 10127],
  [80, 11763],
  [81, 12798],
  [82, 13925],
  [83, 15152],
  [84, 16474],
  [85, 17901],
  [90, 26900],
  [100, 57800],
];

/** Returns PoB1-aligned base corpse maximum life for a given monster level (clamped 1..100). */
export function getPoe1MonsterLife(enemyLevel: number): number {
  const lv = Math.max(1, Math.min(100, Math.round(enemyLevel)));
  for (let i = 0; i < POE1_MONSTER_LIFE_ANCHORS.length; i++) {
    const [aLv, aHp] = POE1_MONSTER_LIFE_ANCHORS[i]!;
    if (aLv === lv) return aHp;
    if (aLv > lv && i > 0) {
      const [prevLv, prevHp] = POE1_MONSTER_LIFE_ANCHORS[i - 1]!;
      const t = (lv - prevLv) / (aLv - prevLv);
      return Math.round(prevHp * Math.pow(aHp / prevHp, t));
    }
  }
  return POE1_MONSTER_LIFE_ANCHORS[POE1_MONSTER_LIFE_ANCHORS.length - 1]![1];
}

/**
 * Exact PoB 1 `Data/Misc.lua:11` `monsterAllyLifeTable` (levels 1..100).
 * Used for PoE 1 Spell Totem / Ballista Totem life calculations (e.g. Bodyswap Spell Totem Self Explosion).
 */
export const POE1_MONSTER_ALLY_LIFE_TABLE: readonly number[] = [
  15, 16, 18, 20, 22, 24, 27, 29, 32, 35,
  38, 41, 44, 48, 52, 56, 60, 65, 70, 75,
  81, 87, 93, 99, 106, 114, 121, 130, 138, 148,
  158, 168, 179, 190, 203, 215, 229, 244, 259, 275,
  292, 310, 328, 348, 369, 392, 415, 440, 465, 493,
  522, 552, 584, 618, 653, 691, 730, 772, 816, 862,
  910, 961, 1015, 1072, 1131, 1194, 1260, 1329, 1402, 1478,
  1559, 1644, 1733, 1827, 1926, 2029, 2138, 2253, 2373, 2500,
  2633, 2773, 2919, 3074, 3236, 3406, 3585, 3773, 3970, 4178,
  4395, 4624, 4864, 5116, 5381, 5659, 5951, 6257, 6578, 6916,
];

/** Exact PoB 1 `Data/Skills/sup_str.lua` `SupportSpellTotem` `totem_support_gem_level` table (Lv1..40). */
const POE1_SPELL_TOTEM_LEVEL_BY_GEM_LEVEL: readonly number[] = [
  8, 10, 13, 17, 21, 25, 29, 33, 37, 40,
  43, 46, 49, 52, 55, 58, 61, 64, 67, 70,
  72, 74, 76, 78, 80, 82, 84, 86, 88, 90,
  91, 92, 93, 94, 95, 96, 97, 98, 99, 100,
];

/** Maps a PoE 1 Spell Totem Support gem level (1..40) to its exact monster-ally totem level (8..100). */
export function getPoe1SpellTotemLevel(gemLevel: number): number {
  const idx = Math.max(1, Math.min(40, Math.round(gemLevel))) - 1;
  return POE1_SPELL_TOTEM_LEVEL_BY_GEM_LEVEL[idx] ?? 70;
}

/** Computes PoB 1 base totem maximum life (`CalcOffence.lua:340`: `floor(monsterAllyLifeTable[totemLevel] * totemLifeMult)`). */
export function getPoe1TotemBaseLife(totemLevel: number, totemLifeMult = 1): number {
  const lv = Math.max(1, Math.min(100, Math.round(totemLevel)));
  const base = POE1_MONSTER_ALLY_LIFE_TABLE[lv - 1] ?? 1478;
  return Math.floor(base * Math.max(0, totemLifeMult));
}

export interface ResolveSkillPartOptions {
  activeEffectId?: string;
  /** Override enemy / corpse level (defaults to 84 for PoE 1, 82 for PoE 2). */
  enemyLevel?: number;
  /** Override explicit corpse life for Detonate Dead / Bodyswap variants. */
  corpseLife?: number;
  /** Override game context (defaults to `gemDef.game`). */
  game?: GameId;
  /** Total skill duration multiplier `(1 + Duration INC/100) * Duration MORE` (e.g. Earthquake of Amplification Aftershock). */
  durationMultiplier?: number;
  /** Effective gem quality including Enhance / Dialla / Ashes bonuses (defaults to `gemInst.quality`). */
  effectiveQuality?: number;
  /** Player maximum life for self-explosion skills (e.g. PoE 1 Bodyswap Part 1). */
  playerMaxLife?: number;
  /** Totem maximum life when Bodyswap is cast by a Spell Totem (`isTotem = true`). */
  totemMaxLife?: number;
  /** Optional Spell Totem support gem level (1..40) used to compute base totem life when `totemMaxLife` is omitted. */
  totemSkillLevel?: number;
  /** Optional PoB 1 `totemLifeMult` multiplier (default 1.0 for Spell Totem). */
  totemLifeMult?: number;
  /** Optional summed `TotemLife` INC % when computing fallback totem life for `isTotem = true`. */
  totemLifeIncPct?: number;
  /** Optional product of `TotemLife` MORE multipliers when computing fallback totem life for `isTotem = true`. */
  totemLifeMoreMult?: number;
  /** True when the active skill is cast by a Totem (routes Bodyswap Self Explosion to `totemMaxLife`). */
  isTotem?: boolean;
  /** Minion maximum life for Bodyswap of Sacrifice Part 2 (Minion Explosion). */
  minionMaxLife?: number;
}

export interface ResolvedSkillPartStats {
  partIndex: number;
  partName: string;
  autoAdvancedPart: boolean;
  selectedPart?: SkillPartDefinition;
  spell: boolean;
  attack: boolean;
  melee: boolean;
  projectile: boolean;
  area: boolean;
  hit?: boolean;
  baseDamage: Partial<Record<DamageType, [number, number]>>;
  damageEffectivenessPct: number;
  attackDamageMultiplierPct?: number;
  attackSpeedMultiplier: number;
  critChance: number;
  compiledMods: CompiledGemMod[];
  skillData: Record<string, number | boolean | string>;
  /** Effective hit damage multiplier from multi-part sequence/aftershock mechanics (default 1). */
  sequenceDamageMultiplier: number;
  /** Effective hit/repeat count per skill use (default 1, e.g. 4 for Ice Nova of Frostbolts). */
  hitsPerUse: number;
  /** Resolved corpse maximum life when corpse explosion base damage is injected. */
  corpseLife?: number;
  /** Resolved corpse explosion life fraction (e.g. 0.06, 0.09, 0.107). */
  corpseExplosionPct?: number;
  /** Damage type of the injected corpse explosion hit. */
  corpseExplosionDamageType?: DamageType;
}

function interpolateDamageMaps(
  lowMap: Partial<Record<DamageType, [number, number]>> | undefined,
  highMap: Partial<Record<DamageType, [number, number]>> | undefined,
  t: number,
): Partial<Record<DamageType, [number, number]>> | undefined {
  if (!lowMap && !highMap) return undefined;
  if (!lowMap) return highMap ? { ...highMap } : undefined;
  if (!highMap) return { ...lowMap };
  const out: Partial<Record<DamageType, [number, number]>> = {};
  for (const dt of DAMAGE_TYPES) {
    const a = lowMap[dt];
    const b = highMap[dt];
    if (a && b) {
      const mn = a[0] > 0 && b[0] > 0 ? a[0] * Math.pow(b[0] / a[0], t) : a[0] + (b[0] - a[0]) * t;
      const mx = a[1] > 0 && b[1] > 0 ? a[1] * Math.pow(b[1] / a[1], t) : a[1] + (b[1] - a[1]) * t;
      out[dt] = [Math.round(mn), Math.round(mx)];
    } else if (a) {
      out[dt] = [a[0], a[1]];
    } else if (b) {
      out[dt] = [b[0], b[1]];
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function resolveLevelFromMap(
  levels: Record<number, GemLevelStats> | undefined,
  effLevel: number,
): GemLevelStats | undefined {
  if (!levels) return undefined;
  const clamped = Math.max(1, Math.min(40, Math.round(effLevel)));
  if (levels[clamped]) return levels[clamped];
  // Level 20 is stored directly on GemDefinition / SkillPartDefinition when omitted from `ls`
  if (clamped === 20) return undefined;
  const keys = Object.keys(levels)
    .map(Number)
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b);
  if (keys.length === 0) return undefined;
  if (clamped <= keys[0]!) return levels[keys[0]!];
  if (clamped >= keys[keys.length - 1]!) return levels[keys[keys.length - 1]!];

  let low = keys[0]!;
  let high = keys[keys.length - 1]!;
  for (const k of keys) {
    if (k <= clamped) low = k;
    if (k >= clamped) {
      high = k;
      break;
    }
  }
  const lowE = levels[low];
  const highE = levels[high];
  if (!lowE || !highE || low === high) return lowE ?? highE;
  const t = (clamped - low) / (high - low);
  const lerp = (a?: number, b?: number) =>
    a !== undefined && b !== undefined ? Math.round((a + (b - a) * t) * 100) / 100 : (a ?? b);

  return {
    baseDamage: interpolateDamageMaps(lowE.baseDamage, highE.baseDamage, t),
    attackDamageMultiplierPct: lerp(lowE.attackDamageMultiplierPct, highE.attackDamageMultiplierPct),
    damageEffectivenessPct: lerp(lowE.damageEffectivenessPct, highE.damageEffectivenessPct),
    attackSpeedMultiplier: lerp(lowE.attackSpeedMultiplier, highE.attackSpeedMultiplier),
    critChance: lerp(lowE.critChance, highE.critChance),
    manaCost:
      lowE.manaCost !== undefined && highE.manaCost !== undefined
        ? Math.round(lowE.manaCost + (highE.manaCost - lowE.manaCost) * t)
        : (lowE.manaCost ?? highE.manaCost),
    stats: t < 0.5 ? lowE.stats : highE.stats,
    compiledMods: t < 0.5 ? lowE.compiledMods : highE.compiledMods,
    skillData: t < 0.5 ? lowE.skillData : highE.skillData,
  };
}

function hasPositiveBaseDamage(bd?: Partial<Record<DamageType, [number, number]>>): boolean {
  if (!bd) return false;
  for (const dt of DAMAGE_TYPES) {
    const r = bd[dt];
    if (r && (r[0] > 0 || r[1] > 0)) return true;
  }
  return false;
}

function partHasDamagingStats(part: SkillPartDefinition, levelEntry?: GemLevelStats): boolean {
  if (hasPositiveBaseDamage(levelEntry?.baseDamage ?? part.baseDamage)) return true;
  const am = levelEntry?.attackDamageMultiplierPct ?? part.attackDamageMultiplierPct ??
    levelEntry?.attackSpeedMultiplier ?? part.attackSpeedMultiplier;
  if (am !== undefined && am > 0) return true;
  const de = levelEntry?.damageEffectivenessPct ?? part.damageEffectiveness;
  return de !== undefined && de > 0;
}

function cloneDamageMap(
  bd?: Partial<Record<DamageType, [number, number]>>,
): Partial<Record<DamageType, [number, number]>> {
  const out: Partial<Record<DamageType, [number, number]>> = {};
  if (!bd) return out;
  for (const dt of DAMAGE_TYPES) {
    const range = bd[dt];
    if (range) out[dt] = [range[0], range[1]];
  }
  return out;
}

/**
 * Resolves the active skill part / PoE 2 `statSet` and merges part-level stats on top of
 * base gem stats. PoB2 XML imports (`skillIdAttr` set) keep `statSet[1]` as the default;
 * non-PoB2 planner/Maxroll gems without `skillIdAttr` or explicit `statSetIndex` advance
 * past zero-damage setup wrappers to the first damaging part.
 */
export function resolveActiveSkillPartAndStats(
  gemDef: GemDefinition,
  gemInst: GemInstance,
  group: SkillGroup,
  effLevel: number,
  options: ResolveSkillPartOptions = {},
): ResolvedSkillPartStats {
  const game = options.game ?? gemDef.game;
  const clampedLevel = Math.max(1, Math.min(40, Math.round(effLevel)));
  const effectId = options.activeEffectId ?? gemDef.grantedEffectId ?? gemDef.grants?.find(grant => grant.origin === 'primary')?.effectId ??
    gemInst.skillIdAttr;
  const savedSet = game === 'poe2' && effectId ? gemInst.statSetByEffect?.[effectId] : undefined;
  // The editor updates the scalar on the primary effect. Secondary effects
  // retain their own saved selection, independent of edits to that scalar.
  const secondary = gemInst.skillIdAttr && effectId !== gemInst.skillIdAttr;
  const selectedSet = secondary ? savedSet ?? gemInst.statSetIndex : gemInst.statSetIndex ?? savedSet;
  const explicitPartIdx = gemInst.skillPart ?? selectedSet ?? group.skillPart ?? group.statSetIndex;
  const parts = (game === 'poe2' ? explosiveConcoctionParts(gemDef) : gemDef.parts) ?? [];
  // Saved PoE 2 stat sets can disappear between data versions. Resolve stale
  // selections exactly like part 1, including skills without exported parts.
  const requestedIdx = explicitPartIdx !== undefined && Number.isInteger(explicitPartIdx) &&
    explicitPartIdx >= 1 && explicitPartIdx <= parts.length ? explicitPartIdx : 1;
  // Legacy conditional parts may be declared only by native modifier tags.
  // Those skillPart selections are independent of PoE 2 saved stat sets.
  const legacyConditionalPart = gemDef.parts === undefined &&
    explicitPartIdx !== undefined && Number.isInteger(explicitPartIdx) && explicitPartIdx >= 1 &&
    (gemInst.skillPart !== undefined || (gemInst.statSetIndex === undefined && group.skillPart !== undefined)) &&
    gemDef.compiledMods?.some(mod => mod.tags?.some(tag => tag.type === 'SkillPart' &&
      (tag.skillPart === explicitPartIdx || tag.skillPartList?.includes(explicitPartIdx))));

  let selectedPart = parts.find(p => p.index === requestedIdx) ?? parts[requestedIdx - 1] ?? parts[0];
  let autoAdvancedPart = false;
  if (
    game === 'poe2' &&
    !gemInst.skillIdAttr &&
    explicitPartIdx === undefined &&
    requestedIdx === 1 &&
    selectedPart &&
    parts.length > 1 &&
    selectedPart === parts[0] &&
    gemDef.id !== 'poe2_winddancer' &&
    gemDef.id !== 'poe2_corpsecloud' &&
    gemDef.id !== 'poe2_rollingslam' &&
    gemDef.id !== 'poe2_galvanicfield'
  ) {
    const firstLevel = resolveLevelFromMap(selectedPart.levels, clampedLevel);
    if (!partHasDamagingStats(selectedPart, firstLevel)) {
      for (let i = 1; i < parts.length; i++) {
        const cand = parts[i]!;
        const candLevel = resolveLevelFromMap(cand.levels, clampedLevel);
        if (partHasDamagingStats(cand, candLevel)) {
          selectedPart = cand;
          autoAdvancedPart = true;
          break;
        }
      }
    }
  }

  const partHasOwnLevelMap = Boolean(
    selectedPart?.levels && Object.keys(selectedPart.levels).length > 0,
  );
  const baseLevelEntry = resolveLevelFromMap(
    gemDef.levelScaling as Record<number, GemLevelStats> | undefined,
    clampedLevel,
  );
  const partLevelEntry =
    selectedPart && partHasOwnLevelMap
      ? resolveLevelFromMap(selectedPart.levels, clampedLevel)
      : undefined;

  const partIndex = selectedPart?.index ??
    (legacyConditionalPart || game === 'poe1' ? explicitPartIdx ?? 1 : 1);
  const partName = selectedPart?.name ?? gemDef.name.en;

  const selectedPartDotData = selectedPart?.skillData ?? partLevelEntry?.skillData;
  const partIsPureDot =
    Boolean(
      selectedPart &&
        !partLevelEntry?.baseDamage &&
        !selectedPart.baseDamage &&
        selectedPartDotData &&
        (typeof selectedPartDotData.PhysicalDot === 'number' ||
          typeof selectedPartDotData.FireDot === 'number' ||
          typeof selectedPartDotData.ColdDot === 'number' ||
          typeof selectedPartDotData.LightningDot === 'number' ||
          typeof selectedPartDotData.ChaosDot === 'number'),
    );

  const baseDamage = partIsPureDot
    ? {}
    : cloneDamageMap(
        partHasOwnLevelMap
          ? (partLevelEntry?.baseDamage ??
              selectedPart?.baseDamage ??
              baseLevelEntry?.baseDamage ??
              gemDef.baseDamage)
          : (baseLevelEntry?.baseDamage ??
              selectedPart?.baseDamage ??
              gemDef.baseDamage),
      );

  const damageEffectivenessPct = partHasOwnLevelMap
    ? (partLevelEntry?.damageEffectivenessPct ??
        selectedPart?.damageEffectiveness ??
        baseLevelEntry?.damageEffectivenessPct ??
        gemDef.damageEffectivenessPct ??
        100)
    : (baseLevelEntry?.damageEffectivenessPct ??
        selectedPart?.damageEffectiveness ??
        gemDef.damageEffectivenessPct ??
        100);

  let attackDamageMultiplierPct = partHasOwnLevelMap
    ? (partLevelEntry?.attackDamageMultiplierPct ??
        selectedPart?.attackDamageMultiplierPct ??
        baseLevelEntry?.attackDamageMultiplierPct ??
        gemDef.attackDamageMultiplierPct)
    : (baseLevelEntry?.attackDamageMultiplierPct ??
        selectedPart?.attackDamageMultiplierPct ??
        gemDef.attackDamageMultiplierPct);

  const partSdataAsm =
    typeof selectedPart?.skillData?.attackSpeedMultiplier === 'number'
      ? Math.max(0.05, 1 + selectedPart.skillData.attackSpeedMultiplier / 100)
      : undefined;
  const gemSdataAsm =
    typeof gemDef.skillData?.attackSpeedMultiplier === 'number'
      ? Math.max(0.05, 1 + gemDef.skillData.attackSpeedMultiplier / 100)
      : undefined;
  const attackSpeedMultiplier = partHasOwnLevelMap
    ? (partLevelEntry?.attackSpeedMultiplier ??
        selectedPart?.attackSpeedMultiplier ??
        partSdataAsm ??
        baseLevelEntry?.attackSpeedMultiplier ??
        gemDef.attackSpeedMultiplier ??
        gemSdataAsm ??
        1)
    : (baseLevelEntry?.attackSpeedMultiplier ??
        selectedPart?.attackSpeedMultiplier ??
        partSdataAsm ??
        gemDef.attackSpeedMultiplier ??
        gemSdataAsm ??
        1);

  const critChance =
    partLevelEntry?.critChance ?? selectedPart?.critChance ??
    (game === 'poe2' && selectedPart && parts.some(p => p.critChance !== undefined) ? 0 : gemDef.baseCritChance ?? 0);

  const compiledMods: CompiledGemMod[] = [...(partHasOwnLevelMap
    ? (partLevelEntry?.compiledMods ??
        selectedPart?.compiledMods ??
        baseLevelEntry?.compiledMods ??
        gemDef.compiledMods ??
        [])
    : (baseLevelEntry?.compiledMods ??
        selectedPart?.compiledMods ??
        gemDef.compiledMods ??
        []))];

  const skillData: Record<string, number | boolean | string> = {
    ...(gemDef.skillData ?? {}),
    ...(baseLevelEntry?.skillData ?? {}),
    ...(selectedPart?.skillData ?? {}),
    ...(partLevelEntry?.skillData ?? {}),
  };
  if (game === 'poe2') {
    applyPoe2PartTiming(gemDef, partName, skillData, compiledMods);
    if (gemDef.id === 'poe2_ascendancyexplosiveconcoction' && selectedPart?.index === 2) {
      attackDamageMultiplierPct = partLevelEntry?.attackDamageMultiplierPct ?? attackDamageMultiplierPct;
      skillData.BaseMultiplier = (attackDamageMultiplierPct ?? 100) / 100;
    }
    // Restriction stats belong to the selected stat set, not the whole skill.
    const stats = selectedPart ? { ...selectedPart.skillData, ...partLevelEntry?.skillData } : skillData;
    const wrapper = gemDef.id === 'poe2_rollingslam' && selectedPart === parts[0] &&
      (explicitPartIdx === 1 || Boolean(gemInst.skillIdAttr));
    const all = wrapper || stats.base_deal_no_damage || stats.CannotDealDamage;
    const dot = stats.base_deal_no_damage_over_time || stats.CannotDealDot;
    if (all || dot) {
      compiledMods.push({ name: all ? 'CannotDealDamage' : 'CannotDealDot', type: 'FLAG', value: true, flags: 0, keywordFlags: 0 });
    }
    // Preserve the original skill flags and conditional tags on every expanded gate.
    for (const mod of compiledMods.slice()) {
      if (mod.type !== 'FLAG' || !mod.value) continue;
      const blocksAll = ['DealNoDamage', 'CannotDealDamage', 'base_deal_no_damage'].includes(mod.name);
      if (!blocksAll && !['DealNoDamageOverTime', 'CannotDealDot', 'base_deal_no_damage_over_time'].includes(mod.name)) continue;
      for (const name of damageRestrictionFlags(blocksAll)) {
        if (name !== mod.name) compiledMods.push({ ...mod, name });
      }
    }
  }

  if (
    game === 'poe2' &&
    selectedPart &&
    ((gemDef.id === 'poe2_rollingslam' && selectedPart === parts[0]) ||
      gemDef.id === 'poe2_conduitofthestormyseas') &&
    selectedPart.attackDamageMultiplierPct === undefined &&
    partLevelEntry?.attackDamageMultiplierPct === undefined
  ) {
    // Neither the first Rolling Slam set nor the Conduit sets declare a
    // multiplier. PoB defaults to 100% independently of other sets.
    attackDamageMultiplierPct = 100;
    skillData.BaseMultiplier = 1;
    delete skillData.baseMultiplier;
  }
  if (game === 'poe2' && selectedPart && selectedPart !== parts[0]) {
    // PoE 2 stat sets have independent base damage. The gem's exported
    // skillData describes its first set and must not add that set's damage
    // to a different set (for example a Chaos part of a Physical spell).
    for (const type of DAMAGE_TYPES) {
      if (!baseDamage[type]) {
        skillData[`${type}Min`] = 0;
        skillData[`${type}Max`] = 0;
      }
    }
    if (selectedPart.skillData?.showAverage === undefined && partLevelEntry?.skillData?.showAverage === undefined) {
      skillData.showAverage = false;
    }
    // Poison Trap and Release Toxins export their cloud as the default set.
    // Its fake hit must not suppress the explosion's real hit.
    if (
      (gemDef.skillTypes?.includes('CreatesGasCloud') ||
        gemDef.additionalSkillTypeSets?.some(set => set.skillTypes.includes('CreatesGasCloud'))) &&
      parts[0]?.skillData?.fakeHit
    ) {
      skillData.fakeHit = partLevelEntry?.skillData?.fakeHit ?? selectedPart.skillData?.fakeHit ?? false;
    }
  }

  // PoE 1 off-hand shield attacks (Shield Crush, Shield Charge, Divine Blast, Spectral Shield Throw, etc.)
  // carry explicit `setOffHandPhysicalMin`/`setOffHandFireMin`/`setOffHandColdMin` and `attackTime` (ms)
  // in `skillData` with no weapon `BaseMultiplier` (PoB1 `baseMultiplier = 1.0`, not the 145% generic attack fallback).
  const isPoe1OffHandShieldSkill =
    game === 'poe1' &&
    (typeof skillData.setOffHandPhysicalMin === 'number' ||
      typeof skillData.setOffHandFireMin === 'number' ||
      typeof skillData.setOffHandColdMin === 'number');
  if (isPoe1OffHandShieldSkill) {
    if (
      typeof skillData.BaseMultiplier !== 'number' &&
      typeof skillData.baseMultiplier !== 'number' &&
      baseLevelEntry?.attackDamageMultiplierPct === undefined &&
      selectedPart?.attackDamageMultiplierPct === undefined &&
      partLevelEntry?.attackDamageMultiplierPct === undefined
    ) {
      attackDamageMultiplierPct = 100;
    }
    if (
      typeof skillData.attackTime === 'number' &&
      skillData.attackTime > 0 &&
      skillData.setOffHandAttackTime === undefined
    ) {
      skillData.setOffHandAttackTime = skillData.attackTime;
    }
  }

  // Exported attack parts and PoE 2 statSets serialize truthy `baseFlags` only (omitting `false`), so a Projectile-only
  // statSet (e.g. Falling Thunder part 2, Charged Slash part 3) must NOT inherit `ModFlag.Melee` / `ModFlag.Area` from
  // the gem union. Delivery flags (`melee`, `projectile`, `area`) are part-scoped whenever a PoE 2 part declares any
  // explicit flag (`spell`, `attack`, `melee`, `projectile`, `area`, or `hit`), while `spell`/`attack` only override the
  // gem's class flags when the part itself specifies `spell` or `attack` (so Herald of Blood Explosion `{ area: true }`
  // preserves its gem's `attack` flag).
  // A flagless setup set has no hit of its own. The gem union may describe
  // only the follow-up, even when the saved index explicitly selects setup.
  const emptyContainer = game === 'poe2' && parts.length > 1 && selectedPart === parts[0] &&
    selectedPart && !selectedPart.hit && !selectedPart.attack && !selectedPart.spell &&
    !selectedPart.area && !selectedPart.melee && !selectedPart.projectile &&
    !partHasDamagingStats(selectedPart, partLevelEntry) &&
    parts.slice(1).some(part => partHasDamagingStats(part, resolveLevelFromMap(part.levels, clampedLevel)));
  const hasExplicitPartClassFlags =
    emptyContainer ||
    (game === 'poe2' && Boolean(selectedPart && (selectedPart.spell || selectedPart.attack))) ||
    (game === 'poe1' && Boolean(selectedPart?.attack));
  const hasExplicitPartDeliveryFlags =
    hasExplicitPartClassFlags ||
    (game === 'poe1' && Boolean(selectedPart?.projectile)) ||
    (game === 'poe2' &&
      Boolean(
        selectedPart &&
          (selectedPart.melee ||
            selectedPart.projectile ||
            selectedPart.area ||
            selectedPart.hit !== undefined),
      ));
  const spell = hasExplicitPartClassFlags
    ? Boolean(selectedPart!.spell)
    : (selectedPart?.spell ?? (gemDef.modFlags & ModFlag.Spell) !== 0);
  const attack = hasExplicitPartClassFlags
    ? Boolean(selectedPart!.attack)
    : (selectedPart?.attack ?? (gemDef.modFlags & ModFlag.Attack) !== 0);
  const melee = hasExplicitPartDeliveryFlags
    ? Boolean(selectedPart!.melee)
    : (selectedPart?.melee ?? (gemDef.modFlags & ModFlag.Melee) !== 0);
  const projectile = hasExplicitPartDeliveryFlags
    ? Boolean(selectedPart!.projectile)
    : (selectedPart?.projectile ?? (gemDef.modFlags & ModFlag.Projectile) !== 0);
  const area = hasExplicitPartDeliveryFlags
    ? Boolean(selectedPart!.area)
    : (selectedPart?.area ?? (gemDef.modFlags & ModFlag.Area) !== 0);

  let sequenceDamageMultiplier = 1;
  let hitsPerUse = 1;
  let corpseLife: number | undefined;
  let corpseExplosionPct: number | undefined;
  let corpseExplosionDamageType: DamageType | undefined;

  const skillKey = gemDef.name.en.trim().toLowerCase();
  const partNameLower = partName.trim().toLowerCase();

  if (game === 'poe2' && gemDef.id === 'poe2_corpsecloud' && partIndex === 1) {
    for (const key of Object.keys(baseDamage) as DamageType[]) delete baseDamage[key];
    corpseLife = options.corpseLife ?? getPoe2MonsterLife(options.enemyLevel ?? 82);
    corpseExplosionPct = 0.1;
    corpseExplosionDamageType = 'Chaos';
    baseDamage.Chaos = [corpseLife * 0.1, corpseLife * 0.1];
    skillData.CritChance = 0;
    skillData.FireMin = 0;
    skillData.FireMax = 0;
    // The cloud can poison without a hit. Added damage and all-damage ignite
    // permissions must not turn its ground effect into an igniting hit.
    compiledMods.push({ name: 'CannotIgnite', type: 'FLAG', value: true, flags: 0, keywordFlags: 0 });
    skillData.poisonDurationIsSkillDuration = true;
    skillData.noDirectHit = true;
  }

  // Iconic multi-part & sequence multipliers
  if (skillKey === 'molten strike of the zenith' && !selectedPart?.compiledMods?.length) {
    // Synthetic / uncompiled fallback for 5th-attack 1000% more (11x) & sequence average ((4*1 + 11)/5 = 3x)
    if (/(?:average|sequence)/i.test(partNameLower)) {
      sequenceDamageMultiplier = 3;
    } else if (/(?:5th|fifth)/i.test(partNameLower)) {
      sequenceDamageMultiplier = 11;
    }
  } else if (skillKey === 'tempest flurry' && !selectedPart?.attackDamageMultiplierPct) {
    // Synthetic / uncompiled fallback for PoE 2 Quarterstaff combo sequence when official PoB 2 part
    // `attackDamageMultiplierPct` (`am = 140 / 90 / 421`) is absent.
    if (/(?:4th|fourth|final)/i.test(partNameLower) || partIndex === 3) {
      sequenceDamageMultiplier = 1.5;
    } else if (/(?:3rd|third)/i.test(partNameLower) || partIndex === 2) {
      sequenceDamageMultiplier = 1.2;
      hitsPerUse = 2;
    } else if (/(?:average|sequence|combo)/i.test(partNameLower) || partIndex === 4) {
      sequenceDamageMultiplier = 1.25;
    }
  } else if (game === 'poe2' && (skillKey === 'walking calamity' || skillKey === 'apocalypse')) {
    // PoB 2 Data/Skills/act_str.lua:20748 (`WalkingCalamityPlayer`) & other.lua:971 (`ApocalypsePlayer`):
    // Base activation skills have `base_deal_no_damage` (0 DPS) unless a damaging sub-part is explicitly selected.
    if (!selectedPart || !/meteor|fire|cold|lightning/i.test(partNameLower)) {
      attackDamageMultiplierPct = 0;
      sequenceDamageMultiplier = 0;
      for (const k of Object.keys(baseDamage) as DamageType[]) {
        delete baseDamage[k];
      }
    }
  } else if (skillKey === 'earthquake of amplification') {
    if (/aftershock/i.test(partNameLower) || partIndex === 2) {
      const baseDurationSec =
        typeof skillData.duration === 'number' && skillData.duration > 0 ? skillData.duration : 2.0;
      const qualDurBonusSec =
        typeof options.effectiveQuality === 'number' && options.effectiveQuality > 0
          ? Math.trunc(options.effectiveQuality * 25) / 1000
          : 0;
      const durMult =
        typeof options.durationMultiplier === 'number' && Number.isFinite(options.durationMultiplier)
          ? Math.max(0, options.durationMultiplier)
          : 1;
      const durationSec = (baseDurationSec + qualDurBonusSec) * durMult;
      // 10% more Damage per 0.1s scaled duration (default 2.0s * 1 -> 200% more = 3.0x; e.g. 9.3s -> 10.3x)
      sequenceDamageMultiplier = 1 + Math.round((durationSec / 0.1) * 10) / 100;
    }
  } else if (skillKey === 'earthquake') {
    if (/aftershock/i.test(partNameLower) || partIndex === 2) {
      // PoB1 Lv20 Earthquake Aftershock: 150% more Damage with Hits and Ailments (2.5x)
      sequenceDamageMultiplier = 2.5;
    }
  } else if (skillKey === 'ice nova of frostbolts') {
    // Cast on Frostbolts expands up to 4 times per cast ONLY when an explicit part is selected
    // (`poe1_icenovaaltx` in poe1-gems.json has no parts, so `partName` defaults to "Ice Nova of Frostbolts").
    const repeats =
      typeof skillData.frostboltExpansions === 'number' && skillData.frostboltExpansions >= 1
        ? Math.round(skillData.frostboltExpansions)
        : 4;
    if (Boolean(selectedPart) && (partIndex === 2 || /cast on frostbolt/i.test(partNameLower))) {
      hitsPerUse = repeats;
      sequenceDamageMultiplier = repeats;
    }
  } else if (skillKey === 'bodyswap' || skillKey === 'bodyswap of sacrifice') {
    // PoB1 act_int.lua:2286-2465 (`Bodyswap` & `BodyswapAltX`):
    // - Part 1 ("Self Explosion"): adds `lifePool * selfFireExplosionLifeMultiplier` flat Fire damage
    //   (`Bodyswap`: 6% base + floor(quality * 0.3)% per CalcTools.lua:197; `Bodyswap of Sacrifice`: 4% base).
    // - Part 2 ("Corpse Explosion" / "Minion Explosion"): replaces base Fire with corpse/minion life explosion.
    const isSacrifice = skillKey === 'bodyswap of sacrifice';
    const isSecondaryPart =
      partIndex === 2 || /(?:corpse|minion)/i.test(partNameLower);
    const effQual = Math.max(0, options.effectiveQuality ?? gemInst.quality ?? 0);

    if (!isSecondaryPart) {
      const baseSelfPct =
        typeof skillData.selfFireExplosionLifeMultiplier === 'number' &&
        skillData.selfFireExplosionLifeMultiplier > 0
          ? skillData.selfFireExplosionLifeMultiplier
          : isSacrifice
            ? 0.04
            : 0.06;
      const qualSelfPct = isSacrifice ? 0 : Math.trunc(effQual * 0.3) / 100;
      const totalSelfPct = baseSelfPct + qualSelfPct;
      const computedTotemLife = options.isTotem
        ? typeof options.totemMaxLife === 'number' && options.totemMaxLife > 0
          ? options.totemMaxLife
          : Math.round(
              getPoe1TotemBaseLife(
                getPoe1SpellTotemLevel(options.totemSkillLevel ?? clampedLevel),
                options.totemLifeMult ?? 1,
              ) *
                Math.max(0, 1 + (options.totemLifeIncPct ?? 0) / 100) *
                Math.max(0, options.totemLifeMoreMult ?? 1),
            )
        : 0;
      const lifePool =
        options.isTotem && computedTotemLife > 0
          ? computedTotemLife
          : typeof options.playerMaxLife === 'number' && options.playerMaxLife > 0
            ? options.playerMaxLife
            : 0;
      if (lifePool > 0 && totalSelfPct > 0) {
        const bonusFire = Math.round(lifePool * totalSelfPct);
        const prev = baseDamage.Fire;
        baseDamage.Fire = prev ? [prev[0] + bonusFire, prev[1] + bonusFire] : [bonusFire, bonusFire];
        skillData.FireBonusMin = lifePool * totalSelfPct;
        skillData.FireBonusMax = lifePool * totalSelfPct;
        corpseLife = lifePool;
        corpseExplosionPct = totalSelfPct;
        corpseExplosionDamageType = 'Fire';
      }
    } else if (!isSacrifice) {
      const enemyLevel = options.enemyLevel ?? 84;
      corpseLife = options.corpseLife ?? getPoe1MonsterLife(enemyLevel);
      corpseExplosionPct =
        typeof skillData.corpseExplosionLifeMultiplier === 'number' &&
        skillData.corpseExplosionLifeMultiplier > 0
          ? skillData.corpseExplosionLifeMultiplier
          : (60 + (clampedLevel - 1)) / 1000;
      corpseExplosionDamageType = 'Fire';
      const corpseDmg = Math.round(corpseLife * corpseExplosionPct);
      // PoB1 act_int.lua:2311 tags spell FireMin/FireMax with skillPart = 1; Part 2 deals pure corpse explosion
      baseDamage.Fire = [corpseDmg, corpseDmg];
    } else if (typeof options.minionMaxLife === 'number' && options.minionMaxLife > 0) {
      const baseMinionPct =
        typeof skillData.selfFireExplosionLifeMultiplier === 'number' &&
        skillData.selfFireExplosionLifeMultiplier > 0
          ? skillData.selfFireExplosionLifeMultiplier
          : 0.29;
      const qualMinionPct = Math.trunc(effQual * 0.25) / 100;
      const totalMinionPct = baseMinionPct + qualMinionPct;
      const minionDmg = Math.round(options.minionMaxLife * totalMinionPct);
      corpseLife = options.minionMaxLife;
      corpseExplosionPct = totalMinionPct;
      corpseExplosionDamageType = 'Fire';
      baseDamage.Fire = [minionDmg, minionDmg];
    }
  } else if (
    skillKey === 'detonate dead' ||
    skillKey === 'detonate dead of scavenging' ||
    skillKey === 'vaal detonate dead'
  ) {
    const enemyLevel = options.enemyLevel ?? (game === 'poe2' ? 82 : 84);
    const isExplosionPart =
      game === 'poe2' ||
      skillKey === 'detonate dead of scavenging' ||
      /(?:explosion|corpse)/i.test(partNameLower) ||
      partIndex === 2;

    if (isExplosionPart) {
      if (game === 'poe2') {
        corpseLife = options.corpseLife ?? getPoe2MonsterLife(enemyLevel);
        // PoB2 act_int.lua: 5.0% at Lv1 + 0.3% per level (e.g. Lv20 = 10.7%, Lv23 = 11.6%)
        corpseExplosionPct = (50 + (clampedLevel - 1) * 3) / 1000;
        corpseExplosionDamageType = 'Physical';
      } else {
        corpseLife = options.corpseLife ?? getPoe1MonsterLife(enemyLevel);
        corpseExplosionPct = skillKey === 'detonate dead of scavenging'
          ? Number(skillData.corpseExplosionLifeMultiplier ?? 0.09) +
            Math.trunc(Math.max(0, options.effectiveQuality ?? gemInst.quality ?? 0) * 2.5) / 1000
          : 0.06;
        corpseExplosionDamageType = 'Fire';
      }
      const corpseDmg = Math.round(corpseLife * corpseExplosionPct);
      const prev = baseDamage[corpseExplosionDamageType];
      baseDamage[corpseExplosionDamageType] = game === 'poe1' && skillKey === 'detonate dead of scavenging'
        ? [corpseDmg, corpseDmg] : prev
        ? [prev[0] + corpseDmg, prev[1] + corpseDmg]
        : [corpseDmg, corpseDmg];
    }
  }

  if (!corpseExplosionDamageType && game === 'poe2' && skillData.explodeCorpse &&
    Number(skillData.corpseExplosionLifeMultiplier) > 0) {
    corpseLife = options.corpseLife ?? getPoe2MonsterLife(options.enemyLevel ?? 82);
    corpseExplosionPct = Number(skillData.corpseExplosionLifeMultiplier);
    corpseExplosionDamageType = DAMAGE_TYPES.find(type => type === skillData.corpseExplosionDamageType) ?? 'Physical';
    const damage = corpseLife * corpseExplosionPct;
    const previous = baseDamage[corpseExplosionDamageType] ?? [0, 0];
    baseDamage[corpseExplosionDamageType] = [previous[0] + damage, previous[1] + damage];
  }

  return {
    partIndex,
    partName,
    autoAdvancedPart,
    selectedPart,
    spell,
    attack,
    melee,
    projectile,
    area,
    ...(emptyContainer ? { hit: false } : selectedPart?.hit !== undefined ? { hit: selectedPart.hit } :
      gemDef.hit !== undefined ? { hit: gemDef.hit } : {}),
    baseDamage,
    damageEffectivenessPct,
    ...(attackDamageMultiplierPct !== undefined ? { attackDamageMultiplierPct } : {}),
    attackSpeedMultiplier,
    critChance,
    compiledMods,
    skillData,
    sequenceDamageMultiplier,
    hitsPerUse,
    ...(corpseLife !== undefined ? { corpseLife } : {}),
    ...(corpseExplosionPct !== undefined ? { corpseExplosionPct } : {}),
    ...(corpseExplosionDamageType ? { corpseExplosionDamageType } : {}),
  };
}

// ============================================================================
// 2. PoE 2 Meta Gem Wrapper & Payload Router
// ============================================================================

const POE2_META_GEM_BASE_RATES: Readonly<Record<string, number>> = {
  'cast on critical': 2.5,
  'cast on critical strike': 2.5,
  'cast on shock': 2.0,
  'cast on freeze': 2.0,
  'cast on ignite': 2.0,
  'cast on elemental ailment': 2.0,
  'cast on minion death': 1.5,
  'cast on block': 1.5,
  'elemental invocation': 1.8,
  "reaper's invocation": 1.8,
  spellslinger: 2.5,
};

function normalizeGemLookupName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+support$/i, '');
}

export function isPoe2MetaGemDefinition(def: GemDefinition | undefined): boolean {
  if (!def) return false;
  const key = normalizeGemLookupName(def.name.en);
  if (key in POE2_META_GEM_BASE_RATES) return true;
  const hasMetaTag =
    def.tags.some((t) => t.trim().toLowerCase() === 'meta') ||
    (def.skillTypes ?? []).some((t) => t.trim().toLowerCase() === 'meta');
  return hasMetaTag && def.category === 'active';
}

export function isPoe2EnergyMetaDefinition(def: GemDefinition | undefined): boolean {
  if (!def || def.game !== 'poe2') return false;
  const data = def.skillData;
  return def.skillTypes?.includes('GeneratesEnergy') === true || Boolean(data && (
    'energyPerMetreDodgeRolling' in data ||
    'energyPerPowerOnCrit' in data ||
    'energyPerPowerOnShock' in data ||
    'energyPerPowerOnIgnite' in data ||
    'energyPerPowerOnFreeze' in data ||
    'energyPerPowerOnMeleeHit' in data ||
    'energyPerCharmCharge' in data ||
    'energyOnBlock' in data ||
    'maxEnergy' in data ||
    'maxEnergyFromSocketedSkills' in data ||
    'triggersAtMaxEnergy' in data
  ));
}

export interface Poe2MetaGemResolution {
  isMetaGroup: boolean;
  /** True when the meta wrapper is PoE 2 `Spell Totem` (`SummonMetaTotemSpellTotemPlayer` / `SupportMetaTotemSpellTotemPlayer`). */
  isSpellTotemMeta?: boolean;
  isSquireMeta?: boolean;
  metaGem?: GemInstance;
  metaDef?: GemDefinition;
  payloadActives: Array<{ inst: GemInstance; def: GemDefinition }>;
  /** Enabled non-meta support gems in the group that should be routed onto the payload active skill. */
  routedSupports?: Array<{ inst: GemInstance; def: GemDefinition }>;
  /** Implicit support modifiers contributed by the meta wrapper (e.g. Spell Totem `-25%` less Cast Speed). */
  metaSupportMods?: Mod[];
  /** Extra SkillTypes granted to the payload active skill by the meta wrapper (e.g. `UsedByTotem`, `Totem`). */
  addedSkillTypes?: string[];
  estimatedTriggerRate: number;
  energy?: Poe2EnergyResult;
}

function isSquireCompanionMetaDef(def: GemDefinition): boolean {
  return isPoe2SquireGem({ gemId: def.id, nameSpec: def.name.en }) ||
    Boolean(def.altIds?.some(skillId => isPoe2SquireGem({ skillId })));
}

function isSpellTotemMetaDef(def: GemDefinition): boolean {
  const key = normalizeGemLookupName(def.name.en);
  if (key === 'spell totem' || key === 'supportmetatotemspelltotemplayer') {
    return true;
  }
  const idLower = def.id.toLowerCase();
  if (idLower === 'poe2_metaspelltotem' || idLower.includes('metatotemspelltotem')) {
    return true;
  }
  return (def.altIds ?? []).some((a) => /metatotemspelltotem|skillgemspelltotem/i.test(a));
}

function isMortarCannonMetaDef(def: GemDefinition): boolean {
  const key = normalizeGemLookupName(def.name.en);
  if (key === 'mortar cannon' || key === 'supportmortarcannonplayer') {
    return true;
  }
  const idLower = def.id.toLowerCase();
  if (idLower === 'poe2_mortarcannon' || idLower.includes('mortarcannon')) {
    return true;
  }
  return (def.altIds ?? []).some((a) => /mortarcannon/i.test(a));
}

function isHollowFormMetaDef(def: GemDefinition): boolean {
  const key = normalizeGemLookupName(def.name.en);
  if (key === 'hollow form' || key === 'supporthollowformplayer') {
    return true;
  }
  const idLower = def.id.toLowerCase();
  if (idLower === 'poe2_hollowform' || idLower.includes('hollowform')) {
    return true;
  }
  return (def.altIds ?? []).some((a) => /hollowform/i.test(a));
}

function isMirageDeadeyeMetaDef(def: GemDefinition): boolean {
  const key = normalizeGemLookupName(def.name.en);
  if (key === 'mirage deadeye' || key === 'supportmiragedeadeyeplayer') {
    return true;
  }
  const idLower = def.id.toLowerCase();
  if (idLower === 'poe2_miragedeadeye' || idLower.includes('miragedeadeye')) {
    return true;
  }
  return (def.altIds ?? []).some((a) => /miragedeadeye/i.test(a));
}

function isMirageArcherMetaDef(def: GemDefinition): boolean {
  const key = normalizeGemLookupName(def.name.en);
  if (key === 'mirage archer' || key === 'supportmiragearcherplayer') {
    return true;
  }
  const idLower = def.id.toLowerCase();
  if (idLower === 'poe2_miragearcher' || idLower.includes('miragearcher')) {
    return true;
  }
  return (def.altIds ?? []).some((a) => /miragearcher/i.test(a));
}

function isAncestralWarriorTotemMetaDef(def: GemDefinition): boolean {
  const key = normalizeGemLookupName(def.name.en);
  if (key === 'ancestral warrior totem' || key === 'supportancestralwarriortotemplayer') {
    return true;
  }
  const idLower = def.id.toLowerCase();
  if (idLower === 'poe2_ancestralwarriortotem' || idLower.includes('ancestralwarriortotem')) {
    return true;
  }
  return (def.altIds ?? []).some((a) => /ancestralwarriortotem/i.test(a));
}

/**
 * Detects PoE 2 Meta Gem wrapper groups (`Cast on Critical`, `Cast on Shock`, `Cast on Freeze`,
 * `Cast on Ignite`, `Cast on Elemental Ailment`, `Cast on Minion Death`, `Cast on Block`,
 * `Elemental Invocation`, `Reaper's Invocation`, `Spellslinger`, `Spell Totem`, `Mortar Cannon`,
 * `Hollow Form`, `Mirage Deadeye`, `Mirage Archer`, and `Ancestral Warrior Totem`) and extracts
 * the socketed payload active skill(s), routed supports, and wrapper modifiers.
 */
export function resolvePoe2MetaGemGroup(
  group: SkillGroup,
  getGemDef: GemDefLookup,
  energyContext: Pick<Parameters<typeof resolvePoe2EnergyTrigger>[0], 'db' | 'sources' | 'movementSpeedMod' | 'actionSpeedMod'> &
    { solvedEnergy?: ReturnType<typeof resolvePoe2EnergyTrigger> } = {},
): Poe2MetaGemResolution {
  let metaGem: GemInstance | undefined;
  let metaDef: GemDefinition | undefined;
  const resolved: Array<{ inst: GemInstance; def: GemDefinition }> = [];

  for (const inst of group.gems) {
    if (!inst.enabled) continue;
    const def = getGemDef(inst.gemId);
    if (!def) continue;
    resolved.push({ inst, def });
    if (
      !metaGem &&
      (isPoe2MetaGemDefinition(def) ||
        isSquireCompanionMetaDef(def) ||
        isSpellTotemMetaDef(def) ||
        isMortarCannonMetaDef(def) ||
        isHollowFormMetaDef(def) ||
        isMirageDeadeyeMetaDef(def) ||
        isMirageArcherMetaDef(def) ||
        isAncestralWarriorTotemMetaDef(def))
    ) {
      metaGem = inst;
      metaDef = def;
    }
  }

  if (!metaGem || !metaDef) {
    return {
      isMetaGroup: false,
      payloadActives: [],
      estimatedTriggerRate: 0,
    };
  }

  const routedSupports = resolved.filter(({ inst, def }) => inst !== metaGem && def.category === 'support');
  // Only socketed skills count, including marks and warcries which may otherwise
  // be classified as buffs. Zero means no rate override, just as for Spell Totem.
  if (isSquireCompanionMetaDef(metaDef)) {
    return {
      isMetaGroup: true, isSquireMeta: true, metaGem, metaDef, routedSupports,
      payloadActives: resolved.filter(({ inst, def }) => inst !== metaGem && def.category === 'active' &&
        (def.skillTypes ?? def.tags).some(type => /^(Attack|Warcry|Mark)$/i.test(type))),
      estimatedTriggerRate: 0,
    };
  }

  const isSpellTotem = isSpellTotemMetaDef(metaDef);
  const isMortarCannon = isMortarCannonMetaDef(metaDef);
  const isHollowForm = isHollowFormMetaDef(metaDef);
  const isMirageDeadeye = isMirageDeadeyeMetaDef(metaDef);
  const isMirageArcher = isMirageArcherMetaDef(metaDef);
  const isAncestralWarriorTotem = isAncestralWarriorTotemMetaDef(metaDef);
  const payloadActives = enumerateGroupActiveSkills('poe2', group, getGemDef).filter(({ inst, def }) =>
    inst !== metaGem && !isSpellTotemMetaDef(def) && !isMortarCannonMetaDef(def) &&
    !isHollowFormMetaDef(def) && !isMirageDeadeyeMetaDef(def) && !isMirageArcherMetaDef(def) &&
    !isAncestralWarriorTotemMetaDef(def));

  const energy = isPoe2EnergyMetaDefinition(metaDef) ? energyContext.solvedEnergy ?? resolvePoe2EnergyTrigger({
    ...energyContext,
    meta: { inst: metaGem, def: metaDef },
    payloads: payloadActives,
    supports: routedSupports,
  }) : undefined;

  if (payloadActives.length === 0) {
    return {
      isMetaGroup: true,
      ...(isSpellTotem ? { isSpellTotemMeta: true } : {}),
      metaGem,
      metaDef,
      payloadActives: [],
      routedSupports,
      estimatedTriggerRate: energy?.triggerRate ?? 0,
      ...(energy ? { energy } : {}),
    };
  }

  if (isSpellTotem) {
    // PoB 2 Data/Skills/act_str.lua:18285-18300 SupportMetaTotemSpellTotemPlayer:
    // -25% less Cast Speed (ModFlag.Cast), ActiveTotemLimit OVERRIDE 2, adds Totem / UsedByTotem skill types.
    // estimatedTriggerRate MUST stay 0 so engine.ts uses payload cast speed instead of a trigger override.
    const metaSupportMods: Mod[] = [
      {
        name: 'Speed',
        type: 'MORE',
        value: -25,
        flags: ModFlag.Cast,
        keywordFlags: 0,
        source: 'Spell Totem',
      },
      {
        name: 'ActiveTotemLimit',
        type: 'OVERRIDE',
        value: 2,
        flags: 0,
        keywordFlags: 0,
        source: 'Spell Totem',
      },
    ];
    return {
      isMetaGroup: true,
      isSpellTotemMeta: true,
      metaGem,
      metaDef,
      payloadActives,
      routedSupports,
      metaSupportMods,
      addedSkillTypes: ['UsedByTotem', 'UsedByProxy', 'SupportedBySpellTotem', 'Totem'],
      estimatedTriggerRate: 0,
    };
  }

  if (isMortarCannon) {
    // PoB 2 Data/Skills/act_str.lua:14245-14330 SupportMortarCannonPlayer:
    // -50% less Attack Speed (ModFlag.Attack), -50% less Damage, +100% increased Grenade Cooldown Recovery,
    // +1 ActiveTotemLimit, adds Totem / UsedByTotem / SupportedByMortarTotem skill types.
    const metaSupportMods: Mod[] = [
      {
        name: 'Speed',
        type: 'MORE',
        value: -50,
        flags: ModFlag.Attack,
        keywordFlags: 0,
        source: 'Mortar Cannon',
      },
      {
        name: 'Damage',
        type: 'MORE',
        value: -50,
        flags: 0,
        keywordFlags: 0,
        source: 'Mortar Cannon',
      },
      {
        name: 'CooldownRecovery',
        type: 'INC',
        value: 200,
        flags: 0,
        keywordFlags: 0,
        source: 'Mortar Cannon',
      },
      {
        name: 'ActiveTotemLimit',
        type: 'BASE',
        value: 1,
        flags: 0,
        keywordFlags: 0,
        source: 'Mortar Cannon',
      },
    ];
    return {
      isMetaGroup: true,
      metaGem,
      metaDef,
      payloadActives,
      routedSupports,
      metaSupportMods,
      addedSkillTypes: ['UsedByTotem', 'UsedByProxy', 'SupportedByMortarTotem', 'Totem'],
      estimatedTriggerRate: 0,
    };
  }

  if (isHollowForm) {
    // PoB 2 Data/Skills/other.lua:8955-9032 SupportHollowFormPlayer:
    // -30% less Attack Speed (ModFlag.Attack), -15% less Damage, adds UsedByClone / UsedByProxy / SupportedByHollowForm.
    const metaSupportMods: Mod[] = [
      {
        name: 'Speed',
        type: 'MORE',
        value: -30,
        flags: ModFlag.Attack,
        keywordFlags: 0,
        source: 'Hollow Form',
      },
      {
        name: 'Damage',
        type: 'MORE',
        value: -15,
        flags: 0,
        keywordFlags: 0,
        source: 'Hollow Form',
      },
    ];
    return {
      isMetaGroup: true,
      metaGem,
      metaDef,
      payloadActives,
      routedSupports,
      metaSupportMods: metaDef.category === 'support' && metaDef.compiledMods?.length ? [] : metaSupportMods,
      addedSkillTypes: ['UsedByClone', 'UsedByProxy', 'SupportedByHollowForm'],
      estimatedTriggerRate: 0,
    };
  }

  if (isMirageDeadeye) {
    // PoB 2 Data/Skills/other.lua:11415-11490 SupportMirageDeadeyePlayer:
    // -50% less Damage (`support_lingering_mirage_damage_+%_final = -50`), adds UsedByClone / UsedByProxy / SupportedByMirageDeadeye.
    const metaSupportMods: Mod[] = [
      {
        name: 'Damage',
        type: 'MORE',
        value: -50,
        flags: 0,
        keywordFlags: 0,
        source: 'Mirage Deadeye',
      },
    ];
    return {
      isMetaGroup: true,
      metaGem,
      metaDef,
      payloadActives,
      routedSupports,
      metaSupportMods: metaDef.category === 'support' && metaDef.compiledMods?.length ? [] : metaSupportMods,
      addedSkillTypes: ['UsedByClone', 'UsedByProxy', 'SupportedByMirageDeadeye'],
      estimatedTriggerRate: 0,
    };
  }

  if (isMirageArcher) {
    // PoB 2 Data/Skills/act_dex.lua:5022-5095 SupportMirageArcherPlayer:
    // -30% less Damage (`support_lingering_mirage_damage_+%_final = -30`), adds UsedByClone / UsedByProxy / SupportedByMirageArcher.
    const metaSupportMods: Mod[] = [
      {
        name: 'Damage',
        type: 'MORE',
        value: -30,
        flags: 0,
        keywordFlags: 0,
        source: 'Mirage Archer',
      },
    ];
    return {
      isMetaGroup: true,
      metaGem,
      metaDef,
      payloadActives,
      routedSupports,
      metaSupportMods,
      addedSkillTypes: ['UsedByClone', 'UsedByProxy', 'SupportedByMirageArcher'],
      estimatedTriggerRate: 0,
    };
  }

  if (isAncestralWarriorTotem) {
    // PoB 2 Data/Skills/act_str.lua:570-605 SupportAncestralWarriorTotemPlayer:
    // ActiveTotemLimit OVERRIDE 10, adds UsedByTotem / UsedByProxy / Totem.
    const metaSupportMods: Mod[] = [
      {
        name: 'ActiveTotemLimit',
        type: 'OVERRIDE',
        value: 10,
        flags: 0,
        keywordFlags: 0,
        source: 'Ancestral Warrior Totem',
      },
    ];
    return {
      isMetaGroup: true,
      metaGem,
      metaDef,
      payloadActives,
      routedSupports,
      metaSupportMods,
      addedSkillTypes: ['UsedByTotem', 'UsedByProxy', 'Totem'],
      estimatedTriggerRate: 0,
    };
  }

  return {
    isMetaGroup: true,
    metaGem,
    metaDef,
    payloadActives,
    routedSupports,
    estimatedTriggerRate: energy?.triggered ? energy.triggerRate : 0,
    ...(energy ? { energy } : {}),
  };
}

// ============================================================================
// 3. Persistent Spirit Buffs (PoE 2), Stances, Vaal Gating & Herald of Agony (PoE 1)
// ============================================================================

/** PoB1's limit includes the base totem, linked supports, and ballista-only additions. */
export function resolvePoe1TotemLimit(db: ModDB, flags: number, keywordFlags: number, ballista: boolean): number {
  const override = db.override('ActiveTotemLimit', flags, keywordFlags);
  if (override !== null) return Math.max(0, Math.floor(override));
  const stats = ['ActiveTotemLimit', ...(ballista ? ['ActiveBallistaLimit', 'ActiveBallistaTotemsLimit'] : [])];
  const hasBondLimit = db.calcStat('ActiveTotemLimit', flags, keywordFlags).sources
    .some((source) => /ancestral bond/i.test(source.source));
  const grantedBondLimit = db.flag('AncestralBond') && !hasBondLimit ? 1 : 0;
  return Math.max(1, Math.floor(1 + grantedBondLimit + db.sum('BASE', stats, flags, keywordFlags)));
}

/** Resolve buff gem levels with the same socketed/global and linked Empower bonuses as active skills. */
export function resolveEffectiveBuffGemLevel(
  def: GemDefinition,
  gem: GemInstance,
  group: SkillGroup,
  db: ModDB,
  lookupGem: GemDefLookup,
  item?: Item,
): number {
  const socketed = item ? parseSocketedGemBonuses([...item.implicits, ...item.explicits]) : [];
  const bonus = resolveGemBonuses(def, db, socketed);
  let linkedLevel = 0;
  for (const instance of group.gems) {
    if (!instance.enabled) continue;
    const support = lookupGem(instance.gemId);
    if (support?.category !== 'support') continue;
    const ownBonus = resolveGemBonuses(support, db, socketed);
    const level = Math.max(1, Math.min(40, instance.level + ownBonus.levelBonus));
    linkedLevel = Math.max(linkedLevel, resolveSupportGemLevelBonus(support, def, level).levelBonus);
  }
  return Math.max(1, Math.min(40, gem.level + bonus.levelBonus + linkedLevel));
}

/** Local timing modifiers used when averaging a Warcry buff over its cooldown. */
export function resolveWarcryBuffTiming(
  def: GemDefinition,
  gem: GemInstance,
  group: SkillGroup,
  db: ModDB,
  lookupGem: GemDefLookup,
  item?: Item,
): { duration: number; cooldown: number; durationInc: number; durationMore: number; cooldownInc: number; cooldownMore: number } {
  const socketed = item ? parseSocketedGemBonuses([...item.implicits, ...item.explicits]) : [];
  const bonus = resolveGemBonuses(def, db, socketed);
  const supports = group.gems.filter((g) => g.enabled).flatMap((inst) => {
    const support = lookupGem(inst.gemId);
    if (!support || support.category !== 'support') return [];
    const ownBonus = resolveGemBonuses(support, db, socketed);
    const level = Math.max(1, Math.min(40, inst.level + ownBonus.levelBonus));
    return [{ def: support, level, quality: inst.quality + ownBonus.qualityBonus }];
  });
  const linked = supports.map((s) => resolveSupportGemLevelBonus(s.def, def, s.level));
  const level = Math.max(1, Math.min(40, gem.level + bonus.levelBonus + Math.max(0, ...linked.map((b) => b.levelBonus))));
  const quality = gem.quality + bonus.qualityBonus + Math.max(0, ...linked.map((b) => b.qualityBonus));
  const levelEntry = resolveLevelFromMap(def.levelScaling, level);
  const local = new ModDB();
  for (const entry of [{ def, level, quality }, ...supports]) {
    const mods = resolveLevelFromMap(entry.def.levelScaling, entry.level)?.compiledMods ?? entry.def.compiledMods ?? [];
    for (const mod of [...mods, ...(entry.def.qualityCompiledMods ?? []).map((m) => ({ ...m,
      value: typeof m.value === 'number' ? m.value * entry.quality : m.value }))]) {
      if (!['Duration', 'WarcryDuration', 'CooldownRecovery', 'WarcryCooldownRecoveryRate'].includes(mod.name) || typeof mod.value !== 'number') continue;
      local.addMod({ ...mod, flags: mod.flags ?? 0, keywordFlags: mod.keywordFlags ?? 0,
        source: 'Warcry Local Timing' });
    }
  }
  const data = { ...def.skillData, ...levelEntry?.skillData };
  return { duration: typeof data.duration === 'number' ? data.duration : 3.4,
    cooldown: typeof data.cooldown === 'number' ? data.cooldown : 8,
    durationInc: local.sum('INC', ['Duration', 'WarcryDuration'], def.modFlags, def.keywordFlags),
    durationMore: local.more(['Duration', 'WarcryDuration'], def.modFlags, def.keywordFlags),
    cooldownInc: local.sum('INC', ['CooldownRecovery', 'WarcryCooldownRecoveryRate'], def.modFlags, def.keywordFlags),
    cooldownMore: local.more(['CooldownRecovery', 'WarcryCooldownRecoveryRate'], def.modFlags, def.keywordFlags) };
}

export interface PersistentBuffEvalResult {
  appliedSkills: string[];
  activeStance?: 'Blood' | 'Sand';
  witheredStacksApplied: number;
  virulenceStacks: number;
  playerModsAdded: Mod[];
  enemyModsAdded: Mod[];
}

/** Alternate quality buffs omitted from the compact PoE 2 gem contract. */
export function evaluatePoe2AlternateQualityBuffs(
  skills: readonly SkillGroup[], activeWeaponSet: WeaponSetId, playerDb: ModDB, enemyDb: ModDB, getGemDef: GemDefLookup,
): void {
  const seenPersistentBuffs = new Set<string>();
  const addPlayerMod = (mod: Mod) => playerDb.addMod(mod);
  const addEnemyMod = (mod: Mod) => enemyDb.addMod(mod);
  for (const group of skills) {
    if (!group.enabled || (group.weaponSets?.length && !group.weaponSets.includes(activeWeaponSet))) continue;
    for (const gem of group.gems) {
      if (!gem.enabled) continue;
      const def = getGemDef(gem.gemId);
      if (!def || def.category !== 'active') continue;
      if (def.altIds?.includes('HeraldOfThunderPlayer') && playerDb.flag('GemlingQuality') &&
        !seenPersistentBuffs.has('herald-of-thunder-quality')) {
        const bonus = resolveGemBonuses(def, playerDb, []);
        const quality = Math.max(0, gem.quality + bonus.qualityBonus);
        seenPersistentBuffs.add('herald-of-thunder-quality');
        if (quality > 0) addPlayerMod({ name: 'LightningDamage', type: 'INC', value: quality,
          flags: 0, keywordFlags: 0, source: 'Herald of Thunder alternate quality' });
      }
      if (def.id === 'poe2_oilgrenade' && !seenPersistentBuffs.has('oil-grenade-quality')) {
        // OilGrenadePlayer.altQualityStats adds 0.5 to its base exposure
        // per quality before exposure effect and the enemy's exposure effect.
        const bonus = resolveGemBonuses(def, playerDb, []);
        const quality = Math.max(0, gem.quality + bonus.qualityBonus);
        seenPersistentBuffs.add('oil-grenade-quality');
        for (const element of ['Fire', 'Cold', 'Lightning']) {
          addEnemyMod({ name: `${element}Exposure`, type: 'MAX', value: 20 + Math.trunc(quality * 0.5),
            flags: 0, keywordFlags: 0, source: 'Oil Grenade quality' });
        }
      }
      if (def.id === 'poe2_heraldofash' && !seenPersistentBuffs.has('herald-of-ash-quality')) {
        // HeraldOfAshPlayer.altQualityStats: increased Fire Damage is a
        // player buff in addition to the primary overkill-burning quality.
        const bonus = resolveGemBonuses(def, playerDb, []);
        const quality = Math.max(0, gem.quality + bonus.qualityBonus);
        seenPersistentBuffs.add('herald-of-ash-quality');
        if (quality > 0) addPlayerMod({ name: 'FireDamage', type: 'INC', value: quality,
          flags: 0, keywordFlags: 0, source: 'Herald of Ash quality' });
      }

    }
  }
}

/**
 * Evaluates persistent Spirit Buffs (PoE 2: `Wind Dancer`, `Ghost Dance`, `Grim Feast`,
 * `Scavenged Plating`, `Berserk`, `Overwhelming Presence`, `Withering Presence`,
 * `Combat Frenzy`, `Trinity`, `Plague Bearer`) and PoE 1 Stance / Vaal / Buff skills
 * (`Blood and Sand`, `Flesh and Stone`, Vaal `enableGlobal1`/`enableGlobal2`, `Herald of Agony`).
 */
export function evaluatePersistentBuffAndStanceSkills(
  skills: readonly SkillGroup[],
  activeWeaponSet: WeaponSetId,
  game: GameId,
  playerDb: ModDB,
  enemyDb: ModDB,
  getGemDef: GemDefLookup,
): PersistentBuffEvalResult {
  const appliedSkills: string[] = [];
  const seenPersistentBuffs = new Set<string>();
  const playerModsAdded: Mod[] = [];
  const enemyModsAdded: Mod[] = [];
  let activeStance: 'Blood' | 'Sand' | undefined;
  let witheredStacksApplied = 0;
  let virulenceStacks = 0;
  let breachChaosGain = 0;

  const addPlayerMod = (mod: Mod) => {
    playerDb.addMod(mod);
    playerModsAdded.push(mod);
  };
  const addEnemyMod = (mod: Mod) => {
    enemyDb.addMod(mod);
    enemyModsAdded.push(mod);
  };

  for (const group of skills) {
    if (!group.enabled) continue;
    if (
      game === 'poe2' &&
      group.weaponSets &&
      group.weaponSets.length > 0 &&
      !group.weaponSets.includes(activeWeaponSet)
    ) {
      continue;
    }

    for (const gem of group.gems) {
      if (!gem.enabled) continue;
      const def = getGemDef(gem.gemId);
      if (game === 'poe2' && def?.id === 'poe2_innervatesupport') {
        // Innervate grants a player buff, including when its supported skill
        // belongs to another socket group (PoB 2 SupportInnervatePlayer).
        const supported = group.gems.some((active) => {
          if (!active.enabled) return false;
          const activeDef = getGemDef(active.gemId);
          return activeDef?.category === 'active' &&
            resolveCompatibleSupports(activeDef, [{ gem: def, instance: gem, enabled: true }]).compatible.length > 0;
        });
        if (supported && !seenPersistentBuffs.has('innervate')) {
          seenPersistentBuffs.add('innervate');
          addPlayerMod({ name: 'DamageGainAsLightning', type: 'BASE', value: 25,
            flags: 0, keywordFlags: 0, source: 'Innervate Buff',
            tags: [{ type: 'Condition', var: 'KilledShockedLast3Seconds' }] });
          addPlayerMod({ name: 'InnervateBuffApplied', type: 'FLAG', value: true,
            flags: 0, keywordFlags: 0, source: 'Innervate Buff' });
        }
        continue;
      }
      if (!def || def.category !== 'active') continue;

      // PoB1 CalcPerform: chilling areas guarantee Chill independently of a
      // hit or the manual enemy-Chilled checkbox (e.g. Vortex + Bonechill).
      if (game === 'poe1' && def.skillTypes?.some((t) => t.toLowerCase() === 'chillingarea')) {
        addEnemyMod({ name: 'Condition:Chilled', type: 'FLAG', value: true,
          flags: 0, keywordFlags: 0, source: `Skill: ${def.name.en}` });
        addPlayerMod({ name: 'Condition:EnemyChilled', type: 'FLAG', value: true,
          flags: 0, keywordFlags: 0, source: `Skill: ${def.name.en}` });
      }

      const rawName = def.name.en.trim();
      const lower = rawName.toLowerCase();
      const level = Math.max(1, Math.min(40, Math.round(gem.level || 20)));

      const grants = def.grants?.length ? activeGrants(def, gem) : undefined;
      if (grants && !grants.length) continue;
      const isVaalGem = def.grants?.some(g => g.vaal) ?? lower.startsWith('vaal ');
      if (isVaalGem) {
        const baseEnabled = grants ? grants.some(g => !g.vaal) : gem.enableGlobal1 !== false;
        const vaalEnabled = grants ? grants.some(g => g.vaal) : gem.enableGlobal2 === true;
        if (!baseEnabled && !vaalEnabled) {
          continue;
        }
        if (vaalEnabled) {
          playerDb.setCondition('VaalSkillActive', true);
          const vaalHasteAlreadyApplied = playerDb.calcStat('Speed', ModFlag.Attack).sources
            .some((s) => s.source.startsWith('Aura/Buff: Vaal Haste'));
          if (lower === 'vaal haste' && !vaalHasteAlreadyApplied) {
            const speedBonus = 24 + Math.min(12, Math.floor((level - 1) * 0.5));
            addPlayerMod({
              name: 'Speed',
              type: 'INC',
              value: speedBonus,
              flags: ModFlag.Attack,
              keywordFlags: 0,
              source: 'Vaal Haste',
            });
            addPlayerMod({
              name: 'Speed',
              type: 'INC',
              value: speedBonus,
              flags: ModFlag.Spell,
              keywordFlags: 0,
              source: 'Vaal Haste',
            });
            addPlayerMod({
              name: 'MovementSpeed',
              type: 'INC',
              value: 12,
              flags: 0,
              keywordFlags: 0,
              source: 'Vaal Haste',
            });
          } else if (lower === 'vaal grace') {
            // PoB 1 Data/Skills/act_dex.lua:9012-9031 (`VaalGrace`): grants +15% additive chance to Evade Attacks
            // (`EvadeChance` BASE 15, NOT 15% MORE Evasion Rating!).
            addPlayerMod({
              name: 'EvadeChance',
              type: 'BASE',
              value: 15,
              flags: 0,
              keywordFlags: 0,
              source: 'Vaal Grace',
            });
          } else if (lower === 'vaal discipline') {
            addPlayerMod({
              name: 'VaalDisciplineActive',
              type: 'FLAG',
              value: true,
              flags: 0,
              keywordFlags: 0,
              source: 'Vaal Discipline',
            });
            addPlayerMod({
              name: 'EnergyShieldRechargeRate',
              type: 'INC',
              value: 20,
              flags: 0,
              keywordFlags: 0,
              source: 'Vaal Discipline',
            });
          } else if (lower === 'vaal righteous fire') {
            const auraAlreadyApplied = playerDb.calcStat('Damage', ModFlag.Spell).sources
              .some((s) => s.source.startsWith('Aura/Buff: Vaal Righteous Fire'));
            if (!auraAlreadyApplied) {
              const bonus = resolveGemBonuses(def, playerDb, []);
              const buffLevel = Math.max(1, Math.min(40, level + bonus.levelBonus));
              const compiled = resolveLevelFromMap(def.levelScaling, buffLevel)?.compiledMods ?? def.compiledMods ?? [];
              const spellMod = compiled.find((m) => m.name === 'Damage' && m.type === 'MORE' && typeof m.value === 'number');
              const baseSpellMore = typeof spellMod?.value === 'number' ? spellMod.value : 10 + Math.floor((buffLevel - 1) / 2);
              const buffEffect = Math.max(0, 1 + playerDb.sum('INC', ['BuffEffect', 'BuffEffectOnSelf']) / 100) *
                playerDb.more(['BuffEffect', 'BuffEffectOnSelf']);
              addPlayerMod({ name: 'Damage', type: 'MORE', value: Math.floor(baseSpellMore * buffEffect + 1e-9),
                flags: ModFlag.Spell, keywordFlags: 0, source: 'Vaal Righteous Fire' });
            }
          } else if (lower === 'vaal molten shell') {
            addPlayerMod({
              name: 'GuardShield',
              type: 'BASE',
              value: 1000 + level * 150,
              flags: 0,
              keywordFlags: 0,
              source: 'Vaal Molten Shell',
            });
          } else {
            addPlayerMod({
              name: 'VaalBuffActive',
              type: 'FLAG',
              value: true,
              flags: 0,
              keywordFlags: 0,
              source: rawName,
            });
          }
          appliedSkills.push(`${rawName} (Vaal)`);
        }
        if (baseEnabled) {
          appliedSkills.push(`${rawName} (Base)`);
        }
        continue;
      }

      // PoE 2 Persistent Spirit Buffs (plus cross-game Trinity / Plague Bearer)
      if (game === 'poe2') {
        if (lower === 'oil grenade' && !seenPersistentBuffs.has('oil grenade exposure')) {
          seenPersistentBuffs.add('oil grenade exposure');
          for (const element of ['Fire', 'Cold', 'Lightning']) {
            addEnemyMod({ name: `${element}Exposure`, type: 'BASE', value: 20,
              flags: 0, keywordFlags: 0, source: 'Oil Grenade Exposure' });
          }
        }
        if (lower === 'into the breach') {
          const local = playerDb.clone();
          const buffLevel = resolveEffectiveBuffGemLevel(def, gem, group, playerDb, getGemDef);
          const quality = Math.max(0, gem.quality + resolveGemBonuses(def, playerDb, []).qualityBonus);
          const supports = resolveCompatibleSupports(def, group.gems.filter((g) => g.enabled).flatMap((instance) => {
            const support = getGemDef(instance.gemId);
            return support?.category === 'support' ? [{ gem: support, instance, enabled: true }] : [];
          })).compatible;
          for (const entry of [{ gem: def, instance: gem }, ...supports]) {
            const mods = resolveLevelFromMap(entry.gem.levelScaling, entry.gem === def ? buffLevel : entry.instance.level)?.compiledMods ?? entry.gem.compiledMods ?? [];
            for (const mod of [...mods, ...(entry.gem.qualityCompiledMods ?? []).map((m) => ({ ...m,
              value: typeof m.value === 'number' ? m.value * (entry.gem === def ? quality : entry.instance.quality) : m.value }))]) {
              if (!['BreachFlameChaosGain', 'RemnantEffect', 'BreachFlameEffectDoubled', 'BreachFlameOnlyRed', 'BreachFlameOnlyBlue'].includes(mod.name)) continue;
              local.addMod({ ...mod, flags: mod.flags ?? 0, keywordFlags: mod.keywordFlags ?? 0, source: 'Into the Breach' });
            }
          }
          if (!local.flag('BreachFlameOnlyRed') && !local.flag('BreachFlameOnlyBlue')) {
            const perFlame = Math.floor(local.sum('BASE', 'BreachFlameChaosGain') *
              Math.max(0, 1 + local.sum('INC', 'RemnantEffect') / 100) * local.more('RemnantEffect') *
              (local.flag('BreachFlameEffectDoubled') ? 2 : 1));
            const count = Math.min(10, Math.max(0, playerDb.getEvalContext().multipliers.PurpleFlamesCount ?? 0));
            breachChaosGain = Math.max(breachChaosGain, perFlame * count);
          }
          continue;
        }
        if (lower === 'pinnacle of power') {
          if (seenPersistentBuffs.has('pinnacle of power')) continue;
          seenPersistentBuffs.add('pinnacle of power');
          const perCharge = 15 + Math.floor(Math.max(0, gem.quality + resolveGemBonuses(def, playerDb, []).qualityBonus) * 0.1);
          const supportChargeEffect = group.gems.filter((instance) => instance.enabled).reduce((sum, instance) => {
            const support = getGemDef(instance.gemId);
            if (support?.category !== 'support') return sum;
            return sum + (support.compiledMods ?? []).reduce((n, mod) =>
              n + (mod.name === 'Multiplier:ConsumedPowerChargeEffect' && typeof mod.value === 'number' ? mod.value : 0), 0);
          }, 0);
          const consumedEffect = Math.max(0, 1 + (playerDb.sum('INC', 'ConsumedPowerChargeEffect') +
            playerDb.sum('BASE', 'Multiplier:ConsumedPowerChargeEffect') + supportChargeEffect) / 100);
          addPlayerMod({ name: 'Damage', type: 'MORE', value: perCharge * consumedEffect,
            tags: [{ type: 'Multiplier', var: 'RemovablePowerCharge' },
              { type: 'SkillType', skillType: 'Cold|Fire|Lightning' },
              { type: 'Condition', var: 'CannotConsumeCharges', neg: true }],
            flags: 0, keywordFlags: 0, source: 'Pinnacle of Power' });
          for (const name of ['ColdCanIgnite', 'ColdCanShock', 'FireCanFreeze', 'FireCanShock', 'LightningCanFreeze', 'LightningCanIgnite']) {
            addPlayerMod({ name, type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: 'Pinnacle of Power' });
          }
          appliedSkills.push('Pinnacle of Power');
          continue;
        }
        if (lower === 'wind dancer') {
          const ctxMult = playerDb.getEvalContext().multipliers;
          const configuredStages =
            ctxMult.WindDancerStage ?? ctxMult.WindDancerStacks ?? gem.count ?? 0;
          const stages = Math.min(6, Math.max(0, Math.round(configuredStages)));
          if (stages > 0) {
            // Upstream PoB 2 WindDancerPlayer: flat 10% more Evasion Rating per stage across all gem levels
            const perStagePct = 10;
            addPlayerMod({
              name: 'Evasion',
              type: 'MORE',
              value: perStagePct * stages,
              flags: 0,
              keywordFlags: 0,
              source: `Wind Dancer (${stages} stages)`,
            });
          }
          playerDb.setMultiplier('WindDancerStage', stages);
          appliedSkills.push('Wind Dancer');
          continue;
        }

        if (lower === 'ghost dance') {
          const recoverPct = 5 + Math.floor((level - 1) / 5);
          addPlayerMod({
            name: 'GhostDanceActive',
            type: 'FLAG',
            value: true,
            flags: 0,
            keywordFlags: 0,
            source: 'Ghost Dance',
          });
          addPlayerMod({
            name: 'GhostShroudEsRecoverPctOfEvasion',
            type: 'BASE',
            value: recoverPct,
            flags: 0,
            keywordFlags: 0,
            source: 'Ghost Dance',
          });
          playerDb.setCondition('GhostDance', true);
          appliedSkills.push('Ghost Dance');
          continue;
        }

        if (lower === 'grim feast') {
          addPlayerMod({
            name: 'GrimFeastActive',
            type: 'FLAG',
            value: true,
            flags: 0,
            keywordFlags: 0,
            source: 'Grim Feast',
          });
          addPlayerMod({
            name: 'EnergyShieldOverflowPct',
            type: 'BASE',
            value: 100,
            flags: 0,
            keywordFlags: 0,
            source: 'Grim Feast',
          });
          addPlayerMod({
            name: 'GrimRemnantEsRestore',
            type: 'BASE',
            value: Math.round(25 + level * 6),
            flags: 0,
            keywordFlags: 0,
            source: 'Grim Feast',
          });
          appliedSkills.push('Grim Feast');
          continue;
        }

        if (lower === 'scavenged plating') {
          const ctxMult = playerDb.getEvalContext().multipliers;
          const configuredStacks =
            ctxMult.ScavengedPlatingStack ?? ctxMult.ScavengedPlatingStacks ?? gem.count ?? 0;
          const stacks = Math.min(12, Math.max(0, Math.round(configuredStacks)));
          if (stacks > 0) {
            if (!playerDb.calcStat('Armour').sources.some((s) => s.source.includes('Scavenged Plating'))) {
              const perStackPct = Math.floor(4 + (level - 1) * 0.15);
              addPlayerMod({
                name: 'Armour',
                type: 'MORE',
                value: perStackPct * stacks,
                flags: 0,
                keywordFlags: 0,
                source: `Scavenged Plating (${stacks} stacks)`,
              });
            }
            addPlayerMod({
              name: 'Thorns',
              type: 'BASE',
              value: stacks * (5 + level * 2),
              flags: 0,
              keywordFlags: 0,
              source: `Scavenged Plating (${stacks} stacks)`,
            });
          }
          playerDb.setMultiplier('ScavengedPlatingStack', stacks);
          appliedSkills.push('Scavenged Plating');
          continue;
        }

        if (lower === 'berserk') {
          if (seenPersistentBuffs.has('berserk')) continue;
          seenPersistentBuffs.add('berserk');
          // PoB 2 Data/Skills/act_str.lua:1447,1524-1563 BerserkPlayer:
          // Lv1=40%..Lv30=69% (+1/lv), Lv31-40=+1 per 2 lv (max 74%) + 0.5% per quality (+10% at Q20).
          // Emits RageEffect INC cleanly for engine.ts (CalcPerform.lua:789) without double-applying Damage MORE.
          const baseRageEffect = level <= 30 ? 39 + level : 69 + Math.floor((level - 30) / 2);
          const qualityRageEffect = Math.floor(Math.max(0, gem.quality ?? 0) * 0.5);
          const rageEffectPct = baseRageEffect + qualityRageEffect;
          addPlayerMod({
            name: 'RageEffect',
            type: 'INC',
            value: rageEffectPct,
            flags: 0,
            keywordFlags: 0,
            source: 'Berserk',
          });
          playerDb.setCondition('Berserk', true);
          appliedSkills.push('Berserk');
          continue;
        }

        if (lower === 'overwhelming presence') {
          if (seenPersistentBuffs.has('overwhelming presence')) continue;
          seenPersistentBuffs.add('overwhelming presence');
          const thresholdReduction = 20 + Math.max(0, level - 1);
          addEnemyMod({
            name: 'AilmentThreshold',
            type: 'INC',
            value: -thresholdReduction,
            flags: 0,
            keywordFlags: 0,
            source: 'Overwhelming Presence',
          });
          addEnemyMod({
            name: 'StunThreshold',
            type: 'INC',
            value: -thresholdReduction,
            flags: 0,
            keywordFlags: 0,
            source: 'Overwhelming Presence',
          });
          appliedSkills.push('Overwhelming Presence');
          continue;
        }

        if (lower === 'withering presence') {
          if (seenPersistentBuffs.has('withering presence')) continue;
          seenPersistentBuffs.add('withering presence');
          // PoB 2 Data/Skills/act_int.lua:23274-23338 WitheringPresencePlayer & CalcPerform.lua:714-718:
          // Withering Presence grants `Condition:CanWither`; Withered stacks are ONLY applied when
          // configured via `<Input name="multiplierWitheredStackCount">` (handled in `engine.ts`).
          // Never fabricate 10 Withered stacks when `gem.count` is omitted or default `1`, which both
          // inflates unconfigured builds by +50..80% and double-counts configured `cfg.witheredStacks`.
          // Explicit multi-stack `gem.count > 1` remains honored for direct unit/caller tests.
          addPlayerMod({
            name: 'Condition:CanWither',
            type: 'FLAG',
            value: true,
            flags: 0,
            keywordFlags: 0,
            source: 'Withering Presence',
          });
          playerDb.setCondition('CanWither', true);
          if (gem.count !== undefined && gem.count > 1) {
            const stacks = Math.min(10, Math.round(gem.count));
            // Scale PoE 2 Withered (5% per stack, max 10 stacks) by WitherEffect (e.g. +60% -> 8%/stack = 80%).
            const witherEffectInc =
              playerDb.sum('INC', 'WitherEffect') + enemyDb.sum('INC', 'WitherEffect');
            const perStackPct = Math.floor(5 * Math.max(0, 1 + witherEffectInc / 100) + 1e-9);
            const dotTakenInc = stacks * perStackPct;
            witheredStacksApplied = Math.max(witheredStacksApplied, stacks);
            addEnemyMod({
              name: 'DamageTakenOverTime',
              type: 'INC',
              value: dotTakenInc,
              flags: 0,
              keywordFlags: 0,
              source: `Withering Presence (${stacks} Withered)`,
            });
            enemyDb.setMultiplier('WitheredStack', stacks);
          }
          appliedSkills.push('Withering Presence');
          continue;
        }

        if (lower === 'combat frenzy') {
          if (seenPersistentBuffs.has('combat frenzy')) continue;
          seenPersistentBuffs.add('combat frenzy');
          addPlayerMod({
            name: 'CombatFrenzyActive',
            type: 'FLAG',
            value: true,
            flags: 0,
            keywordFlags: 0,
            source: 'Combat Frenzy',
          });
          addPlayerMod({
            name: 'FrenzyChargeOnAilment',
            type: 'FLAG',
            value: true,
            flags: 0,
            keywordFlags: 0,
            source: 'Combat Frenzy',
          });
          playerDb.setCondition('CombatFrenzy', true);
          appliedSkills.push('Combat Frenzy');
          continue;
        }

        if (lower === 'charge regulation') {
          if (seenPersistentBuffs.has('charge regulation')) continue;
          seenPersistentBuffs.add('charge regulation');
          // PoB 2 `poe2-gems.json` (`poe2_chargeregulation`) already ships compiledMods for
          // Speed INC / CritChance MORE / Armour-Evasion-ES MORE which `evaluateAurasAndWatchersEye`
          // injects natively. Skip emitting fallback mods when `gemDef.compiledMods` is populated
          // so Charge Regulation is NEVER double-applied (still works for synthetic/uncompiled defs).
          if (def?.compiledMods && def.compiledMods.length > 0) {
            appliedSkills.push('Charge Regulation');
            continue;
          }
          // PoB 2 Data/Skills/act_int.lua:3119-3245 ChargeRegulationPlayer (Lv1..40):
          // - With Frenzy Charges (>=1): Speed INC (20%..30%)
          // - With Power Charges (>=1): CritChance MORE (20%..32%)
          // - With Endurance Charges (>=1): Armour / Evasion / EnergyShield MORE (15%..24%)
          const CHARGE_REG_SPEED_INC = [
            20, 21, 21, 21, 21, 22, 22, 22, 22, 23,
            23, 23, 23, 24, 24, 24, 24, 25, 25, 25,
            25, 26, 26, 26, 26, 27, 27, 27, 27, 28,
            28, 28, 28, 29, 29, 29, 29, 30, 30, 30,
          ];
          const CHARGE_REG_CRIT_MORE = [
            20, 20, 20, 21, 21, 21, 22, 22, 22, 23,
            23, 23, 24, 24, 24, 25, 25, 25, 26, 26,
            26, 27, 27, 27, 28, 28, 28, 29, 29, 29,
            30, 30, 30, 31, 31, 31, 32, 32, 32, 33,
          ];
          const CHARGE_REG_DEF_MORE = [
            15, 15, 16, 16, 16, 16, 17, 17, 17, 17,
            18, 18, 18, 18, 19, 19, 19, 19, 20, 20,
            20, 20, 21, 21, 21, 21, 22, 22, 22, 22,
            23, 23, 23, 23, 24, 24, 24, 24, 25, 25,
          ];
          const lvIdx = Math.max(0, Math.min(39, Math.round(level) - 1));
          const speedInc = CHARGE_REG_SPEED_INC[lvIdx] ?? 25;
          const critMore = CHARGE_REG_CRIT_MORE[lvIdx] ?? 26;
          const defMore = CHARGE_REG_DEF_MORE[lvIdx] ?? 20;
          addPlayerMod({
            name: 'Speed',
            type: 'INC',
            value: speedInc,
            flags: 0,
            keywordFlags: 0,
            source: 'Charge Regulation',
            tags: [{ type: 'Multiplier', var: 'FrenzyCharge', limit: 1 }],
          });
          addPlayerMod({
            name: 'CritChance',
            type: 'MORE',
            value: critMore,
            flags: 0,
            keywordFlags: 0,
            source: 'Charge Regulation',
            tags: [{ type: 'Multiplier', var: 'PowerCharge', limit: 1 }],
          });
          for (const defStat of ['Armour', 'Evasion', 'EnergyShield'] as const) {
            addPlayerMod({
              name: defStat,
              type: 'MORE',
              value: defMore,
              flags: 0,
              keywordFlags: 0,
              source: 'Charge Regulation',
              tags: [{ type: 'Multiplier', var: 'EnduranceCharge', limit: 1 }],
            });
          }
          appliedSkills.push('Charge Regulation');
          continue;
        }
      }

      // Cross-game persistent buffs: Trinity & Plague Bearer (deduplicated across socket groups)
      if (lower === 'trinity') {
        if (seenPersistentBuffs.has('trinity')) continue;
        seenPersistentBuffs.add('trinity');

        if (game === 'poe2') {
          // PoB 2 Data/Skills/act_int.lua:21847-21919 TrinityPlayer:
          // Grants MORE Elemental Damage per 30 Resonance (0% Elemental Penetration in PoE 2).
          // Prefer level-scaled `def.levelScaling[level].compiledMods` / `def.compiledMods` when present.
          const POE2_TRINITY_PER_30: readonly number[] = [
            1, 1, 1, 1, 1, 1, 2, 2, 2, 3, 3, 3, 3, 3, 3, 4, 4, 5, 5, 6,
            6, 6, 7, 7, 7, 7, 8, 8, 8, 8, 8, 8, 9, 9, 9, 9, 9, 9, 10, 10,
          ];
          const lvEntry = resolveLevelFromMap(
            def.levelScaling as Record<number, GemLevelStats> | undefined,
            level,
          );
          const compiledCandidates = lvEntry?.compiledMods ?? def.compiledMods ?? [];
          const compiledPer30Mod = compiledCandidates.find(
            (cm) => cm.name === 'ElementalDamage' && cm.type === 'MORE' && typeof cm.value === 'number',
          );
          const per30 =
            typeof compiledPer30Mod?.value === 'number' && compiledPer30Mod.value > 0
              ? compiledPer30Mod.value
              : (POE2_TRINITY_PER_30[Math.min(40, Math.max(1, level)) - 1] ?? 6);

          const ctx = playerDb.getEvalContext();
          const spec = POE2_TRINITY_RESONANCE_CONFIG_SPEC;
          let effectiveResonance: number;
          if ((ctx.stats.HasExplicitRawResonance ?? 0) > 0) {
            effectiveResonance = spec.parseValue(ctx.stats.RawResonanceCount) ?? spec.defaultValue;
          } else {
            // Legacy direct callers supplied 1–10 stacks, larger raw values, or nothing for full resonance.
            const legacy = ctx.multipliers.ResonanceCount ?? ctx.stats.ResonanceCount ?? spec.max;
            effectiveResonance = spec.parseValue(legacy <= 10 ? Math.floor(legacy) * 30 : legacy) ?? spec.defaultValue;
          }
          const resonanceStacks = derivePoe2TrinityStacksFromRaw(effectiveResonance);

          const eleMorePct = resonanceStacks * per30;
          if (eleMorePct > 0) {
            addPlayerMod({
              name: 'ElementalDamage',
              type: 'MORE',
              value: eleMorePct,
              flags: 0,
              keywordFlags: 0,
              source: 'Trinity (Resonance)',
            });
          }
          // PoB 2 Data/Skills/act_int.lua:21850-21854: `trinity_skill_speed_+%_while_all_resonance_is_at_least_250_to_grant`
          // grants generic Skill Speed (`Speed INC`, flags = 0) applying to Attacks, Spells (Cast), Warcries, and Totems.
          const qualSpeedInc = Math.floor(Math.max(0, gem.quality ?? 0) * 0.75);
          if (qualSpeedInc > 0 && effectiveResonance >= 250) {
            addPlayerMod({
              name: 'Speed',
              type: 'INC',
              value: qualSpeedInc,
              flags: 0,
              keywordFlags: 0,
              source: 'Trinity (Quality)',
            });
          }
          appliedSkills.push('Trinity');
          continue;
        }

        // PoE 1 Trinity Support / Buff: MORE Elemental Damage + Elemental Penetration
        const eleMorePct = 18 + Math.min(22, Math.max(0, level - 1));
        const elePenPct = 8 + Math.min(12, Math.floor(level / 2));
        addPlayerMod({
          name: 'ElementalDamage',
          type: 'MORE',
          value: eleMorePct,
          flags: 0,
          keywordFlags: 0,
          source: 'Trinity (Full Resonance)',
        });
        addPlayerMod({
          name: 'ElementalPenetration',
          type: 'BASE',
          value: elePenPct,
          flags: 0,
          keywordFlags: 0,
          source: 'Trinity (Full Resonance)',
        });
        for (const elem of ['Fire', 'Cold', 'Lightning'] as const) {
          addPlayerMod({
            name: `${elem}Penetration`,
            type: 'BASE',
            value: elePenPct,
            flags: 0,
            keywordFlags: 0,
            source: 'Trinity (Full Resonance)',
          });
        }
        appliedSkills.push('Trinity');
        continue;
      }

      if (lower === 'plague bearer') {
        addPlayerMod({
          name: 'PlagueBearerActive',
          type: 'FLAG',
          value: true,
          flags: 0,
          keywordFlags: 0,
          source: 'Plague Bearer',
        });
        addPlayerMod({
          name: 'Damage',
          type: 'MORE',
          value: game === 'poe1' ? -20 : 20,
          flags: 0,
          keywordFlags: KeywordFlag.Poison,
          source: 'Plague Bearer',
          ...(game === 'poe1' ? { tags: [{ type: 'Condition' as const, var: 'PlagueBearerIncubating' }] } : {}),
        });
        appliedSkills.push('Plague Bearer');
        continue;
      }

      // PoE 1 Stances & Herald of Agony
      if (game === 'poe1') {
        if (lower === 'blood and sand') {
          const explicitPart = gem.skillPart ?? group.skillPart;
          const isSandStance =
            explicitPart === 2 ||
            (explicitPart === undefined && Boolean(playerDb.getEvalContext().conditions.SandStance));
          const stanceBonus = 5 + Math.min(10, Math.max(0, level - 1) * 2); // Lv6 -> 15%
          if (isSandStance) {
            activeStance = 'Sand';
            playerDb.setCondition('SandStance', true);
            playerDb.setCondition('BloodStance', false);
            addPlayerMod({
              name: 'AreaOfEffect',
              type: 'MORE',
              value: stanceBonus,
              flags: ModFlag.Melee,
              keywordFlags: 0,
              source: 'Blood and Sand (Sand Stance)',
            });
            addPlayerMod({
              name: 'Damage',
              type: 'MORE',
              value: -5,
              flags: ModFlag.Melee | ModFlag.Area,
              keywordFlags: 0,
              source: 'Blood and Sand (Sand Stance)',
            });
          } else {
            activeStance = 'Blood';
            playerDb.setCondition('BloodStance', true);
            playerDb.setCondition('SandStance', false);
            addPlayerMod({
              name: 'Damage',
              type: 'MORE',
              value: stanceBonus,
              flags: ModFlag.Melee | ModFlag.Area,
              keywordFlags: 0,
              source: 'Blood and Sand (Blood Stance)',
            });
            addPlayerMod({
              name: 'AreaOfEffect',
              type: 'MORE',
              value: -5,
              flags: ModFlag.Melee,
              keywordFlags: 0,
              source: 'Blood and Sand (Blood Stance)',
            });
          }
          appliedSkills.push(`Blood and Sand (${activeStance})`);
          continue;
        }

        if (lower === 'flesh and stone') {
          const explicitPart = gem.skillPart ?? group.skillPart;
          const isSandStance =
            explicitPart === 2 ||
            (explicitPart === undefined && Boolean(playerDb.getEvalContext().conditions.SandStance));
          if (isSandStance) {
            // PoB 1 Data/Skills/act_str.lua:4443-4498: Sand Stance -10%..-(9+floor((lv+1)/2))% less Damage Taken from Hits (-19% at Lv20)
            activeStance = 'Sand';
            playerDb.setCondition('SandStance', true);
            playerDb.setCondition('BloodStance', false);
            addPlayerMod({
              name: 'DamageTaken',
              type: 'MORE',
              value: -(9 + Math.floor((level + 1) / 2)),
              flags: 0,
              keywordFlags: 0,
              source: 'Flesh and Stone (Sand Stance)',
            });
          } else {
            // PoB 1 Data/Skills/act_str.lua:4440-4498: Blood Stance 10%..(10+floor(lv/2))% MORE Physical Damage Taken by Hits (20% at Lv20)
            activeStance = 'Blood';
            playerDb.setCondition('BloodStance', true);
            playerDb.setCondition('SandStance', false);
            const physTakenMore = 10 + Math.floor(level / 2);
            addEnemyMod({
              name: 'PhysicalDamageTaken',
              type: 'MORE',
              value: physTakenMore,
              flags: ModFlag.Hit,
              keywordFlags: 0,
              source: 'Flesh and Stone (Blood Stance)',
            });
          }
          appliedSkills.push(`Flesh and Stone (${activeStance})`);
          continue;
        }

        if (lower === 'herald of agony') {
          const stacks = Math.min(60, Math.max(0, Math.round(gem.count ?? 40)));
          virulenceStacks = Math.max(virulenceStacks, stacks);
          playerDb.setMultiplier('Virulence', stacks);
          addPlayerMod({
            name: 'PoisonChance',
            type: 'BASE',
            value: 20,
            flags: 0,
            keywordFlags: 0,
            source: 'Herald of Agony',
          });
          addPlayerMod({
            name: 'Damage',
            type: 'MORE',
            value: 10 + Math.floor((level - 1) * 0.5),
            flags: 0,
            keywordFlags: KeywordFlag.Poison,
            source: 'Herald of Agony',
          });
          if (stacks > 0) {
            const perStackDmgInc = 10 + Math.floor(level / 2);
            const perStackFlatPhys = Math.round(6 + level * 1.2);
            addPlayerMod({
              name: 'MinionDamage',
              type: 'INC',
              value: stacks * perStackDmgInc,
              flags: 0,
              keywordFlags: KeywordFlag.Minion,
              source: `Herald of Agony (${stacks} Virulence)`,
              target: 'minion',
            });
            addPlayerMod({
              name: 'MinionAttackSpeed',
              type: 'INC',
              value: stacks * 2,
              flags: ModFlag.Attack,
              keywordFlags: KeywordFlag.Minion,
              source: `Herald of Agony (${stacks} Virulence)`,
              target: 'minion',
            });
            addPlayerMod({
              name: 'MinionPhysicalMin',
              type: 'BASE',
              value: stacks * perStackFlatPhys,
              flags: 0,
              keywordFlags: KeywordFlag.Minion,
              source: `Herald of Agony (${stacks} Virulence)`,
              target: 'minion',
            });
            addPlayerMod({
              name: 'MinionPhysicalMax',
              type: 'BASE',
              value: stacks * Math.round(perStackFlatPhys * 1.5),
              flags: 0,
              keywordFlags: KeywordFlag.Minion,
              source: `Herald of Agony (${stacks} Virulence)`,
              target: 'minion',
            });
          }
          appliedSkills.push(`Herald of Agony (${stacks} Virulence)`);
          continue;
        }
      }
    }
  }

  if (breachChaosGain > 0) addPlayerMod({ name: 'DamageGainAsChaos', type: 'BASE', value: breachChaosGain,
    flags: 0, keywordFlags: 0, source: 'Into the Breach' });
  return {
    appliedSkills,
    ...(activeStance ? { activeStance } : {}),
    witheredStacksApplied,
    virulenceStacks,
    playerModsAdded,
    enemyModsAdded,
  };
}

// ============================================================================
// 4. PoE 2 Effective Weapon Set & The Squire Main-Hand Support Bridging
// ============================================================================

/**
 * Resolves the effective PoE 2 weapon set from an item slot or an explicit
 * weapon-set mask (mirroring upstream PoB2 `GetSocketGroupWeaponSet`):
 * keeps `defaultWeaponSet` only when allowed, otherwise falls back to the first allowed set.
 */
export function resolveEffectiveWeaponSetForSkill(
  mainGroup: SkillGroup | undefined,
  defaultWeaponSet: WeaponSetId,
  game: GameId,
): WeaponSetId {
  if (game !== 'poe2' || !mainGroup) {
    return defaultWeaponSet;
  }
  const slotSet = getWeaponSetForSlot(mainGroup.slot);
  if (slotSet !== null) return slotSet;
  if (!mainGroup.weaponSets || mainGroup.weaponSets.length === 0) {
    return defaultWeaponSet;
  }
  const uniqueSets = Array.from(new Set(mainGroup.weaponSets)).filter(
    (s): s is WeaponSetId => s === 1 || s === 2 || s === 3,
  );
  if (uniqueSets.length === 0) {
    return defaultWeaponSet;
  }
  if (uniqueSets.includes(defaultWeaponSet)) {
    return defaultWeaponSet;
  }
  return uniqueSets[0]!;
}

export interface SquireSupportBridgeResult {
  hasSquire: boolean;
  squireQualityBonus: number;
  squireLevelBonus: number;
  bridgedSupports: GemInstance[];
}

type EquippedItemsInput =
  | ReadonlyArray<{ slot: EquipmentSlotId; item: Item }>
  | Partial<Record<EquipmentSlotId, Item | undefined>>;

function findOffHandItem(equippedItems: EquippedItemsInput, offSlot: EquipmentSlotId): Item | undefined {
  if (Array.isArray(equippedItems)) {
    return equippedItems.find((entry) => entry.slot === offSlot)?.item;
  }
  return (equippedItems as Partial<Record<EquipmentSlotId, Item | undefined>>)[offSlot];
}

function isSquireItem(item: Item | undefined): boolean {
  if (!item) return false;
  const allLines = [...item.implicits, ...item.explicits];
  if (
    allLines.some((line) =>
      /socketed support gems can also support skills from your main hand/i.test(line),
    )
  ) {
    return true;
  }
  return item.name.trim().toLowerCase() === 'the squire';
}

/**
 * Detects `The Squire` (or any off-hand item with `"Socketed Support Gems can also Support
 * Skills from your Main Hand" in the active off-hand slot) and applies socket bonuses
 * to enabled support gems from that physical slot.
 */
export function collectSquireSupportsForMainHand(
  skills: readonly SkillGroup[],
  equippedItems: EquippedItemsInput,
  getGemDef: GemDefLookup,
  activeWeaponSet: 1 | 2 | 3 = 1,
): SquireSupportBridgeResult {
  const offSlot: EquipmentSlotId = activeWeaponSet === 2 ? 'Weapon 2 Swap' : 'Weapon 2';
  const offHand = findOffHandItem(equippedItems, offSlot);
  if (!isSquireItem(offHand) || !offHand) {
    return {
      hasSquire: false,
      squireQualityBonus: 0,
      squireLevelBonus: 0,
      bridgedSupports: [],
    };
  }

  const squireRules = parseSocketedGemBonuses([...offHand.implicits, ...offHand.explicits]);
  const emptyDb = new ModDB();
  let squireQualityBonus = 0;
  let squireLevelBonus = 0;

  for (const rule of squireRules) {
    if (rule.activeOnly) continue;
    if (rule.filterKey === 'all' || rule.filterKey === 'support') {
      if (rule.kind === 'quality') squireQualityBonus += rule.value;
      if (rule.kind === 'level') squireLevelBonus += rule.value;
    }
  }

  const bridgedSupports: GemInstance[] = [];
  for (const group of skills) {
    if (!group.enabled || group.slot !== offSlot) continue;
    for (const gem of group.gems) {
      if (!gem.enabled) continue;
      const def = getGemDef(gem.gemId);
      if (!def || def.category !== 'support') continue;
      const bonus = resolveGemBonuses(def, emptyDb, squireRules);
      bridgedSupports.push({
        ...gem,
        level: Math.min(40, Math.max(1, gem.level + bonus.levelBonus)),
        quality: gem.quality + bonus.qualityBonus,
      });
    }
  }

  return {
    hasSquire: true,
    squireQualityBonus,
    squireLevelBonus,
    bridgedSupports,
  };
}

// ============================================================================
// 5. Multi-Instance Skill Count Multiplier
// ============================================================================

/**
 * Returns `Math.max(1, Math.round(gemInst.count ?? 1))` so multi-instance skills
 * (`count="3"` totems, brands, orbs, twisters, minions) scale Combined/Full DPS accurately.
 */
export function computeSkillInstanceCountMultiplier(
  gemInst?: GemInstance,
  _group?: SkillGroup,
  _skillData?: Record<string, number | boolean | string>,
): number {
  const raw = gemInst?.count;
  if (raw === undefined || !Number.isFinite(raw)) {
    return 1;
  }
  return Math.max(1, Math.round(raw));
}

// Additional granted effects from upstream PoB 2 Data/Skills; each effect has its own level table.
const POE2_SECONDARY_EFFECTS: Record<string, GemDefinition> = {
  "poe2_shatteringpalm": {
    id: "poe2_shatteringpalmexplosionplayer",
    qualityCompiledMods: [{ name: 'CritChance', type: 'MORE', value: 1, flags: 0, keywordFlags: 0 }],
    name: {"en": "Freezing Explosion", "zh": "冰冻爆炸"},
    category: "active",
    game: "poe2",
    color: "white",
    tags: ["attack", "area", "trigger", "cold"],
    skillTypes: ["Attack", "Area", "Triggerable", "Cold", "Triggered", "InbuiltTrigger", "AttackInPlace"],
    keywordFlags: 0,
    stats: [],
    castTime: 1,
    baseCritChance: 0,
    compiledMods: [{"name": "SkillPhysicalDamageConvertToCold", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 100}],
    skillData: {"showAverage": 1, "radius": 16},
    levelScaling: {
      "1": {"attackDamageMultiplierPct": 120.0},
      "2": {"attackDamageMultiplierPct": 132.0},
      "3": {"attackDamageMultiplierPct": 145.0},
      "4": {"attackDamageMultiplierPct": 158.0},
      "5": {"attackDamageMultiplierPct": 171.0},
      "6": {"attackDamageMultiplierPct": 184.0},
      "7": {"attackDamageMultiplierPct": 197.0},
      "8": {"attackDamageMultiplierPct": 208.0},
      "9": {"attackDamageMultiplierPct": 219.0},
      "10": {"attackDamageMultiplierPct": 230.0},
      "11": {"attackDamageMultiplierPct": 241.0},
      "12": {"attackDamageMultiplierPct": 253.0},
      "13": {"attackDamageMultiplierPct": 266.0},
      "14": {"attackDamageMultiplierPct": 279.0},
      "15": {"attackDamageMultiplierPct": 293.0},
      "16": {"attackDamageMultiplierPct": 308.0},
      "17": {"attackDamageMultiplierPct": 323.0},
      "18": {"attackDamageMultiplierPct": 339.0},
      "19": {"attackDamageMultiplierPct": 356.0},
      "20": {"attackDamageMultiplierPct": 374.0},
      "21": {"attackDamageMultiplierPct": 393.0},
      "22": {"attackDamageMultiplierPct": 413.0},
      "23": {"attackDamageMultiplierPct": 433.0},
      "24": {"attackDamageMultiplierPct": 455.0},
      "25": {"attackDamageMultiplierPct": 478.0},
      "26": {"attackDamageMultiplierPct": 502.0},
      "27": {"attackDamageMultiplierPct": 527.0},
      "28": {"attackDamageMultiplierPct": 553.0},
      "29": {"attackDamageMultiplierPct": 581.0},
      "30": {"attackDamageMultiplierPct": 610.0},
      "31": {"attackDamageMultiplierPct": 640.0},
      "32": {"attackDamageMultiplierPct": 672.0},
      "33": {"attackDamageMultiplierPct": 706.0},
      "34": {"attackDamageMultiplierPct": 741.0},
      "35": {"attackDamageMultiplierPct": 778.0},
      "36": {"attackDamageMultiplierPct": 817.0},
      "37": {"attackDamageMultiplierPct": 858.0},
      "38": {"attackDamageMultiplierPct": 901.0},
      "39": {"attackDamageMultiplierPct": 946.0},
      "40": {"attackDamageMultiplierPct": 993.0},
    },
    modFlags: ModFlag.Attack | ModFlag.Area,
  },
  "poe2_fortifyingcry": {
    id: "poe2_fortifyingcryshockwaveplayer",
    name: {"en": "Shield Wave", "zh": "盾波"},
    category: "active",
    game: "poe2",
    color: "white",
    tags: ["attack", "area", "trigger"],
    skillTypes: ["Attack", "Melee", "Area", "Physical", "Triggered", "Triggerable", "InbuiltTrigger", "NonWeaponAttack", "NoAttackOrCastTime", "AttackInPlace"],
    keywordFlags: 0,
    stats: [],
    castTime: 0,
    baseCritChance: 5,
    compiledMods: [],
    skillData: {"showAverage": 1, "warcryDamageAppliesToSkill": 1, "setOffHandPhysicalMin": 3, "setOffHandPhysicalMax": 5},
    levelScaling: {
      "1": {"attackDamageMultiplierPct": 50.0, "skillData": {"setOffHandPhysicalMin": 3.0, "setOffHandPhysicalMax": 5.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "2": {"attackDamageMultiplierPct": 55.0, "skillData": {"setOffHandPhysicalMin": 5.0, "setOffHandPhysicalMax": 8.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "3": {"attackDamageMultiplierPct": 61.0, "skillData": {"setOffHandPhysicalMin": 8.0, "setOffHandPhysicalMax": 12.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "4": {"attackDamageMultiplierPct": 67.0, "skillData": {"setOffHandPhysicalMin": 11.0, "setOffHandPhysicalMax": 17.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "5": {"attackDamageMultiplierPct": 73.0, "skillData": {"setOffHandPhysicalMin": 14.0, "setOffHandPhysicalMax": 21.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "6": {"attackDamageMultiplierPct": 79.0, "skillData": {"setOffHandPhysicalMin": 18.0, "setOffHandPhysicalMax": 26.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "7": {"attackDamageMultiplierPct": 85.0, "skillData": {"setOffHandPhysicalMin": 21.0, "setOffHandPhysicalMax": 32.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "8": {"attackDamageMultiplierPct": 91.0, "skillData": {"setOffHandPhysicalMin": 25.0, "setOffHandPhysicalMax": 37.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "9": {"attackDamageMultiplierPct": 97.0, "skillData": {"setOffHandPhysicalMin": 29.0, "setOffHandPhysicalMax": 43.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "10": {"attackDamageMultiplierPct": 103.0, "skillData": {"setOffHandPhysicalMin": 33.0, "setOffHandPhysicalMax": 50.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "11": {"attackDamageMultiplierPct": 109.0, "skillData": {"setOffHandPhysicalMin": 37.0, "setOffHandPhysicalMax": 56.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "12": {"attackDamageMultiplierPct": 117.0, "skillData": {"setOffHandPhysicalMin": 42.0, "setOffHandPhysicalMax": 63.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "13": {"attackDamageMultiplierPct": 125.0, "skillData": {"setOffHandPhysicalMin": 47.0, "setOffHandPhysicalMax": 70.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "14": {"attackDamageMultiplierPct": 133.0, "skillData": {"setOffHandPhysicalMin": 52.0, "setOffHandPhysicalMax": 78.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "15": {"attackDamageMultiplierPct": 142.0, "skillData": {"setOffHandPhysicalMin": 57.0, "setOffHandPhysicalMax": 85.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "16": {"attackDamageMultiplierPct": 153.0, "skillData": {"setOffHandPhysicalMin": 62.0, "setOffHandPhysicalMax": 93.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "17": {"attackDamageMultiplierPct": 164.0, "skillData": {"setOffHandPhysicalMin": 68.0, "setOffHandPhysicalMax": 101.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "18": {"attackDamageMultiplierPct": 176.0, "skillData": {"setOffHandPhysicalMin": 73.0, "setOffHandPhysicalMax": 110.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "19": {"attackDamageMultiplierPct": 189.0, "skillData": {"setOffHandPhysicalMin": 79.0, "setOffHandPhysicalMax": 119.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "20": {"attackDamageMultiplierPct": 204.0, "skillData": {"setOffHandPhysicalMin": 85.0, "setOffHandPhysicalMax": 128.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "21": {"attackDamageMultiplierPct": 220.0, "skillData": {"setOffHandPhysicalMin": 92.0, "setOffHandPhysicalMax": 137.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "22": {"attackDamageMultiplierPct": 237.0, "skillData": {"setOffHandPhysicalMin": 98.0, "setOffHandPhysicalMax": 147.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "23": {"attackDamageMultiplierPct": 255.0, "skillData": {"setOffHandPhysicalMin": 105.0, "setOffHandPhysicalMax": 157.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "24": {"attackDamageMultiplierPct": 275.0, "skillData": {"setOffHandPhysicalMin": 112.0, "setOffHandPhysicalMax": 167.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "25": {"attackDamageMultiplierPct": 296.0, "skillData": {"setOffHandPhysicalMin": 119.0, "setOffHandPhysicalMax": 178.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "26": {"attackDamageMultiplierPct": 319.0, "skillData": {"setOffHandPhysicalMin": 126.0, "setOffHandPhysicalMax": 189.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "27": {"attackDamageMultiplierPct": 344.0, "skillData": {"setOffHandPhysicalMin": 133.0, "setOffHandPhysicalMax": 200.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "28": {"attackDamageMultiplierPct": 370.0, "skillData": {"setOffHandPhysicalMin": 141.0, "setOffHandPhysicalMax": 211.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "29": {"attackDamageMultiplierPct": 399.0, "skillData": {"setOffHandPhysicalMin": 149.0, "setOffHandPhysicalMax": 223.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "30": {"attackDamageMultiplierPct": 430.0, "skillData": {"setOffHandPhysicalMin": 157.0, "setOffHandPhysicalMax": 235.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "31": {"attackDamageMultiplierPct": 463.0, "skillData": {"setOffHandPhysicalMin": 165.0, "setOffHandPhysicalMax": 247.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "32": {"attackDamageMultiplierPct": 499.0, "skillData": {"setOffHandPhysicalMin": 173.0, "setOffHandPhysicalMax": 260.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "33": {"attackDamageMultiplierPct": 537.0, "skillData": {"setOffHandPhysicalMin": 182.0, "setOffHandPhysicalMax": 273.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "34": {"attackDamageMultiplierPct": 579.0, "skillData": {"setOffHandPhysicalMin": 191.0, "setOffHandPhysicalMax": 286.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "35": {"attackDamageMultiplierPct": 624.0, "skillData": {"setOffHandPhysicalMin": 200.0, "setOffHandPhysicalMax": 299.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "36": {"attackDamageMultiplierPct": 672.0, "skillData": {"setOffHandPhysicalMin": 209.0, "setOffHandPhysicalMax": 313.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "37": {"attackDamageMultiplierPct": 724.0, "skillData": {"setOffHandPhysicalMin": 218.0, "setOffHandPhysicalMax": 327.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "38": {"attackDamageMultiplierPct": 780.0, "skillData": {"setOffHandPhysicalMin": 228.0, "setOffHandPhysicalMax": 342.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "39": {"attackDamageMultiplierPct": 840.0, "skillData": {"setOffHandPhysicalMin": 237.0, "setOffHandPhysicalMax": 356.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
      "40": {"attackDamageMultiplierPct": 905.0, "skillData": {"setOffHandPhysicalMin": 247.0, "setOffHandPhysicalMax": 371.0}, "compiledMods": [{"name": "PhysicalMin", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 5.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}, {"name": "PhysicalMax", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 7.0, "tags": [{"type": "PerStat", "stat": "ArmourOnWeapon 2", "div": 15}]}]},
    },
    modFlags: ModFlag.Attack | ModFlag.Area | ModFlag.Melee,
  },
  "poe2_bloodhoundsmark": {
    id: "poe2_bloodhoundsmarkexplosionplayer",
    name: {"en": "Blood Explosion", "zh": "鲜血爆炸"},
    category: "active",
    game: "poe2",
    color: "white",
    tags: ["attack", "area", "trigger"],
    skillTypes: ["Attack", "Area", "Triggerable", "Triggered", "InbuiltTrigger", "Physical", "UseGlobalStats", "NoAttackOrCastTime", "AttackInPlace", "NonWeaponAttack"],
    keywordFlags: 0,
    stats: [],
    castTime: 1,
    baseCritChance: 5,
    compiledMods: [{"name": "CannotBleed", "type": "FLAG", "flags": 0, "keywordFlags": 0, "value": true}],
    skillData: {"showAverage": 1, "setMainHandPhysicalMin": 7, "setMainHandPhysicalMax": 11},
    levelScaling: {
      "1": {"skillData": {"setMainHandPhysicalMin": 7.0, "setMainHandPhysicalMax": 11.0}},
      "2": {"attackDamageMultiplierPct": 110.0, "skillData": {"setMainHandPhysicalMin": 12.0, "setMainHandPhysicalMax": 18.0}},
      "3": {"attackDamageMultiplierPct": 122.0, "skillData": {"setMainHandPhysicalMin": 18.0, "setMainHandPhysicalMax": 28.0}},
      "4": {"attackDamageMultiplierPct": 133.0, "skillData": {"setMainHandPhysicalMin": 25.0, "setMainHandPhysicalMax": 38.0}},
      "5": {"attackDamageMultiplierPct": 145.0, "skillData": {"setMainHandPhysicalMin": 33.0, "setMainHandPhysicalMax": 49.0}},
      "6": {"attackDamageMultiplierPct": 157.0, "skillData": {"setMainHandPhysicalMin": 41.0, "setMainHandPhysicalMax": 61.0}},
      "7": {"attackDamageMultiplierPct": 170.0, "skillData": {"setMainHandPhysicalMin": 49.0, "setMainHandPhysicalMax": 73.0}},
      "8": {"attackDamageMultiplierPct": 182.0, "skillData": {"setMainHandPhysicalMin": 57.0, "setMainHandPhysicalMax": 86.0}},
      "9": {"attackDamageMultiplierPct": 193.0, "skillData": {"setMainHandPhysicalMin": 67.0, "setMainHandPhysicalMax": 100.0}},
      "10": {"attackDamageMultiplierPct": 205.0, "skillData": {"setMainHandPhysicalMin": 76.0, "setMainHandPhysicalMax": 114.0}},
      "11": {"attackDamageMultiplierPct": 219.0, "skillData": {"setMainHandPhysicalMin": 86.0, "setMainHandPhysicalMax": 129.0}},
      "12": {"attackDamageMultiplierPct": 233.0, "skillData": {"setMainHandPhysicalMin": 97.0, "setMainHandPhysicalMax": 145.0}},
      "13": {"attackDamageMultiplierPct": 249.0, "skillData": {"setMainHandPhysicalMin": 108.0, "setMainHandPhysicalMax": 161.0}},
      "14": {"attackDamageMultiplierPct": 266.0, "skillData": {"setMainHandPhysicalMin": 119.0, "setMainHandPhysicalMax": 178.0}},
      "15": {"attackDamageMultiplierPct": 285.0, "skillData": {"setMainHandPhysicalMin": 131.0, "setMainHandPhysicalMax": 196.0}},
      "16": {"attackDamageMultiplierPct": 305.0, "skillData": {"setMainHandPhysicalMin": 143.0, "setMainHandPhysicalMax": 214.0}},
      "17": {"attackDamageMultiplierPct": 328.0, "skillData": {"setMainHandPhysicalMin": 156.0, "setMainHandPhysicalMax": 233.0}},
      "18": {"attackDamageMultiplierPct": 352.0, "skillData": {"setMainHandPhysicalMin": 169.0, "setMainHandPhysicalMax": 253.0}},
      "19": {"attackDamageMultiplierPct": 379.0, "skillData": {"setMainHandPhysicalMin": 182.0, "setMainHandPhysicalMax": 273.0}},
      "20": {"attackDamageMultiplierPct": 408.0, "skillData": {"setMainHandPhysicalMin": 196.0, "setMainHandPhysicalMax": 294.0}},
      "21": {"attackDamageMultiplierPct": 440.0, "skillData": {"setMainHandPhysicalMin": 211.0, "setMainHandPhysicalMax": 316.0}},
      "22": {"attackDamageMultiplierPct": 474.0, "skillData": {"setMainHandPhysicalMin": 226.0, "setMainHandPhysicalMax": 338.0}},
      "23": {"attackDamageMultiplierPct": 510.0, "skillData": {"setMainHandPhysicalMin": 241.0, "setMainHandPhysicalMax": 361.0}},
      "24": {"attackDamageMultiplierPct": 550.0, "skillData": {"setMainHandPhysicalMin": 257.0, "setMainHandPhysicalMax": 385.0}},
      "25": {"attackDamageMultiplierPct": 592.0, "skillData": {"setMainHandPhysicalMin": 273.0, "setMainHandPhysicalMax": 409.0}},
      "26": {"attackDamageMultiplierPct": 638.0, "skillData": {"setMainHandPhysicalMin": 289.0, "setMainHandPhysicalMax": 434.0}},
      "27": {"attackDamageMultiplierPct": 688.0, "skillData": {"setMainHandPhysicalMin": 307.0, "setMainHandPhysicalMax": 460.0}},
      "28": {"attackDamageMultiplierPct": 741.0, "skillData": {"setMainHandPhysicalMin": 324.0, "setMainHandPhysicalMax": 486.0}},
      "29": {"attackDamageMultiplierPct": 798.0, "skillData": {"setMainHandPhysicalMin": 342.0, "setMainHandPhysicalMax": 513.0}},
      "30": {"attackDamageMultiplierPct": 860.0, "skillData": {"setMainHandPhysicalMin": 360.0, "setMainHandPhysicalMax": 541.0}},
      "31": {"attackDamageMultiplierPct": 926.0, "skillData": {"setMainHandPhysicalMin": 379.0, "setMainHandPhysicalMax": 569.0}},
      "32": {"attackDamageMultiplierPct": 998.0, "skillData": {"setMainHandPhysicalMin": 399.0, "setMainHandPhysicalMax": 598.0}},
      "33": {"attackDamageMultiplierPct": 1075.0, "skillData": {"setMainHandPhysicalMin": 418.0, "setMainHandPhysicalMax": 628.0}},
      "34": {"attackDamageMultiplierPct": 1158.0, "skillData": {"setMainHandPhysicalMin": 439.0, "setMainHandPhysicalMax": 658.0}},
      "35": {"attackDamageMultiplierPct": 1247.0, "skillData": {"setMainHandPhysicalMin": 459.0, "setMainHandPhysicalMax": 689.0}},
      "36": {"attackDamageMultiplierPct": 1344.0, "skillData": {"setMainHandPhysicalMin": 480.0, "setMainHandPhysicalMax": 720.0}},
      "37": {"attackDamageMultiplierPct": 1448.0, "skillData": {"setMainHandPhysicalMin": 502.0, "setMainHandPhysicalMax": 753.0}},
      "38": {"attackDamageMultiplierPct": 1559.0, "skillData": {"setMainHandPhysicalMin": 524.0, "setMainHandPhysicalMax": 785.0}},
      "39": {"attackDamageMultiplierPct": 1680.0, "skillData": {"setMainHandPhysicalMin": 546.0, "setMainHandPhysicalMax": 819.0}},
      "40": {"attackDamageMultiplierPct": 1810.0, "skillData": {"setMainHandPhysicalMin": 569.0, "setMainHandPhysicalMax": 853.0}},
    },
    modFlags: ModFlag.Attack | ModFlag.Area,
  },
  "poe2_volcaniceruptionsupport": {
    id: "poe2_triggeredvolcaniceruptionplayer",
    name: {"en": "Volcanic Eruption", "zh": "熔火喷发"},
    category: "active",
    game: "poe2",
    color: "white",
    tags: ["attack", "area", "trigger", "projectile", "fire"],
    skillTypes: ["Triggerable", "Triggered", "InbuiltTrigger", "Damage", "Area", "Fire", "SkillGrantedBySupport", "Attack", "Projectile", "ProjectileNoCollision", "NoAttackOrCastTime", "AttackInPlace", "Cooldown"],
    keywordFlags: 0,
    stats: [],
    castTime: 1,
    baseCritChance: 0,
    compiledMods: [{"name": "SkillPhysicalDamageConvertToFire", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 80}, {"name": "ProjectileCount", "type": "BASE", "flags": 0, "keywordFlags": 0, "value": 4}],
    skillData: {"cooldown": 0.4},
    levelScaling: {
      "1": {"attackDamageMultiplierPct": 20.0},
    },
    modFlags: ModFlag.Attack | ModFlag.Area | ModFlag.Projectile,
  },
  "poe2_doedresundoingsupport": {
    id: "poe2_chaosfrogexplosionplayer",
    name: {"en": "Dark Consequences", "zh": "黑暗后果"},
    category: "active",
    game: "poe2",
    color: "white",
    tags: ["spell", "area", "chaos", "trigger"],
    skillTypes: ["Triggered", "InbuiltTrigger", "Triggerable", "SkillGrantedBySupport", "Area", "Chaos", "Spell", "AreaSpell", "AttackInPlace", "Hit"],
    keywordFlags: 0,
    stats: [],
    castTime: 1,
    baseCritChance: 7,
    compiledMods: [],
    skillData: { fromSupport: 1, triggered: 1, triggerOnUse: 1, frogOnCursedGround: 1 },
    levelScaling: {
      "1": {"baseDamage": {"Chaos": [5.0, 10.0]}},
      "2": {"baseDamage": {"Chaos": [7.0, 14.0]}},
      "3": {"baseDamage": {"Chaos": [10.0, 19.0]}},
      "4": {"baseDamage": {"Chaos": [13.0, 24.0]}},
      "5": {"baseDamage": {"Chaos": [17.0, 31.0]}},
      "6": {"baseDamage": {"Chaos": [21.0, 38.0]}},
      "7": {"baseDamage": {"Chaos": [25.0, 47.0]}},
      "8": {"baseDamage": {"Chaos": [30.0, 56.0]}},
      "9": {"baseDamage": {"Chaos": [36.0, 67.0]}},
      "10": {"baseDamage": {"Chaos": [43.0, 79.0]}},
      "11": {"baseDamage": {"Chaos": [50.0, 93.0]}},
      "12": {"baseDamage": {"Chaos": [59.0, 109.0]}},
      "13": {"baseDamage": {"Chaos": [68.0, 127.0]}},
      "14": {"baseDamage": {"Chaos": [79.0, 147.0]}},
      "15": {"baseDamage": {"Chaos": [92.0, 170.0]}},
      "16": {"baseDamage": {"Chaos": [106.0, 197.0]}},
      "17": {"baseDamage": {"Chaos": [122.0, 227.0]}},
      "18": {"baseDamage": {"Chaos": [141.0, 261.0]}},
      "19": {"baseDamage": {"Chaos": [162.0, 300.0]}},
      "20": {"baseDamage": {"Chaos": [186.0, 345.0]}},
      "21": {"baseDamage": {"Chaos": [214.0, 397.0]}},
      "22": {"baseDamage": {"Chaos": [245.0, 456.0]}},
      "23": {"baseDamage": {"Chaos": [282.0, 523.0]}},
      "24": {"baseDamage": {"Chaos": [324.0, 601.0]}},
      "25": {"baseDamage": {"Chaos": [372.0, 691.0]}},
      "26": {"baseDamage": {"Chaos": [427.0, 793.0]}},
      "27": {"baseDamage": {"Chaos": [491.0, 912.0]}},
      "28": {"baseDamage": {"Chaos": [565.0, 1049.0]}},
      "29": {"baseDamage": {"Chaos": [650.0, 1207.0]}},
      "30": {"baseDamage": {"Chaos": [749.0, 1391.0]}},
      "31": {"baseDamage": {"Chaos": [863.0, 1603.0]}},
      "32": {"baseDamage": {"Chaos": [996.0, 1849.0]}},
      "33": {"baseDamage": {"Chaos": [1150.0, 2135.0]}},
      "34": {"baseDamage": {"Chaos": [1329.0, 2468.0]}},
      "35": {"baseDamage": {"Chaos": [1538.0, 2856.0]}},
      "36": {"baseDamage": {"Chaos": [1781.0, 3308.0]}},
      "37": {"baseDamage": {"Chaos": [2066.0, 3836.0]}},
      "38": {"baseDamage": {"Chaos": [2399.0, 4455.0]}},
      "39": {"baseDamage": {"Chaos": [2789.0, 5179.0]}},
      "40": {"baseDamage": {"Chaos": [3246.0, 6029.0]}},
    },
    modFlags: ModFlag.Spell | ModFlag.Area,
  },
};

export function getPoe2SecondarySkillData(parentId: string, effectId: string) {
  const secondary = POE2_SECONDARY_EFFECTS[parentId];
  return secondary?.id === `poe2_${effectId.toLowerCase()}` ? secondary.skillData : undefined;
}

export function getPoe2SecondaryGrantedEffect(def: GemDefinition, lookup: GemDefLookup): GemDefinition | undefined {
  if (def.game !== 'poe2') return undefined;
  if (def.grants?.length || def.additionalGrantedEffectIds?.length) {
    const granted = resolvePoe2SupportGrantedEffects(def, lookup);
    if (granted[0]) return granted[0];
  }
  const zeroCostScaling = def.levelScaling
    ? Object.fromEntries(
        Object.entries(def.levelScaling).map(([lv, entry]) => [lv, { ...entry, manaCost: 0 }]),
      )
    : undefined;
  if (def.id === 'poe2_artilleryballista') {
    const compiled = lookup('poe2_artilleryballistaprojectileplayer');
    if (compiled) {
      return {
        ...compiled,
        manaCost: 0,
        skillTypes: (compiled.skillTypes ?? def.skillTypes ?? []).filter((type) =>
          !['SummonsAttackTotem', 'SummonsTotem', 'Limit', 'Mineable', 'Trappable'].includes(type)),
      };
    }
    return { ...def, id: 'poe2_artilleryballistaprojectileplayer',
      altIds: ['ArtilleryBallistaProjectilePlayer'], name: { en: 'Ballista Bolt', zh: '弩炮箭矢' },
      manaCost: 0, ...(zeroCostScaling ? { levelScaling: zeroCostScaling } : {}),
      skillTypes: (def.skillTypes ?? []).filter((type) =>
        !['SummonsAttackTotem', 'SummonsTotem', 'Limit', 'Mineable', 'Trappable'].includes(type)) };
  }
  if (def.id === 'poe2_siegeballista') {
    const compiled = lookup('poe2_siegeballistaprojectileplayer');
    if (compiled) {
      return {
        ...compiled,
        manaCost: 0,
        skillTypes: (compiled.skillTypes ?? def.skillTypes ?? []).filter((type) =>
          !['SummonsAttackTotem', 'SummonsTotem', 'Limit', 'Mineable', 'Trappable'].includes(type)),
      };
    }
    return { ...def, id: 'poe2_siegeballistaprojectileplayer',
      altIds: ['SiegeBallistaProjectilePlayer'], name: { en: 'Artillery', zh: '炮击' },
      manaCost: 0, ...(zeroCostScaling ? { levelScaling: zeroCostScaling } : {}),
      skillTypes: (def.skillTypes ?? []).filter((type) =>
        !['SummonsAttackTotem', 'SummonsTotem', 'Limit', 'Mineable', 'Trappable'].includes(type)) };
  }
  if (def.id === 'poe2_shockburstrounds') {
    // Load ammunition has no usable damaging effect. An out-of-range selection
    // in SkillsTab falls back to the player's unsupported default attack.
    return { id: 'poe2_defaultunarmedattack', name: { en: 'Default Attack', zh: '默认攻击' },
      category: 'active', game: 'poe2', color: 'white', tags: [], skillTypes: [],
      modFlags: 0, keywordFlags: 0, stats: [], castTime: 1 / 1.65, baseCritChance: 0,
      skillData: { usesDefaultSkillFlags: 1 } };
  }
  if (def.id === 'poe2_temperweapon') {
    const combustion = lookup('poe2_temperweaponcombustionplayer');
    // Combust is an empowered hit's triggered effect and has no independent attack time.
    return combustion && { ...combustion, castTime: 0 };
  }
  const ammoAltId =
    def.category === 'active' &&
    def.id !== 'poe2_unloadammoplayer' &&
    (def.tags.includes('ammunition') || (def.skillTypes ?? []).includes('CrossbowAmmoSkill'))
      ? def.altIds?.find((alt) => /AmmoPlayer$/i.test(alt))
      : undefined;
  if (ammoAltId) {
    const nonDamageTags = def.tags.filter(
      (tag) =>
        !/^(?:physical|fire|cold|lightning|chaos|projectile|area|melee|spell|strike|slam|detonator|payoff|merging|chaining|hazard|attack|ammunition|crossbow)$/i.test(
          tag,
        ),
    );
    const zeroCostAmmoScaling = def.levelScaling
      ? Object.fromEntries(Object.keys(def.levelScaling).map((lv) => [lv, { manaCost: 0 }]))
      : undefined;
    return {
      id: `poe2_${ammoAltId.toLowerCase()}`,
      altIds: [ammoAltId, `Load ${def.name.en}`],
      game: 'poe2',
      category: 'active',
      color: def.color,
      name: {
        en: `Load ${def.name.en}`,
        zh: `装填：${def.name.zh}`,
        zhTw: `裝填：${def.name.zhTw ?? def.name.zh}`,
      },
      tags: ['attack', 'ammunition', 'crossbow', ...nonDamageTags],
      skillTypes: [
        'CrossbowAmmoSkill',
        'ReservesManually',
        'Attack',
        'Hit',
        'UsableWhileMoving',
        'MirageArcherCanUse',
        'DoesNotBreakStealth',
      ],
      modFlags: ModFlag.Attack,
      keywordFlags: 0,
      hit: false,
      castTime: 1.5,
      manaCost: 0,
      baseCritChance: 0,
      stats: [],
      compiledMods: [],
      weaponRequirements: def.weaponRequirements ?? 'Crossbow',
      skillData: {},
      ...(zeroCostAmmoScaling ? { levelScaling: zeroCostAmmoScaling } : {}),
    };
  }
  const secondary = POE2_SECONDARY_EFFECTS[def.id];
  if (!secondary) return undefined;
  const baseline = secondary.levelScaling?.[20];
  return { ...secondary, ...baseline, skillData: { ...secondary.skillData, ...baseline?.skillData } };
}

// Upstream PoB 2 grantedEffect.weaponTypes; missing entries impose no weapon restriction.
const POE2_SKILL_WEAPONS: Record<string, readonly string[]> = {
  "AzmeriPictBowRainOfSpores": ["Bow"],
  "TCTwilghtOrderSoldierCharge": ["Claw", "Dagger", "Flail", "None", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear"],
  "TCExcavatorOrbCharge": ["Claw", "Dagger", "Flail", "None", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear"],
  "GoreChargerCharge": ["Claw", "Dagger", "Flail", "None", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear"],
  "MMSVaalGuardGrenade": ["Crossbow"],
  "MMSVaalGuardOilTrap": ["Crossbow"],
  "RisenArbalestRainOfArrows": ["Bow"],
  "TCHellscapePaleElite2Charge": ["Claw", "Dagger", "Flail", "None", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear"],
  "TCRathbreakerDrivebyCharge": ["Claw", "Dagger", "Flail", "None", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear"],
  "TCAncestralLeagueKaruiHulk": ["Claw", "Dagger", "Flail", "None", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear"],
  "WolfLeapAttackMinion": ["One Hand Axe", "One Hand Mace", "One Hand Sword", "Staff", "Two Hand Axe", "Two Hand Mace", "Two Hand Sword"],
  "BarragePlayer": ["Bow", "Spear"],
  "BloodHuntPlayer": ["Spear"],
  "CullTheWeakPlayer": ["Spear"],
  "DetonatingArrowPlayer": ["Bow"],
  "DisengagePlayer": ["Spear"],
  "ElectrocutingArrowPlayer": ["Bow"],
  "ElementalSunderingPlayer": ["Spear"],
  "EscapeShotPlayer": ["Bow"],
  "ExplosiveSpearPlayer": ["Spear"],
  "FangsOfFrostPlayer": ["Spear"],
  "FreezingSalvoPlayer": ["Bow"],
  "GasArrowPlayer": ["Bow"],
  "GlacialLancePlayer": ["Spear"],
  "HeraldOfPlaguePlayer": ["Bow", "Claw", "Crossbow", "Dagger", "Flail", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear", "Staff", "Talisman", "Two Hand Axe", "Two Hand Mace", "Two Hand Sword"],
  "HeraldOfThunderPlayer": ["Bow", "Claw", "Crossbow", "Dagger", "Flail", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear", "Staff", "Talisman", "Two Hand Axe", "Two Hand Mace", "Two Hand Sword"],
  "IceShotPlayer": ["Bow"],
  "IceTippedArrowsPlayer": ["Bow", "Spear"],
  "LightningArrowPlayer": ["Bow"],
  "LightningRodPlayer": ["Bow"],
  "LightningSpearPlayer": ["Spear"],
  "MagneticSalvoPlayer": ["Bow"],
  "MetaMirageArcherPlayer": ["Bow", "Crossbow", "Spear"],
  "MirageArcherSpawnPlayer": ["Bow", "Crossbow", "Spear"],
  "PhantasmalArrowPlayer": ["Bow"],
  "PoisonBurstArrowPlayer": ["Bow"],
  "PrimalStrikesPlayer": ["Spear"],
  "RainOfArrowsPlayer": ["Bow"],
  "RakePlayer": ["Spear"],
  "RapidAssaultPlayer": ["Spear"],
  "ShatteringSpitePlayer": ["Spear"],
  "ShockchainArrowPlayer": ["Bow"],
  "SnipePlayer": ["Bow"],
  "SpearOfSolarisPlayer": ["Spear"],
  "SpearfieldPlayer": ["Spear"],
  "SpiralVolleyPlayer": ["Bow"],
  "StormLancePlayer": ["Spear"],
  "StormcallerArrowPlayer": ["Bow"],
  "ThunderousLeapPlayer": ["Spear"],
  "TornadoShotPlayer": ["Bow"],
  "ToxicDomainPlayer": ["Bow", "Crossbow", "Spear"],
  "ToxicGrowthPlayer": ["Bow"],
  "TwisterPlayer": ["Spear"],
  "VineArrowPlayer": ["Bow"],
  "WhirlingSlashPlayer": ["Spear"],
  "WhirlwindLancePlayer": ["Spear"],
  "WindDancerPlayer": ["Bow", "Claw", "Crossbow", "Dagger", "Flail", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear", "Staff", "Talisman", "Two Hand Axe", "Two Hand Mace", "Two Hand Sword"],
  "TriggeredWindDancerPlayer": ["Bow", "Claw", "Crossbow", "Dagger", "Flail", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear", "Staff", "Talisman", "Two Hand Axe", "Two Hand Mace", "Two Hand Sword"],
  "WindSerpentsFuryPlayer": ["Spear"],
  "ChargedStaffPlayer": ["Staff"],
  "ChargedStaffShockwavePlayer": ["Staff"],
  "CracklingPalmPlayer": ["None"],
  "FallingThunderPlayer": ["Staff"],
  "FlickerStrikePlayer": ["Staff"],
  "FrozenLocusPlayer": ["Staff"],
  "GatheringStormPlayer": ["Staff"],
  "GlacialCascadePlayer": ["Staff"],
  "HandOfChayulaPlayer": ["Staff"],
  "HeraldOfIcePlayer": ["Bow", "Claw", "Crossbow", "Dagger", "Flail", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear", "Staff", "Talisman", "Two Hand Axe", "Two Hand Mace", "Two Hand Sword"],
  "IceStrikePlayer": ["Staff"],
  "KillingPalmPlayer": ["Staff"],
  "MantraOfDestructionPlayer": ["Staff"],
  "ShatteringPalmPlayer": ["Staff"],
  "ShatteringPalmExplosionPlayer": ["Staff"],
  "SiphoningStrikePlayer": ["Staff"],
  "StaggeringPalmPlayer": ["Staff"],
  "StaggeringPalmProjectilePlayer": ["Staff"],
  "StormWavePlayer": ["Staff"],
  "TempestBellPlayer": ["Staff"],
  "TempestFlurryPlayer": ["Staff"],
  "VaultingImpactPlayer": ["Staff"],
  "WaveOfFrostPlayer": ["Staff"],
  "WhirlingAssaultPlayer": ["Staff"],
  "GaleStrikePlayer": ["Staff"],
  "AcidicConcoctionPlayer": ["None"],
  "ArchonOfChayulaPlayer": ["Bow", "Claw", "Crossbow", "Dagger", "Flail", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear", "Staff", "Talisman", "Two Hand Axe", "Two Hand Mace", "Two Hand Sword"],
  "ArchonOfChayulaTornadoPlayer": ["Bow", "Claw", "Crossbow", "Dagger", "Flail", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear", "Staff", "Talisman", "Two Hand Axe", "Two Hand Mace", "Two Hand Sword"],
  "BleedingConcoctionPlayer": ["None"],
  "MeleeBowPlayer": ["Bow"],
  "MeleeCrossbowPlayer": ["Crossbow"],
  "UnloadAmmoPlayer": ["Crossbow"],
  "CrushingFearPlayer": ["Staff"],
  "ExplosiveConcoctionPlayer": ["None"],
  "TriggeredFistOfKalguurPlayer": ["Claw", "Dagger", "Flail", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear", "Staff", "Talisman", "Two Hand Axe", "Two Hand Mace", "Two Hand Sword"],
  "FragmentsOfThePastPlayer": ["Bow", "Claw", "Crossbow", "Dagger", "Flail", "None", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear", "Staff", "Talisman", "Two Hand Axe", "Two Hand Mace", "Two Hand Sword"],
  "FulminatingConcoctionPlayer": ["None"],
  "GelidPalmPlayer": ["None"],
  "MeleeGrenadeLauncherPlayer": ["Crossbow"],
  "HollowFocusPlayer": ["Claw", "Dagger", "Flail", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear", "Staff", "Talisman", "Two Hand Axe", "Two Hand Mace", "Two Hand Sword"],
  "MetaHollowFormPlayer": ["Claw", "Dagger", "Flail", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear", "Staff", "Talisman", "Two Hand Axe", "Two Hand Mace", "Two Hand Sword"],
  "HollowResonancePlayer": ["Claw", "Dagger", "Flail", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear", "Staff", "Two Hand Axe", "Two Hand Mace", "Two Hand Sword"],
  "Melee1HMacePlayer": ["One Hand Mace"],
  "Melee2HMacePlayer": ["Two Hand Mace"],
  "MeleeMaceMacePlayer": ["One Hand Mace", "Two Hand Mace"],
  "ManifestWeaponPlayer": ["Claw", "Dagger", "Flail", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear", "Staff", "Talisman", "Two Hand Axe", "Two Hand Mace", "Two Hand Sword"],
  "BearMaulPlayer": ["Talisman"],
  "MetaMirageDeadeyePlayer": ["Bow", "Crossbow", "Spear"],
  "MirageDeadeyeSpawnPlayer": ["Bow", "Crossbow", "Spear"],
  "MeleeQuarterstaffPlayer": ["Staff"],
  "RainOfBladesPlayer": ["Bow", "Claw", "Crossbow", "Dagger", "Flail", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear", "Staff", "Talisman", "Two Hand Axe", "Two Hand Mace", "Two Hand Sword"],
  "RainOfBladesTriggeredPlayer": ["Bow", "Claw", "Crossbow", "Dagger", "Flail", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear", "Staff", "Talisman", "Two Hand Axe", "Two Hand Mace", "Two Hand Sword"],
  "WyvernRendPlayer": ["Talisman"],
  "ShatteringConcoctionPlayer": ["None"],
  "WolfShredPlayer": ["Talisman"],
  "SmashToSmithereensPlayer": ["Bow", "Claw", "Crossbow", "Dagger", "Flail", "None", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear", "Staff", "Talisman", "Two Hand Axe", "Two Hand Mace", "Two Hand Sword"],
  "MeleeSpearOffHandPlayer": ["Spear"],
  "MeleeSpearPlayer": ["Spear"],
  "SpearThrowPlayer": ["Spear"],
  "StarbornOnslaughtPlayer": ["Two Hand Mace"],
  "TemperWeaponPlayer": ["Claw", "Dagger", "Flail", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear", "Staff", "Two Hand Axe", "Two Hand Mace", "Two Hand Sword"],
  "TemperWeaponCombustionPlayer": ["Claw", "Dagger", "Flail", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear", "Staff", "Two Hand Axe", "Two Hand Mace", "Two Hand Sword"],
  "VividStampedePlayer": ["Bow", "Claw", "Crossbow", "Dagger", "Flail", "None", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear", "Staff", "Talisman", "Two Hand Axe", "Two Hand Mace", "Two Hand Sword"],
  "VoidIllusionPlayer": ["Bow", "Claw", "Crossbow", "Dagger", "Flail", "None", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear", "Staff", "Talisman", "Two Hand Axe", "Two Hand Mace", "Two Hand Sword"],
  "VoltaicBarrierPlayer": ["Bow", "Claw", "Crossbow", "Dagger", "Flail", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear", "Staff", "Two Hand Axe", "Two Hand Mace", "Two Hand Sword"],
  "VoltaicBarrierTriggeredChainLightningPlayer": ["Bow", "Claw", "Crossbow", "Dagger", "Flail", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear", "Staff", "Two Hand Axe", "Two Hand Mace", "Two Hand Sword"],
  "AncestralCryPlayer": ["Claw", "Dagger", "Flail", "None", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear", "Staff", "Talisman", "Two Hand Axe", "Two Hand Mace", "Two Hand Sword"],
  "AncestralWarriorTotemPlayer": ["One Hand Mace", "Two Hand Mace"],
  "WolfArcticHowlPlayer": ["Talisman"],
  "ArmourBreakerPlayer": ["One Hand Mace", "Two Hand Mace"],
  "ArtilleryBallistaPlayer": ["Crossbow"],
  "ArtilleryBallistaProjectilePlayer": ["Crossbow"],
  "BoneshatterPlayer": ["One Hand Mace", "Two Hand Mace"],
  "ClusterGrenadePlayer": ["Crossbow"],
  "CrossbowRequiemAmmoPlayer": ["Crossbow"],
  "CrossbowRequiemPlayer": ["Crossbow"],
  "WolfCrossSlashPlayer": ["Talisman"],
  "WyvernDevourPlayer": ["Talisman"],
  "EarthquakePlayer": ["One Hand Mace", "Two Hand Mace"],
  "EarthshatterPlayer": ["One Hand Mace", "Two Hand Mace"],
  "EmergencyReloadPlayer": ["Crossbow"],
  "ExplosiveGrenadePlayer": ["Crossbow"],
  "MetaFeralInvocationPlayer": ["Talisman"],
  "FerociousRoarMetaPlayer": ["Talisman"],
  "WyvernFlameBreathPlayer": ["Talisman"],
  "FlashGrenadePlayer": ["Crossbow"],
  "ForgeHammerPlayer": ["One Hand Mace", "Two Hand Mace"],
  "FuriousSlamPlayer": ["Talisman"],
  "BearFuryOfTheMountainPlayer": ["Talisman"],
  "ToxicGrenadePlayer": ["Crossbow"],
  "HammerOfTheGodsPlayer": ["One Hand Mace", "Two Hand Mace"],
  "HeraldOfAshPlayer": ["Bow", "Claw", "Crossbow", "Dagger", "Flail", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear", "Staff", "Talisman", "Two Hand Axe", "Two Hand Mace", "Two Hand Sword"],
  "HeraldOfBloodPlayer": ["Bow", "Claw", "Crossbow", "Dagger", "Flail", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear", "Staff", "Talisman", "Two Hand Axe", "Two Hand Mace", "Two Hand Sword"],
  "LeapSlamPlayer": ["One Hand Mace", "Two Hand Mace"],
  "ArmourPiercingBoltsAmmoPlayer": ["Crossbow"],
  "ArmourPiercingBoltsPlayer": ["Crossbow"],
  "ExplosiveShotAmmoPlayer": ["Crossbow"],
  "ExplosiveShotPlayer": ["Crossbow"],
  "FragmentationRoundsAmmoPlayer": ["Crossbow"],
  "FragmentationRoundsPlayer": ["Crossbow"],
  "GalvanicShardsAmmoPlayer": ["Crossbow"],
  "GalvanicShardsPlayer": ["Crossbow"],
  "GlacialBoltAmmoPlayer": ["Crossbow"],
  "GlacialBoltPlayer": ["Crossbow"],
  "HailstormRoundsAmmoPlayer": ["Crossbow"],
  "HailstormRoundsPlayer": ["Crossbow"],
  "HighVelocityRoundsAmmoPlayer": ["Crossbow"],
  "HighVelocityRoundsPlayer": ["Crossbow"],
  "IceShardsAmmoPlayer": ["Crossbow"],
  "IceShardsPlayer": ["Crossbow"],
  "IncendiaryShotAmmoPlayer": ["Crossbow"],
  "IncendiaryShotPlayer": ["Crossbow"],
  "PermafrostBoltsAmmoPlayer": ["Crossbow"],
  "PermafrostBoltsPlayer": ["Crossbow"],
  "PlasmaBlastAmmoPlayer": ["Crossbow"],
  "PlasmaBlastPlayer": ["Crossbow"],
  "RapidShotAmmoPlayer": ["Crossbow"],
  "RapidShotPlayer": ["Crossbow"],
  "ShockburstRoundsAmmoPlayer": ["Crossbow"],
  "ShockburstRoundsPlayer": ["Crossbow"],
  "SiegeCascadeAmmoPlayer": ["Crossbow"],
  "SiegeCascadePlayer": ["Crossbow"],
  "StormblastBoltsAmmoPlayer": ["Crossbow"],
  "StormblastBoltsPlayer": ["Crossbow"],
  "LunarAssaultPlayer": ["Talisman"],
  "WolfLunarBlessingPlayer": ["Talisman"],
  "WolfLunarBlessingBeamAttackPlayer": ["Talisman"],
  "MoltenBlastPlayer": ["One Hand Mace", "Two Hand Mace"],
  "MoltenCrashPlayer": ["Talisman"],
  "MetaMortarCannonPlayer": ["Crossbow"],
  "OilBarragePlayer": ["Talisman"],
  "OilGrenadePlayer": ["Crossbow"],
  "PerfectStrikePlayer": ["One Hand Mace", "Two Hand Mace"],
  "WolfPouncePlayer": ["Talisman"],
  "BearRampagePlayer": ["Talisman"],
  "RollingMagmaPlayer": ["Talisman"],
  "RollingSlamPlayer": ["One Hand Mace", "Two Hand Mace"],
  "SavageFuryActivePlayer": ["Talisman"],
  "ShardScavengerPlayer": ["Crossbow"],
  "ShockwaveTotemPlayer": ["Bow", "Claw", "Crossbow", "Dagger", "Flail", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear", "Staff", "Talisman", "Two Hand Axe", "Two Hand Mace", "Two Hand Sword"],
  "ShockwaveTotemQuakePlayer": ["Bow", "Claw", "Crossbow", "Dagger", "Flail", "One Hand Axe", "One Hand Mace", "One Hand Sword", "Spear", "Staff", "Talisman", "Two Hand Axe", "Two Hand Mace", "Two Hand Sword"],
  "SiegeBallistaPlayer": ["Crossbow"],
  "SiegeBallistaProjectilePlayer": ["Crossbow"],
  "StampedePlayer": ["One Hand Mace", "Two Hand Mace"],
  "SunderPlayer": ["One Hand Mace", "Two Hand Mace"],
  "SuperchargedSlamPlayer": ["Two Hand Mace"],
  "VolcanicFissurePlayer": ["One Hand Mace", "Two Hand Mace"],
  "ShockGrenadePlayer": ["Crossbow"],
  "WalkingCalamityPlayer": ["Talisman"],
  "WalkingCalamityMeteorPlayer": ["Talisman"],
  "WingBlastPlayer": ["Talisman"],
};
export const POE2_ALL_MARTIAL_WEAPON_TYPES: readonly string[] = [
  'Bow',
  'Claw',
  'Crossbow',
  'Dagger',
  'Flail',
  'One Hand Axe',
  'One Hand Mace',
  'One Hand Sword',
  'Spear',
  'Staff',
  'Talisman',
  'Trap',
  'Two Hand Axe',
  'Two Hand Mace',
  'Two Hand Sword',
];

const POE2_MELEE_MARTIAL_WEAPON_TYPES: readonly string[] = [
  'Claw',
  'Dagger',
  'Flail',
  'One Hand Axe',
  'One Hand Mace',
  'One Hand Sword',
  'Spear',
  'Staff',
  'Talisman',
  'Two Hand Axe',
  'Two Hand Mace',
  'Two Hand Sword',
];

const POE2_NON_TALISMAN_MARTIAL_WEAPON_TYPES: readonly string[] =
  POE2_ALL_MARTIAL_WEAPON_TYPES.filter((type) => type !== 'Talisman');

const POE2_NON_TALISMAN_MELEE_MARTIAL_WEAPON_TYPES: readonly string[] =
  POE2_MELEE_MARTIAL_WEAPON_TYPES.filter((type) => type !== 'Talisman');

/**
 * Parses PoE 2 catalog `weaponRequirements` strings (including all 1.0 Sword, Dagger,
 * Trap, Flail, Claw, Shield, Unarmed, and Martial Weapon variants) into canonical
 * weapon requirement tokens matching `POE2_SKILL_WEAPONS`.
 */
export function parsePoe2WeaponRequirements(req?: string): readonly string[] | undefined {
  if (!req) return undefined;
  const trimmed = req.trim();
  if (!trimmed) return undefined;
  const parts = trimmed.split(/\s*(?:,|\bor\b)\s*/i).map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return undefined;
  const out = new Set<string>();
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === 'any martial weapon') {
      for (const t of POE2_ALL_MARTIAL_WEAPON_TYPES) out.add(t);
    } else if (lower === 'any non-talisman martial weapon') {
      for (const t of POE2_NON_TALISMAN_MARTIAL_WEAPON_TYPES) out.add(t);
    } else if (lower === 'any melee martial weapon') {
      for (const t of POE2_MELEE_MARTIAL_WEAPON_TYPES) out.add(t);
    } else if (lower === 'any non-talisman melee martial weapon') {
      for (const t of POE2_NON_TALISMAN_MELEE_MARTIAL_WEAPON_TYPES) out.add(t);
    } else if (lower === 'unarmed' || lower === 'none') {
      out.add('None');
    } else if (lower === 'quarterstaff' || lower === 'staff') {
      out.add('Staff');
    } else if (lower === 'any shield') {
      out.add('Shield');
    } else if (lower === 'armoured shield') {
      out.add('Armoured Shield');
    } else if (SHIELD_ITEM_TYPES.some(type => type.toLowerCase() === lower)) {
      out.add(SHIELD_ITEM_TYPES.find(type => type.toLowerCase() === lower)!);
    } else if (lower === 'one hand sword') {
      out.add('One Hand Sword');
    } else if (lower === 'two hand sword') {
      out.add('Two Hand Sword');
    } else if (lower === 'one hand axe') {
      out.add('One Hand Axe');
    } else if (lower === 'two hand axe') {
      out.add('Two Hand Axe');
    } else if (lower === 'one hand mace') {
      out.add('One Hand Mace');
    } else if (lower === 'two hand mace') {
      out.add('Two Hand Mace');
    } else if (lower === 'bow') {
      out.add('Bow');
    } else if (lower === 'crossbow') {
      out.add('Crossbow');
    } else if (lower === 'spear') {
      out.add('Spear');
    } else if (lower === 'dagger') {
      out.add('Dagger');
    } else if (lower === 'claw') {
      out.add('Claw');
    } else if (lower === 'flail') {
      out.add('Flail');
    } else if (lower === 'trap') {
      out.add('Trap');
    } else if (lower === 'talisman') {
      out.add('Talisman');
    } else {
      out.add(part);
    }
  }
  return out.size > 0 ? Array.from(out) : undefined;
}

export function isPoe2GrenadeSkill(def: GemDefinition): boolean {
  if (def.category !== 'active') return false;
  return (
    (def.skillTypes ?? []).some((t) => t.toLowerCase() === 'grenade') ||
    def.tags.some((t) => t.toLowerCase() === 'grenade')
  );
}

export function getPoe2SkillWeaponTypes(def: GemDefinition, skillId?: string): readonly string[] | undefined {
  // One compact Parry definition covers the shield, sword and dagger grants.
  if (def.id === 'poe2_parry') {
    if (skillId === 'ParryDaggerPlayer') return ['Dagger'];
    if (skillId === 'ParrySwordPlayer' || skillId === 'ParrySwordTwoHandPlayer') return ['One Hand Sword', 'Two Hand Sword'];
    if (skillId === 'ParryPlayer') return ['Buckler', 'Targe'];
    return ['Buckler', 'Targe', 'One Hand Sword', 'Two Hand Sword', 'Dagger'];
  }
  if (def.id === 'poe2_shieldthrow' && def.weaponRequirements === 'Shield') return ['Buckler', 'Targe'];
  if (skillId && POE2_SKILL_WEAPONS[skillId]) return POE2_SKILL_WEAPONS[skillId];
  for (const id of def.altIds ?? []) {
    if (POE2_SKILL_WEAPONS[id]) return POE2_SKILL_WEAPONS[id];
  }
  return parsePoe2WeaponRequirements(def.weaponRequirements);
}

export function getEffectivePoe2SkillWeaponTypes(
  def: GemDefinition,
  opts?: {
    skillId?: string;
    canUseGrenadesWithAnyMartialWeapon?: boolean;
  },
): readonly string[] | undefined {
  if (opts?.canUseGrenadesWithAnyMartialWeapon && isPoe2GrenadeSkill(def)) {
    return POE2_ALL_MARTIAL_WEAPON_TYPES;
  }
  return getPoe2SkillWeaponTypes(def, opts?.skillId);
}

export function matchesPoe2WeaponType(
  type: string,
  opts: {
    weaponStats?: WeaponBaseStats;
    item?: Item;
    usingShield?: boolean;
    offHandBase?: { itemType?: string; subType?: string; craftTags?: readonly string[]; tags?: readonly string[] };
    hollowPalmActive?: boolean;
    isUnarmedConcoction?: boolean;
    hasUsableWeaponBase?: boolean;
  },
): boolean {
  const { weaponStats, item, usingShield, hollowPalmActive, isUnarmedConcoction } = opts;
  const hasUsableWeaponBase = opts.hasUsableWeaponBase ?? true;
  if (type === 'None') return Boolean(isUnarmedConcoction) || !weaponStats;
  if (isShieldItemType(type) || type === 'Armoured Shield') {
    const base = opts.offHandBase;
    const tags = [...(base?.craftTags ?? []), ...(base?.tags ?? [])];
    if (!usingShield && !isShieldItemType(base?.itemType) && !tags.includes('shield')) return false;
    if (type === 'Shield') return true;
    const subtype = base?.subType;
    const buckler = base?.itemType === 'Buckler' || subtype === 'Evasion' || tags.includes('dex_shield') || tags.includes('buckler');
    if (type === 'Armoured Shield') return !buckler;
    if (type === base?.itemType || type === subtype) return true;
    if (type === 'Buckler') return buckler;
    if (type === 'Targe') return subtype === 'Armour/Evasion' || tags.includes('str_dex_shield') || tags.includes('targe');
    if (type === 'Crest Shield') return subtype === 'Armour/Energy Shield' || tags.includes('str_int_shield') || tags.includes('crest');
    return type === 'Tower Shield' && (subtype === 'Armour' || tags.includes('str_shield') || tags.includes('tower'));
  }
  if ((type === 'Staff' || type === 'Quarterstaff') && hollowPalmActive) return true;
  if (!hasUsableWeaponBase) return false;
  const baseName = item?.baseName ?? '';
  const baseEntry = baseName ? getBaseItemStats(baseName, 0, 'poe2') : undefined;
  const baseItemType = baseEntry?.itemType;
  const resolvedStats = weaponStats ?? baseEntry?.weapon;
  const wt = resolvedStats?.weaponType;
  const isTwoHanded = Boolean(resolvedStats?.twoHanded);
  if (type === 'Spear') {
    return wt === 'Spear' || /\bspear\b/i.test(baseName) || baseItemType === 'Spear';
  }
  if (type === 'Staff' || type === 'Quarterstaff') {
    return (
      Boolean(hollowPalmActive) ||
      wt === 'Quarterstaff' ||
      (wt === 'Staff' && (baseItemType === 'Quarterstaff' || /\bquarterstaff\b/i.test(baseName)))
    );
  }
  if (type === 'Flail') {
    return (wt as string | undefined) === 'Flail' || baseItemType === 'Flail' || /\bflail\b/i.test(baseName);
  }
  if (type === 'One Hand Mace') {
    return wt === 'Mace' && !isTwoHanded && baseItemType !== 'Flail' && !/\bflail\b/i.test(baseName);
  }
  if (type === 'Two Hand Mace') return wt === 'Mace' && isTwoHanded;
  if (type === 'One Hand Sword') {
    return wt === 'Sword' && !isTwoHanded && baseItemType !== 'Spear' && !/\bspear\b/i.test(baseName);
  }
  if (type === 'Two Hand Sword') return wt === 'Sword' && isTwoHanded;
  if (type === 'One Hand Axe') return wt === 'Axe' && !isTwoHanded;
  if (type === 'Two Hand Axe') return wt === 'Axe' && isTwoHanded;
  return wt === type;
}

export const POE2_HOLLOW_PALM_PHYSICAL: readonly (readonly [number, number])[] = [[11, 17], [18, 27], [27, 41], [37, 55], [47, 70], [57, 86], [67, 100], [78, 117], [88, 132], [99, 148], [109, 164], [114, 171], [118, 177], [128, 192], [138, 207], [146, 219], [155, 233], [164, 245], [172, 258], [180, 270], [187, 281], [194, 291], [200, 300], [207, 310], [213, 320], [219, 329], [226, 339], [232, 348], [239, 358], [245, 367], [251, 377], [258, 387], [264, 396], [270, 405], [276, 415], [283, 424], [289, 434], [295, 443], [302, 452], [308, 462]];

/** Minion profiles, active counts and per-entity/group offence calculation. */
import {
  type DamageRange,
  type DamageType,
  type GameId,
  type GemDefinition,
  type GemInstance,
  type SkillGroup,
  type WeaponBaseStats,
  type WeaponSetId,
  DAMAGE_TYPES,
  KeywordFlag,
  ModFlag,
} from '@webpob/core';
import { findSpectreCompanionEntry, getGameRuntimeConstants, getGemById, getRuleset, POE1_MINION_PROFILES } from '@webpob/data';
import {
  type MinionBaseProfile,
  type SkillDataMap,
  clamp,
  DMG_BIT,
  ELE_MASK,
  emptyDamageRanges,
  POB_MINION_DAMAGE_GROWTH_PER_LEVEL,
  POB_SERVER_TICK_SEC,
  round2,
} from './actorRuntimeTypes.js';
import {
  type AuthenticDotResult,
  type EnemyDefenceProfile,
  computeAuthenticAilmentAndSkillDots,
} from './ailmentAndDotEngine.js';
import { convertDamage, addDamagePacket } from './damageConversion.js';
import { ModDB } from './modDb.js';
import { computePoe2CritMultiplier } from './offenceUpgrade.js';
import monsterReservations from './poe2/poe2MonsterReservations.json';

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

/** Selected monster identity takes precedence over the summoning gem's default actor. */
export function resolvePoe2MinionProfile(
  gem: MinionOffenceInput['gemInst'],
  fallback?: MinionBaseProfile,
  effectiveLevel = 20,
): MinionBaseProfile | undefined {
  // Retain historical selections in build data, but never create an actor for
  // an explicit monster removed from the current upstream Spectres table.
  if (gem?.skillMinion?.startsWith('Metadata/Monsters/') &&
    /^poe2_(?:summonspectre|summonbeast|tamebeast)$/.test(gem.gemId ?? '') &&
    !Object.hasOwn(monsterReservations, gem.skillMinion)) return undefined;
  const level = clamp(Math.floor(effectiveLevel), 1, 40);
  const water = gem?.gemId === 'poe2_ascendancysummonwaterdjinn';
  const sand = gem?.gemId === 'poe2_ascendancysummonsanddjinn';
  const stormMage = gem?.gemId === 'poe2_skeletalstormmage';
  if (water || sand && gem?.skillMinionSkill === 2 || stormMage) {
    const table = water ? POE2_NAVIRA_DAMAGE : sand ? POE2_KELARI_DAMAGE : POE2_STORM_MAGE_DAMAGE;
    const range = table[level - 1]!;
    const dealsDamage = !water || gem?.skillMinionSkill === 2;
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
      critChance: dealsDamage ? water ? 12 : sand ? 15 : 9 : 0,
      critMultiplier: 200,
      isSpell: true,
      minionSkillTypes: water
        ? ['Spell', 'Area', 'Cold', 'Damage', 'Cooldown', 'AttackInPlace']
        : sand ? ['Spell', 'Area', 'Physical', 'Damage', 'Cooldown']
          : ['Spell', 'Area', 'AreaSpell', 'Lightning', 'Damage', 'Chains', 'Triggerable', 'Multicastable', 'Unleashable'],
      modFlags: ModFlag.Spell | ModFlag.Cast | ModFlag.Hit | ModFlag.Area,
    };
  }
  const skillMinion = (gem?.skillMinion ?? '').trim();
  const nameSpec = (gem?.nameSpec ?? '').trim();
  let hostile = false;
  let damage: number;
  let attackTime: number;
  let critChance = 5;
  let spread = 0.2;
  const isSilverfist = skillMinion
    ? /(?:^|[\\/\s])QuadrillaBossMinion1\b|^Mighty Silverfist$/i.test(skillMinion)
    : /^Mighty Silverfist$/i.test(nameSpec);
  const isPlagueHarvester = skillMinion
    ? /PlagueBringer|^Plague Harvester$/i.test(skillMinion)
    : /PlagueBringer|^Plague Harvester$/i.test(nameSpec);
  const isPoweredZealot = skillMinion
    ? /VaalZealotDaggersLightning|^Powered Zealot$/i.test(skillMinion)
    : /VaalZealotDaggersLightning|^Powered Zealot$/i.test(nameSpec);
  if (isSilverfist) {
    damage = 4.63; attackTime = 1.995; critChance = 15; hostile = true;
  } else if (isPlagueHarvester) {
    damage = 2; attackTime = 1.755; hostile = true;
  } else if (isPoweredZealot) {
    damage = 1; attackTime = 1.245; hostile = true;
  } else if (gem?.gemId === 'poe2_wildprotector') {
    damage = 4.5; attackTime = 0.8 / 1.2;
  } else if (gem?.gemId === 'poe2_skeletalbrute') {
    damage = 2.4; attackTime = 1.75; spread = 0.3;
  } else if (gem?.gemId === 'poe2_skeletalarsonist') {
    damage = 0.7; attackTime = 1; spread = 0.3;
  } else if (gem?.gemId === 'poe2_skeletalsniper') {
    damage = 1.15; attackTime = 1.5; spread = 0.3;
  } else {
    const catalogEntry = findSpectreCompanionEntry('poe2', gem?.skillMinion, gem?.nameSpec);
    if (!catalogEntry) return fallback;
    const monsterBase = Math.floor(POE2_MONSTER_DAMAGE[level * 2 - 1]!) * catalogEntry.damageMult;
    const minRoll = Math.floor(monsterBase * (1 - spread));
    const maxRoll = Math.floor(monsterBase * (1 + spread));
    if (catalogEntry.isSpell) {
      const element = catalogEntry.spellElement ?? 'Cold';
      return {
        ...fallback,
        physicalMin: element === 'Physical' ? minRoll : 0,
        physicalMax: element === 'Physical' ? maxRoll : 0,
        elementalDamage: element === 'Physical' ? undefined : { [element]: [minRoll, maxRoll] },
        baseDamage: undefined,
        attacksPerSecond: 0,
        castTime: catalogEntry.attackTime,
        critChance: catalogEntry.critChance,
        critMultiplier: 200,
        damageEffectivenessPct: 100,
        baseLevel: level,
        poe2MonsterDamage: true,
        isSpell: true,
        minionSkillTypes: [...catalogEntry.minionSkillTypes],
        modFlags: catalogEntry.modFlags,
        keywordFlags: catalogEntry.keywordFlags,
      };
    }
    return {
      ...fallback,
      physicalMin: minRoll,
      physicalMax: maxRoll,
      elementalDamage: undefined,
      baseDamage: undefined,
      attacksPerSecond: 1 / catalogEntry.attackTime,
      critChance: catalogEntry.critChance,
      critMultiplier: 200,
      damageEffectivenessPct: 100,
      baseLevel: level,
      poe2MonsterDamage: true,
      isSpell: false,
      minionSkillTypes: [...catalogEntry.minionSkillTypes],
      modFlags: catalogEntry.modFlags,
      keywordFlags: catalogEntry.keywordFlags,
      ...(catalogEntry.conversions ? { conversions: catalogEntry.conversions } : {}),
    };
  }
  const baseDamage = Math.floor(hostile ? POE2_MONSTER_DAMAGE[level * 2 - 1]! : poe2MinionDamageAtLevel(level)) * damage;
  return {
    ...fallback,
    physicalMin: Math.floor(baseDamage * (1 - spread)),
    physicalMax: Math.floor(baseDamage * (1 + spread)),
    elementalDamage: undefined,
    baseDamage: undefined,
    attacksPerSecond: 1 / attackTime,
    critChance,
    critMultiplier: 200,
    damageEffectivenessPct: hostile ? 100 : damage * 100,
    baseLevel: level,
    poe2MonsterDamage: hostile,
    isSpell: false,
    minionSkillTypes: gem?.gemId === 'poe2_skeletalarsonist'
      ? ['Attack', 'Projectile', 'Area', 'Grenade', 'Duration', 'Damage']
      : gem?.gemId === 'poe2_skeletalsniper'
        ? ['Attack', 'Projectile', 'RangedAttack', 'Damage']
        : ['Attack', 'Melee', 'MeleeSingleTarget', 'Damage'],
    ...(gem?.gemId === 'poe2_skeletalsniper'
      ? { modFlags: ModFlag.Attack | ModFlag.Projectile | ModFlag.Hit }
      : {}),
    ...(gem?.gemId === 'poe2_skeletalarsonist'
      ? { conversions: { PhysicalToFire: 70 }, modFlags: ModFlag.Attack | ModFlag.Projectile | ModFlag.Area | ModFlag.Hit }
      : {}),
  };
}

export interface MinionOffenceInput {
  game: GameId;
  minionBase: MinionBaseProfile;
  /** Minion actor ModDB (with normalized `Damage`, `Speed`, `CritChance`, `CritMultiplier`, etc.). */
  minionDb: ModDB;
  /** Enemy actor ModDB (with curses, exposure, wither, shock, etc.). */
  enemyDb: ModDB;
  /** Optional player ModDB for resolving active minion limit stats (e.g. `ActiveZombieLimit`). */
  playerDb?: ModDB;
  /** Effective active gem level (scales Lv.20 base damage via `1.095^(effLevel - 20)` when `!== 20`). */
  effLevel?: number;
  /** Successful hits per second from the selected player attack. */
  relicTriggerHitRate?: number;
  /** Optional GemInstance (`count`, `level`, `spiritReservationOverride`). */
  gemInst?: Partial<Pick<GemInstance, 'gemId' | 'count' | 'level' | 'quality' | 'spiritReservationOverride' | 'skillMinion' | 'skillMinionSkill' | 'nameSpec'>>;
  mainWeaponStats?: WeaponBaseStats;
  persistentMinionTypes?: number;
  persistentUndeadMinionTypes?: number;
  equipmentAugments?: { idols: number; nonIdols: number };
  minionUnholyMight?: boolean;
  enemyMarked?: boolean;
  offeringSupportEffects?: Readonly<Record<string, number>>;
  /** Optional explicit active minion count override. */
  explicitCount?: number;
  /** PoE 2 total Spirit reserved by this persistent minion skill (e.g. 312 Spirit / 39 per Arsonist = 8). */
  spiritReserved?: number;
  /** Optional enemy defence baseline (base resists, armour, evasion, moving). */
  enemyConfig?: EnemyDefenceProfile;
  /** Optional skill ModFlags override. */
  flags?: number;
  /** Optional skill KeywordFlags override. */
  keywordFlags?: number;
  /** Optional `skillData` for minion ailments/dots. */
  skillData?: SkillDataMap;
}

/** PoE 2 CalcPerform's companion/minion resummon timer. */
export function computePoe2MinionRevivalTime(
  game: GameId,
  activeDef: Pick<GemDefinition, 'id' | 'skillTypes' | 'tags'>,
  skillDb: ModDB,
  flags: number,
  keywordFlags: number,
): number | undefined {
  if (game !== 'poe2') return undefined;
  const types = activeDef.skillTypes ?? [];
  const isCompanion = types.includes('CreatesCompanion') || types.includes('Companion') ||
    activeDef.tags?.includes('companion') || activeDef.id === 'poe2_tamebeast';
  const isRevivingMinion = isCompanion || skillDb.flag('RevivingMinion', flags, keywordFlags) ||
    skillDb.override('BaseReviveTime', flags, keywordFlags) !== null ||
    Boolean(types.includes('CreatesMinion') && types.includes('HasReservation'));
  if (!isRevivingMinion) return undefined;
  const base = skillDb.override('BaseReviveTime', flags, keywordFlags) ?? (isCompanion ? 15 : 7.5);
  const inc = skillDb.sum('INC', ['MinionReviveSpeed', 'MinionRevivalSpeed', 'ReviveSpeed'], flags, keywordFlags);
  const more = skillDb.more(['MinionReviveSpeed', 'MinionRevivalSpeed', 'ReviveSpeed'], flags, keywordFlags);
  const speed = Math.max(0.01, (1 + inc / 100) * more);
  return Math.round((base / speed) * 1000) / 1000;
}

export interface MinionPerEntityOffence {
  damageByType: Record<DamageType, DamageRange>;
  averageHit: number;
  speed: number;
  hitChance: number;
  critChance: number;
  critMultiplier: number;
  effectiveCritMultiplier: number;
  hitDps: number;
  impaleDps: number;
  poisonDps: number;
  bleedDps: number;
  igniteDps: number;
  skillDotDps: number;
  totalDps: number;
}

/** Mirrors the upstream active-skill list: an unconfigured Spectre creates no actor. */
export function hasConfiguredPoe2Companion(
  groups: readonly SkillGroup[], activeWeaponSet: WeaponSetId, lookup: (id: string) => GemDefinition | undefined,
): boolean {
  return groups.some((group) => group.enabled &&
    (!group.weaponSets?.length || group.weaponSets.includes(activeWeaponSet)) && group.gems.some((gem) => {
      const def = gem.enabled ? lookup(gem.gemId) : undefined;
      const isTameBeast = gem.gemId === 'poe2_tamebeast';
      if (!def?.skillTypes?.includes('CreatesCompanion') && !isTameBeast) return false;
      if (['poe2_summonbeast', 'poe2_tamebeast', 'poe2_summonspectre'].includes(gem.gemId) &&
        (!gem.skillMinion?.trim() || /^(?:none|nil)$/i.test(gem.skillMinion.trim()))) return false;
      return Boolean(resolvePoe2MinionProfile(gem, def?.minionBase));
    }));
}

export function resolvePoe2PersistentMinionTypes(
  groups: SkillGroup[], activeWeaponSet: WeaponSetId, lookup: (id: string) => GemDefinition | undefined,
): number {
  return new Set(groups.filter(group => group.enabled &&
    (!group.weaponSets?.length || group.weaponSets.includes(activeWeaponSet)))
    .flatMap(group => group.gems.filter(gem => {
      const def = lookup(gem.gemId);
      if (!gem.enabled || def?.category !== 'active') return false;
      if (['poe2_summonspectre', 'poe2_summonbeast', 'poe2_tamebeast'].includes(gem.gemId) &&
        (!gem.skillMinion?.trim() || /^(?:none|nil)$/i.test(gem.skillMinion.trim()))) return false;
      if (gem.skillMinion?.startsWith('Metadata/Monsters/') && !resolvePoe2MinionProfile(gem, def.minionBase)) return false;
      return def.skillTypes?.includes('Minion') && (def.skillTypes.includes('Persistent') || gem.gemId === 'poe2_tamebeast');
    }).map(gem => gem.gemId))).size;
}

/** Muster counts distinct persistent undead effects, excluding companions and temporary undead. */
export function resolvePoe2PersistentUndeadMinionTypes(
  groups: SkillGroup[], activeWeaponSet: WeaponSetId, lookup: (id: string) => GemDefinition | undefined,
): number {
  const undeadGroups = groups.map(group => ({ ...group, gems: group.gems.filter(gem => {
    const types = lookup(gem.gemId)?.skillTypes ?? [];
    return types.includes('Minion') && types.includes('Persistent') && types.includes('CreatesUndeadMinion');
  }) }));
  return resolvePoe2PersistentMinionTypes(undeadGroups, activeWeaponSet, lookup);
}

export interface MinionGroupOffenceResult {
  game: GameId;
  effLevel: number;
  levelDamageScale: number;
  activeCount: number;
  cullMultiplier: number;
  perMinion: MinionPerEntityOffence;
  /** Count-multiplied total Minion group offence (stacking Hit/Impale/Poison + non-stacking Ignite/Bleed). */
  total: {
    hitDps: number;
    impaleDps: number;
    poisonDps: number;
    bleedDps: number;
    igniteDps: number;
    skillDotDps: number;
    totalDps: number;
  };
  ailments: AuthenticDotResult;
}

/** Scales Lv.20 (or `baseLevel`) minion base damage via PoB's monster growth factor `1.095^(effLevel - baseLevel)`. */
export function scaleMinionBaseDamageForLevel(
  baseDamage: number,
  effLevel: number,
  baseLevel = 20,
): number {
  if (effLevel === baseLevel) return baseDamage;
  return baseDamage * Math.pow(POB_MINION_DAMAGE_GROWTH_PER_LEVEL, effLevel - baseLevel);
}

/**
 * Resolves the active minion count for a minion skill group:
 * 1. Explicit `explicitCount` or `gemInst.count` when `> 1`.
 * 2. PoE 2 Spirit-reserved count (`Math.floor(spiritReserved / spiritPerMinion)`) when `spiritReserved > 0`.
 * 3. `baseLimit + playerDb.sum('BASE', limitStat)` when `baseLimit > 0` or `limitStat` yields `> 0`.
 *    PoE 2 temporary summons also receive generic ActiveMinionLimit bonuses before MORE scaling.
 * 4. Minimum `1`.
 */
export function resolveActiveMinionCount(input: Pick<
  MinionOffenceInput,
  'game' | 'minionBase' | 'playerDb' | 'minionDb' | 'gemInst' | 'explicitCount' | 'spiritReserved'
>): number {
  const explicit = input.explicitCount ?? input.gemInst?.count;
  if (explicit !== undefined && explicit > 1) {
    return Math.max(1, Math.floor(explicit));
  }

  if (input.game === 'poe2' && input.spiritReserved !== undefined && input.spiritReserved > 0) {
    const spiritCost =
      input.gemInst?.spiritReservationOverride ?? input.minionBase.spiritPerMinion ?? 0;
    if (spiritCost > 0) {
      const bySpirit = Math.floor(input.spiritReserved / spiritCost);
      if (bySpirit > 0) return bySpirit;
    }
  }

  const baseLimit = input.minionBase.baseLimit ?? 0;
  let extraLimit = 0;
  let limitIncludesSkillBase = false;
  if (input.minionBase.limitStat) {
    if (input.playerDb) {
      const evalPlayer = input.playerDb.calcStat(input.minionBase.limitStat);
      extraLimit += Math.floor(evalPlayer.base);
      if (evalPlayer.sources.some((s) => s.type === 'BASE' && s.source.startsWith('Skill:'))) {
        limitIncludesSkillBase = true;
      }
    }
    if (extraLimit === 0 && input.minionDb) {
      const evalMinion = input.minionDb.calcStat(input.minionBase.limitStat);
      extraLimit += Math.floor(evalMinion.base);
      if (evalMinion.sources.some((s) => s.type === 'BASE' && s.source.startsWith('Skill:'))) {
        limitIncludesSkillBase = true;
      }
    }
  }
  let combinedLimit = limitIncludesSkillBase ? extraLimit : baseLimit + extraLimit;
  if (input.game === 'poe2') {
    const def = input.gemInst?.gemId ? getGemById('poe2', input.gemInst.gemId) : undefined;
    // Raging Spirits reserves Spirit for its trigger, but each summoned Spirit is temporary.
    // Upstream BaseFlag:duration applies to the summoning skill, not its
    // minion's attacks (permanent skeletons can have duration command skills).
    // Preserve the profile fallback only when no summoning definition exists.
    const temporary = def
      ? def.skillTypes?.includes('Duration') === true
      : (input.minionBase.spiritPerMinion ?? 0) <= 0 && (input.spiritReserved ?? 0) <= 0;
    if (temporary) {
      const limitDb = input.playerDb?.clone();
      if (limitDb) {
        const context = limitDb.getEvalContext();
        limitDb.setEvalContext({ ...context, baseFlags: { ...context.baseFlags, duration: true } });
      }
      combinedLimit += limitDb?.sum('BASE', 'ActiveMinionLimit', 0, KeywordFlag.Minion) ?? 0;
      combinedLimit *= limitDb?.more('ActiveMinionLimit', 0, KeywordFlag.Minion) ?? 1;
      combinedLimit = Math.floor(combinedLimit);
    }
  }
  if (combinedLimit > 0) {
    return Math.max(1, combinedLimit);
  }

  return 1;
}

/**
 * Full PoE 1 & PoE 2 Minion Offence Calculator:
 * - Scales Lv.20 minion physical + elemental base damages to `effLevel` via `1.095^(effLevel - 20)`.
 * - Adds flat Minion Phys/Fire/Cold/Lightning/Chaos damage from `minionDb`.
 * - Runs the full Physical -> Lightning -> Cold -> Fire -> Chaos conversion & gain-as-extra pipeline
 *   (PoE 1 bitmask inheritance vs PoE 2 final-type scaling).
 * - Applies `minionDb` `INC`/`MORE` Damage, Speed, CritChance, CritMultiplier, Double Damage,
 *   Penetration, Impale, and authentic Poison/Bleed/Ignite against `enemyDb` Resistances, Curses,
 *   Exposure, Wither, Shock, and Armour.
 * - Resolves active minion count and returns both per-minion DPS and total group DPS!
 */
export function computeMinionGroupOffence(input: MinionOffenceInput): MinionGroupOffenceResult {
  const { game, enemyDb, enemyConfig } = input;
  const effLevel = clamp(Math.floor(input.effLevel ?? input.gemInst?.level ?? 20), 1, 40);
  const minionBase = game === 'poe2'
    ? resolvePoe2MinionProfile(input.gemInst, input.minionBase, effLevel)
    : input.minionBase;
  if (!minionBase) {
    const zeroDps = { hitDps: 0, impaleDps: 0, poisonDps: 0, bleedDps: 0, igniteDps: 0, skillDotDps: 0, totalDps: 0 };
    return {
      game, effLevel, levelDamageScale: 0, activeCount: 0, cullMultiplier: 1,
      perMinion: { ...zeroDps, damageByType: emptyDamageRanges(), averageHit: 0, speed: 0,
        hitChance: 0, critChance: 0, critMultiplier: 0, effectiveCritMultiplier: 0 },
      total: { ...zeroDps },
      ailments: computeAuthenticAilmentAndSkillDots({ game, skillDb: new ModDB(),
        enemyDb: new ModDB(), baseDamageByType: {}, speed: 0 }),
    };
  }
  const minionDb = input.minionDb.clone();
  const ruleset = getRuleset(game);
  const baseLevel = minionBase.baseLevel ?? 20;
  // Upstream PoB1 `Data/Minions.lua` + `Data/Skills/minion.lua` profile overrides for core summoned minions
  const gemIdLower = (input.gemInst?.gemId ?? '').toLowerCase();
  const isPoe1HolyRelic =
    game === 'poe1' &&
    (gemIdLower === 'poe1_summonholyrelic' ||
      gemIdLower === 'poe1_summonholyrelicaltx' ||
      minionBase.limitStat === 'ActiveHolyRelicLimit');
  const isPoe1HeraldOfAgony =
    game === 'poe1' && gemIdLower === 'poe1_heraldofagony';
  const isPoe1RangedAnimateWeapon =
    game === 'poe1' && gemIdLower === 'poe1_animateweaponalty';
  const isPoe1RagingSpirit =
    game === 'poe1' &&
    (gemIdLower === 'poe1_summonragingspirit' ||
      gemIdLower === 'poe1_summonragingspiritaltx' ||
      minionBase.limitStat === 'ActiveRagingSpiritLimit');

  // Level-based base damage scaling:
  // - PoE 1 Holy Relic (`RelicTriggeredNova`, minion.lua:1013): spell effectiveness scales +2 reqLv/gemLv for L20..30 (~1.1445/lv) and +1 reqLv/gemLv above L30 (~1.07/lv).
  // - PoE 2 fallback profiles use the exact allied monster table at minionLevelTable[gemLevel].
  // - Default PoE 1 attack minions: POB_MINION_DAMAGE_GROWTH_PER_LEVEL (1.095).
  let levelDamageScale: number;
  if (effLevel === baseLevel) {
    levelDamageScale = 1;
  } else if (isPoe1HolyRelic && effLevel > baseLevel) {
    const monsterLevel = (level: number) => level <= 30 ? 70 + (level - 20) * 2 : 90 + level - 30;
    const effectivenessAt = (level: number) => {
      const actorLevel = monsterLevel(level);
      return (3.885209 + 0.360246 * (actorLevel - 1)) *
        Math.pow(1.057900000363588, actorLevel - 1);
    };
    levelDamageScale = effectivenessAt(effLevel) / effectivenessAt(baseLevel);
  } else if (game === 'poe2') {
    levelDamageScale = poe2MinionDamageAtLevel(effLevel) / poe2MinionDamageAtLevel(baseLevel);
  } else {
    levelDamageScale = Math.pow(POB_MINION_DAMAGE_GROWTH_PER_LEVEL, effLevel - baseLevel);
  }

  // Sync parent VirulenceStack multiplier onto minionDb for Herald of Agony (`actor = "parent"` in PoB1 act_dex.lua)
  if (isPoe1HeraldOfAgony && input.playerDb) {
    const pMults = input.playerDb.getEvalContext().multipliers;
    const pVir = pMults.VirulenceStack ?? pMults.VirulenceStacks ?? 0;
    const mMults = minionDb.getEvalContext().multipliers;
    if (pVir > 0 && !(mMults.VirulenceStack && mMults.VirulenceStack > 0)) {
      minionDb.setMultiplier('VirulenceStack', pVir);
    }
  }

  const isSpell = isPoe1HolyRelic
    ? true
    : minionBase.isSpell ??
      Boolean(minionBase.castTime && minionBase.castTime > 0 && minionBase.attacksPerSecond <= 0);
  const defaultMinionFlags = isPoe1HolyRelic
    ? ModFlag.Spell | ModFlag.Area | ModFlag.Hit
    : isPoe1HeraldOfAgony || isPoe1RangedAnimateWeapon
      ? ModFlag.Attack | ModFlag.Projectile | ModFlag.Hit
      : (isSpell ? ModFlag.Spell : ModFlag.Attack | ModFlag.Melee) | ModFlag.Hit;
  const defaultMinionKwFlags = isPoe1HolyRelic
    ? KeywordFlag.Minion | KeywordFlag.Spell | KeywordFlag.Hit
    : isPoe1HeraldOfAgony || isPoe1RangedAnimateWeapon
      ? KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Hit
      : KeywordFlag.Minion | KeywordFlag.Hit | (isSpell ? KeywordFlag.Spell : KeywordFlag.Attack);
  const flags = input.flags ?? minionBase.modFlags ?? defaultMinionFlags;
  const kwFlags = input.keywordFlags ?? minionBase.keywordFlags ?? defaultMinionKwFlags;
  if (game === 'poe2') {
    for (const [name, mods] of minionDb.entriesByPrefix('')) {
      for (const modifier of mods) {
        if (typeof modifier.value !== 'number' || !modifier.source.endsWith('[Minion Offering]')) continue;
        const offering = Object.keys(input.offeringSupportEffects ?? {}).find(name =>
          modifier.source === `Aura/Buff: ${name} [Minion Offering]` ||
          modifier.source.startsWith(`Aura/Buff: ${name} (`));
        const supportEffect = offering ? input.offeringSupportEffects?.[offering] ?? 1 : 1;
        const effect = Math.max(0, supportEffect + (input.playerDb?.sum('INC', 'OfferingEffect') ?? 0) / 100);
        if (effect === 1) continue;
        minionDb.addMod({ ...modifier, name, value: Math.floor(modifier.value * effect) - modifier.value, source: `${modifier.source} Buff/Offering effect` });
      }
    }
    if (minionDb.flag('Gigantic')) {
      minionDb.addMod({ name: 'Damage', type: 'MORE', value: 20, flags: 0, keywordFlags: 0, source: 'Minion: Gigantic' });
    }
    if (minionBase.poe2MonsterDamage) {
      const monsterDamage = POE2_MONSTER_DAMAGE[effLevel * 2 - 1]!;
      const fixup = Math.round(poe2MinionDamageAtLevel(effLevel) / monsterDamage * 1.25 * 100) / 100;
      minionDb.addMod({ name: 'Damage', type: 'MORE', value: (fixup - 1) * 100, flags: 0, keywordFlags: 0, source: 'Monster: Allied Spectre and Beast damage fixup' });
    }
    if (gemIdLower === 'poe2_ascendancysummonwaterdjinn' && input.gemInst?.skillMinionSkill !== 2) {
      for (const dt of DAMAGE_TYPES) minionDb.addMod({ name: `DealNo${dt}`, type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: 'Minion: Non-damaging water bubble' });
    }
    // CalcPerform enables recent-hit conditions on the damaging minion actor itself.
    minionDb.setCondition('HitRecently', true);
    if (isSpell) minionDb.setCondition('HitSpellRecently', true);
    const playerDb = input.playerDb?.clone();
    if (input.enemyMarked !== undefined) playerDb?.setCondition('EnemyMarked', input.enemyMarked);
    // Necromantic Conduit grants the same scaled Unholy Might buff to allies.
    if (input.minionUnholyMight || playerDb?.flag('Poe2UnholyMight') && !playerDb.getEvalContext().conditions.LowMana) {
      const effect = Math.max(0, 1 + (playerDb?.sum('INC', 'UnholyMightEffect') ?? 0) / 100);
      minionDb.addMod({ name: 'DamageGainAsChaos', type: 'BASE', value: 30 * effect, flags: 0, keywordFlags: 0, source: 'Parent: Unholy Might' });
    }
    if (input.persistentMinionTypes !== undefined) {
      minionDb.setMultiplier('PersistentMinionTypes', input.persistentMinionTypes);
      playerDb?.setMultiplier('PersistentMinionTypes', input.persistentMinionTypes);
    }
    if (input.persistentUndeadMinionTypes !== undefined) {
      minionDb.setMultiplier('PersistentUndeadMinionTypes', input.persistentUndeadMinionTypes);
      playerDb?.setMultiplier('PersistentUndeadMinionTypes', input.persistentUndeadMinionTypes);
    }
    if (input.equipmentAugments) {
      playerDb?.setMultiplier('IdolsInEquipment', input.equipmentAugments.idols);
      playerDb?.setMultiplier('NonIdolAugmentsInEquipment', input.equipmentAugments.nonIdols);
    }
    const companion = /poe2_(?:summonbeast|tamebeast|wildprotector|wolfpack)/.test(gemIdLower);
    if (playerDb) {
      for (const [stat, mods] of playerDb.entriesByPrefix('Ally')) {
        if (stat === 'AllyAttackSpeed' && isSpell) continue;
        const target = stat === 'AllyAttackSpeed' ? 'Speed' : stat.slice('Ally'.length);
        if (!/^(?:Damage|Speed|CritChance|CritMultiplier|(?:Physical|Fire|Cold|Lightning|Chaos)(?:Min|Max)|DamageGainAs(?:Fire|Cold|Lightning|Chaos))$/.test(target)) continue;
        for (const type of ['BASE', 'INC', 'MORE'] as const) {
          if (!mods.some(m => m.type === type)) continue;
          const value = type === 'MORE' ? (playerDb.more(stat, flags, kwFlags) - 1) * 100 : playerDb.sum(type, stat, flags, kwFlags);
          minionDb.addMod({ name: target, type, value, flags: 0, keywordFlags: 0, source: `Parent: ${stat}` });
        }
      }
    }
    if (companion && playerDb) {
      for (const [stat, mods] of playerDb.entriesByPrefix('Companion')) {
        const target = stat.startsWith('CompanionGainAs')
          ? stat.replace('CompanionGainAs', 'DamageGainAs')
          : stat.slice('Companion'.length);
        if (!['Damage', 'Speed', 'CritChance', 'CritMultiplier', 'PoisonChance', 'BleedChance', 'IgniteChance', 'DamageGainAsCold', 'DamageGainAsFire', 'DamageGainAsLightning', 'DamageGainAsChaos'].includes(target)) continue;
        for (const type of ['BASE', 'INC', 'MORE'] as const) {
          if (!mods.some(m => m.type === type)) continue;
          const value = type === 'MORE' ? (playerDb.more(stat, flags, kwFlags) - 1) * 100 : playerDb.sum(type, stat, flags, kwFlags);
          minionDb.addMod({ name: target, type, value, flags: 0, keywordFlags: 0, source: `Parent: ${stat}` });
        }
      }
    }
    if (playerDb && (input.gemInst?.skillMinionSkill ?? 1) > 1) {
      minionDb.setCondition('CommandableSkill', true);
      // Muster explicitly reads the parent multiplier. At your Command has an
      // actor-local multiplier in upstream ModCache, which is zero on the minion.
      const commandDb = minionDb.clone();
      commandDb.setMultiplier('PersistentMinionTypes', 0);
      commandDb.setMultiplier('PersistentUndeadMinionTypes', 0);
      minionDb.addMod({ name: 'Damage', type: 'INC', value: playerDb.sum('INC', 'MinionCommandDamage') + commandDb.sum('INC', 'CommandDamage', flags, kwFlags), flags: 0, keywordFlags: 0, source: 'Parent: Command skill damage' });
      minionDb.addMod({ name: 'CooldownRecovery', type: 'INC', value: minionDb.sum('INC', 'CooldownRecoveryRateforCommandSkills', flags, kwFlags), flags: 0, keywordFlags: 0, source: 'Minion: Command skill cooldown recovery' });
    }
    // Rage belongs to the minion actor; player Rage must not supply this bonus.
    if (minionDb.flag('Condition:CanGainRage') || minionDb.flag('CanGainRage')) {
      const rage = minionDb.getEvalContext().multipliers.Rage ?? 30;
      minionDb.addMod({ name: 'Damage', type: 'MORE', value: rage, flags: ModFlag.Attack, keywordFlags: 0, source: 'Minion: Rage' });
    }
    const sharePct = (input.playerDb?.sum('BASE', 'AlliesGainMainHandDamagePct') ?? 0) +
      (companion ? input.playerDb?.sum('BASE', 'CompanionGainMainHandDamagePct') ?? 0 : 0);
    if (sharePct > 0 && input.mainWeaponStats) {
      for (const dt of DAMAGE_TYPES) {
        const range = dt === 'Physical'
          ? [input.mainWeaponStats.physicalMin, input.mainWeaponStats.physicalMax]
          : input.mainWeaponStats.elementalDamage?.[dt];
        if (!range) continue;
        for (const [i, suffix] of ['Min', 'Max'].entries()) {
          minionDb.addMod({ name: `${dt}${suffix}`, type: 'BASE', value: Math.floor(range[i]! * sharePct / 100), flags: ModFlag.Attack, keywordFlags: 0, source: 'Parent: Main Hand Damage' });
        }
      }
    }
  }
  // Upstream PoB1 `minion.lua`: RelicTriggeredNova has `damageEffectiveness = 2.5` (250%)
  const effectiveness =
    (minionBase.damageEffectivenessPct ?? (isPoe1HolyRelic ? 250 : 100)) / 100;

  if (game === 'poe1') {
    minionDb.setCondition('averageRepeat', true);
    minionDb.setCondition('averageRepeat|alwaysFinalRepeat', true);
    const repeatCount = Math.max(1, 1 + minionDb.sum('BASE', 'RepeatCount', flags, kwFlags));
    if (repeatCount > 1 && !minionDb.flag('NoRepeatBonuses', flags, kwFlags)) {
      const perRepeat = (minionDb.more('RepeatPerRepeatDamage', flags, kwFlags) - 1) * 100;
      const first = minionDb.more('RepeatOneDamage', flags, kwFlags);
      const second = minionDb.more('RepeatTwoDamage', flags, kwFlags);
      const third = minionDb.more('RepeatThreeDamage', flags, kwFlags);
      const average = third !== 1 || repeatCount >= 4
        ? (1 + first + second + third) / 4 : (1 + first + second) / 3;
      if (perRepeat !== 0 || average !== 1) {
        minionDb.addMod({ name: 'Damage', type: 'MORE',
          value: ((1 + perRepeat * (repeatCount - 1) / 200) * average - 1) * 100,
          flags: ModFlag.Hit, keywordFlags: 0, source: 'Minion Repeats (Average)' });
      }
    }
  }

  // Step A: Base Min/Max damage scaled by level + added flat minion damage
  const baseMin: Record<DamageType, number> = { Physical: 0, Lightning: 0, Cold: 0, Fire: 0, Chaos: 0 };
  const baseMax: Record<DamageType, number> = { Physical: 0, Lightning: 0, Cold: 0, Fire: 0, Chaos: 0 };

  if (minionBase.physicalMin > 0 || minionBase.physicalMax > 0) {
    baseMin.Physical += minionBase.physicalMin * levelDamageScale;
    baseMax.Physical += minionBase.physicalMax * levelDamageScale;
  } else if (minionBase.baseDamage?.Physical) {
    baseMin.Physical += minionBase.baseDamage.Physical[0] * levelDamageScale;
    baseMax.Physical += minionBase.baseDamage.Physical[1] * levelDamageScale;
  } else if (isPoe1RangedAnimateWeapon) {
    // Upstream PoB1 default animated ranged weapon (Wand/Lingering Blade: 25-47 base phys, 1.5 APS, 8% crit)
    baseMin.Physical += 25;
    baseMax.Physical += 47;
  }

  for (const dt of ['Fire', 'Cold', 'Lightning', 'Chaos'] as const) {
    const range = minionBase.elementalDamage?.[dt] ?? minionBase.baseDamage?.[dt];
    if (range) {
      baseMin[dt] += range[0] * levelDamageScale;
      baseMax[dt] += range[1] * levelDamageScale;
    }
  }

  for (const dt of DAMAGE_TYPES) {
    const addMin = minionDb.sum('BASE', `${dt}Min`, flags, kwFlags);
    const addMax = minionDb.sum('BASE', `${dt}Max`, flags, kwFlags);
    baseMin[dt] += addMin * effectiveness;
    baseMax[dt] += addMax * effectiveness;
  }

  // Share the player kernel: innate minion conversion is the skill stage,
  // and PoE 2 gains read only the converted snapshot and are merged once.
  const { packets, poe2GainPackets } = convertDamage({
    game, baseMin, baseMax,
    damageGainIsOnlyCold: minionDb.flag('DamageGainIsOnlyCold', flags, kwFlags),
    sum(names) {
      return (typeof names === 'string' ? [names] : names).reduce((total, name) => {
        const match = name.match(/^Skill(Physical|Lightning|Cold|Fire|Chaos)DamageConvertTo(Physical|Lightning|Cold|Fire|Chaos)$/);
        const innate = match ? minionBase.conversions?.[`${match[1]}To${match[2]}` as `${DamageType}To${DamageType}`] : undefined;
        const inherent = innate !== undefined && innate > 0 ? innate
          : isPoe1RagingSpirit && match?.[1] === 'Physical' && match[2] === 'Fire' ? 100 : 0;
        // PoE 1 has only source-specific skill queries; minion skills also
        // accept the generic compiled skill conversion bucket.
        const generic = match && game === 'poe1' ? minionDb.sum('BASE', `SkillDamageConvertTo${match[2]}`, flags, kwFlags) : 0;
        return total + minionDb.sum('BASE', name, flags, kwFlags) + inherent + generic;
      }, 0);
    },
  });
  for (const type of DAMAGE_TYPES) {
    for (const [mask, [min, max]] of poe2GainPackets[type]) addDamagePacket(packets, type, mask, min, max);
  }

  // Final converted base averages & ranges (for PoE 1 ailments & top-roll selection)
  const convertedBaseAvg: Record<DamageType, number> = {
    Physical: 0,
    Lightning: 0,
    Cold: 0,
    Fire: 0,
    Chaos: 0,
  };
  const convertedBaseRange: Record<DamageType, [number, number]> = {
    Physical: [0, 0],
    Lightning: [0, 0],
    Cold: [0, 0],
    Fire: [0, 0],
    Chaos: [0, 0],
  };
  for (const dt of DAMAGE_TYPES) {
    for (const [mn, mx] of packets[dt].values()) {
      convertedBaseRange[dt][0] += mn;
      convertedBaseRange[dt][1] += mx;
      convertedBaseAvg[dt] += (mn + mx) / 2;
    }
  }

  // Step C: Minion Accuracy / Hit Chance (Lv.20 minion gem summons Lv.70 monster per PoB monsterAccuracyTable)
  let hitChance = 100;
  const enemyEva = Math.max(
    0,
    ((enemyConfig?.enemyEvasion ?? 0) + enemyDb.sum('BASE', 'Evasion')) *
      Math.max(0, 1 + enemyDb.sum('INC', 'Evasion') / 100) *
      enemyDb.more('Evasion'),
  );
  if (!isSpell && enemyEva > 0 && !minionDb.flag('HitsCantBeEvaded', flags, kwFlags)) {
    const monsterLv = effLevel <= 20 ? Math.round(4 + effLevel * 3.3) : 70 + (effLevel - 20) * 2;
    const inherentMonsterAcc = Math.round(200 * Math.pow(1.07, monsterLv));
    const baseAcc = inherentMonsterAcc + minionDb.sum('BASE', 'Accuracy', flags, kwFlags);
    const acc = Math.max(
      1,
      baseAcc * Math.max(0, 1 + minionDb.sum('INC', 'Accuracy', flags, kwFlags) / 100) * minionDb.more('Accuracy', flags, kwFlags),
    );
    const rawHit =
      game === 'poe2'
        ? ((acc * 1.25) / (acc + enemyEva * 0.3)) * 100
        : (acc / (acc + Math.pow(enemyEva / 5, 0.9))) * 125;
    hitChance = clamp(Math.round(rawHit), 5, 100);
  }

  // Step D: Minion Crit Chance & Crit Multiplier
  const neverCrit = minionDb.flag('NeverCrit', flags, kwFlags);
  const noCritExtra = minionDb.flag('NoCritExtraDamage', flags, kwFlags);
  const enemyCritBonus = enemyDb.sum('BASE', 'SelfCritChance', flags, kwFlags);
  const enemyCritMulti = enemyDb.sum('BASE', 'SelfCritMultiplier', flags, kwFlags);
  const baseCrit = Math.max(
    0,
    (isPoe1RangedAnimateWeapon && minionBase.critChance === 5 ? 8 : minionBase.critChance) +
      minionDb.sum('BASE', ['BaseCritChance', 'CritChance'], flags, kwFlags) +
      (game === 'poe1' ? enemyCritBonus : 0),
  );
  const critInc = minionDb.sum('INC', 'CritChance', flags, kwFlags) +
    (game === 'poe1' ? enemyDb.sum('INC', 'SelfCritChance', flags, kwFlags) : 0);
  const critMore = minionDb.more('CritChance', flags, kwFlags);

  let critChance: number;
  let critMultiplier: number;
  let effectiveCritMultiplier: number;

  const critOverride = minionDb.override('CritChance', flags, kwFlags);

  if (game === 'poe2') {
    // Base bonus is `minionBase.critMultiplier - 100` (e.g. 130 -> +30% bonus, or 200 -> +100% bonus).
    // `computePoe2CritMultiplier` starts at 100, so offset `flatBonusPct` relative to 100.
    const minionBaseBonusOffset = minionBase.critMultiplier - 200;
    const flatCritBonus =
      minionBaseBonusOffset +
      minionDb.sum('BASE', ['CritMultiplier', 'CritDamageBonusFlat'], flags, kwFlags);
    const incCritBonus = minionDb.sum('INC', ['CritDamageBonusInc', 'CritMultiplier'], flags, kwFlags);
    const moreCritBonus = minionDb.more(['CritDamageBonusInc', 'CritMultiplier'], flags, kwFlags);
    const runtimeMaxCritChance = getGameRuntimeConstants(game).maxCritChance;
    const critChanceCap =
      minionDb.override('CritChanceCap', flags, kwFlags) ??
      (runtimeMaxCritChance < 100 ? runtimeMaxCritChance : null);

    const poe2Crit = computePoe2CritMultiplier({
      baseCritChance: baseCrit,
      incCritChancePct: critInc,
      moreCritChanceMult: critMore,
      enemyCritChance: enemyCritBonus,
      ...(critOverride !== null ? { critChanceOverride: critOverride } : {}),
      ...(critChanceCap !== null ? { critChanceCap } : {}),
      flatBonusPct: flatCritBonus,
      incBonusPct: incCritBonus,
      moreBonusMult: moreCritBonus,
      enemyExtraCritFlatPct: enemyCritMulti,
      luckyCrit: minionDb.flag('CritChanceIsLucky', flags, kwFlags),
      accuracyHitChancePct: isSpell ? undefined : hitChance,
      neverCrit,
      noCritMultiplier: noCritExtra,
    });
    const effPoe2Crit = poe2Crit.effectiveCritChance;
    critChance = round2(effPoe2Crit);
    critMultiplier = neverCrit ? 0 : Math.round(poe2Crit.critMultiplierPct);
    effectiveCritMultiplier =
      neverCrit || noCritExtra ? 1 : 1 + (critChance / 100) * Math.max(0, poe2Crit.critMultiplierPct / 100 - 1);
  } else {
    const preCrit = neverCrit
      ? 0
      : critOverride !== null
        ? clamp(critOverride, 0, 100)
        : clamp(baseCrit * Math.max(0, 1 + critInc / 100) * critMore, 0, 100);
    critChance = round2(preCrit * (isSpell ? 1 : hitChance / 100));
    critMultiplier = neverCrit
      ? 0
      : noCritExtra
        ? 100
        : Math.max(100, Math.round(minionBase.critMultiplier + minionDb.sum('BASE', 'CritMultiplier', flags, kwFlags) + enemyCritMulti));
    effectiveCritMultiplier =
      neverCrit || noCritExtra ? 1 : 1 + (critChance / 100) * Math.max(0, critMultiplier / 100 - 1);
  }

  // Step E: Scaled Hit Damage + Enemy Mitigation (Resistances, Curses, Penetration, Armour, Damage Taken)
  const doubleDamageBasePct = minionDb.sum('BASE', 'DoubleDamageChance', flags, kwFlags);
  const doubleDamageOnCritPct = minionDb.sum('BASE', 'DoubleDamageChanceOnCrit', flags, kwFlags);
  const doubleDamagePct = clamp(doubleDamageBasePct + (doubleDamageOnCritPct * critChance) / 100, 0, 100);
  const tripleDamagePct = clamp(minionDb.sum('BASE', 'TripleDamageChance', flags, kwFlags), 0, 100);
  const doubleDamageMult =
    1 + (tripleDamagePct / 100) * 2 + (Math.max(0, Math.min(100 - tripleDamagePct, doubleDamagePct)) / 100);
  const dealNoPhys = minionDb.flag('DealNoPhysical', flags, kwFlags);
  const dealNoFire = minionDb.flag('DealNoFire', flags, kwFlags);
  const dealNoCold = minionDb.flag('DealNoCold', flags, kwFlags);
  const dealNoLight = minionDb.flag('DealNoLightning', flags, kwFlags);
  const dealNoEle =
    minionDb.flag('DealNoElemental', flags, kwFlags) ||
    (dealNoFire && dealNoCold && dealNoLight);
  const dealNoChaos = minionDb.flag('DealNoChaos', flags, kwFlags);
  const dealNoNonFire = minionDb.flag('DealNoNonFire', flags, kwFlags);

  const enemyGlobalTaken =
    enemyDb.sum('INC', 'DamageTaken', flags, kwFlags) +
    ((flags & ModFlag.Projectile) !== 0 ? enemyDb.sum('INC', 'ProjectileDamageTaken', flags, kwFlags) : 0) +
    ((flags & ModFlag.Area) !== 0 ? enemyDb.sum('INC', 'AreaDamageTaken', flags, kwFlags) : 0);
  const enemyGlobalTakenMore = enemyDb.more('DamageTaken', flags, kwFlags);
  const enemyMaxRes = enemyConfig?.enemyMaxResist ?? 75;
  const enemyArmour = Math.max(
    0,
    ((enemyConfig?.enemyArmour ?? 0) + enemyDb.sum('BASE', 'Armour')) *
      Math.max(0, 1 + enemyDb.sum('INC', 'Armour') / 100) *
      enemyDb.more('Armour'),
  );

  const damageByType = emptyDamageRanges();
  const preMitigationHitByType: Record<DamageType, number> = {
    Physical: 0,
    Lightning: 0,
    Cold: 0,
    Fire: 0,
    Chaos: 0,
  };
  let totalAvgHit = 0;

  for (const dt of DAMAGE_TYPES) {
    const isEle = dt === 'Fire' || dt === 'Cold' || dt === 'Lightning';
    if (
      (dt === 'Physical' && dealNoPhys) ||
      (dt === 'Fire' && dealNoFire) ||
      (dt === 'Cold' && dealNoCold) ||
      (dt === 'Lightning' && dealNoLight) ||
      (isEle && dealNoEle) ||
      (dt === 'Chaos' && dealNoChaos) ||
      (dealNoNonFire && dt !== 'Fire')
    ) {
      continue;
    }

    let rawMin = 0;
    let rawMax = 0;
    for (const [mask, [pMin, pMax]] of packets[dt].entries()) {
      const statNames: string[] = ['Damage'];
      if ((mask & ELE_MASK) !== 0) statNames.push('ElementalDamage');
      for (const srcType of DAMAGE_TYPES) {
        if ((mask & DMG_BIT[srcType]) !== 0) {
          statNames.push(`${srcType}Damage`);
        }
      }
      const inc = minionDb.sum('INC', statNames, flags, kwFlags);
      const more = minionDb.more(statNames, flags, kwFlags);
      const mult = Math.max(0, 1 + inc / 100) * more;
      rawMin += pMin * mult;
      rawMax += pMax * mult;
    }
    const minMore = minionDb.more(['MinDamage', `Min${dt}Damage`, `${dt}MinDamage`], flags, kwFlags);
    const maxMore = minionDb.more(['MaxDamage', `Max${dt}Damage`, `${dt}MaxDamage`], flags, kwFlags);
    rawMin *= minMore;
    rawMax *= maxMore;

    const rawAvg = (rawMin + rawMax) / 2;
    preMitigationHitByType[dt] = rawAvg * effectiveCritMultiplier * doubleDamageMult;

    let enemyFactor = 1;
    let typeTakenInc = enemyGlobalTaken;
    let typeTakenMore = enemyGlobalTakenMore;

    if (dt === 'Physical') {
      typeTakenInc += enemyDb.sum('INC', 'PhysicalDamageTaken', flags, kwFlags);
      typeTakenMore *= enemyDb.more('PhysicalDamageTaken', flags, kwFlags);
      if (enemyArmour > 0 && rawAvg > 0) {
        const pdrCap = 0.75;
        const pdrNonCrit = Math.min(
          pdrCap,
          enemyArmour / (enemyArmour + ruleset.armourFormulaFactor * rawAvg * doubleDamageMult),
        );
        const critFactor = neverCrit || noCritExtra ? 1 : Math.max(1, critMultiplier / 100);
        const critFrac = neverCrit || noCritExtra ? 0 : critChance / 100;
        if (critFrac > 0 && critFactor > 1) {
          const pdrCrit = Math.min(
            pdrCap,
            enemyArmour / (enemyArmour + ruleset.armourFormulaFactor * rawAvg * doubleDamageMult * critFactor),
          );
          const weightedPhys = (1 - critFrac) * (1 - pdrNonCrit) + critFrac * critFactor * (1 - pdrCrit);
          enemyFactor = weightedPhys / effectiveCritMultiplier;
        } else {
          enemyFactor = 1 - pdrNonCrit;
        }
      }
    } else if (isEle) {
      typeTakenInc += enemyDb.sum('INC', ['ElementalDamageTaken', `${dt}DamageTaken`], flags, kwFlags);
      typeTakenMore *= enemyDb.more(['ElementalDamageTaken', `${dt}DamageTaken`], flags, kwFlags);
      const cfgRes =
        dt === 'Fire'
          ? (enemyConfig?.enemyFireResist ?? 0)
          : dt === 'Cold'
            ? (enemyConfig?.enemyColdResist ?? 0)
            : (enemyConfig?.enemyLightningResist ?? 0);
      const resNames = [`${dt}Resist`, 'ElementalResist'];
      const ovRes = enemyDb.override(`${dt}Resist`, flags, kwFlags);
      const rawBaseRes =
        ovRes !== null
          ? ovRes
          : (cfgRes + enemyDb.sum('BASE', resNames, flags, kwFlags)) *
            Math.max(0, 1 + enemyDb.sum('INC', resNames, flags, kwFlags) / 100) *
            enemyDb.more(resNames, flags, kwFlags);
      const baseRes = Math.min(enemyMaxRes, rawBaseRes);
      const pen = minionDb.sum('BASE', [`${dt}Penetration`, 'ElementalPenetration'], flags, kwFlags);
      const effRes = clamp(baseRes - pen, -200, enemyMaxRes);
      const invertChance = game === 'poe1' ? clamp(minionDb.sum('BASE', 'InvertEleResChance', flags, kwFlags), 0, 100) / 100 : 0;
      enemyFactor = (1 - effRes / 100) * (1 - invertChance) +
        (1 - (-baseRes - pen) / 100) * invertChance;
    } else {
      typeTakenInc += enemyDb.sum('INC', 'ChaosDamageTaken', flags, kwFlags);
      typeTakenMore *= enemyDb.more('ChaosDamageTaken', flags, kwFlags);
      const ovRes = enemyDb.override('ChaosResist', flags, kwFlags);
      const rawBaseRes =
        ovRes !== null
          ? ovRes
          : ((enemyConfig?.enemyChaosResist ?? 0) + enemyDb.sum('BASE', 'ChaosResist', flags, kwFlags)) *
            Math.max(0, 1 + enemyDb.sum('INC', 'ChaosResist', flags, kwFlags) / 100) *
            enemyDb.more('ChaosResist', flags, kwFlags);
      const baseRes = Math.min(enemyMaxRes, rawBaseRes);
      const pen = minionDb.sum('BASE', 'ChaosPenetration', flags, kwFlags);
      const effRes = clamp(baseRes - pen, -200, enemyMaxRes);
      enemyFactor = 1 - effRes / 100;
    }

    const finalMult = Math.max(0.05, enemyFactor) * Math.max(0, 1 + typeTakenInc / 100) * typeTakenMore;
    const min = rawMin * finalMult;
    const max = rawMax * finalMult;
    const avg = (min + max) / 2;
    damageByType[dt] = { min: Math.round(min), max: Math.round(max), average: round2(avg) };
    totalAvgHit += avg;
  }

  // Step F: Minion Attack / Cast Speed (or Cooldown-triggered Nova rate for PoE 1 Holy Relic)
  let speedExact: number;
  if (isPoe1HolyRelic) {
    const relicCooldown = POE1_MINION_PROFILES.HolyLivingRelic?.primarySkill?.cooldown ?? 0.3;
    const cdrInc = minionDb.sum('INC', 'CooldownRecovery', flags, kwFlags);
    const cdrMore = minionDb.more('CooldownRecovery', flags, kwFlags);
    const rawCd = relicCooldown / Math.max(0.01, (1 + cdrInc / 100) * cdrMore);
    const quantizedCd = Math.max(
      POB_SERVER_TICK_SEC,
      Math.ceil(rawCd / POB_SERVER_TICK_SEC - 1e-9) * POB_SERVER_TICK_SEC,
    );
    speedExact = Math.min(1 / quantizedCd, input.relicTriggerHitRate ?? Infinity);
  } else {
    const profileAttackRate =
      isPoe1HeraldOfAgony && POE1_MINION_PROFILES.HeraldOfAgonySpiderPlated?.attackTime
        ? 1 / POE1_MINION_PROFILES.HeraldOfAgonySpiderPlated.attackTime
        : isPoe1RangedAnimateWeapon && minionBase.attacksPerSecond === 1
          ? 1.5
          : undefined;
    const baseRate =
      isSpell && minionBase.castTime && minionBase.castTime > 0
        ? 1 / minionBase.castTime
        : Math.max(0.01, profileAttackRate ?? minionBase.attacksPerSecond) *
          (1 + (minionBase.moreAttackSpeedPct ?? 0) / 100);
    const speedInc = minionDb.sum('INC', 'Speed', flags, kwFlags);
    const speedMore = minionDb.more('Speed', flags, kwFlags);
    const actionSpeedMult =
      Math.max(0.1, 1 + minionDb.sum('INC', 'ActionSpeed', flags, kwFlags) / 100) *
      minionDb.more('ActionSpeed', flags, kwFlags);
    speedExact = Math.max(0.01, baseRate * Math.max(0.1, 1 + speedInc / 100) * speedMore * actionSpeedMult);
  }

  if (minionBase.cooldown && minionBase.cooldown > 0) {
    const recovery = Math.max(0.01, (1 + minionDb.sum('INC', 'CooldownRecovery', flags, kwFlags) / 100) * minionDb.more('CooldownRecovery', flags, kwFlags));
    const cooldown = Math.ceil(minionBase.cooldown / recovery / POB_SERVER_TICK_SEC - 1e-9) * POB_SERVER_TICK_SEC;
    speedExact = Math.min(speedExact, 1 / cooldown);
  }

  const selectedMinionCooldown = game === 'poe1' ? Number(input.skillData?.minionCooldown ?? 0) : 0;
  if (selectedMinionCooldown > 0) {
    speedExact = Math.min(speedExact,
      Math.max(0.01, 1 + minionDb.sum('INC', 'CooldownRecovery', flags, kwFlags) / 100) *
      minionDb.more('CooldownRecovery', flags, kwFlags) / selectedMinionCooldown);
  }
  const avgHitWithCrit = totalAvgHit * effectiveCritMultiplier * doubleDamageMult;
  const minionDpsMultiplier = game === 'poe1' ? Number(input.skillData?.minionDpsMultiplier ?? 1) : 1;
  const perMinionHitDps = avgHitWithCrit * speedExact * (hitChance / 100) * minionDpsMultiplier;

  // Step G: Minion Impale DPS (Physical Attack Minions)
  let perMinionImpaleDps = 0;
  const impaleChance = !isSpell ? clamp(minionDb.sum('BASE', 'ImpaleChance', flags, kwFlags), 0, 100) : 0;
  if (!isSpell && impaleChance > 0 && damageByType.Physical.average > 0) {
    const impaleEffect = minionDb.sum('INC', 'ImpaleEffect', flags, kwFlags);
    const maxImpaleHits = 5 + minionDb.sum('BASE', 'ImpaleStacksMax', flags, kwFlags);
    const physHitDps =
      damageByType.Physical.average * effectiveCritMultiplier * doubleDamageMult * speedExact * (hitChance / 100);
    perMinionImpaleDps = physHitDps * 0.1 * (1 + impaleEffect / 100) * maxImpaleHits * (impaleChance / 100);
  }

  // Step H: Active Minion Count
  const activeCount = resolveActiveMinionCount(input);

  // Step I: Per-minion & Group Ailments (Poison / Bleed / Ignite / skillData DoTs)
  let ailmentEnemyDb = enemyDb;
  if (game === 'poe1' && enemyDb.entriesByPrefix('BuffExpireFaster').some(([, mods]) =>
    mods.some((mod) => /Temporal Chains/i.test(mod.source)))) {
    // Current PoE 1 Temporal Chains scales its expiration modifier with curse
    // effect. Minions use that modifier without the legacy boss correction.
    ailmentEnemyDb = new ModDB();
    const curseEffect = Math.max(0, 1 + (input.playerDb?.sum('INC', 'CurseEffect') ?? 0) / 100);
    for (const [, mods] of enemyDb.entriesByPrefix('')) {
      for (const mod of mods) {
        if (mod.source === 'Temporal Chains (Boss Curse Effect)') continue;
        ailmentEnemyDb.addMod(mod.name === 'BuffExpireFaster' && mod.type === 'MORE' &&
          typeof mod.value === 'number' && mod.value < 0 && /Temporal Chains/i.test(mod.source)
          ? { ...mod, value: -Math.floor(-mod.value * curseEffect) } : mod);
      }
    }
    ailmentEnemyDb.setEvalContext(enemyDb.getEvalContext());
  }
  const perMinionAilments = computeAuthenticAilmentAndSkillDots({
    game,
    skillDb: minionDb,
    enemyDb: ailmentEnemyDb,
    baseDamageByType: convertedBaseAvg,
    baseDamageRangeByType: convertedBaseRange,
    baseDamagePacketsByType: packets,
    preMitigationHitByType,
    hitDamageRangeByType: damageByType,
    flags,
    keywordFlags: kwFlags,
    speed: speedExact,
    hitChancePct: hitChance,
    critChancePct: critChance,
    critMultiplierPct: critMultiplier,
    isAttack: !isSpell,
    skillData: input.skillData,
    enemyConfig,
  });

  // Group ailment aggregation:
  // - PoE 1 infinite Poison stacks scale across all `activeCount` minions (capped by `maxStacks` if finite, e.g. PoE 2).
  // - Ignite does not stack across minions (strongest single ignite applies, or maxIgniteStacks).
  // - Bleed does not stack across minions unless Crimson Dance (which caps at 8 across combined hit rate).
  const totalPoisonDps = !Number.isFinite(perMinionAilments.poison.maxStacks)
    ? perMinionAilments.poison.totalDps * activeCount
    : perMinionAilments.poison.singleStackDps *
      Math.min(perMinionAilments.poison.maxStacks, perMinionAilments.poison.effectiveStacks * activeCount);

  const totalBleedDps = perMinionAilments.bleed.isCrimsonDance
    ? perMinionAilments.bleed.singleStackDps *
      Math.min(8, perMinionAilments.bleed.effectiveStacks * activeCount)
    : perMinionAilments.bleed.totalDps;

  const totalIgniteDps = perMinionAilments.ignite.totalDps;
  const totalSkillDotDps =
    input.skillData?.dotCanStack ? perMinionAilments.skillDot.totalDps * activeCount : perMinionAilments.skillDot.totalDps;

  const dotCap = 35_791_394;
  const perMinionTotalDps =
    perMinionHitDps +
    perMinionImpaleDps +
    Math.min(
      dotCap,
      perMinionAilments.poison.totalDps +
        perMinionAilments.bleed.totalDps +
        perMinionAilments.ignite.totalDps +
        perMinionAilments.skillDot.totalDps,
    );

  const cullPercent = game === 'poe1' && perMinionHitDps > 0
    ? clamp(Math.max(
      minionDb.max('CullPercent', flags, kwFlags) ?? 0,
      minionDb.sum('BASE', 'CullPercent', flags, kwFlags),
      minionDb.flag('CullingStrike', flags, kwFlags) ? 10 : 0,
    ), 0, 90)
    : 0;
  const cullMultiplier = 100 / (100 - cullPercent);
  const totalHitDps = perMinionHitDps * activeCount;
  const totalImpaleDps = perMinionImpaleDps * activeCount;
  const totalGroupDps =
    totalHitDps +
    totalImpaleDps +
    Math.min(dotCap, totalPoisonDps + totalBleedDps + totalIgniteDps + totalSkillDotDps);

  return {
    game,
    effLevel,
    levelDamageScale,
    activeCount,
    cullMultiplier,
    perMinion: {
      damageByType,
      averageHit: round2(avgHitWithCrit),
      speed: round2(speedExact),
      hitChance,
      critChance,
      critMultiplier,
      effectiveCritMultiplier: round2(effectiveCritMultiplier),
      hitDps: round2(perMinionHitDps),
      impaleDps: round2(perMinionImpaleDps),
      poisonDps: perMinionAilments.poison.totalDps,
      bleedDps: perMinionAilments.bleed.totalDps,
      igniteDps: perMinionAilments.ignite.totalDps,
      skillDotDps: perMinionAilments.skillDot.totalDps,
      totalDps: round2((game === 'poe1' && input.skillData?.minionShowAverage ? avgHitWithCrit : perMinionTotalDps) * cullMultiplier),
    },
    total: {
      hitDps: round2(totalHitDps),
      impaleDps: round2(totalImpaleDps),
      poisonDps: round2(totalPoisonDps),
      bleedDps: round2(totalBleedDps),
      igniteDps: round2(totalIgniteDps),
      skillDotDps: round2(totalSkillDotDps),
      totalDps: round2(totalGroupDps * cullMultiplier),
    },
    ailments: perMinionAilments,
  };
}

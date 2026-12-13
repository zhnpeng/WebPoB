import type { BuildConfig, GameId } from '@webpob/core';

/**
 * Official Path of Building 1 & 2 default monster Evasion & Armour tables (levels 1..100)
 * from upstream `Data/Misc.lua` (`DefaultMonsterStats.dat`) and boss mean multipliers
 * from upstream `Data/Bosses.lua` + `Modules/Data.lua` + `Modules/ConfigOptions.lua`.
 */
export const POE1_MONSTER_EVASION: readonly number[] = [
  67, 86, 104, 124, 144, 166, 188, 211, 234, 259,
  285, 311, 339, 368, 397, 428, 460, 493, 527, 563,
  600, 638, 677, 718, 760, 804, 849, 896, 944, 994,
  1046, 1100, 1155, 1212, 1271, 1332, 1395, 1460, 1528, 1597,
  1669, 1743, 1819, 1898, 1979, 2063, 2150, 2239, 2331, 2426,
  2524, 2626, 2730, 2837, 2948, 3063, 3180, 3302, 3427, 3556,
  3689, 3826, 3967, 4112, 4262, 4416, 4575, 4739, 4907, 5081,
  5260, 5444, 5633, 5828, 6029, 6235, 6448, 6667, 6892, 7124,
  7362, 7608, 7860, 8120, 8388, 8663, 8946, 9237, 9536, 9844,
  10160, 10486, 10821, 11165, 11519, 11883, 12258, 12643, 13038, 13445,
];

export const POE1_MONSTER_ARMOUR: readonly number[] = [
  12, 15, 19, 23, 27, 32, 37, 43, 50, 57,
  65, 74, 83, 94, 105, 118, 132, 147, 164, 182,
  202, 224, 248, 275, 303, 334, 368, 405, 445, 489,
  537, 589, 646, 707, 774, 846, 925, 1010, 1103, 1204,
  1313, 1432, 1560, 1700, 1850, 2014, 2191, 2383, 2591, 2815,
  3059, 3322, 3607, 3915, 4248, 4608, 4997, 5418, 5873, 6365,
  6896, 7469, 8089, 8757, 9480, 10259, 11101, 12009, 12989, 14047,
  15188, 16419, 17747, 19178, 20722, 22387, 24182, 26117, 28203, 30451,
  32873, 35483, 38296, 41326, 44591, 48107, 51894, 55973, 60365, 65095,
  70188, 75670, 81573, 87926, 94765, 102125, 110047, 118571, 127744, 137613,
];

export const POE2_MONSTER_EVASION: readonly number[] = [
  24, 30, 36, 43, 49, 56, 63, 70, 77, 84,
  91, 98, 105, 113, 120, 128, 136, 144, 152, 160,
  168, 176, 185, 193, 202, 211, 220, 229, 238, 247,
  257, 266, 276, 286, 296, 306, 316, 326, 337, 347,
  358, 369, 380, 391, 403, 414, 426, 438, 449, 462,
  474, 486, 499, 511, 524, 537, 551, 564, 578, 591,
  605, 619, 634, 648, 663, 677, 692, 708, 723, 738,
  754, 770, 786, 803, 819, 836, 853, 870, 887, 905,
  923, 941, 959, 977, 996, 1015, 1034, 1053, 1073, 1093,
  1113, 1133, 1154, 1174, 1195, 1217, 1238, 1260, 1282, 1304,
];

export const POE2_MONSTER_ARMOUR: readonly number[] = [
  3, 6, 8, 10, 13, 16, 19, 22, 26, 30,
  34, 39, 43, 49, 54, 60, 67, 73, 81, 89,
  97, 106, 116, 126, 137, 149, 161, 174, 189, 204,
  220, 237, 255, 274, 295, 317, 340, 364, 391, 418,
  448, 479, 512, 547, 585, 624, 666, 711, 758, 808,
  861, 917, 976, 1039, 1105, 1176, 1250, 1329, 1412, 1500,
  1594, 1692, 1796, 1906, 2023, 2146, 2276, 2413, 2558, 2712,
  2874, 3044, 3225, 3416, 3617, 3829, 4053, 4290, 4540, 4803,
  5081, 5375, 5684, 6011, 6355, 6718, 7101, 7505, 7930, 8379,
  8852, 9351, 9877, 10431, 11015, 11630, 12279, 12962, 13682, 14441,
];

// Exact upstream `Data/Bosses.lua` mean multipliers (identical in PoB 1 & PoB 2):
// Pinnacle: Armour = 150%, Evasion = 100 + 548/22 = 124.9090909090909%
// Uber:     Armour = 125%, Evasion = 100 + 116/7  = 116.57142857142857%
const PINNACLE_ARMOUR_MULT = 1.5;
const PINNACLE_EVASION_MULT = 124.9090909090909 / 100;
const UBER_ARMOUR_MULT = 1.25;
const UBER_EVASION_MULT = 116.57142857142857 / 100;

export interface EnemyDefensePreset {
  enemyFireResist: number;
  enemyColdResist: number;
  enemyLightningResist: number;
  enemyChaosResist: number;
  enemyArmour: number;
  enemyEvasion: number;
}

/**
 * Resolves upstream PoB default `enemyLevel` when no explicit `<Input name="enemyLevel">` is set:
 * - PoE 2: Pinnacle/Uber -> 82; Normal/Standard Boss -> min(85, charLevel)
 * - PoE 1: Pinnacle/Uber -> 84 (85 for Uber); Normal/Standard Boss -> min(84, charLevel)
 */
export function resolveDefaultEnemyLevel(
  game: GameId,
  enemyIsBoss: BuildConfig['enemyIsBoss'],
  characterLevel: number,
  opts: { isUber?: boolean } = {},
): number {
  const clampedChar = Math.max(1, Math.min(100, Math.round(characterLevel || 84)));
  if (game === 'poe2') {
    return enemyIsBoss === 'Pinnacle' ? 82 : Math.min(85, clampedChar);
  }
  if (enemyIsBoss === 'Pinnacle') {
    return opts.isUber ? 85 : 84;
  }
  return Math.min(84, clampedChar);
}

/**
 * Single source of truth for PoE 1 & PoE 2 default enemy resistances, armour, and evasion
 * aligned with upstream Path of Building `ConfigOptions.lua` & `Data/Bosses.lua`.
 * Shared by PoB XML codec (`@webpob/codec`), calculation engine (`@webpob/calc`), and `ConfigTab`.
 */
export function resolveDefaultEnemyDefences(
  game: GameId,
  enemyIsBoss: BuildConfig['enemyIsBoss'],
  enemyLevel: number,
  opts: { isUber?: boolean } = {},
): EnemyDefensePreset {
  const isPoe2 = game === 'poe2';
  const isUber = Boolean(opts.isUber);

  let eleRes = 0;
  let chaosRes = 0;
  if (enemyIsBoss === 'Pinnacle') {
    eleRes = 50;
    chaosRes = isPoe2 ? 0 : 30;
  } else if (enemyIsBoss === 'Guardian') {
    eleRes = isPoe2 ? 30 : 40;
    chaosRes = isPoe2 ? 0 : 25;
  }

  const baseLevel = Number.isFinite(enemyLevel) ? Math.round(enemyLevel) : isPoe2 ? 82 : 84;
  const minPinnacleLevel = isPoe2 ? 82 : isUber ? 85 : 84;
  const effectiveTableLevel =
    enemyIsBoss === 'Pinnacle' ? Math.max(minPinnacleLevel, baseLevel) : baseLevel;
  const lvIdx = Math.max(0, Math.min(99, effectiveTableLevel - 1));

  const armourTable = isPoe2 ? POE2_MONSTER_ARMOUR : POE1_MONSTER_ARMOUR;
  const evasionTable = isPoe2 ? POE2_MONSTER_EVASION : POE1_MONSTER_EVASION;
  const armMult = enemyIsBoss === 'Pinnacle' ? (isUber ? UBER_ARMOUR_MULT : PINNACLE_ARMOUR_MULT) : 1;
  const evaMult = enemyIsBoss === 'Pinnacle' ? (isUber ? UBER_EVASION_MULT : PINNACLE_EVASION_MULT) : 1;

  return {
    enemyFireResist: eleRes,
    enemyColdResist: eleRes,
    enemyLightningResist: eleRes,
    enemyChaosResist: chaosRes,
    enemyArmour: Math.round(armourTable[lvIdx]! * armMult),
    enemyEvasion: Math.round(evasionTable[lvIdx]! * evaMult),
  };
}

/**
 * Character level threshold below which campaign characters default to level-matched
 * normal monsters instead of endgame Guardian bosses.
 */
export const CAMPAIGN_ENEMY_LEVEL_THRESHOLD = 68;

export type CharacterDefaultEnemyConfig = Pick<
  BuildConfig,
  | 'enemyIsBoss'
  | 'enemyLevel'
  | 'enemyFireResist'
  | 'enemyColdResist'
  | 'enemyLightningResist'
  | 'enemyChaosResist'
  | 'enemyArmour'
  | 'enemyEvasion'
>;

/**
 * Resolves default enemy boss tier, level, resistances, armour, and evasion for a character level.
 * Campaign characters (< 68) default to level-matched normal monsters so imported/leveling builds
 * are not evaluated against endgame Guardian armour/evasion, while endgame characters (>= 68)
 * default to standard Guardian boss presets aligned with upstream Path of Building.
 */
export function resolveCharacterDefaultEnemyConfig(
  game: GameId,
  characterLevel: number,
): CharacterDefaultEnemyConfig {
  const clamped = Math.max(1, Math.min(100, Math.round(characterLevel || 84)));
  const enemyIsBoss: BuildConfig['enemyIsBoss'] =
    clamped < CAMPAIGN_ENEMY_LEVEL_THRESHOLD ? 'None' : 'Guardian';
  const enemyLevel = resolveDefaultEnemyLevel(game, enemyIsBoss, clamped);
  return {
    enemyIsBoss,
    enemyLevel,
    ...resolveDefaultEnemyDefences(game, enemyIsBoss, enemyLevel),
  };
}

/**
 * Synchronizes enemy level and defences when character level changes, ONLY if the user
 * has not manually customized the enemy tier/level/defence values away from defaults.
 */
export function syncEnemyConfigForCharacterLevel(
  game: GameId,
  previousLevel: number,
  nextLevel: number,
  config: BuildConfig,
): BuildConfig {
  if (previousLevel === nextLevel) return config;
  const prevDefault = resolveCharacterDefaultEnemyConfig(game, previousLevel);
  const matchesPrevCharacterDefault =
    config.enemyIsBoss === prevDefault.enemyIsBoss &&
    config.enemyLevel === prevDefault.enemyLevel &&
    config.enemyFireResist === prevDefault.enemyFireResist &&
    config.enemyColdResist === prevDefault.enemyColdResist &&
    config.enemyLightningResist === prevDefault.enemyLightningResist &&
    config.enemyChaosResist === prevDefault.enemyChaosResist &&
    config.enemyArmour === prevDefault.enemyArmour &&
    config.enemyEvasion === prevDefault.enemyEvasion;

  if (matchesPrevCharacterDefault) {
    return {
      ...config,
      ...resolveCharacterDefaultEnemyConfig(game, nextLevel),
    };
  }

  // Also support builds still holding the generic hardcoded createDefaultConfig() enemy fields
  // (e.g. legacy persisted/sample builds) when crossing into campaign levels.
  const isGenericDefault =
    config.enemyIsBoss === 'Guardian' &&
    config.enemyLevel === 84 &&
    config.enemyFireResist === 30 &&
    config.enemyColdResist === 30 &&
    config.enemyLightningResist === 30 &&
    config.enemyChaosResist === 15 &&
    config.enemyArmour === 15000 &&
    config.enemyEvasion === 1800;
  if (isGenericDefault && nextLevel < CAMPAIGN_ENEMY_LEVEL_THRESHOLD) {
    return {
      ...config,
      ...resolveCharacterDefaultEnemyConfig(game, nextLevel),
    };
  }

  // If the user only kept enemyLevel synced to character level under the current boss tier
  // (e.g. switched enemyIsBoss manually to 'None'), keep armour/evasion synced with the new level.
  const isUber = Boolean(config.rawInputs?.__enemyIsUber);
  const prevBossLevel = resolveDefaultEnemyLevel(game, config.enemyIsBoss, previousLevel, { isUber });
  const prevBossDef = resolveDefaultEnemyDefences(game, config.enemyIsBoss, prevBossLevel, { isUber });
  if (
    config.enemyLevel === prevBossLevel &&
    config.enemyArmour === prevBossDef.enemyArmour &&
    config.enemyEvasion === prevBossDef.enemyEvasion
  ) {
    const nextBossLevel = resolveDefaultEnemyLevel(game, config.enemyIsBoss, nextLevel, { isUber });
    const nextBossDef = resolveDefaultEnemyDefences(game, config.enemyIsBoss, nextBossLevel, { isUber });
    return {
      ...config,
      enemyLevel: nextBossLevel,
      enemyArmour: nextBossDef.enemyArmour,
      enemyEvasion: nextBossDef.enemyEvasion,
    };
  }

  return config;
}

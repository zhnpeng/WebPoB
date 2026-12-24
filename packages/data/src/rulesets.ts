import type { GameId, GameRuleset } from '@webpob/core';
import { fetchVersionedDataJson, loadDataManifest } from './manifestResolver.js';

export interface JewelRadiusConstants {
  Small: number;
  Medium: number;
  Large: number;
  VeryLarge: number;
  Massive: number;
}

/**
 * Extended combat & balance constants that can be updated via `poe2-constants.json`
 * (or `poe1-constants.json`) on Day 0 of a major expansion without modifying calc code.
 */
export interface GameRuntimeConstants {
  /** Maximum effective critical strike chance percentage (default 100). */
  maxCritChance: number;
  /** Base Energy Shield recharge rate (% of max ES per second; PoE 1 = 33.3, PoE 2 = 12.5). */
  esRechargeRatePct: number;
  /** Base Energy Shield recharge delay in seconds (PoE 1 = 2, PoE 2 = 4). */
  esRechargeDelaySec: number;
  /** Maximum active traps before modifiers, when supplied by the game. */
  baseTrapLimit?: number;
  /** Optional passive tree jewel radius table in tree coordinate pixels. */
  jewelRadiusPx?: Partial<JewelRadiusConstants>;
}

/**
 * Declarative Day-0 override payload emitted from GGG `GameConstants.datc64` / `Character.ot`.
 */
export interface GameConstantsOverride extends Partial<GameRuntimeConstants> {
  version?: string;
  ruleset?: Partial<
    Pick<
      GameRuleset,
      | 'maxLevel'
      | 'baseLife'
      | 'lifePerLevel'
      | 'campaignLifeFlat'
      | 'campaignLifeIncPct'
      | 'baseMana'
      | 'manaPerLevel'
      | 'campaignManaIncPct'
      | 'baseSpirit'
      | 'baseEvasion'
      | 'accuracyPerLevel'
      | 'maxBlockChance'
      | 'lifePerStrength'
      | 'meleePhysPctPerStrength'
      | 'accuracyPerDexterity'
      | 'evasionPctPerDexterity'
      | 'manaPerIntelligence'
      | 'esPctPerIntelligence'
      | 'defaultMaxResist'
      | 'endgameResistPenalty'
      | 'endgameChaosResistPenalty'
      | 'defaultEnemyEleResist'
      | 'armourFormulaFactor'
      | 'baseCritMultiplier'
    >
  >;
}

const DEFAULT_RUNTIME_CONSTANTS: Record<GameId, GameRuntimeConstants> = {
  poe1: {
    maxCritChance: 100,
    esRechargeRatePct: 33.3,
    esRechargeDelaySec: 2,
  },
  poe2: {
    maxCritChance: 100,
    esRechargeRatePct: 12.5,
    esRechargeDelaySec: 4,
  },
};

const constantsOverrides: Partial<Record<GameId, GameConstantsOverride>> = {};
const rulesetCache: Partial<Record<GameId, GameRuleset>> = {};
const constantsLoads: Partial<Record<GameId, Promise<GameConstantsOverride | null>>> = {};
const constantsLoaded: Partial<Record<GameId, boolean>> = {};

export const POE1_RULESET: GameRuleset = {
  game: 'poe1',
  displayName: { en: 'Path of Exile 1', zh: '流放之路 1', zhTw: '流亡黯道 1' },
  maxLevel: 100,
  baseLife: 38,
  lifePerLevel: 12,
  campaignLifeFlat: 0,
  campaignLifeIncPct: 0,
  baseMana: 34,
  manaPerLevel: 6,
  campaignManaIncPct: 0,
  baseSpirit: 0,
  baseEvasion: 15,
  accuracyPerLevel: 2,
  maxBlockChance: 75,
  supportsSpirit: false,
  supportsWeaponSetPassives: false,
  supportsSpellSuppression: true,
  lifePerStrength: 0.5,
  meleePhysPctPerStrength: 0.2,
  accuracyPerDexterity: 2,
  evasionPctPerDexterity: 0.2,
  manaPerIntelligence: 0.5,
  esPctPerIntelligence: 0.1,
  defaultMaxResist: 75,
  endgameResistPenalty: -60,
  endgameChaosResistPenalty: -60,
  defaultEnemyEleResist: 50,
  armourFormulaFactor: 5,
  baseCritMultiplier: 150,
  equipmentSlots: [
    'Weapon 1',
    'Weapon 2',
    'Helmet',
    'Body Armour',
    'Gloves',
    'Boots',
    'Amulet',
    'Ring 1',
    'Ring 2',
    'Belt',
    'Flask 1',
    'Flask 2',
    'Flask 3',
    'Flask 4',
    'Flask 5',
  ],
};

export const POE2_RULESET: GameRuleset = {
  game: 'poe2',
  displayName: { en: 'Path of Exile 2', zh: '流放之路 2', zhTw: '流亡黯道 2' },
  maxLevel: 100,
  baseLife: 16,
  lifePerLevel: 12,
  campaignLifeFlat: 20, // Act 1: Ogham Manor
  campaignLifeIncPct: 5, // Interlude 2: Khari Crossing
  baseMana: 30,
  manaPerLevel: 4,
  campaignManaIncPct: 5, // Act 4: Eye of Hinekora
  baseSpirit: 100, // Permanent campaign Spirit bosses
  baseEvasion: 7,
  accuracyPerLevel: 6,
  maxBlockChance: 50,
  supportsSpirit: true,
  supportsWeaponSetPassives: true,
  supportsSpellSuppression: false,
  lifePerStrength: 2,
  meleePhysPctPerStrength: 0,
  accuracyPerDexterity: 6,
  evasionPctPerDexterity: 0,
  manaPerIntelligence: 2,
  esPctPerIntelligence: 0,
  defaultMaxResist: 75,
  endgameResistPenalty: -50,
  endgameChaosResistPenalty: 0,
  defaultEnemyEleResist: 50,
  armourFormulaFactor: 10,
  baseCritMultiplier: 200,
  equipmentSlots: [
    'Weapon 1',
    'Weapon 2',
    'Weapon 1 Swap',
    'Weapon 2 Swap',
    'Helmet',
    'Body Armour',
    'Gloves',
    'Boots',
    'Amulet',
    'Ring 1',
    'Ring 2',
    'Belt',
    'Flask 1',
    'Flask 2',
    'Charm 1',
    'Charm 2',
    'Charm 3',
    'Charm 4',
    'Charm 5',
    'Charm 6',
  ],
};

export function registerGameConstants(game: GameId, override: GameConstantsOverride | null): void {
  if (!override) {
    delete constantsOverrides[game];
  } else {
    constantsOverrides[game] = {
      ...override,
      ...(override.ruleset ? { ruleset: { ...override.ruleset } } : {}),
      ...(override.jewelRadiusPx ? { jewelRadiusPx: { ...override.jewelRadiusPx } } : {}),
    };
  }
  delete rulesetCache[game];
  delete constantsLoads[game];
  constantsLoaded[game] = true;
}

export function resetGameConstants(game?: GameId): void {
  for (const id of game ? [game] : (['poe1', 'poe2'] as const)) {
    delete constantsOverrides[id];
    delete rulesetCache[id];
    delete constantsLoaded[id];
    delete constantsLoads[id];
  }
}

export function getGameRuntimeConstants(game: GameId): GameRuntimeConstants {
  const base = DEFAULT_RUNTIME_CONSTANTS[game];
  const ov = constantsOverrides[game];
  if (!ov) return { ...base };
  return {
    maxCritChance: ov.maxCritChance ?? base.maxCritChance,
    esRechargeRatePct: ov.esRechargeRatePct ?? base.esRechargeRatePct,
    esRechargeDelaySec: ov.esRechargeDelaySec ?? base.esRechargeDelaySec,
    ...(ov.baseTrapLimit !== undefined ? { baseTrapLimit: ov.baseTrapLimit } : {}),
    ...(ov.jewelRadiusPx ? { jewelRadiusPx: { ...ov.jewelRadiusPx } } : {}),
  };
}

const GAME_CONSTANTS_LOAD_TIMEOUT_MS = 3000;

/**
 * Optionally fetches and registers externalized `GameConstants` (`manifest.games[game].constants`).
 * Gracefully no-ops and returns `null` when not declared in `manifest.json`, offline, or timed out.
 */
export async function loadOfficialGameConstants(
  game: GameId,
  basePath = '/data',
  timeoutMs = GAME_CONSTANTS_LOAD_TIMEOUT_MS,
): Promise<GameConstantsOverride | null> {
  if (constantsLoaded[game]) return constantsOverrides[game] ?? null;
  if (constantsLoads[game]) return constantsLoads[game]!;
  if (typeof fetch !== 'function') return null;
  let task!: Promise<GameConstantsOverride | null>;
  task = (async () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const fetchTask = (async () => {
        const manifest = await loadDataManifest(basePath);
        if (!manifest) return null;
        const file = manifest.games?.[game]?.constants;
        if (!file) return null;
        return await fetchVersionedDataJson<unknown>(basePath, file, manifest);
      })();
      const payload = await Promise.race<unknown>([
        fetchTask,
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), Math.max(1, timeoutMs));
        }),
      ]);
      if (!isGameConstantsOverride(payload, game)) return null;
      // A reset or explicit registration while fetching takes precedence.
      if (constantsLoads[game] !== task) return null;
      registerGameConstants(game, payload);
      return payload;
    } catch {
      // Constants are optional: preserve built-in defaults and allow a later retry.
      return null;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      if (constantsLoads[game] === task) delete constantsLoads[game];
    }
  })();
  constantsLoads[game] = task;
  return task;
}

function isGameConstantsOverride(value: unknown, game: GameId): value is GameConstantsOverride {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const payload = value as Record<string, unknown>;
  if (payload.game !== undefined && payload.game !== game) return false;
  if (payload.version !== undefined && typeof payload.version !== 'string') return false;
  const isFiniteNumber = (n: unknown) => typeof n === 'number' && Number.isFinite(n);
  for (const key of ['maxCritChance', 'esRechargeRatePct', 'esRechargeDelaySec']) {
    if (payload[key] !== undefined && !isFiniteNumber(payload[key])) return false;
  }
  const { baseTrapLimit } = payload;
  if (baseTrapLimit !== undefined && (typeof baseTrapLimit !== 'number' || !Number.isSafeInteger(baseTrapLimit) || baseTrapLimit <= 0)) return false;
  if (payload.jewelRadiusPx !== undefined) {
    if (!payload.jewelRadiusPx || typeof payload.jewelRadiusPx !== 'object' || Array.isArray(payload.jewelRadiusPx)) return false;
    for (const [key, radius] of Object.entries(payload.jewelRadiusPx)) {
      if (!['Small', 'Medium', 'Large', 'VeryLarge', 'Massive'].includes(key) || !isFiniteNumber(radius) || Number(radius) <= 0) return false;
    }
  }
  if (payload.ruleset !== undefined) {
    if (!payload.ruleset || typeof payload.ruleset !== 'object' || Array.isArray(payload.ruleset)) return false;
    const keys: Array<keyof NonNullable<GameConstantsOverride['ruleset']>> = [
      'maxLevel', 'baseLife', 'lifePerLevel', 'campaignLifeFlat', 'campaignLifeIncPct',
      'baseMana', 'manaPerLevel', 'campaignManaIncPct', 'baseSpirit', 'baseEvasion',
      'accuracyPerLevel', 'maxBlockChance', 'lifePerStrength', 'meleePhysPctPerStrength',
      'accuracyPerDexterity', 'evasionPctPerDexterity', 'manaPerIntelligence',
      'esPctPerIntelligence', 'defaultMaxResist', 'endgameResistPenalty',
      'endgameChaosResistPenalty', 'defaultEnemyEleResist', 'armourFormulaFactor',
      'baseCritMultiplier',
    ];
    for (const [key, n] of Object.entries(payload.ruleset)) {
      if (!keys.some((allowed) => allowed === key) || !isFiniteNumber(n)) return false;
    }
  }
  return true;
}

export function getRuleset(game: GameId): GameRuleset {
  const base = game === 'poe2' ? POE2_RULESET : POE1_RULESET;
  const ov = constantsOverrides[game]?.ruleset;
  if (!ov) return base;
  const cached = rulesetCache[game];
  if (cached) return cached;
  const merged: GameRuleset = { ...base, ...ov };
  rulesetCache[game] = merged;
  return merged;
}

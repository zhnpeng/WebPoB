import { grantLineKey } from './grantedEffects.js';
/** Actor ModDB routing and canonical compiled gem modifier injection. */
import { KeywordFlag, ModFlag, type GameId, type Mod, type ModTag } from '@webpob/core';
import { clamp, type ActorTarget, type CompiledGemMod } from './actorRuntimeTypes.js';
import { MECHANIC_SOURCE, ModDB } from './modDb.js';
import { applyPoe2FesteringWoundsToEnemyDb } from './poe2/festeringWoundsPoe2.js';

export { applyPoe2FesteringWoundsToEnemyDb as applyFesteringWoundsToEnemyDb };

/** Skill-scoped support effects which also belong to a summoned minion's combat bus. */
export function isMinionSupportCombatStat(name: string, game: GameId): boolean {
  if (name === 'DamageGainIsOnlyCold') return true;
  return /^(?:Damage|PhysicalDamage|FireDamage|ColdDamage|LightningDamage|ChaosDamage|ElementalDamage|Speed|CritChance|CritMultiplier|.*Penetration|.*DotMultiplier|DotMultiplier|.*Ailment.*|PoisonChance|BleedChance|IgniteChance|(?:Skill)?(?:Physical|Fire|Cold|Lightning|Chaos|Elemental|NonChaos)?DamageGainAs.*|(?:Skill)?(?:Physical|Fire|Cold|Lightning|Chaos|Elemental|NonChaos)?DamageConvertTo.*|(?:Physical|Fire|Cold|Lightning|Chaos)(?:Min|Max)|RepeatCount|Multistrike.*|ProjectileCount|ChainCount.*|PierceChance|Cannot(?:Crit|Ignite|Freeze|Shock|Poison|Bleed)|DealNo(?:Physical|Fire|Cold|Lightning|Chaos|Elemental|Non.*))$/i.test(name)
    || (game === 'poe1' && /^(?:Repeat|Duration$|SkillDuration$|EnemyPoisonDuration$|PoisonDuration$)/.test(name))
    || (game === 'poe2' && /^(?:Min|Max)(?:Physical|Fire|Cold|Lightning|Chaos)?Damage$/.test(name));
}

export interface ActorModBuses {
  activation?: import('./triggerActivation.js').TriggerActivationSummary;
  playerDb: ModDB;
  enemyDb: ModDB;
  minionDb: ModDB;
}

/**
 * Minion-meta stats that stay on `playerDb` (they govern the player's minion cap,
 * reservation, or skill level rather than the minion entity's own combat stats).
 */
export const PLAYER_SCOPED_MINION_STATS = new Set([
  'MinionLimit',
  'MinionCount',
  'MinionReviveSpeed',
  'MinionSpiritReservation',
  'MinionCost',
  'MinionSkillLevel',
]);

/** Direct canonical name normalization for `Minion*` stats routed into `minionDb`. */
export function normalizeMinionStat(mod: Mod): Mod[] {
  if (!mod.name.startsWith('Minion') || mod.name.length <= 6) {
    return [mod];
  }
  const rest = mod.name.slice('Minion'.length);
  const restLower = rest.toLowerCase();

  if (restLower === 'allelementalresistances' || restLower === 'elementalresist') {
    return [
      { ...mod, name: 'FireResist' },
      { ...mod, name: 'ColdResist' },
      { ...mod, name: 'LightningResist' },
    ];
  }
  if (restLower === 'attackspeed') {
    return [{ ...mod, name: 'Speed', flags: mod.flags | ModFlag.Attack }];
  }
  if (restLower === 'castspeed') {
    return [{ ...mod, name: 'Speed', flags: mod.flags | ModFlag.Spell }];
  }
  if (restLower === 'criticalhitchance' || restLower === 'criticalstrikechance') {
    return [{ ...mod, name: 'CritChance' }];
  }
  if (restLower === 'criticaldamagebonus') {
    return [{ ...mod, name: 'CritMultiplier' }];
  }
  if (restLower === 'physicaldamagereduction') {
    return [{ ...mod, name: 'PhysDamageReduction' }];
  }
  if (restLower === 'fireresistance') return [{ ...mod, name: 'FireResist' }];
  if (restLower === 'coldresistance') return [{ ...mod, name: 'ColdResist' }];
  if (restLower === 'lightningresistance') return [{ ...mod, name: 'LightningResist' }];
  if (restLower === 'chaosresistance') return [{ ...mod, name: 'ChaosResist' }];

  return [{ ...mod, name: rest }];
}

export const ENEMY_DEBUFF_STAT_NAMES = new Set([
  'Shock',
  'ShockEffect',
  'Scorch',
  'Brittle',
  'Wither',
  'Withered',
  'WitheredStacks',
  'Intimidated',
  'Unnerved',
  'FireExposure',
  'ColdExposure',
  'LightningExposure',
  'CoveredInAsh',
  'CoveredInFrost',
  'Crushed',
]);

/** Normalizes `Enemy*` and high-level debuff mods into canonical `enemyDb` modifiers. */
export function normalizeEnemyStat(mod: Mod, game: GameId = 'poe1'): Mod[] {
  const name = mod.name;

  // High-level enemy debuff shorthands
  if ((name === 'Intimidated' || (game === 'poe2' && name === 'EnemyIntimidated')) && (mod.value === true || (typeof mod.value === 'number' && mod.value > 0))) {
    const val = typeof mod.value === 'number' ? mod.value : 10;
    const normalized: Mod[] = [{ ...mod, name: 'DamageTaken', type: 'INC', value: val, flags: mod.flags | (game === 'poe2' ? ModFlag.Hit : ModFlag.Attack) }];
    if (game === 'poe2' && name === 'EnemyIntimidated') {
      normalized.push({ ...mod, name: 'EnemyIntimidated', type: 'FLAG', value: true });
    }
    return normalized;
  }
  if (name === 'Unnerved' && (mod.value === true || (typeof mod.value === 'number' && mod.value > 0))) {
    const val = typeof mod.value === 'number' ? mod.value : 10;
    return [{ ...mod, name: 'DamageTaken', type: 'INC', value: val, flags: mod.flags | ModFlag.Spell }];
  }
  if (name === 'Shock' && typeof mod.value === 'number') {
    return [{ ...mod, name: 'DamageTaken', type: 'INC', value: clamp(mod.value, 0, 100) }];
  }
  if (name === 'Scorch' && typeof mod.value === 'number') {
    const pen = -clamp(Math.abs(mod.value), 0, 30);
    return [
      { ...mod, name: 'FireResist', type: 'BASE', value: pen },
      { ...mod, name: 'ColdResist', type: 'BASE', value: pen },
      { ...mod, name: 'LightningResist', type: 'BASE', value: pen },
    ];
  }
  if (name === 'Brittle' && typeof mod.value === 'number') {
    return [{ ...mod, name: 'SelfCritChance', type: 'BASE', value: clamp(Math.abs(mod.value), 0, 15) }];
  }
  if ((name === 'Wither' || name === 'Withered' || name === 'WitheredStacks') && typeof mod.value === 'number') {
    const maxStacks = game === 'poe2' ? 10 : 15;
    const perStack = game === 'poe2' ? 5 : 6;
    const stacks = clamp(Math.round(mod.value), 0, maxStacks);
    return [{ ...mod, name: game === 'poe2' ? 'DamageTakenOverTime' : 'ChaosDamageTaken', type: 'INC', value: stacks * perStack }];
  }
  if (name === 'FireExposure' || name === 'ColdExposure' || name === 'LightningExposure') {
    // Both PoE 1 (`CalcPerform.lua:3750-3767`) and PoE 2 select the strongest
    // exposure per element before scaling by ExposureEffect. Preserve exposure
    // identity here instead of prematurely summing independent resist penalties.
    if (game === 'poe2') return [{ ...mod, value: Math.abs(Number(mod.value)) }];
    const mag = typeof mod.value === 'number' ? Math.abs(mod.value) : mod.value === true ? 10 : 0;
    return mag > 0 ? [{ ...mod, type: 'BASE', value: -mag }] : [];
  }
  if (name === 'CoveredInAsh' && (mod.value === true || (typeof mod.value === 'number' && mod.value > 0))) {
    if (game === 'poe2') return [{ ...mod, name: 'Condition:CoveredInAsh', type: 'FLAG', value: true }];
    return [{ ...mod, name: 'FireDamageTaken', type: 'INC', value: typeof mod.value === 'number' ? mod.value : 20 }];
  }
  if (name === 'CoveredInFrost' && (mod.value === true || (typeof mod.value === 'number' && mod.value > 0))) {
    return [{ ...mod, name: 'ColdDamageTaken', type: 'INC', value: typeof mod.value === 'number' ? mod.value : 20 }];
  }
  if (name === 'Crushed' && (mod.value === true || (typeof mod.value === 'number' && mod.value > 0))) {
    return [{ ...mod, name: 'PhysicalDamageTaken', type: 'INC', value: typeof mod.value === 'number' ? mod.value : 15 }];
  }

  // `Enemy*` stat prefixes -> strip `Enemy` inside `enemyDb`
  if (name.startsWith('Enemy') && name.length > 5) {
    const rest = name.slice('Enemy'.length);
    if (rest === 'ElementalResist') {
      return [
        { ...mod, name: 'FireResist' },
        { ...mod, name: 'ColdResist' },
        { ...mod, name: 'LightningResist' },
      ];
    }
    if (rest === 'CritChance') {
      if (mod.type !== 'BASE' || (typeof mod.value === 'number' && mod.value < 0)) {
        return [{ ...mod, name: 'MonsterCritChance' }];
      }
      return [{ ...mod, name: 'SelfCritChance' }];
    }
    if (rest === 'CritMultiplier') {
      if (mod.type !== 'BASE' || (typeof mod.value === 'number' && mod.value < 0)) {
        return [{ ...mod, name: 'MonsterCritMultiplier' }];
      }
      return [{ ...mod, name: 'SelfCritMultiplier' }];
    }
    return [{ ...mod, name: rest }];
  }

  // Canonical `enemyDb` names passed with `target === 'enemy'`
  if (name === 'ElementalResist') {
    return [
      { ...mod, name: 'FireResist' },
      { ...mod, name: 'ColdResist' },
      { ...mod, name: 'LightningResist' },
    ];
  }
  if (name === 'CritChance') {
    return [{ ...mod, name: 'SelfCritChance' }];
  }
  if (name === 'CritMultiplier') {
    return [{ ...mod, name: 'SelfCritMultiplier' }];
  }
  return [mod];
}

export const PLAYER_SCOPED_ENEMY_STATS = new Set([
  // PoB player-side ailment duration modifiers (stored on player/skill ModDB, NOT enemyDB)
  'EnemyIgniteDuration',
  'EnemyBleedDuration',
  'EnemyPoisonDuration',
  'EnemyAilmentDuration',
  'EnemyElementalAilmentDuration',
  'EnemyChaosAilmentDuration',
  'EnemyChillDuration',
  'EnemyFreezeDuration',
  'EnemyShockDuration',
  'EnemyBrittleDuration',
  'EnemyScorchDuration',
  'EnemySapDuration',
  'EnemyStunDuration',
  // PoB player-side ailment infliction chance & knockback modifiers
  'EnemyIgniteChance',
  'EnemyBleedChance',
  'EnemyPoisonChance',
  'EnemyFreezeChance',
  'EnemyShockChance',
  'EnemyScorchChance',
  'EnemyBrittleChance',
  'EnemySapChance',
  'EnemyKnockbackChance',
  'EnemyKnockbackDistance',
  // PoB player-side non-damaging ailment effect / magnitude / buildup modifiers
  'EnemyShockEffect',
  'EnemyChillEffect',
  'EnemyFreezeEffect',
  'EnemyScorchEffect',
  'EnemyBrittleEffect',
  'EnemySapEffect',
  'EnemyShockMagnitude',
  'EnemyChillMagnitude',
  'EnemyHeavyStunBuildup',
  'EnemyFreezeBuildup',
  'EnemyElectrocuteBuildup',
  'EnemyPinBuildup',
  'EnemyStunThreshold',
  // PoB player-side curse limit, Yoke of Suffering & The Tempest Rising flags
  'EnemyCurseLimit',
  'EnemyDamageTakenPerAilmentType',
  'EnemyAffectedByEleAilmentCountsAsMoving',
]);

export const WEAPON_MOD_FLAGS =
  ModFlag.Weapon1H |
  ModFlag.Weapon2H |
  ModFlag.WeaponRanged |
  ModFlag.WeaponMelee |
  ModFlag.Bow |
  ModFlag.Wand |
  ModFlag.Sword |
  ModFlag.Axe |
  ModFlag.Mace |
  ModFlag.Staff |
  ModFlag.Dagger |
  ModFlag.Claw |
  ModFlag.Crossbow |
  ModFlag.Quarterstaff |
  ModFlag.Talisman;

export const DAMAGING_AILMENT_KW_BITS = [KeywordFlag.Ignite, KeywordFlag.Bleed, KeywordFlag.Poison] as const;
export const DAMAGING_AILMENT_KW_MASK = KeywordFlag.Ignite | KeywordFlag.Bleed | KeywordFlag.Poison;
export const TRAP_MINE_KW_MASK = KeywordFlag.Trap | KeywordFlag.Mine;

export function splitMultiKeywordMod(mod: Mod): Mod[] {
  let out: Mod[] = [mod];
  const ailBits = mod.keywordFlags & DAMAGING_AILMENT_KW_MASK;
  if (ailBits !== 0 && (ailBits & (ailBits - 1)) !== 0) {
    const rest = mod.keywordFlags & ~DAMAGING_AILMENT_KW_MASK;
    out = [];
    for (const bit of DAMAGING_AILMENT_KW_BITS) {
      if ((ailBits & bit) !== 0) {
        out.push({ ...mod, keywordFlags: rest | bit });
      }
    }
  }
  const expanded: Mod[] = [];
  for (const m of out) {
    if ((m.keywordFlags & TRAP_MINE_KW_MASK) === TRAP_MINE_KW_MASK) {
      const rest = m.keywordFlags & ~TRAP_MINE_KW_MASK;
      expanded.push({ ...m, keywordFlags: rest | KeywordFlag.Trap });
      expanded.push({ ...m, keywordFlags: rest | KeywordFlag.Mine });
    } else {
      expanded.push(m);
    }
  }
  return expanded;
}

export function normalizeAilmentScopedMod(mod: Mod): Mod {
  let flags = mod.flags;
  let kw = mod.keywordFlags;
  let tags = mod.tags;
  if ((flags & ModFlag.Attack) !== 0) {
    flags &= ~ModFlag.Attack;
    kw |= KeywordFlag.Attack;
  }
  if ((flags & ModFlag.Spell) !== 0) {
    flags &= ~ModFlag.Spell;
    kw |= KeywordFlag.Spell;
  }
  if ((flags & ModFlag.Melee) !== 0) {
    flags &= ~ModFlag.Melee;
    tags = [...(tags ?? []), { type: 'Condition' as const, var: 'MeleeAilment' }];
  }
  flags = (flags & ~(ModFlag.Hit | ModFlag.Area | ModFlag.Projectile)) | ModFlag.Ailment;
  return {
    ...mod,
    flags,
    keywordFlags: kw,
    ...(tags ? { tags } : {}),
  };
}

export const INHERENT_DOT_OR_AILMENT_STATS = new Set([
  'DotDamage',
  'BleedDamage',
  'PoisonDamage',
  'IgniteDamage',
  'DotMultiplier',
  'PhysicalDotMultiplier',
  'FireDotMultiplier',
  'ColdDotMultiplier',
  'LightningDotMultiplier',
  'ChaosDotMultiplier',
  'BleedDotMultiplier',
  'PoisonDotMultiplier',
  'IgniteDotMultiplier',
  'CritAilmentDotMultiplier',
  'AilmentEffect',
  'AilmentMagnitude',
  'DamagingAilmentMagnitude',
  'PoisonMagnitude',
  'BleedingMagnitude',
  'BleedMagnitude',
  'IgniteMagnitude',
]);

export function expandPlayerModFlags(mod: Mod): Mod[] {
  const results: Mod[] = [];
  const hasHit = (mod.flags & ModFlag.Hit) !== 0;
  const hasAilment = (mod.flags & ModFlag.Ailment) !== 0;
  const hasDeliveryNonWeapon =
    (mod.flags & (ModFlag.Hit | ModFlag.Melee | ModFlag.Area | ModFlag.Projectile)) !== 0;

  if (hasHit && hasAilment) {
    // Player/tree/item "with Hits and Ailments" mod -> applies to BOTH Hits and Ailments
    results.push({ ...mod, flags: mod.flags & ~ModFlag.Ailment });
    results.push(normalizeAilmentScopedMod(mod));
  } else if (
    hasAilment &&
    !hasHit &&
    (mod.flags & (ModFlag.Attack | ModFlag.Spell | ModFlag.Melee | ModFlag.Area | ModFlag.Projectile)) !== 0
  ) {
    // Player/tree/item "with Ailments from Attack/Spell/Melee Skills" -> preserve delivery as KeywordFlag / MeleeAilment condition
    results.push(normalizeAilmentScopedMod(mod));
  } else if (
    INHERENT_DOT_OR_AILMENT_STATS.has(mod.name) &&
    (mod.flags & (ModFlag.Attack | ModFlag.Spell | ModFlag.Melee)) !== 0
  ) {
    // Inherently DoT/Ailment stats tagged with Attack/Spell/Melee by parser (e.g. "+26% to DoT Multi with Attack Skills",
    // "12% increased DoT with Bow Skills") -> convert Attack/Spell to KeywordFlag so they match DoT & Ailment queries.
    let flags = mod.flags;
    let kw = mod.keywordFlags;
    let tags = mod.tags;
    if ((flags & ModFlag.Attack) !== 0) {
      flags &= ~ModFlag.Attack;
      kw |= KeywordFlag.Attack;
    }
    if ((flags & ModFlag.Spell) !== 0) {
      flags &= ~ModFlag.Spell;
      kw |= KeywordFlag.Spell;
    }
    if ((flags & ModFlag.Melee) !== 0) {
      flags &= ~ModFlag.Melee;
      tags = [...(tags ?? []), { type: 'Condition' as const, var: 'MeleeAilment' }];
    }
    results.push({ ...mod, flags, keywordFlags: kw, ...(tags ? { tags } : {}) });
  } else if (
    !hasDeliveryNonWeapon &&
    (mod.flags & ModFlag.Attack) !== 0 &&
    (mod.flags & ModFlag.WeaponMelee) === 0 &&
    ((mod.name === 'Damage' && (mod.flags & WEAPON_MOD_FLAGS) !== 0) ||
      (mod.name === 'ElementalDamage' && mod.flags === ModFlag.Attack))
  ) {
    // Generic weapon damage ("Axe Attacks deal X% with Hits & Ailments")
    // and WED apply to attack ailments. Typed weapon hit damage (e.g.
    // "Physical Damage with Axes") must retain Attack: the separate ailment
    // line on those passives supplies their bleed/poison damage bonus.
    results.push({
      ...mod,
      flags: mod.flags & ~ModFlag.Attack,
      keywordFlags: mod.keywordFlags | KeywordFlag.Attack,
    });
  } else {
    results.push(mod);
  }
  return results.flatMap(splitMultiKeywordMod);
}

export function isMinionRoutedMod(mod: Mod, target?: ActorTarget): boolean {
  if (target === 'minion') return true;
  if (target === 'enemy' || target === 'player' || target === 'skill' || target === 'parent') return false;
  if (PLAYER_SCOPED_MINION_STATS.has(mod.name)) return false;
  return mod.name.startsWith('Minion') && mod.name.length > 6;
}

export function isEnemyRoutedMod(mod: Mod, target?: ActorTarget): boolean {
  if (target === 'enemy') return true;
  if (target === 'minion' || target === 'player' || target === 'skill' || target === 'parent') return false;
  if (PLAYER_SCOPED_ENEMY_STATS.has(mod.name)) return false;
  if (mod.name.startsWith('Enemy') && mod.name.length > 5) return true;
  if (ENEMY_DEBUFF_STAT_NAMES.has(mod.name)) return true;
  if (
    (mod.keywordFlags & KeywordFlag.Curse) !== 0 &&
    (mod.name.endsWith('Resist') ||
      mod.name.includes('DamageTaken') ||
      mod.name === 'BuffExpireFaster' ||
      mod.name === 'CritChance' ||
      mod.name === 'CritMultiplier' ||
      mod.name === 'SelfCritChance' ||
      mod.name === 'SelfCritMultiplier')
  ) {
    return true;
  }
  return false;
}

/** Creates an isolated `{ playerDb, enemyDb, minionDb }` three-actor ModDB bus set. */
export function createActorModBuses(seed?: Partial<ActorModBuses>): ActorModBuses {
  return {
    playerDb: seed?.playerDb ? seed.playerDb.clone() : new ModDB(),
    enemyDb: seed?.enemyDb ? seed.enemyDb.clone() : new ModDB(),
    minionDb: seed?.minionDb ? seed.minionDb.clone() : new ModDB(),
  };
}

/** Clones all three actor ModDB buses (including their `ModEvalContext`s). */
export function cloneActorModBuses(buses: ActorModBuses): ActorModBuses {
  return {
    playerDb: buses.playerDb.clone(),
    enemyDb: buses.enemyDb.clone(),
    minionDb: buses.minionDb.clone(),
  };
}

export interface RouteModOptions {
  target?: ActorTarget;
  game?: GameId;
  /** When true (Spiritual Aid), `MinionDamage` INC mods also mirror to `playerDb` as `Damage` INC. */
  spiritualAid?: boolean;
  /** When true (Spiritual Command), `MinionSpeed` INC mods also mirror to `playerDb` as `Speed` INC. */
  spiritualCommand?: boolean;
}

/**
 * Routes a single `Mod` into `playerDb`, `enemyDb`, or `minionDb`, normalizing
 * `Minion*` -> canonical minion stats inside `minionDb` and `Enemy*` / debuffs -> canonical
 * enemy stats inside `enemyDb`.
 */
export function routeModToActorBuses(
  buses: ActorModBuses,
  mod: Mod,
  opts: RouteModOptions = {},
): 'player' | 'enemy' | 'minion' {
  const { target, game = 'poe1' } = opts;

  if (game === 'poe1' && ['MinionDuration', 'MinionDamageAppliesToPlayer', 'MinionDamageAppliesToPlayerPct',
    'MinionAttackSpeedAppliesToPlayer'].includes(mod.name)) {
    buses.playerDb.addMod(mod);
    return 'player';
  }

  if (isMinionRoutedMod(mod, target)) {
    const normalized = normalizeMinionStat(mod);
    buses.minionDb.addMods(normalized);
    if (opts.spiritualAid && mod.type === 'INC') {
      for (const nm of normalized) {
        if (nm.name === 'Damage') {
          buses.playerDb.addMod({ ...nm, source: `${nm.source} (Spiritual Aid)` });
        }
      }
    }
    if (opts.spiritualCommand && mod.type === 'INC') {
      for (const nm of normalized) {
        // PoE 1 Spiritual Command: "Increases and Reductions to Minion Attack Speed also affect you"
        // Copies strictly to ModFlag.Attack (never ModFlag.Spell).
        if (nm.name === 'Speed' && (nm.flags === 0 || (nm.flags & ModFlag.Attack) !== 0)) {
          buses.playerDb.addMod({ ...nm, flags: ModFlag.Attack, source: `${nm.source} (Spiritual Command)` });
        }
      }
    }
    return 'minion';
  }

  if (isEnemyRoutedMod(mod, target)) {
    const normalized = normalizeEnemyStat(mod, game);
    buses.enemyDb.addMods(normalized);
    return 'enemy';
  }

  buses.playerDb.addMods(expandPlayerModFlags(mod));
  return 'player';
}

/** Routes a list of mods (with optional per-mod `target`) into the three actor buses. */
export function routeModsToActorBuses(
  buses: ActorModBuses,
  mods: readonly (Mod & { target?: ActorTarget })[],
  opts: Omit<RouteModOptions, 'target'> = {},
): { playerCount: number; enemyCount: number; minionCount: number } {
  let playerCount = 0;
  let enemyCount = 0;
  let minionCount = 0;
  for (const mod of mods) {
    const dest = routeModToActorBuses(buses, mod, { ...opts, target: mod.target });
    if (dest === 'player') playerCount++;
    else if (dest === 'enemy') enemyCount++;
    else minionCount++;
  }
  return { playerCount, enemyCount, minionCount };
}

/**
 * Splits a single unified `ModDB` (e.g. from legacy `calculateBuild`) into three clean
 * actor buses `{ playerDb, enemyDb, minionDb }` while preserving the evaluation context.
 */
export function splitModDBIntoActorBuses(
  sourceDb: ModDB,
  opts: Omit<RouteModOptions, 'target'> = {},
): ActorModBuses {
  const buses = createActorModBuses();
  const evalCtx = sourceDb.getEvalContext();
  buses.playerDb.setEvalContext(evalCtx);
  buses.enemyDb.setEvalContext({
    ...evalCtx,
    conditions: {
      ...evalCtx.conditions,
      Blinded: Boolean(evalCtx.conditions.EnemyBlinded),
    },
  });
  buses.minionDb.setEvalContext(evalCtx);

  const spiritualAid = opts.spiritualAid ?? sourceDb.flag('SpiritualAid');
  const spiritualCommand = opts.spiritualCommand ?? sourceDb.flag('SpiritualCommand');

  for (const [, list] of sourceDb.entriesByPrefix('')) {
    for (const mod of list) {
      const modTarget = (mod as Mod & { target?: ActorTarget }).target;
      routeModToActorBuses(buses, mod, { ...opts, target: modTarget, spiritualAid, spiritualCommand });
    }
  }
  return buses;
}

export interface EnemyDebuffConfig {
  game?: GameId;
  treeVersion?: string;
  shockValue?: number;
  enemyShocked?: boolean;
  scorchValue?: number;
  brittleValue?: number;
  witheredStacks?: number;
  festeringWoundsStacks?: number;
  enemyIntimidated?: boolean;
  enemyUnnerved?: boolean;
  enemyFireExposure?: boolean;
  enemyColdExposure?: boolean;
  enemyLightningExposure?: boolean;
  /** Base exposure penalty magnitude (default 10 in PoE 1, 30 in PoE 2). */
  baseExposurePct?: number;
  /** Extra exposure magnitude (e.g. Elementalist Mastermind of Discord +25). */
  extraExposurePct?: number;
  enemyCoveredInAsh?: boolean;
  enemyCoveredInFrost?: boolean;
  enemyCrushed?: boolean;
}

/** Injects standardized combat debuffs into `enemyDb`. */
export function applyEnemyDebuffsToEnemyDb(enemyDb: ModDB, cfg: EnemyDebuffConfig): void {
  const game = cfg.game ?? 'poe1';
  if (cfg.enemyShocked && (cfg.shockValue ?? 0) > 0) {
    enemyDb.addMod({
      name: 'DamageTaken',
      type: 'INC',
      value: clamp(cfg.shockValue ?? 0, 0, 100),
      flags: 0,
      keywordFlags: 0,
      source: 'Shock',
    });
  }
  if ((cfg.scorchValue ?? 0) > 0) {
    const pen = -clamp(cfg.scorchValue ?? 0, 0, 30);
    for (const el of ['Fire', 'Cold', 'Lightning'] as const) {
      enemyDb.addMod({ name: `${el}Resist`, type: 'BASE', value: pen, flags: 0, keywordFlags: 0, source: 'Scorch' });
    }
  }
  if ((cfg.brittleValue ?? 0) > 0) {
    enemyDb.addMod({
      name: 'SelfCritChance',
      type: 'BASE',
      value: clamp(cfg.brittleValue ?? 0, 0, 15),
      flags: 0,
      keywordFlags: 0,
      source: 'Brittle',
    });
  }
  if ((cfg.witheredStacks ?? 0) > 0) {
    const maxStacks = game === 'poe2' ? 10 : 15;
    const perStack = game === 'poe2' ? 5 : 6;
    const stacks = clamp(Math.round(cfg.witheredStacks ?? 0), 0, maxStacks);
    enemyDb.addMod({
      name: game === 'poe2' ? 'DamageTakenOverTime' : 'ChaosDamageTaken',
      type: 'INC',
      value: stacks * perStack,
      flags: 0,
      keywordFlags: 0,
      source: `Withered (${stacks})`,
    });
  }
  if (game === 'poe2' && (cfg.festeringWoundsStacks !== undefined ||
      (enemyDb.getEvalContext().multipliers.FesteringWounds ?? 0) > 0)) {
    applyPoe2FesteringWoundsToEnemyDb(enemyDb, cfg.festeringWoundsStacks, cfg.treeVersion);
  }
  if (cfg.enemyIntimidated) {
    enemyDb.setCondition('Intimidated', true);
    enemyDb.addMod({
      name: 'DamageTaken',
      type: 'INC',
      value: 10,
      flags: ModFlag.Attack,
      keywordFlags: 0,
      source: 'Intimidated',
    });
  }
  if (cfg.enemyUnnerved) {
    enemyDb.setCondition('Unnerved', true);
    enemyDb.addMod({
      name: 'DamageTaken',
      type: 'INC',
      value: 10,
      flags: ModFlag.Spell,
      keywordFlags: 0,
      source: 'Unnerved',
    });
  }
  const exposurePenalty = -((cfg.baseExposurePct ?? (game === 'poe2' ? 30 : 10)) + (cfg.extraExposurePct ?? 0));
  if (cfg.enemyFireExposure) {
    enemyDb.addMod({ name: 'FireResist', type: 'BASE', value: exposurePenalty, flags: 0, keywordFlags: 0, source: 'Fire Exposure' });
  }
  if (cfg.enemyColdExposure) {
    enemyDb.addMod({ name: 'ColdResist', type: 'BASE', value: exposurePenalty, flags: 0, keywordFlags: 0, source: 'Cold Exposure' });
  }
  if (cfg.enemyLightningExposure) {
    enemyDb.addMod({ name: 'LightningResist', type: 'BASE', value: exposurePenalty, flags: 0, keywordFlags: 0, source: 'Lightning Exposure' });
  }
  if (cfg.enemyCoveredInAsh) {
    if (game === 'poe2') enemyDb.setCondition('CoveredInAsh', true);
    const name = game === 'poe2' ? 'SelfIgniteChance' : 'FireDamageTaken';
    const sourceId = MECHANIC_SOURCE.coveredInAsh;
    if (!enemyDb.calcStat(name).sources.some(mod => mod.type === 'INC' &&
        (mod.sourceId === undefined ? mod.source === 'Covered in Ash' : mod.sourceId === sourceId))) {
      enemyDb.addMod({ name, type: 'INC', value: game === 'poe2' ? 100 : 20, flags: 0, keywordFlags: 0,
        source: 'Covered in Ash', sourceId });
    }
  }
  if (cfg.enemyCoveredInFrost) {
    enemyDb.addMod({ name: 'ColdDamageTaken', type: 'INC', value: 20, flags: 0, keywordFlags: 0, source: 'Covered in Frost' });
  }
  if (cfg.enemyCrushed) {
    enemyDb.addMod({ name: 'PhysicalDamageTaken', type: 'INC', value: 15, flags: 0, keywordFlags: 0, source: 'Crushed' });
  }
}

export interface InjectCompiledGemModsOptions {
  sourceId?: string;
  game?: GameId;
  /** Optional effect scaling multiplier (e.g. `1 + auraEffectPct / 100` or `1 + curseEffectPct / 100`). */
  effectMultiplier?: number;
  /** Whether to scale `MORE` modifiers with `effectMultiplier` (true for Auras, false for Curses). */
  scaleMore?: boolean;
}

/**
 * Directly injects `SkillStatMap`-compiled `cmods` into the three actor ModDBs
 * (`skillDb`, `enemyDb`, `minionDb`) without any regex parsing.
 */
export function expandCanonicalCompiledMod(mod: Mod, target?: ActorTarget): Mod[] {
  // Normalize PoB compiled `ModFlag.MeleeHit` ailment mods (compiled as `ModFlag.Melee | ModFlag.Hit` + ailment scope,
  // e.g. Melee Physical Damage f=36 k=Bleed|Poison, Fortify f=292) so they apply strictly to Melee ailments and never double-dip hits.
  let normalizedMod = mod;
  const dotTypeKwMask =
    KeywordFlag.Physical |
    KeywordFlag.Fire |
    KeywordFlag.Cold |
    KeywordFlag.Lightning |
    KeywordFlag.Chaos;
  if ((normalizedMod.flags & ModFlag.Dot) !== 0 && (normalizedMod.keywordFlags & dotTypeKwMask) !== 0) {
    let kw = normalizedMod.keywordFlags & ~dotTypeKwMask;
    if ((normalizedMod.keywordFlags & KeywordFlag.Physical) !== 0) kw |= KeywordFlag.PhysicalDot;
    if ((normalizedMod.keywordFlags & KeywordFlag.Fire) !== 0) kw |= KeywordFlag.FireDot;
    if ((normalizedMod.keywordFlags & KeywordFlag.Cold) !== 0) kw |= KeywordFlag.ColdDot;
    if ((normalizedMod.keywordFlags & KeywordFlag.Lightning) !== 0) kw |= KeywordFlag.LightningDot;
    if ((normalizedMod.keywordFlags & KeywordFlag.Chaos) !== 0) kw |= KeywordFlag.ChaosDot;
    normalizedMod = { ...normalizedMod, keywordFlags: kw };
  }
  if (
    target !== 'enemy' &&
    (normalizedMod.flags & (ModFlag.Melee | ModFlag.Hit)) === (ModFlag.Melee | ModFlag.Hit) &&
    ((normalizedMod.flags & ModFlag.Ailment) !== 0 || (normalizedMod.keywordFlags & DAMAGING_AILMENT_KW_MASK) !== 0)
  ) {
    normalizedMod = normalizeAilmentScopedMod(normalizedMod);
  }

  const expandName = (m: Mod): Mod[] => {
    // Skill conversion/gain modifiers must remain distinct: PoE 1 gives skill
    // conversion priority, and PoE 2 composes it with one later global pass.
    if (m.name === 'CannotMultiplePoison' && m.type === 'FLAG' && m.value === true) {
      return [m, { ...m, name: 'CannotPoisonAlreadyPoisoned' }];
    }
    if (target !== 'enemy') {
      if (m.name === 'EnemyIgniteChance') return [{ ...m, name: 'IgniteChance' }];
      if (m.name === 'EnemyBleedChance') return [{ ...m, name: 'BleedChance' }];
      if (m.name === 'EnemyPoisonChance') return [{ ...m, name: 'PoisonChance' }];
      if (m.name === 'EnemyFreezeChance') return [{ ...m, name: 'FreezeChance' }];
      if (m.name === 'EnemyShockChance') return [{ ...m, name: 'ShockChance' }];
    }
    if (target !== 'enemy' && m.name === 'ElementalResist') {
      return [
        { ...m, name: 'FireResist' },
        { ...m, name: 'ColdResist' },
        { ...m, name: 'LightningResist' },
      ];
    }
    if (target !== 'enemy' && m.name === 'ElementalResistMax') {
      return [
        { ...m, name: 'FireResistMax' },
        { ...m, name: 'ColdResistMax' },
        { ...m, name: 'LightningResistMax' },
      ];
    }
    if (m.name === 'AllAttributes') {
      return [
        { ...m, name: 'Str' },
        { ...m, name: 'Dex' },
        { ...m, name: 'Int' },
      ];
    }
    if (target !== 'enemy' && m.name === 'Defences') {
      return [
        { ...m, name: 'Armour' },
        { ...m, name: 'Evasion' },
        { ...m, name: 'EnergyShield' },
        { ...m, name: 'Ward' },
      ];
    }
    return [m];
  };

  return expandName(normalizedMod).flatMap(splitMultiKeywordMod);
}

export const GEM_QUALITY_SOURCE_SUFFIX_RE = /\s+\(Q\d+(?:\.\d+)?\)$/;

export function serializeModTagsKey(tags: readonly ModTag[] | undefined): string {
  if (!tags || tags.length === 0) return '';
  return JSON.stringify(tags);
}

/**
 * Matches PoB `CalcActiveSkill.lua`: a gem's base level stat and quality stat for the
 * identical stat bucket (`MORE` modifier with identical name/flags/keywordFlags/condition/tags
 * from `"Skill: X"` and `"Skill: X (Q...)"` or `"Support: X"` and `"Support: X (Q...)"`)
 * sum additively into one `MORE` modifier rather than multiplying separately (e.g.
 * `Lacerate of Haemorrhage` 138% + Q50 100% = 238% more Ailment Damage, not 2.38 × 2.00;
 * `Boneshatter of Complex Trauma` 15% + Q20 5% = 20% more Damage per Trauma).
 */
export function coalesceSameGemQualityMoreMod(targetDb: ModDB, mod: Mod): boolean {
  // Raw gem quality MORE values from `Math.trunc(qm.value * effectiveQuality)` are exact integers;
  // non-integer values (e.g. `((100 + base + v) / (100 + base) - 1) * 100` from engine.ts) have
  // ALREADY been converted into exact relative multipliers and must multiply, never re-sum.
  if (mod.type !== 'MORE' || typeof mod.value !== 'number' || !Number.isInteger(mod.value)) return false;
  const modSrc = mod.source ?? '';
  if (!modSrc) return false;
  const baseSrc = modSrc.replace(GEM_QUALITY_SOURCE_SUFFIX_RE, '');
  const modIsQuality = baseSrc !== modSrc;
  const modTagsKey = serializeModTagsKey(mod.tags);
  const modCond = mod.condition ?? '';

  for (const [key, bucket] of targetDb.entriesByPrefix(mod.name)) {
    if (key !== mod.name) continue;
    for (let i = 0; i < bucket.length; i++) {
      const existing = bucket[i]!;
      if (existing.type !== 'MORE' || typeof existing.value !== 'number' || !Number.isInteger(existing.value)) continue;
      if (existing.sourceId !== mod.sourceId) continue;
      if (existing.flags !== mod.flags || existing.keywordFlags !== mod.keywordFlags) continue;
      if ((existing.condition ?? '') !== modCond) continue;
      const existingSrc = existing.source ?? '';
      const existingBaseSrc = existingSrc.replace(GEM_QUALITY_SOURCE_SUFFIX_RE, '');
      if (mod.sourceId === undefined && existingBaseSrc !== baseSrc) continue;
      const existingIsQuality = existingBaseSrc !== existingSrc;
      if (existingIsQuality === modIsQuality) continue;
      if (serializeModTagsKey(existing.tags) !== modTagsKey) continue;
      // Clone-safe replacement so cloned ModDBs never alias mutated Mod objects
      bucket[i] = {
        ...existing,
        value: existing.value + mod.value,
        source: baseSrc,
      };
      return true;
    }
  }
  return false;
}

export function isReaperMinionPenalty(mod: CompiledGemMod): boolean {
  return mod.target === 'minion' && mod.type === 'MORE' && typeof mod.value === 'number' && mod.value < 0 &&
    (mod.name === 'Life' || mod.name === 'Damage') &&
    Boolean(mod.tags?.some(tag =>
      (tag.type === 'SkillName' && tag.skillName === 'Summon Reaper' && tag.neg === true) ||
      (tag.type === 'Condition' && tag.var === 'SkillName:Summon Reaper')));
}

export function injectCompiledGemMods(
  skillDb: ModDB,
  enemyDb: ModDB,
  minionDb: ModDB,
  compiledMods: readonly (CompiledGemMod & { sourceId?: string; grantLineKey?: string })[],
  source: string,
  opts: InjectCompiledGemModsOptions = {},
): { playerCount: number; enemyCount: number; minionCount: number } {
  const buses: ActorModBuses = { playerDb: skillDb, enemyDb, minionDb };
  const mult = opts.effectMultiplier ?? 1;
  const scaleMore = opts.scaleMore ?? false;

  let playerCount = 0;
  let enemyCount = 0;
  let minionCount = 0;

  for (const cm of compiledMods) {
    // Momentum's global movement buff may already have been published during
    // reservation. Its attack-speed modifier still belongs to the linked skill.
    if (opts.game === 'poe1' && opts.sourceId && cm.target === 'player' &&
        cm.tags?.some(tag => tag.type === 'Multiplier' && tag.var === 'MomentumStacksRemoved') &&
        skillDb.entriesByPrefix(cm.name).some(([key, mods]) =>
          key === cm.name && mods.some(mod => mod.sourceId === opts.sourceId))) continue;
    // Reservation already combines Conflux level and quality and divides the average by three.
    // The compact gem omits the inverted multiplier flag, so replaying it would multiply twice.
    if (opts.game === 'poe2' && opts.effectMultiplier !== undefined && cm.target === 'player' && cm.type === 'MORE' &&
        cm.tags?.some(tag => tag.type === 'Multiplier' && /^ElementalConflux(?:Fire|Cold|Lightning)Effect$/.test(tag.var))) continue;
    let val = cm.value;
    if (
      mult !== 1 &&
      typeof val === 'number' &&
      (cm.type === 'BASE' || cm.type === 'INC' || (scaleMore && cm.type === 'MORE'))
    ) {
      const hasMultiplierTag = cm.tags?.some(tag =>
        tag.type === 'Multiplier' || tag.type === 'PercentStat' ||
        (tag.type === 'Condition' && tag.var.startsWith('PercentStat:')));
      val =
        Number.isInteger(val) && !hasMultiplierTag
          ? Math.trunc(val * mult + Math.sign(val) * 1e-9)
          : Math.trunc(val * mult * 100 + Math.sign(val) * 1e-7) / 100;
    }

    const isUnconditionalPlayerMod =
      (!cm.tags || cm.tags.length === 0) &&
      !cm.condition &&
      cm.target !== 'enemy' &&
      cm.target !== 'minion';
    if (isUnconditionalPlayerMod && cm.name.startsWith('Condition:') && cm.type === 'FLAG' && val === true) {
      skillDb.setCondition(cm.name.slice('Condition:'.length), true);
    } else if (isUnconditionalPlayerMod && cm.name !== 'Multiplier:IntensityLimit' &&
        cm.name !== 'Multiplier:DemonFlameMaximum' && cm.name.startsWith('Multiplier:') && cm.type === 'BASE' && typeof val === 'number') {
      const multKey = cm.name.slice('Multiplier:'.length);
      skillDb.setMultiplier(multKey, val);
      if (multKey === 'WindDancerStacksLimit') {
        skillDb.setMultiplier('WindDancerStage', val);
        skillDb.setMultiplier('WindDancerStages', val);
      }
    }

    let tags = isReaperMinionPenalty(cm)
      ? cm.tags?.map(tag => tag.type === 'Condition' && tag.var === 'SkillName:Summon Reaper'
        ? { type: 'SkillName' as const, skillName: 'Summon Reaper', includeTransfigured: true, neg: true }
        : tag)
      : cm.tags;
    // Restore actor and scaling metadata omitted by legacy compact PoE 1 gems.
    if (opts.game === 'poe1' && tags?.some(tag =>
      (tag.type === 'Condition' && tag.var === 'EnemyInFrostGlobe') ||
      (tag.type === 'Multiplier' && tag.var === 'CritRecently' && cm.target === 'minion'))) {
      tags = tags.map(tag => {
        if (tag.type === 'Condition' && tag.var === 'EnemyInFrostGlobe') {
          return { ...tag, type: 'ActorCondition' as const, actor: 'enemy' };
        }
        if (tag.type === 'Multiplier' && tag.var === 'CritRecently' && cm.target === 'minion') {
          return { ...tag, limitTotal: true };
        }
        return tag;
      });
    }
    // Reservation owns the fully scaled Black Cane buff, including the
    // combined limit from support and triggered phantasms.
    if (opts.game === 'poe1' && cm.tags?.some(t => t.type === 'Condition' && t.var === 'PhantasmalMight') &&
        (cm.name === 'PhysicalMin' || cm.name === 'PhysicalMax')) continue;
    const sourceId = cm.sourceId ?? opts.sourceId;
    const baseMod: Mod = {
      ...(sourceId ? { sourceId, actor: cm.target ?? 'player', grantLineKey: cm.grantLineKey ?? grantLineKey(cm) } : {}),
      name: cm.name,
      type: cm.type,
      value: val,
      flags: cm.flags ?? 0,
      keywordFlags: cm.keywordFlags ?? 0,
      source: cm.source ?? source,
      ...(cm.condition ? { condition: cm.condition } : {}),
      ...(tags?.length ? { tags } : {}),
    };

    for (const mod of expandCanonicalCompiledMod(baseMod, cm.target)) {
      if (
        mod.type === 'MORE' &&
        cm.target !== 'enemy' &&
        cm.target !== 'minion' &&
        coalesceSameGemQualityMoreMod(skillDb, mod)
      ) {
        playerCount++;
        continue;
      }
      const dest = routeModToActorBuses(buses, mod, { target: cm.target, game: opts.game });
      if (dest === 'player') playerCount++;
      else if (dest === 'enemy') enemyCount++;
      else minionCount++;
    }
  }

  return { playerCount, enemyCount, minionCount };
}

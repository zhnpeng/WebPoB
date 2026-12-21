/** Shared actor, skill and minion contracts plus numeric primitives. */
import {
  type DamageRange,
  type DamageType,
  type GemDefinition,
  type ModCondition,
  type ModTag,
  type ModType,
} from '@webpob/core';

export type ActorTarget = 'skill' | 'player' | 'enemy' | 'minion' | 'parent';

/**
 * Pre-compiled modifier produced directly from PoB's `SkillStatMap` / `baseMods`
 * so skill & support runtime injection bypasses English regex parsing completely.
 */
export interface CompiledGemMod {
  name: string;
  type: ModType;
  value: number | boolean | string;
  flags?: number;
  keywordFlags?: number;
  /** Target actor bus (defaults to `'player'` / skill DB). */
  target?: ActorTarget;
  /** PoB `ModTag` predicates/scalers (`Condition`, `Multiplier`, `PerStat`, `SkillType`, `SocketedIn`). */
  tags?: ModTag[];
  /** Optional legacy condition descriptor. */
  condition?: ModCondition;
  /** Optional explicit source attribution override. */
  source?: string;
}

/**
 * Structured PoB `skillData` payload for ailment durations, single-poison overrides,
 * spell/ground DoTs, triggers, and cooldowns.
 */
export interface SkillDataMap {
  /** Base non-ailment DoT DPS per second by damage type (matching PoB `skillData.<Type>Dot`). */
  PhysicalDot?: number;
  FireDot?: number;
  ColdDot?: number;
  LightningDot?: number;
  ChaosDot?: number;
  /** Alternative map form for base non-ailment DoT DPS per second. */
  dotDamageByType?: Partial<Record<DamageType, number>>;
  /** Whether Spell Damage modifiers apply to this skill's non-ailment DoT (e.g. Essence Drain, Vortex, Exsanguinate). */
  spellDmgAppliesToDot?: boolean;
  /** Whether Area Damage modifiers apply to this skill's non-ailment DoT. */
  dotIsArea?: boolean;
  /** Whether Projectile Damage modifiers apply to this skill's non-ailment DoT (e.g. Toxic Rain, Caustic Arrow). */
  dotIsProjectile?: boolean;
  /** Whether the skill's non-ailment DoT stacks across casts/hits (e.g. Toxic Rain pods, Blight, Exsanguinate). */
  dotCanStack?: boolean;
  /** Maximum active stacks for stacking non-ailment DoTs. */
  dotMaxStacks?: number;
  /** Base duration in seconds for non-ailment DoTs (e.g. Toxic Rain pod duration). */
  dotBaseDuration?: number;
  /** Overlapping hits/pods per skill use for stacking non-ailment DoTs. */
  dotHitsPerUse?: number;
  /** Upstream PoB2 `baseFlags.fakeHit`: hit damage feeds ailments only; AverageHit and HitDPS are 0. */
  fakeHit?: boolean;
  /** Base Poison duration in seconds (default 2.0; e.g. Viper Strike = 4.0). */
  poisonDuration?: number;
  /** Base Bleeding duration in seconds (default 5.0). */
  bleedDuration?: number;
  /** Base Ignite duration in seconds (default 4.0). */
  igniteDuration?: number;
  /** Whether generic Skill Effect `Duration` mods scale this skill's Poison duration (true when skill has Duration tag). */
  durationAppliesToPoison?: boolean;
  /** Single-poison cap flag (e.g. `Viper Strike of the Mamba`: cannot poison already-poisoned enemies). */
  cannotPoisonAlreadyPoisoned?: boolean;
  /** Explicit hard cap on poison stacks for this skill. */
  maxPoisonStacks?: number;
  /** Base trigger cooldown in seconds (e.g. 0.15 for Cast On Critical Strike). */
  cooldown?: number;
  /** Extra opaque PoB `skillData` keys. */
  [key: string]: unknown;
}

/**
 * Extended Lv.20 (or `baseLevel`) Minion combat profile supporting both PoE 1
 * (SRS, Raise Zombie, Summon Skeletons, Spectres) and PoE 2 persistent skeletal minions.
 */
export interface MinionBaseProfile {
  /** Spectre/Beast profiles use hostile base damage, then the allied damage fixup. */
  poe2MonsterDamage?: boolean;
  cooldown?: number;
  physicalMin: number;
  physicalMax: number;
  /** Optional elemental/chaos base damages (e.g. PoE 2 Skeletal Arsonist Fire, Frost Mage Cold). */
  elementalDamage?: Partial<Record<'Fire' | 'Cold' | 'Lightning' | 'Chaos', [number, number]>>;
  /** Optional full damage map (compatible with `GemDefinition.baseDamage`). */
  baseDamage?: Partial<Record<DamageType, [number, number]>>;
  attacksPerSecond: number;
  /** Optional base cast time in seconds for spell-casting minions. */
  castTime?: number;
  /** Whether the minion's primary damage skill is a Spell instead of an Attack. */
  isSpell?: boolean;
  /** Minion combat ModFlags (defaults to `Attack | Hit | Melee` for attackers, `Spell | Hit` for casters). */
  modFlags?: number;
  /** Minion combat KeywordFlags. */
  keywordFlags?: number;
  /** Added damage effectiveness percentage (default 100). */
  damageEffectivenessPct?: number;
  /** Base critical strike chance percentage (e.g. 5). */
  critChance: number;
  /** Base critical strike multiplier percentage (PoE 1 default 130, PoE 2 e.g. 130 or 200). */
  critMultiplier: number;
  /** Optional inherent more attack speed % (e.g. PoE 1 SRS 40%). */
  moreAttackSpeedPct?: number;
  /** Player stat name contributing additional active minions (e.g. `'ActiveZombieLimit'`, `'ActiveRagingSpiritLimit'`). */
  limitStat?: string;
  /** Base maximum active minions (e.g. 20 for SRS, 3 for Raise Zombie). */
  baseLimit?: number;
  /** PoE 2 Spirit reserved per persistent minion (e.g. 39 for Skeletal Arsonist). */
  spiritPerMinion?: number;
  /** Optional PoB SkillTypes for minion skills (used by support RPN matching). */
  minionSkillTypes?: readonly string[];
  /** Optional inherent minion damage conversions (e.g. `{ PhysicalToFire: 100 }` for SRS). */
  conversions?: Partial<Record<`${DamageType}To${DamageType}`, number>>;
  /** Reference gem level for the base damage values (defaults to 20). */
  baseLevel?: number;
}

/**
 * Forward-compatible runtime skill/support gem descriptor.
 * Structurally accepts any `@webpob/core` `GemDefinition` as-is while unlocking
 * PoB RPN `SkillType` matching, `CompiledGemMod` (`cmods`), and `skillData`.
 */
export interface SkillGemDef
  extends Omit<
    GemDefinition,
    | 'minionBase'
    | 'levelScaling'
    | 'skillTypes'
    | 'minionSkillTypes'
    | 'requireSkillTypes'
    | 'excludeSkillTypes'
    | 'addSkillTypes'
    | 'additionalSkillTypeSets'
    | 'compiledMods'
    | 'qualityCompiledMods'
    | 'skillData'
  > {
  minionBase?: MinionBaseProfile;
  /** Official PoB active `SkillType` list (e.g. `['Spell', 'Damage', 'Hit', 'Totemable', 'Triggerable']`). */
  skillTypes?: readonly string[];
  /** Official PoB minion `SkillType` list. */
  minionSkillTypes?: readonly string[];
  /** Official PoB support RPN required `SkillType` expression. */
  requireSkillTypes?: readonly string[];
  /** Official PoB support RPN excluded `SkillType` expression. */
  excludeSkillTypes?: readonly string[];
  /** Official PoB support `SkillType`s added to the active skill in Pass 1 (e.g. Spell Totem -> `['Totem', 'Duration']`). */
  addSkillTypes?: readonly string[];
  /** When true, support ignores `minionSkillTypes` during RPN matching (e.g. Spell Totem / Trap / Mine / CoC). */
  ignoreMinionTypes?: boolean;
  /** When true, support can only link to socketed skill gems and NOT item-granted skills (e.g. Empower / Enhance / Enlighten). */
  supportGemsOnly?: boolean;
  /** When true, this active granted effect cannot be supported by any support gem. */
  cannotBeSupported?: boolean;
  /** Independent compatibility profiles for multi-effect active gems (logical OR across profiles, never unioned). */
  additionalSkillTypeSets?: ReadonlyArray<{
    id?: string;
    skillTypes: readonly string[];
    minionSkillTypes?: readonly string[];
    cannotBeSupported?: boolean;
  }>;
  /** True if this active skill is granted by an item rather than a socketed gem. */
  fromItem?: boolean;
  /** Pre-compiled `SkillStatMap` modifiers for zero-regex injection. */
  cmods?: readonly CompiledGemMod[];
  compiledMods?: readonly CompiledGemMod[];
  qualityCompiledMods?: readonly CompiledGemMod[];
  /** Structured PoB `skillData` table. */
  skillData?: SkillDataMap;
  /** Optional per-level scaling table (compatible with `GemDefinition['levelScaling']`). */
  levelScaling?: Record<
    number,
    {
      baseDamage?: Partial<Record<DamageType, [number, number]>>;
      attackDamageMultiplierPct?: number;
      damageEffectivenessPct?: number;
      manaCost?: number;
      stats?: string[];
      cmods?: readonly CompiledGemMod[];
      compiledMods?: readonly CompiledGemMod[];
      skillData?: SkillDataMap;
    }
  >;
}

export const POB_SERVER_TICK_SEC = 0.033;
export const POB_MINION_DAMAGE_GROWTH_PER_LEVEL = 1.095;

export const DMG_BIT: Record<DamageType, number> = {
  Physical: 1,
  Lightning: 2,
  Cold: 4,
  Fire: 8,
  Chaos: 16,
};
export const ELE_MASK = DMG_BIT.Lightning | DMG_BIT.Cold | DMG_BIT.Fire;

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export function emptyDamageRanges(): Record<DamageType, DamageRange> {
  return {
    Physical: { min: 0, max: 0, average: 0 },
    Lightning: { min: 0, max: 0, average: 0 },
    Cold: { min: 0, max: 0, average: 0 },
    Fire: { min: 0, max: 0, average: 0 },
    Chaos: { min: 0, max: 0, average: 0 },
  };
}

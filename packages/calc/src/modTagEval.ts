import { getBaseWeaponSlotName, type Mod, type ModTag } from '@webpob/core';

/**
 * Evaluation context for Path of Building-style `ModTag`s (`Condition`, `Multiplier`, `PerStat`,
 * `SkillType`, `SocketedIn`).
 */
export interface ModEvalContext {
  conditions: Record<string, boolean>;
  multipliers: Record<string, number>;
  stats: Record<string, number>;
  skillTypes?: Record<string, boolean>;
  socketedIn?: string;
  skillName?: string;
  skillNameAliases?: string[];
  summonSkillName?: string;
  skillId?: string;
  skillPart?: number | string;
  /** Per-projectile event. An ordinary hit carries no return stage. */
  projectileStage?: 'outbound' | 'return';
  slotName?: string;
  slotNumber?: number;
  modFlags?: number;
  keywordFlags?: number;
  baseFlags?: Record<string, boolean>;
  actor?: string;
  actorConditions?: Record<string, Record<string, boolean>>;
  actorStats?: Record<string, Record<string, number>>;
  monsterTags?: readonly string[];
  items?: Record<string, { name?: string; rarity?: string; corrupted?: boolean; shaper?: boolean; elder?: boolean; type?: string; modifierLines?: readonly string[]; explicitLines?: readonly string[] }>;

}

const unsupportedTagTypesSeen = new Set<string>();
export function getUnsupportedTagTypesSeen(): readonly string[] { return [...unsupportedTagTypesSeen].sort(); }
export const SUPPORTED_MOD_TAG_TYPES: ReadonlySet<string> = new Set([
  'Condition', 'Multiplier', 'PerStat', 'SkillType', 'SocketedIn', 'DistanceRamp',
  'MultiplierThreshold', 'StatThreshold', 'Limit', 'PercentStat', 'SkillName', 'SkillId',
  'SkillPart', 'SlotName', 'SlotNumber', 'DisablesItem', 'InSlot', 'ActorCondition', 'ItemCondition', 'ModFlagOr', 'KeywordFlagAnd', 'BaseFlag', 'MonsterTag',
]);

export interface ModTagEvalResult {
  active: boolean;
  scale: number;
  /** Additive offset accumulated from `Multiplier` tags with `base` (PoB: `value = value * mult + base`). */
  offset?: number;
}

export function createEmptyEvalContext(): ModEvalContext {
  return {
    conditions: {},
    multipliers: {},
    stats: {},
  };
}

/**
 * Resolves the effective enemy/projectile distance in PoB units (1m = 10 units).
 * Defaults to `20` (2.0m — official PoB 2 default combat distance).
 */
export function resolveSkillDistance(ctx?: ModEvalContext): number {
  const candidates = [
    ctx?.stats.SkillDistance,
    ctx?.stats.EnemyDistance,
    ctx?.stats.ProjectileDistance,
    ctx?.multipliers.SkillDistance,
    ctx?.multipliers.EnemyDistance,
    ctx?.multipliers.ProjectileDistance,
  ];
  for (const val of candidates) {
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
      return val;
    }
  }
  return 20;
}

/**
 * Evaluates a Path of Building `DistanceRamp` piecewise-linear ramp (`Classes/ModStore.lua:722-738`)
 * at `skillDist` (in PoB units where 1m = 10 units).
 */
export function evaluateDistanceRamp(
  ramp: ReadonlyArray<readonly [number, number]>,
  skillDist: number,
): number {
  if (ramp.length === 0) return 0;
  if (skillDist <= ramp[0]![0]) {
    return ramp[0]![1];
  }
  const last = ramp[ramp.length - 1]!;
  if (skillDist >= last[0]) {
    return last[1];
  }
  for (let i = 0; i < ramp.length - 1; i++) {
    const cur = ramp[i]!;
    const next = ramp[i + 1]!;
    if (skillDist <= next[0]) {
      const span = next[0] - cur[0];
      if (span <= 0) return next[1];
      return cur[1] + ((next[1] - cur[1]) * (skillDist - cur[0])) / span;
    }
  }
  return last[1];
}

function parseEncodedDistanceRamp(spec: string): Array<[number, number]> | null {
  const points: Array<[number, number]> = [];
  for (const seg of spec.split(',')) {
    const parts = seg.trim().split(':');
    if (parts.length !== 2) return null;
    const d = Number(parts[0]);
    const m = Number(parts[1]);
    if (!Number.isFinite(d) || !Number.isFinite(m)) return null;
    points.push([d, m]);
  }
  return points.length >= 2 ? points : null;
}

/**
 * Infers the official PoB 2 `DistanceRamp` points for bare `{ type: 'Condition', var: 'DistanceRamp' }`
 * tags exported in `poe2-gems.json` (`Close Combat I/II`, `Longshot I/II`, `Point Blank`, `Far Shot`).
 */
function inferDistanceRampFromSource(source: string): ReadonlyArray<readonly [number, number]> {
  if (/longshot|far\s*combat/i.test(source)) {
    // PoB 2 sup_dex.lua:2926 SupportFarCombatPlayer / SupportFarCombatPlayerTwo
    return [
      [35, 0],
      [70, 1],
    ];
  }
  if (/far\s*shot/i.test(source)) {
    // PoB CalcOffence.lua:1446 Far Shot
    return [
      [10, -0.2],
      [25, 0],
      [70, 0.6],
    ];
  }
  if (/point\s*blank/i.test(source)) {
    // PoE 2 Point Blank (Tree:41875): full bonus up to 3.5m (35), linearly drops to 0 at 7m (70)
    return [
      [35, 1],
      [70, 0],
    ];
  }
  // Default: PoB 2 sup_dex.lua:1245 SupportCloseCombatPlayer / SupportCloseCombatPlayerTwo
  // At default 2m (20 units): (35 - 20) / (35 - 10) = 0.60 -> 12% MORE (CC I) / 18% MORE (CC II)
  return [
    [10, 1],
    [35, 0],
  ];
}

/**
 * Evaluates all `ModTag` entries attached to a `Mod` against an optional `ModEvalContext`,
 * following Path of Building's `ModStore:EvalMod` semantics:
 * - `Condition` / `SkillType` / `SocketedIn`: gate activation (respecting `neg`).
 * - `DistanceRamp`: linearly scales value by distance (`Classes/ModStore.lua:722-738`).
 * - `Multiplier`: scales by `Math.floor(val + 0.0001)`, clamped by optional `limit`,
 *   and accumulates optional additive `base`.
 * - `PerStat`: scales by `Math.floor(statVal / div + 0.0001)`, clamped by optional `limit`.
 */
function evalSingleConditionVar(varExpr: string, ctx?: ModEvalContext): boolean {
  if (varExpr === 'ReturningProjectile' && !ctx?.conditions.Poe1 && !ctx?.skillId?.startsWith('poe1_')) {
    return ctx?.projectileStage === 'return';
  }
  if (varExpr.startsWith('EnemyDistanceGt:')) {
    const thresh = Number(varExpr.slice('EnemyDistanceGt:'.length));
    if (ctx?.conditions[varExpr]) return true;
    const metres = thresh / 10;
    if (Number.isInteger(metres) && ctx?.conditions[`NoEnemiesWithin${metres}m`]) return true;
    return Number.isFinite(thresh) && resolveSkillDistance(ctx) > thresh;
  }
  if (varExpr.startsWith('EnemyDistanceGe:')) {
    const thresh = Number(varExpr.slice('EnemyDistanceGe:'.length));
    if (ctx?.conditions[varExpr]) return true;
    return Number.isFinite(thresh) && resolveSkillDistance(ctx) >= thresh;
  }
  if (varExpr.startsWith('EnemyDistanceLe:')) {
    const thresh = Number(varExpr.slice('EnemyDistanceLe:'.length));
    if (ctx?.conditions[varExpr]) return true;
    return Number.isFinite(thresh) && resolveSkillDistance(ctx) <= thresh;
  }
  if (varExpr.startsWith('EnemyDistanceLt:')) {
    const thresh = Number(varExpr.slice('EnemyDistanceLt:'.length));
    if (ctx?.conditions[varExpr]) return true;
    return Number.isFinite(thresh) && resolveSkillDistance(ctx) < thresh;
  }
  if (!ctx) return false;
  if (varExpr.startsWith('SkillName:')) {
    const wanted = varExpr.slice('SkillName:'.length).trim();
    return [ctx.skillName, ctx.summonSkillName, ...(ctx.skillNameAliases ?? [])]
      .some(name => matchesSkillName(name, wanted, true));
  }
  if (varExpr.startsWith('SkillId:')) {
    return ctx.skillId?.toLowerCase() === varExpr.slice('SkillId:'.length).trim().toLowerCase();
  }
  if (varExpr === 'EnemyFireExposure' && ctx.conditions.CanApplyFireExposure === false) return false;
  if (varExpr === 'EnemyColdExposure' && ctx.conditions.CanApplyColdExposure === false) return false;
  if (varExpr === 'EnemyLightningExposure' && ctx.conditions.CanApplyLightningExposure === false) {
    return false;
  }
  // An explicit rare/unique count is authoritative, even if a generic nearby
  // enemy condition was set earlier. In particular, preserve an explicit zero.
  if (varExpr === 'AtMostOneNearbyRareOrUniqueEnemy' && ctx.multipliers.NearbyRareOrUniqueEnemies !== undefined) {
    return ctx.multipliers.NearbyRareOrUniqueEnemies <= 1;
  }
  if (ctx.conditions[varExpr]) return true;
  if (varExpr.startsWith('AffectedBy')) {
    const rest = varExpr.slice('AffectedBy'.length);
    if (rest.includes('Of')) {
      const alt = `AffectedBy${rest.replace(/Of/g, 'of')}`;
      if (ctx.conditions[alt]) return true;
    } else if (rest.includes('of')) {
      const alt = `AffectedBy${rest.replace(/of/g, 'Of')}`;
      if (ctx.conditions[alt]) return true;
    }
  }
  if (varExpr === 'EnemyExposure') {
    const fireExp =
      ctx.conditions.CanApplyFireExposure !== false &&
      Boolean(ctx.conditions.EnemyFireExposure || ctx.conditions.FireExposure);
    const coldExp =
      ctx.conditions.CanApplyColdExposure !== false &&
      Boolean(ctx.conditions.EnemyColdExposure || ctx.conditions.ColdExposure);
    const lightExp =
      ctx.conditions.CanApplyLightningExposure !== false &&
      Boolean(ctx.conditions.EnemyLightningExposure || ctx.conditions.LightningExposure);
    return fireExp || coldExp || lightExp;
  }
  if (varExpr === 'EnemyFireExposure') {
    if (ctx.conditions.CanApplyFireExposure === false) return false;
    return Boolean(ctx.conditions.FireExposure);
  }
  if (varExpr === 'EnemyColdExposure') {
    if (ctx.conditions.CanApplyColdExposure === false) return false;
    return Boolean(ctx.conditions.ColdExposure);
  }
  if (varExpr === 'EnemyLightningExposure') {
    if (ctx.conditions.CanApplyLightningExposure === false) return false;
    return Boolean(ctx.conditions.LightningExposure);
  }
  if (varExpr === 'EnemyAffectedByElementalAilment') {
    return Boolean(
      ctx.conditions.EnemyShocked ||
        ctx.conditions.EnemyChilled ||
        ctx.conditions.EnemyFrozen ||
        ctx.conditions.EnemyIgnited ||
        ctx.conditions.EnemyScorched ||
        ctx.conditions.EnemyBrittle ||
        ctx.conditions.EnemySapped ||
        (ctx.multipliers.EnemyElementalAilmentCount ?? 0) > 0,
    );
  }
  if (varExpr === 'EnemyAffectedByAilment') {
    return Boolean(
      ctx.conditions.EnemyAffectedByElementalAilment ||
        ctx.conditions.EnemyShocked ||
        ctx.conditions.EnemyChilled ||
        ctx.conditions.EnemyFrozen ||
        ctx.conditions.EnemyIgnited ||
        ctx.conditions.EnemyScorched ||
        ctx.conditions.EnemyBrittle ||
        ctx.conditions.EnemySapped ||
        ctx.conditions.EnemyBleeding ||
        ctx.conditions.EnemyPoisoned ||
        (ctx.multipliers.EnemyElementalAilmentCount ?? 0) > 0 ||
        (ctx.multipliers.EnemyAilmentCount ?? 0) > 0,
    );
  }
  if (varExpr === 'EnemyChilled') {
    return Boolean(ctx.conditions.EnemyFrozen || ctx.conditions.Frozen);
  }
  if (varExpr === 'Chilled') {
    return Boolean(ctx.conditions.Frozen);
  }
  if (varExpr === 'Unarmed') {
    return Boolean(ctx.conditions.IsUnarmed);
  }
  if (varExpr === 'Shapeshifted') {
    if (ctx.conditions.ShapeshiftToHuman || ctx.conditions.ShapeshiftedToHumanRecently) {
      return false;
    }
    return Boolean(
      ctx.conditions.ShapeshiftedToAnimalRecently || ctx.conditions.ShapeshiftToAnimal,
    );
  }
  if (varExpr === 'TwisterLightning') {
    return Boolean(ctx.conditions.twisterLightning);
  }
  if (varExpr === 'TwisterCold') {
    return Boolean(ctx.conditions.twisterCold);
  }
  if (varExpr === 'TwisterFire') {
    return Boolean(ctx.conditions.twisterFire);
  }
  if (varExpr === 'AtMostOneNearbyRareOrUniqueEnemy') {
    const nearbyRareUnique = ctx.multipliers.NearbyRareOrUniqueEnemies;
    return nearbyRareUnique !== undefined && nearbyRareUnique <= 1;
  }
  if (varExpr === 'ConsumedElementalInfusionRecently') {
    return Boolean(ctx.conditions.InfusionConsumedRecently);
  }
  if (varExpr === 'InfusionConsumedRecently') {
    return Boolean(ctx.conditions.ConsumedElementalInfusionRecently);
  }
  if (varExpr === 'HaveTotem') {
    return (
      (ctx.multipliers.SummonedTotem ??
        ctx.multipliers.ActiveTotem ??
        ctx.multipliers.TotemsSummoned ??
        0) > 0
    );
  }
  if (varExpr === 'EnemySlowed') {
    // PoB 2 CalcPerform.lua:847-854: enemy is Slowed if any negative ActionSpeed/MovementSpeed debuff applies
    return Boolean(
      ctx.conditions.Slowed ||
        ctx.conditions.EnemyChilled ||
        ctx.conditions.EnemyFrozen ||
        ctx.conditions.EnemyMaimed ||
        ctx.conditions.EnemyHindered ||
        ctx.conditions.EnemyTemporalChains ||
        (ctx.multipliers.EnemyChillEffect ?? 0) > 0,
    );
  }
  if (varExpr === 'EnemyCursed') {
    return Boolean(
      ctx.conditions.Cursed ||
        (ctx.multipliers.CurseOnEnemy ?? 0) > 0 ||
        (ctx.multipliers.CursesOnEnemy ?? 0) > 0,
    );
  }
  if (varExpr === 'EnemyMarked') {
    return Boolean(ctx.conditions.Marked);
  }
  if (varExpr === 'Marked') {
    return Boolean(ctx.conditions.EnemyMarked);
  }
  if (varExpr === 'EnemyPoisoned') {
    return Boolean(
      ctx.conditions.Poisoned ||
        (ctx.multipliers.PoisonStacks ?? ctx.multipliers.PoisonOnEnemy ?? 0) > 0,
    );
  }
  if (varExpr === 'EnemyArmourBroken') {
    return Boolean(
      ctx.conditions.ArmourBroken ||
        ctx.conditions.ArmourFullyBroken ||
        ctx.conditions.EnemyArmourFullyBroken,
    );
  }
  if (varExpr === 'EnemyElectrocuted') {
    return Boolean(ctx.conditions.Electrocuted);
  }
  if (varExpr === 'Electrocuted') {
    return Boolean(ctx.conditions.EnemyElectrocuted);
  }
  if (varExpr === 'EnemyHasOpenWeakness') {
    return Boolean(ctx.conditions.EnemyOpenWeakness);
  }
  if (varExpr === 'EnemyOpenWeakness') {
    return Boolean(ctx.conditions.EnemyHasOpenWeakness);
  }
  if (varExpr === 'ShapeshiftedToHumanRecently') {
    return Boolean(ctx.conditions.ShapeshiftToHuman);
  }
  if (varExpr === 'ShapeshiftToHuman') {
    return Boolean(ctx.conditions.ShapeshiftedToHumanRecently);
  }
  if (varExpr === 'SpellCostsLife') {
    return (ctx.stats.LifeCost ?? 0) > 0;
  }
  if (varExpr === 'CritInPast8Sec') {
    return Boolean(ctx.conditions.CritRecently || ctx.conditions.SkillCritRecently);
  }
  if (varExpr === 'CritRecently') {
    return Boolean(ctx.conditions.SkillCritRecently);
  }
  if (varExpr === 'EnemyBurning') {
    return Boolean(ctx.conditions.EnemyIgnited || ctx.conditions.EnemyOnBurningGround);
  }
  if (varExpr === 'Burning') {
    return Boolean(ctx.conditions.Ignited);
  }
  if (varExpr === 'OnConsecratedGround') {
    return Boolean(ctx.conditions.ConsecratedGround);
  }
  if (varExpr === 'ConsecratedGround') {
    return Boolean(ctx.conditions.OnConsecratedGround);
  }
  if (varExpr === 'EnergyShieldRechargeStartedRecently') {
    return Boolean(ctx.conditions.EnergyShieldRechargePastTwoSec);
  }
  if (varExpr === 'EnergyShieldRechargePastTwoSec') {
    return Boolean(ctx.conditions.EnergyShieldRechargeStartedRecently);
  }
  if (varExpr === 'HaveEnergyShield') {
    return Boolean(ctx.conditions.FullEnergyShield);
  }
  if (varExpr === 'HaveUnbrokenWard') {
    return Boolean(ctx.conditions.UnbrokenWard);
  }
  if (varExpr === 'UnbrokenWard') {
    return Boolean(ctx.conditions.HaveUnbrokenWard);
  }
  if (varExpr === 'Crit') {
    return Boolean(ctx.conditions.CriticalStrike);
  }
  if (varExpr === 'CriticalStrike') {
    return Boolean(ctx.conditions.Crit);
  }
  if (varExpr === 'ImpaledEnemyRecently') {
    return Boolean(ctx.conditions.ImpaledRecently);
  }
  if (varExpr === 'ImpaledRecently') {
    return Boolean(ctx.conditions.ImpaledEnemyRecently);
  }
  if (varExpr === 'EnemyImpaled') {
    return (ctx.multipliers.EnemyImpaleStacks ?? 0) > 0;
  }
  if (varExpr === 'KilledRareOrUniqueRecently') {
    return Boolean(ctx.conditions.KilledUniqueRecently);
  }
  if (varExpr === 'KillRecently') {
    return Boolean(ctx.conditions.KilledRecently);
  }
  if (varExpr === 'KilledRecently') {
    return Boolean(ctx.conditions.KillRecently);
  }
  if (varExpr === 'DetonatedMinesRecently') {
    return (
      (ctx.multipliers.MineDetonatedRecently ?? ctx.multipliers.MinesDetonatedRecently ?? 0) > 0
    );
  }
  if (varExpr === 'Fortified') {
    return Boolean(
      ctx.conditions.HaveFortification ||
        (ctx.multipliers.Fortification ?? ctx.multipliers.FortifyStacks ?? 0) > 0,
    );
  }
  if (varExpr === 'TwoRareOrUniqueNearby') {
    return (ctx.multipliers.NearbyRareOrUniqueEnemies ?? 0) >= 2;
  }
  if (varExpr === 'NonInstantSpellCastInPast8Sec') {
    return Boolean(
      ctx.conditions.NonInstantSpellCastRecently ||
        (ctx.multipliers.NonInstantSpellCastRecently ?? 0) > 0,
    );
  }
  if (varExpr === 'EnemyHeavyStunned') {
    return Boolean(ctx.conditions.HeavyStunned);
  }
  if (varExpr === 'BeenHitRecently') {
    if (ctx.conditions.BeenHitRecently !== undefined) {
      return Boolean(ctx.conditions.BeenHitRecently);
    }
    return Boolean(ctx.conditions.HitRecently || (ctx.multipliers.BeenHitRecently ?? 0) > 0);
  }
  if (varExpr === 'ShockedEnemyRecently') {
    return Boolean(ctx.conditions.EnemyShockedRecently);
  }
  if (varExpr === 'EnemyShockedRecently') {
    return Boolean(ctx.conditions.ShockedEnemyRecently);
  }
  if (varExpr === 'ChilledEnemyRecently') {
    return Boolean(ctx.conditions.EnemyChilledRecently);
  }
  if (varExpr === 'EnemyChilledRecently') {
    return Boolean(ctx.conditions.ChilledEnemyRecently);
  }
  if (varExpr === 'IgnitedEnemyRecently') {
    return Boolean(ctx.conditions.EnemyIgnitedRecently);
  }
  if (varExpr === 'EnemyIgnitedRecently') {
    return Boolean(ctx.conditions.IgnitedEnemyRecently);
  }
  if (varExpr === 'OnFullEnergyShield') {
    return Boolean(ctx.conditions.FullEnergyShield);
  }
  if (varExpr === 'FullEnergyShield') {
    return Boolean(ctx.conditions.OnFullEnergyShield);
  }
  if (varExpr === 'OnLowEnergyShield') {
    return Boolean(ctx.conditions.LowEnergyShield);
  }
  if (varExpr === 'LowEnergyShield') {
    return Boolean(ctx.conditions.OnLowEnergyShield);
  }
  if (varExpr === 'UsingFlask' || varExpr === 'DuringFlaskEffect') {
    return Boolean(ctx.conditions.UsingFlask || ctx.conditions.DuringFlaskEffect || ctx.conditions.FlaskActive);
  }
  if (varExpr === 'ActiveTincture' || varExpr === 'UsingTincture') {
    return Boolean(ctx.conditions.ActiveTincture || ctx.conditions.UsingTincture || ctx.conditions.TinctureActive);
  }
  if (varExpr === 'Focus') {
    return Boolean(ctx.conditions.Focused);
  }
  if (varExpr === 'Focused') {
    return Boolean(ctx.conditions.Focus);
  }
  if (varExpr === 'BrandAttached' || varExpr === 'BrandsAttached') {
    return Boolean(
      ctx.conditions.BrandAttached ||
        ctx.conditions.EnemyHasBrandAttached ||
        (ctx.multipliers.BrandAttached ?? ctx.multipliers.BrandsAttached ?? 0) > 0,
    );
  }
  if (varExpr === 'OnFullLife') {
    return Boolean(ctx.conditions.FullLife);
  }
  if (varExpr === 'FullLife') {
    return Boolean(ctx.conditions.OnFullLife);
  }
  if (varExpr === 'OnLowLife') {
    return Boolean(ctx.conditions.LowLife);
  }
  if (varExpr === 'LowLife') {
    return Boolean(ctx.conditions.OnLowLife);
  }
  if (varExpr === 'EnemyOnFullLife') {
    return Boolean(ctx.conditions.EnemyFullLife);
  }
  if (varExpr === 'EnemyFullLife') {
    return Boolean(ctx.conditions.EnemyOnFullLife);
  }
  if (varExpr === 'EnemyOnLowLife') {
    return Boolean(ctx.conditions.EnemyLowLife);
  }
  if (varExpr === 'EnemyLowLife') {
    return Boolean(ctx.conditions.EnemyOnLowLife);
  }
  if (varExpr === 'AtMaxPowerCharges' || varExpr === 'HaveMaximumPowerCharges') {
    if (ctx.conditions.AtMaxPowerCharges || ctx.conditions.HaveMaximumPowerCharges) return true;
    const cur = resolveMultiplierValue('PowerCharge', ctx);
    const max = ctx.multipliers.PowerChargeMax ?? ctx.multipliers.MaxPowerCharge ??
      ctx.multipliers.PowerChargesMax ?? ctx.stats.PowerChargesMax ?? 0;
    return cur > 0 && max > 0 && cur >= max;
  }
  if (varExpr === 'AtMaxFrenzyCharges' || varExpr === 'HaveMaximumFrenzyCharges') {
    if (ctx.conditions.AtMaxFrenzyCharges || ctx.conditions.HaveMaximumFrenzyCharges) return true;
    const cur = resolveMultiplierValue('FrenzyCharge', ctx);
    const max = ctx.multipliers.FrenzyChargeMax ?? ctx.multipliers.MaxFrenzyCharge ??
      ctx.multipliers.FrenzyChargesMax ?? ctx.stats.FrenzyChargesMax ?? 0;
    return cur > 0 && max > 0 && cur >= max;
  }
  if (varExpr === 'AtMaxEnduranceCharges' || varExpr === 'HaveMaximumEnduranceCharges') {
    if (ctx.conditions.AtMaxEnduranceCharges || ctx.conditions.HaveMaximumEnduranceCharges) return true;
    const cur = resolveMultiplierValue('EnduranceCharge', ctx);
    const max = ctx.multipliers.EnduranceChargeMax ?? ctx.multipliers.MaxEnduranceCharge ??
      ctx.multipliers.EnduranceChargesMax ?? ctx.stats.EnduranceChargesMax ?? 0;
    return cur > 0 && max > 0 && cur >= max;
  }
  if (varExpr === 'AtMaxRage' || varExpr === 'HaveMaximumRage') {
    if (ctx.conditions.AtMaxRage || ctx.conditions.HaveMaximumRage) return true;
    const cur = ctx.multipliers.Rage ?? 0;
    const max = ctx.multipliers.RageMax ?? ctx.multipliers.MaxRage ?? 0;
    return cur > 0 && max > 0 && cur >= max;
  }
  if (varExpr === 'Leeching') {
    return ctx.conditions.Leeching !== false && Boolean(
      ctx.conditions.LeechingLife ||
        ctx.conditions.LeechingEnergyShield ||
        ctx.conditions.LeechingMana,
    );
  }
  if (varExpr === 'InflictedExposureRecently') {
    return evalSingleConditionVar('EnemyExposure', ctx);
  }
  if (varExpr === 'AtCloseRange') {
    const explicitDist =
      ctx.stats.SkillDistance ??
      ctx.stats.EnemyDistance ??
      ctx.stats.ProjectileDistance ??
      ctx.multipliers.SkillDistance ??
      ctx.multipliers.EnemyDistance ??
      ctx.multipliers.ProjectileDistance;
    return typeof explicitDist === 'number' && Number.isFinite(explicitDist) && explicitDist <= 15;
  }
  return false;
}

function resolveMultiplierValue(varName: string, ctx?: ModEvalContext): number {
  if (!ctx) return 0;
  const direct = ctx.multipliers[varName];
  if (direct !== undefined) return direct;
  // The 8-second hazard window must never borrow the 4-second Recently counter.
  if (varName === 'HazardsTriggeredPast8s') return 0;
  if (varName === 'EnemyKilledRecently' || varName === 'KilledRecently') {
    return ctx.multipliers.EnemyKilledRecently ?? ctx.multipliers.KilledRecently ?? 0;
  }
  if (varName === 'enemyDistance') return ctx.stats.enemyDistance ?? resolveSkillDistance(ctx);
  if (varName === 'EnemyPresenceSeconds') return ctx.multipliers.PresenceSeconds ?? 0;
  // Refraction has no minimum Valour until a modifier or configuration supplies one.
  if (varName === 'RefractionMinimumValour') return ctx.stats.RefractionMinimumValour ?? 0;
  if (varName === 'ManaReserved') {
    const { Mana, ManaUnreserved } = ctx.stats;
    return Mana !== undefined && ManaUnreserved !== undefined ? Math.max(0, Mana - ManaUnreserved) : 0;
  }
  if (varName === 'PowerCharge' || varName === 'PowerCharges') {
    return ctx.multipliers.PowerCharge ?? ctx.multipliers.PowerCharges ?? ctx.stats.PowerCharges ?? 0;
  }
  if (varName === 'FrenzyCharge' || varName === 'FrenzyCharges') {
    return ctx.multipliers.FrenzyCharge ?? ctx.multipliers.FrenzyCharges ?? ctx.stats.FrenzyCharges ?? 0;
  }
  if (varName === 'EnduranceCharge' || varName === 'EnduranceCharges') {
    return ctx.multipliers.EnduranceCharge ?? ctx.multipliers.EnduranceCharges ?? ctx.stats.EnduranceCharges ?? 0;
  }
  if (varName === 'InspirationCharge' || varName === 'InspirationCharges') {
    return ctx.multipliers.InspirationCharge ?? ctx.multipliers.InspirationCharges ?? 0;
  }
  if (varName === 'Intensity' || varName === 'IntensityStacks') {
    return ctx.multipliers.Intensity ?? ctx.multipliers.IntensityStacks ?? 0;
  }
  if (varName === 'TraumaStacks' || varName === 'TraumaStack' || varName === 'SustainableTraumaStacks') {
    return (
      ctx.multipliers.TraumaStacks ??
      ctx.multipliers.SustainableTraumaStacks ??
      ctx.multipliers.TraumaStack ??
      0
    );
  }
  if (varName === 'WitheredStack' || varName === 'WitheredStacks') {
    return ctx.multipliers.WitheredStacks ?? ctx.multipliers.WitheredStack ?? 0;
  }
  if (varName === 'VirulenceStack' || varName === 'VirulenceStacks') {
    return ctx.multipliers.VirulenceStacks ?? ctx.multipliers.VirulenceStack ?? 0;
  }
  if (
    varName === 'Fortification' ||
    varName === 'FortificationStacks' ||
    varName === 'RemovableFortification'
  ) {
    return (
      ctx.multipliers.Fortification ??
      ctx.multipliers.FortificationStacks ??
      ctx.multipliers.RemovableFortification ??
      0
    );
  }
  if (varName === 'CurseOnEnemy' || varName === 'CursesOnEnemy' || varName === 'CurseApplied') {
    return ctx.multipliers.CurseOnEnemy ?? ctx.multipliers.CursesOnEnemy ?? ctx.multipliers.CurseApplied ?? 0;
  }
  if (varName === 'ChillEffect' || varName === 'EnemyChillEffect') {
    return ctx.multipliers.ChillEffect ?? ctx.multipliers.EnemyChillEffect ?? 0;
  }
  if (varName === 'Chain') {
    return ctx.multipliers.ChainRemaining ?? ctx.multipliers.ChainMax ?? ctx.stats.ChainRemaining ?? ctx.stats.ChainMax ?? 0;
  }
  if (varName === 'RemovableTotalCharges') {
    return (
      (ctx.multipliers.RemovablePowerCharge ?? 0) +
      (ctx.multipliers.RemovableFrenzyCharge ?? 0) +
      (ctx.multipliers.RemovableEnduranceCharge ?? 0)
    );
  }
  if (varName === 'ActiveTotem' || varName === 'SummonedTotem' || varName === 'TotemsSummoned') {
    return ctx.multipliers.ActiveTotem ?? ctx.multipliers.SummonedTotem ?? ctx.multipliers.TotemsSummoned ?? 0;
  }
  if (varName === 'MineDetonatedRecently' || varName === 'MinesDetonatedRecently') {
    return ctx.multipliers.MineDetonatedRecently ?? ctx.multipliers.MinesDetonatedRecently ?? 0;
  }
  if (
    varName === 'RemoteMineCount' ||
    varName === 'ActiveMineCount' ||
    varName === 'ActiveMines' ||
    varName === 'MinesActive' ||
    varName === 'MinesThrown'
  ) {
    return (
      ctx.multipliers.RemoteMineCount ??
      ctx.multipliers.ActiveMineCount ??
      ctx.multipliers.ActiveMines ??
      ctx.multipliers.MinesActive ??
      ctx.multipliers.MinesThrown ??
      0
    );
  }
  if (varName === 'TrapOrMineCount') {
    return (
      ctx.multipliers.TrapOrMineCount ??
      (ctx.multipliers.ActiveTrapCount ?? ctx.multipliers.ActiveTraps ?? 0) +
        (ctx.multipliers.RemoteMineCount ?? ctx.multipliers.ActiveMineCount ?? ctx.multipliers.ActiveMines ?? 0)
    );
  }
  if (varName === 'NonInstantSpellCastRecently' || varName === 'DifferentSpellsCastRecently') {
    return ctx.multipliers.NonInstantSpellCastRecently ?? ctx.multipliers.DifferentSpellsCastRecently ?? 0;
  }
  if (varName === 'WintertideBrandStage' || varName === 'WintertideBrandStages') {
    return (
      ctx.multipliers.WintertideBrandStage ??
      ctx.multipliers.WintertideBrandStages ??
      ctx.multipliers.WintertideBrandMaxStages ??
      0
    );
  }
  if (varName === 'WintertideBrandMaxStages') {
    return ctx.multipliers.WintertideBrandMaxStages ?? ctx.multipliers.WintertideBrandStage ?? 0;
  }
  if (varName === 'RedSupportGem' || varName === 'RedSupportGems' || varName === 'ConnectedRedSupportGem') {
    return (
      ctx.multipliers.RedSupportGem ??
      ctx.multipliers.RedSupportGems ??
      ctx.multipliers.ConnectedRedSupportGem ??
      ctx.stats.RedSupportGem ??
      0
    );
  }
  if (varName === 'GreenSupportGem' || varName === 'GreenSupportGems' || varName === 'ConnectedGreenSupportGem') {
    return (
      ctx.multipliers.GreenSupportGem ??
      ctx.multipliers.GreenSupportGems ??
      ctx.multipliers.ConnectedGreenSupportGem ??
      ctx.stats.GreenSupportGem ??
      0
    );
  }
  if (varName === 'BlueSupportGem' || varName === 'BlueSupportGems' || varName === 'ConnectedBlueSupportGem') {
    return (
      ctx.multipliers.BlueSupportGem ??
      ctx.multipliers.BlueSupportGems ??
      ctx.multipliers.ConnectedBlueSupportGem ??
      ctx.stats.BlueSupportGem ??
      0
    );
  }
  if (varName === 'SoulEater' || varName === 'SoulEaterStacks' || varName === 'SoulEaterCount') {
    return (
      ctx.multipliers.SoulEater ??
      ctx.multipliers.SoulEaterStacks ??
      ctx.multipliers.SoulEaterCount ??
      ctx.stats.SoulEater ??
      0
    );
  }
  if (varName === 'ImpaleStacks' || varName === 'EnemyImpaleStacks') {
    return ctx.multipliers.ImpaleStacks ?? ctx.multipliers.EnemyImpaleStacks ?? 0;
  }
  if (varName === 'BleedStacks' || varName === 'EnemyBleedStacks' || varName === 'BleedingStacks') {
    return ctx.multipliers.BleedStacks ?? ctx.multipliers.EnemyBleedStacks ?? ctx.multipliers.BleedingStacks ?? 0;
  }
  if (varName === 'Fortify' || varName === 'Fortification' || varName === 'FortifyStacks') {
    return ctx.multipliers.Fortification ?? ctx.multipliers.FortifyStacks ?? ctx.multipliers.Fortify ?? 0;
  }
  if (varName === 'PoisonStacks' || varName === 'PoisonStack' || varName === 'PoisonOnEnemy') {
    return ctx.multipliers.PoisonStacks ?? ctx.multipliers.PoisonOnEnemy ?? ctx.multipliers.PoisonStack ?? 0;
  }
  if (varName === 'EnemyElementalAilmentCount' || varName === 'ElementalHitAilmentOnEnemy') {
    const alt =
      varName === 'EnemyElementalAilmentCount'
        ? ctx.multipliers.ElementalHitAilmentOnEnemy
        : ctx.multipliers.EnemyElementalAilmentCount;
    if (alt !== undefined) return alt;
    return (
      (ctx.conditions.EnemyIgnited ? 1 : 0) +
      (ctx.conditions.EnemyChilled ? 1 : 0) +
      (ctx.conditions.EnemyFrozen ? 1 : 0) +
      (ctx.conditions.EnemyShocked ? 1 : 0) +
      (ctx.conditions.EnemyScorched ? 1 : 0) +
      (ctx.conditions.EnemyBrittle ? 1 : 0) +
      (ctx.conditions.EnemySapped ? 1 : 0)
    );
  }
  return 0;
}

const STAT_ALIASES: Record<string, string> = {
  Strength: 'Str',
  Str: 'Strength',
  Dexterity: 'Dex',
  Dex: 'Dexterity',
  Intelligence: 'Int',
  Int: 'Intelligence',
  ES: 'EnergyShield',
  EnergyShield: 'ES',
  PowerChargesMax: 'PowerChargeMax',
  PowerChargeMax: 'PowerChargesMax',
  FrenzyChargesMax: 'FrenzyChargeMax',
  FrenzyChargeMax: 'FrenzyChargesMax',
  EnduranceChargesMax: 'EnduranceChargeMax',
  EnduranceChargeMax: 'EnduranceChargesMax',
};

function resolveThresholdValue(name: string, ctx: ModEvalContext, preferStat: boolean): number {
  const alias = STAT_ALIASES[name];
  // PoE 2 setup stores divided stacks for per-30 scaling and raw Resonance for thresholds.
  if (!preferStat && name === 'ResonanceCount' && ctx.stats.RawResonanceCount !== undefined) {
    return ctx.stats.RawResonanceCount;
  }
  if (preferStat) {
    if (ctx.stats[name] !== undefined) return ctx.stats[name];
    if (name === 'Chain') return 0;
    if (alias && ctx.stats[alias] !== undefined) return ctx.stats[alias];
    if (ctx.multipliers[name] !== undefined) return ctx.multipliers[name];
    if (alias && ctx.multipliers[alias] !== undefined) return ctx.multipliers[alias];
    return resolveMultiplierValue(name, ctx);
  }
  if (ctx.multipliers[name] !== undefined) return ctx.multipliers[name];
  if (alias && ctx.multipliers[alias] !== undefined) return ctx.multipliers[alias];
  const resolved = resolveMultiplierValue(name, ctx);
  if (resolved !== 0) return resolved;
  if (ctx.stats[name] !== undefined) return ctx.stats[name];
  if (alias && ctx.stats[alias] !== undefined) return ctx.stats[alias];
  return 0;
}

function actorEvalContext(ctx: ModEvalContext | undefined, actor: string | undefined): ModEvalContext | undefined {
  if (!ctx || !actor || actor === 'self') return ctx;
  const stats = ctx.actorStats?.[actor];
  const conditions = ctx.actorConditions?.[actor];
  if (actor === ctx.actor && !stats && !conditions) return ctx;
  return {
    ...ctx,
    conditions: conditions ?? (actor === ctx.actor ? ctx.conditions : {}),
    stats: stats ?? (actor === ctx.actor ? ctx.stats : {}),
    multipliers: actor === ctx.actor ? ctx.multipliers : {},
    actor,
  };
}

function matchesSkillName(actual: string | undefined, wanted: string, includeTransfigured?: boolean): boolean {
  if (actual === undefined) return false;
  const target = wanted.toLowerCase();
  const name = actual.toLowerCase();
  if (name === target) return true;
  if (!includeTransfigured) return false;
  const base = name.replace(/^vaal /, '');
  return base === target || base.startsWith(target + ' of ');
}

function evalConditionVar(varExpr: string, ctx?: ModEvalContext): boolean {
  const encoded = /^(MultiplierThreshold|StatThreshold):([^:]+)(?::([^:|]+))?(?::(upper))?(?:\|(.*))?$/.exec(varExpr);
  if (encoded) {
    if (!ctx) return false;
    if (ctx.conditions[varExpr]) return true;
    const [, prefix, names = '', threshold = '0', bound, alternative] = encoded;
    const value = names.split('|').reduce((sum, name) =>
      sum + resolveThresholdValue(name.trim(), ctx, prefix === 'StatThreshold'), 0);
    const passes = bound === 'upper' ? value <= Number(threshold) : value >= Number(threshold);
    return passes || Boolean(alternative && evalConditionVar(alternative.trim(), ctx));
  }
  if (varExpr.includes('|')) {
    return varExpr.split('|').some((part) => evalConditionVar(part.trim(), ctx));
  }
  return evalSingleConditionVar(varExpr, ctx);
}

function optionalLimit(variable: string | undefined, ctx: ModEvalContext | undefined): number | undefined {
  if (!variable || !ctx) return undefined;
  const value = resolveThresholdValue(variable, ctx, false);
  return value !== 0 || ctx.multipliers[variable] !== undefined || ctx.stats[variable] !== undefined ? value : undefined;
}

export function evaluateModTags(mod: Mod, ctx?: ModEvalContext): ModTagEvalResult {
  const tags = mod.tags;
  if (!tags || tags.length === 0) {
    return { active: true, scale: 1 };
  }

  let scale = 1;
  let offset = 0;

  for (const tag of tags) {
    switch (tag.type) {
      case 'DistanceRamp': {
        const ramp = tag.ramp?.length ? tag.ramp : inferDistanceRampFromSource(mod.source);
        const factor = evaluateDistanceRamp(ramp, resolveSkillDistance(ctx));
        if (factor === 0) return { active: false, scale: 0 };
        scale *= factor;
        offset *= factor;
        break;
      }
      case 'MultiplierThreshold':
      case 'StatThreshold': {
        const preferStat = tag.type === 'StatThreshold';
        const name = preferStat ? tag.stat : tag.var;
        const names = (preferStat ? tag.statList : tag.varList) ?? (name ? [name] : []);
        const actorCtx = actorEvalContext(ctx, tag.actor);
        const value = actorCtx ? names.reduce((sum, variable) =>
          sum + resolveThresholdValue(variable, actorCtx, preferStat), 0) : 0;
        const threshold = tag.thresholdVar && ctx
          ? resolveThresholdValue(tag.thresholdVar, ctx, false)
          : tag.threshold ?? 0;
        const match = tag.upper ? value <= threshold : value >= threshold;
        if (tag.neg ? match : !match) return { active: false, scale: 0 };
        break;
      }
      case 'Condition': {
        if (tag.varList) {
          const match = tag.varList.some(v => evalConditionVar(v, ctx));
          if (tag.neg ? match : !match) return { active: false, scale: 0 };
          break;
        }
        if (tag.var === 'DistanceRamp' || tag.var.startsWith('DistanceRamp:')) {
          const encoded = tag.var.startsWith('DistanceRamp:')
            ? parseEncodedDistanceRamp(tag.var.slice('DistanceRamp:'.length))
            : null;
          const ramp = encoded ?? inferDistanceRampFromSource(mod.source);
          const factor = evaluateDistanceRamp(ramp, resolveSkillDistance(ctx));
          if (factor === 0) {
            return { active: false, scale: 0 };
          }
          scale *= factor;
          if (offset !== 0) offset *= factor;
          break;
        }
        if (tag.var.startsWith('PercentStat:')) {
          const parts = tag.var.split(':');
          const statName = parts[1] ?? '';
          const pctRaw = parts[2] ?? '100';
          const statVal = ctx?.stats[statName] ?? ctx?.multipliers[statName] ?? 0;
          const pctAsNum = Number(pctRaw);
          const pctVal = Number.isFinite(pctAsNum)
            ? pctAsNum
            : (ctx?.multipliers[pctRaw] ?? ctx?.stats[pctRaw] ?? 0);
          // PoB PercentStat encodes percentage points in `mod.value` (e.g. Arcane Cloak
          // `v=10` for 10% of consumed mana, `v=100` for 100% guard limit, with
          // `ArcaneCloakConsumedMana = 0.64`), so `factor = (statVal * pctVal) / 100`.
          const factor = (statVal * pctVal) / 100;
          if (factor <= 0) {
            return { active: false, scale: 0 };
          }
          scale *= factor;
          break;
        }
        let match = evalConditionVar(tag.var, ctx);
        if (tag.neg) match = !match;
        if (!match) {
          return { active: false, scale: 0 };
        }
        break;
      }
      case 'SkillType': {
        const parts = tag.skillTypeList ?? (tag.skillType.includes('|')
          ? tag.skillType.split('|')
          : [tag.skillType]);
        let match = parts.some((part) => {
          const trimmed = part.trim();
          const norm = trimmed.toLowerCase().replace(/[\s_-]+/g, '');
          return Boolean(
            ctx?.skillTypes?.[trimmed] || (norm ? ctx?.skillTypes?.[norm] : false),
          );
        });
        if (tag.neg) match = !match;
        if (!match) {
          return { active: false, scale: 0 };
        }
        break;
      }
      case 'SocketedIn': {
        const rawActual = ctx?.socketedIn ?? ctx?.slotName;
        const actual = rawActual ? getBaseWeaponSlotName(rawActual) : undefined;
        const wanted = tag.slotName ? getBaseWeaponSlotName(tag.slotName) : undefined;
        let match = wanted
          ? actual === wanted
          : Boolean(actual);
        if (tag.neg) match = !match;
        if (!match) {
          return { active: false, scale: 0 };
        }
        break;
      }
      case 'Multiplier': {
        // Some enemy multipliers (e.g. PoisonsConverted) are mirrored into the skill context.
        const actorCtx = tag.actor && ctx?.actorStats?.[tag.actor] ? actorEvalContext(ctx, tag.actor) : undefined;
        const raw = actorCtx
          ? resolveThresholdValue(tag.var, actorCtx, false)
          : resolveMultiplierValue(tag.var, ctx);
        // Compact Rage Vortex omits divVar. Damage and radius use separate gem stats.
        const rageDivisor = tag.var === 'RageSacrificed'
          ? ctx?.multipliers[mod.name === 'AreaOfEffect' ? 'RagePerRadius' : 'RagePerDamage'] : undefined;
        const divisor = tag.div ?? rageDivisor;
        const div = divisor && divisor > 0 ? divisor : 1;
        const scaledRaw = div !== 1 ? raw / div : raw;
        // PoB ModStore.lua:399-402: `noFloor` preserves fractional multipliers; also bridge
        // PoE 1 Focused Channelling (`ChannellingTime = 2.5`, `limit = 60, limitTotal = true`).
        const useNoFloor = tag.noFloor === true || tag.var === 'ChannellingTime';
        let mult = useNoFloor ? scaledRaw : Math.floor(scaledRaw + 0.0001);
        const resolvedLimitVar =
          tag.limitVar && ctx
            ? resolveThresholdValue(tag.limitVar, ctx, false)
            : 0;
        const effLimit =
          tag.limit !== undefined
            ? tag.limit
            : tag.limitVar && resolvedLimitVar !== 0
              ? resolvedLimitVar
              : undefined;
        // Bridge legacy PoE 1/2 cmods whose `limitTotal = true` was not yet exported in gems JSON
        const useLimitTotal =
          tag.limitTotal === true ||
          (tag.limitTotal === undefined &&
            effLimit !== undefined &&
            (tag.var === 'IncisionConsumedRecently' ||
              tag.var === 'SuperchargedSlamStage' ||
              tag.var === 'ChannellingTime'));
        // Negative limit / limitVar paired with a negative mod value (e.g. Controlled Blaze -3% capped at -78%,
        // Inexorable Critical II -10% capped at -50%) is a total-value floor, never a negative stack count cap.
        const isNegTotalLimit =
          tag.limitNegTotal === true ||
          (effLimit !== undefined && effLimit < 0 && typeof mod.value === 'number' && mod.value < 0);
        if (effLimit !== undefined && effLimit >= 0 && !useLimitTotal && !isNegTotalLimit) {
          mult = Math.min(mult, effLimit);
        }
        scale *= mult;
        if (offset !== 0 || tag.base !== undefined) {
          offset = offset * mult + (tag.base ?? 0);
        }
        if (effLimit !== undefined && typeof mod.value === 'number' && mod.value !== 0) {
          const curTotal = mod.value * scale + offset;
          if (useLimitTotal && curTotal > effLimit) {
            scale = effLimit / mod.value;
            offset = 0;
          } else if (isNegTotalLimit && curTotal < effLimit) {
            scale = effLimit / mod.value;
            offset = 0;
          }
        }
        break;
      }
      case 'Limit': {
        const limit = tag.limit ?? optionalLimit(tag.limitVar, ctx);
        if (limit === undefined || typeof mod.value !== 'number') return { active: false, scale: 0 };
        const value = mod.value * scale + offset;
        offset = tag.limitNegTotal ? Math.max(value, limit) : Math.min(value, limit);
        scale = 0;
        break;
      }
      case 'PercentStat': {
        if (typeof mod.value !== 'number') return { active: false, scale: 0 };
        const statCtx = tag.actor && ctx?.actorStats?.[tag.actor] ? actorEvalContext(ctx, tag.actor) : ctx;
        const value = statCtx ? (tag.statList ?? [tag.stat]).reduce((sum, name) =>
          sum + (tag.continuous ? resolveThresholdValue(name, statCtx, true) : statCtx.stats[name] ?? 0), 0) : 0;
        const percent = tag.percent ?? (tag.percentVar && ctx ? resolveThresholdValue(tag.percentVar, ctx, false) : 100);
        let factor = value * percent / 100;
        if (tag.floor) factor = Math.floor(factor);
        const limit = tag.limit ?? optionalLimit(tag.limitVar, ctx);
        if (limit !== undefined && !tag.limitTotal && !tag.limitNegTotal) factor = Math.min(factor, limit);
        if (tag.continuous && factor <= 0) return { active: false, scale: 0 };
        let result = (mod.value * scale + offset) * factor + (tag.base ?? 0);
        if (!tag.continuous) result = Math.ceil(result);
        if (limit !== undefined && tag.limitTotal) result = Math.min(result, limit);
        if (limit !== undefined && tag.limitNegTotal) result = Math.max(result, limit);
        scale = 0;
        offset = result;
        break;
      }
      case 'SkillName': {
        const names = tag.skillNameList ?? (tag.skillName ? [tag.skillName] : []);
        const actualNames = tag.summonSkill
          ? [ctx?.summonSkillName]
          : [ctx?.skillName, ...(tag.includeTransfigured ? [ctx?.summonSkillName] : [])];
        if (tag.includeTransfigured) actualNames.push(...ctx?.skillNameAliases ?? []);
        const match = actualNames.some(name => names.some(wanted => matchesSkillName(name, wanted, tag.includeTransfigured)));
        if (tag.neg ? match : !match) return { active: false, scale: 0 };
        break;
      }
      case 'SkillId': {
        if (!ctx?.skillId) return { active: false, scale: 0 };
        const match = ctx.skillId.toLowerCase() === tag.skillId.toLowerCase();
        if (tag.neg ? match : !match) return { active: false, scale: 0 };
        break;
      }
      case 'SkillPart':
      case 'SlotName': {
        const rawSlot = ctx?.slotName ?? ctx?.socketedIn;
        const actual = tag.type === 'SkillPart' ? ctx?.skillPart : rawSlot && getBaseWeaponSlotName(rawSlot);
        const values =
          tag.type === 'SkillPart'
            ? tag.skillPartList ?? [tag.skillPart]
            : (tag.slotNameList ?? [tag.slotName]).map(v => typeof v === 'string' ? getBaseWeaponSlotName(v) : v);
        if (actual === undefined) return { active: false, scale: 0 };
        const match = values.some(value => value === actual);
        if (tag.neg ? match : !match) return { active: false, scale: 0 };
        break;
      }
      // Target metadata is consumed when deriving the effective equipment view.
      case 'DisablesItem': break;
      case 'SlotNumber': {
        const rawSlot = ctx?.slotName ?? ctx?.socketedIn;
        const normalizedSlot = rawSlot ? getBaseWeaponSlotName(rawSlot) : undefined;
        const inferredNum = normalizedSlot?.match(/ (\d+)$/)?.[1];
        const actualNum =
          ctx?.slotNumber ?? (inferredNum !== undefined ? Number(inferredNum) : undefined);
        const match = actualNum !== undefined && actualNum === tag.num;
        if (tag.neg ? match : !match) return { active: false, scale: 0 };
        break;
      }
      case 'InSlot': {
        const rawSlot = ctx?.slotName ?? ctx?.socketedIn;
        if (!rawSlot || !tag.slotName) {
          if (!tag.neg) return { active: false, scale: 0 };
          break;
        }
        const actual = getBaseWeaponSlotName(rawSlot).toLowerCase();
        const wanted = getBaseWeaponSlotName(tag.slotName).toLowerCase();
        const match = actual === wanted;
        if (tag.neg ? match : !match) return { active: false, scale: 0 };
        break;
      }
      case 'ModFlagOr':
      case 'KeywordFlagAnd':
      case 'BaseFlag': {
        const match = tag.type === 'BaseFlag' ? Boolean(ctx?.baseFlags?.[tag.baseFlag])
          : tag.type === 'ModFlagOr' ? ctx?.modFlags !== undefined && (ctx.modFlags & tag.modFlags) !== 0
          : ctx?.keywordFlags !== undefined && (ctx.keywordFlags & tag.keywordFlags) === tag.keywordFlags;
        if (tag.neg ? match : !match) return { active: false, scale: 0 };
        break;
      }
      case 'ActorCondition': {
        const conditions = tag.actor ? ctx?.actorConditions?.[tag.actor] : ctx?.conditions;
        const vars = tag.varList ?? (tag.var ? [tag.var] : []);
        const match = vars.length ? vars.some(v => Boolean(conditions?.[v]) ||
          (tag.actor === 'enemy' && v === 'Poisoned' && Boolean(ctx?.conditions.EnemyPoisoned ||
            (ctx?.multipliers.PoisonStacks ?? ctx?.multipliers.PoisonOnEnemy ?? 0) >= 1))) : tag.actor !== undefined && ctx?.actor === tag.actor;
        if (tag.neg ? match : !match) return { active: false, scale: 0 };
        break;
      }
      case 'MonsterTag': {
        if (!ctx?.monsterTags) return { active: false, scale: 0 };
        const names = tag.monsterTagList ?? (tag.monsterTag ? [tag.monsterTag] : []);
        const match = ctx.monsterTags.some(t => names.some(n => t.toLowerCase() === n.toLowerCase()));
        if (tag.neg ? match : !match) return { active: false, scale: 0 };
        break;
      }
      case 'ItemCondition': {
        const slot = getBaseWeaponSlotName(
          tag.itemSlot.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()).trim(),
        );
        const normalizedItems = new Map<
          string,
          NonNullable<ModEvalContext['items']>[string]
        >();
        for (const [rawKey, item] of Object.entries(ctx?.items ?? {})) {
          normalizedItems.set(getBaseWeaponSlotName(rawKey), item);
        }
        const resolveKalandraItem = (
          itemSlot: string,
          item: NonNullable<ModEvalContext['items']>[string],
        ): NonNullable<ModEvalContext['items']>[string] => {
          if (
            (itemSlot === 'Ring 1' || itemSlot === 'Ring 2') &&
            item.name?.trim().toLowerCase() === "kalandra's touch"
          ) {
            const opposite = normalizedItems.get(itemSlot === 'Ring 1' ? 'Ring 2' : 'Ring 1');
            if (opposite && opposite.name?.trim().toLowerCase() !== "kalandra's touch") {
              return opposite;
            }
          }
          return item;
        };
        const matchesSearchCond = (
          item: NonNullable<ModEvalContext['items']>[string],
          rawSearch: string,
        ): boolean => {
          let search = rawSearch.trim().toLowerCase();
          let explicitOnly = false;
          if (search.startsWith('explicit ')) {
            explicitOnly = true;
            search = search.slice('explicit '.length).trim();
          }
          if (!search) return false;
          const lines = explicitOnly
            ? (item.explicitLines ?? item.modifierLines ?? [])
            : (item.modifierLines ?? []);
          const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          // PoB Item.lua:296-335 `FindModifierSubstring`: reject meta-lines such as
          // "if there are no Life Modifiers" or "Life Modifier magnitudes".
          const metaGuardRe = new RegExp(
            `(?:\\bno\\s+${escaped}\\s+modifiers?\\b|\\b${escaped}\\s+modifier\\s+magnitudes?\\b)`,
            'i',
          );
          return lines.some((rawLine) => {
            const line = rawLine.replace(/\{[^}]*\}/g, '').trim();
            if (!line.toLowerCase().includes(search)) return false;
            return !metaGuardRe.test(line);
          });
        };
        let selected = [...normalizedItems.entries()]
          .filter(([name, item]) =>
            tag.allSlots
              ? !['Jewel', 'Graft', 'Charm'].includes(item.type ?? '') &&
                (!tag.excludeSelf || name !== slot)
              : tag.bothSlots
                ? name === `${slot} 1` || name === `${slot} 2`
                : name === slot,
          )
          .map(([name, item]) => [name, resolveKalandraItem(name, item)] as const);
        if (tag.bothSlots && selected.length !== 2) selected = [];
        const matches = selected.flatMap(([, item]) => [
          ...(tag.nameCond !== undefined
            ? [item.name?.toLowerCase() === tag.nameCond.toLowerCase()]
            : []),
          ...(tag.rarityCond !== undefined
            ? [item.rarity?.toLowerCase() === tag.rarityCond.toLowerCase()]
            : []),
          ...(tag.corruptedCond !== undefined
            ? [Boolean(item.corrupted) === tag.corruptedCond]
            : []),
          ...(tag.shaperCond !== undefined ? [Boolean(item.shaper) === tag.shaperCond] : []),
          ...(tag.elderCond !== undefined ? [Boolean(item.elder) === tag.elderCond] : []),
          ...(tag.searchCond !== undefined ? [matchesSearchCond(item, tag.searchCond)] : []),
        ]);
        if (
          (!selected.length && !tag.neg) ||
          !matches.every((match) => match !== Boolean(tag.neg))
        ) {
          return { active: false, scale: 0 };
        }
        break;
      }
      case 'PerStat': {
        const statContext = tag.actor && ctx?.actorStats?.[tag.actor] ? actorEvalContext(ctx, tag.actor) : ctx;
        const statVal = !statContext ? 0 : tag.statList
          ? tag.statList.reduce((sum, stat) => sum + resolveThresholdValue(stat, statContext, true), 0)
          : tag.stat === 'ShieldArmourAndEvasion'
            ? statContext.stats.ShieldArmourAndEvasion ??
              (statContext.stats.ShieldArmour ?? 0) + (statContext.stats.ShieldEvasion ?? 0)
            : resolveThresholdValue(tag.stat, statContext, true);
        const divisor = tag.divVar && ctx ? resolveThresholdValue(tag.divVar, ctx, false) : tag.div;
        const div = divisor > 0 ? divisor : 1;
        let mult = Math.floor(statVal / div + 0.0001);
        const limit = tag.limit ?? optionalLimit(tag.limitVar, ctx);
        // Bridge legacy PoE 2 cmods (`Atalui's Bloodletting`, `Refraction III`) whose `limitTotal = true`
        // was not yet serialized into poe2-gems.json (PoB 2 ModStore.lua:629-653)
        const useLimitTotal =
          tag.limitTotal === true ||
          (tag.limitTotal === undefined &&
            limit !== undefined &&
            ((tag.stat === 'LifeCost' && mod.name === 'DamageGainAsPhysical') ||
              (tag.stat === 'Armour' && /Exposure$/.test(mod.name))));
        if (limit !== undefined && !useLimitTotal && !tag.limitNegTotal) {
          mult = Math.min(mult, limit);
        }
        scale *= mult;
        offset = offset * mult + (tag.base ?? 0);
        if (limit !== undefined && typeof mod.value === 'number') {
          const curTotal = mod.value * scale + offset;
          if (useLimitTotal && curTotal > limit) {
            scale = 0;
            offset = limit;
          } else if (tag.limitNegTotal && curTotal < limit) {
            scale = 0;
            offset = limit;
          }
        }
        break;
      }
      default:
        unsupportedTagTypesSeen.add(String((tag as { type: string }).type));
        return { active: false, scale: 0 };
    }
  }

  return offset !== 0 ? { active: true, scale, offset } : { active: true, scale };
}

/**
 * Applies a `ModTagEvalResult` to a numeric modifier value.
 */
export function applyModTagEval(value: number, evalResult: ModTagEvalResult): number {
  return value * evalResult.scale + (evalResult.offset ?? 0);
}

interface SuffixRule {
  regex: RegExp;
  toTag: (match: RegExpMatchArray) => ModTag;
}

function mapEquipStat(slotPrefix: 'BodyArmour' | 'Helmet' | 'Shield', rawStat: string): string {
  const lower = rawStat.toLowerCase();
  if (lower.startsWith('energy shield')) return `${slotPrefix}ES`;
  if (lower.startsWith('evasion')) return `${slotPrefix}Evasion`;
  return `${slotPrefix}Armour`;
}

function leechedRecentlyTag(match: RegExpMatchArray): ModTag {
  const pool = match[1]?.toLowerCase().replace(/(?:^|\s)\w/g, part => part.trim().toUpperCase());
  return pool
    ? { type: 'Condition', var: 'LeechedRecently', varList: ['LeechedRecently', `Leeched${pool}Recently`] }
    : { type: 'Condition', var: 'LeechedRecently' };
}

/**
 * Ordered suffix rules: more specific rules (e.g., negated conditions, equipment-slot PerStat)
 * MUST precede broader rules so they match cleanly without partial stripping.
 */
const SUFFIX_RULES: readonly SuffixRule[] = [
  // --- PerStat: Equipped item defences (most specific first) ---
  {
    regex: /\s*(?:,\s*)?(?:for every|per)\s+(\d+)\s+(?:Item\s+)?(Energy Shield|Evasion Rating|Evasion|Armour)\s+on\s+Equipped\s+Body\s+Armour\s*$/i,
    toTag: (m) => ({
      type: 'PerStat',
      stat: mapEquipStat('BodyArmour', m[2]!),
      div: Number(m[1]),
    }),
  },
  {
    regex: /\s*(?:,\s*)?(?:for every|per)\s+(\d+)\s+(?:Item\s+)?(Energy Shield|Evasion Rating|Evasion|Armour)\s+on\s+Equipped\s+Helmet\s*$/i,
    toTag: (m) => ({
      type: 'PerStat',
      stat: mapEquipStat('Helmet', m[2]!),
      div: Number(m[1]),
    }),
  },
  {
    regex: /\s*(?:,\s*)?(?:for every|per)\s+(\d+)\s+(?:Item\s+)?(Energy Shield|Evasion Rating|Evasion|Armour)\s+on\s+Equipped\s+Shield\s*$/i,
    toTag: (m) => ({
      type: 'PerStat',
      stat: mapEquipStat('Shield', m[2]!),
      div: Number(m[1]),
    }),
  },
  {
    regex: /\s*(?:,\s*)?(?:for every|per)\s+(\d+)\s+(?:Item\s+)?Armour\s+(?:and|or)\s+Evasion(?:\s+Rating)?\s+on\s+(?:Equipped\s+)?Shield\s*$/i,
    toTag: (m) => ({ type: 'PerStat', stat: 'ShieldArmourAndEvasion', div: Number(m[1]) }),
  },
  {
    regex: /\s*(?:,\s*)?(?:for every|per)\s+(\d+)%?\s+Chance\s+to\s+Block\s+on\s+Equipped\s+Shield\s*$/i,
    toTag: (m) => ({ type: 'PerStat', stat: 'ShieldBlock', div: Number(m[1]) }),
  },
  {
    regex: /\s*(?:,\s*)?(?:for every|per)\s+(\d+)%?\s+Chance\s+to\s+Block\s*$/i,
    toTag: (m) => ({ type: 'PerStat', stat: 'BlockChance', div: Number(m[1]) }),
  },

  // --- PerStat: Attributes & character stats ---
  {
    regex: /\s*(?:,\s*)?(?:for every|per)\s+(\d+)\s+Strength\s*$/i,
    toTag: (m) => ({ type: 'PerStat', stat: 'Str', div: Number(m[1]) }),
  },
  {
    regex: /\s*(?:,\s*)?(?:for every|per)\s+(\d+)\s+Dexterity\s*$/i,
    toTag: (m) => ({ type: 'PerStat', stat: 'Dex', div: Number(m[1]) }),
  },
  {
    regex: /\s*(?:,\s*)?(?:for every|per)\s+(\d+)\s+Intelligence\s*$/i,
    toTag: (m) => ({ type: 'PerStat', stat: 'Int', div: Number(m[1]) }),
  },
  {
    regex: /\s*(?:,\s*)?(?:for every|per)\s+(\d+)\s+of\s+your\s+lowest\s+Attribute\s*$/i,
    toTag: (m) => ({ type: 'PerStat', stat: 'LowestAttr', div: Number(m[1]) }),
  },
  {
    regex: /\s*(?:,\s*)?(?:for every|per)\s+(\d+)\s+Accuracy\s+Rating,\s*up\s+to\s+(\d+)%?\s*$/i,
    toTag: (m) =>
      ({
        type: 'PerStat',
        stat: 'Accuracy',
        div: Number(m[1]),
        limit: Number(m[2]),
        limitTotal: true,
      }),
  },
  {
    regex: /\s*(?:,\s*)?(?:for every|per)\s+(\d+)\s+Accuracy\s+Rating\s*$/i,
    toTag: (m) => ({ type: 'PerStat', stat: 'Accuracy', div: Number(m[1]) }),
  },
  {
    regex: /\s*(?:,\s*)?(?:for every|per)\s+(\d+)\s+(?:Maximum\s+)?Life\s*$/i,
    toTag: (m) => ({ type: 'PerStat', stat: 'Life', div: Number(m[1]) }),
  },
  {
    regex: /\s*(?:,\s*)?(?:for every|per)\s+(\d+)\s+(?:Maximum\s+)?Mana\s*$/i,
    toTag: (m) => ({ type: 'PerStat', stat: 'Mana', div: Number(m[1]) }),
  },
  {
    regex: /\s*(?:,\s*)?(?:for every|per)\s+(\d+)\s+(?:Maximum\s+)?Energy\s+Shield\s*$/i,
    toTag: (m) => ({ type: 'PerStat', stat: 'EnergyShield', div: Number(m[1]) }),
  },

  // --- Multipliers ---
  {
    regex: /\s*(?:,\s*)?per\s+Power\s+Charge\s*$/i,
    toTag: () => ({ type: 'Multiplier', var: 'PowerCharge' }),
  },
  {
    regex: /\s*(?:,\s*)?per\s+Frenzy\s+Charge\s*$/i,
    toTag: () => ({ type: 'Multiplier', var: 'FrenzyCharge' }),
  },
  {
    regex: /\s*(?:,\s*)?per\s+Endurance\s+Charge\s*$/i,
    toTag: () => ({ type: 'Multiplier', var: 'EnduranceCharge' }),
  },
  {
    regex: /\s*(?:,\s*)?per\s+Rage\s*$/i,
    toTag: () => ({ type: 'Multiplier', var: 'Rage' }),
  },
  {
    regex: /\s*(?:,\s*)?(?:for each|per)\s+Corrupted\s+Item\s+Equipped\s*$/i,
    toTag: () => ({ type: 'Multiplier', var: 'CorruptedItem' }),
  },
  {
    regex: /\s*(?:,\s*)?(?:for each|per)\s+Socket\s+filled\s*$/i,
    toTag: () => ({ type: 'Multiplier', var: 'SocketFilled' }),
  },
  {
    regex: /\s*(?:,\s*)?(?:for each|per)\s+Allocated\s+Mastery\s*$/i,
    toTag: () => ({ type: 'Multiplier', var: 'AllocatedMastery' }),
  },
  {
    regex: /\s*(?:,\s*)?(?:for each|per)\s+(?:Active|Summoned)\s+Golem\s*$/i,
    toTag: () => ({ type: 'Multiplier', var: 'ActiveGolem' }),
  },
  {
    regex: /\s*(?:,\s*)?(?:for each|per)\s+Blue\s+Support\s+Gem\s*$/i,
    toTag: () => ({ type: 'Multiplier', var: 'BlueSupportGem' }),
  },
  {
    regex: /\s*(?:,\s*)?for\s+each\s+type\s+of\s+Elemental\s+Ailment\s+on\s+(?:the\s+)?Enemy\s*$/i,
    toTag: () => ({ type: 'Multiplier', var: 'EnemyElementalAilmentCount' }),
  },
  {
    regex: /\s*(?:,\s*)?(?:for each|per)\s+Summoned\s+Totem(?:\s+in\s+your\s+Presence)?\s*$/i,
    toTag: () => ({ type: 'Multiplier', var: 'ActiveTotem' }),
  },
  {
    regex: /\s*(?:,\s*)?for\s+each\s+Hazard\s+triggered\s+Recently,\s*up\s+to\s+(\d+)%?\s*$/i,
    toTag: (m) =>
      ({
        type: 'Multiplier',
        var: 'HazardTriggeredRecently',
        limit: Number(m[1]),
        limitTotal: true,
      }),
  },
  {
    regex: /\s*(?:,\s*)?for\s+each\s+type\s+of\s+Ammunition\s+fired\s+in\s+the\s+past\s+\d+\s+seconds\s*$/i,
    toTag: () => ({ type: 'Multiplier', var: 'DifferentAmmoFired' }),
  },
  {
    regex: /\s*(?:,\s*)?for\s+every\s+different\s+Grenade\s+fired\s+in\s+the\s+past\s+\d+\s+seconds\s*$/i,
    toTag: () => ({ type: 'Multiplier', var: 'DifferentGrenadeFired' }),
  },
  {
    regex: /\s*(?:,\s*)?for\s+each\s+different\s+Spell\s+you(?:'ve|\s+have)\s+Cast\s+in\s+the\s+last\s+(?:\d+|eight)\s+seconds\s*$/i,
    toTag: () => ({ type: 'Multiplier', var: 'NonInstantSpellCastRecently' }),
  },
  {
    regex: /\s*(?:,\s*)?per\s+Enemy\s+you(?:'ve|\s+have)\s+Ignited\s+in\s+the\s+last\s+\d+\s+seconds,\s*up\s+to\s+(\d+)%?\s*$/i,
    toTag: (m) =>
      ({
        type: 'Multiplier',
        var: 'EnemyIgnitedRecently',
        limit: Number(m[1]),
        limitTotal: true,
      }),
  },

  // --- Conditions (negated first, then positive) ---
  {
    regex: /\s*(?:,\s*)?(?:while|when)\s+not\s+on\s+Low\s+Life\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'LowLife', neg: true }),
  },
  {
    regex: /\s*(?:,\s*)?(?:while|when)\s+not\s+on\s+Full\s+Life\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'FullLife', neg: true }),
  },
  {
    regex: /\s*(?:,\s*)?(?:while|when)\s+not\s+on\s+Low\s+Mana\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'LowMana', neg: true }),
  },
  {
    regex: /\s*(?:,\s*)?(?:while|when)\s+not\s+on\s+Full\s+Mana\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'FullMana', neg: true }),
  },
  {
    regex: /\s*(?:,\s*)?(?:while|when)\s+not\s+Dual\s+Wielding\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'DualWielding', neg: true }),
  },
  {
    regex: /\s*(?:,\s*)?(?:while|when)\s+on\s+Low\s+Life\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'LowLife' }),
  },
  {
    regex: /\s*(?:,\s*)?(?:while|when)\s+on\s+Full\s+Life\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'FullLife' }),
  },
  {
    regex: /\s*(?:,\s*)?(?:while|when)\s+on\s+Low\s+Mana\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'LowMana' }),
  },
  {
    regex: /\s*(?:,\s*)?(?:while|when)\s+on\s+Full\s+Mana\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'FullMana' }),
  },
  {
    regex: /\s*(?:,\s*)?while\s+Dual\s+Wielding\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'DualWielding' }),
  },
  {
    regex: /\s*(?:,\s*)?while\s+holding\s+a\s+Shield\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'UsingShield' }),
  },
  {
    regex: /\s*(?:,\s*)?while\s+wielding\s+a\s+Staff\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'UsingStaff' }),
  },
  {
    regex: /\s*(?:,\s*)?while\s+wielding\s+a\s+Two[\s-]Handed\s+(?:Melee\s+)?Weapon\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'UsingTwoHandedWeapon' }),
  },
  {
    regex: /\s*(?:,\s*)?while\s+wielding\s+a\s+Bow\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'UsingBow' }),
  },
  {
    regex: /\s*(?:,\s*)?while\s+wielding\s+a\s+Claw\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'UsingClaw' }),
  },
  {
    regex: /\s*(?:,\s*)?while\s+wielding\s+a\s+Wand\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'UsingWand' }),
  },
  {
    regex: /\s*(?:,\s*)?while\s+wielding\s+a\s+Quarterstaff\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'UsingQuarterstaff' }),
  },
  {
    regex: /\s*(?:,\s*)?while\s+affected\s+by\s+Herald\s+of\s+(Thunder|Ice|Ash|Plague|Blood|Purity|Agony)\s*$/i,
    toTag: (m) => {
      const cap = m[1]!.charAt(0).toUpperCase() + m[1]!.slice(1).toLowerCase();
      return { type: 'Condition', var: `AffectedByHeraldOf${cap}` };
    },
  },
  {
    regex: /\s*(?:,\s*)?while\s+affected\s+by\s+a\s+Herald\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'AffectedByHerald' }),
  },
  {
    regex: /\s*(?:,\s*)?while\s+Shapeshifted\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'Shapeshifted' }),
  },
  {
    regex: /\s*(?:,\s*)?while\s+there\s+are\s+no\s+Enemies\s+within\s+(\d+(?:\.\d+)?)m(?:etres?)?\s*$/i,
    toTag: (m) => ({ type: 'Condition', var: `EnemyDistanceGt:${Math.round(Number(m[1]) * 10)}` }),
  },
  {
    regex: /\s*(?:,\s*)?(?:against\s+Enemies\s+)?further\s+than\s+(\d+(?:\.\d+)?)m(?:etres?)?(?:\s+away)?\s*$/i,
    toTag: (m) => ({ type: 'Condition', var: `EnemyDistanceGt:${Math.round(Number(m[1]) * 10)}` }),
  },
  {
    regex: /\s*(?:,\s*)?(?:against\s+Enemies\s+)?within\s+(\d+(?:\.\d+)?)m(?:etres?)?(?:\s+distance\s+of\s+you)?\s*$/i,
    toTag: (m) => ({ type: 'Condition', var: `EnemyDistanceLe:${Math.round(Number(m[1]) * 10)}` }),
  },
  {
    regex: /\s*(?:,\s*)?if\s+you(?:'ve|\s+have)\s+consumed\s+a\s+(Power|Frenzy|Endurance)\s+Charge\s+Recently\s*$/i,
    toTag: (m) => {
      const cap = m[1]!.charAt(0).toUpperCase() + m[1]!.slice(1).toLowerCase();
      return { type: 'Condition', var: `Consumed${cap}ChargeRecently` };
    },
  },
  {
    regex: /\s*(?:,\s*)?if\s+you(?:'ve|\s+have)\s+gained\s+a\s+(Power|Frenzy|Endurance)\s+Charge\s+Recently\s*$/i,
    toTag: (m) => {
      const cap = m[1]!.charAt(0).toUpperCase() + m[1]!.slice(1).toLowerCase();
      return { type: 'Condition', var: `Gained${cap}ChargeRecently` };
    },
  },
  {
    regex: /\s*(?:,\s*)?against\s+Heavy\s+Stunned\s+Enemies\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'EnemyHeavyStunned' }),
  },
  {
    regex: /\s*(?:,\s*)?while\s+Channelling\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'Channelling' }),
  },
  {
    regex: /\s*(?:,\s*)?while\s+Leeching\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'Leeching' }),
  },
  {
    regex: /\s*(?:,\s*)?if\s+you(?:'ve|\s+have)\s+Leeched(?:\s+(Life|Mana|Energy Shield))?\s+Recently\s*$/i,
    toTag: leechedRecentlyTag,
  },
  {
    regex: /\s*(?:,\s*)?while\s+on\s+Consecrated\s+Ground\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'OnConsecratedGround' }),
  },
  {
    regex: /\s*(?:,\s*)?against\s+Dazed\s+Enemies\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'EnemyDazed' }),
  },
  {
    regex: /\s*(?:,\s*)?against\s+Shocked\s+Enemies\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'EnemyShocked' }),
  },
  {
    regex: /\s*(?:,\s*)?against\s+Chilled\s+Enemies\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'EnemyChilled' }),
  },
  {
    regex: /\s*(?:,\s*)?against\s+Ignited\s+Enemies\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'EnemyIgnited' }),
  },
  {
    regex: /\s*(?:,\s*)?against\s+Bleeding\s+Enemies\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'EnemyBleeding' }),
  },
  {
    regex: /\s*(?:,\s*)?against\s+Taunted\s+Enemies\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'EnemyTaunted' }),
  },
  {
    regex: /\s*(?:,\s*)?against\s+Blinded\s+Enemies\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'EnemyBlinded' }),
  },
  {
    regex: /\s*(?:,\s*)?against\s+Hindered\s+Enemies\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'EnemyHindered' }),
  },
  {
    regex: /\s*(?:,\s*)?against\s+Enemies\s+with\s+(?:(Fire|Cold|Lightning)\s+)?Exposure\s*$/i,
    toTag: (m) => {
      if (m[1]) {
        const cap = m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase();
        return { type: 'Condition', var: `Enemy${cap}Exposure` };
      }
      return { type: 'Condition', var: 'EnemyExposure' };
    },
  },
  {
    regex: /\s*(?:,\s*)?against\s+Enemies\s+affected\s+by\s+(?:an\s+)?Elemental\s+Ailments?\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'EnemyAffectedByElementalAilment' }),
  },
  {
    regex: /\s*(?:,\s*)?against\s+Enemies\s+affected\s+by\s+(?:an\s+)?Ailments?\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'EnemyAffectedByAilment' }),
  },
  {
    regex: /\s*(?:,\s*)?against\s+Enemies\s+that\s+are\s+on\s+Low\s+Life\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'EnemyLowLife' }),
  },
  {
    regex: /\s*(?:,\s*)?against\s+Enemies\s+that\s+are\s+on\s+Full\s+Life\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'EnemyFullLife' }),
  },
  {
    regex: /\s*(?:,\s*)?if\s+you(?:'ve|\s+have)\s+dealt\s+a\s+Critical\s+(?:Hit|Strike)\s+in\s+the\s+past\s+8\s+seconds\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'CritInPast8Sec' }),
  },
  {
    regex: /\s*(?:,\s*)?if\s+you(?:'ve|\s+have)\s+been\s+Hit\s+Recently\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'BeenHitRecently' }),
  },
  {
    regex: /\s*(?:,\s*)?if\s+you(?:'ve|\s+have)\s+consumed\s+an\s+Elemental\s+Infusion\s+Recently\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'ConsumedElementalInfusionRecently' }),
  },
  {
    regex: /\s*(?:,\s*)?if\s+you(?:'ve|\s+have)\s+Shapeshifted\s+to\s+an\s+Animal\s+form\s+Recently\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'ShapeshiftedToAnimalRecently|Shapeshifted' }),
  },
  {
    regex: /\s*(?:,\s*)?if\s+you(?:'ve|\s+have)\s+Shapeshifted\s+to\s+Human\s+form\s+Recently\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'ShapeshiftedToHumanRecently' }),
  },
  {
    regex: /\s*(?:,\s*)?if\s+you(?:'ve|\s+have)\s+summoned\s+a\s+Totem\s+Recently\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'SummonedTotemRecently' }),
  },
  {
    regex: /\s*(?:,\s*)?while\s+you\s+have\s+Arcane\s+Surge\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'AffectedByArcaneSurge' }),
  },
  {
    regex: /\s*(?:,\s*)?while\s+Ignited\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'Ignited' }),
  },
  {
    regex: /\s*(?:,\s*)?while\s+(?:your\s+Companion\s+is\s+in\s+your\s+Presence|in\s+the\s+Presence\s+of\s+your\s+Companion)\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'CompanionInPresence' }),
  },
  {
    regex: /\s*(?:,\s*)?while\s+Unarmed\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'Unarmed' }),
  },
  {
    regex: /\s*(?:,\s*)?if\s+you(?:'ve|\s+have)\s+dealt\s+a\s+Non-Critical\s+(?:Hit|Strike)\s+Recently\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'NonCritRecently' }),
  },
  {
    regex: /\s*(?:,\s*)?if\s+you(?:'ve|\s+have)\s+Triggered\s+a\s+Skill\s+Recently\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'TriggeredSkillRecently' }),
  },
  {
    regex: /\s*(?:,\s*)?while\s+you\s+have\s+a\s+Totem\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'HaveTotem' }),
  },
  {
    regex: /\s*(?:,\s*)?against\s+Slowed\s+Enemies\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'EnemySlowed' }),
  },
  {
    regex: /\s*(?:,\s*)?(?:against|on)\s+Cursed\s+Enemies\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'EnemyCursed' }),
  },
  {
    regex: /\s*(?:,\s*)?against\s+Marked\s+Enem(?:y|ies)\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'EnemyMarked' }),
  },
  {
    regex: /\s*(?:,\s*)?against\s+Poisoned\s+Enemies\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'EnemyPoisoned' }),
  },
  {
    regex: /\s*(?:,\s*)?(?:with|on|from)\s+Critical\s+(?:Hits?|Strikes?)\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'CriticalStrike' }),
  },
  {
    regex: /\s*(?:,\s*)?while\s+a\s+Rare\s+or\s+Unique\s+Enemy\s+is\s+in\s+your\s+Presence\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'EnemyRareOrUnique' }),
  },
  {
    regex: /\s*(?:,\s*)?against\s+Enemies\s+with\s+Fully\s+Broken\s+Armour\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'EnemyArmourBroken' }),
  },
  {
    regex: /\s*(?:,\s*)?while\s+(?:you\s+have\s+an\s+Ally|an\s+Ally\s+is)\s+in\s+your\s+Presence\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'MultiplierThreshold:NearbyAlly:1' }),
  },
  {
    regex: /\s*(?:,\s*)?while\s+Chilled\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'Chilled' }),
  },
  {
    regex: /\s*(?:,\s*)?while\s+Surrounded\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'Surrounded' }),
  },
  {
    regex: /\s*(?:,\s*)?against\s+Electrocuted\s+Enemies\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'EnemyElectrocuted' }),
  },
  {
    regex: /\s*(?:,\s*)?against\s+Enemies\s+with\s+an\s+Open\s+Weakness\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'EnemyHasOpenWeakness|EnemyOpenWeakness' }),
  },
  {
    regex: /\s*(?:,\s*)?while\s+an\s+Enemy\s+with\s+an\s+Open\s+Weakness\s+is\s+in\s+your\s+Presence\s*$/i,
    toTag: () => ({
      type: 'Condition',
      var: 'OpenWeaknessEnemyPresence|EnemyHasOpenWeakness|EnemyOpenWeakness',
    }),
  },
  {
    regex: /\s*(?:,\s*)?if\s+you(?:'ve|\s+have)\s+Shapeshifted\s+to\s+Human\s+form\s+Recently\s*$/i,
    toTag: () => ({ type: 'Condition', var: 'ShapeshiftedToHumanRecently|ShapeshiftToHuman' }),
  },
  {
    regex: /\s*(?:,\s*)?while\s+affected\s+by\s+an\s+Ailment\s*$/i,
    toTag: () => ({
      type: 'Condition',
      var: 'Bleeding|Poisoned|Ignited|Chilled|Frozen|Shocked|Electrocuted',
    }),
  },
  {
    regex: /\s*(?:,\s*)?if\s+you(?:'ve|\s+have)\s+consumed\s+an?\s+(Power|Frenzy|Endurance)\s+Charge\s+Recently\s*$/i,
    toTag: (m) => ({
      type: 'Condition',
      var: `Consumed${m[1]![0]!.toUpperCase()}${m[1]!.slice(1).toLowerCase()}ChargeRecently`,
    }),
  },
  {
    regex: /\s*(?:,\s*)?if\s+you(?:'ve|\s+have)\s+gained\s+an?\s+(Power|Frenzy|Endurance)\s+Charge\s+Recently\s*$/i,
    toTag: (m) => ({
      type: 'Condition',
      var: `Gained${m[1]![0]!.toUpperCase()}${m[1]!.slice(1).toLowerCase()}ChargeRecently`,
    }),
  },
];

const PREFIX_RULES: readonly SuffixRule[] = [
  {
    regex: /^while\s+you\s+have\s+a\s+Totem,\s+/i,
    toTag: () => ({ type: 'Condition', var: 'HaveTotem' }),
  },
  {
    regex: /^(?:while|when)\s+not\s+on\s+Low\s+Life,\s+/i,
    toTag: () => ({ type: 'Condition', var: 'LowLife', neg: true }),
  },
  {
    regex: /^(?:while|when)\s+not\s+on\s+Full\s+Life,\s+/i,
    toTag: () => ({ type: 'Condition', var: 'FullLife', neg: true }),
  },
  {
    regex: /^(?:while|when)\s+not\s+on\s+Low\s+Mana,\s+/i,
    toTag: () => ({ type: 'Condition', var: 'LowMana', neg: true }),
  },
  {
    regex: /^(?:while|when)\s+on\s+Low\s+Life,\s+/i,
    toTag: () => ({ type: 'Condition', var: 'LowLife' }),
  },
  {
    regex: /^(?:while|when)\s+on\s+Full\s+Life,\s+/i,
    toTag: () => ({ type: 'Condition', var: 'FullLife' }),
  },
  {
    regex: /^(?:while|when)\s+on\s+Low\s+Mana,\s+/i,
    toTag: () => ({ type: 'Condition', var: 'LowMana' }),
  },
  {
    regex: /^while\s+Dual\s+Wielding,\s+/i,
    toTag: () => ({ type: 'Condition', var: 'DualWielding' }),
  },
  {
    regex: /^while\s+holding\s+a\s+Shield,\s+/i,
    toTag: () => ({ type: 'Condition', var: 'UsingShield' }),
  },
  {
    regex: /^while\s+wielding\s+a\s+Staff,\s+/i,
    toTag: () => ({ type: 'Condition', var: 'UsingStaff' }),
  },
  {
    regex: /^while\s+affected\s+by\s+Herald\s+of\s+(Thunder|Ice|Ash|Plague|Blood|Purity|Agony),\s+/i,
    toTag: (m) => {
      const cap = m[1]!.charAt(0).toUpperCase() + m[1]!.slice(1).toLowerCase();
      return { type: 'Condition', var: `AffectedByHeraldOf${cap}` };
    },
  },
  {
    regex: /^while\s+affected\s+by\s+a\s+Herald,\s+/i,
    toTag: () => ({ type: 'Condition', var: 'AffectedByHerald' }),
  },
  {
    regex: /^while\s+Shapeshifted,\s+/i,
    toTag: () => ({ type: 'Condition', var: 'Shapeshifted' }),
  },
  {
    regex: /^while\s+Channelling,\s+/i,
    toTag: () => ({ type: 'Condition', var: 'Channelling' }),
  },
  {
    regex: /^while\s+Leeching,\s+/i,
    toTag: () => ({ type: 'Condition', var: 'Leeching' }),
  },
  {
    regex: /^if\s+you(?:'ve|\s+have)\s+Leeched(?:\s+(Life|Mana|Energy Shield))?\s+Recently,\s+/i,
    toTag: leechedRecentlyTag,
  },
  {
    regex: /^while\s+on\s+Consecrated\s+Ground,\s+/i,
    toTag: () => ({ type: 'Condition', var: 'OnConsecratedGround' }),
  },
  {
    regex: /^while\s+you\s+have\s+Arcane\s+Surge,\s+/i,
    toTag: () => ({ type: 'Condition', var: 'AffectedByArcaneSurge' }),
  },
  {
    regex: /^while\s+Ignited,\s+/i,
    toTag: () => ({ type: 'Condition', var: 'Ignited' }),
  },
  {
    regex: /^while\s+Unarmed,\s+/i,
    toTag: () => ({ type: 'Condition', var: 'Unarmed' }),
  },
  {
    regex: /^while\s+Surrounded,\s+/i,
    toTag: () => ({ type: 'Condition', var: 'Surrounded' }),
  },
];

/**
 * Extracts PoB-style conditional, multiplier, and per-stat clauses from a modifier stat line,
 * returning the stripped `baseLine` and the list of extracted `ModTag`s.
 * Supports both trailing suffixes, leading comma-delimited prefixes, and stacked clauses.
 */
export function parseConditionalSuffix(rawLine: string): { baseLine: string; tags: ModTag[] } {
  let baseLine = rawLine.trim();
  const tags: ModTag[] = [];

  // Strip leading conditional prefixes first (e.g. "While on Low Life, 30% more Spell Damage")
  let matchedPrefix = true;
  while (matchedPrefix) {
    matchedPrefix = false;
    for (const rule of PREFIX_RULES) {
      const m = baseLine.match(rule.regex);
      if (m) {
        tags.push(rule.toTag(m));
        baseLine = baseLine.slice(m[0].length).trim();
        matchedPrefix = true;
        break;
      }
    }
  }

  // Strip trailing suffixes iteratively (e.g. "4% increased Spell Damage per Power Charge while on Low Life")
  const suffixTags: ModTag[] = [];
  let matchedSuffix = true;
  while (matchedSuffix) {
    matchedSuffix = false;
    for (const rule of SUFFIX_RULES) {
      const m = baseLine.match(rule.regex);
      if (m) {
        suffixTags.unshift(rule.toTag(m));
        baseLine = baseLine.slice(0, baseLine.length - m[0].length).trim();
        matchedSuffix = true;
        break;
      }
    }
  }

  tags.push(...suffixTags);
  return { baseLine, tags };
}

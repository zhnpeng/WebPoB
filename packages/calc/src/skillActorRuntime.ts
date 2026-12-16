/** Compatibility exports for the decomposed runtime domains. */
export { POB_SERVER_TICK_SEC, POB_MINION_DAMAGE_GROWTH_PER_LEVEL } from './actorRuntimeTypes.js';
export type {
  ActorTarget,
  CompiledGemMod,
  SkillDataMap,
  MinionBaseProfile,
  SkillGemDef,
} from './actorRuntimeTypes.js';
export {
  normalizeSkillTypeToken,
  toNormalizedSkillTypeSet,
  doesTypeExpressionMatch,
  extractActiveSkillTypes,
  extractMinionSkillTypes,
  parseSupportFamily,
  isPoe2LineageSupport,
  canSupportActiveSkill,
  resolveCompatibleSupports,
} from './supportCompatibility.js';
export type {
  SkillTypeSetInput,
  SupportFamilyInfo,
  CanSupportOptions,
  SupportGroupEntry,
  SupportCandidateInput,
  ResolveSupportsOptions,
  CompatibleSupportsResult,
} from './supportCompatibility.js';
export {
  isMinionRoutedMod,
  isEnemyRoutedMod,
  createActorModBuses,
  cloneActorModBuses,
  routeModToActorBuses,
  routeModsToActorBuses,
  splitModDBIntoActorBuses,
  applyEnemyDebuffsToEnemyDb,
  injectCompiledGemMods,
} from './actorBusRuntime.js';
export type {
  ActorModBuses,
  RouteModOptions,
  EnemyDebuffConfig,
  InjectCompiledGemModsOptions,
} from './actorBusRuntime.js';
export { computeAuthenticAilmentAndSkillDots } from './ailmentAndDotEngine.js';
export type {
  EnemyDefenceProfile,
  AuthenticDotInput,
  PoisonDotBreakdown,
  BleedDotBreakdown,
  IgniteDotBreakdown,
  SkillSpellDotBreakdown,
  AuthenticDotResult,
} from './ailmentAndDotEngine.js';
export { computeTriggeredSkillRate } from './triggerCadenceEngine.js';
export type { TriggeredSkillRateInput, TriggeredSkillRateResult } from './triggerCadenceEngine.js';
export {
  poe2MinionDamageAtLevel,
  resolvePoe2MinionProfile,
  hasConfiguredPoe2Companion,
  resolvePoe2PersistentMinionTypes,
  scaleMinionBaseDamageForLevel,
  resolveActiveMinionCount,
  computeMinionGroupOffence,
} from './minionOffenceEngine.js';
export type {
  MinionOffenceInput,
  MinionPerEntityOffence,
  MinionGroupOffenceResult,
} from './minionOffenceEngine.js';
export { resolvePoe2OfferingSupportEffects } from './poe2/offeringSupportRuntime.js';

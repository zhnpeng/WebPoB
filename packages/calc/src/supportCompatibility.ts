/** Support-gem SkillType expressions and active/minion compatibility. */
import { KeywordFlag, ModFlag, type GemInstance } from '@webpob/core';
import { findSpectreCompanionEntry } from '@webpob/data';
import { type SkillGemDef } from './actorRuntimeTypes.js';
import { resolvePoe2MinionProfile, type MinionOffenceInput } from './minionOffenceEngine.js';

export type SkillTypeSetInput =
  | ReadonlySet<string>
  | readonly string[]
  | Record<string, boolean | undefined>;

export interface SupportFamilyInfo {
  familyKey: string;
  tier: number;
  isAwakened: boolean;
}

const POE2_ROMAN_TIER: Record<string, number> = {
  i: 1,
  ii: 2,
  iii: 3,
  iv: 4,
  v: 5,
};

const POE2_SUPPORT_FAMILY_ALIASES = new Map([
  ["uhtred's augury", 'uhtredlineage'],
  ["uhtred's exodus", 'uhtredlineage'],
  ["uhtred's omen", 'uhtredlineage'],
  ["uhtred's rite", 'uhtredchalice'],
  ["uhtred's constellation", 'second wind'],
]);

/**
 * Parses a support gem's canonical mutual-exclusion family key and tier/Awakened precedence.
 * - PoE 2: strips trailing Roman tier (`I`–`V`) so tiered variants (e.g. `Rapid Attacks I` vs `II`,
 *   or untiered `Open Wound` vs `Open Wound II`) share one family key with higher Roman tier winning.
 *   Also resolves named lineage variants that share a family with another support.
 * - PoE 1: strips `Awakened ` prefix and ` Support` suffix so Awakened supersedes its base support.
 */
export function parseSupportFamily(
  gem: Pick<SkillGemDef, 'game' | 'name'>,
): SupportFamilyInfo {
  const base = gem.name.en.trim().toLowerCase().replace(/\s+support$/i, '');
  if (gem.game === 'poe2') {
    const match = base.match(/^(.*)\s+(i|ii|iii|iv|v)$/);
    const name = (match?.[1] ?? base).trim();
    return {
      familyKey: POE2_SUPPORT_FAMILY_ALIASES.get(name.replace(/’/g, "'")) ?? name,
      tier: POE2_ROMAN_TIER[match?.[2] ?? 'i'] ?? 1,
      isAwakened: false,
    };
  }
  const isAwakened = base.startsWith('awakened ');
  return {
    familyKey: isAwakened ? base.slice(9).trim() : base,
    tier: 1,
    isAwakened,
  };
}

/** Returns true for PoE 2 Lineage Support gems, which are limited to 1 copy per character. */
export function isPoe2LineageSupport(
  gem: Pick<SkillGemDef, 'game' | 'category' | 'tags'>,
): boolean {
  return (
    gem.game === 'poe2' &&
    gem.category === 'support' &&
    gem.tags.some((t) => t.toLowerCase() === 'lineage')
  );
}

function validSkillType(token: unknown): boolean {
  return typeof token === 'string' && /^[A-Za-z][A-Za-z0-9_ -]*$/.test(token.trim());
}

/** Canonical case/separator-insensitive key for PoB `SkillType` & gem tag tokens. */
export function normalizeSkillTypeToken(token: string): string {
  if (typeof token !== 'string') return '';
  return token.trim().toLowerCase().replace(/[\s_-]+/g, '');
}

/** Converts an array, set, or map of SkillType names into a normalized `Set<string>`. */
export function toNormalizedSkillTypeSet(input?: SkillTypeSetInput): Set<string> {
  const out = new Set<string>();
  if (!input) return out;
  if (input instanceof Set) {
    for (const t of input) {
      const n = normalizeSkillTypeToken(t);
      if (n) out.add(n);
    }
    return out;
  }
  if (Array.isArray(input)) {
    for (const t of input) {
      const n = normalizeSkillTypeToken(t);
      if (n) out.add(n);
    }
    return out;
  }
  for (const [k, v] of Object.entries(input)) {
    if (v) {
      const n = normalizeSkillTypeToken(k);
      if (n) out.add(n);
    }
  }
  return out;
}

/**
 * Exact stack-based Reverse Polish Notation (RPN) boolean evaluator matching
 * upstream PoB `CalcTools.lua` `calcLib.doesTypeExpressionMatch(checkTypes, skillTypes, minionTypes)`:
 *
 * - `'AND'`: pop `b`, pop `a`, push `a && b`
 * - `'OR'`:  pop `b`, pop `a`, push `a || b`
 * - `'NOT'`: pop `a`, push `!a`
 * - Any other token (case-insensitive): push `activeSkillTypes.has(tok) || minionSkillTypes.has(tok)`
 * - Final result: `true` if any remaining item on the stack is `true` (implicit `OR` over residual stack).
 */
export function doesTypeExpressionMatch(
  checkTypes: readonly string[],
  activeSkillTypes: SkillTypeSetInput,
  minionSkillTypes?: SkillTypeSetInput,
): boolean {
  if (checkTypes.length === 0) return false;
  const activeSet = toNormalizedSkillTypeSet(activeSkillTypes);
  const minionSet = minionSkillTypes ? toNormalizedSkillTypeSet(minionSkillTypes) : undefined;
  const stack: boolean[] = [];

  for (const rawToken of checkTypes) {
    if (!validSkillType(rawToken)) return false;
    const upper = rawToken.trim().toUpperCase();
    if (upper === 'AND') {
      const b = stack.pop() ?? false;
      const a = stack.pop() ?? false;
      stack.push(a && b);
    } else if (upper === 'OR') {
      const b = stack.pop() ?? false;
      const a = stack.pop() ?? false;
      stack.push(a || b);
    } else if (upper === 'NOT') {
      const a = stack.pop() ?? false;
      stack.push(!a);
    } else {
      const key = normalizeSkillTypeToken(rawToken);
      const matched = activeSet.has(key) || Boolean(minionSet && minionSet.has(key));
      stack.push(matched);
    }
  }

  for (const val of stack) {
    if (val) return true;
  }
  return false;
}

/**
 * Extracts normalized active `SkillType`s for a gem.
 * Uses authoritative PoB `gem.skillTypes` when present; otherwise derives a rich
 * compatibility set from `tags`, `modFlags`, `keywordFlags`, and `minionBase`.
 */
export function extractActiveSkillTypes(gem: SkillGemDef): Set<string> {
  if (gem.skillTypes && gem.skillTypes.length > 0) {
    const out = toNormalizedSkillTypeSet(gem.skillTypes);
    // PoE 2 dual-actor trap gems (throw actor `*ThrowPlayer` + triggered damage actor)
    // retain `TriggeredByTrap` on the exported damage actor while the owning throw actor
    // carries `ThrowsTrap`. Preserve `ThrowsTrap` strictly for dual-actor trap throws,
    // without loosening checks for non-throwing trap utility skills (e.g. Detonate).
    if (
      gem.game === 'poe2' &&
      out.has('triggeredbytrap') &&
      (gem.altIds ?? []).some((id) => /ThrowPlayer$/i.test(id))
    ) {
      out.add('throwstrap');
    }
    return out;
  }

  const out = toNormalizedSkillTypeSet(gem.tags);
  const mf = gem.modFlags;
  const kf = gem.keywordFlags;

  if (mf & ModFlag.Attack) out.add('attack');
  if (mf & ModFlag.Spell) out.add('spell');
  if (mf & ModFlag.Hit) {
    out.add('hit');
    out.add('damage');
  }
  if (mf & ModFlag.Dot) out.add('damageovertime');
  if (mf & ModFlag.Melee) out.add('melee');
  if (mf & ModFlag.Area) out.add('area');
  if (mf & ModFlag.Projectile) out.add('projectile');
  if (mf & ModFlag.Bow) out.add('bow');
  if (mf & ModFlag.Ailment) out.add('ailment');

  if (kf & KeywordFlag.Aura) out.add('aura');
  if (kf & KeywordFlag.Curse) {
    out.add('curse');
    out.add('appliescurse');
  }
  if (kf & KeywordFlag.Warcry) out.add('warcry');
  if (kf & KeywordFlag.Movement) out.add('movement');
  if (kf & KeywordFlag.Fire) out.add('fire');
  if (kf & KeywordFlag.Cold) out.add('cold');
  if (kf & KeywordFlag.Lightning) out.add('lightning');
  if (kf & KeywordFlag.Chaos) out.add('chaos');
  if (kf & KeywordFlag.Physical) out.add('physical');
  if (kf & KeywordFlag.Minion || gem.minionBase) {
    out.add('minion');
    out.add('createsminion');
  }
  if (kf & KeywordFlag.Totem) {
    out.add('totem');
    out.add('summonstotem');
  }
  if (kf & KeywordFlag.Trap) {
    out.add('trap');
    out.add('trapped');
  }
  if (kf & KeywordFlag.Mine) {
    out.add('mine');
    out.add('remotemined');
  }
  if (kf & KeywordFlag.Spirit) out.add('spirit');

  const isNonProxyDamager =
    !out.has('aura') &&
    !out.has('warcry') &&
    !out.has('guard') &&
    !out.has('herald') &&
    !out.has('buff');

  if (isNonProxyDamager && (out.has('spell') || out.has('attack'))) {
    if (!out.has('totem') && !out.has('trap') && !out.has('mine') && !out.has('minion')) {
      if (out.has('spell') || out.has('bow') || out.has('wand')) {
        out.add('totemable');
        out.add('trappable');
        out.add('mineable');
      }
      if (!out.has('channelling') && !out.has('vaal')) {
        out.add('triggerable');
      }
    }
  }

  return out;
}

/** Extracts normalized minion `SkillType`s when an active gem summons minions. */
export function extractMinionSkillTypes(gem: SkillGemDef): Set<string> {
  if (gem.minionSkillTypes && gem.minionSkillTypes.length > 0) {
    return toNormalizedSkillTypeSet(gem.minionSkillTypes);
  }
  if (gem.minionBase?.minionSkillTypes && gem.minionBase.minionSkillTypes.length > 0) {
    return toNormalizedSkillTypeSet(gem.minionBase.minionSkillTypes);
  }
  const out = new Set<string>();
  if (!gem.minionBase) return out;
  out.add('minion');
  out.add('damage');
  out.add('hit');
  const mf = gem.minionBase.modFlags ?? gem.modFlags;
  if (gem.minionBase.isSpell || (mf & ModFlag.Spell) !== 0) {
    out.add('spell');
  } else {
    out.add('attack');
    if ((mf & ModFlag.Melee) !== 0) out.add('melee');
  }
  if ((mf & ModFlag.Projectile) !== 0) out.add('projectile');
  if ((mf & ModFlag.Area) !== 0) out.add('area');
  return out;
}

/** Infers Pass-1 `addSkillTypes` for legacy proxy/trigger supports lacking PoB metadata. */
export function inferLegacyAddSkillTypes(support: SkillGemDef): readonly string[] {
  if (support.addSkillTypes && support.addSkillTypes.length > 0) {
    return support.addSkillTypes;
  }
  const name = support.name.en.trim().toLowerCase();
  if (name.includes('spell totem') || name.includes('ballista totem')) {
    return ['Totem', 'SummonsTotem', 'Duration'];
  }
  if (name === 'trap' || name === 'trap support') {
    return ['Trap', 'Trapped'];
  }
  if (name.includes('high-impact mine') || name.includes('blastchain mine')) {
    return ['Mine', 'RemoteMined'];
  }
  if (name.includes('arcanist brand')) {
    return ['Brand', 'Duration', 'Triggered'];
  }
  if (name.includes('blasphemy')) {
    return ['Aura', 'AuraAffectsEnemies'];
  }
  if (
    name.includes('cast on critical strike') ||
    name.includes('cast while channelling') ||
    name.includes('cast when damage taken') ||
    name.includes('spellslinger')
  ) {
    return ['Triggered'];
  }
  return [];
}

/** Tag/flag fallback compatibility when a support lacks PoB `requireSkillTypes`/`excludeSkillTypes`. */
export function canSupportByTagFallback(
  support: SkillGemDef,
  active: SkillGemDef,
  activeTypes: Set<string>,
  minionTypes: Set<string>,
): boolean {
  const supTags = toNormalizedSkillTypeSet(support.tags);
  const supName = support.name.en.trim().toLowerCase();
  const isMinion = activeTypes.has('minion') || Boolean(active.minionBase && minionTypes.size);
  const isSpell = activeTypes.has('spell');
  const isAttack = activeTypes.has('attack');

  // Legacy proxy/trigger adders have well-defined archetype prerequisites
  if (supName.includes('spell totem')) {
    return isSpell && !activeTypes.has('totem') && !activeTypes.has('trapped') && !activeTypes.has('remotemined');
  }
  if (supName.includes('ballista totem')) {
    return (
      isAttack &&
      (activeTypes.has('bow') || activeTypes.has('wand') || activeTypes.has('projectile')) &&
      !activeTypes.has('totem') &&
      !activeTypes.has('trapped') &&
      !activeTypes.has('remotemined')
    );
  }
  if (supName === 'trap' || supName === 'trap support') {
    return (isSpell || isAttack) && !activeTypes.has('totem') && !activeTypes.has('trapped') && !activeTypes.has('remotemined');
  }
  if (supName.includes('high-impact mine') || supName.includes('blastchain mine')) {
    return (isSpell || isAttack) && !activeTypes.has('totem') && !activeTypes.has('trapped') && !activeTypes.has('remotemined');
  }
  if (supName.includes('arcanist brand')) {
    return isSpell && !activeTypes.has('brand') && !activeTypes.has('channelling') && !activeTypes.has('totem');
  }
  if (supName.includes('blasphemy')) {
    return activeTypes.has('curse') || activeTypes.has('hex');
  }
  if (supName.includes('cast on critical strike')) {
    return (isSpell || isAttack) && !activeTypes.has('totem') && !activeTypes.has('trapped') && !activeTypes.has('remotemined');
  }
  if (supName.includes('spell echo')) {
    return isSpell && !activeTypes.has('totem') && !activeTypes.has('trapped') && !activeTypes.has('remotemined') && !activeTypes.has('triggered') && !activeTypes.has('channelling');
  }

  // Minion-only supports require a minion active skill
  if (supTags.has('minion') && !isMinion) return false;

  // Attack / Spell mutual exclusion (allowing minion attackers to use Attack/Melee supports)
  const supRequiresAttack =
    (support.modFlags & ModFlag.Attack) !== 0 || (supTags.has('attack') && !supTags.has('spell'));
  const supRequiresSpell =
    (support.modFlags & ModFlag.Spell) !== 0 || (supTags.has('spell') && !supTags.has('attack'));

  if (supRequiresAttack && !isAttack && !minionTypes.has('attack')) return false;
  if (supRequiresSpell && !isSpell && !minionTypes.has('spell')) return false;

  // Specific mechanical tag requirements
  if ((supTags.has('bow') || (support.modFlags & ModFlag.Bow) !== 0) && !activeTypes.has('bow')) {
    return false;
  }
  if (supTags.has('melee') && !activeTypes.has('melee') && !minionTypes.has('melee')) {
    return false;
  }
  if (supTags.has('projectile') && !activeTypes.has('projectile') && !minionTypes.has('projectile')) {
    return false;
  }
  if (supTags.has('area') && !activeTypes.has('area') && !minionTypes.has('area')) {
    return false;
  }
  if (supTags.has('channelling') && !activeTypes.has('channelling')) {
    return false;
  }
  if (supTags.has('duration') && !activeTypes.has('duration')) {
    return false;
  }
  if (supTags.has('strike') && !activeTypes.has('strike')) {
    return false;
  }
  if (supTags.has('slam') && !activeTypes.has('slam')) {
    return false;
  }
  if (supTags.has('totem') && !activeTypes.has('totem')) {
    return false;
  }
  if (supTags.has('trap') && !activeTypes.has('trap') && !activeTypes.has('trapped')) {
    return false;
  }
  if (supTags.has('mine') && !activeTypes.has('mine') && !activeTypes.has('remotemined')) {
    return false;
  }
  if (supTags.has('brand') && !activeTypes.has('brand')) {
    return false;
  }
  if (supTags.has('curse') && !activeTypes.has('curse') && !activeTypes.has('hex')) {
    return false;
  }
  if (supTags.has('aura') && !activeTypes.has('aura')) {
    return false;
  }
  return true;
}

export interface CanSupportOptions {
  /** Override effective active SkillTypes (e.g. after Pass 1 `addSkillTypes`). */
  effectiveSkillTypes?: SkillTypeSetInput;
  /** Override effective minion SkillTypes. */
  effectiveMinionSkillTypes?: SkillTypeSetInput;
  /** Supportability of an explicitly selected effect, independent of the primary effect. */
  cannotBeSupported?: boolean;
  /** Override whether the active skill is item-granted (blocks `supportGemsOnly` supports). */
  activeIsFromItem?: boolean;
}

type ActiveSkillProfile = NonNullable<SkillGemDef['additionalSkillTypeSets']>[number];

/** The gem's own effect and each additional granted effect are separate support targets. */
export function getActiveSkillCompatibilityProfiles(active: SkillGemDef): ActiveSkillProfile[] {
  return [{
    id: active.id,
    skillTypes: active.skillTypes?.length ? active.skillTypes : [...extractActiveSkillTypes(active)],
    minionSkillTypes: active.minionSkillTypes?.length || !active.minionBase
      ? active.minionSkillTypes : [...extractMinionSkillTypes(active)],
    cannotBeSupported: active.cannotBeSupported,
  }, ...(active.additionalSkillTypeSets ?? [])];
}

/**
 * Determines whether a support gem can support an active skill using PoB's exact RPN
 * `requireSkillTypes` / `excludeSkillTypes` evaluator and `supportGemsOnly` gate,
 * falling back gracefully to tag/flag matching when a gem lacks RPN metadata.
 */
export function canSupportActiveSkill(
  support: SkillGemDef,
  active: SkillGemDef,
  opts: CanSupportOptions = {},
): boolean {
  if (support.category !== 'support' || active.category !== 'active') {
    return false;
  }

  // Fail closed for stale embedded effects, including malformed exclusions under NOT.
  if ([support.requireSkillTypes, support.excludeSkillTypes, support.addSkillTypes,
    active.skillTypes, active.minionSkillTypes].some(list => list && (!Array.isArray(list) || !list.every(validSkillType)))) {
    return false;
  }
  const activeFromItem = opts.activeIsFromItem ?? Boolean(active.fromItem);
  if (support.supportGemsOnly && activeFromItem) {
    return false;
  }

  if (opts.effectiveSkillTypes === undefined && active.additionalSkillTypeSets?.length) {
    return getActiveSkillCompatibilityProfiles(active).some((profile, index) =>
      canSupportProfile(support, active, index === 0 ? opts : {
        effectiveSkillTypes: profile.skillTypes,
        effectiveMinionSkillTypes: profile.minionSkillTypes ?? [],
        cannotBeSupported: Boolean(profile.cannotBeSupported),
      }));
  }
  return canSupportProfile(support, active, opts);
}

function canSupportProfile(support: SkillGemDef, active: SkillGemDef, opts: CanSupportOptions): boolean {
  if (opts.cannotBeSupported ?? active.cannotBeSupported) return false;
  const activeTypes = opts.effectiveSkillTypes
    ? toNormalizedSkillTypeSet(opts.effectiveSkillTypes)
    : extractActiveSkillTypes(active);
  // Legacy PoE 2 exports call the hitting component Damage; newer exports use Hit.
  // DoT alone is insufficient, but mixed hit/DoT skills still support hit modifiers.
  if (active.game === 'poe2' && (activeTypes.has('damage') || activeTypes.has('crossbowammoskill'))) activeTypes.add('hit');
  if (active.game === 'poe2' && activeTypes.has('hit')) activeTypes.add('damage');
  const minionTypes = support.ignoreMinionTypes ? new Set<string>() : opts.effectiveMinionSkillTypes
    ? toNormalizedSkillTypeSet(opts.effectiveMinionSkillTypes)
    : extractMinionSkillTypes(active);
  if (active.game === 'poe2' && minionTypes.has('damage')) minionTypes.add('hit');
  if (active.game === 'poe2' && minionTypes.has('hit')) minionTypes.add('damage');

  const hasRpnMetadata =
    support.requireSkillTypes !== undefined || support.excludeSkillTypes !== undefined;

  if (!hasRpnMetadata) {
    return canSupportByTagFallback(support, active, activeTypes, minionTypes);
  }

  // Dual-part PoB trigger supports (`Cast On Critical Strike`, `Cast while Channelling`, `Spellslinger`)
  // carry part-1 trigger reqTypes (`Attack` / `Channel`) in compact gem tables while part-2 supports
  // any triggerable Spell in the same linked group.
  const supNameLower = support.name.en.trim().toLowerCase().replace(/\s+support$/i, '');
  if (
    (supNameLower === 'cast on critical strike' ||
      supNameLower === 'awakened cast on critical strike' ||
      supNameLower === 'cast while channelling' ||
      supNameLower === 'awakened cast while channelling' ||
      supNameLower === 'spellslinger') &&
    activeTypes.has('spell') &&
    !activeTypes.has('trapped') &&
    !activeTypes.has('remotemined') &&
    !activeTypes.has('summonstotem') &&
    !activeTypes.has('hasreservation') &&
    !activeTypes.has('disallowtriggersupports')
  ) {
    return true;
  }

  if (support.requireSkillTypes && support.requireSkillTypes.length > 0) {
    if (!doesTypeExpressionMatch(support.requireSkillTypes, activeTypes, minionTypes)) {
      return false;
    }
  }

  if (support.excludeSkillTypes && support.excludeSkillTypes.length > 0) {
    // CalcTools checks exclusions against the active effect alone, even for minion skills.
    if (doesTypeExpressionMatch(support.excludeSkillTypes, activeTypes)) {
      return false;
    }
  }

  return true;
}

export interface SupportGroupEntry {
  gem: SkillGemDef;
  enabled?: boolean;
  instance?: GemInstance;
}

export type SupportCandidateInput = SkillGemDef | SupportGroupEntry;

export interface ResolveSupportsOptions extends CanSupportOptions {
  /** Selected minion skill, which can have different support types from the default actor skill. */
  activeInstance?: MinionOffenceInput['gemInst'];
  /** Additional SkillTypes injected externally (e.g. from item/ascendancy). */
  extraSkillTypes?: readonly string[];
}

export interface EffectiveSkillTypeProfile {
  id?: string;
  effectiveSkillTypes: Set<string>;
  effectiveMinionSkillTypes: Set<string>;
  cannotBeSupported: boolean;
}

export interface CompatibleSupportsResult<T extends SupportCandidateInput = SkillGemDef> {
  /** Ordered list of enabled supports compatible with the active skill after two-pass resolution. */
  compatible: T[];
  /** Enabled supports rejected by `supportGemsOnly`, `requireSkillTypes`, `excludeSkillTypes`, or fallback rules. */
  rejected: Array<{ entry: T; reason: string }>;
  /** Pass-1 results for picker and disabled socket checks, primary effect first. */
  effectiveSkillTypeProfiles: EffectiveSkillTypeProfile[];
  /** Final active `SkillType` set (base types + Pass-1 `addSkillTypes`). */
  effectiveSkillTypes: Set<string>;
  /** Final minion `SkillType` set. */
  effectiveMinionSkillTypes: Set<string>;
  /** SkillTypes newly added during Pass 1 by proxy/trigger supports. */
  addedSkillTypes: Set<string>;
}

export function isSupportGroupEntry(item: SupportCandidateInput): item is SupportGroupEntry {
  return 'gem' in item && typeof item.gem === 'object' && item.gem !== null;
}

export function unwrapSupportGem(item: SupportCandidateInput): { gem: SkillGemDef; enabled: boolean } {
  if (isSupportGroupEntry(item)) {
    const enabled = (item.enabled ?? true) && (item.instance ? item.instance.enabled : true);
    return { gem: item.gem, enabled };
  }
  return { gem: item, enabled: true };
}

function selectedMinionTypes(active: SkillGemDef, opts: ResolveSupportsOptions): Set<string> {
  if (opts.effectiveMinionSkillTypes) return toNormalizedSkillTypeSet(opts.effectiveMinionSkillTypes);
  const selectedMinion = active.game === 'poe2' && opts.activeInstance
    ? resolvePoe2MinionProfile({ ...opts.activeInstance, gemId: active.id }, active.minionBase)
    : undefined;
  const poe1SelectedSpectre = active.game === 'poe1' && opts.activeInstance
    ? findSpectreCompanionEntry('poe1', opts.activeInstance.skillMinion, opts.activeInstance.nameSpec)
    : undefined;
  return selectedMinion?.minionSkillTypes
    ? toNormalizedSkillTypeSet(selectedMinion.minionSkillTypes)
    : poe1SelectedSpectre
      ? toNormalizedSkillTypeSet(poe1SelectedSpectre.minionSkillTypes)
      : extractMinionSkillTypes(active);
}

/** Pass 1 keeps each effect's type additions and their sources independent. */
export function computeEffectiveSkillTypeProfiles(
  active: SkillGemDef,
  supports: readonly SupportCandidateInput[],
  opts: ResolveSupportsOptions = {},
) {
  const enabledAdders = supports.flatMap((entry, index) => {
    const { gem, enabled } = unwrapSupportGem(entry);
    if (!enabled || gem.category !== 'support') return [];
    const additions = inferLegacyAddSkillTypes(gem);
    return additions.length ? [{ index, gem, additions }] : [];
  });
  const profiles = getActiveSkillCompatibilityProfiles(active);
  const targets = opts.effectiveSkillTypes === undefined ? profiles : profiles.slice(0, 1);
  const extraTypes = toNormalizedSkillTypeSet(opts.extraSkillTypes);
  return targets.map((profile, effectIndex) => {
    const primary = effectIndex === 0;
    const effectiveSkillTypes = primary && opts.effectiveSkillTypes === undefined
      ? extractActiveSkillTypes(active)
      : toNormalizedSkillTypeSet(opts.effectiveSkillTypes ?? profile.skillTypes);
    for (const type of extraTypes) effectiveSkillTypes.add(type);
    const effectiveMinionSkillTypes = primary
      ? selectedMinionTypes(active, opts)
      : toNormalizedSkillTypeSet(profile.minionSkillTypes);
    const effect: EffectiveSkillTypeProfile = {
      id: profile.id,
      effectiveSkillTypes,
      effectiveMinionSkillTypes,
      cannotBeSupported: (primary ? opts.cannotBeSupported : undefined) ?? profile.cannotBeSupported ?? false,
    };
    const addedSkillTypes = new Set<string>();
    const addedBySupport = new Map<number, Set<string>>();
    // Each adder can apply only once. Repeat for dependencies in reverse socket order.
    let changed = true;
    while (changed) {
      changed = false;
      for (const { index, gem, additions } of enabledAdders) {
        if (addedBySupport.has(index) || !canSupportActiveSkill(gem, active, {
          ...effect, activeIsFromItem: opts.activeIsFromItem,
        })) continue;
        const own = new Set<string>();
        addedBySupport.set(index, own);
        for (const type of toNormalizedSkillTypeSet(additions)) {
          if (effectiveSkillTypes.has(type)) continue;
          effectiveSkillTypes.add(type);
          addedSkillTypes.add(type);
          own.add(type);
          changed = true;
        }
      }
    }
    return { ...effect, addedSkillTypes, addedBySupport };
  });
}

/** Pass 2 accepts a support once if any independently augmented effect accepts it. */
export function resolveCompatibleSupports<T extends SupportCandidateInput>(
  active: SkillGemDef,
  supports: readonly T[],
  opts: ResolveSupportsOptions = {},
): CompatibleSupportsResult<T> {
  const profiles = computeEffectiveSkillTypeProfiles(active, supports, opts);
  const activeIsFromItem = opts.activeIsFromItem ?? Boolean(active.fromItem);
  const compatible: T[] = [];
  const rejected: Array<{ entry: T; reason: string }> = [];

  for (const [index, entry] of supports.entries()) {
    const { gem, enabled } = unwrapSupportGem(entry);
    if (!enabled) continue;
    if (gem.category !== 'support') {
      rejected.push({ entry, reason: 'not_a_support' });
      continue;
    }
    if (gem.supportGemsOnly && activeIsFromItem) {
      rejected.push({ entry, reason: 'support_gems_only' });
      continue;
    }
    const ok = profiles.some(profile => {
      // A support such as Spell Totem must not exclude itself via its own added types.
      const own = profile.addedBySupport.get(index);
      let effectiveSkillTypes = profile.effectiveSkillTypes;
      if (own?.size) {
        effectiveSkillTypes = new Set(effectiveSkillTypes);
        for (const type of own) effectiveSkillTypes.delete(type);
      }
      return canSupportActiveSkill(gem, active, { ...profile, effectiveSkillTypes, activeIsFromItem });
    });
    if (ok) compatible.push(entry);
    else rejected.push({ entry, reason: 'skill_type_mismatch' });
  }

  const { effectiveSkillTypes, effectiveMinionSkillTypes, addedSkillTypes } = profiles[0]!;
  return {
    compatible, rejected, effectiveSkillTypeProfiles: profiles,
    effectiveSkillTypes, effectiveMinionSkillTypes, addedSkillTypes,
  };
}

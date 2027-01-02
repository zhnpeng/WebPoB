import { KeywordFlag, ModFlag, type Mod, type ModOrigin, type ModType } from '@webpob/core';
import {
  applyModTagEval,
  createEmptyEvalContext,
  evaluateModTags,
  type ModEvalContext,
} from './modTagEval.js';

/** Stable IDs for single-instance effects scoped to an actor and stat. */
export const MECHANIC_SOURCE = {
  coveredInAsh: 'mech:covered_in_ash',
  malediction: 'mech:poe1.malediction',
  dualWieldBlock: 'mech:poe1.dual_wield_block',
  cancelDualWieldBlock: 'mech:poe1.no_inherent_block',
} as const;

export interface EvaluatedStat {
  base: number;
  incPct: number;
  moreMultiplier: number;
  total: number;
  sources: Array<ModOrigin & { source: string; actor?: string; target?: Mod['target']; grantLineKey?: string; type: ModType; value: number | string; nodeId?: number }>;
}

const KEYWORD_FLAG_MATCH_ALL = 0x40000000;
const EMPTY_SOURCES: EvaluatedStat['sources'] = [];

/** Enumerate inherited explicit values while keeping reads live and writes local. */
function inheritExplicitRecord<T>(getParent: () => Record<string, T>, own: Record<string, T> = {}): Record<string, T> {
  return new Proxy(own, {
    get: (target, key) => Object.prototype.hasOwnProperty.call(target, key) ? Reflect.get(target, key) : Reflect.get(getParent(), key),
    set: (target, key, value) => Reflect.set(target, key, value),
    has: (target, key) => key in target || key in getParent(),
    ownKeys: target => [...new Set([...Reflect.ownKeys(getParent()), ...Reflect.ownKeys(target)])],
    getOwnPropertyDescriptor: (target, key) => Reflect.getOwnPropertyDescriptor(target, key) ??
      (key in getParent() ? { configurable: true, enumerable: true, writable: true, value: Reflect.get(getParent(), key) } : undefined),
  });
}

/**
 * Pure-TypeScript port of Path of Building's `ModDB`.
 * Stores modifiers keyed by canonical stat name and evaluates them against
 * bitmask `ModFlag`, `KeywordFlag`, and `ModTag` contexts.
 */
export class ModDB {
  private readonly store = new Map<string, Mod[]>();
  private inheritedMoreMods: Set<Mod> | null = null;
  // Flattened clones retain the original override scopes without reordering numeric buckets.
  private overridePriorities: Map<Mod, number> | null = null;

  constructor(readonly parent?: ModDB) {
    if (parent) {
      // Only explicit context is inherited: derived conditions must evaluate against the child.
      this.evalContext = Object.assign({ ...parent.evalContext }, {
        ...(parent.evalContext.skillTypes ? { skillTypes: { ...parent.evalContext.skillTypes } } : {}),
        conditions: inheritExplicitRecord(() => parent.evalContext.conditions),
        multipliers: inheritExplicitRecord(() => parent.evalContext.multipliers),
        stats: inheritExplicitRecord(() => parent.evalContext.stats),
      });
    }
  }

  /** Zero-copy modifier overlay. Keep the parent stable while evaluating a candidate. */
  createChild(): ModDB { return new ModDB(this); }

  private hasConditionVar(name: string): boolean {
    return this.conditionModVars.has(name) || Boolean(this.parent?.hasConditionVar(name));
  }

  private hasMultiplierVar(name: string): boolean {
    return this.multiplierModVars.has(name) || Boolean(this.parent?.hasMultiplierVar(name));
  }

  private bucket(name: string): Iterable<Mod> | undefined {
    const inherited = this.parent?.bucket(name);
    const own = this.store.get(name);
    if (!inherited) return own;
    if (!own) return inherited;
    return (function* () { yield* inherited; yield* own; })();
  }

  private getInheritedMoreMods(): Set<Mod> | null {
    return this.inheritedMoreMods ?? this.parent?.getInheritedMoreMods() ?? null;
  }

  private findOverride(names: string | readonly string[], flags: number, keywordFlags: number, ctx: ModEvalContext): number | null {
    const nameList = typeof names === 'string' ? [names] : names;
    for (let db: ModDB | undefined = this; db; db = db.parent) {
      let priority = Infinity;
      let value: number | null = null;
      for (const name of nameList) {
        for (const mod of db.store.get(name) ?? []) {
          if (mod.type !== 'OVERRIDE' || typeof mod.value !== 'number' || !this.matches(mod, flags, keywordFlags)) continue;
          const rank = db.overridePriorities?.get(mod) ?? 0;
          if (rank >= priority) continue;
          const evaluated = evaluateModTags(mod, ctx);
          if (!evaluated.active) continue;
          priority = rank;
          value = applyModTagEval(mod.value, evaluated);
        }
      }
      if (value !== null) return value;
    }
    return null;
  }

  // Damage and PhysicalDamage multipliers round independently in the skill ModList and its parent ModDB.
  separateInheritedDamageMultipliers(): void {
    this.inheritedMoreMods = new Set(
      this.entriesByPrefix('')
        .flatMap(([, mods]) => mods)
        .filter((mod) => mod.type === 'MORE' && (mod.name === 'Damage' || mod.name === 'PhysicalDamage')),
    );
  }

  private evalContext: ModEvalContext = createEmptyEvalContext();
  private readonly conditionModVars = new Set<string>();
  private readonly multiplierModVars = new Set<string>();
  private readonly activeDynamicKeys = new Set<string>();
  private dynamicEvalView: ModEvalContext | null = null;
  private readonly queryEvalViews = new Map<string, ModEvalContext>();

  setCondition(name: string, value: boolean): void {
    this.evalContext.conditions[name] = value;
  }

  setMultiplier(name: string, value: number): void {
    this.evalContext.multipliers[name] = value;
  }

  setStat(name: string, value: number): void {
    this.evalContext.stats[name] = value;
  }

  setEvalContext(ctx: ModEvalContext): void {
    this.evalContext = {
      ...ctx,
      conditions: { ...ctx.conditions },
      multipliers: { ...ctx.multipliers },
      stats: { ...ctx.stats },
      ...(ctx.skillTypes ? { skillTypes: { ...ctx.skillTypes } } : {}),
      ...(ctx.socketedIn !== undefined ? { socketedIn: ctx.socketedIn } : {}),
    };
    if (this.parent) {
      this.evalContext.conditions = inheritExplicitRecord(() => this.parent!.evalContext.conditions, this.evalContext.conditions);
      this.evalContext.multipliers = inheritExplicitRecord(() => this.parent!.evalContext.multipliers, this.evalContext.multipliers);
      this.evalContext.stats = inheritExplicitRecord(() => this.parent!.evalContext.stats, this.evalContext.stats);
    }
    this.dynamicEvalView = null; this.queryEvalViews.clear();
  }

  getEvalContext(): ModEvalContext {
    return this.getEffectiveEvalContext();
  }

  private getEffectiveEvalContext(): ModEvalContext {
    if (!this.parent && this.conditionModVars.size === 0 && this.multiplierModVars.size === 0) {
      return this.evalContext;
    }
    if (this.dynamicEvalView) {
      return this.dynamicEvalView;
    }

    const baseCtx = this.evalContext;
    const conditionsProxy =
      (this.parent || this.conditionModVars.size > 0)
        ? new Proxy(baseCtx.conditions, {
            get: (target, prop, receiver) => {
              const direct = Reflect.get(target, prop, receiver);
              if (direct) return direct;
              if (typeof prop === 'string' && this.hasConditionVar(prop)) {
                return this.evalDynamicCondition(prop);
              }
              return direct;
            },
          })
        : baseCtx.conditions;

    const multipliersProxy =
      (this.parent || this.multiplierModVars.size > 0)
        ? new Proxy(baseCtx.multipliers, {
            get: (target, prop, receiver) => {
              const direct = Reflect.get(target, prop, receiver) as number | undefined;
              if (typeof prop === 'string' && this.hasMultiplierVar(prop)) {
                return this.evalDynamicMultiplier(prop, direct);
              }
              return direct;
            },
          })
        : baseCtx.multipliers;

    this.dynamicEvalView = {
      ...baseCtx,
      conditions: conditionsProxy,
      multipliers: multipliersProxy,
      stats: baseCtx.stats,
      ...(baseCtx.skillTypes ? { skillTypes: baseCtx.skillTypes } : {}),
      ...(baseCtx.socketedIn !== undefined ? { socketedIn: baseCtx.socketedIn } : {}),
    };
    return this.dynamicEvalView;
  }

  private getQueryEvalContext(flags: number, keywordFlags: number): ModEvalContext {
    const key = `${flags}:${keywordFlags}`;
    const cached = this.queryEvalViews.get(key);
    if (cached) return cached;
    const context = Object.create(this.getEffectiveEvalContext()) as ModEvalContext;
    context.modFlags = flags; context.keywordFlags = keywordFlags;
    if (this.parent || this.conditionModVars.size) context.conditions = new Proxy(this.evalContext.conditions, {
      get: (target, prop) => target[String(prop)] || (typeof prop === 'string' && this.hasConditionVar(prop)
        ? this.evalDynamicCondition(prop, context) : target[String(prop)]),
    });
    if (this.parent || this.multiplierModVars.size) context.multipliers = new Proxy(this.evalContext.multipliers, {
      get: (target, prop) => typeof prop === 'string' && this.hasMultiplierVar(prop)
        ? this.evalDynamicMultiplier(prop, target[prop], context) : target[String(prop)],
    });
    this.queryEvalViews.set(key, context);
    return context;
  }

  private evalDynamicCondition(condVar: string, ctx = this.getEffectiveEvalContext()): boolean {
    const guardKey = `C:${condVar}`;
    if (this.activeDynamicKeys.has(guardKey)) return false;
    this.activeDynamicKeys.add(guardKey);
    try {
      const checkBucket = (name: string): boolean => {
        const bucket = this.bucket(name);
        if (!bucket) return false;
        for (const mod of bucket) {
          if (mod.type === 'FLAG' && mod.value === true && this.matches(mod, ctx.modFlags ?? 0, ctx.keywordFlags ?? 0)) {
            const evalRes = evaluateModTags(mod, ctx);
            if (evalRes.active) return true;
          }
        }
        return false;
      };
      if (checkBucket(`Condition:${condVar}`)) return true;
      if (condVar === 'Shocked' && checkBucket('Condition:AlreadyShocked')) return true;
      return false;
    } finally {
      this.activeDynamicKeys.delete(guardKey);
    }
  }

  private evalDynamicMultiplier(multVar: string, direct: number | undefined, ctx = this.getEffectiveEvalContext()): number | undefined {
    const guardKey = `M:${multVar}`;
    if (this.activeDynamicKeys.has(guardKey)) return direct;
    this.activeDynamicKeys.add(guardKey);
    try {
      const bucket = this.bucket(`Multiplier:${multVar}`);
      if (!bucket) {
        if (direct === undefined && multVar === 'TotalCharges') {
          return (
            (ctx.multipliers.PowerCharge ?? 0) +
            (ctx.multipliers.FrenzyCharge ?? 0) +
            (ctx.multipliers.EnduranceCharge ?? 0)
          );
        }
        return direct;
      }
      const overrideVal = this.findOverride(`Multiplier:${multVar}`, ctx.modFlags ?? 0, ctx.keywordFlags ?? 0, ctx);
      let storeSum = 0;
      for (const mod of bucket) {
        if (typeof mod.value !== 'number' || !this.matches(mod, ctx.modFlags ?? 0, ctx.keywordFlags ?? 0)) continue;
        if (mod.type === 'BASE') {
          const evalRes = evaluateModTags(mod, ctx);
          if (evalRes.active) {
            storeSum += applyModTagEval(mod.value, evalRes);
          }
        }
      }
      if (overrideVal !== null) {
        return overrideVal;
      }
      // Configuration/setMultiplier values retain the established explicit override contract.
      return direct ?? storeSum;
    } finally {
      this.activeDynamicKeys.delete(guardKey);
    }
  }

  /** Inspection includes inherited records without exposing a mutable parent bucket. */
  rawMods(name: string): readonly Mod[] {
    return [...(this.bucket(name) ?? [])];
  }

  /** Replace a synthetic BASE contribution locally, cancelling inherited values
   * without changing the objects held by another DB or flattened clone. */
  setDerivedBase(mod: Mod & { sourceId: string; value: number }, legacy: string): void {
    const matches = (other: Mod) => other.type === 'BASE' &&
      (other.sourceId === undefined ? other.source === legacy : other.sourceId === mod.sourceId);
    const own = this.store.get(mod.name);
    if (own) this.store.set(mod.name, own.filter(other => !matches(other)));
    const inherited = this.parent?.rawMods(mod.name).filter(matches)
      .reduce((sum, other) => sum + Number(other.value), 0) ?? 0;
    if (mod.value !== inherited) this.addMod({ ...mod, value: mod.value - inherited });
  }

  addMod(mod: Mod): void {
    let bucket = this.store.get(mod.name);
    if (!bucket) {
      bucket = [];
      this.store.set(mod.name, bucket);
    }
    bucket.push(mod);

    // Ensure derived composite multipliers (e.g. TotalCharges = Power + Frenzy + Endurance)
    // activate the lazy dynamic eval view even when no explicit `Multiplier:*` mod is stored.
    if (mod.tags) {
      for (const tag of mod.tags) {
        if (tag.type === 'Multiplier' && tag.var === 'TotalCharges') {
          const wasEmpty = this.multiplierModVars.size === 0;
          this.multiplierModVars.add('TotalCharges');
          if (wasEmpty) { this.dynamicEvalView = null; this.queryEvalViews.clear(); }
        }
      }
    }

    // Store-derived values remain live; only setters/configuration own explicit context.
    if (mod.name.startsWith('Condition:') && mod.type === 'FLAG') {
      const name = mod.name.slice('Condition:'.length);
      this.conditionModVars.add(name);
      if (name === 'AlreadyShocked') this.conditionModVars.add('Shocked');
      this.dynamicEvalView = null; this.queryEvalViews.clear();
    } else if (mod.name.startsWith('Multiplier:') && (mod.type === 'BASE' || mod.type === 'OVERRIDE')) {
      this.multiplierModVars.add(mod.name.slice('Multiplier:'.length));
      this.dynamicEvalView = null; this.queryEvalViews.clear();
    }
  }

  addMods(mods: readonly Mod[]): void {
    for (const mod of mods) {
      this.addMod(mod);
    }
  }

  /**
   * Merges all matching `MORE` modifiers originating from a specific equipment slot source prefix
   * (e.g. `Item (Gloves): `) in-place into a single modifier with `mergedValue` so equipment bonus
   * scaling (upstream `CalcSetup.lua:1278-1305` `combinedList:MergeMod(mod, true)`) updates the
   * slot's own `MORE` factor rather than appending an independent multiplicative `MORE` modifier.
   */
  mergeSlotMoreMod(
    slotSourcePrefix: string,
    template: Mod,
    mergedValue: number,
    scaledSource: string,
  ): boolean {
    const bucket = this.store.get(template.name);
    if (!bucket) return false;
    const targetTags = JSON.stringify(template.tags ?? []);
    let firstMatchIdx = -1;
    for (let i = 0; i < bucket.length; i++) {
      const cur = bucket[i]!;
      if (
        cur.type !== 'MORE' ||
        (template.sourceId === undefined
          ? cur.sourceId !== undefined || !cur.source.startsWith(slotSourcePrefix)
          : cur.sourceId !== template.sourceId) ||
        cur.sourceNodeId !== template.sourceNodeId ||
        JSON.stringify(cur.condition) !== JSON.stringify(template.condition) ||
        cur.flags !== template.flags ||
        cur.keywordFlags !== template.keywordFlags ||
        (cur.target ?? '') !== (template.target ?? '') ||
        (cur.omniDiv ?? '') !== (template.omniDiv ?? '') ||
        JSON.stringify(cur.tags ?? []) !== targetTags
      ) {
        continue;
      }
      if (firstMatchIdx === -1) {
        firstMatchIdx = i;
        bucket[i] = { ...cur, value: mergedValue, source: scaledSource };
      } else {
        bucket.splice(i, 1);
        i--;
      }
    }
    return firstMatchIdx !== -1;
  }

  clone(): ModDB {
    const copy = new ModDB();
    // Keep reference-based override priority and inherited MORE membership
    // attached to the copied records, including flattened child scopes.
    const inherited = this.getInheritedMoreMods();
    const copies = this.parent || this.overridePriorities || inherited ? new Map<Mod, Mod>() : undefined;
    function copyMod(mod: Mod) {
      const existing = copies?.get(mod);
      if (existing) return existing;
      const record = { ...mod };
      if (mod.condition) record.condition = { ...mod.condition };
      if (mod.tags) record.tags = mod.tags.map(tag => {
        const result = { ...tag };
        // Only lists and distance ramps contain nested mutable data.
        for (const key in result) {
          const field = Reflect.get(result, key);
          if (Array.isArray(field)) Reflect.set(result, key, field.map(v => Array.isArray(v) ? [...v] : v));
        }
        return result;
      });
      copies?.set(mod, record);
      return record;
    }
    const chain: ModDB[] = [];
    for (let db: ModDB | undefined = this; db; db = db.parent) chain.push(db);
    for (let i = chain.length - 1; i >= 0; i--) {
      for (const [key, list] of chain[i]!.store) {
        const bucket = copy.store.get(key);
        if (bucket) bucket.push(...list.map(copyMod));
        else copy.store.set(key, list.map(copyMod));
      }
    }
    for (let db: ModDB | undefined = this; db; db = db.parent) {
      for (const v of db.conditionModVars) copy.conditionModVars.add(v);
      for (const v of db.multiplierModVars) copy.multiplierModVars.add(v);
    }
    if (chain.length > 1 || this.overridePriorities) {
      const priorities = new Map<Mod, number>();
      let nextPriority = 0;
      for (const db of chain) {
        const overrides = [...db.store.values()].flat().filter(mod => mod.type === 'OVERRIDE');
        const ranks = [...new Set(overrides.map(mod => db.overridePriorities?.get(mod) ?? 0))].sort((a, b) => a - b);
        for (const rank of ranks) {
          for (const mod of overrides) if ((db.overridePriorities?.get(mod) ?? 0) === rank) priorities.set(copyMod(mod), nextPriority);
          nextPriority++;
        }
      }
      copy.overridePriorities = priorities.size ? priorities : null;
    }
    copy.inheritedMoreMods = inherited ? new Set([...inherited].map(copyMod)) : null;
    const ctx = this.evalContext;
    // Actor rows may be live query proxies, which structuredClone cannot copy.
    function copyActors<T>(rows: Record<string, Record<string, T>>) {
      return Object.fromEntries(Object.entries(rows).map(([actor, row]) => [actor, { ...row }]));
    }
    copy.setEvalContext({
      ...ctx,
      ...(ctx.actorStats && { actorStats: copyActors(ctx.actorStats) }),
      ...(ctx.actorConditions && { actorConditions: copyActors(ctx.actorConditions) }),
      ...(ctx.items && { items: structuredClone(ctx.items) }),
      ...(ctx.baseFlags && { baseFlags: { ...ctx.baseFlags } }),
      ...(ctx.skillNameAliases && { skillNameAliases: [...ctx.skillNameAliases] }),
      ...(ctx.monsterTags && { monsterTags: [...ctx.monsterTags] }),
    });
    return copy;
  }

  /**
   * Returns a lightweight ModDB containing only this DB's `Condition:*` and `Multiplier:*`
   * providers (preserving parent-to-child OVERRIDE precedence via `overridePriorities`) and
   * its current `evalContext`.
   */
  cloneDynamicContext(
    exclude?: ((source: string) => boolean) | { excludeSource?: (source: string) => boolean; excludeMod?: (mod: Mod) => boolean },
  ): ModDB {
    const isExcluded =
      typeof exclude === 'function'
        ? (mod: Mod) => exclude(mod.source)
        : exclude
          ? (mod: Mod) => Boolean(exclude.excludeSource?.(mod.source) || exclude.excludeMod?.(mod))
          : undefined;
    const copy = new ModDB();
    const chain: ModDB[] = [];
    for (let db: ModDB | undefined = this; db; db = db.parent) chain.push(db);
    for (let i = chain.length - 1; i >= 0; i--) {
      for (const [key, list] of chain[i]!.store) {
        if (!key.startsWith('Condition:') && !key.startsWith('Multiplier:')) continue;
        const filtered = isExcluded ? list.filter((mod) => !isExcluded(mod)) : list;
        if (filtered.length > 0) copy.addMods(filtered);
      }
    }
    if (chain.length > 1 || this.overridePriorities) {
      const priorities = new Map<Mod, number>();
      let nextPriority = 0;
      for (const db of chain) {
        const overrides: Mod[] = [];
        for (const [key, list] of db.store) {
          if (!key.startsWith('Condition:') && !key.startsWith('Multiplier:')) continue;
          for (const mod of list) {
            if (mod.type === 'OVERRIDE' && (!isExcluded || !isExcluded(mod))) {
              overrides.push(mod);
            }
          }
        }
        const ranks = [...new Set(overrides.map((mod) => db.overridePriorities?.get(mod) ?? 0))].sort((a, b) => a - b);
        for (const rank of ranks) {
          for (const mod of overrides) {
            if ((db.overridePriorities?.get(mod) ?? 0) === rank) priorities.set(mod, nextPriority);
          }
          nextPriority++;
        }
      }
      copy.overridePriorities = priorities.size ? priorities : null;
    }
    copy.setEvalContext(this.evalContext);
    return copy;
  }

  entriesByPrefix(prefix: string): Array<[string, Mod[]]> {
    const out: Array<[string, Mod[]]> = [];
    if (!this.parent) {
      for (const [key, list] of this.store) if (key.startsWith(prefix)) out.push([key, list]);
      return out;
    }
    const keys = new Set(this.parent.entriesByPrefix(prefix).map(([key]) => key));
    for (const key of this.store.keys()) if (key.startsWith(prefix)) keys.add(key);
    for (const key of keys) {
      // Child inspection never hands out an inherited mutable bucket.
      out.push([key, this.parent ? [...this.bucket(key)!] : this.store.get(key)!]);
    }
    return out;
  }

  private matches(mod: Mod, flags: number, keywordFlags: number): boolean {
    let reqFlags = mod.flags;
    if (reqFlags !== 0) {
      const hitOrAilmentFlag = ModFlag.Hit | ModFlag.Ailment;
      if ((reqFlags & hitOrAilmentFlag) === hitOrAilmentFlag) {
        if ((flags & hitOrAilmentFlag) === 0) return false;
        reqFlags &= ~hitOrAilmentFlag;
      }
      const atkOrSpellFlag = ModFlag.Attack | ModFlag.Spell;
      if ((reqFlags & atkOrSpellFlag) === atkOrSpellFlag) {
        if ((flags & atkOrSpellFlag) === 0) return false;
        reqFlags &= ~atkOrSpellFlag;
      }
      if (reqFlags !== 0 && (reqFlags & flags) !== reqFlags) {
        return false;
      }
    }
    let reqKw = mod.keywordFlags;
    if (reqKw !== 0) {
      if ((reqKw & KEYWORD_FLAG_MATCH_ALL) !== 0) {
        const exactKw = reqKw & ~KEYWORD_FLAG_MATCH_ALL;
        if (exactKw !== 0 && (exactKw & keywordFlags) !== exactKw) {
          return false;
        }
      } else {
        const hitOrAilment = KeywordFlag.Hit | KeywordFlag.Ailment;
        if ((reqKw & hitOrAilment) === hitOrAilment) {
          if ((keywordFlags & hitOrAilment) === 0) return false;
          reqKw &= ~hitOrAilment;
        }
        const atkOrSpell = KeywordFlag.Attack | KeywordFlag.Spell;
        if ((reqKw & atkOrSpell) === atkOrSpell) {
          if ((keywordFlags & atkOrSpell) === 0) return false;
          reqKw &= ~atkOrSpell;
        }
        const trapOrMine = KeywordFlag.Trap | KeywordFlag.Mine;
        if ((reqKw & trapOrMine) === trapOrMine) {
          if ((keywordFlags & trapOrMine) === 0) return false;
          reqKw &= ~trapOrMine;
        }
        const ailmentsMask = KeywordFlag.Ignite | KeywordFlag.Bleed | KeywordFlag.Poison;
        const reqAilments = reqKw & ailmentsMask;
        if (reqAilments !== 0 && (reqAilments & (reqAilments - 1)) !== 0) {
          if ((keywordFlags & reqAilments) === 0) return false;
          reqKw &= ~reqAilments;
        }
        const eleMask = KeywordFlag.Fire | KeywordFlag.Cold | KeywordFlag.Lightning;
        const reqEle = reqKw & eleMask;
        if (reqEle !== 0 && (reqEle & (reqEle - 1)) !== 0) {
          if ((keywordFlags & reqEle) === 0) return false;
          reqKw &= ~reqEle;
        }
        if (reqKw !== 0 && (reqKw & keywordFlags) !== reqKw) {
          return false;
        }
      }
    }
    return true;
  }

  private *collect(
    names: string | readonly string[],
    flags = 0,
    keywordFlags = 0,
  ): IterableIterator<Mod> {
    const nameList = typeof names === 'string' ? [names] : names;
    for (const name of nameList) {
      const bucket = this.bucket(name);
      if (!bucket) continue;
      for (const mod of bucket) {
        if (this.matches(mod, flags, keywordFlags)) {
          yield mod;
        }
      }
    }
  }

  sum(
    modType: 'BASE' | 'INC',
    names: string | readonly string[],
    flags = 0,
    keywordFlags = 0,
  ): number {
    const ctx = this.getQueryEvalContext(flags, keywordFlags);
    let total = 0;
    for (const mod of this.collect(names, flags, keywordFlags)) {
      if (mod.type === modType && typeof mod.value === 'number') {
        const evalRes = evaluateModTags(mod, ctx);
        if (!evalRes.active) continue;
        total += applyModTagEval(mod.value, evalRes);
      }
    }
    return total;
  }

  /**
   * Sums strictly positive `BASE` or `INC` modifiers (used for PoE 2 `UnaffectedBySlows`
   * ActionSpeed semantics where negative slows are ignored while positive buffs like
   * reversed Chill still apply).
   */
  sumPositive(
    modType: 'BASE' | 'INC',
    names: string | readonly string[],
    flags = 0,
    keywordFlags = 0,
  ): number {
    const ctx = this.getQueryEvalContext(flags, keywordFlags);
    let total = 0;
    for (const mod of this.collect(names, flags, keywordFlags)) {
      if (mod.type === modType && typeof mod.value === 'number') {
        const evalRes = evaluateModTags(mod, ctx);
        if (!evalRes.active) continue;
        const v = applyModTagEval(mod.value, evalRes);
        if (v > 0) total += v;
      }
    }
    return total;
  }

  /**
   * Sums attribute modifiers for PoE 1 Crystallised Omniscience, dividing multi-attribute
   * modifiers (`omniDiv: 2 | 3`) so each `+all Attributes` / `+% increased/reduced Attributes`
   * / dual-attribute modifier contributes exactly once across Str/Dex/Int.
   */
  sumOmni(modType: 'BASE' | 'INC', names: readonly string[]): number {
    const ctx = this.getQueryEvalContext(0, 0);
    let total = 0;
    for (const mod of this.collect(names, 0, 0)) {
      if (mod.type === modType && typeof mod.value === 'number') {
        const evalRes = evaluateModTags(mod, ctx);
        if (!evalRes.active) continue;
        const v = applyModTagEval(mod.value, evalRes);
        total += v / (mod.omniDiv ?? 1);
      }
    }
    return total;
  }

  /**
   * Evaluates `MORE` attribute multipliers for PoE 1 Crystallised Omniscience without
   * double/triple-multiplying sibling mods from the same logical multi-attribute line,
   * while preserving distinct logical lines and matching PoB `ModList:MoreInternal`
   * nearest-percent bucket rounding.
   */
  moreOmni(names: readonly string[]): number {
    const ctx = this.getQueryEvalContext(0, 0);
    let result = 1;
    const seenGroups = new Set<string>();
    const seenFallback = new Set<string>();
    for (const mod of this.collect(names, 0, 0)) {
      if (mod.type !== 'MORE' || typeof mod.value !== 'number') continue;
      const evalRes = evaluateModTags(mod, ctx);
      if (!evalRes.active) continue;
      const v = applyModTagEval(mod.value, evalRes);
      if (mod.omniDiv && mod.omniDiv > 1) {
        if (mod.omniGroupId !== undefined) {
          const key = JSON.stringify([mod.sourceId ?? mod.source, mod.sourceNodeId, mod.omniGroupId, mod.target]);
          if (seenGroups.has(key)) continue;
          seenGroups.add(key);
        } else {
          const key = JSON.stringify([mod.sourceId, mod.sourceId === undefined ? mod.source : undefined,
            mod.sourceNodeId, mod.target, mod.flags, mod.keywordFlags, mod.condition, mod.tags, v, mod.omniDiv]);
          if (seenFallback.has(key)) continue;
          seenFallback.add(key);
        }
      }
      result *= 1 + v / 100;
    }
    result = Math.max(0, result);
    return Math.floor(result * 100 + 0.5) / 100;
  }

  more(
    names: string | readonly string[],
    flags = 0,
    keywordFlags = 0,
  ): number {
    // Matches official PoB ModList:MoreInternal — each stat bucket's product is rounded to the nearest percent
    const ctx = this.getQueryEvalContext(flags, keywordFlags);
    const nameList = typeof names === 'string' ? [names] : names;
    let result = 1;
    for (const name of nameList) {
      const bucket = this.bucket(name);
      if (!bucket) continue;
      let modResult = 1;
      let inheritedResult = 1;
      for (const mod of bucket) {
        if (
          mod.type === 'MORE' &&
          typeof mod.value === 'number' &&
          this.matches(mod, flags, keywordFlags)
        ) {
          const evalRes = evaluateModTags(mod, ctx);
          if (!evalRes.active) continue;
          const effectiveVal = applyModTagEval(mod.value, evalRes);
          if (this.getInheritedMoreMods()?.has(mod)) inheritedResult *= 1 + effectiveVal / 100;
          else modResult *= 1 + effectiveVal / 100;
        }
      }
      modResult = Math.max(0, modResult);
      if (name === 'SupportManaMultiplier' || name === 'ReservationMultiplier') {
        result = Math.floor(result * modResult * 10000 + 1e-9) / 10000;
        if (this.getInheritedMoreMods()) {
          result = Math.floor(result * Math.max(0, inheritedResult) * 10000 + 1e-9) / 10000;
        }
      } else {
        result *= (Math.floor(modResult * 100 + 0.5) / 100) *
          (Math.floor(Math.max(0, inheritedResult) * 100 + 0.5) / 100);
      }
    }
    return Math.max(0, result);
  }

  flag(names: string | readonly string[], flags = 0, keywordFlags = 0): boolean {
    const ctx = this.getQueryEvalContext(flags, keywordFlags);
    for (const mod of this.collect(names, flags, keywordFlags)) {
      if (mod.type === 'FLAG' && mod.value === true) {
        const evalRes = evaluateModTags(mod, ctx);
        if (evalRes.active) {
          return true;
        }
      }
    }
    return false;
  }

  override(names: string | readonly string[], flags = 0, keywordFlags = 0): number | null {
    // Upstream checks the local scope across all requested names before consulting its parent.
    return this.findOverride(names, flags, keywordFlags, this.getQueryEvalContext(flags, keywordFlags));
  }

  max(
    names: string | readonly string[],
    flags = 0,
    keywordFlags = 0,
  ): number | null {
    const ctx = this.getQueryEvalContext(flags, keywordFlags);
    let best: number | null = null;
    for (const mod of this.collect(names, flags, keywordFlags)) {
      if (mod.type === 'MAX' && typeof mod.value === 'number') {
        const evalRes = evaluateModTags(mod, ctx);
        if (!evalRes.active) continue;
        const val = applyModTagEval(mod.value, evalRes);
        if (best === null || val > best) {
          best = val;
        }
      }
    }
    return best;
  }

  /**
   * Computes `base * (1 + incPct / 100) * moreMultiplier`, respecting OVERRIDE if present,
   * and returns full source attribution for the Calcs breakdown panel.
   */
  calcStatTotal(names: string | readonly string[], flags = 0, keywordFlags = 0): number {
    return this.evaluateStat(names, flags, keywordFlags, false).total;
  }

  calcStat(names: string | readonly string[], flags = 0, keywordFlags = 0): EvaluatedStat {
    return this.evaluateStat(names, flags, keywordFlags, true);
  }

  private evaluateStat(
    names: string | readonly string[],
    flags = 0,
    keywordFlags = 0,
    includeSources = true,
  ): EvaluatedStat {
    const ctx = this.getQueryEvalContext(flags, keywordFlags);
    const nameList = typeof names === 'string' ? [names] : names;
    let base = 0;
    let incPct = 0;
    let moreMultiplier = 1;
    let overrideVal = this.parent || this.overridePriorities ? this.findOverride(names, flags, keywordFlags, ctx) : null;
    const sources: EvaluatedStat['sources'] = includeSources ? [] : EMPTY_SOURCES;

    for (const name of nameList) {
      const bucket = this.bucket(name);
      if (!bucket) continue;
      let bucketMore = 1;
      let hasBucketMore = false;
      for (const mod of bucket) {
        if (typeof mod.value !== 'number' || !this.matches(mod, flags, keywordFlags)) continue;
        const evalRes = evaluateModTags(mod, ctx);
        if (!evalRes.active) continue;
        const effectiveVal = applyModTagEval(mod.value, evalRes);
        if (mod.tags && mod.tags.length > 0 && effectiveVal === 0 && mod.type !== 'OVERRIDE') {
          continue;
        }

        if (mod.type === 'BASE') {
          base += effectiveVal;
        } else if (mod.type === 'INC') {
          incPct += effectiveVal;
        } else if (mod.type === 'MORE') {
          bucketMore *= 1 + effectiveVal / 100;
          hasBucketMore = true;
        } else if (mod.type === 'OVERRIDE') {
          if (overrideVal === null) {
            overrideVal = effectiveVal;
          }
        } else {
          continue;
        }
        if (includeSources) {
          sources.push({ source: mod.source, sourceId: mod.sourceId, type: mod.type, value: effectiveVal, nodeId: mod.sourceNodeId,
            ...(mod.actor && { actor: mod.actor }), ...(mod.target && { target: mod.target }),
            ...(mod.sourceSlot && { sourceSlot: mod.sourceSlot }), ...(mod.sourceWeaponSet && { sourceWeaponSet: mod.sourceWeaponSet }),
            ...(mod.sourceImplicit && { sourceImplicit: true }),
            ...(mod.sourceLine !== undefined && { sourceLine: mod.sourceLine }),
            ...(mod.grantLineKey && { grantLineKey: mod.grantLineKey }) });
        }
      }
      if (hasBucketMore) {
        bucketMore = Math.max(0, bucketMore);
        moreMultiplier *= Math.floor(bucketMore * 100 + 0.5) / 100;
      }
    }

    moreMultiplier = this.getInheritedMoreMods() ? this.more(names, flags, keywordFlags) : Math.max(0, moreMultiplier);
    const total =
      overrideVal !== null
        ? overrideVal
        : Math.max(0, base * (1 + incPct / 100) * moreMultiplier);

    return { base, incPct, moreMultiplier, total, sources };
  }
}

/** Upstream CalcPerform calculates attributes twice to resolve cross-attribute predicates. */
export function evaluateAttributesTwoPass(db: ModDB): { str: number; dex: number; int: number } {
  let str = 0, dex = 0, int = 0;
  for (let pass = 0; pass < 2; pass++) {
    str = Math.max(0, Math.round(db.calcStatTotal('Str'))); db.setStat('Str', str);
    dex = Math.max(0, Math.round(db.calcStatTotal('Dex'))); db.setStat('Dex', dex);
    int = Math.max(0, Math.round(db.calcStatTotal('Int'))); db.setStat('Int', int);
    const sorted = [str, dex, int].sort((a, b) => a - b);
    db.setStat('LowestAttr', sorted[0]!); db.setStat('LowestAttribute', sorted[0]!);
    const conditions = {
      TwoHighestAttributesEqual: sorted[1] === sorted[2],
      DexHigherThanInt: dex > int, StrHigherThanInt: str > int,
      IntHigherThanDex: int > dex, StrHigherThanDex: str > dex,
      IntHigherThanStr: int > str, DexHigherThanStr: dex > str,
      StrHighestAttribute: str >= dex && str >= int,
      IntHighestAttribute: int >= str && int >= dex,
      DexHighestAttribute: dex >= str && dex >= int,
      IntSingleHighestAttribute: int > str && int > dex,
      DexSingleHighestAttribute: dex > str && dex > int,
    };
    for (const [name, value] of Object.entries(conditions)) db.setCondition(name, value);
  }
  return { str, dex, int };
}

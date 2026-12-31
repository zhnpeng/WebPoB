/**
 * Strict verification entry only. Production setup/defence/offence modules
 * must never import this module at runtime.
 */
import type { GameId, Mod, WeaponSetId } from '@webpob/core';
import { ModDB } from './modDb.js';
import type { ModEvalContext } from './modTagEval.js';

export const phases = ['seed', 'presence_preliminary', 'preCurse', 'effects',
  'pools_conditions', 'defence_activation_offence'] as const;
export type Phase = typeof phases[number];
export interface PhaseDependencyContract {
  phase: Phase;
  reads: readonly string[];
  writes: readonly string[];
  provisional: readonly string[];
  invalidates: readonly Phase[];
  allowedReplay: readonly Phase[];
}

const actorInputs = ['mods.*', 'conditions.*', 'multipliers.*'];
const context = [...actorInputs, 'stats.*'];
const charges = Object.entries({ Power: 'Absorption', Frenzy: 'Affliction', Endurance: 'Brutal' }).flatMap(([name, alt]) => [
  'stats.' + alt + 'Charges', 'stats.' + alt + 'ChargesMin', 'stats.' + alt + 'ChargesMax',
  'multipliers.' + alt + 'Charge',
  ...[name + 'ChargesMax', name + 'ChargeMax', 'Max' + name + 'Charge', 'Max' + name + 'Charges',
    name + 'Charges'].flatMap(key => ['stats.' + key, 'multipliers.' + key]),
  'stats.' + name + 'ChargesCurrent', 'stats.' + name + 'ChargesMin',
  'multipliers.' + name + 'Charge', 'multipliers.Removable' + name + 'Charge',
  'conditions.Consumed' + name + 'ChargeRecently',
]);
const pools = ['stats.Life', 'stats.Mana', 'stats.EnergyShield', 'stats.Spirit',
  'stats.LifeUnreserved', 'stats.ManaUnreserved'];
const suffix = (phase: Phase) => phases.slice(phases.indexOf(phase));

export const phaseContract: readonly PhaseDependencyContract[] = [
  { phase: 'seed', reads: ['build.*', ...actorInputs], writes: ['sources', ...context],
    provisional: [], invalidates: suffix('presence_preliminary'), allowedReplay: [] },
  { phase: 'presence_preliminary', reads: ['sources', 'presence', ...context],
    writes: ['candidates', ...context], provisional: pools, invalidates: suffix('preCurse'), allowedReplay: [] },
  { phase: 'preCurse', reads: ['candidates', ...context],
    writes: [...charges, 'stats.Rage', 'multipliers.Rage', 'multipliers.RageMax',
      'conditions.HaveMaximumRage', 'mods.MaxPowerCharges', 'mods.MaxFrenzyCharges', 'mods.MaxEnduranceCharges'],
    provisional: charges, invalidates: suffix('effects'), allowedReplay: ['presence_preliminary'] },
  { phase: 'effects', reads: ['candidates', ...charges, ...context],
    writes: ['stats.EnemyCurseLimit', 'reservations', 'curses', ...context], provisional: [],
    invalidates: suffix('pools_conditions'), allowedReplay: ['presence_preliminary', 'preCurse'] },
  { phase: 'pools_conditions', reads: ['reservations', 'curses', ...context],
    writes: [...pools, ...charges, 'conditions.LowMana', 'conditions.LowLife', 'conditions.FullLife', ...context],
    provisional: [], invalidates: ['defence_activation_offence'],
    allowedReplay: ['presence_preliminary', 'preCurse', 'effects'] },
  { phase: 'defence_activation_offence', reads: [...pools, ...charges, ...context],
    writes: ['activation', 'presence', 'output', ...context], provisional: [],
    invalidates: suffix('presence_preliminary'), allowedReplay: suffix('presence_preliminary') },
];

interface Scope {
  game: GameId;
  set: WeaponSetId;
  epoch: number;
  actor: string;
  actionKey?: string;
}
type Namespace = 'stats' | 'conditions' | 'multipliers' | 'mods';
type Step = { phase: Phase; sourceId: string };
type Read = Step & { key: string; value: unknown; current: () => unknown };
const format = (value: unknown) => value === undefined ? '<missing>' : JSON.stringify(value);

/** Monitor the actual fields read by a derived result, including accesses
 * inside cached query views. Check snapshots at publication boundaries so
 * edits through a mutable bucket are visible even without a setter call. */
export class StrictPhaseRun {
  private current?: Step;
  private reads: Read[] = [];
  private steps: Step[] = [];
  private dirty?: { read: Read; writer: Step; value: unknown };
  private muted = false;
  private temporaryConditions = new Map<ModDB, Set<string>>();
  private nextScope = 0;

  constructor(private readonly contracts = phaseContract) {}

  private contract(phase: Phase) {
    const contract = this.contracts.find(c => c.phase === phase);
    if (!contract) throw new Error('Undeclared phase ' + phase);
    return contract;
  }

  private quiet<T>(fn: () => T): T {
    const before = this.muted;
    this.muted = true;
    try { return fn(); } finally { this.muted = before; }
  }

  private record(scope: Scope, ns: Namespace, name: string, current: () => unknown) {
    if (this.muted || !this.current) return;
    const path = ns + '.' + name;
    const key = [scope.game, scope.set, scope.epoch, 'actor=' + scope.actor, scope.actionKey, path].join('/');
    const { reads } = this.contract(this.current.phase);
    if (!reads.includes(path) && !reads.includes(ns + '.*')) throw new Error(
      'Undeclared read ' + key + ' in ' + this.current.phase + ' sourceId=' + this.current.sourceId);
    this.reads.push({ ...this.current, key, current, value: this.quiet(current) });
  }

  private write(ns: Namespace, key: PropertyKey) {
    if (!this.current || this.muted || typeof key !== 'string') return;
    const { writes } = this.contract(this.current.phase);
    if (!writes.includes(ns + '.' + key) && !writes.includes(ns + '.*')) throw new Error(
      `Undeclared write ${ns}.${key} in ${this.current.phase} sourceId=${this.current.sourceId}`);
  }

  private inspect(writer: Step) {
    this.quiet(() => {
      for (const read of this.reads) {
        if (this.dirty && phases.indexOf(this.dirty.read.phase) <= phases.indexOf(read.phase)) continue;
        const value = read.current();
        if (!Object.is(read.value, value)) this.dirty = { read, writer, value };
      }
    });
  }

  stage<T>(phase: Phase, sourceId: string, derive: () => T): T {
    const step = { phase, sourceId };
    const previous = this.steps.at(-1);
    if (previous && phases.indexOf(previous.phase) > phases.indexOf(phase)) {
      throw new Error('Use replay to replace ' + phase);
    }
    this.current = step;
    try {
      const result = derive();
      this.inspect(step);
      this.steps.push(step);
      return result;
    } finally { this.current = undefined; }
  }

  /** Replace all previously published consumers starting at the dirty phase.
   * The callback must execute the complete suffix from a clean checkpoint. */
  replay<T>(from: Phase, recalculate: () => T): T {
    const last = this.steps.at(-1);
    const before = (step: Step) => phases.indexOf(step.phase) < phases.indexOf(from);
    if (!last || !this.contract(last.phase).allowedReplay.includes(from) ||
        (this.dirty && before(this.dirty.read))) throw new Error('Invalid replay from ' + from);
    const suffix = this.steps.filter(step => !before(step));
    const saved = { steps: this.steps, reads: this.reads, dirty: this.dirty };
    this.steps = this.steps.filter(before);
    this.reads = this.reads.filter(before);
    this.dirty = undefined;
    const start = this.steps.length;
    try {
      const result = recalculate();
      const replaced = this.steps.slice(start);
      for (const step of suffix) {
        const index = replaced.findIndex(s => s.phase === step.phase && s.sourceId === step.sourceId);
        if (index < 0) throw new Error('Incomplete replay of ' + step.phase + ' sourceId=' + step.sourceId);
        replaced.splice(index, 1);
      }
      return result;
    } catch (error) {
      Object.assign(this, saved);
      throw error;
    }
  }

  publish() {
    if (!this.dirty) return;
    const { read, value, writer } = this.dirty;
    throw new Error(`Late write ${read.key} ${format(read.value)} -> ${format(value)} ` +
      `read=${read.phase} sourceId=${read.sourceId} write=${writer.phase} sourceId=${writer.sourceId}`);
  }

  withCondition<T>(db: ModDB, key: string, value: boolean, fn: () => T): T {
    const conditions = this.quiet(() => db.getEvalContext().conditions);
    const old = Object.getOwnPropertyDescriptor(conditions, key);
    const outer = this.temporaryConditions.get(db);
    this.temporaryConditions.set(db, new Set([...(outer ?? []), key]));
    try {
      db.setCondition(key, value);
      return fn();
    } finally {
      if (old) Object.defineProperty(conditions, key, old);
      else delete conditions[key];
      if (outer) this.temporaryConditions.set(db, outer);
      else this.temporaryConditions.delete(db);
    }
  }

  /** Instrument the backing records, not just sum(). ModDB's private
   * query cache and the public context share those same records. */
  wrap(scope: Scope, db = new ModDB()): ModDB {
    const internals = db as unknown as {
      evalContext: ModEvalContext;
      store: Map<string, Mod[]>;
    };
    const install = () => {
      const ctx = internals.evalContext;
      const watch = <T extends object>(target: T, ns: Namespace, get: () => T | undefined, actor = scope.actor) => {
        const access = (key: PropertyKey, presence: boolean) => {
          if (typeof key !== 'string' || (ns === 'conditions' && this.temporaryConditions.get(db)?.has(key))) return;
          this.record({ ...scope, actor }, ns, key, () => {
            const record = get();
            return presence ? !!record && key in record : record && Reflect.get(record, key);
          });
        };
        return new Proxy(target, {
          get: (t, key, receiver) => { access(key, false); return Reflect.get(t, key, receiver); },
          has: (t, key) => { access(key, true); return Reflect.has(t, key); },
          set: (t, key, value) => {
            if (!(ns === 'conditions' && this.temporaryConditions.get(db)?.has(String(key)))) this.write(ns, key);
            return Reflect.set(t, key, value);
          },
          deleteProperty: (t, key) => { this.write(ns, key); return Reflect.deleteProperty(t, key); },
        });
      };
      ctx.stats = watch(ctx.stats, 'stats', () => internals.evalContext.stats);
      ctx.conditions = watch(ctx.conditions, 'conditions', () => internals.evalContext.conditions);
      ctx.multipliers = watch(ctx.multipliers, 'multipliers', () => internals.evalContext.multipliers);
      for (const [actor, row] of Object.entries(ctx.actorStats ?? {})) {
        ctx.actorStats![actor] = watch(row, 'stats', () => internals.evalContext.actorStats?.[actor], actor);
      }
      for (const [actor, row] of Object.entries(ctx.actorConditions ?? {})) {
        ctx.actorConditions![actor] = watch(row, 'conditions', () => internals.evalContext.actorConditions?.[actor], actor);
      }
    };
    const set = db.setEvalContext.bind(db);
    db.setEvalContext = ctx => this.quiet(() => {
      set({ ...ctx, actorStats: { ...ctx.actorStats }, actorConditions: { ...ctx.actorConditions } });
      install();
    });
    const store = internals.store;
    const get = store.get.bind(store);
    store.get = name => {
      this.record(scope, 'mods', name, () => JSON.stringify(get(name) ?? []));
      return get(name);
    };
    const add = db.addMod.bind(db);
    db.addMod = mod => {
      this.write('mods', mod.name);
      this.quiet(() => add(mod));
    };
    const replace = db.setDerivedBase.bind(db);
    db.setDerivedBase = (mod, legacy) => {
      this.write('mods', mod.name);
      this.quiet(() => replace(mod, legacy));
    };
    const merge = db.mergeSlotMoreMod.bind(db);
    db.mergeSlotMoreMod = (...args) => {
      this.write('mods', args[1].name);
      return this.quiet(() => merge(...args));
    };
    const clone = db.clone.bind(db);
    const child = db.createChild.bind(db);
    db.clone = () => this.wrap({ ...scope, epoch: ++this.nextScope + scope.epoch }, this.quiet(clone));
    db.createChild = () => this.wrap({ ...scope, actionKey: 'child-' + ++this.nextScope }, this.quiet(child));
    this.quiet(() => {
      if (internals.evalContext.actorStats) internals.evalContext.actorStats = { ...internals.evalContext.actorStats };
      if (internals.evalContext.actorConditions) internals.evalContext.actorConditions = { ...internals.evalContext.actorConditions };
      install();
      // Rebuild cached views if the caller handed us a previously queried DB.
      Reflect.set(db, 'dynamicEvalView', null);
      Reflect.get(db, 'queryEvalViews').clear();
    });
    return db;
  }
}

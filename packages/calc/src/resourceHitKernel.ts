/** Post-mitigation damage only. Vectors use Physical, Lightning, Cold, Fire, Chaos. */
export const hitTypes = ['Physical', 'Lightning', 'Cold', 'Fire', 'Chaos'] as const;
export const resources = ['Life', 'Mana', 'EnergyShield'] as const;
export type Resource = typeof resources[number];
type Pools = Readonly<Partial<Record<Resource, number>>>;
type Vector = readonly number[];
export interface RecoupRule {
  readonly resource: Resource;
  readonly duration: number;
  /** Fractions after all recovery modifiers. Pseudo-recoup has its own clock. */
  readonly byType?: Vector;
  readonly mitigatedPhysical?: number;
  readonly preventedByType?: Vector;
}
export interface HitOptions {
  readonly life: number;
  readonly es?: number;
  readonly mana?: number;
  readonly ward?: number;
  readonly wardBypass?: number;
  readonly wardBypassBelow?: number;
  readonly wardRate?: number;
  readonly persistentWard?: boolean;
  readonly wardRechargeFaster?: number;
  readonly esBypass?: Vector;
  readonly mom?: Vector;
  readonly eldritchBattery?: boolean;
  readonly chaosNotDouble?: boolean;
  readonly eternalLife?: boolean;
  readonly halfLife?: number;
  readonly prevent?: number;
  readonly preventBelowHalf?: number;
  readonly lossFraction?: number;
  readonly belowHalfLossFraction?: number;
  readonly dissolution?: boolean;
  readonly minion?: number;
  readonly redirect?: number;
  readonly frostShield?: number;
  readonly frostRate?: number;
  readonly aegis?: Vector;
  readonly elementalAegis?: number;
  readonly sharedAegis?: number;
  readonly guards?: Vector;
  readonly guardRates?: Vector;
  readonly guard?: number;
  readonly guardRate?: number;
  readonly nightguard?: number;
  readonly darkness?: number;
  readonly netRate?: Pools;
  readonly recharge?: Pools;
  readonly rechargeDelay?: Pools;
  readonly recoup?: readonly RecoupRule[];
}
export interface HitRules extends HitOptions {
  readonly game: 'poe1' | 'poe2';
  readonly barrierOrder: Vector;
  readonly poolOrder: Vector;
  readonly esCost: Vector;
  readonly momRounding: 'ceil' | 'continuous';
  readonly wardMode: 'break' | 'runic';
  readonly wardDelay: number;
}
interface Event {
  readonly until: number;
  readonly resource: Resource;
  readonly rate: number;
}
export interface HitState {
  readonly t: number;
  readonly alive: boolean;
  readonly lifeRemaining: number;
  readonly esRemaining: number;
  readonly manaRemaining: number;
  readonly wardRemaining: number;
  readonly wardAt: number;
  readonly guardRemaining: number;
  readonly guards: Vector;
  readonly aegis: Vector;
  readonly sharedAegis: number;
  readonly elementalAegis: number;
  readonly frostShieldRemaining: number;
  readonly minionRemaining: number;
  readonly darknessRemaining: number;
  readonly nightguardRemaining: number;
  readonly damageReserved: number;
  readonly unreserveAt: number;
  readonly rechargeAt: Pools;
  readonly recoup: readonly Event[];
  readonly delayed: readonly Event[];
}
export interface HitOutcome {
  readonly avoidWardBreak?: boolean;
  /** Oracle-only damage weighting. Capacity is always spent at full size. */
  readonly wardEffect?: number;
  readonly noNightguard?: boolean;
  readonly instantaneous?: boolean;
  readonly preventedByType?: Vector;
}
const clamp = (x: number, cap = 1) => Math.max(0, Math.min(cap, x));
const vector = (v?: Vector) => hitTypes.map((_, i) => Math.max(0, v?.[i] ?? 0));
export function initialHitState(r: HitRules): HitState {
  return {
    t: 0, alive: r.life > 0, lifeRemaining: Math.max(0, r.life),
    esRemaining: r.es ?? 0, manaRemaining: r.mana ?? 0,
    wardRemaining: r.ward ?? 0, wardAt: Infinity,
    guardRemaining: r.guard ?? 0, guards: vector(r.guards),
    aegis: vector(r.aegis), sharedAegis: r.sharedAegis ?? 0, elementalAegis: r.elementalAegis ?? 0,
    minionRemaining: r.minion ?? 0, frostShieldRemaining: r.frostShield ?? 0,
    nightguardRemaining: r.nightguard ?? 0, darknessRemaining: r.darkness ?? 0,
    damageReserved: 0, unreserveAt: Infinity, rechargeAt: {}, recoup: [], delayed: [],
  };
}

/** Between deadlines each slope is constant. Saturating at the end of such
 * an interval is exact, since no overflow can be used by another resource. */
export function advanceTo(r: HitRules, state: HitState, t: number): HitState {
  if (!state.alive || t === state.t) return state;
  if (!Number.isFinite(t) || t < state.t) throw new RangeError('Invalid hit time');
  const s = { ...state };
  const events = [...s.recoup, ...s.delayed].sort((a, b) => a.until - b.until);
  const active = { Life: 0, Mana: 0, EnergyShield: 0 };
  for (const e of events) active[e.resource] += e.rate;
  let cursor = 0;
  while (s.t < t) {
    let end = Math.min(t, events[cursor]?.until ?? Infinity, s.wardAt, s.unreserveAt);
    const rate = (key: Resource) => {
      const at = s.rechargeAt[key] ?? Infinity;
      if (at > s.t) end = Math.min(end, at);
      return active[key] + (r.netRate?.[key] ?? 0) + (at <= s.t ? r.recharge?.[key] ?? 0 : 0);
    };
    const life = rate('Life'), mana = rate('Mana'), es = rate('EnergyShield');
    const death = life < 0 ? s.t + s.lifeRemaining / -life : Infinity;
    const dt = Math.min(death, end) - s.t;
    s.lifeRemaining = clamp(s.lifeRemaining + life * dt, r.life - s.damageReserved);
    s.manaRemaining = clamp(s.manaRemaining + mana * dt, r.mana ?? 0);
    s.esRemaining = clamp(s.esRemaining + es * dt, r.es ?? 0);
    if (r.wardMode === 'runic') s.wardRemaining = clamp(s.wardRemaining + (r.wardRate ?? 0) * dt, r.ward ?? 0);
    if (death <= end || !s.lifeRemaining) {
      return { ...s, t: s.t + dt, lifeRemaining: 0, alive: false, recoup: [], delayed: [] };
    }
    s.t = end;
    while (events[cursor] && events[cursor]!.until <= end) {
      const e = events[cursor++]!;
      active[e.resource] -= e.rate;
    }
    if (s.wardAt <= end) {
      s.wardRemaining = r.ward ?? 0;
      s.wardAt = Infinity;
    }
    if (s.unreserveAt <= end) {
      s.lifeRemaining += s.damageReserved;
      s.damageReserved = 0;
      s.unreserveAt = Infinity;
    }
  }
  s.recoup = s.recoup.filter(e => e.until > t);
  s.delayed = s.delayed.filter(e => e.until > t);
  return s;
}

function emptyRow(damage: number) {
  return {
    damage, minion: 0, frost: 0, recoupable: 0, aegis: 0, elementalAegis: 0, sharedAegis: 0,
    guard: 0, sharedGuard: 0, ward: 0, darkness: 0, es: 0, esSpent: 0, mana: 0,
    nightguard: 0, life: 0, prevented: 0, belowHalf: 0, eternal: 0, runicWard: 0, overkill: 0, rounding: 0,
  };
}
export interface HitLedger {
  readonly byType: readonly Readonly<ReturnType<typeof emptyRow>>[];
  readonly recoupable: number;
  readonly prevented: number;
  readonly delayed: number;
  readonly overkill: number;
  readonly survived: boolean;
}
export function lifeHitPool(r: HitRules, life: number) {
  const low = Math.min(life, r.halfLife ?? r.life / 2);
  return (life - low + low / Math.max(1e-12, 1 - clamp(r.preventBelowHalf ?? 0))) /
    Math.max(1e-12, 1 - clamp(r.prevent ?? 0));
}

export function recoupTotal(rule: RecoupRule, recoupable: Vector, prevented?: Vector) {
  return recoupable.reduce((sum, value, i) => sum + value * (rule.byType?.[i] ?? 0) +
    (prevented?.[i] ?? 0) * (rule.preventedByType?.[i] ?? 0), 0) +
    (prevented?.[0] ?? 0) * (rule.mitigatedPhysical ?? 0);
}

export function applyHit(r: HitRules, state: HitState, damage: Vector, outcome: HitOutcome = {}):
  { state: HitState; ledger: HitLedger } {
  const remaining = vector(damage);
  const rows = remaining.map(emptyRow);
  if (!state.alive) {
    for (const row of rows) row.overkill = row.damage;
    return { state, ledger: { byType: rows, survived: false, recoupable: 0, prevented: 0,
      delayed: 0, overkill: remaining.reduce((a, b) => a + b, 0) } };
  }
  const s = { ...state, aegis: [...state.aegis], guards: [...state.guards] };
  const poe1 = r.game === 'poe1';
  const wardApplies = remaining.reduce((a, b) => a + b, 0) >= s.wardRemaining * (r.wardBypassBelow ?? 0);
  const balance = (x: number) => poe1 ? Math.floor(x) : x;
  let recoupable = 0;
  // Barriers never consult Life, ES or Mana, so this pass also preserves
  // PoE 1's forward order when the resource pass runs forward.
  for (const i of r.barrierOrder) {
    const row = rows[i]!;
    let d = row.damage;
    if (!d) continue;
    const take = (cap: number, rate = 1) => {
      const amount = Math.min(cap, d * clamp(rate));
      d -= amount;
      return amount;
    };
    row.minion = take(s.minionRemaining, r.redirect ?? 0);
    s.minionRemaining = balance(s.minionRemaining - row.minion);
    row.frost = take(s.frostShieldRemaining, r.frostRate ?? 0);
    s.frostShieldRemaining = balance(s.frostShieldRemaining - row.frost);
    recoupable += row.recoupable = d;
    s.aegis[i]! -= row.aegis = take(s.aegis[i]!);
    if (i > 0 && i < 4) s.elementalAegis -= row.elementalAegis = take(s.elementalAegis);
    s.sharedAegis -= row.sharedAegis = take(s.sharedAegis);
    row.guard = take(s.guards[i]!, r.guardRates?.[i] ?? 0);
    s.guards[i] = balance(s.guards[i]! - row.guard);
    row.sharedGuard = take(s.guardRemaining, r.guardRate ?? 1);
    s.guardRemaining = balance(s.guardRemaining - row.sharedGuard);
    if (r.wardMode === 'break' && wardApplies) {
      const spent = Math.min(s.wardRemaining, d * clamp(1 - (r.wardBypass ?? 0)));
      s.wardRemaining -= spent;
      row.ward = spent * clamp(outcome.wardEffect ?? 1);
      d -= row.ward;
    }
    s.darknessRemaining -= row.darkness = take(s.darknessRemaining);
    remaining[i] = d;
  }
  if (r.wardMode === 'break' && s.wardRemaining < state.wardRemaining) {
    if (r.persistentWard || outcome.avoidWardBreak) s.wardRemaining = state.wardRemaining;
    else {
      s.wardRemaining = 0;
      s.wardAt = s.t + r.wardDelay;
    }
  }

  let prevented = 0, delayed = 0, overkill = 0;
  const initialLifePool = lifeHitPool(r, state.lifeRemaining);
  for (const i of r.poolOrder) {
    let d = remaining[i]!;
    if (!d) continue;
    const row = rows[i]!;
    const bypass = clamp(r.esBypass?.[i] ?? 0);
    const cost = r.esCost[i]!;
    const mom = clamp(r.mom?.[i] ?? 0);
    // Nightguard can qualify for a larger hit than the remaining Life alone.
    const lifePool = poe1 ? initialLifePool : Math.max(lifeHitPool(r, s.lifeRemaining), s.nightguardRemaining);
    const maxMom = mom === 1 ? Infinity : lifePool * mom / (1 - mom);
    const combined = lifePool + Math.min(maxMom, poe1 ? state.manaRemaining : s.manaRemaining);
    let manaLimit = maxMom;
    const round = r.momRounding === 'ceil' ? Math.ceil : (x: number) => x;
    if (r.eldritchBattery) {
      const limit = bypass === 1 ? 0 : Math.floor(Math.min(state.esRemaining,
        maxMom * (1 - bypass), combined / (1 - (1 - bypass) * mom) - combined));
      manaLimit -= limit;
      const share = round(d * mom);
      row.es = Math.min(s.esRemaining, Math.max(0, limit - (state.esRemaining - s.esRemaining)), round(share * (1 - bypass)));
      row.mana = share - row.es;
    } else {
      if (r.eternalLife && s.esRemaining > 0) {
        const covered = Math.min(d, s.esRemaining / cost / (1 - bypass));
        row.es = covered * (1 - bypass);
        row.eternal = covered - row.es;
      } else {
        const limit = bypass > 0 ? combined * (cost / bypass - 1) : Infinity;
        const available = poe1 ? Math.max(0, Math.floor(limit) - (state.esRemaining - s.esRemaining)) : limit;
        row.es = Math.min(d * (1 - bypass), Math.min(s.esRemaining, available) / cost);
      }
      row.mana = round((d - row.es - row.eternal) * mom);
    }
    row.esSpent = row.es * cost;
    s.esRemaining = Math.max(0, s.esRemaining - row.esSpent);
    const available = poe1 ? Math.max(0, Math.floor(manaLimit) - (state.manaRemaining - s.manaRemaining)) : manaLimit;
    row.mana = Math.min(s.manaRemaining, available, row.mana);
    s.manaRemaining -= row.mana;
    d -= row.es + row.eternal + row.mana;
    row.rounding = Math.min(0, d);
    d = Math.max(0, d);
    const runic = r.wardMode === 'runic' && !r.wardBypass ? s.wardRemaining : 0;
    const eligible = Math.min(d, lifeHitPool(r, s.lifeRemaining) + runic);
    row.prevented = eligible * clamp(r.prevent ?? 0);
    const above = Math.max(0, s.lifeRemaining - (r.halfLife ?? r.life / 2));
    row.belowHalf = Math.max(0, eligible - row.prevented - above) * clamp(r.preventBelowHalf ?? 0);
    const loss = d - row.prevented - row.belowHalf;
    row.runicWard = Math.min(runic, Math.max(0, loss - Math.max(0, s.lifeRemaining - 1)));
    s.wardRemaining -= row.runicWard;
    row.life = Math.min(s.lifeRemaining, loss - row.runicWard);
    s.lifeRemaining -= row.life;
    row.overkill = Math.max(0, loss - row.runicWard - row.life);
    overkill += row.overkill;
    prevented += row.prevented + row.belowHalf + row.eternal;
    delayed += row.prevented * (r.lossFraction ?? 0) + row.belowHalf * (r.belowHalfLossFraction ?? 0);
  }
  const esLoss = state.esRemaining - s.esRemaining;
  const lifeLoss = state.lifeRemaining - s.lifeRemaining;
  const qualifying = esLoss + lifeLoss + overkill;
  if (!outcome.noNightguard && s.nightguardRemaining > 0 && qualifying <= s.nightguardRemaining + 1e-9) {
    s.nightguardRemaining = Math.max(0, s.nightguardRemaining - qualifying);
    s.esRemaining = state.esRemaining;
    s.lifeRemaining = state.lifeRemaining;
    for (const row of rows) {
      row.nightguard = row.es + row.life + row.overkill;
      row.es = row.esSpent = row.life = row.overkill = 0;
    }
    overkill = 0;
  }
  if (r.dissolution && recoupable > 0) {
    s.damageReserved += state.lifeRemaining - s.lifeRemaining;
    s.unreserveAt = s.t + 2;
  }
  s.alive = s.lifeRemaining > 0;
  if (s.alive && !outcome.instantaneous) {
    const at = { ...s.rechargeAt };
    if (s.lifeRemaining < state.lifeRemaining) at.Life = s.t + (r.rechargeDelay?.Life ?? 0);
    if (s.esRemaining < state.esRemaining) at.EnergyShield = s.t + (r.rechargeDelay?.EnergyShield ?? 0);
    if (s.manaRemaining < state.manaRemaining) at.Mana = s.t + (r.rechargeDelay?.Mana ?? 0);
    s.rechargeAt = at;
    if (delayed > 0) s.delayed = [...s.delayed, { until: s.t + 4, resource: 'Life', rate: -delayed / 4 }];
    if (r.recoup?.length) {
      const queue = [...s.recoup];
      const base = rows.map(row => row.recoupable);
      for (const rule of r.recoup) {
        const total = recoupTotal(rule, base, outcome.preventedByType);
        if (total > 0 && rule.duration > 0) queue.push({
          until: s.t + rule.duration, resource: rule.resource, rate: total / rule.duration,
        });
      }
      s.recoup = queue.sort((a, b) => a.until - b.until);
    }
  }
  return { state: s, ledger: { byType: rows, recoupable, prevented, delayed, overkill, survived: s.alive } };
}

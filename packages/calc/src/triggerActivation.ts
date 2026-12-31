import { computeTriggeredSkillRate } from './triggerCadenceEngine.js';
import type { GroupActiveSkill } from './poe2/poe2SupportGrantedSkills.js';
import type { Build, CalcAllyPresenceState, GameId, SkillGroup, WeaponSetId } from '@webpob/core';

export type Key = string;
export type Actor = 'player' | 'companion' | 'minion' | 'totem' | 'trap' | 'mine' | 'brand' | 'mirage';
export type Reason = 'disabled' | 'wrong_set' | 'missing_grant' | 'weapon_requirement'
  | 'unbound' | 'invalid_payload' | 'no_source' | 'no_event' | 'capacity'
  | 'spirit' | 'mana' | 'life' | 'full_mana' | 'condition' | 'no_ammo' | 'cycle' | 'duplicate_grant';

export interface Identity {
  game: GameId;
  treeVersion?: string;
  weaponSet: WeaponSetId;
  groupId: string;
  sourceItemId?: string;
  instance: string;
  variant?: string;
  slot: number;
  effectId: string;
  part?: number;
  statSet?: number;
  supportInstanceId?: string;
  executor: Actor;
  branch?: string;
}

export function candidateIdentity(build: Build, group: SkillGroup, { def, inst, grant, supportInstanceId }: GroupActiveSkill): Identity {
  const types = def.skillTypes ?? [];
  const executor = types.includes('RemoteMined') ? 'mine' : types.includes('Trapped') || types.includes('ThrowsTrap') ? 'trap' :
    types.includes('SummonsTotem') || types.includes('Totem') ? 'totem' : types.includes('Brand') ? 'brand' :
    types.includes('Companion') ? 'companion' : def.minionBase && def.id !== 'poe2_skyfall' ? 'minion' : 'player';
  return { game: build.game, treeVersion: build.tree.treeVersion, weaponSet: build.activeWeaponSet,
    sourceItemId: !supportInstanceId && (inst.fromItem || (group.sourceItemId && !group.gems.some(gem => gem.fromItem)))
      ? group.sourceItemId ?? (group.slot && build.equipped[group.slot]) ?? group.source?.match(/^Item:([^:]+)/i)?.[1]
      : undefined,
    groupId: group.id, instance: inst.instanceId, slot: grant?.slot ?? 1,
    variant: inst.variantId, effectId: grant?.effectId ?? def.grantedEffectId ?? def.id,
    part: inst.skillPart ?? group.skillPart, statSet: inst.statSetIndex ?? group.statSetIndex, supportInstanceId, executor };
}

export function activationKey(id: Identity): Key {
  return JSON.stringify([id.game, id.treeVersion, id.weaponSet, id.groupId, id.instance,
    id.variant, id.slot, id.effectId, id.part ?? 1, id.statSet ?? 1, id.supportInstanceId, id.executor, id.branch]);
}

// A socketed action belongs to one editor instance. Item grants instead
// belong to the equipped instance, independently of how many groups mount it.
export function grantOwnerKey(id: Identity): Key | undefined {
  return id.sourceItemId && JSON.stringify(['item', id.game, id.weaponSet, id.sourceItemId,
    id.slot, id.effectId, id.variant, id.part ?? 1, id.statSet ?? 1, id.branch]);
}

export interface Events {
  uses: number; hits: number; crits: number; shocks: number; freezes: number; ignites: number;
}

export type Cadence =
  | { kind: 'native' | 'proxy'; useHz: number }
  | { kind: 'trigger'; clock?: 'coc' | 'spellslinger' | 'cwc'; triggerHz: number; capHz?: number; source?: Key;
      energy?: { cost: number; capacity?: number; perEvent: number; perSec: number; expectedCost: number;
        sourceLabel?: string; message?: string } };

export interface Reservation {
  owner: Key;
  resource: 'spirit' | 'mana' | 'life';
  units: number;
  free: number;
  requested: number;
  paid: number;
  deficit: number;
  blocks: boolean;
}

export type ReservationIntent = Omit<Reservation, 'paid' | 'deficit'>;

// A preview may exceed the pool. Attribute the shortage proportionally for
// diagnostics, without disabling skills in socket order. Percentages enter
// unrounded, so the only ceiling is on the combined pool.
export function settleReservations(intents: readonly ReservationIntent[],
  pools: Record<Reservation['resource'], number>): Reservation[] {
  const ledger: Reservation[] = [];
  for (const resource of ['spirit', 'mana', 'life'] as const) {
    const owners = new Map<string, ReservationIntent>();
    for (const row of intents) {
      if (row.resource === resource && !owners.has(row.owner)) owners.set(row.owner, row);
    }
    const rows = [...owners.values()].sort((a, b) => a.owner < b.owner ? -1 : a.owner > b.owner ? 1 : 0);
    const total = rows.reduce((sum, row) => sum + row.requested, 0);
    const due = Math.ceil(total - 1e-9);
    const available = Math.min(due, Math.max(0, Math.floor(pools[resource])));
    function distribute(values: number[], target: number) {
      const amounts = values.map(Math.floor);
      const remainder = target - amounts.reduce((sum, n) => sum + n, 0);
      const ranked = values.map((n, i) => ({ i, fraction: n - amounts[i]! }))
        .sort((a, b) => b.fraction - a.fraction);
      for (const { i } of ranked.slice(0, remainder)) amounts[i] = amounts[i]! + 1;
      return amounts;
    }
    const requested = distribute(rows.map(r => r.requested), due);
    const paid = distribute(requested.map(n => due ? n * available / due : 0), available);
    rows.forEach((row, i) => ledger.push({ ...row, requested: requested[i]!, paid: paid[i]!,
      deficit: requested[i]! - paid[i]! }));
  }
  return ledger;
}

export interface Edge {
  from: Key;
  to: Key;
  kind: 'grants' | 'supports' | 'wraps' | 'generates' | 'triggers' | 'summons' | 'commands' | 'reserves' | 'sharesCooldown';
  event?: keyof Events;
  accepted: boolean;
  reason?: Reason;
  chance?: number;
  syncCrit?: boolean;
  attackSync?: { cooldown: number; recovery: number; bots: boolean };
}

export interface Activation {
  key: Key;
  actionKey: Key;
  grantOwnerKey?: Key;
  cooldownKey: Key;
  owner: Actor;
  executor: Actor;
  parent?: Key;
  sourceId: string;
  enabled: boolean;
  usable: boolean;
  canDamage: boolean;
  canGenerate: boolean;
  reason?: Reason;
  details: Reason[];
  cadence: Cadence;
  events: Events;
  reservationKeys: Key[];
  temporary: boolean;
  count: number;
  limit?: number;
  nearby: number;
  sacrificeable: number;
  fullDps: boolean;
  contributionKey: Key;
}

type Immutable<T> = { readonly [P in keyof T]: Immutable<T[P]> };
export type TriggerActivationSummary = Immutable<{
  game: GameId;
  activeSet: WeaponSetId;
  defaultSet: WeaponSetId;
  order: Key[];
  byKey: Record<Key, Activation>;
  // Display indices translate to keys only at the UI / legacy API boundary.
  groups: Record<string, Key[]>;
  summons: Record<Key, Key>;
  edges: Edge[];
  reservations: Record<Key, Reservation>;
  presence?: CalcAllyPresenceState;
  companionLife?: number;
  diagnostics: string[];
}>;

export interface Action extends Identity {
  sourceId: string;
  cadence: Cadence;
  reason?: Reason;
  parent?: Key;
  owner?: Actor;
  count?: number;
  limit?: number;
  temporary?: boolean;
  canDamage?: boolean;
  canGenerate?: boolean;
  fullDps?: boolean;
  contributionKey?: Key;
  cooldownKey?: Key;
  events?: Partial<Events>;
  // Linked actions whose cadence is determined by incoming trigger edges.
  linked?: boolean;
  hitsPerUse?: number;
  hitInterval?: number;
  critProbability?: number;
  display?: boolean;
}

export interface ActivationInput {
  game: GameId;
  activeSet: WeaponSetId;
  defaultSet?: WeaponSetId;
  actions: readonly Action[];
  edges?: readonly Edge[];
  reservations?: readonly Reservation[];
  presence?: CalcAllyPresenceState;
  companionLife?: number;
}

export function groupActivation(summary: TriggerActivationSummary | undefined, groupId: string, index = 1) {
  const key = summary?.groups[groupId]?.[index - 1];
  return key ? summary?.byKey[key] : undefined;
}

const emptyEvents = (): Events => ({ uses: 0, hits: 0, crits: 0, shocks: 0, freezes: 0, ignites: 0 });
const hz = (cadence: Cadence) => cadence.kind === 'trigger' ? cadence.triggerHz : cadence.useHz;

// Tarjan over dependencies (consumer -> source) emits producer components first.
// Within a component external events seed a wave. Only edges from an earlier
// wave can fire, so two mutually supporting skills cannot amplify each other.
function components(keys: Key[], incoming: Map<Key, Edge[]>) {
  const stack: Key[] = [], result: Key[][] = [];
  const pending = new Set<Key>();
  const index = new Map<Key, number>(), low = new Map<Key, number>();
  function visit(key: Key) {
    const n = index.size;
    index.set(key, n);
    low.set(key, n);
    stack.push(key);
    pending.add(key);
    for (const { from } of incoming.get(key) ?? []) {
      if (!index.has(from)) {
        visit(from);
        low.set(key, Math.min(low.get(key)!, low.get(from)!));
      } else if (pending.has(from)) low.set(key, Math.min(low.get(key)!, index.get(from)!));
    }
    if (low.get(key) !== n) return;
    const component: Key[] = [];
    do {
      const member = stack.pop()!;
      pending.delete(member);
      component.push(member);
    } while (component.at(-1) !== key);
    result.push(component.sort());
  }
  for (const key of keys) if (!index.has(key)) visit(key);
  return result;
}

function eventRate(source: Activation, edge: Edge, cap: number) {
  const { hits, crits } = source.events;
  if (edge.attackSync) {
    const { cooldown, recovery, bots } = edge.attackSync;
    const { uses } = source.events;
    const sync = computeTriggeredSkillRate({ cooldown, icdrPct: recovery, attackAps: uses,
      attackHitChancePct: edge.event === 'uses' ? 100 : uses > 0 ? 100 * hits / uses : 0,
      attackCritChancePct: edge.event === 'crits' ? hits > 0 ? 100 * crits / hits : 0 : 100 });
    return (sync.syncedTriggerRate ?? sync.effectiveTriggerRate) * (bots ? 2 : 1);
  }
  let rate = source.events[edge.event ?? 'hits'];
  if (edge.syncCrit && hits > 0 && crits > 0 && cap > 0) {
    const intervals = Math.max(1, Math.ceil(hits / cap - 1e-9));
    rate = hits / (intervals - 1 + hits / crits);
  }
  return Math.min(cap, rate * (edge.chance ?? 1));
}

/** Numerical inputs only. No build, actor buses or caches survive the solve. */
export function solveTriggerActivation(input: ActivationInput): TriggerActivationSummary {
  const resolved = solveActions(input);
  // Arbitrate after reservations and trigger dependencies have been evaluated.
  // Re-solve only for mirrors so rejected producers cannot feed downstream events.
  const carriers = new Map<Key, Activation>();
  const duplicates = new Set<Key>();
  for (const key of resolved.order) {
    const node = resolved.byKey[key]!;
    if (!node.grantOwnerKey || !node.usable || !node.count) continue;
    const prior = carriers.get(node.grantOwnerKey);
    if (!prior || (node.fullDps && !prior.fullDps)) {
      if (prior) duplicates.add(prior.key);
      carriers.set(node.grantOwnerKey, node);
    } else duplicates.add(key);
  }
  if (!duplicates.size) return resolved;
  return solveActions({ ...input, actions: input.actions.map(action => duplicates.has(activationKey(action))
    ? { ...action, reason: 'duplicate_grant', fullDps: false } : action) });
}

function solveActions(input: ActivationInput) {
  const actions = new Map(input.actions.map(a => [activationKey(a), a]));
  const order = [...actions.keys()].sort();
  const groups: Record<string, Key[]> = Object.create(null);
  const summons: Record<Key, Key> = Object.create(null);
  const byKey: Record<Key, Activation> = Object.create(null);
  const reservations: Record<Key, Reservation> = Object.create(null);
  const diagnostics: string[] = [];
  const edges = (input.edges ?? []).map(edge => ({ ...edge })).sort((a, b) =>
    a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : a.to > b.to ? 1 : 0);
  const incoming = new Map<Key, Edge[]>();
  for (const edge of edges) {
    if (!edge.accepted) continue;
    if (!actions.has(edge.from) || !actions.has(edge.to)) {
      edge.accepted = false;
      edge.reason = 'missing_grant';
    } else if (edge.kind === 'triggers' || edge.kind === 'summons') {
      if (edge.kind === 'summons') summons[edge.from] = edge.to;
      const list = incoming.get(edge.to) ?? [];
      list.push(edge);
      incoming.set(edge.to, list);
    }
  }
  for (const [key, action] of actions) {
    if (action.display !== false) (groups[action.groupId] ??= []).push(key);
  }
  const costs = new Map<Key, Key[]>();
  for (const row of input.reservations ?? []) {
    const key = JSON.stringify([row.owner, row.resource]);
    if (reservations[key]) continue;
    reservations[key] = { ...row };
    const list = costs.get(row.owner) ?? [];
    list.push(key);
    costs.set(row.owner, list);
  }
  for (const component of components(order, incoming)) {
    const pending = new Set(component);
    const loop = component.length > 1 || incoming.get(component[0]!)?.some(e => e.from === e.to);
    while (pending.size) {
      const wave = new Map<Key, Activation>();
      for (const key of pending) {
        const action = actions.get(key)!;
        const reservationKeys = costs.get(key) ?? [];
        const blocked = reservationKeys.map(k => reservations[k]!).find(r => r.blocks && r.deficit > 0);
        let reason = action.reason ?? blocked?.resource;
        let cadence = { ...action.cadence };
        const links = incoming.get(key) ?? [];
        if (action.parent) {
          const parent = byKey[action.parent];
          if (!parent?.usable || parent.count === 0) reason ??= parent?.reason ?? 'no_event';
        }
        if (!reason && cadence.kind === 'trigger' && action.linked) {
          const cap = cadence.capHz ?? Infinity;
          let best = 0;
          for (const edge of links) {
            const source = byKey[edge.from];
            if (!source?.canGenerate) continue;
            const rate = eventRate(source, edge, cap);
            if (rate > best) {
              best = rate;
              cadence.source = edge.from;
            }
          }
          cadence.triggerHz = best;
          if (!best && loop && links.some(edge => pending.has(edge.from))) continue;
        }
        if (cadence.kind === 'trigger' && !hz(cadence)) reason ??= links.length ? 'no_event' : 'no_source';
        const usable = !reason;
        if (!usable) cadence = cadence.kind === 'trigger' ? { ...cadence, triggerHz: 0 } : { ...cadence, useHz: 0 };
        const uses = hz(cadence);
        const hits = uses && action.hitInterval ? 1 / action.hitInterval : uses * (action.hitsPerUse ?? 1);
        const events = usable ? { ...emptyEvents(), uses, hits, crits: hits * (action.critProbability ?? 0), ...action.events } : emptyEvents();
        const count = usable ? Math.max(0, Math.min(action.count ?? 1, action.limit ?? Infinity)) : 0;
        const ally = action.executor === 'minion' || action.executor === 'companion';
        const grant = grantOwnerKey(action);
        wave.set(key, {
          actionKey: key, grantOwnerKey: grant, cooldownKey: action.cooldownKey ?? key,
          key, sourceId: action.sourceId, executor: action.executor, owner: action.owner ?? 'player',
          parent: action.parent, enabled: reason !== 'disabled', usable, reason, details: reason ? [reason] : [],
          canGenerate: usable && count > 0 && action.canGenerate !== false,
          canDamage: usable && count > 0 && action.canDamage !== false,
          cadence, events, reservationKeys, count, limit: action.limit, temporary: Boolean(action.temporary),
          nearby: ally ? count : 0, sacrificeable: ally && !action.temporary ? count : 0,
          fullDps: Boolean(action.fullDps), contributionKey: grant ?? action.contributionKey ?? key,
        });
      }
      if (!wave.size) {
        for (const key of pending) {
          actions.set(key, { ...actions.get(key)!, reason: 'cycle' });
          diagnostics.push('cycle ' + key);
        }
      }
      for (const [key, value] of wave) {
        for (const edge of incoming.get(key) ?? []) {
          if (!byKey[edge.from] || wave.has(edge.from)) {
            edge.accepted = false;
            edge.reason = 'cycle';
          } else if (!byKey[edge.from]!.canGenerate) {
            edge.accepted = false;
            edge.reason = byKey[edge.from]!.reason ?? 'no_event';
          }
        }
        byKey[key] = value;
        pending.delete(key);
      }
    }
  }
  return { game: input.game, activeSet: input.activeSet, defaultSet: input.defaultSet ?? input.activeSet,
    byKey, order, groups, summons, edges, reservations, presence: input.presence,
    companionLife: input.companionLife, diagnostics };
}

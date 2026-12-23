import { DAMAGE_TYPES, type DamageType } from '@webpob/core';
import type { ModDB } from '../modDb.js';
import type { OffenceCriticalHitResult } from '../offenceCritAndMitigation.js';

export interface Poe2Leech {
  resource: 'Life' | 'Mana' | 'EnergyShield';
  source: 'trap' | 'mine' | 'twoHand' | 'weapon' | 'skill';
  main: number;
  off?: number;
  instant: number;
  duration: number;
  rate: number;
  perHit: number;
  onHit: number;
  onHitRate: number;
}

// PoB 2 monsterLeechResistanceTable, basis points starting at enemy level 31.
const leechResistance = [
  248, 638, 987, 1416, 1835, 2246, 2634, 3013, 3384, 3742, 4077, 4405, 4717, 5022, 5307,
  5453, 5601, 5749, 5892, 6038, 6178, 6314, 6453, 6586, 6718, 6848, 6973, 7097, 7218, 7336,
  7453, 7565, 7674, 7781, 7884, 8003, 8119, 8227, 8332, 8432, 8528, 8619, 8706, 8789, 8867,
  8942, 9013, 9080, 9144, 9204, 9262, 9316, 9367, 9415, 9460, 9502, 9542, 9579, 9613, 9645,
  9675, 9703, 9729, 9752, 9775, 9795, 9814, 9831, 9847, 9861,
];
const DAMAGE_CAP = 40_000;
type Resource = Poe2Leech['resource'];
export type LeechHand = { db: ModDB; flags: number; hit: OffenceCriticalHitResult };
type Roll = { min: number; max: number; avg: number };

function leechPercent(hand: LeechHand, enemy: ModDB, resource: Resource, dt: DamageType, kw: number): number {
  const { db, flags } = hand;
  const elemental = dt === 'Fire' || dt === 'Cold' || dt === 'Lightning';
  if (db.flag('No' + resource + 'LeechFrom' + dt + 'Damage', flags, kw) ||
      (elemental && db.flag('No' + resource + 'LeechFromElementalDamage', flags, kw))) return 0;
  const suffix = 'Damage' + resource + 'Leech';
  const names = [suffix, 'DamageLeech', (resource === 'EnergyShield' ? 'Es' : resource) + 'Leech', dt + suffix];
  if (elemental) names.push('Elemental' + suffix);
  // Query physical mods in this hit's context so conversion preserves all attack,
  // hand and critical-strike conditions, even when physical leech itself is disabled.
  if (dt !== 'Physical' && (db.flag(resource + 'LeechFrom' + dt + 'Damage', flags, kw) ||
      (elemental && db.flag(resource + 'LeechFromElementalDamage', flags, kw)))) names.push('Physical' + suffix);
  return db.sum('BASE', names, flags, kw) + enemy.sum('BASE', 'Self' + suffix, flags, kw) / 100;
}

// PoB2 CalcOffence estimates each damage type's range with all other types
// held at their averages. The cap is shared across the entire hit.
function leechRoll(hand: LeechHand, enemy: ModDB, resource: Resource, kw: number, crit: boolean, totem: boolean): Roll {
  const { db, flags, hit } = hand;
  const result = { min: 0, max: 0, avg: 0 };
  const canLeech = (res: Resource) => !db.flag('CannotGain' + res, flags, kw) &&
    !db.flag('CannotLeech' + res, flags, kw) && !enemy.flag('CannotLeech' + res + 'FromSelf');
  const ghostReaver = db.flag('GhostReaver', flags, kw);
  const fromLife = ghostReaver && resource === 'EnergyShield' && canLeech('Life');
  const direct = canLeech(resource) && !(resource === 'Life' && ghostReaver);
  if (!direct && !fromLife) return result;
  const ranges = hit.leechRanges;
  if (!ranges) return result;
  const minKey = crit ? 'critMin' : 'min';
  const maxKey = crit ? 'critMax' : 'max';
  const midpoint = (dt: DamageType) => {
    const range = ranges[dt];
    return range ? (range[minKey] + range[maxKey]) / 2 : 0;
  };
  const total = DAMAGE_TYPES.reduce((sum, dt) => sum + midpoint(dt), 0);
  for (const dt of DAMAGE_TYPES) {
    const damage = ranges[dt];
    if (!damage || damage[maxKey] <= 0) continue;
    const pct = (res: Resource) => totem
      ? (res === 'Life' ? db.sum('BASE', 'DamageLifeLeechToPlayer', flags, kw) : 0)
      : leechPercent(hand, enemy, res, dt, kw);
    const fraction = ((direct ? pct(resource) : 0) + (fromLife ? pct('Life') : 0)) / 100;
    if (fraction <= 0) continue;
    const others = total - midpoint(dt);
    const capped = (value: number) => value * fraction / Math.max(1, (others + value) / DAMAGE_CAP);
    result.avg += capped(midpoint(dt));
    result.min += capped(damage[minKey]);
    result.max += capped(damage[maxKey]);
  }
  return result;
}

// Expected strongest active roll, including the probability that at least
// one overlapping instance was a critical strike.
function strongest(hit: Roll, crit: Roll, chance: number, count: number) {
  const critCount = crit.max > 0 ? count * chance : 0;
  const active = critCount + (hit.max > 0 ? count * (1 - chance) : 0);
  const critShare = active > 0 ? 1 - (1 - critCount / active) ** Math.max(active, 1) : 0;
  const best = (r: Roll, n: number) => r.min + (r.max - r.min) * (n <= 1 ? 0.5 : n / (1 + n));
  const amount = active > 0 ? best(crit, critCount) * critShare + best(hit, active) * (1 - critShare) : 0;
  return { amount, active };
}

export function computePoe2Leech(input: {
  db: ModDB;
  enemy: ModDB;
  hands: LeechHand[];
  kw: number;
  enemyLevel: number;
  source: Poe2Leech['source'];
  simultaneous: boolean;
  combined: boolean;
  showAverage: boolean;
  hitRate: number;
  totem: boolean;
}): Poe2Leech[] {
  const { db, enemy, hands, kw, enemyLevel, source, simultaneous, combined, showAverage, hitRate, totem } = input;
  const out: Poe2Leech[] = [];
  const resist = (leechResistance[Math.min(enemyLevel, 100) - 31] ?? 0) / 10000;
  const flags = hands[0]!.flags;
  const mult = (names: string | string[]) =>
    Math.max(0, 1 + db.sum('INC', names, flags, kw) / 100) * db.more(names, flags, kw);
  for (const resource of ['Life', 'Mana', 'EnergyShield'] as const) {
    const prefix = resource === 'EnergyShield' ? 'Es' : resource;
    const duration = 1 / Math.max(0.01, mult([resource + 'LeechRate', resource + 'LeechSpeed']));
    const count = showAverage ? 1 : duration * hitRate / (combined ? 1 : hands.length);
    const rolls = hands.map(hand => {
      const prev = Boolean(hand.db.getEvalContext().conditions.CriticalStrike);
      hand.db.setCondition('CriticalStrike', true);
      const crit = leechRoll(hand, enemy, resource, kw, true, totem);
      hand.db.setCondition('CriticalStrike', false);
      const hit = leechRoll(hand, enemy, resource, kw, false, totem);
      hand.db.setCondition('CriticalStrike', prev);
      const chance = hand.hit.critChance / 100;
      const avg = hit.avg * (1 - chance) + crit.avg * chance;
      const damage = hand.hit.totalAvgHit * hand.hit.effectiveCritMultiplier * hand.hit.doubleDamageMult;
      return { hit, crit, chance, avg, damage, ...strongest(hit, crit, chance, count) };
    });
    const main = rolls[0]!;
    const off = rolls[1];
    let avg = main.avg, ongoing = main.amount, active = main.active;
    if (off) {
      if (combined) {
        const combine = (a: number, b: number) =>
          (a * Math.max(1, main.damage / DAMAGE_CAP) + b * Math.max(1, off.damage / DAMAGE_CAP)) /
          Math.max(1, (main.damage + off.damage) / DAMAGE_CAP);
        avg = combine(main.avg, off.avg);
        ongoing = combine(main.amount, off.amount);
        active = Math.max(main.active, off.active);
      } else if (simultaneous) {
        const pool = (a: Roll, b: Roll) => ({ min: (a.min + b.min) / 2, max: (a.max + b.max) / 2, avg: (a.avg + b.avg) / 2 });
        const pooled = strongest(pool(main.hit, off.hit), pool(main.crit, off.crit), (main.chance + off.chance) / 2,
          Math.max(1, main.active) + Math.max(1, off.active));
        avg = (main.avg + off.avg) / (showAverage ? 1 : 2);
        ongoing = Math.max(main.amount, off.amount, main.amount && off.amount ? pooled.amount : 0);
        active = Math.max(main.active, off.active);
      } else {
        avg = (main.avg + off.avg) / 2;
        const sum = main.active + off.active;
        active = showAverage ? sum / 2 : sum;
        ongoing = sum > 0 && (active < 1 || showAverage)
          ? (main.amount * main.active + off.amount * off.active) / sum
          : Math.max(main.amount, off.amount);
      }
    }
    const onHit = totem ? 0 : hands.reduce((gain, hand) => {
      if (hand.db.flag('CannotGain' + resource, hand.flags, kw) ||
          (resource === 'Life' && hand.db.flag('CannotRecoverLifeOutsideLeech', hand.flags, kw))) return gain;
      return gain + hand.db.sum('BASE', resource + 'OnHit', hand.flags, kw)
        + enemy.sum('BASE', 'Self' + resource + 'OnHit', hand.flags, kw);
    }, 0) / (combined ? 1 : hands.length);
    if (!(avg > 0 || onHit > 0)) continue;
    const instantFraction = db.flag('Instant' + resource + 'Leech', flags, kw) ? 1 : Math.min(1, Math.max(0,
      db.sum('BASE', ['Instant' + resource + 'Leech', prefix + 'InstantLeechPct', 'InstantLeechPct'], flags, kw) / 100));
    const scale = mult(resource + 'LeechAmount') * (1 - resist);
    const instant = avg * instantFraction * scale;
    const recovery = db.flag('UnaffectedByNonInstant' + resource + 'Leech', flags, kw)
      ? 0 : mult([resource + 'RecoveryRate', 'RecoveryRate']);
    const overTimeScale = (1 - instantFraction) * scale * recovery;
    const overTime = ongoing * overTimeScale * Math.min(active, 1);
    const rate = overTime / duration + (showAverage ? 0 : instant * hitRate);
    const perHit = instant + (showAverage ? overTime : avg * overTimeScale);
    out.push({ resource, source, main: main.avg, off: off?.avg, instant, duration, rate, perHit, onHit, onHitRate: onHit * hitRate });
  }
  return out;
}

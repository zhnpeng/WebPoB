/** Server-tick quantization and cadence for triggered skills. */
import { clamp, POB_SERVER_TICK_SEC } from './actorRuntimeTypes.js';

/** Cooldown-limited commands and triggers resume on the first eligible server tick. */
export function cooldownTicks(seconds: number, tick = POB_SERVER_TICK_SEC): number {
  return Math.max(1, Math.ceil(seconds / tick - 1e-9));
}

export interface TriggeredSkillRateInput {
  /** Base trigger cooldown in seconds (e.g. `0.15` for PoE 1 Cast On Critical Strike). */
  cooldown: number;
  /** Increased Cooldown Recovery Rate percentage (e.g. `0`, `14`, `52`, `128`). */
  icdrPct?: number;
  /** Optional MORE Cooldown Recovery Rate multiplier (default `1`). */
  moreCdrMult?: number;
  /**
   * Direct trigger source event rate per second (e.g. `attackCritRate` for CoC).
   * If omitted, computed as `attackAps * (attackHitChancePct / 100) * (attackCritChancePct / 100)`.
   */
  attackCritRate?: number;
  /** Optional trigger attack APS (used when `attackCritRate` is omitted or to compute cycle-sync rate). */
  attackAps?: number;
  /** Optional trigger attack hit chance percentage `0..100` (default 100). */
  attackHitChancePct?: number;
  /** Optional trigger attack critical strike chance percentage `0..100` (default 100). */
  attackCritChancePct?: number;
  /** Number of triggered spells sharing this single trigger cooldown/support (default 1). */
  linkedTriggeredSkills?: number;
  /** Official PoB server tick duration in seconds (default `0.033`). */
  serverTickSec?: number;
  /** Simulate attack/tick alignment using PoB 1's 1000-attack rotation model. */
  simulateServerTicks?: boolean;
}

export interface TriggeredSkillRateResult {
  serverTickSec: number;
  rawCooldown: number;
  serverTicks: number;
  effectiveCooldown: number;
  /** Maximum triggers per second allowed by the quantized server-tick cooldown (before dividing by linked spells). */
  triggerCap: number;
  /** Effective trigger source rate per second (e.g. attack crits per second). */
  attackCritRate: number;
  /** Final effective trigger rate per second for one linked triggered skill. */
  effectiveTriggerRate: number;
  /**
   * Optional PoB cycle-desync rate when `attackAps` is supplied:
   * accounts for missed attacks when `attackAps` slightly exceeds `triggerCap` (e.g. attacking every 0.12s on a 0.132s CD).
   */
  syncedTriggerRate?: number;
  /** Minimum ICDR% required to drop to the next faster server-tick breakpoint (`null` if already at 1 tick). */
  nextIcdrBreakpointPct: number | null;
}

/**
 * Official PoB `CalcTriggers.lua` server-tick cooldown quantizer (`0.033s` = 30.303 ticks/sec):
 *
 * - `effectiveCooldown = Math.ceil(cooldown / (1 + icdr/100) / 0.033) * 0.033`
 * - `triggerCap = 1 / effectiveCooldown`
 * - `effectiveTriggerRate = Math.min(triggerCap, attackCritRate) / linkedTriggeredSkills`
 *
 * Reproduces PoE's exact CoC `0.15s` cooldown breakpoints:
 * - `0%` ICDR  -> 5 ticks (`0.165s`, `6.06/s`)
 * - `14%` ICDR -> 4 ticks (`0.132s`, `7.58/s`)
 * - `52%` ICDR -> 3 ticks (`0.099s`, `10.10/s`)
 * - `128%` ICDR -> 2 ticks (`0.066s`, `15.15/s`)
 */
export function computeTriggeredSkillRate(input: TriggeredSkillRateInput): TriggeredSkillRateResult {
  const serverTickSec = input.serverTickSec ?? POB_SERVER_TICK_SEC;
  const icdrPct = Math.max(-99, input.icdrPct ?? 0);
  const moreCdrMult = Math.max(0.01, input.moreCdrMult ?? 1);
  const linked = Math.max(1, Math.floor(input.linkedTriggeredSkills ?? 1));
  const cdrFactor = Math.max(0.01, (1 + icdrPct / 100) * moreCdrMult);

  const hitFrac = clamp(input.attackHitChancePct ?? 100, 0, 100) / 100;
  const critFrac = clamp(input.attackCritChancePct ?? 100, 0, 100) / 100;
  const attackCritRate = Math.max(
    0,
    input.attackCritRate !== undefined
      ? input.attackCritRate
      : (input.attackAps ?? 0) * hitFrac * critFrac,
  );

  if (input.cooldown <= 0) {
    return {
      serverTickSec,
      rawCooldown: 0,
      serverTicks: 0,
      effectiveCooldown: 0,
      triggerCap: Number.POSITIVE_INFINITY,
      attackCritRate,
      effectiveTriggerRate: attackCritRate / linked,
      nextIcdrBreakpointPct: null,
    };
  }

  const rawCooldown = input.cooldown / cdrFactor;
  // Subtract tiny IEEE-754 epsilon so exact multiples like 0.297 / 0.033 don't round up to 10 ticks
  const serverTicks = cooldownTicks(rawCooldown, serverTickSec);
  const effectiveCooldown = serverTicks * serverTickSec;
  const triggerCap = 1 / effectiveCooldown;
  const effectiveTriggerRate = Math.min(triggerCap, attackCritRate) / linked;

  let syncedTriggerRate: number | undefined;
  if (input.attackAps !== undefined && input.attackAps > 0) {
    const atkTime = 1 / input.attackAps;
    const minAttacksPerTrigger = Math.max(1, Math.ceil((effectiveCooldown - 1e-9) / atkTime));
    const syncAps = input.attackAps / minAttacksPerTrigger;
    syncedTriggerRate = Math.min(triggerCap, syncAps * hitFrac * critFrac) / linked;
    if (input.simulateServerTicks) {
      const simulationTime = atkTime * 1000;
      let nextAttack = 0;
      let nextAvailable = 0;
      let triggers = 0;
      while (nextAttack < simulationTime) {
        if (nextAvailable <= nextAttack) {
          triggers++;
          const tickStart = Math.floor(nextAttack / serverTickSec) * serverTickSec;
          nextAvailable = Math.ceil((tickStart + rawCooldown) / serverTickSec) * serverTickSec;
        }
        nextAttack += atkTime;
      }
      // CalcTriggers applies failed trigger attempts as a geometric wait,
      // after simulating cooldown alignment for successful attempts.
      const chance = hitFrac * critFrac;
      syncedTriggerRate = triggers > 0 && chance > 0
        ? 1 / (simulationTime / triggers + atkTime / chance - atkTime) / linked
        : 0;
    }
  }

  let nextIcdrBreakpointPct: number | null = null;
  if (serverTicks > 1) {
    const targetCd = (serverTicks - 1) * serverTickSec;
    const requiredFactor = input.cooldown / (targetCd * moreCdrMult);
    nextIcdrBreakpointPct = Math.max(0, Math.ceil((requiredFactor - 1) * 100 - 1e-9));
  }

  return {
    serverTickSec,
    rawCooldown,
    serverTicks,
    effectiveCooldown,
    triggerCap,
    attackCritRate,
    effectiveTriggerRate,
    ...(syncedTriggerRate !== undefined ? { syncedTriggerRate } : {}),
    nextIcdrBreakpointPct,
  };
}

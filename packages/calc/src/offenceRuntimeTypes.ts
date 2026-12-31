/** Shared contract for recursive single-group offence evaluation. */
import {
  type Build,
  type CalcDefenceOutput,
  type CalcOffenceOutput,
  type GemInstance,
  type Item,
  type Poe2DecaySummary,
} from '@webpob/core';
import type { SpecialUniqueGearResult } from './equipmentAndFlasks.js';
import { type HollowBellInput } from './poe2/martialArtistRuntime.js';
import { type ActorModBuses } from './skillActorRuntime.js';
import type { PostPoolUniqueResult, PreStatUniqueResult } from './uniqueMechanicsRuntime.js';
export interface FullDpsGroupComponents {
  hitDps: number;
  impaleDps: number;
  poisonDps: number;
  spellDotDps: number;
  dotCanStack: boolean;
  causticGroundDps: number;
  burningGroundDps: number;
  /** Hit/Impale portion of Mirage Archer, Sacred Wisps & General's Cry proxy DPS (excludes proxy DoT). */
  mirageAndWispsDps: number;
  /** Poison DoT portion of Mirage Archer & Sacred Wisps proxy DPS (subject to unified DoT cap). */
  mirageAndWispsPoisonDps?: number;
  igniteDps: number;
  bleedDps: number;
  cullMult: number;
  reservationDpsMult: number;
  /** True when component values are already scaled across `activeCount` (e.g. minion totals). */
  alreadyCountScaled?: boolean;
}
export type GroupOffenceCalculator = (
  build: Build,
  baseBuses: ActorModBuses,
  _defence: CalcDefenceOutput,
  mainGroup: Build['skills'][number] | undefined,
  uniqueGearResult?: SpecialUniqueGearResult,
  activePowerCharges?: number,
  squireBridgedSupports?: GemInstance[],
  preUniqueRes?: PreStatUniqueResult,
  postUniqueRes?: PostPoolUniqueResult,
  expandPoe2LocalRunes?: (slot: string, item: Item) => Item,
  hollowBellInput?: HollowBellInput,
  includeBreakdowns?: boolean,
  evaluatingRelicTrigger?: boolean,
  decaySummary?: Poe2DecaySummary,
) => {
  offence: CalcOffenceOutput;
  activeCount: number;
  groupStackingDps?: number;
  fullDpsComponents?: FullDpsGroupComponents;
  minionComponents?: FullDpsGroupComponents;
  attackHitRate?: number;
  attackCritRate?: number;
  bellTriggerRate?: number;
};

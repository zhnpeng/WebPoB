/** Shared contract for recursive single-group offence evaluation. */
import {
  type Build,
  type CalcDefenceOutput,
  type CalcOffenceOutput,
  type GemInstance,
  type Item,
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
  mirageAndWispsDps: number;
  igniteDps: number;
  bleedDps: number;
  cullMult: number;
  reservationDpsMult: number;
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
) => {
  offence: CalcOffenceOutput;
  activeCount: number;
  groupStackingDps?: number;
  fullDpsComponents?: FullDpsGroupComponents;
  attackHitRate?: number;
  attackCritRate?: number;
  bellTriggerRate?: number;
};

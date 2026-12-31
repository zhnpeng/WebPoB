import type { GameId, GemDefinition } from '@webpob/core';
import type { SkillDataMap } from './actorRuntimeTypes.js';

export interface OffencePresentationInput {
  game: GameId;
  activeDef: GemDefinition;
  activeSkillData?: SkillDataMap;
  effectiveSkillTypeSet: ReadonlySet<string>;
  isAttack: boolean;
  externalPreview: boolean;
  effCooldown?: number;
  hitRateForDps: number;
  defaultShowAverage: boolean;
  defaultDisplaySpeed: number;
}

export interface OffencePresentationResult {
  showAverage: boolean;
  displaySpeed: number;
  ailmentRate: number;
  ailmentSinglePreview: boolean;
}

/**
 * Shared contract resolving display mode (`showAverage`, `displaySpeed`) and
 * ailment application cadence (`ailmentRate`, `ailmentSinglePreview`) without
 * leaking game-specific item/enchant presentation hacks into `calcOffence.ts`.
 */
export function resolveOffencePresentation(input: OffencePresentationInput): OffencePresentationResult {
  const ailmentRate =
    input.externalPreview && input.effCooldown && input.effCooldown > 0
      ? 1 / input.effCooldown
      : input.hitRateForDps;
  return {
    showAverage: input.defaultShowAverage,
    displaySpeed: input.defaultDisplaySpeed,
    ailmentRate,
    ailmentSinglePreview: false,
  };
}

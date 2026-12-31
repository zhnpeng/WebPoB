import type { GameId, GemDefinition } from '@webpob/core';
import type { SkillDataMap } from './actorRuntimeTypes.js';

import { isInfernoOnKill } from './poe1/proxyDisplayPoe1.js';
import { poe2TriggerPresentation } from './poe2/triggerPresentationPoe2.js';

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
  if (input.game === 'poe2') return poe2TriggerPresentation(input);
  return {
    showAverage: input.defaultShowAverage || isInfernoOnKill(input.activeDef.id),
    displaySpeed: input.defaultDisplaySpeed,
    ailmentRate: input.hitRateForDps,
    ailmentSinglePreview: false,
  };
}

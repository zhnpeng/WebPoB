import type { OffencePresentationInput, OffencePresentationResult } from '../offencePresentation.js';

export function poe2TriggerPresentation(input: OffencePresentationInput): OffencePresentationResult {
  const storm = input.activeDef.id === 'poe2_stormcaster';
  // An unsourced attack has no hand-local clock. A spell can use its own cooldown.
  const single = input.externalPreview && input.isAttack;
  const rate = input.externalPreview && input.effCooldown && input.effCooldown > 0
    ? 1 / input.effCooldown : input.hitRateForDps;
  return {
    showAverage: storm || input.defaultShowAverage,
    displaySpeed: storm ? 0 : input.defaultDisplaySpeed,
    ailmentRate: single ? 0 : rate,
    ailmentSinglePreview: single,
  };
}

import type { HitOptions, HitRules } from '../resourceHitKernel.js';

export function compilePoe2HitRules(options: HitOptions): HitRules {
  return {
    ...options, game: 'poe2', barrierOrder: [0, 1, 2, 3, 4], poolOrder: [4, 3, 2, 1, 0],
    esCost: [1, 1, 1, 1, options.chaosNotDouble ? 1 : 2], momRounding: 'continuous',
    wardMode: 'runic', wardDelay: Infinity, eldritchBattery: false, dissolution: false,
  };
}

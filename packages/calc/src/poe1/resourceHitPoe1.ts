import type { HitOptions, HitRules } from '../resourceHitKernel.js';

export function compilePoe1HitRules(options: HitOptions): HitRules {
  return {
    ...options, game: 'poe1', barrierOrder: [0, 1, 2, 3, 4], poolOrder: [0, 1, 2, 3, 4],
    esCost: [1, 1, 1, 1, 1], momRounding: 'ceil', eternalLife: false,
    wardMode: 'break', wardDelay: 2 / Math.max(0.01, 1 + (options.wardRechargeFaster ?? 0) / 100),
  };
}

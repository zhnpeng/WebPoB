import { POB_SERVER_TICK_SEC } from '../actorRuntimeTypes.js';
import { cooldownTicks } from '../triggerCadenceEngine.js';

/** Command actions have their own cooldown and hit multiplicity, independent of summon speed. */
export function resolvePoe2CommandCadence(effectId: string, recovery = 1) {
  switch (effectId) {
    case 'HealSkeletonClericMinion':
    case 'SummonSkeletalClericsPlayer':
      // Heal Buff has no hit or critical roll.
      return { speed: 0, hits: 0, damaging: false };
    case 'DeathFromAboveDaemonMinion':
    case 'SupportingFirePlayer': {
      // Death From Above fires six volleys in one command.
      const ticks = cooldownTicks(10 / Math.max(0.01, recovery));
      return { speed: 1 / (ticks * POB_SERVER_TICK_SEC), hits: 6, damaging: true };
    }
    default: return undefined;
  }
}

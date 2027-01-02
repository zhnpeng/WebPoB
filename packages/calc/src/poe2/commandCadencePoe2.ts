import { POB_SERVER_TICK_SEC } from '../actorRuntimeTypes.js';
import { cooldownTicks } from '../triggerCadenceEngine.js';
import { resolveMinionActionStaticStats } from './minionSkillStats.js';

// Order follows Data/Minions.lua. Commandability belongs to each selected
// effect (Data/Skills/minion.lua is_commandable_skill), never its position.
export interface Poe2MinionAction {
  id: string;
  commandable: boolean;
  damaging: boolean;
  cooldown?: number;
  volleyCount?: number;
  roundHitRolls?: boolean;
  staticStats?: ReturnType<typeof resolveMinionActionStaticStats>;
}

const ordinary = (id: string): Poe2MinionAction => ({ id, commandable: false, damaging: true });
const command = (id: string, cooldown?: number): Poe2MinionAction => ({ id, commandable: true, damaging: true, cooldown });
const utility = (id: string, commandable = false): Poe2MinionAction => ({ id, commandable, damaging: false });

const deathFromAbove = { ...command('DeathFromAboveDaemonMinion', 10), volleyCount: 6, roundHitRolls: true };
const actions: Record<string, readonly Poe2MinionAction[]> = {
  poe2_supportingfire: [deathFromAbove],
  poe2_skeletalcleric: [utility('HealSkeletonClericMinion'), utility('ResurrectSkeletonClericMinion'), utility('DoLiterallyNothing')],
  poe2_skeletalwarrior: [ordinary('MinionMeleeStep')],
  poe2_skeletalsniper: [ordinary('MinionMeleeBow'), command('GasShotSkeletonSniperMinion', 4)],
  poe2_skeletalbrute: [ordinary('MinionMeleeStep'), ordinary('BoneshatterBruteMinion'), command('ShatteringRoarSkeletalBruteMinion', 3)],
  poe2_skeletalstormmage: [ordinary('ArcSkeletonMageMinion'), command('DeathStormSkeletonStormMageMinion', 5)],
  poe2_skeletalfrostmage: [ordinary('FrostBoltSkeletonMageMinion'), command('IceArmourSkeletonMageMinion', 6)],
  poe2_skeletalarsonist: [ordinary('FireBombSkeletonMinion'), command('DestructiveLinkSkeletonBombadierMinion', 3)],
  poe2_skeletalreaver: [ordinary('MinionMeleeStep'), utility('EnrageSkeletonReaverMinion', true)],
  poe2_ascendancycorpsebeetles: [command('CorpseBeetleExplode')],
  poe2_ascendancysummonwaterdjinn: [
    utility('WaterBubbleWaterDjinn', true), command('ChilledGroundBurstWaterDjinn', 5),
    utility('ESRechargeForceRestartWaterDjinn', true), utility('ChilledGroundOasisConvertWaterDjinn', true),
    ordinary('PassiveTriggeredManaWaveWaterDjinn'),
  ],
  poe2_ascendancysummonsanddjinn: [
    command('KnifeThrowSandDjinn', 5), command('ExplosiveTeleportSandDjinn', 5), command('HandSlamSandDjinn', 12),
  ],
  poe2_ascendancysummonfiredjinn: [
    command('LivingBombFireDjinn'), command('FireRuneFireDjinn', 8), command('MeteorFireDjinn', 12),
    command('MassFusilladeFireDjinn', 7), ordinary('FlameSliceFireDjinn'),
  ],
};

export function selectMinionAction<T>(list: readonly T[], requested = 1): T | undefined {
  const index = Number.isFinite(requested) ? Math.trunc(requested) : 1;
  return list[Math.max(0, Math.min(list.length, index) - 1)];
}

export function selectedSummonAction(gemId: string, requested?: number, actorLevel?: number): Poe2MinionAction | undefined {
  // Direct callers can supply an uncatalogued actor profile with the legacy
  // basic/command pair. Official summons and spectres always use their own list.
  const list = actions[gemId] ?? (!gemId.startsWith('poe2_')
    ? [ordinary('BasicAttack'), command('Command')] : undefined);
  const selected = list && selectMinionAction(list, requested);
  const staticStats = selected && actorLevel !== undefined && resolveMinionActionStaticStats(selected.id, actorLevel);
  return staticStats ? { ...selected!, staticStats } : selected;
}

/** Command actions have their own cooldown and hit multiplicity, independent of summon speed. */
export function resolvePoe2CommandCadence(effect: string | Poe2MinionAction, recovery = 1) {
  const selected = typeof effect !== 'string' ? effect
    : effect === 'SupportingFirePlayer' ? deathFromAbove
    : effect === 'SummonSkeletalClericsPlayer' ? actions.poe2_skeletalcleric![0]
    : Object.values(actions).flat().find(action => action.id === effect);
  if (!selected) return undefined;
  if (!selected.damaging) return { speed: 0, hits: 0, damaging: false };
  if (!selected.volleyCount || !selected.cooldown) return undefined;
  const ticks = cooldownTicks(selected.cooldown / Math.max(0.01, recovery));
  return { speed: 1 / (ticks * POB_SERVER_TICK_SEC), hits: selected.volleyCount, damaging: true };
}

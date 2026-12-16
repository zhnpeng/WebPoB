import { isSlotActiveForWeaponSet, ModFlag, type Build, type CalcDefenceOutput, type GemInstance, type Poe2DecaySummary } from '@webpob/core';
import { getGemById } from '@webpob/data';
import { resolveActiveSkill } from '../activeSkillResolver.js';
import { resolveGemLevelEntry } from '../calcSharedHelpers.js';
import type { SpecialUniqueGearResult } from '../equipmentAndFlasks.js';
import type { ActorModBuses } from '../skillActorRuntime.js';
import { enumerateGroupActiveSkills } from './poe2SupportGrantedSkills.js';

function resolvePartLevelSkillData(
  part: NonNullable<import('@webpob/core').GemDefinition['parts']>[number],
  level: number,
  baseLevel = 20,
): Record<string, number | boolean | string> {
  const levels = part.levels;
  if (!levels) return { ...(part.skillData ?? {}) };
  let levelEntry = levels[level];
  if (!levelEntry) {
    // Delta-compressed level tables omit `baseLevel` because top-level `part.skillData` IS `baseLevel`.
    if (level === baseLevel) {
      return { ...(part.skillData ?? {}) };
    }
    const keys = Object.keys(levels).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
    if (keys.length > 0) {
      const clamped = level <= keys[0]! ? keys[0]! : keys[keys.length - 1]!;
      levelEntry = levels[clamped];
    }
  }
  return { ...(part.skillData ?? {}), ...(levelEntry?.skillData ?? {}) };
}

/** Decay is a build-wide debuff; repeated uses of one skill do not stack. */
export function computePoe2DecaySummary(
  build: Build,
  baseBuses: ActorModBuses,
  defence: CalcDefenceOutput,
  squireBridgedSupports: GemInstance[] = [],
  uniqueGearResult?: SpecialUniqueGearResult,
): Poe2DecaySummary {
  const summary: Poe2DecaySummary = {
    hasInteraction: false, inflictedTotal: 0, removedTotal: 0, uptimeRatio: 0,
    inflictedBySkill: [], removedBySkill: [], extraInflicted: 0, alwaysDecayed: false,
    perSkillInflicted: {},
  };
  if (build.game !== 'poe2') return summary;
  const skills = new Map<string, { id: string; name: import('@webpob/core').LocalizedText; inflicted: number; removed: number }>();
  for (const group of build.skills) {
    if (!group.enabled || !isSlotActiveForWeaponSet(group.slot, build.activeWeaponSet, 'poe2') ||
        (group.weaponSets?.length && !group.weaponSets.includes(build.activeWeaponSet))) continue;
    const candidates = enumerateGroupActiveSkills('poe2', group, id => getGemById('poe2', id));
    for (const [index, candidate] of candidates.entries()) {
      const activeDef = candidate.def;
      if (candidate.supportInstanceId) {
        const hasCompatibleSource = candidates.some(other =>
          other.supportInstanceId !== candidate.supportInstanceId &&
          other.supportedBy?.includes(candidate.supportInstanceId!) &&
          (!activeDef.supportContext || Boolean(other.def.modFlags & (activeDef.supportContext === 'attack' ? ModFlag.Attack : ModFlag.Spell))),
        );
        if (!hasCompatibleSource) continue;
      }
      // Support ranking evaluates many ordinary skills; only resolve the full
      // socket/support pipeline when some stat set can interact with Decay.
      const possibleData = [activeDef.skillData,
        ...Object.values(activeDef.levelScaling ?? {}).map(level => level.skillData),
        ...(activeDef.parts ?? []).flatMap(part => [part.skillData,
          ...Object.values(part.levels ?? {}).map(level => level.skillData)])];
      if (!possibleData.some(data => data && ('decayPerSecond' in data || 'decayRemovedPerSecond' in data))) continue;
      const resolved = resolveActiveSkill({ build, baseBuses, _defence: defence,
        mainGroup: { ...group, mainActiveSkillIndex: index + 1 }, squireBridgedSupports, uniqueGearResult });
      const level = resolved.activeLevel;
      // Merge each stat set's default with its effective-level override before
      // taking the max across stat sets (e.g. Essence Drain Projectile selected
      // while its Damage over Time stat set inflicts Decay).
      const mergedStatSets = [
        { ...(activeDef.skillData ?? {}), ...(resolveGemLevelEntry(activeDef, level)?.skillData ?? {}) },
        ...(activeDef.parts ?? []).map(part => resolvePartLevelSkillData(part, level)),
      ];
      const inflictedBase = Math.max(0, ...mergedStatSets.map(entry => Number(entry?.decayPerSecond ?? 0)));
      const removed = Math.max(0, ...mergedStatSets.map(entry => Number(entry?.decayRemovedPerSecond ?? 0)));
      if (!inflictedBase && !removed) continue;
      const names = ['DecayInflicted', 'DecayMagnitude'];
      const inflicted = inflictedBase * Math.max(0, 1 + resolved.skillDb.sum('INC', names) / 100) * resolved.skillDb.more(names);
      const previous = skills.get(activeDef.id);
      skills.set(activeDef.id, { id: activeDef.id, name: activeDef.name,
        inflicted: Math.max(previous?.inflicted ?? 0, inflicted), removed: Math.max(previous?.removed ?? 0, removed) });
    }
  }
  summary.extraInflicted = Math.max(0, baseBuses.playerDb.sum('BASE', 'DecayInflictedPerSecond'));
  summary.alwaysDecayed = baseBuses.playerDb.flag('EnemyAlwaysDecayed');
  summary.inflictedTotal = summary.extraInflicted;
  for (const skill of skills.values()) {
    summary.perSkillInflicted[skill.id] = skill.inflicted;
    summary.inflictedTotal += skill.inflicted;
    summary.removedTotal += skill.removed;
    if (skill.inflicted > 0) summary.inflictedBySkill.push({ id: skill.id, name: skill.name, value: skill.inflicted });
    if (skill.removed > 0) summary.removedBySkill.push({ id: skill.id, name: skill.name, value: skill.removed });
  }
  summary.hasInteraction = summary.inflictedTotal > 0 || summary.removedTotal > 0 || summary.alwaysDecayed;
  if (!summary.hasInteraction) return summary;
  const uptime = summary.alwaysDecayed ? 1 : summary.removedTotal > 0
    ? Math.min(summary.inflictedTotal / summary.removedTotal, 1) : summary.inflictedTotal > 0 ? 1 : 0;
  summary.uptimeRatio = uptime * 100;
  if (uptime > 0) {
    baseBuses.enemyDb.setCondition('Decayed', true);
    baseBuses.playerDb.addMod({ name: 'DecayInteraction', type: 'FLAG', value: true,
      flags: 0, keywordFlags: 0, source: 'Decay' });
  }
  return summary;
}

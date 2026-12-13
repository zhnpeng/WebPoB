import { isSlotActiveForWeaponSet, type Build, type CalcDefenceOutput, type GemInstance, type Poe2DecaySummary } from '@webpob/core';
import { getGemById } from '@webpob/data';
import { resolveActiveSkill } from '../activeSkillResolver.js';
import { resolveGemLevelEntry } from '../calcSharedHelpers.js';
import type { SpecialUniqueGearResult } from '../equipmentAndFlasks.js';
import type { ActorModBuses } from '../skillActorRuntime.js';
import { enumerateGroupActiveSkills } from './poe2SupportGrantedSkills.js';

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
      // A projectile may be selected while its other stat set inflicts Decay.
      const data = [activeDef.skillData, resolveGemLevelEntry(activeDef, level)?.skillData,
        ...activeDef.parts?.flatMap(part => [part.skillData, part.levels?.[level]?.skillData]) ?? []];
      const inflictedBase = Math.max(0, ...data.map(entry => Number(entry?.decayPerSecond ?? 0)));
      const removed = Math.max(0, ...data.map(entry => Number(entry?.decayRemovedPerSecond ?? 0)));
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

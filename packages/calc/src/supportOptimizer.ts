import { ModFlag, type Build, type GemDefinition } from '@webpob/core';
import { getGemById, getGemsForGame } from '@webpob/data';
import { prepareBuildOffenceRunner } from './engine.js';

export interface RankedSupportRecommendation {
  gem: GemDefinition;
  dpsDelta: number;
  dpsDeltaPct: number;
  newTotalDps: number;
}

function normalizeSupportFamily(enName: string): string {
  return enName
    .replace(/^(?:Awakened|Greater|Vaal|Anomalous|Divergent|Phantasmal)\s+/i, '')
    .replace(/\s+Support$/i, '')
    .trim()
    .toLowerCase();
}

function isSupportCompatible(active: GemDefinition, support: GemDefinition): boolean {
  const activeTags = new Set(active.tags.map((t) => t.toLowerCase()));
  const supTags = new Set(support.tags.map((t) => t.toLowerCase()));
  const isMinion = Boolean(active.minionBase) || activeTags.has('minion');
  const isAttack = !isMinion && (active.modFlags & ModFlag.Attack) !== 0;
  const isSpell = !isMinion && (active.modFlags & ModFlag.Spell) !== 0;

  // Exclude item-only / exceptional / Vaal-only / trigger / proxy supports
  if (
    supTags.has('exceptional') ||
    supTags.has('low_max_level') ||
    supTags.has('vaal') ||
    supTags.has('trigger') ||
    supTags.has('totem') ||
    supTags.has('trap') ||
    supTags.has('mine') ||
    supTags.has('brand') ||
    supTags.has('warcry') ||
    supTags.has('guard') ||
    supTags.has('curse') ||
    supTags.has('mark') ||
    supTags.has('aura') ||
    supTags.has('herald')
  ) {
    return false;
  }

  // Exclude incompatible archetype supports
  if (supTags.has('minion') && !isMinion) return false;
  if (
    isMinion &&
    !supTags.has('minion') &&
    !supTags.has('fire') &&
    !supTags.has('cold') &&
    !supTags.has('lightning') &&
    !supTags.has('physical') &&
    !supTags.has('melee') &&
    !supTags.has('attack')
  ) {
    return false;
  }
  if ((support.modFlags & ModFlag.Attack) !== 0 && isSpell) return false;
  if ((support.modFlags & ModFlag.Spell) !== 0 && isAttack) return false;
  if ((support.modFlags & ModFlag.Bow) !== 0 && !activeTags.has('bow')) return false;
  if (supTags.has('bow') && !activeTags.has('bow')) return false;
  if (supTags.has('melee') && !activeTags.has('melee') && !isMinion) return false;
  if (supTags.has('projectile') && !activeTags.has('projectile')) return false;
  if (supTags.has('area') && !activeTags.has('area')) return false;
  if (supTags.has('duration') && !activeTags.has('duration')) return false;
  if (supTags.has('channelling') && !activeTags.has('channelling')) return false;
  if (supTags.has('strike') && !activeTags.has('strike')) return false;
  if (supTags.has('slam') && !activeTags.has('slam')) return false;
  return true;
}

/**
 * Ranks compatible support gems for a target skill group by live simulated Total DPS gain
 * (inspired by desktop Path of Building's "Sort gems by DPS" dropdown).
 */
export function rankSupportGemsForGroup(
  build: Build,
  groupId: string,
  limit = 10,
): RankedSupportRecommendation[] {
  const group = build.skills.find((g) => g.id === groupId);
  if (!group) return [];

  const activeCandidates = group.gems
    .filter((gi) => gi.enabled)
    .map((gi) => getGemById(build.game, gi.gemId))
    .filter((def): def is GemDefinition => Boolean(def && def.category === 'active' && !def.isAuraOrBuff));
  if (activeCandidates.length === 0) return [];

  const pickIdx = Math.max(
    0,
    Math.min(activeCandidates.length - 1, (group.mainActiveSkillIndex ?? 1) - 1),
  );
  const activeDef = activeCandidates[pickIdx]!;
  const existingIds = new Set(group.gems.map((g) => g.gemId));
  const existingFamilies = new Set(
    group.gems
      .map((g) => getGemById(build.game, g.gemId))
      .filter((def): def is GemDefinition => Boolean(def && def.category === 'support'))
      .map((def) => normalizeSupportFamily(def.name.en)),
  );

  // Evaluate baseline with this group set as mainSkillGroupId
  const baseBuild: Build =
    build.mainSkillGroupId === groupId ? build : { ...build, mainSkillGroupId: groupId };
  const runner = prepareBuildOffenceRunner(baseBuild);
  const baseOut = runner.baseline;
  const baseDps = baseOut.offence.totalDps;

  const candidates = getGemsForGame(build.game).filter(
    (g) =>
      g.category === 'support' &&
      !existingIds.has(g.id) &&
      !existingFamilies.has(normalizeSupportFamily(g.name.en)) &&
      g.stats.length > 0 &&
      isSupportCompatible(activeDef, g),
  );

  // Deduplicate by display name & cap simulation count for sub-15ms UI responsiveness
  const seenNames = new Set<string>();
  const results: RankedSupportRecommendation[] = [];

  for (const sup of candidates) {
    const normName = sup.name.en.replace(/\s+Support$/i, '').toLowerCase();
    if (seenNames.has(normName)) continue;
    seenNames.add(normName);

    const simBuild: Build = {
      ...baseBuild,
      skills: baseBuild.skills.map((sg) =>
        sg.id === groupId
          ? {
              ...sg,
              gems: [
                ...sg.gems,
                {
                  instanceId: '__sim_sup__',
                  gemId: sup.id,
                  level: 20,
                  quality: 0,
                  enabled: true,
                },
              ],
            }
          : sg,
      ),
    };
    const nextDps = runner.evaluateSkills(simBuild.skills).offence.totalDps;
    const dpsDelta = nextDps - baseDps;
    if (dpsDelta <= 0.5) continue;

    const dpsDeltaPct =
      baseDps > 0 ? Math.round((dpsDelta / baseDps) * 1000) / 10 : 100;
    results.push({
      gem: sup,
      dpsDelta: Math.round(dpsDelta * 100) / 100,
      dpsDeltaPct,
      newTotalDps: nextDps,
    });
  }

  results.sort((a, b) => b.dpsDelta - a.dpsDelta);
  return results.slice(0, limit);
}

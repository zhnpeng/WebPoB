interface StatRow {
  actorLevel: number;
  values: readonly number[];
  statInterpolation: readonly number[];
}

/** PoB2's static stat rows use actor level for skills without a level progression. */
export function resolveStaticMinionSkillStats(
  actorLevel: number,
  skillLevel: number,
  levelRequirements: readonly number[],
  rows: readonly StatRow[],
): readonly number[] {
  const selected = rows[skillLevel - 1] ?? rows[0];
  if (!selected) return [];
  if (rows.length < 2 || !(levelRequirements.length === 1 ||
      (levelRequirements.length === 2 && levelRequirements[1] === 0))) return selected.values;

  let low = rows[0]!;
  let high: StatRow | undefined;
  for (const row of rows.slice(1)) {
    if (row.actorLevel > actorLevel) {
      high = row;
      break;
    }
    low = row;
  }
  return selected.values.map((value, index) => {
    const lowValue = low.values[index];
    if (low.statInterpolation[index] !== 1 || lowValue === undefined) return value;
    const highValue = high?.values[index];
    if (!high || highValue === undefined || high.actorLevel <= low.actorLevel) return lowValue;
    return Math.floor(lowValue + (highValue - lowValue) * Math.max(actorLevel - low.actorLevel, 0) /
      (high.actorLevel - low.actorLevel));
  });
}

// HealSkeletonClericMinion in PoB2 Data/Skills/minion.lua. Values are life per minute.
const clericHealRows = [
  776, 1410, 2109, 2884, 3695, 4599, 5547, 6591, 7717, 8925,
  10184, 11587, 13099, 14673, 16435, 18306, 20314, 22439, 24779, 27243,
  29927, 32745, 35801, 39046, 42572, 46315, 50317, 54638, 59219, 64126,
  69402, 75060, 81057, 87502, 94367, 101706, 109584, 118001, 126925, 136534,
].map((value, index) => ({ actorLevel: 2 * index + 1, values: [value], statInterpolation: [1] }));

export function resolveMinionActionStaticStats(effect: string, actorLevel: number) {
  if (effect !== 'HealSkeletonClericMinion') return undefined;
  const [lifeRegenerationPerMinute] = resolveStaticMinionSkillStats(actorLevel, 1, [0], clericHealRows);
  return { lifeRegenerationPerMinute: lifeRegenerationPerMinute! };
}

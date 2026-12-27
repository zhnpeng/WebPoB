import type { Build, CalcOutput, Locale, StatBreakdownRow } from "@webpob/core";
import {
  getTreeForGame,
  hasOfficialTreeLoaded,
  normalizeTreeVersion,
} from "@webpob/data";
import { uiText } from "@webpob/i18n";

export type InspectorMetric =
  | "dps"
  | "life"
  | "energyShield"
  | "mana"
  | "spirit"
  | "armour"
  | "evasion"
  | "ehp"
  | "crit"
  | "speed";
const METRICS: Record<InspectorMetric, [string, string, string, string?]> = {
  dps: ["Total DPS", "总 DPS", "Total DPS"],
  life: ["Maximum Life", "最大生命", "Maximum Life"],
  energyShield: [
    "Maximum Energy Shield",
    "最大能量护盾",
    "Energy Shield",
    "最大能量護盾",
  ],
  mana: ["Maximum Mana", "最大魔力", "Maximum Mana"],
  spirit: ["Spirit", "精魂", "Spirit"],
  armour: ["Armour", "护甲", "Armour", "護甲"],
  evasion: ["Evasion Rating", "闪避值", "Evasion", "閃避值"],
  ehp: ["Effective Hit Pool", "有效生命池", "Effective Hit Pool"],
  crit: [
    "Critical Strike Chance",
    "暴击率",
    "Critical Strike Chance",
    "暴擊率",
  ],
  speed: ["Speed", "攻击 / 施法速度", "Attack / Cast Speed", "攻擊 / 施法速度"],
};
export function metricLabel(metric: InspectorMetric, locale: Locale): string {
  const [, zh, en, tw] = METRICS[metric];
  return uiText(locale, zh, en, tw);
}
export function inspectorRow(
  calc: CalcOutput,
  metric: InspectorMetric | string,
): StatBreakdownRow | undefined {
  const label = Object.hasOwn(METRICS, metric)
    ? METRICS[metric as InspectorMetric][0]
    : metric;
  // An unsupported aggregate must never open a plausible but unrelated first row.
  return calc.breakdowns.find(
    (row) =>
      row.label === label ||
      (metric === "speed" &&
        /^(Attack|Cast|Trap Throwing|Mine Throwing) Speed$/.test(row.label)),
  );
}
export function metricValue(calc: CalcOutput, metric: InspectorMetric): number {
  switch (metric) {
    case "dps":
      return calc.offence.totalDps;
    case "ehp":
      return calc.defence.effectiveHitPool;
    case "crit":
      return calc.offence.critChance;
    case "speed":
      return calc.offence.speed;
    case "evasion":
      return calc.defence.evasion;
    default:
      return calc.defence[metric];
  }
}
export const formatMetric = (value: number): string =>
  Number.isFinite(value)
    ? value.toLocaleString(undefined, { maximumFractionDigits: 2 })
    : "—";
export function deltaPercent(current: number, baseline: number): number | null {
  return Number.isFinite(current) && Number.isFinite(baseline) && baseline !== 0
    ? ((current - baseline) / Math.abs(baseline)) * 100
    : null;
}

/** Stable object keys, preserving ordered gem/rune lists and every current schema field. */
export function semanticJson(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) =>
    entry && typeof entry === "object" && !Array.isArray(entry)
      ? Object.fromEntries(
          Object.entries(entry).sort(([a], [b]) => a.localeCompare(b)),
        )
      : entry,
  );
}
function skillContext(build: Build): unknown {
  const main = build.skills.find((g) => g.id === build.mainSkillGroupId);
  const cleanGroup = (group: Build["skills"][number]) => {
    const { id: _id, label: _label, gems, ...context } = group;
    return {
      ...context,
      gems: gems.map(({ instanceId: _instance, ...gem }) => gem),
    };
  };
  return {
    main: main && cleanGroup(main),
    groups: build.skills.map(cleanGroup),
  };
}
export type Compatibility =
  | "compatible"
  | "game"
  | "tree"
  | "unresolved";
export function comparisonCompatibility(
  current: Build,
  reference: Build,
): Compatibility {
  if (current.game !== reference.game) return "game";
  const version = normalizeTreeVersion(current.tree.treeVersion);
  if (!version || version !== normalizeTreeVersion(reference.tree.treeVersion))
    return "tree";
  const tree = getTreeForGame(current.game, current.tree.treeVersion);
  if (
    !hasOfficialTreeLoaded(current.game, current.tree.treeVersion) ||
    !tree.isOfficialFull ||
    normalizeTreeVersion(tree.version) !== version
  )
    return "unresolved";
  return "compatible";
}

export function hasComparisonContextDiff(current: Build, reference: Build): boolean {
  return (
    semanticJson({
      config: current.config,
      skill: skillContext(current),
      weaponSet: current.activeWeaponSet,
    }) !==
    semanticJson({
      config: reference.config,
      skill: skillContext(reference),
      weaponSet: reference.activeWeaponSet,
    })
  );
}

export type DifferenceSection =
  | "character"
  | "tree"
  | "skills"
  | "equipment"
  | "sets"
  | "config";
export function buildDifferences(
  current: Build,
  reference: Build,
): DifferenceSection[] {
  const sections = (b: Build): Record<DifferenceSection, unknown> => ({
    character: [
      b.game,
      b.classId,
      b.ascendancyId,
      b.secondaryAscendancyId,
      b.level,
      b.bandit,
    ],
    tree: b.tree,
    skills: {
      selected: b.skills.findIndex((g) => g.id === b.mainSkillGroupId),
      groups: skillContext(b),
    },
    equipment: {
      equipped: b.equipped,
      items: b.items,
      flasks: b.activeFlaskSlots,
    },
    sets: [
      b.activeWeaponSet,
      b.activeTreeSpecIndex,
      b.treeSpecs,
      b.activeItemSetIndex,
      b.itemSets,
      b.activeSkillSetIndex,
      b.skillSets,
    ],
    config: b.config,
  });
  const a = sections(current),
    b = sections(reference);
  return (Object.keys(a) as DifferenceSection[]).filter(
    (key) => semanticJson(a[key]) !== semanticJson(b[key]),
  );
}
export function frozenBuild(build: Build): Build {
  const clone = structuredClone(build);
  function freeze(value: unknown): void {
    if (!value || typeof value !== "object" || Object.isFrozen(value)) return;
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  freeze(clone);
  return clone;
}

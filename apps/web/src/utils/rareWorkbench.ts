import type { EquipmentSlotId, GameId, Item, Locale } from '@webpob/core';
import {
  baseMatchesEquipmentSlot,
  getAvailablePoolsForGame,
  hasOfficialCraftModsLoaded,
  matchItemModLineToCraftFamily,
  queryCraftModFamilies,
  type BaseItemStatsEntry,
  type CraftModFamily,
  type CraftModPoolId,
} from '@webpob/data';
import { toTraditionalZh } from '@webpob/i18n';

export type CraftCategory = 'weapon' | 'armour' | 'accessory';
export type AffixKind = 'prefix' | 'suffix';

export const MAX_PREFIXES = 3;
export const MAX_SUFFIXES = 3;

export interface WorkbenchAffixDef {
  id: string;
  kind: AffixKind;
  category: CraftCategory;
  template: string;
  tags: readonly string[];
}

export interface ActiveWorkbenchAffix {
  defId: string;
  kind: AffixKind;
  template: string;
  tags: readonly string[];
  /** Roll position along the numeric range, clamped to 0..100. */
  roll: number;
  crafted: boolean;
  pool?: CraftModPoolId;
  familyId?: string;
  group?: string;
  tierId?: string;
  tierNumber?: number;
  ilvl?: number;
  affixName?: string;
}

export interface CatalystDef {
  id: string;
  labelEn: string;
  labelZh: string;
  tags: readonly string[];
}

export const WORKBENCH_CATALYSTS: readonly CatalystDef[] = [
  { id: '', labelEn: 'None', labelZh: '无催化剂', tags: [] },
  { id: 'Abrasive', labelEn: 'Abrasive (Attack)', labelZh: '研磨催化剂（攻击）', tags: ['attack'] },
  { id: 'Tempering', labelEn: 'Tempering (Defence)', labelZh: '回火催化剂（防御）', tags: ['defence'] },
  { id: 'Fertile', labelEn: 'Fertile (Life & Mana)', labelZh: '丰沃催化剂（生命与魔力）', tags: ['life', 'mana'] },
  { id: 'Prismatic', labelEn: 'Prismatic (Resistances)', labelZh: '棱光催化剂（抗性）', tags: ['resistance'] },
  { id: 'Turbulent', labelEn: 'Turbulent (Elemental)', labelZh: '湍流催化剂（元素）', tags: ['elemental'] },
  { id: 'Intrinsic', labelEn: 'Intrinsic (Attributes)', labelZh: '本质催化剂（属性）', tags: ['attribute'] },
  { id: 'Imbued', labelEn: 'Imbued (Caster)', labelZh: '灌注催化剂（施法）', tags: ['caster'] },
  { id: 'Noxious', labelEn: 'Noxious (Physical & Chaos)', labelZh: '剧毒催化剂（物理与混沌）', tags: ['physical', 'chaos'] },
];

export const WORKBENCH_AFFIX_POOL: readonly WorkbenchAffixDef[] = [
  // --- Weapon Prefixes ---
  { id: 'wp_phys_inc', kind: 'prefix', category: 'weapon', template: '(140-169)% increased Physical Damage', tags: ['physical', 'attack'] },
  { id: 'wp_phys_flat', kind: 'prefix', category: 'weapon', template: 'Adds (20-28) to (38-52) Physical Damage', tags: ['physical', 'attack'] },
  { id: 'wp_spell_inc', kind: 'prefix', category: 'weapon', template: '(65-79)% increased Spell Damage', tags: ['caster'] },
  { id: 'wp_spell_light', kind: 'prefix', category: 'weapon', template: 'Adds (30-42) to (68-86) Lightning Damage to Spells', tags: ['elemental', 'caster'] },
  { id: 'wp_spell_fire', kind: 'prefix', category: 'weapon', template: 'Adds (30-42) to (68-86) Fire Damage to Spells', tags: ['elemental', 'caster'] },
  { id: 'wp_spell_cold', kind: 'prefix', category: 'weapon', template: 'Adds (30-42) to (68-86) Cold Damage to Spells', tags: ['elemental', 'caster'] },
  { id: 'wp_lvl_spell', kind: 'prefix', category: 'weapon', template: '+1 to Level of all Spell Skill Gems', tags: ['caster'] },
  { id: 'wp_lvl_light', kind: 'prefix', category: 'weapon', template: '+(1-2) to Level of all Lightning Spell Skills', tags: ['elemental', 'caster'] },

  // --- Weapon Suffixes ---
  { id: 'ws_aspd', kind: 'suffix', category: 'weapon', template: '(18-25)% increased Attack Speed', tags: ['attack', 'speed'] },
  { id: 'ws_crit_chance', kind: 'suffix', category: 'weapon', template: '(25-35)% increased Critical Strike Chance', tags: ['critical', 'attack'] },
  { id: 'ws_cspd', kind: 'suffix', category: 'weapon', template: '(18-24)% increased Cast Speed', tags: ['caster', 'speed'] },
  { id: 'ws_crit_multi', kind: 'suffix', category: 'weapon', template: '+(30-38)% to Global Critical Strike Multiplier', tags: ['critical'] },
  { id: 'ws_double_dmg', kind: 'suffix', category: 'weapon', template: '(8-12)% chance to deal Double Damage', tags: ['attack'] },
  { id: 'ws_hits_no_evade', kind: 'suffix', category: 'weapon', template: "Your Hits can't be Evaded", tags: ['attack'] },

  // --- Armour Prefixes ---
  { id: 'ap_life', kind: 'prefix', category: 'armour', template: '+(85-115) to maximum Life', tags: ['life'] },
  { id: 'ap_es_flat', kind: 'prefix', category: 'armour', template: '+(70-105) to maximum Energy Shield', tags: ['defence'] },
  { id: 'ap_es_inc', kind: 'prefix', category: 'armour', template: '(90-120)% increased Energy Shield', tags: ['defence'] },
  { id: 'ap_arm_inc', kind: 'prefix', category: 'armour', template: '(90-120)% increased Armour', tags: ['defence'] },
  { id: 'ap_eva_inc', kind: 'prefix', category: 'armour', template: '(90-120)% increased Evasion Rating', tags: ['defence'] },
  { id: 'ap_ms', kind: 'prefix', category: 'armour', template: '(25-35)% increased Movement Speed', tags: ['speed'] },
  { id: 'ap_ward_flat', kind: 'prefix', category: 'armour', template: '+(35-55) to Ward', tags: ['defence'] },

  // --- Armour Suffixes ---
  { id: 'as_fire_res', kind: 'suffix', category: 'armour', template: '+(42-48)% to Fire Resistance', tags: ['resistance', 'elemental'] },
  { id: 'as_cold_res', kind: 'suffix', category: 'armour', template: '+(42-48)% to Cold Resistance', tags: ['resistance', 'elemental'] },
  { id: 'as_light_res', kind: 'suffix', category: 'armour', template: '+(42-48)% to Lightning Resistance', tags: ['resistance', 'elemental'] },
  { id: 'as_chaos_res', kind: 'suffix', category: 'armour', template: '+(31-35)% to Chaos Resistance', tags: ['resistance', 'chaos'] },
  { id: 'as_suppress', kind: 'suffix', category: 'armour', template: '+(12-14)% chance to Suppress Spell Damage', tags: ['defence'] },
  { id: 'as_str', kind: 'suffix', category: 'armour', template: '+(45-55) to Strength', tags: ['attribute'] },
  { id: 'as_int', kind: 'suffix', category: 'armour', template: '+(45-55) to Intelligence', tags: ['attribute'] },

  // --- Accessory Prefixes ---
  { id: 'xp_life', kind: 'prefix', category: 'accessory', template: '+(80-89) to maximum Life', tags: ['life'] },
  { id: 'xp_es', kind: 'prefix', category: 'accessory', template: '+(40-52) to maximum Energy Shield', tags: ['defence'] },
  { id: 'xp_mana', kind: 'prefix', category: 'accessory', template: '+(60-78) to maximum Mana', tags: ['mana'] },
  { id: 'xp_wed', kind: 'prefix', category: 'accessory', template: '(30-42)% increased Elemental Damage with Attack Skills', tags: ['elemental', 'attack'] },
  { id: 'xp_phys_atk', kind: 'prefix', category: 'accessory', template: 'Adds (10-15) to (20-28) Physical Damage to Attacks', tags: ['physical', 'attack'] },
  { id: 'xp_lvl_all', kind: 'prefix', category: 'accessory', template: '+1 to Level of all Skill Gems', tags: ['caster'] },

  // --- Accessory Suffixes ---
  { id: 'xs_fire_res', kind: 'suffix', category: 'accessory', template: '+(42-48)% to Fire Resistance', tags: ['resistance', 'elemental'] },
  { id: 'xs_cold_res', kind: 'suffix', category: 'accessory', template: '+(42-48)% to Cold Resistance', tags: ['resistance', 'elemental'] },
  { id: 'xs_light_res', kind: 'suffix', category: 'accessory', template: '+(42-48)% to Lightning Resistance', tags: ['resistance', 'elemental'] },
  { id: 'xs_chaos_res', kind: 'suffix', category: 'accessory', template: '+(31-35)% to Chaos Resistance', tags: ['resistance', 'chaos'] },
  { id: 'xs_str', kind: 'suffix', category: 'accessory', template: '+(45-55) to Strength', tags: ['attribute'] },
  { id: 'xs_dex', kind: 'suffix', category: 'accessory', template: '+(45-55) to Dexterity', tags: ['attribute'] },
  { id: 'xs_int', kind: 'suffix', category: 'accessory', template: '+(45-55) to Intelligence', tags: ['attribute'] },
  { id: 'xs_crit_multi', kind: 'suffix', category: 'accessory', template: '+(30-38)% to Global Critical Strike Multiplier', tags: ['critical'] },
  { id: 'xs_cspd', kind: 'suffix', category: 'accessory', template: '(12-18)% increased Cast Speed', tags: ['caster', 'speed'] },
  { id: 'xs_cdr', kind: 'suffix', category: 'accessory', template: '(12-16)% increased Cooldown Recovery Rate', tags: ['speed'] },
];

export function getCraftCategoryForSlot(slot: EquipmentSlotId): CraftCategory {
  if (slot.startsWith('Weapon')) return 'weapon';
  if (slot === 'Helmet' || slot === 'Body Armour' || slot === 'Gloves' || slot === 'Boots') {
    return 'armour';
  }
  return 'accessory';
}

export function isCatalystSlot(slot: EquipmentSlotId | string): boolean {
  return (
    slot === 'Ring 1' ||
    slot === 'Ring 2' ||
    slot === 'Ring 3' ||
    slot === 'Amulet' ||
    slot === 'Belt'
  );
}

export function getCatalystLabel(cat: CatalystDef, locale: Locale): string {
  if (locale === 'en') return cat.labelEn;
  return locale === 'zh-TW' ? toTraditionalZh(cat.labelZh) : cat.labelZh;
}

export function clampRollPct(roll: number): number {
  if (!Number.isFinite(roll)) return 50;
  return Math.max(0, Math.min(100, Math.round(roll)));
}

export function templateHasRollRange(template: string): boolean {
  return /\(-?\d+(?:\.\d+)?--?\d+(?:\.\d+)?\)/.test(template);
}

export function getCatalystScaleForTags(
  tags: readonly string[],
  catalystId: string,
  catalystQuality: number,
): number {
  if (!catalystId || catalystQuality <= 0) return 1;
  const def = WORKBENCH_CATALYSTS.find((c) => c.id.toLowerCase() === catalystId.toLowerCase());
  if (!def || def.tags.length === 0) return 1;
  const matches = tags.some((t) => def.tags.includes(t));
  if (!matches) return 1;
  const q = Math.max(0, Math.min(20, Math.round(catalystQuality)));
  return 1 + q / 100;
}

export function interpolateAffixTemplate(
  template: string,
  rollPct: number,
  catalystScale = 1,
): string {
  const clamped = clampRollPct(rollPct);
  const ratio = clamped / 100;
  return template.replace(
    /\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g,
    (_full, minStr: string, maxStr: string) => {
      const min = Number(minStr);
      const max = Number(maxStr);
      const minDec = minStr.includes('.') ? minStr.length - minStr.indexOf('.') - 1 : 0;
      const maxDec = maxStr.includes('.') ? maxStr.length - maxStr.indexOf('.') - 1 : 0;
      const decimals = Math.max(minDec, maxDec);
      const factor = Math.pow(10, decimals);
      let val = Math.round((min + (max - min) * ratio) * factor) / factor;
      if (catalystScale > 1) {
        val = Math.trunc(val * catalystScale * factor + Math.sign(val) * 1e-9) / factor;
      }
      return decimals > 0 ? val.toFixed(decimals).replace(/\.?0+$/, '') : String(val);
    },
  );
}

export function serializeWorkbenchAffix(
  affix: ActiveWorkbenchAffix,
  catalystId = '',
  catalystQuality = 0,
): string {
  const scale = getCatalystScaleForTags(affix.tags, catalystId, catalystQuality);
  const body = interpolateAffixTemplate(affix.template, affix.roll, scale);
  return body
    .split('\n')
    .map((line) => (affix.crafted ? `{crafted}${line}` : line))
    .join('\n');
}

export function getDefaultAffixesForCategory(category: CraftCategory): ActiveWorkbenchAffix[] {
  const defaultIds =
    category === 'weapon'
      ? ['wp_phys_inc', 'wp_phys_flat', 'ws_aspd']
      : category === 'armour'
        ? ['ap_life', 'as_fire_res', 'as_light_res']
        : ['xp_life', 'xs_fire_res', 'xs_light_res'];
  return defaultIds
    .map((id) => WORKBENCH_AFFIX_POOL.find((d) => d.id === id))
    .filter((d): d is WorkbenchAffixDef => Boolean(d))
    .map((def) => ({
      defId: def.id,
      kind: def.kind,
      template: def.template,
      tags: def.tags,
      roll: 50,
      crafted: false,
    }));
}

export function addWorkbenchAffix(
  list: readonly ActiveWorkbenchAffix[],
  def: WorkbenchAffixDef,
  defaultRoll = 50,
): ActiveWorkbenchAffix[] {
  if (list.some((a) => a.defId === def.id)) return [...list];
  const sameKindCount = list.filter((a) => a.kind === def.kind).length;
  const cap = def.kind === 'prefix' ? MAX_PREFIXES : MAX_SUFFIXES;
  if (sameKindCount >= cap) return [...list];
  return [
    ...list,
    {
      defId: def.id,
      kind: def.kind,
      template: def.template,
      tags: def.tags,
      roll: clampRollPct(defaultRoll),
      crafted: false,
    },
  ];
}

export function removeWorkbenchAffix(
  list: readonly ActiveWorkbenchAffix[],
  defId: string,
): ActiveWorkbenchAffix[] {
  return list.filter((a) => a.defId !== defId);
}

export function updateWorkbenchAffixRoll(
  list: readonly ActiveWorkbenchAffix[],
  defId: string,
  roll: number,
): ActiveWorkbenchAffix[] {
  const clamped = clampRollPct(roll);
  return list.map((a) => (a.defId === defId ? { ...a, roll: clamped } : a));
}

export function toggleWorkbenchAffixCrafted(
  list: readonly ActiveWorkbenchAffix[],
  defId: string,
): ActiveWorkbenchAffix[] {
  return list.map((a) => (a.defId === defId ? { ...a, crafted: !a.crafted } : a));
}

export function getCraftPoolLabel(
  pool: CraftModPoolId | 'all',
  locale: Locale,
  _game: GameId,
): string {
  const labels = {
    all: ['全部词缀池', 'All Pools', '全部詞綴池'],
    base: ['基础词缀', 'Base', '基礎詞綴'],
    abyss: ['深渊词缀', 'Abyss', '深淵詞綴'],
    breach: ['裂隙词缀', 'Breach', '裂隙詞綴'],
    essence: ['精华词缀', 'Essence', '精華詞綴'],
    crafted: ['工艺台词缀', 'Crafted', '工藝台詞綴'],
    influence: ['势力词缀', 'Influence', '勢力詞綴'],
    corrupted: ['腐化基底', 'Corrupted', '腐化基底'],
  };
  return labels[pool][locale === 'en' ? 1 : locale === 'zh-TW' ? 2 : 0]!;
}

export function getExplicitPoolsForGame(game: GameId): readonly CraftModPoolId[] {
  return getAvailablePoolsForGame(game).filter((pool) => pool !== 'corrupted');
}

export type WorkbenchSlotEntry = ActiveWorkbenchAffix | null;
export interface ActiveCorruptedImplicit {
  familyId: string;
  tierId: string;
  group: string;
  template: string;
  tags: readonly string[];
  roll: number;
  ilvl?: number;
}

export function createActiveAffixFromFamily(
  family: CraftModFamily,
  tierIndex = 0,
  roll = 50,
): ActiveWorkbenchAffix {
  const tier = family.tiers[tierIndex] ?? family.tiers[0];
  if (!tier || family.kind === 'corrupted')
    throw new Error('An explicit affix requires an explicit family with tiers');
  return {
    defId: family.id,
    familyId: family.id,
    pool: family.pool,
    kind: family.kind,
    group: family.group,
    template: tier.template,
    tags: family.modTags,
    tierId: tier.id,
    tierNumber: tier.tier,
    ilvl: tier.ilvl,
    affixName: tier.affix,
    roll: clampRollPct(roll),
    crafted: family.pool === 'crafted',
  };
}

export function switchAffixTier(
  affix: ActiveWorkbenchAffix,
  family: CraftModFamily,
  tierId: string,
): ActiveWorkbenchAffix {
  const index = family.tiers.findIndex((tier) => tier.id === tierId);
  if (index < 0) return affix;
  return {
    ...createActiveAffixFromFamily(family, index, affix.roll),
    crafted: affix.crafted,
  };
}

export function setSlotAffix(
  slots: readonly WorkbenchSlotEntry[],
  slotIdx: number,
  affix: WorkbenchSlotEntry,
): WorkbenchSlotEntry[] {
  const next = Array.from({ length: 3 }, (_, index) => slots[index] ?? null);
  if (Number.isInteger(slotIdx) && slotIdx >= 0 && slotIdx < 3) next[slotIdx] = affix;
  return next;
}

const DEFAULT_PREFIX_GROUPS = [
  'MovementVelocity',
  'IncreasedLife',
  'LocalPhysicalDamagePercent',
  'LocalPhysicalDamage',
  'LocalPhysicalDamageTwoHanded',
  'SpellDamage',
  'LocalEnergyShieldPercent',
  'LocalEnergyShield',
  'EnergyShield',
] as const;

const DEFAULT_SUFFIX_GROUPS = [
  'FireResistance',
  'LightningResistance',
  'ColdResistance',
  'IncreasedAttackSpeed',
  'IncreasedCastSpeed',
  'CriticalStrikeChance',
  'CriticalStrikeMultiplier',
  'Strength',
  'Dexterity',
  'Intelligence',
] as const;

/**
 * Builds starter 3-slot prefix/suffix arrays backed by official T1 craft families for the exact
 * base item whenever official craft mods are loaded, leaving at least one free Prefix & Suffix
 * slot for immediate experimentation and keeping right-side T-tier selectors active on first open.
 */
export function getDefaultSlotsForBase(
  game: GameId,
  slot: EquipmentSlotId,
  baseEntry?: BaseItemStatsEntry,
): {
  prefixes: [WorkbenchSlotEntry, WorkbenchSlotEntry, WorkbenchSlotEntry];
  suffixes: [WorkbenchSlotEntry, WorkbenchSlotEntry, WorkbenchSlotEntry];
} {
  if (hasOfficialCraftModsLoaded(game)) {
    const pick = (kind: AffixKind, priority: readonly string[], limit: number) => {
      const families = queryCraftModFamilies({ game, slot, baseEntry, kind, pool: 'base' });
      const chosen: ActiveWorkbenchAffix[] = [];
      const seenGroups = new Set<string>();
      for (const group of priority) {
        if (chosen.length >= limit) break;
        const match = families.find(
          (f) => f.group === group && f.tiers.length > 0 && !seenGroups.has(f.group),
        );
        if (match) {
          chosen.push(createActiveAffixFromFamily(match, 0, 50));
          seenGroups.add(match.group);
        }
      }
      if (chosen.length === 0 && families[0] && families[0].tiers.length > 0) {
        chosen.push(createActiveAffixFromFamily(families[0], 0, 50));
      }
      return setSlotAffix(chosen, -1, null) as [
        WorkbenchSlotEntry,
        WorkbenchSlotEntry,
        WorkbenchSlotEntry,
      ];
    };
    const isWeapon = slot.startsWith('Weapon');
    return {
      prefixes: pick('prefix', DEFAULT_PREFIX_GROUPS, isWeapon ? 2 : slot === 'Boots' ? 2 : 1),
      suffixes: pick('suffix', DEFAULT_SUFFIX_GROUPS, isWeapon ? 1 : 2),
    };
  }
  const defaults = getDefaultAffixesForCategory(getCraftCategoryForSlot(slot));
  return {
    prefixes: setSlotAffix(
      defaults.filter((affix) => affix.kind === 'prefix'),
      -1,
      null,
    ) as [WorkbenchSlotEntry, WorkbenchSlotEntry, WorkbenchSlotEntry],
    suffixes: setSlotAffix(
      defaults.filter((affix) => affix.kind === 'suffix'),
      -1,
      null,
    ) as [WorkbenchSlotEntry, WorkbenchSlotEntry, WorkbenchSlotEntry],
  };
}

/** The caller uses these synthetic families only until the game's official data has loaded. */
export function getFallbackFamiliesForSlot(
  slot: EquipmentSlotId,
  kind: AffixKind,
): CraftModFamily[] {
  return WORKBENCH_AFFIX_POOL.filter(
    (def) => def.category === getCraftCategoryForSlot(slot) && def.kind === kind,
  ).map((def) => ({
    id: def.id,
    kind: def.kind,
    pool: 'base',
    group: def.id,
    weightKeys: [],
    modTags: def.tags,
    tiers: [{ id: `${def.id}:1`, tier: 1, ilvl: 1, template: def.template }],
  }));
}

export function filterBasesForWorkbenchSlot(
  allBases: Array<{ name: string; entry: BaseItemStatsEntry }>,
  slot: EquipmentSlotId,
  game: GameId,
  search: string,
  _locale: Locale,
  resolveBaseLabel: (name: string) => string,
): Array<{ name: string; entry: BaseItemStatsEntry }> {
  let bases = allBases.filter(({ name, entry }) =>
    baseMatchesEquipmentSlot(slot, entry, game, name),
  );
  if (bases.length === 0) {
    const category = getCraftCategoryForSlot(slot);
    bases = allBases.filter(
      ({ entry }) =>
        !entry.itemType &&
        (category === 'weapon'
          ? !!entry.weapon
          : category === 'armour'
            ? !!entry.armour
            : !entry.weapon && !entry.armour),
    );
  }
  const query = search.trim().toLocaleLowerCase();
  return bases.filter(
    ({ name }) =>
      !query ||
      name.toLocaleLowerCase().includes(query) ||
      resolveBaseLabel(name).toLocaleLowerCase().includes(query),
  );
}

export interface LoadedWorkbenchState {
  baseName: string;
  quality: number;
  catalyst: string;
  catalystQuality: number;
  prefixes: [WorkbenchSlotEntry, WorkbenchSlotEntry, WorkbenchSlotEntry];
  suffixes: [WorkbenchSlotEntry, WorkbenchSlotEntry, WorkbenchSlotEntry];
  corruptedImplicit: ActiveCorruptedImplicit | null;
  preservedImplicits: string[];
  preservedCustomExplicits: string[];
  preservedSockets?: string;
  preservedRunes?: string[];
  sourceItemName?: string;
  sourceCorrupted?: boolean;
}

function matchFallbackLine(line: string, slot: EquipmentSlotId) {
  const crafted = line.includes('{crafted}');
  const body = line.replace(/\{[^}]*\}/g, '').trim();
  for (const kind of ['prefix', 'suffix'] as const) {
    for (const family of getFallbackFamiliesForSlot(slot, kind)) {
      const tier = family.tiers[0]!;
      // Enumerate the integer roll positions rather than accepting text-only matches with out-of-range values.
      for (let roll = 0; roll <= 100; roll++) {
        if (interpolateAffixTemplate(tier.template, roll) === body)
          return { family, tier, roll, crafted };
      }
    }
  }
  return null;
}

const stripCrafted = (line: string) => line.replace(/\{crafted\}/g, '');

function collectCompanionLines(
  lines: readonly string[],
  template: string,
  lineIndex: number,
  consumed: ReadonlySet<number>,
  crafted: boolean,
): number[] | null {
  const shape = (line: string) =>
    stripCrafted(line)
      .replace(/\(-?\d+(?:\.\d+)?--?\d+(?:\.\d+)?\)/g, '0')
      .replace(/[+-]?\d+(?:\.\d+)?/g, '#');
  const indices: number[] = [];
  const candidates = lines.map((_, i) => i).filter((i) => i >= lineIndex);
  for (const templateLine of template.split('\n')) {
    const companion = candidates.find(
      (i) =>
        !consumed.has(i) &&
        !indices.includes(i) &&
        lines[i]!.includes('{crafted}') === crafted &&
        shape(lines[i]!) === shape(templateLine),
    );
    if (companion === undefined) return null;
    indices.push(companion);
  }
  return indices.includes(lineIndex) ? indices : null;
}

export function loadEquippedItemIntoWorkbench(
  item: Item,
  game: GameId,
  slot: EquipmentSlotId,
  baseEntry?: BaseItemStatsEntry,
): LoadedWorkbenchState {
  const state: LoadedWorkbenchState = {
    baseName: item.baseName,
    quality: item.quality,
    catalyst: item.catalyst ?? '',
    catalystQuality: item.catalystQuality ?? 0,
    prefixes: [null, null, null],
    suffixes: [null, null, null],
    corruptedImplicit: null,
    preservedImplicits: [],
    preservedCustomExplicits: [],
    preservedSockets: item.sockets,
    preservedRunes: item.runes ? [...item.runes] : undefined,
    sourceItemName: item.name,
    sourceCorrupted: item.corrupted,
  };
  const consumedImplicits = new Set<number>();
  for (const [lineIndex, line] of item.implicits.entries()) {
    if (consumedImplicits.has(lineIndex)) continue;
    const match =
      item.corrupted && !state.corruptedImplicit
        ? matchItemModLineToCraftFamily(line, {
            game,
            slot,
            baseEntry,
            kind: 'corrupted',
          })
        : null;
    const companions = match
      ? collectCompanionLines(
          item.implicits,
          match.tier.template,
          lineIndex,
          consumedImplicits,
          false,
        )
      : null;
    if (match && companions) {
      for (const i of companions) consumedImplicits.add(i);
      const original = companions.map((i) => item.implicits[i]!).join('\n');
      state.corruptedImplicit = {
        familyId: match.family.id,
        group: match.family.group,
        tierId: match.tier.id,
        template:
          interpolateAffixTemplate(match.tier.template, match.roll) === original
            ? match.tier.template
            : original,
        tags: match.family.modTags,
        roll: clampRollPct(match.roll),
        ilvl: match.tier.ilvl,
      };
    } else state.preservedImplicits.push(line);
  }
  const groups = new Set<string>();
  const consumed = new Set<number>();
  for (const [lineIndex, line] of item.explicits.entries()) {
    if (consumed.has(lineIndex)) continue;
    const match =
      matchItemModLineToCraftFamily(line, { game, slot, baseEntry }) ??
      (!hasOfficialCraftModsLoaded(game) ? matchFallbackLine(line, slot) : null);
    if (!match || match.family.kind === 'corrupted' || groups.has(match.family.group)) {
      state.preservedCustomExplicits.push(line);
      continue;
    }
    const slots = match.family.kind === 'prefix' ? state.prefixes : state.suffixes;
    const index = slots.indexOf(null);
    if (index < 0) {
      state.preservedCustomExplicits.push(line);
      continue;
    }
    const tierIndex = match.family.tiers.findIndex((tier) => tier.id === match.tier.id);
    const affix = createActiveAffixFromFamily(match.family, tierIndex, match.roll);
    // Claim every companion line of a hybrid once, so tier changes cannot duplicate its stats.
    // Incomplete hybrids remain custom lines rather than introducing stats absent from the source.
    const companionIndices = collectCompanionLines(
      item.explicits,
      affix.template,
      lineIndex,
      consumed,
      match.crafted,
    );
    if (!companionIndices) {
      state.preservedCustomExplicits.push(line);
      continue;
    }
    for (const i of companionIndices) consumed.add(i);
    // Independently rolled hybrid values are preserved exactly until a tier is explicitly selected.
    const original = companionIndices.map((i) => stripCrafted(item.explicits[i]!)).join('\n');
    slots[index] = {
      ...affix,
      template:
        interpolateAffixTemplate(affix.template, affix.roll) === original
          ? affix.template
          : original,
      crafted: match.crafted,
    };
    groups.add(match.family.group);
  }
  return state;
}

export function buildCraftedRareItem(opts: {
  id?: string;
  baseName: string;
  baseEntry?: BaseItemStatsEntry;
  slot: EquipmentSlotId;
  quality: number;
  affixes: readonly ActiveWorkbenchAffix[];
  catalyst?: string;
  catalystQuality?: number;
  corruptedImplicit?: ActiveCorruptedImplicit | null;
  preservedImplicits?: readonly string[];
  preservedCustomExplicits?: readonly string[];
  sockets?: string;
  runes?: readonly string[];
  corrupted?: boolean;
}): Item {
  const canUseCatalyst = isCatalystSlot(opts.slot);
  const activeCatalyst = canUseCatalyst && opts.catalyst ? opts.catalyst : '';
  const activeCatQual =
    activeCatalyst && opts.catalystQuality
      ? Math.max(0, Math.min(20, Math.round(opts.catalystQuality)))
      : 0;

  const prefixes = opts.affixes.filter((a) => a.kind === 'prefix').slice(0, MAX_PREFIXES);
  const suffixes = opts.affixes.filter((a) => a.kind === 'suffix').slice(0, MAX_SUFFIXES);
  const ordered = [...prefixes, ...suffixes];

  const explicits = ordered.flatMap((a) =>
    serializeWorkbenchAffix(a, activeCatalyst, activeCatQual).split('\n'),
  );
  explicits.push(...(opts.preservedCustomExplicits ?? []).flatMap((line) => line.split('\n')));
  const defaultImplicits = opts.baseEntry?.implicit?.split('\n') ?? [];
  let implicits = [...(opts.preservedImplicits ?? defaultImplicits)];
  if (opts.corruptedImplicit) {
    implicits = implicits.filter(
      (line) =>
        !defaultImplicits.some(
          (template) =>
            template === line ||
            Array.from({ length: 101 }, (_, roll) =>
              interpolateAffixTemplate(template, roll),
            ).includes(line),
        ),
    );
    implicits.push(
      ...interpolateAffixTemplate(
        opts.corruptedImplicit.template,
        opts.corruptedImplicit.roll,
      ).split('\n'),
    );
  }

  // Catalyst scaling is already baked into `explicits` so live WebPoB calculations reflect the
  // boosted values immediately. Omit `catalyst` / `catalystQuality` headers on the crafted Item so
  // Desktop PoB1/PoB2 and WebPoB round-trips never double-scale the already-baked affix values.
  return {
    id: opts.id ?? `craft_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
    name: `Crafted ${opts.baseName}`,
    baseName: opts.baseName,
    rarity: 'RARE',
    slotType: opts.slot,
    quality: Math.max(0, Math.min(30, Math.round(opts.quality))),
    weaponStats: opts.baseEntry?.weapon,
    armourStats: opts.baseEntry?.armour,
    implicits,
    explicits,
    ...(opts.corruptedImplicit || opts.corrupted ? { corrupted: true } : {}),
    ...(opts.sockets !== undefined ? { sockets: opts.sockets } : {}),
    ...(opts.runes !== undefined ? { runes: [...opts.runes] } : {}),
    localStatsPrecomputed: false,
  };
}

import type { EquipmentSlotId, Item, Locale } from '@webpob/core';
import type { BaseItemStatsEntry } from '@webpob/data';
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
  return affix.crafted ? `{crafted}${body}` : body;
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

export function buildCraftedRareItem(opts: {
  id?: string;
  baseName: string;
  baseEntry?: BaseItemStatsEntry;
  slot: EquipmentSlotId;
  quality: number;
  affixes: readonly ActiveWorkbenchAffix[];
  catalyst?: string;
  catalystQuality?: number;
}): Item {
  const canUseCatalyst = isCatalystSlot(opts.slot);
  const activeCatalyst = canUseCatalyst && opts.catalyst ? opts.catalyst : '';
  const activeCatQual =
    activeCatalyst && opts.catalystQuality ? Math.max(0, Math.min(20, Math.round(opts.catalystQuality))) : 0;

  const prefixes = opts.affixes.filter((a) => a.kind === 'prefix').slice(0, MAX_PREFIXES);
  const suffixes = opts.affixes.filter((a) => a.kind === 'suffix').slice(0, MAX_SUFFIXES);
  const ordered = [...prefixes, ...suffixes];

  const explicits = ordered.map((a) => serializeWorkbenchAffix(a, activeCatalyst, activeCatQual));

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
    implicits: opts.baseEntry?.implicit ? [opts.baseEntry.implicit] : [],
    explicits,
    localStatsPrecomputed: false,
  };
}

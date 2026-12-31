import { getWeaponSetForSlot, isSlotActiveForWeaponSet } from '@webpob/core';
import type { Build, GameId, GemInstance, Mod, ModOrigin, ModType } from '@webpob/core';
import { getGemById } from '@webpob/data';
import { grantSourceId, orderedActiveEffects } from './grantedEffects.js';
import type { EvaluatedStat, ModDB } from './modDb.js';

type Source = ModOrigin & { source: string; actor?: string; target?: string };
const canonical = (key: string) => key.trim().toLowerCase();
export const sourceIds = {
  base: 'mech:base',
  campaign: 'mech:campaign_penalty',
  custom: 'config:custom_modifiers',
  chill: 'mech:poe2.chill',
  chillCorrection: 'mech:poe2.chill_slowing_potency',
  melding: 'mech:poe1.melding_of_the_flesh',
  enmity: 'mech:poe1.enmity_fallback',
  versatileCaps: 'mech:poe1.versatile_combatant_caps',
  tree(game: GameId, version: string, node: number, variant: string | number | undefined, mechanic: string) {
    return JSON.stringify(['tree', game, version, node, variant ?? null, canonical(mechanic)]);
  },
  item(game: GameId, slot: string, name: string) {
    return JSON.stringify(['item', game, slot, canonical(name)]);
  },
  derived(mechanic: string) {
    return 'derived:' + canonical(mechanic);
  },
};

export function sourceIs(mod: Source, id: string, legacy: string | RegExp): boolean {
  return mod.sourceId !== undefined ? mod.sourceId === id
    : typeof legacy === 'string' ? mod.source === legacy : legacy.test(mod.source);
}

export function itemOrigin(game: GameId, slot: string, name: string, implicit = false): ModOrigin {
  const set = getWeaponSetForSlot(slot);
  return { sourceId: sourceIds.item(game, slot, name), sourceSlot: slot,
    ...(implicit && { sourceImplicit: true }),
    ...(set && { sourceWeaponSet: set }) };
}

// Read the established item protocol once, before a modifier is scaled or relabelled.
export function parseOrigin(game: GameId, source: string): ModOrigin | undefined {
  if (source === 'Custom Modifiers') return { sourceId: sourceIds.custom };
  const jewel = source.match(/^Jewel \((\d+)\): (.+?)( \[Implicit\])?$/);
  if (jewel) return itemOrigin(game, 'Jewel ' + jewel[1], jewel[2]!, !!jewel[3]);
  const item = source.match(/^(?:Item|Unique) \(([^)]+)\): (.+?)( \[Implicit\])?$/);
  return item ? itemOrigin(game, item[1]!, item[2]!, !!item[3]) : undefined;
}

export function equipmentSlot(mod: Source): string | undefined {
  if (mod.sourceId !== undefined) return mod.sourceSlot;
  return mod.source.match(/^(?:Item|Unique|PoE 2 Rune|Per-Socket) \(([^)]+)\)/i)?.[1];
}

export function equipmentSpirit(mod: Source): boolean {
  const slot = equipmentSlot(mod);
  if (slot) return !/\b(?:Jewel|Socket|Flask|Charm|Graft)\b/i.test(slot);
  return mod.sourceId === undefined && !/\bJewel\b/i.test(mod.source) &&
    (/^(?:Per-Socket\b|PoE 2 Rune\b|Socketed \(|(?:Amulet|Quiver|Focus|Gloves|Boots) Effect \(|Ingenuity\b)/i.test(mod.source) ||
      /\((?:[+-]?\d+% )?Ring [123]:/i.test(mod.source));
}

function mechanicKey(source: string): string {
  return canonical(source.replace(/^(?:Tree|Passive|Ascendancy|Keystone|Unique|Item|Jewel|Aura\/Buff|Skill|Buff|Support Buff)(?: \([^)]+\))?:\s*/i, '')
    .replace(/\s+(?:\([^)]*\)|\[Implicit\])$/, ''));
}

export function derivedId(source: string) {
  switch (source) {
    case 'Ascendancy: Commander of Darkness': return 'mech:poe1.commander_of_darkness';
    case 'Ascendancy: Integrated Efficiency': return 'mech:poe2.integrated_efficiency';
    case 'Ascendancy: Heart of Destruction': return 'mech:poe1.heart_of_destruction';
    default: return sourceIds.derived(mechanicKey(source));
  }
}

export function fromMechanic(mod: Source, mechanic: string): boolean {
  const key = canonical(mechanic);
  if (mod.sourceId === undefined) return mechanicKey(mod.source) === key;
  if (mod.sourceId === sourceIds.derived(key)) return true;
  if (!mod.sourceId.startsWith('["tree",') && !mod.sourceId.startsWith('["item",')) return false;
  try {
    const parts = JSON.parse(mod.sourceId);
    return Array.isArray(parts) && parts.length === (parts[0] === 'tree' ? 6 : 4) && parts.at(-1) === key;
  } catch {
    return false;
  }
}

const aliases: Record<string, string> = {
  ColdTakenAsFire: 'ColdDamageTakenAsFire',
  LightningTakenAsFire: 'LightningDamageTakenAsFire',
  PhysTakenAsChaos: 'PhysicalDamageTakenAsChaos',
  PhysTakenAsFire: 'PhysicalDamageTakenAsFire',
};

export function semanticStat(name: string): string {
  return aliases[name] ?? name;
}

// Object property order differs between the parser and compiled tables.
// Preserve array order and compare each occurrence separately.
export function passiveLineKey(mod: Mod): string {
  return JSON.stringify([semanticStat(mod.name), mod.type, mod.value, mod.flags, mod.keywordFlags,
    mod.actor ?? 'player', mod.target ?? 'player', mod.condition, mod.omniDiv, mod.tags ?? []],
    (_key, value) => value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
}

export function treeOwnsStat(db: ModDB, stat: string, sourceId: string, nodeId: number,
  type?: ModType, target: Mod['target'] = 'player'): boolean {
  const name = semanticStat(stat);
  const names = [name, ...Object.keys(aliases).filter(alias => aliases[alias] === name)];
  return names.some(key => db.rawMods(key).some(mod => mod.sourceId === sourceId &&
    (mod.sourceNodeId === undefined || mod.sourceNodeId === nodeId) &&
    (mod.actor ?? 'player') === 'player' && (mod.target ?? 'player') === target && (!type || mod.type === type)));
}

/** Raw ownership prevents fallbacks even while a conditional line is inactive. */
export function hasRawSourceMod(db: ModDB, stat: string, mechanic: string, type?: ModType, value?: number): boolean {
  return db.rawMods(stat).some(mod => (!type || mod.type === type) && (value === undefined || mod.value === value) &&
    fromMechanic(mod, mechanic));
}

export function hasPerStatMod(db: ModDB, stat: string, perStat: string, mechanic: string): boolean {
  return db.rawMods(stat).some(mod => fromMechanic(mod, mechanic) &&
    mod.tags?.some(tag => tag.type === 'PerStat' && tag.stat === perStat));
}

export function hasSourceMod(db: ModDB, stat: string, mechanic: string, type?: ModType): boolean {
  return db.calcStat(stat).sources.some(mod => (!type || mod.type === type) && fromMechanic(mod, mechanic));
}

/** Match the active grant instance, including part, stat set and secondary effects. */
export function skillSource(mod: Source, build: Build, name: string, gem?: GemInstance, slot?: number,
  actor: 'player' | 'enemy' = 'player'): boolean {
  if ((mod.actor ?? mod.target ?? actor) !== actor) return false;
  if (mod.sourceId === undefined) return /^(?:(?:Aura\/Buff|Skill|Buff|Support Buff):\s*)?[^:]+$/i.test(mod.source) &&
    fromMechanic(mod, name);
  if (mod.sourceId === sourceIds.derived(name)) return true;
  const lookup = (id: string) => getGemById(build.game, id);
  return build.skills.some(group => group.enabled && isSlotActiveForWeaponSet(group.slot, build.activeWeaponSet, build.game) &&
    (!group.weaponSets?.length || group.weaponSets.includes(build.activeWeaponSet)) &&
    group.gems.some(inst => {
      if (!inst.enabled || (gem && inst !== gem)) return false;
      const def = lookup(inst.gemId);
      if (!def) return false;
      const effects = orderedActiveEffects(def, inst, lookup);
      if (effects.length) return effects.some(effect => (!slot || effect.grant.slot === slot) &&
        effect.def.name.en === name && mod.sourceId === grantSourceId(inst, effect.grant.slot));
      return (!def.grants?.length || def.category === 'support') &&
        def.name.en === name && mod.sourceId === grantSourceId(inst, slot);
    }));
}

type Entry = EvaluatedStat['sources'][number];
function lineKey(entry: Entry) {
  return JSON.stringify([entry.sourceId ?? entry.source, entry.nodeId, entry.sourceLine,
    entry.actor, entry.target, entry.sourceImplicit, entry.sourceSlot, entry.sourceWeaponSet, entry.value]);
}

/** Subtract complete three-element rows as a multiset. Equal rolls on different
 * lines or in different slots are independent contributions. */
export function fireOnly(db: ModDB, suffix: 'Resist' | 'ResistMax'): number {
  const counts = (element: string) => {
    const result = new Map<string, number>();
    for (const entry of db.calcStat(element + suffix).sources) {
      if (entry.type !== 'BASE') continue;
      const key = lineKey(entry);
      result.set(key, (result.get(key) ?? 0) + 1);
    }
    return result;
  };
  const cold = counts('Cold'), lightning = counts('Lightning');
  let total = 0;
  for (const entry of db.calcStat('Fire' + suffix).sources) {
    if (entry.type !== 'BASE' || typeof entry.value !== 'number' ||
        sourceIs(entry, sourceIds.base, 'Base') || sourceIs(entry, sourceIds.campaign, 'Campaign Penalty')) continue;
    const key = lineKey(entry);
    const c = cold.get(key) ?? 0, l = lightning.get(key) ?? 0;
    if (c && l) {
      cold.set(key, c - 1);
      lightning.set(key, l - 1);
    } else total += entry.value;
  }
  return total;
}

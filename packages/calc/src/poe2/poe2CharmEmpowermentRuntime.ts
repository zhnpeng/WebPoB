import type { Build, Item } from '@webpob/core';
import {
  getPoe2CharmEmpowerment, getPoe2CharmEmpowermentName, resolvePoe2RuneNameToEn,
} from '@webpob/data';
import {
  collectEquippedPoe2Charms, collectExtraSocketedEquipment, resolvePoe2CharmBaseName,
} from '../equipmentAndFlasks.js';
import type { ModDB } from '../modDb.js';
import { parseModLine } from '../modParser.js';
import { evaluateModTags } from '../modTagEval.js';

export interface ActiveCharmEmpowerment {
  charmName: string;
  mods: string[];
  source: string;
}

function wildwoodSource(db: ModDB): string | undefined {
  const flag = 'WildwoodEmpowermentsFromCharms';
  if (!db.flag(flag)) return undefined;
  const grants = db.entriesByPrefix(flag).flatMap(([, mods]) => mods)
    .filter(mod => mod.name === flag && mod.type === 'FLAG' && mod.value === true &&
      !mod.flags && !mod.keywordFlags && evaluateModTags(mod, db.getEvalContext()).active);
  // CalcSetup checks the item store first, then the player, then passive nodes.
  return (grants.find(mod => mod.source.startsWith('Item (')) ??
    grants.find(mod => !mod.source.startsWith('Tree:')) ?? grants[0])?.source;
}

/** Resolve after all item, passive and player flags, before defence reads any stats. */
export function applyPoe2CharmEmpowerments(build: Build, db: ModDB): ActiveCharmEmpowerment[] | undefined {
  const disabled = db.flag('CannotUseCharms');
  const source = wildwoodSource(db);
  if (!disabled && !source) return undefined;
  const equipped = collectEquippedPoe2Charms(build);
  if (disabled) {
    // Setup suppresses normal charm buffs with a zero activation limit. The
    // number of available sockets is independent of that activation limit.
    const cap = /^0[_.]/.test(build.tree.treeVersion ?? '') ? 3 : 6;
    const beltFallback = build.equipped.Belt && !db.calcStat('CharmSlots').sources
      .some(mod => mod.source.startsWith('Item (Belt):')) ? 1 : 0;
    const limit = db.override('CharmLimit') ?? db.override('CharmSlots') ??
      (db.sum('BASE', ['CharmLimit', 'CharmSlots']) + beltFallback + Number(build.config.rawInputs?.__questCharmSlots ?? 0));
    const empty = Math.max(0, Math.min(cap, limit) - equipped.length);
    db.setStat('EmptyCharms', empty);
    db.setMultiplier('EmptyCharmSlot', empty);
    db.setCondition('UsingCharm', false);
    db.setCondition('ActiveCharm', false);
    for (const { item } of equipped) {
      const base = resolvePoe2CharmBaseName(item) ?? item.baseName;
      db.setCondition('Using' + base.replace(/\s+/g, ''), false);
    }
  }
  if (!source) return undefined;
  const bonuses = new Map<string, ActiveCharmEmpowerment>();
  for (const { item } of equipped) {
    const charmName = getPoe2CharmEmpowermentName(item);
    const key = charmName.toLowerCase();
    const lines = getPoe2CharmEmpowerment(item);
    if (!lines || bonuses.has(key)) continue;
    bonuses.set(key, { charmName, mods: [...lines], source });
    for (const line of lines) db.addMods(parseModLine(line, source, { game: 'poe2' }));
  }
  return [...bonuses.values()].sort((a, b) => a.charmName.localeCompare(b.charmName, 'en'));
}

/** Count each occupied socket on its active parent, including duplicate jewels. */
export function applyPoe2SocketedMultipliers(
  build: Build, db: ModDB, equipment: ReadonlyArray<{ slot: string; item: Item }>,
): void {
  const counts = new Map<string, number>();
  const count = (slot: string, base: string) => {
    const name = base.replace(/\s+/g, '');
    if (!name || /^none$/i.test(name)) return;
    const key = name + 'SocketedIn' + slot;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  };
  for (const { slot, item } of equipment) {
    for (const rune of item.runes ?? []) count(slot, resolvePoe2RuneNameToEn(rune));
  }
  for (const { parentSlot, item } of collectExtraSocketedEquipment(build)) {
    if (parentSlot && equipment.some(entry => entry.slot === parentSlot)) count(parentSlot, item.baseName);
  }
  for (const [key, value] of counts) db.setMultiplier(key, value);
  for (const [, mods] of db.entriesByPrefix('PhysicalDamageGainAs')) {
    for (const mod of mods) {
      if (!mod.tags?.some(tag => tag.type === 'Multiplier' && tag.var.endsWith('SocketedIn{SlotName}'))) continue;
      const slot = mod.source.match(/^Item \(([^)]+)\):/)?.[1];
      if (!slot) continue;
      mod.tags = mod.tags.map(tag => tag.type === 'Multiplier'
        ? { ...tag, var: tag.var.replace('{SlotName}', slot) } : tag);
    }
  }
}

/** Share the configured enemy state with player-side ActorCondition tags. */
export function primePoe2UniqueConditions(db: ModDB, enemyDb: ModDB): void {
  const ctx = db.getEvalContext();
  let mainHandSource: string | undefined;
  let needsEnemy = false;
  for (const [, mods] of db.entriesByPrefix('')) {
    for (const mod of mods) {
      for (const tag of mod.tags ?? []) {
        if (tag.type === 'Condition' && tag.var === 'MainHandAttack' && !tag.neg) mainHandSource ??= mod.source;
        if (tag.type !== 'ActorCondition' || tag.actor !== 'enemy' || !tag.var) continue;
        needsEnemy = true;
        if (ctx.conditions['Enemy' + tag.var]) enemyDb.setCondition(tag.var, true);
      }
    }
  }
  if (mainHandSource) {
    // A single-weapon attack has no alternating-hand pass. Resolve the default
    // lazily so an explicit off-hand attack never inherits main-hand modifiers.
    db.addMod({ name: 'Condition:MainHandAttack', type: 'FLAG', value: true,
      flags: 0, keywordFlags: 0, source: mainHandSource, tags: [
        { type: 'SkillType', skillType: 'Attack' },
        { type: 'SkillType', skillType: 'NonWeaponAttack', neg: true },
        { type: 'Condition', var: 'OffHandAttack', neg: true },
      ] });
  }
  // EnemyModifier is normally routed when computing offence. Full Life can
  // also be queried by another item before those actor stores are split.
  for (const [, mods] of db.entriesByPrefix('EnemyCondition:FullLife')) {
    for (const mod of mods) {
      if (mod.target === 'enemy') enemyDb.addMod({ ...mod, name: 'Condition:FullLife' });
    }
  }
  const enemy = enemyDb.getEvalContext().conditions;
  if (enemy.FullLife) db.setCondition('EnemyFullLife', true);
  if (needsEnemy) db.setEvalContext({ ...ctx, actorConditions: { ...ctx.actorConditions, enemy } });
}

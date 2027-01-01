import { getGemById, getSelectedPassiveVariantEffect, getTreeForGame } from '@webpob/data';
import { resolveActiveTreeReachability } from '../alternateClassStart.js';
import { isSkillGroupValidForActiveWeaponSet } from '../skillGroupEligibility.js';
import { resolveGemLevelEntry } from '../calcSharedHelpers.js';
import { CONFIG_FIELDS, isSlotActiveForWeaponSet, type Build, type BuildConfig } from '@webpob/core';
import { canSupportActiveSkill } from '../supportCompatibility.js';
import { spiritSkillAvailability } from './spiritReservation.js';
import type { ModDB } from '../modDb.js';

// The shared setup skips all slotted groups as possible item grants. Native
// skill gems with a slot still contribute to Virtuous Barrier (CalcSetup.lua).
export function includeSlottedMotes(build: Build, db: ModDB) {
  if (!db.rawMods('ManaRegen').some(mod => mod.tags?.some(tag =>
    tag.type === 'Multiplier' && tag.var === 'IntelligenceMoteSkillCount'))) return;
  for (const group of build.skills) {
    if (!group.slot || !group.enabled || group.source) continue;
    for (const gem of group.gems) {
      if (!gem.enabled || gem.fromItem) continue;
      const def = getGemById('poe2', gem.gemId);
      if (!def || def.category !== 'active' || /^poe2_(playerdefault|virtuousbarrier)/.test(def.id)) continue;
      if (gem.enableGlobal1 === false && def.tags.some(t => t === 'aura' || t === 'persistent')) continue;
      const attrs = ['Strength', 'Dexterity', 'Intelligence'].filter(attr => def.tags.includes(attr.toLowerCase()));
      for (const attr of attrs) {
        const key = attr + 'MoteSkillCount';
        db.setMultiplier(key, (db.getEvalContext().multipliers[key] ?? 3) + (attrs.length === 1 ? 2 : 1));
      }
    }
  }
}

const whirlwindOptions = [
  ['whirlwindBuffCold', 'WhirlwindBuffCold', 'Chilled'],
  ['whirlwindBuffFire', 'WhirlwindBuffFire', 'Ignited'],
  ['whirlwindBuffLightning', 'WhirlwindBuffLightning', 'Shocked'],
] as const;

export function confluxOption(raw: BuildConfig['rawInputs']): number {
  const value = raw?.elementalConfluxElement;
  if (value === 'Lightning') return 2;
  if (value === 'Cold') return 3;
  if (value === 'Fire') return 4;
  return [2, 3, 4].includes(Number(value)) ? Number(value) : 1;
}

// ConfigOptions.lua defaults an active Into the Breach to ten flames.
// Explicit zero and the red/blue Lucid Dreaming choices suppress purple gain.
function primeBreachFlames(build: Build, db: ModDB) {
  const tree = getTreeForGame('poe2', build.tree.treeVersion);
  const waking = tree.nodes[50098];
  const reachable = resolveActiveTreeReachability(build, tree, { mode: build.activeWeaponSet }).reachable;
  if (!waking || waking.ascendancyId !== build.ascendancyId || !reachable.has(50098)) return;
  if (!build.skills.some(group => group.enabled && group.gems.some(gem =>
    gem.gemId === 'poe2_intothebreach' && gem.enabled && (gem.enableGlobalSlots?.[1] ?? gem.enableGlobal1) !== false) &&
    isSkillGroupValidForActiveWeaponSet(build, group))) return;
  const configured = CONFIG_FIELDS.poe2.purpleFlameStacks.resolve(build.config);
  db.setMultiplier('PurpleFlamesCount', configured.state === 'absent' ? 10 : configured.value);
  const lucid = tree.nodes[52395];
  if (!lucid || lucid.ascendancyId !== build.ascendancyId || !reachable.has(lucid.id)) return;
  const choice = getSelectedPassiveVariantEffect(lucid, build.tree.masteryEffects?.[lucid.id]);
  // An unselected multi-choice node exposes all its grants in CalcSetup.
  // Either colour restriction prevents the default purple flame buff.
  const stats = choice?.stats ?? build.tree.nodeOverrides?.[lucid.id]?.stats ??
    lucid.variantEffects?.flatMap(effect => effect.stats);
  for (const line of stats ?? []) {
    const colour = /^All Flames of Chayula (?:that you manifest )?are (Red|Blue|Purple)$/i.exec(line)?.[1];
    if (colour) db.addMod({ name: 'BreachFlameOnly' + colour, type: 'FLAG', value: true,
      flags: 0, keywordFlags: 0, source: lucid.name.en });
  }
}

export function primePoe2GemTags(db: ModDB, auraEnemyDb: ModDB, raw: BuildConfig['rawInputs'], build?: Build) {
  if (build) primeBreachFlames(build, db);
  db.addMod({ name: 'Multiplier:DemonFlameMaximum', type: 'BASE', value: 10, flags: 0, keywordFlags: 0, source: 'Base' });
  db.setCondition('EyeOfWinterCold', raw?.eyeOfWinterCold === true);
  db.setCondition('EyeOfWinterFire', raw?.eyeOfWinterFire === true);
  db.setCondition('EyeOfWinterLightning', raw?.eyeOfWinterLightning === true);
  const { Combat, Effective } = db.getEvalContext().conditions;
  const combat = Combat !== false && raw?.conditionCombat !== false;
  if (build?.tree.treeVersion === '1_0') {
    // A passive can be supplied by both the structured table and its text.
    // Neither source selects a boosted attack without an active boost.
    db.setCondition('VampiricBoostActive', combat && raw?.conditionVampiricallyBoosted === true);
    for (const name of ['Condition:VampiricallyBoosted', 'VampiricBoostCooldown']) {
      for (const mod of db.rawMods(name)) {
        if (mod.sourceNodeId !== undefined) mod.tags = [...(mod.tags ?? []), { type: 'Condition', var: 'VampiricBoostActive' }];
      }
    }
  }
  // ConfigOptions.lua gates player buffs on Combat and enemy effects on
  // Effective. Imported overrides can switch off either gate independently.
  const effective = Effective !== false && raw?.conditionEffective !== false;
  db.setCondition('Effective', effective);
  auraEnemyDb.setCondition('Effective', effective);
  db.setCondition('EnemyHigherLifePercent', raw?.clashCondition === true);
  db.setCondition('AilmentConsumed', effective && raw?.conditionAilmentConsumed === true);
  db.setCondition('UsedLifeFlaskInPast8Sec', combat && raw?.conditionUsedLifeFlaskInPast8Sec === true);
  db.setCondition('UsedManaFlaskInPast8Sec', combat && raw?.conditionUsedManaFlaskInPast8Sec === true);
  db.setCondition('KilledShockedLast3Seconds', combat && raw?.conditionKilledShockedLast3Seconds === true);
  db.setCondition('FrozenEnemyRecently', combat && raw?.conditionFrozenEnemyRecently === true);
  // Reapply mode gates after generic conditionEnemy* import on both actors.
  const isolated = effective && raw?.conditionEnemyIsolated === true;
  const crushed = effective && raw?.conditionEnemyCrushed === true;
  auraEnemyDb.setCondition('Isolated', isolated);
  auraEnemyDb.setCondition('Crushed', crushed);
  db.setCondition('EnemyIsolated', isolated);
  db.setCondition('EnemyCrushed', crushed);
  db.setCondition('BlockedRecently', combat && (raw?.conditionBlockedRecently === true ||
    raw?.conditionActiveBlockedRecently === true || raw?.conditionBlockedAttackRecently === true ||
    raw?.conditionBlockedSpellRecently === true));
  db.setCondition('HitMeleeRecently', combat && raw?.conditionHitMeleeRecently === true);
  db.setCondition('HitProjectileRecently', combat && raw?.conditionHitProjectileRecently === true);
  db.setCondition('UsedTravelSkillRecently', combat &&
    (raw?.conditionUsedTravelSkillRecently === true || raw?.conditionUsedDashRecently === true));
  db.setMultiplier('LocustStacks', combat ? CONFIG_FIELDS.poe2.locustStacks.resolve({ rawInputs: raw }).value : 0);
  // The generic raw importer skips numeric aliases registered by either game.
  const nearbyInput = raw?.multiplierNearbyEnemies;
  if (nearbyInput !== undefined) {
    const count = typeof nearbyInput === 'boolean' ? 0 : Number(nearbyInput);
    const nearby = combat && Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 0;
    db.setMultiplier('NearbyEnemies', nearby);
    db.setCondition('OnlyOneNearbyEnemy', nearby === 1);
  }
  for (const [input, condition, ailment] of whirlwindOptions) {
    const enabled = raw?.[input] === true;
    db.setCondition(condition, combat && enabled);
    if (effective && enabled) {
      auraEnemyDb.setCondition(ailment, true);
      db.setCondition(`Enemy${ailment}`, true);
    }
  }

  // Average uses a divisor of three in the compiled buff, each single element uses one.
  const option = confluxOption(raw);
  db.setMultiplier('ElementalConfluxLightningEffect', option === 1 ? 3 : Number(option === 2));
  db.setMultiplier('ElementalConfluxColdEffect', option === 1 ? 3 : Number(option === 3));
  db.setMultiplier('ElementalConfluxFireEffect', option === 1 ? 3 : Number(option === 4));
}

/** Styrn's Mountain buffs other skills after a block. Its ActiveBlock exclusion remains on the modifier. */
export function applyPoe2BlockSupport(build: Build, db: ModDB) {
  if (!db.getEvalContext().conditions.BlockedRecently) return;
  for (const group of build.skills) {
    if (!group.enabled || (group.weaponSets?.length && !group.weaponSets.includes(build.activeWeaponSet)) ||
        !isSlotActiveForWeaponSet(group.slot, build.activeWeaponSet, 'poe2')) continue;
    const gem = group.gems.find(g => g.enabled && g.enableGlobal1 !== false && g.gemId === 'poe2_styrnsmountainsupport');
    const support = gem && getGemById('poe2', gem.gemId);
    if (!gem || !support || !group.gems.some(active => {
      if (!active.enabled || active.enableGlobal1 === false) return false;
      const def = getGemById('poe2', active.gemId);
      return def?.category === 'active' && canSupportActiveSkill(support, def) &&
        spiritSkillAvailability(build, group, active, def, db) !== 'weapon_requirement';
    })) continue;
    const mods = resolveGemLevelEntry(support, gem.level)?.compiledMods ?? support.compiledMods ?? [];
    for (const mod of mods) {
      if (mod.target === 'player') db.addMod({ ...mod, source: 'Support Buff: ' + support.name.en });
    }
    return;
  }
}

/** Tactician #4086. A second placement of the same aura does not stack. */
export function applyEmbankmentAuras(build: Build, db: ModDB) {
  if (!db.flag('StrategicEmbankments')) return;
  const raw = build.config.rawInputs;
  const placed = raw?.totemsSummoned ?? raw?.multiplierSummonedTotem ?? raw?.multiplierActiveTotem ?? raw?.TotemsSummoned;
  if (placed !== undefined && !(Number(placed) > 0)) return;
  const granted = new Set<string>();
  for (const group of build.skills) {
    if (!group.enabled || (group.weaponSets?.length && !group.weaponSets.includes(build.activeWeaponSet)) ||
        !isSlotActiveForWeaponSet(group.slot, build.activeWeaponSet, 'poe2')) continue;
    for (const gem of group.gems) {
      if (!gem.enabled) continue;
      const def = getGemById('poe2', gem.gemId);
      if (!def?.skillTypes?.includes('SummonsTotem') || granted.has(def.id)) continue;
      const mods = resolveGemLevelEntry(def, gem.level)?.compiledMods ?? def.compiledMods ?? [];
      for (const mod of mods) {
        if (mod.target !== 'player' || !mod.tags?.some(tag =>
          tag.type === 'Condition' && tag.var === 'StrategicEmbankments')) continue;
        db.setCondition('StrategicEmbankments', true);
        granted.add(def.id);
        // The active skill resolver already installs the source totem's own compiled mods.
        db.addMod({ ...mod, source: 'Embankment: ' + def.name.en, sourceId: 'mech:poe2.embankment:' + def.id,
          tags: [...mod.tags, { type: 'SkillName', skillName: def.name.en, neg: true }] });
      }
    }
  }
}

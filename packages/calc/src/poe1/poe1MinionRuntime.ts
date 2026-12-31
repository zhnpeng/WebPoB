import { KeywordFlag, ModFlag, type Build, type GemInstance } from '@webpob/core';
import {
  findSpectreCompanionEntry,
  POE1_ANIMATE_GUARDIAN_EQUIP_SLOTS,
  resolveEffectivePoe1AnimateGuardianPresets,
} from '@webpob/data';
import { type MinionBaseProfile } from '../skillActorRuntime.js';
import { getPoe1SpellTotemLevel, getPoe1TotemBaseLife } from '../multiPartAndMetaRuntime.js';
import { ModDB } from '../modDb.js';

const GOLEM_TYPES = {
  stone: 'Stone', physical: 'Stone', flame: 'Flame', fire: 'Flame',
  ice: 'Ice', cold: 'Ice', lightning: 'Lightning', chaos: 'Chaos', carrion: 'Carrion',
} as const;

export function poe1GolemType(name: string): (typeof GOLEM_TYPES)[keyof typeof GOLEM_TYPES] | undefined {
  const kind = /^summon (stone|physical|flame|fire|ice|cold|lightning|chaos|carrion) golem\b/i.exec(name.trim())?.[1];
  return kind ? GOLEM_TYPES[kind.toLowerCase() as keyof typeof GOLEM_TYPES] : undefined;
}

const RESISTANCE_ELEMENTS = ['Fire', 'Cold', 'Lightning', 'Chaos'] as const;
const INHERITED_RESISTANCE_SOURCE = 'Minions gain added Resistances from player';

export function applyPoe1PlayerResistancesToMinions(
  playerDb: ModDB,
  minionDb: ModDB,
  playerResists?: { fire: number; cold: number; lightning: number; chaos: number },
): void {
  const pct = Math.max(0, playerDb.sum('BASE', ['MinionResFromPlayerPct', 'ResistanceAddedToMinions']));
  if (pct === 0 && !RESISTANCE_ELEMENTS.some((element) => minionDb.calcStat(`${element}Resist`).sources
    .some((mod) => mod.source === INHERITED_RESISTANCE_SOURCE))) return;
  const allMaxOverride = playerDb.override('AllResistMaxOverride');
  const maxResist = (element: (typeof RESISTANCE_ELEMENTS)[number]) => {
    const stat = `${element}ResistMax`;
    return Math.min(90, Math.round(allMaxOverride ?? playerDb.override(stat) ?? (playerDb.sum('BASE', stat) || 75)));
  };
  const highestElementalMax = playerDb.flag('ElementalResistMaxIsHighestResistMax')
    ? Math.max(maxResist('Fire'), maxResist('Cold'), maxResist('Lightning')) : undefined;
  const zeroElementalResist = playerDb.flag('ZeroElementalResistances');
  const chaosImmune = playerDb.flag(['ChaosImmune', 'ChaosInoculation']);
  for (const element of RESISTANCE_ELEMENTS) {
    const stat = `${element}Resist`;
    const chaos = element === 'Chaos';
    const supplied = playerResists?.[element.toLowerCase() as keyof NonNullable<typeof playerResists>];
    const cap = (chaos ? undefined : highestElementalMax) ?? maxResist(element);
    const names = chaos ? [stat] : [stat, 'ElementalResist'];
    const raw = playerDb.override(names) ?? playerDb.sum('BASE', names) *
      Math.max(0, 1 + playerDb.sum('INC', names) / 100) * playerDb.more(names);
    const resist = supplied ?? (chaos && chaosImmune ? 100 : !chaos && zeroElementalResist ? 0
      : Math.min(cap, Math.round(raw)));
    const inherited = Math.floor(resist * pct / 100);
    const previous = minionDb.calcStat(stat).sources.reduce((sum, mod) =>
      sum + (mod.type === 'BASE' && mod.source === INHERITED_RESISTANCE_SOURCE && typeof mod.value === 'number' ? mod.value : 0), 0);
    if (inherited !== previous) minionDb.addMod({ name: stat, type: 'BASE', value: inherited - previous,
      flags: 0, keywordFlags: 0, source: INHERITED_RESISTANCE_SOURCE });
  }
}

/** PoB1 CalcTools effectiveness interpolation, evaluated at the monster's level. */
export function poe1MonsterSpellDamage(level: number, baseEffectiveness: number, incrementalEffectiveness: number): number {
  return (3.885209 + 0.360246 * (level - 1)) * baseEffectiveness *
    Math.pow(1 + incrementalEffectiveness, level - 1);
}

/**
 * Resolves strongest PoE 1 nearby Scorch magnitude (upstream CalcPerform.lua:3708 uses MAX across sources,
 * never summing multiple weak sources). Guardian Scorch uses ONLY the active weapon-set AG gem's distinct
 * bound ItemSet or active `legacy_of_fury` preset — never falling back to the player's own equipped gear.
 */
export function poe1NearbyScorch(build: Build, playerDb: ModDB, enemyDb: ModDB): number {
  if (build.game !== 'poe1') return 0;
  const hasEnemyScorchedFlag = enemyDb
    .entriesByPrefix('Scorched')
    .some(([, mods]) => mods.some((mod) => mod.type === 'FLAG' && mod.value === true));
  const playerScorch = hasEnemyScorchedFlag
    ? 10 * Math.max(0, 1 + playerDb.sum('INC', ['EnemyScorchEffect', 'ScorchEffect']) / 100)
    : 0;

  let agScorch = 0;
  if (build.config.rawInputs?.animateGuardianEnableBuffs !== false) {
    const resolved = resolveEffectivePoe1AnimateGuardianPresets(build);
    if (resolved.activeGem) {
      if (resolved.boundItemSet) {
        let agHasScorch = false;
        let agScorchEffect = 0;
        for (const slot of POE1_ANIMATE_GUARDIAN_EQUIP_SLOTS) {
          const item = build.items[resolved.boundItemSet.equipped[slot] ?? ''];
          if (!item) continue;
          const lines = [...(item.implicits ?? []), ...(item.explicits ?? [])];
          if (lines.some((line) => /^(?:Nearby Enemies|Enemies within [\d.]+ metres) are Scorched$/i.test(line.trim()))) {
            agHasScorch = true;
          }
          for (const line of lines) {
            const m = line.trim().match(/^([\d.]+)% increased Effect of Scorch$/i);
            if (m) agScorchEffect += Number(m[1]);
          }
        }
        if (agHasScorch) {
          agScorch = 10 * Math.max(0, 1 + agScorchEffect / 100);
        }
      }
      if (resolved.effectivePresetIds.includes('legacy_of_fury')) {
        agScorch = Math.max(agScorch, 14);
      }
    }
  }
  return Math.min(30, Math.floor(Math.max(playerScorch, agScorch) + 1e-9));
}

/**
 * Single authoritative PoE 1 Scorch reconciler (upstream CalcPerform.lua:3708-3721):
 * compares EVERY PoE 1 Scorch candidate (Config `conditionEnemyScorched`, `Scorched Ground`,
 * `Scorching Skitterbot`, player gear `Legacy of Fury`, custom nearby `Scorched` flag, and active
 * Animate Guardian bound `ItemSet` / `legacy_of_fury` preset), takes the single strongest magnitude
 * (capped at 30%), and adjusts `enemyDb` relative to total already-applied per-element Scorch resist
 * mods so competing sources never suppress a stronger source and never stack.
 */
export function reconcilePoe1StrongestScorch(
  build: Build,
  playerDb: ModDB,
  enemyDb: ModDB,
): number {
  if (build.game !== 'poe1') return 0;

  let targetScorch = 0;
  let winningSource = 'Scorched';
  const consider = (mag: number, source: string) => {
    const clean = Math.min(30, Math.max(0, Math.floor(mag + 1e-9)));
    if (clean > targetScorch) {
      targetScorch = clean;
      winningSource = source;
    }
  };

  // 1. All registered `ScorchOverride` candidates (Config Scorched, Scorched Ground, Scorching Skitterbot, AG Legacy of Fury)
  for (const [, mods] of enemyDb.entriesByPrefix('ScorchOverride')) {
    for (const m of mods) {
      if ((m.type === 'MAX' || m.type === 'BASE') && typeof m.value === 'number' && m.value > 0) {
        consider(m.value, m.source || 'Scorched');
      }
    }
  }

  // 2. Direct Config fallback (in case called without calcSetup's ScorchOverride pass)
  if (build.config.rawInputs?.conditionEnemyScorched) {
    const cfgVal =
      typeof build.config.rawInputs.conditionScorchedEffect === 'number'
        ? build.config.rawInputs.conditionScorchedEffect
        : 30;
    consider(cfgVal, 'Scorched');
  }

  // 3. Nearby player flag + active AG bound ItemSet / preset Scorch
  const nearbyVal = poe1NearbyScorch(build, playerDb, enemyDb);
  if (nearbyVal > 0) {
    consider(nearbyVal, 'Nearby Scorch');
  }

  // 4. Already-applied per-element Scorch resist mods (e.g. player's Legacy of Fury from uniqueMechanicsRuntime):
  // track BOTH strongest individual source AND total applied sum per element (to undo any stacking).
  const appliedSum = { Fire: 0, Cold: 0, Lightning: 0 };
  for (const [, mods] of enemyDb.entriesByPrefix('')) {
    for (const m of mods) {
      if (
        m.type !== 'BASE' ||
        typeof m.value !== 'number' ||
        !/scorch/i.test(m.source)
      ) {
        continue;
      }
      if (m.name === 'ElementalResist') {
        if (m.value < 0) consider(-m.value, m.source);
        appliedSum.Fire += -m.value;
        appliedSum.Cold += -m.value;
        appliedSum.Lightning += -m.value;
      } else if (m.name === 'FireResist') {
        if (m.value < 0) consider(-m.value, m.source);
        appliedSum.Fire += -m.value;
      } else if (m.name === 'ColdResist') {
        if (m.value < 0) consider(-m.value, m.source);
        appliedSum.Cold += -m.value;
      } else if (m.name === 'LightningResist') {
        if (m.value < 0) consider(-m.value, m.source);
        appliedSum.Lightning += -m.value;
      }
    }
  }

  const deltaFire = targetScorch - appliedSum.Fire;
  const deltaCold = targetScorch - appliedSum.Cold;
  const deltaLightning = targetScorch - appliedSum.Lightning;
  const sourceForDelta = (d: number) => (d > 0 ? winningSource : 'Scorch (Strongest Only)');

  if (deltaFire === deltaCold && deltaCold === deltaLightning) {
    if (deltaFire !== 0) {
      enemyDb.addMod({
        name: 'ElementalResist',
        type: 'BASE',
        value: -deltaFire,
        flags: 0,
        keywordFlags: 0,
        source: sourceForDelta(deltaFire),
      });
    }
  } else {
    if (deltaFire !== 0) {
      enemyDb.addMod({ name: 'FireResist', type: 'BASE', value: -deltaFire, flags: 0, keywordFlags: 0, source: sourceForDelta(deltaFire) });
    }
    if (deltaCold !== 0) {
      enemyDb.addMod({ name: 'ColdResist', type: 'BASE', value: -deltaCold, flags: 0, keywordFlags: 0, source: sourceForDelta(deltaCold) });
    }
    if (deltaLightning !== 0) {
      enemyDb.addMod({ name: 'LightningResist', type: 'BASE', value: -deltaLightning, flags: 0, keywordFlags: 0, source: sourceForDelta(deltaLightning) });
    }
  }

  if (targetScorch > 0) {
    enemyDb.setCondition('Scorched', true);
  }
  return targetScorch;
}

export interface Poe1SelectedMinion {
  profile: MinionBaseProfile;
  cooldown?: number;
  dpsMultiplier?: number;
  showAverage?: boolean;
}

export function poe1SelectedMinionSkillTypes(gem: GemInstance): string[] | undefined {
  if (gem.gemId === 'poe1_raisespiders' || gem.skillMinion === 'SpiderMinion') {
    return ['Attack', 'Duration', 'Multistrikeable', 'Melee', 'MeleeSingleTarget', 'Chaos'];
  }
  if (gem.skillMinion === 'Metadata/Monsters/LeagueCrucible/Cold/Pyromaniac') {
    return ['Spell', 'Damage', 'Area', 'Projectile', 'ProjectilesFromUser', 'Multicastable', 'Triggerable', 'AreaSpell'];
  }
  if (gem.skillMinion?.includes('/Hydra/HydraHigh_') || gem.skillMinion === 'HeraldOfAgonySpiderPlated') {
    return ['Attack', 'Damage', 'Projectile', 'ProjectilesFromUser', 'RangedAttack'];
  }
  if (gem.skillMinion?.startsWith('AxisEliteSoldierDominatingBlow')) {
    return ['Attack', 'Damage', 'Melee', 'MeleeSingleTarget', 'Multistrikeable'];
  }
  const catalogSpectre = findSpectreCompanionEntry('poe1', gem.skillMinion, gem.nameSpec);
  if (catalogSpectre) {
    return [...catalogSpectre.minionSkillTypes];
  }
  return undefined;
}

// Data/Misc.lua monsterAllyDamageTable, levels 75–84. CalcActiveSkill
// derives weapon rolls before adding flat damage. Viper Strike has no
// level-scaled added damage stat, so its spell effectiveness is unused.
const spiderAllyDamage = [433.47, 457.09, 481.97, 508.15, 535.72, 564.75, 595.30, 627.46, 661.31, 696.95];

export function poe1SpiderWeapon(gemLevel: number, requirements: readonly number[] | undefined) {
  const [first = 75, last = 84] = requirements ?? [];
  const level = Math.round(first + (last - first) * Math.min(1, (gemLevel - 1) / 19));
  const attackTime = 0.96;
  const damage = spiderAllyDamage[level - 75]! * 1.76 * attackTime;
  return {
    physicalMin: Math.round(damage * 0.8),
    physicalMax: Math.round(damage * 1.2),
    attacksPerSecond: 1 / attackTime,
    baseLevel: gemLevel,
  };
}

// Data/Minions.lua Ancestral*Minion. The default attack ignores attack speed
// when calculating its base damage and uses the actor's level up to 85.
// MeleeAtAnimationSpeedUnique has a 25% less attack speed modifier.
const ancestorMelee = new Set(['akoya', 'kaom', 'kiloava', 'maata', 'utula']);
const ancestorDamage = new Map<string, number>([
  ['ahuana', 1.3], ['akoya', 1.2], ['ikiaho', 1.2], ['kahuturoa', 1.6], ['kaom', 1.3],
  ['kiloava', 1], ['maata', 1], ['rakiata', 1.3], ['tawhanuku', 1.2], ['utula', 1.2],
]);

/** Selected monster skills use their own flags, base damage and cooldowns. */
export function resolvePoe1SelectedMinion(
  gem: GemInstance | undefined,
  gemLevel: number,
  skillData: Record<string, number | boolean | string> | undefined,
  db: ModDB,
  playerLevel = 85,
): Poe1SelectedMinion | undefined {
  if (!gem) return undefined;
  // BoneGolemMultiAttack averages the last four of six combo hits. The catalog
  // already includes its 160% base multiplier. Other selected actions do not use the combo.
  if (/^poe1_summoncarriongolem(?:alt[xy])?$/.test(gem.gemId) && (gem.skillMinionSkill ?? 1) === 1) {
    for (const [name, value] of [['Speed', 200], ['Damage', 20]] as const) {
      db.addMod({ name, type: 'MORE', value: Math.floor(value / 1.5), flags: ModFlag.Attack,
        keywordFlags: 0, source: 'Minion: BoneGolemMultiAttack' });
    }
    return undefined;
  }
  const ancestor = /^poe1_triggersummonedancestor([a-z]+)$/.exec(gem.gemId)?.[1];
  const multiplier = ancestor && ancestorDamage.get(ancestor);
  if (multiplier && !gem.skillMinionSkill) {
    const damage = POE1_ALLY_DAMAGE[Math.max(1, Math.min(85, playerLevel)) - 1]! * multiplier;
    return { profile: {
      physicalMin: Math.round(damage * 0.8), physicalMax: Math.round(damage * 1.2),
      attacksPerSecond: ancestorMelee.has(ancestor) ? 0.75 : 1, critChance: 5, critMultiplier: 130, baseLevel: gemLevel,
      modFlags: ModFlag.Attack | ModFlag.Hit | (ancestor === 'ahuana' ? ModFlag.Projectile : ModFlag.Melee),
    } };
  }
  const monster = gem.skillMinion ?? (gem.skillMinionSkill === 2 && /^poe1_summonragingspirit(?:altx)?$/.test(gem.gemId)
    ? 'SummonedRagingSpirit' : undefined);
  if (!monster) return undefined;
  const minionLevel = skillData?.minionLevelIsPlayerLevel
    ? Math.min(playerLevel, typeof skillData.minionLevelIsPlayerLevel === 'number' ? skillData.minionLevelIsPlayerLevel : 85)
    : Number(skillData?.minionLevel ?? getPoe1SpellTotemLevel(gemLevel));
  const base: MinionBaseProfile = {
    physicalMin: 0, physicalMax: 0, attacksPerSecond: 1,
    critChance: 5, critMultiplier: 130, baseLevel: gemLevel,
  };
  const add = (name: string, type: 'BASE' | 'INC' | 'MORE', value: number) =>
    db.addMod({ name, type, value, flags: 0, keywordFlags: 0, source: `Minion: ${monster}` });

  if (monster === 'HeraldOfAgonySpiderPlated') {
    const damage = POE1_ALLY_DAMAGE[Math.max(0, Math.min(99, minionLevel - 1))]! * 1.5 * 1.3;
    return { profile: { ...base, physicalMin: Math.round(damage * 0.8), physicalMax: Math.round(damage * 1.2),
      attacksPerSecond: 1 / 1.3, modFlags: ModFlag.Attack | ModFlag.Projectile | ModFlag.Hit,
      conversions: { PhysicalToChaos: 40 } } };
  }
  if (monster === 'Metadata/Monsters/LeagueCrucible/Cold/Pyromaniac') {
    const damage = poe1MonsterSpellDamage(minionLevel, 3.5, 0.045000001788139);
    return { profile: { ...base, elementalDamage: { Cold: [Math.round(damage * 0.8), Math.round(damage * 1.2)] },
      isSpell: true, castTime: 1, attacksPerSecond: 0,
      modFlags: ModFlag.Spell | ModFlag.Cast | ModFlag.Projectile | ModFlag.Area | ModFlag.Hit,
      keywordFlags: KeywordFlag.Minion | KeywordFlag.Spell | KeywordFlag.Cold | KeywordFlag.Hit,
      limitStat: 'ActiveSpectreLimit' } };
  }
  if (monster === 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/Hydra/HydraHigh_') {
    const damage = POE1_MONSTER_DAMAGE[Math.max(0, Math.min(99, minionLevel - 1))]! * 4.5;
    const barrage = gem.skillMinionSkill === 2;
    add('Damage', 'MORE', barrage ? -10 : 100);
    return { profile: { ...base,
      physicalMin: Math.round(damage * 0.8) * 0.625,
      physicalMax: Math.round(damage * 1.2) * 0.625,
      attacksPerSecond: 1 / 1.5, damageEffectivenessPct: 62.5,
      modFlags: ModFlag.Attack | ModFlag.Projectile | ModFlag.Hit | (barrage ? 0 : ModFlag.Area),
      conversions: { PhysicalToCold: 50 }, limitStat: 'ActiveSpectreLimit',
    }, cooldown: 3, dpsMultiplier: barrage ? 10 + db.sum('BASE', 'ProjectileCount') : 1 };
  }
  if (monster === 'AxisEliteSoldierDominatingBlow' || monster === 'AxisEliteSoldierDominatingBlowVaal') {
    const damage = POE1_ALLY_DAMAGE[Math.max(0, Math.min(99, minionLevel - 1))]! * 2.8 * 0.83;
    if (monster.endsWith('Vaal')) add('Damage', 'MORE', 300);
    return { profile: { ...base, physicalMin: Math.round(damage * 0.8), physicalMax: Math.round(damage * 1.2),
      attacksPerSecond: 1 / 0.83, limitStat: 'ActiveSentinelOfDominanceLimit' } };
  }
  const isRagingSpirit = monster === 'SummonedRagingSpirit';
  if (((monster === 'SummonedStoneGolem' && (gem.skillMinionSkill ?? 1) > 3) ||
    (monster === 'GuardianRelicAll' && (gem.skillMinionSkill ?? 1) > 4) ||
    (isRagingSpirit && gem.skillMinionSkill === 2)) && db.flag('Instability')) {
    if (db.flag('LifeIncreasedByOvercappedFireResistance')) {
      const cap = Math.min(90, 75 + db.sum('BASE', ['FireResistMax', 'ElementalResistMax'], 0, KeywordFlag.Minion));
      const uncapped = 40 + db.sum('BASE', ['FireResist', 'ElementalResist'], 0, KeywordFlag.Minion);
      add('Life', 'INC', Math.max(0, uncapped - cap));
    }
    if (db.flag('BloodMagic') && !db.calcStat('Life', 0, KeywordFlag.Minion).sources.some((mod) =>
      mod.type === 'MORE' && /Blood Magic/i.test(mod.source))) {
      db.addMod({ name: 'Life', type: 'MORE', value: 10, flags: 0, keywordFlags: 0, source: 'Minion keystone: Blood Magic' });
    }
    const lifeMult = isRagingSpirit ? 2.16 : monster === 'GuardianRelicAll' ? 4 : 7.25;
    const life = Math.floor(getPoe1TotemBaseLife(minionLevel) * lifeMult) + db.sum('BASE', 'Life', 0, KeywordFlag.Minion);
    const maxLife = Math.round(life * Math.max(0, 1 + db.sum('INC', 'Life', 0, KeywordFlag.Minion) / 100) * db.more('Life', 0, KeywordFlag.Minion));
    const damage = Math.floor(maxLife * 0.33);
    return { profile: { ...base, elementalDamage: { Fire: [damage, damage] }, critChance: 0,
      modFlags: ModFlag.Area | ModFlag.Hit, keywordFlags: KeywordFlag.Minion | KeywordFlag.Fire | KeywordFlag.Hit,
      limitStat: isRagingSpirit ? 'ActiveRagingSpiritLimit' : monster === 'SummonedStoneGolem' ? 'ActiveGolemLimit' : undefined },
      cooldown: monster === 'SummonedStoneGolem' ? 6 : undefined, showAverage: true };
  }
  const catalogSpectre = findSpectreCompanionEntry('poe1', monster, gem?.nameSpec);
  if (catalogSpectre) {
    if (catalogSpectre.isSpell && catalogSpectre.spellBaseEffectiveness) {
      const damage = poe1MonsterSpellDamage(
        minionLevel,
        catalogSpectre.spellBaseEffectiveness,
        catalogSpectre.spellIncrementalEffectiveness ?? 0.04,
      );
      const element = catalogSpectre.spellElement ?? 'Cold';
      return {
        profile: {
          ...base,
          critChance: catalogSpectre.critChance,
          elementalDamage: { [element]: [Math.round(damage * 0.8), Math.round(damage * 1.2)] },
          isSpell: true,
          castTime: catalogSpectre.attackTime,
          attacksPerSecond: 0,
          minionSkillTypes: [...catalogSpectre.minionSkillTypes],
          modFlags: catalogSpectre.modFlags,
          keywordFlags: catalogSpectre.keywordFlags,
          limitStat: 'ActiveSpectreLimit',
        },
        ...(catalogSpectre.dpsMultiplier ? { dpsMultiplier: catalogSpectre.dpsMultiplier } : {}),
      };
    }
    const damage = POE1_MONSTER_DAMAGE[Math.max(0, Math.min(99, minionLevel - 1))]! * catalogSpectre.damageMult;
    return {
      profile: {
        ...base,
        critChance: catalogSpectre.critChance,
        physicalMin: Math.round(damage * 0.8),
        physicalMax: Math.round(damage * 1.2),
        attacksPerSecond: catalogSpectre.isSpell ? 0 : 1 / Math.max(0.2, catalogSpectre.attackTime),
        ...(catalogSpectre.isSpell ? { isSpell: true, castTime: catalogSpectre.attackTime } : {}),
        ...(catalogSpectre.conversions ? { conversions: catalogSpectre.conversions } : {}),
        minionSkillTypes: [...catalogSpectre.minionSkillTypes],
        modFlags: catalogSpectre.modFlags,
        keywordFlags: catalogSpectre.keywordFlags,
        limitStat: 'ActiveSpectreLimit',
      },
      ...(catalogSpectre.dpsMultiplier ? { dpsMultiplier: catalogSpectre.dpsMultiplier } : {}),
    };
  }
  return undefined;
}

// Upstream PoB1 Data/Misc.lua, levels 1 through 100.
const POE1_MONSTER_DAMAGE: readonly number[] = [
  4.99, 5.56, 6.16, 6.81, 7.5, 8.23, 9.0, 9.82, 10.7, 11.62,
  12.6, 13.64, 14.74, 15.91, 17.14, 18.45, 19.83, 21.29, 22.84, 24.47,
  26.19, 28.01, 29.94, 31.96, 34.11, 36.36, 38.75, 41.26, 43.91, 46.7,
  49.65, 52.75, 56.01, 59.45, 63.08, 66.89, 70.91, 75.13, 79.58, 84.26,
  89.18, 94.35, 99.8, 105.52, 111.53, 117.86, 124.5, 131.49, 138.83, 146.53,
  154.63, 163.14, 172.07, 181.45, 191.3, 201.63, 212.48, 223.87, 235.83, 248.37,
  261.53, 275.33, 289.82, 305.01, 320.94, 337.65, 355.18, 373.55, 392.81, 413.01,
  434.18, 456.37, 479.62, 504.0, 529.54, 556.3, 584.35, 613.73, 644.5, 676.75,
  710.52, 745.89, 782.94, 821.73, 862.36, 904.9, 949.44, 996.07, 1044.89, 1096.0,
  1149.5, 1205.5, 1264.11, 1325.45, 1389.64, 1456.82, 1527.12, 1600.68, 1677.64, 1758.17,
];

// Upstream PoB1 Data/Misc.lua, levels 1 through 100.
const POE1_ALLY_DAMAGE: readonly number[] = [
  5.62, 6.03, 6.46, 6.92, 7.41, 7.93, 8.48, 9.06, 9.68, 10.33,
  11.03, 11.76, 12.54, 13.37, 14.25, 15.17, 16.16, 17.2, 18.3, 19.46,
  20.7, 22.0, 23.39, 24.85, 26.39, 28.03, 29.76, 31.58, 33.52, 35.56,
  37.72, 40.0, 42.41, 44.96, 47.64, 50.49, 53.49, 56.66, 60.0, 63.53,
  67.26, 71.2, 75.36, 79.74, 84.37, 89.25, 94.4, 99.84, 105.57, 111.62,
  118.0, 124.73, 131.83, 139.31, 147.2, 155.52, 164.28, 173.53, 183.27, 193.54,
  204.37, 215.78, 227.8, 240.46, 253.81, 267.87, 282.69, 298.29, 314.73, 332.05,
  350.29, 369.5, 389.73, 411.04, 433.47, 457.09, 481.97, 508.15, 535.72, 564.75,
  595.3, 627.46, 661.31, 696.95, 734.45, 773.91, 815.45, 859.16, 905.15, 953.54,
  1004.47, 1058.04, 1114.41, 1173.71, 1236.1, 1301.73, 1370.76, 1443.38, 1519.76, 1600.09,
];

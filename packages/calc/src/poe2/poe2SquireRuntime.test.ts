import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type Build, type Item, type WeaponBaseStats } from '@webpob/core';
import {
  createEmptyBuild, getGemById, hydrateCompactTree, registerBaseItems, registerGemsData, registerPoe2RunesData, registerTreeData,
} from '@webpob/data';
import { getActiveEquippedItemsSimple } from '../auraAndBuffRuntime.js';
import { getActiveEquippedItems, getActiveWeapons } from '../calcSharedHelpers.js';
import { calculateBuild } from '../engine.js';
import { runCalcSetup } from '../calcSetup.js';
import { runCalcDefence } from '../calcDefence.js';
import { resolveActiveSkill } from '../activeSkillResolver.js';
import { computeOffence, getMainSkillMinionBreakdownMeta } from '../calcOffence.js';
import { resolvePoe2MetaGemGroup } from '../multiPartAndMetaRuntime.js';
import { hasConfiguredPoe2Companion } from './poe2SpectreOffence.js';
import { resolveSquireEquipment, squireGemAttributes } from './squireRuntime.js';

const gem = (id: string) => getGemById('poe2', id);
beforeAll(() => {
  const data = (name: string) => JSON.parse(readFileSync(
    new URL(`../../../../apps/web/public/data/poe2-${name}.json`, import.meta.url), 'utf8'));
  registerGemsData('poe2', data('gems'));
  registerBaseItems(data('bases'));
  registerPoe2RunesData(data('runes'));
  registerTreeData(hydrateCompactTree(data('tree-1_0')));
});

function knight(): Build {
  const build = createEmptyBuild('poe2');
  build.classId = 'Duelist';
  build.ascendancyId = 'Knight';
  build.level = 90;
  build.tree.allocatedNodeIds = [52006];
  build.config.enemyArmour = 0;
  build.config.enemyIsBoss = 'None';
  build.config.customMods = '+200 to Strength';
  build.skills = [{ id: 'squire', label: 'Summon Squire', enabled: true, mainActiveSkillIndex: 1,
    gems: ['poe2_summonsquire', 'poe2_whirlingassault', 'poe2_tempestbell'].map(gemId =>
      ({ instanceId: gemId, gemId, enabled: true, level: 20, quality: 0 })) }];
  build.mainSkillGroupId = 'squire';
  const player: Item = { id: 'player', name: 'Chronal Sceptre', baseName: 'Chronal Sceptre',
    rarity: 'RARE', quality: 0, slotType: 'Weapon 1', implicits: [], explicits: ['+30 to Strength'] };
  const pillar: Item = { ...player, id: 'pillar', name: 'Pillar of the Caged God', baseName: 'Long Quarterstaff',
    rarity: 'UNIQUE', slotType: 'Squire Weapon 1', explicits: [
      '12% increased Weapon Damage per 10 Strength', '1% increased Attack Speed per 10 Dexterity',
      '1% increased Area of Effect for Attacks per 10 Intelligence',
    ] };
  build.items = { player, pillar };
  build.equipped = { 'Weapon 1': 'player', 'Squire Weapon 1': 'pillar' };
  return build;
}

function squireActor(build: Build) {
  const setup = runCalcSetup(build);
  const { defence } = runCalcDefence(build, setup);
  const { groupMinionDb: db } = resolveActiveSkill({
    build, mainGroup: build.skills[0]!, _defence: defence, squireBridgedSupports: [],
    uniqueGearResult: setup.uniqueGearResult,
    baseBuses: { playerDb: setup.db, enemyDb: setup.auraEnemyDb, minionDb: setup.auraMinionDb },
  });
  return { db, defence };
}

function fallingThunderSquire(): Build {
  const build = knight();
  build.tree.treeVersion = '1_0';
  build.level = 93;
  build.tree.allocatedNodeIds.push(33585);
  build.skills[0]!.gems[0]!.quality = 20;
  build.skills[0]!.gems.splice(1, 2,
    { instanceId: 'thunder', gemId: 'poe2_fallingthunder', level: 21, quality: 20, enabled: true },
    { instanceId: 'frenzy', gemId: 'poe2_feedingfrenzysupporttwo', level: 1, quality: 0, enabled: true },
  );
  Object.assign(build.config, {
    usePowerCharges: true, powerCharges: 6, enemyFireResist: 0,
    enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist: 0,
    customMods: [
      'Allies in your Presence deal 40% increased Damage',
      'Companions deal 50% increased Damage',
      'Minions deal 22% increased Damage',
      'Companions have 12% increased maximum Life',
      'Companions in your Presence have +12% to all Elemental Resistances',
      'Companions in your Presence have +12% to all Elemental Resistances',
      'Companions have -20% to all Elemental Resistances',
    ].join('\n'),
  });
  Object.assign(build.items.player!, {
    baseName: 'Omen Sceptre', explicits: ['+5 to Level of all Melee Skills'],
  });
  Object.assign(build.items.pillar!, {
    name: 'Synthetic Quarterstaff', rarity: 'RARE', explicits: ['Hits can\'t be Evaded'],
    weaponStats: { weaponType: 'Quarterstaff', physicalMin: 100, physicalMax: 100,
      attacksPerSecond: 1.5, critChance: 0, twoHanded: true },
  });
  const gear = (id: string, slot: 'Helmet' | 'Body Armour' | 'Boots' | 'Gloves',
    baseName: string, explicits: string[], armourStats: Item['armourStats']) => {
    const squireSlot = `Squire ${slot}` as const;
    build.items[id] = { id, name: baseName, baseName, slotType: squireSlot, rarity: 'RARE',
      quality: 0, implicits: [], explicits, armourStats };
    build.equipped[squireSlot] = id;
  };
  gear('crown', 'Helmet', 'Vermeil Circlet',
    ['Increases and Reductions to Spell damage also apply to Attacks', '+5 to all Attributes', '-10% to Fire Resistance'],
    { energyShield: 169 });
  gear('body', 'Body Armour', 'Knight Armour', ['Iron Grip', 'Iron Will', '+672 to Strength'], { armour: 449, evasion: 405 });
  gear('boots', 'Boots', 'Hunting Shoes', ['+1 to Maximum Power Charges'], { energyShield: 37, evasion: 110 });
  gear('gloves', 'Gloves', 'Furtive Wraps', ['+2 to Level of all Melee Skills', '+90 to Dexterity'], { energyShield: 25, armour: 89 });
  return build;
}

describe('Knight Summon Squire', () => {
  it('uses Squire skill levels, part flags and removable charges for both Falling Thunder parts', () => {
    const build = fallingThunderSquire();
    const thunder = build.skills[0]!.gems[1]!;
    const results = [1, 2].map(part => {
      thunder.skillPart = part;
      const out = calculateBuild(build);
      expect(out.offence.mainSkillLevel).toBe(23);
      expect(out.offence.offenceSummary?.dominantIncDamagePct).toBe(part === 1 ? 520 : 928);
      expect(out.allies?.[0]).toMatchObject({
        actorLevel: 92, effectiveLevel: 20, str: 817, dex: 260, int: 220,
        life: 1547, lifeRegen: 309.4, energyShield: 231, armour: 9889, evasion: 1133 + 405 + 110,
        fireResist: 54, coldResist: 64, lightningResist: 64, chaosResist: 30,
        maxPowerCharges: 4, maxFrenzyCharges: 3, maxEnduranceCharges: 3, damageTakenModPct: -77,
      });
      return out.offence;
    });
    const [melee, projectile] = results;
    expect(melee!.damageByType.Lightning.average / melee!.damageByType.Physical.average).toBeCloseTo(1.5, 4);
    expect(projectile!.projectileCount).toBe(12);
    expect(projectile!.averageHit / melee!.averageHit).toBeCloseTo(6.3308, 3);
  });

  it('verifies explicit Strength-scaling sources for Crown of Eyes + Irongrasp across Melee and Projectile parts', () => {
    const evalPart = (part: 1 | 2, opts: { crown?: boolean; ironGrip?: boolean } = {}) => {
      const build = fallingThunderSquire();
      const { crown = true, ironGrip = true } = opts;
      if (!crown) {
        build.items.crown!.explicits = build.items.crown!.explicits.filter(
          l => !l.includes('Spell damage also apply to Attacks'),
        );
      }
      if (!ironGrip) {
        build.items.body!.explicits = build.items.body!.explicits.filter(l => l !== 'Iron Grip');
      }
      build.skills[0]!.gems[1]!.skillPart = part;
      const setup = runCalcSetup(build);
      const { defence } = runCalcDefence(build, setup);
      const out = computeOffence(
        build, setup.db, defence, setup.uniqueGearResult, setup.activePower, setup.auraMinionDb, setup.auraEnemyDb,
      );
      const meta = getMainSkillMinionBreakdownMeta(out)!;
      const sources = meta.minionDb.calcStat('Damage', meta.flags, meta.kwFlags).sources.filter(s => s.type === 'INC');
      return {
        incPct: out.offenceSummary?.dominantIncDamagePct,
        crownContribution: sources
          .filter(s => s.source === 'Spell Damage Applies to Attacks')
          .reduce((sum, s) => sum + Number(s.value), 0),
        ironGripContribution: sources
          .filter(s => /Body Armour|Iron Grip/i.test(s.source))
          .reduce((sum, s) => sum + Number(s.value), 0),
      };
    };

    const strBonus = Math.floor(817 / 2); // 408%
    // Part 1 (Melee): Crown converts Iron Will once (1x Str/2); Iron Grip does not apply to Melee.
    const meleeFull = evalPart(1);
    const meleeNoCrown = evalPart(1, { crown: false });
    expect(meleeFull.crownContribution).toBe(strBonus);
    expect(meleeFull.ironGripContribution).toBe(0);
    expect(meleeFull.incPct).toBe(112 + strBonus);
    expect(meleeNoCrown.incPct).toBe(112);

    // Part 2 (Projectile): PoE 2 Strength grants zero inherent melee damage, so Irongrasp's Iron Will
    // (via Crown of Eyes) and Iron Grip are independent modifiers and both apply (2x Str/2).
    const projFull = evalPart(2);
    const projNoCrown = evalPart(2, { crown: false });
    const projNeither = evalPart(2, { crown: false, ironGrip: false });
    expect(projFull.crownContribution).toBe(strBonus);
    expect(projFull.ironGripContribution).toBe(strBonus);
    expect(projFull.incPct).toBe(112 + strBonus * 2);
    expect(projNoCrown.incPct).toBe(112 + strBonus);
    expect(projNeither.incPct).toBe(112);
  });

  it('caps each charge type, holds equipped minimums, and reconciles edited player and minion overrides', () => {
    const build = fallingThunderSquire();
    build.items.boots!.explicits.push('+1 to Minimum Power Charges', '+2 to Maximum Frenzy Charges');
    build.config.rawInputs = {
      minionsUsePowerCharges: true, minionsUseFrenzyCharges: true, minionsUseEnduranceCharges: true,
      minionsOverridePowerCharges: 9, minionsOverrideFrenzyCharges: 9, minionsOverrideEnduranceCharges: 2,
    };
    const active = squireActor(build).db.getEvalContext();
    expect(active.multipliers).toMatchObject({
      PowerCharge: 4, RemovablePowerCharge: 3, FrenzyCharge: 5, RemovableFrenzyCharge: 5,
      EnduranceCharge: 2, RemovableEnduranceCharge: 2,
    });
    expect(active.conditions).toMatchObject({ AtMaxPowerCharges: true, AtMaxFrenzyCharges: true, AtMaxEnduranceCharges: false });

    // Charge toggles off still hold the Squire's equipped +1 Minimum Power Charge with 0 removable.
    build.config.usePowerCharges = false;
    build.config.rawInputs = {};
    expect(squireActor(build).db.getEvalContext().multipliers).toMatchObject({
      PowerCharge: 1, RemovablePowerCharge: 0, FrenzyCharge: 0, RemovableFrenzyCharge: 0,
      EnduranceCharge: 0, RemovableEnduranceCharge: 0,
    });

    // Explicit minion override of 0 also holds at least the equipped minimum.
    build.config.rawInputs = { minionsUsePowerCharges: true, minionsOverridePowerCharges: 0 };
    expect(squireActor(build).db.getEvalContext().multipliers).toMatchObject({
      PowerCharge: 1, RemovablePowerCharge: 0,
    });

    // Imported player XML override (4) reconciled after user edits typed count to 2 must match player (2).
    build.config.usePowerCharges = true;
    build.config.powerCharges = 2;
    build.config.importedChargeOverrides = { Power: 4 };
    build.config.rawInputs = { overridePowerCharges: 4 };
    const editedSetup = runCalcSetup(build);
    expect(editedSetup.db.getEvalContext().multipliers.PowerCharge).toBe(2);
    expect(squireActor(build).db.getEvalContext().multipliers).toMatchObject({
      PowerCharge: 2, RemovablePowerCharge: 1,
    });

    // Explicit player override of 0 holds only the equipped minimum (does not bounce back to default 3).
    build.config.usePowerCharges = true;
    build.config.powerCharges = 3;
    build.config.importedChargeOverrides = undefined;
    build.config.rawInputs = { overridePowerCharges: 0 };
    expect(squireActor(build).db.getEvalContext().multipliers).toMatchObject({
      PowerCharge: 1, RemovablePowerCharge: 0,
    });

    // Default player toggle (no override, default count 3) fills Squire to its own max (4).
    build.config.usePowerCharges = true;
    build.config.powerCharges = 3;
    build.config.rawInputs = {};
    expect(squireActor(build).db.getEvalContext().multipliers).toMatchObject({
      PowerCharge: 4, RemovablePowerCharge: 3,
    });
  });

  it('includes Squire Runic Ward from weapon implicits and armour stats in pool, EHP, and max hit', () => {
    const baseBuild = fallingThunderSquire();
    const baseAlly = calculateBuild(baseBuild).allies![0]!;
    expect(baseAlly.runicWard).toBeUndefined();

    const withWeaponWard = fallingThunderSquire();
    withWeaponWard.items.pillar!.implicits.push('+47 to maximum Runic Ward');
    const weaponWardAlly = calculateBuild(withWeaponWard).allies![0]!;
    expect(weaponWardAlly.runicWard).toBe(47);
    expect(weaponWardAlly.effectiveHitPool).toBeGreaterThan(baseAlly.effectiveHitPool);
    expect(weaponWardAlly.maxHitTaken.Physical).toBeGreaterThan(baseAlly.maxHitTaken.Physical);

    const withBothWards = fallingThunderSquire();
    withBothWards.items.pillar!.implicits.push('+47 to maximum Runic Ward');
    withBothWards.items.crown!.armourStats = { ...withBothWards.items.crown!.armourStats, ward: 1000 };
    const bothWardsAlly = calculateBuild(withBothWards).allies![0]!;
    expect(bothWardsAlly.runicWard).toBe(1047);
    expect(bothWardsAlly.effectiveHitPool).toBeGreaterThan(weaponWardAlly.effectiveHitPool);
    expect(bothWardsAlly.maxHitTaken.Physical).toBeGreaterThan(weaponWardAlly.maxHitTaken.Physical);
  });

  it('applies a consistent finite floor on EHP/maxHit while reporting exact -100% under 100% less Damage taken', () => {
    const build = fallingThunderSquire();
    build.items.crown!.explicits.push('100% less Damage taken');
    const ally = calculateBuild(build).allies![0]!;
    const expectedFloorPool = Math.round((ally.life + ally.energyShield + (ally.runicWard ?? 0)) / 0.05);
    expect(ally.damageTakenModPct).toBe(-100);
    expect(ally.effectiveHitPool).toBe(expectedFloorPool);
    expect(ally.maxHitTaken).toEqual({
      Physical: expectedFloorPool,
      Fire: expectedFloorPool,
      Cold: expectedFloorPool,
      Lightning: expectedFloorPool,
      Chaos: expectedFloorPool,
    });
  });

  it('parses normalized elemental damage from gear and applies each companion offence bonus once', () => {
    const build = fallingThunderSquire();
    Object.assign(build.items.player!, {
      baseName: 'Long Quarterstaff',
      weaponStats: { weaponType: 'Quarterstaff', physicalMin: 40, physicalMax: 60,
        attacksPerSecond: 1.5, critChance: 5, twoHanded: true },
    });
    build.items.gloves!.explicits.push('获得等同于5%伤害的额外所有元素伤害');
    const setup = runCalcSetup(build);
    const defence = runCalcDefence(build, setup).defence;
    setup.db.addMods([
      { name: 'CompanionSpeed', type: 'INC', value: 10, flags: 0, keywordFlags: 0, source: 'Companion speed' },
      { name: 'CompanionCritChance', type: 'BASE', value: 5, flags: 0, keywordFlags: 0, source: 'Companion crit chance' },
      { name: 'CompanionCritMultiplier', type: 'BASE', value: 15, flags: 0, keywordFlags: 0, source: 'Companion crit multiplier' },
      { name: 'CompanionPoisonChance', type: 'BASE', value: 20, flags: 0, keywordFlags: 0, source: 'Companion poison chance' },
      { name: 'CompanionBleedChance', type: 'BASE', value: 30, flags: 0, keywordFlags: 0, source: 'Companion bleed chance' },
      { name: 'CompanionIgniteChance', type: 'BASE', value: 40, flags: 0, keywordFlags: 0, source: 'Companion ignite chance' },
      { name: 'CompanionGainAsFire', type: 'BASE', value: 15, flags: 0, keywordFlags: 0, source: 'Companion extra fire' },
      { name: 'CompanionGainMainHandDamagePct', type: 'BASE', value: 50, flags: 0, keywordFlags: 0, source: 'Shared weapon damage' },
    ]);
    const out = computeOffence(build, setup.db, defence, setup.uniqueGearResult, setup.activePower, setup.auraMinionDb, setup.auraEnemyDb);
    const { minionDb: db, flags, kwFlags } = getMainSkillMinionBreakdownMeta(out)!;
    for (const [name, type, value] of [
      ['Speed', 'INC', 10], ['CritChance', 'BASE', 5], ['CritMultiplier', 'BASE', 15],
      ['PoisonChance', 'BASE', 20], ['BleedChance', 'BASE', 30], ['IgniteChance', 'BASE', 40],
      ['DamageGainAsFire', 'BASE', 20], ['DamageGainAsCold', 'BASE', 5], ['DamageGainAsLightning', 'BASE', 5],
    ] as const) expect(db.sum(type, name, flags, kwFlags), name).toBe(value);
    expect(db.sum('BASE', 'PhysicalMin', flags, kwFlags)).toBe(20);
    expect(db.sum('BASE', 'PhysicalMax', flags, kwFlags)).toBe(30);
  });

  it('evaluates per-attribute and penetration modifiers in the Squire context exactly once', () => {
    const build = knight();
    build.items.pillar!.implicits.push('Attacks with this Weapon Penetrate 25% Elemental Resistances');
    for (const shared of [false, true]) {
      if (shared) build.tree.allocatedNodeIds.push(8791);
      const { db, defence } = squireActor(build);
      const str = 120 + (shared ? defence.str : 0);
      expect(db.getEvalContext().stats).toMatchObject({ Str: str, Dex: 170, Int: 170 });
      expect(db.sum('INC', 'Damage', ModFlag.Attack)).toBe(12 * Math.floor(str / 10));
      expect(db.sum('INC', 'Speed', ModFlag.Attack)).toBe(17);
      expect(db.sum('INC', 'AreaOfEffect', ModFlag.Attack)).toBe(17);
      expect(db.sum('BASE', 'ElementalPenetration', ModFlag.Attack)).toBe(25);
      expect(db.more('Damage', ModFlag.Attack)).toBeCloseTo(1.4);
    }
  });
  it('selects attacks without energy or trigger diagnostics and counts an active Companion', () => {
    const build = knight();
    const group = build.skills[0]!;
    const meta = resolvePoe2MetaGemGroup(group, gem);
    expect(meta.isSquireMeta).toBe(true);
    expect(meta.energy).toBeUndefined();
    expect(meta.payloadActives.map(({ def }) => def.id)).toEqual(['poe2_whirlingassault', 'poe2_tempestbell']);
    expect(hasConfiguredPoe2Companion(build.skills, 1, gem)).toBe(true);
    group.gems[0]!.gemId = 'SquireCompanionPlayer';
    expect(hasConfiguredPoe2Companion(build.skills, 1, () => undefined)).toBe(true);
    group.gems[0]!.enabled = false;
    expect(hasConfiguredPoe2Companion(build.skills, 1, gem)).toBe(false);
  });

  it('uses actual gem weights and doubles single-attribute requirements', () => {
    const attack = gem('poe2_whirlingassault')!;
    const support = { ...attack, category: 'support' as const, attrWeights: undefined, tags: [], color: 'red' as const };
    expect(squireGemAttributes(20, [attack, gem('poe2_tempestbell')!, support]))
      .toEqual({ Str: 170, Dex: 170, Int: 170 });
  });

  it('counts distinct enabled attacks, warcries and marks for the eight-second damage bonus', () => {
    const build = knight();
    const gems = build.skills[0]!.gems;
    gems[2]!.enabled = false;
    const multiplier = () => squireActor(build).db.more('Damage', ModFlag.Attack);
    expect(multiplier()).toBeCloseTo(1.2);
    gems.push({ ...gems[1]!, instanceId: 'duplicate' });
    expect(multiplier()).toBeCloseTo(1.2);
    gems.push({ ...gems[1]!, instanceId: 'mark', gemId: 'poe2_snipersmark' });
    expect(multiplier()).toBeCloseTo(1.4);
    gems.push({ ...gems[1]!, instanceId: 'cry', gemId: 'poe2_seismiccry' });
    expect(multiplier()).toBeCloseTo(1.6);
    expect(resolvePoe2MetaGemGroup(build.skills[0]!, gem).payloadActives.map(({ def }) => def.id))
      .toEqual(['poe2_whirlingassault', 'poe2_whirlingassault', 'poe2_snipersmark', 'poe2_seismiccry']);
  });

  it('keeps Squire equipment out of player stats and blocks the off hand behind a quarterstaff', () => {
    const build = knight();
    const before = calculateBuild(build);
    const gear: Item = { ...build.items.player!, id: 'gear', baseName: 'Helmet', slotType: 'Helmet',
      explicits: ['+500 to maximum Life', '+100 to Strength', '+60% to Fire Resistance'] };
    build.items.gear = gear;
    build.equipped['Squire Helmet'] = 'gear';
    const after = calculateBuild(build);
    expect(after.defence).toEqual(before.defence);
    expect(after.offence.totalDps).toBeGreaterThan(before.offence.totalDps);
    build.items.shield = { ...gear, id: 'shield', baseName: 'Shield', slotType: 'Weapon 2' };
    build.equipped['Squire Weapon 2'] = 'shield';
    expect(calculateBuild(build).offence.totalDps).toBe(after.offence.totalDps);
    for (const collect of [getActiveEquippedItems, getActiveEquippedItemsSimple]) {
      expect(collect(build).map(({ slot }) => slot)).toEqual(['Weapon 1']);
    }
    expect(getActiveWeapons(build).main).toBe(build.items.player);
  });

  it('uses Pillar and Sturdy Ally for Whirling Assault, independent of player attack stats', () => {
    const build = knight();
    delete build.equipped['Squire Weapon 1'];
    const empty = calculateBuild(build);
    build.equipped['Squire Weapon 1'] = 'pillar';
    const pillar = calculateBuild(build);
    build.tree.allocatedNodeIds.push(8791);
    const shared = calculateBuild(build);
    expect(empty.offence.totalDps).toBe(0);
    expect(pillar.offence.mainSkillName.en).toBe('Whirling Assault');
    expect(pillar.offence.triggerRate).toBeUndefined();
    expect(pillar.offence.totalDps).toBeCloseTo(47.97, 2);
    expect(shared.offence.totalDps).toBeCloseTo(106.95, 2);
    build.items.player!.explicits.push('900% increased Attack Damage', 'Adds 500 to 900 Fire Damage to Attacks');
    expect(calculateBuild(build).offence.totalDps).toBe(shared.offence.totalDps);
    build.skills[0]!.mainActiveSkillIndex = 2;
    expect(calculateBuild(build).offence.mainSkillName.en).toBe('Tempest Bell');
  });

  it('applies an unbaked weapon rune once and removes it when unequipped', () => {
    const build = knight();
    build.items.pillar!.runes = ['Desert Rune'];
    expect(resolveSquireEquipment(build).main?.weaponStats.elementalDamage?.Fire).toEqual([7, 11]);
    expect(calculateBuild(build).offence.totalDps).toBeGreaterThan(47.97);
    delete build.equipped['Squire Weapon 1'];
    expect(calculateBuild(build).offence.totalDps).toBe(0);
  });

  it('applies local damage, Bonded attack damage and ally, companion and minion bonuses', () => {
    const build = knight();
    let damage = calculateBuild(build).offence.totalDps;
    for (const line of ['Adds 50 to 60 Physical Damage', 'Bonded: Adds 30 to 40 Fire Damage to Attacks',
      'Allies in your Presence deal 50% increased Damage', 'Companions deal 50% increased Damage', 'Minions deal 50% increased Damage']) {
      if (line.includes('Adds')) build.items.pillar!.implicits.push(line);
      else build.config.customMods += `\n${line}`;
      const next = calculateBuild(build).offence.totalDps;
      expect(next, line).toBeGreaterThan(damage);
      damage = next;
    }
  });

  it.each(['Talisman', 'Bow', 'Crossbow', 'Sceptre', 'Wand', 'Staff'])('rejects %s', baseName => {
    const build = knight();
    Object.assign(build.items.pillar!, { baseName, weaponStats: {
      weaponType: (baseName === 'Sceptre' ? 'Mace' : baseName) as WeaponBaseStats['weaponType'],
      physicalMin: 500, physicalMax: 600, attacksPerSecond: 2, twoHanded: true, critChance: 5,
    } });
    expect(resolveSquireEquipment(build).main).toBeUndefined();
    expect(calculateBuild(build).offence.totalDps).toBe(0);
  });
});

import { beforeAll, describe, expect, it } from 'vitest';
import { createEmptyBuild, getGemById } from '@webpob/data';
import { parseItemText } from '@webpob/codec';
import { calculateBuild } from '../engine.js';
import { runCalcSetup } from '../calcSetup.js';
import { parseModLine } from '../modParser.js';
import { splitModDBIntoActorBuses } from '../actorBusRuntime.js';
import { ModDB } from '../modDb.js';
import { applyPoe2HitConditions } from './hitConditions.js';
import { evaluatePoe2Guard, poe2FlaskMaxCharges } from './poe2GuardAndFlasks.js';
import { registerOracleData } from '../oracleTestFixtures.js';

beforeAll(registerOracleData);

function attack(id: string, weapon = 'Shortbow', skillPart = 1) {
  const build = createEmptyBuild('poe2');
  build.tree.allocatedNodeIds = [];
  build.items = { weapon: parseItemText(`Rarity: NORMAL\n${weapon}\nImplicits: 0`, 'poe2')! };
  build.equipped = { 'Weapon 1': 'weapon' };
  build.skills = [{ id: 'main', label: 'Main', enabled: true, gems: [
    { instanceId: 'attack', gemId: getGemById('poe2', id)!.id, level: 20, quality: 0, enabled: true, skillPart },
  ] }];
  build.mainSkillGroupId = 'main';
  Object.assign(build.config, {
    enemyIsBoss: 'None', enemyFireResist: 0, enemyLightningResist: 0, enemyColdResist: 0,
    enemyArmour: 0, enemyEvasion: 0, customMods: "Never deal Critical Hits\nHits can't be Evaded",
  });
  return build;
}

describe('PoE 2 attack timing', () => {
  it('preserves Perforate single disk Hit DPS at 82% hit chance', () => {
    const build = attack('poe2_perforate', 'Shortsword', 4);
    build.config.customMods = '';
    build.config.enemyEvasion = 73;
    const first = calculateBuild(build).offence;
    expect(first.hitChance).toBe(82);
    expect(first.hitDps).toBe(79.90);
    build.config.customMods = '100% increased Attack Speed';
    expect(calculateBuild(build).offence.hitDps).toBe(79.90);
  });

  it.each([
    ['poe2_lightningarrow', 1, 0, 2], ['poe2_lightningarrow', 1, 3, 3.5],
    ['poe2_magneticsalvo', 1, 3, 1], ['poe2_magneticsalvo', 2, 3, 1],
    ['poe2_iceshot', 1, 0, 2], ['poe2_iceshot', 2, 0, 1],
  ] as const)('applies Barrage to %s part %i at %i Frenzy charges', (id, part, charges, ratio) => {
    const build = attack(id, 'Shortbow', part);
    build.config.useFrenzyCharges = charges > 0;
    build.config.frenzyCharges = charges;
    const base = calculateBuild(build).offence;
    build.skills.push({ id: 'buff', label: 'Buff', enabled: true, gems: [
      { instanceId: 'buff', gemId: 'poe2_barrage', level: 20, quality: 0, enabled: true },
    ] });
    const buffed = calculateBuild(build).offence;
    expect(base.hitChance).toBe(100);
    expect(buffed.averageHit).toBe(base.averageHit);
    expect(buffed.hitDps / base.hitDps).toBeCloseTo(ratio, 2);
  });

  it.each([[0, 4], [20, 5]])('uses full charge for Explosion at %i quality without changing Arrow', (quality, cap) => {
    const build = attack('poe2_detonatingarrow');
    const gem = build.skills[0]!.gems[0]!;
    gem.quality = quality;
    gem.stageCount = 1;
    const first = calculateBuild(build).offence;
    gem.skillPart = 2;
    const explosion = calculateBuild(build).offence;
    gem.skillPart = 1;
    expect(calculateBuild(build).offence.hitDps).toBe(first.hitDps);
    gem.stageCount = cap;
    const full = calculateBuild(build).offence;
    for (const [hit, stages] of [[first, 1], [full, cap], [explosion, cap]] as const) {
      expect(hit.damageByType.Fire.average / hit.damageByType.Physical.average).toBeCloseTo(1.2 * stages, 2);
      expect(hit.hitDps / hit.averageHit).toBeCloseTo(first.speed / stages, 2);
    }
    expect(explosion.hitDps).toBe(full.hitDps);
  });

  it.each([
    ['poe2_sandblast', 2], ['poe2_sandscour', 2], ['poe2_gladiatorsprowess', 3],
    ['poe2_bladeplunge', 5], ['poe2_sandofthedunes', 1], ['poe2_perforate', 4],
    ['Melee1HSwordPlayer', 4], ['Melee2HSwordPlayer', 4], ['MeleeSwordShieldPlayer', 4], ['MeleeSwordSwordPlayer', 4],
  ] as const)('uses one 150 ms disk for %s', (id, part) => {
    const dual = id === 'poe2_gladiatorsprowess';
    const build = attack(id, dual ? 'Broadsword' : 'Bastard Sword', part);
    if (dual) {
      build.items.offhand = { ...build.items.weapon!, id: 'offhand' };
      build.equipped['Weapon 2'] = 'offhand';
    }
    const { offence: base, breakdowns } = calculateBuild(build);
    build.config.customMods += '\n100% increased Attack Speed';
    const faster = calculateBuild(build).offence;
    expect(faster.speed).toBeGreaterThan(base.speed);
    expect(base.hitDps / base.averageHit).toBeCloseTo(1 / 0.15, 2);
    expect(faster.hitDps).toBe(base.hitDps);
    const row = breakdowns.find(row => row.note?.includes('DPS of a single disk'));
    expect(row?.noteZh).toContain('单个沙盘');
    expect(row?.noteZhTw).toContain('單個沙盤');
  });
});

it('Pure Brutality grants 30% more Physical damage to non-critical Leap Slam', () => {
  const build = attack('poe2_leapslam', 'Fortified Hammer');
  const base = calculateBuild(build).offence;
  build.skills[0]!.gems.push({ instanceId: 'support', gemId: 'poe2_purebrutalitysupport', level: 1, quality: 0, enabled: true });
  const supported = calculateBuild(build).offence;
  expect(supported.critChance).toBe(0);
  expect(base.averageHit).toBe(420.26);
  expect(supported.averageHit).toBe(546.34);
  expect(supported.averageHit / base.averageHit).toBeCloseTo(1.3, 3);
});

function bloodwell(charges?: string | number) {
  const build = attack('poe2_leapslam', 'Studded Greatclub');
  build.items.mana = {
    id: 'mana', name: 'Cradle of Blood', baseName: 'Anemic Flask', rarity: 'UNIQUE', quality: 0,
    slotType: 'Flask 2', implicits: [], explicits: ['No Mana Recovery', '200% increased maximum Charges',
      'Requires no charge to use', 'Consumes all charges when used to grant Bloodwell for 10 seconds'],
  };
  build.equipped['Flask 2'] = 'mana';
  build.activeFlaskSlots = { 'Flask 2': true };
  if (charges !== undefined) build.config.rawInputs = { bloodwellChargesConsumed: charges };
  return build;
}

describe('PoE 2 flask use and recovery', () => {
  it('uses the Anemic Flask capacity for Ambrosia even while the flask is inactive', () => {
    const build = bloodwell();
    build.activeFlaskSlots = {};
    build.skills[0]!.gems.push({ instanceId: 'support', gemId: 'poe2_ambrosiasupporttwo', level: 1, quality: 0, enabled: true });
    const { Lightning, Physical } = calculateBuild(build).offence.damageByType;
    expect(Lightning.average / Physical.average).toBeCloseTo(0.52, 3);
  });

  it.each([[0, 0], [30, 3], ['', 15], [undefined, 15], [999, 15], [-10, 0]] as const)(
    'caps Bloodwell at the actual flask capacity for input %s', (charges, gain) => {
      const build = bloodwell(charges);
      const db = runCalcSetup(build).db;
      expect(db.flag('Bloodwell')).toBe(true);
      expect(db.getEvalContext().multipliers.ManaFlask2MaxCharges).toBe(150);
      expect(db.sum('BASE', 'DamageGainAsPhysical')).toBe(gain);
      const hit = calculateBuild(build).offence.damageByType.Physical.average;
      if (charges === 30) expect(hit).toBeGreaterThan(154.91);
      build.activeFlaskSlots = {};
      const base = calculateBuild(build).offence.damageByType.Physical.average;
      expect(hit / base).toBeCloseTo(1 + gain / 100, 3);
    });

  it('applies buff effect before flooring, and trusts a precomputed charge header', () => {
    const build = bloodwell('35');
    build.config.customMods += '\n50% increased Effect of Buffs on you';
    expect(runCalcSetup(build).db.sum('BASE', 'DamageGainAsPhysical')).toBe(5);
    build.items.mana!.rawText = 'Consumes 10 of 125 Charges on use';
    expect(poe2FlaskMaxCharges(build.items.mana!)).toBe(125);
  });

  it.each([
    ['Anemic Flask', ['No Mana Recovery'], false],
    ['Ultimate Mana Flask', ['100% less Amount Recovered'], false],
    ['Ultimate Mana Flask', [], true],
  ] as const)('distinguishes recent use from active recovery for %s %s', (baseName, mods, ongoing) => {
    const build = bloodwell();
    Object.assign(build.items.mana!, { baseName, name: 'Synthetic Flask', explicits: [...mods] });
    build.config.customMods += [
      '', "20% increased Armour if you've used a Mana Flask Recently",
      "15% increased Armour if you've used a Mana Flask in the past 8 seconds",
      "5% increased Armour if you've used a Flask in the past 8 seconds",
      '10% increased Mana Recovery Rate during Effect of any Mana Flask',
    ].join('\n');
    const db = runCalcSetup(build).db;
    expect(db.getEvalContext().conditions.UsedManaFlaskRecently).toBe(true);
    expect(!!db.getEvalContext().conditions.UsingManaFlask).toBe(ongoing);
    expect(!!db.getEvalContext().conditions.UsingFlask).toBe(ongoing);
    expect(db.sum('INC', 'Armour')).toBe(40);
    expect(db.sum('INC', 'ManaRecoveryRate')).toBe(ongoing ? 10 : 0);
  });

  it('keeps local MORE recovery and zero recovery confined to their respective flasks', () => {
    const build = bloodwell();
    build.items.life = { id: 'life', name: 'Synthetic Flask', baseName: 'Ultimate Life Flask', rarity: 'MAGIC',
      quality: 0, slotType: 'Flask 1', implicits: [], explicits: ['50% more Amount Recovered'] };
    build.equipped['Flask 1'] = 'life';
    build.activeFlaskSlots!['Flask 1'] = true;
    build.config.customMods += "\nUsing a Mana Flask grants Guard equal to 100% of Flask's recovery amount for 5 seconds";
    const db = runCalcSetup(build).db;
    expect(db.getEvalContext().conditions.UsingLifeFlask).toBe(true);
    expect(db.getEvalContext().conditions.UsedManaFlaskRecently).toBe(true);
    expect(db.getEvalContext().conditions.UsingManaFlask).toBeFalsy();
    const guard = evaluatePoe2Guard(build, db, 2000, 0);
    expect(guard.guardPool).toBe(0);
    expect(guard.lifeFlaskRecovery.overTime).toBe(1380);
    expect(parseModLine('No Mana Recovery', 'Synthetic Flask', { game: 'poe2' })[0])
      .toMatchObject({ name: 'FlaskRecovery', type: 'MORE', value: -100 });
  });
});

describe('PoE 2 conditions inflicted on hit', () => {
  it('keeps hit-inflicted effects off a pure damage-over-time skill', () => {
    const build = attack('poe2_contagion');
    const base = calculateBuild(build).offence;
    expect(base.totalDps).toBeGreaterThan(0);
    build.config.customMods += '\nInflict Abyssal Wasting on Hit\nAbyssal Wasting also applies -20% to Chaos Resistance';
    expect(calculateBuild(build).offence.totalDps).toBe(base.totalDps);
  });

  it('keeps a source for flags in imported PoE 2 modifier tables', () => {
    const line = 'Critical Strikes have Culling Strike';
    expect(parseModLine(line, '  ', { game: 'poe2' })[0]).toMatchObject({ type: 'FLAG', source: line });
  });

  it.each([
    ['Inflict Abyssal Wasting on Hit', 'Abyssal Wasting also applies -20% to Fire Resistance'],
    ['Inflict Abyssal Wasting on Hit', '-20% to Fire Resistance while Abyssal Wasting'],
    ['Inflict Blind on Hit', '-20% to Fire Resistance while Blinded'],
  ])('applies %s with %s like manual enemy resistance', (inflict, penalty) => {
    const build = attack('poe2_detonatingarrow');
    const fire = () => calculateBuild(build).offence.damageByType.Fire.average;
    const base = fire();
    build.config.customMods += '\n' + penalty;
    expect(fire()).toBe(base);
    build.config.enemyFireResist = -20;
    const manual = fire();
    expect(base).toBe(116.12);
    expect(manual).toBe(139.35);
    expect(manual / base).toBeCloseTo(1.2, 3);
    build.config.enemyFireResist = 0;
    build.config.customMods += '\n' + inflict;
    expect(fire()).toBe(manual);
  });

  it('propagates Blind and keeps explicit sources on both actors', () => {
    const build = attack('poe2_lightningarrow');
    build.config.enemyEvasion = 1000;
    build.config.customMods = 'Targets affected by Abyssal Wasting you inflict are Blinded';
    const normal = calculateBuild(build).offence.enemyEvasion!;
    build.config.customMods += '\nInflict Abyssal Wasting on Hit';
    expect(calculateBuild(build).offence.enemyEvasion).toBeLessThan(normal);
    const db = new ModDB();
    for (const line of build.config.customMods.split('\n')) db.addMods(parseModLine(line, '', { game: 'poe2' }));
    const { playerDb, enemyDb } = splitModDBIntoActorBuses(db, { game: 'poe2' });
    applyPoe2HitConditions(playerDb, enemyDb, 0, 0);
    expect(enemyDb.flag('Condition:Blinded')).toBe(true);
    expect(playerDb.flag('Condition:EnemyBlinded')).toBe(true);
    for (const actor of [playerDb, enemyDb]) {
      for (const [, mods] of actor.entriesByPrefix('')) {
        for (const mod of mods) expect(mod.source.trim()).not.toBe('');
      }
    }
  });
});

describe('PoE 2 item-granted triggered active skills', () => {
  it('scales level 17 Impaling Blade with its four linked supports', () => {
    const build = attack('poe2_triggeredimpalingbladeonstun', 'Broadsword');
    build.level = 90;
    build.classId = 'Duelist';
    build.ascendancyId = 'Master at Arms';
    build.tree.treeVersion = '1_0';
    build.config.customMods = '';
    build.config.enemyShocked = false;
    build.config.usePowerCharges = false;
    build.items.weapon = parseItemText(
      'Rarity: RARE\nTest Blade\nBroadsword\nImplicits: 0\n150% increased Physical Damage', 'poe2',
    )!;
    const gems = build.skills[0]!.gems;
    gems[0]!.level = 17;
    for (const [gemId, level] of [
      ['poe2_heftsupport', 1], ['poe2_meleephysicaldamagesupport', 20],
      ['poe2_magnifiedareasupporttwo', 20], ['poe2_brutalitysupporttwo', 20],
    ] as const) {
      gems.push({ instanceId: gemId, gemId, level, quality: 0, enabled: true });
    }
    const { offence } = calculateBuild(build);
    expect(offence.averageHit).toBe(169.09);
    expect(offence.speed).toBe(0.2);
    expect(offence.hitDps).toBe(33.82);
    expect(offence.totalDps).toBe(33.82);
  });

  it('uses the upstream Accelerated Growth base damage at levels 17 and 20', () => {
    const id = 'TriggeredAcceleratedGrowthOnDrenchPlayer';
    const def = getGemById('poe2', id)!;
    expect(def).toMatchObject({
      baseDamage: { Physical: [150, 225] },
      castTime: 0,
      skillData: { PhysicalMin: 150, PhysicalMax: 225, radius: 18, radiusSecondary: 10 },
      description: {
        en: 'Spawn a verdant flower that grows and explodes.',
        zh: '召唤一株翠绿的花朵，其将持续生长并爆炸。',
        zhTw: '生成一朵翠綠的花朵，使其生長並爆炸。',
      },
    });
    const build = attack(id);
    build.config.enemyShocked = false;
    for (const [level, min, max] of [[17, 96, 144], [20, 150, 225]] as const) {
      expect(def.levelScaling?.[level]?.baseDamage?.Physical).toEqual([min, max]);
      build.skills[0]!.gems[0]!.level = level;
      const { offence } = calculateBuild(build);
      expect(offence.damageByType.Physical).toMatchObject({ min, max });
      expect(offence.averageHit).toBe((min + max) / 2);
    }
  });

  it('resolves the hidden Ice Fragments aliases and evaluates its cooldown', () => {
    const id = 'TriggeredIceFragmentsOnHitPlayer';
    const metadataId = 'Metadata/Items/Gems/SkillGemTriggeredIceFragmentsOnHit';
    const def = getGemById('poe2', id)!;
    expect(def.gameId).toBeUndefined();
    expect(def.altIds).toContain(metadataId);
    expect(getGemById('poe2', metadataId)).toBe(def);
    expect(getGemById('poe2', 'SkillGemTriggeredIceFragmentsOnHit')).toBe(def);
    expect(def).toMatchObject({ castTime: 0, cooldown: 0.3, skillData: { radius: 18, storedUses: 4 } });
    const build = attack(id, 'Shortbow');
    build.config.customMods += '\n300% increased Attack Speed';
    const { offence } = calculateBuild(build);
    expect(offence.mainSkillName).toEqual(def.name);
    expect(offence.speed).toBeCloseTo(1 / 0.3, 2);
    expect(offence.damageByType.Cold.average).toBeGreaterThan(0);
    expect(offence.hitDps).toBeGreaterThan(0);
  });

  it.each([
    ['TriggeredCraterFromEnduranceChargePlayer', 'Crater', '陨坑', '隕石坑'],
    ['TriggeredBoneShrapnelOnPinPlayer', 'Bone Shrapnel Explosion', '钙质碎片爆破', '骨片爆炸'],
    ['TriggeredAcceleratedGrowthOnDrenchPlayer', 'Accelerated Growth', '迅猛绽放', '飛速生長'],
    ['TriggeredElementalDischargeOnConsumeIgnitePlayer', 'Elemental Discharge', '元素解放', '元素解放'],
  ] as const)('evaluates %s on weapon set 2 with localized display names and finite average damage', (skillId, en, zh, zhTw) => {
    const build = createEmptyBuild('poe2');
    build.activeWeaponSet = 2;
    build.items = { swapHammer: parseItemText('Rarity: NORMAL\nFortified Hammer\nImplicits: 0', 'poe2')! };
    build.equipped = { 'Weapon 1 Swap': 'swapHammer' };
    build.skills = [{
      id: 'swap-grant',
      label: en,
      enabled: true,
      slot: 'Weapon 1 Swap',
      weaponSets: [2],
      source: 'Item:Weapon 1 Swap:Fortified Hammer',
      gems: [
        { instanceId: 'g1', gemId: skillId, skillIdAttr: skillId, fromItem: true, level: 18, quality: 0, enabled: true },
        { instanceId: 's1', gemId: 'poe2_executesupportthree', level: 1, quality: 0, enabled: true },
        { instanceId: 's2', gemId: 'poe2_cooldownrecoverysupporttwo', level: 1, quality: 0, enabled: true },
      ],
    }];
    build.mainSkillGroupId = 'swap-grant';
    const def = getGemById('poe2', skillId)!;
    expect(def.category).toBe('active');
    expect(def.internalOnly).toBe(true);
    expect(def.castTime).toBe(0);
    expect(def.gameId).toBeUndefined();
    const legacyIds = def.altIds!.filter(id => id.startsWith('Metadata/Items/Gems/SkillGemTriggered'));
    expect(legacyIds).toHaveLength(1);
    expect(getGemById('poe2', legacyIds[0]!)).toBe(def);
    expect(getGemById('poe2', legacyIds[0]!.split('/').at(-1)!)).toBe(def);
    expect(def.name).toEqual({ en, zh, zhTw });

    const out = calculateBuild(build).offence;
    expect(out.mainSkillName).toEqual({ en, zh, zhTw });
    expect(Boolean(out.showAverage)).toBe(def.cooldown === undefined);
    expect(out.averageHit).toBeGreaterThan(0);
    expect(out.totalDps).toBeGreaterThan(0);
  });
});

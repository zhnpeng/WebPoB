import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type Build, type EquipmentSlotId, type Item, type SkillGroup } from '@webpob/core';
import { createEmptyBuild, getGemById } from '@webpob/data';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';
import { ModDB } from '../modDb.js';
import { registerOracleData } from '../oracleTestFixtures.js';
import { evaluateAurasAndWatchersEye } from '../reservationRuntime.js';
import { canSupportActiveSkill } from '../supportCompatibility.js';
import { enduringLegacy, resolvePoe2LinkedGemBonuses, resolvePoe2LinkedSupports } from './bannerSupports.js';

beforeAll(registerOracleData);

function equip(build: Build, slot: EquipmentSlotId, item: Partial<Item> & Pick<Item, 'name' | 'baseName'>) {
  build.items[slot] = {
    id: slot, rarity: 'RARE', slotType: slot, quality: 0, implicits: [], explicits: [], ...item,
  };
  build.equipped[slot] = slot;
}

function group(id: string, ...gemIds: string[]): SkillGroup {
  return {
    id, label: id, enabled: true,
    gems: gemIds.map((gemId, index) => ({
      gemId: 'poe2_' + gemId, instanceId: `${id}-${index}`, level: gemId.endsWith('support') ? 1 : 19,
      quality: 0, enabled: true,
    })),
  };
}

function fallenFormationBuild(withStandaloneFirst = false) {
  const build = createEmptyBuild('poe2');
  build.level = 90;
  build.classId = 'Duelist';
  build.ascendancyId = 'Knight';
  build.tree = { ...build.tree, treeVersion: '1_0', allocatedNodeIds: [] };
  build.config.enemyIsBoss = 'None';
  build.config.rawInputs = {};
  build.config.customMods = [
    '+9 to Spirit',
    'Banners also grant +25% to all Elemental Resistances for affected targets',
    "+15 maximum Rage if you've used a Skill that Requires Glory in the past 20 seconds",
  ].join('\n');
  equip(build, 'Body Armour', {
    rarity: 'UNIQUE', name: 'The Fallen Formation', baseName: 'Lamellar Mail',
    implicits: ['Grants Skill: Level 19 Enduring Legacy'],
    explicits: ['+60 to Spirit'],
  });
  equip(build, 'Weapon 2', {
    rarity: 'UNIQUE', name: 'The Sands of Time', baseName: 'Chronal Sceptre',
    implicits: ['Grants Skill: Level 19 Transience'],
    explicits: ['70% reduced Spirit'],
  });
  const main = group('main', 'fireball');
  const legacy = {
    ...group('legacy', 'enduringlegacy', 'defiancebanner', 'warbanner', 'dreadbanner', 'uhtredexodussupport'),
    slot: 'Body Armour' as const,
  };
  legacy.gems[0]!.fromItem = true;
  const standalone = group('standalone', 'warbanner');
  const transience = group('transience', 'transience');
  build.skills = [main, ...(withStandaloneFirst ? [standalone, legacy] : [legacy, standalone]), transience];
  build.mainSkillGroupId = main.id;
  return { build, legacy, standalone, transience };
}

describe('PoE 1 fifth flask aura grants', () => {
  it.each(['Flask 5', 'Flask 4'] as const)('uses evaluated activation for a flask in %s', slot => {
    const build = createEmptyBuild('poe1');
    build.config.enemyIsBoss = 'None';
    equip(build, 'Belt', {
      name: 'Micro-Distillery Belt', baseName: 'Micro-Distillery Belt',
      implicits: ["Can't use Flask in Fifth Slot"],
    });
    equip(build, slot, {
      rarity: 'UNIQUE', name: 'Replica Witchfire Brew', baseName: 'Stibnite Flask',
      explicits: ['Grants Level 21 Despair Curse Aura during Effect', 'Grants Level 20 Haste Skill'],
    });
    build.activeFlaskSlots = { [slot]: true };
    const enabled = slot === 'Flask 4';
    const { db, auraEnemyDb, auraEval } = runCalcSetup(build);
    expect(Boolean(db.getEvalContext().conditions.EnemyCursed)).toBe(enabled);
    expect(Boolean(auraEnemyDb.getEvalContext().conditions.Cursed)).toBe(enabled);
    expect(auraEnemyDb.sum('BASE', 'ChaosResist')).toBe(enabled ? -30 : 0);
    expect(auraEval.activeAurasAffectingPlayer.has('Haste')).toBe(enabled);

    const directPlayer = new ModDB();
    const directEnemy = new ModDB();
    const direct = evaluateAurasAndWatchersEye({ build, playerDb: directPlayer, enemyDb: directEnemy, maxMana: 1000 });
    expect(Boolean(directEnemy.getEvalContext().conditions.Cursed)).toBe(enabled);
    expect(directEnemy.sum('BASE', 'ChaosResist')).toBe(enabled ? -30 : 0);
    expect(direct.activeAurasAffectingPlayer.has('Haste')).toBe(enabled);
  });
});

describe('PoE 2 legacy Fallen Formation imports', () => {
  it.each([false, true])('selects exactly one War Banner with standalone first = %s', standaloneFirst => {
    const { build, standalone } = fallenFormationBuild(standaloneFirst);
    // A higher-level but inactive standalone Banner cannot replace the linked aura.
    standalone.gems[0]!.level = 25;
    const unplanted = runCalcSetup(build);
    const defence = calculateBuild(build).defence;
    expect(defence).toMatchObject({ spirit: 199, spiritUnreserved: -11 });
    expect(defence.spiritReservations).toEqual(expect.arrayContaining([
      expect.objectContaining({ gemId: 'poe2_enduringlegacy', baseFlat: 180, reserved: 180 }),
      expect.objectContaining({ gemId: 'poe2_transience', baseFlat: 0, reserved: 0 }),
    ]));
    expect(unplanted.auraEval.auras.find(aura => aura.gemId === 'poe2_warbanner')).toMatchObject({
      level: 22, auraEffectPctForPlayer: -48, appliesToPlayer: true,
    });
    expect(unplanted.db.sum('INC', 'Accuracy')).toBe(26);
    expect(unplanted.db.more('Damage', ModFlag.Attack)).toBeCloseTo(1.13);
    expect(unplanted.db.more('Armour')).toBeCloseTo(1.15);
    expect(unplanted.db.more('Evasion')).toBeCloseTo(1.15);
    for (const element of ['Fire', 'Cold', 'Lightning']) {
      expect(unplanted.db.sum('BASE', `${element}Resist`)).toBe(-11);
    }
    expect(unplanted.db.getEvalContext().conditions.BannerPlanted).toBeUndefined();
    expect(unplanted.db.getEvalContext().conditions.UsedGlorySkillInPast20Sec).toBe(false);

    // A stronger planted aura wins even at a lower gem level.
    standalone.gems[0]!.level = 19;
    build.config.rawInputs = { bannerPlanted: true };
    const planted = runCalcSetup(build);
    expect(planted.auraEval.auras.find(aura => aura.gemId === 'poe2_warbanner')?.level).toBe(19);
    expect(planted.db.sum('INC', 'Accuracy')).toBe(50);
    expect(planted.db.more('Damage', ModFlag.Attack)).toBeCloseTo(1.25);
    expect(planted.db.sum('BASE', 'FireResist')).toBe(1);

    build.config.rawInputs = { bannerPlanted: false };
    const disabled = runCalcSetup(build);
    expect(disabled.db.sum('INC', 'Accuracy')).toBe(0);
    expect(disabled.db.more('Armour')).toBe(1);
    expect(disabled.db.sum('BASE', 'FireResist')).toBe(-50);
  });

  it('evaluates planting conditions only on the linked Banner aura', () => {
    const { build } = fallenFormationBuild();
    const playerDb = new ModDB();
    const plantedCondition = { type: 'Condition', var: 'BannerPlanted' } as const;
    playerDb.addMod({
      name: 'BannerBonusAllEleResist', type: 'BASE', value: 25, flags: 0, keywordFlags: 0, source: 'Synthetic',
      tags: [plantedCondition, { type: 'SkillType', skillType: 'Banner' }],
    });
    playerDb.addMod({
      name: 'MaximumRage', type: 'BASE', value: 15, flags: 0, keywordFlags: 0, source: 'Synthetic',
      tags: [plantedCondition],
    });
    build.skills.push(group('standalone-defiance', 'defiancebanner'), group('standalone-dread', 'dreadbanner'));
    build.skills.find(skill => skill.id === 'legacy')!.gems[1]!.enabled = false;
    const { auras, minionDb } = evaluateAurasAndWatchersEye({ build, playerDb });
    expect(auras.find(aura => aura.gemId === 'poe2_defiancebanner')?.appliesToPlayer).toBe(false);
    expect(playerDb.sum('BASE', 'FireResist')).toBe(26);
    expect(minionDb.sum('BASE', 'FireResist')).toBe(26);
    expect(playerDb.sum('BASE', 'MaximumRage')).toBe(0);
    expect(playerDb.getEvalContext().conditions.BannerPlanted).toBeUndefined();
  });

  it.each([
    [['expansesupport', 'uhtredomensupport'], 19, 21],
    [['expansesupport', 'uhtredexodussupport'], 22, 19],
    [['expansesupport', 'uhtredomensupport', 'diallasdesiresupport'], 22, 20],
    [['uhtredomensupport', 'diallasdesiresupport', 'claritysupport'], 20, 20],
    [['uhtredaugurysupport', 'diallasdesiresupport', 'claritysupport'], 22, 22],
    [['uhtredexodussupport', 'diallasdesiresupport'], 20, 20],
  ] as const)('counts only compatible supports in %j', (supports, legacyLevel, bannerLevel) => {
    const { build, legacy } = fallenFormationBuild();
    legacy.gems.splice(4, legacy.gems.length, ...group('supports', ...supports).gems);
    expect(enduringLegacy(legacy, new ModDB())?.auraMore).toBe(legacyLevel - 70);
    const { auraEval } = runCalcSetup(build);
    expect(auraEval.auras.find(aura => aura.gemId === 'poe2_warbanner')?.level).toBe(bannerLevel);
  });

  it('charges linked support Spirit and infers the base grant only from the active weapon set', () => {
    const { build, transience } = fallenFormationBuild();
    transience.gems.push(...group('transience-supports', 'claritysupport', 'diallasdesiresupport').gems);
    const withering = group('withering', 'witheringpresence', 'claritysupport', 'diallasdesiresupport');
    build.items['Weapon 2']!.implicits.push('Grants Skill: Level 19 Withering Presence');
    build.skills.push(withering);
    const reserved = (gemId: string) =>
      calculateBuild(build).defence.spiritReservations?.find(entry => entry.gemId === gemId);
    expect(reserved('poe2_transience')).toMatchObject({ baseFlat: 10, reserved: 9 });
    expect(reserved('poe2_witheringpresence')).toMatchObject({ baseFlat: 10, reserved: 9 });
    build.equipped['Weapon 2 Swap'] = build.equipped['Weapon 2'];
    delete build.equipped['Weapon 2'];
    expect(reserved('poe2_transience')).toMatchObject({ baseFlat: 10, reserved: 9 });
    expect(reserved('poe2_witheringpresence')).toMatchObject({ baseFlat: 40, reserved: 36 });
  });
});

describe('PoE 2 Uhtred support families', () => {
  function socketedLinks(skillGroup: SkillGroup) {
    const [active, ...linked] = skillGroup.gems;
    return {
      active: active!,
      def: getGemById('poe2', active!.gemId)!,
      supports: linked.map(instance => ({ gem: getGemById('poe2', instance.gemId)!, instance })),
    };
  }

  it('counts Uhtred’s Rite for Omen on level 19 Arctic Armour', () => {
    const build = createEmptyBuild('poe2');
    build.level = 90;
    build.config.customMods = '+100 to Spirit';
    const armour = group('armour', 'arcticarmour', 'uhtredomensupport', 'uhtredsritesupport');
    build.skills = [armour];
    build.mainSkillGroupId = armour.id;
    const { active, def, supports } = socketedLinks(armour);

    expect(resolvePoe2LinkedGemBonuses(def, active, armour, supports, new ModDB(), [])).toEqual({
      levelBonus: 2, qualityBonus: 0,
    });
    const { auraEval } = runCalcSetup(build);
    expect(auraEval.auras.find(aura => aura.gemId === def.id)?.level).toBe(21);
    const { defence } = calculateBuild(build);
    expect(defence.spiritReservations).toContainEqual(expect.objectContaining({
      gemId: def.id, baseFlat: 30, reserved: 30,
    }));

    armour.gems[2]!.enabled = false;
    expect(runCalcSetup(build).auraEval.auras.find(aura => aura.gemId === def.id)?.level).toBe(19);
  });

  it('uses the supported gem level for level-dependent Spirit reservation', () => {
    const build = createEmptyBuild('poe2');
    build.level = 90;
    build.config.customMods = '+100 to Spirit';
    const brutes = group('brutes', 'skeletalbrute', 'uhtredomensupport', 'minionmasterysupport');
    build.skills = [brutes];
    const reservation = () => calculateBuild(build).defence.spiritReservations?.find(entry => entry.gemId === 'poe2_skeletalbrute');
    expect(reservation()).toMatchObject({ baseFlat: 46, reserved: 46 });

    brutes.gems[1]!.enabled = false;
    expect(reservation()).toMatchObject({ baseFlat: 48, reserved: 48 });
  });

  it.each([
    ['uhtredexodussupport', 'uhtredomensupport', 19],
    ['uhtredomensupport', 'uhtredexodussupport', 22],
    ['uhtredexodussupport', 'uhtredaugurysupport', 19],
  ] as const)('resolves Arctic Armour with %s followed by %s at level %i', (first, second, level) => {
    const build = createEmptyBuild('poe2');
    build.level = 90;
    build.config.customMods = '+100 to Spirit';
    const armour = group('armour', 'arcticarmour', first, second);
    build.skills = [armour];
    build.mainSkillGroupId = armour.id;
    const { active, def, supports } = socketedLinks(armour);
    expect(resolvePoe2LinkedSupports(def, active, armour, supports)).toEqual(level === 22 ? [supports[1]] : []);
    expect(runCalcSetup(build).auraEval.auras.find(aura => aura.gemId === def.id)?.level).toBe(level);
    expect(calculateBuild(build).defence.spiritReservations).toContainEqual(expect.objectContaining({
      gemId: def.id, baseFlat: 30, reserved: 30,
    }));
  });

  it.each([
    ['uhtredsconstellationsupport', 'secondwindsupport', 2],
    ['uhtredsconstellationsupport', 'secondwindsupporttwo', 2],
    ['secondwindsupporttwo', 'uhtredsconstellationsupport', 1],
  ] as const)('counts %s and %s as one other support family', (first, second, winnerIndex) => {
    const cry = group('cry', 'seismiccry', 'uhtredomensupport', first, second);
    const { active, def, supports } = socketedLinks(cry);
    expect(supports.every(({ gem }) => canSupportActiveSkill(gem, def))).toBe(true);
    expect(resolvePoe2LinkedSupports(def, active, cry, supports)).toEqual([supports[0], supports[winnerIndex]]);
    expect(resolvePoe2LinkedGemBonuses(def, active, cry, supports, new ModDB(), []).levelBonus).toBe(2);
  });

  it.each([
    [3, 0, 1],
    [2, 20, 1],
    [2, 10, 0],
    [1, 23, 0],
  ])('selects between Exodus copies when the later socket has level %i and quality %i', (level, quality, winner) => {
    const armour = group('armour', 'arcticarmour', 'uhtredexodussupport', 'uhtredexodussupport');
    Object.assign(armour.gems[1]!, { level: 2, quality: 10 });
    Object.assign(armour.gems[2]!, { level, quality });
    const { active, def, supports } = socketedLinks(armour);
    expect(resolvePoe2LinkedSupports(def, active, armour, supports)).toEqual([supports[winner]]);
  });

  it('excludes Uhtred’s gem level supports from single-level skills', () => {
    const armour = group('armour', 'arcticarmour', 'uhtredexodussupport', 'uhtredomensupport', 'uhtredaugurysupport');
    const { active, def, supports } = socketedLinks(armour);
    const singleLevel = { ...def, skillTypes: [...(def.skillTypes ?? []), 'SingleLevelSkill'] };
    expect(supports.some(({ gem }) => canSupportActiveSkill(gem, singleLevel))).toBe(false);
    expect(resolvePoe2LinkedSupports(singleLevel, active, armour, supports)).toEqual([]);
  });
});

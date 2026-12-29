import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type Build, type GemInstance, type Item, type SkillGroup } from '@webpob/core';
import { createEmptyBuild, getGemById, registerGemsData } from '@webpob/data';
import { resolveGroupActiveCandidates } from '../activeSkillResolver.js';
import { computeOffence } from '../calcOffence.js';
import { calculateBuild } from '../engine.js';
import { resolvePoe1GuardianOffence } from '../minionOffenceEngine.js';
import { ModDB } from '../modDb.js';

const gem = (gemId: string, overrides: Partial<GemInstance> = {}): GemInstance =>
  ({ instanceId: gemId, gemId, enabled: true, level: 20, quality: 0, ...overrides });
const group = (id: string, gems: GemInstance[], overrides: Partial<SkillGroup> = {}): SkillGroup =>
  ({ id, label: id, enabled: true, gems, ...overrides });

function fixture(...skills: SkillGroup[]): Build {
  const build = createEmptyBuild('poe1');
  build.level = 90;
  build.tree.allocatedNodeIds = [];
  build.skills = skills;
  build.mainSkillGroupId = skills[0]!.id;
  Object.assign(build.config, {
    enemyIsBoss: 'None', enemyArmour: 0, enemyEvasion: 0, enemyFireResist: 0,
    enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist: 0, enemyShocked: false, shockValue: 0,
  });
  return build;
}

function item(id: string, slotType: Item['slotType'], overrides: Partial<Item> = {}): Item {
  return { id, name: id, baseName: id, slotType, rarity: 'RARE', quality: 0, implicits: [], explicits: [], ...overrides };
}

function sword(id: string, overrides: Partial<Item> = {}): Item {
  return item(id, 'Weapon 1', {
    weaponStats: { weaponType: 'Sword', twoHanded: false, physicalMin: 100, physicalMax: 100,
      attacksPerSecond: 2, critChance: 0 },
    ...overrides,
  });
}

describe('PoE 1 selected skills and minion offence', () => {
  beforeAll(() => {
    const path = new URL('../../../../apps/web/public/data/poe1-gems.json', import.meta.url);
    registerGemsData('poe1', JSON.parse(readFileSync(path, 'utf8')));
  });

  it('inspects an explicitly selected disabled SRS group', () => {
    const build = fixture(group('utility', [gem('poe1_flamedash')]),
      group('minions', [gem('poe1_summonragingspirit')], { enabled: false }));
    build.mainSkillGroupId = 'minions';
    const result = calculateBuild(build).offence;
    expect(result.mainSkillName.en).toBe('Summon Raging Spirit');
    expect(result.damageByType.Fire.average).toBeGreaterThan(0);
    expect(result.hitDps).toBeGreaterThan(0);
  });

  it.each([
    ['poe1_supportsummonphantasm', 'poe1_triggeredsummonghostonkill'],
    ['poe1_supportprismaticburst', 'poe1_prismaticburst'],
    ['poe1_supportimpendingdoom', 'poe1_doomblast'],
  ])('counts the active effect granted by %s in socket order', (support, grantedEffect) => {
    const main = group('main', [gem(support), gem('poe1_summonragingspirit'), gem('poe1_flamedash')],
      { mainActiveSkillIndex: 2 });
    const build = fixture(main);
    const choices = resolveGroupActiveCandidates(build, main);
    expect(choices.activeCandidates[0]?.def.id).toBe(grantedEffect);
    expect(calculateBuild(build).offence.mainSkillName.en).toBe('Summon Raging Spirit');
  });

  it('keeps the Vaal and base entries of a damage skill in socket order', () => {
    const main = group('main', [gem('poe1_vaalarc', { enableGlobal1: false }), gem('poe1_flamedash')],
      { mainActiveSkillIndex: 2 });
    expect(calculateBuild(fixture(main)).offence.mainSkillName.en).toBe('Arc');
  });

  it('gives no per-golem damage bonus to a build without an active golem', () => {
    const build = fixture(group('attack', [gem('poe1_flamedash')]));
    const defence = calculateBuild(build).defence;
    const db = new ModDB();
    db.addMod({ name: 'Damage', type: 'INC', value: 50, flags: 0, keywordFlags: 0,
      source: 'Primordial Bond', tags: [{ type: 'PerStat', stat: 'ActiveGolemLimit', div: 1 }] });
    const plain = computeOffence(build, db, defence);
    expect(plain.averageHit).toBe(computeOffence(build, new ModDB(), defence).averageHit);
    build.skills.push(group('golem', [gem('poe1_summonstonegolem')]));
    expect(computeOffence(build, db, defence).averageHit / plain.averageHit).toBeCloseTo(1.5, 3);
  });

  it.each(['poe1_summonragingspirit', 'poe1_summonragingspiritaltx'])('scales %s physical base before fire conversion', id => {
    const main = group('main', [gem(id)]);
    const build = fixture(main);
    const plain = calculateBuild(build).offence;
    expect(plain.damageByType.Physical.average).toBe(0);
    expect(plain.damageByType.Cold.average).toBe(0);
    main.gems.push(gem('poe1_supportmeleephysicaldamage'));
    const melee = calculateBuild(build).offence;
    expect(melee.damageByType.Fire.average / plain.damageByType.Fire.average).toBeCloseTo(1.49, 2);
    build.skills.push(group('aura', [gem('poe1_hatred')]));
    const hatred = calculateBuild(build).offence;
    expect(hatred.damageByType.Cold.average / hatred.damageByType.Fire.average).toBeCloseTo(0.39, 2);
    build.config.rawInputs = { minionBuffUnholyMight: true };
    const unholyMight = calculateBuild(build).offence;
    expect(unholyMight.damageByType.Chaos.average / unholyMight.damageByType.Fire.average).toBeCloseTo(1, 2);
  });

  it('uses the guardian ItemSet for both weapons, armour and overcapped resistance', () => {
    const guardian = gem('poe1_animateguardianaltx', { skillMinionItemSet: '2' });
    const build = fixture(group('guardian', [guardian]));
    const weapon = sword('replica', { name: 'Replica Dreamfeather', rarity: 'UNIQUE',
      explicits: ['+200 to Armour', '1% increased Attack Damage per 450 Armour'] });
    const helmet = item('helmet', 'Helmet', { name: 'The Formless Flame', rarity: 'UNIQUE',
      armourStats: { armour: 1000, evasion: 0, energyShield: 0 },
      explicits: ['Armour is increased by Overcapped Fire Resistance'] });
    const body = item('resist', 'Body Armour', { explicits: ['+85% to Fire Resistance'] });
    build.items = { replica: weapon, helmet, resist: body };
    build.itemSets = [
      { id: '1', title: 'Player', equipped: {} },
      { id: '2', title: 'Guardian', equipped: { 'Weapon 1': 'replica', 'Weapon 2': 'replica', Helmet: 'helmet', 'Body Armour': 'resist' } },
    ];
    const minionDb = new ModDB();
    const definition = getGemById('poe1', guardian.gemId)!;
    resolvePoe1GuardianOffence(build, guardian, definition, 20, minionDb);
    // PoB L70 guardian armour = round(14047 * 0.5), plus both swords and the helmet.
    const armour = Math.round((7024 + 400 + 1000) * 1.5);
    expect(minionDb.getEvalContext().stats.Armour).toBe(armour);
    expect(minionDb.sum('INC', 'Damage', ModFlag.Attack)).toBe(2 * Math.floor(armour / 450));
    const dual = calculateBuild(build).offence;
    expect(dual.speed).toBe(2.2);
    expect(dual.damageByType.Lightning.average).toBeCloseTo(dual.damageByType.Physical.average, 2);
    delete build.itemSets[1]!.equipped['Weapon 2'];
    const single = calculateBuild(build).offence;
    expect(single.speed).toBe(2);
    expect(dual.averageHit).toBeGreaterThan(single.averageHit);
  });

  it('uses the effective cooldown, quality and level of a same-slot General’s Cry', () => {
    const attack = gem('poe1_bladeflurry', { skillPart: 1, stageCount: 6 });
    const cry = gem('poe1_generalscry', { quality: 10 });
    const build = fixture(
      group('attack', [attack, gem('poe1_supportoverexertion')], { slot: 'Body Armour' }),
      group('cry', [cry, gem('poe1_autoexertion'), gem('poe1_supportenhance', { level: 3 })], { slot: 'Body Armour' }),
    );
    const body = item('dialla', 'Body Armour', { sockets: 'G-R R-R-G',
      explicits: ['Gems Socketed in Red Sockets have +2 to Level', 'Gems Socketed in Green Sockets have +30% Quality'] });
    const amulet = item('ashes', 'Amulet', { explicits: ['+1 to Level of all Skill Gems', '+24% to Quality of all Skill Gems'] });
    build.items = { dialla: body, ashes: amulet, blade: sword('blade') };
    build.equipped = { 'Weapon 1': 'blade', 'Body Armour': body.id, Amulet: amulet.id };
    build.config.customMods = "Your Hits can't be Evaded\nWarcries have 50% increased Cooldown Recovery Rate";
    const channel = calculateBuild(build).offence;
    attack.skillPart = 2;
    const release = calculateBuild(build).offence;
    expect(release.hitDps / channel.hitDps).toBeCloseTo(1.75, 3);
    expect(release.manaCost).toBe(0);
    // Cry Q60 = 10 + 10 matching socket + 24 Ashes + 16 Enhance.
    // Autoexertion Lv22/Q10 contributes 21 + 5% recovery, plus the 50% Warcry modifier.
    expect(channel.hitDps / (channel.averageHit * channel.speed)).toBeCloseTo(8 * 0.58, 2);
    build.config.customMods += '\nExerted Attacks deal 30% increased Damage';
    expect(calculateBuild(build).offence.averageHit).toBeGreaterThan(release.averageHit);

    const db = new ModDB();
    const defence = calculateBuild(build).defence;
    const plain = computeOffence(build, db, defence);
    db.addMod({ name: 'ExertDoubleDamageChance', type: 'BASE', value: 100, flags: ModFlag.Attack,
      keywordFlags: 0, source: 'Exertion fixture' });
    expect(computeOffence(build, db, defence).averageHit / plain.averageHit).toBeCloseTo(2, 3);
  });

  it('reports Herald of Thunder storm hit rate and excludes Area and Spell damage', () => {
    const main = group('storm', [gem('poe1_heraldofthunder', { quality: 20 })], { slot: 'Helmet' });
    const build = fixture(main);
    const helmet = item('crest', 'Helmet', { name: 'Crest of Desire', rarity: 'UNIQUE',
      explicits: ['+8 to Level of Socketed Gems', '+50% to Quality of Socketed Gems', 'Socketed Skills deal Double Damage'] });
    const ring = item('secret', 'Ring 1', { name: 'Storm Secret', rarity: 'UNIQUE',
      explicits: ["Herald of Thunder's Storms Hit Enemies with 50% increased Frequency"] });
    build.items = { crest: helmet, secret: ring };
    build.equipped = { Helmet: helmet.id, 'Ring 1': ring.id, 'Ring 2': ring.id };
    const storm = calculateBuild(build).offence;
    expect(storm.speed).toBe(10.8);
    build.config.customMods = '100% increased Area Damage\n100% increased Spell Damage';
    expect(calculateBuild(build).offence.hitDps).toBe(storm.hitDps);
  });

  it('adds two Volcanic Fissure projectiles at 20% quality', () => {
    const volcano = gem('poe1_volcanicfissure', { skillPart: 2 });
    const build = fixture(group('fissure', [volcano]));
    const plain = calculateBuild(build).offence.projectileCount!;
    volcano.quality = 20;
    expect(calculateBuild(build).offence.projectileCount).toBe(plain + 2);
  });

  it.each([
    ['poe1_shieldcrush', 'Physical', 510, 765, 10, 15],
    ['poe1_shieldcrushaltx', 'Fire', 660, 991, 19, 29],
  ] as const)('uses level 26 base and shield scaling on the overlapping part of %s', (id, type, min, max, perMin, perMax) => {
    const crush = gem(id, { level: 26, skillPart: 2 });
    const build = fixture(group('crush', [crush]));
    const shield = item('shield', 'Weapon 2', { armourStats: { armour: 150, evasion: 0, energyShield: 0 } });
    build.items.shield = shield;
    build.equipped['Weapon 2'] = shield.id;
    const overlap = calculateBuild(build);
    const db = new ModDB();
    db.setStat('ArmourOnWeapon 2', 150);
    const isolated = computeOffence(build, db, overlap.defence);
    expect(isolated.damageByType[type]).toMatchObject({ min: min + 10 * perMin, max: max + 10 * perMax });
    crush.skillPart = 1;
    expect(overlap.offence.hitDps / calculateBuild(build).offence.hitDps).toBeCloseTo(2, 3);
    if (type === 'Physical') {
      db.addMod({ name: 'Condition:ShieldThrowCrushNoArmourEvasion', type: 'FLAG', value: true,
        flags: 0, keywordFlags: 0, source: 'Fixture' });
      const noScaling = computeOffence(build, db, overlap.defence);
      expect(noScaling.damageByType.Physical).toMatchObject({ min, max });
    }
  });
});

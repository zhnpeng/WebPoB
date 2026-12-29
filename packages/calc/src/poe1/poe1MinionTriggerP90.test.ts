import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type GemInstance, type Mod } from '@webpob/core';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { getGemById, hydrateCompactTree, registerBaseItems, registerGemsData, registerTreeData } from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { ModDB } from '../modDb.js';
import { parseModLine } from '../modParser.js';
import { computeMinionGroupOffence, splitModDBIntoActorBuses } from '../skillActorRuntime.js';
import { poe1MonsterSpellDamage, poe1NearbyScorch, poe1SelectedMinionSkillTypes, resolvePoe1SelectedMinion } from './poe1MinionRuntime.js';
import { evaluateAurasAndWatchersEye } from '../clusterAndReservation.js';

const mod = (name: string, type: Mod['type'], value: Mod['value'], flags = 0): Mod =>
  ({ name, type, value, flags, keywordFlags: 0, source: 'Synthetic' });
const gem = (monster: string, skill = 1): GemInstance => ({
  instanceId: 'minion', gemId: 'synthetic', level: 20, quality: 0, enabled: true,
  skillMinion: monster, skillMinionSkill: skill,
});
const plainMinion = {
  physicalMin: 100, physicalMax: 100, attacksPerSecond: 1,
  critChance: 0, critMultiplier: 130,
};
const offence = (db: ModDB, enemyDb = new ModDB(), game: 'poe1' | 'poe2' = 'poe1') =>
  computeMinionGroupOffence({ game, minionBase: plainMinion, minionDb: db, enemyDb });

beforeAll(() => {
  const read = (file: string) => JSON.parse(fs.readFileSync(path.join(process.cwd(), 'apps/web/public/data', file), 'utf8'));
  registerTreeData(hydrateCompactTree(read('poe1-tree-3_30.json')));
  registerGemsData('poe1', read('poe1-gems.json'));
  registerBaseItems(read('poe1-bases.json'));
});

function buildXml(gems: string, items = '', config = '') {
  return xmlToBuild(`<PathOfBuilding><Build level="90" className="Witch" ascendClassName="None" mainSocketGroup="1"/>
    <Tree activeSpec="1"><Spec treeVersion="3_30" nodes="54447"/></Tree>
    <Items>${items}</Items><Skills><Skill slot="Body Armour" enabled="true">${gems}</Skill></Skills>
    <Config><Input name="enemyIsBoss" string="None"/>${config}</Config></PathOfBuilding>`);
}
const xmlGem = (name: string, level = 20, quality = 0) =>
  `<Gem nameSpec="${name}" level="${level}" quality="${quality}" enabled="true"/>`;

describe('PoE 1 minion and trigger mechanism regressions', () => {
  it('scales minion poison expiration with the summoner curse effect', () => {
    const minionDb = new ModDB();
    minionDb.addMod(mod('PoisonChance', 'BASE', 100));
    const enemyDb = new ModDB();
    enemyDb.addMod({ ...mod('BuffExpireFaster', 'MORE', -20), source: 'Aura/Buff: Temporal Chains' });
    const playerDb = new ModDB();
    const run = () => computeMinionGroupOffence({ game: 'poe1', minionBase: plainMinion,
      minionDb, enemyDb, playerDb }).perMinion.poisonDps;
    const base = run();
    expect(base).toBeGreaterThan(0);
    playerDb.addMod(mod('CurseEffect', 'INC', 50));
    expect(run() / base).toBeCloseTo(0.8 / 0.7, 2);
  });

  it('restricts Hulking Miscreation bonuses to constructed minions', () => {
    const build = buildXml(xmlGem('Raise Spectre'), '', '<Input name="spectreIds" string="RobotArgusHigh"/>');
    const minionDb = new ModDB();
    evaluateAurasAndWatchersEye({ build, playerDb: new ModDB(), minionDb });
    expect(minionDb.sum('INC', 'Damage')).toBe(0);
    minionDb.setCondition('MinionConstruct', true);
    expect(minionDb.sum('INC', 'Damage')).toBe(100);
    expect(minionDb.sum('INC', 'Speed')).toBe(30);
  });

  it('applies an exposure minimum to an enabled utility skill', () => {
    const run = (floor: boolean) => calculateBuild(buildXml(xmlGem('Fireball') + xmlGem('Wave of Conviction'), '',
      '<Input name="waveOfConvictionExposureType" string="Fire"/><Input name="customMods" string="' +
      (floor ? '&#10;Exposure you inflict applies at least -18% to the affected Resistance' : '') + '"/>')).offence.averageHit;
    expect(run(true) / run(false)).toBeCloseTo(1.18 / 1.15, 2);
  });

  it('keeps an allies-only damage aura off the summoner', () => {
    const db = new ModDB();
    db.addMods(parseModLine('Nearby allies gain 18% increased Damage', 'Synthetic', { game: 'poe1' }));
    expect(db.sum('INC', 'Damage')).toBe(0);
    expect(db.sum('INC', 'MinionDamage')).toBe(18);
  });

  it('requires an explicit enemy state for the reactive Ash modifier', () => {
    const items = '<Item id="1">Rarity: UNIQUE\nSynthetic Amulet\nAmber Amulet\nCover Enemies in Ash when they Hit you</Item><ItemSet id="1"><Slot name="Amulet" itemId="1"/></ItemSet>';
    const base = calculateBuild(buildXml(xmlGem('Fireball'))).offence.averageHit;
    const reactive = calculateBuild(buildXml(xmlGem('Fireball'), items)).offence.averageHit;
    expect(reactive).toBe(base);
  });

  it('does not invent a shock magnitude for a totem condition alone', () => {
    const gems = xmlGem('Kinetic Fusillade') + xmlGem('Ballista Totem');
    const items = '<Item id="1">Rarity: NORMAL\nDriftwood Wand\nPhysical Damage: 10-10\nAttacks per Second: 1.00\nCritical Strike Chance: 0%</Item><ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>';
    const run = (config: string) => calculateBuild(buildXml(gems, items, config)).offence.averageHit;
    const base = run('');
    expect(run('<Input name="conditionEnemyShocked" boolean="true"/>')).toBe(base);
    expect(run('<Input name="conditionEnemyShocked" boolean="true"/><Input name="shockValue" number="20"/>')).toBeGreaterThan(base * 1.19);
  });

  it('uses only corpse damage for Scavenging and excludes spell damage bonuses', () => {
    const run = (custom: string) => calculateBuild(buildXml(xmlGem('Detonate Dead of Scavenging'), '',
      '<Input name="corpseLife" number="10000"/><Input name="customMods" string="' + custom + '"/>')).offence.averageHit;
    expect(run('100% increased Spell Damage')).toBe(run(''));
    expect(run('100% increased Fire Damage')).toBeGreaterThan(run('') * 1.9);
  });

  it('scales a nearby Scorch source from guardian equipment independently and takes the strongest single source without stacking', () => {
    const build = buildXml('<Gem nameSpec="Animate Guardian" level="20" quality="0" enabled="true" skillMinionItemSet="2"/>',
      '<Item id="1">Rarity: NORMAL\nIron Greaves\nNearby Enemies are Scorched\n40% increased Effect of Scorch</Item><ItemSet id="1"/><ItemSet id="2"><Slot name="Boots" itemId="1"/></ItemSet>');
    const enemy = new ModDB();
    enemy.addMod(mod('Scorched', 'FLAG', true));
    // Strongest single source wins: AG's 14% beats player's unscaled 10% (never stacked to 24%)
    expect(poe1NearbyScorch(build, new ModDB(), enemy)).toBe(14);
    // Player's own +100% Scorch Effect scales player Scorch to 20% without scaling AG's 14%
    const scaledPlayer = new ModDB();
    scaledPlayer.addMod({ name: 'EnemyScorchEffect', type: 'INC', value: 100, flags: 0, keywordFlags: 0, source: 'test' });
    expect(poe1NearbyScorch(build, scaledPlayer, enemy)).toBe(20);
    // Unbound AG with no ItemSets must NOT scan player's equipped gear as AG gear
    const unboundBuild = buildXml('<Gem nameSpec="Animate Guardian" level="20" quality="0" enabled="true"/>',
      '<Item id="1">Rarity: NORMAL\nIron Greaves\nNearby Enemies are Scorched\n40% increased Effect of Scorch</Item><Slot name="Boots" itemId="1"/>');
    delete unboundBuild.itemSets;
    expect(poe1NearbyScorch(unboundBuild, new ModDB(), new ModDB())).toBe(0);
    // Inactive weapon-swap AG must not contribute Scorch
    build.skills[0]!.slot = 'Weapon 1 Swap';
    build.activeWeaponSet = 1;
    expect(poe1NearbyScorch(build, new ModDB(), new ModDB())).toBe(0);
    build.skills[0]!.slot = 'Boots';
    build.game = 'poe2';
    expect(poe1NearbyScorch(build, new ModDB(), enemy)).toBe(0);
  });

  it('uses overcapped minion fire resistance and inherited Blood Magic for Instability life', () => {
    const db = new ModDB();
    db.addMods([mod('Instability', 'FLAG', true), mod('LifeIncreasedByOvercappedFireResistance', 'FLAG', true),
      mod('BloodMagic', 'FLAG', true), mod('FireResist', 'BASE', 100)]);
    const selected = resolvePoe1SelectedMinion(gem('GuardianRelicAll', 5), 20,
      { minionLevelIsPlayerLevel: 85 }, db, 85)!;
    expect(db.sum('INC', 'Life')).toBe(65);
    expect(db.more('Life')).toBeCloseTo(1.1);
    expect(selected.profile.elementalDamage!.Fire![0]).toBeGreaterThan(0);
  });

  it('converts minion physical damage using the glove socket colours', () => {
    const build = buildXml('<Gem nameSpec="Herald of Agony" level="20" quality="0" enabled="true" skillMinion="HeraldOfAgonySpiderPlated"/>',
      '<Item id="1">Rarity: NORMAL\nWool Gloves\nSockets: W-W-W-W\nMinions convert 25% of Physical Damage to Chaos Damage per White Socket</Item><Slot name="Gloves" itemId="1"/>');
    const output = calculateBuild(build).offence;
    expect(output.damageByType.Physical?.average ?? 0).toBe(0);
    expect(output.damageByType.Chaos!.average).toBeGreaterThan(0);
  });

  it('applies critical elemental penetration to confirmed spell critical hits', () => {
    const build = buildXml(xmlGem('Freezing Pulse'), '', '<Input name="customMods" string="10000% increased Critical Strike Chance"/>');
    const base = calculateBuild(build).offence.averageHit;
    build.config.customMods += '\nCritical Strikes Penetrate 10% of Enemy Elemental Resistances';
    expect(calculateBuild(build).offence.averageHit / base).toBeCloseTo(1.1, 2);
  });

  it('adds non-chaos damage as chaos to a Cast on Critical Strike payload', () => {
    const build = buildXml(xmlGem('Cyclone') + xmlGem('Ice Spear') + xmlGem('Cast On Critical Strike'),
      '<Item id="1">Rarity: NORMAL\nRusted Sword\nPhysical Damage: 10-10\nAttacks per Second: 1.00\nCritical Strike Chance: 100%</Item><Slot name="Weapon 1" itemId="1"/>',
      '<Input name="customMods" string="10000% increased Critical Strike Chance"/>');
    build.skills[0]!.mainActiveSkillIndex = 2;
    expect(calculateBuild(build).offence.damageByType.Chaos?.average ?? 0).toBe(0);
    build.config.customMods += '\nGain 20% of Non-Chaos Damage as Extra Chaos Damage';
    expect(calculateBuild(build).offence.damageByType.Chaos?.average ?? 0).toBeGreaterThan(0);
  });

  it('preserves the reference level of exceptional supports', () => {
    const echo = getGemById('poe1', 'poe1_supportgreaterspellecho')!;
    expect(echo.levelScaling?.[3]?.compiledMods?.find((mod) => mod.name === 'RepeatPerRepeatDamage')?.value).toBe(14);
    expect(echo.levelScaling?.[4]?.compiledMods?.find((mod) => mod.name === 'RepeatPerRepeatDamage')?.value).toBe(16);
  });

  it('preserves an equipped minion item-set selection through XML round trips', () => {
    const build = buildXml('<Gem nameSpec="Animate Guardian" level="20" quality="0" enabled="true" skillMinion="AnimatedArmour" skillMinionItemSet="2"/>');
    expect(build.skills[0]!.gems[0]!.skillMinionItemSet).toBe('2');
    expect(xmlToBuild(buildToPobXml(build)).skills[0]!.gems[0]!.skillMinionItemSet).toBe('2');
  });

  it('uses the minion weapon loadout instead of the summoner weapon', () => {
    const build = buildXml('<Gem nameSpec="Animate Guardian" level="20" quality="0" enabled="true" skillMinion="AnimatedArmour" skillMinionItemSet="2"/>',
      '<Item id="1">Rarity: NORMAL\nRusted Sword\nPhysical Damage: 10-10\nAttacks per Second: 1.00\nCritical Strike Chance: 0%</Item><Item id="2">Rarity: NORMAL\nRusted Sword\nPhysical Damage: 100-100\nAttacks per Second: 1.00\nCritical Strike Chance: 0%</Item><ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet><ItemSet id="2"><Slot name="Weapon 1" itemId="2"/></ItemSet>');
    build.config.enemyArmour = 0;
    const equipped = calculateBuild(build).offence.damageByType.Physical!.average;
    build.skills[0]!.gems[0]!.skillMinionItemSet = '1';
    // AnimatedArmour adds inherent 2-6 base physical damage before Lv20 (+38%) roll rounding: (141+146)/2 vs (17+22)/2.
    expect(equipped).toBe(143.5);
    expect(calculateBuild(build).offence.damageByType.Physical!.average).toBe(19.5);
  });

  it('shares the Carrion Golem physical buff with another minion', () => {
    const build = buildXml(xmlGem('Summon Raging Spirit'));
    const base = calculateBuild(build).offence.averageHit;
    build.skills.push({ id: 'golem', label: 'Synthetic golem', enabled: true, gems: [{ instanceId: 'golem', gemId: 'poe1_summoncarriongolem', level: 20, quality: 0, enabled: true }] });
    expect(calculateBuild(build).offence.averageHit).toBeGreaterThan(base * 1.1);
  });

  it('requires a recently spawned corpse for Corpse Pact shock', () => {
    const db = new ModDB();
    db.addMods(parseModLine('Enemies near corpses you Spawned Recently are Chilled and Shocked', 'Synthetic', { game: 'poe1' }));
    expect(db.sum('BASE', 'ShockOverride')).toBe(0);
    db.setCondition('SpawnedCorpseRecently', true);
    expect(db.sum('BASE', 'ShockOverride')).toBe(15);
  });

  it('recognizes the historical nearby-corpse wording for Plaguebringer', () => {
    const db = new ModDB();
    db.addMods(parseModLine('With at least one nearby corpse, you and nearby Allies deal 10% more Damage', 'Synthetic', { game: 'poe1' }));
    db.setCondition('CorpseNearby', true);
    expect(splitModDBIntoActorBuses(db, { game: 'poe1' }).minionDb.more('Damage')).toBeCloseTo(1.1);
  });

  it('retains tincture penetration after melee weapon text is normalized to attacks', () => {
    const db = new ModDB();
    db.addMods(parseModLine('Attack Damage Penetrates 1% Elemental Resistances per Mana Burn, up to a maximum of 200%', 'Synthetic', { game: 'poe1' }));
    db.setMultiplier('ManaBurn', 300);
    expect(db.sum('BASE', 'ElementalPenetration', ModFlag.Attack | ModFlag.Hit)).toBe(200);
  });

  it('applies resistance inversion chance to a minion hit', () => {
    const db = new ModDB();
    const input = { game: 'poe1' as const, minionBase: { ...plainMinion, physicalMin: 0, physicalMax: 0,
      elementalDamage: { Cold: [100, 100] as [number, number] } }, minionDb: db, enemyDb: new ModDB(), enemyConfig: { enemyColdResist: 50 } };
    const base = computeMinionGroupOffence(input).perMinion.averageHit;
    db.addMod(mod('InvertEleResChance', 'BASE', 25));
    expect(computeMinionGroupOffence(input).perMinion.averageHit / base).toBeCloseTo(1.5);
  });

  it('scales Avian buffs and shares the additional nearby ally buff', () => {
    const build = buildXml(xmlGem('Aspect of the Avian', 30), '', '<Input name="aspectOfTheAvianAviansMight" boolean="true"/>');
    const playerDb = new ModDB();
    playerDb.addMods(parseModLine('100% increased Aspect of the Avian Buff Effect', 'Synthetic', { game: 'poe1' }));
    playerDb.addMods(parseModLine("Aspect of the Avian also grants Avian's Might and Avian's Flight to nearby Allies", 'Synthetic', { game: 'poe1' }));
    const minionDb = new ModDB();
    evaluateAurasAndWatchersEye({ build, playerDb, minionDb });
    expect(minionDb.sum('BASE', 'DoubleDamageChance')).toBe(48);
  });

  it('routes external nearby ally damage bonuses to the minion actor', () => {
    const db = new ModDB();
    db.addMods(parseModLine('Nearby allies gain 18% increased Damage', 'Synthetic', { game: 'poe1' }));
    expect(splitModDBIntoActorBuses(db, { game: 'poe1' }).minionDb.sum('INC', 'Damage')).toBe(18);
  });

  it('gives eligible minions the whispers damage and speed bonuses', () => {
    const db = new ModDB();
    db.addMods(parseModLine('Minions can hear the whispers for 5 seconds after they deal a Critical Strike', 'Synthetic', { game: 'poe1' }));
    const minion = splitModDBIntoActorBuses(db, { game: 'poe1' }).minionDb;
    expect(minion.sum('INC', 'Damage')).toBe(50);
    expect(minion.sum('INC', 'Speed')).toBe(50);
    minion.setCondition('NeverCrit', true);
    expect(minion.sum('INC', 'Damage')).toBe(0);
  });
  it('keeps minion-to-player damage semantics on the player actor', () => {
    const db = new ModDB();
    db.addMods([mod('MinionDamageAppliesToPlayer', 'FLAG', true), mod('MinionDamageAppliesToPlayerPct', 'BASE', 250)]);
    const actors = splitModDBIntoActorBuses(db, { game: 'poe1' });
    expect(actors.playerDb.flag('MinionDamageAppliesToPlayer')).toBe(true);
    expect(actors.playerDb.sum('BASE', 'MinionDamageAppliesToPlayerPct')).toBe(250);
    expect(actors.minionDb.flag('DamageAppliesToPlayer')).toBe(false);
  });

  it('requires a cursed enemy for the minion penetration mastery', () => {
    const db = new ModDB();
    db.addMods(parseModLine("Minions Penetrate 8% of Cursed Enemies' Elemental Resistances", 'Mastery'));
    const actors = splitModDBIntoActorBuses(db, { game: 'poe1' });
    expect(actors.minionDb.sum('BASE', 'ElementalPenetration')).toBe(0);
    actors.minionDb.setCondition('EnemyCursed', true);
    expect(actors.minionDb.sum('BASE', 'ElementalPenetration')).toBe(8);
  });

  it('shares an imported nearby ally critical multiplier with minions', () => {
    const db = new ModDB();
    db.addMods(parseModLine('Nearby allies have +50% to Critical Strike Multiplier', 'Ally'));
    const actors = splitModDBIntoActorBuses(db, { game: 'poe1' });
    expect(actors.playerDb.sum('BASE', 'CritMultiplier')).toBe(50);
    expect(actors.minionDb.sum('BASE', 'CritMultiplier')).toBe(50);
  });

  it('activates the Diamond Shrine buff only while no flask is active', () => {
    const db = new ModDB();
    db.addMods(parseModLine('You have Diamond Shrine Buff while affected by no Flasks', 'Item'));
    expect(db.flag('DiamondShrineCrit')).toBe(true);
    db.setCondition('UsingFlask', true);
    expect(db.flag('DiamondShrineCrit')).toBe(false);
  });

  it('keeps the new PoE 1 item semantics out of PoE 2 parsing', () => {
    expect(parseModLine('You have Diamond Shrine Buff while affected by no Flasks', 'Item', { game: 'poe2' })).toEqual([]);
    expect(parseModLine('Grants Level 20 Summon Triggerbots', 'Item', { game: 'poe2' })).toEqual([]);
  });

  it('parses extra Virulence as a player cap rather than minion damage', () => {
    const db = new ModDB();
    db.addMods(parseModLine('+5 to maximum Virulence', 'Passive'));
    expect(splitModDBIntoActorBuses(db).playerDb.sum('BASE', 'VirulenceStacksMax')).toBe(5);
  });

  it('uses monster effectiveness interpolation for Holy Relic spell damage', () => {
    // PoB1 CalcTools + RelicTriggeredNova at monster levels 70 and 90.
    const low = poe1MonsterSpellDamage(70, 1.1052000522614, 0.057900000363588);
    const high = poe1MonsterSpellDamage(90, 1.1052000522614, 0.057900000363588);
    expect(Math.round(low * 0.8)).toBe(1235);
    expect(Math.round(high * 0.8)).toBe(4762);
    expect(Math.round(high * 1.2)).toBe(7143);
  });

  it('resolves a Frostbearer spell independently of the Raise Spectre union of skills', () => {
    const selected = gem('Metadata/Monsters/LeagueCrucible/Cold/Pyromaniac');
    const profile = resolvePoe1SelectedMinion(selected, 29, { minionLevel: 84 }, new ModDB())!;
    expect(profile.profile.elementalDamage?.Cold).toEqual([3652, 5478]);
    expect(profile.profile.isSpell).toBe(true);
    const types = poe1SelectedMinionSkillTypes(selected)!;
    expect(types).toContain('Multicastable');
    expect(types).not.toContain('Trapped');
    expect(types).not.toContain('Triggered');
  });

  it('includes all ten arrows in the selected Hydra Barrage', () => {
    const selected = resolvePoe1SelectedMinion(
      gem('Metadata/Monsters/LeagueAzmeri/SpecialCorpses/Hydra/HydraHigh_', 2),
      28, { minionLevel: 82 }, new ModDB(),
    )!;
    expect(selected.dpsMultiplier).toBe(10);
    expect(selected.cooldown).toBe(3);
    expect(selected.profile.conversions).toEqual({ PhysicalToCold: 50 });
    expect(selected.profile.damageEffectivenessPct).toBe(62.5);
  });

  it('uses the Agony Crawler monster weapon and its inherent chaos conversion', () => {
    const selected = resolvePoe1SelectedMinion(gem('HeraldOfAgonySpiderPlated'), 30, undefined, new ModDB())!;
    expect(selected.profile.physicalMin).toBe(1488);
    expect(selected.profile.physicalMax).toBe(2231);
    expect(selected.profile.conversions?.PhysicalToChaos).toBe(40);
  });

  it('uses minion maximum life and minion-only life modifiers for Instability', () => {
    const db = new ModDB();
    db.addMods([mod('Instability', 'FLAG', true),
      { ...mod('Life', 'INC', 100), keywordFlags: KeywordFlag.Minion }]);
    const selected = resolvePoe1SelectedMinion(gem('SummonedStoneGolem', 5), 27, undefined, db)!;
    // Lv84 monster ally life 3074 * Stone Golem life 7.25 = floor(22286.5).
    expect(selected.profile.elementalDamage?.Fire).toEqual([14708, 14708]);
    expect(selected.profile.critChance).toBe(0);
    expect(selected.profile.modFlags! & (ModFlag.Spell | ModFlag.Attack)).toBe(0);
  });

  it('caps a player-level minion at the skill maximum level', () => {
    const db = new ModDB();
    db.addMod(mod('Instability', 'FLAG', true));
    const selected = gem('GuardianRelicAll', 5);
    const low = resolvePoe1SelectedMinion(selected, 20, { minionLevelIsPlayerLevel: true }, db, 70)!;
    const high = resolvePoe1SelectedMinion(selected, 20, { minionLevelIsPlayerLevel: true }, db, 100)!;
    expect(high.profile.elementalDamage!.Fire![0]).toBeGreaterThan(low.profile.elementalDamage!.Fire![0]);
    expect(resolvePoe1SelectedMinion(selected, 20, { minionLevelIsPlayerLevel: true }, db, 85)!.profile)
      .toEqual(high.profile);
  });

  it('averages minion repeat damage and preserves PoE 2 behavior', () => {
    const run = (game: 'poe1' | 'poe2') => {
      const db = new ModDB();
      db.addMods([mod('RepeatCount', 'BASE', 2), mod('RepeatOneDamage', 'MORE', 22), mod('RepeatTwoDamage', 'MORE', 44)]);
      return offence(db, undefined, game).perMinion.averageHit;
    };
    expect(run('poe1')).toBeCloseTo(122, 2);
    expect(run('poe2')).toBeCloseTo(100, 2);
  });

  it('caps a selected minion skill at its recovered cooldown', () => {
    const db = new ModDB();
    db.addMod(mod('CooldownRecovery', 'INC', 20));
    const out = computeMinionGroupOffence({ game: 'poe1', minionDb: db, enemyDb: new ModDB(),
      minionBase: { ...plainMinion, attacksPerSecond: 4 }, skillData: { minionCooldown: 3, minionDpsMultiplier: 10 } });
    expect(out.perMinion.speed).toBe(0.4);
    expect(out.perMinion.hitDps).toBe(400);
  });

  it('uses enemy critical vulnerability for PoE 1 minions', () => {
    const enemy = new ModDB();
    enemy.addMod(mod('SelfCritChance', 'INC', 100));
    const out = computeMinionGroupOffence({ game: 'poe1', minionDb: new ModDB(), enemyDb: enemy,
      minionBase: { ...plainMinion, critChance: 5 } });
    expect(out.perMinion.critChance).toBe(10);
  });

  it('honors Foulborn red sockets when resolving Empower and active gem levels', () => {
    const item = `<Item id="1"><![CDATA[Rarity: UNIQUE
Foulborn Dialla's Malefaction
Sage's Robe
Sockets: R-B
Implicits: 0
Gems Socketed in Red Sockets have +2 to Level
Gems Socketed in Green Sockets have +30% to Quality
+1 to Level of Socketed Gems
]]></Item><ItemSet id="1"><Slot name="Body Armour" itemId="1"/></ItemSet>`;
    const build = buildXml(xmlGem('Empower', 3) + xmlGem('Summon Holy Relic of Conviction'), item);
    expect(calculateBuild(build).offence.mainSkillLevel).toBe(26);
  });

  it('quantizes Cast when Stunned to the 0.132 second server cooldown', () => {
    const out = calculateBuild(buildXml(xmlGem('Arc') + xmlGem('Cast when Stunned'))).offence;
    expect(out.triggerRate).toBe(7.58);
    expect(out.speed).toBe(7.58);
  });

  it('uses the resolved parent weapon critical chance for minion attacks', () => {
    const item = `<Item id="1"><![CDATA[Rarity: UNIQUE
Synthetic Teaching
Karui Sceptre
Critical Strike Chance: 10%
Implicits: 0
Minions' Base Attack Critical Strike Chance is equal to the Critical Strike Chance of your Main Hand Weapon
]]></Item><ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>`;
    const out = calculateBuild(buildXml(xmlGem('Summon Raging Spirit'), item)).offence;
    expect(out.critChance).toBe(10);
  });

  it('applies the linked Snipe damage bonus once and caps excessive configured stages', () => {
    const run = (enabled: boolean) => {
      const build = buildXml(`<Gem nameSpec="Snipe" skillId="Snipe" level="20" quality="0" enabled="${enabled}"/>` + xmlGem('Burning Arrow of Vigour'), '',
        '<Input name="configSnipeStages" number="99"/>');
      build.skills[0]!.mainActiveSkillIndex = 2;
      return calculateBuild(build).offence;
    };
    const base = run(false);
    const sniped = run(true);
    expect(sniped.averageHit / base.averageHit).toBeCloseTo((1 + 6 * 1.08) * 0.6, 2);
    expect(sniped.triggerRate).toBeGreaterThan(0);
    expect(sniped.speed).toBeLessThan(base.speed);
  });
});

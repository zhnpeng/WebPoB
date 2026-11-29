import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type GemInstance, type Mod } from '@webpob/core';
import { xmlToBuild } from '@webpob/codec';
import { hydrateCompactTree, registerBaseItems, registerGemsData, registerTreeData } from '@webpob/data';
import { calculateBuild } from './engine.js';
import { ModDB } from './modDb.js';
import { parseModLine } from './modParser.js';
import { computeMinionGroupOffence, splitModDBIntoActorBuses } from './skillActorRuntime.js';
import { poe1MonsterSpellDamage, poe1SelectedMinionSkillTypes, resolvePoe1SelectedMinion } from './poe1MinionRuntime.js';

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

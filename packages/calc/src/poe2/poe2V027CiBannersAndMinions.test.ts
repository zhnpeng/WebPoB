import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ModFlag, type Build, type GemInstance } from '@webpob/core';
import {
  createEmptyBuild, getGemById, hydrateCompactTree, registerGemsData, registerTreeData,
} from '@webpob/data';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { runCalcSetup } from '../calcSetup.js';
import { runCalcDefence } from '../calcDefence.js';
import { calculateBuild } from '../engine.js';
import { ModDB } from '../modDb.js';
import { parseModLines } from '../modParser.js';
import { evaluateAurasAndWatchersEye } from '../reservationRuntime.js';
import { computeMinionGroupOffence } from '../minionOffenceEngine.js';
import { evaluateSpiritReservations } from './spiritReservation.js';

function data(name: string) {
  return JSON.parse(readFileSync(new URL('../../../../apps/web/public/data/poe2-' + name + '.json', import.meta.url), 'utf8'));
}
registerTreeData(hydrateCompactTree(data('tree-1_0')));
registerGemsData('poe2', data('gems'));

function gem(gemId: string): GemInstance {
  return { gemId, instanceId: gemId, enabled: true, level: 20, quality: 0 };
}
function build(...skills: string[]): Build {
  const b = createEmptyBuild('poe2');
  b.classId = 'Warrior';
  b.tree.treeVersion = '1_0';
  b.skills = skills.map(id => ({ id, label: '', enabled: true, gems: [gem(id)] }));
  b.mainSkillGroupId = skills[0]!;
  return b;
}

describe('PoB2 v0.27 life reservation and Pain Attunement', () => {
  it('reserves CI life without granting Low Life or the recent-hit buff', () => {
    const b = build('poe2_spark');
    b.config.customMods = 'Chaos Inoculation\nReserves 25% of Life\nPain Attunement';
    b.config.conditionLowLife = true;
    b.config.rawInputs = { conditionBeenHitRecently: true };
    const setup = runCalcSetup(b);
    expect(runCalcDefence(b, setup).defence).toMatchObject({ life: 1, lifeReserved: 1, lifeUnreserved: 0 });
    expect(setup.db.getEvalContext().conditions.LowLife).toBe(false);
    expect(setup.db.more('Damage')).toBe(1);
  });

  it.each([[false, false], [true, false], [false, true], [true, true]])(
    'requires Low Life (%s) and recently hit (%s) when trigger state is omitted', (low, hit) => {
      for (const tree of [false, true]) {
        const b = build('poe2_spark');
        if (tree) b.tree.allocatedNodeIds = [55048];
        b.config.customMods = (tree ? '' : 'Pain Attunement\n') + 'Hits against you have 20% reduced Critical Damage Bonus';
        b.config.conditionLowLife = low;
        b.config.rawInputs = { conditionBeenHitRecently: hit, enemyCritChance: 100, enemyCritDamage: 100 };
        const setup = runCalcSetup(b);
        runCalcDefence(b, setup);
        expect(setup.db.more('Damage')).toBe(low && hit ? 1.2 : 1);
        expect(setup.db.getEvalContext().stats.EnemyCritEffect).toBe(2.2);
      }
    });
});

describe('PoB2 v0.27 damage restrictions', () => {
  it('blocks only DoT or all damage and includes the restricting source', () => {
    const b = build('poe2_fireball');
    b.config.customMods = '100% chance to Ignite';
    const base = calculateBuild(b).offence;
    expect(base.hitDps).toBeGreaterThan(0);
    expect(base.igniteDps).toBeGreaterThan(0);
    b.config.customMods += '\nYou cannot deal Damage over Time';
    const dot = calculateBuild(b);
    expect(dot.offence.hitDps).toBe(base.hitDps);
    expect(dot.offence.igniteDps).toBe(0);
    expect(dot.breakdowns.find(row => row.label === 'Cannot Deal Damage over Time')?.sources[0]?.source).toBe('Custom Modifiers');
    b.config.customMods = '100% chance to Ignite\nYou cannot deal Damage';
    const all = calculateBuild(b);
    expect(all.offence.totalDps).toBe(0);
    expect(all.breakdowns.find(row => row.label === 'Cannot Deal Damage')?.sources[0]?.source).toBe('Custom Modifiers');
  });

  it('attributes each active item or keystone restriction independently', () => {
    const b = build('poe2_fireball');
    b.config.importedPartyMods = ['Item: Test Ring', 'Tree: Avatar of Fire', 'Inactive'].map(source => ({
      name: 'DealNoPhysical', type: 'FLAG', source, flags: 0, keywordFlags: 0, value: true,
      ...(source === 'Inactive' ? { tags: [{ type: 'Condition' as const, var: 'NeverActive' }] } : {}),
    }));
    const row = calculateBuild(b).breakdowns.find(r => r.label === 'Cannot Deal Physical Damage');
    expect(row?.sources.map(s => s.source)).toEqual(['Item: Test Ring', 'Tree: Avatar of Fire']);
  });

  it('uses First Slam for melee hit bonuses up to 2 metres and attributes the wrapper restriction', () => {
    const b = build('poe2_rollingslam');
    b.items.main = { id: 'main', name: 'Club', baseName: 'Wooden Club', slotType: 'Weapon 1', rarity: 'NORMAL',
      quality: 0, implicits: [], explicits: [], weaponStats: { weaponType: 'Mace', twoHanded: false,
        physicalMin: 100, physicalMax: 100, attacksPerSecond: 1.2, critChance: 0 } };
    b.equipped['Weapon 1'] = 'main';
    const slam = b.skills[0]!.gems[0]!;
    slam.statSetIndex = 1;
    const wrapper = calculateBuild(b);
    expect(wrapper.offence.hitDps).toBe(0);
    expect(wrapper.breakdowns.find(row => row.label === 'Cannot Deal Damage')?.sources[0]?.source).toContain('Rolling Slam');
    slam.statSetIndex = 2;
    b.config.rawInputs = { enemyDistance: 20 };
    const base = calculateBuild(b).offence.averageHit;
    expect(base).toBeGreaterThan(0);
    b.tree.allocatedNodeIds = [57379, 8800];
    const meleeHit = ModFlag.Attack | ModFlag.Melee | ModFlag.Hit;
    const close = runCalcSetup(b).db.sum('INC', 'Damage', meleeHit);
    expect(calculateBuild(b).offence.averageHit).toBeGreaterThan(base);
    b.config.rawInputs.enemyDistance = 21;
    expect(close - runCalcSetup(b).db.sum('INC', 'Damage', meleeHit)).toBe(55);
    expect(calculateBuild(b).offence.averageHit).toBe(base);
  });
});

const banners = [
  'Banners also grant +25% to all Elemental Resistances for affected targets',
  'Banners also grant 2% of Life Regenerated per second to affected targets',
];
function bannerEffects(planted: boolean) {
  const b = build('poe2_warbanner', 'poe2_dreadbanner');
  b.config.rawInputs = { bannerPlanted: planted };
  const playerDb = new ModDB();
  playerDb.addMods(parseModLines(banners, 'Equipment', { game: 'poe2' }));
  return evaluateAurasAndWatchersEye({ build: b, playerDb });
}
function minion(minionDb: ModDB, instance: GemInstance) {
  return computeMinionGroupOffence({
    game: 'poe2', gemInst: instance, minionDb, enemyDb: new ModDB(),
    minionBase: getGemById('poe2', 'poe2_skeletalwarrior')!.minionBase!,
  });
}

describe('PoB2 v0.27 banners and minions', () => {
  it.each([false, true])('propagates War, Dread and both extra effects with planting %s', planted => {
    const effects = bannerEffects(planted);
    const party = new ModDB();
    party.addMods(effects.auras.flatMap(aura => aura.partyMods ?? []));
    for (const actor of [effects.playerDb, effects.minionDb, party]) {
      expect(actor.more('Damage', ModFlag.Attack)).toBe(planted ? 1.25 : 1);
      expect(actor.sum('INC', 'Accuracy')).toBe(planted ? 50 : 0);
      expect(actor.sum('INC', 'Speed', ModFlag.Attack)).toBe(planted ? 25 : 0);
      expect(actor.sum('INC', 'Speed', ModFlag.Spell)).toBe(0);
      expect(actor.more('AilmentThreshold')).toBe(planted ? 1.6 : 1);
      for (const element of ['Fire', 'Cold', 'Lightning']) {
        expect(actor.sum('BASE', element + 'ResistMax')).toBe(planted ? 4 : 0);
        expect(actor.sum('BASE', element + 'Resist')).toBe(planted ? 50 : 0);
      }
      expect(actor.sum('BASE', 'LifeRegenPercent')).toBe(planted ? 4 : 0);
    }
  });

  it('excludes Artillery Squad from Presence and aura effects without affecting normal minions', () => {
    const db = bannerEffects(true).minionDb;
    db.addMod({ name: 'Damage', type: 'INC', value: 50, flags: 0, keywordFlags: 0, source: 'Presence: Ally' });
    const hidden = gem('poe2_supportingfire');
    expect(minion(db, hidden).total.hitDps).toBe(minion(new ModDB(), hidden).total.hitDps);
    const normal = gem('poe2_skeletalwarrior');
    expect(minion(db, normal).total.hitDps).toBeGreaterThan(minion(new ModDB(), normal).total.hitDps);
  });

  it('grants Unholy Might to the player and commanded minion only while commanding', () => {
    const b = build('poe2_skeletalsniper');
    const active = b.skills[0]!.gems[0]!;
    b.skills[0]!.gems.push(gem('poe2_kurgalsleashsupport'));
    const run = (commandActive: boolean) => {
      b.config.rawInputs = { commandActive };
      const setup = runCalcSetup(b);
      runCalcDefence(b, setup);
      expect(setup.db.sum('BASE', 'DamageGainAsChaos')).toBe(commandActive ? 30 : 0);
      return minion(setup.auraMinionDb, active).total.hitDps;
    };
    const baseline = run(false);
    expect(run(true)).toBeGreaterThan(baseline);
    b.skills[0]!.gems[1]!.enabled = false;
    b.config.rawInputs = { commandActive: true };
    const setup = runCalcSetup(b);
    runCalcDefence(b, setup);
    expect(setup.db.sum('BASE', 'DamageGainAsChaos')).toBe(0);
    expect(minion(setup.auraMinionDb, active).total.hitDps).toBe(baseline);
  });

  it.each([undefined, 1, 2])('uses the Rattling Sceptre free army with count %s', count => {
    const b = build('poe2_skeletalwarrior');
    const active = b.skills[0]!.gems[0]!;
    active.fromItem = true;
    active.count = count;
    active.level = 10;
    b.items.sceptre = { id: 'sceptre', name: 'Rattling Sceptre', baseName: 'Rattling Sceptre',
      slotType: 'Weapon 1', rarity: 'NORMAL', quality: 0, implicits: ['Grants Skill: Level 10 Skeletal Warrior Minion'], explicits: [] };
    b.equipped['Weapon 1'] = 'sceptre';
    b.skills[0]!.slot = 'Weapon 1';
    b.skills[0]!.source = 'Item:sceptre';
    expect(evaluateSpiritReservations(b, new ModDB(), 100).entries[0])
      .toMatchObject({ count: count ?? 2, freeCount: 2, reserved: 0, activeInWeaponSet: true });
    expect(minion(new ModDB(), active).activeCount).toBe(count ?? 2);
  });

  it('preserves explicit Rattling Sceptre groupCount (1/1, 2/1, 3/1) across XML import/export while absent count defaults to 2 (#2941)', () => {
    const makeXml = (groupAttrs: string, gemCountAttr = '') => `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec title="Witch" treeVersion="1_0" classId="3" classInternalId="3" ascendClassId="0" nodes="54447,46213"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" slot="Weapon 1" source="Item:1:Rattling Sceptre" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true"${groupAttrs} label="Skeletal Warrior">
        <Gem gemId="Metadata/Items/Gems/SkillGemSkeletalWarrior" skillId="SummonSkeletalWarriorsPlayer" nameSpec="Skeletal Warrior" level="10" quality="0" enabled="true" fromItem="true"${gemCountAttr}/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: NORMAL
Rattling Sceptre
Implicits: 1
Grants Skill: Level 10 Skeletal Warrior Minion
    </Item>
    <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
</PathOfBuilding2>`;

    // Absent count defaults to 2 free Skeletal Warriors.
    const defaultBuild = xmlToBuild(makeXml(''));
    expect(defaultBuild.skills[0]!.gems[0]!.count).toBeUndefined();
    expect(evaluateSpiritReservations(defaultBuild, new ModDB(), 100).entries[0]).toMatchObject({ count: 2, freeCount: 2, reserved: 0 });

    // Upstream SkillsTab saves groupCount="1"/"2"/"3" alongside default gem count="1":
    // explicit groupCount MUST take precedence over default gem count="1" across round trips.
    for (const expectedCount of [1, 2, 3] as const) {
      const imported = xmlToBuild(makeXml(` groupCount="${expectedCount}"`, ' count="1"'));
      expect(imported.skills[0]!.gems[0]!.count).toBe(expectedCount);
      expect(evaluateSpiritReservations(imported, new ModDB(), 200).entries[0]).toMatchObject({
        count: expectedCount,
        freeCount: 2,
      });
      const exportedXml = buildToPobXml(imported);
      expect(exportedXml).toContain(`groupCount="${expectedCount}"`);
      const roundTripped = xmlToBuild(exportedXml);
      expect(roundTripped.skills[0]!.gems[0]!.count).toBe(expectedCount);
      expect(evaluateSpiritReservations(roundTripped, new ModDB(), 200).entries[0]).toMatchObject({
        count: expectedCount,
        freeCount: 2,
      });
    }
  });

  it('activates Kurgal’s Leash Unholy Might on ordinary upstream XML with empty ConfigSet while honoring commandActive=false (#2888)', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Sorceress" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec title="Sorceress" treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447,46213,14354,55625"/></Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true" label="Skeletal Sniper">
        <Gem gemId="Metadata/Items/Gems/SkillGemSkeletalSniper" skillId="SkeletalSniperPlayer" nameSpec="Skeletal Sniper" level="10" quality="0" enabled="true"/>
        <Gem gemId="Metadata/Items/Gems/SupportGemKurgalsLeash" skillId="SupportKurgalsLeashPlayer" nameSpec="Kurgal's Leash" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
</PathOfBuilding2>`;
    const parsed = xmlToBuild(xml);
    const setupDefault = runCalcSetup(parsed);
    runCalcDefence(parsed, setupDefault);
    expect(setupDefault.db.sum('BASE', 'DamageGainAsChaos')).toBe(30);
    const defaultMinionDps = minion(setupDefault.auraMinionDb, parsed.skills[0]!.gems[0]!).total.hitDps;
    expect(defaultMinionDps).toBeGreaterThan(20);

    // Explicit commandActive=false disables Kurgal's Leash.
    const disabled = { ...parsed, config: { ...parsed.config, rawInputs: { commandActive: false } } };
    const setupDisabled = runCalcSetup(disabled);
    runCalcDefence(disabled, setupDisabled);
    expect(setupDisabled.db.sum('BASE', 'DamageGainAsChaos')).toBe(0);
    expect(minion(setupDisabled.auraMinionDb, disabled.skills[0]!.gems[0]!).total.hitDps).toBeLessThan(defaultMinionDps);
  });

  it('forwards imported PoE 2 Party (Aura) banner modifiers to ordinary minions while excluding Artillery Squad (#2807)', () => {
    const b = build('poe2_skeletalwarrior');
    b.config.importedPartyMods = [
      { name: 'FireResist', type: 'BASE', value: 25, flags: 0, keywordFlags: 0, source: 'Party (Aura): War Banner' },
      { name: 'Speed', type: 'INC', value: 25, flags: ModFlag.Attack, keywordFlags: 0, source: 'Party (Aura): War Banner' },
    ];
    const baselineSetup = runCalcSetup(build('poe2_skeletalwarrior'));
    const setup = runCalcSetup(b);
    expect(setup.db.sum('BASE', 'FireResist') - baselineSetup.db.sum('BASE', 'FireResist')).toBe(25);
    expect(setup.auraMinionDb.sum('BASE', 'FireResist')).toBe(25);
    const normal = gem('poe2_skeletalwarrior');
    const hidden = gem('poe2_supportingfire');
    expect(minion(setup.auraMinionDb, normal).total.hitDps).toBeGreaterThan(minion(new ModDB(), normal).total.hitDps);
    expect(minion(setup.auraMinionDb, hidden).total.hitDps).toBe(minion(new ModDB(), hidden).total.hitDps);
  });
});

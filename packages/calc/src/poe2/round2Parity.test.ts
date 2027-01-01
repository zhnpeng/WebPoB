import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { xmlToBuild } from '@webpob/codec';
import { ModFlag } from '@webpob/core';
import { calculateBuild, ModDB, poe2PassiveMods, runCalcSetup } from '../index.js';
import { registerOracleData, snapshots } from '../oracleTestFixtures.js';

beforeAll(registerOracleData);

// Keep using the same 1.0 inputs as contracts move into the strict snapshots.
const ledger = JSON.parse(readFileSync(new URL('../../../../fixtures/oracle/poe2-0_5-contracts.json', import.meta.url), 'utf8')) as {
  contracts: { id: string; current?: { xml: string } }[];
};
function current(id: string) {
  const xml = ledger.contracts.find(row => row.id === id)?.current?.xml ??
    snapshots.find(row => row.id === id && row.xml.includes('treeVersion="1_0"'))?.xml;
  if (!xml) throw new Error(`Missing 1.0 control for ${id}`);
  return xml;
}

function skill(effect: string, weapon?: string, off?: string, body?: string) {
  const items = [weapon, off, body];
  return xmlToBuild(`<PathOfBuilding2>
    <Build level="90" className="Sorceress" ascendClassName="None" targetVersion="0_1" mainSocketGroup="1"/>
    <Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="0" nodes="54447"/></Tree>
    <Skills><Skill enabled="true" mainActiveSkill="1">
      <Gem skillId="${effect}Player" level="20" quality="0" enabled="true"/>
    </Skill></Skills>
    <Items activeItemSet="1">${items.map((item, i) => item ?
      `<Item id="${i+1}">Rarity: NORMAL\n${item}\n</Item>` : '').join('')}
      <ItemSet id="1">${items.map((item, i) => item ?
        `<Slot name="${['Weapon 1','Weapon 2','Body Armour'][i]}" itemId="${i+1}"/>` : '').join('')}</ItemSet>
    </Items><Config/>
  </PathOfBuilding2>`);
}

describe('1.0 native hits at 1c42e596', () => {
  it.each([
    ['poe2_asc_gemling_essence_of_virtue_virtuous_barrier', 8.75],
    ['poe2_asc_smith_of_kitava_masterwork_forged_coal', 8.63],
    ['poe2_p95_warrior_warcry_cooldown_recovery', 12.46],
    ['poe2_p95_warrior_cooldown_warcry', 2.65],
    ['poe2_p95_warrior_legacy_ballista', 2.33],
    ['poe2_p95_warrior_lucky_low_life', 14.08],
  ] as const)('rounds each converted range before mitigation and luck for %s', (id, expected) => {
    const result = calculateBuild(xmlToBuild(current(id))).offence;
    expect(result.totalDps).toBe(expected);
    if (id.endsWith('lucky_low_life')) expect(result.hitDps).toBe(17.51);
  });

  it('requires an enabled secondary mark and counts eight distinct hyenas only once', () => {
    const xml = current('poe2_p95_warrior_predators_mark_companion');
    const dps = (input: string) => calculateBuild(xmlToBuild(input)).offence.totalDps;
    expect(dps(xml)).toBe(16.01);
    const withoutSwitches = xmlToBuild(xml);
    const pounce = withoutSwitches.skills[1]!.gems[0]!;
    delete pounce.enableGlobalSlots;
    delete pounce.enableGlobal2;
    expect(calculateBuild(withoutSwitches).offence.totalDps).toBe(12.91);
    for (const attr of ['', 'enableGlobal2="false"']) {
      expect(dps(xml.replace(/(WolfPouncePlayer[^>]*?)enableGlobal2="true"/, '$1' + attr))).toBe(12.91);
    }
    expect(dps(xml.replace(/(HyenaCacklePlayer[^>]*?)enabled="true"/, '$1enabled="false"'))).toBe(12.91);
  });

  it('uses the final uncapped hit chance once and only above 100%', () => {
    const xml = current('poe2_asc_amazon_critical_strike_accuracy');
    const attack = (input: string) => calculateBuild(xmlToBuild(input)).offence;
    expect(attack(xml)).toMatchObject({ hitChance: 100, critChance: 5.75, totalDps: 78.06 });
    expect(attack(xml.replace('+350', '+50'))).toMatchObject({ hitChance: 98, critChance: 4.9 });
    expect(attack(xml.replace('9294,', ''))).toMatchObject({ hitChance: 100, critChance: 5 });
  });

  it('combines ignite stacks symmetrically and preserves the single hand calculation', () => {
    const xml = current('poe2_warrior_bringer_of_rain_dual_2h_mace');
    for (const input of [xml, xml.replace(/Weapon ([12])/g, (_, n) => 'Weapon ' + (3 - Number(n)))]) {
      const hit = calculateBuild(xmlToBuild(input)).offence;
      expect(hit.igniteDps).toBe(3.3);
      expect(hit.totalDps).toBeCloseTo(221.13482, 1);
    }
    expect(calculateBuild(xmlToBuild(xml.replace(/<Slot name="Weapon 2"[^>]+>/, ''))).offence.igniteDps).toBe(1.82);
  });
});

describe('1.0 passive scope', () => {
  it.each([[13895, ModFlag.Spear], [61112, ModFlag.Spear], [42914, ModFlag.Flail]] as const)(
    'restricts every stat on %i to the appropriate weapon', (id, flag) => {
      const mods = poe2PassiveMods(id, 'Tree: weapon', '1_0');
      expect(mods).toHaveLength(2);
      for (const mod of mods) expect(mod.flags).toBe(flag | (mod.name === 'Speed' ? ModFlag.Attack : 0));
      const db = new ModDB();
      db.addMods(mods);
      expect(db.sum('INC', 'Damage', ModFlag.Attack | flag)).toBe(id === 42914 ? 15 : 25);
      expect(db.sum('INC', 'Damage', ModFlag.Attack | ModFlag.Mace)).toBe(0);
    });

  it('only grants Arcane Surge after eight seconds and a return to human form', () => {
    const b = skill('Spark');
    b.classId = 'Druid';
    b.tree.allocatedNodeIds = [61525, 50084, 45923, 52319, 48305, 37629, 55933, 32194, 28002, 20499, 2336, 63402, 29881];
    for (const [changed, seconds, active] of [[false, 8, false], [true, 7, false], [true, 8, true]] as const) {
      b.config.rawInputs = { conditionShapeshiftToHuman: changed, multiplierSecondsShapeshifted: seconds };
      expect(runCalcSetup(b).db.flag('Condition:ArcaneSurge')).toBe(active);
    }
  });

  it.each([27096, 62609])('does not apply attack or spell-totem cast speed to melee totem placement for %i', id => {
    const b = skill('ShockwaveTotem', 'Wooden Club');
    b.classId = id === 27096 ? 'Druid' : 'Warrior';
    b.tree.allocatedNodeIds = id === 27096
      ? [61525, 42761, 11335, 5571, 50084, 45923, 52319, 48305, 37629, 55933, 32194, 28002, 49938, 30494, 11741, 39131, 47931, 63170, 65192, 33423, id]
      : [47175, 3936, 13397, 1207, 38323, 22928, 27373, 16725, 54811, 57703, 16845, 22975, 27439, 8600, 31650, 16051, id];
    expect(calculateBuild(b).offence.speed).toBe(1.67);
  });

  it.each([[2575, 1.8], [37523, 2.17]] as const)('preserves generic cast and totem skill speed on totem placement for %i', (id, expectedSpeed) => {
    const b = skill('ShockwaveTotem', 'Wooden Club');
    b.classId = id === 2575 ? 'Warrior' : 'Mercenary';
    if (id === 37523) b.ascendancyId = 'Tactician';
    b.tree.allocatedNodeIds = id === 2575
      ? [47175, 3936, 13397, 1207, 38323, 6015, 35426, 48631, 22616, 14654, 58295, 1170, 53785, 23307, 56757, 11292, id]
      : [50986, 36252, 12054, id];
    expect(calculateBuild(b).offence.speed).toBe(expectedSpeed);
  });
});

describe('1.0 grants, activation and equipment', () => {
  it.each(['CracklingPalm', 'GelidPalm', 'ApocalypseFire', 'ApocalypseLightning', 'ElementalStorm'])(
    'has no self-cast clock for %s', id => {
      const result = calculateBuild(skill(id, id.endsWith('Palm') ? undefined : 'Giant Maul')).offence;
      expect(result.mainSkillName.en).not.toBe('No Active Skill');
      expect(result.speed).toBe(0);
    });

  it('separates creating bells from their triggered attack', () => {
    const use = (id: string) => calculateBuild(skill(id, 'Gothic Sword')).offence;
    expect(use('HollowFocus')).toMatchObject({ speed: 0.48, averageHit: 0 });
    expect(use('MetaHollowForm').averageHit).toBe(0);
    expect(use('HollowResonance').triggerRate).toBeCloseTo(0.0725, 4);
  });

  it('allows a lone sword and a dagger with buckler for their respective attacks', () => {
    expect(calculateBuild(skill('Cyclone', 'Gothic Sword')).offence.hitDps).toBeGreaterThan(0);
    expect(calculateBuild(skill('Duplicity', 'Winged Dagger', 'Runemastered Array Buckler')).offence.hitDps).toBeGreaterThan(0);
  });

  it.each([
    ['Heroic Armour', ['Herald of Ash', 'Herald of Ice', 'Herald of Thunder'], 90],
    ['Assassin Garb', ['Withering Presence'], 30],
    ['Volant Quiver', ['Archmage', 'Mana Tempest'], 100],
  ] as const)('reserves unmounted item grants on %s', (base, grants, reserved) => {
    const item = [base, 'Implicits: ' + grants.length, ...grants.map(name => 'Grants Skill: Level 10 ' + name)].join('\n');
    const b = base === 'Volant Quiver' ? skill('LightningArrow', 'Heavy Bow', item) : skill('Spark', 'Giant Maul', undefined, item);
    expect(calculateBuild(b).defence.spiritReserved).toBe(reserved);
  });

  it('overrides energy shield from Strength and converts armour into evasion', () => {
    const b = skill('Spark', undefined, undefined, 'Knight Armour\nImplicits: 0');
    const control = calculateBuild(b).defence;
    expect(control.armour).toBeGreaterThan(0);
    b.config.customMods = 'Your maximum Energy Shield is equal to 250% of your Strength\nConvert All Armour to Evasion Rating';
    const d = calculateBuild(b).defence;
    expect(d.armour).toBe(0);
    expect(d.evasion).toBeGreaterThan(control.evasion);
    expect(d.energyShield).toBe(Math.round(d.str * 2.5));
  });
});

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

describe('1.0 primary and triggered effects at 1c42e596', () => {
  it.each([
    ['RollingSlam', 'Giant Maul'], ['BitterDead', 'Giant Maul'], ['FrostflameNova', 'Giant Maul'],
    ['VolatileDead', 'Giant Maul'], ['FungalTerrain', 'Giant Maul'], ['ChayulasGrasp', 'Giant Maul'],
    ['CracklingPalm', undefined], ['GelidPalm', undefined],
  ] as const)('waits for explicit selection of the damaging part of %s', (effect, weapon) => {
    const b = skill(effect, weapon);
    b.config.enemyEvasion = 0;
    const primary = calculateBuild(b).offence;
    expect(primary.averageHit).toBe(0);
    b.skills[0]!.gems[0]!.statSetIndex = 2;
    const secondary = calculateBuild(b).offence;
    expect(secondary.averageHit).toBeGreaterThan(0);
    if (effect.endsWith('Palm')) {
      expect(primary.critChance).toBe(5);
      expect(secondary.critChance).toBe(15);
    }
  });

  it.each(['BloodhoundsMark', 'CurseOfRepulsion', 'SummonMistRaven', 'ShadowIllusion',
    'FrostflameReservation', 'HonourboundBladeEmpowerment', 'SummonSpiralingConspiracy',
    'ToxicDomain', 'Nightmare', 'MutewindTempest'])(
    'keeps %s independent of the equipped weapon', effect => {
      const out = calculateBuild(skill(effect, 'Giant Maul')).offence;
      expect(out).toMatchObject({ averageHit: 0, critChance: 0, hitDps: 0 });
      expect(out.totalDps).toBe(effect === 'SummonSpiralingConspiracy' ? 815.82 : 0);
    });

  it.each(['HeartOfIce', 'VividStampede', 'Radiance', 'EternalScreams', 'Flamewalker'])(
    'keeps the single event or damage over time on %s without a trigger clock', effect => {
      const out = calculateBuild(skill(effect, 'Giant Maul')).offence;
      expect(out.speed).toBe(0);
      expect(out.totalDps).toBeGreaterThan(0);
    });

  it.each([
    ['ElementalExpressionTriggered', 32.90], ['BrinerotConduit', 1.92],
  ] as const)('uses the selected trigger rate and damage profile for %s', (effect, hitDps) => {
    const b = skill(effect, 'Gothic Sword');
    b.config.customMods = '+400 to all Attributes';
    expect(calculateBuild(b).offence.hitDps).toBe(0);
    b.skills[0]!.gems[0]!.statSetIndex = 2;
    expect(calculateBuild(b).offence.hitDps).toBe(hitDps);
  });

  it('uses the server tick cap and the unsourced critical event rate', () => {
    expect(calculateBuild(skill('BlazingGlare')).offence.speed).toBe(0.98);
    expect(calculateBuild(skill('UniqueBreachLightningBolt')).offence.speed).toBe(0.05);
  });

  it('rounds modified spell endpoints for 1.0 only', () => {
    const b = skill('Spark');
    b.config.customMods = '13% increased Spell Damage';
    const lightning = () => calculateBuild(b).offence.damageByType.Lightning;
    const current = lightning();
    b.tree.treeVersion = '0_5';
    const legacy = lightning();
    expect(current).toMatchObject({ min: 6, max: 122, average: 64 });
    expect(legacy.average).toBe(64.13);
  });

  it.each([
    ['Earthquake', 'Giant Maul', 'poe2_fistofkalguursupport', 'conditionRunicallyBoosted'],
    ['Melee1HMace', 'Flanged Mace', 'poe2_silashungersupport', 'conditionVampiricallyBoosted'],
    ['Melee1HMace', 'Flanged Mace', 'poe2_vampirismsupport', 'conditionVampiricallyBoosted'],
    ['GatheringStorm', 'Bladed Quarterstaff', 'poe2_windowofopportunitysupport', 'conditionPerfectTiming'],
    ['GatheringStorm', 'Bladed Quarterstaff', 'poe2_windowofopportunitysupporttwo', 'conditionPerfectTiming'],
  ] as const)('requires a boosted or timed hit for %s with %s and %s', (effect, weapon, gemId, condition) => {
    const b = skill(effect, weapon);
    const hit = () => calculateBuild(b).offence.averageHit;
    const plain = hit();
    b.skills[0]!.gems.push({ instanceId: 'support', gemId, enabled: true, level: 1, quality: 0 });
    expect(hit()).toBe(plain);
    b.config.rawInputs = { [condition]: true };
    expect(hit()).toBeGreaterThan(plain);
  });

  it.each([
    ['Bonestorm', 'Giant Maul', 'poe2_cracklingbarriersupport'],
    ['LightningArrow', 'Heavy Bow', 'poe2_gambleshotsupport'],
    ['RapidShotAmmo', 'Esoteric Crossbow', 'poe2_combatreloadsupport'],
  ] as const)('keeps ordinary %s hits independent of secondary support mechanics', (effect, weapon, gemId) => {
    const b = skill(effect, weapon);
    const plain = calculateBuild(b).offence;
    expect(plain.totalDps).toBeGreaterThan(0);
    b.skills[0]!.gems.push({ instanceId: 'support', gemId, enabled: true, level: 1, quality: 0 });
    expect(calculateBuild(b).offence).toMatchObject({ averageHit: plain.averageHit, speed: plain.speed });
  });

  it('includes the edge of Overreach’s close range accuracy penalty', () => {
    const b = skill('Melee1HMace', 'Bandit Mace');
    b.config.customMods = '+400 to all Attributes';
    b.skills[0]!.gems.push({ instanceId: 'reach', gemId: 'poe2_overreachsupport', enabled: true, level: 1, quality: 0 });
    b.config.rawInputs = { enemyDistance: 20 };
    const close = calculateBuild(b).offence.hitChance;
    b.config.rawInputs.enemyDistance = 21;
    expect(calculateBuild(b).offence.hitChance).toBeGreaterThan(close);
  });

  it.each([
    ['Melee1HMace', 'Bandit Mace', 'poe2_supporthollowformplayer', 'speed', 0.7],
    ['LightningArrow', 'Heavy Bow', 'poe2_supportmiragedeadeyeplayer', 'averageHit', 0.5],
  ] as const)('applies the clone penalty for %s only once', (effect, weapon, gemId, stat, ratio) => {
    const b = skill(effect, weapon);
    b.config.customMods = '+400 to all Attributes';
    const plain = calculateBuild(b).offence[stat];
    b.skills[0]!.gems.push({ instanceId: 'clone', gemId, enabled: true, level: 20, quality: 0 });
    expect(calculateBuild(b).offence[stat] / plain).toBeCloseTo(ratio, 2);
  });

  it('scopes damage per attribute and the weapon critical restriction to attacks', () => {
    const b = skill('Spark', 'Giant Maul');
    const plain = calculateBuild(b).offence;
    b.items[b.equipped['Weapon 1']!]!.explicits = [
      'Adds 1 to 10 Lightning Damage to Attacks per 20 Intelligence',
      'Hits with this Weapon have no Critical Damage Bonus',
    ];
    b.config.customMods = '+400 to Intelligence';
    expect(calculateBuild(b).offence).toMatchObject({ averageHit: plain.averageHit, critMultiplier: plain.critMultiplier });
  });

  it('converts only corrupted skill costs to life', () => {
    const b = skill('Spark');
    b.config.customMods = 'Skills from Corrupted Gems have 50% of Mana Costs Converted to Life Costs';
    const ordinary = calculateBuild(b).offence;
    expect(ordinary.lifeCost ?? 0).toBe(0);
    b.skills[0]!.gems[0]!.corrupted = true;
    expect(calculateBuild(b).offence).toMatchObject({ lifeCost: ordinary.manaCost / 2, manaCost: ordinary.manaCost / 2 });
  });

  it('respects an explicit recent-cast override for regeneration', () => {
    const b = skill('Spark', 'Attuned Wand\nImplicits: 0\nRegenerate 7 Life per second if you have cast a Spell Recently');
    expect(calculateBuild(b).defence.lifeRegen).toBe(7);
    b.config.rawInputs = { conditionCastSpellRecently: false };
    expect(calculateBuild(b).defence.lifeRegen).toBe(0);
  });

  it('requires both an available charm slot and an active charm', () => {
    const b = skill('Spark');
    b.items.charm = { id: 'charm', name: 'Test Charm', baseName: 'Ruby Charm', slotType: 'Charm 1',
      rarity: 'NORMAL', quality: 0, implicits: ['Used when you take Fire damage from a Hit'], explicits: [] };
    b.equipped['Charm 1'] = 'charm';
    b.activeFlaskSlots = { 'Charm 1': true };
    const resist = () => calculateBuild(b).defence.fireResist;
    const noSlot = resist();
    b.config.rawInputs = { __questCharmSlots: 1 };
    expect(resist()).toBe(noSlot + 25);
    b.activeFlaskSlots['Charm 1'] = false;
    expect(resist()).toBe(noSlot);
  });

  it('keeps raw regeneration when regeneration recovery is suppressed', () => {
    const b = skill('Spark');
    b.config.customMods = '3 Life Regeneration per second\nLife Recovery from Regeneration is not applied';
    expect(calculateBuild(b).defence).toMatchObject({ lifeRegen: 3, lifeRegenRecovery: 0, netLifeRegen: 0 });
  });

  it('separates raw, transferred and net regeneration on the reconnected Tecrod path', () => {
    const xml = snapshots.find(s => s.id === 'poe2_timeless_tecrod_lifetap_inc_and_zo_degen')!.xml;
    const b = xmlToBuild(xml.replace('treeVersion="0_5"', 'treeVersion="1_0"')
      .replace('Socket nodeId="7960"', 'Socket nodeId="47055"'));
    b.tree.allocatedNodeIds = [54447, 44871, 56216, 9485, 60685, 42736, 4203, 49046, 8569, 46034, 41029,
      25557, 4059, 10382, 48736, 61403, 14446, 58022, 5186, 6800, 32438, 47055, 56349,
      9654, 14354, 17386, 34570, 46213, 48343, 49123, 49308, 55625];
    expect(calculateBuild(b).defence).toMatchObject({ lifeRegen: 17, lifeRegenRecovery: 0, netLifeRegen: -5, esRegen: 12 });
  });

  it('uses energy shield before the maximum override for regeneration', () => {
    const b = skill('Spark', undefined, undefined, 'Arcane Raiment\nImplicits: 0');
    const es = calculateBuild(b).defence.energyShield;
    expect(es).toBeGreaterThan(0);
    b.config.customMods = 'Cannot have Energy Shield\nRegenerate 0.05 Life per second per Maximum Energy Shield';
    expect(calculateBuild(b).defence).toMatchObject({ energyShield: 0, lifeRegen: Math.round(es / 2) / 10 });
  });
});

describe('1.0 passive defaults without configured choices', () => {
  it('counts native slotted gems for Virtuous Barrier', () => {
    const b = skill('Spark');
    b.skills[0]!.slot = 'Body Armour';
    b.classId = 'Mercenary';
    b.ascendancyId = 'Gemling Legionnaire';
    b.tree.allocatedNodeIds = [50986, 55536, 34882];
    expect(calculateBuild(b).defence.manaRegen).toBe(17);
    b.tree.allocatedNodeIds.push(11641);
    expect(calculateBuild(b).defence.manaRegen).toBe(21.2);
  });

  it('charges both unchosen Cadigan grants once, including an existing group', () => {
    const b = skill('Spark', 'Flanged Mace');
    b.classId = 'Shadow';
    b.ascendancyId = 'Infiltrator';
    b.tree.allocatedNodeIds = [44683, 45406, 13317, 15622];
    expect(calculateBuild(b).defence.spiritReserved).toBe(60);
    b.skills.push({ id: 'ward', label: 'Leylines', enabled: true, source: 'Tree:15622',
      gems: [{ instanceId: 'ward', gemId: 'poe2_leylines', level: 1, quality: 0, enabled: true }] });
    expect(calculateBuild(b).defence.spiritReserved).toBe(60);
    b.skills[1]!.enabled = false;
    expect(calculateBuild(b).defence.spiritReserved).toBe(30);
  });

  it('removes the default purple flame when Lucid Dreaming has no selected colour', () => {
    const b = skill('Spark');
    b.classId = 'Monk';
    b.ascendancyId = 'Acolyte of Chayula';
    b.tree.allocatedNodeIds = [44683, 74, 1347, 50098, 11771];
    expect(calculateBuild(b).offence.totalDps).toBe(286.31);
    b.tree.allocatedNodeIds.push(52395);
    expect(calculateBuild(b).offence.totalDps).toBe(95.44);
  });

  it('does not assume a Vampiric Boost when allocating Determination', () => {
    const b = skill('Melee1HMace', 'Flanged Mace');
    b.classId = 'Duelist';
    b.ascendancyId = 'Master at Arms';
    b.tree.allocatedNodeIds = [50986, 62386, 34463, 50042];
    const plain = calculateBuild(b).offence.averageHit;
    expect(plain).toBeGreaterThan(0);
    b.tree.weaponSet1NodeIds = [46444];
    expect(calculateBuild(b).offence.averageHit).toBe(plain);
  });
});

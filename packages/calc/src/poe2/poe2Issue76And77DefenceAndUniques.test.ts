import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type Build, type EquipmentSlotId, type Item, type PassiveNode } from '@webpob/core';
import { createEmptyBuild, registerGemsData, registerPoe2RunesData, registerTreeData } from '@webpob/data';
import { runCalcDefence } from '../calcDefence.js';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';
import { getActiveEquippedItems } from '../calcSharedHelpers.js';
import { countPoe2EquipmentAugments } from '../localItem.js';
import { parseModLines } from '../modParser.js';
import { poe2LocalFlaskRecovery, resolvePoe2HighestLifeFlaskRecovery } from './poe2GuardAndFlasks.js';

const lethalDraw = "Bow Attacks consume 10% of your maximum Life Flask Charges if possible to deal added Physical damage equal to 10% of Flask's Life Recovery amount";
const elementalTypes = ['Fire', 'Cold', 'Lightning'] as const;
const gainWard = 'Gain 15% of maximum Life as Extra maximum Runic Ward';
const regenToWard = 'Mana Recovery from Regeneration is also applied to Runic Ward';
const wardBonded = 'Bonded: +1% to all Maximum Elemental Resistances while on Full Runic Ward';
const wardOnCrit = "Bonded: 20% increased Runic Ward Regeneration Rate if you've dealt a Critical Hit Recently";
const makeNode = (id: number, name: string, stats: string[], ascendancyId?: string): PassiveNode => ({
  id, name: { en: name, zh: name }, stats, ascendancyId, kind: 'notable', x: 0, y: 0, adjacent: [],
});

beforeAll(() => {
  registerGemsData('poe2', JSON.parse(readFileSync(new URL('../../../../apps/web/public/data/poe2-gems.json', import.meta.url), 'utf8')));
  registerTreeData({ game: 'poe2', version: '1_0', classStartNodeIds: {}, nodes: {
    1: makeNode(1, 'Wisdom of the Maji', ['Gain the benefits of Bonded Modifiers'], 'Shaman'),
    2: makeNode(2, 'Necromantic Conduit', [], 'Lich'),
    3: makeNode(3, 'Blackened Heart', ['4% increased Magnitude of Unholy Might Buffs you grant per 100 maximum Mana'], 'Lich'),
  } });
  registerPoe2RunesData({ game: 'poe2', runes: {
    'Emergent Possibility': { armour: { type: 'Rune', lines: [
      'Gain 1% of Damage as Extra Damage of a random Element per', 'Rune Socketed in Equipped Items',
    ] } },
    'Fixture Rune': { armour: { type: 'Rune', lines: [] }, weapon: { type: 'Rune', lines: [] } },
    'Soul Core of Topotante': { weapon: { type: 'SoulCore', lines: [] } },
    'Fixture Idol': { armour: { type: 'Idol', lines: [] } },
    'Ward Fixture Rune': { armour: { type: 'Rune', lines: [gainWard, regenToWard], bonded: [
      '+1% to all Maximum Elemental Resistances while', 'on Full Runic Ward',
      "20% increased Runic Ward Regeneration Rate if you've dealt a Critical Hit Recently",
    ] } },
  } });
});

function fixture(): Build {
  const build = createEmptyBuild('poe2');
  build.tree.treeVersion = '1_0';
  build.tree.allocatedNodeIds = [];
  build.skills = [];
  build.config.enemyIsBoss = 'None';
  build.config.rawInputs = { enemyPhysicalDamage: 100, enemyCritChance: 0 };
  return build;
}

function equip(build: Build, slot: EquipmentSlotId, baseName: string, options: Partial<Item> = {}): Item {
  const item: Item = { id: slot, name: baseName, baseName, slotType: slot, rarity: 'RARE',
    quality: 0, implicits: [], explicits: [], ...options };
  build.items[item.id] = item;
  build.equipped[slot] = item.id;
  return item;
}

describe('PoE 2 1.0 Issues #76 and #77', () => {
  it.each([
    'Life and Mana Flasks can be equipped in either slot',
    'Life and Mana Flasks can be equipped in any Flask slot',
    '生命和魔力药剂可装备于任意药剂栏位内',
    '生命和魔力药剂可以装备在任一药剂栏位',
    '生命和魔力藥劑可裝備於任意藥劑欄位內',
    '生命與魔力藥劑可以裝備在任一藥劑欄位內',
  ])('uses the largest local Life Flask amount with Waistgate (%s)', beltLine => {
    const build = fixture();
    build.activeFlaskSlots = { 'Flask 1': false, 'Flask 2': false };
    build.config.rawInputs!.conditionUsingLifeFlask = false;
    build.config.customMods = '50% increased Flask Effect\n30% increased Flask Life Recovery rate';
    Object.assign(build.config, { enemyArmour: 0, enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0, enemyShocked: false });
    equip(build, 'Weapon 1', 'Composite Bow', {
      name: 'Doomfletch', rarity: 'UNIQUE', localStatsPrecomputed: true,
      weaponStats: { weaponType: 'Bow', twoHanded: true, physicalMin: 100, physicalMax: 100, attacksPerSecond: 1, critChance: 0 },
      explicits: ['Attacks with this Weapon Gain 100% of Physical damage as extra damage of each Element'],
    });
    equip(build, 'Weapon 2', 'Sacral Quiver', { name: 'The Lethal Draw', rarity: 'UNIQUE', explicits: [lethalDraw] });
    const opportunity = equip(build, 'Flask 2', 'Ultimate Life Flask', {
      name: 'Opportunity', quality: 20, explicits: ['150% increased Amount Recovered', '48% reduced Recovery rate'],
    });
    const secondFlask = equip(build, 'Flask 1', 'Ultimate Life Flask', {
      quality: 20, explicits: ['71% increased Amount Recovered'],
    });
    equip(build, 'Belt', 'Heavy Belt', { name: 'Waistgate', explicits: [beltLine] });
    expect(poe2LocalFlaskRecovery(opportunity, 'Life')).toBe(2760);
    expect(poe2LocalFlaskRecovery(secondFlask, 'Life')).toBeCloseTo(1887.84, 8);
    expect(resolvePoe2HighestLifeFlaskRecovery(build)).toBe(2760);
    const { db } = runCalcSetup(build);
    expect(db.getEvalContext().stats.LifeFlaskRecovery).toBe(2760);
    expect(db.getEvalContext().multipliers.LifeFlaskRecovery).toBe(2760);
    const bowAttack = ModFlag.Attack | ModFlag.Bow;
    expect(db.sum('BASE', 'PhysicalMin', bowAttack)).toBe(276);
    expect(db.sum('BASE', 'PhysicalMax', bowAttack)).toBe(276);
    expect(db.sum('BASE', 'PhysicalMin', ModFlag.Attack)).toBe(0);

    build.skills = [{ id: 'bow', label: 'Bow Shot', enabled: true,
      gems: [{ instanceId: 'shot', gemId: 'poe2_playerdefaultbow', level: 1, quality: 0, enabled: true }] }];
    build.mainSkillGroupId = 'bow';
    const damage = calculateBuild(build).offence.damageByType;
    expect(damage.Physical).toMatchObject({ min: 376, max: 376 });
    for (const type of elementalTypes) expect(damage[type]).toEqual(damage.Physical);

    delete build.equipped.Belt;
    expect(resolvePoe2HighestLifeFlaskRecovery(build)).toBeCloseTo(1887.84, 8);
    expect(runCalcSetup(build).db.sum('BASE', 'PhysicalMin', bowAttack)).toBe(189);
    const reduced = calculateBuild(build).offence.damageByType;
    expect(damage.Physical.average / reduced.Physical.average).toBeCloseTo(376 / 289, 6);
  });

  it('parses the localized Lethal Draw and Doomfletch descriptions from the #77 import', () => {
    expect(parseModLines(['弓类攻击尽量消耗最大生命药剂充能的 10%，附加相当于药剂生命回复量 10% 的物理伤害'],
      'The Lethal Draw', { game: 'poe2' })).toEqual(parseModLines([lethalDraw], 'The Lethal Draw', { game: 'poe2' }));
    expect(parseModLines(['使用此武器的攻击获得等同于 100% 物理伤害的额外每种元素伤害'], 'Doomfletch', { game: 'poe2' }))
      .toEqual(parseModLines(['Attacks with this Weapon Gain 100% of Physical damage as extra damage of each Element'], 'Doomfletch', { game: 'poe2' }));
  });

  it('joins Emergent Possibility lines and counts only equipped runes in the active weapon set', () => {
    const build = fixture();
    equip(build, 'Body Armour', 'Fixture Armour', { runes: ['Emergent Possibility', 'Fixture Rune', 'Fixture Rune'] });
    equip(build, 'Helmet', 'Fixture Helmet', { runes: ['Fixture Rune', 'Fixture Rune', 'Fixture Idol'] });
    equip(build, 'Gloves', 'Fixture Gloves', { runes: ['Fixture Rune', 'Uncatalogued Rune'] });
    equip(build, 'Weapon 1', 'Composite Bow', { runes: ['Fixture Rune', 'Fixture Rune', 'Soul Core of Topotante'],
      weaponStats: { weaponType: 'Bow', twoHanded: true, physicalMin: 100, physicalMax: 100, attacksPerSecond: 1, critChance: 0 } });
    equip(build, 'Weapon 1 Swap', 'Composite Bow', { runes: ['Fixture Rune', 'Fixture Rune'] });
    expect(countPoe2EquipmentAugments(getActiveEquippedItems(build).map(({ item }) => item)))
      .toEqual({ idols: 1, nonIdols: 10, runes: 9 });
    const setup = runCalcSetup(build);
    runCalcDefence(build, setup);
    expect(setup.db.getEvalContext().multipliers.SocketedRune).toBe(9);
    for (const type of elementalTypes) expect(setup.db.sum('BASE', `DamageGainAs${type}`)).toBe(3);
  });

  it('keeps Onslaught active from The Fall of the Axe when the manual input is false', () => {
    const build = fixture();
    build.config.rawInputs!.buffOnslaught = false;
    equip(build, 'Belt', 'Heavy Belt', { implicits: ['Has 2 Charm Slots'] });
    equip(build, 'Charm 2', 'Silver Charm', { name: 'The Fall of the Axe', rarity: 'UNIQUE',
      explicits: ['Gain Onslaught during Effect'] });
    build.activeFlaskSlots = { 'Charm 2': true };
    const { db } = runCalcSetup(build);
    expect(db.getEvalContext().conditions.Onslaught).toBe(true);
    expect(db.sum('INC', 'Speed', ModFlag.Attack)).toBe(20);
    expect(db.sum('INC', 'Speed', ModFlag.Spell)).toBe(20);
    expect(calculateBuild(build).defence.movementSpeedPct).toBe(110);
    build.activeFlaskSlots['Charm 2'] = false;
    expect(runCalcSetup(build).db.sum('INC', 'Speed', ModFlag.Attack)).toBe(0);
  });

  it('scales Life-derived Runic Ward and conditionally applies Shaman Bonded modifiers', () => {
    const build = fixture();
    build.ascendancyId = 'Shaman';
    build.tree.allocatedNodeIds = [1];
    build.config.rawInputs!.conditionCritRecently = true;
    build.config.customMods = '+500 to maximum Life\n100% increased maximum Life\n50% increased maximum Runic Ward';
    equip(build, 'Body Armour', 'Fixture Armour', { runes: ['Ward Fixture Rune'], armourStats: { ward: 30 } });
    const parsed = parseModLines([gainWard, wardBonded, wardOnCrit], 'Ward fixture', { game: 'poe2', allowBonded: true });
    expect(parsed).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'LifeGainAsWard', value: 15 }),
      expect.objectContaining({ name: 'WardRegen', value: 20, tags: [{ type: 'Condition', var: 'CritRecently' }] }),
      ...elementalTypes.map(type => expect.objectContaining({ name: `${type}ResistMax`, value: 1,
        tags: [{ type: 'Condition', var: 'FullRunicWard' }] })),
    ]));
    const setup = runCalcSetup(build);
    const { defence, lifeEval, wardRegenFromMana } = runCalcDefence(build, setup);
    const expectedWard = Math.round((30 + Math.round(lifeEval.base * 0.15)) * 1.5);
    expect(defence.ward).toBe(expectedWard);
    expect(setup.db.getEvalContext().stats.Ward).toBe(expectedWard);
    expect(defence).toMatchObject({ fireMaxResist: 76, coldMaxResist: 76, lightningMaxResist: 76, wardDegen: 0 });
    expect(wardRegenFromMana).toBe(defence.manaRegen);
    expect(defence.wardRegen).toBeCloseTo(expectedWard * 0.05 * 1.2 + defence.manaRegen, 1);
    expect(defence.netWardRegen).toBe(defence.wardRegen);
    build.config.rawInputs!.conditionMissingRunicWard = true;
    build.config.rawInputs!.conditionCritRecently = false;
    const missing = calculateBuild(build).defence;
    expect(missing).toMatchObject({ fireMaxResist: 75, coldMaxResist: 75, lightningMaxResist: 75 });
    expect(missing.wardRegen).toBe(Math.round((expectedWard * 0.05 + missing.manaRegen) * 10) / 10);
  });

  it('uses final maximum Mana to scale player Unholy Might from Blackened Heart', () => {
    const build = fixture();
    build.ascendancyId = 'Lich';
    build.tree.allocatedNodeIds = [2, 3];
    const chaosGain = () => {
      const setup = runCalcSetup(build);
      setup.db.addMod({ name: 'Mana', type: 'OVERRIDE', value: 7400, source: 'Mana fixture', flags: 0, keywordFlags: 0 });
      expect(runCalcDefence(build, setup).defence.mana).toBe(7400);
      return setup.db.sum('BASE', 'DamageGainAsChaos');
    };
    expect(chaosGain()).toBeCloseTo(118.8, 8);
    build.config.rawInputs!.conditionLowMana = true;
    expect(chaosGain()).toBe(0);
  });

  it('reports the 8-second Recoup baseline, its scaled payout, and the Mana and Ward breakdowns', () => {
    const build = fixture();
    build.config.customMods = [
      '+7000 to maximum Mana', '90% of Damage is taken from Mana before Life', '50% of Damage taken Recouped as Mana', gainWard,
    ].join('\n');
    expect(calculateBuild(build).defence.recoupDurationSec).toBe(8);
    build.config.customMods += '\n64% increased speed of Recoup Effects';
    const setup = runCalcSetup(build);
    expect(runCalcDefence(build, setup).defence.momPct).toBe(90);
    const hitOnlyMoM = '5% of Damage from Hits is taken from Mana before Life';
    build.config.customMods += '\n' + hitOnlyMoM;
    const { defence, breakdowns } = calculateBuild(build);
    expect(defence).toMatchObject({ momPct: 95, recoupDurationSec: 4.88 });
    expect(defence.mitigationBreakdown?.activeBuffers?.find(row => row.id === 'recoup')?.hitImpactEn).toContain('over 4.88s');
    expect(breakdowns).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: 'Damage Taken from Mana before Life (%)', section: 'def_damage_taken', total: 95 }),
      expect.objectContaining({ label: 'Maximum Runic Ward', total: defence.ward, labelZh: '最大符文结界' }),
      expect.objectContaining({ label: 'Runic Ward Regeneration', total: defence.wardRegen }),
      expect.objectContaining({ label: 'Mana Recoup (%)', labelZh: '魔力吸纳 (%)', labelZhTw: '魔力吸納 (%)',
        formulaSteps: expect.arrayContaining([expect.objectContaining({ value: '4.88s' }), expect.objectContaining({ value: '10.25%/s' })]) }),
      expect.objectContaining({ label: 'Effective Hit Pool', formulaSteps: expect.arrayContaining([
        expect.objectContaining({ label: 'Mana Pool (MoM)', labelZh: '魔力承伤池', labelZhTw: '魔力承傷池' }),
      ]) }),
    ]));
  });

  it.each(['', 'Life', 'Mana', 'Energy Shield'])('parses the 3- and 4-second %s Recoup flags', resource => {
    const prefix = resource ? `${resource} ` : '';
    const lines = [3, 4].map(sec => `${prefix}Recoup Effects instead occur over ${sec} seconds`);
    expect(parseModLines(lines, 'Recoup fixture', { game: 'poe2' })).toEqual([3, 4].map(sec =>
      expect.objectContaining({ name: `${sec}Second${resource.replace(' ', '')}Recoup`, type: 'FLAG', value: true })));
  });

  it('scales each Recoup duration and reports the overrides in the matching breakdowns', () => {
    const build = fixture();
    Object.assign(build.config.rawInputs!, { enemyFireDamage: 0, enemyColdDamage: 0, enemyLightningDamage: 0, enemyChaosDamage: 0 });
    const mods = [
      '30% of Damage taken Recouped as Life',
      '40% of Damage taken Recouped as Mana',
      '20% of Damage taken Recouped as Energy Shield',
      '25% increased speed of Recoup Effects',
      'Life Recoup Effects instead occur over 3 seconds',
      'Mana Recoup Effects instead occur over 4 seconds',
    ];
    build.config.customMods = mods.join('\n');
    const { defence, breakdowns } = calculateBuild(build);
    expect(defence).toMatchObject({ recoupDurationSec: 6.4, lifeRecoupDurationSec: 2.4,
      manaRecoupDurationSec: 3.2, esRecoupDurationSec: 6.4 });
    for (const [label, duration, rate, override] of [
      ['Life Recoup (%)', '2.4s', '12.5%/s', '3s'],
      ['Mana Recoup (%)', '3.2s', '12.5%/s', '4s'],
      ['ES Recoup (%)', '6.4s', '3.13%/s', undefined],
    ]) {
      const row = breakdowns?.find(r => r.label === label);
      expect(row?.formulaSteps).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: 'duration', value: duration }),
        expect.objectContaining({ id: 'rate', value: rate }),
      ]));
      expect(row?.sources.filter(s => s.type === 'FLAG' && /s$/.test(String(s.value))).map(s => s.value))
        .toEqual(override ? [override] : []);
    }
    const buffer = defence.mitigationBreakdown?.activeBuffers?.find(row => row.id === 'recoup');
    expect(buffer?.hitImpactEn).toBe('Recover 30 over 2.4s / 40 over 3.2s / 20 over 6.4s');

    build.config.customMods += '\nRecoup Effects instead occur over 4 seconds';
    expect(calculateBuild(build).defence).toMatchObject({ recoupDurationSec: 3.2, lifeRecoupDurationSec: 2.4,
      manaRecoupDurationSec: 3.2, esRecoupDurationSec: 3.2 });
    build.config.customMods += '\nRecoup Effects instead occur over 3 seconds';
    expect(calculateBuild(build).defence).toMatchObject({ recoupDurationSec: 2.4, lifeRecoupDurationSec: 2.4,
      manaRecoupDurationSec: 2.4, esRecoupDurationSec: 2.4 });
  });
});

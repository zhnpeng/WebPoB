import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseItemText } from '@webpob/codec';
import { KeywordFlag, ModFlag, type Build, type EquipmentSlotId, type Item, type SkillGroup } from '@webpob/core';
import {
  createEmptyBuild, getGemById, instantiateUniqueItem, registerBaseItems,
  type CompactBaseItemsPayload, type CompactUniquesPayload,
} from '@webpob/data';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';
import { discoverGrantedSkills } from '../grantedSkills.js';
import { ModDB } from '../modDb.js';
import { parseModLine } from '../modParser.js';
import { registerOracleData } from '../oracleTestFixtures.js';
import { collectExtraSocketedEquipment, evaluateActiveFlasks } from '../equipmentAndFlasks.js';
import { resolveItemEffectiveStats } from '../localItem.js';
import { enumerateGroupActiveSkills } from './poe2SupportGrantedSkills.js';
import { resolvePoe2MinionProfile } from './poe2SpectreOffence.js';
import { enduringLegacy } from './bannerSupports.js';
import { poe2FlaskFitsSlot } from './poe2GuardAndFlasks.js';

const readData = <T,>(name: string): T =>
  JSON.parse(readFileSync(new URL('../../../../apps/web/public/data/poe2-' + name + '.json', import.meta.url), 'utf8'));
const unique = (name: string) => instantiateUniqueItem('poe2',
  readData<CompactUniquesPayload>('uniques').uniques.find(item => item.en === name)!);
const parse = (line: string) => parseModLine(line, 'Synthetic', { game: 'poe2' });
const group = (...ids: string[]): SkillGroup => ({
  id: ids[0]!, label: ids[0]!, enabled: true, includeInFullDps: true,
  gems: ids.map(id => ({ gemId: 'poe2_' + id, instanceId: id, level: 20, quality: 0, enabled: true })),
});
function build(...ids: string[]): Build {
  const b = createEmptyBuild('poe2');
  b.level = 90;
  b.classId = 'Warrior';
  b.items = {};
  b.equipped = {};
  b.activeFlaskSlots = {};
  b.skills = ids.length ? [group(...ids)] : [];
  b.mainSkillGroupId = ids[0] ?? '';
  b.tree = { ...b.tree, treeVersion: '1_0', allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] };
  b.config = { ...b.config, enemyArmour: 0, enemyEvasion: 0, enemyIsBoss: 'None', enemyShocked: false,
    enemyChilled: false, enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist: 0,
    rawInputs: {}, customMods: '' };
  return b;
}
function equip(b: Build, slot: string, baseName: string, data: Partial<Item> = {}) {
  const item: Item = { id: slot, name: baseName, baseName, rarity: 'NORMAL', slotType: 'Any', quality: 0,
    implicits: [], explicits: [], ...data };
  b.items[item.id] = item;
  b.equipped[slot as EquipmentSlotId] = item.id;
  return item;
}
beforeAll(registerOracleData);

describe('PoE 2 generic Exposure', () => {
  it.each([
    ['Enemies in your Presence have Exposure', 3],
    ['Enemies in your Presence have Fire Exposure', 1],
    ['Nearby Enemies have Fire, Cold and Lightning Exposure while you have Phasing', 3],
    ['Inflict Fire, Cold and Lightning Exposure on Enemies when you Suppress their Spell Damage', 3],
    ['Nearby Enemies have Cold Exposure', 1],
    ['Nearby Enemies have Lightning Exposure while you are affected by Herald of Thunder', 1],
    ["Inflict Fire Exposure on Hit if you've cast Flammability in the past 10 seconds", 1],
    ['Inflict Fire, Cold and Lightning Exposure on nearby Enemies when used', 3],
    ['Enemies near your Linked Targets have Fire, Cold and Lightning Exposure', 3],
  ] as const)('%s', (line, count) => {
    expect(parse(line).filter(m => m.target === 'enemy' && m.value === 30)).toHaveLength(count);
  });
  const resist = (b: Build) => calculateBuild(b).offence.offenceSummary?.dominantEnemyResistPct;
  const onHit = 'Inflict Fire Exposure on Hit';
  const explicit = onHit + ', applying -17% to Fire Resistance';
  it.each([
    ['', '', true, 139.40, 50],
    ['fireexposuresupport', '', true, 192.38, 31],
    ['coldexposuresupport', '', true, 192.38, 31],
    ['lightningexposuresupport', '', true, 192.38, 31],
    ['', onHit, false, 139.40, 50],
    ['', onHit, true, 181.22, 35],
    ['', explicit, false, 161.71, 42],
    ['', explicit, true, 181.22, 35],
    ['', '25% chance to inflict Fire Exposure on Hit', true, 181.22, 35],
  ] as const)('matches Pinnacle Fireball with %s %s and Config %s', (support, line, toggle, dps, resistance) => {
    const b = build('fireball');
    b.config.enemyLevel = 82; // Match the LuaJIT benchmark's Ignite threshold.
    if (support) {
      b.skills[0]!.gems.push(...group(support, 'potentexposuresupport').gems.map(gem => ({ ...gem, level: 1 })));
    }
    b.config.enemyIsBoss = 'Pinnacle';
    b.config.enemyFireResist = 50;
    b.config.enemyFireExposure = toggle;
    b.config.customMods = ['Never deal Critical Hits', line].filter(Boolean).join('\n');
    const { offence } = calculateBuild(b);
    expect(offence.totalDps).toBe(dps);
    expect(offence.offenceSummary?.dominantEnemyResistPct).toBe(resistance);
  });
  it.each([
    [onHit, false, true, 181.22, 35],
    [onHit, true, true, 192.38, 31],
    ['25% chance to inflict Fire Exposure on Hit', true, true, 192.38, 31],
    [explicit, true, true, 192.38, 31],
    [explicit, true, false, 161.71, 42],
    [onHit, true, false, 139.40, 50],
    ['25% chance to inflict Cold Exposure on Hit', true, true, 139.40, 50],
    ['', true, true, 139.40, 50],
  ] as const)('scales Config Exposure from linked Potent Exposure with ring source %s (potent=%s, toggle=%s)', (ringMod, potent, toggle, dps, resistance) => {
    const b = build('fireball');
    b.config.enemyLevel = 82;
    if (potent) {
      b.skills[0]!.gems.push(...group('potentexposuresupport').gems.map(gem => ({ ...gem, level: 1 })));
    }
    if (ringMod) {
      equip(b, 'Ring 1', 'Iron Ring', { explicits: [ringMod] });
    }
    b.config.enemyIsBoss = 'Pinnacle';
    b.config.enemyFireResist = 50;
    b.config.enemyFireExposure = toggle;
    b.config.customMods = 'Never deal Critical Hits';
    const { offence } = calculateBuild(b);
    expect(offence.totalDps).toBe(dps);
    expect(offence.offenceSummary?.dominantEnemyResistPct).toBe(resistance);
  });
  it.each([
    ['Attacks have 25% chance to inflict Fire Exposure on Hit', false, 139.40, 50],
    ['Attacks have 25% chance to inflict Fire Exposure on Hit', true, 139.40, 50],
    ['Attacks have a 25% chance to inflict Fire Exposure on Hit', true, 139.40, 50],
    ['Spells have 25% chance to inflict Fire Exposure on Hit', false, 181.22, 35],
    ['Spells have 25% chance to inflict Fire Exposure on Hit', true, 192.38, 31],
    ['Spells have a 25% chance to inflict Fire Exposure on Hit', false, 181.22, 35],
    ['Spells have a 25% chance to inflict Fire Exposure on Hit', true, 192.38, 31],
    ['25% chance to inflict Fire Exposure on Hit with Spells', true, 139.40, 50],
  ] as const)('enforces Spell vs Attack scope on %s (potent=%s) across ring and customMods', (line, potent, dps, resistance) => {
    for (const viaRing of [true, false]) {
      const b = build('fireball');
      b.config.enemyLevel = 82;
      if (potent) {
        b.skills[0]!.gems.push(...group('potentexposuresupport').gems.map(gem => ({ ...gem, level: 1 })));
      }
      b.config.enemyIsBoss = 'Pinnacle';
      b.config.enemyFireResist = 50;
      b.config.enemyFireExposure = true;
      if (viaRing) {
        equip(b, 'Ring 1', 'Iron Ring', { explicits: [line] });
        b.config.customMods = 'Never deal Critical Hits';
      } else {
        b.config.customMods = `Never deal Critical Hits\n${line}`;
      }
      const { offence } = calculateBuild(b);
      expect(offence.totalDps).toBe(dps);
      expect(offence.offenceSummary?.dominantEnemyResistPct).toBe(resistance);
    }
  });
  it('isolates linked Potent Exposure on an ineligible Attack skill from Spell-only Config Exposure', () => {
    const b = build('fireball');
    b.config.enemyLevel = 82;
    const attackWithPotent = group('infernalstep', 'potentexposuresupport');
    attackWithPotent.gems[1] = { ...attackWithPotent.gems[1]!, level: 1 };
    b.skills.push(attackWithPotent);
    equip(b, 'Ring 1', 'Iron Ring', { explicits: ['Spells have 25% chance to inflict Fire Exposure on Hit'] });
    b.config.enemyIsBoss = 'Pinnacle';
    b.config.enemyFireResist = 50;
    b.config.enemyFireExposure = true;
    b.config.customMods = 'Never deal Critical Hits';
    const { offence } = calculateBuild(b);
    expect(offence.totalDps).toBe(181.22);
    expect(offence.offenceSummary?.dominantEnemyResistPct).toBe(35);
  });
  it('grants only chance for implicit on-hit wording, including all three elements', () => {
    expect(parse('Inflicts Fire Exposure on Hit')).toMatchObject([{ name: 'FireExposureChance', type: 'BASE', value: 100 }]);
    expect(parse('Hits Inflict Elemental Exposure')).toMatchObject(['Fire', 'Cold', 'Lightning'].map(el =>
      ({ name: el + 'ExposureChance', type: 'BASE', value: 100 })));
  });
  it.each([
    ['Fire', 'Flammability', 'fireball'],
    ['Cold', 'Frostbite', 'frostbolt'],
    ['Lightning', 'Conductivity', 'spark'],
  ] as const)('checks recent self-cast for both %s Exposure wordings', (element, curse, skill) => {
    const b = build(skill);
    for (const prefix of ['', 'Inflict ']) {
      b.config.customMods = prefix + element + " Exposure on Hit if you've cast " + curse + ' in the past 10 seconds';
      b.config.rawInputs = {};
      expect(resist(b)).toBe(0);
      b.config.rawInputs = { ['conditionSelfCast' + curse]: true };
      expect(resist(b)).toBe(-30);
    }
  });
  it('ignores swapped-out Frost Bomb, Freezing Mark and Blasphemy without explicit weapon sets', () => {
    const b = build('fireball');
    b.skills.push(...[group('frostbomb', 'potentexposuresupport'), group('freezingmark'),
      group('blasphemy', 'elementalweakness')].map(g => ({ ...g, slot: 'Weapon 1 Swap' as const })));
    b.activeWeaponSet = 1;
    expect(resist(b)).toBe(0);
    expect(runCalcSetup(b).db.sum('BASE', 'DamageGainAsCold')).toBe(0);
    b.activeWeaponSet = 2;
    const { db, auraEnemyDb } = runCalcSetup(b);
    expect(db.sum('BASE', 'DamageGainAsCold')).toBe(30);
    expect(auraEnemyDb.sum('BASE', 'FireResist')).toBeLessThan(0);
    expect(auraEnemyDb.max('FireExposure')).toBe(30);
  });
  it('requires a source for Config and halves Exposure against a pinnacle boss', () => {
    const b = build('fireball');
    b.config.enemyFireExposure = true;
    expect(resist(b)).toBe(0);
    b.config.customMods = '25% chance to inflict Fire Exposure on Hit';
    expect(resist(b)).toBe(-30);
    b.config.enemyIsBoss = 'Pinnacle';
    b.config.enemyFireResist = 50;
    expect(resist(b)).toBe(35);
  });
  it('respects presence and preserves explicit magnitudes', () => {
    const b = build('fireball');
    b.config.customMods = 'Enemies in your Presence have Fire Exposure';
    expect(resist(b)).toBe(-30);
    b.config.rawInputs = { enemyDistance: 90 };
    expect(resist(b)).toBe(0);
    b.config.customMods = 'Inflict Fire Exposure on Hit, applying -17% to Fire Resistance';
    expect(resist(b)).toBe(-17);
    b.config.customMods = 'Inflict Elemental Exposure on Hit, lowering Total Elemental Resistances by 42%';
    expect(resist(b)).toBe(-42);
    const phasing = parse('Nearby Enemies have Fire, Cold and Lightning Exposure while you have Phasing, applying -16% to those Resistances');
    expect(phasing.map(m => m.value)).toEqual([16, 16, 16]);
  });
  it('applies quality on an eligible skill to Config Exposure', () => {
    const b = build('fireball');
    b.config.enemyFireExposure = true;
    const source = group('ascendancyshatteringconcoction');
    b.skills.push(source);
    expect(resist(b)).toBe(-30);
    source.gems[0]!.quality = 20;
    expect(resist(b)).toBe(-39);
    source.enabled = false;
    expect(resist(b)).toBe(0);
  });
  it('uses the strongest scaled source independently for each skill', () => {
    const b = build('fireball', 'potentexposuresupport');
    b.config.enemyFireExposure = true;
    expect(resist(b)).toBe(0);
    b.skills.push(group('frostbomb'));
    expect(resist(b)).toBe(-30);
    b.skills[1]!.gems.push(b.skills[0]!.gems.pop()!);
    expect(resist(b)).toBe(-39);
    const { db, auraEnemyDb } = runCalcSetup(b);
    expect(db.getEvalContext().conditions.CanApplyFireExposure).toBe(false);
    expect(auraEnemyDb.max('FireExposureEffect:Config')).toBeNull();
    expect(auraEnemyDb.max('FireExposureEffect:Frost Bomb')).toBe(30);
    b.config.customMods = 'Inflict Fire Exposure on Hit, applying -45% to Fire Resistance';
    expect(resist(b)).toBe(-45);
  });
});

describe('Low Tolerance and First Sting (#60)', () => {
  it.each([0, 1, 2, 5])('adds Low Tolerance to existing magnitude at %i configured stacks', stacks => {
    const b = build('bonestorm');
    b.config.customMods = 'Never deal Critical Hits\n100% chance to Poison on Hit\n100% increased Magnitude of Poison you inflict';
    b.config.rawInputs = { multiplierPoisonOnEnemy: stacks };
    // Compare at equal stacks because configured stacks also change the expected damage roll.
    const base = calculateBuild(b).offence.poisonDps;
    expect(base).toBeGreaterThan(0);
    b.tree.allocatedNodeIds = [42959];
    const { db, auraEnemyDb } = runCalcSetup(b);
    for (const actor of [db, auraEnemyDb]) expect(actor.getEvalContext().multipliers.PoisonStacks).toBe(stacks);
    expect(calculateBuild(b).offence.poisonDps / base).toBeCloseTo(stacks === 0 ? 2.6 / 2 : 1, 3);
  });
  it.each([0, 1, 2, 5])('gates both First Sting bonuses at %i configured stacks', stacks => {
    const b = build('bonestorm');
    b.classId = 'Druid';
    b.ascendancyId = 'Oracle';
    b.tree.allocatedNodeIds = [5571, 6088]; // The Unseen Path unlocks First Sting.
    b.config.rawInputs = { multiplierPoisonStacks: stacks };
    b.config.customMods = 'Never deal Critical Hits\n100% increased Magnitude of Poison you inflict';
    const { db, auraEnemyDb } = runCalcSetup(b);
    expect(auraEnemyDb.getEvalContext().multipliers.PoisonStacks).toBe(stacks);
    expect(db.sum('BASE', 'PoisonChance')).toBe(stacks === 0 ? 50 : 0);
    expect(db.sum('INC', 'AilmentMagnitude', 0, KeywordFlag.Poison)).toBe(stacks === 0 ? 30 : 0);
    const dps = calculateBuild(b).offence.poisonDps;
    b.tree.allocatedNodeIds = [5571];
    b.config.customMods += '\n50% chance to Poison on Hit';
    expect(dps / calculateBuild(b).offence.poisonDps).toBeCloseTo(stacks === 0 ? 2.3 / 2 : 0, 3);
  });
  it.each(['on targets', 'against Enemies'])('checks flat and relative chance and magnitude %s that are not Poisoned', suffix => {
    const db = new ModDB();
    for (const prefix of ['50% chance to Poison on Hit', '25% increased chance to Poison on Hit',
      '5% reduced chance to Poison on Hit', '10% reduced Magnitude of Poison']) {
      db.addMods(parse(prefix + ' ' + suffix + ' that are not Poisoned'));
    }
    for (const stacks of [0, 1, 2, 5]) {
      db.setMultiplier('PoisonStacks', stacks);
      expect(db.sum('BASE', 'PoisonChance')).toBe(stacks === 0 ? 50 : 0);
      expect(db.sum('INC', 'PoisonChance')).toBe(stacks === 0 ? 20 : 0);
      expect(db.sum('INC', 'AilmentMagnitude', 0, KeywordFlag.Poison)).toBe(stacks === 0 ? -10 : 0);
    }
  });
});

describe('Banner supports', () => {
  it('reserves Spirit once per supported banner and uses only Enduring Legacy efficiency', () => {
    const b = build('enduringlegacy');
    b.config.customMods = '+100 to Spirit';
    const reserved = () => calculateBuild(b).defence.spiritReserved;
    expect(reserved()).toBe(0);
    const g = b.skills[0]!;
    g.gems.push(...group('warbanner', 'defiancebanner').gems);
    expect(reserved()).toBe(120);
    g.gems[2]!.enabled = false;
    expect(reserved()).toBe(60);
    g.gems[0]!.quality = 20;
    expect(reserved()).toBe(55);
    g.gems[0]!.quality = 0;
    b.config.customMods = '10% increased Reservation Efficiency';
    expect(reserved()).toBe(55);
    b.config.customMods = '';
    g.gems[0]!.enabled = false;
    expect(reserved()).toBe(30);
  });
  it.each([1, 19, 22, 40])('applies level %i multipliers to linked Banners unless explicitly disabled', level => {
    const b = build('enduringlegacy', 'warbanner');
    b.skills[0]!.gems[0]!.level = level;
    expect(enduringLegacy(b.skills[0]!, new ModDB())).toEqual({ areaMore: level - 61, auraMore: level - 70 });
    for (const bannerPlanted of [undefined, true, false]) {
      b.config.rawInputs = bannerPlanted === undefined ? {} : { bannerPlanted };
      const { db, auraMinionDb } = runCalcSetup(b);
      const accuracy = bannerPlanted === false ? 0 : Math.floor((30 + level) / 2);
      for (const actor of [db, auraMinionDb]) expect(actor.sum('INC', 'Accuracy')).toBe(accuracy);
    }
  });
  it('requires planting for a standalone Banner', () => {
    const b = build('warbanner');
    expect(runCalcSetup(b).db.sum('INC', 'Accuracy')).toBe(0);
    b.config.rawInputs = { bannerPlanted: true };
    expect(runCalcSetup(b).db.sum('INC', 'Accuracy')).toBe(50);
  });
  it.each([[1, 0], [20, 0], [40, 0], [20, 19], [20, 20]])('makes an aura of Elemental Weakness at %i/%i', (level, quality) => {
    const b = build('ezomytestandard', 'elementalweakness');
    Object.assign(b.skills[0]!.gems[0]!, { level, quality });
    expect(calculateBuild(b).defence.spiritReserved).toBe(0);
    const { auraEnemyDb } = runCalcSetup(b);
    expect(auraEnemyDb.sum('BASE', 'FireResist')).toBe(-Math.floor(59 * (44 + level + Math.trunc(quality / 4)) / 100));
  });
  it('provisions both grants, respecting character level for the Knight variant', () => {
    const b = build();
    equip(b, 'Body Armour', 'Lamellar Mail', unique('The Fallen Formation'));
    b.classId = 'Duelist';
    b.ascendancyId = 'Knight';
    b.tree.allocatedNodeIds = [50986, 39383, 3731, 36189];
    b.tree.masteryEffects = { 36189: '55212' };
    expect(discoverGrantedSkills(b).find(s => s.gem?.id === 'poe2_enduringlegacy')?.level).toBe(10);
    for (const [level, gemLevel] of [[90, 20], [52, 13], [84, 19]] as const) {
      b.level = level;
      expect(discoverGrantedSkills(b).find(s => s.gem?.id === 'poe2_ezomytestandard')?.level).toBe(gemLevel);
    }
  });
});

describe('Infernal Step, Glory and Skittering Stone', () => {
  it('uses Infernal Step repeat DPS with Oro’s Sacrifice', () => {
    const b = build('infernalstep');
    const sword = unique("Oro's Sacrifice");
    sword.explicits = sword.explicits.map(line => line.replace('18% increased Attack Speed', '20% increased Attack Speed'));
    equip(b, 'Weapon 1', 'Twilight Longsword', sword);
    b.config.enemyFireResist = 50;
    b.config.rawInputs = { conditionEnemyFullLife: true };
    b.config.customMods = 'Gain 32% of Damage as Extra Fire Damage';
    Object.assign(b.skills[0]!.gems[0]!, { level: 13, fromItem: true });
    const { offence: o, defence } = calculateBuild(b);
    expect(o.showAverage).toBeFalsy();
    expect(o.averageHit).toBeCloseTo(592.63, 2);
    expect(o.speed).toBeCloseTo(1.5 * 0.49 * 11 / (1 + 10 / 2.13), 2);
    expect(o.hitDps).toBeCloseTo(841.36, 2);
    expect(o.igniteDps).toBeCloseTo(168.68, 2);
    expect(o.totalDps).toBeCloseTo(1010.04, 2);
    expect(o.selfHitDamageTaken).toBe(1200 * (1 - defence.fireResist / 100));
  });
  it('gates both Craving Slaughter wordings on combat and the three Glory triggers', () => {
    const b = build('fireball');
    b.config.customMods = "+15 maximum Rage if you've used a Skill that Requires Glory in the past 20 seconds\n+9 maximum Rage if you have used a Skill that Requires Glory in the past 20 seconds";
    const bonus = () => runCalcSetup(b).db.sum('BASE', 'MaximumRage');
    expect(bonus()).toBe(0);
    b.config.conditionUsedGlorySkillInPast20Sec = true;
    expect(bonus()).toBe(24);
    b.config.conditionUsedGlorySkillInPast20Sec = false;
    b.config.rawInputs = { conditionUsedGlorySkillInPast20Sec: true };
    expect(bonus()).toBe(24);
    b.config.rawInputs = { bannerPlanted: true };
    expect(bonus()).toBe(24);
    b.config.rawInputs = {};
    b.skills[0]!.gems[0]!.gemId = 'poe2_hammerofthegods';
    expect(bonus()).toBe(24);
    b.config.rawInputs = { conditionCombat: false };
    expect(bonus()).toBe(0);
  });
  it.each([['skitteringstonesupport', 8], ['skitteringstonesupporttwo', 12]] as const)('enumerates %s and scales minion attacks', (id, limit) => {
    const b = build('shieldwall', id);
    const g = b.skills[0]!;
    g.gems[1]!.level = 1;
    const active = enumerateGroupActiveSkills('poe2', g, key => getGemById('poe2', key));
    expect(active.map(s => s.def.name.en)).toEqual(['Shield Wall', 'Skittering Stone']);
    g.mainActiveSkillIndex = 2;
    g.gems[1]!.count = 1;
    const one = calculateBuild(b).offence;
    expect(one.mainSkillName.en).toBe('Skittering Stone');
    g.gems[1]!.count = limit;
    const all = calculateBuild(b).offence;
    // LuaJIT, Warrior with 15 Strength, level 40 monster, 187–281 Physical damage.
    expect(one.hitDps).toBeCloseTo(366.716418, 2);
    expect(one.fullDps).toBeCloseTo(366.716418, 2);
    expect(all.fullDps).toBeCloseTo(366.716418 * limit, 2);
    b.config.customMods = '+100 to Strength';
    const strong = calculateBuild(b).offence;
    expect(strong.hitDps).toBeGreaterThan(one.hitDps);
    g.gems.push(...group('brutalitysupport').gems);
    expect(calculateBuild(b).offence.hitDps).toBeGreaterThan(strong.hitDps);
    expect(resolvePoe2MinionProfile({ gemId: 'poe2_triggeredskitteringstoneonslam' })?.baseLimit).toBe(12);
  });
});

describe('Waistgate and unique modifiers', () => {
  const either = 'Life and Mana Flasks can be equipped in either slot';
  const surge = 'Gain Arcane Surge when you use a Mana Flask';
  it.each([
    ['贫血药剂', 'Flask 1', 'Mana'], ['貧血藥劑', 'Flask 1', 'Mana'],
    ['魔力药剂', 'Flask 1', 'Mana'], ['魔力藥劑', 'Flask 1', 'Mana'],
    ['生命药剂', 'Flask 2', 'Life'], ['生命藥劑', 'Flask 2', 'Life'],
  ] as const)('requires Waistgate for %s in %s', (name, slot, resource) => {
    const b = build('fireball');
    const flask = parseItemText('Rarity: NORMAL\n' + name, 'flask', 'poe2')!;
    b.items[flask.id] = flask;
    b.equipped[slot] = flask.id;
    b.activeFlaskSlots = { [slot]: true };
    expect(poe2FlaskFitsSlot(b, slot, flask)).toBe(false);
    expect(evaluateActiveFlasks(b).activeSlots).toEqual([]);
    const inactive = runCalcSetup(b).db.getEvalContext().conditions;
    expect(inactive.UsingLifeFlask).toBeFalsy();
    expect(inactive.UsingManaFlask).toBeFalsy();
    expect(inactive['Used' + resource + 'FlaskInPast8Sec']).toBeFalsy();
    equip(b, 'Belt', 'Heavy Belt', unique('Waistgate'));
    expect(poe2FlaskFitsSlot(b, slot, flask)).toBe(true);
    expect(evaluateActiveFlasks(b).activeSlots).toEqual([slot]);
    // Mana flasks without recovery still count as recently used.
    expect(runCalcSetup(b).db.getEvalContext().conditions['Used' + resource + 'FlaskInPast8Sec']).toBe(true);
  });
  it('checks flask subtypes for recovery, conditions and Arcane Surge with and without the belt', () => {
    const b = build('fireball');
    b.config.customMods = [surge, 'Life Flasks applied to you grant Guard for 10 seconds equal to 100% of the Life Recovery they apply'].join('\n');
    equip(b, 'Flask 1', 'Ultimate Mana Flask');
    equip(b, 'Flask 2', 'Ultimate Life Flask');
    b.activeFlaskSlots = { 'Flask 1': true, 'Flask 2': true };
    expect(evaluateActiveFlasks(b).activeSlots).toEqual([]);
    const baseline = calculateBuild(b);
    expect(baseline.defence.guard ?? 0).toBe(0);
    const belt = equip(b, 'Belt', 'Rawhide Belt', { explicits: [either] });
    expect(evaluateActiveFlasks(b).activeSlots).toEqual(['Flask 1', 'Flask 2']);
    const buffed = calculateBuild(b);
    expect(buffed.defence.guard).toBe(920);
    expect(buffed.offence.speed).toBeGreaterThan(baseline.offence.speed);
    expect(buffed.defence.manaRegen).toBeGreaterThan(baseline.defence.manaRegen);
    expect(runCalcSetup(b).db.getEvalContext().conditions).toMatchObject({
      UsingLifeFlask: true, UsingManaFlask: true, AffectedByArcaneSurge: true,
    });
    b.activeFlaskSlots['Flask 1'] = false;
    expect(calculateBuild(b).offence.speed).toBe(baseline.offence.speed);
    belt.explicits = ['{variant:1}' + either];
    belt.selectedVariant = 2;
    expect(calculateBuild(b).defence.guard ?? 0).toBe(0);
    belt.selectedVariant = 1;
    expect(calculateBuild(b).defence.guard).toBe(920);
    delete b.equipped.Belt;
    expect(calculateBuild(b).defence.guard ?? 0).toBe(0);
    b.equipped['Flask 2'] = 'Flask 1';
    expect(runCalcSetup(b).db.getEvalContext().conditions.UsingManaFlask).toBe(true);
  });
  it('applies both thresholds and retains the Greater Influence threshold for allies', () => {
    const b = build();
    const base = calculateBuild(b).defence;
    b.config.customMods = '50% increased Stun and Ailment Threshold';
    const boosted = calculateBuild(b).defence;
    expect(boosted.stunThreshold).toBeGreaterThan(base.stunThreshold!);
    expect(boosted.ailmentThreshold).toBeGreaterThan(base.ailmentThreshold!);
    b.config.customMods = 'Allies in your Presence have 50% increased Stun and Ailment Threshold';
    const { db, auraMinionDb } = runCalcSetup(b);
    for (const stat of ['AilmentThreshold', 'StunThreshold']) {
      expect(db.sum('INC', stat)).toBe(0);
      expect(auraMinionDb.sum('INC', stat)).toBe(50);
    }
    const ally = parse('Grants Greater Influence Affinity').filter(m => m.name.endsWith('Threshold'));
    expect(ally.map(m => m.name).sort()).toEqual(['AilmentThreshold', 'StunThreshold']);
    for (const m of ally) expect(m).toMatchObject({ target: 'minion', value: 50,
      tags: expect.arrayContaining([{ type: 'MultiplierThreshold', var: 'AffinityItemaura', threshold: 3 }]) });
  });
  it('counts qualifying player equipment before granting ally thresholds', () => {
    const b = build();
    b.config.customMods = 'Grants Greater Influence Affinity';
    const aura = { explicits: ['{tags:aura}10% increased Presence Area of Effect'] };
    equip(b, 'Ring 1', 'Iron Ring', aura);
    equip(b, 'Ring 2', 'Iron Ring', aura);
    expect(runCalcSetup(b).auraMinionDb.sum('INC', 'StunThreshold')).toBe(0);
    equip(b, 'Amulet', 'Lapis Amulet', aura);
    expect(runCalcSetup(b).auraMinionDb.sum('INC', 'StunThreshold')).toBe(50);
    expect(runCalcSetup(b).auraMinionDb.sum('INC', 'AilmentThreshold')).toBe(50);
  });
  it('scales non-channelling Spell Damage by pools and excludes Channel skills', () => {
    const b = build('fireball');
    const base = calculateBuild(b).offence;
    b.config.customMods = 'Non-Channelling Skills deal 7% increased Spell Damage per 100 maximum Life\nNon-Channelling Skills have 3% increased Spell Damage per 100 maximum Mana';
    const { db } = runCalcSetup(b);
    db.setStat('Life', 399);
    db.setStat('Mana', 201);
    expect(db.sum('INC', 'Damage', ModFlag.Spell)).toBe(27);
    db.setEvalContext({ ...db.getEvalContext(), skillTypes: { Channel: true } });
    expect(db.sum('INC', 'Damage', ModFlag.Spell)).toBe(0);
    expect(calculateBuild(b).offence.hitDps).toBeGreaterThan(base.hitDps);
    expect(parse('Non-Channelling Skills have 1% increased Spell Critical Hit Chance per 100 maximum Life'))
      .toContainEqual(expect.objectContaining({ name: 'CritChance', flags: ModFlag.Spell }));
  });
  it('evaluates Soul Eater and caps The Sentry at 200% faster', () => {
    const b = build('fireball');
    b.config.customMods = 'Soul Eater\nLose 1% of maximum Life per second while you have a Soul\n3% increased Life Regeneration rate per Soul\nIgnites you inflict deal Damage 10% faster per Ignite you have inflicted Recently, up to a maximum of 200%';
    const empty = runCalcSetup(b).db;
    expect(empty.sum('BASE', 'LifeDegenPercent')).toBe(0);
    expect(empty.sum('INC', 'LifeRegen')).toBe(0);
    for (const key of ['SoulEater', 'multiplierSoulEater']) {
      b.config.rawInputs = { [key]: 5, multiplierIgniteAppliedRecently: 30 };
      const { db } = runCalcSetup(b);
      expect(db.sum('BASE', 'LifeDegenPercent')).toBe(1);
      expect(db.sum('INC', 'LifeRegen')).toBe(15);
      expect(db.sum('INC', 'IgniteFaster')).toBe(200);
    }
  });
  it('inverts elemental hit resistance only against frozen enemies and blinds only chilled enemies', () => {
    const b = build('frostbolt');
    equip(b, 'Amulet', 'Lapis Amulet', unique('The Pandemonius'));
    b.config.enemyColdResist = 50;
    const normal = calculateBuild(b).offence;
    b.config.rawInputs = { conditionEnemyFrozen: true };
    expect(calculateBuild(b).offence.hitDps / normal.hitDps).toBeCloseTo(3, 2);
    b.config.rawInputs = {};
    const accuracy = calculateBuild(b).defence.enemyAccuracy!;
    b.config.enemyChilled = true;
    expect(calculateBuild(b).defence.enemyAccuracy).toBe(Math.round(0.8 * accuracy));
    expect(runCalcSetup(b).db.flag('Condition:Blinded')).toBe(false);
    const db = new ModDB();
    db.addMods(parse('Blind Chilled Enemies on Hit'));
    expect(db.flag('Condition:Blinded')).toBe(false);
    db.setEvalContext({ ...db.getEvalContext(), actorConditions: { enemy: { Chilled: true, Ignited: true } } });
    expect(db.flag('Condition:Blinded')).toBe(true);
    db.addMods(parse('Leech 2.5% of Fire Attack Damage as Life against Ignited Enemies'));
    expect(db.sum('BASE', 'FireDamageLifeLeech', ModFlag.Attack)).toBe(2.5);
    expect(db.sum('BASE', 'FireDamageLifeLeech', ModFlag.Spell)).toBe(0);
  });
  it('enables Cold ignites, Wither and Critical Weakness and redirects every non-Fire type', () => {
    const b = build('frostbolt');
    b.config.customMods = ['Cold Damage from Hits also contributes to Flammability and Ignite Magnitudes',
      'Spells have a 25% chance to inflict Withered for 2 seconds on Hit',
      'Critical Hits with Spells apply 1 stack of Critical Weakness',
      '20% of Non-Fire Damage is taken as Fire Damage'].join('\n');
    const { db } = runCalcSetup(b);
    expect(db.flag('ColdCanIgnite')).toBe(true);
    expect(calculateBuild(b).offence.igniteDps).toBeGreaterThan(0);
    expect(db.flag('Condition:CanWither')).toBe(true);
    expect(db.flag('ApplyCriticalWeakness')).toBe(true);
    for (const type of ['Cold', 'Lightning', 'Physical', 'Chaos']) {
      expect(db.sum('BASE', type + 'DamageTakenAsFire')).toBe(20);
    }
    expect(db.sum('BASE', 'FireDamageTakenAsFire')).toBe(0);
  });
});

describe('Equipment and Full DPS isolation', () => {
  it('uses the Twilight Longsword jewel default only without an explicit socket layout', () => {
    const b = build('fireball');
    const parent = equip(b, 'Weapon 1', 'Twilight Longsword');
    const strength = () => calculateBuild(b).defence.str;
    const base = strength();
    equip(b, 'Weapon 1 Jewel Socket 1', 'Ruby', { explicits: ['+10 to Strength'] });
    expect(strength()).toBe(base + 10);
    for (const layout of ['Sockets: S S', '插槽: S S', 'Implicits: 1\nHas 2 Augment Sockets']) {
      const item = parseItemText('Rarity: NORMAL\nTwilight Longsword\n' + layout, parent.id, 'poe2')!;
      b.items[parent.id] = item;
      expect(strength()).toBe(base);
    }
    b.items[parent.id] = parent;
    parent.rawText = '插槽: S S';
    expect(strength()).toBe(base);
    parent.rawText = '';
    parent.explicits = ['Destroys all Augment Sockets'];
    expect(strength()).toBe(base);
    parent.jewelSocketCount = 1;
    expect(strength()).toBe(base + 10);
  });
  it("applies imported jewel stats on headerless and J-header Cadigan's Epiphany gloves", () => {
    for (const socketLine of ['', 'Sockets: J\n']) {
      const b = build('fireball');
      const base = calculateBuild(b).defence.str;
      const gloves = parseItemText(
        `Rarity: NORMAL\nAdorned Gloves\n${socketLine}Implicits: 1\n{rune}Destroys all Augment Sockets on the item to create a Jewel Socket`,
        'gloves',
        'poe2',
      )!;
      b.items.gloves = gloves;
      b.equipped.Gloves = 'gloves';
      equip(b, 'Gloves Jewel Socket 1', 'Ruby', { explicits: ['+10 to Strength'] });
      expect(calculateBuild(b).defence.str).toBe(base + 10);
      // Also verify raw unhydrated item without jewelSocketCount (as from external headerless XML)
      b.items.gloves = { ...gloves, sockets: undefined, socketCount: 0, jewelSocketCount: undefined, rawText: '' };
      expect(calculateBuild(b).defence.str).toBe(base + 10);
    }
  });
  it('resolves duplicate names by base ID and Bejewelled sockets by implicit', () => {
    const payload = readData<CompactBaseItemsPayload>('bases');
    const bases = { ...payload.bases };
    for (const name of ['Runeforged Shortsword', 'Runeforged Arced Blade', 'Montante']) {
      const key = name + (name === 'Montante' ? ' (Bejewelled)' : ' (#2)');
      bases[key] = { ...bases[name], bid: 'Synthetic/' + key, w: [123, 456, 1.5, 5, 'Sword', 1], jsk: 1, sk: 1 };
    }
    registerBaseItems({ ...payload, bases });
    try {
      for (const name of ['Runeforged Shortsword', 'Runeforged Arced Blade', 'Montante']) {
        const b = build();
        const parent = equip(b, 'Weapon 1', name, name === 'Montante'
          ? { implicits: ['Bejewelled'] } : { baseTypeId: 'Synthetic/' + name + ' (#2)' });
        expect(resolveItemEffectiveStats(parent, 'poe2').weaponStats?.physicalMin).toBe(123);
        equip(b, 'Weapon 1 Jewel Socket 1', 'Ruby');
        equip(b, 'Weapon 1 Jewel Socket 2', 'Ruby');
        expect(collectExtraSocketedEquipment(b).map(x => x.slot)).toEqual(['Weapon 1 Jewel Socket 1']);
        parent.jewelSocketCount = 0;
        expect(collectExtraSocketedEquipment(b)).toEqual([]);
      }
    } finally {
      registerBaseItems(payload);
    }
  });
  it('keeps Hollow Palm active for both attacks when swapping main groups', () => {
    const b = build('playerdefaultquarterstaff');
    b.classId = 'Monk';
    b.tree.allocatedNodeIds = [64601];
    equip(b, 'Body Armour', 'Wayfarer Jacket', { slotType: 'Body Armour' });
    b.skills.push(group('icestrike'));
    expect(runCalcSetup(b).db.getEvalContext().conditions.UsingQuarterstaff).toBe(true);
    const totals = b.skills.map(g => {
      b.mainSkillGroupId = g.id;
      const o = calculateBuild(b).offence;
      const row = o.fullDpsBreakdown?.find(r => r.groupId === g.id);
      expect(row?.skillName.en).toBe(o.mainSkillName.en);
      expect(row?.dps).toBeGreaterThan(0);
      expect(row?.dps).toBeCloseTo(o.totalDps, 1);
      return o.fullDps;
    });
    expect(totals[0]).toBe(totals[1]);
  });
  it('recomputes Rawhide Belt and Clasped Sceptre through equipment and weapon set changes', () => {
    const b = build();
    equip(b, 'Belt', 'Rawhide Belt', { implicits: ['Has 2 Charm Slots'] });
    equip(b, 'Weapon 1', 'Clasped Sceptre', { spiritBase: 100 });
    // An explicit non-Spirit quest reward disables the legacy +100 campaign assumption.
    b.tree.allocatedNodeIds = [7855];
    const values = () => [runCalcSetup(b).db.sum('BASE', ['CharmSlots', 'CharmLimit']), calculateBuild(b).defence.spirit];
    expect(values()).toEqual([2, 100]);
    expect(values()).toEqual([2, 100]);
    b.activeWeaponSet = 2;
    expect(values()).toEqual([2, 0]);
    delete b.equipped.Belt;
    expect(values()).toEqual([0, 0]);
    b.activeWeaponSet = 1;
    expect(values()).toEqual([0, 100]);
  });
});

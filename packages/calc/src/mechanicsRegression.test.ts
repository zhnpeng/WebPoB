import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setImmediate } from 'node:timers/promises';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createSamplePoe1Build,
  createSamplePoe2Build,
  createEmptyBuild,
  getGemsForGame,
  setRegisteredGems,
  createDefaultConfig,
  getTreeForGame,
  getGemById,
  getAscendancyStartNodeId,
  getAvailableBloodlinesForTree,
  POE1_BLOODLINE_ASCENDANCIES,
  findShortestPathToNode,
  hydrateCompactTree,
  registerBaseItems,
  registerClusterNotables,
  registerGemsData,
  registerPoe2RunesData,
  registerTreeData,
  registerPassiveMods,
  getPassiveMods,
  resolveBaseItemName,
  type CompactBaseItemsPayload,
  type CompactClusterNotablesPayload,
  type CompactGemsPayload,
  type CompactTreePayload,
  type PassiveStructuredModsPayload,
} from '@webpob/data';
import {
  calculateBuild,
  computeNodePower,
  discoverGrantedSkills,
  pickBestDpsSkillAndWeaponSet,
  canWieldTwoHandedMartialInOneHand,
  canWieldWeaponInOneHand,
  hasCantUseBodyArmour,
  parseModLine,
  resolvePoe2ItemLocalRuneLines,
  resolveSkillGroupPseudoLinks,
  POE2_SPLIT_PERSONALITY_VARIANTS,
  createPoe2SplitPersonalityItem,
  isPoe2SplitPersonalityJewel,
  resolveActiveAlternateClassStarts,
  resolveActiveAlternateClassStartIds,
} from './index.js';
import { computeNodePowerBatch } from './calcBreakdown.js';
import { getWeaponSlotsForSet, KeywordFlag, ModFlag, type Build, type Item, type GemDefinition, type CompiledGemMod } from '@webpob/core';
import { buildToPobXml, parseItemText, xmlToBuild } from '@webpob/codec';
import { localizeStatLine, normalizeStatLineToEn, normalizeStatLineToPoe2En } from '@webpob/i18n';
import { runCalcSetup } from './calcSetup.js';
import { resolveAuraQuality } from './auraAndBuffRuntime.js';
import { primePoe1GemTags, poe1RepeatPlan } from './poe1/gemTagProducersPoe1.js';
import { primePoe2GemTags } from './poe2/gemTagProducersPoe2.js';
import { ModDB, evaluateAttributesTwoPass } from './modDb.js';
import { buildPoe2ConversionMatrix, convertDamage, DMG_BIT } from './damageConversion.js';
import { computeDeflectChance, computeIncomingEvadeChance, runCalcDefence } from './calcDefence.js';
import { evaluatePersistentBuffAndStanceSkills } from './multiPartAndMetaRuntime.js';
import { evaluateSpiritReservations } from './poe2/spiritReservation.js';
import { computeMinionGroupOffence } from './minionOffenceEngine.js';
import { calcActionSpeedMod } from './calcSharedHelpers.js';
import { countPoe2EquipmentAugments, resolveItemEffectiveStats } from './localItem.js';
import { parseModLines } from './modParser.js';
import { scaleModNumericValue } from './equipmentAndFlasks.js';
import { resolveActiveTreeNodes } from './setupTreeCollection.js';
import { prunePoe2OrphanAllocations } from './poe2/jewelAndTreePoe2.js';
import { computePoe1HitEnemyResistance } from './offenceCritAndMitigation.js';
import { registerOracleData, snapshots } from './oracleTestFixtures.js';

import { estimatePoe2EnergySource } from './poe2/poe2MetaTriggers.js';
import { countAffinityTags } from './poe2/poe2Sync2854Affinity.js';
import { buildPoe2TimelessJewelItemText } from './poe2/poe2TimelessJewelFinder.js';

beforeEach(async () => {
  await setImmediate();
});

describe('Leylines level and quality stat merging', () => {
  function damageMods(levelValue: number, qualityValue: number, qualityFlags = 0) {
    const damage: CompiledGemMod = { name: 'Damage', type: 'MORE', value: levelValue, target: 'player',
      flags: 0, keywordFlags: 0, tags: [{ type: 'Condition', var: 'OnLeyline' }] };
    const def: GemDefinition = { id: 'leyline_probe', game: 'poe2', name: { en: 'Leylines', zh: '地脉' },
      category: 'active', color: 'white', tags: ['buff'], stats: [], modFlags: 0, keywordFlags: 0, compiledMods: [damage],
      qualityCompiledMods: [{ ...damage, value: qualityValue, flags: qualityFlags }] };
    return resolveAuraQuality({ def, effLevel: 20, effQuality: 20, isCurseOrMark: false,
      isMark: false, isGolemBuff: false }, new ModDB()).rawCombinedMods?.map(mod => mod.value);
  }

  it('adds matching level and quality contributions before applying MORE once', () => {
    expect(damageMods(29, 0.5)).toEqual([39]);
    expect(damageMods(29, 0.5, ModFlag.Spell)).toEqual([29, 10]);
  });

  it('keeps separate modifiers if the base or merged multiplier would be non-positive', () => {
    expect(damageMods(-100, 0.5)).toEqual([-100, 10]);
    expect(damageMods(-90, -0.5)).toEqual([-90, -10]);
    expect(damageMods(-89, -0.5)).toEqual([-99]);
  });
});

describe('PoE 1 Juggernaut defensive layers (#69–71)', () => {
  beforeAll(() => {
    const data = (name: string) => JSON.parse(fs.readFileSync(new URL(`../../../apps/web/public/data/poe1-${name}.json`, import.meta.url), 'utf8'));
    registerTreeData(hydrateCompactTree(data('tree-3_30')));
    registerGemsData('poe1', data('gems'));
  });

  function juggernaut(...nodes: number[]) {
    const build = createEmptyBuild('poe1');
    build.classId = 'Marauder';
    build.ascendancyId = 'Juggernaut';
    build.tree.treeVersion = '3_30';
    build.tree.allocatedNodeIds = nodes;
    build.config.rawInputs = { enemyCritChance: 0 };
    return build;
  }

  const reduction = 'Gain additional Elemental Damage Reduction equal to half your Chaos Resistance';
  function equipAmulet(build: Build, ...lines: string[]) {
    build.items.amulet = {
      id: 'amulet', name: 'Eternal Damnation', baseName: 'Agate Amulet', slotType: 'Amulet',
      quality: 0, rarity: 'UNIQUE', implicits: [], explicits: [reduction, ...lines],
    };
    build.equipped.Amulet = 'amulet';
  }

  it('caps the combined Endurance, Unrelenting and Eternal Damnation pool while retaining each source', () => {
    const build = juggernaut(56789);
    equipAmulet(build, '+135% to Chaos Resistance');
    build.config.useEnduranceCharges = true;
    build.config.enduranceCharges = 12;
    build.config.customMods = '+9 to Maximum Endurance Charges\n+60% to Fire Resistance';
    const out = calculateBuild(build);
    expect(out.coverage!.unparsedMods.map(mod => mod.text)).not.toContain(reduction);
    const fire = out.defence.mitigationBreakdown!.byType[1]!;
    expect(fire).toMatchObject({ additionalDrPct: 90, uncappedDrPct: 97, totalDrPct: 90, dotTakenMult: 0.1 });
    expect(fire.additionalDrSources).toHaveLength(3);
    expect(fire.additionalDrSources).toEqual(expect.arrayContaining([
      expect.objectContaining({ source: 'Item (Amulet): Eternal Damnation', value: 37 }),
      expect.objectContaining({ source: 'Tree: Unrelenting', value: 12 }),
      expect.objectContaining({ source: 'Endurance Charges (12)', value: 48 }),
    ]));
  });

  it('uses actual Chaos Resistance under Chaos Inoculation and still ignores chaos damage', () => {
    const build = juggernaut(11455);
    equipAmulet(build, '+80% to Chaos Resistance');
    const rows = calculateBuild(build).defence.mitigationBreakdown!.byType;
    expect(rows[1]!.additionalDrPct).toBe(10);
    expect(rows[4]).toMatchObject({ totalTakenMult: 0, dotTakenMult: 0 });
  });

  it('applies the amulet maximum resistance penalty before halving Chaos Resistance', () => {
    const build = juggernaut();
    equipAmulet(build, '+150% to Chaos Resistance', '-5% to all maximum Resistances');
    const { defence } = calculateBuild(build);
    expect(defence.chaosResist).toBe(70);
    expect(defence.mitigationBreakdown!.byType[1]!.additionalDrPct).toBe(35);
  });

  it('overrides all three charge maxima even with explicit counts and extra charges', () => {
    const build = juggernaut(56789);
    equipAmulet(build, '+60% to Chaos Resistance', '{variant:2}Maximum Endurance, Frenzy and Power Charges is 0');
    Object.assign(build.config, {
      usePowerCharges: true, useFrenzyCharges: true, useEnduranceCharges: true,
      powerCharges: 5, frenzyCharges: 5, enduranceCharges: 5, customMods: '+2 to Maximum Endurance Charges',
    });
    const setup = runCalcSetup(build);
    expect(setup).toMatchObject({ maxPower: 0, maxFrenzy: 0, maxEndurance: 0 });
    for (const name of ['Power', 'Frenzy', 'Endurance']) {
      expect(setup.db.getEvalContext().multipliers[name + 'Charge']).toBe(0);
    }
    expect(runCalcDefence(build, setup).defence.mitigationBreakdown!.byType[1]!.additionalDrPct).toBe(0);
  });

  it('applies Unbreakable once on node 53816 and all armour with The Fourth Vow', () => {
    const build = juggernaut(53816);
    build.config.customMods = '+10000 to Armour';
    const chaos = () => calculateBuild(build).defence.mitigationBreakdown!.byType[4]!;
    expect(chaos()).toMatchObject({ appliedArmourPct: 15, appliedArmour: 1500 });
    build.tree.allocatedNodeIds = [];
    build.config.customMods += '\nArmour also applies to Chaos Damage taken from Hits';
    expect(chaos()).toMatchObject({ appliedArmourPct: 100, appliedArmour: 10000 });
  });

  it('removes the full Strength life bonus with The Brass Dome', () => {
    const build = juggernaut();
    build.config.customMods = '+200 to Strength';
    const base = calculateBuild(build).defence;
    build.config.customMods += '\nStrength provides no bonus to Maximum Life';
    expect(calculateBuild(build).defence.life).toBe(base.life - Math.floor(base.str / 2));
  });

  it('excludes Arctic Armour, Tempest Shield and Petrified Blood from increased Aura Effect', () => {
    const build = juggernaut();
    build.config.rawInputs = { conditionStationary: true };
    build.config.customMods = '22% increased effect of Non-Curse Auras from your Skills';
    build.skills = [{ id: 'buff', label: 'Buff', enabled: true, gems: [
      { instanceId: 'arctic', gemId: 'poe1_arcticarmour', level: 21, quality: 0, enabled: true },
      { instanceId: 'tempest', gemId: 'poe1_tempestshield', level: 20, quality: 0, enabled: true },
      { instanceId: 'blood', gemId: 'poe1_petrifiedblood', level: 20, quality: 0, enabled: true },
    ] }];
    const { db } = runCalcSetup(build);
    expect(db.sum('INC', 'AuraEffect')).toBe(22);
    expect(db.more('PhysicalDamageTakenWhenHit')).toBeCloseTo(0.79);
    expect(db.more('FireDamageTakenWhenHit')).toBeCloseTo(0.79);
    expect(db.sum('BASE', 'SpellBlockChance')).toBe(25);
    expect(db.sum('BASE', 'LifeLossBelowHalfPrevented')).toBe(40);
  });

  it('delays 40% of hit life loss once with 63% increased Progenesis effect', () => {
    const build = juggernaut();
    build.items.flask = {
      id: 'flask', name: 'Progenesis', baseName: 'Amethyst Flask', slotType: 'Flask 1', quality: 0,
      rarity: 'UNIQUE', implicits: [], explicits: [
        '63% increased effect', 'When Hit during effect, 25% of Life loss from Damage taken occurs over 4 seconds instead',
      ],
    };
    build.equipped['Flask 1'] = 'flask';
    build.activeFlaskSlots = { 'Flask 1': true };
    const out = calculateBuild(build).defence;
    expect(out.mitigationBreakdown!.activeBuffers?.find(buffer => buffer.id === 'prevented_life_loss'))
      .toMatchObject({ value: '40%', sources: [{ source: 'Flask (Flask 1): Progenesis', value: 40 }] });
    expect(out.maxPhysHitTaken).toBe(Math.round(out.lifeUnreserved / 0.6));
  });
});

describe('PoE 2 Cultivation and Alloy mechanism checks (#64, #65)', () => {
  it('uses complete hundreds of Life for Decay and only grants Damage to DoTs', () => {
    const db = new ModDB();
    db.addMods(parseModLines([
      '7% increased Damage over Time per 100 maximum Life',
      '3% increased Decay inflicted per 100 maximum Life',
    ], 'Focus', { game: 'poe2' }));
    db.setStat('Life', 299);
    expect(db.sum('INC', 'Damage', ModFlag.Hit)).toBe(0);
    expect(db.sum('INC', 'Damage', ModFlag.Dot)).toBe(14);
    expect(db.sum('INC', 'DecayInflicted')).toBe(6);
    db.setStat('Life', 300);
    expect(db.sum('INC', 'DecayInflicted')).toBe(9);
  });

  it('keeps both Runic Ward suffixes conditional and scopes glove speed to attacks', () => {
    const db = new ModDB();
    db.addMods(parseModLines([
      '15% increased Attack Speed while missing Runic Ward',
      '10% of Damage as Extra Fire Damage while you are missing Runic Ward',
    ], 'Equipment', { game: 'poe2' }));
    expect(db.sum('INC', 'Speed', ModFlag.Attack)).toBe(0);
    expect(db.sum('BASE', 'DamageGainAsFire')).toBe(0);
    db.setCondition('MissingWard', true);
    expect(db.sum('INC', 'Speed', ModFlag.Attack)).toBe(15);
    expect(db.sum('INC', 'Speed', ModFlag.Spell)).toBe(0);
    expect(db.sum('BASE', 'DamageGainAsFire')).toBe(10);
  });
});

describe('PoE 2 Infernalist pools and equipment affinities (#59)', () => {
  beforeAll(() => {
    const data = (name: string) => JSON.parse(fs.readFileSync(new URL(`../../../apps/web/public/data/poe2-${name}.json`, import.meta.url), 'utf8'));
    registerTreeData(hydrateCompactTree(data('tree-1_0')));
    registerBaseItems(data('bases'));
  });

  function infernalist() {
    const build = createEmptyBuild('poe2');
    build.classId = 'Witch';
    build.ascendancyId = 'Infernalist';
    build.level = 96;
    build.tree.treeVersion = '1_0';
    // Altered Flesh and the Life nodes leading to Gaze and Will.
    build.tree.allocatedNodeIds = [54447, 46213, 32699, 7793, 18348, 19482, 8854];
    return build;
  }

  it('uses maximum Life once for Gaze, Hand and Will, including Hand ES converted to Mana', () => {
    const build = infernalist();
    build.tree.allocatedNodeIds.push(46016); // Life before Hand
    build.config.customMods = '+100 to maximum Energy Shield';
    const base = calculateBuild(build).defence;
    build.tree.allocatedNodeIds.push(36564, 24039, 46644);
    const pools = calculateBuild(build).defence;
    expect(pools).toMatchObject({
      life: base.life,
      mana: base.mana + Math.floor(base.life / 6),
      energyShield: base.energyShield + Math.floor(base.life / 8),
      spirit: base.spirit + Math.floor(base.life / 25),
    });
    build.config.customMods += '\nConvert 100% of maximum Energy Shield to maximum Mana';
    const converted = calculateBuild(build).defence;
    expect(converted).toMatchObject({ life: base.life, mana: pools.mana + pools.energyShield, energyShield: 0, spirit: pools.spirit });

    build.config.customMods += '\n+25% to Chaos Resistance\nConvert 1% of maximum Life to twice as much Armour per 1% Chaos Resistance above 0%';
    const final = calculateBuild(build).defence;
    expect(final.life).toBe(Math.round(base.life * 0.75));
    expect(final).toMatchObject({
      mana: base.mana + base.energyShield + Math.floor(final.life / 6) + Math.floor(final.life / 8),
      spirit: base.spirit + Math.floor(final.life / 25),
      energyShield: 0,
    });
  });

  it('counts seven untagged Mana items and one Evasion item without reapplying Neural catalysts', () => {
    const build = infernalist();
    build.tree.allocatedNodeIds.push(46644, 44871, 56216, 9485, 60685, 1826, 39037, 11672, 40783, 15358, 10320, 14548, 3443, 55180, 28544);
    // The path to the socket supplies 10 ES. Eldritch Battery converts 1449 base ES in total.
    build.config.customMods = [
      '+309 to maximum Life', '+239 to Intelligence', '+121 to Spirit', '+1439 to maximum Energy Shield',
      'Convert 100% of maximum Energy Shield to maximum Mana', '21% increased maximum Mana',
    ].join('\n');
    const gear = [
      ['Weapon 1', 'Ashen Staff', '+174 to maximum Mana', '101% increased Mana Regeneration Rate'],
      ['Helmet', 'Rusted Greathelm', '+133 to maximum Mana'],
      ['Body Armour', 'Rusted Cuirass', '{rune}40% increased Armour, Evasion and Energy Shield', '10% of Damage is taken from Mana before Life'],
      ['Gloves', 'Stocky Mitts', '+101 to maximum Mana'],
      ['Boots', 'Rough Greaves', '+104 to maximum Mana'],
      ['Amulet', 'Gold Amulet', '44% increased Evasion Rating'],
      ['Belt', 'Heavy Belt', '{rune}29% of Damage is taken from Mana before Life'],
      ['Ring 1', 'Gold Ring', '7% increased maximum Mana', '+213 to maximum Mana', '7% increased maximum Mana'],
      ['Ring 2', 'Gold Ring', '+206 to maximum Mana', '7% increased maximum Mana'],
    ] as const;
    for (const [slot, base, ...lines] of gear) {
      const catalyst = slot.startsWith('Ring') ? ['Catalyst: Neural', 'CatalystQuality: 20'] : [];
      const item = parseItemText([
        'Rarity: RARE', 'Test Reserve', base, ...catalyst, slot === 'Ring 1' ? 'Implicits: 1' : 'Implicits: 0', ...lines,
      ].join('\n'), slot, 'poe2')!;
      build.items[item.id] = item;
      build.equipped[slot] = item.id;
    }
    const counts = countAffinityTags(Object.values(build.items));
    expect(counts.get('mana')).toBe(7);
    expect(counts.get('evasion')).toBe(1);
    expect(calculateBuild(build).defence.mana).toBe(4689);
    build.tree.allocatedNodeIds.push(36564); // Beidat's Gaze
    const before = calculateBuild(build).defence;
    const jewel = parseItemText([
      'Rarity: UNIQUE', "Pale Sovereign's Demand", 'Diamond', 'Implicits: 0',
      'Grants Lesser Elusion Affinity', 'Grants Moderate Anima Affinity', 'Grants Greater Anima Affinity',
    ].join('\n'), 'jewel', 'poe2')!;
    build.items[jewel.id] = jewel;
    build.tree.socketedJewels = { 28544: jewel.id };
    const after = calculateBuild(build).defence;
    // Anima adds 60 base Mana and raises the increase from 42% to 52%.
    expect(before.mana).toBe(5072);
    expect(after).toMatchObject({ life: 1625, lifeUnreserved: 552, int: 254, spirit: 216, mana: 5521 });
  });

  it('unlocks only the tiers supplied by distinct equipped items', () => {
    const db = new ModDB();
    for (const name of ['Lesser Elusion', 'Moderate Anima', 'Greater Anima']) {
      db.addMods(parseModLine(`Grants ${name} Affinity`, 'Jewel', { game: 'poe2' }));
    }
    for (let count = 0; count <= 7; count++) {
      db.setMultiplier('AffinityItemmana', count);
      db.setMultiplier('AffinityItemevasion', count);
      expect(db.sum('BASE', 'Mana')).toBe(count >= 1 ? 60 : 0);
      expect(db.sum('INC', 'Mana')).toBe(count >= 5 ? 10 : count >= 2 ? 4 : 0);
      expect(db.sum('INC', 'ManaRecoveryRate')).toBe(count >= 6 ? 28 : count >= 4 ? 8 : 0);
      expect(db.sum('INC', 'Evasion')).toBe(count >= 1 ? 12 : 0);
      expect(db.sum('BASE', 'Evasion')).toBe(count >= 2 ? 100 : 0);
    }
  });

  it('infers missing affinity tags from stat meaning across all 19 families', () => {
    const item = parseItemText('Rarity: NORMAL\nGold Ring\nImplicits: 0', 'test', 'poe2')!;
    const cases: [string, string][] = [
      ['10% of Damage is taken from Mana before Life', 'life mana'],
      ['20% of Damage taken Recouped as Mana', 'life mana'],
      ['20% of Damage taken Recouped as Life', 'life'],
      ['+20 to maximum Life', 'life'], ['10% increased Life Regeneration Rate', 'life'],
      ['Regenerate 5 Life per second', 'life'], ['1% of Damage Leeched as Life', 'life'],
      ['Leeches 5% of Physical Damage as Life', 'life attack physical'],
      ['+10 Life on Kill', 'life'], ['10% reduced Life Cost', 'life'],
      ['Break 60% increased Armour', ''], ['50% increased Armour Break Duration', ''],
      ['Break Armour equal to 2% of Physical Damage dealt', 'physical'],
      ['+100 to Armour', 'armour'], ['10% increased Armour', 'armour'],
      ['+10 to Deflection Rating', 'evasion'], ['+10 to maximum Energy Shield', 'energy_shield'],
      ['+10% to all Elemental Resistances', 'fire cold lightning resistance'],
      ['+10% to Chaos Resistance', 'chaos resistance'], ['5% increased Cast Speed', 'caster speed'],
      ['5% increased Attack Speed', 'attack speed'], ['5% increased Movement Speed', 'speed'],
      ['5% increased Skill Speed', 'speed'], ['5% increased Cooldown Recovery Rate', ''],
      ['Spells have 10% increased Cooldown Recovery Rate', 'caster'],
      ['10% increased Spell Critical Hit Chance', 'caster critical'], ['+100 to Accuracy Rating', 'attack'],
      ['Minions in your Presence deal 10% increased Damage', 'minion aura'],
      ['Companions have 5% increased Aura Effect', 'minion aura'], ['10% increased Curse Effect', 'curse'],
      ['10% increased Mark Effect', 'curse'], ['10% chance to Ignite', 'ailment fire'],
      ['10% increased Chill and Freeze Duration', 'ailment cold'],
      ['10% chance to Shock', 'ailment lightning'], ['10% increased Bleeding Damage', 'ailment physical'],
      ['10% chance to Poison', 'ailment chaos'], ['10% increased Effect of Withered', 'ailment chaos'],
      ['10% increased Decay Duration', 'ailment chaos'], ['10% increased Ailment Duration', 'ailment'],
      ['Grants Skill: Level 20 Fireball', ''], ['Has 2 Charm Slots', ''], ['Allocates Mana Flow', ''],
      ['Can roll Caster modifiers', ''], ['+10% to Maximum Quality', ''],
    ];
    for (const [line, tags] of cases) {
      expect([...countAffinityTags([{ ...item, explicits: [line] }]).keys()].sort(), line).toEqual(tags.split(' ').filter(Boolean).sort());
    }
    const added = { ...item, explicits: ['Adds 1 to 2 Cold Damage'] };
    expect(countAffinityTags([added]).has('attack')).toBe(false);
    expect(countAffinityTags([{ ...added, baseName: 'Vampiric Longsword', slotType: 'Weapon 1' }]).has('attack')).toBe(true);
  });

  it('honours existing metadata, counts corruption enchants and reflected slot entries (#3104), and ignores runes, bonded lines and inactive variants', () => {
    const item: Item = {
      id: 'ring', name: 'Ring', baseName: 'Gold Ring', quality: 0, rarity: 'RARE', slotType: 'Ring 1', variant: 1,
      implicits: ['+10 to maximum Mana'], explicits: [
        '{tags:caster}+10 to maximum Life', '{variant:2}+100 to Armour', '{rune}+1 to maximum Mana',
        '{enchant}+10% to Chaos Resistance', '{buff}+10 to Accuracy Rating', '{classRequirement}Cast Speed',
        'Bonded: +50 to maximum Mana', '10% increased Spell Damage', '10% increased Evasion Rating',
        '+100 to maximum Mana', '+10% to Fire Resistance',
      ],
      modLines: [
        { line: '+10 to maximum Mana', bucket: 'implicit', modTags: ['critical'] },
        { line: '+100 to Armour', bucket: 'explicit', modTags: ['armour'] },
        { line: '10% increased Spell Damage', bucket: 'rune' },
        { line: '10% increased Evasion Rating', bucket: 'explicit', bonded: true },
        { line: '{variant:2}+100 to maximum Mana', bucket: 'explicit' },
        { line: '{tags:caster}+10% to Fire Resistance', bucket: 'explicit' },
      ],
    };
    expect(countAffinityTags([item])).toEqual(new Map([
      ['critical', 1], ['caster', 1], ['chaos', 1], ['resistance', 1],
    ]));
    expect(countAffinityTags([item, item])).toEqual(new Map([
      ['critical', 2], ['caster', 2], ['chaos', 2], ['resistance', 2],
    ]));
    expect(countAffinityTags([
      { ...item, id: 'flask', slotType: 'Flask 1' }, { ...item, id: 'charm', slotType: 'Charm 1' },
      { ...item, id: 'jewel', baseName: 'Diamond', slotType: 'Any' },
    ]).size).toBe(0);
  });

  it('matches upstream PoB2 Affinity tags and threshold bonuses when inline {tags:...} are stripped', () => {
    const affinitySet = new Set([
      'energy_shield', 'mana', 'life', 'evasion', 'armour', 'resistance', 'speed', 'caster', 'attack',
      'critical', 'minion', 'aura', 'curse', 'ailment', 'fire', 'cold', 'lightning', 'physical', 'chaos',
    ]);
    const affinityOnly = (counts: Map<string, number>) =>
      [...counts.keys()].filter(tag => affinitySet.has(tag)).sort();

    const rareComparisons: Array<[string, string, string]> = [
      ['Gold Ring', '{tags:resource,life,mana}10% of Damage is taken from Mana before Life', 'life mana'],
      ['Gold Amulet', '{tags:resource,life,mana}20% of Damage taken Recouped as Mana', 'life mana'],
      ['Corroded Longsword', 'Break 60% increased Armour', ''],
      ['Corroded Longsword', '{tags:resource,life,physical,attack}Leeches 5% of Physical Damage as Life', 'attack life physical'],
    ];
    for (const [base, taggedLine, expected] of rareComparisons) {
      const untaggedLine = taggedLine.replace(/\{tags:[^}]*\}/i, '');
      const slot = base.includes('Longsword') ? 'Weapon 1' : base.includes('Amulet') ? 'Amulet' : 'Ring 1';
      const taggedItem = parseItemText(`Rarity: RARE\nTagged\n${base}\nImplicits: 0\n${taggedLine}`, slot, 'poe2')!;
      const untaggedItem = parseItemText(`Rarity: RARE\nUntagged\n${base}\nImplicits: 0\n${untaggedLine}`, slot, 'poe2')!;
      expect(affinityOnly(countAffinityTags([untaggedItem])), untaggedLine).toEqual(expected.split(' ').filter(Boolean));
      expect(affinityOnly(countAffinityTags([untaggedItem])), untaggedLine).toEqual(affinityOnly(countAffinityTags([taggedItem])));
    }

    // Threshold parity: MoM ring unlocks Lesser Vitae (+30 Life); Break Armour sword does NOT unlock Lesser Impact.
    const evalAffinity = (affinityName: string, parsedItem: Item) => {
      const db = new ModDB();
      db.addMods(parseModLine(`Grants ${affinityName} Affinity`, 'Jewel', { game: 'poe2' }));
      for (const [tag, count] of countAffinityTags([parsedItem])) {
        db.setMultiplier('AffinityItem' + tag, count);
      }
      return db;
    };
    const momRing = parseItemText('Rarity: RARE\nMoM\nGold Ring\nImplicits: 0\n10% of Damage is taken from Mana before Life', 'Ring 1', 'poe2')!;
    expect(evalAffinity('Lesser Vitae', momRing).sum('BASE', 'Life')).toBe(30);
    const breakSword = parseItemText('Rarity: RARE\nCracking\nCorroded Longsword\nImplicits: 0\nBreak 60% increased Armour', 'Weapon 1', 'poe2')!;
    expect(evalAffinity('Lesser Impact', breakSword).sum('INC', 'PhysicalDamage')).toBe(0);

    // Agnar unique tagged vs untagged parity (no spurious resistance or ailment tag).
    const agnarTagged = parseItemText([
      'Rarity: UNIQUE', 'Agnar', 'Vampiric Longsword', 'Implicits: 2',
      'Grants Skill: Level 20 Fangs of Agnar',
      '{tags:resource,life,physical,attack}Leeches 10% of Physical Damage as Life',
      '{tags:elemental_damage,damage,elemental,cold,attack}Hits with this Weapon have 2 to 6 Added Cold Damage per Player Level',
      '{tags:attack,critical}+6% to Critical Hit Chance',
      '{tags:damage,attack,critical}+15% to Critical Damage Bonus',
      '{tags:elemental_damage,damage,elemental,cold,attack}Hits with this Weapon Penetrate 50% Cold Resistance against Frozen Enemies',
      '72% increased Immobilisation Buildup',
      '{tags:elemental,cold}Life Leech recovers based on your Cold damage as well as Physical damage',
    ].join('\n'), 'Weapon 1', 'poe2')!;
    const agnarUntagged = parseItemText([
      'Rarity: UNIQUE', 'Agnar', 'Vampiric Longsword', 'Implicits: 2',
      'Grants Skill: Level 20 Fangs of Agnar',
      'Leeches 10% of Physical Damage as Life',
      'Hits with this Weapon have 2 to 6 Added Cold Damage per Player Level',
      '+6% to Critical Hit Chance',
      '+15% to Critical Damage Bonus',
      'Hits with this Weapon Penetrate 50% Cold Resistance against Frozen Enemies',
      '72% increased Immobilisation Buildup',
      'Life Leech recovers based on your Cold damage as well as Physical damage',
    ].join('\n'), 'Weapon 1', 'poe2')!;
    expect(affinityOnly(countAffinityTags([agnarUntagged]))).toEqual(['attack', 'cold', 'critical', 'life', 'physical']);
    expect(affinityOnly(countAffinityTags([agnarUntagged]))).toEqual(affinityOnly(countAffinityTags([agnarTagged])));
  });
});

describe('PoE 2 Agnar weapon hits and leech (#58)', () => {
  beforeAll(() => {
    const data = (name: string) => JSON.parse(fs.readFileSync(new URL(`../../../apps/web/public/data/poe2-${name}.json`, import.meta.url), 'utf8'));
    registerTreeData(hydrateCompactTree(data('tree-1_0')));
    registerGemsData('poe2', data('gems'));
    registerBaseItems(data('bases'));
  });

  const coldLeech = 'Life Leech recovers based on your Cold damage as well as Physical damage';
  function setup(gemId = 'poe2_eviscerate') {
    const build = createEmptyBuild('poe2');
    build.classId = 'Duelist';
    build.level = 94;
    build.tree.treeVersion = '1_0';
    build.tree.allocatedNodeIds = [47175];
    build.activeWeaponSet = 2;
    const agnar = parseItemText(`Rarity: UNIQUE
Agnar
Vampiric Longsword
Implicits: 2
Grants Skill: Level 20 Fangs of Agnar
Leeches 10% of Physical Damage as Life
Hits with this Weapon have 2 to 6 Added Cold Damage per Player Level
+6% to Critical Hit Chance
+15% to Critical Damage Bonus
Hits with this Weapon Penetrate 50% Cold Resistance against Frozen Enemies
75% increased Immobilisation Buildup
${coldLeech}`, 'agnar', 'poe2')!;
    const plain = parseItemText('Rarity: NORMAL\nVampiric Longsword\nImplicits: 0', 'plain', 'poe2')!;
    build.items = { agnar, plain };
    build.equipped = { 'Weapon 1': 'plain', 'Weapon 1 Swap': 'agnar' };
    build.skills = [{ id: 'main', enabled: true, label: gemId, weaponSets: [2],
      gems: [{ instanceId: 'g', gemId, level: 20, quality: 0, enabled: true }] }];
    build.mainSkillGroupId = 'main';
    build.config = { ...build.config, enemyLevel: 82, enemyIsBoss: 'Pinnacle', enemyArmour: 8063,
      enemyEvasion: 1125, enemyColdResist: 50, enemyShocked: false, usePowerCharges: false,
      useFrenzyCharges: true, frenzyCharges: 3, rawInputs: {
        useFrenzyCharges: true, overrideFrenzyCharges: 3, conditionEnemyFrozen: true,
      } };
    return { build, agnar, plain };
  }
  const row = (out: ReturnType<typeof calculateBuild>, label: string) => out.breakdowns.find(r => r.label === label)?.total;

  it.each(['poe2_eviscerate', 'poe2_fangsofagnar'])('scales non-local cold and typed leech on %s', gemId => {
    const { build, agnar } = setup(gemId);
    // Meet the level 20 item-granted skill's requirements in the LuaJIT probe.
    if (gemId === 'poe2_fangsofagnar') build.config.customMods = '+300 to all Attributes';
    const context = runCalcSetup(build);
    runCalcDefence(build, context);
    const { db } = context;
    db.setEvalContext({ ...db.getEvalContext(), skillTypes: { Attack: true } });
    const flags = ModFlag.Attack | ModFlag.Hit;
    expect(db.sum('BASE', 'ColdMin', flags)).toBe(188);
    expect(db.sum('BASE', 'ColdMax', flags)).toBe(564);
    expect(db.sum('BASE', 'PhysicalDamageLifeLeech', flags)).toBe(10);
    expect(db.sum('BASE', 'PhysicalDamageLifeLeech', ModFlag.Spell | ModFlag.Hit)).toBe(0);
    db.setCondition('OffHandAttack', true);
    expect(db.sum('BASE', 'PhysicalDamageLifeLeech', flags)).toBe(0);
    const frozen = calculateBuild(build);
    expect(Boolean(frozen.offence.showAverage)).toBe(gemId === 'poe2_fangsofagnar');
    expect(row(frozen, 'Cold Penetration & Enemy Res')).toBe(50);
    expect(frozen.offence.damageByType.Cold.min).toBeGreaterThan(188);
    expect(frozen.defence.lifeLeechRate).toBeGreaterThan(0);
    expect(row(frozen, 'Life Leech Rate')).toBe(frozen.defence.lifeLeechRate);
    if (gemId === 'poe2_fangsofagnar') {
      expect(row(frozen, 'Life Leech per Hit')).toBe(18.46);
      expect(frozen.defence.lifeLeechRate).toBe(18.46);
    }
    build.config.customMods += '\n100% increased Elemental Damage';
    expect(calculateBuild(build).offence.damageByType.Cold.average).toBeGreaterThan(frozen.offence.damageByType.Cold.average);
    build.config.customMods = build.config.customMods.replace('\n100% increased Elemental Damage', '');
    agnar.explicits.push('Has 100% increased Elemental Damage');
    expect(calculateBuild(build).offence.damageByType.Cold).toEqual(frozen.offence.damageByType.Cold);
    agnar.explicits = agnar.explicits.filter(line => line !== coldLeech);
    const physical = calculateBuild(build);
    expect(physical.defence.lifeLeechRate).toBeGreaterThan(0);
    expect(physical.defence.lifeLeechRate!).toBeLessThan(frozen.defence.lifeLeechRate! / 10);
    build.config.rawInputs!.conditionEnemyFrozen = false;
    const thawed = calculateBuild(build);
    expect(row(thawed, 'Cold Penetration & Enemy Res')).toBe(0);
    expect(thawed.offence.damageByType.Cold.average).toBeLessThan(physical.offence.damageByType.Cold.average);
    expect(thawed.defence.lifeLeechRate).toBe(physical.defence.lifeLeechRate);
  });

  it('does not leech from Frostbolt or apply weapon hit bonuses to a spell', () => {
    const { build } = setup('poe2_frostbolt');
    const result = calculateBuild(build);
    expect(result.offence.damageByType.Cold.average).toBeGreaterThan(0);
    expect(row(result, 'Cold Penetration & Enemy Res')).toBe(0);
    expect(result.defence.lifeLeechRate ?? 0).toBe(0);
  });

  it('takes leech and recovery rows from the skill set in both directions', () => {
    const { build, agnar } = setup('poe2_fangsofagnar');
    agnar.explicits.push('Leeches 5% of Physical Damage as Mana', '5% of Physical Damage Leeched as Energy Shield');
    const expected = calculateBuild(build);
    expect(expected.defence.manaLeechRate).toBeGreaterThan(0);
    expect(expected.defence.esLeechRate).toBeGreaterThan(0);
    build.activeWeaponSet = 1;
    const swapped = calculateBuild(build);
    expect(swapped.offence.damageByType.Cold).toEqual(expected.offence.damageByType.Cold);
    for (const key of ['lifeLeechRate', 'manaLeechRate', 'esLeechRate'] as const) {
      expect(swapped.defence[key]).toBe(expected.defence[key]);
    }
    const recovery = (out: typeof swapped) => out.breakdowns.filter(r => r.label.includes('Leech'));
    expect(recovery(swapped)).toEqual(recovery(expected));
    build.skills[0]!.weaponSets = [1];
    build.skills[0]!.gems[0]!.gemId = 'poe2_eviscerate';
    const plain = calculateBuild(build);
    build.activeWeaponSet = 2;
    const other = calculateBuild(build);
    expect(other.offence.hitDps).toBeGreaterThan(0);
    expect(other.offence.damageByType.Cold.average).toBe(0);
    expect(other.offence.critChance).toBe(plain.offence.critChance);
    expect(other.offence.critMultiplier).toBe(200);
    expect(row(other, 'Cold Penetration & Enemy Res') ?? 0).toBe(0);
    expect(other.defence.lifeLeechRate ?? 0).toBe(0);
    expect(other.defence.esLeechRate ?? 0).toBe(0);
    expect(other.defence.manaLeechRate ?? 0).toBe(0);
    expect(recovery(other)).toEqual([]);
  });

  it('matches LuaJIT Giant’s Blood per-hand damage and strongest active leech in both orders', () => {
    const { build, agnar, plain } = setup();
    build.level = 90;
    build.config.customMods = "Giant's Blood";
    plain.quality = agnar.quality = 20;
    agnar.explicits[0] = 'Adds 3 to 6 Cold Damage to Hits with this Weapon per Player Level';
    agnar.explicits = agnar.explicits.map(line => line.replace('against Frozen Enemies', 'of Frozen Enemies'));
    build.equipped = { 'Weapon 1 Swap': 'agnar', 'Weapon 2 Swap': 'plain' };
    const main = calculateBuild(build);
    build.equipped = { 'Weapon 1 Swap': 'plain', 'Weapon 2 Swap': 'agnar' };
    const off = calculateBuild(build);
    // Both weapons hit per Eviscerate attack in 0.28.0.
    expect(main.offence.hitDps).toBe(7210.52);
    expect(main.offence.averageBurstHits).toBe(18);
    expect(main.offence.averageBurstDamage).toBeCloseTo(10505.00448, 4);
    expect(off.offence.hitDps).toBe(main.offence.hitDps);
    expect(off.offence.damageByType).toEqual(main.offence.damageByType);
    expect(row(main, 'Life Leech Base · Off hand')).toBe(0);
    expect(row(off, 'Life Leech Base · Main hand')).toBe(0);
    for (const result of [main, off]) {
      expect(result.offence.critChance).toBe(6.4);
      expect(result.offence.critMultiplier).toBe(208);
      expect(row(result, 'Cold Penetration & Enemy Res')).toBe(50);
      expect(result.defence.lifeLeechRate).toBe(13.95);
      for (const label of ['Base & Added Damage', 'Cold Penetration & Enemy Res']) {
        expect(result.breakdowns.find(r => r.label === label)?.sources.some(s => s.source.includes('Agnar'))).toBe(true);
      }
    }
  });

  it('converts physical leech for all resources and disables only the replaced type', () => {
    const { build, agnar } = setup();
    agnar.explicits = agnar.explicits.filter(line => line !== coldLeech);
    agnar.explicits.push('10% of Physical Damage Leeched as Mana', 'Leeches 10% of Physical Damage as Energy Shield');
    build.config.customMods = 'Leech Recovery is based on Elemental damage instead of Physical damage';
    const cold = calculateBuild(build);
    expect(cold.defence.lifeLeechRate).toBeGreaterThan(0);
    expect(cold.defence.manaLeechRate).toBe(cold.defence.lifeLeechRate);
    expect(cold.defence.esLeechRate).toBe(cold.defence.lifeLeechRate);
    build.config.customMods = 'Energy Shield Leech recovers based on your Chaos damage instead of Physical damage';
    const chaos = calculateBuild(build);
    expect(chaos.defence.esLeechRate ?? 0).toBe(0);
    expect(chaos.defence.lifeLeechRate).toBeGreaterThan(0);
    expect(chaos.defence.lifeLeechRate!).toBeLessThan(cold.defence.lifeLeechRate!);
    expect(parseModLine('7% of Fire Damage Leeched as Life', 'Test', { game: 'poe2' })[0]?.name).toBe('FireDamageLifeLeech');
    expect(parseModLine('7% of Fire Damage Leeched as Life', 'Test', { game: 'poe1' })[0]?.name).toBe('LifeLeech');
  });

  it('caps leechable hit damage at 40,000 without a maximum life cap', () => {
    const { build } = setup();
    build.config.enemyLevel = 30;
    build.config.customMods = 'Adds 100000 to 100000 Cold Damage to Attacks\nDeal no Physical Damage';
    expect(calculateBuild(build).defence.lifeLeechRate).toBe(4000);
    build.config.enemyLevel = 82;
    expect(calculateBuild(build).defence.lifeLeechRate).toBe(273.6);
  });

  it('applies immobilisation buildup to freeze frequency', () => {
    const { build, agnar } = setup();
    const offence = calculateBuild(build).offence;
    const rate = () => estimatePoe2EnergySource({ def: getGemById('poe2', 'poe2_eviscerate')!, offence,
      db: runCalcSetup(build).db, enemyLevel: 82, attackHitRate: 5 }).freezeRate!;
    const boosted = rate();
    agnar.explicits = agnar.explicits.filter(line => !line.includes('Immobilisation'));
    expect(boosted).toBeGreaterThan(rate());
  });

  it('scopes PoE 2 "Leeches ... Damage as Mana" on quivers (The Thaumic Draw) to attacks and excludes spells', () => {
    const buildWithQuiver = (leechLine?: string) => {
      const build = createEmptyBuild('poe2');
      build.classId = 'Ranger';
      build.level = 90;
      build.tree.treeVersion = '1_0';
      build.config = { ...build.config, enemyLevel: 82 };
      const bow = parseItemText('Rarity: NORMAL\nShortbow\nImplicits: 0', 'bow', 'poe2')!;
      const quiverLines = [
        'Rarity: UNIQUE',
        'The Thaumic Draw',
        'Volant Quiver',
        'Implicits: 0',
        ...(leechLine ? [leechLine] : []),
        'Mana Leech recovers based on Lightning Damage as well as Physical Damage',
      ];
      const quiver = parseItemText(quiverLines.join('\n'), 'quiver', 'poe2')!;
      build.items = { bow, quiver };
      build.equipped = { 'Weapon 1': 'bow', 'Weapon 2': 'quiver' };
      return build;
    };

    const evalManaLeech = (gemId: string, leechLine?: string) => {
      const build = buildWithQuiver(leechLine);
      build.skills = [{
        id: 'main',
        enabled: true,
        label: gemId,
        weaponSets: [1],
        gems: [{ instanceId: 'g', gemId, level: 20, quality: 0, enabled: true }],
      }];
      build.mainSkillGroupId = 'main';
      return calculateBuild(build).defence.manaLeechRate ?? 0;
    };

    expect(parseModLine('Leeches 8% of Physical Damage as Mana', 'quiver', { game: 'poe2' })[0]?.flags).toBe(ModFlag.Attack);

    for (const spellGem of ['poe2_bonecage', 'poe2_spark']) {
      expect(evalManaLeech(spellGem, 'Leeches 8% of Physical Damage as Mana')).toBe(0);
      expect(evalManaLeech(spellGem, 'Leech 8% of Physical Attack Damage as Mana')).toBe(0);
      expect(evalManaLeech(spellGem)).toBe(0);
    }

    const attackOriginal = evalManaLeech('poe2_lightningarrow', 'Leeches 8% of Physical Damage as Mana');
    const attackExplicit = evalManaLeech('poe2_lightningarrow', 'Leech 8% of Physical Attack Damage as Mana');
    expect(attackOriginal).toBeGreaterThan(0);
    expect(attackOriginal).toBe(attackExplicit);
    expect(evalManaLeech('poe2_lightningarrow')).toBe(0);
  });
});

describe("PoE 2 Treefingers Giant's Blood 2H + Shield (#55)", () => {
  const dataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../apps/web/public/data');
  const tree = hydrateCompactTree(JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-tree-1_0.json'), 'utf8')));
  beforeAll(() => {
    registerTreeData(tree);
    registerGemsData('poe2', JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-gems.json'), 'utf8')));
    registerBaseItems(JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-bases.json'), 'utf8')));
  });

  function warrior(set: 1 | 2 | 3 = 1) {
    const build = createEmptyBuild('poe2');
    build.classId = 'Warrior';
    build.level = 90;
    build.activeWeaponSet = set;
    build.tree.treeVersion = tree.version;
    // Explicit Gembloom Skull reward keeps the legacy campaign Life bonus out of the fixture.
    build.tree.allocatedNodeIds = [47175, 46213];
    build.config.customMods = "Your Hits can't be Evaded\n+9 to Strength";
    const { main, off } = getWeaponSlotsForSet(set);
    const mace = parseItemText('Rarity: UNIQUE\nMarohi Erqi\nTotemic Greatclub\nRequires: 100 Str, 10 Dex, 5 Int\nImplicits: 0\n650% increased Physical Damage\n35% reduced Attack Speed', 'mace', 'poe2')!;
    const shield = parseItemText("Rarity: UNIQUE\nChernobog's Pillar\nBlacksteel Tower Shield\nRequires: 86 Str\nImplicits: 0\n125% increased Armour\nGain 1% of damage as Fire damage per 1% Chance to Block\n+35% to Fire Resistance\n+26% to Chaos Resistance", 'shield', 'poe2')!;
    const gloves = parseItemText("Rarity: UNIQUE\nTreefingers\nRiveted Mitts\nRequires: 20 Str\nImplicits: 0\nIgnore Strength Requirements of main hand Weapon\nGiant's Blood", 'gloves', 'poe2')!;
    build.items = { [mace.id]: mace, [shield.id]: shield, [gloves.id]: gloves };
    build.equipped = { [main]: mace.id, [off]: shield.id, Gloves: gloves.id };
    build.mainSkillGroupId = 'strike';
    build.skills = [{ id: 'strike', label: 'Mace Strike', enabled: true, gems: [{
      instanceId: 'mace', gemId: 'poe2_playerdefault1hmace', skillIdAttr: 'Melee2HMacePlayer',
      level: 20, quality: 0, enabled: true,
    }] }];
    return { build, gloves, main, off };
  }

  it('applies the whole keystone once and removes shield bonuses and Fire gain when unequipped', () => {
    const { build } = warrior();
    const { db, allAllocatedNodeDefs } = runCalcSetup(build);
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(true);
    expect(canWieldTwoHandedMartialInOneHand(build, allAllocatedNodeDefs)).toBe(true);
    expect(db.entriesByPrefix('GiantsBlood').flatMap(([, mods]) => mods)).toHaveLength(1);
    expect(db.flag('StrLifeHalved')).toBe(true);
    expect(db.more('MartialWeaponAttrReq')).toBe(3);
    const equipped = calculateBuild(build);
    expect(equipped.defence).toMatchObject({ str: 24, life: 1120, armour: 470, blockChance: 26, fireResist: -25, chaosResist: 26 });
    expect(equipped.offence.damageByType.Fire.average).toBeGreaterThan(0);

    delete build.equipped.Gloves;
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(false);
    const bare = calculateBuild(build);
    expect(bare.defence).toMatchObject({ str: 24, life: 1144, armour: 0, blockChance: 0, fireResist: -60, chaosResist: 0 });
    expect(bare.offence.damageByType.Fire.average).toBe(0);
  });

  it.each([1, 2, 3] as const)('waives only main-hand Strength on weapon set %i', set => {
    const { build, gloves, main, off } = warrior(set);
    const stats = runCalcSetup(build).db.getEvalContext().stats;
    expect(stats[`StrRequirementsOn${main}`]).toBe(0);
    expect(stats['StrRequirementsOnWeapon 1']).toBe(0);
    expect(stats[`DexRequirementsOn${main}`]).toBe(30);
    expect(stats[`IntRequirementsOn${main}`]).toBe(15);
    expect(stats[`StrRequirementsOn${off}`]).toBe(86);
    expect(stats.StrRequirementsOnGloves).toBe(20);
    gloves.explicits = ['巨人之血'];
    expect(runCalcSetup(build).db.getEvalContext().stats[`StrRequirementsOn${main}`]).toBe(300);
    expect(calculateBuild(build).defence.blockChance).toBe(26);
  });

  it.each(["Giant's Blood", '巨人之血'])('grants %s from Flesh Crucible only on an active socket', name => {
    const { build, gloves } = warrior();
    delete build.equipped.Gloves;
    const jewel = parseItemText('Rarity: UNIQUE\nFlesh Crucible\nRuby\nImplicits: 0\n' + name, 'jewel', 'poe2')!;
    build.items[jewel.id] = jewel;
    build.tree.socketedJewels = { 26725: jewel.id };
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(false);
    const path = findShortestPathToNode(tree, new Set([47175]), 26725);
    build.tree.weaponSet2NodeIds = path;
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(false);
    expect(calculateBuild(build).defence.blockChance).toBe(0);
    build.tree.weaponSet2NodeIds = [];
    build.tree.weaponSet1NodeIds = path;
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(true);
    expect(calculateBuild(build).defence.blockChance).toBe(26);
    expect(runCalcSetup(build).db.more('MartialWeaponAttrReq')).toBe(3);
    build.config.customMods += '\nAllocates Giant’s Blood';
    expect(runCalcSetup(build).db.more('MartialWeaponAttrReq')).toBe(3);
    build.equipped.Gloves = gloves.id;
    expect(runCalcSetup(build).db.more('MartialWeaponAttrReq')).toBe(3);
  });

  it('honours selected and alternate variants on implicit keystone lines', () => {
    const { build, gloves } = warrior();
    gloves.explicits = [];
    gloves.implicits = ["{variant:2}Giant's Blood"];
    gloves.selectedVariant = 1;
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(false);
    expect(calculateBuild(build).defence.blockChance).toBe(0);
    expect(runCalcSetup(build).db.flag('GiantsBlood')).toBe(false);
    gloves.variantAlts = [2];
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(true);
    expect(calculateBuild(build).defence.life).toBe(1120);
  });

  function expectGiantsBlood(build: Build, waiveStrength: boolean) {
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(true);
    expect(calculateBuild(build).defence).toMatchObject({ blockChance: 26, life: 1120 });
    const { db } = runCalcSetup(build);
    expect(db.entriesByPrefix('GiantsBlood').flatMap(([, mods]) => mods)).toHaveLength(1);
    expect(db.more('MartialWeaponAttrReq')).toBe(3);
    expect(db.getEvalContext().stats).toMatchObject({
      'StrRequirementsOnWeapon 1': waiveStrength ? 0 : 300,
      'DexRequirementsOnWeapon 1': 30,
      'IntRequirementsOnWeapon 1': 15,
    });
  }

  it.each(["Giant's Blood", '巨人之血', 'Allocates Giant’s Blood', "Allocates Giant's Blood", '配置巨人之血', '分配 巨人之血'])(
    'applies custom %s once with or without Treefingers', line => {
      const { build } = warrior();
      build.config.customMods += '\n' + line;
      expectGiantsBlood(build, true);
      delete build.equipped.Gloves;
      expectGiantsBlood(build, false);
    },
  );

  it.each(['Allocates Giant’s Blood', 'Giant’s Blood'])('grants the full keystone from item line %s', line => {
    const { build, gloves } = warrior();
    gloves.explicits = [line];
    expectGiantsBlood(build, false);
  });

  function expectNoGiantsBlood(build: Build) {
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(false);
    expect(calculateBuild(build).defence).toMatchObject({ life: 1144, blockChance: 0 });
    const { db } = runCalcSetup(build);
    expect(db.more('MartialWeaponAttrReq')).toBe(1);
    expect(db.getEvalContext().stats['StrRequirementsOnWeapon 1']).toBe(100);
  }

  it('keeps the Knight’s Squire Gloves separate from player grants and requirements', () => {
    const { build, gloves } = warrior();
    build.ascendancyId = 'Knight';
    delete build.equipped.Gloves;
    build.equipped['Squire Gloves'] = gloves.id;
    expectNoGiantsBlood(build);
  });

  it("removes Geofri's Sanctuary keystone effects when The Bringer of Rain disables the chest", () => {
    const { build } = warrior();
    delete build.equipped.Gloves;
    build.items.chest = parseItemText("Rarity: UNIQUE\nGeofri's Sanctuary\nRevered Vestments\nImplicits: 0\nZealot's Oath", 'chest', 'poe2')!;
    build.items.helm = parseItemText("Rarity: UNIQUE\nThe Bringer of Rain\nDecorated Helm\nImplicits: 0\nCan't use Body Armour", 'helm', 'poe2')!;
    build.equipped['Body Armour'] = 'chest';
    const active = runCalcSetup(build).db;
    build.equipped.Helmet = 'helm';
    const disabled = runCalcSetup(build).db;
    for (const flag of ['ZealotsOath', 'NoEsRecharge']) {
      expect(active.entriesByPrefix(flag).flatMap(([, mods]) => mods)).toHaveLength(1);
      expect(disabled.entriesByPrefix(flag).flatMap(([, mods]) => mods)).toHaveLength(0);
    }
  });

  it.each(['Helmet', 'Body Armour'] as const)('respects variant-dependent disabling of %s', slot => {
    const { build } = warrior();
    delete build.equipped.Gloves;
    const base = slot === 'Helmet' ? 'Decorated Helm' : 'Revered Vestments';
    build.items.gear = parseItemText(`Rarity: RARE\nTest Gear\n${base}\nImplicits: 0\nGiant's Blood\n+100 to maximum Life`, 'gear', 'poe2')!;
    build.equipped[slot] = 'gear';
    const ring = parseItemText('Rarity: RARE\nTest Ring\nIron Ring\nImplicits: 0', 'ring', 'poe2')!;
    ring.explicits = ["{variant:2}Can't use " + slot];
    build.items.ring = ring;
    build.equipped['Ring 1'] = 'ring';
    ring.selectedVariant = 1;
    expect(calculateBuild(build).defence).toMatchObject({ life: 1220, blockChance: 26 });
    ring.variantAlts = [2];
    expectNoGiantsBlood(build);
  });

  it('prevents an incompatible shield from granting Blood Magic or enabling itself', () => {
    const { build } = warrior(3);
    delete build.equipped.Gloves;
    build.items.shield!.explicits = ['Blood Magic'];
    expect(calculateBuild(build).defence).toMatchObject({ mana: 404, blockChance: 0 });
    build.items.shield!.explicits.push("Giant's Blood");
    expectNoGiantsBlood(build);
  });

  it.each([
    ['Crude Bow', 'Fire Quiver', ''],
    ['Crude Bow', 'Withered Wand', 'You can equip a Wand while wielding a Bow'],
    ['Ashen Staff', 'Crystal Focus', 'You can equip a Focus while wielding a Staff'],
    ['Lumbering Talisman', 'Shrine Sceptre', 'You can equip a non-Unique Sceptre while wielding a Talisman'],
  ])('keeps compatible off-hand keystones for %s and %s', (mainBase, offBase, permission) => {
    const { build } = warrior(2);
    delete build.equipped.Gloves;
    build.items.mace = parseItemText(`Rarity: RARE\nTest Main\n${mainBase}\nImplicits: 0`, 'mace', 'poe2')!;
    build.items.shield = parseItemText(`Rarity: RARE\nTest Off\n${offBase}\nImplicits: 0\nBlood Magic`, 'shield', 'poe2')!;
    if (permission) {
      expect(calculateBuild(build).defence.mana).toBe(404);
      build.config.customMods += '\n' + permission;
    }
    expect(calculateBuild(build).defence.mana).toBe(0);
  });

  it.each([
    ['Flesh Crucible', 'Flesh Crucible', true],
    ['Flesh Crucible', 'Flesh Crucible', false],
    ['血肉玄炉', '血肉玄炉', false],
    ['血肉坩堝', '血肉坩堝', true],
    ['血肉坩堝', '血肉坩堝', false],
    ['Flesh Crucible', '血肉坩堝', true],
    ['Flesh Crucible', '血肉坩堝', false],
    ['血肉玄炉', '血肉坩堝', true],
  ] as const)('honours the Flesh Crucible limit across %s / %s (explicitLimit=%s) before granting weapon permission', (firstName, secondName, explicitLimit) => {
    const { build } = warrior();
    delete build.equipped.Gloves;
    const limitLine = explicitLimit ? 'Limited to: 1\n' : '';
    for (const [id, itemName, keystone] of [[15484, firstName, 'Vaal Pact'], [26725, secondName, 'Giant’s Blood']] as const) {
      build.tree.allocatedNodeIds.push(...findShortestPathToNode(tree, new Set([47175]), id));
      build.items[id] = parseItemText(`Rarity: UNIQUE\n${itemName}\nDiamond\n${limitLine}Implicits: 0\n${keystone}`, String(id), 'poe2')!;
    }
    build.tree.socketedJewels = { 15484: '15484', 26725: '26725' };
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(false);
    const dupSetup = runCalcSetup(build);
    expect(dupSetup.db.more('MartialWeaponAttrReq')).toBe(1);
    expect(dupSetup.db.entriesByPrefix('GiantsBlood').flatMap(([, mods]) => mods)).toHaveLength(0);
    const dupOut = calculateBuild(build);
    expect(dupOut.defence.blockChance).toBe(0);
    expect(dupOut.defence.life).toBe(1144);

    delete build.tree.socketedJewels[15484];
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(true);
    const singleSetup = runCalcSetup(build);
    expect(singleSetup.db.more('MartialWeaponAttrReq')).toBe(3);
    const singleOut = calculateBuild(build);
    expect(singleOut.defence.blockChance).toBe(26);
    expect(singleOut.defence.life).toBe(1120);
  });

  it.each([11184, 3367, 62152, 26178, 23960, 39087])('rejects Flesh Crucible in special socket %i', id => {
    const { build } = warrior();
    delete build.equipped.Gloves;
    build.tree.allocatedNodeIds.push(id);
    build.items.jewel = parseItemText("Rarity: UNIQUE\nFlesh Crucible\nRuby\nImplicits: 0\nGiant's Blood", 'jewel', 'poe2')!;
    build.tree.socketedJewels = { [id]: 'jewel' };
    expect(canWieldTwoHandedMartialInOneHand(build)).toBe(false);
    expect(calculateBuild(build).defence.blockChance).toBe(0);
  });
});

describe('PoE 2 grant and ailment regressions', () => {
  it('grants only the selected concoction while the Pathfinder branch is connected', () => {
    const tree = hydrateCompactTree(JSON.parse(fs.readFileSync(
      new URL('../../../apps/web/public/data/poe2-tree-1_0.json', import.meta.url), 'utf8')));
    registerTreeData(tree);
    const build = createEmptyBuild('poe2');
    build.classId = 'Ranger';
    build.ascendancyId = 'Pathfinder';
    build.tree.treeVersion = '1_0';
    build.tree.allocatedNodeIds = [tree.classStartNodeIds.Ranger!, 1583, 49503, 57141];
    const grants = () => discoverGrantedSkills(build).filter(g => g.sourceNodeId === 57141).map(g => g.skillNameRaw);
    expect(grants()).toEqual([]);
    build.tree.masteryEffects[57141] = '58379';
    expect(grants()).toEqual(['Acidic Concoction']);
    build.tree.masteryEffects[57141] = '38004';
    expect(grants()).toEqual(['Explosive Concoction']);
    build.tree.masteryEffects[57141] = '58379';
    build.tree.allocatedNodeIds = build.tree.allocatedNodeIds.filter(id => id !== 49503);
    expect(grants()).toEqual([]);
  });

  it('keeps poison magnitude separate from attack poison chance on quivers', () => {
    const mods = parseModLine('20% increased Magnitude of Poison you inflict', 'Quiver', { game: 'poe2' });
    expect(mods).toEqual([expect.objectContaining({ name: 'PoisonMagnitude', type: 'INC', value: 20 })]);
  });
});

describe('Upstream keystone and mitigation parity', () => {
  const mod = (name: string, value: number | boolean, type: CompiledGemMod['type'] = 'BASE'): CompiledGemMod =>
    ({ name, value, type, flags: 0, keywordFlags: 0 });
  function offence(mods: CompiledGemMod[], stacks = 0, allocatedNodeIds: number[] = [], customMods = '') {
    const original = getGemsForGame('poe2');
    const gem: GemDefinition = { id: 'parity_probe', game: 'poe2', name: { en: 'Parity Probe', zh: '测试' },
      category: 'active', color: 'white', tags: ['Spell', 'Hit', 'Duration'], modFlags: ModFlag.Spell,
      keywordFlags: 0, stats: [], qualityStats: [], baseDamage: { Physical: [100, 100], Fire: [100, 100], Chaos: [100, 100] },
      castTime: 1, baseCritChance: 0, skillData: { FireDot: 100 }, compiledMods: [
        mod('PoisonChance', 100), mod('BleedChance', 100), mod('IgniteChance', 100), ...mods] };
    setRegisteredGems('poe2', [...original, gem]);
    try {
      const build = createEmptyBuild('poe2');
      build.tree.allocatedNodeIds = allocatedNodeIds;
      build.skills = [{ id: 'main', label: '', enabled: true,
        gems: [{ instanceId: 'main', gemId: gem.id, level: 1, quality: 0, enabled: true }] }];
      build.mainSkillGroupId = 'main';
      build.config = { ...build.config, enemyIsBoss: 'None', enemyArmour: 0, enemyEvasion: 0,
        enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist: 0,
        enemyShocked: false, witheredStacks: stacks, customMods };
      return calculateBuild(build).offence;
    } finally { setRegisteredGems('poe2', original); }
  }
  it('leaves chaos hits unchanged by Withered without the keystone, while poison works', () => {
    const base = offence([]), withered = offence([], 10);
    expect(withered.damageByType.Chaos.average).toBe(base.damageByType.Chaos.average);
    expect(base.poisonDps).toBeGreaterThan(0);
    expect(withered.poisonDps).toBeGreaterThan(base.poisonDps);
    expect(base.igniteDps).toBeGreaterThan(0);
    expect(base.bleedDps).toBeGreaterThan(0);
    expect(base.totalDps).toBeGreaterThan(base.hitDps + base.poisonDps + base.igniteDps + base.bleedDps);
  });
  it.each(['flags', 'parsedText'] as const)('Withering Disintegration boosts chaos hits and suppresses every DoT (%s)', mode => {
    const mods = mode === 'flags' ? [mod('WitheredAppliesToChaosHits', true, 'FLAG'), mod('DealNoDoT', true, 'FLAG')] : [];
    const customMods = mode === 'parsedText'
      ? 'Withered you inflict also increases Chaos Hit Damage Taken\nYou deal no Damage over Time'
      : '';
    const base = offence(mods, 0, [], customMods), withered = offence(mods, 10, [], customMods);
    expect(withered.damageByType.Chaos.average / base.damageByType.Chaos.average).toBeCloseTo(1.5);
    for (const result of [base, withered]) {
      expect(result.igniteDps).toBe(0); expect(result.bleedDps).toBe(0); expect(result.poisonDps).toBe(0);
      expect(result.totalDps).toBeCloseTo(result.hitDps, 2);
    }
  });
  it('activates Withering Disintegration only when connected on the 1.0 tree, never from a disconnected orphan node', () => {
    const rawTree = JSON.parse(
      fs.readFileSync(new URL('../../../apps/web/public/data/poe2-tree-1_0.json', import.meta.url), 'utf8'),
    ) as CompactTreePayload;
    registerTreeData(hydrateCompactTree(rawTree));
    const tree = getTreeForGame('poe2', '1_0');
    const keystone = Object.values(tree.nodes).find(n => n.name.en === 'Withering Disintegration');
    expect(keystone).toBeDefined();
    const startId = tree.classStartNodeIds['Ranger'] ?? tree.classStartNodeIds['Witch'] ?? Object.values(tree.classStartNodeIds)[0]!;
    const runOnV1 = (allocatedNodeIds: number[], stacks: number) => {
      const original = getGemsForGame('poe2');
      const gem: GemDefinition = { id: 'parity_probe_v1', game: 'poe2', name: { en: 'Parity Probe', zh: '测试' },
        category: 'active', color: 'white', tags: ['Spell', 'Hit', 'Duration'], modFlags: ModFlag.Spell,
        keywordFlags: 0, stats: [], qualityStats: [], baseDamage: { Physical: [100, 100], Fire: [100, 100], Chaos: [100, 100] },
        castTime: 1, baseCritChance: 0, skillData: { FireDot: 100 }, compiledMods: [
          mod('PoisonChance', 100), mod('BleedChance', 100), mod('IgniteChance', 100)] };
      setRegisteredGems('poe2', [...original, gem]);
      try {
        const build = createEmptyBuild('poe2');
        build.classId = 'Ranger';
        build.tree.treeVersion = '1_0';
        build.tree.allocatedNodeIds = allocatedNodeIds;
        build.skills = [{ id: 'main', label: '', enabled: true,
          gems: [{ instanceId: 'main', gemId: gem.id, level: 1, quality: 0, enabled: true }] }];
        build.mainSkillGroupId = 'main';
        build.config = { ...build.config, enemyIsBoss: 'None', enemyArmour: 0, enemyEvasion: 0,
          enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist: 0,
          enemyShocked: false, witheredStacks: stacks };
        return calculateBuild(build).offence;
      } finally { setRegisteredGems('poe2', original); }
    };
    const base = runOnV1([startId], 0);
    const disconnected = runOnV1([startId, keystone!.id], 10);
    expect(disconnected.damageByType.Chaos.average).toBe(base.damageByType.Chaos.average);
    expect(disconnected.poisonDps).toBeGreaterThan(0);

    const pathToKeystone = findShortestPathToNode(tree, new Set([startId]), keystone!.id);
    expect(pathToKeystone.length).toBeGreaterThan(1);
    const connectedIds = [startId, ...pathToKeystone];
    const connectedBase = runOnV1(connectedIds, 0);
    const connectedWithered = runOnV1(connectedIds, 10);
    expect(connectedWithered.damageByType.Chaos.average / connectedBase.damageByType.Chaos.average).toBeCloseTo(1.5);
    expect(connectedWithered.poisonDps).toBe(0);
    expect(connectedWithered.igniteDps).toBe(0);
    expect(connectedWithered.bleedDps).toBe(0);
  });
  it('uses the effective magnitude of configured Withered', () => {
    const mods = [mod('WitheredAppliesToChaosHits', true, 'FLAG')];
    expect(offence(mods, 10, [], '60% increased Effect of Withered').damageByType.Chaos.average /
      offence(mods).damageByType.Chaos.average).toBeCloseTo(1.8);
  });
  function defence(game: 'poe1' | 'poe2', mods: CompiledGemMod[]) {
    const build = createEmptyBuild(game);
    build.config.rawInputs = { enemyDamageType: 'Spell', enemyPhysicalDamage: 100, enemyFireDamage: 0,
      enemyColdDamage: 0, enemyLightningDamage: 0, enemyChaosDamage: 0, enemyCritChance: 0 };
    const setup = runCalcSetup(build);
    setup.db.addMods(mods.map(m => ({ ...m, source: 'Synthetic parity' })));
    return runCalcDefence(build, setup).defence;
  }
  it.each(['poe1', 'poe2'] as const)('%s preserves its spell block formula and maximum', game => {
    const out = defence(game, [mod('BlockChance', 70), mod('SpellBlockChance', 15), mod('BlockChanceMax', 35)]);
    expect(out.blockChance).toBe(70);
    expect(out.spellBlockChance).toBe(game === 'poe2' ? 85 : 15);
    const scaled = defence(game, [mod('BlockChance', 10), mod('SpellBlockChance', 5), mod('BlockChance', 100, 'INC')]);
    expect(scaled.spellBlockChance).toBe(game === 'poe2' ? 30 : 10);
    const overridden = defence(game, [mod('BlockChance', 90), mod('BlockChanceMax', 60, 'OVERRIDE')]);
    expect(overridden.spellBlockChance).toBe(game === 'poe2' ? 60 : 0);
  });
  it.each(['Shade', 'Totem', 'Companion'])('redirecting 20%% of hits to the nearest %s grants 25%% more EHP', ally => {
    const stat = `DamageTakenFromNearest${ally}BeforeLife`;
    const activeMods = ally === 'Shade' ? [mod('HasActiveShade', true, 'FLAG')] : [];
    const base = defence('poe2', activeMods), redirected = defence('poe2', [...activeMods, mod(stat, 20)]);
    expect(defence('poe2', [...activeMods, mod(stat, 0)])).toEqual(base);
    expect(redirected.maxPhysHitTaken / base.maxPhysHitTaken).toBeCloseTo(1.25, 2);
    expect(redirected.effectiveHitPool / base.effectiveHitPool).toBeCloseTo(1.25, 1);
    expect(defence('poe2', [...activeMods, mod(stat, 200)]).maxPhysHitTaken / base.maxPhysHitTaken).toBeCloseTo(10, 1);
    expect(defence('poe1', [...activeMods, mod(stat, 20)])).toEqual(defence('poe1', activeMods));
  });
  it.each([[-120, 100], [-50, 50], [50, -50]])('PoE 1 inverts %s%% resistance to %s%%', (resist, expected) => {
    expect(computePoe1HitEnemyResistance(resist, { invertEnemyEleRes: true }).effectiveResist).toBeCloseTo(expected);
    const partial = computePoe1HitEnemyResistance(resist, { invertChance: 0.25 });
    expect(partial.effectiveResist).toBeCloseTo(resist * 0.75 + expected * 0.25);
  });
});

describe('Issue #16: PoE 2 Split Personality (AlternateClassStart) & Pathfinder class-start mechanics', () => {
  const dataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../apps/web/public/data');
  const tree = hydrateCompactTree(JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-tree-0_5.json'), 'utf8')) as CompactTreePayload);
  const monkPath = [44683, 10364, 42857, 7576, 33866, 49220, 14725, 34233, 32545, 61196, 56045, 11604, 17088, 61834];
  const starts = { Warrior: 47175, Ranger: 50459, Sorceress: 54447, Mercenary: 50986, Templar: 61525, Shadow: 44683 };

  beforeAll(() => {
    registerTreeData(tree);
    registerGemsData('poe2', JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-gems.json'), 'utf8')) as CompactGemsPayload);
    registerBaseItems(JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-bases.json'), 'utf8')) as CompactBaseItemsPayload);
  });

  function reproduction(): Build {
    const build = createEmptyBuild('poe2');
    build.classId = 'Monk'; build.ascendancyId = 'Invoker'; build.level = 90;
    build.tree = { ...build.tree, treeVersion: tree.version, allocatedNodeIds: [...monkPath], weaponSet1NodeIds: [], weaponSet2NodeIds: [],
      socketedJewels: {}, attributeOverrides: { 17088: 'str', 56045: 'str', 61196: 'str', 13397: 'int' } };
    const jewel = createPoe2SplitPersonalityItem('Warrior', 'issue16-split');
    const weapon = parseItemText('Rarity: RARE\nFrost Staff\nGothic Quarterstaff\nQuality: 20\nImplicits: 0\n100% increased Physical Damage', 'poe2')!;
    build.items = { [jewel.id]: jewel, [weapon.id]: weapon };
    build.equipped = { 'Weapon 1': weapon.id, 'Weapon 1 Swap': weapon.id };
    build.tree.socketedJewels = { 61834: jewel.id };
    const gem = getGemsForGame('poe2').find(g => g.name.en === 'Ice Strike')!;
    build.skills = [{ id: 'issue16-ice-strike', label: 'Ice Strike', enabled: true,
      gems: [{ instanceId: 'issue16-gem', gemId: gem.id, level: 20, quality: 0, enabled: true }] }];
    build.mainSkillGroupId = build.skills[0]!.id;
    return build;
  }

  it('keeps the player Monk/Invoker Warrior branch active and applies exact Armour and Melee Damage without spending a start point', () => {
    const base = reproduction(), build = structuredClone(base);
    build.tree.allocatedNodeIds.push(38646, 3936, 13397);
    const active = resolveActiveTreeNodes(build, tree);
    for (const id of [38646, 3936, 13397]) expect(active.has(id)).toBe(true);
    expect(build.tree.allocatedNodeIds).not.toContain(47175);
    expect(tree.nodes[38646]!.stats).toEqual(['+20 to Armour']);
    expect(tree.nodes[3936]!.stats).toEqual(['10% increased Melee Damage']);
    const control = withCustomMods(base, '+20 to Armour\n10% increased Melee Damage\n+5 to Intelligence');
    const out = calculateBuild(build), expected = calculateBuild(control);
    expect(out.defence.armour - calculateBuild(base).defence.armour).toBe(20);
    expect(out.offence.totalDps).toBeGreaterThan(calculateBuild(base).offence.totalDps);
    expect(out.offence).toEqual(expected.offence);
    expect(out.defence).toEqual(expected.defence);
  });

  it('unsocketing prunes the entire alternate branch even when the jewel remains in inventory', () => {
    const base = reproduction(), build = structuredClone(base);
    build.tree.allocatedNodeIds.push(38646, 3936, 13397);
    build.tree.socketedJewels = {};
    const active = new Set(build.tree.allocatedNodeIds);
    prunePoe2OrphanAllocations(build, tree, active);
    for (const id of [38646, 3936, 13397]) expect(active.has(id)).toBe(false);
    expect(resolveActiveAlternateClassStarts(build, tree)).toEqual([]);
    const baseline = structuredClone(base); baseline.tree.socketedJewels = {};
    expect(calculateBuild(build)).toEqual(calculateBuild(baseline));
  });

  for (const variant of POE2_SPLIT_PERSONALITY_VARIANTS) {
    it.each(['en', 'zh-CN', 'zh-TW'] as const)(`${variant.id} resolves its exact start and adjacent passives in %s`, locale => {
      const build = reproduction();
      // Shadow is the Monk's own start, so use a Sorceress with a real path to its socket.
      if (variant.id === 'Shadow') {
        build.classId = 'Sorceress'; build.ascendancyId = 'None';
        build.tree.allocatedNodeIds = findShortestPathToNode(tree, new Set([54447]), 61834);
        build.tree.allocatedNodeIds.push(54447);
      }
      const jewel = createPoe2SplitPersonalityItem(variant.id, 'issue16-variant');
      const line = locale === 'en' ? variant.explicit : localizeStatLine(variant.explicit, locale);
      if (locale !== 'en') expect(line).not.toMatch(/Can Allocate/);
      if (locale === 'zh-CN') expect(line).toBe(`可以从${variant.zh}的起点配置天赋技能`);
      jewel.explicits = [line]; jewel.rawText = undefined;
      build.items = { [jewel.id]: jewel }; build.tree.socketedJewels = { 61834: jewel.id };
      const root = starts[variant.id];
      const neighbor = tree.nodes[root]!.adjacent.find(id => tree.nodes[id]?.kind === 'small')!;
      build.tree.allocatedNodeIds.push(neighbor);
      expect(resolveActiveAlternateClassStartIds(build, tree)).toEqual(new Set([root]));
      expect(resolveActiveAlternateClassStarts(build, tree)).toEqual([
        expect.objectContaining({ startNodeId: root, sourceKind: 'jewel', sourceNodeId: 61834, itemId: jewel.id }),
      ]);
      expect(resolveActiveTreeNodes(build, tree).has(neighbor)).toBe(true);
      expect(build.tree.allocatedNodeIds).not.toContain(root);
      expect(isPoe2SplitPersonalityJewel(jewel, 'poe2')).toBe(true);
      expect(isPoe2SplitPersonalityJewel(jewel, 'poe1')).toBe(false);
    });
  }

  it.each([1, 2] as const)('respects Weapon Set %s passives directly off the unlocked Warrior start', set => {
    const build = reproduction();
    build.tree[set === 1 ? 'weaponSet1NodeIds' : 'weaponSet2NodeIds'] = [38646, 3936];
    build.activeWeaponSet = set;
    const on = calculateBuild(build);
    expect(resolveActiveTreeNodes(build, tree).has(3936)).toBe(true);
    build.activeWeaponSet = set === 1 ? 2 : 1;
    const off = calculateBuild(build);
    expect(resolveActiveTreeNodes(build, tree).has(3936)).toBe(false);
    expect(on.defence.armour - off.defence.armour).toBe(20);
    expect(on.offence.totalDps).toBeGreaterThan(off.offence.totalDps);
  });

  it.each([[12795, 'Warrior', 54447], [57253, 'Sorceress', 47175]] as const)(
    'Pathfinder node #%s combines its start with a %s Split Personality', (ascNode, jewelClass, ascStart) => {
      const build = reproduction(); build.classId = 'Ranger'; build.ascendancyId = 'Pathfinder';
      const ascRoot = getAscendancyStartNodeId(tree, 'Pathfinder')!;
      build.tree.allocatedNodeIds = [...new Set([50459, ...findShortestPathToNode(tree, new Set([50459]), 61834),
        ascRoot, ...findShortestPathToNode(tree, new Set([ascRoot]), ascNode)])];
      const jewel = createPoe2SplitPersonalityItem(jewelClass, 'issue16-pathfinder');
      build.items = { [jewel.id]: jewel }; build.tree.socketedJewels = { 61834: jewel.id };
      const roots = [ascStart, starts[jewelClass]];
      const neighbors = roots.map(root => tree.nodes[root]!.adjacent[0]!);
      build.tree.allocatedNodeIds.push(...neighbors);
      expect(resolveActiveAlternateClassStartIds(build, tree)).toEqual(new Set(roots));
      for (const id of neighbors) expect(resolveActiveTreeNodes(build, tree).has(id)).toBe(true);
      expect(resolveActiveAlternateClassStarts(build, tree).map(g => g.sourceKind).sort()).toEqual(['jewel', 'passive']);
    },
  );

  it('supports PoE 2 full-respec out of primary start when Split Personality connects to its granted start, while pruning floating/severed sockets', () => {
    const build = reproduction();
    // Real PoE 2 in-game & PoB2 full-respec pattern (Gemling/Tactician/Monk refunding primary
    // start passives after connecting socket 26725 [Split Warrior -> 47175] back to 47175):
    const warriorToSocket = findShortestPathToNode(tree, new Set([47175]), 26725);
    build.tree.allocatedNodeIds = [44683, ...warriorToSocket];
    expect(build.tree.allocatedNodeIds).toContain(3936);
    expect(build.tree.allocatedNodeIds).not.toContain(47175);
    build.tree.socketedJewels = { 26725: 'issue16-split' };
    expect(resolveActiveAlternateClassStarts(build, tree)).toEqual([
      expect.objectContaining({ startNodeId: 47175, className: 'Warrior', sourceKind: 'jewel', sourceNodeId: 26725 }),
    ]);
    expect(resolveActiveTreeNodes(build, tree).has(3936)).toBe(true);

    // Severing BOTH Warrior start neighbors (`3936` and `38646`) leaves socket 26725 floating —
    // Stage B rejects 26725 so floating sockets cannot self-bootstrap:
    const warriorExitSet = new Set(tree.nodes[47175]!.adjacent);
    build.tree.allocatedNodeIds = [44683, ...warriorToSocket.filter((id) => !warriorExitSet.has(id))];
    expect(resolveActiveTreeNodes(build, tree).has(26725)).toBe(false);
    expect(resolveActiveAlternateClassStarts(build, tree)).toEqual([]);
  });

  it('enforces Limited to: 1 deterministically across two reachable sockets', () => {
    const build = reproduction();
    const second = Object.values(tree.nodes).find(node => node.kind === 'jewel' && node.id !== 61834)!;
    build.tree.allocatedNodeIds = [...new Set([...monkPath, ...findShortestPathToNode(tree, new Set(monkPath), second.id)])];
    const other = createPoe2SplitPersonalityItem('Sorceress', 'issue16-second');
    build.items[other.id] = other; build.tree.socketedJewels![second.id] = other.id;
    const grants = resolveActiveAlternateClassStarts(build, tree).filter(g => g.sourceKind === 'jewel');
    expect(grants).toHaveLength(1);
    expect(grants[0]!.sourceNodeId).toBe(Math.min(second.id, 61834));
  });
});

describe('Dual-game Energy Shield recovery', () => {
  for (const game of ['poe1', 'poe2'] as const) {
    const round = (n: number) => game === 'poe2' ? Math.round(n * 10) / 10 : Math.round(n);
    const rate = game === 'poe2' ? 0.125 : 1 / 3;
    const delay = game === 'poe2' ? 4 : 2;
    function recovery(mods: Array<[string, 'BASE' | 'INC' | 'MORE' | 'FLAG' | 'OVERRIDE', number | boolean]> = []) {
      const build = createEmptyBuild(game);
      const setup = runCalcSetup(build);
      for (const [name, type, value] of [['EnergyShield', 'BASE', 1000], ['EnergyShieldRegen', 'BASE', 40], ...mods] as typeof mods) {
        setup.db.addMod({ name, type, value, flags: 0, keywordFlags: 0, source: 'Synthetic recovery' });
      }
      return runCalcDefence(build, setup).defence;
    }
    it(`${game} uses upstream tick recharge rate and base delay`, () => {
      const out = recovery();
      expect(out.esRecharge).toBe(round(out.energyShield * rate));
      expect(out.esRechargeDelay).toBe(delay);
      expect(out.esRegen).toBe(40);
    });
    it(`${game} combines recharge aliases, recovery rate and faster start`, () => {
      const out = recovery([['EnergyShieldRecharge', 'INC', 20], ['EnergyShieldRechargeRate', 'INC', 30], ['EnergyShieldRechargeRate', 'MORE', 20], ['EnergyShieldRecoveryRate', 'INC', 25], ['EnergyShieldRechargeFaster', 'INC', 50], ['EnergyShieldRechargeDelay', 'INC', 50], ['EnergyShieldRechargeFaster', 'BASE', -1]]);
      expect(out.esRecharge).toBe(round(out.energyShield * rate * 1.5 * 1.2 * 1.25));
      expect(out.esRechargeDelay).toBe((game === 'poe2' ? 3 : 2) / 2);
    });
    it(`${game} honors recharge rate and delay overrides`, () => {
      const out = recovery([['EnergyShieldRecharge', 'OVERRIDE', 0.2], ['EnergyShieldRechargeBase', 'OVERRIDE', 1.5]]);
      expect(out.esRecharge).toBe(round(out.energyShield * 0.2));
      expect(out.esRechargeDelay).toBe(1.5);
    });
    for (const flag of ['NoEsRecharge', 'NoEnergyShieldRecharge', 'CannotGainEnergyShield']) {
      it(`${game} suppresses recharge with ${flag}`, () => {
        const out = recovery([[flag, 'FLAG', true]]);
        expect(out.esRecharge).toBe(0);
        expect(out.esRechargeDelay).toBeUndefined();
      });
    }
    it(`${game} suppresses NoEsRegen without suppressing recharge`, () => {
      const out = recovery([['NoEsRegen', 'FLAG', true]]);
      expect(out.esRegen).toBe(0);
      expect(out.esRecharge).toBeGreaterThan(0);
    });
    it(`${game} moves Eternal Youth recharge to Life and honors recovery restrictions`, () => {
      const eternalYouthFlag = game === 'poe2' ? 'EternalYouth' : 'EnergyShieldRechargeAppliesToLife';
      const out = recovery([[eternalYouthFlag, 'FLAG', true], ['LifeRecoveryRate', 'INC', 25]]);
      expect(out.esRecharge).toBe(0);
      expect(out.lifeRecharge).toBe(round(out.life * rate * 1.25));
      expect(out.esRechargeDelay).toBe(delay);
      const restricted = recovery([['EnergyShieldRechargeAppliesToLife', 'FLAG', true], ['CannotRecoverLifeOutsideLeech', 'FLAG', true]]);
      expect(restricted.lifeRecharge ?? 0).toBe(0);
      expect(restricted.esRecharge).toBeGreaterThan(0);

      const parsedEternalYouthBuild = createEmptyBuild(game);
      parsedEternalYouthBuild.config.customMods = '+400 to maximum Energy Shield\nEnergy Shield Recharge instead applies to Life';
      const parsedOut = calculateBuild(parsedEternalYouthBuild).defence;
      expect(parsedOut.esRecharge).toBe(0);
      expect(parsedOut.lifeRecharge).toBe(round(parsedOut.life * rate));
    });
    it(`${game} clamps reduced recharge and faster start divisors`, () => {
      const out = recovery([['EnergyShieldRechargeRate', 'INC', -150], ['EnergyShieldRechargeFaster', 'INC', -100]]);
      expect(out.esRecharge).toBe(0);
      expect(out.esRechargeDelay).toBe(delay * 100);
    });
  }
  it('PoE 1 Ghost Reaver disables recharge through its semantic flag', () => {
    const dataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../apps/web/public/data');
    const tree = hydrateCompactTree(JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-tree-3_30.json'), 'utf8')) as CompactTreePayload);
    registerTreeData(tree);
    const build = createEmptyBuild('poe1');
    build.tree.treeVersion = tree.version;
    build.tree.allocatedNodeIds = [24426];
    build.config.customMods = '+1000 to maximum Energy Shield';
    expect(parseModLines(['Cannot Recharge Energy Shield'], 'Synthetic Ghost Reaver', { game: 'poe1' })).toEqual([
      expect.objectContaining({ name: 'NoEsRecharge', type: 'FLAG', value: true }),
    ]);
    const out = calculateBuild(build).defence;
    expect(out.energyShield).toBeGreaterThan(0);
    expect(out.esRecharge).toBe(0);
    expect(out.esRechargeDelay).toBeUndefined();
  });

  it("PoE 1 Zealot's Oath ES Regen breakdown evaluates converted % regen against Maximum ES instead of Maximum Life", () => {
    const build = createEmptyBuild('poe1');
    build.items = {};
    build.equipped = {};
    build.skills = [];
    build.tree.allocatedNodeIds = [];
    build.config.customMods = "Zealot's Oath\nRegenerate 1% of Life per second\n+100 to maximum Energy Shield\n+1000 to maximum Life";
    const out = calculateBuild(build);
    expect(out.defence.life).toBeGreaterThan(1000);
    expect(out.defence.energyShield).toBeLessThan(200);
    const esRegenRow = out.breakdowns.find((r) => r.label === 'ES Regen');
    expect(esRegenRow).toBeDefined();
    expect(esRegenRow!.base).toBeCloseTo(out.defence.energyShield * 0.01, 2);
    expect(Math.abs(esRegenRow!.base - out.defence.esRegen)).toBeLessThanOrEqual(0.1);
  });
});

describe('Effective hit pool', () => {
  it.each(['poe1', 'poe2'] as const)('%s does not treat a consumed Ward pool as infinite recovery', game => {
    const build = createEmptyBuild(game);
    build.config.rawInputs = {
      enemyDamageType: 'Spell', enemyPhysicalDamage: 1000, enemyFireDamage: 0,
      enemyColdDamage: 0, enemyLightningDamage: 0, enemyChaosDamage: 0, enemyCritChance: 0,
    };
    const setup = runCalcSetup(build);
    setup.db.addMods(parseModLines([
      '+2000 to maximum Life', '+1200 to Ward', '+40% Chance to Block Spell Damage',
    ], 'Synthetic', { game }));
    setup.db.addMod({ name: 'LifeOnBlock', type: 'BASE', value: 30, flags: 0, keywordFlags: 0, source: 'Synthetic' });
    const out = runCalcDefence(build, setup).defence;
    expect(out.ward).toBe(1200);
    // Ward absorbs the first hit; later hits lose more life than blocking restores.
    expect(out.effectiveHitPool).toBeGreaterThan(out.lifeUnreserved);
    expect(out.effectiveHitPool).toBeLessThan(100000);
  });

  it.each(['poe1', 'poe2'] as const)('uses %s spell evasion rules for repeated spell hits', game => {
    const build = createEmptyBuild(game);
    build.config.rawInputs = {
      enemyDamageType: 'Spell', enemyPhysicalDamage: 100, enemyFireDamage: 0,
      enemyColdDamage: 0, enemyLightningDamage: 0, enemyChaosDamage: 0, enemyCritChance: 0,
    };
    const setup = runCalcSetup(build);
    setup.db.addMods(parseModLines(['+10000 to Evasion Rating'], 'Synthetic', { game }));
    const out = runCalcDefence(build, setup).defence;
    const hitChance = game === 'poe2' ? 1 - out.evadeChance / 100 : 1;
    expect(out.effectiveHitPool).toBe(Math.round(out.lifeUnreserved / hitChance));
  });
});

describe('Conversion hardening mechanism regressions', () => {
  const cmod = (name: string, value: number | boolean, type: CompiledGemMod['type'] = 'BASE'): CompiledGemMod =>
    ({ name, value, type, flags: 0, keywordFlags: 0 });
  function probe(game: 'poe1' | 'poe2', mods: CompiledGemMod[], options: { minion?: boolean; support?: boolean; supportName?: string; name?: string; part?: number } = {}) {
    const original = getGemsForGame(game);
    const active: GemDefinition = { id: `${game}_hardening_probe`, game, name: { en: options.name ?? 'Hardening Probe', zh: '测试' },
      category: 'active', color: 'white', tags: options.minion ? ['Minion'] : ['Spell', 'Hit'], modFlags: options.minion ? 0 : ModFlag.Spell,
      keywordFlags: 0, stats: [], qualityStats: [], baseDamage: { Physical: [100, 100] }, castTime: 1,
      baseCritChance: 0, compiledMods: options.support ? [] : mods,
      ...(options.minion ? { minionBase: { physicalMin: 100, physicalMax: 100, attacksPerSecond: 1, critChance: 0,
        critMultiplier: 130, baseLimit: 1 } } : {}) };
    const support: GemDefinition = { id: `${game}_hardening_support`, game, name: { en: options.supportName ?? 'Hardening Support', zh: '测试辅助' },
      category: 'support', color: 'white', tags: ['Support'], modFlags: 0, keywordFlags: 0, stats: [], qualityStats: [], compiledMods: mods };
    setRegisteredGems(game, [...original, active, support]);
    try {
      const build = createEmptyBuild(game); build.level = 1; build.ascendancyId = 'None';
      build.config = { ...build.config, enemyIsBoss: 'None', enemyArmour: 0, enemyEvasion: 0,
        enemyFireResist: 0, enemyLightningResist: 0, enemyColdResist: 0, enemyChaosResist: 0, enemyShocked: false };
      build.config.customMods = '+1000 to maximum Mana';
      build.skills = [{ id: 'main', enabled: true, label: '', ...(options.part ? { skillPart: options.part } : {}), gems: [active, ...(options.support ? [support] : [])].map((gem, i) =>
        ({ instanceId: `probe-${i}`, gemId: gem.id, level: 20, quality: 0, enabled: true })) }];
      build.mainSkillGroupId = 'main';
      return calculateBuild(build);
    } finally { setRegisteredGems(game, original); }
  }
  it('mirrors skill gain-as-extra support mods to the minion bus', () => {
    const out = probe('poe2', [cmod('SkillPhysicalDamageGainAsFire', 25), cmod('SkillDamageGainAsCold', 20)], { minion: true, support: true });
    expect(out.offence.damageByType.Fire.average).toBeGreaterThan(0);
    expect(out.offence.damageByType.Fire.average / out.offence.damageByType.Physical.average).toBeCloseTo(0.25, 6);
    expect(out.offence.damageByType.Cold.average / out.offence.damageByType.Physical.average).toBeCloseTo(0.2, 6);
  });
  it.each([['poe1', 2], ['poe2', 6]] as const)('uses %s Dexterity for minion-side accuracy inheritance', (game, perDex) => {
    const playerDb = new ModDB();
    const minionDb = new ModDB();
    const mod = { flags: 0, keywordFlags: 0, source: 'Test' };
    minionDb.addMod({ ...mod, name: 'AccuracyEqualsAccuracy', type: 'FLAG', value: true });
    playerDb.addMod({ ...mod, name: 'Attributes', type: 'BASE', value: 100 });
    playerDb.addMod({ ...mod, name: 'Dex', type: 'INC', value: 50 });
    playerDb.addMod({ ...mod, name: 'Accuracy', type: 'BASE', value: 50 });
    const rating = () => computeMinionGroupOffence({ game, minionDb, playerDb, enemyDb: new ModDB(),
      minionBase: { physicalMin: 100, physicalMax: 100, attacksPerSecond: 1, critChance: 0, critMultiplier: 130, baseLimit: 1 },
      enemyConfig: { enemyEvasion: 10143 } }).breakdownContext?.accuracyRating;
    expect(rating()).toBe(50 + 150 * perDex);
    playerDb.addMod({ ...mod, name: 'DexAccBonusOverride', type: 'OVERRIDE', value: 3 });
    expect(rating()).toBe(500);
    playerDb.addMod({ ...mod, name: 'NoDexBonusToAccuracy', type: 'FLAG', value: true });
    expect(rating()).toBe(50);
  });
  it('keeps minion global conversion simultaneous and extra damage isolated', () => {
    const minionDb = new ModDB();
    minionDb.addMods([cmod('PhysicalDamageConvertToLightning', 50), cmod('LightningDamageConvertToCold', 100),
      cmod('SkillLightningDamageGainAsFire', 20), cmod('FireDamageGainAsChaos', 100)].map(mod => ({ ...mod, source: 'Hardening' })));
    const out = computeMinionGroupOffence({ game: 'poe2', minionDb, enemyDb: new ModDB(), minionBase: {
      physicalMin: 100, physicalMax: 100, attacksPerSecond: 1, critChance: 0, critMultiplier: 130, baseLimit: 1 },
      enemyConfig: { enemyArmour: 0, enemyEvasion: 0, enemyLightningResist: 0, enemyFireResist: 0 } }).perMinion.damageByType;
    expect(out.Physical.average).toBe(50); expect(out.Lightning.average).toBe(50);
    expect(out.Cold.average).toBe(0); expect(out.Fire.average).toBe(10); expect(out.Chaos.average).toBe(0);
  });
  it('transfers only spell-specific increases to minion attacks at the highest conversion rate', () => {
    const db = new ModDB();
    const mod = { flags: 0, keywordFlags: 0, source: 'Synthetic minion' };
    db.addMods([
      { ...mod, name: 'Damage', type: 'INC', value: 25 },
      { ...mod, name: 'Damage', type: 'INC', value: 40, flags: ModFlag.Spell },
      { ...mod, name: 'Damage', type: 'MORE', value: 50, flags: ModFlag.Spell },
      { ...mod, name: 'SpellDamageAppliesToAttacks', type: 'FLAG', value: true },
      { ...mod, name: 'ImprovedSpellDamageAppliesToAttacks', type: 'MAX', value: 150 },
      { ...mod, name: 'ImprovedSpellDamageAppliesToAttacks', type: 'MAX', value: 120 },
    ]);
    const hit = (isSpell: boolean) => computeMinionGroupOffence({
      game: 'poe2', minionDb: db, enemyDb: new ModDB(),
      minionBase: {
        physicalMin: 100, physicalMax: 100, attacksPerSecond: 1, castTime: 1,
        critChance: 0, critMultiplier: 200, isSpell, baseLimit: 1,
      },
      enemyConfig: { enemyArmour: 0, enemyEvasion: 0 },
    }).perMinion.damageByType.Physical.average;
    expect(hit(false)).toBe(185);
    expect(hit(true)).toBe(247.5);
  });
  it('mirrors Embitter together with minion support gains', () => {
    const out = probe('poe2', [cmod('SkillPhysicalDamageGainAsFire', 25), cmod('SkillDamageGainAsCold', 20),
      cmod('DamageGainIsOnlyCold', true, 'FLAG')], { minion: true, support: true }).offence.damageByType;
    expect(out.Fire.average).toBe(0);
    expect(out.Cold.average / out.Physical.average).toBeCloseTo(0.45, 6);
  });
  it('applies broad PoE 1 conversions and unconditional non-chaos gains without elemental self-sourcing', () => {
    const base = { Physical: 0, Lightning: 100, Cold: 0, Fire: 0, Chaos: 0 };
    const run = (stats: Record<string, number>) => convertDamage({ game: 'poe1', baseMin: base, baseMax: base,
      castOnCrit: false, sum: names => (Array.isArray(names) ? names : [names]).reduce((n, key) => n + (stats[key] ?? 0), 0) });
    expect([...run({ ElementalDamageConvertToChaos: 100 }).packets.Chaos.values()][0]).toEqual([100, 100]);
    const out = run({ ElementalDamageGainAsFire: 100, NonChaosDamageGainAsChaos: 20 }).packets;
    expect([...out.Fire.values()][0]).toEqual([100, 100]);
    expect([...out.Chaos.values()].reduce((n, range) => n + range[0], 0)).toBe(40);
  });
  it('redirects post-kernel mana extra damage to Cold under Embitter', () => {
    const out = probe('poe2', [cmod('SpellGainAsLightningPerMana100', 2), cmod('DamageGainIsOnlyCold', true, 'FLAG')]);
    expect(out.offence.damageByType.Lightning.average).toBe(0);
    expect(out.offence.damageByType.Cold.average).toBe(100 * 2 * Math.floor(out.defence.mana / 100) / 100);
  });
  it('also redirects the legacy Archmage fallback when compiled gain mods are absent', () => {
    const normal = probe('poe2', [], { support: true, supportName: 'Archmage' }).offence.damageByType;
    const cold = probe('poe2', [cmod('DamageGainIsOnlyCold', true, 'FLAG')], { support: true, supportName: 'Archmage' }).offence.damageByType;
    expect(normal.Lightning.average).toBeGreaterThan(0);
    expect(cold.Cold.average).toBe(normal.Lightning.average);
    expect(cold.Lightning.average).toBe(0);
  });
  it('hydrates transfigured skill identity for native SkillName tags end-to-end', () => {
    const make = (includeTransfigured: boolean) => probe('poe1', [{ ...cmod('Damage', 100, 'INC'),
      tags: [{ type: 'SkillName', skillName: 'Fireball', includeTransfigured }] }], { name: 'Fireball of Pelting' });
    expect(make(true).offence.damageByType.Physical.average).toBe(200);
    expect(make(false).offence.damageByType.Physical.average).toBe(100);
  });
  it('hydrates native skill ID and selected part before evaluating compiled modifiers', () => {
    const out = probe('poe2', [{ ...cmod('Damage', 100, 'INC'), tags: [
      { type: 'SkillId', skillId: 'poe2_hardening_probe' }, { type: 'SkillPart', skillPart: 2 },
    ] }], { part: 2 });
    expect(out.offence.damageByType.Physical.average).toBe(200);
  });
});

/**
 * Mechanism-Layer Regression Suite (modeled on upstream PoB `spec/System/`).
 *
 * Rules:
 * - Keep every test minimal, isolated, and deterministic (zero network / external files).
 * - Whenever a calculation, mod-parsing, equipment-slot, or unique-mechanic bug is fixed,
 *   add a dedicated regression case here in addition to any Golden Oracle snapshot.
 */

function makeWeapon(overrides: Partial<Item> & { id: string }): Item {
  return {
    name: 'Test Weapon',
    baseName: 'Vaal Axe',
    rarity: 'RARE',
    slotType: 'Weapon 1',
    quality: 20,
    weaponStats: {
      weaponType: 'Axe',
      twoHanded: false,
      physicalMin: 100,
      physicalMax: 200,
      attacksPerSecond: 1.5,
      critChance: 5,
    },
    implicits: [],
    explicits: [],
    ...overrides,
  };
}

function withCustomMods(build: Build, customMods: string): Build {
  return {
    ...build,
    config: {
      ...build.config,
      customMods,
    },
  };
}

describe('Kernel F1–F6 isolated integration contracts', () => {
  it('F1 resolves Intelligence before Strength-derived Life in a two-pass attribute dependency', () => {
    const db = new ModDB();
    db.addMods(parseModLine('+100 to Intelligence', 'F1', { game: 'poe1' }));
    db.addMods(parseModLine('+1 to Strength per 10 Intelligence', 'F1', { game: 'poe1' }));
    db.addMod({ name: 'Str', type: 'BASE', value: 14, flags: 0, keywordFlags: 0, source: 'F1 base' });
    db.addMod({ name: 'Int', type: 'BASE', value: 32, flags: 0, keywordFlags: 0, source: 'F1 base' });
    const stats = evaluateAttributesTwoPass(db);
    expect(stats.int).toBe(132); expect(stats.str).toBe(27);
    const build = createEmptyBuild('poe1');
    build.classId = 'Witch'; build.level = 90;
    build.config.customMods = '+100 to Intelligence\n+1 to Strength per 10 Intelligence';
    expect(calculateBuild(build).defence.life).toBe(1131);
  });
  it('F2 refreshes conditional reads after an actor context change', () => {
    const db = new ModDB();
    db.addMod({ name: 'Damage', type: 'INC', value: 40, flags: 0, keywordFlags: 0,
      source: 'F2', tags: [{ type: 'Condition', var: 'Onslaught' }] });
    expect(db.sum('INC', 'Damage')).toBe(0);
    db.setCondition('Onslaught', true);
    expect(db.sum('INC', 'Damage')).toBe(40);
    db.setCondition('Onslaught', false);
    expect(db.sum('INC', 'Damage')).toBe(0);
  });
  it('PoE 2 composes skill conversion with the global pass even when both target Fire (#2588)', () => {
    const stats: Record<string, number> = { SkillPhysicalDamageConvertToFire: 20, DamageConvertToFire: 75 };
    const matrix = buildPoe2ConversionMatrix(names => (Array.isArray(names) ? names : [names])
      .reduce((total, name) => total + (stats[name] ?? 0), 0));
    expect(matrix.Physical.Fire).toBeCloseTo(0.8);
    expect(matrix.Physical.mult).toBeCloseTo(0.2);
  });
  it('F3 separates the single global conversion pass from skill-then-global composition', () => {
    const sum = (skill: boolean) => (keys: string | string[]) => (Array.isArray(keys) ? keys : [keys])
      .reduce((total, key) => total + ({ [skill ? 'SkillPhysicalDamageConvertToLightning' : 'PhysicalDamageConvertToLightning']: 50,
        LightningDamageConvertToCold: 100 }[key] ?? 0), 0);
    expect(buildPoe2ConversionMatrix(sum(false)).Physical).toMatchObject({ Lightning: 0.5, Cold: 0, mult: 0.5 });
    expect(buildPoe2ConversionMatrix(sum(true)).Physical).toMatchObject({ Lightning: 0, Cold: 0.5, mult: 0.5 });
    const base = { Physical: 100, Lightning: 0, Cold: 0, Fire: 0, Chaos: 0 };
    const result = convertDamage({ game: 'poe1', baseMin: base, baseMax: base, sum: sum(false) });
    expect(result.packets.Cold.get(DMG_BIT.Physical | DMG_BIT.Lightning | DMG_BIT.Cold)).toEqual([50, 50]);
  });
  it('F4 computes incoming evade and deflection independently from outgoing accuracy', () => {
    expect(computeIncomingEvadeChance('poe2', 10007, 2028)).toBe(52);
    expect(computeDeflectChance(10007, 2028)).toBe(56);
    expect(computeDeflectChance(0, 2028)).toBe(0);
  });
  it('F5 clamps an exhausted damage MORE multiplier without affecting positive multipliers', () => {
    const db = new ModDB();
    for (const value of [-150, 30]) db.addMod({ name: 'Damage', type: 'MORE', value, flags: 0,
      keywordFlags: 0, source: 'F5' });
    expect(db.more('Damage')).toBe(0);
    expect(db.more('Speed')).toBe(1);
  });
  it('F6 evaluates Accuracy-derived attack speed after Strength-derived Accuracy', () => {
    const db = new ModDB();
    db.addMods(parseModLine('Gain Accuracy Rating equal to twice your Strength', 'Undeniable', { game: 'poe1' }));
    db.addMods(parseModLine('1% increased Attack Speed per 150 Accuracy Rating', 'Undeniable', { game: 'poe1' }));
    db.setStat('Str', 1152);
    db.addMod({ name: 'Accuracy', type: 'BASE', value: 706, flags: 0, keywordFlags: 0, source: 'F6 base' });
    const accuracy = Math.round(db.calcStat('Accuracy').total);
    db.setStat('Accuracy', accuracy);
    expect(accuracy).toBe(3010);
    expect(db.sum('INC', 'Speed', ModFlag.Attack)).toBe(20);
  });
});

describe('Mechanism-Layer Regression Suite (PoE 1 & PoE 2)', () => {
  describe('Trilingual modifier normalization and calculation mechanisms', () => {
    beforeAll(() => {
      const dataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../apps/web/public/data');
      for (const game of ['poe1', 'poe2'] as const) {
        registerGemsData(game, JSON.parse(fs.readFileSync(path.join(dataDir, `${game}-gems.json`), 'utf8')) as CompactGemsPayload);
        registerBaseItems(JSON.parse(fs.readFileSync(path.join(dataDir, `${game}-bases.json`), 'utf8')) as CompactBaseItemsPayload);
      }
    });

    function isolatedBuild(game: 'poe1' | 'poe2', attack = false): Build {
      const sample = game === 'poe1' ? createSamplePoe1Build() : createSamplePoe2Build();
      const build: Build = {
        ...sample, ascendancyId: 'None', bandit: 'None', items: {}, equipped: {},
        tree: { ...sample.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [], masteryEffects: {}, socketedJewels: {} },
        config: { ...createDefaultConfig(), enemyIsBoss: 'None', enemyFireResist: 0, enemyColdResist: 0,
          enemyLightningResist: 0, enemyChaosResist: 0, enemyArmour: 0, enemyEvasion: 0,
          enemyShocked: false, usePowerCharges: false, powerCharges: 0 },
        skills: [{ id: 'main', label: 'Isolated skill', enabled: true, gems: [{ instanceId: 'active',
          gemId: attack ? (game === 'poe1' ? 'poe1_groundslam' : 'poe2_icestrike') : (game === 'poe1' ? 'poe1_fireball' : 'poe2_spark'),
          level: 20, quality: 0, enabled: true }] }], mainSkillGroupId: 'main',
      };
      if (attack) {
        const weapon = makeWeapon({ id: 'weapon', baseName: game === 'poe1' ? 'Vaal Axe' : 'Gothic Quarterstaff', quality: 0,
          weaponStats: { weaponType: game === 'poe1' ? 'Axe' : 'Quarterstaff', twoHanded: true,
            physicalMin: 100, physicalMax: 200, attacksPerSecond: 1.2, critChance: 5 } });
        build.items[weapon.id] = weapon;
        build.equipped['Weapon 1'] = weapon.id;
      }
      return build;
    }

    it('gates only the Exarch implicit on Pinnacle Presence after PoE 1 XML import', () => {
      const golden = snapshots.find(s => s.id === 'poe1_eldritch_pinnacle_gloves')!;
      const build = xmlToBuild(golden.xml);
      expect(golden.oracle).toMatchObject({ ColdResist: 78, SpellSuppressionChance: 5 });
      for (const enemy of ['None', 'Guardian', 'Pinnacle'] as const) {
        build.config.enemyIsBoss = enemy;
        expect(calculateBuild(build).defence, enemy).toMatchObject({
          coldResist: enemy === 'Pinnacle' ? golden.oracle.ColdResist : 75,
          spellSuppressionChance: golden.oracle.SpellSuppressionChance,
        });
      }
    });

    it('floors PoE 1 local requirements on Titan Gauntlets without a Requires header', () => {
      // PoB1 55021d3 reports ReqStr from the 98 Strength base after Item.lua local scaling.
      const build = createEmptyBuild('poe1');
      const gloves = parseItemText('Rarity: RARE\nFrost Grip\nTitan Gauntlets\nImplicits: 0', 'gloves', 'poe1')!;
      build.items = { gloves };
      build.equipped = { Gloves: 'gloves' };
      for (const [line, expected] of [
        ['20% reduced Attribute Requirements', 78],
        ['20% increased Attribute Requirements', 117],
        ['Has no Attribute Requirements', 0],
      ] as const) {
        gloves.explicits = [line];
        expect(runCalcSetup(build).db.getEvalContext().stats, line).toMatchObject({
          StrRequirementsOnGloves: expected, EquippedAttrReqStr: expected,
        });
      }
    });

    it('applies the PoE 2 bow reduction once and leaves the gloves requirement unchanged', () => {
      const golden = snapshots.find(s => s.id === 'poe2_local_bow_attribute_requirements')!;
      const build = xmlToBuild(golden.xml);
      const bow = build.items[build.equipped['Weapon 1']!]!;
      expect(golden.oracle).toMatchObject({ ReqDex: 130, ReqStr: 37 });
      expect(runCalcSetup(build).db.getEvalContext().stats).toMatchObject({
        'DexRequirementsOnWeapon 1': golden.oracle.ReqDex, StrRequirementsOnGloves: golden.oracle.ReqStr,
      });
      expect(calculateBuild(build).defence).toMatchObject({
        attrReqDex: golden.oracle.ReqDex, attrReqStr: golden.oracle.ReqStr, attrReqInt: 0,
      });
      expect(resolveItemEffectiveStats(bow, 'poe2').globalExplicits).toEqual([]);
      bow.explicits = [];
      expect(calculateBuild(build).defence).toMatchObject({ attrReqDex: 163, attrReqStr: 37 });
    });

    it('uses the same floored PoE 2 glove requirements for equipment and Heavy Armour', () => {
      const { xml, oracle } = snapshots.find(s => s.id === 'poe2_local_glove_requirements_heavy_armour')!;
      const build = xmlToBuild(xml);
      expect(oracle).toMatchObject({ ReqStr: 29, ReqDex: 29, Armour: 112 });
      expect(runCalcSetup(build).db.getEvalContext().stats).toMatchObject({
        StrRequirementsOnGloves: oracle.StrRequirementsOnGloves,
        DexRequirementsOnGloves: oracle.DexRequirementsOnGloves,
      });
      expect(calculateBuild(build).defence).toMatchObject({
        attrReqStr: oracle.ReqStr, attrReqDex: oracle.ReqDex, armour: oracle.Armour,
      });
    });

    it.each(['20% reduced Attribute Requirements', '属性需求降低 20%', '減少20%能力值需求'])(
      'keeps a PoE 2 glove modifier local to its 35 Strength requirement (%s)', line => {
        const build = createEmptyBuild('poe2');
        build.items = {
          bow: parseItemText('Rarity: NORMAL\nWarmonger Bow', 'bow', 'poe2')!,
          gloves: parseItemText(`Rarity: RARE\nLight Grip\nBolstered Mitts\nImplicits: 0\n${line}`, 'gloves', 'poe2')!,
        };
        build.equipped = { 'Weapon 1': 'bow', Gloves: 'gloves' };
        expect(calculateBuild(build).defence).toMatchObject({ attrReqDex: 163, attrReqStr: 28, attrReqInt: 0 });
      },
    );

    describe('Moving and stationary conditions', () => {
      const etherFlow = [
        'No inherent Mana Regeneration', 'Regenerate 100 Mana per second',
        '50% increased Mana Regeneration Rate while moving',
        '25% reduced Mana Regeneration Rate while stationary',
      ];

      it('tags PoE 2 accuracy conditions without changing weapon-specific rules', () => {
        const accuracy = (value: number, suffix: string) =>
          parseModLine(`${value}% increased Accuracy Rating ${suffix}`, 'Test', { game: 'poe2' });
        for (const [value, suffix, condition] of [
          [30, 'while moving', 'Moving'],
          [10, 'while Shapeshifted', 'Shapeshifted'],
          [20, 'while Shapeshifted', 'Shapeshifted'],
        ] as const) {
          expect(accuracy(value, suffix)).toMatchObject([{
            name: 'Accuracy', type: 'INC', value, tags: [{ type: 'Condition', var: condition }],
          }]);
        }
        for (const [suffix, flags] of [
          ['with Bows', ModFlag.Attack | ModFlag.Bow],
          ['with Quarterstaves', 0], ['with Melee Weapons', 0], ['with Spears', ModFlag.Spear], ['with Flails', ModFlag.Flail],
          ['with One Handed Melee Weapons', ModFlag.Attack | ModFlag.WeaponMelee | ModFlag.Weapon1H],
          ['with Two Handed Melee Weapons', ModFlag.Attack | ModFlag.WeaponMelee | ModFlag.Weapon2H],
          ['while Dual Wielding', ModFlag.Attack], ['while holding a Shield', ModFlag.Attack],
          ['while wielding a Staff', ModFlag.Attack],
        ] as const) {
          const mods = accuracy(15, suffix);
          expect(mods, suffix).toMatchObject([{ name: 'Accuracy', type: 'INC', value: 15, flags }]);
          expect(mods[0]?.tags, suffix).toBeUndefined();
        }
      });

      it('applies PoE 2 movement bonuses to attack and defence while keeping the skill penalty unconditional', () => {
        const build = isolatedBuild('poe2', true);
        build.config.customMods = [
          '+1000 to Evasion Rating', 'Gain Deflection Rating equal to 10% of Evasion Rating',
          'Regenerate 100 Life per second',
        ].join('\n');
        const base = calculateBuild(build);
        build.config.customMods += '\n' + [
          '50% increased Attack Damage while moving', // Spray and Pray
          '20% reduced Accuracy Rating while moving',
          '30% increased Accuracy Rating while moving', // Unexpected Finesse
          '30% increased Evasion Rating while moving', // Blurred Motion
          '20% increased Deflection Rating while moving', // The Quick Fox
          '20% increased Life Regeneration Rate while moving', // Titan's Determination
          ...etherFlow,
          '5% reduced Movement Speed Penalty from using Skills while moving',
        ].join('\n');
        for (const moving of [undefined, false, true]) {
          build.config.rawInputs = moving === undefined ? {} : { conditionMoving: moving };
          const { offence, defence, breakdowns } = calculateBuild(build);
          const { db } = runCalcSetup(build);
          const row = (label: string) => breakdowns.find(r => r.label === label);
          expect(Math.abs(offence.hitDps - base.offence.hitDps * (moving ? 1.5 : 1))).toBeLessThanOrEqual(0.5);
          expect(offence.accuracyRating).toBe(Math.floor(base.offence.accuracyRating! * (moving ? 1.1 : 1)));
          expect(defence.evasion).toBe(Math.round(base.defence.evasion * (moving ? 1.3 : 1)));
          expect(defence.deflectionRating).toBe(Math.round(defence.evasion * (moving ? 0.12 : 0.1)));
          expect(defence.lifeRegen).toBe(moving ? 120 : 100);
          expect(defence.manaRegen).toBe(moving ? 150 : 100);
          expect(row('Cold Damage Scaling')?.incPct).toBe(moving ? 50 : 0);
          expect(row('Accuracy Rating')).toMatchObject({ incPct: moving ? 10 : 0, total: offence.accuracyRating });
          expect(row('Evasion Rating')).toMatchObject({ incPct: moving ? 30 : 0, total: defence.evasion });
          expect(row('Life Regeneration')).toMatchObject({ incPct: moving ? 20 : 0, total: defence.lifeRegen });
          // These two stats expose their source breakdown through ModDB.
          expect(db.calcStat('DeflectionRating').incPct).toBe(moving ? 20 : 0);
          expect(db.calcStat('ManaRegen').incPct).toBe(moving ? 50 : 0);
          expect(db.sum('INC', 'MovementSpeedPenalty')).toBe(-5);
        }
      });

      it.each([3, undefined])('keeps PoE 2 stationary effects independent of moving with %s seconds', seconds => {
        const build = isolatedBuild('poe2', true);
        build.config.customMods = [
          ...etherFlow,
          'Regenerate 1% of maximum Life per second while stationary', // Stand Ground
          'You have Consecrated Ground around you while stationary', // Gifts from Above
        ].join('\n');
        const base = calculateBuild(build).defence;
        expect(base.lifeRegen).toBe(0);
        expect(runCalcSetup(build).db.getEvalContext().conditions.OnConsecratedGround).toBeFalsy();
        for (const conditionMoving of [false, true]) {
          build.config.rawInputs = { conditionMoving, conditionStationary: true,
            ...(seconds === undefined ? {} : { multiplierStationarySeconds: seconds }) };
          const { db } = runCalcSetup(build);
          const { defence } = calculateBuild(build);
          expect(db.getEvalContext().conditions.OnConsecratedGround).toBe(true);
          expect(db.sum('INC', 'ManaRegen')).toBe(conditionMoving ? 25 : -25);
          expect(defence.manaRegen).toBe(conditionMoving ? 125 : 75);
          expect(defence.lifeRegen).toBeCloseTo(base.life / 100, 1);
        }
      });

      it('applies PoE 2 shapeshifted accuracy only in animal form', () => {
        const build = isolatedBuild('poe2', true);
        const base = calculateBuild(build).offence.accuracyRating!;
        build.config.customMods = '20% increased Accuracy Rating while Shapeshifted';
        expect(calculateBuild(build).offence.accuracyRating).toBe(base);
        build.config.rawInputs = { conditionShapeshiftToAnimal: true };
        const out = calculateBuild(build);
        expect(out.offence.accuracyRating).toBe(Math.floor(base * 1.2));
        expect(out.breakdowns.find(r => r.label === 'Accuracy Rating')?.incPct).toBe(20);
      });

      it('scales PoE 1 armour independently with movement, stationary and stationary seconds', () => {
        const build = isolatedBuild('poe1');
        build.config.customMods = [
          '+1000 to Armour', '20% increased Armour while moving', '30% increased Armour while stationary',
          "5% increased Armour per second you've been stationary",
        ].join('\n');
        expect(calculateBuild(build).defence.armour).toBe(1000);
        build.config.rawInputs = { conditionMoving: true };
        expect(calculateBuild(build).defence.armour).toBe(1200);
        build.config.rawInputs = { conditionStationary: true, multiplierStationarySeconds: 4 };
        expect(calculateBuild(build).defence.armour).toBe(1500);
        build.config.rawInputs.conditionMoving = true;
        expect(calculateBuild(build).defence.armour).toBe(1700);
      });
    });

    function normalize(line: string, game: 'poe1' | 'poe2'): string {
      return game === 'poe2' ? normalizeStatLineToPoe2En(line, { target: 'import', item: true }) : normalizeStatLineToEn(line);
    }

    it('PoE 2 CN/TW all-Spell levels scale item-granted Sigil of Power exactly like its effective gem level', () => {
      const base = isolatedBuild('poe2');
      const staff = makeWeapon({ id: 'staff', baseName: 'Chiming Staff', quality: 0,
        weaponStats: { weaponType: 'Staff', twoHanded: true, physicalMin: 10, physicalMax: 20, attacksPerSecond: 1.2, critChance: 5 },
        implicits: ['Grants Skill: Level 10 Sigil of Power'] });
      base.items = { staff };
      base.equipped = { 'Weapon 1': 'staff' };
      base.skills.push({ id: 'sigil', label: 'Item-granted Sigil', slot: 'Weapon 1', source: 'Item:staff', enabled: true,
        gems: [{ instanceId: 'sigil', gemId: 'poe2_sigilofpower', fromItem: true, level: 10, quality: 0, enabled: true }] });
      const reference = structuredClone(base);
      reference.skills[0]!.gems[0]!.level = 24;
      reference.skills[1]!.gems[0]!.level = 14;
      const expected = calculateBuild(reference);
      const unboostedSigil = structuredClone(reference);
      unboostedSigil.skills[1]!.gems[0]!.level = 10;
      expect(expected.offence.averageHit).toBeGreaterThan(calculateBuild(unboostedSigil).offence.averageHit);
      expect(expected.offence.averageHit).toBeGreaterThan(calculateBuild(base).offence.averageHit);
      for (const line of ['+4 to Level of all Spell Skills', '所有法术技能等级 +4', '所有法術技能等級 +4']) {
        expect(normalize(line, 'poe2')).toBe('+4 to Level of all Spell Skills');
        const variant = structuredClone(base);
        variant.items.staff!.explicits = [normalize(line, 'poe2')];
        expect(calculateBuild(variant).offence).toEqual({ ...expected.offence, mainSkillBaseLevel: 20 });
      }
    });

    it.each([false, true])('PoE 2 critical bonuses preserve Spell versus Attack scope (attack=%s)', attack => {
      const base = isolatedBuild('poe2', attack);
      const canonical = attack ? '40% increased Critical Damage Bonus for Attack Damage' : '40% increased Critical Spell Damage Bonus';
      const expected = calculateBuild(withCustomMods(base, canonical));
      expect(expected.offence.critMultiplier).toBeGreaterThan(calculateBuild(base).offence.critMultiplier);
      expect(expected.offence.totalDps).toBeGreaterThan(calculateBuild(base).offence.totalDps);
      for (const locale of ['zh-CN', 'zh-TW'] as const) {
        const line = normalize(localizeStatLine(canonical, locale), 'poe2');
        expect(line).toBe(canonical);
        expect(parseModLine(line, 'test', { game: 'poe2' })).toEqual(parseModLine(canonical, 'test', { game: 'poe2' }));
        expect(calculateBuild(withCustomMods(base, line)).offence).toEqual(expected.offence);
      }
      const otherScope = attack ? '40% increased Critical Spell Damage Bonus' : '40% increased Critical Damage Bonus for Attack Damage';
      expect(calculateBuild(withCustomMods(base, otherScope)).offence).toEqual(calculateBuild(base).offence);
    });

    it('PoE 2 all-element gain stays one imported mod and generic socket effect retains its scope', () => {
      const base = isolatedBuild('poe2');
      const gain = 'Gain 15% of Damage as Extra Damage of all Elements';
      const expected = calculateBuild(withCustomMods(base, gain));
      expect(expected.offence.averageHit / calculateBuild(base).offence.averageHit).toBeCloseTo(1.45, 2);
      for (const locale of ['zh-CN', 'zh-TW'] as const) {
        const localizedGain = localizeStatLine(gain, locale);
        const imported = normalize(localizedGain, 'poe2');
        expect(imported).toBe(gain);
        expect(imported).not.toContain('\n');
        expect(calculateBuild(withCustomMods(base, imported)).offence).toEqual(expected.offence);
        expect(normalizeStatLineToPoe2En(localizedGain, { target: 'export' })).toBe(
          ['Fire', 'Cold', 'Lightning'].map(type => `Gain 15% of Damage as Extra ${type} Damage`).join('\n'));
        const socketed = localizeStatLine('100% increased effect of Socketed Items', locale);
        expect(normalize(socketed, 'poe2')).toBe('100% increased effect of Socketed Items');
        expect(normalizeStatLineToPoe2En(socketed, { target: 'export', item: true })).toBe('100% increased effect of Socketed Augment Items');
        const gloves: Item = { id: 'gloves', name: 'Test gloves', baseName: 'Test Gloves', rarity: 'RARE', slotType: 'Gloves', quality: 0,
          localStatsPrecomputed: false, rawText: '{rune}8% increased Cast Speed', implicits: ['{rune}8% increased Cast Speed'], explicits: [normalize(socketed, 'poe2')] };
        const plain = structuredClone(base);
        plain.items = { gloves };
        plain.equipped = { Gloves: 'gloves' };
        const augmented = structuredClone(plain);
        augmented.items.gloves!.explicits = ['100% increased effect of Socketed Augment Items'];
        expect(calculateBuild(plain).offence.speed / calculateBuild(base).offence.speed).toBeCloseTo(1.08, 2);
        expect(calculateBuild(augmented).offence.speed / calculateBuild(base).offence.speed).toBeCloseTo(1.16, 2);
      }
    });

    it.each(['poe1', 'poe2'] as const)('%s customMods preserve CN total more/less and native verb-front TW damage multipliers', game => {
      for (const attack of [false, true]) {
        const base = isolatedBuild(game, attack);
        const english = attack ? '100% more Melee Damage\n20% less Melee Damage' : '40% more Spell Damage\n20% less Projectile Damage';
        const expected = calculateBuild(withCustomMods(base, english));
        expect(expected.offence.averageHit / calculateBuild(base).offence.averageHit).toBeCloseTo(attack ? 1.6 : 1.12, 2);
        for (const locale of ['zh-CN', 'zh-TW'] as const) {
          const customMods = english.split('\n').map(line => normalize(localizeStatLine(line, locale), game)).join('\n');
          expect(customMods).toBe(english);
          expect(calculateBuild(withCustomMods(base, customMods)).offence).toEqual(expected.offence);
        }
        const native = attack ? '100% 更多近戰傷害\n20% 更少近戰傷害' : '40% 更多法術傷害\n20% 更少投射物傷害';
        expect(calculateBuild(withCustomMods(base, native.split('\n').map(line => normalize(line, game)).join('\n'))).offence).toEqual(expected.offence);
      }
    });

    it.each(['poe1', 'poe2'] as const)('%s native TW clipboard local armour produces identical defence and DPS to English', game => {
      const base = isolatedBuild(game);
      const baseName = 'Synthetic Plate';
      const clipboard = (locale: 'en' | 'zh-CN' | 'zh-TW'): string => {
        const headers = { en: 'Item Class: Body Armours\nRarity: Rare', 'zh-CN': '物品类别: 胸甲\n稀有度: 稀有', 'zh-TW': '物品種類: 胸甲\n稀有度: 稀有' };
        const lines = {
          en: ['Armour: 370', '85% increased Armour', '+100 to maximum Life', '+35% to Fire Resistance', '15% increased Cast Speed'],
          'zh-CN': ['护甲: 370', '该装备的护甲提高 85%', '+100 最大生命', '+35% 火焰抗性', '施法速度提高 15%'],
          'zh-TW': ['護甲值: 370', '增加 85% 該裝備的護甲', '+100 最大生命', '+35% 火焰抗性', '增加 15% 施放速度'],
        };
        return `${headers[locale]}\nTest Guard\n${baseName}\n--------\n${lines[locale][0]}\n--------\n${lines[locale].slice(1).join('\n')}`;
      };
      const equip = (locale: 'en' | 'zh-CN' | 'zh-TW') => {
        const item = parseItemText(clipboard(locale), 'Body Armour', game);
        if (!item) throw new Error(`Unable to parse ${game} ${locale} synthetic armour`);
        const build = structuredClone(base);
        build.items = { [item.id]: item };
        build.equipped = { 'Body Armour': item.id };
        return calculateBuild(build);
      };
      const expected = equip('en');
      expect(expected.defence.armour).toBe(370);
      expect(expected.defence.life).toBeGreaterThan(calculateBuild(base).defence.life);
      expect(expected.offence.totalDps).toBeGreaterThan(calculateBuild(base).offence.totalDps);
      for (const locale of ['zh-CN', 'zh-TW'] as const) {
        const actual = equip(locale);
        expect(actual.defence).toEqual(expected.defence);
        expect(actual.offence).toEqual(expected.offence);
      }
    });
  });

  describe('1. Equipment & Special Slot Mechanics', () => {
    it('PoE 2 The Bringer of Rain (祭礼之雨): unlocks 2H Axe/Mace/Sword in 1H, disables Body Armour, and resolves runes as Body Armour', () => {
      const base = createSamplePoe2Build();
      const mace1 = makeWeapon({
        id: 'reg_mace1',
        name: 'Maul One',
        baseName: 'Aberrant Sledge',
        weaponStats: { weaponType: 'Mace', twoHanded: true, physicalMin: 100, physicalMax: 180, attacksPerSecond: 1.1, critChance: 5 },
      });
      const mace2 = makeWeapon({
        id: 'reg_mace2',
        name: 'Maul Two',
        baseName: 'Cultist Greathammer',
        weaponStats: { weaponType: 'Mace', twoHanded: true, physicalMin: 220, physicalMax: 360, attacksPerSecond: 1.7, critChance: 5 },
      });
      const chest: Item = {
        id: 'reg_chest',
        name: 'Disabled Plate',
        baseName: 'Iron Cuirass',
        rarity: 'RARE',
        slotType: 'Body Armour',
        quality: 20,
        armourStats: { armour: 800 },
        implicits: [],
        explicits: ['+250 to maximum Life', '+40% to Fire Resistance'],
      };
      const bringer: Item = {
        id: 'reg_bringer',
        name: 'The Bringer of Rain',
        nameZh: '祭礼之雨',
        baseName: 'Decorated Helm',
        rarity: 'UNIQUE',
        slotType: 'Helmet',
        quality: 20,
        armourStats: { armour: 146, evasion: 132 },
        implicits: [],
        explicits: [
          '700% increased Armour and Evasion',
          "Can't use Body Armour",
          'You can wield Two-Handed Axes, Maces and Swords in one hand',
          'This item gains bonuses from Socketed Items as though it was a Body Armour',
        ],
      };

      const attackGroup = {
        id: 'sg_attack',
        label: 'Hammer',
        enabled: true,
        weaponSets: [1, 2] as Array<1 | 2>,
        gems: [{ instanceId: 'g1', gemId: 'poe2_hammer_of_the_gods', level: 20, quality: 0, enabled: true }],
      };

      const withoutBringer: Build = {
        ...base,
        items: { ...base.items, [mace1.id]: mace1, [mace2.id]: mace2, [chest.id]: chest },
        equipped: { ...base.equipped, 'Weapon 1': mace1.id, 'Weapon 2': mace2.id, 'Body Armour': chest.id },
        skills: [attackGroup],
        mainSkillGroupId: attackGroup.id,
      };
      delete withoutBringer.equipped.Helmet;

      const withBringer: Build = {
        ...withoutBringer,
        items: { ...withoutBringer.items, [bringer.id]: bringer },
        equipped: { ...withoutBringer.equipped, Helmet: bringer.id },
      };

      expect(canWieldTwoHandedMartialInOneHand(withoutBringer)).toBe(false);
      expect(canWieldTwoHandedMartialInOneHand(withBringer)).toBe(true);
      expect(hasCantUseBodyArmour(withoutBringer)).toBe(false);
      expect(hasCantUseBodyArmour(withBringer)).toBe(true);

      // Non-martial 2H weapons remain two-handed even with Bringer of Rain
      expect(canWieldWeaponInOneHand({ weaponType: 'Mace', twoHanded: true }, true)).toBe(true);
      expect(canWieldWeaponInOneHand({ weaponType: 'Axe', twoHanded: true }, true)).toBe(true);
      expect(canWieldWeaponInOneHand({ weaponType: 'Sword', twoHanded: true }, true)).toBe(true);
      expect(canWieldWeaponInOneHand({ weaponType: 'Bow', twoHanded: true }, true)).toBe(false);
      expect(canWieldWeaponInOneHand({ weaponType: 'Crossbow', twoHanded: true }, true)).toBe(false);
      expect(canWieldWeaponInOneHand({ weaponType: 'Quarterstaff', twoHanded: true }, true)).toBe(false);
      expect(canWieldWeaponInOneHand({ weaponType: 'Staff', twoHanded: true }, true)).toBe(false);

      const outWithout = calculateBuild(withoutBringer);
      const outWith = calculateBuild(withBringer);

      // Dual-wielding both 2H maces raises speed & average hit
      expect(outWith.offence.speed).toBeGreaterThan(outWithout.offence.speed);
      expect(outWith.offence.averageHit).toBeGreaterThan(outWithout.offence.averageHit);
      // Chest (+250 Life, +40% Fire Res) is disabled by Bringer of Rain
      expect(outWith.defence.life).toBeLessThan(outWithout.defence.life - 200);
      expect(outWith.defence.fireResist).toBeLessThan(outWithout.defence.fireResist);

      // Socketed rune resolution helper executes cleanly on Bringer of Rain
      const runeLines = resolvePoe2ItemLocalRuneLines('Helmet', bringer);
      expect(Array.isArray(runeLines)).toBe(true);
    });

    it("PoE 1 The Bringer of Rain: disables Body Armour ('Can't use Chest armour')", () => {
      const base = createSamplePoe1Build();
      const chest: Item = {
        id: 'poe1_chest',
        name: 'Life Chest',
        baseName: 'Astral Plate',
        rarity: 'RARE',
        slotType: 'Body Armour',
        quality: 20,
        armourStats: { armour: 700 },
        implicits: [],
        explicits: ['+180 to maximum Life', '+45% to Cold Resistance'],
      };
      const bringerPoe1: Item = {
        id: 'poe1_bringer',
        name: 'The Bringer of Rain',
        baseName: 'Nightmare Bascinet',
        rarity: 'UNIQUE',
        slotType: 'Helmet',
        quality: 20,
        armourStats: { armour: 200, evasion: 200 },
        implicits: [],
        explicits: ["Can't use Chest armour"],
      };

      const withChestOnly: Build = {
        ...base,
        items: { ...base.items, [chest.id]: chest },
        equipped: { ...base.equipped, 'Body Armour': chest.id },
      };
      delete withChestOnly.equipped.Helmet;

      const withBringer: Build = {
        ...withChestOnly,
        items: { ...withChestOnly.items, [bringerPoe1.id]: bringerPoe1 },
        equipped: { ...withChestOnly.equipped, Helmet: bringerPoe1.id },
      };

      expect(hasCantUseBodyArmour(withBringer)).toBe(true);
      const outNoBringer = calculateBuild(withChestOnly);
      const outBringer = calculateBuild(withBringer);
      expect(outBringer.defence.life).toBeLessThan(outNoBringer.defence.life - 150);
    });

    it('PoE 1 Dual Wielding grants inherent 10% more Attack Speed and 20% Attack Block', () => {
      const base = createSamplePoe1Build();
      const sword1 = makeWeapon({
        id: 'dw_s1',
        name: 'Foil One',
        baseName: 'Jewelled Foil',
        weaponStats: { weaponType: 'Sword', twoHanded: false, physicalMin: 100, physicalMax: 200, attacksPerSecond: 1.6, critChance: 5.5 },
      });
      const sword2 = makeWeapon({
        id: 'dw_s2',
        name: 'Foil Two',
        baseName: 'Jewelled Foil',
        weaponStats: { weaponType: 'Sword', twoHanded: false, physicalMin: 100, physicalMax: 200, attacksPerSecond: 1.6, critChance: 5.5 },
      });
      const strikeGroup = {
        id: 'sg_strike',
        label: 'Cyclone',
        enabled: true,
        gems: [{ instanceId: 'g_hs', gemId: 'poe1_cyclone', level: 20, quality: 0, enabled: true }],
      };

      const singleHand: Build = {
        ...base,
        items: { ...base.items, [sword1.id]: sword1, [sword2.id]: sword2 },
        equipped: { ...base.equipped, 'Weapon 1': sword1.id },
        skills: [strikeGroup],
        mainSkillGroupId: strikeGroup.id,
      };
      delete singleHand.equipped['Weapon 2'];

      const dualWield: Build = {
        ...singleHand,
        equipped: { ...singleHand.equipped, 'Weapon 2': sword2.id },
      };

      const out1H = calculateBuild(singleHand);
      const outDW = calculateBuild(dualWield);

      expect(outDW.offence.speed / out1H.offence.speed).toBeCloseTo(1.1, 2);
      expect(outDW.defence.blockChance - out1H.defence.blockChance).toBeGreaterThanOrEqual(20);
    });

    it("Kalandra's Touch mirrors opposite Ring stats and does not infinitely recurse when double-equipped", () => {
      const base = createSamplePoe1Build();
      const bigRing: Item = {
        id: 'ring_big',
        name: 'Big Ring',
        baseName: 'Two-Stone Ring',
        rarity: 'RARE',
        slotType: 'Ring 1',
        quality: 0,
        implicits: [],
        explicits: ['+80 to maximum Life', '+40% to Fire Resistance'],
      };
      const kalandra: Item = {
        id: 'ring_kalandra',
        name: "Kalandra's Touch",
        nameZh: '卡兰德之触',
        baseName: 'Ring',
        rarity: 'UNIQUE',
        slotType: 'Ring 1',
        quality: 0,
        implicits: [],
        explicits: ['Reflects your other Ring'],
      };
      const kalandra2: Item = { ...kalandra, id: 'ring_kalandra_2' };

      const oneRing: Build = {
        ...base,
        items: { ...base.items, [bigRing.id]: bigRing, [kalandra.id]: kalandra, [kalandra2.id]: kalandra2 },
        equipped: { ...base.equipped, 'Ring 1': bigRing.id },
      };
      delete oneRing.equipped['Ring 2'];

      const mirrored: Build = { ...oneRing, equipped: { ...oneRing.equipped, 'Ring 2': kalandra.id } };
      const doubleKalandra: Build = {
        ...oneRing,
        equipped: { ...oneRing.equipped, 'Ring 1': kalandra.id, 'Ring 2': kalandra2.id },
      };

      const outOne = calculateBuild(oneRing);
      const outMirrored = calculateBuild(mirrored);
      const outDouble = calculateBuild(doubleKalandra);

      expect(outMirrored.defence.life - outOne.defence.life).toBeGreaterThanOrEqual(80);
      expect(Number.isFinite(outDouble.defence.life)).toBe(true);
    });
  });

  describe('2. Defence Keystones, Pools & Hard Caps', () => {
    it('Chaos Inoculation locks Life to 1 and Chaos Resistance to 100% even with negative chaos res mods', () => {
      const base = createSamplePoe1Build();
      const out = calculateBuild(
        withCustomMods(base, 'Maximum Life becomes 1, Immune to Chaos Damage\n-80% to Chaos Resistance'),
      );
      expect(out.defence.life).toBe(1);
      expect(out.defence.chaosResist).toBe(100);
    });

    it('Iron Reflexes converts 100% of Evasion Rating into Armour and zeroes Evasion', () => {
      const base = createSamplePoe1Build();
      const withEva = calculateBuild(withCustomMods(base, '+2000 to Evasion Rating'));
      const withIr = calculateBuild(
        withCustomMods(base, '+2000 to Evasion Rating\nConverts all Evasion Rating to Armour'),
      );
      expect(withEva.defence.evasion).toBeGreaterThan(1500);
      expect(withIr.defence.evasion).toBe(0);
      expect(withIr.defence.armour).toBeGreaterThan(withEva.defence.armour + 1500);
    });

    it('Blood Magic removes all Mana (Mana === 0)', () => {
      const base = createSamplePoe1Build();
      const out = calculateBuild(
        withCustomMods(base, 'Removes all mana\nSkills Cost Life instead of Mana'),
      );
      expect(out.defence.mana).toBe(0);
    });

    it('Mind Over Matter increases Effective Hit Pool when Mana pool is available', () => {
      const base = createSamplePoe1Build();
      const noAuras: Build = {
        ...base,
        skills: base.skills.map((g) => (g.id === base.mainSkillGroupId ? g : { ...g, enabled: false })),
      };
      const noMom = calculateBuild(withCustomMods(noAuras, '+1500 to maximum Mana'));
      const withMom = calculateBuild(
        withCustomMods(noAuras, '+1500 to maximum Mana\n40% of Damage is taken from Mana before Life'),
      );
      expect(withMom.defence.effectiveHitPool).toBeGreaterThan(noMom.defence.effectiveHitPool * 1.15);
    });

    it('Elemental Resistance cap defaults to 75%, rises with +max res, and clamps at 90% hard cap', () => {
      const base = createSamplePoe1Build();
      const capped75 = calculateBuild(withCustomMods(base, '+200% to Fire Resistance'));
      const capped82 = calculateBuild(
        withCustomMods(base, '+200% to Fire Resistance\n+7% to maximum Fire Resistance'),
      );
      const clamped90 = calculateBuild(
        withCustomMods(base, '+200% to Fire Resistance\n+30% to maximum Fire Resistance'),
      );
      expect(capped75.defence.fireResist).toBe(75);
      expect(capped82.defence.fireResist).toBe(82);
      expect(clamped90.defence.fireResist).toBe(90);
    });

    it('Spell Suppression caps at 100% and Block Chance caps at 75% by default', () => {
      const base = createSamplePoe1Build();
      const out = calculateBuild(
        withCustomMods(base, '+160% chance to Suppress Spell Damage\n+120% Chance to Block Attack Damage'),
      );
      expect(out.defence.spellSuppressionChance).toBe(100);
      expect(out.defence.blockChance).toBe(75);
    });

    it('Ward scales cleanly with increased Global Defences', () => {
      const base = createSamplePoe1Build();
      const flatWard = calculateBuild(withCustomMods(base, '+300 to Ward'));
      const scaledWard = calculateBuild(withCustomMods(base, '+300 to Ward\n50% increased Global Defences'));
      expect(flatWard.defence.ward).toBeGreaterThanOrEqual(300);
      expect(scaledWard.defence.ward).toBeGreaterThan(flatWard.defence.ward! * 1.35);
    });
  });

  describe('3. Offence Isolation, Crit, Conversion & Ailments', () => {
    it('Resolute Technique locks Hit Chance to 100% and Crit Chance to 0% regardless of crit investment', () => {
      const base = createSamplePoe1Build();
      const axe = makeWeapon({ id: 'rt_axe', weaponStats: { weaponType: 'Axe', twoHanded: false, physicalMin: 120, physicalMax: 220, attacksPerSecond: 1.5, critChance: 8 } });
      const strikeGroup = {
        id: 'sg_rt',
        label: 'Cyclone',
        enabled: true,
        gems: [{ instanceId: 'g_rt', gemId: 'poe1_cyclone', level: 20, quality: 0, enabled: true }],
      };
      const build: Build = {
        ...base,
        items: { ...base.items, [axe.id]: axe },
        equipped: { ...base.equipped, 'Weapon 1': axe.id },
        skills: [strikeGroup],
        mainSkillGroupId: strikeGroup.id,
        config: {
          ...base.config,
          customMods: "Your hits can't be Evaded\nNever deal Critical Strikes\n500% increased Critical Strike Chance",
        },
      };
      const out = calculateBuild(build);
      expect(out.offence.hitChance).toBe(100);
      expect(out.offence.critChance).toBe(0);
    });

    it('isolates Attack vs Spell modifiers cleanly (Spell Damage never scales Attack; Attack Speed never scales Spell)', () => {
      const spellBase = createSamplePoe1Build();
      const spellNormal = calculateBuild(spellBase);
      const spellWithAtkSpeed = calculateBuild(withCustomMods(spellBase, '100% increased Attack Speed'));
      const spellWithSpellDmg = calculateBuild(withCustomMods(spellBase, '100% increased Spell Damage'));

      expect(spellWithAtkSpeed.offence.speed).toBeCloseTo(spellNormal.offence.speed, 4);
      expect(spellWithSpellDmg.offence.totalDps).toBeGreaterThan(spellNormal.offence.totalDps);

      const axe = makeWeapon({ id: 'iso_axe' });
      const atkGroup = {
        id: 'sg_iso',
        label: 'Cyclone',
        enabled: true,
        gems: [{ instanceId: 'g_iso', gemId: 'poe1_cyclone', level: 20, quality: 0, enabled: true }],
      };
      const atkBase: Build = {
        ...spellBase,
        items: { ...spellBase.items, [axe.id]: axe },
        equipped: { ...spellBase.equipped, 'Weapon 1': axe.id },
        skills: [atkGroup],
        mainSkillGroupId: atkGroup.id,
      };
      const atkNormal = calculateBuild(atkBase);
      const atkWithSpellDmg = calculateBuild(withCustomMods(atkBase, '200% increased Spell Damage'));
      const atkWithAtkDmg = calculateBuild(withCustomMods(atkBase, '200% increased Physical Damage'));

      expect(atkWithSpellDmg.offence.averageHit).toBeCloseTo(atkNormal.offence.averageHit, 2);
      expect(atkWithAtkDmg.offence.averageHit).toBeGreaterThan(atkNormal.offence.averageHit);
    });

    it('Avatar of Fire zeroes all non-Fire damage types', () => {
      const base = createSamplePoe1Build();
      const out = calculateBuild(
        withCustomMods(base, '50% of Physical, Cold and Lightning Damage Converted to Fire Damage\nDeal no Non-Fire Damage'),
      );
      expect(out.offence.damageByType.Fire.average).toBeGreaterThan(0);
      expect(out.offence.damageByType.Physical.average).toBe(0);
      expect(out.offence.damageByType.Cold.average).toBe(0);
      expect(out.offence.damageByType.Lightning.average).toBe(0);
      expect(out.offence.damageByType.Chaos.average).toBe(0);
    });

    it('Gain Damage as Extra Element stacks additively onto hit damage without reducing base type', () => {
      const base = createSamplePoe1Build();
      const outNormal = calculateBuild(base);
      const outExtra = calculateBuild(withCustomMods(base, 'Gain 50% of Lightning Damage as Extra Cold Damage'));
      expect(outExtra.offence.damageByType.Lightning.average).toBeCloseTo(
        outNormal.offence.damageByType.Lightning.average,
        2,
      );
      expect(outExtra.offence.damageByType.Cold.average).toBeGreaterThan(
        outNormal.offence.damageByType.Cold.average,
      );
      expect(outExtra.offence.totalDps).toBeGreaterThan(outNormal.offence.totalDps);
    });

    it('Ailments (Ignite / Poison) produce positive DoT DPS when chance & base damage exist', () => {
      const base = createSamplePoe1Build();
      const igniteOut = calculateBuild(
        withCustomMods(base, 'Adds 100 to 200 Fire Damage to Spells\n100% chance to Ignite'),
      );
      expect(igniteOut.offence.igniteDps).toBeGreaterThan(0);

      const poisonOut = calculateBuild(
        withCustomMods(base, 'Adds 100 to 200 Chaos Damage to Spells\n100% chance to Poison on Hit'),
      );
      expect(poisonOut.offence.poisonDps).toBeGreaterThan(0);
    });
  });

  describe('4. PoE 2 Spirit, Weapon Sets & Bilingual Parity', () => {
    it('PoE 2 Weapon Set 1 vs Set 2 swaps active weapons cleanly', () => {
      const base = createSamplePoe2Build();
      const weakWand = makeWeapon({
        id: 'ws_w1',
        name: 'Starter Wand',
        baseName: 'Attuned Wand',
        weaponStats: { weaponType: 'Wand', twoHanded: false, physicalMin: 10, physicalMax: 20, attacksPerSecond: 1.2, critChance: 5 },
        explicits: ['10% increased Spell Damage'],
      });
      const strongWand = makeWeapon({
        id: 'ws_w2',
        name: 'Endgame Wand',
        baseName: 'Attuned Wand',
        slotType: 'Weapon 1 Swap',
        weaponStats: { weaponType: 'Wand', twoHanded: false, physicalMin: 10, physicalMax: 20, attacksPerSecond: 1.2, critChance: 5 },
        explicits: ['180% increased Spell Damage', '+3 to Level of all Lightning Spell Skills'],
      });
      const ws1Build: Build = {
        ...base,
        activeWeaponSet: 1,
        items: { ...base.items, [weakWand.id]: weakWand, [strongWand.id]: strongWand },
        equipped: { ...base.equipped, 'Weapon 1': weakWand.id, 'Weapon 1 Swap': strongWand.id },
      };
      const ws2Build: Build = { ...ws1Build, activeWeaponSet: 2 };

      const out1 = calculateBuild(ws1Build);
      const out2 = calculateBuild(ws2Build);
      expect(out2.offence.totalDps).toBeGreaterThan(out1.offence.totalDps * 1.5);
    });

    it('EN and ZH-CN equivalent modifier lines yield bit-for-bit identical calculation outputs', () => {
      const base = createSamplePoe2Build();
      const enMods = [
        '+120 to maximum Life',
        '30% increased maximum Energy Shield',
        '+35% to Fire Resistance',
        '40% increased Spell Damage',
        '15% increased Cast Speed',
      ].join('\n');
      const zhMods = [
        '+120 最大生命',
        '最大能量护盾提高 30%',
        '+35% 火焰抗性',
        '法术伤害提高 40%',
        '施法速度提高 15%',
      ].join('\n');

      const outEn = calculateBuild(withCustomMods(base, enMods));
      const outZh = calculateBuild(withCustomMods(base, zhMods));

      expect(outZh.defence.life).toBe(outEn.defence.life);
      expect(outZh.defence.energyShield).toBe(outEn.defence.energyShield);
      expect(outZh.defence.fireResist).toBe(outEn.defence.fireResist);
      expect(outZh.offence.speed).toBe(outEn.offence.speed);
      expect(outZh.offence.totalDps).toBe(outEn.offence.totalDps);
    });
  });

  describe('5. Wave 4O Offence & Mechanics Parity Regressions (PoE 1 & PoE 2)', () => {
    beforeAll(() => {
      const dataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../apps/web/public/data');
      const poe1Gems = JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-gems.json'), 'utf-8')) as CompactGemsPayload;
      const poe2Gems = JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-gems.json'), 'utf-8')) as CompactGemsPayload;
      registerGemsData('poe1', poe1Gems);
      registerGemsData('poe2', poe2Gems);
    });

    it('PoE 1 Hexblast: Chaos damage uses lowest Elemental Resistance (after Eldritch Exposure) + Elemental Penetration + Bear Trap Mine debuff', () => {
      const base = createSamplePoe1Build();
      const hexGroup = {
        id: 'sg_hexblast',
        label: 'Hexblast Mine',
        enabled: true,
        gems: [
          { instanceId: 'hb1', gemId: 'poe1_hexblast', level: 20, quality: 0, enabled: true },
          { instanceId: 'hb2', gemId: 'poe1_supporthighimpactmine', level: 20, quality: 0, enabled: true },
        ],
      };
      const bearTrapGroup = {
        id: 'sg_beartrap',
        label: 'Bear Trap',
        enabled: true,
        gems: [{ instanceId: 'bt1', gemId: 'poe1_beartrap', level: 20, quality: 0, enabled: true }],
      };
      const plainGloves: Item = {
        id: 'item_gloves_plain',
        name: 'Plain Gloves',
        baseName: 'Silk Gloves',
        rarity: 'RARE',
        slotType: 'Gloves',
        quality: 0,
        implicits: [],
        explicits: [],
      };
      const glovesExp: Item = {
        id: 'item_gloves_exp',
        name: 'Exposure Gloves',
        baseName: 'Silk Gloves',
        rarity: 'RARE',
        slotType: 'Gloves',
        quality: 0,
        implicits: ['Inflict Fire Exposure on Hit, applying -25% to Fire Resistance'],
        explicits: [],
      };
      const baseHex: Build = {
        ...base,
        items: { ...base.items, [plainGloves.id]: plainGloves },
        equipped: { ...base.equipped, Gloves: plainGloves.id },
        skills: [hexGroup],
        mainSkillGroupId: hexGroup.id,
        config: {
          ...base.config,
          enemyShocked: false,
          shockValue: 0,
          enemyFireResist: 50,
          enemyColdResist: 50,
          enemyLightningResist: 50,
          enemyChaosResist: 30,
          customMods: 'Damage Penetrates 10% Elemental Resistances',
        },
      };
      const withFireExposure: Build = {
        ...baseHex,
        items: { ...baseHex.items, [glovesExp.id]: glovesExp },
        equipped: { ...baseHex.equipped, Gloves: glovesExp.id },
      };
      const withBearTrap: Build = {
        ...withFireExposure,
        skills: [hexGroup, bearTrapGroup],
      };

      const outChaosLowest = calculateBuild(baseHex);
      const outFireLowestWithPen = calculateBuild(withFireExposure);
      const outWithBearTrap = calculateBuild(withBearTrap);

      // Fire res drops 50 -> 25 (< Chaos 30) and Elemental Penetration drops it to 15 (0.85 / 0.70 = +21.4% MORE)
      expect(outFireLowestWithPen.offence.averageHit).toBeGreaterThan(outChaosLowest.offence.averageHit * 1.18);
      // Bear Trap adds +25% increased Damage Taken from Mine Hits independently of Trap flag
      expect(outWithBearTrap.offence.averageHit / outFireLowestWithPen.offence.averageHit).toBeCloseTo(1.25, 2);
    });

    it('PoE 1 Eye of Winter: applies official DistanceRamp (0% at dist 0, ~133.33% at default 40, 200% at 60)', () => {
      const base = createSamplePoe1Build();
      const eowGroup = {
        id: 'sg_eow',
        label: 'Eye of Winter',
        enabled: true,
        gems: [{ instanceId: 'eow1', gemId: 'poe1_eyeofwinter', level: 20, quality: 0, enabled: true }],
      };
      const mkEow = (dist?: number): Build => ({
        ...base,
        skills: [eowGroup],
        mainSkillGroupId: eowGroup.id,
        config: {
          ...base.config,
          enemyShocked: false,
          shockValue: 0,
          rawInputs: dist === undefined ? {} : { projectileDistance: dist },
        },
      });

      const out0 = calculateBuild(mkEow(0));
      const outDefault = calculateBuild(mkEow(undefined));
      const out60 = calculateBuild(mkEow(60));

      expect(outDefault.offence.averageHit / out0.offence.averageHit).toBeCloseTo(2.3333, 1);
      expect(out60.offence.averageHit / out0.offence.averageHit).toBeCloseTo(3.0, 1);
    });

    it('PoE 1 Wave of Conviction Exposure scales enemy Fire Resist accurately', () => {
      const base = createSamplePoe1Build();
      const wocGroup = {
        id: 'sg_woc',
        label: 'Wave of Conviction',
        enabled: true,
        gems: [{ instanceId: 'woc1', gemId: 'poe1_waveofconviction', level: 20, quality: 0, enabled: true }],
      };
      const fireBase: Build = {
        ...base,
        config: {
          ...base.config,
          enemyShocked: false,
          shockValue: 0,
          enemyFireResist: 50,
          customMods: 'Adds 200 to 200 Fire Damage to Spells',
          rawInputs: {},
        },
      };
      const withWocFire: Build = {
        ...fireBase,
        skills: [...fireBase.skills, wocGroup],
        config: {
          ...fireBase.config,
          rawInputs: { waveOfConvictionExposureType: 'Fire' },
        },
      };

      const outBase = calculateBuild(fireBase);
      const outWoc = calculateBuild(withWocFire);
      // -15% Fire Exposure moves enemy res 50% -> 35% (0.65 / 0.50 = 1.30x Fire damage)
      expect(outWoc.offence.damageByType.Fire.average / outBase.offence.damageByType.Fire.average).toBeCloseTo(1.3, 2);
    });

    it('PoE 1 ShockStacks multi-stack cap (100%) and socketed Jewel {mutated} Lucky Lightning Damage', () => {
      const base = createSamplePoe1Build();
      const shockSingle: Build = {
        ...base,
        config: {
          ...base.config,
          enemyShocked: true,
          shockValue: 2,
          rawInputs: { ShockStacks: 1 },
        },
      };
      const shockMulti: Build = {
        ...shockSingle,
        config: {
          ...shockSingle.config,
          rawInputs: { ShockStacks: 50 },
        },
      };
      const outSingle = calculateBuild(shockSingle);
      const outMulti = calculateBuild(shockMulti);
      // 1 stack = 2% taken (1.02x); 50 stacks = 100% taken (2.00x) instead of capping at 50%
      expect(outMulti.offence.averageHit / outSingle.offence.averageHit).toBeCloseTo(2.0 / 1.02, 2);

      // Socketed Jewel with {mutated} Lucky Lightning line skews wide min..max toward (min + 2*max)/3
      const wideLit: Build = {
        ...base,
        config: {
          ...base.config,
          enemyShocked: false,
          shockValue: 0,
          customMods: 'Adds 1 to 1000 Lightning Damage to Spells',
        },
      };
      const luckyJewel: Item = {
        id: 'reg_lucky_jewel',
        name: 'Foulborn Nightmare',
        baseName: 'Cobalt Jewel',
        rarity: 'UNIQUE',
        slotType: 'Any',
        quality: 0,
        implicits: [],
        explicits: ["{mutated}Lightning Damage with Hits is Lucky if you've Blocked Spell Damage Recently"],
      };
      const existingSocketId = Object.keys(base.tree.socketedJewels ?? {})[0];
      const targetSocketId = existingSocketId ? Number(existingSocketId) : (wideLit.tree.allocatedNodeIds[0] ?? 1100);
      const withLuckyJewel: Build = {
        ...wideLit,
        items: { ...wideLit.items, [luckyJewel.id]: luckyJewel },
        tree: {
          ...wideLit.tree,
          allocatedNodeIds: wideLit.tree.allocatedNodeIds.includes(targetSocketId)
            ? wideLit.tree.allocatedNodeIds
            : [...wideLit.tree.allocatedNodeIds, targetSocketId],
          socketedJewels: { ...(wideLit.tree.socketedJewels ?? {}), [targetSocketId]: luckyJewel.id },
        },
      };
      const outNormalLit = calculateBuild(wideLit);
      const outLuckyLitUnblocked = calculateBuild(withLuckyJewel);
      expect(outLuckyLitUnblocked.offence.damageByType.Lightning.average).toBeCloseTo(
        outNormalLit.offence.damageByType.Lightning.average,
        2,
      );
      const outLuckyLit = calculateBuild({
        ...withLuckyJewel,
        config: {
          ...withLuckyJewel.config,
          rawInputs: { ...(withLuckyJewel.config.rawInputs ?? {}), conditionBlockedSpellRecently: true },
        },
      });
      expect(outLuckyLit.offence.damageByType.Lightning.average).toBeGreaterThan(
        outNormalLit.offence.damageByType.Lightning.average * 1.18,
      );
    });

    it('keeps stale Aspect web counts inert across disable, removal and XML reload', () => {
      const build = xmlToBuild(`<PathOfBuilding>
        <Build level="90" className="Witch" ascendClassName="None" mainSocketGroup="1" targetVersion="3_0"/>
        <Tree activeSpec="1"><Spec treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447"/></Tree>
        <Skills><Skill enabled="true" mainActiveSkill="1"><Gem skillId="Fireball" nameSpec="Fireball" level="20" quality="0" enabled="true"/></Skill></Skills>
        <Items activeItemSet="1"><Item id="1">Rarity: NORMAL
Kinetic Wand
Implicits: 0</Item><Item id="2">Rarity: RARE
Attributes
Paua Amulet
Implicits: 0
+400 to all Attributes</Item>
          <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/><Slot name="Amulet" itemId="2"/></ItemSet></Items>
        <Config/>
      </PathOfBuilding>`);
      const dps = () => calculateBuild(build).offence.hitDps;
      for (const count of [3, 12]) {
        build.config.rawInputs = { aspectOfTheSpiderWebStacks: count };
        expect(dps()).toBe(1608.57);
      }
      build.skills.push({ id: 'aspect', enabled: true, label: '', gems: [
        { instanceId: 'web', gemId: 'poe1_aspectofthespider', level: 20, quality: 0, enabled: true },
      ] });
      expect(dps()).toBe(1849.85);
      build.config.customMods = "Aspect of the Spider can inflict Spider's Web on Enemies an additional time";
      expect(dps()).toBe(1930.28);
      build.skills[1]!.gems[0]!.enabled = false;
      expect(dps()).toBe(1608.57);
      expect(calculateBuild(xmlToBuild(buildToPobXml(build))).offence.hitDps).toBe(1608.57);
      build.skills.pop();
      expect(dps()).toBe(1608.57);
    });

    it('PoE 1 Aspect of the Spider web stacks, Bonechill Chilled/ChillingArea gate, and multi-tag {tags:...}{crafted} Socketed Skills MORE damage', () => {
      const rawBase = createSamplePoe1Build();
      const base: Build = {
        ...rawBase,
        config: {
          ...rawBase.config,
          enemyShocked: false,
          shockValue: 0,
          enemyChilled: false,
          rawInputs: {},
        },
      };
      const spiderGroup = {
        id: 'sg_spider',
        label: 'Spider',
        enabled: true,
        gems: [{ instanceId: 'sp1', gemId: 'poe1_aspectofthespider', level: 20, quality: 0, enabled: true }],
      };
      const outNoSpider = calculateBuild(base);
      const outSpiderCapped3 = calculateBuild({
        ...base,
        skills: [...base.skills, spiderGroup],
        config: { ...base.config, rawInputs: { aspectOfTheSpiderWebStacks: 4 } },
      });
      // Base Spider's Web cap is 3 (+15% increased Damage Taken) without an extra-web modifier
      expect(outSpiderCapped3.offence.averageHit / outNoSpider.offence.averageHit).toBeCloseTo(1.15, 2);
      const outSpider4 = calculateBuild({
        ...base,
        skills: [...base.skills, spiderGroup],
        config: {
          ...base.config,
          customMods: "Aspect of the Spider can inflict Spider's Web on Enemies an additional time",
          rawInputs: { aspectOfTheSpiderWebStacks: 4 },
        },
      });
      // With +1 max Spider's Web modifier (Fenumus' Spinnerets), 4 Spider Webs = +20% increased Damage Taken
      expect(outSpider4.offence.averageHit / outNoSpider.offence.averageHit).toBeCloseTo(1.2, 2);

      // Bonechill on Frostblink does NOT apply when enemyChilled is false, but DOES apply on Vortex (Chilling Area)
      const coldBase: Build = {
        ...base,
        config: {
          ...base.config,
          enemyChilled: false,
          customMods: 'Adds 200 to 200 Cold Damage to Spells',
        },
      };
      const frostblinkBonechill = {
        id: 'sg_fb_bc',
        label: 'Frostblink Bonechill',
        enabled: true,
        gems: [
          { instanceId: 'fb1', gemId: 'poe1_frostblink', level: 20, quality: 0, enabled: true },
          { instanceId: 'bc1', gemId: 'poe1_supportbonechill', level: 20, quality: 0, enabled: true },
        ],
      };
      const vortexBonechill = {
        id: 'sg_vx_bc',
        label: 'Vortex Bonechill',
        enabled: true,
        gems: [
          { instanceId: 'vx1', gemId: 'poe1_vortex', level: 20, quality: 0, enabled: true },
          { instanceId: 'bc2', gemId: 'poe1_supportbonechill', level: 20, quality: 0, enabled: true },
        ],
      };
      const outColdPlain = calculateBuild(coldBase);
      const outFbUnchilled = calculateBuild({ ...coldBase, skills: [...coldBase.skills, frostblinkBonechill] });
      const outVxChillingArea = calculateBuild({ ...coldBase, skills: [...coldBase.skills, vortexBonechill] });
      expect(outFbUnchilled.offence.damageByType.Cold.average).toBeCloseTo(
        outColdPlain.offence.damageByType.Cold.average,
        2,
      );
      expect(outVxChillingArea.offence.damageByType.Cold.average).toBeGreaterThan(
        outColdPlain.offence.damageByType.Cold.average * 1.1,
      );

      // Multi-tag `{tags:caster,damage}{crafted}Socketed Skills deal 40% more Spell Damage` on Weapon 1 applies cleanly
      const plainDagger = makeWeapon({
        id: 'reg_plain_dagger',
        name: 'Plain Dagger',
        baseName: 'Imperial Skean',
        weaponStats: { weaponType: 'Dagger', twoHanded: false, physicalMin: 20, physicalMax: 40, attacksPerSecond: 1.5, critChance: 6.5 },
        explicits: [],
      });
      const multiTagWeapon = makeWeapon({
        id: 'reg_elder_dagger',
        name: 'Elder Dagger',
        baseName: 'Imperial Skean',
        weaponStats: { weaponType: 'Dagger', twoHanded: false, physicalMin: 20, physicalMax: 40, attacksPerSecond: 1.5, critChance: 6.5 },
        explicits: ['{tags:caster,damage}{crafted}Socketed Skills deal 40% more Spell Damage'],
      });
      const mainGrp = base.skills.find((s) => s.id === base.mainSkillGroupId) ?? base.skills[0]!;
      const slottedGroup = { ...mainGrp, slot: 'Weapon 1' as const };
      const plainSlotted: Build = {
        ...base,
        skills: [slottedGroup],
        mainSkillGroupId: slottedGroup.id,
        items: { ...base.items, [plainDagger.id]: plainDagger },
        equipped: { ...base.equipped, 'Weapon 1': plainDagger.id },
      };
      const elderSlotted: Build = {
        ...plainSlotted,
        items: { ...plainSlotted.items, [multiTagWeapon.id]: multiTagWeapon },
        equipped: { ...plainSlotted.equipped, 'Weapon 1': multiTagWeapon.id },
      };
      const outPlainSlot = calculateBuild(plainSlotted);
      const outElderSlot = calculateBuild(elderSlotted);
      expect(outElderSlot.offence.averageHit / outPlainSlot.offence.averageHit).toBeCloseTo(1.4, 2);

      // Righteous Fire of Arcane Devotion grants MORE Cast Speed when Life Unreserved > 1 and Mana > 0
      const rfArcGroup = {
        id: 'sg_rf_arc',
        label: 'RF Arcane',
        enabled: true,
        gems: [{ instanceId: 'rfa1', gemId: 'poe1_righteousfirealtx', level: 20, quality: 0, enabled: true }],
      };
      const outWithRfArc = calculateBuild({ ...base, skills: [...base.skills, rfArcGroup] });
      expect(outWithRfArc.offence.speed).toBeGreaterThan(outNoSpider.offence.speed * 1.18);
    });

    it('PoE 1 Impale uses pre-mitigation physical hit with combined-stack armour PDR and DoT caps at 35,791,394', () => {
      const base = createSamplePoe1Build();
      const bigAxe = makeWeapon({
        id: 'reg_imp_axe',
        name: 'Impale Chopper',
        baseName: 'Vaal Axe',
        weaponStats: { weaponType: 'Axe', twoHanded: true, physicalMin: 800, physicalMax: 1200, attacksPerSecond: 1.5, critChance: 5 },
      });
      const cycGroup = {
        id: 'sg_imp_cyc',
        label: 'Cyclone Impale',
        enabled: true,
        gems: [
          { instanceId: 'c1', gemId: 'poe1_cyclone', level: 20, quality: 0, enabled: true },
          { instanceId: 'c2', gemId: 'poe1_supportimpale', level: 20, quality: 0, enabled: true },
        ],
      };
      const mkCyc = (enemyArmour: number, extraMod = ''): Build => ({
        ...base,
        items: { ...base.items, [bigAxe.id]: bigAxe },
        equipped: { ...base.equipped, 'Weapon 1': bigAxe.id },
        skills: [cycGroup],
        mainSkillGroupId: cycGroup.id,
        config: {
          ...base.config,
          enemyShocked: false,
          shockValue: 0,
          enemyArmour,
          customMods: `100% chance to Impale Enemies on Hit with Attacks\nYour Hits can't be Evaded${extraMod ? `\n${extraMod}` : ''}`,
        },
      });
      const outNoArmour = calculateBuild(mkCyc(0));
      const outArmour5 = calculateBuild(mkCyc(20000));
      const outArmour6 = calculateBuild(mkCyc(20000, 'Impales you inflict last 1 additional Hit'));
      expect(outNoArmour.offence.impaleDps ?? 0).toBeGreaterThan(0);
      // With 0 armour and Lv20 Impale Support (28% increased Impale Effect), 5 stacks = exact 5 * 0.10 * 1.28 = 0.64x hitDps
      expect((outNoArmour.offence.impaleDps ?? 0) / outNoArmour.offence.hitDps).toBeCloseTo(0.64, 2);
      // Under 20k enemy armour, 6 stacks beats 5 stacks by > 6/5 (1.20x) due to combined-stack armour PDR
      expect((outArmour6.offence.impaleDps ?? 0) / Math.max(1, outArmour5.offence.impaleDps ?? 0)).toBeGreaterThan(1.2);

      // PoE 1 DoT engine cap: 35,791,394 DPS
      const cappedPoison = calculateBuild(
        withCustomMods(
          base,
          'Adds 5000000 to 5000000 Chaos Damage to Spells\n100% chance to Poison on Hit\n500% increased Chaos Damage',
        ),
      );
      expect(cappedPoison.offence.poisonDps).toBeLessThanOrEqual(35_791_394);
      expect(cappedPoison.offence.poisonDps).toBeGreaterThan(35_000_000);
    });

    it('PoE 2 Pounce (Predator\'s Mark): sums active non-Pounce minion limits (0 alone, 5/8 Living Lightning I/II, 15 cap with SRS+LL), ignores Mark support, and yields to active Mark', () => {
      const rawBase = createSamplePoe2Build();
      const base: Build = {
        ...rawBase,
        config: { ...rawBase.config, enemyShocked: false, shockValue: 0, rawInputs: {} },
      };
      // Pounce requires a Talisman. Pin the observer to the same set and
      // explicitly enable the global Predator's Mark in the second grant slot.
      base.items.talisman = { id: 'talisman', name: 'Familial Talisman', baseName: 'Familial Talisman',
        slotType: 'Weapon 1', rarity: 'NORMAL', quality: 0, implicits: [], explicits: [] };
      base.equipped['Weapon 1'] = 'talisman';
      base.skills[0]!.weaponSets = [1];
      const pounceOnly = {
        id: 'sg_pounce',
        label: 'Pounce',
        enabled: true,
        weaponSets: [1, 2] as Array<1 | 2>,
        gems: [{ instanceId: 'p1', gemId: 'poe2_wolfpounce', level: 20, quality: 0, enabled: true, enableGlobal2: true }],
      };
      const pounceWithSupportMark = {
        ...pounceOnly,
        gems: [
          ...pounceOnly.gems,
          { instanceId: 'ms1', gemId: 'poe2_markofsiphoningsupporttwo', level: 1, quality: 0, enabled: true },
        ],
      };
      const pounceWithActiveMark = {
        ...pounceOnly,
        gems: [
          ...pounceOnly.gems,
          { instanceId: 'fm1', gemId: 'poe2_freezingmark', level: 20, quality: 0, enabled: true },
        ],
      };
      const livingLightningGroup = {
        id: 'sg_ll',
        label: 'Living Lightning',
        enabled: true,
        weaponSets: [1, 2] as Array<1 | 2>,
        gems: [{ instanceId: 'll1', gemId: 'poe2_livinglightningsupport', level: 1, quality: 0, enabled: true }],
      };
      const srsGroup = {
        id: 'sg_srs',
        label: 'SRS',
        enabled: true,
        weaponSets: [1, 2] as Array<1 | 2>,
        gems: [{ instanceId: 'srs1', gemId: 'poe2_ragingspirits', level: 20, quality: 0, enabled: true }],
      };

      const outBase = calculateBuild(base);
      const outPounceAlone = calculateBuild({ ...base, skills: [...base.skills, pounceOnly] });
      const outPounceLL = calculateBuild({ ...base, skills: [...base.skills, pounceOnly, livingLightningGroup] });
      const outPounceLL2 = calculateBuild({ ...base, skills: [...base.skills, pounceOnly, {
        ...livingLightningGroup, gems: [{ ...livingLightningGroup.gems[0]!, gemId: 'poe2_livinglightningsupporttwo' }],
      }] });
      const outPounceSupMarkLL = calculateBuild({ ...base, skills: [...base.skills, pounceWithSupportMark, livingLightningGroup] });
      const outPounceCap15 = calculateBuild({ ...base, skills: [...base.skills, pounceOnly, livingLightningGroup, srsGroup] });
      const outPounceOverridden = calculateBuild({ ...base, skills: [...base.skills, pounceWithActiveMark, livingLightningGroup] });

      // Upstream PoB 2 CalcPerform.lua:1352-1356: Pounce's own WolfLimit = 0 -> no bonus with 0 other minions
      expect(outPounceAlone.offence.averageHit / outBase.offence.averageHit).toBeCloseTo(1.0, 2);
      // Living Lightning supports grant 5 or 8 minions, each adding 3% increased damage taken.
      expect(outPounceLL.offence.averageHit / outBase.offence.averageHit).toBeCloseTo(1.15, 2);
      expect(outPounceLL2.offence.averageHit / outBase.offence.averageHit).toBeCloseTo(1.24, 2);
      // Mark of Siphoning II support does NOT neutralize Pounce's Predator's Mark
      expect(outPounceSupMarkLL.offence.averageHit).toBeCloseTo(outPounceLL.offence.averageHit, 1);
      // Living Lightning (5) + Raging Spirits (10) capped at 15 * 3% = +45% increased Damage Taken
      expect(outPounceCap15.offence.averageHit / outBase.offence.averageHit).toBeCloseTo(1.45, 2);
      // Active Freezing Mark in same skill group overrides Predator's Mark
      expect(outPounceOverridden.offence.averageHit).toBeLessThan(outPounceLL.offence.averageHit);
    });

    it('PoE 2 Quiver offensive mods and gem levels exclude Unarmed Concoctions without breaking Bow Poison', () => {
      const base = createSamplePoe2Build();
      const bow = makeWeapon({
        id: 'reg_bow',
        name: 'Test Bow',
        baseName: 'Dualstring Bow',
        weaponStats: { weaponType: 'Bow', twoHanded: true, physicalMin: 120, physicalMax: 200, attacksPerSecond: 1.4, critChance: 5 },
      });
      const bigQuiver: Item = {
        id: 'reg_quiver',
        name: 'Crit Quiver',
        baseName: 'Visceral Quiver',
        rarity: 'RARE',
        slotType: 'Weapon 2',
        quality: 0,
        implicits: ['25% increased Critical Hit Chance for Attacks'],
        explicits: [
          'Adds 50 to 100 Physical Damage to Attacks',
          '40% increased Damage with Bow Skills',
          '30% increased Attack Speed',
          '+2 to Level of all Projectile Skills',
        ],
      };

      const concGroup = {
        id: 'sg_conc',
        label: 'Shattering Concoction',
        enabled: true,
        weaponSets: [1, 2] as Array<1 | 2>,
        gems: [{ instanceId: 'sc1', gemId: 'poe2_ascendancyshatteringconcoction', level: 20, quality: 0, enabled: true }],
      };
      const concNoQuiver: Build = {
        ...base,
        skills: [concGroup],
        mainSkillGroupId: concGroup.id,
        items: { ...base.items, [bow.id]: bow },
        equipped: { ...base.equipped, 'Weapon 1': bow.id },
      };
      delete concNoQuiver.equipped['Weapon 2'];
      const concWithQuiver: Build = {
        ...concNoQuiver,
        items: { ...concNoQuiver.items, [bigQuiver.id]: bigQuiver },
        equipped: { ...concNoQuiver.equipped, 'Weapon 2': bigQuiver.id },
      };
      const outConcNoQ = calculateBuild(concNoQuiver);
      const outConcWithQ = calculateBuild(concWithQuiver);
      // Unarmed Concoctions exclude quiver attack stats and projectile gem levels.
      expect(outConcWithQ.offence.speed).toBeCloseTo(outConcNoQ.offence.speed, 2);
      expect(outConcWithQ.offence.critChance).toBeCloseTo(outConcNoQ.offence.critChance, 2);
      expect(outConcWithQ.offence.mainSkillLevel).toBe(outConcNoQ.offence.mainSkillLevel);

      // Bow Poison skill MUST still benefit from Quiver flat Physical Damage
      const bowPsnGroup = {
        id: 'sg_bow_psn',
        label: 'Poisonburst',
        enabled: true,
        weaponSets: [1, 2] as Array<1 | 2>,
        gems: [{ instanceId: 'bp1', gemId: 'poe2_poisonburstarrow', level: 20, quality: 0, enabled: true }],
      };
      const bowNoQuiver: Build = {
        ...concNoQuiver,
        skills: [bowPsnGroup],
        mainSkillGroupId: bowPsnGroup.id,
        config: { ...base.config, customMods: '100% chance to Poison on Hit' },
      };
      const bowWithQuiver: Build = {
        ...bowNoQuiver,
        items: { ...bowNoQuiver.items, [bigQuiver.id]: bigQuiver },
        equipped: { ...bowNoQuiver.equipped, 'Weapon 2': bigQuiver.id },
      };
      const outBowNoQ = calculateBuild(bowNoQuiver);
      const outBowWithQ = calculateBuild(bowWithQuiver);
      expect(outBowWithQ.offence.poisonDps).toBeGreaterThan(outBowNoQ.offence.poisonDps * 1.3);
    });

    it('PoE 2 Spell Totem unlocks Urgent Totems III (+20% Cast Speed) and Rageforged II gates 35% MORE on Rage >= 10', () => {
      const base = createSamplePoe2Build();
      const grimPlain = {
        id: 'sg_grim',
        label: 'Grim Totem',
        enabled: true,
        weaponSets: [1, 2] as Array<1 | 2>,
        gems: [
          { instanceId: 'st1', gemId: 'poe2_metaspelltotem', level: 20, quality: 0, enabled: true },
          { instanceId: 'gp1', gemId: 'poe2_grimpillars', level: 20, quality: 0, enabled: true },
        ],
      };
      const grimUrgent = {
        ...grimPlain,
        gems: [
          ...grimPlain.gems,
          { instanceId: 'ut1', gemId: 'poe2_urgenttotemssupportthree', level: 1, quality: 0, enabled: true },
        ],
      };
      const outGrimPlain = calculateBuild({ ...base, skills: [grimPlain], mainSkillGroupId: grimPlain.id });
      const outGrimUrgent = calculateBuild({ ...base, skills: [grimUrgent], mainSkillGroupId: grimUrgent.id });
      expect(outGrimUrgent.offence.speed).toBeGreaterThan(outGrimPlain.offence.speed * 1.1);

      // Rageforged II: 0 Rage => no 35% MORE; 15 Rage => +35% MORE
      const rfGroup = {
        id: 'sg_rf2',
        label: 'Rageforged Test',
        enabled: true,
        weaponSets: [1, 2] as Array<1 | 2>,
        gems: [
          { instanceId: 'es1', gemId: 'poe2_earthshatter', level: 20, quality: 0, enabled: true },
          { instanceId: 'rf2', gemId: 'poe2_rageforgedsupporttwo', level: 1, quality: 0, enabled: true },
        ],
      };
      const mace = makeWeapon({
        id: 'reg_rf_mace',
        name: 'Test Maul',
        baseName: 'Sacred Maul',
        weaponStats: { weaponType: 'Mace', twoHanded: true, physicalMin: 200, physicalMax: 300, attacksPerSecond: 1.2, critChance: 5 },
      });
      const mkRf = (rage: number): Build => ({
        ...base,
        items: { ...base.items, [mace.id]: mace },
        equipped: { ...base.equipped, 'Weapon 1': mace.id },
        skills: [rfGroup],
        mainSkillGroupId: rfGroup.id,
        config: { ...base.config, rage, rawInputs: { multiplierRage: rage } },
      });
      const outRage0 = calculateBuild(mkRf(0));
      const outRage15 = calculateBuild(mkRf(15));
      // 15 Rage gives 15% MORE Rage + 35% MORE Rageforged II = 1.15 * 1.35 = 1.5525x
      expect(outRage15.offence.averageHit / outRage0.offence.averageHit).toBeGreaterThan(1.45);
    });

    it('PoE 2 Item Elemental Exposure, Enemies you Curse, Sigil of Power +Spell Level scaling, and Fulminating Concoction Skill Shock Magnitude', () => {
      const rawBase = createSamplePoe2Build();
      const base: Build = {
        ...rawBase,
        config: { ...rawBase.config, enemyShocked: false, shockValue: 0, rawInputs: {} },
      };
      const plainStaff = makeWeapon({
        id: 'reg_plain_staff',
        name: 'Plain Staff',
        baseName: 'Permafrost Staff',
        weaponStats: { weaponType: 'Staff', twoHanded: true, physicalMin: 10, physicalMax: 20, attacksPerSecond: 1.2, critChance: 5 },
        explicits: [],
      });
      const whisperStaff = makeWeapon({
        id: 'reg_whisper',
        name: 'The Whispering Ice',
        baseName: 'Permafrost Staff',
        weaponStats: { weaponType: 'Staff', twoHanded: true, physicalMin: 10, physicalMax: 20, attacksPerSecond: 1.2, critChance: 5 },
        explicits: [
          '+4 to Level of all Spell Skills',
          'Inflict Elemental Exposure on Hit, lowering Total Elemental Resistances by 60%',
        ],
      });
      const sigilGroup = {
        id: 'sg_sigil',
        label: 'Sigil',
        enabled: true,
        weaponSets: [1, 2] as Array<1 | 2>,
        gems: [{ instanceId: 'sig1', gemId: 'poe2_sigilofpower', level: 16, quality: 0, enabled: true }],
      };
      const bossBase: Build = {
        ...base,
        items: { ...base.items, [plainStaff.id]: plainStaff },
        equipped: { ...base.equipped, 'Weapon 1': plainStaff.id },
        config: { ...base.config, enemyIsBoss: 'Pinnacle', enemyColdResist: 50, enemyLightningResist: 50, enemyFireResist: 50 },
      };
      delete bossBase.equipped['Weapon 2'];
      const withWhisperAndSigil: Build = {
        ...bossBase,
        items: { ...bossBase.items, [whisperStaff.id]: whisperStaff },
        equipped: { ...bossBase.equipped, 'Weapon 1': whisperStaff.id },
        skills: [...bossBase.skills, sigilGroup],
      };
      const outPlainBoss = calculateBuild(bossBase);
      const outWhisper = calculateBuild(withWhisperAndSigil);
      // 60% Exposure * 0.5 Boss = -30% res (0.80/0.50 = 1.6x) + Sigil + +4 Spell Level
      expect(outWhisper.offence.averageHit).toBeGreaterThan(outPlainBoss.offence.averageHit * 2.0);

      // Atziri's Disdain: "Enemies you Curse take 10% increased Damage" applies ONLY when a Curse is active
      const cursedHelm: Item = {
        id: 'reg_cursed_helm',
        name: "Atziri's Disdain",
        baseName: 'Gold Circlet',
        rarity: 'UNIQUE',
        slotType: 'Helmet',
        quality: 0,
        implicits: [],
        explicits: ['Enemies you Curse take 10% increased Damage'],
      };
      const despairGroup = {
        id: 'sg_desp',
        label: 'Despair',
        enabled: true,
        weaponSets: [1, 2] as Array<1 | 2>,
        gems: [{ instanceId: 'dsp1', gemId: 'poe2_despair', level: 20, quality: 0, enabled: true }],
      };
      const withHelmNoCurse: Build = {
        ...base,
        items: { ...base.items, [cursedHelm.id]: cursedHelm },
        equipped: { ...base.equipped, Helmet: cursedHelm.id },
      };
      const withHelmAndCurse: Build = {
        ...withHelmNoCurse,
        skills: [...withHelmNoCurse.skills, despairGroup],
      };
      const outNoCurse = calculateBuild(withHelmNoCurse);
      const outWithCurse = calculateBuild(withHelmAndCurse);
      expect(outWithCurse.offence.averageHit / outNoCurse.offence.averageHit).toBeCloseTo(1.1, 2);

      // Fulminating Concoction has 50% more Magnitude of Shock in cmods: Shock 20% -> 30% when enemyShocked
      const fulmGroup = {
        id: 'sg_fulm',
        label: 'Fulminating Concoction',
        enabled: true,
        weaponSets: [1, 2] as Array<1 | 2>,
        gems: [{ instanceId: 'fc1', gemId: 'poe2_ascendancyfulminatingconcoction', level: 20, quality: 0, enabled: true }],
      };
      const fulmUnshocked: Build = {
        ...base,
        skills: [fulmGroup],
        mainSkillGroupId: fulmGroup.id,
        config: { ...base.config, enemyShocked: false, shockValue: 0 },
      };
      const fulmShocked: Build = {
        ...fulmUnshocked,
        config: { ...fulmUnshocked.config, enemyShocked: true, shockValue: 0 },
      };
      const outFulmNoShock = calculateBuild(fulmUnshocked);
      const outFulmShocked = calculateBuild(fulmShocked);
      // 20% * 1.50 = 30% Shock (1.30x vs 1.20x without skill magnitude)
      expect(outFulmShocked.offence.averageHit / outFulmNoShock.offence.averageHit).toBeCloseTo(1.3, 2);
    });

    it("PoE 2 Atziri's Communion (LifeReservePercentPerSpirit) on Blasphemy reserves Life into Low Life and activates Execute III", () => {
      const rawBase = createSamplePoe2Build();
      const base: Build = {
        ...rawBase,
        config: { ...rawBase.config, enemyShocked: false, shockValue: 0, conditionLowLife: false, rawInputs: {} },
      };
      const mainExecGroup = {
        id: 'sg_exec',
        label: 'Spark Execute III',
        enabled: true,
        weaponSets: [1, 2] as Array<1 | 2>,
        gems: [
          { instanceId: 'sp1', gemId: 'poe2_spark', level: 20, quality: 0, enabled: true },
          { instanceId: 'ex3', gemId: 'poe2_executesupportthree', level: 1, quality: 0, enabled: true },
        ],
      };
      const blasphemyCommunion = {
        id: 'sg_blasp_comm',
        label: 'Blasphemy Atziri Communion',
        enabled: true,
        weaponSets: [1, 2] as Array<1 | 2>,
        gems: [
          { instanceId: 'bl1', gemId: 'poe2_blasphemy', level: 20, quality: 0, enabled: true },
          { instanceId: 'tc1', gemId: 'poe2_temporalchains', level: 20, quality: 0, enabled: true },
          { instanceId: 'en1', gemId: 'poe2_enfeeble', level: 20, quality: 0, enabled: true },
          { instanceId: 'ac1', gemId: 'poe2_atziriscommunionsupport', level: 1, quality: 0, enabled: true },
        ],
      };
      const outFullLife = calculateBuild({ ...base, skills: [mainExecGroup], mainSkillGroupId: mainExecGroup.id });
      const outLowLife = calculateBuild({
        ...base,
        skills: [mainExecGroup, blasphemyCommunion],
        mainSkillGroupId: mainExecGroup.id,
      });
      // 2 Curses in Blasphemy (120 Spirit) * 0.66% = 79.2% Life reserved -> <=35% Unreserved -> Low Life -> Execute III (+30% MORE)
      expect(outLowLife.defence.lifeUnreserved).toBeLessThan(outLowLife.defence.life * 0.35);
      expect(outLowLife.offence.averageHit / outFullLife.offence.averageHit).toBeCloseTo(1.3, 2);
    });

    it('PoE 2 Ice Bite II target=player buff is not double-counted when linked to the main attack', () => {
      const rawBase = createSamplePoe2Build();
      const bow = makeWeapon({
        id: 'reg_ib_bow',
        name: 'Plain Bow',
        baseName: 'Dualstring Bow',
        weaponStats: { weaponType: 'Bow', twoHanded: true, physicalMin: 100, physicalMax: 100, attacksPerSecond: 1.5, critChance: 5 },
      });
      const base: Build = {
        ...rawBase,
        items: { ...rawBase.items, [bow.id]: bow },
        equipped: { ...rawBase.equipped, 'Weapon 1': bow.id },
        config: {
          ...rawBase.config,
          enemyShocked: false,
          shockValue: 0,
          enemyColdResist: 0,
          enemyFireResist: 0,
          enemyLightningResist: 0,
          rawInputs: { conditionFrozenEnemyRecently: true },
        },
      };
      delete base.equipped['Weapon 2'];
      const iceShotPlain = {
        id: 'sg_is_plain',
        label: 'Ice Shot',
        enabled: true,
        weaponSets: [1, 2] as Array<1 | 2>,
        gems: [{ instanceId: 'is1', gemId: 'poe2_iceshot', level: 20, quality: 0, enabled: true }],
      };
      const iceShotIceBite = {
        ...iceShotPlain,
        gems: [
          ...iceShotPlain.gems,
          { instanceId: 'ib2', gemId: 'poe2_icebitesupporttwo', level: 1, quality: 0, enabled: true },
        ],
      };
      const outPlain = calculateBuild({ ...base, skills: [iceShotPlain], mainSkillGroupId: iceShotPlain.id });
      const outIb2 = calculateBuild({ ...base, skills: [iceShotIceBite], mainSkillGroupId: iceShotIceBite.id });
      // Ice Shot converts 80% Phys->Cold; Ice Bite II adds +30% Damage as Extra Cold ONCE (0.80 -> 1.10 = 1.375x, NOT 1.40/0.80 = 1.75x)
      expect(outIb2.offence.damageByType.Cold.average / outPlain.offence.damageByType.Cold.average).toBeCloseTo(1.375, 2);
    });

    it('PoE 2 EnemyAffectedByElementalAilment activates conditional hit damage when enemy is Shocked', () => {
      const rawBase = createSamplePoe2Build();
      const noShock: Build = {
        ...rawBase,
        config: {
          ...rawBase.config,
          enemyShocked: false,
          shockValue: 0,
          customMods: '100% increased Damage with Hits against Enemies affected by Elemental Ailments',
          rawInputs: {},
        },
      };
      const withShockNoMod: Build = {
        ...rawBase,
        config: { ...rawBase.config, enemyShocked: true, shockValue: 20, customMods: '', rawInputs: {} },
      };
      const withShockAndMod: Build = {
        ...withShockNoMod,
        config: {
          ...withShockNoMod.config,
          customMods: '100% increased Damage with Hits against Enemies affected by Elemental Ailments',
        },
      };
      const outNoShock = calculateBuild(noShock);
      const outShockNoMod = calculateBuild(withShockNoMod);
      const outShockAndMod = calculateBuild(withShockAndMod);
      expect(outShockAndMod.offence.averageHit).toBeGreaterThan(outShockNoMod.offence.averageHit * 1.1);
      expect(outShockNoMod.offence.averageHit).toBeGreaterThan(outNoShock.offence.averageHit * 1.15);
    });

    it('PoE 1 Mine skills use MineLayingSpeed (ignoring Attack/Cast Speed) and support-granted Void Shockwave registers as active candidate', () => {
      const base = createSamplePoe1Build();
      const mineGroup = {
        id: 'sg_mine_spd',
        label: 'Exsanguinate Mine',
        enabled: true,
        gems: [
          { instanceId: 'ex1', gemId: 'poe1_exsanguinate', level: 20, quality: 0, enabled: true },
          { instanceId: 'hm1', gemId: 'poe1_supporthighimpactmine', level: 20, quality: 0, enabled: true },
        ],
      };
      const minePlain: Build = {
        ...base,
        skills: [mineGroup],
        mainSkillGroupId: mineGroup.id,
        config: { ...base.config, customMods: '' },
      };
      const mineWithCastSpeed: Build = {
        ...minePlain,
        config: { ...minePlain.config, customMods: '100% increased Cast Speed' },
      };
      const outMinePlain = calculateBuild(minePlain);
      const outMineCastSpd = calculateBuild(mineWithCastSpeed);
      // Cast Speed must NOT inflate PoE 1 Mine Throwing Speed
      expect(outMineCastSpd.offence.speed).toBeCloseTo(outMinePlain.offence.speed, 2);

      // Cyclone + Shockwave Support + Void Shockwave Support with mainActiveSkillIndex=3 selects Void Shockwave
      const bigStaff = makeWeapon({
        id: 'reg_vs_staff',
        name: 'Test Staff',
        baseName: 'Eclipse Staff',
        weaponStats: { weaponType: 'Staff', twoHanded: true, physicalMin: 300, physicalMax: 500, attacksPerSecond: 1.3, critChance: 6 },
      });
      const cycVsGroup = {
        id: 'sg_cyc_vs',
        label: 'Cyclone Void Shockwave',
        enabled: true,
        mainActiveSkillIndex: 3,
        gems: [
          { instanceId: 'cy1', gemId: 'poe1_cyclone', level: 20, quality: 20, enabled: true },
          { instanceId: 'sw1', gemId: 'poe1_supportshockwave', level: 20, quality: 0, enabled: true },
          { instanceId: 'vsw1', gemId: 'poe1_supportvoidshockwave', level: 3, quality: 0, enabled: true },
        ],
      };
      const outVsw = calculateBuild({
        ...base,
        items: { ...base.items, [bigStaff.id]: bigStaff },
        equipped: { ...base.equipped, 'Weapon 1': bigStaff.id },
        skills: [cycVsGroup],
        mainSkillGroupId: cycVsGroup.id,
      });
      expect(outVsw.offence.mainSkillName.en).toBe('Void Shockwave');
    });

    it('PoE 1 SocketedIn item mods apply once only in matching slot, and Gladiator Determined Survivor overrides Shield Block & doubles Dual Wield bonuses', () => {
      const base = createSamplePoe1Build();
      const plainHelm: Item = {
        id: 'reg_plain_helm',
        name: 'Plain Crown',
        baseName: 'Hubris Circlet',
        rarity: 'RARE',
        slotType: 'Helmet',
        quality: 0,
        implicits: [],
        explicits: [],
      };
      const elderHelm: Item = {
        ...plainHelm,
        id: 'reg_elder_helm',
        name: 'Elder Crown',
        explicits: ['Socketed Skills deal 30% more Elemental Damage'],
      };
      const mainGrp = base.skills.find((s) => s.id === base.mainSkillGroupId) ?? base.skills[0]!;
      const helmGrp = { ...mainGrp, slot: 'Helmet' as const };
      const bodyGrp = { ...mainGrp, slot: 'Body Armour' as const };

      const outPlain = calculateBuild({
        ...base,
        items: { ...base.items, [plainHelm.id]: plainHelm },
        equipped: { ...base.equipped, Helmet: plainHelm.id },
        skills: [helmGrp],
        mainSkillGroupId: helmGrp.id,
      });
      const outElderInHelm = calculateBuild({
        ...base,
        items: { ...base.items, [elderHelm.id]: elderHelm },
        equipped: { ...base.equipped, Helmet: elderHelm.id },
        skills: [helmGrp],
        mainSkillGroupId: helmGrp.id,
      });
      const outElderInBody = calculateBuild({
        ...base,
        items: { ...base.items, [elderHelm.id]: elderHelm },
        equipped: { ...base.equipped, Helmet: elderHelm.id },
        skills: [bodyGrp],
        mainSkillGroupId: bodyGrp.id,
      });
      // Exact 1.30x in matching slot (never double-counted to 1.69x) and 1.00x in other slots
      expect(outElderInHelm.offence.averageHit / outPlain.offence.averageHit).toBeCloseTo(1.3, 2);
      expect(outElderInBody.offence.averageHit / outPlain.offence.averageHit).toBeCloseTo(1.0, 2);

      // Gladiator Determined Survivor: Base Chance to Block from Equipped Shield is 50%
      const lowBlockShield: Item = {
        id: 'reg_low_shield',
        name: 'Small Buckler',
        baseName: 'Goathide Buckler',
        rarity: 'RARE',
        slotType: 'Weapon 2',
        quality: 0,
        armourStats: { armour: 0, evasion: 100, energyShield: 0, blockChance: 22 },
        implicits: [],
        explicits: [],
      };
      const shieldBase: Build = {
        ...base,
        items: { ...base.items, [lowBlockShield.id]: lowBlockShield },
        equipped: { ...base.equipped, 'Weapon 2': lowBlockShield.id },
      };
      const outNormalBlock = calculateBuild(shieldBase);
      const outOverrideBlock = calculateBuild(
        withCustomMods(shieldBase, "Gain 50% Chance to Block from Equipped Shield instead of the Shield's value"),
      );
      expect(outOverrideBlock.defence.blockChance).toBeGreaterThanOrEqual(outNormalBlock.defence.blockChance + 25);
    });

    it('PoE 2 BlockChanceMax OVERRIDE (Turtle Charm) and ConsumedPowerChargeRecently gating on non-Flicker skills', () => {
      const rawBase = createSamplePoe2Build();
      const shield: Item = {
        id: 'reg_p2_shield',
        name: 'Tower Shield',
        baseName: 'Splintered Tower Shield',
        rarity: 'RARE',
        slotType: 'Weapon 2',
        quality: 0,
        armourStats: { armour: 200, evasion: 0, energyShield: 0, blockChance: 40 },
        implicits: [],
        explicits: ['+50% to Chance to Block'],
      };
      const baseWithShield: Build = {
        ...rawBase,
        items: { ...rawBase.items, [shield.id]: shield },
        equipped: { ...rawBase.equipped, 'Weapon 2': shield.id },
        config: {
          ...rawBase.config,
          customMods: 'Maximum Block chance is 75%',
        },
      };
      const outDefaultMax = calculateBuild(baseWithShield);
      const outTurtleMax = calculateBuild(withCustomMods(baseWithShield, 'Maximum Block chance is 35%'));
      expect(outDefaultMax.defence.blockChance).toBeGreaterThan(35);
      expect(outTurtleMax.defence.blockChance).toBeLessThanOrEqual(35);
    });

    it('PoE 1 Oath of the Maji doubles Body Armour defences only when Body Armour has 0 socketed gems, and Mercenary skill groups do not reserve player Mana', () => {
      const base = createSamplePoe1Build();
      const bigBody: Item = {
        id: 'reg_maji_body',
        name: 'Astral Plate',
        baseName: 'Astral Plate',
        rarity: 'RARE',
        slotType: 'Body Armour',
        quality: 0,
        armourStats: { armour: 1000, evasion: 0, energyShield: 0 },
        implicits: [],
        explicits: [],
      };
      const emptyBodyBuild: Build = {
        ...base,
        items: { ...base.items, [bigBody.id]: bigBody },
        equipped: { ...base.equipped, 'Body Armour': bigBody.id },
        skills: base.skills.map((s) => (s.slot === 'Body Armour' ? { ...s, slot: 'Weapon 1' as const } : s)),
      };
      const socketedBodyBuild: Build = {
        ...emptyBodyBuild,
        skills: emptyBodyBuild.skills.map((s, i) => (i === 0 ? { ...s, slot: 'Body Armour' as const } : s)),
      };
      const outPlainEmpty = calculateBuild(emptyBodyBuild);
      const outMajiEmpty = calculateBuild(
        withCustomMods(emptyBodyBuild, 'Defences from Equipped Body Armour are doubled if it has no Socketed Gems'),
      );
      const outMajiSocketed = calculateBuild(
        withCustomMods(socketedBodyBuild, 'Defences from Equipped Body Armour are doubled if it has no Socketed Gems'),
      );
      expect(outMajiEmpty.defence.armour).toBeGreaterThanOrEqual(outPlainEmpty.defence.armour + 1000);
      expect(outMajiSocketed.defence.armour).toBeCloseTo(outPlainEmpty.defence.armour, 0);

      // Mercenary aura skill group must not reserve player Mana
      const mercAuraGroup = {
        id: 'sg_merc_det',
        label: 'Merc Determination',
        enabled: true,
        source: 'Mercenary',
        gems: [{ instanceId: 'md1', gemId: 'poe1_determination', level: 20, quality: 0, enabled: true }],
      };
      const outNoMerc = calculateBuild(emptyBodyBuild);
      const outWithMerc = calculateBuild({
        ...emptyBodyBuild,
        skills: [...emptyBodyBuild.skills, mercAuraGroup],
      });
      expect(outWithMerc.defence.manaUnreserved).toBe(outNoMerc.defence.manaUnreserved);
    });

    it('PoE 2 secondary-skill Lightning Exposure support does not leak EnemyExposure when enemyLightningExposure is off, and Shapeshifted is cleared for human spells when conditionShapeshiftToHuman is set', () => {
      const rawBase = createSamplePoe2Build();
      const cleanBase: Build = {
        ...rawBase,
        config: {
          ...rawBase.config,
          enemyShocked: false,
          shockValue: 0,
          enemyLightningExposure: false,
          customMods: '100% increased Critical Hit Chance against Enemies affected by Exposure',
          rawInputs: {},
        },
      };
      const secExpGroup = {
        id: 'sg_sec_exp',
        label: 'Secondary Exposure',
        enabled: true,
        weaponSets: [1, 2] as Array<1 | 2>,
        gems: [
          { instanceId: 'hf1', gemId: 'poe2_hollowfocus', level: 20, quality: 0, enabled: true },
          { instanceId: 'le1', gemId: 'poe2_lightningexposuresupport', level: 1, quality: 0, enabled: true },
        ],
      };
      const outPlain = calculateBuild(cleanBase);
      const outWithSecExp = calculateBuild({ ...cleanBase, skills: [...cleanBase.skills, secExpGroup] });
      // Must NOT leak EnemyExposure into crit chance when enemyLightningExposure is false
      expect(outWithSecExp.offence.critChance).toBeCloseTo(outPlain.offence.critChance, 2);

      // Human spell (Spark) with both conditionShapeshiftToAnimal and conditionShapeshiftToHuman clears Shapeshifted
      const shapeMod = '100% increased Cast Speed while Shapeshifted';
      const outHuman = calculateBuild({
        ...cleanBase,
        config: {
          ...cleanBase.config,
          customMods: shapeMod,
          rawInputs: { conditionShapeshiftToAnimal: true, conditionShapeshiftToHuman: true },
        },
      });
      const outAnimalOnly = calculateBuild({
        ...cleanBase,
        config: {
          ...cleanBase.config,
          customMods: shapeMod,
          rawInputs: { conditionShapeshiftToAnimal: true },
        },
      });
      expect(outAnimalOnly.offence.speed).toBeGreaterThan(outHuman.offence.speed * 1.2);
    });
  });

  describe('Wave 4W: PoE 2 RageEffect->Rage stat sync & PoE 1 Claw Dual-Wield Mastery', () => {
    it('scales PoE 2 PerStat:Rage (Bestial Rage) by effective RageEffect', () => {
      const base = createSamplePoe2Build();
      const maul = makeWeapon({
        id: 'poe2_maul_1',
        name: 'Test Maul',
        baseName: 'Anvil Maul',
        slotType: 'Weapon 1',
        weaponStats: {
          weaponType: 'Mace',
          twoHanded: true,
          physicalMin: 200,
          physicalMax: 400,
          attacksPerSecond: 1.2,
          critChance: 5,
        },
      });
      const attackBase: Build = {
        ...base,
        items: { ...base.items, [maul.id]: maul },
        equipped: { ...base.equipped, 'Weapon 1': maul.id },
        skills: [
          {
            id: 'sg_phys_atk',
            label: 'Phys Attack',
            enabled: true,
            weaponSets: [1, 2],
            gems: [{ instanceId: 'g1', gemId: 'poe2_leapslam', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_phys_atk',
      };
      const plain: Build = {
        ...attackBase,
        config: {
          ...attackBase.config,
          rage: 60,
          customMods: [
            '+30 to Maximum Rage',
            'Every 10 Rage also grants 12% increased Physical Damage',
          ].join('\n'),
        },
      };
      const withRageEff: Build = {
        ...plain,
        config: {
          ...plain.config,
          customMods: [
            '+30 to Maximum Rage',
            '50% increased Rage Effect',
            'Every 10 Rage also grants 12% increased Physical Damage',
          ].join('\n'),
        },
      };
      const outPlain = calculateBuild(plain);
      const outScaled = calculateBuild(withRageEff);
      // 60 Rage with +50% Rage Effect -> 90 effective Rage -> 1.90/1.60 = 1.1875x MORE Attack + +36% INC Physical (108% vs 72%)
      expect(outScaled.offence.averageHit).toBeGreaterThan(outPlain.offence.averageHit * 1.22);
    });

    it('applies PoE 1 Claw Mastery doubled dual-wield attack speed (20% MORE) only when dual-wielding two Claws', () => {
      const base = createSamplePoe1Build();
      const claw1 = makeWeapon({
        id: 'claw_1',
        name: 'Left Claw',
        baseName: 'Imperial Claw',
        slotType: 'Weapon 1',
        weaponStats: {
          weaponType: 'Claw',
          twoHanded: false,
          physicalMin: 100,
          physicalMax: 200,
          attacksPerSecond: 1.6,
          critChance: 6,
        },
      });
      const claw2 = makeWeapon({
        id: 'claw_2',
        name: 'Right Claw',
        baseName: 'Imperial Claw',
        slotType: 'Weapon 2',
        weaponStats: {
          weaponType: 'Claw',
          twoHanded: false,
          physicalMin: 100,
          physicalMax: 200,
          attacksPerSecond: 1.6,
          critChance: 6,
        },
      });
      const sword2 = makeWeapon({
        id: 'sword_2',
        name: 'Off Sword',
        baseName: 'Jewelled Foil',
        slotType: 'Weapon 2',
        weaponStats: {
          weaponType: 'Sword',
          twoHanded: false,
          physicalMin: 100,
          physicalMax: 200,
          attacksPerSecond: 1.6,
          critChance: 6,
        },
      });
      const masteryText = 'Inherent Attack Speed bonus from Dual Wielding is doubled while wielding two Claws';
      const dualClawBase: Build = {
        ...base,
        items: { ...base.items, [claw1.id]: claw1, [claw2.id]: claw2, [sword2.id]: sword2 },
        equipped: { ...base.equipped, 'Weapon 1': claw1.id, 'Weapon 2': claw2.id },
        skills: [
          {
            id: 'sg_attack',
            label: 'Attack',
            enabled: true,
            gems: [{ instanceId: 'g1', gemId: 'poe1_cyclone', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_attack',
        tree: { ...base.tree, masteryEffects: {} },
      };
      const outNoMastery = calculateBuild(dualClawBase);
      const outTwoClawsMastery = calculateBuild({
        ...dualClawBase,
        tree: { ...dualClawBase.tree, masteryEffects: { 19050: masteryText } },
      });
      const outClawAndSwordMastery = calculateBuild({
        ...dualClawBase,
        equipped: { ...dualClawBase.equipped, 'Weapon 2': sword2.id },
        tree: { ...dualClawBase.tree, masteryEffects: { 19050: masteryText } },
      });
      // 1.20 / 1.10 = 1.0909x Attack Speed when wielding two Claws with Claw Mastery
      expect(outTwoClawsMastery.offence.speed / outNoMastery.offence.speed).toBeCloseTo(1.2 / 1.1, 2);
      // Mixed Claw + Sword must NOT receive the doubled Claw-only dual-wield bonus
      expect(outClawAndSwordMastery.offence.speed / outNoMastery.offence.speed).toBeCloseTo(1.0, 2);
    });
  });

  describe('Wave 5A: PoE 2 HaveEnergyShield gating, PoE 1 Transfiguration of Soul, 4-Slot Armour/Evasion & Pact Uptime', () => {
    it('gates PoE 2 HaveEnergyShield on explicit config condition (Immaterial Evasion)', () => {
      const base = createSamplePoe2Build();
      const bodyWithEs = {
        id: 'body_es_ev',
        name: 'Hybrid Jacket',
        baseName: 'Waxed Jacket',
        rarity: 'RARE' as const,
        slotType: 'Body Armour' as const,
        quality: 0,
        armourStats: { armour: 0, evasion: 400, energyShield: 100 },
        implicits: [],
        explicits: [],
      };
      const common: Build = {
        ...base,
        items: { ...base.items, [bodyWithEs.id]: bodyWithEs },
        equipped: { ...base.equipped, 'Body Armour': bodyWithEs.id },
        config: {
          ...base.config,
          customMods: '50% increased Evasion Rating while you have Energy Shield',
          rawInputs: {},
        },
      };
      const outNoCfg = calculateBuild(common);
      const outWithCfg = calculateBuild({
        ...common,
        config: { ...common.config, rawInputs: { conditionHaveEnergyShield: true } },
      });
      expect(outWithCfg.defence.evasion).toBeGreaterThan(outNoCfg.defence.evasion * 1.15);
    });

    it('excludes Intelligence inherent ES% from PoE 1 Transfiguration of Soul and sets 4-slot Armour/Evasion conditions', () => {
      const base = createSamplePoe1Build();
      const makeArm = (id: string, slotType: 'Helmet' | 'Body Armour' | 'Gloves' | 'Boots', armour: number, evasion: number) => ({
        id,
        name: id,
        baseName: id,
        rarity: 'RARE' as const,
        slotType,
        quality: 0,
        armourStats: { armour, evasion, energyShield: 0 },
        implicits: [],
        explicits: [],
      });
      const h = makeArm('h4', 'Helmet', 100, 100);
      const b = makeArm('b4', 'Body Armour', 200, 200);
      const g = makeArm('g4', 'Gloves', 100, 100);
      const bo = makeArm('bo4', 'Boots', 100, 100);
      const fullFour: Build = {
        ...base,
        items: { ...base.items, h4: h, b4: b, g4: g, bo4: bo },
        equipped: { ...base.equipped, Helmet: 'h4', 'Body Armour': 'b4', Gloves: 'g4', Boots: 'bo4' },
        config: {
          ...base.config,
          customMods: [
            '+1% to all maximum Elemental Resistances if Equipped Helmet, Body Armour, Gloves, and Boots all have Armour',
            '+15% chance to Suppress Spell Damage if Equipped Helmet, Body Armour, Gloves, and Boots all have Evasion Rating',
          ].join('\n'),
        },
      };
      const missingBoots = { ...fullFour, equipped: { ...fullFour.equipped, Boots: undefined as unknown as string } };
      const outFull = calculateBuild(fullFour);
      const outMissing = calculateBuild(missingBoots);
      expect(outFull.defence.spellSuppressionChance).toBeGreaterThanOrEqual(
        outMissing.defence.spellSuppressionChance + 15,
      );
    });
  });

  describe('Wave 5B: DamageIsUnlucky, Unexciting, Wilma CastSpeed->AttackSpeed & ArmourFromHelmetAndGloves', () => {
    it('evaluates DamageIsUnlucky as min+(max-min)/3 and cancels it when Unexciting is active', () => {
      const base = createSamplePoe1Build();
      const arcBase: Build = {
        ...base,
        skills: [
          {
            id: 'sg_unlucky_arc',
            label: 'Arc',
            enabled: true,
            gems: [{ instanceId: 'g_arc', gemId: 'poe1_arc', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_unlucky_arc',
      };
      const plain: Build = {
        ...arcBase,
        config: {
          ...arcBase.config,
          customMods: 'Adds 1 to 5001 Lightning Damage to Spells',
        },
      };
      const unlucky: Build = {
        ...plain,
        config: {
          ...plain.config,
          customMods: [
            'Adds 1 to 5001 Lightning Damage to Spells',
            'Damage with Hits is Unlucky',
          ].join('\n'),
        },
      };
      const unexciting: Build = {
        ...plain,
        config: {
          ...plain.config,
          customMods: [
            'Adds 1 to 5001 Lightning Damage to Spells',
            'Damage with Hits is Unlucky',
            'Your Lucky or Unlucky effects are instead Unexciting',
          ].join('\n'),
        },
      };
      const outPlain = calculateBuild(plain);
      const outUnlucky = calculateBuild(unlucky);
      const outUnexciting = calculateBuild(unexciting);
      // Unlucky shifts average from 50% of range toward 33.3% of range (~0.68x on wide lightning range)
      expect(outUnlucky.offence.averageHit).toBeLessThan(outPlain.offence.averageHit * 0.8);
      // Unexciting cancels DamageIsUnlucky back to normal average
      expect(outUnexciting.offence.averageHit).toBeCloseTo(outPlain.offence.averageHit, 1);
    });

    it('applies Cast Speed INC to Attack Speed with Wilma (CastSpeedAppliesToAttackSpeed) and scales Helmet+Gloves Armour', () => {
      const base = createSamplePoe1Build();
      const sword = makeWeapon({
        id: 'wilma_sword',
        name: 'Test Sword',
        baseName: 'Jewelled Foil',
        slotType: 'Weapon 1',
        weaponStats: {
          weaponType: 'Sword',
          twoHanded: false,
          physicalMin: 50,
          physicalMax: 100,
          attacksPerSecond: 1.5,
          critChance: 5,
        },
      });
      const helm = {
        id: 'arm_helm',
        name: 'Armour Helm',
        baseName: 'Royal Burgonet',
        rarity: 'RARE' as const,
        slotType: 'Helmet' as const,
        quality: 0,
        armourStats: { armour: 500, evasion: 0, energyShield: 0 },
        implicits: [],
        explicits: [],
      };
      const gloves = {
        id: 'arm_gloves',
        name: 'Armour Gloves',
        baseName: 'Titan Gauntlets',
        rarity: 'RARE' as const,
        slotType: 'Gloves' as const,
        quality: 0,
        armourStats: { armour: 300, evasion: 0, energyShield: 0 },
        implicits: [],
        explicits: [],
      };
      const atkBase: Build = {
        ...base,
        items: { ...base.items, [sword.id]: sword, [helm.id]: helm, [gloves.id]: gloves },
        equipped: { ...base.equipped, 'Weapon 1': sword.id, Helmet: helm.id, Gloves: gloves.id },
        skills: [
          {
            id: 'sg_wilma',
            label: 'Attack',
            enabled: true,
            gems: [{ instanceId: 'g1', gemId: 'poe1_cyclone', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_wilma',
        config: {
          ...base.config,
          customMods: '50% increased Cast Speed',
        },
      };
      const outNoWilma = calculateBuild(atkBase);
      const outWilma = calculateBuild({
        ...atkBase,
        config: {
          ...atkBase.config,
          customMods: [
            '50% increased Cast Speed',
            'Increases and Reductions to Cast Speed apply to Attack Speed',
            '100% increased Armour from Equipped Helmet and Gloves',
          ].join('\n'),
        },
      });
      expect(outWilma.offence.speed).toBeGreaterThan(outNoWilma.offence.speed * 1.3);
      expect(outWilma.defence.armour).toBeGreaterThanOrEqual(outNoWilma.defence.armour + 800);
    });
  });

  describe('Wave 5C: Retaliation cannotBeExerted, DealNoNon*, Arcane Cloak dedup & PConc Life Flask', () => {
    it('prevents Intimidating Cry from exerting Retaliation skills (Crushing Fist)', () => {
      const base = createSamplePoe1Build();
      const shield = {
        id: 'retal_shield',
        name: 'Tower Shield',
        baseName: 'Colossal Tower Shield',
        rarity: 'RARE' as const,
        slotType: 'Weapon 2' as const,
        quality: 20,
        armourStats: { armour: 2000, evasion: 0, energyShield: 0 },
        implicits: [],
        explicits: [],
      };
      const noCry: Build = {
        ...base,
        items: { ...base.items, [shield.id]: shield },
        equipped: { ...base.equipped, 'Weapon 2': shield.id },
        skills: [
          {
            id: 'sg_cf',
            label: 'Crushing Fist',
            enabled: true,
            gems: [{ instanceId: 'g_cf', gemId: 'poe1_crushingfist', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_cf',
      };
      const withCry: Build = {
        ...noCry,
        skills: [
          ...noCry.skills,
          {
            id: 'sg_ic',
            label: 'Intimidating Cry',
            enabled: true,
            gems: [{ instanceId: 'g_ic', gemId: 'poe1_intimidatingcry', level: 20, quality: 0, enabled: true }],
          },
        ],
      };
      const outNoCry = calculateBuild(noCry);
      const outWithCry = calculateBuild(withCry);
      expect(outNoCry.offence.averageHit).toBeGreaterThan(0);
      expect(outWithCry.offence.averageHit).toBeCloseTo(outNoCry.offence.averageHit, 1);
    });

    it('zeros non-target damage types when DealNoNonLightning is active', () => {
      const base = createSamplePoe1Build();
      const sword = makeWeapon({
        id: 'tri_sword',
        name: 'Tri Sword',
        baseName: 'Jewelled Foil',
        slotType: 'Weapon 1',
        weaponStats: {
          weaponType: 'Sword',
          twoHanded: false,
          physicalMin: 100,
          physicalMax: 200,
          attacksPerSecond: 1.6,
          critChance: 5,
          elementalDamage: {
            Fire: [100, 200],
            Cold: [100, 200],
            Lightning: [100, 200],
          },
        },
      });
      const plain: Build = {
        ...base,
        items: { ...base.items, [sword.id]: sword },
        equipped: { ...base.equipped, 'Weapon 1': sword.id },
        skills: [
          {
            id: 'sg_atk',
            label: 'Attack',
            enabled: true,
            gems: [{ instanceId: 'g1', gemId: 'poe1_cyclone', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_atk',
      };
      const lightningOnly: Build = {
        ...plain,
        config: {
          ...plain.config,
          customMods: 'Deal no Non-Lightning Damage',
        },
      };
      const outPlain = calculateBuild(plain);
      const outLight = calculateBuild(lightningOnly);
      expect(outPlain.offence.averageHit).toBeGreaterThan(outLight.offence.averageHit * 2);
      expect(outLight.offence.averageHit).toBeGreaterThan(0);
    });

    it('does not scale Poisonous Concoction of Bouncing Life Flask chaos damage by utility FlaskEffect', () => {
      const base = createSamplePoe1Build();
      const flask = {
        id: 'pconc_life_flask',
        name: 'Concentrated Divine Life Flask',
        baseName: 'Divine Life Flask',
        rarity: 'MAGIC' as const,
        slotType: 'Flask 1' as const,
        quality: 20,
        implicits: [],
        explicits: ['50% increased Amount Recovered'],
      };
      const plain: Build = {
        ...base,
        items: { ...base.items, [flask.id]: flask },
        equipped: { ...base.equipped, 'Weapon 1': undefined, 'Weapon 2': undefined, 'Flask 1': flask.id },
        skills: [
          {
            id: 'sg_pconc',
            label: 'PConc',
            enabled: true,
            gems: [
              {
                instanceId: 'g_pc',
                gemId: 'poe1_poisonousconcoctionaltx',
                level: 20,
                quality: 20,
                skillPart: 2,
                enabled: true,
              },
            ],
          },
        ],
        mainSkillGroupId: 'sg_pconc',
      };
      const withFlaskEffect: Build = {
        ...plain,
        config: {
          ...plain.config,
          customMods: '100% increased effect of Flasks on you',
        },
      };
      const outPlain = calculateBuild(plain);
      const outEff = calculateBuild(withFlaskEffect);
      expect(outPlain.offence.averageHit).toBeGreaterThan(0);
      expect(outEff.offence.averageHit).toBeCloseTo(outPlain.offence.averageHit, 1);
    });
  });

  describe('Wave 5D: Gladiator War of Attrition (PresenceSeconds) & General\'s Cry Mirage Warrior LESS Damage', () => {
    it('binds enemyMultiplierEnemyPresenceSeconds to PresenceSeconds for Gladiator War of Attrition', () => {
      const base = createSamplePoe1Build();
      const sword = makeWeapon({
        id: 'woa_sword',
        name: 'Test Sword',
        baseName: 'Jewelled Foil',
        slotType: 'Weapon 1',
        weaponStats: {
          weaponType: 'Sword',
          twoHanded: false,
          physicalMin: 100,
          physicalMax: 200,
          attacksPerSecond: 1.6,
          critChance: 5,
        },
      });
      const common: Build = {
        ...base,
        items: { ...base.items, [sword.id]: sword },
        equipped: { ...base.equipped, 'Weapon 1': sword.id },
        skills: [
          {
            id: 'sg_woa',
            label: 'Attack',
            enabled: true,
            gems: [{ instanceId: 'g1', gemId: 'poe1_cyclone', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_woa',
        config: {
          ...base.config,
          enemyArmour: 0,
          customMods:
            "Deal 1% more Damage with Hits and Ailments to Rare and Unique Enemies for each second they've ever been in your Presence, up to a maximum of 100%",
          rawInputs: {},
        },
      };
      const out0 = calculateBuild(common);
      const out10 = calculateBuild({
        ...common,
        config: {
          ...common.config,
          rawInputs: { enemyMultiplierEnemyPresenceSeconds: 10 },
        },
      });
      expect(out10.offence.averageHit / out0.offence.averageHit).toBeCloseTo(1.1, 2);
    });

    it('applies General\'s Cry LESS damage to linked melee attack hits while skipping Channelling skills', () => {
      const base = createSamplePoe1Build();
      const axe = makeWeapon({
        id: 'gc_axe',
        name: 'Test Axe',
        baseName: 'Siege Axe',
        slotType: 'Weapon 1',
        weaponStats: {
          weaponType: 'Axe',
          twoHanded: false,
          physicalMin: 100,
          physicalMax: 200,
          attacksPerSecond: 1.5,
          critChance: 5,
        },
      });
      const laceratePlain: Build = {
        ...base,
        items: { ...base.items, [axe.id]: axe },
        equipped: { ...base.equipped, 'Weapon 1': axe.id },
        skills: [
          {
            id: 'sg_gc',
            label: 'GC Lacerate',
            enabled: true,
            gems: [{ instanceId: 'g_lac', gemId: 'poe1_lacerate', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_gc',
        config: {
          ...base.config,
          enemyArmour: 0,
        },
      };
      const lacerateWithGc: Build = {
        ...laceratePlain,
        skills: [
          {
            ...laceratePlain.skills[0]!,
            gems: [
              ...laceratePlain.skills[0]!.gems,
              { instanceId: 'g_gc', gemId: 'poe1_generalscry', level: 18, quality: 30, enabled: true },
            ],
          },
        ],
      };
      const outLacPlain = calculateBuild(laceratePlain);
      const outLacGc = calculateBuild(lacerateWithGc);
      // Lv 18 General's Cry applies -52% MORE Damage (0.48x) to Mirage Warrior hits
      expect(outLacGc.offence.averageHit / outLacPlain.offence.averageHit).toBeCloseTo(0.48, 2);

      // Channelling skills (Cyclone) cannot be exerted/supported by General's Cry
      const cyclonePlain: Build = {
        ...laceratePlain,
        skills: [
          {
            id: 'sg_cyc',
            label: 'Cyclone',
            enabled: true,
            gems: [{ instanceId: 'g_cyc', gemId: 'poe1_cyclone', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_cyc',
      };
      const cycloneWithGc: Build = {
        ...cyclonePlain,
        skills: [
          {
            ...cyclonePlain.skills[0]!,
            gems: [
              ...cyclonePlain.skills[0]!.gems,
              { instanceId: 'g_gc2', gemId: 'poe1_generalscry', level: 18, quality: 30, enabled: true },
            ],
          },
        ],
      };
      const outCycPlain = calculateBuild(cyclonePlain);
      const outCycGc = calculateBuild(cycloneWithGc);
      expect(outCycGc.offence.averageHit).toBeCloseTo(outCycPlain.offence.averageHit, 1);
    });
  });

  describe('Wave 5E: Dual-Wield Per-Hand Crit, Hybrid Attack+Minion Routing & Additive Quality MORE', () => {
    it('computes PoE 1 dual-wield crit separately per hand (clamping <= 100% per hand before averaging)', () => {
      const base = createSamplePoe1Build();
      const claw = makeWeapon({
        id: 'dw_claw',
        name: 'Crit Claw',
        baseName: 'Imperial Claw',
        slotType: 'Weapon 1',
        weaponStats: {
          weaponType: 'Claw',
          twoHanded: false,
          physicalMin: 100,
          physicalMax: 200,
          attacksPerSecond: 1.6,
          critChance: 10,
        },
      });
      const dagger = makeWeapon({
        id: 'dw_dagger',
        name: 'Low Crit Dagger',
        baseName: 'Ambusher',
        slotType: 'Weapon 2',
        weaponStats: {
          weaponType: 'Dagger',
          twoHanded: false,
          physicalMin: 100,
          physicalMax: 200,
          attacksPerSecond: 1.6,
          critChance: 6,
        },
      });
      const dwBuild: Build = {
        ...base,
        items: { ...base.items, [claw.id]: claw, [dagger.id]: dagger },
        equipped: { ...base.equipped, 'Weapon 1': claw.id, 'Weapon 2': dagger.id },
        skills: [
          {
            id: 'sg_dw_crit',
            label: 'Dual Wield Crit',
            enabled: true,
            gems: [{ instanceId: 'g_cy', gemId: 'poe1_cyclone', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_dw_crit',
        config: {
          ...base.config,
          enemyEvasion: 0,
          customMods: [
            "Your hits can't be Evaded",
            '1100% increased Critical Strike Chance with Claws',
            '400% increased Global Critical Strike Chance',
          ].join('\n'),
        },
      };
      const outNoClawCrit = calculateBuild({
        ...dwBuild,
        config: {
          ...dwBuild.config,
          customMods: [
            "Your hits can't be Evaded",
            '400% increased Global Critical Strike Chance',
          ].join('\n'),
        },
      });
      const outWithClawCrit = calculateBuild(dwBuild);
      // With +1100% Claw Crit, MH Claw clamps at 100% while OH Dagger stays unchanged (NOT inflated by Claw Crit).
      // So total crit rises to `(100 + ohCrit) / 2` (~70.7%), strictly below 100% and strictly above the unbuffed dual-wield crit.
      expect(outWithClawCrit.offence.critChance).toBeGreaterThan(outNoClawCrit.offence.critChance + 15);
      expect(outWithClawCrit.offence.critChance).toBeLessThan(80);
    });

    it('routes Dominating Blow of Inspiring to player melee attack and scales by ImprovedMinionDamageAppliesToPlayer', () => {
      const base = createSamplePoe1Build();
      const mace = makeWeapon({
        id: 'db_mace',
        name: 'Test Mace',
        baseName: 'Behemoth Mace',
        slotType: 'Weapon 1',
        weaponStats: {
          weaponType: 'Mace',
          twoHanded: false,
          physicalMin: 100,
          physicalMax: 200,
          attacksPerSecond: 1.5,
          critChance: 5,
        },
      });
      const common: Build = {
        ...base,
        items: { ...base.items, [mace.id]: mace },
        equipped: { ...base.equipped, 'Weapon 1': mace.id },
        skills: [
          {
            id: 'sg_db',
            label: 'Dominating Blow of Inspiring',
            enabled: true,
            gems: [
              {
                instanceId: 'g_db',
                gemId: 'poe1_dominatingblowaltx',
                level: 20,
                quality: 20,
                enabled: true,
              },
            ],
          },
        ],
        mainSkillGroupId: 'sg_db',
        config: {
          ...base.config,
          enemyArmour: 0,
        },
      };
      const outPlain = calculateBuild(common);
      const outWithMinionInc = calculateBuild({
        ...common,
        config: {
          ...common.config,
          customMods: '100% increased Minion Damage',
        },
      });
      expect(outPlain.offence.averageHit).toBeGreaterThan(0);
      // Dominating Blow of Inspiring Q20 applies 300% of Minion Damage INC (+300% INC Damage)
      expect(outWithMinionInc.offence.averageHit).toBeGreaterThan(outPlain.offence.averageHit * 2.5);
    });
  });

  describe('Wave 5F: PoE 2 Repeating Explosives Dedup & Crossbow Instant Reload', () => {
    it('applies Repeating Explosives GrenadeActivateTwice once (1.15x, not 1.3225x) to PoE 2 Grenade DPS', () => {
      const base = createSamplePoe2Build();
      const xbow = makeWeapon({
        id: 'grenade_xbow',
        name: 'Test Crossbow',
        baseName: 'Bombard Crossbow',
        slotType: 'Weapon 1',
        weaponStats: {
          weaponType: 'Crossbow',
          twoHanded: true,
          physicalMin: 100,
          physicalMax: 200,
          attacksPerSecond: 1.6,
          critChance: 5,
        },
      });
      const plain: Build = {
        ...base,
        items: { ...base.items, [xbow.id]: xbow },
        equipped: { ...base.equipped, 'Weapon 1': xbow.id, 'Weapon 2': undefined },
        skills: [
          {
            id: 'sg_gren',
            label: 'Explosive Grenade',
            enabled: true,
            gems: [{ instanceId: 'g_eg', gemId: 'poe2_explosivegrenade', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_gren',
      };
      const withRepeating: Build = {
        ...plain,
        config: {
          ...plain.config,
          customMods: 'Grenades have 15% chance to activate a second time',
        },
      };
      const outPlain = calculateBuild(plain);
      const outRep = calculateBuild(withRepeating);
      expect(outPlain.offence.hitDps).toBeGreaterThan(0);
      expect(outRep.offence.hitDps / outPlain.offence.hitDps).toBeCloseTo(1.15, 2);
    });

    it('consumes CrossbowInstantReloadChance to reduce PoE 2 crossbow effective reload time', () => {
      const base = createSamplePoe2Build();
      const xbow = makeWeapon({
        id: 'reload_xbow',
        name: 'Test Crossbow',
        baseName: 'Dyad Crossbow',
        slotType: 'Weapon 1',
        weaponStats: {
          weaponType: 'Crossbow',
          twoHanded: true,
          physicalMin: 100,
          physicalMax: 200,
          attacksPerSecond: 1.6,
          critChance: 5,
        },
      });
      const plain: Build = {
        ...base,
        items: { ...base.items, [xbow.id]: xbow },
        equipped: { ...base.equipped, 'Weapon 1': xbow.id, 'Weapon 2': undefined },
        skills: [
          {
            id: 'sg_pb',
            label: 'Permafrost Bolts',
            enabled: true,
            gems: [{ instanceId: 'g_pb', gemId: 'poe2_permafrostbolts', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_pb',
      };
      const withInstantReload: Build = {
        ...plain,
        config: {
          ...plain.config,
          customMods: '30% chance when you Reload a Crossbow to be immediate',
        },
      };
      const outPlain = calculateBuild(plain);
      const outInst = calculateBuild(withInstantReload);
      expect(outInst.offence.speed).toBeGreaterThan(outPlain.offence.speed * 1.05);
    });
  });

  describe('Wave 5G: Secondary Payload Skill Delegation (Frozen Legion -> Frozen Sweep)', () => {
    it('delegates PoE 1 Frozen Legion to Frozen Sweep weapon-scaled Cold attack with 100% Phys->Cold conversion', () => {
      const base = createSamplePoe1Build();
      const staff = makeWeapon({
        id: 'fl_staff',
        name: 'Cold Staff',
        baseName: 'Judgement Staff',
        slotType: 'Weapon 1',
        weaponStats: {
          weaponType: 'Staff',
          twoHanded: true,
          physicalMin: 200,
          physicalMax: 400,
          attacksPerSecond: 1.3,
          critChance: 7,
        },
      });
      const flBuild: Build = {
        ...base,
        items: { ...base.items, [staff.id]: staff },
        equipped: { ...base.equipped, 'Weapon 1': staff.id, 'Weapon 2': undefined },
        skills: [
          {
            id: 'sg_fl',
            label: 'Frozen Legion',
            enabled: true,
            gems: [{ instanceId: 'g_fl', gemId: 'poe1_frozenlegion', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_fl',
      };
      const out = calculateBuild(flBuild);
      expect(out.offence.damageByType.Cold.average).toBeGreaterThan(500);
      expect(out.offence.damageByType.Physical.average).toBe(0);
    });
  });

  describe('Wave 5H: rawInputs.multiplierRage, Dialla Off-Colour Quality & Support-Granted Sub-Skill Isolation', () => {
    it('wires rawInputs.multiplierRage into Rage calculation when cfg.rage is unset', () => {
      const base = createSamplePoe1Build();
      const sword = makeWeapon({
        id: 'rage_sword',
        name: 'Test Sword',
        baseName: 'Jewelled Foil',
        slotType: 'Weapon 1',
        explicits: ['Gain 1 Rage on Melee Hit'],
        weaponStats: {
          weaponType: 'Sword',
          twoHanded: false,
          physicalMin: 100,
          physicalMax: 200,
          attacksPerSecond: 1.6,
          critChance: 5,
        },
      });
      const common: Build = {
        ...base,
        items: { ...base.items, [sword.id]: sword },
        equipped: { ...base.equipped, 'Weapon 1': sword.id },
        skills: [
          {
            id: 'sg_rage',
            label: 'Attack',
            enabled: true,
            gems: [{ instanceId: 'g1', gemId: 'poe1_cyclone', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_rage',
        config: {
          ...base.config,
          rage: 0,
          enemyArmour: 0,
          rawInputs: {},
        },
      };
      const outNoRage = calculateBuild(common);
      const outMultRage = calculateBuild({
        ...common,
        config: {
          ...common.config,
          rage: undefined,
          rawInputs: { multiplierRage: 30 },
        },
      });
      // 30 Rage grants 30% MORE Attack Damage (1.30x)
      expect(outMultRage.offence.averageHit / outNoRage.offence.averageHit).toBeCloseTo(1.3, 2);
    });

    it('does not grant +10% matching-colour socket quality to off-colour gems socketed in Dialla\'s Malefaction', () => {
      const base = createSamplePoe1Build();
      const dialla: Item = {
        id: 'dialla_body',
        name: "Dialla's Malefaction",
        baseName: "Sage's Robe",
        rarity: 'UNIQUE',
        slotType: 'Body Armour',
        quality: 0,
        sockets: 'R-R-R-R-R-R',
        implicits: [],
        explicits: [
          'Gems can be Socketed in this Item ignoring Socket Colour',
          'Gems Socketed in Red Sockets have +2 to Level',
          'Gems Socketed in Green Sockets have +30% Quality',
        ],
      };
      const blueInRed: Build = {
        ...base,
        items: { ...base.items, [dialla.id]: dialla },
        equipped: { ...base.equipped, 'Body Armour': dialla.id },
        skills: [
          {
            id: 'sg_dialla',
            label: 'Arc in Red Dialla',
            slot: 'Body Armour',
            enabled: true,
            gems: [{ instanceId: 'g_arc', gemId: 'poe1_arc', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_dialla',
      };
      const blueInBlue: Build = {
        ...blueInRed,
        items: {
          ...blueInRed.items,
          [dialla.id]: { ...dialla, sockets: 'B-B-B-B-B-B' },
        },
      };
      const outRed = calculateBuild(blueInRed);
      const outBlue = calculateBuild(blueInBlue);
      // Red socket gives +2 Level (Lv22, Q0) vs Blue socket (Lv20, Q10); both must produce valid spell hits
      expect(outRed.offence.averageHit).toBeGreaterThan(outBlue.offence.averageHit);
    });
  });

  describe('Wave 5I: Impale Reflected Damage Uses ModFlag.Hit Only (No Intimidate Double-Dip)', () => {
    it('does not apply Intimidated (+10% Attack Damage Taken) to reflected Impale DPS', () => {
      const base = createSamplePoe1Build();
      const sword = makeWeapon({
        id: 'impale_sword',
        name: 'Pure Phys Sword',
        baseName: 'Jewelled Foil',
        slotType: 'Weapon 1',
        weaponStats: {
          weaponType: 'Sword',
          twoHanded: false,
          physicalMin: 200,
          physicalMax: 400,
          attacksPerSecond: 1.6,
          critChance: 5,
        },
      });
      const common: Build = {
        ...base,
        items: { ...base.items, [sword.id]: sword },
        equipped: { ...base.equipped, 'Weapon 1': sword.id },
        skills: [
          {
            id: 'sg_impale',
            label: 'Impale Cyclone',
            enabled: true,
            gems: [{ instanceId: 'g1', gemId: 'poe1_cyclone', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_impale',
        config: {
          ...base.config,
          enemyArmour: 0,
          enemyIntimidated: false,
          customMods: '100% chance to Impale Enemies on Hit with Attacks',
        },
      };
      const outPlain = calculateBuild(common);
      const outIntimidated = calculateBuild({
        ...common,
        config: {
          ...common.config,
          enemyIntimidated: true,
        },
      });
      // Hit DPS increases by +10% from Intimidated, while reflected Impale DPS (totalDps - hitDps) stays unchanged
      const plainImpale = outPlain.offence.totalDps - outPlain.offence.hitDps;
      const intimImpale = outIntimidated.offence.totalDps - outIntimidated.offence.hitDps;
      expect(outIntimidated.offence.hitDps).toBeGreaterThan(outPlain.offence.hitDps * 1.05);
      expect(plainImpale).toBeGreaterThan(0);
      expect(intimImpale).toBeCloseTo(plainImpale, 1);
    });

    it('overrides PoE 2 Critical Damage Bonus via CritDamageBonusOverride (Maligaro\'s Virtuosity)', () => {
      const base = createSamplePoe2Build();
      const gloves: Item = {
        id: 'g_maligaro_test',
        name: "Maligaro's Virtuosity",
        baseName: 'Fine Bracers',
        rarity: 'UNIQUE',
        slotType: 'Gloves',
        quality: 0,
        sockets: '',
        implicits: [],
        explicits: ['Your Critical Damage Bonus is 250%'],
      };
      const out = calculateBuild({
        ...base,
        items: { ...base.items, [gloves.id]: gloves },
        equipped: { ...base.equipped, Gloves: gloves.id },
        skills: [
          {
            id: 'sg_spark',
            label: 'Spark',
            enabled: true,
            gems: [{ instanceId: 'g1', gemId: 'poe2_spark', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_spark',
        config: {
          ...base.config,
          customMods: '100% increased Critical Damage Bonus',
        },
      });
      // Maligaro overrides Critical Damage Bonus to 250% => total Crit Multiplier = 350% (ignores +100% INC)
      expect(out.offence.critMultiplier).toBe(350);
    });

    it('gates Elemental Overload +40% MORE Elemental Damage on CritInPast8Sec (does not inflate when false)', () => {
      const base = createSamplePoe1Build();
      const sceptre: Item = {
        id: 'eo_sceptre',
        name: 'Test Oscillating Sceptre',
        baseName: 'Oscillating Sceptre',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 0,
        sockets: '',
        implicits: ['Elemental Overload'],
        explicits: [],
      };
      const eoBuild: Build = {
        ...base,
        items: { ...base.items, [sceptre.id]: sceptre },
        equipped: { ...base.equipped, 'Weapon 1': sceptre.id },
        skills: [
          {
            id: 'sg_arc_eo',
            label: 'Arc',
            enabled: true,
            gems: [{ instanceId: 'g1', gemId: 'poe1_arc', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_arc_eo',
        config: {
          ...base.config,
          rawInputs: { ...base.config.rawInputs, conditionCritInPast8Sec: true },
        },
      };
      const outActive = calculateBuild(eoBuild);
      const outInactive = calculateBuild({
        ...eoBuild,
        config: {
          ...eoBuild.config,
          rawInputs: { ...eoBuild.config.rawInputs, conditionCritInPast8Sec: false },
        },
      });
      expect(outActive.offence.averageHit / outInactive.offence.averageHit).toBeCloseTo(1.4, 2);
    });

    it('scales Lightning Conduit hit damage via playerDb ShockEffect multiplier (per 5% Shock)', () => {
      const base = createSamplePoe1Build();
      const lcBase: Build = {
        ...base,
        skills: [
          {
            id: 'sg_lc',
            label: 'Lightning Conduit',
            enabled: true,
            gems: [{ instanceId: 'g1', gemId: 'poe1_lightningconduit', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_lc',
        config: {
          ...base.config,
          enemyShocked: false,
          shockValue: 0,
        },
      };
      const outNoShock = calculateBuild(lcBase);
      const outShock50 = calculateBuild({
        ...lcBase,
        config: {
          ...lcBase.config,
          enemyShocked: true,
          shockValue: 50,
        },
      });
      // 50% Shock = 1.5x enemy damage taken * Lightning Conduit ShockEffect (per 5% Shock) hit MORE multiplier
      expect(outShock50.offence.averageHit).toBeGreaterThan(outNoShock.offence.averageHit * 1.9);
    });

    it('honors explicit corrupted=false on support gems when evaluating corrupted gem level bonuses', () => {
      const base = createSamplePoe1Build();
      const body: Item = {
        id: 'corr_body',
        name: 'Corrupted Chest',
        baseName: 'Vaal Regalia',
        rarity: 'RARE',
        slotType: 'Body Armour',
        quality: 0,
        sockets: 'B-B-B-B-B-B',
        implicits: ['+2 to Level of Socketed Corrupted Gems'],
        explicits: [],
      };
      const mkBuild = (corrupted: boolean): Build => ({
        ...base,
        items: { ...base.items, [body.id]: body },
        equipped: { ...base.equipped, 'Body Armour': body.id },
        skills: [
          {
            id: 'sg_corr',
            label: 'Arc + Added Lightning',
            slot: 'Body Armour',
            enabled: true,
            gems: [
              { instanceId: 'g1', gemId: 'poe1_arc', level: 20, quality: 0, enabled: true },
              {
                instanceId: 'g2',
                gemId: 'poe1_supportaddedlightningdamage',
                level: 20,
                quality: 0,
                enabled: true,
                corrupted,
              } as Build['skills'][number]['gems'][number],
            ],
          },
        ],
        mainSkillGroupId: 'sg_corr',
      });
      const outCorr = calculateBuild(mkBuild(true));
      const outClean = calculateBuild(mkBuild(false));
      // Corrupted Added Lightning gets +2 levels (Lv22) vs non-corrupted (Lv20)
      expect(outCorr.offence.averageHit).toBeGreaterThan(outClean.offence.averageHit);
    });

    it('does not double-count Onslaught speed when Thrillsteel and config.onslaught are both active', () => {
      const base = createSamplePoe2Build();
      const thrillsteel: Item = {
        id: 'h_thrillsteel',
        name: 'Thrillsteel',
        baseName: 'Spired Greathelm',
        rarity: 'UNIQUE',
        slotType: 'Helmet',
        quality: 0,
        sockets: '',
        implicits: [],
        explicits: ['Onslaught'],
      };
      const withItemOnly = calculateBuild({
        ...base,
        items: { ...base.items, [thrillsteel.id]: thrillsteel },
        equipped: { ...base.equipped, Helmet: thrillsteel.id },
        config: { ...base.config, onslaught: false },
      });
      const withBoth = calculateBuild({
        ...base,
        items: { ...base.items, [thrillsteel.id]: thrillsteel },
        equipped: { ...base.equipped, Helmet: thrillsteel.id },
        config: { ...base.config, onslaught: true },
      });
      expect(withBoth.offence.speed).toBeCloseTo(withItemOnly.offence.speed, 2);
    });

    it('applies PoE 2 Attrition hit MORE scaling from EnemyPresenceSeconds / 2 vs Rare/Unique', () => {
      const base = createSamplePoe2Build();
      const mkAttrBuild = (presenceSeconds: number): Build => ({
        ...base,
        skills: [
          ...base.skills,
          {
            id: 'sg_attrition',
            label: 'Attrition',
            enabled: true,
            gems: [{ instanceId: 'g_att', gemId: 'poe2_attrition', level: 20, quality: 0, enabled: true }],
          },
        ],
        config: {
          ...base.config,
          enemyIsBoss: 'Pinnacle',
          rawInputs: { ...base.config.rawInputs, enemyMultiplierEnemyPresenceSeconds: presenceSeconds },
        },
      });
      const out0 = calculateBuild(mkAttrBuild(0));
      const out30 = calculateBuild(mkAttrBuild(30));
      // 30s presence => floor(30 / 2) = +15% MORE Hit Damage
      expect(out30.offence.averageHit / out0.offence.averageHit).toBeCloseTo(1.15, 2);
    });

    it('routes skill-targeted support MORE damage (e.g. Controlled Destruction) into groupMinionDb for minion skills', () => {
      const base = createSamplePoe1Build();
      const mkMinionBuild = (withSup: boolean): Build => ({
        ...base,
        skills: [
          {
            id: 'sg_minion_sup',
            label: 'Summon Holy Relic',
            enabled: true,
            gems: [
              { instanceId: 'g1', gemId: 'poe1_summonholyrelic', level: 20, quality: 0, enabled: true },
              ...(withSup
                ? [{ instanceId: 'g2', gemId: 'poe1_supportcontrolleddestruction', level: 20, quality: 0, enabled: true }]
                : []),
            ],
          },
        ],
        mainSkillGroupId: 'sg_minion_sup',
      });
      const outPlain = calculateBuild(mkMinionBuild(false));
      const outSup = calculateBuild(mkMinionBuild(true));
      // Controlled Destruction grants ~39% MORE Spell Damage to Holy Relic Nova
      expect(outSup.offence.averageHit).toBeGreaterThan(outPlain.offence.averageHit * 1.25);
    });

    it('hydrates Raise Spectre minionBase via getPoe1SpectreProfile so it computes non-zero minion DPS', () => {
      const base = createSamplePoe1Build();
      const out = calculateBuild({
        ...base,
        skills: [
          {
            id: 'sg_spectre',
            label: 'Raise Spectre',
            enabled: true,
            gems: [
              {
                instanceId: 'g1',
                gemId: 'poe1_raisespectre',
                level: 20,
                quality: 0,
                enabled: true,
                skillMinion: 'Perfect Pain Artist',
              } as Build['skills'][number]['gems'][number],
            ],
          },
        ],
        mainSkillGroupId: 'sg_spectre',
      });
      expect(out.offence.totalDps).toBeGreaterThan(0);
    });

    it('scales Rallying Cry exerted MORE damage strictly by nearby allies (0% at 0 allies, 25% at 5 allies)', () => {
      const base = createSamplePoe1Build();
      const weapon = makeWeapon({ id: 'rc_axe', name: 'Test Axe', baseName: 'Vaal Axe' });
      const mkRcBuild = (nearbyAllies: number): Build => ({
        ...base,
        items: { ...base.items, [weapon.id]: weapon },
        equipped: { ...base.equipped, 'Weapon 1': weapon.id },
        skills: [
          {
            id: 'sg_slam',
            label: 'Ground Slam',
            enabled: true,
            gems: [{ instanceId: 'g1', gemId: 'poe1_groundslam', level: 20, quality: 0, enabled: true }],
          },
          {
            id: 'sg_rc',
            label: 'Rallying Cry',
            enabled: true,
            gems: [{ instanceId: 'g2', gemId: 'poe1_rallyingcry', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_slam',
        config: {
          ...base.config,
          enemyArmour: 0,
          rawInputs: { ...base.config.rawInputs, multiplierNearbyAlly: nearbyAllies, warcryMode: 'MAX' },
        },
      });
      const out0 = calculateBuild(mkRcBuild(0));
      const out5 = calculateBuild(mkRcBuild(5));
      expect(out5.offence.averageHit / out0.offence.averageHit).toBeCloseTo(1.25, 2);
    });

    it('includes unbaked PoE 2 local accuracy runes (e.g. Greater Vision Rune) in Amazon Penetrate added physical damage', () => {
      const s2 = createSamplePoe2Build();
      const mkBuild = (withRunes: boolean): Build => ({
        ...s2,
        items: {
          w1: {
            id: 'w1',
            name: 'Test Spear',
            baseName: 'Seaglass Spear',
            slotType: 'Weapon 1',
            rarity: 'RARE',
            quality: 20,
            implicits: withRunes ? ['+220 to Accuracy Rating'] : [],
            explicits: ['+300 to Accuracy Rating'],
            rawText: withRunes
              ? 'Rarity: RARE\nTest Spear\nSeaglass Spear\nQuality: 20\nSockets: S S\nRune: Greater Vision Rune\nRune: Greater Vision Rune\nImplicits: 1\n{enchant}{rune}+220 to Accuracy Rating\n+300 to Accuracy Rating'
              : 'Rarity: RARE\nTest Spear\nSeaglass Spear\nQuality: 20\n+300 to Accuracy Rating',
          },
        },
        equipped: { 'Weapon 1': 'w1' },
        skills: [
          {
            id: 'sg_ls',
            label: 'Lightning Spear',
            enabled: true,
            gems: [{ instanceId: 'g1', gemId: 'poe2_lightningspear', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_ls',
        config: {
          ...s2.config,
          customMods: 'Attacks using your Weapons have Added Physical Damage equal to 25% of the Accuracy Rating on the Weapon',
        },
      });
      const withoutRunes = calculateBuild(mkBuild(false));
      const withRunes = calculateBuild(mkBuild(true));
      // 2x Greater Vision Rune adds +240 local weapon accuracy => +60 flat physical damage
      expect(withRunes.offence.averageHit).toBeGreaterThan(withoutRunes.offence.averageHit * 1.15);
    });

    it('disables off-hand Shield Armour and attributes when a Two-Handed weapon is equipped in Weapon 1', () => {
      const s2 = createSamplePoe2Build();
      const staff: Item = {
        id: 'w1_staff',
        name: 'Test Quarterstaff',
        baseName: 'Gothic Quarterstaff',
        slotType: 'Weapon 1',
        rarity: 'RARE',
        quality: 0,
        weaponStats: {
          weaponType: 'Quarterstaff',
          twoHanded: true,
          physicalMin: 50,
          physicalMax: 100,
          attacksPerSecond: 1.4,
          critChance: 10,
        },
        implicits: [],
        explicits: [],
      };
      const shield: Item = {
        id: 'w2_shield',
        name: 'Test Shield',
        baseName: 'Braced Tower Shield',
        slotType: 'Weapon 2',
        rarity: 'RARE',
        quality: 0,
        implicits: [],
        explicits: ['+40 to Strength'],
        rawText: 'Rarity: RARE\nTest Shield\nBraced Tower Shield\nArmour: 200\n+40 to Strength',
      };
      const withoutShield = calculateBuild({
        ...s2,
        items: { [staff.id]: staff },
        equipped: { 'Weapon 1': staff.id },
      });
      const withStaleShield = calculateBuild({
        ...s2,
        items: { [staff.id]: staff, [shield.id]: shield },
        equipped: { 'Weapon 1': staff.id, 'Weapon 2': shield.id },
      });
      expect(withStaleShield.defence.armour).toBe(withoutShield.defence.armour);
      expect(withStaleShield.defence.str).toBe(withoutShield.defence.str);
    });

    it('auto-activates PoE 1 Elemental Overload (+40% MORE Elemental Damage) when critChance > 0 and conditionCritInPast8Sec is unset', () => {
      const base = createSamplePoe1Build();
      const sceptre: Item = {
        id: 'eo_auto_sceptre',
        name: 'Test Oscillating Sceptre',
        baseName: 'Oscillating Sceptre',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 0,
        sockets: '',
        implicits: ['Elemental Overload'],
        explicits: [],
      };
      const mkEoBuild = (critFlag: boolean | undefined): Build => ({
        ...base,
        items: { ...base.items, [sceptre.id]: sceptre },
        equipped: { ...base.equipped, 'Weapon 1': sceptre.id },
        skills: [
          {
            id: 'sg_arc_eo_auto',
            label: 'Arc',
            enabled: true,
            gems: [{ instanceId: 'g1', gemId: 'poe1_arc', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_arc_eo_auto',
        config: {
          ...base.config,
          rawInputs: critFlag === undefined ? {} : { conditionCritInPast8Sec: critFlag },
        },
      });
      const outDefault = calculateBuild(mkEoBuild(undefined));
      const outFalse = calculateBuild(mkEoBuild(false));
      expect(outDefault.offence.averageHit / outFalse.offence.averageHit).toBeCloseTo(1.4, 2);
    });
  });

  describe('Layer-2 Oracle Expansion Regression Coverage (PoE 1 & PoE 2)', () => {
    it('keeps PoE 2 Chaos Inoculation ChaosResist at un-overridden value while PoE 1 Chaos Inoculation forces 100%', () => {
      const s2 = createSamplePoe2Build();
      const poe2Base: Build = {
        ...s2,
        items: {},
        equipped: {},
        tree: { ...s2.tree, allocatedNodeIds: [], socketedJewels: {} },
      };
      const poe2Ci = calculateBuild(
        withCustomMods(poe2Base, 'Maximum Life is 1\nImmune to Chaos Damage'),
      );
      expect(poe2Ci.defence.life).toBe(1);
      expect(poe2Ci.defence.chaosResist).toBe(0);

      const s1 = createSamplePoe1Build();
      const poe1Base: Build = {
        ...s1,
        items: {},
        equipped: {},
        tree: { ...s1.tree, allocatedNodeIds: [], socketedJewels: {} },
      };
      const poe1Ci = calculateBuild(
        withCustomMods(poe1Base, 'Maximum Life is 1, Immune to Chaos Damage'),
      );
      expect(poe1Ci.defence.life).toBe(1);
      expect(poe1Ci.defence.chaosResist).toBe(100);
    });

    it('floors DamagePerAttr steps by integer division (ModStore.lua floor(stat / div) * value)', () => {
      const s2 = createSamplePoe2Build();
      const base: Build = {
        ...s2,
        items: {},
        equipped: {},
        tree: { ...s2.tree, allocatedNodeIds: [], socketedJewels: {} },
        skills: [
          {
            id: 'sg_spark_attr',
            label: 'Spark',
            enabled: true,
            gems: [{ instanceId: 'g1', gemId: 'poe2_spark', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_spark_attr',
      };
      const baseInt = calculateBuild(base).defence.int;
      // Adjust Intelligence to 117 so floor(117 / 10) * 2 = 22% (whereas floor(117 * 0.2) would be 23%)
      const deltaInt = 117 - baseInt;
      const intLine = deltaInt >= 0 ? `+${deltaInt} to Intelligence` : `${deltaInt} to Intelligence`;
      const outPerAttr = calculateBuild(
        withCustomMods(base, `${intLine}\n2% increased Spell Damage per 10 Intelligence`),
      );
      const outExact22 = calculateBuild(
        withCustomMods(base, `${intLine}\n22% increased Spell Damage`),
      );
      expect(outPerAttr.defence.int).toBe(117);
      expect(outPerAttr.offence.averageHit).toBeCloseTo(outExact22.offence.averageHit, 4);
    });

    it('does not inherit % increased maximum Life into PoE 2 LifeAsExtraES (Atziri\'s Disdain)', () => {
      const s2 = createSamplePoe2Build();
      const base: Build = {
        ...s2,
        items: {},
        equipped: {},
        tree: { ...s2.tree, allocatedNodeIds: [], socketedJewels: {} },
      };
      const outBaseLife = calculateBuild(
        withCustomMods(base, 'Gain 20% of Maximum Life as Extra Maximum Energy Shield'),
      );
      const outScaledLife = calculateBuild(
        withCustomMods(
          base,
          '100% increased maximum Life\nGain 20% of Maximum Life as Extra Maximum Energy Shield',
        ),
      );
      expect(outScaledLife.defence.life).toBeGreaterThan(outBaseLife.defence.life * 1.8);
      expect(outScaledLife.defence.energyShield).toBe(outBaseLife.defence.energyShield);
    });

    it('forces all three elemental resistances to 0% under ZeroElementalResistances (Veil of the Night)', () => {
      const base = createSamplePoe2Build();
      const out = calculateBuild(
        withCustomMods(base, '+120% to all Elemental Resistances\nYou have no Elemental Resistances'),
      );
      expect(out.defence.fireResist).toBe(0);
      expect(out.defence.coldResist).toBe(0);
      expect(out.defence.lightningResist).toBe(0);
    });

    it('injects local-scaled +100 base Spirit on PoE 2 Sceptres that also carry weaponStats and strips equipment Spirit under NoSpiritFromEquipment', () => {
      const s2 = createSamplePoe2Build();
      const base: Build = {
        ...s2,
        items: {},
        equipped: {},
        skills: [],
        tree: { ...s2.tree, allocatedNodeIds: [], socketedJewels: {} },
      };
      const sceptre: Item = {
        id: 'sceptre_spirit_test',
        name: 'Hallowed Sceptre',
        baseName: 'Hallowed Sceptre',
        rarity: 'RARE',
        slotType: 'Weapon 2',
        quality: 20,
        localStatsPrecomputed: false,
        weaponStats: {
          weaponType: 'Mace',
          twoHanded: false,
          physicalMin: 10,
          physicalMax: 20,
          attacksPerSecond: 1.2,
          critChance: 5,
        },
        implicits: [],
        explicits: ['50% increased Spirit'],
      };
      const amulet: Item = {
        id: 'amulet_spirit_test',
        name: 'Solar Amulet',
        baseName: 'Solar Amulet',
        rarity: 'RARE',
        slotType: 'Amulet',
        quality: 0,
        implicits: ['+15 to Spirit'],
        explicits: ['+35 to Spirit'],
      };
      const baselineSpirit = calculateBuild(base).defence.spirit;
      const withEquip = calculateBuild({
        ...base,
        items: { [sceptre.id]: sceptre, [amulet.id]: amulet },
        equipped: { 'Weapon 2': sceptre.id, Amulet: amulet.id },
      });
      // Quality does not scale Sceptre Spirit: 100 * 1.5 = 150; Amulet adds 50.
      expect(withEquip.defence.spirit).toBe(baselineSpirit + 200);

      const withNoEquipSpirit = calculateBuild(
        withCustomMods(
          {
            ...base,
            items: { [sceptre.id]: sceptre, [amulet.id]: amulet },
            equipped: { 'Weapon 2': sceptre.id, Amulet: amulet.id },
          },
          'Cannot gain Spirit from Equipment',
        ),
      );
      expect(withNoEquipSpirit.defence.spirit).toBe(baselineSpirit);
    });

    it('deducts double/triple-counted +all Attributes and dual Attributes in PoE 1 Crystallised Omniscience', () => {
      const s1 = createSamplePoe1Build();
      const omniAmulet: Item = {
        id: 'omni_amulet_test',
        name: 'Crystallised Omniscience',
        baseName: 'Onyx Amulet',
        rarity: 'UNIQUE',
        slotType: 'Amulet',
        quality: 0,
        implicits: ['+16 to all Attributes'],
        explicits: [
          'Modifiers to Attributes instead apply to Omniscience',
          '+1% to all Elemental Resistances per 15 Omniscience',
          'Penetrate 1% Elemental Resistances per 15 Omniscience',
        ],
      };
      const base: Build = {
        ...s1,
        items: { [omniAmulet.id]: omniAmulet },
        equipped: { Amulet: omniAmulet.id },
        skills: [],
        tree: { ...s1.tree, allocatedNodeIds: [], socketedJewels: {} },
      };
      const ring: Item = {
        id: 'omni_ring_test',
        name: 'Attr Ring',
        baseName: 'Amethyst Ring',
        rarity: 'RARE',
        slotType: 'Ring 1',
        quality: 0,
        implicits: [],
        explicits: ['+30 to all Attributes', '+15 to Strength and Intelligence'],
      };
      const before = calculateBuild(base);
      const withAllAndDual = calculateBuild({
        ...base,
        items: { ...base.items, [ring.id]: ring },
        equipped: { ...base.equipped, 'Ring 1': ring.id },
      });
      // +30 all Attributes (+30 Omni, NOT +90) + +15 Str/Int (+15 Omni, NOT +30) => +45 Omni => exactly +3% Ele Res
      expect(withAllAndDual.defence.fireResist - before.defence.fireResist).toBe(3);
    });

    it('supports PoE 1 3.24+ Doryani\'s Prototype wording ("Enemies within 6 metres have Lightning Resistance equal to yours")', () => {
      const s1 = createSamplePoe1Build();
      const base: Build = {
        ...s1,
        items: {},
        equipped: {},
        tree: { ...s1.tree, allocatedNodeIds: [], socketedJewels: {} },
        skills: [
          {
            id: 'sg_doryani_arc',
            label: 'Arc',
            enabled: true,
            gems: [{ instanceId: 'g1', gemId: 'poe1_arc', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_doryani_arc',
        config: {
          ...s1.config,
          enemyLightningResist: 40,
        },
      };
      const doryani: Item = {
        id: 'doryani_body_330',
        name: "Doryani's Prototype",
        baseName: "Saint's Hauberk",
        rarity: 'UNIQUE',
        slotType: 'Body Armour',
        quality: 20,
        implicits: [],
        explicits: [
          'Armour also applies to Lightning Damage taken from Hits',
          'Lightning Resistance does not affect Lightning Damage taken',
          'Deal no Non-Lightning Damage',
          'Enemies within 6 metres have Lightning Resistance equal to yours',
        ],
      };
      const outPlain = calculateBuild(withCustomMods(base, '-100% to Lightning Resistance'));
      const doryaniBuild: Build = {
        ...base,
        items: { [doryani.id]: doryani },
        equipped: { 'Body Armour': doryani.id },
      };
      const outDoryani = calculateBuild(withCustomMods(doryaniBuild, '-100% to Lightning Resistance'));
      const outDoryaniWithPen = calculateBuild(
        withCustomMods(
          doryaniBuild,
          '-100% to Lightning Resistance\n35% Lightning Penetration',
        ),
      );
      // Enemy Lightning Resist becomes player's negative Lightning Resist instead of +40%, and Lightning Penetration is zeroed
      expect(outDoryani.offence.averageHit).toBeGreaterThan(outPlain.offence.averageHit * 2);
      expect(outDoryaniWithPen.offence.averageHit).toBeCloseTo(outDoryani.offence.averageHit, 4);
    });
  });

  describe('Wave 2 Oracle Parity & Engine Regression Locks (v0.3.2)', () => {
    beforeAll(() => {
      const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
      const dataDir = path.join(repoRoot, 'apps/web/public/data');
      registerTreeData(
        hydrateCompactTree(
          JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-tree-3_30.json'), 'utf8')) as CompactTreePayload,
        ),
      );
      registerTreeData(
        hydrateCompactTree(
          JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-tree-0_5.json'), 'utf8')) as CompactTreePayload,
        ),
      );
      registerGemsData(
        'poe1',
        JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-gems.json'), 'utf8')) as CompactGemsPayload,
      );
      registerGemsData(
        'poe2',
        JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-gems.json'), 'utf8')) as CompactGemsPayload,
      );
      registerBaseItems(
        JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-bases.json'), 'utf8')) as CompactBaseItemsPayload,
      );
    });

    function spiritMechanismBuild(mainGem = 'poe2_spark'): Build {
      const sample = createSamplePoe2Build();
      return { ...sample, classId: 'Sorceress', ascendancyId: 'None', items: {}, equipped: {},
        tree: { ...sample.tree, treeVersion: '0_5', allocatedNodeIds: [54447], weaponSet1NodeIds: [], weaponSet2NodeIds: [], socketedJewels: {} },
        config: { ...sample.config, customMods: '', rawInputs: {}, usePowerCharges: false, powerCharges: 0,
          useFrenzyCharges: false, useEnduranceCharges: false, enemyShocked: false },
        skills: [{ id: 'main', label: 'Main', enabled: true, gems: [{ instanceId: 'main', gemId: mainGem, level: 20, quality: 20, enabled: true }] }],
        mainSkillGroupId: 'main' };
    }

    it('rounds PoE 2 Spirit per minion before multiplying counts, preserves distinct groups, and subtracts free warriors', () => {
      const build = spiritMechanismBuild();
      build.config.customMods = '+1000 to Spirit\n18% increased Spirit Reservation Efficiency';
      build.skills.push(...[
        ['mages', 'poe2_skeletalstormmage', 11], ['more-mages', 'poe2_skeletalstormmage', 2], ['warriors', 'poe2_skeletalwarrior', 5],
      ].map(([id, gemId, count]) => ({ id: String(id), label: String(id), enabled: true,
        gems: [{ instanceId: String(id), gemId: String(gemId), count: Number(count), level: 20, quality: 0, enabled: true }] })));
      const out = calculateBuild(build).defence;
      expect(out.spirit).toBe(1100);
      expect(out.spiritReserved).toBe(363 + 66 + 51);
      expect(out.spiritUnreserved).toBe(620);
      expect(out.spiritReservations).toEqual(expect.arrayContaining([
        expect.objectContaining({ groupId: 'mages', baseFlat: 39, count: 11, reserved: 363 }),
        expect.objectContaining({ groupId: 'more-mages', count: 2, reserved: 66 }),
        expect.objectContaining({ groupId: 'warriors', count: 5, freeCount: 2, reserved: 51 }),
      ]));
      expect(out.spiritReservations!.reduce((sum, entry) => sum + entry.reserved, 0)).toBe(out.spiritReserved);
    });

    it('applies gem quality efficiency and support multipliers while keeping over-reserved per-skill costs unclamped', () => {
      const build = spiritMechanismBuild();
      build.skills.push({ id: 'ghost', label: 'Ghost Dance', enabled: true,
        gems: [{ instanceId: 'ghost', gemId: 'poe2_ghostdance', level: 20, quality: 20, enabled: true }] });
      expect(calculateBuild(build).defence.spiritReserved).toBe(25);
      build.skills[1]!.gems.push({ instanceId: 'dialla', gemId: 'poe2_diallasdesiresupport', level: 1, quality: 0, enabled: true });
      // Dialla adds 5 quality and has a native 0.9 reservation multiplier.
      expect(calculateBuild(build).defence.spiritReserved).toBe(22);
      build.skills.push({ id: 'trinity', label: 'Trinity', enabled: true,
        gems: [{ instanceId: 'trinity', gemId: 'poe2_trinity', level: 20, quality: 0, enabled: true }] });
      const out = calculateBuild(build).defence;
      expect(out.spiritReserved).toBe(100);
      expect(out.spiritUnreserved).toBe(-22);
      expect(out.spiritReservations).toEqual(expect.arrayContaining([
        expect.objectContaining({ groupId: 'ghost', reserved: 22 }),
        expect.objectContaining({ groupId: 'trinity', reserved: 100 }),
      ]));
      expect(out.spiritReservations!.reduce((sum, entry) => sum + entry.reserved, 0))
        .toBe(out.spirit - out.spiritUnreserved);
    });

    it('reports inactive and unequipped item-granted Sceptre skills and native free reservation', () => {
      const build = spiritMechanismBuild();
      const sceptre: Item = { id: 'sceptre', name: 'Synthetic Sceptre', baseName: 'Shrine Sceptre', rarity: 'RARE', slotType: 'Weapon 1',
        quality: 0, implicits: [], explicits: [] };
      build.items = { sceptre }; build.equipped = { 'Weapon 1 Swap': 'sceptre' };
      build.skills.push({ id: 'purity', label: 'Purity of Fire', enabled: true, slot: 'Weapon 1 Swap', source: 'Item:sceptre',
        gems: [{ instanceId: 'purity', gemId: 'poe2_purityoffire', fromItem: true, level: 20, quality: 0, enabled: true },
          { instanceId: 'vitality', gemId: 'poe2_vitalitysupporttwo', level: 1, quality: 0, enabled: true }] });
      expect(calculateBuild(build).defence.spiritReservations).toEqual(expect.arrayContaining([
        expect.objectContaining({ groupId: 'purity', reserved: 0, activeInWeaponSet: false, inactiveReason: 'inactive_weapon_set' }),
      ]));
      build.skills[1]!.slot = 'Weapon 1';
      expect(calculateBuild(build).defence.spiritReservations![0]).toMatchObject({ reserved: 0, inactiveReason: 'weapon_requirement' });
      build.equipped = { 'Weapon 1': 'sceptre' };
      expect(calculateBuild(build).defence.spiritReservations![0]).toMatchObject({ reserved: 0, inactiveReason: 'no_reservation' });
    });

    it('counts Blasphemy curses once and converts Spirit to Life once with Atziri\'s Communion', () => {
      const build = spiritMechanismBuild();
      build.skills.push({ id: 'blasphemy', label: 'Blasphemy', enabled: true,
        gems: ['poe2_blasphemy', 'poe2_temporalchains', 'poe2_enfeeble', 'poe2_claritysupport', 'poe2_atziriscommunionsupport']
          .map(gemId => ({ instanceId: gemId, gemId, level: 20, quality: gemId === 'poe2_blasphemy' ? 20 : 0, enabled: true })) });
      const out = calculateBuild(build).defence;
      expect(out.spiritReserved).toBe(0);
      expect(out.spiritUnreserved).toBe(100);
      expect(out.spiritReservations![0]).toMatchObject({ groupId: 'blasphemy', baseFlat: 130, reserved: 0, inactiveReason: 'converted_to_life' });
      expect(out.lifeUnreserved).toBe(out.life - Math.ceil(out.life * 0.78));
    });

    it('reserves companion percentages once for the pool and Ancestral Bond Spirit per totem', () => {
      const build = spiritMechanismBuild();
      build.skills.push({ id: 'companion', label: 'Companion', enabled: true,
        gems: [{ instanceId: 'companion', gemId: 'poe2_summonbeast', level: 20, quality: 0, enabled: true,
          skillMinion: 'Metadata/Monsters/Quadrilla/Quadrilla' }] });
      build.skills.push({ id: 'totem', label: 'Dark Effigy', enabled: true,
        gems: [{ instanceId: 'totem', gemId: 'poe2_darkeffigy', level: 20, quality: 0, enabled: true, count: 2 }] });
      const db = new ModDB();
      db.addMod({ name: 'AncestralBond', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: 'Synthetic Keystone' });
      db.addMod({ name: 'TotemSpiritReservation', type: 'BASE', value: 75, flags: 0, keywordFlags: 0, source: 'Synthetic Keystone' });
      const result = evaluateSpiritReservations(build, db, 500);
      expect(result.total).toBe(150 + 212);
      expect(result.entries).toEqual(expect.arrayContaining([
        expect.objectContaining({ groupId: 'companion', basePercent: 42.3, reserved: 212 }),
        expect.objectContaining({ groupId: 'totem', baseFlat: 75, count: 2, reserved: 150 }),
      ]));
      db.addMods([
        { name: 'SpiritReserved', type: 'INC', value: 20, flags: 0, keywordFlags: 0, source: 'Synthetic Reservation' },
        { name: 'Reserved', type: 'MORE', value: -10, flags: 0, keywordFlags: 0, source: 'Synthetic Reservation' },
        { name: 'ReservationEfficiency', type: 'INC', value: 18, flags: 0, keywordFlags: 0, source: 'Synthetic Reservation' },
        { name: 'ReservationEfficiency', type: 'MORE', value: 30, flags: 0, keywordFlags: 0, source: 'Synthetic Reservation' },
      ]);
      // Base 42.3% * 1.2 * 0.9 / (1.18 * 1.3) = 29.781% -> ceil(148.91) = 149; totems = 106 -> total 255
      expect(evaluateSpiritReservations(build, db, 500).total).toBe(255);
    });

    it('rebuilds local Sceptre Spirit from modifiers instead of stale headers and ignores weapon quality', () => {
      const build = spiritMechanismBuild();
      const sceptre: Item = { id: 'sceptre', name: 'Synthetic Sceptre', baseName: 'Stoic Sceptre', rarity: 'RARE', slotType: 'Weapon 1',
        quality: 20, localStatsPrecomputed: false, implicits: ['+176 to Spirit', '25% increased Spirit'], explicits: ['22% increased Spirit'],
        rawText: 'Rarity: RARE\nSynthetic Sceptre\nStoic Sceptre\nSpirit: 176\nQuality: 20\nImplicits: 1\n25% increased Spirit\n22% increased Spirit' };
      build.items = { sceptre }; build.equipped = { 'Weapon 1': 'sceptre' };
      expect(calculateBuild(build).defence.spirit).toBe(247);
      sceptre.quality = 0;
      expect(calculateBuild(build).defence.spirit).toBe(247);
    });

    it.each([1, 2, 3] as const)('keeps Spear attacks and Sceptre grants isolated in weapon set %i', set => {
      const build = spiritMechanismBuild('poe2_lightningspear');
      build.tree.treeVersion = '1_0';
      build.activeWeaponSet = set;
      const { main, off } = getWeaponSlotsForSet(set);
      const spear = makeWeapon({ id: 'spear', baseName: 'Akoyan Spear', quality: 0, weaponStats: {
        weaponType: 'Spear', twoHanded: false, physicalMin: 100, physicalMax: 200, attacksPerSecond: 1.5, critChance: 6,
      } });
      const sceptre: Item = { id: 'sceptre', name: 'Synthetic Sceptre', baseName: 'Shrine Sceptre', rarity: 'RARE',
        slotType: 'Weapon 1', quality: 20, implicits: ['Grants Skill: Level 10 Purity of Fire'],
        explicits: ['+20 to Spirit', '50% increased Spirit'] };
      build.items = { spear, sceptre };
      build.equipped = { [main]: spear.id };
      const baseline = calculateBuild(build);
      expect(baseline.offence.hitDps).toBeGreaterThan(0);
      build.equipped[off] = sceptre.id;
      expect(discoverGrantedSkills(build)).toContainEqual(expect.objectContaining({
        slot: off, skillNameRaw: 'Purity of Fire', level: 10, weaponSets: [set],
      }));
      const rare = calculateBuild(build);
      expect(rare.defence.spirit).toBe(baseline.defence.spirit + 180);
      expect(rare.defence.fireResist).toBe(baseline.defence.fireResist + 39);
      expect(rare.offence.hitDps).toBeCloseTo(baseline.offence.hitDps, 6);
      expect(rare.offence.speed).toBe(baseline.offence.speed);
      // Pre-catalogue imports sometimes carried a synthetic Mace attack panel.
      sceptre.weaponStats = { ...spear.weaponStats!, weaponType: 'Mace', attacksPerSecond: 0.5 };
      expect(calculateBuild(build).offence.hitDps).toBeCloseTo(baseline.offence.hitDps, 6);
      build.skills.push({ id: 'purity', slot: off, source: 'Item:sceptre', label: 'Purity', enabled: false,
        gems: [{ instanceId: 'purity', gemId: 'poe2_purityoffire', level: 10, quality: 0, enabled: true, fromItem: true }] });
      expect(calculateBuild(build).defence.fireResist).toBe(baseline.defence.fireResist);
      build.skills.pop();
      build.items.sceptre = { ...sceptre, weaponStats: undefined, name: 'Sacred Flame', rarity: 'UNIQUE',
        explicits: ['50% reduced Spirit', 'Gain 50% of Damage as Extra Fire Damage',
          'Enemies in your Presence Resist Elemental Damage based on their Lowest Resistance'] };
      const sacred = calculateBuild(build);
      expect(sacred.defence.spirit).toBe(baseline.defence.spirit + 50);
      expect(sacred.offence.speed).toBe(baseline.offence.speed);
      expect(sacred.offence.damageByType.Fire.average).toBeGreaterThan(baseline.offence.damageByType.Fire.average);
      expect(runCalcSetup(build).db.flag('EnemyResistLowestElement')).toBe(true);
      build.activeWeaponSet = set === 1 ? 2 : 1;
      // Keep Lightning Spear usable so automatic weapon selection stays on the new set.
      build.equipped[getWeaponSlotsForSet(build.activeWeaponSet).main] = spear.id;
      expect(discoverGrantedSkills(build).some(g => g.slot === off)).toBe(false);
      const inactive = calculateBuild(build);
      expect(inactive.defence.spirit).toBe(baseline.defence.spirit);
      expect(inactive.defence.fireResist).toBe(baseline.defence.fireResist);
    });

    it('excludes an illegal off-hand Sceptre and its item-granted skill behind a two-handed weapon', () => {
      const build = spiritMechanismBuild();
      const staff = makeWeapon({ id: 'staff', baseName: 'Long Quarterstaff', weaponStats: {
        weaponType: 'Quarterstaff', twoHanded: true, physicalMin: 10, physicalMax: 20, attacksPerSecond: 1, critChance: 0,
      } });
      const sceptre: Item = { id: 'sceptre', name: 'Synthetic Sceptre', baseName: 'Shrine Sceptre', rarity: 'RARE', slotType: 'Weapon 2',
        quality: 0, implicits: ['+100 to Spirit'], explicits: [] };
      build.items = { staff, sceptre }; build.equipped = { 'Weapon 1': 'staff', 'Weapon 2': 'sceptre' };
      build.skills.push({ id: 'purity', label: 'Purity', enabled: true, slot: 'Weapon 2', source: 'Item:sceptre',
        gems: [{ instanceId: 'purity', gemId: 'poe2_purityoffire', fromItem: true, level: 20, quality: 0, enabled: true }] });
      const out = calculateBuild(build).defence;
      expect(out.spirit).toBe(100);
      expect(out.spiritReservations![0]).toMatchObject({ groupId: 'purity', reserved: 0, inactiveReason: 'weapon_requirement' });
    });

    it('Lord of the Wilds admits a rare off-hand Sceptre with a Talisman and keeps the unique restriction', () => {
      const build = spiritMechanismBuild();
      const lord = Object.values(getTreeForGame('poe2', '0_5').nodes).find(node => node.name.en === 'Lord of the Wilds')!;
      build.tree.allocatedNodeIds = [lord.id];
      const talisman = makeWeapon({ id: 'talisman', baseName: 'Lumbering Talisman', weaponStats: {
        weaponType: 'Talisman', twoHanded: true, physicalMin: 10, physicalMax: 20, attacksPerSecond: 1, critChance: 0,
      } });
      const sceptre: Item = { id: 'sceptre', name: 'Synthetic Sceptre', baseName: 'Shrine Sceptre', rarity: 'RARE', slotType: 'Weapon 2',
        quality: 0, implicits: ['+200 to Spirit'], explicits: [] };
      build.items = { talisman, sceptre }; build.equipped = { 'Weapon 1': 'talisman', 'Weapon 2': 'sceptre' };
      expect(calculateBuild(build).defence.spirit).toBe(150);
      build.items.sceptre = { ...sceptre, rarity: 'UNIQUE' };
      expect(calculateBuild(build).defence.spirit).toBe(50);
    });

    it('Invoker Spirit uses body local defences and excludes Spirit from equipment', () => {
      const build = spiritMechanismBuild();
      const lead = Object.values(getTreeForGame('poe2', '0_5').nodes).find(node => node.name.en === 'Lead me through Grace...')!;
      build.tree.allocatedNodeIds = [lead.id];
      const body: Item = { id: 'body', name: 'Synthetic Body Armour', baseName: 'Test Armour', rarity: 'RARE', slotType: 'Body Armour',
        quality: 0, localStatsPrecomputed: false, armourStats: { evasion: 2000, energyShield: 400 }, implicits: [], explicits: ['+100 to Spirit'] };
      build.items = { body }; build.equipped = { 'Body Armour': 'body' };
      expect(calculateBuild(build).defence.spirit).toBe(250);
      body.quality = 20;
      expect(calculateBuild(build).defence.spirit).toBe(280);
    });

    it('PoE 2 Trinity keeps raw resonance distinct from stacks and its quality speed threshold', () => {
      const build = spiritMechanismBuild();
      const baseline = calculateBuild(build);
      build.skills.push({ id: 'buff', label: 'Buff', enabled: true, gems: [{ instanceId: 'buff', gemId: 'poe2_trinity', level: 20, quality: 20, enabled: true }] });
      for (const [raw, more, speed] of [[0, 1, 1], [10, 1, 1], [255, 1.48, 1.15], [300, 1.6, 1.15]] as const) {
        build.config.rawInputs = { configResonanceCount: raw };
        const result = calculateBuild(build);
        expect(result.offence.averageHit / baseline.offence.averageHit).toBeCloseTo(more, 3);
        expect(result.offence.speed).toBeCloseTo(speed / 0.7, 2);
      }
      build.config.rawInputs = {};
      expect(calculateBuild(build).offence.averageHit).toBeCloseTo(baseline.offence.averageHit, 3);
    });

    it('PoE 2 Elemental Conflux applies average, Lightning and Fire selections to pure Lightning Spark', () => {
      const build = spiritMechanismBuild();
      const baseline = calculateBuild(build);
      build.skills.push({ id: 'buff', label: 'Buff', enabled: true, gems: [{ instanceId: 'buff', gemId: 'poe2_elementalconflux', level: 20, quality: 20, enabled: true }] });
      for (const [element, multiplier] of [[1, 1.23], [2, 1.69], [4, 1]] as const) {
        build.config.rawInputs = { elementalConfluxElement: element };
        expect(calculateBuild(build).offence.averageHit / baseline.offence.averageHit).toBeCloseTo(multiplier, 3);
      }
    });

    it('PoE 2 raw defensive buff stacks override XML gem count one', () => {
      const build = spiritMechanismBuild();
      const armour: Item = { id: 'armour', name: 'Synthetic Armour', baseName: 'Test Armour', rarity: 'RARE', slotType: 'Body Armour',
        quality: 0, armourStats: { armour: 1000, evasion: 1000 }, implicits: [], explicits: [] };
      const staff = makeWeapon({ id: 'staff', baseName: 'Long Quarterstaff', weaponStats: {
        weaponType: 'Quarterstaff', twoHanded: true, physicalMin: 10, physicalMax: 20, attacksPerSecond: 1, critChance: 0,
      } });
      build.items = { armour, staff }; build.equipped = { 'Body Armour': 'armour', 'Weapon 1': 'staff' };
      build.skills.push(...['poe2_winddancer', 'poe2_scavengedplating'].map((gemId) => ({ id: gemId, label: gemId, enabled: true,
        gems: [{ instanceId: gemId, gemId, level: 20, quality: 0, enabled: true, count: 1 }] })));
      build.config.rawInputs = { windDancerStacks: 0, scavengedPlatingStacks: 0 };
      const baseline = calculateBuild(build);
      build.config.rawInputs = { windDancerStacks: 3, scavengedPlatingStacks: 5 };
      const stacked = calculateBuild(build);
      expect(stacked.defence.evasion / baseline.defence.evasion).toBeCloseTo(1.3, 3);
      expect(stacked.defence.armour / baseline.defence.armour).toBeCloseTo(1.2, 3);
    });

    it('PoE 2 persistent runtime preserves raw resonance and prefers configured stacks to gem count', () => {
      const db = new ModDB();
      db.setMultiplier('ResonanceCount', 8);
      db.setStat('HasExplicitRawResonance', 1);
      db.setStat('RawResonanceCount', 255);
      db.setMultiplier('WindDancerStage', 3);
      db.setMultiplier('ScavengedPlatingStack', 5);
      const skills = ['poe2_trinity', 'poe2_winddancer', 'poe2_scavengedplating'].map((gemId) => ({
        id: gemId, label: gemId, enabled: true,
        gems: [{ instanceId: gemId, gemId, level: 20, quality: 20, enabled: true, count: 1 }],
      }));
      evaluatePersistentBuffAndStanceSkills(skills, 1, 'poe2', db, new ModDB(), (id) => getGemById('poe2', id));
      expect(db.more('ElementalDamage')).toBeCloseTo(1.48, 5);
      expect(db.sum('INC', 'Speed')).toBe(15);
      expect(db.more('Evasion')).toBeCloseTo(1.3, 5);
      expect(db.more('Armour')).toBeCloseTo(1.3, 5);
    });

    it('PoE 2 Falling Thunder charge consumption affects only projectiles and scales at Q0 and Q20', () => {
      const build = spiritMechanismBuild('poe2_fallingthunder');
      const staff = makeWeapon({ id: 'staff', baseName: 'Long Quarterstaff', quality: 0,
        weaponStats: { weaponType: 'Quarterstaff', twoHanded: true, physicalMin: 100, physicalMax: 100, attacksPerSecond: 1, critChance: 0 } });
      build.items = { staff }; build.equipped = { 'Weapon 1': 'staff' };
      build.config.customMods = 'Your hits can\'t be Evaded\nNever deal Critical Hits\n+10 to Maximum Power Charges';
      for (const quality of [0, 20]) {
        build.skills[0]!.gems[0]!.quality = quality;
        for (const part of [1, 2]) {
          build.skills[0]!.skillPart = part;
          build.skills[0]!.gems[0]!.statSetIndex = part;
          build.config.usePowerCharges = false; build.config.powerCharges = 0;
          const baseline = calculateBuild(build);
          for (const charges of [1, 5]) {
            build.config.usePowerCharges = true; build.config.powerCharges = charges;
            const charged = calculateBuild(build);
            expect(charged.offence.averageHit / baseline.offence.averageHit).toBeCloseTo(part === 1 ? 1 : 2 * (1 + (50 + quality) * charges / 100), 3);
            build.skills[0]!.gems.push({ instanceId: 'heightened', gemId: 'poe2_heightenedchargessupport', level: 1, quality: 0, enabled: true });
            const heightened = calculateBuild(build);
            expect(heightened.offence.averageHit / baseline.offence.averageHit).toBeCloseTo(part === 1 ? 1 : 2 * (1 + (50 + quality) * charges * 1.25 / 100), 3);
            build.skills[0]!.gems.pop();
          }
        }
      }
    });

    it('PoE 2 Charged Staff scales consumed charge Lightning with enabled linked Heightened Charges', () => {
      const build = spiritMechanismBuild('poe2_icestrike');
      const staff = makeWeapon({ id: 'staff', baseName: 'Long Quarterstaff', quality: 0,
        weaponStats: { weaponType: 'Quarterstaff', twoHanded: true, physicalMin: 100, physicalMax: 100, attacksPerSecond: 1, critChance: 0 } });
      build.items = { staff }; build.equipped = { 'Weapon 1': 'staff' };
      build.config.usePowerCharges = true; build.config.powerCharges = 3;
      build.skills.push({ id: 'buff', label: 'Buff', enabled: true, gems: [{ instanceId: 'buff', gemId: 'poe2_chargedstaff', level: 20, quality: 20, enabled: true }] });
      const baseline = calculateBuild(build);
      const baselineDb = runCalcSetup(build).db;
      const support = { instanceId: 'heightened', gemId: 'poe2_heightenedchargessupport', level: 1, quality: 0, enabled: false };
      build.skills[1]!.gems.push(support);
      expect(calculateBuild(build).offence.averageHit).toBeCloseTo(baseline.offence.averageHit, 3);
      support.enabled = true;
      const heightened = calculateBuild(build);
      const heightenedDb = runCalcSetup(build).db;
      for (const db of [baselineDb, heightenedDb]) {
        db.setCondition('UsePowerCharges', true);
        db.setMultiplier('RemovablePowerCharge', 3);
      }
      for (const stat of ['LightningMin', 'LightningMax', 'ChargedStaffBuffDuration']) {
        const flags = stat === 'ChargedStaffBuffDuration' ? 0 : ModFlag.Attack | ModFlag.Quarterstaff;
        expect(heightenedDb.sum('BASE', stat, flags) / baselineDb.sum('BASE', stat, flags)).toBeCloseTo(1.25, 5);
      }
      build.skills[1]!.enabled = false;
      const unbuffed = calculateBuild(build);
      expect((heightened.offence.averageHit - unbuffed.offence.averageHit) /
        (baseline.offence.averageHit - unbuffed.offence.averageHit)).toBeCloseTo(1.25, 3);
    });

    it('PoE 2 Gemling Legionnaire: Essence of Virtue (Virtuous Barrier) active-gem motes vs support-only Thaumaturgical Infusion', () => {
      const s2 = createSamplePoe2Build();
      const tree2 = getTreeForGame('poe2');
      const eovId = Object.values(tree2.nodes).find((n) => n.name.en === 'Essence of Virtue')?.id;
      const tiId = Object.values(tree2.nodes).find((n) => n.name.en === 'Thaumaturgical Infusion')?.id;
      expect(eovId).toBeDefined();
      expect(tiId).toBeDefined();
      const chest: Item = {
        id: 'gemling_chest',
        name: 'Iron Plate',
        baseName: 'Full Plate',
        rarity: 'RARE',
        slotType: 'Body Armour',
        quality: 0,
        armourStats: { armour: 500 },
        implicits: [],
        explicits: ['+100 to maximum Life'],
        localStatsPrecomputed: true,
      };
      const baseGemling: Build = {
        ...s2,
        classId: 'Mercenary',
        ascendancyId: 'Gemling Legionnaire',
        items: { [chest.id]: chest },
        equipped: { 'Body Armour': chest.id },
        tree: { ...s2.tree, allocatedNodeIds: [50986], socketedJewels: {} },
        skills: [
          {
            id: 'sg1',
            label: 'Earthshatter',
            enabled: true,
            gems: [
              { instanceId: 'a1', gemId: 'poe2_earthshatter', level: 20, quality: 0, enabled: true },
              { instanceId: 's1', gemId: 'poe2_brutalitysupport', level: 1, quality: 0, enabled: true },
              { instanceId: 's1b', gemId: 'poe2_brutalitysupport', level: 1, quality: 0, enabled: true },
              { instanceId: 's1c', gemId: 'poe2_brutalitysupport', level: 1, quality: 0, enabled: true },
              { instanceId: 's2', gemId: 'poe2_rapidattackssupport', level: 1, quality: 0, enabled: true },
              { instanceId: 's2b', gemId: 'poe2_rapidattackssupport', level: 1, quality: 0, enabled: true },
              { instanceId: 's2c', gemId: 'poe2_rapidattackssupport', level: 1, quality: 0, enabled: true },
              { instanceId: 's3', gemId: 'poe2_concentratedareasupport', level: 1, quality: 0, enabled: true },
              { instanceId: 's3b', gemId: 'poe2_concentratedareasupport', level: 1, quality: 0, enabled: true },
              { instanceId: 's3c', gemId: 'poe2_concentratedareasupport', level: 1, quality: 0, enabled: true },
            ],
          },
          {
            id: 'sg2',
            label: 'Lightning Arrow',
            enabled: true,
            gems: [{ instanceId: 'a2', gemId: 'poe2_lightningarrow', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg1',
      };
      const withoutAsc = calculateBuild(baseGemling);
      const withEov = calculateBuild({
        ...baseGemling,
        tree: { ...baseGemling.tree, allocatedNodeIds: [50986, eovId!] },
      });
      // Str active Earthshatter (+2 -> 5 Str motes => +10% Life), Dex active Lightning Arrow (+2 -> 5 Dex motes => +25% Armour)
      expect(withEov.defence.life).toBeGreaterThan(withoutAsc.defence.life);
      expect(withEov.defence.armour).toBeGreaterThan(withoutAsc.defence.armour);

      const withTi = calculateBuild({
        ...baseGemling,
        tree: { ...baseGemling.tree, allocatedNodeIds: [50986, tiId!] },
      });
      // Support gems ONLY (3 Red, 3 Green, 3 Blue -> +1% max Fire/Cold/Lightning each, NOT inflated by active gem motes)
      expect(withTi.defence.fireMaxResist).toBe(withoutAsc.defence.fireMaxResist + 1);
      expect(withTi.defence.coldMaxResist).toBe(withoutAsc.defence.coldMaxResist + 1);
      expect(withTi.defence.lightningMaxResist).toBe(withoutAsc.defence.lightningMaxResist + 1);
    });

    it('PoE 2 Weapon Set 2 Unarmed ignores Set 1 Weapon/Shield when Swap slots are empty', () => {
      const s2 = createSamplePoe2Build();
      const shield: Item = {
        id: 'set1_shield',
        name: 'Tower Wall',
        baseName: 'Tower Shield',
        rarity: 'RARE',
        slotType: 'Weapon 2',
        quality: 0,
        armourStats: { armour: 600, blockChance: 25 },
        implicits: [],
        explicits: ['+60 to maximum Life'],
        localStatsPrecomputed: true,
      };
      const base: Build = {
        ...s2,
        items: { [shield.id]: shield },
        equipped: { 'Weapon 2': shield.id },
        tree: { ...s2.tree, allocatedNodeIds: [44683], socketedJewels: {} },
      };
      const noShield = calculateBuild({ ...base, equipped: {}, activeWeaponSet: 1 });
      const set1 = calculateBuild({ ...base, activeWeaponSet: 1 });
      const set2 = calculateBuild({ ...base, activeWeaponSet: 2 });
      expect(set1.defence.armour).toBeGreaterThanOrEqual(600);
      expect(set2.defence.armour).toBe(0);
      expect(set2.defence.life).toBe(noShield.defence.life);
    });

    it('PoE 2 Necromantic Talisman strips Amulet bonuses from player defences', () => {
      const s2 = createSamplePoe2Build();
      const tree2 = getTreeForGame('poe2');
      const ntId = Object.values(tree2.nodes).find((n) => n.name.en === 'Necromantic Talisman')?.id;
      expect(ntId).toBeDefined();
      const amulet: Item = {
        id: 'nt_amulet',
        name: 'Bone Charm',
        baseName: 'Amber Amulet',
        rarity: 'RARE',
        slotType: 'Amulet',
        quality: 0,
        implicits: ['+25 to Strength'],
        explicits: ['+80 to maximum Life', '+35% to Fire Resistance'],
      };
      const base: Build = {
        ...s2,
        items: { [amulet.id]: amulet },
        equipped: { Amulet: amulet.id },
        tree: { ...s2.tree, allocatedNodeIds: [54447,
          ...findShortestPathToNode(tree2, new Set([54447]), ntId!).filter((id) => id !== ntId)], socketedJewels: {} },
      };
      const noAmulet = calculateBuild({ ...base, equipped: {} });
      const withAmulet = calculateBuild(base);
      const withNt = calculateBuild({
        ...base,
        tree: { ...base.tree, allocatedNodeIds: [...base.tree.allocatedNodeIds, ntId!] },
      });
      expect(withAmulet.defence.fireResist).toBe(noAmulet.defence.fireResist + 35);
      expect(withNt.defence.fireResist).toBe(noAmulet.defence.fireResist);
      expect(withNt.defence.life).toBe(noAmulet.defence.life);
    });

    it('PoE 2 Druid Shaman Sacred Flow grants Spirit per empty Charm slot and Smith Coal Stoker converts +10% campaign Fire Res', () => {
      const s2 = createSamplePoe2Build();
      const tree2 = getTreeForGame('poe2');
      const sacredFlowId = Object.values(tree2.nodes).find((n) => n.name.en === 'Sacred Flow')?.id;
      const coalStokerId = Object.values(tree2.nodes).find((n) => n.name.en === 'Coal Stoker')?.id;
      expect(sacredFlowId).toBeDefined();
      expect(coalStokerId).toBeDefined();

      const belt: Item = {
        id: 'druid_belt',
        name: 'Plain Belt',
        baseName: 'Rawhide Belt',
        rarity: 'RARE',
        slotType: 'Belt',
        quality: 0,
        implicits: ['Has 1 Charm Slot'],
        explicits: [],
      };
      const druidBase: Build = {
        ...s2,
        classId: 'Druid',
        ascendancyId: 'Shaman',
        items: { [belt.id]: belt },
        equipped: { Belt: belt.id },
        tree: { ...s2.tree, allocatedNodeIds: [61525], socketedJewels: {} },
      };
      const druidWithout = calculateBuild(druidBase);
      const druidWithSacredFlow = calculateBuild({
        ...druidBase,
        tree: { ...druidBase.tree, allocatedNodeIds: [61525, sacredFlowId!] },
      });
      expect(druidWithSacredFlow.defence.spirit).toBe(druidWithout.defence.spirit + 40);

      const smithBase: Build = {
        ...s2,
        classId: 'Warrior',
        ascendancyId: 'Smith of Kitava',
        items: {},
        equipped: {},
        tree: { ...s2.tree, allocatedNodeIds: [47175], socketedJewels: {} },
      };
      const smithPlain = calculateBuild(smithBase);
      const smithCoal = calculateBuild({
        ...smithBase,
        tree: { ...smithBase.tree, allocatedNodeIds: [47175, coalStokerId!] },
      });
      // Net campaign elemental resists without Coal Stoker remain -50%
      expect(smithPlain.defence.coldResist).toBe(-50);
      // Coal Stoker converts 50% of the +10% campaign Fire Quest reward -> +5% Cold & Lightning
      expect(smithCoal.defence.coldResist).toBe(-45);
      expect(smithCoal.defence.lightningResist).toBe(-45);
    });

    it('PoE 2 Crossbow local Attack Speed scales ReloadTime (Item.lua:2510) and Flameblast defaults to 1 stage without fabricating +750%', () => {
      const s2 = createSamplePoe2Build();
      const baseXbow: Item = {
        id: 'xbow_base',
        name: 'Plain Crossbow',
        baseName: 'Dyad Crossbow',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 0,
        implicits: [],
        explicits: ['100% increased Physical Damage'],
        localStatsPrecomputed: false,
        weaponStats: { weaponType: 'Crossbow', twoHanded: true, physicalMin: 20, physicalMax: 80,
          attacksPerSecond: 1.6, critChance: 5 },
      };
      const fastXbow: Item = {
        ...baseXbow,
        id: 'xbow_fast',
        explicits: ['100% increased Physical Damage', '15% increased Attack Speed'],
      };
      const xbowBuildBase: Build = {
        ...s2,
        classId: 'Mercenary',
        ascendancyId: '',
        tree: { ...s2.tree, allocatedNodeIds: [50986], socketedJewels: {} },
        skills: [
          {
            id: 'sg_rs',
            label: 'Rapid Shot',
            enabled: true,
            gems: [{ instanceId: 'g1', gemId: 'poe2_rapidshot', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_rs',
      };
      const slowOut = calculateBuild({
        ...xbowBuildBase,
        items: { [baseXbow.id]: baseXbow },
        equipped: { 'Weapon 1': baseXbow.id },
      });
      const fastOut = calculateBuild({
        ...xbowBuildBase,
        items: { [fastXbow.id]: fastXbow },
        equipped: { 'Weapon 1': fastXbow.id },
      });
      // Both firing rate AND local reload time scale by 1.15 -> ratio is strictly ~1.15x (not damped by unscaled 1.1s reload)
      expect(fastOut.offence.speed / slowOut.offence.speed).toBeGreaterThan(1.14);

      const fbBase: Build = {
        ...s2,
        classId: 'Sorceress',
        ascendancyId: '',
        items: {},
        equipped: {},
        tree: { ...s2.tree, allocatedNodeIds: [54447], socketedJewels: {} },
        skills: [
          {
            id: 'sg_fb',
            label: 'Flameblast',
            enabled: true,
            gems: [{ instanceId: 'g1', gemId: 'poe2_flameblast', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_fb',
      };
      const fbDefault = calculateBuild(fbBase);
      const fbMaxStages = calculateBuild({
        ...fbBase,
        skills: [
          {
            ...fbBase.skills[0]!,
            stageCount: 10,
          },
        ],
      });
      // Default 1 stage (1.75x) vs 10 stages (8.5x) -> ratio ~4.857x; v0.26.0 removed Flameblast 10s cooldown (channelRelease showAverage => 1.0x)
      expect(fbMaxStages.offence.averageHit / fbDefault.offence.averageHit).toBeCloseTo(8.5 / 1.75, 1);
      expect(fbDefault.offence.totalDps / fbDefault.offence.averageHit).toBeCloseTo(1.0, 2);
    });

    it('PoE 1 Revelry enemy-only Aura Effect isolation, Commander of Darkness single Speed count, Storm Brand default TargetingBrandedEnemy, and Opportunistic gating', () => {
      const s1 = createSamplePoe1Build();
      const basePoe1: Build = {
        ...s1,
        items: {},
        equipped: {},
        tree: { ...s1.tree, allocatedNodeIds: [54447], socketedJewels: {} },
      };
      // 1. Enemy-only aura effect must NOT inflate player Grace Evasion
      const graceBuild: Build = {
        ...basePoe1,
        skills: [
          {
            id: 'sg_arc',
            label: 'Arc',
            enabled: true,
            gems: [{ instanceId: 'g1', gemId: 'poe1_arc', level: 20, quality: 0, enabled: true }],
          },
          {
            id: 'sg_grace',
            label: 'Grace',
            enabled: true,
            gems: [{ instanceId: 'g2', gemId: 'poe1_grace', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_arc',
      };
      const graceBase = calculateBuild(graceBuild);
      const graceWithEnemyAuraEff = calculateBuild(
        withCustomMods(graceBuild, '10% increased Effect of Non-Curse Auras from your Skills on Enemies'),
      );
      expect(graceWithEnemyAuraEff.defence.evasion).toBe(graceBase.defence.evasion);

      // 2. Storm Brand defaults TargetingBrandedEnemy = true (1.8x vs explicit false)
      const brandBuild: Build = {
        ...basePoe1,
        skills: [
          {
            id: 'sg_sb',
            label: 'Storm Brand',
            enabled: true,
            gems: [{ instanceId: 'g1', gemId: 'poe1_stormbrand', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_sb',
      };
      const brandDefault = calculateBuild(brandBuild);
      const brandUntargeted = calculateBuild({
        ...brandBuild,
        config: { ...brandBuild.config, rawInputs: { targetBrandedEnemy: false } },
      });
      expect(brandDefault.offence.averageHit / brandUntargeted.offence.averageHit).toBeCloseTo(1.8, 1);

      // 3. Opportunistic 25% more Damage is gated by AtMostOneNearbyRareOrUniqueEnemy (inactive by default)
      const oppBuild = withCustomMods(
        graceBuild,
        '25% more Damage while there is at most one Rare or Unique Enemy nearby',
      );
      const oppPlain = calculateBuild(oppBuild);
      const oppActive = calculateBuild({
        ...oppBuild,
        config: { ...oppBuild.config, rawInputs: { multiplierNearbyEnemies: 1 } },
      });
      expect(oppPlain.offence.averageHit).toBeCloseTo(graceBase.offence.averageHit, 2);
      expect(oppActive.offence.averageHit / oppPlain.offence.averageHit).toBeCloseTo(1.25, 2);
    });

    it('Wave 7K Batch 1: PoE 2 ProjectileSpeed empty-cfg, Crushes Enemies on Hit (-15% PDR), EmpoweredIncrease gating; PoE 1 Shaper of Storms ShockEffect, ArcaneCloakUsedRecently opt-in, Curse priority, while Leeching & Channelling SkillType', () => {
      // 1. PoE 2 Crushes Enemies on Hit applies -15% enemy PDR (CalcSetup.lua:106)
      const s2 = createSamplePoe2Build();
      const plainMace = makeWeapon({
        id: 'crush_plain',
        name: 'Plain Greatclub',
        baseName: 'Totemic Greatclub',
        weaponStats: { weaponType: 'Mace', twoHanded: true, physicalMin: 161, physicalMax: 219, attacksPerSecond: 1.32, critChance: 5 },
      });
      const crushMace: Item = { ...plainMace, id: 'crush_yes', implicits: ['Crushes Enemies on Hit'] };
      const crushBase: Build = {
        ...s2,
        config: { ...s2.config, enemyArmour: 0, enemyShocked: false, shockValue: 0, rawInputs: {} },
        tree: { ...s2.tree, allocatedNodeIds: [47175], socketedJewels: {} },
        skills: [
          {
            id: 'sg_ms',
            label: 'Mace Strike',
            enabled: true,
            gems: [{ instanceId: 'g1', gemId: 'poe2_earthshatter', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_ms',
      };
      const noCrush = calculateBuild({ ...crushBase, items: { [plainMace.id]: plainMace }, equipped: { 'Weapon 1': plainMace.id } });
      const withCrush = calculateBuild({ ...crushBase, items: { [crushMace.id]: crushMace }, equipped: { 'Weapon 1': crushMace.id } });
      expect(withCrush.offence.averageHit / noCrush.offence.averageHit).toBeCloseTo(1.15, 2);

      // 2. PoE 1 Shaper of Storms ShockMinimum (25%) scales with ShockEffect (e.g. +85% -> 46% Shock)
      const s1 = createSamplePoe1Build();
      const shaperBase: Build = {
        ...s1,
        items: {},
        equipped: {},
        config: { ...s1.config, enemyShocked: false, shockValue: 0, rawInputs: {} },
        tree: { ...s1.tree, allocatedNodeIds: [54447], socketedJewels: {} },
        skills: [
          {
            id: 'sg_arc',
            label: 'Arc',
            enabled: true,
            gems: [{ instanceId: 'g1', gemId: 'poe1_arc', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_arc',
      };
      shaperBase.config = { ...shaperBase.config, enemyShocked: true };
      const shaper25 = calculateBuild(
        withCustomMods(shaperBase, 'Shocks from your Hits always increase Damage taken by at least 25%'),
      );
      const shaperScaled = calculateBuild(
        withCustomMods(
          shaperBase,
          'Shocks from your Hits always increase Damage taken by at least 25%\n85% increased Effect of Lightning Ailments',
        ),
      );
      expect(shaperScaled.offence.averageHit / shaper25.offence.averageHit).toBeCloseTo(1.46 / 1.25, 2);

      // 3. PoE 1 while Leeching & Channelling Skills deal X% increased Damage are properly gated
      const leechModBuild = withCustomMods(
        shaperBase,
        '35% increased Damage while Leeching\n25% increased Damage with Channelling Skills\nChannelling Skills deal 25% increased Damage',
      );
      const plainArc = calculateBuild(shaperBase);
      const gatedArc = calculateBuild({
        ...leechModBuild,
        config: { ...leechModBuild.config, rawInputs: { conditionChannelling: true } },
      });
      // Arc is neither Leeching nor a Channel SkillType -> neither mod applies!
      expect(gatedArc.offence.averageHit).toBeCloseTo(plainArc.offence.averageHit, 1);

      // 4. PoE 1 Curse priority (Data.lua:328-355): socket 4 Enfeeble overrides socket 3 Frostbite when curseLimit = 1
      const curseBase: Build = {
        ...shaperBase,
        skills: [
          {
            id: 'sg_fb',
            label: 'Freezing Pulse',
            enabled: true,
            gems: [{ instanceId: 'g1', gemId: 'poe1_freezingpulse', level: 20, quality: 0, enabled: true }],
          },
          {
            id: 'sg_blasp',
            label: 'Blasphemy',
            slot: 'Boots',
            enabled: true,
            gems: [
              { instanceId: 'b1', gemId: 'poe1_blasphemy', level: 20, quality: 0, enabled: true },
              { instanceId: 'b2', gemId: 'poe1_temporalchains', level: 20, quality: 0, enabled: true },
              { instanceId: 'b3', gemId: 'poe1_frostbite', level: 20, quality: 0, enabled: true },
              { instanceId: 'b4', gemId: 'poe1_enfeeble', level: 20, quality: 0, enabled: true },
            ],
          },
        ],
        mainSkillGroupId: 'sg_fb',
      };
      const noCurseCold = calculateBuild({ ...curseBase, skills: [curseBase.skills[0]!] });
      const enfeebleWins = calculateBuild(curseBase);
      expect(enfeebleWins.offence.averageHit).toBeCloseTo(noCurseCold.offence.averageHit, 1);

      // 5. PoE 1 ShockMaxEffect (+10% Overshock) raises Shaper of Storms cap above 50% (e.g. 25% * 2.4 = 60%)
      const shaperCap60 = calculateBuild(
        withCustomMods(
          shaperBase,
          'Shocks from your Hits always increase Damage taken by at least 25%\n140% increased Effect of Lightning Ailments\n+10% to Maximum Effect of Shock',
        ),
      );
      expect(shaperCap60.offence.averageHit / shaper25.offence.averageHit).toBeCloseTo(1.6 / 1.25, 2);

      // 6. PoE 2 class-switchable starting passive nodes (`isSwitchable` options): Druid gets Spell+Attack Damage on node 17584 while Warrior gets Attack Area
      const switchTree = getTreeForGame('poe2', '0_5');
      const connectedSwitchPath = (root: number) => {
        const path = findShortestPathToNode(switchTree, new Set([root]), 17584).filter((id) => id !== 17584);
        return { ...s2.tree, treeVersion: '0_5', allocatedNodeIds: [root, ...path],
          weaponSet1NodeIds: [], weaponSet2NodeIds: [], socketedJewels: {},
          // Keep the path valid while isolating the target node's modifiers.
          nodeOverrides: Object.fromEntries(path.map((id) => [id, { stats: [] }])) };
      };
      const druidSwitchTree = connectedSwitchPath(61525);
      const warriorSwitchTree = connectedSwitchPath(47175);
      const druidSwitchBase: Build = {
        ...s2,
        classId: 'Druid',
        ascendancyId: 'Oracle',
        items: {},
        equipped: {},
        config: { ...s2.config, customMods: '', enemyShocked: false, shockValue: 0, rawInputs: {} },
        tree: druidSwitchTree,
        skills: [
          {
            id: 'sg_fb',
            label: 'Frostbolt',
            enabled: true,
            gems: [{ instanceId: 'g1', gemId: 'poe2_frostbolt', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_fb',
      };
      const druidWithout17584 = calculateBuild(druidSwitchBase);
      const druidWith17584 = calculateBuild({
        ...druidSwitchBase,
        tree: { ...druidSwitchTree, allocatedNodeIds: [...druidSwitchTree.allocatedNodeIds, 17584] },
      });
      const warriorWith17584 = calculateBuild({
        ...druidSwitchBase,
        classId: 'Warrior',
        ascendancyId: 'Titan',
        tree: { ...warriorSwitchTree, allocatedNodeIds: [...warriorSwitchTree.allocatedNodeIds, 17584] },
      });
      const warriorWithout17584 = calculateBuild({
        ...druidSwitchBase,
        classId: 'Warrior',
        ascendancyId: 'Titan',
        tree: warriorSwitchTree,
      });
      // Druid node 17584 switches to "8% increased Spell Damage" -> Frostbolt hit increases by 8%
      expect(druidWith17584.offence.averageHit / druidWithout17584.offence.averageHit).toBeCloseTo(1.08, 2);
      // Warrior node 17584 remains "6% increased Area of Effect for Attacks" -> Frostbolt hit unchanged
      expect(warriorWith17584.offence.averageHit).toBeCloseTo(warriorWithout17584.offence.averageHit, 1);
    });

    it('gates PoE 1 Critical Strike terminology in PoE 2 while preserving PoE 2 Critical Hit Chance', () => {
      expect(parseModLine('25% increased Critical Hit Chance', 'Jewel', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'CritChance', type: 'INC', value: 25 }),
      ]);
      expect(parseModLine('25% increased Critical Hit Chance for Spells', 'Jewel', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'CritChance', type: 'INC', value: 25, flags: ModFlag.Spell }),
      ]);
      expect(parseModLine('25% increased Critical Strike Chance', 'Jewel', { game: 'poe2' })).toEqual([]);
      expect(parseModLine('+25% to Global Critical Strike Multiplier', 'Jewel', { game: 'poe2' })).toEqual([]);
      // PoE 1 retains full Critical Strike parsing
      expect(parseModLine('25% increased Critical Strike Chance', 'Jewel', { game: 'poe1' })).toEqual([
        expect.objectContaining({ name: 'CritChance', type: 'INC', value: 25 }),
      ]);
      expect(parseModLine('+25% to Global Critical Strike Multiplier', 'Jewel', { game: 'poe1' })).toEqual([
        expect.objectContaining({ name: 'CritMultiplier', type: 'BASE', value: 25 }),
      ]);
    });

    it('separates ModFlag.WeaponMelee from ModFlag.Melee so melee-weapon projectile skills ignore melee-only mods', () => {
      const parsed = parseModLine('24% increased Physical Damage with Two Handed Melee Weapons', 'Tree', { game: 'poe1' });
      expect(parsed).toEqual([
        expect.objectContaining({
          name: 'PhysicalDamage',
          type: 'INC',
          value: 24,
          flags: ModFlag.Hit | ModFlag.Weapon2H | ModFlag.WeaponMelee,
        }),
      ]);
      expect((parsed[0]!.flags & ModFlag.Melee) === 0).toBe(true);
    });

    it('resolves PoE 2 Conversion before Gain-as-Extra and honors conditionUsingFlask', () => {
      const s2 = createSamplePoe2Build();
      const baseSpell: Build = {
        ...s2,
        tree: { ...s2.tree, treeVersion: '0_5', allocatedNodeIds: [54447], weaponSet1NodeIds: [], weaponSet2NodeIds: [], socketedJewels: {} },
        skills: [
          {
            id: 'sg_fb',
            label: 'Frostbolt',
            enabled: true,
            gems: [{ instanceId: 'g1', gemId: 'poe2_frostbolt', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_fb',
        config: {
          ...s2.config,
          customMods: '100% of Cold Damage Converted to Fire Damage\nGain 50% of Cold Damage as Extra Lightning Damage',
          rawInputs: {},
        },
      };
      // In PoE 2, 100% Cold->Fire conversion leaves 0 Cold before ColdDamageGainAsLightning runs -> 0 Lightning gained
      const convOut = calculateBuild(baseSpell);
      expect(convOut.offence.damageByType.Fire.average).toBeGreaterThan(0);
      expect(convOut.offence.damageByType.Lightning.average).toBe(0);

      // Explicit conditionUsingFlask activates "during any Flask Effect" modifiers
      const flaskBase: Build = {
        ...baseSpell,
        config: {
          ...s2.config,
          customMods: '50% increased Spell Damage during any Flask Effect',
          rawInputs: {},
        },
      };
      const noFlask = calculateBuild(flaskBase);
      const withFlask = calculateBuild({
        ...flaskBase,
        config: { ...flaskBase.config, rawInputs: { conditionUsingFlask: true } },
      });
      expect(withFlask.offence.averageHit).toBeGreaterThan(noFlask.offence.averageHit * 1.1);
    });

    it('sums PoE 2 support gem additional Spirit reservation (e.g. Cannibalism I +15, Clarity I +10, Vitality II +40) only onto compatible persistent buffs', () => {
      const s2 = createSamplePoe2Build();
      const baseBuild: Build = {
        ...s2,
        items: {},
        equipped: {},
        tree: { ...s2.tree, treeVersion: '0_5', allocatedNodeIds: [54447], weaponSet1NodeIds: [], weaponSet2NodeIds: [], socketedJewels: {} },
        skills: [
          {
            id: 'sg_spark',
            label: 'Spark',
            enabled: true,
            gems: [
              { instanceId: 'sp_1', gemId: 'poe2_spark', level: 20, quality: 0, enabled: true },
              // Incompatible persistent support on a non-persistent spell must NOT reserve Spirit
              { instanceId: 'sp_sup', gemId: 'poe2_cannibalismsupport', level: 1, quality: 0, enabled: true },
            ],
          },
          {
            id: 'sg_plating',
            label: 'Scavenged Plating',
            enabled: true,
            gems: [
              { instanceId: 'pl_1', gemId: 'poe2_scavengedplating', level: 18, quality: 0, enabled: true },
              { instanceId: 'pl_s1', gemId: 'poe2_cannibalismsupport', level: 1, quality: 0, enabled: true },
              { instanceId: 'pl_s2', gemId: 'poe2_claritysupport', level: 1, quality: 0, enabled: true },
            ],
          },
          {
            id: 'sg_sceptre_purity',
            label: 'Purity of Fire',
            enabled: true,
            slot: 'Weapon 2',
            gems: [
              { instanceId: 'pf_1', gemId: 'poe2_purityoffire', level: 18, quality: 0, enabled: true, fromItem: true, spiritReservationOverride: 0 },
              { instanceId: 'pf_s1', gemId: 'poe2_vitalitysupporttwo', level: 1, quality: 0, enabled: true },
            ],
          },
        ],
        mainSkillGroupId: 'sg_spark',
      };

      const out = calculateBuild(baseBuild);
      // Purity's native -100% ReservationMultiplier also zeroes linked ExtraSpirit.
      expect(out.defence.spirit).toBe(100);
      expect(out.defence.spiritReserved).toBe(55);
      expect(out.defence.spiritUnreserved).toBe(45);
    });
  });

  describe('Staging P90 Hardening: Ailment Packet Masks, Dot Keywords, Blessing/Skitterbots, Ambidexterity, Sleepless Sentries & Feathered Fletching', () => {
    it('isolates per-packet ailment conversion history and PhysicalDot gem cmods from Ignite', () => {
      const s1 = createSamplePoe1Build();
      const bow: Item = {
        id: 'pkt_bow',
        name: 'Packet Bow',
        baseName: 'Short Bow',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 0,
        implicits: [],
        explicits: ['Adds 100 to 100 Fire Damage'],
        weaponStats: {
          weaponType: 'Bow',
          twoHanded: true,
          physicalMin: 100,
          physicalMax: 100,
          attacksPerSecond: 1.5,
          critChance: 5,
        },
      };
      const mkBuild = (withAwakenedVicProj: boolean, extraMods = ''): Build => ({
        ...s1,
        classId: 'Ranger',
        ascendancyId: 'None',
        items: { [bow.id]: bow },
        equipped: { 'Weapon 1': bow.id },
        tree: { ...s1.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] },
        skills: [
          {
            id: 'sg_ba',
            label: 'Caustic Arrow',
            enabled: true,
            gems: [
              { instanceId: 'ba_1', gemId: 'poe1_causticarrow', level: 20, quality: 0, enabled: true },
              ...(withAwakenedVicProj
                ? [{ instanceId: 'ba_2', gemId: 'poe1_supportawakenedviciousprojectiles', level: 5, quality: 0, enabled: true }]
                : []),
            ],
          },
        ],
        mainSkillGroupId: 'sg_ba',
        config: {
          ...s1.config,
          customMods: `Your Hits can't be Evaded\n30% of Physical Damage Converted to Fire Damage\n100% chance to Ignite\n100% chance to cause Bleeding\n${extraMods}`,
        },
      });

      // Physical Damage INC must scale ONLY the Physical->Fire converted Ignite packet, not the native flat Fire packet.
      const baseIgnite = calculateBuild(mkBuild(false)).offence.igniteDps;
      const physIncIgnite = calculateBuild(mkBuild(false, '100% increased Physical Damage')).offence.igniteDps;
      const fireIncIgnite = calculateBuild(mkBuild(false, '100% increased Fire Damage')).offence.igniteDps;
      expect(physIncIgnite).toBeGreaterThan(baseIgnite);
      expect(physIncIgnite).toBeLessThan(fireIncIgnite);

      // Awakened Vicious Projectiles Physical DoT MORE scales Bleed, never Ignite (while -10% Speed has zero net effect on single-stack Ignite).
      const plain = calculateBuild(mkBuild(false));
      const withVic = calculateBuild(mkBuild(true));
      expect(withVic.offence.bleedDps).toBeGreaterThan(plain.offence.bleedDps * 1.4);
      // Pure flat-Fire Ignite (zero Physical base) receives 0% MORE from Awakened Vicious Projectiles:
      const fireOnlyBow: Item = {
        ...bow,
        id: 'fire_bow',
        explicits: ['Adds 200 to 200 Fire Damage'],
        weaponStats: { ...bow.weaponStats!, physicalMin: 0, physicalMax: 0 },
      };
      const firePlain = calculateBuild({ ...mkBuild(false), items: { [fireOnlyBow.id]: fireOnlyBow }, equipped: { 'Weapon 1': fireOnlyBow.id } });
      const fireVic = calculateBuild({ ...mkBuild(true), items: { [fireOnlyBow.id]: fireOnlyBow }, equipped: { 'Weapon 1': fireOnlyBow.id } });
      expect(fireVic.offence.igniteDps).toBeLessThanOrEqual(firePlain.offence.igniteDps);
    });

    it('applies Channelled Snipe -40% MORE to Ignite, Seasoned Hunter ranged Tinctures, and 3.30 Shaper of Flames without legacy +25% MORE', () => {
      const s1 = createSamplePoe1Build();
      const bow: Item = {
        id: 'warden_bow',
        name: 'Warden Bow',
        baseName: 'Short Bow',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 0,
        implicits: [],
        explicits: ['Adds 200 to 200 Fire Damage'],
        weaponStats: {
          weaponType: 'Bow',
          twoHanded: true,
          physicalMin: 0,
          physicalMax: 0,
          attacksPerSecond: 1.5,
          critChance: 5,
        },
      };
      const tincture: Item = {
        id: 'tinc_1',
        name: 'Rosethorn Tincture',
        baseName: 'Rosethorn Tincture',
        rarity: 'MAGIC',
        slotType: 'Flask 1',
        quality: 20,
        implicits: ['100% increased Critical Strike Chance with Melee Weapons'],
        explicits: ['80% increased Elemental Damage with Melee Weapons'],
      };
      const baseBowBuild: Build = {
        ...s1,
        classId: 'Ranger',
        ascendancyId: 'Warden',
        items: { [bow.id]: bow, [tincture.id]: tincture },
        equipped: { 'Weapon 1': bow.id, 'Flask 1': tincture.id },
        activeFlaskSlots: { 'Flask 1': true },
        tree: { ...s1.tree, treeVersion: '3_30', allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] },
        skills: [
          {
            id: 'sg_snipe',
            label: 'Burning Arrow',
            enabled: true,
            gems: [{ instanceId: 'ba_1', gemId: 'poe1_burningarrow', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_snipe',
        config: { ...s1.config, customMods: "Your Hits can't be Evaded\n100% chance to Ignite" },
      };

      const noRangedTincture = calculateBuild(baseBowBuild);
      const withRangedTincture = calculateBuild({
        ...baseBowBuild,
        tree: { ...baseBowBuild.tree, allocatedNodeIds: [36958] },
      });
      expect(withRangedTincture.offence.averageHit).toBeGreaterThan(noRangedTincture.offence.averageHit * 1.6);

      const withSnipe = calculateBuild({
        ...baseBowBuild,
        skills: [
          {
            ...baseBowBuild.skills[0]!,
            gems: [
              ...baseBowBuild.skills[0]!.gems,
              { instanceId: 'sn_1', gemId: 'poe1_channelledsnipesupport', level: 20, quality: 0, enabled: true },
            ],
          },
        ],
      });
      // 6 Snipe stages (1 + 6 * 0.80 = 5.8x Ailment MORE) * Snipe's generic -40% MORE Damage (0.6x) = 3.48x (not 5.8x!)
      expect(withSnipe.offence.igniteDps / noRangedTincture.offence.igniteDps).toBeCloseTo(5.8 * 0.6, 2);

      // 3.30 Shaper of Flames (node 53123) grants 100% Ignite chance without legacy pre-3.26 +25% MORE Ignite Damage
      registerTreeData(
        hydrateCompactTree(
          JSON.parse(
            fs.readFileSync(path.join(process.cwd(), 'apps/web/public/data/poe1-tree-3_25.json'), 'utf8'),
          ),
        ),
      );
      const elem330 = calculateBuild({
        ...baseBowBuild,
        classId: 'Witch',
        ascendancyId: 'Elementalist',
        tree: { ...baseBowBuild.tree, treeVersion: '3_30', allocatedNodeIds: [53123] },
        config: { ...s1.config, customMods: "Your Hits can't be Evaded" },
      });
      const elem325 = calculateBuild({
        ...baseBowBuild,
        classId: 'Witch',
        ascendancyId: 'Elementalist',
        tree: { ...baseBowBuild.tree, treeVersion: '3_25', allocatedNodeIds: [53123] },
        config: { ...s1.config, customMods: "Your Hits can't be Evaded" },
      });
      expect(elem325.offence.igniteDps / elem330.offence.igniteDps).toBeCloseTo(1.25, 2);
    });

    it("evaluates Guardian's Blessing level/quality curve, Skitterbots non-AuraEffect scaling, Ambidexterity, FullLife & Sleepless Sentries + Wilma", () => {
      const s1 = createSamplePoe1Build();
      const claw1: Item = {
        id: 'mh_claw',
        name: 'MH Claw',
        baseName: 'Imperial Claw',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 0,
        implicits: [],
        explicits: [],
        weaponStats: { weaponType: 'Claw', twoHanded: false, physicalMin: 100, physicalMax: 100, attacksPerSecond: 1.6, critChance: 6 },
      };
      const claw2: Item = { ...claw1, id: 'oh_claw', name: 'OH Claw', slotType: 'Weapon 2' };
      const dwBase: Build = {
        ...s1,
        classId: 'Ranger',
        ascendancyId: 'None',
        items: { [claw1.id]: claw1, [claw2.id]: claw2 },
        equipped: { 'Weapon 1': claw1.id, 'Weapon 2': claw2.id },
        tree: { ...s1.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] },
        skills: [
          {
            id: 'sg_fb',
            label: 'Frost Blades',
            enabled: true,
            gems: [{ instanceId: 'fb_1', gemId: 'poe1_frostblades', level: 20, quality: 0, enabled: true }],
          },
          {
            id: 'sg_haste',
            label: 'Haste',
            enabled: true,
            gems: [
              { instanceId: 'ha_1', gemId: 'poe1_haste', level: 20, quality: 0, enabled: true },
              { instanceId: 'gb_1', gemId: 'poe1_supportguardiansblessing', level: 10, quality: 20, enabled: true },
            ],
          },
        ],
        mainSkillGroupId: 'sg_fb',
        config: { ...s1.config, customMods: "Your Hits can't be Evaded" },
      };

      // Lv.10/Q20 Guardian's Blessing = -3% + 5% = +2% AuraEffect (vs Lv.20/Q20 = +27% + 5% = +32%)
      const outLv10 = calculateBuild(dwBase);
      const outLv20 = calculateBuild({
        ...dwBase,
        skills: [
          dwBase.skills[0]!,
          {
            ...dwBase.skills[1]!,
            gems: [
              dwBase.skills[1]!.gems[0]!,
              { instanceId: 'gb_1', gemId: 'poe1_supportguardiansblessing', level: 20, quality: 20, enabled: true },
            ],
          },
        ],
      });
      expect(outLv20.offence.speed).toBeGreaterThan(outLv10.offence.speed);

      // Ambidexterity (+60% MainHandDamage, +30% OffHandSpeed) scales alternating dual-wield DPS & Speed
      const outAmbi = calculateBuild({
        ...dwBase,
        config: {
          ...dwBase.config,
          customMods:
            "Your Hits can't be Evaded\n60% increased Attack Damage with Main Hand while Dual Wielding\n30% increased Attack Speed with Off Hand while Dual Wielding",
        },
      });
      expect(outAmbi.offence.averageHit).toBeGreaterThan(outLv10.offence.averageHit * 1.2);
      expect(outAmbi.offence.speed).toBeGreaterThan(outLv10.offence.speed * 1.08);

      // FullLife in PoE 1 requires explicit conditionFullLife (or Chaos Inoculation), never implicit unreserved Life
      const outUncheckedFullLife = calculateBuild({
        ...dwBase,
        config: { ...dwBase.config, conditionFullLife: false, customMods: "Your Hits can't be Evaded\n100% increased Attack Damage when on Full Life" },
      });
      const outCheckedFullLife = calculateBuild({
        ...dwBase,
        config: { ...dwBase.config, conditionFullLife: true, customMods: "Your Hits can't be Evaded\n100% increased Attack Damage when on Full Life" },
      });
      expect(outUncheckedFullLife.offence.averageHit).toBeCloseTo(outLv10.offence.averageHit, 1);
      expect(outCheckedFullLife.offence.averageHit).toBeGreaterThan(outUncheckedFullLife.offence.averageHit * 1.5);

      // Summon Skitterbots 10% MORE Mine Damage is NOT inflated by AuraEffect
      const mineBuild = (auraEffMod: string): Build => ({
        ...s1,
        skills: [
          {
            id: 'sg_mine',
            label: 'Fireball Mine',
            enabled: true,
            gems: [
              { instanceId: 'm_1', gemId: 'poe1_fireball', level: 20, quality: 0, enabled: true },
              { instanceId: 'm_2', gemId: 'poe1_supporthighimpactmine', level: 20, quality: 0, enabled: true },
            ],
          },
          {
            id: 'sg_skit',
            label: 'Skitterbots',
            enabled: true,
            gems: [{ instanceId: 'sk_1', gemId: 'poe1_summonskitterbots', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_mine',
        config: { ...s1.config, customMods: auraEffMod },
      });
      expect(calculateBuild(mineBuild('100% increased effect of Non-Curse Auras from your Skills')).offence.averageHit)
        .toBeCloseTo(calculateBuild(mineBuild('')).offence.averageHit, 1);

      // Sleepless Sentries ("You have Onslaught if you've Summoned a Totem Recently") grants Attack + Cast Onslaught to Ballista + Wilma
      const bow: Item = {
        id: 'tot_bow',
        name: 'Totem Bow',
        baseName: 'Short Bow',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 0,
        implicits: [],
        explicits: [],
        weaponStats: { weaponType: 'Bow', twoHanded: true, physicalMin: 50, physicalMax: 50, attacksPerSecond: 1.5, critChance: 5 },
      };
      const ballistaWilma = (extra: string): Build => ({
        ...s1,
        items: { [bow.id]: bow },
        equipped: { 'Weapon 1': bow.id },
        tree: { ...s1.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] },
        skills: [
          {
            id: 'sg_bal',
            label: 'Ballista',
            enabled: true,
            gems: [
              { instanceId: 'b_1', gemId: 'poe1_burningarrow', level: 20, quality: 0, enabled: true },
              { instanceId: 'b_2', gemId: 'poe1_supportballistatotem', level: 20, quality: 0, enabled: true },
            ],
          },
        ],
        mainSkillGroupId: 'sg_bal',
        config: {
          ...s1.config,
          customMods: `Increases and Reductions to Cast Speed apply to Attack Speed\n${extra}`,
        },
      });
      const balPlain = calculateBuild(ballistaWilma(''));
      const balSleepless = calculateBuild(ballistaWilma("You have Onslaught if you've Summoned a Totem Recently"));
      // +20% Attack Speed + +20% Cast Speed via Wilma = +40% INC Speed
      expect(balSleepless.offence.speed / balPlain.offence.speed).toBeCloseTo(1.4, 2);
    });

    it('excludes Arrow Speed from PoE 2 Feathered Fletching and isolates Shock AilmentMagnitude from Poison/Bleed/Ignite keywords', () => {
      const s2 = createSamplePoe2Build();
      const bow: Item = {
        id: 'p2_bow',
        name: 'Ranger Bow',
        baseName: 'Recurve Bow',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 0,
        implicits: [],
        explicits: [],
        weaponStats: { weaponType: 'Bow', twoHanded: true, physicalMin: 100, physicalMax: 100, attacksPerSecond: 1.2, critChance: 5 },
      };
      const mkP2Bow = (extraMods: string): Build => ({
        ...s2,
        classId: 'Ranger',
        ascendancyId: 'None',
        items: { [bow.id]: bow },
        equipped: { 'Weapon 1': bow.id },
        tree: { ...s2.tree, treeVersion: '0_5', allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [], socketedJewels: {} },
        skills: [
          {
            id: 'sg_la',
            label: 'Lightning Arrow',
            enabled: true,
            gems: [{ instanceId: 'la_1', gemId: 'poe2_lightningarrow', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_la',
        config: {
          ...s2.config,
          enemyShocked: true,
          shockValue: 0,
          customMods: `Increases and Reductions to Projectile Speed also apply to Damage with Bows\n${extraMods}`,
        },
      });

      const baseOut = calculateBuild(mkP2Bow(''));
      const projSpeedOut = calculateBuild(mkP2Bow('50% increased Projectile Speed'));
      const arrowSpeedOut = calculateBuild(mkP2Bow('50% increased Arrow Speed'));
      expect(projSpeedOut.offence.averageHit).toBeGreaterThan(baseOut.offence.averageHit * 1.45);
      expect(arrowSpeedOut.offence.averageHit).toBeCloseTo(baseOut.offence.averageHit, 1);

      // Poison/Bleed magnitude must NOT inflate PoE 2 Shock effect
      const poisonMagOut = calculateBuild(mkP2Bow('100% increased Magnitude of Poison you inflict'));
      expect(poisonMagOut.offence.averageHit).toBeCloseTo(baseOut.offence.averageHit, 1);
    });

    it('recomputes Sleek Jacket (滑布外衣) EV/ES and Invoker Lead me through Grace Spirit accurately without precomputed panel stats', () => {
      const s2 = createSamplePoe2Build();
      const canonicalBase = resolveBaseItemName('滑布外衣', 'poe2');
      expect(canonicalBase).toBe('Sleek Jacket');
      const body: Item = {
        id: 'invoker_sleek_jacket',
        name: 'Vengeance Coat',
        baseName: canonicalBase!,
        rarity: 'RARE',
        slotType: 'Body Armour',
        quality: 23,
        implicits: ['54% increased Armour, Evasion and Energy Shield'],
        explicits: [
          '+35 to Evasion Rating',
          '+14 to maximum Energy Shield',
          '148% increased Evasion and Energy Shield',
          '+106 to Evasion Rating',
          '+41 to maximum Energy Shield',
        ],
        localStatsPrecomputed: false,
      };
      const out = calculateBuild({
        ...s2,
        classId: 'Monk',
        ascendancyId: 'Invoker',
        items: { [body.id]: body },
        equipped: { 'Body Armour': body.id },
        tree: { ...s2.tree, treeVersion: '0_5', allocatedNodeIds: [8143], weaponSet1NodeIds: [], weaponSet2NodeIds: [], socketedJewels: {} },
        skills: [],
      });
      // Sleek Jacket base (248 EV / 76 ES in PoE 2 1.0) + local (+141 EV / +55 ES) * (1 + 2.02) * 1.23 = 1445 EV / 487 ES
      // Lead me through Grace...: 100 base + floor(1445/20)=72 + floor(487/8)=60 = 232 Spirit
      expect(out.defence.spirit).toBe(232);
    });

    it('exposes all 16 PoE 1 3.30 Bloodline Secondary Ascendancies, applies Bloodline node stats, and excludes start node from ascendancyPoints', () => {
      const poe1Tree = getTreeForGame('poe1', '3_30');
      const available = getAvailableBloodlinesForTree(poe1Tree);
      expect(available.length).toBe(POE1_BLOODLINE_ASCENDANCIES.length);
      for (const b of available) {
        expect(getAscendancyStartNodeId(poe1Tree, b.id)).toBe(b.startNodeId);
        expect(poe1Tree.nodes[b.startNodeId]?.ascendancyId).toBe(b.id);
      }

      // Allocate Chaos Bloodline (bloodline_trialmaster) start node 17297 + small node 60118 (+8% increased maximum Life)
      const base = createSamplePoe1Build();
      const startId = poe1Tree.classStartNodeIds[base.classId]!;
      const withoutBloodline = calculateBuild({
        ...base,
        tree: { ...base.tree, treeVersion: '3_30', allocatedNodeIds: [startId] },
      });
      const withBloodline = calculateBuild({
        ...base,
        secondaryAscendancyId: 'bloodline_trialmaster',
        tree: {
          ...base.tree,
          treeVersion: '3_30',
          secondaryAscendancyId: 'bloodline_trialmaster',
          allocatedNodeIds: [startId, 17297, 60118],
        },
      });
      expect(withBloodline.defence.life).toBeGreaterThan(withoutBloodline.defence.life);
      // Start node 17297 is free; only node 60118 counts as 1 spent ascendancy point
      expect(withBloodline.ascendancyPoints).toBe(1);
    });

    it('evaluates 3-tier nested PoE 1 Cluster Jewels (Large 32763 -> Medium 6910 -> Small 18436) with {crafted} implicits across XML round-trip', () => {
      const dataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../apps/web/public/data');
      registerClusterNotables(
        JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-clusters.json'), 'utf8')) as CompactClusterNotablesPayload,
      );
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" bandit="None" className="Witch" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1">
    <Spec title="Nested Cluster" treeVersion="3_30" classId="3" ascendClassId="0" nodes="54447,32763,65824,65826,6910,65829,65830,65808,65811,18436,65817,65792,65796">
      <Sockets>
        <Socket nodeId="32763" itemId="1"/>
        <Socket nodeId="6910" itemId="2"/>
        <Socket nodeId="18436" itemId="3"/>
      </Sockets>
    </Spec>
  </Tree>
  <Skills activeSkillSet="1">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" slot="Body Armour" label="Arc">
        <Gem gemId="Metadata/Items/Gems/SkillGemArc" skillId="Arc" nameSpec="Arc" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Storm Large
Large Cluster Jewel
Implicits: 3
{crafted}Adds 8 Passive Skills
{crafted}2 Added Passive Skills are Jewel Sockets
{crafted}Added Small Passive Skills grant: 12% increased Lightning Damage
1 Added Passive Skill is Storm Drinker
1 Added Passive Skill is Prismatic Heart
    </Item>
    <Item id="2">
Rarity: RARE
Focus Medium
Medium Cluster Jewel
Implicits: 3
{crafted}Adds 4 Passive Skills
{crafted}1 Added Passive Skill is a Jewel Socket
{crafted}Added Small Passive Skills grant: 12% increased Trap and Mine Damage
Added Small Passive Skills also grant: +5% to Fire Resistance
1 Added Passive Skill is Guerilla Tactics
    </Item>
    <Item id="3">
Rarity: RARE
Vital Small
Small Cluster Jewel
Implicits: 2
{crafted}Adds 2 Passive Skills
{crafted}Added Small Passive Skills grant: 4% increased maximum Life
1 Added Passive Skill is Fettle
    </Item>
    <ItemSet id="1"/>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
</PathOfBuilding>`;

      const imported = xmlToBuild(xml);
      expect(imported.tree.clusterNodeIds).toContain(18436);
      const outImported = calculateBuild(imported);

      const roundTripped = xmlToBuild(buildToPobXml(imported));
      expect(roundTripped.tree.clusterNodeIds).toContain(18436);
      const outRoundTripped = calculateBuild(roundTripped);

      // Baseline without cluster jewels (only 54447 + 32763)
      const outBare = calculateBuild({
        ...imported,
        tree: { ...imported.tree, allocatedNodeIds: [54447, 32763], clusterNodeIds: [], socketedJewels: {} },
      });

      // Fettle + 4% Life small passive from nested Small Cluster (18436) increases Life;
      // Prismatic Heart (+10% all Ele Res) + Medium +5% Fire Res increases Fire Res;
      // Storm Drinker + Prismatic Heart + Lightning smalls increase Arc DPS.
      expect(outImported.defence.life).toBeGreaterThan(outBare.defence.life + 40);
      expect(outImported.defence.fireResist).toBe(outBare.defence.fireResist + 20);
      expect(outImported.offence.averageHit).toBeGreaterThan(outBare.offence.averageHit * 1.4);

      // Bit-exact round-trip parity
      expect(outRoundTripped.offence.totalDps).toBeCloseTo(outImported.offence.totalDps, 6);
      expect(outRoundTripped.defence.life).toBe(outImported.defence.life);
      expect(outRoundTripped.defence.fireResist).toBe(outImported.defence.fireResist);
    });
  });

  describe('PoE 2 Decree of Loyalty, Sigil of Power 0-4 stages, and Auto-Pick Best DPS Skill', () => {
    it('applies Decree of Loyalty Life->2x Armour conversion, ArmourDefendPct PDR/EHP, and DotCannotBypassES across EN/zh-CN/zh-TW', () => {
      const base = createSamplePoe2Build();
      const chaosRing = {
        id: 'ring_chaos',
        name: 'Chaos Test Ring',
        baseName: 'Amethyst Ring',
        rarity: 'RARE' as const,
        slotType: 'Ring 1' as const,
        quality: 0,
        implicits: [],
        explicits: ['+60% to Chaos Resistance'],
      };
      const baseBody = {
        id: 'body_plain',
        name: 'Plain Ancient Mail',
        baseName: 'Ancient Mail',
        rarity: 'RARE' as const,
        slotType: 'Body Armour' as const,
        quality: 0,
        armourStats: { armour: 600, energyShield: 300 },
        implicits: [],
        explicits: ['+5% to Maximum Chaos Resistance'],
      };
      const makeDecreeBuild = (
        explicits: string[],
        rawInputs?: Record<string, string | number | boolean>,
        zeroEs = false,
      ): Build => {
        const body = {
          ...baseBody,
          id: 'body_decree',
          name: 'Decree of Loyalty',
          rarity: 'UNIQUE' as const,
          armourStats: zeroEs ? { armour: 600, energyShield: 0 } : { armour: 600, energyShield: 300 },
          explicits,
        };
        return {
          ...base,
          items: { ...base.items, [chaosRing.id]: chaosRing, [body.id]: body },
          equipped: {
            'Body Armour': body.id,
            'Ring 1': chaosRing.id,
          },
          config: { ...base.config, rawInputs: rawInputs ?? {} },
        };
      };

      const plainOut = calculateBuild({
        ...base,
        items: { ...base.items, [chaosRing.id]: chaosRing, [baseBody.id]: baseBody },
        equipped: { 'Body Armour': baseBody.id, 'Ring 1': chaosRing.id },
        config: { ...base.config, rawInputs: {} },
      });

      const enOut = calculateBuild(
        makeDecreeBuild([
          '+5% to Maximum Chaos Resistance',
          'Convert 1% of maximum Life to twice as much Armour per 1% Chaos Resistance above 0%',
          'Defend with 200% of Armour while you have Energy Shield',
          'Damage over Time cannot bypass your Energy Shield',
        ]),
      );
      const zhCnOut = calculateBuild(
        makeDecreeBuild([
          '+5% 混沌抗性上限',
          '每有高于 0% 的 1% 混沌抗性上限，将生命上限的 1% 转化为双倍的护甲',
          '具有能量护盾时，以护甲的 200% 防守',
          '持续伤害无法穿透你的能量护盾',
        ]),
      );
      const zhTwOut = calculateBuild(
        makeDecreeBuild([
          '+5% 混沌抗性上限',
          '每有高於 0% 的 1% 混沌抗性上限，將生命上限的 1% 轉化為雙倍的護甲',
          '具有能量護盾時，以護甲的 200% 防禦',
          '持續傷害無法穿透你的能量護盾',
        ]),
      );

      // 60% Chaos Res above 0% -> 60% of Life converted to 2x Armour (120% of base Life added to base Armour)
      expect(enOut.defence.chaosResist).toBe(60);
      expect(enOut.defence.life).toBeLessThan(Math.round(plainOut.defence.life * 0.45));
      expect(enOut.defence.life).toBeGreaterThan(Math.round(plainOut.defence.life * 0.35));
      expect(enOut.defence.armour).toBeGreaterThan(plainOut.defence.armour + 1000);
      expect(enOut.defence.armourDefendPct).toBe(200);
      expect(enOut.defence.dotCannotBypassEs).toBe(true);

      // Trilingual parity: EN === zh-CN === zh-TW bit-for-bit
      expect(zhCnOut.defence.life).toBe(enOut.defence.life);
      expect(zhCnOut.defence.armour).toBe(enOut.defence.armour);
      expect(zhCnOut.defence.physDamageReduction).toBe(enOut.defence.physDamageReduction);
      expect(zhCnOut.defence.armourDefendPct).toBe(200);
      expect(zhCnOut.defence.dotCannotBypassEs).toBe(true);
      expect(zhTwOut.defence.life).toBe(enOut.defence.life);
      expect(zhTwOut.defence.armour).toBe(enOut.defence.armour);
      expect(zhTwOut.defence.physDamageReduction).toBe(enOut.defence.physDamageReduction);

      // ArmourDefendPct (200%) boosts PDR & Max Phys Hit vs explicitly disabling HaveEnergyShield
      const noHaveEsOut = calculateBuild(
        makeDecreeBuild(
          [
            '+5% to Maximum Chaos Resistance',
            'Convert 1% of maximum Life to twice as much Armour per 1% Chaos Resistance above 0%',
            'Defend with 200% of Armour while you have Energy Shield',
            'Damage over Time cannot bypass your Energy Shield',
          ],
          { conditionHaveEnergyShield: false },
        ),
      );
      expect(noHaveEsOut.defence.armour).toBe(enOut.defence.armour);
      expect(noHaveEsOut.defence.armourDefendPct).toBeUndefined();
      expect(enOut.defence.physDamageReduction).toBeGreaterThan(noHaveEsOut.defence.physDamageReduction + 5);
      expect(enOut.defence.maxPhysHitTaken).toBeGreaterThan(noHaveEsOut.defence.maxPhysHitTaken);

      // Zero ES disables ArmourDefendPct while you have Energy Shield
      const zeroEsBuild = makeDecreeBuild(
        [
          '+5% to Maximum Chaos Resistance',
          'Defend with 200% of Armour while you have Energy Shield',
        ],
        {},
        true,
      );
      const zeroEsOut = calculateBuild({
        ...zeroEsBuild,
        tree: { ...zeroEsBuild.tree, allocatedNodeIds: [54447], weaponSet1NodeIds: [], weaponSet2NodeIds: [] },
      });
      expect(zeroEsOut.defence.energyShield).toBe(0);
      expect(zeroEsOut.defence.armourDefendPct).toBeUndefined();

      // PoE 2 Heroic Tragedy (Vorana -> Circular Teaching) must NOT block HaveEnergyShield / ArmourDefendPct
      const voranaJewel = {
        id: 'j_vorana_poe2',
        name: 'Heroic Tragedy',
        baseName: 'Timeless Jewel',
        rarity: 'UNIQUE' as const,
        slotType: 'Any' as const,
        quality: 0,
        implicits: [],
        explicits: [
          'Remembrancing 5839 songworthy deeds by the line of Vorana',
          'Passives in radius are Conquered by the Kalguur',
        ],
      };
      const withVorana = makeDecreeBuild([
        '+5% to Maximum Chaos Resistance',
        'Convert 1% of maximum Life to twice as much Armour per 1% Chaos Resistance above 0%',
        'Defend with 212% of Armour while you have Energy Shield',
        'Damage over Time cannot bypass your Energy Shield',
      ]);
      const voranaOut = calculateBuild({
        ...withVorana,
        items: { ...withVorana.items, [voranaJewel.id]: voranaJewel },
        tree: {
          ...withVorana.tree,
          allocatedNodeIds: [...new Set([...withVorana.tree.allocatedNodeIds, 26196, 11420])],
          socketedJewels: { 26196: voranaJewel.id },
        },
      });
      expect(voranaOut.defence.energyShield).toBeGreaterThan(0);
      expect(voranaOut.defence.armourDefendPct).toBe(212);
    });

    it('supports PoE 2 Sigil of Power stages 0 (disabled), 1 (default), and 4 (max)', () => {
      const base = createSamplePoe2Build();
      const sigilGroup = {
        id: 'sg_sigil',
        label: 'Sigil of Power',
        enabled: true,
        weaponSets: [1, 2] as Array<1 | 2>,
        gems: [{ instanceId: 'g_sigil', gemId: 'poe2_sigilofpower', level: 18, quality: 0, enabled: true }],
      };
      const withSigil = (stages?: number, enabled = true): Build => ({
        ...base,
        skills: [...base.skills, { ...sigilGroup, enabled }],
        config: {
          ...base.config,
          rawInputs: stages === undefined ? {} : { sigilOfPowerStages: stages },
        },
      });

      const disabledOut = calculateBuild(withSigil(undefined, false));
      const stage0Out = calculateBuild(withSigil(0, true));
      const stage1Out = calculateBuild(withSigil(undefined, true));
      const stage4Out = calculateBuild(withSigil(4, true));

      // Stage 0 must match disabling Sigil of Power completely (no 0 || 1 clamping bug)
      expect(stage0Out.offence.totalDps).toBeCloseTo(disabledOut.offence.totalDps, 4);
      expect(stage1Out.offence.totalDps).toBeGreaterThan(stage0Out.offence.totalDps * 1.1);
      expect(stage4Out.offence.totalDps).toBeGreaterThan(stage1Out.offence.totalDps * 1.3);
    });

    it('applies PoE 2 cross-weapon-set Sigil of Power from WS2 Chiming Staff with WS2 spell levels while excluding WS2 spirit auras', () => {
      const base = createSamplePoe2Build();
      const ws1Wand = {
        id: 'ws1_wand',
        name: 'WS1 Fire Wand',
        baseName: 'Siphoning Wand',
        rarity: 'RARE' as const,
        slotType: 'Weapon 1' as const,
        quality: 0,
        weaponStats: {
          physicalMin: 8,
          physicalMax: 16,
          critChance: 7,
          attacksPerSecond: 1.2,
          weaponType: 'Wand' as const,
          twoHanded: false,
        },
        implicits: [],
        explicits: ['+2 to Level of all Spell Skills'],
      };
      const ws2ChimingStaff = {
        id: 'ws2_chiming_staff',
        name: 'WS2 Chiming Staff',
        baseName: 'Chiming Staff',
        rarity: 'RARE' as const,
        slotType: 'Weapon 1 Swap' as const,
        quality: 0,
        weaponStats: {
          physicalMin: 12,
          physicalMax: 24,
          critChance: 7,
          attacksPerSecond: 1.1,
          weaponType: 'Staff' as const,
          twoHanded: true,
        },
        implicits: ['Grants Skill: Level 18 Sigil of Power'],
        explicits: ['+6 to Level of all Spell Skills'],
      };
      const flameblastGroup = {
        id: 'sg_ws1_flameblast',
        label: 'Flameblast',
        enabled: true,
        weaponSets: [1] as Array<1 | 2>,
        gems: [{ instanceId: 'g_flameblast', gemId: 'poe2_flameblast', level: 20, quality: 0, enabled: true }],
      };
      const ws2SigilGroup = {
        id: 'sg_ws2_sigil',
        label: 'Chiming Staff Sigil of Power',
        slot: 'Weapon 1 Swap' as const,
        source: 'Item:ws2_chiming_staff',
        enabled: true,
        weaponSets: [2] as Array<1 | 2>,
        gems: [
          {
            instanceId: 'g_ws2_sigil',
            gemId: 'poe2_sigilofpower',
            fromItem: true,
            level: 18,
            quality: 0,
            enabled: true,
          },
        ],
      };
      const ws2SpiritAuraGroup = {
        id: 'sg_ws2_archmage',
        label: 'WS2 Archmage (Inactive Spirit Aura)',
        enabled: true,
        weaponSets: [2] as Array<1 | 2>,
        gems: [{ instanceId: 'g_ws2_archmage', gemId: 'poe2_archmage', level: 20, quality: 0, enabled: true }],
      };

      const makeVariant = (opts: {
        stages?: number;
        sigilEnabled?: boolean;
        includeWs2SpiritAura?: boolean;
        includeExtraLowerSigil?: boolean;
      }): Build => ({
        ...base,
        activeWeaponSet: 1,
        mainSkillGroupId: flameblastGroup.id,
        items: {
          ...base.items,
          [ws1Wand.id]: ws1Wand,
          [ws2ChimingStaff.id]: ws2ChimingStaff,
        },
        equipped: {
          ...base.equipped,
          'Weapon 1': ws1Wand.id,
          'Weapon 2': undefined,
          'Weapon 1 Swap': ws2ChimingStaff.id,
          'Weapon 2 Swap': undefined,
        },
        skills: [
          flameblastGroup,
          { ...ws2SigilGroup, enabled: opts.sigilEnabled ?? true },
          ...(opts.includeWs2SpiritAura ? [ws2SpiritAuraGroup] : []),
          ...(opts.includeExtraLowerSigil
            ? [
                {
                  id: 'sg_ws1_low_sigil',
                  label: 'Lower Level Sigil',
                  enabled: true,
                  weaponSets: [1] as Array<1 | 2>,
                  gems: [
                    {
                      instanceId: 'g_ws1_low_sigil',
                      gemId: 'poe2_sigilofpower',
                      level: 10,
                      quality: 0,
                      enabled: true,
                    },
                  ],
                },
              ]
            : []),
        ],
        config: {
          ...base.config,
          rawInputs: opts.stages === undefined ? {} : { sigilOfPowerStages: opts.stages },
        },
      });

      const disabledOut = calculateBuild(makeVariant({ sigilEnabled: false }));
      const stage0Out = calculateBuild(makeVariant({ stages: 0, includeWs2SpiritAura: true }));
      const stage1Out = calculateBuild(makeVariant({ stages: 1, includeWs2SpiritAura: true }));
      const stage4Out = calculateBuild(makeVariant({ stages: 4, includeWs2SpiritAura: true }));
      const stage4WithoutWs2Aura = calculateBuild(makeVariant({ stages: 4, includeWs2SpiritAura: false }));
      const stage4WithDupLowerSigil = calculateBuild(
        makeVariant({ stages: 4, includeWs2SpiritAura: false, includeExtraLowerSigil: true }),
      );

      // Stage 0 matches disabled completely
      expect(stage0Out.offence.totalDps).toBeCloseTo(disabledOut.offence.totalDps, 4);

      // WS2 Chiming Staff has base Lv.18 + WS2 (+6 all Spell Skills) = effLv 24
      // => 10 + floor((24 - 1) / 4) = 15% MORE Spell Damage per stage (NOT WS1 +2 => Lv.20 => 14%).
      expect(stage1Out.offence.averageHit / disabledOut.offence.averageHit).toBeCloseTo(1.15, 2);
      expect(stage4Out.offence.averageHit / disabledOut.offence.averageHit).toBeCloseTo(1.6, 2);
      expect(stage1Out.offence.totalDps / disabledOut.offence.totalDps).toBeGreaterThan(1.145);
      expect(stage4Out.offence.totalDps / disabledOut.offence.totalDps).toBeGreaterThan(1.58);

      // Verify strict weapon-set level isolation: removing WS2 +6 Spell Skills drops Sigil to Lv.18 (14%/stage = 56% at 4 stages),
      // proving WS1's +Spell Skills do NOT leak into WS2's Sigil of Power effective level.
      const ws2NoBonusBuild = makeVariant({ stages: 4, includeWs2SpiritAura: false });
      ws2NoBonusBuild.items[ws2ChimingStaff.id] = { ...ws2ChimingStaff, explicits: [] };
      ws2NoBonusBuild.items[ws1Wand.id] = { ...ws1Wand, explicits: ['+6 to Level of all Spell Skills'] };
      const ws2NoBonusDisabled = makeVariant({ sigilEnabled: false });
      ws2NoBonusDisabled.items[ws2ChimingStaff.id] = { ...ws2ChimingStaff, explicits: [] };
      ws2NoBonusDisabled.items[ws1Wand.id] = { ...ws1Wand, explicits: ['+6 to Level of all Spell Skills'] };
      const ws2NoBonusStage4Out = calculateBuild(ws2NoBonusBuild);
      const ws2NoBonusDisabledOut = calculateBuild(ws2NoBonusDisabled);
      expect(ws2NoBonusStage4Out.offence.averageHit / ws2NoBonusDisabledOut.offence.averageHit).toBeCloseTo(1.56, 2);

      // Inactive WS2 Spirit Aura (Archmage) must NOT reserve spirit or add damage to WS1 Flameblast
      expect(stage4Out.offence.totalDps).toBeCloseTo(stage4WithoutWs2Aura.offence.totalDps, 4);
      expect(stage4Out.defence.spiritReserved).toBe(stage4WithoutWs2Aura.defence.spiritReserved);

      // Duplicate lower-level Sigil of Power must deduplicate to highest effective level (no double-counting)
      expect(stage4WithDupLowerSigil.offence.totalDps).toBeCloseTo(stage4WithoutWs2Aura.offence.totalDps, 4);
    });

    it('strictly isolates PoE 2 socketed +Spell runes across weapon sets for Sigil of Power (4 combinations, bidirectional WS, mixed group & stage=0 aliases)', () => {
      const dataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../apps/web/public/data');
      registerPoe2RunesData(JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-runes.json'), 'utf8')));
      const base = createSamplePoe2Build();
      const wisdomRuneRaw = [
        'Rarity: RARE',
        'Test Staff',
        'Chiming Staff',
        'Sockets: S',
        "Rune: Hedgewitch Assandra's Rune of Wisdom",
        'Implicits: 1',
        'Grants Skill: Level 20 Sigil of Power',
      ].join('\n');
      const makeCasterWeapon = (id: string, slotType: 'Weapon 1' | 'Weapon 1 Swap', baseName: 'Siphoning Wand' | 'Chiming Staff', withWisdomRune: boolean) => ({
        id,
        name: id,
        baseName,
        rarity: 'RARE' as const,
        slotType,
        quality: 0,
        weaponStats: {
          physicalMin: 10,
          physicalMax: 20,
          critChance: 7,
          attacksPerSecond: 1.2,
          weaponType: (baseName === 'Chiming Staff' ? 'Staff' : 'Wand') as 'Staff' | 'Wand',
          twoHanded: baseName === 'Chiming Staff',
        },
        implicits: baseName === 'Chiming Staff' ? ['Grants Skill: Level 20 Sigil of Power'] : [],
        explicits: [],
        ...(withWisdomRune
          ? {
              sockets: 'S',
              runes: ["Hedgewitch Assandra's Rune of Wisdom"],
              rawText:
                baseName === 'Chiming Staff'
                  ? wisdomRuneRaw
                  : [
                      'Rarity: RARE',
                      id,
                      baseName,
                      'Sockets: S',
                      "Rune: Hedgewitch Assandra's Rune of Wisdom",
                      'Implicits: 0',
                    ].join('\n'),
            }
          : {}),
      });

      const runCase = (opts: {
        activeWeaponSet: 1 | 2;
        ws1Rune: boolean;
        ws2Rune: boolean;
        sigilEnabled?: boolean;
        rawInputs?: Record<string, string | number | boolean>;
        mixedInactiveGroup?: boolean;
      }) => {
        const sigilSlot: 'Weapon 1 Swap' | 'Weapon 1' = opts.activeWeaponSet === 1 ? 'Weapon 1 Swap' : 'Weapon 1';
        const sigilWs: 1 | 2 = opts.activeWeaponSet === 1 ? 2 : 1;
        const w1 = makeCasterWeapon(
          'w_set1',
          'Weapon 1',
          sigilSlot === 'Weapon 1' ? 'Chiming Staff' : 'Siphoning Wand',
          opts.ws1Rune,
        );
        const w2 = makeCasterWeapon(
          'w_set2',
          'Weapon 1 Swap',
          sigilSlot === 'Weapon 1 Swap' ? 'Chiming Staff' : 'Siphoning Wand',
          opts.ws2Rune,
        );
        const mainGroup = {
          id: 'sg_main_comet',
          label: 'Comet',
          enabled: true,
          weaponSets: [opts.activeWeaponSet] as Array<1 | 2>,
          gems: [{ instanceId: 'g_comet', gemId: 'poe2_comet', level: 20, quality: 0, enabled: true }],
        };
        const sigilGroup = {
          id: 'sg_cross_sigil',
          label: 'Cross-WS Sigil of Power',
          slot: sigilSlot,
          enabled: opts.sigilEnabled ?? true,
          weaponSets: [sigilWs] as Array<1 | 2>,
          gems: [
            {
              instanceId: 'g_sigil',
              gemId: 'poe2_sigilofpower',
              fromItem: true,
              level: 20,
              quality: 0,
              enabled: true,
            },
            ...(opts.mixedInactiveGroup
              ? [
                  { instanceId: 'g_mix_arch', gemId: 'poe2_archmage', level: 20, quality: 0, enabled: true },
                  { instanceId: 'g_mix_flam', gemId: 'poe2_flammability', level: 20, quality: 0, enabled: true },
                  { instanceId: 'g_mix_fexp', gemId: 'poe2_sup_fire_exposure', level: 1, quality: 0, enabled: true },
                ]
              : []),
          ],
        };
        const b: Build = {
          ...base,
          activeWeaponSet: opts.activeWeaponSet,
          mainSkillGroupId: mainGroup.id,
          items: { ...base.items, [w1.id]: w1, [w2.id]: w2 },
          equipped: {
            ...base.equipped,
            'Weapon 1': w1.id,
            'Weapon 2': undefined,
            'Weapon 1 Swap': w2.id,
            'Weapon 2 Swap': undefined,
          },
          skills: [mainGroup, sigilGroup],
          config: { ...base.config, rawInputs: opts.rawInputs ?? { sigilOfPowerStages: 4 } },
        };
        return calculateBuild(b);
      };

      // Active WS1 casting Comet, inactive WS2 Chiming Staff (base Lv.20 Sigil: 4 stages = 56% MORE; +1 Wisdom Rune -> Lv.21 = 60% MORE)
      const disabledWs1NoRune = runCase({ activeWeaponSet: 1, ws1Rune: false, ws2Rune: false, sigilEnabled: false });
      const disabledWs1WithRune = runCase({ activeWeaponSet: 1, ws1Rune: true, ws2Rune: false, sigilEnabled: false });
      const noneRuneOut = runCase({ activeWeaponSet: 1, ws1Rune: false, ws2Rune: false });
      const ws1OnlyRuneOut = runCase({ activeWeaponSet: 1, ws1Rune: true, ws2Rune: false });
      const ws2OnlyRuneOut = runCase({ activeWeaponSet: 1, ws1Rune: false, ws2Rune: true });
      const bothRunesOut = runCase({ activeWeaponSet: 1, ws1Rune: true, ws2Rune: true });

      // 1) Neither has rune => Lv.20 Sigil => 1.56x
      expect(noneRuneOut.offence.averageHit / disabledWs1NoRune.offence.averageHit).toBeCloseTo(1.56, 2);
      // 2) WS1 ONLY has +1 Spell rune => must NOT leak into WS2 Sigil (stays Lv.20 = 1.56x, NOT 1.60x!)
      expect(ws1OnlyRuneOut.offence.averageHit / disabledWs1WithRune.offence.averageHit).toBeCloseTo(1.56, 2);
      // 3) WS2 ONLY has +1 Spell rune => WS2 Sigil upgrades to Lv.21 => 1.60x!
      expect(ws2OnlyRuneOut.offence.averageHit / disabledWs1NoRune.offence.averageHit).toBeCloseTo(1.6, 2);
      // 4) Both have +1 Spell rune => WS2 Sigil gets WS2's +1 (Lv.21 = 1.60x), Comet gets WS1's +1
      expect(bothRunesOut.offence.averageHit / disabledWs1WithRune.offence.averageHit).toBeCloseTo(1.6, 2);

      // 5) Bidirectional: Active WS2 casting Comet, inactive WS1 Chiming Staff with +1 Wisdom Rune
      const disabledWs2 = runCase({ activeWeaponSet: 2, ws1Rune: false, ws2Rune: true, sigilEnabled: false });
      const ws2ActiveNoWs1Rune = runCase({ activeWeaponSet: 2, ws1Rune: false, ws2Rune: true });
      const ws2ActiveWithWs1Rune = runCase({ activeWeaponSet: 2, ws1Rune: true, ws2Rune: true });
      expect(ws2ActiveNoWs1Rune.offence.averageHit / disabledWs2.offence.averageHit).toBeCloseTo(1.56, 2);
      expect(ws2ActiveWithWs1Rune.offence.averageHit / disabledWs2.offence.averageHit).toBeCloseTo(1.6, 2);

      // 6) Same-group mixed Archmage / Flammability / Fire Exposure inside inactive WS2 Sigil group must NOT leak
      const mixedOut = runCase({ activeWeaponSet: 1, ws1Rune: false, ws2Rune: true, mixedInactiveGroup: true });
      expect(mixedOut.offence.totalDps).toBeCloseTo(ws2OnlyRuneOut.offence.totalDps, 4);
      expect(mixedOut.defence.spiritReserved).toBe(ws2OnlyRuneOut.defence.spiritReserved);

      // 7) Singular `sigilOfPowerStage: 0` and string `'0'` match disabled build across offence + defence
      const singularZero = runCase({ activeWeaponSet: 1, ws1Rune: false, ws2Rune: true, rawInputs: { sigilOfPowerStage: 0 } });
      const stringZero = runCase({ activeWeaponSet: 1, ws1Rune: false, ws2Rune: true, rawInputs: { sigilOfPowerStages: '0' } });
      expect(singularZero.offence).toEqual(disabledWs1NoRune.offence);
      expect(stringZero.offence).toEqual(disabledWs1NoRune.offence);
      expect(singularZero.defence).toEqual(disabledWs1NoRune.defence);
    });

    it('applies Disciple of Varashta Instruments of Power (-50% Focus Effect) identically to active and cross-weapon-set Sigil of Power', () => {
      const dataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../apps/web/public/data');
      registerTreeData(
        hydrateCompactTree(
          JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-tree-0_5.json'), 'utf8')) as CompactTreePayload,
        ),
      );
      registerGemsData(
        'poe2',
        JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-gems.json'), 'utf8')) as CompactGemsPayload,
      );
      const base = createSamplePoe2Build();
      const poe2Tree = getTreeForGame('poe2', base.tree.treeVersion);
      const instrumentsNode = Object.values(poe2Tree.nodes).find(
        (n) => n.name.en === 'Instruments of Power',
      );
      expect(instrumentsNode).toBeDefined();

      const ws1Wand = {
        id: 'iop_ws1_wand',
        name: 'WS1 Wand',
        baseName: 'Siphoning Wand',
        rarity: 'RARE' as const,
        slotType: 'Weapon 1' as const,
        quality: 0,
        weaponStats: {
          physicalMin: 8,
          physicalMax: 16,
          critChance: 7,
          attacksPerSecond: 1.2,
          weaponType: 'Wand' as const,
          twoHanded: false,
        },
        implicits: [],
        explicits: [],
      };
      const ws2Staff = {
        id: 'iop_ws2_staff',
        name: 'WS2 Chiming Staff',
        baseName: 'Chiming Staff',
        rarity: 'RARE' as const,
        slotType: 'Weapon 1 Swap' as const,
        quality: 0,
        weaponStats: {
          physicalMin: 10,
          physicalMax: 20,
          critChance: 7,
          attacksPerSecond: 1.1,
          weaponType: 'Staff' as const,
          twoHanded: true,
        },
        implicits: ['Grants Skill: Level 19 Sigil of Power'],
        explicits: [],
      };
      const ws2Focus = {
        id: 'iop_ws2_focus',
        name: 'WS2 Spell Focus',
        baseName: 'Tonal Focus',
        rarity: 'RARE' as const,
        slotType: 'Weapon 2 Swap' as const,
        quality: 0,
        armourStats: { energyShield: 80 },
        implicits: [],
        explicits: ['+2 to Level of all Spell Skills'],
      };

      const buildForWs = (activeWeaponSet: 1 | 2): Build => ({
        ...base,
        ascendancyId: 'Disciple of Varashta',
        activeWeaponSet,
        tree: {
          ...base.tree,
          allocatedNodeIds: [...new Set([...base.tree.allocatedNodeIds, instrumentsNode!.id])],
          weaponSet1NodeIds: [],
          weaponSet2NodeIds: [],
        },
        items: {
          ...base.items,
          [ws1Wand.id]: ws1Wand,
          [ws2Staff.id]: ws2Staff,
          [ws2Focus.id]: ws2Focus,
        },
        equipped: {
          ...base.equipped,
          'Weapon 1': ws1Wand.id,
          'Weapon 2': undefined,
          'Weapon 1 Swap': ws2Staff.id,
          'Weapon 2 Swap': ws2Focus.id,
        },
        mainSkillGroupId: 'sg_iop_comet',
        skills: [
          {
            id: 'sg_iop_comet',
            label: 'Comet',
            enabled: true,
            weaponSets: [1, 2],
            gems: [{ instanceId: 'g_iop_comet', gemId: 'poe2_comet', level: 20, quality: 0, enabled: true }],
          },
          {
            id: 'sg_iop_sigil',
            label: 'WS2 Sigil of Power',
            slot: 'Weapon 1 Swap',
            enabled: true,
            weaponSets: [2],
            gems: [
              {
                instanceId: 'g_iop_sigil',
                gemId: 'poe2_sigilofpower',
                fromItem: true,
                level: 19,
                quality: 0,
                enabled: true,
              },
            ],
          },
        ],
        config: {
          ...base.config,
          rawInputs: { sigilOfPowerStages: 4 },
        },
      });

      const extractSigilMorePct = (activeWeaponSet: 1 | 2): number => {
        const setup = runCalcSetup(buildForWs(activeWeaponSet));
        const sigilSources = setup.db
          .calcStat('Damage', ModFlag.Spell)
          .sources.filter((s) => s.type === 'MORE' && typeof s.value === 'number' && /sigil of power/i.test(s.source));
        return sigilSources.reduce((acc, s) => acc + (s.value as number), 0);
      };

      // Lv.19 Sigil + Focus (+2 Spell Skills * (1 - 50%) = +1) => effLv 20 => 14% * 4 = 56% MORE (NOT Lv.21 / 60%)
      const crossWsMore = extractSigilMorePct(1);
      const activeWsMore = extractSigilMorePct(2);
      expect(activeWsMore).toBeCloseTo(56, 4);
      expect(crossWsMore).toBeCloseTo(activeWsMore, 4);
    });

    it('pickBestDpsSkillAndWeaponSet ignores utility/curse/mark/sigil groups and selects highest-DPS WS2 skill', () => {
      const base = createSamplePoe2Build();
      const weakCrossbow = {
        id: 'w_xbow',
        name: 'Starter Crossbow',
        baseName: 'Siege Crossbow',
        rarity: 'RARE' as const,
        slotType: 'Weapon 1' as const,
        quality: 0,
        weaponStats: {
          physicalMin: 15,
          physicalMax: 25,
          critChance: 5,
          attacksPerSecond: 1.2,
          weaponType: 'Crossbow' as const,
          twoHanded: true,
        },
        implicits: [],
        explicits: [],
      };
      const spellStaff = {
        id: 'w_staff',
        name: 'Endgame Spell Staff',
        baseName: 'Chiming Staff',
        rarity: 'RARE' as const,
        slotType: 'Weapon 1 Swap' as const,
        quality: 0,
        weaponStats: {
          physicalMin: 10,
          physicalMax: 20,
          critChance: 7,
          attacksPerSecond: 1.1,
          weaponType: 'Staff' as const,
          twoHanded: true,
        },
        implicits: [],
        explicits: ['+5 to Level of all Spell Skills', '120% increased Spell Damage'],
      };
      const build: Build = {
        ...base,
        activeWeaponSet: 1,
        mainSkillGroupId: 'sg_mark',
        items: { ...base.items, [weakCrossbow.id]: weakCrossbow, [spellStaff.id]: spellStaff },
        equipped: {
          ...base.equipped,
          'Weapon 1': weakCrossbow.id,
          'Weapon 1 Swap': spellStaff.id,
        },
        skills: [
          {
            id: 'sg_mark',
            label: 'Freezing Mark',
            enabled: true,
            weaponSets: [1, 2],
            gems: [{ instanceId: 'g_mark', gemId: 'poe2_freezingmark', level: 20, quality: 0, enabled: true }],
          },
          {
            id: 'sg_sigil',
            label: 'Sigil of Power',
            enabled: true,
            weaponSets: [2],
            gems: [{ instanceId: 'g_sigil', gemId: 'poe2_sigilofpower', level: 18, quality: 0, enabled: true }],
          },
          {
            id: 'sg_grenade',
            label: 'Explosive Grenade',
            enabled: true,
            weaponSets: [1],
            gems: [{ instanceId: 'g_gren', gemId: 'poe2_explosivegrenade', level: 10, quality: 0, enabled: true }],
          },
          {
            id: 'sg_flameblast',
            label: 'Flameblast',
            enabled: true,
            weaponSets: [2],
            gems: [{ instanceId: 'g_fb', gemId: 'poe2_flameblast', level: 20, quality: 20, enabled: true }],
          },
        ],
      };

      const picked = pickBestDpsSkillAndWeaponSet(build);
      expect(picked.mainSkillGroupId).toBe('sg_flameblast');
      expect(picked.activeWeaponSet).toBe(2);
      expect(picked.changed).toBe(true);
      expect(picked.totalDps).toBeGreaterThan(0);
    });

    it('pickBestDpsSkillAndWeaponSet preserves explicit PoE 1 weaponSets mask filtering', () => {
      const base = createSamplePoe1Build();
      const swapWand: Item = {
        id: 'poe1_swap_wand',
        name: 'Swap Wand',
        baseName: 'Prophecy Wand',
        rarity: 'RARE',
        slotType: 'Weapon 1 Swap',
        quality: 0,
        implicits: [],
        explicits: [],
      };
      const build: Build = {
        ...base,
        activeWeaponSet: 2,
        mainSkillGroupId: 'sg_poe1_ws1_only',
        items: {
          ...base.items,
          [swapWand.id]: swapWand,
        },
        equipped: {
          ...base.equipped,
          'Weapon 1 Swap': swapWand.id,
        },
        skills: [
          {
            id: 'sg_poe1_ws1_only',
            label: 'Arc WS1 Only',
            enabled: true,
            weaponSets: [1],
            gems: [{ instanceId: 'g_arc', gemId: 'poe1_arc', level: 20, quality: 0, enabled: true }],
          },
        ],
      };

      const set1Out = calculateBuild({ ...build, activeWeaponSet: 1 });
      expect(set1Out.offence.totalDps).toBeGreaterThan(0);

      // Explicit PoE 1 weaponSets=[1] filters availableSets [1, 2] down to [1] even when activeWeaponSet is 2.
      const picked = pickBestDpsSkillAndWeaponSet(build);
      expect(picked.mainSkillGroupId).toBe('sg_poe1_ws1_only');
      expect(picked.activeWeaponSet).toBe(1);
      expect(picked.changed).toBe(true);
      expect(picked.totalDps).toBe(set1Out.offence.totalDps);

      // Give both hands equivalent gear so this remains a tie after isolating the sets.
      const unmasked: Build = {
        ...build,
        items: { ...build.items, mainWand: { ...swapWand, id: 'mainWand', slotType: 'Weapon 1' } },
        equipped: { ...build.equipped, 'Weapon 1': 'mainWand', 'Weapon 2': undefined },
        skills: [{ ...build.skills[0]!, weaponSets: undefined }],
      };
      expect(calculateBuild(unmasked).offence.totalDps)
        .toBe(calculateBuild({ ...unmasked, activeWeaponSet: 1 }).offence.totalDps);
      const unmaskedPick = pickBestDpsSkillAndWeaponSet(unmasked);
      expect(unmaskedPick.activeWeaponSet).toBe(2);
      expect(unmaskedPick.changed).toBe(false);
    });

    it('preserves Decree of Loyalty Life->Armour conversion when combined with Iron Reflexes', () => {
      const base = createSamplePoe2Build();
      const decreeChest: Item = {
        id: 'decree_ir_chest',
        name: 'Decree of Loyalty',
        baseName: 'Ancient Mail',
        rarity: 'UNIQUE',
        slotType: 'Body Armour',
        quality: 0,
        armourStats: { armour: 400 },
        localStatsPrecomputed: true,
        implicits: [],
        explicits: [
          'Convert 1% of maximum Life to twice as much Armour per 1% Chaos Resistance above 0%',
        ],
      };
      const evasionBoots: Item = {
        id: 'ir_eva_boots',
        name: 'Swift Greaves',
        baseName: 'Laced Boots',
        rarity: 'RARE',
        slotType: 'Boots',
        quality: 0,
        armourStats: { evasion: 500 },
        localStatsPrecomputed: true,
        implicits: [],
        explicits: ['+75% to Chaos Resistance'],
      };
      const irHelm: Item = {
        id: 'ir_keystone_helm',
        name: 'IR Test Helm',
        baseName: 'Iron Crown',
        rarity: 'RARE',
        slotType: 'Helmet',
        quality: 0,
        implicits: [],
        explicits: ['Converts all Evasion Rating to Armour'],
      };

      const withoutIr: Build = {
        ...base,
        items: { ...base.items, [decreeChest.id]: decreeChest, [evasionBoots.id]: evasionBoots },
        equipped: {
          'Body Armour': decreeChest.id,
          Boots: evasionBoots.id,
        },
      };
      const withIrOnly: Build = {
        ...base,
        items: { ...base.items, [evasionBoots.id]: evasionBoots, [irHelm.id]: irHelm },
        equipped: {
          Boots: evasionBoots.id,
          Helmet: irHelm.id,
        },
      };
      const withBoth: Build = {
        ...base,
        items: {
          ...base.items,
          [decreeChest.id]: decreeChest,
          [evasionBoots.id]: evasionBoots,
          [irHelm.id]: irHelm,
        },
        equipped: {
          'Body Armour': decreeChest.id,
          Boots: evasionBoots.id,
          Helmet: irHelm.id,
        },
      };

      const outNoIr = calculateBuild(withoutIr);
      const outIrOnly = calculateBuild(withIrOnly);
      const outBoth = calculateBuild(withBoth);

      expect(outBoth.defence.evasion).toBe(0);
      // Both converted Life->Armour and converted Evasion->Armour must be present under Iron Reflexes
      expect(outBoth.defence.armour).toBeGreaterThan(outNoIr.defence.armour + 400);
      expect(outBoth.defence.armour).toBeGreaterThan(outIrOnly.defence.armour + 1500);
    });

    it('caps combined Life->ES and Life->Armour conversions proportionally at 100% of maximum Life', () => {
      const base = createSamplePoe2Build();
      const lifeToEsRing: Item = {
        id: 'cap_es_ring',
        name: 'Conversion Ring',
        baseName: 'Iron Ring',
        rarity: 'RARE',
        slotType: 'Ring 1',
        quality: 0,
        implicits: [],
        explicits: ['50% of Maximum Life Converted to Energy Shield', '+75% to Chaos Resistance'],
      };
      const decreeChest: Item = {
        id: 'cap_decree_chest',
        name: 'Decree of Loyalty',
        baseName: 'Ancient Mail',
        rarity: 'UNIQUE',
        slotType: 'Body Armour',
        quality: 0,
        armourStats: { armour: 0 },
        localStatsPrecomputed: true,
        implicits: [],
        explicits: [
          'Convert 1% of maximum Life to twice as much Armour per 1% Chaos Resistance above 0%',
        ],
      };

      const esOnlyOut = calculateBuild({
        ...base,
        items: { ...base.items, [lifeToEsRing.id]: lifeToEsRing },
        equipped: { 'Ring 1': lifeToEsRing.id },
      });
      const bothOut = calculateBuild({
        ...base,
        items: { ...base.items, [lifeToEsRing.id]: lifeToEsRing, [decreeChest.id]: decreeChest },
        equipped: { 'Ring 1': lifeToEsRing.id, 'Body Armour': decreeChest.id },
      });

      // 50% Life->ES + 75% Life->Armour = 125% raw -> total Life converted caps at 100% (Life=1)
      // and Life->ES scales down by 100/125 = 0.8 (strictly lower than uncontested 50% ES conversion)
      expect(bothOut.defence.life).toBe(1);
      expect(bothOut.defence.energyShield).toBeLessThan(esOnlyOut.defence.energyShield);
      expect(bothOut.defence.energyShield).toBeGreaterThan(0);
      expect(bothOut.defence.armour).toBeGreaterThan(0);
    });

    it('parses Traditional Chinese Decree of Loyalty modifiers identically to English', () => {
      const base = createSamplePoe2Build();
      const makeChest = (explicits: string[]): Item => ({
        id: 'decree_tw_chest',
        name: 'Decree of Loyalty',
        baseName: 'Ancient Mail',
        rarity: 'UNIQUE',
        slotType: 'Body Armour',
        quality: 0,
        armourStats: { armour: 300, energyShield: 200 },
        localStatsPrecomputed: true,
        implicits: [],
        explicits,
      });
      const resRing: Item = {
        id: 'decree_tw_ring',
        name: 'Chaos Res Ring',
        baseName: 'Iron Ring',
        rarity: 'RARE',
        slotType: 'Ring 1',
        quality: 0,
        implicits: [],
        explicits: ['+60% to Chaos Resistance'],
      };

      const enChest = makeChest([
        'Convert 1% of maximum Life to twice as much Armour per 1% Chaos Resistance above 0%',
        'Defend with 150% of Armour while you have Energy Shield',
        'Damage over Time cannot bypass your Energy Shield',
      ]);
      const zhTwChest = makeChest([
        '每有高於 0% 的 1% 混沌抗性，將最大生命的 1% 轉化為雙倍的護甲',
        '具有能量護盾時，以護甲的 150% 防禦',
        '持續傷害無法穿透你的能量護盾',
      ]);

      const cfgWithEs = {
        ...base.config,
        rawInputs: { ...base.config.rawInputs, conditionHaveEnergyShield: true },
      };
      const enOut = calculateBuild({
        ...base,
        config: cfgWithEs,
        items: { ...base.items, [enChest.id]: enChest, [resRing.id]: resRing },
        equipped: { 'Body Armour': enChest.id, 'Ring 1': resRing.id },
      });
      const zhTwOut = calculateBuild({
        ...base,
        config: cfgWithEs,
        items: { ...base.items, [zhTwChest.id]: zhTwChest, [resRing.id]: resRing },
        equipped: { 'Body Armour': zhTwChest.id, 'Ring 1': resRing.id },
      });

      expect(zhTwOut.defence.life).toBe(enOut.defence.life);
      expect(zhTwOut.defence.armour).toBe(enOut.defence.armour);
      expect(zhTwOut.defence.armourDefendPct).toBe(150);
      expect(zhTwOut.defence.physDamageReduction).toBe(enOut.defence.physDamageReduction);
      expect(zhTwOut.defence.dotCannotBypassEs).toBe(true);
    });

    it('pickBestDpsSkillAndWeaponSet keeps PoE 2 Meta trigger groups with socketed payload damage spells eligible', () => {
      const base = createSamplePoe2Build();
      const build: Build = {
        ...base,
        mainSkillGroupId: 'sg_mark',
        skills: [
          {
            id: 'sg_mark',
            label: 'Freezing Mark',
            enabled: true,
            gems: [{ instanceId: 'g_mark', gemId: 'poe2_freezingmark', level: 20, quality: 0, enabled: true }],
          },
          {
            id: 'sg_coc_comet',
            label: 'Cast on Critical Comet',
            enabled: true,
            gems: [
              { instanceId: 'g_coc', gemId: 'poe2_castoncritical', level: 20, quality: 0, enabled: true },
              { instanceId: 'g_comet', gemId: 'poe2_comet', level: 20, quality: 20, enabled: true },
            ],
          },
        ],
      };

      const picked = pickBestDpsSkillAndWeaponSet(build);
      expect(picked.mainSkillGroupId).toBe('sg_coc_comet');
      expect(picked.totalDps).toBeGreaterThan(0);
    });

    it('pickBestDpsSkillAndWeaponSet treats PoE 2 Parry as utility and selects the highest-DPS active skill across weapon sets', () => {
      registerGemsData(
        'poe2',
        JSON.parse(
          fs.readFileSync(new URL('../../../apps/web/public/data/poe2-gems.json', import.meta.url), 'utf8'),
        ) as CompactGemsPayload,
      );
      const base = createSamplePoe2Build();
      const ws1Sword: Item = {
        id: 'ws1_sword',
        name: 'Broadsword',
        baseName: 'Broadsword',
        rarity: 'MAGIC',
        slotType: 'Weapon 1',
        quality: 0,
        weaponStats: { physicalMin: 11, physicalMax: 17, critChance: 5, attacksPerSecond: 1.59, weaponType: 'Sword', twoHanded: false },
        implicits: [],
        explicits: [],
        localStatsPrecomputed: true,
      };
      const ws1Buckler: Item = {
        id: 'ws1_buckler',
        name: 'Leather Buckler',
        baseName: 'Leather Buckler',
        rarity: 'RARE',
        slotType: 'Weapon 2',
        quality: 0,
        armourStats: { evasion: 100, blockChance: 20 },
        implicits: [],
        explicits: [],
        localStatsPrecomputed: true,
      };
      const ws2Sword: Item = {
        id: 'ws2_sword',
        name: 'Rippled Longsword',
        baseName: 'Rippled Longsword',
        rarity: 'MAGIC',
        slotType: 'Weapon 1 Swap',
        quality: 0,
        weaponStats: { physicalMin: 29, physicalMax: 61, critChance: 8, attacksPerSecond: 1.25, weaponType: 'Sword', twoHanded: true },
        implicits: [],
        explicits: [],
        localStatsPrecomputed: true,
      };
      const build: Build = {
        ...base,
        level: 18,
        activeWeaponSet: 1,
        mainSkillGroupId: 'sg_parry',
        items: { ws1_sword: ws1Sword, ws1_buckler: ws1Buckler, ws2_sword: ws2Sword },
        equipped: { 'Weapon 1': 'ws1_sword', 'Weapon 2': 'ws1_buckler', 'Weapon 1 Swap': 'ws2_sword' },
        config: { ...base.config, enemyIsBoss: 'None', enemyLevel: 18, enemyArmour: 73, enemyEvasion: 144, enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist: 0 },
        skills: [
          { id: 'sg_parry', label: '招架', enabled: true, gems: [{ instanceId: 'g_parry', gemId: 'poe2_parry', level: 1, quality: 0, enabled: true }] },
          { id: 'sg_bb', label: '浸血之刃', enabled: true, gems: [{ instanceId: 'g_bb', gemId: 'poe2_bloodiedblade', level: 4, quality: 0, enabled: true }] },
          { id: 'sg_cs', label: '充能挥砍', enabled: true, gems: [{ instanceId: 'g_cs', gemId: 'poe2_chargedslash', level: 5, quality: 0, enabled: true }] },
        ],
      };

      const parryBaseline = calculateBuild(build).offence.totalDps;
      const picked = pickBestDpsSkillAndWeaponSet(build);
      expect(picked.mainSkillGroupId).toBe('sg_cs');
      expect(picked.activeWeaponSet).toBe(2);
      expect(picked.changed).toBe(true);
      // Buckler Parry deals damage, but a reactive utility skill is ineligible for auto-selection.
      expect(parryBaseline).toBeGreaterThan(0);
      expect(picked.totalDps).toBeGreaterThan(50);
    });

    it('PoE 2 global skill quality stacks Gemling + Amulet + Paragon, excludes lone Fox Idol locally, and adds Fox Idol CN/TW Bonded under global unlock', () => {
      const base = createSamplePoe2Build();
      const tree = getTreeForGame('poe2');
      const wisdomNodeId = Object.values(tree.nodes).find(
        (n) => n.name.en.trim().toLowerCase() === 'wisdom of the maji',
      )?.id;
      const makeBuildWithFoxRune = (foxRuneName: string, globalBondedUnlock = false): Build => {
        const body: Item = {
          id: 'body_fox',
          name: 'Decree of Loyalty',
          baseName: 'Ancient Mail',
          rarity: 'UNIQUE',
          slotType: 'Body Armour',
          quality: 20,
          runes: [foxRuneName],
          implicits: [
            'Idols socketed in this item gain the benefits of their Bonded modifiers',
            'Bonded: +5% to Quality of all Skills',
          ],
          explicits: [],
        };
        const amulet: Item = {
          id: 'amulet_qual',
          name: 'Quality Amulet',
          baseName: 'Gold Amulet',
          rarity: 'RARE',
          slotType: 'Amulet',
          quality: 0,
          implicits: ['Allocates Paragon'],
          explicits: ['+5% to Quality of all Skills'],
        };
        return {
          ...base,
          tree: {
            ...base.tree,
            allocatedNodeIds:
              globalBondedUnlock && wisdomNodeId !== undefined
                ? [...base.tree.allocatedNodeIds, wisdomNodeId]
                : base.tree.allocatedNodeIds,
          },
          mainSkillGroupId: 'sg_fb',
          skills: [
            {
              id: 'sg_fb',
              label: 'Flameblast',
              enabled: true,
              gems: [
                {
                  instanceId: 'g_fb',
                  gemId: 'poe2_flameblast',
                  level: 21,
                  quality: 23,
                  stageCount: 10,
                  enabled: true,
                },
              ],
            },
          ],
          items: { ...base.items, [body.id]: body, [amulet.id]: amulet },
          equipped: { 'Body Armour': body.id, Amulet: amulet.id },
          config: {
            ...base.config,
            customMods: '+6% to Quality of all Skills',
          },
        };
      };

      const cnOut = calculateBuild(makeBuildWithFoxRune('狐狸雕像'));
      const twOut = calculateBuild(makeBuildWithFoxRune('狐狸神像'));
      const enOut = calculateBuild(makeBuildWithFoxRune('Fox Idol'));

      // Upstream PoB2 #2827: lone Fox Idol does NOT unlock its own Bonded +5% locally.
      // 23 base + 6 Gemling + 5 Paragon + 5 Amulet = 39% effective quality (+16% global)
      expect(enOut.offence.mainSkillBaseQuality).toBe(23);
      expect(enOut.offence.globalSkillQualityBonus).toBe(16);
      expect(enOut.offence.mainSkillQuality).toBe(39);
      expect(cnOut.offence.mainSkillQuality).toBe(39);
      expect(twOut.offence.mainSkillQuality).toBe(39);
      expect(cnOut.offence.igniteDps).toBe(enOut.offence.igniteDps);
      expect(twOut.offence.igniteDps).toBe(enOut.offence.igniteDps);

      // With global Bonded unlock (Wisdom of the Maji), Fox Idol's own +5% DOES apply:
      // 23 base + 6 Gemling + 5 Paragon + 5 Amulet + 5 Fox Idol = 44% effective quality (+21% global)
      expect(wisdomNodeId).toBeDefined();
      const cnGlobalOut = calculateBuild(makeBuildWithFoxRune('狐狸雕像', true));
      const twGlobalOut = calculateBuild(makeBuildWithFoxRune('狐狸神像', true));
      const enGlobalOut = calculateBuild(makeBuildWithFoxRune('Fox Idol', true));
      expect(enGlobalOut.offence.mainSkillBaseQuality).toBe(23);
      expect(enGlobalOut.offence.globalSkillQualityBonus).toBe(21);
      expect(enGlobalOut.offence.mainSkillQuality).toBe(44);
      expect(cnGlobalOut.offence.mainSkillQuality).toBe(44);
      expect(twGlobalOut.offence.mainSkillQuality).toBe(44);
      expect(cnGlobalOut.offence.igniteDps).toBe(enGlobalOut.offence.igniteDps);
      expect(twGlobalOut.offence.igniteDps).toBe(enGlobalOut.offence.igniteDps);
    });

    it('PoE 1 Crystallised Omniscience includes Widowhail quiver, customMods, and avoids triple-penalizing reduced Attributes', () => {
      const base = createSamplePoe1Build();
      const omniAmulet: Item = {
        id: 'omni_amu',
        name: 'Crystallised Omniscience',
        baseName: 'Onyx Amulet',
        rarity: 'UNIQUE',
        slotType: 'Amulet',
        quality: 0,
        implicits: ['+16 to all Attributes'],
        explicits: [
          'Modifiers to Attributes instead apply to Omniscience',
          '+1% to all Elemental Resistances per 15 Omniscience',
          'Penetrate 1% Elemental Resistances per 15 Omniscience',
        ],
      };
      const widowhail: Item = {
        id: 'bow_widow',
        name: 'Widowhail',
        baseName: 'Crude Bow',
        rarity: 'UNIQUE',
        slotType: 'Weapon 1',
        quality: 0,
        implicits: [],
        explicits: ['250% increased bonuses gained from Equipped Quiver'],
        weaponStats: {
          physicalMin: 10,
          physicalMax: 20,
          attacksPerSecond: 1.4,
          critChance: 5,
          weaponType: 'Bow',
          twoHanded: true,
        },
      };
      const quiver: Item = {
        id: 'quiv_dex',
        name: 'Dex Quiver',
        baseName: 'Broadhead Arrow Quiver',
        rarity: 'RARE',
        slotType: 'Weapon 2',
        quality: 0,
        implicits: [],
        explicits: ['+55 to Dexterity'],
      };
      const chest: Item = {
        id: 'chest_attr',
        name: 'Attr Chest',
        baseName: 'Astral Plate',
        rarity: 'RARE',
        slotType: 'Body Armour',
        quality: 0,
        implicits: [],
        explicits: ['+600 to Dexterity'],
      };

      const withoutWidow = calculateBuild({
        ...base,
        items: { ...base.items, [omniAmulet.id]: omniAmulet, [quiver.id]: quiver, [chest.id]: chest },
        equipped: { Amulet: omniAmulet.id, 'Weapon 2': quiver.id, 'Body Armour': chest.id },
      });
      const withWidow = calculateBuild({
        ...base,
        items: {
          ...base.items,
          [omniAmulet.id]: omniAmulet,
          [widowhail.id]: widowhail,
          [quiver.id]: quiver,
          [chest.id]: chest,
        },
        equipped: {
          Amulet: omniAmulet.id,
          'Weapon 1': widowhail.id,
          'Weapon 2': quiver.id,
          'Body Armour': chest.id,
        },
      });
      // Widowhail 250% * +55 Dex = +137 extra Omniscience => +9% all Elemental Resistances!
      expect(withWidow.defence.fireResist - withoutWidow.defence.fireResist).toBe(9);
      expect(withWidow.defence.coldResist - withoutWidow.defence.coldResist).toBe(9);
      expect(withWidow.defence.lightningResist - withoutWidow.defence.lightningResist).toBe(9);

      // Runegraft of the Fortress (`10% reduced Attributes`) must reduce omniInc by -10% ONCE, NOT -30%!
      const zeroTreeBase = { ...base, tree: { ...base.tree, allocatedNodeIds: [] } };
      const with10Reduced = calculateBuild({
        ...zeroTreeBase,
        items: { ...base.items, [omniAmulet.id]: omniAmulet, [chest.id]: chest },
        equipped: { Amulet: omniAmulet.id, 'Body Armour': chest.id },
        config: {
          ...base.config,
          customMods: '+284 to Dexterity\n10% reduced Attributes',
        },
      });
      const without10Reduced = calculateBuild({
        ...zeroTreeBase,
        items: { ...base.items, [omniAmulet.id]: omniAmulet, [chest.id]: chest },
        equipped: { Amulet: omniAmulet.id, 'Body Armour': chest.id },
        config: {
          ...base.config,
          customMods: '+284 to Dexterity',
        },
      });
      // Flat Omni = 16 + 600 + 284 = 900 -> 60% res without reduction; with -10% -> 810 -> 54% res (delta -6%, NOT -18%!)
      expect(without10Reduced.defence.fireResist - with10Reduced.defence.fireResist).toBe(6);
    });

    it('PoE 1 multi-link Gloves apply item-granted supports (including Barrage without collision) and Essence/Shaper/Elder socketed mods only to Gloves slot', () => {
      const base = createSamplePoe1Build();
      const wand: Item = {
        id: 'wand_1',
        name: 'Test Bow',
        baseName: 'Spine Bow',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 0,
        implicits: [],
        explicits: [],
        weaponStats: {
          physicalMin: 150,
          physicalMax: 300,
          attacksPerSecond: 1.5,
          critChance: 6.5,
          weaponType: 'Bow',
          twoHanded: true,
        },
      };
      const multiLinkGloves: Item = {
        id: 'gloves_ml',
        name: 'Horror Shaper Gloves',
        baseName: 'Slink Gloves',
        rarity: 'RARE',
        slotType: 'Gloves',
        quality: 0,
        implicits: [],
        explicits: [
          'Socketed Gems are Supported by Level 20 Faster Attacks',
          'Socketed Gems have +3.5% Critical Strike Chance',
          'Socketed Attacks have +50% to Critical Strike Multiplier',
          'Socketed Gems have 16% increased Attack and Cast Speed',
          'Socketed Gems deal 20% increased Projectile Damage',
          'Socketed Gems deal 175 to 225 extra Fire Damage',
        ],
      };
      const plainGloves: Item = {
        ...multiLinkGloves,
        id: 'gloves_plain',
        name: 'Plain Gloves',
        explicits: [],
      };
      const makeBuild = (slot: 'Gloves' | 'Body Armour', gloves: Item): Build => ({
        ...base,
        mainSkillGroupId: 'sg_ts',
        skills: [
          {
            id: 'sg_ts',
            label: 'Tornado Shot',
            slot,
            enabled: true,
            gems: [{ instanceId: 'g_ts', gemId: 'poe1_tornadoshot', level: 20, quality: 0, enabled: true }],
          },
        ],
        items: { ...base.items, [wand.id]: wand, [gloves.id]: gloves },
        equipped: { 'Weapon 1': wand.id, Gloves: gloves.id },
      });

      const plainOut = calculateBuild(makeBuild('Gloves', plainGloves));
      const glovesOut = calculateBuild(makeBuild('Gloves', multiLinkGloves));
      const bodyOut = calculateBuild(makeBuild('Body Armour', multiLinkGloves));

      // Multi-link Gloves must substantially raise speed, critChance, critMultiplier, averageHit, and DPS
      expect(glovesOut.offence.speed).toBeGreaterThan(plainOut.offence.speed * 1.4);
      expect(glovesOut.offence.critChance).toBeGreaterThan(plainOut.offence.critChance * 1.4);
      expect(glovesOut.offence.critMultiplier).toBe(plainOut.offence.critMultiplier + 50);
      expect(glovesOut.offence.totalDps).toBeGreaterThan(plainOut.offence.totalDps * 2.0);
      // Must NOT leak onto Body Armour skills
      expect(bodyOut.offence.totalDps).toBeCloseTo(plainOut.offence.totalDps, 2);
      expect(bodyOut.offence.speed).toBe(plainOut.offence.speed);

      // Barrage Support pseudo-link must resolve to support gem (not active Barrage) without dropping
      const barrageGloves: Item = {
        ...plainGloves,
        id: 'gloves_barrage',
        name: 'Barrage Gloves',
        explicits: ['Socketed Gems are Supported by Level 20 Barrage'],
      };
      const barrageOut = calculateBuild(makeBuild('Gloves', barrageGloves));
      expect(barrageOut.offence.totalDps).not.toBe(plainOut.offence.totalDps);
    });

    it('PoE 1 & PoE 2 Self-Chill / Reverse-Chill (Winterweave, Sierran Inheritance, Icefang Orbit, Unaffected by Chill, Relentless Pursuit) scales ActionSpeed on speed, DPS, and movement speed', () => {
      // 1. PoE 1: normal Chill (-30%) vs Winterweave Reverse-Chill (+30%) vs 50% reduced Chill Effect (+15%) vs Unaffected / Avoid
      const rawPoe1 = createSamplePoe1Build();
      const blankRing: Item = {
        id: 'ring_blank',
        name: 'Plain Ring',
        baseName: 'Coral Ring',
        rarity: 'NORMAL',
        slotType: 'Ring 1',
        quality: 0,
        implicits: [],
        explicits: [],
      };
      const poe1Base: Build = {
        ...rawPoe1,
        items: { ...rawPoe1.items, [blankRing.id]: blankRing },
        equipped: { ...rawPoe1.equipped, 'Ring 1': blankRing.id },
      };
      const winterweaveEn: Item = {
        id: 'ring_ww',
        name: 'Winterweave',
        baseName: 'Coral Ring',
        rarity: 'UNIQUE',
        slotType: 'Ring 1',
        quality: 0,
        implicits: [],
        explicits: ['The Effect of Chill on you is reversed'],
      };
      const winterweaveZh: Item = {
        ...winterweaveEn,
        id: 'ring_ww_zh',
        explicits: ['你身上的冰缓效果反转'],
      };

      const neutral = calculateBuild(poe1Base);
      const chilled30 = calculateBuild({
        ...poe1Base,
        config: { ...poe1Base.config, rawInputs: { conditionChilled: true, conditionChilledEffect: 30 } },
      });
      const reversed30 = calculateBuild({
        ...poe1Base,
        items: { ...poe1Base.items, [winterweaveEn.id]: winterweaveEn },
        equipped: { ...poe1Base.equipped, 'Ring 1': winterweaveEn.id },
        config: { ...poe1Base.config, rawInputs: { conditionChilled: true, conditionChilledEffect: 30 } },
      });
      const reversed30Zh = calculateBuild({
        ...poe1Base,
        items: { ...poe1Base.items, [winterweaveZh.id]: winterweaveZh },
        equipped: { ...poe1Base.equipped, 'Ring 1': winterweaveZh.id },
        config: { ...poe1Base.config, rawInputs: { conditionChilled: true, conditionChilledEffect: 30 } },
      });
      const reversedReduced50 = calculateBuild({
        ...poe1Base,
        items: { ...poe1Base.items, [winterweaveEn.id]: winterweaveEn },
        equipped: { ...poe1Base.equipped, 'Ring 1': winterweaveEn.id },
        config: {
          ...poe1Base.config,
          customMods: '50% reduced Effect of Chill on you',
          rawInputs: { conditionChilled: true, conditionChilledEffect: 30 },
        },
      });
      const unaffected = calculateBuild({
        ...poe1Base,
        items: { ...poe1Base.items, [winterweaveEn.id]: winterweaveEn },
        equipped: { ...poe1Base.equipped, 'Ring 1': winterweaveEn.id },
        config: {
          ...poe1Base.config,
          customMods: 'Unaffected by Chill',
          rawInputs: { conditionChilled: true, conditionChilledEffect: 30 },
        },
      });
      const avoided100 = calculateBuild({
        ...poe1Base,
        items: { ...poe1Base.items, [winterweaveEn.id]: winterweaveEn },
        equipped: { ...poe1Base.equipped, 'Ring 1': winterweaveEn.id },
        config: {
          ...poe1Base.config,
          customMods: '100% chance to Avoid being Chilled',
          rawInputs: { conditionChilled: true, conditionChilledEffect: 30 },
        },
      });
      const icefangAuto = calculateBuild({
        ...poe1Base,
        items: { ...poe1Base.items, [winterweaveEn.id]: winterweaveEn },
        equipped: { ...poe1Base.equipped, 'Ring 1': winterweaveEn.id },
        config: {
          ...poe1Base.config,
          customMods: 'You are Chilled when you are Poisoned',
          rawInputs: { conditionPoisoned: true, conditionChilledEffect: 30 },
        },
      });

      expect(chilled30.offence.speed / neutral.offence.speed).toBeCloseTo(0.7, 2);
      expect(chilled30.defence.movementSpeedPct).toBe(Math.round(neutral.defence.movementSpeedPct * 0.7));
      expect(reversed30.offence.speed / neutral.offence.speed).toBeCloseTo(1.3, 2);
      expect(reversed30.offence.totalDps / neutral.offence.totalDps).toBeCloseTo(1.3, 2);
      expect(reversed30.defence.movementSpeedPct).toBe(Math.round(neutral.defence.movementSpeedPct * 1.3));
      expect(reversed30Zh.offence.totalDps).toBe(reversed30.offence.totalDps);
      expect(reversedReduced50.offence.speed / neutral.offence.speed).toBeCloseTo(1.15, 2);
      expect(unaffected.offence.speed).toBe(neutral.offence.speed);
      expect(avoided100.offence.speed).toBe(neutral.offence.speed);
      expect(icefangAuto.offence.speed / neutral.offence.speed).toBeCloseTo(1.3, 2);

      // 2. PoE 2: Sierran Inheritance Reverse-Chill (default 30%, max 50%) & Pathfinder Relentless Pursuit
      const poe2Base = createSamplePoe2Build();
      const sierran: Item = {
        id: 'body_sierran',
        name: 'Sierran Inheritance',
        baseName: 'Marabout Garb',
        rarity: 'UNIQUE',
        slotType: 'Body Armour',
        quality: 0,
        implicits: [],
        explicits: ['The Effect of Chill on you is reversed'],
      };
      const poe2Neutral = calculateBuild(poe2Base);
      const poe2ChilledDefault = calculateBuild({
        ...poe2Base,
        config: { ...poe2Base.config, rawInputs: { conditionChilled: true } },
      });
      const poe2ReversedDefault = calculateBuild({
        ...poe2Base,
        items: { ...poe2Base.items, [sierran.id]: sierran },
        equipped: { ...poe2Base.equipped, 'Body Armour': sierran.id },
        config: { ...poe2Base.config, rawInputs: { conditionChilled: true } },
      });
      const poe2Reversed50 = calculateBuild({
        ...poe2Base,
        items: { ...poe2Base.items, [sierran.id]: sierran },
        equipped: { ...poe2Base.equipped, 'Body Armour': sierran.id },
        config: { ...poe2Base.config, rawInputs: { conditionChilled: true, conditionChilledEffect: 50 } },
      });
      const poe2RelentlessSlow = calculateBuild({
        ...poe2Base,
        config: {
          ...poe2Base.config,
          customMods: 'Your speed is unaffected by Slows',
          rawInputs: { conditionChilled: true },
        },
      });
      const poe2RelentlessReversed = calculateBuild({
        ...poe2Base,
        items: { ...poe2Base.items, [sierran.id]: sierran },
        equipped: { ...poe2Base.equipped, 'Body Armour': sierran.id },
        config: {
          ...poe2Base.config,
          customMods: 'Your speed is unaffected by Slows',
          rawInputs: { conditionChilled: true },
        },
      });

      expect(poe2ChilledDefault.offence.speed / poe2Neutral.offence.speed).toBeCloseTo(0.7, 2);
      expect(poe2ReversedDefault.offence.speed / poe2Neutral.offence.speed).toBeCloseTo(1.3, 2);
      expect(poe2Reversed50.offence.speed / poe2Neutral.offence.speed).toBeCloseTo(1.5, 2);
      // Pathfinder Relentless Pursuit ignores negative slow (-30%) while STILL applying positive reversed chill (+30%)
      expect(poe2RelentlessSlow.offence.speed).toBe(poe2Neutral.offence.speed);
      expect(poe2RelentlessReversed.offence.speed / poe2Neutral.offence.speed).toBeCloseTo(1.3, 2);
    });
  });

  describe('v0.5.4 Round 2 audit closure regressions (F1-F12)', () => {
    it('F1 & F9: CN/TW/EN Panther Idol only unlocks Idol Bonded (+8% Chaos Res) and never unlocks sibling non-Idol Emergent Possibility (+13% Chaos Res), plus TW countPoe2EquipmentAugments parity', () => {
      const makeMixedRobe = (pantherName: string, extraUnknownRune = false): Item => {
        const rawLines = [
          'Rarity: RARE',
          'Mixed Bonded Robe',
          'Silk Robe',
          `Sockets: ${extraUnknownRune ? 'S S S' : 'S S'}`,
          `Rune: ${pantherName}`,
          'Rune: Emergent Possibility',
          ...(extraUnknownRune ? ['Rune: Unreleased Custom Rune'] : []),
          'Implicits: 2',
          '{rune}Bonded: +8% to Chaos Resistance',
          '{rune}Bonded: +13% to Chaos Resistance',
          'Idols socketed in this item gain the benefits of their Bonded modifiers',
        ];
        return {
          id: 'body_mixed_bonded',
          name: 'Mixed Bonded Robe',
          baseName: 'Silk Robe',
          rarity: 'RARE',
          slotType: 'Body Armour',
          quality: 0,
          runes: extraUnknownRune
            ? [pantherName, 'Emergent Possibility', 'Unreleased Custom Rune']
            : [pantherName, 'Emergent Possibility'],
          implicits: [
            '{rune}Bonded: +8% to Chaos Resistance',
            '{rune}Bonded: +13% to Chaos Resistance',
          ],
          explicits: ['Idols socketed in this item gain the benefits of their Bonded modifiers'],
          rawText: rawLines.join('\n'),
        };
      };

      const poe2Base = createEmptyBuild('poe2');
      const runMixed = (pantherName: string, extraUnknownRune = false) => {
        const body = makeMixedRobe(pantherName, extraUnknownRune);
        return calculateBuild({
          ...poe2Base,
          level: 90,
          classId: 'sorceress',
          ascendancyId: 'None',
          items: { [body.id]: body },
          equipped: { 'Body Armour': body.id },
          skills: [
            {
              id: 'sg_spark',
              label: 'Spark',
              enabled: true,
              gems: [{ instanceId: 'g_spark', gemId: 'poe2_spark', level: 20, quality: 0, enabled: true }],
            },
          ],
          mainSkillGroupId: 'sg_spark',
        });
      };

      // Full calculateBuild (both refreshed path and non-refreshed unknown-rune path): strictly +8% (NOT +21%)
      expect(runMixed('Panther Idol').defence.chaosResist).toBe(8);
      expect(runMixed('黑豹雕像').defence.chaosResist).toBe(8);
      expect(runMixed('黑豹神像').defence.chaosResist).toBe(8);
      expect(runMixed('黑豹雕像', true).defence.chaosResist).toBe(8);
      expect(runMixed('Panther Idol', true).defence.chaosResist).toBe(8);

      // Direct resolveItemEffectiveStats on aggregated Bonded (+21% = +8% Idol + +13% non-Idol): splits cleanly
      const aggregatedBody: Item = {
        ...makeMixedRobe('黑豹雕像'),
        implicits: ['{rune}Bonded: +21% to Chaos Resistance'],
      };
      const effAgg = resolveItemEffectiveStats(aggregatedBody, 'poe2', { allowBonded: false });
      expect(effAgg.globalImplicits).toContain('+8% to Chaos Resistance');
      expect(effAgg.globalImplicits).toContain('Bonded: +13% to Chaos Resistance');

      // F9: countPoe2EquipmentAugments parity across CN, TW (including 瑪薩留斯/法利賽/諂媚者), and EN
      const makeAugItem = (runes: string[]): Item => ({
        id: 'aug_test',
        name: 'Aug Test',
        baseName: 'Silk Robe',
        rarity: 'RARE',
        slotType: 'Body Armour',
        quality: 0,
        runes,
        implicits: [],
        explicits: [],
      });
      expect(countPoe2EquipmentAugments([makeAugItem(['玛萨留斯之雕像', '法利赛之雕像', '谄媚者之雕像'])])).toEqual({
        idols: 3,
        nonIdols: 0,
        runes: 0,
      });
      expect(countPoe2EquipmentAugments([makeAugItem(['瑪薩留斯之雕像', '法利賽之雕像', '諂媚者之雕像'])])).toEqual({
        idols: 3,
        nonIdols: 0,
        runes: 0,
      });
      expect(countPoe2EquipmentAugments([makeAugItem(['Idol of Maxarius', 'Idol of the Pharisee', 'Idol of the Sycophant'])])).toEqual({
        idols: 3,
        nonIdols: 0,
        runes: 0,
      });
    });

    it('F3, F10 & F12: Crystallised Omniscience blocks premature Str/Dex/Int PerStat leakage into Auras/Flasks, uses upstream nearest rounding (29.7 -> 30), and preserves distinct same-source more Attributes lines', () => {
      // F3: Ranger + Omniscience + Discipline Lv20 + PerStat AuraEffect & FlaskEffect per 10 Strength
      const makeOmniStageBuild = (extraStr: number): Build => {
        const base = createEmptyBuild('poe1');
        const omni: Item = {
          id: 'am_omni_f3',
          name: 'Crystallised Omniscience',
          baseName: 'Onyx Amulet',
          rarity: 'UNIQUE',
          slotType: 'Amulet',
          quality: 0,
          implicits: [],
          explicits: [
            'Modifiers to Attributes instead apply to Omniscience',
            '+1% to all Elemental Resistances per 15 Omniscience',
            'Penetrate 1% Elemental Resistances per 15 Omniscience',
          ],
        };
        const chest: Item = {
          id: 'body_str_f3',
          name: 'Str Chest',
          baseName: 'Astral Plate',
          rarity: 'RARE',
          slotType: 'Body Armour',
          quality: 0,
          implicits: [],
          explicits: extraStr > 0 ? [`+${extraStr} to Strength`] : [],
        };
        const jadeFlask: Item = {
          id: 'flask_jade_f3',
          name: 'Jade Flask',
          baseName: 'Jade Flask',
          rarity: 'NORMAL',
          slotType: 'Flask 1',
          quality: 0,
          implicits: [],
          explicits: ['+1500 to Evasion Rating'],
        };
        const flaskModRing: Item = {
          id: 'ring_flask_per_str_f3',
          name: 'Flask Scaling Ring',
          baseName: 'Iron Ring',
          rarity: 'RARE',
          slotType: 'Ring 1',
          quality: 0,
          implicits: [],
          // Placed on an equipped item so FlaskEffect enters `db` BEFORE `evaluateActiveFlasks` runs.
          explicits: ['10% increased Flask Effect per 10 Strength'],
        };
        return {
          ...base,
          level: 90,
          classId: 'ranger',
          ascendancyId: 'None',
          items: {
            [omni.id]: omni,
            [chest.id]: chest,
            [jadeFlask.id]: jadeFlask,
            [flaskModRing.id]: flaskModRing,
          },
          equipped: {
            Amulet: omni.id,
            'Body Armour': chest.id,
            'Flask 1': jadeFlask.id,
            'Ring 1': flaskModRing.id,
          },
          activeFlaskSlots: { 'Flask 1': true },
          skills: [
            {
              id: 'sg_main',
              label: 'Fireball',
              enabled: true,
              slot: 'Body Armour',
              gems: [{ instanceId: 'g_fb', gemId: 'poe1_fireball', level: 20, quality: 0, enabled: true }],
            },
            {
              id: 'sg_disc',
              label: 'Discipline',
              enabled: true,
              gems: [{ instanceId: 'g_disc', gemId: 'poe1_discipline', level: 20, quality: 0, enabled: true }],
            },
          ],
          mainSkillGroupId: 'sg_main',
          config: {
            ...base.config,
            customMods: '10% increased effect of Non-Curse Auras from your Skills per 10 Strength',
          },
        };
      };

      const build0 = makeOmniStageBuild(0);
      const build0NoFlask: Build = { ...build0, activeFlaskSlots: {} };
      const build100 = makeOmniStageBuild(100);
      const build1000 = makeOmniStageBuild(1000);
      const setup0 = runCalcSetup(build0);
      const setup1000 = runCalcSetup(build1000);
      const out0 = calculateBuild(build0);
      const out0NoFlask = calculateBuild(build0NoFlask);
      const out100 = calculateBuild(build100);
      const out1000 = calculateBuild(build1000);

      // Ranger base Str is 14 in all three cases -> FlaskEffect (10% from floor(14/10)*10) & AuraEffect (10%) are genuinely active and invariant!
      expect(setup0.db.sum('INC', 'FlaskEffect')).toBe(10);
      expect(setup1000.db.sum('INC', 'FlaskEffect')).toBe(10);
      expect(out0.defence.evasion).toBeGreaterThan(out0NoFlask.defence.evasion);
      expect(out0.defence.str).toBe(14);
      expect(out100.defence.str).toBe(14);
      expect(out1000.defence.str).toBe(14);
      expect(out100.defence.energyShield).toBe(out0.defence.energyShield);
      expect(out1000.defence.energyShield).toBe(out0.defence.energyShield);
      expect(out100.defence.evasion).toBe(out0.defence.evasion);
      expect(out1000.defence.evasion).toBe(out0.defence.evasion);
      // Meanwhile Omniscience all-res scales with +1000 Str (+66% res)
      expect(out1000.defence.fireResist).toBe(out0.defence.fireResist + Math.floor(1000 / 15));

      // F10: Upstream nearest rounding (`Math.round`): 27 * 1.1 = 29.7 -> 30 Omni -> +2% all res (not 29 -> +1%)
      const makeOmniRounding = (flatDex: number, incPct: number) => {
        const base = createEmptyBuild('poe1');
        const omni: Item = {
          id: 'am_omni_f10',
          name: 'Crystallised Omniscience',
          baseName: 'Onyx Amulet',
          rarity: 'UNIQUE',
          slotType: 'Amulet',
          quality: 0,
          implicits: [],
          explicits: [
            'Modifiers to Attributes instead apply to Omniscience',
            '+1% to all Elemental Resistances per 15 Omniscience',
            'Penetrate 1% Elemental Resistances per 15 Omniscience',
          ],
        };
        return calculateBuild({
          ...base,
          level: 90,
          classId: 'ranger',
          ascendancyId: 'None',
          items: { [omni.id]: omni },
          equipped: { Amulet: omni.id },
          skills: [
            {
              id: 'sg_main',
              label: 'Fireball',
              enabled: true,
              gems: [{ instanceId: 'g_fb', gemId: 'poe1_fireball', level: 20, quality: 0, enabled: true }],
            },
          ],
          mainSkillGroupId: 'sg_main',
          config: {
            ...base.config,
            customMods: `+${flatDex} to Dexterity\n${incPct}% increased Dexterity`,
          },
        });
      };
      // 27 * 1.10 = 29.7 -> rounds to 30 -> -60 + 2 = -58 Fire Resist
      expect(makeOmniRounding(27, 10).defence.fireResist).toBe(-58);
      // 25 * 1.18 = 29.5 -> rounds to 30 -> -60 + 2 = -58 Fire Resist
      expect(makeOmniRounding(25, 18).defence.fireResist).toBe(-58);
      // 26 * 1.13 = 29.38 -> rounds to 29 -> -60 + 1 = -59 Fire Resist
      expect(makeOmniRounding(26, 13).defence.fireResist).toBe(-59);

      // F12: Distinct same-source `15% more Attributes` lines must NOT collapse; each applies once across Str/Dex/Int
      const dbOne = new ModDB();
      dbOne.addMods(parseModLines(['15% more Attributes'], 'SameSource', { game: 'poe1' }));
      expect(dbOne.more('Str')).toBeCloseTo(1.15, 6);
      expect(dbOne.moreOmni(['Str', 'Dex', 'Int'])).toBeCloseTo(1.15, 6);

      const dbTwo = new ModDB();
      dbTwo.addMods(
        parseModLines(['15% more Attributes', '15% more Attributes'], 'SameSource', { game: 'poe1' }),
      );
      expect(dbTwo.more('Str')).toBeCloseTo(1.32, 6);
      expect(dbTwo.moreOmni(['Str', 'Dex', 'Int'])).toBeCloseTo(1.32, 6);
    });

    it('F4 & F5: Multi-link Gloves evaluate scope on chosen active skill (not activeCandidates[0]) and select one complete winning support source per upstream addBestSupport', () => {
      const base = createEmptyBuild('poe1');

      // F4: Scoped `Socketed Spell Gems are Supported by Level 20 Faster Casting` across gem ordering & selection
      const spellGloves: Item = {
        id: 'gloves_f4',
        name: 'Spell Gloves',
        baseName: 'Sorcerer Gloves',
        rarity: 'RARE',
        slotType: 'Gloves',
        quality: 0,
        implicits: [],
        explicits: ['Socketed Spell Gems are Supported by Level 20 Faster Casting'],
      };
      const runOrder = (gemIds: string[], mainActiveSkillIndex: number) =>
        calculateBuild({
          ...base,
          level: 90,
          classId: 'witch',
          ascendancyId: 'None',
          items: { [spellGloves.id]: spellGloves },
          equipped: { Gloves: spellGloves.id },
          skills: [
            {
              id: 'sg_gloves',
              label: 'Gloves',
              enabled: true,
              slot: 'Gloves',
              mainActiveSkillIndex,
              gems: gemIds.map((gemId, idx) => ({
                instanceId: `g_${idx}`,
                gemId,
                level: 20,
                quality: 0,
                enabled: true,
              })),
            },
          ],
          mainSkillGroupId: 'sg_gloves',
        });

      const onlyFireball = runOrder(['poe1_fireball'], 1);
      const cleaveThenFireballPick2 = runOrder(['poe1_cleave', 'poe1_fireball'], 2);
      const fireballThenCleavePick1 = runOrder(['poe1_fireball', 'poe1_cleave'], 1);
      expect(cleaveThenFireballPick2.offence.speed).toBe(onlyFireball.offence.speed);
      expect(cleaveThenFireballPick2.offence.totalDps).toBe(onlyFireball.offence.totalDps);
      expect(fireballThenCleavePick1.offence.speed).toBe(onlyFireball.offence.speed);

      // F5: addBestSupport — item Lv20 Q0 vs physical Lv10 Q0 (+2 Support), Lv10 Q20, Lv18 Q20 (+2), Lv19 Q0 (+2)
      const runBestSupport = (opts: {
        plusTwoSupport: boolean;
        physicalFc?: { level: number; quality: number };
      }) => {
        const gloves: Item = {
          id: 'gloves_f5',
          name: 'Best Support Gloves',
          baseName: 'Sorcerer Gloves',
          rarity: 'RARE',
          slotType: 'Gloves',
          quality: 0,
          implicits: [],
          explicits: [
            ...(opts.plusTwoSupport ? ['+2 to Level of Socketed Support Gems'] : []),
            'Socketed Gems are Supported by Level 20 Faster Casting',
          ],
        };
        const gems = [
          { instanceId: 'g_fb', gemId: 'poe1_fireball', level: 20, quality: 0, enabled: true },
          ...(opts.physicalFc
            ? [
                {
                  instanceId: 'g_fc',
                  gemId: 'poe1_supportfastercasting',
                  level: opts.physicalFc.level,
                  quality: opts.physicalFc.quality,
                  enabled: true,
                },
              ]
            : []),
        ];
        return calculateBuild({
          ...base,
          level: 90,
          classId: 'witch',
          ascendancyId: 'None',
          items: { [gloves.id]: gloves },
          equipped: { Gloves: gloves.id },
          skills: [{ id: 'sg_f5', label: 'Gloves', enabled: true, slot: 'Gloves', gems }],
          mainSkillGroupId: 'sg_f5',
        });
      };

      const itemOnlyLv20Q0 = runBestSupport({ plusTwoSupport: true });
      const withPhysLv10Q0Plus2 = runBestSupport({
        plusTwoSupport: true,
        physicalFc: { level: 10, quality: 0 },
      });
      const withPhysLv10Q20 = runBestSupport({
        plusTwoSupport: false,
        physicalFc: { level: 10, quality: 20 },
      });
      const withPhysLv18Q20Plus2 = runBestSupport({
        plusTwoSupport: true,
        physicalFc: { level: 18, quality: 20 },
      });
      const withPhysLv19Q0Plus2 = runBestSupport({
        plusTwoSupport: true,
        physicalFc: { level: 19, quality: 0 },
      });

      // Item Lv20 Q0 MUST win cleanly without inheriting +2 level (Lv22) or physical Q20!
      expect(withPhysLv10Q0Plus2.offence.speed).toBe(itemOnlyLv20Q0.offence.speed);
      expect(withPhysLv10Q20.offence.speed).toBe(itemOnlyLv20Q0.offence.speed);
      // Physical Lv18+2 = Lv20 Q20 beats Item Lv20 Q0 on quality tie-break
      expect(withPhysLv18Q20Plus2.offence.speed).toBeGreaterThan(itemOnlyLv20Q0.offence.speed);
      // Physical Lv19+2 = Lv21 Q0 beats Item Lv20 Q0 on level
      expect(withPhysLv19Q0Plus2.offence.speed).toBeGreaterThan(itemOnlyLv20Q0.offence.speed);
    });

    it('F6, F7 & F11: Hollow Form uses calcActionSpeedMod, overcapped Spell Suppression converts before 100% cap, and calcActionSpeedMod aligns with upstream TC cap / MaxReduction / zero floor', () => {
      // F6: PoE 2 Hollow Form channel cadence respects UnaffectedBySlows, ActionSpeedCannotBeReducedBelowBase, MinimumActionSpeed & Reversed Chill
      const poe2Empty = createEmptyBuild('poe2');
      const qstaff: Item = {
        id: 'w_qstaff_f6',
        name: 'Test Quarterstaff',
        baseName: 'Gothic Quarterstaff',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 0,
        implicits: [],
        explicits: ['Adds 20 to 40 Physical Damage'],
        weaponStats: {
          physicalMin: 40,
          physicalMax: 80,
          attacksPerSecond: 1.4,
          critChance: 10,
          weaponType: 'Quarterstaff',
          twoHanded: true,
        },
      };
      const runHollow = (extraCustomMods: string, chilled: boolean) =>
        calculateBuild({
          ...poe2Empty,
          level: 90,
          classId: 'monk',
          ascendancyId: 'None',
          items: { [qstaff.id]: qstaff },
          equipped: { 'Weapon 1': qstaff.id },
          skills: [
            {
              id: 'sg_hf',
              label: 'Hollow Form',
              enabled: true,
              gems: [
                { instanceId: 'g_hf', gemId: 'poe2_hollowform', level: 20, quality: 0, enabled: true },
                { instanceId: 'g_wa', gemId: 'poe2_whirlingassault', level: 20, quality: 0, enabled: true },
              ],
            },
          ],
          mainSkillGroupId: 'sg_hf',
          config: {
            ...poe2Empty.config,
            customMods: extraCustomMods,
            rawInputs: {
              hollowFormChannelDps: true,
              ...(chilled ? { conditionChilled: true, conditionChilledEffect: 30 } : {}),
            },
          },
        });

      const hfNeutral = runHollow('', false);
      const hfChilled = runHollow('', true);
      const hfNoSlows = runHollow('Your speed is unaffected by Slows', true);
      const hfMinBase = runHollow('Action Speed cannot be modified to below Base Value', true);
      const hfReversed = runHollow('The Effect of Chill on you is reversed', true);

      expect(hfChilled.offence.speed / hfNeutral.offence.speed).toBeCloseTo(0.7, 2);
      expect(hfNoSlows.offence.speed).toBeCloseTo(hfNeutral.offence.speed, 4);
      expect(hfMinBase.offence.speed).toBeCloseTo(hfNeutral.offence.speed, 4);
      expect(hfReversed.offence.speed / hfNeutral.offence.speed).toBeCloseTo(1.3, 2);

      // F7: Overcapped 200% Spell Suppression converts to 100% Elemental Ailment Avoidance before clamping
      const poe1Base = createSamplePoe1Build();
      const runSuppChill = (customMods: string) =>
        calculateBuild({
          ...poe1Base,
          config: {
            ...poe1Base.config,
            customMods,
            rawInputs: { conditionChilled: true, conditionChilledEffect: 30 },
          },
        });
      const neutralPoe1 = calculateBuild(poe1Base);
      const supp200 = runSuppChill(
        '200% chance to Suppress Spell Damage\nModifiers to Chance to Suppress Spell Damage also apply to Chance to Avoid Elemental Ailments at 50% of their Value',
      );
      const supp100 = runSuppChill(
        '100% chance to Suppress Spell Damage\nModifiers to Chance to Suppress Spell Damage also apply to Chance to Avoid Elemental Ailments at 50% of their Value',
      );
      const supp150PlusAvoid25 = runSuppChill(
        '150% chance to Suppress Spell Damage\n+25% chance to Avoid Elemental Ailments\nModifiers to Chance to Suppress Spell Damage also apply to Chance to Avoid Elemental Ailments at 50% of their Value',
      );
      expect(supp200.offence.speed).toBe(neutralPoe1.offence.speed);
      expect(supp100.offence.speed / neutralPoe1.offence.speed).toBeCloseTo(0.7, 2);
      expect(supp150PlusAvoid25.offence.speed).toBe(neutralPoe1.offence.speed);

      // F11: calcActionSpeedMod exact upstream parity (zero floor, TC cap -75, MaximumActionSpeedReduction, PoE2 UnaffectedBySlows)
      const dbZero = new ModDB();
      dbZero.addMod({ name: 'ActionSpeed', type: 'INC', value: -100, flags: 0, keywordFlags: 0, source: 'test' });
      expect(calcActionSpeedMod(dbZero, 'poe1')).toBe(0);

      const dbTc20 = new ModDB();
      dbTc20.addMod({ name: 'TemporalChainsActionSpeed', type: 'INC', value: -20, flags: 0, keywordFlags: 0, source: 'TC' });
      expect(calcActionSpeedMod(dbTc20, 'poe1')).toBeCloseTo(0.8, 6);

      const dbTc90 = new ModDB();
      dbTc90.addMod({ name: 'TemporalChainsActionSpeed', type: 'INC', value: -90, flags: 0, keywordFlags: 0, source: 'TC' });
      expect(calcActionSpeedMod(dbTc90, 'poe1')).toBeCloseTo(0.25, 6); // capped at -75%

      const dbMaxRed = new ModDB();
      dbMaxRed.addMod({ name: 'ActionSpeed', type: 'INC', value: 30, flags: 0, keywordFlags: 0, source: 'test' });
      dbMaxRed.addMod({ name: 'MaximumActionSpeedReduction', type: 'MAX', value: 8, flags: 0, keywordFlags: 0, source: 'test' });
      expect(calcActionSpeedMod(dbMaxRed, 'poe1')).toBeCloseTo(0.92, 6);

      const dbPoe2NoSlows = new ModDB();
      dbPoe2NoSlows.addMod({ name: 'UnaffectedBySlows', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: 'Pathfinder' });
      dbPoe2NoSlows.addMod({ name: 'ActionSpeed', type: 'INC', value: -30, flags: 0, keywordFlags: 0, source: 'Chill' });
      dbPoe2NoSlows.addMod({ name: 'ActionSpeed', type: 'INC', value: 20, flags: 0, keywordFlags: 0, source: 'Reverse' });
      dbPoe2NoSlows.addMod({ name: 'TemporalChainsActionSpeed', type: 'INC', value: -25, flags: 0, keywordFlags: 0, source: 'TC' });
      expect(calcActionSpeedMod(dbPoe2NoSlows, 'poe2')).toBeCloseTo(1.2, 6);
    });

    it('R2-1 & R2-2: Non-main gem quality is strictly invariant across main-skill switching (The Squire, item-granted Enhance, duplicate PoE2 Dialla\'s Desire), and prototype-named runes never throw', () => {
      // R2-1A: The Squire bridges Lv4 Enhance (+24% Q) from Weapon 2 to Main Hand Wand Fireball regardless of selected main group
      const poe1Base = createEmptyBuild('poe1');
      const wand: Item = {
        id: 'w1_wand',
        name: 'Test Wand',
        baseName: 'Prophecy Wand',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        sockets: 'W-W-W',
        quality: 0,
        implicits: [],
        explicits: [],
      };
      const squire: Item = {
        id: 'w2_squire',
        name: 'The Squire',
        baseName: 'Elegant Round Shield',
        rarity: 'UNIQUE',
        slotType: 'Weapon 2',
        sockets: 'W-W-W',
        quality: 0,
        implicits: [],
        explicits: ['Socketed Support Gems can also Support Skills from your Main Hand'],
      };
      const enhanceGloves: Item = {
        id: 'gloves_item_enh',
        name: 'Enhance Gloves',
        baseName: 'Sorcerer Gloves',
        rarity: 'RARE',
        slotType: 'Gloves',
        sockets: 'W-W-W-W',
        quality: 0,
        implicits: [],
        explicits: ['Socketed Gems are Supported by Level 3 Enhance'],
      };
      const makeSquireAndGlovesBuild = (mainSkillGroupId: string): Build => ({
        ...poe1Base,
        level: 90,
        classId: 'witch',
        ascendancyId: 'None',
        items: { [wand.id]: wand, [squire.id]: squire, [enhanceGloves.id]: enhanceGloves },
        equipped: { 'Weapon 1': wand.id, 'Weapon 2': squire.id, Gloves: enhanceGloves.id },
        skills: [
          {
            id: 'sg_mainhand',
            label: 'Main Hand Fireball',
            enabled: true,
            slot: 'Weapon 1',
            gems: [{ instanceId: 'fb_mainhand', gemId: 'poe1_fireball', level: 20, quality: 20, enabled: true }],
          },
          {
            id: 'sg_squire',
            label: 'The Squire Enhance',
            enabled: true,
            slot: 'Weapon 2',
            gems: [{ instanceId: 'enh_squire', gemId: 'poe1_supportenhance', level: 4, quality: 0, enabled: true }],
          },
          {
            id: 'sg_gloves_enh',
            label: 'Gloves Fireball',
            enabled: true,
            slot: 'Gloves',
            gems: [{ instanceId: 'fb_gloves', gemId: 'poe1_fireball', level: 20, quality: 20, enabled: true }],
          },
          {
            id: 'sg_arc_helm',
            label: 'Helmet Arc',
            enabled: true,
            slot: 'Helmet',
            gems: [{ instanceId: 'arc_helm', gemId: 'poe1_arc', level: 20, quality: 20, enabled: true }],
          },
        ],
        mainSkillGroupId,
      });

      const outMainHand = calculateBuild(makeSquireAndGlovesBuild('sg_mainhand'));
      const outGloves = calculateBuild(makeSquireAndGlovesBuild('sg_gloves_enh'));
      const outArc = calculateBuild(makeSquireAndGlovesBuild('sg_arc_helm'));

      // Strict main-skill-switch invariance: The Squire (+24Q) & item-granted Lv3 Enhance (+16Q) stay identical regardless of which group is main!
      expect(outMainHand.offence.mainSkillQuality).toBe(44);
      expect(outMainHand.offence.activeGemQualityBonusByInstanceId?.['fb_mainhand']).toBe(24);
      expect(outArc.offence.activeGemQualityBonusByInstanceId?.['fb_mainhand']).toBe(24);

      expect(outGloves.offence.mainSkillQuality).toBe(36);
      expect(outGloves.offence.activeGemQualityBonusByInstanceId?.['fb_gloves']).toBe(16);
      expect(outArc.offence.activeGemQualityBonusByInstanceId?.['fb_gloves']).toBe(16);

      // R2-1C: PoE 2 duplicate Dialla's Desire instances deduplicate identically whether Spark is main or non-main
      const poe2Empty = createEmptyBuild('poe2');
      const makeDupDiallaBuild = (mainSkillGroupId: string): Build => ({
        ...poe2Empty,
        level: 90,
        classId: 'sorceress',
        ascendancyId: 'None',
        skills: [
          {
            id: 'sg_spark_dup',
            label: 'Spark Duplicate Dialla',
            enabled: true,
            gems: [
              { instanceId: 'spark_dup', gemId: 'poe2_spark', level: 20, quality: 20, enabled: true },
              { instanceId: 'dialla_1', gemId: 'poe2_diallasdesiresupport', level: 1, quality: 0, enabled: true },
              { instanceId: 'dialla_2', gemId: 'poe2_diallasdesiresupport', level: 1, quality: 0, enabled: true },
            ],
          },
          {
            id: 'sg_fb_other',
            label: 'Flameblast',
            enabled: true,
            gems: [{ instanceId: 'fb_other', gemId: 'poe2_flameblast', level: 20, quality: 20, enabled: true }],
          },
        ],
        mainSkillGroupId,
      });
      const sparkMain = calculateBuild(makeDupDiallaBuild('sg_spark_dup'));
      const fbMain = calculateBuild(makeDupDiallaBuild('sg_fb_other'));
      const expectedSingleDiallaBonus = (sparkMain.offence.mainSkillQuality ?? 20) - 20;
      expect(expectedSingleDiallaBonus).toBeGreaterThan(0);
      expect(sparkMain.offence.activeGemQualityBonusByInstanceId?.['spark_dup']).toBe(expectedSingleDiallaBonus);
      expect(fbMain.offence.activeGemQualityBonusByInstanceId?.['spark_dup']).toBe(expectedSingleDiallaBonus);

      // R2-2: Unknown rune names matching Object.prototype keys (`constructor`, `toString`, `__proto__`, `hasOwnProperty`) must never throw
      for (const protoRune of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
        const rawText = [
          'Rarity: RARE',
          'Proto Test Robe',
          'Silk Robe',
          'Sockets: S',
          `Rune: ${protoRune}`,
          'Implicits: 0',
          '+40 to maximum Life',
        ].join('\n');
        const parsed = parseItemText(rawText, 'poe2');
        expect(parsed).not.toBeNull();
        const itemWithProto: Item = { ...parsed!, id: `proto_${protoRune}`, runes: [protoRune], rawText };
        const protoOut = calculateBuild({
          ...poe2Empty,
          level: 90,
          classId: 'sorceress',
          ascendancyId: 'None',
          items: { [itemWithProto.id]: itemWithProto },
          equipped: { 'Body Armour': itemWithProto.id },
          skills: [
            {
              id: 'sg_sp',
              label: 'Spark',
              enabled: true,
              gems: [{ instanceId: 'g_sp', gemId: 'poe2_spark', level: 20, quality: 0, enabled: true }],
            },
          ],
          mainSkillGroupId: 'sg_sp',
        });
        expect(Number.isFinite(protoOut.defence.life)).toBe(true);
        expect(protoOut.defence.life).toBeGreaterThan(0);
      }
    });

    it('R3-1 & R3-2: PoE 2 persistent buff skills (Ghost Dance / Grim Feast + Dialla\'s Desire) and PoE 1 main-selected Auras (Discipline + Enhance + Spell Slot Q) retain exact invariant quality bonuses', () => {
      // R3-1: PoE 2 Ghost Dance & Grim Feast (`isAuraOrBuff: true`) linked to Dialla's Desire
      // must keep their +5% support quality (matching Spirit reservation 22 at 25Q) whether
      // enabled or disabled and with or without global skill quality.
      const poe2Empty = createEmptyBuild('poe2');
      const runPoe2Persistent = (opts: { ghostEnabled: boolean; globalQualityPct: number }) =>
        calculateBuild({
          ...poe2Empty,
          level: 90,
          classId: 'sorceress',
          ascendancyId: 'None',
          skills: [
            {
              id: 'sg_spark',
              label: 'Spark',
              enabled: true,
              gems: [{ instanceId: 'g_spark', gemId: 'poe2_spark', level: 20, quality: 20, enabled: true }],
            },
            {
              id: 'sg_ghost',
              label: 'Ghost Dance',
              enabled: true,
              gems: [
                { instanceId: 'g_ghost', gemId: 'poe2_ghostdance', level: 20, quality: 20, enabled: opts.ghostEnabled },
                { instanceId: 'g_gd_dialla', gemId: 'poe2_diallasdesiresupport', level: 1, quality: 0, enabled: true },
              ],
            },
            {
              id: 'sg_grim',
              label: 'Grim Feast',
              enabled: true,
              gems: [
                { instanceId: 'g_grim', gemId: 'poe2_grimfeast', level: 20, quality: 20, enabled: true },
                { instanceId: 'g_gf_dialla', gemId: 'poe2_diallasdesiresupport', level: 1, quality: 0, enabled: true },
              ],
            },
          ],
          mainSkillGroupId: 'sg_spark',
          config: {
            ...poe2Empty.config,
            customMods: opts.globalQualityPct > 0 ? `+${opts.globalQualityPct}% to Quality of all Skills` : '',
          },
        });

      const poe2NoGlobal = runPoe2Persistent({ ghostEnabled: true, globalQualityPct: 0 });
      expect(poe2NoGlobal.offence.activeGemQualityBonusByInstanceId?.['g_ghost']).toBe(5);
      expect(poe2NoGlobal.offence.activeGemQualityBonusByInstanceId?.['g_grim']).toBe(5);
      // Ghost Dance Spirit reservation (30 * 0.9 / 1.25 = 21.6 -> ceil = 22) matches 25Q; Grim Feast is 30 * 0.9 = 27
      expect(poe2NoGlobal.defence.spiritReserved).toBeGreaterThanOrEqual(22);

      // Single Ghost Dance group check for exact Spirit reservation = 22 matching 25Q
      const ghostOnlyOut = calculateBuild({
        ...poe2Empty,
        level: 90,
        classId: 'sorceress',
        ascendancyId: 'None',
        skills: [
          {
            id: 'sg_spark',
            label: 'Spark',
            enabled: true,
            gems: [{ instanceId: 'g_spark', gemId: 'poe2_spark', level: 20, quality: 20, enabled: true }],
          },
          {
            id: 'sg_ghost',
            label: 'Ghost Dance',
            enabled: true,
            gems: [
              { instanceId: 'g_ghost', gemId: 'poe2_ghostdance', level: 20, quality: 20, enabled: true },
              { instanceId: 'g_gd_dialla', gemId: 'poe2_diallasdesiresupport', level: 1, quality: 0, enabled: true },
            ],
          },
        ],
        mainSkillGroupId: 'sg_spark',
      });
      expect(ghostOnlyOut.defence.spiritReserved).toBe(22);
      expect(ghostOnlyOut.offence.activeGemQualityBonusByInstanceId?.['g_ghost']).toBe(5);

      const poe2DisabledAndGlobal = runPoe2Persistent({ ghostEnabled: false, globalQualityPct: 5 });
      expect(poe2DisabledAndGlobal.offence.activeGemQualityBonusByInstanceId?.['g_ghost']).toBe(10);
      expect(poe2DisabledAndGlobal.offence.activeGemQualityBonusByInstanceId?.['g_grim']).toBe(10);

      // R3-2: PoE 1 Discipline (20Q + Lv4 Enhance +24 + Helmet Spell +10 + Global +5 = 59Q / bonus 39)
      // must NEVER drop to Default Attack's 49Q (bonus 29) when Discipline is selected as mainSkillGroupId!
      const poe1Empty = createEmptyBuild('poe1');
      const spellHelm: Item = {
        id: 'helm_disc_spell_q',
        name: 'Spell Quality Circlet',
        baseName: 'Hubris Circlet',
        rarity: 'RARE',
        slotType: 'Helmet',
        sockets: 'W-W-W-W',
        quality: 0,
        implicits: [],
        explicits: ['+10% to Quality of Socketed Spell Gems'],
      };
      const makeDiscBuild = (mainSkillGroupId: string): Build => ({
        ...poe1Empty,
        level: 90,
        classId: 'witch',
        ascendancyId: 'None',
        items: { [spellHelm.id]: spellHelm },
        equipped: { Helmet: spellHelm.id },
        skills: [
          {
            id: 'sg_fb',
            label: 'Fireball',
            enabled: true,
            gems: [{ instanceId: 'g_fb', gemId: 'poe1_fireball', level: 20, quality: 20, enabled: true }],
          },
          {
            id: 'sg_disc',
            label: 'Discipline',
            enabled: true,
            slot: 'Helmet',
            gems: [
              { instanceId: 'g_disc', gemId: 'poe1_discipline', level: 20, quality: 20, enabled: true },
              { instanceId: 'g_enh', gemId: 'poe1_supportenhance', level: 4, quality: 0, enabled: true },
            ],
          },
        ],
        mainSkillGroupId,
        config: {
          ...poe1Empty.config,
          customMods: '+5% to Quality of all Skill Gems',
        },
      });

      const fbSelected = calculateBuild(makeDiscBuild('sg_fb'));
      const discSelected = calculateBuild(makeDiscBuild('sg_disc'));

      expect(fbSelected.offence.activeGemQualityBonusByInstanceId?.['g_disc']).toBe(39);
      expect(discSelected.offence.activeGemQualityBonusByInstanceId?.['g_disc']).toBe(39);
      expect(discSelected.offence.activeGemQualityBonusByInstanceId?.['g_fb']).toBe(5);
    });

    it('parses allies-within-metres Elemental Resistances, combines Purity base+quality before AuraEffect, and applies per-skill increased Reservation with upstream summed-percent ceiling', () => {
      const poe1Base = createSamplePoe1Build();
      const twwtJewel: Item = {
        id: 'twwt_synth',
        name: 'That Which Was Taken',
        baseName: 'Crimson Jewel',
        rarity: 'UNIQUE',
        slotType: 'Any',
        quality: 0,
        implicits: [],
        explicits: ['You and Allies within 6 metres have +19% to Elemental Resistances'],
      };
      const hatredBow = makeWeapon({
        id: 'bow_hatred_res',
        name: 'Synthetic Reservation Bow',
        baseName: 'Spine Bow',
        quality: 0,
        weaponStats: {
          weaponType: 'Bow',
          twoHanded: true,
          physicalMin: 50,
          physicalMax: 100,
          attacksPerSecond: 1.4,
          critChance: 6.5,
        },
        explicits: ['Hatred has 50% increased Reservation'],
      });
      const buildWithout: Build = {
        ...poe1Base,
        level: 90,
        classId: 'Ranger',
        ascendancyId: 'None',
        bandit: 'None',
        items: {},
        equipped: {},
        tree: { ...poe1Base.tree, allocatedNodeIds: [50459], socketedJewels: {}, nodeOverrides: {} },
        skills: [
          {
            id: 'sg_auras',
            label: 'Auras',
            enabled: true,
            gems: [
              { instanceId: 'g_pof', gemId: 'poe1_purityoffire', level: 21, quality: 20, enabled: true },
              { instanceId: 'g_hatred', gemId: 'poe1_hatred', level: 21, quality: 0, enabled: true },
              { instanceId: 'g_hop', gemId: 'poe1_heraldofpurity', level: 21, quality: 20, enabled: true },
              { instanceId: 'g_enl', gemId: 'poe1_supportawakenedenlighten', level: 5, quality: 20, enabled: true },
            ],
          },
        ],
        mainSkillGroupId: 'sg_auras',
        config: {
          ...poe1Base.config,
          usePowerCharges: false,
          useFrenzyCharges: false,
          useEnduranceCharges: false,
          onslaught: false,
          enemyShocked: false,
          shockValue: 0,
          customMods: '6% increased effect of Non-Curse Auras from your Skills\n42% increased Mana Reservation Efficiency of Skills\nHatred has 100% increased Mana Reservation Efficiency',
        },
      };
      const resWithout = calculateBuild(buildWithout);
      // Purity of Fire Lv.21 (42% base) + Q20 (10% quality) = 52%, scaled by 6% AuraEffect -> floor(52 * 1.06) = 55% (not 44 + 10 = 54%).
      // Campaign penalty -60% + 55% = -5% Fire Resistance.
      expect(resWithout.defence.fireResist).toBe(-5);

      // Adding That Which Was Taken (+19% to Elemental Resistances for you and allies within 6m) raises all 3 ele resists by +19%.
      const buildWithJewelAndBow: Build = {
        ...buildWithout,
        items: { [twwtJewel.id]: twwtJewel, [hatredBow.id]: hatredBow },
        equipped: { 'Weapon 1': hatredBow.id },
        tree: { ...buildWithout.tree, allocatedNodeIds: [50459, 60735], socketedJewels: { 60735: twwtJewel.id } },
      };
      const resWith = calculateBuild(buildWithJewelAndBow);
      expect(resWith.defence.fireResist).toBe(14);
      expect(resWith.defence.coldResist).toBe(-41);
      expect(resWith.defence.lightningResist).toBe(-41);
      // Hatred has 50% increased Reservation raises Hatred's reservation by 1.5x before efficiency division.
      expect(resWith.defence.manaUnreserved).toBeLessThan(resWithout.defence.manaUnreserved);
      // Verify summed-percent ceiling (`CalcPerform.lua:576`):
      // Purity of Fire 35*0.84/1.42 = 20.70%, HoP 25*0.84/1.42 = 14.79%, Hatred 50*0.84*1.5/2.42 = 26.03% -> sum = 61.52%.
      const expectedManaReserved = Math.ceil(resWith.defence.mana * (61.52 / 100) - 1e-9);
      expect(resWith.defence.mana - resWith.defence.manaUnreserved).toBe(expectedManaReserved);
    });

    it('does not double-scale baked Tempering Orb explicit modifier magnitudes on imported weapons without Unique ID, while still scaling Crafted: true items', () => {
      const bakedRawText = [
        'Rarity: RARE',
        'Synthetic Tempered Bow',
        'Spine Bow',
        'Quality: 30',
        'Implicits: 2',
        '25% reduced Explicit Critical Modifier magnitudes',
        '10% increased Explicit Physical Modifier magnitudes',
        '300% increased Physical Damage',
        'Adds 50 to 100 Physical Damage',
        '23% increased Critical Strike Chance',
      ].join('\n');
      const bakedBow: Item = {
        id: 'baked_bow',
        name: 'Synthetic Tempered Bow',
        baseName: 'Spine Bow',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 30,
        localStatsPrecomputed: false,
        weaponStats: {
          weaponType: 'Bow',
          twoHanded: true,
          physicalMin: 38,
          physicalMax: 115,
          attacksPerSecond: 1.4,
          critChance: 6.5,
        },
        implicits: [
          '25% reduced Explicit Critical Modifier magnitudes',
          '10% increased Explicit Physical Modifier magnitudes',
        ],
        explicits: [
          '300% increased Physical Damage',
          'Adds 50 to 100 Physical Damage',
          '23% increased Critical Strike Chance',
        ],
        rawText: bakedRawText,
      };
      const resolvedBaked = resolveItemEffectiveStats(bakedBow, 'poe1');
      // Baked numbers must NOT be re-scaled:
      // PhysMin = round((38 + 50) * (1 + 3.00) * 1.30) = 458, PhysMax = round((115 + 100) * 4.00 * 1.30) = 1118
      // Crit = round(6.5 * 1.23 * 100) / 100 = 8.0
      expect(resolvedBaked.weaponStats?.physicalMin).toBe(458);
      expect(resolvedBaked.weaponStats?.physicalMax).toBe(1118);
      expect(resolvedBaked.weaponStats?.critChance).toBe(8);

      // Crafted: true items MUST still apply Tempering Orb explicit modifier magnitudes (`Item.lua:1413`).
      const craftedBow: Item = {
        ...bakedBow,
        id: 'crafted_bow',
        rawText: bakedRawText.replace('Quality: 30', 'Crafted: true\nQuality: 30'),
      };
      const resolvedCrafted = resolveItemEffectiveStats(craftedBow, 'poe1');
      expect(resolvedCrafted.weaponStats?.physicalMin).toBeGreaterThan(resolvedBaked.weaponStats!.physicalMin);
      expect(resolvedCrafted.weaponStats?.critChance).toBeLessThan(resolvedBaked.weaponStats!.critChance);
    });

    it('aligns PoE 1 Momentum average stacks (2 default, honoring explicit config) and conditionEnemyShocked with shockValue=0 (condition only, no fake 15% DamageTaken)', () => {
      const poe1Base = createSamplePoe1Build();
      const plainBow = makeWeapon({
        id: 'plain_bow_ms',
        name: 'Plain Bow',
        baseName: 'Spine Bow',
        quality: 0,
        weaponStats: {
          weaponType: 'Bow',
          twoHanded: true,
          physicalMin: 100,
          physicalMax: 200,
          attacksPerSecond: 1.5,
          critChance: 6,
        },
      });
      const mkMomentumBuild = (cfgPatch: Partial<Build['config']>, extraMods = ''): Build => ({
        ...poe1Base,
        level: 90,
        classId: 'Ranger',
        ascendancyId: 'None',
        items: { [plainBow.id]: plainBow },
        equipped: { 'Weapon 1': plainBow.id },
        tree: { ...poe1Base.tree, allocatedNodeIds: [50459], socketedJewels: {}, nodeOverrides: {} },
        skills: [
          {
            id: 'sg_ts',
            label: 'Tornado Shot',
            enabled: true,
            gems: [
              { instanceId: 'g_ts', gemId: 'poe1_tornadoshot', level: 20, quality: 0, enabled: true },
              { instanceId: 'g_mom', gemId: 'poe1_supportmomentum', level: 1, quality: 0, enabled: true },
            ],
          },
        ],
        mainSkillGroupId: 'sg_ts',
        config: {
          ...poe1Base.config,
          usePowerCharges: false,
          useFrenzyCharges: false,
          useEnduranceCharges: false,
          onslaught: false,
          enemyShocked: false,
          shockValue: 0,
          enemyFireResist: 0,
          enemyColdResist: 0,
          enemyLightningResist: 0,
          enemyArmour: 0,
          enemyEvasion: 0,
          rawInputs: {},
          customMods: extraMods,
          ...cfgPatch,
        },
      });

      // Momentum Lv.1 grants 15% Attack Speed per stack. Base APS = 1.5 * 0.8 = 1.2.
      // Upstream PoB 1 default = (3 + 1) / 2 = 2 stacks -> +30% Attack Speed -> 1.2 * 1.30 = 1.56 APS.
      const defaultMom = calculateBuild(mkMomentumBuild({}));
      const explicitThreeMom = calculateBuild(mkMomentumBuild({ rawInputs: { MomentumStacks: 3 } }));
      expect(defaultMom.offence.speed).toBeCloseTo(1.56, 2);
      expect(explicitThreeMom.offence.speed).toBeCloseTo(1.74, 2);

      // PoE 1 enemyShocked=true with shockValue=0 activates `against Shocked Enemies` condition without inventing 15% DamageTaken.
      const unshocked = calculateBuild(mkMomentumBuild({ enemyShocked: false, shockValue: 0 }, '100% increased Critical Strike Chance against Shocked Enemies'));
      const shockedZero = calculateBuild(mkMomentumBuild({ enemyShocked: true, shockValue: 0 }, '100% increased Critical Strike Chance against Shocked Enemies'));
      const shockedTwenty = calculateBuild(mkMomentumBuild({ enemyShocked: true, shockValue: 20 }, '100% increased Critical Strike Chance against Shocked Enemies'));
      expect(shockedZero.offence.critChance).toBeGreaterThan(unshocked.offence.critChance * 1.8);
      // Pre-crit hit damage is unchanged when shockValue=0 (no bogus 15% shock DamageTaken)
      expect(shockedZero.offence.damageByType.Physical.average).toBeCloseTo(unshocked.offence.damageByType.Physical.average, 1);
      // Explicit shockValue=20 applies exact +20% DamageTaken
      expect(shockedTwenty.offence.damageByType.Physical.average / shockedZero.offence.damageByType.Physical.average).toBeCloseTo(1.2, 2);
    });

    it('hydrates self-closing PoE 1 Tattoo <Override dn="..."> entries with empty stats from official TattooPassives data', () => {
      const poe1Base = createSamplePoe1Build();
      const plainBow = makeWeapon({
        id: 'plain_bow_tattoo',
        name: 'Plain Bow',
        baseName: 'Spine Bow',
        quality: 0,
        weaponStats: {
          weaponType: 'Bow',
          twoHanded: true,
          physicalMin: 100,
          physicalMax: 200,
          attacksPerSecond: 1.5,
          critChance: 6,
        },
      });
      const mkTattooBuild = (nodeOverrides: Build['tree']['nodeOverrides']): Build => ({
        ...poe1Base,
        level: 90,
        classId: 'Ranger',
        ascendancyId: 'None',
        items: { [plainBow.id]: plainBow },
        equipped: { 'Weapon 1': plainBow.id },
        tree: {
          ...poe1Base.tree,
          allocatedNodeIds: [50459, 39821, 52904, 444, 45035, 59370],
          socketedJewels: {},
          nodeOverrides,
        },
        skills: [
          {
            id: 'sg_ts',
            label: 'Tornado Shot',
            enabled: true,
            gems: [{ instanceId: 'g_ts', gemId: 'poe1_tornadoshot', level: 20, quality: 0, enabled: true }],
          },
          {
            id: 'sg_mark',
            label: "Sniper's Mark",
            enabled: true,
            gems: [{ instanceId: 'g_sm', gemId: 'poe1_snipers_mark', level: 21, quality: 20, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_ts',
        config: { ...poe1Base.config, enemyShocked: false, shockValue: 0, enemyArmour: 0, enemyEvasion: 0 },
      });

      const noTattoo = calculateBuild(mkTattooBuild({
        52904: { stats: [] },
        444: { stats: [] },
        59370: { stats: [] },
      }));
      // Self-closing `<Override nodeId="..." dn="Tattoo of the Tasalio Scout" />` parses as `{ name, stats: [] }`.
      const threeTasalio = calculateBuild(mkTattooBuild({
        52904: { name: 'Tattoo of the Tasalio Scout', stats: [] },
        444: { name: 'Tattoo of the Tasalio Scout', stats: [] },
        59370: { name: 'Tattoo of the Tasalio Scout', stats: [] },
      }));
      // 3x Tattoo of the Tasalio Scout = +12% Mark Effect -> Sniper's Mark Lv.21 Q20 (35% base) rises from +35% to +39% ProjectileDamageTaken.
      expect(threeTasalio.offence.damageByType.Physical.average / noTattoo.offence.damageByType.Physical.average).toBeCloseTo(1.39 / 1.35, 2);
    });
  });

  describe('PoE 1 3.30 Upstream Alignment Mechanics (Waves 1–3)', () => {
    it('applies Soul of Shakari as -5% Chaos Damage Taken (not +5% Chaos Res), honors resistancePenalty, and matches AffectedBy*of* casing on Purity of Elements', () => {
      const base = createSamplePoe1Build();
      const cleanBuild: Build = {
        ...base,
        level: 90,
        classId: 'Witch',
        ascendancyId: 'None',
        items: {},
        equipped: {},
        tree: { ...base.tree, allocatedNodeIds: [54447], socketedJewels: {} },
        skills: [
          {
            id: 'sg_arc',
            label: 'Arc',
            enabled: true,
            gems: [{ instanceId: 'g_arc', gemId: 'poe1_arc', level: 20, quality: 0, enabled: true }],
          },
          {
            id: 'sg_poe',
            label: 'Purity of Elements',
            enabled: true,
            gems: [{ instanceId: 'g_poe', gemId: 'poe1_purityofelements', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_arc',
        config: {
          ...base.config,
          pantheonMinor: 'None',
          rawInputs: {},
          customMods: '+40% to Chaos Resistance while affected by Purity of Elements',
        },
      };

      const defaultPen = calculateBuild(cleanBuild);
      const act5Pen = calculateBuild({
        ...cleanBuild,
        config: { ...cleanBuild.config, rawInputs: { resistancePenalty: -30 } },
      });
      const act1Pen = calculateBuild({
        ...cleanBuild,
        config: { ...cleanBuild.config, rawInputs: { resistancePenalty: 0 } },
      });
      // Watcher's Eye `while affected by Purity of Elements` (+40% Chaos Res) must apply with default -60 penalty -> -20% Chaos Res
      expect(defaultPen.defence.chaosResist).toBe(-20);
      expect(act5Pen.defence.chaosResist).toBe(10);
      expect(act1Pen.defence.chaosResist).toBe(40);
      expect(act5Pen.defence.fireResist - defaultPen.defence.fireResist).toBe(30);

      // Soul of Shakari must leave Chaos Resist untouched while reducing Chaos Damage Taken by 5%
      const withShakari = calculateBuild({
        ...cleanBuild,
        config: { ...cleanBuild.config, pantheonMinor: 'Shakari' },
      });
      expect(withShakari.defence.chaosResist).toBe(defaultPen.defence.chaosResist);
      const shakariDb = runCalcSetup({
        ...cleanBuild,
        config: { ...cleanBuild.config, pantheonMinor: 'Shakari' },
      }).db;
      expect(shakariDb.sum('INC', 'ChaosDamageTaken')).toBeLessThanOrEqual(-5);
    });

    it('enforces Weapon/Shield conditional tags, Cannot Block Attack/Spell Damage flags, and Main/Off Hand item mod gating', () => {
      const base = createSamplePoe1Build();
      const sword = makeWeapon({
        id: 'sw_main',
        name: 'Plain Sword',
        baseName: 'Jewelled Foil',
        weaponStats: { weaponType: 'Sword', twoHanded: false, physicalMin: 50, physicalMax: 100, attacksPerSecond: 1.6, critChance: 5.5 },
      });
      const offHandWeapon: Item = {
        ...sword,
        id: 'sw_off',
        name: 'Offhand Dagger',
        explicits: ['+15% to all Elemental Resistances while in Off Hand', '+12% to Fire Resistance while in Main Hand'],
      };
      const saffellShield: Item = {
        id: 'sh_saffell',
        name: "Foulborn Saffell's Frame",
        baseName: 'Branded Kite Shield',
        rarity: 'UNIQUE',
        slotType: 'Weapon 2',
        quality: 0,
        armourStats: { armour: 100, energyShield: 30, blockChance: 24 },
        implicits: [],
        explicits: ['Cannot Block Attack Damage', '+20% Chance to Block Spell Damage'],
        localStatsPrecomputed: true,
      };
      const mkBuild = (equipped: Build['equipped'], customMods = ''): Build => ({
        ...base,
        level: 90,
        classId: 'Duelist',
        ascendancyId: 'None',
        bandit: 'None',
        items: { [sword.id]: sword, [offHandWeapon.id]: offHandWeapon, [saffellShield.id]: saffellShield },
        equipped,
        tree: { ...base.tree, allocatedNodeIds: [50986], socketedJewels: {} },
        config: { ...base.config, rawInputs: {}, customMods },
      });

      // Conditional `while holding a Shield` EleRes must NOT apply without a Shield, and MUST apply with a Shield
      const condMod = '+10% to all Elemental Resistances while holding a Shield\n+6% Chance to Block Attack Damage while holding a Shield';
      const noShield = calculateBuild(mkBuild({ 'Weapon 1': sword.id }, condMod));
      const withShield = calculateBuild(mkBuild({ 'Weapon 1': sword.id, 'Weapon 2': saffellShield.id }, condMod));
      expect(noShield.defence.fireResist).toBe(-60);
      expect(withShield.defence.fireResist).toBe(-50);
      // Cannot Block Attack Damage zeroes Attack Block while keeping Spell Block intact
      expect(withShield.defence.blockChance).toBe(0);
      expect(withShield.defence.spellBlockChance).toBe(20);

      // `while in Off Hand` applies ONLY when equipped in Weapon 2, and `while in Main Hand` ONLY in Weapon 1
      const inMain = calculateBuild(mkBuild({ 'Weapon 1': offHandWeapon.id }));
      const inOff = calculateBuild(mkBuild({ 'Weapon 1': sword.id, 'Weapon 2': offHandWeapon.id }));
      expect(inMain.defence.fireResist).toBe(-48);
      expect(inMain.defence.coldResist).toBe(-60);
      expect(inOff.defence.fireResist).toBe(-45);
      expect(inOff.defence.coldResist).toBe(-45);
    });

    it('keeps Impenetrable Shrine Armour & Evasion separate under Iron Reflexes, scales Perfect Guardian Turtle by monster level, and applies Veteran Awareness & Rallying Icon', () => {
      const base = createSamplePoe1Build();
      const evaChest: Item = {
        id: 'chest_eva',
        name: 'Plain Garb',
        baseName: 'Assassin\'s Garb',
        rarity: 'RARE',
        slotType: 'Body Armour',
        quality: 0,
        armourStats: { armour: 200, evasion: 1000 },
        implicits: [],
        explicits: [],
        localStatsPrecomputed: true,
      };
      const irBase: Build = {
        ...base,
        level: 90,
        classId: 'Ranger',
        ascendancyId: 'None',
        bandit: 'None',
        items: { [evaChest.id]: evaChest },
        equipped: { 'Body Armour': evaChest.id },
        tree: { ...base.tree, allocatedNodeIds: [50459, 10661], socketedJewels: {} }, // 10661 = Iron Reflexes
        skills: [
          {
            id: 'sg_guard',
            label: 'Steelskin',
            enabled: true,
            gems: [{ instanceId: 'g_ss', gemId: 'poe1_quickguard', level: 20, quality: 0, enabled: true }],
          },
          {
            id: 'sg_banner',
            label: 'War Banner',
            enabled: true,
            gems: [{ instanceId: 'g_wb', gemId: 'poe1_warbanner', level: 20, quality: 0, enabled: true }],
          },
        ],
        config: {
          ...base.config,
          rawInputs: { buffImpenetrableShrine: true, bannerPlanted: true, bannerValour: 50 },
          customMods: '+10% to all Elemental Resistances and maximum Elemental Resistances while affected by a Non-Vaal Guard Skill\n20% additional Physical Damage Reduction while affected by a Non-Vaal Guard Skill\nBanners also grant +5% to all Elemental Resistances to you and Allies',
        },
      };

      const withShrine = calculateBuild(irBase);
      const withoutShrine = calculateBuild({
        ...irBase,
        config: { ...irBase.config, rawInputs: { bannerPlanted: true, bannerValour: 50 } },
      });
      // Under Iron Reflexes, Impenetrable Shrine grants separate +100% Armour INC and +100% Evasion INC -> converted Evasion gets +200% INC (3x)
      expect(withShrine.defence.armour).toBeGreaterThan(withoutShrine.defence.armour * 2.5);
      // Veteran's Awareness (+10% EleRes & MaxEleRes while affected by Steelskin) + Rallying Icon (+5% EleRes scaled by Valour)
      expect(withShrine.defence.fireMaxResist).toBe(85);
      expect(withShrine.defence.fireResist).toBeGreaterThanOrEqual(-60 + 10 + 5);

      // Perfect Guardian Turtle (`AzmeriTurtleDetermination`) scales exact Base Armour by Raise Spectre monster level
      const mkTurtle = (spectreLevel: number): number => {
        const res = runCalcSetup({
          ...base,
          level: 90,
          classId: 'Witch',
          ascendancyId: 'None',
          items: {},
          equipped: {},
          tree: { ...base.tree, allocatedNodeIds: [54447], socketedJewels: {} },
          skills: [
            {
              id: 'sg_spec',
              label: 'Raise Spectre',
              enabled: true,
              gems: [{ instanceId: 'g_rs', gemId: 'poe1_raisespectre', level: spectreLevel, quality: 0, enabled: true, skillMinion: 'TurtleHigh' }],
            },
          ],
          config: { ...base.config, rawInputs: {} },
        });
        return res.db.sum('BASE', 'Armour');
      };
      expect(mkTurtle(24)).toBe(928);
      expect(mkTurtle(27)).toBe(1111);
    });

    it('resolves Conjoined Spire Totem SkillType alias, Retaliation Cooldown Recovery Rate, and Explosive Arrow Part 1/Part 2 fuse math', () => {
      const base = createSamplePoe1Build();
      // 1. Conjoined Spire (+80% MORE Damage with Totem Skills) on Shockwave Totem of Authority
      const totemBuild: Build = {
        ...base,
        level: 90,
        classId: 'Templar',
        ascendancyId: 'None',
        items: {},
        equipped: {},
        tree: { ...base.tree, allocatedNodeIds: [61525], socketedJewels: {} },
        skills: [
          {
            id: 'sg_totem',
            label: 'Shockwave Totem of Authority',
            enabled: true,
            gems: [{ instanceId: 'g_st', gemId: 'poe1_shockwavetotemaltx', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_totem',
        config: { ...base.config, enemyArmour: 0, rawInputs: {}, customMods: '' },
      };
      const totemPlain = calculateBuild(totemBuild);
      const totemConjoined = calculateBuild({
        ...totemBuild,
        config: { ...totemBuild.config, customMods: 'Skills used by Totems deal 80% more Damage per maximum number of Summoned Totems' },
      });
      expect(totemConjoined.offence.averageHit / totemPlain.offence.averageHit).toBeCloseTo(1.8, 2);

      // 2. Retaliation CDR (`Retaliation Skills have 60% increased Cooldown Recovery Rate`) accelerates Swordstorm speed
      const sword = makeWeapon({
        id: 'sw_retal',
        name: 'Plain Sword',
        baseName: 'Jewelled Foil',
        weaponStats: { weaponType: 'Sword', twoHanded: false, physicalMin: 100, physicalMax: 200, attacksPerSecond: 1.6, critChance: 5.5 },
      });
      const retalBuild: Build = {
        ...base,
        level: 90,
        classId: 'Duelist',
        ascendancyId: 'None',
        items: { [sword.id]: sword },
        equipped: { 'Weapon 1': sword.id, 'Weapon 2': sword.id },
        tree: { ...base.tree, allocatedNodeIds: [50986], socketedJewels: {} },
        skills: [
          {
            id: 'sg_sw',
            label: 'Swordstorm',
            enabled: true,
            gems: [{ instanceId: 'g_sw', gemId: 'poe1_swordstorm', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_sw',
        config: { ...base.config, rawInputs: {}, customMods: '' },
      };
      const retalPlain = calculateBuild(retalBuild);
      const retalFast = calculateBuild({
        ...retalBuild,
        config: { ...retalBuild.config, customMods: 'Retaliation Skills have 60% increased Cooldown Recovery Rate' },
      });
      expect(retalFast.offence.speed / retalPlain.offence.speed).toBeGreaterThan(1.5);

      // 3. Explosive Arrow Part 1 (default max 20 fuses vs explicit 5 fuses) & Part 2 (Maximum Sustainable Fuses)
      const bow = makeWeapon({
        id: 'bow_ea',
        name: 'Plain Bow',
        baseName: 'Short Bow',
        weaponStats: { weaponType: 'Bow', twoHanded: true, physicalMin: 40, physicalMax: 80, attacksPerSecond: 2.0, critChance: 5 },
      });
      const mkEa = (part: number, stageCount?: number): Build => ({
        ...base,
        level: 90,
        classId: 'Ranger',
        ascendancyId: 'None',
        items: { [bow.id]: bow },
        equipped: { 'Weapon 1': bow.id },
        tree: { ...base.tree, allocatedNodeIds: [50459], socketedJewels: {} },
        skills: [
          {
            id: 'sg_ea',
            label: 'Explosive Arrow',
            enabled: true,
            stageCount,
            gems: [{ instanceId: 'g_ea', gemId: 'poe1_explosivearrow', level: 20, quality: 0, enabled: true, skillPart: part }],
          },
        ],
        mainSkillGroupId: 'sg_ea',
        config: { ...base.config, rawInputs: {}, enemyFireResist: 0, enemyArmour: 0, enemyEvasion: 0 },
      });
      const eaPart1Default = calculateBuild(mkEa(1));
      const eaPart1Five = calculateBuild(mkEa(1, 5));
      const eaPart2Sustain = calculateBuild(mkEa(2));
      // Part 1 default uses max stages (20), far larger than explicit 5 stages; Part 2 scales by sustainable fuses (~2 fuses at 2.0 APS * 1.0s)
      expect(eaPart1Default.offence.averageHit).toBeGreaterThan(eaPart1Five.offence.averageHit * 3);
      expect(eaPart2Sustain.offence.averageHit).toBeGreaterThan(0);
      expect(eaPart2Sustain.offence.averageHit).toBeLessThan(eaPart1Default.offence.averageHit);
    });

    it('enforces PoE 1 pure DoT 0% Crit (preserving CritMulti), Instant Buff 0 Speed, Daresso Endurance Charge gate, and Brittle Ground gear gate', () => {
      const base = createSamplePoe1Build();
      // 1. Pure DoT (Wintertide Brand): 0% critChance while keeping critMultiplier >= 150%
      const dotRes = calculateBuild({
        ...base,
        level: 90,
        classId: 'Witch',
        ascendancyId: 'None',
        items: {},
        equipped: {},
        tree: { ...base.tree, allocatedNodeIds: [54447], socketedJewels: {} },
        skills: [
          {
            id: 'sg_wtb',
            label: 'Wintertide Brand',
            enabled: true,
            gems: [{ instanceId: 'g_wtb', gemId: 'poe1_wintertidebrand', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_wtb',
        config: { ...base.config, rawInputs: {}, customMods: '' },
      });
      expect(dotRes.offence.critChance).toBe(0);
      expect(dotRes.offence.critMultiplier).toBeGreaterThanOrEqual(150);

      // 2. Herald of Thunder: 0% base crit, 0 display speed, and Brittle Ground checkbox WITHOUT boots must NOT add +2% base crit
      const brittleBoots: Item = {
        id: 'boots_brittle',
        name: 'Brittle Boots',
        baseName: 'Sorcerer Boots',
        rarity: 'RARE',
        slotType: 'Boots',
        quality: 0,
        implicits: ['While a Unique Enemy is in your Presence, Drops Brittle Ground while moving, lasting 4 seconds'],
        explicits: [],
      };
      const mkHot = (withBoots: boolean, isBoss: 'None' | 'Pinnacle'): Build => ({
        ...base,
        level: 90,
        classId: 'Witch',
        ascendancyId: 'None',
        items: withBoots ? { [brittleBoots.id]: brittleBoots } : {},
        equipped: withBoots ? { Boots: brittleBoots.id } : {},
        tree: { ...base.tree, allocatedNodeIds: [54447], socketedJewels: {} },
        skills: [
          {
            id: 'sg_hot',
            label: 'Herald of Thunder',
            enabled: true,
            gems: [{ instanceId: 'g_hot', gemId: 'poe1_heraldofthunder', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_hot',
        config: {
          ...base.config,
          usePowerCharges: false,
          powerCharges: 0,
          enemyIsBoss: isBoss,
          rawInputs: { conditionEnemyOnBrittleGround: true },
          customMods: '',
        },
      });
      const hotNoBoots = calculateBuild(mkHot(false, 'Pinnacle'));
      const hotBootsNonUnique = calculateBuild(mkHot(true, 'None'));
      const hotBootsUnique = calculateBuild(mkHot(true, 'Pinnacle'));
      const pureInstantBuff = calculateBuild({
        ...base,
        skills: [
          {
            id: 'sg_br',
            label: 'Blood Rage',
            enabled: true,
            gems: [{ instanceId: 'g_br', gemId: 'poe1_bloodrage', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_br',
      });
      expect(pureInstantBuff.offence.speed).toBe(0);
      expect(hotNoBoots.offence.speed).toBe(4);
      expect(hotNoBoots.offence.critChance).toBe(0);
      expect(hotBootsNonUnique.offence.critChance).toBe(0);
      expect(hotBootsUnique.offence.critChance).toBeCloseTo(2, 1);

      // 3. Daresso's Defiance Onslaught requires EnduranceCharge >= 1 even when BeenHitRecently is true
      const sword = makeWeapon({
        id: 'sw_dar',
        name: 'Plain Sword',
        baseName: 'Jewelled Foil',
        weaponStats: { weaponType: 'Sword', twoHanded: false, physicalMin: 50, physicalMax: 100, attacksPerSecond: 1.5, critChance: 5 },
      });
      const daressoChest: Item = {
        id: 'chest_dar',
        name: "Daresso's Defiance",
        baseName: 'Full Dragonscale',
        rarity: 'UNIQUE',
        slotType: 'Body Armour',
        quality: 0,
        implicits: [],
        explicits: ['You gain Onslaught for 5 seconds per Endurance Charge when Hit'],
      };
      const mkDaresso = (useEndurance: boolean): Build => ({
        ...base,
        level: 90,
        classId: 'Duelist',
        ascendancyId: 'None',
        items: { [sword.id]: sword, [daressoChest.id]: daressoChest },
        equipped: { 'Weapon 1': sword.id, 'Body Armour': daressoChest.id },
        tree: { ...base.tree, allocatedNodeIds: [50986], socketedJewels: {} },
        skills: [
          {
            id: 'sg_frenzy',
            label: 'Frenzy',
            enabled: true,
            gems: [{ instanceId: 'g_fr', gemId: 'poe1_frenzy', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_frenzy',
        config: {
          ...base.config,
          onslaught: false,
          useEnduranceCharges: useEndurance,
          enduranceCharges: useEndurance ? 3 : 0,
          rawInputs: { conditionBeenHitRecently: true },
        },
      });
      const darZeroEnd = calculateBuild(mkDaresso(false));
      const darWithEnd = calculateBuild(mkDaresso(true));
      expect(darWithEnd.offence.speed / darZeroEnd.offence.speed).toBeCloseTo(1.2, 2);
    });

    describe('PoE 1 Raise Spiders', () => {
      beforeAll(() => {
        const dataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../apps/web/public/data');
        registerGemsData('poe1', JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-gems.json'), 'utf8')));
        registerTreeData(hydrateCompactTree(JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-tree-3_30.json'), 'utf8'))));
      });
      const gemId = 'poe1_raisespiders';
      function spiders(minionDb = new ModDB(), level = 1) {
        return computeMinionGroupOffence({
          game: 'poe1', minionDb, enemyDb: new ModDB(), enemyConfig: { enemyEvasion: 10143 },
          minionBase: getGemById('poe1', gemId)!.minionBase!,
          gemInst: { gemId, level, fromItem: true, count: 20 },
        });
      }

      it('uses allied monster weapon rolls and Viper Strike poison duration', () => {
        const one = spiders();
        expect(one.perMinion.damageByType.Physical).toMatchObject({ min: 586, max: 879 });
        expect(spiders(undefined, 20).perMinion.damageByType.Physical).toMatchObject({ min: 942, max: 1413 });
        expect(one.perMinion.hitChance).toBe(100);
        expect(one.ailments.poison).toMatchObject({ chancePct: 100, effectiveDurationSec: 4 });
        const db = new ModDB();
        db.addMod({ name: 'Duration', type: 'INC', value: 25, flags: 0, keywordFlags: 0, source: 'Test' });
        db.addMod({ name: 'SkillDuration', type: 'MORE', value: 20, flags: 0, keywordFlags: 0, source: 'Test' });
        expect(spiders(db).ailments.poison.effectiveDurationSec).toBe(6);
        db.addMod({ name: 'AilmentFaster', type: 'INC', value: 20, flags: 0, keywordFlags: 0, source: 'Test' });
        expect(spiders(db).ailments.poison.effectiveDurationSec).toBe(5);
        expect(parseModLine('Damaging Ailments inflicted by Minions deal damage 20% Faster', 'item', { game: 'poe1' }))
          .toContainEqual(expect.objectContaining({ name: 'MinionAilmentFaster', value: 20 }));
        expect(parseModLine('Minions convert 100% of Fire Damage to Chaos Damage', 'item', { game: 'poe1' }))
          .toContainEqual(expect.objectContaining({ name: 'MinionFireDamageConvertToChaos', value: 100 }));
      });

      function spiderBuild() {
        const build = createEmptyBuild('poe1');
        const item = (id: string, name: string, baseName: string, ...explicits: string[]): Item =>
          ({ id, name, baseName, rarity: 'UNIQUE', slotType: 'Any', quality: 0, implicits: [], explicits });
        build.items = {
          fang: item('fang', "Arakaali's Fang", 'Fiend Dagger', 'Trigger Level 1 Raise Spiders on Kill'),
          shield: item('shield', 'The Squire', 'Elegant Round Shield', '+8% to Quality of Socketed Support Gems',
            'Socketed Support Gems can also Support Skills from your Main Hand'),
        };
        build.equipped = { 'Weapon 1': 'fang', 'Weapon 2': 'shield' };
        build.skills = [{ id: 'spiders', label: 'Raise Spiders', enabled: true, slot: 'Weapon 1', includeInFullDps: true,
          gems: [{ instanceId: 'spider', gemId, level: 1, quality: 0, enabled: true, count: 20, fromItem: true }] }];
        build.config = { ...createDefaultConfig(), enemyShocked: false, enemyArmour: 0, rawInputs: { deathmarkDeathmarkActive: true } };
        return { build, item };
      }

      it.each(['poe1_infernalcry', 'poe1_rallyingcry'])('only applies the active copy of %s', cry => {
        const { build, item } = spiderBuild();
        build.activeWeaponSet = 1;
        build.items.fang!.weaponStats = { weaponType: 'Dagger', physicalMin: 100, physicalMax: 150,
          attacksPerSecond: 1.5, critChance: 6, twoHanded: false };
        build.items.swap = item('swap', 'Dagger', 'Fiend Dagger');
        build.equipped['Weapon 1 Swap'] = 'swap';
        const dps = () => calculateBuild(build).offence.totalDps;
        const baseline = dps();
        const group = (slot: 'Weapon 1 Swap' | 'Weapon 2 Swap' | 'Helmet'): Build['skills'][number] => ({
          id: slot, label: cry, slot, enabled: true,
          gems: [{ instanceId: slot, gemId: cry, level: 20, quality: 0, enabled: true }],
        });
        build.skills.push(group('Weapon 1 Swap'), group('Weapon 2 Swap'));
        expect(dps()).toBe(baseline);
        const active = group('Helmet');
        build.skills.push(active);
        const buffed = dps();
        expect(buffed).toBeGreaterThan(baseline);
        active.weaponSets = [2];
        expect(dps()).toBe(baseline);
        active.weaponSets = [1];
        expect(dps()).toBe(buffed);
        active.enabled = false;
        expect(dps()).toBe(baseline);
      });

      it('shows spider speed, base crit and separate hit and poison contributors', () => {
        const { build } = spiderBuild();
        build.config.witheredStacks = 10;
        build.config.rawInputs = { ...build.config.rawInputs, conditionEnemyWithered: true };
        build.config.customMods = 'Minions deal 40% increased Damage';
        build.skills.push({ id: 'supports', label: 'Supports', enabled: true, slot: 'Weapon 2',
          gems: ['sup_minion_damage', 'supportgreatermultistrike'].map(id => ({
            instanceId: id, gemId: 'poe1_' + id, level: id === 'sup_minion_damage' ? 21 : 4, quality: 20, enabled: true,
          })) });
        const { offence, breakdowns } = calculateBuild(build);
        const row = (label: string) => breakdowns.find(r => r.label === label)!;
        expect(offence.effectiveCritMultiplier).toBe(1.015);
        expect(offence.offenceSummary).toMatchObject({ baseCritChance: 5, cannotBeEvaded: true });
        expect(row('Minion Attack Speed')).toMatchObject({ section: 'offence_speed', total: offence.speed });
        expect(row('Minion Critical Strike Chance').total).toBe(offence.critChance);
        expect(row('Minion Critical Strike Multiplier').total).toBe(130);
        expect(row('Minion Hit Chance (%)').total).toBe(100);
        expect(row('Minion Damage Scaling').total).toBeGreaterThan(1);
        const hit = row('Average Hit Damage');
        expect(hit.formulaSteps?.find(s => s.id === 'crit')?.value).toBe('1.015');
        expect(hit.sources).toContainEqual({ source: 'Base', type: 'BASE', value: 130 });
        expect(hit.sources).not.toContainEqual(expect.objectContaining({ source: 'Base', value: 150 }));
        const poison = row('Poison DPS');
        expect(poison.sources.some(s => s.source.startsWith('Withered'))).toBe(true);
        expect(poison.sources.some(s => s.source === 'Minion Repeats (Poison)')).toBe(true);
        expect(poison.sources.some(s => s.source === 'Minion Repeats (Average)')).toBe(false);
        expect(parseFloat(poison.formulaSteps!.find(s => s.id === 'inc')!.value)).toBeGreaterThan(0);
        expect(Number(poison.formulaSteps!.find(s => s.id === 'more')!.value)).toBeGreaterThan(1);
      });

      it('inherits scaled player Accuracy before adding Dexterity and applying minion modifiers', () => {
        const playerDb = new ModDB();
        const minionDb = new ModDB();
        const mod = { flags: 0, keywordFlags: 0, source: 'Test' };
        const evaluate = () => computeMinionGroupOffence({ game: 'poe1', playerDb, minionDb,
          minionBase: getGemById('poe1', gemId)!.minionBase!, gemInst: { gemId, level: 1 },
          enemyDb: new ModDB(), enemyConfig: { enemyEvasion: 10143 } });
        expect(evaluate().perMinion.hitChance).toBe(100);
        playerDb.addMod({ ...mod, name: 'MinionAccuracyEqualsAccuracy', type: 'FLAG', value: true });
        playerDb.addMod({ ...mod, name: 'Accuracy', type: 'BASE', value: 200 });
        const baseline = evaluate();
        playerDb.addMod({ ...mod, name: 'Dex', type: 'BASE', value: 100 });
        const dex = evaluate();
        expect(dex.perMinion.hitChance).toBeGreaterThan(baseline.perMinion.hitChance);
        playerDb.addMod({ ...mod, name: 'Accuracy', type: 'INC', value: 50 });
        expect(evaluate().perMinion.hitChance).toBeGreaterThan(dex.perMinion.hitChance);
        playerDb.addMod({ ...mod, name: 'Accuracy', type: 'MORE', value: 20 });
        playerDb.addMod({ ...mod, name: 'Accuracy', type: 'BASE', value: 200, source: 'Dexterity (100)' });
        minionDb.addMod({ ...mod, name: 'Accuracy', type: 'BASE', value: 40 });
        minionDb.addMod({ ...mod, name: 'Accuracy', type: 'INC', value: 50 });
        expect(evaluate().breakdownContext?.accuracyRating).toBe((360 + 200 + 40) * 1.5);
        playerDb.addMod({ ...mod, name: 'Accuracy', type: 'OVERRIDE', value: 100 });
        expect(evaluate().breakdownContext?.accuracyRating).toBe(210);
        minionDb.addMod({ ...mod, name: 'Accuracy', type: 'OVERRIDE', value: 120 });
        expect(evaluate().breakdownContext?.accuracyRating).toBe(120);
      });

      it('inherits player Dexterity once and scales non-Dex Accuracy in full builds', () => {
        const { build } = spiderBuild();
        build.config.enemyEvasion = 10143;
        build.config.customMods = '+200 to Accuracy Rating';
        expect(calculateBuild(build).offence.hitChance).toBe(100);
        const original = getGemsForGame('poe1');
        const inherited: CompiledGemMod = { name: 'MinionAccuracyEqualsAccuracy', type: 'FLAG', value: true,
          flags: 0, keywordFlags: 0 };
        setRegisteredGems('poe1', original.map(g => g.id === gemId
          ? { ...g, compiledMods: [...(g.compiledMods ?? []), inherited] } : g));
        try {
          const base = calculateBuild(build).offence;
          build.config.customMods += '\n+100 to Dexterity';
          const dex = calculateBuild(build).offence;
          expect(dex.hitChance).toBeGreaterThan(base.hitChance);
          expect(dex.offenceSummary!.accuracyRating! - base.offenceSummary!.accuracyRating!).toBe(200);
          build.config.customMods += '\n50% increased Accuracy Rating';
          expect(calculateBuild(build).offence.hitChance).toBeGreaterThan(dex.hitChance);
        } finally {
          setRegisteredGems('poe1', original);
        }
      });

      it('bridges off-hand support quality, full life and Signal Prey and counts each spider once', () => {
        const { build } = spiderBuild();
        const unsupported = calculateBuild(build).offence;
        build.skills.push({ id: 'supports', label: 'Supports', enabled: true, slot: 'Weapon 2',
          gems: ['supportwitheringtouch', 'supportunboundailments', 'sup_minion_damage', 'supportdamageonfulllife',
            'supportpredator', 'supportgreatermultistrike'].map((id, i) => ({
              instanceId: id, gemId: 'poe1_' + id, level: i === 5 ? 4 : 21, quality: i === 5 ? 11 : 20, enabled: true,
            })) });
        const supported = calculateBuild(build).offence;
        expect(supported.hitChance).toBe(100);
        expect(supported.speed).toBeCloseTo(1.55 / 0.96, 5);
        expect(supported.damageByType.Chaos.average).toBeGreaterThan(0);
        expect(supported.poisonDps).toBeGreaterThan(unsupported.poisonDps * 4);
        expect(supported.fullDps).toBeCloseTo(supported.totalDps * 20, 0);
        build.config.rawInputs = { deathmarkDeathmarkActive: false };
        expect(supported.hitDps / calculateBuild(build).offence.hitDps).toBeCloseTo(1.25, 2);
      });

      it('counts tree and belt Ghastly Eyes, caps Amanamu at 30% and scales socketed flat damage', () => {
        const { build, item } = spiderBuild();
        build.items.gaze = item('gaze', "Amanamu's Gaze", 'Ghastly Eye Jewel',
          'Minions have +6% to Damage over Time Multiplier per Ghastly Eye Jewel affecting you, up to a maximum of +30%');
        build.items.eye = item('eye', 'Test Eye', 'Ghastly Eye Jewel');
        build.items.belt = item('belt', 'Darkness Enthroned', 'Stygian Vise',
          'Has 2 Abyssal Sockets', '100% increased Effect of Socketed Abyss Jewels');
        build.tree.allocatedNodeIds = [26725, 15484, 61834, 2491];
        build.tree.socketedJewels = { 26725: 'gaze' };
        const single = calculateBuild(build).offence;
        const eyeCount = () => runCalcSetup(build).db.getEvalContext().multipliers.GhastlyEyeJewel;
        expect(eyeCount()).toBe(1);
        Object.assign(build.equipped, { 'Belt Abyssal Socket 1': 'eye' });
        expect(eyeCount()).toBe(1);
        expect(calculateBuild(build).offence.poisonDps).toBe(single.poisonDps);
        Object.assign(build.equipped, { Belt: 'belt', 'Belt Abyssal Socket 2': 'eye' });
        expect(eyeCount()).toBe(3);
        const three = calculateBuild(build).offence;
        expect(three.poisonDps / single.poisonDps).toBeCloseTo(1.195 / 1.075, 3);
        Object.assign(build.tree.socketedJewels, { 15484: 'eye', 61834: 'eye', 2491: 'eye' });
        const capped = calculateBuild(build).offence;
        expect(capped.poisonDps / single.poisonDps).toBeCloseTo(1.315 / 1.075, 3);
        build.items.flat = item('flat', 'Flat Eye', 'Ghastly Eye Jewel', 'Minions deal 10 to 20 additional Physical Damage');
        Object.assign(build.equipped, { 'Belt Abyssal Socket 1': 'flat' });
        const flat = calculateBuild(build).offence.damageByType.Physical;
        expect(flat.min - capped.damageByType.Physical.min).toBe(20);
        expect(flat.max - capped.damageByType.Physical.max).toBe(40);
      });
    });

    it('guards orphaned Abyssal Sockets, scales Runegraft of the Bound Gloves/Boots, links unlinked same-slot Congregation to Soulwrest, and wires Spellslinger + Deathmarked', () => {
      const base = createSamplePoe1Build();
      // 1. Orphaned Belt Abyssal Socket 1 on Heavy Belt (0 Abyssal Sockets) MUST be ignored, while Stygian Vise applies it
      const abyssJewel: Item = {
        id: 'aj_orphan',
        name: 'Test Eye',
        baseName: 'Hypnotic Eye Jewel',
        rarity: 'RARE',
        slotType: 'Any',
        quality: 0,
        implicits: [],
        explicits: ['+20 to Intelligence', '+12% to all Elemental Resistances'],
      };
      const heavyBelt: Item = {
        id: 'belt_heavy',
        name: 'Mageblood',
        baseName: 'Heavy Belt',
        rarity: 'UNIQUE',
        slotType: 'Belt',
        quality: 0,
        implicits: ['+30 to Strength'],
        explicits: [],
      };
      const stygianBelt: Item = {
        id: 'belt_stygian',
        name: 'Plain Stygian',
        baseName: 'Stygian Vise',
        rarity: 'RARE',
        slotType: 'Belt',
        quality: 0,
        implicits: ['Has 1 Abyssal Socket'],
        explicits: [],
      };
      const mkAbyssBuild = (belt: Item): Build => ({
        ...base,
        level: 90,
        classId: 'Witch',
        ascendancyId: 'None',
        bandit: 'None',
        items: { [belt.id]: belt, [abyssJewel.id]: abyssJewel },
        equipped: { Belt: belt.id, 'Belt Abyssal Socket 1': abyssJewel.id } as Build['equipped'],
        tree: { ...base.tree, allocatedNodeIds: [54447], socketedJewels: {} },
        config: { ...base.config, rawInputs: {}, customMods: '' },
      });
      const heavyOut = calculateBuild(mkAbyssBuild(heavyBelt));
      const stygianOut = calculateBuild(mkAbyssBuild(stygianBelt));
      expect(stygianOut.defence.fireResist - heavyOut.defence.fireResist).toBe(12);
      expect(heavyOut.defence.fireResist).toBe(-60);

      // 2. Runegraft of the Bound (`20% increased bonuses gained from Equipped Gloves` / `20% reduced ... Boots`)
      const gloves: Item = {
        id: 'glv_bound',
        name: 'Test Gloves',
        baseName: 'Titan Gauntlets',
        rarity: 'RARE',
        slotType: 'Gloves',
        quality: 0,
        implicits: [],
        explicits: ['+35% to Chaos Resistance'],
      };
      const boots: Item = {
        id: 'bts_bound',
        name: 'Test Boots',
        baseName: 'Titan Greaves',
        rarity: 'RARE',
        slotType: 'Boots',
        quality: 0,
        implicits: [],
        explicits: ['+30% to Fire Resistance'],
      };
      const boundBase: Build = {
        ...base,
        level: 90,
        classId: 'Marauder',
        ascendancyId: 'None',
        items: { [gloves.id]: gloves, [boots.id]: boots },
        equipped: { Gloves: gloves.id, Boots: boots.id },
        tree: { ...base.tree, allocatedNodeIds: [47175], socketedJewels: {} },
        config: { ...base.config, rawInputs: {}, customMods: '' },
      };
      const boundPlain = calculateBuild(boundBase);
      const boundScaled = calculateBuild({
        ...boundBase,
        config: {
          ...boundBase.config,
          customMods: '20% increased bonuses gained from Equipped Gloves\n20% reduced bonuses gained from Equipped Boots',
        },
      });
      // Gloves +35% Chaos -> +42% (+7); Boots +30% Fire -> +24% (-6)
      expect(boundScaled.defence.chaosResist - boundPlain.defence.chaosResist).toBe(7);
      expect(boundScaled.defence.fireResist - boundPlain.defence.fireResist).toBe(-6);

      // 3. Same-slot unlinked Congregation supports Soulwrest item-granted Triggered Summon Phantasm
      const soulwrestSetup = runCalcSetup({
        ...base,
        level: 90,
        classId: 'Witch',
        ascendancyId: 'None',
        items: {},
        equipped: {},
        tree: { ...base.tree, allocatedNodeIds: [54447], socketedJewels: {} },
        skills: [
          {
            id: 'sg_cong',
            label: 'Congregation',
            slot: 'Weapon 1',
            enabled: true,
            gems: [{ instanceId: 'g_cong', gemId: 'poe1_supportcongregation', level: 4, quality: 20, enabled: true }],
          },
          {
            id: 'sg_sw_ph',
            label: 'Soulwrest',
            slot: 'Weapon 1',
            source: 'Item:1:Soulwrest',
            enabled: true,
            gems: [{ instanceId: 'g_ph', gemId: 'TriggeredSummonGhostOnKill', level: 25, quality: 0, enabled: true }],
          },
        ],
        config: { ...base.config, rawInputs: {} },
      });
      // Lv.25 Triggered Summon Phantasm = 11 base; Lv.4 Congregation = +42% MORE -> floor(11 * 1.42) = 15
      expect(soulwrestSetup.db.getEvalContext().multipliers.NonVaalSummonedMinion).toBe(15);

      // 4. Spellslinger mana reservation + wand trigger rate + Assassin Deathmarked Mark Effect per max Power Charge
      const wand = makeWeapon({
        id: 'wand_ss',
        name: 'Test Wand',
        baseName: 'Prophecy Wand',
        weaponStats: { weaponType: 'Wand', twoHanded: false, physicalMin: 40, physicalMax: 80, attacksPerSecond: 1.5, critChance: 8 },
      });
      const ssBuild: Build = {
        ...base,
        level: 90,
        classId: 'Shadow',
        ascendancyId: 'Assassin',
        items: { [wand.id]: wand },
        equipped: { 'Weapon 1': wand.id },
        tree: { ...base.tree, allocatedNodeIds: [44683], socketedJewels: {} },
        skills: [
          {
            id: 'sg_fr',
            label: 'Frenzy',
            enabled: true,
            gems: [{ instanceId: 'g_fr', gemId: 'poe1_frenzy', level: 20, quality: 0, enabled: true }],
          },
          {
            id: 'sg_ss',
            label: 'Spellslinger VD',
            enabled: true,
            gems: [
              { instanceId: 'g_ss', gemId: 'poe1_spellslinger', level: 20, quality: 20, enabled: true },
              { instanceId: 'g_vd', gemId: 'poe1_volatiledead', level: 20, quality: 20, enabled: true, skillPart: 1 },
            ],
          },
          {
            id: 'sg_am',
            label: "Assassin's Mark",
            enabled: true,
            gems: [{ instanceId: 'g_am', gemId: 'poe1_assassinsmark', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_ss',
        config: {
          ...base.config,
          usePowerCharges: true,
          powerCharges: 6,
          rawInputs: {},
          customMods: '+3 to Maximum Power Charges\n10% increased Effect of your Marks per maximum Power Charge',
        },
      };
      const ssRes = calculateBuild(ssBuild);
      const ssNoDeathmarked = calculateBuild({
        ...ssBuild,
        config: { ...ssBuild.config, customMods: '+3 to Maximum Power Charges' },
      });
      // Spellslinger reserves >= 20% Mana, sets triggerRate > 0 (clearing showAverage so totalDps >= hitDps)
      expect(ssRes.defence.mana - ssRes.defence.manaUnreserved).toBeGreaterThanOrEqual(
        Math.floor(ssRes.defence.mana * 0.2),
      );
      expect(ssRes.offence.triggerRate).toBeGreaterThan(1.4);
      expect(ssRes.offence.totalDps).toBeGreaterThanOrEqual(ssRes.offence.hitDps);
      // Deathmarked (+60% Mark Effect at 6 max Power Charges) increases Assassin's Mark Crit Multiplier & Crit Chance
      expect(ssRes.offence.critMultiplier).toBeGreaterThan(ssNoDeathmarked.offence.critMultiplier + 15);
    });
  });

  describe('Plan B — PoE 1 Upstream Alignment (FullDPS DoT, ManaCost, Regen, Pantheon)', () => {
    it('B1: aggregates normal player path DoT/ground/proxy FullDPS (Righteous Fire + multi-skill culling)', () => {
      const base = createSamplePoe1Build();
      const rfBuild: Build = {
        ...base,
        level: 90,
        classId: 'Witch',
        ascendancyId: 'None',
        items: {},
        equipped: {},
        tree: { ...base.tree, allocatedNodeIds: [54447], socketedJewels: {} },
        skills: [
          {
            id: 'sg_rf',
            label: 'Righteous Fire',
            enabled: true,
            includeInFullDps: true,
            gems: [{ instanceId: 'g_rf', gemId: 'poe1_righteousfire', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_rf',
        config: { ...base.config, enemyFireResist: 50, enemyShocked: false, shockValue: 0, rawInputs: {} },
      };
      const rfOut = calculateBuild(rfBuild);
      expect(rfOut.offence.totalDps).toBeCloseTo(393.75, 1);
      expect(rfOut.offence.fullDps).toBeCloseTo(rfOut.offence.totalDps, 1);
      expect(rfOut.offence.manaCost).toBe(0);
      expect(rfOut.offence.manaPerSecond).toBe(0);

      // Multi-skill FullDPS: Righteous Fire (spell DoT + 39% more spell damage buff) + Arc (hit) + Culling Strike (10% cull -> /0.9)
      const comboSkills = [
        ...rfBuild.skills,
        {
          id: 'sg_arc',
          label: 'Arc',
          enabled: true,
          includeInFullDps: true,
          gems: [
            { instanceId: 'g_arc', gemId: 'poe1_arc', level: 20, quality: 0, enabled: true },
            { instanceId: 'g_cull', gemId: 'poe1_supportcullingstrike', level: 20, quality: 0, enabled: true },
          ],
        },
      ];
      const comboOut = calculateBuild({ ...rfBuild, skills: comboSkills });
      // Same build with RF buff active but excluded from FullDPS
      const arcOnlyOut = calculateBuild({
        ...rfBuild,
        skills: [
          { ...rfBuild.skills[0]!, includeInFullDps: false },
          comboSkills[1]!,
        ],
        mainSkillGroupId: 'sg_arc',
      });
      // FullDPS applies the highest cull multiplier (100/90) across combined RF DoT + Arc Hit
      expect(comboOut.offence.fullDps).toBeCloseTo(
        arcOnlyOut.offence.totalDps + rfOut.offence.totalDps * (100 / 90),
        0,
      );
    });

    it('B2: resolves unified offence.manaCost & manaPerSecond across support multipliers, flat reduction, Lifetap, and zero-cost skills', () => {
      const base = createSamplePoe1Build();
      const mkFrostboltTotem = (extraGems: Build['skills'][number]['gems'] = [], customMods = ''): Build => ({
        ...base,
        level: 90,
        classId: 'Witch',
        ascendancyId: 'None',
        items: {},
        equipped: {},
        tree: { ...base.tree, allocatedNodeIds: [54447], socketedJewels: {} },
        skills: [
          {
            id: 'sg_fb',
            label: 'Frostbolt Totem',
            enabled: true,
            gems: [
              { instanceId: 'g_fb', gemId: 'poe1_frostbolt', level: 20, quality: 0, enabled: true },
              { instanceId: 'g_st', gemId: 'poe1_supportspelltotem', level: 20, quality: 0, enabled: true },
              { instanceId: 'g_cp', gemId: 'poe1_supportcoldpenetration', level: 20, quality: 0, enabled: true },
              ...extraGems,
            ],
          },
        ],
        mainSkillGroupId: 'sg_fb',
        config: { ...base.config, customMods, rawInputs: {} },
      });

      // Frostbolt Lv20 (25) * Spell Totem (2.0) * Cold Penetration (1.3) = 65
      const baseTotem = calculateBuild(mkFrostboltTotem());
      expect(baseTotem.offence.manaCost).toBe(65);
      expect(baseTotem.offence.manaPerSecond).toBeCloseTo(65 * baseTotem.offence.speed, 1);

      // Adding Controlled Destruction (1.4) + Added Cold Damage (1.2): 25 * 2.0 * 1.3 * 1.4 * 1.2 = 109.2 -> 109
      const fiveLink = calculateBuild(
        mkFrostboltTotem([
          { instanceId: 'g_cd', gemId: 'poe1_supportcontrolleddestruction', level: 20, quality: 0, enabled: true },
          { instanceId: 'g_ac', gemId: 'poe1_supportaddedcolddamage', level: 20, quality: 0, enabled: true },
        ]),
      );
      expect(fiveLink.offence.manaCost).toBe(109);

      // Flat mana cost reduction (`Non-Channelling Skills have -7 to Total Mana Cost`): 65 - 7 = 58
      const reduced = calculateBuild(mkFrostboltTotem([], 'Non-Channelling Skills have -7 to Total Mana Cost'));
      expect(reduced.offence.manaCost).toBe(58);

      // Lifetap converts skill cost from Mana to Life -> manaCost = 0
      const lifetap = calculateBuild(
        mkFrostboltTotem([{ instanceId: 'g_lt', gemId: 'poe1_supportlifetap', level: 20, quality: 0, enabled: true }]),
      );
      expect(lifetap.offence.manaCost).toBe(0);
      expect(lifetap.offence.manaPerSecond).toBe(0);
    });

    it('B3: computes Life/Mana/ES regen with INC/MORE/RecoveryRate, NoRegen flags, Zealot\'s Oath, and PoE 2 4% base mana regen', () => {
      const base = createSamplePoe1Build();
      const circlet = {
        id: 'it_es_helm',
        name: 'Synthetic Circlet',
        baseName: 'Hubris Circlet',
        rarity: 'RARE' as const,
        slotType: 'Helmet' as const,
        quality: 0,
        implicits: [],
        explicits: ['+200 to maximum Energy Shield'],
      };
      const mkRegenBuild = (customMods: string): Build => ({
        ...base,
        level: 90,
        classId: 'Witch',
        ascendancyId: 'None',
        items: { [circlet.id]: circlet },
        equipped: { Helmet: circlet.id },
        tree: { ...base.tree, allocatedNodeIds: [54447], socketedJewels: {} },
        skills: [
          {
            id: 'sg_arc',
            label: 'Arc',
            enabled: true,
            gems: [{ instanceId: 'g_arc', gemId: 'poe1_arc', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_arc',
        config: { ...base.config, customMods, rawInputs: {} },
      });

      // 1. INC/MORE/RecoveryRate + Flat Mana & ES Regen
      const fullRegen = calculateBuild(
        mkRegenBuild(
          [
            'Regenerate 100 Life per second',
            '100% increased Life Regeneration rate',
            '20% increased Life Recovery rate',
            'Regenerate 50 Mana per second',
            '50% increased Mana Regeneration rate',
            'Regenerate 40 Energy Shield per second',
            '50% increased Energy Shield Regeneration rate',
          ].join('\n'),
        ),
      );
      expect(fullRegen.defence.lifeRegen).toBeCloseTo(240, 1);
      expect(fullRegen.defence.manaRegen).toBeCloseTo(90.5, 1);
      expect(fullRegen.defence.esRegen).toBeCloseTo(60, 1);

      // 2. Zealot's Oath zeroes Life Regen and transfers flat + % Life Regen to Energy Shield Regen
      const zoOut = calculateBuild(
        mkRegenBuild(
          [
            'Life Regeneration is applied to Energy Shield instead',
            'Regenerate 80 Life per second',
            'Regenerate 2% of Life per second',
            '25% increased Energy Shield Recovery rate',
          ].join('\n'),
        ),
      );
      expect(zoOut.defence.lifeRegen).toBe(0);
      expect(zoOut.defence.esRegen).toBeCloseTo(
        Math.round((80 + zoOut.defence.energyShield * 0.02) * 1.25 * 10) / 10,
        1,
      );

      // 3. Cannot Regenerate Life / Mana zeroes the corresponding regen
      const noRegen = calculateBuild(
        mkRegenBuild('Regenerate 100 Life per second\nCannot Regenerate Life\nCannot Regenerate Mana'),
      );
      expect(noRegen.defence.lifeRegen).toBe(0);
      expect(noRegen.defence.manaRegen).toBe(0);

      // 4. PoE 2 base Mana Regen is 4% of max Mana (vs PoE 1 1.75%)
      const poe2Base = createSamplePoe2Build();
      const poe2Out = calculateBuild({
        ...poe2Base,
        items: {},
        equipped: {},
        tree: { ...poe2Base.tree, allocatedNodeIds: [54447], weaponSet1NodeIds: [], weaponSet2NodeIds: [], socketedJewels: {} },
        config: { ...poe2Base.config, customMods: '', rawInputs: {} },
      });
      expect(poe2Out.defence.manaRegen).toBeCloseTo(Math.round(poe2Out.defence.mana * 0.04 * 10) / 10, 1);
    });

    it('B4: enforces upstream Pantheon minor god rules (Garukhan no MS, Tukohama stationary PDR/regen, Gruthkul hits, Yugul & Ryslatha)', () => {
      const base = createSamplePoe1Build();
      const mkPantheonBuild = (
        pantheonMinor: NonNullable<Build['config']['pantheonMinor']>,
        rawInputs: Record<string, boolean | number | string> = {},
        extraCfg: Partial<Build['config']> = {},
      ): Build => ({
        ...base,
        level: 90,
        classId: 'Marauder',
        ascendancyId: 'None',
        items: {},
        equipped: {},
        tree: { ...base.tree, allocatedNodeIds: [47175], socketedJewels: {} },
        skills: [
          {
            id: 'sg_arc',
            label: 'Arc',
            enabled: true,
            gems: [{ instanceId: 'g_arc', gemId: 'poe1_arc', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_arc',
        config: {
          ...base.config,
          pantheonMajor: 'None',
          pantheonMinor,
          rawInputs,
          ...extraCfg,
        },
      });

      const noneOut = calculateBuild(mkPantheonBuild('None'));

      // Garukhan: NO bogus +5% Movement Speed; grants -60% ShockEffectOnSelf + Blind/Maim avoidance
      const garukhanBuild = mkPantheonBuild('Garukhan');
      const garukhanOut = calculateBuild(garukhanBuild);
      const garukhanSetup = runCalcSetup(garukhanBuild);
      expect(garukhanOut.defence.movementSpeedPct).toBe(noneOut.defence.movementSpeedPct);
      expect(garukhanSetup.db.sum('INC', 'ShockEffectOnSelf')).toBe(-60);
      expect(garukhanSetup.db.sum('BASE', 'AvoidBlind')).toBe(100);
      expect(garukhanSetup.db.sum('BASE', 'AvoidMaim')).toBe(100);

      // Tukohama: 0 PDR & 0 LifeRegen when moving; +9% PDR & +2% Life/s when stationary 3s+
      const tukohamaMoving = calculateBuild(mkPantheonBuild('Tukohama', {}));
      const tukohamaStat3 = calculateBuild(mkPantheonBuild('Tukohama', { conditionStationary: 3 }));
      expect(tukohamaMoving.defence.physDamageReduction).toBe(noneOut.defence.physDamageReduction);
      expect(tukohamaMoving.defence.lifeRegen).toBe(0);
      expect(tukohamaStat3.defence.physDamageReduction).toBe(noneOut.defence.physDamageReduction + 9);
      expect(tukohamaStat3.defence.lifeRegen).toBeCloseTo((tukohamaStat3.defence.life * 0.02), 0);

      // Gruthkul: 0 PDR when not hit recently; +3% PDR at 3 hits, capped at +5% PDR at 8 hits
      const gruthkul0 = calculateBuild(mkPantheonBuild('Gruthkul', {}));
      const gruthkul3 = calculateBuild(mkPantheonBuild('Gruthkul', { multiplierBeenHitRecently: 3 }));
      const gruthkul8 = calculateBuild(mkPantheonBuild('Gruthkul', { multiplierBeenHitRecently: 8 }));
      expect(gruthkul0.defence.physDamageReduction).toBe(noneOut.defence.physDamageReduction);
      expect(gruthkul3.defence.physDamageReduction).toBe(noneOut.defence.physDamageReduction + 3);
      expect(gruthkul8.defence.physDamageReduction).toBe(noneOut.defence.physDamageReduction + 5);

      // Yugul (-50% reflect, -30% curse effect) & Ryslatha (+60% flask life recovery on Low Life)
      const yugulSetup = runCalcSetup(mkPantheonBuild('Yugul'));
      expect(yugulSetup.db.sum('INC', 'ReflectDamageTaken')).toBe(-50);
      expect(yugulSetup.db.sum('INC', 'CurseEffectOnSelf')).toBe(-30);

      const ryslathaFull = runCalcSetup(mkPantheonBuild('Ryslatha', {}, { conditionLowLife: false }));
      const ryslathaLow = runCalcSetup(mkPantheonBuild('Ryslatha', {}, { conditionLowLife: true }));
      expect(ryslathaFull.db.sum('INC', 'FlaskLifeRecovery')).toBe(0);
      expect(ryslathaLow.db.sum('INC', 'FlaskLifeRecovery')).toBe(60);
    });
  });

  describe('Codex Pre-Release Review Fixes (M1–M4)', () => {
    it('M1: cancels Barrage sequential-projectile multiplier on Explosive Arrow Part 1/2 explosions while preserving fuse stacking & Part 3 arrow Barrage', () => {
      const base = createSamplePoe1Build();
      const shortBow = makeWeapon({
        id: 'bow_ea_m1',
        name: 'Synthetic Short Bow',
        baseName: 'Short Bow',
        weaponStats: { weaponType: 'Bow', twoHanded: true, physicalMin: 10, physicalMax: 20, attacksPerSecond: 1.5, critChance: 5 },
      });
      const mkEaBuild = (skillPart: 1 | 2 | 3, withBarrage: boolean, stageCount?: number): Build => ({
        ...base,
        level: 90,
        classId: 'Ranger',
        ascendancyId: 'None',
        items: { [shortBow.id]: shortBow },
        equipped: { 'Weapon 1': shortBow.id },
        tree: { ...base.tree, allocatedNodeIds: [50459], socketedJewels: {} },
        skills: [
          {
            id: 'sg_ea',
            label: 'Explosive Arrow',
            enabled: true,
            gems: [
              {
                instanceId: 'g_ea',
                gemId: 'poe1_explosivearrow',
                level: 20,
                quality: 0,
                enabled: true,
                skillPart,
                ...(stageCount !== undefined ? { stageCount } : {}),
              },
              ...(withBarrage
                ? [{ instanceId: 'g_bar', gemId: 'poe1_supportbarrage', level: 20, quality: 0, enabled: true }]
                : []),
            ],
          },
        ],
        mainSkillGroupId: 'sg_ea',
        config: { ...base.config, enemyShocked: false, shockValue: 0, enemyArmour: 0, enemyEvasion: 0, rawInputs: {} },
      });

      // Part 1 (20 fuses) + Barrage: explosion happens at most once per 1s base duration (timeToMaxFuses > 1s here),
      // so hitDps must equal averageHit * 1/s * hitChance (NOT multiplied by 5 Barrage projectiles!).
      const p1Barrage = calculateBuild(mkEaBuild(1, true, 20));
      expect(p1Barrage.offence.hitDps).toBeCloseTo(
        p1Barrage.offence.averageHit * (p1Barrage.offence.hitChance / 100),
        0,
      );

      // Part 2 (Maximum Sustainable Fuses) + Barrage: Barrage increases stacked fuses vs no Barrage,
      // yet explosion hitDps still equals averageHit * (1 / duration) * hitChance (no 5x explosion multiplier).
      const p2NoBarrage = calculateBuild(mkEaBuild(2, false));
      const p2Barrage = calculateBuild(mkEaBuild(2, true));
      expect(p2Barrage.offence.averageHit).toBeGreaterThan(p2NoBarrage.offence.averageHit);
      expect(p2Barrage.offence.hitDps).toBeCloseTo(
        p2Barrage.offence.averageHit * (p2Barrage.offence.hitChance / 100),
        0,
      );

      // Part 3 (Arrow Hit) + Barrage: retains normal Barrage sequential-projectile DPS scaling (5 projectiles).
      const p3Barrage = calculateBuild(mkEaBuild(3, true));
      expect(p3Barrage.offence.hitDps).toBeCloseTo(
        p3Barrage.offence.averageHit * p3Barrage.offence.speed * 5 * (p3Barrage.offence.hitChance / 100),
        -1,
      );
    });

    it('M2: scales only parsed mod.value for Gloves/Boots Runegraft bonus effect without corrupting PerStat.div or StatThreshold tags', () => {
      const base = createSamplePoe1Build();
      const omeyocanBoots = {
        id: 'it_omeyocan',
        name: 'Synthetic Omeyocan',
        baseName: 'Carnal Boots',
        rarity: 'RARE' as const,
        slotType: 'Boots' as const,
        quality: 0,
        implicits: [],
        explicits: ['20% increased Evasion Rating per 500 Maximum Mana'],
      };
      const thresholdGloves = {
        id: 'it_dex_gloves',
        name: 'Synthetic Dex Gloves',
        baseName: 'Rawhide Gloves',
        rarity: 'RARE' as const,
        slotType: 'Gloves' as const,
        quality: 0,
        implicits: [],
        explicits: ['10% increased Attack Speed if you have at least 150 Dexterity'],
      };
      const manaChest = {
        id: 'it_mana_chest',
        name: 'Synthetic Mana Chest',
        baseName: 'Zodiac Leather',
        rarity: 'RARE' as const,
        slotType: 'Body Armour' as const,
        quality: 0,
        implicits: [],
        explicits: ['+500 to maximum Mana'],
      };
      const mkRunegraftBuild = (customMods: string, classId: 'Ranger' | 'Witch' = 'Ranger'): Build => ({
        ...base,
        level: 90,
        classId,
        ascendancyId: 'None',
        items: {
          [omeyocanBoots.id]: omeyocanBoots,
          [thresholdGloves.id]: thresholdGloves,
          [manaChest.id]: manaChest,
        },
        equipped: {
          Boots: omeyocanBoots.id,
          Gloves: thresholdGloves.id,
          'Body Armour': manaChest.id,
        },
        tree: { ...base.tree, allocatedNodeIds: [classId === 'Ranger' ? 50459 : 54447], socketedJewels: {} },
        skills: [
          {
            id: 'sg_arc',
            label: 'Arc',
            enabled: true,
            gems: [{ instanceId: 'g_arc', gemId: 'poe1_arc', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_arc',
        config: { ...base.config, customMods, rawInputs: {} },
      });

      // Mana >= 1000 -> floor(Mana/500) = 2:
      // Unscaled Omeyocan gives +40% Evasion INC; -20% Boots gives +32% (NOT 0%!); +20% Boots gives +48%.
      const baseSetup = runCalcSetup(mkRunegraftBuild(''));
      const reducedSetup = runCalcSetup(mkRunegraftBuild('20% reduced bonuses gained from Equipped Boots'));
      const increasedSetup = runCalcSetup(mkRunegraftBuild('20% increased bonuses gained from Equipped Boots'));
      for (const s of [baseSetup, reducedSetup, increasedSetup]) {
        s.db.setStat('Mana', 1000);
        s.db.setStat('Dex', 160);
      }
      expect(baseSetup.db.sum('INC', 'Evasion')).toBe(40);
      expect(reducedSetup.db.sum('INC', 'Evasion')).toBe(32);
      expect(increasedSetup.db.sum('INC', 'Evasion')).toBe(48);

      // Threshold mod (`if you have at least 150 Dexterity`) on Gloves with -20% Gloves effect:
      // Must stay 0% when Dex=100 (threshold 150 NOT shrunk to 30!) and scale 10% -> 8% when Dex=160.
      const glovesRedSetup = runCalcSetup(mkRunegraftBuild('20% reduced bonuses gained from Equipped Gloves', 'Witch'));
      glovesRedSetup.db.setStat('Dex', 100);
      expect(glovesRedSetup.db.sum('INC', 'Speed', ModFlag.Attack)).toBe(0);
      glovesRedSetup.db.setStat('Dex', 160);
      expect(glovesRedSetup.db.sum('INC', 'Speed', ModFlag.Attack)).toBe(8);
    });

    it('M2 (MORE & precision): merges scaled MORE mods in-place without polluting independent MORE multipliers and aligns upstream 1/2-decimal & negative-floor precision', () => {
      const base = createSamplePoe1Build();
      const moreGloves: Item = {
        id: 'it_more_gloves',
        name: 'Synthetic More Gloves',
        baseName: 'Silk Gloves',
        rarity: 'RARE',
        slotType: 'Gloves',
        quality: 0,
        implicits: [],
        explicits: [
          '100% more Damage',
          'Regenerate 12.7 Life per second',
          'Regenerate 1.77% of Life per second',
          '27% increased Global Critical Strike Chance',
        ],
      };
      const splitMoreGloves: Item = {
        ...moreGloves,
        id: 'it_split_more_gloves',
        implicits: ['50% more Damage'],
        explicits: ['50% more Damage'],
      };
      const otherMoreAmulet: Item = {
        id: 'it_other_more_amulet',
        name: 'Independent More Amulet',
        baseName: 'Paua Amulet',
        rarity: 'RARE',
        slotType: 'Amulet',
        quality: 0,
        implicits: [],
        explicits: ['30% more Damage'],
      };
      const mkMoreBuild = (customMods: string, opts?: { withAmulet?: boolean; gloves?: Item }): Build => {
        const gloves = opts?.gloves ?? moreGloves;
        const items: Record<string, Item> = { [gloves.id]: gloves };
        const equipped: Build['equipped'] = { Gloves: gloves.id };
        if (opts?.withAmulet) {
          items[otherMoreAmulet.id] = otherMoreAmulet;
          equipped.Amulet = otherMoreAmulet.id;
        }
        return {
          ...base,
          level: 90,
          classId: 'Witch',
          ascendancyId: 'None',
          items,
          equipped,
          tree: { ...base.tree, allocatedNodeIds: [54447], socketedJewels: {} },
          skills: [
            {
              id: 'sg_arc',
              label: 'Arc',
              enabled: true,
              gems: [{ instanceId: 'g_arc', gemId: 'poe1_arc', level: 20, quality: 0, enabled: true }],
            },
          ],
          mainSkillGroupId: 'sg_arc',
          config: { ...base.config, customMods, rawInputs: {} },
        };
      };

      // 1. Single-slot MORE scaling merges into the original modifier (NOT a separate MORE factor):
      //    +20% -> 120% more = 2.20x (NOT 2.00 * 1.20 = 2.40x)
      //    -20% -> 80% more  = 1.80x (NOT 2.00 * 0.80 = 1.60x)
      //    -100% -> 0% more  = 1.00x (NOT 2.00 * 0.00 = 0.00x)
      const baseSetup = runCalcSetup(mkMoreBuild(''));
      const posSetup = runCalcSetup(mkMoreBuild('20% increased bonuses gained from Equipped Gloves'));
      const negSetup = runCalcSetup(mkMoreBuild('20% reduced bonuses gained from Equipped Gloves'));
      const zeroSetup = runCalcSetup(mkMoreBuild('100% reduced bonuses gained from Equipped Gloves'));
      expect(baseSetup.db.more('Damage')).toBeCloseTo(2.0, 6);
      expect(posSetup.db.more('Damage')).toBeCloseTo(2.2, 6);
      expect(negSetup.db.more('Damage')).toBeCloseTo(1.8, 6);
      expect(zeroSetup.db.more('Damage')).toBeCloseTo(1.0, 6);

      // 2. Independent MORE source (Amulet 30% more Damage) stays multiplicative and untouched:
      //    +20% -> 2.20 * 1.30 = 2.86x; -20% -> 1.80 * 1.30 = 2.34x
      const posWithAmulet = runCalcSetup(mkMoreBuild('20% increased bonuses gained from Equipped Gloves', { withAmulet: true }));
      const negWithAmulet = runCalcSetup(mkMoreBuild('20% reduced bonuses gained from Equipped Gloves', { withAmulet: true }));
      expect(posWithAmulet.db.more('Damage')).toBeCloseTo(2.2 * 1.3, 6);
      expect(negWithAmulet.db.more('Damage')).toBeCloseTo(1.8 * 1.3, 6);

      // 3. Duplicate identical MORE mods on the same slot (50% implicit + 50% explicit) merge before scaling:
      //    Upstream CalcSetup.lua:1280-1289 -> combined 100% + 20% = 120% -> single 2.20x multiplier.
      const splitPosSetup = runCalcSetup(
        mkMoreBuild('20% increased bonuses gained from Equipped Gloves', { gloves: splitMoreGloves }),
      );
      expect(splitPosSetup.db.more('Damage')).toBeCloseTo(2.2, 6);

      // 4. Precision alignment (Modules/Data.lua:434-554 + ModStore.lua:76-84):
      //    - LifeRegen BASE (1 decimal): 12.7 +20% -> delta +2.5 (15.2, NOT 15.24); -20% -> delta -2.6 (10.1)
      //    - LifeRegenPercent BASE (2 decimals): 1.77 +20% -> delta +0.35 (2.12); -20% -> delta -0.36 (1.41)
      //    - CritChance INC (integer, NOT in highPrecisionMods for INC): 27 +20% -> delta +5 (32, NOT 32.4)
      expect(posSetup.db.sum('BASE', 'LifeRegen')).toBeCloseTo(15.2, 6);
      expect(negSetup.db.sum('BASE', 'LifeRegen')).toBeCloseTo(10.1, 6);
      expect(posSetup.db.sum('BASE', 'LifeRegenPercent')).toBeCloseTo(2.12, 6);
      expect(negSetup.db.sum('BASE', 'LifeRegenPercent')).toBeCloseTo(1.41, 6);
      expect(posSetup.db.sum('INC', 'CritChance') - baseSetup.db.sum('INC', 'CritChance')).toBe(5);
      expect(negSetup.db.sum('INC', 'CritChance') - baseSetup.db.sum('INC', 'CritChance')).toBe(-5);

      // 5. Direct unit checks for default 1-decimal high precision & type-scoped 2-decimal precision
      expect(scaleModNumericValue('LifeRegen', 'BASE', 12.7, 0.2)).toBe(2.5);
      expect(scaleModNumericValue('LifeRegen', 'BASE', 12.7, -0.2)).toBe(-2.6);
      expect(scaleModNumericValue('LifeRegenPercent', 'BASE', 1.77, 0.2)).toBe(0.35);
      expect(scaleModNumericValue('LifeRegenPercent', 'BASE', 1.77, -0.2)).toBe(-0.36);
      expect(scaleModNumericValue('BaseCritChance', 'BASE', 1.75, 0.2)).toBe(0.35);
      expect(scaleModNumericValue('CritChance', 'INC', 27, 0.2)).toBe(5);
      expect(scaleModNumericValue('Speed', 'INC', 1.75, 0.2)).toBe(0.3);
      expect(scaleModNumericValue('Speed', 'INC', 1.75, -0.2)).toBe(-0.4);
    });

    it('M3: resolves per-level native LifeCost (Lv.1/20/30 + gem level bonuses) and scales life-cost-based added damage', () => {
      const base = createSamplePoe1Build();
      const mkGemBuild = (gemId: string, level: number, customMods = ''): Build => ({
        ...base,
        level: 90,
        classId: 'Witch',
        ascendancyId: 'None',
        items: {},
        equipped: {},
        tree: { ...base.tree, allocatedNodeIds: [54447], socketedJewels: {} },
        skills: [
          {
            id: 'sg_life',
            label: 'Life Skill',
            enabled: true,
            gems: [{ instanceId: 'g_life', gemId, level, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_life',
        config: { ...base.config, customMods, rawInputs: {} },
      });

      // Blood Rage: Lv.1 = 12, Lv.20 = 29, Lv.30 = 35
      expect(calculateBuild(mkGemBuild('poe1_bloodrage', 1)).offence.lifeCost).toBe(12);
      expect(calculateBuild(mkGemBuild('poe1_bloodrage', 20)).offence.lifeCost).toBe(29);
      expect(calculateBuild(mkGemBuild('poe1_bloodrage', 30)).offence.lifeCost).toBe(35);

      // Exsanguinate: Lv.1 = 16, Lv.20 = 46, Lv.20 +2 all Spell Gems = Lv.22 -> 48, Lv.30 = 56
      expect(calculateBuild(mkGemBuild('poe1_exsanguinate', 1)).offence.lifeCost).toBe(16);
      expect(calculateBuild(mkGemBuild('poe1_exsanguinate', 20)).offence.lifeCost).toBe(46);
      expect(calculateBuild(mkGemBuild('poe1_exsanguinate', 20, '+2 to Level of all Spell Skill Gems')).offence.lifeCost).toBe(48);
      expect(calculateBuild(mkGemBuild('poe1_exsanguinate', 30)).offence.lifeCost).toBe(56);

      // Wild Strike of Extremes: Life cost scales per level (14 / 28 / 35) alongside Mana cost
      expect(calculateBuild(mkGemBuild('poe1_wildstrikealtx', 1)).offence.lifeCost).toBe(14);
      expect(calculateBuild(mkGemBuild('poe1_wildstrikealtx', 20)).offence.lifeCost).toBe(28);
      expect(calculateBuild(mkGemBuild('poe1_wildstrikealtx', 30)).offence.lifeCost).toBe(35);

      // Added Chaos from Life Cost (`25% of Life Cost`): Lv.30 (56 -> +14 flat) adds more Chaos than Lv.1 (16 -> +4 flat)
      const unlightMod = 'Skills gain Added Chaos Damage equal to 25% of Life Cost, if Life Cost is not higher than the maximum you could spend';
      const exsLv1 = calculateBuild(mkGemBuild('poe1_exsanguinate', 1, unlightMod));
      const exsLv30 = calculateBuild(mkGemBuild('poe1_exsanguinate', 30, unlightMod));
      expect(exsLv30.offence.damageByType.Chaos.average).toBeGreaterThan(exsLv1.offence.damageByType.Chaos.average * 3);
    });

    it('M4: enforces unified 35,791,394 FullDPS DoT cap across Mirage Archer proxy poison and Player+Minion poison before culling', () => {
      const base = createSamplePoe1Build();
      const poisonBow = makeWeapon({
        id: 'bow_poison_m4',
        name: 'Synthetic Poison Bow',
        baseName: 'Imperial Bow',
        weaponStats: { weaponType: 'Bow', twoHanded: true, physicalMin: 1, physicalMax: 2, attacksPerSecond: 1.45, critChance: 5 },
        explicits: ['Adds 200 to 300 Chaos Damage'],
      });
      const DOT_CAP = 35_791_394;

      // 1. Player Poison (~31.7M) + Mirage Archer Poison (~8.7M) = ~40.4M raw -> capped at 35,791,394 BEFORE 10% Culling Strike!
      const mirageBuild: Build = {
        ...base,
        level: 90,
        classId: 'Ranger',
        ascendancyId: 'None',
        items: { [poisonBow.id]: poisonBow },
        equipped: { 'Weapon 1': poisonBow.id },
        tree: { ...base.tree, allocatedNodeIds: [50459], socketedJewels: {} },
        skills: [
          {
            id: 'sg_sa',
            label: 'Poison Split Arrow',
            enabled: true,
            includeInFullDps: true,
            gems: [
              { instanceId: 'g_sa', gemId: 'poe1_splitarrow', level: 20, quality: 0, enabled: true },
              { instanceId: 'g_ma', gemId: 'poe1_supportmiragearcher', level: 20, quality: 0, enabled: true },
              { instanceId: 'g_cu', gemId: 'poe1_supportcullingstrike', level: 20, quality: 0, enabled: true },
            ],
          },
        ],
        mainSkillGroupId: 'sg_sa',
        config: {
          ...base.config,
          enemyShocked: false,
          shockValue: 0,
          enemyChaosResist: 0,
          customMods: "100% chance to Poison on Hit\n8000000% increased Damage with Poison\nYour Hits can't be Evaded",
          rawInputs: {},
        },
      };
      const mirageOut = calculateBuild(mirageBuild);
      expect(mirageOut.offence.poisonDps).toBeGreaterThan(25_000_000);
      expect(mirageOut.offence.poisonDps).toBeLessThan(DOT_CAP);
      // Capped DoT (35,791,394) + small hit (~800), then multiplied by 100/90 = ~39,769,098 (NOT >44M uncapped!)
      expect(mirageOut.offence.fullDps).toBeGreaterThan(DOT_CAP * (100 / 90));
      expect(mirageOut.offence.fullDps).toBeLessThan((DOT_CAP + 5_000) * (100 / 90));

      // 2. Player Poison + 20x Poison SRS Minions crossing 35,791,394 + Culling Strike -> unified DoT cap applies across both!
      const hybridBuild: Build = {
        ...mirageBuild,
        skills: [
          {
            id: 'sg_srs',
            label: 'Poison SRS',
            enabled: true,
            includeInFullDps: true,
            gems: [
              { instanceId: 'g_srs', gemId: 'poe1_summonragingspirit', level: 20, quality: 0, enabled: true, count: 20 },
              { instanceId: 'g_cp', gemId: 'poe1_supportchancetopoison', level: 20, quality: 0, enabled: true },
            ],
          },
          {
            id: 'sg_sa',
            label: 'Poison Split Arrow',
            enabled: true,
            includeInFullDps: true,
            gems: [
              { instanceId: 'g_sa', gemId: 'poe1_splitarrow', level: 20, quality: 0, enabled: true },
              { instanceId: 'g_cu', gemId: 'poe1_supportcullingstrike', level: 20, quality: 0, enabled: true },
            ],
          },
        ],
        mainSkillGroupId: 'sg_srs',
        config: {
          ...mirageBuild.config,
          customMods: [
            "100% chance to Poison on Hit",
            "8000000% increased Damage with Poison",
            "Your Hits can't be Evaded",
            "Minions have 100% chance to Poison Enemies on Hit",
            "Minions deal 500000% increased Damage",
          ].join('\n'),
        },
      };
      const hybridOut = calculateBuild(hybridBuild);
      const srsOnlyOut = calculateBuild({
        ...hybridBuild,
        skills: [hybridBuild.skills[0]!],
      });
      // Both Player (~29.2M) and 20x SRS (~18.4M) are individually below DOT_CAP,
      // yet their combined ~47.6M Poison must cap ONCE at 35,791,394 before 100/90 cull!
      const srsTotalPoison = srsOnlyOut.offence.poisonDps * 20;
      expect(srsTotalPoison).toBeGreaterThan(10_000_000);
      expect(srsTotalPoison).toBeLessThan(DOT_CAP);
      expect(mirageOut.offence.poisonDps + srsTotalPoison).toBeGreaterThan(DOT_CAP);
      const srsTotalHit = srsOnlyOut.offence.hitDps * 20;
      const expectedMaxHybrid = (srsTotalHit + mirageOut.offence.hitDps + DOT_CAP) * (100 / 90);
      expect(srsOnlyOut.offence.fullDps!).toBeLessThanOrEqual(srsTotalHit + DOT_CAP + 1);
      expect(hybridOut.offence.fullDps!).toBeCloseTo(expectedMaxHybrid, -2);
    });

    it('Issues #4/#5: canonicalizes PoE 2 class-option shadow node IDs in calc without orphan pruning or double counting', () => {
      const poe2Tree = getTreeForGame('poe2', '0_5');
      expect(poe2Tree.nodes[54594]?.isClassOptionShadow).toBe(true);
      expect(poe2Tree.nodes[54594]?.shadowOfNodeId).toBe(5777);

      const base = createSamplePoe2Build();
      const druidStart = poe2Tree.classStartNodeIds.Druid!;
      const pathTo5777 = findShortestPathToNode(poe2Tree, new Set([druidStart]), 5777);
      expect(pathTo5777.length).toBeGreaterThan(0);

      const armourChest: Item = {
        id: 'it_poe2_armour',
        name: 'Synthetic Plate',
        baseName: 'Full Plate',
        rarity: 'RARE',
        slotType: 'Body Armour',
        quality: 0,
        implicits: [],
        explicits: [],
        armourStats: { armour: 500, energyShield: 200 },
      };
      const mkDruidBuild = (allocatedNodeIds: number[]): Build => ({
        ...base,
        level: 50,
        classId: 'Druid',
        ascendancyId: 'Oracle',
        items: { [armourChest.id]: armourChest },
        equipped: { 'Body Armour': armourChest.id },
        tree: {
          ...base.tree,
          treeVersion: '0_5',
          allocatedNodeIds,
          weaponSet1NodeIds: [],
          weaponSet2NodeIds: [],
          socketedJewels: {},
          masteryEffects: {},
          attributeOverrides: {},
        },
        config: { ...base.config, customMods: '', rawInputs: {} },
      });

      const prefixPath = pathTo5777.slice(0, -1);
      const withoutNode = calculateBuild(mkDruidBuild([druidStart, ...prefixPath]));
      const withPrimary = calculateBuild(mkDruidBuild([druidStart, ...prefixPath, 5777]));
      const withShadow = calculateBuild(mkDruidBuild([druidStart, ...prefixPath, 54594]));
      const withBoth = calculateBuild(mkDruidBuild([druidStart, ...prefixPath, 5777, 54594]));

      // Druid's Natural Essence grants 16% increased Armour & 16% increased maximum ES (not Sorceress's Deadly Swarm minion dmg).
      expect(withPrimary.defence.armour).toBeGreaterThan(withoutNode.defence.armour);
      expect(withPrimary.defence.energyShield).toBeGreaterThan(withoutNode.defence.energyShield);
      // Legacy shadow ID #54594 maps smoothly to primary #5777 without orphan pruning or double counting.
      expect(withShadow.defence.armour).toBe(withPrimary.defence.armour);
      expect(withShadow.defence.energyShield).toBe(withPrimary.defence.energyShield);
      expect(withBoth.defence.armour).toBe(withPrimary.defence.armour);
      expect(withBoth.defence.energyShield).toBe(withPrimary.defence.energyShield);
      expect(withBoth.allocatedPoints).toBe(withPrimary.allocatedPoints);

      // NodePower regression: removing an unrelated leaf node must preserve legacy shadow #54594
      // (both in shared allocations and in weapon sets 1 & 2) so its ES/Armour bonus is NOT spuriously lost!
      const pathSet = new Set([druidStart, ...pathTo5777]);
      const unrelatedLeaf = poe2Tree.nodes[druidStart]!.adjacent.find((adjId) => {
        const adjNode = poe2Tree.nodes[adjId];
        return (
          adjNode &&
          !adjNode.isClassOptionShadow &&
          !adjNode.ascendancyId &&
          !pathSet.has(adjId) &&
          !adjNode.stats.some((s) => /energy shield|intelligence|attribute/i.test(s))
        );
      })!;
      expect(unrelatedLeaf).toBeDefined();

      // 1. Shared allocation: legacy #54594 + unrelated leaf
      const sharedAliasBuild = mkDruidBuild([druidStart, ...prefixPath, 54594, unrelatedLeaf]);
      const sharedUnrelatedDelta = computeNodePower(sharedAliasBuild, unrelatedLeaf);
      const sharedTargetDelta = computeNodePower(sharedAliasBuild, 5777);
      expect(sharedUnrelatedDelta.isAllocated).toBe(true);
      expect(sharedUnrelatedDelta.esDelta).toBe(0);
      expect(sharedTargetDelta.isAllocated).toBe(true);
      expect(sharedTargetDelta.esDelta).toBeLessThan(0);

      // Batch advisor must match computeNodePower cleanly for both unrelated and canonical target
      const batchRes = computeNodePowerBatch(sharedAliasBuild, [unrelatedLeaf, 5777]);
      expect(batchRes.get(unrelatedLeaf)?.esDelta).toBe(0);
      expect(batchRes.get(5777)?.esDelta).toBe(sharedTargetDelta.esDelta);

      // 2. Weapon Set 1 & Weapon Set 2 allocations: removing unrelated leaf preserves legacy #54594
      for (const activeWeaponSet of [1, 2] as const) {
        const wsBuild: Build = {
          ...mkDruidBuild([druidStart, ...prefixPath]),
          activeWeaponSet,
          tree: {
            ...mkDruidBuild([druidStart, ...prefixPath]).tree,
            weaponSet1NodeIds: activeWeaponSet === 1 ? [54594, unrelatedLeaf] : [54594],
            weaponSet2NodeIds: activeWeaponSet === 2 ? [54594, unrelatedLeaf] : [54594],
          },
        };
        const wsUnrelatedDelta = computeNodePower(wsBuild, unrelatedLeaf);
        const wsTargetDelta = computeNodePower(wsBuild, 5777);
        expect(wsUnrelatedDelta.isAllocated).toBe(true);
        expect(wsUnrelatedDelta.esDelta).toBe(0);
        expect(wsTargetDelta.isAllocated).toBe(true);
        expect(wsTargetDelta.esDelta).toBeLessThan(0);
      }
    });

    it('P90 Group A1: Tinctures do not set UsingFlask (preserving no-Flask Shrine buffs), PoE 1 penetration subtracts below -200% floor, and condition-only Shock stays 0', () => {
      const base = createEmptyBuild('poe1');
      const axe = makeWeapon({
        id: 'axe_p90_a1',
        name: 'Synthetic Despot Axe',
        baseName: 'Despot Axe',
        quality: 20,
        explicits: ['160% increased Physical Damage', 'Adds 40 to 80 Physical Damage', "Hits can't be Evaded"],
        weaponStats: {
          weaponType: 'Axe',
          twoHanded: true,
          physicalMin: 300,
          physicalMax: 500,
          attacksPerSecond: 1.5,
          critChance: 5,
        },
      });
      const tincture: Item = {
        id: 'tinc_p90_a1',
        name: 'Sap of the Seasons',
        baseName: 'Prismatic Tincture',
        rarity: 'UNIQUE',
        slotType: 'Flask 1',
        quality: 0,
        implicits: [],
        explicits: ['Melee Weapon Damage Penetrates 1% Elemental Resistances per Mana Burn, up to a maximum of 200%'],
      };
      const utilFlask: Item = {
        id: 'flask_p90_a1',
        name: 'Granite Flask',
        baseName: 'Granite Flask',
        rarity: 'NORMAL',
        slotType: 'Flask 2',
        quality: 0,
        implicits: [],
        explicits: ['+1500 to Armour'],
      };
      const shrineBelt: Item = {
        id: 'belt_p90_a1',
        name: 'Shrine Belt',
        baseName: 'Leather Belt',
        rarity: 'RARE',
        slotType: 'Belt',
        quality: 0,
        implicits: [],
        explicits: ['You have Greater Shocking Shrine Buff while affected by no Flasks'],
      };
      const mkBuild = (activeFlaskSlots: Record<string, boolean>, extraMods = ''): Build => ({
        ...base,
        level: 90,
        classId: 'Templar',
        ascendancyId: 'None',
        items: { [axe.id]: axe, [tincture.id]: tincture, [utilFlask.id]: utilFlask, [shrineBelt.id]: shrineBelt },
        equipped: { 'Weapon 1': axe.id, Belt: shrineBelt.id, 'Flask 1': tincture.id, 'Flask 2': utilFlask.id },
        activeFlaskSlots,
        skills: [
          {
            id: 'sg_ss',
            label: 'Static Strike',
            enabled: true,
            gems: [
              { instanceId: 'g_ss', gemId: 'poe1_staticstrike', level: 20, quality: 0, enabled: true },
              { instanceId: 'g_ptl', gemId: 'poe1_supportphysicaltolightning', level: 20, quality: 0, enabled: true },
            ],
          },
        ],
        mainSkillGroupId: 'sg_ss',
        config: {
          ...base.config,
          enemyFireResist: 50,
          enemyColdResist: 50,
          enemyLightningResist: 50,
          enemyShocked: true,
          shockValue: 0,
          rawInputs: { multiplierManaBurnStacks: 200 },
          customMods: [
            '160% increased Effect of Shrine Buffs on you',
            '15% chance to treat Enemy Monster Elemental Resistance values as inverted',
            '15% chance to Intimidate Enemies for 4 seconds on Hit with Attacks',
            extraMods,
          ]
            .filter(Boolean)
            .join('\n'),
        },
      });

      const withTinctureOnly = calculateBuild(mkBuild({ 'Flask 1': true }));
      const withRealFlask = calculateBuild(mkBuild({ 'Flask 1': true, 'Flask 2': true }));
      const withExtra5Pen = calculateBuild(mkBuild({ 'Flask 1': true }, 'Damage Penetrates 5% Lightning Resistance'));

      // Active Tincture must NOT set UsingFlask -> Greater Shocking Shrine adds floor(30*2.6)=78% Phys as Lightning!
      expect(withTinctureOnly.offence.damageByType.Lightning.average).toBeGreaterThan(
        withRealFlask.offence.damageByType.Lightning.average * 1.4,
      );
      // PoE 1 penetration subtracts below -200% floor: 200 pen -> 0.85*2.5 + 0.15*3.5 = 2.65; 205 pen -> 2.70
      expect(
        withExtra5Pen.offence.damageByType.Lightning.average /
          withTinctureOnly.offence.damageByType.Lightning.average,
      ).toBeCloseTo(2.7 / 2.65, 3);
      // Unsupported Intimidate chance does not activate +10% without explicit config; explicit config adds +10%
      const withExplicitIntimidate = calculateBuild({
        ...mkBuild({ 'Flask 1': true }),
        config: { ...mkBuild({ 'Flask 1': true }).config, enemyIntimidated: true },
      });
      expect(withExplicitIntimidate.offence.averageHit / withTinctureOnly.offence.averageHit).toBeCloseTo(1.1, 3);
    });

    it('P90 Group A2: Consecrated Ground DamageTaken applies to Ignite once, Blasphemy applies constant 25% LESS CurseEffect, and Hexblast of Contradiction uses highest resistance', () => {
      const base = createEmptyBuild('poe1');
      const foil = makeWeapon({
        id: 'foil_p90_a2',
        name: 'Spellblade Foil',
        baseName: 'Jewelled Foil',
        quality: 0,
        explicits: ['Adds 60 to 120 Fire Damage'],
        weaponStats: {
          weaponType: 'Sword',
          twoHanded: false,
          physicalMin: 20,
          physicalMax: 40,
          attacksPerSecond: 1.6,
          critChance: 5.5,
          elementalDamage: { Fire: [60, 120] },
        },
      });
      const mkHex = (opts: {
        gemId: 'poe1_hexblastaltx' | 'poe1_hexblast';
        onConsecGround: boolean;
        blasphemyQuality: number;
        blasphemyGemId?: 'poe1_supportblasphemy' | 'poe1_supportawakenedblasphemy';
        enemyColdResist?: number;
        enemyFireResist?: number;
      }): Build => ({
        ...base,
        level: 90,
        classId: 'Templar',
        ascendancyId: 'None',
        items: { [foil.id]: foil },
        equipped: { 'Weapon 1': foil.id },
        skills: [
          {
            id: 'sg_hb',
            label: 'Hexblast',
            enabled: true,
            gems: [
              { instanceId: 'g_hb', gemId: opts.gemId, level: 20, quality: 20, enabled: true },
              { instanceId: 'g_sb', gemId: 'poe1_supportspellblade', level: 20, quality: 0, enabled: true },
            ],
          },
          {
            id: 'sg_curse',
            label: 'Blasphemy',
            enabled: true,
            gems: [
              {
                instanceId: 'g_blas',
                gemId: opts.blasphemyGemId ?? 'poe1_supportblasphemy',
                level: 20,
                quality: opts.blasphemyQuality,
                enabled: true,
              },
              { instanceId: 'g_flam', gemId: 'poe1_flammability', level: 20, quality: 0, enabled: true },
            ],
          },
        ],
        mainSkillGroupId: 'sg_hb',
        config: {
          ...base.config,
          enemyFireResist: opts.enemyFireResist ?? 10,
          enemyColdResist: opts.enemyColdResist ?? 50,
          enemyLightningResist: 0,
          enemyChaosResist: 30,
          enemyShocked: true,
          shockValue: 0,
          rawInputs: {
            conditionEnemyCursed: true,
            ...(opts.onConsecGround ? { conditionEnemyOnConsecratedGround: true } : {}),
          },
          customMods: [
            'Consecrated Ground you create applies 15% increased Damage taken to Enemies',
            '75% increased Effect of Consecrated Ground you create',
            '100% chance to Ignite',
          ].join('\n'),
        },
      });

      const contraNoGround = calculateBuild(
        mkHex({ gemId: 'poe1_hexblastaltx', onConsecGround: false, blasphemyQuality: 0 }),
      );
      const contraColdZero = calculateBuild(
        mkHex({ gemId: 'poe1_hexblastaltx', onConsecGround: false, blasphemyQuality: 0, enemyColdResist: 0 }),
      );
      const contraWithGround = calculateBuild(
        mkHex({ gemId: 'poe1_hexblastaltx', onConsecGround: true, blasphemyQuality: 0 }),
      );
      const contraBlasQ20 = calculateBuild(
        mkHex({ gemId: 'poe1_hexblastaltx', onConsecGround: true, blasphemyQuality: 20 }),
      );
      const contraAwkBlas = calculateBuild(
        mkHex({
          gemId: 'poe1_hexblastaltx',
          onConsecGround: true,
          blasphemyQuality: 20,
          blasphemyGemId: 'poe1_supportawakenedblasphemy',
        }),
      );
      const normalHexFireLow = calculateBuild(
        mkHex({ gemId: 'poe1_hexblast', onConsecGround: false, blasphemyQuality: 0, enemyFireResist: 10 }),
      );
      const normalHexFireHigh = calculateBuild(
        mkHex({ gemId: 'poe1_hexblast', onConsecGround: false, blasphemyQuality: 0, enemyFireResist: 50 }),
      );

      // Consecrated Ground: floor(15 * 1.75) = +26% DamageTaken applies equally (once!) to both Hits and Ignite
      expect(contraWithGround.offence.averageHit / contraNoGround.offence.averageHit).toBeCloseTo(1.26, 3);
      expect(contraWithGround.offence.igniteDps / contraNoGround.offence.igniteDps).toBeCloseTo(1.26, 3);
      // PoE 1 Blasphemy & Awakened Blasphemy: constant 0.75 MORE CurseEffect, quality grants AoE only (no CurseEffect)
      expect(contraBlasQ20.offence.igniteDps).toBe(contraWithGround.offence.igniteDps);
      expect(contraAwkBlas.offence.igniteDps).toBe(contraWithGround.offence.igniteDps);
      // Hexblast of Contradiction uses HIGHEST enemy res (Cold=50 -> 0.50x; Cold=0 -> Chaos=30 -> 0.70x => 1.40x ratio)
      expect(
        contraColdZero.offence.damageByType.Chaos.average / contraNoGround.offence.damageByType.Chaos.average,
      ).toBeCloseTo(0.7 / 0.5, 3);
      // Standard Hexblast uses LOWEST enemy res (Flammability Lv20 -36 * 0.75 = -27 -> Fire 10-27=-17% -> 1.17x vs Lightning 0% -> 1.00x)
      expect(
        normalHexFireLow.offence.damageByType.Chaos.average / normalHexFireHigh.offence.damageByType.Chaos.average,
      ).toBeCloseTo(1.17 / 1.0, 2);
    });

    it('P90 Group B1: Runegraft of the Bound skips local Ward, keeps Nightgrip PercentStat(Ward,12%) unscaled at +20% (and scales BASE 1->2 at +100%), and floors fractional Ynda Ward', () => {
      const base = createEmptyBuild('poe1');
      const nightgrip: Item = {
        id: 'gloves_ng_b1',
        name: 'Nightgrip',
        baseName: 'Runic Gages',
        rarity: 'UNIQUE',
        slotType: 'Gloves',
        quality: 20,
        localStatsPrecomputed: true,
        armourStats: { ward: 104 },
        implicits: [],
        explicits: [
          '27% increased Ward',
          '+23% to Chaos Resistance',
          'Gain Added Chaos Damage equal to 12% of Ward',
          '76% of Damage taken bypasses Ward',
        ],
      };
      const boots: Item = {
        id: 'boots_b1',
        name: 'Gale Sole',
        baseName: 'Runic Sabatons',
        rarity: 'RARE',
        slotType: 'Boots',
        quality: 20,
        localStatsPrecomputed: true,
        armourStats: { ward: 132 },
        implicits: ['+1% to maximum Fire Resistance'],
        explicits: ['+113 to maximum Life', '+40% to Fire Resistance'],
      };
      const body: Item = {
        id: 'body_b1',
        name: 'Bramble Jack',
        baseName: 'Conquest Lamellar',
        rarity: 'RARE',
        slotType: 'Body Armour',
        quality: 28,
        localStatsPrecomputed: true,
        armourStats: { armour: 3359, evasion: 3400 },
        implicits: [],
        explicits: [],
      };
      const ynda: Item = {
        id: 'belt_ynda_b1',
        name: "Ynda's Stand",
        baseName: 'Studded Belt',
        rarity: 'UNIQUE',
        slotType: 'Belt',
        quality: 0,
        implicits: [],
        explicits: ['Gain Ward instead of 60% of Armour and Evasion Rating from Equipped Body Armour'],
      };
      const mkWardBuild = (customMods: string): Build => ({
        ...base,
        level: 90,
        classId: 'Ranger',
        ascendancyId: 'None',
        items: { [nightgrip.id]: nightgrip, [boots.id]: boots, [body.id]: body, [ynda.id]: ynda },
        equipped: { Gloves: nightgrip.id, Boots: boots.id, 'Body Armour': body.id, Belt: ynda.id },
        skills: [
          {
            id: 'sg_fb',
            label: 'Fireball',
            enabled: true,
            gems: [{ instanceId: 'g_fb', gemId: 'poe1_fireball', level: 1, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_fb',
        config: { ...base.config, customMods },
      });

      const plain = calculateBuild(mkWardBuild(''));
      const bound20 = calculateBuild(
        mkWardBuild('20% increased bonuses gained from Equipped Gloves\n20% reduced bonuses gained from Equipped Boots'),
      );
      const bound100 = calculateBuild(mkWardBuild('100% increased bonuses gained from Equipped Gloves'));

      // Local Ward (104 + 132 + 4055.4 = 4291.4 -> floor 4291) must NOT gain global Ward INC from Nightgrip's local 27%
      expect(plain.defence.ward).toBe(4291);
      expect(bound20.defence.ward).toBe(4291);
      // Ordinary global Gloves/Boots mods still scale: +23 ChaosRes -> +27 (-33 total), +113 Life -> +91 (-22 delta), +1 max Fire unchanged
      expect(bound20.defence.chaosResist - plain.defence.chaosResist).toBe(4);
      expect(bound20.defence.life - plain.defence.life).toBe(-22);
      expect(bound20.defence.fireMaxResist).toBe(plain.defence.fireMaxResist);
      // Nightgrip PercentStat(Ward, 12%) stays BASE 1 at +20% (same Chaos damage), but doubles BASE 1 -> 2 at +100%
      expect(bound20.offence.damageByType.Chaos.average).toBe(plain.offence.damageByType.Chaos.average);
      expect(bound100.offence.damageByType.Chaos.average / plain.offence.damageByType.Chaos.average).toBeCloseTo(2, 3);
    });

    it('P90 Group B2: Enemy debuff states stay off until configured, Attack Skills Shield Damage scales Bleed, Exposure takes strongest source, Skitterbots+Unbound reads compiled ShockEffect, and PercentLife/FoW round faithfully', () => {
      const base = createEmptyBuild('poe1');
      const axe = makeWeapon({
        id: 'axe_b2',
        name: 'Synthetic Bleed Axe',
        baseName: 'Vaal Hatchet',
        quality: 20,
        explicits: ['150% increased Physical Damage', 'Adds 30 to 60 Physical Damage', "Hits can't be Evaded"],
        weaponStats: {
          weaponType: 'Axe',
          twoHanded: false,
          physicalMin: 150,
          physicalMax: 300,
          attacksPerSecond: 1.4,
          critChance: 5,
        },
      });
      const shield: Item = {
        id: 'shield_b2',
        name: 'Plain Shield',
        baseName: 'Colossal Tower Shield',
        rarity: 'RARE',
        slotType: 'Weapon 2',
        quality: 0,
        localStatsPrecomputed: true,
        armourStats: { armour: 300, blockChance: 24 },
        implicits: [],
        explicits: [],
      };
      const mkEvisc = (opts: {
        withCapabilities: boolean;
        rawInputs?: Record<string, boolean | number | string>;
        enemyIntimidated?: boolean;
        withShield: boolean;
        shieldDamageInc?: number;
      }): Build => ({
        ...base,
        level: 90,
        classId: 'Duelist',
        ascendancyId: 'None',
        items: { [axe.id]: axe, [shield.id]: shield },
        equipped: { 'Weapon 1': axe.id, ...(opts.withShield ? { 'Weapon 2': shield.id } : {}) },
        skills: [
          {
            id: 'sg_ev',
            label: 'Eviscerate',
            enabled: true,
            skillPart: 2,
            gems: [{ instanceId: 'g_ev', gemId: 'poe1_eviscerate', level: 20, quality: 0, enabled: true }],
          },
          ...(opts.withCapabilities
            ? [
                {
                  id: 'sg_maim',
                  label: 'Secondary Maim',
                  enabled: true,
                  gems: [
                    { instanceId: 'g_bs', gemId: 'poe1_bladestorm', level: 20, quality: 0, enabled: true },
                    { instanceId: 'g_maim', gemId: 'poe1_supportmaim', level: 20, quality: 0, enabled: true },
                  ],
                },
              ]
            : []),
        ],
        mainSkillGroupId: 'sg_ev',
        config: {
          ...base.config,
          enemyArmour: 20000,
          enemyShocked: false,
          shockValue: 0,
          enemyIntimidated: Boolean(opts.enemyIntimidated),
          rawInputs: opts.rawInputs,
          customMods: [
            '100% chance to cause Bleeding on Hit',
            ...(opts.withCapabilities
              ? [
                  '15% chance to Intimidate Enemies for 4 seconds on Hit with Attacks',
                  'Crush Enemies for 4 seconds when you Hit them while they are on Full Life',
                ]
              : []),
            ...(opts.shieldDamageInc
              ? [`Attack Skills deal ${opts.shieldDamageInc}% increased Damage while holding a Shield`]
              : []),
          ].join('\n'),
        },
      });

      const plainEvisc = calculateBuild(mkEvisc({ withCapabilities: false, withShield: true }));
      const capUnconfigured = calculateBuild(mkEvisc({ withCapabilities: true, withShield: true }));
      // Unconfigured Intimidate chance, Full-Life Crush, and secondary Maim must NOT alter hit or bleed DPS
      expect(capUnconfigured.offence.hitDps).toBe(plainEvisc.offence.hitDps);
      expect(capUnconfigured.offence.bleedDps).toBe(plainEvisc.offence.bleedDps);
      // Explicit conditions activate each debuff cleanly
      const withMaimed = calculateBuild(
        mkEvisc({ withCapabilities: true, withShield: true, rawInputs: { conditionEnemyMaimed: true } }),
      );
      const withCrushed = calculateBuild(
        mkEvisc({ withCapabilities: true, withShield: true, rawInputs: { conditionEnemyCrushed: true } }),
      );
      expect(withMaimed.offence.bleedDps / plainEvisc.offence.bleedDps).toBeCloseTo(1.1, 3);
      expect(withCrushed.offence.hitDps).toBeGreaterThan(plainEvisc.offence.hitDps);

      // Attack Skills deal 36% increased Damage while holding a Shield scales Bleed too (KeywordFlag.Attack)
      const withShieldMod = calculateBuild(mkEvisc({ withCapabilities: false, withShield: true, shieldDamageInc: 36 }));
      expect(withShieldMod.offence.bleedDps).toBeGreaterThan(plainEvisc.offence.bleedDps);

      // Exposure strongest-source selection + Skitterbots + Unbound Q0 == Q20 (25% shock) + matching socket quality on Golem
      const greyAxe = makeWeapon({
        id: 'axe_cf_b2',
        name: 'Life Fire Axe',
        baseName: 'Spectral Axe',
        sockets: 'R',
        quality: 0,
        explicits: [
          "Attacks with this Weapon have Added Fire Damage equal to 15% of Player's Maximum Life",
          "Hits can't be Evaded",
        ],
        weaponStats: {
          weaponType: 'Axe',
          twoHanded: false,
          physicalMin: 10,
          physicalMax: 20,
          attacksPerSecond: 1.3,
          critChance: 5,
        },
      });
      const mkCf = (opts: { includeWeakExposure: boolean; unboundQuality: number; matchingSocket: boolean }): Build => ({
        ...base,
        level: 90,
        classId: 'Duelist',
        ascendancyId: 'None',
        items: {
          [greyAxe.id]: { ...greyAxe, sockets: opts.matchingSocket ? 'R' : 'B' },
          [shield.id]: shield,
        },
        equipped: { 'Weapon 1': greyAxe.id, 'Weapon 2': shield.id },
        skills: [
          {
            id: 'sg_cf',
            label: 'Crushing Fist',
            enabled: true,
            gems: [{ instanceId: 'g_cf', gemId: 'poe1_crushingfist', level: 20, quality: 20, enabled: true }],
          },
          {
            id: 'sg_pyro',
            label: 'Pyroclast Mine',
            enabled: true,
            gems: [{ instanceId: 'g_pyro', gemId: 'poe1_pyroclastminealtx', level: 20, quality: 0, enabled: true }],
          },
          {
            id: 'sg_skit',
            label: 'Skitterbots',
            enabled: true,
            gems: [
              { instanceId: 'g_skit', gemId: 'poe1_summonskitterbots', level: 17, quality: 0, enabled: true },
              {
                instanceId: 'g_unb',
                gemId: 'poe1_supportunboundailments',
                level: 18,
                quality: opts.unboundQuality,
                enabled: true,
              },
            ],
          },
          {
            id: 'sg_golem',
            label: 'Flame Golem',
            enabled: true,
            slot: 'Weapon 1',
            gems: [{ instanceId: 'g_fg', gemId: 'poe1_summonflamegolem', level: 18, quality: 20, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_cf',
        config: {
          ...base.config,
          enemyArmour: 0,
          enemyFireResist: 50,
          customMods: [
            '+10% to Quality of Socketed Gems of matching Colour',
            ...(opts.includeWeakExposure ? ['Inflict Fire Exposure on Hit, applying -10% to Fire Resistance'] : []),
          ].join('\n'),
        },
      });

      const withBothExpQ20 = calculateBuild(mkCf({ includeWeakExposure: true, unboundQuality: 20, matchingSocket: true }));
      const withStrongOnlyQ0 = calculateBuild(mkCf({ includeWeakExposure: false, unboundQuality: 0, matchingSocket: true }));
      const withOffColorSocket = calculateBuild(mkCf({ includeWeakExposure: false, unboundQuality: 0, matchingSocket: false }));
      // Weak -10% exposure must NOT stack onto Pyroclast Mine's -25% exposure; Unbound Q20 == Q0 (no shock effect from quality)
      expect(withBothExpQ20.offence.averageHit).toBe(withStrongOnlyQ0.offence.averageHit);
      // Matching red socket grants +10Q to Flame Golem (29% INC vs 27% INC)
      expect(withStrongOnlyQ0.offence.averageHit).toBeGreaterThan(withOffColorSocket.offence.averageHit);
    });

    it('P90 Group C: Corrupting Fever Lv.34 resolves exact base DoT, item-granted Vulnerability ignores +gem levels, Pride uses enemy DebuffEffect, and PhysicalDamage MORE rounds independently', () => {
      const base = createEmptyBuild('poe1');
      const curseGloves: Item = {
        id: 'gloves_vuln_c',
        name: 'Curse Gloves',
        baseName: 'Wool Gloves',
        rarity: 'RARE',
        slotType: 'Gloves',
        quality: 0,
        implicits: [],
        explicits: ['Curse Enemies with Vulnerability on Hit'],
      };
      const mkCfBuild = (extraMods: string): Build => ({
        ...base,
        level: 90,
        classId: 'Witch',
        ascendancyId: 'None',
        items: { [curseGloves.id]: curseGloves },
        equipped: { Gloves: curseGloves.id },
        skills: [
          {
            id: 'sg_cf',
            label: 'Corrupting Fever',
            enabled: true,
            includeInFullDps: true,
            gems: [
              { instanceId: 'g_cf', gemId: 'poe1_corruptingfever', level: 26, quality: 0, enabled: true },
              { instanceId: 'g_brut', gemId: 'poe1_supportawakenedbrutality', level: 5, quality: 0, enabled: true },
            ],
          },
          {
            id: 'sg_pride',
            label: 'Pride',
            enabled: true,
            gems: [{ instanceId: 'g_pride', gemId: 'poe1_pride', level: 20, quality: 0, enabled: true }],
          },
          {
            id: 'sg_hop',
            label: 'Herald of Purity',
            enabled: true,
            gems: [{ instanceId: 'g_hop', gemId: 'poe1_heraldofpurity', level: 20, quality: 0, enabled: true }],
          },
          {
            id: 'sg_maim',
            label: 'Secondary Maim',
            enabled: true,
            gems: [
              { instanceId: 'g_wb', gemId: 'poe1_whirlingblades', level: 20, quality: 0, enabled: true },
              { instanceId: 'g_m', gemId: 'poe1_supportmaim', level: 20, quality: 0, enabled: true },
            ],
          },
        ],
        mainSkillGroupId: 'sg_cf',
        config: {
          ...base.config,
          enemyIsBoss: 'None',
          enemyShocked: false,
          shockValue: 0,
          customMods: [
            '+8 to Level of all Physical Spell Skill Gems',
            '54% increased Damage with Skills that Cost Life',
            '40% increased Physical Damage with Skills that Cost Life',
            '15% increased Effect of Non-Curse Auras from your Skills on Enemies',
            extraMods,
          ]
            .filter(Boolean)
            .join('\n'),
        },
      });

      const outBase = calculateBuild(mkCfBuild(''));
      const outWithSelfAura = calculateBuild(mkCfBuild('10% increased Effect of Auras on you'));
      // Player-only AuraEffect must NOT scale Pride's enemy PhysicalDamageTaken debuff
      expect(outWithSelfAura.offence.totalDps).toBe(outBase.offence.totalDps);
      // Matches upstream LuaJIT exact value: 84050.49 (Lv.34 PhysicalDot=1850.7667, Lv.1 Vuln=15%, Pride=floor(21*1.15)=24%, HoP 1.14 * AwkBrut 1.44 = 1.6416)
      expect(outBase.offence.totalDps).toBeCloseTo(84050.49, 1);
      expect(outBase.offence.lifeCost).toBe(2048);
      expect(outBase.offence.manaCost).toBe(0);
    });

    it('exposes defence.omniscience & exact res/pen bonuses only when Crystallised Omniscience is active in PoE 1', () => {
      const poe1Base = createEmptyBuild('poe1');
      const makeOmniAmulet = (div: 15 | 10): Item => ({
        id: 'amulet_omni',
        name: 'Crystallised Omniscience',
        baseName: 'Onyx Amulet',
        rarity: 'UNIQUE',
        slotType: 'Amulet',
        quality: 0,
        implicits: [],
        explicits: [
          'Modifiers to Attributes instead apply to Omniscience',
          `+1% to all Elemental Resistances per ${div} Omniscience`,
          `Penetrate 1% Elemental Resistances per ${div} Omniscience`,
          'Attribute Requirements can be satisfied by 20% of Omniscience',
        ],
      });

      // 1. Modern per-15 Crystallised Omniscience with +1911 total Omniscience -> +127% All Ele Res & Ele Pen
      const omni1911 = calculateBuild({
        ...poe1Base,
        level: 100,
        classId: 'Ranger',
        ascendancyId: 'Deadeye',
        items: { amulet_omni: makeOmniAmulet(15) },
        equipped: { Amulet: 'amulet_omni' },
        config: {
          ...poe1Base.config,
          customMods: '+1911 to Dexterity',
        },
      });
      expect(omni1911.defence.str).toBe(14);
      expect(omni1911.defence.dex).toBe(32);
      expect(omni1911.defence.int).toBe(14);
      expect(omni1911.defence.omniscience).toBe(1911);
      expect(omni1911.defence.omniscienceResBonus).toBe(127);
      expect(omni1911.defence.omnisciencePenBonus).toBe(127);
      expect(omni1911.defence.fireResist).toBe(67); // -60 + 127 = 67
      expect(omni1911.breakdowns.find((b) => b.label === 'Omniscience')?.total).toBe(1911);

      // 2. Legacy per-10 variant -> +191% All Ele Res & Ele Pen
      const omniLegacy = calculateBuild({
        ...poe1Base,
        level: 100,
        classId: 'Ranger',
        ascendancyId: 'Deadeye',
        items: { amulet_omni: makeOmniAmulet(10) },
        equipped: { Amulet: 'amulet_omni' },
        config: {
          ...poe1Base.config,
          customMods: '+1911 to Dexterity',
        },
      });
      expect(omniLegacy.defence.omniscience).toBe(1911);
      expect(omniLegacy.defence.omniscienceResBonus).toBe(191);
      expect(omniLegacy.defence.omnisciencePenBonus).toBe(191);

      // 3. Non-Omniscience PoE 1 build & PoE 2 build must leave omniscience fields undefined
      const plainPoe1 = calculateBuild(poe1Base);
      expect(plainPoe1.defence.omniscience).toBeUndefined();
      expect(plainPoe1.defence.omniscienceResBonus).toBeUndefined();
      expect(plainPoe1.defence.omnisciencePenBonus).toBeUndefined();
      expect(plainPoe1.breakdowns.some((b) => b.label === 'Omniscience')).toBe(false);

      const plainPoe2 = calculateBuild(createEmptyBuild('poe2'));
      expect(plainPoe2.defence.omniscience).toBeUndefined();
      expect(plainPoe2.defence.omniscienceResBonus).toBeUndefined();
      expect(plainPoe2.defence.omnisciencePenBonus).toBeUndefined();
    });

    it('parses Tornado Shot secondary projectiles, exposes sheet vs effective crit & accuracy, and populates offence breakdowns + Gloves pseudo-links (PoE 1 & PoE 2)', () => {
      const dataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../apps/web/public/data');
      registerGemsData(
        'poe1',
        JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-gems.json'), 'utf8')) as CompactGemsPayload,
      );
      registerBaseItems(
        JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-bases.json'), 'utf8')) as CompactBaseItemsPayload,
      );
      const poe1Base = createEmptyBuild('poe1');
      const bowItem: Item = {
        id: 'bow_ts',
        name: 'Gale Spine',
        baseName: 'Spine Bow',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 20,
        implicits: [],
        explicits: [
          '150% increased Physical Damage',
          'Adds 20 to 40 Physical Damage',
          '25% increased Critical Strike Chance',
          'Bow Attacks fire 2 additional Arrows',
          '+200 to Accuracy Rating',
        ],
      };
      const quiverItem: Item = {
        id: 'quiver_ts',
        name: 'Arrow Feather',
        baseName: 'Sharktooth Arrow Quiver',
        rarity: 'RARE',
        slotType: 'Weapon 2',
        quality: 0,
        implicits: ['Bow Attacks fire an additional Arrow'],
        explicits: ['Bow Attacks fire an additional Arrow'],
      };
      const helmetWithSecondary: Item = {
        id: 'helm_ts',
        name: 'Gale Crown',
        baseName: 'Hubris Circlet',
        rarity: 'RARE',
        slotType: 'Helmet',
        quality: 0,
        implicits: ['Tornado Shot fires 2 additional secondary Projectiles'],
        explicits: [],
      };
      const gloves8Link: Item = {
        id: 'gloves_ts_8l',
        name: 'Tempest Grip',
        baseName: 'Gripped Gloves',
        rarity: 'RARE',
        slotType: 'Gloves',
        quality: 20,
        implicits: ['Tornado Shot fires an additional secondary Projectile'],
        explicits: [
          'Socketed Gems are Supported by Level 25 Faster Attacks Support',
          'Socketed Gems are Supported by Level 25 Slower Projectiles Support',
          'Socketed Gems are Supported by Level 25 Faster Projectiles Support',
          'Socketed Attacks have +90% to Critical Strike Multiplier',
          'Socketed Gems have 16% more Attack and Cast Speed',
        ],
      };
      const makeTsBuild = (opts: { skillPart?: number; withSecondaryEnchants?: boolean }): Build => ({
        ...poe1Base,
        level: 95,
        classId: 'Ranger',
        ascendancyId: 'Deadeye',
        items: {
          bow_ts: bowItem,
          quiver_ts: quiverItem,
          ...(opts.withSecondaryEnchants !== false ? { helm_ts: helmetWithSecondary } : {}),
          gloves_ts_8l: opts.withSecondaryEnchants !== false
            ? gloves8Link
            : { ...gloves8Link, implicits: [] },
        },
        equipped: {
          'Weapon 1': 'bow_ts',
          'Weapon 2': 'quiver_ts',
          ...(opts.withSecondaryEnchants !== false ? { Helmet: 'helm_ts' } : {}),
          Gloves: 'gloves_ts_8l',
        },
        skills: [
          {
            id: 'sg_gloves_ts',
            label: 'Gloves Tornado Shot',
            slot: 'Gloves',
            enabled: true,
            gems: [
              {
                instanceId: 'g_ts',
                gemId: 'poe1_tornadoshot',
                level: 20,
                quality: 20,
                enabled: true,
                ...(opts.skillPart ? { skillPart: opts.skillPart } : {}),
              },
            ],
          },
        ],
        mainSkillGroupId: 'sg_gloves_ts',
        config: {
          ...poe1Base.config,
          enemyIsBoss: 'None',
          enemyLevel: 84,
          enemyFireResist: 0,
          enemyColdResist: 0,
          enemyLightningResist: 0,
          enemyChaosResist: 0,
          enemyArmour: 0,
          enemyEvasion: 10143,
          customMods: [
            '+1200 to Accuracy Rating',
            '+2% to Critical Strike Chance',
            '1200% increased Critical Strike Chance',
            '20% chance to deal Double Damage',
          ].join('\n'),
        },
      });

      const part1Out = calculateBuild(makeTsBuild({ skillPart: 1, withSecondaryEnchants: true }));
      // 1. Primary (1 base + 2 Bow + 2 Quiver = 5) & Secondary Projectiles (3 base + 2 Helmet + 1 Gloves = 6)
      expect(part1Out.offence.projectileCount).toBe(5);
      expect(part1Out.offence.secondaryProjectileCount).toBe(6);

      // 2. Sheet (pre-effective) crit is capped at 100%, while effective crit = 100% * hitChance (< 100%)
      expect(part1Out.offence.hitChance).toBeLessThan(100);
      expect(part1Out.offence.hitChance).toBeGreaterThan(50);
      expect(part1Out.offence.preEffectiveCritChance).toBe(100);
      expect(part1Out.offence.critChance).toBeCloseTo(part1Out.offence.hitChance, 1);
      expect(part1Out.offence.accuracyRating).toBeGreaterThan(0);
      expect(part1Out.offence.enemyEvasion).toBe(10143);
      expect(part1Out.offence.doubleDamageChance).toBe(20);

      // 3. Part 2 ("Combined Average Projectiles") scales up when Helmet (+2) & Gloves (+1) secondary projectiles are present
      const part2Base = calculateBuild(makeTsBuild({ skillPart: 2, withSecondaryEnchants: false }));
      const part2Ench = calculateBuild(makeTsBuild({ skillPart: 2, withSecondaryEnchants: true }));
      expect(part2Base.offence.secondaryProjectileCount).toBe(3);
      expect(part2Ench.offence.secondaryProjectileCount).toBe(6);
      // With 5 primary arrows: base mult = 1 + 0.6*5 = 4.0 vs enchanted mult = 1 + 1.0*5 = 6.0 (exact 1.5x ratio!)
      expect(part2Ench.offence.hitDps / part2Base.offence.hitDps).toBeCloseTo(1.5, 2);

      // 4. Gloves 8-link pseudo-links are reported in offenceSummary & offence breakdown provenance
      expect(part1Out.offence.offenceSummary?.itemGrantedSupports).toHaveLength(3);
      expect(part1Out.offence.offenceSummary?.itemGrantedSupports?.every((s) => s.applied)).toBe(true);
      const offenceRows = part1Out.breakdowns.filter((b) => b.category === 'offence');
      expect(offenceRows.length).toBeGreaterThanOrEqual(7);
      const critRow = offenceRows.find((b) => b.label === 'Critical Strike Chance');
      expect(critRow?.note).toContain('Sheet Crit 100.0%');
      expect(critRow?.noteZh).toContain('面板暴击 100.0%');
      const accRow = offenceRows.find((b) => b.label === 'Accuracy Rating');
      expect(accRow?.total).toBe(part1Out.offence.accuracyRating);
      expect(accRow?.noteZh).toContain('10,143');
      const projRow = offenceRows.find((b) => b.label === 'Projectile Count');
      expect(projRow?.total).toBe(5);
      const secProjRow = offenceRows.find((b) => b.label === 'Secondary Projectiles');
      expect(secProjRow?.total).toBe(6);
      const speedRow = offenceRows.find((b) => b.label === 'Attack Speed');
      expect(speedRow?.sources.some((s) => /Faster Attacks \(Gloves Lv\.25\)/.test(s.source))).toBe(true);
      const dmgScaleRow = offenceRows.find((b) => b.label.includes('Damage Scaling'));
      expect(dmgScaleRow?.sources.some((s) => /Slower Projectiles \(Gloves Lv\.25\)/.test(s.source))).toBe(true);

      // 5. PoE 2 parity: attack/projectile builds also emit offence telemetry & offence breakdowns
      const poe2Sample = createSamplePoe2Build();
      const poe2Out = calculateBuild(poe2Sample);
      expect(poe2Out.offence.preEffectiveCritChance).toBeDefined();
      expect(poe2Out.breakdowns.some((b) => b.category === 'offence')).toBe(true);
      expect(poe2Out.breakdowns.some((b) => b.category === 'defence')).toBe(true);
    });

    it('keeps resolveSkillGroupPseudoLinks strictly aligned with engine for incompatible supports, effective socketed levels, and Squire', () => {
      const dataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../apps/web/public/data');
      registerGemsData(
        'poe1',
        JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-gems.json'), 'utf8')) as CompactGemsPayload,
      );
      registerBaseItems(
        JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-bases.json'), 'utf8')) as CompactBaseItemsPayload,
      );

      const poe1Base = createEmptyBuild('poe1');
      const bowItem: Item = {
        id: 'bow_compat',
        name: 'Test Bow',
        baseName: 'Spine Bow',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 20,
        implicits: [],
        explicits: ['150% increased Physical Damage'],
      };
      // Gloves with:
      // 1) Unscoped Faster Casting Support Lv.20 -> incompatible with Tornado Shot (Attack)
      // 2) Faster Attacks Support Lv.20 + `+2 to Level of Socketed Support Gems` -> beaten by socketed Lv.19 Faster Attacks (eff Lv.21!)
      // 3) Slower Projectiles Support Lv.25 -> active!
      const glovesItem: Item = {
        id: 'gloves_compat',
        name: 'Test Gloves',
        baseName: 'Gripped Gloves',
        rarity: 'RARE',
        slotType: 'Gloves',
        quality: 20,
        implicits: [],
        explicits: [
          '+2 to Level of Socketed Support Gems',
          'Socketed Gems are Supported by Level 20 Faster Casting Support',
          'Socketed Gems are Supported by Level 20 Faster Attacks Support',
          'Socketed Gems are Supported by Level 25 Slower Projectiles Support',
        ],
      };
      const buildCompat: Build = {
        ...poe1Base,
        level: 95,
        classId: 'Ranger',
        items: { bow_compat: bowItem, gloves_compat: glovesItem },
        equipped: { 'Weapon 1': 'bow_compat', Gloves: 'gloves_compat' },
        skills: [
          {
            id: 'sg_compat',
            label: 'TS Gloves',
            slot: 'Gloves',
            enabled: true,
            gems: [
              { instanceId: 'g_ts', gemId: 'poe1_tornadoshot', level: 20, quality: 20, enabled: true },
              { instanceId: 'g_fa19', gemId: 'poe1_supportfasterattacks', level: 19, quality: 0, enabled: true },
            ],
          },
        ],
        mainSkillGroupId: 'sg_compat',
      };

      const engineOut = calculateBuild(buildCompat);
      const engineSupports = engineOut.offence.offenceSummary?.itemGrantedSupports ?? [];
      const uiReport = resolveSkillGroupPseudoLinks(buildCompat, buildCompat.skills[0]!);

      expect(uiReport.supports).toHaveLength(3);
      expect(engineSupports).toHaveLength(3);
      for (let i = 0; i < 3; i++) {
        expect(uiReport.supports[i]!.applied).toBe(engineSupports[i]!.applied);
        expect(uiReport.supports[i]!.inactiveReason).toBe(engineSupports[i]!.inactiveReason);
      }
      const fc = uiReport.supports.find((s) => /faster\s+casting/i.test(s.name.en));
      expect(fc?.applied).toBe(false);
      expect(fc?.inactiveReason).toBe('incompatible');
      const fa = uiReport.supports.find((s) => /faster\s+attacks/i.test(s.name.en));
      expect(fa?.applied).toBe(false);
      expect(fa?.inactiveReason).toBe('higher_socketed');
      const sp = uiReport.supports.find((s) => /slower\s+projectiles/i.test(s.name.en));
      expect(sp?.applied).toBe(true);

      // The Squire bridging an incompatible Spell support (Faster Casting) + compatible Attack support (Faster Attacks) into Weapon 1
      const claw: Item = {
        id: 'claw_sq',
        name: 'Test Claw',
        baseName: 'Imperial Claw',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 20,
        implicits: [],
        explicits: ['150% increased Physical Damage'],
      };
      const squire: Item = {
        id: 'shield_squire',
        name: 'The Squire',
        baseName: 'Elegant Round Shield',
        rarity: 'UNIQUE',
        slotType: 'Weapon 2',
        quality: 20,
        implicits: [],
        explicits: ['Socketed Support Gems can also Support Skills from your Main Hand'],
      };
      const buildSquire: Build = {
        ...poe1Base,
        level: 95,
        classId: 'Ranger',
        items: { claw_sq: claw, shield_squire: squire },
        equipped: { 'Weapon 1': 'claw_sq', 'Weapon 2': 'shield_squire' },
        skills: [
          {
            id: 'sg_mh',
            label: 'MH Attack',
            slot: 'Weapon 1',
            enabled: true,
            gems: [{ instanceId: 'g_cy', gemId: 'poe1_cyclone', level: 20, quality: 0, enabled: true }],
          },
          {
            id: 'sg_sq',
            label: 'Squire Supports',
            slot: 'Weapon 2',
            enabled: true,
            gems: [
              { instanceId: 'sq_fc', gemId: 'poe1_supportfastercasting', level: 20, quality: 0, enabled: true },
              { instanceId: 'sq_fa', gemId: 'poe1_supportfasterattacks', level: 20, quality: 0, enabled: true },
            ],
          },
        ],
        mainSkillGroupId: 'sg_mh',
      };
      const squireReport = resolveSkillGroupPseudoLinks(buildSquire, buildSquire.skills[0]!);
      expect(squireReport.squireBridgedSupports).toHaveLength(2);
      const sqFc = squireReport.squireBridgedSupports.find((s) => /faster\s+casting/i.test(s.name.en));
      const sqFa = squireReport.squireBridgedSupports.find((s) => /faster\s+attacks/i.test(s.name.en));
      expect(sqFc?.applied).toBe(false);
      expect(sqFc?.inactiveReason).toBe('incompatible');
      expect(sqFa?.applied).toBe(true);

      // Duplicate equal-level item supports (implicit + explicit) must not reuse index 0's `applied: true`
      const dupGloves: Item = {
        ...glovesItem,
        id: 'gloves_dup',
        implicits: ['Socketed Gems are Supported by Level 20 Faster Attacks Support'],
        explicits: ['Socketed Gems are Supported by Level 20 Faster Attacks Support'],
      };
      const buildDup: Build = {
        ...poe1Base,
        level: 95,
        classId: 'Ranger',
        items: { bow_compat: bowItem, gloves_dup: dupGloves },
        equipped: { 'Weapon 1': 'bow_compat', Gloves: 'gloves_dup' },
        skills: [
          {
            id: 'sg_dup',
            label: 'Dup Gloves',
            slot: 'Gloves',
            enabled: true,
            gems: [{ instanceId: 'g_ts', gemId: 'poe1_tornadoshot', level: 20, quality: 20, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_dup',
      };
      const dupCalc = calculateBuild(buildDup);
      const dupEngine = dupCalc.offence.offenceSummary?.itemGrantedSupports ?? [];
      const dupUi = resolveSkillGroupPseudoLinks(buildDup, buildDup.skills[0]!, {
        engineItemSupports: dupEngine,
      });
      expect(dupEngine).toHaveLength(2);
      expect(dupUi.supports).toHaveLength(2);
      expect(dupUi.supports[0]!.applied).toBe(true);
      expect(dupUi.supports[1]!.applied).toBe(false);
      expect(dupUi.supports[1]!.inactiveReason).toBe('higher_socketed');

      // Skill group with NO active gem marks item-granted & Squire supports as inactive (`no_active`)
      const noActiveGroup = { ...buildCompat.skills[0]!, gems: [] };
      const noActiveReport = resolveSkillGroupPseudoLinks(buildCompat, noActiveGroup);
      expect(noActiveReport.supports.length).toBeGreaterThan(0);
      expect(noActiveReport.supports.every((s) => !s.applied && s.inactiveReason === 'no_active')).toBe(true);
      const noActiveSquireReport = resolveSkillGroupPseudoLinks(buildSquire, {
        ...buildSquire.skills[0]!,
        gems: [],
      });
      expect(noActiveSquireReport.squireBridgedSupports.length).toBeGreaterThan(0);
      expect(
        noActiveSquireReport.squireBridgedSupports.every(
          (s) => !s.applied && s.inactiveReason === 'no_active',
        ),
      ).toBe(true);
    });

    it('computes PoE 2 Lucky/Bifurcated crit without false Sheet*Hit equations, attributes Spell base crit accurately, and reports exact capped/floored/ignored/inverted resistance notes', () => {
      const dataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../apps/web/public/data');
      registerGemsData(
        'poe1',
        JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-gems.json'), 'utf8')) as CompactGemsPayload,
      );
      registerGemsData(
        'poe2',
        JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-gems.json'), 'utf8')) as CompactGemsPayload,
      );

      // 1. PoE 2 Spell with Lucky Crit & distinct weapon crit vs spell base crit
      const poe2SpellBase = createEmptyBuild('poe2');
      const wand: Item = {
        id: 'poe2_wand',
        name: 'Crit Wand',
        baseName: 'Withered Wand',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 0,
        implicits: [],
        explicits: ['+10% to Spell Critical Hit Chance'],
        weaponStats: {
          weaponType: 'Wand',
          twoHanded: false,
          physicalMin: 10,
          physicalMax: 20,
          attacksPerSecond: 1.4,
          critChance: 12.5,
        },
      };
      const poe2SpellBuild: Build = {
        ...poe2SpellBase,
        level: 90,
        classId: 'Sorceress',
        items: { poe2_wand: wand },
        equipped: { 'Weapon 1': 'poe2_wand' },
        skills: [
          {
            id: 'sg_spark',
            label: 'Spark',
            enabled: true,
            gems: [{ instanceId: 'g_spark', gemId: 'poe2_spark', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_spark',
        config: {
          ...poe2SpellBase.config,
          enemyLightningResist: 15,
          customMods: [
            'Your Critical Hit Chance is Lucky',
            'Damage Penetrates 30% Lightning Resistance',
          ].join('\n'),
        },
      };
      const poe2SpellOut = calculateBuild(poe2SpellBuild);
      // Spell hits always have 100% hit chance, so preEffectiveCritChance === critChance even with Lucky Crit!
      expect(poe2SpellOut.offence.preEffectiveCritChance).toBeCloseTo(poe2SpellOut.offence.critChance, 2);
      const poe2CritRow = poe2SpellOut.breakdowns.find((b) => b.label === 'Critical Strike Chance');
      expect(poe2CritRow?.note).toBeUndefined();
      const baseSpellCritSrc = poe2CritRow?.sources.find((s) => s.source === 'Skill Base Crit Chance');
      expect(baseSpellCritSrc).toBeDefined();
      expect(Number(baseSpellCritSrc?.value)).not.toBe(12.5); // Must use Spark's own base crit, not wand's 12.5% weapon crit!
      // PoE 2 pen floor (0%): 15% Enemy Lightning Res with 30% Pen -> Effective 0%, NOT -15%!
      const poe2PenRow = poe2SpellOut.breakdowns.find((b) => b.label === 'Lightning Penetration & Enemy Res');
      expect(poe2PenRow?.note).toContain('Effective 0%');
      expect(poe2PenRow?.note).toContain('PoE 2 pen floor');

      // 2. PoE 2 Attack with <100% hit + Lucky Crit -> non-linear note (NOT Sheet × Hit = Effective!)
      const poe2Bow: Item = {
        id: 'poe2_bow',
        name: 'Test Bow',
        baseName: 'Dualstring Bow',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 0,
        implicits: [],
        explicits: ['100% increased Physical Damage'],
        weaponStats: {
          weaponType: 'Bow',
          twoHanded: true,
          physicalMin: 100,
          physicalMax: 200,
          attacksPerSecond: 1.4,
          critChance: 10,
        },
      };
      const poe2LuckyAtk: Build = {
        ...poe2SpellBase,
        level: 90,
        classId: 'Ranger',
        items: { poe2_bow: poe2Bow },
        equipped: { 'Weapon 1': 'poe2_bow' },
        skills: [
          {
            id: 'sg_la',
            label: 'Lightning Arrow',
            enabled: true,
            gems: [{ instanceId: 'g_la', gemId: 'poe2_lightningarrow', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_la',
        config: {
          ...poe2SpellBase.config,
          enemyEvasion: 25000,
          customMods: [
            '400% increased Critical Hit Chance',
            'Your Critical Hit Chance is Lucky',
          ].join('\n'),
        },
      };
      const poe2LuckyAtkOut = calculateBuild(poe2LuckyAtk);
      expect(poe2LuckyAtkOut.offence.hitChance).toBeLessThan(100);
      expect(poe2LuckyAtkOut.offence.preEffectiveCritChance!).toBeGreaterThan(poe2LuckyAtkOut.offence.critChance);
      const poe2AtkCritRow = poe2LuckyAtkOut.breakdowns.find((b) => b.label === 'Critical Strike Chance');
      expect(poe2AtkCritRow?.note).toContain('Lucky/Bifurcated');
      expect(poe2AtkCritRow?.note).not.toContain('× Hit Chance');

      // 3. PoE 1 Overcapped 90% enemy res (capped at 75%), IgnoreElementalResistances, and InvertEnemyEleRes
      const poe1FireBase = createEmptyBuild('poe1');
      const makeFireSpell = (enemyFireResist: number, customMods: string): Build => ({
        ...poe1FireBase,
        level: 90,
        classId: 'Witch',
        skills: [
          {
            id: 'sg_fb',
            label: 'Fireball',
            enabled: true,
            gems: [{ instanceId: 'g_fb', gemId: 'poe1_fireball', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_fb',
        config: {
          ...poe1FireBase.config,
          enemyFireResist,
          customMods,
        },
      });

      const overcapOut = calculateBuild(makeFireSpell(90, 'Damage Penetrates 20% Fire Resistance'));
      const overcapPen = overcapOut.breakdowns.find((b) => b.label === 'Fire Penetration & Enemy Res');
      expect(overcapPen?.note).toContain('capped 75%');
      expect(overcapPen?.note).toContain('Effective 55%');

      const ignoreOut = calculateBuild(
        makeFireSpell(
          50,
          [
            '+10% to Critical Strike Chance',
            '1200% increased Critical Strike Chance',
            'Critical Strikes ignore Enemy Monster Elemental Resistances',
          ].join('\n'),
        ),
      );
      const ignorePen = ignoreOut.breakdowns.find((b) => b.label === 'Fire Penetration & Enemy Res');
      expect(ignorePen?.note).toContain('Crits Ignore Res');
      expect(ignorePen?.note).toContain('Effective 0%');

      const invertOut = calculateBuild(makeFireSpell(50, 'Hits treat Enemy Monster Elemental Resistance values as inverted'));
      const invertPen = invertOut.breakdowns.find((b) => b.label === 'Fire Penetration & Enemy Res');
      expect(invertPen?.note).toContain('Inverted Res');
      expect(invertPen?.note).toContain('Effective -50%');

      // Conditional penetration (`Non-Critical Strikes Penetrate 20%`) must NOT emit false `Enemy Res 50% − Pen 0% = Effective ...`
      const condPenOut = calculateBuild(
        makeFireSpell(50, 'Non-Critical Strikes Penetrate 20% of Enemy Elemental Resistances'),
      );
      const condPen = condPenOut.breakdowns.find((b) => b.label === 'Fire Penetration & Enemy Res');
      expect(condPen?.note).toContain('conditional pen/ignore');
      expect(condPen?.note).not.toContain('− Pen 0% =');
    });

    it('computes PoE 1 Perfect Naval Officer Precision (+Watcher Eye) & Perfect Warlord Vitality with multi-Spectre per-Spectre toggles and complete Base/Conversion damage breakdowns', () => {
      const dataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../apps/web/public/data');
      registerTreeData(
        hydrateCompactTree(
          JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-tree-3_30.json'), 'utf8')) as CompactTreePayload,
        ),
      );
      registerGemsData(
        'poe1',
        JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-gems.json'), 'utf8')) as CompactGemsPayload,
      );
      const base = createSamplePoe1Build();
      const bowItem: Item = {
        id: 'bow_test',
        name: 'Test Spine Bow',
        baseName: 'Spine Bow',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 20,
        implicits: [],
        explicits: ['150% increased Physical Damage'],
        weaponStats: {
          physicalMin: 200,
          physicalMax: 400,
          attacksPerSecond: 1.5,
          critChance: 6.5,
          weaponType: 'Bow',
          twoHanded: true,
        },
      };
      const glovesItem: Item = {
        id: 'gloves_test',
        name: 'Cold Conv Gloves',
        baseName: 'Slink Gloves',
        rarity: 'RARE',
        slotType: 'Gloves',
        quality: 0,
        implicits: ['35% of Physical Damage Converted to Cold Damage'],
        explicits: ['Adds 10 to 20 Cold Damage to Attacks'],
      };
      const watchersEye: Item = {
        id: 'jewel_we',
        name: "Watcher's Eye",
        baseName: 'Prismatic Jewel',
        rarity: 'UNIQUE',
        slotType: 'Any',
        quality: 0,
        implicits: [],
        explicits: [
          '15% increased Attack Speed while affected by Precision',
          'Gain 25 Life per Enemy Hit while affected by Vitality',
        ],
      };

      const makeSpectreBuild = (rawInputs: Record<string, string | number | boolean>, rsEnabled = true): Build => ({
        ...base,
        level: 90,
        classId: 'Ranger',
        ascendancyId: 'None',
        items: {
          bow_test: bowItem,
          gloves_test: glovesItem,
          jewel_we: watchersEye,
        },
        equipped: {
          'Weapon 1': 'bow_test',
          Gloves: 'gloves_test',
        },
        tree: {
          ...base.tree,
          allocatedNodeIds: [50459],
          socketedJewels: { 50459: 'jewel_we' },
        },
        skills: [
          {
            id: 'sg_main',
            label: 'Main Bow',
            slot: 'Weapon 1',
            enabled: true,
            gems: [{ instanceId: 'g_ts', gemId: 'poe1_lightningarrow', level: 20, quality: 20, enabled: true }],
          },
          {
            id: 'sg_rs',
            label: 'Spectres',
            slot: 'Boots',
            enabled: true,
            gems: [
              {
                instanceId: 'g_rs',
                gemId: 'poe1_raisespectre',
                level: 20,
                quality: 20,
                enabled: rsEnabled,
              },
            ],
          },
          {
            id: 'sg_hatred',
            label: 'Hatred',
            enabled: true,
            gems: [{ instanceId: 'g_hatred', gemId: 'poe1_hatred', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_main',
        config: {
          ...base.config,
          enemyLevel: 84,
          enemyEvasion: 3200,
          rawInputs,
          customMods: '',
        },
      });

      const plain = calculateBuild(makeSpectreBuild({}));
      const both = calculateBuild(
        makeSpectreBuild({
          activeSpectreBuffs:
            'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/AdmiralHigh_,Metadata/Monsters/LeagueAzmeri/SpecialCorpses/OakHigh',
        }),
      );
      const navalMuted = calculateBuild(
        makeSpectreBuild({
          activeSpectreBuffs:
            'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/AdmiralHigh_,Metadata/Monsters/LeagueAzmeri/SpecialCorpses/OakHigh',
          disabledSpectreBuffs: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/AdmiralHigh_',
        }),
      );
      const masterOff = calculateBuild(
        makeSpectreBuild({
          activeSpectreBuffs:
            'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/AdmiralHigh_,Metadata/Monsters/LeagueAzmeri/SpecialCorpses/OakHigh',
          raiseSpectreEnableBuffs: false,
        }),
      );
      const gemDisabled = calculateBuild(
        makeSpectreBuild(
          {
            activeSpectreBuffs:
              'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/AdmiralHigh_,Metadata/Monsters/LeagueAzmeri/SpecialCorpses/OakHigh',
          },
          false,
        ),
      );

      // Single Raise Spectre gem activates BOTH Perfect Naval Officer (Lv70 Precision: +385 Acc, +38% Crit, Watcher's Eye 15% AS)
      // and Perfect Warlord (Lv70 Vitality: +56.2/s Life Regen) simultaneously!
      expect((both.offence.accuracyRating ?? 0) - (plain.offence.accuracyRating ?? 0)).toBe(385);
      expect(both.offence.speed).toBeGreaterThan(plain.offence.speed * 1.1);
      expect(both.defence.lifeRegen - plain.defence.lifeRegen).toBeCloseTo(56.2, 1);
      expect(both.breakdowns.find((b) => b.label === 'Accuracy Rating')?.sources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            source: 'Spectre: Precision (Perfect Naval Officer)',
            type: 'BASE',
            value: 385,
          }),
        ]),
      );
      expect(both.breakdowns.find((b) => b.label === 'Life Regeneration')?.sources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            source: 'Spectre: Vitality (Perfect Warlord)',
            type: 'BASE',
          }),
        ]),
      );

      // Independent per-Spectre mute turns OFF Perfect Naval Officer while keeping Perfect Warlord Vitality active
      expect(navalMuted.offence.accuracyRating).toBe(plain.offence.accuracyRating);
      expect(navalMuted.offence.speed).toBeCloseTo(plain.offence.speed, 2);
      expect(navalMuted.defence.lifeRegen - plain.defence.lifeRegen).toBeCloseTo(56.2, 1);

      // Master toggle OFF or Raise Spectre gem disabled disables all Spectre buffs cleanly
      expect(masterOff.offence.accuracyRating).toBe(plain.offence.accuracyRating);
      expect(masterOff.defence.lifeRegen).toBe(plain.defence.lifeRegen);
      expect(gemDisabled.offence.accuracyRating).toBe(plain.offence.accuracyRating);
      expect(gemDisabled.defence.lifeRegen).toBe(plain.defence.lifeRegen);

      // Non-Perfect Naval Officer (`AdmiralMid__`) grants Precision ONLY, NOT Perfect-only -5% ColdDamageTaken
      const midSetup = runCalcSetup(
        makeSpectreBuild({ activeSpectreBuffs: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/AdmiralMid__' }),
      );
      const highSetup = runCalcSetup(
        makeSpectreBuild({ activeSpectreBuffs: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/AdmiralHigh_' }),
      );
      expect(midSetup.db.sum('BASE', 'Accuracy')).toBe(highSetup.db.sum('BASE', 'Accuracy'));
      expect(midSetup.db.sum('INC', 'ColdDamageTaken')).toBe(0);
      expect(highSetup.db.sum('INC', 'ColdDamageTaken')).toBe(-5);

      // Additional Azmeri support Spectres (Purity of Ice, Clarity, Dancing Sword, Runic Skeleton, Slashing Horror)
      const plainSetup = runCalcSetup(makeSpectreBuild({}));
      const azmeriSetup = runCalcSetup(
        makeSpectreBuild({
          activeSpectreBuffs: [
            'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/Hailrake/HailrakeHigh',
            'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/ManaPhantasmHigh',
            'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/AnimatedSwordHigh_',
            'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/MegaSkeletonHigh',
            'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/DualstrikeDemonHigh',
          ].join(','),
        }),
      );
      expect(azmeriSetup.db.sum('BASE', 'ColdResist') - plainSetup.db.sum('BASE', 'ColdResist')).toBeGreaterThanOrEqual(29);
      expect(azmeriSetup.db.sum('BASE', 'ColdResistMax') - plainSetup.db.sum('BASE', 'ColdResistMax')).toBe(1);
      expect(azmeriSetup.db.sum('BASE', 'ManaRegen')).toBeCloseTo(1139 / 60, 1);
      expect(azmeriSetup.db.sum('BASE', 'ImpaleChance')).toBe(20);
      expect(azmeriSetup.db.sum('INC', 'ImpaleEffect')).toBe(30);
      expect(azmeriSetup.db.more('PhysicalDamage', ModFlag.Attack)).toBeCloseTo(1.05, 4);
      expect(azmeriSetup.db.sum('BASE', 'PhysicalDamageGainAsFire')).toBe(5);

      // Complete Base & Added Damage (Weapon Base + Flat Added) + Conversion & Gain as Extra rows
      const baseDmgRow = both.breakdowns.find((b) => b.label === 'Base & Added Damage');
      expect(baseDmgRow?.sources.some((s) => s.source.includes('Item (Weapon 1): Test Spine Bow [Physical]'))).toBe(true);
      expect(baseDmgRow?.sources.some((s) => s.source.includes('Item (Gloves): Cold Conv Gloves [Cold]'))).toBe(true);
      const convGainRow = both.breakdowns.find((b) => b.label === 'Conversion & Gain as Extra');
      expect(convGainRow).toBeDefined();
      expect(convGainRow?.unit).toBe('count');
      expect(convGainRow?.total).toBe(convGainRow?.sources.length);
      expect(convGainRow?.note).toContain('Phys → Cold 35%');
      expect(convGainRow?.note).toContain('Phys Extra Cold +39%');
      expect(convGainRow?.sources.some((s) => /\[Phys → Cold\]/.test(s.source))).toBe(true);
      expect(convGainRow?.sources.some((s) => /Hatred.*\[Phys Extra Cold\]/.test(s.source))).toBe(true);

      // Life Regeneration breakdown includes LifeRecoveryRate multiplier & provenance sources
      const recBuild = makeSpectreBuild({
        activeSpectreBuffs: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/OakHigh',
      });
      recBuild.config.customMods = '20% increased Life Recovery Rate';
      const recOut = calculateBuild(recBuild);
      const lifeRegenRow = recOut.breakdowns.find((b) => b.label === 'Life Regeneration');
      expect(lifeRegenRow?.moreMultiplier).toBeCloseTo(1.2, 2);
      expect(lifeRegenRow?.sources.some((s) => /\(Life Recovery Rate\)/.test(s.source))).toBe(true);

      // Non-Perfect GeofriLow (Imperfect Blasphemer): Vulnerability 25% without Smite; mute uses exact variant key
      const geofriLowSetup = runCalcSetup(
        makeSpectreBuild({ activeSpectreBuffs: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/GeofriLow' }),
      );
      expect(geofriLowSetup.auraEval.enemyDb.sum('INC', 'PhysicalDamageTaken')).toBe(25);
      expect(geofriLowSetup.db.sum('BASE', 'LightningMax')).toBe(0);
      const geofriLowMuted = runCalcSetup(
        makeSpectreBuild({
          activeSpectreBuffs: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/GeofriLow',
          disabledSpectreBuffs: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/GeofriLow',
        }),
      );
      expect(geofriLowMuted.auraEval.enemyDb.sum('INC', 'PhysicalDamageTaken')).toBe(0);

      // Dual-wield Cleave (both hands hit simultaneously -> doubled flat added damage) reflects exact per-hand scale in Base & Added Damage
      const dwSword1: Item = {
        id: 'dw_s1',
        name: 'Sword Main',
        baseName: 'Jewelled Foil',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 0,
        implicits: [],
        explicits: [],
        weaponStats: { physicalMin: 50, physicalMax: 100, attacksPerSecond: 1.6, critChance: 5.5, weaponType: 'Sword', twoHanded: false },
      };
      const dwSword2: Item = {
        id: 'dw_s2',
        name: 'Sword Off',
        baseName: 'Jewelled Foil',
        rarity: 'RARE',
        slotType: 'Weapon 2',
        quality: 0,
        implicits: [],
        explicits: [],
        weaponStats: { physicalMin: 50, physicalMax: 100, attacksPerSecond: 1.6, critChance: 5.5, weaponType: 'Sword', twoHanded: false },
      };
      const dwBuild: Build = {
        ...base,
        level: 90,
        classId: 'Duelist',
        ascendancyId: 'None',
        items: { dw_s1: dwSword1, dw_s2: dwSword2, gloves_test: glovesItem },
        equipped: { 'Weapon 1': 'dw_s1', 'Weapon 2': 'dw_s2', Gloves: 'gloves_test' },
        tree: { ...base.tree, allocatedNodeIds: [], socketedJewels: {} },
        skills: [
          {
            id: 'sg_cleave',
            label: 'Cleave',
            slot: 'Weapon 1',
            enabled: true,
            gems: [{ instanceId: 'g_cleave', gemId: 'poe1_cleave', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_cleave',
        config: { ...base.config, rawInputs: {}, customMods: '' },
      };
      const dwOut = calculateBuild(dwBuild);
      const dwBaseRow = dwOut.breakdowns.find((b) => b.label === 'Base & Added Damage');
      const dwColdFlat = dwBaseRow?.sources.find((s) => s.source.includes('Cold Conv Gloves [Cold]'));
      // Cleave hits with both hands simultaneously at 60% per hand -> 1.2× flat effectiveness vs single hand!
      expect(dwColdFlat).toBeDefined();
      expect(String(dwColdFlat?.value)).toContain('→');
    });

    it('computes PoE 1 Animate Guardian quick presets & bound ItemSet buffs (Kingmaker, Crown of the Tyrant R/G/B/W, Dying Breath, Leer Cast, Garb, Legacy of Fury, Intimidate/Unnerve/Exposure) with zero double-counting', () => {
      const dataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../apps/web/public/data');
      registerTreeData(
        hydrateCompactTree(
          JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-tree-3_30.json'), 'utf8')) as CompactTreePayload,
        ),
      );
      registerGemsData(
        'poe1',
        JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-gems.json'), 'utf8')) as CompactGemsPayload,
      );
      const base = createSamplePoe1Build();
      const bowItem: Item = {
        id: 'ag_bow',
        name: 'Test Spine Bow',
        baseName: 'Spine Bow',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 20,
        implicits: [],
        explicits: ['150% increased Physical Damage'],
        weaponStats: {
          physicalMin: 180,
          physicalMax: 360,
          attacksPerSecond: 1.5,
          critChance: 7,
          weaponType: 'Bow',
          twoHanded: true,
        },
      };
      const makeAgBuild = (
        rawInputs: Record<string, string | number | boolean>,
        opts: { agEnabled?: boolean; configPatch?: Partial<Build['config']>; withCurse?: boolean; withItemSet2?: boolean } = {},
      ): Build => {
        const kingmakerItem: Item = {
          id: 'ag_km',
          name: 'Kingmaker',
          baseName: 'Despot Axe',
          rarity: 'UNIQUE',
          slotType: 'Weapon 1',
          quality: 0,
          implicits: [],
          explicits: [
            'Allies within 3 metres have +50% to Critical Strike Multiplier',
            'Allies within 3 metres have Culling Strike',
            'Allies within 3 metres have +10 Fortification',
          ],
        };
        const tyrantGreenItem: Item = {
          id: 'ag_tyrant',
          name: 'Crown of the Tyrant',
          baseName: 'Magistrate Crown',
          rarity: 'UNIQUE',
          slotType: 'Helmet',
          sockets: 'G',
          quality: 0,
          implicits: [],
          explicits: [
            'Enemies within 6 metres have -10% to all Resistances',
            'You and Allies within 6 metres have 56 to 88 added Cold Damage per Green Socket',
          ],
        };
        const legacyBootsItem: Item = {
          id: 'ag_legacy',
          name: 'Legacy of Fury',
          baseName: 'Wyrmscale Boots',
          rarity: 'UNIQUE',
          slotType: 'Boots',
          quality: 0,
          implicits: [],
          explicits: ['Enemies within 3 metres are Scorched', '40% increased Effect of Scorch'],
        };
        return {
          ...base,
          level: 90,
          classId: 'Ranger',
          ascendancyId: 'None',
          items: {
            ag_bow: bowItem,
            ...(opts.withItemSet2 ? { ag_km: kingmakerItem, ag_tyrant: tyrantGreenItem, ag_legacy: legacyBootsItem } : {}),
          },
          equipped: { 'Weapon 1': 'ag_bow' },
          ...(opts.withItemSet2
            ? {
                itemSets: [
                  { id: '1', title: 'Player', equipped: { 'Weapon 1': 'ag_bow' } },
                  { id: '2', title: 'Animate Guardian', equipped: { 'Weapon 1': 'ag_km', Helmet: 'ag_tyrant', Boots: 'ag_legacy' } },
                ],
                activeItemSetIndex: 0,
              }
            : {}),
          tree: { ...base.tree, allocatedNodeIds: [50459], socketedJewels: {} },
          skills: [
            {
              id: 'sg_main',
              label: 'Main',
              slot: 'Weapon 1',
              enabled: true,
              gems: [{ instanceId: 'g_la', gemId: 'poe1_lightningarrow', level: 20, quality: 0, enabled: true }],
            },
            {
              id: 'sg_ag',
              label: 'AG',
              slot: 'Boots',
              enabled: true,
              gems: [
                {
                  instanceId: 'g_ag',
                  gemId: 'poe1_animateguardian',
                  level: 20,
                  quality: 20,
                  enabled: opts.agEnabled ?? true,
                  ...(opts.withItemSet2 ? { skillMinionItemSet: '2' } : {}),
                },
              ],
            },
            ...(opts.withCurse
              ? [
                  {
                    id: 'sg_curse',
                    label: 'Frostbite',
                    enabled: true,
                    gems: [{ instanceId: 'g_fb', gemId: 'poe1_frostbite', level: 20, quality: 0, enabled: true }],
                  },
                ]
              : []),
          ],
          mainSkillGroupId: 'sg_main',
          config: {
            ...base.config,
            enemyColdResist: 40,
            enemyFireResist: 40,
            enemyLightningResist: 40,
            enemyChaosResist: 40,
            fortified: false,
            enemyIntimidated: false,
            enemyUnnerved: false,
            rawInputs,
            customMods: '',
            ...(opts.configPatch ?? {}),
          },
        };
      };

      const plain = calculateBuild(makeAgBuild({}));

      // 1. Kingmaker preset: +50% Crit Multi, Culling Strike (10%), +10 Fortification (+11.1% Max Phys Hit)
      const km = calculateBuild(makeAgBuild({ activeAnimateGuardianItems: 'kingmaker' }));
      expect(km.offence.critMultiplier - plain.offence.critMultiplier).toBe(50);
      expect(km.offence.totalDps).toBeGreaterThan(plain.offence.totalDps * 1.1);
      expect(km.defence.maxPhysHitTaken / plain.defence.maxPhysHitTaken).toBeCloseTo(1 / 0.9, 2);
      expect(km.breakdowns.find((b) => b.label === 'Critical Strike Multiplier')?.sources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ source: 'Animate Guardian: Kingmaker', type: 'BASE', value: 50 }),
        ]),
      );
      // Fortification no double-count when player already has 20 stacks configured
      const fort20Plain = calculateBuild(makeAgBuild({}, { configPatch: { fortified: true, fortificationStacks: 20 } }));
      const fort20Km = calculateBuild(
        makeAgBuild({ activeAnimateGuardianItems: 'kingmaker' }, { configPatch: { fortified: true, fortificationStacks: 20 } }),
      );
      expect(fort20Km.defence.maxPhysHitTaken).toBe(fort20Plain.defence.maxPhysHitTaken);

      // 2. Crown of the Tyrant all 4 socket colors (Red Fire, Green Cold, Blue Lightning, White Chaos) + -10% all res
      const tyrantRed = runCalcSetup(makeAgBuild({ activeAnimateGuardianItems: 'crown_of_the_tyrant_red' }));
      const tyrantGreen = runCalcSetup(makeAgBuild({ activeAnimateGuardianItems: 'crown_of_the_tyrant_green' }));
      const tyrantBlue = runCalcSetup(makeAgBuild({ activeAnimateGuardianItems: 'crown_of_the_tyrant_blue' }));
      const tyrantWhite = runCalcSetup(makeAgBuild({ activeAnimateGuardianItems: 'crown_of_the_tyrant_white' }));
      expect(tyrantRed.db.sum('BASE', 'FireMin')).toBe(64);
      expect(tyrantRed.db.sum('BASE', 'FireMax')).toBe(96);
      expect(tyrantGreen.db.sum('BASE', 'ColdMin')).toBe(56);
      expect(tyrantGreen.db.sum('BASE', 'ColdMax')).toBe(88);
      expect(tyrantBlue.db.sum('BASE', 'LightningMin')).toBe(16);
      expect(tyrantBlue.db.sum('BASE', 'LightningMax')).toBe(144);
      expect(tyrantWhite.db.sum('BASE', 'ChaosMin')).toBe(47);
      expect(tyrantWhite.db.sum('BASE', 'ChaosMax')).toBe(61);
      expect(tyrantGreen.auraEval.enemyDb.sum('BASE', 'ColdResist')).toBe(-10);
      expect(tyrantGreen.auraEval.enemyDb.sum('BASE', 'ChaosResist')).toBe(-10);

      // 3. Dying Breath: +18% Damage & +18% Curse Effect scaling Frostbite on enemy
      const cursePlain = runCalcSetup(makeAgBuild({}, { withCurse: true }));
      const curseDyingBreath = runCalcSetup(makeAgBuild({ activeAnimateGuardianItems: 'dying_breath' }, { withCurse: true }));
      expect(curseDyingBreath.db.sum('INC', 'Damage') - cursePlain.db.sum('INC', 'Damage')).toBe(18);
      expect(curseDyingBreath.auraEval.enemyDb.sum('BASE', 'ColdResist')).toBeLessThan(
        cursePlain.auraEval.enemyDb.sum('BASE', 'ColdResist'),
      );

      // 4. Leer Cast (+50% Damage), Garb of the Ephemeral (MinimumActionSpeed MAX 100 floors Self-Chill + EnemyCannotCrit), Sign of the Sin Eater (Ailment immune)
      const utilSetup = runCalcSetup(
        makeAgBuild({
          activeAnimateGuardianItems: 'sign_of_the_sin_eater,leer_cast,garb_of_the_ephemeral',
        }),
      );
      expect(utilSetup.db.sum('INC', 'Damage')).toBeGreaterThanOrEqual(50);
      expect(utilSetup.db.max('MinimumActionSpeed')).toBe(100);
      expect(utilSetup.db.flag('EnemyCannotCrit')).toBe(true);
      expect(utilSetup.db.flag('ElementalAilmentImmune')).toBe(true);
      // Real calculated Action Speed floor under 30% Self-Chill: Garb restores speed & movement speed to unchilled base!
      const chilledNoGarb = calculateBuild(
        makeAgBuild({ conditionChilled: true, conditionChilledEffect: 30 }),
      );
      const chilledWithGarb = calculateBuild(
        makeAgBuild({
          conditionChilled: true,
          conditionChilledEffect: 30,
          activeAnimateGuardianItems: 'garb_of_the_ephemeral',
        }),
      );
      expect(chilledNoGarb.offence.speed).toBeCloseTo(plain.offence.speed * 0.7, 2);
      expect(chilledWithGarb.offence.speed).toBeCloseTo(plain.offence.speed, 2);
      expect(chilledWithGarb.defence.movementSpeedPct).toBe(plain.defence.movementSpeedPct);

      // 4b. Physical slot occupancy: bound rare helmet (with NO aura/debuff mods) blocks Crown of the Tyrant preset!
      const rareHelmAgBuild = makeAgBuild({ activeAnimateGuardianItems: 'crown_of_the_tyrant_green' });
      const rareAgHelm: Item = {
        id: 'ag_rare_helm',
        name: 'Plain Rare Helm',
        baseName: 'Hubris Circlet',
        rarity: 'RARE',
        slotType: 'Helmet',
        quality: 0,
        implicits: [],
        explicits: ['+100 to maximum Life'],
      };
      rareHelmAgBuild.items.ag_rare_helm = rareAgHelm;
      rareHelmAgBuild.itemSets = [
        { id: '1', title: 'Player', equipped: { 'Weapon 1': 'ag_bow' } },
        { id: '2', title: 'AG', equipped: { Helmet: 'ag_rare_helm' } },
      ];
      rareHelmAgBuild.activeItemSetIndex = 0;
      rareHelmAgBuild.skills[1]!.gems[0]!.skillMinionItemSet = '2';
      const rareHelmOut = calculateBuild(rareHelmAgBuild);
      expect(rareHelmOut.offence.totalDps).toBe(plain.offence.totalDps);

      // 4c. Unique Gloves conflict: Asenath's Gentle Touch blocks Eldritch Exposure Gloves in raw CSV!
      const asenathConflictSetup = runCalcSetup(
        makeAgBuild({ activeAnimateGuardianItems: 'asenaths_gentle_touch,gloves_cold_exposure' }),
      );
      expect(asenathConflictSetup.auraEval.enemyDb.sum('BASE', 'ColdResist')).toBe(0);

      // 4d. Inactive weapon-swap AG gem applies zero buffs & zero Scorch
      const swapAgBuild = makeAgBuild(
        { activeAnimateGuardianItems: 'kingmaker,legacy_of_fury' },
        { withItemSet2: true },
      );
      swapAgBuild.skills[1]!.slot = 'Weapon 1 Swap';
      swapAgBuild.activeWeaponSet = 1;
      const swapOut = calculateBuild(swapAgBuild);
      expect(swapOut.offence.totalDps).toBe(plain.offence.totalDps);
      expect(swapOut.defence.maxPhysHitTaken).toBe(plain.defence.maxPhysHitTaken);

      // 5. Competing PoE 1 Scorch sources: single strongest magnitude wins across Config, Skitterbot, Player gear & AG!
      const scorchPlain = calculateBuild(makeAgBuild({}));
      const scorchCfg10 = calculateBuild(makeAgBuild({ conditionEnemyScorched: true, conditionScorchedEffect: 10 }));
      const scorchCfg20 = calculateBuild(makeAgBuild({ conditionEnemyScorched: true, conditionScorchedEffect: 20 }));
      const legacy = calculateBuild(makeAgBuild({ activeAnimateGuardianItems: 'legacy_of_fury' }));
      // Configured Scorch 10% must NOT suppress stronger AG Legacy of Fury 14% (and must NOT stack to 24%!)
      const agPlusCfg10 = calculateBuild(
        makeAgBuild({ activeAnimateGuardianItems: 'legacy_of_fury', conditionEnemyScorched: true, conditionScorchedEffect: 10 }),
      );
      expect(legacy.offence.totalDps).toBeGreaterThan(scorchCfg10.offence.totalDps);
      expect(agPlusCfg10.offence.totalDps).toBeCloseTo(legacy.offence.totalDps, 1);
      // Stronger Configured Scorch 20% beats AG 14% without stacking
      const agPlusCfg20 = calculateBuild(
        makeAgBuild({ activeAnimateGuardianItems: 'legacy_of_fury', conditionEnemyScorched: true, conditionScorchedEffect: 20 }),
      );
      expect(agPlusCfg20.offence.totalDps).toBeCloseTo(scorchCfg20.offence.totalDps, 1);
      // Turning AG master toggle OFF with Config 10% restores exact Config 10% DPS!
      const agOffPlusCfg10 = calculateBuild(
        makeAgBuild({
          activeAnimateGuardianItems: 'legacy_of_fury',
          animateGuardianEnableBuffs: false,
          conditionEnemyScorched: true,
          conditionScorchedEffect: 10,
        }),
      );
      expect(agOffPlusCfg10.offence.totalDps).toBeCloseTo(scorchCfg10.offence.totalDps, 1);
      // Competing Scorching Skitterbot (10% base vs 20% at +100% Skitterbot Ailment Effect) + AG Legacy of Fury (14%) never stacks!
      const makeSkitterAgBuild = (rawInputs: Record<string, string | number | boolean>, customMods = ''): Build => {
        const b = makeAgBuild(rawInputs);
        b.skills.push({
          id: 'sg_skitter',
          label: 'Skitterbots',
          enabled: true,
          gems: [{ instanceId: 'g_skitter', gemId: 'poe1_summonskitterbots', level: 20, quality: 0, enabled: true }],
        });
        b.config.customMods = `Summon Skitterbots also summons a Scorching Skitterbot${customMods ? `\n${customMods}` : ''}`;
        return b;
      };
      const skitter10Only = calculateBuild(makeSkitterAgBuild({}));
      const skitter10PlusCfg14 = calculateBuild(
        makeSkitterAgBuild({ conditionEnemyScorched: true, conditionScorchedEffect: 14 }),
      );
      const skitter10PlusAg14 = calculateBuild(makeSkitterAgBuild({ activeAnimateGuardianItems: 'legacy_of_fury' }));
      const skitter10PlusAgOff = calculateBuild(
        makeSkitterAgBuild({ activeAnimateGuardianItems: 'legacy_of_fury', animateGuardianEnableBuffs: false }),
      );
      // AG 14% beats Skitterbot 10% -> exact -14% Ele Res (matches Config 14% + Skitterbots, NOT stacked -24%!)
      expect(skitter10PlusAg14.offence.totalDps).toBeGreaterThan(skitter10Only.offence.totalDps);
      expect(skitter10PlusAg14.offence.totalDps).toBeCloseTo(skitter10PlusCfg14.offence.totalDps, 1);
      expect(skitter10PlusAgOff.offence.totalDps).toBeCloseTo(skitter10Only.offence.totalDps, 1);
      const skitterAgPenNote = skitter10PlusAg14.breakdowns.find((b) => /Penetration & Enemy Res/i.test(b.label))?.note ?? '';
      expect(skitterAgPenNote).toContain('26%'); // 40% base res - 14% Scorch = 26% (NOT 40 - 24 = 16%!)
      // Boosted Skitterbot 20% beats AG 14% -> exact -20% Ele Res (NOT stacked -34%!)
      const skitter20Only = calculateBuild(
        makeSkitterAgBuild({}, '100% increased Effect of Non-Damaging Ailments inflicted by Summoned Skitterbots'),
      );
      const skitter20PlusAg14 = calculateBuild(
        makeSkitterAgBuild(
          { activeAnimateGuardianItems: 'legacy_of_fury' },
          '100% increased Effect of Non-Damaging Ailments inflicted by Summoned Skitterbots',
        ),
      );
      expect(skitter20PlusAg14.offence.totalDps).toBeCloseTo(skitter20Only.offence.totalDps, 1);
      const skitter20PenNote = skitter20PlusAg14.breakdowns.find((b) => /Penetration & Enemy Res/i.test(b.label))?.note ?? '';
      expect(skitter20PenNote).toContain('20%'); // 40% base res - 20% Scorch = 20% (NOT 40 - 34 = 6%!)
      // Player-equipped Legacy of Fury (14%) + Config 10% + AG Legacy of Fury (14%) + unbound AG never stacks or suppresses!
      const playerLofBuild = makeAgBuild({
        activeAnimateGuardianItems: 'legacy_of_fury',
        conditionEnemyScorched: true,
        conditionScorchedEffect: 10,
      });
      playerLofBuild.items.player_lof = {
        id: 'player_lof',
        name: 'Legacy of Fury',
        baseName: 'Wyrmscale Boots',
        rarity: 'UNIQUE',
        slotType: 'Boots',
        quality: 0,
        implicits: [],
        explicits: ['Enemies within 3 metres are Scorched', '40% increased Effect of Scorch'],
      };
      playerLofBuild.equipped.Boots = 'player_lof';
      const playerLofPlusAg = calculateBuild(playerLofBuild);
      expect(playerLofPlusAg.offence.totalDps).toBeCloseTo(legacy.offence.totalDps, 1);
      expect(scorchPlain.offence.totalDps).toBeLessThan(legacy.offence.totalDps);

      // 5b. Intimidate Gloves + Cold Exposure Gloves (no double-count!)
      const intimAg = calculateBuild(makeAgBuild({ activeAnimateGuardianItems: 'gloves_intimidate' }));
      const intimCfgOnly = calculateBuild(makeAgBuild({}, { configPatch: { enemyIntimidated: true } }));
      const intimBoth = calculateBuild(
        makeAgBuild({ activeAnimateGuardianItems: 'gloves_intimidate' }, { configPatch: { enemyIntimidated: true } }),
      );
      expect(intimAg.offence.totalDps).toBeCloseTo(intimCfgOnly.offence.totalDps, 1);
      expect(intimBoth.offence.totalDps).toBeCloseTo(intimCfgOnly.offence.totalDps, 1);

      const expAg = calculateBuild(makeAgBuild({ activeAnimateGuardianItems: 'gloves_cold_exposure' }));
      const expBoth = calculateBuild(
        makeAgBuild({ activeAnimateGuardianItems: 'gloves_cold_exposure' }, { configPatch: { enemyColdExposure: true } }),
      );
      // AG Eldritch Cold Exposure (-11%) beats Config Cold Exposure (-10%) without stacking!
      expect(expBoth.offence.totalDps).toBeCloseTo(expAg.offence.totalDps, 1);

      // 6. Native bound ItemSet 2 (Kingmaker + Green Tyrant + Legacy of Fury) matches presets AND deduplicates when both are set!
      const itemSetOnly = calculateBuild(makeAgBuild({}, { withItemSet2: true }));
      const presetEquiv = calculateBuild(
        makeAgBuild({ activeAnimateGuardianItems: 'kingmaker,crown_of_the_tyrant_green,legacy_of_fury' }),
      );
      const itemSetPlusDupPresets = calculateBuild(
        makeAgBuild(
          { activeAnimateGuardianItems: 'kingmaker,crown_of_the_tyrant_green,legacy_of_fury' },
          { withItemSet2: true },
        ),
      );
      expect(itemSetOnly.offence.totalDps).toBeCloseTo(presetEquiv.offence.totalDps, 1);
      expect(itemSetPlusDupPresets.offence.totalDps).toBeCloseTo(itemSetOnly.offence.totalDps, 1);
      expect(itemSetOnly.defence.maxPhysHitTaken).toBe(presetEquiv.defence.maxPhysHitTaken);

      // 7. Master toggle OFF & disabled Animate Guardian gem cleanly disable all AG buffs
      const masterOff = calculateBuild(
        makeAgBuild(
          { activeAnimateGuardianItems: 'kingmaker,crown_of_the_tyrant_green', animateGuardianEnableBuffs: false },
          { withItemSet2: true },
        ),
      );
      const gemOff = calculateBuild(
        makeAgBuild({ activeAnimateGuardianItems: 'kingmaker,crown_of_the_tyrant_green' }, { agEnabled: false, withItemSet2: true }),
      );
      expect(masterOff.offence.totalDps).toBe(plain.offence.totalDps);
      expect(masterOff.defence.maxPhysHitTaken).toBe(plain.defence.maxPhysHitTaken);
      expect(gemOff.offence.totalDps).toBe(plain.offence.totalDps);
      expect(gemOff.defence.maxPhysHitTaken).toBe(plain.defence.maxPhysHitTaken);
    });

    it('PoE 1 & PoE 2 Attack Speed Multiplier transparency, Action Speed provenance, Trauma 100% base speed & special speed breakdowns (Issue #12)', () => {
      const dataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../apps/web/public/data');
      for (const game of ['poe1', 'poe2'] as const) {
        registerGemsData(
          game,
          JSON.parse(fs.readFileSync(path.join(dataDir, `${game}-gems.json`), 'utf8')) as CompactGemsPayload,
        );
        registerBaseItems(
          JSON.parse(fs.readFileSync(path.join(dataDir, `${game}-bases.json`), 'utf8')) as CompactBaseItemsPayload,
        );
      }

      // 1. PoE 1 Tornado Shot (80% base attack speed) with 2.20 APS Spine Bow (1.40 base + 57% local AS),
      //    16% more Gloves, Awakened Vicious Projectiles (-10% less), Boots 6% Action Speed, and Tailwind (+8% Action Speed).
      const makeTsSpeedBuild = (opts?: {
        tailwind?: boolean;
        onslaught?: boolean;
        frenzy?: boolean;
        momentum?: boolean;
        boots?: boolean;
      }): Build => {
        const base = createSamplePoe1Build();
        const items: Record<string, Item> = {
          bow: {
            id: 'bow',
            name: 'Gale Spine',
            baseName: 'Spine Bow',
            rarity: 'RARE',
            slotType: 'Weapon 1',
            quality: 30,
            localStatsPrecomputed: false,
            weaponStats: {
              weaponType: 'Bow',
              twoHanded: true,
              physicalMin: 38,
              physicalMax: 115,
              attacksPerSecond: 1.4,
              critChance: 6.5,
            },
            implicits: ['8% increased Attack Speed'],
            explicits: [
              '200% increased Physical Damage',
              'Adds 40 to 80 Physical Damage',
              '19% increased Attack Speed',
              '30% increased Attack Speed',
            ],
          },
          gloves: {
            id: 'gloves',
            name: 'Storm Grip',
            baseName: 'Gripped Gloves',
            rarity: 'RARE',
            slotType: 'Gloves',
            quality: 20,
            implicits: [],
            explicits: [
              'Socketed Gems are Supported by Level 25 Faster Attacks Support',
              'Socketed Gems have 16% more Attack and Cast Speed',
              '14% increased Attack Speed',
            ],
          },
          boots: {
            id: 'boots',
            name: 'Phantom Stride',
            baseName: 'Phantom Boots',
            rarity: 'RARE',
            slotType: 'Boots',
            quality: 20,
            implicits: ['6% increased Action Speed'],
            explicits: [],
          },
        };
        const gems = [
          { instanceId: 'ts', gemId: 'poe1_tornadoshot', level: 20, quality: 20, enabled: true },
          { instanceId: 'avp', gemId: 'poe1_supportawakenedviciousprojectiles', level: 6, quality: 20, enabled: true },
          ...(opts?.momentum !== false
            ? [{ instanceId: 'mom', gemId: 'poe1_supportmomentum', level: 1, quality: 0, enabled: true }]
            : []),
        ];
        return {
          ...base,
          level: 95,
          classId: 'Ranger',
          ascendancyId: 'Deadeye',
          tree: { ...base.tree, allocatedNodeIds: [] },
          items,
          equipped: {
            'Weapon 1': 'bow',
            Gloves: 'gloves',
            ...(opts?.boots !== false ? { Boots: 'boots' } : {}),
          },
          mainSkillGroupId: 'sg_ts',
          skills: [{ id: 'sg_ts', label: 'Tornado Shot', slot: 'Gloves', enabled: true, gems }],
          config: {
            ...base.config,
            buffTailwind: opts?.tailwind ?? true,
            onslaught: opts?.onslaught ?? true,
            useFrenzyCharges: opts?.frenzy ?? true,
            frenzyCharges: 3,
            rawInputs: {
              ...(opts?.tailwind ?? true ? { buffTailwind: true } : {}),
              ...(opts?.onslaught ?? true ? { buffOnslaught: true } : {}),
              ...(opts?.frenzy ?? true ? { useFrenzyCharges: true, frenzyCharges: 3 } : {}),
            },
          },
        };
      };

      const combatRes = calculateBuild(makeTsSpeedBuild());
      const combatRow = combatRes.breakdowns.find((r) => r.label === 'Attack Speed');
      expect(combatRow).toBeDefined();
      // Spine Bow 1.40 * (1 + 8% + 19% + 30%) = 2.198 ≈ 2.20 -> × 80% = 1.76
      expect(combatRow!.base).toBeCloseTo(1.76, 2);
      expect(combatRow!.note).toContain('Weapon Base APS 2.20 × Skill Attack Speed 80% = 1.76 /s');
      expect(combatRow!.note).toContain('Action Speed ×1.14 (+14%, excluded from in-game sheet)');
      expect(combatRow!.noteZh).toContain('武器基础攻速 2.20 × 技能攻击速度效用 80% = 1.76 /s');
      expect(combatRow!.noteZh).toContain('行动速度 ×1.14（+14%，游戏内站街面板不计入）');
      expect(combatRow!.noteZhTw).toContain('武器基礎攻速 2.20 × 技能攻擊速度效用 80% = 1.76 /s');
      expect(combatRow!.sources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ source: 'Weapon Base APS', type: 'BASE', value: '2.20 /s' }),
          expect.objectContaining({
            source: 'Skill Base Attack Speed: Tornado Shot',
            type: 'BASE',
            value: '×80% (→1.76 /s)',
          }),
          expect.objectContaining({ source: 'Action Speed Total', type: 'MORE', value: 14 }),
          expect.objectContaining({
            source: 'Item (Boots): Phantom Stride [Implicit] (Action Speed)',
            type: 'FLAG',
            value: '+6%',
          }),
          expect.objectContaining({ source: 'Tailwind (Action Speed)', type: 'FLAG', value: '+8%' }),
        ]),
      );
      // Multiplicative MORE rows reproduce `moreMultiplier` without double-compounding additive Action Speed
      const combatMoreProduct = combatRow!.sources
        .filter((s) => s.type === 'MORE' && typeof s.value === 'number')
        .reduce((prod, s) => prod * (1 + Number(s.value) / 100), 1);
      expect(combatMoreProduct).toBeCloseTo(combatRow!.moreMultiplier, 2);
      expect(combatRow!.sources.some((s) => s.source === 'Action Speed (Tailwind / Boots)')).toBe(false);

      // Disabling combat-only buffs (Tailwind, Onslaught, Frenzy, Momentum) drops APS cleanly
      const hideoutRes = calculateBuild(
        makeTsSpeedBuild({ tailwind: false, onslaught: false, frenzy: false, momentum: false }),
      );
      expect(hideoutRes.offence.speed).toBeLessThan(combatRes.offence.speed * 0.72);
      const hideoutRow = hideoutRes.breakdowns.find((r) => r.label === 'Attack Speed')!;
      expect(hideoutRow.note).toContain('Action Speed ×1.06 (+6%, excluded from in-game sheet)');
      expect(hideoutRow.sources.some((s) => s.source.includes('Tailwind'))).toBe(false);

      // 2. PoE 1 Trauma Support on a 100% base-speed strike (Glacial Hammer, asm omitted -> 1.0, NOT 0.85!)
      const makeTraumaBuild = (customMods = ''): Build => {
        const base = createSamplePoe1Build();
        const mace: Item = {
          id: 'mace',
          name: 'Iron Breaker',
          baseName: 'Behemoth Mace',
          rarity: 'RARE',
          slotType: 'Weapon 1',
          quality: 20,
          localStatsPrecomputed: false,
          weaponStats: {
            weaponType: 'Mace',
            twoHanded: false,
            physicalMin: 40,
            physicalMax: 80,
            attacksPerSecond: 1.35,
            critChance: 5,
          },
          implicits: [],
          explicits: ['150% increased Physical Damage', '20% increased Attack Speed'],
        };
        return {
          ...base,
          level: 90,
          classId: 'Marauder',
          ascendancyId: 'Juggernaut',
          tree: { ...base.tree, allocatedNodeIds: [] },
          items: { mace },
          equipped: { 'Weapon 1': 'mace' },
          mainSkillGroupId: 'sg_gh',
          skills: [
            {
              id: 'sg_gh',
              label: 'Glacial Hammer',
              enabled: true,
              gems: [
                { instanceId: 'gh', gemId: 'poe1_glacialhammer', level: 20, quality: 0, enabled: true },
                { instanceId: 'tr', gemId: 'poe1_supporttrauma', level: 20, quality: 0, enabled: true },
              ],
            },
          ],
          config: {
            ...base.config,
            customMods: `Hits can't be Evaded\n${customMods}`.trim(),
          },
        };
      };
      const ghTrauma = calculateBuild(makeTraumaBuild());
      const ghTraumaSlow = calculateBuild(makeTraumaBuild('15% less Attack Speed'));
      // 1.0 vs 0.85 base attack speed increases BOTH attack rate (+17.6%) and sustainable Trauma stacks per hit!
      expect(ghTrauma.offence.averageHit).toBeGreaterThan(ghTraumaSlow.offence.averageHit * 1.07);
      expect(ghTrauma.offence.totalDps / ghTraumaSlow.offence.totalDps).toBeGreaterThan(1.25);

      // 3. Action Speed Floor override (100% floor under Chill -15%)
      const floorBuild = makeTsSpeedBuild({ tailwind: false, boots: false });
      floorBuild.config.customMods =
        '15% reduced Action Speed\nAction Speed cannot be modified to below Base Value';
      const floorRes = calculateBuild(floorBuild);
      const floorRow = floorRes.breakdowns.find((r) => r.label === 'Attack Speed')!;
      expect(floorRow.sources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ source: 'Action Speed Floor', type: 'OVERRIDE', value: '100%' }),
        ]),
      );

      // 4. Wilma's Requital (Cast Speed increases apply to Attack Speed; Cast Speed MORE does not)
      const wilmaBuild = makeTsSpeedBuild({ tailwind: false, onslaught: false, frenzy: false, momentum: false });
      wilmaBuild.config.customMods =
        'Increases and Reductions to Cast Speed apply to Attack Speed\n30% increased Cast Speed\n20% more Cast Speed';
      const wilmaRes = calculateBuild(wilmaBuild);
      const wilmaRow = wilmaRes.breakdowns.find((r) => r.label === 'Attack Speed')!;
      expect(wilmaRow.sources.some((s) => s.type === 'INC' && s.value === 30)).toBe(true);
      expect(wilmaRow.sources.some((s) => s.type === 'MORE' && s.value === 20)).toBe(false);

      // 5. Trap Throwing Speed breakdown uses Trap Base Throw Rate + TrapThrowingSpeed sources
      const trapBase = createSamplePoe1Build();
      const trapRes = calculateBuild({
        ...trapBase,
        tree: { ...trapBase.tree, allocatedNodeIds: [] },
        items: {},
        equipped: {},
        mainSkillGroupId: 'sg_trap',
        skills: [
          {
            id: 'sg_trap',
            label: 'Explosive Trap',
            enabled: true,
            gems: [{ instanceId: 'et', gemId: 'poe1_explosivetrap', level: 20, quality: 0, enabled: true }],
          },
        ],
        config: {
          ...trapBase.config,
          customMods: '40% increased Trap Throwing Speed',
        },
      });
      const trapRow = trapRes.breakdowns.find((r) => r.label === 'Cast Speed')!;
      expect(trapRow.base).toBeCloseTo(1.67, 2);
      expect(trapRow.incPct).toBe(40);
      expect(trapRow.sources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ source: 'Trap Base Throw Rate', type: 'BASE' }),
          expect.objectContaining({ type: 'INC', value: 40 }),
        ]),
      );

      // 6. PoE 2 Rain of Arrows (80% base attack speed) shows Weapon Base APS × Skill Attack Speed 80%
      const poe2Base = createSamplePoe2Build();
      const poe2Bow: Item = {
        id: 'p2bow',
        name: 'Ash Bow',
        baseName: 'Shortbow',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 0,
        weaponStats: {
          weaponType: 'Bow',
          twoHanded: true,
          physicalMin: 20,
          physicalMax: 40,
          attacksPerSecond: 1.25,
          critChance: 5,
        },
        implicits: [],
        explicits: ['50% increased Physical Damage'],
      };
      const poe2Res = calculateBuild({
        ...poe2Base,
        tree: { ...poe2Base.tree, allocatedNodeIds: [] },
        items: { p2bow: poe2Bow },
        equipped: { 'Weapon 1': 'p2bow' },
        mainSkillGroupId: 'sg_p2roa',
        skills: [
          {
            id: 'sg_p2roa',
            label: 'Rain of Arrows',
            enabled: true,
            gems: [{ instanceId: 'roa', gemId: 'poe2_rainofarrows', level: 20, quality: 0, enabled: true }],
          },
        ],
      });
      const poe2Row = poe2Res.breakdowns.find((r) => r.label === 'Attack Speed')!;
      expect(poe2Row.base).toBeCloseTo(1.0, 2);
      expect(poe2Row.note).toContain('Weapon Base APS 1.25 × Skill Attack Speed 80% = 1.00 /s');
      expect(poe2Row.noteZh).toContain('武器基础攻速 1.25 × 技能攻击速度效用 80% = 1.00 /s');
      expect(poe2Row.sources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ source: 'Weapon Base APS', type: 'BASE', value: '1.25 /s' }),
          expect.objectContaining({
            source: 'Skill Base Attack Speed: Rain of Arrows',
            type: 'BASE',
            value: '×80% (→1.00 /s)',
          }),
        ]),
      );

      // 7. Codex review regression coverage for all omitted cadence stages & clamps:
      // 7a. Dual-wield per-hand speed (MainHand / OffHand differential attack speed)
      const dwBase = createSamplePoe1Build();
      const dwSword1: Item = {
        id: 'dw1',
        name: 'Fast Foil',
        baseName: 'Jewelled Foil',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 20,
        weaponStats: { weaponType: 'Sword', twoHanded: false, physicalMin: 40, physicalMax: 80, attacksPerSecond: 1.8, critChance: 5.5 },
        implicits: [],
        explicits: [],
      };
      const dwAxe2: Item = {
        id: 'dw2',
        name: 'Heavy Axe',
        baseName: 'Siege Axe',
        rarity: 'RARE',
        slotType: 'Weapon 2',
        quality: 20,
        weaponStats: { weaponType: 'Axe', twoHanded: false, physicalMin: 50, physicalMax: 90, attacksPerSecond: 1.4, critChance: 5 },
        implicits: [],
        explicits: [],
      };
      const dwRes = calculateBuild({
        ...dwBase,
        tree: { ...dwBase.tree, allocatedNodeIds: [] },
        items: { dw1: dwSword1, dw2: dwAxe2 },
        equipped: { 'Weapon 1': 'dw1', 'Weapon 2': 'dw2' },
        mainSkillGroupId: 'sg_dw',
        skills: [
          {
            id: 'sg_dw',
            label: 'Double Strike',
            enabled: true,
            gems: [{ instanceId: 'ds', gemId: 'poe1_doublestrike', level: 20, quality: 0, enabled: true }],
          },
        ],
        config: {
          ...dwBase.config,
          customMods: '30% increased Attack Speed with Off Hand while Dual Wielding',
        },
      });
      const dwRow = dwRes.breakdowns.find((r) => r.label === 'Attack Speed')!;
      expect(dwRow.note).toContain('Dual-Wield Per-Hand Avg');
      expect(dwRow.noteZh).toContain('双持分手法速平均');
      expect(dwRow.sources.some((s) => /\(Off Hand\)$/.test(s.source))).toBe(true);

      // 7b. Multi-mine MineThrowCount (Minefield throws 5 mines -> ×3.57 effective mines/s)
      const mineBase = createSamplePoe1Build();
      const mineRes = calculateBuild({
        ...mineBase,
        tree: { ...mineBase.tree, allocatedNodeIds: [] },
        items: {},
        equipped: {},
        mainSkillGroupId: 'sg_mine',
        skills: [
          {
            id: 'sg_mine',
            label: 'Icicle Mine',
            enabled: true,
            gems: [
              { instanceId: 'im', gemId: 'poe1_iciclemine', level: 20, quality: 0, enabled: true },
              { instanceId: 'mf', gemId: 'poe1_supportminefield', level: 20, quality: 0, enabled: true },
            ],
          },
        ],
      });
      const mineRow = mineRes.breakdowns.find((r) => r.label === 'Cast Speed')!;
      expect(mineRow.note).toContain('Mine Throw Count ×5');
      expect(mineRow.sources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ source: 'Mine Base Throw Rate', type: 'BASE' }),
          expect.objectContaining({ source: 'Mine Throw Count (5 Mines)', type: 'MORE' }),
        ]),
      );
      // Minefield has less Mine Throwing Speed (~0.54x) * 5-mine cadence (5/1.4 = 3.57x) -> ~1.93x total MORE
      expect(mineRow.moreMultiplier).toBeCloseTo(1.93, 1);
      expect(mineRow.base * (1 + mineRow.incPct / 100) * mineRow.moreMultiplier).toBeCloseTo(mineRow.total, 1);

      // 7c. Replacement trigger rate (Cast when Stunned) replaces self-cast speed without ordinary cast modifiers
      const cwsBase = createSamplePoe1Build();
      const cwsRes = calculateBuild({
        ...cwsBase,
        tree: { ...cwsBase.tree, allocatedNodeIds: [] },
        items: {},
        equipped: {},
        mainSkillGroupId: 'sg_cws',
        skills: [
          {
            id: 'sg_cws',
            label: 'CwS Arc',
            enabled: true,
            gems: [
              { instanceId: 'arc', gemId: 'poe1_arc', level: 20, quality: 0, enabled: true },
              { instanceId: 'cws', gemId: 'poe1_supportcastwhenstunned', level: 20, quality: 0, enabled: true },
            ],
          },
        ],
        config: {
          ...cwsBase.config,
          customMods: '60% increased Cast Speed',
        },
      });
      const cwsRow = cwsRes.breakdowns.find((r) => r.label === 'Cast Speed')!;
      expect(cwsRow.note).toContain('Replacement Trigger Rate');
      expect(cwsRow.noteZh).toContain('触发频率替代主动施法');
      expect(cwsRow.incPct).toBe(0);
      expect(cwsRow.moreMultiplier).toBe(1);
      expect(cwsRow.sources).toEqual([
        expect.objectContaining({ source: 'Trigger Rate: Cast when Stunned', type: 'OVERRIDE' }),
      ]);

      // 7d. Effective tick-rounded cooldown cap displays actual tick-rounded cooldown & cap rate
      const cdBase = createSamplePoe1Build();
      const cdRes = calculateBuild({
        ...cdBase,
        tree: { ...cdBase.tree, allocatedNodeIds: [] },
        items: {},
        equipped: {},
        mainSkillGroupId: 'sg_cd',
        skills: [
          {
            id: 'sg_cd',
            label: 'Frostblink',
            enabled: true,
            gems: [{ instanceId: 'fb', gemId: 'poe1_frostblink', level: 20, quality: 0, enabled: true }],
          },
        ],
        config: {
          ...cdBase.config,
          customMods: '100% increased Cooldown Recovery Rate\n500% increased Cast Speed',
        },
      });
      const cdRow = cdRes.breakdowns.find((r) => r.label === 'Cast Speed')!;
      expect(cdRow.note).toContain('Cooldown Capped:');
      expect(cdRow.note).not.toContain('(2.4s)');
      expect(cdRow.sources).toEqual(
        expect.arrayContaining([expect.objectContaining({ source: 'Cooldown Cap', type: 'OVERRIDE' })]),
      );

      // 7e. Zero-speed skills (Instant Skill Blood Rage & -100% Action Speed frozen) emit clean zero explanation without synthetic 10% floor
      const instBase = createSamplePoe1Build();
      const instRes = calculateBuild({
        ...instBase,
        tree: { ...instBase.tree, allocatedNodeIds: [] },
        items: {},
        equipped: {},
        mainSkillGroupId: 'sg_br',
        skills: [
          {
            id: 'sg_br',
            label: 'Blood Rage',
            enabled: true,
            gems: [{ instanceId: 'br', gemId: 'poe1_bloodrage', level: 20, quality: 0, enabled: true }],
          },
        ],
        config: {
          ...instBase.config,
          customMods: '50% increased Cast Speed',
        },
      });
      const instRow = instRes.breakdowns.find((r) => r.label === 'Cast Speed')!;
      expect(instRow.total).toBe(0);
      expect(instRow.base).toBe(0);
      expect(instRow.sources).toEqual([
        expect.objectContaining({ source: 'Instant Skill', type: 'OVERRIDE', value: '0.00 /s' }),
      ]);

      const frozenBuild = makeTsSpeedBuild({ tailwind: false, boots: false });
      frozenBuild.config.customMods = '100% reduced Action Speed';
      const frozenRes = calculateBuild(frozenBuild);
      const frozenRow = frozenRes.breakdowns.find((r) => r.label === 'Attack Speed')!;
      expect(frozenRow.total).toBe(0);
      expect(frozenRow.moreMultiplier).toBe(0);
      expect(frozenRow.sources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ source: 'Action Speed Frozen', type: 'OVERRIDE', value: '0%' }),
          expect.objectContaining({ source: 'Action Speed Total', type: 'MORE', value: -100 }),
        ]),
      );

      // 7f. Temporal Chains > 75% clamp explicitly surfaces `Temporal Chains Cap` (-75%)
      const tcBuild = makeTsSpeedBuild({ tailwind: false, boots: false });
      tcBuild.config.customMods = '500% increased Effect of Curses on you';
      tcBuild.config.rawInputs = {
        ...tcBuild.config.rawInputs,
        playerCursedWithTemporalChains: 20,
      };
      const tcRes = calculateBuild(tcBuild);
      const tcRow = tcRes.breakdowns.find((r) => r.label === 'Attack Speed')!;
      expect(tcRow.sources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ source: 'Temporal Chains on Self (Action Speed)', type: 'FLAG' }),
          expect.objectContaining({ source: 'Temporal Chains Cap', type: 'OVERRIDE', value: '-75%' }),
          expect.objectContaining({ source: 'Action Speed Total', type: 'MORE', value: -75 }),
        ]),
      );

      // 7f2. PoE 2 Conductive Runes (`castTimeOverridesAttackTime`) separates raw cast rate from local weapon attack speed
      const crBase = createSamplePoe2Build();
      const crStaff: Item = {
        id: 'cr_staff',
        name: 'Swift Staff',
        baseName: 'Gothic Quarterstaff',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 0,
        weaponStats: { weaponType: 'Quarterstaff', twoHanded: true, physicalMin: 30, physicalMax: 60, attacksPerSecond: 1.5, critChance: 10 },
        implicits: [],
        explicits: ['25% increased Attack Speed'],
      };
      const crRes = calculateBuild({
        ...crBase,
        tree: { ...crBase.tree, allocatedNodeIds: [] },
        items: { cr_staff: crStaff },
        equipped: { 'Weapon 1': 'cr_staff' },
        mainSkillGroupId: 'sg_cr',
        skills: [
          {
            id: 'sg_cr',
            label: 'Conductive Runes',
            enabled: true,
            gems: [{ instanceId: 'cr', gemId: 'poe2_conductiverunes', level: 20, quality: 0, enabled: true }],
          },
        ],
      });
      const crRow = crRes.breakdowns.find((r) => r.label === 'Attack Speed')!;
      expect(crRow.base).toBeCloseTo(1.25, 2);
      expect(crRow.note).toContain('Skill Base Cast Rate 1.00 × Local Weapon Speed (+25%) = 1.25 /s');
      expect(crRow.sources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ source: 'Skill Base Cast Rate', type: 'BASE', value: '1.00 /s' }),
          expect.objectContaining({ source: 'Weapon Local Attack Speed', type: 'BASE', value: '+25% (→1.25 /s)' }),
        ]),
      );

      // 7g. Flat BASE Speed provenance (`Leap Slam` +0.55s base attack time) is shown even when skill attackSpeedMultiplier === 100%
      const leapBuild = makeTraumaBuild();
      leapBuild.skills = [
        {
          id: 'sg_leap',
          label: 'Leap Slam',
          enabled: true,
          gems: [{ instanceId: 'ls', gemId: 'poe1_leapslam', level: 20, quality: 0, enabled: true }],
        },
      ];
      leapBuild.mainSkillGroupId = 'sg_leap';
      const flatTimeRes = calculateBuild(leapBuild);
      const flatTimeRow = flatTimeRes.breakdowns.find((r) => r.label === 'Attack Speed')!;
      expect(flatTimeRow.base).toBeLessThan(1.62);
      expect(flatTimeRow.note).toContain('base time');
      expect(flatTimeRow.sources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ source: 'Weapon Base APS', type: 'BASE' }),
          expect.objectContaining({ source: 'Skill: Leap Slam (Base Time)', type: 'BASE' }),
        ]),
      );

      // 7h. PoE 2 Crossbow: 100% Instant Reload does NOT claim reload adjustment; partial reload shows exact reload cycle
      const xbowBase = createSamplePoe2Build();
      const xbowItem: Item = {
        id: 'xb1',
        name: 'Iron Bolt',
        baseName: 'Makeshift Crossbow',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 0,
        weaponStats: { weaponType: 'Crossbow', twoHanded: true, physicalMin: 20, physicalMax: 40, attacksPerSecond: 1.6, critChance: 5 },
        implicits: [],
        explicits: [],
      };
      const mkXbow = (extraMod: string): Build => ({
        ...xbowBase,
        tree: { ...xbowBase.tree, allocatedNodeIds: [] },
        items: { xb1: xbowItem },
        equipped: { 'Weapon 1': 'xb1' },
        mainSkillGroupId: 'sg_xb',
        skills: [
          {
            id: 'sg_xb',
            label: 'Crossbow',
            enabled: true,
            gems: [{ instanceId: 'xb', gemId: 'poe2_explosiveshot', level: 20, quality: 0, enabled: true }],
          },
        ],
        config: { ...xbowBase.config, customMods: extraMod },
      });
      const xbowPartial = calculateBuild(mkXbow(''));
      const xbowInstant = calculateBuild(mkXbow('100% chance when you Reload a Crossbow to be immediate'));
      const xbowPartialRow = xbowPartial.breakdowns.find((r) => r.label === 'Attack Speed')!;
      const xbowInstantRow = xbowInstant.breakdowns.find((r) => r.label === 'Attack Speed')!;
      expect(xbowPartialRow.note).toContain('Includes Crossbow Reload');
      expect(xbowPartialRow.sources.some((s) => s.source === 'Crossbow Reload Cycle')).toBe(true);
      expect(xbowInstantRow.note ?? '').not.toContain('Includes Crossbow Reload');
      expect(xbowInstantRow.sources.some((s) => s.source === 'Crossbow Reload Cycle')).toBe(false);

      // 7i. PoE 2 Hollow Form channel DPS isolates channel supports & clone multiplier without payload modifiers
      const hfBase = createSamplePoe2Build();
      const hfStaff: Item = {
        id: 'hf_staff',
        name: 'Bell Staff',
        baseName: 'Gothic Quarterstaff',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 0,
        weaponStats: { weaponType: 'Quarterstaff', twoHanded: true, physicalMin: 40, physicalMax: 80, attacksPerSecond: 1.4, critChance: 10 },
        implicits: [],
        explicits: [],
      };
      const hfRes = calculateBuild({
        ...hfBase,
        classId: 'Monk',
        ascendancyId: 'Invoker',
        tree: { ...hfBase.tree, allocatedNodeIds: [] },
        items: { hf_staff: hfStaff },
        equipped: { 'Weapon 1': 'hf_staff' },
        mainSkillGroupId: 'sg_hf',
        skills: [
          {
            id: 'sg_hf',
            label: 'Hollow Form',
            enabled: true,
            gems: [
              { instanceId: 'hf', gemId: 'poe2_hollowform', level: 20, quality: 0, enabled: true },
              { instanceId: 'is', gemId: 'poe2_icestrike', level: 20, quality: 0, enabled: true },
            ],
          },
        ],
        config: {
          ...hfBase.config,
          usePowerCharges: true,
          powerCharges: 3,
          rawInputs: { hollowFormChannelDps: true, usePowerCharges: true, powerCharges: 3 },
        },
      });
      const hfRow = hfRes.breakdowns.find((r) => r.label === 'Attack Speed')!;
      expect(hfRow.base).toBeCloseTo(0.7, 2);
      expect(hfRow.note).toContain('Hollow Form Channel 0.70 /s × 3 Clones');
      expect(hfRow.sources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ source: 'Hollow Form Channel Base', type: 'BASE', value: '0.70 /s' }),
          expect.objectContaining({ source: 'Hollow Form Clones (×3)', type: 'MORE', value: 200 }),
        ]),
      );
      expect(hfRow.sources.some((s) => s.source === 'Weapon Base APS')).toBe(false);

      // 7j. Cast while Channelling & Spellslinger use localized replacement trigger rates (no self-cast leakage)
      const cwcRes = calculateBuild({
        ...cwsBase,
        tree: { ...cwsBase.tree, allocatedNodeIds: [] },
        items: {},
        equipped: {},
        mainSkillGroupId: 'sg_cwc',
        skills: [
          {
            id: 'sg_cwc',
            label: 'CwC Arc',
            enabled: true,
            gems: [
              { instanceId: 'arc_cwc', gemId: 'poe1_arc', level: 20, quality: 0, enabled: true },
              { instanceId: 'cwc', gemId: 'poe1_supportcastwhilechannelling', level: 20, quality: 0, enabled: true },
            ],
          },
        ],
        config: { ...cwsBase.config, customMods: '80% increased Cast Speed' },
      });
      const cwcRow = cwcRes.breakdowns.find((r) => r.label === 'Cast Speed')!;
      expect(cwcRow.incPct).toBe(0);
      expect(cwcRow.moreMultiplier).toBe(1);
      expect(cwcRow.note).toContain('Replacement Trigger Rate');
      expect(cwcRow.noteZh).toContain('吟唱时施放');
      expect(cwcRow.sources).toEqual([
        expect.objectContaining({ source: 'Trigger Rate: Cast while Channelling', type: 'OVERRIDE' }),
      ]);

      const wandItem: Item = {
        id: 'ss_wand',
        name: 'Spark Wand',
        baseName: 'Imbued Wand',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 0,
        weaponStats: { weaponType: 'Wand', twoHanded: false, physicalMin: 20, physicalMax: 40, attacksPerSecond: 1.6, critChance: 8 },
        implicits: [],
        explicits: [],
      };
      const ssRes = calculateBuild({
        ...cwsBase,
        tree: { ...cwsBase.tree, allocatedNodeIds: [] },
        items: { ss_wand: wandItem },
        equipped: { 'Weapon 1': 'ss_wand' },
        mainSkillGroupId: 'sg_ss',
        skills: [
          {
            id: 'sg_ss',
            label: 'Spellslinger Arc',
            enabled: true,
            gems: [
              { instanceId: 'arc_ss', gemId: 'poe1_arc', level: 20, quality: 0, enabled: true },
              { instanceId: 'ss', gemId: 'poe1_supportspellslinger', level: 20, quality: 0, enabled: true },
            ],
          },
        ],
        config: { ...cwsBase.config, customMods: '70% increased Cast Speed' },
      });
      const ssRow = ssRes.breakdowns.find((r) => r.label === 'Cast Speed')!;
      expect(ssRow.incPct).toBe(0);
      expect(ssRow.moreMultiplier).toBe(1);
      expect(ssRow.noteZh).toContain('法术节魔');
      expect(ssRow.sources).toEqual([
        expect.objectContaining({ source: 'Trigger Rate: Spellslinger', type: 'OVERRIDE' }),
      ]);

      // 7k. Zero speed multiplier (`100% less Attack Speed`) produces explicit zero-speed explanation
      const zeroMultBuild = makeTsSpeedBuild({ tailwind: false, boots: false });
      zeroMultBuild.config.customMods = '100% less Attack Speed';
      const zeroMultRes = calculateBuild(zeroMultBuild);
      const zeroMultRow = zeroMultRes.breakdowns.find((r) => r.label === 'Attack Speed')!;
      expect(zeroMultRow.total).toBe(0);
      expect(zeroMultRow.moreMultiplier).toBe(0);
      expect(zeroMultRow.noteZh).toContain('速度倍率被降低至 0%');
      expect(zeroMultRow.sources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ source: 'Speed Multiplier Reduced to 0%', type: 'OVERRIDE', value: '0%' }),
          expect.objectContaining({ type: 'MORE', value: -100 }),
        ]),
      );

      // 7l. Zero replacement trigger rate is NOT masked by a stale preliminary zero_action_speed reason
      const zeroCocSword: Item = {
        id: 'coc_sw',
        name: 'Foil',
        baseName: 'Jewelled Foil',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 0,
        weaponStats: { weaponType: 'Sword', twoHanded: false, physicalMin: 20, physicalMax: 40, attacksPerSecond: 1.6, critChance: 5.5 },
        implicits: [],
        explicits: [],
      };
      const zeroCocRes = calculateBuild({
        ...cwsBase,
        tree: { ...cwsBase.tree, allocatedNodeIds: [] },
        items: { coc_sw: zeroCocSword },
        equipped: { 'Weapon 1': 'coc_sw' },
        mainSkillGroupId: 'sg_zcoc',
        skills: [
          {
            id: 'sg_zcoc',
            label: 'CoC Arc',
            enabled: true,
            mainActiveSkillIndex: 1,
            gems: [
              { instanceId: 'arc_zcoc', gemId: 'poe1_arc', level: 20, quality: 0, enabled: true },
              { instanceId: 'cyc_zcoc', gemId: 'poe1_cyclone', level: 20, quality: 0, enabled: true },
              { instanceId: 'coc_zcoc', gemId: 'poe1_supportcastoncriticalstrike', level: 20, quality: 0, enabled: true },
            ],
          },
        ],
        config: {
          ...cwsBase.config,
          customMods: '100% reduced Action Speed\nNever deal Critical Strikes',
        },
      });
      const zeroCocRow = zeroCocRes.breakdowns.find((r) => r.label === 'Cast Speed')!;
      expect(zeroCocRow.total).toBe(0);
      expect(zeroCocRow.note).toContain('Replacement Trigger Rate: 0.00 /s');
      expect(zeroCocRow.sources).toEqual([
        expect.objectContaining({ source: 'Trigger Rate: Cast on Critical Strike', type: 'OVERRIDE', value: '0.00 /s' }),
      ]);
    });

    it('PoE 2 1.0 Arcane Archery supports multiline text and multiplicative 50% less Wand bonus scaling with truncation', () => {
      const parsed = parseModLines(
        ['You can equip a Wand while wielding a Bow\n50% less bonuses gained from Equipped Wand'],
        'Synthetic Arcane Archery',
        { game: 'poe2' },
      );
      expect(parsed).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'ArcaneArchery', type: 'FLAG', value: true }),
          expect.objectContaining({ name: 'EffectOfBonusesFromWand', type: 'MORE', value: -50 }),
        ]),
      );

      const base = createEmptyBuild('poe2');
      base.level = 80;
      base.tree.allocatedNodeIds = [];
      base.items = {
        bow: {
          id: 'bow',
          name: 'Test Bow',
          baseName: 'Crude Bow',
          rarity: 'NORMAL',
          slotType: 'Weapon 1',
          quality: 0,
          implicits: [],
          explicits: [],
          weaponStats: { weaponType: 'Bow', twoHanded: true, physicalMin: 10, physicalMax: 20, attacksPerSecond: 1, critChance: 5 },
        },
        wand: {
          id: 'wand',
          name: 'Test Wand',
          baseName: 'Withered Wand',
          rarity: 'RARE',
          slotType: 'Weapon 2',
          quality: 0,
          implicits: [],
          explicits: ['+41 to maximum Life', '+3 to Level of all Spell Skills'],
          weaponStats: { weaponType: 'Wand', twoHanded: false, physicalMin: 1, physicalMax: 2, attacksPerSecond: 1, critChance: 5 },
        },
      };
      base.equipped = { 'Weapon 1': 'bow', 'Weapon 2': 'wand' };
      const withoutKeystone = runCalcSetup(base);
      const withKeystone = runCalcSetup({
        ...base,
        config: {
          ...base.config,
          customMods: 'You can equip a Wand while wielding a Bow\n50% less bonuses gained from Equipped Wand',
        },
      });
      // Without Arcane Archery, off-hand Wand is ignored while wielding a Bow.
      expect(withoutKeystone.db.getEvalContext().conditions.UsingWand).toBeFalsy();
      expect(withKeystone.db.getEvalContext().conditions.UsingBow).toBe(true);
      expect(withKeystone.db.getEvalContext().conditions.UsingWand).toBe(true);
      // 50% less with upstream ScaleAddMod truncation: +41 Life -> +20, +3 Spell Skill Levels -> +1.
      expect(withKeystone.db.sum('BASE', 'Life') - withoutKeystone.db.sum('BASE', 'Life')).toBe(20);
      expect(withKeystone.db.sum('BASE', 'GemLevel:spell')).toBe(1);
    });
  });
});

describe('PoE 2 structured passive version mechanism and historical LuaJIT parity', () => {
  it('recovers an unparsed historical node while rejecting its reused 1.0 ID', () => {
    const originalTable = getPassiveMods('poe2');
    const originalTrees = ['0_5', '1_0'].map(version => hydrateCompactTree(JSON.parse(
      fs.readFileSync(new URL(`../../../apps/web/public/data/poe2-tree-${version}.json`, import.meta.url), 'utf8'),
    ) as CompactTreePayload));
    const nodeId = 900151;
    try {
      registerPassiveMods({ game: 'poe2', source: 'ggg-cdn-0.5.5.10', generatedAt: '',
        defs: [[{ n: 'Life', t: 'BASE' }]], nodes: { [nodeId]: [[0, 40]] } });
      for (const version of ['0_5', '1_0']) {
        registerTreeData({ game: 'poe2', version, classStartNodeIds: {},
          nodes: { [nodeId]: { id: nodeId, name: { en: 'Synthetic passive', zh: '测试天赋' },
            kind: 'notable', stats: ['Synthetic unsupported text'], adjacent: [], x: 0, y: 0 } } });
        const build = createEmptyBuild('poe2');
        build.classId = 'Monk';
        build.ascendancyId = '';
        build.tree = { ...build.tree, treeVersion: version, allocatedNodeIds: [nodeId], weaponSet1NodeIds: [], weaponSet2NodeIds: [] };
        build.items = {};
        build.equipped = {};
        build.skills = [];
        const actual = runCalcSetup(build).db.sum('BASE', 'Life');
        const baseline = runCalcSetup({ ...build, tree: { ...build.tree, allocatedNodeIds: [] } }).db.sum('BASE', 'Life');
        expect(actual - baseline).toBe(version === '0_5' ? 40 : 0);
      }
    } finally {
      originalTrees.forEach(registerTreeData);
      registerPassiveMods(originalTable ?? { game: 'poe2', source: '', generatedAt: '', defs: [], nodes: {} });
    }
  });

  it('retains real 0.5 anoint attributes and critical multiplier within 0.5% of LuaJIT', () => {
    const read = <T,>(file: string): T => JSON.parse(fs.readFileSync(new URL(file, import.meta.url), 'utf8')) as T;
    const tree = hydrateCompactTree(read<CompactTreePayload>('../../../apps/web/public/data/poe2-tree-0_5.json'));
    registerTreeData(tree);
    registerGemsData('poe2', read<CompactGemsPayload>('../../../apps/web/public/data/poe2-gems.json'));
    registerBaseItems(read<CompactBaseItemsPayload>('../../../apps/web/public/data/poe2-bases.json'));
    registerPassiveMods(read<PassiveStructuredModsPayload>('../../../apps/web/public/data/poe2-passive-mods.json'));
    const snapshots = read<{ snapshots: Array<{ id: string; xml: string; oracle: { Int: number; CritMultiplier: number } }> }>('../../../fixtures/oracle/snapshots.json').snapshots;
    const golden = snapshots.find(s => s.id === 'poe2_legacy_05_reused_node_20677')!;
    const build = xmlToBuild(golden.xml);
    const actual = calculateBuild(build);
    expect(Math.abs(actual.defence.int / golden.oracle.Int - 1)).toBeLessThanOrEqual(0.005);
    expect(Math.abs(actual.offence.critMultiplier / (golden.oracle.CritMultiplier * 100) - 1)).toBeLessThanOrEqual(0.005);
  });

  it('propagates PoE 2 Boosted -> Empowered -> EmpoweredAttack without leaking when unboosted', () => {
    const read = <T,>(file: string): T => JSON.parse(fs.readFileSync(new URL(file, import.meta.url), 'utf8')) as T;
    registerTreeData(hydrateCompactTree(read<CompactTreePayload>('../../../apps/web/public/data/poe2-tree-1_0.json')));
    registerGemsData('poe2', read<CompactGemsPayload>('../../../apps/web/public/data/poe2-gems.json'));
    const sword = makeWeapon({
      id: 'boost_sword',
      name: 'Synthetic Sword',
      baseName: 'Broad Sword',
      weaponStats: { weaponType: 'Sword', twoHanded: false, physicalMin: 100, physicalMax: 100, attacksPerSecond: 1.5, critChance: 5 },
    });
    const base = createEmptyBuild('poe2');
    base.level = 90;
    base.classId = 'Warrior';
    base.ascendancyId = '';
    base.items = { [sword.id]: sword };
    base.equipped = { 'Weapon 1': sword.id };
    base.tree = { ...base.tree, treeVersion: '1_0', allocatedNodeIds: [47175], weaponSet1NodeIds: [], weaponSet2NodeIds: [], socketedJewels: {} };
    base.skills = [{
      id: 'main',
      label: 'Eviscerate',
      enabled: true,
      mainActiveSkillIndex: 1,
      gems: [{ instanceId: 'g1', gemId: 'poe2_eviscerate', level: 20, quality: 0, enabled: true }],
    }];
    base.mainSkillGroupId = 'main';
    base.config = {
      ...base.config,
      enemyArmour: 0,
      enemyEvasion: 0,
      enemyColdResist: 0,
      customMods: "Your Hits can't be Evaded\nNever deal Critical Hits",
      rawInputs: {},
    };
    const plain = calculateBuild(base);
    const mods = [
      base.config.customMods,
      'Boosted Skills deal 15% increased Damage',
      'Empowered Attacks deal 35% increased Damage',
      'Empowered Attacks Gain 16% of Damage as Extra Cold Damage',
    ].join('\n');
    const unboosted = calculateBuild({ ...base, config: { ...base.config, customMods: mods } });
    const boosted = calculateBuild({ ...base, config: { ...base.config, customMods: mods, rawInputs: { conditionBoosted: true } } });
    const empoweredOnly = calculateBuild({ ...base, config: { ...base.config, customMods: mods, rawInputs: { conditionEmpowered: true } } });
    expect(unboosted.offence.averageHit).toBeCloseTo(plain.offence.averageHit, 4);
    expect(boosted.offence.averageHit / plain.offence.averageHit).toBeCloseTo(1.5 * 1.16, 2);
    expect(empoweredOnly.offence.averageHit / plain.offence.averageHit).toBeCloseTo(1.35 * 1.16, 2);
  });

  it('retains PoE 2 1.0 hidden passive bridge notables in calculateBuild when outer travel nodes are unallocated and drops them when the remaining trunk is severed (Issue #39)', () => {
    const read = <T,>(file: string): T => JSON.parse(fs.readFileSync(new URL(file, import.meta.url), 'utf8')) as T;
    const tree = hydrateCompactTree(read<CompactTreePayload>('../../../apps/web/public/data/poe2-tree-1_0.json'));
    registerTreeData(tree);
    registerGemsData('poe2', read<CompactGemsPayload>('../../../apps/web/public/data/poe2-gems.json'));

    const sword = makeWeapon({
      id: 'sisters_sword',
      name: 'Synthetic Elemental Sword',
      baseName: 'Broad Sword',
      explicits: ['Adds 100 to 100 Lightning Damage'],
      weaponStats: {
        weaponType: 'Sword',
        twoHanded: false,
        physicalMin: 100,
        physicalMax: 100,
        attacksPerSecond: 1.5,
        critChance: 5,
      },
    });
    const RANGER_TO_23209 = [50459, 13828, 1140, 15507, 48401, 10909, 16489, 48568, 26786, 42250, 16484, 18923, 24922, 34201, 20952, 23209];
    const SISTERS_CLUSTER = [53835, 48549, 29530, 24344];

    const makeSistersBuild = (allocatedNodeIds: number[]): Build => {
      const b = createEmptyBuild('poe2');
      b.level = 90;
      b.classId = 'Ranger';
      b.ascendancyId = '';
      b.items = { [sword.id]: sword };
      b.equipped = { 'Weapon 1': sword.id };
      b.tree = { ...b.tree, treeVersion: '1_0', allocatedNodeIds, weaponSet1NodeIds: [], weaponSet2NodeIds: [], socketedJewels: {} };
      b.skills = [{
        id: 'main',
        label: 'Eviscerate',
        enabled: true,
        mainActiveSkillIndex: 1,
        gems: [{ instanceId: 'g1', gemId: 'poe2_eviscerate', level: 20, quality: 0, enabled: true }],
      }];
      b.mainSkillGroupId = 'main';
      b.config = {
        ...b.config,
        enemyArmour: 0,
        enemyEvasion: 0,
        enemyFireResist: 50,
        enemyColdResist: 50,
        enemyLightningResist: 50,
        enemyShocked: true,
        customMods: "Your Hits can't be Evaded\nNever deal Critical Hits\nInflict Lightning Exposure on Hit",
        rawInputs: { conditionEnemyLightningExposure: true },
      };
      return b;
    };

    // Outer travel nodes 23162 & 47939 are unallocated; 48549 bridges 29530 & 24344 through 23209 -> 53835.
    const bridgedBuild = makeSistersBuild([...RANGER_TO_23209, ...SISTERS_CLUSTER]);
    const bridgedActive = resolveActiveTreeNodes(bridgedBuild, tree);
    for (const id of SISTERS_CLUSTER) {
      expect(bridgedActive.has(id)).toBe(true);
    }
    const bridgedSetup = runCalcSetup(bridgedBuild);
    expect(bridgedSetup.db.sum('INC', 'ExposureEffect')).toBe(20);
    expect(bridgedSetup.db.sum('INC', 'NonDamagingAilmentMagnitude')).toBe(20);
    const bridgedResult = calculateBuild(bridgedBuild);

    // Severing 23209 disconnects all 4 notables and removes 48549's Exposure Effect & Non-Damaging Ailment Magnitude.
    const severedBuild = makeSistersBuild([...RANGER_TO_23209.filter((id) => id !== 23209), ...SISTERS_CLUSTER]);
    const severedActive = resolveActiveTreeNodes(severedBuild, tree);
    for (const id of SISTERS_CLUSTER) {
      expect(severedActive.has(id)).toBe(false);
    }
    const severedSetup = runCalcSetup(severedBuild);
    expect(severedSetup.db.sum('INC', 'ExposureEffect')).toBe(0);
    expect(severedSetup.db.sum('INC', 'NonDamagingAilmentMagnitude')).toBe(0);
    const severedResult = calculateBuild(severedBuild);
    expect(bridgedResult.offence.totalDps).toBeGreaterThan(severedResult.offence.totalDps);

    // With Frenzy Charges enabled (at 0% enemy resist for clean ratio verification), all three Sisters
    // (53835 +15% Extra Cold, 29530 +15% Extra Fire, 24344 +15% Extra Lightning) apply +45% total Extra
    // Elemental Damage to Frenzy-consuming Eviscerate while bridged through 48549, and do NOT apply
    // when Frenzy Charges are disabled or when the trunk 23209 is severed.
    const zeroResCfg = {
      enemyFireResist: 0,
      enemyColdResist: 0,
      enemyLightningResist: 0,
      customMods: "Your Hits can't be Evaded\nNever deal Critical Hits",
      rawInputs: { conditionEnemyLightningExposure: false },
    };
    const zeroResBridgedPlain = calculateBuild({
      ...bridgedBuild,
      config: { ...bridgedBuild.config, ...zeroResCfg, useFrenzyCharges: false, frenzyCharges: 0 },
    });
    const zeroResBridgedFrenzy = calculateBuild({
      ...bridgedBuild,
      config: { ...bridgedBuild.config, ...zeroResCfg, useFrenzyCharges: true, frenzyCharges: 3 },
    });
    const zeroResSeveredFrenzy = calculateBuild({
      ...severedBuild,
      config: { ...severedBuild.config, ...zeroResCfg, useFrenzyCharges: true, frenzyCharges: 3 },
    });
    // 3 Frenzy Charges grant +45% Extra Elemental from the 3 Sisters AND +20% more average hit damage
    // from Eviscerate's 9-strike preDamageFunc scaling (upstream Data/Skills/act_str.lua:24731-24739): 1.45 * 1.20 = 1.74
    expect(zeroResBridgedFrenzy.offence.averageHit / zeroResBridgedPlain.offence.averageHit).toBeCloseTo(1.45 * 1.2, 2);
    // Severed drops both the +45% Extra Elemental from the 3 Sisters AND 48549's +20% Shock magnitude (20% -> 24% Shock => 1.24/1.20)
    expect(zeroResBridgedFrenzy.offence.averageHit / zeroResSeveredFrenzy.offence.averageHit).toBeCloseTo(1.45 * (1.24 / 1.2), 2);

    // Negative gates: Condition:CannotConsumeCharges (e.g. Hollow Form support on compatible Frenzy-consuming
    // Bloodied Blade, which adds Condition:CannotConsumeCharges without SkillType:CannotConsumeCharges)
    // must NOT receive the Sisters' consumed-Frenzy extra elemental damage.
    const bbPlain = calculateBuild({
      ...bridgedBuild,
      skills: [{
        ...bridgedBuild.skills[0]!,
        gems: [{ instanceId: 'g_bb', gemId: 'poe2_bloodiedblade', level: 20, quality: 0, enabled: true }],
      }],
      config: { ...bridgedBuild.config, ...zeroResCfg, useFrenzyCharges: false, frenzyCharges: 0 },
    });
    const bbFrenzy = calculateBuild({
      ...bridgedBuild,
      skills: [{
        ...bridgedBuild.skills[0]!,
        gems: [{ instanceId: 'g_bb', gemId: 'poe2_bloodiedblade', level: 20, quality: 0, enabled: true }],
      }],
      config: { ...bridgedBuild.config, ...zeroResCfg, useFrenzyCharges: true, frenzyCharges: 3 },
    });
    expect(bbFrenzy.offence.averageHit / bbPlain.offence.averageHit).toBeCloseTo(1.45, 2);

    const inhibitedPlain = calculateBuild({
      ...bridgedBuild,
      skills: [{
        ...bridgedBuild.skills[0]!,
        gems: [
          { instanceId: 'g_bb', gemId: 'poe2_bloodiedblade', level: 20, quality: 0, enabled: true },
          { instanceId: 'g_hf', gemId: 'poe2_supporthollowformplayer', level: 20, quality: 0, enabled: true },
        ],
      }],
      config: { ...bridgedBuild.config, ...zeroResCfg, useFrenzyCharges: false, frenzyCharges: 0 },
    });
    const inhibitedFrenzy = calculateBuild({
      ...bridgedBuild,
      skills: [{
        ...bridgedBuild.skills[0]!,
        gems: [
          { instanceId: 'g_bb', gemId: 'poe2_bloodiedblade', level: 20, quality: 0, enabled: true },
          { instanceId: 'g_hf', gemId: 'poe2_supporthollowformplayer', level: 20, quality: 0, enabled: true },
        ],
      }],
      config: { ...bridgedBuild.config, ...zeroResCfg, useFrenzyCharges: true, frenzyCharges: 3 },
    });
    expect(inhibitedFrenzy.offence.averageHit).toBeCloseTo(inhibitedPlain.offence.averageHit, 4);

    // Also verify a bridged sibling notable's direct damage stat survives in calculateBuild:
    // Viridi's Boon (27512) bridging Autumn Forest (28272, +20% increased Physical Damage) through Spring Forest (1594) with outer travel 3597 unallocated.
    const RANGER_TO_62438 = [50459, 13828, 1140, 15507, 48401, 61312, 21280, 28050, 63888, 35901, 27500, 11825, 54984, 18055, 62438];
    const viridiBridged = makeSistersBuild([...RANGER_TO_62438, 34282, 1594, 27512, 28272]);
    const viridiSevered = makeSistersBuild([...RANGER_TO_62438, 1594, 27512, 28272]);
    expect(resolveActiveTreeNodes(viridiBridged, tree).has(28272)).toBe(true);
    expect(resolveActiveTreeNodes(viridiSevered, tree).has(28272)).toBe(false);
    expect(calculateBuild(viridiBridged).offence.totalDps).toBeGreaterThan(calculateBuild(viridiSevered).offence.totalDps);
  });

  it('suppresses off-hand Sceptre Spirit, mods, and granted Purity of Fire beside a real catalog PoE 2 caster Staff across all 3 weapon sets while preserving Spear+Sceptre and Staff+Focus with Instruments of Power', () => {
    const read = <T,>(rel: string): T => JSON.parse(fs.readFileSync(new URL(rel, import.meta.url), 'utf8')) as T;
    registerBaseItems(read<CompactBaseItemsPayload>('../../../apps/web/public/data/poe2-bases.json'));
    registerGemsData('poe2', read<CompactGemsPayload>('../../../apps/web/public/data/poe2-gems.json'));

    const duskVigil: Item = {
      id: 'dusk_vigil',
      name: 'Dusk Vigil',
      baseName: 'Ashen Staff',
      rarity: 'UNIQUE',
      slotType: 'Weapon 1',
      quality: 0,
      implicits: ['Grants Skill: Level 10 Firebolt', 'Grants Skill: Level 10 Ember Fusillade'],
      explicits: ['Gain 40% of Damage as Extra Fire Damage', '55% more Spell Damage'],
    };
    const sacredFlame: Item = {
      id: 'sacred_flame',
      name: 'Sacred Flame',
      baseName: 'Shrine Sceptre',
      rarity: 'UNIQUE',
      slotType: 'Weapon 1',
      quality: 0,
      implicits: ['Grants Skill: Level 10 Purity of Fire'],
      explicits: [
        '50% reduced Spirit',
        'Gain 50% of Damage as Extra Fire Damage',
      ],
    };
    const huntingSpear: Item = {
      id: 'hunting_spear',
      name: 'Chainsting',
      baseName: 'Hunting Spear',
      rarity: 'UNIQUE',
      slotType: 'Weapon 1',
      quality: 0,
      implicits: [],
      explicits: [],
    };
    const crystalFocus: Item = {
      id: 'crystal_focus',
      name: 'Crystal Focus',
      baseName: 'Crystal Focus',
      rarity: 'RARE',
      slotType: 'Weapon 2',
      quality: 0,
      armourStats: { energyShield: 100 },
      implicits: [],
      explicits: [],
    };

    const base = createSamplePoe2Build();
    for (const set of [1, 2, 3] as const) {
      const mainSlot = set === 1 ? 'Weapon 1' : set === 2 ? 'Weapon 1 Swap' : 'Weapon 1 Set 3';
      const offSlot = set === 1 ? 'Weapon 2' : set === 2 ? 'Weapon 2 Swap' : 'Weapon 2 Set 3';

      const staffOnly: Build = {
        ...base,
        activeWeaponSet: set,
        items: { [duskVigil.id]: duskVigil },
        equipped: { [mainSlot]: duskVigil.id },
        skills: [
          {
            id: 'sg_spell',
            label: 'Spark',
            enabled: true,
            gems: [{ instanceId: 'g_spark', gemId: 'poe2_spark', level: 20, quality: 0, enabled: true }],
          },
        ],
        mainSkillGroupId: 'sg_spell',
      };
      const staffOnlyOut = calculateBuild(staffOnly);

      const invalidPair: Build = {
        ...staffOnly,
        items: { [duskVigil.id]: duskVigil, [sacredFlame.id]: sacredFlame },
        equipped: { [mainSlot]: duskVigil.id, [offSlot]: sacredFlame.id },
      };
      const invalidPairOut = calculateBuild(invalidPair);

      const invalidSetup = runCalcSetup(invalidPair);
      expect(invalidPairOut.defence.spirit).toBe(staffOnlyOut.defence.spirit);
      expect(invalidPairOut.defence.fireResist).toBe(staffOnlyOut.defence.fireResist);
      expect(invalidPairOut.offence.totalDps).toBeCloseTo(staffOnlyOut.offence.totalDps, 4);
      expect(
        Array.from(invalidSetup.auraEval.activeAurasAll).some((a) => /purity of fire/i.test(a)),
      ).toBe(false);
      expect(invalidSetup.db.getEvalContext().conditions.OffHandIsEmpty).toBe(false);

      // Control: one-handed Hunting Spear + off-hand Sacred Flame retains +50 Spirit and +31% Fire Res.
      const validPair: Build = {
        ...staffOnly,
        items: { [huntingSpear.id]: huntingSpear, [sacredFlame.id]: sacredFlame },
        equipped: { [mainSlot]: huntingSpear.id, [offSlot]: sacredFlame.id },
      };
      const validPairOut = calculateBuild(validPair);
      const validSetup = runCalcSetup(validPair);
      expect(validPairOut.defence.spirit).toBe(staffOnlyOut.defence.spirit + 50);
      expect(validPairOut.defence.fireResist).toBe(staffOnlyOut.defence.fireResist + 31);
      expect(
        Array.from(validSetup.auraEval.activeAurasAll).some((a) => /purity of fire/i.test(a)),
      ).toBe(true);
    }

    // Valid exception: real catalog Ashen Staff + Crystal Focus retains Focus ES/Life when either
    // the Instruments of Power node OR the custom modifier "You can equip a Focus while wielding a Staff"
    // is present, and suppresses both ES and Life without permission.
    const focusWithLife: Item = {
      ...crystalFocus,
      explicits: ['+70 to maximum Life'],
    };
    const staffFocusNoKeystone: Build = {
      ...base,
      activeWeaponSet: 1,
      items: { [duskVigil.id]: duskVigil, [focusWithLife.id]: focusWithLife },
      equipped: { 'Weapon 1': duskVigil.id, 'Weapon 2': focusWithLife.id },
    };
    const staffOnlyLifeEs = calculateBuild({
      ...staffFocusNoKeystone,
      equipped: { 'Weapon 1': duskVigil.id },
    });
    const noKeystoneOut = calculateBuild(staffFocusNoKeystone);
    expect(noKeystoneOut.defence.energyShield).toBe(staffOnlyLifeEs.defence.energyShield);
    expect(noKeystoneOut.defence.life).toBe(staffOnlyLifeEs.defence.life);

    const customPermOut = calculateBuild({
      ...staffFocusNoKeystone,
      config: {
        ...staffFocusNoKeystone.config,
        customMods: 'You can equip a Focus while wielding a Staff',
      },
    });
    expect(customPermOut.defence.energyShield).toBeGreaterThan(noKeystoneOut.defence.energyShield);
    expect(customPermOut.defence.life).toBeGreaterThan(noKeystoneOut.defence.life);

    const poe2Tree = getTreeForGame('poe2', base.tree.treeVersion);
    const instrumentsNode = Object.values(poe2Tree.nodes).find(
      (n) => n.name.en.trim().toLowerCase() === 'instruments of power',
    );
    if (instrumentsNode) {
      const staffFocusWithKeystone: Build = {
        ...staffFocusNoKeystone,
        tree: {
          ...staffFocusNoKeystone.tree,
          allocatedNodeIds: [...staffFocusNoKeystone.tree.allocatedNodeIds, instrumentsNode.id],
        },
      };
      const withKeystoneOut = calculateBuild(staffFocusWithKeystone);
      // Instruments of Power also applies "50% reduced bonuses gained from Equipped Focus",
      // so Life increases above the no-permission baseline while staying below the pure custom-mod full bonus.
      expect(withKeystoneOut.defence.energyShield).toBeGreaterThan(noKeystoneOut.defence.energyShield);
      expect(withKeystoneOut.defence.life).toBeGreaterThan(noKeystoneOut.defence.life);
      expect(withKeystoneOut.defence.life).toBeLessThan(customPermOut.defence.life);
    }

    // Cross-set inactive Staff regression: an invalid off-hand (+2 Spell Skill Levels) paired with
    // a real catalog caster Staff (Chiming Staff granting Sigil of Power) in inactive Weapon Set II
    // must NOT raise Sigil of Power gem level or Comet DPS while Weapon Set I is active;
    // granting Instruments of Power on Focus allows it, while Shrine Sceptre stays rejected.
    const siphoningWand: Item = {
      id: 'siphoning_wand',
      name: 'Siphoning Wand',
      baseName: 'Siphoning Wand',
      rarity: 'NORMAL',
      slotType: 'Weapon 1',
      quality: 0,
      implicits: [],
      explicits: [],
    };
    const chimingStaff: Item = {
      id: 'chiming_staff',
      name: 'Chiming Staff',
      baseName: 'Chiming Staff',
      rarity: 'NORMAL',
      slotType: 'Weapon 1 Swap',
      quality: 0,
      implicits: ['Grants Skill: Level 19 Sigil of Power'],
      explicits: [],
    };
    const plusTwoFocus: Item = {
      id: 'plus_two_focus',
      name: 'Spell Focus',
      baseName: 'Crystal Focus',
      rarity: 'RARE',
      slotType: 'Weapon 2 Swap',
      quality: 0,
      implicits: [],
      explicits: ['+2 to Level of all Spell Skills'],
    };
    const plusTwoSceptre: Item = {
      id: 'plus_two_sceptre',
      name: 'Spell Sceptre',
      baseName: 'Shrine Sceptre',
      rarity: 'RARE',
      slotType: 'Weapon 2 Swap',
      quality: 0,
      implicits: [],
      explicits: ['+2 to Level of all Spell Skills'],
    };
    const crossSetBase: Build = {
      ...base,
      activeWeaponSet: 1,
      tree: { ...base.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [], weaponSet3NodeIds: [] },
      items: { [siphoningWand.id]: siphoningWand, [chimingStaff.id]: chimingStaff },
      equipped: { 'Weapon 1': siphoningWand.id, 'Weapon 1 Swap': chimingStaff.id },
      config: {
        ...base.config,
        rawInputs: { ...(base.config.rawInputs ?? {}), sigilOfPowerStages: 4, conditionSigilOfPower: true },
      },
      skills: [
        {
          id: 'sg_comet',
          label: 'Comet',
          enabled: true,
          weaponSets: [1, 2],
          gems: [{ instanceId: 'g_comet', gemId: 'poe2_comet', level: 20, quality: 0, enabled: true }],
        },
        {
          id: 'sg_sigil',
          label: 'Sigil of Power',
          enabled: true,
          slot: 'Weapon 1 Swap',
          source: `Item:${chimingStaff.id}:Sigil of Power`,
          weaponSets: [2],
          gems: [{ instanceId: 'g_sigil', gemId: 'poe2_sigilofpower', level: 19, quality: 0, enabled: true, fromItem: true }],
        },
      ],
      mainSkillGroupId: 'sg_comet',
    };
    const crossSetBaselineDps = calculateBuild(crossSetBase).offence.totalDps;
    const crossSetInvalidFocusDps = calculateBuild({
      ...crossSetBase,
      items: { ...crossSetBase.items, [plusTwoFocus.id]: plusTwoFocus },
      equipped: { ...crossSetBase.equipped, 'Weapon 2 Swap': plusTwoFocus.id },
    }).offence.totalDps;
    const crossSetInvalidSceptreDps = calculateBuild({
      ...crossSetBase,
      items: { ...crossSetBase.items, [plusTwoSceptre.id]: plusTwoSceptre },
      equipped: { ...crossSetBase.equipped, 'Weapon 2 Swap': plusTwoSceptre.id },
    }).offence.totalDps;
    expect(crossSetInvalidFocusDps).toBeCloseTo(crossSetBaselineDps, 4);
    expect(crossSetInvalidSceptreDps).toBeCloseTo(crossSetBaselineDps, 4);

    // With custom Staff+Focus permission, the inactive Set II Focus legally boosts Sigil of Power,
    // while Set II Shrine Sceptre remains suppressed.
    const crossSetValidFocusDps = calculateBuild({
      ...crossSetBase,
      items: { ...crossSetBase.items, [plusTwoFocus.id]: plusTwoFocus },
      equipped: { ...crossSetBase.equipped, 'Weapon 2 Swap': plusTwoFocus.id },
      config: { ...crossSetBase.config, customMods: 'You can equip a Focus while wielding a Staff' },
    }).offence.totalDps;
    const crossSetStillInvalidSceptreDps = calculateBuild({
      ...crossSetBase,
      items: { ...crossSetBase.items, [plusTwoSceptre.id]: plusTwoSceptre },
      equipped: { ...crossSetBase.equipped, 'Weapon 2 Swap': plusTwoSceptre.id },
      config: { ...crossSetBase.config, customMods: 'You can equip a Focus while wielding a Staff' },
    }).offence.totalDps;
    expect(crossSetValidFocusDps).toBeGreaterThan(crossSetBaselineDps);
    expect(crossSetStillInvalidSceptreDps).toBeCloseTo(crossSetBaselineDps, 4);
  });

  it('Issues #75, #76 & #77: Skyfall hybrid minions, Runic Ward + MoM + 8s Recoup, and Lethal Draw + Waistgate + Emergent Possibility + Charm Onslaught', () => {
    // 1. Skyfall inside item-granted Spellslinger evaluates Comet hit DPS + x12 Verisium Octopus minion DPS
    const skyfallBase = createEmptyBuild('poe2');
    const slingWand: Item = {
      id: 'wand_sling',
      name: 'Spellslinger Wand',
      baseName: 'Dueling Wand',
      rarity: 'RARE',
      slotType: 'Weapon 1',
      quality: 0,
      implicits: ['Grants Skill: Level 18 Spellslinger'],
      explicits: ['60% of Damage is taken from Mana before Life', '64% increased speed of Recoup Effects'],
    };
    const wardSceptre: Item = {
      id: 'sceptre_ward',
      name: 'Ward Sceptre',
      baseName: 'Stoic Sceptre',
      rarity: 'RARE',
      slotType: 'Weapon 2',
      quality: 0,
      implicits: [
        'Gain 20% of maximum Life as Extra maximum Runic Ward',
        'Mana Recovery from Regeneration is also applied to Runic Ward',
      ],
      explicits: ['50% of Damage taken Recouped as Mana'],
    };
    const skyfallBuild: Build = {
      ...skyfallBase,
      level: 90,
      tree: { ...skyfallBase.tree, treeVersion: '1_0', allocatedNodeIds: [] },
      items: { [slingWand.id]: slingWand, [wardSceptre.id]: wardSceptre },
      equipped: { 'Weapon 1': slingWand.id, 'Weapon 2': wardSceptre.id },
      skills: [
        {
          id: 'sg_skyfall',
          label: 'Spellslinger',
          enabled: true,
          includeInFullDps: true,
          slot: 'Weapon 1',
          source: `Item:${slingWand.id}:Spellslinger Wand`,
          mainActiveSkillIndex: 2,
          gems: [
            { instanceId: 'g_sling', gemId: 'poe2_spellslinger', level: 18, quality: 0, enabled: true, fromItem: true },
            { instanceId: 'g_sky', gemId: 'poe2_skyfall', level: 21, quality: 0, enabled: true },
          ],
        },
      ],
      mainSkillGroupId: 'sg_skyfall',
    };
    const noEnergy = calculateBuild(skyfallBuild);
    expect(noEnergy.offence).toMatchObject({ triggerRate: 0, hitDps: 0, totalDps: 0, fullDps: 0 });
    expect(noEnergy.offence.minionOffence?.activeCount ?? 0).toBe(0);
    expect(noEnergy.offence.minionOffence?.totalDps ?? 0).toBe(0);
    expect(noEnergy.allies).toEqual([]);

    skyfallBuild.skills.push({
      id: 'sg_spark',
      label: 'Spark',
      enabled: true,
      gems: [{ instanceId: 'g_spark', gemId: 'poe2_spark', level: 20, quality: 0, enabled: true }],
    });
    const skyfallOut = calculateBuild(skyfallBuild);
    expect(skyfallOut.offence.triggerRate).toBeGreaterThan(0);
    expect(skyfallOut.offence.hitDps).toBeGreaterThan(0);
    expect(skyfallOut.offence.minionOffence?.activeCount).toBe(12);
    expect(skyfallOut.offence.minionOffence?.totalDps).toBeGreaterThan(0);
    expect(skyfallOut.offence.fullDps).toBeCloseTo(
      skyfallOut.offence.hitDps + skyfallOut.offence.minionOffence!.totalDps,
      2,
    );
    expect(skyfallOut.defence.ward).toBeGreaterThan(0);
    expect(skyfallOut.defence.netWardRegen).toBeGreaterThan((skyfallOut.defence.ward ?? 0) * 0.05);
    expect(skyfallOut.defence.momPct).toBe(60);
    expect(skyfallOut.defence.manaRecoupPct).toBe(50);
    expect(skyfallOut.defence.recoupDurationSec).toBeCloseTo(8 / 1.64, 2);

    // 2. The Lethal Draw + Waistgate dual Life Flasks + Doomfletch + active Charm Onslaught (CN official wording)
    const bowBase = createEmptyBuild('poe2');
    const doomfletch: Item = {
      id: 'bow_doom',
      name: 'Doomfletch',
      baseName: 'Composite Bow',
      rarity: 'UNIQUE',
      slotType: 'Weapon 1',
      quality: 20,
      localStatsPrecomputed: true,
      weaponStats: { weaponType: 'Bow', twoHanded: true, physicalMin: 40, physicalMax: 60, attacksPerSecond: 1.2, critChance: 5 },
      implicits: [],
      explicits: ['使用此武器的攻击获得等同于 100% 物理伤害的额外每种元素伤害'],
    };
    const lethalDraw: Item = {
      id: 'quiver_ld',
      name: 'The Lethal Draw',
      baseName: 'Sacral Quiver',
      rarity: 'UNIQUE',
      slotType: 'Weapon 2',
      quality: 0,
      implicits: [],
      explicits: ['弓类攻击尽量消耗最大生命药剂充能的 10%，附加相当于药剂生命回复量 10% 的物理伤害'],
    };
    const waistgate: Item = {
      id: 'belt_wg',
      name: 'Waistgate',
      baseName: 'Heavy Belt',
      rarity: 'UNIQUE',
      slotType: 'Belt',
      quality: 0,
      implicits: ['Has 2 Charm Slots'],
      explicits: ['生命和魔力药剂可装备于任意药剂栏位内'],
    };
    const flask1: Item = {
      id: 'f1',
      name: 'Small Life Flask',
      baseName: 'Ultimate Life Flask',
      rarity: 'MAGIC',
      slotType: 'Flask 1',
      quality: 0,
      implicits: [],
      explicits: [],
    };
    const flask2: Item = {
      id: 'f2',
      name: 'Opportunity',
      baseName: 'Ultimate Life Flask',
      rarity: 'UNIQUE',
      slotType: 'Flask 2',
      quality: 20,
      implicits: [],
      explicits: ['150% increased Amount Recovered'],
    };
    const fallCharm: Item = {
      id: 'c1',
      name: 'The Fall of the Axe',
      baseName: 'Silver Charm',
      rarity: 'UNIQUE',
      slotType: 'Charm 1',
      quality: 0,
      implicits: ['Used when you are affected by a Slow'],
      explicits: ['Gain Onslaught during Effect'],
    };
    const bowBuild: Build = {
      ...bowBase,
      level: 90,
      tree: { ...bowBase.tree, treeVersion: '1_0', allocatedNodeIds: [] },
      items: {
        [doomfletch.id]: doomfletch,
        [lethalDraw.id]: lethalDraw,
        [waistgate.id]: waistgate,
        [flask1.id]: flask1,
        [flask2.id]: flask2,
        [fallCharm.id]: fallCharm,
      },
      equipped: {
        'Weapon 1': doomfletch.id,
        'Weapon 2': lethalDraw.id,
        Belt: waistgate.id,
        'Flask 1': flask1.id,
        'Flask 2': flask2.id,
        'Charm 1': fallCharm.id,
      },
      activeFlaskSlots: { 'Flask 1': false, 'Flask 2': false, 'Charm 1': true },
      config: { ...bowBase.config, onslaught: false, rawInputs: { ...(bowBase.config.rawInputs ?? {}), buffOnslaught: false } },
      skills: [
        {
          id: 'sg_sv',
          label: 'Spiral Volley',
          enabled: true,
          gems: [{ instanceId: 'g_sv', gemId: 'poe2_spiralvolley', level: 20, quality: 0, enabled: true }],
        },
      ],
      mainSkillGroupId: 'sg_sv',
    };
    const withWaistgateAndCharm = calculateBuild(bowBuild);
    const withoutWaistgateOrCharm = calculateBuild({
      ...bowBuild,
      equipped: { 'Weapon 1': doomfletch.id, 'Weapon 2': lethalDraw.id, 'Flask 1': flask1.id, 'Flask 2': flask2.id },
      activeFlaskSlots: {},
    });
    expect(withWaistgateAndCharm.offence.speed).toBeGreaterThan(withoutWaistgateOrCharm.offence.speed);
    expect(withWaistgateAndCharm.defence.movementSpeedPct - withoutWaistgateOrCharm.defence.movementSpeedPct).toBe(10);
    expect(withWaistgateAndCharm.offence.damageByType.Fire.average).toBeGreaterThan(0);
    expect(withWaistgateAndCharm.offence.totalDps).toBeGreaterThan(withoutWaistgateOrCharm.offence.totalDps * 2);
  });
});

describe('PoE 2 Timeless Jewel notable conquest', () => {
  beforeAll(registerOracleData);

  it('replaces Staggering Wounds once with the seeded Heroic Tragedy notable', () => {
    const build = xmlToBuild(snapshots.find(s => s.id === 'poe2-timeless-heroic-tragedy-5998-60735-conquered')!.xml);
    expect(build.tree.nodeOverrides).toBeUndefined();
    const setup = runCalcSetup(build);
    const mods = setup.db.entriesByPrefix('').flatMap(([, group]) => group).filter(mod => mod.sourceNodeId === 61104);
    expect(mods).toHaveLength(2);
    expect(mods).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'EnergyShield', value: 40, source: 'Tree: Natural Energies' }),
      expect.objectContaining({ name: 'LightningResist', value: 10, source: 'Tree: Natural Energies' }),
    ]));
  });

  it('places Kingslayer on Strike Fast and applies its hit damage at exactly 100 Tribute', () => {
    const build = xmlToBuild(snapshots.find(s => s.id === 'poe2-timeless-undying-hate-15242-60735-desecrated-override')!.xml);
    const jewel = build.items[build.tree.socketedJewels![60735]!]!;
    const active = runCalcSetup(build);
    expect(active.nodeOverrides[63086]?.name).toBe('Kingslayer');
    expect(active.db.getEvalContext().stats.Tribute).toBe(100);
    const damage = active.db.sum('INC', 'Damage', ModFlag.Hit, KeywordFlag.Hit);
    jewel.explicits = jewel.explicits.map(line => line === '+75 to Tribute' ? '+74 to Tribute' : line);
    const inactive = runCalcSetup(build);
    expect(inactive.db.getEvalContext().stats.Tribute).toBe(99);
    expect(inactive.db.sum('INC', 'Damage', ModFlag.Hit, KeywordFlag.Hit)).toBe(damage - 50);
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('applies Undying Hate passive grants and unlocks Kingslayer at 100 Tribute in %s', locale => {
    const build = xmlToBuild(snapshots.find(s => s.id.endsWith('amanamu-38615'))!.xml);
    const id = build.tree.socketedJewels![38615]!;
    build.config.rawInputs = { ...build.config.rawInputs, enemyIsBoss: 'Boss' };
    const setGrants = (grants: string[]) => {
      const text = buildPoe2TimelessJewelItemText({
        jewelKey: 'undyingHate', seed: 95, conqueror: 'Amanamu', desecratedOverrideNames: ['Kingslayer'],
        desecratedPassiveGrants: grants.map(line => localizeStatLine(line, locale, 'poe2')),
      });
      // Three ordinary smalls and one Attribute travel node give 18 Tribute.
      build.items[id] = parseItemText(text + '\n+77 to Tribute', id, 'poe2')!;
      return runCalcSetup(build);
    };
    const base = setGrants([]);
    const smallGrants = [
      'Conquered Small Passive Skills also grant 5% increased Attack damage',
      'Conquered Small Passive Skills also grant Minions deal 4% increased damage',
      'Conquered Small Passive Skills also grant 4% increased Armour',
      'Conquered Small Passive Skills also grant 4% increased Energy Shield',
      'Conquered Small Passive Skills also grant 4% increased Evasion Rating',
      'Conquered Small Passive Skills also grant 3% increased Life Regeneration rate',
      'Conquered Small Passive Skills also grant 3% increased Mana Regeneration rate',
      'Conquered Small Passive Skills also grant 3% increased Stun Threshold',
      'Conquered Small Passive Skills also grant 3% increased Elemental Ailment Threshold',
    ];
    const below = setGrants([...smallGrants, 'Conquered Attribute Passive Skills also grant +4 to Tribute']);
    const at = setGrants([...smallGrants, 'Conquered Attribute Passive Skills also grant +5 to Tribute']);
    expect(base.db.getEvalContext().stats.Tribute).toBe(95);
    expect(below.db.getEvalContext().stats.Tribute).toBe(99);
    expect(at.db.getEvalContext().stats.Tribute).toBe(100);
    expect(at.nodeOverrides[28267]?.name).toBe('Kingslayer');

    const attack = ModFlag.Attack | ModFlag.Hit;
    const spell = ModFlag.Spell | ModFlag.Hit;
    expect(below.db.sum('INC', 'Damage', attack, KeywordFlag.Hit) - base.db.sum('INC', 'Damage', attack, KeywordFlag.Hit)).toBe(15);
    expect(below.db.sum('INC', 'Damage', spell, KeywordFlag.Hit) - base.db.sum('INC', 'Damage', spell, KeywordFlag.Hit)).toBe(0);
    expect(at.db.sum('INC', 'Damage', attack, KeywordFlag.Hit) - below.db.sum('INC', 'Damage', attack, KeywordFlag.Hit)).toBe(50);
    for (const stat of ['MinionDamage', 'Armour', 'EnergyShield', 'Evasion']) {
      expect(at.db.sum('INC', stat) - base.db.sum('INC', stat), stat).toBe(12);
    }
    for (const stat of ['LifeRegen', 'ManaRegen', 'StunThreshold', 'AilmentThreshold']) {
      expect(at.db.sum('INC', stat) - base.db.sum('INC', stat), stat).toBe(9);
    }
  });
});

describe('PoE 1 Ancestor tattoo multipliers', () => {
  it('publishes only allocated tattoos, one per node, across all ten tribes', () => {
    const build = createEmptyBuild('poe1');
    build.tree.treeVersion = '3_30';
    const tree = getTreeForGame('poe1', build.tree.treeVersion);
    const tribes = ['Arohongui', 'Hinekora', 'Kitava', 'Ngamahu', 'Ramako',
      'Rongokurai', 'Tasalio', 'Tawhoa', 'Tukohama', 'Valako'];
    const ids = Object.values(tree.nodes).filter(n => n.kind === 'small' && !n.ascendancyId)
      .slice(0, 13).map(n => n.id);
    build.tree.allocatedNodeIds = ids.slice(0, 12);
    build.tree.nodeOverrides = Object.fromEntries([...tribes, 'Tawhoa', 'Runegraft', 'Hinekora'].map((tribe, i) =>
      [ids[i], { name: tribe === 'Runegraft' ? 'Runegraft of the Fortress' : 'Tattoo of the ' + tribe,
        stats: ['+1 to Strength'] }]));
    const multipliers = runCalcSetup(build).db.getEvalContext().multipliers;
    for (const tribe of tribes) expect(multipliers[tribe + 'Tattoo'], tribe).toBe(tribe === 'Tawhoa' ? 2 : 1);
    expect(multipliers.RunegraftTattoo).toBeUndefined();
  });
});

describe('Compiled gem conditions and counters', () => {
  beforeAll(registerOracleData);

  function actor(game: 'poe1' | 'poe2', input: Record<string, boolean | number>, combat = true, effective = true) {
    const db = new ModDB();
    db.setCondition('Combat', combat);
    db.setCondition('Effective', effective);
    if (game === 'poe1') primePoe1GemTags(db, new ModDB(), input);
    else primePoe2GemTags(db, new ModDB(), input);
    return db;
  }

  // Use the shipped modifier, including its flags, negations and limits, in isolation.
  function apply(db: ModDB, id: string, variable: string, quality = false) {
    const gem = getGemById(id.startsWith('poe1_') ? 'poe1' : 'poe2', id)!;
    const lines = quality ? gem.qualityCompiledMods : gem.compiledMods;
    const consumers = lines!.filter(mod => mod.tags?.some(tag =>
      (tag.type === 'Condition' || tag.type === 'Multiplier') && tag.var === variable));
    expect(consumers.length).toBeGreaterThan(0);
    for (const mod of consumers) db.addMod({ ...mod, source: id });
  }

  it('separates hits from ailments at the modified Frost Bomb duration boundary', () => {
    for (const [inc, steps] of [[-50, 10], [0, 20], [50, 30]] as const) {
      const db = actor('poe1', {});
      db.setEvalContext({ ...db.getEvalContext(), skillId: 'poe1_frostbombalty' });
      db.addMod({ name: 'Duration', type: 'INC', value: inc, flags: 0, keywordFlags: 0, source: 'Test' });
      apply(db, 'poe1_frostbombalty', '100msFrostBombDuration');
      poe1RepeatPlan(db, ModFlag.Spell, KeywordFlag.Hit);
      expect(db.more('Damage', 0, KeywordFlag.Hit)).toBeCloseTo(1 + steps * 0.1);
      expect(db.more('Damage', 0, KeywordFlag.Ailment)).toBeCloseTo(1 + steps * 0.03);
    }
  });

  it('infers nearby non-golems only from enabled groups and preserves an explicit zero', () => {
    const build = xmlToBuild(snapshots.find(s => s.id === 'poe1_r4_carrion')!.xml);
    build.config.rawInputs = {};
    const initial = calculateBuild(build).offence.averageHit;
    const group = { id: 'zombies', label: 'Zombies', enabled: true, gems: [
      { instanceId: 'zombie', gemId: 'poe1_raisezombie', enabled: true, level: 20, quality: 0 },
    ] };
    build.skills.push(group);
    expect(calculateBuild(build).offence.averageHit).toBeGreaterThan(initial);
    group.enabled = false;
    expect(calculateBuild(build).offence.averageHit).toBe(initial);
    group.enabled = true;
    build.config.rawInputs.carrionGolemNearbyMinion = 0;
    expect(calculateBuild(build).offence.averageHit).toBe(initial);
  });

  it.each([0, 1, 10, 11])('caps Carrion Golem damage with %i nearby non-golems', n => {
    for (const id of ['poe1_summoncarriongolem', 'poe1_summoncarriongolemalty']) {
      const db = actor('poe1', { carrionGolemNearbyMinion: n });
      apply(db, id, 'NearbyNonGolemMinion');
      expect(db.more('Damage')).toBeCloseTo(1 + Math.min(10, n) * 0.05);
    }
  });

  it.each([false, true])('gates recent actions and pressure in combat %s', combat => {
    const db = actor('poe1', { conditionInflictedAilmentRecently: true, heraldOfTheHivePressure: 51,
      conditionBlockedRecently: true, multiplierNearbyEnemies: 3 }, combat);
    apply(db, 'poe1_heraldofthebreach', 'InflictedAilmentRecently');
    apply(db, 'poe1_heraldofthebreach', 'OtherworldlyPressure');
    db.setMultiplier('OtherworldlyPressureMax', 50);
    expect(db.sum('BASE', 'OtherworldlyPressure')).toBe(Number(combat));
    expect(db.sum('INC', 'PulseFrequencyPerPressure')).toBe(combat ? 500 : 0);
    db.setMultiplier('QualityOnWeapon 2', 10);
    apply(db, 'poe1_shieldshatter', 'BlockedRecently');
    expect(db.sum('BASE', 'PhysicalMin', ModFlag.Spell)).toBe(combat ? 150 : 0);
    apply(db, 'poe1_cleave', 'NearbyEnemies', true);
    expect(db.sum('BASE', 'AreaOfEffect')).toBeCloseTo(combat ? 0.15 : 0);
    const idle = actor('poe1', { heraldOfTheHivePressure: 3 });
    apply(idle, 'poe1_heraldofthebreach', 'InflictedAilmentRecently');
    expect(idle.sum('BASE', 'OtherworldlyPressure')).toBe(0);
  });

  it.each([false, true])('keeps enemy state separate from animation and minion counts (%s)', enabled => {
    const db = actor('poe1', { enemyMalignantMadness: true, animateWeaponLingeringBlade: enabled,
      raiseSpidersSpiderCount: enabled ? 21 : 0, configSpectralWolfCount: enabled ? 11 : 0 }, true, enabled);
    apply(db, 'poe1_supporteldritchblasphemy', 'enemyMalignantMadness');
    expect(db.more('Damage')).toBeCloseTo(enabled ? 1.05 : 1);
    apply(db, 'poe1_animateweapon', 'AnimatingLingeringBlades');
    expect(db.sum('BASE', 'PhysicalMin', 0, KeywordFlag.Attack)).toBe(enabled ? 17 : 0);
    apply(db, 'poe1_raisespiders', 'RaisedSpider');
    expect(db.sum('INC', 'Speed', ModFlag.Attack)).toBe(enabled ? 40 : 0);
    apply(db, 'poe1_summonspectralwolf', 'SpectralWolfCount');
    expect(db.sum('BASE', 'PhysicalMin', 0, KeywordFlag.Attack)).toBe(enabled ? 47 : 0);
  });

  it.each([false, true])('gates both PoE 2 hit histories, block and travel in combat %s', combat => {
    const inputs = { conditionBlockedRecently: true, conditionHitProjectileRecently: true,
      conditionHitMeleeRecently: true, conditionUsedTravelSkillRecently: true };
    const db = actor('poe2', inputs, combat);
    apply(db, 'poe2_pursuitsupport', 'HitProjectileRecently');
    apply(db, 'poe2_retreatsupport', 'HitMeleeRecently');
    expect(db.more('Damage', ModFlag.Melee)).toBeCloseTo(combat ? 1.2 : 1);
    expect(db.more('Damage', ModFlag.Projectile)).toBeCloseTo(combat ? 1.2 : 1);
    apply(db, 'poe2_styrnsmountainsupport', 'BlockedRecently');
    expect(db.more('Damage')).toBeCloseTo(combat ? 1.2 : 1);
    const stoic = actor('poe2', inputs, combat);
    stoic.setCondition('UsingStoicism', true);
    stoic.setMultiplier('StoicismSeconds', 2);
    stoic.setMultiplier('StoicismCap', 20);
    apply(stoic, 'poe2_stoicismsupport', 'UsedTravelSkillRecently');
    expect(stoic.more('Damage')).toBeCloseTo(combat ? 1 : 1.08);
  });

  it.each(['poe1_r4_raised_spiders', 'poe1_r4_spectral_wolves', 'poe1_r4_shield_shatter', 'poe2_r4_styrns_mountain'])(
    'requires both the enabled source group and the configured state for %s', id => {
      const snap = snapshots.find(s => s.id === id)!;
      const build = xmlToBuild(snap.xml);
      const buff = build.skills[1]!;
      const enabled = calculateBuild(build).offence.totalDps;
      expect(Math.abs(enabled / snap.oracle.CombinedDPS! - 1)).toBeLessThanOrEqual(0.005);
      buff.enabled = false;
      const base = calculateBuild(build).offence.totalDps;
      expect(enabled).toBeGreaterThan(base);
      buff.enabled = true;
      build.config.rawInputs = {};
      expect(calculateBuild(build).offence.totalDps).toBe(base);
    });

  it.each([0, 1, 50, 51])('limits the Queen’s Procession bonus at %i stacks', stacks => {
    for (const combat of [true, false]) {
      const db = actor('poe2', { multiplierLocustStacks: stacks }, combat);
      apply(db, 'poe2_queensprocession', 'LocustStacks');
      expect(db.more('Damage')).toBeCloseTo(combat ? 1 + 0.02 * Math.min(50, stacks) : 1);
    }
  });

  it('synchronizes edited PoE 2 Frenzy Charge overrides with imported XML overrides and gates overrides on Combat', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="2" classInternalId="2" ascendClassId="0" nodes="50459"/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">
    <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" set1="true" set2="true">
      <Gem gemId="Metadata/Items/Gems/SkillGemSpiralVolley" skillId="SpiralVolleyPlayer" nameSpec="Spiral Volley" level="20" quality="0" enabled="true"/>
    </Skill>
  </SkillSet></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: NORMAL
Composite Bow
Physical Damage: 31-49
Critical Strike Chance: 5%
Attacks per Second: 1.2
Implicits: 0
    </Item>
    <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1"><Input name="useFrenzyCharges" boolean="true"/><Input name="overrideFrenzyCharges" number="4"/></ConfigSet></Config>
</PathOfBuilding2>`;
    const imported = xmlToBuild(xml);
    const dps4 = calculateBuild(imported).offence.totalDps;

    const edited3: Build = { ...imported, config: { ...imported.config, frenzyCharges: 3 } };
    const dps3 = calculateBuild(edited3).offence.totalDps;
    expect(dps4).toBeGreaterThan(dps3);
    for (const candidate of [
      structuredClone(edited3),
      JSON.parse(JSON.stringify(edited3)) as Build,
      (() => { const c = structuredClone(imported); return { ...c, config: { ...c.config, frenzyCharges: 3 } }; })(),
      (() => { const c = JSON.parse(JSON.stringify(imported)) as Build; return { ...c, config: { ...c.config, frenzyCharges: 3 } }; })(),
      xmlToBuild(buildToPobXml(structuredClone(edited3))),
      xmlToBuild(buildToPobXml(JSON.parse(JSON.stringify(edited3)) as Build)),
    ]) {
      expect(calculateBuild(candidate).offence.totalDps).toBeCloseTo(dps3, 2);
    }

    const combatOff: Build = {
      ...imported,
      config: { ...imported.config, rawInputs: { ...imported.config.rawInputs, conditionCombat: false } },
    };
    expect(calculateBuild(combatOff).offence.totalDps).toBeCloseTo(dps3, 2);

    // PoE 1 desktop XML `overridePowerCharges` also round-trips losslessly and honors direct typed edits across cloning & JSON
    const poe1Discharge = xmlToBuild(snapshots.find(s => s.id === 'poe1_r6_discharge_one_power_charge_intrinsic')!.xml);
    expect(poe1Discharge.config.powerCharges).toBe(1);
    expect(calculateBuild(poe1Discharge).offence.totalDps).toBeCloseTo(756.45, 1);
    expect(calculateBuild(xmlToBuild(buildToPobXml(poe1Discharge))).offence.totalDps).toBeCloseTo(756.45, 1);
    const poe1DirectZero: Build = { ...poe1Discharge, config: { ...poe1Discharge.config, powerCharges: 0 } };
    const poe1AfterJson: Build = (() => {
      const c = JSON.parse(JSON.stringify(poe1Discharge)) as Build;
      return { ...c, config: { ...c.config, powerCharges: 0 } };
    })();
    for (const candidate of [
      poe1DirectZero,
      structuredClone(poe1DirectZero),
      JSON.parse(JSON.stringify(poe1DirectZero)) as Build,
      poe1AfterJson,
      xmlToBuild(buildToPobXml(structuredClone(poe1DirectZero))),
      xmlToBuild(buildToPobXml(poe1AfterJson)),
    ]) {
      expect(calculateBuild(candidate).offence.totalDps).toBe(0);
    }
  });
});

describe('PoE 2 totem placement speed', () => {
  beforeAll(() => {
    const data = (name: string) => JSON.parse(fs.readFileSync(new URL(`../../../apps/web/public/data/poe2-${name}.json`, import.meta.url), 'utf8'));
    registerTreeData(hydrateCompactTree(data('tree-1_0')));
    registerGemsData('poe2', data('gems'));
  });

  it.each([
    ['', 2, 1.67],
    ['40% increased Cast Speed', 2.8, 2.33],
    ['40% increased Skill Speed', 2.8, 2.33],
    ['Spells Cast by Totems have 40% increased Cast Speed', 2, 1.67],
  ] as const)('separates placement from the spell cast by the totem for "%s"', (line, spell, shockwave) => {
    const build = createEmptyBuild('poe2');
    build.tree.treeVersion = '1_0';
    build.mainSkillGroupId = 'placement';
    build.config.customMods = line;
    function speed(gemId: string) {
      build.skills = [{ id: 'placement', label: 'Placement', enabled: true, gems: [
        { instanceId: 'totem', gemId, level: 20, quality: 0, enabled: true },
      ] }];
      return calculateBuild(build).offence.speed;
    }
    expect(speed('poe2_metaspelltotem')).toBe(spell);
    expect(speed('poe2_shockwavetotem')).toBe(shockwave);
  });
});

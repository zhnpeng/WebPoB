import { describe, expect, it } from 'vitest';
import {
  ModFlag,
  type Build,
  type Item,
  type PassiveNode,
  type PassiveTreeData,
} from '@webpob/core';
import { ModDB } from './modDb.js';
import { parseModLines } from './modParser.js';
import {
  classifyPoe2RuneSlotCategory,
  evaluatePoe2UnbakedSocketedRunes,
  evaluateTattoosAndRunegrafts,
  extractRawRuneNames,
  hasBakedRuneImplicits,
} from './timelessAndTattooRuntime.js';

function mkNode(
  id: number,
  name: string,
  kind: PassiveNode['kind'],
  x: number,
  y: number,
  stats: string[] = [],
  ascendancyId?: string,
): PassiveNode {
  return {
    id,
    name: { en: name, zh: name },
    kind,
    x,
    y,
    stats,
    adjacent: [],
    ascendancyId,
  };
}

function mkItem(
  partial: Partial<Item> & { id: string; name: string; baseName: string },
): Item {
  return {
    rarity: 'UNIQUE',
    slotType: 'Any',
    quality: 0,
    implicits: [],
    explicits: [],
    ...partial,
  };
}

function mkBuild(overrides: Partial<Build> = {}): Build {
  return {
    id: 'test-build',
    name: 'Test Build',
    game: 'poe1',
    level: 95,
    classId: 'templar',
    ascendancyId: 'inquisitor',
    activeWeaponSet: 1,
    tree: {
      title: 'Default',
      treeVersion: '3_30',
      allocatedNodeIds: [],
      weaponSet1NodeIds: [],
      weaponSet2NodeIds: [],
      masteryEffects: {},
      socketedJewels: {},
      nodeOverrides: {},
    },
    skills: [],
    mainSkillGroupId: '',
    items: {},
    equipped: {},
    config: {
      enemyLevel: 84,
      enemyIsBoss: 'Pinnacle',
      enemyFireResist: 50,
      enemyColdResist: 50,
      enemyLightningResist: 50,
      enemyChaosResist: 30,
      enemyArmour: 0,
      enemyEvasion: 0,
      usePowerCharges: true,
      powerCharges: 6,
      useFrenzyCharges: false,
      frenzyCharges: 0,
      useEnduranceCharges: false,
      enduranceCharges: 0,
      onslaught: false,
      enemyShocked: false,
      shockValue: 0,
      enemyChilled: false,
      customMods: '',
    },
    notes: '',
    ...overrides,
  };
}

function applyResultToDb(
  db: ModDB,
  res: {
    addedStatLines: Array<{ source: string; lines: string[] }>;
    addedMods: import('@webpob/core').Mod[];
  },
): void {
  for (const entry of res.addedStatLines) {
    db.addMods(parseModLines(entry.lines, entry.source));
  }
  db.addMods(res.addedMods);
}

// ============================================================================
// 2. Tattoo & Runegraft Evaluator Tests
// ============================================================================

describe('evaluateTattoosAndRunegrafts', () => {
  const tree: PassiveTreeData = {
    game: 'poe1',
    version: '3_30',
    classStartNodeIds: { ranger: 1 },
    nodes: {
      1: mkNode(1, 'Ranger Start', 'start', 0, 0),
      500: mkNode(500, 'Jewel Socket', 'jewel', 0, 0),
      // Within PoE 1 Medium radius (1440px)
      501: mkNode(501, 'Dexterity', 'small', 600, 0, ['+10 to Dexterity']),
      502: mkNode(502, 'Dexterity', 'small', 1200, 0, ['+10 to Dexterity']),
      503: mkNode(503, 'Strength', 'small', 1400, 0, ['+10 to Strength']),
      // Outside Medium radius (>1440px)
      504: mkNode(504, 'Dexterity', 'small', 1600, 0, ['+10 to Dexterity']),
      // Mastery / Runegraft nodes
      505: mkNode(505, 'Life Mastery', 'small', 500, 0, ['5% increased maximum Life']),
      506: mkNode(506, 'Mana Mastery', 'small', 700, 0, ['10% increased maximum Mana']),
      507: mkNode(507, 'Support Mastery', 'small', 900, 0, ['+10 to Intelligence']),
    },
  };

  it("doubles Tattoo nodeOverrides in Medium radius with Warrior's Tale while ignoring out-of-radius Tattoos & Runegrafts", () => {
    const warriorsTale = mkItem({
      id: 'wt-1',
      name: "Warrior's Tale",
      baseName: 'Crimson Jewel',
      explicits: ['100% increased Effect of Tattoo Passive Skills in Radius'],
    });

    const build = mkBuild({
      items: { 'wt-1': warriorsTale },
      tree: {
        title: 'Default',
        treeVersion: '3_30',
        allocatedNodeIds: [500, 501, 502, 504, 505],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        masteryEffects: {},
        socketedJewels: { 500: 'wt-1' },
        nodeOverrides: {
          501: {
            name: 'Tattoo of the Ramako Sniper',
            stats: ['5% increased Projectile Speed'],
          },
          502: {
            name: 'Tattoo of the Ramako Scout',
            stats: ['+4% to Cold Resistance', '2% increased Movement Speed'],
          },
          504: {
            name: 'Tattoo of the Valako Stormrider',
            stats: ['+6% to Lightning Resistance'],
          },
          505: {
            name: 'Runegraft of the Fortress',
            stats: ['40% increased Global Defences', '10% reduced Attributes'],
          },
        },
      },
    });

    const res = evaluateTattoosAndRunegrafts(
      build,
      tree,
      new Set([500, 501, 502, 504, 505]),
    );

    expect(res.warriorsTaleAffectedNodeIds.has(501)).toBe(true);
    expect(res.warriorsTaleAffectedNodeIds.has(502)).toBe(true);
    expect(res.warriorsTaleAffectedNodeIds.has(504)).toBe(false); // Outside 1440px
    expect(res.warriorsTaleAffectedNodeIds.has(505)).toBe(false); // Runegraft, not Tattoo

    expect(res.counts.totalTattoos).toBe(3);
    expect(res.counts.byTribe['Ramako']).toBe(2);
    expect(res.counts.byTribe['Valako']).toBe(1);
    expect(res.counts.runegraftCount).toBe(1);

    const db = new ModDB();
    applyResultToDb(db, res);
    // Warrior's Tale 1x delta copy of node 502: +4% Cold Res, 2% Move Speed
    expect(db.sum('BASE', 'ColdResist')).toBe(4);
    expect(db.sum('INC', 'MovementSpeed')).toBe(2);
    // Out-of-radius node 504 NOT doubled
    expect(db.sum('BASE', 'LightningResist')).toBe(0);
    // Runegraft of the Fortress: 40% Global Defences + 10% reduced Attributes
    expect(db.sum('INC', 'Armour')).toBe(40);
    expect(db.sum('INC', 'Evasion')).toBe(40);
    expect(db.sum('INC', 'EnergyShield')).toBe(40);
    expect(db.sum('INC', 'Ward')).toBe(40);
    expect(db.sum('INC', 'Str')).toBe(-10);
    expect(db.sum('INC', 'Dex')).toBe(-10);
    expect(db.sum('INC', 'Int')).toBe(-10);
  });

  it('evaluates Journey Tattoos per-tribe scaling and Runegraft of Treachery / Gemcraft', () => {
    const warriorsTale = mkItem({
      id: 'wt-2',
      name: "Warrior's Tale",
      baseName: 'Crimson Jewel',
      explicits: ['100% increased effect of Tattoos in Radius'],
    });

    const build = mkBuild({
      items: { 'wt-2': warriorsTale },
      tree: {
        title: 'Default',
        treeVersion: '3_30',
        allocatedNodeIds: [500, 501, 502, 503, 504, 506, 507],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        masteryEffects: {},
        socketedJewels: { 500: 'wt-2' },
        nodeOverrides: {
          501: {
            name: 'Tattoo of the Ramako Makanga',
            stats: ['+1 to Level of all Dexterity Skill Gems'],
          },
          502: {
            name: 'Tattoo of the Ramako Fleetfoot',
            stats: ['2% increased Movement Speed'],
          },
          503: {
            name: 'Journey Tattoo of Maata',
            stats: ['+10 to maximum Life per Allocated Ramako Tattoo'],
          },
          504: {
            name: 'Tattoo of the Ngamahu Warmonger',
            stats: ['+6% to Fire Resistance'],
          },
          506: {
            name: 'Runegraft of Treachery',
            stats: ['15% increased Mana Reservation Efficiency of Skills'],
          },
          507: {
            name: 'Runegraft of Gemcraft',
            stats: ['+1 to Level of all non-Exceptional Support Gems'],
          },
        },
      },
    });

    const res = evaluateTattoosAndRunegrafts(
      build,
      tree,
      new Set([500, 501, 502, 503, 504, 506, 507]),
    );

    expect(res.counts.byTribe['Ramako']).toBe(2);
    expect(res.counts.byTribe['Ngamahu']).toBe(1);
    expect(res.counts.totalTattoos).toBe(4);
    expect(res.nonExceptionalSupportLevelBonus).toBe(1);

    const db = new ModDB();
    applyResultToDb(db, res);
    // Journey Tattoo of Maata is in Warrior's Tale radius (1400 <= 1440):
    // 2 Ramako Tattoos * +10 Life * 2x (Warrior's Tale) = +40 Life
    expect(db.sum('BASE', 'Life')).toBe(40);
    expect(db.sum('INC', 'ManaReservationEfficiency')).toBe(15);
    expect(db.sum('BASE', 'GemLevelSup:non-exceptional')).toBe(1);
  });
});

// ============================================================================
// 3. PoE 2 Unbaked Rune & Soul Core Resolver Tests
// ============================================================================

describe('evaluatePoe2UnbakedSocketedRunes', () => {
  it('resolves unbaked Glacial Rune, Soul Core of Tacati, Citaqualotl, and no-space Rune:Soul Core of Jiquani on armour', () => {
    const bodyArmour = mkItem({
      id: 'chest-1',
      name: 'Morior Invictus',
      baseName: 'Grand Regalia',
      slotType: 'Body Armour',
      armourStats: { energyShield: 286 },
      implicits: ['+1% to all maximum Elemental Resistances'],
      explicits: ['+9% to all Elemental Resistances per Socket filled'],
      rawText: [
        'Rarity: UNIQUE',
        'Morior Invictus',
        'Grand Regalia',
        'Energy Shield: 286',
        'Sockets: S S S S',
        'Rune: Glacial Rune',
        'Rune: Soul Core of Tacati',
        'Rune: Soul Core of Citaqualotl',
        'Rune:Soul Core of Jiquani',
        'Implicits: 1',
        '+1% to all maximum Elemental Resistances',
      ].join('\n'),
    });

    expect(extractRawRuneNames(bodyArmour)).toEqual([
      'Glacial Rune',
      'Soul Core of Tacati',
      'Soul Core of Citaqualotl',
      'Soul Core of Jiquani',
    ]);
    expect(hasBakedRuneImplicits(bodyArmour)).toBe(false);
    expect(classifyPoe2RuneSlotCategory('Body Armour', bodyArmour)).toBe('armour');

    const res = evaluatePoe2UnbakedSocketedRunes(
      [{ slot: 'Body Armour', item: bodyArmour }],
      'poe2',
    );

    const db = new ModDB();
    applyResultToDb(db, res);

    // Glacial Rune (+14 Cold) + Citaqualotl (+6 all Ele)
    expect(db.sum('BASE', 'ColdResist')).toBe(20);
    expect(db.sum('BASE', 'FireResist')).toBe(6);
    expect(db.sum('BASE', 'LightningResist')).toBe(6);
    // Soul Core of Tacati (+13 Chaos)
    expect(db.sum('BASE', 'ChaosResist')).toBe(13);
    // Soul Core of Jiquani (5% inc max Life on Body Armour)
    expect(db.sum('INC', 'Life')).toBe(5);
  });

  it('skips items that already contain {rune} or (rune) lines to prevent double-counting', () => {
    const bakedHelm = mkItem({
      id: 'helm-baked',
      name: 'Woe Crown',
      baseName: 'Ancestral Tiara',
      slotType: 'Helmet',
      armourStats: { energyShield: 180 },
      implicits: ['+12% to Cold Resistance'],
      rawText: [
        'Rarity: RARE',
        'Woe Crown',
        'Ancestral Tiara',
        'Energy Shield: 180',
        'Rune: Glacial Rune',
        'Implicits: 1',
        '{rune}+12% to Cold Resistance',
      ].join('\n'),
    });

    expect(hasBakedRuneImplicits(bakedHelm)).toBe(true);
    const res = evaluatePoe2UnbakedSocketedRunes(
      [{ slot: 'Helmet', item: bakedHelm }],
      'poe2',
    );
    expect(res.addedStatLines).toHaveLength(0);
    expect(res.addedMods).toHaveLength(0);
    expect(res.details[0]?.skippedEntireItemReason).toBe(
      'already-baked-rune-implicits',
    );
  });

  it('skips local Iron Rune on armour and Iron/Tempered Rune on weapons while keeping global runes on the same item', () => {
    const chest = mkItem({
      id: 'chest-iron',
      name: 'Armour Chest',
      baseName: 'Vaal Cuirass',
      slotType: 'Body Armour',
      armourStats: { armour: 600 },
      rawText: [
        'Armour: 600',
        'Rune: Iron Rune',
        'Rune: Greater Iron Rune',
        'Rune: Body Rune',
        'Implicits: 0',
      ].join('\n'),
    });
    const bow = mkItem({
      id: 'bow-iron',
      name: 'Dualstring Bow',
      baseName: 'Dualstring Bow',
      slotType: 'Weapon 1',
      weaponStats: {
        physicalMin: 100,
        physicalMax: 200,
        attacksPerSecond: 1.3,
        critChance: 5,
        weaponType: 'Bow',
        twoHanded: true,
      },
      rawText: [
        'Physical Damage: 100-200',
        'Rune: Iron Rune',
        'Rune: Tempered Rune',
        'Rune: Soul Core of Citaqualotl',
        'Implicits: 0',
      ].join('\n'),
    });

    const res = evaluatePoe2UnbakedSocketedRunes(
      [
        { slot: 'Body Armour', item: chest },
        { slot: 'Weapon 1', item: bow },
      ],
      'poe2',
    );

    const db = new ModDB();
    applyResultToDb(db, res);

    // Local Iron Runes skipped -> ZERO Armour/ES/Evasion or Phys INC added!
    expect(db.sum('INC', 'Armour')).toBe(0);
    expect(db.sum('INC', 'PhysicalDamage')).toBe(0);
    // Global Body Rune (+60 Life) & Soul Core of Citaqualotl on weapon (40% inc Ele Damage with Attacks) applied!
    expect(db.sum('BASE', 'Life')).toBe(60);
    expect(db.sum('INC', 'ElementalDamage', ModFlag.Attack)).toBe(40);
    expect(res.details[0]?.skippedRunes.map((s) => s.reason)).toEqual([
      'local-armour-already-in-header',
      'local-armour-already-in-header',
    ]);
    expect(res.details[1]?.skippedRunes.map((s) => s.reason)).toEqual([
      'local-weapon-phys-already-in-header',
      'local-weapon-phys-already-in-header',
    ]);
  });

  it('evaluates weapon/sceptre Soul Cores (Azcapa, Topotante, Quipolatl, Ticaba) & Mahuxotl Soul Core effect scaling', () => {
    const sceptre = mkItem({
      id: 'scep-1',
      name: 'Rattling Sceptre',
      baseName: 'Rattling Sceptre',
      slotType: 'Weapon 2',
      rawText: 'Rune: Soul Core of Azcapa\nImplicits: 0',
    });
    const qstaff = mkItem({
      id: 'qs-1',
      name: 'Gothic Quarterstaff',
      baseName: 'Gothic Quarterstaff',
      slotType: 'Weapon 1',
      weaponStats: {
        physicalMin: 80,
        physicalMax: 160,
        attacksPerSecond: 1.4,
        critChance: 10,
        weaponType: 'Quarterstaff',
        twoHanded: true,
      },
      rawText: [
        'Rune: Soul Core of Topotante',
        'Rune: Soul Core of Quipolatl',
        'Rune: Soul Core of Ticaba',
        'Implicits: 0',
      ].join('\n'),
    });
    const shield = mkItem({
      id: 'mahu-1',
      name: "Mahuxotl's Machination",
      baseName: 'Omen Crest Shield',
      slotType: 'Weapon 2',
      armourStats: { armour: 300, energyShield: 120, blockChance: 25 },
      explicits: ['100% increased effect of Socketed Soul Cores'],
      rawText: [
        'Rune: Soul Core of Citaqualotl',
        'Rune: Soul Core of Tacati',
        'Implicits: 0',
      ].join('\n'),
    });
    const gloves = mkItem({
      id: 'gloves-puhuarte',
      name: 'Puhuarte Gloves',
      baseName: 'Vaal Mitts',
      slotType: 'Gloves',
      armourStats: { armour: 100 },
      rawText: 'Rune: Soul Core of Puhuarte\nImplicits: 0',
    });
    const helm = mkItem({
      id: 'helm-zalatl',
      name: 'Zalatl Helm',
      baseName: 'Iron Circlet',
      slotType: 'Helmet',
      armourStats: { energyShield: 100 },
      rawText: 'Rune: Soul Core of Zalatl\nImplicits: 0',
    });

    const res = evaluatePoe2UnbakedSocketedRunes(
      [
        { slot: 'Weapon 2', item: sceptre },
        { slot: 'Weapon 1', item: qstaff },
        { slot: 'Weapon 2', item: shield },
        { slot: 'Gloves', item: gloves },
        { slot: 'Helmet', item: helm },
      ],
      'poe2',
    );

    const db = new ModDB();
    applyResultToDb(db, res);

    expect(db.sum('BASE', 'Spirit')).toBe(15);
    expect(db.sum('BASE', 'FirePenetration', ModFlag.Attack)).toBe(25);
    expect(db.sum('BASE', 'ColdPenetration', ModFlag.Attack)).toBe(25);
    expect(db.sum('BASE', 'LightningPenetration', ModFlag.Attack)).toBe(25);
    // Quipolatl's local 5% increased Attack Speed is skipped here when the weapon header is present (prevents double-counting).
    expect(db.sum('INC', 'Speed', ModFlag.Attack)).toBe(0);
    expect(res.details[1]?.skippedRunes).toEqual([
      { name: 'Soul Core of Quipolatl', reason: 'local-weapon-phys-already-in-header' },
    ]);
    expect(db.sum('BASE', 'CritDamageBonusFlat')).toBe(5);
    // Mahuxotl 100% increased effect of Socketed Soul Cores -> 2x Citaqualotl (+12% all Ele Res) & 2x Tacati (+26% Chaos Res)
    expect(db.sum('BASE', 'FireResist')).toBe(12);
    expect(db.sum('BASE', 'ChaosResist')).toBe(26);
    // Slot-specific PoE 2 1.0 Soul Cores: Puhuarte on Gloves (+2% max Fire Res) & Zalatl on Helmet (5% inc max Mana)
    expect(db.sum('BASE', 'FireResistMax')).toBe(2);
    expect(db.sum('INC', 'Mana')).toBe(5);
  });

  it('returns empty for PoE 1 and supports item.runes array + custom Poe2RunesLookup overrides', () => {
    const itemWithRunesArr = mkItem({
      id: 'gloves-1',
      name: 'Custom Gloves',
      baseName: 'Vaal Mitts',
      slotType: 'Gloves',
      armourStats: { armour: 150 },
    }) as Item & { runes?: string[] };
    itemWithRunesArr.runes = ['Inspiration Rune', 'Stone Rune', 'Custom Event Rune'];

    const poe1Res = evaluatePoe2UnbakedSocketedRunes(
      [{ slot: 'Gloves', item: itemWithRunesArr }],
      'poe1',
    );
    expect(poe1Res.addedStatLines).toHaveLength(0);
    expect(poe1Res.addedMods).toHaveLength(0);

    const poe2Res = evaluatePoe2UnbakedSocketedRunes(
      [{ slot: 'Gloves', item: itemWithRunesArr }],
      'poe2',
      {
        runesLookup: {
          lookupRune(name) {
            if (name === 'Custom Event Rune') {
              return {
                name: 'Custom Event Rune',
                armour: { stats: ['+15 to all Attributes'] },
              };
            }
            return null;
          },
        },
      },
    );

    const db = new ModDB();
    applyResultToDb(db, poe2Res);
    expect(db.sum('INC', 'ManaRegen')).toBe(15);
    expect(db.sum('BASE', 'StunThreshold')).toBe(80);
    expect(db.sum('BASE', 'Str')).toBe(15);
    expect(db.sum('BASE', 'Dex')).toBe(15);
    expect(db.sum('BASE', 'Int')).toBe(15);
  });

  it('skips rune re-expansion when {enchant}{rune} is baked in implicits or explicits and filters out Rune: None', () => {
    // 1. Anvil Maul with baked {enchant}{rune}50% + two Greater Iron Runes
    const anvilMaul = mkItem({
      id: 'anvil-1',
      name: 'Rune Ram',
      baseName: 'Anvil Maul',
      slotType: 'Weapon 1',
      weaponStats: {
        physicalMin: 101,
        physicalMax: 136,
        attacksPerSecond: 1.05,
        critChance: 5,
        weaponType: 'Mace',
        twoHanded: true,
      },
      implicits: ['{enchant}{rune}50% increased Physical Damage'],
      explicits: ['110% increased Physical Damage'],
      rawText: [
        'Sockets: S S',
        'Rune: Greater Iron Rune',
        'Rune: Greater Iron Rune',
        'Implicits: 1',
        '{enchant}{rune}50% increased Physical Damage',
      ].join('\n'),
    });
    expect(hasBakedRuneImplicits(anvilMaul, 'Weapon 1')).toBe(true);
    const anvilRes = evaluatePoe2UnbakedSocketedRunes(
      [{ slot: 'Weapon 1', item: anvilMaul }],
      'poe2',
    );
    expect(anvilRes.addedStatLines).toHaveLength(0);
    expect(anvilRes.details[0]?.skippedEntireItemReason).toBe('already-baked-rune-implicits');

    // 2. Baked {rune} inside explicits (no rawText) must also prevent double-counting
    const explicitBaked = mkItem({
      id: 'exp-rune-1',
      name: 'Runed Helmet',
      baseName: 'Greathelm',
      slotType: 'Helmet',
      explicits: ['{enchant}{rune}+14% to Cold Resistance'],
    }) as Item & { runes?: string[] };
    explicitBaked.runes = ['Greater Glacial Rune', 'None'];
    expect(extractRawRuneNames(explicitBaked)).toEqual(['Greater Glacial Rune']);
    expect(hasBakedRuneImplicits(explicitBaked, 'Helmet')).toBe(true);
    const expRes = evaluatePoe2UnbakedSocketedRunes(
      [{ slot: 'Helmet', item: explicitBaked }],
      'poe2',
    );
    expect(expRes.addedStatLines).toHaveLength(0);

    // 3. Empty `Rune: None` slots must be stripped by extractRawRuneNames
    const emptySockets = mkItem({
      id: 'empty-runes',
      name: 'Razor Quarterstaff',
      baseName: 'Razor Quarterstaff',
      slotType: 'Weapon 1',
      rawText: ['Sockets: S S S S', 'Rune: None', 'Rune: None', 'Rune: None', 'Rune: None'].join('\n'),
    });
    expect(extractRawRuneNames(emptySockets)).toEqual([]);
  });

  it("scales Darkness Enthroned (Belt as Gloves/Helmet + Socketed Augment Items effect), Runeseeker's Call (Runic Fork + 200% Rune effect), and preserves Bringer of Rain", () => {
    const datasetRunes: import('@webpob/core').Poe2RunesDataset = {
      game: 'poe2',
      runes: {
        "Fenumus' Rune of Spinning": {
          gloves: { type: 'Rune', localMod: false, isLocalBaked: false, lines: ['8% increased Cast Speed'] },
        },
        "Atziri's Soul Core of Alacrity": {
          gloves: {
            type: 'SoulCore',
            localMod: false,
            isLocalBaked: false,
            lines: ['1% increased Skill Speed for each Corrupted Item Equipped'],
          },
        },
        "Saqawal's Rune of the Sky": {
          wand: {
            type: 'Rune',
            localMod: false,
            isLocalBaked: false,
            lines: ['Gain 5% of Damage as Extra Damage of all Elements'],
          },
        },
        'Legacy of Lifesprig': {
          wand: { type: 'Rune', localMod: false, isLocalBaked: false, lines: ['+2 to Level of all Spell Skills'] },
        },
        'Perfect Glacial Rune': {
          wand: {
            type: 'Rune',
            localMod: false,
            isLocalBaked: false,
            lines: ['Gain 12% of Damage as Extra Cold Damage'],
          },
        },
        'Perfect Iron Rune': {
          'body armour': {
            type: 'Rune',
            localMod: false,
            isLocalBaked: false,
            lines: ['+45 to maximum Life'],
          },
          helmet: {
            type: 'Rune',
            localMod: false,
            isLocalBaked: false,
            lines: ['+20 to maximum Life'],
          },
        },
      },
    };

    // 1. Darkness Enthroned (Belt impersonating Gloves with 100% increased effect of Socketed Augment Items -> 2x)
    const darknessGloves = mkItem({
      id: 'darkness-gloves',
      name: 'Darkness Enthroned',
      baseName: 'Fine Belt',
      slotType: 'Belt',
      explicits: [
        '100% increased effect of Socketed Augment Items',
        'This item gains bonuses from Socketed Items as though it was Gloves',
      ],
      rawText: [
        'Sockets: S S',
        "Rune: Fenumus' Rune of Spinning",
        "Rune: Atziri's Soul Core of Alacrity",
      ].join('\n'),
    });
    const dgRes = evaluatePoe2UnbakedSocketedRunes(
      [{ slot: 'Belt', item: darknessGloves }],
      'poe2',
      { datasetRunes },
    );
    expect(dgRes.addedStatLines[0]?.lines).toEqual([
      '16% increased Cast Speed',
      '2% increased Skill Speed for each Corrupted Item Equipped',
    ]);

    // 2. Runeseeker's Call (Runemastered Runic Fork = Wand base, 200% increased effect of Socketed Runes -> 3x)
    const runeseeker = mkItem({
      id: 'runeseeker',
      name: "Runeseeker's Call",
      baseName: 'Runemastered Runic Fork',
      slotType: 'Weapon 1',
      explicits: ['Only Runes can be Socketed in this item', '200% increased effect of Socketed Runes'],
      rawText: [
        'Sockets: S S S',
        'Rune: Legacy of Lifesprig',
        'Rune: Perfect Glacial Rune',
        "Rune: Saqawal's Rune of the Sky",
      ].join('\n'),
    });
    expect(classifyPoe2RuneSlotCategory('Weapon 1', runeseeker)).toBe('caster');
    const rsRes = evaluatePoe2UnbakedSocketedRunes(
      [{ slot: 'Weapon 1', item: runeseeker }],
      'poe2',
      { datasetRunes },
    );
    expect(rsRes.addedStatLines[0]?.lines).toEqual([
      '+6 to Level of all Spell Skills',
      'Gain 36% of Damage as Extra Cold Damage',
      'Gain 15% of Damage as Extra Damage of all Elements',
    ]);

    // 3. The Bringer of Rain (Helmet impersonating Body Armour) preserved cleanly
    const bringer = mkItem({
      id: 'bringer',
      name: 'The Bringer of Rain',
      baseName: 'Decorated Helm',
      slotType: 'Helmet',
      explicits: ['This item gains bonuses from Socketed Items as though it was a Body Armour'],
      rawText: ['Sockets: S', 'Rune: Perfect Iron Rune'].join('\n'),
    });
    const brRes = evaluatePoe2UnbakedSocketedRunes(
      [{ slot: 'Helmet', item: bringer }],
      'poe2',
      { datasetRunes },
    );
    expect(brRes.addedStatLines[0]?.lines).toEqual(['+45 to maximum Life']);
  });

  it('unlocks Idol Bonded modifiers on unbaked items carrying "Idols socketed in this item gain the benefits of their Bonded modifiers" without unlocking non-Idol Runes', () => {
    const datasetRunes: import('@webpob/core').Poe2RunesDataset = {
      schemaVersion: 1,
      game: 'poe2',
      runes: {
        'Idol of Ralakesh': {
          'body armour': {
            type: 'Idol',
            localMod: false,
            isLocalBaked: false,
            lines: ['8% increased Reservation Efficiency of Minion Skills'],
            bonded: ['Minions Revive 8% faster'],
          },
        },
        'Rune of the Blossom': {
          'body armour': {
            type: 'Rune',
            localMod: false,
            isLocalBaked: false,
            lines: ['+50 to Spirit'],
            bonded: ['5% increased Spirit Reservation Efficiency'],
          },
        },
      },
    };
    const body = mkItem({
      id: 'brass-dome-bonded',
      name: 'The Brass Dome',
      baseName: 'Champion Cuirass',
      slotType: 'Body Armour',
      explicits: ['Idols socketed in this item gain the benefits of their Bonded modifiers'],
      rawText: [
        'Sockets: S S',
        'Rune: Idol of Ralakesh',
        'Rune: Rune of the Blossom',
      ].join('\n'),
    });

    const res = evaluatePoe2UnbakedSocketedRunes(
      [{ slot: 'Body Armour', item: body }],
      'poe2',
      { datasetRunes, allowBonded: false },
    );
    const lines = res.addedStatLines[0]?.lines ?? [];
    expect(lines).toContain('8% increased Reservation Efficiency of Minion Skills');
    expect(lines).toContain('Minions Revive 8% faster');
    expect(lines).toContain('+50 to Spirit');
    expect(lines).not.toContain('5% increased Spirit Reservation Efficiency');
  });

  it('evaluates PoE 1 Runegraft of the Fortress ("40% increased Defences") and Runegraft of the Sinistral ("10% more Attack speed with Offhand")', () => {
    const tree: PassiveTreeData = {
      game: 'poe1',
      version: '3_30',
      classStartNodeIds: { Marauder: 1 },
      nodes: {
        1: mkNode(1, 'Marauder', 'start', 0, 0),
        25011: mkNode(25011, 'Mastery 1', 'mastery', 100, 0, []),
        25012: mkNode(25012, 'Mastery 2', 'mastery', 200, 0, []),
      },
    };
    const build = mkBuild({
      game: 'poe1',
      tree: {
        title: 'Runegraft Test',
        treeVersion: '3_30',
        allocatedNodeIds: [1, 25011, 25012],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        masteryEffects: {},
        socketedJewels: {},
        nodeOverrides: {
          25011: {
            name: 'Runegraft of the Sinistral',
            stats: ['10% more Attack speed with Offhand', 'Limited to 1 Runegraft of the Sinistral'],
          },
          25012: {
            name: 'Runegraft of the Fortress',
            stats: ['10% reduced Attributes', '40% increased Defences', 'Limited to 1 Runegraft of the Fortress'],
          },
        },
      },
    });
    const res = evaluateTattoosAndRunegrafts(
      build,
      tree,
      new Set([1, 25011, 25012]),
      { skipNativelyParsedRunegraftStats: false },
    );

    expect(res.addedMods).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Speed', type: 'MORE', value: 10, flags: ModFlag.Attack }),
        expect.objectContaining({ name: 'Armour', type: 'INC', value: 40 }),
        expect.objectContaining({ name: 'Evasion', type: 'INC', value: 40 }),
        expect.objectContaining({ name: 'EnergyShield', type: 'INC', value: 40 }),
      ]),
    );
  });

  it('evaluates PoE 2 Carved Majesty (+3 to Spirit per Idol socketed in your Equipment) on baked rune items', () => {
    const body = mkItem({
      id: 'body-temporalis',
      name: 'Temporalis',
      baseName: 'Silk Robe',
      rarity: 'UNIQUE',
      implicits: [
        '{enchant}{rune}+3 to Spirit per Idol socketed in your Equipment',
        '{enchant}{rune}Idols socketed in this item gain the benefits of their Bonded modifiers',
      ],
      rawText: [
        'Rarity: UNIQUE',
        'Temporalis',
        'Silk Robe',
        'Rune: Carved Majesty',
        'Rune: Fox Idol',
        'Rune: Rabbit Idol',
      ].join('\n'),
    });
    const focus = mkItem({
      id: 'w2-focus',
      name: 'Storm Focus',
      baseName: 'Vortex Focus',
      rarity: 'RARE',
      rawText: ['Rarity: RARE', 'Storm Focus', 'Vortex Focus', 'Rune: Owl Idol', 'Rune: Owl Idol'].join('\n'),
    });
    const helm = mkItem({
      id: 'helm-1',
      name: 'Oracle Crown',
      baseName: 'Tiara',
      rarity: 'RARE',
      rawText: ['Rarity: RARE', 'Oracle Crown', 'Tiara', 'Rune: Idol of Eeshta'].join('\n'),
    });

    const res = evaluatePoe2UnbakedSocketedRunes(
      [
        { slot: 'Body Armour', item: body },
        { slot: 'Weapon 2', item: focus },
        { slot: 'Helmet', item: helm },
      ],
      'poe2',
    );

    // 6 Idols total (Carved Majesty + Fox Idol + Rabbit Idol + 2x Owl Idol + Idol of Eeshta) * 3 = +18 Spirit
    expect(res.addedMods).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Spirit', type: 'BASE', value: 18 }),
      ]),
    );
  });

  it('evaluates named Journey Tattoos (Journey Tattoo of the Soul / Mind) per allocated copy', () => {
    const tree: PassiveTreeData = {
      game: 'poe1',
      version: '3_28',
      nodes: {
        1: mkNode(1, 'Int 1', 'small', 0, 0, ['+10 to Intelligence']),
        2: mkNode(2, 'Int 2', 'small', 100, 0, ['+10 to Intelligence']),
        3: mkNode(3, 'Int 3', 'small', 200, 0, ['+10 to Intelligence']),
      },
      groups: {},
      classStartNodeIds: {},
      bounds: { minX: -1000, maxX: 1000, minY: -1000, maxY: 1000 },
    };
    const build = {
      id: 'b-journey',
      name: 'Journey Test',
      game: 'poe1',
      level: 100,
      activeWeaponSet: 1,
      tree: {
        title: 'Default',
        treeVersion: '3_28',
        allocatedNodeIds: [1, 2, 3],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        masteryEffects: {},
        nodeOverrides: {
          1: {
            name: 'Journey Tattoo of the Soul',
            stats: ['+40 to maximum Energy Shield per Allocated Journey Tattoo of the Soul'],
          },
          2: {
            name: 'Journey Tattoo of the Soul',
            stats: ['+40 to maximum Energy Shield per Allocated Journey Tattoo of the Soul'],
          },
          3: {
            name: 'Journey Tattoo of the Soul',
            stats: ['+40 to maximum Energy Shield per Allocated Journey Tattoo of the Soul'],
          },
        },
      },
      items: {},
      equipped: {},
      skills: [],
      config: {},
    } as unknown as Build;

    const res = evaluateTattoosAndRunegrafts(build, tree, new Set([1, 2, 3]));
    const esLines = res.addedStatLines.flatMap((e) => e.lines);
    // 3 allocated copies -> each grants +40 * 3 = +120 to maximum Energy Shield (+360 total)
    expect(esLines).toEqual([
      '+120 to maximum Energy Shield',
      '+120 to maximum Energy Shield',
      '+120 to maximum Energy Shield',
    ]);
  });

  it('emits Unexciting flag for Runegraft of Stability, OffHandAttack-scoped speed for Sinistral, and Chain/Fork for Refraction', () => {
    const tree: PassiveTreeData = {
      game: 'poe1',
      version: '3_30',
      nodes: {
        1: mkNode(1, 'Mastery 1', 'mastery', 0, 0, []),
        2: mkNode(2, 'Mastery 2', 'mastery', 100, 0, []),
        3: mkNode(3, 'Mastery 3', 'mastery', 200, 0, []),
      },
      groups: {},
      classStartNodeIds: {},
      bounds: { minX: -1000, maxX: 1000, minY: -1000, maxY: 1000 },
    };
    const build = {
      id: 'b-runegrafts',
      name: 'Runegrafts Test',
      game: 'poe1',
      level: 95,
      activeWeaponSet: 1,
      tree: {
        title: 'Default',
        treeVersion: '3_30',
        allocatedNodeIds: [1, 2, 3],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        masteryEffects: {},
        nodeOverrides: {
          1: {
            name: 'Runegraft of Stability',
            stats: ['Your Lucky or Unlucky effects are instead Unexciting'],
          },
          2: {
            name: 'Runegraft of the Sinistral',
            stats: ['10% more Attack speed with Offhand'],
          },
          3: {
            name: 'Runegraft of Refraction',
            stats: ['Skills Chain +1 times', 'Projectiles Fork'],
          },
        },
      },
      items: {},
      equipped: {},
      skills: [],
      config: {},
    } as unknown as Build;

    const res = evaluateTattoosAndRunegrafts(build, tree, new Set([1, 2, 3]), {
      skipNativelyParsedRunegraftStats: false,
    });
    expect(res.addedMods).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Unexciting', type: 'FLAG', value: true }),
        expect.objectContaining({
          name: 'Speed',
          type: 'MORE',
          value: 10,
          flags: ModFlag.Attack,
          tags: [{ type: 'Condition', var: 'OffHandAttack' }],
        }),
        expect.objectContaining({ name: 'ChainCountMax', type: 'BASE', value: 1 }),
        expect.objectContaining({ name: 'ForkCountMax', type: 'BASE', value: 1 }),
      ]),
    );
  });
});

import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, Item } from '@webpob/core';
import { formatItemToPobText } from '@webpob/codec';
import {
  createEmptyBuild,
  getBaseItemStats,
  getGemById,
  registerBaseItems,
  registerGemsData,
  type CompactBaseItemsPayload,
  type CompactGemsPayload,
} from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { ModDB } from '../modDb.js';
import { parseModLine } from '../modParser.js';
import { resolveActiveSkillPartAndStats } from '../multiPartAndMetaRuntime.js';
import { calcPoe2FreezeRate, estimatePoe2EnergySource } from './poe2MetaTriggers.js';

const poe2GemsPayload = JSON.parse(
  readFileSync(new URL('../../../../apps/web/public/data/poe2-gems.json', import.meta.url), 'utf8'),
) as CompactGemsPayload;
const poe2BasesPayload = JSON.parse(
  readFileSync(new URL('../../../../apps/web/public/data/poe2-bases.json', import.meta.url), 'utf8'),
) as CompactBaseItemsPayload;

beforeAll(() => {
  registerGemsData('poe2', poe2GemsPayload);
  registerBaseItems(poe2BasesPayload);
});

function makePoe2Build(gemIds: string[], opts: { level?: number; customMods?: string } = {}): Build {
  const b = createEmptyBuild('poe2');
  b.level = opts.level ?? 90;
  b.tree.treeVersion = '1_0';
  b.tree.allocatedNodeIds = [];
  b.tree.weaponSet1NodeIds = [];
  b.tree.weaponSet2NodeIds = [];
  b.items = {};
  b.equipped = {};
  b.skills = [
    {
      id: 'main',
      label: 'Main',
      enabled: true,
      gems: gemIds.map((gemId, idx) => ({
        instanceId: `g-${idx}`,
        gemId,
        level: idx === 0 ? 20 : 1,
        quality: 0,
        enabled: true,
      })),
    },
  ];
  b.mainSkillGroupId = 'main';
  b.config = {
    ...b.config,
    enemyIsBoss: 'None',
    enemyArmour: 0,
    enemyEvasion: 0,
    enemyFireResist: 0,
    enemyColdResist: 0,
    enemyLightningResist: 0,
    enemyChaosResist: 0,
    enemyShocked: false,
    shockValue: 0,
    customMods: opts.customMods ?? '',
    rawInputs: {},
  };
  return b;
}

function makeBow(): Item {
  return {
    id: 'bow',
    name: 'Synthetic Bow',
    baseName: 'Synthetic Bow',
    rarity: 'NORMAL',
    slotType: 'Weapon 1',
    quality: 0,
    implicits: [],
    explicits: [],
    weaponStats: {
      weaponType: 'Bow',
      twoHanded: true,
      physicalMin: 100,
      physicalMax: 100,
      attacksPerSecond: 1.2,
      critChance: 5,
    },
  };
}

describe('PoE 2 v0.26.0 accuracy & skill-compiler regressions', () => {
  it('zeros direct hit damage on fakeHit skills (Incinerate, Gas Arrow) while preserving ailments', () => {
    const inc = makePoe2Build(['poe2_incinerate']);
    const incOut = calculateBuild(inc).offence;
    expect(incOut.averageHit).toBe(0);
    expect(incOut.hitDps).toBe(0);
    // Upstream PoB2 v0.26.0 CalcOffence.lua:6828: showAverage + fakeHit keeps CombinedDPS at 0 while IgniteDPS > 0
    expect(incOut.totalDps).toBe(0);
    expect(incOut.igniteDps).toBeGreaterThan(0);

    const gas = makePoe2Build(['poe2_gasarrow'], {
      customMods: '100% chance to Poison on Hit',
    });
    gas.skills[0]!.gems[0]!.statSetIndex = 2; // Gas Cloud statSet has fakeHit = true
    gas.items.bow = makeBow();
    gas.equipped['Weapon 1'] = 'bow';
    const gasOut = calculateBuild(gas).offence;
    expect(gasOut.averageHit).toBe(0);
    expect(gasOut.hitDps).toBe(0);
    expect(gasOut.poisonDps).toBeGreaterThan(0);
  });

  it('applies PoE 2 v0.26.0 Oracle Inevitable Critical Hits -50% crit damage per reroll', () => {
    const base = makePoe2Build(['poe2_spark'], {
      customMods: '+41% to Critical Hit Chance\n+100% to Critical Damage Bonus',
    });
    const normal = calculateBuild(base).offence;
    expect(normal.critChance).toBeCloseTo(50, 1);

    const withInevitable = makePoe2Build(['poe2_spark'], {
      customMods: '+41% to Critical Hit Chance\n+100% to Critical Damage Bonus',
    });
    withInevitable.config.importedPartyMods = [
      {
        name: 'InevitableCriticalHits',
        type: 'FLAG',
        value: true,
        flags: 0,
        keywordFlags: 0,
        source: 'Ascendancy: Forced Outcome',
      },
    ];
    const inev = calculateBuild(withInevitable).offence;
    expect(inev.critChance).toBe(100);
    // PoB2 v0.26.0 Data/Misc.lua:521: -50% per reroll => 1*p + 0.5*q*p = 0.625 at p=0.5,
    // rounded less-bonus = -37% -> 0.63x of +200% crit bonus => 100 + 126 = 226% (old -30% gave 246%).
    expect(inev.critMultiplier).toBe(226);
  });

  it('propagates AncestrallyBoosted to Condition:Empowered for Rakiata Flow elemental inversion', () => {
    const baseBuild = makePoe2Build(['poe2_fallingthunder', 'poe2_rakiatasflowsupport'], {
      customMods: "Your Hits can't be Evaded\nNever deal Critical Hits",
    });
    baseBuild.config.enemyLightningResist = 50;
    baseBuild.items.w = {
      id: 'w',
      name: 'Synthetic Quarterstaff',
      baseName: 'Synthetic Quarterstaff',
      rarity: 'NORMAL',
      slotType: 'Weapon 1',
      quality: 0,
      implicits: [],
      explicits: [],
      weaponStats: {
        weaponType: 'Quarterstaff',
        twoHanded: true,
        physicalMin: 100,
        physicalMax: 100,
        attacksPerSecond: 1.4,
        critChance: 0,
      },
    };
    baseBuild.equipped['Weapon 1'] = 'w';
    const normal = calculateBuild(baseBuild).offence.damageByType.Lightning.average;
    baseBuild.config.rawInputs = { conditionAncestrallyBoosted: true };
    const empowered = calculateBuild(baseBuild).offence.damageByType.Lightning.average;
    // Normal: 50% resist (0.5x); Empowered + Rakiata's Flow: inverted -50% resist (1.5x) => 3.0x ratio
    expect(normal).toBeGreaterThan(0);
    expect(empowered / normal).toBeCloseTo(3, 1);
  });

  it('caps PoE 2 item-granted base skill level by character level before adding global +Skill Level', () => {
    const b = makePoe2Build(['poe2_galvanicfield'], {
      level: 54,
      customMods: '+1 to Level of all Spell Skills\n+5 to Level of all Lightning Spell Skills',
    });
    b.skills[0]!.source = 'Item:wand:Galvanic Wand';
    b.skills[0]!.gems[0]!.fromItem = true;
    b.skills[0]!.gems[0]!.level = 19;
    b.items.wand = {
      id: 'wand',
      name: 'Galvanic Wand',
      baseName: 'Galvanic Wand',
      rarity: 'RARE',
      slotType: 'Weapon 1',
      quality: 0,
      implicits: ['Grants Skill: Level 19 Galvanic Field'],
      explicits: [],
    };
    b.equipped['Weapon 1'] = 'wand';
    // Lv.54 character caps granted Lv.19 (req 84) -> Lv.13 (req 52), then +6 Spell/Lightning = Lv.19
    expect(calculateBuild(b).offence.mainSkillLevel).toBe(19);

    // At Lv.90, Lv.19 is usable so +6 reaches Lv.25
    b.level = 90;
    expect(calculateBuild(b).offence.mainSkillLevel).toBe(25);
  });

  it('parses Temporalis flat cooldown reduction only in PoE 2 and enforces the 0.1s floor', () => {
    const line = 'Skills have -2.03 seconds to Cooldown';
    expect(parseModLine(line, 'Temporalis', { game: 'poe2' })).toEqual([
      expect.objectContaining({ name: 'CooldownRecoveryFromTemporalis', type: 'BASE', value: -2.03 }),
    ]);
    expect(
      parseModLine(line, 'Temporalis', { game: 'poe1' }).some((m) => m.name === 'CooldownRecoveryFromTemporalis'),
    ).toBe(false);

    const b = makePoe2Build(['poe2_uniquebreachlightningbolt'], {
      customMods: 'Skills have -2.03 seconds to Cooldown\n+100% to Critical Hit Chance',
    });
    const out = calculateBuild(b).offence;
    // Choir of the Storm (0.5s base cd) - 2.03s -> floored at 0.1s -> 10.0 triggers/sec
    expect(out.speed).toBeCloseTo(10, 1);
  });

  it('keeps single-hand and two-hand Mace Strike at 1.0x base ASM (not DW 1.3x) and preserves Sword Slash Lv.1 100% base multiplier', () => {
    const oneHand = getGemById('poe2', 'Melee1HMacePlayer');
    const twoHand = getGemById('poe2', 'Melee2HMacePlayer');
    expect(oneHand?.id).toBe('poe2_playerdefault1hmace');
    expect(twoHand?.id).toBe('poe2_playerdefault1hmace');
    expect(oneHand?.attackSpeedMultiplier ?? 1).toBeCloseTo(1.0, 2);

    const slash = getGemById('poe2', 'poe2_swordslash')!;
    const lv1 = resolveActiveSkillPartAndStats(
      slash,
      { instanceId: 's1', gemId: slash.id, level: 1, quality: 0, enabled: true },
      { id: 'g', label: '', enabled: true, gems: [] },
      1,
    );
    expect(lv1.attackDamageMultiplierPct).toBe(100);
  });

  it('emits Sockets: S slots when exporting PoE 2 items carrying runes without explicit sockets', () => {
    const item: Item = {
      id: 'helm',
      name: 'Rune Helm',
      baseName: 'Kamasan Tiara',
      rarity: 'RARE',
      slotType: 'Helmet',
      quality: 20,
      runes: ['Greater Iron Rune', 'Greater Iron Rune'],
      implicits: [],
      explicits: ['+50 to maximum Life'],
    };
    const text = formatItemToPobText(item, 'poe2');
    expect(text).toContain('Sockets: S S');
    expect(text).toContain('Rune: Greater Iron Rune');
  });

  it('does not convert pre-CI maximum Life to Energy Shield under PoE 2 Chaos Inoculation', () => {
    const base = makePoe2Build(['poe2_spark'], {
      customMods: '+500 to maximum Energy Shield\n100% increased Energy Shield\nChaos Inoculation',
    });
    const withConv = makePoe2Build(['poe2_spark'], {
      customMods:
        '+500 to maximum Energy Shield\n100% increased Energy Shield\nChaos Inoculation\n5% of Maximum Life Converted to Energy Shield',
    });
    const baseDef = calculateBuild(base).defence;
    const convDef = calculateBuild(withConv).defence;
    expect(convDef.life).toBe(1);
    expect(convDef.energyShield).toBe(baseDef.energyShield);
  });

  it('keeps Rolling Slam default statSet[1] at 100% base multiplier while preserving First Slam on statSet[2]', () => {
    const slam = getGemById('poe2', 'poe2_rollingslam')!;
    const part1 = resolveActiveSkillPartAndStats(
      slam,
      { instanceId: 'rs1', gemId: slam.id, level: 10, quality: 0, enabled: true },
      { id: 'g', label: '', enabled: true, gems: [] },
      10,
    );
    const part2 = resolveActiveSkillPartAndStats(
      slam,
      { instanceId: 'rs2', gemId: slam.id, level: 10, quality: 0, enabled: true, statSetIndex: 2 },
      { id: 'g', label: '', enabled: true, gems: [] },
      10,
    );
    expect(part1.partIndex).toBe(1);
    expect(part1.attackDamageMultiplierPct).toBe(100);
    expect(part2.partIndex).toBe(2);
    expect(part2.attackDamageMultiplierPct).toBe(148);
  });

  it('preserves Trap Throwing Speed instead of capping by cooldown on PoE 2 showAverage traps (Cluster Trap)', () => {
    const b = makePoe2Build(['poe2_clustertrap'], {
      customMods: '50% increased Trap Throwing Speed',
    });
    b.items = {
      w1: {
        id: 'w1',
        name: 'Test Trap',
        baseName: 'Amphora Trap',
        rarity: 'NORMAL',
        slotType: 'Weapon 1',
        quality: 0,
        implicits: [],
        explicits: [],
      },
    };
    b.equipped = { 'Weapon 1': 'w1' };
    const out = calculateBuild(b).offence;
    expect(out.showAverage).toBe(true);
    // 8s cooldown would cap to 0.125/s; PoB2 keeps Trap Throwing Speed (~2.50/s)
    expect(out.speed).toBeGreaterThan(2.0);
  });

  it('retains rolled level 20 on zero-level-requirement item-granted skills (Shankgonne Black Powder Blitz at Lv.60)', () => {
    const b = makePoe2Build(['poe2_blackpowderblitzreservation'], { level: 60 });
    b.skills[0]!.source = 'Item:boots:Shankgonne';
    b.skills[0]!.gems[0]!.fromItem = true;
    b.items = {
      boots: {
        id: 'boots',
        name: 'Shankgonne',
        baseName: 'Covered Sabatons',
        rarity: 'UNIQUE',
        slotType: 'Boots',
        quality: 0,
        implicits: ['Grants Skill: Level 20 Black Powder Blitz'],
        explicits: [],
      },
    };
    b.equipped = { Boots: 'boots' };
    const out = calculateBuild(b).offence;
    expect(out.mainSkillLevel).toBe(20);
  });

  it('populates Heavy Armour strength requirements from poe2-bases.json when armour items omit explicit Str headers', () => {
    const b = makePoe2Build(['poe2_spark'], {
      customMods: 'Gain Armour equal to 150% of total Strength Requirements of Equipped Boots, Gloves and Helmet',
    });
    const noArmour = calculateBuild(b).defence.armour;
    b.items = {
      helm: {
        id: 'helm', name: 'Imperial Greathelm', baseName: 'Imperial Greathelm', rarity: 'RARE',
        slotType: 'Helmet', quality: 0, implicits: [], explicits: [],
      },
      gloves: {
        id: 'gloves', name: 'Grand Manchettes', baseName: 'Grand Manchettes', rarity: 'RARE',
        slotType: 'Gloves', quality: 0, implicits: [], explicits: [],
      },
      boots: {
        id: 'boots', name: 'Tasalian Greaves', baseName: 'Tasalian Greaves', rarity: 'RARE',
        slotType: 'Boots', quality: 0, implicits: [], explicits: [],
      },
    };
    b.equipped = { Helmet: 'helm', Gloves: 'gloves', Boots: 'boots' };
    const withoutHeavy = makePoe2Build(['poe2_spark']);
    withoutHeavy.items = b.items;
    withoutHeavy.equipped = b.equipped;
    const baseGearArmour = calculateBuild(withoutHeavy).defence.armour;
    const withHeavyArmour = calculateBuild(b).defence.armour;
    // Imperial Greathelm (115 Str -> 173) + Grand Manchettes (32 Str -> 48) + Tasalian Greaves (108 Str -> 162) = +383 Armour
    expect(noArmour).toBe(0);
    expect(withHeavyArmour - baseGearArmour).toBe(383);
  });

  it('does not auto-enable HitWithMeleeAttackRecently in PoE 2 unless explicitly configured', () => {
    const b = makePoe2Build(['poe2_rollingslam'], {
      customMods: '+1000 to Armour\n25% increased Armour if you have Hit an Enemy with a Melee Attack Recently',
    });
    b.items.mace = {
      id: 'mace', name: 'Test Mace', baseName: 'Spiked Club', rarity: 'NORMAL',
      slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
    };
    b.equipped['Weapon 1'] = 'mace';
    const defaultOff = calculateBuild(b).defence.armour;
    expect(defaultOff).toBe(1000);

    b.config.rawInputs = { conditionHitMeleeRecently: true };
    const explicitOn = calculateBuild(b).defence.armour;
    expect(explicitOn).toBe(1250);
  });

  it('gates PoE 2 Savage Fury frenzy buff (MORE Damage + Onslaught) behind enableGlobal2 while keeping 30 Spirit reservation', () => {
    const base = makePoe2Build(['poe2_wolfshred'], {
      customMods: "Your Hits can't be Evaded\nNever deal Critical Hits",
    });
    base.items.talisman = {
      id: 'talisman', name: 'Test Talisman', baseName: 'Changeling Talisman', rarity: 'NORMAL',
      slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
    };
    base.equipped['Weapon 1'] = 'talisman';
    const baseline = calculateBuild(base);

    const withPassiveFury = structuredClone(base);
    withPassiveFury.skills.push({
      id: 'sf', label: 'Savage Fury', enabled: true,
      gems: [{ instanceId: 'sf1', gemId: 'poe2_savagefury', level: 20, quality: 0, enabled: true }],
    });
    const passiveOut = calculateBuild(withPassiveFury);
    expect(passiveOut.defence.spiritReserved).toBe(30);
    expect(passiveOut.offence.averageHit).toBeCloseTo(baseline.offence.averageHit, 1);
    expect(passiveOut.offence.speed).toBeCloseTo(baseline.offence.speed, 2);

    const withActiveFury = structuredClone(withPassiveFury);
    withActiveFury.skills[1]!.gems[0]!.enableGlobal2 = true;
    const activeOut = calculateBuild(withActiveFury);
    expect(activeOut.defence.spiritReserved).toBe(30);
    expect(activeOut.offence.averageHit / baseline.offence.averageHit).toBeCloseTo(1.29, 2);
    expect(activeOut.offence.speed).toBeGreaterThan(baseline.offence.speed * 1.15);
  });

  it('uses equipped Trap weapon attack speed on PoE 2 Attack Traps and reserves 30 Spirit for Scrap Collector', () => {
    const amphoraWeapon = getBaseItemStats('Amphora Trap', 0, 'poe2')?.weapon;
    expect(amphoraWeapon?.attacksPerSecond).toBeCloseTo(1.75, 2);

    const b = makePoe2Build(['poe2_clustertrap'], {
      customMods: '52% increased Attack Speed',
    });
    b.items.w1 = {
      id: 'w1', name: 'Test Trap', baseName: 'Amphora Trap', rarity: 'NORMAL',
      slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
      weaponStats: amphoraWeapon,
    };
    b.equipped['Weapon 1'] = 'w1';
    b.skills.push({
      id: 'sc', label: 'Scrap Collector', enabled: true,
      gems: [{ instanceId: 'sc1', gemId: 'poe2_scrapcollector', level: 20, quality: 0, enabled: true }],
    });
    const out = calculateBuild(b);
    // Amphora Trap 1.75 base APS * 1.52 = 2.66 (not PoE 1 0.6s hardcoded 2.53).
    expect(out.offence.speed).toBeCloseTo(2.66, 2);
    expect(out.defence.spiritReserved).toBe(30);

    // Varying weapon APS scales Attack Trap cadence proportionally (2.0 * 1.52 = 3.04).
    b.items.w1.weaponStats = {
      weaponType: 'Trap',
      twoHanded: true,
      physicalMin: 100,
      physicalMax: 200,
      attacksPerSecond: 2.0,
      critChance: 10,
    };
    expect(calculateBuild(b).offence.speed).toBeCloseTo(3.04, 2);
  });

  it('parses Blood Price presence enemy life reservation and scales PoE 2 CombinedDPS by 100/(100-N)', () => {
    const mods = parseModLine('Enemies in your Presence have at least 10% of Life Reserved', 'Item: Blood Price', { game: 'poe2' });
    expect(mods).toContainEqual(expect.objectContaining({
      name: 'EnemyLifeReservationPercent',
      type: 'BASE',
      value: 10,
    }));
    const base = makePoe2Build(['poe2_spark'], { customMods: 'Never deal Critical Hits' });
    const withBloodPrice = makePoe2Build(['poe2_spark'], {
      customMods: 'Never deal Critical Hits\nEnemies in your Presence have at least 10% of Life Reserved',
    });
    const baseDps = calculateBuild(base).offence.totalDps;
    const bpDps = calculateBuild(withBloodPrice).offence.totalDps;
    expect(bpDps / baseDps).toBeCloseTo(100 / 90, 3);
  });

  it('does not leak tagged Condition:AncestrallyBoosted from Ancestral Crescendo onto Ice Strike Normal Strikes (only Final Strike empowers Rakiata Flow)', () => {
    const staff = getBaseItemStats('Lunar Quarterstaff', 0, 'poe2')?.weapon;
    expect(staff).toBeDefined();

    const makeIceStrike = (skillPart: number, withRakiata: boolean) => {
      const gems = withRakiata
        ? ['poe2_icestrike', 'poe2_ancestralcrescendosupport', 'poe2_rakiatasflowsupport']
        : ['poe2_icestrike', 'poe2_ancestralcrescendosupport'];
      const b = makePoe2Build(gems, {
        customMods: "Your Hits can't be Evaded\nNever deal Critical Hits",
      });
      b.config.enemyColdResist = 50;
      b.skills[0]!.gems[0]!.skillPart = skillPart;
      b.items.w1 = {
        id: 'w1', name: 'Test Staff', baseName: 'Lunar Quarterstaff', rarity: 'NORMAL',
        slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [], weaponStats: staff,
      };
      b.equipped['Weapon 1'] = 'w1';
      return calculateBuild(b);
    };

    // Part 1 (Normal Strikes): FinalStrike is false -> Rakiata's Flow must NOT invert 50% Cold Resist.
    const normalBase = makeIceStrike(1, false).offence.damageByType.Cold.average;
    const normalRakiata = makeIceStrike(1, true).offence.damageByType.Cold.average;
    expect(normalRakiata / normalBase).toBeCloseTo(1.0, 3);

    // Part 2 (Third Strike / FinalStrike): FinalStrike -> AncestrallyBoosted -> Empowered -> 50% -> -50% (3.0x Cold).
    const finalBase = makeIceStrike(2, false).offence.damageByType.Cold.average;
    const finalRakiata = makeIceStrike(2, true).offence.damageByType.Cold.average;
    expect(finalRakiata / finalBase).toBeCloseTo(3.0, 2);
  });

  it('scales Cast on Elemental Ailment trigger rate using PoE 2 EnemyAilmentThreshold and Boss PoiseThreshold (None > Boss > Pinnacle)', () => {
    const makeCoEABuild = (enemyIsBoss: 'None' | 'Guardian' | 'Pinnacle', rawBoss?: string) => {
      const b = makePoe2Build(['poe2_castonelementalailment', 'poe2_comet'], {
        customMods: 'Never deal Critical Hits\n100% increased Spell Damage',
      });
      b.config.enemyLevel = 85;
      b.config.enemyIsBoss = enemyIsBoss;
      b.config.rawInputs = rawBoss ? { enemyIsBoss: rawBoss } : {};
      b.skills.push({
        id: 'source', label: 'Ice Nova', enabled: true,
        gems: [{ instanceId: 'src-1', gemId: 'poe2_icenova', level: 20, quality: 0, enabled: true }],
      });
      return calculateBuild(b).offence;
    };

    const vsNone = makeCoEABuild('None', 'None');
    const vsBoss = makeCoEABuild('Guardian', 'Boss');
    const vsPinnacle = makeCoEABuild('Pinnacle', 'Pinnacle');
    expect(vsNone.triggerRate).toBeGreaterThan(0);
    expect(vsBoss.triggerRate).toBeGreaterThan(0);
    expect(vsPinnacle.triggerRate).toBeGreaterThan(0);
    // Boss (18.78x PoiseThreshold) freezes far less often than Normal (1x), and Pinnacle (56.28x) even less.
    expect(vsNone.triggerRate!).toBeGreaterThan(vsBoss.triggerRate! * 5);
    expect(vsBoss.triggerRate!).toBeGreaterThan(vsPinnacle.triggerRate! * 2);
  });

  it('caps non-crit and crit Shock chances separately before averaging and honors Elemental Ailment duration on Freeze rate', () => {
    const sparkDef = getGemById('poe2', 'poe2_spark')!;
    const baseOffence = {
      mainSkillName: { en: 'Spark', zh: '电球' },
      skillType: 'Spell' as const,
      speed: 1,
      hitChance: 100,
      critChance: 50,
      critMultiplier: 200,
      effectiveCritMultiplier: 1.5,
      averageHit: 450,
      hitDps: 450,
      totalDps: 450,
      igniteDps: 0,
      bleedDps: 0,
      poisonDps: 0,
      manaCost: 10,
      manaPerSecond: 10,
      damageByType: {
        Physical: { min: 0, max: 0, average: 0 },
        Fire: { min: 0, max: 0, average: 0 },
        Cold: { min: 0, max: 0, average: 0 },
        Lightning: { min: 300, max: 300, average: 300 },
        Chaos: { min: 0, max: 0, average: 0 },
      },
    };
    // 300 / 100 * 25 = 75% non-crit, 600 / 100 * 25 = 150% -> capped at 100% crit; 0.5*75 + 0.5*100 = 87.5%.
    const shockSrc = estimatePoe2EnergySource({
      def: sparkDef,
      offence: baseOffence,
      db: new ModDB(),
      enemyLevel: 85,
      ailmentThreshold: 100,
    });
    expect(shockSrc.shockChance).toBeCloseTo(87.5, 4);

    // 100% increased Duration of Elemental Ailments doubles frozen time from 4s -> 8s, halving sustained freeze rate.
    const freezeOffence = {
      ...baseOffence,
      speed: 10,
      critChance: 0,
      effectiveCritMultiplier: 1,
      damageByType: {
        ...baseOffence.damageByType,
        Lightning: { min: 0, max: 0, average: 0 },
        Cold: { min: 1_000_000, max: 1_000_000, average: 1_000_000 },
      },
    };
    const dbWithElemDur = new ModDB();
    dbWithElemDur.addMod({
      name: 'EnemyElementalAilmentDuration',
      type: 'INC',
      value: 100,
      flags: 0,
      keywordFlags: 0,
      source: 'Test',
    });
    const freezeSrc = estimatePoe2EnergySource({
      def: sparkDef,
      offence: freezeOffence,
      db: dbWithElemDur,
      enemyLevel: 85,
      rates: { hitRate: 10, useRate: 10, critChance: 0 },
    });
    expect(freezeSrc.freezeRate).toBeCloseTo(calcPoe2FreezeRate(10, (1_000_000 * 2.1 / 271810) * 100, 8), 6);

    // Simultaneous player (+100% EnemyElementalAilmentDuration) and enemy (+100% SelfFreezeDuration) combine additively: 4 * (1 + 1 + 1) = 12s (not 16s).
    const enemyDbWithFreezeDur = new ModDB();
    enemyDbWithFreezeDur.addMod({
      name: 'SelfFreezeDuration',
      type: 'INC',
      value: 100,
      flags: 0,
      keywordFlags: 0,
      source: 'Test',
    });
    const combinedFreezeSrc = estimatePoe2EnergySource({
      def: sparkDef,
      offence: freezeOffence,
      db: dbWithElemDur,
      enemyDb: enemyDbWithFreezeDur,
      enemyLevel: 85,
      rates: { hitRate: 10, useRate: 10, critChance: 0 },
    });
    expect(combinedFreezeSrc.freezeRate).toBeCloseTo(calcPoe2FreezeRate(10, (1_000_000 * 2.1 / 271810) * 100, 12), 6);
  });
});

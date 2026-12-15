import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, Item } from '@webpob/core';
import { formatItemToPobText } from '@webpob/codec';
import {
  createEmptyBuild,
  getGemById,
  registerBaseItems,
  registerGemsData,
  type CompactBaseItemsPayload,
  type CompactGemsPayload,
} from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { parseModLine } from '../modParser.js';
import { resolveActiveSkillPartAndStats } from '../multiPartAndMetaRuntime.js';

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
});

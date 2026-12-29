import { describe, expect, it } from 'vitest';
import type { Item } from '@webpob/core';
import { registerPoe2RunesData } from '@webpob/data';
import { resolveItemEffectiveStats } from './localItem.js';

function mkWeapon(partial: Partial<Item> & Pick<Item, 'name' | 'baseName'>): Item {
  return {
    id: 'w1',
    rarity: 'RARE',
    slotType: 'Weapon 1',
    quality: 20,
    implicits: [],
    explicits: [],
    localStatsPrecomputed: false,
    weaponStats: {
      physicalMin: 77,
      physicalMax: 105,
      attacksPerSecond: 1.1,
      critChance: 5,
      weaponType: 'Mace',
      twoHanded: true,
    },
    ...partial,
  };
}

describe('localItem — resolveItemEffectiveStats', () => {
  it('keeps "increased Elemental Damage with Attacks" and "with Attack Skills" strictly global on weapons', () => {
    const hateCrusher = mkWeapon({
      name: 'Hate Crusher',
      baseName: 'Totemic Greatclub',
      quality: 20,
      implicits: ['Crushes Enemies on Hit'],
      explicits: [
        '74% increased Physical Damage',
        'Adds 70 to 104 Fire Damage',
        '83% increased Elemental Damage with Attacks',
        '42% increased Elemental Damage with Attack Skills',
        '20% increased Attack Speed',
        '+4 to Level of all Melee Skills',
      ],
    });

    const res = resolveItemEffectiveStats(hateCrusher, 'poe2');

    // Exact PoB 2 local phys: round(77 * 1.74 * 1.20) = 161, round(105 * 1.74 * 1.20) = 219
    expect(res.weaponStats?.physicalMin).toBe(161);
    expect(res.weaponStats?.physicalMax).toBe(219);
    expect(res.weaponStats?.attacksPerSecond).toBe(1.32);
    // Local Fire damage must remain unscaled 70-104 (WED must NEVER scale local weapon ele!)
    expect(res.weaponStats?.elementalDamage).toEqual({ Fire: [70, 104] });
    // WED lines must stay in globalExplicits
    expect(res.globalExplicits).toContain('83% increased Elemental Damage with Attacks');
    expect(res.globalExplicits).toContain('42% increased Elemental Damage with Attack Skills');
    expect(res.globalExplicits).toContain('+4 to Level of all Melee Skills');
    // Local mods must not leak into globalExplicits
    expect(res.globalExplicits).not.toContain('74% increased Physical Damage');
    expect(res.globalExplicits).not.toContain('Adds 70 to 104 Fire Damage');
    expect(res.globalExplicits).not.toContain('20% increased Attack Speed');
  });

  it('keeps Global / to Attacks / to Spells / for Spells weapon mods strictly global', () => {
    const wand = mkWeapon({
      name: 'Storm Wand',
      baseName: 'Attuned Wand',
      quality: 0,
      weaponStats: {
        physicalMin: 10,
        physicalMax: 20,
        attacksPerSecond: 1.5,
        critChance: 8,
        weaponType: 'Wand',
        twoHanded: false,
      },
      explicits: [
        'Adds 15 to 30 Lightning Damage to Attacks',
        'Adds 20 to 40 Cold Damage to Spells',
        '50% increased Global Physical Damage',
        '40% increased Critical Strike Chance for Spells',
        '25% increased Critical Hit Chance',
      ],
    });

    const res = resolveItemEffectiveStats(wand, 'poe2');

    expect(res.weaponStats?.physicalMin).toBe(10);
    expect(res.weaponStats?.physicalMax).toBe(20);
    expect(res.weaponStats?.elementalDamage).toBeUndefined();
    expect(res.weaponStats?.critChance).toBe(10); // 8 * 1.25 = 10
    expect(res.globalExplicits).toEqual([
      'Adds 15 to 30 Lightning Damage to Attacks',
      'Adds 20 to 40 Cold Damage to Spells',
      '50% increased Global Physical Damage',
      '40% increased Critical Strike Chance for Spells',
    ]);
  });

  it('applies multiplicative quality on local armour defences and respects allowBonded', () => {
    const body: Item = {
      id: 'b1',
      name: 'Iron Plate',
      baseName: 'Full Plate',
      rarity: 'RARE',
      slotType: 'Body Armour',
      quality: 20,
      localStatsPrecomputed: false,
      armourStats: { armour: 200 },
      implicits: ['Bonded: 20% increased Armour'],
      explicits: ['+100 to Armour', '50% increased Armour', '+80 to maximum Life'],
    };

    const withoutBonded = resolveItemEffectiveStats(body, 'poe2', { allowBonded: false });
    // (200 + 100) * 1.5 * 1.2 = 540
    expect(withoutBonded.armourStats?.armour).toBe(540);
    expect(withoutBonded.globalImplicits).toEqual(['Bonded: 20% increased Armour']);
    expect(withoutBonded.globalExplicits).toEqual(['+80 to maximum Life']);

    const withBonded = resolveItemEffectiveStats(body, 'poe2', { allowBonded: true });
    // (200 + 100) * 1.7 * 1.2 = 612
    expect(withBonded.armourStats?.armour).toBe(612);
    expect(withBonded.globalImplicits).toEqual([]);
  });

  it('scales local shield % increased Block chance (both precomputed without header and uncomputed) while keeping non-shield Block global', () => {
    // 1. PoE 2 shield with localStatsPrecomputed=false (Chernobog's Pillar style: base 26, 27% inc Block -> floor(26 * 1.27) = 33)
    const chernobog: Item = {
      id: 'sh1',
      name: "Chernobog's Pillar",
      baseName: 'Blacksteel Tower Shield',
      rarity: 'UNIQUE',
      slotType: 'Weapon 2',
      quality: 20,
      localStatsPrecomputed: false,
      armourStats: { armour: 180, blockChance: 26 },
      implicits: [],
      explicits: ['27% increased Block chance', '100% increased Armour'],
    };
    const res1 = resolveItemEffectiveStats(chernobog, 'poe2');
    expect(res1.armourStats?.blockChance).toBe(33);
    expect(res1.globalExplicits).not.toContain('27% increased Block chance');

    // 2. PoE 1 shield with localStatsPrecomputed=true (Armour header present, NO Chance to Block header -> scales base block locally)
    const poe1Shield: Item = {
      id: 'sh2',
      name: 'Rift Ward',
      baseName: 'Heat-attuned Tower Shield',
      rarity: 'RARE',
      slotType: 'Weapon 2',
      quality: 20,
      localStatsPrecomputed: true,
      armourStats: { armour: 400, blockChance: 29 },
      implicits: [],
      explicits: ['79% increased Chance to Block', '+60 to maximum Life'],
      rawText: 'Rarity: RARE\nRift Ward\nHeat-attuned Tower Shield\nArmour: 400\nQuality: 20',
    };
    const res2 = resolveItemEffectiveStats(poe1Shield, 'poe1');
    // floor(29 * 1.79) = 51; line must NOT leak into globalExplicits
    expect(res2.armourStats?.blockChance).toBe(51);
    expect(res2.globalExplicits).toEqual(['+60 to maximum Life']);

    // 3. Shield WITH explicit Chance to Block header keeps precomputed header value without double-scaling
    const preBlockShield: Item = {
      ...poe1Shield,
      id: 'sh3',
      armourStats: { armour: 400, blockChance: 51 },
      rawText: 'Rarity: RARE\nRift Ward\nHeat-attuned Tower Shield\nChance to Block: 51%\nArmour: 400',
    };
    const res3 = resolveItemEffectiveStats(preBlockShield, 'poe1');
    expect(res3.armourStats?.blockChance).toBe(51);

    // 4. Non-shield Body Armour keeps global "% increased Block chance" in globalExplicits
    const bodyWithBlock: Item = {
      id: 'b-blk',
      name: 'Warden Plate',
      baseName: 'Full Plate',
      rarity: 'RARE',
      slotType: 'Body Armour',
      quality: 0,
      localStatsPrecomputed: false,
      armourStats: { armour: 200 },
      implicits: [],
      explicits: ['15% increased Chance to Block'],
    };
    const res4 = resolveItemEffectiveStats(bodyWithBlock, 'poe2');
    expect(res4.armourStats?.blockChance).toBeUndefined();
    expect(res4.globalExplicits).toEqual(['15% increased Chance to Block']);
  });

  it('keeps Iron Rune "Armour, Evasion and Energy Shield" from scaling Runic Ward while allowing "Defences" and Runeforged bases to compute Ward locally', () => {
    // 1. Runemastered Helmet with Iron Rune ("Armour, Evasion and Energy Shield") must NOT scale local Ward
    const starkonja: Item = {
      id: 'h-ward',
      name: "Starkonja's Head",
      baseName: 'Runemastered Leatherbound Hood',
      rarity: 'UNIQUE',
      slotType: 'Helmet',
      quality: 20,
      localStatsPrecomputed: false,
      armourStats: { evasion: 266, ward: 28 },
      implicits: ['18% increased Armour, Evasion and Energy Shield'],
      explicits: ['100% increased Evasion Rating'],
    };
    const rHelm = resolveItemEffectiveStats(starkonja, 'poe2');
    // Ward: round(28 * 1.0 * 1.20) = 34 (NOT round(28 * 1.18 * 1.20) = 40)
    expect(rHelm.armourStats?.ward).toBe(34);
    expect(rHelm.armourStats?.evasion).toBe(Math.round(266 * 2.18 * 1.2));

    // 2. Runeforged Champion Cuirass (no base armourStats, slotType='Any') still classifies as armour:
    //    consumes "528% increased Armour" locally (0 Armour) and computes local Runic Ward = round(892 * 1.60 * 1.20) = 1713
    const brassDomeRuneforged: Item = {
      id: 'bd-rf',
      name: 'The Brass Dome',
      baseName: 'Runeforged Champion Cuirass',
      rarity: 'UNIQUE',
      slotType: 'Any',
      quality: 20,
      localStatsPrecomputed: false,
      implicits: [
        '60% increased Runic Ward',
        'Bonded: Gain 6% of maximum Life as Extra maximum Runic Ward',
        '+892 to maximum Runic Ward',
      ],
      explicits: [
        '528% increased Armour',
        '-1% to all Maximum Elemental Resistances',
        'Take no Extra Damage from Critical Hits',
      ],
    };
    const rBody = resolveItemEffectiveStats(brassDomeRuneforged, 'poe2');
    expect(rBody.armourStats?.armour).toBeUndefined();
    expect(rBody.armourStats?.ward).toBe(1713);
    expect(rBody.globalExplicits).not.toContain('528% increased Armour');
    expect(rBody.globalImplicits).not.toContain('60% increased Runic Ward');
    expect(rBody.globalImplicits).not.toContain('+892 to maximum Runic Ward');
  });

  it('unlocks other baked Idol Bonded lines (e.g. Hawk Idol) locally while keeping Fox Idol self-unlock and non-Idol Rune Bonded lines locked unless globally unlocked', () => {
    registerPoe2RunesData({
      version: '1_0',
      runes: {
        'Fox Idol': {
          belt: {
            type: 'Idol',
            lines: ['Other Idols socketed in this item gain the benefits of their Bonded modifiers'],
            bonded: ['+5% to Quality of all Skills'],
          },
        },
        'Hawk Idol': {
          belt: {
            type: 'Idol',
            lines: ['+12% to Cold Resistance'],
            bonded: ['+12% to Cold Resistance'],
          },
        },
        'Rune of the Blossom': {
          belt: {
            type: 'Rune',
            lines: ['+50 to Spirit'],
            bonded: ['5% increased Spirit Reservation Efficiency'],
          },
        },
      },
    });
    const darkness: Item = {
      id: 'belt-darkness',
      name: 'Darkness Enthroned',
      baseName: 'Fine Belt',
      rarity: 'UNIQUE',
      slotType: 'Belt',
      quality: 0,
      localStatsPrecomputed: false,
      runes: ['Fox Idol', 'Hawk Idol', 'Rune of the Blossom'],
      implicits: [
        '{enchant}{rune}+99 to Spirit',
        '{enchant}{rune}Bonded: +9% to Quality of all Skills',
        '{enchant}{rune}Bonded: +23% to Cold Resistance',
        '{enchant}{rune}Bonded: 9% increased Spirit Reservation Efficiency',
        '{enchant}{rune}Other Idols socketed in this item gain the benefits of their Bonded modifiers',
      ],
      explicits: ['99% increased effect of Socketed Augment Items'],
    };

    const localRes = resolveItemEffectiveStats(darkness, 'poe2', { allowBonded: false });
    expect(localRes.globalImplicits).toContain('+23% to Cold Resistance');
    expect(localRes.globalImplicits).toContain('{enchant}{rune}Bonded: +9% to Quality of all Skills');
    expect(localRes.globalImplicits).not.toContain('+9% to Quality of all Skills');
    expect(localRes.globalImplicits).toContain('{enchant}{rune}Bonded: 9% increased Spirit Reservation Efficiency');

    // When global Bonded unlock is active (`allowBonded: true`), localItem leaves all Bonded lines intact
    // for downstream `setupItemCollection` global Bonded unwrapping.
    const globalRes = resolveItemEffectiveStats(darkness, 'poe2', { allowBonded: true });
    expect(globalRes.globalImplicits).toContain('{enchant}{rune}Bonded: +9% to Quality of all Skills');
    expect(globalRes.globalImplicits).toContain('{enchant}{rune}Bonded: +23% to Cold Resistance');
    expect(globalRes.globalImplicits).toContain('{enchant}{rune}Bonded: 9% increased Spirit Reservation Efficiency');
  });

  it('injects PoE 2 Soul Core slot overrides (Atziri\'s Splendour) and scales unscaled Socketed Augment/Rune lines without double-scaling', () => {
    registerPoe2RunesData({
      version: '0_5',
      runes: {
        'Soul Core of Zalatl': {
          helmet: { type: 'SoulCore', lines: ['5% increased maximum Mana'] },
        },
        'Perfect Mind Rune': {
          armour: { type: 'Rune', lines: ['+50 to maximum Mana'], bonded: ['+20 to maximum Mana'] },
          staff: { type: 'Rune', lines: ['+90 to maximum Mana'], bonded: ['5% increased maximum Mana'] },
        },
      },
    });

    // 1. Atziri's Splendour: 6x Soul Core of Zalatl gains Helmet bonus (6 * 5% = 30% increased maximum Mana)
    const atziri: Item = {
      id: 'atziri-1',
      name: "Atziri's Splendour",
      baseName: 'Sacrificial Regalia',
      rarity: 'UNIQUE',
      slotType: 'Body Armour',
      quality: 20,
      localStatsPrecomputed: true,
      armourStats: { energyShield: 800 },
      runes: Array(6).fill('Soul Core of Zalatl'),
      implicits: ['+1 to Level of all Corrupted Skill Gems'],
      explicits: [
        'Only Soul Cores can be Socketed in this item',
        'This item gains bonuses from Socketed Soul Cores as though it was also a Helmet',
      ],
    };
    const resAtziri = resolveItemEffectiveStats(atziri, 'poe2');
    expect(resAtziri.globalImplicits.filter((l) => l === '5% increased maximum Mana')).toHaveLength(6);

    // 2. Boots with 60% increased effect of Socketed Augment Items and UNSCALED 3x Perfect Mind Rune (+150 -> +240)
    const boots: Item = {
      id: 'boots-1',
      name: 'Anarchy Pace',
      baseName: 'Luxurious Slippers',
      rarity: 'RARE',
      slotType: 'Boots',
      quality: 20,
      localStatsPrecomputed: true,
      armourStats: { energyShield: 250 },
      runes: ['Perfect Mind Rune', 'Perfect Mind Rune', 'Perfect Mind Rune'],
      implicits: ['+150 to maximum Mana'],
      explicits: ['60% increased effect of Socketed Augment Items'],
    };
    const resBoots = resolveItemEffectiveStats(boots, 'poe2');
    expect(resBoots.globalImplicits).toContain('+240 to maximum Mana');

    // 3. Staff with 200% increased effect of Socketed Runes and ALREADY-SCALED 3x Perfect Mind Rune (+810 stays +810)
    const staff: Item = {
      id: 'staff-1',
      name: "Runeseeker's Call",
      baseName: 'Runemastered Runic Fork',
      rarity: 'UNIQUE',
      slotType: 'Weapon 1',
      quality: 20,
      localStatsPrecomputed: true,
      weaponStats: { weaponType: 'Staff', twoHanded: true, physicalMin: 10, physicalMax: 20, attacksPerSecond: 1.2, critChance: 5 },
      runes: ['Perfect Mind Rune', 'Perfect Mind Rune', 'Perfect Mind Rune'],
      implicits: ['+810 to maximum Mana'],
      explicits: ['200% increased effect of Socketed Runes'],
    };
    const resStaff = resolveItemEffectiveStats(staff, 'poe2');
    expect(resStaff.globalImplicits).toContain('+810 to maximum Mana');
  });

  it('consumes PoE 1 Harvest Alternate Quality weapon enchants locally (no phys quality, local crit & attack speed per quality)', () => {
    const paradoxica: Item = {
      id: 'w-harvest-1',
      name: 'Paradoxica',
      baseName: 'Vaal Rapier',
      rarity: 'UNIQUE',
      slotType: 'Weapon 1',
      quality: 20,
      localStatsPrecomputed: false,
      weaponStats: {
        weaponType: 'Sword',
        twoHanded: false,
        physicalMin: 100,
        physicalMax: 200,
        attacksPerSecond: 1.3,
        critChance: 6.5,
      },
      implicits: [
        '{crafted}Quality does not increase Physical Damage',
        '{crafted}1% increased Critical Strike Chance per 4% Quality',
        '{crafted}1% increased Attack Speed per 8% Quality',
        '+25% to Global Critical Strike Multiplier',
      ],
      explicits: ['19% increased Attack Speed'],
    };

    const res = resolveItemEffectiveStats(paradoxica, 'poe1');
    // Quality does NOT scale physicalMin/Max (stays 100-200 instead of 120-240)
    expect(res.weaponStats?.physicalMin).toBe(100);
    expect(res.weaponStats?.physicalMax).toBe(200);
    // 20 / 4 = 5% local crit: round(6.5 * 1.05 * 100) / 100 = 6.83
    expect(res.weaponStats?.critChance).toBe(6.83);
    // 19% + floor(20 / 8) = 21% local attack speed: round(1.3 * 1.21 * 100) / 100 = 1.57
    expect(res.weaponStats?.attacksPerSecond).toBe(1.57);
    // None of the local Harvest quality lines leak into globalImplicits
    expect(res.globalImplicits).toEqual(['+25% to Global Critical Strike Multiplier']);
  });

  it('applies PoE 1 Harvest armour alternate quality enchants (disables Quality Defences scaling and expands Grants stat per N% Quality)', () => {
    const body: Item = {
      id: 'harvest-body',
      name: 'Bramble Shell',
      baseName: 'Synthetic Plate',
      rarity: 'RARE',
      slotType: 'Body Armour',
      quality: 20,
      localStatsPrecomputed: false,
      armourStats: { armour: 500 },
      implicits: [
        '{crafted}Quality does not increase Defences',
        '{crafted}Grants +1 to Strength per 2% Quality',
      ],
      explicits: ['100% increased Armour'],
    };

    const res = resolveItemEffectiveStats(body, 'poe1');
    // Quality does NOT scale Armour: 500 * 2.0 * 1.0 = 1000 (NOT 1200)
    expect(res.armourStats?.armour).toBe(1000);
    // Grants +1 to Strength per 2% Quality at Q20 -> +10 to Strength
    expect(res.globalImplicits).toEqual(['+10 to Strength']);
  });

  it('expands PoE 1 Harvest weapon Grants <stat> per <N>% Quality enchants into globalImplicits', () => {
    const weapon = mkWeapon({
      name: 'Tempest Wand',
      baseName: 'Imbued Wand',
      quality: 20,
      implicits: [
        '{crafted}Quality does not increase Physical Damage',
        '{crafted}Grants 1% increased Elemental Damage per 2% Quality',
        '{crafted}Grants 1% increased Accuracy per 2% Quality',
        '{crafted}Grants 1% increased Area of Effect per 4% Quality',
      ],
    });

    const res = resolveItemEffectiveStats(weapon, 'poe1');
    expect(res.globalImplicits).toEqual([
      '10% increased Elemental Damage',
      '10% increased Global Accuracy Rating',
      '5% increased Area of Effect',
    ]);
  });

  it('consumes hybrid flat local armour mods (+N to Evasion Rating and Energy Shield) and Harvest local Weapon Range per Quality', () => {
    const hybridBody: Item = {
      id: 'hybrid-flat-body',
      name: 'Shadow Garb',
      baseName: 'Synthetic Garb',
      rarity: 'UNIQUE',
      slotType: 'Body Armour',
      quality: 20,
      localStatsPrecomputed: false,
      armourStats: { evasion: 400, energyShield: 100 },
      implicits: [],
      explicits: ['+150 to Evasion Rating and Energy Shield', '100% increased Evasion and Energy Shield'],
    };
    const aRes = resolveItemEffectiveStats(hybridBody, 'poe1');
    // (400 + 150) * 2.0 * 1.2 = 1320 Evasion; (100 + 150) * 2.0 * 1.2 = 600 ES
    expect(aRes.armourStats?.evasion).toBe(1320);
    expect(aRes.armourStats?.energyShield).toBe(600);
    expect(aRes.globalExplicits).toEqual([]);

    const rangeWeapon = mkWeapon({
      name: 'Reach Claw',
      baseName: 'Imperial Claw',
      quality: 20,
      implicits: ['{crafted}+0.1 metres to Weapon Range per 10% Quality'],
    });
    const wRes = resolveItemEffectiveStats(rangeWeapon, 'poe1');
    expect(wRes.globalImplicits).toEqual([]);
  });

  it('applies Tailoring / Tempering Orb Explicit Modifier magnitudes on unbaked crafted armour and weapons without double-scaling trade items', () => {
    const craftedRegalia: Item = {
      id: 'tailored-regalia',
      name: 'Tailored Regalia',
      baseName: 'Synthetic Regalia',
      rarity: 'RARE',
      slotType: 'Body Armour',
      quality: 20,
      localStatsPrecomputed: false,
      armourStats: { energyShield: 300 },
      implicits: ['{crafted}12% increased Explicit Defence Modifier magnitudes'],
      explicits: ['+100 to maximum Energy Shield', '150% increased Energy Shield'],
      rawText: 'Rarity: RARE\nTailored Regalia\nSynthetic Regalia\nCrafted: true\nQuality: 20',
    };
    const resArmour = resolveItemEffectiveStats(craftedRegalia, 'poe1');
    // +100 -> +112, 150% -> 168%; (300 + 112) * 2.68 * 1.2 = 1324.992 -> 1325
    expect(resArmour.armourStats?.energyShield).toBe(1325);

    const craftedAxe = mkWeapon({
      name: 'Tempered Axe',
      baseName: 'Synthetic Axe',
      quality: 20,
      weaponStats: {
        weaponType: 'Axe',
        twoHanded: true,
        physicalMin: 100,
        physicalMax: 200,
        critChance: 5,
        attacksPerSecond: 1.2,
      },
      implicits: ['{crafted}8% increased Explicit Physical Modifier magnitudes'],
      explicits: ['100% increased Physical Damage', 'Adds 50 to 100 Physical Damage'],
      rawText: 'Rarity: RARE\nTempered Axe\nSynthetic Axe\nCrafted: true\nQuality: 20',
    });
    const resWeapon = resolveItemEffectiveStats(craftedAxe, 'poe1');
    // 100% -> 108%, 50..100 -> 54..108; min = round((100+54)*2.08*1.2) = 384, max = round((200+108)*2.08*1.2) = 769
    expect(resWeapon.weaponStats?.physicalMin).toBe(384);
    expect(resWeapon.weaponStats?.physicalMax).toBe(769);

    // Trade-sourced item with Unique ID (already baked) must NOT be double-scaled
    const tradeAxe = mkWeapon({
      ...craftedAxe,
      id: 'trade-axe',
      rawText: 'Rarity: RARE\nTempered Axe\nSynthetic Axe\nUnique ID: deadbeef\nQuality: 20',
    });
    const resTrade = resolveItemEffectiveStats(tradeAxe, 'poe1');
    // (100+50)*2.0*1.2 = 360, (200+100)*2.0*1.2 = 720
    expect(resTrade.weaponStats?.physicalMin).toBe(360);
    expect(resTrade.weaponStats?.physicalMax).toBe(720);
  });

  it('injects PoE 2 Sceptre 100 base Spirit fallback when unbaked without double-counting headers or implicits, and classifies +X% to Critical Hit Chance as local on PoE 2 weapons', () => {
    const bareSceptre: Item = {
      id: 'poe2-sceptre-bare',
      name: 'Omen Sceptre',
      baseName: 'Omen Sceptre',
      rarity: 'RARE',
      slotType: 'Weapon 2',
      quality: 20,
      localStatsPrecomputed: false,
      implicits: [],
      explicits: ['50% increased Spirit', '+20 to Intelligence'],
    };
    const bareRes = resolveItemEffectiveStats(bareSceptre, 'poe2');
    // Sceptre quality does not scale Spirit: 100 * 1.5 = 150.
    expect(bareRes.globalImplicits).toContain('+150 to Spirit');
    expect(bareRes.globalExplicits).toEqual(['+20 to Intelligence']);

    // WeGame / pre-baked Sceptre with explicit "+115 to Spirit" implicit must NOT double-add 100
    const wegameSceptre: Item = {
      id: 'poe2-sceptre-wegame',
      name: 'Sacred Flame',
      baseName: 'Shrine Sceptre',
      rarity: 'UNIQUE',
      slotType: 'Weapon 2',
      quality: 6,
      localStatsPrecomputed: false,
      implicits: ['+115 to Spirit'],
      explicits: ['Gain 56% of Damage as Extra Fire Damage'],
    };
    const wgRes = resolveItemEffectiveStats(wegameSceptre, 'poe2');
    expect(wgRes.globalImplicits).toEqual(['+115 to Spirit']);

    // PoE 2 precomputed weapon with "+7.82% to Critical Hit Chance" must consume it locally (not leak to global)
    const preWeapon = mkWeapon({
      name: 'The Ordained',
      baseName: 'Grand Spear',
      quality: 20,
      localStatsPrecomputed: true,
      weaponStats: {
        weaponType: 'Sword',
        twoHanded: false,
        physicalMin: 205,
        physicalMax: 307,
        critChance: 12.82,
        attacksPerSecond: 1.4,
      },
      explicits: ['205% increased Physical Damage', '+7.82% to Critical Hit Chance', '暴击几率 +7.82%'],
    });
    const preRes = resolveItemEffectiveStats(preWeapon, 'poe2');
    expect(preRes.globalExplicits).toEqual([]);
  });

  it('expands Harvest weapon quality enchants with or without leading "Grants " while keeping local AS/Crit enchants local', () => {
    const harvestWand = mkWeapon({
      name: 'Harvest Wand',
      baseName: 'Synthetic Wand',
      quality: 24,
      weaponStats: {
        weaponType: 'Wand',
        twoHanded: false,
        physicalMin: 20,
        physicalMax: 40,
        critChance: 8,
        attacksPerSecond: 1.5,
      },
      implicits: [
        'Quality does not increase Physical Damage',
        '1% increased Critical Strike Chance per 4% Quality',
        '1% increased Elemental Damage per 2% Quality',
        'Grants 1% increased Area of Effect per 4% Quality',
      ],
    });
    const res = resolveItemEffectiveStats(harvestWand, 'poe1');
    // Local crit: 8 * (1 + floor(24/4)/100) = 8 * 1.06 = 8.48; not leaked globally
    expect(res.weaponStats?.critChance).toBe(8.48);
    expect(res.globalImplicits).toEqual([
      '12% increased Elemental Damage',
      '6% increased Area of Effect',
    ]);
  });

  it('consumes "Grants " Harvest local weapon AS/Crit/Range enchants locally and strips {crafted} tags on Harvest armour quality enchants', () => {
    const harvestSword = mkWeapon({
      name: 'Harvest Sword',
      baseName: 'Synthetic Sword',
      quality: 30,
      weaponStats: {
        weaponType: 'Sword',
        twoHanded: false,
        physicalMin: 50,
        physicalMax: 100,
        critChance: 5,
        attacksPerSecond: 1.5,
      },
      implicits: [
        '{crafted}Quality does not increase Physical Damage',
        '{crafted}Grants 1% increased Attack Speed per 8% Quality',
        '{crafted}Grants 1% increased Critical Strike Chance per 4% Quality',
        '{crafted}Grants +1 to Weapon Range per 10% Quality',
      ],
    });
    const wRes = resolveItemEffectiveStats(harvestSword, 'poe1');
    // Quality does not scale physical damage (remains 50-100, not 65-130)
    expect(wRes.weaponStats?.physicalMin).toBe(50);
    expect(wRes.weaponStats?.physicalMax).toBe(100);
    // Local AS: 1.5 * (1 + floor(30/8)/100) = 1.5 * 1.03 = 1.545 -> 1.55
    expect(wRes.weaponStats?.attacksPerSecond).toBe(1.55);
    // Local Crit: 5 * (1 + floor(30/4)/100) = 5 * 1.07 = 5.35
    expect(wRes.weaponStats?.critChance).toBe(5.35);
    expect(wRes.globalImplicits).toEqual([]);

    const harvestArmour: Item = {
      id: 'harvest-armour',
      name: 'Harvest Armour',
      baseName: 'Synthetic Chest',
      rarity: 'RARE',
      slotType: 'Body Armour',
      quality: 20,
      armourStats: { armour: 500 },
      implicits: [
        '{crafted}Quality does not increase Defences',
        '{crafted}Grants +1 to maximum Life per 2% Quality',
      ],
      explicits: [],
      localStatsPrecomputed: false,
    };
    const aRes = resolveItemEffectiveStats(harvestArmour, 'poe1');
    // Quality does not scale armour (remains 500, not 600)
    expect(aRes.armourStats?.armour).toBe(500);
    expect(aRes.globalImplicits).toEqual(['+10 to maximum Life']);
  });
});

describe('Wave 7G Defence Pipeline (Vaal Grace EvadeChance + Weapon-Socket Mastery Scope)', () => {
  it('grants additive EvadeChance (not MORE Evasion Rating) for PoE 1 Vaal Grace', async () => {
    const { evaluatePersistentBuffAndStanceSkills } = await import('./multiPartAndMetaRuntime.js');
    const { ModDB } = await import('./modDb.js');
    const playerDb = new ModDB();
    const enemyDb = new ModDB();
    evaluatePersistentBuffAndStanceSkills(
      [
        {
          id: 'g1',
          label: 'Vaal Grace',
          enabled: true,
          gems: [
            {
              instanceId: 'vg',
              gemId: 'poe1_vaalgrace',
              level: 15,
              quality: 0,
              enabled: true,
              enableGlobal1: false,
              enableGlobal2: true,
            },
          ],
        },
      ],
      1,
      'poe1',
      playerDb,
      enemyDb,
      () => ({
        id: 'poe1_vaalgrace',
        game: 'poe1',
        name: { en: 'Vaal Grace', zh: '瓦尔·优雅' },
        category: 'active',
        color: 'green',
        tags: ['Spell', 'Aura', 'Vaal'],
        modFlags: 0,
        keywordFlags: 0,
        stats: [],
        levels: {},
      }),
    );
    expect(playerDb.more('Evasion')).toBe(1);
    expect(playerDb.sum('BASE', 'EvadeChance')).toBe(15);
  });

  it('scopes Two Hand Mastery and Staff Mastery socket-color bonuses strictly to Main Hand Weapon / equipped Staff', async () => {
    const { calculateBuild } = await import('./engine.js');
    const { registerTreeData } = await import('@webpob/data');
    const testTreeVersion = '3_99_w7g_test';
    registerTreeData({
      game: 'poe1',
      version: testTreeVersion,
      bounds: { minX: -100, maxX: 100, minY: -100, maxY: 100 },
      classStartNodeIds: { Templar: 1 },
      groups: {},
      nodes: {
        1: { id: 1, name: { en: 'Templar', zh: '圣堂武僧' }, kind: 'start', x: 0, y: 0, stats: [], adjacent: [9999], classStartId: 'Templar' },
        9999: { id: 9999, name: { en: 'Test Mastery', zh: '测试专精' }, kind: 'mastery', x: 50, y: 0, stats: [], adjacent: [1] },
      },
    });
    const baseBuild = {
      id: 'b-socket-mastery',
      name: 'SocketMastery',
      game: 'poe1' as const,
      level: 90,
      classId: 'Templar',
      ascendancyId: 'Inquisitor',
      activeWeaponSet: 1 as const,
      tree: {
        title: 'Default',
        treeVersion: testTreeVersion,
        allocatedNodeIds: [1, 9999],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        masteryEffects: {
          9999: [
            '10% increased Armour per Red Socket on Main Hand Weapon',
            '10% increased Evasion Rating per Green Socket on Main Hand Weapon',
            '3% increased maximum Life per Red Socket on equipped Staff',
            '5% increased maximum Mana per Blue Socket on equipped Staff',
          ].join('\n'),
        },
      },
      items: {
        staff: {
          id: 'staff',
          name: 'Test Staff',
          baseName: 'Maelstrom Staff',
          rarity: 'RARE' as const,
          slotType: 'Weapon 1' as const,
          quality: 0,
          sockets: 'R-R-B',
          weaponStats: {
            weaponType: 'Staff' as const,
            twoHanded: true,
            physicalMin: 50,
            physicalMax: 100,
            critChance: 7,
            attacksPerSecond: 1.25,
          },
          implicits: [],
          explicits: [],
          localStatsPrecomputed: false,
        },
        body: {
          id: 'body',
          name: 'Test Body',
          baseName: 'Royal Plate',
          rarity: 'RARE' as const,
          slotType: 'Body Armour' as const,
          quality: 0,
          sockets: 'R-R-R-G-G-B',
          armourStats: { armour: 1000, evasion: 1000 },
          implicits: [],
          explicits: [],
          localStatsPrecomputed: true,
        },
      },
      equipped: { 'Weapon 1': 'staff', 'Body Armour': 'body' },
      skills: [],
      config: { customMods: '' },
    };
    const res = calculateBuild(baseBuild as unknown as import('@webpob/core').Build);
    const evaBd = res.breakdowns.find((b) => b.label === 'Evasion Rating');
    const lifeBd = res.breakdowns.find((b) => b.label === 'Maximum Life');
    const manaBd = res.breakdowns.find((b) => b.label === 'Maximum Mana');
    // Staff has 0 Green sockets (body has 2 Green) -> net Mastery Evasion INC must be 0%
    const masteryEva = (evaBd?.sources ?? [])
      .filter((s) => s.type === 'INC' && /^Mastery:/i.test(s.source))
      .reduce((acc, s) => acc + Number(s.value), 0);
    expect(masteryEva).toBe(0);
    // Staff has 2 Red sockets (body has 3 Red) -> net Mastery Life INC must be 6% (not 15%)
    const masteryLife = (lifeBd?.sources ?? [])
      .filter((s) => s.type === 'INC' && /^Mastery:/i.test(s.source))
      .reduce((acc, s) => acc + Number(s.value), 0);
    expect(masteryLife).toBe(6);
    // Staff has 1 Blue socket (body has 1 Blue) -> net Mastery Mana INC must be 5% (not 10%)
    const masteryMana = (manaBd?.sources ?? [])
      .filter((s) => s.type === 'INC' && /^Mastery:/i.test(s.source))
      .reduce((acc, s) => acc + Number(s.value), 0);
    expect(masteryMana).toBe(5);
  });

  it('consumes PoE 2 local weapon "Has X% increased Elemental Damage" without touching global "% increased Fire Damage", and computes additive Crossbow reloadTime', () => {
    const eleSword = mkWeapon({
      name: 'Elemental Edge',
      baseName: 'Synthetic Sword',
      quality: 0,
      weaponStats: {
        weaponType: 'Sword',
        twoHanded: false,
        physicalMin: 50,
        physicalMax: 100,
        critChance: 5,
        attacksPerSecond: 1.5,
        elementalDamage: {
          Fire: [20, 40],
          Cold: [10, 20],
        },
      },
      explicits: [
        'Has 50% increased Elemental Damage',
        '30% increased Fire Damage',
      ],
    });
    const resEle = resolveItemEffectiveStats(eleSword, 'poe2');
    // Local "Has 50% increased Elemental Damage" scales weapon Fire/Cold and is consumed locally
    expect(resEle.weaponStats?.elementalDamage?.Fire).toEqual([30, 60]);
    expect(resEle.weaponStats?.elementalDamage?.Cold).toEqual([15, 30]);
    // Bare "30% increased Fire Damage" stays global!
    expect(resEle.globalExplicits).toEqual(['30% increased Fire Damage']);

    // Crossbow local Reload Speed combines ADDITIVELY with local Attack Speed into weaponStats.reloadTime
    // Base Gemini Crossbow reload = 0.8s; +20% local AS + 30% local Reload Speed = +50% total -> 0.8 / 1.5 = 0.53s
    const xbow = mkWeapon({
      name: 'Rapid Crossbow',
      baseName: 'Gemini Crossbow',
      quality: 0,
      weaponStats: {
        weaponType: 'Crossbow',
        twoHanded: true,
        physicalMin: 40,
        physicalMax: 80,
        critChance: 5,
        attacksPerSecond: 1.6,
        reloadTime: 0.8,
      },
      explicits: ['20% increased Attack Speed', '30% increased Reload Speed'],
    });
    const resXbow = resolveItemEffectiveStats(xbow, 'poe2');
    expect(resXbow.weaponStats?.attacksPerSecond).toBe(1.92);
    expect(resXbow.weaponStats?.reloadTime).toBe(0.53);
    // Both Attack Speed and Reload Speed consumed locally (not leaked into globalExplicits)
    expect(resXbow.globalExplicits).toEqual([]);
  });

  it('restricts stripLocalSpirit strictly to Sceptres/inherent Spirit items, supports item.spiritBase, handles Geofri\'s Sanctuary zero ES, and scales PoE 2 modMagnitudeMods', () => {
    // Non-Sceptre item with global "% increased Spirit" must NOT have it stripped
    const spiritAmulet: Item = {
      id: 'spirit-amulet',
      name: 'Spirit Neck',
      baseName: 'Solar Amulet',
      rarity: 'RARE',
      slotType: 'Amulet',
      quality: 0,
      localStatsPrecomputed: false,
      implicits: ['+15 to Spirit'],
      explicits: ['12% increased Spirit'],
    };
    const amuletRes = resolveItemEffectiveStats(spiritAmulet, 'poe2');
    expect(amuletRes.globalImplicits).toEqual(['+15 to Spirit']);
    expect(amuletRes.globalExplicits).toEqual(['12% increased Spirit']);

    // Custom inherent spiritBase (e.g. 120) scaled by local % increased Spirit
    const customSceptre: Item = {
      id: 'custom-sceptre',
      name: 'Grand Sceptre',
      baseName: 'Omen Sceptre',
      rarity: 'RARE',
      slotType: 'Weapon 2',
      quality: 0,
      spiritBase: 120,
      localStatsPrecomputed: false,
      implicits: [],
      explicits: ['50% increased Spirit'],
    };
    const scRes = resolveItemEffectiveStats(customSceptre, 'poe2');
    expect(scRes.globalImplicits).toContain('+180 to Spirit');
    expect(scRes.globalExplicits).toEqual([]);

    // Geofri's Sanctuary zero-ES override
    const geofris: Item = {
      id: 'geofris',
      name: "Geofri's Sanctuary",
      baseName: 'Elegant Ringmail',
      rarity: 'UNIQUE',
      slotType: 'Body Armour',
      quality: 20,
      localStatsPrecomputed: false,
      armourStats: { armour: 300, energyShield: 100 },
      implicits: [],
      explicits: ['100% increased Armour and Energy Shield'],
    };
    const geoRes = resolveItemEffectiveStats(geofris, 'poe1');
    expect(geoRes.armourStats?.energyShield).toBe(0);
    expect(geoRes.armourStats?.armour).toBeGreaterThan(0);

    // Eyes of the Greatwolf ("Implicit Modifier magnitudes are doubled") & PoE 2 Desecrated magnitude scaling
    const greatwolf: Item = {
      id: 'greatwolf',
      name: 'Eyes of the Greatwolf',
      baseName: 'Greatwolf Talisman',
      rarity: 'UNIQUE',
      slotType: 'Amulet',
      quality: 0,
      implicits: ['15% increased Attributes', 'Implicit Modifier magnitudes are doubled'],
      explicits: ['+30 to maximum Life'],
    };
    const gwRes = resolveItemEffectiveStats(greatwolf, 'poe1');
    expect(gwRes.globalImplicits).toContain('30% increased Attributes');
    expect(gwRes.globalExplicits).toContain('+30 to maximum Life');

    const desecratedRing: Item = {
      id: 'desecrated-ring',
      name: 'Breach Band',
      baseName: 'Breach Ring',
      rarity: 'RARE',
      slotType: 'Ring 1',
      quality: 0,
      localStatsPrecomputed: false,
      implicits: ['50% increased Desecrated Modifier magnitudes'],
      explicits: ['+40 to maximum Life', '+20 to Strength'],
      modLines: [
        { line: '50% increased Desecrated Modifier magnitudes', bucket: 'implicit' },
        { line: '+40 to maximum Life', bucket: 'explicit', desecrated: true },
        { line: '+20 to Strength', bucket: 'explicit', desecrated: false },
      ],
    };
    const desRes = resolveItemEffectiveStats(desecratedRing, 'poe2');
    expect(desRes.globalExplicits).toContain('+60 to maximum Life');
    expect(desRes.globalExplicits).toContain('+20 to Strength');
  });
});

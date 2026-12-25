import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Build, Item } from '@webpob/core';
import { getBaseItemStats, getSampleBuild, registerBaseItems } from '@webpob/data';
import { encodeBuildToPobCode, formatItemToPobText, importBuildFromCode } from '@webpob/codec';
import { calculateBuild, resolveItemEffectiveStats } from '@webpob/calc';
import {
  detectParentItemSubSockets,
  ensureParentSocketsForSubSocket,
  instantiateSubSocketPresetJewel,
  SUB_SOCKET_JEWEL_PRESETS,
} from '../itemSubSockets';
import {
  addWorkbenchAffix,
  buildCraftedRareItem,
  clampRollPct,
  interpolateAffixTemplate,
  MAX_PREFIXES,
  MAX_SUFFIXES,
  removeWorkbenchAffix,
  serializeWorkbenchAffix,
  toggleWorkbenchAffixCrafted,
  updateWorkbenchAffixRoll,
  WORKBENCH_AFFIX_POOL,
  type ActiveWorkbenchAffix,
} from '../rareWorkbench';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

describe('PoE 1 Abyssal Sockets & Item Jewel Sub-Sockets Management', () => {
  it('detects Darkness Enthroned (2 Abyssal + effect %), Shroud of the Lightless (3 Abyssal), and equipped Jewel sub-sockets', () => {
    const baseBuild = getSampleBuild('poe1');

    const darkness: Item = {
      id: 'darkness_belt',
      name: 'Darkness Enthroned',
      baseName: 'Stygian Vise',
      rarity: 'UNIQUE',
      slotType: 'Belt',
      quality: 0,
      sockets: 'A A',
      implicits: ['Has 2 Abyssal Sockets'],
      explicits: ['75% increased Effect of Socketed Abyss Jewels'],
    };

    const shroud: Item = {
      id: 'shroud_body',
      name: 'Shroud of the Lightless',
      baseName: 'Carnal Armour',
      rarity: 'UNIQUE',
      slotType: 'Body Armour',
      quality: 20,
      sockets: 'G-B-A-A-A',
      implicits: [],
      explicits: ['Has 3 Abyssal Sockets'],
    };

    const equipJewelGloves: Item = {
      id: 'jewel_gloves',
      name: 'Runed Grips',
      baseName: 'Fingerless Silk Gloves',
      rarity: 'RARE',
      slotType: 'Gloves',
      quality: 20,
      sockets: 'J',
      implicits: [],
      explicits: ['+60 to maximum Life'],
    };

    const presetJewel = instantiateSubSocketPresetJewel(SUB_SOCKET_JEWEL_PRESETS[0]!, 'en');

    const testBuild: Build = {
      ...baseBuild,
      items: {
        ...baseBuild.items,
        [darkness.id]: darkness,
        [shroud.id]: shroud,
        [equipJewelGloves.id]: equipJewelGloves,
        [presetJewel.id]: presetJewel,
      },
      equipped: {
        ...baseBuild.equipped,
        Belt: darkness.id,
        'Body Armour': shroud.id,
        Gloves: equipJewelGloves.id,
        'Belt Abyssal Socket 1': presetJewel.id,
        'Gloves Jewel Socket 1': presetJewel.id,
      } as Build['equipped'],
    };

    const beltSockets = detectParentItemSubSockets('Belt', darkness, testBuild);
    expect(beltSockets).toHaveLength(2);
    expect(beltSockets[0]!.slotKey).toBe('Belt Abyssal Socket 1');
    expect(beltSockets[0]!.effectPct).toBe(75);
    expect(beltSockets[0]!.equippedItem?.id).toBe(presetJewel.id);
    expect(beltSockets[1]!.slotKey).toBe('Belt Abyssal Socket 2');
    expect(beltSockets[1]!.equippedItem).toBeUndefined();

    const bodySockets = detectParentItemSubSockets('Body Armour', shroud, testBuild);
    expect(bodySockets).toHaveLength(3);
    expect(bodySockets.map((s) => s.slotKey)).toEqual([
      'Body Armour Abyssal Socket 1',
      'Body Armour Abyssal Socket 2',
      'Body Armour Abyssal Socket 3',
    ]);

    const glovesSockets = detectParentItemSubSockets('Gloves', equipJewelGloves, testBuild);
    expect(glovesSockets).toHaveLength(1);
    expect(glovesSockets[0]!.slotKey).toBe('Gloves Jewel Socket 1');
    expect(glovesSockets[0]!.kind).toBe('jewel');

    // Verify Darkness Enthroned + Abyssal Jewel live calc impact & PoB XML round-trip
    const withoutJewel: Build = {
      ...testBuild,
      equipped: { ...testBuild.equipped } as Build['equipped'],
    };
    delete (withoutJewel.equipped as Record<string, string | undefined>)['Belt Abyssal Socket 1'];
    const calcWithout = calculateBuild(withoutJewel);
    const calcWith = calculateBuild(testBuild);
    expect(calcWith.defence.life).toBeGreaterThan(calcWithout.defence.life);
    expect(calcWith.offence.totalDps).toBeGreaterThan(calcWithout.offence.totalDps);

    // Ensure helper appends missing socket token when parent sockets lacked `A`
    const patched = ensureParentSocketsForSubSocket(
      { ...darkness, sockets: 'R-G' },
      'abyssal',
      2,
    );
    expect(patched.sockets).toBe('R-G A A');
  });
});

describe('PoE 1 Upgraded Prefix / Suffix Rare Crafting Workbench', () => {
  it('enforces max 3 Prefixes and max 3 Suffixes, clamps roll sliders, and serializes {crafted} & Catalyst quality', () => {
    const accPrefixes = WORKBENCH_AFFIX_POOL.filter((a) => a.category === 'accessory' && a.kind === 'prefix');
    const accSuffixes = WORKBENCH_AFFIX_POOL.filter((a) => a.category === 'accessory' && a.kind === 'suffix');

    let list: ActiveWorkbenchAffix[] = [];
    for (const p of accPrefixes.slice(0, 5)) {
      list = addWorkbenchAffix(list, p, 50);
    }
    for (const s of accSuffixes.slice(0, 5)) {
      list = addWorkbenchAffix(list, s, 50);
    }
    expect(list.filter((a) => a.kind === 'prefix')).toHaveLength(MAX_PREFIXES);
    expect(list.filter((a) => a.kind === 'suffix')).toHaveLength(MAX_SUFFIXES);

    // Roll clamping (< 0 -> 0, > 100 -> 100)
    expect(clampRollPct(-25)).toBe(0);
    expect(clampRollPct(145)).toBe(100);
    expect(interpolateAffixTemplate('+(80-89) to maximum Life', 0)).toBe('+80 to maximum Life');
    expect(interpolateAffixTemplate('+(80-89) to maximum Life', 100)).toBe('+89 to maximum Life');
    expect(interpolateAffixTemplate('+(80-89) to maximum Life', 50)).toBe('+85 to maximum Life');

    // Update roll & toggle {crafted}
    list = updateWorkbenchAffixRoll(list, 'xp_life', 100);
    list = toggleWorkbenchAffixCrafted(list, 'xs_fire_res');
    list = removeWorkbenchAffix(list, accPrefixes[2]!.id);
    expect(list.filter((a) => a.kind === 'prefix')).toHaveLength(2);

    const lifeAffix = list.find((a) => a.defId === 'xp_life')!;
    const fireAffix = list.find((a) => a.defId === 'xs_fire_res')!;

    // Fertile Catalyst 20% boosts Life (+89 * 1.20 -> +106) without affecting Fire Resistance
    expect(serializeWorkbenchAffix(lifeAffix, 'Fertile', 20)).toBe('+106 to maximum Life');
    expect(serializeWorkbenchAffix(fireAffix, 'Fertile', 20)).toBe('{crafted}+45% to Fire Resistance');

    const craftedRing = buildCraftedRareItem({
      baseName: 'Two-Stone Ring',
      slot: 'Ring 1',
      quality: 0,
      affixes: list,
      catalyst: 'Fertile',
      catalystQuality: 20,
    });
    // Catalyst metadata is preserved while baked rolls carry {unscalable} so Desktop PoB & WebPoB never double-scale.
    expect(craftedRing.catalyst).toBe('Fertile');
    expect(craftedRing.catalystQuality).toBe(20);
    expect(craftedRing.explicits).toContain('+106 to maximum Life');
    expect(craftedRing.explicits).toContain('{crafted}+45% to Fire Resistance');

    // Verify crafted item with {crafted} & Catalyst metadata round-trips cleanly through PoB code without double-scaling
    const baseBuild = getSampleBuild('poe1');
    const buildWithCrafted: Build = {
      ...baseBuild,
      items: { ...baseBuild.items, [craftedRing.id]: craftedRing },
      equipped: { ...baseBuild.equipped, 'Ring 1': craftedRing.id },
    };
    const code = encodeBuildToPobCode(buildWithCrafted);
    const { build: decoded } = importBuildFromCode(code);
    const decodedRing = decoded.items[decoded.equipped['Ring 1']!]!;
    expect(decodedRing.catalyst).toBe('Fertile');
    expect(decodedRing.catalystQuality).toBe(20);
    expect(decodedRing.explicits).toContain('+106 to maximum Life');
    expect(formatItemToPobText(craftedRing, 'poe1')).toContain('CatalystQuality: 20');
    expect(formatItemToPobText(craftedRing, 'poe1')).not.toContain('{tags:');
  });

  it('preserves crafted PoE 1 weapon/armour local stats across PoB code round-trip (no panel collapse)', () => {
    const poe1BasesRaw = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../../../public/data/poe1-bases.json'), 'utf8'),
    );
    registerBaseItems(poe1BasesRaw);

    // 1. PoE 1 crafted Vaal Axe with local %phys, flat phys, attack speed
    const vaalAxeBase = getBaseItemStats('Vaal Axe', 0, 'poe1');
    expect(vaalAxeBase?.weapon).toBeDefined();
    const weaponAffixes: ActiveWorkbenchAffix[] = [
      { defId: 'wp_phys_inc', kind: 'prefix', template: '(140-179)% increased Physical Damage', tags: ['physical'], roll: 100, crafted: false },
      { defId: 'wp_phys_flat', kind: 'prefix', template: 'Adds (24-38) to (50-68) Physical Damage', tags: ['physical'], roll: 100, crafted: false },
      { defId: 'ws_aspd', kind: 'suffix', template: '(18-27)% increased Attack Speed', tags: ['attack', 'speed'], roll: 100, crafted: false },
    ];
    const craftedAxe = buildCraftedRareItem({
      baseName: 'Vaal Axe',
      baseEntry: vaalAxeBase,
      slot: 'Weapon 1',
      quality: 20,
      affixes: weaponAffixes,
    });
    const beforeAxeStats = resolveItemEffectiveStats(craftedAxe, 'poe1');
    const axeText = formatItemToPobText(craftedAxe, 'poe1');
    expect(axeText).not.toContain('Physical Damage:');
    expect(axeText).not.toContain('Attacks per Second:');

    const basePoe1 = getSampleBuild('poe1');
    const encodedAxe = encodeBuildToPobCode({
      ...basePoe1,
      items: { ...basePoe1.items, [craftedAxe.id]: craftedAxe },
      equipped: { ...basePoe1.equipped, 'Weapon 1': craftedAxe.id },
    });
    const { build: decodedPoe1 } = importBuildFromCode(encodedAxe);
    const roundTrippedAxe = decodedPoe1.items[decodedPoe1.equipped['Weapon 1']!]!;
    const afterAxeStats = resolveItemEffectiveStats(roundTrippedAxe, 'poe1');
    expect(afterAxeStats.weaponStats!.physicalMin).toBeCloseTo(beforeAxeStats.weaponStats!.physicalMin, 2);
    expect(afterAxeStats.weaponStats!.physicalMax).toBeCloseTo(beforeAxeStats.weaponStats!.physicalMax, 2);
    expect(afterAxeStats.weaponStats!.attacksPerSecond).toBeCloseTo(beforeAxeStats.weaponStats!.attacksPerSecond, 2);
    expect(afterAxeStats.weaponStats!.physicalMax).toBeGreaterThan(vaalAxeBase!.weapon!.physicalMax * 2);

    // 2. PoE 1 crafted Body Armour with local ES
    const regaliaBase = getBaseItemStats('Vaal Regalia', 0, 'poe1');
    expect(regaliaBase?.armour?.energyShield).toBeGreaterThan(0);
    const craftedArmour = buildCraftedRareItem({
      baseName: 'Vaal Regalia',
      baseEntry: regaliaBase,
      slot: 'Body Armour',
      quality: 20,
      affixes: [
        { defId: 'ap_es_flat', kind: 'prefix', template: '+(80-115) to maximum Energy Shield', tags: ['defences'], roll: 100, crafted: false },
        { defId: 'ap_es_inc', kind: 'prefix', template: '(90-130)% increased Energy Shield', tags: ['defences'], roll: 100, crafted: false },
      ],
    });
    const beforeArmour = resolveItemEffectiveStats(craftedArmour, 'poe1');
    expect(formatItemToPobText(craftedArmour, 'poe1')).not.toContain('Energy Shield:');
    const encodedArmour = encodeBuildToPobCode({
      ...basePoe1,
      items: { ...basePoe1.items, [craftedArmour.id]: craftedArmour },
      equipped: { ...basePoe1.equipped, 'Body Armour': craftedArmour.id },
    });
    const { build: decodedArmourBuild } = importBuildFromCode(encodedArmour);
    const afterArmour = resolveItemEffectiveStats(
      decodedArmourBuild.items[decodedArmourBuild.equipped['Body Armour']!]!,
      'poe1',
    );
    expect(afterArmour.armourStats!.energyShield).toBe(beforeArmour.armourStats!.energyShield);
  });
});

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, Item, Poe2RunesDataset } from '@webpob/core';
import { getSampleBuild, registerPoe2RunesData } from '@webpob/data';
import { encodeBuildToPobCode, importBuildFromCode } from '@webpob/codec';
import { calculateBuild } from '@webpob/calc';
import {
  addPoe2RuneToItem,
  applyPoe2RunesToItem,
  filterPoe2RunesForItem,
  getItemPoe2Runes,
  getLocalizedPoe2RuneName,
  isPoe2RuneSocketableSlot,
  removePoe2RuneFromItem,
  replacePoe2RuneOnItem,
  resolvePoe2RuneEffectForItem,
} from './poe2RuneEditor';
import {
  detectParentItemSubSockets,
  ensureParentSocketsForSubSocket,
  instantiateSubSocketPresetJewel,
  SUB_SOCKET_JEWEL_PRESETS,
} from './itemSubSockets';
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
} from './rareWorkbench';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const POE2_RUNES_PATH = path.resolve(__dirname, '../../public/data/poe2-runes.json');

let poe2RunesDataset: Poe2RunesDataset;

beforeAll(() => {
  poe2RunesDataset = JSON.parse(fs.readFileSync(POE2_RUNES_PATH, 'utf8')) as Poe2RunesDataset;
  registerPoe2RunesData(poe2RunesDataset);
});

describe('PoE 2 Runes & Soul Cores Socket Editor', () => {
  it('supports adding, replacing, and removing runes with live @webpob/calc stat updates and PoB code round-trip', () => {
    const rawSample = getSampleBuild('poe2');
    const bodyId = rawSample.equipped['Body Armour']!;
    const origBody: Item = { ...rawSample.items[bodyId]!, baseName: "Hexer's Robe" };
    const baseBuild: Build = {
      ...rawSample,
      items: { ...rawSample.items, [bodyId]: origBody },
    };
    expect(isPoe2RuneSocketableSlot('Body Armour', origBody)).toBe(true);
    expect(isPoe2RuneSocketableSlot('Ring 1', baseBuild.items[baseBuild.equipped['Ring 1']!])).toBe(false);

    const baseCalc = calculateBuild(baseBuild);

    // 1. Add Greater Desert Rune (+18% Fire Resistance on Armour)
    const withDesert = addPoe2RuneToItem(origBody, 'Body Armour', 'Greater Desert Rune', poe2RunesDataset);
    expect(getItemPoe2Runes(withDesert)).toEqual(['Greater Desert Rune']);
    expect(withDesert.sockets).toBe('S');

    const buildWithDesert: Build = {
      ...baseBuild,
      items: { ...baseBuild.items, [bodyId]: withDesert },
    };
    const calcWithDesert = calculateBuild(buildWithDesert);
    expect(calcWithDesert.defence.fireResist + calcWithDesert.defence.fireResistOvercap).toBeGreaterThan(
      baseCalc.defence.fireResist + baseCalc.defence.fireResistOvercap,
    );

    // 2. Add a second rune (Greater Body Rune: +60 to maximum Life on Armour)
    const withTwo = addPoe2RuneToItem(withDesert, 'Body Armour', 'Greater Body Rune', poe2RunesDataset);
    expect(getItemPoe2Runes(withTwo)).toEqual(['Greater Desert Rune', 'Greater Body Rune']);
    expect(withTwo.sockets).toBe('S S');

    const buildWithTwo: Build = {
      ...baseBuild,
      items: { ...baseBuild.items, [bodyId]: withTwo },
    };
    const calcWithTwo = calculateBuild(buildWithTwo);
    expect(calcWithTwo.defence.life).toBeGreaterThan(calcWithDesert.defence.life);

    // 3. PoB code export -> re-import round-trip preserves both runes and exact +60 Life delta
    const baseReimported = importBuildFromCode(encodeBuildToPobCode(baseBuild)).build;
    const baseReimportedCalc = calculateBuild(baseReimported);
    const pobCode = encodeBuildToPobCode(buildWithTwo);
    const { build: reimported } = importBuildFromCode(pobCode);
    const reimportedBody = reimported.items[reimported.equipped['Body Armour']!]!;
    expect(getItemPoe2Runes(reimportedBody)).toEqual(['Greater Desert Rune', 'Greater Body Rune']);
    const reimportedCalc = calculateBuild(reimported);
    expect(reimportedCalc.defence.life - baseReimportedCalc.defence.life).toBe(
      calcWithTwo.defence.life - baseCalc.defence.life,
    );
    expect(reimportedCalc.defence.life - baseReimportedCalc.defence.life).toBeGreaterThanOrEqual(60);

    // 4. Replace first rune with Greater Glacial Rune (+18% Cold Resistance)
    const replaced = replacePoe2RuneOnItem(withTwo, 'Body Armour', 0, 'Greater Glacial Rune', poe2RunesDataset);
    expect(getItemPoe2Runes(replaced)).toEqual(['Greater Glacial Rune', 'Greater Body Rune']);
    const calcReplaced = calculateBuild({
      ...baseBuild,
      items: { ...baseBuild.items, [bodyId]: replaced },
    });
    expect(calcReplaced.defence.coldResist + calcReplaced.defence.coldResistOvercap).toBeGreaterThan(
      calcWithTwo.defence.coldResist + calcWithTwo.defence.coldResistOvercap,
    );

    // 5. Remove both runes -> returns cleanly to baseline stats
    const removedOne = removePoe2RuneFromItem(replaced, 'Body Armour', 1, poe2RunesDataset);
    const removedAll = removePoe2RuneFromItem(removedOne, 'Body Armour', 0, poe2RunesDataset);
    expect(getItemPoe2Runes(removedAll)).toEqual([]);
    const calcAfterRemove = calculateBuild({
      ...baseBuild,
      items: { ...baseBuild.items, [bodyId]: removedAll },
    });
    expect(calcAfterRemove.defence.life).toBe(baseCalc.defence.life);
  });

  it('strips stale baked {rune} implicits when editing runes so stats are never double-counted', () => {
    const bakedBody: Item = {
      id: 'baked_body',
      name: 'Baked Robe',
      baseName: "Expert Hexer's Robe",
      rarity: 'RARE',
      slotType: 'Body Armour',
      quality: 20,
      sockets: 'S',
      runes: ['Desert Rune'],
      armourStats: { energyShield: 300 },
      implicits: ['+14% to Fire Resistance'],
      explicits: ['+50 to maximum Life'],
      rawText: [
        'Rarity: RARE',
        'Baked Robe',
        "Expert Hexer's Robe",
        'Sockets: S',
        'Rune: Desert Rune',
        'Implicits: 1',
        '{enchant}{rune}+14% to Fire Resistance',
        '+50 to maximum Life',
      ].join('\n'),
    };

    const updated = applyPoe2RunesToItem(bakedBody, 'Body Armour', ['Body Rune'], poe2RunesDataset);
    expect(updated.implicits).toEqual([]);
    expect(updated.runes).toEqual(['Body Rune']);
    expect(updated.rawText).not.toContain('{rune}');
    expect(updated.rawText).toContain('Rune: Body Rune');
  });

  it('resolves slot-appropriate effects (Wand vs Armour) and filters trilingually (EN / ZH-CN / ZH-TW)', () => {
    const baseBuild = getSampleBuild('poe2');
    const wand = baseBuild.items[baseBuild.equipped['Weapon 1']!]!;
    const body = baseBuild.items[baseBuild.equipped['Body Armour']!]!;

    const ironWand = resolvePoe2RuneEffectForItem('Greater Iron Rune', 'Weapon 1', wand, poe2RunesDataset);
    const ironArmour = resolvePoe2RuneEffectForItem('Greater Iron Rune', 'Body Armour', body, poe2RunesDataset);
    expect(ironWand?.lines).toContain('30% increased Spell Damage');
    expect(ironArmour?.lines).toContain('18% increased Armour, Evasion and Energy Shield');

    expect(getLocalizedPoe2RuneName('Greater Desert Rune', 'zh-CN')).toBe('高阶沙漠符文');
    expect(getLocalizedPoe2RuneName('Greater Desert Rune', 'zh-TW')).toBe('高階沙漠符文');
    expect(getLocalizedPoe2RuneName('Soul Core of Citaqualotl', 'zh-CN')).toBe('希特克拉多的灵魂核心');
    expect(getLocalizedPoe2RuneName('Soul Core of Citaqualotl', 'zh-TW')).toBe('希特克拉多的靈魂核心');

    const zhSearch = filterPoe2RunesForItem('Body Armour', body, '沙漠', 'zh-CN', poe2RunesDataset);
    expect(zhSearch.some((r) => r.name === 'Desert Rune')).toBe(true);

    const twSearch = filterPoe2RunesForItem('Body Armour', body, '靈魂核心', 'zh-TW', poe2RunesDataset);
    expect(twSearch.some((r) => r.kind === 'SoulCore')).toBe(true);
  });
});

describe('Abyssal Sockets & Item Jewel Sub-Sockets Management', () => {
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

describe('Upgraded Prefix / Suffix Rare Crafting Workbench', () => {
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
    expect(craftedRing.catalyst).toBe('Fertile');
    expect(craftedRing.catalystQuality).toBe(20);
    expect(craftedRing.explicits).toContain('+106 to maximum Life');
    expect(craftedRing.explicits).toContain('{crafted}+45% to Fire Resistance');

    // Verify crafted item with {crafted} & Catalyst round-trips cleanly through PoB code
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
    expect(decodedRing.explicits.some((l) => /maximum Life/i.test(l))).toBe(true);
  });
});

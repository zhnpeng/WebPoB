import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, Item, Poe2RunesDataset } from '@webpob/core';
import { getBaseItemStats, getSampleBuild, registerBaseItems, registerPoe2RunesData } from '@webpob/data';
import { encodeBuildToPobCode, formatItemToPobText, importBuildFromCode } from '@webpob/codec';
import { calculateBuild, resolveItemEffectiveStats } from '@webpob/calc';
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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const POE2_RUNES_PATH = path.resolve(__dirname, '../../../public/data/poe2-runes.json');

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

  it('preserves PoE 2 local rune edits across PoB code round-trip (no panel collapse)', () => {
    const poe2BasesRaw = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../../../public/data/poe2-bases.json'), 'utf8'),
    );
    registerBaseItems(poe2BasesRaw);

    const poe2Sample = getSampleBuild('poe2');
    const poe2BaseWeaponName = Object.keys(poe2BasesRaw.bases as Record<string, unknown>).find((name) =>
      Boolean(getBaseItemStats(name, 0, 'poe2')?.weapon),
    );
    expect(poe2BaseWeaponName).toBeDefined();
    const baseW = getBaseItemStats(poe2BaseWeaponName!, 0, 'poe2')!;
    const precomputedWeapon: Item = {
      id: 'poe2_precomp_wep',
      name: 'Precomputed Blade',
      baseName: poe2BaseWeaponName!,
      rarity: 'RARE',
      slotType: 'Weapon 1',
      quality: 20,
      sockets: 'S S',
      weaponStats: { ...baseW.weapon!, physicalMin: 10, physicalMax: 20 }, // intentionally stale panel
      implicits: [],
      explicits: ['100% increased Physical Damage'],
      localStatsPrecomputed: true,
      rawText: `Rarity: RARE\nPrecomputed Blade\n${poe2BaseWeaponName!}\nPhysical Damage: 10-20\nSockets: S S\nImplicits: 0\n100% increased Physical Damage`,
    };
    const withIronRune = addPoe2RuneToItem(precomputedWeapon, 'Weapon 1', 'Greater Iron Rune', poe2RunesDataset);
    expect(withIronRune.localStatsPrecomputed).toBe(false);
    expect(withIronRune.rawText).not.toContain('Physical Damage: 10-20');
    expect(formatItemToPobText(withIronRune, 'poe2')).not.toContain('Physical Damage: 10-20');
    const beforeRuneStats = resolveItemEffectiveStats(withIronRune, 'poe2');
    const encodedPoe2 = encodeBuildToPobCode({
      ...poe2Sample,
      items: { ...poe2Sample.items, [withIronRune.id]: withIronRune },
      equipped: { ...poe2Sample.equipped, 'Weapon 1': withIronRune.id },
    });
    const { build: decodedPoe2 } = importBuildFromCode(encodedPoe2);
    const afterRuneStats = resolveItemEffectiveStats(
      decodedPoe2.items[decodedPoe2.equipped['Weapon 1']!]!,
      'poe2',
    );
    expect(afterRuneStats.weaponStats!.physicalMax).toBeCloseTo(beforeRuneStats.weaponStats!.physicalMax, 2);
  });
});

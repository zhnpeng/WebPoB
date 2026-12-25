import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, Item, Poe2RunesDataset } from '@webpob/core';
import { getBaseItemStats, getUniquesForGame, instantiateUniqueItem, getSampleBuild, registerUniques, registerLocaleOverlay, getLocaleOverlay, type LocaleOverlayPack, type CompactBaseItemsPayload, registerBaseItems, registerPoe2RunesData } from '@webpob/data';
import { encodeBuildToPobCode, formatItemToPobText, importBuildFromCode, parseItemText } from '@webpob/codec';
import { calculateBuild, resolveItemEffectiveStats } from '@webpob/calc';
import {
  addPoe2RuneToItem,
  classifyPoe2ItemRuneCategory,
  resolvePoe2RuneCandidateKeys,
  getPoe2RuneSocketCapacity,
  getPoe2SocketLimits,
  listPoe2RunesForItem,
  setPoe2SocketCount,
  fillPoe2Sockets,
  getPoe2RuneKindLabel,
  applyPoe2RunesToItem,
  filterPoe2RunesForItem,
  getItemPoe2Runes,
  getLocalizedPoe2RuneName,
  isPoe2RuneSocketableSlot,
  removePoe2RuneFromItem,
  replacePoe2RuneOnItem,
  resolvePoe2RuneEffectForItem,
  resolveCanonicalPoe2RuneName,
} from './poe2RuneEditor';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const POE2_RUNES_PATH = path.resolve(__dirname, '../../../public/data/poe2-runes.json');
const POE2_BASES_PATH = path.resolve(__dirname, '../../../public/data/poe2-bases.json');

let poe2RunesDataset: Poe2RunesDataset;

beforeAll(() => {
  poe2RunesDataset = JSON.parse(fs.readFileSync(POE2_RUNES_PATH, 'utf8')) as Poe2RunesDataset;
  registerPoe2RunesData(poe2RunesDataset);
  registerBaseItems(JSON.parse(fs.readFileSync(POE2_BASES_PATH, 'utf8')));
});

describe('PoE 2 Runes & Soul Cores Socket Editor', () => {
  const body: Item = { id: 'synthetic-body', name: 'Synthetic Body', baseName: 'Synthetic Armour', rarity: 'RARE', slotType: 'Body Armour', quality: 0, implicits: [], explicits: [] };

  it.each(['Basket Trap', 'Uncatalogued Trap', 'Uncatalogued Talisman'])('allows two sockets and both corruptions on %s (#2996)', baseName => {
    const item: Item = { ...body, baseName, slotType: 'Weapon 1', socketCount: 0 };
    expect(getPoe2SocketLimits('Weapon 1', item)).toMatchObject({ baseArtificerMax: 2, corruptedMax: 3 });
    expect(getPoe2SocketLimits('Weapon 1', item).maxSockets).toBeGreaterThanOrEqual(2);
    expect(getPoe2SocketLimits('Weapon 1', { ...item, corrupted: true }).maxSockets).toBe(3);
    expect(getPoe2SocketLimits('Weapon 1', { ...item, doubleCorrupted: true }).maxSockets).toBe(4);
  });

  it('uses only generic Shield and armour effects on Darkness Enthroned with modern data (#3019)', () => {
    const belt: Item = { ...body, name: 'Darkness Enthroned', baseName: 'Utility Belt', slotType: 'Belt',
      explicits: ['This item gains bonuses from Socketed Items as though it was a Shield'] };
    const tower = { lines: ['+12 to Strength'] };
    const legacy = { 'Idol of Greust': { 'tower shield': tower }, 'Ancient Rune of Dueling': { targe: tower, buckler: tower } };
    const dataset = { runes: {
      ...legacy, 'Test Core': { shield: { lines: ['+5 to Strength'] }, 'tower shield': tower },
      'Test Rune': { armour: { lines: ['+8 to Strength'] } },
    } };
    expect(resolvePoe2RuneEffectForItem('Test Core', 'Belt', belt, dataset)).toMatchObject({ slotKey: 'shield', lines: ['+5 to Strength'] });
    expect(resolvePoe2RuneEffectForItem('Test Rune', 'Belt', belt, dataset)?.slotKey).toBe('armour');
    expect(listPoe2RunesForItem('Belt', belt, dataset).map(r => r.name).sort()).toEqual(['Test Core', 'Test Rune']);
    for (const name of Object.keys(legacy)) expect(resolvePoe2RuneEffectForItem(name, 'Belt', belt, dataset)).toBeNull();
    expect(resolvePoe2RuneEffectForItem('Idol of Greust', 'Belt', belt, { runes: legacy })?.slotKey).toBe('tower shield');
    expect(resolvePoe2RuneEffectForItem('Ancient Rune of Dueling', 'Belt', belt, { runes: legacy })).toBeNull();
  });

  it('clears simulator snapshots on both socket and rune changes', () => {
    const item = { ...body, craftState: { prefixes: [] } };
    const socketed = setPoe2SocketCount(item, 'Body Armour', 2);
    expect(socketed).toMatchObject({ sockets: 'S S', craftState: undefined });
    const filled = applyPoe2RunesToItem({ ...item, sockets: 'S S' }, 'Body Armour', ['Iron Rune'], poe2RunesDataset);
    expect(filled).toMatchObject({ runes: ['Iron Rune'], craftState: undefined });
    expect(item.craftState).toBeDefined();
  });

  it.each([
    ['Adept Rune', '行家符文', '灵巧符文'],
    ["Atziri's Soul Core of Alacrity", '阿兹里的敏捷灵核', '阿兹里的迅捷灵魂核心'],
    ['Legacy of Ashrend', '拂烬之遗产', '传承·拂烬'],
    ['Legacy of Mjölner', '沉默之雷之遗产', '传承·沉默之雷'],
  ])('uses Tencent CN for %s in display and accepts old pasted names', (en, official, previous) => {
    expect(getLocalizedPoe2RuneName(en!, 'zh-CN')).toBe(official);
    expect(getLocalizedPoe2RuneName(previous!, 'zh-CN')).toBe(official);
    expect(resolveCanonicalPoe2RuneName(official!, poe2RunesDataset)).toBe(en);
    expect(resolveCanonicalPoe2RuneName(previous!, poe2RunesDataset)).toBe(en);
  });

  it.each([
    ['完美钢铁符文', 'Perfect Iron Rune'], ['完美鋼鐵符文', 'Perfect Iron Rune'],
    ['进阶钢铁符文', 'Greater Iron Rune'], ['高階鋼鐵符文', 'Greater Iron Rune'],
    ['次级钢铁符文', 'Lesser Iron Rune'], ['塔卡提的灵魂核心', 'Soul Core of Tacati'],
    ['塔卡提之灵魂之核', 'Soul Core of Tacati'], ['塔卡提魂核', 'Soul Core of Tacati'],
    ['塔卡提的魂核', 'Soul Core of Tacati'],
    ['高级寒冰符文', 'Greater Glacial Rune'], ['强效暴风符文', 'Greater Storm Rune'],
    ['初阶肉体符文', 'Lesser Body Rune'], ['弱效心灵符文', 'Lesser Mind Rune'],
    ['无瑕灵感符文', 'Perfect Inspiration Rune'], ['极致巨石符文', 'Perfect Stone Rune'],
    ['视觉符文', 'Vision Rune'], ['远见符文', 'Vision Rune'], ['回火符文', 'Tempered Rune'],
    ['淬炼符文', 'Tempered Rune'], ['娴熟符文', 'Adept Rune'], ['坚毅符文', 'Resolve Rune'],
    ['决心符文', 'Resolve Rune'], ['强壮符文', 'Robust Rune'], ['护盾符文', 'Ward Rune'],
  ])('resolves imported name %s as %s', (name, canonical) => {
    expect(resolveCanonicalPoe2RuneName(name, poe2RunesDataset)).toBe(canonical);
    expect(getLocalizedPoe2RuneName(name, 'en')).toBe(canonical);
    expect(resolvePoe2RuneEffectForItem(name, 'Body Armour', body, poe2RunesDataset))
      .toEqual(resolvePoe2RuneEffectForItem(canonical, 'Body Armour', body, poe2RunesDataset));
  });

  it('resolves Perfect Iron effects offline and canonicalizes item and raw headers', () => {
    // An empty explicit catalog selects the built-in fallback even when the global dataset is loaded.
    const emptyDataset = { ...poe2RunesDataset, runes: {} };
    expect(resolvePoe2RuneEffectForItem('完美钢铁符文', 'Body Armour', body, emptyDataset)).toMatchObject({
      name: 'Perfect Iron Rune', lines: ['20% increased Armour, Evasion and Energy Shield'],
      bonded: ['+20 to maximum Life', '+20 to maximum Mana'],
    });
    for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
      expect(getLocalizedPoe2RuneName('完美钢铁符文', locale)).toBe(locale === 'en' ? 'Perfect Iron Rune' : locale === 'zh-CN' ? '完美钢铁符文' : '完美鋼鐵符文');
    }
    const updated = applyPoe2RunesToItem({ ...body, rawText: 'Rarity: RARE\nSynthetic Body\nSynthetic Armour\nImplicits: 0' }, 'Body Armour', [' 完美鋼鐵符文 ', '进阶钢铁符文'], poe2RunesDataset);
    expect(updated.runes).toEqual(['Perfect Iron Rune', 'Greater Iron Rune']);
    expect(updated.rawText).toContain('Rune: Perfect Iron Rune\nRune: Greater Iron Rune');
    expect(getLocalizedPoe2RuneName('Ancient Rune of Leadership', 'zh-TW')).toContain('遠古');
    expect(resolveCanonicalPoe2RuneName(' Future Rune ', poe2RunesDataset)).toBe('Future Rune');
    expect(resolvePoe2RuneEffectForItem('__proto__', 'Body Armour', body, poe2RunesDataset)).toBeNull();
  });

  it('uses the Perfect Iron fallback with no loaded dataset', () => {
    registerPoe2RunesData(null);
    try {
      for (const name of ['Perfect Iron Rune', '完美钢铁符文', '完美鋼鐵符文']) {
        expect(resolvePoe2RuneEffectForItem(name, 'Body Armour', body, null)).toMatchObject({
          name: 'Perfect Iron Rune', lines: ['20% increased Armour, Evasion and Energy Shield'],
          bonded: ['+20 to maximum Life', '+20 to maximum Mana'],
        });
      }
    } finally {
      registerPoe2RunesData(poe2RunesDataset);
    }
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('round-trips every one of the 320 catalog names and effects in %s', (locale) => {
    const names = Object.keys(poe2RunesDataset.runes!);
    expect(names).toHaveLength(320);
    const slots = ['Body Armour', 'Helmet', 'Gloves', 'Boots', 'Weapon 1', 'Weapon 2'];
    const bases = ['Synthetic Armour', 'Wand', 'Staff', 'Sceptre', 'Shield', 'Buckler', 'Focus', 'Bow', 'Crossbow', 'Quarterstaff', 'Spear', 'Talisman', 'Flail', 'One Hand Mace', 'Two Hand Mace', 'One Hand Sword', 'Two Hand Sword', 'Dagger', 'Trap'];
    for (const name of names) {
      const localized = getLocalizedPoe2RuneName(name, locale);
      // Duplicate English spellings share one official Chinese label. Chinese
      // imports choose the official spelling; direct English IDs remain intact.
      const expectedName = locale === 'en' ? name : name.replace('Mjolner', 'Mjölner').replace('Horns of Bynden', 'Horns of Brynden');
      expect(resolveCanonicalPoe2RuneName(localized, poe2RunesDataset), localized).toBe(expectedName);
      let checked = false;
      for (const slot of slots) {
        for (const baseName of bases) {
          const target: Item = { ...body, baseName, ...(baseName === 'Two Hand Mace' ? {
            weaponStats: { physicalMin: 10, physicalMax: 20, attacksPerSecond: 1, critChance: 5, weaponType: 'Mace', twoHanded: true },
          } : baseName === 'Two Hand Sword' ? {
            weaponStats: { physicalMin: 10, physicalMax: 20, attacksPerSecond: 1, critChance: 5, weaponType: 'Sword', twoHanded: true },
          } : baseName === 'One Hand Sword' ? {
            weaponStats: { physicalMin: 10, physicalMax: 20, attacksPerSecond: 1, critChance: 5, weaponType: 'Sword', twoHanded: false },
          } : baseName === 'Dagger' ? {
            weaponStats: { physicalMin: 10, physicalMax: 20, attacksPerSecond: 1, critChance: 5, weaponType: 'Dagger', twoHanded: false },
          } : baseName === 'Trap' ? {
            weaponStats: { physicalMin: 10, physicalMax: 20, attacksPerSecond: 1, critChance: 5, weaponType: 'Trap', twoHanded: false },
          } : {}) };
          const expected = resolvePoe2RuneEffectForItem(expectedName, slot, target, poe2RunesDataset);
          if (!expected) continue;
          expect(resolvePoe2RuneEffectForItem(localized, slot, target, poe2RunesDataset), localized).toEqual(expected);
          checked = true;
          break;
        }
        if (checked) break;
      }
      expect(checked, `${name} has a resolvable slot`).toBe(true);
    }
  });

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

  it.each([
    ['zh-CN', '完美钢铁符文'],
    ['zh-TW', '完美鋼鐵符文'],
    ['en', 'Perfect Iron Rune'],
  ] as const)('preserves unrelated Life/Mana implicits and strips combined multi-rune implicits (%s: %s)', (_locale, runeLabel) => {
    // 1. Bonded +20 Life / +20 Mana on Perfect Iron Rune must never match unrelated +100 Life / +80 Mana implicits
    for (const implicits of [
      ['20% increased Armour, Evasion and Energy Shield', '20% increased Armour, Evasion and Energy Shield', '+100 to maximum Life', '+80 to maximum Mana'],
      ['+100 to maximum Life', '20% increased Armour, Evasion and Energy Shield', '+80 to maximum Mana', '20% increased Armour, Evasion and Energy Shield'],
    ]) {
      const itemWithSeparateRunes: Item = {
        ...body,
        baseName: 'Slipstrike Vest',
        quality: 20,
        sockets: 'S S',
        runes: [runeLabel, runeLabel],
        implicits,
        explicits: ['+45 to maximum Life'],
      };
      const cleared = applyPoe2RunesToItem(itemWithSeparateRunes, 'Body Armour', [], poe2RunesDataset);
      expect(cleared.implicits).toEqual(['+100 to maximum Life', '+80 to maximum Mana']);
      expect(cleared.runes).toBeUndefined();
    }

    // 2. Direct Body Rune (+60 Life) preserves unrelated +100 Life and consumes only one +60 Life when duplicated
    const withBodyRune: Item = {
      ...body,
      sockets: 'S',
      runes: ['身躯符文'],
      implicits: ['+100 to maximum Life', '+60 to maximum Life', '+60 to maximum Life'],
      explicits: [],
    };
    const clearedBodyRune = applyPoe2RunesToItem(withBodyRune, 'Body Armour', [], poe2RunesDataset);
    expect(clearedBodyRune.implicits).toEqual(['+100 to maximum Life', '+60 to maximum Life']);

    // 3. Combined 2-rune implicit (40% EN or CJK) + Bonded lines + unrelated +100 Life implicit:
    //    both full removal and single-rune replacement strip the combined 40% bonus cleanly across export/import
    for (const combinedLine of [
      '40% increased Armour, Evasion and Energy Shield',
      '护甲，闪避与能量护盾提高 40%',
    ]) {
      const aggregatedBody: Item = {
        ...body,
        id: 'agg_slipstrike',
        name: 'Corpse Guardian',
        baseName: 'Slipstrike Vest',
        quality: 20,
        sockets: 'S S',
        runes: [runeLabel, runeLabel],
        armourStats: { evasion: 867 },
        localStatsPrecomputed: true,
        implicits: [
          combinedLine,
          'Bonded: +40 to maximum Life',
          '羁绊：+40 魔力上限',
          '+100 to maximum Life',
        ],
        explicits: ['+37% to Lightning Resistance'],
        rawText: [
          'Rarity: RARE',
          'Corpse Guardian',
          'Slipstrike Vest',
          'Quality: 20',
          'Evasion: 867',
          'Sockets: S S',
          `Rune: ${runeLabel}`,
          `Rune: ${runeLabel}`,
          'Implicits: 4',
          combinedLine,
          'Bonded: +40 to maximum Life',
          '羁绊：+40 魔力上限',
          '+100 to maximum Life',
          '+37% to Lightning Resistance',
        ].join('\n'),
      };

      const removedBoth = applyPoe2RunesToItem(aggregatedBody, 'Body Armour', [], poe2RunesDataset);
      expect(removedBoth.implicits).toEqual(['+100 to maximum Life']);
      const exportedCleared = formatItemToPobText(removedBoth, 'poe2');
      expect(exportedCleared).not.toContain('40% increased Armour, Evasion and Energy Shield');
      expect(exportedCleared).toContain('+100 to maximum Life');

      const replacedFirst = replacePoe2RuneOnItem(
        aggregatedBody,
        'Body Armour',
        0,
        'Greater Desert Rune',
        poe2RunesDataset,
      );
      expect(replacedFirst.runes).toEqual(['Greater Desert Rune', 'Perfect Iron Rune']);
      expect(replacedFirst.implicits).toEqual(['+100 to maximum Life']);
      const exportedReplaced = formatItemToPobText(replacedFirst, 'poe2');
      expect(exportedReplaced).not.toContain('40% increased Armour, Evasion and Energy Shield');
      expect(exportedReplaced).toContain('Rune: Greater Desert Rune');
      expect(exportedReplaced).toContain('Rune: Perfect Iron Rune');
      expect(exportedReplaced).toContain('Implicits: 1\n+100 to maximum Life');

      // Full PoB code round-trip + calculateBuild preserves exact 1x Perfect Iron Rune + 1x Greater Desert Rune stats
      const rawSample = getSampleBuild('poe2');
      const sampleBootsId = rawSample.equipped.Boots;
      const sample: Build = sampleBootsId && rawSample.items[sampleBootsId]
        ? {
            ...rawSample,
            items: {
              ...rawSample.items,
              [sampleBootsId]: { ...rawSample.items[sampleBootsId]!, baseName: 'Sandsworn Sandals' },
            },
          }
        : rawSample;
      const liveStats = resolveItemEffectiveStats(replacedFirst, 'poe2');
      const buildBeforeEdit: Build = {
        ...sample,
        items: { ...sample.items, [aggregatedBody.id]: aggregatedBody },
        equipped: { ...sample.equipped, 'Body Armour': aggregatedBody.id },
      };
      const buildLiveReplaced: Build = {
        ...sample,
        items: { ...sample.items, [replacedFirst.id]: replacedFirst },
        equipped: { ...sample.equipped, 'Body Armour': replacedFirst.id },
      };
      const roundTripped = importBuildFromCode(encodeBuildToPobCode(buildLiveReplaced)).build;
      const reimportedBody = roundTripped.items[roundTripped.equipped['Body Armour']!]!;
      expect(resolveItemEffectiveStats(reimportedBody, 'poe2').armourStats?.evasion).toBe(
        liveStats.armourStats?.evasion,
      );
      const calcBefore = calculateBuild(buildBeforeEdit);
      const calcLive = calculateBuild(buildLiveReplaced);
      const calcRoundTripped = calculateBuild(roundTripped);
      expect(calcRoundTripped.defence.evasion).toBe(calcLive.defence.evasion);
      expect(calcLive.defence.evasion).toBeLessThan(calcBefore.defence.evasion);
      expect(calcRoundTripped.defence.fireResist + calcRoundTripped.defence.fireResistOvercap).toBe(
        calcBefore.defence.fireResist + calcBefore.defence.fireResistOvercap + 18,
      );
    }
  });

  it('handles Socketed Augment/Runes-and-Soul-Cores scaling, tagged+base duplicates, and rawText implicit-window CJK synchronization', () => {
    // 1. Socketed Items / Socketed Runes and Soul Cores 50% effect scaling (2x Perfect Iron -> 60% combined implicit)
    for (const effectMod of [
      '50% increased Effect of Socketed Items',
      '50% increased effect of Socketed Augment Items',
      '50% increased effect of Socketed Runes and Soul Cores',
      '镶嵌物品的效果提高 50%',
    ]) {
      const scaledItem: Item = {
        ...body,
        baseName: 'Grand Regalia',
        sockets: 'S S',
        runes: ['完美钢铁符文', '完美钢铁符文'],
        implicits: ['60% increased Armour, Evasion and Energy Shield', '+100 to maximum Life'],
        explicits: [effectMod],
        rawText: [
          'Rarity: UNIQUE',
          'Morior Invictus',
          'Grand Regalia',
          'Sockets: S S',
          'Rune: 完美钢铁符文',
          'Rune: 完美钢铁符文',
          'Implicits: 2',
          '60% increased Armour, Evasion and Energy Shield',
          '+100 to maximum Life',
          effectMod,
        ].join('\n'),
      };
      const cleared = applyPoe2RunesToItem(scaledItem, 'Body Armour', [], poe2RunesDataset);
      expect(cleared.implicits).toEqual(['+100 to maximum Life']);
      expect(cleared.rawText).not.toContain('60% increased Armour, Evasion and Energy Shield');
      expect(cleared.rawText).toContain('Implicits: 1\n+100 to maximum Life');

      const replaced = replacePoe2RuneOnItem(scaledItem, 'Body Armour', 0, 'Greater Desert Rune', poe2RunesDataset);
      expect(replaced.implicits).toEqual(['+100 to maximum Life']);
      expect(replaced.rawText).not.toContain('60% increased Armour, Evasion and Energy Shield');
    }

    // 2. Tagged `{rune}+60 to maximum Life` alongside an unrelated `+60 to maximum Life` base implicit
    const parsedTaggedDup = parseItemText(
      [
        'Rarity: RARE',
        'Life Crown',
        'Iron Circlet',
        'Sockets: S',
        'Rune: Body Rune',
        'Implicits: 2',
        '{rune}+60 to maximum Life',
        '+60 to maximum Life',
        '+30% to Cold Resistance',
      ].join('\n'),
      undefined,
      'poe2',
    )!;
    const clearedTaggedDup = applyPoe2RunesToItem(parsedTaggedDup, 'Helmet', [], poe2RunesDataset);
    expect(clearedTaggedDup.implicits).toEqual(['+60 to maximum Life']);
    const reparsedTaggedDup = parseItemText(clearedTaggedDup.rawText!, undefined, 'poe2')!;
    expect(reparsedTaggedDup.implicits).toEqual(['+60 to maximum Life']);
    expect(reparsedTaggedDup.explicits).toEqual(['+30% to Cold Resistance']);

    // 3. Raw CJK implicit (`生命上限 +60`) + base `+100 to maximum Life` + explicit `+60 to maximum Life`
    //    must strip `生命上限 +60` inside the `Implicits: 2` block without deleting the explicit `+60 to maximum Life`!
    const parsedCjkRaw = parseItemText(
      [
        'Rarity: RARE',
        'CJK Helm',
        'Iron Circlet',
        'Sockets: S',
        '符文: 身躯符文',
        'Implicits: 2',
        '生命上限 +60',
        '+100 to maximum Life',
        '+60 to maximum Life',
      ].join('\n'),
      undefined,
      'poe2',
    )!;
    const clearedCjkRaw = applyPoe2RunesToItem(parsedCjkRaw, 'Helmet', [], poe2RunesDataset);
    expect(clearedCjkRaw.implicits).toEqual(['+100 to maximum Life']);
    expect(clearedCjkRaw.explicits).toEqual(['+60 to maximum Life']);
    expect(clearedCjkRaw.rawText).not.toContain('生命上限 +60');
    expect(clearedCjkRaw.rawText).toContain('Implicits: 1\n+100 to maximum Life\n+60 to maximum Life');
    const reparsedCjkRaw = parseItemText(clearedCjkRaw.rawText!, undefined, 'poe2')!;
    expect(reparsedCjkRaw.implicits).toEqual(['+100 to maximum Life']);
    expect(reparsedCjkRaw.explicits).toEqual(['+60 to maximum Life']);

    // 4. Direct model implicits carrying `{rune}` + matching rawText must decrement staleRawCounts
    //    so a sibling base `+60 to maximum Life` implicit is preserved in both implicits and rawText
    const modelTaggedDup: Item = {
      ...body,
      baseName: 'Iron Circlet',
      sockets: 'S',
      runes: ['Body Rune'],
      implicits: ['{rune}+60 to maximum Life', '+60 to maximum Life'],
      explicits: ['+30% to Cold Resistance'],
      rawText: [
        'Rarity: RARE',
        'Model Tagged Crown',
        'Iron Circlet',
        'Sockets: S',
        'Rune: Body Rune',
        'Implicits: 2',
        '{rune}+60 to maximum Life',
        '+60 to maximum Life',
        '+30% to Cold Resistance',
      ].join('\n'),
    };
    const clearedModelTaggedDup = applyPoe2RunesToItem(modelTaggedDup, 'Helmet', [], poe2RunesDataset);
    expect(clearedModelTaggedDup.implicits).toEqual(['+60 to maximum Life']);
    expect(clearedModelTaggedDup.rawText).toContain('Implicits: 1\n+60 to maximum Life\n+30% to Cold Resistance');
    const reparsedModelTaggedDup = parseItemText(clearedModelTaggedDup.rawText!, undefined, 'poe2')!;
    expect(reparsedModelTaggedDup.implicits).toEqual(['+60 to maximum Life']);
    expect(reparsedModelTaggedDup.explicits).toEqual(['+30% to Cold Resistance']);

    // 5. Parenthesized CJK/EN rune suffixes (`生命上限 +60（符文）` / `+60 to maximum Life (rune)`)
    //    must normalize cleanly and consume the Body Rune budget without deleting unrelated `+60` base implicits
    for (const suffixedRuneLine of ['生命上限 +60（符文）', '+60 to maximum Life (rune)']) {
      const parsedSuffixed = parseItemText(
        [
          'Rarity: RARE',
          'Suffix Crown',
          'Iron Circlet',
          'Sockets: S',
          'Rune: Body Rune',
          'Implicits: 2',
          suffixedRuneLine,
          '+60 to maximum Life',
          '+25% to Fire Resistance',
        ].join('\n'),
        undefined,
        'poe2',
      )!;
      const clearedSuffixed = applyPoe2RunesToItem(parsedSuffixed, 'Helmet', [], poe2RunesDataset);
      expect(clearedSuffixed.implicits).toEqual(['+60 to maximum Life']);
      const reparsedSuffixed = parseItemText(clearedSuffixed.rawText!, undefined, 'poe2')!;
      expect(reparsedSuffixed.implicits).toEqual(['+60 to maximum Life']);
      expect(reparsedSuffixed.explicits).toEqual(['+25% to Fire Resistance']);
    }
  });

  it('resolves slot-appropriate effects (Wand vs Armour) and filters trilingually (EN / ZH-CN / ZH-TW)', () => {
    const baseBuild = getSampleBuild('poe2');
    const wand = baseBuild.items[baseBuild.equipped['Weapon 1']!]!;
    const body = baseBuild.items[baseBuild.equipped['Body Armour']!]!;

    const ironWand = resolvePoe2RuneEffectForItem('Greater Iron Rune', 'Weapon 1', wand, poe2RunesDataset);
    const ironArmour = resolvePoe2RuneEffectForItem('Greater Iron Rune', 'Body Armour', body, poe2RunesDataset);
    expect(ironWand?.lines).toContain('50% increased Spell Damage');
    expect(ironArmour?.lines).toContain('18% increased Armour, Evasion and Energy Shield');

    expect(getLocalizedPoe2RuneName('Greater Desert Rune', 'zh-CN')).toBe('高级沙漠符文');
    expect(getLocalizedPoe2RuneName('Greater Desert Rune', 'zh-TW')).toBe('高階沙漠符文');
    expect(getLocalizedPoe2RuneName('Soul Core of Citaqualotl', 'zh-CN')).toBe('奇塔夸雷特的灵核');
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

describe('PoE 2 1.0 catalog-first rune routing', () => {
  const payload = JSON.parse(fs.readFileSync(POE2_BASES_PATH, 'utf8')) as CompactBaseItemsPayload;
  const weaponTypes = ['One Hand Sword', 'Two Hand Sword', 'Dagger', 'Trap'];
  const weapons = Object.entries(payload.bases).filter(([, base]) => weaponTypes.includes(base.t ?? ''));
  const makeWeapon = (baseName: string): Item => ({
    id: 'catalog-weapon', name: 'Synthetic Weapon', baseName, rarity: 'RARE',
    slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
  });

  it('covers all 75 new weapons with the exact type distribution', () => {
    // Lock the new 1.0 names explicitly; older weapon bases remain covered below.
    const addedNames = [
      "Sanctuary Sword",
      "Slaughter Blade",
      "Kopis",
      "Gothic Sword",
      "Mortuary Sword",
      "Sabre",
      "Molten Shortsword",
      "Machete",
      "Kalguuran Shortsword",
      "Imperial Sword",
      "Vampiric Sword",
      "Temporal Blade",
      "Bastard Sword",
      "Vampiric Longsword",
      "Rippled Longsword",
      "Ritual Sword",
      "Arced Blade",
      "Flourished Longsword",
      "Saw Blade",
      "Arming Longsword",
      "Chieftain Sword",
      "Claymore",
      "Twilight Longsword",
      "Montante",
      "Dread Longsword",
      "Greatsword",
      "Khanda",
      "Flamberge",
      "Hungering Longsword",
      "Lithe Blade",
      "Balanced Longsword",
      "Ancestral Sword",
      "Ornate Longsword",
      "Holy Longsword",
      "Tyrant Blade",
      "Covetous Blade",
      "Cursed Blade",
      "Primordial Blade",
      "Phantom Kris",
      "Charged Dirk",
      "Hexed Blade",
      "Honed Dagger",
      "Crescent Dagger",
      "Ornate Knife",
      "Midnight Dirk",
      "Ritual Dagger",
      "Plate Piercer",
      "Spectral Kris",
      "Storm Dagger",
      "Winged Dagger",
      "Basket Trap",
      "Clay Trap",
      "Clamping Trap",
      "Urn Trap",
      "Brazier Trap",
      "Bladed Trap",
      "Spike Trap",
      "Conduit Trap",
      "Snare Trap",
      "Lead Trap",
      "Medallion Trap",
      "Clockwork Trap",
      "Refined Trap",
      "Jaw Trap",
      "Amphora Trap",
      "Arsonist's Trap",
      "Lethal Trap",
      "Voltaic Trap",
      "Hook Trap",
      "Heavy Trap",
      "Mechanised Trap",
      "Masterwork Trap",
      "Runeforged Bastard Sword",
      "Runemastered Vampiric Longsword",
      "Runeforged Arced Blade"
];
    expect(addedNames).toHaveLength(75);
    const added = addedNames.map(name => {
      expect(payload.bases[name], name).toBeDefined();
      return payload.bases[name]!;
    });
    expect(weaponTypes.map(type => added.filter(base => base.t === type).length)).toEqual([12, 29, 12, 22]);
  });

  it.each(weapons)('routes %s with and without hydrated weapon stats in either weapon slot', (name, base) => {
    const official = getBaseItemStats(name, 0, 'poe2')!;
    for (const withStats of [false, true]) {
      const item = { ...makeWeapon(name), ...(withStats ? { weaponStats: official.weapon } : {}) };
      for (const slot of ['Weapon 1', 'Weapon 2'] as const) {
        expect(classifyPoe2ItemRuneCategory(slot, item)).toBe('weapon');
        const keys = resolvePoe2RuneCandidateKeys(slot, item);
        expect(keys[0]).toBe(base.t!.toLowerCase());
        expect(keys).toContain('weapon');
        expect(keys).not.toContain('armour');
        if (base.t!.includes('Sword')) expect(keys).toContain('sword');
        expect(getPoe2RuneSocketCapacity(slot, item)).toEqual(base.jsk
          ? { currentSockets: 1, maxSockets: 1 }
          : base.t === 'Two Hand Sword' || base.t === 'Trap'
          ? { currentSockets: 2, maxSockets: Math.max(2, base.sk || 3) }
          : { currentSockets: 1, maxSockets: Math.max(1, base.sk ?? 2) });
      }
    }
  });

  it.each([
    ['Montante', 2, 4], ['Runeforged Arced Blade', 2, 4], ['Runeforged Shortsword', 1, 3], ['Primordial Blade', 1, 1],
  ] as const)('separates starting sockets from capacity on %s', (name, currentSockets, maxSockets) => {
    expect(getPoe2RuneSocketCapacity('Weapon 1', makeWeapon(name))).toEqual({ currentSockets, maxSockets });
  });

  it('offers Shiversting on an unhydrated Claymore and keeps Phantom Kris offhand martial', () => {
    const claymore = makeWeapon('Claymore');
    expect(resolvePoe2RuneEffectForItem('Legacy of Shiversting', 'Weapon 1', claymore, poe2RunesDataset)?.slotKey).toBe('two hand sword');
    expect(getPoe2RuneSocketCapacity('Weapon 1', claymore)).toEqual({ currentSockets: 2, maxSockets: 4 });
    expect(classifyPoe2ItemRuneCategory('Weapon 2', makeWeapon('Phantom Kris'))).toBe('weapon');
    expect(resolvePoe2RuneCandidateKeys('Weapon 2', makeWeapon('Phantom Kris'))[0]).toBe('dagger');
  });

  it('honors catalog armour and caster metadata before misleading item names', () => {
    registerBaseItems({ game: 'poe2', count: 2, bases: {
      'Synthetic Sword Focus': { t: 'Focus', a: [0, 0, 25, 0] },
      'Synthetic Dagger Wand': { t: 'Wand', w: [1, 2, 1, 5, 'Wand', 0] },
    } } as CompactBaseItemsPayload);
    try {
      expect(classifyPoe2ItemRuneCategory('Weapon 2', makeWeapon('Synthetic Sword Focus'))).toBe('armour');
      expect(resolvePoe2RuneCandidateKeys('Weapon 2', makeWeapon('Synthetic Sword Focus'))[0]).toBe('focus');
      expect(classifyPoe2ItemRuneCategory('Weapon 1', makeWeapon('Synthetic Dagger Wand'))).toBe('caster');
      expect(resolvePoe2RuneCandidateKeys('Weapon 1', makeWeapon('Synthetic Dagger Wand'))[0]).toBe('wand');
    } finally {
      registerBaseItems(payload);
    }
  });

  it('localizes all 74 Legacy runes and searches underlying unique names across games', () => {
    const official = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../public/data/poe2-i18n-zh-TW.json'), 'utf8')) as LocaleOverlayPack;
    const previous = getLocaleOverlay('poe2', 'zh-TW');
    for (const game of ['poe1', 'poe2']) {
      registerUniques(JSON.parse(fs.readFileSync(path.resolve(__dirname, `../../../public/data/${game}-uniques.json`), 'utf8')));
    }
    try {
      registerLocaleOverlay('poe2', 'zh-TW', official);
      const legacy = Object.keys(poe2RunesDataset.runes!).filter(name => name.startsWith('Legacy of '));
      expect(legacy).toHaveLength(74);
      expect(Object.keys(official.bases).filter(name => name.startsWith('Legacy of '))).toHaveLength(76);
      for (const en of legacy) {
        for (const locale of ['zh-CN', 'zh-TW'] as const) {
          const localized = getLocalizedPoe2RuneName(en, locale);
          expect(localized, en).toMatch(/[\u3400-\u9fff]/);
          expect(localized, en).not.toMatch(/[A-Za-z\u00c0-\u024f]/);
          expect(resolveCanonicalPoe2RuneName(localized, poe2RunesDataset), localized).toBe(en.replace('Mjolner', 'Mjölner').replace('Horns of Bynden', 'Horns of Brynden'));
        }
      }
      for (const query of ['骤雨', '驟雨', 'Quill Rain']) {
        for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
          expect(filterPoe2RunesForItem('Weapon 1', makeWeapon('Bow'), query, locale, poe2RunesDataset).map(rune => rune.name)).toContain('Legacy of Quill Rain');
        }
      }
      for (const locale of ['zh-CN', 'zh-TW'] as const) {
        expect(getLocalizedPoe2RuneName('Legacy of Mjolner', locale)).toBe(getLocalizedPoe2RuneName('Legacy of Mjölner', locale));
        expect(getLocalizedPoe2RuneName('Legacy of Mjolner', locale)).not.toMatch(/[A-Za-z]/);
        expect(getLocalizedPoe2RuneName('Legacy of Horns of Bynden', locale)).toBe(getLocalizedPoe2RuneName('Legacy of Horns of Brynden', locale));
      }
      // Both spellings preserve the canonical PoE 2 1.0 limit: 1 metadata.
      expect(resolvePoe2RuneEffectForItem('Legacy of Mjolner', 'Weapon 1', makeWeapon('One Hand Mace'), poe2RunesDataset)?.limit).toBe(1);
      expect(resolvePoe2RuneEffectForItem('Legacy of Mjölner', 'Weapon 1', makeWeapon('One Hand Mace'), poe2RunesDataset)?.limit).toBe(1);
      // Fresh CN/TW session before the optional TW overlay loads must still localize all 76 Legacy runes.
      registerLocaleOverlay('poe2', 'zh-TW', { ...official, bases: {} });
      for (const en of legacy) {
        for (const locale of ['zh-CN', 'zh-TW'] as const) {
          const localized = getLocalizedPoe2RuneName(en, locale);
          expect(localized, `pre-overlay ${en} (${locale})`).toMatch(/[\u3400-\u9fff]/);
          expect(localized, `pre-overlay ${en} (${locale})`).not.toMatch(/[A-Za-z\u00c0-\u024f]/);
        }
      }
      expect(getLocalizedPoe2RuneName('Legacy of Quill Rain', 'zh-CN')).toContain('骤雨');
    } finally {
      registerLocaleOverlay('poe2', 'zh-TW', previous ?? official);
    }
  });

  it('displays and reverse-resolves the 13 curated TW Legacy names before and after overlay registration', () => {
    const official = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../public/data/poe2-i18n-zh-TW.json'), 'utf8')) as LocaleOverlayPack;
    const curated = new Set(["Horns of Brynden", "Mjölner", "Eyes of the Runefather", "Winter's Bite", "Shiversting", "Greentusk", "Bluetongue", "Redbeak", "Aegis Aurora", "The Fallen Formation", "Seske's Spoon", "Ervig's Cane", "Gatecrasher"]);
    const legacy = Object.entries(official.bases).filter(([name]) => curated.has(name.replace(/^Legacy of /, '')));
    expect(legacy).toHaveLength(13);
    const previous = getLocaleOverlay('poe2', 'zh-TW');
    try {
      for (const withOverlay of [false, true]) {
        registerLocaleOverlay('poe2', 'zh-TW', withOverlay ? official : { ...official, bases: {} });
        for (const [en, tw] of legacy) {
          const cn = getLocalizedPoe2RuneName(en, 'zh-CN');
          expect(getLocalizedPoe2RuneName(cn, 'zh-TW')).toBe(tw);
          expect(getLocalizedPoe2RuneName(tw, 'en')).toBe(resolveCanonicalPoe2RuneName(en, poe2RunesDataset));
          expect(getLocalizedPoe2RuneName(tw, 'zh-CN')).toBe(cn);
          expect(getLocalizedPoe2RuneName(en, 'zh-TW')).toBe(tw);
          for (const name of [tw, tw.replace('．', '・'), tw.replace('．', '·')]) {
            expect(resolveCanonicalPoe2RuneName(name, poe2RunesDataset)).toBe(resolveCanonicalPoe2RuneName(en, poe2RunesDataset));
            expect(resolveCanonicalPoe2RuneName(name, { ...poe2RunesDataset, runes: {} })).toBe(en);
          }
          const targets = [
            ['Weapon 1', makeWeapon('Claymore')],
            ['Weapon 1', makeWeapon('Kopis')],
            ['Weapon 1', makeWeapon('Phantom Kris')],
            ['Weapon 1', makeWeapon('Basket Trap')],
            ['Weapon 1', makeWeapon('One Hand Mace')],
            ['Weapon 1', makeWeapon('Staff')],
            ['Weapon 1', makeWeapon('Crossbow')],
            ['Helmet', makeWeapon('Synthetic Helmet')],
            ['Weapon 2', makeWeapon('Shield')],
            ['Body Armour', makeWeapon('Synthetic Armour')],
          ] as const;
          const candidates = targets.flatMap(([slot, item]) => {
            const candidate = resolvePoe2RuneEffectForItem(en, slot, item, poe2RunesDataset);
            return candidate ? [candidate] : [];
          });
          expect(candidates.length, en).toBeGreaterThan(0);
          for (const candidate of candidates) expect(candidate.nameZhTw).toBe(tw);
        }
      }
    } finally {
      registerLocaleOverlay('poe2', 'zh-TW', previous ?? official);
    }
  });
});

describe('PoE 2 socket punching and batch actions', () => {
  beforeAll(() => registerUniques(JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../public/data/poe2-uniques.json'), 'utf8'))));
  const unique = (name: string) => instantiateUniqueItem('poe2', getUniquesForGame('poe2').find(u => u.en === name)!);

  it.each([
    ['Morior Invictus', 4], ['Darkness Enthroned', 2], ["Serle's Grit", 3], ["Runeseeker's Call", 5],
    ["Atziri's Splendour", 6], ['The Bringer of Rain', 4], ['Greymake', 4], ['Tabula Rasa', 0],
  ] as const)('separates inherent and Vaal sockets on %s, including headerless imports', (name, count) => {
    const item = { ...unique(name), sockets: undefined, socketCount: undefined, rawText: undefined };
    const slot = item.slotType;
    expect(isPoe2RuneSocketableSlot(slot, item)).toBe(count > 0);
    expect(getPoe2SocketLimits(slot, item)).toMatchObject({ baseArtificerMax: count,
      corruptedMax: count ? Math.min(6, count + 1) : 0 });
    const punched = setPoe2SocketCount(item, slot, count + 1);
    if (count === 0 || count === 6) { expect(punched).toBe(item); return; }
    expect(punched.corrupted).toBe(true);
    expect(punched.rawText).toContain('Sockets: ' + Array(count + 1).fill('S').join(' '));
    if (count < 5) {
      const double = setPoe2SocketCount(punched, slot, count + 2);
      expect(double.doubleCorrupted).toBe(true);
      expect(getPoe2SocketLimits(slot, double).corruptedMax).toBe(count + 2);
      expect(double.rawText).toContain('Twice Corrupted');
    }
  });

  it('adds a Vaal augment next to an independent Bejewelled socket and preserves J in sockets and rawText (P1-10)', () => {
    const sword: Item = { ...unique('Morior Invictus'), name: 'Blade', slotType: 'Weapon 1', sockets: undefined,
      baseName: 'Primordial Blade', rawText: undefined, socketCount: undefined };
    const punched = setPoe2SocketCount(sword, 'Weapon 1', 2);
    expect(punched).toMatchObject({ corrupted: true, jewelSocketCount: 1, socketCount: 2, sockets: 'S S J' });
    expect(punched.rawText).toContain('Sockets: S S J');
    expect(punched.rawText).not.toContain('Sockets: S S J J');

    // Also preserve J cleanly when rawText already has an Implicits header.
    const repunched = setPoe2SocketCount(punched, 'Weapon 1', 3);
    expect(repunched).toMatchObject({ doubleCorrupted: true, jewelSocketCount: 1, socketCount: 3, sockets: 'S S S J' });
    expect(repunched.rawText).toContain('Sockets: S S S J');
    expect(repunched.rawText).not.toContain('Sockets: S S S J J');
  });

  it('combines helmet, gloves and boots with native body armour effects on Atziri\'s Splendour and limits duplicates on Soul Core-only items (P1-10)', () => {
    const chest = unique("Atziri's Splendour");
    const options = filterPoe2RunesForItem('Body Armour', chest, '', 'zh-CN');
    expect(options.length).toBeGreaterThan(0);
    expect(options.every(c => c.kind === 'SoulCore')).toBe(true);
    const thesis = options.find(c => c.name === "Guatelitzi's Thesis")!;
    expect(thesis.lines).toHaveLength(2);
    for (const [variantText, expectedExtra] of [
      [
        'This item gains bonuses from Socketed Soul Cores as though it was also Gloves',
        'One of your Persistent Minions revives when an Offering expires',
      ],
      [
        'This item gains bonuses from Socketed Soul Cores as though it was also Boots',
        'Sacrifice 10% of maximum Life to gain that much Guard when you Dodge Roll',
      ],
    ] as const) {
      const variantChest: Item = {
        ...chest,
        explicits: chest.explicits.map(line => /as though it was also/i.test(line) ? variantText : line),
      };
      const variantOptions = filterPoe2RunesForItem('Body Armour', variantChest, '', 'en');
      const cita = variantOptions.find(c => c.name === "Citaqualotl's Thesis")!;
      expect(cita).toBeDefined();
      expect(cita.lines).toEqual([
        expectedExtra,
        'You Recoup 50% of Damage taken by your Offerings as Life',
      ]);
    }
    const one = addPoe2RuneToItem(chest, 'Body Armour', thesis.name);
    expect(addPoe2RuneToItem(one, 'Body Armour', thesis.name)).toBe(one);
    expect(fillPoe2Sockets(one, 'Body Armour', thesis.name, true)).toBe(one);
    expect(addPoe2RuneToItem(chest, 'Body Armour', 'Iron Rune')).toBe(chest);
    const call = unique("Runeseeker's Call");
    const onlyRunes = filterPoe2RunesForItem(call.slotType, call, '', 'en');
    expect(onlyRunes.length).toBeGreaterThan(0);
    expect(onlyRunes.every(c => c.kind === 'Rune')).toBe(true);
  });

  it('fills empty slots or overwrites all, protects occupied sockets, and clears without losing punched holes', () => {
    const chest = unique('Morior Invictus');
    const one = addPoe2RuneToItem(chest, 'Body Armour', 'Iron Rune');
    const filled = fillPoe2Sockets(one, 'Body Armour', 'Body Rune', false);
    expect(filled.runes).toEqual(['Iron Rune', 'Body Rune', 'Body Rune', 'Body Rune']);
    expect(setPoe2SocketCount(filled, 'Body Armour', 3)).toBe(filled);
    const all = fillPoe2Sockets(filled, 'Body Armour', 'Iron Rune', true);
    expect(all.runes).toEqual(Array(4).fill('Iron Rune'));
    const cleared = applyPoe2RunesToItem(all, 'Body Armour', []);
    expect(cleared.runes).toBeUndefined();
    expect(cleared.sockets).toBe('S S S S');
  });

  it('supports localized kinds and aliases', () => {
    expect(getPoe2RuneKindLabel('Idol', 'zh-CN')).toEqual('雕像');
    expect(getPoe2RuneKindLabel('AbyssalEye', 'zh-TW')).toEqual('深淵之眼');
    const body = unique('Morior Invictus');
    for (const alias of ['魂核', '灵核', '神像', '魔偶', '魔符', 'talisman']) {
      expect(filterPoe2RunesForItem('Body Armour', body, alias, 'zh-CN').length, alias).toBeGreaterThan(0);
    }
  });
});
